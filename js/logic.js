(function (root) {
  'use strict';
  var TEMPLATES = {
    'is-a': '{a} is a kind of {b}',
    'part-of': '{a} is part of {b}',
    'causes': '{a} causes {b}',
    'eats': '{a} eats {b}',
    'lives-in': '{a} lives in {b}',
    'has': '{a} has {b}',
    'makes': '{a} makes {b}',
    'needs': '{a} needs {b}',
    'gives': '{a} gives {b}',
    'related': '{a} is loosely related to {b}'
  };

  function findEdge(graph, from, to) {
    for (var i = 0; i < graph.edges.length; i++) {
      var e = graph.edges[i];
      if (e.from === from && e.to === to) return e;
    }
    return null;
  }

  function neighbors(graph, node) {
    return graph.edges.filter(function (e) { return e.from === node; });
  }

  function validatePath(graph, path, goal) {
    if (!path || path.length === 0) return { valid: false, reason: 'empty path' };
    for (var i = 0; i < path.length; i++) {
      if (!graph.nodes[path[i]]) return { valid: false, reason: 'unknown node ' + path[i] };
    }
    for (var j = 0; j < path.length - 1; j++) {
      if (!findEdge(graph, path[j], path[j + 1])) {
        return { valid: false, reason: 'no edge ' + path[j] + ' -> ' + path[j + 1] };
      }
    }
    if (path[path.length - 1] !== goal) return { valid: false, reason: 'path does not reach goal' };
    return { valid: true, reason: 'ok' };
  }

  function shortestPath(graph, start, goal) {
    var prev = {}, seen = {}, queue = [start];
    seen[start] = true;
    while (queue.length) {
      var n = queue.shift();
      if (n === goal) {
        var p = [n];
        while (prev[p[0]] !== undefined) p.unshift(prev[p[0]]);
        return p;
      }
      neighbors(graph, n).forEach(function (e) {
        if (!seen[e.to]) { seen[e.to] = true; prev[e.to] = n; queue.push(e.to); }
      });
    }
    return null;
  }

  // path = array of nodes; optimalLength = number of edges in best path
  function scorePath(path, optimalLength, knowledgeSpent) {
    var steps = Math.max(0, path.length - 1);
    var extra = Math.max(0, steps - optimalLength);
    var score = 100 - extra * 15 - knowledgeSpent * 2 + (extra === 0 ? 50 : 0);
    return Math.max(0, score);
  }

  function label(graph, id) {
    return graph.nodes[id] ? graph.nodes[id].label.toLowerCase() : id;
  }

  function edgeClause(graph, from, to) {
    var e = findEdge(graph, from, to);
    var t = TEMPLATES[e ? e.rel : 'related'] || TEMPLATES.related;
    return t.replace('{a}', label(graph, from)).replace('{b}', label(graph, to));
  }

  function buildSentence(path, graph) {
    if (!path || path.length < 2) return '';
    var parts = [];
    for (var i = 0; i < path.length - 1; i++) parts.push(edgeClause(graph, path[i], path[i + 1]));
    var s = parts.join(', and ');
    return s.charAt(0).toUpperCase() + s.slice(1) + '.';
  }

  var api = {
    TEMPLATES: TEMPLATES, findEdge: findEdge, neighbors: neighbors,
    validatePath: validatePath, shortestPath: shortestPath, scorePath: scorePath,
    buildSentence: buildSentence, edgeClause: edgeClause
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.KG = api;
})(typeof window !== 'undefined' ? window : globalThis);
