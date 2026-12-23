-- TAT StudioFlow — Migration 003:
-- 1. Internal vs. External user roles (internal team first!)
-- 2. Cloud-synced Quotations / Bills table
-- 3. Brand Logo URL + Google Drive backup metadata on projects & shoot_days
-- 4. Small fast `brand-logos` Supabase Storage bucket (heavy PDFs/backups go to Google Drive)

-- ── 1. Internal vs External roles ────────────────────────────────────────

alter table public.profiles
  add column if not exists user_type text not null default 'external'
    check (user_type in ('internal', 'external'));

create table if not exists public.internal_allowlist (
  id uuid primary key default gen_random_uuid(),
  email text,
  domain text,
  note text not null default '',
  created_at timestamptz not null default now(),
  check (email is not null or domain is not null)
);

alter table public.internal_allowlist enable row level security;

-- Helper: true when the signed-in user is marked internal in profiles
create or replace function public.is_internal_user() returns bool
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and user_type = 'internal'
  );
$$;

-- Only internal users can view/manage the internal allowlist
drop policy if exists allowlist_internal_all on public.internal_allowlist;
create policy allowlist_internal_all on public.internal_allowlist
  for all to authenticated
  using (public.is_internal_user())
  with check (public.is_internal_user());

-- Upgrade helpers so internal team users get full access across all projects,
-- while external users remain strictly scoped to projects they are invited to.
create or replace function public.can_view_project(p_project uuid) returns bool
language sql stable security definer set search_path = public as $$
  select public.is_internal_user()
  or exists (
    select 1 from public.projects pr
    where pr.id = p_project and pr.owner_id = auth.uid()
  ) or exists (
    select 1 from public.project_members m
    where m.project_id = p_project and m.user_id = auth.uid()
  );
$$;

create or replace function public.can_edit_project(p_project uuid) returns bool
language sql stable security definer set search_path = public as $$
  select public.is_internal_user()
  or exists (
    select 1 from public.projects pr
    where pr.id = p_project and pr.owner_id = auth.uid()
  ) or exists (
    select 1 from public.project_members m
    where m.project_id = p_project and m.user_id = auth.uid() and m.role = 'editor'
  );
$$;

-- Seed internal admin emails / domain (edit in SQL editor to add teammates)
insert into public.internal_allowlist (email, note)
values ('dhruvmehta4343@gmail.com', 'Founder / Admin')
on conflict do nothing;

-- Auto-promote matching email/domain on signup
create or replace function public.handle_new_user_role() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_domain text := split_part(lower(new.email), '@', 2);
  v_is_internal bool;
begin
  select exists (
    select 1 from public.internal_allowlist a
    where (a.email is not null and lower(a.email) = lower(new.email))
       or (a.domain is not null and lower(a.domain) = v_domain)
  ) into v_is_internal;

  if v_is_internal then
    new.user_type := 'internal';
  end if;
  return new;
end $$;

drop trigger if exists trg_profiles_assign_role on public.profiles;
create trigger trg_profiles_assign_role
  before insert on public.profiles
  for each row execute function public.handle_new_user_role();

-- Prevent self-promotion: authenticated users cannot change their own user_type
create or replace function public.guard_profile_user_type() returns trigger
language plpgsql as $$
begin
  if new.user_type is distinct from old.user_type and current_setting('role', true) = 'authenticated' then
    raise exception 'user_type cannot be changed by the user';
  end if;
  return new;
end $$;

drop trigger if exists trg_guard_profile_user_type on public.profiles;
create trigger trg_guard_profile_user_type
  before update on public.profiles
  for each row execute function public.guard_profile_user_type();

-- ── 2. Hybrid storage columns (Brand logo in Supabase Storage; heavy backups in Google Drive) ──

alter table public.projects
  add column if not exists brand_logo_url text not null default '',
  add column if not exists drive_folder_id text not null default '',
  add column if not exists drive_backup_url text not null default '',
  add column if not exists last_backed_up_at timestamptz;

alter table public.shoot_days
  add column if not exists next_day_weather text not null default '',
  add column if not exists hospital_phone text not null default '',
  add column if not exists drive_pdf_url text not null default '';

-- ── 3. Cloud-synced Quotations / Bills table ─────────────────────────────

create table if not exists public.quotations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete set null,
  owner_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  quote_number text not null,
  quote_date date not null default current_date,
  valid_until date,
  status text not null default 'Draft' check (status in ('Draft', 'Sent', 'Approved')),
  currency text not null default '₹',
  agency_name text not null default 'TAThouse',
  agency_gst text not null default '',
  agency_contact text not null default '',
  agency_address text not null default '',
  client_name text not null default '',
  client_gst text not null default '',
  client_contact text not null default '',
  project_name text not null default '',
  brand_logo_url text not null default '',
  gst_enabled bool not null default false,
  gst_rate numeric not null default 18,
  lines_json jsonb not null default '[]'::jsonb,
  notes text not null default '',
  drive_pdf_url text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.quotations enable row level security;

drop policy if exists quotations_select on public.quotations;
create policy quotations_select on public.quotations
  for select to authenticated
  using (
    public.is_internal_user()
    or owner_id = auth.uid()
    or (project_id is not null and public.can_view_project(project_id))
  );

drop policy if exists quotations_insert on public.quotations;
create policy quotations_insert on public.quotations
  for insert to authenticated
  with check (
    public.is_internal_user()
    or owner_id = auth.uid()
  );

drop policy if exists quotations_update on public.quotations;
create policy quotations_update on public.quotations
  for update to authenticated
  using (
    public.is_internal_user()
    or owner_id = auth.uid()
    or (project_id is not null and public.can_edit_project(project_id))
  )
  with check (
    public.is_internal_user()
    or owner_id = auth.uid()
    or (project_id is not null and public.can_edit_project(project_id))
  );

drop policy if exists quotations_delete on public.quotations;
create policy quotations_delete on public.quotations
  for delete to authenticated
  using (public.is_internal_user() or owner_id = auth.uid());

-- ── 4. Supabase Storage bucket for small, fast Brand Logos only ──────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'brand-logos',
  'brand-logos',
  true,
  2097152, -- 2 MB max (logos & tiny thumbnails only; heavy files go to Google Drive)
  array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']
)
on conflict (id) do nothing;

drop policy if exists brand_logos_public_read on storage.objects;
create policy brand_logos_public_read on storage.objects
  for select using (bucket_id = 'brand-logos');

drop policy if exists brand_logos_auth_write on storage.objects;
create policy brand_logos_auth_write on storage.objects
  for insert to authenticated
  with check (bucket_id = 'brand-logos');

drop policy if exists brand_logos_auth_update on storage.objects;
create policy brand_logos_auth_update on storage.objects
  for update to authenticated
  using (bucket_id = 'brand-logos');
