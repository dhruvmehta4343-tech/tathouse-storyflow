/* Visual Moodboards & Lookbook.
 * Each board is a panel of reference frames, hex swatches and notes. Items live in
 * the board's items_json array, so a board is one row and one save. */

import { query, insert, update, remove, restore, upload, copyText } from '../db.mjs';
import { projectLink } from '../store.mjs';
import {
  h, html, joinHtml, unwrap, pageHead, empty, badge, kpi, pill,
  options, openModal, toast, toastUndo,
  field, textInput, selectInput, textareaInput, collect, int,
} from '../ui.mjs';

const BOARD_CATS = ['Visual Tone', 'Lighting', 'Wardrobe', 'Set Design', 'Color Palette'];
const ASPECTS = [{ value: '16x9', label: 'Wide frame (16:9)' }, { value: '1x1', label: 'Square (1:1)' }, { value: '9x16', label: 'Vertical (9:16)' }];
const ASPECT_LABEL = { '16x9': '16:9', '1x1': '1:1', '9x16': '9:16' };

const rows = async (sql, params = []) => (await query(sql, params)).rows;
const asList = (v) => {
  if (Array.isArray(v)) return v;
  try { const p = JSON.parse(String(v ?? '[]')); return Array.isArray(p) ? p : []; } catch { return []; }
};
const HEX = /^#?[0-9a-fA-F]{6}$/;
const normHex = (v) => {
  const s = String(v ?? '').trim();
  if (!HEX.test(s)) return '';
  return s.startsWith('#') ? s.toUpperCase() : `#${s.toUpperCase()}`;
};
const words = (v) => String(v ?? '').split(',').map((t) => t.trim()).filter(Boolean);

let state = null;

export async function render(view, ctx) {
  const pid = ctx.projectId;
  const [boards, project] = await Promise.all([
    rows('select * from moodboards where project_id = ? order by id', [pid]),
    rows('select * from projects where id = ?', [pid]),
  ]).then((r) => [r[0], r[1][0] || null]);
  if (!project) return;

  const wanted = int(ctx.query.board);
  const open = boards.filter((b) => !wanted || b.id === wanted);
  const totalItems = boards.reduce((t, b) => t + asList(b.items_json).length, 0);
  const swatches = new Set();
  for (const b of boards) for (const it of asList(b.items_json)) if (normHex(it.color_hex)) swatches.add(normHex(it.color_hex));

  const tools = h`<div class="filter-row no-print">
      <select data-board aria-label="Board">${options(boards.map((b) => ({ value: String(b.id), label: b.board_title })), wanted || '', { blank: 'All boards' })}</select>
      <span class="toolbar-sep"></span>
      <button class="btn sm ghost" data-palette>Colour palette</button>
      <button class="btn sm" data-add-board>＋ Board</button>
      <button class="btn sm primary" data-add-item>＋ Reference</button>
    </div>`;

  view.innerHTML = unwrap(joinHtml([
    pageHead('Moodboards', tools, project.title),
    h`<div class="kpi-row">
        ${kpi('Boards', boards.length, 'Shared with the client in presentation mode')}
        ${kpi('References', totalItems, 'Frames, swatches and notes')}
        ${kpi('Colours in the look', swatches.size, 'One click copies a hex', 'violet')}
      </div>`,
    open.length
      ? joinHtml(open.map((b) => boardPanel(b, boards)))
      : empty('No boards yet', 'Create a board for lighting, wardrobe or set design, then drop references into it.'),
  ]));

  const reload = () => render(view, ctx);
  state = { pid, project, boards, view, ctx };

  view.querySelector('[data-board]')?.addEventListener('change', (e) => setQuery(ctx, { board: e.target.value }));
  view.querySelector('[data-add-board]')?.addEventListener('click', () => boardModal(state, null));
  view.querySelector('[data-palette]')?.addEventListener('click', () => paletteModal(state));
  view.querySelector('[data-add-item]')?.addEventListener('click', () => {
    const target = wanted || state.boards[0]?.id;
    if (!target) return boardModal(state, null);
    itemModal(state, target, null);
  });
  view.querySelectorAll('[data-open-board]').forEach((b) => b.addEventListener('click', () => {
    location.hash = `${projectLink(state.pid, 'moodboards')}?board=${b.dataset.openBoard}`;
  }));
  view.querySelectorAll('[data-board-add]').forEach((b) => b.addEventListener('click', () => itemModal(state, int(b.dataset.boardAdd), null)));
  view.querySelectorAll('[data-board-edit]').forEach((b) => b.addEventListener('click', () => {
    boardModal(state, state.boards.find((x) => x.id === int(b.dataset.boardEdit)));
  }));
  view.querySelectorAll('[data-board-present]').forEach((b) => b.addEventListener('click', () => {
    startPresentation(state, state.boards.find((x) => x.id === int(b.dataset.boardPresent)));
  }));
  view.querySelectorAll('[data-board-kill]').forEach((b) => b.addEventListener('click', async () => {
    const board = state.boards.find((x) => x.id === int(b.dataset.boardKill));
    if (!board) return;
    await remove('moodboards', board.id);
    toastUndo(`Deleted ${board.board_title} and its ${asList(board.items_json).length} references`, async () => {
      await restore('moodboards', board);
      await state.ctx.reload();
    });
    await state.ctx.reload();
  }));
  view.querySelectorAll('[data-item]').forEach((b) => b.addEventListener('click', () => {
    const [boardId, itemId] = b.dataset.item.split(':');
    itemModal(state, int(boardId), findItem(state, int(boardId), itemId));
  }));
  view.querySelectorAll('[data-item-kill]').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    const [boardId, itemId] = b.dataset.itemKill.split(':');
    await mutateItems(state, int(boardId), (items) => items.filter((it) => it.id !== itemId), 'Reference removed');
  }));
  view.querySelectorAll('[data-hex]').forEach((c) => c.addEventListener('click', async (e) => {
    e.stopPropagation();
    const hex = c.dataset.hex;
    try { await copyText(hex); toast(`${hex} copied`); } catch { toast('Copy was blocked by the browser', 'err'); }
  }));
  /* clicking a frame opens presentation mode from that frame */
  view.querySelectorAll('[data-present-from]').forEach((f) => f.addEventListener('click', () => {
    const board = state.boards.find((x) => x.id === int(f.dataset.board));
    if (!board) return;
    const items = asList(board.items_json);
    startPresentation(state, board, items.findIndex((it) => it.id === f.dataset.presentFrom));
  }));
}

function boardPanel(board, boards) {
  const items = asList(board.items_json);
  const hexes = items.map((it) => normHex(it.color_hex)).filter(Boolean);
  const chips = hexes.map((hx) => h`<button class="hex-chip" data-hex="${hx}" type="button" title="Copy ${hx}"><i style="background:${hx}"></i>${hx}</button>`);
  return h`<section class="panel" data-board="${board.id}">
      <div class="board-head no-print">
        <div class="panel-title">
          <b>${board.board_title}</b>
          ${badge(board.category, '')}
          <span class="muted">${items.length} reference${items.length === 1 ? '' : 's'}</span>
        </div>
        <div class="btn-row">
          ${chips.length ? joinHtml(chips.slice(0, 6)) : html('')}
          <button class="btn sm go" data-board-present="${board.id}">Presentation mode</button>
          <button class="btn sm" data-board-add="${board.id}">＋ Reference</button>
          <button class="btn sm ghost" data-board-edit="${board.id}">Rename</button>
          ${boards.length > 1 ? html(`<button class="btn sm danger" data-board-kill="${board.id}">Delete</button>`) : html('')}
        </div>
      </div>
      ${items.length
        ? h`<div class="masonry">${joinHtml(items.map((it) => frame(board.id, it)))}</div>`
        : h`<div style="padding:12px">${empty('This board is empty', 'Add a still, a colour swatch or a note.')}</div>`}
    </section>`;
}

function frame(boardId, it) {
  const hex = normHex(it.color_hex);
  const aspect = ASPECTS.some((a) => a.value === it.aspect) ? it.aspect : '16x9';
  const tags = words(it.tags).map((t) => pill(t));
  const media = it.image_url
    ? h`<div class="m-img img-${aspect}"><img src="${it.image_url}" alt="${it.caption ?? ''}"></div>`
    : hex
      ? h`<div class="m-img img-${aspect}" style="background:${hex}"></div>`
      : h`<div class="m-img img-${aspect} grad"></div>`;
  return h`<figure class="m-item" data-id="${it.id}" data-present-from="${it.id}" data-board="${boardId}" title="Open in presentation mode">
      ${media}
      <figcaption class="m-cap">${it.caption || (hex ? 'Colour reference' : 'Reference')}</figcaption>
      <div class="m-tags">
        ${joinHtml(tags)}
        ${hex ? html(`<button class="hex-chip" data-hex="${hex}" type="button" title="Copy ${hex}"><i style="background:${hex}"></i>${hex}</button>`) : html('')}
        <button class="btn sm ghost" data-item="${boardId}:${it.id}" type="button">Edit</button>
        <button class="btn sm danger" data-item-kill="${boardId}:${it.id}" type="button">✕</button>
      </div>
    </figure>`;
}

const findItem = (state, boardId, itemId) => {
  const board = state.boards.find((b) => b.id === boardId);
  return asList(board?.items_json).find((it) => it.id === itemId) ?? null;
};

/* items_json is a single column, so every edit rewrites the whole array */
async function mutateItems(state, boardId, change, message) {
  const board = state.boards.find((b) => b.id === boardId);
  if (!board) return;
  const items = change(asList(board.items_json));
  try {
    await update('moodboards', boardId, { items_json: JSON.stringify(items) });
    if (message) toast(message);
    await state.ctx.reload();
  } catch { toast('Could not save the board', 'err'); }
}

/* ---------------- boards ---------------- */
function boardModal(state, board) {
  const modal = openModal({
    title: board ? board.board_title : 'New moodboard',
    bodyHTML: h`${field('Board title', textInput('board_title', board?.board_title ?? '', 'autofocus required placeholder="Lighting & Cinematography"'))}
      ${field('Category', selectInput('category', BOARD_CATS, board?.category ?? 'Visual Tone'))}`,
    footHTML: h`${board ? html('<button class="btn danger" data-del>Delete board</button>') : html('')}
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn primary" data-save>${board ? 'Save board' : 'Create board'}</button>`,
  });
  modal.root.querySelector('[data-save]').addEventListener('click', async () => {
    const f = collect(modal.root);
    const title = f.board_title.trim();
    if (!title) { toast('Give the board a title', 'err'); return; }
    try {
      if (board) { await update('moodboards', board.id, { board_title: title, category: f.category }); toast('Board saved'); }
      else { await insert('moodboards', { project_id: state.pid, board_title: title, category: f.category, items_json: '[]' }); toast('Board created'); }
      modal.close();
      await state.ctx.reload();
    } catch { toast('Could not save the board', 'err'); }
  });
  modal.root.querySelector('[data-del]')?.addEventListener('click', async () => {
    await remove('moodboards', board.id);
    modal.close();
    toastUndo(`Deleted ${board.board_title} and its ${asList(board.items_json).length} references`, async () => {
      await restore('moodboards', board);
      await state.ctx.reload();
    });
    await state.ctx.reload();
  });
}

/* ---------------- one reference ---------------- */
function itemModal(state, boardId, item) {
  const board = state.boards.find((b) => b.id === boardId) ?? state.boards[0];
  if (!board) { toast('Create a board first', 'err'); return; }
  const modal = openModal({
    title: item ? 'Edit reference' : `New reference — ${board.board_title}`,
    wide: true,
    bodyHTML: h`${field('Caption / note', textareaInput('caption', item?.caption ?? '', 3, 'autofocus placeholder="Hard key from camera left, practical neon in the background"'))}
      <div class="field-row">
        ${field('Frame shape', selectInput('aspect', ASPECTS, item?.aspect ?? '16x9'))}
        ${field('Colour swatch', textInput('color_hex', item?.color_hex ?? '', 'placeholder="#2A3340"'))}
      </div>
      ${field('Image URL (optional)', textInput('image_url', item?.image_url ?? '', 'placeholder="https://… or leave empty and upload"'))}
      ${field('Tags', textInput('tags', Array.isArray(item?.tags) ? item.tags.join(', ') : (item?.tags ?? ''), 'placeholder="contrast, night, tungsten"'), 'Comma separated. Tags show on the frame and in the palette view.')}
      <div class="btn-row"><button class="btn" data-upload>＋ Upload an image instead</button><input class="hidden" type="file" accept="image/*" data-upload-file></div>`,
    footHTML: h`${item ? html('<button class="btn danger" data-del>Remove reference</button>') : html('')}
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn primary" data-save>${item ? 'Save reference' : 'Add reference'}</button>`,
  });

  let uploaded = null;
  modal.root.querySelector('[data-upload]').addEventListener('click', () => modal.root.querySelector('[data-upload-file]')?.click());
  modal.root.querySelector('[data-upload-file]').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const res = await upload(file, 'moodboards');
    if (!res.url) { toast('File uploads need the built program (they are not available in the static preview)', 'err'); return; }
    uploaded = res.url;
    modal.root.querySelector('input[name="image_url"]').value = res.url;
    toast(`Image attached (${Math.round(res.bytes / 1024)} KB)`);
  });

  modal.root.querySelector('[data-save]').addEventListener('click', async () => {
    const f = collect(modal.root);
    const hex = normHex(f.color_hex);
    if (f.color_hex && !hex) { toast('Use a 6-digit hex like #1B2129', 'err'); return; }
    const row = {
      caption: f.caption.trim(),
      aspect: f.aspect,
      color_hex: hex,
      image_url: (uploaded ?? f.image_url).trim(),
      tags: words(f.tags),
      updated_at: new Date().toISOString(),
    };
    await mutateItems(state, board.id, (items) => {
      if (item) return items.map((it) => (it.id === item.id ? { ...it, ...row } : it));
      return [...items, { id: `m${items.length + 1}-${Date.now()}`, ...row }];
    }, item ? 'Reference saved' : 'Reference added');
    modal.close();
  });
  modal.root.querySelector('[data-del]')?.addEventListener('click', async () => {
    const before = board.items_json;
    /* items ride in the board row's JSON blob, so undo puts the blob back as it was */
    await mutateItems(state, board.id, (items) => items.filter((it) => it.id !== item.id), null);
    toastUndo(`Removed ${item.caption || 'that reference'}`, async () => {
      await update('moodboards', board.id, { items_json: before });
      await state.ctx.reload();
    });
    modal.close();
  });
}

/* ---------------- palette read-out ---------------- */
function paletteModal(state) {
  const swatches = new Map();
  for (const b of state.boards) {
    for (const it of asList(b.items_json)) {
      const hx = normHex(it.color_hex);
      if (!hx) continue;
      const seen = swatches.get(hx) ?? { hex: hx, where: [] };
      seen.where.push(b.board_title);
      swatches.set(hx, seen);
    }
  }
  const list = [...swatches.values()];
  const modal = openModal({
    title: 'Colour palette across every board',
    wide: true,
    bodyHTML: list.length
      ? h`<div class="masonry">${joinHtml(list.map((s) => h`<div class="m-item">
            <div class="m-img img-1x1" style="background:${s.hex}"></div>
            <div class="m-cap"><button class="hex-chip" data-copy-hex="${s.hex}" type="button"><i style="background:${s.hex}"></i>${s.hex}</button></div>
            <div class="m-tags">${joinHtml(s.where.map((w) => pill(w)))}</div>
          </div>`))}</div>
        <div class="btn-row"><button class="btn" data-copy-all>Copy all as CSS variables</button></div>`
      : empty('No swatches yet', 'Add a colour to a reference and it appears here.'),
    footHTML: html('<button class="btn ghost" data-close>Close</button>'),
  });
  const copy = async (text, msg) => { try { await copyText(text); toast(msg); } catch { toast('Copy was blocked by the browser', 'err'); } };
  modal.root.querySelectorAll('[data-copy-hex]').forEach((b) => b.addEventListener('click', () => copy(b.dataset.copyHex, `${b.dataset.copyHex} copied`)));
  modal.root.querySelector('[data-copy-all]')?.addEventListener('click', () => copy(
    list.map((s, i) => `--colour-${i + 1}: ${s.hex};`).join('\n'),
    'Palette copied as CSS variables',
  ));
  modal.root.querySelector('[data-close]').addEventListener('click', modal.close);
}

/* ---------------- client presentation mode ---------------- */
let presenter = null;

function startPresentation(state, board, from = 0) {
  if (!board) return;
  const items = asList(board.items_json);
  if (!items.length) { toast('This board has no references to show', 'err'); return; }
  closePresentation();
  let i = Math.max(0, Math.min(items.length - 1, from));
  presenter = document.createElement('div');
  presenter.className = 'presentation';
  presenter.innerHTML = '';
  document.body.appendChild(presenter);
  const paint = () => {
    const it = items[i];
    const hex = normHex(it.color_hex);
    const stage = it.image_url
      ? h`<img src="${it.image_url}" alt="${it.caption ?? ''}">`
      : hex
        ? h`<div class="grad" style="background:${hex}"></div>`
        : html('<div class="grad"></div>');
    presenter.innerHTML = unwrap(h`<div class="board-head" style="border:0;width:100%">
          <div class="panel-title"><b>${board.board_title}</b>${badge(board.category, '')}</div>
          <div class="btn-row">
            <button class="btn sm" data-prev>‹ Previous</button>
            <span class="muted">${i + 1} / ${items.length}</span>
            <button class="btn sm" data-next>Next ›</button>
            <button class="btn sm ghost" data-stop>Exit</button>
          </div>
        </div>
        <div class="stage">${stage}</div>
        <div class="cap">${it.caption || ''}${hex ? html(` <span class="mono">${hex}</span>`) : html('')}
          ${words(it.tags).length ? joinHtml(words(it.tags).map((t) => pill(t))) : html('')}</div>`);
    presenter.querySelector('[data-prev]')?.addEventListener('click', () => { i = (i - 1 + items.length) % items.length; paint(); });
    presenter.querySelector('[data-next]')?.addEventListener('click', () => { i = (i + 1) % items.length; paint(); });
    presenter.querySelector('[data-stop]')?.addEventListener('click', closePresentation);
  };
  paint();
  const keys = (e) => {
    if (e.key === 'Escape') { closePresentation(); return; }
    if (e.key === 'ArrowRight') { i = (i + 1) % items.length; paint(); }
    if (e.key === 'ArrowLeft') { i = (i - 1 + items.length) % items.length; paint(); }
  };
  document.addEventListener('keydown', keys);
  presenter.dataset.bound = '1';
  presenter._keys = keys;
}

function closePresentation() {
  if (!presenter) return;
  if (presenter._keys) document.removeEventListener('keydown', presenter._keys);
  presenter.remove();
  presenter = null;
}

async function setQuery(ctx, patch) {
  const params = new URLSearchParams(ctx.query);
  for (const [k, v] of Object.entries(patch)) {
    if (v) params.set(k, String(v)); else params.delete(k);
  }
  const qs = params.toString();
  const next = `${projectLink(ctx.projectId, 'moodboards')}${qs ? `?${qs}` : ''}`;
  if (location.hash === next) await render(document.getElementById('view'), { ...ctx, query: Object.fromEntries(params) });
  else location.hash = next;
}

/* app.mjs may call this before the hash has settled. */
export async function quickAdd(ctx, action) {
  const view = document.getElementById('view');
  await render(view, ctx);
  if (action === 'board') boardModal(state, null);
  else if (action === 'item' || action === 'reference') itemModal(state, int(ctx.query.board) || state.boards[0]?.id, null);
}
