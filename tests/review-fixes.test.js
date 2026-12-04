const test = require('node:test');
const assert = require('node:assert');
const KG = require('../js/logic.js');
const L = require('../js/learn.js');

function freshData() {
  delete require.cache[require.resolve('../js/data.js')];
  return require('../js/data.js');
}
const page = (title, extract) => ({ query: { pages: { 1: { title, extract } } } });
const missingBody = { query: { pages: { '-1': { title: 'X', missing: '' } } } };
const okFetch = body => () => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

test('missing pages are marked studied with a short TTL and do not stop the session', async () => {
  const D = freshData();
  const studied = {}, now = 1e12, DAY = 24 * 3600 * 1000;
  const f = u => u.includes('titles=Monkey')
    ? okFetch(page('Monkey', 'Monkeys eat bananas.'))()
    : okFetch(missingBody)();
  const r = await L.study(D.graph, ['A', 'B', 'C', 'Monkey'], studied, { fetchFn: f, now });
  assert.strictEqual(r.missing, 3);
  assert.strictEqual(r.failed, 0);
  assert.strictEqual(r.pages, 1, 'later pages are still reached after misses');
  assert.ok(studied.A && studied.B && studied.C);
  const labels = t => L.nextTitles({ nodes: { a: { label: 'A' } }, edges: [] }, studied, 5, t);
  assert.deepStrictEqual(labels(now + DAY / 2), [], 'not retried right away');
  assert.deepStrictEqual(labels(now + 2 * DAY), ['A'], 'retried after the short TTL');
});

test('missing page does not block the queue for later sessions', async () => {
  const D = freshData();
  const studied = {};
  await L.study(D.graph, ['Monkey'], studied, { fetchFn: okFetch(missingBody) });
  const next = L.nextTitles(D.graph, studied, 3);
  assert.ok(!next.includes('Monkey'));
});

test('network failures still count towards the offline stop', async () => {
  const r = await L.study(freshData().graph, ['A', 'B', 'C'], {}, { fetchFn: () => Promise.reject(new Error('x')) });
  assert.strictEqual(r.failed, 2);
  assert.strictEqual(r.missing, 0);
});

test('prototype property names in text are not treated as known words', () => {
  assert.strictEqual(L.normalizeLabel('constructor', {}), 'constructor'.length >= 3 ? 'constructor' : null);
  const facts = L.extractFacts('Constructor eats valueOf. Monkeys eat bananas. A toString is a constructor.',
    ['Monkey', 'Banana'], { subject: 'Monkey' });
  assert.ok(facts.some(f => f.from === 'monkey' && f.to === 'banana'));
  assert.ok(L.nextTitles({ nodes: { c: { label: 'constructor' } }, edges: [] }, {}, 5).includes('constructor'));
});

test('study on a cloned graph leaves the live graph untouched', async () => {
  const D = freshData();
  const before = JSON.stringify(D.graph);
  const work = L.cloneGraph(D.graph);
  await L.study(work, ['Monkey'], {}, { fetchFn: okFetch(page('Monkey', 'A monkey is a primate.')) });
  assert.strictEqual(JSON.stringify(D.graph), before);
  assert.ok(KG.findEdge(work, 'monkey', 'primate'));
});

test('validLevels drops levels whose nodes or path were removed by improve', () => {
  const D = freshData();
  const g = D.graph;
  L.mergeFacts(g, [{ from: 'monkey', to: 'primate', rel: 'is-a', confidence: 0.6 },
    { from: 'primate', to: 'mammal', rel: 'is-a', confidence: 0.6 }], { now: 1 });
  const levels = L.generateLevels(g, 4, 10, D.levels);
  assert.ok(levels.length > 0);
  assert.strictEqual(L.validLevels(g, levels).length, levels.length);
  // prune everything learned (as a later improve with stale edges would)
  L.pruneLearned(g, { minConfidence: 0.99 });
  assert.strictEqual(L.validLevels(g, levels).length, 0);
  assert.strictEqual(L.validLevels(g, D.levels).length, D.levels.length, 'authored levels stay valid');
});

test('learned shortcuts do not change authored level baselines when base edges are used', () => {
  const D = freshData();
  const g = D.graph;
  const base = { nodes: g.nodes, edges: g.edges.slice() };
  const l = D.levels[D.levels.length - 1];
  const optBefore = KG.shortestPath(base, l.start, l.goal).length;
  g.edges.push({ from: l.start, to: l.goal, rel: 'related', learned: true, confidence: 0.9 });
  const view = { nodes: g.nodes, edges: g.edges.filter(e => !e.learned) };
  assert.strictEqual(KG.shortestPath(view, l.start, l.goal).length, optBefore);
  assert.ok(KG.shortestPath(g, l.start, l.goal).length < optBefore || optBefore === 2);
});
