/* Production Budget & Expense Tracker.
 * Lines are grouped by department in an accordion. Each line reads Qty × Unit Rate =
 * Estimated against Actual Spent, so a department row shows where the money went. */

import { query, insert, update, remove, restore, saveText } from '../db.mjs';
import { projectLink } from '../store.mjs';
import { openQuotationModal, getSavedQuotes, deleteSavedQuote } from '../quotation.mjs';
import { docBrandLockup, getBrandLogo } from '../brand.mjs';
import {
  h, html, joinHtml, unwrap, pageHead, empty, badge, kpi,
  options, openModal, confirmAction, toast, toastUndo,
  field, textInput, selectInput, collect,
  DEPARTMENTS, STATUS_BADGE, UNIT_TYPES, fmtMoney, fmtNum, csv, num, int,
} from '../ui.mjs';

const STATUSES = ['Estimated', 'Approved', 'Paid'];
const rows = async (sql, params = []) => (await query(sql, params)).rows;
const est = (b) => num(b.estimated_qty) * num(b.unit_rate);

let state = null;

export async function render(view, ctx) {
  const pid = ctx.projectId;
  const [items, project] = await Promise.all([
    rows('select * from budget_items where project_id = ?', [pid]),
    rows('select * from projects where id = ?', [pid]),
  ]).then((r) => [r[0], r[1][0] || null]);
  if (!project) return;
  const cur = project.currency_symbol || '₹';

  const deptFilter = ctx.query.dept || '';
  const statusFilter = ctx.query.status || '';
  const shown = items.filter((b) => (!deptFilter || b.department === deptFilter) && (!statusFilter || b.status === statusFilter));

  /* KPIs always read the whole budget, not the filtered view */
  const totalEst = items.reduce((t, b) => t + est(b), 0);
  const committed = items.filter((b) => b.status === 'Approved' || b.status === 'Paid').reduce((t, b) => t + est(b), 0);
  const spent = items.reduce((t, b) => t + num(b.actual_spent), 0);
  const variance = totalEst - spent;
  const openLines = items.filter((b) => b.status === 'Estimated').length;

  const tools = h`<div class="filter-row no-print">
      <select data-dept aria-label="Department">${options(DEPARTMENTS, deptFilter, { blank: 'All departments' })}</select>
      <select data-status aria-label="Status">${options(STATUSES, statusFilter, { blank: 'Any status' })}</select>
      <span class="toolbar-sep"></span>
      <button class="btn sm ghost" data-csv>Export CSV</button>
      <button class="btn sm go" data-quote>+ Quotation / Bill</button>
      <button class="btn sm primary" data-add>＋ Budget line</button>
    </div>`;
  const savedQuotes = getSavedQuotes(pid);

  view.innerHTML = unwrap(joinHtml([
    h`<div class="print-brand-strip">${docBrandLockup(getBrandLogo(pid), project.client_or_brand || '')}<span>${project.title} · Budget</span></div>`,
    pageHead('Budget', tools, project.title),
    h`<div class="kpi-row">
        ${kpi('Total estimated budget', fmtMoney(totalEst, cur), `${items.length} line${items.length === 1 ? '' : 's'} across ${new Set(items.map((b) => b.department)).size} departments`)}
        ${kpi('Approved / committed', fmtMoney(committed, cur), `${openLines} line${openLines === 1 ? '' : 's'} still estimated`, 'emerald')}
        ${kpi('Actual spent', fmtMoney(spent, cur), totalEst ? `${Math.round((spent / totalEst) * 100)}% of the estimate` : 'No estimate yet', 'blue')}
        ${kpi('Remaining variance', fmtMoney(variance, cur), variance < 0 ? 'Over the estimate' : 'Still available', variance < 0 ? 'red' : '')}
      </div>`,
    h`<div class="panel panel-pad" style="margin-bottom:12px">
        <div class="panel-title"><b>Budget utilised</b><span class="muted">${fmtMoney(spent, cur)} of ${fmtMoney(totalEst, cur)}</span></div>
        <div style="margin-top:8px">${barSafe(totalEst ? spent / totalEst : 0, variance < 0 ? '' : 'emerald')}</div>
      </div>`,
    savedQuotes.length ? h`<div class="panel panel-pad no-print" style="margin-bottom:12px">
        <div class="panel-title" style="margin-bottom:8px"><b>Saved Quotations / Bills</b><span class="muted">${savedQuotes.length} saved</span></div>
        <div class="quote-saved-list">
          ${joinHtml(savedQuotes.map((qt) => {
            const sub = (qt.lines || []).reduce((s, l) => s + num(l.qty) * num(l.rate), 0);
            const tot = qt.gst_enabled ? sub * (1 + num(qt.gst_rate) / 100) : sub;
            return h`<div class="quote-saved-row">
              <span><b>${qt.quote_number}</b> · ${qt.client_name || '—'} <span class="muted">(${qt.status || 'Draft'})</span></span>
              <div class="btn-row">
                <span class="mono">${fmtMoney(tot, qt.currency || cur)}</span>
                <button class="btn sm ghost" data-qedit="${qt.id}">Open / PDF</button>
                <button class="btn sm danger" data-qdel="${qt.id}">✕</button>
              </div>
            </div>`;
          }))}
        </div>
      </div>` : html(''),
    shown.length
      ? joinHtml(group(shown, cur))
      : empty('No budget lines match', 'Add a line, or clear the department and status filters.'),
  ]));

  const reload = () => render(view, ctx);
  state = { pid, project, cur, items, view, ctx };

  view.querySelector('[data-dept]')?.addEventListener('change', (e) => setQuery(ctx, { dept: e.target.value }));
  view.querySelector('[data-status]')?.addEventListener('change', (e) => setQuery(ctx, { status: e.target.value }));
  view.querySelector('[data-add]')?.addEventListener('click', () => lineModal(state, null));
  view.querySelector('[data-quote]')?.addEventListener('click', () => openQuotationModal(ctx));
  view.querySelector('[data-csv]')?.addEventListener('click', exportCsv);
  view.querySelectorAll('[data-qedit]').forEach((b) => b.addEventListener('click', () => {
    const found = savedQuotes.find((x) => x.id === b.dataset.qedit);
    if (found) openQuotationModal(ctx, found);
  }));
  view.querySelectorAll('[data-qdel]').forEach((b) => b.addEventListener('click', async () => {
    deleteSavedQuote(b.dataset.qdel);
    toast('Quotation removed');
    await reload();
  }));
  view.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    lineModal(state, state.items.find((x) => x.id === int(b.dataset.edit)));
  }));
  view.querySelectorAll('[data-kill]').forEach((b) => b.addEventListener('click', async () => {
    const line = state.items.find((x) => x.id === int(b.dataset.kill));
    if (!line) return;
    await remove('budget_items', line.id);
    toastUndo(`Deleted ${line.line_item}`, async () => {
      await restore('budget_items', line);
      await reload();
    });
    await reload();
  }));
  view.querySelectorAll('[data-paid]').forEach((b) => b.addEventListener('click', async () => {
    const line = state.items.find((x) => x.id === int(b.dataset.paid));
    if (!line) return;
    /* marking paid books the estimate as spent unless something was already logged */
    const books = num(line.actual_spent) || est(line);
    if (!num(line.actual_spent)) {
      if (!(await confirmAction(`Mark "${line.line_item}" paid at ${fmtMoney(books, state.cur)}?`))) return;
    }
    await update('budget_items', line.id, { status: 'Paid', actual_spent: books });
    toast(`${line.line_item} marked paid`);
    await reload();
  }));
}

/* Keeping the bar out of ui.mjs's num() edge cases (zero estimate) */
function barSafe(ratio, kind) {
  const pct = Math.max(0, Math.min(100, Math.round((Number(ratio) || 0) * 100)));
  return html(`<span class="bar ${kind}"><i style="width:${pct}%"></i></span>`);
}

function group(items, cur) {
  const map = new Map();
  for (const b of items) {
    const d = map.get(b.department) ?? { name: b.department, lines: [], est: 0, spent: 0 };
    d.lines.push(b);
    d.est += est(b);
    d.spent += num(b.actual_spent);
    map.set(b.department, d);
  }
  const groups = DEPARTMENTS.filter((d) => map.has(d)).map((d) => map.get(d));
  return groups.map((d) => {
    const over = d.spent - d.est;
    return h`<details class="budget-dept" data-zone="${d.name}"${d.name === 'Crew' || d.name === 'Camera & Lighting' ? html(' open') : html('')}>
        <summary>
          <b>${d.name}</b>
          <span class="d-sub">${d.lines.length} line${d.lines.length === 1 ? '' : 's'}</span>
          <span class="d-sub">${over > 0 ? html(`<span class="badge red">${fmtMoney(over, cur)} over</span>`) : html('')}</span>
          <span class="d-total">${fmtMoney(d.est, cur)}${d.spent ? html(` <span class="muted">· ${fmtMoney(d.spent, cur)} spent</span>`) : html('')}</span>
        </summary>
        <div class="table-wrap">
          <table class="grid">
            <thead><tr>
              <th>Line item</th><th>Qty × rate</th><th>Estimated</th><th>Actual spent</th>
              <th>Vendor / payee</th><th>Status</th><th class="gap"></th>
            </tr></thead>
            <tbody>${joinHtml(d.lines.map((b) => line(b, cur)))}</tbody>
          </table>
        </div>
      </details>`;
  });
}

function line(b, cur) {
  const e = est(b);
  const a = num(b.actual_spent);
  const diff = a - e;
  return h`<tr data-id="${b.id}">
      <td><b>${b.line_item}</b>${b.unit_type === 'Flat' ? html(' <span class="muted">(flat)</span>') : html('')}</td>
      <td class="mono nowrap">${b.unit_type === 'Flat' ? html('—') : html(`${fmtNum(b.estimated_qty)} ${b.unit_type.toLowerCase()} × ${fmtMoney(num(b.unit_rate), cur)}`)}</td>
      <td class="num mono">${fmtMoney(e, cur)}</td>
      <td class="num mono">${a ? fmtMoney(a, cur) : html('<span class="muted">—</span>')}</td>
      <td>${b.vendor_or_payee || html('<span class="muted">—</span>')}</td>
      <td>${badge(b.status, STATUS_BADGE[b.status] ?? '')}</td>
      <td class="gap no-print"><div class="btn-row">
        ${b.status !== 'Paid' ? html(`<button class="btn sm go" data-paid="${b.id}">Mark paid</button>`) : html('')}
        <button class="btn sm ghost" data-edit="${b.id}">Edit</button>
        <button class="btn sm danger" data-kill="${b.id}">✕</button>
      </div></td>
    </tr>`;
}

function lineModal(state, line) {
  const cur = state.cur;
  const modal = openModal({
    title: line ? line.line_item : 'New budget line',
    wide: true,
    bodyHTML: h`${field('Line item', textInput('line_item', line?.line_item ?? '', 'autofocus required placeholder="Camera package — ARRI Alexa Mini"'))}
      <div class="field-row">
        ${field('Department', selectInput('department', DEPARTMENTS, line?.department ?? 'Camera & Lighting'))}
        ${field('Vendor / payee', textInput('vendor_or_payee', line?.vendor_or_payee ?? '', 'placeholder="Rental house, crew member, venue"'))}
      </div>
      <div class="field-row">
        ${field('Estimated quantity', textInput('estimated_qty', line?.estimated_qty ?? '1', 'type="number" step="0.25" min="0"'))}
        ${field('Unit type', selectInput('unit_type', UNIT_TYPES, line?.unit_type ?? 'Days'))}
        ${field('Unit rate', textInput('unit_rate', line?.unit_rate ?? '0', 'type="number" step="1" min="0"'))}
        ${field('Actual spent', textInput('actual_spent', line?.actual_spent ?? '0', 'type="number" step="1" min="0"'))}
      </div>
      ${field('Status', selectInput('status', STATUSES, line?.status ?? 'Estimated'), `Estimated total updates live. Currency: ${cur}`)}
      <div class="panel panel-pad"><div class="panel-title"><b>Estimated total</b><span class="mono" data-total>—</span></div></div>`,
    footHTML: h`${line ? html('<button class="btn danger" data-del>Delete line</button>') : html('')}
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn primary" data-save>${line ? 'Save line' : 'Add line'}</button>`,
  });

  const paint = () => {
    const f = collect(modal.root);
    const e = num(f.estimated_qty) * num(f.unit_rate);
    const out = modal.root.querySelector('[data-total]');
    if (out) out.textContent = `${fmtNum(f.estimated_qty)} ${f.unit_type.toLowerCase() || 'units'} × ${fmtMoney(num(f.unit_rate), cur)} = ${fmtMoney(e, cur)}`;
  };
  modal.root.querySelectorAll('input[name="estimated_qty"], input[name="unit_rate"], select[name="unit_type"]').forEach((el) => el.addEventListener('input', paint));
  paint();

  modal.root.querySelector('[data-save]').addEventListener('click', async () => {
    const f = collect(modal.root);
    const name = f.line_item.trim();
    if (!name) { toast('Name the line item', 'err'); return; }
    const row = {
      department: f.department,
      line_item: name,
      estimated_qty: num(f.estimated_qty),
      unit_type: f.unit_type,
      unit_rate: num(f.unit_rate),
      actual_spent: num(f.actual_spent),
      vendor_or_payee: f.vendor_or_payee.trim(),
      status: f.status,
    };
    try {
      if (line) { await update('budget_items', line.id, row); toast('Line saved'); }
      else { await insert('budget_items', { project_id: state.pid, ...row }); toast('Line added'); }
      modal.close();
      await state.ctx.reload();
    } catch { toast('Could not save the line item', 'err'); }
  });
  modal.root.querySelector('[data-del]')?.addEventListener('click', async () => {
    await remove('budget_items', line.id);
    modal.close();
    toastUndo(`Deleted ${line.line_item}`, async () => {
      await restore('budget_items', line);
      await state.ctx.reload();
    });
    await state.ctx.reload();
  });
}

async function exportCsv() {
  const items = state.items;
  const head = ['Department', 'Line item', 'Qty', 'Unit type', 'Unit rate', 'Estimated total', 'Actual spent', 'Vendor / payee', 'Status'];
  const body = items.map((b) => [b.department, b.line_item, b.estimated_qty, b.unit_type, b.unit_rate, est(b), b.actual_spent, b.vendor_or_payee, b.status]);
  const totalEst = items.reduce((t, b) => t + est(b), 0);
  const spent = items.reduce((t, b) => t + num(b.actual_spent), 0);
  body.push([]);
  body.push(['TOTAL', '', '', '', '', totalEst, spent, '', '']);
  const name = `${(state.project.title || 'budget').replace(/[^\w-]+/g, '-').toLowerCase()}-budget.csv`;
  const res = await saveText(name, csv([head, ...body]));
  toast(res?.ok === false ? 'Export was blocked' : `Exported ${items.length} lines to ${name}`);
}

async function setQuery(ctx, patch) {
  const params = new URLSearchParams(ctx.query);
  for (const [k, v] of Object.entries(patch)) {
    if (v) params.set(k, String(v)); else params.delete(k);
  }
  const qs = params.toString();
  const next = `${projectLink(ctx.projectId, 'budget')}${qs ? `?${qs}` : ''}`;
  if (location.hash === next) await render(document.getElementById('view'), { ...ctx, query: Object.fromEntries(params) });
  else location.hash = next;
}

/* app.mjs may call this before the hash has settled, so render first. */
export async function quickAdd(ctx, action) {
  const view = document.getElementById('view');
  await render(view, ctx);
  if (action === 'item' || action === 'line') lineModal(state, null);
  if (action === 'quote') openQuotationModal(ctx);
}
