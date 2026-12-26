// Gym Log: the sums behind the Activities Details screen (Progress > Activities > Details). Pure (no browser calls), so it is tested.
// One SESSION is: a part of a workout (legs, arms, abs, cardio, or a golf or walking workout with no watch activity) or ONE watch
// activity of golf or walking (two walks in a day are two sessions). Nothing is stored: everything is calculated from the saved tables.
//
//   session = { id, date (UK day), type, gym, workoutId?, min, km, steps, climb (metres), loc, ex: [entry] }
//   entry   strength  { n (exercise), m (muscle), sets, reps (total reps), wkg (weight x reps, in kg) }
//           cardio    { n (machine), min, km }
//
// Steps come from the watch (garmin_activity.steps): on a gym session when the activity is linked to that part, or shared out by
// length over the strength parts of the one workout it covers; climb, place and speed only exist for golf and walking.
import { convert } from "./gym.js";
import { muscleOf, muscleLabel } from "./superset.js";
import { OUTDOOR_TYPES } from "./schema4.js";
import { periodRange, shiftKey, periodKey, ukDay } from "./reports.js";

export const DETAIL_TYPES = [["legs", "Legs"], ["arms", "Arms"], ["abs", "Abs"], ["cardio", "Cardio"], ["golf", "Golf"], ["walking", "Walking"]];
export const ACT_COLOR = { legs: "var(--viz-1)", arms: "var(--viz-2)", abs: "var(--viz-3)", cardio: "var(--viz-4)", golf: "var(--viz-5)", walking: "var(--viz-6)" };   // the one chart palette in style.css
export const STRENGTH = ["legs", "arms", "abs"];
const OUTDOOR = new Set(OUTDOOR_TYPES.map((o) => o.id));
const DAY_MS = 86400000;
const utc = (d) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd); };
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (d, n) => isoDay(utc(d) + n * DAY_MS);
const minutesBetween = (a, b) => (a && b && Date.parse(b) > Date.parse(a) ? (Date.parse(b) - Date.parse(a)) / 60000 : 0);
const pos = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

export function detailSessions(db) {
  const t = db.tables;
  const wDate = new Map(t.workout.map((w) => [w.id, w.date]));
  const wGym = new Map(t.workout.map((w) => [w.id, w.gymId]));
  const names = new Map(t.exercise.map((e) => [e.id, e.name]));
  const equipment = new Map();
  for (const r of t.gym_equipment) if (r.exerciseId !== null && r.exerciseId !== undefined) equipment.set(r.gymId + "\u0000" + r.exerciseId, r);
  const wtOf = new Map(t.workout_exercise.map((x) => [x.id, x.workoutTypeId]));
  const outdoorWe = new Map();   // workout part -> metres logged on its workout_exercise rows
  for (const x of t.workout_exercise) outdoorWe.set(x.workoutTypeId, (outdoorWe.get(x.workoutTypeId) ?? 0) + pos(x.distance));

  const sessions = new Map();
  const watchDays = new Set();
  const out = [];
  for (const g of t.garmin_activity) {
    if (!g.start || !OUTDOOR.has(g.activityType)) continue;
    const date = ukDay(g.start);
    watchDays.add(date + "|" + g.activityType);
    out.push({ id: g.id, date, type: g.activityType, gym: wGym.get(g.workoutId) ?? "", workoutId: g.workoutId, min: pos(g.durationS) / 60, km: pos(g.distanceM) / 1000,
      steps: pos(g.steps), climb: pos(g.climbM), loc: g.location ?? "", ex: [] });
  }
  for (const p of t.workout_type) {
    const date = wDate.get(p.workoutId);
    if (!date || !p.exerciseTypeId) continue;
    if (OUTDOOR.has(p.exerciseTypeId)) {
      if (watchDays.has(date + "|" + p.exerciseTypeId)) continue;
      out.push({ id: p.id, date, type: p.exerciseTypeId, gym: wGym.get(p.workoutId) ?? "", workoutId: p.workoutId, min: minutesBetween(p.start, p.end), km: (outdoorWe.get(p.id) ?? 0) / 1000, steps: 0, climb: 0, loc: "", ex: [] });
      continue;
    }
    if (![...STRENGTH, "cardio"].includes(p.exerciseTypeId)) continue;
    const s = { id: p.id, date, type: p.exerciseTypeId, gym: wGym.get(p.workoutId) ?? "", workoutId: p.workoutId, min: STRENGTH.includes(p.exerciseTypeId) ? minutesBetween(p.start, p.end) : 0,
      km: 0, steps: 0, climb: 0, loc: "", ex: new Map() };
    sessions.set(p.id, s);
    out.push(s);
  }

  // the normal cardio entry's distance is on its workout_exercise row; a circuit entry's is on the set
  const weMetres = new Map(t.workout_exercise.map((x) => [x.id, pos(x.distance)]));
  for (const set of t.logged_set) {
    if (set.manual) continue;
    const s = sessions.get(wtOf.get(set.workoutExerciseId));
    if (!s) continue;
    const eq = equipment.get(set.gymId + "\u0000" + set.exerciseId);
    const name = eq?.name ?? names.get(set.exerciseId) ?? set.exerciseId;
    if (s.type === "cardio") {
      if (!(set.minutes > 0)) continue;
      const e = s.ex.get(name) ?? { n: name, min: 0, km: 0 };
      let metres = pos(set.distance);
      if (!metres && !set.isInterval) { metres = weMetres.get(set.workoutExerciseId) ?? 0; weMetres.delete(set.workoutExerciseId); }   // counted once
      e.min += set.minutes;
      e.km += metres / 1000;
      s.ex.set(name, e);
      s.min += set.minutes;
      s.km += metres / 1000;
    } else if (Number.isFinite(set.weight) && Number.isFinite(set.reps)) {
      const e = s.ex.get(name) ?? { n: name, m: muscleLabel(muscleOf({ id: set.exerciseId, name, muscle: eq?.muscle })) || "Other", sets: 0, reps: 0, wkg: 0 };
      e.sets += 1;
      e.reps += set.reps;
      e.wkg += convert(set.weight, set.unit ?? eq?.unit ?? "kg", "kg") * set.reps;
      s.ex.set(name, e);
    }
  }
  for (const s of sessions.values()) s.ex = [...s.ex.values()];

  // the watch's steps for gym sessions
  const parts = (workoutId) => [...sessions.values()].filter((s) => s.workoutId === workoutId && STRENGTH.includes(s.type));
  for (const g of t.garmin_activity) {
    if (!pos(g.steps) || OUTDOOR.has(g.activityType)) continue;
    const direct = sessions.get(g.workoutTypeId) ?? sessions.get(wtOf.get(g.workoutExerciseId));
    if (direct) { direct.steps += g.steps; continue; }
    if (g.activityType !== "strength_training" || !g.workoutId) continue;
    const list = parts(g.workoutId);
    const all = list.reduce((n, s) => n + s.min, 0);
    for (const s of list) s.steps += g.steps * (all ? s.min / all : 1 / list.length);
  }
  for (const s of out) s.steps = Math.round(s.steps);
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));   // a day keeps the order it was made in
}

// The two windows a period is compared over: the period (up to today while it is still running) and the same number of days of the one before.
export function windows(period, key, today) {
  let [from, to] = periodRange(key, period);
  const live = today >= from && today <= to;
  if (live) to = today;
  const prevKey = shiftKey(key, period, -1);
  const [pf, pt] = periodRange(prevKey, period);
  const days = Math.round((utc(to) - utc(from)) / DAY_MS);
  return { cur: [from, to], prev: [pf, live ? (addDays(pf, days) < pt ? addDays(pf, days) : pt) : pt], live, prevKey };
}
export const inRange = (list, [from, to]) => list.filter((s) => s.date >= from && s.date <= to);

export const totals = (list) => ({
  n: list.length, min: list.reduce((a, s) => a + s.min, 0), km: list.reduce((a, s) => a + s.km, 0),
  steps: list.reduce((a, s) => a + s.steps, 0), climb: list.reduce((a, s) => a + s.climb, 0),
});
// The figure each tile and each Compare measure uses, from totals().
export const MEASURES = ["count", "time", "km", "steps", "climb"];
export const measureOf = (m, tot) => ({ count: tot.n, time: tot.min, km: tot.km, steps: tot.steps, climb: tot.climb })[m];
// A session's own figure for one measure (Sessions lists only the sessions that have one).
export const sessionValue = (m, s) => ({ count: 1, time: s.min, km: s.km, steps: s.steps, climb: s.climb })[m];
// Which tiles to show: steps and climb only when some session has them (before the Garmin import step 131 there are none).
export const measuresFor = (list) => MEASURES.filter((m) => m === "count" || m === "time" || m === "km" || list.some((s) => sessionValue(m, s) > 0));

// Compare: one row per type or gym with something in either period, in the order of the list; { id, cur, prev }.
export function compareRows(curList, prevList, by, measure, gymName) {
  const key = (s) => (by === "type" ? s.type : s.gym);
  const ids = by === "type" ? DETAIL_TYPES.map((x) => x[0]) : [...new Set([...curList, ...prevList].map((s) => s.gym))].sort((a, b) => gymName(a).localeCompare(gymName(b)));
  return ids.map((id) => ({ id, cur: measureOf(measure, totals(curList.filter((s) => key(s) === id))), prev: measureOf(measure, totals(prevList.filter((s) => key(s) === id))) })).filter((r) => r.cur || r.prev);
}

// The breakdown chips for a drilled row: the measures a person can switch between.
export function chipsFor(by, id) {
  if (by === "gym") return ["count", "time", "steps"];
  if (STRENGTH.includes(id)) return ["sets", "reps", "weight"];
  return id === "cardio" ? ["time", "km"] : ["time", "km", "steps", "climb"];
}
export function dimsFor(by, id) {
  if (by === "gym") return [["type", "By type"], ["time", "Over time"]];
  if (id === "abs") return [["exercise", "By exercise"], ["muscle", "By area"], ["gym", "By gym"], ["time", "Over time"]];
  if (STRENGTH.includes(id)) return [["exercise", "By exercise"], ["muscle", "By muscle"], ["gym", "By gym"], ["time", "Over time"]];
  if (id === "cardio") return [["exercise", "By machine"], ["gym", "By gym"], ["time", "Over time"]];
  return [["loc", "By place"], ["time", "Over time"]];
}
// The value of a measure for one session, and for one exercise entry of it.
const sessionMeasure = { count: () => 1, time: (s) => s.min, km: (s) => s.km, steps: (s) => s.steps, climb: (s) => s.climb,
  sets: (s) => s.ex.reduce((n, e) => n + (e.sets ?? 0), 0), reps: (s) => s.ex.reduce((n, e) => n + (e.reps ?? 0), 0), weight: (s) => s.ex.reduce((n, e) => n + (e.wkg ?? 0), 0) };
const entryMeasure = { time: (e) => e.min ?? 0, km: (e) => e.km ?? 0, sets: (e) => e.sets ?? 0, reps: (e) => e.reps ?? 0, weight: (e) => e.wkg ?? 0 };
export const sumMeasure = (list, m) => list.reduce((n, s) => n + sessionMeasure[m](s), 0);

// The slots of a period for "Over time": a week by day, a month by week, a quarter or a year by month; { label, from, to }.
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export function slotsOf(period, key) {
  const [from, to] = periodRange(key, period);
  if (period === "week") return DAYN.map((label, i) => ({ label, from: addDays(from, i), to: addDays(from, i) }));
  if (period === "month") {
    const out = [];
    for (let m = periodKey(from, "week"); m <= to; m = addDays(m, 7)) {
      const f = m < from ? from : m, e = addDays(m, 6) > to ? to : addDays(m, 6);
      out.push({ label: Number(f.slice(8)) + " " + MON[Number(f.slice(5, 7)) - 1], from: f, to: e });
    }
    return out;
  }
  const months = period === "quarter" ? 3 : 12;
  return Array.from({ length: months }, (_, i) => {
    const d = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1 + i, 1));
    const f = isoDay(d.getTime()), e = isoDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
    return { label: MON[d.getUTCMonth()], from: f, to: e };
  });
}

// The rows of a breakdown: [[label, value]]. dim: exercise | muscle | gym | loc | type | time; m: the chosen measure.
// "time" keeps every slot (so the chart has them all); the others drop empty rows and put the biggest first.
export function breakdownRows(list, { by, id, dim, m, period, key, gymName, typeName }) {
  const mine = list.filter((s) => (by === "type" ? s.type === id : s.gym === id));
  if (dim === "time") return slotsOf(period, key).map((x) => [x.label, sumMeasure(mine.filter((s) => s.date >= x.from && s.date <= x.to), m)]);
  const group = new Map();
  const put = (k, v) => group.set(k, (group.get(k) ?? 0) + v);
  if (dim === "exercise" || dim === "muscle") for (const s of mine) for (const e of s.ex) put(dim === "muscle" ? e.m ?? "Other" : e.n, entryMeasure[m](e));
  else for (const s of mine) put(dim === "gym" ? gymName(s.gym) : dim === "loc" ? s.loc || "Other" : typeName(s.type), sessionMeasure[m](s));
  return [...group.entries()].filter((r) => r[1] > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

// A "nice" axis for a chart: the top and the step so that about four lines fit (1, 2, 2.5 or 5 times a power of ten).
export function niceAxis(max) {
  const raw = (max || 1) / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  return { step, top: Math.ceil((max || 1) / step - 1e-9) * step };
}
