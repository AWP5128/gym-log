-- Step 144: cardio machines in circuits. A machine in a circuit has a target time or distance instead of reps and a weight.
-- Each round is its own entry, so its distance and watts are kept on the logged set itself (workout_exercise holds one row per
-- machine per day, which is the normal one-entry-a-day logging). is_interval marks such an entry for good, even if the
-- circuit is later removed: intervals are never personal bests. Additive: only new optional columns.
alter table public.circuit_exercise
  add column seconds integer check (seconds > 0),
  add column metres  numeric check (metres > 0);

alter table public.logged_set
  add column distance    numeric check (distance >= 0),
  add column watts       numeric check (watts >= 0),
  add column is_interval boolean;
