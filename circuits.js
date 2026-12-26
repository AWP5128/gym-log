// Step 129: circuits as saved data (no screen yet). A circuit is a personal list of exercises at one gym that is done in turn, then round again
// until every round is done (the design is the circuit prototype v6 in the project). Pure functions on the db (db.js), no browser and no storage.
//
//   circuit          { id, personId, gymId, name, rounds }
//   circuit_exercise { id, circuitId, personId, position, exerciseId, reps: [reps for each round], weight?, seconds?, metres? }
// A cardio machine has a target in seconds or in metres (the same every round) and no weight; its reps are not used (step 144).
//   circuit_run      { id: circuitId + ":" + date, circuitId, personId, date, status: "paused" | "done", elapsedS, skipped?: ["circuitExerciseId:round"] }
// A set done during a run is an ordinary logged_set with circuitRunId and round (1 = the first round), so bests and reports count it as any set.
// Anything already logged is kept: finishing early only marks the run done, and removing a circuit keeps its sets (db.js dropCircuitRows).
import { rowsOf, rowOf, putRow, putRows, dropRows, dropCircuitRows } from "./db.js";
import { weightOptions } from "./log.js";
import { hasExtras, extraOptions, totalWeight } from "./extras.js";
import { cryptoRandom } from "./gym.js";

export const MAX_ROUNDS = 10;
const clampRounds = (n) => Math.max(1, Math.min(MAX_ROUNDS, Math.round(Number.isFinite(n) ? n : 5)));
const num = (v, d) => (Number.isFinite(v) && v > 0 ? Math.round(v) : d);

// A circuit as the screens use it: { id, name, rounds, gymId, personId, exercises: [{ id, exerciseId, reps: [..one per round], weight|null, seconds|null, metres|null }] } in order.
// Reps are always exactly one number per round (a shorter list repeats its last number).
export function circuitView(db, id) {
  const c = rowOf(db, "circuit", { id });
  if (!c) return null;
  const exercises = rowsOf(db, "circuit_exercise", { circuitId: id }).slice().sort((a, b) => a.position - b.position)
    .map((e) => ({ id: e.id, exerciseId: e.exerciseId, reps: repsFor(e.reps, c.rounds), weight: Number.isFinite(e.weight) ? e.weight : null, seconds: e.seconds > 0 ? e.seconds : null, metres: e.metres > 0 ? e.metres : null }));
  return { id: c.id, personId: c.personId, gymId: c.gymId, name: c.name, rounds: c.rounds, exercises };
}
export function repsFor(reps, rounds) {
  const list = Array.isArray(reps) && reps.length ? reps.map((r) => num(r, 10)) : [10];
  return Array.from({ length: rounds }, (_, i) => list[i] ?? list[list.length - 1]);
}

// A person's circuits at a gym, in the order they were made: [circuitView].
export const circuitsOf = (db, personId, gymId) => rowsOf(db, "circuit", { personId, gymId }).map((c) => circuitView(db, c.id));

// Saves a circuit (new or changed). exercises: [{ id?, exerciseId, reps, weight? }] in order. A new circuit or exercise needs an id: `makeId` gives one.
// Exercises no longer in the list are dropped from the circuit; a run's saved progress still counts for the ones that remain.
export function saveCircuit(db, circuit, makeId) {
  const rounds = clampRounds(circuit.rounds);
  const id = circuit.id ?? makeId();
  const name = String(circuit.name ?? "").trim() || "Circuit";
  let next = putRow(db, "circuit", { id, personId: circuit.personId, gymId: circuit.gymId, name, rounds });
  const keep = new Set();
  const rows = circuit.exercises.map((e, i) => {
    const row = { id: e.id ?? makeId(), circuitId: id, personId: circuit.personId, position: i + 1, exerciseId: e.exerciseId, reps: repsFor(e.reps, rounds) };
    if (Number.isFinite(e.weight) && e.weight >= 0) row.weight = e.weight;
    if (e.seconds > 0) row.seconds = Math.round(e.seconds);
    else if (e.metres > 0) row.metres = e.metres;
    keep.add(row.id);
    return row;
  });
  for (const old of rowsOf(next, "circuit_exercise", { circuitId: id })) if (!keep.has(old.id)) next = dropRows(next, "circuit_exercise", { id: old.id });
  return { db: putRows(next, "circuit_exercise", rows), id };
}

// Removes a circuit and its runs. The sets that were logged stay (db.js dropCircuitRows).
export const removeCircuit = (db, id) => dropCircuitRows(db, id);

// ---------- A run: one go at a circuit on a day ----------
export const runId = (circuitId, date) => circuitId + ":" + date;
export const runOf = (db, circuitId, date) => rowOf(db, "circuit_run", { id: runId(circuitId, date) });

// The sets logged in a run, as the flat set list holds them: [{ exerciseId, round, ... }]
export const runSets = (sets, circuitId, date) => sets.filter((s) => s.circuitRunId === runId(circuitId, date));
const cellKey = (circuitExerciseId, round) => circuitExerciseId + ":" + round;

// Which cells of the circuit are done (a set was logged for the exercise in that round) or skipped, and the next one to do.
// cells go round by round: exercise 1 to N in round 1, then round 2 ... Returns { done: Set, skipped: Set, next: { index, round } | null, finished }.
export function progress(view, run, sets) {
  const mine = run ? runSets(sets, view.id, run.date) : [];
  const done = new Set();
  view.exercises.forEach((e) => { for (const s of mine) if (s.exerciseId === e.exerciseId && s.round) done.add(cellKey(e.id, s.round)); });
  const skipped = new Set(run?.skipped ?? []);
  for (let round = 1; round <= view.rounds; round++) {
    for (let index = 0; index < view.exercises.length; index++) {
      const k = cellKey(view.exercises[index].id, round);
      if (!done.has(k) && !skipped.has(k)) return { done, skipped, next: { index, round }, finished: false };
    }
  }
  return { done, skipped, next: null, finished: true };
}

// The reps and weight planned for a cell. A weight changed in an earlier round carries forward: the weight of the latest logged set of the
// exercise in this run (an earlier round's), else the circuit's own.
export function planned(view, run, sets, index, round) {
  const e = view.exercises[index];
  const mine = (run ? runSets(sets, view.id, run.date) : []).filter((s) => s.exerciseId === e.exerciseId && s.round && s.round < round)
    .sort((a, b) => b.round - a.round);
  return { reps: e.reps[round - 1] ?? e.reps[e.reps.length - 1], weight: mine.length && Number.isFinite(mine[0].weight) ? mine[0].weight : e.weight };
}

// Saves a run's state (status, seconds, skipped cells). Creates the run the first time.
export function saveRun(db, view, date, { status, elapsedS, skipped }) {
  const id = runId(view.id, date);
  const old = rowOf(db, "circuit_run", { id });
  const row = { id, circuitId: view.id, personId: view.personId, date, status: status ?? old?.status ?? "paused", elapsedS: Math.max(0, Math.round(elapsedS ?? old?.elapsedS ?? 0)) };
  const sk = skipped ?? old?.skipped ?? [];
  if (sk.length) row.skipped = [...new Set(sk)];
  return putRow(db, "circuit_run", row);
}

// The exercise ids of a circuit are "done today" in the normal lists once the run is done (completed or finished early); paused does not count.
export const doneExerciseIds = (db, personId, gymId, date) => {
  const out = new Set();
  for (const c of circuitsOf(db, personId, gymId)) {
    if (runOf(db, c.id, date)?.status === "done") for (const e of c.exercises) out.add(e.exerciseId);
  }
  return out;
};

// The sessions a circuit shows under: every session its exercises normally belong to (groupsOf(exerciseId) gives that list), else `fallback`.
export function sessionsOf(view, groupsOf, fallback) {
  const out = [...new Set(view.exercises.flatMap((e) => groupsOf(e.exerciseId)))];
  return out.length ? out : [fallback];
}

// ---------- Helpers for the screens (step 130) ----------
// A new id for a circuit or one of its exercises: a letter, "-" and 8 random letters/digits (never one in `taken`).
export function newId(prefix, taken = [], random = cryptoRandom) {
  const used = new Set(taken);
  for (;;) {
    const id = prefix + "-" + Array.from({ length: 8 }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[Math.floor(random() * 36)]).join("");
    if (!used.has(id)) return id;
  }
}

// The weights the + and - buttons step through for an exercise: its list (pins, or its step range) and, on a machine with extras, every stack weight plus extra.
export function weightSteps(exercise) {
  const base = weightOptions(exercise);
  if (!hasExtras(exercise)) return base;
  const all = new Set(base);
  for (const pin of base) for (const x of extraOptions(exercise)) all.add(totalWeight(pin, x));
  return [...all].sort((a, b) => a - b);
}

// The next weight up (dir 1) or down (dir -1) from `current` in the exercise's steps. A weight not in the list steps to the nearest one in that direction.
// At either end it stays. Gives null for a bodyweight circuit exercise (current null).
export function stepWeight(exercise, current, dir) {
  if (current === null || current === undefined) return null;
  const list = weightSteps(exercise);
  if (!list.length) return current;
  const next = dir > 0 ? list.find((w) => w > current) : [...list].reverse().find((w) => w < current);
  return next ?? current;
}

// Circuit exercises can carry a weight when they are on a weight machine, dumbbells or a barbell, not body weight.
export const takesWeight = (kind) => kind !== "bodyweight";

// The planned reps of a cell: how many cells are done or skipped, as "3 of 15".
export const cellCount = (view) => view.rounds * view.exercises.length;
export const cellsDone = (p) => p.done.size + p.skipped.size;
