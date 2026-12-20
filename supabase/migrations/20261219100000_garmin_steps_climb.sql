-- Step 131: what the watch recorded besides heart rate: steps, metres climbed, moving time and the place name. Each is optional and
-- blank for activities saved earlier (a later Garmin import fills them in). Additive: no existing column, policy or trigger changes.

alter table public.garmin_activity
  add column steps    integer check (steps >= 0),
  add column climb_m  numeric check (climb_m >= 0),
  add column moving_s numeric check (moving_s >= 0),
  add column location text;
