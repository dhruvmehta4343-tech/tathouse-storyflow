/* TATHOUSE StoryFlow — web host.
 *
 * Runs the *same* built-in Postgres (PGlite) that the desktop app uses, plus the same
 * schema and seed, and serves the built UI (dist/) alongside a small HTTP API. The
 * browser-side bridge (ui/src/web-bridge.mjs) installs a fetch-based globalThis.studioflow
 * with the exact surface preload.cjs exposes, so the identical views get real, persistent
 * CRUD over HTTP instead of the in-memory preview.
 *
 * No new dependencies: Node's http server + the PGlite package already in node_modules.
 *
 *   node web/server.mjs            # http://0.0.0.0:8080  (PORT / HOST to override)
 *
 * The database is kept in its own folder (app/web-data by default) so a running desktop
 * instance and a hosted web instance never contend over the same Postgres lock file.
 * Point SF_DATA_DIR somewhere else to change it.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { openDb, ensureSchema } from '../db/index.mjs';
import { positional } from '../db/params.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))); // app/
const distDir = path.join(root, 'dist');
const uploadsDir = path.join(root, 'uploads');
const dataDir = process.env.SF_DATA_DIR || path.join(root, 'web-data');

const PORT = Number(process.env.PORT || 8080);
/* Loopback by default: the API is unauthenticated, so never expose it to the network
 * unless you intentionally set HOST (e.g. HOST=0.0.0.0 behind a reverse proxy) AND
 * provide an SF_API_TOKEN. */
const HOST = process.env.HOST || '127.0.0.1';
const API_TOKEN = process.env.SF_API_TOKEN || '';
const VERSION = '1.0.0';

/* ---------- the database ---------- */
const db = await openDb(dataDir);
await ensureSchema(db);

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

/* The HTTP endpoints answer exactly the shapes preload.cjs's IPC handlers return,
 * so the renderer needs no view changes: */
const api = {
  '/api/query': async (body) => {
    const res = await db.query(positional(body.sql), body.params || []);
    return { rows: res.rows, fields: (res.fields || []).map((f) => f.name) };
  },
  '/api/exec': async (body) => {
    const list = Array.isArray(body.sql) ? body.sql : [{ sql: body.sql, params: body.params }];
    let affected = 0;
    const rows = [];
    for (const st of list) {
      const res = await db.query(positional(st.sql), st.params || []);
      affected += res.affectedRows ?? 0;
      rows.push(...(res.rows || []));
    }
    return { affectedRows: affected, rows };
  },
  '/api/insert': async (body) => {
    const res = await db.query(positional(body.sql), body.params || []);
    return { rows: res.rows };
  },
  '/api/transaction': async (body) => {
    const statements = body.statements || [];
    await db.transaction(async (tx) => {
      for (const st of statements) await tx.query(positional(st.sql), st.params || []);
    });
    return { ok: true };
  },
  '/api/upload': async (body) => {
    const safeName = String(body.name || 'upload').replace(/[^\w.\-]+/g, '_').slice(0, 80);
    const stamp = Date.now().toString(36) + randomUUID().slice(0, 6);
    const dir = path.join(uploadsDir, String(body.folder || 'misc').replace(/[^\w\-]+/g, '_'));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${stamp}-${safeName}`);
    fs.writeFileSync(file, Buffer.from(body.dataBase64 || '', 'base64'));
    const rel = path.relative(uploadsDir, file).replace(/\\/g, '/');
    /* In the browser a same-origin /uploads/... url is directly loadable; the desktop
     * build instead hands the view an sfupload:// url for its privileged protocol. */
    return { url: `/uploads/${rel}`, bytes: fs.statSync(file).size };
  },
  '/api/meta': async () => ({
    version: VERSION,
    database: 'Postgres (PGlite, web host)',
  }),
};

/* ---------- static dist/ ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function serveFile(res, abs) {
  const ext = path.extname(abs).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': type, 'cache-control': ext === '.html' ? 'no-cache' : 'no-store' });
  fs.createReadStream(abs).pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 25 * 1024 * 1024) { reject(new Error('body too large')); req.destroy(); } });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(new Error('invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;

  /* The UI talks same-origin (fetch('/api/...')) through web-bridge.mjs, so no CORS
   * header is needed. We intentionally do NOT set access-control-allow-origin: * here:
   * the API is unauthenticated SQL, and permissive CORS would let any website a user
   * visits read/write a locally running instance. */
  if (req.method === 'OPTIONS' && p.startsWith('/api/')) {
    res.writeHead(204);
    return res.end();
  }

  try {
    if (p.startsWith('/api/')) {
      const handler = api[p];
      if (!handler) return json(res, 404, { error: `unknown endpoint ${p}` });
      if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
      /* If an API token is configured (SF_API_TOKEN), require it. The desktop and
       * local web host run with no token (unauthenticated) but bind to loopback, so
       * they are unreachable from the network. */
      if (API_TOKEN && req.headers.authorization !== `Bearer ${API_TOKEN}`) {
        return json(res, 401, { error: 'unauthorized' });
      }
      const body = p === '/api/meta' ? {} : await readBody(req);
      const out = await handler(body);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(out));
      return;
    }

    if (p.startsWith('/uploads/')) {
      const rel = decodeURIComponent(p.slice('/uploads/'.length)).replace(/^\/+/, '');
      const abs = path.resolve(uploadsDir, rel);
      if (!abs.startsWith(uploadsDir + path.sep) || !fs.existsSync(abs)) { res.writeHead(404); return res.end('not found'); }
      return serveFile(res, abs);
    }

    /* static UI */
    let file = p === '/' ? '/index.html' : p;
    const abs = path.resolve(distDir, '.' + path.sep + file.replace(/^\/+/, ''));
    if (!abs.startsWith(distDir + path.sep) || !fs.existsSync(abs)) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      return res.end('not found — run `npm run build` first to produce dist/');
    }
    return serveFile(res, abs);
  } catch (err) {
    console.error(`[storyflow] ${p}:`, err.message);
    json(res, 500, { error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`TATHOUSE StoryFlow (web) running`);
  console.log(`  app    http://${HOST === '0.0.0.0' || HOST === '::' ? 'localhost' : HOST}:${PORT}`);
  console.log(`  db     ${dataDir}  (Postgres / PGlite)`);
  console.log(`  uploads ${uploadsDir}`);
  console.log(`  auth   ${API_TOKEN ? 'token required (SF_API_TOKEN)' : 'none — loopback only'}`);
});
