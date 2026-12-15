/* On-Set Continuity & Shot Progress Log.
 *
 * Pick a shoot day, then work the live list of shots that belong to that day's
 * scheduled scenes: tick a shot Completed, log Takes (Take #, Camera Roll / Card,
 * Audio File, Circle-Print Take, continuity notes) and watch the % Scenes Shot and
 * % Pages Completed bars move.
 *
 * app.mjs calls render(view, ctx); ctx = { projectId, project, query, view, reload }.
 * Only single-table selects are used so the static-preview fallback can serve them.
 */
import { query, insert, update, remove, restore, saveText } from '../db.mjs';
import { projectLink } from '../store.mjs';
import {
  h, html, joinHtml, unwrap, pageHead, empty, badge, pill, bar, kpi,
  openModal, toast, toastUndo,
  field, textInput, textareaInput, collect,
  fmtDate, fmtTime, fmtEighths, minutesToClock, num, int, csv,
} from '../ui.mjs';

const rows = async (sql, params = []) => (await query(sql, params)).rows;
const lookup = async (sql, params = []) => (await query(sql, params)).rows[0] || null;

let state = null;

export async function render(view, ctx) {
  const pid = ctx.projectId;
  const [project, days, scenes, shots, allTakes] = await Promise.all([
    lookup('select * from projects where id = ?', [pid]),
    rows('select * from shoot_days where project_id = ? order by day_number, id', [pid]),
    rows('select * from scenes where project_id = ? order by sort_order, scene_number, id', [pid]),
    rows('select * from shots where project_id = ? order by sort_order, id', [pid]),
    rows('select * from takes where project_id = ? order by shot_id, take_number', [pid]),
  ]);
  if (!project) return;

  const requested = int(ctx.query.day);
  const day = days.find((d) => d.id === requested) || days[0] || null;
  const dayScenes = day ? scenes.filter((sc) => sc.shoot_day_id === day.id) : [];
  const sceneIds = new Set(dayScenes.map((sc) => sc.id));
  const dayShots = dayShotsFor(dayScenes, shots);

  const byShot = new Map();
  for (const t of allTakes) {
    const list = byShot.get(t.shot_id) || [];
    list.push(t);
    byShot.set(t.shot_id, list);
  }

  const shotOf = new Map();
  for (const s of shots) shotOf.set(s.id, s);
  const sceneStat = dayScenes.map((sc) => {
    const list = shots.filter((s) => s.scene_id === sc.id);
    const done = list.filter((s) => s.completed).length;
    return {
      scene: sc,
      shots: list.length,
      done,
      eighths: int(sc.page_eighths),
      complete: list.length > 0 && done === list.length,
      takes: list.reduce((a, s) => a + (byShot.get(s.id)?.length ?? 0), 0),
    };
  });

  const shotCount = dayShots.length;
  const shotDone = dayShots.filter((s) => s.completed).length;
  const takesTotal = dayShots.reduce((a, s) => a + (byShot.get(s.id)?.length ?? 0), 0);
  const circled = dayShots.reduce((a, s) => a + (byShot.get(s.id) || []).filter((t) => t.circled).length, 0);
  const minsPlanned = dayShots.reduce((a, s) => a + num(s.estimated_mins), 0);
  const minsDone = dayShots.filter((s) => s.completed).reduce((a, s) => a + num(s.estimated_mins), 0);
  const pagesTotal = dayScenes.reduce((a, sc) => a + int(sc.page_eighths), 0);
  const pagesShot = sceneStat.filter((st) => st.complete).reduce((a, st) => a + st.eighths, 0);
  const scenesDone = sceneStat.filter((st) => st.complete).length;
  const openSceneCount = sceneStat.filter((st) => st.done > 0 && !st.complete).length;

  state = { pid, project, view, ctx, days, day, dayScenes, dayShots, byShot, shotOf, sceneStat };

  if (!day) {
    view.innerHTML = unwrap(joinHtml([
      pageHead('Continuity', html(''), project.title),
      empty('No shoot days yet', 'Schedule scenes on the Stripboard, then log coverage here.'),
    ]));
    return;
  }

  const tools = h`<div class="filter-row">
      <select data-day aria-label="Shoot day">${joinHtml(days.map((d) => h`<option value="${d.id}" ${d.id === day.id ? 'selected' : ''}>Day ${d.day_number} - ${fmtDate(d.shoot_date)}</option>`))}</select>
      <button class="btn ghost" data-logopen>+ Log a take</button>
      <span class="toolbar-sep"></span>
      <button class="btn ghost" data-csv>Export Continuity Log</button>
    </div>`;

  const kpis = h`<div class="kpi-row">
      ${kpi('Shots Completed', `${shotDone}/${shotCount}`, shotCount ? `${Math.round((shotDone / shotCount) * 100)}% of ${shotCount} scheduled shots` : 'No coverage on this day', 'emerald')}
      ${kpi('Scenes Shot', `${scenesDone}/${dayScenes.length}`, `${openSceneCount} scene${openSceneCount === 1 ? '' : 's'} still open`, 'amber')}
      ${kpi('Pages Completed', fmtEighths(pagesShot), `of ${fmtEighths(pagesTotal)} scheduled`, 'blue')}
      ${kpi('Takes Logged', String(takesTotal), `${circled} circle${circled === 1 ? '' : 's'} / print take${circled === 1 ? '' : 's'}`, 'violet')}
      ${kpi('Setup Time', `${minutesToClock(minsDone)} / ${minutesToClock(minsPlanned)}`, 'logged against planned', '')}
    </div>`;

  view.innerHTML = unwrap(joinHtml([
    pageHead('Continuity', tools, `${project.title} · Day ${day.day_number} · ${fmtDate(day.shoot_date)}`),
    kpis,
    h`<div class="call-wrap">
      <aside class="call-side panel panel-pad no-print">
        <h4>Shoot days</h4>
        ${joinHtml(days.map((d) => {
          const sc = scenes.filter((x) => x.shoot_day_id === d.id);
          const sh = shots.filter((x) => sc.some((c) => c.id === x.scene_id));
          const dn = sh.filter((x) => x.completed).length;
          return h`
            <div class="day-pick ${d.id === day.id ? 'on' : ''}" data-pick="${d.id}" role="button" tabindex="0">
              <b>Day ${d.day_number}</b>
              <em>${fmtDate(d.shoot_date)} · ${sc.length} scene${sc.length === 1 ? '' : 's'} · ${sh.length} shot${sh.length === 1 ? '' : 's'}</em>
              <em>${dn} complete · call ${fmtTime(d.general_call_time)} · wrap ${fmtTime(d.est_wrap_time)}</em>
            </div>`;
        }))}
        <h4>Scene progress</h4>
        ${joinHtml(sceneStat.map((st) => h`<div class="metric">
            <div class="m-top"><span>Sc ${st.scene.scene_number} · ${fmtEighths(st.eighths)}</span><span class="m-val">${st.done}/${st.shots}</span></div>
            ${bar(st.shots ? st.done / st.shots : 0, st.complete ? 'emerald' : '')}
          </div>`))}
        <h4>Day readiness</h4>
        <div class="call-checks">
          ${checkRow(dayScenes.length > 0, `${dayScenes.length} scene${dayScenes.length === 1 ? '' : 's'} scheduled`)}
          ${checkRow(shotCount > 0, `${shotCount} shot${shotCount === 1 ? '' : 's'} on the shot list`)}
          ${checkRow(openSceneCount === 0 && shotCount > 0, 'Every scheduled scene has full coverage')}
          ${checkRow(circled > 0, `${circled} circle${circled === 1 ? '' : 's'} marked for the edit`)}
        </div>
      </aside>

      <div>
        <div class="panel panel-pad no-print">
          <div class="panel-head">
            <b>Live shoot tracker</b>
            <span class="muted">Call ${fmtTime(day.general_call_time)} · first shot ${fmtTime(day.first_shot_time)} · wrap ${fmtTime(day.est_wrap_time)}</span>
          </div>
          <div class="metric">
            <div class="m-top"><span>% Scenes Shot</span><span class="m-val">${Math.round((scenesDone / Math.max(1, dayScenes.length)) * 100)}%</span></div>
            ${bar(scenesDone / Math.max(1, dayScenes.length), 'emerald')}
          </div>
          <div class="metric">
            <div class="m-top"><span>% Pages Completed</span><span class="m-val">${Math.round((pagesShot / Math.max(1, pagesTotal)) * 100)}%</span></div>
            ${bar(pagesShot / Math.max(1, pagesTotal), 'blue')}
          </div>
        </div>

        <div class="panel-title"><b>Scene by scene</b>${pill(`${dayScenes.length} scene${dayScenes.length === 1 ? '' : 's'}`)}</div>
        <div class="scene-progress">
          ${joinHtml(sceneStat.map((st) => h`<div class="panel panel-pad">
              <div class="panel-head"><b>Sc ${st.scene.scene_number}</b>${badge(st.complete ? 'Complete' : st.done ? 'In progress' : 'Not started', st.complete ? 'emerald' : st.done ? 'amber' : 'grey')}</div>
              <div class="muted">${st.scene.synopsis || 'No synopsis'}</div>
              ${bar(st.shots ? st.done / st.shots : 0, st.complete ? 'emerald' : 'amber')}
              <div class="row-between">
                <span class="muted">${st.done}/${st.shots} shots · ${st.takes} take${st.takes === 1 ? '' : 's'}</span>
                <span class="muted">${fmtEighths(st.eighths)} · ${minutesToClock(st.scene.estimated_minutes)}</span>
              </div>
            </div>`))}
        </div>

        ${shotCount
          ? h`<div class="cont-shots">${joinHtml(dayShots.map((s) => shotCard(s, sceneOf(dayScenes, s), byShot.get(s.id) || [])))}</div>`
          : empty('No shots on this day', 'Add coverage on the Shot List and it lands here automatically.')}
      </div>
    </div>`,
  ]));

  wire(view, ctx);
}

/* A tiny guard: render() is also reachable through ctx.reload() with a stale scene
 * list, so the shot filter never trusts an undefined argument. */
function dayShotsFor(dayScenes, shots) {
  const ids = new Set((dayScenes || []).map((sc) => sc.id));
  return (shots || []).filter((s) => ids.has(s.scene_id));
}

function sceneOf(dayScenes, shot) {
  return dayScenes.find((sc) => sc.id === shot.scene_id) || null;
}

function checkRow(ok, label) {
  return h`<div class="ck ${ok ? 'ok' : 'warn'}"><i class="mark"></i>${label}</div>`;
}

function shotCard(shot, scene, takes) {
  const pills = [shot.shot_size, shot.angle, shot.movement, shot.lens, shot.frame_rate, shot.aspect_ratio]
    .filter((v) => v && String(v).trim());
  return h`<article class="cont-shot">
    <header>
      <input type="checkbox" data-done="${shot.id}" ${shot.completed ? html(' checked') : html('')} aria-label="Mark shot ${shot.shot_number} completed">
      <b class="mono">${shot.shot_number}</b>
      ${scene ? badge(`Sc ${scene.scene_number}`, 'blue') : html('')}
      ${shot.completed ? badge('Completed', 'emerald') : badge('Open', 'amber')}
      <span class="pills">${joinHtml(pills.map((p) => pill(p)))}</span>
      <span class="grow muted">${shot.description || 'No description'}</span>
      <span class="muted nowrap">${minutesToClock(shot.estimated_mins)}</span>
      <button class="btn sm ghost" data-take="${shot.id}">+ Take</button>
    </header>
    <div class="takes">
      <div class="take-row take-head">
        <span class="tk-num">#</span>
        <span>Camera roll / card</span>
        <span>Audio file</span>
        <span>Circle / print</span>
        <span>Continuity notes</span>
        <span></span>
      </div>
      ${takes.length
        ? joinHtml(takes.map((t) => takeRow(t)))
        : h`<div class="muted">No takes logged yet.</div>`}
    </div>
  </article>`;
}

function takeRow(t) {
  return h`<div class="take-row ${t.circled ? 'circled' : ''}">
      <span class="tk-num">${int(t.take_number) || 1}</span>
      <span>${t.camera_roll || '—'}</span>
      <span>${t.audio_file || '—'}</span>
      <button class="btn sm ghost" data-circ="${t.id}" aria-pressed="${t.circled ? 'true' : 'false'}">${t.circled ? 'Print take' : 'Circle it'}</button>
      <span>${t.notes || '—'}</span>
      <button class="btn sm danger" data-take-kill="${t.id}" aria-label="Delete take">✕</button>
    </div>`;
}

function wire(view, ctx) {
  const q = (sel) => view.querySelector(sel);
  const qa = (sel) => Array.from(view.querySelectorAll(sel));

  q('[data-day]')?.addEventListener('change', async (e) => {
    await setQuery(ctx, { day: e.target.value });
  });
  for (const el of qa('[data-pick]')) {
    const pick = () => setQuery(ctx, { day: el.dataset.pick });
    el.addEventListener('click', pick);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
    });
  }
  q('[data-csv]')?.addEventListener('click', () => exportCsv(state));
  q('[data-logopen]')?.addEventListener('click', () => {
    const open = state?.dayShots.find((s) => !s.completed) || state?.dayShots[0];
    if (!open) { toast('No shots to log against on this day', 'err'); return; }
    takeModal(state, open, null);
  });

  for (const cb of qa('[data-done]')) {
    cb.addEventListener('change', async () => {
      const id = int(cb.dataset.done);
      const shot = state.dayShots.find((s) => s.id === id);
      if (!shot) return;
      await update('shots', id, { completed: cb.checked });
      toast(cb.checked ? `Shot ${shot.shot_number} marked completed` : `Shot ${shot.shot_number} re-opened`);
      await again();
    });
  }
  for (const btn of qa('[data-take]')) {
    btn.addEventListener('click', () => {
      const shot = state.dayShots.find((s) => s.id === int(btn.dataset.take));
      if (shot) takeModal(state, shot, null);
    });
  }
  for (const btn of qa('[data-circ]')) {
    btn.addEventListener('click', async () => {
      const t = findTake(int(btn.dataset.circ));
      if (!t) return;
      await update('takes', t.id, { circled: !t.circled });
      toast(t.circled ? 'Circle take cleared' : 'Marked as the circle / print take');
      await again();
    });
  }
  for (const btn of qa('[data-take-kill]')) {
    btn.addEventListener('click', async () => {
      const t = findTake(int(btn.dataset.takeKill));
      if (!t) return;
      const shot = state.shotOf.get(t.shot_id);
      const label = `take ${int(t.take_number) || 1} of ${shot?.shot_number ?? 'this shot'}`;
      await remove('takes', t.id);
      toastUndo(`Deleted ${label}`, async () => {
        await restore('takes', t);
        await again();
      });
      await again();
    });
  }
}

function findTake(id) {
  for (const list of state.byShot.values()) {
    const hit = list.find((t) => t.id === id);
    if (hit) return hit;
  }
  return null;
}

function takeModal(s, shot, existing) {
  const takes = s.byShot.get(shot.id) || [];
  const next = existing ? int(existing.take_number) || 1 : takes.reduce((a, t) => Math.max(a, int(t.take_number) || 1), 0) + 1;
  const modal = openModal({
    title: `Take · Shot ${shot.shot_number}${existing ? ' (edit)' : ''}`,
    bodyHTML: h`<div data-form>
      ${field('Take #', textInput('take_number', next, 'type="number" min="1" step="1" required'))}
      ${field('Camera roll / card', textInput('camera_roll', existing?.camera_roll ?? '', 'placeholder="A012_C008"'))}
      ${field('Audio file', textInput('audio_file', existing?.audio_file ?? '', 'placeholder="NEON_D1_A016.wav"'))}
      ${field('Circle / print take', h`<label class="ck"><input type="checkbox" name="circled"${existing?.circled ? html(' checked') : html('')}><span>Mark this as the circle (print) take</span></label>`)}
      ${field('Continuity notes', textareaInput('notes', existing?.notes ?? '', 3, 'placeholder="Wardrobe, props, eyeline, continuity of the move…"'))}
    </div>`,
    footHTML: h`<button class="btn ghost" data-close>Cancel</button><button class="btn primary" data-save>${existing ? 'Save take' : 'Log take'}</button>`,
  });

  modal.root.querySelector('[data-save]')?.addEventListener('click', async () => {
    const form = modal.root.querySelector('[data-form]');
    const data = collect(form);
    const row = {
      take_number: Math.max(1, int(data.take_number)),
      camera_roll: String(data.camera_roll ?? '').trim(),
      audio_file: String(data.audio_file ?? '').trim(),
      circled: form.querySelector('[name="circled"]')?.checked ?? false,
      notes: String(data.notes ?? '').trim(),
    };
    try {
      if (existing) {
        await update('takes', existing.id, row);
      } else {
        await insert('takes', { project_id: s.pid, shot_id: shot.id, ...row });
      }
      modal.close();
      toast(existing ? 'Take updated' : `Take ${row.take_number} logged on shot ${shot.shot_number}`);
      await again();
    } catch {
      toast(`Could not save take ${row.take_number} on shot ${shot.shot_number}`, 'err');
    }
  });
}

async function exportCsv(s) {
  if (!s?.dayShots.length) { toast('Nothing to export for this day', 'err'); return; }
  const head = ['Day', 'Scene', 'Shot', 'Completed', 'Take', 'Camera roll', 'Audio file', 'Circle take', 'Continuity notes'];
  const body = [];
  for (const shot of s.dayShots) {
    const scene = s.dayScenes.find((sc) => sc.id === shot.scene_id);
    const takes = s.byShot.get(shot.id) || [];
    if (!takes.length) {
      body.push([s.day.day_number, scene?.scene_number ?? '', shot.shot_number, shot.completed ? 'yes' : 'no', '', '', '', '', '']);
      continue;
    }
    for (const t of takes) {
      body.push([
        s.day.day_number,
        scene?.scene_number ?? '',
        shot.shot_number,
        shot.completed ? 'yes' : 'no',
        int(t.take_number) || 1,
        t.camera_roll || '',
        t.audio_file || '',
        t.circled ? 'yes' : 'no',
        t.notes || '',
      ]);
    }
  }
  const name = `continuity-day-${s.day.day_number}.csv`;
  const res = await saveText(name, csv([head, ...body]));
  toast(res?.ok === false ? 'Export was blocked' : `Exported ${name}`);
}

async function setQuery(ctx, patch) {
  const params = new URLSearchParams(ctx.query);
  for (const [k, v] of Object.entries(patch)) {
    if (v) params.set(k, String(v));
    else params.delete(k);
  }
  const clean = Object.fromEntries(params);
  const link = projectLink(ctx.projectId, 'continuity', clean);
  if (location.hash === link) {
    await render(document.getElementById('view'), { ...ctx, query: clean });
  } else {
    location.hash = link;
  }
}

async function again() {
  const view = document.getElementById('view');
  if (view && state) await render(view, state.ctx);
}

/* app.mjs calls this before the hash has settled, so render first. */
export async function quickAdd(ctx) {
  const view = document.getElementById('view');
  await render(view, ctx);
}
