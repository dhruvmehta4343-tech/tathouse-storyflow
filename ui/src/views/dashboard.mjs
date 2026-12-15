/* Projects dashboard: progress bars, shoot dates, quick links, New Project with templates. */
import { query, insert, remove, update, transaction } from '../db.mjs';
import { loadProjects, projectLink } from '../store.mjs';
import {
  h, html, unwrap, joinHtml, fmtDate, fmtMoney, fmtNum, pageHead, empty, bar, badge, pill,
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

export async function render(view) {
  const projects = await loadProjects();
  const tools = h`<span class="pill">${projects.length} project${projects.length === 1 ? '' : 's'}</span>
    <button class="btn primary" data-new>+ New Project</button>`;
  if (!projects.length) {
    view.innerHTML = unwrap(joinHtml([pageHead('Projects', tools), empty('No projects yet', 'Create one to start breaking down a script.')]));
    view.querySelector('[data-new]').addEventListener('click', () => newProjectModal());
    return;
  }
  /* Every table is read flat (one select per table, no joins or aggregates) so the
   * static preview can serve the same queries the live database serves. */
  const [scenes, shots, budget, tasks, days] = await Promise.all([
    rows('select * from scenes order by id'),
    rows('select * from shots order by id'),
    rows('select * from budget_items order by id'),
    rows('select * from tasks order by id'),
    rows('select * from shoot_days order by shoot_date, day_number'),
  ]);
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

  view.innerHTML = unwrap(joinHtml([pageHead('Projects', tools), cards]));

  view.querySelector('[data-new]').addEventListener('click', () => newProjectModal());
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
