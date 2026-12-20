// Step 79: the Garmin export file. The laptop script (garmin-export.mjs) asks the watch database (InfluxDB) for the activities and
// writes ONE file; the app reads that file (Backup > Import Garmin file). Pure, so it is tested. The file holds heart-rate data:
// its name starts gym-log- so git ignores it, and it must never be committed or shared.
//
//   { format: "gym-log-garmin", version: 1, exported: ISO, activities: [ activity ] }
//   activity = { id, type, name, start (ISO UTC), durationS, distanceM, avgHr, maxHr, calories, zones: [z1..z5 seconds],
//                steps, climbM, movingS, location }   (the last four are optional: step 131; older files simply do not have them)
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

export const makeFile = (activities, now = new Date()) => JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, exported: now.toISOString(), activities }, null, 1);

// The app reads the file: { activities } or { error } in plain words. Anything that is not a valid activity is counted, not guessed at.
export function readFile(text) {
  let j;
  try { j = JSON.parse(text); } catch { return { error: "That file is not a Garmin file from this app (it could not be read)." }; }
  if (j?.format !== FILE_FORMAT) return { error: "That file is not a Garmin file from this app." };
  if (j.version !== FILE_VERSION) return { error: "That Garmin file was made by a different version of the export script." };
  if (!Array.isArray(j.activities)) return { error: "That Garmin file has no list of activities." };
  const activities = [];
  let rejected = 0;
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
  return { activities, rejected };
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
