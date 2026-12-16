import test from "node:test";
import assert from "node:assert/strict";
import { planAdopt, adoptedDb } from "./adopt.js";
import { emptySync, syncOnce, tableOfKey, pkOfKey } from "./sync.js";
import { openDb, rowsOf, rowOf, putRow, gymsOf, roleOf } from "./db.js";
import { toStoreV4 } from "./schema4.js";
import { migrateLegacy } from "./store.js";

const fresh = () => openDb(toStoreV4(migrateLegacy({}), []));   // what a new phone starts with: person awp and the gym main

test("planAdopt: same person, empty phone, phone with data, and no person known", () => {
  const db = fresh();
  assert.equal(planAdopt(db, "awp"), "same");
  assert.equal(planAdopt(db, "sam"), "fresh");
  assert.equal(planAdopt(db, null), "wait");
  const used = putRow(db, "workout", { id: "awp:main:2026-12-01", personId: "awp", gymId: "main", date: "2026-12-01", start: null, end: null });
  assert.equal(planAdopt(used, "sam"), "busy");
  const set = putRow(db, "personal_setup", { personId: "awp", gymId: "main", exerciseId: "leg-press", dayType: "none", warmup: null, working: null, notes: "x" });
  assert.equal(planAdopt(set, "sam"), "busy");
});

test("planAdopt: a phone with two people or two gyms is not empty", () => {
  const store = migrateLegacy({});
  store.people.sam = { name: "Sam", gyms: {}, defaults: {} };
  assert.equal(planAdopt(openDb(toStoreV4(store, [])), "kim"), "busy");
});

test("adoptedDb: the person, one gym of their own with the built-in exercises, nothing of awp's", () => {
  const { db, snapshot } = adoptedDb("sam", () => 0.5);
  assert.equal(db.currentPerson, "sam");
  assert.deepEqual(rowsOf(db, "person").map((p) => p.id), ["sam"]);
  const gyms = gymsOf(db, "sam");
  assert.equal(gyms.length, 1);
  assert.match(gyms[0].id, /^g-/);
  assert.equal(roleOf(db, "sam", gyms[0].id), "owner");
  assert.ok(rowsOf(db, "gym_equipment", { gymId: gyms[0].id }).length > 10);
  assert.equal(JSON.stringify(db).includes('"awp"'), false);
  assert.deepEqual(Object.keys(snapshot), ['person|["sam"]']);
});

// A server that knows awp's gym and the person sam (as claim_invite made them), and records what it is sent.
function server() {
  const sent = [];
  return {
    sent,
    remote: {
      async push(changes) { sent.push(...changes); return { done: changes.map((c) => c.key), failed: [] }; },
      async pull() {
        return {
          rows: [
            { table: "person", row: { id: "sam", name: "Sam", defaults: {} } },
            { table: "gym", row: { id: "main", name: "My gym", units: {} } },
            { table: "gym_member", row: { personId: "sam", gymId: "main", role: "member", status: "active", offTypes: [] } },
            { table: "gym_equipment", row: { gymId: "main", id: "leg-press", exerciseId: "leg-press", equipmentTypeId: "stack", name: "Leg Press", unit: "kg" } },
          ],
          deletes: [], cursor: 5,
        };
      },
    },
  };
}

test("first sync after adopting sends nothing of awp's and no person row, and Sam's real name and the gym he was given arrive", async () => {
  const a = adoptedDb("sam", () => 0.25);
  const s = server();
  const r = await syncOnce({ tables: a.db.tables, state: { ...emptySync(), snapshot: a.snapshot }, remote: s.remote });
  const keys = s.sent.map((c) => c.key);
  assert.equal(keys.some((k) => tableOfKey(k) === "person"), false);                       // the placeholder name is not sent
  assert.equal(keys.some((k) => JSON.stringify(pkOfKey(k)).includes('"awp"')), false);      // nothing under awp
  assert.ok(keys.some((k) => tableOfKey(k) === "gym"));                                      // his own new gym is sent as his
  const db = { ...a.db, tables: r.tables };
  assert.equal(rowOf(db, "person", { id: "sam" }).name, "Sam");
  assert.deepEqual(gymsOf(db, "sam").map((g) => g.id).sort(), [a.db.currentGym, "main"].sort());
  assert.equal(roleOf(db, "sam", "main"), "member");
});

test("without adopting, the same first sync would send awp's rows (the bug this fixes)", async () => {
  const s = server();
  await syncOnce({ tables: fresh().tables, state: emptySync(), remote: s.remote });
  assert.ok(s.sent.some((c) => JSON.stringify(pkOfKey(c.key)).includes('"awp"')));
});
