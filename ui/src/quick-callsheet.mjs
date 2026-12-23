/* Quick Call Sheet Builder (Google Form style).
 * Mandatory fields ONLY: project name & location/address. Scenes/scripts are completely optional.
 * Auto-fetches address, Google Maps link, shoot-day & next-day weather, sunrise/sunset, and
 * nearest hospital using geo.mjs (no API key needed). Auto-fills known project details. */

import { query, insert, update } from './db.mjs';
import { state } from './store.mjs';
import { lookupLocationIntel } from './geo.mjs';
import { printDocument } from './doc-print.mjs';
import { docBrandLockup, getBrandLogo, setBrandLogo, readFileAsDataUrl } from './brand.mjs';
import {
  h, html, joinHtml, openModal, toast, field, textInput, selectInput, textareaInput,
  collect, int, fmtDate, fmtTime,
} from './ui.mjs';

const rows = async (sql, params = []) => (await query(sql, params)).rows;
const todayIso = () => new Date().toISOString().slice(0, 10);

function buildCallSheetDoc(d, scenes, calls) {
  const sceneBlock = scenes.length
    ? h`<h4>Schedule / Scenes (optional)</h4>
        <table>
          <thead><tr><th>Sc</th><th>Int/Ext · Time</th><th>Location</th><th>Synopsis</th></tr></thead>
          <tbody>
            ${joinHtml(scenes.map((sc) => h`
              <tr>
                <td><b>${sc.scene_number}</b></td>
                <td>${sc.int_ext} / ${sc.day_night}</td>
                <td>${sc.location_name || '—'}</td>
                <td>${sc.synopsis || '—'}</td>
              </tr>`))}
          </tbody>
        </table>`
    : html('');

  const crewBlock = calls.length
    ? h`<h4>Crew / Cast on Call</h4>
        <table>
          <thead><tr><th>Name</th><th>Department</th><th>Role</th><th>Set Call</th></tr></thead>
          <tbody>
            ${joinHtml(calls.map((c) => h`
              <tr>
                <td><b>${c.name}</b></td>
                <td>${c.department || 'Production'}</td>
                <td>${c.character_name || c.role || '—'}</td>
                <td><b>${c.set_call_time ? fmtTime(c.set_call_time) : fmtTime(d.general_call_time)}</b></td>
              </tr>`))}
          </tbody>
        </table>`
    : html('');

  return h`
    <article class="doc">
      <header class="doc-top">
        <div>
          ${docBrandLockup(d.brand_logo || '', d.client_or_brand || '')}
          <h1>${d.project_name}</h1>
          <div class="doc-sub">${d.brand_logo && d.client_or_brand ? `TAThouse × ${d.client_or_brand} · ` : ''}Call Sheet${!d.brand_logo && d.client_or_brand ? ` · ${d.client_or_brand}` : ''}${d.shoot_date ? ` · ${fmtDate(d.shoot_date)}` : ''}</div>
        </div>
        <div class="doc-sub call-doc-right">
          <div><b>${d.shoot_date ? fmtDate(d.shoot_date) : 'Date TBC'}</b></div>
          <div>General call: <b>${fmtTime(d.general_call_time)}</b></div>
          <div>First shot: ${fmtTime(d.first_shot_time)} · Wrap: ${fmtTime(d.est_wrap_time)}</div>
        </div>
      </header>

      <div class="doc-grid">
        <div class="doc-row"><span class="dl">Brand / Client</span><span class="dv">${d.client_or_brand || '—'}</span></div>
        <div class="doc-row"><span class="dl">Director</span><span class="dv">${d.director || '—'}</span></div>
        <div class="doc-row"><span class="dl">Producer</span><span class="dv">${d.producer || '—'}</span></div>
        <div class="doc-row"><span class="dl">DP / Cinematog.</span><span class="dv">${d.dp || '—'}</span></div>
        <div class="doc-row"><span class="dl">Location</span><span class="dv">${d.location_name || d.location_input}</span></div>
        <div class="doc-row"><span class="dl">Address</span><span class="dv">${d.location_address || d.location_input}</span></div>
        ${d.maps_link ? h`<div class="doc-row"><span class="dl">Google Maps</span><span class="dv">${d.maps_link}</span></div>` : html('')}
        ${d.location_contact ? h`<div class="doc-row"><span class="dl">Location contact</span><span class="dv">${d.location_contact}</span></div>` : html('')}
      </div>

      <div class="doc-grid">
        <div class="doc-row"><span class="dl">Shoot day weather</span><span class="dv">${d.weather_summary || '—'}</span></div>
        <div class="doc-row"><span class="dl">Next day weather</span><span class="dv">${d.next_day_weather || '—'}</span></div>
        <div class="doc-row"><span class="dl">Sunrise / Sunset</span><span class="dv">${d.sunrise_time ? fmtTime(d.sunrise_time) : '—'} / ${d.sunset_time ? fmtTime(d.sunset_time) : '—'}</span></div>
        <div class="doc-row"><span class="dl">Nearest hospital</span><span class="dv">${d.nearest_hospital_name || '—'}</span></div>
        <div class="doc-row"><span class="dl">Hospital address</span><span class="dv">${d.nearest_hospital_address || '—'}</span></div>
        ${d.hospital_phone ? h`<div class="doc-row"><span class="dl">Hospital phone</span><span class="dv">${d.hospital_phone}</span></div>` : html('')}
      </div>

      ${sceneBlock}
      ${crewBlock}

      ${d.parking_notes ? h`<h4>Parking &amp; Basecamp</h4><div class="note">${d.parking_notes}</div>` : html('')}
      ${d.safety_notes ? h`<h4>Safety &amp; Notes</h4><div class="note">${d.safety_notes}</div>` : html('')}
      ${d.extra_notes ? h`<h4>Additional Instructions</h4><div class="note">${d.extra_notes}</div>` : html('')}

      <div class="doc-sub call-doc-foot">
        Generated with TATHOUSE StoryFlow · Report ${fmtTime(d.general_call_time)} ready to work.
      </div>
    </article>`;
}

export async function openQuickCallSheetModal(ctx = {}) {
  const projects = state.projects?.length ? state.projects : await rows('select * from projects order by id');
  const activeId = int(ctx.projectId || state.projectId || projects[0]?.id || 0);
  const activeProj = projects.find((p) => p.id === activeId) || null;

  const projectOptions = projects.map((p) => ({ value: String(p.id), label: `${p.title}${p.client_or_brand ? ` — ${p.client_or_brand}` : ''}` }));

  const modal = openModal({
    title: 'Quick Call Sheet',
    wide: true,
    bodyHTML: h`
      <p class="muted" style="margin-top:0">Only <b>Project name</b> and <b>Location</b> are required. Paste a Google Maps link or type an address to auto-fetch weather, next-day forecast, sunrise/sunset, and the nearest hospital. Scenes are optional.</p>

      <div class="field-row">
        ${field('Existing project (autofill)', selectInput('project_id', projectOptions, activeProj ? String(activeProj.id) : '', { blank: '— Standalone / New Brand —' }))}
        ${field('Project name *', textInput('project_name', activeProj?.title || '', 'placeholder="e.g. Nike Monsoon Campaign" required'))}
      </div>
      <div class="field-row">
        ${field('Brand / Client', textInput('client_or_brand', activeProj?.client_or_brand || '', 'placeholder="Optional"'))}
        ${field('Shoot date', textInput('shoot_date', todayIso(), 'type="date"'))}
      </div>
      <div class="field">
        <label>Brand Logo (optional — shown as TAThouse × Brand on call sheet)</label>
        <div class="logo-picker">
          <img class="logo-preview" data-brand-preview alt="Brand logo" hidden>
          <input type="file" accept="image/*" data-brand-file>
          <input name="brand_logo" placeholder="Or paste logo image URL (optional)" style="flex:1 1 180px">
          <button type="button" class="btn sm ghost" data-brand-clear hidden>Remove</button>
        </div>
      </div>

      <div class="form-section">
        <div class="form-section-head">
          <b>Location &amp; Auto-Intel (Google Maps / Address)</b>
          <button type="button" class="btn sm primary" data-fetch>Auto-fetch weather &amp; hospital</button>
        </div>
        <div class="field-row">
          ${field('Location or Google Maps link *', textInput('location_input', '', 'placeholder="Paste Google Maps link or type address (e.g. Bandra West, Mumbai)" required'))}
          ${field('Location short name', textInput('location_name', '', 'placeholder="e.g. Studio B / Rooftop"'))}
        </div>
        <div class="intel-banner" data-intel>Paste a Google Maps link or address, then click <b>Auto-fetch weather &amp; hospital</b>.</div>
        <div class="field-row">
          ${field('Full address', textInput('location_address', '', 'placeholder="Auto-filled or type manually"'))}
          ${field('Google Maps link', textInput('maps_link', '', 'placeholder="Auto-filled"'))}
        </div>
        <div class="field-row">
          ${field('Location contact', textInput('location_contact', '', 'placeholder="Name · Phone (optional)"'))}
          ${field('General call', textInput('general_call_time', '07:00', 'type="time"'))}
          ${field('First shot', textInput('first_shot_time', '09:00', 'type="time"'))}
          ${field('Est. wrap', textInput('est_wrap_time', '19:00', 'type="time"'))}
        </div>
      </div>

      <div class="form-section">
        <div class="form-section-head"><b>Climate &amp; Emergency (Auto-filled, editable)</b></div>
        <div class="field-row">
          ${field('Shoot day weather', textInput('weather_summary', '', 'placeholder="e.g. Partly cloudy · 29°/21°C"'))}
          ${field('Next day weather', textInput('next_day_weather', '', 'placeholder="Auto-filled forecast"'))}
        </div>
        <div class="field-row">
          ${field('Sunrise', textInput('sunrise_time', '', 'type="time"'))}
          ${field('Sunset', textInput('sunset_time', '', 'type="time"'))}
          ${field('Hospital phone', textInput('hospital_phone', '', 'placeholder="Optional"'))}
        </div>
        <div class="field-row">
          ${field('Nearest hospital', textInput('nearest_hospital_name', '', 'placeholder="Auto-filled or type manually"'))}
          ${field('Hospital address', textInput('nearest_hospital_address', '', 'placeholder="Auto-filled"'))}
        </div>
      </div>

      <div class="form-section">
        <div class="form-section-head"><b>Key Crew &amp; Notes (Optional)</b></div>
        <div class="field-row">
          ${field('Director', textInput('director', activeProj?.director || '', 'placeholder="Optional"'))}
          ${field('Producer', textInput('producer', activeProj?.producer || '', 'placeholder="Optional"'))}
          ${field('DP', textInput('dp', activeProj?.dp || '', 'placeholder="Optional"'))}
        </div>
        <div class="field-row">
          ${field('Parking notes', textareaInput('parking_notes', '', 2, 'placeholder="Basecamp / parking details"'))}
          ${field('Safety notes', textareaInput('safety_notes', '', 2, 'placeholder="Optional safety notes"'))}
        </div>
        ${field('Additional call sheet notes', textareaInput('extra_notes', '', 2, 'placeholder="Wardrobe reminders, client arrival, deliverables, etc."'))}
      </div>

      <div class="form-section" data-scenes-sec>
        <div class="form-section-head">
          <b>Attach Scenes (Optional — skip if not needed)</b>
          <span class="muted" style="font-size:12px" data-crew-hint></span>
        </div>
        <div class="opt-scenes" data-scenes></div>
      </div>
    `,
    footHTML: h`
      <button type="button" class="btn ghost" data-close>Cancel</button>
      <button type="button" class="btn" data-print-cs>Print / Save PDF</button>
      <button type="button" class="btn primary" data-save>Save to Call Sheets</button>
    `,
  });

  const root = modal.root;
  const q = (sel) => root.querySelector(sel);
  const setVal = (name, val) => { const el = q(`[name="${name}"]`); if (el && val != null && val !== '') el.value = val; };

  let projectScenes = [];
  let projectContacts = [];
  let lastLocations = [];

  function syncBrandPreview(src) {
    const img = q('[data-brand-preview]');
    const clearBtn = q('[data-brand-clear]');
    if (src) {
      img.src = src;
      img.hidden = false;
      clearBtn.hidden = false;
    } else {
      img.hidden = true;
      clearBtn.hidden = true;
    }
  }

  q('[data-brand-file]').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await readFileAsDataUrl(file);
      q('[name="brand_logo"]').value = url;
      syncBrandPreview(url);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  q('[name="brand_logo"]').addEventListener('input', (e) => syncBrandPreview(e.target.value.trim()));
  q('[data-brand-clear]').addEventListener('click', () => {
    q('[name="brand_logo"]').value = '';
    q('[data-brand-file]').value = '';
    syncBrandPreview('');
  });

  async function hydrateFromProject(pid) {
    const savedLogo = getBrandLogo(pid);
    q('[name="brand_logo"]').value = savedLogo;
    syncBrandPreview(savedLogo);
    const p = projects.find((x) => x.id === pid);
    if (p) {
      setVal('project_name', p.title);
      setVal('client_or_brand', p.client_or_brand || '');
      setVal('director', p.director || '');
      setVal('producer', p.producer || '');
      setVal('dp', p.dp || '');
    }
    if (!pid) {
      projectScenes = [];
      projectContacts = [];
      lastLocations = [];
      q('[data-scenes]').innerHTML = '<span class="muted" style="font-size:12.5px">Standalone call sheet — no scenes required.</span>';
      q('[data-crew-hint]').textContent = '';
      return;
    }
    const [scenes, locs, contacts] = await Promise.all([
      rows('select id, scene_number, int_ext, day_night, location_name, synopsis from scenes where project_id = ? order by scene_number, id', [pid]),
      rows('select id, name, address, maps_link, contact_person, contact_phone from locations where project_id = ? order by id', [pid]),
      rows('select id, name, role, department, character_name from contacts where project_id = ? order by department, name', [pid]),
    ]);
    projectScenes = scenes;
    projectContacts = contacts;
    lastLocations = locs;

    if (locs[0]) {
      if (!q('[name="location_input"]').value) setVal('location_input', locs[0].maps_link || locs[0].address || locs[0].name);
      if (!q('[name="location_name"]').value) setVal('location_name', locs[0].name);
      if (!q('[name="location_address"]').value) setVal('location_address', locs[0].address);
      if (!q('[name="maps_link"]').value) setVal('maps_link', locs[0].maps_link);
      if (!q('[name="location_contact"]').value) {
        setVal('location_contact', [locs[0].contact_person, locs[0].contact_phone].filter(Boolean).join(' · '));
      }
    }

    q('[data-crew-hint]').textContent = contacts.length ? `${contacts.length} crew/cast found in project` : '';
    q('[data-scenes]').innerHTML = scenes.length
      ? scenes.map((sc) =>
          `<label><input type="checkbox" name="opt_scene" value="${sc.id}"> <span><b>Sc ${sc.scene_number}</b> ${sc.location_name || ''}</span></label>`,
        ).join('')
      : '<span class="muted" style="font-size:12.5px">No scenes in this project — call sheet works fine without them.</span>';
  }

  await hydrateFromProject(activeId);

  q('[name="project_id"]').addEventListener('change', (e) => {
    const pid = int(e.target.value);
    q('[name="location_input"]').value = '';
    q('[name="location_name"]').value = '';
    q('[name="location_address"]').value = '';
    q('[name="maps_link"]').value = '';
    hydrateFromProject(pid);
  });

  async function runFetch() {
    const raw = q('[name="location_input"]').value.trim();
    if (!raw) {
      toast('Type a location or paste a Google Maps link first', 'bad');
      q('[name="location_input"]').focus();
      return;
    }
    const banner = q('[data-intel]');
    const btn = q('[data-fetch]');
    btn.disabled = true;
    banner.className = 'intel-banner';
    banner.textContent = 'Fetching map coordinates, weather forecast, and nearest hospital…';
    try {
      const intel = await lookupLocationIntel(raw, q('[name="shoot_date"]').value);
      if (intel.address) setVal('location_address', intel.address);
      if (intel.locationName && !q('[name="location_name"]').value) setVal('location_name', intel.locationName);
      if (intel.mapsLink) setVal('maps_link', intel.mapsLink);
      if (intel.weather) setVal('weather_summary', intel.weather);
      if (intel.nextDayWeather) setVal('next_day_weather', intel.nextDayWeather);
      if (intel.sunrise) setVal('sunrise_time', intel.sunrise);
      if (intel.sunset) setVal('sunset_time', intel.sunset);
      if (intel.hospital) {
        setVal('nearest_hospital_name', `${intel.hospital.name} (${intel.hospital.distanceKm} km)`);
        setVal('nearest_hospital_address', intel.hospital.address);
        if (intel.hospital.phone) setVal('hospital_phone', intel.hospital.phone);
      }

      const bits = [];
      if (intel.weather) bits.push(`Today: ${intel.weather}`);
      if (intel.nextDayWeather) bits.push(`Tomorrow: ${intel.nextDayWeather}`);
      if (intel.hospital) bits.push(`Hospital: ${intel.hospital.name} (${intel.hospital.distanceKm} km)`);

      if (bits.length) {
        banner.className = intel.warnings.length ? 'intel-banner warn' : 'intel-banner ok';
        banner.textContent = bits.join(' · ') + (intel.warnings.length ? ` — Note: ${intel.warnings.join(' ')}` : '');
      } else {
        banner.className = 'intel-banner warn';
        banner.textContent = intel.warnings.join(' ') || 'Could not auto-fill details — you can still type them manually.';
      }
    } catch {
      banner.className = 'intel-banner warn';
      banner.textContent = 'Auto-lookup failed — you can fill weather and hospital manually.';
    } finally {
      btn.disabled = false;
    }
  }

  q('[data-fetch]').addEventListener('click', runFetch);
  q('[name="location_input"]').addEventListener('paste', () => {
    setTimeout(() => {
      if (/^https?:\/\//i.test(q('[name="location_input"]').value.trim())) runFetch();
    }, 80);
  });

  function readFormData() {
    const data = collect(root);
    data.brand_logo = (data.brand_logo || '').trim();
    const chosenSceneIds = new Set([...root.querySelectorAll('input[name="opt_scene"]:checked')].map((el) => int(el.value)));
    const selectedScenes = projectScenes.filter((sc) => chosenSceneIds.has(sc.id));
    return { data, selectedScenes };
  }

  function validate(data) {
    if (!data.project_name?.trim()) {
      toast('Enter a project name', 'bad');
      q('[name="project_name"]').focus();
      return false;
    }
    if (!data.location_input?.trim() && !data.location_address?.trim()) {
      toast('Enter a location or paste a Google Maps link', 'bad');
      q('[name="location_input"]').focus();
      return false;
    }
    return true;
  }

  q('[data-print-cs]').addEventListener('click', () => {
    const { data, selectedScenes } = readFormData();
    if (!validate(data)) return;
    if (int(data.project_id)) setBrandLogo(int(data.project_id), data.brand_logo);
    printDocument(buildCallSheetDoc(data, selectedScenes, projectContacts));
  });

  q('[data-save]').addEventListener('click', async () => {
    const { data, selectedScenes } = readFormData();
    if (!validate(data)) return;
    try {
      let pid = int(data.project_id);
      if (!pid) {
        const { row: newProj } = await insert('projects', {
          title: data.project_name.trim(),
          client_or_brand: data.client_or_brand || '',
          director: data.director || '',
          producer: data.producer || '',
          dp: data.dp || '',
          status: 'Production',
          currency_symbol: '₹',
        });
        pid = newProj.id;
      }
      if (data.brand_logo) setBrandLogo(pid, data.brand_logo);

      // Create or reuse location
      let locId = null;
      const locLabel = data.location_name?.trim() || data.location_address?.split(',')[0] || data.location_input.trim();
      const existingLoc = lastLocations.find((l) => l.name.toLowerCase() === locLabel.toLowerCase());
      if (existingLoc && int(data.project_id) === pid) {
        locId = existingLoc.id;
      } else {
        const { row: newLoc } = await insert('locations', {
          project_id: pid,
          name: locLabel,
          address: data.location_address || data.location_input,
          maps_link: data.maps_link || '',
          contact_person: data.location_contact || '',
          contact_phone: '',
        });
        locId = newLoc?.id || null;
      }

      const existingDays = await rows('select day_number from shoot_days where project_id = ? order by day_number', [pid]);
      const nextNum = existingDays.reduce((m, d) => Math.max(m, int(d.day_number)), 0) + 1;

      const weatherCombined = [
        data.weather_summary,
        data.next_day_weather ? `Next day: ${data.next_day_weather}` : '',
      ].filter(Boolean).join(' | ');

      const { row: newDay } = await insert('shoot_days', {
        project_id: pid,
        day_number: nextNum,
        shoot_date: data.shoot_date || todayIso(),
        general_call_time: data.general_call_time || '07:00',
        first_shot_time: data.first_shot_time || '09:00',
        est_wrap_time: data.est_wrap_time || '19:00',
        primary_location_id: locId,
        weather_summary: weatherCombined,
        sunrise_time: data.sunrise_time || null,
        sunset_time: data.sunset_time || null,
        nearest_hospital_name: data.nearest_hospital_name || '',
        nearest_hospital_address: [data.nearest_hospital_address, data.hospital_phone ? `Ph: ${data.hospital_phone}` : ''].filter(Boolean).join(' · '),
        parking_notes: data.parking_notes || '',
        safety_notes: [data.safety_notes, data.extra_notes].filter(Boolean).join('\n'),
      });

      // Only link scenes if the user explicitly checked them (scenes are optional!).
      for (const sc of selectedScenes) {
        await update('scenes', sc.id, { shoot_day_id: newDay.id });
      }

      modal.close();
      toast(`Call sheet saved as Day ${nextNum}`);
      location.hash = `#/projects/${pid}/call-sheets?day=${newDay?.id ?? ''}`;
    } catch (err) {
      toast(`Could not save call sheet: ${err?.message || err}`, 'bad');
    }
  });
}
