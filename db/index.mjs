// Built-in Postgres. PGlite is Postgres 17 compiled to WASM running in-process,
// persisted to app/data/ — no external database server to install.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new PGlite(`file://${dataDir.replace(/\\/g, '/')}`);
  await db.waitReady;
  return db;
}

export async function ensureSchema(db) {
  const ddl = fs.readFileSync(path.join(here, 'schema.sql'), 'utf8');
  await db.exec(ddl);
  const seeded = await db.query('select count(*)::int as n from projects');
  if (seeded.rows[0].n === 0) {
    const sql = fs.readFileSync(path.join(here, 'seed.sql'), 'utf8');
    await db.exec(sql);
  }
}
