// Gym Log: the Progress screens: the report summary (Activities, Weight, Heart rate), its Details placeholder, and Personal bests (the list and one exercise).
// Moved out of app.js (step 117). reports.js, pbs.js and charts.js do the sums and drawing; this file builds the screens and keeps their state.
// app.js hands over what the screens need from the rest of the app with initReports({ app, db, go, goBack, render, headTop }); db is a function because the data is replaced on every save.
import { load, save, KEY } from "./storage.js";
import { REPORT_PERIODS, PERIOD_LABEL, CHILD, ACTIVITY_TYPES, LB_PER_KG, periodKey, periodRange, periodLabel, shiftKey, ukToday, firstDay, viewReport, zoneRows, hms, weightText } from "./reports.js";
import { PERIOD_WORDS } from "./overview.js";
import { stackChart, pairChart, compact } from "./charts.js";
import { getUnit } from "./units.js";
import { pbGroups, pbRecords, pbFirstDay, pbBuckets, mergeGroups, slotBest, recordText, chartValue, kgText, PB_CATS, PB_KINDS } from "./pbs.js";
import { $, esc, optionsHtml, selectHtml, muted, subHead, wire, blocks } from "./ui.js";
import { ACT_COLOR } from "./actdetails.js";
import { renderActDetails } from "./detailscreens.js";
import { renderDaily } from "./dailyscreens.js";
const weightFactor = () => (getUnit() === "metric" ? 1 : LB_PER_KG);   // the weight report adds up in the chosen units

const H = {};
export const initReports = (h) => Object.assign(H, h);

// The state of these screens. One period for Home and the reports: choosing it on either screen sets both (usePeriod).
const savedPeriod = load(KEY.period, "month");
export const rep = {
  overview: REPORT_PERIODS.includes(savedPeriod) ? savedPeriod : "month",   // week, month, quarter, year or all: the same five on Home, the reports and the Personal bests screens
  period: null, key: null,   // the report's period ("day" only while zoomed in) and its key; set just below
  tab: "act", from: "progress",   // from: "progress" = the Progress tab itself; "home" = opened from a Home tile (Back returns Home)
  filter: { act: {}, weight: {}, heart: {} },
  pick: null,    // the tapped bar's key
  zones: [],     // zone tiles chosen on the heart-rate report (none = all zones)
};
rep.period = rep.overview;
rep.key = periodKey(ukToday(), rep.period);
export const pb = {
  gym: "all",      // a gym id, or "all"
  cat: "all",      // the tile chosen on the list
  kind: "all",     // the tile chosen on one exercise
  open: null,      // the exercise opened: { exerciseId, limb }
  pick: null,      // the bar tapped: { key, i }
  from: "home",    // where Back from the list goes: Home or Progress
};

// ---------- Personal bests ----------
// Two screens (Awp, 3 Dec): the list of exercises with a chart of the records broken in the period, and one exercise with its own chart.
// Both share the period (the Home period, or All), the gym (All gyms or one) and the colours; pbs.js does the sums. Home counts every gym.
const PB_COLOR = { machine: "var(--viz-1)", weights: "var(--viz-4)", body: "var(--viz-3)", cardio: "var(--viz-2)" };
const PB_SECOND = "var(--viz-7)";   // the second kind of record of an exercise
const PB_NOTE = { machine: "weight and set records", weights: "weight and set records", body: "reps in a set and in a session", cardio: "speed, watts and walks" };

export function openPbs(from) {
  pb.from = from; pb.gym = "all"; pb.cat = "all";
  usePeriod(rep.overview, periodKey(ukToday(), rep.overview));
  H.go("pbs");
}

function pbView() {
  const groups = pbGroups(H.db()), today = ukToday(), first = pbFirstDay(groups);
  const period = rep.period, key = rep.key;
  const [from, to] = (rep.period === "all") ? [first ?? today, today] : periodRange(key, period);
  return { groups, today, first, period, key, from, to, slots: pbBuckets(period, key, first, today) };
}

// Period chips and arrows, shared by both screens.
function pbPeriodBar(L, v) {
  const atEnd = (rep.period === "all") || rep.key >= periodKey(v.today, rep.period);
  const atStart = (rep.period === "all") || !v.first || rep.key <= periodKey(v.first, rep.period);
  return L.chips("pbPeriods", REPORT_PERIODS.map((p) => [PERIOD_LABEL[p], p === rep.period, () => { pb.pick = null; setRepPeriod(p); }])) +
    '<div class="repnav"><button id="pbPrev" aria-label="Earlier"' + (atStart ? " disabled" : "") + '>&lsaquo;</button><b>' + esc(periodLabel(rep.key, rep.period)) +
    '</b><button id="pbNext" aria-label="Later"' + (atEnd ? " disabled" : "") + ">&rsaquo;</button></div>";
}
function pbPeriodWire() {
  wire({
    back: H.goBack,
    pbPrev: () => { rep.key = shiftKey(rep.key, rep.period, -1); pb.pick = null; H.render(); },
    pbNext: () => { rep.key = shiftKey(rep.key, rep.period, 1); pb.pick = null; H.render(); },
  });
}
// The All gyms button and the gym list; gyms is [[id, name, count]].
function pbGymBar(gymList) {
  const name = (id) => (id === "all" ? "Choose a gym…" : esc(gymList.find(([g]) => g === id)[1]) + " (" + gymList.find(([g]) => g === id)[2] + ")");
  return '<div class="choices"><button id="pbAllGyms" class="allgyms' + (pb.gym === "all" ? " active" : "") + '">All gyms</button>' +
    selectHtml("pb.gym", optionsHtml(["all", ...gymList.map(([id]) => id)].filter((id) => id !== "all" || pb.gym === "all"), pb.gym, name)) + "</div>";
}
function pbGymWire() {
  $("pbAllGyms").onclick = () => { pb.gym = "all"; pb.pick = null; H.render(); };
  $("pb.gym").onchange = (ev) => { pb.gym = ev.target.value; pb.pick = null; H.render(); };
}
const pbTiles = (tiles, chosen) =>
  '<div class="pbtiles" style="grid-template-columns:repeat(' + tiles.length + ',1fr)">' +
  tiles.map(([id, label, n, color]) => '<button data-pbtile="' + id + '"' + (id === chosen ? ' class="active"' : "") + "><b>" + n + "</b><span>" + (color ? '<i style="background:' + color + '"></i>' : "") + esc(label) + "</span></button>").join("") + "</div>";
const pbTileWire = (set) => document.querySelectorAll("[data-pbtile]").forEach((b) => { b.onclick = () => { set(b.dataset.pbtile); pb.pick = null; H.render(); }; });
const pbNames = (groups) => [...new Map(groups.filter((g) => g.gymId).map((g) => [g.gymId, g.gymName])).entries()];

export function renderPbs() {
  const L = blocks(), v = pbView();
  const recs = pbRecords(v.groups, v.from, v.to, pb.gym === "all" ? null : pb.gym);
  const count = (c) => recs.filter((r) => r.group.cat === c).length;
  const cats = pb.cat === "all" ? PB_CATS : PB_CATS.filter(([c]) => c === pb.cat);
  const bars = v.slots.map((s) => {
    const inSlot = recs.filter((r) => r.d >= s.from && r.d <= s.to);
    const values = cats.map(([c]) => inSlot.filter((r) => r.group.cat === c).length);
    return { key: s.key, label: s.short, values, text: String(values.reduce((n, x) => n + x, 0)) };
  });
  const gymList = pbNames(v.groups).map(([id, name]) => [id, name, pbRecords(v.groups, v.from, v.to, id).filter((r) => r.group.gymId === id).length]);
  const tiles = [["all", "All", recs.length, null], ...PB_CATS.map(([c, label]) => [c, label, count(c), PB_COLOR[c]])];
  const rowsOf = (cat) => {
    const byEx = new Map();
    for (const r of recs.filter((x) => x.group.cat === cat)) {
      const k = r.group.exerciseId + "|" + r.group.limb;
      byEx.set(k, [...(byEx.get(k) ?? []), r]);
    }
    return [...byEx.values()].sort((a, b) => a[0].group.name.localeCompare(b[0].group.name)).map((rs) => {
      const g = rs[0].group, gymsHere = [...new Set(rs.map((r) => r.group.gymName).filter(Boolean))];
      const pill = (g.limb ? '<span class="pill limb">Single limb</span>' : "") + (g.walk ? '<span class="pill out">Outdoors</span>' : gymsHere.length > 1 ? '<span class="pill">' + gymsHere.length + " gyms</span>" : gymsHere.length ? '<span class="pill">' + esc(gymsHere[0]) + "</span>" : "");
      const small = gymsHere.length > 1 ? gymsHere.map((n) => esc(n) + " " + rs.filter((r) => r.group.gymName === n).length).join(" · ")
        : [...new Set(rs.map((r) => r.kind))].map((k) => PB_KINDS[k].name + " " + recordText(k, rs.find((r) => r.kind === k).v, true, getUnit())).join(" · ");
      return ['<div class="r1"><span><b>' + esc(g.name) + "</b>" + pill + '</span><span><span class="n">' + rs.length + (rs.length === 1 ? " record" : " records") + "</span> &rsaquo;</span></div><small>" + small + "</small>",
        () => { pb.open = { exerciseId: g.exerciseId, limb: g.limb }; pb.kind = "all"; pb.pick = null; H.go("pb"); }];
    });
  };
  const sections = cats.map(([c, label]) => { const rows = rowsOf(c); return rows.length ? '<div class="sub">' + label + "<span>" + PB_NOTE[c] + "</span></div>" + L.items("pbList_" + c, rows) : ""; }).join("");
  H.app.innerHTML = '<div class="pbs">' + subHead("Personal bests", pb.from === "home" ? "Home" : "Progress") + pbPeriodBar(L, v) + pbGymBar(gymList) +
    (pb.gym !== "all" ? '<div class="note">Machines and cardio for ' + esc(gymList.find(([id]) => id === pb.gym)?.[1] ?? "") + " only. Home counts every gym.</div>" : "") +
    pbTiles(tiles, pb.cat) +
    (recs.length ? '<div class="chartbox">' + stackChart({ bars, colors: cats.map(([c]) => PB_COLOR[c]), integer: true, tap: false, name: "New records per " + CHILD_WORD(v.period) }) + "</div>" + muted("New records per " + CHILD_WORD(v.period), "small") : muted("No new personal bests in this period.")) +
    '<div class="scroll">' + (sections || "") + "</div></div>";
  L.bind(); pbPeriodWire(); pbGymWire(); pbTileWire((id) => { pb.cat = id; });
}
const CHILD_WORD = (period) => (period === "all" ? "year" : CHILD[period]);

export function renderPb() {
  const L = blocks(), v = pbView();
  const sibs = v.groups.filter((g) => g.exerciseId === pb.open.exerciseId && g.limb === pb.open.limb);
  const several = sibs.length > 1 && sibs.some((s) => s.gymId);
  const g = several ? (pb.gym === "all" ? mergeGroups(sibs) : sibs.find((s) => s.gymId === pb.gym) ?? mergeGroups(sibs)) : sibs[0];
  const inRange = (r) => r.d >= v.from && r.d <= v.to;
  if (!g.series.some((s) => s.kind === pb.kind)) pb.kind = "all";
  const shown = pb.kind === "all" ? g.series : g.series.filter((s) => s.kind === pb.kind);
  const colorOf = (s) => (g.series.indexOf(s) ? PB_SECOND : PB_COLOR[g.cat]);
  const items = shown.map((s, j) => ({
    values: v.slots.map((sl) => { const b = slotBest(s, sl); return b ? chartValue(s.kind, b.v, getUnit()) : null; }),
    color: colorOf(s), side: shown.length > 1 && g.cat !== "body" && j === 1 ? "R" : "L", shared: g.cat === "body",
  }));
  const has = (sl, j) => items[j].values[v.slots.indexOf(sl)] !== null;
  if (!pb.pick || pb.pick.i >= shown.length || !v.slots.some((sl) => sl.key === pb.pick.key && has(sl, pb.pick.i))) {
    pb.pick = null;
    for (const sl of [...v.slots].reverse()) { const j = shown.findIndex((_, k) => has(sl, k)); if (j >= 0) { pb.pick = { key: sl.key, i: j }; break; } }
  }
  const tiles = [["all", "All", g.series.reduce((n, s) => n + s.recs.filter(inRange).length, 0), null], ...g.series.map((s) => [s.kind, PB_KINDS[s.kind].name, s.recs.filter(inRange).length, colorOf(s)])];
  const gymList = several ? sibs.map((s) => [s.gymId, s.gymName, s.series.reduce((n, x) => n + x.recs.filter(inRange).length, 0)]) : [];
  const withGym = (r) => (r.gymName ? " · " + esc(r.gymName) : "");
  const volume = (r) => (r.kg ? " = " + kgText(r.kg, true, getUnit()) + " × " + r.reps : "");
  let readout = "";
  if (pb.pick) {
    const s = shown[pb.pick.i], b = slotBest(s, v.slots.find((sl) => sl.key === pb.pick.key));
    readout = '<div class="readout"><small>' + esc(periodLabel(b.d, "day")) + withGym(b) + " · New record: " + s.name + "</small><b>" + esc(recordText(s.kind, b.v, false, getUnit())) + "</b>" + esc(volume(b)) +
      "<small>was " + esc(recordText(s.kind, b.prev, true, getUnit())) + (b.n > 1 ? " · best of " + b.n + " records this " + CHILD_WORD(v.period) : "") + "</small></div>";
  } else readout = muted("No personal bests for this choice in this period.");
  const all = shown.flatMap((s) => s.recs.filter(inRange).map((r) => ({ ...r, s }))).sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
  const tag = (g.limb ? '<span class="pill limb">Single limb</span>' : "") + (g.walk ? '<span class="pill out">Outdoors</span>' : g.merged ? '<span class="pill out">All gyms</span>' : g.gymName ? '<span class="pill">' + esc(g.gymName) + "</span>" : '<span class="pill out">All gyms</span>');
  H.app.innerHTML = '<div class="pbs">' + subHead(g.name, "Personal bests") + '<div class="mt8">' + tag + '<span class="pill">' + PB_CATS.find(([c]) => c === g.cat)[1] + "</span></div>" +
    pbPeriodBar(L, v) + (several ? pbGymBar(gymList) : "") + pbTiles(tiles, pb.kind) +
    (items.some((x) => x.values.some((n) => n !== null)) ? '<div class="chartbox">' + pairChart({ slots: v.slots.map((sl) => ({ key: sl.key, short: sl.short })), items, picked: pb.pick, name: "Personal bests of " + g.name }) + "</div>" : "") + readout +
    '<div class="scroll"><div class="sub">Best now</div>' +
    shown.map((s) => '<div class="rec"><span class="d">' + s.name + '</span><span class="v">' + esc(recordText(s.kind, s.best, true, getUnit())) + "</span></div>").join("") +
    '<div class="sub">Records ' + ((rep.period === "all") ? "so far" : PERIOD_WORDS[rep.period]) + "<span>" + all.length + "</span></div>" +
    (all.length ? all.map((r) => '<div class="rec"><span class="d">' + esc(periodLabel(r.d, "day")) + " · " + r.s.name + withGym(r) + '</span><span><div class="v">' + esc(recordText(r.s.kind, r.v, false, getUnit())) + "</div><div class=\"p\">was " + esc(recordText(r.s.kind, r.prev, true, getUnit())) + esc(volume(r)) + "</div></span></div>").join("") : muted("No new record in this period.")) +
    "</div></div>";
  L.bind(); pbPeriodWire(); if (several) pbGymWire(); pbTileWire((id) => { pb.kind = id; });
  document.querySelectorAll("svg [data-key]").forEach((el) => { el.onclick = () => { pb.pick = { key: el.dataset.key, i: Number(el.dataset.i) }; H.render(); }; });
}

// ---------- Reports ----------
// Reports opens a list of reports (Activities, Weight, Heart rate); each is one screen for one period at a time. Arrows step to the next or
// earlier period, the chips change the kind of period, tapping a bar zooms into that smaller period (a month by week, a week by day), and
// the Filter button opens the filters that report has (type, muscle, gym). Each report keeps its own filter. reports.js does the sums.
const ZONE_COLOR = ["var(--viz-neutral)", "var(--zone-1)", "var(--zone-2)", "var(--zone-3)", "var(--zone-4)", "var(--zone-5)"];   // below zone 1, then zones 1 to 5 (one blue; the harder the zone the stronger against the background)
const SESSION_BARS = [["legs", "Legs"], ["arms", "Arms"], ["abs", "Abs"]];
// The reports: id and name.
const REPORTS = [["act", "Activities"], ["weight", "Weight"], ["heart", "Heart rate"], ["daily", "Daily"]];
// One period for Home and the reports: choosing it on either screen sets both.
export function usePeriod(p, key) {
  rep.overview = p; save(KEY.period, p);
  rep.period = p; rep.key = key;
}


function setRepPeriod(p) {
  const [from, to] = periodRange(rep.key, rep.period);
  const today = ukToday();
  usePeriod(p, periodKey(today >= from && today <= to ? today : from, p));
  H.render();
}
const timeTick = (s) => (s >= 3600 ? Math.round(s / 360) / 10 + "h" : Math.round(s / 60) + "m");
// Zone names on the tiles and the table: "Zone 0" is time below zone 1.
const ZONE_NAME = ["Zone 0", "Zone 1", "Zone 2", "Zone 3", "Zone 4", "Zone 5"];
const zoneSecs = (d) => { const r = zoneRows(d.zones); return r.length ? [r[5].seconds, ...r.slice(0, 5).map((x) => x.seconds)] : [0, 0, 0, 0, 0, 0]; };

// ---------- Progress ----------
// The Progress tab opens the report summary on Activities with nothing filtered.
export function openProgress() {
  rep.tab = "act"; rep.from = "progress"; rep.pick = null; rep.zones = [];
  rep.filter = { act: {}, weight: {}, heart: {} };
  usePeriod(rep.overview, periodKey(ukToday(), rep.overview));
  H.go("report");
}

// ---------- One report ----------
// One screen for the three reports: report buttons, period chips, tiles (the key and the filter), one graph, and a summary card that opens Details.
// A report is a summary: gym, muscle and other filters belong on the Details screen (not designed yet).
const chosenOf = () => (rep.tab === "heart" ? rep.zones : rep.filter[rep.tab].types ?? []);

function repTileRows(v) {   // [id, label, text, colour] from the whole period, whatever is chosen
  if (rep.tab === "act") return ACTIVITY_TYPES.map(([id, label]) => [id, label, String(v.data.activities.find((a) => a[0] === id)?.[2] ?? 0), ACT_COLOR[id]]);
  if (rep.tab === "weight") return SESSION_BARS.map(([id, label]) => [id, label, compact((v.data.bySession.find((x) => x[0] === id)?.[2] ?? 0) * weightFactor()), ACT_COLOR[id]]);
  const secs = zoneSecs(v.data), all = secs.reduce((n, x) => n + x, 0);
  return ZONE_NAME.map((name, i) => [i, name, (all ? Math.round((secs[i] / all) * 100) : 0) + "%", ZONE_COLOR[i]]);
}

// The Home Steps tile opens Progress > Daily for the Home period (Daily has no All: that opens the month).
export function openDaily() {
  rep.tab = "daily"; rep.from = "home"; rep.pick = null; rep.zones = [];
  const p = rep.overview === "all" ? "month" : rep.overview;
  usePeriod(p, periodKey(ukToday(), p));
  H.go("report");
}

export function renderReport() {
  const L = blocks();
  const tabs = L.chips("repTabs", REPORTS.map(([id, label]) => [label, id === rep.tab, () => { rep.tab = id; rep.pick = null; H.render(); }]), "choices repsw", "mt8");
  if (rep.tab === "daily") return renderDaily({ L, tabs, headTop: H.headTop, rep, usePeriod });   // step 139: the watch's day totals
  const whole = viewReport(H.db(), rep.period, rep.key);   // tiles
  const chosen = chosenOf();
  const v = rep.tab === "heart" ? whole : viewReport(H.db(), rep.period, rep.key, rep.filter[rep.tab]);   // graph and card
  const first = firstDay(H.db());
  const atEnd = rep.period === "all" || rep.key >= periodKey(ukToday(), rep.period);
  const atStart = rep.period === "all" || !first || rep.key <= periodKey(first, rep.period);
  if (rep.pick && !v.children.some((c) => c.key === rep.pick)) rep.pick = null;
  const pick = rep.pick ? v.children.find((c) => c.key === rep.pick) : null;
  const d = pick ? pick.data : v.data;
  const kinds = L.chips("repPeriods", REPORT_PERIODS.map((p) => [PERIOD_LABEL[p], p === rep.period, () => { rep.pick = null; setRepPeriod(p); }]), "choices sm fit", "mt8");
  const rows = repTileRows(whole);
  const tiles = '<div class="pbtiles" style="grid-template-columns:repeat(' + rows.length + ',minmax(0,1fr))">' + rows.map(([id, label, text, color]) =>
    '<button data-reptile="' + id + '"' + (chosen.includes(id) || chosen.includes(String(id)) ? ' class="active"' : "") + '><b>' + esc(text) + "</b><span>" + '<i style="background:' + color + '"></i>' + esc(label) + "</span></button>").join("") + "</div>";
  let chart = "", card = "", below = "";
  const label = pick ? pick.short : PERIOD_WORDS[rep.period];
  if (rep.tab === "act") {
    const ids = ACTIVITY_TYPES.filter(([id]) => !chosen.length || chosen.includes(id));
    const count = (dd, id) => dd.activities.find((a) => a[0] === id)?.[2] ?? 0;
    chart = stackChart({ bars: v.children.map((c) => ({ key: c.key, label: c.short, values: ids.map(([id]) => count(c.data, id)), text: String(ids.reduce((n, [id]) => n + count(c.data, id), 0)) })),
      colors: ids.map(([id]) => ACT_COLOR[id]), integer: true, picked: rep.pick, name: "Activities per " + CHILD[v.period] });
    const n = ids.reduce((s, [id]) => s + count(d, id), 0);
    card = [label, String(n) + (n === 1 ? " activity" : " activities")];
  } else if (rep.tab === "weight") {
    const ids = SESSION_BARS.filter(([id]) => !chosen.length || chosen.includes(id));
    const kgOf = (dd, id) => dd.bySession.find((x) => x[0] === id)?.[2] ?? 0;
    chart = stackChart({ bars: v.children.map((c) => ({ key: c.key, label: c.short, values: ids.map(([id]) => kgOf(c.data, id) * weightFactor()), text: compact(ids.reduce((n, [id]) => n + kgOf(c.data, id), 0) * weightFactor()) })),
      colors: ids.map(([id]) => ACT_COLOR[id]), picked: rep.pick, name: "Total weight in " + (getUnit() === "metric" ? "kilograms" : "pounds") + " per " + CHILD[v.period] });
    card = [label, weightText(ids.reduce((n, [id]) => n + kgOf(d, id), 0), getUnit())];
  } else {
    const zs = ZONE_NAME.map((_, i) => i).filter((i) => !chosen.length || chosen.includes(i));
    chart = stackChart({ bars: v.children.map((c) => { const s = zoneSecs(c.data); return { key: c.key, label: c.short, values: zs.map((i) => s[i]), text: timeTick(zs.reduce((n, i) => n + s[i], 0)) }; }),
      colors: zs.map((i) => ZONE_COLOR[i]), tick: timeTick, picked: rep.pick, name: "Time in each heart-rate zone per " + CHILD[v.period] });
    const s = zoneSecs(d), total = zs.reduce((n, i) => n + s[i], 0);
    card = [label, hms(total)];
    below = '<div class="scroll"><table class="zt"><tr><th>' + esc(label) + "</th><th>Time</th><th>Share</th></tr>" +
      zs.map((i) => "<tr><td><i style=\"background:" + ZONE_COLOR[i] + '"></i>' + ZONE_NAME[i] + "</td><td>" + hms(s[i]) + "</td><td>" + (total ? Math.round((s[i] / total) * 100) : 0) + "%</td></tr>").join("") + "</table></div>";
  }
  const summary = '<button class="readcard" id="repDet"><span><small>' + esc(card[0]) + "</small><b>" + esc(card[1]) + '</b></span><span class="go">Details &rsaquo;</span></button>';
  H.app.innerHTML = '<div class="pbs rpt">' + (rep.from === "home" ? subHead("Reports", "Home") : H.headTop("Progress", '<button class="mini" id="repPbs">Personal bests &rsaquo;</button>')) + tabs + kinds +
    '<div class="repnav"><button id="repPrev" aria-label="Earlier"' + (atStart ? " disabled" : "") + '>&lsaquo;</button><b>' + esc(v.label) +
    '</b><button id="repNext" aria-label="Later"' + (atEnd ? " disabled" : "") + ">&rsaquo;</button></div>" + tiles +
    (v.children.length ? '<div class="chartbox">' + chart + "</div>" + summary : muted("Nothing logged in this period.")) + below + "</div>";
  L.bind();
  wire({
    back: H.goBack,
    repPrev: () => { rep.key = shiftKey(rep.key, rep.period, -1); rep.pick = null; H.render(); },
    repNext: () => { rep.key = shiftKey(rep.key, rep.period, 1); rep.pick = null; H.render(); },
    repDet: () => H.go("repdet"),
    repPbs: () => openPbs("progress"),
  });
  H.app.querySelectorAll("[data-reptile]").forEach((b) => {
    b.onclick = () => {
      const raw = b.dataset.reptile, id = rep.tab === "heart" ? Number(raw) : raw;
      const list = rep.tab === "heart" ? rep.zones : (rep.filter[rep.tab].types ??= []);
      if (list.includes(id)) list.splice(list.indexOf(id), 1); else list.push(id);
      rep.pick = null; H.render();
    };
  });
  H.app.querySelectorAll("svg [data-key]").forEach((el) => {
    const pickIt = () => { rep.pick = rep.pick === el.getAttribute("data-key") ? null : el.getAttribute("data-key"); H.render(); };
    el.onclick = pickIt;
    el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") pickIt(); };
  });
}

// The screen behind a report's summary card. Gym, muscle group and other filters will live here; not designed yet.
export function renderRepDet() {
  if (rep.tab === "act") return renderActDetails({ H, rep, usePeriod });   // step 132: the sessions behind the Activities summary
  const title = REPORTS.find((r) => r[0] === rep.tab)[1];
  const when = rep.pick ? periodLabel(rep.pick, CHILD[rep.period] ?? rep.period) : periodLabel(rep.key, rep.period);
  H.app.innerHTML = subHead(title + " details", "Reports") + '<div class="note mt8">' + esc(when) + "</div>" +
    muted("Details are coming: the sessions behind this summary, with filters for gym, muscle group and more.");
  wire({ back: H.goBack });
}
