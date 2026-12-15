/* Daily Sides.
 * Choose a shoot day and its scheduled scenes are compiled into one document: a mini cover sheet
 * (call times, scene order, who is on call) followed by the scenes themselves, set as screenplay
 * pages taken from the Script blocks whose Scene Heading matches. Only scheduled scenes appear,
 * in the order they are scheduled.
 * app.mjs puts `sides-two-up` on <body> for this view, so print.css lays the pages out 2-up. */

import { query } from '../db.mjs';
import { projectLink } from '../store.mjs';
import {
  h, html, joinHtml, unwrap, pageHead, empty, pill, fmtDate, fmtTime, fmtEighths,
  minutesToClock, int, num,
} from '../ui.mjs';

const rows = async (sql, params = []) => (await query(sql, params)).rows;
const lookup = async (sql, params = []) => (await rows(sql, params))[0] || null;

const asList = (v) => {
  if (Array.isArray(v)) return v;
  if (typeof v !== 'string' || !v.trim()) return [];
  try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch { return []; }
};

/* Slugline text is what links a run of script blocks to a scenes row. */
const norm = (s) => String(s ?? '').toUpperCase().replace(/\s+/g, ' ').trim();

const slugOf = (sc) => `${sc.scene_number}. ${sc.int_ext}. ${String(sc.location_name || 'LOCATION').toUpperCase()} - ${sc.day_night}`;
const castLabel = (c) => {
  const ch = String(c.character_name ?? '').trim();
  return ch && ch !== '-' ? ch : (c.name || 'unnamed');
};

export async function render(view, ctx) {
  const pid = ctx.projectId;
  const [project, days, scenes, locations, script, calls, elements, contacts] = await Promise.all([
    lookup('select * from projects where id = ?', [pid]),
    rows('select * from shoot_days where project_id = ? order by day_number, id', [pid]),
    rows('select * from scenes where project_id = ? order by sort_order, scene_number, id', [pid]),
    rows('select id, name, address from locations where project_id = ? order by name', [pid]),
    lookup('select * from scripts where project_id = ? order by id', [pid]),
    rows(`select dct.* from day_call_times dct
          join contacts c on c.id = dct.contact_id
          where c.project_id = ? order by dct.contact_id`, [pid]),
    rows('select * from script_elements where project_id = ? order by name', [pid]),
    rows('select id, name, role, department, cast_id_number, character_name, status from contacts where project_id = ? order by cast_id_number, name', [pid]),
  ]);
  if (!project) return;

  if (!days.length) {
    view.innerHTML = unwrap(h`
      ${pageHead('Sides', html(''), project.title)}
      ${empty('No shoot days yet', 'Add a shoot day, or drag strips onto a day on the Stripboard — then its sides compile here.')}
    `);
    return;
  }

  const requested = int(ctx.query.day);
  const day = days.find((d) => d.id === requested) || days[0];
  const dayScenes = scenes.filter((sc) => sc.shoot_day_id === day.id);
  const location = locations.find((l) => l.id === day.primary_location_id) || null;
  const blocks = asList(script?.blocks_json);
  const cast = castFor(day.id, dayScenes, calls, elements, contacts);

  const eighths = dayScenes.reduce((a, sc) => a + int(sc.page_eighths), 0);
  const planned = dayScenes.reduce((a, sc) => a + num(sc.estimated_minutes), 0);

  view.innerHTML = unwrap(joinHtml([
    pageHead('Sides', h`<div class="filter-row no-print">
        <button class="btn go" data-print>Print Compact Sides (2-Up / Half-Page)</button>
        <span class="toolbar-sep"></span>
        <button class="btn ghost" data-two>2-up ${document.body.classList.contains('sides-two-up') ? 'on' : 'off'}</button>
      </div>`, project.title),
    h`<div class="sides-wrap">
        <aside class="sides-side panel panel-pad no-print">
          <div class="panel-title"><b>Shoot days</b></div>
          ${joinHtml(days.map((d) => {
            const sc = scenes.filter((x) => x.shoot_day_id === d.id);
            return h`
              <div class="day-pick ${d.id === day.id ? 'on' : ''}" data-pick="${d.id}" role="button" tabindex="0">
                <b>Day ${d.day_number}</b>
                <em>${fmtDate(d.shoot_date)} · ${sc.length} scene${sc.length === 1 ? '' : 's'}</em>
                <em>${fmtEighths(sc.reduce((a, x) => a + int(x.page_eighths), 0))} pages · call ${fmtTime(d.general_call_time)}</em>
              </div>`;
          }))}
          <div class="panel-title"><b>Scene order</b></div>
          ${dayScenes.length
            ? joinHtml(dayScenes.map((sc, i) => h`<div class="cv-line dark">${i + 1}. Scene ${sc.scene_number} — ${sc.location_name || 'unnamed'} · ${sc.int_ext}/${sc.day_night} · ${fmtEighths(sc.page_eighths)}</div>`))
            : html('<div class="cv-line dark">Nothing scheduled for this day yet.</div>')}
          <div class="note">Sides follow the Stripboard order for the day. A scene appears here as soon as it is scheduled, and its pages come from the Script.</div>
        </aside>
        <div class="sides-doc">
          ${coverFor(project, day, location, dayScenes, cast, script, eighths, planned)}
          ${dayScenes.length
            ? joinHtml(dayScenes.map((sc) => scenePage(sc, blocks)))
            : empty('Nothing scheduled for this day', `Drag strips into Day ${day.day_number} on the Stripboard, then print its sides.`)}
        </div>
      </div>`,
  ]));

  const pick = (el) => () => setDay(ctx, el.dataset.pick);
  view.querySelectorAll('[data-pick]').forEach((el) => {
    el.addEventListener('click', pick(el));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDay(ctx, el.dataset.pick); }
    });
  });
  view.querySelector('[data-print]')?.addEventListener('click', () => window.print());
  view.querySelector('[data-two]')?.addEventListener('click', () => {
    document.body.classList.toggle('sides-two-up');
  });
}

/* ---------------- the cover sheet ---------------- */
function coverFor(project, day, location, dayScenes, cast, script, eighths, planned) {
  const line = (label, value) => (value ? h`<div class="cv-line"><b>${label}</b> ${value}</div>` : html(''));
  return h`
    <div class="sides-cover">
      <h2>${project.title} — Day ${day.day_number} Sides</h2>
      <div class="cv-line"><b>${fmtDate(day.shoot_date)}</b> · General call ${fmtTime(day.general_call_time)} · First shot ${fmtTime(day.first_shot_time)} · Est. wrap ${fmtTime(day.est_wrap_time)}</div>
      <div class="cv-line">${dayScenes.length} scene${dayScenes.length === 1 ? '' : 's'} · ${fmtEighths(eighths)} pages · ${minutesToClock(planned)} planned scene time${script ? ` · script ${script.title}, ${script.version_label}, ${script.revision_color} revision` : ''}</div>
      ${line('Location', location ? `${location.name}${location.address ? ` — ${location.address}` : ''}` : 'No primary location linked to this day')}
      ${line('Sun', (day.sunrise_time || day.sunset_time) ? `Sunrise ${fmtTime(day.sunrise_time)} · Sunset ${fmtTime(day.sunset_time)}${day.weather_summary ? ` · ${day.weather_summary}` : ''}` : '')}
      ${line('Hospital', (day.nearest_hospital_name || day.nearest_hospital_address) ? `${day.nearest_hospital_name || 'nearest hospital'}${day.nearest_hospital_address ? `, ${day.nearest_hospital_address}` : ''}` : '')}
      ${line('Parking', day.parking_notes)}
      ${line('Safety', day.safety_notes)}
      <div class="cv-cast">
        ${cast.length
          ? joinHtml(cast.map((c) => pill(`#${c.cast_id_number} ${castLabel(c)}`)))
          : html('<span class="cv-line">No cast on call for this day yet.</span>')}
      </div>
    </div>`;
}

/* ---------------- one scene page ---------------- */
function scenePage(sc, blocks) {
  const run = extractBlocks(sc, blocks);
  return h`
    <section class="sides-scene">
      <div class="sides-scene-head">
        <b>SCENE ${sc.scene_number}</b>
        <span class="muted">${fmtEighths(sc.page_eighths)} pages · ${minutesToClock(sc.estimated_minutes)} planned</span>
      </div>
      <p class="sl">${slugOf(sc)}</p>
      ${sc.synopsis ? h`<p class="blk" data-type="Action"><i>${sc.synopsis}</i></p>` : html('')}
      ${run.length
        ? joinHtml(run.filter((b) => b.type !== 'Scene Heading').map((b) => h`<p class="blk" data-type="${b.type}">${b.content}</p>`))
        : h`<p class="blk" data-type="Action">(No scripted pages for this scene yet — write it on the Script page and it appears here.)</p>`}
    </section>`;
}

/* The run of blocks belonging to a scene: from its Scene Heading up to the next heading.
 * Matched on heading text (scene number first, then location + time of day) so a re-typed
 * slugline still finds its pages; the Nth heading is the last-resort fallback. */
function extractBlocks(sc, blocks) {
  if (!blocks.length) return [];
  const heading = (b) => b.type === 'Scene Heading';
  const number = String(sc.scene_number);
  const wantLoc = norm(sc.location_name);
  const wantTime = norm(sc.day_night);
  const matches = (b) => {
    const t = norm(b.content);
    if (!t) return false;
    if (new RegExp(`^SC?E?N?E?\\s*${number}[.: ]`).test(t)) return true;
    const inner = norm(t.replace(/^(INT-EXT\.|I\/E\.|INT\.|EXT\.)/, '').split(' - ')[0]);
    return !!wantLoc && inner === wantLoc && t.includes(wantTime);
  };
  const heads = blocks.map((b, i) => (heading(b) ? i : -1)).filter((i) => i >= 0);
  let start = heads.find((i) => matches(blocks[i]));
  if (start === undefined && heads.length >= sc.scene_number) start = heads[sc.scene_number - 1];
  if (start === undefined) return [];
  const run = [blocks[start]];
  for (let i = start + 1; i < blocks.length && !heading(blocks[i]); i += 1) {
    if (String(blocks[i].content ?? '').trim()) run.push(blocks[i]);
  }
  return run;
}

/* Who is on call for the day, carrying the Cast ID number so sides match the Stripboard. */
function castFor(dayId, dayScenes, calls, elements, contacts) {
  const sceneIds = new Set(dayScenes.map((sc) => sc.id));
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const picked = new Map();
  const take = (c) => { if (c && int(c.cast_id_number)) picked.set(c.id, c); };

  for (const c of calls) if (int(c.shoot_day_id) === dayId) take(byId.get(c.contact_id));
  for (const el of elements) {
    if (el.category !== 'Cast' || !sceneIds.has(el.scene_id)) continue;
    take(contacts.find((c) => norm(c.character_name) === norm(el.name) || norm(c.name) === norm(el.name)));
  }
  return [...picked.values()].sort((a, b) => int(a.cast_id_number) - int(b.cast_id_number));
}

async function setDay(ctx, id) {
  const link = projectLink(ctx.projectId, 'sides', { day: String(id) });
  if (location.hash === link) await render(document.getElementById('view'), { ...ctx, query: { ...ctx.query, day: String(id) } });
  else location.hash = link;
}

export async function quickAdd(ctx) {
  await render(document.getElementById('view'), ctx);
}
