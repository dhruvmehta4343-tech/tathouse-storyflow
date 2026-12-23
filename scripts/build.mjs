/* Build.
 *
 * Two jobs, then exit — no window, no server (Craft Anything serves and checks the build):
 *   1. Copy ui/** to dist/ and verify every asset the pages reference really exists.
 *   2. Open the built-in Postgres (PGlite), make sure the schema and the sample project are
 *      there, and write every table out to dist/preview-data.json so the same views work as
 *      a plain static preview where no Postgres process is reachable.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, ensureSchema } from '../db/index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const uiDir = path.join(root, 'ui');
const distDir = path.join(root, 'dist');
const dataDir = path.join(root, 'data');

/* ---------- 1. copy the UI ---------- */

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) {
      count += copyTree(src, dst);
    } else {
      fs.copyFileSync(src, dst);
      count += 1;
    }
  }
  return count;
}

const rel = (p) => path.relative(root, p).replace(/\\/g, '/');

function copyUi() {
  if (fs.existsSync(distDir)) fs.rmSync(distDir, { recursive: true, force: true });
  const n = copyTree(uiDir, distDir);
  console.log(`copied ${n} ui file(s) to ${rel(distDir)}`);
}

/* ---------- 1b. static build: run on preview data, not a live server ---------- */

// A static host (e.g. Vercel) has no /api/* backend. index.html loads
// src/web-bridge.mjs, which fetches /api/* and would 404. Drop that tag so db.mjs
// detects no globalThis.studioflow and serves the UI from preview-data.json instead.
// The web host keeps the tag (web/server.mjs installs the bridge).
function stripWebBridge() {
  const html = path.join(distDir, 'index.html');
  let text = fs.readFileSync(html, 'utf8');
  const re = /\s*<script\b[^>]*\bsrc=["']src\/web-bridge\.mjs["'][^>]*>\s*<\/script>/;
  if (!re.test(text)) throw new Error('static: web-bridge script tag not found in index.html');
  text = text.replace(re, '');
  fs.writeFileSync(html, text);
  console.log('static build: web-bridge script removed — UI runs on preview-data.json');
}

/* ---------- 1c. Supabase SDK & public build-time config ---------- */

const VENDOR = [['@supabase/supabase-js/dist/umd/supabase.js', 'supabase.js']];

function copyVendor() {
  const out = path.join(distDir, 'vendor');
  fs.mkdirSync(out, { recursive: true });
  for (const [pkg, name] of VENDOR) {
    const src = path.join(root, 'node_modules', ...pkg.split('/'));
    if (!fs.existsSync(src)) throw new Error(`vendor build missing: ${pkg} — run npm install`);
    fs.copyFileSync(src, path.join(out, name));
  }
  console.log(`copied ${VENDOR.length} vendor build(s) to ${rel(out)}`);
}

function readEnv() {
  const values = {};
  const file = path.join(root, '.env.local');
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (m && m[2].trim() && !line.trim().startsWith('#')) values[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  }
  return {
    url: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || values.SUPABASE_URL || values.NEXT_PUBLIC_SUPABASE_URL || '',
    anonKey: process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || values.SUPABASE_ANON_KEY || values.NEXT_PUBLIC_SUPABASE_ANON_KEY || '',
  };
}

function writeEnvConfig() {
  const env = readEnv();
  const out = path.join(distDir, 'env-config.js');
  fs.writeFileSync(
    out,
    'window.SF_ENV = ' + JSON.stringify({ supabaseUrl: env.url, supabaseAnonKey: env.anonKey }, null, 1) + ';\n',
  );
  console.log(env.url && env.anonKey
    ? `supabase settings inlined (${env.url.replace(/^https?:\/\//, '').split('/')[0]})`
    : 'supabase settings not set — app runs in local preview mode until configured');
}

/* ---------- 2. check every referenced asset resolves ---------- */

const REF = /(?:href|src)=["']([^"'#]+)["']/gi;
const CSS_URL = /url\(\s*["']?([^"')]+)["']?\s*\)/gi;

function checkAssets() {
  const problems = [];
  let checked = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(p); continue; }
      const ext = path.extname(entry.name).toLowerCase();
      if (ext !== '.html' && ext !== '.css') continue;
      const text = fs.readFileSync(p, 'utf8');
      const pattern = ext === '.css' ? CSS_URL : REF;
      pattern.lastIndex = 0;
      let m;
      while ((m = pattern.exec(text))) {
        const ref = m[1].trim();
        if (/^(https?:|data:|blob:|mailto:|sfupload:\/\/|\/\/)/i.test(ref)) continue;
        const target = path.resolve(path.dirname(p), decodeURI(ref.split('?')[0]));
        checked += 1;
        if (!fs.existsSync(target)) {
          problems.push(`${rel(p)} -> ${ref}`);
        }
      }
    }
  };
  walk(distDir);
  if (problems.length) {
    for (const p of problems) console.error(`missing asset: ${p}`);
    throw new Error(`${problems.length} referenced asset(s) missing from dist/`);
  }
  console.log(`asset check ok (${checked} reference(s) resolved)`);
}

/* ---------- 3. snapshot the built-in Postgres ---------- */

const TABLES = [
  'projects', 'scripts', 'scenes', 'script_elements', 'shots', 'shoot_days',
  'schedule_banners', 'locations', 'contacts', 'day_call_times', 'budget_items',
  'moodboards', 'tasks', 'takes',
];

async function snapshot() {
  const db = await openDb(dataDir);
  await ensureSchema(db);

  const present = await db.query(
    `select table_name from information_schema.tables
      where table_schema = 'public' order by table_name`,
  );
  const names = present.rows.map((r) => r.table_name);
  const missing = TABLES.filter((t) => !names.includes(t));
  if (missing.length) throw new Error(`schema is missing table(s): ${missing.join(', ')}`);

  const tables = {};
  const counts = [];
  for (const name of names) {
    const res = await db.query(`select * from ${name} order by id`);
    tables[name] = res.rows;
    counts.push(`${name}=${res.rows.length}`);
  }
  const seeded = tables.projects.length > 0;
  if (!seeded) throw new Error('the database has no projects — the sample project was not seeded');

  fs.writeFileSync(
    path.join(distDir, 'preview-data.json'),
    JSON.stringify({ generated_at: new Date().toISOString(), tables }, null, 1),
  );
  console.log(`preview data ok (${counts.join(' ')})`);

  /* The build copies nothing from the ~16 MB Postgres runtime into dist/: the app
   * itself owns that directory, the preview only needs the rows above. */
  const distFiles = fs.readdirSync(distDir);
  console.log(`dist/: ${distFiles.join(', ')}`);
  await db.close();
  return { projects: tables.projects.length, tables: names.length };
}

/* ---------- go ---------- */

const staticBuild = process.argv.includes('--static');

try {
  copyUi();
  copyVendor();
  writeEnvConfig();
  if (staticBuild) stripWebBridge();
  checkAssets();
  const info = await snapshot();
  console.log(`build ok — ${info.tables} tables, ${info.projects} project(s)`);
} catch (err) {
  console.error(`build failed: ${err.message}`);
  process.exitCode = 1;
}
