import test from "node:test";
import assert from "node:assert/strict";
import { ROUND_TYPES, courseHandicap, playingHandicap, shotsOnHole, points, capScore, gir, scoreHole, totals, differential, scoreRound } from "./golf.js";

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 5];
const SCORES = [5, 4, 4, 6, 5, 4, 3, 5, 9, 4, 4, 5, 6, 5, 4, 4, 5, null];   // hole 18 picked up
const holes = () => PARS.map((par, i) => ({ par, si: i + 1, score: SCORES[i], pickedUp: SCORES[i] === null, putts: null, penalties: null, fairway: null, girOverride: null }));

test("round types and their allowances", () => {
  assert.deepEqual(ROUND_TYPES.map((t) => [t.id, t.allowance]), [["general", 100], ["stableford", 95], ["medal", 95], ["fourball", 85]]);
});

test("course handicap: the design's worked sample", () => {
  const ch = courseHandicap(11.6, 124, 68.9, 72);
  assert.ok(Math.abs(ch.exact - 9.6306) < 0.01);
  assert.equal(ch.rounded, 10);
  assert.equal(playingHandicap(ch.exact, 95), 9);
});

test("rounding: a half goes up, also below zero", () => {
  assert.equal(courseHandicap(0, 113, 72.5, 72).rounded, 1);    // 0.5 -> 1
  assert.equal(courseHandicap(0, 113, 68.5, 72).rounded, -3);   // -3.5 -> -3
  assert.equal(playingHandicap(10, 85), 9);                     // 8.5 -> 9
});

test("shots on a hole: whole rounds of 18 plus the hardest holes", () => {
  assert.deepEqual([1, 9, 10, 18].map((si) => shotsOnHole(9, si)), [1, 1, 0, 0]);
  assert.deepEqual([1, 2, 3, 18].map((si) => shotsOnHole(20, si)), [2, 2, 1, 1]);
  assert.deepEqual([1, 18].map((si) => shotsOnHole(18, si)), [1, 1]);
  assert.deepEqual([1, 18].map((si) => shotsOnHole(0, si)), [0, 0]);
});

test("plus handicap gives a shot back on the easiest holes", () => {
  assert.deepEqual([1, 16, 17, 18].map((si) => shotsOnHole(-2, si)), [0, 0, -1, -1]);
  assert.equal(shotsOnHole(-2, 18) + shotsOnHole(-2, 1), -1);
});

test("stableford points", () => {
  assert.equal(points(4, 0, 4), 2);
  assert.equal(points(4, 1, 5), 2);
  assert.equal(points(4, 0, 3), 3);
  assert.equal(points(4, 0, 5), 1);
  assert.equal(points(4, 0, 6), 0);
  assert.equal(points(4, 0, 9), 0);
  assert.equal(points(4, 1, null), 0);
});

test("cap is net double bogey on the course handicap's shots", () => {
  assert.equal(capScore(4, 1), 7);
  assert.equal(capScore(3, 0), 5);
});

test("GIR: worked out from score and putts, or the override", () => {
  assert.equal(gir({ par: 4, score: 4, putts: 2 }), true);
  assert.equal(gir({ par: 4, score: 5, putts: 2 }), false);
  assert.equal(gir({ par: 3, score: 3, putts: 2 }), true);
  assert.equal(gir({ par: 3, score: 4, putts: 2 }), false);
  assert.equal(gir({ par: 4, score: 4, putts: null }), null);
  assert.equal(gir({ par: 4, score: 4, putts: 2, girOverride: false }), false);
  assert.equal(gir({ par: 4, pickedUp: true, putts: 0, girOverride: true }), true);
  assert.equal(gir({ par: 4, pickedUp: true, score: 6, putts: 2 }), null);
});

test("scoreHole: a normal hole, a capped hole, a pick-up, nothing saved", () => {
  const a = scoreHole({ par: 4, si: 1, score: 5 }, 9, 10);
  assert.equal(a.shots, 1); assert.equal(a.points, 2); assert.equal(a.nett, 4); assert.equal(a.toPar, 1);
  assert.equal(a.adjusted, 5); assert.equal(a.capped, false);
  const b = scoreHole({ par: 5, si: 9, score: 9 }, 9, 10);
  assert.equal(b.cap, 8); assert.equal(b.adjusted, 8); assert.equal(b.adjustedNett, 7); assert.equal(b.capped, true); assert.equal(b.points, 0);
  const c = scoreHole({ par: 5, si: 18, pickedUp: true, score: 3 }, 9, 10);
  assert.equal(c.gross, null); assert.equal(c.toPar, null); assert.equal(c.nett, null); assert.equal(c.points, 0);
  assert.equal(c.adjusted, 7); assert.equal(c.capped, true);
  const d = scoreHole({ par: 4, si: 5 }, 9, 10);
  assert.equal(d.gross, null); assert.equal(d.adjusted, null); assert.equal(d.capped, false); assert.equal(d.penalties, 0);
});

test("totals: fairways ignore par 3s; GIR counts only known holes", () => {
  const rows = [
    scoreHole({ par: 3, si: 1, score: 3, putts: 1, fairway: "hit" }, 0, 0),
    scoreHole({ par: 4, si: 2, score: 4, putts: 2, fairway: "hit" }, 0, 0),
    scoreHole({ par: 4, si: 3, score: 6, putts: 2, fairway: "left", penalties: 1 }, 0, 0),
    scoreHole({ par: 4, si: 4, score: 5 }, 0, 0),
  ];
  const t = totals(rows);
  assert.equal(t.gross, 18); assert.equal(t.par, 15); assert.equal(t.toPar, 3);
  assert.equal(t.fairwaysKnown, 2); assert.equal(t.fairwaysHit, 1);
  assert.equal(t.girKnown, 3); assert.equal(t.girCount, 1);
  assert.equal(t.putts, 5); assert.equal(t.penalties, 1);
});

test("differential: one decimal, 18 holes only", () => {
  assert.equal(differential(88, 68.9, 124), 17.4);
  assert.equal(differential(88, 68.9, 124, 1), 16.5);
  assert.equal(differential(72, 72, 113), 0);
  assert.equal(differential(88, 68.9, 124, 0, 9), null);
  assert.equal(differential(null, 68.9, 124), null);
});

test("scoreRound: the sample round with a pick-up on 18", () => {
  const r = scoreRound({ holes: holes(), index: 11.6, slope: 124, rating: 68.9, roundType: "stableford" });
  assert.equal(r.courseHandicap, 10); assert.equal(r.playingHandicap, 9); assert.equal(r.allowance, 95);
  assert.equal(r.front.gross, 45); assert.equal(r.front.points, 19);
  assert.equal(r.total.gross, 82); assert.equal(r.total.toPar, 15); assert.equal(r.total.points, 29); assert.equal(r.total.nett, 73);
  assert.equal(r.total.adjustedGross, 88); assert.equal(r.total.adjustedNett, 79);
  assert.equal(r.total.pickedUp, 1); assert.equal(r.total.parOfScored, 67);
  assert.equal(r.differential, 17.4);
  assert.equal(r.rows[17].adjusted, 7);
  assert.equal(r.front.points + r.back.points, r.total.points);
});

test("scoreRound: allowance override, unfinished round has no differential", () => {
  const r = scoreRound({ holes: holes(), index: 11.6, slope: 124, rating: 68.9, allowance: 100 });
  assert.equal(r.playingHandicap, 10);
  const part = holes(); part[17] = { ...part[17], pickedUp: false, score: null };
  assert.equal(scoreRound({ holes: part, index: 11.6, slope: 124, rating: 68.9 }).differential, null);
  assert.equal(scoreRound({ holes: holes().slice(0, 9), index: 11.6, slope: 124, rating: 68.9 }).differential, null);
});
