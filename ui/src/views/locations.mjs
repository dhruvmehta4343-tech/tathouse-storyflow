/* Location Scouting Hub.
 * Cards carry the scouting record (permit, power, parking, ambient sound), a
 * multi-photo gallery fed by the upload hook, a maps launcher, and the
 * "Link to Shoot Day" selector that hands the address to the Call Sheet. */

import { query, insert, update, remove, restore, upload, copyText } from '../db.mjs';
import { projectLink } from '../store.mjs';
import {
  h, html, joinHtml, unwrap, pageHead, empty, badge, kpi,
  options, openModal, toast, toastUndo,
  field, textInput, selectInput, textareaInput, collect, int,
} from '../ui.mjs';

const PERMITS = ['Approved', 'Pending', 'Not Required'];
const BADGE = { Approved: 'emerald', Pending: 'amber', 'Not Required': 'grey' };

const rows = async (sql, params = []) => (await query(sql, params)).rows;
const asList = (v) => {
  if (Array.isArray(v)) return v;
  try { const p = JSON.parse(String(v ?? '[]')); return Array.isArray(p) ? p : []; } catch { return []; }
};

let state = null;   /* this render's data, read back by quickAdd */

export async function render(view, ctx) {
  const pid = ctx.projectId;
  const [project, locations, days] = await Promise.all([
    rows('select * from projects where id = ?', [pid]),
    rows('select * from locations where project_id = ? order by name', [pid]),
    rows('select id, day_number, shoot_date, primary_location_id from shoot_days where project_id = ? order by day_number, id', [pid]),
  ]).then((r) => [r[0][0] || null, r[1], r[2]]);
  if (!project) return;

  const cover = ctx.query.permit || '';
  const shown = cover ? locations.filter((l) => l.permit_status === cover) : locations;
  const approved = locations.filter((l) => l.permit_status === 'Approved').length;
  const pending = locations.filter((l) => l.permit_status === 'Pending').length;
  const linked = days.filter((d) => d.primary_location_id).length;

  const tools = h`<div class="filter-row no-print">
      <select data-permit aria-label="Permit status">${options(PERMITS, cover, { blank: 'All permits' })}</select>
      <button class="btn sm ghost" data-boards>Shot-list coverage</button>
      <span class="toolbar-sep"></span>
      <button class="btn sm primary" data-add>＋ Location</button>
    </div>`;

  view.innerHTML = unwrap(joinHtml([
    pageHead('Locations', tools, project.title),
    h`<div class="kpi-row">
        ${kpi('Locations scoped', locations.length, `${approved} approved · ${pending} pending`)}
        ${kpi('Permits approved', approved, approved === locations.length && locations.length ? 'Nothing blocking the shoot' : 'Follow up with each venue', 'emerald')}
        ${kpi('Shoot days linked', `${linked}/${days.length}`, 'Linked days carry the address onto the Call Sheet', linked === days.length ? 'emerald' : 'amber')}
      </div>`,
    shown.length
      ? h`<div class="loc-grid">${joinHtml(shown.map((l) => card(l, days)))}</div>`
      : empty('No locations match', 'Add a venue, or clear the permit filter.'),
  ]));

  const reload = () => render(view, ctx);
  state = { pid, project, locations, days, view, ctx };

  const pick = view.querySelector('[data-permit]');
  pick?.addEventListener('change', () => setQuery(ctx, { permit: pick.value }));
  view.querySelector('[data-add]')?.addEventListener('click', () => locationModal(state, null));
  view.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    locationModal(state, state.locations.find((l) => l.id === int(b.dataset.edit)));
  }));
  view.querySelectorAll('[data-gallery]').forEach((b) => b.addEventListener('click', () => {
    galleryModal(state, int(b.dataset.gallery), reload);
  }));
  view.querySelectorAll('[data-photo-add]').forEach((b) => b.addEventListener('click', () => {
    view.querySelector(`[data-photo-file="${b.dataset.photoAdd}"]`)?.click();
  }));
  view.querySelectorAll('[data-photo-file]').forEach((input) => input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const id = int(input.dataset.photoFile);
    await addPhoto(state, id, file, reload);
  }));
  view.querySelectorAll('[data-kill]').forEach((b) => b.addEventListener('click', async () => {
    const loc = state.locations.find((l) => l.id === int(b.dataset.kill));
    if (!loc) return;
    await remove('locations', loc.id);
    toastUndo(`Removed ${loc.name}`, async () => {
      await restore('locations', loc);
      await reload();
    });
    await reload();
  }));
  view.querySelectorAll('[data-link]').forEach((sel) => sel.addEventListener('change', async () => {
    const dayId = int(sel.value);
    const locId = int(sel.dataset.link);
    if (!dayId) return;
    const day = state.days.find((d) => d.id === dayId);
    try {
      await update('shoot_days', dayId, { primary_location_id: locId });
      toast(`Day ${day?.day_number ?? ''} now calls at ${state.locations.find((l) => l.id === locId)?.name ?? 'this location'}`);
      await reload();
    } catch { toast('Could not link this location to the day', 'err'); }
  }));
  view.querySelector('[data-boards]')?.addEventListener('click', () => coverageModal(state));
  view.querySelectorAll('[data-copy-addr]').forEach((b) => b.addEventListener('click', async () => {
    const loc = state.locations.find((l) => l.id === int(b.dataset.copyAddr));
    if (!loc) return;
    const text = [loc.name, loc.address, loc.contact_person, loc.contact_phone].filter(Boolean).join('\n');
    await copyBlock(text, 'Location block copied');
  }));
}

function card(l, days) {
  const photos = asList(l.photos_json);
  const cells = photos.slice(0, 4).map((p) => h`<div class="ph"><img src="${p.url ?? p}" alt="${p.caption ?? l.name}"></div>`);
  while (cells.length < 2) cells.push(h`<div class="ph stub">No photo</div>`);
  const mine = days.filter((d) => d.primary_location_id === l.id);
  const maps = l.maps_link
    ? h`<a class="btn sm ghost" href="${l.maps_link}" target="_blank" rel="noopener noreferrer">Open map</a>`
    : html('');
  const linkOptions = days.map((d) => ({ value: String(d.id), label: `Day ${d.day_number} — ${d.shoot_date ?? ''}`.trim() }));

  return h`<article class="loc-card" data-id="${l.id}">
      <div class="loc-photos">
        ${joinHtml(cells)}
        <button class="add-photo" data-photo-add="${l.id}" type="button">＋ Photo</button>
        <input class="hidden" type="file" accept="image/*" data-photo-file="${l.id}">
      </div>
      <div class="loc-body">
        <div class="panel-title">
          <b>${l.name}</b>
          ${badge(l.permit_status, BADGE[l.permit_status] ?? '')}
        </div>
        <div class="muted">${l.address || 'Address to be confirmed'}</div>
        <div class="loc-specs">
          ${spec('Power', l.power_availability)}
          ${spec('Parking', l.parking_info)}
          ${spec('Sound', l.sound_notes)}
          ${spec('Contact', [l.contact_person, l.contact_phone].filter(Boolean).join(' · '))}
          ${spec('On call', mine.length ? mine.map((d) => `Day ${d.day_number}`).join(', ') : 'Not yet linked to a shoot day')}
        </div>
        <div class="loc-foot">
          <button class="btn sm" data-edit="${l.id}">Edit</button>
          <button class="btn sm ghost" data-gallery="${l.id}">Photos (${photos.length})</button>
          <button class="btn sm ghost" data-copy-addr="${l.id}">Copy address</button>
          ${maps}
          <select class="btn sm" data-link="${l.id}" aria-label="Link to shoot day" style="width:auto">
            ${options(linkOptions, mine[0]?.id ?? '', { blank: 'Link to a shoot day…' })}
          </select>
          <button class="btn sm danger" data-kill="${l.id}">Remove</button>
        </div>
      </div>
    </article>`;
}

const spec = (key, value) => h`<div class="spec">
    <span class="sk">${key}</span>
    <span>${value || html('<span class="muted">—</span>')}</span>
  </div>`;

/* ---------------- the scouting record ---------------- */
function locationModal(state, loc) {
  const modal = openModal({
    title: loc ? loc.name : 'New location',
    wide: true,
    bodyHTML: h`${field('Name', textInput('name', loc?.name ?? '', 'autofocus required placeholder="Warehouse 4 — Dockside"'))}
      ${field('Address', textInput('address', loc?.address ?? '', 'placeholder="Street, city"'))}
      <div class="field-row">
        ${field('Maps link', textInput('maps_link', loc?.maps_link ?? '', 'placeholder="https://maps.google.com/?q=..."'))}
        ${field('Permit status', selectInput('permit_status', PERMITS, loc?.permit_status ?? 'Pending'))}
      </div>
      <div class="field-row">
        ${field('Contact person', textInput('contact_person', loc?.contact_person ?? ''))}
        ${field('Contact phone', textInput('contact_phone', loc?.contact_phone ?? ''))}
      </div>
      <div class="field-row">
        ${field('Power availability', textareaInput('power_availability', loc?.power_availability ?? '', 3, 'placeholder="2 × 20A circuits in the bay, generator space outside"'))}
        ${field('Parking info', textareaInput('parking_info', loc?.parking_info ?? '', 3, 'placeholder="6 basecamp spaces, 2 unit vehicles on site"'))}
      </div>
      ${field('Ambient sound notes', textareaInput('sound_notes', loc?.sound_notes ?? '', 3, 'placeholder="HVAC hum, adjacent rail line, quiet after 19:00"'))}`,
    footHTML: h`${loc ? html('<button class="btn danger" data-del>Delete location</button>') : html('')}
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn primary" data-save>${loc ? 'Save location' : 'Add location'}</button>`,
  });

  modal.root.querySelector('[data-save]').addEventListener('click', async () => {
    const f = collect(modal.root);
    const row = {
      name: f.name.trim(),
      address: f.address.trim(),
      maps_link: f.maps_link.trim(),
      permit_status: f.permit_status,
      contact_person: f.contact_person.trim(),
      contact_phone: f.contact_phone.trim(),
      power_availability: f.power_availability.trim(),
      parking_info: f.parking_info.trim(),
      sound_notes: f.sound_notes.trim(),
    };
    if (!row.name) { toast('Give the location a name', 'err'); return; }
    try {
      if (loc) { await update('locations', loc.id, row); toast('Location saved'); }
      else { await insert('locations', { project_id: state.pid, ...row, photos_json: '[]' }); toast('Location added'); }
      modal.close();
      await state.ctx.reload();
    } catch { toast('Could not save the location', 'err'); }
  });
  modal.root.querySelector('[data-del]')?.addEventListener('click', async () => {
    await remove('locations', loc.id);
    modal.close();
    toastUndo(`Removed ${loc.name}`, async () => {
      await restore('locations', loc);
      await state.ctx.reload();
    });
    await state.ctx.reload();
  });
}

/* ---------------- photos ---------------- */
async function addPhoto(state, locId, file, reload) {
  try {
    const res = await upload(file, 'locations');
    if (!res.url) { toast('File uploads need the built program (they are not available in the static preview)', 'err'); return; }
    const loc = state.locations.find((l) => l.id === locId);
    const photos = asList(loc?.photos_json);
    photos.push({ id: `p${photos.length + 1}-${Date.now()}`, image_url: res.url, caption: '', added_at: new Date().toISOString() });
    await update('locations', locId, { photos_json: JSON.stringify(photos) });
    toast(`Photo added (${Math.round(res.bytes / 1024)} KB)`);
    await reload();
  } catch { toast('Upload failed - the photo was not added', 'err'); }
}

function galleryModal(state, locId, reload) {
  const loc = state.locations.find((l) => l.id === locId);
  if (!loc) return;
  const photos = asList(loc.photos_json);
  const grid = photos.length
    ? h`<div class="masonry">${joinHtml(photos.map((p, i) => h`<figure class="m-item">
          <div class="m-img img-16x9 grad">${p.image_url ? html(`<img src="${p.image_url}" alt="${p.caption ?? ''}">`) : html('no image')}</div>
          <figcaption class="m-cap">${p.caption || `Photo ${i + 1}`}</figcaption>
          <div class="m-tags"><button class="btn sm danger" data-rm="${i}">Remove</button></div>
        </figure>`))}</div>`
    : empty('No photos yet', 'Add a reference still — it shows on the card and prints with the location sheet.');

  const modal = openModal({
    title: `Photos — ${loc.name}`,
    wide: true,
    bodyHTML: h`${grid}
      <div class="field-row" style="margin-top:10px">
        ${field('Caption for the next photo', textInput('caption', '', 'placeholder="Loading bay door, north face"'))}
        <button class="btn primary" style="align-self:end" data-up>＋ Upload photo</button>
        <input class="hidden" type="file" accept="image/*" data-upfile>
      </div>`,
    footHTML: html('<button class="btn ghost" data-close>Close</button>'),
  });

  let pendingCaption = '';
  modal.root.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', async () => {
    const keep = asList(loc.photos_json).filter((_p, i) => i !== int(b.dataset.rm));
    await update('locations', locId, { photos_json: JSON.stringify(keep) });
    toast('Photo removed');
    modal.close();
    await reload();
  }));
  modal.root.querySelector('[data-up]').addEventListener('click', () => {
    pendingCaption = modal.root.querySelector('input[name="caption"]')?.value?.trim() ?? '';
    modal.root.querySelector('[data-upfile]')?.click();
  });
  modal.root.querySelector('[data-upfile]').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const res = await upload(file, 'locations');
    if (!res.url) { toast('File uploads need the built program (they are not available in the static preview)', 'err'); return; }
    const photos = asList(loc.photos_json);
    photos.push({ id: `p${photos.length + 1}-${Date.now()}`, image_url: res.url, caption: pendingCaption, added_at: new Date().toISOString() });
    await update('locations', locId, { photos_json: JSON.stringify(photos) });
    toast('Photo added');
    modal.close();
    await reload();
  });
}

/* ---------------- coverage read-out ---------------- */
async function coverageModal(state) {
  const [scenes, shots] = await Promise.all([
    rows('select id, scene_number, location_name, shoot_day_id from scenes where project_id = ? order by scene_number', [state.pid]),
    rows('select id, scene_id from shots where project_id = ?', [state.pid]),
  ]);
  /* counted here rather than with group by, so the same code works against the
   * live database and the static preview's copy of the sample data */
  const perShot = new Map();
  for (const sh of shots) perShot.set(sh.scene_id, (perShot.get(sh.scene_id) ?? 0) + 1);
  const lines = state.locations.map((l) => {
    const hits = scenes.filter((s) => String(s.location_name || '').trim().toLowerCase() === String(l.name || '').trim().toLowerCase());
    const shots = hits.reduce((t, s) => t + (perShot.get(s.id) ?? 0), 0);
    const days = new Set(hits.map((s) => s.shoot_day_id).filter(Boolean));
    return { loc: l, scenes: hits, shots, days: [...days] };
  });
  const modal = openModal({
    title: 'Shot-list coverage by location',
    wide: true,
    bodyHTML: h`<table class="grid">
        <thead><tr><th>Location</th><th>Scenes</th><th>Shots</th><th>Shoot days</th><th>Permit</th></tr></thead>
        <tbody>${joinHtml(lines.map((r) => h`<tr>
            <td><b>${r.loc.name}</b></td>
            <td>${r.scenes.map((s) => `Sc ${s.scene_number}`).join(', ') || html('<span class="muted">none by name</span>')}</td>
            <td>${r.shots}</td>
            <td>${r.days.length ? r.days.map((d) => `Day ${state.days.find((x) => x.id === d)?.day_number ?? d}`).join(', ') : html('<span class="muted">unscheduled</span>')}</td>
            <td>${badge(r.loc.permit_status, BADGE[r.loc.permit_status] ?? '')}</td>
          </tr>`))}</tbody>
      </table>`,
    footHTML: html('<button class="btn ghost" data-close>Close</button>'),
  });
  modal.root.querySelector('[data-close]').addEventListener('click', modal.close);
}

async function copyBlock(text, ok) {
  try { await copyText(text); toast(ok); } catch { toast('Copy was blocked by the browser', 'err'); }
}

async function setQuery(ctx, patch) {
  const params = new URLSearchParams(ctx.query);
  for (const [k, v] of Object.entries(patch)) {
    if (v) params.set(k, String(v)); else params.delete(k);
  }
  const qs = params.toString();
  const next = `${projectLink(ctx.projectId, 'locations')}${qs ? `?${qs}` : ''}`;
  if (location.hash === next) await render(document.getElementById('view'), { ...ctx, query: Object.fromEntries(params) });
  else location.hash = next;
}

/* app.mjs may call this before the hash has settled. */
export async function quickAdd(ctx, action) {
  const view = document.getElementById('view');
  await render(view, ctx);
  if (action === 'location') locationModal(state, null);
  else if (action === 'coverage') coverageModal(state);
}
