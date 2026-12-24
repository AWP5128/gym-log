// Step 140: the yearly fitness challenges. Pure (no browser calls), so it is tested.
// Seven tests, each with three levels (1 Standard, 2 Elite, 3 Pro). The tests and their fixed conditions live here; the levels
// are rows in the database, one set per person (challenge_level), so they can be changed. Every attempt is a row
// (challenge_attempt) with the level the person says they reached; no bodyweight or height is ever stored.
// Results are kept in one unit each: jump cm, reps, deadlift kg, carry metres, times seconds.
// A level's target is in the test's own measure: jump = cm ABOVE height, deadlift = times bodyweight, otherwise as the result.
import { rowsOf, rowOf, putRow, dropRows } from "./db.js";
import { KG_PER_LB } from "./gym.js";
import { newId } from "./circuits.js";

export const LEVEL_NAMES = ["Below", "Standard", "Elite", "Pro"];

const test = (id, name, short, kind, higher, targets, strict = [false, false, false]) => ({ id, name, short, kind, higher, targets, strict });
const PRO_STRICT = [false, false, true];      // Pro is "more than" or "under"
export const TESTS = [
  test("broad-jump", "Broad jump", "Jump", "jump", true, [0, 30.48, 60.96]),
  test("pull-ups", "Pull-ups", "Pull-ups", "reps", true, [10, 15, 20], PRO_STRICT),
  test("bench-press", "Bench press", "Bench", "bench", true, [10, 15, 20], PRO_STRICT),
  test("trap-bar-deadlift", "Trap bar deadlift", "Deadlift", "dead", true, [1.5, 1.75, 2]),
  test("farmers-carry", "Farmer's carry", "Carry", "carry", true, [53.34, 68.58, 76.2], PRO_STRICT),
  test("run-800m", "800 m run", "800 m", "time", false, [195, 180, 165], PRO_STRICT),
  test("plank", "Plank", "Plank", "time", true, [120, 150, 180]),
];
export const testOf = (id) => TESTS.find((t) => t.id === id) ?? null;
// The tests whose level follows from the result alone (no bodyweight or height needed).
const ABSOLUTE = new Set(["reps", "bench", "time"]);

// ---------- levels ----------
export const levelId = (personId, testId, level) => personId + ":" + testId + ":" + level;
export const defaultLevelRows = (personId) => TESTS.flatMap((t) => t.targets.map((target, i) =>
  ({ id: levelId(personId, t.id, i + 1), personId, testId: t.id, level: i + 1, target, strict: t.strict[i] })));

// Writes the person's level rows that are not there yet; a row already there is never changed. The same db when none was missing.
export function ensureLevels(db, personId) {
  return defaultLevelRows(personId).reduce((d, row) => (rowOf(d, "challenge_level", { id: row.id }) ? d : putRow(d, "challenge_level", row)), db);
}

// The three levels of one test for a person, in order; one not saved yet is the default.
export const levelsOf = (db, personId, testId) => defaultLevelRows(personId).filter((r) => r.testId === testId)
  .map((r) => rowOf(db, "challenge_level", { id: r.id }) ?? r);

// How far one tap of - or + moves a level, in the stored measure.
export function levelStep(testId, unit) {
  const imp = unit === "imperial";
  return { jump: imp ? 2.54 : 1, reps: 1, bench: 1, dead: 0.05, carry: imp ? 1.524 : 1, time: 5 }[testOf(testId).kind];
}
// Changes one target (never below zero; the "more than" or "under" stays as it is).
export function setTarget(db, personId, testId, level, target) {
  const row = levelsOf(db, personId, testId)[level - 1];
  if (!row || !Number.isFinite(target)) return db;
  return putRow(db, "challenge_level", { ...row, target: Math.max(0, Math.round(target * 10000) / 10000) });
}
// Back to the original targets. Only rows that differ are written; the same db when none does.
export function resetLevels(db, personId) {
  return defaultLevelRows(personId).reduce((d, row) => {
    const now = rowOf(d, "challenge_level", { id: row.id });
    return !now || (now.target === row.target && now.strict === row.strict) ? d : putRow(d, "challenge_level", row);
  }, db);
}

// How many of the seven tests reached Standard or better in a year.
export const standardCount = (attempts, year) => TESTS.filter((t) => bestOf(attempts, t.id, year)?.level > 0).length;

// ---------- words ----------
const oneDp = (v) => Math.round(v * 10) / 10;
export const clock = (s) => { const n = Math.round(s); return Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0"); };
const feetInches = (cm) => { const n = Math.round(cm / 2.54); return Math.floor(n / 12) + " ft " + (n % 12) + " in"; };

// A result as words, in "metric" or "imperial".
export function resultText(testId, v, unit) {
  const imp = unit === "imperial";
  switch (testOf(testId).kind) {
    case "jump": return imp ? feetInches(v) : Math.round(v) + " cm";
    case "reps": case "bench": return Math.round(v) + " reps";
    case "dead": return imp ? oneDp(v / KG_PER_LB) + " lb" : oneDp(v) + " kg";
    case "carry": return imp ? Math.round(v / 0.3048) + " ft" : oneDp(v) + " m";
    default: return clock(v);
  }
}

// What one level asks for, e.g. "height + 12 in", ">20 reps", "1.5x BW, 5 reps", ">250 ft at BW", "<2:45".
export function levelText(testId, row, unit) {
  const t = testOf(testId), x = row.target, imp = unit === "imperial";
  const sign = row.strict ? (t.higher ? ">" : "<") : "";
  switch (t.kind) {
    case "jump": return x ? "height " + sign + "+ " + Math.round(imp ? x / 2.54 : x) + (imp ? " in" : " cm") : sign + "your height";
    case "reps": return sign + x + " reps";
    case "bench": return sign + x + " reps at BW";
    case "dead": return sign + x + "x BW, 5 reps";
    case "carry": return sign + resultText(testId, x, unit) + " at BW";
    default: return sign + clock(x);
  }
}

// ---------- typed text to a stored figure ----------
// What was typed, as the stored figure (jump cm or inches, deadlift kg or lb, carry metres or feet, a time "m:ss" or seconds).
// null when it is not a sensible figure.
export function parseResult(testId, text, unit) {
  const t = testOf(testId), s = String(text ?? "").trim().replace(",", ".");
  if (!s) return null;
  if (t.kind === "time") {
    const m = /^(?:(\d+):([0-5]?\d(?:\.\d+)?)|(\d+(?:\.\d+)?))$/.exec(s);
    if (!m) return null;
    const secs = m[3] !== undefined ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
    return secs > 0 ? round2(secs) : null;
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s), imp = unit === "imperial";
  if (t.kind === "reps" || t.kind === "bench") return Number.isInteger(n) ? n : null;
  const factor = !imp ? 1 : t.kind === "jump" ? 2.54 : t.kind === "carry" ? 0.3048 : KG_PER_LB;
  return round2(n * factor);
}
const round2 = (v) => Math.round(v * 100) / 100;

// ---------- which level a result reaches ----------
const meets = (t, row, value, need) => {
  const v = round2(value), n = round2(need);
  return row.strict ? (t.higher ? v > n : v < n) : (t.higher ? v >= n : v <= n);
};
// 0 to 3 where it can be worked out, else null. The deadlift needs bodyweightKg and the broad jump heightCm (typed to help, never
// saved). The farmer's carry is always the person's call: the distance says nothing about the load carried.
export function suggestLevel(testId, levels, result, { bodyweightKg, heightCm } = {}) {
  const t = testOf(testId);
  if (!Number.isFinite(result)) return null;
  let need = (row) => row.target;
  if (t.kind === "dead") { if (!(bodyweightKg > 0)) return null; need = (row) => row.target * bodyweightKg; }
  else if (t.kind === "jump") { if (!(heightCm > 0)) return null; need = (row) => heightCm + row.target; }
  else if (!ABSOLUTE.has(t.kind)) return null;
  return levels.reduce((got, row) => (meets(t, row, result, need(row)) ? row.level : got), 0);
}

// ---------- attempts ----------
export const attemptsOf = (db, personId) => rowsOf(db, "challenge_attempt", { personId })
  .slice().sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
export const yearOf = (a) => a.day.slice(0, 4);
// Every year with an attempt, and this year.
export const yearsOf = (attempts, currentYear) => [...new Set([String(currentYear), ...attempts.map(yearOf)])].sort();

// The year's best attempt at a test: highest level, then best result (the earlier of two equals). null = not attempted.
export function bestOf(attempts, testId, year) {
  const t = testOf(testId);
  return attempts.filter((a) => a.testId === testId && yearOf(a) === String(year)).reduce((best, a) =>
    (!best || a.level > best.level || (a.level === best.level && (t.higher ? a.result > best.result : a.result < best.result)) ? a : best), null);
}

// Where an attempt sits on the 0 to 3 scale of the spider and the graphs (null = not attempted). The level the person gave is the
// floor; for pull-ups, bench reps, the 800 m and the plank the result places it part of the way to the next level.
export function scoreOf(testId, levels, attempt) {
  if (!attempt) return null;
  const t = testOf(testId), level = attempt.level, r = attempt.result;
  if (!ABSOLUTE.has(t.kind)) return level === 0 ? 0.3 : level;
  const [a, b, c] = levels.map((l) => l.target);
  const part = (x) => Math.max(0, Math.min(0.95, x));
  if (level >= 3) return 3;
  if (level === 0) return a > 0 && r > 0 ? part(t.higher ? r / a : a / r) * 0.9 : 0;
  const [from, to] = level === 1 ? [a, b] : [b, c];
  return level + (to === from ? 0 : part((r - from) / (to - from)));
}

// ---------- saving an attempt ----------
const isDay = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
const figure = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
// The row to save, or null when the test, day, result or level is not valid. Blank extras are left out.
function attemptRow(id, personId, { testId, day, result, reps, loadKg, level, note }) {
  if (!testOf(testId) || !isDay(day) || !figure(result) || !Number.isInteger(level) || level < 0 || level > 3) return null;
  const row = { id, personId, testId, day, result, level };
  if (figure(reps)) row.reps = reps;
  if (figure(loadKg)) row.loadKg = loadKg;
  if (typeof note === "string" && note.trim()) row.note = note.trim();
  return row;
}

// Each gives the db with the change, and the same db when what was given is not valid.
export function addAttempt(db, personId, data, random) {
  const id = newId("ch", rowsOf(db, "challenge_attempt").map((a) => a.id), random);
  const row = attemptRow(id, personId, data);
  return row ? putRow(db, "challenge_attempt", row) : db;
}
export function updateAttempt(db, id, data) {
  const old = rowOf(db, "challenge_attempt", { id });
  const row = old && attemptRow(id, old.personId, data);
  return row ? putRow(db, "challenge_attempt", row) : db;
}
export const deleteAttempt = (db, id) => dropRows(db, "challenge_attempt", { id });
