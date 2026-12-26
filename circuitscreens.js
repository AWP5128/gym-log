// Gym Log: the circuit screens (step 130). A circuit is a personal list of exercises done in turn, round after round (see circuits.js for the saved data).
// Screens: the circuits block on Training (circuitsBlock), the logging grid (renderCircuit), Edit circuits (renderCircuitEdit) and Set up one circuit
// (renderCircuitSetup, with a panel for one exercise and a picker for adding several). What they need from the rest of the app comes in once with
// initCircuits({ app, go, render, db, sets, done, setDone, saveDb, curGym, curPerson, exList, pickable, session, exitMode, workoutStart });
// db, sets, done, session and exList are functions that return the current value.
import {
  circuitView, circuitsOf, saveCircuit, removeCircuit, runId, runOf, runSets, progress, planned, saveRun, sessionsOf, newId, weightSteps, stepWeight,
  takesWeight, cellCount, cellsDone, MAX_ROUNDS,
} from "./circuits.js";
import { putSets, dropRows, rowsOf } from "./db.js";
import { makeSet, markDone, unmarkDone, defaultsFor, setGym } from "./log.js";
import { listKindOf, LIST_KINDS } from "./gym.js";
import { isCardio, makeCardioSet, chooseDuration, entryBoxes, describeTime, toMetres, fromMetres } from "./cardio.js";
import { ANY_DAY_SUPERSET } from "./superset.js";
import { ukToday } from "./reports.js";
import { formatTime } from "./timer.js";
import { esc, subHead, muted, blocks } from "./ui.js";

const H = {};
export const initCircuits = (h) => Object.assign(H, h);

const today = () => ukToday();
const exOf = (id) => H.exList().find((e) => e.id === id);
const nameOf = (id) => exOf(id)?.name ?? "Removed exercise";
const unitOf = (id) => exOf(id)?.unit ?? "kg";
const isMachine = (id) => { const e = exOf(id); return !!e && isCardio(e); };
// "2:00" for a time target, "500 m" or "1.5 km" for a distance target.
const mmss = (s) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
const targetText = (e) => (e.seconds ? mmss(e.seconds) : fromMetres(e.metres, unitOf(e.exerciseId)) + " " + unitOf(e.exerciseId));
const startTarget = (unit) => (unit === "m" ? 500 : toMetres(1, unit));
const targetStep = (unit) => (unit === "m" ? 100 : toMetres(0.25, unit));
const SESSION_LABEL = { legs: "Legs", arms: "Arms", abs: "Abs", cardio: "Cardio" };
// The sessions an exercise normally belongs to: its own group, and pull-ups also on legs and arms days.
const groupsOf = (id) => { const e = exOf(id); return e ? [e.group, ...(ANY_DAY_SUPERSET.includes(id) ? ["legs", "arms"] : [])] : []; };
const mine = () => circuitsOf(H.db(), H.curPerson(), H.curGym());
export const sessionsFor = (view) => sessionsOf(view, groupsOf, H.session().type);
const labelsOf = (view) => sessionsFor(view).map((s) => SESSION_LABEL[s] ?? s);

// ---------- Acting on screens by data-a (a small click helper) ----------
function bind(map) {
  H.app.querySelectorAll("[data-a]").forEach((el) => { el.onclick = (ev) => { const f = map[el.dataset.a]; if (f) f(el.dataset.v, ev); }; });
}
const btn = (a, html, cls = "", v = "") => '<button class="' + cls + '" data-a="' + a + '"' + (v !== "" ? ' data-v="' + esc(v) + '"' : "") + ">" + html + "</button>";

// ---------- Training: the circuits of this session ----------
// The state of a circuit today: "paused" (in progress), "done" (completed or finished early) or "new".
const runToday = (id) => runOf(H.db(), id, today());
const statusOf = (id) => runToday(id)?.status ?? "new";
const totalSets = (v, run) => (run ? progress(v, run, H.sets()).done.size : 0);

// Returns the html for the circuits of the current session (below the Training chips) and binds it. L is the page's blocks() helper.
export function circuitsBlock(L) {
  const type = H.session().type;
  const list = mine().filter((v) => sessionsFor(v).includes(type));
  const group = (st) => list.filter((v) => statusOf(v.id) === st);
  const also = (v) => { const o = sessionsFor(v).filter((s) => s !== type).map((s) => SESSION_LABEL[s] ?? s); return o.length ? " &middot; also " + o.join(", ") : ""; };
  const sets = (v) => totalSets(v, runToday(v.id)) + " of " + cellCount(v);
  const paused = group("paused"), fresh = group("new"), fin = group("done");
  let html = '<div class="area avail"><div class="scroll">';
  if (paused.length) {
    html += '<div class="sec">In progress</div>' + L.items("cxPaused", paused.map((v) => [esc(v.name) + "<small>Resume &middot; " + sets(v) + " sets</small>", () => openCircuit(v.id)]));
  }
  html += '<div class="sec">Circuits</div>' +
    (fresh.length
      ? L.items("cxFresh", fresh.map((v) => [esc(v.name) + "<small>" + v.exercises.length + " exercises &middot; " + v.rounds + " rounds" + also(v) + "</small>", () => openCircuit(v.id)]))
      : muted(list.length ? "All of today's circuits are started or done." : "No circuits here yet. Make one with + New circuit."));
  if (fin.length) {
    html += '<div class="sec">Completed circuits</div>' + L.items("cxDone", fin.map((v) => ["<span>&#10003; " + esc(v.name) + "</span><small>" + sets(v) + " sets &rsaquo;</small>", () => openCircuit(v.id)]));
  }
  html += '<div class="sec">Set up</div>' + L.items("cxSetup", [
    ["+ New circuit<small>" + esc(SESSION_LABEL[type] ?? type) + " &rsaquo;</small>", () => newCircuit()],
    ["Edit circuits<small>" + list.length + " &rsaquo;</small>", () => H.go("circuitEdit")],
  ]);
  return html + "</div></div>";
}

// ---------- The logging grid ----------
const S = { id: null, cell: null, reps: null, wt: null, base: 0, t0: 0, confirm: false, justDone: false, box: {}, cellT0: 0, held: null };
const emptyBox = () => ({ min: "", sec: "", dist: "", watts: "" });
const cellSeconds = () => (Date.now() - S.cellT0) / 1000;
// The big clock of a machine: counts down to a time target then shows the time over it; counts up for a distance target.
const machineClock = (seconds) => { const s = cellSeconds(); return !seconds ? mmss(s) : s <= seconds ? mmss(Math.ceil(seconds - s)) : "+" + mmss(s - seconds); };

export function openCircuit(id) {
  const run = runToday(id);
  Object.assign(S, { id, cell: null, reps: null, wt: null, base: run?.elapsedS ?? 0, t0: Date.now(), confirm: false, justDone: false });
  S.cell = null;
  H.go("circuit");
}
const elapsedS = () => S.base + (Date.now() - S.t0) / 1000;
// True while the clock of the open circuit should run: not finished and not marked done.
export const circuitLive = () => {
  if (!S.id) return false;
  const v = circuitView(H.db(), S.id);
  if (!v) return false;
  const run = runToday(S.id);
  return run?.status !== "done" && !progress(v, run, H.sets()).finished;
};
export function circuitTick() {
  const el = document.querySelector("[data-cc]");
  if (el) el.textContent = formatTime(elapsedS() * 1000);
  const m = document.querySelector("[data-cm]");
  if (m) m.textContent = machineClock(Number(m.dataset.cm));
}

// Everything one tap changes is one change of the tables: the set list, the run's row, and the "done today" marks. `sets` (the new set list) and `skipped`
// are given only when they change. A run with nothing logged or skipped is not kept.
function commit({ sets, skipped, status } = {}) {
  const v = circuitView(H.db(), S.id);
  if (!v) return;
  const date = today();
  const old = runToday(S.id);
  const list = sets ?? H.sets();
  const skip = skipped ?? old?.skipped ?? [];
  const mineSets = runSets(list, v.id, date);
  let next = sets ? putSets(H.db(), sets) : H.db();
  if (!mineSets.length && !skip.length && status !== "done") {
    next = dropRows(next, "circuit_run", { id: runId(v.id, date) });
    markExercises(v, mineSets, false, old);
    H.saveDb(next);
    return;
  }
  const p = progress(v, { date, skipped: skip }, list);
  const st = status ?? (p.finished ? "done" : "paused");
  next = saveRun(next, v, date, { status: st, elapsedS: elapsedS(), skipped: skip });
  markExercises(v, mineSets, st === "done", old);
  if (st === "done" && old?.status !== "done") S.justDone = true;
  if (old?.status === "done" && st !== "done") { S.base = elapsedS(); S.t0 = Date.now(); }
  H.saveDb(next);
}
// A circuit that is done marks its exercises done today in the normal lists (the ones with a set in the run); one that goes back to paused clears them.
function markExercises(v, mineSets, isDone, old) {
  let d = H.done();
  const gym = H.curGym();
  if (isDone) {
    for (const id of new Set(mineSets.map((s) => s.exerciseId))) d = markDone(d, id, gym);
  } else if (old?.status === "done") {
    for (const e of v.exercises) d = unmarkDone(d, e.exerciseId, gym);
  } else return;
  H.setDone(d);
}

function logCell(v, p, reps, weight) {
  const { index, round } = p.next;
  const e = v.exercises[index];
  const ex = exOf(e.exerciseId);
  const set = makeSet({ exerciseId: e.exerciseId, weight: weight ?? 0, reps, gymId: H.curGym(), unit: ex?.unit, circuitRunId: runId(v.id, today()), round });
  S.reps = null; S.wt = null; S.confirm = false;
  commit({ sets: [...H.sets(), set] });
  H.render();
}
// The cell before the next one that is done or skipped (the last of them in circuit order).
function lastCell(v, p) {
  let last = null;
  for (let round = 1; round <= v.rounds; round++) {
    v.exercises.forEach((e, index) => {
      const k = e.id + ":" + round;
      if (p.done.has(k)) last = { index, round, kind: "done" };
      else if (p.skipped.has(k)) last = { index, round, kind: "skipped" };
    });
  }
  return last;
}
function undoCell(v, p) {
  const c = lastCell(v, p);
  S.reps = null; S.wt = null; S.confirm = false;
  if (!c) return;
  const e = v.exercises[c.index];
  if (c.kind === "skipped") {
    commit({ skipped: [...p.skipped].filter((k) => k !== e.id + ":" + c.round) });
    return;
  }
  const all = H.sets();
  const target = [...runSets(all, v.id, today())].reverse().find((s) => s.exerciseId === e.exerciseId && s.round === c.round);
  commit({ sets: all.filter((s) => s !== target) });
  if (target) restore({ index: c.index }, target, c.round);
}
// One round on a machine: the time typed, else the machine clock; the distance typed, else the target of a distance round.
function logMachine(v, p) {
  const { index, round } = p.next;
  const e = v.exercises[index];
  const ex = exOf(e.exerciseId);
  const n = (t) => { const x = Number(String(t).replace(",", ".")); return String(t).trim() && x > 0 ? x : null; };
  const duration = chooseDuration(n(S.box.min), n(S.box.sec), Math.max(1000, Date.now() - S.cellT0));
  const distance = n(S.box.dist) ?? (e.metres ? fromMetres(e.metres, ex.unit) : null);
  const set = makeCardioSet({ exerciseId: e.exerciseId, minutes: duration.minutes, distance, unit: ex.unit, watts: ex.watts === false ? undefined : n(S.box.watts), gymId: H.curGym(), circuitRunId: runId(v.id, today()), round });
  S.confirm = false;
  commit({ sets: [...H.sets(), set] });
  H.render();
}
// What was in the boxes for an entry that is undone, so it can be corrected and logged again.
function restore(e, set, round) {
  S.cell = e.index + ":" + round;
  if (set.isInterval) {
    const b = entryBoxes(set, unitOf(set.exerciseId));
    S.box = { min: String(b.min), sec: String(b.sec), dist: String(b.distance), watts: String(b.watts) };
    S.cellT0 = Date.now() - set.minutes * 60000;
  } else { S.reps = set.reps; S.wt = Number.isFinite(set.weight) && set.weight > 0 ? set.weight : null; }
}
function leaveCircuit() {
  const run = runToday(S.id);
  if (S.cell) S.held = { id: S.id, cell: S.cell, ms: Date.now() - S.cellT0, box: S.box };
  if (run && run.status !== "done") commit({});   // keeps the time
  H.go("start");
}
export const pauseCircuit = () => { if (S.id && H.screen() === "circuit") { const run = runToday(S.id); if (run && run.status !== "done") commit({}); } };

export function renderCircuit() {
  const db = H.db();
  const v = circuitView(db, S.id);
  if (!v) { H.go("start"); return; }
  const run = runToday(S.id);
  const sets = H.sets();
  const p = progress(v, run, sets);
  const live = run?.status !== "done" && !p.finished;
  const nextKey = p.next ? p.next.index + ":" + p.next.round : null;
  if (S.cell !== nextKey) {
    S.cell = nextKey; S.reps = null; S.wt = null; S.box = emptyBox(); S.cellT0 = Date.now();
    if (S.held && S.held.id === S.id && S.held.cell === nextKey) { S.cellT0 = Date.now() - S.held.ms; S.box = S.held.box; }
    S.held = null;
  }
  const total = cellCount(v);
  const grid = '<table class="cxgrid"><tr><th></th>' + Array.from({ length: v.rounds }, (_, r) => "<th>R" + (r + 1) + "</th>").join("") + "</tr>" +
    v.exercises.map((e, i) => '<tr><td class="nm">' + (i + 1) + " " + esc(nameOf(e.exerciseId)) + "</td>" +
      Array.from({ length: v.rounds }, (_, r) => {
        const k = e.id + ":" + (r + 1);
        const isNext = p.next && p.next.index === i && p.next.round === r + 1;
        const cls = p.done.has(k) ? "d" : p.skipped.has(k) ? "s" : isNext ? "n" : "";
        const mark = p.done.has(k) ? "&#10003;" : p.skipped.has(k) ? "&ndash;" : isNext ? (r + 1) : "";
        return '<td><button class="cxcell ' + cls + '"' + (isNext ? ' data-a="done"' : " disabled") + ">" + mark + "</button></td>";
      }).join("") + "</tr>").join("") + "</table>";
  let head = '<div class="cxhead"><div class="top"><b>' + esc(v.name) + '</b><span class="cxclock"' + (live ? " data-cc" : "") + ">" + formatTime(elapsedS() * 1000) + "</span></div>";
  let body;
  if (!p.next) {
    const mineSets = runSets(sets, v.id, today());
    const reps = mineSets.reduce((t, s) => t + (s.reps || 0), 0);
    const machines = mineSets.filter((s) => s.isInterval);
    const strength = mineSets.length - machines.length;
    head += '<div class="sub">All rounds done</div></div>';
    body = '<div class="cxcard"><div class="cxfin">&#10003; Circuit complete<br><span class="sub">' + (strength ? strength + " sets &middot; " + reps + " reps &middot; " : "") + formatTime(elapsedS() * 1000) + "</span></div>" +
      (machines.length ? '<div class="cxdone">' + machines.map((s) => '<div><span>' + esc(nameOf(s.exerciseId)) + " &middot; round " + s.round + "</span><span>" + mmss(s.minutes * 60 + 0.001) +
        (s.distance > 0 ? " &middot; " + fromMetres(s.distance, unitOf(s.exerciseId)) + " " + esc(unitOf(s.exerciseId)) : "") + "</span></div>").join("") +
        '</div><div class="sub">Saved as separate cardio entries. Intervals do not count as speed or watts bests.</div>' : "") +
      '<div class="cxrow">' + btn("undo", "&#8630; Undo last") + btn("exit", "Back to Training", "go") + "</div></div>";
  } else {
    const { index, round } = p.next;
    const e = v.exercises[index];
    const ex = exOf(e.exerciseId);
    const plan = planned(v, run, sets, index, round);
    const reps = S.reps ?? plan.reps;
    const wt = S.wt ?? plan.weight;
    const last = index === v.exercises.length - 1 && round === v.rounds;
    head += '<div class="sub">Round ' + round + " of " + v.rounds + " &middot; exercise " + (index + 1) + " of " + v.exercises.length + (run?.status === "done" ? " &middot; finished early" : "") + "</div></div>";
    let mid;
    if (isMachine(e.exerciseId)) {
      const box = (k, label, ph) => '<label><input data-box="' + k + '" inputmode="decimal" value="' + esc(S.box[k]) + '" placeholder="' + esc(ph) + '">' + esc(label) + "</label>";
      mid = '<div class="cxbig" data-cm="' + (e.seconds ?? 0) + '">' + machineClock(e.seconds) + '</div><div class="cxboxes">' + box("min", "min", "clock") + box("sec", "sec", "clock") +
        box("dist", ex.unit, e.metres ? fromMetres(e.metres, ex.unit) : "-") + (ex.watts === false ? "" : box("watts", "watts", "-")) + "</div>";
    } else {
      mid = '<div class="cxctl"><div><div class="cxstep">' + btn("repsDown", "&minus;", "step") + "<b>" + reps + "</b>" + btn("repsUp", "+", "step") + '</div><div class="sub">reps</div></div>' +
        (wt !== null ? '<div><div class="cxstep">' + btn("wtDown", "&minus;", "step") + '<b class="w">' + wt + "</b>" + btn("wtUp", "+", "step") + '</div><div class="sub">' + esc(ex?.unit ?? "kg") + "</div></div>" : "") + "</div>";
    }
    const aim = isMachine(e.exerciseId) ? "target " + esc(targetText(e)) : "plan " + plan.reps + (plan.weight !== null ? " &times; " + plan.weight + " " + esc(ex?.unit ?? "kg") : "");
    // The panel is the same height whatever the exercise, so Done and the buttons under it stay in the same place.
    body = '<div class="cxcard"><div class="cxnow"><b>' + esc(nameOf(e.exerciseId)) + "</b> &middot; " + aim + "</div>" +
      '<div class="cxmid">' + mid + "</div>" +
      btn("done", last ? "Done &middot; finish" : "Done &rarr; next", "go" + (last ? " fin" : "")) +
      (S.confirm
        ? '<div class="cxrow four">' + btn("keep", "Keep going", "safe") + btn("finish", "Finish circuit (" + cellsDone(p) + " of " + total + ")", "wide") + "</div></div>"
        : '<div class="cxrow four">' + btn("undo", "&#8630; Undo") + btn("skip", "Skip") + btn("pause", "Pause") + btn("early", "Finish early") + "</div></div>");
  }
  H.app.innerHTML = subHead("Circuit", "Back") + head + '<div class="cxcard">' + grid + "</div>" + body;
  const cur = () => (p.next ? { e: v.exercises[p.next.index], ex: exOf(v.exercises[p.next.index].exerciseId), plan: planned(v, run, sets, p.next.index, p.next.round) } : null);
  const reps = () => S.reps ?? cur().plan.reps;
  const wtNow = () => S.wt ?? cur().plan.weight;
  bind({
    done: () => (isMachine(v.exercises[p.next.index].exerciseId) ? logMachine(v, p) : logCell(v, p, reps(), wtNow())),
    repsDown: () => { S.reps = Math.max(1, reps() - 1); H.render(); },
    repsUp: () => { S.reps = reps() + 1; H.render(); },
    wtDown: () => { S.wt = stepWeight(cur().ex ?? { unit: "kg", step: 2.5, min: 0, max: 200 }, wtNow(), -1); H.render(); },
    wtUp: () => { S.wt = stepWeight(cur().ex ?? { unit: "kg", step: 2.5, min: 0, max: 200 }, wtNow(), 1); H.render(); },
    undo: () => { undoCell(v, p); H.render(); },
    skip: () => { S.confirm = false; commit({ skipped: [...(run?.skipped ?? []), v.exercises[p.next.index].id + ":" + p.next.round] }); H.render(); },
    pause: () => leaveCircuit(),
    early: () => { S.confirm = true; H.render(); },
    keep: () => { S.confirm = false; H.render(); },
    finish: () => { S.confirm = false; if (cellsDone(p) > 0) commit({ status: "done" }); H.exitMode(); H.go("start"); },
    exit: () => { H.exitMode(); H.go("start"); },
  });
  document.querySelectorAll("[data-box]").forEach((inp) => { inp.oninput = () => { S.box[inp.dataset.box] = inp.value; }; });
  const back = document.getElementById("back");
  if (back) back.onclick = () => circuitBackAction();
}
export const circuitBackAction = () => { if (S.justDone) { H.exitMode(); H.go("start"); } else leaveCircuit(); };

// ---------- Set up ----------
// The circuit being set up: { id?, name, rounds, exercises: [{ id?, exerciseId, reps: [..], weight, per }] }. Saved only with Save.
const D = { draft: null, from: "start", sel: null, picker: null, kind: "all", ticks: [], confirmDelete: false, error: "" };

const startWeight = (id) => {
  const ex = exOf(id);
  if (!ex) return 10;
  const last = H.sets().filter((s) => s.exerciseId === id && setGym(s) === H.curGym() && Number.isFinite(s.weight) && s.weight > 0).pop();
  if (last) return last.weight;
  const d = defaultsFor(ex, H.sets().filter((s) => setGym(s) === H.curGym()), {}, "volume");
  return Number.isFinite(d.weight) && d.weight > 0 ? d.weight : (weightSteps(ex)[0] ?? 10);
};
const newDraftEx = (exerciseId, rounds) => {
  if (isMachine(exerciseId)) return { exerciseId, reps: Array(rounds).fill(10), weight: null, seconds: 120, metres: null, per: false };
  const weighted = takesWeight(listKindOf(exOf(exerciseId)));
  return { exerciseId, reps: Array(rounds).fill(10), weight: weighted ? startWeight(exerciseId) : null, per: false };
};

export function newCircuit() {
  Object.assign(D, { draft: { name: "New circuit", rounds: 5, exercises: [] }, from: "start", sel: null, picker: null, kind: "all", ticks: [], confirmDelete: false, error: "" });
  H.go("circuitSetup");
}
export function editCircuit(id) {
  const v = circuitView(H.db(), id);
  if (!v) return;
  const draft = { id: v.id, name: v.name, rounds: v.rounds, exercises: v.exercises.map((e) => ({ id: e.id, exerciseId: e.exerciseId, reps: [...e.reps], weight: e.weight, seconds: e.seconds, metres: e.metres, per: !e.reps.every((r) => r === e.reps[0]) })) };
  Object.assign(D, { draft, from: "circuitEdit", sel: null, picker: null, kind: "all", ticks: [], confirmDelete: false, error: "" });
  H.go("circuitSetup");
}
export const circuitSetupBack = () => D.from;

const sum = (e) => {
  if (isMachine(e.exerciseId)) return esc(targetText(e));
  const same = e.reps.every((x) => x === e.reps[0]);
  return (same ? e.reps[0] + " reps" : e.reps.join("&middot;")) + (e.weight !== null ? " &middot; " + e.weight + " " + esc(unitOf(e.exerciseId)) : "");
};

function sheetHtml() {
  const d = D.draft;
  if (D.picker) {
    const kindOf = (e) => (isCardio(e) ? "cardio" : listKindOf(e));
    const kinds = [...LIST_KINDS, { id: "cardio", label: "Cardio" }].filter((k) => H.pickable().some((e) => kindOf(e) === k.id));
    const list = H.pickable().filter((e) => D.kind === "all" || kindOf(e) === D.kind).slice().sort((a, b) => a.name.localeCompare(b.name));
    const multi = D.picker === "add";
    return '<div class="cxov" data-a="closeSheet"><div class="cxsheet" onclick="event.stopPropagation()"><h2>' + (multi ? "Add exercises" : "Choose exercise") + '<span class="sub">' + (multi ? "tick as many as you like" : list.length) + "</span></h2>" +
      '<div class="cxchips">' + [["all", "All"], ...kinds.map((k) => [k.id, k.label])].map(([k, l]) => btn("kind", l, D.kind === k ? "on" : "", k)).join("") + "</div>" +
      '<div class="cxpick">' + list.map((e) => {
        const n = D.ticks.indexOf(e.id);
        return '<button class="cxli" data-a="pickEx" data-v="' + esc(e.id) + '"><span>' + (multi ? '<span class="tick' + (n >= 0 ? " on" : "") + '">' + (n >= 0 ? n + 1 : "") + "</span>" : "") + esc(e.name) + "</span><small>" + esc(SESSION_LABEL[e.group] ?? e.group) + "</small></button>";
      }).join("") + "</div>" +
      (multi ? btn("addPicked", D.ticks.length ? "Add " + D.ticks.length + " exercise" + (D.ticks.length === 1 ? "" : "s") : "Tick exercises to add", "go" + (D.ticks.length ? "" : " off")) : "") + "</div></div>";
  }
  if (D.sel === null) return "";
  const i = D.sel;
  const e = d.exercises[i];
  const ex = exOf(e.exerciseId);
  const perRow = e.per ? '<div class="cxper">' + e.reps.map((x, r) => '<div><small>R' + (r + 1) + '</small><input type="number" inputmode="numeric" min="1" value="' + x + '" data-r="' + r + '"></div>').join("") + "</div>" : "";
  return '<div class="cxov" data-a="closeSheet"><div class="cxsheet" onclick="event.stopPropagation()"><h2>Exercise ' + (i + 1) + " of " + d.exercises.length + '<span class="sub">' + sum(e) + "</span></h2>" +
    '<button class="cxli boxed" data-a="swap"><span>' + esc(nameOf(e.exerciseId)) + "</span><small>Change &rsaquo;</small></button>" +
    (isMachine(e.exerciseId) ? machineFields(e) : strengthFields(e, ex, perRow)) +
    '<div class="cxrow four">' + (i === 0 ? '<button disabled>&uarr; Up</button>' : btn("up", "&uarr; Up")) + (i === d.exercises.length - 1 ? '<button disabled>&darr; Down</button>' : btn("down", "&darr; Down")) + btn("remove", "Remove", "bad") + btn("closeSheet", "Done", "go") + "</div></div></div>";
}

// A machine's target: a time or a distance, the same every round.
const machineFields = (e) => '<div class="cxfld"><span>Target</span><div class="cxseg">' + btn("byTime", "Time", e.seconds ? "on" : "") + btn("byDist", "Distance", e.seconds ? "" : "on") + "</div></div>" +
  '<div class="cxfld"><span>Every round</span><div class="cxstep">' + btn("tDown", "&minus;", "step sm") + '<b class="w">' + esc(targetText(e)) + "</b>" + btn("tUp", "+", "step sm") + "</div></div>";
const strengthFields = (e, ex, perRow) => '<div class="cxfld"><span>Reps</span><div class="cxstep">' + (e.per ? '<span class="sub">set each round below</span>' : btn("rDown", "&minus;", "step sm") + "<b>" + e.reps[0] + "</b>" + btn("rUp", "+", "step sm")) + "</div></div>" +
    '<div class="cxfld"><span>Every round</span><div class="cxseg">' + btn("same", "Same", e.per ? "" : "on") + btn("per", "Per round", e.per ? "on" : "") + "</div></div>" + perRow +
    '<div class="cxfld"><span>Weight</span><div class="cxstep">' + (e.weight === null ? btn("addW", "Add weight", "pill") : btn("wDown", "&minus;", "step sm") + '<b class="w">' + e.weight + " " + esc(ex?.unit ?? "kg") + "</b>" + btn("wUp", "+", "step sm") + btn("noW", "Remove", "pill")) + "</div></div>";

export function renderCircuitSetup() {
  const d = D.draft;
  if (!d) { H.go("start"); return; }
  const shows = d.exercises.length ? sessionsOf({ exercises: d.exercises }, groupsOf, H.session().type).map((s) => SESSION_LABEL[s] ?? s).join(", ") : "";
  H.app.innerHTML = subHead(d.id ? "Edit circuit" : "New circuit", "Back without saving") +
    '<div class="cxcard"><div class="cxname"><input id="cxName" class="field" value="' + esc(d.name) + '" maxlength="80" aria-label="Circuit name"><div class="cxstep"><span class="sub">Rounds</span>' +
    btn("rounds-", "&minus;", "step sm") + "<b>" + d.rounds + "</b>" + btn("rounds+", "+", "step sm") + "</div></div></div>" +
    '<div class="cxcard cxlist">' + (d.exercises.length
      ? d.exercises.map((e, i) => '<button class="cxit" data-a="open" data-v="' + i + '"><span class="num">' + (i + 1) + '</span><span class="t">' + esc(nameOf(e.exerciseId)) + '</span><span class="s">' + sum(e) + '</span><span class="sub">&rsaquo;</span></button>').join("")
      : '<div class="sub pad">No exercises yet. Tap + Add exercise.</div>') + "</div>" +
    (shows ? '<div class="sub cxshows">Shows under: <b>' + esc(shows) + "</b> (from its exercises)</div>" : "") +
    (D.error ? '<div class="cxconfirm">' + esc(D.error) + "</div>" : "") +
    (D.confirmDelete
      ? '<div class="cxconfirm">Delete this circuit? Sets already logged are kept.<div class="cxrow">' + btn("noDel", "Keep it", "safe") + btn("yesDel", "Delete circuit", "bad") + "</div></div>"
      : '<div class="cxrow">' + btn("add", "+ Add exercise") + (d.id ? btn("del", "Delete circuit", "bad") : "") + "</div>" + btn("save", "Save circuit", "go")) +
    sheetHtml();
  const back = document.getElementById("back");
  if (back) back.onclick = () => { D.sel = null; D.picker = null; D.ticks = []; D.confirmDelete = false; D.error = ""; H.go(D.from); };   // Back without saving (it did nothing before step 137)
  const name = document.getElementById("cxName");
  name.oninput = () => { d.name = name.value; };
  document.querySelectorAll(".cxper input").forEach((inp) => { inp.onchange = () => { d.exercises[D.sel].reps[+inp.dataset.r] = Math.max(1, Math.round(+inp.value) || 1); H.render(); }; });
  const e = D.sel !== null ? d.exercises[D.sel] : null;
  const setRounds = (n) => {
    d.rounds = Math.max(1, Math.min(MAX_ROUNDS, n));
    d.exercises.forEach((x) => { while (x.reps.length < d.rounds) x.reps.push(x.reps[x.reps.length - 1]); x.reps.length = d.rounds; });
    H.render();
  };
  const move = (dir) => { const j = D.sel + dir; [d.exercises[D.sel], d.exercises[j]] = [d.exercises[j], d.exercises[D.sel]]; D.sel = j; H.render(); };
  bind({
    "rounds-": () => setRounds(d.rounds - 1), "rounds+": () => setRounds(d.rounds + 1),
    open: (v) => { D.sel = +v; D.picker = null; H.render(); },
    closeSheet: () => { D.sel = null; D.picker = null; D.ticks = []; H.render(); },
    add: () => { D.picker = "add"; D.kind = "all"; D.ticks = []; H.render(); },
    swap: () => { D.picker = "swap"; D.kind = "all"; H.render(); },
    kind: (v) => { D.kind = v; H.render(); },
    pickEx: (v) => {
      if (D.picker === "add") { const k = D.ticks.indexOf(v); if (k >= 0) D.ticks.splice(k, 1); else D.ticks.push(v); H.render(); return; }
      const next = newDraftEx(v, d.rounds);
      // a machine and a strength exercise take different settings; swapping like for like keeps the reps
      if (isMachine(v) || isMachine(e.exerciseId)) Object.assign(e, { seconds: null, metres: null }, next);
      else { e.exerciseId = v; e.weight = next.weight; }
      D.picker = null; H.render();
    },
    addPicked: () => {
      if (!D.ticks.length) return;
      for (const id of D.ticks) d.exercises.push(newDraftEx(id, d.rounds));
      D.picker = null; D.ticks = []; H.render();
    },
    byTime: () => { if (!e.seconds) Object.assign(e, { seconds: 120, metres: null }); H.render(); },
    byDist: () => { if (e.seconds) Object.assign(e, { seconds: null, metres: startTarget(unitOf(e.exerciseId)) }); H.render(); },
    tDown: () => { if (e.seconds) e.seconds = Math.max(15, e.seconds - 15); else e.metres = Math.max(targetStep(unitOf(e.exerciseId)), Math.round((e.metres - targetStep(unitOf(e.exerciseId))) * 10) / 10); H.render(); },
    tUp: () => { if (e.seconds) e.seconds += 15; else e.metres = Math.round((e.metres + targetStep(unitOf(e.exerciseId))) * 10) / 10; H.render(); },
    rDown: () => { e.reps.fill(Math.max(1, e.reps[0] - 1)); H.render(); },
    rUp: () => { e.reps.fill(e.reps[0] + 1); H.render(); },
    same: () => { e.per = false; e.reps.fill(e.reps[0]); H.render(); },
    per: () => { e.per = true; H.render(); },
    addW: () => { e.weight = startWeight(e.exerciseId); H.render(); },
    noW: () => { e.weight = null; H.render(); },
    wDown: () => { e.weight = stepWeight(exOf(e.exerciseId) ?? { unit: "kg", step: 2.5, min: 0, max: 200 }, e.weight, -1); H.render(); },
    wUp: () => { e.weight = stepWeight(exOf(e.exerciseId) ?? { unit: "kg", step: 2.5, min: 0, max: 200 }, e.weight, 1); H.render(); },
    up: () => move(-1), down: () => move(1),
    remove: () => { d.exercises.splice(D.sel, 1); D.sel = null; H.render(); },
    del: () => { D.confirmDelete = true; H.render(); },
    noDel: () => { D.confirmDelete = false; H.render(); },
    yesDel: () => { H.saveDb(removeCircuit(H.db(), d.id)); H.go(D.from === "circuitEdit" ? "circuitEdit" : "start"); },
    save: () => {
      if (!d.exercises.length) { D.error = "Add at least one exercise first."; H.render(); return; }
      const taken = [...rowsOf(H.db(), "circuit").map((r) => r.id), ...rowsOf(H.db(), "circuit_exercise").map((r) => r.id)];
      const makeId = () => { const id = newId("c", taken); taken.push(id); return id; };
      const out = saveCircuit(H.db(), { id: d.id, personId: H.curPerson(), gymId: H.curGym(), name: d.name, rounds: d.rounds, exercises: d.exercises }, makeId);
      H.saveDb(out.db);
      H.go(D.from);
    },
  });
}

// ---------- Edit circuits ----------
export function renderCircuitEdit() {
  const L = blocks();
  const type = H.session().type;
  const list = mine().filter((v) => sessionsFor(v).includes(type));
  H.app.innerHTML = subHead("Edit circuits", "Back") + '<div class="sec">' + esc(SESSION_LABEL[type] ?? type) + "</div>" +
    (list.length ? L.items("cxEdit", list.map((v) => [esc(v.name) + "<small>" + v.exercises.length + " exercises &middot; " + v.rounds + " rounds &middot; " + esc(labelsOf(v).join(", ")) + " &rsaquo;</small>", () => editCircuit(v.id)])) : muted("No circuits here yet."));
  L.bind();
  const back = document.getElementById("back");
  if (back) back.onclick = () => H.go("start");
}
