// Step 130: the circuit screens' helpers (the screens themselves need a page; they are checked by walking the app).
import test from "node:test";
import assert from "node:assert/strict";
import { newId, weightSteps, stepWeight, takesWeight, cellCount, cellsDone, progress, saveCircuit, circuitView, saveRun } from "./circuits.js";
import { openDb } from "./db.js";
import { exerciseTables, toStoreV4 } from "./schema4.js";
import { migrateLegacy } from "./store.js";
import { makeSet } from "./log.js";

test("the screens module loads and offers what app.js uses", async () => {
  const m = await import("./circuitscreens.js");
  for (const k of ["initCircuits", "circuitsBlock", "renderCircuit", "renderCircuitSetup", "renderCircuitEdit", "circuitTick", "circuitLive", "pauseCircuit", "circuitBackAction", "circuitSetupBack"]) {
    assert.equal(typeof m[k], "function", k);
  }
});

test("newId: a prefix and 8 letters or digits, never a taken one", () => {
  assert.match(newId("c"), /^c-[0-9a-z]{8}$/);
  let calls = 0;
  const random = () => (calls++ < 8 ? 0 : 0.5);   // the first id is "c-00000000", which is taken
  assert.notEqual(newId("c", ["c-00000000"], random), "c-00000000");
});

test("weightSteps and stepWeight: through the exercise's weights, ends stay put, odd weights step to the nearest", () => {
  const stack = { id: "m", unit: "kg", step: 5, min: 5, max: 20 };
  assert.deepEqual(weightSteps(stack), [5, 10, 15, 20]);
  assert.equal(stepWeight(stack, 10, 1), 15);
  assert.equal(stepWeight(stack, 10, -1), 5);
  assert.equal(stepWeight(stack, 5, -1), 5);
  assert.equal(stepWeight(stack, 20, 1), 20);
  assert.equal(stepWeight(stack, 12, 1), 15);
  assert.equal(stepWeight(stack, 12, -1), 10);
  assert.equal(stepWeight(stack, null, 1), null);
  const pins = { id: "p", unit: "kg", step: 5, pins: [7, 14, 21] };
  assert.equal(stepWeight(pins, 7, 1), 14);
});

test("weightSteps: a machine with extras (lb stack) offers the stack weights plus each extra", () => {
  const lb = { id: "lb", unit: "lb", step: 10, min: 10, max: 30 };
  const s = weightSteps(lb);
  assert.ok(s.includes(10) && s.includes(12.5) && s.includes(30) && s.includes(50));
  assert.deepEqual(s, [...s].sort((a, b) => a - b));
  assert.equal(new Set(s).size, s.length);
  assert.equal(stepWeight(lb, 10, 1), 12.5);
});

test("takesWeight is false only for body weight", () => {
  assert.equal(takesWeight("bodyweight"), false);
  for (const k of ["machines", "dumbbells", "barbell"]) assert.equal(takesWeight(k), true);
});

test("cellCount and cellsDone count rounds x exercises and done plus skipped", () => {
  const db0 = openDb(toStoreV4(migrateLegacy({}), []));
  const { db, id } = saveCircuit(db0, { personId: "awp", gymId: "main", name: "C", rounds: 3, exercises: [{ exerciseId: "a", reps: [10] }, { exerciseId: "b", reps: [10] }] }, (() => { let n = 0; return () => "x" + ++n; })());
  const v = circuitView(db, id);
  assert.equal(cellCount(v), 6);
  const sets = [makeSet({ exerciseId: "a", weight: 0, reps: 10, circuitRunId: id + ":2026-12-17", round: 1 })];
  const run = { date: "2026-12-17", skipped: [v.exercises[1].id + ":1"] };
  assert.equal(cellsDone(progress(v, run, sets)), 2);
  assert.ok(saveRun(db, v, "2026-12-17", { status: "paused", elapsedS: 3 }));
});

test("an exercise used only by a circuit keeps its exercise row", () => {
  const t = { gym_equipment: [], exercise: [], personal_setup: [], logged_set: [], workout_type: [], workout_exercise: [], circuit_exercise: [{ exerciseId: "leg-press" }] };
  assert.ok(exerciseTables(t).exercise.some((e) => e.id === "leg-press"));
  const t2 = { ...t }; delete t2.circuit_exercise;   // older table sets without circuits still work
  assert.equal(exerciseTables(t2).exercise.length, 0);
});
