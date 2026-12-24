import test from "node:test";
import assert from "node:assert/strict";
import { TESTS, testOf, defaultLevelRows, ensureLevels, levelsOf, levelText, resultText, clock, parseResult, suggestLevel, attemptsOf, yearsOf, bestOf, scoreOf, addAttempt, updateAttempt, deleteAttempt, levelStep, setTarget, resetLevels, standardCount } from "./challenges.js";
import { openDb, rowsOf, putRow } from "./db.js";

const empty = () => openDb({ version: 4, currentPerson: "awp", tables: {} });
const lv = (id) => defaultLevelRows("awp").filter((r) => r.testId === id);
const go = (testId, day, result, level) => ({ testId, day, result, level });

test("seven tests, three levels each, and Pro is strict where the standard says more than or under", () => {
  assert.deepEqual(TESTS.map((t) => t.id), ["broad-jump", "pull-ups", "bench-press", "trap-bar-deadlift", "farmers-carry", "run-800m", "plank"]);
  assert.equal(defaultLevelRows("awp").length, 21);
  assert.equal(new Set(defaultLevelRows("awp").map((r) => r.id)).size, 21);
  assert.equal(lv("pull-ups")[2].strict, true);
  assert.equal(lv("plank")[2].strict, false);
  assert.equal(testOf("run-800m").higher, false);
  assert.equal(testOf("sit-ups"), null);
});

test("levels are written once per person and a changed one is never overwritten", () => {
  let db = ensureLevels(empty(), "awp");
  assert.equal(rowsOf(db, "challenge_level").length, 21);
  assert.equal(ensureLevels(db, "awp"), db);
  db = putRow(db, "challenge_level", { ...lv("plank")[0], target: 90 });
  db = ensureLevels(ensureLevels(db, "awp"), "fam");
  assert.equal(rowsOf(db, "challenge_level").length, 42);
  assert.deepEqual(levelsOf(db, "awp", "plank").map((r) => r.target), [90, 150, 180]);
  assert.deepEqual(levelsOf(db, "fam", "plank").map((r) => r.target), [120, 150, 180]);
  assert.deepEqual(levelsOf(empty(), "awp", "pull-ups").map((r) => r.target), [10, 15, 20]);
});

test("results and levels in words, metric and imperial", () => {
  assert.deepEqual([0, 1, 2].map((i) => levelText("broad-jump", lv("broad-jump")[i], "imperial")), ["your height", "height + 12 in", "height + 24 in"]);
  assert.equal(levelText("broad-jump", lv("broad-jump")[1], "metric"), "height + 30 cm");
  assert.equal(levelText("pull-ups", lv("pull-ups")[2], "metric"), ">20 reps");
  assert.equal(levelText("bench-press", lv("bench-press")[0], "metric"), "10 reps at BW");
  assert.equal(levelText("trap-bar-deadlift", lv("trap-bar-deadlift")[1], "metric"), "1.75x BW, 5 reps");
  assert.deepEqual([0, 1, 2].map((i) => levelText("farmers-carry", lv("farmers-carry")[i], "imperial")), ["175 ft at BW", "225 ft at BW", ">250 ft at BW"]);
  assert.equal(levelText("run-800m", lv("run-800m")[2], "metric"), "<2:45");
  assert.equal(levelText("plank", lv("plank")[0], "metric"), "2:00");
  assert.equal(resultText("broad-jump", 182.7, "imperial"), "6 ft 0 in");
  assert.equal(resultText("trap-bar-deadlift", 102.5, "metric"), "102.5 kg");
  assert.equal(resultText("trap-bar-deadlift", 102.5, "imperial"), "226 lb");
  assert.equal(resultText("plank", 211, "metric"), "3:31");
  assert.equal(clock(59.6), "1:00");
});

test("typed text becomes the stored figure, or nothing", () => {
  assert.equal(parseResult("plank", "3:31", "metric"), 211);
  assert.equal(parseResult("run-800m", "195", "metric"), 195);
  assert.equal(parseResult("plank", "3:75", "metric"), null);
  assert.equal(parseResult("pull-ups", "12", "imperial"), 12);
  assert.equal(parseResult("pull-ups", "12.5", "metric"), null);
  assert.equal(parseResult("broad-jump", "80", "imperial"), 203.2);
  assert.equal(parseResult("farmers-carry", "175", "imperial"), 53.34);
  assert.equal(parseResult("trap-bar-deadlift", "102,5", "metric"), 102.5);
  assert.equal(parseResult("trap-bar-deadlift", "225", "imperial"), 102.06);
  for (const bad of ["", "abc", "-3", undefined]) assert.equal(parseResult("broad-jump", bad, "metric"), null);
});

test("a level is suggested only where the result (with a helper figure) decides it", () => {
  const s = (id, r, help) => suggestLevel(id, lv(id), r, help);
  assert.deepEqual([9, 10, 20, 21].map((r) => s("pull-ups", r)), [0, 1, 2, 3]);
  assert.deepEqual([200, 195, 180, 165, 164].map((r) => s("run-800m", r)), [0, 1, 2, 2, 3]);
  assert.equal(s("plank", 211), 3);
  assert.equal(s("trap-bar-deadlift", 102.5), null);
  assert.equal(s("trap-bar-deadlift", 119, { bodyweightKg: 68 }), 2);
  assert.equal(s("broad-jump", 206, { heightCm: 175.6 }), 1);
  assert.equal(s("broad-jump", 206.08, { heightCm: 175.6 }), 2);
  assert.equal(s("broad-jump", 206), null);
  assert.equal(s("farmers-carry", 90), null);
});

test("the year's best attempt is the highest level, then the best result", () => {
  const a = [go("pull-ups", "2026-03-01", 14, 1), go("pull-ups", "2026-05-01", 13, 2), go("pull-ups", "2027-01-01", 18, 2),
    go("run-800m", "2026-03-01", 200, 0), go("run-800m", "2026-09-01", 190, 1), go("run-800m", "2026-10-01", 188, 1)];
  assert.equal(bestOf(a, "pull-ups", 2026).result, 13);
  assert.equal(bestOf(a, "run-800m", "2026").result, 188);
  assert.equal(bestOf(a, "plank", 2026), null);
  assert.deepEqual(yearsOf(a, 2028), ["2026", "2027", "2028"]);
});

test("the 0 to 3 score: the level is the floor, the four counted tests sit between levels", () => {
  const sc = (id, result, level) => scoreOf(id, lv(id), { result, level });
  assert.equal(scoreOf("plank", lv("plank"), null), null);
  assert.equal(sc("pull-ups", 12, 1), 1.4);
  assert.equal(sc("pull-ups", 5, 0), 0.45);
  assert.equal(sc("pull-ups", 40, 1), 1.95);
  assert.equal(sc("pull-ups", 25, 3), 3);
  assert.equal(sc("run-800m", 187.5, 1), 1.5);
  assert.equal(sc("trap-bar-deadlift", 150, 2), 2);
  assert.equal(sc("farmers-carry", 40, 0), 0.3);
  const same = lv("plank").map((r) => ({ ...r, target: 100 }));
  assert.equal(scoreOf("plank", same, { result: 130, level: 1 }), 1);
});

test("attempts are added, changed and deleted; anything invalid is not saved", () => {
  let db = empty();
  db = addAttempt(db, "awp", { testId: "bench-press", day: "2026-10-05", result: 10, loadKg: 70, level: 1, note: "  " });
  db = addAttempt(db, "awp", { testId: "plank", day: "2026-09-01", result: 211, level: 3 });
  db = addAttempt(db, "fam", { testId: "plank", day: "2026-09-02", result: 60, level: 0 });
  const [first, second] = attemptsOf(db, "awp");
  assert.equal(first.testId, "plank");
  assert.match(second.id, /^ch-[0-9a-z]{8}$/);
  assert.deepEqual(second, { id: second.id, personId: "awp", testId: "bench-press", day: "2026-10-05", result: 10, loadKg: 70, level: 1 });
  for (const bad of [{ testId: "x" }, { day: "2026-13-01" }, { day: "2026-02-30" }, { result: NaN }, { result: -1 }, { level: 4 }, { level: null }]) {
    assert.equal(addAttempt(db, "awp", { ...go("plank", "2026-09-01", 100, 0), ...bad }), db, JSON.stringify(bad));
  }
  db = updateAttempt(db, second.id, { testId: "bench-press", day: "2026-10-06", result: 11, level: 1, note: "clean" });
  assert.deepEqual(attemptsOf(db, "awp")[1], { id: second.id, personId: "awp", testId: "bench-press", day: "2026-10-06", result: 11, level: 1, note: "clean" });
  assert.equal(updateAttempt(db, "nope", go("plank", "2026-09-01", 1, 0)), db);
  db = deleteAttempt(db, first.id);
  assert.deepEqual(attemptsOf(db, "awp").map((a) => a.id), [second.id]);
  assert.equal(attemptsOf(db, "fam").length, 1);
});

test("a level can be moved and put back; the count of tests at Standard or better", () => {
  let db = ensureLevels(empty(), "awp");
  db = setTarget(db, "awp", "pull-ups", 3, 25);
  assert.deepEqual(levelsOf(db, "awp", "pull-ups")[2], { ...lv("pull-ups")[2], target: 25 });
  assert.equal(levelsOf(setTarget(db, "awp", "broad-jump", 1, -1), "awp", "broad-jump")[0].target, 0);
  assert.equal(levelsOf(setTarget(db, "awp", "trap-bar-deadlift", 1, 1.5 + levelStep("trap-bar-deadlift")), "awp", "trap-bar-deadlift")[0].target, 1.55);
  assert.equal(setTarget(db, "awp", "plank", 4, 10), db);
  const back = resetLevels(db, "awp");
  assert.deepEqual(levelsOf(back, "awp", "pull-ups")[2], lv("pull-ups")[2]);
  assert.equal(resetLevels(back, "awp"), back);
  assert.equal(levelStep("farmers-carry", "imperial"), 1.524);
  assert.equal(standardCount([go("plank", "2026-01-01", 130, 1), go("pull-ups", "2026-01-01", 5, 0), go("run-800m", "2025-01-01", 190, 1)], "2026"), 1);
});
