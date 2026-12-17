// Step 129: the server rules for circuits, checked with an in-memory Postgres (PGlite) and every migration applied.
// Circuits are private to their person; a set may point only at the person's own run; removing a circuit keeps the sets.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const U = { me: "00000000-0000-0000-0000-0000000000a1", fam: "00000000-0000-0000-0000-0000000000a2" };
const DENIED = /permission denied|row-level security/;
let template;
const opened = [];
test.after(async () => { for (const d of opened) await d.close(); if (template) await (await template).close(); });
async function as(db, who, sql) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${U[who]}',false)`);
  try { return await db.query(sql); } finally { await db.exec("reset role; select set_config('request.jwt.claim.sub','',false)"); }
}
const rows = async (db, who, sql) => (await as(db, who, sql)).rows;
const su = async (db, sql) => (await db.query(sql)).rows;
async function blocked(db, who, sql) {
  try { assert.equal((await as(db, who, sql)).affectedRows, 0, sql); } catch (e) { if (e.name === "AssertionError") throw e; assert.match(e.message, DENIED, sql); }
}
async function freshDb() {
  template ??= (async () => {
    const db = new PGlite();
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
      grant usage on schema public to anon, authenticated;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
      insert into auth.users values ('${U.me}', 'me@example.com', now()), ('${U.fam}', 'fam@example.com', now());`);
    for (const f of readdirSync("supabase/migrations").filter((x) => x.endsWith(".sql")).sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, "utf8"));
    await db.exec(`insert into invite (email, person_id, name) values ('me@example.com','awp','Awp'), ('fam@example.com','fam','Fam')`);
    await as(db, "me", "select public.claim_invite()");
    await as(db, "fam", "select public.claim_invite()");
    await as(db, "me", "select public.create_gym('main','Main gym')");
    await as(db, "fam", "select public.create_gym('famgym','Fam gym')");
    await db.exec(`
      insert into equipment_type values ('stack','Stack') on conflict do nothing;
      insert into exercise_type values ('abs','Abs','{}') on conflict do nothing;
      insert into exercise (id, name, exercise_type_id) values ('crunch','Crunch','abs'), ('raise','Leg raise','abs');`);
    return db;
  })();
  const db = await (await template).clone();
  opened.push(db);
  return db;
}
const mine = async (db) => {
  await as(db, "me", "insert into circuit (id, person_id, gym_id, name, rounds) values ('c1','awp','main','Abs circuit',5)");
  await as(db, "me", `insert into circuit_exercise (id, circuit_id, person_id, position, exercise_id, reps, weight) values
    ('ce1','c1','awp',1,'crunch','[10,10,8,8,6]',null), ('ce2','c1','awp',2,'raise','[10]',20)`);
  await as(db, "me", "insert into circuit_run (id, circuit_id, person_id, date, status, elapsed_s, skipped) values ('c1:2026-12-17','c1','awp','2026-12-17','paused',95,'[\"ce2:3\"]')");
};
const SET = (id, who, run, round) => `insert into logged_set (id, person_id, exercise_id, gym_id, time, weight, reps, manual, circuit_run_id, round) values ('${id}','${who}','crunch','${who === "awp" ? "main" : "famgym"}', now(), 0, 10, true, ${run ? `'${run}'` : "null"}, ${round ?? "null"})`;

test("a person saves, reads and changes their own circuit, its exercises and its run", async () => {
  const db = await freshDb();
  await mine(db);
  assert.deepEqual((await rows(db, "me", "select name, rounds from circuit")), [{ name: "Abs circuit", rounds: 5 }]);
  assert.deepEqual((await rows(db, "me", "select reps from circuit_exercise where id = 'ce1'"))[0].reps, [10, 10, 8, 8, 6]);
  await as(db, "me", "update circuit_run set status = 'done', elapsed_s = 300 where id = 'c1:2026-12-17'");
  assert.deepEqual(await rows(db, "me", "select status, elapsed_s::int as s from circuit_run"), [{ status: "done", s: 300 }]);
  await as(db, "me", "update circuit_exercise set position = 2 where id = 'ce1'");
});

test("nobody else sees, adds to, changes or removes them", async () => {
  const db = await freshDb();
  await mine(db);
  for (const t of ["circuit", "circuit_exercise", "circuit_run"]) assert.equal((await rows(db, "fam", `select count(*)::int as n from ${t}`))[0].n, 0, t);
  await assert.rejects(as(db, "fam", "insert into circuit (id, person_id, gym_id, name, rounds) values ('x','awp','main','x',3)"), DENIED);          // as someone else
  await assert.rejects(as(db, "fam", "insert into circuit (id, person_id, gym_id, name, rounds) values ('x','fam','main','x',3)"), DENIED);          // at a gym they are not in
  await assert.rejects(as(db, "fam", "insert into circuit_exercise (id, circuit_id, person_id, position, exercise_id, reps) values ('x','c1','fam',3,'crunch','[10]')"), DENIED);   // onto awp's circuit
  await assert.rejects(as(db, "fam", "insert into circuit_run (id, circuit_id, person_id, date, status) values ('x','c1','fam','2026-12-18','paused')"), DENIED);
  for (const t of ["circuit", "circuit_exercise", "circuit_run"]) { await blocked(db, "fam", `update ${t} set person_id = person_id`); await blocked(db, "fam", `delete from ${t}`); }
  assert.equal((await su(db, "select count(*)::int as n from circuit_exercise"))[0].n, 2);
});

test("the rounds, status and weight rules, and one run per circuit per day", async () => {
  const db = await freshDb();
  await mine(db);
  for (const sql of [
    "insert into circuit (id, person_id, gym_id, name, rounds) values ('r0','awp','main','x',0)",
    "insert into circuit (id, person_id, gym_id, name, rounds) values ('r11','awp','main','x',11)",
    "insert into circuit (id, person_id, gym_id, name, rounds) values ('rn','awp','main','',3)",
    "insert into circuit_run (id, circuit_id, person_id, date, status) values ('bad','c1','awp','2026-12-18','running')",
    "insert into circuit_run (id, circuit_id, person_id, date, status) values ('dup','c1','awp','2026-12-17','done')",
    "insert into circuit_exercise (id, circuit_id, person_id, position, exercise_id, reps, weight) values ('w','c1','awp',3,'crunch','[10]',-1)",
  ]) await assert.rejects(as(db, "me", sql), /violates|duplicate/, sql);
});

test("a set may point at the person's own run and round, not at someone else's", async () => {
  const db = await freshDb();
  await mine(db);
  await as(db, "me", SET("s1", "awp", "c1:2026-12-17", 2));
  assert.deepEqual(await rows(db, "me", "select circuit_run_id as r, round from logged_set"), [{ r: "c1:2026-12-17", round: 2 }]);
  await assert.rejects(as(db, "fam", SET("s2", "fam", "c1:2026-12-17", 1)), DENIED);                    // fam onto awp's run
  await as(db, "fam", SET("s3", "fam", null, null));
  await assert.rejects(as(db, "fam", "update logged_set set circuit_run_id = 'c1:2026-12-17', round = 1 where id = 's3'"), DENIED);
  await assert.rejects(as(db, "me", "update logged_set set round = 0 where id = 's1'"), /violates/);
});

test("removing a circuit removes its exercises and runs but keeps the sets, which forget the run and round", async () => {
  const db = await freshDb();
  await mine(db);
  await as(db, "me", SET("s1", "awp", "c1:2026-12-17", 2));
  await as(db, "me", "delete from circuit where id = 'c1'");
  for (const t of ["circuit", "circuit_exercise", "circuit_run"]) assert.equal((await su(db, `select count(*)::int as n from ${t}`))[0].n, 0, t);
  assert.deepEqual(await su(db, "select id, circuit_run_id as r, round from logged_set"), [{ id: "s1", r: null, round: null }]);
});

test("deletes are remembered for sync, for their person only", async () => {
  const db = await freshDb();
  await mine(db);
  await as(db, "me", "delete from circuit_exercise where id = 'ce2'");
  await as(db, "me", "delete from circuit_run where id = 'c1:2026-12-17'");
  assert.deepEqual(await rows(db, "me", "select key, person_id from deleted_row where table_name like 'circuit%' order by key"),
    [{ key: 'circuit_exercise|["ce2"]', person_id: "awp" }, { key: 'circuit_run|["c1:2026-12-17"]', person_id: "awp" }]);
  assert.equal((await rows(db, "fam", "select count(*)::int as n from deleted_row where table_name like 'circuit%'"))[0].n, 0);
  await as(db, "me", "insert into circuit_exercise (id, circuit_id, person_id, position, exercise_id, reps) values ('ce2','c1','awp',2,'raise','[10]')");   // added again: the memory is cleared
  assert.equal((await rows(db, "me", "select count(*)::int as n from deleted_row where key = 'circuit_exercise|[\"ce2\"]'"))[0].n, 0);
});

test("deleting a gym removes the circuits in it", async () => {
  const db = await freshDb();
  await mine(db);
  await as(db, "fam", "insert into circuit (id, person_id, gym_id, name, rounds) values ('f1','fam','famgym','Fam circuit',3)");
  await as(db, "fam", "delete from gym where id = 'famgym'");
  assert.deepEqual((await su(db, "select id from circuit order by id")).map((r) => r.id), ["c1"]);
});
