import test from "node:test";
import assert from "node:assert/strict";
import {
  makeSet, setGym, setsForGym, removeLastSet,
  weightCaption, idsWithHistory,
} from "./log.js";

const at = (iso) => new Date(iso);
const lp = { id: "leg-press", unit: "lb", type: "stack" };
const dl = { id: "deadlift", unit: "kg", type: "barbell" };

test("makeSet records the gym and unit when given, and nothing extra when not", () => {
  const plain = makeSet({ exerciseId: "x", weight: 50, reps: 5, now: at("2026-11-01T10:00:00Z") });
  assert.deepEqual(plain, { exerciseId: "x", time: "2026-11-01T10:00:00.000Z", weight: 50, reps: 5 });
  const tagged = makeSet({ exerciseId: "x", weight: 50, reps: 5, gymId: "home", unit: "kg", now: at("2026-11-01T10:00:00Z") });
  assert.equal(tagged.gymId, "home");
  assert.equal(tagged.unit, "kg");
  const timed = makeSet({ exerciseId: "t", minutes: 10, gymId: "home", unit: "kg", now: at("2026-11-01T10:00:00Z") });
  assert.equal(timed.unit, undefined);
  assert.equal(timed.minutes, 10);
});

test("a set with no gym belongs to the first gym", () => {
  assert.equal(setGym({ exerciseId: "x" }), "main");
  assert.equal(setGym({ exerciseId: "x", gymId: "home" }), "home");
  const all = [{ exerciseId: "a" }, { exerciseId: "b", gymId: "home" }, { exerciseId: "c", gymId: "main" }];
  assert.deepEqual(setsForGym(all, "main").map((s) => s.exerciseId), ["a", "c"]);
  assert.deepEqual(setsForGym(all, "home").map((s) => s.exerciseId), ["b"]);
});

test("removeLastSet can be limited to one gym", () => {
  const all = [
    { exerciseId: "x", gymId: "main", reps: 1 },
    { exerciseId: "x", gymId: "home", reps: 2 },
    { exerciseId: "x", gymId: "main", reps: 3 },
    { exerciseId: "x", gymId: "home", reps: 4 },
  ];
  assert.deepEqual(removeLastSet(all, "x").map((s) => s.reps), [1, 2, 3]);
  assert.deepEqual(removeLastSet(all, "x", "main").map((s) => s.reps), [1, 2, 4]);
  assert.deepEqual(removeLastSet(all, "x", "home").map((s) => s.reps), [1, 2, 3]);
  assert.equal(removeLastSet(all, "x", "elsewhere"), all);
  assert.equal(removeLastSet(all, "y"), all);
});

test("weightCaption: Stack for stack machines, Weight for everything else", () => {
  assert.equal(weightCaption({ type: "stack", unit: "lb" }), "Stack");
  assert.equal(weightCaption({ type: "barbell", unit: "kg" }), "Weight");
  assert.equal(weightCaption({ type: "plate", unit: "lb" }), "Weight");
  assert.equal(weightCaption({ type: "dumbbell", unit: "kg" }), "Weight");
  assert.equal(weightCaption({ unit: "lb" }), "Stack");    // no type: judged by the unit, as elsewhere
  assert.equal(weightCaption({ unit: "kg" }), "Weight");
});

// ---------- Stage 3B: which machines have history at a gym ----------
test("idsWithHistory lists every exercise with a set at that gym, once each", () => {
  const all = [
    { exerciseId: "leg-press", weight: 100, reps: 5 },
    { exerciseId: "leg-press", weight: 110, reps: 5, gymId: "main", unit: "lb" },
    { exerciseId: "deadlift", weight: 60, reps: 5, gymId: "home", unit: "kg" },
    { exerciseId: "treadmill", minutes: 10, gymId: "main" },
  ];
  assert.deepEqual([...idsWithHistory(all, "main")].sort(), ["leg-press", "treadmill"]);
  assert.deepEqual([...idsWithHistory(all, "home")], ["deadlift"]);
  assert.equal(idsWithHistory(all, "away").size, 0);
});
