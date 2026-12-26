import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

test("the app never uses the browser's pop-up boxes", () => {
  const files = readdirSync(".").filter((f) => f.endsWith(".js") && !f.endsWith(".test.js"));
  const found = files.filter((f) => /(^|[^\w.])(alert|confirm|prompt)\s*\(|window\.(alert|confirm|prompt)\s*\(/m.test(readFileSync(f, "utf8")));
  assert.deepEqual(found, []);
});
