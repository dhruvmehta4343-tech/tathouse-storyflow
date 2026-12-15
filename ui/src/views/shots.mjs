/* Shot List spreadsheet + Storyboard grid.
 * Same records, three layouts: inline-editable spreadsheet, 16:9 / 9:16 storyboard cards,
 * and the 3x2 or 2x2 page grid the Print Storyboard PDF view uses.
 * Rows and cards drag within a scene and between scenes; the drop rewrites sort_order. */

import { query, insert, update, remove, transaction, upload } from '../db.mjs';
import {
  h, html, joinHtml, unwrap, pageHead, empty, badge, pill, openModal, confirmAction, toast,
  field, textInput, selectInput, textareaInput, collect, dragSystem, moveButton, moveTargets, int, num, minutesToClock,
  SHOT_SIZES, SHOT_ANGLES, SHOT_MOVEMENTS, LENSES, FRAME_RATES, ASPECTS,
} from '../ui.mjs';

const folded = new Set();          /* scenes folded away in this session */
let s = null;                      /* current render state */

const isPortrait = (a) => String(a ?? '').includes('9:16');

function layout(ctx) {
  const mode = ctx.query.mode === 'grid' || ctx.query.mode === 'table'
    ? ctx.query.mode
    : (ctx.view === 'storyboard' ? 'grid' : 'table');
  const print = ctx.query.print === '2x2' ? '2x2' : '3x2';
  return { mode, print };
}

/* ---------------- render ---------------- */
export async function render(view, ctx) {
  const pid = ctx.projectId;
  const { mode, print } = layout(ctx);
  const scenes = (await query('select * from scenes where project_id = ? order by scene_number, id', [pid])).rows;
  const shots = (await query('select * from shots where project_id = ? order by sort_order, id', [pid])).rows;

  const groups = scenes.map((scene) => ({ scene, shots: shots.filter((sh) => sh.scene_id === scene.id) }));
  const loose = shots.filter((sh) => !scenes.some((sc) => sc.id === sh.scene_id));
  if (loose.length) groups.push({ scene: null, shots: loose });

  const captured = shots.filter((sh) => sh.completed).length;
  const setup = shots.reduce((t, sh) => t + num(sh.estimated_mins), 0);
  const lensSet = new Set(shots.map((sh) => sh.lens).filter(Boolean));

  const tools = h`<div class="mode-switch no-print">
      <button data-mode="table"${mode === 'table' ? html(' class="on"') : html('')}>Shot list</button>
      <button data-mode="grid"${mode === 'grid' ? html(' class="on"') : html('')}>Storyboard</button>
    </div>
    <span class="btn-row no-print">
      <button class="btn sm ghost" data-print="3x2">Print 3x2</button>
      <button class="btn sm ghost" data-print="2x2">Print 2x2</button>
      <button class="btn sm primary" data-add>+ Shot</button>
    </span>`;

  const stats = h`<div class="kpi-row">
      <div class="kpi"><div class="k-label">Shots planned</div><div class="k-value">${shots.length}</div><div class="k-sub">${groups.length} scene group${groups.length === 1 ? '' : 's'}</div></div>
      <div class="kpi accent-emerald"><div class="k-label">Captured</div><div class="k-value">${captured}</div><div class="k-sub">${shots.length ? Math.round((captured / shots.length) * 100) : 0}% of the list</div></div>
      <div class="kpi accent-amber"><div class="k-label">Setup time</div><div class="k-value">${minutesToClock(setup)}</div><div class="k-sub">sum of per-shot estimates</div></div>
      <div class="kpi"><div class="k-label">Lenses</div><div class="k-value">${lensSet.size}</div><div class="k-sub">${[...lensSet].slice(0, 4).join(' / ') || 'none set yet'}</div></div>
    </div>`;

  const body = joinHtml(groups.map((g) => groupBlock(g, mode, print, pid)));

  s = { pid, project: ctx.project, scenes, shots, view, ctx, mode, print };
  view.innerHTML = unwrap(joinHtml([
    pageHead(mode === 'grid' ? 'Storyboard' : 'Shot List', tools, `${ctx.project?.title ?? ''} · drag a row or card, or use its Move button, to put it in another scene`),
    stats,
    groups.length ? body : empty('No shots yet', 'Add a shot, or tag scenes in the screenplay first.'),
  ]));
  wire(view, ctx);
}

function groupBlock(g, mode, print, pid) {
  const { scene, shots } = g;
  const mins = shots.reduce((t, sh) => t + num(sh.estimated_mins), 0);
  const done = shots.filter((sh) => sh.completed).length;
  const foldKey = scene ? `s${scene.id}` : 'loose';
  const head = h`<div class="shot-scene-head" data-fold="${foldKey}">
      <b>${scene ? `Sc ${scene.scene_number}` : 'Unassigned'}</b>
      <span class="truncate">${scene ? sceneHeadline(scene) : 'shots with no scene attached'}</span>
      <span class="counts">${shots.length} shot${shots.length === 1 ? '' : 's'}</span>
      ${pill(minutesToClock(mins))}
      ${done ? badge(`${done}/${shots.length} captured`, 'emerald') : html('')}
      ${scene && !scene.shoot_day_id ? badge('not scheduled', 'grey') : html('')}
      <button class="btn sm no-print" data-addshot="${scene?.id ?? ''}">+ Shot</button>
      <span class="counts no-print">${folded.has(foldKey) ? 'Show' : 'Hide'}</span>
    </div>`;

  let bodyHTML;
  if (mode === 'table') {
    bodyHTML = h`<div class="shot-table-wrap">
        <table class="grid">
          <thead><tr>
            <th class="gap"></th><th>Shot</th><th>Size</th><th>Angle</th><th>Movement</th><th>Lens</th>
            <th>FPS</th><th>Ratio</th><th>Description</th><th>Lighting / equipment</th><th>Setup</th><th>Done</th><th class="gap"></th>
          </tr></thead>
          <tbody data-zone="scene:${scene?.id ?? 0}">
            ${joinHtml(shots.map(shotRow))}
          </tbody>
        </table>
      </div>`;
  } else {
    const gridClass = print === '2x2' ? 'frames print-grid-2x2' : 'frames print-grid-3x2';
    bodyHTML = h`<div class="${gridClass}" data-zone="scene:${scene?.id ?? 0}">
        ${joinHtml(shots.map((sh) => frameCard(sh, print)))}
      </div>`;
  }

  return h`<section class="shot-group${folded.has(foldKey) ? html(' folded') : html('')}">${head}${bodyHTML}</section>`;
}

function sceneHeadline(scene) {
  const bits = [scene.int_ext, scene.day_night].filter(Boolean).join(' / ');
  return h`${bits}${scene.location_name ? html(' · ') : html('')}${scene.location_name ?? ''}`;
}

/* ---- spreadsheet row ---- */
function shotRow(sh) {
  const cellSelect = (name, list, value) =>
    selectInput(name, list, value, `draggable="false" class="inline" data-field="${name}"`);
  return h`<tr class="shot-row" data-id="${sh.id}" draggable="true">
      <td class="gap"><span class="drag-ico" aria-hidden="true">::</span></td>
      <td>${textInput('shot_number', sh.shot_number, `draggable="false" class="inline" data-field="shot_number" style="max-width:74px"`)}</td>
      <td>${cellSelect('shot_size', SHOT_SIZES, sh.shot_size)}</td>
      <td>${cellSelect('angle', SHOT_ANGLES, sh.angle)}</td>
      <td>${cellSelect('movement', SHOT_MOVEMENTS, sh.movement)}</td>
      <td>${cellSelect('lens', LENSES, sh.lens)}</td>
      <td>${cellSelect('frame_rate', FRAME_RATES, sh.frame_rate)}</td>
      <td>${cellSelect('aspect_ratio', ASPECTS, sh.aspect_ratio)}</td>
      <td>${textInput('description', sh.description, `draggable="false" class="inline" data-field="description"`)}</td>
      <td>${lightingCell(sh)}</td>
      <td>${textInput('estimated_mins', sh.estimated_mins, `draggable="false" class="inline num" type="number" min="0" step="5" data-field="estimated_mins" style="max-width:64px"`)}</td>
      <td><input type="checkbox" draggable="false" data-field="completed"${sh.completed ? html(' checked') : html('')} aria-label="captured"></td>
      <td class="gap no-print">
        <span class="btn-row">
          <button class="btn sm icon ghost" data-img="${sh.id}" title="Attach a storyboard frame">Img</button>
          ${moveButton(sh.id, 'Move')}
          <button class="btn sm icon ghost" data-edit="${sh.id}" title="Full shot details">Edit</button>
          <button class="btn sm icon danger" data-del="${sh.id}" title="Delete shot">Del</button>
        </span>
        <input type="file" accept="image/*" data-file="${sh.id}" style="display:none">
      </td>
    </tr>`;
}

function lightingCell(sh) {
  const lines = [sh.lighting_setup, sh.equipment_notes].filter((x) => String(x ?? '').trim());
  return h`<span class="dim" style="font-size:12px">${lines.join(' · ')}</span>`;
}

/* ---- storyboard card ---- */
function frameCard(sh, print) {
  const portrait = isPortrait(sh.aspect_ratio);
  const img = sh.image_url
    ? h`<img src="${sh.image_url}" alt="Storyboard frame for shot ${sh.shot_number}" loading="lazy">`
    : h`<span class="stub-num">${sh.shot_number || sh.id}</span>`;
  const meta = joinHtml([
    sh.lens ? pill(sh.lens) : html(''),
    sh.movement && sh.movement !== 'Static' ? pill(sh.movement) : html(''),
    sh.angle && sh.angle !== 'Eye Level' ? pill(sh.angle) : html(''),
    pill(sh.frame_rate),
    num(sh.estimated_mins) ? pill(`${sh.estimated_mins}m`) : html(''),
  ]);
  return h`<article class="frame${portrait ? html(' portrait') : html('')}" data-id="${sh.id}" draggable="true">
      <div class="frame-img">
        ${img}
        <span class="size-tag">${sh.shot_size}</span>
        ${sh.completed ? html('<span class="done-tag">SHOT</span>') : html('')}
      </div>
      <div class="frame-body">
        <div class="pills">${meta}</div>
        <div class="note">${sh.description || 'no description yet'}</div>
        ${sh.lighting_setup ? h`<div class="note dim">Lighting: ${sh.lighting_setup}</div>` : html('')}
        <div class="frame-foot no-print">
          <button class="btn sm ${sh.completed ? html(' go') : html('')}" data-done="${sh.id}" draggable="false">${sh.completed ? 'Captured' : 'Mark captured'}</button>
          <span class="btn-row">
            <button class="btn sm ghost" data-img="${sh.id}" draggable="false">Frame</button>
            ${moveButton(sh.id, 'Move')}
            <button class="btn sm ghost" data-edit="${sh.id}" draggable="false">Edit</button>
            <button class="btn sm danger" data-del="${sh.id}" draggable="false">Del</button>
          </span>
          <input type="file" accept="image/*" data-file="${sh.id}" style="display:none">
        </div>
      </div>
    </article>`;
}

/* ---------------- wiring ---------------- */
function wire(view, ctx) {
  view.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setQuery(ctx, { mode: b.dataset.mode })));
  view.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', () => {
    setQuery(ctx, { mode: 'grid', print: b.dataset.print });
    toast(`Storyboard page grid set to ${b.dataset.print} — use Print in the top bar`);
  }));
  view.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => shotModal(s, null)));
  view.querySelectorAll('[data-addshot]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    shotModal(s, int(b.dataset.addshot));
  }));
  view.querySelectorAll('[data-fold]').forEach((head) => head.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    const key = head.dataset.fold;
    if (folded.has(key)) folded.delete(key); else folded.add(key);
    head.closest('.shot-group')?.classList.toggle('folded', folded.has(key));
  }));

  /* inline spreadsheet edits */
  view.querySelectorAll('tr.shot-row [data-field]').forEach((el) => {
    el.addEventListener('change', async () => {
      const id = int(el.closest('tr').dataset.id);
      const field = el.dataset.field;
      const value = field === 'completed' ? el.checked
        : field === 'estimated_mins' ? Math.max(0, int(el.value))
          : el.value.trim();
      try {
        await update('shots', id, { [field]: value });
        el.closest('tr').classList.add('saved');
        setTimeout(() => el.closest('tr')?.classList.remove('saved'), 700);
      } catch { toast('Could not save the shot', 'err'); }
    });
  });

  view.querySelectorAll('[data-done]').forEach((b) => b.addEventListener('click', async () => {
    const shot = s.shots.find((x) => x.id === int(b.dataset.done));
    if (!shot) return;
    await update('shots', shot.id, { completed: !shot.completed });
    await s.ctx.reload();
  }));
  view.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    shotModal(s, int(b.dataset.edit));
  }));
  view.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const id = int(b.dataset.del);
    if (!(await confirmAction('Delete this shot? Its logged takes go with it.'))) return;
    await remove('shots', id);
    toast('Shot deleted');
    await s.ctx.reload();
  }));

  /* storyboard frame uploads */
  view.querySelectorAll('[data-img]').forEach((b) => b.addEventListener('click', () => {
    view.querySelector(`[data-file="${b.dataset.img}"]`)?.click();
  }));
  view.querySelectorAll('[data-file]').forEach((input) => input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const id = int(input.dataset.file);
    try {
      const res = await upload(file, 'storyboard');
      if (!res.url) { toast('File uploads need the built program (they are not available in the static preview)', 'err'); return; }
      await update('shots', id, { image_url: res.url });
      toast(`Frame attached (${Math.round(res.bytes / 1024)} KB)`);
      await s.ctx.reload();
    } catch { toast('Upload failed', 'err'); }
  }));

  /* drag and drop, plus the keyboard Move button (lands the shot at the end of the target) */
  const itemSel = s.mode === 'table' ? 'tr.shot-row' : '.frame';
  const moveShot = async (idStr, zoneId, beforeEl) => {
    const id = int(idStr);
    const sceneId = int(zoneId.replace('scene:', '')) || null;
    let order;
    if (beforeEl) {
      /* Drag path: insert in front of the row/card the pointer landed on */
      const zone = view.querySelector(`[data-zone="${zoneId}"]`);
      if (!zone) return;
      order = orderAfterDrop(zone, id, beforeEl, itemSel);
    } else {
      /* Keyboard path: append to the end; the target group may not be
         rendered yet (an empty Unassigned section, for example) */
      order = s.shots.filter((sh) => (sh.scene_id ?? null) === sceneId)
        .map((sh) => sh.id)
        .filter((sid) => sid !== id);
      order.push(id);
    }
    const stmts = order.map((sid, i) => ({
      sql: 'update shots set sort_order = ?, scene_id = ? where id = ?',
      params: [i * 10, sceneId, sid],
    }));
    try {
      await transaction(stmts);
      await s.ctx.reload();
    } catch { toast('Could not move the shot', 'err'); }
  };
  dragSystem(view, {
    itemSel,
    zoneSel: '[data-zone]',
    onDrop: moveShot,
  });
  moveTargets(view, {
    title: 'Move shot to',
    zones: (id) => {
      const shot = s.shots.find((x) => x.id === int(id));
      const here = `scene:${shot?.scene_id ?? 0}`;
      const list = s.scenes.map((sc) => ({ zone: `scene:${sc.id}`, label: `Sc ${sc.scene_number}`, current: shot?.scene_id === sc.id }));
      list.push({ zone: 'scene:0', label: 'Unassigned', current: !shot?.scene_id });
      return list;
    },
    onPick: (id, zoneId) => moveShot(id, zoneId, null),
  });
}

function orderAfterDrop(zone, draggedId, beforeEl, itemSel) {
  const ids = [...zone.querySelectorAll(itemSel)]
    .map((n) => int(n.dataset.id))
    .filter((x) => x && x !== draggedId);
  const at = beforeEl ? ids.indexOf(int(beforeEl.dataset.id)) : -1;
  if (at === -1) ids.push(draggedId); else ids.splice(at, 0, draggedId);
  return ids;
}

async function setQuery(ctx, patch) {
  const params = new URLSearchParams(ctx.query);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === '') params.delete(k); else params.set(k, String(v));
  }
  const base = ctx.view === 'storyboard' ? 'storyboard' : 'shots';
  const qs = params.toString();
  const next = `#/projects/${ctx.projectId}/${base}${qs ? `?${qs}` : ''}`;
  /* Setting a hash that is already the current one fires no hashchange,
   * so re-render by hand in that case (clearing a filter lands here). */
  if (location.hash === next) {
    await render(document.getElementById('view'), { ...ctx, query: Object.fromEntries(params) });
  } else {
    location.hash = next;
  }
}

/* ---------------- shot details ---------------- */
function shotModal(state, shotIdOrScene) {
  const editing = state.shots.find((x) => x.id === int(shotIdOrScene));
  const sceneId = editing ? editing.scene_id : int(shotIdOrScene);
  const labels = state.scenes.map((sc) => ({ value: String(sc.id), label: `Sc ${sc.scene_number} — ${sc.synopsis || sc.location_name || ''}`.trim() }));
  const pick = (name, list, value) => field(name, selectInput(name, list, value ?? ''));
  const modal = openModal({
    title: editing ? `Shot ${editing.shot_number || editing.id}` : 'New shot',
    wide: true,
    bodyHTML: h`<div class="field-row">
        ${field('Shot number', textInput('shot_number', editing?.shot_number ?? nextShotNumber(state, sceneId)))}
        ${field('Scene', selectInput('scene_id', labels, sceneId ?? ''))}
      </div>
      <div class="field-row">
        ${pick('shot_size', SHOT_SIZES, editing?.shot_size)}
        ${pick('angle', SHOT_ANGLES, editing?.angle)}
        ${pick('movement', SHOT_MOVEMENTS, editing?.movement)}
      </div>
      <div class="field-row">
        ${pick('lens', LENSES, editing?.lens)}
        ${pick('frame_rate', FRAME_RATES, editing?.frame_rate)}
        ${pick('aspect_ratio', ASPECTS, editing?.aspect_ratio)}
        ${field('Setup (minutes)', textInput('estimated_mins', editing?.estimated_mins ?? 20, 'type="number" min="0" step="5"'))}
      </div>
      ${field('Description', textareaInput('description', editing?.description ?? '', 3, 'placeholder="What happens in the frame"'))}
      <div class="field-row">
        ${field('Lighting setup', textareaInput('lighting_setup', editing?.lighting_setup ?? '', 2, 'placeholder="Key, fill, practicals, gels..."'))}
        ${field('Equipment notes', textareaInput('equipment_notes', editing?.equipment_notes ?? '', 2, 'placeholder="Tripod, slider, hawk, monitor..."'))}
      </div>
      <label class="btn-row" style="margin-top:6px">
        <input type="checkbox" name="completed"${editing?.completed ? html(' checked') : html('')}> Captured on the day
      </label>`,
    footHTML: h`${editing ? html('<button class="btn danger" data-del>Delete shot</button>') : html('')}
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn primary" data-save>${editing ? 'Save shot' : 'Add shot'}</button>`,
  });

  modal.root.querySelector('[data-save]').addEventListener('click', async () => {
    const f = collect(modal.root);
    const row = {
      shot_number: f.shot_number.trim(),
      scene_id: int(f.scene_id) || null,
      shot_size: f.shot_size,
      angle: f.angle,
      movement: f.movement,
      lens: f.lens,
      frame_rate: f.frame_rate,
      aspect_ratio: f.aspect_ratio,
      description: f.description.trim(),
      lighting_setup: f.lighting_setup.trim(),
      equipment_notes: f.equipment_notes.trim(),
      estimated_mins: Math.max(0, int(f.estimated_mins)),
      completed: f.completed === 'on' || f.completed === true,
    };
    try {
      if (editing) {
        await update('shots', editing.id, row);
        toast(`Shot ${row.shot_number || editing.id} saved`);
      } else {
        const last = (await query('select coalesce(max(sort_order),0) as n from shots where project_id = ?', [state.pid])).rows[0].n;
        await insert('shots', { project_id: state.pid, ...row, sort_order: int(last) + 10, image_url: '' });
        toast(`Shot ${row.shot_number || ''} added`.trim());
      }
      modal.close();
      await state.ctx.reload();
    } catch { toast('Could not save the shot', 'err'); }
  });
  modal.root.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!(await confirmAction('Delete this shot? Its logged takes go with it.'))) return;
    await remove('shots', editing.id);
    modal.close();
    toast('Shot deleted');
    await state.ctx.reload();
  });
}

function nextShotNumber(state, sceneId) {
  const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  const existing = new Set(state.shots.filter((sh) => sh.scene_id === sceneId).map((sh) => String(sh.shot_number).toUpperCase()));
  const base = sceneId ? String(sceneId) : 'U';
  for (const c of letters) if (!existing.has(`${base}${c}`)) return `${base}${c}`;
  return `${base}${existing.size + 1}`;
}

/* ---------------- quick add ---------------- */
/* app.mjs may call this before the hash has settled, so re-render the current
 * project's shot list first: shotModal needs this render's scenes and shots. */
export async function quickAdd(ctx, action) {
  const view = document.getElementById('view');
  if (action === 'shot' || action === 'scene') {
    await render(view, ctx);
    const firstScene = s.scenes[0]?.id ?? null;
    shotModal(s, firstScene);
    return;
  }
  await render(view, ctx);
}
