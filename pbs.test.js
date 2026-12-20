import test from "node:test";
import assert from "node:assert/strict";
import { pbGroups, pbRecords, pbCount, pbBuckets, pbFirstDay, PB_CATS } from "./pbs.js";

const db0 = () => ({ tables: {
  gym: [{ id: "a", name: "Powerhouse" }, { id: "b", name: "Work Gym" }],
  exercise: [{ id: "press", name: "Leg Press" }, { id: "dl", name: "Deadlift" }, { id: "pu", name: "Pull-ups" }, { id: "xt", name: "Cross Trainer" }],
  gym_equipment: [], workout: [], workout_type: [], workout_exercise: [], logged_set: [], garmin_activity: [],
} });
const equip = (db, gym, ex, type, unit = "kg") => db.tables.gym_equipment.push({ gymId: gym, id: ex, exerciseId: ex, equipmentTypeId: type, unit });
const lift = (db, gym, ex, day, weight, reps, extra = {}) => db.tables.logged_set.push({ id: "s" + db.tables.logged_set.length, gymId: gym, exerciseId: ex, time: day + "T10:00:00", weight, reps, unit: "kg", ...extra });
const find = (groups, id) => groups.find((g) => g.id === id);
const kinds = (g) => Object.fromEntries(g.series.map((s) => [s.kind, s.recs.map((r) => r.v)]));

test("a machine has two records, the heaviest weight and the heaviest set; the first day is a start line", () => {
  const db = db0(); equip(db, "a", "press", "stack");
  lift(db, "a", "press", "2026-11-01", 50, 10);   // start line
  lift(db, "a", "press", "2026-11-08", 60, 8);    // heavier (60 > 50) and bigger set (480 < 500: no)
  lift(db, "a", "press", "2026-11-15", 50, 12);   // bigger set only (600 > 500)
  const g = find(pbGroups(db), "press|a|B");
  assert.deepEqual(kinds(g), { weight: [60], total: [600] });
  assert.equal(g.cat, "machine");
});

test("a day that beats both records counts as two", () => {
  const db = db0(); equip(db, "a", "press", "plate");
  lift(db, "a", "press", "2026-11-01", 50, 10);
  lift(db, "a", "press", "2026-11-08", 70, 10);
  const recs = pbRecords(pbGroups(db), "2026-11-01", "2026-11-30");
  assert.equal(recs.length, 2);
  assert.equal(pbCount(db, "2026-11-01", "2026-11-30"), 2);
});

test("machines are kept for each gym; weights are compared across gyms", () => {
  const db = db0(); equip(db, "a", "press", "stack"); equip(db, "b", "press", "stack"); equip(db, "a", "dl", "barbell"); equip(db, "b", "dl", "barbell");
  lift(db, "a", "press", "2026-11-01", 100, 10);
  lift(db, "b", "press", "2026-11-02", 50, 10);    // first day at gym b: no record, even though it is lighter than gym a
  lift(db, "b", "press", "2026-11-09", 60, 10);    // record at gym b only
  lift(db, "a", "dl", "2026-11-01", 100, 5);
  lift(db, "b", "dl", "2026-11-09", 110, 5);       // beats gym a's 100: a record for the one shared deadlift
  const groups = pbGroups(db);
  assert.equal(groups.filter((g) => g.exerciseId === "press").length, 2);
  assert.equal(find(groups, "press|a|B").series[0].recs.length, 0);
  assert.equal(find(groups, "press|b|B").series[0].recs.length, 1);
  assert.equal(groups.filter((g) => g.exerciseId === "dl").length, 1);
  assert.equal(find(groups, "dl|*|B").cat, "weights");
  assert.equal(kinds(find(groups, "dl|*|B")).weight.length, 1);
  assert.equal(pbRecords(groups, "2026-11-01", "2026-11-30", "a").length, 2);   // gym a: the shared deadlift's records only (weight and set)
  assert.equal(pbRecords(groups, "2026-11-01", "2026-11-30").length, 4);
});

test("single limb is a different exercise", () => {
  const db = db0(); equip(db, "a", "press", "stack");
  lift(db, "a", "press", "2026-11-01", 100, 10);
  lift(db, "a", "press", "2026-11-08", 40, 12, { repsLeft: 6, repsRight: 6 });
  lift(db, "a", "press", "2026-11-15", 50, 12, { repsLeft: 6, repsRight: 6 });
  const groups = pbGroups(db);
  assert.equal(groups.length, 2);
  assert.equal(find(groups, "press|a|B").series[0].recs.length, 0);
  assert.deepEqual(kinds(find(groups, "press|a|L")), { weight: [50], total: [600] });
});

test("kg and lb are compared in kg", () => {
  const db = db0(); equip(db, "a", "press", "stack", "lb");
  lift(db, "a", "press", "2026-11-01", 100, 8, { unit: "lb" });   // 45.36 kg
  lift(db, "a", "press", "2026-11-08", 50, 8, { unit: "kg" });
  assert.equal(find(pbGroups(db), "press|a|B").series[0].recs[0].v, 50);
});

test("bodyweight: most reps in a set and most reps in a session, two records", () => {
  const db = db0(); equip(db, "a", "pu", "bodyweight");
  lift(db, "a", "pu", "2026-11-01", 0, 8); lift(db, "a", "pu", "2026-11-01", 0, 6);     // set 8, session 14
  lift(db, "a", "pu", "2026-11-08", 0, 8); lift(db, "a", "pu", "2026-11-08", 0, 8); lift(db, "a", "pu", "2026-11-08", 0, 5);   // set 8 (no), session 21 (yes)
  lift(db, "a", "pu", "2026-11-15", 0, 10);       // set 10 (yes), session 10 (no)
  const g = find(pbGroups(db), "pu|*|B");
  assert.deepEqual(kinds(g), { setreps: [10], sessreps: [21] });
  assert.equal(g.cat, "body");
});

test("cardio: best speed and best watts for each gym; no distance means no speed", () => {
  const db = db0(); equip(db, "a", "xt", "cardio", "km");
  const ride = (day, minutes, distance, watts) => {
    const id = "we" + day;
    db.tables.workout.push({ id: "w" + day, date: day });
    db.tables.workout_type.push({ id: "wt" + day, workoutId: "w" + day });
    db.tables.workout_exercise.push({ id: id, workoutTypeId: "wt" + day, distance, watts });
    db.tables.logged_set.push({ id: "c" + day, gymId: "a", exerciseId: "xt", time: day + "T08:00:00", minutes, workoutExerciseId: id });
  };
  ride("2026-11-01", 30, 10000, 100);   // 20 km/h
  ride("2026-11-08", 30, 11000, 100);   // 22 km/h, watts the same
  ride("2026-11-15", 30, null, 120);    // no distance: no speed, watts 120
  const g = find(pbGroups(db), "xt|a|B");
  assert.deepEqual(kinds(g), { speed: [22], watts: [120] });
  assert.equal(g.cat, "cardio");
});

test("walking: the longest walk and the best speed, from the watch, for every gym", () => {
  const db = db0();
  const walk = (start, distanceM, durationS) => db.tables.garmin_activity.push({ activityType: "walking", start, distanceM, durationS });
  walk("2026-11-01T10:00:00Z", 4000, 3600);
  walk("2026-11-08T10:00:00Z", 6000, 4800);   // longer, slower (4.5 km/h)
  walk("2026-11-15T10:00:00Z", 3000, 1800);   // faster (6 km/h)
  walk("2026-11-16T10:00:00Z", 0, 1800);      // no distance: ignored
  const g = find(pbGroups(db), "walking");
  assert.deepEqual(kinds(g), { dist: [6], speed: [4.5, 6] });   // 4, then 4.5, then 6 km/h
  assert.equal(g.gymId, null);
  assert.equal(pbRecords([g], "2026-11-01", "2026-11-30", "a").length, 3);   // walking belongs to every gym
});

test("typed-in bests and sets with no weight are left out; equal is not a record", () => {
  const db = db0(); equip(db, "a", "press", "stack");
  lift(db, "a", "press", "2026-11-01", 50, 10);
  lift(db, "a", "press", "2026-11-08", 50, 10);                    // equal
  lift(db, "a", "press", "2026-11-09", 90, 10, { manual: true });
  lift(db, "a", "press", "2026-11-10", 0, 10);
  assert.equal(pbCount(db, "2026-11-01", "2026-11-30"), 0);
});

test("the slots of a chart follow the period; All is by year", () => {
  const w = pbBuckets("week", "2026-11-30", null, "2026-12-02");
  assert.deepEqual(w.map((b) => b.short), ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]);
  const m = pbBuckets("month", "2026-12", null, "2026-12-02");
  assert.equal(m.length, 5);
  assert.equal(m[0].from, "2026-12-01");
  assert.equal(m[4].to, "2026-12-31");
  assert.deepEqual(pbBuckets("year", "2026", null, "2026-12-02").map((b) => b.short).slice(0, 3), ["Jan", "Feb", "Mar"]);
  assert.deepEqual(pbBuckets("all", "all", "2025-03-04", "2026-12-02").map((b) => b.key), ["2025", "2026"]);
  assert.equal(pbFirstDay([]), null);
  assert.equal(PB_CATS.length, 4);
});

import { mergeGroups, slotBest, kgText, recordText, chartValue } from "./pbs.js";

test("text: pounds first with kilos in brackets, speeds with miles, reps", () => {
  assert.equal(kgText(45.359237), "100 lb (45.4 kg)");
  assert.equal(kgText(45.359237, true), "100 lb");
  assert.equal(recordText("speed", 10), "10 km/h (6.2 mph)");
  assert.equal(recordText("dist", 5.1), "5.1 km (3.2 mi)");
  assert.equal(recordText("setreps", 1), "1 rep");
  assert.equal(recordText("watts", 126.4), "126 W");
  assert.equal(Math.round(chartValue("weight", 45.359237)), 100);
  assert.equal(chartValue("speed", 9.8), 9.8);
  // the units setting (step 136): metric puts kilos first, imperial pounds first and miles first
  assert.equal(kgText(45.359237, false, "metric"), "45.4 kg (100 lb)");
  assert.equal(kgText(45.359237, true, "metric"), "45.4 kg");
  assert.equal(kgText(45.359237, false, "imperial"), "100 lb (45.4 kg)");
  assert.equal(recordText("speed", 10, false, "imperial"), "6.2 mph (10 km/h)");
  assert.equal(recordText("dist", 5.1, true, "imperial"), "3.2 mi");
  assert.equal(recordText("dist", 5.1, false, "metric"), "5.1 km (3.2 mi)");
  assert.equal(chartValue("weight", 45.359237, "metric"), 45.359237);
  assert.equal(Math.round(chartValue("weight", 45.359237, "imperial")), 100);
  assert.equal(Math.round(chartValue("speed", 10, "imperial") * 10) / 10, 6.2);
  assert.equal(chartValue("speed", 10, "metric"), 10);
});

test("one exercise at several gyms can be compared as one: records tagged with their gym, best slot record", () => {
  const db = db0(); equip(db, "a", "press", "stack"); equip(db, "b", "press", "stack");
  lift(db, "a", "press", "2026-11-01", 50, 10); lift(db, "a", "press", "2026-11-08", 60, 10);
  lift(db, "b", "press", "2026-11-02", 40, 10); lift(db, "b", "press", "2026-11-09", 70, 10);
  const m = mergeGroups(pbGroups(db).filter((g) => g.exerciseId === "press"));
  assert.equal(m.series[0].recs.length, 2);
  assert.deepEqual(m.series[0].recs.map((r) => r.gymName), ["Powerhouse", "Work Gym"]);
  assert.equal(m.series[0].best, 70);
  const slot = slotBest(m.series[0], { from: "2026-11-01", to: "2026-11-30" });
  assert.equal(slot.v, 70);
  assert.equal(slot.n, 2);
  assert.equal(slotBest(m.series[0], { from: "2026-10-01", to: "2026-10-31" }), null);
});

// ---------- The logging card ----------
import { pbCardGroup, cardBests, newBests, newBestLines } from "./pbs.js";

test("the card shows this gym's records for a machine and every gym's for weights", () => {
  const db = db0(); equip(db, "a", "press", "stack"); equip(db, "b", "press", "stack"); equip(db, "a", "dl", "barbell"); equip(db, "b", "dl", "barbell");
  lift(db, "a", "press", "2026-11-01", 100, 5); lift(db, "b", "press", "2026-11-02", 80, 5);
  lift(db, "a", "dl", "2026-11-01", 100, 5); lift(db, "b", "dl", "2026-11-02", 120, 5);
  const groups = pbGroups(db);
  assert.equal(pbCardGroup(groups, "press", "b").gymId, "b");
  assert.equal(pbCardGroup(groups, "dl", "a").gymId, null);      // shared by every gym
  assert.equal(pbCardGroup(groups, "dl", "a", true), null);      // nothing logged single limb
  const lines = cardBests(pbCardGroup(groups, "dl", "a"));
  assert.deepEqual(lines.map((l) => l.name), ["Weight", "Set"]);
  assert.equal(lines[0].text, "264.6 lb (120 kg)");
  assert.equal(lines[1].text, "264.6 lb x 5");
});

test("a set is a new best only against earlier days; the first day ever is not", () => {
  const db = db0(); equip(db, "a", "press", "stack");
  lift(db, "a", "press", "2026-11-01", 50, 10);
  let g = pbCardGroup(pbGroups(db), "press", "a");
  assert.deepEqual(newBests(g, { kg: 60, reps: 8 }, "2026-11-01"), []);                        // same day as the only day: still the start line
  assert.deepEqual(newBests(g, { kg: 60, reps: 8 }, "2026-11-08"), ["weight"]);                // heavier, smaller set (480 < 500)
  assert.deepEqual(newBests(g, { kg: 50, reps: 12 }, "2026-11-08"), ["total"]);
  assert.deepEqual(newBests(g, { kg: 60, reps: 12 }, "2026-11-08"), ["weight", "total"]);
  assert.deepEqual(newBests(g, { kg: 50, reps: 10 }, "2026-11-08"), []);
  assert.deepEqual(newBestLines(["weight", "sessreps"]), ["New best weight", "New best reps in a session"]);
  assert.deepEqual(newBests(null, { kg: 60, reps: 8 }, "2026-11-08"), []);
});

test("a typed-in best is a floor for weight and set", () => {
  const db = db0(); equip(db, "a", "press", "stack", "lb");
  lift(db, "a", "press", "2026-11-01", 50, 10, { unit: "lb" });
  const g = pbCardGroup(pbGroups(db), "press", "a");
  const manual = { weight: 150, reps: 5 };   // lb
  assert.equal(cardBests(g, manual, "lb")[0].text.startsWith("150 lb"), true);
  assert.deepEqual(newBests(g, { kg: 60, reps: 5 }, "2026-11-08", manual, "lb"), []);                  // 60 kg is under 150 lb (68 kg)
  assert.deepEqual(newBests(g, { kg: 80, reps: 5 }, "2026-11-08", manual, "lb"), ["weight", "total"]);
});

test("bodyweight: reps in a set and in the session; the session adds today's sets", () => {
  const db = db0(); equip(db, "a", "pu", "bodyweight");
  const pu = (day, reps, h = 10) => db.tables.logged_set.push({ id: "p" + db.tables.logged_set.length, gymId: "a", exerciseId: "pu", time: day + "T" + h + ":00:00", weight: 0, reps });
  pu("2026-11-01", 10); pu("2026-11-01", 10, 11);          // 20 in a session, best set 10
  pu("2026-11-08", 12);                                      // today: 12 so far
  const g = pbCardGroup(pbGroups(db), "pu", "a");
  assert.deepEqual(cardBests(g).map((l) => l.name), ["Reps in a set", "Reps in a session"]);
  assert.deepEqual(newBests(g, { kg: 0, reps: 9 }, "2026-11-08"), ["sessreps"]);                  // 12 + 9 = 21 > 20
  assert.deepEqual(newBests(g, { kg: 0, reps: 13 }, "2026-11-08"), ["setreps", "sessreps"]);
  assert.deepEqual(newBests(g, { kg: 0, reps: 5 }, "2026-11-08"), []);
});

test("cardio: speed and watts at this gym", () => {
  const db = db0(); equip(db, "a", "xt", "cardio");
  db.tables.logged_set.push({ id: "c1", gymId: "a", exerciseId: "xt", time: "2026-11-01T10:00:00", minutes: 30, distance: 12000, watts: 140 });
  const g = pbCardGroup(pbGroups(db), "xt", "a");
  assert.deepEqual(cardBests(g).map((l) => l.name), ["Speed", "Watts"]);
  assert.deepEqual(cardBests(g, null, "km", false).map((l) => l.name), ["Speed"]);
  assert.deepEqual(newBests(g, { speed: 30, watts: 120 }, "2026-11-08"), ["speed"]);
  assert.deepEqual(newBests(g, { speed: 20, watts: undefined }, "2026-11-08"), []);
});
