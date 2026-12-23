/* App shell: boot, hash router, grouped collapsible sidebar, project switcher, Quick Add, status bar. */
import { appMeta, query } from './db.mjs';
import { state, loadProjects, parseRoute, projectLink, currentProject, VIEWS } from './store.mjs';
import { h, html, unwrap, joinHtml, toast, openModal, collect, field, textInput, selectInput, int } from './ui.mjs';
import { newProjectModal } from './views/dashboard.mjs';
import { openQuickCallSheetModal } from './quick-callsheet.mjs';
import { openQuotationModal } from './quotation.mjs';
import { initCloud, cloudChipHtml, wireCloudChip } from './cloud.mjs';
import { openShareAccessModal } from './sharing.mjs';

const NAV = [
  { group: 'Development', items: ['script', 'breakdown', 'storyboard'] },
  { group: 'Pre-Production', items: ['shots', 'schedule', 'moodboards', 'locations', 'crew', 'budget', 'tasks'] },
  { group: 'Production', items: ['call-sheets', 'sides', 'continuity'] },
];
const ICONS = {
  script: 'SC', breakdown: 'BD', storyboard: 'SB', shots: 'SL', schedule: 'ST', moodboards: 'MB',
  locations: 'LO', crew: 'CR', budget: 'BU', tasks: 'TK', 'call-sheets': 'CS', sides: 'SI', continuity: 'CO',
};
const MODULES = {
  dashboard: () => import('./views/dashboard.mjs'),
  script: () => import('./views/script.mjs'),
  breakdown: () => import('./views/breakdown.mjs'),
  shots: () => import('./views/shots.mjs'),
  storyboard: () => import('./views/shots.mjs'),
  schedule: () => import('./views/schedule.mjs'),
  moodboards: () => import('./views/moodboards.mjs'),
  locations: () => import('./views/locations.mjs'),
  crew: () => import('./views/crew.mjs'),
  budget: () => import('./views/budget.mjs'),
  tasks: () => import('./views/tasks.mjs'),
  'call-sheets': () => import('./views/call-sheets.mjs'),
  sides: () => import('./views/sides.mjs'),
  continuity: () => import('./views/continuity.mjs'),
};
/* Quick Add shortcuts: which view owns the create form for each record type. */
const QUICK_ADD = [
  { grp: 'Quick Docs', view: 'call-sheets', action: 'quick-callsheet', label: 'Quick call sheet (Maps + Weather)' },
  { grp: 'Quick Docs', view: 'budget', action: 'quote', label: 'New quotation / bill (PDF)' },
  { grp: 'Script', view: 'script', action: 'scene', label: 'New scene' },
  { grp: 'Script', view: 'script', action: 'element', label: 'New breakdown element' },
  { grp: 'Camera', view: 'shots', action: 'shot', label: 'New shot' },
  { grp: 'Schedule', view: 'schedule', action: 'day', label: 'New shoot day' },
  { grp: 'People', view: 'crew', action: 'contact', label: 'New crew or cast' },
  { grp: 'Locations', view: 'locations', action: 'location', label: 'New location' },
  { grp: 'Budget', view: 'budget', action: 'item', label: 'New budget line' },
  { grp: 'Tasks', view: 'tasks', action: 'task', label: 'New task' },
  { grp: 'Project', view: 'dashboard', action: 'project', label: 'New project' },
];

const boot = document.getElementById('boot');
const appEl = document.getElementById('app');
const sidebarEl = document.getElementById('sidebar');
const topbarEl = document.getElementById('topbar');
const viewEl = document.getElementById('view');
const statusEl = document.getElementById('statusbar');
let meta = { database: 'Postgres', version: '' };
let rendering = false;

/* ---------------- chrome ---------------- */
function renderSidebar() {
  const active = state.route.name;
  const groups = joinHtml(NAV.map((g) => h`
    <div class="side-group">
      <div class="side-group-label">${g.group}</div>
      ${joinHtml(g.items.map((v) => navItem(v, VIEWS[v] ?? v)))}
    </div>`));
  sidebarEl.innerHTML = unwrap(h`
    <div class="side-brand">
      <img src="assets/tathouse-mark.svg" alt="TAThouse" class="side-logo">
      <div class="side-name">TAT StudioFlow<small>Production Management</small></div>
    </div>
    <div class="side-scroll">
      ${navItem('dashboard', 'Home')}
      ${groups}
    </div>
    <div class="side-foot">
      <button class="side-collapse" id="collapse" title="Collapse sidebar">${state.collapsed ? '»' : '«'} <span>Hide modules</span></button>
    </div>`);
  sidebarEl.querySelector('#collapse').addEventListener('click', () => {
    state.collapsed = !state.collapsed;
    appEl.classList.toggle('collapsed', state.collapsed);
    renderSidebar();
  });

  function navItem(view, label) {
    const href = view === 'dashboard' ? '#/' : projectLink(state.projectId ?? state.projects[0]?.id ?? 1, view);
    const isActive = active === view || (view !== 'dashboard' && active === view);
    return h`<a class="nav-item${isActive ? html(' active') : html('')}" href="${href}" title="${label}" aria-current="${isActive ? 'page' : undefined}">
      <span class="nav-ico" aria-hidden="true">${ICONS[view] ?? '·'}</span>
      <span class="nav-label">${label}</span></a>`;
  }
}

function renderTopbar() {
  const project = currentProject();
  topbarEl.innerHTML = unwrap(h`
    <button class="btn ghost nav-toggle" id="nav-btn" title="Toggle modules" aria-label="Toggle modules">≡</button>
    <div class="proj-switch">
      <button class="proj-switch-btn" id="proj-btn">
        <span class="p-title">${project ? project.title : 'No project'}</span>
        <span class="p-meta">${project ? project.client_or_brand || '—' : '—'}</span>
        <span class="p-meta">▾</span>
      </button>
    </div>
    <div class="top-spacer"></div>
    ${cloudChipHtml()}
    <button class="btn ghost" id="share-btn" title="Share link & access permissions">Share</button>
    <button class="btn ghost" id="print-btn" title="Print the current view">Print</button>
    <div class="quickadd">
      <button class="btn primary" id="qa-btn">+ Quick Add</button>
    </div>`);
  topbarEl.querySelector('#proj-btn').addEventListener('click', openProjectMenu);
  topbarEl.querySelector('#qa-btn').addEventListener('click', openQuickAdd);
  topbarEl.querySelector('#share-btn').addEventListener('click', () => openShareAccessModal());
  topbarEl.querySelector('#print-btn').addEventListener('click', () => window.print());
  topbarEl.querySelector('#nav-btn').addEventListener('click', () => appEl.classList.toggle('nav-open'));
  wireCloudChip(topbarEl, toast);
}

/* Mobile drawer: open from the topbar hamburger, close on scrim / navigation. */
const navScrimEl = document.getElementById('nav-scrim');
navScrimEl.addEventListener('click', () => appEl.classList.remove('nav-open'));
function closeNav() { appEl.classList.remove('nav-open'); }

let outsideHandler = null;
let outsideTimer = null;
let escHandler = null;
function closeMenus() {
  document.querySelectorAll('.proj-menu, .quickadd-menu').forEach((n) => n.remove());
  if (outsideTimer) { clearTimeout(outsideTimer); outsideTimer = null; }
  if (outsideHandler) { document.removeEventListener('click', outsideHandler); outsideHandler = null; }
  if (escHandler) { document.removeEventListener('keydown', escHandler); escHandler = null; }
}
function anchorMenu(anchorHTML, className, items) {
  closeMenus();
  const wrap = document.createElement('div');
  wrap.className = className;
  wrap.innerHTML = items;
  const anchor = topbarEl.querySelector(anchorHTML === 'proj-switch' ? '.proj-switch' : '.quickadd');
  anchor.append(wrap);
  wrap.querySelectorAll('.row').forEach((row) => row.addEventListener('click', () => closeMenus()));
  // Deferred so the click that opened this menu does not close it again.
  outsideHandler = (e) => { if (!wrap.contains(e.target)) closeMenus(); };
  escHandler = (e) => { if (e.key === 'Escape') closeMenus(); };
  outsideTimer = setTimeout(() => {
    outsideTimer = null;
    document.addEventListener('click', outsideHandler);
    document.addEventListener('keydown', escHandler);
  }, 0);
}

function openProjectMenu() {
  const rows = joinHtml(state.projects.map((p) => h`
    <div class="row${p.id === state.projectId ? html(' active') : html('')}" data-pid="${p.id}">
      <span><b>${p.title}</b><br><small style="color:var(--ink-faint)">${p.client_or_brand || '—'} · ${p.status}</small></span>
      <span class="dot"></span></div>`));
  anchorMenu('proj-switch', 'proj-menu', unwrap(joinHtml([rows, h`
    <div class="foot"><button class="btn sm primary" data-new>＋ New project</button></div>`])));
  const menu = topbarEl.querySelector('.proj-menu');
  menu.querySelectorAll('[data-pid]').forEach((row) => row.addEventListener('click', () => {
    const id = int(row.dataset.pid);
    if (id !== state.projectId) location.hash = projectLink(id, state.route.name === 'dashboard' ? 'script' : state.route.name);
  }));
  menu.querySelector('[data-new]').addEventListener('click', () => newProjectModal());
}

function openQuickAdd() {
  const groups = [];
  for (const item of QUICK_ADD) {
    const g = groups.find((x) => x.name === item.grp);
    if (g) g.items.push(item);
    else groups.push({ name: item.grp, items: [item] });
  }
  const rows = joinHtml(groups.map((g) => h`<div class="grp">${g.name}</div>
    ${joinHtml(g.items.map((i) => h`<div class="row" data-view="${i.view}" data-action="${i.action}">${i.label}</div>`))}`));
  anchorMenu('quickadd', 'quickadd-menu', unwrap(rows));
  topbarEl.querySelectorAll('.quickadd-menu [data-action]').forEach((row) => row.addEventListener('click', async () => {
    const { view, action } = row.dataset;
    if (action === 'project') { newProjectModal(); return; }
    if (action === 'quick-callsheet') { openQuickCallSheetModal(context()); return; }
    if (action === 'quote') { openQuotationModal(context()); return; }
    const module = await MODULES[view]();
    const target = view === 'storyboard' ? 'shots' : view;
    location.hash = projectLink(state.projectId ?? state.projects[0]?.id ?? 1, target);
    setTimeout(() => module.quickAdd?.(context(), action), 120);
  }));
}

/* ---------------- routing ---------------- */
function context() {
  return {
    projectId: state.projectId,
    project: currentProject(),
    query: state.route.query,
    view: state.route.name,
    reload: () => route({ silent: true }),
  };
}

async function route() {
  if (rendering) return;
  rendering = true;
  closeNav();
  try {
    await loadProjects();
    const r = parseRoute(location.hash);
    state.route = r;
    if (r.params.id) state.projectId = int(r.params.id);
    else if (!state.projectId && state.projects.length) state.projectId = state.projects[0].id;
    if (r.params.id && !state.projects.some((p) => p.id === int(r.params.id))) {
      viewEl.innerHTML = unwrap(joinHtml([pageNotFound(int(r.params.id))]));
      renderSidebar();
      renderTopbar();
      renderStatus();
      return;
    }
    const loader = MODULES[r.name] ?? MODULES.dashboard;
    const module = await loader();
    document.body.classList.toggle('sides-two-up', r.name === 'sides');
    await module.render(viewEl, context());
    viewEl.scrollTop = 0;
    renderSidebar();
    renderTopbar();
    renderStatus();
  } catch (err) {
    viewEl.innerHTML = unwrap(joinHtml([errorCard(err)]));
  } finally {
    rendering = false;
  }
}

const errorCard = (err) => h`<div class="panel panel-pad">
  <div class="view-title">This view could not be opened</div>
  <p class="sub" style="color:var(--ink-faint);font-size:12.5px;margin-top:8px">${String(err?.message ?? err)}</p></div>`;
const pageNotFound = (id) => h`<div class="panel panel-pad">
  <div class="view-title">Project ${id} does not exist</div>
  <p class="sub" style="color:var(--ink-faint);font-size:12.5px;margin-top:8px"><a href="#/">Back to the projects dashboard</a></p></div>`;

function renderStatus() {
  const project = currentProject();
  statusEl.innerHTML = unwrap(h`
    <span>${meta.database}</span><span class="sep">|</span>
    <span>${state.projects.length} project${state.projects.length === 1 ? '' : 's'}</span>
    ${project ? h`<span class="sep">|</span><span>${project.title}</span>` : html('')}
    <span class="sep">|</span><span>${VIEWS[state.route.name] ?? 'Projects'}</span>
    <span class="sep">|</span><span>TAT StudioFlow ${meta.version}</span>`);
}

/* ---------------- self test (used by the app launcher) ---------------- */
async function selfTest() {
  const steps = [];
  const add = (step, passed, detail = '') => steps.push({ step, passed, detail: String(detail) });
  try {
    add('boot', !appEl.hidden && boot.hidden, 'app shell visible');
  } catch (e) { add('boot', false, e); }
  try {
    const { rows } = await query('select count(*)::int as n from projects');
    add('database', rows[0].n > 0, `${rows[0].n} projects`);
    const counts = ['scripts', 'scenes', 'script_elements', 'shots', 'shoot_days', 'schedule_banners', 'contacts', 'day_call_times', 'locations', 'budget_items', 'moodboards', 'tasks', 'takes'];
    const totals = {};
    for (const t of counts) totals[t] = (await query(`select count(*)::int as n from ${t}`)).rows[0].n;
    add('seed', Object.values(totals).every((n) => n > 0), JSON.stringify(totals));
  } catch (e) { add('database', false, e); }
  try {
    const created = await query(`insert into tasks (project_id, phase, title, priority, completed) values ($1, 'Pre-Production', '__selftest__', 'Low', false) returning id`, [state.projectId ?? 1]);
    const id = created.rows[0].id;
    await query('update tasks set title = ?, completed = true where id = ?', ['__selftest2__', id]);
    const check = await query('select title, completed from tasks where id = ?', [id]);
    const ok = check.rows[0]?.title === '__selftest2__' && check.rows[0]?.completed === true;
    await query('delete from tasks where id = ?', [id]);
    add('crud round-trip', ok, check.rows[0] ? `${check.rows[0].title} completed=${check.rows[0].completed}` : 'no row');
  } catch (e) { add('crud round-trip', false, e); }
  try {
    const nav = sidebarEl.querySelectorAll('.nav-item').length;
    add('chrome', nav >= 13 && !!topbarEl.querySelector('.proj-switch-btn') && !!topbarEl.querySelector('#qa-btn'), `${nav} nav items`);
  } catch (e) { add('chrome', false, e); }

  /* The core loop, measured from the app's own state rather than from a screenshot:
   * you move between modules, you change a record and the change is really stored,
   * and the screen reports live numbers about the production. */
  const routeTo = async (hash) => {
    location.hash = hash;
    await route();
  };
  try {
    const before = state.route.name;
    await routeTo('#/projects/1/budget');
    const midTitle = viewEl.querySelector('.view-title')?.textContent ?? '';
    await routeTo('#/projects/1/continuity');
    const afterTitle = viewEl.querySelector('.view-title')?.textContent ?? '';
    add('move', state.route.name !== before
      && /budget/i.test(midTitle) && /continuity/i.test(afterTitle),
    `${before} -> budget ("${midTitle}") -> continuity ("${afterTitle}")`);
  } catch (e) { add('move', false, e); }

  try {
    const { insert, update, remove } = await import('./db.mjs');
    const made = await insert('tasks', {
      project_id: state.projectId ?? 1, phase: 'Pre-Production',
      title: '__selftest_action__', priority: 'Low', completed: false,
    });
    const id = made.row?.id;
    await update('tasks', id, { title: '__selftest_action2__', completed: true });
    const back = await query('select title, completed from tasks where id = ?', [id]);
    const row = back.rows[0];
    /* And the UI has to show it: render the tasks board and look for the row's title. */
    await routeTo(`#/projects/${state.projectId ?? 1}/tasks`);
    const shown = row?.title === '__selftest_action2__' && row?.completed === true
      && viewEl.textContent.includes('__selftest_action2__');
    add('act', shown, shown ? `created #${id}, edited, read back and shown on the board` : JSON.stringify(row));
    await remove('tasks', id);
    const gone = await query('select id from tasks where id = ?', [id]);
    add('act cleanup', gone.rows.length === 0, gone.rows.length === 0 ? 'row removed' : 'row still present');
  } catch (e) { add('act', false, e); }

  try {
    await routeTo('#/projects/1/dashboard');
    const bars = viewEl.querySelectorAll('.bar').length;
    const kpis = viewEl.querySelectorAll('.metric, .kpi').length;
    const filled = [...viewEl.querySelectorAll('.bar > i')].filter((i) => /width:\s*[1-9]/.test(i.getAttribute('style') ?? '')).length;
    const status = statusEl.textContent.trim();
    add('hud', bars >= 4 && filled >= 3 && kpis >= 4 && /project/i.test(status),
    `${bars} progress bars (${filled} showing progress), ${kpis} readouts, status "${status}"`);
  } catch (e) { add('hud', false, e); }
  for (const name of ['script', 'breakdown', 'shots', 'schedule', 'call-sheets', 'locations', 'moodboards', 'budget', 'crew', 'tasks', 'sides', 'continuity']) {
    try {
      state.route = parseRoute(`#/projects/${state.projectId ?? 1}/${name}`);
      const module = await MODULES[name]();
      await module.render(viewEl, context());
      const nodes = viewEl.querySelectorAll('*').length;
      add(`view:${name}`, nodes > 8, `${nodes} elements`);
    } catch (e) { add(`view:${name}`, false, e); }
  }
  try { await route(); add('route restore', true, location.hash); } catch (e) { add('route restore', false, e); }
  const allPassed = steps.every((s) => s.passed);
  return { version: 1, allPassed, steps };
}
window.__selfTest = selfTest;

/* ---------------- boot ---------------- */
(async function start() {
  try { await initCloud(); } catch { /* keep app usable in local mode */ }
  try { meta = await appMeta(); } catch { meta = { database: 'Postgres', version: '' }; }
  state.route = parseRoute(location.hash);
  window.addEventListener('hashchange', () => route());
  await route();
  boot.hidden = true;
  appEl.hidden = false;
  if (state.route.query.toast) toast(state.route.query.toast);
})();

export { route, context };
