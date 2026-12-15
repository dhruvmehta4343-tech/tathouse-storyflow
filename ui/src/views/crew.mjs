/* Cast & Crew directory.
 * A person is one row in contacts; their per-day pickup / HMU / set call times live in
 * day_call_times, which is what the Call Sheet prints. Cast ID numbers are the same
 * numbers the Stripboard strips and the Call Sheet cast table show. */

import { query, insert, update, remove, copyText, saveText } from '../db.mjs';
import { projectLink } from '../store.mjs';
import {
  h, html, joinHtml, unwrap, pageHead, empty, badge, kpi,
  options, openModal, confirmAction, toast,
  field, textInput, selectInput, textareaInput, collect,
  fmtMoney, fmtDate, fmtTime, csv, num, int,
  CREW_DEPARTMENTS, STATUS_BADGE,
} from '../ui.mjs';

const STATUSES = ['Confirmed', 'Pending', 'Hold', 'Wrapped'];
const rows = async (sql, params = []) => (await query(sql, params)).rows;

let state = null;   /* this render's data, read back by quickAdd */

export async function render(view, ctx) {
  const pid = ctx.projectId;
  const [project, contacts, days, allCalls] = await Promise.all([
    rows('select * from projects where id = ?', [pid]),
    rows('select * from contacts where project_id = ? order by department, name', [pid]),
    rows('select id, day_number, shoot_date, general_call_time from shoot_days where project_id = ? order by day_number, id', [pid]),
    rows('select * from day_call_times order by shoot_day_id, contact_id'),
  ]).then((r) => [r[0][0] || null, r[1], r[2], r[3]]);
  if (!project) return;

  const cur = project.currency_symbol || '₹';
  const dept = ctx.query.dept || '';
  const status = ctx.query.status || '';
  const shown = contacts.filter((c) => (!dept || c.department === dept) && (!status || c.status === status));

  const cast = contacts.filter((c) => int(c.cast_id_number) > 0);
  const crew = contacts.filter((c) => !int(c.cast_id_number));
  const confirmed = contacts.filter((c) => c.status === 'Confirmed').length;
  const payroll = contacts.reduce((a, c) => a + num(c.day_rate), 0);

  const tools = h`<div class="filter-row no-print">
      <select data-dept aria-label="Department">${options(CREW_DEPARTMENTS, dept, { blank: 'All departments' })}</select>
      <select data-status aria-label="Status">${options(STATUSES, status, { blank: 'Any status' })}</select>
      <button class="btn sm ghost" data-copyemails>Copy all emails</button>
      <button class="btn sm ghost" data-copyphones>Copy all phones</button>
      <button class="btn sm ghost" data-csv>Export CSV</button>
      <span class="toolbar-sep"></span>
      <button class="btn sm primary" data-add>＋ Add person</button>
    </div>`;

  state = { pid, project, contacts, days, calls: allCalls, view, ctx };

  view.innerHTML = unwrap(joinHtml([
    pageHead('Crew & Talent', tools, project.title),
    h`<div class="kpi-row">
        ${kpi('People on the project', contacts.length, `${cast.length} cast / talent · ${crew.length} crew`)}
        ${kpi('Confirmed', confirmed, contacts.length && confirmed === contacts.length ? 'Everyone is locked' : 'Follow up on the rest', 'emerald')}
        ${kpi('Total day rates', fmtMoney(payroll, cur), 'One shoot day at full attendance')}
        ${kpi('Shoot days', days.length, 'Call times are set per person, per day', 'blue')}
      </div>`,
    shown.length
      ? h`<div class="crew-grid">${joinHtml(shown.map((c) => personCard(c, days, allCalls, cur)))}</div>`
      : empty('No one matches this filter', 'Clear the department or status filter, or add a person.'),
  ]));

  const reload = () => render(view, ctx);
  const deptSel = view.querySelector('[data-dept]');
  deptSel?.addEventListener('change', () => setQuery(ctx, { dept: deptSel.value, status }));
  const statSel = view.querySelector('[data-status]');
  statSel?.addEventListener('change', () => setQuery(ctx, { dept, status: statSel.value }));
  view.querySelector('[data-add]')?.addEventListener('click', () => personModal(state, null));
  view.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    personModal(state, person(b.dataset.edit));
  }));
  view.querySelectorAll('[data-call]').forEach((b) => b.addEventListener('click', () => {
    callModal(state, person(b.dataset.call), reload);
  }));
  view.querySelector('[data-copyemails]')?.addEventListener('click', async () => {
    const list = contacts.map((c) => c.email).filter(Boolean);
    if (!list.length) return toast('No email addresses saved yet', 'err');
    const res = await copyText(list.join(', '));
    if (res?.ok === false) return toast('Copy was blocked by the browser', 'err');
    toast(`${list.length} email address${list.length === 1 ? '' : 'es'} copied`);
  });
  view.querySelector('[data-copyphones]')?.addEventListener('click', async () => {
    const list = contacts.map((c) => c.phone).filter(Boolean);
    if (!list.length) return toast('No phone numbers saved yet', 'err');
    const res = await copyText(list.join(', '));
    if (res?.ok === false) return toast('Copy was blocked by the browser', 'err');
    toast(`${list.length} phone number${list.length === 1 ? '' : 's'} copied`);
  });
  view.querySelector('[data-csv]')?.addEventListener('click', () => exportCsv(state));
  view.querySelectorAll('[data-kill]').forEach((b) => b.addEventListener('click', async () => {
    const who = person(b.dataset.kill);
    if (!who) return;
    if (!(await confirmAction(`Remove ${who.name} from this project? Their call times go too.`, { danger: true }))) return;
    await remove('contacts', who.id);
    toast(`${who.name} removed`);
    await reload();
  }));
}

const person = (id) => state?.contacts.find((c) => c.id === int(id)) ?? null;

function personCard(c, days, allCalls, cur) {
  const mine = allCalls.filter((t) => t.contact_id === c.id);
  const byDay = new Map(mine.map((t) => [t.shoot_day_id, t]));
  const initials = String(c.name || '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const castId = int(c.cast_id_number);
  return h`
    <article class="crew-card" data-id="${c.id}">
      <div class="c-top">
        <span class="avatar">${initials}</span>
        <div>
          <b>${c.name}</b>
          <div class="muted">${c.role || '—'}${c.character_name ? html(` · as ${c.character_name}`) : html('')}</div>
        </div>
        <span class="toolbar-sep"></span>
        ${badge(c.status, STATUS_BADGE[c.status] || '')}
      </div>
      <div class="crew-line">
        <span class="muted">${c.department}</span>
        <span>${castId ? html(`<span class="badge amber">Cast #${castId}</span>`) : html('')}</span>
      </div>
      <div class="crew-line">
        <span>${c.email ? html(`<a href="mailto:${c.email}">${c.email}</a>`) : html('<span class="muted">no email</span>')}</span>
        <span>${c.phone ? html(`<a href="tel:${c.phone}">${c.phone}</a>`) : html('<span class="muted">no phone</span>')}</span>
      </div>
      <div class="crew-line">
        <span class="muted">Day rate</span>
        <span class="mono">${num(c.day_rate) ? fmtMoney(num(c.day_rate), cur) : html('<span class="muted">—</span>')}</span>
      </div>
      <div class="crew-line">
        <span class="muted">On call</span>
        <span>${mine.length
          ? joinHtml(days.filter((d) => byDay.has(d.id)).map((d) => html(`Day ${d.day_number} · set ${fmtTime(byDay.get(d.id).set_call_time)}`)))
          : html('<span class="muted">no days set</span>')}</span>
      </div>
      ${c.notes ? h`<div class="note">${c.notes}</div>` : html('')}
      <div class="crew-line">
        <button class="btn sm" data-call="${c.id}">Call times ${mine.length}/${days.length}</button>
        <button class="btn sm ghost" data-edit="${c.id}">Edit</button>
        <button class="btn sm danger" data-kill="${c.id}">Remove</button>
      </div>
    </article>`;
}

/* ---- add / edit a person ---- */
async function personModal(s, who) {
  const modal = openModal({
    title: who ? `Edit ${who.name}` : 'New crew or cast',
    bodyHTML: h`<div class="doc-edit" data-form>
        ${field('Name', textInput('name', who?.name ?? '', 'autofocus required placeholder="Marta Okafor"'))}
        ${field('Role / job title', textInput('role', who?.role ?? '', 'placeholder="Gaffer, 1st AD, Hero"'))}
        ${field('Department', selectInput('department', CREW_DEPARTMENTS, who?.department ?? 'Production'))}
        ${field('Status', selectInput('status', STATUSES, who?.status ?? 'Pending'))}
        ${field('Cast ID number', selectInput('cast_id_number', castChoices(s.contacts, who), who?.cast_id_number ?? '', { blank: 'Not cast' }), 'Cast IDs carry onto the Stripboard strips and the Call Sheet cast table.')}
        ${field('Character', textInput('character_name', who?.character_name ?? ''))}
        ${field('Email', textInput('email', who?.email ?? '', 'type="email"'))}
        ${field('Phone', textInput('phone', who?.phone ?? ''))}
        ${field('Day rate', textInput('day_rate', who?.day_rate ?? 0, 'type="number" step="10" min="0"'))}
        ${field('Notes', textareaInput('notes', who?.notes ?? '', 3))}
      </div>`,
    footHTML: h`${who ? html('<button class="btn danger" data-del>Delete person</button>') : html('')}
      <button class="btn primary" data-save>Save</button>`,
  });
  modal.root.querySelector('[data-save]')?.addEventListener('click', async () => {
    const data = collect(modal.root.querySelector('[data-form]'));
    if (!data.name) { toast('Give the person a name', 'err'); return; }
    const row = {
      project_id: s.pid,
      name: data.name,
      role: data.role,
      department: data.department,
      cast_id_number: data.cast_id_number === '' ? null : int(data.cast_id_number),
      character_name: data.character_name,
      email: data.email,
      phone: data.phone,
      day_rate: num(data.day_rate),
      status: data.status,
      notes: data.notes,
    };
    try {
      if (who) { await update('contacts', who.id, row); toast(`${row.name} saved`); }
      else { await insert('contacts', { ...row }); toast(`${row.name} added`); }
      modal.close();
      await render(s.view, s.ctx);
    } catch { toast(`Could not save ${row.name}`, 'err'); }
  });
  modal.root.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!(await confirmAction(`Remove ${who.name} from this project?`, { danger: true }))) return;
    await remove('contacts', who.id);
    modal.close();
    toast(`${who.name} removed`);
    await render(s.view, s.ctx);
  });
}

/* Cast IDs are hand-written on a call sheet, so offer the free numbers only. */
function castChoices(contacts, who) {
  const used = new Set(contacts.filter((c) => int(c.cast_id_number) && c.id !== who?.id).map((c) => int(c.cast_id_number)));
  const top = Math.max(0, ...contacts.map((c) => int(c.cast_id_number)));
  const out = [];
  for (let i = 1; i <= top + 1; i += 1) if (!used.has(i)) out.push({ value: String(i), label: `#${i}` });
  return out;
}

/* ---- per-day call times ---- */
async function callModal(s, who, after) {
  if (!who) return;
  if (!s.days.length) { toast('Add a shoot day on the Stripboard first', 'err'); return; }
  const byDay = new Map(s.calls.filter((t) => t.contact_id === who.id).map((t) => [t.shoot_day_id, t]));
  const modal = openModal({
    title: `Call times — ${who.name}`,
    wide: true,
    bodyHTML: h`<div class="muted" style="margin-bottom:10px">These are the times that print on the Call Sheet for this person.</div>
      <table class="grid" data-form>
        <thead><tr>
          <th>Shoot day</th><th>Pickup</th><th>Makeup / Wardrobe</th><th>Set call</th><th>Notes</th><th class="gap"></th>
        </tr></thead>
        <tbody>${joinHtml(s.days.map((d) => {
          const t = byDay.get(d.id);
          return h`<tr data-day="${d.id}">
              <td><b>Day ${d.day_number}</b><div class="muted">${fmtDate(d.shoot_date)} · general call ${fmtTime(d.general_call_time)}</div></td>
              <td>${textInput('pickup_time', t?.pickup_time ?? '', 'type="time"')}</td>
              <td>${textInput('makeup_wardrobe_time', t?.makeup_wardrobe_time ?? '', 'type="time"')}</td>
              <td>${textInput('set_call_time', t?.set_call_time ?? '', 'type="time"')}</td>
              <td>${textInput('notes', t?.notes ?? '')}</td>
              <td class="gap">${t ? html(`<button class="btn sm danger" data-off="${d.id}">Off call</button>`) : html('')}</td>
            </tr>`;
        }))}</tbody>
      </table>`,
    footHTML: html('<button class="btn primary" data-save>Save call times</button>'),
  });
  modal.root.querySelectorAll('[data-off]').forEach((b) => b.addEventListener('click', async () => {
    const t = byDay.get(int(b.dataset.off));
    if (t) await remove('day_call_times', t.id);
    b.closest('tr')?.querySelectorAll('input').forEach((i) => { i.value = ''; });
    b.remove();
    toast('Off call for that day');
  }));
  modal.root.querySelector('[data-save]')?.addEventListener('click', async () => {
    try {
      for (const tr of modal.root.querySelectorAll('[data-day]')) {
        const dayId = int(tr.dataset.day);
        const val = (n) => tr.querySelector(`[name="${n}"]`)?.value ?? '';
        const times = {
          pickup_time: val('pickup_time'),
          makeup_wardrobe_time: val('makeup_wardrobe_time'),
          set_call_time: val('set_call_time'),
          notes: val('notes'),
        };
        const blank = !times.pickup_time && !times.makeup_wardrobe_time && !times.set_call_time && !times.notes;
        const existing = byDay.get(dayId);
        if (existing) {
          if (blank) await remove('day_call_times', existing.id);
          else await update('day_call_times', existing.id, times);
        } else if (!blank) {
          await insert('day_call_times', { shoot_day_id: dayId, contact_id: who.id, ...times });
        }
      }
      modal.close();
      toast(`Call times saved for ${who.name}`);
      await after();
    } catch { toast(`Could not save call times for ${who.name}`, 'err'); }
  });
}

async function exportCsv(s) {
  const head = ['Name', 'Department', 'Role', 'Character', 'Cast ID', 'Status', 'Email', 'Phone', 'Day rate', 'Notes'];
  for (const d of s.days) head.push(`Day ${d.day_number} pickup`, `Day ${d.day_number} HMU`, `Day ${d.day_number} set call`);
  const body = s.contacts.map((c) => {
    const row = [c.name, c.department, c.role, c.character_name, int(c.cast_id_number) ? `#${c.cast_id_number}` : '', c.status, c.email, c.phone, num(c.day_rate), c.notes];
    for (const d of s.days) {
      const t = s.calls.find((x) => x.contact_id === c.id && x.shoot_day_id === d.id);
      row.push(t?.pickup_time ?? '', t?.makeup_wardrobe_time ?? '', t?.set_call_time ?? '');
    }
    return row;
  });
  const name = `${String(s.project.title).replace(/[^\w]+/g, '-').toLowerCase()}-crew.csv`;
  const res = await saveText(name, csv([head, ...body]));
  toast(res?.ok === false ? 'Export was blocked' : `Exported ${body.length} people to ${name}`);
}

async function setQuery(ctx, patch) {
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v));
  location.hash = projectLink(ctx.projectId, 'crew', clean).replace(/^#/, '');
  await ctx.reload();
}

export async function quickAdd(ctx, action) {
  const view = document.getElementById('view');
  await render(view, ctx);
  if (action === 'contact') personModal(state, null);
}
