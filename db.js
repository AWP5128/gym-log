// The saved data as tables, held in memory exactly as saved (stage D of the refactor). Pure (no browser calls).
//
// A "db" is the saved version 4 object itself: { version: 4, currentGym, defaultGym, currentPerson, tables: { person: [rows], ... } }
// (see schema4.js for what each table holds). Nothing here changes a db in place: every write gives a new db that shares
// every table it did not touch with the old one, so a screen can tell by `===` that a table is unchanged.
// A row is found by its key fields (KEYS). A row's other fields are whatever schema4.js saves; this file does not look at them.

import { TABLES, SCHEMA_VERSION, gymFromRows, customFromRows, personFromRows, gymRow, equipmentRows, exerciseTables, personRow, setupRows, setTables, groupLookup } from "./schema4.js";
import { cleanGym } from "./store.js";

// The fields that identify a row in each table (a field that is missing counts as null, as dayType does on a person's
// per-machine row that is not for one day type).
export const KEYS = {
  person: ["id"],
  gym: ["id"],
  gym_member: ["personId", "gymId"],
  gym_equipment: ["gymId", "id"],
  equipment_type: ["id"],
  exercise_type: ["id"],
  exercise: ["id"],
  personal_setup: ["personId", "gymId", "exerciseId", "dayType"],
  circuit: ["id"],
  circuit_exercise: ["id"],
  circuit_run: ["id"],
  workout: ["id"],
  workout_type: ["id"],
  workout_exercise: ["id"],
  logged_set: ["id"],
  garmin_activity: ["id"],
  garmin_day: ["id"],
  challenge_attempt: ["id"],
  challenge_level: ["id"],
};

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const same = (a, b) => (a ?? null) === (b ?? null);

// The saved data as a db, or null when it is not version 4 tables. A table the saved data lacks is empty.
export function openDb(raw) {
  if (!isObj(raw) || raw.version !== SCHEMA_VERSION || !isObj(raw.tables)) return null;
  const tables = {};
  for (const t of TABLES) {
    const rows = raw.tables[t];
    if (rows !== undefined && !Array.isArray(rows)) return null;
    tables[t] = rows ?? [];
  }
  return { ...raw, tables };
}

const rowsIn = (db, table) => {
  if (!KEYS[table]) throw new Error("No such table: " + table);
  return db.tables[table] ?? [];
};
const matches = (row, where) => Object.entries(where).every(([k, v]) => same(row[k], v));

// Every row of a table whose fields equal the ones in `where` (no `where` gives the whole table).
export const rowsOf = (db, table, where = {}) => {
  const rows = rowsIn(db, table);
  return Object.keys(where).length ? rows.filter((r) => matches(r, where)) : rows;
};

// The first row that matches, or null.
export const rowOf = (db, table, where) => rowsIn(db, table).find((r) => matches(r, where)) ?? null;

// The same db with `row` saved: it replaces the row with the same key where it stands, or is added at the end.
export function putRow(db, table, row) {
  const rows = rowsIn(db, table);
  const key = Object.fromEntries(KEYS[table].map((k) => [k, row[k]]));
  const at = rows.findIndex((r) => matches(r, key));
  const next = at === -1 ? [...rows, row] : rows.map((r, i) => (i === at ? row : r));
  return { ...db, tables: { ...db.tables, [table]: next } };
}

// Several rows saved one after the other (a row that comes twice ends up as its last version).
export const putRows = (db, table, rows) => rows.reduce((d, r) => putRow(d, table, r), db);

// The same db without the rows that match `where`; the same db object when none matched.
export function dropRows(db, table, where) {
  if (!Object.keys(where).length) throw new Error("dropRows needs at least one field to match (it would drop the whole table)");
  const rows = rowsIn(db, table);
  const kept = rows.filter((r) => !matches(r, where));
  return kept.length === rows.length ? db : { ...db, tables: { ...db.tables, [table]: kept } };
}

// ---------- Which gym and which person (the saved data's own fields, not table rows) ----------
// Each gives the same db when the gym does not exist, as a choice of an unknown gym is ignored.
const hasGym = (db, id) => typeof id === "string" && rowOf(db, "gym", { id }) !== null;

// The gym in use now.
export const useGym = (db, id) => (hasGym(db, id) ? { ...db, currentGym: id } : db);

// The gym the app starts in.
export const setDefault = (db, id) => (hasGym(db, id) ? { ...db, defaultGym: id } : db);

// Back to the default gym.
export const useDefault = (db) => useGym(db, db.defaultGym);

// ---------- Gyms (the gym table; a gym's equipment rows come with the equipment, later) ----------
// A person's own membership row of a gym (undefined when they are not in it).
export const memberOf = (db, personId, gymId) => rowOf(db, "gym_member", { personId, gymId }) ?? undefined;

// Whether a person sees a gym in their lists: they are an active member of it and have not hidden it. A person with no membership
// rows at all (a phone from before gyms had members) sees every gym.
const sees = (db, personId, gymId) => {
  const m = memberOf(db, personId, gymId);
  if (m) return m.status === "active" && m.hidden !== true;
  return !rowsOf(db, "gym_member").some((r) => r.personId === personId);
};

// The gyms as the screens list them: [{ id, name }], the ones this person sees (the current person unless given).
// An outdoors place (golf and walks from the watch) has no equipment and is left out. A gym a person has hidden is left out too;
// its sessions still count everywhere else, they come from the workouts, not from this list.
export const gymsOf = (db, personId = db.currentPerson) =>
  rowsOf(db, "gym").filter((g) => !g.outdoors && sees(db, personId, g.id)).map((g) => ({ id: g.id, name: g.name }));

// The gyms this person has hidden: [{ id, name }].
export const hiddenGymsOf = (db, personId = db.currentPerson) =>
  rowsOf(db, "gym").filter((g) => !g.outdoors && memberOf(db, personId, g.id)?.hidden === true).map((g) => ({ id: g.id, name: g.name }));

// Hides a gym from this person's own view (on = true), or shows it again. Only their own membership row changes.
export function hideGym(db, personId, gymId, on = true) {
  const m = memberOf(db, personId, gymId);
  if (!m) return db;
  const { hidden: _, ...rest } = m;
  return putRow(db, "gym_member", on ? { ...rest, hidden: true } : rest);
}

// ---------- Circuits: the rows of one circuit ----------
// A circuit's exercises and runs go with it. The sets logged during a run stay (they are the person's history); they just stop pointing at the run.
export function dropCircuitRows(db, circuitId) {
  const runs = new Set(rowsOf(db, "circuit_run", { circuitId }).map((r) => r.id));
  let next = db;
  if (runs.size) next = { ...next, tables: { ...next.tables, logged_set: rowsOf(next, "logged_set").map((s) => {
    if (!runs.has(s.circuitRunId)) return s;
    const { circuitRunId: _a, round: _b, ...rest } = s;
    return rest;
  }) } };
  for (const table of ["circuit_run", "circuit_exercise"]) next = dropRows(next, table, { circuitId });
  return dropRows(next, "circuit", { id: circuitId });
}

// ---------- Deleting a gym ----------
// Why a gym cannot be deleted by this person, as short codes (empty = it can): "owner" (only an owner deletes), "outdoors" (the place for
// golf and walks), "last" (the only gym), "sessions" (a workout was logged there), "sets" (a set, or a typed-in best, is saved there),
// "people" (someone else has a place in it).
export function gymDeleteBlocks(db, personId, gymId) {
  const gym = rowOf(db, "gym", { id: gymId });
  if (!gym) return ["missing"];
  const why = [];
  if (roleOf(db, personId, gymId) !== "owner") why.push("owner");
  if (gym.outdoors) why.push("outdoors");
  if (rowsOf(db, "gym").filter((g) => !g.outdoors).length < 2) why.push("last");
  if (rowsOf(db, "workout", { gymId }).length > 0) why.push("sessions");
  if (rowsOf(db, "logged_set", { gymId }).length > 0) why.push("sets");
  if (rowsOf(db, "gym_member", { gymId }).some((m) => m.personId !== personId)) why.push("people");
  return why;
}

// The db without the gym: its row, its equipment, its members and every person's settings there. Nothing else changes. Callers check
// gymDeleteBlocks first and move the current and default gym off it (the server removes the same rows when the gym row goes).
export function deleteGym(db, gymId) {
  let next = db;
  for (const table of ["personal_setup", "gym_member", "gym_equipment"]) next = dropRows(next, table, { gymId });
  for (const c of rowsOf(db, "circuit", { gymId })) next = dropCircuitRows(next, c.id);   // everyone's circuits there go with it
  return dropRows(next, "gym", { id: gymId });
}

// ---------- Roles ----------
// A person's role at a gym: "owner", "editor" or "member". "none" when they have memberships but not at this gym. A pending member counts as
// a member. A person with no membership rows at all (a phone from before gyms had members) is the owner of everything.
export function roleOf(db, personId, gymId) {
  const m = memberOf(db, personId, gymId);
  if (m) return m.status === "active" ? m.role : "member";
  return rowsOf(db, "gym_member").some((r) => r.personId === personId) ? "none" : "owner";
}
export const canEditGym = (db, personId, gymId) => ["owner", "editor"].includes(roleOf(db, personId, gymId));

// The people who could be given a place at a gym, other than the person asking: [{ id, name, role }] where role is "none", "member",
// "editor" or "owner". Only the people this phone knows about (the database shows a person who is in no gym yet to everyone).
export const peopleAt = (db, gymId, exceptId = db.currentPerson) =>
  rowsOf(db, "person").filter((p) => p.id !== exceptId).map((p) => {
    const m = memberOf(db, p.id, gymId);
    return { id: p.id, name: p.name, role: m && m.status === "active" ? m.role : "none" };
  });

// Gives a person a role at a gym ("member" or "editor"), or takes them out ("none"). An owner's row is never changed here, and nobody
// is made an owner here. The person must exist. Their own columns on the row (hidden, offTypes) are kept.
export function setMemberRole(db, gymId, personId, role) {
  if (!rowOf(db, "gym", { id: gymId }) || !rowOf(db, "person", { id: personId })) return db;
  const m = memberOf(db, personId, gymId);
  if (m?.role === "owner") return db;
  if (role === "none") return m ? dropRows(db, "gym_member", { personId, gymId }) : db;
  if (role !== "member" && role !== "editor") return db;
  return putRow(db, "gym_member", { ...(m || { offTypes: [] }), personId, gymId, role, status: "active" });
}

// A gym's name (its id when there is no such gym).
export const gymNameOf = (db, id) => rowOf(db, "gym", { id })?.name ?? id;

// A blank name or an unknown gym leaves the db as it was.
export function renameGym(db, id, name) {
  const clean = String(name ?? "").trim();
  const gym = rowOf(db, "gym", { id });
  if (!gym || !clean) return db;
  return putRow(db, "gym", { ...gym, name: clean });
}

// A new gym is owned by the person using the phone (every person, when none is the current one): a member row after that person's
// other gyms, as a conversion lists them. Other people on the phone are added by the owner, with a role (setMemberRole).
const withMembers = (db, gymId) => {
  let next = db;
  const people = rowsOf(next, "person");
  const owners = people.some((p) => p.id === next.currentPerson) ? people.filter((p) => p.id === next.currentPerson) : people;
  for (const p of owners) {
    const rows = rowsOf(next, "gym_member");
    if (rows.some((r) => r.personId === p.id && r.gymId === gymId)) continue;
    const last = rows.map((r) => r.personId).lastIndexOf(p.id);
    const member = { personId: p.id, gymId, role: "owner", status: "active", offTypes: [] };
    const list = last === -1 ? [...rows, member] : [...rows.slice(0, last + 1), member, ...rows.slice(last + 1)];
    next = { ...next, tables: { ...next.tables, gym_member: list } };
  }
  return next;
};

// ---------- A gym's equipment ----------
// Saves a gym as the gym functions in gym.js give it ({ name, units, equipment, weightSets, ... }): its gym row, its equipment
// rows (kept where the gym's old ones were, so the list order does not change), the owner rows of a new gym, and the
// exercise and exercise_type tables, which depend on what every gym has. This is the one way equipment is written.
export function putGym(db, id, rawGym) {
  const gym = cleanGym(rawGym);   // a gym is tidied up before it is saved, as when a store is read (adds the starter marks to a gym that lacks them)
  let next = putRow(db, "gym", gymRow(id, gym));
  next = withMembers(next, id);
  const rows = rowsOf(next, "gym_equipment");
  const at = rows.findIndex((r) => r.gymId === id);
  const kept = rows.filter((r) => r.gymId !== id);
  const place = at === -1 ? kept.length : at;   // the rows before the gym's first old row are all kept
  next = { ...next, tables: { ...next.tables, gym_equipment: [...kept.slice(0, place), ...equipmentRows(id, gym), ...kept.slice(place)] } };
  const { exercise, exercise_type } = exerciseTables(next.tables);
  return { ...next, tables: { ...next.tables, exercise, exercise_type } };
}

// ---------- A person's own settings ----------
// Rows of a table that match `pred` are replaced by `rows`, where the first old one stood (at the end when there was none).
const replaceBlock = (db, table, pred, rows) => {
  const old = rowsOf(db, table);
  const at = old.findIndex(pred);
  const kept = old.filter((r) => !pred(r));
  const place = at === -1 ? kept.length : at;   // the rows before the first old one are all kept
  return { ...db, tables: { ...db.tables, [table]: [...kept.slice(0, place), ...rows, ...kept.slice(place)] } };
};

// Saves a person as the store functions give them ({ name, defaults, gyms: { gymId: { machines, never, use, single } }, superset }):
// the person row, the personal_setup rows and typed-in bests (in the order a conversion lists them), the owner rows of a new
// person, and the exercise and exercise_type tables. Setups for a gym that does not exist are not saved, as in a conversion.
export function putPerson(db, id, person) {
  const isNew = !rowOf(db, "person", { id });
  let next = putRow(db, "person", personRow(id, person));
  if (isNew) {
    const members = rowsOf(next, "gym").map((g) => ({ personId: id, gymId: g.id, role: "owner", status: "active", offTypes: [] }));
    next = putRows(next, "gym_member", members);
  }
  const { rows, manual } = setupRows(id, person, new Set(rowsOf(next, "gym").map((g) => g.id)));
  next = replaceBlock(next, "personal_setup", (r) => r.personId === id, rows);
  // typed-in bests come first in logged_set, person by person, ahead of the real sets
  const logged = rowsOf(next, "logged_set");
  const bests = logged.filter((r) => r.manual === true);
  const people = rowsOf(next, "person").map((p) => p.id);
  const ordered = people.flatMap((pid) => (pid === id ? manual : bests.filter((r) => r.personId === pid)));
  next = { ...next, tables: { ...next.tables, logged_set: [...ordered, ...logged.filter((r) => r.manual !== true)] } };
  const { exercise, exercise_type } = exerciseTables(next.tables);
  return { ...next, tables: { ...next.tables, exercise, exercise_type } };
}

// ---------- Logged sets ----------
// Saves the list of sets the screens keep (the old flat list): the workout, workout_type, workout_exercise and logged_set rows
// are worked out from the whole list again (they depend on it: a workout's start and end, a day's first mode, seq), the typed-in
// bests are kept as they are, and the exercise and exercise_type tables are brought up to date. Every other table is untouched.
// The golf and walk workouts a Garmin import made at the Outdoors place have no sets: they are kept as they are (with their parts).
export function putSets(db, sets) {
  const made = setTables(db.currentPerson, sets, groupLookup(db.tables));
  const bests = rowsOf(db, "logged_set").filter((r) => r.manual === true);
  const outdoors = new Set(rowsOf(db, "gym").filter((g) => g.outdoors).map((g) => g.id));
  const keepW = rowsOf(db, "workout").filter((w) => outdoors.has(w.gymId));
  const wIds = new Set(keepW.map((w) => w.id));
  const keepT = rowsOf(db, "workout_type").filter((t) => wIds.has(t.workoutId));
  const tIds = new Set(keepT.map((t) => t.id));
  const keepE = rowsOf(db, "workout_exercise").filter((e) => tIds.has(e.workoutTypeId));
  const next = {
    ...db,
    tables: {
      ...db.tables,
      workout: [...keepW, ...made.workout], workout_type: [...keepT, ...made.workout_type], workout_exercise: [...keepE, ...made.workout_exercise],
      logged_set: [...bests, ...made.logged_set],
    },
  };
  const { exercise, exercise_type } = exerciseTables(next.tables);
  return { ...next, tables: { ...next.tables, exercise, exercise_type } };
}

// One gym as the screens use it (name, units, equipment, weight sets ...), read from the gym and gym_equipment rows.
// undefined when there is no such gym. It is tidied the same way reading a whole store tidies each gym.
export function gymOf(db, id) {
  const g = rowOf(db, "gym", { id });
  return g ? cleanGym(gymFromRows(db.tables, g)) : undefined;
}

// The exercises you added, from the tables (the same list the whole store gives as `custom`).
export const customOfDb = (db) => customFromRows(db.tables);

// One person as the screens use them (name, defaults, gyms with machines, never and use marks, supersets), read from the tables.
// undefined when there is no such person.
export function personOf(db, id) {
  const p = rowOf(db, "person", { id });
  return p ? personFromRows(db.tables, p) : undefined;
}

// The gyms and added exercises together, in the shape the machines-file and add-gym functions take ({ gyms, custom }).
export function gymsViewOf(db) {
  const gyms = {};
  for (const g of rowsOf(db, "gym")) gyms[g.id] = gymOf(db, g.id);
  return { gyms, custom: customOfDb(db) };
}
