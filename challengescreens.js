// Gym Log: the Challenges screens (steps 141-143): Overview, Spider, Graphs, Attempts, Log or edit an attempt, and My challenge levels. The rules are in challenges.js;
// the spider and graph drawings are in challengecharts.js;
// this file puts them on screen. app.js hands over what it owns with initChallenges. A bodyweight or height typed on the log screen only
// turns the levels into figures to aim at: it is never saved.
import { TESTS, testOf, LEVEL_NAMES, ensureLevels, levelsOf, levelText, resultText, parseResult, suggestLevel, attemptsOf, yearOf, yearsOf, bestOf, standardCount, levelStep, setTarget, resetLevels, addAttempt, updateAttempt, deleteAttempt } from "./challenges.js";
import { spiderSvg, barsSvg, linesSvg, yearColour, TEST_COLOUR } from "./challengecharts.js";
import { getUnit, setUnit, isImperial } from "./units.js";
import { rowOf } from "./db.js";
import { ukToday } from "./reports.js";
import { KG_PER_LB } from "./gym.js";
import { MON } from "./daily.js";
import { esc, wire } from "./ui.js";

const C = {};
export const initChallenges = (ctx) => Object.assign(C, ctx);   // { app, db, saveDb, go, goBack, render, curPerson, canSeed }

const view = { tab: "over", years: null, msg: "", shown: new Set(TESTS.map((t) => t.id)), picked: null };
let form = null;                 // the attempt being typed
const help = { bw: "", ht: "" }; // this visit only, never saved
const TABS = [["over", "Overview"], ["spider", "Spider"], ["graph", "Graphs"], ["list", "Attempts"]];

const dmy = (d) => Number(d.slice(8)) + " " + MON[Number(d.slice(5, 7)) - 1] + " " + d.slice(0, 4);
const thisYear = () => ukToday().slice(0, 4);
const oneDp = (v) => String(Math.round(v * 10) / 10);
const num = (text) => { const s = String(text).trim().replace(",", "."); return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null; };

// Home tile: the screen starts on the Overview of this year. The levels are written the first time, but only once this phone has
// heard from the database (canSeed), so default levels can never overwrite ones changed on another device.
export function openChallenges() {
  Object.assign(view, { tab: "over", years: new Set([thisYear()]), msg: "", picked: null });
  const person = C.curPerson();
  if (C.canSeed() && rowOf(C.db(), "person", { id: person })) {
    const next = ensureLevels(C.db(), person);
    if (next !== C.db()) C.saveDb(next);
  }
  C.go("challenges");
}

const unitSwitch = () => '<span class="dtunit">' + [["metric", "Metric"], ["imperial", "Imperial"]].map(([v, label]) =>
  '<button data-ch="unit" data-v="' + v + '" class="' + (getUnit() === v ? "on" : "") + '">' + label + "</button>").join("") + "</span>";
const head = (title, extra = "") => '<div class="head top subscreen"><div class="headrow"><button class="back" id="back" aria-label="Back">&lsaquo;</button><h1>' + title + "</h1>" + extra + "</div></div>";
const chip = (act, v, label, on, cls = "") => '<button data-ch="' + act + '" data-v="' + v + '" class="' + (on ? "on" : cls) + '">' + label + "</button>";

function bind(actions) {
  C.app.querySelectorAll("[data-ch]").forEach((b) => {
    b.onclick = () => (b.dataset.ch === "unit" ? (b.dataset.v !== getUnit() && Object.assign(help, { bw: "", ht: "" }), setUnit(b.dataset.v), C.render()) : actions[b.dataset.ch](b.dataset.v));
  });
}

// ---------- Overview and Attempts ----------
function overview(attempts, years) {
  const person = C.curPerson(), unit = getUnit();
  const rows = TESTS.map((t) => {
    const levels = levelsOf(C.db(), person, t.id);
    const lines = years.map((y) => {
      const b = bestOf(attempts, t.id, y);
      return '<div class="chyl"><span class="chyy">' + y + "</span>" + (b
        ? "<b>" + resultText(t.id, b.result, unit) + "</b><small>" + dmy(b.day) + '</small><span class="chpills">' +
          [1, 2, 3].map((l) => '<span class="chpill' + (b.level >= l ? " f l" + l : "") + '">' + LEVEL_NAMES[l][0] + "</span>").join("") + "</span>"
        : '<span class="chna">not attempted</span>') + "</div>";
    }).join("");
    return '<div class="chitem"><span class="chnm">' + t.name + '</span><small class="chlv">' + levels.map((r) => LEVEL_NAMES[r.level][0] + " " + esc(levelText(t.id, r, unit))).join(" &middot; ") + "</small>" + lines + "</div>";
  }).join("");
  const sum = years.map((y) => {
    const got = standardCount(attempts, y), not = TESTS.filter((t) => !bestOf(attempts, t.id, y)).length;
    return "<b>" + y + ":</b> " + got + " of 7 at Standard or better, " + not + " not attempted";
  }).join("<br>");
  return '<div class="chsum">' + sum + "</div>" + rows;
}

function attemptList(attempts, years) {
  const unit = getUnit();
  const list = attempts.filter((a) => years.includes(yearOf(a))).reverse();
  if (!list.length) return '<div class="chnote">No attempts in ' + years.join(", ") + " yet.</div>";
  return list.map((a) => {
    const t = testOf(a.testId);
    const extra = (a.loadKg !== undefined ? " &middot; load " + (isImperial() ? oneDp(a.loadKg / KG_PER_LB) + " lb" : oneDp(a.loadKg) + " kg") : "") +
      (a.reps !== undefined ? " &middot; " + a.reps + " reps" : "") + (a.note ? " &middot; " + esc(a.note) : "");
    return '<button class="chitem" data-ch="edit" data-v="' + esc(a.id) + '"><span class="chr1"><span class="chnm">' + t.name + "</span><b>" + resultText(t.id, a.result, unit) + "</b></span><small>" +
      dmy(a.day) + " &middot; " + (a.level ? LEVEL_NAMES[a.level] : "below Standard") + extra + " &rsaquo;</small></button>";
  }).join("");
}

// ---------- Spider and Graphs ----------
const allLevels = () => Object.fromEntries(TESTS.map((t) => [t.id, levelsOf(C.db(), C.curPerson(), t.id)]));
const key = (colour, text) => '<span><i style="background:' + colour + '"></i>' + text + "</span>";

function spider(attempts, years) {
  const missing = years.flatMap((y) => TESTS.filter((t) => !bestOf(attempts, t.id, y)).map((t) => t.short + (years.length > 1 ? " " + y : "")));
  return '<div class="chchart">' + spiderSvg(attempts, allLevels(), years) + "</div>" +
    '<div class="chkey">' + years.map((y) => key(yearColour(y), y)).join("") + "<span>open dot = not attempted</span></div>" +
    '<div class="chnote">Standard, Elite and Pro are the three rings. Pull-ups, bench, 800 m and plank sit between rings by how close the result is to the next level; deadlift, jump and carry sit on the level you gave.</div>' +
    (missing.length ? '<div class="chnote">Not attempted: ' + missing.join(", ") + "</div>" : "");
}

function graphs(attempts, years) {
  const one = years.length === 1, unit = getUnit();
  const words = (a) => "<b>" + testOf(a.testId).name + "</b> &middot; " + resultText(a.testId, a.result, unit) + " &middot; " + dmy(a.day) + " &middot; " + (a.level ? LEVEL_NAMES[a.level] : "below Standard");
  let read = one ? "Tap a bar to read it" : "Tap a dot to read it";
  if (one && view.picked && view.shown.has(view.picked)) {
    const best = bestOf(attempts, view.picked, years[0]);
    read = best ? words(best) : "<b>" + testOf(view.picked).name + "</b> &middot; not attempted in " + years[0];
  } else if (!one) {
    const a = attempts.find((x) => x.id === view.picked && view.shown.has(x.testId) && years.includes(yearOf(x)));
    if (a) read = words(a);
  }
  return '<div class="chlbl">Tests (tap to show or hide)</div><div class="chgrid">' + TESTS.map((t) => chip("show", t.id, '<i style="background:' + TEST_COLOUR[t.id] + '"></i>' + t.short, view.shown.has(t.id))).join("") + "</div>" +
    '<div class="chread">' + read + '</div><div class="chchart">' + (one ? barsSvg(attempts, allLevels(), years[0], view.shown, view.picked) : linesSvg(attempts, allLevels(), years, view.shown, view.picked)) + "</div>" +
    '<div class="chnote chfix">' + (one ? "One year: the best attempt at each test. Height is the level reached; a dashed stub = not attempted." : "Several years: a dot for every attempt, joined in date order. A line that drops is a decline.") + "</div>";
}

export function renderChallenges() {
  const attempts = attemptsOf(C.db(), C.curPerson()), all = yearsOf(attempts, thisYear());
  view.years ??= new Set([thisYear()]);
  const years = all.filter((y) => view.years.has(y));
  if (!years.length) { years.push(thisYear()); view.years.add(thisYear()); }
  const body = view.tab === "over" ? overview(attempts, years) : view.tab === "list" ? attemptList(attempts, years)
    : view.tab === "spider" ? spider(attempts, years) : graphs(attempts, years);
  C.app.innerHTML = '<div class="chal">' + head("Challenges", unitSwitch()) +
    (view.msg ? '<div class="chmsg">' + esc(view.msg) + "</div>" : "") +
    '<div class="chrow">' + TABS.map(([id, label]) => chip("tab", id, label, view.tab === id)).join("") + "</div>" +
    '<div class="chlbl">Years (tap to show or hide)</div><div class="chrow">' + all.map((y) => chip("year", y, y, view.years.has(y))).join("") + "</div>" +
    body + (view.tab === "over" || view.tab === "list" ? '<button class="chgo" data-ch="log">Log an attempt</button>' : "") +
    (view.tab === "over" ? '<button class="chwide" data-ch="levels">My challenge levels</button>' : "") + "</div>";
  wire({ back: C.goBack });
  C.app.querySelectorAll("[data-bar], [data-dot]").forEach((el) => {
    el.onclick = () => { const id = el.dataset.bar ?? el.dataset.dot; view.picked = view.picked === id ? null : id; C.render(); };
  });
  bind({
    tab: (v) => { view.tab = v; view.msg = ""; view.picked = null; C.render(); },
    show: (v) => { if (!view.shown.delete(v)) view.shown.add(v); view.picked = null; C.render(); },
    year: (v) => { if (!view.years.has(v)) view.years.add(v); else if (years.length > 1) view.years.delete(v); view.msg = ""; view.picked = null; C.render(); },
    log: () => openForm(null),
    levels: () => { resetAsked = false; view.msg = ""; C.go("chalLevels"); },
    edit: (id) => openForm(id),
  });
}

// ---------- Log or edit an attempt ----------
// The boxes hold text in the units on screen. A box left as it was filled keeps the stored figure exactly (no rounding drift).
function shown(testId, v) {
  const k = testOf(testId).kind, imp = isImperial();
  if (k === "reps" || k === "bench") return String(v);
  return oneDp(!imp ? v : k === "jump" ? v / 2.54 : k === "carry" ? v / 0.3048 : v / KG_PER_LB);
}
const shownLoad = (kg) => (kg === undefined ? "" : oneDp(isImperial() ? kg / KG_PER_LB : kg));

function openForm(id) {
  const a = id ? rowOf(C.db(), "challenge_attempt", { id }) : null;
  form = { id: a?.id ?? null, testId: a?.testId ?? "pull-ups", day: a?.day ?? ukToday(), res: "", min: "", sec: "", reps: "5", load: "", note: a?.note ?? "", level: a ? a.level : null, confirm: false, was: null, unit: getUnit() };
  if (a) {
    if (testOf(a.testId).kind === "time") { const s = Math.round(a.result * 100) / 100; form.min = String(Math.floor(s / 60)); form.sec = String(Math.round((s % 60) * 100) / 100).padStart(2, "0"); }
    else form.res = shown(a.testId, a.result);
    form.reps = a.reps !== undefined ? String(a.reps) : "5";
    form.load = shownLoad(a.loadKg);
    form.was = { testId: a.testId, res: form.res, min: form.min, sec: form.sec, load: form.load, result: a.result, loadKg: a.loadKg };
  }
  view.msg = "";
  C.go("chalLog");
}

// The typed result and load as stored figures (null when blank or not sensible).
function figures() {
  const f = form, t = testOf(f.testId), w = f.was && f.was.testId === f.testId ? f.was : null;
  let result;
  if (w && f.res === w.res && f.min === w.min && f.sec === w.sec) result = w.result;
  else if (t.kind === "time") result = (f.min || f.sec) && (num(f.sec || "0") ?? 60) < 60 ? parseResult(f.testId, (f.min || "0") + ":" + (f.sec || "0"), f.unit) : null;
  else result = parseResult(f.testId, f.res, f.unit);
  let loadKg;
  if (t.kind === "bench" || t.kind === "carry") {
    if (w && f.load === w.load) loadKg = w.loadKg;
    else if (f.load.trim()) { const n = num(f.load); loadKg = n === null ? null : Math.round((f.unit === "imperial" ? n * KG_PER_LB : n) * 100) / 100; }
  }
  const reps = t.kind === "dead" ? num(f.reps) : undefined;
  return { result, loadKg, reps };
}

// The level tiles, their figures from the helper box, and whether Save can be tapped. Redrawn on every keystroke (the boxes are not).
function levelArea() {
  const f = form, t = testOf(f.testId), imp = f.unit === "imperial";
  const levels = levelsOf(C.db(), C.curPerson(), f.testId);
  const bw = num(help.bw), ht = num(help.ht);
  const bodyweightKg = bw ? (imp ? bw * KG_PER_LB : bw) : undefined, heightCm = ht ? (imp ? ht * 2.54 : ht) : undefined;
  const { result, loadKg, reps } = figures();
  const sug = result === null ? null : suggestLevel(f.testId, levels, result, { bodyweightKg, heightCm });
  const level = f.level ?? sug;
  const aim = (r) => (t.kind === "dead" && bodyweightKg ? resultText(f.testId, r.target * bodyweightKg, f.unit)
    : (t.kind === "bench" || t.kind === "carry") && bodyweightKg ? "load " + (imp ? oneDp(bw) + " lb" : oneDp(bw) + " kg")
    : t.kind === "jump" && heightCm ? resultText(f.testId, heightCm + r.target, f.unit) : "");
  const tiles = [0, 1, 2, 3].map((l) => {
    const r = levels[l - 1], a = l ? aim(r) : "";
    return '<button data-lv="' + l + '" class="' + (level === l ? "on" : "") + '"><b>' + LEVEL_NAMES[l] + "</b><small>" + (l ? esc(levelText(f.testId, r, f.unit)) + (a ? "<br>" + a : "") : "under Standard") + "</small>" + (sug === l ? "<em>suggested</em>" : "") + "</button>";
  }).join("");
  const why = sug !== null ? "Suggested from your result; tap another to change it." : t.kind === "dead" || t.kind === "jump" ? "Type the helper figure to get a suggestion, or tap the level you reached." : "Tap the level you reached.";
  const ok = result !== null && loadKg !== null && reps !== null && level !== null && f.day && f.day <= ukToday();
  return { tiles, why, ok, data: ok ? { testId: f.testId, day: f.day, result, reps, loadKg, level, note: f.note } : null };
}

export function renderChalLog() {
  if (!form) { C.go("challenges"); return; }
  const f = form, t = testOf(f.testId), imp = f.unit === "imperial";
  const box = (key, label, mode, ph = "") => '<div class="chfld"><input data-fm="' + key + '" inputmode="' + mode + '" value="' + esc(f[key]) + '" placeholder="' + ph + '" aria-label="' + label + '"><span>' + label + "</span></div>";
  const unitLabel = { jump: imp ? "inches" : "cm", reps: "reps", bench: "reps", dead: imp ? "lb" : "kg", carry: imp ? "feet" : "metres" }[t.kind];
  const result = t.kind === "time" ? '<div class="chtwo">' + box("min", "min", "numeric", "0") + box("sec", "sec", "decimal", "00") + "</div>"
    : box("res", unitLabel, t.kind === "reps" || t.kind === "bench" ? "numeric" : "decimal");
  const weightUnit = imp ? "lb" : "kg";
  const helpKey = t.kind === "jump" ? "ht" : "bw";
  const helper = ["dead", "bench", "carry", "jump"].includes(t.kind)
    ? '<div class="chhelp">' + (t.kind === "jump" ? "Your height" : "Bodyweight today") + ", only to show the levels as figures (not saved)" +
      '<div class="chfld"><input data-help="' + helpKey + '" inputmode="decimal" value="' + esc(help[helpKey]) + '" aria-label="' + (t.kind === "jump" ? "Height" : "Bodyweight") + '"><span>' + (t.kind === "jump" ? (imp ? "inches" : "cm") : weightUnit) + "</span></div></div>"
    : "";
  const area = levelArea();
  C.app.innerHTML = '<div class="chal">' + head(f.id ? "Edit attempt" : "Log an attempt") +
    '<div class="chgrid">' + TESTS.map((x) => chip("test", x.id, x.short, x.id === f.testId)).join("") + "</div>" +
    '<div class="chlbl">Date (a rough date is fine for earlier attempts)</div><div class="chfld"><input type="date" data-fm="day" value="' + esc(f.day) + '" max="' + ukToday() + '" aria-label="Date"></div>' +
    '<div class="chlbl">Result</div>' + result +
    (t.kind === "dead" ? box("reps", "reps", "numeric") : "") +
    (t.kind === "bench" || t.kind === "carry" ? box("load", weightUnit + " load", "decimal", "load used") : "") +
    helper + '<div class="chlbl">Level achieved (you decide)</div><div class="chlvs" id="chLevels">' + area.tiles + '</div><div class="chnote" id="chWhy">' + area.why + "</div>" +
    '<div class="chfld"><input data-fm="note" value="' + esc(f.note) + '" placeholder="Note (optional)" maxlength="200" aria-label="Note"></div>' +
    '<button class="chgo" id="chSave"' + (area.ok ? "" : " disabled") + ">" + (f.id ? "Save changes" : "Save attempt") + "</button>" +
    (!f.id ? "" : f.confirm
      ? '<div class="chconfirm">Delete this attempt?<div class="chrow">' + chip("keep", "", "Keep it", false, "safe") + '<button data-ch="yes" class="bad">Delete attempt</button></div></div>'
      : '<button class="chdel" data-ch="del">Delete attempt</button>') + "</div>";

  const refresh = () => {
    const a = levelArea();
    document.getElementById("chLevels").innerHTML = a.tiles;
    document.getElementById("chWhy").textContent = a.why;
    document.getElementById("chSave").disabled = !a.ok;
    bindLevels();
  };
  const bindLevels = () => C.app.querySelectorAll("[data-lv]").forEach((b) => { b.onclick = () => { f.level = Number(b.dataset.lv); refresh(); }; });
  bindLevels();
  C.app.querySelectorAll("[data-fm]").forEach((i) => {
    i.oninput = () => {
      const key = i.dataset.fm;
      f[key] = i.value;
      if (key !== "note" && key !== "day") f.level = null;   // a new figure: suggest again
      refresh();
    };
  });
  C.app.querySelectorAll("[data-help]").forEach((i) => { i.oninput = () => { help[i.dataset.help] = i.value; f.level = null; refresh(); }; });
  wire({
    back: C.goBack,
    chSave: () => {
      const { data } = levelArea();
      if (!data) return;
      const person = C.curPerson();
      C.saveDb(f.id ? updateAttempt(C.db(), f.id, data) : addAttempt(C.db(), person, data));
      view.msg = "Saved " + testOf(data.testId).name + " " + dmy(data.day) + " - " + (data.level ? LEVEL_NAMES[data.level] : "below Standard");
      view.years.add(data.day.slice(0, 4));
      C.go("challenges");
    },
  });
  bind({
    test: (v) => { if (v !== f.testId) Object.assign(f, { testId: v, res: "", min: "", sec: "", load: "", reps: "5", level: null }); C.render(); },
    del: () => { f.confirm = true; C.render(); },
    keep: () => { f.confirm = false; C.render(); },
    yes: () => { C.saveDb(deleteAttempt(C.db(), f.id)); view.msg = "Attempt deleted."; C.go("challenges"); },
  });
}

// ---------- My challenge levels ----------
let resetAsked = false;
export function renderChalLevels() {
  const person = C.curPerson(), unit = getUnit();
  const cards = TESTS.map((t) => '<div class="chitem"><span class="chnm">' + t.name + "</span>" + levelsOf(C.db(), person, t.id).map((r) =>
    '<div class="chlvrow"><span>' + LEVEL_NAMES[r.level] + "</span><button data-ch=\"less\" data-v=\"" + t.id + "|" + r.level + '" aria-label="Lower ' + t.name + " " + LEVEL_NAMES[r.level] + '">&minus;</button><b>' + esc(levelText(t.id, r, unit)) +
    '</b><button data-ch="more" data-v="' + t.id + "|" + r.level + '" aria-label="Raise ' + t.name + " " + LEVEL_NAMES[r.level] + '">+</button></div>').join("") + "</div>").join("");
  C.app.innerHTML = '<div class="chal">' + head("My levels", unitSwitch()) +
    '<div class="chnote">Your own targets. The level you gave on a past attempt stays as it was.</div>' + cards +
    (resetAsked
      ? '<div class="chconfirm">Put all 21 levels back to the originals?<div class="chrow">' + chip("keep", "", "Keep mine", false, "safe") + '<button data-ch="yes" class="bad">Reset levels</button></div></div>'
      : '<button class="chwide" data-ch="reset">Reset to the original levels</button>') + "</div>";
  wire({ back: C.goBack });
  const move = (v, dir) => {
    const [testId, level] = v.split("|"), row = levelsOf(C.db(), person, testId)[level - 1];
    C.saveDb(setTarget(C.db(), person, testId, Number(level), row.target + dir * levelStep(testId, getUnit())));
    C.render();
  };
  bind({
    less: (v) => move(v, -1), more: (v) => move(v, 1),
    reset: () => { resetAsked = true; C.render(); },
    keep: () => { resetAsked = false; C.render(); },
    yes: () => { resetAsked = false; C.saveDb(resetLevels(C.db(), person)); C.render(); },
  });
}

// The line under "Challenges" on Home: "" until there is an attempt this year.
export function homeChallengeLine() {
  const attempts = attemptsOf(C.db(), C.curPerson()), year = thisYear();
  return attempts.some((a) => yearOf(a) === year) ? standardCount(attempts, year) + " of 7 at Standard+" : "";
}
