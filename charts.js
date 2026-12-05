// Small charts for the Reports screens, as strings of SVG and HTML. Pure (no browser calls) so they can be tested.
// Looks follow the data-viz rules: bars at most 24 px wide with a 4 px rounded top and a square base, a 2 px gap between stacked
// segments, hairline grid, one axis, a legend for two or more series, and the value above a bar only when there is room.
// Colours are passed in (the screen picks them); text uses plain greys, never the series colour.

const GAP = 2;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r1 = (n) => Math.round(n * 10) / 10;
// A fill: a plain colour as an attribute, a theme colour (a CSS variable) as a style so it follows light and dark.
const fillOf = (c) => (String(c).startsWith("var(") ? 'style="fill:' + c + '"' : 'fill="' + c + '"');

// A clean top for the axis and the tick values to draw: 0, half, top (whole numbers for counts, with a tick for each when small).
export function axis(value, integer = false) {
  if (!(value > 0)) return integer ? { max: 2, ticks: [0, 1, 2] } : { max: 1, ticks: [0, 0.5, 1] };
  let v = value;
  if (integer) {
    const max = Math.max(2, Math.ceil(value));
    if (max <= 5) return { max, ticks: Array.from({ length: max + 1 }, (_, i) => i) };
    v = max;
  }
  const pow = 10 ** Math.floor(Math.log10(v));
  const f = v / pow;
  const max = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
  return { max, ticks: [0, max / 2, max] };
}

// Compact numbers for an axis or a bar top: 950, 6.6K, 12K.
export const compact = (n) => (n >= 10000 ? Math.round(n / 1000) + "K" : n >= 1000 ? r1(n / 1000) + "K" : String(Math.round(n * 10) / 10));

// A rectangle with its top corners rounded (radius r, or less when the bar is short).
function roundTop(x, y, w, h, r) {
  const k = Math.min(r, h / 2, w / 2);
  return "M" + x + "," + (y + h) + " V" + (y + k) + " Q" + x + "," + y + " " + (x + k) + "," + y + " H" + (x + w - k) + " Q" + (x + w) + "," + y + " " + (x + w) + "," + (y + k) + " V" + (y + h) + " Z";
}

// A stacked column chart. bars: [{ key, label, values: [one number per series, bottom first], text }]; colors: one per series.
// opts: tick (axis number -> text), integer (whole-number axis), tap (bars can be tapped: each carries data-key), name (for screen readers).
// Returns the SVG, or "" when there are no bars.
export function stackChart({ bars, colors, tick = compact, integer = false, tap = true, picked = null, name = "Chart" }) {
  if (!bars.length) return "";
  const W = 358, H = 190, left = 40, right = 6, top = 20, bottom = 22;
  const plotW = W - left - right, plotH = H - top - bottom, base = top + plotH;
  const { max, ticks } = axis(Math.max(0, ...bars.map((b) => b.values.reduce((n, v) => n + v, 0))), integer);
  const slot = plotW / bars.length;
  const bw = Math.min(24, Math.floor(slot * 0.62));
  const showValues = bars.length <= 8;
  const y = (v) => base - (v / max) * plotH;
  let svg = '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" role="img" aria-label="' + esc(name) + '" style="display:block">';
  for (const t of ticks) {
    svg += '<line x1="' + left + '" x2="' + (W - right) + '" y1="' + y(t) + '" y2="' + y(t) + '" style="stroke:var(--line)" stroke-width="1"/>' +
      '<text x="' + (left - 6) + '" y="' + (y(t) + 3.5) + '" text-anchor="end" font-size="10" style="fill:var(--sub)">' + esc(tick(t)) + "</text>";
  }
  bars.forEach((b, i) => {
    const x = Math.round(left + slot * i + (slot - bw) / 2);
    const total = b.values.reduce((n, v) => n + v, 0);
    const dim = picked !== null && picked !== b.key ? ' opacity="0.45"' : "";   // with a bar picked the others fade
    let g = tap ? '<g data-key="' + esc(b.key) + '" role="button" tabindex="0" aria-label="' + esc(b.label + ": " + b.text) + '" style="cursor:pointer"' + dim + ">" : "<g" + dim + ">";
    const filled = b.values.map((v, s) => [v, s]).filter(([v]) => v > 0);
    let acc = 0;
    filled.forEach(([v, s], n) => {
      const h = (v / max) * plotH;
      const top0 = y(acc + v);
      acc += v;
      const drawH = Math.max(1, h - (n === 0 ? 0 : GAP));   // a 2 px surface gap under each segment but the first
      const yy = top0;
      const last = n === filled.length - 1;
      g += last ? '<path d="' + roundTop(x, yy, bw, drawH, 4) + '" ' + fillOf(colors[s]) + "/>" : '<rect x="' + x + '" y="' + yy + '" width="' + bw + '" height="' + drawH + '" ' + fillOf(colors[s]) + "/>";
    });
    if (showValues && total > 0) g += '<text x="' + (x + bw / 2) + '" y="' + (y(total) - 5) + '" text-anchor="middle" font-size="10" style="fill:var(--ink)">' + esc(b.text) + "</text>";
    g += '<text x="' + (x + bw / 2) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="10" style="fill:var(--sub)">' + esc(b.label) + "</text>";
    if (tap) g += '<rect x="' + Math.round(left + slot * i) + '" y="0" width="' + Math.ceil(slot) + '" height="' + H + '" fill="transparent"/>';
    svg += g + "</g>";
  });
  return svg + '<line x1="' + left + '" x2="' + (W - right) + '" y1="' + base + '" y2="' + base + '" style="stroke:var(--sub)" stroke-width="1"/></svg>';
}

// Colour keys for two or more series: [[name, colour]].
export const legend = (items) =>
  '<div class="legend">' + items.map(([name, color]) => '<span><i style="background:' + color + '"></i>' + esc(name) + "</span>").join("") + "</div>";

// Horizontal bars, one row each: rows [{ name, value, text, color }]. The longest value fills the track.
export function rowBars(rows) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  return '<div class="rows">' + rows.map((r) =>
    '<div class="rb"><span class="rn">' + esc(r.name) + '</span><span class="rt"><i style="width:' + (r.value > 0 && max > 0 ? Math.max(2, r1((r.value / max) * 100)) : 0) + "%;background:" + r.color + '"></i></span><span class="rv">' + esc(r.text) + "</span></div>").join("") + "</div>";
}

// Grouped bars for the personal bests of one exercise: one slot per period, up to two bars in each (one per kind of record).
// slots: [{ key, short }]; items: [{ values: [number or null per slot], color, side: "L" or "R", shared }]. Each item has its own axis (left or right)
// unless shared is set (bodyweight: set and session on one axis). picked: { key, i } is outlined. Every bar can be tapped (data-key, data-i).
export function pairChart({ slots, items, picked = null, tick = compact, name = "Chart" }) {
  if (!slots.length || !items.length) return "";
  const W = 358, H = 150, left = 36, right = items.some((x) => x.side === "R") ? 36 : 6, top = 12, bottom = 22;
  const plotW = W - left - right, plotH = H - top - bottom, base = top + plotH;
  const sharedMax = axis(Math.max(0, ...items.flatMap((x) => x.values.map((v) => v ?? 0)))).max;
  const maxOf = (x) => (x.shared ? sharedMax : axis(Math.max(0, ...x.values.map((v) => v ?? 0))).max);
  const slot = plotW / slots.length, m = items.length;
  const bw = Math.min(m > 1 ? 13 : 26, (slot - 4 - 2 * (m - 1)) / m);
  let svg = '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" role="img" aria-label="' + esc(name) + '" style="display:block">';
  items.forEach((x, j) => {
    const max = maxOf(x);
    if (x.shared && j > 0) return;
    for (const t of [0, max / 2, max]) {
      const y = base - (t / max) * plotH;
      if (j === 0) svg += '<line x1="' + left + '" x2="' + (W - right) + '" y1="' + y + '" y2="' + y + '" style="stroke:var(--line)" stroke-width="1"/>';
      svg += '<text x="' + (x.side === "R" ? W - right + 4 : left - 4) + '" y="' + (y + 3.5) + '" text-anchor="' + (x.side === "R" ? "start" : "end") + '" font-size="10" style="fill:var(--sub)">' + esc(tick(t)) + "</text>";
    }
  });
  slots.forEach((s, i) => {
    const x0 = left + slot * i + (slot - (bw * m + 2 * (m - 1))) / 2;
    items.forEach((x, j) => {
      const v = x.values[i];
      if (v === null || v === undefined) return;
      const h = Math.max(2, (v / maxOf(x)) * plotH), bx = Math.round(x0 + j * (bw + 2));
      const on = picked && picked.key === s.key && picked.i === j;
      svg += '<rect x="' + bx + '" y="' + (base - h) + '" width="' + bw + '" height="' + h + '" rx="2" ' + fillOf(x.color) + (picked && !on ? ' opacity="0.55"' : "") + (on ? ' style="stroke:var(--ink);stroke-width:2"' : "") + "/>" +
        '<rect x="' + (bx - 1) + '" y="' + top + '" width="' + (bw + 2) + '" height="' + plotH + '" fill="transparent" data-key="' + esc(s.key) + '" data-i="' + j + '" role="button" tabindex="0" aria-label="' + esc(s.short) + '" style="cursor:pointer"/>';
    });
    if (slots.length <= 9 || i % 2 === 0) svg += '<text x="' + (left + slot * i + slot / 2) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="10" style="fill:var(--sub)">' + esc(s.short) + "</text>";
  });
  return svg + '<line x1="' + left + '" x2="' + (W - right) + '" y1="' + base + '" y2="' + base + '" style="stroke:var(--sub)" stroke-width="1"/></svg>';
}
