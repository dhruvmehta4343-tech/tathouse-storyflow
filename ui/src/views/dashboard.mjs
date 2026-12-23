/* Home hub: quick actions, recent call sheets, recent quotations, updates feed, and projects. */
import { query, insert, remove, update, transaction } from '../db.mjs';
import { loadProjects, projectLink } from '../store.mjs';
import { openQuickCallSheetModal } from '../quick-callsheet.mjs';
import { openQuotationModal, getSavedQuotes } from '../quotation.mjs';
import {
  h, html, unwrap, joinHtml, fmtDate, fmtTime, fmtMoney, fmtNum, pageHead, empty, bar, badge, pill, kpi,
  num, int, openModal, confirmAction, toast, field, textInput, selectInput, collect,
} from '../ui.mjs';

const rows = async (sql, params = []) => (await query(sql, params)).rows;

const TEMPLATES = [
  { key: 'Commercial / Brand Film', blurb: 'Hero location, talent, shoot days.' },
  { key: 'Narrative Short', blurb: 'Dialogue scenes, stripboard and sides.' },
  { key: 'Music Video', blurb: 'Performance plus B-roll, heavy moodboards.' },
  { key: 'Social Ad Suite', blurb: 'Vertical cutdowns, 9:16 storyboard cards.' },
];

const statusClass = (s) => ({ 'Pre-Production': 'pre', 'Post-Production': 'post', Development: 'dev' }[s] ?? '');
const statusBadge = (s) => badge(s, s === 'Production' ? 'amber' : s === 'Post-Production' ? 'violet' : s === 'Development' ? 'grey' : 'blue');
const metric = (label, value, ratio, kind) => h`<div class="metric">
    <div class="m-top"><span>${label}</span><span class="m-val">${value}</span></div>
    ${bar(ratio, kind)}</div>`;

export async function render(view, ctx = {}) {
  const projects = await loadProjects();
  const reload = () => (ctx.reload ? ctx.reload() : render(view, ctx));
  const tools = h`<div class="btn-row">
    <button class="btn go" data-quickcs>+ Quick Call Sheet</button>
    <button class="btn" data-quickquote>+ Quotation / Bill</button>
    <button class="btn primary" data-new>+ New Project</button>
  </div>`;
  if (!projects.length) {
    view.innerHTML = unwrap(joinHtml([pageHead('Home', tools), empty('No projects yet', 'Start with a Quick Call Sheet, Quotation, or create a project.')]));
    view.querySelector('[data-new]').addEventListener('click', () => newProjectModal());
    view.querySelector('[data-quickcs]').addEventListener('click', () => openQuickCallSheetModal(ctx));
    view.querySelector('[data-quickquote]').addEventListener('click', () => openQuotationModal({ ...ctx, reload }));
    return;
  }
  /* Every table is read flat (one select per table, no joins or aggregates) so the
   * static preview can serve the same queries the live database serves. */
  const [scenes, shots, budget, tasks, days, locations] = await Promise.all([
    rows('select * from scenes order by id'),
    rows('select * from shots order by id'),
    rows('select * from budget_items order by id'),
    rows('select * from tasks order by id'),
    rows('select * from shoot_days order by shoot_date, day_number'),
    rows('select id, name from locations order by id'),
  ]);
  const projById = new Map(projects.map((p) => [p.id, p]));
  const locById = new Map(locations.map((l) => [l.id, l]));
  const savedQuotes = getSavedQuotes();
  const openTasks = tasks.filter((t) => !t.completed);
  const recentDays = [...days].sort((a, b) => String(b.shoot_date || '').localeCompare(String(a.shoot_date || '')) || b.id - a.id).slice(0, 5);
  const recentQuotes = savedQuotes.slice(0, 5);
  const updates = [];
  for (const d of recentDays.slice(0, 3)) {
    const p = projById.get(d.project_id);
    if (!p) continue;
    updates.push({
      tag: 'Call Sheet',
      tone: 'amber',
      title: `${p.title} — Day ${d.day_number}`,
      meta: `${fmtDate(d.shoot_date)} · Call ${fmtTime(d.general_call_time)}${d.weather_summary ? ` · ${d.weather_summary.split('|')[0].trim()}` : ''}`,
      href: `${projectLink(p.id, 'call-sheets')}?day=${d.id}`,
    });
  }
  for (const qt of recentQuotes.slice(0, 2)) {
    const sub = (qt.lines || []).reduce((s, l) => s + num(l.qty) * num(l.rate), 0);
    const tot = qt.gst_enabled ? sub * (1 + num(qt.gst_rate) / 100) : sub;
    updates.push({
      tag: 'Quotation',
      tone: 'emerald',
      title: `${qt.quote_number} · ${qt.client_name || '—'}`,
      meta: `${fmtMoney(tot, qt.currency || '₹')} · ${qt.status || 'Draft'}`,
      quoteId: qt.id,
    });
  }
  for (const t of openTasks.slice(0, 4)) {
    const p = projById.get(t.project_id);
    updates.push({
      tag: t.priority === 'High' ? 'High Priority' : 'Task',
      tone: t.priority === 'High' ? 'red' : 'blue',
      title: t.title,
      meta: `${p?.title || 'Project'}${t.due_date ? ` · due ${fmtDate(t.due_date)}` : ''}`,
      href: p ? projectLink(p.id, 'tasks') : '#/',
    });
  }
  const group = (list) => {
    const map = new Map();
    for (const r of list) {
      if (!map.has(r.project_id)) map.set(r.project_id, []);
      map.get(r.project_id).push(r);
    }
    return map;
  };
  const scenesOf = group(scenes);
  const shotsOf = group(shots);
  const budgetOf = group(budget);
  const tasksOf = group(tasks);
  const byProject = group(days);
  const sum = (list, pick) => list.reduce((a, r) => a + num(pick(r)), 0);

  const cards = joinHtml(projects.map((project) => {
    const mine = scenesOf.get(project.id) ?? [];
    const shotList = shotsOf.get(project.id) ?? [];
    const budgetLines = budgetOf.get(project.id) ?? [];
    const taskList = tasksOf.get(project.id) ?? [];
    const p = {
      id: project.id,
      scenes: mine.length,
      scheduled: mine.filter((s) => s.shoot_day_id != null).length,
      eighths: sum(mine, (s) => s.page_eighths),
      shots: shotList.length,
      captured: shotList.filter((s) => s.completed).length,
      est: sum(budgetLines, (b) => num(b.estimated_qty) * num(b.unit_rate)),
      spent: sum(budgetLines, (b) => b.actual_spent),
      tasks: taskList.length,
      done: taskList.filter((t) => t.completed).length,
    };
    const pct = (a, b) => (num(b) ? num(a) / num(b) : 0);
    const upcoming = (byProject.get(p.id) ?? []).slice(0, 3);
    return h`<article class="project-card status-${statusClass(project.status)}">
      <div>
        <h3><a href="${projectLink(p.id, 'script')}">${project.title}</a></h3>
        <div class="pc-meta">
          <span>${statusBadge(project.status)}</span>
          <span>Client <b>${project.client_or_brand || '—'}</b></span>
          <span>Director <b>${project.director || '—'}</b></span>
          <span>DP <b>${project.dp || '—'}</b></span>
        </div>
      </div>
      <div class="pc-metrics">
        ${metric('Scenes Scheduled', `${p.scheduled}/${p.scenes}`, pct(p.scheduled, p.scenes), '')}
        ${metric('Shots Captured', `${p.captured}/${p.shots}`, pct(p.captured, p.shots), 'emerald')}
        ${metric('Budget Utilized', `${Math.round(pct(p.spent, p.est) * 100)}%`, pct(p.spent, p.est), 'blue')}
        ${metric('Tasks Completed', `${p.done}/${p.tasks}`, pct(p.done, p.tasks), '')}
      </div>
      <div class="pc-financials">
        <span>${fmtMoney(p.est, project.currency_symbol || '₹')} estimated</span>
        <span>${fmtMoney(p.spent, project.currency_symbol || '₹')} spent</span>
        <span>${fmtNum(num(p.eighths) / 8)} script pages</span>
      </div>
      <div class="pc-dates">
        ${upcoming.length
          ? joinHtml(upcoming.map((d) => pill(`Day ${d.day_number} · ${fmtDate(d.shoot_date)} · call ${d.general_call_time}`)))
          : pill('No shoot days scheduled')}
      </div>
      <div class="pc-links">
        <a href="${projectLink(p.id, 'script')}">Script</a>
        <a href="${projectLink(p.id, 'shots')}">Shots</a>
        <a href="${projectLink(p.id, 'schedule')}">Stripboard</a>
        <a href="${projectLink(p.id, 'call-sheets')}">Call Sheets</a>
        <a href="${projectLink(p.id, 'budget')}">Budget</a>
        <button class="btn sm ghost" data-edit="${p.id}">Edit</button>
        <button class="btn sm danger" data-del="${p.id}">Delete</button>
      </div>
    </article>`;
  }));

  const summaryKpis = h`<div class="kpi-row">
    ${kpi('Active Projects', projects.length, `${projects.filter((p) => p.status === 'Production').length} in production`, 'amber')}
    ${kpi('Call Sheets / Days', days.length, 'Across all projects')}
    ${kpi('Saved Quotations', savedQuotes.length, savedQuotes.length ? 'Ready to share or print PDF' : 'Create from Quick Add', 'emerald')}
    ${kpi('Open Tasks', openTasks.length, `${openTasks.filter((t) => t.priority === 'High').length} high priority`, 'blue')}
  </div>`;

  const recentCallSheetsPanel = h`<section class="panel panel-pad">
    <div class="home-panel-head">
      <h3>Recent Call Sheets</h3>
      <button class="btn sm go" data-quickcs>+ Quick</button>
    </div>
    <div class="home-list">
      ${recentDays.length
        ? joinHtml(recentDays.map((d) => {
            const p = projById.get(d.project_id);
            const loc = locById.get(d.primary_location_id);
            return h`<a class="home-item" href="${p ? `${projectLink(p.id, 'call-sheets')}?day=${d.id}` : '#/'}">
              <div class="hi-main">
                <b>${p?.title || 'Project'} · Day ${d.day_number}</b>
                <small>${fmtDate(d.shoot_date)} · Call ${fmtTime(d.general_call_time)}${loc ? ` · ${loc.name}` : ''}</small>
              </div>
              ${d.nearest_hospital_name ? badge('Ready', 'emerald') : badge('Draft', 'amber')}
            </a>`;
          }))
        : html('<div class="muted" style="font-size:12.5px">No call sheets yet. Tap + Quick to make one in minutes.</div>')}
    </div>
  </section>`;

  const recentQuotesPanel = h`<section class="panel panel-pad">
    <div class="home-panel-head">
      <h3>Recent Quotations / Bills</h3>
      <button class="btn sm" data-quickquote>+ Quote</button>
    </div>
    <div class="home-list">
      ${recentQuotes.length
        ? joinHtml(recentQuotes.map((qt) => {
            const sub = (qt.lines || []).reduce((s, l) => s + num(l.qty) * num(l.rate), 0);
            const tot = qt.gst_enabled ? sub * (1 + num(qt.gst_rate) / 100) : sub;
            return h`<button type="button" class="home-item home-item-btn" data-open-quote="${qt.id}">
              <div class="hi-main">
                <b>${qt.quote_number} · ${qt.client_name || '—'}</b>
                <small>${qt.project_name || 'Standalone'} · ${qt.status || 'Draft'}</small>
              </div>
              <span class="mono nowrap">${fmtMoney(tot, qt.currency || '₹')}</span>
            </button>`;
          }))
        : html('<div class="muted" style="font-size:12.5px">No quotations saved yet. Tap + Quote to create a PDF bill.</div>')}
    </div>
  </section>`;

  const updatesPanel = h`<section class="panel panel-pad">
    <div class="home-panel-head">
      <h3>Recent Updates</h3>
      <span class="muted" style="font-size:12px">Live studio pulse</span>
    </div>
    <div class="home-list">
      ${updates.length
        ? joinHtml(updates.map((u) => u.quoteId
            ? h`<button type="button" class="home-item home-item-btn" data-open-quote="${u.quoteId}">
                <div class="hi-main"><b>${u.title}</b><small>${u.meta}</small></div>
                ${badge(u.tag, u.tone)}
              </button>`
            : h`<a class="home-item" href="${u.href}">
                <div class="hi-main"><b>${u.title}</b><small>${u.meta}</small></div>
                ${badge(u.tag, u.tone)}
              </a>`))
        : html('<div class="muted" style="font-size:12.5px">No recent updates yet.</div>')}
    </div>
  </section>`;

  view.innerHTML = unwrap(joinHtml([
    pageHead('Home', tools, 'Production command center — recent call sheets, quotations, updates & projects'),
    summaryKpis,
    h`<div class="home-grid">${recentCallSheetsPanel}${recentQuotesPanel}${updatesPanel}</div>`,
    h`<div class="home-section-label"><h2>Projects</h2><span class="pill">${projects.length} total</span></div>`,
    h`<div class="project-grid">${cards}</div>`,
  ]));

  view.querySelectorAll('[data-new]').forEach((b) => b.addEventListener('click', () => newProjectModal()));
  view.querySelectorAll('[data-quickcs]').forEach((b) => b.addEventListener('click', () => openQuickCallSheetModal(ctx)));
  view.querySelectorAll('[data-quickquote]').forEach((b) => b.addEventListener('click', () => openQuotationModal({ ...ctx, reload })));
  view.querySelectorAll('[data-open-quote]').forEach((b) => b.addEventListener('click', () => {
    const found = savedQuotes.find((x) => x.id === b.dataset.openQuote);
    if (found) openQuotationModal({ ...ctx, reload }, found);
  }));
  view.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => newProjectModal(projects.find((p) => p.id === int(b.dataset.edit)))));
  view.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const project = projects.find((p) => p.id === int(b.dataset.del));
    if (!project) return;
    if (!await confirmAction(`Delete “${project.title}” and everything under it?`)) return;
    await remove('projects', project.id);
    toast(`Deleted ${project.title}`, 'err');
    render(view);
  }));
}

export function newProjectModal(project) {
  const editing = !!project;
  const m = openModal({
    title: editing ? 'Edit project' : 'New Project',
    wide: true,
    bodyHTML: h`
      ${field('Title', textInput('title', project?.title ?? '', 'required'))}
      <div class="field-row">
        ${field('Client or brand', textInput('client_or_brand', project?.client_or_brand ?? ''))}
        ${field('Status', selectInput('status', ['Development', 'Pre-Production', 'Production', 'Post-Production'], project?.status ?? 'Pre-Production'))}
        ${field('Currency', selectInput('currency_symbol', ['₹', '$', '€', '£', 'CA$', 'A$'], project?.currency_symbol ?? '₹'))}
      </div>
      <div class="field-row">
        ${field('Director', textInput('director', project?.director ?? ''))}
        ${field('Producer', textInput('producer', project?.producer ?? ''))}
        ${field('DP', textInput('dp', project?.dp ?? ''))}
      </div>
      ${editing ? html('') : h`<div class="field"><label>Start from a template</label>
          <div class="template-row">${joinHtml(TEMPLATES.map((t, i) => h`
            <div class="template${i === 0 ? ' on' : ''}" data-tpl="${t.key}"><b>${t.key}</b><small>${t.blurb}</small></div>`))}</div>
        </div>`}`,
    footHTML: h`<button class="btn primary" data-save>${editing ? 'Save changes' : 'Create project'}</button>`,
  });
  let template = TEMPLATES[0].key;
  m.root.querySelectorAll('.template').forEach((t) => t.addEventListener('click', () => {
    m.root.querySelectorAll('.template').forEach((x) => x.classList.remove('on'));
    t.classList.add('on');
    template = t.dataset.tpl;
  }));
  m.root.querySelector('[data-save]').addEventListener('click', async () => {
    const form = collect(m.root);
    if (!form.title) { toast('A title is required', 'err'); return; }
    if (editing) {
      await update('projects', project.id, form);
      m.close();
      toast('Project updated');
      window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: location.href, newURL: location.href }));
      return;
    }
    const { row } = await insert('projects', form);
    await scaffold(row, template);
    m.close();
    toast(`Created ${row.title}`);
    location.hash = projectLink(row.id, 'script');
  });
}

/* Templates give a new project a usable skeleton instead of a dozen empty panels. */
async function scaffold(project, template) {
  const pid = project.id;
  const iso = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toISOString().slice(0, 10); };
  const stmts = [
    { sql: `insert into locations (project_id, name, address, permit_status, photos_json) values (?, ?, ?, ?, '[]'::jsonb)`, params: [pid, 'Primary location — TBD', '', 'Pending'] },
    { sql: `insert into shoot_days (project_id, day_number, shoot_date, general_call_time, first_shot_time, est_wrap_time) values (?, ?, ?, ?, ?, ?)`, params: [pid, 1, iso(7), '08:00', '10:00', '18:00'] },
    { sql: `insert into scripts (project_id, title, version_label, revision_color, blocks_json) values (?, ?, ?, ?, ?::jsonb)`, params: [pid, `${project.title} — v1`, 'v1', 'White', JSON.stringify([
      { id: 'b1', type: 'Scene Heading', content: 'INT. PRIMARY LOCATION - DAY' },
      { id: 'b2', type: 'Action', content: template === 'Music Video' ? 'The artist performs under practical lights.' : 'Open on the product. One beat.' },
      { id: 'b3', type: 'Transition', content: 'CUT TO:' },
    ])] },
  ];
  const scenes = template === 'Narrative Short' ? 3 : 2;
  for (let i = 1; i <= scenes; i += 1) {
    stmts.push({
      sql: `insert into scenes (project_id, scene_number, int_ext, location_name, day_night, synopsis, page_eighths, estimated_minutes, sort_order)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [pid, i, i % 2 ? 'INT' : 'EXT', 'Primary location — TBD', i % 2 ? 'DAY' : 'NIGHT', `Scene ${i} — synopsis to come`, 8, 20, i],
    });
  }
  for (const phase of template === 'Social Ad Suite' ? ['Pre-Production', 'Shoot'] : ['Development', 'Pre-Production']) {
    stmts.push({ sql: `insert into tasks (project_id, phase, title, priority) values (?, ?, ?, ?)`, params: [pid, phase, `${phase} checklist — first pass`, 'High'] });
  }
  if (template === 'Commercial / Brand Film') {
    stmts.push({ sql: `insert into budget_items (project_id, department, line_item, estimated_qty, unit_type, unit_rate, status) values (?, ?, ?, ?, ?, ?, ?)`, params: [pid, 'Talent & Cast', 'Lead talent — day rate', 1, 'Days', 900, 'Estimated'] });
  }
  if (template === 'Music Video') {
    stmts.push({ sql: `insert into moodboards (project_id, board_title, category, items_json) values (?, ?, ?, '[]'::jsonb)`, params: [pid, 'Look & Lighting', 'Visual Tone'] });
  }
  await transaction(stmts);
}
