import test from "node:test";
import assert from "node:assert/strict";
import { overview, kmText, miText, distText, activityList, ACTIVITY_KINDS, OVERVIEW_PERIODS, PERIOD_WORDS } from "./overview.js";
import { REPORT_PERIODS } from "./reports.js";

// Today is Wed 2026-12-02: the week is Mon 30 Nov to Sun 6 Dec and the month is December.
const TODAY = "2026-12-02";
const empty = () => ({ tables: { workout: [], workout_type: [], workout_exercise: [], logged_set: [], gym_equipment: [], exercise: [], garmin_activity: [] } });
const visit = (db, date, type) => {
  const wid = "p:g1:" + date;
  if (!db.tables.workout.some((w) => w.id === wid)) db.tables.workout.push({ id: wid, personId: "p", gymId: "g1", date });
  db.tables.workout_type.push({ id: wid + ":" + type, workoutId: wid, exerciseTypeId: type });
};
const set = (db, ex, time, weight, reps, extra = {}) => db.tables.logged_set.push({ id: "s" + db.tables.logged_set.length, personId: "p", gymId: "g1", exerciseId: ex, time, weight, reps, unit: "kg", ...extra });

test("an empty db gives zeros", () => {
  assert.deepEqual(overview(empty(), "month", TODAY), { strength: 0, activities: 0, walkKm: 0, bests: 0 });
});

test("strength counts legs, arms and abs this week; activities count everything this week", () => {
  const db = empty();
  visit(db, "2026-11-30", "legs"); visit(db, "2026-12-01", "arms"); visit(db, "2026-12-01", "cardio");
  visit(db, "2026-11-29", "legs");   // last week
  const o = overview(db, "week", TODAY);
  assert.equal(o.strength, 2);
  assert.equal(o.activities, 3);
  assert.equal(overview(db, "month", TODAY).activities, 2);   // 30 Nov and 29 Nov are in November
  assert.equal(overview(db, "year", TODAY).activities, 4);
});

test("walking adds up this month's walks only", () => {
  const db = empty();
  db.tables.garmin_activity = [
    { activityType: "walking", start: "2026-12-01T10:00:00Z", distanceM: 4200 },
    { activityType: "walking", start: "2026-12-02T08:00:00Z", distanceM: 1800 },
    { activityType: "walking", start: "2026-11-30T08:00:00Z", distanceM: 9000 },   // November
    { activityType: "golf", start: "2026-12-01T08:00:00Z", distanceM: 7000 },     // not a walk
    { activityType: "walking", start: "2026-12-01T08:00:00Z" },                   // no distance
  ];
  assert.equal(overview(db, "month", TODAY).walkKm, 6);
});

test("a personal best is a day that beats everything before it; the first day never counts", () => {
  const db = empty();
  set(db, "press", "2026-11-20T10:00:00Z", 50, 8);    // first ever: not a best
  set(db, "press", "2026-12-01T10:00:00Z", 55, 5);    // heavier: a best this month
  set(db, "press", "2026-12-01T10:05:00Z", 55, 4);    // not better
  set(db, "curl", "2026-12-01T10:00:00Z", 20, 10);    // first ever: no
  set(db, "row", "2026-11-10T10:00:00Z", 40, 8);
  set(db, "row", "2026-11-12T10:00:00Z", 45, 8);      // a best, but in November
  assert.equal(overview(db, "month", TODAY).bests, 1);
});

test("two records per exercise: the heaviest weight and the heaviest set; kg and lb are compared in kg", () => {
  const db = empty();
  set(db, "a", "2026-11-20T10:00:00Z", 40, 8);
  set(db, "a", "2026-12-01T10:00:00Z", 40, 9);       // same weight, more reps: a bigger set only (1 record)
  set(db, "b", "2026-11-20T10:00:00Z", 100, 8, { unit: "lb" });
  set(db, "b", "2026-12-01T10:00:00Z", 50, 8, { unit: "kg" });   // 50 kg beats 100 lb (45.4 kg): heavier and a bigger set (2 records)
  assert.equal(overview(db, "month", TODAY).bests, 3);
});

test("single limb sets, typed-in bests and sets with no weight are left out", () => {
  const db = empty();
  set(db, "a", "2026-11-20T10:00:00Z", 40, 8);
  set(db, "a", "2026-12-01T10:00:00Z", 60, 10, { repsLeft: 5, repsRight: 5 });
  set(db, "a", "2026-12-01T10:01:00Z", 70, 5, { manual: true });
  db.tables.logged_set.push({ id: "c", exerciseId: "a", time: "2026-12-01T10:02:00Z", minutes: 20 });
  assert.equal(overview(db, "month", TODAY).bests, 0);
});

test("distances read as text, kilometres first", () => {
  assert.equal(kmText(45.7234), "45.7 km");
  assert.equal(miText(45.7234), "28.4 mi");
  assert.equal(kmText(0), "0 km");
  assert.equal(distText(45.7234), "45.7 km");
  assert.equal(distText(45.7234, "metric"), "45.7 km");
  assert.equal(distText(45.7234, "imperial"), "28.4 mi");
});

test("the activity list is newest first, with the kind, length, distance and heart rate in words", () => {
  const db = empty();
  db.tables.garmin_activity = [
    { id: "a", activityType: "walking", start: "2026-11-28T09:00:00Z", durationS: 3900, distanceM: 4200, avgHr: 112.4 },
    { id: "b", activityType: "golf", start: "2026-11-29T09:00:00Z", durationS: 15000, distanceM: 9000 },
    { id: "c", activityType: "strength_training", start: "2026-11-27T18:00:00Z", durationS: 2700 },
    { id: "d", activityType: "kayaking", start: "2026-11-26T18:00:00Z" },
    { id: "e", activityType: "elliptical", start: null },
  ];
  const all = activityList(db);
  assert.deepEqual(all.rows.map((r) => r.id), ["b", "a", "c", "d"]);
  assert.equal(all.rows[1].title, "Walk");
  assert.equal(all.rows[1].detail, "Sat 28 Nov 09:00 \u00b7 1h 05m \u00b7 4.2 km \u00b7 avg 112 bpm");
  assert.equal(all.rows[2].detail, "Fri 27 Nov 18:00 \u00b7 45m");
  assert.deepEqual(all.rows.map((r) => r.kind), ["golf", "walking", "strength", "other"]);
  assert.deepEqual(all.counts, { all: 4, golf: 1, walking: 1, cardio: 0, strength: 1 });
  assert.equal(activityList(db, "all", 60, "imperial").rows[1].detail, "Sat 28 Nov 09:00 \u00b7 1h 05m \u00b7 2.6 mi \u00b7 avg 112 bpm");
  assert.deepEqual(ACTIVITY_KINDS.map((k) => k[0]), ["all", "golf", "walking", "cardio", "strength"]);
});

test("the activity list can be narrowed to one kind and cut short", () => {
  const db = empty();
  db.tables.garmin_activity = ["1", "2", "3"].map((n) => ({ id: n, activityType: "walking", start: "2026-11-2" + n + "T09:00:00Z" }));
  db.tables.garmin_activity.push({ id: "g", activityType: "golf", start: "2026-11-24T09:00:00Z" });
  assert.deepEqual(activityList(db, "walking").rows.map((r) => r.id), ["3", "2", "1"]);
  const cut = activityList(db, "all", 2);
  assert.equal(cut.rows.length, 2);
  assert.equal(cut.more, 2);
  assert.deepEqual(activityList(empty()), { rows: [], counts: { all: 0, golf: 0, walking: 0, cardio: 0, strength: 0 }, more: 0 });
});

test("the same figures can be asked for a week, a month or a year", () => {
  const db = empty();
  db.tables.garmin_activity = [
    { activityType: "walking", start: "2026-12-01T10:00:00Z", distanceM: 2000 },
    { activityType: "walking", start: "2026-11-20T10:00:00Z", distanceM: 3000 },
    { activityType: "walking", start: "2026-03-20T10:00:00Z", distanceM: 5000 },
  ];
  assert.equal(overview(db, "week", TODAY).walkKm, 2);
  assert.equal(overview(db, "month", TODAY).walkKm, 2);
  assert.equal(overview(db, "quarter", TODAY).walkKm, 5);
  assert.equal(overview(db, "year", TODAY).walkKm, 10);
  assert.deepEqual(OVERVIEW_PERIODS.map((p) => p[0]), REPORT_PERIODS);   // the same five everywhere
  assert.deepEqual(OVERVIEW_PERIODS.map((p) => p[1]), ["Week", "Month", "Quarter", "Year", "All"]);
  assert.deepEqual(Object.keys(PERIOD_WORDS), REPORT_PERIODS);
  assert.equal(PERIOD_WORDS.quarter, "this quarter");
});

test("All adds every year together, from the first day to today", () => {
  const db = empty();
  visit(db, "2024-03-04", "legs"); visit(db, "2025-06-02", "arms"); visit(db, "2026-12-01", "cardio");
  db.tables.garmin_activity.push({ id: "w1", activityType: "walking", start: "2025-01-05T10:00:00Z", distanceM: 3000 });
  const o = overview(db, "all", TODAY);
  assert.equal(o.strength, 2);
  assert.equal(o.activities, 4);   // the watch walk counts as an activity (one for each watch activity), with or without a workout row
  assert.equal(o.walkKm, 3);
  assert.deepEqual(overview(empty(), "all", TODAY), { strength: 0, activities: 0, walkKm: 0, bests: 0 });
  assert.equal(PERIOD_WORDS.all, "all time");
});
