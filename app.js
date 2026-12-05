// Gym Log: the screens and what they do. Saved data goes through storage.js and store.js,
// and the small HTML and page helpers are in ui.js.
import { sessionTypes, exercisesForGroup } from "./exercises.js";
import { toNumber, manualPb } from "./settings.js";
import { configOf, globalDefaultsOf, effectiveConfigOf, warmupRepsOf, ownWarmupRepsOf, savedExtraOf } from "./defaults.js";
import {
  makeSet, isLimbSet, setText, todaysSets, defaultsFor, removeLastSet, weightOptions, setsForGym, setsForExercise,
  isDoneToday, markDone, unmarkDone, weightCaption, idsWithHistory,
} from "./log.js";
import {
  formatTime, workoutHasSets, startWorkout, isRunning, workoutElapsed, machineElapsed, machineStart, isStopped, stopMachine, restartMachine,
  runMachines, endWorkout, cleanWorkout,
} from "./timer.js";
import { hasExtras, extraOptions, totalWeight, splitForFrom } from "./extras.js";
import {
  isCardio, isCardioSet, makeCardioSet, todaysEntries, describeEntry, entryBoxes, makeMinutes, splitMinutes, describeTime,
  setSpeed, clockText, chooseDuration, chooseStart, endOf,
} from "./cardio.js";
import { buildPins, addPin, removePin, hasPins } from "./stacks.js";
import {
  exerciseList, convert, stepChoices, defaultStep, TYPES, typeInfoOf, WEIGHT_SET_TYPES, setIdFor, UNITS, GYM_DISTANCE_UNITS, DISTANCE_UNITS, unitsFor, visibleEntries, hiddenEntries, hideItem, restoreItem,
  setDefaultUnit, addItem, updateItem, editItem, checkName, LIST_KINDS, listKindOf, listDefaultOf, setListDefault, kindCounts, chooseListKind, entriesOfKind, kindCountsOfEntries, isSmallList, commonFirst, hideWeightSet, restoreWeightSet, isSetHidden, hiddenSetIds, weightSetUsers, setWeightSetUnit, updateWeightSet, dumbbellWeights,
} from "./gym.js";
import {
  migrateLegacy, supportsWarmup,
  exportMachines, importMachines, addGym, neverIds, setNever, useIds, useOf, setUse, isSingle, setSingle, setDefaults, setPersonal,
} from "./store.js";
import { overview, kmText, miText, activityList, ACTIVITY_KINDS, OVERVIEW_PERIODS, PERIOD_WORDS } from "./overview.js";
import { makeBackup, backupFileName, parseBackup, fileKind, dataSummary, describeData, backupAge } from "./backup.js";
import { MUSCLES, muscleOf, muscleLabel, partnerGroups, pairedPartners, getPairs, setPairs, addPair, removePair, pairedWith, isSuitable, setSuitable, hasPair, pairCandidates } from "./superset.js";
import { KEY, load, loadList, save, removeOldKeys } from "./storage.js";
import { toStoreV4, readStore, readSets } from "./schema4.js";
import { openDb, useGym, setDefault, useDefault, gymsOf, gymNameOf, renameGym as renameGymDb, putGym, putPerson, putSets, gymOf, gymsViewOf, customOfDb, personOf } from "./db.js";
import { SYNC } from "./config.js";
import { emptySync } from "./sync.js";
import { runSync, describeSync } from "./syncglue.js";
import { makeRemote } from "./remote.js";
import { makeAuth, loadClient } from "./auth.js";
import { readFile } from "./garminfile.js";
import { REPORT_PERIODS, PERIOD_LABEL, CHILD, ACTIVITY_TYPES, LB_PER_KG, periodKey, periodRange, periodLabel, shiftKey, ukToday, firstDay, viewReport, zoneRows, hms, weightText } from "./reports.js";
import { stackChart, pairChart, compact } from "./charts.js";
import { pbGroups, pbCardGroup, cardBests, newBests, newBestLines, localDayOf, pbRecords, pbFirstDay, pbBuckets, mergeGroups, slotBest, recordText, chartValue, kgText, PB_CATS, PB_KINDS } from "./pbs.js";
import { dedupe, matchActivities, importActivities, garminStatus, describe, accepted, defaultChoice, nextChoice, canChange, CHOICE_LABEL } from "./garmin.js";
import {
  $, esc, optionsHtml, selectHtml, field, numField, cols, box, muted, ghostBtn, backBtn, subHead, wire, addItems, addChoices, sendFile, formHtml, bindForm, blocks, tabsHtml, icon,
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
const savedPeriod = load(KEY.period, "month");
let overviewPeriod = REPORT_PERIODS.includes(savedPeriod) ? savedPeriod : "month";   // week, month, quarter, year or all: the same five on Home, the reports and the Personal bests screens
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
let weightDraft = null;    // warm-up and working weights, reps, sets and notes for an exercise on its Set up screen, saved with Save
let cardioDraft = null;    // target time and notes for a cardio machine on its Set up screen, saved with Save
let neverDraft = null;     // Normal / Rare / Never choice for the exercise on its Set up screen, saved with Save
let ssDraft = null;        // superset choices for the exercise on the Set up screen, saved with Save
let panels = [];           // exercises on the logging page: one, or two when supersetting
let editId = null;         // the exercise being set up
let flash = "";            // a short message shown once, e.g. "Defaults saved"
let backupMsg = "";        // a short message shown once on the Backup screen
let stackPins = [];        // the list of stack weights being built for the machine on the Edit item screen
let gymId = null;          // the gym shown on the Gym screen
let draft = { name: "", from: "", ids: new Set() };   // a gym being added: its name and the equipment to copy
let itemDraft = { name: "", type: "stack", group: "legs", unit: "lb" };   // an item being added to a gym
let editSetId = null;      // the dumbbell or barbell set being edited
let gsTab = "equipment";   // the chip open on the Gym settings screen: units, free or equipment
let editItemId = null;     // the item shown on the Edit item screen
let itemEditDraft = null;  // its name, session, type, unit and weight-set link while being edited
let setPins = [];          // the weights of that set while editing
const SET_TYPES = WEIGHT_SET_TYPES;   // equipment types whose weights come from the gym's weight sets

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
function syncTimers() {
  const want = (screen === "exercise" || screen === "pick")
    ? panels.filter((p) => !isDoneToday(done, p.ex.id) && !isStopped(workout, p.ex.id)).map((p) => p.ex.id)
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
  backup: "settings", signin: "settings", garmin: "backup", reports: "home", pb: "pbs", repdet: "report", gyms: "settings", gymEdit: "gyms", gymAdd: "gyms", gymItemAdd: "gymEdit", gymItemEdit: "gymEdit", gymSet: "gymEdit",
};
const SCREENS = {
  start: renderStart, exercise: renderExercise, pick: renderPick, setup: renderSetup,
  home: renderHome, activities: renderActivities, settings: renderSettings,
  edit: renderEdit, backup: renderBackup, signin: renderSignin, garmin: renderGarmin, reports: renderReports, report: renderReport, repdet: renderRepDet, pbs: renderPbs, pb: renderPb,
  gyms: renderGyms, gymEdit: renderGymEdit, gymAdd: renderGymAdd, gymItemAdd: renderGymItemAdd, gymItemEdit: renderGymItemEdit, gymSet: renderGymSet,
};

// The screens that show the bottom tabs, and where each tab goes.
// Every screen shows the tabs; a deeper screen lights the tab it belongs to.
const TAB_OF = {
  home: "home", start: "train", exercise: "train", pick: "train", activities: "activities", reports: "progress", report: "progress", repdet: "progress", pbs: "progress", pb: "progress",
  settings: "settings", setup: "settings", edit: "settings", backup: "settings", signin: "settings", garmin: "settings",
  gyms: "settings", gymEdit: "settings", gymAdd: "settings", gymItemAdd: "settings", gymItemEdit: "settings", gymSet: "settings",
};
const TAB_GO_SCREENS = { home: 1, start: 1, activities: 1, reports: 1, settings: 1 };
const TAB_GO = { home: "home", train: "start", activities: "activities", progress: "reports", settings: "settings" };

function render() {
  syncTimers();
  SCREENS[screen]();
  const tab = TAB_OF[screen];
  document.body.classList.toggle("hastabs", !!tab);
  document.body.classList.toggle("ontrain", screen === "start");
  document.body.classList.toggle("onpb", screen === "pbs" || screen === "pb");
  if (!tab) return;
  app.insertAdjacentHTML("beforeend", tabsHtml(tab));
  document.querySelectorAll("#tabs button").forEach((b) => { b.onclick = () => { if (screen === "exercise" || screen === "pick") panels = []; if (screen !== TAB_GO[b.dataset.tab]) go(TAB_GO[b.dataset.tab]); }; });
}

function go(name) {
  screen = name;
  armBack();
  render();
  window.scrollTo(0, 0);
}

function goBack() {
  if (screen === "exercise") panels = [];
  go(screen === "report" ? repFrom : screen === "pbs" ? (pbFrom === "home" ? "home" : "reports") : BACK[screen]);
}

// The phone's back button or gesture steps back one screen instead of closing the app.
function armBack() {
  if (!history.state || !history.state.armed) history.pushState({ armed: true }, "");
}
window.addEventListener("popstate", () => {
  if (!(screen in TAB_GO_SCREENS)) goBack();   // on a tab screen, back leaves the app as usual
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

function renderHome() {
  const L = blocks();
  const tiles = [["Training", "dumb", "start"], ["Progress", "chart", "reports"], ["Activities", "act", "activities"], ["Goals", "target", null], ["Set up", "gear", "setup"], ["Coming soon", "plus", null]];
  const gymBox = '<div class="gymsel">' + selectHtml("gymSel", optionsHtml(gyms().map((g) => g.id), curGym(), (id) => esc(gymName(id)))) + "</div>";
  const o = overview(db, overviewPeriod);
  const when = PERIOD_WORDS[overviewPeriod];
  app.innerHTML =
    headTop("Gym Log", gymBox) +
    (isRunning(workout)
      ? '<div class="resume"><div class="t">Workout running<small>' + esc(sessionLabel(session)) + '</small></div><span class="tm" data-t="workout">' + formatTime(workoutElapsed(workout, Date.now())) + '</span><button id="resume">Resume</button></div>'
      : "") +
    '<div class="sec">Your fitness</div><div class="nav">' +
    tiles.map(([label, ic, to], i) => '<button id="nav' + i + '"' + (to ? "" : ' class="ph"') + ">" + icon(ic) + "<span>" + label + "</span>" + (label === "Goals" ? '<span class="soon">SOON</span>' : "") + "</button>").join("") + "</div>" +
    '<div class="sec">Overview</div>' + L.chips("period", OVERVIEW_PERIODS.map(([id, label]) => [label, id === overviewPeriod, () => { usePeriod(id, periodKey(ukToday(), id)); render(); }]), "choices sm fit") + '<div class="stats">' +
    [["Strength", icon("dumb"), String(o.strength), "sessions " + when], ["Walking", icon("act"), kmText(o.walkKm), miText(o.walkKm) + " " + when],
      ["Activities", icon("chart"), String(o.activities), when], ["Personal bests", icon("trophy"), String(o.bests), when]]
      .map(([label, ic, val, sub], i) => '<button class="tile" id="stat' + i + '">' + ic + '<span class="cap">' + label + '</span><span class="val">' + val + '</span><small>' + sub + "</small></button>").join("") + "</div>";
  tiles.forEach(([, , to], i) => { if (to) $("nav" + i).onclick = () => go(to); });
  TILE_TYPES.forEach((types, i) => { $("stat" + i).onclick = () => drill(types); });
  $("stat3").onclick = () => openPbs("home");
  L.bind();
  wire({ resume: () => { showMore = false; listKind = null; go("start"); } });
  $("gymSel").onchange = (ev) => { listKind = null; chooseGym(ev.target.value); render(); };
}

// The Strength, Walking and Activities tiles open the Activities report for the Home period, showing just those types.
const TILE_TYPES = [["legs", "arms", "abs"], ["walking"], []];
function drill(types) {
  repTab = "act"; repFrom = "home"; repPick = null; repZones = [];
  repFilter.act = { types };
  usePeriod(overviewPeriod, periodKey(ukToday(), overviewPeriod));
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
  const finished = all.filter((e) => isDoneToday(done, e.id));
  const open = all.filter((e) => !isDoneToday(done, e.id));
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
    '<span class="tm clock" data-t="m:' + esc(e.id) + '">' + formatTime(machineElapsed(workout, e.id, Date.now())) + "</span></div></div>";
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
  const finished = isDoneToday(done, e.id);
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
      setDone(markDone(done, e.id));
      panels.splice(i, 1);
      go(panels.length === 0 ? "start" : "exercise");
    },
    reopen: () => { setDone(unmarkDone(done, e.id)); render(); },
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
  const stopped = isStopped(workout, p.ex.id);
  const d = chooseDuration(toNumber(p.min), toNumber(p.sec), stopped ? machineElapsed(workout, p.ex.id, Date.now()) : 0);
  if (!d) return "End: set when you press Stop";
  const start = chooseStart({ text: p.startText, timerStart: machineStart(workout, p.ex.id), minutes: d.minutes });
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
  const startVal = p.startText ?? clockText(new Date(machineStart(workout, e.id) ?? Date.now()));
  const target = cfg.workVolume !== null && cfg.workVolume !== undefined ? '<div class="muted small">Target ' + esc(describeTime(cfg.workVolume)) + "</div>" : "";
  const inputs = target +
    field("cStart" + i, "Start", '<input class="field" id="cStart' + i + '" type="time" value="' + esc(startVal) + '">') +
    cols(numField("cMin" + i, "Minutes", p.min, "timer"), numField("cSec" + i, "Seconds", p.sec, "timer")) +
    '<div class="muted small" id="cEnd' + i + '">' + esc(cardioEndText(p)) + "</div>" +
    '<div class="muted small mb8">Start and time come from the machine clock. Type over them if you forgot to start or stop.</div>' +
    (showWatts ? cols(numField("cDist" + i, distanceLabel(e.unit), p.distance), numField("cWatts" + i, "Avg watts (optional)", p.watts))
               : numField("cDist" + i, distanceLabel(e.unit), p.distance));
  const newBest = (p.pb || []).map((t) => '<div class="finished mt8">&#9733; ' + esc(t) + "</div>").join("");
  const stopped = isStopped(workout, e.id);
  const ready = toNumber(p.distance) > 0;
  const finishHtml = isDoneToday(done, e.id)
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
      if (chooseDuration(toNumber(p.min), toNumber(p.sec), machineElapsed(workout, e.id, now)) === null) { alert("The clock has not started: type the minutes."); return; }
      workout = stopMachine(workout, e.id, now);
      save(KEY.workout, workout);
      render();
    },
    restart: () => {
      workout = restartMachine(workout, e.id);
      save(KEY.workout, workout);
      render();
    },
    finishCardio: () => {
      if (todaysEntries(gymSets(), e.id).length > 0) return;
      const now = new Date();
      const duration = chooseDuration(toNumber(p.min), toNumber(p.sec), machineElapsed(workout, e.id, now.getTime()));
      if (duration === null) { alert("Enter the time."); return; }
      const start = chooseStart({ text: p.startText, timerStart: machineStart(workout, e.id), minutes: duration.minutes, now });
      if (start === null) { alert("Enter the start time, like 07:30."); return; }
      const distance = toNumber(p.distance);
      const hasDistance = distance !== null && distance > 0;
      if (!hasDistance && !confirm("No distance entered, so no speed or new best. Finish without it?")) return;
      const entry = makeCardioSet({ exerciseId: e.id, minutes: duration.minutes, distance: hasDistance ? distance : null, unit: e.unit, watts: e.watts === false ? undefined : toNumber(p.watts), gymId: curGym(), start, now });
      p.pb = newBestLines(newBests(pbCardGroup(cardGroups(), e.id, curGym()), { speed: setSpeed(entry), watts: entry.watts }, localDayOf(new Date()))).map((t) => t + " here");   // judged before the entry is saved
      saveSets([...sets, entry]);
      setDone(markDone(done, e.id));   // Finish also finishes the exercise; the card stays up to show the new best
      render();
    },
    undo: () => {
      const entry = todaysEntries(gymSets(), e.id).pop();
      Object.assign(p, entry ? entryBoxes(entry, e.unit) : {}, { pb: null });   // the old start and duration come back as overrides
      saveSets(removeLastSet(sets, e.id, curGym()));
      setDone(unmarkDone(done, e.id));   // back to the stopped card: fix the details and Finish again
      render();
    },
    reopen: () => { setDone(unmarkDone(done, e.id)); render(); },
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
const ANY_DAY_SUPERSET = ["pull-up"];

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
const inLists = (e) => !neverNow()[e.id] || isDoneToday(done, e.id);
// Rare (under "Show less common") or Normal (main list) as this person has set it; otherwise the exercise's own default.
const personal = (e) => { const u = useIds(peopleView(), curPerson(), curGym())[e.id]; return u ? { ...e, common: u === "normal" } : e; };

// The "At this gym" choice on an exercise's Set up screen: Normal, Rare or Never. Saved with Save.
function neverBoxHtml() { return box("At this gym", '<div class="choices" id="neverSw"></div>' + muted("Rare goes under Show less common. Never hides it from all your lists here. The gym keeps it.")); }
function bindNever(e) {
  if (!neverDraft || neverDraft.id !== e.id) neverDraft = { id: e.id, state: useOf(peopleView(), curPerson(), curGym(), e) };
  const draw = () => {
    $("neverSw").innerHTML = "";
    addChoices("neverSw", [["Normal", "normal"], ["Rare", "rare"], ["Never", "never"]].map(([label, state]) =>
      [label, neverDraft.state === state, () => { neverDraft.state = state; draw(); }]));
  };
  draw();
}
// "Single limb" on an exercise's Set up screen (weight exercises only): On adds Both limbs / Single limb to the log card, with left and right reps. Saved with Save.
let limbDraft = null;
const limbBoxHtml = () => box("Single limb", '<div class="choices" id="limbOpt"></div>' + muted("On: when logging you can choose Single limb and enter left and right reps (the weight is for one limb). Both limbs stays the default."));
function bindLimb(e) {
  if (!limbDraft || limbDraft.id !== e.id) limbDraft = { id: e.id, on: isSingle(peopleView(), curPerson(), curGym(), e.id) };
  const draw = () => {
    $("limbOpt").innerHTML = "";
    addChoices("limbOpt", [["Off", !limbDraft.on, () => { limbDraft.on = false; draw(); }], ["On", limbDraft.on, () => { limbDraft.on = true; draw(); }]]);
  };
  draw();
}
const saveLimb = (e) => { if (limbDraft?.id === e.id) savePerson(setSingle(peopleView(), curPerson(), curGym(), e.id, limbDraft.on)); };
const saveNever = (e) => { if (neverDraft?.id === e.id) savePerson(setUse(peopleView(), curPerson(), curGym(), e, neverDraft.state)); };

// Your saved superset pairs (kept per person; each pair works both ways).
const pairPrefs = () => getPairs(peopleView(), curPerson());
const savePairs = (prefs) => savePerson(setPairs(peopleView(), curPerson(), prefs));

// Offers partners for the exercise already on the page: opposite muscles in this session first, then
// the rest of the session, then (behind a button) other sessions as exceptions you can save as a pair.
function renderPick() {
  const first = panels[0].ex;
  const all = exList().filter((e) => !isCardio(e) && inLists(e)).map(personal);   // cardio machines are not paired
  const taken = new Set([...panels.map((p) => p.ex.id), ...all.filter((e) => isDoneToday(done, e.id)).map((e) => e.id)]);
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

// ---------- Set up session: list of machines ----------
function summary(e, cfg, key) {
  if (isCardio(e)) return cfg.workVolume !== null ? "Target " + describeTime(cfg.workVolume) : "No target time";
  const v = (k) => cfg[k + key];
  const parts = [
    v("start") !== null && "Warm-up " + v("start") + " " + e.unit,
    v("work") !== null && "Working " + v("work") + " " + e.unit,
    v("reps") !== null && v("reps") + " reps",
    v("sets") !== null && v("sets") + " sets",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Uses the defaults";
}

function renderSetup() {
  ssDraft = null;
  neverDraft = null; limbDraft = null;
  cardioDraft = null;
  weightDraft = null;
  const list = sessionPool();   // this session's exercises, plus pull-ups on a legs or arms day
  const never = neverNow();
  const normal = list.filter((e) => !never[e.id]);
  const hiddenHere = list.filter((e) => never[e.id]);
  // Never use a whole group here: Machines, Dumbbells, Barbells, Body weight (legs and arms exercises), Abs, Cardio.
  // Each chip marks every exercise of the group that this gym has now.
  const all = exList();
  const isAbs = (e) => e.group === "abs" && !isCardio(e);
  const SHORT = { machines: "Machines", dumbbells: "Dumbbells", barbell: "Barbells", bodyweight: "Bodyweight" };   // two even lines of chips, so there is room for plurals
  const groups = [
    ...LIST_KINDS.map((k) => ({ label: SHORT[k.id] || k.label, ids: all.filter((e) => !isAbs(e) && !isCardio(e) && listKindOf(e) === k.id).map((e) => e.id) })),
    { label: "Abs", ids: all.filter(isAbs).map((e) => e.id) },
    { label: "Cardio", ids: all.filter(isCardio).map((e) => e.id) },
  ].filter((g) => g.ids.length > 0);
  const key = modeKey();
  const g = myDefaults();
  const rowFor = (e) => [
    esc(e.name) + "<small>" + (never[e.id] ? "Never used here" : (useOf(peopleView(), curPerson(), curGym(), e) === "rare" ? "Rare · " : "") + esc(summary(e, myConfig(e.id), key))) + "</small>",
    () => { editId = e.id; go("edit"); },
  ];
  const L = blocks();
  app.innerHTML =
    subHead("Set up " + esc(sessionLabel(session))) + timeBar() +
    L.chips("setTypes", sessionTypes.map((st) => [st.label, st.id === session.type, () => choose({ type: st.id })])) +
    (typeInfo(session.type).weights ? L.chips("setModes", [["volume", "Volume"], ["heavy", "Heavy"]].map(([mode, label]) => [label, session.mode === mode, () => choose({ mode })]), "choices", "mt8") : "") +
    (session.type === "cardio" ? "" : box("Defaults for every machine · " + key + " day",
      cols(numField("g_reps", "Reps", g["reps" + key]), numField("g_sets", "Sets", g["sets" + key])) +
      '<button class="secondary mt12" id="saveDefaults">Save defaults</button>' +
      (flash ? muted(flash) : "") +
      (hasDayType() ? "" : muted(esc(typeInfo(session.type).label) + " uses the Volume day defaults.")))) +
    muted(session.type === "cardio" ? "Tap a machine to set its target time." : "Tap a machine to give it its own weights, reps or sets.") +
    (groups.length > 0
      ? box("Never use at this gym",
          L.chips("neverKinds", groups.map((g) => {
            const on = g.ids.every((id) => never[id]);
            return [g.label, on, () => { savePerson(setNever(peopleView(), curPerson(), curGym(), g.ids, !on)); render(); }];
          }), "choices fit", "display:grid;grid-template-columns:repeat(" + (groups.length <= 3 ? groups.length : Math.ceil(groups.length / 2)) + ",1fr);overflow:visible") +
          muted("Hides a whole group from all your lists here. Single exercises can be set on their own screens."))
      : "") +
    L.items("list", normal.map(rowFor)) +
    (list.length === 0 ? muted("No exercises here yet. You will be able to add some in a later step.") : "") +
    (hiddenHere.length > 0 ? "<h2>Never used here (" + hiddenHere.length + ")</h2>" + L.items("neverList", hiddenHere.map(rowFor)) : "");
  flash = "";
  L.bind();
  wire({
    back: goBack,
    saveDefaults: () => {
      savePerson(setDefaults(peopleView(), curPerson(), { [key === "Heavy" ? "heavy" : "volume"]: { reps: wholeOrNull($("g_reps").value), sets: wholeOrNull($("g_sets").value) } }));
      flash = "Defaults saved";
      render();
    },
  });
}

// ---------- Set up session: one machine (personal settings) ----------
// Name and stack are set on the Gym screen (Edit). This screen is just for you: warm-up and working
// weights and reps, and notes (the same notes for Heavy and Volume days).
// A cardio machine's Set up screen: the target time the log card starts with, and notes.
function renderEditCardio(e) {
  if (!cardioDraft || cardioDraft.id !== e.id) {
    const cfg = myConfig(e.id);
    const t = splitMinutes(cfg.workVolume);
    const has = cfg.workVolume !== null;
    cardioDraft = { id: e.id, tmin: has ? t.min : "", tsec: has && t.sec > 0 ? t.sec : "", notes: cfg.notes };
  }
  const d = cardioDraft;
  const fields = [
    { type: "group", title: "Target time for you", fields: [
      { type: "pair", fields: [{ key: "tmin", label: "Minutes", type: "number" }, { key: "tsec", label: "Seconds", type: "number" }] },
      { type: "note", small: false, text: "Shown on the log card as your target. The machine's clock sets the actual time." },
    ] },
    { key: "notes", label: "Notes (seat height, level, etc.)", type: "textarea" },
  ];
  app.innerHTML =
    subHead(esc(e.name), "Back without saving") + timeBar() +
    formHtml(fields, d, "f_") + neverBoxHtml() + '<button class="primary" id="save">Save</button>';
  bindForm(fields, d, render, "f_");
  bindNever(e);
  wire({
    back: goBack,
    save: () => {
      savePerson(setPersonal(peopleView(), curPerson(), curGym(), e.id, { notes: d.notes, volume: { working: { weight: makeMinutes(toNumber(d.tmin), toNumber(d.tsec)) } } }));
      saveNever(e);
      go("setup");
    },
  });
}

function renderEdit() {
  const e = exList().find((x) => x.id === editId);
  if (isCardio(e)) return renderEditCardio(e);
  const cfg = myConfig(e.id);
  const eff = myEffective(e.id);   // what this machine uses right now
  const key = modeKey();
  const withExtras = hasExtras(e);
  const withWarmup = supportsWarmup(e);
  const hasStack = hasPins(e);
  const extraFor = (kind) => {
    const x = mySavedExtra(e.id, kind, key);
    return Number.isFinite(x) ? x : 0;
  };

  // The boxes are kept in a draft and saved with Save (Back without saving drops them).
  const draftKey = e.id + "|" + key;
  if (!weightDraft || weightDraft.id !== draftKey) {
    const own = (kind) => {   // a machine with extras shows the stack weight and the extra apart (the total is saved)
      const total = cfg[kind + key];
      const extra = total === null ? 0 : extraFor(kind);
      return { [kind]: !withExtras || total === null ? total : totalWeight(total, -extra), [kind + "Extra"]: extra };
    };
    weightDraft = { id: draftKey, ...own("start"), ...own("work"), warmReps: myOwnWarmupReps(e.id, key), reps: cfg["reps" + key], sets: cfg["sets" + key], notes: cfg.notes };
  }
  const d = weightDraft;

  // A stack weight: chosen from the machine's stack when it has one, otherwise typed.
  const stackField = (kind, label) => ({
    key: kind, type: hasStack ? "select" : "number", placeholder: "none",
    label: hasStack ? label + " weight" : label + " weight (" + e.unit + ")",
    options: () => [["", "None"], ...weightOptions(e, toNumber(d[kind]) ?? undefined).map((w) => [w, w + " " + e.unit])],
  });
  // A warm-up or working weight. Machines with extras get a stack weight and an extra list (the total is the sum).
  const weightFields = (kind, label) => !withExtras ? [stackField(kind, label)] : [{ type: "pair", fields: [
    stackField(kind, label),
    { key: kind + "Extra", label: "Extra", type: "select", options: [[0, "None"], ...extraOptions(e).map((x) => [x, "+" + x + " " + e.unit])] },
  ] }];
  const fields = [
    { type: "note", small: false, text: hasStack ? "Weights come from this machine's stack." : "No stack set up yet. Add one under Gyms: tap the gym, then Edit on the machine." },
    { type: "group", title: sessionLabel(session) + " for you", fields: [
      ...(withWarmup
        ? [...weightFields("start", "Warm-up"), { key: "warmReps", label: "Warm-up reps", type: "number", placeholder: "default " + myWarmupReps(e.id, key) }]
        : [{ type: "note", small: false, text: "No warm-up set for this exercise." }]),
      ...weightFields("work", "Working"),
      { type: "pair", fields: [
        { key: "reps", label: "Working reps", type: "number", placeholder: "default " + eff["reps" + key] },
        { key: "sets", label: "Working sets", type: "number", placeholder: "default " + eff["sets" + key] },
      ] },
      { type: "note", small: false, text: "The warm-up is optional. Leave reps or sets blank to use the defaults." },
    ] },
    { key: "notes", label: "Notes (seat height, pad position, etc.)", type: "textarea" },
    { type: "note", small: false, text: "Notes are the same for Heavy and Volume days." },
  ];

  app.innerHTML =
    subHead(esc(e.name), "Back without saving") + timeBar() + formHtml(fields, d, "f_") +
    box("Supersets", '<div id="ssBody"></div>') +
    neverBoxHtml() + limbBoxHtml() +
    '<button class="primary" id="save">Save</button>';
  bindForm(fields, d, render, "f_");
  bindNever(e);
  bindLimb(e);

  // Superset choices are kept in a draft and saved with Save (Back without saving drops them).
  if (!ssDraft || ssDraft.id !== e.id) ssDraft = { id: e.id, prefs: pairPrefs() };
  const drawSuperset = () => {
    const prefs = ssDraft.prefs;
    const on = isSuitable(prefs, e.id);
    const c = pairCandidates({ ex: e, all: exList().filter((x) => !isCardio(x)), prefs, anyDay: ANY_DAY_SUPERSET });
    const L = blocks();
    const pairRows = (list) => list.map((x) => {
      const paired = hasPair(prefs, e.id, x.id);
      const m = muscleLabel(muscleOf(x));
      return [(paired ? "&#10003; " : "") + esc(x.name) + (m ? "<small>" + esc(m) + (paired ? " · paired" : "") + "</small>" : ""), () => {
        ssDraft.prefs = paired ? removePair(prefs, e.id, x.id) : addPair(prefs, e.id, x.id);
        drawSuperset();
      }];
    });
    const group = (id, title, list) => list.length ? muted("<strong>" + title + "</strong>") + L.items(id, pairRows(list)) : "";
    $("ssBody").innerHTML =
      muted("Mark this exercise as suitable for supersets, then choose what it can be paired with.") +
      L.chips("ssSwitch", [["Not for supersets", !on, () => {
        const n = pairedWith(prefs, e.id).length;
        if (n > 0 && !confirm("Turning this off removes its " + n + (n === 1 ? " pair" : " pairs") + ". Continue?")) return;
        ssDraft.prefs = setSuitable(prefs, e.id, false);
        drawSuperset();
      }], ["Suitable for supersets", on, () => { ssDraft.prefs = setSuitable(prefs, e.id, true); drawSuperset(); }]]) +
      (on
        ? (c.opposite.length + c.rest.length + c.other.length === 0
            ? muted("No other exercises are marked suitable yet. Mark them on their own Set up screens, then come back to pair them.")
            : group("ssOpposite", "Opposite muscles", c.opposite) + group("ssRest", "Rest of " + esc((ANY_DAY_SUPERSET.includes(e.id) && hasDayType() ? typeInfo(session.type) : typeInfo(e.group))?.label ?? "this session"), c.rest) + group("ssOther", "Other sessions", c.other))
        : "");
    L.bind();
  };
  drawSuperset();

  wire({
    back: goBack,
    save: () => {
      const mode = key === "Heavy" ? "heavy" : "volume";
      const patch = { notes: d.notes, [mode]: { warmup: {}, working: {} } };
      for (const kind of withWarmup ? ["start", "work"] : ["work"]) {
        const part = patch[mode][kind === "start" ? "warmup" : "working"];
        const typed = toNumber(d[kind]);
        if (!withExtras) { part.weight = typed; continue; }
        const extra = typed === null ? 0 : Number(d[kind + "Extra"]);
        part.weight = typed === null ? null : totalWeight(typed, extra);       // the total is what is used
        part.extra = typed === null || extra === 0 ? null : extra;             // remembered so the split shows again
      }
      if (withWarmup) patch[mode].warmup.reps = wholeOrNull(d.warmReps);
      patch[mode].working.reps = wholeOrNull(d.reps);
      patch[mode].working.sets = wholeOrNull(d.sets);
      savePerson(setPersonal(peopleView(), curPerson(), curGym(), e.id, patch));
      savePairs(ssDraft.prefs);
      saveNever(e);
      saveLimb(e);
      go("setup");
    },
  });
}

// ---------- Stack of a stack machine: edited on the Edit item screen (Gym screen, Edit) ----------
// The stack boxes and the list of weights they build, used by the Edit item screen.
// bindStackForm hooks the boxes up after the html is on the page and returns readSpec.
function stackFormHtml(e, savedSpec) {
  const unit = e.unit;
  const saved = savedSpec || {};
  const changes = Array.isArray(saved.changes) ? saved.changes : [];

  const stepSelect = (id, chosen, optional) =>
    selectHtml(id, (optional ? '<option value="">None</option>' : "") + optionsHtml(stepChoices(unit), chosen, (s) => s + " " + unit));
  const changeRow = (n) => {
    const c = changes[n - 1] || {};
    return cols(numField("s_at" + n, "From weight (" + unit + ")", c.at, "e.g. 100"), field("s_cs" + n, "New step", stepSelect("s_cs" + n, c.step, true)));
  };

  return (
    numField("s_low", "Lowest weight (" + unit + ")", saved.low, "e.g. 10") +
    field("s_step", "Step", stepSelect("s_step", saved.step ?? defaultStep("stack", unit), false)) +
    box("Step changes (optional)",
      muted("Use these if the step changes part way up the stack, e.g. from 100 " + unit + " the step becomes 15 " + unit + ".") + changeRow(1) + changeRow(2)) +
    numField("s_top", "Top weight (" + unit + ")", saved.top, "e.g. 150") +
    box("Weights on this machine",
      '<div id="preview"></div><div class="other"><input id="s_add" type="number" inputmode="decimal" step="any" placeholder="Add a weight, e.g. 125"><button id="addBtn">Add weight</button></div>')
  );
}

function bindStackForm(e) {
  const unit = e.unit;
  const readSpec = () => ({
    low: toNumber($("s_low").value),
    step: Number($("s_step").value),
    top: toNumber($("s_top").value),
    changes: [1, 2].map((n) => {
      const step = Number($("s_cs" + n).value);
      return { at: toNumber($("s_at" + n).value), step: step > 0 ? step : null };
    }),
  });

  const drawPreview = (message) => {
    $("preview").innerHTML =
      muted(esc(message)) +
      (stackPins.length ? muted(stackPins.length + " weights. Tap one to remove it.", "small") : "") +
      stackPins.map((w) => '<button class="chip" data-w="' + w + '">' + w + "</button>").join("");
    $("preview").querySelectorAll(".chip").forEach((b) => {
      b.onclick = () => { stackPins = removePin(stackPins, Number(b.dataset.w)); drawPreview("Removed " + b.dataset.w + " " + unit + "."); };
    });
  };

  // Typing in the boxes rebuilds the list (this replaces any weights added or removed by hand).
  const rebuild = () => {
    const r = buildPins(readSpec());
    if (r.error) return drawPreview(r.error);
    stackPins = r.pins;
    drawPreview(r.note || "Built from the boxes. Check it against the machine.");
  };
  for (const id of ["s_low", "s_step", "s_at1", "s_cs1", "s_at2", "s_cs2", "s_top"]) {
    $(id).addEventListener("input", rebuild);
    $(id).addEventListener("change", rebuild);
  }
  drawPreview(stackPins.length ? "Saved weights shown below." : "Fill in the boxes to see the weights.");
  $("addBtn").onclick = () => {
    const w = toNumber($("s_add").value);
    if (w === null) return;
    stackPins = addPin(stackPins, w);
    $("s_add").value = "";
    drawPreview("Added " + w + " " + unit + ".");
  };
  return { readSpec };
}

const stackToSave = (spec) => ({ low: spec.low, step: spec.step, top: spec.top, changes: spec.changes.filter((c) => c.at !== null && c.step !== null) });

// ---------- Gyms ----------
// Each gym has its own equipment list. This screen shows the gyms, renames them, sets the default gym and
// adds a new one (blank, or with chosen equipment copied from another gym).
const typeLabel = (t) => TYPES.find((x) => x.id === t)?.label ?? "Equipment";
const gymItems = (id) => visibleEntries(gymById(id) || {});   // the items in use (hidden ones are left out)
const saveGym = (id, gym) => saveDb(putGym(db, id, gym));
const flashHtml = () => (flash ? '<div class="note">' + esc(flash) + "</div>" : "");

function renderGyms() {
  const L = blocks();
  app.innerHTML =
    subHead("Gyms") + flashHtml() +
    muted("Each gym has its own equipment. Tap a gym to rename it, make it your default or see its equipment.") +
    L.items("list", gyms().map((g) => [
      esc(g.name) + "<small>" +
        [g.id === curDefaultGym() && "Default", g.id === curGym() && "In use now", gymItems(g.id).length + " items"].filter(Boolean).join(" &middot; ") +
        "</small>",
      () => { gymId = g.id; gsTab = "equipment"; go("gymEdit"); },
    ])) +
    '<button class="secondary" id="addGymBtn">Add a gym</button>';
  flash = "";
  L.bind();
  wire({
    back: goBack,
    addGymBtn: () => { draft = { name: "", from: "", ids: new Set() }; go("gymAdd"); },
  });
}

function renderGymEdit() {
  const g = gymById(gymId);
  if (!g) return go("gyms");
  const items = gymItems(gymId);
  const hidden = hiddenEntries(g);
  const L = blocks();
  let cardN = 0;   // each list of cards needs its own id
  // The rows of a list of equipment: Edit and Hide on items in use, Restore on hidden ones.
  const itemCards = (list, kind) => L.cards("eq" + cardN++, list.map(([id, i]) => {
    const saved = i.weightSet && g.weightSets?.[i.weightSet]
      ? " &middot; uses " + esc(g.weightSets[i.weightSet].name)
      : Array.isArray(i.pins) && i.pins.length > 0 ? " &middot; " + (i.type === "stack" ? "stack" : "weight list") + " saved" : "";
    return {
      title: i.name, sub: i.unit + saved,
      actions: [
        ...(kind === "hide" ? [["Edit", () => {
          editItemId = id;
          itemEditDraft = { name: i.name, group: i.group, muscle: i.muscle || "", type: i.type, unit: i.unit, useSet: false, watts: i.watts !== false };
          stackPins = Array.isArray(i.pins) ? [...i.pins] : [];
          go("gymItemEdit");
        }]] : []),
        [kind === "hide" ? "Hide" : "Restore", () => {
          saveGym(gymId, kind === "hide" ? hideItem(g, id) : restoreItem(g, id));
          flash = kind === "hide" ? "Hid " + i.name + ". You can bring it back under Hidden." : "Brought back " + i.name;
          render();
        }],
      ],
    };
  }));
  // The gym's dumbbells and barbell are equipment like the machines: Edit changes their weights and unit,
  // Hide means the gym does not have them (the exercises that use them are hidden with them).
  const setIds = Object.keys(g.weightSets || {}).filter((k) => SET_TYPES.includes(g.weightSets[k].type));
  const setLabel = (sid) => typeInfoOf(g.weightSets[sid].type)?.setName ?? "Weights";
  const setCards = (list, kind) => L.cards("ws" + cardN++, list.map((sid) => {
    const ws = g.weightSets[sid];
    return {
      title: setLabel(sid),
      sub: ws.unit + " &middot; " + ws.pins.length + " weights" + (kind === "restore" ? " &middot; " + weightSetUsers(g, sid).length + " exercises" : ""),
      actions: [
        ...(kind === "hide" ? [["Edit", () => { editSetId = sid; setPins = [...g.weightSets[sid].pins]; go("gymSet"); }]] : []),
        [kind === "hide" ? "Hide" : "Restore", () => {
          const n = weightSetUsers(g, sid).length;
          if (kind === "hide" && !confirm("Hide the " + setLabel(sid) + "? The " + n + " exercises that use them are hidden too. Nothing is deleted, and Restore brings them all back.")) return;
          saveGym(gymId, kind === "restore" ? restoreWeightSet(g, sid) : hideWeightSet(g, sid));
          flash = kind === "restore" ? "Brought back the " + setLabel(sid) + " and its exercises" : "Hid the " + setLabel(sid) + ". You can bring it back under Hidden.";
          render();
        }],
      ],
    };
  }));
  const shownSets = setIds.filter((k) => !isSetHidden(g, k));
  const hiddenSets = setIds.filter((k) => isSetHidden(g, k));
  const listLabel = (t) => t.listLabel ?? t.label;
  // The chips under Gym settings pick one part of the screen so it stays short: Units, Free weights or Equipment.
  // On Equipment, the kind chips (the same ones as the exercise list) filter the list AND are the gym's default kind.
  const kind = listDefaultOf(g);
  const kindInfo = LIST_KINDS.find((k) => k.id === kind);
  const counts = kindCountsOfEntries(items);
  const inKind = entriesOfKind(items, kind);
  const hiddenKind = entriesOfKind(hidden, kind);
  const groups = TYPES.filter((t) => kindInfo.types.includes(t.id))
    .map((t) => [listLabel(t), inKind.filter(([, i]) => i.type === t.id)]).filter(([, list]) => list.length > 0);
  const unitsPart = () => box("Units",
    muted("The unit new equipment of each kind starts in. The dumbbells and barbell have their own units: tap Edit on them under Free weights. For cardio it also changes the cross trainer and bike (the rowing machine stays in metres).", "small") +
    TYPES.filter((t) => !SET_TYPES.includes(t.id)).map((t) =>
      '<div class="cardhead mt10"><div>' + esc(t.label) + "</div>" +
      L.chips("unit_" + t.id, (t.distance ? GYM_DISTANCE_UNITS : UNITS).map((u) => [u, g.units?.[t.id] === u, () => { saveGym(gymId, setDefaultUnit(g, t.id, u)); render(); }]), "choices sm") + "</div>").join(""));
  const freePart = () =>
    (shownSets.length > 0 ? box("Free weights (" + shownSets.length + ")", setCards(shownSets, "hide")) : muted("No free weights at this gym.")) +
    (hiddenSets.length > 0
      ? muted("Hidden free weights are kept with their weights and history. Restore brings one back with its exercises.", "small") +
        box("Hidden free weights", setCards(hiddenSets, "restore"))
      : "");
  const equipmentPart = () =>
    L.chips("gsKinds", LIST_KINDS.map((k) => [k.label + " " + counts[k.id], kind === k.id, () => { saveGym(gymId, setListDefault(g, k.id)); render(); }]), "choices sm fit", "mt12") +
    (groups.length === 0 ? muted("No " + kindInfo.label.toLowerCase() + " equipment yet.") : "") +
    groups.map(([label, list]) => box(esc(label) + " (" + list.length + ")", itemCards(list, "hide"))).join("") +
    '<button class="secondary" id="addItemBtn">Add equipment</button>' +
    (hiddenKind.length > 0
      ? "<h2>Hidden (" + hiddenKind.length + ")</h2>" +
        muted("Hidden items are kept with their weights and history. Restore brings one back.", "small") +
        box("Hidden " + kindInfo.label.toLowerCase(), itemCards(hiddenKind, "restore"))
      : "");
  app.innerHTML =
    subHead(esc(g.name)) + flashHtml() +
    field("ge_name", "Gym name", '<input class="field" id="ge_name" type="text" value="' + esc(g.name) + '">') +
    '<button class="secondary" id="saveName">Save name</button>' +
    (curDefaultGym() === gymId ? muted("This is your default gym. The app starts here.") : '<button class="secondary" id="makeDefault">Make this my default gym</button>') +
    (curGym() === gymId ? muted("You are using this gym now.") : '<button class="primary" id="useNow">Use this gym now</button>') +
    "<h2>Gym settings</h2>" +
    L.chips("gsTabs", [["Units", "units"], ["Free weights", "free"], ["Equipment", "equipment"]].map(([label, id]) => [label, gsTab === id, () => { gsTab = id; render(); }]), "choices fit") +
    (gsTab === "units" ? unitsPart() : gsTab === "free" ? freePart() : equipmentPart());
  flash = "";

  L.bind();
  wire({
    back: goBack,
    saveName: () => {
      const next = renameGymDb(db, gymId, $("ge_name").value);
      if (next === db) { alert("Enter a name for the gym."); return; }
      saveDb(next);
      flash = "Name saved";
      render();
    },
    makeDefault: () => { saveDb(setDefault(db, gymId)); flash = "Default gym changed"; render(); },
    useNow: () => { chooseGym(gymId); flash = "Now using " + gymName(gymId); render(); },
    addItemBtn: () => { itemDraft = { name: "", type: "stack", group: "legs", unit: g.units?.stack ?? "lb" }; go("gymItemAdd"); },
  });
}

// Adds a piece of equipment to the gym. A dumbbell or barbell exercise uses the gym's weight set for it.
function renderGymItemAdd() {
  const g = gymById(gymId);
  if (!g) return go("gyms");
  const d = itemDraft;
  const set = setIdFor(d.type) ? g.weightSets?.[setIdFor(d.type)] : null;
  const fields = [
    { key: "name", label: "Name", type: "text", placeholder: "e.g. Chest Press" },
    { key: "type", label: "Type", type: "select", redraw: true, options: TYPES.map((t) => [t.id, t.addLabel ?? typeLabel(t.id)]),
      onChange: (x) => { x.unit = g.units?.[x.type] ?? x.unit; x.group = x.type === "cardio" ? "cardio" : x.group === "cardio" ? "legs" : x.group; } },
    { key: "group", label: "Session", type: "select", show: (x) => x.type !== "cardio", options: ["legs", "arms", "abs"].map((id) => [id, typeInfo(id).label]) },
    { type: "note", show: (x) => x.type === "cardio", text: "Cardio machines log time, distance and optional watts. They appear under Cardio." },
    { type: "note", show: () => !!set, text: () => "Uses this gym's " + set.name + " list (" + set.unit + "). Change the list with Edit on the gym screen." },
    { key: "unit", label: "Unit", type: "select", redraw: true, show: () => !set, options: (x) => unitsFor(x.type).map((u) => [u, u]) },
    { type: "note", show: (x) => x.type === "stack", text: "Set up the stack with Edit on the machine once it is added." },
  ];
  app.innerHTML = subHead("Add equipment", "Back without adding") + formHtml(fields, d, "ia_") + '<button class="primary" id="addBtn">Add</button>';
  bindForm(fields, d, render, "ia_");
  wire({
    back: goBack,
    addBtn: () => {
      const name = d.name.trim();
      const c = checkName(g, name);
      if (c.reason === "blank") { alert("Enter a name for the equipment."); return; }
      if (c.reason === "duplicate") { alert("This gym already has \"" + g.equipment[c.existing].name + "\"."); return; }
      if (c.reason === "hidden") {
        if (confirm("\"" + g.equipment[c.existing].name + "\" is hidden in this gym. Bring it back instead?")) {
          saveGym(gymId, restoreItem(g, c.existing));
          flash = "Brought back " + g.equipment[c.existing].name;
          go("gymEdit");
        }
        return;
      }
      const setKey = set ? setIdFor(d.type) : null;
      let base = g;
      if (setKey && isSetHidden(g, setKey)) {
        if (!confirm("The " + set.name + " are hidden in this gym. Bring them back and add this exercise?")) return;
        base = restoreWeightSet(g, setKey);
      }
      const r = addItem(base, { name, type: d.type, group: d.group, ...(set ? {} : { unit: d.unit }), ...(d.type === "bodyweight" ? { min: 0 } : {}) });
      saveGym(gymId, setListDefault(r.gym, listKindOf({ type: d.type })));   // open the chip the new item is under
      gsTab = "equipment";
      flash = "Added " + name;
      go("gymEdit");
    },
  });
}

// Edits one item: its name and session always; its type and unit only while it has no logged sets at this gym.
// A dumbbell or barbell exercise takes its weights and unit from the gym's list for it.
// Edits a cardio machine: its name, distance unit (km, miles or metres; always changeable because distances are saved in
// metres) and whether it records watts.
function renderGymItemEditCardio(g, it) {
  const d = itemEditDraft;
  const fields = [
    { key: "name", label: "Name", type: "text" },
    { key: "unit", label: "Distance unit", type: "select", options: DISTANCE_UNITS.map((u) => [u, { km: "km", mi: "miles", m: "metres" }[u]]) },
    { type: "note", text: "Distances are saved in metres, so changing the unit never changes your history." },
    { key: "watts", label: "Watts", type: "choice", options: [[true, "Record watts"], [false, "No watts"]], isActive: (x, v) => (x.watts !== false) === v },
    { type: "note", text: "Watts are never required when you log a session." },
  ];
  app.innerHTML = subHead("Edit " + esc(it.name), "Back without saving") + formHtml(fields, d, "ie_") + '<button class="primary" id="saveItem">Save</button>';
  bindForm(fields, d, render, "ie_");
  wire({
    back: goBack,
    saveItem: () => {
      const r = editItem(g, editItemId, { name: d.name, unit: d.unit, watts: d.watts });
      if (r.reason === "blank") { alert("Enter a name for the equipment."); return; }
      if (r.reason === "duplicate" || r.reason === "hidden") { alert("This gym already has \"" + g.equipment[r.existing].name + "\" (" + (r.reason === "hidden" ? "hidden" : "in use") + ")."); return; }
      saveGym(gymId, r.gym);
      flash = "Saved " + d.name.trim();
      goBack();
    },
  });
}

function renderGymItemEdit() {
  const g = gymById(gymId);
  const it = g?.equipment?.[editItemId];
  if (!it) return go("gymEdit");
  if (it.type === "cardio") return renderGymItemEditCardio(g, it);
  const d = itemEditDraft;
  const locked = idsWithHistory(sets, gymId).has(editItemId);
  const setId = setIdFor(d.type);
  const set = setId ? g.weightSets?.[setId] : null;
  const linked = !!set && (d.useSet || (d.type === it.type && !!it.weightSet));
  // A stack machine's weights are edited here too, saved straight into this gym's item (any gym, not only the
  // one in use). Changing the type or unit comes first: the stack is shown once those are saved.
  const stackItem = it.type === "stack";
  const stackOk = stackItem && d.type === it.type && d.unit === it.unit;
  const stackHtml = !stackItem ? "" :
    stackOk ? "<h2>Stack</h2>" + stackFormHtml(it, it.stackSpec)
    : muted("Save the change of type or unit first, then edit the stack.", "small");
  const autoMuscle = muscleOf({ id: editItemId, name: d.name });   // what the app picks when none is chosen
  const typeLabelFor = (id) => typeInfoOf(id).addLabel ?? typeLabel(id);
  const fields = [
    { key: "name", label: "Name", type: "text" },
    { type: "pair", fields: [
      { key: "group", label: "Session", type: "select", options: ["legs", "arms", "abs"].map((id) => [id, typeInfo(id).label]) },
      { key: "muscle", label: "Muscle", type: "select",
        options: [["", "Auto: " + (muscleLabel(autoMuscle) || "none")], ...Object.entries(MUSCLES)] },
    ] },
    { type: "note", text: "The muscle is used to suggest opposite-muscle partners for supersets." },
    { type: "note", show: () => locked, text: "Type and unit can't change because this exercise has logged sets at this gym. Name and session can." },
    { key: "type", label: "Type", type: "select", show: () => !locked, redraw: true,
      options: TYPES.filter((t) => t.id !== "cardio").map((t) => [t.id, typeLabelFor(t.id)]),
      onChange: (x) => { x.useSet = false; } },
    { type: "note", show: () => !!set,
      text: () => linked || d.type !== it.type
        ? "Uses this gym's " + set.name + " list (" + set.unit + "). Change the list with Edit on the gym screen."
        : "Not linked to this gym's " + set.name + " list (this exercise is in " + it.unit + ")." },
    { type: "note", show: () => !set && locked, text: "Unit: " + it.unit },
    { key: "unit", label: "Unit", type: "select", show: () => !set && !locked, redraw: stackItem, options: UNITS.map((u) => [u, u]) },
  ];
  app.innerHTML =
    subHead("Edit " + esc(it.name), "Back without saving") + formHtml(fields, d, "ie_") +
    (set && !linked && d.type === it.type ? '<button class="secondary" id="useSetBtn">Use the ' + esc(set.name) + " list</button>" : "") +
    stackHtml +
    '<button class="primary" id="saveItem">Save</button>' +
    (stackOk && hasPins(it) ? '<button class="ghost" id="clearStack">Clear the stack</button>' : "");

  const stackForm = stackOk ? bindStackForm(it) : null;
  bindForm(fields, d, render, "ie_");
  wire({
    back: goBack,
    ...(set && !linked && d.type === it.type ? { useSetBtn: () => { d.useSet = true; render(); } } : {}),
    ...(stackOk && hasPins(it) ? { clearStack: () => {
      if (!confirm("Remove the saved weights for this machine?")) return;
      saveGym(gymId, updateItem(g, editItemId, { pins: null, stackSpec: null }));
      stackPins = [];
      render();
    } } : {}),
    saveItem: () => {
      const patch = { name: d.name, group: d.group, muscle: d.muscle, type: d.type, useSet: d.useSet, ...(set ? {} : { unit: d.unit }) };
      const changes = [d.type !== it.type && "type", d.useSet && "list", !set && !locked && d.unit !== it.unit && "unit"].filter(Boolean);
      if (changes.length > 0 && !confirm("Changing the " + changes.join(" and ") + " restarts this exercise's weight list. Continue?")) return;
      const toSet = setIdFor(d.type) && (d.type !== it.type || d.useSet) ? setIdFor(d.type) : null;
      let base = g;
      if (toSet && isSetHidden(g, toSet)) {
        if (!confirm("The " + g.weightSets[toSet].name + " are hidden in this gym. Bring them back too?")) return;
        base = restoreWeightSet(g, toSet);
      }
      const r = editItem(base, editItemId, patch, idsWithHistory(sets, gymId));
      if (r.reason === "blank") { alert("Enter a name for the equipment."); return; }
      if (r.reason === "duplicate" || r.reason === "hidden") { alert("This gym already has \"" + g.equipment[r.existing].name + "\" (" + (r.reason === "hidden" ? "hidden" : "in use") + ")."); return; }
      if (!r.ok) { alert("This exercise has logged sets at this gym, so its type and unit can't change."); return; }
      saveGym(gymId, stackOk && stackPins.length > 0 ? updateItem(r.gym, editItemId, { pins: stackPins, stackSpec: stackToSave(stackForm.readSpec()) }) : r.gym);
      flash = "Saved " + d.name.trim();
      goBack();
    },
  });
}

// Edits the weights of the gym's dumbbell set (add or remove weights, or start again from the usual ones) or
// the top weight of its barbell set.
function renderGymSet() {
  const g = gymById(gymId);
  const ws = g?.weightSets?.[editSetId];
  if (!ws) return go("gymEdit");
  const bar = ws.type === "barbell";
  const used = weightSetUsers(g, editSetId).length;
  const L = blocks();
  app.innerHTML =
    subHead(esc(ws.name), "Back without saving") +
    muted(used + " exercises use this list. Weights are in " + ws.unit + (bar ? "." : ", per dumbbell (the weight in each hand).")) +
    "<label>Unit</label>" + L.chips("wsUnit", UNITS.map((u) => [u, ws.unit === u, () => {
      if (u === ws.unit) return;
      const r = setWeightSetUnit(g, editSetId, u, idsWithHistory(sets, gymId));
      if (r.reason === "history") { alert("Exercises using the " + ws.name + " list have logged sets at this gym, so its unit can't be changed."); return; }
      if (!r.ok || !confirm("Change to " + u + "? The list of weights starts again at the usual " + u + " weights.")) return;
      saveGym(gymId, r.gym);
      setPins = [...r.gym.weightSets[editSetId].pins];
      render();
    }])) +
    (bar
      ? numField("w_top", "Top weight (" + ws.unit + ")", ws.top, "e.g. 200") +
        muted("The barbell goes up in steps of 10 " + ws.unit + ". Each exercise adds 2.5, 5 or 7.5 " + ws.unit + " on top.", "small")
      : box("Weights",
          '<div id="preview"></div><div class="other"><input id="w_add" type="number" inputmode="decimal" step="any" placeholder="Add a weight, e.g. 17.5"><button id="addBtn">Add weight</button></div>') +
        '<button class="ghost" id="resetBtn">Start again from the usual weights</button>') +
    '<button class="primary" id="saveSet">Save</button>';

  const draw = (message) => {
    $("preview").innerHTML =
      muted(esc(message)) + muted(setPins.length + " weights. Tap one to remove it.", "small") +
      setPins.map((w) => '<button class="chip" data-w="' + w + '">' + w + "</button>").join("");
    $("preview").querySelectorAll(".chip").forEach((b) => {
      b.onclick = () => { setPins = removePin(setPins, Number(b.dataset.w)); draw("Removed " + b.dataset.w + " " + ws.unit + "."); };
    });
  };
  L.bind();
  if (!bar) draw("Saved weights shown below.");
  const done = () => { flash = ws.name + " saved"; goBack(); };
  wire({
    back: goBack,
    addBtn: () => {
      const w = toNumber($("w_add").value);
      if (!(w > 0)) { alert("Enter a weight."); return; }
      setPins = addPin(setPins, w);
      $("w_add").value = "";
      draw("Added " + w + " " + ws.unit + ".");
    },
    resetBtn: () => { setPins = dumbbellWeights(ws.unit); draw("Back to the usual weights."); },
    saveSet: () => {
      if (bar) {
        const top = toNumber($("w_top").value);
        if (!(top >= 10)) { alert("Enter a top weight of at least 10."); return; }
        saveGym(gymId, updateWeightSet(g, editSetId, { top }));
      } else {
        if (setPins.length === 0) { alert("Add at least one weight."); return; }
        saveGym(gymId, updateWeightSet(g, editSetId, { pins: setPins, stackSpec: null }));
      }
      done();
    },
  });
}

function renderGymAdd() {
  const items = draft.from ? gymItems(draft.from) : [];
  const fields = [
    { key: "name", label: "Gym name", type: "text", placeholder: "e.g. Holiday gym" },
    { key: "from", label: "Copy equipment from", type: "select", redraw: true,
      options: () => [["", "Start with no equipment"], ...gyms().map((g) => [g.id, gymName(g.id)])],
      onChange: (x, v) => { x.ids = new Set(v ? gymItems(v).map(([id]) => id) : []); } },
    { type: "note", show: (x) => !!x.from, text: "Tap to tick or untick what this gym also has. Stacks and units are copied. Your own weights and notes are not." },
  ];
  const L = blocks();
  app.innerHTML =
    subHead("Add a gym", "Back without adding") + formHtml(fields, draft, "ga_") +
    (draft.from
      ? '<div class="topbar">' + ghostBtn("allBtn", "Select all") + ghostBtn("noneBtn", "Select none") + "</div>" +
        L.items("copyList", items.map(([id, i]) => [
          (draft.ids.has(id) ? "&#10003; " : "") + esc(i.name) + "<small>" + esc(typeLabel(i.type)) + ", " + i.unit + "</small>",
          () => { if (draft.ids.has(id)) draft.ids.delete(id); else draft.ids.add(id); render(); },
        ]))
      : "") +
    '<button class="primary" id="addBtn">Add gym</button>';
  bindForm(fields, draft, render, "ga_");
  L.bind();
  wire({
    back: goBack,
    allBtn: () => { draft.ids = new Set(items.map(([id]) => id)); render(); },
    noneBtn: () => { draft.ids = new Set(); render(); },
    addBtn: () => {
      // The old add works out the new gym (its name, id and the copied equipment); it is saved as table rows.
      const r = addGym(gymsView(), draft.name, draft.from ? { from: draft.from, ids: [...draft.ids] } : {});
      if (r.id === null) { alert("Enter a name for the gym."); return; }
      saveGym(r.id, r.store.gyms[r.id]);
      gymId = r.id;
      flash = "Added " + gymName(r.id) + (r.copied > 0 ? " with " + r.copied + (r.copied === 1 ? " item" : " items") + " copied" : "");
      go("gymEdit");
    },
  });
}

// ---------- Backup and restore ----------
// Sends a file, then shows the message for how it went (nothing if the person cancelled).
async function shareFile(kind, text, sentMsg, downloadedMsg, isBackup) {
  const result = await sendFile(backupFileName(kind), text);
  if (result !== "cancelled") {
    if (isBackup) save(KEY.lastBackup, new Date().toISOString());
    backupMsg = result === "shared" ? sentMsg : downloadedMsg;
  }
  render();
}

// Reads a chosen file: a machines file adds machines, a full backup replaces what is on the phone.
async function importFile(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = "";
  if (!file) return;
  let text;
  try { text = await file.text(); }
  catch { backupMsg = "That file could not be read."; return render(); }

  const kind = fileKind(text);
  if (kind === "machines") {
    const r = importMachines(gymsView(), curGym(), text);
    if (r.error) backupMsg = r.error;
    else {
      saveGym(curGym(), r.store.gyms[curGym()]);   // the import only changes this gym's equipment
      backupMsg = "Added " + r.count + (r.count === 1 ? " machine" : " machines") + " from the file. Your own weights and notes were not changed.";
    }
  } else if (kind === "backup") {
    const r = parseBackup(text);
    if (r.error) backupMsg = r.error;
    else if (!confirm(
      "Restore this backup?\n\nIn the file: " + describeData(dataSummary(r.backup.store, r.backup.sets)) +
      "\nOn this phone now: " + describeData(dataSummary(wholeStore(), sets)) +
      "\n\nThis replaces what is on this phone."
    )) backupMsg = "Restore cancelled.";
    else {
      const v4 = r.backup.db;   // the saved tables as they were, with Garmin rows and the golf and walk workouts
      if (!v4) backupMsg = "That backup could not be restored. Nothing was changed.";
      else {
        save(KEY.beforeRestore, { at: new Date().toISOString(), store: db });   // a safety copy of everything, in case of a mistake
        saveDb(v4);
        save(KEY.sync, emptySync());   // a restored copy is sent as new data; it never deletes anything online
        alert("Backup restored. The app will now reload.");
        location.reload();
        return;
      }
    }
  } else {
    backupMsg = "That is not a Gym Log file.";
  }
  render();
}

// ---------- Personal bests ----------
// Two screens (Awp, 3 Dec): the list of exercises with a chart of the records broken in the period, and one exercise with its own chart.
// Both share the period (the Home period, or All), the gym (All gyms or one) and the colours; pbs.js does the sums. Home counts every gym.
const PB_COLOR = { machine: "var(--viz-1)", weights: "var(--viz-4)", body: "var(--viz-3)", cardio: "var(--viz-2)" };
const PB_SECOND = "var(--viz-7)";   // the second kind of record of an exercise
const PB_NOTE = { machine: "weight and set records", weights: "weight and set records", body: "reps in a set and in a session", cardio: "speed, watts and walks" };
const pbAll = () => repPeriod === "all";   // the All chip is a period like the others
let pbGym = "all";      // a gym id, or "all"
let pbCat = "all";      // the tile chosen on the list
let pbKind = "all";     // the tile chosen on one exercise
let pbOpen = null;      // the exercise opened: { exerciseId, limb }
let pbPick = null;      // the bar tapped: { key, i }
let pbFrom = "home";    // where Back from the list goes: Home or Progress

function openPbs(from) {
  pbFrom = from; pbGym = "all"; pbCat = "all";
  usePeriod(overviewPeriod, periodKey(ukToday(), overviewPeriod));
  go("pbs");
}

function pbView() {
  const groups = pbGroups(db), today = ukToday(), first = pbFirstDay(groups);
  const period = repPeriod, key = repKey;
  const [from, to] = pbAll() ? [first ?? today, today] : periodRange(key, period);
  return { groups, today, first, period, key, from, to, slots: pbBuckets(period, key, first, today) };
}

// Period chips and arrows, shared by both screens.
function pbPeriodBar(L, v) {
  const atEnd = pbAll() || repKey >= periodKey(v.today, repPeriod);
  const atStart = pbAll() || !v.first || repKey <= periodKey(v.first, repPeriod);
  return L.chips("pbPeriods", REPORT_PERIODS.map((p) => [PERIOD_LABEL[p], p === repPeriod, () => { pbPick = null; setRepPeriod(p); }])) +
    '<div class="repnav"><button id="pbPrev" aria-label="Earlier"' + (atStart ? " disabled" : "") + '>&lsaquo;</button><b>' + esc(periodLabel(repKey, repPeriod)) +
    '</b><button id="pbNext" aria-label="Later"' + (atEnd ? " disabled" : "") + ">&rsaquo;</button></div>";
}
function pbPeriodWire() {
  wire({
    back: goBack,
    pbPrev: () => { repKey = shiftKey(repKey, repPeriod, -1); pbPick = null; render(); },
    pbNext: () => { repKey = shiftKey(repKey, repPeriod, 1); pbPick = null; render(); },
  });
}
// The All gyms button and the gym list; gyms is [[id, name, count]].
function pbGymBar(gymList) {
  const name = (id) => (id === "all" ? "Choose a gym…" : esc(gymList.find(([g]) => g === id)[1]) + " (" + gymList.find(([g]) => g === id)[2] + ")");
  return '<div class="choices"><button id="pbAllGyms" class="allgyms' + (pbGym === "all" ? " active" : "") + '">All gyms</button>' +
    selectHtml("pbGym", optionsHtml(["all", ...gymList.map(([id]) => id)].filter((id) => id !== "all" || pbGym === "all"), pbGym, name)) + "</div>";
}
function pbGymWire() {
  $("pbAllGyms").onclick = () => { pbGym = "all"; pbPick = null; render(); };
  $("pbGym").onchange = (ev) => { pbGym = ev.target.value; pbPick = null; render(); };
}
const pbTiles = (tiles, chosen) =>
  '<div class="pbtiles" style="grid-template-columns:repeat(' + tiles.length + ',1fr)">' +
  tiles.map(([id, label, n, color]) => '<button data-pbtile="' + id + '"' + (id === chosen ? ' class="active"' : "") + "><b>" + n + "</b><span>" + (color ? '<i style="background:' + color + '"></i>' : "") + esc(label) + "</span></button>").join("") + "</div>";
const pbTileWire = (set) => document.querySelectorAll("[data-pbtile]").forEach((b) => { b.onclick = () => { set(b.dataset.pbtile); pbPick = null; render(); }; });
const pbNames = (groups) => [...new Map(groups.filter((g) => g.gymId).map((g) => [g.gymId, g.gymName])).entries()];

function renderPbs() {
  const L = blocks(), v = pbView();
  const recs = pbRecords(v.groups, v.from, v.to, pbGym === "all" ? null : pbGym);
  const count = (c) => recs.filter((r) => r.group.cat === c).length;
  const cats = pbCat === "all" ? PB_CATS : PB_CATS.filter(([c]) => c === pbCat);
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
        : [...new Set(rs.map((r) => r.kind))].map((k) => PB_KINDS[k].name + " " + recordText(k, rs.find((r) => r.kind === k).v, true)).join(" · ");
      return ['<div class="r1"><span><b>' + esc(g.name) + "</b>" + pill + '</span><span><span class="n">' + rs.length + (rs.length === 1 ? " record" : " records") + "</span> &rsaquo;</span></div><small>" + small + "</small>",
        () => { pbOpen = { exerciseId: g.exerciseId, limb: g.limb }; pbKind = "all"; pbPick = null; go("pb"); }];
    });
  };
  const sections = cats.map(([c, label]) => { const rows = rowsOf(c); return rows.length ? '<div class="sub">' + label + "<span>" + PB_NOTE[c] + "</span></div>" + L.items("pbList_" + c, rows) : ""; }).join("");
  app.innerHTML = '<div class="pbs">' + subHead("Personal bests", pbFrom === "home" ? "Home" : "Progress") + pbPeriodBar(L, v) + pbGymBar(gymList) +
    (pbGym !== "all" ? '<div class="note">Machines and cardio for ' + esc(gymList.find(([id]) => id === pbGym)?.[1] ?? "") + " only. Home counts every gym.</div>" : "") +
    pbTiles(tiles, pbCat) +
    (recs.length ? '<div class="chartbox">' + stackChart({ bars, colors: cats.map(([c]) => PB_COLOR[c]), integer: true, tap: false, name: "New records per " + CHILD_WORD(v.period) }) + "</div>" + muted("New records per " + CHILD_WORD(v.period), "small") : muted("No new personal bests in this period.")) +
    '<div class="scroll">' + (sections || "") + "</div></div>";
  L.bind(); pbPeriodWire(); pbGymWire(); pbTileWire((id) => { pbCat = id; });
}
const CHILD_WORD = (period) => (period === "all" ? "year" : CHILD[period]);

function renderPb() {
  const L = blocks(), v = pbView();
  const sibs = v.groups.filter((g) => g.exerciseId === pbOpen.exerciseId && g.limb === pbOpen.limb);
  const several = sibs.length > 1 && sibs.some((s) => s.gymId);
  const g = several ? (pbGym === "all" ? mergeGroups(sibs) : sibs.find((s) => s.gymId === pbGym) ?? mergeGroups(sibs)) : sibs[0];
  const inRange = (r) => r.d >= v.from && r.d <= v.to;
  if (!g.series.some((s) => s.kind === pbKind)) pbKind = "all";
  const shown = pbKind === "all" ? g.series : g.series.filter((s) => s.kind === pbKind);
  const colorOf = (s) => (g.series.indexOf(s) ? PB_SECOND : PB_COLOR[g.cat]);
  const items = shown.map((s, j) => ({
    values: v.slots.map((sl) => { const b = slotBest(s, sl); return b ? chartValue(s.kind, b.v) : null; }),
    color: colorOf(s), side: shown.length > 1 && g.cat !== "body" && j === 1 ? "R" : "L", shared: g.cat === "body",
  }));
  const has = (sl, j) => items[j].values[v.slots.indexOf(sl)] !== null;
  if (!pbPick || pbPick.i >= shown.length || !v.slots.some((sl) => sl.key === pbPick.key && has(sl, pbPick.i))) {
    pbPick = null;
    for (const sl of [...v.slots].reverse()) { const j = shown.findIndex((_, k) => has(sl, k)); if (j >= 0) { pbPick = { key: sl.key, i: j }; break; } }
  }
  const tiles = [["all", "All", g.series.reduce((n, s) => n + s.recs.filter(inRange).length, 0), null], ...g.series.map((s) => [s.kind, PB_KINDS[s.kind].name, s.recs.filter(inRange).length, colorOf(s)])];
  const gymList = several ? sibs.map((s) => [s.gymId, s.gymName, s.series.reduce((n, x) => n + x.recs.filter(inRange).length, 0)]) : [];
  const withGym = (r) => (r.gymName ? " · " + esc(r.gymName) : "");
  const volume = (r) => (r.kg ? " = " + kgText(r.kg, true) + " × " + r.reps : "");
  let readout = "";
  if (pbPick) {
    const s = shown[pbPick.i], b = slotBest(s, v.slots.find((sl) => sl.key === pbPick.key));
    readout = '<div class="readout"><small>' + esc(periodLabel(b.d, "day")) + withGym(b) + " · New record: " + s.name + "</small><b>" + esc(recordText(s.kind, b.v)) + "</b>" + esc(volume(b)) +
      "<small>was " + esc(recordText(s.kind, b.prev, true)) + (b.n > 1 ? " · best of " + b.n + " records this " + CHILD_WORD(v.period) : "") + "</small></div>";
  } else readout = muted("No personal bests for this choice in this period.");
  const all = shown.flatMap((s) => s.recs.filter(inRange).map((r) => ({ ...r, s }))).sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
  const tag = (g.limb ? '<span class="pill limb">Single limb</span>' : "") + (g.walk ? '<span class="pill out">Outdoors</span>' : g.merged ? '<span class="pill out">All gyms</span>' : g.gymName ? '<span class="pill">' + esc(g.gymName) + "</span>" : '<span class="pill out">All gyms</span>');
  app.innerHTML = '<div class="pbs">' + subHead(g.name, "Personal bests") + '<div class="mt8">' + tag + '<span class="pill">' + PB_CATS.find(([c]) => c === g.cat)[1] + "</span></div>" +
    pbPeriodBar(L, v) + (several ? pbGymBar(gymList) : "") + pbTiles(tiles, pbKind) +
    (items.some((x) => x.values.some((n) => n !== null)) ? '<div class="chartbox">' + pairChart({ slots: v.slots.map((sl) => ({ key: sl.key, short: sl.short })), items, picked: pbPick, name: "Personal bests of " + g.name }) + "</div>" : "") + readout +
    '<div class="scroll"><div class="sub">Best now</div>' +
    shown.map((s) => '<div class="rec"><span class="d">' + s.name + '</span><span class="v">' + esc(recordText(s.kind, s.best, true)) + "</span></div>").join("") +
    '<div class="sub">Records ' + (pbAll() ? "so far" : PERIOD_WORDS[repPeriod]) + "<span>" + all.length + "</span></div>" +
    (all.length ? all.map((r) => '<div class="rec"><span class="d">' + esc(periodLabel(r.d, "day")) + " · " + r.s.name + withGym(r) + '</span><span><div class="v">' + esc(recordText(r.s.kind, r.v)) + "</div><div class=\"p\">was " + esc(recordText(r.s.kind, r.prev, true)) + esc(volume(r)) + "</div></span></div>").join("") : muted("No new record in this period.")) +
    "</div></div>";
  L.bind(); pbPeriodWire(); if (several) pbGymWire(); pbTileWire((id) => { pbKind = id; });
  document.querySelectorAll("svg [data-key]").forEach((el) => { el.onclick = () => { pbPick = { key: el.dataset.key, i: Number(el.dataset.i) }; render(); }; });
}

// ---------- Garmin import (step 80) ----------
// The chosen file is matched to the logged workouts and shown as a list; nothing is saved until "Save". gar.rows: { p, choice }.
let gar = { rows: [], dropped: 0 };

// ---------- Reports ----------
// Reports opens a list of reports (Activities, Weight, Heart rate); each is one screen for one period at a time. Arrows step to the next or
// earlier period, the chips change the kind of period, tapping a bar zooms into that smaller period (a month by week, a week by day), and
// the Filter button opens the filters that report has (type, muscle, gym). Each report keeps its own filter. reports.js does the sums.
const ACT_COLOR = { legs: "var(--viz-1)", arms: "var(--viz-2)", abs: "var(--viz-3)", cardio: "var(--viz-4)", golf: "var(--viz-5)", walking: "var(--viz-6)" };   // the one chart palette in style.css
const ZONE_COLOR = ["var(--viz-neutral)", "var(--zone-1)", "var(--zone-2)", "var(--zone-3)", "var(--zone-4)", "var(--zone-5)"];   // below zone 1, then zones 1 to 5 (one blue; the harder the zone the stronger against the background)
const SESSION_BARS = [["legs", "Legs"], ["arms", "Arms"], ["abs", "Abs"]];
// The reports: id, name, and the filter groups each one offers.
const REPORTS = [["act", "Activities", ["types", "gym"]], ["weight", "Weight", ["types", "muscles", "gym"]], ["heart", "Heart rate", ["types"]]];
let repTab = "act";
let repPeriod = overviewPeriod;   // "day" only while zoomed in
let repKey = periodKey(ukToday(), repPeriod);
let repFrom = "reports";   // where Back goes: the list of reports, or Home after a tile
// One period for Home and the reports: choosing it on either screen sets both.
function usePeriod(p, key) {
  overviewPeriod = p; save(KEY.period, p);
  repPeriod = p; repKey = key;
}
let repFilter = { act: {}, weight: {}, heart: {} };


function setRepPeriod(p) {
  const [from, to] = periodRange(repKey, repPeriod);
  const today = ukToday();
  usePeriod(p, periodKey(today >= from && today <= to ? today : from, p));
  render();
}
const timeTick = (s) => (s >= 3600 ? Math.round(s / 360) / 10 + "h" : Math.round(s / 60) + "m");
// Zone names on the tiles and the table: "Zone 0" is time below zone 1.
const ZONE_NAME = ["Zone 0", "Zone 1", "Zone 2", "Zone 3", "Zone 4", "Zone 5"];
const hm = (s) => { const m = Math.round(s / 60), h = Math.floor(m / 60); return h ? h + "h " + String(m % 60).padStart(2, "0") + "m" : m + "m"; };
const zoneSecs = (d) => { const r = zoneRows(d.zones); return r.length ? [r[5].seconds, ...r.slice(0, 5).map((x) => x.seconds)] : [0, 0, 0, 0, 0, 0]; };

// ---------- The list of reports ----------
function renderReports() {
  const v = viewReport(db, "week", periodKey(ukToday(), "week"));
  const sum = {
    act: () => { const n = v.data.activities.reduce((t, a) => t + a[2], 0); return n ? n + (n === 1 ? " activity" : " activities") : "Nothing logged"; },
    weight: () => (v.data.weightKg > 0 ? weightText(v.data.weightKg) : "No weight logged"),
    heart: () => (v.data.zones ? hms(v.data.zones.durationS) + " with heart rate" : "No heart-rate data"),
  };
  const L = blocks();
  const wk = periodRange(periodKey(ukToday(), "week"), "week"), pbWeek = pbRecords(pbGroups(db), wk[0], wk[1]).length;
  app.innerHTML = headTop("Progress") +
    L.items("repList", [...REPORTS.map(([id, label]) => ["<b>" + label + "</b><small>This week: " + esc(sum[id]()) + "</small>", () => { repTab = id; repFrom = "reports"; repPick = null; go("report"); }]),
      ["<b>Personal bests</b><small>This week: " + pbWeek + (pbWeek === 1 ? " record" : " records") + "</small>", () => openPbs("reports")]]);
  L.bind();
}

// ---------- One report ----------
// One screen for the three reports: report buttons, period chips, tiles (the key and the filter), one graph, and a summary card that opens Details.
// A report is a summary: gym, muscle and other filters belong on the Details screen (not designed yet).
let repPick = null;   // the tapped bar's key
let repZones = [];    // zone tiles chosen on the heart-rate report (none = all zones)
const chosenOf = () => (repTab === "heart" ? repZones : repFilter[repTab].types ?? []);

function repTileRows(v) {   // [id, label, text, colour] from the whole period, whatever is chosen
  if (repTab === "act") return ACTIVITY_TYPES.map(([id, label]) => [id, label, String(v.data.activities.find((a) => a[0] === id)?.[2] ?? 0), ACT_COLOR[id]]);
  if (repTab === "weight") return SESSION_BARS.map(([id, label]) => [id, label, compact((v.data.bySession.find((x) => x[0] === id)?.[2] ?? 0) * LB_PER_KG), ACT_COLOR[id]]);
  const secs = zoneSecs(v.data), all = secs.reduce((n, x) => n + x, 0);
  return ZONE_NAME.map((name, i) => [i, name, (all ? Math.round((secs[i] / all) * 100) : 0) + "%", ZONE_COLOR[i]]);
}

function renderReport() {
  const L = blocks();
  const whole = viewReport(db, repPeriod, repKey);   // tiles
  const chosen = chosenOf();
  const v = repTab === "heart" ? whole : viewReport(db, repPeriod, repKey, repFilter[repTab]);   // graph and card
  const first = firstDay(db);
  const atEnd = repPeriod === "all" || repKey >= periodKey(ukToday(), repPeriod);
  const atStart = repPeriod === "all" || !first || repKey <= periodKey(first, repPeriod);
  if (repPick && !v.children.some((c) => c.key === repPick)) repPick = null;
  const pick = repPick ? v.children.find((c) => c.key === repPick) : null;
  const d = pick ? pick.data : v.data;
  const tabs = L.chips("repTabs", REPORTS.map(([id, label]) => [label, id === repTab, () => { repTab = id; repPick = null; render(); }]), "choices repsw", "mt8");
  const kinds = L.chips("repPeriods", REPORT_PERIODS.map((p) => [PERIOD_LABEL[p], p === repPeriod, () => { repPick = null; setRepPeriod(p); }]), "choices sm fit", "mt8");
  const rows = repTileRows(whole);
  const tiles = '<div class="pbtiles" style="grid-template-columns:repeat(' + rows.length + ',1fr)">' + rows.map(([id, label, text, color]) =>
    '<button data-reptile="' + id + '"' + (chosen.includes(id) || chosen.includes(String(id)) ? ' class="active"' : "") + '><b>' + esc(text) + "</b><span>" + '<i style="background:' + color + '"></i>' + esc(label) + "</span></button>").join("") + "</div>";
  let chart = "", card = "", below = "";
  const label = pick ? pick.short : PERIOD_WORDS[repPeriod];
  if (repTab === "act") {
    const ids = ACTIVITY_TYPES.filter(([id]) => !chosen.length || chosen.includes(id));
    const count = (dd, id) => dd.activities.find((a) => a[0] === id)?.[2] ?? 0;
    chart = stackChart({ bars: v.children.map((c) => ({ key: c.key, label: c.short, values: ids.map(([id]) => count(c.data, id)), text: String(ids.reduce((n, [id]) => n + count(c.data, id), 0)) })),
      colors: ids.map(([id]) => ACT_COLOR[id]), integer: true, picked: repPick, name: "Activities per " + CHILD[v.period] });
    const n = ids.reduce((s, [id]) => s + count(d, id), 0);
    card = [label, String(n) + (n === 1 ? " activity" : " activities")];
  } else if (repTab === "weight") {
    const ids = SESSION_BARS.filter(([id]) => !chosen.length || chosen.includes(id));
    const kgOf = (dd, id) => dd.bySession.find((x) => x[0] === id)?.[2] ?? 0;
    chart = stackChart({ bars: v.children.map((c) => ({ key: c.key, label: c.short, values: ids.map(([id]) => kgOf(c.data, id) * LB_PER_KG), text: compact(ids.reduce((n, [id]) => n + kgOf(c.data, id), 0) * LB_PER_KG) })),
      colors: ids.map(([id]) => ACT_COLOR[id]), picked: repPick, name: "Total weight in pounds per " + CHILD[v.period] });
    card = [label, weightText(ids.reduce((n, [id]) => n + kgOf(d, id), 0))];
  } else {
    const zs = ZONE_NAME.map((_, i) => i).filter((i) => !chosen.length || chosen.includes(i));
    chart = stackChart({ bars: v.children.map((c) => { const s = zoneSecs(c.data); return { key: c.key, label: c.short, values: zs.map((i) => s[i]), text: timeTick(zs.reduce((n, i) => n + s[i], 0)) }; }),
      colors: zs.map((i) => ZONE_COLOR[i]), tick: timeTick, picked: repPick, name: "Time in each heart-rate zone per " + CHILD[v.period] });
    const s = zoneSecs(d), total = zs.reduce((n, i) => n + s[i], 0);
    card = [label, hm(total)];
    below = '<div class="scroll"><table class="zt"><tr><th>' + esc(label) + "</th><th>Time</th><th>Share</th></tr>" +
      zs.map((i) => "<tr><td><i style=\"background:" + ZONE_COLOR[i] + '"></i>' + ZONE_NAME[i] + "</td><td>" + hms(s[i]) + "</td><td>" + (total ? Math.round((s[i] / total) * 100) : 0) + "%</td></tr>").join("") +
      '<tr class="tot"><td>Total</td><td>' + hms(total) + "</td><td></td></tr></table></div>";
  }
  const summary = '<button class="readcard" id="repDet"><span><small>' + esc(card[0]) + "</small><b>" + esc(card[1]) + '</b></span><span class="go">Details &rsaquo;</span></button>';
  app.innerHTML = '<div class="pbs rpt">' + subHead("Reports", repFrom === "home" ? "Home" : "Progress") + tabs + kinds +
    '<div class="repnav"><button id="repPrev" aria-label="Earlier"' + (atStart ? " disabled" : "") + '>&lsaquo;</button><b>' + esc(v.label) +
    '</b><button id="repNext" aria-label="Later"' + (atEnd ? " disabled" : "") + ">&rsaquo;</button></div>" + tiles +
    (v.children.length ? '<div class="chartbox">' + chart + "</div>" + summary : muted("Nothing logged in this period.")) + below + "</div>";
  L.bind();
  wire({
    back: goBack,
    repPrev: () => { repKey = shiftKey(repKey, repPeriod, -1); repPick = null; render(); },
    repNext: () => { repKey = shiftKey(repKey, repPeriod, 1); repPick = null; render(); },
    repDet: () => go("repdet"),
  });
  app.querySelectorAll("[data-reptile]").forEach((b) => {
    b.onclick = () => {
      const raw = b.dataset.reptile, id = repTab === "heart" ? Number(raw) : raw;
      const list = repTab === "heart" ? repZones : (repFilter[repTab].types ??= []);
      if (list.includes(id)) list.splice(list.indexOf(id), 1); else list.push(id);
      repPick = null; render();
    };
  });
  app.querySelectorAll("svg [data-key]").forEach((el) => {
    const pickIt = () => { repPick = repPick === el.getAttribute("data-key") ? null : el.getAttribute("data-key"); render(); };
    el.onclick = pickIt;
    el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") pickIt(); };
  });
}

// The screen behind a report's summary card. Gym, muscle group and other filters will live here; not designed yet.
function renderRepDet() {
  const title = REPORTS.find((r) => r[0] === repTab)[1];
  const when = repPick ? periodLabel(repPick, CHILD[repPeriod] ?? repPeriod) : periodLabel(repKey, repPeriod);
  app.innerHTML = subHead(title + " details", "Reports") + '<div class="note mt8">' + esc(when) + "</div>" +
    muted("Details are coming: the sessions behind this summary, with filters for gym, muscle group and more.");
  wire({ back: goBack });
}

async function chooseGarmin(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = "";
  if (!file) return;
  let text;
  try { text = await file.text(); }
  catch { backupMsg = "That file could not be read."; return render(); }
  const r = readFile(text);
  if (r.error) { backupMsg = r.error; return render(); }
  const { kept, dropped } = dedupe(r.activities);
  if (!kept.length) { backupMsg = "That Garmin file has no activities."; return render(); }
  const proposals = matchActivities(kept, db, curPerson()).sort((a, b) => (a.act.start < b.act.start ? 1 : -1));
  gar = { rows: proposals.map((p) => ({ p, choice: defaultChoice(p) })), dropped: dropped.length + r.rejected };
  go("garmin");
}

function renderGarmin() {
  const L = blocks();
  const todo = gar.rows.filter((r) => r.p.status !== "have");
  const saving = accepted(gar.rows).length;
  const look = (r) => {
    const d = describe(r.p, db);
    return "<b>" + esc(d.title) + "</b><small>" + esc(d.detail) + "</small><small>" +
      (canChange(r.p) ? "Tap to change: " : "") + "<b>" + CHOICE_LABEL[r.choice] + "</b></small>";
  };
  app.innerHTML =
    subHead("Garmin activities", "Back without saving") +
    muted(gar.rows.length + " in the file. " + (gar.rows.length - todo.length) + " already saved." +
      (gar.dropped ? " " + gar.dropped + " repeated or unreadable left out." : "") + " Nothing is saved until you tap Save.", "small") +
    L.items("garRows", todo.map((r) => [look(r), () => { if (canChange(r.p)) { r.choice = nextChoice(r.p, r.choice); render(); } }])) +
    '<button class="primary" id="garSave"' + (saving ? "" : " disabled") + ">Save " + saving + (saving === 1 ? " activity" : " activities") + "</button>";
  L.bind();
  wire({
    back: goBack,
    garSave: () => {
      const n = saving;
      saveDb(importActivities(db, curPerson(), accepted(gar.rows)));
      gar = { rows: [], dropped: 0 };
      save(KEY.lastGarmin, new Date().toISOString());
      backupMsg = "Saved " + n + (n === 1 ? " Garmin activity." : " Garmin activities.") + " Your own workout times, distances and watts were not changed.";
      go("backup");
    },
  });
}

function renderBackup() {
  const age = backupAge(load(KEY.lastBackup, null));
  app.innerHTML =
    subHead("Backup &amp; restore") +
    (backupMsg ? '<div class="note">' + esc(backupMsg) + "</div>" : "") +
    box("Back up everything",
      muted("On this phone now: " + esc(describeData(dataSummary(wholeStore(), sets))) + ".") +
      muted("Last backup: " + age.text + (age.stale ? " (a new backup is due)" : "")) +
      muted("Saves your machines, settings and logged sets to one file. Keep it somewhere safe, such as Files, iCloud Drive or an email to yourself.", "small") +
      '<button class="primary" id="backupNow">Back up now</button>') +
    box("Share machines",
      muted("Machine names and stacks only, with no weights or notes. Family can import this file and then set their own weights.", "small") +
      '<button class="secondary" id="shareMachines">Share machines file</button>') +
    box("Import Garmin file",
      garminStatus(db, curPerson(), load(KEY.lastGarmin, null)).map((l) => muted(esc(l))).join("") +
      muted("Heart-rate data from your watch: the file made on your laptop (gym-log-garmin-....json). You check every activity before anything is saved.", "small") +
      '<button class="secondary" id="garminBtn">Choose a Garmin file</button>' +
      '<input type="file" id="garminFile" accept=".json,application/json" class="hide">') +
    box("Import a file",
      muted("A machines file adds machines and leaves your own settings alone. A full backup replaces what is on this phone.", "small") +
      '<button class="secondary" id="importBtn">Choose a file</button>' +
      '<input type="file" id="importFile" accept=".json,application/json" class="hide">');
  backupMsg = "";

  wire({
    back: goBack,
    backupNow: () => shareFile("backup", JSON.stringify(makeBackup({ db }), null, 2),
      "Backup sent. Check that you saved it somewhere safe.", "Backup downloaded.", true),
    shareMachines: () => shareFile("machines", exportMachines(gymsView(), curGym()), "Machines file sent.", "Machines file downloaded."),
    importBtn: () => $("importFile").click(),
    garminBtn: () => $("garminFile").click(),
  });
  $("importFile").onchange = importFile;
  $("garminFile").onchange = chooseGarmin;
}

// The account box has its own screen, linked from Settings.
function renderSignin() {
  app.innerHTML = subHead("Sign in") + accountBox();
  wire({ back: goBack });
  wireAccount();
}

// ---------- Account (steps 30b-1 and 30b-2) ----------
// First sign-in with the one-time password the owner made, then a passkey (Face ID or PIN). Hidden until config.js has the project address and key, so the app looks the same as before.
// acct.step: "start" (not looked yet), "out" (signed out), "in" (signed in).
const acct = { step: "start", email: "", personId: null, msg: "", busy: false, passkeys: null, viaPasskey: false };
let authApi = null;
const haveAccount = () => !!(SYNC.url && SYNC.key);
async function getAuth() {
  authApi ??= makeAuth({ client: await loadClient({ url: SYNC.url, key: SYNC.key }) });
  return authApi;
}
function accountBox() {
  if (!haveAccount()) return "";
  const note = acct.msg ? '<div class="note">' + esc(acct.msg) + "</div>" : "";
  let inner;
  if (acct.step === "start") inner = muted("Checking&hellip;");
  else if (acct.step === "in")
    inner = muted("Signed in as " + esc(acct.email) + (acct.personId ? " (" + esc(acct.personId) + ")" : "") + ".") +
      (acct.passkeys > 0 ? muted("Passkeys on this account: " + acct.passkeys + ".", "small") :
        muted("Add a passkey so next time you only need Face ID or your PIN.", "small") + '<button class="primary" id="acctAdd"' + (acct.busy ? " disabled" : "") + ">Add a passkey</button>") +
      (acct.viaPasskey && acct.passkeys > 0 ?
        muted("Your passkey worked. You can now replace the one-time password with a random one nobody knows.", "small") + '<button class="secondary" id="acctRetire"' + (acct.busy ? " disabled" : "") + ">Retire one-time password</button>" : "") +
      '<button class="secondary" id="acctOut">Sign out</button>';
  else
    inner = '<button class="primary" id="acctPk"' + (acct.busy ? " disabled" : "") + ">Sign in with passkey</button>" +
      muted("First time here? Type your email and the one-time password you were given. Only invited people can sign in.", "small") +
      '<input id="acctEmail" type="email" autocomplete="username" inputmode="email" placeholder="Email address" value="' + esc(acct.email) + '">' +
      '<input id="acctPass" type="password" autocomplete="current-password" placeholder="One-time password">' +
      '<button class="primary" id="acctIn"' + (acct.busy ? " disabled" : "") + ">Sign in</button>";
  return box("Account (online)", note + inner + describeSync({ enabled: SYNC.enabled, info: lastSync }).map((l) => muted(esc(l), "small")).join(""));
}
function wireAccount() {
  if (!haveAccount()) return;
  const redo = () => { if (screen === "signin") render(); };   // only redraw if still on this screen
  const run = async (fn) => {
    if (acct.busy) return;
    acct.busy = true; acct.msg = ""; redo();
    try { await fn(await getAuth()); } catch (e) { acct.msg = "Sign-in did not work: " + e.message; }
    acct.busy = false; redo();
  };
  if (acct.step === "start") {
    acct.step = "pending";
    getAuth().then((a) => a.status()).then((st) => {
      acct.step = st.signedIn ? "in" : "out"; acct.email = st.email || acct.email; acct.personId = st.personId ?? null; acct.msg = st.problem ?? "";
      return st.signedIn ? getAuth().then((a) => a.passkeyCount()).then((n) => { acct.passkeys = n; }) : null;
    }).catch((e) => { acct.step = "out"; acct.msg = "Sign-in is not available: " + e.message; }).finally(redo);
  }
  wire({
    acctIn: () => { acct.email = $("acctEmail").value.trim(); const pw = $("acctPass").value; run(async (a) => {   // read both first: the redraw clears the boxes
      const r = await a.signInFirst(acct.email, pw);
      if (r.ok) { acct.step = "in"; acct.personId = r.personId; acct.viaPasskey = false; acct.passkeys = await a.passkeyCount(); } else acct.msg = r.error;
    }); },
    acctPk: () => run(async (a) => {
      const r = await a.signInPasskey();
      if (r.ok) { acct.step = "in"; acct.personId = r.personId; acct.email = r.email || acct.email; acct.viaPasskey = true; acct.passkeys = await a.passkeyCount(); acct.msg = r.problem ?? ""; }
      else acct.msg = r.error;
    }),
    acctAdd: () => run(async (a) => {
      const r = await a.addPasskey();
      if (r.ok) { acct.passkeys = await a.passkeyCount(); if (acct.passkeys === null) acct.passkeys = 1; acct.msg = "Passkey added. Sign out and try Sign in with passkey to prove it works."; }
      else acct.msg = r.error;
    }),
    acctRetire: () => { if (!confirm("Replace the one-time password with a random one? Afterwards only your passkey signs you in on any device. A lost phone then needs a new one-time password from the dashboard.")) return;
      run(async (a) => { const r = await a.retirePassword(); if (r.ok) acct.viaPasskey = false; acct.msg = r.ok ? "The one-time password is retired." : r.error; }); },
    acctOut: () => run(async (a) => { await a.signOut(); acct.step = "out"; acct.personId = null; acct.viaPasskey = false; acct.passkeys = null; }),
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
async function syncNow() {
  if (syncing || !navigator.onLine) return;
  syncing = true;
  const started = dataVersion;
  try {
    const r = await runSync({ db, state: syncState, remote: makeRemote({ url: SYNC.url, key: SYNC.key, getToken }) });
    if (started !== dataVersion) { scheduleSync(1000); return; }   // something was saved meanwhile: try again
    syncState = r.state;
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

armBack();
render();
scheduleSync(1500);

// Lets the app open with no signal once it has been loaded once (needs https, so not on a plain LAN address).
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});