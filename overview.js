// The four figures on the Home screen, worked out from the saved tables each time (nothing is stored):
//   strength    legs, arms and abs days this week (Monday to Sunday), one per type per day as in the reports
//   activities  every activity this week (strength, cardio, golf, walking), one per type per day
//   walkKm      walking distance this month from the watch
//   bests       exercises that set a new personal best this month: the heaviest weight, and for the same weight the most reps,
//               across all gyms (kg and lb compared in kg); the first set ever of an exercise is not a best; single limb sets,
//               typed-in bests and sets with no weight are left out
import { viewReport, periodKey, periodRange, ukToday, ukDay } from "./reports.js";
import { beats } from "./log.js";
import { convert } from "./gym.js";

const STRENGTH = ["legs", "arms", "abs"];
const total = (acts, ids) => acts.filter(([id]) => !ids || ids.includes(id)).reduce((n, a) => n + a[2], 0);

export function overview(db, today = ukToday()) {
  const acts = viewReport(db, "week", periodKey(today, "week")).data.activities;
  const [from, to] = periodRange(periodKey(today, "month"), "month");
  const inMonth = (t) => { const d = ukDay(t); return d >= from && d <= to; };
  const walkM = db.tables.garmin_activity.filter((g) => g.activityType === "walking" && g.start && inMonth(g.start)).reduce((n, g) => n + (g.distanceM || 0), 0);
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
    if (before && inMonth(s.time)) hit.add(s.exerciseId);
  }
  return { strength: total(acts, STRENGTH), activities: total(acts), walkKm: walkM / 1000, bests: hit.size };
}

// "45.7 km" and "28.4 mi" for a distance in kilometres.
export const kmText = (km) => (Math.round(km * 10) / 10) + " km";
export const miText = (km) => (Math.round(km * 0.621371 * 10) / 10) + " mi";
