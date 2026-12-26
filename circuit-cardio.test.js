// Step 144: cardio machines in circuits. Each round is its own entry, kept on the set itself, and is never a personal best.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { openDb, putSets } from "./db.js";
import { toStoreV4, fromV4 } from "./schema4.js";
import { migrateLegacy } from "./store.js";
import { makeCardioSet, todaysEntries, circuitEntries } from "./cardio.js";
import { saveCircuit, circuitView, removeCircuit, progress, saveRun } from "./circuits.js";
import { pbGroups } from "./pbs.js";
import { detailSessions } from "./actdetails.js";
import { toDbRow, fromDbRow, dbColumns } from "./dbload.js";

const empty = () => openDb(toStoreV4(migrateLegacy({}), []));
const at = (day, time) => new Date(day + "T" + time + ":00");
const row = (now, extra) => makeCardioSet({ exerciseId: "rowing-machine", minutes: 2, distance: 500, unit: "m", watts: 150, gymId: "main", now, ...extra });
const round = (n, now, extra) => row(now, { circuitRunId: "c1:2026-12-24", round: n, ...extra });
const cardioOf = (db) => db.tables.logged_set.filter((s) => s.minutes !== undefined);

test("each round keeps its own distance and watts, and reads back as it was logged", () => {
  const sets = [round(1, at("2026-12-24", "09:02")), round(2, at("2026-12-24", "09:10"), { distance: 520, watts: 160 })];
  const db = putSets(empty(), sets);
  assert.deepEqual(cardioOf(db).map((s) => [s.distance, s.watts, s.isInterval]), [[500, 150, true], [520, 160, true]]);
  assert.equal(db.tables.workout_exercise.length, 1);
  assert.equal(db.tables.workout_exercise[0].distance, null);
  assert.equal(db.tables.workout_exercise[0].start, sets[0].start);
  assert.equal(db.tables.workout_exercise[0].end, sets[1].end);
  assert.deepEqual(fromV4(db).sets, sets);
});

test("a normal entry after circuit rounds keeps its own distance, and only it is today's entry and a best", () => {
  const day = at("2026-12-24", "12:00");
  const sets = [round(1, at("2026-12-24", "09:02")), row(day, { distance: 2000, watts: 100 })];
  const db = putSets(empty(), sets);
  assert.equal(db.tables.workout_exercise[0].distance, 2000);
  assert.deepEqual(fromV4(db).sets, sets);
  assert.equal(todaysEntries(sets, "rowing-machine", day).length, 1);
  assert.equal(circuitEntries(sets, "rowing-machine", day).length, 1);
});

test("intervals are never personal bests, even after the circuit is removed", () => {
  let db = saveCircuit(empty(), { id: "c1", personId: "awp", gymId: "main", name: "C", rounds: 2, exercises: [{ id: "ce1", exerciseId: "rowing-machine", reps: [10], seconds: 120 }] }, () => "x").db;
  db = putSets(db, [round(1, at("2026-12-24", "09:02"))]);
  assert.equal(pbGroups(db).length, 0);
  db = saveRun(db, circuitView(db, "c1"), "2026-12-24", { status: "done", elapsedS: 120 });
  db = removeCircuit(db, "c1");
  assert.equal(pbGroups(db).length, 0);
  const [set] = fromV4(db).sets;
  assert.deepEqual([set.circuitRunId, set.distance, set.watts, set.isInterval], [undefined, 500, 150, true]);
});

test("a machine's target is saved, a time or a distance, and its rounds count as done", () => {
  const out = saveCircuit(empty(), { id: "c1", personId: "awp", gymId: "main", name: "C", rounds: 2, exercises: [
    { id: "a", exerciseId: "rowing-machine", reps: [10], seconds: 90 }, { id: "b", exerciseId: "stationary-bike", reps: [10], metres: 1500 }] }, () => "x");
  const v = circuitView(out.db, "c1");
  assert.deepEqual(v.exercises.map((e) => [e.seconds, e.metres, e.weight]), [[90, null, null], [null, 1500, null]]);
  const p = progress(v, { date: "2026-12-24" }, [round(1, at("2026-12-24", "09:02"))]);
  assert.deepEqual(p.next, { index: 1, round: 1 });
});

test("Activities details counts the distance of normal entries and of every round", () => {
  const db = putSets(empty(), [round(1, at("2026-12-24", "09:02")), round(2, at("2026-12-24", "09:10")), row(at("2026-12-24", "12:00"), { distance: 2000 })]);
  const [session] = detailSessions(db);
  assert.equal(session.km, 3);
  assert.equal(session.min, 6);
});

test("the database takes the new columns and refuses a zero target", async () => {
  const pg = new PGlite();
  await pg.exec("create role anon; create role authenticated; create schema auth; create table auth.users (id uuid primary key, email text); create function auth.uid() returns uuid language sql as $$ select null::uuid $$;");
  for (const f of readdirSync("supabase/migrations").sort()) await pg.exec(readFileSync("supabase/migrations/" + f, "utf8"));
  const cols = async (t) => (await pg.query("select column_name from information_schema.columns where table_name = $1", [t])).rows.map((r) => r.column_name);
  for (const t of ["circuit_exercise", "logged_set"]) for (const c of dbColumns(t)) assert.ok((await cols(t)).includes(c), t + "." + c);
  await pg.exec("insert into person (id, name) values ('p','P'); insert into gym (id, name) values ('g','G'); insert into circuit (id, person_id, gym_id, name, rounds) values ('c','p','g','C',3); insert into exercise (id, name) values ('rm','Rower')").catch((e) => { throw new Error("seed: " + e.message); });
  await assert.rejects(pg.exec("insert into circuit_exercise (id, circuit_id, person_id, position, exercise_id, reps, seconds) values ('x','c','p',1,'rm','[10]',0)"), /check constraint/);
  const app = { id: "s", personId: "p", isInterval: true, distance: 500, watts: 150 };
  assert.deepEqual(fromDbRow("logged_set", toDbRow("logged_set", app)).isInterval, true);
});
