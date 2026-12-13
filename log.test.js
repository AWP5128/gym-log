import { test } from "node:test";
import assert from "node:assert/strict";
import {
  makeSet, todaysSets, defaultsFor, weightOptions, removeLastSet,
  isDoneToday, markDone, unmarkDone,
} from "./log.js";

// Local-time dates, so the tests behave the same in any time zone.
const NOW = new Date(2026, 9, 26, 15, 0);
const TODAY_9AM = new Date(2026, 9, 26, 9, 0);
const YESTERDAY = new Date(2026, 9, 25, 15, 0);

const legPress = { id: "leg-press", unit: "lb", step: 10 };
const mk = (weight, reps, when = TODAY_9AM) =>
  makeSet({ exerciseId: "leg-press", weight, reps, now: when });
const chestSet = () => makeSet({ exerciseId: "chest-press", weight: 60, reps: 8, now: TODAY_9AM });

// What defaultsFor suggests for the leg press today.
const suggest = (sets, cfg, mode = "heavy") => defaultsFor(legPress, sets, cfg, mode, NOW);
const lbOptions = (step, current) => weightOptions({ unit: "lb", step }, current);

// ---- makeSet / formatting ----

test("makeSet records exercise, weight, reps, mode and time", () => {
  const s = makeSet({ exerciseId: "leg-press", weight: 100, reps: 5, mode: "heavy", now: new Date("2026-10-26T12:00:00Z") });
  assert.deepEqual(s, {
    exerciseId: "leg-press", weight: 100, reps: 5, mode: "heavy",
    time: "2026-10-26T12:00:00.000Z",
  });
});

test("makeSet records minutes for timed exercises", () => {
  const s = makeSet({ exerciseId: "treadmill", minutes: 20, now: new Date("2026-10-26T12:00:00Z") });
  assert.deepEqual(s, { exerciseId: "treadmill", minutes: 20, time: "2026-10-26T12:00:00.000Z" });
});

// ---- todaysSets ----

test("todaysSets only returns today's sets for that exercise", () => {
  const result = todaysSets([mk(100, 5, YESTERDAY), mk(110, 5), chestSet()], "leg-press", NOW);
  assert.equal(result.length, 1);
  assert.equal(result[0].weight, 110);
});

// ---- defaultsFor ----

test("defaultsFor with nothing saved uses one step and 5 reps (heavy)", () => {
  assert.deepEqual(suggest([], {}), { weight: 10, reps: 5 });
});

test("defaultsFor uses 10 reps for a volume day", () => {
  assert.deepEqual(suggest([], {}, "volume"), { weight: 10, reps: 10 });
});

test("defaultsFor uses saved working weight and reps for the day type", () => {
  const cfg = { workHeavy: 120, repsHeavy: 4, workVolume: 80, repsVolume: 12 };
  assert.deepEqual(suggest([], cfg), { weight: 120, reps: 4 });
  assert.deepEqual(suggest([], cfg, "volume"), { weight: 80, reps: 12 });
});

test("defaultsFor uses the start weight for the first set of the day", () => {
  assert.deepEqual(suggest([], { startHeavy: 60, workHeavy: 120 }), { weight: 60, reps: 5 });
});

test("defaultsFor moves from the warm-up to the working weight after one set", () => {
  const cfg = { startHeavy: 60, workHeavy: 120, repsHeavy: 5 };
  assert.deepEqual(suggest([mk(60, 8)], cfg), { weight: 120, reps: 5 });
});

test("defaultsFor copies the latest set once past the warm-up", () => {
  const cfg = { startHeavy: 60, workHeavy: 120 };
  assert.deepEqual(suggest([mk(60, 8), mk(130, 4)], cfg), { weight: 130, reps: 4 });
});

test("defaultsFor falls back to the last weight ever logged when nothing is saved", () => {
  assert.deepEqual(suggest([mk(100, 5, YESTERDAY), mk(110, 4, YESTERDAY)], {}), { weight: 110, reps: 5 });
});

test("defaultsFor ignores sets of other exercises", () => {
  assert.deepEqual(suggest([chestSet()], {}), { weight: 10, reps: 5 });
});

// ---- weightOptions ----

test("weightOptions for a lb machine runs from one step to 500", () => {
  const options = lbOptions(10);
  assert.equal(options[0], 10);
  assert.equal(options.at(-1), 500);
  assert.equal(options.length, 50);
});

test("weightOptions uses a 15 lb step when set", () => {
  assert.deepEqual(lbOptions(15).slice(0, 3), [15, 30, 45]);
});

test("weightOptions includes an odd current weight, in order", () => {
  const options = lbOptions(10, 25);
  assert.equal(options[options.indexOf(25) - 1], 20);
  assert.equal(options[options.indexOf(25) + 1], 30);
});

test("weightOptions respects min of 0 and kg steps", () => {
  const options = weightOptions({ unit: "kg", step: 2.5, min: 0 });
  assert.deepEqual(options.slice(0, 3), [0, 2.5, 5]);
  assert.equal(options.at(-1), 200);
});

// ---- removeLastSet ----

test("removeLastSet removes only the latest set of that exercise", () => {
  const sets = [["a", 1], ["b", 2], ["a", 3]].map(([exerciseId, n]) => ({ exerciseId, weight: n, reps: n, time: "t" + n }));
  assert.deepEqual(removeLastSet(sets, "a").map((s) => s.time), ["t1", "t2"]);
});

// ---- done today ----

test("an exercise is not done until marked", () => {
  assert.equal(isDoneToday([], "leg-press", "main", NOW), false);
});

test("markDone makes it done today, and only today", () => {
  const done = markDone([], "leg-press", "main", NOW);
  assert.equal(isDoneToday(done, "leg-press", "main", NOW), true);
  assert.equal(isDoneToday(done, "chest-press", "main", NOW), false);
  assert.equal(isDoneToday(done, "leg-press", "main", new Date(2026, 9, 27, 9, 0)), false);
});

test("markDone twice does not duplicate, and drops old days", () => {
  let done = markDone([], "leg-press", "main", YESTERDAY);
  done = markDone(done, "leg-press", "main", NOW);
  done = markDone(done, "leg-press", "main", NOW);
  assert.equal(done.length, 1);
});

test("unmarkDone puts the exercise back on the list", () => {
  let done = markDone([], "leg-press", "main", NOW);
  done = markDone(done, "chest-press", "main", NOW);
  done = unmarkDone(done, "leg-press", "main", NOW);
  assert.equal(isDoneToday(done, "leg-press", "main", NOW), false);
  assert.equal(isDoneToday(done, "chest-press", "main", NOW), true);
});

test("finishing an exercise at one gym does not finish it at another", () => {
  let done = markDone([], "deadlift", "home", NOW);
  assert.equal(isDoneToday(done, "deadlift", "home", NOW), true);
  assert.equal(isDoneToday(done, "deadlift", "main", NOW), false);
  done = markDone(done, "deadlift", "main", NOW);
  assert.equal(done.length, 2);
  done = unmarkDone(done, "deadlift", "home", NOW);
  assert.equal(isDoneToday(done, "deadlift", "home", NOW), false);
  assert.equal(isDoneToday(done, "deadlift", "main", NOW), true);
});

test("a marker saved before gyms were told apart counts for every gym that day, and a new one replaces it", () => {
  const old = [{ exerciseId: "leg-press", date: NOW.toDateString() }];
  assert.equal(isDoneToday(old, "leg-press", "main", NOW), true);
  assert.equal(isDoneToday(old, "leg-press", "home", NOW), true);
  assert.equal(isDoneToday(old, "leg-press", "home", new Date(2026, 9, 27, 9, 0)), false);
  assert.deepEqual(markDone(old, "leg-press", "home", NOW), [{ exerciseId: "leg-press", gymId: "home", date: NOW.toDateString() }]);
  assert.deepEqual(unmarkDone(old, "leg-press", "home", NOW), []);
});

// Single limb sets (step 89): reps stays the total, repsLeft and repsRight go beside it, the weight is for one limb.
test("makeSet keeps left and right reps only as a pair, and setText shows them", async () => {
  const { makeSet, isLimbSet, setText } = await import("./log.js");
  const now = new Date("2026-11-28T10:00:00Z");
  const s = makeSet({ exerciseId: "leg-press", weight: 85, reps: 22, repsLeft: 12, repsRight: 10, unit: "lb", now });
  assert.deepEqual([s.reps, s.repsLeft, s.repsRight, isLimbSet(s)], [22, 12, 10, true]);
  assert.equal(setText(s, "lb"), "85 lb x 22 (12 L / 10 R)");
  const half = makeSet({ exerciseId: "leg-press", weight: 85, reps: 22, repsLeft: 12, unit: "lb", now });
  assert.equal("repsLeft" in half, false);
  const plain = makeSet({ exerciseId: "leg-press", weight: 85, reps: 8, unit: "lb", now });
  assert.equal(isLimbSet(plain), false);
  assert.equal(setText(plain, "lb"), "85 lb x 8");
  assert.equal(isLimbSet({ ...plain, repsLeft: 0, repsRight: 0 }), true);   // zero is a real left count
});
