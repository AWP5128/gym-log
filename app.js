// Gym Log: the screens and what they do. Saved data goes through storage.js and store.js,
// and the small HTML and page helpers are in ui.js.
import { sessionTypes, exercisesForGroup } from "./exercises.js";
import { toNumber } from "./settings.js";
import { configOf, globalDefaultsOf, effectiveConfigOf, warmupRepsOf, ownWarmupRepsOf, savedExtraOf } from "./defaults.js";
import { todaysSets, setsForGym, isDoneToday } from "./log.js";
import {
  formatTime, workoutHasSets, startWorkout, isRunning, workoutElapsed, machineElapsed, isStopped,
  runMachines, endWorkout, cleanWorkout,
} from "./timer.js";
import { isCardio } from "./cardio.js";
import {
  exerciseList, LIST_KINDS, listKindOf, listDefaultOf, kindCounts, chooseListKind, isSmallList, commonFirst,
} from "./gym.js";
import {
  migrateLegacy, neverIds, useIds, } from "./store.js";
import { overview, kmText, miText, distText, activityList, ACTIVITY_KINDS, OVERVIEW_PERIODS, PERIOD_WORDS } from "./overview.js";
import { backupAge } from "./backup.js";
import { UNITS, getUnit, setUnit, isImperial } from "./units.js";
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
import { initExercise, renderExercise, openExercise, exPanels, clearPanels, addPanel } from "./exercisescreens.js";
import { initSetup, renderSetup, renderEdit } from "./setupscreens.js";
import { initCircuits, circuitsBlock, renderCircuit, renderCircuitSetup, renderCircuitEdit, circuitTick, circuitLive, pauseCircuit, circuitBackAction, circuitSetupBack } from "./circuitscreens.js";
import { initData, renderBackup, renderGarmin, renderSignin, acct, haveAccount, getAuth } from "./datascreens.js";
import { initGyms, renderGyms, renderGymEdit, renderGymItemAdd, renderGymItemEdit, renderGymSet, renderGymAdd, renderGymHidden } from "./gymscreens.js";
import { rep, pb, initReports, usePeriod, openProgress, openDaily, openPbs, renderReport, renderRepDet, renderPbs, renderPb } from "./reportscreens.js";
import { initDaily, renderTargets, openTargets, targetsBack, targetsAll, homeStepsTile } from "./dailyscreens.js";
import { targetsOf } from "./daily.js";
import { initChallenges, openChallenges, renderChallenges, renderChalLog, renderChalLevels, homeChallengeLine } from "./challengescreens.js";
import {
  $, esc, optionsHtml, selectHtml, muted, ghostBtn, subHead, wire, blocks, tabsHtml, icon, ask, closeAsk,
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
function setDone(next) {
  done = next;
  save(KEY.done, done);
}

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
session.circuit = false;   // circuit mode (Training) is not kept between visits: it is chosen with the Circuit button

// ---------- What is on screen ----------
let screen = "home";
let showMore = false;      // show less common exercises on the list
let listKind = null;       // the kind of exercise shown on the list (machines, dumbbells...); null means the gym's default
let showDone = true;       // is the "completed" list open on the Training screen?
let pickMore = false;      // show less common exercises when picking a superset partner
let pickOther = false;     // show the other sessions' exercises when picking a superset partner
let rememberPair = false;  // save the next pair picked from another session
let pickAll = false;       // show every exercise when picking a partner, not only the ones paired with this exercise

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
    ? exPanels().filter((p) => !isDoneToday(done, p.ex.id, curGym()) && !isStopped(workout, mkey(p.ex.id))).map((p) => mkey(p.ex.id))
    : [];
  if ((want.length > 0 || (screen === "circuit" && circuitLive())) && !isRunning(workout)) workout = startWorkout(Date.now());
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
  circuitTick();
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
  setup: "start", edit: "setup", exercise: "start", pick: "exercise", circuitEdit: "start",
  backup: "settings", signin: "settings", garmin: "backup", pb: "pbs", repdet: "report", gyms: "settings", gymEdit: "gyms", gymAdd: "gyms", gymItemAdd: "gymEdit", gymItemEdit: "gymEdit", gymSet: "gymEdit", gymHidden: "gyms", targets: "settings", challenges: "home", chalLog: "challenges", chalLevels: "challenges",
};
const SCREENS = {
  circuit: renderCircuit, circuitSetup: renderCircuitSetup, circuitEdit: renderCircuitEdit,
  start: renderStart, exercise: renderExercise, pick: renderPick, setup: renderSetup,
  home: renderHome, activities: renderActivities, settings: renderSettings,
  edit: renderEdit, backup: renderBackup, signin: renderSignin, garmin: renderGarmin, report: renderReport, repdet: renderRepDet, pbs: renderPbs, pb: renderPb,
  gyms: renderGyms, gymEdit: renderGymEdit, gymAdd: renderGymAdd, gymItemAdd: renderGymItemAdd, gymItemEdit: renderGymItemEdit, gymSet: renderGymSet, gymHidden: renderGymHidden, targets: renderTargets, challenges: renderChallenges, chalLog: renderChalLog, chalLevels: renderChalLevels,
};

// The screens that show the bottom tabs, and where each tab goes.
// Every screen shows the tabs; a deeper screen lights the tab it belongs to.
const TAB_OF = {
  home: "home", start: "train", circuit: "train", circuitSetup: "train", circuitEdit: "train", exercise: "train", pick: "train", activities: "activities", report: "progress", repdet: "progress", pbs: "progress", pb: "progress",
  settings: "settings", setup: "settings", edit: "settings", backup: "settings", signin: "settings", garmin: "settings",
  gyms: "settings", gymEdit: "settings", gymAdd: "settings", gymItemAdd: "settings", gymItemEdit: "settings", gymSet: "settings", gymHidden: "settings", targets: "settings", challenges: "home", chalLog: "home", chalLevels: "home",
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
  document.querySelectorAll("#tabs button").forEach((b) => { b.onclick = () => { if (screen === "exercise" || screen === "pick") clearPanels(); if (screen === "circuit") pauseCircuit(); if (b.dataset.tab === "progress") { if (screen !== "report" || rep.from !== "progress") openProgress(); } else if (screen !== TAB_GO[b.dataset.tab]) go(TAB_GO[b.dataset.tab]); }; });
}

function go(name) {
  screen = name;
  armBack();
  render();
  window.scrollTo(0, 0);
}

function goBack() {
  if (screen === "circuit") return circuitBackAction();
  if (screen === "circuitSetup") return go(circuitSetupBack());
  if (screen === "exercise") clearPanels();
  go(screen === "targets" ? targetsBack() : screen === "report" ? "home" : screen === "pbs" ? (pb.from === "home" ? "home" : "report") : BACK[screen]);
}

// The phone's back button or gesture steps back one screen instead of closing the app.
function armBack() {
  if (!history.state || !history.state.armed) history.pushState({ armed: true }, "");
}
window.addEventListener("popstate", () => {
  if (closeAsk()) return armBack();   // back closes an open question first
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
initDaily({ app, db: () => db, go, goBack, render, curPerson });
initChallenges({ app, db: () => db, saveDb, go, goBack, render, curPerson, canSeed: () => !SYNC.enabled || !!syncState.cursor });
initGyms({ app, db: () => db, sets: () => sets, go, goBack, render, saveDb, gymById, gymName, gyms, curGym, curPerson, curDefaultGym, gymsView, chooseGym });
initData({ afterSignIn: () => scheduleSync(500), app, db: () => db, sets: () => sets, go, goBack, render, saveDb, curGym, curPerson, gymsView, wholeStore, screen: () => screen, getLastSync: () => lastSync });

function renderHome() {
  const L = blocks();
  const tiles = [["Training", "dumb", "start"], ["Progress", "chart", "progress"], ["Activities", "act", "activities"], ["Challenges", "target", "challenges"], ["Set up", "gear", "setup"], ["Coming soon", "plus", null]];
  const gymBox = '<div class="gymsel">' + selectHtml("gymSel", optionsHtml(gyms().map((g) => g.id), curGym(), (id) => esc(gymName(id)))) + "</div>";
  const o = overview(db, rep.overview);
  const chLine = homeChallengeLine();
  const when = PERIOD_WORDS[rep.overview];
  app.innerHTML =
    headTop("Gym Log", gymBox) +
    (isRunning(workout)
      ? '<div class="resume"><div class="t">Workout running<small>' + esc(sessionLabel(session)) + '</small></div><span class="tm" data-t="workout">' + formatTime(workoutElapsed(workout, Date.now())) + '</span><button id="resume">Resume</button></div>'
      : "") +
    '<div class="sec">Your fitness</div><div class="nav">' +
    tiles.map(([label, ic, to], i) => '<button id="nav' + i + '"' + (to ? "" : ' class="ph"') + ">" + icon(ic) + "<span>" + label + (label === "Challenges" && chLine ? "<small>" + chLine + "</small>" : "") + "</span>" + "</button>").join("") + "</div>" +
    '<div class="sec">Overview</div>' + L.chips("period", OVERVIEW_PERIODS.map(([id, label]) => [label, id === rep.overview, () => { usePeriod(id, periodKey(ukToday(), id)); render(); }]), "choices sm fit") + '<div class="stats">' +
    [["Strength", icon("dumb"), String(o.strength), "sessions " + when], ["Walking", icon("act"), distText(o.walkKm, getUnit()), (isImperial() ? kmText(o.walkKm) : miText(o.walkKm)) + " " + when],
      ["Activities", icon("chart"), String(o.activities), when], ["Personal bests", icon("trophy"), String(o.bests), when]]
      .map(([label, ic, val, sub], i) => '<button class="tile" id="stat' + i + '">' + ic + '<span class="cap">' + label + '</span><span class="val">' + val + '</span><small>' + sub + "</small></button>").join("") + homeStepsTile(rep.overview, rep.key) + "</div>";
  tiles.forEach(([, , to], i) => { if (to) $("nav" + i).onclick = () => (to === "progress" ? openProgress() : to === "challenges" ? openChallenges() : go(to)); });
  TILE_TYPES.forEach((types, i) => { $("stat" + i).onclick = () => drill(types); });
  $("stat3").onclick = () => openPbs("home");
  if ($("stat4")) $("stat4").onclick = () => openDaily();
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
  const v = activityList(db, actKind, 60, getUnit());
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
    L.items("setSetup", [["Set up exercises<small>" + esc(sessionLabel(session)) + "</small>", () => go("setup")],
      ["My targets<small>Steps " + targetsOf(targetsAll(), curPerson()).steps.toLocaleString("en-GB") + " a day, and more</small>", () => openTargets("settings")]]) +
    '<div class="sec">Units</div>' +
    L.chips("units", UNITS.map(([id, label]) => [label, id === getUnit(), () => { setUnit(id); render(); }])) +
    '<div class="sec">Appearance</div>' +
    L.chips("themes", THEMES.map(([id, label]) => [label, id === theme, () => setTheme(id)])) +
    '<div class="sec">Data</div>' +
    L.items("setData", [...(haveAccount() ? [["Sign in<small>" + (acct.step === "in" ? "Signed in as " + esc(acct.email) : acct.step === "out" ? "Signed out" : "Account and sync") + "</small>", () => go("signin")]] : []),
      ["Backup &amp; restore<small>Last backup: " + esc(age.text) + ". Also holds Garmin import.</small>", () => go("backup")]]);
  L.bind();
}

// ---------- Training: choose the session, then the exercises ----------
// Choosing a session or day type changes the lists and is remembered straight away.
const choose = (change) => { Object.assign(session, { circuit: false }, change); listKind = null; showMore = false; save(KEY.session, session); render(); };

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
  if (all.length === 0) message = "No exercises here yet. Add equipment in Settings > Gyms.";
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
    (t.weights
      ? L.chips("modes", [["volume", "Volume"], ["heavy", "Heavy"]].map(([mode, label]) => [label, !session.circuit && session.mode === mode, () => choose({ mode })]).concat([["Circuit", session.circuit, () => choose({ circuit: true })]]), "choices", "mt8")
      : t.id === "abs" || t.id === "cardio" ? L.chips("modes", [["Circuit", session.circuit, () => choose({ circuit: !session.circuit })]], "choices", "mt8") : "") +
    (session.circuit ? circuitsBlock(L) : "") +
    (session.circuit ? "" : '<div class="area avail"><div class="sechead"><span class="sec">Available exercises</span><span class="left">' + shown.length + " left</span></div>" +
    (present.length > 1
      ? L.chips("kinds", present.map((k) => [LIST_KINDS.find((x) => x.id === k).label + " " + openCounts[k], k === kind, () => { listKind = k; showMore = false; render(); }]), "choices sm fit", "mt8")
      : "") +
    '<div class="scroll">' + L.items("list", shown.map((e) => [esc(e.name), () => openExercise(e)])) + (message ? muted(message) : "") + toggle + "</div></div>" +
    '<div class="area done"><button class="sechead ruled" id="doneToggle"><span class="sec">Completed exercises<span class="tag">' + finished.length + '</span></span><span class="chev">' + (showDone ? "&#9662;" : "&#9656;") + "</span></button>" +
    '<div class="scroll">' + L.items("doneList", !showDone ? [] : finished.map((e) => {
      const n = todaysSets(gymSets(), e.id).length;
      const what = isCardio(e) ? (n === 1 ? " session" : " sessions") : n === 1 ? " set" : " sets";
      return ["<span>&#10003; " + esc(e.name) + "</span><small>" + n + what + " &rsaquo;</small>", () => openExercise(e)];
    })) + "</div></div>") + "</div>";

  L.bind();
  wire({
    setupBtn: () => go("setup"),
    more: () => { showMore = !showMore; render(); },
    doneToggle: () => { showDone = !showDone; render(); },
    endWorkout: async () => {
      const empty = !workoutHasSets(workout, sets);   // nothing logged: End throws the workout away
      if (!await (empty ? ask("Nothing was logged. Discard this workout?", "Discard", { danger: true }) : ask("End the workout and stop the timer?", "End workout"))) return;
      if (!workout) return;
      workout = empty ? null : endWorkout(workout, Date.now());
      save(KEY.workout, workout);
      render();
    },
  });
  $("gymSel").onchange = (ev) => { listKind = null; chooseGym(ev.target.value); render(); };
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
  const first = exPanels()[0].ex;
  const all = exList().filter((e) => !isCardio(e) && inLists(e)).map(personal);   // cardio machines are not paired
  const taken = new Set([...exPanels().map((p) => p.ex.id), ...all.filter((e) => isDoneToday(done, e.id, curGym())).map((e) => e.id)]);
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
        return [esc(e.name) + (m ? "<small>" + esc(m) + "</small>" : ""), () => { addPanel(e); go("exercise"); }];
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
      addPanel(e);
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

initExercise({
  app, go, goBack, render, db: () => db, sets: () => sets, done: () => done, workout: () => workout, setDone, saveSets, gymSets, curGym, curPerson, peopleView,
  myConfig, myEffective, myWarmupReps, mySavedExtra, dayMode, modeKey, mkey,
  setWorkout: (next) => { workout = next; save(KEY.workout, workout); },
  openPick: () => { pickMore = false; pickOther = false; rememberPair = false; pickAll = false; go("pick"); },
});
initSetup({
  app, session: () => session, choose, go, goBack, render, curGym, curPerson, exList, peopleView, savePerson, savePairs, pairPrefs, neverNow, sessionPool, sessionLabel,
  typeInfo, hasDayType, modeKey, timeBar, wholeOrNull, myConfig, myEffective, myDefaults, myWarmupReps, myOwnWarmupReps, mySavedExtra,
});
initCircuits({
  app, go, render, db: () => db, sets: () => sets, done: () => done, setDone, saveDb, curGym, curPerson, exList, session: () => session, screen: () => screen,
  pickable: () => exList().filter((e) => !neverNow()[e.id]).map(personal),
  exitMode: () => { session.circuit = false; },
});
armBack();
render();
scheduleSync(1500);

// Lets the app open with no signal once it has been loaded once (needs https, so not on a plain LAN address).
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});