// Gym Log: the Daily report (Progress > Daily), the My targets screen (Settings) and the Home Steps tile. Step 139.
// The sums are in daily.js; this file draws them. Targets are personal and live on this phone (KEY.targets, one set per person).
// reportscreens.js calls renderDaily from renderReport when the Daily button is chosen; app.js hands over what it owns with initDaily.
import { load, save, KEY } from "./storage.js";
import { isImperial, setUnit } from "./units.js";
import { periodLabel, periodKey, periodRange, shiftKey, ukToday, REPORT_PERIODS, PERIOD_LABEL } from "./reports.js";
import { niceAxis } from "./actdetails.js";
import { dayMap, measuresFor, dailyView, homeSteps, targetsOf, perDay, TARGET_INFO, MON } from "./daily.js";
import { esc, wire } from "./ui.js";

const D = {};
export const initDaily = (ctx) => Object.assign(D, ctx);   // { app, db, go, goBack, render, curPerson }

const PERIODS = REPORT_PERIODS.filter((p) => p !== "all");
const NB = "\u00a0", MI = 0.621371;
const imp = () => isImperial();
const dly = { m: "steps", sel: null };
let targetsFrom = "settings";   // where Back on the targets screen goes: Settings, or the Daily report it was opened from
export const targetsBack = () => targetsFrom;

const nf = (v) => Math.round(v).toLocaleString("en-GB");
const k1 = (v) => (Math.round(v * 10) / 10).toLocaleString("en-GB");
const kmText = (km) => k1(imp() ? km * MI : km) + NB + (imp() ? "mi" : "km");
const FMT = { steps: nf, km: kmText, floors: nf, kcal: (v) => nf(v) + NB + "kcal", int: (v) => nf(v) + NB + "min", rhr: (v) => nf(v) + NB + "bpm", hrv: (v) => nf(v) + NB + "ms", endu: nf };
const kfmt = (t) => (t >= 1000 ? Math.round(t / 100) / 10 + "k" : String(Math.round(t * 10) / 10));
const dmText = (d) => Number(d.slice(8)) + " " + MON[Number(d.slice(5, 7)) - 1];
const NOTE = {
  steps: "Steps in sessions come from the watch activities (gym, walks, golf); other steps are the rest of the day.",
  km: "Distance in sessions = the watch activities; other = getting about the rest of the day.",
  floors: "Floors climbed in the day. In sessions = the climb recorded on walks and golf (about 3 m a floor); gym sessions have none.",
  kcal: "Active calories burned (not resting). In sessions = the calories the watch counted for its activities.",
  int: "Intensity minutes (hard minutes count double). In sessions is estimated from heart-rate zones 3 to 5. The weekly health target is 150.",
  rhr: "Resting heart rate (lower is usually better). Shown as a line, because bars would mislead.",
  hrv: "Overnight heart rate variability (higher is usually better).",
  endu: "Garmin endurance score (higher means a better endurance base).",
};

export const targetsAll = () => load(KEY.targets, {});
const saveTarget = (id, key, value) => { const all = targetsAll(); all[id] = { ...targetsOf(all, id), [key]: value }; save(KEY.targets, all); };

const unitSwitch = (att) => '<span class="dtunit"><button ' + att + '="unit" data-v="metric" class="' + (imp() ? "" : "on") + '">Metric</button><button ' + att + '="unit" data-v="imperial" class="' + (imp() ? "on" : "") + '">Imperial</button></span>';

// ---------- the chart: vertical bars (in sessions blue on the rest amber) or a line, with a faint axis and a dashed target line ----------
function chart(items, view, goal, period) {
  const W = 360, Ht = 190, L = 38, R = 6, B = 24, T = 14, n = items.length || 1, slot = (W - L - R) / n, bw = Math.min(26, slot * 0.7), line = !!view.m.line;
  const sel = dly.sel !== null && dly.sel < n ? dly.sel : null, ph = Ht - B - T, f = view.m.id === "km" && imp() ? MI : 1;
  let lo = 0, top, step;
  if (line) {
    const vs = items.filter((i) => i.n).map((i) => i.a);
    if (!vs.length) vs.push(0);
    const mn = Math.min(...vs), mx = Math.max(...vs), nx = niceAxis(Math.max(1, (mx - mn) * 1.4));
    step = nx.step; lo = Math.floor((mn - (mx - mn) * 0.2) / step) * step; top = lo + Math.ceil((mx + (mx - mn) * 0.2 - lo) / step) * step;
    if (top <= lo) top = lo + step;
  } else ({ step, top } = niceAxis(Math.max(1, ...items.map((i) => (i.a + i.b) * f), goal || 0)));
  const y = (v) => Ht - B - (ph * (v - lo)) / (top - lo), xc = (i) => L + slot * i + slot / 2;
  let grid = "";
  for (let t = lo; t <= top + 1e-9; t += step) grid += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(t) + '" y2="' + y(t) + '" class="dtgl"/><text x="' + (L - 5) + '" y="' + (y(t) + 3) + '" text-anchor="end">' + kfmt(t) + "</text>";
  const showLab = (i) => (period === "quarter" ? !!items[i].mk : n <= 14 || i % 7 === 0);
  const labs = items.map((it, i) => (showLab(i) ? '<text x="' + xc(i) + '" y="' + (Ht - 8) + '" text-anchor="middle"' + (sel === i ? ' class="dtvl"' : "") + ">" + esc(it.l) + "</text>" : "")).join("");
  const hit = items.map((it, i) => '<rect x="' + (L + slot * i) + '" y="' + T + '" width="' + slot + '" height="' + (Ht - T) + '" fill="transparent" data-dl="sel" data-v="' + i + '" style="cursor:pointer"/>').join("");
  let body;
  if (line) {
    const pts = items.map((it, i) => (it.n ? [xc(i), y(it.a)] : null));
    let pth = "", pen = false;
    for (const p of pts) { if (p) { pth += (pen ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); pen = true; } else pen = false; }
    body = '<path d="' + pth + '" fill="none" stroke="var(--viz-1)" stroke-width="2"/>' + pts.map((p, i) => (p && (n <= 31 || sel === i) ? '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="' + (sel === i ? 5 : n > 14 ? 2 : 3) + '" fill="' + (sel === i ? "var(--ink)" : "var(--viz-1)") + '"/>' : "")).join("");
  } else {
    body = items.map((it, i) => {
      const x = L + slot * i + (slot - bw) / 2, hb = (ph * (it.b + it.a) * f) / top, ha = (ph * it.a * f) / top;
      return '<g style="opacity:' + (sel !== null && sel !== i ? 0.4 : 1) + '"><rect x="' + x + '" y="' + (Ht - B - hb) + '" width="' + bw + '" height="' + hb + '" rx="2" style="fill:var(--viz-4)"/>' +
        (view.m.split ? '<rect x="' + x + '" y="' + (Ht - B - hb) + '" width="' + bw + '" height="' + ha + '" rx="2" style="fill:var(--viz-1)"/>' : "") + "</g>";
    }).join("");
  }
  const gl = goal ? '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(goal) + '" y2="' + y(goal) + '" stroke="var(--viz-6)" stroke-width="1.5" stroke-dasharray="5 4"/><text x="' + (W - R) + '" y="' + (y(goal) - 3) + '" text-anchor="end" style="fill:var(--viz-6)">goal</text>' : "";
  return '<svg viewBox="0 0 ' + W + " " + Ht + '" width="100%" role="img">' + grid + body + gl + labs + hit + "</svg>";
}

// ---------- the Daily report ----------
// ctx: L (the screen's blocks), tabs (the report buttons, built by renderReport), headTop, rep and usePeriod (the period shared with the other reports).
export function renderDaily({ L, tabs, headTop, rep, usePeriod }) {
  const today = ukToday(), person = D.curPerson();
  if (!PERIODS.includes(rep.period)) usePeriod("month", periodKey(today, "month"));   // Daily has no All or Day
  const { period, key } = rep;
  const days = dayMap(D.db(), person);
  const head = rep.from === "home"
    ? '<div class="head top subscreen"><div class="headrow"><button class="back" id="back" aria-label="Home">&lsaquo;</button><h1>Progress</h1>' + unitSwitch("data-dl") + "</div></div>"
    : headTop("Progress", unitSwitch("data-dl"));
  if (!days.size) {
    D.app.innerHTML = '<div class="pbs rpt">' + head + tabs + '<div class="muted">No daily totals yet. On your laptop run node garmin-export.mjs, then import the file in Settings, Backup &amp; restore.</div></div>';
    L.bind(); wire({ back: D.goBack });
    return;
  }
  const measures = measuresFor(days);
  if (!measures.some((x) => x.id === dly.m)) dly.m = "steps";
  const tg = targetsOf(targetsAll(), person), tv = tg[dly.m] ?? 0;
  const v = dailyView(days, dly.m, period, key, today, tv), m = v.m, fm = FMT[m.id];
  const first = [...days.keys()].sort()[0];
  const atEnd = key >= periodKey(today, period), atStart = key <= periodKey(first, period);
  const f = m.id === "km" && imp() ? MI : 1;
  const goal = tv ? perDay(m.id, tv) * f : 0;
  const dl = v.prevAvg ? v.avg - v.prevAvg : 0;
  const cls = (x) => (Math.abs(x) < 0.5 && m.id !== "km" ? "dtfl" : x * m.good > 0 ? "dtup" : "dtdn");
  const T1 = m.line ? ["average", "lowest " + (v.low ? dmText(v.low) : ""), "highest " + (v.best ? dmText(v.best) : ""), "latest"] : ["a day", "total", "best " + (v.best ? dmText(v.best) : "day"), m.split ? "in sessions" : "days"];
  const big = (x) => (x >= 1e6 ? k1(x / 1e6) + "M" : x >= 1e5 ? Math.round(x / 1000) + "k" : nf(x));
  const val = (d) => days.get(d)[m.total];
  const t1 = m.line ? [fm(v.avg), v.low ? fm(val(v.low)) : "-", v.best ? fm(val(v.best)) : "-", v.latest ? fm(val(v.latest)) : "-"]
    : [fm(v.avg), m.id === "km" ? fm(v.tot) : big(v.tot), v.best ? fm(val(v.best)) : "-", m.split ? (v.tot ? v.pct + "%" : "-") : String(v.all.length)];
  const chg = dl ? '<em class="' + cls(dl) + '">' + (dl > 0 ? "+" : "&minus;") + (m.id === "km" ? kmText(Math.abs(dl)) : m.line ? k1(Math.abs(dl)) : nf(Math.abs(dl))) + "</em>" : '<em class="dtfl">no earlier data</em>';
  const tiles = '<div class="dttiles" style="grid-template-columns:repeat(4,minmax(0,1fr))">' + [0, 1, 2, 3].map((i) => '<div class="dttile off"><b>' + t1[i] + "</b><span>" + T1[i] + "</span>" + (i === 0 ? chg : "<em>&nbsp;</em>") + "</div>").join("") + "</div>" +
    '<div class="dtcap">' + (v.prevFrom ? "change against the same stretch before (" + dmText(v.prevFrom) + " - " + dmText(v.prevTo) + ")" : "nothing earlier to compare with") + "</div>";
  const sel = dly.sel !== null ? v.items[dly.sel] : null;
  const avgWord = (it) => (it.avg ? " a day" : "");
  const read = sel ? "<b>" + esc(sel.full) + "</b> &middot; " + (!sel.n ? "no data" : m.split ? fm(sel.a + sel.b) + avgWord(sel) + " (in sessions " + fm(sel.a) + " &middot; other " + fm(sel.b) + ")" : fm(sel.a) + (sel.avg ? " average" : ""))
    : "Tap a bar to see its value" + (v.items[0]?.avg && !m.line ? " (bars show the average per day)" : "");
  const legend = m.split ? '<span><i class="dlk" style="background:var(--viz-1)"></i>In sessions</span><span><i class="dlk" style="background:var(--viz-4)"></i>Other</span>'
    : '<span><i class="dlk" style="background:var(--viz-1)"></i>' + (v.items[0]?.avg ? "Average of the days" : "Daily reading") + "</span>";
  const goalBtn = tv ? '<button class="dlgoal" data-dl="goal">' + (m.id === "int" ? "Goal " + nf(tv) + " a week" : "Goal " + fm(tv)) + " &rsaquo;</button>" : "";
  const met = tv && m.id !== "int" ? '<span class="dlmet">met on ' + v.met + " of " + v.all.length + " days</span>" : "";
  const meas = L.chips("dlyMeas", measures.map((x) => [x.name, x.id === dly.m, () => { dly.m = x.id; dly.sel = null; D.render(); }]), "choices dlygrid", "mt8");
  const kinds = L.chips("dlyPeriods", PERIODS.map((p) => [PERIOD_LABEL[p], p === period, () => {
    const [a, b] = periodRange(key, period);
    dly.sel = null; usePeriod(p, periodKey(today >= a && today <= b ? today : a, p)); D.render();
  }]), "choices sm fit", "mt8");
  D.app.innerHTML = '<div class="pbs rpt det">' + head + tabs + kinds +
    '<div class="repnav"><button id="dlyPrev" aria-label="Earlier"' + (atStart ? " disabled" : "") + '>&lsaquo;</button><b>' + esc(periodLabel(key, period)) + '</b><button id="dlyNext" aria-label="Later"' + (atEnd ? " disabled" : "") + ">&rsaquo;</button></div>" +
    tiles + meas + '<div class="dtread">' + read + '</div><div class="dtchart">' + chart(v.items, v, goal, period) + "</div>" +
    '<div class="dllegend">' + legend + met + goalBtn + '</div><div class="dtnote dlnote">' + NOTE[m.id] + "</div></div>";
  L.bind();
  wire({
    back: D.goBack,
    dlyPrev: () => { dly.sel = null; rep.key = shiftKey(rep.key, rep.period, -1); D.render(); },
    dlyNext: () => { dly.sel = null; rep.key = shiftKey(rep.key, rep.period, 1); D.render(); },
  });
  D.app.querySelectorAll("[data-dl]").forEach((el) => {
    el.onclick = () => {
      const a = el.dataset.dl, val2 = el.dataset.v;
      if (a === "sel") dly.sel = dly.sel === Number(val2) ? null : Number(val2);
      else if (a === "unit") setUnit(val2);
      else if (a === "goal") return openTargets("report");
      D.render();
    };
  });
}

// ---------- My targets ----------
export function openTargets(from) { targetsFrom = from; D.go("targets"); }

export function renderTargets() {
  const person = D.curPerson(), t = targetsOf(targetsAll(), person);
  const rows = TARGET_INFO.map(([id, name, per, step]) => {
    const shown = id === "km" ? (imp() ? "miles" : "km") + " a day" : per;
    const text = t[id] ? (id === "km" ? kmText(t[id]) : id === "kcal" ? nf(t[id]) + NB + "kcal" : id === "int" ? nf(t[id]) + NB + "min" : nf(t[id])) : "No goal";
    return '<div class="dtitem"><div class="dtr1"><div><span class="dtnm">' + name + "</span><small>" + shown + '</small></div><div class="tgctl"><button data-tg="-1" data-k="' + id + '" aria-label="Less ' + name + '">&minus;</button><b>' + text + '</b><button data-tg="1" data-k="' + id + '" aria-label="More ' + name + '">+</button></div></div></div>';
  }).join("");
  D.app.innerHTML = '<div class="head top subscreen"><div class="headrow"><button class="back" id="back" aria-label="Back">&lsaquo;</button><h1>My targets</h1>' + unitSwitch("data-tg") + "</div></div>" +
    '<div class="det"><div class="dtnote">Your own targets. They draw the dashed goal line on the Daily report and show on Home. Set a measure to 0 for no goal.</div>' + rows +
    '<div class="dtnote">Resting HR, HRV and Endurance are readings, so they have no target. Intensity minutes use the usual weekly figure (150); the chart shows it as a daily share. Targets are kept on this phone.</div></div>';
  wire({ back: D.goBack });
  D.app.querySelectorAll("[data-tg]").forEach((b) => {
    b.onclick = () => {
      if (b.dataset.tg === "unit") { setUnit(b.dataset.v); return D.render(); }
      const info = TARGET_INFO.find((x) => x[0] === b.dataset.k), now = targetsOf(targetsAll(), person)[info[0]];
      const stp = info[0] === "km" && imp() ? 0.8047 : info[3];
      saveTarget(person, info[0], Math.max(0, Math.round((now + stp * Number(b.dataset.tg)) * 1000) / 1000));
      D.render();
    };
  });
}

// ---------- the Home Steps tile ----------
// "" when the watch has given no daily totals yet. A wide tile under the four Overview tiles; the bar shows the latest day against the target.
export function homeStepsTile(period, key) {
  const person = D.curPerson(), days = dayMap(D.db(), person), today = ukToday();
  if (!days.size) return "";
  const h = homeSteps(days, period, key, today), goal = targetsOf(targetsAll(), person).steps, d = h.latest;
  const when = { week: "this week", month: "this month", quarter: "this quarter", year: "this year", all: "all time" }[period];
  const pc = (x) => (goal ? Math.min(100, (100 * x) / goal) : 0);
  const dayName = d ? (d.day === today ? "Today" : periodLabel(d.day, "day")) : "";
  const bar = goal && d ? '<div class="pbar"><i style="width:' + pc(d.steps - d.sSteps) + '%;background:var(--viz-4)"></i><i style="width:' + pc(d.sSteps) + '%;background:var(--viz-1)"></i></div>' : "";
  return '<button class="tile wide" id="stat4"><span class="cap">Steps</span><span class="val">' + nf(h.avg) + ' <small class="inl">a day ' + when + "</small></span>" + bar +
    "<small>" + (d ? dayName + " " + nf(d.steps) + (goal ? " of " + nf(goal) : "") + (d.sSteps ? " &middot; " + nf(d.sSteps) + " in sessions" : "") : "") + "</small></button>";
}
