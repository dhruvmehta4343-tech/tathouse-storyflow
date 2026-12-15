-- Seed: one complete sample project so every module works out of the box.
-- All copy is original sample text; storyboard frames are procedural (no image_url).

insert into projects (id, title, client_or_brand, director, producer, dp, status, currency_symbol, created_at) values
  (1, 'Neon Pulse - Commercial Campaign', 'Vantablack Audio', 'M. Okafor', 'R. Delgado', 'J. Lindqvist', 'Production', '₹', now() - interval '24 days'),
  (2, 'Salt Road - Narrative Short', 'Self-financed', 'A. Ferreira', 'A. Ferreira', 'T. Marsh', 'Pre-Production', '₹', now() - interval '6 days');
select setval('projects_id_seq', 2);

insert into locations (id, project_id, name, address, maps_link, contact_person, contact_phone, permit_status, power_availability, parking_info, sound_notes, photos_json) values
  (1, 1, 'Rooftop Landing Pad, Meridian Tower', '410 Meridian Ave, Central District', 'https://maps.google.com/?q=410+Meridian+Ave', 'Dana Whitlock (Building Mgr)', '+1 555 0142', 'Approved', '2 x 20A circuits + generator tie-in', 'Lot B, 18 spaces, gate code 4417', 'Wind hiss above 12 m/s; HVAC hum 60Hz on the north wall', '[]'),
  (2, 1, 'Sublevel Loading Dock', '410 Meridian Ave, service entrance', 'https://maps.google.com/?q=Meridian+Ave+loading+dock', 'Ray Oconner (Facilities)', '+1 555 0177', 'Pending', 'House 3-phase in bay 3', 'Street along Depot Ln, 2-hour limit', 'Rolling shutter noise every ~20 min, freight elevator tone', '[]');
select setval('locations_id_seq', 2);

insert into shoot_days (id, project_id, day_number, shoot_date, general_call_time, first_shot_time, est_wrap_time, primary_location_id, sunrise_time, sunset_time, weather_summary, nearest_hospital_name, nearest_hospital_address, parking_notes, safety_notes) values
  (1, 1, 1, (current_date + interval '3 days')::date, '07:00', '09:30', '19:00', 1, '06:41', '17:52', 'Clear, 14 C, wind 10 km/h NW', 'Central General ER', '88 Harrow St', 'Unit base in Lot B. Crew park street-side on Meridian Ave after 18:00.', 'Rooftop edge marked with taping. Harness required beyond the 2 m line. No drone flight without cleared airspace permit.'),
  (2, 1, 2, (current_date + interval '4 days')::date, '08:00', '10:00', '20:30', 2, '06:41', '17:53', 'Overcast, 11 C, light rain after 18:00', 'Central General ER', '88 Harrow St', 'Unit base in bay 3. Dock closed to traffic 09:00-17:00.', 'Wet floor signage on dock ramp. Cable ramps over all dock runs.');
select setval('shoot_days_id_seq', 2);

insert into scenes (id, project_id, scene_number, int_ext, location_name, day_night, synopsis, page_eighths, estimated_minutes, shoot_day_id, sort_order) values
  (1, 1, 1, 'EXT', 'Rooftop Landing Pad', 'DUSK', 'Hero walks the rooftop edge at dusk, city glow behind, product reveal on the horizon.', 8, 22, 1, 1),
  (2, 1, 2, 'INT', 'Rooftop Landing Pad - Staging', 'NIGHT', 'Hero opens the case; the headphones come to life as the first pulse of light hits.', 12, 30, 1, 2),
  (3, 1, 3, 'INT-EXT', 'Sublevel Loading Dock', 'DAY', 'Crew-in mirror sequence: the dock becomes the stage, extras move through in rhythm.', 16, 45, 2, 1),
  (4, 1, 4, 'EXT', 'Sublevel Loading Dock', 'NIGHT', 'Closing hero beat: full pulse grid lights the dock, brand card over black.', 8, 20, 2, 2),
  (5, 1, 5, 'EXT', 'Rooftop Landing Pad', 'DAWN', 'Alternate dawn version of the opening, held as coverage insurance.', 4, 12, null, 3);
select setval('scenes_id_seq', 5);

insert into scripts (id, project_id, title, version_label, revision_color, blocks_json, updated_at) values
  (1, 1, 'Neon Pulse - 60s Commercial', 'v3', 'Yellow', '[
    {"id":"b1","type":"Scene Heading","content":"EXT. ROOFTOP LANDING PAD - DUSK"},
    {"id":"b2","type":"Action","content":"Wind moves across the rooftop edge. HERO (30s, charcoal technical jacket) walks the taped line, city glow humming behind her."},
    {"id":"b3","type":"Action","content":"A single NEON PULSE crosses the skyline. She stops. Listens."},
    {"id":"b4","type":"Character","content":"HERO"},
    {"id":"b5","type":"Parenthetical","content":"(quiet, almost to herself)"},
    {"id":"b6","type":"Dialogue","content":"You hear it before you see it."},
    {"id":"b7","type":"Transition","content":"CUT TO:"},
    {"id":"b8","type":"Scene Heading","content":"INT. ROOFTOP STAGING - NIGHT"},
    {"id":"b9","type":"Action","content":"The HARD CASE sits on a concrete plinth. Two SOUND ENGINEERS rig a mic boom overhead."},
    {"id":"b10","type":"Action","content":"She lifts the lid. The HEADPHONES lift on a hidden wire, first light pulse running through the band."},
    {"id":"b11","type":"Character","content":"HERO"},
    {"id":"b12","type":"Dialogue","content":"Silence, then everything."},
    {"id":"b13","type":"Transition","content":"SMASH CUT TO:"},
    {"id":"b14","type":"Scene Heading","content":"INT-EXT. SUBLEVEL LOADING DOCK - DAY"},
    {"id":"b15","type":"Action","content":"The dock is a stage. EXTRAS in workwear move through the bay in step. A SUPPLY TRUCK idles at the ramp."},
    {"id":"b16","type":"Action","content":"The CAMERA tracks backwards through the crowd. BARRIERS and light stands build behind them."},
    {"id":"b17","type":"Scene Heading","content":"EXT. SUBLEVEL LOADING DOCK - NIGHT"},
    {"id":"b18","type":"Action","content":"The full PULSE GRID comes up across the dock wall. Hero walks out through it. Hold on the brand card over black."}
  ]'::jsonb, now() - interval '3 days');
select setval('scripts_id_seq', 1);

insert into script_elements (id, project_id, scene_id, category, name, quantity, notes) values
  (1, 1, 1, 'Cast', 'Hero', 1, 'Lead. Two jacket changes across the day.'),
  (2, 1, 1, 'Wardrobe', 'Charcoal technical jacket', 2, 'One clean duplicate for the rain cover.'),
  (3, 1, 1, 'Special Equipment', 'Harness + edge taping', 2, 'Rooftop safety line, 2 m marked zone.'),
  (4, 1, 2, 'Props', 'Hard case', 1, 'Custom foam interior, latch must open one-handed.'),
  (5, 1, 2, 'Props', 'Headphones (hero product)', 2, 'A beauty unit, B for the wire rig.'),
  (6, 1, 2, 'Special Equipment', 'Hidden wire rig + winch', 1, 'Product lift, 1.4 m rise over 3 s.'),
  (7, 1, 2, 'Sound/Music', 'Boom mic + blimp', 2, 'Overhead rig, quiet winch required.'),
  (8, 1, 3, 'Background/Extras', 'Dock workers', 14, 'Union day rate, step-ordered blocking.'),
  (9, 1, 3, 'Vehicles', 'Supply truck', 1, 'Idle only, driver on standby.'),
  (10, 1, 3, 'Set Dressing', 'Barriers, light stands, crates', 20, 'Practical dressing for the mirror tracking shot.'),
  (11, 1, 4, 'VFX', 'Pulse grid wall plate', 1, 'CG light pass composited over the practical wall.'),
  (12, 1, 4, 'Hair/Makeup', 'Hero touch-up kit', 1, 'Anti-shine for the grid pass, 4 changes.'),
  (13, 1, 5, 'Cast', 'Hero (dawn alt)', 1, 'Insurance coverage only, no dialogue.');
select setval('script_elements_id_seq', 13);

insert into shots (id, project_id, scene_id, shot_number, shot_size, angle, movement, lens, frame_rate, aspect_ratio, equipment_notes, description, lighting_setup, image_url, estimated_mins, completed, sort_order) values
  (1, 1, 1, '1A', 'WS', 'Eye Level', 'Dolly', '35mm', '24fps', '16:9', 'Dolly track 6 m, laid on the taped line', 'Hero walks the edge, skyline behind', 'Practical city glow + 1x 4K LED rim from camera left', '', 25, true, 1),
  (2, 1, 1, '1B', 'MWS', 'Low', 'Track', '40mm', '24fps', '16:9', 'Low track on skid board', 'Low follow through the pulse sweep', 'Backlit haze, pulse via programmed tube bank', '', 20, true, 2),
  (3, 1, 1, '1C', 'CU', 'Eye Level', 'Static', '85mm', '24fps', '16:9', 'Tripod, matte box full', 'Hero reaction as the pulse crosses', 'Soft key 60 degree camera right, negative fill left', '', 15, false, 3),
  (4, 1, 2, '2A', 'MCU', 'Eye Level', 'Pan', '50mm', '24fps', '16:9', 'Pan head on sticks', 'Case on plinth, hero enters frame', 'Top light + edge bounce off concrete', '', 20, true, 4),
  (5, 1, 2, '2B', 'ECU', 'Overhead', 'Static', '100mm macro', '60fps', '16:9', 'Overhead rig above plinth', 'Lid opens, headphones revealed', 'Two pinpoint LEDs, black wrap to kill spill', '', 30, false, 5),
  (6, 1, 2, '2C', 'MS', 'Low', 'Crane/Jib', '35mm', '24fps', '16:9', 'Jib 2.5 m rise, winch synced', 'Product lift reveal', 'Pulse practical through the band, ambient bounce', '', 40, false, 6),
  (7, 1, 3, '3A', 'WS', 'Eye Level', 'Track', '27mm', '24fps', '16:9', 'Back track on dolly, extras cleared path', 'Mirror tracking through the bay', 'Dock house lights rigged to 40%, 2x bounce units', '', 35, true, 7),
  (8, 1, 3, '3B', 'OTS', 'Eye Level', 'Handheld', '35mm', '24fps', '16:9', 'Handheld, shoulder rig', 'Over-shoulder of hero into the crowd', 'Practical dock practicals only', '', 20, false, 8),
  (9, 1, 3, '3C', 'Insert', 'High', 'Static', '50mm', '24fps', '16:9', 'High mount on crate stack', 'Supply truck wheel, barrier detail', 'Small LED panel, warm gel', '', 12, false, 9),
  (10, 1, 4, '4A', 'WS', 'Eye Level', 'Steadicam', '40mm', '24fps', '16:9', 'Steadicam, wet ramps laid over cable runs', 'Hero walks out through the pulse grid', 'CG grid plate with practical strobe pass', '', 45, false, 10);
select setval('shots_id_seq', 10);

insert into schedule_banners (id, project_id, shoot_day_id, banner_type, label, duration_mins, sort_order) values
  (1, 1, 1, 'Meal Break', 'Lunch - 30 min from wrap of Scene 2', 30, 2),
  (2, 1, 1, 'Company Move', 'Rooftop to Sublevel Dock', 45, 3),
  (3, 1, 2, 'Meal Break', 'Dinner - hot meal bay 3', 45, 2);
select setval('schedule_banners_id_seq', 3);

insert into contacts (id, project_id, name, role, department, cast_id_number, character_name, email, phone, day_rate, status, notes) values
  (1, 1, 'Imani Rowe', 'Hero', 'Cast', 1, 'Hero', 'imani.rowe@samplemail.com', '+1 555 0231', 950.00, 'Confirmed', 'Two jacket changes. No shots after 20:00 per agreement.'),
  (2, 1, 'Kailen Cruz', 'Dock Foreman', 'Cast', 2, 'Foreman', 'kailen.cruz@samplemail.com', '+1 555 0244', 420.00, 'Confirmed', 'Line in Scene 3 only.'),
  (3, 1, 'Noor Haddad', 'Runner / Stand-in', 'Talent/Influencer', 3, '-', 'noor.haddad@samplemail.com', '+1 555 0259', 210.00, 'Hold', 'Lighting reference stand-in for rooftop.'),
  (4, 1, 'Marta Okafor', 'Director', 'Direction', null, '-', 'm.okafor@storyflow.example', '+1 555 0101', 0.00, 'Confirmed', ''),
  (5, 1, 'Johan Lindqvist', 'Director of Photography', 'Camera', null, '-', 'j.lindqvist@storyflow.example', '+1 555 0102', 0.00, 'Confirmed', 'Owns the pulse grid lighting plan.'),
  (6, 1, 'Priya Raman', '1st AD', 'Production', null, '-', 'p.raman@storyflow.example', '+1 555 0103', 0.00, 'Confirmed', 'Runs call sheets and sides.'),
  (7, 1, 'Sam Oyelaran', 'Gaffer', 'Lighting/Grip', null, '-', 's.oyelaran@storyflow.example', '+1 555 0104', 540.00, 'Confirmed', ''),
  (8, 1, 'Tomas Marsh', 'Sound Recordist', 'Sound', null, '-', 't.marsh@storyflow.example', '+1 555 0105', 480.00, 'Confirmed', 'Boom plus 2 lavs on hero.'),
  (9, 1, 'Elke Vandermeer', 'Script Supervisor', 'Production', null, '-', 'e.vandermeer@storyflow.example', '+1 555 0106', 410.00, 'Confirmed', 'Owns continuity and takes log.'),
  (10, 1, 'Bruno Salgado', 'Client Creative Director', 'Client', null, '-', 'b.salgado@vantablack.example', '+1 555 0107', 0.00, 'Pending', 'Attending Day 1 only.');
select setval('contacts_id_seq', 10);

insert into day_call_times (id, shoot_day_id, contact_id, pickup_time, makeup_wardrobe_time, set_call_time, notes) values
  (1, 1, 1, '06:30', '07:15', '08:30', 'Pickup at hotel lobby'),
  (2, 1, 2, '', '08:00', '09:00', 'Roads from studio'),
  (3, 1, 3, '', '07:30', '08:30', 'Stand-in release after 11:00'),
  (4, 1, 4, '', '', '07:00', 'General call'),
  (5, 1, 5, '', '', '07:00', 'Pre-rig from 06:00'),
  (6, 1, 7, '', '', '06:30', 'Rig call'),
  (7, 1, 8, '', '', '08:00', ''),
  (8, 1, 9, '', '', '07:00', ''),
  (9, 2, 1, '07:15', '08:00', '09:00', 'Pickup at hotel lobby'),
  (10, 2, 2, '', '08:30', '09:30', ''),
  (11, 2, 5, '', '', '08:00', 'Pre-rig dock lights from 07:00'),
  (12, 2, 7, '', '', '07:30', 'Rig call, bay 3');
select setval('day_call_times_id_seq', 12);

insert into budget_items (id, project_id, department, line_item, estimated_qty, unit_type, unit_rate, actual_spent, vendor_or_payee, status) values
  (1, 1, 'Pre-Production', 'Location scout + tech scout', 2, 'Days', 350.00, 700.00, 'Internal crew', 'Paid'),
  (2, 1, 'Talent & Cast', 'Hero - shoot days', 2, 'Days', 950.00, 950.00, 'Imani Rowe', 'Approved'),
  (3, 1, 'Talent & Cast', 'Dock workers (extras)', 14, 'Units', 180.00, 0.00, 'Central Extras Bureau', 'Estimated'),
  (4, 1, 'Crew', '1st AD', 2, 'Days', 460.00, 460.00, 'Priya Raman', 'Approved'),
  (5, 1, 'Crew', 'Gaffer + 2 grips', 6, 'Days', 420.00, 840.00, 'Grip package', 'Paid'),
  (6, 1, 'Camera & Lighting', 'Camera package (body, lenses, dolly)', 2, 'Days', 1850.00, 1850.00, 'Meridian Rentals', 'Paid'),
  (7, 1, 'Camera & Lighting', 'Lighting package + pulse tube bank', 2, 'Days', 1400.00, 0.00, 'Meridian Rentals', 'Approved'),
  (8, 1, 'Camera & Lighting', 'Jib + operator', 1, 'Days', 900.00, 0.00, 'Apex Rigging', 'Estimated'),
  (9, 1, 'Locations & Permits', 'Rooftop location fee', 1, 'Flat', 2600.00, 2600.00, 'Meridian Tower', 'Paid'),
  (10, 1, 'Locations & Permits', 'Dock permit + traffic management', 1, 'Flat', 1150.00, 0.00, 'City Film Office', 'Approved'),
  (11, 1, 'Art/Props/Wardrobe', 'Hard case build + foam interior', 1, 'Flat', 780.00, 780.00, 'Shop Nine', 'Paid'),
  (12, 1, 'Art/Props/Wardrobe', 'Set dressing: barriers, crates, stands', 20, 'Units', 45.00, 0.00, 'Stockroom', 'Estimated'),
  (13, 1, 'Catering & Travel', 'Crew catering (2 units/day)', 4, 'Units', 220.00, 440.00, 'Depot Kitchen', 'Approved'),
  (14, 1, 'Catering & Travel', 'Unit transport + fuel', 2, 'Days', 160.00, 0.00, 'Internal', 'Estimated'),
  (15, 1, 'Post-Production', 'Edit, colour, VFX pulse pass', 1, 'Flat', 6400.00, 0.00, 'Frame & Frame', 'Estimated'),
  (16, 1, 'Post-Production', 'Sound mix + master', 1, 'Flat', 1900.00, 0.00, 'Low Road Audio', 'Estimated'),
  (17, 1, 'Contingency', 'Contingency (10%)', 1, 'Flat', 4200.00, 0.00, '-', 'Estimated'),
  (18, 2, 'Pre-Production', 'Script development pass', 1, 'Flat', 1200.00, 600.00, 'Self', 'Paid'),
  (19, 2, 'Crew', 'Producer / line (retainer)', 1, 'Days', 500.00, 0.00, 'Self', 'Estimated');
select setval('budget_items_id_seq', 19);

insert into moodboards (id, project_id, board_title, category, items_json) values
  (1, 1, 'Lighting & Cinematography', 'Lighting', '[
    {"id":"m1","image_url":"","caption":"Single hard rim against practical city glow","color_hex":"#F59E0B","tags":["rim","night","high contrast"]},
    {"id":"m2","image_url":"","caption":"Pulse tube bank sweeping the skyline","color_hex":"#10B981","tags":["practical","motion"]},
    {"id":"m3","image_url":"","caption":"Negative fill on the hero side of frame","color_hex":"#1B1F27","tags":["shadow"]},
    {"id":"m4","image_url":"","caption":"Dock house lights dimmed to 40 percent","color_hex":"#5B6472","tags":["practical","soft"]}
  ]'::jsonb),
  (2, 1, 'Wardrobe', 'Wardrobe', '[
    {"id":"m5","image_url":"","caption":"Charcoal technical jacket, matte finish","color_hex":"#2A2F3A","tags":["matte","layered"]},
    {"id":"m6","image_url":"","caption":"Amber accent band on the product strap","color_hex":"#F59E0B","tags":["brand accent"]}
  ]'::jsonb),
  (3, 1, 'Set & Props', 'Set Design', '[
    {"id":"m7","image_url":"","caption":"Concrete plinth, single object, no dressing","color_hex":"#8A93A3","tags":["minimal"]},
    {"id":"m8","image_url":"","caption":"Dock crates stacked as depth layers","color_hex":"#6B5134","tags":["texture"]},
    {"id":"m9","image_url":"","caption":"Barrier line running to vanishing point","color_hex":"#E4E7EC","tags":["leading line"]}
  ]'::jsonb),
  (4, 1, 'Colour Palette', 'Color Palette', '[
    {"id":"m10","image_url":"","caption":"Studio base","color_hex":"#0F1115","tags":["base"]},
    {"id":"m11","image_url":"","caption":"Elevated panel","color_hex":"#181B20","tags":["panel"]},
    {"id":"m12","image_url":"","caption":"Amber status","color_hex":"#F59E0B","tags":["accent"]},
    {"id":"m13","image_url":"","caption":"Emerald complete","color_hex":"#10B981","tags":["accent"]}
  ]'::jsonb);
select setval('moodboards_id_seq', 4);

insert into tasks (id, project_id, phase, title, assignee_name, due_date, priority, completed) values
  (1, 1, 'Development', 'Lock script v3 with client sign-off', 'Marta Okafor', current_date - 6, 'High', true),
  (2, 1, 'Development', 'Approve pulse VFX reference plates', 'Johan Lindqvist', current_date - 2, 'Medium', true),
  (3, 1, 'Pre-Production', 'Confirm rooftop permit renewal', 'Priya Raman', current_date + 1, 'High', false),
  (4, 1, 'Pre-Production', 'Book jib + operator for Day 1', 'Priya Raman', current_date + 1, 'High', false),
  (5, 1, 'Pre-Production', 'Extras casting call - 14 dock workers', 'Casting', current_date + 2, 'Medium', false),
  (6, 1, 'Pre-Production', 'Finalise hero wardrobe fittings', 'Elke Vandermeer', current_date, 'Medium', false),
  (7, 1, 'Shoot', 'Print call sheets - Day 1', 'Priya Raman', current_date + 3, 'High', false),
  (8, 1, 'Shoot', 'Daily continuity notes to post', 'Elke Vandermeer', current_date + 3, 'Medium', false),
  (9, 1, 'Post-Production', 'Select takes reel for client review', 'Frame & Frame', current_date + 12, 'Medium', false),
  (10, 1, 'Post-Production', 'Colour pass on pulse grid shots', 'Frame & Frame', current_date + 16, 'Low', false),
  (11, 2, 'Development', 'Second draft notes pass', 'A. Ferreira', current_date + 4, 'High', false),
  (12, 2, 'Pre-Production', 'Shortlist three interior locations', 'A. Ferreira', current_date + 8, 'Medium', false);
select setval('tasks_id_seq', 12);

insert into takes (id, project_id, shot_id, take_number, camera_roll, audio_file, circled, notes) values
  (1, 1, 1, 1, 'A012_C003', 'NEON_D1_A012.wav', false, 'Walker crossed the tape line early.'),
  (2, 1, 1, 2, 'A012_C004', 'NEON_D1_A013.wav', true, 'Clean pass, held the pace.'),
  (3, 1, 2, 1, 'A012_C007', 'NEON_D1_A015.wav', true, 'Pulse sweep timed with the move.'),
  (4, 1, 4, 1, 'A013_C001', 'NEON_D1_A018.wav', true, 'Case opens on the first try.'),
  (5, 1, 7, 1, 'A014_C002', 'NEON_D2_A004.wav', false, 'Two extras broke step.'),
  (6, 1, 7, 2, 'A014_C004', 'NEON_D2_A006.wav', true, 'Step ordered, track clean.');
select setval('takes_id_seq', 6);
