import test from "node:test";
import assert from "node:assert/strict";
import { openDb, rowsOf, putGym, gymsOf, hiddenGymsOf, hideGym, roleOf, canEditGym, peopleAt, setMemberRole, memberOf } from "./db.js";
import { toStoreV4 } from "./schema4.js";
import { migrateLegacy, blankGym } from "./store.js";

// Two people on one phone, awp (using it) and sam, with two gyms; sam is then taken out of every gym to start with.
function base() {
  const store = migrateLegacy({});
  store.people.sam = { name: "Sam", gyms: {}, defaults: {} };
  let db = openDb(toStoreV4(store, []));
  db = putGym(db, "gym-b", blankGym("Gym B"));
  const t = db.tables;
  return { ...db, tables: { ...t, gym_member: t.gym_member.filter((m) => m.personId !== "sam") } };
}
const A = "awp";

test("roleOf: the phone's owner owns every gym; a person with other memberships but not this gym has none", () => {
  const db = base();
  assert.equal(roleOf(db, A, "main"), "owner");
  assert.equal(roleOf(openDb({ version: 4, tables: {} }), "nobody", "main"), "owner");   // a phone from before gyms had members
  const db2 = setMemberRole(db, "main", "sam", "member");
  assert.equal(roleOf(db2, "sam", "main"), "member");
  assert.equal(roleOf(db2, "sam", "gym-b"), "none");
});

test("canEditGym: owner and editor yes, member no", () => {
  let db = setMemberRole(base(), "main", "sam", "editor");
  assert.equal(canEditGym(db, "sam", "main"), true);
  db = setMemberRole(db, "main", "sam", "member");
  assert.equal(canEditGym(db, "sam", "main"), false);
  assert.equal(canEditGym(db, A, "main"), true);
});

test("setMemberRole gives a role, changes it, takes a person out, and keeps their own columns", () => {
  let db = setMemberRole(base(), "main", "sam", "member");
  assert.deepEqual(memberOf(db, "sam", "main"), { personId: "sam", gymId: "main", role: "member", status: "active", offTypes: [] });
  db = hideGym(db, "sam", "main");
  db = setMemberRole(db, "main", "sam", "editor");
  assert.equal(memberOf(db, "sam", "main").role, "editor");
  assert.equal(memberOf(db, "sam", "main").hidden, true);   // sam's own choice is kept
  db = setMemberRole(db, "main", "sam", "none");
  assert.equal(memberOf(db, "sam", "main"), undefined);
});

test("setMemberRole never changes an owner, never makes an owner, and ignores unknown people, gyms and roles", () => {
  const db = base();
  assert.equal(setMemberRole(db, "main", A, "member"), db);
  assert.equal(setMemberRole(db, "main", A, "none"), db);
  assert.equal(setMemberRole(db, "main", "sam", "owner"), db);
  assert.equal(setMemberRole(db, "main", "ghost", "member"), db);
  assert.equal(setMemberRole(db, "nowhere", "sam", "member"), db);
  assert.equal(setMemberRole(db, "main", "sam", "banana"), db);
});

test("peopleAt lists everyone else with their place, and not the person asking", () => {
  const db = setMemberRole(base(), "main", "sam", "member");
  assert.deepEqual(peopleAt(db, "main", A), [{ id: "sam", name: "Sam", role: "member" }]);
  assert.deepEqual(peopleAt(db, "gym-b", A), [{ id: "sam", name: "Sam", role: "none" }]);
  assert.deepEqual(peopleAt(db, "main", "sam").map((p) => p.id), [A]);
});

test("hideGym hides a gym from that person only; showing it again clears the mark; sessions are not touched", () => {
  let db = setMemberRole(setMemberRole(base(), "main", "sam", "member"), "gym-b", "sam", "member");
  const workouts = JSON.stringify(rowsOf(db, "workout"));
  assert.deepEqual(gymsOf(db, A).map((g) => g.id), ["main", "gym-b"]);
  db = hideGym(db, "sam", "gym-b");
  assert.deepEqual(gymsOf(db, "sam").map((g) => g.id), ["main"]);
  assert.deepEqual(gymsOf(db, A).map((g) => g.id), ["main", "gym-b"]);
  assert.deepEqual(hiddenGymsOf(db, "sam").map((g) => g.id), ["gym-b"]);
  assert.equal(JSON.stringify(rowsOf(db, "workout")), workouts);
  db = hideGym(db, "sam", "gym-b", false);
  assert.deepEqual(gymsOf(db, "sam").map((g) => g.id), ["main", "gym-b"]);
  assert.equal("hidden" in memberOf(db, "sam", "gym-b"), false);
});

test("a person sees only the gyms they are in; taking them out of a gym takes it from their list", () => {
  let db = setMemberRole(base(), "main", "sam", "member");
  assert.deepEqual(gymsOf(db, "sam").map((g) => g.id), ["main"]);
  db = setMemberRole(db, "main", "sam", "none");
  assert.deepEqual(gymsOf(db, "sam").map((g) => g.id).sort(), ["gym-b", "main"]);   // in no gym at all: the phone shows what it has
});

test("a gym made on a phone with two people belongs to the person using the phone only", () => {
  const db = base();
  assert.equal(memberOf(db, A, "gym-b").role, "owner");
  assert.equal(memberOf(db, "sam", "gym-b"), undefined);
});

test("the hidden mark is saved with the member row and read back", () => {
  const db = hideGym(base(), A, "gym-b");
  assert.equal(memberOf(db, A, "gym-b").hidden, true);
  assert.equal(memberOf(db, A, "main").hidden, undefined);
});
