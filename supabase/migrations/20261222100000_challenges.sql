-- Step 140: the yearly fitness challenges. challenge_level holds a person's targets (three per test, seven tests); challenge_attempt
-- holds every attempt with the level the person says they reached. No bodyweight or height is stored. Both are private to the person.
-- Ids of level rows are person:test:level, so two phones cannot create the same level twice.
-- Additive: no existing table or column changes.

create table public.challenge_attempt (
  id          text primary key,
  person_id   text not null references public.person (id) on delete cascade,
  test_id     text not null check (test_id in ('broad-jump', 'pull-ups', 'bench-press', 'trap-bar-deadlift', 'farmers-carry', 'run-800m', 'plank')),
  day         date not null,
  result      numeric not null check (result >= 0),   -- jump cm, reps, deadlift kg, carry m, times seconds
  reps        numeric check (reps >= 0),
  load_kg     numeric check (load_kg >= 0),
  level       smallint not null check (level between 0 and 3),
  note        text,
  updated_at  timestamptz not null default now()
);
create index challenge_attempt_person_day on public.challenge_attempt (person_id, day);

create table public.challenge_level (
  id          text primary key,                        -- person:test:level
  person_id   text not null references public.person (id) on delete cascade,
  test_id     text not null check (test_id in ('broad-jump', 'pull-ups', 'bench-press', 'trap-bar-deadlift', 'farmers-carry', 'run-800m', 'plank')),
  level       smallint not null check (level between 1 and 3),
  target      numeric not null check (target >= 0),
  strict      boolean not null default false,          -- true = "more than" / "under"
  updated_at  timestamptz not null default now(),
  unique (person_id, test_id, level)
);

create trigger touch before update on public.challenge_attempt for each row execute function app.touch();
create trigger touch before update on public.challenge_level for each row execute function app.touch();

alter table public.challenge_attempt enable row level security;
create policy challenge_attempt_select on public.challenge_attempt for select to authenticated using (person_id = app.my_person_id());
create policy challenge_attempt_insert on public.challenge_attempt for insert to authenticated with check (person_id = app.my_person_id());
create policy challenge_attempt_update on public.challenge_attempt for update to authenticated
  using (person_id = app.my_person_id()) with check (person_id = app.my_person_id());
create policy challenge_attempt_delete on public.challenge_attempt for delete to authenticated using (person_id = app.my_person_id());

alter table public.challenge_level enable row level security;
create policy challenge_level_select on public.challenge_level for select to authenticated using (person_id = app.my_person_id());
create policy challenge_level_insert on public.challenge_level for insert to authenticated with check (person_id = app.my_person_id());
create policy challenge_level_update on public.challenge_level for update to authenticated
  using (person_id = app.my_person_id()) with check (person_id = app.my_person_id());
create policy challenge_level_delete on public.challenge_level for delete to authenticated using (person_id = app.my_person_id());

revoke all on public.challenge_attempt from anon;
revoke all on public.challenge_level from anon;
grant select, insert, update, delete on public.challenge_attempt to authenticated;
grant select, insert, update, delete on public.challenge_level to authenticated;

-- deletes are remembered for sync like the other private rows
create trigger record_delete after delete on public.challenge_attempt for each row execute function app.record_delete('id');
create trigger clear_delete  after insert on public.challenge_attempt for each row execute function app.clear_delete('id');
create trigger record_delete after delete on public.challenge_level for each row execute function app.record_delete('id');
create trigger clear_delete  after insert on public.challenge_level for each row execute function app.clear_delete('id');
