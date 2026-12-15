/* Loopback static server for the browser preview of dist/.
 * Serves only on 127.0.0.1 (never exposed on the network) so a person can open the
 * built UI in a real browser. The UI runs in in-memory/preview-data mode because the
 * Postgres (PGlite) bridge only exists inside the Electron main process. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', 'dist');
const host = '127.0.0.1';
const port = Number(process.env.PREVIEW_PORT || 8090);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let file = urlPath === '/' ? '/index.html' : urlPath;
  // Keep the request inside dist/ (no path traversal).
  const abs = path.normalize(path.join(root, file));
  if (!abs.startsWith(root)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(abs, (err, buf) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const type = MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(buf);
  });
});

server.listen(port, host, () => {
  console.log(`browser preview: http://${host}:${port}/  (serving ${root})`);
});
