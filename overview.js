// The four figures on the Home screen for one period (week, month, quarter or year), worked out from the saved tables each time:
//   strength    legs, arms and abs days (one per type per day as in the reports)
//   activities  every activity (strength, cardio, golf, walking), one per type per day
//   walkKm      walking distance from the watch
//   bests       exercises that set a new personal best in the period: the heaviest weight, and for the same weight the most reps,
//               across all gyms (kg and lb compared in kg); the first set ever of an exercise is not a best; single limb sets,
//               typed-in bests and sets with no weight are left out
// Weeks run Monday to Sunday, as in the reports.
import { viewReport, periodKey, periodRange, ukToday, ukDay, REPORT_PERIODS, PERIOD_LABEL } from "./reports.js";
import { beats } from "./log.js";
import { convert } from "./gym.js";
import { typeName, whenText, lengthText } from "./garmin.js";

export const OVERVIEW_PERIODS = REPORT_PERIODS.map((p) => [p, PERIOD_LABEL[p]]);
export const PERIOD_WORDS = { week: "this week", month: "this month", quarter: "this quarter", year: "this year" };
const STRENGTH = ["legs", "arms", "abs"];
const total = (acts, ids) => acts.filter(([id]) => !ids || ids.includes(id)).reduce((n, a) => n + a[2], 0);

export function overview(db, period = "month", today = ukToday()) {
  const key = periodKey(today, period);
  const acts = viewReport(db, period, key).data.activities;
  const [from, to] = periodRange(key, period);
  const inRange = (t) => { const d = ukDay(t); return d >= from && d <= to; };
  const walkM = db.tables.garmin_activity.filter((g) => g.activityType === "walking" && g.start && inRange(g.start)).reduce((n, g) => n + (g.distanceM || 0), 0);
  const sets = db.tables.logged_set
    .filter((s) => !s.manual && Number.isFinite(s.weight) && Number.isFinite(s.reps) && (s.repsLeft === undefined || s.repsLeft === null))
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  const best = new Map();
  const hit = new Set();
  for (const s of sets) {
    const now = { weight: convert(s.weight, s.unit ?? "kg", "kg"), reps: s.reps };
    const before = best.get(s.exerciseId);
    if (!beats(now, before)) continue;
    best.set(s.exerciseId, now);
    if (before && inRange(s.time)) hit.add(s.exerciseId);
  }
  return { strength: total(acts, STRENGTH), activities: total(acts), walkKm: walkM / 1000, bests: hit.size };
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
