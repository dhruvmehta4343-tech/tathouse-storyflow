/* Database access.
 * Every query goes to the built-in Postgres (PGlite) on the web host, reached through the
 * fetch-based bridge installed by web-bridge.mjs (globalThis.studioflow). When the files
 * are opened as a plain static preview there is no bridge, so an in-memory copy of the
 * seeded sample data (written next to the build by scripts/build.mjs) keeps every view
 * usable. */

const bridge = globalThis.studioflow;
export const hasBridge = !!bridge && typeof bridge.query === 'function';

/* ---- static preview fallback ---- */
const memory = { tables: new Map(), seq: new Map() };
const clone = (v) => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));

async function loadSnapshot() {
  for (const f of ['preview-data.json', '../preview-data.json', '/preview-data.json']) {
    try {
      const res = await fetch(f);
      if (!res.ok) continue;
      const data = await res.json();
      for (const [table, rows] of Object.entries(data.tables ?? {})) {
        memory.tables.set(table, rows);
        memory.seq.set(table, rows.reduce((m, r) => Math.max(m, Number(r.id) ?? 0), 0));
      }
      return true;
    } catch { /* not served */ }
  }
  return false;
}
let snapshotLoaded = null;
const snapshot = () => (snapshotLoaded ??= loadSnapshot());

function memQuery(sql, params = []) {
  const t = /from\s+([a-z_]+)/i.exec(sql)?.[1];
  const rows = t ? memory.tables.get(t) ?? [] : [];
  const where = /where\s+([a-z_]+)\s*=\s*\?/i.exec(sql);
  let out = rows;
  if (where) {
    const col = where[1];
    const value = params[params.length - 1];
    out = rows.filter((r) => String(r[col]) === String(value));
  }
  return { rows: clone(out), fields: [] };
}
function memExec(sql, params = []) {
  const t = /into\s+([a-z_]+)/i.exec(sql)?.[1]
    || /table\s+([a-z_]+)/i.exec(sql)?.[1]
    || /from\s+([a-z_]+)/i.exec(sql)?.[1];
  if (!t) return { affectedRows: 0 };
  const rows = memory.tables.get(t) ?? [];
  const where = /where\s+id\s*=\s*\?/i.exec(sql);
  let affected = 0;
  if (/^delete/i.test(sql) && where) {
    const id = params[params.length - 1];
    const kept = rows.filter((r) => r.id !== id);
    affected = rows.length - kept.length;
    memory.tables.set(t, kept);
  } else if (/^update/i.test(sql) && where) {
    const id = params[params.length - 1];
    const setNames = (sql.slice(0, where.index).match(/[a-z_]+\s*=\s*\?/gi) ?? []).map((s) => s.split('=')[0].trim());
    memory.tables.set(t, rows.map((r) => {
      if (String(r.id) !== String(id)) return r;
      const out = { ...r };
      setNames.forEach((n, i) => { out[n] = params[i]; });
      return out;
    }));
    affected = 1;
  }
  return { affectedRows: affected };
}
function memInsert(table, row) {
  const rows = memory.tables.get(table) ?? [];
  const id = (memory.seq.get(table) ?? 0) + 1;
  memory.seq.set(table, id);
  const rec = { id, ...row };
  rows.push(rec);
  memory.tables.set(table, rows);
  return { row: clone(rec) };
}

export async function query(sql, params = []) {
  if (!hasBridge) { await snapshot(); return memQuery(sql, params); }
  return bridge.query(sql, params);
}
export async function exec(sql, params = []) {
  if (!hasBridge) { await snapshot(); return memExec(sql, params); }
  return bridge.exec(sql, params);
}
export async function insert(table, row) {
  const keys = Object.keys(row);
  const sql = `insert into ${table} (${keys.join(', ')}) values (${keys.map(() => '?').join(', ')}) returning *`;
  if (!hasBridge) { await snapshot(); return memInsert(table, row); }
  const { rows } = await bridge.query(sql, keys.map((k) => row[k]));
  return { row: rows[0] };
}
export async function update(table, id, patch) {
  const keys = Object.keys(patch);
  if (!keys.length) return { affectedRows: 0 };
  return exec(`update ${table} set ${keys.map((k) => `${k} = ?`).join(', ')} where id = ?`, [...keys.map((k) => patch[k]), id]);
}
export async function remove(table, id) {
  return exec(`delete from ${table} where id = ?`, [id]);
}
/* Undo puts a deleted row back. Ids are serial and never reused, so the original id is
 * gone by the time the Undo is clicked - the restored row gets a new one. */
export async function restore(table, row) {
  const cols = { ...row };
  delete cols.id;
  return insert(table, cols);
}
export async function transaction(statements) {
  if (!hasBridge) {
    await snapshot();
    let last = { affectedRows: 0 };
    for (const s of statements) last = memExec(s.sql, s.params ?? []);
    return last;
  }
  return bridge.transaction(statements);
}
/* Upload hooks. Views hand us a File (from a picker or a drag) plus a folder name; the
 * bridge takes (folder, name, base64), so the bytes are read here. The main process
 * writes them under app/uploads and answers with an sfupload:/// url the views store. */
async function toBase64(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
export async function upload(file, folder = 'misc') {
  if (!hasBridge) return { url: '', bytes: file?.size ?? 0, unavailable: true };
  if (!file || typeof file.arrayBuffer !== 'function') return { url: '', bytes: 0, error: 'not a file' };
  return bridge.upload(folder, file.name || 'upload', await toBase64(file));
}
export async function copyText(text) {
  if (hasBridge) return bridge.copyText(text);
  try { await navigator.clipboard.writeText(text); return { ok: true }; } catch { return { ok: false }; }
}
/* Views test `res.ok` to decide whether to say "Exported" or "Export was blocked",
 * so both paths answer in the same shape (the save dialog returns { saved: false }
 * when the person cancels). */
export async function saveText(filename, text) {
  if (hasBridge) {
    const res = await bridge.saveText(filename, text);
    return { ok: !!res?.saved, path: res?.path ?? '' };
  }
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(text);
  a.download = filename;
  a.click();
  return { ok: true, path: filename };
}
export const appMeta = async () => (hasBridge ? bridge.meta() : {
  database: 'static preview (sample data, no live database)',
  name: 'studioflow',
  version: 'preview',
  uploadsDir: '',
  dataDir: '',
});
