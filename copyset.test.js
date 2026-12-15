import test from "node:test";
import assert from "node:assert/strict";
import { newGym, makeItem } from "./gym.js";
import { addGym } from "./store.js";
import { copySettings, fitWeight } from "./copyset.js";

const stack = (pins, unit = "kg") => makeItem({ name: "Leg Curl", type: "stack", group: "legs", unit, pins });
const gymWith = (name, items, units) => ({ ...newGym(name, units), equipment: items });
const block = (w, reps = 10, sets = 3) => ({ warmup: { weight: w / 2, reps: 12 }, working: { weight: w, reps, sets } });
const me = (from) => ({ name: "me", gyms: { [from]: {
  machines: {
    leg: { notes: "seat 4", pbWeight: 100, pbReps: 5, heavy: block(40), volume: block(30, 15) },
    curl: { heavy: block(47.5) },
    gone: { heavy: block(10) },
  },
  never: { fly: true }, use: { press: "rare" }, single: { row: true },
} } });
const A = gymWith("A", { leg: stack([10, 15, 20, 30, 40, 50]), curl: stack([5, 10, 15, 20, 25, 30, 35, 40, 45, 47.5, 50]), gone: stack([10, 20]), fly: stack([5]), press: stack([5]), row: stack([5]) });
const B = gymWith("B", { leg: stack([10, 15, 20, 30, 40, 50]), curl: stack([5, 10, 15, 20, 25, 30, 35, 40, 45, 50]), fly: stack([5]), press: stack([5]), row: stack([5]) });
const ids = ["leg", "curl", "gone", "fly", "press", "row"];

test("copySettings copies weights, reps, sets and notes, never the typed-in bests", () => {
  const r = copySettings(me("a"), "a", "b", ids, { fromGym: A, toGym: B });
  const m = r.person.gyms.b.machines;
  assert.equal(m.leg.notes, "seat 4");
  assert.equal(m.leg.heavy.working.weight, 40);
  assert.equal(m.leg.volume.working.reps, 15);
  assert.equal(m.leg.pbWeight, undefined);
  assert.equal(m.leg.pbReps, undefined);
  assert.equal(r.person.gyms.a.machines.leg.pbWeight, 100);   // the source is untouched
});

test("copySettings skips machines the new gym does not have", () => {
  const r = copySettings(me("a"), "a", "b", ids, { fromGym: A, toGym: B });
  assert.equal(r.person.gyms.b.machines.gone, undefined);
  assert.equal(r.copied, 2);
});

test("a weight the new stack lacks moves to the nearest one and is reported", () => {
  const r = copySettings(me("a"), "a", "b", ids, { fromGym: A, toGym: B });
  assert.equal(r.person.gyms.b.machines.curl.heavy.working.weight, 45);   // 47.5 is not on B's stack; 45 and 50 are as near, the lower wins
  assert.equal(r.adjusted.some((a) => a.id === "curl" && a.from === 47.5 && a.to === 45), true);
  assert.equal(r.adjusted.every((a) => a.id === "curl"), true);
});

test("the notes tick leaves notes behind", () => {
  const r = copySettings(me("a"), "a", "b", ids, { fromGym: A, toGym: B, notes: false });
  assert.equal(r.person.gyms.b.machines.leg.notes, undefined);
  assert.equal(r.person.gyms.b.machines.leg.heavy.working.weight, 40);
});

test("the weights tick off still copies notes", () => {
  const r = copySettings(me("a"), "a", "b", ids, { fromGym: A, toGym: B, weights: false });
  assert.deepEqual(r.person.gyms.b.machines.leg, { notes: "seat 4" });
});

test("Normal, Rare, Never and single limb marks are copied for machines in the new gym only", () => {
  const r = copySettings(me("a"), "a", "b", ids, { fromGym: A, toGym: B });
  assert.deepEqual(r.person.gyms.b.never, { fly: true });
  assert.deepEqual(r.person.gyms.b.use, { press: "rare" });
  assert.deepEqual(r.person.gyms.b.single, { row: true });
  const off = copySettings(me("a"), "a", "b", ids, { fromGym: A, toGym: B, use: false });
  assert.equal(off.person.gyms.b.never, undefined);
});

test("settings already at the new gym are kept unless replace is on", () => {
  const p = me("a");
  p.gyms.b = { machines: { leg: { heavy: block(20) } } };
  const keep = copySettings(p, "a", "b", ids, { fromGym: A, toGym: B });
  assert.equal(keep.person.gyms.b.machines.leg.heavy.working.weight, 20);
  assert.equal(keep.kept, 1);
  const over = copySettings(p, "a", "b", ids, { fromGym: A, toGym: B, replace: true });
  assert.equal(over.person.gyms.b.machines.leg.heavy.working.weight, 40);
});

test("a different unit is converted then fitted; an extra is dropped when a weight moves", () => {
  const lb = stack([20, 40, 60, 80, 100], "lb");
  const f = fitWeight(40, null, { ...lb, id: "x" }, "kg");   // 40 kg is 88.2 lb: nearest is 80
  assert.deepEqual(f, { weight: 80, extra: null, changed: true });
  const ex = fitWeight(42.5, 2.5, { ...stack([10, 20, 30, 40], "kg"), id: "x" }, "kg");   // 40 plus an extra 2.5 is already allowed
  assert.deepEqual(ex, { weight: 42.5, extra: 2.5, changed: false });
});

test("the people and other gyms in the person are left as they were", () => {
  const p = me("a");
  p.gyms.c = { machines: { leg: { heavy: block(5) } } };
  p.defaults = { heavy: { reps: 8 } };
  const r = copySettings(p, "a", "b", ids, { fromGym: A, toGym: B });
  assert.deepEqual(r.person.gyms.c, p.gyms.c);
  assert.deepEqual(r.person.defaults, p.defaults);
});

test("addGym copies the units and the default list kind of the gym it copies from", () => {
  const store = { gyms: { a: { ...gymWith("A", { leg: stack([10]) }, { dumbbell: "lb", stack: "lb" }), listDefault: "dumbbells" } }, custom: [] };
  const r = addGym(store, "New", { from: "a", ids: ["leg"], random: () => 0.5 });
  const g = r.store.gyms[r.id];
  assert.equal(g.units.dumbbell, "lb");
  assert.equal(g.listDefault, "dumbbells");
  assert.equal(g.weightSets.dumbbells.unit, "lb");
  const none = addGym(store, "Empty", { random: () => 0.5 });
  assert.notEqual(none.store.gyms[none.id].listDefault, "dumbbells");
});
