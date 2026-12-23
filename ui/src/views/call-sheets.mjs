/* Call Sheets - a print-ready one-day document built from live shoot_days, scenes,
 * locations, contacts and day_call_times. day_call_times has no project_id of its own,
 * so every call row is reached through the contact and the shoot day it belongs to. */
import { query, insert, update } from '../db.mjs';
import { openQuickCallSheetModal } from '../quick-callsheet.mjs';
import { docBrandLockup, getBrandLogo } from '../brand.mjs';
import {
  h, html, unwrap, joinHtml, pageHead, empty, toast, openModal, field, textInput, selectInput,
  textareaInput, collect, badge, optionLabel, STATUS_BADGE,
  int, num, fmtDate, fmtTime, addMinutes, minutesToClock, fmtEighths,
} from '../ui.mjs';

const rows = async (sql, params = []) => (await query(sql, params)).rows;
const lookup = async (sql, params = []) => (await rows(sql, params))[0] || null;

const DEPT_ORDER = [
  'Direction', 'Camera', 'Lighting/Grip', 'Sound', 'Production',
  'Art/Set', 'Wardrobe/HMU', 'Cast', 'Talent/Influencer', 'Client', 'Above-the-Line',
];

/* Elements worth printing on a call sheet, in the order they read best. */
const CALL_CATS = ['Cast', 'Background/Extras', 'Props', 'Wardrobe', 'Vehicles', 'SFX', 'VFX', 'Special Equipment', 'Sound/Music'];

const callRows = async (pid) => rows(
  `select c.id as contact_id, c.name, c.role, c.department, c.cast_id_number, c.character_name, c.status,
          d.shoot_day_id, d.pickup_time, d.makeup_wardrobe_time, d.set_call_time, d.notes as call_notes
   from day_call_times d
   join contacts c on c.id = d.contact_id
   join shoot_days sd on sd.id = d.shoot_day_id
   where sd.project_id = ?
   order by c.department, c.name, sd.day_number`,
  [pid],
);

export async function render(view, ctx) {
  const pid = ctx.projectId;
  const [project, days, scenes, locations, calls, elements] = await Promise.all([
    lookup('select * from projects where id = ?', [pid]),
    rows('select * from shoot_days where project_id = ? order by day_number, id', [pid]),
    rows('select * from scenes where project_id = ? order by sort_order, scene_number, id', [pid]),
    rows('select id, name, address, maps_link, contact_person, contact_phone from locations where project_id = ? order by name', [pid]),
    callRows(pid),
    rows(`select e.scene_id, e.category, e.name, e.quantity
          from script_elements e
          join scenes sc on sc.id = e.scene_id
          where sc.project_id = ?
          order by e.category, e.name`, [pid]),
  ]);

  if (!project) return;
  if (!days.length) {
    view.innerHTML = unwrap(h`
      ${pageHead('Call Sheets', h`<div class="btn-row"><button class="btn primary" data-quickcs>+ Quick call sheet</button><button class="btn" data-newday>+ New shoot day</button></div>`, project.title)}
      ${empty('No shoot days yet', 'Use Quick call sheet to create one in seconds (no scenes required), or schedule scenes on the Stripboard.')}
    `);
    wire(view, ctx, null);
    return;
  }

  const requested = int(ctx.query.day);
  const day = days.find((d) => d.id === requested) || days[0];
  const location = locations.find((l) => l.id === day.primary_location_id) || null;
  const dayScenes = scenes.filter((sc) => sc.shoot_day_id === day.id);
  const dayCalls = calls.filter((c) => c.shoot_day_id === day.id);
  const cast = dayCalls.filter((c) => int(c.cast_id_number) > 0);
  const crew = dayCalls.filter((c) => !int(c.cast_id_number));
  const sceneIds = new Set(dayScenes.map((sc) => sc.id));
  const elementMap = new Map();
  for (const el of elements) {
    if (!sceneIds.has(el.scene_id)) continue;
    const list = elementMap.get(el.category) || [];
    list.push(el);
    elementMap.set(el.category, list);
  }
  const estMinutes = dayScenes.reduce((a, sc) => a + num(sc.estimated_minutes), 0);
  const dayEighths = dayScenes.reduce((a, sc) => a + int(sc.page_eighths), 0);
  const planned = plannedTimes(day, dayScenes);

  view.innerHTML = unwrap(h`
    ${pageHead(
      'Call Sheets',
      h`<div class="filter-row">
          <select data-day aria-label="Shoot day">${joinHtml(days.map((d) => h`<option value="${d.id}" ${d.id === day.id ? 'selected' : ''}>Day ${d.day_number} - ${fmtDate(d.shoot_date)}</option>`))}</select>
          <button class="btn primary" data-quickcs>+ Quick call sheet</button>
          <button class="btn" data-newday>+ New shoot day</button>
          <span class="toolbar-sep"></span>
          <button class="btn go" data-print>Export Print-Ready Call Sheet</button>
        </div>`,
      project.title,
    )}
    <div class="call-wrap">
      <aside class="call-side panel panel-pad no-print">
        <h4>Shoot days</h4>
        ${joinHtml(days.map((d) => {
          const sc = scenes.filter((x) => x.shoot_day_id === d.id);
          const dc = calls.filter((x) => x.shoot_day_id === d.id);
          return h`
            <div class="day-pick ${d.id === day.id ? 'on' : ''}" data-pick="${d.id}" role="button" tabindex="0">
              <b>Day ${d.day_number}</b>
              <em>${fmtDate(d.shoot_date)} · ${sc.length} scene${sc.length === 1 ? '' : 's'} · ${dc.length} on call</em>
              <em>Call ${fmtTime(d.general_call_time)} · Wrap ${fmtTime(d.est_wrap_time)}</em>
            </div>`;
        }))}
        <h4>Ready checks</h4>
        <div class="call-checks">
          ${checkRow(Boolean(location), 'Primary location linked')}
          ${checkRow(Boolean(day.nearest_hospital_name), 'Nearest hospital listed')}
          ${checkRow(cast.length > 0, `${cast.length} cast call time${cast.length === 1 ? '' : 's'}`)}
          ${checkRow(crew.length > 0, `${crew.length} crew call time${crew.length === 1 ? '' : 's'}`)}
          ${checkRow(Boolean(day.weather_summary), 'Weather / sun times')}
          ${checkRow(dayScenes.length > 0, `${dayScenes.length} scene${dayScenes.length === 1 ? '' : 's'} scheduled`)}
        </div>
      </aside>

      <div class="call-doc">
        <div class="panel panel-pad no-print">
          <div class="panel-head"><b>Edit day ${day.day_number}</b><span class="muted">Saves on blur</span></div>
          <div class="doc-edit" data-form>
            ${field('General call', textInput('general_call_time', day.general_call_time, 'type="time"'))}
            ${field('First shot', textInput('first_shot_time', day.first_shot_time, 'type="time"'))}
            ${field('Est. wrap', textInput('est_wrap_time', day.est_wrap_time, 'type="time"'))}
            ${field('Primary location', locationSelect(locations, day))}
            ${field('Weather', textInput('weather_summary', day.weather_summary))}
            ${field('Sunrise', textInput('sunrise_time', day.sunrise_time, 'type="time"'))}
            ${field('Sunset', textInput('sunset_time', day.sunset_time, 'type="time"'))}
            ${field('Nearest hospital', textInput('nearest_hospital_name', day.nearest_hospital_name))}
            ${field('Hospital address', textInput('nearest_hospital_address', day.nearest_hospital_address))}
            ${field('Parking notes', textareaInput('parking_notes', day.parking_notes, 2))}
            ${field('Safety notes', textareaInput('safety_notes', day.safety_notes, 2))}
          </div>
        </div>

        <article class="doc" id="call-sheet">
          <header class="doc-top">
            <div>
              ${docBrandLockup(getBrandLogo(project.id), project.client_or_brand || '')}
              <h1>${project.title}</h1>
              <div class="doc-sub">${getBrandLogo(project.id) && project.client_or_brand ? `TAThouse × ${project.client_or_brand} · ` : ''}Call sheet · Day ${day.day_number} of ${days.length} · ${fmtDate(day.shoot_date)}</div>
            </div>
            <div class="doc-sub call-doc-right">
              <div><b>${fmtDate(day.shoot_date)}</b></div>
              <div>General call ${fmtTime(day.general_call_time)}</div>
              <div>First shot ${fmtTime(day.first_shot_time)} · Wrap ${fmtTime(day.est_wrap_time)}</div>
            </div>
          </header>

          <div class="doc-grid">
            ${docRow('Production co', project.client_or_brand)}
            ${docRow('Director', project.director)}
            ${docRow('Producer', project.producer)}
            ${docRow('Director of photography', project.dp)}
            ${docRow('Location', location ? location.name : 'Not linked - set a primary location above')}
            ${docRow('Address', location?.address)}
            ${docRow('Maps', location?.maps_link)}
            ${docRow('Location contact', location ? [location.contact_person, location.contact_phone].filter(Boolean).join(' · ') : '')}
          </div>
          <div class="doc-grid">
            ${docRow('Weather', day.weather_summary)}
            ${docRow('Sunrise / sunset', `${fmtTime(day.sunrise_time)} / ${fmtTime(day.sunset_time)}`)}
            ${docRow('Nearest hospital', day.nearest_hospital_name)}
            ${docRow('Hospital address', day.nearest_hospital_address)}
            ${docRow('Scenes today', String(dayScenes.length))}
            ${docRow('Pages today', fmtEighths(dayEighths))}
            ${docRow('Cast on call', String(cast.length))}
            ${docRow('Crew on call', String(crew.length))}
          </div>

          <h4>Day's scene schedule</h4>
          ${sceneTable(dayScenes, planned, elementMap)}

          <h4>Cast call times</h4>
          ${callTable(cast, 'cast')}

          <h4>Department crew call grid</h4>
          ${crewGrid(crew)}

          <h4>Day's equipment &amp; elements</h4>
          ${elementsTable(elementMap)}

          <h4>Parking</h4>
          <div class="note">${day.parking_notes || 'No parking notes for this day.'}</div>
          <h4>Safety</h4>
          <div class="note">${day.safety_notes || 'No safety notes for this day.'}</div>
          <div class="doc-sub call-doc-foot">
            Est. shoot content ${minutesToClock(estMinutes)}. This call sheet supersedes all previous versions -
            report ${fmtTime(day.general_call_time)} ready to work.
          </div>
        </article>
      </div>
    </div>
  `);

  wire(view, ctx, day);
}

/* A ready-check line: tick when the day has it, amber warning when it is missing. */
function checkRow(ok, label) {
  return h`<div class="ck ${ok ? 'ok' : 'warn'}"><i class="mark"></i>${label}</div>`;
}

function docRow(label, value) {
  return h`<div class="doc-row"><span class="dl">${label}</span><span class="dv">${value || '—'}</span></div>`;
}

function locationSelect(locations, day) {
  if (!locations.length) return textInput('primary_location_id', '', 'placeholder="No locations yet" disabled');
  return selectInput('primary_location_id', locations.map(optionLabel('id', 'name')), day.primary_location_id ?? '', { blank: 'Not set' });
}

/* Estimated start of every scene, walking forward from the first shot time. */
function plannedTimes(day, dayScenes) {
  let clock = day.first_shot_time || day.general_call_time || '09:00';
  const out = new Map();
  for (const sc of dayScenes) {
    out.set(sc.id, clock);
    const mins = num(sc.estimated_minutes) || Math.max(15, Math.round(int(sc.page_eighths) * 15));
    clock = addMinutes(clock, mins);
  }
  return out;
}

function sceneTable(dayScenes, planned, elementMap) {
  if (!dayScenes.length) {
    return h`<div class="note">No scenes are scheduled for this day. Drag scenes onto this day on the Stripboard.</div>`;
  }
  return h`
    <table>
      <thead><tr>
        <th>Sc</th><th>Int/Ext · Time</th><th>Location</th><th>Synopsis</th>
        <th>Pages</th><th>Est.</th><th>Start</th><th>Cast &amp; elements</th>
      </tr></thead>
      <tbody>
        ${joinHtml(dayScenes.map((sc) => {
          const mins = num(sc.estimated_minutes);
          const bits = CALL_CATS
            .flatMap((c) => elementMap.get(c) || [])
            .filter((e) => e.scene_id === sc.id)
            .map((e) => `${e.name}${num(e.quantity) > 1 ? ` ×${num(e.quantity)}` : ''}`);
          return h`
            <tr>
              <td><b>${sc.scene_number}</b></td>
              <td>${sc.int_ext} / ${sc.day_night}</td>
              <td>${sc.location_name}</td>
              <td>${sc.synopsis}</td>
              <td>${fmtEighths(sc.page_eighths)}</td>
              <td>${mins ? `${mins} min` : ''}</td>
              <td>${fmtTime(planned.get(sc.id))}</td>
              <td>${bits.join(' · ')}</td>
            </tr>`;
        }))}
      </tbody>
    </table>`;
}

function callTable(calls, kind) {
  if (!calls.length) {
    return h`<div class="note">No ${kind} call times set for this day. Add people in Crew &amp; Talent, then set their call times for this day there.</div>`;
  }
  return h`
    <table>
      <thead><tr>
        <th>ID</th><th>Name</th><th>Role / character</th>
        <th>Pickup</th><th>HMU / Wardrobe</th><th>Set call</th><th>Notes</th>
      </tr></thead>
      <tbody>
        ${joinHtml(calls.map((c) => h`
          <tr>
            <td>${int(c.cast_id_number) ? `#${c.cast_id_number}` : '—'}</td>
            <td><b>${c.name}</b></td>
            <td>${c.character_name || c.role}</td>
            <td>${c.pickup_time ? fmtTime(c.pickup_time) : '—'}</td>
            <td>${c.makeup_wardrobe_time ? fmtTime(c.makeup_wardrobe_time) : '—'}</td>
            <td><b>${c.set_call_time ? fmtTime(c.set_call_time) : '—'}</b></td>
            <td>${c.call_notes}</td>
          </tr>`))}
      </tbody>
    </table>`;
}

function crewGrid(calls) {
  if (!calls.length) return h`<div class="note">No crew call times set for this day.</div>`;
  const byDept = new Map();
  for (const c of calls) {
    const key = DEPT_ORDER.includes(c.department) ? c.department : 'Production';
    const list = byDept.get(key) || [];
    list.push(c);
    byDept.set(key, list);
  }
  const depts = [...byDept.keys()].sort((a, b) => DEPT_ORDER.indexOf(a) - DEPT_ORDER.indexOf(b));
  return h`
    <table>
      <thead><tr><th>Department</th><th>Person</th><th>Role</th><th>Pickup</th><th>Set call</th><th>Status</th></tr></thead>
      <tbody>
        ${joinHtml(depts.map((dept) => {
          const list = byDept.get(dept);
          const deptLabel = `${dept} (${list.length})`;
          return joinHtml(list.map((c, i) => h`
            <tr>
              <td>${i === 0 ? deptLabel : ''}</td>
              <td><b>${c.name}</b></td>
              <td>${c.role}</td>
              <td>${c.pickup_time ? fmtTime(c.pickup_time) : '—'}</td>
              <td><b>${c.set_call_time ? fmtTime(c.set_call_time) : '—'}</b></td>
              <td>${badge(c.status, STATUS_BADGE[c.status])}</td>
            </tr>`));
        }))}
      </tbody>
    </table>`;
}

function elementsTable(elementMap) {
  const cats = CALL_CATS.filter((c) => (elementMap.get(c) || []).length);
  if (!cats.length) return h`<div class="note">No breakdown elements are attached to this day's scenes.</div>`;
  return h`
    <table>
      <thead><tr><th>Category</th><th>Element</th><th>Qty</th></tr></thead>
      <tbody>
        ${joinHtml(cats.map((cat) => {
          const list = elementMap.get(cat);
          return joinHtml(list.map((e, i) => h`
            <tr><td>${i === 0 ? cat : ''}</td><td>${e.name}</td><td>${num(e.quantity) || 1}</td></tr>`));
        }))}
      </tbody>
    </table>`;
}

function q(view, sel) {
  return view.querySelector(sel);
}
function qa(view, sel) {
  return [...view.querySelectorAll(sel)];
}

function wire(view, ctx, day) {
  const gotoDay = (id) => {
    const next = `#/projects/${ctx.projectId}/call-sheets?day=${id}`;
    if (location.hash === next) ctx.reload();
    else location.hash = next;
  };

  const select = q(view, '[data-day]');
  if (select) select.addEventListener('change', () => gotoDay(select.value));

  for (const node of qa(view, '[data-pick]')) {
    const pick = () => gotoDay(node.dataset.pick);
    node.addEventListener('click', pick);
    node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  }

  const printBtn = q(view, '[data-print]');
  if (printBtn) printBtn.addEventListener('click', () => window.print());

  const newDay = q(view, '[data-newday]');
  if (newDay) newDay.addEventListener('click', () => dayModal(ctx));

  const quickCs = q(view, '[data-quickcs]');
  if (quickCs) quickCs.addEventListener('click', () => openQuickCallSheetModal(ctx));

  const form = q(view, '[data-form]');
  if (form && day) {
    form.addEventListener('change', async (e) => {
      const el = e.target;
      if (!el.name) return;
      const value = el.value ?? '';
      const patch = {
        [el.name]: el.name.endsWith('_time') ? (value || null) : (el.name === 'primary_location_id' ? (int(value) || null) : value),
      };
      try {
        await update('shoot_days', day.id, patch);
        toast(`Day ${day.day_number} call sheet saved`);
        if (el.name === 'primary_location_id') ctx.reload();
      } catch {
        toast(`Call sheet not saved - Day ${day.day_number} still shows the old value`, 'bad');
      }
    });
  }
}

async function dayModal(ctx) {
  const pid = ctx.projectId;
  const [existing, locations] = await Promise.all([
    rows('select day_number from shoot_days where project_id = ? order by day_number', [pid]),
    rows('select id, name from locations where project_id = ? order by name', [pid]),
  ]);
  const nextNumber = existing.reduce((a, d) => Math.max(a, int(d.day_number)), 0) + 1;
  const m = openModal({
    title: `New shoot day ${nextNumber}`,
    bodyHTML: h`
      <div class="field-row">
        ${field('Shoot date', textInput('shoot_date', '', 'type="date"'))}
        ${field('General call', textInput('general_call_time', '07:00', 'type="time"'))}
      </div>
      <div class="field-row">
        ${field('First shot', textInput('first_shot_time', '09:30', 'type="time"'))}
        ${field('Est. wrap', textInput('est_wrap_time', '19:00', 'type="time"'))}
      </div>
      ${field('Primary location', locations.length
        ? selectInput('primary_location_id', locations.map(optionLabel('id', 'name')), '', { blank: 'Not set' })
        : textInput('primary_location_id', '', 'placeholder="No locations yet" disabled'))}
      <p class="muted">Scenes come from the Stripboard; drag them onto this day to fill the call sheet.</p>
    `,
    footHTML: h`<button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-save>Create day</button>`,
  });
  m.root.querySelector('[data-save]').addEventListener('click', async () => {
    const data = collect(m.root);
    if (!data.shoot_date) {
      toast('Pick a shoot date', 'bad');
      return;
    }
    try {
      const { row } = await insert('shoot_days', {
        project_id: pid,
        day_number: nextNumber,
        shoot_date: data.shoot_date,
        general_call_time: data.general_call_time || null,
        first_shot_time: data.first_shot_time || null,
        est_wrap_time: data.est_wrap_time || null,
        primary_location_id: int(data.primary_location_id) || null,
      });
      m.close();
      toast(`Day ${nextNumber} created`);
      location.hash = `#/projects/${ctx.projectId}/call-sheets?day=${row?.id ?? ''}`;
    } catch {
      toast(`Could not create Day ${nextNumber}`, 'bad');
    }
  });
}

export async function quickAdd(ctx, action) {
  if (action === 'day') await dayModal(ctx);
  if (action === 'quick-callsheet') await openQuickCallSheetModal(ctx);
}
