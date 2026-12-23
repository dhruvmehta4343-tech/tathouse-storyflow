-- Seed: ONE deletable tutorial project walking through TAT StudioFlow.
-- Delete it anytime from the Home tab once you are comfortable with the app.

insert into projects (id, title, client_or_brand, director, producer, dp, status, currency_symbol, created_at) values
  (1, 'TAT StudioFlow Tutorial (Delete Anytime)', 'TAThouse', 'Dhruv Mehta', 'TAThouse Producer', 'DOP (Optional)', 'Pre-Production', '₹', now());
select setval('projects_id_seq', 1);

insert into locations (id, project_id, name, address, maps_link, contact_person, contact_phone, permit_status, power_availability, parking_info, sound_notes, photos_json) values
  (1, 1, 'Sample Studio Location (Bandra West)', 'Bandra West, Mumbai, Maharashtra', 'https://www.google.com/maps/search/?api=1&query=Bandra+West+Mumbai', 'Location Contact', '', 'Approved', 'Standard studio power', 'Basecamp parking near entrance', 'Paste any Google Maps link in Quick Call Sheet to auto-fetch weather & hospital.', '[]');
select setval('locations_id_seq', 1);

insert into shoot_days (id, project_id, day_number, shoot_date, general_call_time, first_shot_time, est_wrap_time, primary_location_id, sunrise_time, sunset_time, weather_summary, nearest_hospital_name, nearest_hospital_address, parking_notes, safety_notes) values
  (1, 1, 1, (current_date + interval '1 day')::date, '07:00', '09:00', '19:00', 1, '07:08', '18:07', 'Clear · 31°/21°C · 0% rain (sample)', 'Use Quick Call Sheet to auto-fetch nearest hospital', 'Paste a Maps link or address to update automatically', 'Edit parking & basecamp notes directly in Call Sheets.', 'This is a tutorial day. Delete this project anytime from Home.');
select setval('shoot_days_id_seq', 1);

insert into scenes (id, project_id, scene_number, int_ext, location_name, day_night, synopsis, page_eighths, estimated_minutes, shoot_day_id, sort_order) values
  (1, 1, 1, 'INT', 'Tutorial Walkthrough', 'DAY', 'Optional sample scene — you do NOT need scenes to make a Quick Call Sheet.', 4, 15, 1, 1),
  (2, 1, 2, 'EXT', 'Brand Product Hero', 'DUSK', 'Optional second scene to preview Stripboard drag-and-drop scheduling.', 4, 15, null, 2);
select setval('scenes_id_seq', 2);

insert into scripts (id, project_id, title, version_label, revision_color, blocks_json, updated_at) values
  (1, 1, 'Welcome to TAT StudioFlow (Tutorial)', 'v1', 'White', '[
    {"id":"t1","type":"Scene Heading","content":"INT. TAT STUDIOFLOW HOME - DAY"},
    {"id":"t2","type":"Action","content":"Welcome! Use the Home tab for recent Call Sheets, Quotations, and Updates. Tap + Quick Add from anywhere (especially on your phone) to build a 5-minute Call Sheet or PDF Quotation."},
    {"id":"t3","type":"Action","content":"Scenes and scripts are completely optional. When you are ready to start real work, delete this tutorial project from the Home tab."}
  ]'::jsonb, now());
select setval('scripts_id_seq', 1);

insert into script_elements (id, scene_id, category, name, quantity, notes) values
  (1, 1, 'Props', 'Product Sample Box', 1, 'Optional breakdown element example'),
  (2, 1, 'Special Equipment', 'Camera + Lens Kit', 1, 'Shown automatically on Call Sheets when attached');
select setval('script_elements_id_seq', 2);

insert into shots (id, project_id, scene_id, shot_number, shot_size, shot_angle, camera_movement, lens, frame_rate, aspect_ratio, description, lighting_equipment, estimated_mins, completed, sort_order) values
  (1, 1, 1, '1A', 'WS', 'Eye-level', 'Static', '35mm', '24 fps', '16:9', 'Establishing tutorial frame — click to edit or switch to Storyboard view.', 'Key light + negative fill', 15, false, 1),
  (2, 1, 2, '2A', 'CU', 'Low', 'Push-in', '50mm', '24 fps', '9:16', 'Vertical social cutdown example for Reels / Shorts.', 'Soft bounce', 15, false, 2);
select setval('shots_id_seq', 2);

insert into schedule_banners (id, project_id, shoot_day_id, label, duration_mins, kind, sort_order) values
  (1, 1, 1, 'Lunch Break', 45, 'break', 2);
select setval('schedule_banners_id_seq', 1);

insert into contacts (id, project_id, name, role, department, cast_id_number, character_name, email, phone, day_rate, status, notes) values
  (1, 1, 'Dhruv Mehta', 'Admin / Director', 'Direction', null, '-', 'dhruvmehta4343@gmail.com', '', 0.00, 'Confirmed', 'Primary Admin account (all permissions enabled).');
select setval('contacts_id_seq', 1);

insert into day_call_times (id, shoot_day_id, contact_id, pickup_time, makeup_wardrobe_time, set_call_time, notes) values
  (1, 1, 1, '06:30', '', '07:00', 'Sample call time — edit in Crew & Talent.');
select setval('day_call_times_id_seq', 1);

insert into budget_items (id, project_id, department, line_item, estimated_qty, unit_type, unit_rate, actual_spent, vendor_or_payee, status) values
  (1, 1, 'Crew', 'Direction & Production (Sample)', 1, 'Flat', 25000.00, 0.00, 'TAThouse', 'Estimated'),
  (2, 1, 'Camera & Lighting', 'Camera & Lighting Package (Sample)', 1, 'Day', 18000.00, 0.00, 'Rental Vendor', 'Estimated');
select setval('budget_items_id_seq', 2);

insert into moodboards (id, project_id, board_title, category, items_json) values
  (1, 1, 'Tutorial Lookbook', 'Visual Tone', '[
    {"id":"m1","caption":"Sample color reference — click a swatch to copy its hex","color_hex":"#F59E0B","tags":"amber,brand,tat","aspect":"16x9"}
  ]'::jsonb);
select setval('moodboards_id_seq', 1);

insert into tasks (id, project_id, title, department, assigned_to, due_date, priority, status, completed) values
  (1, 1, 'Try + Quick Add → Quick Call Sheet (auto-fetches weather & hospital)', 'Production', 'Dhruv Mehta', (current_date + interval '1 day')::date, 'High', 'Pre-Production', false),
  (2, 1, 'Try + Quick Add → New Quotation / Bill PDF (import budget lines)', 'Production', 'Dhruv Mehta', (current_date + interval '2 days')::date, 'Medium', 'Pre-Production', false),
  (3, 1, 'Delete this tutorial project from Home when ready', 'Production', 'Dhruv Mehta', (current_date + interval '7 days')::date, 'Low', 'Development', false);
select setval('tasks_id_seq', 3);

insert into takes (id, project_id, shot_id, take_number, camera_roll, sound_roll, status, notes, created_at) values
  (1, 1, 1, 1, 'A001', 'S001', 'Circle / Print', 'Sample continuity log entry.', now());
select setval('takes_id_seq', 1);
