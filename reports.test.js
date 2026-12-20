import test from "node:test";
import assert from "node:assert/strict";
import { buildReport, REPORT_PERIODS, PERIOD_LABEL, periodKey, periodLabel, weightText, hms, merge, periodRange, shiftKey, viewReport, zoneRows, firstDay, muscleList } from "./reports.js";

// A small saved db: two gyms, one person. Dates are workout dates; sets belong to a workout exercise.
const empty = () => ({ tables: { workout: [], workout_type: [], workout_exercise: [], logged_set: [], gym_equipment: [], exercise: [], garmin_activity: [] } });

function make({ visits = [], sets = [], equipment = [], garmin = [] } = {}) {
  const db = empty();
  db.tables.gym_equipment = equipment;
  db.tables.exercise = equipment.map((e) => ({ id: e.exerciseId, name: e.name }));
  for (const v of visits) {
    const wid = "p:" + v.gym + ":" + v.date;
    if (!db.tables.workout.some((w) => w.id === wid)) db.tables.workout.push({ id: wid, personId: "p", gymId: v.gym, date: v.date });
    const wtid = wid + ":" + v.type;
    db.tables.workout_type.push({ id: wtid, workoutId: wid, exerciseTypeId: v.type });
    for (const ex of v.exercises ?? []) db.tables.workout_exercise.push({ id: wtid + ":" + ex, workoutTypeId: wtid, exerciseId: ex });
  }
  sets.forEach((s, i) => db.tables.logged_set.push({ id: "s" + i, personId: "p", gymId: s.gym ?? "g1", time: "2026-11-20T10:00:00.000Z", ...s, workoutExerciseId: s.we }));
  db.tables.garmin_activity = garmin;
  return db;
}
const eq = (gymId, exerciseId, name, unit, extra = {}) => ({ gymId, id: exerciseId, exerciseId, name, unit, exerciseTypeId: "legs", ...extra });

test("total weight is weight x reps; kg and lb add up in kg", () => {
  const db = make({
    visits: [{ gym: "g1", date: "2026-11-20", type: "legs", exercises: ["leg-press", "perfect-squat"] }],
    equipment: [eq("g1", "leg-press", "Leg Press Machine", "lb"), eq("g1", "perfect-squat", "Perfect Squat", "kg")],
    sets: [
      { we: "p:g1:2026-11-20:legs:leg-press", exerciseId: "leg-press", weight: 100, reps: 10, unit: "lb" },
      { we: "p:g1:2026-11-20:legs:perfect-squat", exerciseId: "perfect-squat", weight: 70, reps: 5, unit: "kg" },
    ],
  });
  const [r] = buildReport(db, "day");
  assert.ok(Math.abs(r.weightKg - (100 * 0.45359237 * 10 + 350)) < 1e-9);
  assert.equal(r.sets, 2);
});

test("a single limb set counts weight x total reps (left + right)", () => {
  const db = make({
    visits: [{ gym: "g1", date: "2026-11-25", type: "legs", exercises: ["leg-press"] }],
    equipment: [eq("g1", "leg-press", "Leg Press Machine", "lb")],
    sets: [{ we: "p:g1:2026-11-25:legs:leg-press", exerciseId: "leg-press", weight: 85, reps: 22, repsLeft: 12, repsRight: 10, unit: "lb" }],
  });
  assert.ok(Math.abs(buildReport(db, "day")[0].weightKg - 85 * 0.45359237 * 22) < 1e-9);
});

test("cardio sets, typed-in bests and body weight with nothing added add no weight", () => {
  const db = make({
    visits: [
      { gym: "g1", date: "2026-11-20", type: "cardio", exercises: ["cross-trainer"] },
      { gym: "g1", date: "2026-11-20", type: "arms", exercises: ["pull-up"] },
    ],
    equipment: [eq("g1", "pull-up", "Pull-ups", "kg", { exerciseTypeId: "arms" })],
    sets: [
      { we: "p:g1:2026-11-20:cardio:cross-trainer", exerciseId: "cross-trainer", minutes: 20 },
      { we: "p:g1:2026-11-20:arms:pull-up", exerciseId: "pull-up", weight: 0, reps: 8, unit: "kg" },
      { exerciseId: "pull-up", weight: 50, reps: 5, manual: true, time: null },
    ],
  });
  const rows = buildReport(db, "day");
  assert.equal(rows.length, 1);   // the typed-in best makes no period of its own
  const [r] = rows;
  assert.equal(r.weightKg, 0);
  assert.equal(r.sets, 1);
  assert.deepEqual(r.bySession, []);
  assert.deepEqual(r.byMuscle, []);
});

test("activities are counted once per type per day, whatever the gym or the number of exercises", () => {
  const db = make({
    visits: [
      { gym: "g1", date: "2026-11-20", type: "legs", exercises: ["a", "b"] },
      { gym: "g2", date: "2026-11-20", type: "legs", exercises: ["a"] },
      { gym: "g1", date: "2026-11-20", type: "abs", exercises: ["c"] },
      { gym: "g1", date: "2026-11-21", type: "legs", exercises: ["a"] },
      { gym: "out", date: "2026-11-21", type: "golf" },
      { gym: "out", date: "2026-11-21", type: "walking" },
    ],
  });
  const days = buildReport(db, "day");
  assert.deepEqual(days.map((d) => d.key), ["2026-11-21", "2026-11-20"]);
  assert.deepEqual(days[1].activities, [["legs", "Legs", 1], ["abs", "Abs", 1]]);
  assert.deepEqual(days[0].activities, [["legs", "Legs", 1], ["golf", "Golf", 1], ["walking", "Walking", 1]]);
  assert.deepEqual(buildReport(db, "month")[0].activities, [["legs", "Legs", 2], ["abs", "Abs", 1], ["golf", "Golf", 1], ["walking", "Walking", 1]]);
});

test("weight is split by session and by muscle (a gym's own muscle choice wins), biggest first", () => {
  const db = make({
    visits: [
      { gym: "g1", date: "2026-11-20", type: "legs", exercises: ["leg-press", "hamstring-curl"] },
      { gym: "g1", date: "2026-11-20", type: "abs", exercises: ["crunch"] },
    ],
    equipment: [
      eq("g1", "leg-press", "Leg Press Machine", "kg"),
      eq("g1", "hamstring-curl", "Hamstring Curl Machine", "kg"),
      eq("g1", "crunch", "Crunch", "kg", { exerciseTypeId: "abs", muscle: "obliques" }),
    ],
    sets: [
      { we: "p:g1:2026-11-20:legs:leg-press", exerciseId: "leg-press", weight: 100, reps: 10, unit: "kg" },
      { we: "p:g1:2026-11-20:legs:hamstring-curl", exerciseId: "hamstring-curl", weight: 40, reps: 10, unit: "kg" },
      { we: "p:g1:2026-11-20:abs:crunch", exerciseId: "crunch", weight: 5, reps: 10, unit: "kg" },
    ],
  });
  const [r] = buildReport(db, "day");
  assert.deepEqual(r.bySession, [["legs", "Legs", 1400], ["abs", "Abs", 50]]);
  assert.deepEqual(r.byMuscle, [["Quads", 1000], ["Hamstrings", 400], ["Obliques", 50]]);
  assert.equal(r.weightKg, 1450);
});

test("weeks run Monday to Sunday", () => {
  assert.equal(periodKey("2026-11-23", "week"), "2026-11-23");   // a Monday
  assert.equal(periodKey("2026-11-29", "week"), "2026-11-23");   // the Sunday
  assert.equal(periodKey("2026-11-30", "week"), "2026-11-30");   // next Monday
  assert.equal(periodKey("2026-11-28", "week"), "2026-11-23");
  assert.equal(periodKey("2027-01-01", "week"), "2026-12-28");   // across a year
});

test("period keys and labels", () => {
  assert.equal(periodKey("2026-11-28", "month"), "2026-11");
  assert.equal(periodKey("2026-11-28", "quarter"), "2026-Q4");
  assert.equal(periodKey("2026-03-31", "quarter"), "2026-Q1");
  assert.equal(periodKey("2026-04-01", "quarter"), "2026-Q2");
  assert.equal(periodKey("2026-11-28", "year"), "2026");
  assert.equal(periodLabel("2026-11-28", "day"), "Sat 28 Nov");
  assert.equal(periodLabel("2026-11-23", "week"), "23-29 Nov");
  assert.equal(periodLabel("2026-11-30", "week"), "30 Nov - 6 Dec");
  assert.equal(periodLabel("2026-11", "month"), "Nov 2026");
  assert.equal(periodLabel("2026-Q4", "quarter"), "Q4 2026");
  assert.equal(periodLabel("2026", "year"), "2026");
});

test("a week and a month add up the days inside them", () => {
  const db = make({
    visits: [
      { gym: "g1", date: "2026-11-29", type: "legs", exercises: ["lp"] },
      { gym: "g1", date: "2026-11-30", type: "legs", exercises: ["lp"] },
    ],
    equipment: [eq("g1", "lp", "Leg Press Machine", "kg")],
    sets: [
      { we: "p:g1:2026-11-29:legs:lp", exerciseId: "lp", weight: 10, reps: 10, unit: "kg" },
      { we: "p:g1:2026-11-30:legs:lp", exerciseId: "lp", weight: 20, reps: 10, unit: "kg" },
    ],
  });
  assert.deepEqual(buildReport(db, "week").map((r) => [r.key, r.weightKg]), [["2026-11-30", 200], ["2026-11-23", 100]]);
  assert.deepEqual(buildReport(db, "month").map((r) => [r.key, r.weightKg]), [["2026-11", 300]]);
});

const act = (id, type, start, durationS, zones) => ({
  id, personId: "p", garminId: id, activityType: type, start, durationS,
  ...Object.fromEntries((zones ?? []).map((v, i) => ["zone" + (i + 1) + "S", v])),
});

test("heart rate zones add up by period and by activity; below zone 1 is duration minus the zone seconds", () => {
  const db = make({
    garmin: [
      act("1", "strength_training", "2026-11-20T10:00:00Z", 3000, [60, 600, 1200, 900, 120]),   // 2880 in zones, 120 below
      act("2", "strength_training", "2026-11-20T18:00:00Z", 1000, [100, 100, 100, 100, 100]),    // 500 in zones, 500 below
      act("3", "golf", "2026-11-21T09:00:00Z", 7200, [3000, 2000, 1000, 100, 0]),                // 6100 in zones, 1100 below
    ],
  });
  const [d21, d20] = buildReport(db, "day");
  assert.equal(d20.zones.durationS, 4000);
  assert.deepEqual(d20.zones.secs, [160, 700, 1300, 1000, 220]);
  assert.equal(d20.zones.below, 620);
  assert.deepEqual(d20.zones.byType.map((x) => [x.name, x.durationS, x.below]), [["Strength", 4000, 620]]);
  assert.equal(d21.zones.below, 1100);
  const [month] = buildReport(db, "month");
  assert.equal(month.zones.durationS, 11200);
  assert.deepEqual(month.zones.secs, [3160, 2700, 2300, 1100, 220]);
  assert.equal(month.zones.below, 1720);
  assert.deepEqual(month.zones.byType.map((x) => x.name), ["Golf", "Strength"]);   // longest first
});

test("an activity with no zone figures counts its time but not a below zone 1 figure", () => {
  const db = make({ garmin: [act("1", "elliptical", "2026-11-03T08:00:00Z", 1800, [])] });
  const [r] = buildReport(db, "day");
  assert.equal(r.zones.durationS, 1800);
  assert.equal(r.zones.below, 0);
  assert.deepEqual(r.zones.secs, [0, 0, 0, 0, 0]);
});

test("a watch activity belongs to the UK day it started, not the UTC one", () => {
  const db = make({ garmin: [act("1", "golf", "2026-06-20T23:30:00Z", 3600, [1, 1, 1, 1, 1])] });   // 00:30 on the 21st in summer time
  assert.equal(buildReport(db, "day")[0].key, "2026-06-21");
});

test("periods with nothing in them are left out, and an empty db gives no rows", () => {
  assert.deepEqual(buildReport(make(), "week"), []);
  const [r] = buildReport(make({ visits: [{ gym: "g1", date: "2026-11-20", type: "legs", exercises: ["a"] }] }), "day");
  assert.equal(r.zones, null);
  assert.equal(r.weightKg, 0);
});

test("Home, every report and the Personal bests screens offer the same five periods, a day only by zooming", () => {
  assert.deepEqual(REPORT_PERIODS, ["week", "month", "quarter", "year", "all"]);
  assert.ok(REPORT_PERIODS.every((p) => PERIOD_LABEL[p]));
});

test("All is the whole history: key all, years inside it, no earlier or later", () => {
  assert.equal(periodKey("2026-11-02", "all"), "all");
  assert.equal(periodLabel("all", "all"), "All time");
  assert.equal(shiftKey("all", "all", 1), "all");
  const db = make({ visits: [{ gym: "g1", date: "2025-03-10", type: "legs", exercises: ["lp"] }, { gym: "g1", date: "2026-11-02", type: "legs", exercises: ["lp"] }], equipment: [eq("g1", "lp", "Leg Press Machine", "kg")] });
  const v = viewReport(db, "all", "all");
  assert.equal(v.label, "All time");
  assert.equal(v.range[0], "2025-03-10");
  assert.deepEqual(v.children.map((c) => c.key), ["2025", "2026"]);
  assert.deepEqual(v.children.map((c) => c.short), ["2025", "2026"]);
  assert.deepEqual(v.data.activities, [["legs", "Legs", 2]]);
  assert.equal(viewReport(make({ visits: [], equipment: [] }), "all", "all").children.length, 1);   // an empty history is just this year
});

test("text: pounds first with kilos in brackets, and hours, minutes and seconds", () => {
  assert.equal(weightText(1000), "2,205 lb (1,000 kg)");
  assert.equal(weightText(0), "0 lb (0 kg)");
  assert.equal(weightText(1000, "metric"), "1,000 kg (2,205 lb)");
  assert.equal(weightText(1000, "imperial"), "2,205 lb (1,000 kg)");
  assert.equal(hms(3930), "1:05:30");
  assert.equal(hms(330), "0:05:30");
  assert.equal(hms(0), "0:00:00");
  assert.equal(hms(36000 + 59.6), "10:01:00");
});

test("a set counts under the session it was logged in, even when the exercise belongs to another (pull-ups on a legs day)", () => {
  const db = make({
    visits: [{ gym: "g1", date: "2026-11-20", type: "legs", exercises: ["pull-up"] }],
    equipment: [eq("g1", "pull-up", "Pull-ups", "kg", { exerciseTypeId: "arms" })],
    sets: [{ we: "p:g1:2026-11-20:legs:pull-up", exerciseId: "pull-up", weight: 10, reps: 5, unit: "kg" }],
  });
  assert.deepEqual(buildReport(db, "day")[0].bySession, [["legs", "Legs", 50]]);
});

test("periodRange gives the first and last day of every kind of period", () => {
  assert.deepEqual(periodRange("2026-11-28", "day"), ["2026-11-28", "2026-11-28"]);
  assert.deepEqual(periodRange("2026-11-23", "week"), ["2026-11-23", "2026-11-29"]);
  assert.deepEqual(periodRange("2026-11", "month"), ["2026-11-01", "2026-11-30"]);
  assert.deepEqual(periodRange("2028-02", "month"), ["2028-02-01", "2028-02-29"]);   // a leap year
  assert.deepEqual(periodRange("2026-Q4", "quarter"), ["2026-10-01", "2026-12-31"]);
  assert.deepEqual(periodRange("2026-Q1", "quarter"), ["2026-01-01", "2026-03-31"]);
  assert.deepEqual(periodRange("2026", "year"), ["2026-01-01", "2026-12-31"]);
});

test("shiftKey steps to the next or earlier period, across month and year ends", () => {
  assert.equal(shiftKey("2026-11-30", "day", 1), "2026-12-01");
  assert.equal(shiftKey("2026-01-01", "day", -1), "2025-12-31");
  assert.equal(shiftKey("2026-11-23", "week", 1), "2026-11-30");
  assert.equal(shiftKey("2026-12-28", "week", 1), "2027-01-04");
  assert.equal(shiftKey("2026-11-23", "week", -1), "2026-11-16");
  assert.equal(shiftKey("2026-12", "month", 1), "2027-01");
  assert.equal(shiftKey("2026-01", "month", -1), "2025-12");
  assert.equal(shiftKey("2026-Q4", "quarter", 1), "2027-Q1");
  assert.equal(shiftKey("2026-Q1", "quarter", -1), "2025-Q4");
  assert.equal(shiftKey("2026", "year", -1), "2025");
});

const MONTH_DB = () => make({
  visits: [
    { gym: "g1", date: "2026-11-02", type: "legs", exercises: ["lp"] },
    { gym: "g1", date: "2026-11-23", type: "legs", exercises: ["lp"] },
    { gym: "g1", date: "2026-11-24", type: "arms", exercises: ["bc"] },
    { gym: "g1", date: "2026-11-30", type: "legs", exercises: ["lp"] },
    { gym: "g1", date: "2026-10-30", type: "abs", exercises: ["cr"] },
  ],
  equipment: [eq("g1", "lp", "Leg Press Machine", "kg"), eq("g1", "bc", "Bicep Curl", "kg", { exerciseTypeId: "arms" })],
  sets: [
    { we: "p:g1:2026-11-02:legs:lp", exerciseId: "lp", weight: 10, reps: 10, unit: "kg" },
    { we: "p:g1:2026-11-23:legs:lp", exerciseId: "lp", weight: 20, reps: 10, unit: "kg" },
    { we: "p:g1:2026-11-24:arms:bc", exerciseId: "bc", weight: 5, reps: 10, unit: "kg" },
    { we: "p:g1:2026-11-30:legs:lp", exerciseId: "lp", weight: 40, reps: 10, unit: "kg" },
  ],
});

test("viewReport: a month by week; a week that sticks out of the month only counts the days inside it", () => {
  const v = viewReport(MONTH_DB(), "month", "2026-11");
  assert.equal(v.label, "Nov 2026");
  assert.deepEqual(v.range, ["2026-11-01", "2026-11-30"]);
  assert.deepEqual(v.children.map((c) => c.key), ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"]);
  assert.deepEqual(v.children.map((c) => c.short), ["1 Nov", "2 Nov", "9 Nov", "16 Nov", "23 Nov", "30 Nov"]);
  assert.deepEqual(v.children.map((c) => c.data.weightKg), [0, 100, 0, 0, 250, 400]);   // the 30 Oct abs day is not counted in November
  assert.equal(v.data.weightKg, 750);
  assert.deepEqual(v.data.activities, [["legs", "Legs", 3], ["arms", "Arms", 1]]);
});

test("viewReport: a week by day keeps empty days, and a day has no children", () => {
  const v = viewReport(MONTH_DB(), "week", "2026-11-23");
  assert.deepEqual(v.children.map((c) => c.short), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  assert.deepEqual(v.children.map((c) => c.data.weightKg), [200, 50, 0, 0, 0, 0, 0]);
  assert.equal(v.data.weightKg, 250);
  assert.deepEqual(viewReport(MONTH_DB(), "day", "2026-11-23").children, []);
  assert.equal(viewReport(MONTH_DB(), "week", "2026-09-07").data.weightKg, 0);   // nothing then
});

test("viewReport: a quarter by month", () => {
  const v = viewReport(MONTH_DB(), "quarter", "2026-Q4");
  assert.deepEqual(v.children.map((c) => [c.key, c.short]), [["2026-10", "Oct"], ["2026-11", "Nov"], ["2026-12", "Dec"]]);
  assert.deepEqual(v.children[0].data.activities, [["abs", "Abs", 1]]);
});

test("merge adds days up: counts, weights, muscles and heart-rate time by kind of activity", () => {
  const db = make({
    garmin: [
      act("1", "golf", "2026-11-20T09:00:00Z", 1000, [100, 100, 100, 100, 100]),
      act("2", "golf", "2026-11-21T09:00:00Z", 2000, [200, 200, 200, 200, 200]),
      act("3", "elliptical", "2026-11-21T18:00:00Z", 600, [60, 60, 60, 60, 60]),
    ],
  });
  const m = merge(buildReport(db, "day"));
  assert.equal(m.zones.durationS, 3600);
  assert.deepEqual(m.zones.secs, [360, 360, 360, 360, 360]);
  assert.equal(m.zones.below, 1800);   // 500 + 1000 + 300
  assert.deepEqual(m.zones.byType.map((x) => [x.type, x.durationS]), [["golf", 3000], ["elliptical", 600]]);
  assert.equal(merge([]).zones, null);
  assert.equal(merge([]).weightKg, 0);
});

test("zoneRows: a row per zone, below zone 1 and the total, for all or one kind of activity", () => {
  const db = make({
    garmin: [
      act("1", "golf", "2026-11-20T09:00:00Z", 1000, [100, 100, 100, 100, 100]),   // 500 below
      act("2", "elliptical", "2026-11-20T18:00:00Z", 1000, [500, 100, 0, 0, 0]),   // 400 below
    ],
  });
  const z = merge(buildReport(db, "day")).zones;
  const all = zoneRows(z);
  assert.deepEqual(all.map((r) => r.name), ["Zone 1", "Zone 2", "Zone 3", "Zone 4", "Zone 5", "Below zone 1", "Total"]);
  assert.deepEqual(all.map((r) => r.seconds), [600, 200, 100, 100, 100, 900, 2000]);
  assert.deepEqual(all.map((r) => r.percent), [30, 10, 5, 5, 5, 45, null]);
  assert.deepEqual(zoneRows(z, "golf").map((r) => r.seconds), [100, 100, 100, 100, 100, 500, 1000]);
  assert.deepEqual(zoneRows(z, "walking"), []);
  assert.deepEqual(zoneRows(null), []);
});

test("firstDay is the earliest day with anything in it", () => {
  assert.equal(firstDay(MONTH_DB()), "2026-10-30");
  assert.equal(firstDay(make()), null);
});

// Filters: two gyms, legs at g1 and arms at g2, plus watch activities (one strength linked to the arms workout, one not linked, golf, an elliptical).
function filtered() {
  return make({
    visits: [
      { gym: "g1", date: "2026-11-20", type: "legs", exercises: ["leg-press"] },
      { gym: "g2", date: "2026-11-21", type: "arms", exercises: ["curl"] },
    ],
    equipment: [
      eq("g1", "leg-press", "Leg Press Machine", "kg"),
      eq("g2", "curl", "Biceps Curl", "kg", { exerciseTypeId: "arms" }),
    ],
    sets: [
      { gym: "g1", we: "p:g1:2026-11-20:legs:leg-press", exerciseId: "leg-press", weight: 100, reps: 10, unit: "kg" },
      { gym: "g2", we: "p:g2:2026-11-21:arms:curl", exerciseId: "curl", weight: 20, reps: 10, unit: "kg" },
    ],
    garmin: [
      { ...act("1", "strength_training", "2026-11-21T10:00:00Z", 1000, [100, 100, 100, 100, 100]), workoutId: "p:g2:2026-11-21", workoutTypeId: "p:g2:2026-11-21:arms" },
      act("2", "strength_training", "2026-11-20T10:00:00Z", 2000, [200, 200, 200, 200, 200]),
      { ...act("3", "golf", "2026-11-22T09:00:00Z", 4000, [400, 400, 400, 400, 400]), workoutId: "p:out:2026-11-22" },
      act("4", "elliptical", "2026-11-23T09:00:00Z", 600, [60, 60, 60, 60, 60]),
    ],
  });
}
const total = (rows, f) => rows.reduce((n, r) => n + (r[f] ?? 0), 0);
const counts = (rows) => rows.flatMap((r) => r.activities).reduce((o, [id, , n]) => ({ ...o, [id]: (o[id] ?? 0) + n }), {});

test("no filter, or an empty one, changes nothing", () => {
  const db = filtered();
  assert.deepEqual(buildReport(db, "day", {}), buildReport(db, "day"));
  assert.deepEqual(buildReport(db, "day", { types: [], muscles: [], gym: "" }), buildReport(db, "day"));
});

test("type filter: counts, weight by session and watch activities follow the chosen kinds", () => {
  const db = filtered();
  const legs = buildReport(db, "day", { types: ["legs"] });
  assert.deepEqual(counts(legs), { legs: 1 });
  assert.equal(total(legs, "weightKg"), 1000);
  assert.equal(total(legs.map((r) => ({ d: r.zones?.durationS })), "d"), 2000);   // only the unlinked strength one (could be legs); the linked one is arms
  const arms = buildReport(db, "day", { types: ["arms"] });
  assert.equal(total(arms, "weightKg"), 200);
  assert.equal(total(arms.map((r) => ({ d: r.zones?.durationS })), "d"), 3000);    // the linked arms one and the unlinked strength one
  const two = buildReport(db, "day", { types: ["golf", "cardio"] });
  assert.deepEqual(counts(two), { golf: 1 });                                       // the golf round from the watch counts as one (the elliptical is not an activity type here)
  assert.equal(total(two.map((r) => ({ d: r.zones?.durationS })), "d"), 4600);     // golf and elliptical
  assert.equal(total(two, "weightKg"), 0);
});

test("gym filter: the gym of the workout or set; a watch activity needs a link to a workout there", () => {
  const db = filtered();
  const g1 = buildReport(db, "day", { gym: "g1" });
  assert.deepEqual(counts(g1), { legs: 1 });
  assert.equal(total(g1, "weightKg"), 1000);
  assert.equal(total(g1.map((r) => ({ d: r.zones?.durationS })), "d"), 0);          // no watch activity is linked to a g1 workout
  const g2 = buildReport(db, "day", { gym: "g2" });
  assert.deepEqual(counts(g2), { arms: 1 });
  assert.equal(total(g2.map((r) => ({ d: r.zones?.durationS })), "d"), 1000);       // the linked strength one only
});

test("muscle filter only changes weight figures", () => {
  const db = filtered();
  const quads = buildReport(db, "day", { muscles: ["Quads"] });
  assert.equal(total(quads, "weightKg"), 1000);
  assert.equal(total(quads, "sets"), 1);
  assert.deepEqual(counts(quads), counts(buildReport(db, "day")));
  assert.deepEqual(quads.flatMap((r) => r.byMuscle.map((m) => m[0])), ["Quads"]);
  assert.equal(total(buildReport(db, "day", { muscles: ["Nothing"] }), "weightKg"), 0);
});

test("filters combine, and viewReport and the week totals use them", () => {
  const db = filtered();
  assert.equal(total(buildReport(db, "day", { types: ["arms"], gym: "g1" }), "weightKg"), 0);
  const v = viewReport(db, "week", "2026-11-16", { types: ["legs"] });
  assert.equal(v.data.weightKg, 1000);
  assert.deepEqual(v.data.activities, [["legs", "Legs", 1]]);
  assert.equal(v.children.find((c) => c.key === "2026-11-20").data.weightKg, 1000);
  assert.equal(v.children.find((c) => c.key === "2026-11-21").data.weightKg, 0);
});

test("muscleList is biggest first", () => {
  assert.deepEqual(muscleList(filtered()), ["Quads", "Biceps"]);
});

test("two walks or two golf rounds in one day count as two, though the day has one workout row for each", () => {
  const db = make({
    visits: [{ gym: "out", date: "2026-11-21", type: "walking" }, { gym: "out", date: "2026-11-21", type: "golf" }, { gym: "g1", date: "2026-11-21", type: "legs", exercises: ["a"] }],
    garmin: [
      { ...act("1", "walking", "2026-11-21T10:00:00Z", 3000), workoutId: "p:out:2026-11-21" },
      { ...act("2", "walking", "2026-11-21T14:30:00Z", 7200), workoutId: "p:out:2026-11-21" },
      { ...act("3", "golf", "2026-11-21T07:00:00Z", 9000), workoutId: "p:out:2026-11-21" },
      { ...act("4", "golf", "2026-11-21T15:00:00Z", 9000), workoutId: "p:out:2026-11-21" },
    ],
  });
  assert.deepEqual(buildReport(db, "day")[0].activities, [["legs", "Legs", 1], ["golf", "Golf", 2], ["walking", "Walking", 2]]);
  assert.deepEqual(buildReport(db, "day", { types: ["walking"] })[0].activities, [["walking", "Walking", 2]]);
});

test("a golf or walking workout with no watch activity on its day still counts once", () => {
  const db = make({
    visits: [{ gym: "out", date: "2026-11-20", type: "walking" }, { gym: "out", date: "2026-11-21", type: "walking" }],
    garmin: [{ ...act("1", "walking", "2026-11-21T10:00:00Z", 3000), workoutId: "p:out:2026-11-21" }],
  });
  const days = buildReport(db, "day");
  assert.deepEqual(days.map((d) => [d.key, d.activities]), [["2026-11-21", [["walking", "Walking", 1]]], ["2026-11-20", [["walking", "Walking", 1]]]]);
});
