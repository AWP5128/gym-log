// Copies a person's own settings for machines from one gym to another (used when a gym is added from another).
// Pure: it takes the person as the store keeps them ({ gyms: { gymId: { machines, never, use, single } } }) and gives a new one.
// Only settings for machines the new gym has are copied. Typed-in bests (pbWeight, pbReps) and sessions are never copied.
// A weight the new gym's stack or weight list does not have moves to the nearest one that it has (the report lists these).

import { toExercise, convert } from "./gym.js";
import { weightOptions } from "./log.js";

const MODES = ["heavy", "volume"];
const tidy = (n) => Math.round(n * 10) / 10;
const isNum = (v) => Number.isFinite(v);

// The weight a machine in the new gym can use, nearest to the one given (the lower one when two are as near).
// weight is the total and extra the part of it from the extra list; a total the machine already offers is kept as it is.
export function fitWeight(weight, extra, exercise, fromUnit) {
  if (!isNum(weight)) return { weight: null, extra: null, changed: false };
  let w = weight;
  let e = isNum(extra) ? extra : null;
  const moved = fromUnit && fromUnit !== exercise.unit;
  if (moved) { w = tidy(convert(weight, fromUnit, exercise.unit)); e = null; }
  const options = weightOptions(exercise);
  const has = (x) => options.some((o) => Math.abs(o - x) < 1e-9);
  if (!moved && (has(w) || (e !== null && has(Math.round((w - e) * 100) / 100)))) return { weight: w, extra: e, changed: false };
  if (options.length === 0) return { weight: w, extra: e, changed: moved };
  const best = options.reduce((b, o) => (Math.abs(o - w) < Math.abs(b - w) || (Math.abs(o - w) === Math.abs(b - w) && o < b) ? o : b), options[0]);
  return { weight: best, extra: null, changed: best !== weight || moved };
}

// Copies the settings for the machines in ids from one gym to another.
//   person  the person ({ gyms: { ... } })          from / to  the gym ids
//   fromGym / toGym  the gyms as gym.js has them (for units and weight lists)
//   options  weights (weights, reps and sets), notes, use (Normal / Rare / Never and single limb): each on unless false;
//            replace: true overwrites settings the machine already has at the new gym (off: they are kept)
// Returns { person, copied, adjusted, kept, rows }: copied counts machines that got settings, adjusted lists the weights that
// moved ([{ id, mode, group, from, to }]), kept counts machines left as they were, rows is [{ id, text, adjusted }] for a preview.
export function copySettings(person, from, to, ids, { fromGym, toGym, weights = true, notes = true, use = true, replace = false } = {}) {
  const src = person?.gyms?.[from] || {};
  const dst = person?.gyms?.[to] || {};
  const machines = { ...(dst.machines || {}) };
  const never = { ...(dst.never || {}) };
  const useMarks = { ...(dst.use || {}) };
  const single = { ...(dst.single || {}) };
  const adjusted = [];
  const rows = [];
  let copied = 0;
  let kept = 0;
  for (const id of ids) {
    const item = toGym?.equipment?.[id];
    if (!item) continue;
    const ex = toExercise(id, item, toGym.weightSets);
    const fromItem = fromGym?.equipment?.[id];
    const fromUnit = fromItem ? toExercise(id, fromItem, fromGym.weightSets).unit : ex.unit;
    const old = src.machines?.[id];
    let touched = false;
    const row = { id, text: [], adjusted: [] };
    if ((weights || notes) && old) {
      if (id in machines && !replace) kept++;
      else {
        const entry = {};
        if (notes && typeof old.notes === "string" && old.notes.trim()) { entry.notes = old.notes; row.text.push("note"); }
        if (weights) {
          for (const mode of MODES) {
            const block = old[mode];
            if (!block) continue;
            const out = {};
            for (const group of ["warmup", "working"]) {
              const g = block[group];
              if (!g) continue;
              const o = { ...g };
              if (isNum(g.weight)) {
                const f = fitWeight(g.weight, g.extra, ex, fromUnit);
                o.weight = f.weight;
                if (f.extra === null) delete o.extra; else o.extra = f.extra;
                if (f.changed) { const a = { id, mode, group, from: g.weight, to: f.weight }; adjusted.push(a); row.adjusted.push(a); }
              }
              out[group] = o;
            }
            if (Object.keys(out).length > 0) {
              entry[mode] = out;
              const w = out.working;
              if (w && isNum(w.weight)) row.text.push((MODES.length > 1 ? mode[0].toUpperCase() + mode.slice(1) + " " : "") + w.weight + " " + ex.unit + (isNum(w.reps) ? " x " + w.reps : "") + (isNum(w.sets) ? " x " + w.sets : ""));
            }
          }
        }
        if (Object.keys(entry).length > 0) { machines[id] = entry; copied++; touched = true; }
      }
    }
    if (use) {
      if (src.never?.[id] === true) never[id] = true;
      if (src.use?.[id]) useMarks[id] = src.use[id];
      if (src.single?.[id] === true) single[id] = true;
    }
    if (touched || row.text.length > 0) rows.push({ id, text: row.text.join(", "), adjusted: row.adjusted });
  }
  const here = { ...dst, machines };
  if (Object.keys(never).length > 0) here.never = never;
  if (Object.keys(useMarks).length > 0) here.use = useMarks;
  if (Object.keys(single).length > 0) here.single = single;
  const next = { ...(person || { name: "", gyms: {} }), gyms: { ...(person?.gyms || {}), [to]: here } };
  return { person: next, copied, adjusted, kept, rows };
}
