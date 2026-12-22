import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trackOne, translateTextsToDutch } from './src/track.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function errorPayload(number, carrier, message) {
  return {
    ok: false,
    number,
    carrier,
    carrierName: '',
    status: 'error',
    statusLabel: 'Could not check',
    statusDetail: null,
    message,
    location: null,
    updatedAt: null,
    eta: null,
    events: [],
    trackingUrl: '',
    captcha: null,
    asgylSession: null,
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');

    if (url.pathname === '/api/translate') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST for /api/translate.' });
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 40000) return sendJson(res, 413, { error: 'Too many texts.' });
      }
      let body = null;
      try {
        body = JSON.parse(raw);
      } catch {
        return sendJson(res, 400, { error: 'Send JSON.' });
      }
      const texts = Array.isArray(body?.texts) ? body.texts.filter((text) => typeof text === 'string').slice(0, 100) : [];
      if (texts.length === 0) return sendJson(res, 200, { texts: [] });
      try {
        return sendJson(res, 200, { texts: await translateTextsToDutch(texts) });
      } catch {
        return sendJson(res, 200, { texts });
      }
    }

    if (url.pathname === '/api/track') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'Use GET for /api/track.' });
      const number = url.searchParams.get('number') || '';
      const carrier = url.searchParams.get('carrier') || 'auto';
      const postcode = url.searchParams.get('postcode') || '';
      const code = url.searchParams.get('code') || '';
      const session = url.searchParams.get('session') || '';
      try {
        const result = await trackOne({ number, carrier, postcode, code, session });
        return sendJson(res, 200, result);
      } catch (error) {
        console.error('Tracking error:', error);
        return sendJson(res, 200, errorPayload(number, carrier, 'Something went wrong while checking this parcel. Try again in a moment.'));
      }
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Method not allowed');
    }

    const pathname = decodeURIComponent(url.pathname);
    const wanted = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(PUBLIC_DIR, wanted);
    if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Forbidden');
    }

    let data;
    try {
      data = await readFile(filePath);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    res.end(data);
  } catch (error) {
    console.error('Server error:', error);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Something went wrong.');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`SourceFinds Parcel Tracker is running at http://localhost:${PORT}`);
});
