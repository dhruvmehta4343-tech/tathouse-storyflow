/* Block-based screenplay editor: Tab/Enter cycle block types, automatic 1/8th page
   calculation per scene, revision-colour highlighting and select-to-tag breakdown. */
import { query, insert, update, remove, restore, transaction } from '../db.mjs';
import { projectLink } from '../store.mjs';
import {
  h, joinHtml, unwrap, esc, pageHead, empty, badge, pill, options, openModal, confirmAction,
  toast, toastUndo, field, textInput, selectInput, textareaInput, collect, int, num,
  fmtEighths, eighthsFromPages, CATEGORIES, CAT_CLASS, REV_COLORS,
} from '../ui.mjs';

const CYCLE = ['Scene Heading', 'Action', 'Character', 'Parenthetical', 'Dialogue', 'Transition'];
const slugOf = (t) => String(t ?? '').trim().toLowerCase().replace(/[^\w]+/g, '-').slice(0, 48) || 'scene';
const nextId = (blocks) => `b${blocks.reduce((m, b) => Math.max(m, int(String(b.id ?? '').replace(/^b/, '')) || 0), 0) + 1}`;
const editKey = (pid, scriptId, id) => `sf-edited:${pid}:${scriptId}:${id}`;
const revKind = (c) => ({ White: 'grey', Blue: 'blue', Pink: 'red', Yellow: 'amber', Green: 'emerald' }[c] ?? 'grey');
const cycleType = (type, dir) => CYCLE[(CYCLE.indexOf(type) + (dir > 0 ? 1 : CYCLE.length - 1)) % CYCLE.length];
const locFromSlug = (t) => String(t).replace(/^(INT-EXT|INT|EXT)\.?\s*/i, '').split(/\s+-\s+/)[0].trim().slice(0, 120);
const headDay = (t) => ['DAY', 'NIGHT', 'DAWN', 'DUSK', 'MAGIC HOUR'].find((k) => String(t).toUpperCase().endsWith(k)) ?? 'DAY';
const sceneLabel = (s) => `${s.scene_number} — ${s.synopsis || s.location_name || 'untitled'}`;
const readBlocks = (doc) => Array.from(doc.querySelectorAll('.blk')).map((row) => ({
  id: row.dataset.id,
  type: row.dataset.type,
  content: row.querySelector('textarea').value,
  ...(row.dataset.linked ? { scene: row.dataset.linked } : {}),
  ...(row.classList.contains('tagged') ? { tagged: true } : {}),
}));

export async function render(view, ctx) {
  const pid = ctx.projectId;
  const scripts = (await query('select * from scripts where project_id = ? order by id', [pid])).rows;
  if (!scripts.length) {
    const { row } = await insert('scripts', {
      project_id: pid,
      title: `${ctx.project?.title ?? 'Script'} — v1`,
      version_label: 'v1',
      revision_color: 'White',
      blocks_json: [{ id: 'b1', type: 'Scene Heading', content: 'INT. PRIMARY LOCATION - DAY' }, { id: 'b2', type: 'Action', content: '' }],
    });
    scripts.push(row);
  }
  const script = scripts.find((s) => s.id === int(ctx.query.script)) ?? scripts[0];
  const blocks = Array.isArray(script.blocks_json) ? script.blocks_json.map((b) => ({ ...b })) : [];
  const scenes = (await query('select * from scenes where project_id = ? order by scene_number', [pid])).rows;
  const elements = (await query('select * from script_elements where project_id = ? order by category, name', [pid])).rows;
  const s = { pid, project: ctx.project, scripts, script, blocks, scenes, elements, view };

  const tools = h`
    <select data-script class="btn sm" style="width:auto">${options(scripts.map((x) => x.title), script.title)}</select>
    <select data-rev class="btn sm" style="width:auto">${options(REV_COLORS, script.revision_color)}</select>
    <button class="btn sm" data-addblock>＋ Block</button>
    <a class="btn sm ghost" href="${projectLink(pid, 'breakdown')}">Breakdown →</a>`;

  view.innerHTML = unwrap(joinHtml([
    pageHead('Screenplay', tools, ctx.project?.title),
    h`<div class="script-layout">
      <div class="script-col">
        <div class="script-meta">
          ${h`<input class="inline" data-title value="${script.title}" aria-label="Script title" />`}
          ${h`<input class="inline" data-version value="${script.version_label}" aria-label="Version label" style="max-width:80px" />`}
          <span>${badge(script.revision_color, revKind(script.revision_color))}</span>
          <span class="pill">${blocks.length} blocks</span>
          <button class="btn sm primary" data-save>Save script</button>
        </div>
        <div class="script-doc revision-${script.revision_color}">
          ${blocks.length
            ? joinHtml(blocks.map((b) => blockRow(b, script, pid)))
            : empty('Empty script', 'Press Enter on a block to add the next one, Tab to change its type.')}
        </div>
        <div class="legend no-print">
          <span>Scene Heading blocks sync to stripboard scenes, with page eighths counted from the blocks between them.</span>
          <button class="link-btn" data-sellink>＋ Create a scene for the selected text</button>
        </div>
      </div>
      <aside class="script-side">
        <h3>Scene ledger</h3>
        ${ledger(scenes, pid)}
        <h3>Breakdown tags <span class="muted">${elements.length}</span></h3>
        ${tags(elements)}
        <h3>Type cycle</h3>
        <div class="type-cycle">
          <kbd>Tab</kbd> on a block cycles its type<br />
          <b>${CYCLE.join(' → ')}</b><br />
          <kbd>Enter</kbd> adds a block below, keeping the type
        </div>
        <div class="hint">Select any line of action, dialogue or a prop name and release the mouse to tag it into one of the 12 breakdown categories.</div>
      </aside>
    </div>`,
  ]));

  wire(s);
}

function blockRow(b, script, pid) {
  const type = CYCLE.includes(b.type) ? b.type : 'Action';
  const edited = localStorage.getItem(editKey(pid, script.id, b.id)) === '1';
  return h`<div class="blk${edited ? ' edited' : ''}${b.tagged ? ' tagged' : ''}" data-id="${b.id}" data-type="${type}">
    <div class="blk-tools no-print">
      <button class="btn sm ghost" data-cycle data-dir="-1" title="Previous type">‹</button>
      <button class="btn sm ghost" data-type title="Click to cycle type">${type}</button>
      <button class="btn sm ghost" data-cycle data-dir="1" title="Next type">›</button>
      <button class="btn sm ghost" data-tag title="Tag the selection into the breakdown">Tag</button>
      <button class="btn sm ghost" data-newbelow title="Insert a block below">＋</button>
      <button class="btn sm ghost" data-del title="Delete this block">×</button>
    </div>
    ${h`<textarea rows="1" data-content>${b.content ?? ''}</textarea>`}
  </div>`;
}

function ledger(scenes, pid) {
  if (!scenes.length) return empty('No scenes yet', 'Save the script and Scene Heading blocks become scenes.');
  return h`<div class="element-list">${joinHtml(scenes.map((sc) => h`
    <div class="element-row">
      <b class="num">${sc.scene_number}</b>
      <span>${badge(sc.int_ext, sc.int_ext === 'EXT' ? 'amber' : 'blue')} ${badge(sc.day_night, sc.day_night === 'DAY' ? 'amber' : 'violet')}</span>
      <span class="num">${fmtEighths(sc.page_eighths)}</span>
      <a class="btn sm ghost" href="${projectLink(pid, 'schedule')}">Board</a>
    </div>`))}</div>`;
}

function tags(elements) {
  if (!elements.length) return empty('Nothing tagged yet', 'Select script text and pick a category.');
  const byCat = new Map();
  for (const e of elements) {
    if (!byCat.has(e.category)) byCat.set(e.category, []);
    byCat.get(e.category).push(e);
  }
  return h`<div class="element-list">${joinHtml(CATEGORIES.filter((c) => byCat.has(c)).map((c) => h`
    <div class="element-row ${CAT_CLASS[c]}">
      <b>${c}</b>
      <span>${joinHtml(byCat.get(c).map((e) => h`<button class="pill" data-elname="${e.id}" title="Edit this tag">${e.name}${num(e.quantity) > 1 ? ` ×${num(e.quantity)}` : ''}</button>`))}</span>
    </div>`))}</div>`;
}

/* ---------- wiring ---------- */

function refresh(s, focusIndex) {
  const top = s.view.scrollTop;
  render(s.view, { projectId: s.pid, project: s.project, query: { script: s.script.id } });
  s.view.scrollTop = top;
  if (focusIndex != null) s.view.querySelectorAll('.blk')[focusIndex]?.querySelector('textarea')?.focus();
}

function wire(s) {
  const view = s.view;
  const doc = view.querySelector('.script-doc');

  const persist = async (blocks) => {
    s.blocks = blocks;
    await update('scripts', s.script.id, { blocks_json: JSON.stringify(blocks), updated_at: new Date().toISOString() });
  };

  view.querySelector('[data-save]').addEventListener('click', async () => {
    const blocks = readBlocks(doc);
    await update('scripts', s.script.id, {
      title: view.querySelector('[data-title]').value.trim() || s.script.title,
      version_label: view.querySelector('[data-version]').value.trim() || 'v1',
      blocks_json: JSON.stringify(blocks),
      updated_at: new Date().toISOString(),
    });
    await syncScenes(s, blocks);
    toast('Script saved');
    refresh(s);
  });

  view.querySelector('[data-rev]').addEventListener('change', async (e) => {
    await update('scripts', s.script.id, { revision_color: e.target.value });
    s.script.revision_color = e.target.value;
    toast(`Revision colour set to ${e.target.value}`);
    refresh(s);
  });

  view.querySelector('[data-script]').addEventListener('change', (e) => {
    const target = s.scripts.find((x) => x.title === e.target.value);
    if (target) location.hash = `${projectLink(s.pid, 'script')}?script=${target.id}`;
  });

  const insertBlock = async (index, type) => {
    const blocks = readBlocks(doc);
    blocks.splice(index + 1, 0, { id: nextId(blocks), type, content: '' });
    await persist(blocks);
    refresh(s, index + 1);
  };
  view.querySelector('[data-addblock]').addEventListener('click', () => insertBlock(readBlocks(doc).length - 1, 'Action'));
  view.querySelector('[data-sellink]').addEventListener('click', () => sceneModal(s));

  const setType = (row, type) => {
    row.dataset.type = type;
    row.setAttribute('data-type', type);
    row.querySelector('[data-type]').textContent = type;
    markEdited(s, row);
  };

  for (const row of doc.querySelectorAll('.blk')) {
    const ta = row.querySelector('textarea');
    autoGrow(ta);
    ta.addEventListener('input', () => {
      autoGrow(ta);
      markEdited(s, row);
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        setType(row, cycleType(row.dataset.type, 1));
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        const index = readBlocks(doc).findIndex((b) => b.id === row.dataset.id);
        insertBlock(index, row.dataset.type === 'Scene Heading' ? 'Action' : row.dataset.type);
      }
    });
    row.querySelector('[data-type]').addEventListener('click', () => setType(row, cycleType(row.dataset.type, 1)));
    for (const b of row.querySelectorAll('[data-cycle]')) {
      b.addEventListener('click', () => setType(row, cycleType(row.dataset.type, int(b.dataset.dir) || 1)));
    }
    row.querySelector('[data-newbelow]').addEventListener('click', () => {
      insertBlock(readBlocks(doc).findIndex((b) => b.id === row.dataset.id), 'Action');
    });
    row.querySelector('[data-del]').addEventListener('click', async () => {
      localStorage.removeItem(editKey(s.pid, s.script.id, row.dataset.id));
      await persist(readBlocks(doc).filter((b) => b.id !== row.dataset.id));
      refresh(s);
    });
    row.querySelector('[data-tag]').addEventListener('click', () => {
      const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
      tagPopover(s, row, sel || ta.value.trim());
    });
  }

  let lastSel = '';
  doc.addEventListener('mouseup', () => {
    const sel = String(window.getSelection() ?? '').trim();
    if (!sel || sel === lastSel) return;
    lastSel = sel;
    tagPopover(s, nearestBlock(), sel);
  });
  doc.addEventListener('dblclick', (e) => {
    if (e.target.closest('.blk-tools')) return;
    const row = e.target.closest('.blk');
    if (!row) return;
    tagPopover(s, row, String(window.getSelection() ?? '').trim() || row.querySelector('textarea').value.trim());
  });

  for (const b of view.querySelectorAll('[data-elname]')) {
    b.addEventListener('click', () => elementModal(s, s.elements.find((e) => e.id === int(b.dataset.elname))));
  }
}

const markEdited = (s, row) => {
  row.classList.add('edited');
  localStorage.setItem(editKey(s.pid, s.script.id, row.dataset.id), '1');
};
const autoGrow = (ta) => {
  ta.style.height = 'auto';
  ta.style.height = `${Math.max(1, ta.value.split('\n').length) * 19}px`;
};
function nearestBlock() {
  const node = window.getSelection()?.anchorNode;
  const el = node instanceof HTMLElement ? node : node?.parentElement;
  return el?.closest?.('.blk') ?? null;
}

/* ---------- tag popover ---------- */

function tagPopover(s, row, text) {
  const seed = String(text ?? '').trim();
  if (!seed) { toast('Select some script text first', 'err'); return; }
  document.querySelector('.tag-pop')?.remove();
  const pop = document.createElement('div');
  pop.className = 'tag-pop panel panel-pad';
  pop.innerHTML = `<div class="muted upper">Tag into breakdown</div>
    <div class="nowrap"><b>${esc(seed.slice(0, 90))}</b></div>
    <div class="cats">${CATEGORIES.map((c) => `<button class="btn sm ${CAT_CLASS[c]}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <div class="btn-row"><button class="btn sm ghost" data-dismiss>Cancel</button></div>`;
  document.body.appendChild(pop);
  const wide = Math.min(320, window.innerWidth - 24);
  const anchor = row?.getBoundingClientRect?.() ?? { left: 160, bottom: 160 };
  pop.style.width = `${wide}px`;
  pop.style.left = `${Math.max(12, Math.min(anchor.left, window.innerWidth - wide - 12))}px`;
  pop.style.top = `${Math.max(12, Math.min(anchor.bottom + 6, window.innerHeight - 260))}px`;
  pop.querySelector('[data-dismiss]').addEventListener('click', () => pop.remove());
  pop.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', async () => {
    const category = b.dataset.cat;
    const scene = await sceneForRow(s, row);
    const same = s.elements.find((e) => e.category === category && String(e.name).trim().toLowerCase() === seed.toLowerCase());
    if (same) await update('script_elements', same.id, { quantity: num(same.quantity) + 1 });
    else {
      const { row: el } = await insert('script_elements', {
        project_id: s.pid, scene_id: scene?.id ?? null, category, name: seed.slice(0, 140), quantity: 1, notes: '',
      });
      s.elements.push(el);
    }
    if (row) { row.classList.add('tagged'); row.dataset.tagged = '1'; }
    pop.remove();
    toast(`Tagged “${seed.slice(0, 40)}” → ${category}`);
    refresh(s);
  }));
  setTimeout(() => {
    const away = (e) => {
      if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('mousedown', away); }
    };
    document.addEventListener('mousedown', away);
  }, 0);
}

/* ---------- scenes ---------- */

async function sceneForRow(s, row) {
  if (!row) return null;
  const text = row.querySelector('textarea').value;
  const found = s.scenes.find((sc) => slugOf(sc.synopsis || sc.location_name) === slugOf(text));
  if (found) return found;
  if (row.dataset.type !== 'Scene Heading') return null;
  return createScene(s, text);
}

async function createScene(s, text) {
  const line = String(text ?? '').trim() || `Scene ${s.scenes.length + 1}`;
  const upper = line.toUpperCase();
  const intExt = upper.startsWith('INT-EXT') ? 'INT-EXT' : upper.startsWith('EXT') ? 'EXT' : 'INT';
  const number = s.scenes.reduce((m, x) => Math.max(m, int(x.scene_number) || 0), 0) + 1;
  const eighths = Math.max(eighthsFromPages(line), 1);
  const { row } = await insert('scenes', {
    project_id: s.pid,
    scene_number: number,
    int_ext: intExt,
    location_name: locFromSlug(line),
    day_night: headDay(line),
    synopsis: line.slice(0, 160),
    page_eighths: eighths,
    estimated_minutes: Math.max(5, Math.round((eighths / 8) * 15)),
    sort_order: number,
  });
  s.scenes.push(row);
  return row;
}

async function syncScenes(s, blocks) {
  const stmts = [];
  const headings = blocks.filter((b) => b.type === 'Scene Heading');
  for (const head of headings) {
    const at = blocks.findIndex((b) => b.id === head.id);
    const body = [];
    for (let j = at + 1; j < blocks.length && blocks[j].type !== 'Scene Heading'; j += 1) body.push(blocks[j].content);
    const eighths = Math.max(eighthsFromPages(body.join('\n')), 1);
    const minutes = Math.max(5, Math.round((eighths / 8) * 15));
    const existing = s.scenes.find((sc) => slugOf(sc.synopsis || sc.location_name) === slugOf(head.content));
    if (existing) {
      stmts.push({
        sql: 'update scenes set synopsis = ?, page_eighths = ?, estimated_minutes = ? where id = ?',
        params: [head.content.slice(0, 160), eighths, minutes, existing.id],
      });
    } else {
      const number = s.scenes.reduce((m, x) => Math.max(m, int(x.scene_number) || 0), 0) + 1 + stmts.filter((x) => x.sql.startsWith('insert into scenes')).length;
      stmts.push({
        sql: `insert into scenes (project_id, scene_number, int_ext, location_name, day_night, synopsis, page_eighths, estimated_minutes, sort_order)
          values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [s.pid, number, head.content.toUpperCase().startsWith('EXT') ? 'EXT' : 'INT', locFromSlug(head.content), headDay(head.content), head.content.slice(0, 160), eighths, minutes, number],
      });
    }
  }
  if (!stmts.length) return;
  await transaction(stmts);
  s.scenes = (await query('select * from scenes where project_id = ? order by scene_number', [s.pid])).rows;
}

/* ---------- modals ---------- */

function elementModal(s, element) {
  if (!element) return;
  const m = openModal({
    title: 'Breakdown tag',
    bodyHTML: h`${field('Name', textInput('name', element.name))}
      <div class="field-row">
        ${field('Category', selectInput('category', CATEGORIES, element.category))}
        ${field('Scene', selectInput('scene_id', s.scenes.map(sceneLabel), sceneLabel(s.scenes.find((x) => x.id === element.scene_id) ?? ''), { blank: 'Unassigned' }))}
        ${field('Quantity', textInput('quantity', String(element.quantity ?? 1), 'type="number" min="1"'))}
      </div>
      ${field('Notes', textareaInput('notes', element.notes ?? '', 3))}`,
    footHTML: h`<button class="btn primary" data-save>Save</button>
      <button class="btn danger" data-drop>Delete tag</button>`,
  });
  m.root.querySelector('[data-save]').addEventListener('click', async () => {
    const form = collect(m.root);
    const scene = s.scenes.find((x) => sceneLabel(x) === form.scene_id);
    await update('script_elements', element.id, {
      name: form.name || element.name,
      category: form.category,
      scene_id: scene?.id ?? null,
      quantity: int(form.quantity) || 1,
      notes: form.notes ?? '',
    });
    m.close();
    toast('Tag updated');
    refresh(s);
  });
  m.root.querySelector('[data-drop]').addEventListener('click', async () => {
    await remove('script_elements', element.id);
    m.close();
    toastUndo(`Deleted tag "${element.name}"`, async () => {
      await restore('script_elements', element);
      refresh(s);
    });
    refresh(s);
  });
}

function sceneModal(s) {
  const m = openModal({
    title: 'New scene',
    bodyHTML: h`${field('Slugline', textInput('synopsis', 'INT. LOCATION - DAY', 'autofocus'))}
      <div class="field-row">
        ${field('INT / EXT', selectInput('int_ext', ['INT', 'EXT', 'INT-EXT'], 'INT'))}
        ${field('Day / Night', selectInput('day_night', ['DAY', 'NIGHT', 'DAWN', 'DUSK', 'MAGIC HOUR'], 'DAY'))}
        ${field('Location name', textInput('location_name', ''))}
      </div>`,
    footHTML: h`<button class="btn primary" data-save>Create scene</button>`,
  });
  m.root.querySelector('[data-save]').addEventListener('click', async () => {
    const form = collect(m.root);
    const number = s.scenes.reduce((x, sc) => Math.max(x, int(sc.scene_number) || 0), 0) + 1;
    await insert('scenes', {
      project_id: s.pid,
      scene_number: number,
      int_ext: form.int_ext || 'INT',
      day_night: form.day_night || 'DAY',
      location_name: form.location_name || locFromSlug(form.synopsis),
      synopsis: form.synopsis || `Scene ${number}`,
      page_eighths: Math.max(eighthsFromPages(form.synopsis), 1),
      estimated_minutes: 15,
      sort_order: number,
    });
    m.close();
    toast('Scene created — drag it onto the stripboard');
    refresh(s);
  });
}

export async function quickAdd(ctx, action) {
  const pid = ctx.projectId;
  if (action === 'element') {
    const scenes = (await query('select * from scenes where project_id = ? order by scene_number', [pid])).rows;
    const m = openModal({
      title: 'Add breakdown element',
      bodyHTML: h`${field('Name', textInput('name', '', 'autofocus required'))}
        <div class="field-row">
          ${field('Category', selectInput('category', CATEGORIES, 'Props'))}
          ${field('Scene', selectInput('scene_id', scenes.map(sceneLabel), '', { blank: 'Unassigned' }))}
          ${field('Quantity', textInput('quantity', '1', 'type="number" min="1"'))}
        </div>
        ${field('Notes', textareaInput('notes', '', 2))}`,
      footHTML: h`<button class="btn primary" data-save>Add element</button>`,
    });
    m.root.querySelector('[data-save]').addEventListener('click', async () => {
      const form = collect(m.root);
      if (!form.name) { toast('Name the element', 'err'); return; }
      const scene = scenes.find((x) => sceneLabel(x) === form.scene_id);
      await insert('script_elements', {
        project_id: pid, scene_id: scene?.id ?? null, category: form.category, name: form.name,
        quantity: int(form.quantity) || 1, notes: form.notes ?? '',
      });
      m.close();
      toast('Element added');
      ctx.reload();
    });
    return;
  }
  const script = (await query('select * from scripts where project_id = ? order by id', [pid])).rows[0];
  if (!script) { ctx.reload(); return; }
  const blocks = Array.isArray(script.blocks_json) ? script.blocks_json.slice() : [];
  blocks.push({
    id: nextId(blocks),
    type: action === 'scene' ? 'Scene Heading' : 'Action',
    content: action === 'scene' ? 'INT. NEW LOCATION - DAY' : '',
  });
  await update('scripts', script.id, { blocks_json: JSON.stringify(blocks), updated_at: new Date().toISOString() });
  toast(action === 'scene' ? 'Scene heading added' : 'Script block added');
  ctx.reload();
}
