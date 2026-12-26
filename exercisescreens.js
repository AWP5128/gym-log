// Gym Log: the exercise logging screen (Training > an exercise, or two when supersetting): the sets so far, weight and reps, Log set, Undo, Finish,
// and the cardio machine card (clock, start, time, distance, watts). Moved out of app.js (step 128). The panels (the exercises on the page) live here;
// the Pick a superset screen in app.js adds to them through addPanel. What this screen needs from the rest of the app comes in once with
// initExercise({ app, go, goBack, render, db, sets, done, workout, setDone, setWorkout, saveSets, gymSets, curGym, curPerson, peopleView, myConfig, myEffective,
// myWarmupReps, mySavedExtra, dayMode, modeKey, mkey, openPick }); db, sets, done and workout are functions that return the current value.
import { toNumber, manualPb } from "./settings.js";
import { makeSet, isLimbSet, setText, todaysSets, defaultsFor, removeLastSet, weightOptions, isDoneToday, markDone, unmarkDone, weightCaption } from "./log.js";
import { formatTime, machineElapsed, machineStart, isStopped, stopMachine, restartMachine } from "./timer.js";
import { hasExtras, extraOptions, totalWeight, splitForFrom } from "./extras.js";
import { isCardio, makeCardioSet, todaysEntries, circuitEntries, describeEntry, entryBoxes, describeTime, setSpeed, clockText, chooseDuration, chooseStart, endOf } from "./cardio.js";
import { convert } from "./gym.js";
import { supportsWarmup, isSingle } from "./store.js";
import { pbGroups, pbCardGroup, cardBests, newBests, newBestLines, localDayOf } from "./pbs.js";
import { $, esc, optionsHtml, selectHtml, field, numField, cols, ghostBtn, wire, ask, tell } from "./ui.js";

const H = {};
export const initExercise = (h) => Object.assign(H, h);

// Short names for what the app hands in.
const go = (name) => H.go(name);
const goBack = () => H.goBack();
const render = () => H.render();
const curGym = () => H.curGym();
const curPerson = () => H.curPerson();
const peopleView = () => H.peopleView();
const gymSets = () => H.gymSets();
const myConfig = (id) => H.myConfig(id);
const myEffective = (id) => H.myEffective(id);
const myWarmupReps = (id, key) => H.myWarmupReps(id, key);
const mySavedExtra = (id, kind, key) => H.mySavedExtra(id, kind, key);
const dayMode = () => H.dayMode();
const modeKey = () => H.modeKey();
const mkey = (id) => H.mkey(id);

let panels = [];   // exercises on the logging page: one, or two when supersetting
export const exPanels = () => panels;
export const clearPanels = () => { panels = []; };
export const addPanel = (e) => { panels.push(newPanel(e)); };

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

export function newPanel(e) {
  if (isCardio(e)) return newCardioPanel(e);
  const p = { ex: e, weight: 0, reps: 5 };
  resetPanel(p);
  return p;
}

export function openExercise(e) {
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
  const db = H.db();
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
  H.saveSets(removeLastSet(H.sets(), last.p.ex.id, curGym()));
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
    '<span class="tm clock" data-t="m:' + esc(mkey(e.id)) + '">' + formatTime(machineElapsed(H.workout(), mkey(e.id), Date.now())) + "</span></div></div>";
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
  const finished = isDoneToday(H.done(), e.id, curGym());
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

function bindPanel(p, i) {
  if (isCardio(p.ex)) return bindCardioPanel(p, i);
  const e = p.ex;
  const $ = (id) => document.getElementById(id) ?? {};   // a finished exercise has no weight or reps boxes, only Reopen
  // After the logged sets change: save them, work out the next defaults and redraw.
  const setsChanged = (next) => { H.saveSets(next); resetPanel(p); render(); };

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
      setsChanged([...H.sets(), makeSet({ exerciseId: e.id, weight: p.weight, reps: limb ? p.left + p.right : p.reps, ...(limb ? { repsLeft: p.left, repsRight: p.right } : {}), mode: dayMode() || undefined, gymId: curGym(), unit: e.unit })]);
    },
    undo: () => { p.pb = null; setsChanged(removeLastSet(H.sets(), e.id, curGym())); },
    // Sets are saved as you log them. Finish marks only this exercise as done for today and takes it
    // off the list. If it was one of a superset, the other exercise stays on the page.
    finish: () => {
      H.setDone(markDone(H.done(), e.id, curGym()));
      panels.splice(i, 1);
      go(panels.length === 0 ? "start" : "exercise");
    },
    reopen: () => { H.setDone(unmarkDone(H.done(), e.id, curGym())); render(); },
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
  const stopped = isStopped(H.workout(), mkey(p.ex.id));
  const d = chooseDuration(toNumber(p.min), toNumber(p.sec), stopped ? machineElapsed(H.workout(), mkey(p.ex.id), Date.now()) : 0);
  if (!d) return "End: set when you press Stop";
  const start = chooseStart({ text: p.startText, timerStart: machineStart(H.workout(), mkey(p.ex.id)), minutes: d.minutes });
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
  const rounds = circuitEntries(gymSets(), e.id).map((s) => '<div class="muted small mt10">Circuit round ' + s.round + ": " + esc(describeEntry(s, e.unit)) + "</div>").join("");
  const doneByCircuit = !logged && rounds && isDoneToday(H.done(), e.id, curGym());   // finished in a circuit: no empty form until Reopen
  const startVal = p.startText ?? clockText(new Date(machineStart(H.workout(), mkey(e.id)) ?? Date.now()));
  const target = cfg.workVolume !== null && cfg.workVolume !== undefined ? '<div class="muted small">Target ' + esc(describeTime(cfg.workVolume)) + "</div>" : "";
  const inputs = target +
    field("cStart" + i, "Start", '<input class="field" id="cStart' + i + '" type="time" value="' + esc(startVal) + '">') +
    cols(numField("cMin" + i, "Minutes", p.min, "timer"), numField("cSec" + i, "Seconds", p.sec, "timer")) +
    '<div class="muted small" id="cEnd' + i + '">' + esc(cardioEndText(p)) + "</div>" +
    '<div class="muted small mb8">Start and time come from the machine clock. Type over them if you forgot to start or stop.</div>' +
    (showWatts ? cols(numField("cDist" + i, distanceLabel(e.unit), p.distance), numField("cWatts" + i, "Avg watts (optional)", p.watts))
               : numField("cDist" + i, distanceLabel(e.unit), p.distance));
  const newBest = (p.pb || []).map((t) => '<div class="finished mt8">&#9733; ' + esc(t) + "</div>").join("");
  const stopped = isStopped(H.workout(), mkey(e.id));
  const ready = toNumber(p.distance) > 0;
  const finishHtml = isDoneToday(H.done(), e.id, curGym())
    ? '<div class="finished">&#10003; Finished for today</div><button class="outline" id="reopen' + i + '">Reopen exercise</button>'
    : "";
  const buttons = stopped
    ? '<div class="logrow"><button class="link" id="restart' + i + '">Restart</button><button class="' + (ready ? "primary" : "outline") + '" id="finishCardio' + i + '">Finish</button></div>'
    : '<div class="logrow"><span class="progress">Add distance and watts after Stop</span><button class="primary" id="stop' + i + '">Stop</button></div>';
  return panelHead(p, i, "") + '<div class="card">' +
    notes + bests + rounds +
    (logged
      ? '<div class="muted small mt10">Logged today: ' + esc(describeEntry(today[today.length - 1], e.unit)) +
        ' <button class="link" id="undo' + i + '">Undo</button></div>' + newBest
      : doneByCircuit ? "" : inputs + buttons) +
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
      if (chooseDuration(toNumber(p.min), toNumber(p.sec), machineElapsed(H.workout(), mkey(e.id), now)) === null) { tell("The clock has not started: type the minutes."); return; }
      H.setWorkout(stopMachine(H.workout(), mkey(e.id), now));
      render();
    },
    restart: () => {
      H.setWorkout(restartMachine(H.workout(), mkey(e.id)));
      render();
    },
    finishCardio: async () => {
      if (todaysEntries(gymSets(), e.id).length > 0) return;
      const now = new Date();
      const duration = chooseDuration(toNumber(p.min), toNumber(p.sec), machineElapsed(H.workout(), mkey(e.id), now.getTime()));
      if (duration === null) { tell("Enter the time."); return; }
      const start = chooseStart({ text: p.startText, timerStart: machineStart(H.workout(), mkey(e.id)), minutes: duration.minutes, now });
      if (start === null) { tell("Enter the start time, like 07:30."); return; }
      const distance = toNumber(p.distance);
      const hasDistance = distance !== null && distance > 0;
      if (!hasDistance && !await ask("No distance entered, so no speed or new best. Finish without it?", "Finish")) return;
      if (todaysEntries(gymSets(), e.id).length > 0) return;
      const entry = makeCardioSet({ exerciseId: e.id, minutes: duration.minutes, distance: hasDistance ? distance : null, unit: e.unit, watts: e.watts === false ? undefined : toNumber(p.watts), gymId: curGym(), start, now });
      p.pb = newBestLines(newBests(pbCardGroup(cardGroups(), e.id, curGym()), { speed: setSpeed(entry), watts: entry.watts }, localDayOf(new Date()))).map((t) => t + " here");   // judged before the entry is saved
      H.saveSets([...H.sets(), entry]);
      H.setDone(markDone(H.done(), e.id, curGym()));   // Finish also finishes the exercise; the card stays up to show the new best
      render();
    },
    undo: () => {
      const entry = todaysEntries(gymSets(), e.id).pop();
      Object.assign(p, entry ? entryBoxes(entry, e.unit) : {}, { pb: null });   // the old start and duration come back as overrides
      H.saveSets(removeLastSet(H.sets(), e.id, curGym()));
      H.setDone(unmarkDone(H.done(), e.id, curGym()));   // back to the stopped card: fix the details and Finish again
      render();
    },
    reopen: () => { H.setDone(unmarkDone(H.done(), e.id, curGym())); render(); },
    remove: () => { panels.splice(i, 1); go("exercise"); },
  }, i);
}

export function renderExercise() {
  // One machine: its header has the Back button. A superset: Back to list on top, each machine's header has Remove.
  H.app.innerHTML = (panels.length === 1 ? "" : '<div class="topbar">' + ghostBtn("back", "&larr; Back to list") + "</div>" + todayAllHtml()) + panels.map(panelHtml).join("");
  if ($("setsAll")) $("setsAll").scrollTop = $("setsAll").scrollHeight;   // the newest sets in view
  wire({ back: goBack, undoAll, superset: () => { H.openPick(); } });
  panels.forEach(bindPanel);
}
