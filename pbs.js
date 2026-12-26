// Personal bests, worked out ONE way for every screen (Awp, 2-3 Dec 2026). Pure (no browser calls) so it can be tested.
// Nothing is stored: every figure is calculated from the saved tables each time.
//
// What a personal best (a "record") is:
//   machines   (stack and plate-loaded)   the heaviest weight in a day, and the heaviest set (weight x reps) in a day; kept for each gym
//   weights    (dumbbells and barbells)    the same two records, compared across all gyms
//   bodyweight (nothing added)             the most reps in one set, and the most reps in one day (the session)
//   cardio     (cross trainer, bike, ...)  the best speed (km/h) and the best average watts in a day, for each gym
//   walking    (from the watch)            the longest walk (km) and the best speed (km/h) in a day, outdoors, no gym
// A single limb exercise is a different exercise: its records are kept apart from the same machine's two-limb ones.
// A day that beats both records of an exercise counts as two records. The first day ever of a series is a start line, not a record,
// and typed-in bests are left out. Weights are compared in kg (a lb set is converted).
import { convert } from "./gym.js";
import { ukDay, periodKey, periodRange, periodLabel, CHILD } from "./reports.js";

export const PB_CATS = [["machine", "Machine"], ["weights", "Weights"], ["body", "Bodyweight"], ["cardio", "Cardio"]];
// The kinds of record, in the order they are shown, with their names, units and what they are for.
export const PB_KINDS = {
  weight: { name: "Weight", unit: "kg" }, total: { name: "Set volume", unit: "kg" },
  setreps: { name: "Set", unit: "reps" }, sessreps: { name: "Session", unit: "reps" },
  speed: { name: "Speed", unit: "km/h" }, watts: { name: "Watts", unit: "W" }, dist: { name: "Distance", unit: "km" },
};
const CAT_OF_EQUIPMENT = { stack: "machine", plate: "machine", dumbbell: "weights", barbell: "weights", bodyweight: "body", cardio: "cardio" };

const round4 = (n) => Math.round(n * 10000) / 10000;
const localDay = (t) => { const d = new Date(t); const p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); };
const isLimb = (s) => s.repsLeft !== undefined && s.repsLeft !== null;
const finite = (n) => Number.isFinite(n);

// A series from its points [{ d, v, ...extra }] (one per day): the first day is the start line, every later day above the best so far is a record.
function series(kind, pts) {
  const sorted = pts.filter((p) => finite(p.v) && p.v > 0).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  if (!sorted.length) return null;
  let best = sorted[0].v;
  const recs = [];
  for (const p of sorted.slice(1)) if (p.v > best + 1e-9) { recs.push({ ...p, prev: best }); best = p.v; }
  return { kind, name: PB_KINDS[kind].name, unit: PB_KINDS[kind].unit, pts: sorted, recs, best };
}
const maxBy = (list, f) => list.reduce((a, b) => (f(b) > f(a) ? b : a));

// Every group of records: one per machine and gym, one per weight exercise, one per bodyweight exercise, one per cardio machine and gym,
// and walking. A group: { id, exerciseId, name, cat, gymId (null when shared by every gym), gymName, limb, walk, series: [{ kind, name, unit, pts, recs, best }] }
export function pbGroups(db) {
  const t = db.tables;
  const gymNames = new Map((t.gym ?? []).map((g) => [g.id, g.name]));
  const names = new Map(t.exercise.map((e) => [e.id, e.name]));
  const workoutDate = new Map(t.workout.map((w) => [w.id, w.date]));
  const wtype = new Map(t.workout_type.map((r) => [r.id, workoutDate.get(r.workoutId)]));
  const wex = new Map(t.workout_exercise.map((r) => [r.id, { date: wtype.get(r.workoutTypeId), distance: r.distance, watts: r.watts }]));
  const equipment = new Map();
  for (const r of t.gym_equipment) if (r.exerciseId !== null && r.exerciseId !== undefined) equipment.set(r.gymId + "\u0000" + r.exerciseId, r);

  const buckets = new Map();   // group id -> { meta, days: Map(day -> [sets]) }
  const into = (id, meta, day, item) => {
    const b = buckets.get(id) ?? { meta, days: new Map() };
    buckets.set(id, b);
    b.days.set(day, [...(b.days.get(day) ?? []), item]);
  };

  for (const s of t.logged_set) {
    if (s.manual || s.isInterval) continue;   // circuit intervals are never personal bests (step 144)
    const eq = equipment.get(s.gymId + "\u0000" + s.exerciseId);
    const isCardio = s.minutes !== undefined && s.minutes !== null && !finite(s.weight);
    const cat = isCardio ? "cardio" : CAT_OF_EQUIPMENT[eq?.equipmentTypeId] ?? "machine";
    const link = wex.get(s.workoutExerciseId);
    const day = link?.date ?? localDay(s.time);
    const name = names.get(s.exerciseId) ?? eq?.name ?? s.exerciseId;
    const gym = cat === "machine" || cat === "cardio" ? s.gymId ?? null : null;
    const limb = isLimb(s);
    const id = [s.exerciseId, gym ?? "*", limb ? "L" : "B"].join("|");
    const meta = { id, exerciseId: s.exerciseId, name, cat, gymId: gym, gymName: gym ? gymNames.get(gym) ?? gym : null, limb, walk: false };
    if (isCardio) {
      const distance = finite(link?.distance) ? link.distance : s.distance, watts = finite(link?.watts) ? link.watts : s.watts;
      into(id, meta, day, { minutes: s.minutes, distance, watts });
    } else if (cat === "body") {
      if (finite(s.reps) && s.reps > 0) into(id, meta, day, { reps: s.reps });
    } else if (finite(s.weight) && finite(s.reps) && s.weight > 0) {
      into(id, meta, day, { kg: round4(convert(s.weight, s.unit ?? eq?.unit ?? "kg", "kg")), reps: s.reps });
    }
  }

  const groups = [];
  for (const { meta, days } of buckets.values()) {
    const rows = [...days.entries()].map(([d, sets]) => ({ d, sets }));
    let list;
    if (meta.cat === "body") {
      list = [series("setreps", rows.map(({ d, sets }) => ({ d, v: Math.max(...sets.map((x) => x.reps)) }))),
        series("sessreps", rows.map(({ d, sets }) => ({ d, v: sets.reduce((n, x) => n + x.reps, 0) })))];
    } else if (meta.cat === "cardio") {
      const speed = (x) => (x.distance > 0 && x.minutes > 0 ? round4(x.distance / 1000 / (x.minutes / 60)) : null);
      list = [series("speed", rows.map(({ d, sets }) => ({ d, v: Math.max(0, ...sets.map((x) => speed(x) ?? 0)) }))),
        series("watts", rows.map(({ d, sets }) => ({ d, v: Math.max(0, ...sets.map((x) => (x.watts > 0 ? x.watts : 0))) })))];
    } else {
      list = [series("weight", rows.map(({ d, sets }) => ({ d, v: Math.max(...sets.map((x) => x.kg)) }))),
        series("total", rows.map(({ d, sets }) => { const top = maxBy(sets, (x) => x.kg * x.reps); return { d, v: round4(top.kg * top.reps), kg: top.kg, reps: top.reps }; }))];
    }
    list = list.filter(Boolean);
    if (list.length) groups.push({ ...meta, series: list });
  }

  const walks = new Map();   // day -> { dist, speed }
  for (const g of t.garmin_activity) {
    if (g.activityType !== "walking" || !g.start || !(g.distanceM > 0) || !(g.durationS > 0)) continue;
    const d = ukDay(g.start);
    const w = walks.get(d) ?? { dist: 0, speed: 0 };
    w.dist = Math.max(w.dist, round4(g.distanceM / 1000));
    w.speed = Math.max(w.speed, round4(g.distanceM / 1000 / (g.durationS / 3600)));
    walks.set(d, w);
  }
  if (walks.size) {
    const rows = [...walks.entries()];
    const list = [series("dist", rows.map(([d, w]) => ({ d, v: w.dist }))), series("speed", rows.map(([d, w]) => ({ d, v: w.speed })))].filter(Boolean);
    groups.push({ id: "walking", exerciseId: "walking", name: "Walking", cat: "cardio", gymId: null, gymName: null, limb: false, walk: true, series: list });
  }
  return groups.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.gymName ?? "").localeCompare(b.gymName ?? ""));
}

// The records between two days (YYYY-MM-DD, inclusive), newest first: [{ group, series, kind, d, v, prev, kg?, reps? }].
// gym limits machines and cardio machines to one gym (weights, bodyweight and walking belong to every gym).
export function pbRecords(groups, from, to, gym = null) {
  const out = [];
  for (const g of groups) {
    if (gym && g.gymId && g.gymId !== gym) continue;
    for (const s of g.series) for (const r of s.recs) if (r.d >= from && r.d <= to) out.push({ group: g, series: s, kind: s.kind, ...r });
  }
  return out.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
}

// How many records there are in a period, for every gym (what Home shows).
export const pbCount = (db, from, to) => pbRecords(pbGroups(db), from, to).length;

// The first day with anything in it (null when there is none), over all the groups.
export function pbFirstDay(groups) {
  let first = null;
  for (const g of groups) for (const s of g.series) if (s.pts.length && (first === null || s.pts[0].d < first)) first = s.pts[0].d;
  return first;
}

// The slots of a chart for a period: [{ key, label, short, from, to }] (a week by day, a month by week, a quarter or year by month, All by year).
// A week that sticks out of the period only counts the days inside it.
export function pbBuckets(period, key, first, today) {
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const utc = (d) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd); };
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const days = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
  if (period === "all") {
    const from = Number((first ?? today).slice(0, 4)), to = Number(today.slice(0, 4));
    return Array.from({ length: to - from + 1 }, (_, i) => ({ key: String(from + i), label: String(from + i), short: String(from + i), from: from + i + "-01-01", to: from + i + "-12-31" }));
  }
  const [from, to] = periodRange(key, period);
  const child = CHILD[period];
  const keys = [];
  for (let t = utc(from); t <= utc(to); t += 86400000) {
    const k = periodKey(day(t), child);
    if (keys[keys.length - 1] !== k) keys.push(k);
  }
  return keys.map((k) => {
    const [a, b] = periodRange(k, child);
    const start = a < from ? from : a;
    const short = child === "day" ? days[new Date(utc(k)).getUTCDay()] : child === "week" ? periodLabel(start, "day").slice(4) : months[Number(k.slice(5, 7)) - 1];
    return { key: k, label: periodLabel(k, child), short, from: start, to: b > to ? to : b };
  });
}

// ---------- Text and chart values ----------
const oneDp = (n) => Math.round(n * 10) / 10;
export const LB_PER_KG = 1 / 0.45359237;
// Weights are held in kg; shown pounds first with kilos in brackets: "100 lb (45.4 kg)".
// `unit` is the app's units setting (step 136): "metric" puts kilos first ("45.4 kg (100 lb)"), "imperial" pounds first; left out = pounds first (the cards on the logging screens).
export const kgText = (kg, short = false, unit) => (unit === "metric"
  ? oneDp(kg).toLocaleString("en-GB") + " kg" + (short ? "" : " (" + oneDp(kg * LB_PER_KG).toLocaleString("en-GB") + " lb)")
  : oneDp(kg * LB_PER_KG).toLocaleString("en-GB") + " lb" + (short ? "" : " (" + oneDp(kg).toLocaleString("en-GB") + " kg)"));
// A record's value as text; short leaves out the bracket.
export function recordText(kind, v, short = false, unit) {
  if (kind === "weight" || kind === "total") return kgText(v, short, unit);
  if (kind === "setreps" || kind === "sessreps") return v + (v === 1 ? " rep" : " reps");
  if (kind === "speed" && unit === "imperial") return oneDp(v * 0.621371) + " mph" + (short ? "" : " (" + oneDp(v) + " km/h)");
  if (kind === "dist" && unit === "imperial") return oneDp(v * 0.621371) + " mi" + (short ? "" : " (" + oneDp(v) + " km)");
  if (kind === "speed") return oneDp(v) + " km/h" + (short ? "" : " (" + oneDp(v * 0.621371) + " mph)");
  if (kind === "dist") return oneDp(v) + " km" + (short ? "" : " (" + oneDp(v * 0.621371) + " mi)");
  return Math.round(v) + " W";
}
// The number a chart draws, in the chosen units: weights in kilos (metric) or pounds (imperial, and when left out), speeds and distances in miles when imperial.
export const chartValue = (kind, v, unit) => (kind === "weight" || kind === "total" ? (unit === "metric" ? v : v * LB_PER_KG) : unit === "imperial" && (kind === "speed" || kind === "dist") ? v * 0.621371 : v);

// One exercise done at several gyms as a single group for comparing: each kind's records from every gym (newest last), each marked with its gym.
export function mergeGroups(groups) {
  if (groups.length === 1) return groups[0];
  const order = Object.keys(PB_KINDS);
  const kinds = [...new Set(groups.flatMap((g) => g.series.map((s) => s.kind)))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const series = kinds.map((k) => {
    const parts = groups.flatMap((g) => g.series.filter((s) => s.kind === k).map((s) => ({ g, s })));
    return { kind: k, name: PB_KINDS[k].name, unit: PB_KINDS[k].unit, pts: [], best: Math.max(...parts.map((p) => p.s.best)),
      recs: parts.flatMap(({ g, s }) => s.recs.map((r) => ({ ...r, gymName: g.gymName }))).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0)) };
  });
  const first = groups[0];
  return { id: first.exerciseId + "|*|" + (first.limb ? "L" : "B"), exerciseId: first.exerciseId, name: first.name, cat: first.cat, gymId: null, gymName: null, limb: first.limb, walk: first.walk, merged: true, series };
}

// The best record of a series inside a slot of a chart ({ ...record, n: how many records fell in the slot }), or null.
export function slotBest(s, slot) {
  const rs = s.recs.filter((r) => r.d >= slot.from && r.d <= slot.to);
  return rs.length ? { ...rs.reduce((a, b) => (b.v > a.v ? b : a)), n: rs.length } : null;
}

// ---------- The logging card ----------
// The card shows the same records as the Personal bests screen. A machine or cardio machine shows this gym's records; weights show the best
// across all gyms; a single limb set has its own records. A typed-in best (manual, in the exercise's unit) is a floor for weight and set.
export const CARD_NAMES = { weight: "Weight", total: "Set", setreps: "Reps in a set", sessreps: "Reps in a session", speed: "Speed", watts: "Watts" };
const NEW_NAMES = { weight: "weight", total: "set", setreps: "reps in a set", sessreps: "reps in a session", speed: "speed", watts: "watts" };

// The group of records an exercise logs into at a gym (null when it has none yet).
export const pbCardGroup = (groups, exerciseId, gymId, limb = false) =>
  groups.find((g) => !g.walk && g.exerciseId === exerciseId && g.limb === limb && (g.gymId === null || g.gymId === gymId)) ?? null;

const manualKg = (manual, unit) => (manual && finite(manual.weight) && manual.weight > 0 ? round4(convert(manual.weight, unit ?? "kg", "kg")) : null);
const bestPt = (s) => s.pts.find((p) => p.v === s.best) ?? s.pts[s.pts.length - 1];

// The lines of bests for the card: [{ kind, name, text }], in the order of the screen. showWatts false leaves watts out.
export function cardBests(group, manual = null, unit = "kg", showWatts = true) {
  const mk = manualKg(manual, unit);
  const lines = [];
  const kinds = group ? group.series.map((s) => s.kind) : mk !== null ? ["weight", "total"] : [];
  for (const kind of kinds) {
    const s = group?.series.find((x) => x.kind === kind);
    if (kind === "watts" && !showWatts) continue;
    let text;
    if (kind === "weight") text = kgText(Math.max(s?.best ?? 0, mk ?? 0));
    else if (kind === "total") {
      const pt = s ? bestPt(s) : null;
      const mv = mk !== null ? mk * (manual.reps ?? 0) : 0;
      text = pt && pt.v >= mv ? kgText(pt.kg, true) + " x " + pt.reps : mk !== null ? kgText(mk, true) + (manual.reps > 0 ? " x " + manual.reps : "") : "";
    } else text = recordText(kind, s.best);
    if (text) lines.push({ kind, name: CARD_NAMES[kind], text });
  }
  return lines;
}

// Which records a set (or cardio entry) beats, judged BEFORE it is saved: the kinds, e.g. ["weight", "total"]. candidate is { kg, reps } for
// weights, { reps } for bodyweight and { speed, watts } for cardio; today is the day (YYYY-MM-DD). The first day ever of a series is a start line,
// not a record (a typed-in best counts as an earlier day for weight and set).
export function newBests(group, candidate, today, manual = null, unit = "kg") {
  const mk = manualKg(manual, unit);
  const series = group ? group.series : mk !== null ? [{ kind: "weight", pts: [] }, { kind: "total", pts: [] }] : [];
  const out = [];
  for (const s of series) {
    const early = s.pts.filter((p) => p.d < today), all = s.pts;
    const top = (list) => Math.max(0, ...list.map((p) => p.v));
    const floor = s.kind === "weight" ? mk ?? 0 : s.kind === "total" ? (mk ?? 0) * (manual?.reps ?? 0) : 0;
    const hasPrior = early.length > 0 || ((s.kind === "weight" || s.kind === "total") && mk !== null);
    let value = null, before = 0;
    if (s.kind === "weight") { value = candidate.kg; before = Math.max(top(all), floor); }
    else if (s.kind === "total") { value = candidate.kg * candidate.reps; before = Math.max(top(all), floor); }
    else if (s.kind === "setreps") { value = candidate.reps; before = top(all); }
    else if (s.kind === "sessreps") { value = (all.find((p) => p.d === today)?.v ?? 0) + candidate.reps; before = top(early); }
    else if (s.kind === "speed") { value = candidate.speed; before = top(all); }
    else if (s.kind === "watts") { value = candidate.watts; before = top(all); }
    if (hasPrior && finite(value) && value > before + 1e-9) out.push(s.kind);
  }
  return out;
}

// "New best weight", "New best reps in a session": the lines shown after logging.
export const newBestLines = (kinds) => kinds.map((k) => "New best " + NEW_NAMES[k]);
export const localDayOf = localDay;
