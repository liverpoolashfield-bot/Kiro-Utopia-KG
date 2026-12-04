const test = require('node:test');
const assert = require('node:assert');
const KG = require('../js/logic.js');
const L = require('../js/learn.js');

function freshData() {
  delete require.cache[require.resolve('../js/data.js')];
  return require('../js/data.js');
}
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function memStorage(initial) {
  const m = {};
  if (initial !== undefined) m[L.STORAGE_KEY] = initial;
  return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = v; }, removeItem: k => { delete m[k]; }, m };
}
const known = ['Monkey', 'Banana', 'Fruit', 'Water', 'Rain', 'Jungle', 'Plant', 'Sun', 'Energy'];
function one(text, subject) { return L.extractFacts(text, known, { subject }); }
function has(facts, from, rel, to) { return facts.some(f => f.from === from && f.rel === rel && f.to === to); }

test('normalizeLabel strips articles, plurals, rejects junk', () => {
  assert.strictEqual(L.normalizeLabel('the monkeys'), 'monkey');
  assert.strictEqual(L.normalizeLabel('a large yellow fruit that grows'), 'fruit');
  assert.strictEqual(L.normalizeLabel('berries'), 'berry');
  assert.strictEqual(L.normalizeLabel('it'), null);
  assert.strictEqual(L.normalizeLabel('type'), null);
  assert.strictEqual(L.normalizeLabel('grown'), null);
  assert.strictEqual(L.normalizeLabel(''), null);
});

test('extractFacts patterns', () => {
  assert.ok(has(one('A banana is a fruit that grows on plants.'), 'banana', 'is-a', 'fruit'));
  assert.ok(has(one('Monkeys eat bananas.'), 'monkey', 'eats', 'banana'));
  assert.ok(has(one('Monkeys feed on fruit.'), 'monkey', 'eats', 'fruit'));
  assert.ok(has(one('Monkeys live in jungles.'), 'monkey', 'lives-in', 'jungle'));
  assert.ok(has(one('A jungle contains plants.'), 'jungle', 'has', 'plant'));
  assert.ok(has(one('Plants produce oxygen.'), 'plant', 'makes', 'oxygen'));
  assert.ok(has(one('Rain causes floods.'), 'rain', 'causes', 'flood'));
  assert.ok(has(one('A plant requires water.'), 'plant', 'needs', 'water'));
  assert.ok(has(one('The sun provides energy.'), 'sun', 'gives', 'energy'));
  assert.ok(has(one('A leaf is part of a plant.'), 'leaf', 'part-of', 'plant'));
});

test('extractFacts resolves pronouns to the study subject', () => {
  const f = one('It is a primate. It eats fruit.', 'Monkey');
  assert.ok(has(f, 'monkey', 'is-a', 'primate'));
  assert.ok(has(f, 'monkey', 'eats', 'fruit'));
});

test('extractFacts rejects negation, adjectives, unrelated, junk', () => {
  assert.strictEqual(one('Lemurs are not monkeys.').length, 0);
  assert.strictEqual(one('The fruit is variable in size.').length, 0);
  assert.strictEqual(one('Bananas are grown in many countries.').length, 0);
  assert.strictEqual(one('Cars need roads.').length, 0, 'neither endpoint known');
  assert.strictEqual(one('He is a man.').length, 0);
  assert.strictEqual(one('').length, 0);
});

test('mergeFacts keeps base graph intact and reinforces duplicates', () => {
  const D = freshData();
  const base = clone(D.graph);
  const g = D.graph;
  const facts = [
    { from: 'monkey', to: 'primate', rel: 'is-a', evidence: 'x', confidence: 0.5 },
    { from: 'monkey', to: 'banana', rel: 'is-a', evidence: 'conflict', confidence: 0.5 }
  ];
  const r1 = L.mergeFacts(g, facts, { title: 'Monkey', url: 'https://en.wikipedia.org/wiki/Monkey', now: 1 });
  assert.strictEqual(r1.addedEdges, 1);
  assert.ok(g.nodes.primate && g.nodes.primate.learned && g.nodes.primate.theme === 'learned');
  const e = KG.findEdge(g, 'monkey', 'primate');
  assert.strictEqual(e.source, 'wikipedia');
  assert.strictEqual(e.title, 'Monkey');
  const c1 = e.confidence;
  const r2 = L.mergeFacts(g, facts.slice(0, 1), { title: 'Monkey', now: 2 });
  assert.strictEqual(r2.reinforced, 1);
  assert.ok(e.confidence > c1);
  // base nodes and edges unchanged
  Object.keys(base.nodes).forEach(id => assert.deepStrictEqual(g.nodes[id], base.nodes[id]));
  base.edges.forEach((be, i) => assert.deepStrictEqual(g.edges[i], be));
  assert.strictEqual(KG.findEdge(g, 'monkey', 'banana').rel, 'eats');
});

test('layout stays in range without coincident nodes', () => {
  const D = freshData();
  const facts = [];
  for (let i = 0; i < 30; i++) facts.push({ from: 'monkey', to: 'thing' + String.fromCharCode(97 + i % 26) + i, rel: 'has', confidence: 0.5 });
  L.mergeFacts(D.graph, facts, { title: 'Monkey' });
  const pts = Object.values(D.graph.nodes);
  assert.ok(pts.length >= 45);
  const seen = new Set();
  pts.forEach(n => {
    assert.ok(n.x >= 0 && n.x <= 1 && n.y >= 0 && n.y <= 1);
    const k = n.x + ',' + n.y;
    assert.ok(!seen.has(k), 'coincident ' + k);
    seen.add(k);
  });
});

test('inference adds lower-confidence transitive is-a', () => {
  const D = freshData();
  L.mergeFacts(D.graph, [
    { from: 'banana', to: 'berry', rel: 'is-a', confidence: 0.6 },
    { from: 'berry', to: 'food', rel: 'is-a', confidence: 0.6 }
  ], {});
  const n = L.inferTransitive(D.graph);
  assert.ok(n >= 1);
  const e = KG.findEdge(D.graph, 'banana', 'food');
  assert.ok(e.inferred && e.confidence < 0.6);
  assert.strictEqual(L.inferTransitive(D.graph), 0, 'idempotent');
});

test('dedupe merges plural learned node into singular', () => {
  const D = freshData();
  D.graph.nodes.monkeys = { label: 'Monkeys', theme: 'learned', x: 0.5, y: 0.5, learned: true };
  D.graph.edges.push({ from: 'monkeys', to: 'tree', rel: 'has', learned: true, confidence: 0.5 });
  assert.strictEqual(L.dedupeNodes(D.graph), 1);
  assert.ok(!D.graph.nodes.monkeys);
  assert.ok(D.graph.edges.some(e => e.from === 'monkey' && e.to === 'tree' && e.learned));
});

test('prune removes weak or stale learned edges, never base edges', () => {
  const D = freshData();
  const baseEdges = D.graph.edges.length;
  L.mergeFacts(D.graph, [
    { from: 'monkey', to: 'weak', rel: 'has', confidence: 0.1 },
    { from: 'monkey', to: 'stale', rel: 'has', confidence: 0.5 },
    { from: 'monkey', to: 'good', rel: 'has', confidence: 0.5 }
  ], { now: 1000 });
  KG.findEdge(D.graph, 'monkey', 'good').seen = 3;
  KG.findEdge(D.graph, 'monkey', 'good').lastSeen = 1000;
  const ttl = 10;
  const removed = L.pruneLearned(D.graph, { now: 1000 + 100, ttlMs: ttl });
  assert.ok(removed >= 2);
  assert.ok(!D.graph.nodes.weak && !D.graph.nodes.stale);
  assert.ok(D.graph.nodes.good);
  assert.strictEqual(D.graph.edges.filter(e => !e.learned).length, baseEdges);
  assert.ok(D.graph.nodes.monkey);
});

test('cap keeps highest confidence learned nodes', () => {
  const D = freshData();
  const facts = [];
  for (let i = 0; i < 10; i++) facts.push({ from: 'monkey', to: 'item' + i, rel: 'has', confidence: 0.3 + i * 0.05 });
  L.mergeFacts(D.graph, facts, {});
  const dropped = L.capLearned(D.graph, 4);
  assert.strictEqual(dropped, 6);
  const left = Object.keys(D.graph.nodes).filter(id => D.graph.nodes[id].learned);
  assert.strictEqual(left.length, 4);
  assert.ok(D.graph.nodes.item9 && !D.graph.nodes.item0);
});

test('generateLevels yields solvable levels within budget', () => {
  const D = freshData();
  L.mergeFacts(D.graph, [
    { from: 'monkey', to: 'primate', rel: 'is-a', confidence: 0.6 },
    { from: 'primate', to: 'mammal', rel: 'is-a', confidence: 0.6 },
    { from: 'water', to: 'solvent', rel: 'is-a', confidence: 0.6 }
  ], {});
  const levels = L.generateLevels(D.graph, 5, D.levels.length + 1, D.levels);
  assert.ok(levels.length >= 1);
  levels.forEach(l => {
    const p = KG.shortestPath(D.graph, l.start, l.goal);
    assert.ok(p && KG.validatePath(D.graph, p, l.goal).valid);
    assert.ok(p.length >= 3 && p.length <= 5);
    assert.strictEqual(l.knowledge, p.length - 1 + 2);
    assert.ok(l.generated && l.title && l.baseSentence && l.hint && l.explain && l.tokens);
  });
});

test('save/load roundtrip and corrupt storage ignored', () => {
  const D = freshData();
  L.mergeFacts(D.graph, [{ from: 'monkey', to: 'primate', rel: 'is-a', confidence: 0.6 }], { title: 'Monkey' });
  const st = memStorage();
  assert.ok(L.save(D.graph, { Monkey: 5 }, st));
  const D2 = freshData();
  const r = L.load(D2.graph, st);
  assert.strictEqual(r.edges, 1);
  assert.deepStrictEqual(r.studied, { Monkey: 5 });
  assert.ok(KG.findEdge(D2.graph, 'monkey', 'primate'));
  for (const bad of ['not json{', '{"version":99}', '[]', 'null', JSON.stringify({ version: 1, nodes: { a: { label: 5 } }, edges: [{ from: 'x', to: 'y', rel: 'has' }] })]) {
    const D3 = freshData();
    const n = Object.keys(D3.graph.nodes).length, m = D3.graph.edges.length;
    assert.doesNotThrow(() => L.load(D3.graph, memStorage(bad)));
    assert.strictEqual(Object.keys(D3.graph.nodes).length, n);
    assert.strictEqual(D3.graph.edges.length, m);
  }
  assert.doesNotThrow(() => L.load(freshData().graph, null));
  L.reset(st);
  assert.strictEqual(st.getItem(L.STORAGE_KEY), null);
});

test('load never overwrites base nodes', () => {
  const D = freshData();
  const st = memStorage(JSON.stringify({ version: 1, studied: {},
    nodes: { monkey: { label: 'Hacked', x: 0, y: 0 } }, edges: [] }));
  L.load(D.graph, st);
  assert.strictEqual(D.graph.nodes.monkey.label, 'Monkey');
});

const page = (title, extract) => ({ query: { pages: { 1: { title, extract } } } });
const okFetch = body => () => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

test('fetchSummary parses stubbed Wikipedia response', async () => {
  let url = '';
  const r = await L.fetchSummary('Monkey', u => { url = u; return okFetch(page('Monkey', 'Hello.'))(); });
  assert.ok(url.includes('titles=Monkey') && url.includes('origin=*') && url.includes('explaintext=1'));
  assert.strictEqual(r.text, 'Hello.');
  assert.strictEqual(r.url, 'https://en.wikipedia.org/wiki/Monkey');
});

test('fetchSummary fails gracefully', async () => {
  assert.strictEqual(await L.fetchSummary('X', () => Promise.reject(new Error('offline'))), null);
  assert.strictEqual(await L.fetchSummary('X', () => { throw new Error('sync'); }), null);
  assert.strictEqual(await L.fetchSummary('X', () => Promise.resolve({ ok: false })), null);
  assert.strictEqual(await L.fetchSummary('X', okFetch({ query: { pages: { '-1': { title: 'X', missing: '' } } } })), null);
  assert.strictEqual(await L.fetchSummary('X', () => Promise.resolve({ ok: true, json: () => Promise.reject(new Error('bad json')) })), null);
  assert.strictEqual(await L.fetchSummary('X', () => new Promise(() => {}), { timeoutMs: 20 }), null);
  assert.strictEqual(await L.fetchSummary('', okFetch({})), null);
});

test('study merges facts from stub fetch and survives failures', async () => {
  const D = freshData();
  const studied = {};
  const f = u => {
    if (u.includes('titles=Monkey')) return okFetch(page('Monkey', 'Monkeys eat bananas. A monkey is a primate. Monkeys live in jungles.'))();
    return Promise.reject(new Error('offline'));
  };
  const r = await L.study(D.graph, ['Monkey', 'Banana'], studied, { fetchFn: f, now: 5 });
  assert.strictEqual(r.pages, 1);
  assert.strictEqual(r.failed, 1);
  assert.ok(studied.Monkey);
  assert.ok(KG.findEdge(D.graph, 'monkey', 'primate'));
  const off = await L.study(freshData().graph, ['A', 'B', 'C', 'D'], {}, { fetchFn: () => Promise.reject(new Error('x')) });
  assert.strictEqual(off.pages, 0);
  assert.strictEqual(off.failed, 2, 'gives up after repeated failures');
});

test('nextTitles prefers base labels then learned, skipping studied', () => {
  const D = freshData();
  L.mergeFacts(D.graph, [{ from: 'monkey', to: 'primate', rel: 'is-a', confidence: 0.6 }], {});
  const t = L.nextTitles(D.graph, { Monkey: Date.now() }, 100);
  assert.ok(!t.includes('Monkey'));
  assert.strictEqual(t[t.length - 1], 'Primate');
});
