import { BUILT_IN_DEFAULTS } from "./defaults.js";
import { DEFAULT_GYM } from "./store.js";
import { typeInfoOf } from "./gym.js";

const last = (list) => list[list.length - 1];
const day = (date) => new Date(date).toDateString();

// A logged set. Weight exercises store weight and reps; timed ones store minutes. A set also records
// the gym it was done at and the unit of its weight, so that bests can be told apart by gym and
// compared between kg and lb. Sets saved before gyms existed have neither: they count as the first
// gym's, in the unit of the exercise.
// A single limb set (one leg or one arm at a time) also has repsLeft and repsRight: reps stays the total and weight is for ONE limb.
export function makeSet({ exerciseId, weight = 0, reps = 0, repsLeft, repsRight, minutes, mode, gymId, unit, circuitRunId, round, now = new Date() }) {
  return {
    exerciseId,
    time: now.toISOString(),
    ...(minutes !== undefined ? { minutes } : { weight, reps, ...(repsLeft !== undefined && repsRight !== undefined ? { repsLeft, repsRight } : {}), ...(unit ? { unit } : {}) }),
    ...(mode ? { mode } : {}),
    ...(gymId ? { gymId } : {}),
    ...(circuitRunId ? { circuitRunId, round } : {}),   // a set done as part of a circuit: which run and which round (1 = the first)
  };
}

export const isLimbSet = (s) => s.repsLeft !== undefined && s.repsLeft !== null;
// "85 lb x 22 (12 L / 10 R)" for a single limb set, "85 lb x 22" for the usual kind.
export const setText = (s, unit) => s.weight + " " + unit + " x " + s.reps + (isLimbSet(s) ? " (" + s.repsLeft + " L / " + s.repsRight + " R)" : "");

export const setsForExercise = (allSets, exerciseId) => allSets.filter((s) => s.exerciseId === exerciseId);

// The gym a set was done at (sets with no gym are the first gym's).
export const setGym = (set) => set.gymId ?? DEFAULT_GYM;

// Only the sets done at one gym.
export const setsForGym = (allSets, gymId) => allSets.filter((s) => setGym(s) === gymId);

// The ids of every exercise that has a logged set at a gym, in one pass (for a whole equipment list).
export const idsWithHistory = (allSets, gymId) =>
  new Set(allSets.filter((s) => setGym(s) === gymId).map((s) => s.exerciseId));

export const todaysSets = (allSets, exerciseId, now = new Date()) =>
  setsForExercise(allSets, exerciseId).filter((s) => day(s.time) === day(now));

// Starting weight and reps for the next set of an exercise.
// cfg is the exercise's saved settings, mode is "heavy" or "volume".
// Order: continue from today's sets (switching from the warm-up to the working
// weight), else the start weight, else the working weight, else the last weight
// ever logged, else the lowest weight on the list.
export function defaultsFor(exercise, allSets, cfg = {}, mode = "heavy", now = new Date()) {
  const cap = mode === "volume" ? "Volume" : "Heavy";
  const start = cfg["start" + cap] ?? null;
  const work = cfg["work" + cap] ?? null;
  const reps = cfg["reps" + cap] ?? BUILT_IN_DEFAULTS["reps" + cap];

  const today = todaysSets(allSets, exercise.id, now);
  if (today.length > 0) {
    const prev = last(today);
    const onlyWarmup = today.length === 1 && start !== null && work !== null && prev.weight === start;
    return onlyWarmup ? { weight: work, reps } : { weight: prev.weight, reps: prev.reps };
  }
  if (start !== null) return { weight: start, reps };
  if (work !== null) return { weight: work, reps };

  const history = setsForExercise(allSets, exercise.id);
  if (history.length > 0) return { weight: last(history).weight, reps };
  return { weight: exercise.min ?? exercise.step ?? 0, reps };
}

// The list of weights offered for an exercise, always including the current one.
// A machine with a saved stack (Machine setup) offers exactly those weights.
export function weightOptions(exercise, current) {
  let options = [];
  if (Array.isArray(exercise.pins) && exercise.pins.length > 0) {
    options = [...exercise.pins];
  } else {
    const max = exercise.max ?? (exercise.unit === "kg" ? 200 : 500);
    for (let w = exercise.min ?? exercise.step; w <= max; w = Math.round((w + exercise.step) * 100) / 100) {
      options.push(w);
    }
  }
  if (current !== undefined && !options.includes(current)) {
    options.push(current);
    options.sort((a, b) => a - b);
  }
  return options;
}

// Returns a new list with the most recent set of this exercise removed. With a gym, only sets done
// at that gym are considered.
export function removeLastSet(allSets, exerciseId, gymId) {
  let index = -1;
  allSets.forEach((s, i) => {
    if (s.exerciseId === exerciseId && (gymId === undefined || setGym(s) === gymId)) index = i;
  });
  return index === -1 ? allSets : allSets.filter((_, i) => i !== index);
}

const typeOf = (exercise) => exercise.type ?? (exercise.unit === "lb" ? "stack" : "barbell");

// The caption over the main weight list on the exercise card: "Stack" for a weight stack machine,
// "Weight" for everything else (barbells, plate machines, dumbbells). A list of extras sits beside it.
export const weightCaption = (exercise) => typeInfoOf(typeOf(exercise))?.caption ?? "Weight";

// "Done today" markers: a list of { exerciseId, gymId, date }, one per finished exercise at one gym (finishing Deadlift at one gym
// does not finish it at another). A marker saved before gyms were told apart has no gymId and counts for every gym that day.
const sameMark = (d, exerciseId, gymId) => d.exerciseId === exerciseId && (d.gymId === undefined || d.gymId === gymId);
export const isDoneToday = (done, exerciseId, gymId, now = new Date()) =>
  done.some((d) => sameMark(d, exerciseId, gymId) && d.date === now.toDateString());

// Adds a marker and drops markers from earlier days.
export function markDone(done, exerciseId, gymId, now = new Date()) {
  const date = now.toDateString();
  return [...done.filter((d) => d.date === date && !sameMark(d, exerciseId, gymId)), { exerciseId, gymId, date }];
}

export const unmarkDone = (done, exerciseId, gymId, now = new Date()) =>
  done.filter((d) => !(sameMark(d, exerciseId, gymId) && d.date === now.toDateString()));
