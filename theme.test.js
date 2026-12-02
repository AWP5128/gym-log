import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { KEY } from "./storage.js";
import { stackChart } from "./charts.js";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const style = readFileSync(new URL("./style.css", import.meta.url), "utf8");   // the one style sheet
const root = style.match(/:root \{([\s\S]*?)\n\}/)[1];            // the colour table: every colour is light-dark(light, dark)
const rest = style.replace(root, "");
const defined = new Set([...root.matchAll(/(--[a-z-]+):/g)].map((m) => m[1]));

test("every colour variable the page uses is defined", () => {
  const used = [...new Set([...(html + style).matchAll(/var\((--[a-z-]+)\)/g)].map((m) => m[1]))];
  const sources = ["app.js", "ui.js", "charts.js"].map((f) => readFileSync(new URL("./" + f, import.meta.url), "utf8")).join("\n");
  for (const name of new Set([...used, ...[...sources.matchAll(/var\((--[a-z-]+)\)/g)].map((m) => m[1])])) assert.ok(defined.has(name), name + " is not defined");
});

test("colours live in the table: the rest of the style sheet has no hex colour except white", () => {
  const stray = [...rest.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]).filter((c) => c.toLowerCase() !== "#fff" && c.toLowerCase() !== "#ffffff");
  assert.deepEqual(stray, []);
});

test("light and dark are both given for every colour that differs, and the dark theme can be forced", () => {
  for (const line of root.split("\n").filter((l) => l.includes("light-dark("))) assert.match(line, /light-dark\([^,()]+(\([^)]*\))?[^,()]*,\s*[^()]+(\([^)]*\))?[^()]*\)/, line);
  assert.match(style, /:root\[data-theme="light"\] \{ color-scheme: light; \}/);
  assert.match(style, /:root\[data-theme="dark"\] \{ color-scheme: dark; \}/);
  assert.match(root, /color-scheme: light dark;/);   // Auto follows the phone
});

test("the page reads the saved theme before it is drawn, from the same key the app writes", () => {
  assert.equal(KEY.theme, "gymlog.theme");
  assert.ok(html.includes('localStorage.getItem("' + KEY.theme + '")'));
  assert.ok(html.indexOf("dataset.theme") < html.indexOf("style.css"));   // set before the styles load: no flash
});

test("screens and charts carry no fixed colours that would vanish on one theme", () => {
  for (const f of ["app.js", "ui.js"]) assert.doesNotMatch(readFileSync(new URL("./" + f, import.meta.url), "utf8"), /style="[^"]*color:#/, f);
  const svg = stackChart({ bars: [{ key: "a", label: "Mon", values: [2, 3], text: "5" }], colors: ["#111111", "#222222"] });
  assert.deepEqual([...new Set(svg.match(/#[0-9a-fA-F]{6}/g))].sort(), ["#111111", "#222222"]);   // only the series colours it was given
});

test("the page links the one style sheet and the screens use no fixed styling", () => {
  assert.ok(html.includes('<link rel="stylesheet" href="style.css">'));
  assert.ok(!html.includes("<style>"));
  assert.ok(readFileSync(new URL("./sw.js", import.meta.url), "utf8").includes('"./style.css"'));
  assert.ok(style.includes("--chip-pad") && style.includes("--row-pad") && style.includes("--tile-pad"));   // the size scale
});
