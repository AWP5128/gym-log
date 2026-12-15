// Step 124: who sees a gym and hiding a gym, checked with an in-memory Postgres (PGlite). No Docker needed.
// A small stand-in for Supabase's roles and auth.users (with email and confirmed time) is created first.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const U = { me: "00000000-0000-0000-0000-0000000000a1", fam: "00000000-0000-0000-0000-0000000000a2",
  stranger: "00000000-0000-0000-0000-0000000000a3", unconfirmed: "00000000-0000-0000-0000-0000000000a4",
  twin: "00000000-0000-0000-0000-0000000000a5" };

let template;
const opened = [];
test.after(async () => { for (const d of opened) await d.close(); if (template) await (await template).close(); });   // or the run never finishes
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
      insert into auth.users values
        ('${U.me}', 'Me@Example.com', now()), ('${U.fam}', 'fam@example.com', now()), ('${U.stranger}', 'stranger@example.com', now()),
        ('${U.unconfirmed}', 'late@example.com', null), ('${U.twin}', 'me@example.com', now());`);
    for (const f of ["20261110104000_people_gyms_equipment", "20261111100000_invites", "20261215100000_gym_roles"])
      await db.exec(readFileSync(`supabase/migrations/${f}.sql`, "utf8"));
    return db;
  })();
  const db = await (await template).clone();
  opened.push(db);
  // invites are added the way the owner will do it: from the laptop, as the superuser
  await db.exec(`insert into invite (email, person_id, name) values ('me@example.com','awp','Awp'),('fam@example.com','fam','Fam'),('late@example.com','late','Late')`);
  return db;
}
async function as(db, who, sql) {
  await db.exec(who === "anon" ? "set role anon" : `set role authenticated; select set_config('request.jwt.claim.sub','${U[who]}',false)`);
  try { return await db.query(sql); } finally { await db.exec("reset role; select set_config('request.jwt.claim.sub','',false)"); }
}
const rows = async (db, who, sql) => (await as(db, who, sql)).rows;
const claim = async (db, who) => (await rows(db, who, "select app.claim_invite() as p"))[0].p;


test("a person in no gym yet can be seen by a signed-in person; once in a gym only people who share it can", async () => {
  const db = await freshDb();
  await claim(db, "me"); await claim(db, "fam");
  await as(db, "me", "select app.create_gym('main','Main')");
  assert.deepEqual((await rows(db, "me", "select id from person order by id")).map((r) => r.id), ["awp", "fam"]);   // fam is in no gym yet
  assert.deepEqual((await rows(db, "fam", "select id from person order by id")).map((r) => r.id), ["fam"]);   // fam sees only themselves: awp is in a gym fam does not share
  await as(db, "me", "insert into gym_member (person_id,gym_id,role,status) values ('fam','main','member','active')");
  assert.deepEqual((await rows(db, "fam", "select id from person order by id")).map((r) => r.id), ["awp", "fam"]);   // they share main now
  await as(db, "me", "delete from gym_member where person_id='fam'");
  await as(db, "fam", "select app.create_gym('famgym','Fam')");
  assert.deepEqual((await rows(db, "me", "select id from person order by id")).map((r) => r.id), ["awp"]);            // fam is in a gym of their own: not shared
});

test("a member hides a gym on their own row; role and status stay theirs to keep, and others keep seeing the gym", async () => {
  const db = await freshDb();
  await claim(db, "me"); await claim(db, "fam");
  await as(db, "me", "select app.create_gym('main','Main')");
  await as(db, "me", "insert into gym_member (person_id,gym_id,role,status) values ('fam','main','member','active')");
  // the app sends a whole row as an upsert
  await as(db, "fam", "insert into gym_member (person_id,gym_id,role,status,off_types,hidden) values ('fam','main','member','active','{}',true) on conflict (person_id,gym_id) do update set hidden = excluded.hidden, off_types = excluded.off_types");
  assert.deepEqual(await rows(db, "me", "select person_id, hidden from gym_member order by person_id"), [{ person_id: "awp", hidden: null }, { person_id: "fam", hidden: true }]);
  assert.equal((await rows(db, "fam", "select * from gym")).length, 1);
  await as(db, "fam", "insert into gym_member (person_id,gym_id,role,status,hidden) values ('fam','main','member','active',null) on conflict (person_id,gym_id) do update set hidden = excluded.hidden");
  assert.equal((await rows(db, "fam", "select hidden from gym_member where person_id='fam'"))[0].hidden, null);
});

test("a member cannot use the whole-row save to give themselves a role, join a gym, or change anyone else", async () => {
  const db = await freshDb();
  await claim(db, "me"); await claim(db, "fam"); await claim(db, "stranger").catch(() => {});
  await as(db, "me", "select app.create_gym('main','Main')");
  await as(db, "me", "insert into gym_member (person_id,gym_id,role,status) values ('fam','main','member','active')");
  await assert.rejects(as(db, "fam", "insert into gym_member (person_id,gym_id,role,status) values ('fam','main','editor','active') on conflict (person_id,gym_id) do update set role = excluded.role"), /row-level security/);
  await assert.rejects(as(db, "fam", "insert into gym_member (person_id,gym_id,role,status) values ('fam','main','owner','active') on conflict (person_id,gym_id) do update set role = excluded.role"), /row-level security/);
  await assert.rejects(as(db, "fam", "insert into gym_member (person_id,gym_id,role,status) values ('awp','main','member','active') on conflict (person_id,gym_id) do update set role = excluded.role"), /row-level security/);
  assert.deepEqual(await rows(db, "me", "select person_id, role from gym_member order by person_id"), [{ person_id: "awp", role: "owner" }, { person_id: "fam", role: "member" }]);
});

test("the owner makes a member an editor and takes a person out; an editor cannot", async () => {
  const db = await freshDb();
  await claim(db, "me"); await claim(db, "fam");
  await as(db, "me", "select app.create_gym('main','Main')");
  await as(db, "me", "insert into gym_member (person_id,gym_id,role,status) values ('fam','main','member','active')");
  await as(db, "me", "insert into gym_member (person_id,gym_id,role,status) values ('fam','main','editor','active') on conflict (person_id,gym_id) do update set role = excluded.role");
  assert.equal((await rows(db, "fam", "select role from gym_member where person_id='fam'"))[0].role, "editor");
  await assert.rejects(as(db, "fam", "insert into gym_member (person_id,gym_id,role,status) values ('fam','main','member','active') on conflict (person_id,gym_id) do update set role = excluded.role"), /row-level security|Only the gym owner/);
  await as(db, "me", "delete from gym_member where person_id='fam'");
  assert.equal((await rows(db, "fam", "select * from gym")).length, 0);
});

test("the owner deletes a gym and the server removes what hangs on it; the gym delete must come first", async () => {
  const db = await freshDb();
  await claim(db, "me");
  await as(db, "me", "select app.create_gym('b','B')");
  // the order the app sends: the gym first, then what hung on it (already gone, so these remove nothing and are not errors)
  await as(db, "me", "delete from gym where id='b'");
  await as(db, "me", "delete from gym_member where gym_id='b' and person_id='awp'");
  assert.equal((await rows(db, "me", "select * from gym where id='b'")).length, 0);
  assert.equal((await rows(db, "me", "select * from gym_member where gym_id='b'")).length, 0);
});

test("after the owner's own member row is gone the gym can no longer be deleted: this is why the gym goes first", async () => {
  const db = await freshDb();
  await claim(db, "me");
  await as(db, "me", "select app.create_gym('b','B')");
  await as(db, "me", "delete from gym_member where gym_id='b' and person_id='awp'");
  await as(db, "me", "delete from gym where id='b'");
  assert.equal((await db.query("select * from gym where id='b'")).rows.length, 1);   // still there: nothing was deleted
});

test("a member or an editor cannot delete a gym", async () => {
  const db = await freshDb();
  await claim(db, "me"); await claim(db, "fam");
  await as(db, "me", "select app.create_gym('b','B')");
  await as(db, "me", "insert into gym_member (person_id,gym_id,role,status) values ('fam','b','editor','active')");
  await as(db, "fam", "delete from gym where id='b'");
  assert.equal((await db.query("select * from gym where id='b'")).rows.length, 1);
});
