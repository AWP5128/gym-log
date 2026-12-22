// Gym Log: the sums behind the Daily report (Progress > Daily, step 139). Pure (no browser calls), so it is tested.
// The watch's totals for each day come from the garmin_day rows (step 138); the part "in sessions" is taken from that day's watch activities.
// Nothing is stored here: everything is calculated from the saved tables. A day with no garmin_day row has no data (it is not a zero).
//
//   day = { day, steps, km, floors, kcal, int, rhr, hrv, endu,            the day's totals (a figure is undefined when the watch gave none)
//           sSteps, sKm, sFloors, sKcal, sInt }                           the part in sessions, never more than the day's total
//   Floors in sessions = metres climbed on walks and golf / 3. Intensity in sessions = minutes in heart-rate zone 3, and zones 4 and 5 counted twice
//   (Garmin counts hard minutes double); it is an estimate. Active kcal in sessions = the activity's calories.
import { periodRange, periodKey, shiftKey, ukDay } from "./reports.js";
import { addDays } from "./actdetails.js";

export const TARGET_DEFAULTS = { steps: 10000, km: 8, floors: 12, kcal: 500, int: 150 };
// [id, name, what it counts, step of the +/- buttons]. Intensity minutes are a WEEKLY target; the others are for one day.
export const TARGET_INFO = [["steps", "Steps", "a day", 500], ["km", "Distance", "a day", 0.5], ["floors", "Floors climbed", "a day", 1], ["kcal", "Active kcal", "a day", 50], ["int", "Intensity minutes", "a week", 10]];
// The targets of one person: what they set, else the defaults. A target of 0 means no target.
export const targetsOf = (all, personId) => ({ ...TARGET_DEFAULTS, ...(all && typeof all === "object" ? all[personId] : null) });
export const perDay = (m, v) => (m === "int" ? v / 7 : v);

// split: bars have a part in sessions (blue) and the rest (amber). line: a reading, drawn as a line. good: 1 higher is better, -1 lower is better.
export const MEASURES = [
  { id: "steps", name: "Steps", total: "steps", ses: "sSteps", split: true, good: 1 },
  { id: "km", name: "Distance", total: "km", ses: "sKm", split: true, good: 1 },
  { id: "floors", name: "Floors", total: "floors", ses: "sFloors", split: true, good: 1 },
  { id: "kcal", name: "Active kcal", total: "kcal", ses: "sKcal", split: true, good: 1 },
  { id: "int", name: "Intensity", total: "int", ses: "sInt", split: true, good: 1 },
  { id: "rhr", name: "Resting HR", total: "rhr", line: true, good: -1 },
  { id: "hrv", name: "HRV", total: "hrv", line: true, good: 1 },
  { id: "endu", name: "Endurance", total: "endu", line: true, good: 1 },
];
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

// Map of day -> day record for one person.
export function dayMap(db, personId) {
  const days = new Map();
  for (const r of db.tables.garmin_day ?? []) {
    if (r.personId !== personId || !r.day) continue;
    days.set(r.day, { day: r.day, steps: num(r.steps), km: num(r.distanceM) === undefined ? undefined : r.distanceM / 1000, floors: num(r.floors), kcal: num(r.activeKcal), int: num(r.intensityMin),
      rhr: num(r.restingHr), hrv: num(r.hrv), endu: num(r.endurance), sSteps: 0, sKm: 0, sFloors: 0, sKcal: 0, sInt: 0 });
  }
  for (const g of db.tables.garmin_activity ?? []) {
    const d = g.personId === personId && g.start ? days.get(ukDay(g.start)) : null;
    if (!d) continue;
    d.sSteps += num(g.steps) ?? 0;
    d.sKm += (num(g.distanceM) ?? 0) / 1000;
    d.sFloors += (num(g.climbM) ?? 0) / 3;
    d.sKcal += num(g.calories) ?? 0;
    d.sInt += ((num(g.zone3S) ?? 0) + 2 * ((num(g.zone4S) ?? 0) + (num(g.zone5S) ?? 0))) / 60;
  }
  for (const d of days.values()) for (const [t, s] of [["steps", "sSteps"], ["km", "sKm"], ["floors", "sFloors"], ["kcal", "sKcal"], ["int", "sInt"]]) d[s] = Math.min(d[s], d[t] ?? 0);
  return days;
}
// The measures this person's watch has data for (HRV and endurance only when some day has them).
export const measuresFor = (days) => MEASURES.filter((m) => !["hrv", "endu"].includes(m.id) || [...days.values()].some((d) => d[m.total] !== undefined));
export const hasDays = (days) => days.size > 0;

const firstOfMonth = (d, n) => { const t = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1 + n, 1)); return t.toISOString().slice(0, 10); };
const mondayOf = (d) => addDays(d, -((new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7));
export const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dm = (s) => Number(s.slice(8)) + " " + MON[Number(s.slice(5, 7)) - 1];
const fdate = (s) => DOW[new Date(s + "T00:00:00Z").getUTCDay()] + " " + dm(s);

// The days with a figure for the measure, from a to b (never after today).
const inRange = (days, m, a, b, today) => [...days.values()].filter((d) => d.day >= a && d.day <= b && d.day <= today && d[m.total] !== undefined).map((d) => d.day).sort();

// The bars of the chart: week and month = one per day; quarter = one per week (average of its days, labelled by month); year = one per month (average).
export function slotsOf(period, key) {
  const [a, b] = periodRange(key, period);
  const o = [];
  if (period === "week" || period === "month") {
    for (let d = a; d <= b; d = addDays(d, 1)) o.push({ l: period === "week" ? DOW[new Date(d + "T00:00:00Z").getUTCDay()] : String(Number(d.slice(8))), from: d, to: d, full: fdate(d), avg: false });
    return o;
  }
  if (period === "quarter") {
    let last = "";
    for (let m = mondayOf(a); m <= b; m = addDays(m, 7)) {
      const from = m < a ? a : m, to = addDays(m, 6) > b ? b : addDays(m, 6), mm = from.slice(5, 7), mk = mm !== last;
      last = mm;
      o.push({ l: mk ? MON[Number(mm) - 1] : "", mk, from, to, full: "Week of " + dm(from), avg: true });
    }
    return o;
  }
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  for (let i = 0; i < 12; i++) { const f = firstOfMonth(a, i); o.push({ l: MON[i], from: f, to: addDays(firstOfMonth(a, i + 1), -1), full: names[i], avg: true }); }
  return o;
}

// Everything the screen shows for one measure in one period.
//   { m, all (the days with a figure), avg, tot, ses, pct, best, low, latest, prevAvg, prevFrom, prevTo, items: [{ l, mk, full, avg, a, b, n }], met (days at or over the target) }
// For a bar chart a = the part in sessions, b = the rest (a day's average for quarter and year bars); for a line a = the average of the days, n = number of days.
export function dailyView(days, measure, period, key, today, target = 0) {
  const m = MEASURES.find((x) => x.id === measure);
  const [a, b] = periodRange(key, period);
  const all = inRange(days, m, a, b, today);
  const val = (d) => days.get(d)[m.total], ses = (d) => (m.ses ? days.get(d)[m.ses] : 0);
  const tot = all.reduce((n, d) => n + val(d), 0), sesTot = all.reduce((n, d) => n + ses(d), 0);
  const best = all.reduce((x, d) => (x === null || val(d) > val(x) ? d : x), null), low = all.reduce((x, d) => (x === null || val(d) < val(x) ? d : x), null);
  // the same stretch of the period before: as many calendar days from its start as have gone by in this one
  const pk = shiftKey(key, period, -1), [pa, pb] = periodRange(pk, period);
  const elapsed = Math.round((Date.parse((today < b ? today : b) + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
  const pTo = addDays(pa, Math.max(0, elapsed)) < pb ? addDays(pa, Math.max(0, elapsed)) : pb;
  const prev = all.length ? inRange(days, m, pa, pTo, today) : [];
  const prevAvg = prev.length ? prev.reduce((n, d) => n + val(d), 0) / prev.length : 0;
  const items = slotsOf(period, key).map((s) => {
    const vs = inRange(days, m, s.from, s.to, today), c = vs.length, t = vs.reduce((n, d) => n + val(d), 0), st = vs.reduce((n, d) => n + ses(d), 0);
    const f = (x) => (c ? (s.avg ? x / c : x) : 0);
    return m.line ? { ...s, a: c ? t / c : 0, b: 0, n: c } : { ...s, a: f(st), b: f(t - st), n: c };
  });
  return { m, all, tot, avg: all.length ? tot / all.length : 0, ses: sesTot, pct: tot ? Math.round((100 * sesTot) / tot) : 0, best, low, latest: all.length ? all[all.length - 1] : null,
    prevAvg, prevFrom: prev[0] ?? null, prevTo: prev.length ? prev[prev.length - 1] : null, items, met: target ? all.filter((d) => val(d) >= perDay(m.id, target)).length : 0, from: a, to: b };
}

// The Home tile: today (or the latest day with steps), the average a day over the Home period, and today's part in sessions.
export function homeSteps(days, period, key, today) {
  const v = dailyView(days, "steps", period === "all" ? "year" : period, period === "all" ? periodKey(today, "year") : key, today);
  const all = period === "all" ? [...days.values()].filter((d) => d.steps !== undefined && d.day <= today) : v.all.map((d) => days.get(d));
  const latest = [...days.values()].filter((d) => d.steps !== undefined && d.day <= today).sort((x, y) => (x.day < y.day ? 1 : -1))[0] ?? null;
  return { avg: all.length ? all.reduce((n, d) => n + d.steps, 0) / all.length : 0, latest };
}
