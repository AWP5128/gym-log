import test from "node:test";
import assert from "node:assert/strict";
import { openDb, rowsOf, putGym, putRow, gymDeleteBlocks, deleteGym, setMemberRole, hideGym, gymsOf } from "./db.js";
import { toStoreV4 } from "./schema4.js";
import { migrateLegacy, blankGym } from "./store.js";

// awp (using the phone, owner of both gyms) and sam; gym-b is new and empty.
function base() {
  const store = migrateLegacy({});
  store.people.sam = { name: "Sam", gyms: {}, defaults: {} };
  let db = openDb(toStoreV4(store, []));
  db = putGym(db, "gym-b", blankGym("Gym B"));
  const t = db.tables;
  return { ...db, tables: { ...t, gym_member: t.gym_member.filter((m) => m.personId !== "sam") } };
}
const A = "awp";

test("an empty gym of the owner's, with another gym left, can be deleted", () => {
  assert.deepEqual(gymDeleteBlocks(base(), A, "gym-b"), []);
});

test("a workout at the gym stops the delete", () => {
  const db = putRow(base(), "workout", { id: "awp:gym-b:2026-12-01", personId: A, gymId: "gym-b", date: "2026-12-01", start: null, end: null });
  assert.deepEqual(gymDeleteBlocks(db, A, "gym-b"), ["sessions"]);
});

test("a saved set, or a typed-in best, stops the delete", () => {
  const db = putRow(base(), "logged_set", { id: "awp:x:leg-press", personId: A, exerciseId: "leg-press", gymId: "gym-b", manual: true, weight: 100, reps: 5, time: null });
  assert.deepEqual(gymDeleteBlocks(db, A, "gym-b"), ["sets"]);
});

test("another person with a place in the gym stops the delete, and taking them out lifts it", () => {
  let db = setMemberRole(base(), "gym-b", "sam", "member");
  assert.deepEqual(gymDeleteBlocks(db, A, "gym-b"), ["people"]);
  db = setMemberRole(db, "gym-b", "sam", "none");
  assert.deepEqual(gymDeleteBlocks(db, A, "gym-b"), []);
});

test("a member or an editor cannot delete; the last gym and the outdoors place cannot be deleted", () => {
  let db = setMemberRole(base(), "gym-b", "sam", "editor");
  assert.ok(gymDeleteBlocks(db, "sam", "gym-b").includes("owner"));
  const one = deleteGym(base(), "gym-b");
  assert.ok(gymDeleteBlocks(one, A, "main").includes("last"));
  const out = putRow(base(), "gym", { id: "out", name: "Outdoors", units: {}, outdoors: true });
  assert.ok(gymDeleteBlocks(out, A, "out").includes("outdoors"));
  assert.deepEqual(gymDeleteBlocks(base(), A, "nowhere"), ["missing"]);
});

test("deleteGym removes the gym, its equipment, members and settings and nothing else", () => {
  let db = base();
  db = putRow(db, "personal_setup", { personId: A, gymId: "gym-b", exerciseId: "leg-press", dayType: "none", warmup: null, working: null, notes: "x" });
  db = putRow(db, "personal_setup", { personId: A, gymId: "main", exerciseId: "leg-press", dayType: "none", warmup: null, working: null, notes: "y" });
  const before = JSON.stringify(db);
  const next = deleteGym(db, "gym-b");
  assert.equal(JSON.stringify(db), before);   // the old db is untouched
  assert.equal(rowsOf(next, "gym", { id: "gym-b" }).length, 0);
  assert.equal(rowsOf(next, "gym_equipment", { gymId: "gym-b" }).length, 0);
  assert.equal(rowsOf(next, "gym_member", { gymId: "gym-b" }).length, 0);
  assert.equal(rowsOf(next, "personal_setup", { gymId: "gym-b" }).length, 0);
  assert.equal(rowsOf(next, "personal_setup", { gymId: "main" }).length, 1);
  assert.equal(rowsOf(next, "gym_equipment", { gymId: "main" }).length, rowsOf(db, "gym_equipment", { gymId: "main" }).length);
  assert.deepEqual(gymsOf(next, A).map((g) => g.id), ["main"]);
});

test("a hidden gym can still be deleted by its owner (the rules do not look at hiding)", () => {
  assert.deepEqual(gymDeleteBlocks(hideGym(base(), A, "gym-b"), A, "gym-b"), []);
});
