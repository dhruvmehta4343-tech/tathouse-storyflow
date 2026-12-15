/* Scene-by-scene breakdown: the 12 colour-coded categories, per scene, with counts
   and inline editing. Reads the same script_elements rows the screenplay tags write. */
import { query, insert, update, remove, restore } from '../db.mjs';
import { projectLink } from '../store.mjs';
import {
  h, html, joinHtml, unwrap, pageHead, empty, badge, pill, options, openModal, toast, toastUndo,
  field, textInput, selectInput, textareaInput, collect, int, num, fmtEighths, minutesToClock,
  csv, downloadText, CATEGORIES, CAT_CLASS,
} from '../ui.mjs';

let state = null;   /* what the last render put on screen, for quickAdd and reloads */

export async function render(view, ctx) {
  const pid = ctx.projectId;
  const scenes = (await query('select * from scenes where project_id = ? order by scene_number', [pid])).rows;
  const elements = (await query('select * from script_elements where project_id = ? order by category, name', [pid])).rows;
  const byScene = new Map();
  for (const e of elements) {
    const key = e.scene_id ?? 0;
    if (!byScene.has(key)) byScene.set(key, []);
    byScene.get(key).push(e);
  }
  const counts = new Map(CATEGORIES.map((c) => [c, elements.filter((e) => e.category === c).length]));
  const cover = ctx.query.category ?? '';
  const sceneFilter = int(ctx.query.scene);

  const shown = scenes.filter((s) => !sceneFilter || s.id === sceneFilter);
  const totals = CATEGORIES.filter((c) => counts.get(c)).length;

  const tools = h`
    <select data-cat class="btn sm" style="width:auto">${options(CATEGORIES, cover, { blank: 'All categories' })}</select>
    <select data-scene class="btn sm" style="width:auto">${options(
      scenes.map((s) => ({ value: String(s.id), label: `Scene ${s.scene_number} — ${s.synopsis || s.location_name || 'untitled'}` })),
      sceneFilter ? String(sceneFilter) : '', { blank: 'All scenes' })}</select>
    <button class="btn sm primary" data-add>＋ Element</button>
    <button class="btn sm ghost" data-export>Export CSV</button>`;

  view.innerHTML = unwrap(joinHtml([
    pageHead('Breakdown', tools, ctx.project?.title),
    h`<div class="kpi-row">
      ${kpiCell('Elements', String(elements.length), `${totals} of 12 categories used`, 'accent-amber')}
      ${kpiCell('Scenes tagged', String(scenes.filter((s) => byScene.has(s.id)).length), `${scenes.length} scenes in total`, '')}
      ${kpiCell('Cast members', String(counts.get('Cast') ?? 0), 'Speaking roles tagged from the script', 'accent-emerald')}
      ${kpiCell('Unassigned', String((byScene.get(0) ?? []).length), 'Tagged without a scene', '')}
    </div>
    <div class="bd-chips no-print">${joinHtml(CATEGORIES.map((c) => h`
      <button class="sel-chip ${CAT_CLASS[c]}${cover === c ? html(' on') : html('')}" data-jump="${c}">${c} <b class="num">${counts.get(c) ?? 0}</b></button>`))}</div>
    ${shown.length
      ? joinHtml(shown.map((s) => scenePanel(s, byScene.get(s.id) ?? [], pid)))
      : empty('No scenes yet', 'Tag script text in the Screenplay editor, or create scenes here.')}`,
  ]));

  const reload = () => render(view, ctx);
  state = { pid, scenes, elements, view, ctx };   /* quickAdd reads this after re-rendering */
  view.querySelector('[data-add]').addEventListener('click', () => elementModal({ pid, scenes, reload }, null));
  view.querySelector('[data-cat]').addEventListener('change', (e) => setQuery(ctx, { category: e.target.value }));
  view.querySelector('[data-scene]').addEventListener('change', (e) => setQuery(ctx, { scene: e.target.value }));
  view.querySelector('[data-export]').addEventListener('click', () => {
    const rows = [['Scene', 'Category', 'Element', 'Qty', 'Notes']];
    for (const s of scenes) {
      for (const e of byScene.get(s.id) ?? []) rows.push([s.scene_number, e.category, e.name, e.quantity, e.notes ?? '']);
    }
    for (const e of byScene.get(0) ?? []) rows.push(['(no scene)', e.category, e.name, e.quantity, e.notes ?? '']);
    downloadText('breakdown.csv', csv(rows), 'text/csv');
    toast('breakdown.csv exported');
  });
  for (const b of view.querySelectorAll('[data-jump]')) {
    b.addEventListener('click', () => setQuery(ctx, { category: b.dataset.jump === cover ? '' : b.dataset.jump }));
  }
  for (const b of view.querySelectorAll('[data-el]')) {
    const el = elements.find((x) => x.id === int(b.dataset.el));
    b.addEventListener('click', () => elementModal({ pid, scenes, reload }, el));
  }
  for (const b of view.querySelectorAll('[data-addev]')) {
    const scene = scenes.find((s) => s.id === int(b.dataset.addev));
    b.addEventListener('click', () => elementModal({ pid, scenes, reload }, null, scene));
  }
}

const kpiCell = (label, value, sub, accent) => h`<div class="kpi ${accent}">
  <div class="k-label">${label}</div><div class="k-value">${value}</div><div class="k-sub">${sub}</div></div>`;

function setQuery(ctx, patch) {
  const params = new URLSearchParams(ctx.query);
  for (const [k, v] of Object.entries(patch)) { if (v) params.set(k, v); else params.delete(k); }
  const q = params.toString();
  const next = `${projectLink(ctx.projectId, 'breakdown')}${q ? `?${q}` : ''}`;
  /* Setting a hash that is already the current one fires no hashchange,
   * so re-render by hand in that case (clearing a filter lands here). */
  if (location.hash === next) {
    render(document.getElementById('view'), { ...ctx, query: Object.fromEntries(params) });
  } else {
    location.hash = next;
  }
}

function scenePanel(s, list, pid) {
  const present = CATEGORIES.filter((c) => list.some((e) => e.category === c));
  const strip = s.int_ext === 'EXT' ? 'ext' : s.int_ext === 'INT-EXT' ? 'mix' : 'int';
  const night = s.day_night === 'NIGHT' || s.day_night === 'DUSK' || s.day_night === 'MAGIC HOUR';
  return h`<section class="panel bd-scene">
    <div class="panel-head">
      <div class="panel-title">
        <span class="bd-flag ${strip}${night ? html(' night') : html('')}">Sc ${s.scene_number}</span>
        ${badge(s.int_ext, s.int_ext === 'EXT' ? 'amber' : 'blue')} ${badge(s.day_night, night ? 'violet' : 'amber')}
        <span class="muted">${s.location_name || 'No location'}</span>
      </div>
      <div class="btn-row">
        <span class="pill">${fmtEighths(s.page_eighths)}</span>
        <span class="pill">${minutesToClock(s.estimated_minutes)}</span>
        ${s.shoot_day_id ? html('') : badge('Boneyard', 'grey')}
        <button class="btn sm ghost" data-addev="${s.id}">＋ Element</button>
      </div>
    </div>
    ${s.synopsis ? h`<div class="bd-syn">${s.synopsis}</div>` : html('')}
    ${present.length
      ? h`<table class="grid"><thead><tr><th>Category</th><th>Elements</th><th class="right">Qty</th></tr></thead><tbody>
        ${joinHtml(present.map((c) => {
          const items = list.filter((e) => e.category === c);
          const qty = items.reduce((t, e) => t + num(e.quantity), 0);
          return h`<tr>
            <td class="${CAT_CLASS[c]}">${c}</td>
            <td>${joinHtml(items.map((e) => h`<button class="pill bd-el" data-el="${e.id}" title="Edit — ${e.notes || 'no notes'}">${e.name}${num(e.quantity) > 1 ? ` ×${num(e.quantity)}` : ''}</button>`))}</td>
            <td class="right num">${qty}</td>
          </tr>`;
        }))}</tbody></table>`
      : empty('Nothing tagged for this scene', 'Open the Screenplay editor and select text, or add elements here.')}
    <div class="bd-foot"><a class="btn sm ghost" href="${projectLink(pid, 'script')}">Open screenplay</a>
      <a class="btn sm ghost" href="${projectLink(pid, 'schedule')}">Stripboard</a></div>
  </section>`;
}

function elementModal({ pid, scenes, reload }, element, presetScene) {
  const sceneOf = element ? scenes.find((x) => x.id === element.scene_id) : presetScene;
  const labels = scenes.map((s) => ({ value: String(s.id), label: `${s.scene_number} — ${s.synopsis || s.location_name || 'untitled'}` }));
  const m = openModal({
    title: element ? `Edit element — ${element.name}` : 'New breakdown element',
    bodyHTML: h`${field('Name', textInput('name', element?.name ?? '', 'autofocus required'))}
      <div class="field-row">
        ${field('Category', selectInput('category', CATEGORIES, element?.category ?? 'Props'))}
        ${field('Scene', selectInput('scene_id', labels, sceneOf ? String(sceneOf.id) : ''))}
        ${field('Quantity', textInput('quantity', String(element?.quantity ?? 1), 'type="number" min="1" step="1"'))}
      </div>
      ${field('Notes', textareaInput('notes', element?.notes ?? '', 3), 'Notes travel to Call Sheets and department lists.')}`,
    footHTML: h`${element ? h`<button class="btn danger" data-drop>Delete</button>` : html('')}
      <button class="btn primary" data-save>${element ? 'Save' : 'Add element'}</button>`,
  });
  m.root.querySelector('[data-save]').addEventListener('click', async () => {
    const form = collect(m.root);
    if (!form.name) { toast('Name the element', 'err'); return; }
    const sceneId = int(form.scene_id) || null;
    if (element) {
      await update('script_elements', element.id, {
        name: form.name, category: form.category, scene_id: sceneId, quantity: int(form.quantity) || 1, notes: form.notes ?? '',
      });
      toast('Element updated');
    } else {
      await insert('script_elements', {
        project_id: pid, scene_id: sceneId, category: form.category, name: form.name,
        quantity: int(form.quantity) || 1, notes: form.notes ?? '',
      });
      toast('Element added');
    }
    m.close();
    reload();
  });
  m.root.querySelector('[data-drop]')?.addEventListener('click', async () => {
    m.close();
    await remove('script_elements', element.id);
    toastUndo(`Deleted ${element.name}`, async () => {
      await restore('script_elements', element);
      reload();
    });
    reload();
  });
}

export async function quickAdd(ctx, action) {
  if (action === 'scene') {
    const scenes = (await query('select * from scenes where project_id = ? order by scene_number', [ctx.projectId])).rows;
    const number = scenes.reduce((m, s) => Math.max(m, int(s.scene_number) || 0), 0) + 1;
    await insert('scenes', {
      project_id: ctx.projectId, scene_number: number, int_ext: 'INT', day_night: 'DAY',
      location_name: 'New location', synopsis: `Scene ${number}`, page_eighths: 8, estimated_minutes: 15, sort_order: number,
    });
    toast('Scene created');
    ctx.reload();
    return;
  }
  const view = document.getElementById('view');
  await render(view, ctx);
  elementModal({ pid: ctx.projectId, scenes: state.scenes, reload: () => render(view, ctx) }, null);
}
