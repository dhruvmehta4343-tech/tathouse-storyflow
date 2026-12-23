/* Shared UI helpers: escaped markup, formatting, modals, toasts, drag-and-drop.
 * Convention: every helper that produces markup returns an Html value (see html()),
 * so it can be interpolated into any other tagged template without being escaped twice. */

const RAW = Symbol('html');
export const html = (s) => ({ [RAW]: String(s) });
const isHtml = (v) => !!v && typeof v === 'object' && v[RAW] !== undefined;
export const unwrap = (v) => (isHtml(v) ? v[RAW] : esc(v === null || v === undefined ? '' : String(v)));
export const joinHtml = (list) => html(list.map(unwrap).join(''));

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
export function h(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => { out += s + (i < values.length ? unwrap(values[i]) : ''); });
  return html(out);
}

/* ---- formatting ---- */
export function fmtMoney(value, symbol = '₹') {
  const n = Number(value ?? 0);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  /* Rupees use Indian digit grouping (1,23,456.78); other symbols keep the usual 3-digit grouping. */
  const locale = symbol === '₹' ? 'en-IN' : 'en-US';
  return `${sign}${symbol}${abs.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export function fmtNum(value) {
  const n = Number(value ?? 0);
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}
/* page_eighths is stored as eighths (12 = 1 4/8) */
export function fmtEighths(eighths) {
  const total = Number(eighths ?? 0);
  const whole = Math.floor(total / 8);
  const rest = total - whole * 8;
  if (!whole) return `${rest}/8`;
  return rest ? `${whole} ${rest}/8` : `${whole} pp`;
}
/* industry rule of thumb: ~55 words or ~640 characters of body text is one page */
export function eighthsFromPages(text) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean).length;
  const chars = String(text ?? '').replace(/\s+/g, ' ').length;
  const pages = Math.max(words ? words / 55 : 0, chars ? chars / 640 : 0);
  return Math.max(1, Math.round(pages * 8));
}
export function fmtDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}
export function fmtTime(value) {
  if (!value) return '';
  const s = String(value).split('.')[0];
  const [hh, mm] = s.split(':').map(Number);
  if (Number.isNaN(hh)) return s;
  const ap = hh >= 12 ? 'PM' : 'AM';
  const h12 = ((hh + 11) % 12) + 1;
  return `${h12}:${String(mm ?? 0).padStart(2, '0')} ${ap}`;
}
export function minutesToClock(mins) {
  const m = Math.round(Number(mins ?? 0));
  const hh = Math.floor(m / 60);
  return hh ? `${hh}h ${m - hh * 60}m` : `${m}m`;
}
export function addMinutes(time, mins) {
  const s = String(time ?? '00:00').split('.')[0];
  const [hh, mm] = s.split(':').map(Number);
  const total = (hh || 0) * 60 + (mm || 0) + Number(mins || 0);
  const wrapped = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}
export const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };

/* ---- form controls ---- */
/* Returns an Html value so it can be interpolated into any tagged template. */
export function options(list, selected, { blank = '' } = {}) {
  const head = blank ? `<option value="">${esc(blank)}</option>` : '';
  return html(head + list.map((o) => {
    const value = typeof o === 'string' ? o : o.value;
    const label = typeof o === 'string' ? o : o.label;
    return `<option value="${esc(value)}"${String(value) === String(selected ?? '') ? ' selected' : ''}>${esc(label)}</option>`;
  }).join(''));
}
/* Builds an option object from an item, for selects whose value and label differ. */
export const optionLabel = (key, labelKey = key) => (item) => ({ value: String(item[key]), label: String(item[labelKey]) });
let fieldSeq = 0;
export const field = (label, inner, hint) => {
  const innerHTML = unwrap(inner);
  const hintHTML = hint ? `<span class="hint">${esc(hint)}</span>` : '';
  const m = innerHTML.match(/^\s*<(input|select|textarea)(?![^>]*\bid=")/);
  if (m) {
    /* A lone control gets an id so the caption label points at it. Controls
     * inside their own <label> (the .ck pattern) keep their implicit association. */
    const id = `fld-${++fieldSeq}`;
    const at = m.index + m[0].length;
    const tagged = innerHTML.slice(0, at) + ` id="${id}"` + innerHTML.slice(at);
    return html(`<div class="field"><label for="${id}">${esc(label)}</label>${tagged}${hintHTML}</div>`);
  }
  return html(`<div class="field"><label>${esc(label)}</label>${innerHTML}${hintHTML}</div>`);
};
export const textInput = (name, value, attrs = '') =>
  html(`<input name="${esc(name)}" value="${esc(value ?? '')}" ${attrs}>`);
/* The 4th argument is either an attribute string or the options object ({ blank }),
 * so call sites can ask for a blank choice either way. */
export function selectInput(name, list, value, attrsOrOpts = '', maybeOpts) {
  const asObject = attrsOrOpts !== null && typeof attrsOrOpts === 'object';
  const attrs = asObject ? '' : attrsOrOpts;
  const opts = asObject ? attrsOrOpts : maybeOpts;
  return html(`<select name="${esc(name)}" ${attrs}>${unwrap(options(list, value, opts))}</select>`);
}
export const textareaInput = (name, value, rows = 4, attrs = '') =>
  html(`<textarea name="${esc(name)}" rows="${rows}" ${attrs}>${esc(value ?? '')}</textarea>`);
export const hidden = (name, value) => html(`<input type="hidden" name="${esc(name)}" value="${esc(value ?? '')}">`);
export const collect = (root) => {
  const out = {};
  root.querySelectorAll('input[name], select[name], textarea[name]').forEach((el) => { out[el.name] = el.value; });
  return out;
};

/* ---- toasts ---- */
export function toast(message, kind = 'ok') {
  const root = document.getElementById('toasts');
  if (!root) return;
  const node = document.createElement('div');
  node.className = `toast ${kind}`;
  node.textContent = message;
  root.append(node);
  setTimeout(() => { node.style.opacity = '0'; setTimeout(() => node.remove(), 320); }, 2600);
}
/* Destructive actions get an Undo affordance instead of a confirm modal. The
 * undo callback reverses the write; the toast lingers until it is used or
 * dismissed. */
export function toastUndo(message, undo) {
  const root = document.getElementById('toasts');
  if (!root) return;
  const node = document.createElement('div');
  node.className = 'toast err';
  const label = document.createElement('span');
  label.textContent = message;
  const btn = document.createElement('button');
  btn.className = 'toast-undo';
  btn.textContent = 'Undo';
  let done = false;
  const dismiss = () => { if (done) return; done = true; node.style.opacity = '0'; setTimeout(() => node.remove(), 320); };
  btn.addEventListener('click', () => { undo(); dismiss(); toast('Restored.', 'ok'); });
  node.append(label, btn);
  root.append(node);
  setTimeout(dismiss, 6000);
}

/* ---- modal ---- */
export function openModal({ title, bodyHTML = '', footHTML = '', wide = false }) {
  const root = document.getElementById('modal-root');
  root.hidden = false;
  root.innerHTML = unwrap(h`<div class="modal-scrim" data-close></div>
    <div class="modal${wide ? html(' wide') : html('')}" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="modal-head"><h2>${title}</h2><button class="icon" data-close aria-label="Close">&times;</button></div>
      <div class="modal-body">${bodyHTML}</div>
      ${footHTML ? h`<div class="modal-foot">${footHTML}</div>` : html('')}
    </div>`);
  const close = () => { root.hidden = true; root.innerHTML = ''; };
  root.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  const first = root.querySelector('input, select, textarea');
  if (first) setTimeout(() => first.focus(), 40);
  setTimeout(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !root.hidden) { document.removeEventListener('keydown', onKey); close(); } };
    document.addEventListener('keydown', onKey);
  }, 0);
  return { root, close };
}
export function confirmAction(message, { danger = true } = {}) {
  return new Promise((resolve) => {
    const m = openModal({
      title: 'Confirm',
      bodyHTML: h`<p style="font-size:13.5px">${message}</p>`,
      footHTML: h`<button class="btn ${danger ? html('danger') : html('primary')}" data-yes>Yes</button><button class="btn ghost" data-no>Cancel</button>`,
    });
    m.root.querySelector('[data-yes]').addEventListener('click', () => { m.close(); resolve(true); });
    m.root.querySelector('[data-no]').addEventListener('click', () => { m.close(); resolve(false); });
  });
}

/* ---- view furniture ---- */
export const pageHead = (title, toolsHTML, crumb) => h`<div class="view-head">
    <div><div class="view-title">${title}</div>${crumb ? h`<div class="crumb">${crumb}</div>` : html('')}</div>
    ${toolsHTML ? h`<div class="view-tools">${toolsHTML}</div>` : html('')}</div>`;
export const empty = (text, hint) => h`<div class="empty"><b>${text}</b>${hint ? h`<br><span>${hint}</span>` : html('')}</div>`;
export const bar = (ratio, kind = '') => {
  const pct = Math.max(0, Math.min(100, Math.round(num(ratio) * 100)));
  return html(`<span class="bar ${kind}"><i style="width:${pct}%"></i></span>`);
};
export const badge = (text, kind = '') => html(`<span class="badge ${kind}">${esc(text)}</span>`);
export const pill = (text) => html(`<span class="pill">${esc(text)}</span>`);
export const kpi = (label, value, sub, accent = '') =>
  html(`<div class="kpi ${accent}"><div class="k-label">${esc(label)}</div><div class="k-value">${esc(value)}</div><div class="k-sub">${esc(sub ?? '')}</div></div>`);

/* ---- status colour maps ---- */
export const STATUS_BADGE = { Confirmed: 'emerald', Pending: 'amber', Hold: 'red', Wrapped: 'grey', Approved: 'emerald', Paid: 'blue', Estimated: 'grey', 'Not Required': 'grey' };
export const PRIORITY_BADGE = { High: 'red', Medium: 'amber', Low: 'blue' };
export const CATEGORIES = ['Cast', 'Background/Extras', 'Props', 'Wardrobe', 'Vehicles', 'SFX', 'VFX', 'Set Dressing', 'Hair/Makeup', 'Sound/Music', 'Animals', 'Special Equipment'];
export const CAT_CLASS = {
  Cast: 'cat-cast', 'Background/Extras': 'cat-background', Props: 'cat-props', Wardrobe: 'cat-wardrobe',
  Vehicles: 'cat-vehicles', SFX: 'cat-sfx', VFX: 'cat-vfx', 'Set Dressing': 'cat-set',
  'Hair/Makeup': 'cat-hmu', 'Sound/Music': 'cat-sound', Animals: 'cat-animals', 'Special Equipment': 'cat-equipment',
};
export const SHOT_SIZES = ['ECU', 'CU', 'MCU', 'MS', 'MWS', 'WS', 'EWS', 'OTS', 'POV', 'Insert'];
export const SHOT_ANGLES = ['Eye Level', 'Low', 'High', 'Dutch', 'Overhead', 'Ground'];
export const SHOT_MOVEMENTS = ['Static', 'Pan', 'Tilt', 'Dolly', 'Track', 'Handheld', 'Steadicam', 'Gimbal', 'Crane/Jib', 'Drone'];
export const LENSES = ['18mm', '24mm', '27mm', '32mm', '35mm', '40mm', '50mm', '65mm', '75mm', '85mm', '100mm', '135mm', 'Zoom 24-105mm', 'Macro 100mm'];
export const FRAME_RATES = ['24fps', '25fps', '48fps', '60fps', '120fps'];
export const ASPECTS = ['16:9', '9:16', '2.39:1', '4:3', '1:1'];
export const DEPARTMENTS = ['Pre-Production', 'Talent & Cast', 'Crew', 'Camera & Lighting', 'Locations & Permits', 'Art/Props/Wardrobe', 'Catering & Travel', 'Post-Production', 'Contingency'];
export const CREW_DEPARTMENTS = ['Above-the-Line', 'Production', 'Direction', 'Camera', 'Lighting/Grip', 'Sound', 'Art/Set', 'Wardrobe/HMU', 'Cast', 'Talent/Influencer', 'Client'];
export const PHASES = ['Development', 'Pre-Production', 'Shoot', 'Post-Production'];
export const UNIT_TYPES = ['Days', 'Flat', 'Units'];
export const INT_EXT = ['INT', 'EXT', 'INT-EXT'];
export const DAY_NIGHT = ['DAY', 'NIGHT', 'DAWN', 'DUSK', 'MAGIC HOUR'];
export const REV_COLORS = ['White', 'Blue', 'Pink', 'Yellow', 'Green'];

/* ---- drag and drop ----
 * Items need draggable="true" plus data-id; drop zones need data-zone.
 * onDrop(id, zoneId, beforeElement) is called after a drop; beforeElement is the node
 * the item landed in front of, or null when it landed at the end. */
export function dragSystem(region, { itemSel, zoneSel, onDrop }) {
  let dragging = null;
  const clearHints = () => {
    region.querySelectorAll('.dragging').forEach((n) => n.classList.remove('dragging'));
    region.querySelectorAll('.drop-hint').forEach((n) => n.classList.remove('drop-hint'));
    region.querySelectorAll('.drop-before').forEach((n) => n.classList.remove('drop-before'));
    region.querySelectorAll('.drop-after').forEach((n) => n.classList.remove('drop-after'));
  };
  region.addEventListener('dragstart', (e) => {
    const item = e.target.closest(itemSel);
    if (!item) return;
    dragging = item;
    item.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', item.dataset.id ?? ''); } catch { /* older shells */ }
    }
  });
  region.addEventListener('dragend', () => { dragging = null; clearHints(); });
  region.addEventListener('dragover', (e) => {
    if (!dragging) return;
    const zone = e.target.closest(zoneSel);
    if (!zone) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    clearHints();
    zone.classList.add('drop-hint');
    const before = insertionPoint(zone, e.clientY, itemSel, dragging);
    if (before) before.classList.add('drop-before');
    else {
      const items = [...zone.querySelectorAll(itemSel)].filter((n) => n !== dragging);
      items[items.length - 1]?.classList.add('drop-after');
    }
  });
  region.addEventListener('drop', async (e) => {
    const zone = e.target.closest(zoneSel);
    if (!zone || !dragging) { clearHints(); return; }
    e.preventDefault();
    const before = insertionPoint(zone, e.clientY, itemSel, dragging);
    const id = dragging.dataset.id;
    dragging = null;
    clearHints();
    await onDrop(id, zone.dataset.zone ?? '', before);
  });
}
function insertionPoint(zone, y, itemSel, dragging) {
  const items = [...zone.querySelectorAll(itemSel)].filter((n) => n !== dragging && !n.contains(dragging));
  for (const item of items) {
    const box = item.getBoundingClientRect();
    if (y < box.top + box.height / 2) return item;
  }
  return null;
}

/* ---- keyboard route to the drag-and-drop zones ----
 * Each view calls moveTargets(view, { zones, onPick }) once per render and puts
 * moveButton(id) on every draggable item. onPick(id, zoneId) matches dragSystem's onDrop
 * with beforeElement always null, i.e. the item lands at the end of the destination. */
export const moveButton = (id, label = 'Move') =>
  html(`<button class="btn sm ghost" data-move="${esc(id)}" aria-haspopup="menu" aria-expanded="false">${esc(label)}</button>`);

/* An inline dropdown would be clipped by the scroll region around it (.view, .table-wrap,
   .frames, .kanban, .days-scroller), so the menu lives in #move-menu-root and is placed
   from the trigger's box in viewport coordinates. */
const MOVE = { root: null, panel: null, opener: null, title: 'Move to', zones: null, onPick: null };

function closeMove() {
  const { root, panel, opener } = MOVE;
  if (!panel) return;
  panel.remove();
  MOVE.panel = null;
  MOVE.opener = null;
  root.hidden = true;
  if (opener.isConnected) {
    opener.setAttribute('aria-expanded', 'false');
    opener.focus();
  }
}

function openMove(btn) {
  if (MOVE.panel) closeMove();
  const list = MOVE.zones(btn.dataset.move);
  if (!list.length) return;
  const root = MOVE.root;
  root.hidden = false;

  const panel = document.createElement('div');
  panel.className = 'move-menu';
  panel.setAttribute('role', 'menu');
  const id = btn.dataset.move;
  panel.innerHTML = `<div class="move-menu-label">${esc(MOVE.title)}</div>`;
  for (const z of list) {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.textContent = z.label;
    if (z.current) item.disabled = true;
    item.addEventListener('click', async () => {
      closeMove();
      await MOVE.onPick(id, z.zone);
    });
    panel.append(item);
  }
  root.append(panel);
  MOVE.panel = panel;
  MOVE.opener = btn;
  btn.setAttribute('aria-expanded', 'true');

  const box = btn.getBoundingClientRect();
  let left = box.right - panel.offsetWidth;
  if (left < 10) left = 10;
  let top = box.bottom + 4;
  if (top + panel.offsetHeight > window.innerHeight - 10) {
    top = Math.max(10, box.top - panel.offsetHeight - 4);
  }
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  panel.querySelector('button:not([disabled])')?.focus();
}

export function moveTargets(region, { title, zones, onPick }) {
  if (!MOVE.root) {
    MOVE.root = document.getElementById('move-menu-root');
    if (!MOVE.root) return;
    document.addEventListener('pointerdown', (e) => {
      if (MOVE.panel && !MOVE.panel.contains(e.target) && e.target !== MOVE.opener) closeMove();
    });
    document.addEventListener('keydown', (e) => {
      if (!MOVE.panel) return;
      if (e.key === 'Escape') { closeMove(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const items = [...MOVE.panel.querySelectorAll('button')];
      const at = items.indexOf(document.activeElement);
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      for (let i = 1; i <= items.length; i += 1) {
        const next = items[(at + step * i + items.length * 2) % items.length];
        if (next && !next.disabled) { next.focus(); break; }
      }
    });
  }
  MOVE.title = title || 'Move to';
  MOVE.zones = zones;
  MOVE.onPick = onPick;

  region.querySelectorAll('[data-move]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (MOVE.opener === btn) closeMove();
      else openMove(btn);
    });
  });
}
export function csv(rows) {
  return rows.map((r) => r.map((c) => {
    const s = String(c ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n');
}
export function downloadText(filename, text, mime = 'text/plain') {
  const a = document.createElement('a');
  a.href = `data:${mime};charset=utf-8,${encodeURIComponent(text)}`;
  a.download = filename;
  a.click();
}
