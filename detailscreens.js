// Gym Log: the Activities Details screen (Progress > Activities > Details). The sums are in actdetails.js; this file draws them and keeps the screen's state.
// Five tiles (sessions, time, distance, steps, climb) show the period against the one before and choose the figure the list and the
// Compare table use; steps and climb appear once the watch has given some. Sessions lists the sessions behind the figure; Compare sets
// this period against the last, and a tap on a row opens a breakdown (by exercise, muscle, gym, place or over time) with its own measure chips.
// reportscreens.js hands over what it owns: { H, rep, usePeriod } (H.db() is the saved data, rep the period shared with the reports).
import { load, save, KEY } from "./storage.js";
import { periodKey, periodLabel, periodRange, shiftKey, ukToday } from "./reports.js";
import { detailSessions, windows, inRange, totals, measuresFor, measureOf, sessionValue, compareRows, chipsFor, dimsFor, breakdownRows, niceAxis, DETAIL_TYPES, ACT_COLOR } from "./actdetails.js";
import { esc, wire } from "./ui.js";

const det = { view: "sessions", by: "type", measure: "count", drill: null, bd: null, bm: null, sel: null, unit: load(KEY.detUnit, "metric") === "imperial" ? "imperial" : "metric" };
const PERIODS = [["week", "Week"], ["month", "Month"], ["quarter", "Quarter"], ["year", "Year"]];
const TYPE_NAME = Object.fromEntries(DETAIL_TYPES);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MI = 0.621371, FT = 3.28084, LB = 2.20462, NB = "\u00a0";
const imp = () => det.unit === "imperial";
const num = (v) => Math.round(v).toLocaleString("en-GB");
const hm = (m) => { m = Math.round(m); const h = Math.floor(m / 60); return h ? h + "h" + NB + String(m % 60).padStart(2, "0") + "m" : m + "m"; };
const dist = (km) => (Math.round((imp() ? km * MI : km) * 10) / 10).toLocaleString("en-GB") + NB + (imp() ? "mi" : "km");
const speed = (kmh) => (Math.round((imp() ? kmh * MI : kmh) * 10) / 10) + NB + (imp() ? "mph" : "km/h");
const climb = (m) => num(imp() ? m * FT : m) + NB + (imp() ? "ft" : "m");
const wt = (kg) => num(imp() ? kg * LB : kg) + NB + (imp() ? "lb" : "kg");
const FMT = { count: num, time: hm, km: dist, steps: num, climb, sets: num, reps: num, weight: wt };
const NAME = { count: "Sessions", time: "Time", km: "Distance", steps: "Steps", climb: "Climb", sets: "Sets", reps: "Reps", weight: "Weight lifted" };
// short figures for the tiles
const k = (v) => (v >= 100000 ? Math.round(v / 1000) + "k" : v >= 10000 ? Math.round(v / 100) / 10 + "k" : v >= 1000 ? Math.round(v / 100) / 10 + "k" : String(Math.round(v)));
const TILE = { count: (v) => String(Math.round(v)), time: (v) => (v >= 3000 ? Math.round(v / 60) + "h" : hm(v)), km: (v) => k(Math.round((imp() ? v * MI : v) * 10) / 10), steps: k, climb: (v) => k(imp() ? v * FT : v) };
const TILE_LABEL = () => ({ count: "sessions", time: "time", km: imp() ? "mi" : "km", steps: "est. steps", climb: (imp() ? "ft" : "m") + " climb" });   // steps are an estimate: the watch gives 15 minute readings, a few percent under Garmin Connect

// ---------- the vertical column chart: axis with faint lines, tap a bar to read its value ----------
function axisFor(m, max) {
  if (m === "time") return max >= 180 ? { f: 1 / 60, s: "h" } : { f: 1, s: "m" };
  if (m === "km") return { f: imp() ? MI : 1, s: imp() ? "mi" : "km" };
  if (m === "weight") return { f: imp() ? LB : 1, s: imp() ? "lb" : "kg" };
  if (m === "climb") return { f: imp() ? FT : 1, s: imp() ? "ft" : "m" };
  return { f: 1, s: "" };
}
function colChart(items, m, names) {   // items: [{ l, v: [value] or [value, earlier], c }]
  const W = 360, Ht = 176, L = 38, R = 6, B = 24, T = 20, n = items.length || 1, slot = (W - L - R) / n, two = items.some((i) => i.v.length > 1), nv = two ? 2 : 1;
  const bw = two ? Math.min(16, slot * 0.36) : Math.min(30, slot * 0.62), fmt = FMT[m];
  const max = Math.max(1, ...items.flatMap((i) => i.v)), ax = axisFor(m, max), { step, top } = niceAxis(max * ax.f), ph = Ht - B - T;
  const sel = det.sel !== null && det.sel < items.length ? det.sel : null;
  const lab = (t) => (t.length > (n > 8 ? 5 : 8) ? t.slice(0, n > 8 ? 4 : 7) + "." : t);
  let grid = "";
  for (let t = 0; t <= top + 1e-9; t += step) {
    const y = Ht - B - (ph * t) / top;
    grid += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y + '" y2="' + y + '" class="dtgl"/><text x="' + (L - 5) + '" y="' + (y + 3) + '" text-anchor="end">' + (t >= 1000 ? Math.round(t / 100) / 10 + "k" : String(Math.round(t * 10) / 10)) + "</text>";
  }
  const bars = items.map((it, i) => {
    const x0 = L + slot * i + (slot - (bw * nv + 2 * (nv - 1))) / 2;
    return '<g style="opacity:' + (sel !== null && sel !== i ? 0.4 : 1) + '">' + it.v.map((v, j) => {
      const h = (ph * v * ax.f) / top, x = x0 + j * (bw + 2);
      return '<rect x="' + x + '" y="' + (Ht - B - h) + '" width="' + bw + '" height="' + Math.max(v ? 2 : 0, h) + '" rx="3" style="fill:' + it.c + (j ? ";opacity:.35" : "") + '"/>' +
        (!two && v && (sel === i || (n <= 7 && sel === null)) ? '<text x="' + (x + bw / 2) + '" y="' + (Ht - B - h - 3) + '" text-anchor="middle" class="dtvl">' + esc(fmt(v)) + "</text>" : "");
    }).join("") + '<text x="' + (L + slot * i + slot / 2) + '" y="' + (Ht - 8) + '" text-anchor="middle"' + (sel === i ? ' class="dtvl"' : "") + ">" + esc(lab(it.l)) + "</text></g>" +
      '<rect x="' + (L + slot * i) + '" y="' + T + '" width="' + slot + '" height="' + (Ht - T) + '" fill="transparent" data-d="sel" data-v="' + i + '"/>';
  }).join("");
  const read = sel !== null ? "<b>" + esc(items[sel].l) + "</b> &middot; " + (two ? esc(names[0]) + " " + esc(fmt(items[sel].v[0])) + " &middot; " + esc(names[1]) + " " + esc(fmt(items[sel].v[1])) : esc(fmt(items[sel].v[0]))) : "Tap a bar to see its value";
  return '<div class="dtread">' + read + '</div><div class="dtchart"><svg viewBox="0 0 ' + W + " " + Ht + '" width="100%" role="img">' + (ax.s ? '<text x="2" y="9" text-anchor="start">' + ax.s + "</text>" : "") + grid + bars + "</svg></div>";
}

// ---------- the screen ----------
export function renderActDetails({ H, rep, usePeriod }) {
  const db = H.db();
  const today = ukToday();
  if (!PERIODS.some((p) => p[0] === rep.period)) usePeriod("year", periodKey(today, "year"));   // Details has no All or Day
  const { period, key } = rep;
  const all = detailSessions(db);
  const gyms = new Map(db.tables.gym.map((g) => [g.id, g.name]));
  const gymName = (id) => gyms.get(id) ?? "Other";
  const w = windows(period, key, today);
  const cur = inRange(all, w.cur), prv = inRange(all, w.prev);
  const inD = (s) => !det.drill || (det.drill.by === "type" ? s.type === det.drill.id : s.gym === det.drill.id);
  const ids = measuresFor(all);
  if (!ids.includes(det.measure)) det.measure = "count";
  const c = totals(cur.filter(inD)), p = totals(prv.filter(inD));
  const first = all[0]?.date;
  const atEnd = key >= periodKey(today, period), atStart = !first || key <= periodKey(first, period);
  const colName = (kk, [from]) => (period === "week" ? Number(from.slice(8)) + " " + MONTHS[Number(from.slice(5, 7)) - 1].slice(0, 3) : period === "month" ? MONTHS[Number(from.slice(5, 7)) - 1] : periodLabel(kk, period));
  const names = [colName(key, w.cur), colName(w.prevKey, w.prev)];
  const word = { week: "last week", month: "last month", quarter: "last quarter", year: "last year" }[period];

  const delta = (m) => {
    const d = measureOf(m, c) - measureOf(m, p);
    if (!d) return '<em class="dtfl">' + (measureOf(m, p) ? "same" : "&ndash;") + "</em>";
    return '<em class="' + (d > 0 ? "dtup" : "dtdn") + '">' + (d > 0 ? "+" : "&minus;") + TILE[m](Math.abs(d)) + "</em>";
  };
  const tiles = '<div class="dttiles" style="grid-template-columns:repeat(' + ids.length + ',minmax(0,1fr))">' + ids.map((m) =>
    '<button class="dttile' + (det.drill ? " off" : det.measure === m ? " on" : "") + '"' + (det.drill ? "" : ' data-d="measure" data-v="' + m + '"') + "><b>" + TILE[m](measureOf(m, c)) + "</b><span>" + TILE_LABEL()[m] + "</span>" + delta(m) + "</button>").join("") + "</div>" +
    '<div class="dtcap">' + (det.drill ? "<b>" + esc(det.drill.by === "type" ? TYPE_NAME[det.drill.id] : gymName(det.drill.id)) + " only</b> &middot; " : "") + "change against " + word + (w.live ? " to the same day (" + Number(w.prev[1].slice(8)) + " " + MONTHS[Number(w.prev[1].slice(5, 7)) - 1].slice(0, 3) + ")" : "") + "</div>";

  let body = "";
  if (!all.length) body = '<div class="muted">Nothing logged yet.</div>';
  else if (det.view === "sessions") body = sessionsHtml(cur, gymName);
  else if (det.drill) body = breakdownHtml(cur, { period, key, gymName, names, label: periodLabel(key, period) });
  else body = compareHtml(cur, prv, gymName, names);

  H.app.innerHTML = '<div class="head top subscreen"><div class="headrow"><button class="back" id="back" aria-label="Reports">&lsaquo;</button><h1>Activities details</h1>' +
    '<span class="dtunit"><button data-d="unit" data-v="metric" class="' + (imp() ? "" : "on") + '">Metric</button><button data-d="unit" data-v="imperial" class="' + (imp() ? "on" : "") + '">Imperial</button></span></div></div>' +
    '<div class="det"><div class="dtchips">' + PERIODS.map(([id, label]) => '<button data-d="period" data-v="' + id + '" class="' + (id === period ? "on" : "") + '">' + label + "</button>").join("") + "</div>" +
    '<div class="repnav"><button data-d="prev" aria-label="Earlier"' + (atStart ? " disabled" : "") + ">&lsaquo;</button><b>" + esc(periodLabel(key, period)) + '</b><button data-d="next" aria-label="Later"' + (atEnd ? " disabled" : "") + ">&rsaquo;</button></div>" +
    tiles + '<div class="dtchips two"><button data-d="view" data-v="sessions" class="' + (det.view === "sessions" ? "on" : "") + '">Sessions</button><button data-d="view" data-v="compare" class="' + (det.view === "compare" ? "on" : "") + '">Compare</button></div>' + body + "</div>";
  wire({ back: H.goBack });
  H.app.onclick = (e) => {
    const t = e.target.closest("[data-d]");
    if (!t) return;
    const a = t.dataset.d, v = t.dataset.v;
    if (a === "sel") { det.sel = det.sel === Number(v) ? null : Number(v); return H.render(); }
    det.sel = null;
    if (a === "period") {
      const [from, to] = periodRange(key, period);
      usePeriod(v, periodKey(today >= from && today <= to ? today : from, v));
    } else if (a === "prev") rep.key = shiftKey(key, period, -1);
    else if (a === "next") rep.key = shiftKey(key, period, 1);
    else if (a === "unit") { det.unit = v; save(KEY.detUnit, v); }
    else if (a === "measure") det.measure = v;
    else if (a === "view") { det.view = v; det.drill = null; }
    else if (a === "by") { det.by = v; det.drill = null; }
    else if (a === "drill") { det.drill = { by: det.by, id: v }; det.bd = null; det.bm = null; }
    else if (a === "undrill") det.drill = null;
    else if (a === "bd") det.bd = v;
    else if (a === "bm") det.bm = v;
    H.render();
  };
}

function sessionsHtml(cur, gymName) {
  const shown = cur.filter((s) => sessionValue(det.measure, s) > 0).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
  if (!shown.length) return '<div class="muted">Nothing in this period.</div>';
  const bold = { count: "time", time: "time", km: "km", steps: "steps", climb: "climb" }[det.measure];
  const days = [...new Set(shown.map((s) => s.date))];
  return days.map((d) => '<div class="dtday">' + esc(periodLabel(d, "day")) + "</div>" + shown.filter((s) => s.date === d).map((s) => {
    const part = {
      time: s.min > 0 ? hm(s.min) : "", km: s.km > 0 ? dist(s.km) : "", speed: s.type === "walking" && s.km > 0 && s.min > 0 ? speed(s.km / (s.min / 60)) : "",
      steps: s.steps > 0 ? num(s.steps) + NB + "steps" : "", climb: s.climb > 0 ? climb(s.climb) + NB + "climb" : "",
    };
    const small = [s.loc || gymName(s.gym), ...["time", "km", "speed", "steps", "climb"].filter((x) => x !== bold && part[x]).map((x) => part[x])].join(" &middot; ");
    return '<div class="dtitem"><div class="dtr1"><span class="dtnm"><i style="background:' + ACT_COLOR[s.type] + '"></i>' + esc(TYPE_NAME[s.type]) + "</span><b>" + (part[bold] || "&ndash;") + "</b></div><small>" + small + "</small></div>";
  }).join("")).join("");
}

function compareHtml(cur, prv, gymName, names) {
  const rows = compareRows(cur, prv, det.by, det.measure, gymName), m = det.measure, fmt = FMT[m];
  const label = (id) => (det.by === "type" ? TYPE_NAME[id] : gymName(id)), color = (id) => (det.by === "type" ? ACT_COLOR[id] : "var(--blue)");
  const walkSpeed = (list) => { const x = list.filter((s) => s.type === "walking" && s.km > 0 && s.min > 0); const mins = x.reduce((n, s) => n + s.min, 0); return mins ? x.reduce((n, s) => n + s.km, 0) / (mins / 60) : 0; };
  const ws = walkSpeed(cur), wp = walkSpeed(prv);
  const chart = rows.length ? colChart(rows.map((r) => ({ l: label(r.id), v: [r.cur, r.prev], c: color(r.id) })), m, names) + '<div class="dtnote">Solid = ' + esc(names[0]) + ", faded = " + esc(names[1]) + "</div>" : "";
  return '<div class="dtsub"><a data-d="by" data-v="type" class="' + (det.by === "type" ? "on" : "") + '">By type</a><a data-d="by" data-v="gym" class="' + (det.by === "gym" ? "on" : "") + '">By gym</a><span>' + NAME[m] + " (tap a tile to change)</span></div>" +
    (rows.length ? chart + '<table class="dttbl"><colgroup><col style="width:34%"><col style="width:21%"><col style="width:21%"><col style="width:24%"></colgroup><tr><th></th><th>' + esc(names[0]) + "</th><th>" + esc(names[1]) + "</th><th>Change</th></tr>" +
      rows.map((r) => { const d = r.cur - r.prev; return '<tr class="clk" data-d="drill" data-v="' + esc(r.id) + '"><td><i style="background:' + color(r.id) + '"></i>' + esc(label(r.id)) + ' <span class="dtchev">&rsaquo;</span></td><td>' + fmt(r.cur) + "</td><td>" + fmt(r.prev) + "</td><td>" +
        (d ? '<em class="' + (d > 0 ? "dtup" : "dtdn") + '">' + (d > 0 ? "&#9650; +" : "&#9660; &minus;") + fmt(Math.abs(d)) + "</em>" : '<em class="dtfl">same</em>') + "</td></tr>"; }).join("") + "</table>" : '<div class="muted">Nothing in this period.</div>') +
    (ws ? '<div class="dtpace"><span>Walking average speed</span><b>' + speed(ws) + (wp ? ' <small>(' + esc(names[1]) + " " + speed(wp) + ")</small>" : "") + "</b></div>" : "");
}

function breakdownHtml(cur, { period, key, gymName, names, label }) {
  const d = det.drill, dims = dimsFor(d.by, d.id), chips = chipsFor(d.by, d.id);
  if (!dims.some((x) => x[0] === det.bd)) det.bd = dims[0][0];
  if (!chips.includes(det.bm)) det.bm = chips[0];
  const dim = det.bd, m = det.bm;
  const name = d.by === "type" ? TYPE_NAME[d.id] : gymName(d.id), col = d.by === "type" ? ACT_COLOR[d.id] : "var(--blue)";
  const rows = breakdownRows(cur, { by: d.by, id: d.id, dim, m, period, key, gymName, typeName: (t) => TYPE_NAME[t] });
  const chart = rows.some((r) => r[1] > 0) ? colChart(rows.map(([l, v]) => ({ l, v: [v], c: col })), m, names) : '<div class="muted">Nothing in this period.</div>';
  const table = dim === "time" || !rows.length ? "" : '<table class="dttbl"><colgroup><col style="width:60%"><col style="width:40%"></colgroup>' + rows.map(([l, v]) => "<tr><td>" + esc(l) + '</td><td class="r">' + FMT[m](v) + "</td></tr>").join("") + "</table>";
  return '<div class="dthead"><button data-d="undrill">&lsaquo; Compare</button><b><i style="background:' + col + '"></i>' + esc(name) + "</b><span>" + esc(label) + "</span></div>" +
    '<div class="dtsub">' + dims.map(([id, n]) => '<a data-d="bd" data-v="' + id + '" class="' + (dim === id ? "on" : "") + '">' + n + "</a>").join("") + "</div>" +
    '<div class="dtchips sm">' + chips.map((id) => '<button data-d="bm" data-v="' + id + '" class="' + (m === id ? "on" : "") + '">' + NAME[id] + "</button>").join("") + "</div>" +
    chart + table + (m === "weight" ? '<div class="dtnote">Weight lifted = weight x reps, added up over the sets (bodyweight exercises add nothing).</div>' : "");
}
