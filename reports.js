// Reports: figures per day, week (Monday to Sunday), month, quarter and year, worked out from the saved tables.
// Pure (no browser calls) so it can be tested. Nothing is stored: everything is calculated each time.
//
// What is counted (Awp, 28 Nov):
//   activities    one per type per day (legs on a day is 1 however many exercises); types legs, arms, abs, cardio, golf, walking
//   total weight  weight x reps of every logged weight set; a single limb set is weight x (left + right reps), which is its total reps;
//                 body weight with nothing added adds 0; cardio and typed-in best sets are left out. kg and lb sets add up in kg.
//   split         by session (legs, arms, abs: the session the set was logged in) and by muscle (superset.js muscleOf)
//   heart rate    seconds in each zone from the watch (garmin_activity), by the UK day the activity started, plus time below zone 1
//                 (duration minus the five zone seconds), in total and for each kind of activity
//
// Filters (Awp, 28 Nov): { types: [activity types], muscles: [muscle names], gym: gym id }. Nothing chosen in a group means everything.
//   types    the kind of activity: counts, the session a set was logged in, and a watch activity (golf, walking, cardio kinds; a
//            strength one by the type of the workout it is linked to, or any of legs, arms and abs when it is not linked)
//   muscles  weight only (sets of those muscles)
//   gym      the gym of the workout or set; a watch activity counts when it is linked to a workout at that gym
//
// The screens look at ONE period at a time (viewReport): the figures for the period and for the smaller periods inside it
// (a month by week, a week by day) so a chart can show them and a tap can zoom in. shiftKey steps to the next or previous one.

import { convert } from "./gym.js";
import { muscleOf, muscleLabel } from "./superset.js";
import { typeName } from "./garmin.js";
import { OUTDOOR_TYPES } from "./schema4.js";

export const ACTIVITY_TYPES = [["legs", "Legs"], ["arms", "Arms"], ["abs", "Abs"], ["cardio", "Cardio"], ["golf", "Golf"], ["walking", "Walking"]];
const SESSIONS = [["legs", "Legs"], ["arms", "Arms"], ["abs", "Abs"]];
export const PERIOD_LABEL = { day: "Day", week: "Week", month: "Month", quarter: "Quarter", year: "Year", all: "All" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_MS = 86400000;
const utc = (date) => { const [y, m, d] = date.split("-").map(Number); return Date.UTC(y, m - 1, d); };
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// The day in the UK, as YYYY-MM-DD.
export const ukDay = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
// The day on this device, as a workout row's date is made.
const localDay = (t) => { const d = new Date(t); const p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); };

// The key of the period a day (YYYY-MM-DD) falls in. A week's key is its Monday.
export function periodKey(date, period) {
  if (period === "day") return date;
  if (period === "all") return "all";
  if (period === "week") return isoDay(utc(date) - ((new Date(utc(date)).getUTCDay() + 6) % 7) * DAY_MS);
  if (period === "month") return date.slice(0, 7);
  if (period === "quarter") return date.slice(0, 4) + "-Q" + (Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1);
  return date.slice(0, 4);
}

// A period's name on screen: "Sat 28 Nov", "23-29 Nov", "Nov 2026", "Q4 2026", "2026".
export function periodLabel(key, period) {
  const text = (ms) => { const d = new Date(ms); return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()]; };
  if (period === "day") return DAYS[new Date(utc(key)).getUTCDay()] + " " + text(utc(key));
  if (period === "week") {
    const a = utc(key), b = a + 6 * DAY_MS;
    return new Date(a).getUTCMonth() === new Date(b).getUTCMonth() ? new Date(a).getUTCDate() + "-" + text(b) : text(a) + " - " + text(b);
  }
  if (period === "month") return MONTHS[Number(key.slice(5, 7)) - 1] + " " + key.slice(0, 4);
  if (period === "quarter") return key.slice(5) + " " + key.slice(0, 4);
  if (period === "all") return "All time";
  return key;
}

// The kinds a watch activity can be counted as: golf and walking as they are, machines as cardio, strength as the type of the workout
// it is linked to (or any of legs, arms, abs when it is not linked), anything else as none.
const GARMIN_KIND = { golf: ["golf"], walking: ["walking"], elliptical: ["cardio"], indoor_cycling: ["cardio"], indoor_rowing: ["cardio"] };
const kindsOf = (g, linked) => (linked ? [linked] : g.activityType === "strength_training" ? ["legs", "arms", "abs"] : GARMIN_KIND[g.activityType] ?? []);

const add = (obj, k, n) => { obj[k] = (obj[k] ?? 0) + n; };

// One entry for every period that has anything in it, newest first:
// { key, label, activities: [[id, label, count]], weightKg, sets, bySession: [[id, label, kg]], byMuscle: [[label, kg]],
//   zones: null | { durationS, secs: [z1..z5], below, byType: [{ name, durationS, secs, below }] } }
export function buildReport(db, period, filter = {}) {
  const t = db.tables;
  const typeOk = (kinds) => !filter.types?.length || kinds.some((k) => filter.types.includes(k));
  const gymOk = (gym) => !filter.gym || gym === filter.gym;
  const workoutDate = new Map(t.workout.map((w) => [w.id, w.date]));
  const workoutGym = new Map(t.workout.map((w) => [w.id, w.gymId]));
  const wtype = new Map(t.workout_type.map((r) => [r.id, { type: r.exerciseTypeId, date: workoutDate.get(r.workoutId), gym: workoutGym.get(r.workoutId) }]));
  const wexercise = new Map(t.workout_exercise.map((r) => [r.id, wtype.get(r.workoutTypeId)]));
  const equipment = new Map();
  for (const r of t.gym_equipment) if (r.exerciseId !== null && r.exerciseId !== undefined) equipment.set(r.gymId + "\u0000" + r.exerciseId, r);
  const names = new Map(t.exercise.map((e) => [e.id, e.name]));

  const rows = new Map();
  const at = (date) => {
    const key = periodKey(date, period);
    if (!rows.has(key)) rows.set(key, { key, label: periodLabel(key, period), act: {}, weightKg: 0, sets: 0, ses: {}, mus: {}, zone: {} });
    return rows.get(key);
  };

  // Golf and walking count once for EACH watch activity (two walks in a day are two walks, though the day has one workout row for them);
  // a golf or walking workout with no watch activity on its day still counts once. Everything else counts once per day and type.
  const outdoor = new Set(OUTDOOR_TYPES.map((o) => o.id));
  const seen = new Set();
  for (const g of t.garmin_activity) {
    if (!g.start || !outdoor.has(g.activityType) || !typeOk([g.activityType]) || !gymOk(workoutGym.get(g.workoutId))) continue;
    const day = ukDay(g.start);
    seen.add(day + "|" + g.activityType);
    add(at(day).act, g.activityType, 1);
  }
  for (const wt of wtype.values()) {
    if (!wt.date || !wt.type || !typeOk([wt.type]) || !gymOk(wt.gym) || seen.has(wt.date + "|" + wt.type)) continue;
    seen.add(wt.date + "|" + wt.type);
    add(at(wt.date).act, wt.type, 1);
  }

  for (const s of t.logged_set) {
    if (s.manual || !Number.isFinite(s.weight) || !Number.isFinite(s.reps)) continue;
    const link = wexercise.get(s.workoutExerciseId);
    const eq = equipment.get(s.gymId + "\u0000" + s.exerciseId);
    const session = link?.type ?? eq?.exerciseTypeId ?? "other";
    const muscle = muscleLabel(muscleOf({ id: s.exerciseId, name: eq?.name ?? names.get(s.exerciseId), muscle: eq?.muscle })) || "Other";
    if (!typeOk([session]) || !gymOk(s.gymId) || (filter.muscles?.length && !filter.muscles.includes(muscle))) continue;
    const kg = convert(s.weight, s.unit ?? eq?.unit ?? "kg", "kg") * s.reps;
    const r = at(link?.date ?? localDay(s.time));
    r.weightKg += kg;
    r.sets += 1;
    add(r.ses, session, kg);
    add(r.mus, muscle, kg);
  }

  for (const g of t.garmin_activity) {
    if (!g.start) continue;
    const link = wtype.get(g.workoutTypeId) ?? wexercise.get(g.workoutExerciseId);
    if (!typeOk(kindsOf(g, link?.type ?? null))) continue;
    if (filter.gym && (workoutGym.get(g.workoutId) ?? link?.gym) !== filter.gym) continue;
    const secs = [1, 2, 3, 4, 5].map((i) => g["zone" + i + "S"]);
    const dur = Number.isFinite(g.durationS) ? g.durationS : 0;
    const z = at(ukDay(g.start)).zone;
    const b = (z[g.activityType] ??= { type: g.activityType, name: typeName(g.activityType), durationS: 0, secs: [0, 0, 0, 0, 0], below: 0 });
    b.durationS += dur;
    secs.forEach((v, i) => { if (Number.isFinite(v)) b.secs[i] += v; });
    if (secs.some(Number.isFinite)) b.below += Math.max(0, dur - secs.reduce((n, v) => n + (Number.isFinite(v) ? v : 0), 0));
  }

  return [...rows.values()].sort((a, b) => (a.key < b.key ? 1 : -1)).map((r) => ({ key: r.key, label: r.label, ...shape(r) }));
}

// The figures of one period from its counts (act, ses, mus: totals by id or label; zone: by kind of activity).
function shape(r) {
  const types = Object.values(r.zone).sort((a, b) => b.durationS - a.durationS);
  return {
    activities: ACTIVITY_TYPES.filter(([id]) => r.act[id]).map(([id, label]) => [id, label, r.act[id]]),
    weightKg: r.weightKg, sets: r.sets,
    bySession: SESSIONS.filter(([id]) => r.ses[id] > 0).map(([id, label]) => [id, label, r.ses[id]]),
    byMuscle: Object.entries(r.mus).filter(([, kg]) => kg > 0).sort((a, b) => b[1] - a[1]),
    zones: types.length ? {
      durationS: types.reduce((n, x) => n + x.durationS, 0),
      secs: [0, 1, 2, 3, 4].map((i) => types.reduce((n, x) => n + x.secs[i], 0)),
      below: types.reduce((n, x) => n + x.below, 0),
      byType: types,
    } : null,
  };
}

// Several rows (days) added up into one period's figures.
export function merge(rows) {
  const r = { act: {}, ses: {}, mus: {}, zone: {}, weightKg: 0, sets: 0 };
  for (const d of rows) {
    for (const [id, , n] of d.activities) add(r.act, id, n);
    for (const [id, , kg] of d.bySession) add(r.ses, id, kg);
    for (const [label, kg] of d.byMuscle) add(r.mus, label, kg);
    r.weightKg += d.weightKg;
    r.sets += d.sets;
    for (const x of d.zones?.byType ?? []) {
      const b = (r.zone[x.type] ??= { type: x.type, name: x.name, durationS: 0, secs: [0, 0, 0, 0, 0], below: 0 });
      b.durationS += x.durationS;
      x.secs.forEach((v, i) => { b.secs[i] += v; });
      b.below += x.below;
    }
  }
  return shape(r);
}

// The periods offered on Home, every report and the Personal bests screens, always the same five (Awp, 2 and 4 Dec). A day is reached only by zooming in.
// All is the whole history in one period (key "all"): its smaller periods are the years.
export const REPORT_PERIODS = ["week", "month", "quarter", "year", "all"];

// ---------- Looking at one period ----------
// The smaller periods inside each kind of period (a day has none).
export const CHILD = { week: "day", month: "week", quarter: "month", year: "month", all: "year" };

// The first and last day (YYYY-MM-DD) of a period.
export function periodRange(key, period) {
  if (period === "day") return [key, key];
  if (period === "all") return ["0000-01-01", "9999-12-31"];
  if (period === "week") return [key, isoDay(utc(key) + 6 * DAY_MS)];
  const lastOf = (y, m) => isoDay(Date.UTC(y, m, 0));   // m is the month number: day 0 of the next month is the last day of this one
  if (period === "month") return [key + "-01", lastOf(Number(key.slice(0, 4)), Number(key.slice(5, 7)))];
  const y = Number(key.slice(0, 4));
  if (period === "quarter") { const q = Number(key.slice(6)); return [y + "-" + String(q * 3 - 2).padStart(2, "0") + "-01", lastOf(y, q * 3)]; }
  return [y + "-01-01", y + "-12-31"];
}

// The key of the period n steps on (negative: back).
export function shiftKey(key, period, n) {
  if (period === "day") return isoDay(utc(key) + n * DAY_MS);
  if (period === "week") return isoDay(utc(key) + 7 * n * DAY_MS);
  if (period === "all") return "all";
  if (period === "year") return String(Number(key) + n);
  const first = periodRange(key, period)[0];
  const d = new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1 + n * (period === "quarter" ? 3 : 1), 1));
  return periodKey(isoDay(d.getTime()), period);
}

// Today in the UK, and the first day with anything in it (null for an empty db).
export const ukToday = () => ukDay(Date.now());
export function firstDay(db) {
  const days = buildReport(db, "day");
  return days.length ? days[days.length - 1].key : null;
}

// One period and the smaller periods inside it: { key, period, label, range, data, children: [{ key, label, short, data }] }.
// A week or month that sticks out of the period only counts the days inside it. Empty children are kept so a chart has every slot.
export function viewReport(db, period, key, filter = {}) {
  let [from, to] = periodRange(key, period);
  if (period === "all") { from = firstDay(db) ?? ukToday(); to = ukToday(); }   // from the first day with anything in it, so the years drawn start there
  const days = buildReport(db, "day", filter).filter((d) => d.key >= from && d.key <= to);
  const child = CHILD[period];
  const children = [];
  if (child) {
    const keys = [];
    for (let t = utc(from); t <= utc(to); t += DAY_MS) {
      const k = periodKey(isoDay(t), child);
      if (keys[keys.length - 1] !== k) keys.push(k);
    }
    for (const k of keys) {
      const start = child === "week" && k < from ? from : k;   // a week that starts before the period is shown from the period's first day
      const short = child === "day" ? DAYS[new Date(utc(k)).getUTCDay()] : child === "week" ? periodLabel(start, "day").slice(4) : child === "year" ? k : MONTHS[Number(k.slice(5, 7)) - 1];
      children.push({ key: k, label: periodLabel(k, child), short, data: merge(days.filter((d) => periodKey(d.key, child) === k)) });
    }
  }
  return { key, period, label: periodLabel(key, period), range: [from, to], data: merge(days), children };
}

// How many groups of a filter have something chosen (for the Filter button), and the muscles there is data for, biggest first.
export const muscleList = (db) => merge(buildReport(db, "year")).byMuscle.map(([label]) => label);

// The heart-rate table for one kind of activity ("all" or an activity type): a row per zone with its seconds and share of the time,
// then below zone 1, then the total. Empty when there is no heart-rate data.
export function zoneRows(zones, type = "all") {
  const z = type === "all" ? zones : zones?.byType.find((x) => x.type === type);
  if (!z || !z.durationS) return [];
  const pct = (s) => Math.round((s / z.durationS) * 100);
  return [
    ...z.secs.map((s, i) => ({ name: "Zone " + (i + 1), zone: i + 1, seconds: s, percent: pct(s) })),
    { name: "Below zone 1", zone: 0, seconds: z.below, percent: pct(z.below) },
    { name: "Total", zone: null, seconds: z.durationS, percent: null },
  ];
}

// ---------- Text ----------
export const LB_PER_KG = 1 / 0.45359237;
const num = (n) => Math.round(n).toLocaleString("en-GB");
// Pounds first and kilos in brackets, as the bests: "12,340 lb (5,597 kg)"; metric (step 136) puts the kilos first.
export const weightText = (kg, unit) => (unit === "metric" ? num(kg) + " kg (" + num(kg * LB_PER_KG) + " lb)" : num(kg * LB_PER_KG) + " lb (" + num(kg) + " kg)");
// Hours, minutes and seconds: 3930 is "1:05:30" and 330 is "0:05:30".
export function hms(s) {
  const t = Math.round(s);
  const p = (n) => String(n).padStart(2, "0");
  return Math.floor(t / 3600) + ":" + p(Math.floor((t % 3600) / 60)) + ":" + p(t % 60);
}
