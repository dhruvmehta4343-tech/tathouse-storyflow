-- TAT StudioFlow — Migration 004:
-- 1. 3-Tier Access System: admin (founder), internal (custom per-user permissions), external (invited only)
-- 2. Per-user action permissions JSONB configurable by Admin
-- 3. Share Links & Project Invites (mirroring agency-os sharing model)

-- ── 1. Upgrade profiles to 3 tiers + per-user action permissions ─────────

alter table public.profiles
  drop constraint if exists profiles_user_type_check;

alter table public.profiles
  add constraint profiles_user_type_check
  check (user_type in ('admin', 'internal', 'external'));

alter table public.profiles
  add column if not exists permissions jsonb not null default '{
    "can_create_projects": false,
    "can_delete_projects": false,
    "can_edit_script": false,
    "can_edit_schedule": false,
    "can_edit_budget": false,
    "can_create_quotations": false,
    "can_create_callsheets": true,
    "can_manage_sharing": false
  }'::jsonb;

-- Ensure founder Gmail is always Admin with all permissions
update public.profiles
set user_type = 'admin',
    permissions = '{
      "can_create_projects": true,
      "can_delete_projects": true,
      "can_edit_script": true,
      "can_edit_schedule": true,
      "can_edit_budget": true,
      "can_create_quotations": true,
      "can_create_callsheets": true,
      "can_manage_sharing": true
    }'::jsonb
where lower(email) = 'dhruvmehta4343@gmail.com';

-- Add role column to internal_allowlist so allowlisted emails know their tier
alter table public.internal_allowlist
  add column if not exists tier text not null default 'internal'
    check (tier in ('admin', 'internal'));

update public.internal_allowlist
set tier = 'admin'
where lower(email) = 'dhruvmehta4343@gmail.com';

-- Helpers
create or replace function public.is_admin_user() returns bool
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and user_type = 'admin'
  );
$$;

create or replace function public.is_internal_user() returns bool
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and user_type in ('admin', 'internal')
  );
$$;

create or replace function public.has_permission(p_key text) returns bool
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and (
        user_type = 'admin'
        or (user_type = 'internal' and coalesce((permissions ->> p_key)::bool, false) = true)
      )
  );
$$;

-- Upgrade signup trigger to assign admin vs internal vs external
create or replace function public.handle_new_user_role() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_domain text := split_part(lower(new.email), '@', 2);
  v_tier text;
begin
  select a.tier into v_tier
  from public.internal_allowlist a
  where (a.email is not null and lower(a.email) = lower(new.email))
     or (a.domain is not null and lower(a.domain) = v_domain)
  order by case when a.tier = 'admin' then 0 else 1 end
  limit 1;

  if v_tier = 'admin' then
    new.user_type := 'admin';
    new.permissions := '{
      "can_create_projects": true,
      "can_delete_projects": true,
      "can_edit_script": true,
      "can_edit_schedule": true,
      "can_edit_budget": true,
      "can_create_quotations": true,
      "can_create_callsheets": true,
      "can_manage_sharing": true
    }'::jsonb;
  elsif v_tier = 'internal' then
    new.user_type := 'internal';
    new.permissions := '{
      "can_create_projects": true,
      "can_delete_projects": false,
      "can_edit_script": true,
      "can_edit_schedule": true,
      "can_edit_budget": false,
      "can_create_quotations": true,
      "can_create_callsheets": true,
      "can_manage_sharing": false
    }'::jsonb;
  end if;
  return new;
end $$;

-- Guard BOTH user_type and permissions against self-escalation by non-admins
create or replace function public.guard_profile_user_type() returns trigger
language plpgsql as $$
begin
  if (new.user_type is distinct from old.user_type or new.permissions is distinct from old.permissions)
     and not public.is_admin_user()
     and current_setting('role', true) = 'authenticated' then
    raise exception 'only admins may change user_type or permissions';
  end if;
  return new;
end $$;

-- Allow admins to view & update all profiles to manage team permissions
drop policy if exists profiles_admin_select on public.profiles;
create policy profiles_admin_select on public.profiles
  for select to authenticated
  using (public.is_admin_user());

drop policy if exists profiles_admin_update on public.profiles;
create policy profiles_admin_update on public.profiles
  for update to authenticated
  using (public.is_admin_user())
  with check (public.is_admin_user());

-- ── 2. Project link access mode & sharing tables (mirroring agency-os) ──

alter table public.projects
  add column if not exists link_access_mode text not null default 'restricted'
    check (link_access_mode in ('restricted', 'anyone_with_link'));

create table if not exists public.share_links (
  id uuid primary key default gen_random_uuid(),
  token text not null unique default encode(gen_random_bytes(18), 'hex'),
  project_id uuid references public.projects(id) on delete cascade,
  resource_type text not null default 'project'
    check (resource_type in ('project', 'call_sheet', 'quotation', 'budget', 'sides', 'moodboard')),
  permission text not null default 'view' check (permission in ('view', 'edit')),
  expires_at timestamptz,
  revoked boolean not null default false,
  created_by uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  created_at timestamptz not null default now()
);

alter table public.share_links enable row level security;

drop policy if exists share_links_manage on public.share_links;
create policy share_links_manage on public.share_links
  for all to authenticated
  using (public.is_admin_user() or public.has_permission('can_manage_sharing') or created_by = auth.uid())
  with check (public.is_admin_user() or public.has_permission('can_manage_sharing') or created_by = auth.uid());

-- Pending email invites (for inviting internal or external users before their first Google login)
create table if not exists public.project_invites (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  email text not null,
  tier text not null default 'external' check (tier in ('internal', 'external')),
  role text not null default 'viewer' check (role in ('editor', 'viewer')),
  invited_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

alter table public.project_invites enable row level security;

drop policy if exists invites_manage on public.project_invites;
create policy invites_manage on public.project_invites
  for all to authenticated
  using (public.is_admin_user() or public.has_permission('can_manage_sharing'))
  with check (public.is_admin_user() or public.has_permission('can_manage_sharing'));

-- Read-only helper for anyone opening a valid non-revoked share link
create or replace function public.get_shared_project(p_token text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'resource_type', sl.resource_type,
    'permission', sl.permission,
    'project', to_jsonb(p.*)
  )
  from public.share_links sl
  join public.projects p on p.id = sl.project_id
  where sl.token = p_token
    and sl.revoked = false
    and (sl.expires_at is null or sl.expires_at > now())
  limit 1;
$$;

grant execute on function public.get_shared_project(text) to anon, authenticated;
