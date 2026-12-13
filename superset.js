// Superset partners: which exercises are offered to pair with the one you have chosen.
// Pure (no browser calls) so it can be tested; imports nothing from the app.
//
// The rules: partners come from the same session (the pool the screen passes in) and the
// ones with OPPOSITE muscles are offered first. Exercises from other sessions are offered
// separately, and a pair you save is offered first, in both directions.

export const MUSCLES = {
  biceps: "Biceps", triceps: "Triceps", chest: "Chest", back: "Back", shoulders: "Shoulders",
  "rear-delts": "Rear delts", quads: "Quads", hamstrings: "Hamstrings", glutes: "Glutes",
  calves: "Calves", abductors: "Hip abductors", adductors: "Hip adductors",
  "upper-abs": "Upper abs", "lower-abs": "Lower abs", obliques: "Obliques", abs: "Abs (general)", grip: "Grip",
};

// Muscles that work against each other (either way round).
const OPPOSITES = [
  ["biceps", "triceps"], ["chest", "back"], ["shoulders", "back"], ["rear-delts", "chest"],
  ["quads", "hamstrings"], ["glutes", "quads"], ["abductors", "adductors"],
];

// The main muscle of each starter exercise (by id).
export const DEFAULT_MUSCLE = {
  "hip-abduction": "abductors", "hip-adduction": "adductors", "calf-press": "calves",
  "leg-press": "quads", "squat-machine": "quads", deadlift: "hamstrings", "pull-up": "back",
  "quad-extension": "quads", "hamstring-curl": "hamstrings",
  "shoulder-press": "shoulders", "chest-press": "chest", "tricep-dip": "triceps", "bicep-curl": "biceps",
  "tricep-extension": "triceps", "lat-pulldown": "back", "upright-row": "shoulders",
  "farmers-hold": "grip", "delt-fly": "shoulders", "rear-fly": "rear-delts",
  // Abs: the part each one emphasises (not exclusive). Rectus abdominis works as one muscle, but crunch-type
  // moves load the upper segments more and leg-raise-type moves the lower ones (Gomirato & Grenier 2023);
  // the obliques lead the twisting and side-to-side moves.
  crunch: "upper-abs", "sit-up": "upper-abs", "ab-crunch-machine": "upper-abs",
  "leg-raise": "lower-abs", "hurdle-tucks": "lower-abs",
  "leg-overs": "obliques", "bicycle-crunch": "obliques", "rotary-torso": "obliques",
  "dumbbell-curl": "biceps", "hammer-curl": "biceps", "dumbbell-shoulder-press": "shoulders",
  "lateral-raise": "shoulders", "dumbbell-chest-press": "chest", "dumbbell-row": "back",
  "overhead-tricep-extension": "triceps", "goblet-squat": "quads", "dumbbell-lunge": "quads",
  "dumbbell-rdl": "hamstrings", "dumbbell-step-up": "quads", "weighted-crunch": "upper-abs",
  "russian-twist": "obliques", "dumbbell-side-bend": "obliques", "barbell-squat": "quads",
  "barbell-rdl": "hamstrings", "hip-thrust": "glutes", "barbell-bench-press": "chest",
  "overhead-press": "shoulders", "barbell-row": "back", "barbell-curl": "biceps",
};

// For exercises you add yourself: a guess from the name (first match wins). Null when nothing fits.
const GUESS = [
  [/hamstring|romanian|rdl|deadlift/i, "hamstrings"],
  [/tricep|dip|skull/i, "triceps"],
  [/bicep|curl/i, "biceps"],
  [/rear|reverse fly/i, "rear-delts"],
  [/chest|bench|push-?up|fly/i, "chest"],
  [/lat |pull-?down|pull-?up|chin-?up|row/i, "back"],
  [/shoulder|overhead|lateral|delt|upright/i, "shoulders"],
  [/calf|calves/i, "calves"],
  [/abduct/i, "abductors"],
  [/adduct/i, "adductors"],
  [/glute|thrust|bridge/i, "glutes"],
  [/quad|squat|leg press|lunge|step-?up/i, "quads"],
  [/twist|side bend|oblique|leg-?overs?|bicycle|rotary/i, "obliques"],
  [/leg raise|knee raise|hurdle|tuck|reverse crunch|in.?and.?outs?/i, "lower-abs"],
  [/crunch|sit-?up|abdominal/i, "upper-abs"],
  [/plank|\babs\b/i, "abs"],
];

// The muscle of an exercise (an object with id and name), or null when unknown.
export function muscleOf(ex) {
  if (!ex) return null;
  if (ex.muscle && MUSCLES[ex.muscle]) return ex.muscle;
  if (DEFAULT_MUSCLE[ex.id]) return DEFAULT_MUSCLE[ex.id];
  const name = String(ex.name || "");
  for (const [re, muscle] of GUESS) if (re.test(name)) return muscle;
  return null;
}

export const muscleLabel = (muscle) => MUSCLES[muscle] || "";

export function isOpposite(a, b) {
  if (!a || !b) return false;
  return OPPOSITES.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

// ---------- Pairs you save (per person) ----------
// prefs = { pairs: [[idA, idB], ...], suitable: [id, ...] }. A pair works both ways. "Suitable" is the list
// of exercises you have marked as fine for supersets on their Set up screen; an exercise that is in a pair
// counts as suitable too (so pairs saved before the marks existed keep working).
export const emptyPairs = () => ({ pairs: [], suitable: [] });

const sameIds = (p, a, b) => (p[0] === a && p[1] === b) || (p[0] === b && p[1] === a);

export function cleanPairs(raw) {
  const pairs = [];
  const list = raw && Array.isArray(raw.pairs) ? raw.pairs : [];
  for (const p of list) {
    if (!Array.isArray(p) || typeof p[0] !== "string" || typeof p[1] !== "string" || p[0] === p[1]) continue;
    if (!pairs.some((q) => sameIds(q, p[0], p[1]))) pairs.push([p[0], p[1]]);
  }
  const marks = raw && Array.isArray(raw.suitable) ? raw.suitable : [];
  const suitable = [...new Set(marks.filter((id) => typeof id === "string" && id))];
  return { pairs, suitable };
}

export const hasPair = (prefs, a, b) => cleanPairs(prefs).pairs.some((p) => sameIds(p, a, b));

export function addPair(prefs, a, b) {
  const clean = cleanPairs(prefs);
  if (!a || !b || a === b || hasPair(clean, a, b)) return clean;
  return { ...clean, pairs: [...clean.pairs, [a, b]] };
}

export function removePair(prefs, a, b) {
  const clean = cleanPairs(prefs);
  return { ...clean, pairs: clean.pairs.filter((p) => !sameIds(p, a, b)) };
}

// The ids saved as partners of one exercise.
export function pairedWith(prefs, id) {
  return cleanPairs(prefs).pairs.filter((p) => p[0] === id || p[1] === id).map((p) => (p[0] === id ? p[1] : p[0]));
}

// Suitable for supersets: marked, or already in a pair.
export function suitableIds(prefs) {
  const clean = cleanPairs(prefs);
  return new Set([...clean.suitable, ...clean.pairs.flat()]);
}
export const isSuitable = (prefs, id) => suitableIds(prefs).has(id);

// Marks an exercise as suitable, or not. Turning it off also removes its pairs.
export function setSuitable(prefs, id, on) {
  const clean = cleanPairs(prefs);
  if (on) return { ...clean, suitable: [...new Set([...clean.suitable, id])] };
  return { suitable: clean.suitable.filter((x) => x !== id), pairs: clean.pairs.filter((p) => p[0] !== id && p[1] !== id) };
}

// Other exercises that could be paired with ex on its Set up screen: only those marked suitable.
// all: every exercise at the gym. Returns { opposite, rest, other }: opposite muscles first (this session's
// before other sessions'), then the rest of this session, then other sessions.
// anyDay: ids of exercises done on both legs and arms days (pull-ups); on a legs or arms day they count as
// this session's, whichever session they are filed under.
export function pairCandidates({ ex, all = [], prefs = emptyPairs(), anyDay = [] }) {
  const ok = suitableIds(prefs);
  const mine = muscleOf(ex);
  const list = all.filter((e) => e.id !== ex.id && ok.has(e.id));
  const dayGroup = (g) => g === "legs" || g === "arms";
  const same = (e) => e.group === ex.group
    || (anyDay.includes(e.id) && dayGroup(ex.group))
    || (anyDay.includes(ex.id) && dayGroup(e.group));
  const opp = (e) => isOpposite(mine, muscleOf(e));
  return {
    opposite: [...list.filter((e) => opp(e) && same(e)), ...list.filter((e) => opp(e) && !same(e))],
    rest: list.filter((e) => !opp(e) && same(e)),
    other: list.filter((e) => !opp(e) && !same(e)),
  };
}

// A person's saved pairs, and the store with new ones saved (other people and gyms are left alone).
export const getPairs = (store, personId) => cleanPairs(store?.people?.[personId]?.superset);

export function setPairs(store, personId, prefs) {
  const person = store.people?.[personId] || { name: personId, gyms: {} };
  return { ...store, people: { ...store.people, [personId]: { ...person, superset: cleanPairs(prefs) } } };
}

// ---------- What to offer ----------
// ex: the exercise already chosen. pool: this session's exercises (plus any-day ones such as pull-ups).
// others: every other exercise at the gym. taken: ids to leave out (on the page, done today).
// Returns { suggested, rest, elsewhere, saved }:
//   suggested: saved pairs first, then opposite muscles in this session;
//   rest: the other exercises of this session; elsewhere: other sessions' exercises (the exceptions);
//   saved: the set of ids that are a saved pair with ex.
export function partnerGroups({ ex, pool = [], others = [], prefs = emptyPairs(), taken = new Set() }) {
  const poolIds = new Set(pool.map((e) => e.id));
  const open = (e) => e.id !== ex.id && !taken.has(e.id);
  const saved = new Set(pairedWith(prefs, ex.id));
  const mine = muscleOf(ex);
  const inPool = pool.filter(open);
  const outside = others.filter((e) => open(e) && !poolIds.has(e.id));
  const savedFirst = [...inPool, ...outside].filter((e) => saved.has(e.id));
  const opposite = inPool.filter((e) => !saved.has(e.id) && isOpposite(mine, muscleOf(e)));
  const suggested = [...savedFirst, ...opposite];
  const used = new Set(suggested.map((e) => e.id));
  return {
    suggested,
    rest: inPool.filter((e) => !used.has(e.id)),
    elsewhere: outside.filter((e) => !used.has(e.id)),
    saved,
  };
}

// The exercises you have paired with ex (and that can be offered now), best first: opposite muscles, then
// this session's, then other sessions'. Empty when ex has no pairs: the screen then shows everything as before.
export function pairedPartners({ ex, pool = [], others = [], prefs = emptyPairs(), taken = new Set() }) {
  const ids = new Set(pairedWith(prefs, ex.id));
  const poolIds = new Set(pool.map((e) => e.id));
  const list = [...pool, ...others.filter((e) => !poolIds.has(e.id))].filter((e) => ids.has(e.id) && e.id !== ex.id && !taken.has(e.id));
  const mine = muscleOf(ex);
  const rank = (e) => (isOpposite(mine, muscleOf(e)) ? 0 : 2) + (poolIds.has(e.id) ? 0 : 1);
  return list.map((e, i) => [rank(e), i, e]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

// Pull-ups are filed under arms but are also done, and can be paired, on a legs day.
export const ANY_DAY_SUPERSET = ["pull-up"];
