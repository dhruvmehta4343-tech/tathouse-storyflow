/* Quick Quotation / Bill Builder (Agency → Client / Vendor PDF).
 * Accessible from both + Quick Add and the Budget view.
 * Agency name defaults to TAThouse (saved in localStorage for reuse).
 * GSTIN and GST % are completely optional (non-mandatory).
 * Auto-recommends common production line items and can import directly from the project's budget. */

import { query, copyText } from './db.mjs';
import { state } from './store.mjs';
import { printDocument } from './doc-print.mjs';
import { docBrandLockup, getBrandLogo, setBrandLogo, readFileAsDataUrl } from './brand.mjs';
import { uploadBrandLogoToCloud, syncQuotationToCloud } from './cloud.mjs';
import {
  h, html, joinHtml, openModal, toast, field, textInput, selectInput, textareaInput,
  int, num, fmtMoney, fmtDate,
} from './ui.mjs';

const AGENCY_KEY = 'sf_agency_profile_v1';
const QUOTES_KEY = 'sf_saved_quotes_v1';

const RECOMMENDED_ITEMS = [
  { desc: 'Direction & Creative Direction', qty: 1, unit: 'Flat', rate: 25000 },
  { desc: 'Camera & Lens Package', qty: 1, unit: 'Day', rate: 18000 },
  { desc: 'Lighting & Grip Package', qty: 1, unit: 'Day', rate: 12000 },
  { desc: 'Sound Recording & Equipment', qty: 1, unit: 'Day', rate: 6000 },
  { desc: 'Location Rental / Permit Fee', qty: 1, unit: 'Day', rate: 15000 },
  { desc: 'Talent / Cast Fee', qty: 1, unit: 'Flat', rate: 10000 },
  { desc: 'Art Direction, Props & Set', qty: 1, unit: 'Flat', rate: 10000 },
  { desc: 'Post-Production, Edit & Grade', qty: 1, unit: 'Flat', rate: 20000 },
  { desc: 'Travel, Transport & Catering', qty: 1, unit: 'Day', rate: 5000 },
];

const NOTE_SNIPPETS = [
  '50% advance to lock dates, 50% on final delivery.',
  'Quote valid for 15 days from issue date.',
  'Travel, lodging, and permits outside city limits billed at actuals.',
  'Includes 2 rounds of edit revisions; additional changes billed separately.',
];

const todayIso = () => new Date().toISOString().slice(0, 10);
const addDaysIso = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};
const rows = async (sql, params = []) => (await query(sql, params)).rows;

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}
function writeJson(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* ignore quota */ }
}

export function getSavedQuotes(projectId = null) {
  const all = readJson(QUOTES_KEY, []);
  return projectId ? all.filter((q) => Number(q.project_id) === Number(projectId)) : all;
}
export function deleteSavedQuote(id) {
  const all = readJson(QUOTES_KEY, []).filter((q) => q.id !== id);
  writeJson(QUOTES_KEY, all);
}

function nextQuoteNumber() {
  const yr = new Date().getFullYear();
  const count = readJson(QUOTES_KEY, []).length + 1;
  return `TH-Q-${yr}-${String(count).padStart(3, '0')}`;
}

function calcTotals(q) {
  const subtotal = (q.lines || []).reduce((sum, l) => sum + num(l.qty) * num(l.rate), 0);
  const gstAmount = q.gst_enabled ? subtotal * (num(q.gst_rate) / 100) : 0;
  return { subtotal, gstAmount, grandTotal: subtotal + gstAmount };
}

function buildQuoteDoc(q) {
  const cur = q.currency || '₹';
  const { subtotal, gstAmount, grandTotal } = calcTotals(q);
  return h`
    <article class="doc">
      <header class="doc-top">
        <div>
          ${docBrandLockup(q.brand_logo || '', q.client_name || '')}
          <h1>${q.agency_name || 'TAThouse'}</h1>
          <div class="doc-sub">Quotation / Estimate${q.agency_gst ? ` · GSTIN: ${q.agency_gst}` : ''}</div>
          ${q.agency_address ? h`<div class="doc-sub">${q.agency_address}</div>` : html('')}
          ${q.agency_contact ? h`<div class="doc-sub">${q.agency_contact}</div>` : html('')}
        </div>
        <div class="doc-sub call-doc-right">
          <div><b>${q.quote_number}</b></div>
          <div>Date: ${fmtDate(q.quote_date)}</div>
          ${q.valid_until ? h`<div>Valid until: ${fmtDate(q.valid_until)}</div>` : html('')}
          <div>Status: <b>${q.status || 'Draft'}</b></div>
        </div>
      </header>

      <div class="doc-grid">
        <div class="doc-row"><span class="dl">Bill / Quote To</span><span class="dv">${q.client_name || '—'}</span></div>
        <div class="doc-row"><span class="dl">Project</span><span class="dv">${q.project_name || '—'}</span></div>
        ${q.client_gst ? h`<div class="doc-row"><span class="dl">Client GSTIN</span><span class="dv">${q.client_gst}</span></div>` : html('')}
        ${q.client_contact ? h`<div class="doc-row"><span class="dl">Contact</span><span class="dv">${q.client_contact}</span></div>` : html('')}
      </div>

      <h4>Particulars</h4>
      <table>
        <thead>
          <tr><th>#</th><th>Particulars / Description</th><th class="right">Qty</th><th>Unit</th><th class="right">Rate</th><th class="right">Amount</th></tr>
        </thead>
        <tbody>
          ${joinHtml((q.lines || []).map((l, i) => {
            const amt = num(l.qty) * num(l.rate);
            return h`
              <tr>
                <td>${i + 1}</td>
                <td>${l.desc || '—'}</td>
                <td class="right">${num(l.qty)}</td>
                <td>${l.unit || 'Flat'}</td>
                <td class="right">${fmtMoney(num(l.rate), cur)}</td>
                <td class="right"><b>${fmtMoney(amt, cur)}</b></td>
              </tr>`;
          }))}
        </tbody>
      </table>

      <div class="doc-totals">
        <div class="dt-row"><span>Subtotal</span><b>${fmtMoney(subtotal, cur)}</b></div>
        ${q.gst_enabled ? h`<div class="dt-row"><span>GST (${num(q.gst_rate)}%)</span><b>${fmtMoney(gstAmount, cur)}</b></div>` : html('')}
        <div class="dt-row dt-grand"><span>Total</span><span>${fmtMoney(grandTotal, cur)}</span></div>
      </div>

      ${q.notes ? h`<h4>Notes &amp; Terms</h4><div class="note" style="white-space:pre-line">${q.notes}</div>` : html('')}
      <div class="doc-sub call-doc-foot">Prepared by ${q.agency_name || 'TAThouse'} via TAT StudioFlow.</div>
    </article>`;
}

export async function openQuotationModal(ctx = {}, existingQuote = null) {
  const projects = state.projects?.length ? state.projects : await rows('select * from projects order by id');
  const activeId = int(existingQuote?.project_id || ctx.projectId || state.projectId || projects[0]?.id || 0);
  const activeProj = projects.find((p) => p.id === activeId) || null;
  const agency = readJson(AGENCY_KEY, { name: 'TAThouse', gst: '', contact: '', address: '' });

  const qData = existingQuote
    ? JSON.parse(JSON.stringify(existingQuote))
    : {
        id: `q_${Date.now()}`,
        project_id: activeId || 0,
        project_name: activeProj?.title || '',
        quote_number: nextQuoteNumber(),
        quote_date: todayIso(),
        valid_until: addDaysIso(15),
        status: 'Draft',
        currency: activeProj?.currency_symbol || '₹',
        agency_name: agency.name || 'TAThouse',
        agency_gst: agency.gst || '',
        agency_contact: agency.contact || '',
        agency_address: agency.address || '',
        client_name: activeProj?.client_or_brand || '',
        client_gst: '',
        client_contact: '',
        brand_logo: getBrandLogo(activeId),
        gst_enabled: false,
        gst_rate: 18,
        lines: [{ desc: 'Production & Direction Package', qty: 1, unit: 'Flat', rate: 0 }],
        notes: '50% advance to lock dates, 50% on final delivery.\nQuote valid for 15 days from issue date.',
      };

  const projectOptions = projects.map((p) => ({ value: String(p.id), label: `${p.title}${p.client_or_brand ? ` — ${p.client_or_brand}` : ''}` }));

  const modal = openModal({
    title: existingQuote ? `Edit Quotation ${qData.quote_number}` : 'New Quotation / Bill',
    wide: true,
    bodyHTML: h`
      <div class="field-row">
        ${field('Project (autofill)', selectInput('project_id', projectOptions, qData.project_id ? String(qData.project_id) : '', { blank: '— Standalone quote —' }))}
        ${field('Quote / Bill #', textInput('quote_number', qData.quote_number))}
        ${field('Status', selectInput('status', ['Draft', 'Sent', 'Approved'], qData.status))}
      </div>
      <div class="field-row">
        ${field('Quote date', textInput('quote_date', qData.quote_date, 'type="date"'))}
        ${field('Valid until', textInput('valid_until', qData.valid_until, 'type="date"'))}
      </div>

      <div class="form-section">
        <div class="form-section-head"><b>From (Your Agency)</b></div>
        <div class="field-row">
          ${field('Agency name *', textInput('agency_name', qData.agency_name, 'placeholder="e.g. TAThouse" required'))}
          ${field('Agency GSTIN (optional)', textInput('agency_gst', qData.agency_gst, 'placeholder="Optional — leave blank if N/A"'))}
        </div>
        <div class="field-row">
          ${field('Agency email / phone', textInput('agency_contact', qData.agency_contact, 'placeholder="Optional"'))}
          ${field('Agency address', textInput('agency_address', qData.agency_address, 'placeholder="Optional"'))}
        </div>
      </div>

      <div class="form-section">
        <div class="form-section-head"><b>To (Client / Vendor)</b></div>
        <div class="field-row">
          ${field('Client / Vendor name *', textInput('client_name', qData.client_name, 'placeholder="e.g. Vantablack Audio" required'))}
          ${field('Client GSTIN (optional)', textInput('client_gst', qData.client_gst, 'placeholder="Optional"'))}
        </div>
        <div class="field-row">
          ${field('Project / Campaign name', textInput('project_name', qData.project_name, 'placeholder="e.g. Neon Pulse Commercial"'))}
          ${field('Client contact / email', textInput('client_contact', qData.client_contact, 'placeholder="Optional"'))}
        </div>
        <div class="field">
          <label>Client / Brand Logo (optional)</label>
          <div class="logo-picker">
            <img class="logo-preview" data-q-brand-preview alt="Brand logo" ${qData.brand_logo ? `src="${qData.brand_logo}"` : 'hidden'}>
            <input type="file" accept="image/*" data-q-brand-file>
            <input name="brand_logo" value="${qData.brand_logo || ''}" placeholder="Or paste logo image URL (optional)" style="flex:1 1 180px">
            <button type="button" class="btn sm ghost" data-q-brand-clear ${qData.brand_logo ? '' : 'hidden'}>Remove</button>
          </div>
        </div>
      </div>

      <div class="form-section">
        <div class="form-section-head">
          <b>Particulars &amp; Amounts</b>
          <div class="btn-row">
            <button type="button" class="btn sm" data-import-budget>Import from project budget</button>
            <button type="button" class="btn sm primary" data-add-line>+ Add row</button>
          </div>
        </div>
        <div class="rec-chips" data-rec-chips>
          ${joinHtml(RECOMMENDED_ITEMS.map((it, i) => h`<button type="button" class="rec-chip" data-rec="${i}">+ ${it.desc}</button>`))}
        </div>
        <div class="quote-lines" data-lines></div>

        <div class="field-row" style="margin-top:12px;align-items:center">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
            <input type="checkbox" name="gst_enabled" ${qData.gst_enabled ? 'checked' : ''}> Include GST (optional)
          </label>
          <div data-gst-wrap ${qData.gst_enabled ? '' : 'hidden'}>
            ${selectInput('gst_rate', ['5', '12', '18', '28'].map((v) => ({ value: v, label: `GST ${v}%` })), String(qData.gst_rate || 18))}
          </div>
        </div>

        <div class="quote-totals" data-totals></div>
      </div>

      <div class="form-section">
        <div class="form-section-head"><b>Notes &amp; Payment Terms (Optional)</b></div>
        <div class="rec-chips">
          ${joinHtml(NOTE_SNIPPETS.map((sn, i) => h`<button type="button" class="rec-chip" data-note="${i}">+ ${sn.slice(0, 34)}…</button>`))}
        </div>
        ${textareaInput('notes', qData.notes, 3, 'placeholder="Payment schedule, deliverables, bank info, or anything else…"')}
      </div>
    `,
    footHTML: h`
      <button type="button" class="btn ghost" data-close>Close</button>
      <button type="button" class="btn" data-copy-q>Copy Summary</button>
      <button type="button" class="btn" data-save-q>Save Quote</button>
      <button type="button" class="btn primary" data-print-q>Print / Save PDF</button>
    `,
  });

  const root = modal.root;
  const q = (sel) => root.querySelector(sel);

  function syncFromInputs() {
    qData.project_id = int(q('[name="project_id"]').value);
    qData.quote_number = q('[name="quote_number"]').value.trim() || nextQuoteNumber();
    qData.status = q('[name="status"]').value;
    qData.quote_date = q('[name="quote_date"]').value;
    qData.valid_until = q('[name="valid_until"]').value;
    qData.agency_name = q('[name="agency_name"]').value.trim();
    qData.agency_gst = q('[name="agency_gst"]').value.trim();
    qData.agency_contact = q('[name="agency_contact"]').value.trim();
    qData.agency_address = q('[name="agency_address"]').value.trim();
    qData.client_name = q('[name="client_name"]').value.trim();
    qData.client_gst = q('[name="client_gst"]').value.trim();
    qData.project_name = q('[name="project_name"]').value.trim();
    qData.client_contact = q('[name="client_contact"]').value.trim();
    qData.brand_logo = q('[name="brand_logo"]').value.trim();
    qData.gst_enabled = q('[name="gst_enabled"]').checked;
    qData.gst_rate = num(q('[name="gst_rate"]').value);
    qData.notes = q('[name="notes"]').value;
  }

  function renderTotals() {
    const cur = qData.currency || '₹';
    const { subtotal, gstAmount, grandTotal } = calcTotals(qData);
    q('[data-totals]').innerHTML = `
      <div class="qt-row"><span>Subtotal</span><span class="mono">${fmtMoney(subtotal, cur)}</span></div>
      ${qData.gst_enabled ? `<div class="qt-row"><span>GST (${num(qData.gst_rate)}%)</span><span class="mono">${fmtMoney(gstAmount, cur)}</span></div>` : ''}
      <div class="qt-row qt-grand"><span>Total</span><span class="mono">${fmtMoney(grandTotal, cur)}</span></div>
    `;
  }

  function renderLines() {
    const cur = qData.currency || '₹';
    const wrap = q('[data-lines]');
    wrap.innerHTML = qData.lines.map((l, i) => `
      <div class="quote-line" data-idx="${i}">
        <input data-f="desc" value="${String(l.desc || '').replace(/"/g, '&quot;')}" placeholder="Particulars / description">
        <input data-f="qty" type="number" step="any" min="0" value="${num(l.qty)}" placeholder="Qty">
        <input data-f="unit" value="${String(l.unit || 'Flat').replace(/"/g, '&quot;')}" placeholder="Unit">
        <input data-f="rate" type="number" step="any" min="0" value="${num(l.rate)}" placeholder="Rate">
        <span class="q-amt">${fmtMoney(num(l.qty) * num(l.rate), cur)}</span>
        <button type="button" class="btn sm danger" data-del="${i}" aria-label="Remove row">✕</button>
      </div>
    `).join('');

    wrap.querySelectorAll('.quote-line').forEach((rowEl) => {
      const idx = int(rowEl.dataset.idx);
      rowEl.querySelectorAll('input').forEach((inp) => {
        inp.addEventListener('input', () => {
          const f = inp.dataset.f;
          qData.lines[idx][f] = f === 'qty' || f === 'rate' ? num(inp.value) : inp.value;
          rowEl.querySelector('.q-amt').textContent = fmtMoney(num(qData.lines[idx].qty) * num(qData.lines[idx].rate), cur);
          renderTotals();
        });
      });
      rowEl.querySelector('[data-del]').addEventListener('click', () => {
        if (qData.lines.length <= 1) { qData.lines = [{ desc: '', qty: 1, unit: 'Flat', rate: 0 }]; }
        else { qData.lines.splice(idx, 1); }
        renderLines();
      });
    });
    renderTotals();
  }

  renderLines();

  function syncBrandPreview(src) {
    const img = q('[data-q-brand-preview]');
    const clearBtn = q('[data-q-brand-clear]');
    if (src) { img.src = src; img.hidden = false; clearBtn.hidden = false; }
    else { img.hidden = true; clearBtn.hidden = true; }
  }
  q('[data-q-brand-file]').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await readFileAsDataUrl(file);
      q('[name="brand_logo"]').value = url;
      syncBrandPreview(url);
    } catch (err) { toast(err.message, 'bad'); }
  });
  q('[name="brand_logo"]').addEventListener('input', (e) => syncBrandPreview(e.target.value.trim()));
  q('[data-q-brand-clear]').addEventListener('click', () => {
    q('[name="brand_logo"]').value = '';
    q('[data-q-brand-file]').value = '';
    syncBrandPreview('');
  });

  q('[name="project_id"]').addEventListener('change', (e) => {
    const p = projects.find((x) => x.id === int(e.target.value));
    if (p) {
      q('[name="client_name"]').value = p.client_or_brand || '';
      q('[name="project_name"]').value = p.title || '';
      qData.currency = p.currency_symbol || '₹';
      const logo = getBrandLogo(p.id);
      q('[name="brand_logo"]').value = logo;
      syncBrandPreview(logo);
      renderLines();
    }
  });

  q('[name="gst_enabled"]').addEventListener('change', (e) => {
    q('[data-gst-wrap]').hidden = !e.target.checked;
    syncFromInputs();
    renderTotals();
  });
  q('[name="gst_rate"]').addEventListener('change', () => { syncFromInputs(); renderTotals(); });

  q('[data-add-line]').addEventListener('click', () => {
    qData.lines.push({ desc: '', qty: 1, unit: 'Flat', rate: 0 });
    renderLines();
  });

  q('[data-rec-chips]').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rec]');
    if (!btn) return;
    const rec = RECOMMENDED_ITEMS[int(btn.dataset.rec)];
    if (!rec) return;
    if (qData.lines.length === 1 && !qData.lines[0].desc && num(qData.lines[0].rate) === 0) {
      qData.lines = [{ ...rec }];
    } else {
      qData.lines.push({ ...rec });
    }
    renderLines();
  });

  root.querySelectorAll('[data-note]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sn = NOTE_SNIPPETS[int(btn.dataset.note)];
      const ta = q('[name="notes"]');
      if (!ta.value.includes(sn)) ta.value = ta.value ? `${ta.value.trim()}\n${sn}` : sn;
    });
  });

  q('[data-import-budget]').addEventListener('click', async () => {
    const pid = int(q('[name="project_id"]').value || activeId);
    if (!pid) { toast('Pick a project first to import its budget lines', 'bad'); return; }
    const bItems = await rows('select line_item, estimated_qty, unit_type, unit_rate from budget_items where project_id = ? order by department, id', [pid]);
    if (!bItems.length) { toast('No budget lines found for this project', 'bad'); return; }
    qData.lines = bItems.map((b) => ({
      desc: b.line_item,
      qty: num(b.estimated_qty) || 1,
      unit: b.unit_type || 'Flat',
      rate: num(b.unit_rate),
    }));
    renderLines();
    toast(`Imported ${bItems.length} line${bItems.length === 1 ? '' : 's'} from project budget`);
  });

  function persistQuote() {
    syncFromInputs();
    if (!qData.agency_name) { toast('Enter your agency name', 'bad'); q('[name="agency_name"]').focus(); return false; }
    if (!qData.client_name) { toast('Enter the client / vendor name', 'bad'); q('[name="client_name"]').focus(); return false; }

    // Remember agency profile and brand logo for reuse across Call Sheets & Quotations
    writeJson(AGENCY_KEY, {
      name: qData.agency_name,
      gst: qData.agency_gst,
      contact: qData.agency_contact,
      address: qData.agency_address,
    });
    if (qData.project_id) setBrandLogo(qData.project_id, qData.brand_logo);

    const all = readJson(QUOTES_KEY, []);
    const idx = all.findIndex((x) => x.id === qData.id);
    if (idx >= 0) all[idx] = { ...qData };
    else all.unshift({ ...qData });
    writeJson(QUOTES_KEY, all);

    // Non-blocking background cloud sync when signed in with Google
    Promise.resolve().then(async () => {
      if (qData.brand_logo?.startsWith('data:image/')) {
        const cloudLogo = await uploadBrandLogoToCloud(qData.project_id || qData.quote_number, qData.brand_logo);
        if (cloudLogo && cloudLogo !== qData.brand_logo) {
          qData.brand_logo = cloudLogo;
          if (qData.project_id) setBrandLogo(qData.project_id, cloudLogo);
        }
      }
      await syncQuotationToCloud(qData);
    });
    return true;
  }

  q('[data-save-q]').addEventListener('click', () => {
    if (!persistQuote()) return;
    toast(`Quotation ${qData.quote_number} saved`);
    ctx.reload?.();
    modal.close();
  });

  q('[data-copy-q]').addEventListener('click', async () => {
    syncFromInputs();
    const cur = qData.currency || '₹';
    const { subtotal, gstAmount, grandTotal } = calcTotals(qData);
    const lines = qData.lines.map((l, i) => `${i + 1}. ${l.desc} — ${num(l.qty)} ${l.unit} × ${fmtMoney(num(l.rate), cur)} = ${fmtMoney(num(l.qty) * num(l.rate), cur)}`).join('\n');
    const txt = [
      `${qData.agency_name} — Quotation ${qData.quote_number}`,
      qData.agency_gst ? `GSTIN: ${qData.agency_gst}` : '',
      `To: ${qData.client_name}${qData.project_name ? ` (${qData.project_name})` : ''}`,
      '',
      lines,
      '',
      `Subtotal: ${fmtMoney(subtotal, cur)}`,
      qData.gst_enabled ? `GST (${num(qData.gst_rate)}%): ${fmtMoney(gstAmount, cur)}` : '',
      `Total: ${fmtMoney(grandTotal, cur)}`,
      qData.notes ? `\nNotes:\n${qData.notes}` : '',
    ].filter(Boolean).join('\n');
    await copyText(txt);
    toast('Quotation summary copied');
  });

  q('[data-print-q]').addEventListener('click', () => {
    if (!persistQuote()) return;
    ctx.reload?.();
    printDocument(buildQuoteDoc(qData));
  });
}
