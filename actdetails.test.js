import test from "node:test";
import assert from "node:assert/strict";
import { TABLES } from "./schema4.js";
import { detailSessions, windows, inRange, totals, measuresFor, measureOf, sessionValue, compareRows, chipsFor, dimsFor, breakdownRows, slotsOf, niceAxis, sumMeasure } from "./actdetails.js";

// A small invented db: two gyms, a legs and an abs part on one day, a cardio day, two walks and a golf round.
const at = (d, hm) => `2026-12-${d}T${hm}:00.000Z`;
function db() {
  const t = Object.fromEntries(TABLES.map((x) => [x, []]));
  t.gym = [{ id: "main", name: "Main", units: {} }, { id: "home", name: "Home", units: {} }, { id: "out", name: "Outdoors", units: {}, outdoors: true }];
  t.exercise = [{ id: "leg-press", name: "Leg press" }, { id: "squat-machine", name: "Squat" }, { id: "crunch", name: "Crunch" }, { id: "cross-trainer", name: "Cross Trainer" }];
  t.gym_equipment = [{ gymId: "main", id: "e1", exerciseId: "leg-press", name: "Leg press", unit: "kg" }, { gymId: "main", id: "e2", exerciseId: "crunch", name: "Crunch machine", unit: "kg", muscle: "upper-abs" },
    { gymId: "main", id: "e3", exerciseId: "cross-trainer", name: "Cross Trainer", unit: "kg" }, { gymId: "home", id: "e4", exerciseId: "squat-machine", name: "Squat", unit: "lb" }];
  t.workout = [
    { id: "w1", personId: "awp", gymId: "main", date: "2026-12-02" }, { id: "w2", personId: "awp", gymId: "main", date: "2026-12-04" },
    { id: "w3", personId: "awp", gymId: "home", date: "2026-12-09" }, { id: "w4", personId: "awp", gymId: "out", date: "2026-12-10" }, { id: "w5", personId: "awp", gymId: "out", date: "2026-12-12" },
  ];
  t.workout_type = [
    { id: "w1:legs", workoutId: "w1", exerciseTypeId: "legs", start: at("02", "10:00"), end: at("02", "10:40") },
    { id: "w1:abs", workoutId: "w1", exerciseTypeId: "abs", start: at("02", "10:45"), end: at("02", "11:00") },
    { id: "w2:cardio", workoutId: "w2", exerciseTypeId: "cardio" },
    { id: "w3:legs", workoutId: "w3", exerciseTypeId: "legs", start: at("09", "08:00"), end: at("09", "08:30") },
    { id: "w4:walking", workoutId: "w4", exerciseTypeId: "walking" },                                  // has a watch walk that day: not counted twice
    { id: "w5:golf", workoutId: "w5", exerciseTypeId: "golf", start: at("12", "09:00"), end: at("12", "12:00") },   // no watch activity: counted from the workout
  ];
  t.workout_exercise = [
    { id: "w2:ct", workoutTypeId: "w2:cardio", exerciseId: "cross-trainer" },
    { id: "w5:golf:golf", workoutTypeId: "w5:golf", exerciseId: "golf", distance: 9000 },
  ];
  const set = (o) => ({ personId: "awp", gymId: "main", ...o });
  t.logged_set = [
    set({ id: "s1", workoutExerciseId: "w2:ct", exerciseId: "cross-trainer", minutes: 20, distance: 5000 }),
    set({ id: "s2", workoutExerciseId: "w2:ct", exerciseId: "cross-trainer", minutes: 10, distance: 2500 }),
  ];
  // strength sets belong to the part through a workout_exercise row
  t.workout_exercise.push({ id: "w1:lp", workoutTypeId: "w1:legs", exerciseId: "leg-press" }, { id: "w1:cr", workoutTypeId: "w1:abs", exerciseId: "crunch" }, { id: "w3:sq", workoutTypeId: "w3:legs", exerciseId: "squat-machine" });
  t.logged_set.push(
    set({ id: "a1", workoutExerciseId: "w1:lp", exerciseId: "leg-press", weight: 100, reps: 10, unit: "kg" }),
    set({ id: "a2", workoutExerciseId: "w1:lp", exerciseId: "leg-press", weight: 110, reps: 8, unit: "kg" }),
    set({ id: "a3", workoutExerciseId: "w1:cr", exerciseId: "crunch", weight: 30, reps: 15, unit: "kg" }),
    set({ id: "a4", workoutExerciseId: "w1:lp", exerciseId: "leg-press", manual: true, weight: 999, reps: 1 }),                    // a typed-in best: left out
    set({ id: "a5", gymId: "home", workoutExerciseId: "w3:sq", exerciseId: "squat-machine", weight: 100, reps: 10, unit: "lb" }),
  );
  t.garmin_activity = [
    { id: "g1", personId: "awp", garminId: "1", activityType: "strength_training", start: at("02", "10:00"), end: at("02", "11:00"), durationS: 3600, workoutId: "w1", steps: 1500 },   // covers legs (40) and abs (15)
    { id: "g2", personId: "awp", garminId: "2", activityType: "elliptical", start: at("04", "10:00"), durationS: 1800, workoutId: "w2", workoutTypeId: "w2:cardio", workoutExerciseId: "w2:ct", steps: 3200 },
    { id: "g3", personId: "awp", garminId: "3", activityType: "walking", start: at("10", "07:00"), durationS: 3600, distanceM: 5000, steps: 6500, climbM: 40, location: "Canal path", workoutId: "w4" },
    { id: "g4", personId: "awp", garminId: "4", activityType: "walking", start: at("10", "17:00"), durationS: 1800, distanceM: 2500, steps: 3300, workoutId: "w4" },
    { id: "g5", personId: "awp", garminId: "5", activityType: "golf", start: at("14", "09:00"), durationS: 14400, distanceM: 10000, steps: 14000, climbM: 90, location: "Wythall", workoutId: "w5" },
    { id: "g6", personId: "awp", garminId: "6", activityType: "strength_training", start: at("20", "09:00"), durationS: 1800, steps: 900 },   // linked to nothing: ignored
  ];
  return { version: 4, tables: t };
}
const S = detailSessions(db());
const by = (id) => S.find((s) => s.id === id);

test("one session per workout part and per watch walk or round; a walking workout with a watch walk is not counted twice", () => {
  assert.deepEqual(S.map((s) => [s.date, s.type]), [["2026-12-02", "legs"], ["2026-12-02", "abs"], ["2026-12-04", "cardio"], ["2026-12-09", "legs"], ["2026-12-10", "walking"], ["2026-12-10", "walking"], ["2026-12-12", "golf"], ["2026-12-14", "golf"]]);
});

test("strength sessions: time from the part, sets, total reps, weight x reps in kg (lb sets converted), muscles; typed-in bests are left out", () => {
  const legs = by("w1:legs");
  assert.equal(legs.min, 40);
  assert.deepEqual(legs.ex, [{ n: "Leg press", m: "Quads", sets: 2, reps: 18, wkg: 100 * 10 + 110 * 8 }]);
  assert.deepEqual(by("w1:abs").ex, [{ n: "Crunch machine", m: "Upper abs", sets: 1, reps: 15, wkg: 450 }]);
  assert.ok(Math.abs(by("w3:legs").ex[0].wkg - 100 * 0.45359237 * 10) < 1e-6);
  assert.equal(by("w3:legs").gym, "home");
});

test("cardio: time and distance add up the machine entries", () => {
  const c = by("w2:cardio");
  assert.deepEqual([c.min, c.km, c.ex], [30, 7.5, [{ n: "Cross Trainer", min: 30, km: 7.5 }]]);
});

test("watch steps: straight onto a linked part, shared out by length over the strength parts of one workout, and an unlinked activity changes nothing", () => {
  assert.equal(by("w2:cardio").steps, 3200);
  assert.deepEqual([by("w1:legs").steps, by("w1:abs").steps], [Math.round(1500 * 40 / 55), Math.round(1500 * 15 / 55)]);
  assert.equal(S.reduce((n, s) => n + s.steps, 0), 1091 + 409 + 3200 + 6500 + 3300 + 14000);
});

test("walks and golf: each watch activity is a session with its place, climb and steps; a golf workout with no watch activity uses the workout's time and distance", () => {
  const w = S.filter((s) => s.type === "walking");
  assert.deepEqual(w.map((s) => [s.min, s.km, s.steps, s.climb, s.loc]), [[60, 5, 6500, 40, "Canal path"], [30, 2.5, 3300, 0, ""]]);
  assert.deepEqual([by("g5").loc, by("g5").climb, by("g5").gym], ["Wythall", 90, "out"]);
  assert.deepEqual([by("w5:golf").min, by("w5:golf").km, by("w5:golf").steps], [180, 9, 0]);
});

test("the two windows: the period up to today and the same days of the one before; a finished period is compared whole", () => {
  assert.deepEqual(windows("month", "2026-12", "2026-12-18"), { cur: ["2026-12-01", "2026-12-18"], prev: ["2026-11-01", "2026-11-18"], live: true, prevKey: "2026-11" });
  assert.deepEqual(windows("month", "2026-11", "2026-12-18"), { cur: ["2026-11-01", "2026-11-30"], prev: ["2026-10-01", "2026-10-31"], live: false, prevKey: "2026-10" });
  assert.deepEqual(windows("month", "2026-03", "2026-03-31").prev, ["2026-02-01", "2026-02-28"]);   // a shorter month before: capped
  assert.deepEqual(windows("week", "2026-12-14", "2026-12-16"), { cur: ["2026-12-14", "2026-12-16"], prev: ["2026-12-07", "2026-12-09"], live: true, prevKey: "2026-12-07" });
  assert.deepEqual(windows("year", "2026", "2026-12-18").prev, ["2025-01-01", "2025-12-18"]);
  assert.deepEqual(inRange(S, ["2026-12-09", "2026-12-10"]).length, 3);
});

test("tiles: steps and climb only when some session has them; the figures add up", () => {
  assert.deepEqual(measuresFor(S), ["count", "time", "km", "steps", "climb"]);
  assert.deepEqual(measuresFor(S.map((s) => ({ ...s, steps: 0, climb: 0 }))), ["count", "time", "km"]);
  const tot = totals(S);
  assert.deepEqual([tot.n, tot.min, tot.km, tot.climb], [8, 40 + 15 + 30 + 30 + 60 + 30 + 180 + 240, 7.5 + 5 + 2.5 + 9 + 10, 130]);
  assert.deepEqual([measureOf("count", tot), sessionValue("km", by("g3")), sessionValue("count", by("g3"))], [8, 5, 1]);
});

test("Compare: rows with nothing in either period are dropped, and match what Sessions lists for the same figure", () => {
  const cur = inRange(S, ["2026-12-01", "2026-12-31"]), prv = [];
  const gym = (id) => ({ main: "Main", home: "Home", out: "Outdoors" })[id];
  const rows = compareRows(cur, prv, "type", "km", gym);
  assert.deepEqual(rows.map((r) => [r.id, r.cur]), [["cardio", 7.5], ["golf", 19], ["walking", 7.5]]);
  const listed = new Set(cur.filter((s) => sessionValue("km", s) > 0).map((s) => s.type));
  assert.deepEqual([...listed].sort(), rows.map((r) => r.id).sort());
  assert.deepEqual(compareRows(cur, prv, "gym", "count", gym).map((r) => [r.id, r.cur]), [["home", 1], ["main", 3], ["out", 4]]);
});

test("breakdowns: by exercise, muscle, gym, place and over time, with the chips and tabs each kind of row has", () => {
  const cur = inRange(S, ["2026-12-01", "2026-12-31"]), gymName = (id) => ({ main: "Main", home: "Home", out: "Outdoors" })[id], typeName = (t) => t[0].toUpperCase() + t.slice(1);
  const o = { by: "type", id: "legs", period: "month", key: "2026-12", gymName, typeName };
  assert.deepEqual(breakdownRows(cur, { ...o, dim: "exercise", m: "sets" }), [["Leg press", 2], ["Squat", 1]]);
  assert.deepEqual(breakdownRows(cur, { ...o, dim: "muscle", m: "reps" }), [["Quads", 28]]);
  assert.deepEqual(breakdownRows(cur, { ...o, dim: "gym", m: "sets" }), [["Main", 2], ["Home", 1]]);
  assert.deepEqual(breakdownRows(cur, { ...o, id: "walking", dim: "loc", m: "km" }), [["Canal path", 5], ["Other", 2.5]]);
  assert.deepEqual(breakdownRows(cur, { ...o, by: "gym", id: "out", dim: "type", m: "time" }).map((r) => r[0]), ["Golf", "Walking"]);
  const t = breakdownRows(cur, { ...o, id: "walking", dim: "time", m: "km" });
  assert.deepEqual(t.map((r) => r[0]), ["1 Dec", "7 Dec", "14 Dec", "21 Dec", "28 Dec"]);
  assert.deepEqual(t.map((r) => r[1]), [0, 7.5, 0, 0, 0]);
  assert.deepEqual([chipsFor("type", "abs"), chipsFor("type", "cardio"), chipsFor("type", "golf"), chipsFor("gym", "main")], [["sets", "reps", "weight"], ["time", "km"], ["time", "km", "steps", "climb"], ["count", "time", "steps"]]);
  assert.deepEqual(dimsFor("type", "abs").map((d) => d[1]), ["By exercise", "By area", "By gym", "Over time"]);
  assert.deepEqual(dimsFor("type", "golf").map((d) => d[1]), ["By place", "Over time"]);
  assert.equal(sumMeasure(cur.filter((s) => s.type === "legs"), "weight") > 0, true);
});

test("over time slots: a week by day, a month by week, a quarter and a year by month", () => {
  assert.deepEqual([slotsOf("week", "2026-12-14").length, slotsOf("month", "2026-12").length, slotsOf("quarter", "2026-Q4").map((s) => s.label), slotsOf("year", "2026").length], [7, 5, ["Oct", "Nov", "Dec"], 12]);
  assert.deepEqual(slotsOf("year", "2026")[1], { label: "Feb", from: "2026-02-01", to: "2026-02-28" });
});

test("a chart axis picks a round top and step", () => {
  assert.deepEqual(niceAxis(69612), { step: 20000, top: 80000 });
  assert.deepEqual(niceAxis(14), { step: 5, top: 15 });
  assert.deepEqual(niceAxis(0), { step: 0.25, top: 1 });
});
