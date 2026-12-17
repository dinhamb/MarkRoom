// Rule 19 at a continuing obstruction (the river bank): who owes room, and who pushed in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const S = createRequire(import.meta.url)('../src/sim.js');

// Two boats on starboard, broad-reaching down the river close to its left bank. The bank is to windward, so the
// inside boat is the windward boat: rule 11 says she keeps clear, rule 19.2(b) says the outside boat gives her room.
function setup(insideX, outsideX, before) {
  const race = S.createRace({ seed: 5, course: 'river', bots: 1 });
  race.t = 50;
  const [I, O] = race.boats, h = S.norm(race.W + 200);
  for (const [b, x] of [[I, insideX], [O, outsideX]]) Object.assign(b, { x, y: 20, h, v: 2, W: race.W, twa: S.norm(h - race.W), tack: 'S', started: true, tacking: false, finished: false });
  const ps = S._int.pairOf(race, I, O); Object.assign(ps, before(I, O));
  S._int.updatePair(race, I, O, ps, S.hyp(I, O));
  return { race, I, O, ps };
}
const bankX = y => S.shoreXAt(S.shoresOf(S.createRace({ seed: 5, course: 'river', bots: 1 }).course)[0], y);

test('inside windward boat squeezed against the bank: the outside boat broke 19.2(b)', () => {
  const x = bankX(20);
  const { race, I, O, ps } = setup(x + 1.4, x + 3.2, () => ({ ov: true, astern: null }));
  assert.equal(ps.r19 && ps.r19.inside, I.id);
  assert.equal(ps.r19.ent, true);
  const f = S._int.determineFault(race, I, O, false);
  assert.equal(f.rule, '19.2(b)'); assert.equal(f.fault, O);
});

test('inside windward boat with space to move: rule 11 still applies', () => {
  const x = bankX(20);
  const { race, I, O } = setup(x + 6, x + 8, () => ({ ov: true, astern: null }));
  const f = S._int.determineFault(race, I, O, false);
  assert.equal(f.rule, '11'); assert.equal(f.fault, I);
});

test('pushing in from clear astern with no room between the boat ahead and the bank: 19.2(c)', () => {
  const x = bankX(20);
  const { race, I, O, ps } = setup(x + 1.2, x + 2.8, (I) => ({ ov: false, astern: I.id }));
  assert.equal(ps.r19 && ps.r19.ent, false);
  const f = S._int.determineFault(race, I, O, false);
  assert.equal(f.rule, '19.2(c)'); assert.equal(f.fault, I);
});

test('boats well away from any shore: no rule 19', () => {
  const { ps } = setup(-10, -8, () => ({ ov: true, astern: null }));
  assert.equal(ps.r19, null);
});
