const test = require('node:test');
const assert = require('node:assert');
const KG = require('../js/logic.js');
const D = require('../js/data.js');
const g = D.graph;

test('neighbors', () => {
  const n = KG.neighbors(g, 'rain').map(e => e.to).sort();
  assert.deepStrictEqual(n, ['cloud', 'water']);
});
test('validatePath valid / invalid edge / wrong goal', () => {
  assert.ok(KG.validatePath(g, ['rain', 'water', 'wet'], 'wet').valid);
  assert.ok(!KG.validatePath(g, ['rain', 'wet'], 'wet').valid);
  assert.ok(!KG.validatePath(g, ['rain', 'water'], 'wet').valid);
});
test('scorePath', () => {
  assert.strictEqual(KG.scorePath(['a', 'b', 'c'], 2, 2), 146);
  assert.ok(KG.scorePath(['a', 'b', 'c', 'd'], 2, 3) < 146);
  assert.strictEqual(KG.scorePath(['a'], 0, 500), 0);
});
test('buildSentence', () => {
  assert.strictEqual(KG.buildSentence(['rain', 'water', 'wet'], g),
    'Rain causes water, and water makes wet.');
  assert.strictEqual(KG.buildSentence(['rain'], g), '');
});
test('levels solvable within budget and cross graphs', () => {
  assert.ok(D.levels.length >= 5);
  assert.ok(Object.keys(D.themes).length >= 3);
  for (const l of D.levels) {
    const p = KG.shortestPath(g, l.start, l.goal);
    assert.ok(p, 'level ' + l.id + ' solvable');
    assert.ok(KG.validatePath(g, p, l.goal).valid);
    let k = l.knowledge;
    for (let i = 1; i < p.length; i++) {
      k -= 1;
      assert.ok(k >= 0, 'level ' + l.id + ' budget');
      k += l.tokens[p[i]] || 0;
    }
  }
  const themes = new Set(KG.shortestPath(g, 'monkey', 'oxygen').map(n => g.nodes[n].theme));
  assert.ok(themes.size >= 3);
});
