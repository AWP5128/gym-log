// Step 79: Garmin export, on the laptop. Asks the watch database for the activities since a date and writes ONE file for the app.
//   node garmin-export.mjs                       activities since 2026-11-01   -> gym-log-garmin-<today>.json
//   node garmin-export.mjs --since 2026-11-15    only since that day
//   node garmin-export.mjs --out other-name.json (keep the name starting gym-log-: git then ignores it)
//   node garmin-export.mjs --dry                 writes NO file: lists each activity with its steps and climb so you can check them against Garmin Connect
//   node garmin-export.mjs --probe 2026-11-11   writes NO file: for each activity that day prints the raw step readings and height figures (no places) so the steps and climb formulas can be checked
//   node garmin-export.mjs --fields             writes NO file: shows which daily figures the watch database has (steps, floors, resting heart rate, HRV, endurance...) and which it does not
//   node garmin-export.mjs --no-days             leave the daily totals out of the file
//   node garmin-export.mjs --no-extras           skip the steps and climb (faster; the file then has heart rate only)
// Steps and climb (step 131) come from two more tables of the same database: StepsIntraday (steps through the day) and ActivityGPS (heights).
// Only the two totals go in the file, never the route.
// Daily totals (step 138): one line per day since the --since date (steps, distance, floors, active calories, intensity minutes, resting heart
// rate, HRV, endurance score) for the app's Daily report. The script asks the database which fields it has (SHOW FIELD KEYS) and leaves out
// any figure it cannot find. --dry lists the last 7 days to compare with Garmin Connect.
// Needs Docker Desktop running with the garmin-grafana containers (the one called influxdb). It only READS the watch database.
// The file holds heart-rate data: do not commit it, share it or put it anywhere public. Import it in the app (Backup > Import Garmin file).
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { parseInflux, makeFile, seriesOf, withExtras, stepsOver, climbOf, parseFieldKeys, findDayFields, dayRowsOf, buildDays, DAY_SOURCES } from "./garminfile.js";

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const since = opt("--since") ?? "2026-11-01";
const out = opt("--out") ?? `gym-log-garmin-${new Date().toISOString().slice(0, 10)}.json`;
if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) { console.log("--since must look like 2026-11-15"); process.exit(1); }
if (!out.startsWith("gym-log-")) { console.log("The file name must start with gym-log- (so git ignores it)."); process.exit(1); }

const probe = opt("--probe");
const dry = args.includes("--dry");
const extras = !args.includes("--no-extras");
if (probe !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(probe)) { console.log("--probe must look like 2026-11-11"); process.exit(1); }
const wantDays = !args.includes("--no-days");
const fieldsOnly = args.includes("--fields");
const from = probe ?? since;
const question = `SELECT * FROM "ActivitySummary" WHERE time >= '${from}T00:00:00Z'` + (probe ? ` AND time < '${new Date(Date.parse(probe) + 86400000).toISOString().slice(0, 10)}T00:00:00Z'` : "");
const ask = (q) => spawnSync("docker", ["exec", "influxdb", "influx", "-database", "GarminStats", "-precision", "rfc3339", "-format", "json", "-execute", q],
  { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
// ---- daily totals ----
const dayFigures = () => {
  const k = ask("SHOW FIELD KEYS");
  if (k.error || k.status !== 0) return { error: "Could not ask the database which fields it has." };
  const keys = parseFieldKeys(k.stdout);
  if (keys.error) return { error: keys.error };
  if (!Object.keys(keys).length) return { error: "The database listed no fields at all." };
  const found = findDayFields(keys);
  const missing = Object.keys(DAY_SOURCES).filter((n) => !found[n]);
  return { keys, found, missing };
};
const showFields = (f) => {
  for (const [n, x] of Object.entries(f.found)) console.log(`  ${n.padEnd(11)} <- ${x.measurement}.${x.field}`);
  if (f.missing.length) console.log("  not found: " + f.missing.join(", ") + (f.missing.some((m) => m === "hrv" || m === "endurance") ? "  (the watch may not record HRV or an endurance score)" : ""));
};
if (fieldsOnly) {
  const f = dayFigures();
  if (f.error) { console.log(f.error); process.exit(1); }
  console.log("Daily figures found in the watch database:");
  showFields(f);
  // the measurements that mention sleep, hrv or endurance, in case a name is not one the script knows
  for (const [m, fs] of Object.entries(f.keys)) {
    const near = fs.filter((x) => /hrv|endurance|intensity|floor/i.test(x));
    if (near.length) console.log(`  ${m}: ${near.join(", ")}`);
  }
  console.log("No file written.");
  process.exit(0);
}
const r = ask(question);
if (r.error || r.status !== 0) {
  console.log("Could not read the watch database. Is Docker Desktop running, with the influxdb container up?");
  console.log((r.error?.message ?? r.stderr ?? "").toString().slice(0, 300));
  process.exit(1);
}
const got = parseInflux(r.stdout);
if (got.error) { console.log(got.error); process.exit(1); }
let activities = got.activities;
if (probe) {
  // What the watch database really holds around each activity of that day, to check the formulas against Garmin Connect. Heights and
  // step counts only: no latitude, longitude or heart rate is printed, so the output is safe to paste into the chat.
  const iso = (t) => new Date(t).toISOString();
  for (const a of activities) {
    const t0 = Date.parse(a.start), t1 = t0 + (a.durationS ?? 0) * 1000;
    console.log(`\n== ${a.type} ${a.name ?? ""}  start ${iso(t0)}  length ${Math.round(a.durationS ?? 0)} s  distance ${Math.round(a.distanceM ?? 0)} m`);
    const st = seriesOf(ask(`SELECT "StepsCount" FROM "StepsIntraday" WHERE time >= '${iso(t0 - 3600000)}' AND time <= '${iso(t1 + 3600000)}'`).stdout, "StepsCount");
    if (st.error) console.log("steps: " + st.error);
    else {
      console.log(`step readings (${st.points.length}), time = value:`);
      console.log(st.points.map((p) => iso(p.t).slice(11, 19) + "=" + p.v).join("  "));
      console.log(`steps if a reading is the stretch AFTER its time: ${stepsOver(st.points, t0, t1)}   BEFORE its time: ${stepsOver(st.points, t0, t1, "end")}`);
    }
    const gp = seriesOf(ask(`SELECT "Altitude" FROM "ActivityGPS" WHERE time >= '${iso(t0)}' AND time <= '${iso(t1)}'`).stdout, "Altitude");
    if (gp.error) console.log("heights: " + gp.error);
    else if (gp.points.length) {
      const hs = gp.points.map((p) => p.v), gaps = gp.points.slice(1).map((p, i) => Math.round((p.t - gp.points[i].t) / 1000));
      console.log(`heights: ${hs.length} readings, lowest ${Math.min(...hs).toFixed(1)} m, highest ${Math.max(...hs).toFixed(1)} m, seconds between readings: ${Math.min(...gaps)} to ${Math.max(...gaps)}`);
      console.log("climb by smoothing (readings) and smallest rise counted (m):");
      for (const half of [0, 1, 2]) console.log(`  smoothing ${half * 2 + 1}: ` + [0, 0.5, 1, 2, 3].map((m) => `${m} m -> ${climbOf(hs, m, half)}`).join("   "));
      console.log("first heights: " + hs.slice(0, 12).map((v) => v.toFixed(1)).join(" "));
    } else console.log("heights: none");
  }
  process.exit(0);
}
if (extras) {
  // the steps of the hour before (a step reading covers the stretch after its time) up to the end, and the heights during the activity
  const iso = (t) => new Date(t).toISOString();
  let noSteps = 0, noClimb = 0, failed = 0;
  activities = activities.map((a) => {
    const t0 = Date.parse(a.start), t1 = t0 + (a.durationS ?? 0) * 1000;
    const st = seriesOf(ask(`SELECT "StepsCount" FROM "StepsIntraday" WHERE time >= '${iso(t0 - 3600000)}' AND time <= '${iso(t1)}'`).stdout, "StepsCount");
    const gp = seriesOf(ask(`SELECT "Altitude" FROM "ActivityGPS" WHERE time >= '${iso(t0)}' AND time <= '${iso(t1)}'`).stdout, "Altitude");
    if (st.error || gp.error) { failed++; if (failed === 1) console.log("A steps or climb question failed: " + (st.error ?? gp.error)); }
    const x = withExtras(a, st.points, gp.points);
    if (x.steps === undefined) noSteps++;
    if (x.climbM === undefined) noClimb++;
    if (dry) {
      const day = a.start.slice(0, 10), mins = Math.round((a.durationS ?? 0) / 60);
      console.log(`${day} ${a.type.padEnd(18)} ${String(mins).padStart(4)} min  steps ${String(x.steps ?? "-").padStart(6)} (${st.points?.length ?? 0} readings)  climb ${String(x.climbM ?? "-").padStart(4)} m (${gp.points?.length ?? 0} GPS points)`);
      if (st.points?.length) console.log("     step readings: " + st.points.slice(0, 4).map((p) => iso(p.t).slice(11, 16) + "=" + p.v).join(", ") + (st.points.length > 4 ? ", ..." : ""));
    }
    return x;
  });
  console.log(`Steps found for ${activities.length - noSteps} of ${activities.length}, climb for ${activities.length - noClimb}.` + (failed ? ` ${failed} questions failed.` : ""));
}
let days = [];
if (wantDays) {
  const f = dayFigures();
  if (f.error) console.log("Daily totals left out: " + f.error);
  else {
    const parts = [];
    const byMeasurement = {};
    for (const [name, x] of Object.entries(f.found)) (byMeasurement[x.measurement] ??= []).push([name, x.field]);
    for (const [m, list] of Object.entries(byMeasurement)) {
      const fieldsText = list.map(([, field]) => `"${field}"`).join(", ");
      const d = dayRowsOf(ask(`SELECT ${fieldsText} FROM "${m}" WHERE time >= '${since}T00:00:00Z'`).stdout, list.map(([, field]) => field));
      if (d.error) { console.log(`Daily totals from ${m} left out: ${d.error}`); continue; }
      for (const [name, field] of list) parts.push({ name, field, rows: d.rows });
    }
    days = buildDays(parts);
    if (!days.length) console.log("WARNING: no daily totals at all since " + since + ". The file will have activities only.");
    console.log(`Daily totals for ${days.length} days. Found:`);
    showFields(f);
    if (dry) {
      console.log("Last 7 days (compare with Garmin Connect):");
      for (const d of days.slice(-7)) console.log("  " + d.day + "  " + Object.entries(d).filter(([k]) => k !== "day").map(([k, v]) => `${k} ${v}`).join(", "));
    }
  }
}
if (dry) { console.log("Dry run: no file written. Compare a few lines with Garmin Connect, then run again without --dry."); process.exit(0); }
writeFileSync(out, makeFile(activities, new Date(), days));
const count = {};
for (const a of activities) count[a.type] = (count[a.type] ?? 0) + 1;
console.log(`${activities.length} activities` + (days.length ? ` and ${days.length} days of daily totals` : "") + ` since ${since} written to ${out}`);
console.log(Object.entries(count).map(([t, n]) => `${t}: ${n}`).join(", "));
console.log("This file holds heart-rate data: keep it private, and do not commit it.");
