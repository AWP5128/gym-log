-- Step 138: the watch's totals for each day (steps, distance, floors, active calories, intensity minutes, resting heart rate, HRV, endurance
-- score), for the Daily report. One row per person per day, private to the person who wore the watch. Every figure may be blank (a watch
-- without HRV, a day with no reading). Ids start with the person ("awp:day:2026-12-20"), like the other private rows.
-- Additive: no existing table or column changes.

create table public.garmin_day (
  id            text primary key,                 -- person:day:YYYY-MM-DD
  person_id     text not null references public.person (id) on delete cascade,
  day           date not null,
  steps         integer check (steps >= 0),
  distance_m    numeric check (distance_m >= 0),
  floors        numeric check (floors >= 0),
  active_kcal   numeric check (active_kcal >= 0),
  intensity_min numeric check (intensity_min >= 0),
  resting_hr    numeric check (resting_hr >= 0),
  hrv           numeric check (hrv >= 0),
  endurance     numeric check (endurance >= 0),
  updated_at    timestamptz not null default now(),
  unique (person_id, day)
);
create index garmin_day_person_day on public.garmin_day (person_id, day);

create trigger touch before update on public.garmin_day for each row execute function app.touch();

alter table public.garmin_day enable row level security;
create policy garmin_day_select on public.garmin_day for select to authenticated using (person_id = app.my_person_id());
create policy garmin_day_insert on public.garmin_day for insert to authenticated with check (person_id = app.my_person_id());
create policy garmin_day_update on public.garmin_day for update to authenticated
  using (person_id = app.my_person_id()) with check (person_id = app.my_person_id());
create policy garmin_day_delete on public.garmin_day for delete to authenticated using (person_id = app.my_person_id());

revoke all on public.garmin_day from anon;
grant select, insert, update, delete on public.garmin_day to authenticated;

-- deletes are remembered for sync like the other private rows
create trigger record_delete after delete on public.garmin_day for each row execute function app.record_delete('id');
create trigger clear_delete  after insert on public.garmin_day for each row execute function app.clear_delete('id');
