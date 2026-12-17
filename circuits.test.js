// Step 129: circuits as saved data: saving, the next cell, weights carried forward, runs, removing, syncing.
import test from "node:test";
import assert from "node:assert/strict";
import { openDb, rowsOf, rowOf, putSets, deleteGym, putGym } from "./db.js";
import { readSets, toStoreV4 } from "./schema4.js";
import { migrateLegacy } from "./store.js";
import { makeSet } from "./log.js";
import { detectChanges, orderChanges, emptySync, rowKey } from "./sync.js";
import { toDbRow, fromDbRow } from "./dbload.js";
import { circuitView, circuitsOf, saveCircuit, removeCircuit, runId, runOf, saveRun, progress, planned, doneExerciseIds, sessionsOf, repsFor } from "./circuits.js";

const fresh = () => openDb(toStoreV4(migrateLegacy({}), []));   // person awp, gym main
let n = 0;
const mid = () => "id" + ++n;
const EX = (id, reps = [10], weight) => ({ exerciseId: id, reps, ...(weight !== undefined ? { weight } : {}) });
const make = (db, over = {}) => saveCircuit(db, { personId: "awp", gymId: "main", name: "Abs circuit", rounds: 3, exercises: [EX("crunch"), EX("raise"), EX("cable", [10, 10, 8], 20)], ...over }, mid);
const DAY = "2026-12-17";

test("saveCircuit: rows in order, one reps number per round, a blank name becomes Circuit", () => {
  const { db, id } = make(fresh());
  const v = circuitView(db, id);
  assert.equal(v.name, "Abs circuit"); assert.equal(v.rounds, 3);
  assert.deepEqual(v.exercises.map((e) => e.exerciseId), ["crunch", "raise", "cable"]);
  assert.deepEqual(v.exercises.map((e) => e.reps), [[10, 10, 10], [10, 10, 10], [10, 10, 8]]);
  assert.deepEqual(v.exercises.map((e) => e.weight), [null, null, 20]);
  const blank = make(fresh(), { name: "  " });
  assert.equal(circuitView(blank.db, blank.id).name, "Circuit");
  assert.equal(repsFor([10, 8], 4).join(), "10,8,8,8");
  assert.equal(repsFor(undefined, 2).join(), "10,10");
});

test("saveCircuit: rounds are kept between 1 and 10; changing the rounds changes the reps lists", () => {
  const a = make(fresh(), { rounds: 99 });
  assert.equal(circuitView(a.db, a.id).rounds, 10);
  const b = make(fresh(), { rounds: 0 });
  assert.equal(circuitView(b.db, b.id).rounds, 1);
});

test("saving again changes the circuit in place: reordered, one exercise removed, one added", () => {
  const first = make(fresh());
  const v = circuitView(first.db, first.id);
  const again = saveCircuit(first.db, { ...v, name: "Core", rounds: 2, exercises: [{ ...v.exercises[2] }, EX("plank"), { ...v.exercises[0] }] }, mid);
  const w = circuitView(again.db, first.id);
  assert.equal(w.name, "Core");
  assert.deepEqual(w.exercises.map((e) => e.exerciseId), ["cable", "plank", "crunch"]);
  assert.equal(w.exercises[0].id, v.exercises[2].id);                          // the same row, moved
  assert.equal(rowsOf(again.db, "circuit_exercise").length, 3);               // "raise" is gone
  assert.equal(rowsOf(again.db, "circuit").length, 1);
  assert.deepEqual(w.exercises[0].reps, [10, 10]);
});

test("circuitsOf: only that person's circuits at that gym", () => {
  let { db } = make(fresh());
  db = make(db, { personId: "sam", name: "Sam's" }).db;
  db = make(db, { gymId: "other", name: "Elsewhere" }).db;
  assert.deepEqual(circuitsOf(db, "awp", "main").map((c) => c.name), ["Abs circuit"]);
});

test("progress: cells go round by round, skipped cells are passed over, finished when none are left", () => {
  const { db, id } = make(fresh());
  const v = circuitView(db, id);
  const run = { id: runId(id, DAY), date: DAY, circuitId: id };
  const set = (i, round) => makeSet({ exerciseId: v.exercises[i].exerciseId, weight: 0, reps: 10, circuitRunId: run.id, round });
  assert.deepEqual(progress(v, null, []).next, { index: 0, round: 1 });
  let sets = [set(0, 1), set(1, 1)];
  assert.deepEqual(progress(v, run, sets).next, { index: 2, round: 1 });
  sets.push(set(2, 1));
  assert.deepEqual(progress(v, run, sets).next, { index: 0, round: 2 });
  const skipRun = { ...run, skipped: [v.exercises[0].id + ":2"] };
  assert.deepEqual(progress(v, skipRun, sets).next, { index: 1, round: 2 });
  for (let r = 2; r <= 3; r++) for (let i = 0; i < 3; i++) sets.push(set(i, r));
  const p = progress(v, run, sets);
  assert.equal(p.finished, true); assert.equal(p.next, null); assert.equal(p.done.size, 9);
  assert.equal(progress(v, run, [set(0, 1), { ...set(1, 1), circuitRunId: "someone-else" }]).done.size, 1);   // only this run's sets count
});

test("planned: reps per round, and a weight changed in an earlier round carries forward", () => {
  const { db, id } = make(fresh());
  const v = circuitView(db, id);
  const run = { id: runId(id, DAY), date: DAY, circuitId: id };
  assert.deepEqual(planned(v, run, [], 2, 3), { reps: 8, weight: 20 });
  const s = makeSet({ exerciseId: "cable", weight: 25, reps: 10, circuitRunId: run.id, round: 1 });
  assert.deepEqual(planned(v, run, [s], 2, 2), { reps: 10, weight: 25 });
  assert.deepEqual(planned(v, run, [s], 2, 1), { reps: 10, weight: 20 });     // not before the change
  assert.equal(planned(v, run, [s], 0, 2).weight, null);
});

test("a run: saved, resumed, finished; only a done run counts the exercises as done today", () => {
  let { db, id } = make(fresh());
  const v = circuitView(db, id);
  assert.equal(runOf(db, id, DAY), null);
  db = saveRun(db, v, DAY, { status: "paused", elapsedS: 125.4, skipped: [] });
  let run = runOf(db, id, DAY);
  assert.deepEqual([run.status, run.elapsedS, run.personId, run.skipped], ["paused", 125, "awp", undefined]);
  assert.equal(doneExerciseIds(db, "awp", "main", DAY).size, 0);
  db = saveRun(db, v, DAY, { status: "done", elapsedS: 300, skipped: [v.exercises[0].id + ":3", v.exercises[0].id + ":3"] });
  run = runOf(db, id, DAY);
  assert.deepEqual([run.status, run.elapsedS, run.skipped.length], ["done", 300, 1]);
  assert.deepEqual([...doneExerciseIds(db, "awp", "main", DAY)].sort(), ["cable", "crunch", "raise"]);
  assert.equal(doneExerciseIds(db, "awp", "main", "2026-12-18").size, 0);
  assert.equal(rowsOf(db, "circuit_run").length, 1);                              // still one run for the day
  db = saveRun(db, v, DAY, { elapsedS: 400 });                                    // only the clock changed: status stays
  assert.equal(runOf(db, id, DAY).status, "done");
});

test("sets of a run go through the saved sets and come back with their run and round", () => {
  let { db, id } = make(fresh());
  const v = circuitView(db, id);
  const s1 = makeSet({ exerciseId: "crunch", weight: 0, reps: 10, gymId: "main", circuitRunId: runId(id, DAY), round: 2, now: new Date("2026-12-17T08:00:00Z") });
  const s2 = makeSet({ exerciseId: "crunch", weight: 0, reps: 10, gymId: "main", now: new Date("2026-12-17T08:05:00Z") });
  db = putSets(db, [s1, s2]);
  const back = readSets(db);
  assert.equal(back[0].circuitRunId, runId(id, DAY)); assert.equal(back[0].round, 2);
  assert.equal("circuitRunId" in back[1], false); assert.equal("round" in back[1], false);
  assert.equal(rowsOf(db, "circuit").length, 1);       // putSets leaves the circuit tables alone
  assert.ok(v);
});

test("removing a circuit takes its exercises and runs but KEEPS the sets that were logged", () => {
  let { db, id } = make(fresh());
  const other = make(db, { name: "Other" });
  db = other.db;
  const v = circuitView(db, id);
  db = saveRun(db, v, DAY, { status: "paused", elapsedS: 10 });
  db = putSets(db, [makeSet({ exerciseId: "crunch", weight: 0, reps: 10, gymId: "main", circuitRunId: runId(id, DAY), round: 1 })]);
  db = removeCircuit(db, id);
  assert.deepEqual(rowsOf(db, "circuit").map((c) => c.name), ["Other"]);
  assert.equal(rowsOf(db, "circuit_exercise").every((e) => e.circuitId === other.id), true);
  assert.equal(rowsOf(db, "circuit_run").length, 0);
  const sets = readSets(db);
  assert.equal(sets.length, 1); assert.equal("circuitRunId" in sets[0], false); assert.equal("round" in sets[0], false);
});

test("deleting a gym takes everyone's circuits there with it", () => {
  let db = putGym(fresh(), "g2", { name: "Second", units: {} });
  db = make(db, { gymId: "g2", name: "Two" }).db;
  db = make(db, { gymId: "g2", personId: "sam", name: "Sam two" }).db;
  db = make(db, { name: "Main one" }).db;
  db = deleteGym(db, "g2");
  assert.deepEqual(rowsOf(db, "circuit").map((c) => c.name), ["Main one"]);
  assert.equal(rowsOf(db, "circuit_exercise").length, 3);
});

test("sync: circuit rows are found as changes, parents go before children, deletes children first", () => {
  const { db } = make(fresh());
  const { changes } = detectChanges(emptySync().snapshot, db.tables);
  const mine = changes.filter((c) => c.table.startsWith("circuit"));
  assert.deepEqual([...new Set(mine.map((c) => c.table))], ["circuit", "circuit_exercise"]);
  assert.equal(mine.length, 4);
  const mixed = [{ key: "a", table: "circuit_exercise", op: "upsert" }, { key: "b", table: "circuit_run", op: "upsert" }, { key: "c", table: "circuit", op: "upsert" }, { key: "d", table: "logged_set", op: "upsert" }];
  assert.deepEqual(orderChanges(mixed).map((c) => c.table), ["circuit", "circuit_exercise", "circuit_run", "logged_set"]);
  const dels = [{ key: "a", table: "circuit", op: "delete" }, { key: "b", table: "circuit_run", op: "delete" }, { key: "c", table: "circuit_exercise", op: "delete" }];
  assert.deepEqual(orderChanges(dels).map((c) => c.table), ["circuit_run", "circuit_exercise", "circuit"]);
  assert.equal(rowKey("circuit_run", { id: "c:2026-12-17" }), 'circuit_run|["c:2026-12-17"]');
});

test("database rows: snake_case, reps kept as a list, a blank weight left out, the run date a plain date", () => {
  const row = { id: "ce1", circuitId: "c1", personId: "awp", position: 2, exerciseId: "crunch", reps: [10, 8] };
  assert.deepEqual(toDbRow("circuit_exercise", row), { id: "ce1", circuit_id: "c1", person_id: "awp", position: 2, exercise_id: "crunch", reps: [10, 8] });
  assert.deepEqual(fromDbRow("circuit_exercise", { ...toDbRow("circuit_exercise", row), weight: "20", updated_at: "x" }), { ...row, weight: 20 });
  const set = toDbRow("logged_set", { id: "s", personId: "awp", exerciseId: "x", gymId: "main", time: "2026-12-17T08:00:00.000Z", circuitRunId: "c1:2026-12-17", round: 2 });
  assert.equal(set.circuit_run_id, "c1:2026-12-17"); assert.equal(set.round, 2);
});

test("sessionsOf: every session the exercises belong to, else the fallback", () => {
  const { db, id } = make(fresh());
  const v = circuitView(db, id);
  const groups = { crunch: ["abs"], raise: ["abs"], cable: ["abs"], pull: ["arms", "legs"] };
  assert.deepEqual(sessionsOf(v, (e) => groups[e] ?? [], "legs"), ["abs"]);
  assert.deepEqual(sessionsOf({ exercises: [{ exerciseId: "pull" }, { exerciseId: "crunch" }] }, (e) => groups[e] ?? [], "legs"), ["arms", "legs", "abs"]);
  assert.deepEqual(sessionsOf({ exercises: [] }, () => [], "legs"), ["legs"]);
  assert.ok(rowOf(db, "circuit", { id }));
});
