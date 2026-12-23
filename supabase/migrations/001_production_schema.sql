-- TATHOUSE StoryFlow production schema (Supabase Postgres).
-- Port of db/schema.sql: the same 14 tables, uuid ids instead of serial, plus the
-- ownership columns that make each account's projects private. Row-level security
-- lives in 002_rls_policies.sql.

-- ---------- ownership ----------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  full_name text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  client_or_brand text not null default '',
  director text not null default '',
  producer text not null default '',
  dp text not null default '',
  status text not null default 'Pre-Production',
  currency_symbol text not null default '₹',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Invited crew only; an owner is not listed here (projects.owner_id covers them).
create table if not exists public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'editor' check (role in ('editor','viewer')),
  invited_email text not null default '',
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

-- ---------- production tables ----------

create table if not exists public.shoot_days (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  day_number integer not null default 1,
  shoot_date date,
  general_call_time text not null default '',
  first_shot_time text not null default '',
  est_wrap_time text not null default '',
  primary_location_id uuid,
  sunrise_time text not null default '',
  sunset_time text not null default '',
  weather_summary text not null default '',
  nearest_hospital_name text not null default '',
  nearest_hospital_address text not null default '',
  parking_notes text not null default '',
  safety_notes text not null default ''
);

create table if not exists public.scenes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  scene_number integer not null default 1,
  int_ext text not null default 'INT' check (int_ext in ('INT','EXT','INT-EXT')),
  location_name text not null default '',
  day_night text not null default 'DAY' check (day_night in ('DAY','NIGHT','DAWN','DUSK','MAGIC HOUR')),
  synopsis text not null default '',
  page_eighths integer not null default 0,
  estimated_minutes integer not null default 0,
  shoot_day_id uuid references public.shoot_days(id) on delete set null,
  sort_order integer not null default 0
);

create table if not exists public.scripts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null default 'Untitled Script',
  version_label text not null default 'v1',
  revision_color text not null default 'White' check (revision_color in ('White','Blue','Pink','Yellow','Green')),
  blocks_json jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.script_elements (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  scene_id uuid references public.scenes(id) on delete cascade,
  category text not null check (category in ('Cast','Background/Extras','Props','Wardrobe','Vehicles','SFX','VFX','Set Dressing','Hair/Makeup','Sound/Music','Animals','Special Equipment')),
  name text not null,
  quantity integer not null default 1,
  notes text not null default ''
);

create table if not exists public.shots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  scene_id uuid references public.scenes(id) on delete cascade,
  shot_number text not null default '',
  shot_size text not null default 'MS' check (shot_size in ('ECU','CU','MCU','MS','MWS','WS','EWS','OTS','POV','Insert')),
  angle text not null default 'Eye Level' check (angle in ('Eye Level','Low','High','Dutch','Overhead','Ground')),
  movement text not null default 'Static' check (movement in ('Static','Pan','Tilt','Dolly','Track','Handheld','Steadicam','Gimbal','Crane/Jib','Drone')),
  lens text not null default '',
  frame_rate text not null default '24fps' check (frame_rate in ('24fps','25fps','48fps','60fps','120fps')),
  aspect_ratio text not null default '16:9',
  equipment_notes text not null default '',
  description text not null default '',
  lighting_setup text not null default '',
  image_url text not null default '',
  estimated_mins integer not null default 0,
  completed boolean not null default false,
  sort_order integer not null default 0
);

create table if not exists public.schedule_banners (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  shoot_day_id uuid not null references public.shoot_days(id) on delete cascade,
  banner_type text not null default 'Note' check (banner_type in ('Meal Break','Company Move','Day Break','Note')),
  label text not null default '',
  duration_mins integer not null default 0,
  sort_order integer not null default 0
);

create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  role text not null default '',
  department text not null default 'Production' check (department in ('Above-the-Line','Production','Direction','Camera','Lighting/Grip','Sound','Art/Set','Wardrobe/HMU','Cast','Talent/Influencer','Client')),
  cast_id_number integer,
  character_name text not null default '',
  email text not null default '',
  phone text not null default '',
  day_rate numeric(12,2) not null default 0,
  status text not null default 'Confirmed' check (status in ('Confirmed','Pending','Hold','Wrapped')),
  notes text not null default ''
);

-- project_id was missing here: every other table hangs off a project, and a policy
-- needs one to decide who may read a call time.
create table if not exists public.day_call_times (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  shoot_day_id uuid not null references public.shoot_days(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  pickup_time text not null default '',
  makeup_wardrobe_time text not null default '',
  set_call_time text not null default '',
  notes text not null default ''
);

create table if not exists public.locations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  address text not null default '',
  maps_link text not null default '',
  contact_person text not null default '',
  contact_phone text not null default '',
  permit_status text not null default 'Pending' check (permit_status in ('Approved','Pending','Not Required')),
  power_availability text not null default '',
  parking_info text not null default '',
  sound_notes text not null default '',
  photos_json jsonb not null default '[]'::jsonb
);

create table if not exists public.budget_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  department text not null default 'Crew' check (department in ('Pre-Production','Talent & Cast','Crew','Camera & Lighting','Locations & Permits','Art/Props/Wardrobe','Catering & Travel','Post-Production','Contingency')),
  line_item text not null,
  estimated_qty numeric(12,2) not null default 1,
  unit_type text not null default 'Days' check (unit_type in ('Days','Flat','Units')),
  unit_rate numeric(12,2) not null default 0,
  actual_spent numeric(12,2) not null default 0,
  vendor_or_payee text not null default '',
  status text not null default 'Estimated' check (status in ('Estimated','Approved','Paid'))
);

create table if not exists public.moodboards (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  board_title text not null,
  category text not null default 'Visual Tone' check (category in ('Visual Tone','Lighting','Wardrobe','Set Design','Color Palette')),
  items_json jsonb not null default '[]'::jsonb
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  phase text not null default 'Pre-Production' check (phase in ('Development','Pre-Production','Shoot','Post-Production')),
  title text not null,
  assignee_name text not null default '',
  due_date date,
  priority text not null default 'Medium' check (priority in ('High','Medium','Low')),
  completed boolean not null default false
);

create table if not exists public.takes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  shot_id uuid not null references public.shots(id) on delete cascade,
  take_number integer not null default 1,
  camera_roll text not null default '',
  audio_file text not null default '',
  circled boolean not null default false,
  notes text not null default '',
  created_at timestamptz not null default now()
);

-- shoot_days is declared before locations (scenes depend on shoot_days), so the
-- location link is added once both tables exist.
alter table public.shoot_days
  drop constraint if exists fk_shoot_days_location,
  add constraint fk_shoot_days_location foreign key (primary_location_id) references public.locations(id) on delete set null;

-- ---------- activity feed ----------

create table if not exists public.activity_notifications (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_email text not null default '',
  event_type text not null,
  title text not null,
  description text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------- indexes ----------

create index if not exists idx_projects_owner on public.projects(owner_id);
create index if not exists idx_members_project on public.project_members(project_id);
create index if not exists idx_scenes_project on public.scenes(project_id);
create index if not exists idx_shots_project on public.shots(project_id);
create index if not exists idx_elements_project on public.script_elements(project_id);
create index if not exists idx_contacts_project on public.contacts(project_id);
create index if not exists idx_tasks_project on public.tasks(project_id);
create index if not exists idx_takes_shot on public.takes(shot_id);
create index if not exists idx_call_times_project on public.day_call_times(project_id);
create index if not exists idx_activity_project on public.activity_notifications(project_id, created_at desc);

-- ---------- shared helpers ----------

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- Owning table of a linked row, so a policy can reject a row that points at another
-- project's day / scene / contact / location / shot. SECURITY DEFINER: called from
-- inside RLS policies on the tables these read.
create or replace function public.day_of(p_id uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select project_id from public.shoot_days where id = p_id
$$;

create or replace function public.scene_of(p_id uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select project_id from public.scenes where id = p_id
$$;

create or replace function public.contact_of(p_id uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select project_id from public.contacts where id = p_id
$$;

create or replace function public.location_of(p_id uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select project_id from public.locations where id = p_id
$$;

create or replace function public.shot_of(p_id uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select project_id from public.shots where id = p_id
$$;

-- A single view answers both join queries in the app (Call Sheets and Sides);
-- security_invoker keeps every underlying table's policies in force.
create or replace view public.v_call_sheet with (security_invoker = true) as
select d.project_id, d.id as call_time_id, d.shoot_day_id, d.pickup_time, d.makeup_wardrobe_time,
       d.set_call_time, d.notes as call_notes,
       c.id as contact_id, c.name, c.role, c.department, c.cast_id_number, c.character_name, c.status
from public.day_call_times d
join public.contacts c on c.id = d.contact_id;

-- ---------- triggers ----------

drop trigger if exists trg_projects_updated_at on public.projects;
create trigger trg_projects_updated_at before update on public.projects
  for each row execute function public.set_updated_at();

drop trigger if exists trg_scripts_updated_at on public.scripts;
create trigger trg_scripts_updated_at before update on public.scripts
  for each row execute function public.set_updated_at();

-- Google sign-in creates an auth.users row; mirror it into profiles so projects have
-- something real to own.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', new.email, '')
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = excluded.full_name;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
