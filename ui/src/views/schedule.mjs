/* Stripboard schedule: unscheduled scenes sit in the Boneyard on the left, shoot
 * day columns on the right. Strips follow the industry colour code - INT/DAY white,
 * EXT/DAY yellow, INT/NIGHT blue, EXT/NIGHT green - and drag between days. */
import { query, insert, update, remove, restore, transaction } from '../db.mjs';
import {
  h, html, joinHtml, unwrap, pageHead, empty, kpi, optionLabel, openModal, confirmAction, toast, toastUndo,
  field, textInput, selectInput, textareaInput, collect, dragSystem, moveButton, moveTargets,
  int, num, fmtEighths, minutesToClock, fmtDate, fmtTime,
  INT_EXT, DAY_NIGHT,
} from '../ui.mjs';

let s = null;                       /* what the last render put on screen, for quickAdd */
const BANNERS = ['Meal Break', 'Company Move', 'Day Break', 'Note'];

/* INT-EXT strips read as the outside they end on, which is how boards are coloured. */
function keyOf(scene) {
  const ext = String(scene.int_ext ?? '').toUpperCase();
  const night = /NIGHT/.test(String(scene.day_night ?? '').toUpperCase());
  if (ext.startsWith('EXT') || ext.includes('-EXT')) return night ? 'ext-night' : 'ext-day';
  return night ? 'int-night' : 'int-day';
}

const slugOf = (scene) => `${scene.int_ext} - ${scene.day_night} - ${scene.location_name}`;
const zoneOf = (id) => (id ? `day:${id}` : 'boneyard');
const dayLabel = (d) => `Day ${d.day_number} (${fmtDate(d.shoot_date)})`;

export async function render(view, ctx) {
  const pid = ctx.projectId;
  const [project, days, scenes, banners, cast, elements, locations] = await Promise.all([
    lookup('select * from projects where id = ?', [pid]),
    rows('select * from shoot_days where project_id = ? order by day_number, id', [pid]),
    rows('select * from scenes where project_id = ? order by sort_order, scene_number, id', [pid]),
    rows('select * from schedule_banners where project_id = ? order by sort_order, id', [pid]),
    /* Cast ID numbers feed the strip chips, same numbers the call sheet prints. */
    rows('select id, cast_id_number, character_name, name from contacts where project_id = ? order by cast_id_number', [pid]),
    rows('select scene_id, category, name from script_elements where project_id = ?', [pid]),
    rows('select * from locations where project_id = ? order by name', [pid]),
  ]);
  /* Who is in a scene comes from the breakdown; contacts supplies the Cast ID number. */
  const norm = (t) => String(t ?? '').trim().toLowerCase();
  const castFor = (who) => cast.find((c) => c.cast_id_number && norm(c.character_name) && norm(who).startsWith(norm(c.character_name)))
    ?? cast.find((c) => c.cast_id_number && norm(c.name) && norm(who).startsWith(norm(c.name)))
    ?? null;
  const castByScene = new Map();
  for (const el of elements) {
    if (el.category !== 'Cast' || !el.scene_id) continue;
    const person = castFor(el.name);
    const list = castByScene.get(el.scene_id) || [];
    list.push({ cast_id_number: person?.cast_id_number ?? null, character_name: el.name });
    castByScene.set(el.scene_id, list);
  }

  const boards = new Map();
  for (const d of days) boards.set(zoneOf(d.id), { zone: zoneOf(d.id), day: d, items: [] });
  boards.set('boneyard', { zone: 'boneyard', day: null, items: [] });
  for (const sc of scenes) {
    const board = boards.get(zoneOf(sc.shoot_day_id)) ?? boards.get('boneyard');
    board.items.push({ kind: 'scene', id: sc.id, sort: num(sc.sort_order), scene: sc });
  }
  for (const b of banners) {
    const board = boards.get(zoneOf(b.shoot_day_id));
    if (board) board.items.push({ kind: 'banner', id: b.id, sort: num(b.sort_order), banner: b });
  }
  for (const board of boards.values()) board.items.sort((a, b) => a.sort - b.sort || a.id - b.id);

  const scheduled = scenes.filter((sc) => sc.shoot_day_id);
  const bone = scenes.filter((sc) => !sc.shoot_day_id);
  const eighths = scenes.reduce((t, sc) => t + num(sc.page_eighths), 0);
  const minutes = scenes.reduce((t, sc) => t + num(sc.estimated_minutes), 0);
  const boneEighths = bone.reduce((t, sc) => t + num(sc.page_eighths), 0);

  const tools = h`<button class="btn sm ghost no-print" data-addday>+ Shoot Day</button>
    <button class="btn sm ghost no-print" data-addscene>+ Scene</button>`;

  view.innerHTML = unwrap(joinHtml([
    pageHead('Stripboard', tools, ctx.project?.title),
    h`<div class="kpi-row">
        ${kpi('Scenes scheduled', `${scheduled.length} / ${scenes.length}`, bone.length ? `${bone.length} in the boneyard` : 'every scene on a day')}
        ${kpi('Shoot days', String(days.length), days.length ? `Day 1 - Day ${days[days.length - 1].day_number}` : 'add a day to start scheduling')}
        ${kpi('Script pages', fmtEighths(eighths), `${boneEighths} eighths unscheduled`)}
        ${kpi('Estimated shoot time', minutesToClock(minutes), 'scene estimates only')}
      </div>`,
    days.length
      ? h`<div class="strip-layout">
          ${boneyardPanel(boards.get('boneyard'), castByScene)}
          <div class="days-scroller">
            <div class="days-row">
              ${joinHtml(days.map((d) => dayColumn(boards.get(zoneOf(d.id)), castByScene, locations)))}
              <div class="day-col add-day no-print">
                <button class="btn ghost" data-addday>+ New shoot day</button>
              </div>
            </div>
          </div>
        </div>`
      : empty('No shoot days yet', 'Add a day, then drag scenes from the Boneyard onto it - or use a strip\'s Move button.'),
  ]));

  s = { pid, project, days, scenes, banners, cast, locations, boards, castByScene, ctx };
  wire(view, ctx);
}

const rows = async (sql, params) => (await query(sql, params)).rows ?? [];
const lookup = async (sql, params) => (await query(sql, params)).rows?.[0] ?? null;

function boneyardPanel(board, castByScene) {
  return h`<aside class="panel boneyard">
      <div class="panel-head"><h3>Boneyard</h3><span class="muted">${board.items.length} unscheduled</span></div>
      <div class="boneyard-body" data-zone="boneyard">
        ${joinHtml(board.items.map((it) => stripRow(it.scene, castByScene, true)))}
        ${board.items.length ? html('') : h`<p class="muted">Nothing waiting. Drag a strip here, or use its Move button, to unschedule it.</p>`}
      </div>
    </aside>`;
}

function dayColumn(board, castByScene, locations) {
  const d = board.day;
  const dayScenes = board.items.filter((i) => i.kind === 'scene').map((i) => i.scene);
  const eighths = dayScenes.reduce((t, sc) => t + num(sc.page_eighths), 0);
  const mins = dayScenes.reduce((t, sc) => t + num(sc.estimated_minutes), 0);
  const banners = board.items.filter((i) => i.kind === 'banner').length;
  const loc = d.primary_location_id
    ? h`<span class="muted">${locations.find((l) => l.id === d.primary_location_id)?.name ?? 'primary location'}</span>`
    : html('');

  return h`<section class="day-col" data-zone="${board.zone}">
      <header class="day-head">
        <div>
          <span class="d-title">Day ${d.day_number}</span>
          <div class="muted">${fmtDate(d.shoot_date)}</div>
        </div>
        <div class="btn-row no-print">
          <button class="btn sm ghost" data-banner="${d.id}">+ Banner</button>
          <button class="btn sm ghost" data-day="${d.id}">Edit</button>
        </div>
      </header>
      <div class="day-totals">
        <span>${dayScenes.length} scene${dayScenes.length === 1 ? '' : 's'}</span>
        <span>${fmtEighths(eighths)}</span>
        <span>${minutesToClock(mins)} est.</span>
        ${d.general_call_time ? h`<span>call ${fmtTime(d.general_call_time)}</span>` : html('<span>no call time</span>')}
        ${d.first_shot_time ? h`<span>first shot ${fmtTime(d.first_shot_time)}</span>` : html('')}
        ${d.est_wrap_time ? h`<span>wrap ${fmtTime(d.est_wrap_time)}</span>` : html('')}
        ${banners ? h`<span>${banners} banner${banners === 1 ? '' : 's'}</span>` : html('')}
        ${loc}
      </div>
      <div class="strip-list">
        ${joinHtml(board.items.map((it) => (it.kind === 'scene'
          ? stripRow(it.scene, castByScene, false)
          : bannerRow(it.banner))))}
        ${board.items.length ? html('') : h`<p class="muted">Empty day - drag a strip in, or use its Move button.</p>`}
      </div>
    </section>`;
}

function stripRow(scene, castByScene, inBone) {
  const cast = castByScene.get(scene.id) ?? [];
  return h`<article class="strip ${keyOf(scene)}" draggable="true" data-id="${scene.id}">
      <span class="s-num">${scene.scene_number}</span>
      <div>
        <div class="s-slug">${slugOf(scene)}</div>
        <div class="s-syn">${scene.synopsis}</div>
        <div class="s-cast">
          ${joinHtml(cast.map((c) => h`<span>${c.cast_id_number ? `#${c.cast_id_number}` : ''}${c.character_name ? h` ${c.character_name}` : html('')}</span>`))}
        </div>
      </div>
      <div class="s-side">
        <span class="s-eighth">${fmtEighths(scene.page_eighths)}</span>
        <span class="s-time">${minutesToClock(scene.estimated_minutes)}</span>
        <div class="btn-row no-print">
          <button class="btn sm ghost" data-editscene="${scene.id}">Edit</button>
          ${inBone ? html('') : h`<button class="btn sm ghost" data-unscene="${scene.id}">Unschedule</button>`}
          ${moveButton(scene.id, 'Move')}
          <button class="btn sm ghost" data-delscene="${scene.id}">Del</button>
        </div>
      </div>
    </article>`;
}

function bannerRow(b) {
  const kind = b.banner_type === 'Company Move' ? 'move' : b.banner_type === 'Meal Break' ? 'break' : 'note';
  return h`<div class="banner ${kind}" data-banner-row="${b.id}">
      <b>${b.banner_type}</b>
      <span>${b.label}</span>
      <span class="dur">${b.duration_mins ? minutesToClock(b.duration_mins) : ''}</span>
      <span class="btn-row no-print">
        <button class="btn sm ghost" data-editbanner="${b.id}">Edit</button>
        <button class="btn sm ghost" data-delbanner="${b.id}">Del</button>
      </span>
    </div>`;
}

function wire(view, ctx) {
  const reload = () => render(view, ctx);

  view.querySelectorAll('[data-addday]').forEach((b) => b.addEventListener('click', () => dayModal(s, null, reload)));
  view.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => {
    const day = s.days.find((d) => d.id === int(b.dataset.day));
    if (day) dayModal(s, day, reload);
  }));
  view.querySelectorAll('[data-addscene]').forEach((b) => b.addEventListener('click', () =>
    sceneModal(s, null, s.days[0]?.id ?? null, reload)));
  view.querySelectorAll('[data-editscene]').forEach((b) => b.addEventListener('click', () => {
    const scene = s.scenes.find((x) => x.id === int(b.dataset.editscene));
    if (scene) sceneModal(s, scene, scene.shoot_day_id, reload);
  }));
  view.querySelectorAll('[data-unscene]').forEach((b) => b.addEventListener('click', async () => {
    await update('scenes', int(b.dataset.unscene), { shoot_day_id: null });
    toast('Scene moved back to the Boneyard');
    await reload();
  }));
  view.querySelectorAll('[data-delscene]').forEach((b) => b.addEventListener('click', async () => {
    if (!await confirmAction('Delete this scene? Its breakdown elements go with it.')) return;
    await remove('scenes', int(b.dataset.delscene));
    toast('Scene deleted', 'err');
    await reload();
  }));
  view.querySelectorAll('[data-banner]').forEach((b) => b.addEventListener('click', () =>
    bannerModal(s, { shoot_day_id: int(b.dataset.banner) }, reload)));
  view.querySelectorAll('[data-editbanner]').forEach((b) => b.addEventListener('click', () => {
    const id = int(b.dataset.editbanner);
    for (const board of s.boards.values()) {
      const hit = board.items.find((i) => i.kind === 'banner' && i.id === id);
      if (hit) bannerModal(s, hit.banner, reload);
    }
  }));
  view.querySelectorAll('[data-delbanner]').forEach((b) => b.addEventListener('click', async () => {
    const id = int(b.dataset.delbanner);
    const banner = (await query('select * from schedule_banners where id = ?', [id])).rows[0];
    if (!banner) return;
    await remove('schedule_banners', id);
    toastUndo(`Removed ${banner.banner_type}`, async () => {
      await restore('schedule_banners', banner);
      await reload();
    });
    await reload();
  }));

  dragSystem(view, {
    itemSel: '.strip',
    zoneSel: '[data-zone]',
    onDrop: async (dragId, zoneId, beforeEl) => {
      const zone = view.querySelector(`[data-zone="${zoneId}"]`);
      if (!zone) return;
      try {
        await applyDrop(int(dragId), zoneId, zone, beforeEl);
        await reload();
      } catch {
        toast('Could not move the scene', 'err');
      }
    },
  });
  /* Keyboard route: pick a destination from the strip's Move button; it lands at the
   * end of the chosen day or the Boneyard. */
  moveTargets(view, {
    title: 'Move scene to',
    zones: (id) => {
      const scene = s.scenes.find((x) => x.id === int(id));
      const list = s.days.map((d) => ({ zone: `day:${d.id}`, label: `Day ${d.day_number}`, current: scene?.shoot_day_id === d.id }));
      list.push({ zone: 'boneyard', label: 'Boneyard', current: !scene?.shoot_day_id });
      return list;
    },
    onPick: async (id, zoneId) => {
      const zone = view.querySelector(`[data-zone="${zoneId}"]`);
      if (!zone) return;
      try {
        await applyDrop(int(id), zoneId, zone, null);
        await reload();
      } catch {
        toast('Could not move the scene', 'err');
      }
    },
  });
}

/* The drag helper only reports where the strip landed - it never moves the node - so the
 * new column order is built here: the dragged scene is taken out of the column's list and
 * re-inserted in front of the strip it landed on, then the whole column is renumbered. */
async function applyDrop(sceneId, zoneId, zone, beforeEl) {
  const dayId = zoneId === 'boneyard' ? null : int(zoneId.replace('day:', ''));
  const nodes = [...zone.querySelectorAll('.strip, [data-banner-row]')];
  const items = nodes.map((node) => (node.classList.contains('strip')
    ? { kind: 'scene', id: int(node.dataset.id) }
    : { kind: 'banner', id: int(node.dataset.bannerRow) }));

  let at = items.length;                       /* dropped past the last row */
  if (beforeEl) {
    const target = nodes.indexOf(beforeEl);
    if (target >= 0) at = target;
  }
  const from = items.findIndex((it) => it.kind === 'scene' && it.id === sceneId);
  if (from >= 0) {
    if (at > from) at -= 1;                    /* removing the strip shifts later rows up */
    items.splice(from, 1);
  }
  items.splice(at, 0, { kind: 'scene', id: sceneId });

  const stmts = items.map((it, index) => {
    const sort = (index + 1) * 10;
    return it.kind === 'scene'
      ? { sql: 'update scenes set sort_order = ?, shoot_day_id = ? where id = ?', params: [sort, dayId, it.id] }
      : { sql: 'update schedule_banners set sort_order = ? where id = ?', params: [sort, it.id] };
  });
  await transaction(stmts);

  const day = dayId ? s.days.find((d) => d.id === dayId) : null;
  toast(day ? `Scene moved to Day ${day.day_number}` : 'Scene moved to the Boneyard');
}

function dayModal(state, day, reload) {
  const used = new Set(state.days.map((d) => d.day_number));
  let next = 1;
  while (used.has(next)) next += 1;
  const today = new Date().toISOString().slice(0, 10);

  const m = openModal({
    title: day ? `Day ${day.day_number}` : 'New shoot day',
    wide: true,
    bodyHTML: h`<div class="field-row">
        ${field('Day number', textInput('day_number', day?.day_number ?? next, 'type="number" min="1"'))}
        ${field('Shoot date', textInput('shoot_date', day?.shoot_date ?? today, 'type="date"'))}
        ${field('General call', textInput('general_call_time', day?.general_call_time ?? '07:00', 'type="time"'))}
        ${field('First shot', textInput('first_shot_time', day?.first_shot_time ?? '09:30', 'type="time"'))}
        ${field('Estimated wrap', textInput('est_wrap_time', day?.est_wrap_time ?? '19:00', 'type="time"'))}
      </div>
      <div class="field-row">
        ${field('Primary location', selectInput('primary_location_id', state.locations.map(optionLabel('id', 'name')), String(day?.primary_location_id ?? ''), '', { blank: 'Not set' }))}
        ${field('Sunrise', textInput('sunrise_time', day?.sunrise_time ?? '', 'type="time"'))}
        ${field('Sunset', textInput('sunset_time', day?.sunset_time ?? '', 'type="time"'))}
        ${field('Weather', textInput('weather_summary', day?.weather_summary ?? ''))}
      </div>
      <div class="field-row">
        ${field('Nearest hospital', textInput('nearest_hospital_name', day?.nearest_hospital_name ?? ''))}
        ${field('Hospital address', textInput('nearest_hospital_address', day?.nearest_hospital_address ?? ''))}
      </div>
      ${field('Parking notes', textareaInput('parking_notes', day?.parking_notes ?? '', 2), 'Printed on the call sheet.')}
      ${field('Safety notes', textareaInput('safety_notes', day?.safety_notes ?? '', 2))}`,
    footHTML: h`${day ? h`<button class="btn danger" data-drop>Delete day</button>` : html('')}
      <button class="btn ghost" data-cancel>Cancel</button>
      <button class="btn primary" data-save>${day ? 'Save day' : 'Add day'}</button>`,
  });

  m.root.querySelector('[data-save]').addEventListener('click', async () => {
    const f = collect(m.root);
    const vals = {
      day_number: int(f.day_number) || 1,
      shoot_date: f.shoot_date || '',
      general_call_time: f.general_call_time || '',
      first_shot_time: f.first_shot_time || '',
      est_wrap_time: f.est_wrap_time || '',
      primary_location_id: int(f.primary_location_id) || null,
      sunrise_time: f.sunrise_time || '',
      sunset_time: f.sunset_time || '',
      weather_summary: f.weather_summary || '',
      nearest_hospital_name: f.nearest_hospital_name || '',
      nearest_hospital_address: f.nearest_hospital_address || '',
      parking_notes: f.parking_notes || '',
      safety_notes: f.safety_notes || '',
    };
    try {
      if (day) await update('shoot_days', day.id, vals);
      else await insert('shoot_days', { project_id: state.pid, ...vals });
      m.close();
      toast(day ? 'Shoot day updated' : 'Shoot day added');
      await reload();
    } catch { toast('Could not save the shoot day', 'err'); }
  });
  m.root.querySelector('[data-cancel]')?.addEventListener('click', m.close);
  m.root.querySelector('[data-drop]')?.addEventListener('click', async () => {
    if (!await confirmAction('Delete this shoot day? Its scenes move back to the Boneyard.')) return;
    await remove('shoot_days', day.id);
    m.close();
    toast('Shoot day deleted - scenes returned to the Boneyard', 'err');
    await reload();
  });
}

function sceneModal(state, scene, dayId, reload) {
  const numbers = state.scenes.map((x) => int(x.scene_number));
  let next = 1;
  while (numbers.includes(next)) next += 1;
  const dayChoices = state.days.map((d) => ({ value: String(d.id), label: dayLabel(d) }));

  const m = openModal({
    title: scene ? `Scene ${scene.scene_number}` : 'New scene',
    bodyHTML: h`<div class="field-row">
        ${field('Scene number', textInput('scene_number', scene?.scene_number ?? next, 'type="number" min="1"'))}
        ${field('INT / EXT', selectInput('int_ext', INT_EXT, scene?.int_ext ?? 'INT'))}
        ${field('Time of day', selectInput('day_night', DAY_NIGHT, scene?.day_night ?? 'DAY'))}
        ${field('Location name', textInput('location_name', scene?.location_name ?? ''))}
      </div>
      ${field('Synopsis', textareaInput('synopsis', scene?.synopsis ?? '', 3))}
      <div class="field-row">
        ${field('Page eighths', textInput('page_eighths', scene?.page_eighths ?? 8, 'type="number" min="0" max="99"'), '8 eighths = one page. The screenplay editor works this out for written scenes.')}
        ${field('Estimated minutes', textInput('estimated_minutes', scene?.estimated_minutes ?? 15, 'type="number" min="0"'))}
        ${field('Shoot day', selectInput('shoot_day', dayChoices, dayId ? String(dayId) : '', '', { blank: 'Boneyard (unscheduled)' }))}
      </div>`,
    footHTML: h`${scene ? h`<button class="btn danger" data-drop>Delete scene</button>` : html('')}
      <button class="btn ghost" data-cancel>Cancel</button>
      <button class="btn primary" data-save>${scene ? 'Save scene' : 'Add scene'}</button>`,
  });

  m.root.querySelector('[data-save]').addEventListener('click', async () => {
    const f = collect(m.root);
    const vals = {
      scene_number: int(f.scene_number) || next,
      int_ext: f.int_ext || 'INT',
      day_night: f.day_night || 'DAY',
      location_name: f.location_name || 'Unnamed location',
      synopsis: f.synopsis || '',
      page_eighths: int(f.page_eighths),
      estimated_minutes: int(f.estimated_minutes),
      shoot_day_id: int(f.shoot_day) || null,
    };
    try {
      if (scene) {
        await update('scenes', scene.id, vals);
      } else {
        const top = await query('select coalesce(max(sort_order), 0) as n from scenes where project_id = ?', [state.pid]);
        await insert('scenes', { project_id: state.pid, ...vals, sort_order: (int(top.rows?.[0]?.n) || 0) + 10 });
      }
      m.close();
      toast(scene ? 'Scene updated' : `Scene ${vals.scene_number} added`);
      await reload();
    } catch { toast('Could not save the scene', 'err'); }
  });
  m.root.querySelector('[data-cancel]')?.addEventListener('click', m.close);
  m.root.querySelector('[data-drop]')?.addEventListener('click', async () => {
    if (!await confirmAction('Delete this scene? Its breakdown elements go with it; its shots stay in the shot list.')) return;
    await remove('scenes', scene.id);
    m.close();
    toast('Scene deleted', 'err');
    await reload();
  });
}

function bannerModal(state, banner, reload) {
  const isNew = !banner.id;
  const dayChoices = state.days.map((d) => ({ value: String(d.id), label: dayLabel(d) }));
  const m = openModal({
    title: isNew ? 'New banner' : `Edit ${banner.banner_type}`,
    bodyHTML: h`<div class="field-row">
        ${field('Type', selectInput('banner_type', BANNERS, banner.banner_type ?? 'Meal Break'))}
        ${field('Shoot day', selectInput('shoot_day', dayChoices, String(banner.shoot_day_id ?? '')))}
        ${field('Duration (minutes)', textInput('duration_mins', banner.duration_mins ?? 30, 'type="number" min="0"'))}
      </div>
      ${field('Label', textInput('label', banner.label ?? ''), 'For example "Lunch - 30 min off set" or "Move to Rooftop".')}`,
    footHTML: h`${isNew ? html('') : h`<button class="btn danger" data-drop>Delete</button>`}
      <button class="btn ghost" data-cancel>Cancel</button>
      <button class="btn primary" data-save>${isNew ? 'Add banner' : 'Save banner'}</button>`,
  });

  m.root.querySelector('[data-save]').addEventListener('click', async () => {
    const f = collect(m.root);
    const vals = {
      banner_type: f.banner_type || 'Note',
      shoot_day_id: int(f.shoot_day),
      label: f.label || f.banner_type,
      duration_mins: int(f.duration_mins),
    };
    if (!vals.shoot_day_id) { toast('Pick the shoot day the banner belongs to', 'err'); return; }
    try {
      if (isNew) {
        const top = await query('select coalesce(max(sort_order), 0) as n from schedule_banners where shoot_day_id = ?', [vals.shoot_day_id]);
        await insert('schedule_banners', { project_id: state.pid, ...vals, sort_order: (int(top.rows?.[0]?.n) || 0) + 5 });
      } else {
        await update('schedule_banners', banner.id, vals);
      }
      m.close();
      toast(isNew ? 'Banner added to the day' : 'Banner updated');
      await reload();
    } catch { toast('Could not save the banner', 'err'); }
  });
  m.root.querySelector('[data-cancel]')?.addEventListener('click', m.close);
  m.root.querySelector('[data-drop]')?.addEventListener('click', async () => {
    const full = (await query('select * from schedule_banners where id = ?', [banner.id])).rows[0];
    await remove('schedule_banners', banner.id);
    m.close();
    toastUndo(`Removed ${full?.banner_type ?? 'Banner'}`, async () => {
      await restore('schedule_banners', full);
      await reload();
    });
    await reload();
  });
}

export async function quickAdd(ctx, action) {
  const view = document.getElementById('view');
  await render(view, ctx);
  const reload = () => render(view, ctx);
  if (action === 'scene') sceneModal(s, null, s.days[0]?.id ?? null, reload);
  else if (action === 'banner') {
    if (!s.days.length) { toast('Add a shoot day first', 'err'); return; }
    bannerModal(s, { shoot_day_id: s.days[0].id }, reload);
  } else dayModal(s, null, reload);
}
