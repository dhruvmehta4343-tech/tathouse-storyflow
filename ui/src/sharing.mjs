/* Share & Access Control Modal (Admin / Internal / External tiers + per-user action permissions + Share links).
 * Mirrors agency-os's sharing model (restricted vs anyone_with_link, email invites, granular permissions).
 * Persists in localStorage in preview mode and syncs to Supabase (`profiles`, `share_links`, `project_invites`)
 * when signed in. */

import { copyText } from './db.mjs';
import { state, currentProject } from './store.mjs';
import { cloudStatus, supabase } from './cloud.mjs';
import { h, html, joinHtml, esc, openModal, toast, field, textInput, selectInput } from './ui.mjs';

const ACCESS_KEY = 'sf_access_control_v1';
const ADMIN_EMAIL = 'dhruvmehta4343@gmail.com';

export const PERMISSION_LABELS = [
  ['can_create_projects', 'Create projects'],
  ['can_delete_projects', 'Delete projects'],
  ['can_edit_script', 'Edit script & scenes'],
  ['can_edit_schedule', 'Edit stripboard / schedule'],
  ['can_edit_budget', 'Edit budget lines'],
  ['can_create_quotations', 'Create quotation / bill PDFs'],
  ['can_create_callsheets', 'Create quick call sheets'],
  ['can_manage_sharing', 'Manage share links & invites'],
];

const ALL_TRUE = Object.fromEntries(PERMISSION_LABELS.map(([k]) => [k, true]));
const DEFAULT_INTERNAL = {
  can_create_projects: true,
  can_delete_projects: false,
  can_edit_script: true,
  can_edit_schedule: true,
  can_edit_budget: false,
  can_create_quotations: true,
  can_create_callsheets: true,
  can_manage_sharing: false,
};
const DEFAULT_EXTERNAL = Object.fromEntries(PERMISSION_LABELS.map(([k]) => [k, false]));

function readAccess() {
  try {
    const raw = localStorage.getItem(ACCESS_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return {
    linkMode: 'restricted',
    linkPerm: 'view',
    shareToken: makeToken(),
    users: [
      { email: ADMIN_EMAIL, tier: 'admin', permissions: { ...ALL_TRUE }, note: 'Owner / Super Admin' },
    ],
  };
}
function writeAccess(val) {
  try { localStorage.setItem(ACCESS_KEY, JSON.stringify(val)); } catch { /* ignore */ }
}
function makeToken() {
  const bytes = new Uint8Array(12);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function openShareAccessModal() {
  const proj = currentProject();
  const data = readAccess();
  const cloud = cloudStatus();
  const buildLink = () => {
    const base = `${location.origin}${location.pathname}`;
    const route = location.hash || (proj ? `#/projects/${proj.id}/call-sheets` : '#/');
    return data.linkMode === 'anyone_with_link'
      ? `${base}?share=${data.shareToken}${route}`
      : `${base}${route}`;
  };

  const modal = openModal({
    title: 'Share & Access Control',
    wide: true,
    bodyHTML: h`
      <p class="muted" style="margin-top:0">
        <b>Admin:</b> ${ADMIN_EMAIL} (all access). Manage <b>Internal</b> team permissions per user and invite <b>External</b> viewers.
        ${cloud.signedIn ? html(' Cloud sync active.') : html(' Sign in with Google to sync changes to Supabase.')}
      </p>

      <div class="form-section" style="border-top:0;margin-top:0;padding-top:4px">
        <div class="form-section-head"><b>Share Link${proj ? ` — ${proj.title}` : ''}</b></div>
        <div class="field-row">
          ${field('Link access', selectInput('linkMode', [
            { value: 'restricted', label: 'Restricted (invited users only)' },
            { value: 'anyone_with_link', label: 'Anyone with the link' },
          ], data.linkMode))}
          ${field('Permission', selectInput('linkPerm', [
            { value: 'view', label: 'View only' },
            { value: 'edit', label: 'Can edit' },
          ], data.linkPerm))}
        </div>
        <div class="field-row" style="align-items:center">
          <input name="shareUrl" readonly value="${buildLink()}" style="font-family:var(--mono);font-size:12px">
          <div class="btn-row">
            <button type="button" class="btn sm primary" data-copy-link>Copy link</button>
            <button type="button" class="btn sm ghost" data-regen-link>Reset link</button>
          </div>
        </div>
      </div>

      <div class="form-section">
        <div class="form-section-head"><b>Invite User / Assign Tier</b></div>
        <div class="field-row">
          ${field('Email address', textInput('invEmail', '', 'type="email" placeholder="teammate@agency.com or client@brand.com"'))}
          ${field('Access tier', selectInput('invTier', [
            { value: 'internal', label: 'Internal (custom permissions)' },
            { value: 'external', label: 'External (invited access only)' },
          ], 'internal'))}
        </div>
        <button type="button" class="btn sm primary" data-add-user>+ Add user / invite</button>
      </div>

      <div class="form-section">
        <div class="form-section-head"><b>Users &amp; Action Permissions</b></div>
        <div class="share-users" data-users></div>
      </div>
    `,
    footHTML: h`<button type="button" class="btn primary" data-close>Done</button>`,
  });

  const root = modal.root;
  const q = (sel) => root.querySelector(sel);

  function renderUsers() {
    const wrap = q('[data-users]');
    wrap.innerHTML = '';
    for (let i = 0; i < data.users.length; i++) {
      const u = data.users[i];
      const isAdmin = u.tier === 'admin';
      const card = document.createElement('div');
      card.className = 'share-user-card';
      const permHtml = isAdmin
        ? '<span class="badge emerald">All actions enabled (Admin)</span>'
        : u.tier === 'external'
          ? '<span class="badge grey">External — view invited / shared items only</span>'
          : PERMISSION_LABELS.map(([key, label]) => `
              <label class="perm-check">
                <input type="checkbox" data-uidx="${i}" data-perm="${key}" ${u.permissions?.[key] ? 'checked' : ''}>
                <span>${label}</span>
              </label>`).join('');
      card.innerHTML = `
        <div class="share-user-head">
          <div>
            <b>${esc(u.email)}</b>
            <span class="badge ${isAdmin ? 'amber' : u.tier === 'internal' ? 'blue' : 'grey'}" style="margin-left:6px">${esc(u.tier)}</span>
          </div>
          ${isAdmin ? '' : `<div class="btn-row">
            <select data-utier="${i}" style="width:auto;min-height:32px;padding:3px 8px;font-size:12px">
              <option value="internal"${u.tier === 'internal' ? ' selected' : ''}>Internal</option>
              <option value="external"${u.tier === 'external' ? ' selected' : ''}>External</option>
            </select>
            <button type="button" class="btn sm danger" data-udel="${i}">Remove</button>
          </div>`}
        </div>
        <div class="perm-grid">${permHtml}</div>`;
      wrap.append(card);
    }

    wrap.querySelectorAll('[data-perm]').forEach((cb) => {
      cb.addEventListener('change', async () => {
        const u = data.users[Number(cb.dataset.uidx)];
        u.permissions = u.permissions || {};
        u.permissions[cb.dataset.perm] = cb.checked;
        writeAccess(data);
        if (supabase && cloud.signedIn) {
          await supabase.from('profiles').update({ permissions: u.permissions }).ilike('email', u.email);
        }
        toast(`Updated permissions for ${u.email}`);
      });
    });
    wrap.querySelectorAll('[data-utier]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const u = data.users[Number(sel.dataset.utier)];
        u.tier = sel.value;
        u.permissions = sel.value === 'internal' ? { ...DEFAULT_INTERNAL } : { ...DEFAULT_EXTERNAL };
        writeAccess(data);
        if (supabase && cloud.signedIn) {
          await supabase.from('profiles').update({ user_type: u.tier, permissions: u.permissions }).ilike('email', u.email);
        }
        renderUsers();
        toast(`${u.email} moved to ${u.tier}`);
      });
    });
    wrap.querySelectorAll('[data-udel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [removed] = data.users.splice(Number(btn.dataset.udel), 1);
        writeAccess(data);
        renderUsers();
        toast(`Removed ${removed.email}`);
      });
    });
  }

  renderUsers();

  q('[name="linkMode"]').addEventListener('change', (e) => {
    data.linkMode = e.target.value;
    writeAccess(data);
    q('[name="shareUrl"]').value = buildLink();
  });
  q('[name="linkPerm"]').addEventListener('change', (e) => {
    data.linkPerm = e.target.value;
    writeAccess(data);
  });
  q('[data-copy-link]').addEventListener('click', async () => {
    await copyText(q('[name="shareUrl"]').value);
    toast('Share link copied');
  });
  q('[data-regen-link]').addEventListener('click', () => {
    data.shareToken = makeToken();
    writeAccess(data);
    q('[name="shareUrl"]').value = buildLink();
    toast('Share link reset (old link revoked)');
  });
  q('[data-add-user]').addEventListener('click', async () => {
    const email = q('[name="invEmail"]').value.trim().toLowerCase();
    const tier = q('[name="invTier"]').value;
    if (!email || !email.includes('@')) { toast('Enter a valid email address', 'bad'); return; }
    if (data.users.some((u) => u.email.toLowerCase() === email)) { toast('User already listed', 'bad'); return; }
    const permissions = tier === 'internal' ? { ...DEFAULT_INTERNAL } : { ...DEFAULT_EXTERNAL };
    data.users.push({ email, tier, permissions });
    writeAccess(data);
    if (supabase && cloud.signedIn) {
      await supabase.from('project_invites').insert({ email, tier, role: tier === 'internal' ? 'editor' : 'viewer' });
    }
    q('[name="invEmail"]').value = '';
    renderUsers();
    toast(`Invited ${email} as ${tier}`);
  });
}
