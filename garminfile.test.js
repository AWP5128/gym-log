import test from "node:test";
import assert from "node:assert/strict";
import { parseInflux, makeFile, readFile, seriesOf, stepsOver, climbOf, withExtras, dayOf, parseFieldKeys, findDayFields, dayRowsOf, buildDays, FILE_FORMAT, FILE_VERSION } from "./garminfile.js";

// What InfluxDB prints for `select * from ActivitySummary` with -precision rfc3339 -format json (invented numbers).
const COLS = ["time", "ActivityID", "Activity_ID", "activityName", "activityType", "averageHR", "calories", "distance", "elapsedDuration",
  "hrTimeInZone_1", "hrTimeInZone_2", "hrTimeInZone_3", "hrTimeInZone_4", "hrTimeInZone_5", "maxHR", "locationName"];
const row = (o) => COLS.map((c) => o[c] ?? null);
const influx = (values, name = "ActivitySummary") => JSON.stringify({ results: [{ statement_id: 0, series: [{ name, columns: COLS, values }] }] });
const STRENGTH = row({ time: "2026-11-22T10:47:00Z", ActivityID: 111, Activity_ID: 111, activityName: "Strength", activityType: "strength_training", averageHR: 97, calories: 356,
  distance: 0, elapsedDuration: 4349.7080078125, hrTimeInZone_1: 1800.0123, hrTimeInZone_2: 1100, hrTimeInZone_3: 100, hrTimeInZone_4: 0, hrTimeInZone_5: 0, maxHR: 142 });
const END = row({ time: "2026-11-22T11:59:29Z", ActivityID: 111, Activity_ID: 111, activityName: "END", activityType: "No Activity" });
const GOLF = row({ time: "2026-11-20T09:43:40Z", ActivityID: "222", activityName: "Some Golf", activityType: "golf", averageHR: 86, distance: 10774.669921875, elapsedDuration: 14357.125,
  hrTimeInZone_1: 4400, hrTimeInZone_2: 100, hrTimeInZone_3: 0, hrTimeInZone_4: 0, hrTimeInZone_5: 0, maxHR: 117 });

test("the database answer becomes activities: END rows dropped, numbers tidied, oldest first", () => {
  const r = parseInflux(influx([STRENGTH, END, GOLF]));
  assert.equal(r.skipped, 1);
  assert.deepEqual(r.activities, [
    { id: "222", type: "golf", name: "Some Golf", start: "2026-11-20T09:43:40.000Z", durationS: 14357.125, distanceM: 10774.67, avgHr: 86, maxHr: 117, zones: [4400, 100, 0, 0, 0] },
    { id: "111", type: "strength_training", name: "Strength", start: "2026-11-22T10:47:00.000Z", durationS: 4349.708, distanceM: 0, avgHr: 97, maxHr: 142, calories: 356, zones: [1800.012, 1100, 100, 0, 0] },
  ]);
});

test("an activity with no zone readings has no zones; an id falls back to Activity_ID, then to the start time", () => {
  const bare = row({ time: "2026-11-01T10:00:00Z", activityType: "walking" });
  const a = parseInflux(influx([bare])).activities[0];
  assert.deepEqual([a.id, "zones" in a], ["2026-11-01T10:00:00.000Z", false]);
  assert.equal(parseInflux(influx([row({ time: "2026-11-01T10:00:00Z", Activity_ID: 5, activityType: "walking" })])).activities[0].id, "5");
});

test("numbers as times are read as nanoseconds, milliseconds or seconds", () => {
  for (const t of [1763808420000000000, 1763808420000, 1763808420]) assert.equal(parseInflux(influx([row({ time: t, activityType: "golf" })])).activities[0].start, "2025-11-22T10:47:00.000Z");
});

test("an empty answer, an error and rubbish are told apart", () => {
  assert.deepEqual(parseInflux(JSON.stringify({ results: [{ statement_id: 0 }] })), { activities: [], skipped: 0 });
  assert.match(parseInflux(JSON.stringify({ results: [{ error: "database not found: GarminStats" }] })).error, /refused.*database not found/);
  assert.match(parseInflux("Failed to connect").error, /not readable/);
  assert.match(parseInflux(JSON.stringify({ results: [{ series: [{ name: "Other", columns: ["time", "x"], values: [] }] }] })).error, /ActivitySummary/);
});

test("the file round trips through makeFile and readFile", () => {
  const { activities } = parseInflux(influx([STRENGTH, GOLF]));
  const text = makeFile(activities, new Date("2026-11-24T08:00:00Z"));
  assert.equal(JSON.parse(text).format, FILE_FORMAT);
  assert.equal(JSON.parse(text).exported, "2026-11-24T08:00:00.000Z");
  assert.deepEqual(readFile(text), { activities, rejected: 0, days: [] });
});

test("the app refuses a file that is not ours, and counts activities that are not valid", () => {
  assert.match(readFile("nope").error, /could not be read/);
  assert.match(readFile(JSON.stringify({ activities: [] })).error, /not a Garmin file/);
  assert.match(readFile(JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION + 1, activities: [] })).error, /different version/);
  assert.match(readFile(JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION })).error, /no list/);
  const r = readFile(JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, activities: [
    { type: "golf", start: "2026-11-20T09:43:40Z", zones: [1, 2, 3] }, { type: "golf", start: "not a time" }, { start: "2026-11-20T09:43:40Z" }, null, "x"] }));
  assert.equal(r.rejected, 4);
  assert.deepEqual(r.activities, [{ id: "2026-11-20T09:43:40.000Z", type: "golf", start: "2026-11-20T09:43:40.000Z" }]);       // 3 zones is not 5: left out, not guessed
});

test("moving time and the place name come through, blank place names do not", () => {
  const cols = ["time", "activityType", "movingDuration", "locationName"];
  const j = (rows) => JSON.stringify({ results: [{ series: [{ name: "ActivitySummary", columns: cols, values: rows }] }] });
  const a = parseInflux(j([["2026-12-01T10:00:00Z", "walking", 3150.4, " Canal path "], ["2026-12-02T10:00:00Z", "walking", null, "  "]])).activities;
  assert.deepEqual([a[0].movingS, a[0].location, "location" in a[1], "movingS" in a[1]], [3150.4, "Canal path", false, false]);
});

test("steps, climb, moving time and place survive the file; junk in those fields is left out", () => {
  const text = makeFile([{ id: "1", type: "walking", start: "2026-12-01T10:00:00.000Z", steps: 5200, climbM: 34, movingS: 3150, location: "Canal path" }]);
  assert.deepEqual(readFile(text).activities[0], { id: "1", type: "walking", start: "2026-12-01T10:00:00.000Z", steps: 5200, climbM: 34, movingS: 3150, location: "Canal path" });
  const bad = readFile(JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, activities: [{ type: "walking", start: "2026-12-01T10:00:00Z", steps: "many", climbM: null, location: 5 }] }));
  assert.deepEqual(bad.activities, [{ id: "2026-12-01T10:00:00.000Z", type: "walking", start: "2026-12-01T10:00:00.000Z" }]);
});

test("seriesOf reads one field with its times, skips blanks, and tells errors apart", () => {
  const ans = (values) => JSON.stringify({ results: [{ series: [{ name: "StepsIntraday", columns: ["time", "StepsCount"], values }] }] });
  assert.deepEqual(seriesOf(ans([["2026-12-01T10:15:00Z", 40], ["2026-12-01T10:00:00Z", 100], ["2026-12-01T10:30:00Z", null]]), "StepsCount").points,
    [{ t: Date.parse("2026-12-01T10:00:00Z"), v: 100 }, { t: Date.parse("2026-12-01T10:15:00Z"), v: 40 }]);
  assert.deepEqual(seriesOf(JSON.stringify({ results: [{ statement_id: 0 }] }), "Altitude"), { points: [] });
  assert.match(seriesOf(ans([]), "Altitude").error, /no Altitude column/);
  assert.match(seriesOf(JSON.stringify({ results: [{ error: "boom" }] }), "x").error, /refused.*boom/);
  assert.match(seriesOf("Failed", "x").error, /not readable/);
});

test("steps over an activity: whole readings count in full, a reading it only partly covers counts for its share, none = undefined", () => {
  const T = (hm) => Date.parse("2026-12-01T" + hm + ":00Z");
  const pts = [["09:45", 300], ["10:00", 900], ["10:15", 600], ["10:30", 450], ["10:45", 50]].map(([hm, v]) => ({ t: T(hm), v }));
  assert.equal(stepsOver(pts, T("10:00"), T("10:30")), 1500);                       // two whole readings
  assert.equal(stepsOver(pts, T("10:07"), T("10:37")), Math.round(900 * 8 / 15 + 600 + 450 * 7 / 15));   // the first and last readings are shared
  assert.equal(stepsOver(pts, T("12:00"), T("12:30")), undefined);
  assert.equal(stepsOver([], T("10:00"), T("10:30")), undefined);
  assert.equal(stepsOver([{ t: T("10:00"), v: 80 }], T("10:00"), T("10:05")), Math.round(80 * 5 / 15));   // one reading: a 15 minute stretch is assumed
  assert.equal(stepsOver(pts, T("10:00"), T("10:30"), "end"), stepsOver(pts, T("10:15"), T("10:45")));   // a reading that ends at its time = the same numbers one stretch later
});

test("climb adds up the real rises only: a wobble is ignored, a hill is counted, a flat or short list is nothing or undefined", () => {
  const flat = Array.from({ length: 60 }, (_, i) => 100 + (i % 2 ? 0.8 : -0.8));
  assert.equal(climbOf(flat), 0);
  const hill = [...Array.from({ length: 40 }, (_, i) => 100 + i), ...Array.from({ length: 40 }, (_, i) => 139 - i)];      // up 39 m, down again
  assert.ok(Math.abs(climbOf(hill) - 39) <= 4, "got " + climbOf(hill));
  const twice = [...hill, ...hill];
  assert.ok(Math.abs(climbOf(twice) - 78) <= 8, "got " + climbOf(twice));
  assert.equal(climbOf([100, 100.5, 100, 100.5, 100, 100.5], 0, 0) > climbOf([100, 100.5, 100, 100.5, 100, 100.5]), true);   // no smoothing and no minimum counts every wobble
  assert.equal(climbOf(hill, 1, 1), climbOf(hill));                    // the settings in use: 1 m and three readings
  assert.ok(climbOf(hill, 3, 2) <= climbOf(hill));                     // the older, stricter settings never count more
  assert.equal(climbOf([100]), undefined);
  assert.equal(climbOf([]), undefined);
  assert.equal(climbOf([100, NaN, null, 104, 110]), climbOf([100, 104, 110]));
});

test("withExtras adds the two totals and leaves them off when there are no readings", () => {
  const a = { id: "9", type: "walking", start: "2026-12-01T10:00:00.000Z", durationS: 1800 };
  const pts = [{ t: Date.parse("2026-12-01T10:00:00Z"), v: 700 }, { t: Date.parse("2026-12-01T10:15:00Z"), v: 650 }];
  const alt = Array.from({ length: 30 }, (_, i) => ({ t: i, v: 50 + i }));
  assert.deepEqual(withExtras(a, pts, alt), { ...a, steps: 1350, climbM: climbOf(alt.map((p) => p.v)) });
  assert.deepEqual(withExtras(a, [], []), a);
});

// ---------- daily totals (step 138) ----------
const keysJson = (o) => JSON.stringify({ results: [{ series: Object.entries(o).map(([name, fs]) => ({ name, columns: ["fieldKey", "fieldType"], values: fs.map((f) => [f, "float"]) })) }] });
const answer = (cols, values) => JSON.stringify({ results: [{ series: [{ name: "x", columns: ["time", ...cols], values }] }] });

test("the day lines go in the file only when there are some, and come back sorted and checked", () => {
  const days = [{ day: "2026-12-02", steps: 5000 }, { day: "2026-12-01", steps: 4000.4, hrv: 61 }];
  assert.ok(!("days" in JSON.parse(makeFile([]))));
  const r = readFile(makeFile([], new Date("2026-12-03T00:00:00Z"), days));
  assert.deepEqual(r.days.map((d) => d.day), ["2026-12-01", "2026-12-02"]);
  assert.equal(r.days[0].hrv, 61);
  assert.equal(r.rejected, 0);
  const bad = readFile(JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, activities: [], days: [{ day: "yesterday", steps: 1 }, { day: "2026-12-01" }, { day: "2026-12-01", steps: -5 }, null] }));
  assert.deepEqual(bad.days, []);
  assert.equal(bad.rejected, 4);
});

test("dayOf keeps real figures only", () => {
  assert.deepEqual(dayOf({ day: "2026-12-01", steps: 10, floors: "x", hrv: 0 }), { day: "2026-12-01", steps: 10, hrv: 0 });
  assert.equal(dayOf({ day: "2026-12-01" }), null);
});

test("the field keys are read, and each daily figure is found by its name", () => {
  const k = parseFieldKeys(keysJson({
    DailyStats: ["totalSteps", "totalDistanceMeters", "floorsAscended", "activeKilocalories", "restingHeartRate", "moderateIntensityMinutes", "vigorousIntensityMinutes"],
    SleepSummary: ["sleepTimeSeconds", "avgOvernightHrv"], EnduranceScore: ["enduranceScore"] }));
  const f = findDayFields(k);
  assert.deepEqual(f.steps, { measurement: "DailyStats", field: "totalSteps" });
  assert.deepEqual(f.hrv, { measurement: "SleepSummary", field: "avgOvernightHrv" });
  assert.deepEqual(f.endurance, { measurement: "EnduranceScore", field: "enduranceScore" });
  assert.equal(Object.keys(f).length, 9);
  const none = findDayFields(parseFieldKeys(keysJson({ DailyStats: ["totalSteps"] })));
  assert.deepEqual(Object.keys(none), ["steps"]);                      // a figure the database lacks is left out, not guessed
  assert.match(parseFieldKeys("nope").error, /not readable/);
  assert.match(parseFieldKeys(JSON.stringify({ results: [{ error: "bad" }] })).error, /refused/);
});

test("field keys are read when the database answers with one result per measurement", () => {
  // the shape `influx -format json -execute "SHOW FIELD KEYS"` really prints
  const one = (name, fields) => ({ series: [{ name, columns: ["fieldKey", "fieldType"], values: fields.map((f) => [f, "integer"]) }] });
  const k = parseFieldKeys(JSON.stringify({ results: [one("ActivityGPS", ["Altitude"]), one("DailyStats", ["totalSteps"]), one("SleepSummary", ["avgOvernightHrv"])] }));
  assert.deepEqual(Object.keys(findDayFields(k)), ["steps", "hrv"]);
  assert.match(parseFieldKeys(JSON.stringify({ results: [one("ActivityGPS", ["Altitude"]), { error: "bad" }] })).error, /refused/);
});

test("days are built from the answers: intensity counts vigorous minutes twice, and the last reading of a day wins", () => {
  const stats = dayRowsOf(answer(["totalSteps", "moderateIntensityMinutes", "vigorousIntensityMinutes"], [
    ["2026-12-01T00:00:00Z", 4000, 20, 5], ["2026-12-01T23:59:00Z", 4200, 20, 5], ["2026-12-02T00:00:00Z", 6000, null, null]]), ["totalSteps", "moderateIntensityMinutes", "vigorousIntensityMinutes"]);
  const sleep = dayRowsOf(answer(["avgOvernightHrv"], [["2026-12-01T06:00:00Z", 58.2]]), ["avgOvernightHrv"]);
  const days = buildDays([
    { name: "steps", field: "totalSteps", rows: stats.rows }, { name: "moderate", field: "moderateIntensityMinutes", rows: stats.rows },
    { name: "vigorous", field: "vigorousIntensityMinutes", rows: stats.rows }, { name: "hrv", field: "avgOvernightHrv", rows: sleep.rows }]);
  assert.deepEqual(days, [{ day: "2026-12-01", steps: 4200, intensityMin: 30, hrv: 58.2 }, { day: "2026-12-02", steps: 6000 }]);
  assert.deepEqual(dayRowsOf(JSON.stringify({ results: [{}] }), ["x"]), { rows: [] });
});
