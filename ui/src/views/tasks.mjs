/* Production tasks.
 * One set of rows, two ways of working with them: a Kanban board whose four columns are the
 * phases (drag a card into another column to move the task there), and a checklist table with
 * assignee / phase / due-state / priority filters. Each column lists open work first. */

import { query, insert, update, remove, restore, saveText } from '../db.mjs';
import { projectLink } from '../store.mjs';
import {
  h, html, joinHtml, unwrap, pageHead, empty, badge, kpi, pill,
  options, openModal, toast, toastUndo, dragSystem, moveButton, moveTargets,
  field, textInput, selectInput, collect,
  fmtDate, csv, num, int,
  PHASES, PRIORITY_BADGE,
} from '../ui.mjs';

const PRIORITIES = ['High', 'Medium', 'Low'];
const rows = async (sql, params = []) => (await query(sql, params)).rows;

let state = null;   /* this render's data, so quickAdd can open the right modal */

export async function render(view, ctx) {
  const pid = ctx.projectId;
  const mode = ctx.query.mode === 'list' ? 'list' : 'board';
  const [project, tasks, shots] = await Promise.all([
    rows('select * from projects where id = ?', [pid]),
    rows('select * from tasks where project_id = ? order by id', [pid]),
    rows('select id, completed from shots where project_id = ?', [pid]),
  ]).then((r) => [r[0][0] || null, r[1], r[2]]);
  if (!project) return;

  const who = ctx.query.who || '';
  const phase = ctx.query.phase || '';
  const prio = ctx.query.prio || '';
  const done = ctx.query.done || '';
  const assignees = [...new Set(tasks.map((t) => t.assignee_name).filter(Boolean))].sort();
  const shown = tasks.filter((t) =>
    (!who || t.assignee_name === who)
    && (!phase || t.phase === phase)
    && (!prio || t.priority === prio)
    && (!done || (done === 'yes' ? t.completed : !t.completed)));

  const finished = tasks.filter((t) => t.completed).length;
  const overdue = tasks.filter((t) => !t.completed && late(t)).length;
  const nextDue = open(shown)[0] || null;
  const shotPct = shots.length ? Math.round((shots.filter((s) => s.completed).length / shots.length) * 100) : 0;

  const tools = h`<div class="mode-switch no-print">
      <button data-mode="board"${mode === 'board' ? html(' class="on"') : html('')}>Kanban by phase</button>
      <button data-mode="list"${mode === 'list' ? html(' class="on"') : html('')}>Checklist</button>
    </div>
    <div class="filter-row no-print">
      <select data-assignee aria-label="Assignee">${options(assignees, who, { blank: 'Everyone' })}</select>
      ${mode === 'list' ? h`<select data-phase aria-label="Phase">${options(PHASES, phase, { blank: 'All phases' })}</select>` : html('')}
      <select data-prio aria-label="Priority">${options(PRIORITIES, prio, { blank: 'Any priority' })}</select>
      <select data-done aria-label="Completed">${options([{ value: 'no', label: 'Open only' }, { value: 'yes', label: 'Completed only' }], done, { blank: 'Open and completed' })}</select>
      <button class="btn sm ghost" data-csv>Export CSV</button>
      <span class="toolbar-sep"></span>
      <button class="btn sm primary" data-add>＋ Task</button>
    </div>`;

  state = { pid, project, tasks, mode, view, ctx };

  view.innerHTML = unwrap(joinHtml([
    pageHead('Tasks', tools, project.title),
    h`<div class="kpi-row">
        ${kpi('Tasks completed', `${finished} / ${tasks.length}`, `${pct(finished, tasks.length)}% of the list`, finished === tasks.length && tasks.length ? 'emerald' : '')}
        ${kpi('Overdue', overdue, overdue ? 'chase these first' : 'nothing late', overdue ? 'red' : 'emerald')}
        ${kpi('Next due', nextDue ? `${fmtDate(nextDue.due_date)} · ${nextDue.title}` : 'nothing dated', nextDue ? `${nextDue.assignee_name || 'unassigned'} · ${nextDue.phase}` : '')}
        ${kpi('Shots captured', `${shotPct}%`, 'from the Shot List and Continuity log', 'blue')}
      </div>`,
    mode === 'board' ? board(shown) : checklist(shown),
  ]));

  const again = () => render(view, ctx);
  view.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setQuery(ctx, { mode: b.dataset.mode })));
  view.querySelector('[data-assignee]')?.addEventListener('change', (e) => setQuery(ctx, { who: e.target.value }));
  view.querySelector('[data-phase]')?.addEventListener('change', (e) => setQuery(ctx, { phase: e.target.value }));
  view.querySelector('[data-prio]')?.addEventListener('change', (e) => setQuery(ctx, { prio: e.target.value }));
  view.querySelector('[data-done]')?.addEventListener('change', (e) => setQuery(ctx, { done: e.target.value }));
  view.querySelector('[data-add]')?.addEventListener('click', () => taskModal(state, null));
  view.querySelector('[data-csv]')?.addEventListener('click', () => exportCsv(state));
  view.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => {
    const t = task(int(b.dataset.open));
    if (t) taskModal(state, t);
  }));
  view.querySelectorAll('[data-done-tog]').forEach((b) => b.addEventListener('click', async () => {
    const t = task(int(b.dataset.doneTog));
    if (!t) return;
    await update('tasks', t.id, { completed: !t.completed });
    toast(t.completed ? `Reopened: ${t.title}` : `Done: ${t.title}`);
    await again();
  }));
  view.querySelectorAll('[data-kill]').forEach((b) => b.addEventListener('click', async () => {
    const t = task(int(b.dataset.kill));
    if (!t) return;
    await remove('tasks', t.id);
    toastUndo(`Deleted ${t.title}`, async () => {
      await restore('tasks', t);
      await again();
    });
    await again();
  }));

  /* Board: drag a card into a column, or use the card's Move button (keyboard route). */
  if (mode === 'board') {
    const moveToPhase = async (id, zonePhase) => {
      const t = task(int(id));
      if (!t || !PHASES.includes(zonePhase)) return;
      if (t.phase === zonePhase) { await again(); return; }
      try {
        await update('tasks', t.id, { phase: zonePhase });
        toast(`${t.title} → ${zonePhase}`);
        await again();
      } catch { toast('Could not move the task', 'err'); }
    };
    dragSystem(view, {
      itemSel: '.task-card',
      zoneSel: '[data-zone]',
      onDrop: moveToPhase,
    });
    moveTargets(view, {
      title: 'Move task to phase',
      zones: (id) => {
        const t = task(int(id));
        if (!t) return [];
        return PHASES.map((p) => ({ zone: p, label: p, current: t.phase === p }));
      },
      onPick: moveToPhase,
    });
  }
}

/* ---------------- Kanban ---------------- */
function board(shown) {
  const cols = joinHtml(PHASES.map((p) => {
    const list = sortForBoard(shown.filter((t) => t.phase === p));
    const openCount = list.filter((t) => !t.completed).length;
    return h`
      <section class="kb-col" data-zone="${p}">
        <div class="kb-head">
          <b>${p}</b>
          <span class="muted">${openCount} open · ${list.length} total</span>
        </div>
        <div class="kb-body">${list.length ? joinHtml(list.map((t) => card(t))) : html('<span class="muted">Nothing in this phase. Drag a card here, use its Move button, or ＋ Task.</span>')}</div>
      </section>`;
  }));
  return h`<div class="kanban panel-pad">${cols}</div>
    <div class="note">Move a task to another phase by dragging its card or with its Move button. Within a column, open work is listed nearest-due first and completed work last.</div>`;
}

function card(t) {
  return h`
    <article class="task-card p-${t.priority}${t.completed ? ' done' : ''}" data-id="${t.id}" draggable="true">
      <div class="filter-row">
        <input type="checkbox" data-done-tog="${t.id}"${t.completed ? html(' checked') : html('')} aria-label="Completed">
        <b>${t.title}</b>
      </div>
      <div class="filter-row">
        ${badge(t.priority, PRIORITY_BADGE[t.priority] || '')}
        ${pill(t.assignee_name || 'unassigned')}
        ${dueCell(t)}
      </div>
      <div class="t-foot">
        <span>${t.completed ? 'completed' : 'open'}</span>
        <span>
          <button class="btn sm ghost" data-open="${t.id}">Edit</button>
          ${moveButton(t.id)}
          <button class="btn sm danger" data-kill="${t.id}">✕</button>
        </span>
      </div>
    </article>`;
}

/* ---------------- checklist ---------------- */
function checklist(shown) {
  if (!shown.length) return empty('No tasks match these filters', 'Clear a filter, or ＋ Task.');
  return h`<div class="table-wrap">
      <table class="grid">
        <thead><tr>
          <th>Done</th><th>Task</th><th>Phase</th><th>Assignee</th><th>Due</th><th>Priority</th><th class="gap"></th>
        </tr></thead>
        <tbody>${joinHtml(shown.map((t) => h`<tr>
              <td><input type="checkbox" data-done-tog="${t.id}"${t.completed ? html(' checked') : html('')} aria-label="Completed"></td>
              <td><b class="${t.completed ? 'dim' : ''}">${t.title}</b></td>
              <td>${t.phase}</td>
              <td>${t.assignee_name || html('<span class="muted">unassigned</span>')}</td>
              <td>${dueCell(t)}</td>
              <td>${badge(t.priority, PRIORITY_BADGE[t.priority] || '')}</td>
              <td class="gap"><button class="btn sm ghost" data-open="${t.id}">Edit</button><button class="btn sm danger" data-kill="${t.id}">✕</button></td>
            </tr>`))}</tbody>
      </table>
    </div>
    <div class="note">${shown.length} task${shown.length === 1 ? '' : 's'} shown · ${shown.filter((t) => !t.completed).length} still open · ${overdueIn(shown)} overdue</div>`;
}

const task = (id) => state?.tasks.find((t) => t.id === id) ?? null;
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const hasDue = (t) => !!t.due_date;
const late = (t) => hasDue(t) && new Date(t.due_date) < startOfToday();
const open = (list) => list.filter((t) => !t.completed && hasDue(t)).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
const overdueIn = (list) => list.filter((t) => !t.completed && late(t)).length;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const dueCell = (t) => (!hasDue(t)
  ? html('<span class="muted">no date</span>')
  : h`<span class="${late(t) && !t.completed ? 'accent-amber' : 'muted'}">${late(t) && !t.completed ? 'late ' : 'due '}${fmtDate(t.due_date)}</span>`);

/* Columns: open first, nearest due date first, undated after dated, completed last. */
function sortForBoard(list) {
  return [...list].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (hasDue(a) !== hasDue(b)) return hasDue(a) ? -1 : 1;
    if (hasDue(a) && String(a.due_date) !== String(b.due_date)) return String(a.due_date).localeCompare(String(b.due_date));
    return num(PRIORITIES.indexOf(a.priority)) - num(PRIORITIES.indexOf(b.priority)) || a.id - b.id;
  });
}

/* ---------------- add / edit ---------------- */
function taskModal(s, t) {
  const modal = openModal({
    title: t ? t.title : 'New task',
    bodyHTML: h`<div data-form>
        ${field('Task', textInput('title', t?.title ?? '', 'autofocus required placeholder="Confirm rooftop permit renewal"'))}
        ${field('Phase', selectInput('phase', PHASES, t?.phase ?? 'Pre-Production'))}
        ${field('Assignee', textInput('assignee_name', t?.assignee_name ?? '', 'placeholder="Priya Raman"'))}
        ${field('Due date', textInput('due_date', t?.due_date ? String(t.due_date).slice(0, 10) : '', 'type="date"'))}
        ${field('Priority', selectInput('priority', PRIORITIES, t?.priority ?? 'Medium'))}
        ${field('Status', h`<label class="ck"><input type="checkbox" name="completed"${t?.completed ? html(' checked') : html('')}><span>Mark this task done</span></label>`)}
      </div>`,
    footHTML: h`${t ? html('<button class="btn danger" data-del>Delete task</button>') : html('')}
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn primary" data-save>${t ? 'Save task' : 'Create task'}</button>`,
  });
  modal.root.querySelector('[data-save]')?.addEventListener('click', async () => {
    const form = modal.root.querySelector('[data-form]');
    const data = collect(form);
    const row = {
      project_id: s.pid,
      phase: data.phase,
      title: data.title,
      assignee_name: data.assignee_name,
      due_date: data.due_date || null,
      priority: data.priority,
      completed: form.querySelector('[name="completed"]')?.checked ?? false,
    };
    if (!row.title) { toast('Give the task a title', 'err'); return; }
    try {
      if (t) { await update('tasks', t.id, row); toast('Task saved'); }
      else { await insert('tasks', row); toast('Task created'); }
      modal.close();
      await render(s.view, s.ctx);
    } catch { toast('Could not save the task', 'err'); }
  });
  modal.root.querySelector('[data-del]')?.addEventListener('click', async () => {
    await remove('tasks', t.id);
    modal.close();
    toastUndo(`Deleted ${t.title}`, async () => {
      await restore('tasks', t);
      await render(s.view, s.ctx);
    });
    await render(s.view, s.ctx);
  });
}

async function exportCsv(s) {
  const head = ['Task', 'Phase', 'Assignee', 'Due date', 'Priority', 'Completed'];
  const body = s.tasks.map((t) => [t.title, t.phase, t.assignee_name, t.due_date ? String(t.due_date).slice(0, 10) : '', t.priority, t.completed ? 'yes' : 'no']);
  const name = `${String(s.project.title || 'tasks').replace(/[^\w-]+/g, '-').toLowerCase()}-tasks.csv`;
  const res = await saveText(name, csv([head, ...body]));
  toast(res?.ok === false ? 'Export was blocked' : `Exported ${body.length} tasks to ${name}`);
}

async function setQuery(ctx, patch) {
  const params = new URLSearchParams(ctx.query);
  for (const [k, v] of Object.entries(patch)) {
    if (v) params.set(k, String(v)); else params.delete(k);
  }
  const clean = Object.fromEntries(params);
  const link = projectLink(ctx.projectId, 'tasks', clean);
  if (location.hash === link) await render(document.getElementById('view'), { ...ctx, query: clean });
  else location.hash = link;
}

/* app.mjs calls this before the hash has settled, so render first. */
export async function quickAdd(ctx, action) {
  const view = document.getElementById('view');
  await render(view, ctx);
  if (action === 'task') taskModal(state, null);
}
