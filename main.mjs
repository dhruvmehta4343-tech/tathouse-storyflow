// TATHOUSE StoryFlow — Electron main process.
// Owns the built-in Postgres database (PGlite, real Postgres compiled to WASM),
// the upload hooks, and the window. The renderer talks to it only through the
// preload bridge.

import { app, BrowserWindow, ipcMain, clipboard, dialog, protocol, net } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, ensureSchema } from './db/index.mjs';
import { positional } from './db/params.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const uploadsDir = path.join(root, 'uploads');
const dataDir = path.join(root, 'data');

const argv = process.argv.slice(2);
const flagValue = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
};
const screenshotPath = flagValue('--screenshot');
const selfTestPath = flagValue('--self-test');
const routeFlag = flagValue('--route') || (screenshotPath ? '#/' : null);

let win = null;
let db = null;

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'sfupload',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

/* Windows marks a fully off-screen window as occluded and stops compositing it,
 * which would make capturePage() return whatever frame was last drawn - often
 * the boot overlay. Keep compositing alive for unattended captures. */
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

async function boot() {
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  db = await openDb(dataDir);
  await ensureSchema(db);

  protocol.handle('sfupload', (request) => {
    const rel = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '');
    const abs = path.join(uploadsDir, rel);
    if (!abs.startsWith(uploadsDir) || !fs.existsSync(abs)) {
      return new Response('not found', { status: 404 });
    }
    return net.fetch('file://' + abs.replace(/\\/g, '/'));
  });

  registerIpc();
  win = createWindow({
    width: 1440,
    height: 900,
    show: !screenshotPath && !selfTestPath,
    // Screenshots run in a window that is never shown; offscreen rendering is
    // the only mode that keeps producing frames for it.
    offscreen: !!screenshotPath,
  });

  const url = 'file://' + path.join(root, 'ui', 'index.html') + (routeFlag || '');
  await win.loadURL(url);

  if (screenshotPath) return runScreenshot(screenshotPath);
  if (selfTestPath) return runSelfTest(selfTestPath);
}

function createWindow(opts) {
  const w = new BrowserWindow({
    width: opts.width,
    height: opts.height,
    show: opts.show,
    // Keeps painting (and capturePage) alive while unfocused or hidden.
    paintWhenInitiallyHidden: true,
    backgroundColor: '#0F1115',
    autoHideMenuBar: true,
    title: 'TATHOUSE StoryFlow — Production Management',
    webPreferences: {
      // Must be the .cjs file: Electron runs preload scripts as CommonJS.
      preload: path.join(root, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
      offscreen: opts.offscreen,
    },
  });
  if (opts.offscreen) {
    // Offscreen windows emit their frames to the 'paint' event; keep the most
    // recent one so a capture grabs the view, not a stale first frame.
    w.webContents.on('paint', (e) => { w._lastPaint = e.image; });
  }
  // On Windows, park an unattended capture window behind everything so it never
  // steals focus from the person working.
  if (!opts.show && process.platform === 'win32') {
    try {
      w.setBounds({ x: -4000, y: -4000, width: opts.width, height: opts.height });
    } catch {
      /* off-screen placement is best-effort */
    }
  }
  return w;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Wait until the renderer has actually drawn a view, rather than guessing at a
 * duration: the boot overlay is hidden and the main panel has content in it.
 * Screenshots and self-tests both want that, and on a slow first run a fixed
 * sleep caught the loading screen instead of the app. */
async function waitReady(timeoutMs = 20000) {
  const probe = "!!(document.getElementById('boot') && document.getElementById('boot').hidden"
    + " && document.getElementById('view') && document.getElementById('view').children.length > 0)";
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let ready = false;
    try { ready = await win.webContents.executeJavaScript(probe); } catch { /* still loading */ }
    if (ready) return true;
    await sleep(150);
  }
  return false;
}

/* A capture window is offscreen (see createWindow): it never shows, so it never
 * gets fresh composited GPU frames, and capturePage() keeps returning the very
 * first frame - the boot overlay. Offscreen rendering emits its frames to the
 * 'paint' event instead; we keep the latest one and grab that. */
async function runScreenshot(outPath) {
  const abs = path.isAbsolute(outPath) ? outPath : path.join(process.cwd(), outPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  await waitReady();
  // In offscreen mode frames land on the 'paint' event (createWindow keeps the
  // most recent in win._lastPaint). Wait for a frame produced *after* the view
  // is ready, so we don't grab the one composited on the boot overlay.
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && !win._lastPaint) await sleep(80);
  const image = win._lastPaint ?? (await win.webContents.capturePage());
  fs.writeFileSync(abs, image.toPNG());
  app.quit();
}

async function runSelfTest(outPath) {
  const abs = path.isAbsolute(outPath) ? outPath : path.join(process.cwd(), outPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  await waitReady();
  let report;
  try {
    report = await win.webContents.executeJavaScript('window.__selfTest && window.__selfTest()');
  } catch (err) {
    report = { version: 1, steps: [{ step: 'boot', passed: false, detail: String(err && err.message) }] };
  }
  fs.writeFileSync(abs, JSON.stringify(report, null, 2));
  app.exit(report.steps && report.steps.every((s) => s.passed) ? 0 : 1);
}

function registerIpc() {
  /* Statements arrive from the renderer with '?' placeholders and a params array.
   * Postgres wants $n (positional() rewrites them - see db/params.mjs), and it only
   * accepts parameters through the parameterised query path: PGlite's exec() takes an
   * options bag, not params, so exec/insert/transaction all go via query().
   * Measured in app/scratch/ph3.mjs: update/insert returning/delete and tx.query all
   * return { rows, affectedRows, fields }. */
  ipcMain.handle('db:query', async (_e, sql, params) => {
    const res = await db.query(positional(sql), params || []);
    return { rows: res.rows, fields: (res.fields || []).map((f) => f.name) };
  });
  ipcMain.handle('db:exec', async (_e, sql, params) => {
    const list = Array.isArray(sql) ? sql : [{ sql, params }];
    let affected = 0;
    const rows = [];
    for (const st of list) {
      const res = await db.query(positional(st.sql), st.params || []);
      affected += res.affectedRows ?? 0;
      rows.push(...(res.rows || []));
    }
    return { affectedRows: affected, rows };
  });
  ipcMain.handle('db:insert', async (_e, sql, params) => {
    const res = await db.query(positional(sql), params || []);
    return { rows: res.rows };
  });
  ipcMain.handle('db:transaction', async (_e, statements) => {
    await db.transaction(async (tx) => {
      for (const st of statements) await tx.query(positional(st.sql), st.params || []);
    });
    return { ok: true };
  });
  ipcMain.handle('file:upload', async (_e, { folder, name, dataBase64 }) => {
    const safeName = String(name || 'upload').replace(/[^\w.\-]+/g, '_').slice(0, 80);
    const stamp = Date.now().toString(36);
    const dir = path.join(uploadsDir, String(folder || 'misc').replace(/[^\w\-]+/g, '_'));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${stamp}-${safeName}`);
    fs.writeFileSync(file, Buffer.from(dataBase64, 'base64'));
    return { url: `sfupload:///${path.relative(uploadsDir, file).replace(/\\/g, '/')}`, bytes: fs.statSync(file).size };
  });
  ipcMain.handle('clip:copy', async (_e, text) => {
    clipboard.writeText(String(text || ''));
    return { ok: true };
  });
  ipcMain.handle('file:saveText', async (_e, { suggestedName, text }) => {
    const result = await dialog.showSaveDialog(win, {
      title: 'Save file',
      defaultPath: suggestedName || 'export.csv',
      filters: [{ name: 'Files', extensions: ['csv', 'json', 'txt'] }],
    });
    if (result.canceled || !result.filePath) return { saved: false };
    fs.writeFileSync(result.filePath, text, 'utf8');
    return { saved: true, path: result.filePath };
  });
  ipcMain.handle('app:meta', async () => ({
    version: app.getVersion(),
    dataDir,
    uploadsDir,
    database: 'Postgres (PGlite, in-process)',
  }));
}

app.whenReady().then(boot).catch((err) => {
  console.error('StudioFlow failed to start:', err);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
