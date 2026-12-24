// Step 79: the Garmin export file. The laptop script (garmin-export.mjs) asks the watch database (InfluxDB) for the activities and
// writes ONE file; the app reads that file (Backup > Import Garmin file). Pure, so it is tested. The file holds heart-rate data:
// its name starts gym-log- so git ignores it, and it must never be committed or shared.
//
//   { format: "gym-log-garmin", version: 1, exported: ISO, activities: [ activity ], days?: [ day ] }
//   activity = { id, type, name, start (ISO UTC), durationS, distanceM, avgHr, maxHr, calories, zones: [z1..z5 seconds],
//                steps, climbM, movingS, location }   (the last four are optional: step 131; older files simply do not have them)
//   day      = { day (YYYY-MM-DD), steps, distanceM, floors, activeKcal, intensityMin, restingHr, hrv, endurance }   (step 138: one line per day of the
//              watch's daily totals; every figure is optional and left out when the watch database has none; "days" is left out when there are none)
export const FILE_FORMAT = "gym-log-garmin";
export const FILE_VERSION = 1;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : undefined);
const str = (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
// InfluxDB gives times as text ("2026-11-22T10:47:00Z") when asked for rfc3339; a number is read as ns, ms or s by its size
const when = (t) => {
  const ms = typeof t === "number" ? (t > 1e17 ? t / 1e6 : t > 1e11 ? t : t * 1000) : Date.parse(t);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

// The text InfluxDB printed for `select * from ActivitySummary ...` (-format json) -> { activities, skipped } or { error }.
// The "END" rows (activityType "No Activity") that the fetcher writes after every activity are skipped.
export function parseInflux(text) {
  let j;
  try { j = JSON.parse(text); } catch { return { error: "The database answer was not readable (not JSON)." }; }
  const res = j?.results?.[0];
  if (j?.error || res?.error) return { error: "The database refused the question: " + String(j?.error ?? res.error).slice(0, 120) };
  const series = res?.series?.find((s) => s.name === "ActivitySummary") ?? res?.series?.[0];
  if (!series) return { activities: [], skipped: 0 };
  const col = Object.fromEntries(series.columns.map((c, i) => [c.toLowerCase(), i]));
  if (!("time" in col) || !("activitytype" in col)) return { error: "The answer has no activityType column: is this the ActivitySummary measurement?" };
  const activities = [];
  let skipped = 0;
  for (const row of series.values ?? []) {
    const get = (name) => row[col[name.toLowerCase()]];
    const type = get("activityType");
    const start = when(get("time"));
    if (typeof type !== "string" || type === "" || type === "No Activity" || !start) { skipped++; continue; }
    const zones = [1, 2, 3, 4, 5].map((n) => num(get("hrTimeInZone_" + n)));
    activities.push(clean({
      id: String(get("ActivityID") ?? get("Activity_ID") ?? start), type, name: typeof get("activityName") === "string" ? get("activityName") : undefined,
      start, durationS: num(get("elapsedDuration")), distanceM: num(get("distance")), avgHr: num(get("averageHR")), maxHr: num(get("maxHR")),
      calories: num(get("calories")), zones: zones.some((z) => z !== undefined) ? zones.map((z) => z ?? 0) : undefined,
      movingS: num(get("movingDuration")), location: str(get("locationName")),
    }));
  }
  return { activities: activities.sort((a, b) => (a.start < b.start ? -1 : 1)), skipped };
}

export const makeFile = (activities, now = new Date(), days = []) =>
  JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, exported: now.toISOString(), activities, ...(days.length ? { days } : {}) }, null, 1);

// The app reads the file: { activities } or { error } in plain words. Anything that is not a valid activity is counted, not guessed at.
export function readFile(text) {
  let j;
  try { j = JSON.parse(text); } catch { return { error: "That file is not a Garmin file from this app (it could not be read)." }; }
  if (j?.format !== FILE_FORMAT) return { error: "That file is not a Garmin file from this app." };
  if (j.version !== FILE_VERSION) return { error: "That Garmin file was made by a different version of the export script." };
  if (!Array.isArray(j.activities)) return { error: "That Garmin file has no list of activities." };
  const activities = [];
  let rejected = 0;
  const days = [];
  for (const d of Array.isArray(j.days) ? j.days : []) {
    const one = dayOf(d);
    if (one) days.push(one); else rejected++;
  }
  for (const a of j.activities) {
    const ok = a && typeof a === "object" && typeof a.type === "string" && a.type !== "" && typeof a.start === "string" && Number.isFinite(Date.parse(a.start));
    if (!ok) { rejected++; continue; }
    const zones = Array.isArray(a.zones) && a.zones.length === 5 && a.zones.every((z) => typeof z === "number" && Number.isFinite(z)) ? a.zones : undefined;
    activities.push(clean({
      id: String(a.id ?? new Date(a.start).toISOString()), type: a.type, name: typeof a.name === "string" ? a.name : undefined, start: new Date(a.start).toISOString(),
      durationS: num(a.durationS), distanceM: num(a.distanceM), avgHr: num(a.avgHr), maxHr: num(a.maxHr), calories: num(a.calories), zones,
      steps: num(a.steps), climbM: num(a.climbM), movingS: num(a.movingS), location: str(a.location),
    }));
  }
  return { activities, rejected, days: days.sort((a, b) => (a.day < b.day ? -1 : 1)) };
}

// ---------- Daily totals (step 138). One line per day: the watch's own day totals and readings, for the Daily report. ----------
export const DAY_FIELDS = ["steps", "distanceM", "floors", "activeKcal", "intensityMin", "restingHr", "hrv", "endurance"];
const isDay = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d));
// A day line from the file (or null): the day and the figures that are real numbers (never below zero, a rate above zero).
export function dayOf(d) {
  if (!d || typeof d !== "object" || !isDay(d.day)) return null;
  const pos = (v) => { const n = num(v); return n !== undefined && n >= 0 ? n : undefined; };
  const one = clean({ day: d.day, steps: pos(d.steps), distanceM: pos(d.distanceM), floors: pos(d.floors), activeKcal: pos(d.activeKcal),
    intensityMin: pos(d.intensityMin), restingHr: pos(d.restingHr), hrv: pos(d.hrv), endurance: pos(d.endurance) });
  return DAY_FIELDS.some((f) => one[f] !== undefined) ? one : null;
}

// What the database calls each figure: [measurement, [field names it may have, best first]]. The script asks the database which fields exist
// (SHOW FIELD KEYS) and takes the first match, so a name that is not there is left out instead of breaking the export.
export const DAY_SOURCES = {
  steps: ["DailyStats", ["totalSteps"]], distanceM: ["DailyStats", ["totalDistanceMeters"]], floors: ["DailyStats", ["floorsAscended"]],
  activeKcal: ["DailyStats", ["activeKilocalories"]], restingHr: ["DailyStats", ["restingHeartRate"]],
  moderate: ["DailyStats", ["moderateIntensityMinutes"]], vigorous: ["DailyStats", ["vigorousIntensityMinutes"]],
  hrv: ["SleepSummary", ["avgOvernightHrv", "averageOvernightHrv", "overnightHrv", "lastNightAvg", "avgHrv"]],
  endurance: [null, ["enduranceScore", "overallScore"]],      // null: any measurement that has such a field
};
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");

// The text of `SHOW FIELD KEYS` (-format json) -> { DailyStats: ["totalSteps", ...], ... } or { error }.
export function parseFieldKeys(text) {
  let j;
  try { j = JSON.parse(text); } catch { return { error: "The database answer was not readable (not JSON)." }; }
  const results = j?.results ?? [];
  const bad = j?.error ?? results.find((r) => r?.error)?.error;
  if (bad) return { error: "The database refused the question: " + String(bad).slice(0, 120) };
  const keys = {};
  // the database may answer with one result per measurement, so every result is read, not only the first
  for (const s of results.flatMap((r) => r?.series ?? [])) {
    const fi = (s.columns ?? []).indexOf("fieldKey");
    if (fi >= 0) keys[s.name] = (s.values ?? []).map((v) => v[fi]).filter((f) => typeof f === "string");
  }
  return keys;
}

// Which measurement and field holds each figure: { steps: { measurement, field }, ... } with only the ones found. A field is found by its name
// ignoring capitals, spaces and underscores. HRV may be any "hrv" field of SleepSummary; the endurance score any "enduranceScore" field anywhere.
export function findDayFields(keys) {
  const found = {};
  for (const [name, [measurement, candidates]] of Object.entries(DAY_SOURCES)) {
    const places = measurement ? [measurement] : Object.keys(keys);
    for (const m of places) {
      const have = keys[m] ?? [];
      const f = candidates.map((c) => have.find((h) => norm(h) === norm(c))).find(Boolean) ?? (name === "hrv" ? have.find((h) => norm(h).includes("hrv") && /avg|average|overnight|mean/.test(norm(h))) : undefined);
      if (f) { found[name] = { measurement: m, field: f }; break; }
    }
  }
  return found;
}

// The answer to `select <fields> from <measurement> where time >= ...` -> [{ day, [field]: value }] by the date of the reading's time.
export function dayRowsOf(text, fields) {
  let j;
  try { j = JSON.parse(text); } catch { return { error: "The database answer was not readable (not JSON)." }; }
  const res = j?.results?.[0];
  if (j?.error || res?.error) return { error: "The database refused the question: " + String(j?.error ?? res.error).slice(0, 120) };
  const series = res?.series?.[0];
  if (!series) return { rows: [] };
  const cols = series.columns.map((c) => c.toLowerCase());
  const ti = cols.indexOf("time");
  if (ti < 0) return { error: "The answer has no time column." };
  const rows = [];
  for (const row of series.values ?? []) {
    const t = when(row[ti]);
    if (!t) continue;
    const out = { day: t.slice(0, 10) };
    for (const f of fields) { const v = row[cols.indexOf(f.toLowerCase())]; if (typeof v === "number" && Number.isFinite(v)) out[f] = v; }
    rows.push(out);
  }
  return { rows };
}

// All the figures of each day from the answers about each measurement: parts = [{ name (a key of DAY_SOURCES), field, rows (dayRowsOf) }].
// Intensity minutes follow Garmin's rule: moderate minutes plus vigorous minutes counted twice. Days with no figure at all are left out.
// When a day has several readings the last one counts.
export function buildDays(parts) {
  const by = new Map();
  for (const p of parts) {
    for (const r of p.rows) {
      if (r[p.field] === undefined) continue;
      by.set(r.day, { ...(by.get(r.day) ?? {}), [p.name]: r[p.field] });
    }
  }
  const days = [];
  for (const [day, v] of [...by].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const intensityMin = v.moderate !== undefined || v.vigorous !== undefined ? (v.moderate ?? 0) + 2 * (v.vigorous ?? 0) : undefined;
    const one = dayOf({ day, ...v, intensityMin });
    if (one) days.push(one);
  }
  return days;
}

// ---------- Steps and climb (step 131). The laptop script asks the watch database for the steps and the GPS heights of each activity;
// these pure helpers turn the answers into the two numbers. Nothing is guessed: no readings gives "undefined", never 0.

// The text InfluxDB printed for `select "<field>" from ...` (-format json) -> { points: [{ t (ms), v }] } or { error }. Blank readings are skipped.
export function seriesOf(textIn, field) {
  let j;
  try { j = JSON.parse(textIn); } catch { return { error: "The database answer was not readable (not JSON)." }; }
  const res = j?.results?.[0];
  if (j?.error || res?.error) return { error: "The database refused the question: " + String(j?.error ?? res.error).slice(0, 120) };
  const series = res?.series?.[0];
  if (!series) return { points: [] };
  const cols = series.columns.map((c) => c.toLowerCase());
  const ti = cols.indexOf("time");
  const vi = cols.indexOf(field.toLowerCase());
  if (ti < 0 || vi < 0) return { error: "The answer has no " + field + " column." };
  const points = [];
  for (const row of series.values ?? []) {
    const t = Date.parse(when(row[ti]) ?? "");
    const v = row[vi];
    if (Number.isFinite(t) && typeof v === "number" && Number.isFinite(v)) points.push({ t, v });
  }
  return { points: points.sort((a, b) => a.t - b.t) };
}

// Steps between startMs and endMs from the day's step readings. Each reading is the steps in one short stretch that starts at its
// time (15 minutes on the watch); a stretch the activity only partly covers counts for the part it covers. Nothing to go on = undefined.
// `at` says where a reading's time sits: "start" (the default) = the stretch begins at the time, "end" = the stretch ends at the time
// (only the probe in garmin-export.mjs tries "end", to find out which one the watch database uses).
export function stepsOver(points, startMs, endMs, at = "start") {
  if (!points?.length || !(endMs > startMs)) return undefined;
  const gaps = points.slice(1).map((p, i) => p.t - points[i].t).filter((g) => g > 0);
  const bucket = Math.min(3600000, Math.max(60000, gaps.length ? Math.min(...gaps) : 900000));
  let n = 0;
  let any = false;
  for (const p of points) {
    const from = at === "end" ? p.t - bucket : p.t;
    const overlap = Math.min(from + bucket, endMs) - Math.max(from, startMs);
    if (overlap > 0) { n += p.v * Math.min(1, overlap / bucket); any = true; }
  }
  return any ? Math.round(n) : undefined;
}

// Metres climbed, from the GPS heights in order. The heights are smoothed (3 readings) and a rise only counts once it is at least
// `min` (1) metre above the last low point, so a wobbling reading is not added up as climbing. These two settings came closest to
// Garmin Connect on a walk (18 m against 19 m) and a round of golf (99 m against 102 m), checked with the probe on 20 Dec. Fewer than two readings = undefined.
// `half` is the smoothing: 1 = three readings, 2 = five, 0 = none (the probe in garmin-export.mjs tries them all).
export function climbOf(heights, min = 1, half = 1) {
  const h = (heights ?? []).filter((v) => typeof v === "number" && Number.isFinite(v));
  if (h.length < 2) return undefined;
  const sm = h.map((_, i) => { const w = h.slice(Math.max(0, i - half), i + half + 1); return w.reduce((a, b) => a + b, 0) / w.length; });
  let ref = sm[0];
  let gain = 0;
  for (const v of sm) {
    if (v - ref >= min) { gain += v - ref; ref = v; }
    else if (ref - v >= min) ref = v;
  }
  return Math.round(gain);
}

// An activity with its steps and climb added (left off when there is no reading).
export function withExtras(a, stepPoints, altPoints) {
  const t0 = Date.parse(a.start);
  const t1 = t0 + (a.durationS ?? 0) * 1000;
  return clean({ ...a, steps: stepsOver(stepPoints, t0, t1), climbM: climbOf((altPoints ?? []).map((p) => p.v)) });
}
