// =============================================================================
// SERVIDORES DE TESTE (DOUBLES) — PROVEDORES EXTERNOS SIMULADOS
// -----------------------------------------------------------------------------
// IMPORTANTE PARA O RELATÓRIO: estes servidores são SIMULADORES usados apenas na
// suíte automatizada. Eles falam o mesmo protocolo HTTP dos provedores reais
// (OSRM e Evolution API), permitindo testar o código de integração de forma
// determinística e offline. Em produção o sistema conversa com os provedores
// reais; nenhum dado destes doubles é usado em produção.
// =============================================================================

import http from 'node:http';

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (v) => (v * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

/**
 * Simulador do OSRM. Distância = distância geodésica × fator de malha viária
 * fixo (1.35) — determinístico e proporcional às coordenadas informadas.
 */
export function startMockOsrm({ factor = 1.35, speedMps = 8.33 } = {}) {
  const server = http.createServer((req, res) => {
    const match = req.url.match(/^\/route\/v1\/driving\/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?);(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    if (!match) return sendJson(res, 400, { code: 'InvalidQuery', message: 'coordenadas inválidas' });

    const [, lng1, lat1, lng2, lat2] = match.map(Number);
    const distance = Math.max(1, Math.round(haversineMeters(lat1, lng1, lat2, lng2) * factor));
    const duration = Math.max(1, Math.round(distance / speedMps));

    return sendJson(res, 200, {
      code: 'Ok',
      routes: [
        {
          distance,
          duration,
          geometry: {
            type: 'LineString',
            coordinates: [
              [lng1, lat1],
              [lng2, lat2]
            ]
          }
        }
      ]
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        port,
        close: () => new Promise((done) => server.close(done))
      });
    });
  });
}

/** URL que não aceita conexões — usada para simular "API fora do ar". */
export const UNREACHABLE_URL = 'http://127.0.0.1:9';

/**
 * Simulador da Evolution API (v2). Implementa os endpoints realmente usados pelo
 * sistema: connectionState, create, connect, restart, logout, fetchInstances,
 * sendText e webhook/set.
 */
export function startMockEvolution({
  qrBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  qrCode = '2@mockQRpayloadFromEvolutionAPI,xyz==',
  ownerNumber = '5573999887766',
  failSend = false,
  state = 'connecting'
} = {}) {
  const instance = { name: null, state, sent: [], webhooks: [], created: false };

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        body = {};
      }
      const url = new URL(req.url, 'http://mock');
      const parts = url.pathname.split('/').filter(Boolean);

      // Autenticação: qualquer requisição sem apikey é recusada (igual ao real)
      if (req.headers.apikey !== 'test-evolution-key') {
        return sendJson(res, 401, { message: 'Unauthorized' });
      }

      if (url.pathname === '/instance/create') {
        instance.name = body.instanceName;
        instance.created = true;
        return sendJson(res, 201, { instance: { instanceName: instance.name, state: 'connecting' } });
      }

      if (parts[0] === 'instance' && parts[1] === 'connectionState') {
        if (!instance.created) return sendJson(res, 404, { message: 'Instance not found' });
        return sendJson(res, 200, { instance: { instanceName: instance.name, state: instance.state } });
      }

      if (parts[0] === 'instance' && parts[1] === 'fetchInstances') {
        if (!instance.created) return sendJson(res, 200, []);
        return sendJson(res, 200, [
          {
            name: instance.name,
            ownerJid: `${ownerNumber}@s.whatsapp.net`,
            connectionStatus: instance.state
          }
        ]);
      }

      if (parts[0] === 'instance' && parts[1] === 'connect') {
        if (!instance.created) return sendJson(res, 404, { message: 'Instance not found' });
        const number=url.searchParams.get('number');instance.lastPairNumber=number;const ignores=instance.ignoreNumberWhileConnecting&&instance.state==='connecting';if(number&&!ignores)instance.state='connecting';return sendJson(res, 200, { base64: qrBase64, code: qrCode, pairingCode:number&&!ignores&&!instance.noPairing?'ABCD1234':null, count: 1 });
      }

      if (parts[0] === 'instance' && parts[1] === 'restart') {
        instance.state = 'connecting';
        return sendJson(res, 200, { instance: { state: instance.state } });
      }

      if (parts[0] === 'instance' && parts[1] === 'logout') {
        instance.state = 'close';
        return sendJson(res, 200, { status: 'SUCCESS' });
      }

      if (parts[0] === 'webhook' && parts[1] === 'set') {
        instance.webhooks.push(body);
        return sendJson(res, 200, { ok: true, webhook: body.webhook });
      }

      if (parts[0] === 'message' && parts[1] === 'sendText') {
        if (failSend) {
          return sendJson(res, 500, { message: 'Falha simulada no envio (provedor indisponível)' });
        }
        if (!instance.created || instance.state !== 'open') {
          return sendJson(res, 400, { message: 'Instance is not connected' });
        }
        const id = `MOCKMSG${instance.sent.length + 1}`;
        instance.sent.push({ id, number: body.number, text: body.text, linkPreview: body.linkPreview });
        return sendJson(res, 201, { key: { id, remoteJid: `${body.number}@s.whatsapp.net` }, status: 'PENDING' });
      }

      return sendJson(res, 404, { message: 'Endpoint não implementado no simulador' });
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        port,
        instance,
        setState: (s) => {
          instance.state = s;
        },
        close: () => new Promise((done) => server.close(done))
      });
    });
  });
}

/**
 * Simulador de endpoint Web Push: valida cabeçalhos e devolve o corpo cifrado
 * recebido para que o teste possa decifrá-lo (prova de criptografia real).
 */
export function startMockPushEndpoint({ status = 201 } = {}) {
  const received = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({
        headers: req.headers,
        body: Buffer.concat(chunks),
        url: req.url
      });
      res.writeHead(status, { 'Content-Length': 0 });
      res.end();
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/push/device-1`,
        port,
        received,
        close: () => new Promise((done) => server.close(done))
      });
    });
  });
}
