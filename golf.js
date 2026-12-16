// Step 127: the golf sums, as pure functions with no screen and no storage (the design is in claude/gym-log-golf-scorecard-design.md).
// Nothing in the app uses this yet; it is here so the scorecard, the analysis and the handicap screen can be built on tested sums.
//
// A hole is { par, si, score, pickedUp, putts, penalties, fairway, girOverride }
//   par, si          the hole's par and stroke index (1 = the hardest hole) in the 18-hole combination being played
//   score            strokes taken, or null when none is saved
//   pickedUp         true when the ball was picked up (score is then ignored: gross n/a)
//   putts, penalties numbers or null;   fairway: "hit" | "left" | "right" | null;   girOverride: true | false | null (null = calculated)
// Handicaps: index = handicap index; slope and rating belong to the tee; par is the course par for the 18 holes.

export const ROUND_TYPES = [
  { id: "general", label: "General play", allowance: 100 },
  { id: "stableford", label: "Stableford", allowance: 95 },
  { id: "medal", label: "Medal", allowance: 95 },
  { id: "fourball", label: "Four-ball Stableford", allowance: 85 },
];

// Rounded to the nearest whole number, a half going up (so 3.5 is 4 and -3.5 is -3), as the handicap rules say.
const roundHalfUp = (x) => Math.floor(x + 0.5 + 1e-9);
const tenth = (x) => Math.floor(x * 10 + 0.5 + 1e-9) / 10;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// The course handicap: index x slope / 113 + (rating - par). Returns { exact, rounded }; the exact figure feeds the playing handicap.
export function courseHandicap(index, slope, rating, par) {
  const exact = (index * slope) / 113 + (rating - par);
  return { exact, rounded: roundHalfUp(exact) };
}

// The playing handicap: the UNROUNDED course handicap x the round type's allowance (a percentage), rounded.
export const playingHandicap = (exactCourseHandicap, allowancePct) => roundHalfUp((exactCourseHandicap * allowancePct) / 100);

// The shots a handicap gives on a hole: whole rounds of 18, plus one on the hardest (lowest SI) holes up to the remainder.
// A plus handicap (negative) gives shots back on the easiest holes, as a negative number.
export function shotsOnHole(handicap, si) {
  if (handicap >= 0) return Math.floor(handicap / 18) + (si <= handicap % 18 ? 1 : 0);
  const h = -handicap;
  const back = Math.floor(h / 18) + (si > 18 - (h % 18) ? 1 : 0);
  return back === 0 ? 0 : -back;
}

// Stableford points: 2 for a net par, one more for each stroke under, none when worse than a net bogey; a pick-up or no score is 0.
export function points(par, shots, score) {
  if (!isNum(score)) return 0;
  return Math.max(0, par + shots - score + 2);
}

// The most a hole counts for handicap purposes: net double bogey, par + 2 + the COURSE handicap's shots (a gross figure).
export const capScore = (par, courseShots) => par + 2 + courseShots;

// Whether the ball went in regulation: the green reached in par - 2 strokes or fewer (score - putts <= par - 2). Null when it cannot be told.
export function gir(hole) {
  if (typeof hole.girOverride === "boolean") return hole.girOverride;
  if (hole.pickedUp || !isNum(hole.score) || !isNum(hole.putts)) return null;
  return hole.score - hole.putts <= hole.par - 2;
}

// One hole worked out. ph and ch are the playing and course handicaps (whole numbers).
//   shots / courseShots   shots on the hole at the playing and the course handicap
//   gross                 the strokes taken, null when picked up or not saved
//   toPar                 gross - par, null with no gross
//   points, nett          Stableford points and the nett score at the playing handicap (nett null with no gross)
//   cap                   net double bogey for handicap purposes;  adjusted = min(gross, cap), the cap for a pick-up (null when nothing was played)
//   adjustedNett          adjusted - shots: the nett figure the handicap rules count, which is what a pick-up counts as
//   capped                true when the cap replaced a worse score or a pick-up
export function scoreHole(hole, ph, ch) {
  const shots = shotsOnHole(ph, hole.si);
  const courseShots = shotsOnHole(ch, hole.si);
  const cap = capScore(hole.par, courseShots);
  const picked = hole.pickedUp === true;
  const gross = !picked && isNum(hole.score) ? hole.score : null;
  const played = picked || gross !== null;
  const adjusted = !played ? null : picked ? cap : Math.min(gross, cap);
  return {
    par: hole.par, si: hole.si, shots, courseShots, gross, pickedUp: picked,
    toPar: gross === null ? null : gross - hole.par,
    points: points(hole.par, shots, gross),
    nett: gross === null ? null : gross - shots,
    cap, adjusted, adjustedNett: adjusted === null ? null : adjusted - shots,
    capped: played && (picked || gross > cap),
    putts: isNum(hole.putts) ? hole.putts : null,
    penalties: isNum(hole.penalties) ? hole.penalties : 0,
    fairway: hole.fairway ?? null,
    gir: gir(hole),
  };
}

const sum = (list, f) => list.reduce((t, h) => t + (f(h) ?? 0), 0);

// The totals of some worked-out holes (a nine or the whole round).
export function totals(rows) {
  const withGross = rows.filter((h) => h.gross !== null);
  const girKnown = rows.filter((h) => h.gir !== null);
  const fwHoles = rows.filter((h) => h.par > 3 && h.fairway !== null);   // a par 3 has no fairway to hit
  return {
    holes: rows.length,
    played: rows.filter((h) => h.gross !== null || h.pickedUp).length,
    pickedUp: rows.filter((h) => h.pickedUp).length,
    par: sum(rows, (h) => h.par),
    parOfScored: sum(withGross, (h) => h.par),   // the par of the holes with a score: what the total is measured against
    gross: sum(withGross, (h) => h.gross),
    toPar: sum(withGross, (h) => h.toPar),
    points: sum(rows, (h) => h.points),
    nett: sum(withGross, (h) => h.nett),
    adjustedGross: sum(rows, (h) => h.adjusted),
    adjustedNett: sum(rows, (h) => h.adjustedNett),
    putts: sum(rows, (h) => h.putts),
    penalties: sum(rows, (h) => h.penalties),
    girCount: girKnown.filter((h) => h.gir).length,
    girKnown: girKnown.length,
    fairwaysHit: fwHoles.filter((h) => h.fairway === "hit").length,
    fairwaysKnown: fwHoles.length,
  };
}

// The score differential: 113 / slope x (adjusted gross - rating - PCC), to one decimal. Only for a full 18 holes played (a pick-up counts
// as the cap); null otherwise. pcc is the playing conditions adjustment, -1 to +3 (0 when none).
export function differential(adjustedGross, rating, slope, pcc = 0, holesPlayed = 18) {
  if (holesPlayed !== 18 || !isNum(adjustedGross)) return null;
  return tenth((113 / slope) * (adjustedGross - rating - pcc));
}

// A whole round. input: { holes (18 holes as above, in playing order), index, slope, rating, roundType (an id from ROUND_TYPES) or allowance (a
// percentage), pcc }. Returns { courseHandicap, playingHandicap, allowance, rows, front, back, total, differential }.
// front is holes 1 to 9 and back 10 to 18 (the Out and In columns).
export function scoreRound({ holes, index, slope, rating, roundType = "general", allowance, pcc = 0 }) {
  const par = sum(holes, (h) => h.par);
  const pct = allowance ?? ROUND_TYPES.find((t) => t.id === roundType)?.allowance ?? 100;
  const ch = courseHandicap(index, slope, rating, par);
  const ph = playingHandicap(ch.exact, pct);
  const rows = holes.map((h) => scoreHole(h, ph, ch.rounded));
  const total = totals(rows);
  const whole = holes.length === 18 && rows.every((r) => r.gross !== null || r.pickedUp);
  return {
    courseHandicap: ch.rounded, courseHandicapExact: ch.exact, playingHandicap: ph, allowance: pct,
    rows, front: totals(rows.slice(0, 9)), back: totals(rows.slice(9)), total,
    differential: differential(total.adjustedGross, rating, slope, pcc, whole ? 18 : 0),
  };
}
