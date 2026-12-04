// The four figures on the Home screen for one period (week, month, quarter or year), worked out from the saved tables each time:
//   strength    legs, arms and abs days (one per type per day as in the reports)
//   activities  every activity (strength, cardio, golf, walking), one per type per day
//   walkKm      walking distance from the watch
//   bests       personal best records set in the period, for every gym (pbs.js: two records per exercise, cardio and walking included)
// Weeks run Monday to Sunday, as in the reports.
import { viewReport, periodKey, periodRange, ukToday, ukDay, firstDay, REPORT_PERIODS, PERIOD_LABEL } from "./reports.js";
import { pbCount } from "./pbs.js";
import { typeName, whenText, lengthText } from "./garmin.js";

export const OVERVIEW_PERIODS = [...REPORT_PERIODS.map((p) => [p, PERIOD_LABEL[p]]), ["all", "All"]];
export const PERIOD_WORDS = { week: "this week", month: "this month", quarter: "this quarter", year: "this year", all: "all time" };
const STRENGTH = ["legs", "arms", "abs"];
const total = (acts, ids) => acts.filter(([id]) => !ids || ids.includes(id)).reduce((n, a) => n + a[2], 0);

export function overview(db, period = "month", today = ukToday()) {
  // All: every year from the first day with anything in it to today, added together.
  let acts, from, to;
  if (period === "all") {
    const first = firstDay(db) ?? today;
    from = first; to = today;
    const sums = new Map();
    for (let y = Number(first.slice(0, 4)); y <= Number(today.slice(0, 4)); y++)
      for (const [id, label, n] of viewReport(db, "year", periodKey(y + "-06-30", "year")).data.activities) sums.set(id, [id, label, (sums.get(id)?.[2] ?? 0) + n]);
    acts = [...sums.values()];
  } else {
    const key = periodKey(today, period);
    acts = viewReport(db, period, key).data.activities;
    [from, to] = periodRange(key, period);
  }
  const inRange = (t) => { const d = ukDay(t); return d >= from && d <= to; };
  const walkM = db.tables.garmin_activity.filter((g) => g.activityType === "walking" && g.start && inRange(g.start)).reduce((n, g) => n + (g.distanceM || 0), 0);
  return { strength: total(acts, STRENGTH), activities: total(acts), walkKm: walkM / 1000, bests: pbCount(db, from, to) };
}

// "45.7 km" and "28.4 mi" for a distance in kilometres.
export const kmText = (km) => (Math.round(km * 10) / 10) + " km";
export const miText = (km) => (Math.round(km * 0.621371 * 10) / 10) + " mi";

// ---------- The Activities list ----------
// The watch's activities, newest first, as lines of text: { id, kind, title, detail }. kind is golf, walking, cardio, strength or other.
const KIND_OF = { golf: "golf", walking: "walking", elliptical: "cardio", indoor_cycling: "cardio", indoor_rowing: "cardio", strength_training: "strength" };
export const ACTIVITY_KINDS = [["all", "All"], ["golf", "Golf"], ["walking", "Walks"], ["cardio", "Cardio"], ["strength", "Strength"]];

export function activityList(db, kind = "all", limit = 60) {
  const rows = db.tables.garmin_activity
    .filter((g) => g.start)
    .sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0))
    .map((g) => ({
      id: g.id, kind: KIND_OF[g.activityType] ?? "other", title: typeName(g.activityType),
      detail: [whenText(g.start), g.durationS > 0 ? lengthText(g.durationS) : "", g.distanceM > 0 ? kmText(g.distanceM / 1000) : "", g.avgHr > 0 ? "avg " + Math.round(g.avgHr) + " bpm" : ""].filter(Boolean).join(" \u00b7 "),
    }));
  const counts = Object.fromEntries(ACTIVITY_KINDS.map(([id]) => [id, id === "all" ? rows.length : rows.filter((r) => r.kind === id).length]));
  const shown = rows.filter((r) => kind === "all" || r.kind === kind);
  return { rows: shown.slice(0, limit), counts, more: Math.max(0, shown.length - limit) };
}
