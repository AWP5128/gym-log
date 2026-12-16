// Gym Log: the screens and what they do. Saved data goes through storage.js and store.js,
// and the small HTML and page helpers are in ui.js.
import { sessionTypes, exercisesForGroup } from "./exercises.js";
import { toNumber, manualPb } from "./settings.js";
import { configOf, globalDefaultsOf, effectiveConfigOf, warmupRepsOf, ownWarmupRepsOf, savedExtraOf } from "./defaults.js";
import {
  makeSet, isLimbSet, setText, todaysSets, defaultsFor, removeLastSet, weightOptions, setsForGym, isDoneToday, markDone, unmarkDone, weightCaption,
} from "./log.js";
import {
  formatTime, workoutHasSets, startWorkout, isRunning, workoutElapsed, machineElapsed, machineStart, isStopped, stopMachine, restartMachine,
  runMachines, endWorkout, cleanWorkout,
} from "./timer.js";
import { hasExtras, extraOptions, totalWeight, splitForFrom } from "./extras.js";
import {
  isCardio, makeCardioSet, todaysEntries, describeEntry, entryBoxes, describeTime,
  setSpeed, clockText, chooseDuration, chooseStart, endOf,
} from "./cardio.js";
import {
  exerciseList, convert, LIST_KINDS, listKindOf, listDefaultOf, kindCounts, chooseListKind, isSmallList, commonFirst,
} from "./gym.js";
import {
  migrateLegacy, supportsWarmup, neverIds, useIds, isSingle, } from "./store.js";
import { overview, kmText, miText, activityList, ACTIVITY_KINDS, OVERVIEW_PERIODS, PERIOD_WORDS } from "./overview.js";
import { backupAge } from "./backup.js";
import { muscleOf, muscleLabel, partnerGroups, pairedPartners, getPairs, setPairs, addPair, removePair, pairedWith, ANY_DAY_SUPERSET } from "./superset.js";
import { KEY, load, loadList, save, removeOldKeys } from "./storage.js";
import { toStoreV4, readStore, readSets } from "./schema4.js";
import { openDb, useGym, useDefault, gymsOf, gymNameOf, putPerson, putSets, gymOf, gymsViewOf, customOfDb, personOf } from "./db.js";
import { SYNC } from "./config.js";
import { emptySync } from "./sync.js";
import { planAdopt, adoptedDb } from "./adopt.js";
import { runSync } from "./syncglue.js";
import { makeRemote } from "./remote.js";
import { periodKey, ukToday } from "./reports.js";
import { pbGroups, pbCardGroup, cardBests, newBests, newBestLines, localDayOf } from "./pbs.js";
import { initSetup, renderSetup, renderEdit } from "./setupscreens.js";
import { initData, renderBackup, renderGarmin, renderSignin, acct, haveAccount, getAuth } from "./datascreens.js";
import { initGyms, renderGyms, renderGymEdit, renderGymItemAdd, renderGymItemEdit, renderGymSet, renderGymAdd, renderGymHidden } from "./gymscreens.js";
import { rep, pb, initReports, usePeriod, openProgress, openPbs, renderReport, renderRepDet, renderPbs, renderPb } from "./reportscreens.js";
import {
  $, esc, optionsHtml, selectHtml, field, numField, cols, muted, ghostBtn, subHead, wire, blocks, tabsHtml, icon,
} from "./ui.js";

// ---------- Saved data ----------
// Logged sets live inside the saved version 4 data.
const savedStore = load(KEY.store, null);
// `db` is the saved version 4 data as tables (see db.js), kept equal to what was last saved. It always exists: a phone with
// nothing saved gets a first store, and saved data this version cannot read is kept aside (never thrown away) before that.
let db = savedStore && savedStore.setsInTables === true ? openDb(savedStore) : null;
let sets = db ? readSets(db) ?? [] : [];
let dbIsNew = false;   // true when the tables were made just now and still have to be saved
if (!db) {
  const old = readStore(savedStore);
  db = openDb(old ? toStoreV4(old, []) : null);
  if (!db) {
    if (savedStore) save(KEY.unreadable, savedStore);
    db = openDb(toStoreV4(migrateLegacy({}), []));
  }
  dbIsNew = true;
}
let done = loadList(KEY.done);       // exercises finished today: { exerciseId, date }
// The workout timer: started by opening the first exercise, stopped by End workout. A workout
// left over from an earlier day is dropped.
let workout = cleanWorkout(load(KEY.workout, null), Date.now());

// Step 29d: sync (off unless config.js says so). dataVersion counts saves, so a sync round that overlapped a save is thrown away.
let syncState = load(KEY.sync, null) ?? emptySync();
let syncTimer = null;
let syncing = false;
let dataVersion = 0;
// The exercise list of the current gym is worked out once and kept here; anything that changes the data clears it.
let exCache = null;
// One gym as the screens use it, read from the tables.
const gymById = (id) => gymOf(db, id);
const saveV4 = (v4) => { save(KEY.store, v4); db = openDb(v4); };
if (dbIsNew) { save(KEY.store, db); dataVersion++; scheduleSync(); }
else removeOldKeys();   // the saved tables were read as they are: the old flat copies and upgrade safety copies are not needed any more
// Every visit starts in the default gym (not saved until something else is).
db = useDefault(db);

// Stage C: the screens read the current person's settings at the current gym straight from the store.
const myConfig = (id) => configOf(peopleView(), curPerson(), curGym(), id);                  // this machine's own settings
const myEffective = (id) => effectiveConfigOf(peopleView(), curPerson(), curGym(), id);      // with the every-machine defaults filled in
const myDefaults = () => globalDefaultsOf(peopleView(), curPerson());
const myWarmupReps = (id, key) => warmupRepsOf(peopleView(), curPerson(), curGym(), id, key);
const myOwnWarmupReps = (id, key) => ownWarmupRepsOf(peopleView(), curPerson(), curGym(), id, key);
const mySavedExtra = (id, kind, key) => savedExtraOf(peopleView(), curPerson(), curGym(), id, kind, key);

// Which gym and which person: read from the tables.
const curGym = () => db.currentGym;
const curPerson = () => db.currentPerson;
const curDefaultGym = () => db.defaultGym;

// The whole nested store (for the backup file, the safety copy, the summaries and the sync), read from the tables when it is
// needed. Worked out once per saved version of the tables.
let wholeMemo = { db: null, store: null };
const wholeStore = () => {
  if (wholeMemo.db !== db) wholeMemo = { db, store: readStore(db) };
  return wholeMemo.store;
};

// The gyms and added exercises as the machines-file and add-gym functions want them, read from the tables.
let gymsMemo = { db: null, view: null };
const gymsView = () => {
  if (gymsMemo.db !== db) gymsMemo = { db, view: gymsViewOf(db) };
  return gymsMemo.view;
};

// The current person as the settings functions want them ({ people: { id: person } }), read from the tables
// Worked out once per saved version of the tables.
let peopleMemo = { db: null, pid: null, view: null };
const peopleView = () => {
  const pid = curPerson();
  if (peopleMemo.db !== db || peopleMemo.pid !== pid) {
    const p = personOf(db, pid);
    peopleMemo = { db, pid, view: { people: p ? { [pid]: p } : {} } };
  }
  return peopleMemo.view;
};

// Saves tables and works out the sets the unconverted screens use from them; clears the kept exercise list.
function adopt(v4) {
  saveV4(v4);
  sets = readSets(db) ?? sets;   // the sets are read back from the tables too
  exCache = null;
}
// A change made here: saved as tables, and a sync is planned.
function saveDb(next) {
  adopt(next);
  dataVersion++;
  scheduleSync();
}

// Saves what the store functions give for one person (the current one): that person's rows go into the tables.
const savePerson = (next, pid = curPerson()) => saveDb(putPerson(db, pid, next.people[pid]));

// Saves the new list of sets (after one was logged or taken back): the session rows are worked out from the list again,
// and `sets` is read back from the tables.
const saveSets = (next) => saveDb(putSets(db, next));

const chooseGym = (id) => saveDb(useGym(db, id));

// The current gym's equipment in the shape the screens use, plus any exercises you added that the gym
// has not saved anything for yet.
const exList = () => (exCache ??= [
  ...exerciseList(gymById(curGym()) || {}),
  ...customOfDb(db).filter((c) => !gymById(curGym())?.equipment?.[c.id]),
]);
const gymSets = () => setsForGym(sets, curGym());   // only the sets done at the current gym
// The gyms and their names, read from the tables.
const gyms = () => gymsOf(db);
const gymName = (id) => gymNameOf(db, id);

// The selected session. Whatever is selected is remembered and is what Quick start uses.
let session = { type: "legs", mode: "heavy", ...load(KEY.session, {}) };
const THEMES = [["light", "Light"], ["dark", "Dark"], ["auto", "Auto"]];   // Auto follows the phone
const savedTheme = load(KEY.theme, "auto");
let theme = THEMES.some(([id]) => id === savedTheme) ? savedTheme : "auto";
if (!sessionTypes.some((t) => t.id === session.type)) session.type = "legs";
if (session.mode !== "volume") session.mode = "heavy";

// ---------- What is on screen ----------
let screen = "home";
let showMore = false;      // show less common exercises on the list
let listKind = null;       // the kind of exercise shown on the list (machines, dumbbells...); null means the gym's default
let showDone = true;       // is the "completed" list open on the Training screen?
let pickMore = false;      // show less common exercises when picking a superset partner
let pickOther = false;     // show the other sessions' exercises when picking a superset partner
let rememberPair = false;  // save the next pair picked from another session
let pickAll = false;       // show every exercise when picking a partner, not only the ones paired with this exercise
let panels = [];           // exercises on the logging page: one, or two when supersetting

const app = $("app");
const typeInfo = (id) => sessionTypes.find((t) => t.id === id);
const hasDayType = () => typeInfo(session.type).weights;             // Legs and Arms only
const dayMode = () => (hasDayType() ? session.mode : null);          // "heavy", "volume" or null
const modeKey = () => (dayMode() === "heavy" ? "Heavy" : "Volume");  // sessions without a day type use the Volume settings
const sessionLabel = (s) => {
  const t = typeInfo(s.type);
  return t.weights ? t.label + " · " + (s.mode === "volume" ? "Volume" : "Heavy") : t.label;
};

// Text from a box to a whole number above zero, or null if blank or invalid.
function wholeOrNull(text) {
  const n = toNumber(text);
  return n !== null && Math.round(n) > 0 ? Math.round(n) : null;
}

// ---------- Timers ----------
// The workout starts by itself when you open an exercise and stops when you tap End workout.
// A machine's clock runs while it is on the logging page (or the superset picker) and is not
// finished. Times come from the clock, so they stay right when the phone sleeps.
// One clock per exercise at each gym (the same exercise at another gym has its own).
const mkey = (id) => curGym() + "|" + id;
function syncTimers() {
  const want = (screen === "exercise" || screen === "pick")
    ? panels.filter((p) => !isDoneToday(done, p.ex.id, curGym()) && !isStopped(workout, mkey(p.ex.id))).map((p) => mkey(p.ex.id))
    : [];
  if (want.length > 0 && !isRunning(workout)) workout = startWorkout(Date.now());
  if (!isRunning(workout)) return;
  workout = runMachines(workout, want, Date.now());
  save(KEY.workout, workout);
}

// The total workout time, shown on every screen except the machine page while a workout is on.
// After End workout it stays visible on the exercise list only.
function timeBar() {
  if (!workout) return "";
  if (!isRunning(workout)) return "";
  return '<div class="timebar"><span>' + (isRunning(workout) ? "Workout" : "Workout finished") + "</span>" +
    '<span class="tm" data-t="workout">' + formatTime(workoutElapsed(workout, Date.now())) + "</span></div>";
}

// Keeps the screen on while a workout is running and the app is on screen (where the phone supports it).
let wakeLock = null;
let waking = false;
async function keepAwake() {
  if (waking || !("wakeLock" in navigator)) return;
  waking = true;
  try {
    const want = isRunning(workout) && document.visibilityState === "visible";
    if (want && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } else if (!want && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { wakeLock = null; }
  waking = false;
}

// Updates the clocks on screen once a second without redrawing the page.
function tick() {
  keepAwake();
  const now = Date.now();
  document.querySelectorAll("[data-t]").forEach((el) => {
    const t = el.dataset.t;
    el.textContent = formatTime(t === "workout" ? workoutElapsed(workout, now) : machineElapsed(workout, t.slice(2), now));
  });
}
setInterval(tick, 1000);
document.addEventListener("visibilitychange", tick);

// ---------- Moving between screens ----------
// Where each screen's Back button (and the phone's back gesture) goes.
const BACK = {
  setup: "start", edit: "setup", exercise: "start", pick: "exercise",
  backup: "settings", signin: "settings", garmin: "backup", pb: "pbs", repdet: "report", gyms: "settings", gymEdit: "gyms", gymAdd: "gyms", gymItemAdd: "gymEdit", gymItemEdit: "gymEdit", gymSet: "gymEdit", gymHidden: "gyms",
};
const SCREENS = {
  start: renderStart, exercise: renderExercise, pick: renderPick, setup: renderSetup,
  home: renderHome, activities: renderActivities, settings: renderSettings,
  edit: renderEdit, backup: renderBackup, signin: renderSignin, garmin: renderGarmin, report: renderReport, repdet: renderRepDet, pbs: renderPbs, pb: renderPb,
  gyms: renderGyms, gymEdit: renderGymEdit, gymAdd: renderGymAdd, gymItemAdd: renderGymItemAdd, gymItemEdit: renderGymItemEdit, gymSet: renderGymSet, gymHidden: renderGymHidden,
};

// The screens that show the bottom tabs, and where each tab goes.
// Every screen shows the tabs; a deeper screen lights the tab it belongs to.
const TAB_OF = {
  home: "home", start: "train", exercise: "train", pick: "train", activities: "activities", report: "progress", repdet: "progress", pbs: "progress", pb: "progress",
  settings: "settings", setup: "settings", edit: "settings", backup: "settings", signin: "settings", garmin: "settings",
  gyms: "settings", gymEdit: "settings", gymAdd: "settings", gymItemAdd: "settings", gymItemEdit: "settings", gymSet: "settings", gymHidden: "settings",
};
const TAB_GO_SCREENS = { home: 1, start: 1, activities: 1, settings: 1 };
const TAB_GO = { home: "home", train: "start", activities: "activities", progress: "report", settings: "settings" };

function render() {
  syncTimers();
  SCREENS[screen]();
  const tab = TAB_OF[screen];
  document.body.classList.toggle("hastabs", !!tab);
  document.body.classList.toggle("ontrain", screen === "start");
  document.body.classList.toggle("onpb", screen === "pbs" || screen === "pb");
  if (!tab) return;
  app.insertAdjacentHTML("beforeend", tabsHtml(tab));
  document.querySelectorAll("#tabs button").forEach((b) => { b.onclick = () => { if (screen === "exercise" || screen === "pick") panels = []; if (b.dataset.tab === "progress") { if (screen !== "report" || rep.from !== "progress") openProgress(); } else if (screen !== TAB_GO[b.dataset.tab]) go(TAB_GO[b.dataset.tab]); }; });
}

function go(name) {
  screen = name;
  armBack();
  render();
  window.scrollTo(0, 0);
}

function goBack() {
  if (screen === "exercise") panels = [];
  go(screen === "report" ? "home" : screen === "pbs" ? (pb.from === "home" ? "home" : "report") : BACK[screen]);
}

// The phone's back button or gesture steps back one screen instead of closing the app.
function armBack() {
  if (!history.state || !history.state.armed) history.pushState({ armed: true }, "");
}
window.addEventListener("popstate", () => {
  if (!(screen in TAB_GO_SCREENS) && !(screen === "report" && rep.from === "progress")) goBack();   // on a tab screen, back leaves the app as usual
});

// The exercises to show now (the common ones until "Show less common" is tapped) and that button.
// small: a short list shows everything, less common ones last, with no button.
function commonSplit(list, expanded, id, small = false) {
  const { shown, hasMore } = commonFirst(list, expanded, small);
  return { shown, toggle: hasMore ? ghostBtn(id, (expanded ? "Hide" : "Show") + " less common") : "" };
}

// ---------- Start screen ----------
// ---------- Home, Activities and Settings (the bottom tabs) ----------
const headTop = (title, extra = "") => '<div class="head top"><div class="headrow">' + (title ? "<h1>" + esc(title) + "</h1>" : "") + extra + "</div></div>";
initReports({ app, db: () => db, go, goBack, render, headTop });
initGyms({ app, db: () => db, sets: () => sets, go, goBack, render, saveDb, gymById, gymName, gyms, curGym, curPerson, curDefaultGym, gymsView, chooseGym });
initData({ afterSignIn: () => scheduleSync(500), app, db: () => db, sets: () => sets, go, goBack, render, saveDb, curGym, curPerson, gymsView, wholeStore, screen: () => screen, getLastSync: () => lastSync });

function renderHome() {
  const L = blocks();
  const tiles = [["Training", "dumb", "start"], ["Progress", "chart", "progress"], ["Activities", "act", "activities"], ["Goals", "target", null], ["Set up", "gear", "setup"], ["Coming soon", "plus", null]];
  const gymBox = '<div class="gymsel">' + selectHtml("gymSel", optionsHtml(gyms().map((g) => g.id), curGym(), (id) => esc(gymName(id)))) + "</div>";
  const o = overview(db, rep.overview);
  const when = PERIOD_WORDS[rep.overview];
  app.innerHTML =
    headTop("Gym Log", gymBox) +
    (isRunning(workout)
      ? '<div class="resume"><div class="t">Workout running<small>' + esc(sessionLabel(session)) + '</small></div><span class="tm" data-t="workout">' + formatTime(workoutElapsed(workout, Date.now())) + '</span><button id="resume">Resume</button></div>'
      : "") +
    '<div class="sec">Your fitness</div><div class="nav">' +
    tiles.map(([label, ic, to], i) => '<button id="nav' + i + '"' + (to ? "" : ' class="ph"') + ">" + icon(ic) + "<span>" + label + "</span>" + (label === "Goals" ? '<span class="soon">SOON</span>' : "") + "</button>").join("") + "</div>" +
    '<div class="sec">Overview</div>' + L.chips("period", OVERVIEW_PERIODS.map(([id, label]) => [label, id === rep.overview, () => { usePeriod(id, periodKey(ukToday(), id)); render(); }]), "choices sm fit") + '<div class="stats">' +
    [["Strength", icon("dumb"), String(o.strength), "sessions " + when], ["Walking", icon("act"), kmText(o.walkKm), miText(o.walkKm) + " " + when],
      ["Activities", icon("chart"), String(o.activities), when], ["Personal bests", icon("trophy"), String(o.bests), when]]
      .map(([label, ic, val, sub], i) => '<button class="tile" id="stat' + i + '">' + ic + '<span class="cap">' + label + '</span><span class="val">' + val + '</span><small>' + sub + "</small></button>").join("") + "</div>";
  tiles.forEach(([, , to], i) => { if (to) $("nav" + i).onclick = () => (to === "progress" ? openProgress() : go(to)); });
  TILE_TYPES.forEach((types, i) => { $("stat" + i).onclick = () => drill(types); });
  $("stat3").onclick = () => openPbs("home");
  L.bind();
  wire({ resume: () => { showMore = false; listKind = null; go("start"); } });
  $("gymSel").onchange = (ev) => { listKind = null; chooseGym(ev.target.value); render(); };
}

// The Strength, Walking and Activities tiles open the Activities report for the Home period, showing just those types.
const TILE_TYPES = [["legs", "arms", "abs"], ["walking"], []];
function drill(types) {
  rep.tab = "act"; rep.from = "home"; rep.pick = null; rep.zones = [];
  rep.filter.act = { types };
  usePeriod(rep.overview, periodKey(ukToday(), rep.overview));
  go("report");
}

let actKind = "all";   // which activities the Activities tab shows

function renderActivities() {
  const L = blocks();
  const v = activityList(db, actKind);
  app.innerHTML = headTop("Activities") +
    L.chips("actKinds", ACTIVITY_KINDS.map(([id, label]) => [label + " " + v.counts[id], id === actKind, () => { actKind = id; render(); }]), "choices sm fit", "mt12") +
    (v.rows.length
      ? v.rows.map((r) => '<div class="actrow">' + esc(r.title) + "<small>" + esc(r.detail) + "</small></div>").join("") + (v.more ? muted("Showing the newest " + v.rows.length + ". " + v.more + " older ones are not shown.") : "")
      : muted(v.counts.all ? "Nothing of this kind yet." : "No Garmin activities saved yet. Import a Garmin file from Settings, Backup & restore."));
  L.bind();
}

function setTheme(id) { theme = id; save(KEY.theme, id); document.documentElement.dataset.theme = id; render(); }

function renderSettings() {
  const age = backupAge(load(KEY.lastBackup, null));
  const L = blocks();
  app.innerHTML =
    headTop("Settings") +
    '<div class="sec">Gym</div>' +
    L.items("setGyms", [["Gyms<small>In use: " + esc(gymName(curGym())) + "</small>", () => go("gyms")]]) +
    '<div class="sec">Personal</div>' +
    L.items("setSetup", [["Set up exercises<small>" + esc(sessionLabel(session)) + "</small>", () => go("setup")]]) +
    '<div class="sec">Appearance</div>' +
    L.chips("themes", THEMES.map(([id, label]) => [label, id === theme, () => setTheme(id)])) +
    '<div class="sec">Data</div>' +
    L.items("setData", [...(haveAccount() ? [["Sign in<small>" + (acct.step === "in" ? "Signed in as " + esc(acct.email) : acct.step === "out" ? "Signed out" : "Account and sync") + "</small>", () => go("signin")]] : []),
      ["Backup &amp; restore<small>Last backup: " + esc(age.text) + ". Also holds Garmin import.</small>", () => go("backup")]]);
  L.bind();
}

// ---------- Training: choose the session, then the exercises ----------
// Choosing a session or day type changes the lists and is remembered straight away.
const choose = (change) => { Object.assign(session, change); listKind = null; showMore = false; save(KEY.session, session); render(); };

function renderStart() {
  const t = typeInfo(session.type);
  const all = sessionPool().filter(inLists).map(personal);   // this session's exercises, plus pull-ups on a legs or arms day
  const finished = all.filter((e) => isDoneToday(done, e.id, curGym()));
  const open = all.filter((e) => !isDoneToday(done, e.id, curGym()));
  // One kind of exercise at a time keeps the list short (machines, dumbbells, barbells, body weight).
  const present = LIST_KINDS.map((k) => k.id).filter((k) => all.some((e) => listKindOf(e) === k));
  const openCounts = kindCounts(open);
  const kind = chooseListKind(present, openCounts, listKind, listDefaultOf(gymById(curGym())));
  const openKind = open.filter((e) => listKindOf(e) === kind);
  const small = isSmallList(openKind.length);   // the number the chip shows: finished exercises are not counted
  const { shown, toggle } = commonSplit(openKind, showMore, "more", small);

  let message = "";
  if (all.length === 0) message = "No exercises here yet. You will be able to add some in a later step.";
  else if (shown.length === 0 && openKind.length === 0 && open.length > 0) message = "Nothing left in this list. The other lists still have exercises.";
  else if (shown.length === 0 && finished.length > 0) message = open.length === 0 ? "All done for today. Nice work." : "All the main exercises are done.";

  const L = blocks();
  const gymBox = '<div class="gymsel">' + selectHtml("gymSel", optionsHtml(gyms().map((g) => g.id), curGym(), (id) => esc(gymName(id)))) + "</div>";
  const clock = isRunning(workout)
    ? '<span class="clock"><span data-t="workout">' + formatTime(workoutElapsed(workout, Date.now())) + '</span><button id="endWorkout">End</button></span>'
    : "";
  app.innerHTML = '<div class="train">' +
    headTop("", gymBox + clock + '<button class="chipbtn" id="setupBtn" aria-label="Set up ' + esc(sessionLabel(session)) + '">' + icon("gear") + "</button>") +
    L.chips("types", sessionTypes.map((st) => [st.label, st.id === session.type, () => choose({ type: st.id })]), "choices", "mt10") +
    (t.weights ? L.chips("modes", [["volume", "Volume"], ["heavy", "Heavy"]].map(([mode, label]) => [label, session.mode === mode, () => choose({ mode })]), "choices", "mt8") : "") +
    '<div class="area avail"><div class="sechead"><span class="sec">Available exercises</span><span class="left">' + shown.length + " left</span></div>" +
    (present.length > 1
      ? L.chips("kinds", present.map((k) => [LIST_KINDS.find((x) => x.id === k).label + " " + openCounts[k], k === kind, () => { listKind = k; showMore = false; render(); }]), "choices sm fit", "mt8")
      : "") +
    '<div class="scroll">' + L.items("list", shown.map((e) => [esc(e.name), () => openExercise(e)])) + (message ? muted(message) : "") + toggle + "</div></div>" +
    '<div class="area done"><button class="sechead ruled" id="doneToggle"><span class="sec">Completed exercises<span class="tag">' + finished.length + '</span></span><span class="chev">' + (showDone ? "&#9662;" : "&#9656;") + "</span></button>" +
    '<div class="scroll">' + L.items("doneList", !showDone ? [] : finished.map((e) => {
      const n = todaysSets(gymSets(), e.id).length;
      const what = isCardio(e) ? (n === 1 ? " session" : " sessions") : n === 1 ? " set" : " sets";
      return ["<span>&#10003; " + esc(e.name) + "</span><small>" + n + what + " &rsaquo;</small>", () => openExercise(e)];
    })) + "</div></div></div>";

  L.bind();
  wire({
    setupBtn: () => go("setup"),
    more: () => { showMore = !showMore; render(); },
    doneToggle: () => { showDone = !showDone; render(); },
    endWorkout: () => {
      const empty = !workoutHasSets(workout, sets);   // nothing logged: End throws the workout away
      if (!confirm(empty ? "Nothing was logged. Discard this workout?" : "End the workout and stop the timer?")) return;
      workout = empty ? null : endWorkout(workout, Date.now());
      save(KEY.workout, workout);
      render();
    },
  });
  $("gymSel").onchange = (ev) => { listKind = null; chooseGym(ev.target.value); render(); };
}

// ---------- Exercise screen ----------
// The logging page shows one exercise, or two when supersetting. Every exercise uses the same
// compact card with its own weight, reps, Log set, Undo and Finish buttons.

// A machine's settings as the logging page uses them. Exercises with no warm-up set have no warm-up weight.
function cfgFor(e) {
  const cfg = myEffective(e.id);
  if (!supportsWarmup(e)) { cfg.startHeavy = null; cfg.startVolume = null; }
  return cfg;
}

function resetPanel(p) {
  const cfg = cfgFor(p.ex);
  const key = modeKey();
  // Single limb: the weight and left/right reps follow the last single limb set; two limb sets follow the two limb ones.
  const mine = gymSets().filter((s) => s.exerciseId === p.ex.id);
  const lastLimb = [...mine].reverse().find(isLimbSet);
  const pool = p.single && lastLimb ? gymSets().filter((s) => s.exerciseId !== p.ex.id || isLimbSet(s)) : p.single ? gymSets() : gymSets().filter((s) => !isLimbSet(s));
  const d = defaultsFor(p.ex, pool, cfg, dayMode() ?? "volume");
  p.reps = d.reps;
  p.left = p.single && lastLimb ? lastLimb.repsLeft : d.reps;
  p.right = p.single && lastLimb ? lastLimb.repsRight : d.reps;
  p.weight = d.weight;
  // The warm-up set (the first set of the day, when a warm-up weight is set) uses the warm-up reps.
  if (cfg["start" + key] !== null && todaysSets(gymSets(), p.ex.id).length === 0) {
    p.reps = myWarmupReps(p.ex.id, key);
  }
  if (!hasExtras(p.ex)) return;
  // Machines with extras: keep the stack weight and extra already chosen when the total is unchanged
  // (the next set at the same weight), otherwise work them out from the total.
  if (p.pin !== undefined && totalWeight(p.pin, p.extra) === d.weight) return;
  const s = splitForFrom((kind) => mySavedExtra(p.ex.id, kind, key), p.ex, d.weight, cfg, key);
  p.pin = s.pin;
  p.extra = s.extra;
}

// Single limb logging is on for this exercise in this person's setup; the panel's own switch (default both limbs) then offers left and right reps.
const canSingle = (e) => !isCardio(e) && e.kind !== "time" && isSingle(peopleView(), curPerson(), curGym(), e.id);

function newPanel(e) {
  if (isCardio(e)) return newCardioPanel(e);
  const p = { ex: e, weight: 0, reps: 5 };
  resetPanel(p);
  return p;
}

function openExercise(e) {
  panels = [newPanel(e)];
  go("exercise");
}

// The list of extra weights a machine offers, with "None" first.
const extraSelectHtml = (id, e, chosen) =>
  selectHtml(id, '<option value="0">None</option>' + optionsHtml(extraOptions(e), chosen, (x) => "+" + x + " " + e.unit));

// The personal bests card (pbs.js, the same records as the Personal bests screen): a machine shows this gym's, weights the best of every gym,
// bodyweight the best set and session, a single limb its own. A typed-in best is a floor for weight and set. Groups are worked out again only when the saved tables change.
let cardCache = { db: null, groups: [] };
const cardGroups = () => {
  if (cardCache.db !== db) cardCache = { db, groups: db ? pbGroups(db) : [] };
  return cardCache.groups;
};
const BEST_LABEL = { machine: "Best here", weights: "Best (all gyms)", body: "Best", cardio: "Best here" };

// The bests line(s) under the notes (a time exercise has none).
function bestsText(e, limb = false) {
  if (e.kind === "time") return "";
  const g = pbCardGroup(cardGroups(), e.id, curGym(), limb);
  const lines = cardBests(g, manualPb(myConfig(e.id)), e.unit);
  if (!lines.length) return "No personal best yet";
  return esc(BEST_LABEL[g?.cat ?? "machine"]) + ": " + lines.map((l) => esc(l.name) + " <b>" + esc(l.text) + "</b>").join(" &middot; ");
}

// What a set about to be logged beats (judged before it is saved): a list of kinds, shown as "New best weight" lines.
const setBeats = (e, p, limb) => e.kind === "time" ? [] : newBests(pbCardGroup(cardGroups(), e.id, curGym(), limb),
  { kg: e.unit === "lb" ? convert(p.weight, "lb", "kg") : p.weight, reps: limb ? p.left + p.right : p.reps }, localDayOf(new Date()), manualPb(myConfig(e.id)), e.unit);

// Shown under the Log set button after a set that broke a record. p.pb is a list of kinds.
const newBestHtml = (p) => (p.pb || []).length
  ? newBestLines(p.pb).map((t) => '<div class="star">&#9733; ' + esc(t) + "</div>").join("")
  : "";

// Two or more exercises on the page (a superset): compact cards, with one shared Today list above them.
const shortName = (e) => e.name.replace(/ machine$/i, "");
// Today's sets of every strength exercise on the page, oldest first, each with the panel it belongs to.
function mergedToday() {
  return panels.filter((p) => !isCardio(p.ex)).flatMap((p) => {
    const warm = cfgFor(p.ex)["start" + modeKey()] !== null;
    return todaysSets(gymSets(), p.ex.id).map((s, n) => ({ s, p, label: warm && n === 0 ? "Warm-up" : "Set " + (warm ? n : n + 1) }));
  }).sort((a, b) => (a.s.time < b.s.time ? -1 : a.s.time > b.s.time ? 1 : 0));
}
function todayAllHtml() {
  const rows = mergedToday();
  const list = rows.map((r, n) => '<div class="set sm' + (n === rows.length - 1 ? " last" : "") + '"><span class="tag">' + esc(shortName(r.p.ex)) + '</span><span class="n">' + r.label +
    '</span><span class="ok">&#10003;</span><span class="w">' + esc(setText(r.s, r.p.ex.unit)) + "</span></div>").join("");
  return '<div class="card"><div class="todayhead"><span class="cap">Today' + (rows.length > 3 ? '<span class="earlier">&uarr; ' + (rows.length - 3) + " earlier</span>" : "") + "</span>" +
    (rows.length ? '<div class="acts"><button class="mini" id="undoAll">&#8630; Undo</button></div>' : "") + "</div>" +
    (rows.length ? '<div class="sets sup" id="setsAll">' + list + "</div>" : '<div class="muted small mt6">No sets yet</div>') + "</div>";
}
// Undo the newest set of any exercise on the page.
function undoAll() {
  const last = mergedToday().pop();
  if (!last) return;
  last.p.pb = null;
  saveSets(removeLastSet(sets, last.p.ex.id, curGym()));
  resetPanel(last.p);
  render();
}

// The slim header of a machine: Back (or Remove, in a superset), the name, Single limb when the exercise offers it, the machine's clock.
function panelHead(p, i, limbBox) {
  const e = p.ex;
  const single = panels.length === 1;
  return '<div class="head' + (single ? " top" : "") + '"><div class="headrow">' +
    (single ? '<button class="back" id="back" aria-label="Back">&lsaquo;</button>' : '<button class="back" id="remove' + i + '" aria-label="Remove">&times;</button>') +
    "<h1>" + esc(e.name) + "</h1>" + limbBox +
    '<span class="tm clock" data-t="m:' + esc(mkey(e.id)) + '">' + formatTime(machineElapsed(workout, mkey(e.id), Date.now())) + "</span></div></div>";
}

// The logging screen: the sets so far (Undo beside them), then the weight and reps, then notes and bests.
function panelHtml(p, i) {
  if (isCardio(p.ex)) return cardioPanelHtml(p, i);
  const e = p.ex;
  const cfg = cfgFor(e);
  const key = modeKey();
  const today = todaysSets(gymSets(), e.id);
  const hasWarmup = cfg["start" + key] !== null;
  const totalSets = cfg["sets" + key] + (hasWarmup ? 1 : 0);
  const complete = today.length >= totalSets;
  const progress = complete
    ? "All " + totalSets + " sets done"
    : "Set " + (today.length + 1) + " of " + totalSets + (hasWarmup && today.length === 0 ? " (warm-up)" : "");
  const finished = isDoneToday(done, e.id, curGym());
  const compact = panels.length > 1;
  const withExtras = hasExtras(e);
  const limbOn = canSingle(e) && p.single;
  const shown = withExtras ? p.pin : p.weight;     // the stack weight, or the whole weight when there is no stack
  const notes = cfg.notes ? '<div class="note">' + esc(cfg.notes).replace(/\n/g, "<br>") + "</div>" : "";

  const rows = today.map((s, n) => '<div class="set' + (n === today.length - 1 ? " last" : "") + '"><span class="n">' +
    (hasWarmup && n === 0 ? "Warm-up" : "Set " + (hasWarmup ? n : n + 1)) + '</span><span class="ok">&#10003;</span><span class="w">' + esc(setText(s, e.unit)) + "</span></div>").join("");
  const acts = today.length === 0 ? "" :
    '<button class="mini" id="undo' + i + '">&#8630; Undo</button>';
  const todayCard = '<div class="card"><div class="todayhead"><span class="cap">Today' +
    (today.length > 3 ? '<span class="earlier">&uarr; ' + (today.length - 3) + " earlier</span>" : "") + '</span><div class="acts">' + acts + "</div></div>" +
    (today.length === 0 ? '<div class="muted small mt6">No sets yet</div>' : '<div class="sets" id="sets' + i + '">' + rows + "</div>") + "</div>";

  // A weight shown as a big number; the select over it opens the phone's own picker.
  const tile = (cap, value, select, wide) => '<div class="tile' + (wide ? " wide" : "") + '"><span class="cap">' + cap + '</span><span class="val">' + value +
    '</span><span class="chev">&#9662;</span>' + select + "</div>";
  const unitSmall = "<small>" + e.unit + "</small>";
  const weightSel = selectHtml("weightSel" + i, optionsHtml(weightOptions(e, shown), shown, (w) => w + " " + e.unit));
  // Machines with extras: a stack tile and an extra tile, with the total below. Other exercises: one weight tile and an "Other weight" box.
  const weightHtml = withExtras
    ? '<div class="tiles">' + tile(weightCaption(e), shown + unitSmall, weightSel) +
      tile("Extra", p.extra ? "+" + p.extra + unitSmall : "None", extraSelectHtml("extraSel" + i, e, p.extra)) + "</div>" +
      (compact ? "" : '<div class="total"><span class="cap">Total</span><b>' + p.weight + " <small>" + e.unit + "</small></b></div>")
    : '<div class="tiles">' + tile(weightCaption(e), shown + unitSmall, weightSel, true) + "</div>" +
      "<details><summary>Other weight (" + e.unit + ")</summary>" +
      '<div class="other"><input id="otherW' + i + '" type="number" inputmode="decimal" step="any" placeholder="e.g. 12.5"><button id="otherBtn' + i + '">Set</button></div></details>';
  const step = (id, n, label) => '<div class="reps"><div class="num"><b>' + n + "</b><small>" + label + '</small></div><div class="btns"><button class="step" id="' + id + "Minus" + i + '">&minus;</button><button class="step" id="' + id + "Plus" + i + '">+</button></div></div>';
  const repsHtml = limbOn
    ? '<div class="lr">' + step("lft", p.left, "left") + step("rgt", p.right, "right") + '</div><div class="lrtotal">Total ' + (p.left + p.right) + " reps</div>"
    : '<div class="reps"><button class="step" id="rMinus' + i + '">&minus;</button><div class="num"><b>' + p.reps + "</b><small>reps</small></div>" + '<button class="step" id="rPlus' + i + '">+</button></div>';
  const dots = Array.from({ length: totalSets }, (_, n) => '<i class="' + (n < today.length ? "done" : n === today.length ? "now" : "") + '"></i>').join("");
  const limbBox = canSingle(e) ? '<label class="chk"><input type="checkbox" id="limbChk' + i + '"' + (p.single ? " checked" : "") + ">Single limb</label>" : "";
  const best = bestsText(e, limbOn);
  if (compact) {
    // A superset: this exercise's name, its own Finish, the set it is on and the weight, then the tiles and one row of reps and Log set.
    const logBtn = '<button class="log' + (complete ? " full" : "") + '" id="logBtn' + i + '">Log set</button>';
    const info = cfg.notes || best ? '<details class="cinfo"><summary>' + (cfg.notes && best ? "Notes and best" : cfg.notes ? "Notes" : "Best") + "</summary>" + notes + (best ? '<div class="bests"><span class="what">' + best + "</span></div>" : "") + "</details>" : "";
    return '<div class="card cp"><div class="ch"><b>' + esc(shortName(e)) + "</b>" +
      (finished ? "" : '<button class="mini fin' + (complete ? " go" : "") + '" id="finish' + i + '">Finish</button>') +
      "<span>" + progress.replace(" (warm-up)", "") + " &middot; " + p.weight + " " + e.unit + '</span><button class="mini" id="remove' + i + '" aria-label="Remove">&times;</button></div>' +
      (finished ? '<div class="finished">&#10003; Finished for today</div><button class="outline" id="reopen' + i + '">Reopen exercise</button>'
        : '<div class="steps">' + dots + "</div>" + (limbBox ? '<div class="cplimb">' + limbBox + "</div>" : "") + weightHtml +
          (limbOn ? repsHtml + logBtn : '<div class="row2">' + repsHtml + logBtn + "</div>") + newBestHtml(p)) + info + "</div>";
  }
  const selection = finished
    ? '<div class="finished">&#10003; Finished for today</div><button class="outline" id="reopen' + i + '">Reopen exercise</button>'
    : '<div class="card"><div class="steps">' + dots + '</div><div class="steplabel"><button class="mini fin' + (complete ? " go" : "") + '" id="finish' + i + '">Finish</button><span>' + (complete ? "" : "<i></i>") + progress + "</span></div>" +
      weightHtml + repsHtml +
      '<button class="log' + (complete ? " full" : "") + '" id="logBtn' + i + '">Log set</button>' + newBestHtml(p) + "</div>";
  const bests = best || panels.length === 1
    ? '<div class="bests"><span class="what">' + best + "</span>" + (panels.length === 1 ? '<button class="mini" id="superset">+ Superset</button>' : "") + "</div>"
    : "";
  return panelHead(p, i, limbBox) + todayCard + selection + notes + bests;
}

function setDone(next) {
  done = next;
  save(KEY.done, done);
}

function bindPanel(p, i) {
  if (isCardio(p.ex)) return bindCardioPanel(p, i);
  const e = p.ex;
  const $ = (id) => document.getElementById(id) ?? {};   // a finished exercise has no weight or reps boxes, only Reopen
  // After the logged sets change: save them, work out the next defaults and redraw.
  const setsChanged = (next) => { saveSets(next); resetPanel(p); render(); };

  $("weightSel" + i).onchange = (ev) => {
    const v = Number(ev.target.value);
    if (!hasExtras(e)) {
      p.weight = v;
      if (p.pb) { p.pb = null; render(); }   // changing the weight clears the "New best" line
      return;
    }
    p.pb = null;
    p.pin = v;
    p.weight = totalWeight(p.pin, p.extra);
    render();
  };
  if ($("extraSel" + i)) {
    $("extraSel" + i).onchange = (ev) => {
      p.pb = null;
      p.extra = Number(ev.target.value);
      p.weight = totalWeight(p.pin, p.extra);
      render();
    };
  }
  if ($("limbChk" + i)) {
    $("limbChk" + i).onchange = (ev) => { p.single = ev.target.checked; p.pb = null; resetPanel(p); render(); };
  }
  if ($("sets" + i)) $("sets" + i).scrollTop = $("sets" + i).scrollHeight;   // the newest sets in view
  wire({
    lftMinus: () => { p.left = Math.max(0, p.left - 1); render(); },
    lftPlus: () => { p.left += 1; render(); },
    rgtMinus: () => { p.right = Math.max(0, p.right - 1); render(); },
    rgtPlus: () => { p.right += 1; render(); },
    otherBtn: () => {
      const v = parseFloat($("otherW" + i).value);
      if (Number.isFinite(v) && v >= 0) { p.weight = v; p.pb = null; render(); }
    },
    rMinus: () => { p.reps = Math.max(0, p.reps - 1); p.pb = null; render(); },
    rPlus: () => { p.reps += 1; p.pb = null; render(); },
    logBtn: () => {
      const limb = canSingle(e) && p.single;
      p.pb = setBeats(e, p, limb);   // judged before the set is saved
      setsChanged([...sets, makeSet({ exerciseId: e.id, weight: p.weight, reps: limb ? p.left + p.right : p.reps, ...(limb ? { repsLeft: p.left, repsRight: p.right } : {}), mode: dayMode() || undefined, gymId: curGym(), unit: e.unit })]);
    },
    undo: () => { p.pb = null; setsChanged(removeLastSet(sets, e.id, curGym())); },
    // Sets are saved as you log them. Finish marks only this exercise as done for today and takes it
    // off the list. If it was one of a superset, the other exercise stays on the page.
    finish: () => {
      setDone(markDone(done, e.id, curGym()));
      panels.splice(i, 1);
      go(panels.length === 0 ? "start" : "exercise");
    },
    reopen: () => { setDone(unmarkDone(done, e.id, curGym())); render(); },
    // Take this exercise off the page without finishing it. Its sets are kept.
    remove: () => { panels.splice(i, 1); go("exercise"); },
  }, i);
}

// ---------- Cardio machines on the logging page ----------
// One entry per machine per day: a start time, a duration, the distance in the machine's unit and (optionally) average
// watts. The machine's own clock starts when the machine is opened: that moment is the default start and the clock's
// time when Stop is pressed is the default duration. The Start box and the Minutes and Seconds boxes override them (the
// user may forget to start or stop). The end time is start + duration, worked out and stored. Stop freezes the clock
// (it stays stopped even if you leave the page) so the distance and watts can be typed in afterwards; Finish then saves
// the entry and finishes the exercise, and is highlighted once a distance is in. A distance may be left out after a
// warning (no speed or best then). Restart takes a Stop back. Distances are saved in metres. Undo puts the entry back in
// the boxes so it can be corrected and finished again. The "working" setting on a cardio machine's Set up screen is a
// target time in minutes (workVolume), shown on the card as a reminder.
function newCardioPanel(e) {
  return { ex: e, min: "", sec: "", distance: "", watts: "", pb: null };   // startText stays undefined until the user edits the start
}

// "End: 07:42" once the duration is known (typed, or the clock is stopped); until then Stop decides it.
function cardioEndText(p) {
  const stopped = isStopped(workout, mkey(p.ex.id));
  const d = chooseDuration(toNumber(p.min), toNumber(p.sec), stopped ? machineElapsed(workout, mkey(p.ex.id), Date.now()) : 0);
  if (!d) return "End: set when you press Stop";
  const start = chooseStart({ text: p.startText, timerStart: machineStart(workout, mkey(p.ex.id)), minutes: d.minutes });
  return start ? "End: " + clockText(endOf(start, d.minutes)) : "End: check the start time";
}

const distanceLabel = (unit) => (unit === "m" ? "Distance (metres)" : unit === "mi" ? "Distance (miles)" : "Distance (km)");

function cardioPanelHtml(p, i) {
  const e = p.ex;
  const cfg = myConfig(e.id);
  const today = todaysEntries(gymSets(), e.id);
  const showWatts = e.watts !== false;
  const lines = cardBests(pbCardGroup(cardGroups(), e.id, curGym()), null, e.unit, showWatts);
  const bests = '<div class="muted small mt8">' +
    (lines.length > 0 ? lines.map((l) => "<div>Best " + esc(l.name.toLowerCase()) + " here <b>" + esc(l.text) + "</b></div>").join("") : "<div>No personal best yet</div>") + "</div>";
  const notes = cfg.notes ? '<div class="note">' + esc(cfg.notes).replace(/\n/g, "<br>") + "</div>" : "";
  const logged = today.length > 0;
  const startVal = p.startText ?? clockText(new Date(machineStart(workout, mkey(e.id)) ?? Date.now()));
  const target = cfg.workVolume !== null && cfg.workVolume !== undefined ? '<div class="muted small">Target ' + esc(describeTime(cfg.workVolume)) + "</div>" : "";
  const inputs = target +
    field("cStart" + i, "Start", '<input class="field" id="cStart' + i + '" type="time" value="' + esc(startVal) + '">') +
    cols(numField("cMin" + i, "Minutes", p.min, "timer"), numField("cSec" + i, "Seconds", p.sec, "timer")) +
    '<div class="muted small" id="cEnd' + i + '">' + esc(cardioEndText(p)) + "</div>" +
    '<div class="muted small mb8">Start and time come from the machine clock. Type over them if you forgot to start or stop.</div>' +
    (showWatts ? cols(numField("cDist" + i, distanceLabel(e.unit), p.distance), numField("cWatts" + i, "Avg watts (optional)", p.watts))
               : numField("cDist" + i, distanceLabel(e.unit), p.distance));
  const newBest = (p.pb || []).map((t) => '<div class="finished mt8">&#9733; ' + esc(t) + "</div>").join("");
  const stopped = isStopped(workout, mkey(e.id));
  const ready = toNumber(p.distance) > 0;
  const finishHtml = isDoneToday(done, e.id, curGym())
    ? '<div class="finished">&#10003; Finished for today</div><button class="outline" id="reopen' + i + '">Reopen exercise</button>'
    : "";
  const buttons = stopped
    ? '<div class="logrow"><button class="link" id="restart' + i + '">Restart</button><button class="' + (ready ? "primary" : "outline") + '" id="finishCardio' + i + '">Finish</button></div>'
    : '<div class="logrow"><span class="progress">Add distance and watts after Stop</span><button class="primary" id="stop' + i + '">Stop</button></div>';
  return panelHead(p, i, "") + '<div class="card">' +
    notes + bests +
    (logged
      ? '<div class="muted small mt10">Logged today: ' + esc(describeEntry(today[today.length - 1], e.unit)) +
        ' <button class="link" id="undo' + i + '">Undo</button></div>' + newBest
      : inputs + buttons) +
    finishHtml + "</div>";
}

function bindCardioPanel(p, i) {
  const e = p.ex;
  for (const [key, id] of [["min", "cMin"], ["sec", "cSec"], ["distance", "cDist"], ["watts", "cWatts"]]) {
    const el = $(id + i);
    if (el) el.oninput = (ev) => {
      p[key] = ev.target.value;
      if (key === "min" || key === "sec") showEnd();
      const btn = $("finishCardio" + i);
      if (key === "distance" && btn) btn.className = toNumber(p.distance) > 0 ? "primary" : "outline";   // highlight once a distance is in
    };
  }
  const showEnd = () => { const el = $("cEnd" + i); if (el) el.textContent = cardioEndText(p); };
  if ($("cStart" + i)) $("cStart" + i).oninput = (ev) => { p.startText = ev.target.value; showEnd(); };
  wire({
    stop: () => {
      const now = Date.now();
      if (chooseDuration(toNumber(p.min), toNumber(p.sec), machineElapsed(workout, mkey(e.id), now)) === null) { alert("The clock has not started: type the minutes."); return; }
      workout = stopMachine(workout, mkey(e.id), now);
      save(KEY.workout, workout);
      render();
    },
    restart: () => {
      workout = restartMachine(workout, mkey(e.id));
      save(KEY.workout, workout);
      render();
    },
    finishCardio: () => {
      if (todaysEntries(gymSets(), e.id).length > 0) return;
      const now = new Date();
      const duration = chooseDuration(toNumber(p.min), toNumber(p.sec), machineElapsed(workout, mkey(e.id), now.getTime()));
      if (duration === null) { alert("Enter the time."); return; }
      const start = chooseStart({ text: p.startText, timerStart: machineStart(workout, mkey(e.id)), minutes: duration.minutes, now });
      if (start === null) { alert("Enter the start time, like 07:30."); return; }
      const distance = toNumber(p.distance);
      const hasDistance = distance !== null && distance > 0;
      if (!hasDistance && !confirm("No distance entered, so no speed or new best. Finish without it?")) return;
      const entry = makeCardioSet({ exerciseId: e.id, minutes: duration.minutes, distance: hasDistance ? distance : null, unit: e.unit, watts: e.watts === false ? undefined : toNumber(p.watts), gymId: curGym(), start, now });
      p.pb = newBestLines(newBests(pbCardGroup(cardGroups(), e.id, curGym()), { speed: setSpeed(entry), watts: entry.watts }, localDayOf(new Date()))).map((t) => t + " here");   // judged before the entry is saved
      saveSets([...sets, entry]);
      setDone(markDone(done, e.id, curGym()));   // Finish also finishes the exercise; the card stays up to show the new best
      render();
    },
    undo: () => {
      const entry = todaysEntries(gymSets(), e.id).pop();
      Object.assign(p, entry ? entryBoxes(entry, e.unit) : {}, { pb: null });   // the old start and duration come back as overrides
      saveSets(removeLastSet(sets, e.id, curGym()));
      setDone(unmarkDone(done, e.id, curGym()));   // back to the stopped card: fix the details and Finish again
      render();
    },
    reopen: () => { setDone(unmarkDone(done, e.id, curGym())); render(); },
    remove: () => { panels.splice(i, 1); go("exercise"); },
  }, i);
}

function renderExercise() {
  // One machine: its header has the Back button. A superset: Back to list on top, each machine's header has Remove.
  app.innerHTML = (panels.length === 1 ? "" : '<div class="topbar">' + ghostBtn("back", "&larr; Back to list") + "</div>" + todayAllHtml()) + panels.map(panelHtml).join("");
  if ($("setsAll")) $("setsAll").scrollTop = $("setsAll").scrollHeight;   // the newest sets in view
  wire({ back: goBack, undoAll, superset: () => { pickMore = false; pickOther = false; rememberPair = false; pickAll = false; go("pick"); } });
  panels.forEach(bindPanel);
}

// ---------- Pick a superset exercise ----------
// Only this session's exercises (legs on a legs day, arms on an arms day). Pull-ups are the
// exception: they are filed under arms but are also done, and can be paired, on a legs day.

// This session's exercises, plus the any-day ones when the session is legs or arms.
function sessionPool() {
  const own = exercisesForGroup(session.type, true, exList());
  const extra = hasDayType()
    ? exList().filter((e) => ANY_DAY_SUPERSET.includes(e.id) && !own.some((o) => o.id === e.id))
    : [];
  return [...own, ...extra];
}

// "Never used here" (personal, per gym): left out of the lists and the superset picker, unless already done today.
const neverNow = () => neverIds(peopleView(), curPerson(), curGym());
const inLists = (e) => !neverNow()[e.id] || isDoneToday(done, e.id, curGym());
// Rare (under "Show less common") or Normal (main list) as this person has set it; otherwise the exercise's own default.
const personal = (e) => { const u = useIds(peopleView(), curPerson(), curGym())[e.id]; return u ? { ...e, common: u === "normal" } : e; };

// Your saved superset pairs (kept per person; each pair works both ways).
const pairPrefs = () => getPairs(peopleView(), curPerson());
const savePairs = (prefs) => savePerson(setPairs(peopleView(), curPerson(), prefs));

// Offers partners for the exercise already on the page: opposite muscles in this session first, then
// the rest of the session, then (behind a button) other sessions as exceptions you can save as a pair.
function renderPick() {
  const first = panels[0].ex;
  const all = exList().filter((e) => !isCardio(e) && inLists(e)).map(personal);   // cardio machines are not paired
  const taken = new Set([...panels.map((p) => p.ex.id), ...all.filter((e) => isDoneToday(done, e.id, curGym())).map((e) => e.id)]);
  const pool = sessionPool().filter(inLists).map(personal);
  const poolIds = new Set(pool.map((e) => e.id));
  const others = all.filter((e) => !poolIds.has(e.id));
  const g = partnerGroups({ ex: first, pool, others, prefs: pairPrefs(), taken });
  const paired = pairedPartners({ ex: first, pool, others, prefs: pairPrefs(), taken });
  // An exercise with pairs (chosen on its Set up screen) offers just those first; "Show all exercises" opens the rest.
  if (paired.length > 0 && !pickAll) {
    const L = blocks();
    app.innerHTML =
      subHead("Superset with " + esc(first.name)) + timeBar() +
      muted("<strong>Your pairs</strong>") +
      L.items("pickPairs", paired.map((e) => {
        const m = muscleLabel(muscleOf(e));
        return [esc(e.name) + (m ? "<small>" + esc(m) + "</small>" : ""), () => { panels.push(newPanel(e)); go("exercise"); }];
      })) +
      ghostBtn("pickAll", "Show all exercises");
    L.bind();
    wire({ back: goBack, pickAll: () => { pickAll = true; render(); } });
    return;
  }
  const rest = commonSplit(g.rest, pickMore, "pickMore");
  const mine = muscleOf(first);
  const sub = (e) => {
    const m = muscleLabel(muscleOf(e));
    return (g.saved.has(e.id) ? "Your pair" + (m ? " · " : "") : "") + m;
  };
  const row = (e, remember) => [
    esc(e.name) + (sub(e) ? "<small>" + esc(sub(e)) + "</small>" : ""),
    () => {
      if (remember && rememberPair) savePairs(addPair(pairPrefs(), first.id, e.id));
      panels.push(newPanel(e));
      go("exercise");
    },
  ];
  // Saved pairs for this exercise that can be forgotten.
  const names = Object.fromEntries(all.map((e) => [e.id, e.name]));
  const forget = pairedWith(pairPrefs(), first.id).filter((id) => names[id]);

  const L = blocks();
  app.innerHTML =
    subHead("Superset with " + esc(first.name)) + timeBar() +
    (paired.length ? ghostBtn("pickPairsOnly", "Show only my pairs") : "") +
    (g.suggested.length
      ? muted("<strong>" + (mine ? "Opposite to " + esc(muscleLabel(mine).toLowerCase()) + " and your pairs" : "Your pairs") + "</strong>") + L.items("pickSuggest", g.suggested.map((e) => row(e, false)))
      : muted(mine ? "No opposite muscles left in this session." : "No muscle group known for this exercise; showing the whole session.")) +
    (g.rest.length ? muted("<strong>Rest of " + esc(sessionLabel(session)) + "</strong>") + L.items("pickList", rest.shown.map((e) => row(e, false))) + rest.toggle : "") +
    (g.elsewhere.length
      ? ghostBtn("pickOther", (pickOther ? "Hide" : "Show") + " other sessions (" + g.elsewhere.length + ")") +
        (pickOther
          ? muted("Pick one for this time only, or turn on Remember to pair them every time.") +
            L.chips("pickRemember", [["Remember this pair", rememberPair, () => { rememberPair = !rememberPair; render(); }]], "choices fit") +
            L.items("pickElsewhere", g.elsewhere.map((e) => row(e, true)))
          : "")
      : "") +
    (g.suggested.length + g.rest.length + g.elsewhere.length === 0 ? muted("No other exercises left to add.") : "") +
    (forget.length
      ? muted("<strong>Saved pairs</strong>") +
        L.items("pickForget", forget.map((id) => [
          "Forget " + esc(first.name) + " + " + esc(names[id]),
          () => { savePairs(removePair(pairPrefs(), first.id, id)); render(); },
        ]))
      : "");
  L.bind();
  wire({
    back: goBack,
    pickMore: () => { pickMore = !pickMore; render(); },
    pickOther: () => { pickOther = !pickOther; render(); },
    pickPairsOnly: () => { pickAll = false; render(); },
  });
}

// ---------- Sync (step 29d) ----------
// Does nothing while SYNC.enabled is false. Needs a signed-in person's token (step 84: from the sign-in library; null when signed out,
// which the sync treats as offline). lastSync is what the Account box shows about the last try.
const getToken = async () => (await getAuth()).token();
let lastSync = null;
const noteSync = (report, error) => { lastSync = { at: Date.now(), report, error, waiting: Object.keys(syncState.queue ?? {}).length }; if (screen === "signin") render(); };
function scheduleSync(delay = 3000) {
  if (!SYNC.enabled || !SYNC.url || !SYNC.key) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}
// Step 126: before the first sync as a signed-in person, check the phone is that person's (see adopt.js). syncState.person remembers the answer
// until signing out. Returns false when sync must not run now.
async function ensurePerson() {
  if (!(await getToken())) {
    if (syncState.person) { syncState = { ...syncState, person: null }; save(KEY.sync, syncState); }   // signed out: ask again at the next sign-in
    return false;
  }
  if (syncState.person) return true;
  const st = await (await getAuth()).status();
  if (!st.signedIn || !st.personId) return false;
  const plan = planAdopt(db, st.personId);
  if (plan === "busy") { noteSync(null, "This phone holds data for " + db.currentPerson + ", not " + st.personId + ". Sign in as them, or use a clean phone."); return false; }
  if (plan === "fresh") {
    const a = adoptedDb(st.personId);
    adopt(a.db);
    db = useDefault(db);
    syncState = { ...emptySync(), snapshot: a.snapshot, person: st.personId };
    dataVersion++;
    save(KEY.sync, syncState);
    render();
    return true;
  }
  syncState = { ...syncState, person: st.personId };
  save(KEY.sync, syncState);
  return true;
}
async function syncNow() {
  if (syncing || !navigator.onLine) return;
  syncing = true;
  const started = dataVersion;
  try {
    if (!(await ensurePerson())) return;
    const r = await runSync({ db, state: syncState, remote: makeRemote({ url: SYNC.url, key: SYNC.key, getToken }) });
    if (started !== dataVersion) { scheduleSync(1000); return; }   // something was saved meanwhile: try again
    syncState = { ...r.state, person: syncState.person };
    save(KEY.sync, syncState);
    if (r.changed) { adopt(r.db); sets = r.sets; render(); }   // what came from the other devices is saved as tables (no new sync is planned for it)
    console.info("Sync:", r.report);
    noteSync(r.report);
  } catch (e) {
    console.warn("Sync stopped:", e.message);
    noteSync(null, e.message);
  } finally {
    syncing = false;
  }
}
window.addEventListener("online", () => scheduleSync(500));
document.addEventListener("visibilitychange", () => { if (!document.hidden) scheduleSync(500); });

initSetup({
  app, session: () => session, choose, go, goBack, render, curGym, curPerson, exList, peopleView, savePerson, savePairs, pairPrefs, neverNow, sessionPool, sessionLabel,
  typeInfo, hasDayType, modeKey, timeBar, wholeOrNull, myConfig, myEffective, myDefaults, myWarmupReps, myOwnWarmupReps, mySavedExtra,
});
armBack();
render();
scheduleSync(1500);

// Lets the app open with no signal once it has been loaded once (needs https, so not on a plain LAN address).
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});