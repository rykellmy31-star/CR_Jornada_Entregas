// =============================================================================
// CR JORNADA ENTREGAS — SERVIDOR HTTP COMPATÍVEL COM NODE.JS E CLOUDFLARE D1
// Executa em 0.0.0.0:3000 para visualização imediata e persistência real SQLite
// =============================================================================

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalD1Database, initializeDatabase } from './src/backend/d1-adapter.js';
import { handleApiRequest } from './src/backend/api.js';
import { processNotificationQueue } from './src/backend/whatsapp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Carrega variáveis de ambiente locais (.env) se existir
const envFilePath = path.join(__dirname, '.env');
if (fs.existsSync(envFilePath)) {
  const lines = fs.readFileSync(envFilePath, 'utf-8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const k = trimmed.slice(0, eqIdx).trim();
      const v = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

const PORT = Number(process.env.PORT || 3000);
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'cr_jornada_entregas.sqlite');
const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const PUBLIC_DIR = path.join(__dirname, 'public');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https:; " +
    "frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
};

const MAX_API_BODY_BYTES = 1024 * 1024; // 1 MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

const db = new LocalD1Database(DB_PATH);
await initializeDatabase(db, MIGRATIONS_DIR, process.env);

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || `localhost:${PORT}`;
    const fullUrl = `http://${host}${req.url || '/'}`;
    const parsedUrl = new URL(fullUrl);

    if (parsedUrl.pathname.startsWith('/api/')) {
      const chunks = [];
      let received = 0;
      for await (const chunk of req) {
        received += chunk.length;
        if (received > MAX_API_BODY_BYTES) {
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Requisição muito grande.' }));
          return;
        }
        chunks.push(chunk);
      }
      const rawBody = Buffer.concat(chunks);

      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) headers.set(k, v.join(', '));
        else if (typeof v === 'string') headers.set(k, v);
      }

      const fetchReq = new Request(fullUrl, {
        method: req.method,
        headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : rawBody
      });

      const fetchResp = await handleApiRequest(fetchReq, { DB: db, ...process.env });

      res.statusCode = fetchResp.status;
      fetchResp.headers.forEach((val, key) => {
        res.setHeader(key, val);
      });
      for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
        if (!res.hasHeader(key)) res.setHeader(key, value);
      }
      const respBuffer = Buffer.from(await fetchResp.arrayBuffer());
      res.end(respBuffer);
      return;
    }

    // Servir arquivos estáticos do PWA (/public)
    let safePath = path.normalize(decodeURIComponent(parsedUrl.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (safePath === '/' || safePath === '\\') {
      safePath = '/index.html';
    }
    let filePath = path.join(PUBLIC_DIR, safePath);

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(PUBLIC_DIR, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      ...SECURITY_HEADERS
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Erro interno do servidor', details: String(err.message || err) }));
  }
});

// Fila persistente de notificações: o mesmo trabalho feito pelo Cron Trigger
// do Cloudflare é executado a cada 2 minutos quando o sistema roda em Node.
const QUEUE_INTERVAL_MS = 2 * 60 * 1000;
setInterval(async () => {
  try {
    const result = await processNotificationQueue(db);
    if (result.processed > 0) {
      console.log(`[fila] processados=${result.processed} enviados=${result.sent} falhas=${result.failed}`);
    }
  } catch (err) {
    console.error('[fila] erro ao processar notificações:', err.message || err);
  }
}, QUEUE_INTERVAL_MS).unref();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`CR Jornada Entregas rodando em http://0.0.0.0:${PORT}`);
});
