import test from "node:test";
import assert from "node:assert/strict";
import { spiderSvg, barsSvg, linesSvg, yearColour } from "./challengecharts.js";
import { TESTS, defaultLevelRows } from "./challenges.js";

const levels = Object.fromEntries(TESTS.map((t) => [t.id, defaultLevelRows("awp").filter((r) => r.testId === t.id)]));
const attempts = [
  { id: "ch-a", testId: "plank", day: "2026-11-23", result: 211, level: 3 },
  { id: "ch-b", testId: "plank", day: "2028-04-20", result: 185, level: 3 },
  { id: "ch-c", testId: "pull-ups", day: "2028-04-02", result: 11, level: 1 },
];
const all = new Set(TESTS.map((t) => t.id));
const count = (s, re) => (s.match(re) ?? []).length;

test("the spider has one web per year, with an open dot where a test was not attempted", () => {
  const s = spiderSvg(attempts, levels, ["2026", "2028"]);
  assert.equal(count(s, /<polygon/g), 3 + 2);
  assert.equal(count(s, /<circle/g), 14);
  assert.equal(count(s, /fill="var\(--card\)"/g), 6 + 5);
  assert.doesNotMatch(s, /NaN|undefined/);
});

test("one year draws a bar per chosen test, a dashed stub for one not attempted", () => {
  const s = barsSvg(attempts, levels, "2026", all, null);
  assert.equal(count(s, /data-bar=/g), 7);
  assert.equal(count(s, /stroke-dasharray/g), 6);
  assert.equal(count(barsSvg(attempts, levels, "2026", new Set(["plank"]), "plank"), /data-bar=/g), 1);
  assert.doesNotMatch(s, /NaN|undefined/);
});

test("several years draw dots joined per test, and say when a chosen year has none", () => {
  const s = linesSvg(attempts, levels, ["2026", "2027", "2028"], all, "ch-c");
  assert.equal(count(s, /data-dot=/g), 3);
  assert.equal(count(s, /<path/g), 1);
  assert.equal(count(s, />none</g), 1);
  assert.equal(count(linesSvg(attempts, levels, ["2026", "2028"], new Set(["pull-ups"]), null), /data-dot=/g), 1);
  assert.doesNotMatch(s, /NaN|undefined/);
});

test("each year keeps its colour", () => {
  assert.equal(yearColour("2026"), "var(--viz-1)");
  assert.equal(yearColour("2027"), "var(--viz-2)");
  assert.equal(yearColour("2034"), yearColour("2026"));
});
