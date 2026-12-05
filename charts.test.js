import test from "node:test";
import assert from "node:assert/strict";
import { pairChart, axis, compact, stackChart, legend, rowBars } from "./charts.js";

test("axis: a clean top and three ticks; whole numbers for counts", () => {
  assert.deepEqual(axis(0), { max: 1, ticks: [0, 0.5, 1] });
  assert.deepEqual(axis(7300), { max: 10000, ticks: [0, 5000, 10000] });
  assert.deepEqual(axis(1200), { max: 2000, ticks: [0, 1000, 2000] });
  assert.deepEqual(axis(0, true), { max: 2, ticks: [0, 1, 2] });
  assert.deepEqual(axis(3, true), { max: 3, ticks: [0, 1, 2, 3] });
  assert.deepEqual(axis(1, true), { max: 2, ticks: [0, 1, 2] });
  assert.deepEqual(axis(7, true), { max: 10, ticks: [0, 5, 10] });
});

test("compact numbers", () => {
  assert.equal(compact(950), "950");
  assert.equal(compact(6600), "6.6K");
  assert.equal(compact(12400), "12K");
  assert.equal(compact(0), "0");
});

const bars = (n, v = [1]) => Array.from({ length: n }, (_, i) => ({ key: "k" + i, label: "L" + i, values: v, text: "t" + i }));
const heights = (svg) => [...svg.matchAll(/<(?:rect|path)[^>]*?(?:height="([\d.]+)"|d="M[\d.]+,([\d.]+) V)/g)];

test("stackChart: one tappable group per bar, x labels, value labels, no more than 24 px wide", () => {
  const svg = stackChart({ bars: bars(3, [2, 1]), colors: ["#111111", "#222222"], integer: true });
  assert.equal((svg.match(/data-key="/g) ?? []).length, 3);
  for (const l of ["L0", "L1", "L2", "t0", "t1", "t2"]) assert.ok(svg.includes(">" + l + "<"), l);
  const widths = [...svg.matchAll(/<rect x="\d+" y="[\d.]+" width="(\d+)" height="[\d.]+" fill="#111111"/g)].map((m) => Number(m[1]));
  assert.equal(widths.length, 3);
  assert.ok(widths.every((w) => w <= 24 && w > 0));
  assert.ok(svg.includes('fill="#222222"'));   // the top segment is drawn as a rounded path
  assert.ok(svg.includes("<path"));
});

test("stackChart: not tappable means no data-key; no bars gives nothing; values are left off when there are many bars", () => {
  assert.equal(stackChart({ bars: [], colors: [] }), "");
  assert.ok(!stackChart({ bars: bars(2), colors: ["#111111"], tap: false }).includes("data-key"));
  const many = stackChart({ bars: bars(12), colors: ["#111111"] });
  assert.ok(!many.includes(">t3<"));
  assert.ok(many.includes(">L3<"));
});

test("stackChart: a taller value draws a taller bar, in the right order, with a 2 px gap in a stack", () => {
  const svg = stackChart({ bars: [{ key: "a", label: "A", values: [4, 0, 1], text: "5" }], colors: ["#aa0000", "#00aa00", "#0000aa"], integer: true });
  const rect = svg.match(/<rect x="\d+" y="([\d.]+)" width="\d+" height="([\d.]+)" fill="#aa0000"/);
  assert.ok(rect, "bottom segment");
  assert.ok(!svg.includes("#00aa00"), "a zero segment is not drawn");
  const top = svg.match(/<path d="M(\d+),([\d.]+) V([\d.]+)[^"]*" fill="#0000aa"/);
  assert.ok(top, "top segment is the rounded path");
  // axis top is 5 over a 148 px plot: 4 is 118.4 px tall; the 1 above it is 29.6 px less the 2 px gap
  assert.equal(Number(rect[2]), 118.4);
  assert.ok(Math.abs(Number(rect[1]) - Number(top[2]) - 2) < 1e-9, "2 px between the segments");
  assert.ok(Math.abs(Number(top[2]) - 20 - 27.6) < 1e-9, "the top segment ends at the top of the plot");
});

test("legend and rowBars: names, colours, widths scaled to the longest, text escaped", () => {
  assert.ok(legend([["Legs", "#123456"]]).includes("background:#123456"));
  assert.ok(legend([["A<b>", "#123456"]]).includes("A&lt;b&gt;"));
  const html = rowBars([{ name: "Quads", value: 100, text: "100", color: "#111111" }, { name: "Calves", value: 25, text: "25", color: "#111111" }, { name: "None", value: 0, text: "0", color: "#111111" }]);
  assert.ok(html.includes("width:100%"));
  assert.ok(html.includes("width:25%"));
  assert.ok(html.includes("width:0%"));
  assert.equal(rowBars([]), '<div class="rows"></div>');
});

test("theme colours (CSS variables) are drawn as a style so they follow light and dark; plain colours stay attributes", () => {
  const svg = stackChart({ bars: [{ key: "a", label: "Mon", values: [2, 3], text: "5" }], colors: ["var(--viz-1)", "#222222"], tap: false });
  assert.ok(svg.includes('style="fill:var(--viz-1)"'));
  assert.ok(svg.includes('fill="#222222"'));
});

test("pair chart: up to two bars in each slot, a left and a right axis, tappable bars, the picked one outlined", () => {
  const slots = [{ key: "a", short: "Mon" }, { key: "b", short: "Tue" }];
  const svg = pairChart({ slots, items: [{ values: [100, null], color: "var(--viz-1)", side: "L" }, { values: [1000, 2000], color: "var(--viz-7)", side: "R" }], picked: { key: "a", i: 1 } });
  assert.equal((svg.match(/data-key=/g) ?? []).length, 3);   // the empty slot has no bar
  assert.ok(svg.includes('text-anchor="start"'));            // right axis
  assert.ok(svg.includes("stroke:var(--ink)"));
  assert.equal(pairChart({ slots: [], items: [] }), "");
  const one = pairChart({ slots, items: [{ values: [3, 6], color: "var(--viz-3)", side: "L", shared: true }, { values: [9, 12], color: "var(--viz-7)", side: "L", shared: true }] });
  assert.equal((one.match(/text-anchor="end"/g) ?? []).length, 3);   // one shared axis: three ticks, drawn once
});

test("with a bar picked the other bars fade", () => {
  const bars = [{ key: "a", label: "A", values: [1], text: "1" }, { key: "b", label: "B", values: [2], text: "2" }];
  const svg = stackChart({ bars, colors: ["var(--viz-1)"], picked: "a" });
  assert.equal((svg.match(/opacity="0.45"/g) ?? []).length, 1);
  assert.match(svg, /<g data-key="b"[^>]*opacity="0.45"/);
  assert.equal(stackChart({ bars, colors: ["var(--viz-1)"] }).includes("opacity"), false);
});
