/* Placeholder shim.
 * The UI layer writes value placeholders as '?' - the style every view in ui/src uses.
 * Postgres (and therefore PGlite, which IS Postgres) only understands numbered
 * placeholders like $1, $2. Verified directly: a '?' insert fails with
 * "syntax error at or near ','" while the same statement with $1 succeeds
 * (app/scratch/ph.mjs). So every statement crossing into the database is rewritten
 * here, once, instead of rewriting SQL in thirteen view modules.
 *
 * Quoted text is left alone: '?' inside a string literal or a "quoted identifier"
 * is data, not a placeholder. */
export function positional(sql) {
  let out = '';
  let n = 0;
  let quote = null; /* ' or " currently inside */
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === quote) {
        /* '' inside a string literal is an escaped quote, not a close. */
        if (sql[i + 1] === quote) { out += sql[++i]; } else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    if (ch === '?') { out += `$${++n}`; continue; }
    out += ch;
  }
  return out;
}
