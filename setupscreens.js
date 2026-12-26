// Gym Log: the Set up screens (Training > Set up, Settings > Set up exercises): the list of machines for a session with its defaults, and one machine's
// personal settings (weights, reps, sets, notes, Normal / Rare / Never, single limb, superset pairs). Moved out of app.js (step 121).
// Their own state (the drafts, the machine open, the one-time message) lives here. What they need from the rest of the app comes in once with
// initSetup({ app, session, choose, go, goBack, render, curGym, curPerson, exList, peopleView, savePerson, savePairs, pairPrefs, neverNow, sessionPool, sessionLabel,
// typeInfo, hasDayType, modeKey, timeBar, wholeOrNull, myConfig, myEffective, myDefaults, myWarmupReps, myOwnWarmupReps, mySavedExtra }); session is a function.
import { sessionTypes } from "./exercises.js";
import { toNumber } from "./settings.js";
import { weightOptions } from "./log.js";
import { hasExtras, extraOptions, totalWeight } from "./extras.js";
import { isCardio, makeMinutes, splitMinutes, describeTime } from "./cardio.js";
import { hasPins } from "./stacks.js";
import { LIST_KINDS, listKindOf } from "./gym.js";
import { supportsWarmup, setNever, useOf, setUse, isSingle, setSingle, setDefaults, setPersonal } from "./store.js";
import { muscleOf, muscleLabel, addPair, removePair, pairedWith, isSuitable, setSuitable, hasPair, pairCandidates, ANY_DAY_SUPERSET } from "./superset.js";
import { $, esc, numField, cols, box, muted, subHead, wire, addChoices, formHtml, bindForm, blocks, ask } from "./ui.js";

const H = {};
export const initSetup = (h) => Object.assign(H, h);

let weightDraft = null;    // warm-up and working weights, reps, sets and notes for an exercise on its Set up screen, saved with Save
let cardioDraft = null;    // target time and notes for a cardio machine on its Set up screen, saved with Save
let neverDraft = null;     // Normal / Rare / Never choice for the exercise on its Set up screen, saved with Save
let ssDraft = null;        // superset choices for the exercise on the Set up screen, saved with Save
let editId = null;         // the exercise being set up
let flash = "";            // a short message shown once, e.g. "Defaults saved"

// The "At this gym" choice on an exercise's Set up screen: Normal, Rare or Never. Saved with Save.
function neverBoxHtml() { return box("At this gym", '<div class="choices" id="neverSw"></div>' + muted("Rare goes under Show less common. Never hides it from all your lists here. The gym keeps it.")); }
function bindNever(e) {
  if (!neverDraft || neverDraft.id !== e.id) neverDraft = { id: e.id, state: useOf(H.peopleView(), H.curPerson(), H.curGym(), e) };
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
  if (!limbDraft || limbDraft.id !== e.id) limbDraft = { id: e.id, on: isSingle(H.peopleView(), H.curPerson(), H.curGym(), e.id) };
  const draw = () => {
    $("limbOpt").innerHTML = "";
    addChoices("limbOpt", [["Off", !limbDraft.on, () => { limbDraft.on = false; draw(); }], ["On", limbDraft.on, () => { limbDraft.on = true; draw(); }]]);
  };
  draw();
}
const saveLimb = (e) => { if (limbDraft?.id === e.id) H.savePerson(setSingle(H.peopleView(), H.curPerson(), H.curGym(), e.id, limbDraft.on)); };
const saveNever = (e) => { if (neverDraft?.id === e.id) H.savePerson(setUse(H.peopleView(), H.curPerson(), H.curGym(), e, neverDraft.state)); };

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

export function renderSetup() {
  ssDraft = null;
  neverDraft = null; limbDraft = null;
  cardioDraft = null;
  weightDraft = null;
  const list = H.sessionPool();   // this session's exercises, plus pull-ups on a legs or arms day
  const never = H.neverNow();
  const normal = list.filter((e) => !never[e.id]);
  const hiddenHere = list.filter((e) => never[e.id]);
  // Never use a whole group here: Machines, Dumbbells, Barbells, Body weight (legs and arms exercises), Abs, Cardio.
  // Each chip marks every exercise of the group that this gym has now.
  const all = H.exList();
  const isAbs = (e) => e.group === "abs" && !isCardio(e);
  const SHORT = { machines: "Machines", dumbbells: "Dumbbells", barbell: "Barbells", bodyweight: "Bodyweight" };   // two even lines of chips, so there is room for plurals
  const groups = [
    ...LIST_KINDS.map((k) => ({ label: SHORT[k.id] || k.label, ids: all.filter((e) => !isAbs(e) && !isCardio(e) && listKindOf(e) === k.id).map((e) => e.id) })),
    { label: "Abs", ids: all.filter(isAbs).map((e) => e.id) },
    { label: "Cardio", ids: all.filter(isCardio).map((e) => e.id) },
  ].filter((g) => g.ids.length > 0);
  const key = H.modeKey();
  const g = H.myDefaults();
  const rowFor = (e) => [
    esc(e.name) + "<small>" + (never[e.id] ? "Never used here" : (useOf(H.peopleView(), H.curPerson(), H.curGym(), e) === "rare" ? "Rare · " : "") + esc(summary(e, H.myConfig(e.id), key))) + "</small>",
    () => { editId = e.id; H.go("edit"); },
  ];
  const L = blocks();
  H.app.innerHTML =
    subHead("Set up " + esc(H.sessionLabel(H.session()))) + H.timeBar() +
    L.chips("setTypes", sessionTypes.map((st) => [st.label, st.id === H.session().type, () => H.choose({ type: st.id })])) +
    (H.typeInfo(H.session().type).weights ? L.chips("setModes", [["volume", "Volume"], ["heavy", "Heavy"]].map(([mode, label]) => [label, H.session().mode === mode, () => H.choose({ mode })]), "choices", "mt8") : "") +
    (H.session().type === "cardio" ? "" : box("Defaults for every machine · " + key + " day",
      cols(numField("g_reps", "Reps", g["reps" + key]), numField("g_sets", "Sets", g["sets" + key])) +
      '<button class="secondary mt12" id="saveDefaults">Save defaults</button>' +
      (flash ? muted(flash) : "") +
      (H.hasDayType() ? "" : muted(esc(H.typeInfo(H.session().type).label) + " uses the Volume day defaults.")))) +
    muted(H.session().type === "cardio" ? "Tap a machine to set its target time." : "Tap a machine to give it its own weights, reps or sets.") +
    (groups.length > 0
      ? box("Never use at this gym",
          L.chips("neverKinds", groups.map((g) => {
            const on = g.ids.every((id) => never[id]);
            return [g.label, on, () => { H.savePerson(setNever(H.peopleView(), H.curPerson(), H.curGym(), g.ids, !on)); H.render(); }];
          }), "choices fit", "display:grid;grid-template-columns:repeat(" + (groups.length <= 3 ? groups.length : Math.ceil(groups.length / 2)) + ",1fr);overflow:visible") +
          muted("Hides a whole group from all your lists here. Single exercises can be set on their own screens."))
      : "") +
    L.items("list", normal.map(rowFor)) +
    (list.length === 0 ? muted("No exercises here yet. Add equipment in Settings > Gyms.") : "") +
    (hiddenHere.length > 0 ? "<h2>Never used here (" + hiddenHere.length + ")</h2>" + L.items("neverList", hiddenHere.map(rowFor)) : "");
  flash = "";
  L.bind();
  wire({
    back: H.goBack,
    saveDefaults: () => {
      H.savePerson(setDefaults(H.peopleView(), H.curPerson(), { [key === "Heavy" ? "heavy" : "volume"]: { reps: H.wholeOrNull($("g_reps").value), sets: H.wholeOrNull($("g_sets").value) } }));
      flash = "Defaults saved";
      H.render();
    },
  });
}

// ---------- Set up session: one machine (personal settings) ----------
// Name and stack are set on the Gym screen (Edit). This screen is just for you: warm-up and working
// weights and reps, and notes (the same notes for Heavy and Volume days).
// A cardio machine's Set up screen: the target time the log card starts with, and notes.
function renderEditCardio(e) {
  if (!cardioDraft || cardioDraft.id !== e.id) {
    const cfg = H.myConfig(e.id);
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
  H.app.innerHTML =
    subHead(esc(e.name), "Back without saving") + H.timeBar() +
    formHtml(fields, d, "f_") + neverBoxHtml() + '<button class="primary" id="save">Save</button>';
  bindForm(fields, d, H.render, "f_");
  bindNever(e);
  wire({
    back: H.goBack,
    save: () => {
      H.savePerson(setPersonal(H.peopleView(), H.curPerson(), H.curGym(), e.id, { notes: d.notes, volume: { working: { weight: makeMinutes(toNumber(d.tmin), toNumber(d.tsec)) } } }));
      saveNever(e);
      H.go("setup");
    },
  });
}

export function renderEdit() {
  const e = H.exList().find((x) => x.id === editId);
  if (isCardio(e)) return renderEditCardio(e);
  const cfg = H.myConfig(e.id);
  const eff = H.myEffective(e.id);   // what this machine uses right now
  const key = H.modeKey();
  const withExtras = hasExtras(e);
  const withWarmup = supportsWarmup(e);
  const hasStack = hasPins(e);
  const extraFor = (kind) => {
    const x = H.mySavedExtra(e.id, kind, key);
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
    weightDraft = { id: draftKey, ...own("start"), ...own("work"), warmReps: H.myOwnWarmupReps(e.id, key), reps: cfg["reps" + key], sets: cfg["sets" + key], notes: cfg.notes };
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
    { type: "group", title: H.sessionLabel(H.session()) + " for you", fields: [
      ...(withWarmup
        ? [...weightFields("start", "Warm-up"), { key: "warmReps", label: "Warm-up reps", type: "number", placeholder: "default " + H.myWarmupReps(e.id, key) }]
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

  H.app.innerHTML =
    subHead(esc(e.name), "Back without saving") + H.timeBar() + formHtml(fields, d, "f_") +
    box("Supersets", '<div id="ssBody"></div>') +
    neverBoxHtml() + limbBoxHtml() +
    '<button class="primary" id="save">Save</button>';
  bindForm(fields, d, H.render, "f_");
  bindNever(e);
  bindLimb(e);

  // Superset choices are kept in a draft and saved with Save (Back without saving drops them).
  if (!ssDraft || ssDraft.id !== e.id) ssDraft = { id: e.id, prefs: H.pairPrefs() };
  const drawSuperset = () => {
    const prefs = ssDraft.prefs;
    const on = isSuitable(prefs, e.id);
    const c = pairCandidates({ ex: e, all: H.exList().filter((x) => !isCardio(x)), prefs, anyDay: ANY_DAY_SUPERSET });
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
      L.chips("ssSwitch", [["Not for supersets", !on, async () => {
        const n = pairedWith(prefs, e.id).length;
        if (n > 0 && !await ask("Turning this off removes its " + n + (n === 1 ? " pair" : " pairs") + ".", "Turn off", { danger: true })) return;
        ssDraft.prefs = setSuitable(prefs, e.id, false);
        drawSuperset();
      }], ["Suitable for supersets", on, () => { ssDraft.prefs = setSuitable(prefs, e.id, true); drawSuperset(); }]]) +
      (on
        ? (c.opposite.length + c.rest.length + c.other.length === 0
            ? muted("No other exercises are marked suitable yet. Mark them on their own Set up screens, then come back to pair them.")
            : group("ssOpposite", "Opposite muscles", c.opposite) + group("ssRest", "Rest of " + esc((ANY_DAY_SUPERSET.includes(e.id) && H.hasDayType() ? H.typeInfo(H.session().type) : H.typeInfo(e.group))?.label ?? "this session"), c.rest) + group("ssOther", "Other sessions", c.other))
        : "");
    L.bind();
  };
  drawSuperset();

  wire({
    back: H.goBack,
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
      if (withWarmup) patch[mode].warmup.reps = H.wholeOrNull(d.warmReps);
      patch[mode].working.reps = H.wholeOrNull(d.reps);
      patch[mode].working.sets = H.wholeOrNull(d.sets);
      H.savePerson(setPersonal(H.peopleView(), H.curPerson(), H.curGym(), e.id, patch));
      H.savePairs(ssDraft.prefs);
      saveNever(e);
      saveLimb(e);
      H.go("setup");
    },
  });
}
