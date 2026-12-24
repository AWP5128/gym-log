// Step 28e: loading the version 4 tables into the database and reading them back, on an in-memory Postgres (PGlite).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { migrateToV4, toStoreV4 } from "./schema4.js";
import { migrateLegacy, addGym, cleanStore, emptyStore } from "./store.js";
import { updateItem, hideItem, hideWeightSet, addItem } from "./gym.js";
import { makeSet } from "./log.js";
import { defaultLevelRows } from "./challenges.js";
import { loadTables, readTables, compareTables, toRows } from "./dbload.js";

// The empty, migrated database is built once per file; each test gets its own quick copy of it.
let template;
const opened = [];
// close every database when the file's tests end, or the test run never finishes
test.after(async () => { for (const d of opened) await d.close(); if (template) await (await template).close(); });
async function freshDb() {
  template ??= (async () => {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    grant usage on schema public to anon, authenticated;`);
  for (const f of readdirSync("supabase/migrations").sort()) await db.exec(readFileSync("supabase/migrations/" + f, "utf8"));
  return db;
  })();
  const db = await (await template).clone();
  opened.push(db);
  return db;
}

// two gyms, hidden items, a muscle, a custom exercise, notes, a second person, a typed-in best, old sets with no gym
function richV4() {
  let s = migrateLegacy({ exercises: { "leg-press": { name: "Leg Press", pins: [10, 20], notes: "Seat 4", heavy: { warmup: { weight: 40, reps: 10 }, working: { weight: 100, reps: 5, sets: 4 } } } } });
  const a = addGym(s, "Hotel", { from: "main", ids: ["leg-press", "deadlift"] });
  s = a.store;
  let hotel = updateItem(s.gyms[a.id], "deadlift", { muscle: "glutes" });
  hotel = hideItem(hotel, "leg-press");
  hotel = hideWeightSet(hotel, "dumbbells");
  hotel = addItem(hotel, { name: "Cable Row", group: "arms", type: "stack", unit: "kg" }).gym;
  s = { ...s, gyms: { ...s.gyms, [a.id]: hotel } };
  s.people.awp.superset = { pairs: [["bicep-curl", "tricep-extension"]], suitable: ["bicep-curl", "pull-up"] };
  s.people.awp.gyms[a.id] = { machines: { "leg-press": { pbWeight: 150, pbReps: 3, notes: "Hotel seat" } } };
  s.people.sam = { name: "Sam", defaults: { heavy: { reps: 8, sets: 3, warmupReps: 12 } }, gyms: { main: { machines: {} } } };
  const sets = [
    makeSet({ exerciseId: "leg-press", weight: 100.5, reps: 8, mode: "heavy", gymId: "main", unit: "lb", now: new Date("2026-11-01T10:00:00Z") }),
    makeSet({ exerciseId: "pull-up", weight: 10, reps: 6, mode: "heavy", gymId: "main", unit: "kg", now: new Date("2026-11-01T10:20:00Z") }),
    makeSet({ exerciseId: "bicep-curl", weight: 50, reps: 10, mode: "volume", gymId: "main", unit: "lb", now: new Date("2026-11-03T10:00:00Z") }),
    makeSet({ exerciseId: "leg-press", weight: 90, reps: 9, mode: "heavy", gymId: a.id, unit: "lb", now: new Date("2026-11-03T12:00:00Z") }),
    makeSet({ exerciseId: "crunch", reps: 20, now: new Date("2026-11-03T12:10:00Z") }),
    makeSet({ exerciseId: "custom-x", minutes: 12, gymId: "main", now: new Date("2026-11-04T09:00:00Z") }),
  ];
  return toStoreV4(cleanStore(s), sets);
}

test("the rich data loads and reads back identical", async () => {
  const v4 = richV4();
  const db = await freshDb();
  const counts = await loadTables(db, v4);
  assert.equal(counts.logged_set, v4.tables.logged_set.length);
  assert.ok(counts.gym_equipment > 40 && counts.personal_setup >= 2 && counts.workout >= 3);
  assert.deepEqual(compareTables(v4, await readTables(db)), []);
});

test("a day of watch totals loads and reads back identical, with blank figures kept blank", async () => {
  const v4 = richV4();
  v4.tables.garmin_day.push({ id: "awp:day:2026-12-01", personId: "awp", day: "2026-12-01", steps: 4200, distanceM: 3100.5, floors: 12, activeKcal: 250, intensityMin: 30, restingHr: 52, hrv: 58.2, endurance: 7100 },
    { id: "awp:day:2026-12-02", personId: "awp", day: "2026-12-02", steps: 6000 });
  const db = await freshDb();
  await loadTables(db, v4);
  assert.deepEqual(compareTables(v4, await readTables(db)), []);
});

test("challenge attempts and levels load and read back identical", async () => {
  const v4 = richV4();
  v4.tables.challenge_level.push(...defaultLevelRows("awp"));
  v4.tables.challenge_attempt.push({ id: "ch-aaaaaaaa", personId: "awp", testId: "trap-bar-deadlift", day: "2026-10-19", result: 102.5, reps: 5, loadKg: 102.5, level: 1, note: "new bar" },
    { id: "ch-bbbbbbbb", personId: "awp", testId: "plank", day: "2026-11-23", result: 211, level: 3 });
  const db = await freshDb();
  await loadTables(db, v4);
  assert.deepEqual(compareTables(v4, await readTables(db)), []);
});

test("the database refuses an unknown test, a level out of range and the same level twice", async () => {
  const db = await freshDb();
  await loadTables(db, richV4());
  const attempt = (testId, level) => db.query(`insert into challenge_attempt (id, person_id, test_id, day, result, level) values ('x','awp','${testId}','2026-12-01',1,${level})`);
  await assert.rejects(attempt("sit-ups", 1), /check/);
  await assert.rejects(attempt("plank", 4), /check/);
  const level = (id) => db.query(`insert into challenge_level (id, person_id, test_id, level, target) values ('${id}','awp','plank',1,120)`);
  await level("awp:plank:1");
  await assert.rejects(level("other"), /unique|duplicate/);
});

test("an outdoors place (golf and walks) and its garmin row load and read back identical", async () => {
  const v4 = richV4();
  v4.tables.gym.push({ id: "g-outdoors", name: "Outdoors", units: {}, outdoors: true });
  v4.tables.garmin_activity.push({ id: "awp:garmin:1", personId: "awp", garminId: "1", activityType: "golf", start: "2026-11-20T09:43:40.000Z",
    end: "2026-11-20T13:42:57.000Z", durationS: 14357.125, distanceM: 10774.67, avgHr: 86, maxHr: 117, zone1S: 4421.986, zone2S: 115, zone3S: 0, zone4S: 0, zone5S: 0,
    steps: 21400, climbM: 83.5, movingS: 13900, location: "Brockhill" });
  const db = await freshDb();
  await loadTables(db, v4);
  assert.deepEqual(compareTables(v4, await readTables(db)), []);
});

test("single-leg reps load and read back identical, and the database refuses half a pair or a negative", async () => {
  const v4 = richV4();
  const row = v4.tables.logged_set.find((r) => r.exerciseId === "leg-press" && !r.manual);
  Object.assign(row, { reps: 22, repsLeft: 12, repsRight: 10 });
  const db = await freshDb();
  await loadTables(db, v4);
  assert.deepEqual(compareTables(v4, await readTables(db)), []);
  const back = (await readTables(db)).tables.logged_set.find((r) => r.id === row.id);
  assert.deepEqual([back.reps, back.repsLeft, back.repsRight], [22, 12, 10]);
  assert.equal((await db.query("select count(*)::int as n from logged_set where reps_left is not null")).rows[0].n, 1);
  await assert.rejects(db.query(`update logged_set set reps_right = null where id = '${row.id}'`), /logged_set_both_legs/);
  await assert.rejects(db.query(`update logged_set set reps_left = null where id = '${row.id}'`), /logged_set_both_legs/);
  await assert.rejects(db.query(`update logged_set set reps_left = -1 where id = '${row.id}'`), /check constraint/);
  await db.query(`update logged_set set reps_left = null, reps_right = null where id = '${row.id}'`);   // both blank is fine
});

test("the single limb switch loads and reads back identical", async () => {
  const v4 = richV4();
  const row = v4.tables.personal_setup.find((r) => r.dayType === null) ?? v4.tables.personal_setup[0];
  row.singleLimb = true;
  const db = await freshDb();
  await loadTables(db, v4);
  assert.deepEqual(compareTables(v4, await readTables(db)), []);
  assert.equal((await db.query("select count(*)::int as n from personal_setup where single_limb")).rows[0].n, 1);
});

test("an empty store loads and reads back identical", async () => {
  const v4 = toStoreV4(cleanStore(emptyStore()), []);
  const db = await freshDb();
  await loadTables(db, v4);
  assert.deepEqual(compareTables(v4, await readTables(db)), []);
});

test("a database that already holds data is refused unless replace is asked for", async () => {
  const v4 = richV4();
  const db = await freshDb();
  await loadTables(db, v4);
  await assert.rejects(loadTables(db, v4), /already holds data/);
  await loadTables(db, v4, { replace: true });
  assert.deepEqual(compareTables(v4, await readTables(db)), []);
});

test("a failed load changes nothing", async () => {
  const v4 = richV4();
  const bad = JSON.parse(JSON.stringify(v4));
  bad.tables.logged_set[0].exerciseId = "no-such-exercise";
  const db = await freshDb();
  await assert.rejects(loadTables(db, bad), /foreign key/);
  assert.equal((await db.query("select count(*)::int as n from person")).rows[0].n, 0);
  await loadTables(db, v4);   // and the database is still usable
});

test("the comparison notices a changed or missing row, and names only tables", async () => {
  const v4 = richV4();
  const db = await freshDb();
  await loadTables(db, v4);
  await db.exec("update person set name = 'Someone else' where id = 'sam'; delete from logged_set where seq = 0");
  const problems = compareTables(v4, await readTables(db));
  assert.ok(problems.some((p) => p.startsWith("person")) && problems.some((p) => p.startsWith("logged_set")));
  assert.ok(!problems.join(" ").includes("Someone else"));
});

test("names and blanks convert both ways", () => {
  const rows = toRows(richV4());
  assert.ok(rows.personal_setup.every((r) => ["none", "heavy", "volume"].includes(r.day_type)));
  assert.ok(rows.gym_member.every((r) => Array.isArray(r.off_types)));
  assert.ok(rows.logged_set.every((r) => typeof r.manual === "boolean"));
  assert.ok(rows.gym_equipment.some((r) => r.stack_spec !== undefined || r.pins !== undefined));
});
