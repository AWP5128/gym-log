import test from "node:test";
import assert from "node:assert/strict";
import { dayMap, measuresFor, slotsOf, dailyView, homeSteps, targetsOf, perDay, TARGET_DEFAULTS } from "./daily.js";

const row = (day, o = {}) => ({ id: "awp:day:" + day, personId: "awp", day, ...o });
const db = (days, acts = []) => ({ tables: { garmin_day: days, garmin_activity: acts } });
const walk = { personId: "awp", start: "2026-12-05T10:00:00Z", steps: 3000, distanceM: 2400, climbM: 30, calories: 150, zone3S: 600, zone4S: 300, zone5S: 0 };

test("a day's part in sessions comes from that day's watch activities and never exceeds the day", () => {
  const m = dayMap(db([row("2026-12-05", { steps: 8000, distanceM: 6000, floors: 20, activeKcal: 400, intensityMin: 40 }), row("2026-12-06", { steps: 2000 })],
    [walk, { ...walk, personId: "sam" }, { ...walk, start: "2026-12-06T10:00:00Z" }, { ...walk, start: "2026-12-20T10:00:00Z" }]), "awp");
  const d = m.get("2026-12-05");
  assert.deepEqual([d.steps, d.km, d.sSteps, d.sKm, d.sFloors, d.sKcal, d.sInt], [8000, 6, 3000, 2.4, 10, 150, 20]);   // 600 s zone 3 + 2 x 300 s zone 4 = 20 min
  assert.equal(m.get("2026-12-06").sSteps, 2000);                      // capped at the day's total
  assert.equal(m.get("2026-12-06").sKm, 0);                            // no distance from the watch that day: nothing to split
  assert.equal(m.size, 2);                                             // a day with no row is not a zero day
});

test("HRV and endurance appear only when the watch has them", () => {
  const m = dayMap(db([row("2026-12-05", { steps: 1, hrv: 55 })]), "awp");
  assert.deepEqual(measuresFor(m).map((x) => x.id), ["steps", "km", "floors", "kcal", "int", "rhr", "hrv"]);
});

test("the bars: a week and a month have a bar a day, a quarter a bar a week labelled by month, a year twelve", () => {
  assert.equal(slotsOf("week", "2026-11-30").length, 7);
  assert.equal(slotsOf("month", "2026-12").length, 31);
  const q = slotsOf("quarter", "2026-Q4");
  assert.deepEqual(q.filter((s) => s.l).map((s) => s.l), ["Oct", "Nov", "Dec"]);
  assert.equal(slotsOf("year", "2026").length, 12);
});

test("the view adds up the days with a figure, splits sessions from the rest and compares with the days before", () => {
  const days = [row("2026-11-01", { steps: 4000 }), row("2026-11-02", { steps: 6000 }), row("2026-12-01", { steps: 8000 }), row("2026-12-02", { steps: 10000 }), row("2026-12-03", {})];
  const m = dayMap(db(days, [{ ...walk, start: "2026-12-02T10:00:00Z", steps: 3000 }]), "awp");
  const v = dailyView(m, "steps", "month", "2026-12", "2026-12-10", 9000);
  assert.deepEqual([v.all.length, v.tot, v.avg, v.ses, v.pct, v.best, v.low, v.latest, v.met], [3 - 1, 18000, 9000, 3000, 17, "2026-12-02", "2026-12-01", "2026-12-02", 1]);
  assert.equal(v.prevAvg, 5000);                                        // 1 to 10 Nov: the same stretch of the month before
  assert.equal(v.items.length, 31);
  assert.deepEqual([v.items[0].a, v.items[0].b, v.items[1].a, v.items[1].b], [0, 8000, 3000, 7000]);
});

test("a line measure averages the days of a bar and skips days without a reading", () => {
  const m = dayMap(db([row("2026-12-01", { restingHr: 50 }), row("2026-12-02", { restingHr: 54 }), row("2026-12-03", { steps: 5 })]), "awp");
  const v = dailyView(m, "rhr", "week", "2026-11-30", "2026-12-10");
  assert.deepEqual([v.all.length, v.avg, v.low, v.best], [2, 52, "2026-12-01", "2026-12-02"]);
  assert.deepEqual(v.items.map((i) => i.n), [0, 1, 1, 0, 0, 0, 0]);
});

test("targets: a person's own, else the defaults; intensity is a weekly figure shown as a daily share", () => {
  assert.deepEqual(targetsOf({ awp: { steps: 12000 } }, "awp"), { ...TARGET_DEFAULTS, steps: 12000 });
  assert.deepEqual(targetsOf(null, "sam"), TARGET_DEFAULTS);
  assert.equal(perDay("int", 150), 150 / 7);
  assert.equal(perDay("steps", 10000), 10000);
});

test("the Home tile: average a day over the period and the latest day", () => {
  const m = dayMap(db([row("2026-12-01", { steps: 4000 }), row("2026-12-02", { steps: 6000 })]), "awp");
  const h = homeSteps(m, "month", "2026-12", "2026-12-10");
  assert.equal(h.avg, 5000);
  assert.equal(h.latest.day, "2026-12-02");
  assert.equal(homeSteps(m, "all", "all", "2026-12-10").avg, 5000);
  assert.equal(homeSteps(new Map(), "month", "2026-12", "2026-12-10").latest, null);
});
