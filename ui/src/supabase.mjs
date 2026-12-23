/* The single Supabase client, and the auth calls the pages are allowed to make.
   Built pages load dist/vendor/supabase.js (the SDK's own browser bundle) and
   dist/env-config.js (the two public settings) as plain scripts, so this module reads
   them off globalThis instead of importing them - ui/ has no bundler.
   The anon key is public by design: row-level security in supabase/migrations is what
   decides what it can reach. A service-role key must never appear anywhere in ui/. */

const settings = globalThis.SF_ENV || {};
const factory = globalThis.supabase;

export const hasSupabase = !!(factory?.createClient && settings.supabaseUrl && settings.supabaseAnonKey);

/* What the app shows when a build has no settings yet, so the page explains itself
   instead of throwing on a missing URL. */
export const missingSettings = () =>
  hasSupabase ? null : 'SUPABASE_URL and SUPABASE_ANON_KEY are not set for this build.';

export const supabase = hasSupabase
  ? factory.createClient(settings.supabaseUrl, settings.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true },
      realtime: { params: { eventsPerSecond: 5 } },
    })
  : null;

export async function getSession() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session ?? null;
}

export async function user() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
}

/* Google returns to the page it left from, so a signed-in visitor lands back on the
   project they were reading. The SDK keeps the PKCE verifier itself and finishes the
   exchange on load, which is why no callback route is needed here. */
export async function signInWithGoogle(redirectTo) {
  if (!supabase) throw new Error(missingSettings());
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: redirectTo || location.href },
  });
  if (error) throw error;
}

export async function signOut() {
  if (!supabase) return;
  await supabase.auth.signOut();
}

export function onAuthStateChange(cb) {
  if (!supabase) return { unsubscribe: async () => {} };
  return supabase.auth.onAuthStateChange(cb);
}

/* supabase.channel(...) + postgresChangesFilter(...) - see sync.mjs. */
export const changesFilter = (filter) =>
  factory.postgresChangesFilter ? factory.postgresChangesFilter({ filter }) : { filter };

/* Runs a statement through the transaction RPC instead of one round trip per write, so
   a multi-row edit lands all-or-nothing under RLS. See supabase/migrations/003_rpc.sql. */
export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}
