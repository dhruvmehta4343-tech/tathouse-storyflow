/* Non-blocking Supabase Cloud Sync & Google Auth helper for TAT StudioFlow.
 *
 * Unlike a hard login wall, the app stays 100% usable immediately (including the 5-minute
 * mobile Quick Call Sheet & Quotation PDF builder). When signed in with Google:
 *   - Small brand logos upload to Supabase Storage (`brand-logos` bucket) for fast loads.
 *   - Quotations sync automatically with `public.quotations` in Supabase Postgres.
 *   - Heavy exports/backups can be sent to Google Drive (`drive.file` scope) without slowing the app. */

import { hasSupabase, supabase, getSession, signInWithGoogle, signOut, onAuthStateChange } from './supabase.mjs';
import { h, html, unwrap } from './ui.mjs';

let currentUser = null;
let currentProfile = null;

export function cloudStatus() {
  if (!hasSupabase) return { configured: false, signedIn: false, user: null, role: null };
  return {
    configured: true,
    signedIn: !!currentUser,
    user: currentUser,
    role: currentProfile?.user_type || 'external',
  };
}

export async function initCloud() {
  if (!hasSupabase) return cloudStatus();
  const session = await getSession();
  currentUser = session?.user || null;
  if (currentUser) await loadProfile();
  onAuthStateChange(async (_event, nextSession) => {
    currentUser = nextSession?.user || null;
    currentProfile = currentUser ? await loadProfile() : null;
  });
  return cloudStatus();
}

async function loadProfile() {
  if (!supabase || !currentUser) return null;
  const { data } = await supabase
    .from('profiles')
    .select('id, email, full_name, user_type')
    .eq('id', currentUser.id)
    .maybeSingle();
  currentProfile = data || null;
  return currentProfile;
}

export function cloudChipHtml() {
  if (!hasSupabase) return html('');
  if (currentUser) {
    const label = (currentUser.email || 'Account').split('@')[0];
    const role = currentProfile?.user_type === 'internal' ? 'Internal' : 'External';
    return h`<button type="button" class="btn sm ghost cloud-chip" data-cloud-signout title="Signed in as ${currentUser.email} (${role}) — click to sign out">
      <span class="dot emerald" aria-hidden="true"></span>
      <span class="cloud-lbl">${label}</span>
    </button>`;
  }
  return h`<button type="button" class="btn sm ghost cloud-chip" data-cloud-signin title="Sign in with Google to sync to TAT StudioFlow cloud">
    <span class="dot amber" aria-hidden="true"></span>
    <span class="cloud-lbl">Sign in</span>
  </button>`;
}

export function wireCloudChip(root, toast) {
  root.querySelector('[data-cloud-signin]')?.addEventListener('click', async () => {
    try { await signInWithGoogle(); }
    catch (err) { toast?.(`Google sign-in failed: ${err.message}`, 'bad'); }
  });
  root.querySelector('[data-cloud-signout]')?.addEventListener('click', async () => {
    await signOut();
    currentUser = null;
    currentProfile = null;
    toast?.('Signed out of cloud sync');
    location.reload();
  });
}

/* Upload a tiny brand logo to Supabase Storage (`brand-logos` bucket) when signed in. */
export async function uploadBrandLogoToCloud(projectKey, dataUrl) {
  if (!supabase || !currentUser || !dataUrl?.startsWith('data:image/')) return dataUrl;
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const ext = (blob.type.split('/')[1] || 'png').replace('svg+xml', 'svg');
    const path = `${currentUser.id}/${projectKey || 'shared'}-${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from('brand-logos').upload(path, blob, {
      upsert: true,
      contentType: blob.type,
    });
    if (error) return dataUrl;
    const { data } = supabase.storage.from('brand-logos').getPublicUrl(path);
    return data?.publicUrl || dataUrl;
  } catch {
    return dataUrl;
  }
}

/* Sync a quotation record to Supabase Postgres (`public.quotations`) when signed in. */
export async function syncQuotationToCloud(q) {
  if (!supabase || !currentUser) return { synced: false };
  try {
    const payload = {
      owner_id: currentUser.id,
      quote_number: q.quote_number,
      quote_date: q.quote_date || new Date().toISOString().slice(0, 10),
      valid_until: q.valid_until || null,
      status: q.status || 'Draft',
      currency: q.currency || '₹',
      agency_name: q.agency_name || 'TAThouse',
      agency_gst: q.agency_gst || '',
      agency_contact: q.agency_contact || '',
      agency_address: q.agency_address || '',
      client_name: q.client_name || '',
      client_gst: q.client_gst || '',
      client_contact: q.client_contact || '',
      project_name: q.project_name || '',
      brand_logo_url: q.brand_logo || '',
      gst_enabled: !!q.gst_enabled,
      gst_rate: Number(q.gst_rate || 18),
      lines_json: q.lines || [],
      notes: q.notes || '',
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabase.from('quotations').upsert(payload, { onConflict: 'id' });
    if (error) return { synced: false, error: error.message };
    return { synced: true };
  } catch (err) {
    return { synced: false, error: err?.message || String(err) };
  }
}

export { hasSupabase, supabase, signInWithGoogle, signOut };
