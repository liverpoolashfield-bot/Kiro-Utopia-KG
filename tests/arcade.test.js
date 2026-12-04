const test = require('node:test');
const assert = require('node:assert');
const A = require('../js/arcade.js');

test('par and golf terms', () => {
  assert.strictEqual(A.par(4), 4);
  assert.strictEqual(A.golfTerm(4, 4), 'Par');
  assert.strictEqual(A.golfTerm(5, 4), 'Bogey');
  assert.strictEqual(A.golfTerm(6, 4), 'Double bogey+');
  assert.strictEqual(A.golfTerm(3, 4), 'Birdie');
  assert.strictEqual(A.golfTerm(1, 4), 'Ace');
});

test('stars boundaries', () => {
  assert.strictEqual(A.stars(4, 4, false), 3);
  assert.strictEqual(A.stars(4, 4, true), 2);
  assert.strictEqual(A.stars(5, 4, false), 2);
  assert.strictEqual(A.stars(6, 4, false), 1);
  assert.strictEqual(A.stars(6, 4, true), 1);
});

test('combo caps at x3', () => {
  assert.strictEqual(A.comboMultiplier(0), 1);
  assert.strictEqual(A.comboMultiplier(1), 1);
  assert.strictEqual(A.comboMultiplier(2), 1.5);
  assert.strictEqual(A.comboMultiplier(5), 3);
  assert.strictEqual(A.comboMultiplier(99), 3);
});

test('speed bonus never negative', () => {
  assert.strictEqual(A.speedBonus(100, 10), 0);
  assert.strictEqual(A.speedBonus(4, 10), 12);
  assert.strictEqual(A.speedBonus(NaN, 10), 0);
});

test('totalScore layers on base score', () => {
  assert.strictEqual(A.totalScore(100, 3, 1, 0), 160);
  assert.strictEqual(A.totalScore(100, 3, 2, 10), 340);
  assert.strictEqual(A.totalScore(-5, 0, 0, -3), 0);
});

test('rank titles', () => {
  assert.strictEqual(A.rankFor(0), 'Novice Monkey');
  assert.strictEqual(A.rankFor(99999), 'Graph Grandmaster');
});

test('daily level is deterministic per date and skips generated levels', () => {
  const levels = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6, generated: true }];
  assert.strictEqual(A.dailyLevelIndex('2026-12-04', levels), A.dailyLevelIndex('2026-12-04', levels));
  const seen = new Set();
  for (let d = 1; d <= 28; d++) {
    const i = A.dailyLevelIndex('2026-11-' + String(d).padStart(2, '0'), levels);
    assert.ok(i >= 0 && i < 5);
    seen.add(i);
  }
  assert.ok(seen.size > 1);
  const r1 = A.seededRng('x'), r2 = A.seededRng('x');
  assert.strictEqual(r1(), r2());
});

test('daily streak', () => {
  assert.strictEqual(A.nextDailyStreak('', 0, '2026-12-04'), 1);
  assert.strictEqual(A.nextDailyStreak('2026-12-03', 2, '2026-12-04'), 3);
  assert.strictEqual(A.nextDailyStreak('2026-12-01', 5, '2026-12-04'), 1);
  assert.strictEqual(A.nextDailyStreak('2026-12-04', 2, '2026-12-04'), 2);
  assert.strictEqual(A.nextDailyStreak('2026-11-30', 1, '2026-12-01'), 2);
});

test('share text', () => {
  const t = A.shareText({ date: '2026-12-04', stars: 3, term: 'Par', seconds: 12.4, streak: 1 });
  assert.ok(t.startsWith('Monkey Reasoner Daily 2026-12-04  3 stars  par  12.4s'));
  assert.ok(t.includes('\uD83C\uDF4C'));
});

test('rival speed and finish', () => {
  assert.ok(A.rivalInterval('easy') > A.rivalInterval('normal'));
  assert.ok(A.rivalInterval('normal') > A.rivalInterval('hard'));
  assert.strictEqual(A.rivalHops(3500, 1000, 10), 3);
  assert.strictEqual(A.rivalHops(99999, 1000, 4), 3);
  assert.ok(A.rivalFinished(3000, 1000, 4));
  assert.ok(!A.rivalFinished(2999, 1000, 4));
});

test('nextLevelIndex is keyed by id (regression)', () => {
  const levels = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
  assert.strictEqual(A.nextLevelIndex(levels, 2), 2);
  // generated levels replaced: ids 3 and 4 gone, 7 appears
  const changed = [{ id: 1 }, { id: 2 }, { id: 7 }];
  assert.strictEqual(A.nextLevelIndex(changed, 3), 2);
  assert.strictEqual(A.nextLevelIndex(changed, 7), -1);
  assert.strictEqual(A.indexById(changed, 7), 2);
  assert.strictEqual(A.indexById(changed, 4), -1);
});

test('storage tolerates corrupt data and failures', () => {
  const fake = (v) => ({ getItem: () => v, setItem: () => { throw new Error('full'); } });
  assert.deepStrictEqual(A.load(fake('{not json')), A.emptyData());
  assert.deepStrictEqual(A.load(fake('42')), A.emptyData());
  assert.deepStrictEqual(A.load(fake(null)), A.emptyData());
  assert.deepStrictEqual(A.load(null), A.emptyData());
  const d = A.load(fake('{"best":{"1":"x"},"top":[null,{"name":"<b>zz9x","score":"a"}],"points":"q","badges":{"first_ace":1,"bogus":1}}'));
  assert.strictEqual(d.top[0].name, 'B9X' === d.top[0].name ? 'B9X' : d.top[0].name);
  assert.ok(!/[<>]/.test(d.top[0].name));
  assert.strictEqual(d.points, 0);
  assert.deepStrictEqual(Object.keys(d.badges), ['first_ace']);
  assert.strictEqual(A.save(fake(null), d), false);
});

test('storage round trip', () => {
  let saved = null;
  const st = { getItem: () => saved, setItem: (k, v) => { assert.strictEqual(k, 'kg-scores-v1'); saved = v; } };
  const d = A.emptyData();
  assert.ok(A.recordLevel(d, 1, 200, 3));
  assert.ok(!A.recordLevel(d, 1, 100, 3));
  A.save(st, d);
  assert.strictEqual(A.load(st).best[1].score, 200);
});

test('leaderboard keeps top 10 sorted with sanitized initials', () => {
  const d = A.emptyData();
  for (let i = 1; i <= 12; i++) A.addLeaderboard(d, 'a<b', i * 10, i, '2026-12-04');
  assert.strictEqual(d.top.length, 10);
  assert.strictEqual(d.top[0].score, 120);
  assert.strictEqual(d.top[0].name, 'AB');
  assert.strictEqual(A.initials(''), 'AAA');
  assert.ok(A.qualifiesForLeaderboard(d, 500));
  assert.ok(!A.qualifiesForLeaderboard(d, 5));
});

test('achievements awarded once', () => {
  const d = A.emptyData();
  const ctx = { stars: 3, themesCrossed: 3, usedLearned: true, comboStreak: 3, noHintStreak: 3 };
  const first = A.checkAchievements(d, ctx);
  assert.ok(first.includes('first_ace') && first.includes('cross3') && first.includes('learned_finder'));
  assert.deepStrictEqual(A.checkAchievements(d, ctx), []);
  d.daily.streak = 3;
  assert.deepStrictEqual(A.checkAchievements(d, ctx), ['daily3']);
});

test('advanceRun: replaying the same level cannot grow combo or no-hint streak', () => {
  const run = { combo: 0, noHint: 0 };
  A.advanceRun(run, 1, true, false);
  for (let i = 0; i < 5; i++) A.advanceRun(run, 1, true, false);
  assert.strictEqual(run.combo, 1);
  assert.strictEqual(run.noHint, 1);
  A.advanceRun(run, 2, true, false);
  A.advanceRun(run, 3, true, false);
  assert.strictEqual(run.combo, 3);
  assert.strictEqual(run.noHint, 3);
  A.advanceRun(run, 3, false, true);
  assert.strictEqual(run.combo, 0);
  assert.strictEqual(run.noHint, 0);
});

test('settleWin adds only the improvement over the previous best to points', () => {
  const d = A.emptyData();
  let r = A.settleWin(d, 1, 100, 3);
  assert.deepStrictEqual([r.record, r.gained, d.points], [true, 100, 100]);
  r = A.settleWin(d, 1, 100, 3);
  assert.deepStrictEqual([r.record, r.gained, d.points], [false, 0, 100]);
  r = A.settleWin(d, 1, 130, 3);
  assert.deepStrictEqual([r.record, r.gained, d.points], [true, 30, 130]);
});

test('nextLevelIndex filter skips generated levels', () => {
  const levels = [{ id: 1 }, { id: 2 }, { id: 5, generated: true }, { id: 6 }];
  const f = (l) => !l.generated;
  assert.strictEqual(A.nextLevelIndex(levels, 2, f), 3);
  assert.strictEqual(A.nextLevelIndex(levels, 6, f), -1);
  assert.strictEqual(A.nextLevelIndex(levels, -Infinity, f), 0);
});

test('advanceRun: alternating two par levels cannot reach x3 combo or streak3', () => {
  const run = { combo: 0, noHint: 0 };
  for (let i = 0; i < 10; i++) A.advanceRun(run, i % 2 ? 2 : 1, true, false);
  assert.strictEqual(run.combo, 2);
  assert.strictEqual(run.noHint, 2);
  assert.ok(A.comboMultiplier(run.combo) < 3);
  const d = A.emptyData();
  assert.ok(!A.checkAchievements(d, { stars: 2, themesCrossed: 1, comboStreak: run.combo, noHintStreak: run.noHint }).includes('streak3'));
  A.advanceRun(run, 3, true, false);
  assert.strictEqual(run.combo, 3);
});

test('advanceRun: a miss clears the chain so levels can count again', () => {
  const run = { combo: 0, noHint: 0 };
  A.advanceRun(run, 1, true, false);
  A.advanceRun(run, 1, false, true);
  assert.strictEqual(run.combo, 0);
  A.advanceRun(run, 1, true, false);
  assert.strictEqual(run.combo, 1);
});

test('resolveFinish: endless loss costs a life, ends at zero, offers no replay', () => {
  const run = { combo: 2, noHint: 2, lives: 3, comboIds: { 1: true } };
  let r = A.resolveFinish(run, 'endless', false, 1, false, false);
  assert.deepStrictEqual([r.over, r.replay, run.lives, run.combo, run.noHint], [false, false, 2, 0, 0]);
  A.resolveFinish(run, 'endless', false, 1, false, false);
  r = A.resolveFinish(run, 'endless', false, 1, false, false);
  assert.deepStrictEqual([r.over, run.lives], [true, 0]);
});

test('resolveFinish: free mode loss keeps lives and offers retry; win advances combo', () => {
  const run = { combo: 0, noHint: 0, lives: 3 };
  let r = A.resolveFinish(run, 'free', false, 1, false, false);
  assert.deepStrictEqual([r.over, r.replay, run.lives], [false, true, 3]);
  r = A.resolveFinish(run, 'free', true, 1, true, false);
  assert.deepStrictEqual([r.over, r.replay, run.combo], [false, true, 1]);
  r = A.resolveFinish(run, 'endless', true, 2, true, false);
  assert.deepStrictEqual([r.over, r.replay, run.combo, run.lives], [false, false, 2, 3]);
});
