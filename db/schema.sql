-- TATHOUSE StoryFlow production-management schema (Postgres)
-- Every module hangs off projects.

create table if not exists projects (
  id serial primary key,
  title text not null,
  client_or_brand text default '',
  director text default '',
  producer text default '',
  dp text default '',
  status text default 'Pre-Production',
  currency_symbol text default '₹',
  created_at timestamptz not null default now()
);

create table if not exists shoot_days (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  day_number integer not null default 1,
  shoot_date date,
  general_call_time text default '',
  first_shot_time text default '',
  est_wrap_time text default '',
  primary_location_id integer,
  sunrise_time text default '',
  sunset_time text default '',
  weather_summary text default '',
  nearest_hospital_name text default '',
  nearest_hospital_address text default '',
  parking_notes text default '',
  safety_notes text default ''
);

create table if not exists scenes (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  scene_number integer not null default 1,
  int_ext text not null default 'INT' check (int_ext in ('INT','EXT','INT-EXT')),
  location_name text default '',
  day_night text not null default 'DAY' check (day_night in ('DAY','NIGHT','DAWN','DUSK','MAGIC HOUR')),
  synopsis text default '',
  page_eighths integer not null default 0,
  estimated_minutes integer not null default 0,
  shoot_day_id integer references shoot_days(id) on delete set null,
  sort_order integer not null default 0
);

create table if not exists scripts (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  title text not null default 'Untitled Script',
  version_label text default 'v1',
  revision_color text not null default 'White' check (revision_color in ('White','Blue','Pink','Yellow','Green')),
  blocks_json jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists script_elements (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  scene_id integer references scenes(id) on delete cascade,
  category text not null check (category in ('Cast','Background/Extras','Props','Wardrobe','Vehicles','SFX','VFX','Set Dressing','Hair/Makeup','Sound/Music','Animals','Special Equipment')),
  name text not null,
  quantity integer not null default 1,
  notes text default ''
);

create table if not exists shots (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  scene_id integer references scenes(id) on delete cascade,
  shot_number text default '',
  shot_size text default 'MS' check (shot_size in ('ECU','CU','MCU','MS','MWS','WS','EWS','OTS','POV','Insert')),
  angle text default 'Eye Level' check (angle in ('Eye Level','Low','High','Dutch','Overhead','Ground')),
  movement text default 'Static' check (movement in ('Static','Pan','Tilt','Dolly','Track','Handheld','Steadicam','Gimbal','Crane/Jib','Drone')),
  lens text default '',
  frame_rate text default '24fps' check (frame_rate in ('24fps','25fps','48fps','60fps','120fps')),
  aspect_ratio text default '16:9',
  equipment_notes text default '',
  description text default '',
  lighting_setup text default '',
  image_url text default '',
  estimated_mins integer not null default 0,
  completed boolean not null default false,
  sort_order integer not null default 0
);

create table if not exists schedule_banners (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  shoot_day_id integer not null references shoot_days(id) on delete cascade,
  banner_type text not null default 'Note' check (banner_type in ('Meal Break','Company Move','Day Break','Note')),
  label text default '',
  duration_mins integer not null default 0,
  sort_order integer not null default 0
);

create table if not exists contacts (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  name text not null,
  role text default '',
  department text not null default 'Production' check (department in ('Above-the-Line','Production','Direction','Camera','Lighting/Grip','Sound','Art/Set','Wardrobe/HMU','Cast','Talent/Influencer','Client')),
  cast_id_number integer,
  character_name text default '',
  email text default '',
  phone text default '',
  day_rate numeric(12,2) not null default 0,
  status text not null default 'Confirmed' check (status in ('Confirmed','Pending','Hold','Wrapped')),
  notes text default ''
);

create table if not exists day_call_times (
  id serial primary key,
  shoot_day_id integer not null references shoot_days(id) on delete cascade,
  contact_id integer not null references contacts(id) on delete cascade,
  pickup_time text default '',
  makeup_wardrobe_time text default '',
  set_call_time text default '',
  notes text default ''
);

create table if not exists locations (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  name text not null,
  address text default '',
  maps_link text default '',
  contact_person text default '',
  contact_phone text default '',
  permit_status text not null default 'Pending' check (permit_status in ('Approved','Pending','Not Required')),
  power_availability text default '',
  parking_info text default '',
  sound_notes text default '',
  photos_json jsonb not null default '[]'::jsonb
);

create table if not exists budget_items (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  department text not null default 'Crew' check (department in ('Pre-Production','Talent & Cast','Crew','Camera & Lighting','Locations & Permits','Art/Props/Wardrobe','Catering & Travel','Post-Production','Contingency')),
  line_item text not null,
  estimated_qty numeric(12,2) not null default 1,
  unit_type text not null default 'Days' check (unit_type in ('Days','Flat','Units')),
  unit_rate numeric(12,2) not null default 0,
  actual_spent numeric(12,2) not null default 0,
  vendor_or_payee text default '',
  status text not null default 'Estimated' check (status in ('Estimated','Approved','Paid'))
);

create table if not exists moodboards (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  board_title text not null,
  category text not null default 'Visual Tone' check (category in ('Visual Tone','Lighting','Wardrobe','Set Design','Color Palette')),
  items_json jsonb not null default '[]'::jsonb
);

create table if not exists tasks (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  phase text not null default 'Pre-Production' check (phase in ('Development','Pre-Production','Shoot','Post-Production')),
  title text not null,
  assignee_name text default '',
  due_date date,
  priority text not null default 'Medium' check (priority in ('High','Medium','Low')),
  completed boolean not null default false
);

-- Extension the Continuity module needs (not in the spec list, required by the
-- "log Takes" feature).
create table if not exists takes (
  id serial primary key,
  project_id integer not null references projects(id) on delete cascade,
  shot_id integer not null references shots(id) on delete cascade,
  take_number integer not null default 1,
  camera_roll text default '',
  audio_file text default '',
  circled boolean not null default false,
  notes text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_scenes_project on scenes(project_id);
create index if not exists idx_shots_project on shots(project_id);
create index if not exists idx_elements_project on script_elements(project_id);
create index if not exists idx_contacts_project on contacts(project_id);
create index if not exists idx_tasks_project on tasks(project_id);
create index if not exists idx_takes_shot on takes(shot_id);

-- shoot_days is declared before locations (scenes depend on shoot_days), so the
-- location link is added once both tables exist.
alter table shoot_days
  drop constraint if exists fk_shoot_days_location,
  add constraint fk_shoot_days_location foreign key (primary_location_id) references locations(id) on delete set null;
