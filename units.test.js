import test from "node:test";
import assert from "node:assert/strict";
import { KEY } from "./storage.js";
import { UNITS, getUnit, setUnit, isImperial } from "./units.js";

// A stand-in for the phone's storage.
function useFakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) },
  });
  return data;
}

test("the units setting starts metric, is remembered, and keeps the name the Details screen used", () => {
  const data = useFakeStorage();
  assert.equal(getUnit(), "metric");
  assert.equal(isImperial(), false);
  setUnit("imperial");
  assert.equal(data.get(KEY.detUnit), '"imperial"');
  assert.equal(getUnit(), "imperial");
  assert.equal(isImperial(), true);
  setUnit("metric");
  assert.equal(getUnit(), "metric");
  assert.deepEqual(UNITS.map((u) => u[0]), ["metric", "imperial"]);
});

test("an unknown saved value or a wrong choice counts as metric", () => {
  useFakeStorage({ [KEY.detUnit]: '"furlongs"' });
  assert.equal(getUnit(), "metric");
  setUnit("furlongs");
  assert.equal(getUnit(), "metric");
  useFakeStorage({ [KEY.detUnit]: '"imperial"' });   // what the Details screen saved before step 136
  assert.equal(getUnit(), "imperial");
});
