/* Browser-side bridge for the web host.
 *
 * web/server.mjs serves the built UI with no other bridge installed, so this module
 * installs a fetch-based globalThis.studioflow — the surface db.mjs and every view
 * expect — and talks to the real Postgres over HTTP instead of the in-memory preview.
 *
 * It is loaded by index.html as a plain module before app.mjs. A static preview build
 * strips the tag (scripts/build.mjs --static), so this never runs there. The endpoints
 * it wires are all already awaited by db.mjs.
 */

const api = async (path, body) => {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  /* If the server requires a token (SF_API_TOKEN), the host page can supply it.
   * Read it once from sessionStorage so it never ends up in a committed file. */
  const token = sessionStorage.getItem('sf_api_token');
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { msg = (await res.json()).error || msg; } catch { /* keep the status */ }
    throw new Error(msg);
  }
  return res.json();
};

/* Upload urls stored before the web host existed use a legacy sfupload:// scheme; the
 * web host serves the same bytes on the ordinary /uploads/ path, so any such url is
 * rewritten to its web equivalent. */
const normalizeUrl = (u) =>
  typeof u === 'string' && u.startsWith('sfupload://') ? '/uploads/' + u.slice('sfupload://'.length).replace(/^\/+/, '') : u;

function install() {
  if (globalThis.studioflow) return; // a bridge is already installed
  globalThis.studioflow = {
    query: (sql, params) => api('/api/query', { sql, params }),
    exec: (sql, params) => api('/api/exec', { sql, params }),
    insert: (sql, params) => api('/api/insert', { sql, params }),
    transaction: (statements) => api('/api/transaction', { statements }),
    upload: (folder, name, dataBase64) => api('/api/upload', { folder, name, dataBase64 }),
    copyText: async (text) => {
      try { await navigator.clipboard.writeText(String(text || '')); return { ok: true }; }
      catch { return { ok: false }; }
    },
    saveText: async (suggestedName, text) => {
      // Browsers can't drive a save dialog; download the text instead (same shape: {saved, path}).
      const blob = new Blob([String(text ?? '')], { type: 'text/plain' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = suggestedName || 'export.txt';
      a.click();
      URL.revokeObjectURL(a.href);
      return { saved: true, path: suggestedName || 'export.txt' };
    },
    meta: () => api('/api/meta'),
  };

  /* Rewrite stored sfupload:// urls as the view renders them, so existing rows whose
   * image fields point at the desktop protocol still load on the web host. A single
   * attribute filter mutates <img>/<picture>/<source>/<video>/<audio> as they change. */
  const REWRITE = /img|picture|source|video|audio/i;
  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (!(n instanceof Element)) continue;
        if (REWRITE.test(n.tagName) || n.querySelector) rewriteIn(n);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  function rewriteIn(root) {
    for (const el of [root, ...root.querySelectorAll?.('img, source, video, audio, picture') ?? []]) {
      if (!el) continue;
      for (const attr of ['src', 'poster']) {
        const v = el.getAttribute?.(attr);
        if (v?.startsWith('sfupload://')) el.setAttribute(attr, normalizeUrl(v));
      }
    }
  }
}

install();
