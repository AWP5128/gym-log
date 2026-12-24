// Gym Log: the Challenges drawings (step 142), as SVG text: the spider (one web per year) and the graphs (bars for one year, lines
// for several). Pure, so they are tested. Heights are on the 0 to 3 level scale (scoreOf in challenges.js). All three drawings keep
// one size, so the screen does not jump when the years change.
import { TESTS, LEVEL_NAMES, bestOf, scoreOf, yearOf } from "./challenges.js";

export const TEST_COLOUR = { "broad-jump": "var(--viz-1)", "pull-ups": "var(--viz-2)", "bench-press": "var(--viz-3)", "trap-bar-deadlift": "var(--viz-7)",
  "farmers-carry": "var(--viz-4)", "run-800m": "var(--viz-8)", plank: "var(--viz-5)" };
const YEAR_COLOURS = [1, 2, 3, 7, 4, 5, 6, 8];
export const yearColour = (y) => "var(--viz-" + YEAR_COLOURS[(((Number(y) - 2026) % 8) + 8) % 8] + ")";

const n1 = (v) => Math.round(v * 10) / 10;
const svg = (box, inner) => '<svg viewBox="' + box + '" width="100%" role="img">' + inner + "</svg>";

// ---------- spider: levels[testId] = the three level rows ----------
export function spiderSvg(attempts, levels, years) {
  const CX = 150, CY = 150, R = 112;
  const at = (i, v) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / TESTS.length; return [n1(CX + (R * v * Math.cos(a)) / 3), n1(CY + (R * v * Math.sin(a)) / 3), Math.cos(a)]; };
  const rings = [1, 2, 3].map((v) => '<polygon points="' + TESTS.map((_, i) => at(i, v).slice(0, 2).join(",")).join(" ") + '" fill="none" stroke="var(--line)" stroke-width="' + (v === 1 ? 1.8 : 1) + '"/>' +
    '<text x="' + (CX + 4) + '" y="' + n1(CY - (R * v) / 3 + 11) + '">' + LEVEL_NAMES[v] + "</text>").join("");
  const axes = TESTS.map((t, i) => {
    const [x, y] = at(i, 3), [lx, ly, cos] = at(i, 3.36);
    return '<line x1="' + CX + '" y1="' + CY + '" x2="' + x + '" y2="' + y + '" stroke="var(--line)"/><text class="chax" x="' + lx + '" y="' + n1(ly + 3) + '" text-anchor="' + (Math.abs(cos) < 0.2 ? "middle" : cos > 0 ? "start" : "end") + '">' + t.short + "</text>";
  }).join("");
  const webs = years.map((year) => {
    const c = yearColour(year);
    const pts = TESTS.map((t, i) => { const s = scoreOf(t.id, levels[t.id], bestOf(attempts, t.id, year)); return { p: at(i, s ?? 0), none: s === null }; });
    return '<polygon points="' + pts.map((o) => o.p[0] + "," + o.p[1]).join(" ") + '" fill="' + c + '" fill-opacity=".15" stroke="' + c + '" stroke-width="2"/>' +
      pts.map((o) => '<circle cx="' + o.p[0] + '" cy="' + o.p[1] + '" r="' + (o.none ? 2.5 : 3.5) + '" fill="' + (o.none ? "var(--card)" : c) + '" stroke="' + c + '"/>').join("");
  }).join("");
  return svg("-10 0 320 300", rings + axes + webs);
}

// ---------- graphs ----------
const W = 360, H = 240, L = 62, RG = 8, T = 14, B = 30, P = H - T - B;
const Y = (v) => n1(T + P * (1 - v / 3));
const levelLines = () => [1, 2, 3].map((v) => '<line x1="' + L + '" x2="' + (W - RG) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="var(--line)"/><text x="' + (L - 4) + '" y="' + (Y(v) + 3) + '" text-anchor="end">' + LEVEL_NAMES[v] + "</text>").join("") +
  '<line x1="' + L + '" x2="' + (W - RG) + '" y1="' + Y(0) + '" y2="' + Y(0) + '" stroke="var(--sub)"/>';

// One year: a bar per chosen test (dashed stub = not attempted). data-bar holds the test id.
export function barsSvg(attempts, levels, year, shown, picked) {
  const cw = W - L - RG, bw = Math.min(34, cw / 7 - 4), x0 = L + (cw - 7 * (bw + 4)) / 2;
  const bars = TESTS.map((t, i) => {
    const x = n1(x0 + i * (bw + 4)), c = TEST_COLOUR[t.id];
    const label = '<text x="' + n1(x + bw / 2) + '" y="' + (H - 14) + '" text-anchor="middle" style="fill:' + c + ';font-weight:700">' + ["J", "P", "B", "D", "C", "8", "Pl"][i] + "</text>";
    if (!shown.has(t.id)) return label;
    const a = bestOf(attempts, t.id, year);
    const h = a ? n1((P * Math.max(scoreOf(t.id, levels[t.id], a), 0.08)) / 3) : 8;
    return label + '<rect x="' + x + '" y="' + n1(Y(0) - h) + '" width="' + bw + '" height="' + h + '" rx="3" ' + (a ? 'style="fill:' + c + '"' : 'fill="none" stroke="' + c + '" stroke-dasharray="2 2"') +
      ' opacity="' + (picked && picked !== t.id ? 0.35 : 1) + '"/><rect x="' + x + '" y="' + T + '" width="' + bw + '" height="' + P + '" fill="transparent" data-bar="' + t.id + '"/>';
  }).join("");
  return svg("0 0 " + W + " " + H, levelLines() + bars + '<text class="chax" x="' + (L + cw / 2) + '" y="' + (H - 2) + '" text-anchor="middle">' + year + "</text>");
}

// Several years: a dot per attempt, joined per test in date order. data-dot holds the attempt id.
export function linesSvg(attempts, levels, years, shown, picked) {
  const first = Number(years[0]), last = Number(years[years.length - 1]);
  const t0 = Date.UTC(first, 0, 1), t1 = Date.UTC(last + 1, 0, 1);
  const X = (ms) => n1(L + ((W - L - RG) * (ms - t0)) / (t1 - t0));
  const mine = attempts.filter((a) => shown.has(a.testId) && years.includes(yearOf(a)));
  let bands = "";
  for (let y = first; y <= last; y++) {
    const xa = X(Date.UTC(y, 0, 1)), xb = X(Date.UTC(y + 1, 0, 1)), on = years.includes(String(y)), mid = n1((xa + xb) / 2);
    bands += '<rect x="' + xa + '" y="' + T + '" width="' + n1(xb - xa) + '" height="' + P + '" fill="' + (!on ? "var(--line)" : y % 2 ? "transparent" : "var(--blue-soft)") + '" opacity="' + (on ? 0.5 : 0.25) + '"/>' +
      '<text class="chax" x="' + mid + '" y="' + (H - 2) + '" text-anchor="middle">' + y + "</text>" +
      (on && !mine.some((a) => yearOf(a) === String(y)) ? '<text x="' + mid + '" y="' + (T + P / 2) + '" text-anchor="middle" style="font-style:italic">none</text>' : "");
  }
  const lines = TESTS.map((t) => {
    const c = TEST_COLOUR[t.id];
    const pts = mine.filter((a) => a.testId === t.id).map((a) => ({ a, x: X(Date.parse(a.day)), y: Y(scoreOf(t.id, levels[t.id], a)) }));
    return (pts.length > 1 ? '<path d="' + pts.map((p, i) => (i ? "L" : "M") + p.x + " " + p.y).join("") + '" fill="none" stroke="' + c + '" stroke-width="2"/>' : "") +
      pts.map((p) => '<circle cx="' + p.x + '" cy="' + p.y + '" r="' + (picked === p.a.id ? 7 : 4.5) + '" fill="' + c + '" stroke="var(--card)" stroke-width="1.5"/>' +
        '<circle cx="' + p.x + '" cy="' + p.y + '" r="11" fill="transparent" data-dot="' + p.a.id + '"/>').join("");
  }).join("");
  return svg("0 0 " + W + " " + H, bands + levelLines() + lines);
}
