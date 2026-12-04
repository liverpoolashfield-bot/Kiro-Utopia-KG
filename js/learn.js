(function (root) {
  'use strict';
  var KG = (typeof require === 'function' && typeof module !== 'undefined') ? require('./logic.js') : root.KG;

  var STORAGE_KEY = 'kg-learned-v1';
  var VERSION = 1;
  var API = 'https://en.wikipedia.org/w/api.php';
  var DAY = 24 * 3600 * 1000;
  var STUDY_TTL = 7 * DAY, MISSING_TTL = 1 * DAY;
  var DEFAULTS = { minConfidence: 0.3, ttlMs: 30 * DAY, maxLearnedNodes: 40, maxFactsPerPage: 6 };

  function words(s) { return s.split(/\s+/).filter(Boolean); }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function set(str) { var o = Object.create(null); str.split(' ').forEach(function (w) { o[w] = true; }); return o; }

  var DETERMINERS = set('a an the some many most several various other its their his her this these those both all each any one two three');
  var BOUNDARY = set('that which who whose where when while and or but of in on at by for with from to as than into such also including because since if so during through using used called known between among across about over under');
  var PRONOUNS = set('it they he she we you i this that these those there which who what them its their his her one');
  var GENERIC = set('proportion amount majority portion component piece section kind type form sort species variety member group class name number part thing things way term family genus order lot set example use area many other some one case result process system type types type');
  var ADJ = set('grown known found seen shown taken given made transparent colorless clear solid liquid main excellent large small big little common many several various different similar same other new old early late high low long short good great important main major minor primary natural general often usually typically mostly mainly generally also not able known native widespread popular available possible')
  ;

  function singular(w) {
    if (w.length <= 3) return w;
    if (/ies$/.test(w) && w.length > 4) return w.slice(0, -3) + 'y';
    if (/(ss|us|is)$/.test(w)) return w;
    if (/(ses|xes|ches|shes)$/.test(w)) return w.slice(0, -2);
    if (/s$/.test(w)) return w.slice(0, -1);
    return w;
  }

  // Returns a canonical lowercase label for a noun phrase, or null if unusable.
  // knownLabels is an optional set (object) of lowercase labels.
  // strict: the whole phrase must be a noun phrase (no boundary word, no comma), used for subjects.
  function normalizeLabel(phrase, knownLabels, strict) {
    if (!phrase) return null;
    if (strict && /,/.test(phrase)) return null;
    var known = knownLabels || Object.create(null);
    var segs = String(phrase).toLowerCase().split(',');
    if (!strict && segs.length > 1) {
      // "an elongated, edible fruit": retry past an adjective-only first segment
      var first = normalizeLabel(segs[0], knownLabels, false);
      if (!first && segs[0].trim() && !BOUNDARY[words(segs[0])[words(segs[0]).length - 1]]) {
        var rest = segs.slice(1).join(',');
        if (words(segs[0]).length <= 2) return normalizeLabel(segs[0] + ' ' + rest, knownLabels, false);
      }
      return first;
    }
    var seg = segs[0].replace(/[^a-z\s'-]/g, ' ');
    var ws = words(seg), out = [], i = 0;
    while (i < ws.length && DETERMINERS[ws[i]]) i++;
    for (; i < ws.length; i++) {
      if (BOUNDARY[ws[i]]) { if (strict) return null; break; }
      out.push(ws[i]);
    }
    if (!out.length || out.length > (strict ? 3 : 4)) return null;
    var head = out[out.length - 1];
    var sing = singular(head);
    if (out.length > 1) {
      var two = out[out.length - 2] + ' ' + sing;
      if (has(known, two)) return two;
    }
    if (has(known, sing)) return sing;
    if (head.length < 3 || PRONOUNS[head] || GENERIC[head] || GENERIC[sing] || ADJ[head]) return null;
    if (/(ed|ing|ly|est|ous|ful|ive|able|ible|less)$/.test(head)) return null;
    if (/^[-']|[-']$/.test(head)) return null;
    return sing;
  }

  function lastNpWord(phrase) {
    var ws = words(phrase.split(',')[0].replace(/[^a-z\s'-]/g, ' ')), last = '';
    for (var i = 0; i < ws.length; i++) {
      if (DETERMINERS[ws[i]] && !last) continue;
      if (BOUNDARY[ws[i]]) break;
      last = ws[i];
    }
    return last;
  }

  var PATTERNS = [
    ['part-of', /\b(?:is|are|was|were) (?:a |an |the )?(?:part|component|member|piece|section) of\b|\bbelongs? to\b/],
    ['eats', /\b(?:eats?|feeds? on|consumes?|preys? on)\b/],
    ['lives-in', /\b(?:lives? in|inhabits?|(?:is|are) found in|dwells? in|(?:is|are) native to)\b/],
    ['has', /\b(?:has|have|consists? of|contains?|(?:is|are) composed of|comprises?|includes?)\b/],
    ['makes', /\b(?:produces?|makes?|creates?|generates?)\b/],
    ['causes', /\b(?:causes?|leads? to|results? in)\b/],
    ['needs', /\b(?:requires?|needs?|depends? on)\b/],
    ['gives', /\b(?:provides?|gives?|supplies|releases?)\b/],
    ['is-a', /\b(?:is|are|was|were) (?:(?:a|an|the) )?/]
  ];

  function splitSentences(text) {
    var t = String(text || '').replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ');
    return t.split(/(?<=[.!?])\s+(?=[A-Z])/).map(function (x) { return x.trim(); }).filter(Boolean);
  }

  function knownSet(knownLabels) {
    var o = Object.create(null);
    (knownLabels || []).forEach(function (l) { o[String(l).toLowerCase()] = true; });
    return o;
  }

  // text: plain extract. knownLabels: array of node labels. opts.subject: topic used for pronouns.
  function extractFacts(text, knownLabels, opts) {
    opts = opts || {};
    var known = knownSet(knownLabels);
    var subjectLabel = opts.subject ? normalizeLabel(opts.subject, known) : null;
    var max = opts.max || DEFAULTS.maxFactsPerPage;
    var facts = [], seen = Object.create(null);
    splitSentences(text).forEach(function (sent) {
      if (facts.length >= max || sent.length > 300) return;
      var low = sent.toLowerCase().replace(/[.!?]+$/, '');
      var best = null;
      PATTERNS.forEach(function (p) {
        var m = p[1].exec(low);
        if (m && (!best || m.index < best.index)) best = { rel: p[0], index: m.index, end: m.index + m[0].length };
      });
      if (!best) return;
      if (/\b(?:not|no|never|neither|nor|unlike|cannot)\b/.test(low)) return;
      var subjText = low.slice(0, best.index).trim();
      var objText = low.slice(best.end).trim();
      if (!subjText || !objText) return;
      objText = objText.replace(/^(?:a |an |the )?(?:kind|type|form|sort|species|variety|member|group|class) of /, '');
      if (best.rel === 'is-a' && !/\b(?:a|an|the)\b $/.test(low.slice(0, best.end)) && !/s$/.test(lastNpWord(objText))) return;
      if (/^(?:been|be|become|becomes|also)\b/.test(objText)) return;
      var subj = PRONOUNS[subjText] ? subjectLabel : normalizeLabel(subjText, known, true);
      var obj = normalizeLabel(objText, known);
      if (!subj || !obj || subj === obj) return;
      if (!(known[subj] || known[obj] || subj === subjectLabel || obj === subjectLabel)) return;
      var key = subj + '|' + best.rel + '|' + obj;
      if (seen[key]) return;
      seen[key] = true;
      facts.push({ from: subj, to: obj, rel: best.rel, evidence: sent.slice(0, 200),
        confidence: (known[subj] && known[obj]) ? 0.6 : 0.5 });
    });
    return facts;
  }

  // ---- Wikipedia fetching ----
  // Resolves to a page object, or null. When opts.status is an object, status.missing is set to true
  // if the request succeeded but the page does not exist (as opposed to a network failure).
  function fetchSummary(title, fetchFn, opts) {
    opts = opts || {};
    var status = opts.status || {};
    var f = fetchFn || (typeof fetch === 'function' ? fetch : null);
    if (!f || !title) return Promise.resolve(null);
    var url = API + '?action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&format=json&origin=*&titles=' +
      encodeURIComponent(title);
    var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = null;
    var timeout = new Promise(function (resolve) {
      timer = setTimeout(function () { if (ctl) ctl.abort(); resolve(null); }, opts.timeoutMs || 8000);
    });
    var work = Promise.resolve().then(function () {
      return f(url, ctl ? { signal: ctl.signal } : undefined);
    }).then(function (res) {
      if (!res || res.ok === false) return null;
      return res.json();
    }).then(function (json) {
      if (!json || !json.query || !json.query.pages) return null;
      var pages = json.query.pages;
      var k = Object.keys(pages)[0];
      var p = pages[k];
      if (!p || p.missing !== undefined) { status.missing = true; return null; }
      if (typeof p.extract !== 'string' || !p.extract) return null;
      return { title: p.title || title, text: p.extract,
        url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(String(p.title || title).replace(/ /g, '_')) };
    }).catch(function () { return null; });
    return Promise.race([work, timeout]).then(function (r) { clearTimeout(timer); return r; });
  }

  // ---- graph helpers ----
  function slug(label) { return label.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); }

  function findNodeByLabel(graph, label) {
    var ids = Object.keys(graph.nodes);
    for (var i = 0; i < ids.length; i++) {
      if (graph.nodes[ids[i]].label.toLowerCase() === label) return ids[i];
    }
    return null;
  }

  function nodeLabels(graph) {
    return Object.keys(graph.nodes).map(function (id) { return graph.nodes[id].label.toLowerCase(); });
  }

  function titleCase(label) { return label.replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }); }

  // Pick a free position in 0..1 near the anchor with no overlap with existing nodes.
  function layoutPosition(graph, anchorId) {
    var pts = Object.keys(graph.nodes).map(function (id) { return graph.nodes[id]; });
    var anchor = anchorId && graph.nodes[anchorId] ? graph.nodes[anchorId] : { x: 0.5, y: 0.5 };
    function dist(ax, ay, bx, by) { return Math.hypot((ax - bx) * 9, (ay - by) * 5); }
    var best = null, bestScore = -Infinity;
    for (var xi = 0; xi < 17; xi++) {
      for (var yi = 0; yi < 13; yi++) {
        var x = 0.04 + xi * 0.0575, y = 0.06 + yi * 0.0733;
        var md = Infinity;
        for (var i = 0; i < pts.length; i++) md = Math.min(md, dist(x, y, pts[i].x, pts[i].y));
        var da = dist(x, y, anchor.x, anchor.y);
        // need clearance, then prefer closeness to the anchor
        var score = (md >= 0.7 ? 1000 - da : md);
        if (score > bestScore) { bestScore = score; best = { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 }; }
      }
    }
    return best;
  }

  function ensureNode(graph, label, anchorId) {
    var id = findNodeByLabel(graph, label);
    if (id) return id;
    id = slug(label);
    if (!id) return null;
    while (graph.nodes[id]) id += '_';
    var p = layoutPosition(graph, anchorId);
    graph.nodes[id] = { label: titleCase(label), theme: 'learned', x: p.x, y: p.y, learned: true };
    return id;
  }

  // Adds facts to the live graph. Never modifies or removes hand-authored nodes/edges.
  function mergeFacts(graph, facts, meta) {
    meta = meta || {};
    var now = meta.now || Date.now();
    var res = { addedNodes: 0, addedEdges: 0, reinforced: 0 };
    (facts || []).forEach(function (f) {
      if (!f || !KG.TEMPLATES[f.rel] || f.rel === 'related') return;
      var before = Object.keys(graph.nodes).length;
      var a = findNodeByLabel(graph, f.from), b = findNodeByLabel(graph, f.to);
      var seedId = meta.title ? findNodeByLabel(graph, String(meta.title).toLowerCase()) : null;
      var fromId = a || ensureNode(graph, f.from, b || seedId);
      var toId = b || ensureNode(graph, f.to, fromId);
      if (!fromId || !toId || fromId === toId) return;
      res.addedNodes += Object.keys(graph.nodes).length - before;
      var e = KG.findEdge(graph, fromId, toId);
      if (e) {
        if (e.learned && e.rel === f.rel) {
          e.confidence = Math.min(0.95, e.confidence + (1 - e.confidence) * 0.4);
          e.seen = (e.seen || 1) + 1; e.lastSeen = now;
          if (e.inferred) { e.inferred = false; }
          res.reinforced++;
        }
        return;
      }
      graph.edges.push({ from: fromId, to: toId, rel: f.rel, learned: true, source: meta.source || 'wikipedia',
        title: meta.title || '', url: meta.url || '', confidence: f.confidence || 0.5,
        evidence: f.evidence || '', learnedAt: now, lastSeen: now, seen: 1 });
      res.addedEdges++;
    });
    return res;
  }

  // ---- self-improvement ----
  // (a) merge learned nodes that are plural/duplicate forms of another node
  function dedupeNodes(graph) {
    var merged = 0;
    Object.keys(graph.nodes).forEach(function (id) {
      var n = graph.nodes[id];
      if (!n || !n.learned) return;
      var low = n.label.toLowerCase();
      var target = null;
      Object.keys(graph.nodes).forEach(function (oid) {
        if (oid === id || target) return;
        var ol = graph.nodes[oid].label.toLowerCase();
        if (ol !== low && (singular(low) === ol || singular(ol) === low) && !graph.nodes[oid].learned) target = oid;
        else if (ol !== low && graph.nodes[oid].learned && singular(low) === ol) target = oid;
      });
      if (!target) return;
      graph.edges.forEach(function (e) { if (e.from === id) e.from = target; if (e.to === id) e.to = target; });
      delete graph.nodes[id];
      merged++;
    });
    if (merged) {
      var seen = {};
      graph.edges = graph.edges.filter(function (e) {
        if (e.from === e.to) return false;
        var k = e.from + '>' + e.to;
        if (seen[k]) return false;
        seen[k] = true; return true;
      });
    }
    return merged;
  }

  function edgeConf(e) { return e.learned ? (e.confidence || 0) : 1; }

  // (b) transitive closure for is-a and part-of, marked inferred with lower confidence
  function inferTransitive(graph, now) {
    now = now || Date.now();
    var added = 0, byFrom = {};
    graph.edges.forEach(function (e) { if (!e.inferred) (byFrom[e.from] = byFrom[e.from] || []).push(e); });
    var snapshot = graph.edges.filter(function (e) { return !e.inferred; });
    snapshot.forEach(function (e1) {
      if (e1.rel !== 'is-a' && e1.rel !== 'part-of') return;
      (byFrom[e1.to] || []).forEach(function (e2) {
        if (e2.rel !== e1.rel || e2.to === e1.from) return;
        if (!e1.learned && !e2.learned) return;
        if (KG.findEdge(graph, e1.from, e2.to)) return;
        graph.edges.push({ from: e1.from, to: e2.to, rel: e1.rel, learned: true, inferred: true,
          source: 'inference', title: '', url: '', confidence: Math.min(edgeConf(e1), edgeConf(e2)) * 0.6,
          evidence: 'inferred from ' + e1.from + ' > ' + e1.to + ' > ' + e2.to, learnedAt: now, lastSeen: now, seen: 1 });
        added++;
      });
    });
    return added;
  }

  function removeOrphans(graph) {
    var used = {};
    graph.edges.forEach(function (e) { used[e.from] = true; used[e.to] = true; });
    Object.keys(graph.nodes).forEach(function (id) {
      if (graph.nodes[id].learned && !used[id]) delete graph.nodes[id];
    });
  }

  // (c) drop weak or stale learned edges (never base edges)
  function pruneLearned(graph, opts) {
    opts = opts || {};
    var o = { minConfidence: opts.minConfidence !== undefined ? opts.minConfidence : DEFAULTS.minConfidence,
      ttlMs: opts.ttlMs || DEFAULTS.ttlMs, now: opts.now || Date.now() };
    var before = graph.edges.length;
    graph.edges = graph.edges.filter(function (e) {
      if (!e.learned) return true;
      if ((e.confidence || 0) < o.minConfidence) return false;
      if (o.now - (e.lastSeen || e.learnedAt || 0) > o.ttlMs && (e.seen || 1) < 2) return false;
      return true;
    });
    removeOrphans(graph);
    return before - graph.edges.length;
  }

  // (d) keep only the best-supported learned nodes
  function capLearned(graph, max) {
    max = max || DEFAULTS.maxLearnedNodes;
    var ids = Object.keys(graph.nodes).filter(function (id) { return graph.nodes[id].learned; });
    if (ids.length <= max) return 0;
    var score = {};
    ids.forEach(function (id) { score[id] = 0; });
    graph.edges.forEach(function (e) {
      if (!e.learned) return;
      [e.from, e.to].forEach(function (id) {
        if (score[id] !== undefined) score[id] += (e.confidence || 0) + (e.seen || 1) * 0.01;
      });
    });
    ids.sort(function (a, b) { return score[b] - score[a] || (a < b ? -1 : 1); });
    var drop = {};
    ids.slice(max).forEach(function (id) { drop[id] = true; delete graph.nodes[id]; });
    graph.edges = graph.edges.filter(function (e) { return !drop[e.from] && !drop[e.to]; });
    removeOrphans(graph);
    return ids.length - max;
  }

  // Full self-improvement pass.
  function improve(graph, opts) {
    opts = opts || {};
    var r = {};
    r.merged = dedupeNodes(graph);
    graph.edges = graph.edges.filter(function (e) { return !e.inferred; });
    r.pruned = pruneLearned(graph, opts);
    r.capped = capLearned(graph, opts.maxLearnedNodes);
    r.inferred = inferTransitive(graph, opts.now);
    return r;
  }

  // (e) build solvable levels from paths that involve learned knowledge
  function generateLevels(graph, count, startId, skip) {
    var levels = [], used = {}, skipSet = {};
    (skip || []).forEach(function (l) { skipSet[l.start + '>' + l.goal] = true; });
    var ids = Object.keys(graph.nodes).sort();
    var cands = [];
    ids.forEach(function (s) {
      ids.forEach(function (g) {
        if (s === g || skipSet[s + '>' + g]) return;
        var p = KG.shortestPath(graph, s, g);
        if (!p || p.length < 3 || p.length > 5) return;
        var learnedSteps = 0;
        for (var i = 0; i < p.length - 1; i++) {
          var e = KG.findEdge(graph, p[i], p[i + 1]);
          if (e && e.learned) learnedSteps++;
        }
        if (!learnedSteps) return;
        cands.push({ s: s, g: g, p: p, score: learnedSteps * 10 - Math.abs(p.length - 4) });
      });
    });
    cands.sort(function (a, b) { return b.score - a.score || (a.s + a.g < b.s + b.g ? -1 : 1); });
    for (var i = 0; i < cands.length && levels.length < count; i++) {
      var c = cands[i];
      if (used[c.g] || used[c.s + '>' + c.g]) continue;
      used[c.g] = true;
      var opt = c.p.length - 1;
      var sl = graph.nodes[c.s].label, gl = graph.nodes[c.g].label;
      var mid = c.p[1];
      var tokens = {};
      if (mid !== c.g) tokens[mid] = 1;
      levels.push({
        id: (startId || 1) + levels.length, generated: true,
        title: 'Studied: ' + sl + ' to ' + gl, start: c.s, goal: c.g, knowledge: opt + 2, tokens: tokens,
        baseSentence: sl + ' and ' + gl.toLowerCase() + ' seem unrelated.',
        hint: 'Think about what ' + sl.toLowerCase() + ' is linked to first.',
        explain: 'This chain was built from knowledge studied on Wikipedia: ' + KG.buildSentence(c.p, graph)
      });
    }
    return levels;
  }

  // Keeps only levels whose nodes exist and whose goal is reachable in the given graph.
  function validLevels(graph, levels) {
    return (levels || []).filter(function (l) {
      if (!l || !graph.nodes[l.start] || !graph.nodes[l.goal]) return false;
      if (Object.keys(l.tokens || {}).some(function (id) { return !graph.nodes[id]; })) return false;
      return !!KG.shortestPath(graph, l.start, l.goal);
    });
  }

  function cloneGraph(graph) {
    return { nodes: JSON.parse(JSON.stringify(graph.nodes)), edges: JSON.parse(JSON.stringify(graph.edges)) };
  }

  // ---- persistence ----
  function getStorage(storage) {
    if (storage) return storage;
    try { if (typeof localStorage !== 'undefined') return localStorage; } catch (e) { /* ignore */ }
    return null;
  }

  function serialize(graph, studied) {
    var nodes = {}, edges = [];
    Object.keys(graph.nodes).forEach(function (id) { if (graph.nodes[id].learned) nodes[id] = graph.nodes[id]; });
    graph.edges.forEach(function (e) { if (e.learned && !e.inferred) edges.push(e); });
    return { version: VERSION, nodes: nodes, edges: edges, studied: studied || {} };
  }

  function save(graph, studied, storage) {
    var st = getStorage(storage);
    if (!st) return false;
    try { st.setItem(STORAGE_KEY, JSON.stringify(serialize(graph, studied))); return true; } catch (e) { return false; }
  }

  function isNum01(v) { return typeof v === 'number' && v >= 0 && v <= 1; }

  // Reads stored knowledge into the graph. Returns {nodes, edges, studied}; corrupt data is ignored.
  function load(graph, storage) {
    var out = { nodes: 0, edges: 0, studied: {} };
    var st = getStorage(storage);
    if (!st) return out;
    var data;
    try { data = JSON.parse(st.getItem(STORAGE_KEY)); } catch (e) { return out; }
    if (!data || data.version !== VERSION || typeof data.nodes !== 'object' || !data.nodes || !Array.isArray(data.edges)) return out;
    var added = {};
    Object.keys(data.nodes).forEach(function (id) {
      var n = data.nodes[id];
      if (graph.nodes[id] || !n || typeof n.label !== 'string' || !n.label || n.label.length > 40) return;
      if (!isNum01(n.x) || !isNum01(n.y)) return;
      graph.nodes[id] = { label: n.label, theme: 'learned', x: n.x, y: n.y, learned: true };
      added[id] = true; out.nodes++;
    });
    data.edges.forEach(function (e) {
      if (!e || !graph.nodes[e.from] || !graph.nodes[e.to] || !KG.TEMPLATES[e.rel] || e.rel === 'related') return;
      if (!graph.nodes[e.from].learned && !graph.nodes[e.to].learned) return;
      if (KG.findEdge(graph, e.from, e.to)) return;
      graph.edges.push({ from: e.from, to: e.to, rel: e.rel, learned: true, source: 'wikipedia',
        title: String(e.title || '').slice(0, 100), url: /^https:\/\/en\.wikipedia\.org\//.test(e.url || '') ? e.url : '',
        confidence: typeof e.confidence === 'number' ? Math.max(0, Math.min(1, e.confidence)) : 0.5,
        evidence: String(e.evidence || '').slice(0, 200), learnedAt: +e.learnedAt || 0,
        lastSeen: +e.lastSeen || +e.learnedAt || 0, seen: +e.seen || 1 });
      out.edges++;
    });
    if (data.studied && typeof data.studied === 'object') {
      Object.keys(data.studied).forEach(function (k) { if (typeof data.studied[k] === 'number') out.studied[k] = data.studied[k]; });
    }
    removeOrphans(graph);
    return out;
  }

  function reset(storage) {
    var st = getStorage(storage);
    try { if (st) st.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
  }

  // ---- study loop ----
  // Titles to study next: base node labels first, then learned labels by confidence.
  function nextTitles(graph, studied, limit, now) {
    now = now || Date.now();
    studied = studied || {};
    var base = [], learned = [];
    Object.keys(graph.nodes).forEach(function (id) {
      var n = graph.nodes[id];
      (n.learned ? learned : base).push(n.label);
    });
    var conf = {};
    graph.edges.forEach(function (e) {
      if (!e.learned) return;
      [e.from, e.to].forEach(function (id) { conf[id] = Math.max(conf[id] || 0, e.confidence || 0); });
    });
    learned.sort();
    var pool = base.concat(learned).filter(function (t) { return !has(studied, t) || now - studied[t] > STUDY_TTL; });
    return pool.slice(0, limit);
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // Studies the given titles one by one. opts: fetchFn, delayMs, now, onPage(result).
  function study(graph, titles, studied, opts) {
    opts = opts || {};
    var total = { pages: 0, facts: 0, addedEdges: 0, addedNodes: 0, reinforced: 0, failed: 0, missing: 0 };
    var chain = Promise.resolve(), streak = 0, status = {};
    titles.forEach(function (t, i) {
      chain = chain.then(function () {
        if (streak >= 2) return 'stop'; // offline or rate limited: give up for this session
        return (i && opts.delayMs ? sleep(opts.delayMs) : null);
      }).then(function (stop) {
        if (stop === 'stop') return { stopped: true };
        status = {};
        return fetchSummary(t, opts.fetchFn, { timeoutMs: opts.timeoutMs, status: status });
      }).then(function (page) {
        if (page && page.stopped) return;
        if (!page && status.missing) {
          // The request worked but there is no such page: retry after MISSING_TTL, not an offline signal.
          studied[t] = (opts.now || Date.now()) - (STUDY_TTL - MISSING_TTL);
          total.missing++;
          return;
        }
        if (!page) { total.failed++; streak++; return; }
        streak = 0;
        studied[t] = opts.now || Date.now();
        var facts = extractFacts(page.text, nodeLabels(graph), { subject: page.title });
        var r = mergeFacts(graph, facts, { title: page.title, url: page.url, source: 'wikipedia', now: opts.now });
        total.pages++; total.facts += facts.length;
        total.addedEdges += r.addedEdges; total.addedNodes += r.addedNodes; total.reinforced += r.reinforced;
        if (opts.onPage) opts.onPage(total);
      }).catch(function () { total.failed++; });
    });
    return chain.then(function () {
      improve(graph, { now: opts.now });
      return total;
    });
  }

  var api = {
    STORAGE_KEY: STORAGE_KEY, DEFAULTS: DEFAULTS, singular: singular, normalizeLabel: normalizeLabel,
    splitSentences: splitSentences, extractFacts: extractFacts, fetchSummary: fetchSummary,
    layoutPosition: layoutPosition, mergeFacts: mergeFacts, dedupeNodes: dedupeNodes,
    inferTransitive: inferTransitive, pruneLearned: pruneLearned, capLearned: capLearned,
    improve: improve, generateLevels: generateLevels, serialize: serialize, save: save, load: load,
    reset: reset, validLevels: validLevels, cloneGraph: cloneGraph, nextTitles: nextTitles, study: study
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.KGLEARN = api;
})(typeof window !== 'undefined' ? window : globalThis);
