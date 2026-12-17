-- Step 129a: circuits. A person's own list of exercises at a gym that they do in turn, then round again (the abs circuit, a home workout).
--   circuit          one per circuit: name and the number of rounds
--   circuit_exercise the exercises in order, with the reps planned for each round (a json list) and an optional weight
--   circuit_run      one go at a circuit on a day: paused or done, the seconds on the clock, and any cells left out ("exerciseRowId:round")
-- The sets done during a run are ordinary logged_set rows that point at the run (circuit_run_id, round), so bests and reports see them as any set.
-- Everything is private to the person. Removing a circuit removes its exercises and runs but KEEPS the sets that were logged (they stop pointing at the run).
-- Additive: nothing existing changes except two new optional columns on logged_set.

create table public.circuit (
  id         text primary key,
  person_id  text not null references public.person (id) on delete cascade,
  gym_id     text not null references public.gym (id) on delete cascade,
  name       text not null check (length(name) between 1 and 80),
  rounds     integer not null check (rounds between 1 and 10),
  updated_at timestamptz not null default now()
);
create index circuit_person_gym on public.circuit (person_id, gym_id);

create table public.circuit_exercise (
  id          text primary key,
  circuit_id  text not null references public.circuit (id) on delete cascade,
  person_id   text not null references public.person (id) on delete cascade,   -- kept on every row so the access rule is one simple check
  position    integer not null check (position >= 1),
  exercise_id text not null references public.exercise (id),
  reps        jsonb not null,                    -- [reps for round 1, round 2 ...]
  weight      numeric check (weight is null or weight >= 0),
  updated_at  timestamptz not null default now()
);
create index circuit_exercise_circuit on public.circuit_exercise (circuit_id);

create table public.circuit_run (
  id         text primary key,                   -- circuit id : date
  circuit_id text not null references public.circuit (id) on delete cascade,
  person_id  text not null references public.person (id) on delete cascade,
  date       date not null,
  status     text not null check (status in ('paused', 'done')),
  elapsed_s  numeric not null default 0 check (elapsed_s >= 0),
  skipped    jsonb,
  updated_at timestamptz not null default now(),
  unique (circuit_id, date)
);

alter table public.logged_set
  add column circuit_run_id text references public.circuit_run (id) on delete set null,
  add column round integer check (round >= 1);
create index logged_set_circuit_run on public.logged_set (circuit_run_id);

-- when a run goes (its circuit was removed), the set keeps its history but forgets the round too
create function app.clear_round() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.circuit_run_id is null and old.circuit_run_id is not null then new.round := null; end if;
  return new;
end $$;
create trigger clear_round before update on public.logged_set for each row execute function app.clear_round();

create trigger touch before update on public.circuit          for each row execute function app.touch();
create trigger touch before update on public.circuit_exercise for each row execute function app.touch();
create trigger touch before update on public.circuit_run      for each row execute function app.touch();

-- ---------- Who may see and change what: only the person, and only at a gym they are a member of ----------
create function app.owns_circuit(c text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.circuit where id = c and person_id = app.my_person_id())
$$;
create function app.owns_circuit_run(r text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.circuit_run where id = r and person_id = app.my_person_id())
$$;

alter table public.circuit          enable row level security;
alter table public.circuit_exercise enable row level security;
alter table public.circuit_run      enable row level security;

create policy circuit_select on public.circuit for select to authenticated using (person_id = app.my_person_id());
create policy circuit_insert on public.circuit for insert to authenticated
  with check (person_id = app.my_person_id() and app.is_gym_member(gym_id));
create policy circuit_update on public.circuit for update to authenticated
  using (person_id = app.my_person_id()) with check (person_id = app.my_person_id() and app.is_gym_member(gym_id));
create policy circuit_delete on public.circuit for delete to authenticated using (person_id = app.my_person_id());

create policy cex_select on public.circuit_exercise for select to authenticated using (person_id = app.my_person_id());
create policy cex_insert on public.circuit_exercise for insert to authenticated
  with check (person_id = app.my_person_id() and app.owns_circuit(circuit_id));
create policy cex_update on public.circuit_exercise for update to authenticated
  using (person_id = app.my_person_id()) with check (person_id = app.my_person_id() and app.owns_circuit(circuit_id));
create policy cex_delete on public.circuit_exercise for delete to authenticated using (person_id = app.my_person_id());

create policy crun_select on public.circuit_run for select to authenticated using (person_id = app.my_person_id());
create policy crun_insert on public.circuit_run for insert to authenticated
  with check (person_id = app.my_person_id() and app.owns_circuit(circuit_id));
create policy crun_update on public.circuit_run for update to authenticated
  using (person_id = app.my_person_id()) with check (person_id = app.my_person_id() and app.owns_circuit(circuit_id));
create policy crun_delete on public.circuit_run for delete to authenticated using (person_id = app.my_person_id());

-- a set may point at one of your own runs
drop policy set_insert on public.logged_set;
drop policy set_update on public.logged_set;
create policy set_insert on public.logged_set for insert to authenticated with check (
  person_id = app.my_person_id() and app.is_gym_member(gym_id)
  and (workout_exercise_id is null or app.owns_workout_exercise(workout_exercise_id))
  and (circuit_run_id is null or app.owns_circuit_run(circuit_run_id)));
create policy set_update on public.logged_set for update to authenticated
  using (person_id = app.my_person_id())
  with check (person_id = app.my_person_id() and app.is_gym_member(gym_id)
              and (workout_exercise_id is null or app.owns_workout_exercise(workout_exercise_id))
              and (circuit_run_id is null or app.owns_circuit_run(circuit_run_id)));

revoke all on public.circuit, public.circuit_exercise, public.circuit_run from anon;
grant select, insert, update, delete on public.circuit, public.circuit_exercise, public.circuit_run to authenticated;

-- deletes are remembered for sync like the other private rows (person_id is a column on all three)
create trigger record_delete after delete on public.circuit          for each row execute function app.record_delete('id');
create trigger record_delete after delete on public.circuit_exercise for each row execute function app.record_delete('id');
create trigger record_delete after delete on public.circuit_run      for each row execute function app.record_delete('id');
create trigger clear_delete  after insert on public.circuit          for each row execute function app.clear_delete('id');
create trigger clear_delete  after insert on public.circuit_exercise for each row execute function app.clear_delete('id');
create trigger clear_delete  after insert on public.circuit_run      for each row execute function app.clear_delete('id');
