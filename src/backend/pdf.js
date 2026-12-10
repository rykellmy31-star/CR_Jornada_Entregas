// =============================================================================
// CR JORNADA ENTREGAS — GERADOR DE PDF NATIVO (sem dependências externas)
// -----------------------------------------------------------------------------
// Produz um PDF 1.4 válido (A4, Helvetica) com cabeçalho, blocos de metadados e
// tabelas paginadas. Usado nos relatórios e demonstrativos de fechamento para
// exportação REAL (não é “imprimir a tela”): o arquivo é gerado no servidor.
// =============================================================================

const PAGE_WIDTH = 595.28; // A4 retrato (pontos)
const PAGE_HEIGHT = 841.89;
const MARGIN = 42;

/**
 * Normaliza o texto para WinAnsi (CP1252 / Latin-1).
 * Acentuação portuguesa (á, ç, õ, é…) é preservada, pois está no intervalo
 * 0–255; caracteres tipográficos são convertidos e o restante vira "?".
 */
function toWinAnsi(text) {
  const map = {
    '\u2018': "'", '\u2019': "'", '\u201C': '"', '\u201D': '"',
    '\u2013': '-', '\u2014': '-', '\u2026': '...', '\u2022': '-',
    '\u00A0': ' ', '\u2192': '->', '\u20AC': 'EUR',
    '\u2713': 'v', '\u2714': 'v', '\u26A0': '!', '\u00B7': '-'
  };
  let out = '';
  for (const ch of String(text == null ? '' : text)) {
    if (map[ch] !== undefined) {
      out += map[ch];
      continue;
    }
    const code = ch.codePointAt(0);
    if (code === 10 || code === 13 || code === 9) {
      out += ' ';
    } else if (code >= 32 && code <= 255) {
      out += ch;
    } else {
      out += '?';
    }
  }
  return out;
}

/**
 * Comprimento em bytes de uma string WinAnsi (1 byte por caractere).
 * Não usa Buffer para permanecer compatível com Cloudflare Workers.
 */
function byteLength(text) {
  return String(text).length;
}

function escapePdfText(text) {
  return toWinAnsi(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function truncate(text, maxChars) {
  const value = String(text == null ? '' : text);
  return value.length > maxChars ? `${value.slice(0, Math.max(0, maxChars - 1))}…` : value;
}

/**
 * Gera um PDF a partir de uma estrutura simples.
 * @param {object} doc
 * @param {string} doc.title
 * @param {string} doc.subtitle
 * @param {Array<{label:string,value:string}>} doc.meta
 * @param {Array<{header:string[],widths:number[],rows:string[][]}>} doc.tables
 * @param {string[]} doc.footer
 * @param {string} doc.brand
 * @returns {Uint8Array}
 */
export function buildPdf(doc) {
  const pages = [];
  let current = [];
  let y = PAGE_HEIGHT - MARGIN;

  const newPage = () => {
    if (current.length) pages.push(current);
    current = [];
    y = PAGE_HEIGHT - MARGIN;
  };

  const line = (text, { size = 10, bold = false, x = MARGIN, color = null, gap = 4 } = {}) => {
    if (y < MARGIN + 40) newPage();
    const font = bold ? '/F2' : '/F1';
    let cmd = `BT ${font} ${size} Tf`;
    if (color) cmd += ` ${color} rg`;
    cmd += ` 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${escapePdfText(text)}) Tj ET`;
    current.push(cmd);
    y -= size + gap;
  };

  const rule = () => {
    if (y < MARGIN + 40) newPage();
    current.push(
      `0.85 0.85 0.85 RG 0.7 w ${MARGIN} ${y.toFixed(2)} m ${(PAGE_WIDTH - MARGIN).toFixed(2)} ${y.toFixed(
        2
      )} l S`
    );
    y -= 10;
  };

  // Cabeçalho
  line(doc.brand || 'CR JORNADA ENTREGAS', { size: 9, bold: true, color: '0.04 0.10 0.18', gap: 6 });
  line(doc.title || 'Relatório', { size: 16, bold: true, gap: 8 });
  if (doc.subtitle) line(doc.subtitle, { size: 9, color: '0.35 0.40 0.45', gap: 12 });
  rule();

  for (const item of doc.meta || []) {
    line(`${item.label}: ${item.value}`, { size: 9.5, gap: 3 });
  }
  if ((doc.meta || []).length) y -= 8;

  for (const table of doc.tables || []) {
    if (table.title) {
      y -= 6;
      line(table.title, { size: 11, bold: true, gap: 8 });
    }
    if (!table.rows || table.rows.length === 0) {
      line('Nenhum registro no período.', { size: 9, color: '0.45 0.45 0.45', gap: 8 });
      continue;
    }

    const widths = table.widths || table.header.map(() => (PAGE_WIDTH - MARGIN * 2) / table.header.length);
    const drawHeader = () => {
      if (y < MARGIN + 60) newPage();
      let x = MARGIN;
      table.header.forEach((cell, i) => {
        line(truncate(cell, Math.floor(widths[i] / 4.6)), { size: 8.5, bold: true, x, gap: 0 });
        x += widths[i];
      });
      y -= 12;
      rule();
    };

    drawHeader();
    for (const row of table.rows) {
      if (y < MARGIN + 40) {
        newPage();
        drawHeader();
      }
      let x = MARGIN;
      row.forEach((cell, i) => {
        const alignRight = /R\$|km|^\d+([.,]\d+)?$/.test(String(cell).trim());
        const maxChars = Math.floor(widths[i] / 4.6);
        const text = truncate(cell, maxChars);
        const cellX = alignRight ? x + widths[i] - text.length * 4.5 : x;
        line(text, { size: 8.5, x: Math.max(x, cellX), gap: 0 });
        x += widths[i];
      });
      y -= 12;
    }
    y -= 6;
  }

  for (const footerLine of doc.footer || []) {
    y -= 4;
    line(footerLine, { size: 8.5, color: '0.35 0.40 0.45', gap: 4 });
  }

  if (current.length) pages.push(current);

  // Montagem dos objetos
  const objects = [];
  const pageObjIds = [];
  const contentObjIds = [];

  const pageCount = Math.max(1, pages.length);
  // ids: 1 catalog, 2 pages, 3 font regular, 4 font bold, depois páginas e conteúdos
  let nextId = 5;
  for (let i = 0; i < pageCount; i++) {
    pageObjIds.push(nextId++);
    contentObjIds.push(nextId++);
  }

  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

  for (let i = 0; i < pageCount; i++) {
    const content = (pages[i] || []).join('\n');
    objects[pageObjIds[i]] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH.toFixed(2)} ${PAGE_HEIGHT.toFixed(
        2
      )}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjIds[i]} 0 R >>`;
    objects[contentObjIds[i]] = `<< /Length ${byteLength(content)} >>\nstream\n${content}\nendstream`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (let id = 1; id < objects.length; id++) {
    if (!objects[id]) continue;
    offsets[id] = byteLength(pdf);
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }

  const xrefStart = byteLength(pdf);
  const maxId = objects.length - 1;
  pdf += `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxId; id++) {
    const offset = offsets[id] || 0;
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  // Converte para bytes WinAnsi (1 byte por caractere, códigos 0–255)
  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}

/** Monta um CSV (separador ; com BOM) a partir de cabeçalho e linhas. */
export function buildCsv(header, rows) {
  const escape = (value) => {
    const text = String(value == null ? '' : value);
    return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [header.map(escape).join(';'), ...rows.map((row) => row.map(escape).join(';'))];
  return '\uFEFF' + lines.join('\r\n');
}
