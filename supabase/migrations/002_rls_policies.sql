-- Row-level security for TATHOUSE StoryFlow (Supabase Postgres).
-- Runs after 001_production_schema.sql. The helpers below are the whole
-- security boundary: every policy asks one question - may this user see /
-- write rows belonging to this project - and nothing in the browser can
-- answer it for them.

-- ── Helpers ──────────────────────────────────────────────────────────────

-- Owner, or crew invited on that project.
create or replace function public.can_view_project(p_project uuid) returns bool
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.projects pr
    where pr.id = p_project and pr.owner_id = auth.uid()
  ) or exists (
    select 1 from public.project_members m
    where m.project_id = p_project and m.user_id = auth.uid()
  );
$$;

-- Owner, or crew invited as editor.
create or replace function public.can_edit_project(p_project uuid) returns bool
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.projects pr
    where pr.id = p_project and pr.owner_id = auth.uid()
  ) or exists (
    select 1 from public.project_members m
    where m.project_id = p_project and m.user_id = auth.uid() and m.role = 'editor'
  );
$$;

-- Owner only - who may invite, change a role, remove a member, or delete a project.
create or replace function public.is_project_owner(p_project uuid) returns bool
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.projects pr
    where pr.id = p_project and pr.owner_id = auth.uid()
  );
$$;

-- Ownership is not transferable in this app: an editor must not be able to
-- hand a project to someone else (or to themself) through a patch.
create or replace function public.guard_project_owner() returns trigger
language plpgsql as $$
begin
  if new.owner_id is distinct from old.owner_id then
    raise exception 'project ownership cannot be changed';
  end if;
  return new;
end $$;

drop trigger if exists trg_guard_project_owner on public.projects;
create trigger trg_guard_project_owner before update on public.projects
  for each row execute function public.guard_project_owner();

-- ── profiles ─────────────────────────────────────────────────────────────
-- Rows arrive from handle_new_user(); the browser writes only its own display
-- name. Reading is limited to yourself plus the people you share a project
-- with - the members list needs their names and emails.

alter table public.profiles enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or exists (
      select 1 from public.project_members m
      where m.user_id = public.profiles.id and can_view_project(m.project_id)
    )
  );

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- ── projects ─────────────────────────────────────────────────────────────

alter table public.projects enable row level security;

drop policy if exists projects_select on public.projects;
create policy projects_select on public.projects
  for select to authenticated
  using (can_view_project(id));

drop policy if exists projects_insert on public.projects;
create policy projects_insert on public.projects
  for insert to authenticated
  with check (owner_id = auth.uid());

drop policy if exists projects_update on public.projects;
create policy projects_update on public.projects
  for update to authenticated
  using (can_edit_project(id))
  with check (can_edit_project(id));

drop policy if exists projects_delete on public.projects;
create policy projects_delete on public.projects
  for delete to authenticated
  using (owner_id = auth.uid());

-- ── project_members ──────────────────────────────────────────────────────

alter table public.project_members enable row level security;

drop policy if exists project_members_select on public.project_members;
create policy project_members_select on public.project_members
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists project_members_insert on public.project_members;
create policy project_members_insert on public.project_members
  for insert to authenticated
  with check (is_project_owner(project_id));

drop policy if exists project_members_update on public.project_members;
create policy project_members_update on public.project_members
  for update to authenticated
  using (is_project_owner(project_id))
  with check (is_project_owner(project_id));

drop policy if exists project_members_delete on public.project_members;
create policy project_members_delete on public.project_members
  for delete to authenticated
  using (is_project_owner(project_id));

-- ── Tables that hang directly off a project ──────────────────────────────

alter table public.scripts enable row level security;

drop policy if exists scripts_select on public.scripts;
create policy scripts_select on public.scripts
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists scripts_insert on public.scripts;
create policy scripts_insert on public.scripts
  for insert to authenticated
  with check (can_edit_project(project_id));

drop policy if exists scripts_update on public.scripts;
create policy scripts_update on public.scripts
  for update to authenticated
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id));

drop policy if exists scripts_delete on public.scripts;
create policy scripts_delete on public.scripts
  for delete to authenticated
  using (can_edit_project(project_id));

alter table public.locations enable row level security;

drop policy if exists locations_select on public.locations;
create policy locations_select on public.locations
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists locations_insert on public.locations;
create policy locations_insert on public.locations
  for insert to authenticated
  with check (can_edit_project(project_id));

drop policy if exists locations_update on public.locations;
create policy locations_update on public.locations
  for update to authenticated
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id));

drop policy if exists locations_delete on public.locations;
create policy locations_delete on public.locations
  for delete to authenticated
  using (can_edit_project(project_id));

alter table public.contacts enable row level security;

drop policy if exists contacts_select on public.contacts;
create policy contacts_select on public.contacts
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists contacts_insert on public.contacts;
create policy contacts_insert on public.contacts
  for insert to authenticated
  with check (can_edit_project(project_id));

drop policy if exists contacts_update on public.contacts;
create policy contacts_update on public.contacts
  for update to authenticated
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id));

drop policy if exists contacts_delete on public.contacts;
create policy contacts_delete on public.contacts
  for delete to authenticated
  using (can_edit_project(project_id));

alter table public.budget_items enable row level security;

drop policy if exists budget_items_select on public.budget_items;
create policy budget_items_select on public.budget_items
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists budget_items_insert on public.budget_items;
create policy budget_items_insert on public.budget_items
  for insert to authenticated
  with check (can_edit_project(project_id));

drop policy if exists budget_items_update on public.budget_items;
create policy budget_items_update on public.budget_items
  for update to authenticated
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id));

drop policy if exists budget_items_delete on public.budget_items;
create policy budget_items_delete on public.budget_items
  for delete to authenticated
  using (can_edit_project(project_id));

alter table public.moodboards enable row level security;

drop policy if exists moodboards_select on public.moodboards;
create policy moodboards_select on public.moodboards
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists moodboards_insert on public.moodboards;
create policy moodboards_insert on public.moodboards
  for insert to authenticated
  with check (can_edit_project(project_id));

drop policy if exists moodboards_update on public.moodboards;
create policy moodboards_update on public.moodboards
  for update to authenticated
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id));

drop policy if exists moodboards_delete on public.moodboards;
create policy moodboards_delete on public.moodboards
  for delete to authenticated
  using (can_edit_project(project_id));

alter table public.tasks enable row level security;

drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks
  for insert to authenticated
  with check (can_edit_project(project_id));

drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks
  for update to authenticated
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id));

drop policy if exists tasks_delete on public.tasks;
create policy tasks_delete on public.tasks
  for delete to authenticated
  using (can_edit_project(project_id));

-- ── Tables that also point at a row in another table ─────────────────────
-- project_id alone is not enough: a writer could attach their own scene to
-- someone else's shoot day. Each policy re-checks the pointed-at row.

alter table public.shoot_days enable row level security;

drop policy if exists shoot_days_select on public.shoot_days;
create policy shoot_days_select on public.shoot_days
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists shoot_days_insert on public.shoot_days;
create policy shoot_days_insert on public.shoot_days
  for insert to authenticated
  with check (
    can_edit_project(project_id)
    and (primary_location_id is null or project_id = location_of(primary_location_id))
  );

drop policy if exists shoot_days_update on public.shoot_days;
create policy shoot_days_update on public.shoot_days
  for update to authenticated
  using (can_edit_project(project_id))
  with check (
    can_edit_project(project_id)
    and (primary_location_id is null or project_id = location_of(primary_location_id))
  );

drop policy if exists shoot_days_delete on public.shoot_days;
create policy shoot_days_delete on public.shoot_days
  for delete to authenticated
  using (can_edit_project(project_id));

alter table public.scenes enable row level security;

drop policy if exists scenes_select on public.scenes;
create policy scenes_select on public.scenes
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists scenes_insert on public.scenes;
create policy scenes_insert on public.scenes
  for insert to authenticated
  with check (
    can_edit_project(project_id)
    and (shoot_day_id is null or project_id = day_of(shoot_day_id))
  );

drop policy if exists scenes_update on public.scenes;
create policy scenes_update on public.scenes
  for update to authenticated
  using (can_edit_project(project_id))
  with check (
    can_edit_project(project_id)
    and (shoot_day_id is null or project_id = day_of(shoot_day_id))
  );

drop policy if exists scenes_delete on public.scenes;
create policy scenes_delete on public.scenes
  for delete to authenticated
  using (can_edit_project(project_id));

alter table public.script_elements enable row level security;

drop policy if exists script_elements_select on public.script_elements;
create policy script_elements_select on public.script_elements
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists script_elements_insert on public.script_elements;
create policy script_elements_insert on public.script_elements
  for insert to authenticated
  with check (can_edit_project(project_id) and project_id = scene_of(scene_id));

drop policy if exists script_elements_update on public.script_elements;
create policy script_elements_update on public.script_elements
  for update to authenticated
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id) and project_id = scene_of(scene_id));

drop policy if exists script_elements_delete on public.script_elements;
create policy script_elements_delete on public.script_elements
  for delete to authenticated
  using (can_edit_project(project_id));

alter table public.shots enable row level security;

drop policy if exists shots_select on public.shots;
create policy shots_select on public.shots
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists shots_insert on public.shots;
create policy shots_insert on public.shots
  for insert to authenticated
  with check (can_edit_project(project_id) and project_id = scene_of(scene_id));

drop policy if exists shots_update on public.shots;
create policy shots_update on public.shots
  for update to authenticated
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id) and project_id = scene_of(scene_id));

drop policy if exists shots_delete on public.shots;
create policy shots_delete on public.shots
  for delete to authenticated
  using (can_edit_project(project_id));

alter table public.schedule_banners enable row level security;

drop policy if exists schedule_banners_select on public.schedule_banners;
create policy schedule_banners_select on public.schedule_banners
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists schedule_banners_insert on public.schedule_banners;
create policy schedule_banners_insert on public.schedule_banners
  for insert to authenticated
  with check (can_edit_project(project_id) and project_id = day_of(shoot_day_id));

drop policy if exists schedule_banners_update on public.schedule_banners;
create policy schedule_banners_update on public.schedule_banners
  for update to authenticated
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id) and project_id = day_of(shoot_day_id));

drop policy if exists schedule_banners_delete on public.schedule_banners;
create policy schedule_banners_delete on public.schedule_banners
  for delete to authenticated
  using (can_edit_project(project_id));

alter table public.day_call_times enable row level security;

drop policy if exists day_call_times_select on public.day_call_times;
create policy day_call_times_select on public.day_call_times
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists day_call_times_insert on public.day_call_times;
create policy day_call_times_insert on public.day_call_times
  for insert to authenticated
  with check (
    can_edit_project(project_id)
    and project_id = day_of(shoot_day_id)
    and project_id = contact_of(contact_id)
  );

drop policy if exists day_call_times_update on public.day_call_times;
create policy day_call_times_update on public.day_call_times
  for update to authenticated
  using (can_edit_project(project_id))
  with check (
    can_edit_project(project_id)
    and project_id = day_of(shoot_day_id)
    and project_id = contact_of(contact_id)
  );

drop policy if exists day_call_times_delete on public.day_call_times;
create policy day_call_times_delete on public.day_call_times
  for delete to authenticated
  using (can_edit_project(project_id));

alter table public.takes enable row level security;

drop policy if exists takes_select on public.takes;
create policy takes_select on public.takes
  for select to authenticated
  using (can_view_project(project_id));

drop policy if exists takes_insert on public.takes;
create policy takes_insert on public.takes
  for insert to authenticated
  with check (can_edit_project(project_id) and project_id = shot_of(shot_id));

drop policy if exists takes_update on public.takes;
create policy takes_update on public.takes
  for update to authenticated
  using (can_edit_project(project_id))
  with check (can_edit_project(project_id) and project_id = shot_of(shot_id));

drop policy if exists takes_delete on public.takes;
create policy takes_delete on public.takes
  for delete to authenticated
  using (can_edit_project(project_id));

-- ── activity_notifications ───────────────────────────────────────────────
-- Written by the edge functions (service role bypasses RLS); the browser reads
-- them and marks them read. A log the browser can rewrite is not a log, so
-- every column except is_read has to come back unchanged.

alter table public.activity_notifications enable row level security;

drop policy if exists activity_notifications_select on public.activity_notifications;
create policy activity_notifications_select on public.activity_notifications
  for select to authenticated
  using (can_view_project(project_id));

create or replace function public.guard_activity_immutable() returns trigger
language plpgsql as $$
begin
  if new.project_id is distinct from old.project_id
     or new.actor_id is distinct from old.actor_id
     or new.actor_email is distinct from old.actor_email
     or new.event_type is distinct from old.event_type
     or new.title is distinct from old.title
     or new.description is distinct from old.description
     or new.metadata is distinct from old.metadata
     or new.created_at is distinct from old.created_at then
    raise exception 'activity notification fields are immutable';
  end if;
  return new;
end $$;

drop trigger if exists trg_guard_activity_immutable on public.activity_notifications;
create trigger trg_guard_activity_immutable
  before update on public.activity_notifications
  for each row execute function public.guard_activity_immutable();

drop policy if exists activity_notifications_update on public.activity_notifications;
create policy activity_notifications_update on public.activity_notifications
  for update to authenticated
  using (can_view_project(project_id))
  with check (can_view_project(project_id));

-- ── Realtime ─────────────────────────────────────────────────────────────
-- Unchanged columns are only sent in UPDATE events when the replica identity
-- is full, and a filter on project_id needs that column present.
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array[
    'projects', 'scripts', 'scenes', 'script_elements', 'shots', 'shoot_days',
    'schedule_banners', 'locations', 'contacts', 'day_call_times',
    'budget_items', 'moodboards', 'tasks', 'takes', 'activity_notifications'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
    execute format('alter table public.%I replica identity full', t);
  end loop;
end $$;
