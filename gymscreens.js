// Gym Log: the Gyms screens (Settings > Gyms): the list of gyms, one gym's equipment and units, adding and editing equipment and weight sets,
// the stack boxes of a stack machine, and adding a gym. Moved out of app.js (step 118).
// Their own state (the gym open, the chip open, the drafts) lives here. What they need from the rest of the app comes in once with
// initGyms({ app, db, sets, go, goBack, render, saveDb, gymById, gymName, gyms, curGym, curPerson, curDefaultGym, gymsView, chooseGym }); db and sets are functions because the data is replaced on every save.
import { toNumber } from "./settings.js";
import { sessionTypes } from "./exercises.js";
import { idsWithHistory } from "./log.js";
import { buildPins, addPin, removePin, hasPins } from "./stacks.js";
import { stepChoices, defaultStep, TYPES, typeInfoOf, WEIGHT_SET_TYPES, setIdFor, UNITS, GYM_DISTANCE_UNITS, DISTANCE_UNITS, unitsFor, visibleEntries, hiddenEntries, hideItem, restoreItem, setDefaultUnit, addItem, updateItem, editItem, checkName, LIST_KINDS, listKindOf, listDefaultOf, setListDefault, entriesOfKind, kindCountsOfEntries, hideWeightSet, restoreWeightSet, isSetHidden, weightSetUsers, setWeightSetUnit, updateWeightSet, dumbbellWeights } from "./gym.js";
import { addGym } from "./store.js";
import { copySettings } from "./copyset.js";
import { MUSCLES, muscleOf, muscleLabel } from "./superset.js";
import { setDefault, useGym, renameGym as renameGymDb, putGym, putPerson, personOf, gymsOf, roleOf, hiddenGymsOf, hideGym, peopleAt, setMemberRole, gymDeleteBlocks, deleteGym } from "./db.js";
import { $, esc, optionsHtml, selectHtml, field, numField, cols, box, muted, ghostBtn, subHead, wire, formHtml, bindForm, blocks, ask, tell } from "./ui.js";

const H = {};
const typeInfo = (id) => sessionTypes.find((t) => t.id === id);
export const initGyms = (h) => Object.assign(H, h);

let stackPins = [];        // the list of stack weights being built for the machine on the Edit item screen
let gymId = null;          // the gym shown on the Gym screen
const newDraft = () => ({ name: "", from: "", ids: new Set(), weights: true, notes: true, use: true, detail: false });
let draft = newDraft();   // a gym being added: its name, the equipment to copy and which of my own settings to take along
let itemDraft = { name: "", type: "stack", group: "legs", unit: "lb" };   // an item being added to a gym
let editSetId = null;      // the dumbbell or barbell set being edited
let gsTab = "equipment";   // the chip open on the Gym settings screen: units, free or equipment
let editItemId = null;     // the item shown on the Edit item screen
let itemEditDraft = null;  // its name, session, type, unit and weight-set link while being edited
let setPins = [];          // the weights of that set while editing
const SET_TYPES = WEIGHT_SET_TYPES;   // equipment types whose weights come from the gym's weight sets

const memberKind = {};   // the kind of equipment a member is looking at, per gym (a member cannot change the gym's own default)
let flash = "";   // a short message shown once, e.g. "Name saved"; the Set up screens keep their own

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
// Each gym has its own equipment list. This screen shows the H.gyms, renames them, sets the default gym and
// adds a new one (blank, or with chosen equipment copied from another gym).
const typeLabel = (t) => TYPES.find((x) => x.id === t)?.label ?? "Equipment";
const gymItems = (id) => visibleEntries(H.gymById(id) || {});   // the items in use (hidden ones are left out)
export const saveGym = (id, gym) => H.saveDb(putGym(H.db(), id, gym));
const flashHtml = () => (flash ? '<div class="note">' + esc(flash) + "</div>" : "");

export function renderGyms() {
  const L = blocks();
  const hiddenN = hiddenGymsOf(H.db(), H.curPerson()).length;
  H.app.innerHTML =
    subHead("Gyms") + flashHtml() +
    muted("Each gym has its own equipment. Tap a gym to rename it, make it your default or see its equipment.") +
    L.items("list", H.gyms().map((g) => [
      esc(g.name) + "<small>" +
        [g.id === H.curDefaultGym() && "Default", g.id === H.curGym() && "In use now", gymItems(g.id).length + " items"].filter(Boolean).join(" &middot; ") +
        "</small>",
      () => { gymId = g.id; gsTab = "equipment"; H.go("gymEdit"); },
    ])) +
    (hiddenN > 0 ? L.items("hiddenList", [["Hidden gyms (" + hiddenN + ")<small>Hidden from you only. Tap to show one again.</small>", () => H.go("gymHidden")]]) : "") +
    '<button class="secondary" id="addGymBtn">Add a gym</button>';
  flash = "";
  L.bind();
  wire({
    back: H.goBack,
    addGymBtn: () => { draft = newDraft(); H.go("gymAdd"); },
  });
}

// The gyms this person has hidden from their own view, each with a way to show it again. Everyone else still sees them.
export function renderGymHidden() {
  const L = blocks();
  const list = hiddenGymsOf(H.db(), H.curPerson());
  H.app.innerHTML =
    subHead("Hidden gyms") + flashHtml() +
    muted("These gyms are hidden from you only. Your past sessions at them still count in your reports and bests.") +
    (list.length > 0 ? L.items("hiddenGyms", list.map((g) => [esc(g.name) + "<small>Tap to show it again</small>", () => {
      H.saveDb(hideGym(H.db(), H.curPerson(), g.id, false));
      flash = "Showing " + g.name + " again";
      H.render();
    }])) : muted("No hidden gyms."));
  flash = "";
  L.bind();
  wire({ back: H.goBack });
}

export function renderGymEdit() {
  const g = H.gymById(gymId);
  if (!g) return H.go("gyms");
  const role = roleOf(H.db(), H.curPerson(), gymId);
  const canEdit = role === "owner" || role === "editor";   // only the owner or an editor changes a gym's equipment; everyone chooses what they see
  if (!canEdit && gsTab === "units") gsTab = "equipment";
  if (role !== "owner" && gsTab === "people") gsTab = "equipment";
  const items = gymItems(gymId);
  const hidden = canEdit ? hiddenEntries(g) : [];
  const L = blocks();
  let cardN = 0;   // each list of cards needs its own id
  // The rows of a list of equipment: Edit and Hide on items in use, Restore on hidden ones.
  const itemCards = (list, kind) => L.cards("eq" + cardN++, list.map(([id, i]) => {
    const saved = i.weightSet && g.weightSets?.[i.weightSet]
      ? " &middot; uses " + esc(g.weightSets[i.weightSet].name)
      : Array.isArray(i.pins) && i.pins.length > 0 ? " &middot; " + (i.type === "stack" ? "stack" : "weight list") + " saved" : "";
    return {
      title: i.name, sub: i.unit + saved,
      actions: !canEdit ? [] : [
        ...(kind === "hide" ? [["Edit", () => {
          editItemId = id;
          itemEditDraft = { name: i.name, group: i.group, muscle: i.muscle || "", type: i.type, unit: i.unit, useSet: false, watts: i.watts !== false };
          stackPins = Array.isArray(i.pins) ? [...i.pins] : [];
          H.go("gymItemEdit");
        }]] : []),
        [kind === "hide" ? "Hide" : "Restore", () => {
          saveGym(gymId, kind === "hide" ? hideItem(g, id) : restoreItem(g, id));
          flash = kind === "hide" ? "Hid " + i.name + ". You can bring it back under Hidden." : "Brought back " + i.name;
          H.render();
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
      actions: !canEdit ? [] : [
        ...(kind === "hide" ? [["Edit", () => { editSetId = sid; setPins = [...g.weightSets[sid].pins]; H.go("gymSet"); }]] : []),
        [kind === "hide" ? "Hide" : "Restore", async () => {
          const n = weightSetUsers(g, sid).length;
          if (kind === "hide" && !await ask("Hide the " + setLabel(sid) + "? The " + n + " exercises that use them are hidden too. Nothing is deleted, and Restore brings them all back.", "Hide")) return;
          const now = H.gymById(gymId);   // read again: a sync may have changed it while the question was open
          saveGym(gymId, kind === "restore" ? restoreWeightSet(now, sid) : hideWeightSet(now, sid));
          flash = kind === "restore" ? "Brought back the " + setLabel(sid) + " and its exercises" : "Hid the " + setLabel(sid) + ". You can bring it back under Hidden.";
          H.render();
        }],
      ],
    };
  }));
  const shownSets = setIds.filter((k) => !isSetHidden(g, k));
  const hiddenSets = setIds.filter((k) => isSetHidden(g, k));
  const listLabel = (t) => t.listLabel ?? t.label;
  // The chips under Gym settings pick one part of the screen so it stays short: Units, Free weights or Equipment.
  // On Equipment, the kind chips (the same ones as the exercise list) filter the list AND are the gym's default kind.
  const kind = canEdit ? listDefaultOf(g) : memberKind[gymId] ?? listDefaultOf(g);   // a member looks at any kind without changing the gym's default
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
      L.chips("unit_" + t.id, (t.distance ? GYM_DISTANCE_UNITS : UNITS).map((u) => [u, g.units?.[t.id] === u, () => { saveGym(gymId, setDefaultUnit(g, t.id, u)); H.render(); }]), "choices sm") + "</div>").join(""));
  // The owner decides who sees this gym and who may change its equipment. People are made in Supabase first; here they are given a place.
  const peoplePart = () => {
    const people = peopleAt(H.db(), gymId, H.curPerson());
    return muted("Member: sees this gym and keeps their own settings. Editor: can also change its equipment. Not here: does not see it at all.", "small") +
      (people.length === 0 ? muted("No one else yet. Add a person in Supabase first, then they appear here.") : "") +
      people.map((x) => x.role === "owner"
        ? box(esc(x.name), muted("Also an owner of this gym."))
        : box(esc(x.name), L.chips("role_" + x.id, [["Not here", "none"], ["Member", "member"], ["Editor", "editor"]].map(([label, r]) =>
            [label, x.role === r, () => { H.saveDb(setMemberRole(H.db(), gymId, x.id, r)); H.render(); }]), "choices sm"))).join("");
  };
  const freePart = () =>
    (shownSets.length > 0 ? box("Free weights (" + shownSets.length + ")", setCards(shownSets, "hide")) : muted("No free weights at this gym.")) +
    (hiddenSets.length > 0
      ? muted("Hidden free weights are kept with their weights and history. Restore brings one back with its exercises.", "small") +
        box("Hidden free weights", setCards(hiddenSets, "restore"))
      : "");
  const equipmentPart = () =>
    L.chips("gsKinds", LIST_KINDS.map((k) => [k.label + " " + counts[k.id], kind === k.id, () => { if (canEdit) saveGym(gymId, setListDefault(g, k.id)); else memberKind[gymId] = k.id; H.render(); }]), "choices sm fit", "mt12") +
    (groups.length === 0 ? muted("No " + kindInfo.label.toLowerCase() + " equipment yet.") : "") +
    groups.map(([label, list]) => box(esc(label) + " (" + list.length + ")", itemCards(list, "hide"))).join("") +
    (canEdit ? '<button class="secondary" id="addItemBtn">Add equipment</button>' : muted("Only the owner or an editor can add, change or hide equipment. You choose what you see with Normal, Rare or Never on each exercise's Set up.", "small mt12")) +
    (hiddenKind.length > 0
      ? "<h2>Hidden (" + hiddenKind.length + ")</h2>" +
        muted("Hidden items are kept with their weights and history. Restore brings one back.", "small") +
        box("Hidden " + kindInfo.label.toLowerCase(), itemCards(hiddenKind, "restore"))
      : "");
  H.app.innerHTML =
    subHead(esc(g.name)) + flashHtml() +
    (canEdit
      ? field("ge_name", "Gym name", '<input class="field" id="ge_name" type="text" value="' + esc(g.name) + '">') + '<button class="secondary" id="saveName">Save name</button>'
      : muted("You are a member of this gym. Only the owner or an editor can change its equipment or name.")) +
    (H.curDefaultGym() === gymId ? muted("This is your default gym. The app starts here.") : '<button class="secondary" id="makeDefault">Make this my default gym</button>') +
    (H.curGym() === gymId ? muted("You are using this gym now.") : '<button class="primary" id="useNow">Use this gym now</button>') +
    '<button class="secondary" id="hideMe">Hide this gym for me</button>' + muted("Hides it from your own view only. Others still see it and your past sessions still count.", "small") +
    (role === "owner" ? ghostBtn("delGym", "Delete this gym...") : "") +
    "<h2>Gym settings</h2>" +
    L.chips("gsTabs", [["Units", "units", canEdit], ["Free weights", "free", true], ["Equipment", "equipment", true], ["People", "people", role === "owner"]]
      .filter(([, , show]) => show).map(([label, id]) => [label, gsTab === id, () => { gsTab = id; H.render(); }]), "choices fit") +
    (gsTab === "units" ? unitsPart() : gsTab === "free" ? freePart() : gsTab === "people" ? peoplePart() : equipmentPart());
  flash = "";

  L.bind();
  wire({
    back: H.goBack,
    saveName: () => {
      const next = renameGymDb(H.db(), gymId, $("ge_name").value);
      if (next === H.db()) { tell("Enter a name for the gym."); return; }
      H.saveDb(next);
      flash = "Name saved";
      H.render();
    },
    makeDefault: () => { H.saveDb(setDefault(H.db(), gymId)); flash = "Default gym changed"; H.render(); },
    useNow: () => { H.chooseGym(gymId); flash = "Now using " + H.gymName(gymId); H.render(); },
    hideMe: async () => {
      if (H.gyms().length < 2) { tell("You need at least one gym showing."); return; }
      if (!await ask("Hide " + g.name + " from your own view? Others still see it and your past sessions still count.", "Hide")) return;
      const me = H.curPerson();
      let next = hideGym(H.db(), me, gymId, true);
      const first = gymsOf(next, me)[0].id;   // the current and default gym move to a gym that is still showing
      if (next.currentGym === gymId) next = useGym(next, first);
      if (next.defaultGym === gymId) next = setDefault(next, first);
      H.saveDb(next);
      flash = "Hid " + g.name + ". You can show it again under Hidden gyms.";
      gymId = null;
      H.go("gyms");
    },
    // Only an owner, only a gym with no workouts or sets, no other person in it and not the last gym. Its equipment and settings go with it.
    delGym: async () => {
      const me = H.curPerson();
      const why = gymDeleteBlocks(H.db(), me, gymId);
      const reason = { sessions: "workouts were logged there", sets: "sets (or typed-in bests) are saved there", people: "other people have a place in it (take them out under People first)", last: "it is your only gym", outdoors: "it is the place for golf and walks" };
      if (why.length > 0) { tell("This gym cannot be deleted: " + why.map((w) => reason[w] ?? w).join("; ") + "."); return; }
      const mine = Object.keys(personOf(H.db(), me)?.gyms?.[gymId]?.machines ?? {}).length;
      if (!await ask("Delete " + g.name + " for good? Its " + Object.keys(g.equipment ?? {}).length + " items" + (mine > 0 ? " and your settings for " + mine + " machines" : "") + " go with it. This cannot be undone.", "Delete gym", { danger: true })) return;
      if (gymDeleteBlocks(H.db(), me, gymId).length > 0) return H.render();   // a sync brought something in while the question was open
      let next = deleteGym(H.db(), gymId);
      const first = gymsOf(next, me)[0].id;   // the current and default gym move to one that is left
      if (next.currentGym === gymId) next = useGym(next, first);
      if (next.defaultGym === gymId) next = setDefault(next, first);
      H.saveDb(next);
      flash = "Deleted " + g.name;
      gymId = null;
      H.go("gyms");
    },
    addItemBtn: () => { itemDraft = { name: "", type: "stack", group: "legs", unit: g.units?.stack ?? "lb" }; H.go("gymItemAdd"); },
  });
}

// Adds a piece of equipment to the gym. A dumbbell or barbell exercise uses the gym's weight set for it.
export function renderGymItemAdd() {
  const g = H.gymById(gymId);
  if (!g) return H.go("gyms");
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
  H.app.innerHTML = subHead("Add equipment", "Back without adding") + formHtml(fields, d, "ia_") + '<button class="primary" id="addBtn">Add</button>';
  bindForm(fields, d, H.render, "ia_");
  wire({
    back: H.goBack,
    addBtn: async () => {
      const name = d.name.trim();
      const c = checkName(g, name);
      if (c.reason === "blank") { tell("Enter a name for the equipment."); return; }
      if (c.reason === "duplicate") { tell("This gym already has \"" + g.equipment[c.existing].name + "\"."); return; }
      if (c.reason === "hidden") {
        if (await ask("\"" + g.equipment[c.existing].name + "\" is hidden in this gym. Bring it back instead?", "Bring back")) {
          saveGym(gymId, restoreItem(H.gymById(gymId), c.existing));
          flash = "Brought back " + g.equipment[c.existing].name;
          H.go("gymEdit");
        }
        return;
      }
      const setKey = set ? setIdFor(d.type) : null;
      let base = g;
      if (setKey && isSetHidden(g, setKey)) {
        if (!await ask("The " + set.name + " are hidden in this gym. Bring them back and add this exercise?", "Bring back")) return;
        base = restoreWeightSet(H.gymById(gymId), setKey);
      }
      const r = addItem(base, { name, type: d.type, group: d.group, ...(set ? {} : { unit: d.unit }), ...(d.type === "bodyweight" ? { min: 0 } : {}) });
      saveGym(gymId, setListDefault(r.gym, listKindOf({ type: d.type })));   // open the chip the new item is under
      gsTab = "equipment";
      flash = "Added " + name;
      H.go("gymEdit");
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
  H.app.innerHTML = subHead("Edit " + esc(it.name), "Back without saving") + formHtml(fields, d, "ie_") + '<button class="primary" id="saveItem">Save</button>';
  bindForm(fields, d, H.render, "ie_");
  wire({
    back: H.goBack,
    saveItem: () => {
      const r = editItem(g, editItemId, { name: d.name, unit: d.unit, watts: d.watts });
      if (r.reason === "blank") { tell("Enter a name for the equipment."); return; }
      if (r.reason === "duplicate" || r.reason === "hidden") { tell("This gym already has \"" + g.equipment[r.existing].name + "\" (" + (r.reason === "hidden" ? "hidden" : "in use") + ")."); return; }
      saveGym(gymId, r.gym);
      flash = "Saved " + d.name.trim();
      H.goBack();
    },
  });
}

export function renderGymItemEdit() {
  const g = H.gymById(gymId);
  const it = g?.equipment?.[editItemId];
  if (!it) return H.go("gymEdit");
  if (it.type === "cardio") return renderGymItemEditCardio(g, it);
  const d = itemEditDraft;
  const locked = idsWithHistory(H.sets(), gymId).has(editItemId);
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
  H.app.innerHTML =
    subHead("Edit " + esc(it.name), "Back without saving") + formHtml(fields, d, "ie_") +
    (set && !linked && d.type === it.type ? '<button class="secondary" id="useSetBtn">Use the ' + esc(set.name) + " list</button>" : "") +
    stackHtml +
    '<button class="primary" id="saveItem">Save</button>' +
    (stackOk && hasPins(it) ? '<button class="ghost" id="clearStack">Clear the stack</button>' : "");

  const stackForm = stackOk ? bindStackForm(it) : null;
  bindForm(fields, d, H.render, "ie_");
  wire({
    back: H.goBack,
    ...(set && !linked && d.type === it.type ? { useSetBtn: () => { d.useSet = true; H.render(); } } : {}),
    ...(stackOk && hasPins(it) ? { clearStack: async () => {
      if (!await ask("Remove the saved weights for this machine?", "Remove", { danger: true })) return;
      saveGym(gymId, updateItem(H.gymById(gymId), editItemId, { pins: null, stackSpec: null }));
      stackPins = [];
      H.render();
    } } : {}),
    saveItem: async () => {
      const patch = { name: d.name, group: d.group, muscle: d.muscle, type: d.type, useSet: d.useSet, ...(set ? {} : { unit: d.unit }) };
      const changes = [d.type !== it.type && "type", d.useSet && "list", !set && !locked && d.unit !== it.unit && "unit"].filter(Boolean);
      if (changes.length > 0 && !await ask("Changing the " + changes.join(" and ") + " restarts this exercise's weight list.", "Change")) return;
      const toSet = setIdFor(d.type) && (d.type !== it.type || d.useSet) ? setIdFor(d.type) : null;
      let base = H.gymById(gymId);   // read again: a sync may have changed it while the question was open
      if (toSet && isSetHidden(base, toSet)) {
        if (!await ask("The " + base.weightSets[toSet].name + " are hidden in this gym. Bring them back too?", "Bring back")) return;
        base = restoreWeightSet(H.gymById(gymId), toSet);
      }
      const r = editItem(base, editItemId, patch, idsWithHistory(H.sets(), gymId));
      if (r.reason === "blank") { tell("Enter a name for the equipment."); return; }
      if (r.reason === "duplicate" || r.reason === "hidden") { tell("This gym already has \"" + g.equipment[r.existing].name + "\" (" + (r.reason === "hidden" ? "hidden" : "in use") + ")."); return; }
      if (!r.ok) { tell("This exercise has logged sets at this gym, so its type and unit can't change."); return; }
      saveGym(gymId, stackOk && stackPins.length > 0 ? updateItem(r.gym, editItemId, { pins: stackPins, stackSpec: stackToSave(stackForm.readSpec()) }) : r.gym);
      flash = "Saved " + d.name.trim();
      H.goBack();
    },
  });
}

// Edits the weights of the gym's dumbbell set (add or remove weights, or start again from the usual ones) or
// the top weight of its barbell set.
export function renderGymSet() {
  const g = H.gymById(gymId);
  const ws = g?.weightSets?.[editSetId];
  if (!ws) return H.go("gymEdit");
  const bar = ws.type === "barbell";
  const used = weightSetUsers(g, editSetId).length;
  const L = blocks();
  H.app.innerHTML =
    subHead(esc(ws.name), "Back without saving") +
    muted(used + " exercises use this list. Weights are in " + ws.unit + (bar ? "." : ", per dumbbell (the weight in each hand).")) +
    "<label>Unit</label>" + L.chips("wsUnit", UNITS.map((u) => [u, ws.unit === u, async () => {
      if (u === ws.unit) return;
      const r = setWeightSetUnit(g, editSetId, u, idsWithHistory(H.sets(), gymId));
      if (r.reason === "history") { tell("Exercises using the " + ws.name + " list have logged sets at this gym, so its unit can't be changed."); return; }
      if (!r.ok || !await ask("Change to " + u + "? The list of weights starts again at the usual " + u + " weights.", "Change")) return;
      const next = setWeightSetUnit(H.gymById(gymId), editSetId, u, idsWithHistory(H.sets(), gymId));
      if (!next.ok) return H.render();
      saveGym(gymId, next.gym);
      setPins = [...next.gym.weightSets[editSetId].pins];
      H.render();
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
  const done = () => { flash = ws.name + " saved"; H.goBack(); };
  wire({
    back: H.goBack,
    addBtn: () => {
      const w = toNumber($("w_add").value);
      if (!(w > 0)) { tell("Enter a weight."); return; }
      setPins = addPin(setPins, w);
      $("w_add").value = "";
      draw("Added " + w + " " + ws.unit + ".");
    },
    resetBtn: () => { setPins = dumbbellWeights(ws.unit); draw("Back to the usual weights."); },
    saveSet: () => {
      if (bar) {
        const top = toNumber($("w_top").value);
        if (!(top >= 10)) { tell("Enter a top weight of at least 10."); return; }
        saveGym(gymId, updateWeightSet(g, editSetId, { top }));
      } else {
        if (setPins.length === 0) { tell("Add at least one weight."); return; }
        saveGym(gymId, updateWeightSet(g, editSetId, { pins: setPins, stackSpec: null }));
      }
      done();
    },
  });
}

// My own settings that would come along with the chosen equipment, worked out on a trial copy of the new gym.
// Returns { gym, id, result } where result is what copySettings gives (null when no gym is chosen to copy from).
function settingsPlan() {
  const view = H.gymsView();
  const trial = addGym(view, draft.name || "New gym", { from: draft.from, ids: [...draft.ids] });
  const me = personOf(H.db(), H.curPerson()) || { name: H.curPerson(), gyms: {}, defaults: {} };
  const result = copySettings(me, draft.from, trial.id, [...draft.ids], {
    fromGym: view.gyms[draft.from], toGym: trial.store.gyms[trial.id], weights: draft.weights, notes: draft.notes, use: draft.use,
  });
  return { trial, me, result };
}

export function renderGymAdd() {
  const items = draft.from ? gymItems(draft.from) : [];
  const fields = [
    { key: "name", label: "Gym name", type: "text", placeholder: "e.g. Holiday gym" },
    { key: "from", label: "Copy from", type: "select", redraw: true,
      options: () => [["", "Start with no equipment"], ...H.gyms().map((g) => [g.id, H.gymName(g.id)])],
      onChange: (x, v) => { x.ids = new Set(v ? gymItems(v).map(([id]) => id) : []); } },
  ];
  const L = blocks();
  const plan = draft.from && draft.ids.size > 0 ? settingsPlan() : null;
  const nameOf = (id) => esc(H.gymById(draft.from)?.equipment?.[id]?.name || id);
  const tickHtml = (label, on, note) => (on ? "&#10003; " : "&#9744; ") + label + "<small>" + note + "</small>";
  let settingsHtml = "";
  if (draft.from) {
    const r = plan?.result;
    const n = draft.ids.size;
    settingsHtml =
      '<h2>My settings to copy</h2>' + muted("Only your own. Ticked by default.", "small") +
      L.items("copyTicks", [
        [tickHtml("Weights, reps and sets", draft.weights, "Warm-up and working, for each machine ticked below"), () => { draft.weights = !draft.weights; H.render(); }],
        [tickHtml("Notes", draft.notes, "Your notes on each machine"), () => { draft.notes = !draft.notes; H.render(); }],
        [tickHtml("What I see here", draft.use, "Normal, Rare or Never, and single limb"), () => { draft.use = !draft.use; H.render(); }],
      ]) +
      (r && (draft.weights || draft.notes)
        ? box(r.copied + " of " + n + (n === 1 ? " machine" : " machines") + " will get your settings",
            muted(r.adjusted.length > 0 ? r.adjusted.length + (r.adjusted.length === 1 ? " weight moves" : " weights move") + " to fit this gym. " : "") + "Personal bests and history are never copied.") +
          ghostBtn("detailBtn", (draft.detail ? "Hide" : "See") + " what changes") +
          (draft.detail
            ? r.rows.map((x) => muted("<b>" + nameOf(x.id) + "</b>: " + esc(x.text) + (x.adjusted.length ? ", " + x.adjusted.map((a) => a.from + " becomes " + a.to).join(", ") : ""), "small mt12")).join("")
            : "")
        : "") +
      "<h2>Equipment to copy</h2>" + muted("Tap to tick or untick what this gym also has. Stacks and units are copied.", "small mt12") +
      '<div class="topbar">' + ghostBtn("allBtn", "Select all") + ghostBtn("noneBtn", "Select none") + "</div>" +
      L.items("copyList", items.map(([id, i]) => [
        (draft.ids.has(id) ? "&#10003; " : "") + esc(i.name) + "<small>" + esc(typeLabel(i.type)) + ", " + i.unit + "</small>",
        () => { if (draft.ids.has(id)) draft.ids.delete(id); else draft.ids.add(id); H.render(); },
      ]));
  }
  H.app.innerHTML =
    subHead("Add a gym", "Back without adding") + formHtml(fields, draft, "ga_") + settingsHtml +
    '<button class="primary" id="addBtn">Add gym</button>';
  bindForm(fields, draft, H.render, "ga_");
  L.bind();
  wire({
    back: H.goBack,
    allBtn: () => { draft.ids = new Set(items.map(([id]) => id)); H.render(); },
    noneBtn: () => { draft.ids = new Set(); H.render(); },
    detailBtn: () => { draft.detail = !draft.detail; H.render(); },
    addBtn: () => {
      // The old add works out the new gym (its name, id and the copied equipment); it is saved as table rows.
      const r = addGym(H.gymsView(), draft.name, draft.from ? { from: draft.from, ids: [...draft.ids] } : {});
      if (r.id === null) { tell("Enter a name for the gym."); return; }
      let copiedFor = 0;
      let person = null;
      if (draft.from && draft.ids.size > 0 && (draft.weights || draft.notes || draft.use)) {
        const me = personOf(H.db(), H.curPerson());
        if (me) {
          const c = copySettings(me, draft.from, r.id, [...draft.ids], {
            fromGym: H.gymsView().gyms[draft.from], toGym: r.store.gyms[r.id], weights: draft.weights, notes: draft.notes, use: draft.use,
          });
          person = c.person;
          copiedFor = c.copied;
        }
      }
      saveGym(r.id, r.store.gyms[r.id]);   // the gym first: a person's settings are saved only for a gym that exists
      if (person) H.saveDb(putPerson(H.db(), H.curPerson(), person));
      gymId = r.id;
      flash = "Added " + H.gymName(r.id) + (r.copied > 0 ? " with " + r.copied + (r.copied === 1 ? " item" : " items") + " copied" : "") +
        (copiedFor > 0 ? " and your settings for " + copiedFor + (copiedFor === 1 ? " machine" : " machines") : "");
      H.go("gymEdit");
    },
  });
}
