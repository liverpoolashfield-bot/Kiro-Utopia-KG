'use strict';
// Pure team-play room state machine. No I/O: the caller passes the clock via `now` arguments.
// The server is authoritative: every move is validated against the hand-made graph.
var crypto = require('node:crypto');
var KG = require('../js/logic.js');
var KGDATA = require('../js/data.js');

var LIMITS = {
  maxPlayers: 8, maxRooms: 100, nameMax: 16, voteMs: 5000,
  rateWindowMs: 5000, rateMax: 30,
  idleRoomMs: 30 * 60 * 1000, staleConnectedMs: 45000, dropPlayerMs: 60000, boardMax: 10
};
// Okabe-Ito colorblind-safe palette, each paired with a distinct shape and initial marker.
var PALETTE = ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#999999'];
var SHAPES = ['circle', 'square', 'triangle', 'diamond', 'hex', 'plus', 'star', 'cross'];
var REACTIONS = ['Nice!', 'Hmm...', 'Wow!', 'This way!', 'Oops', 'Go go go!'];
var CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O to avoid confusion with 1 and 0

// Team play uses the authored levels only, on the hand-made graph without learned edges.
var GRAPH = { nodes: KGDATA.graph.nodes, edges: KGDATA.graph.edges.filter(function (e) { return !e.learned; }) };
var LEVELS = KGDATA.levels.filter(function (l) { return !l.generated; });

function sanitizeName(raw, fallback) {
  var s = typeof raw === 'string' ? raw : '';
  s = s.normalize('NFKC').replace(/[^\p{L}\p{N} _-]/gu, '').replace(/\s+/g, ' ').trim();
  s = Array.from(s).slice(0, LIMITS.nameMax).join('').trim();
  return s || fallback || 'Player';
}

function defaultRng(n) { return crypto.randomInt(n); }

function createStore(opts) {
  opts = opts || {};
  var rng = opts.rng || defaultRng;
  var rooms = new Map();
  var store = { rooms: rooms, LIMITS: LIMITS };

  function err(msg) { return { error: msg }; }

  function newCode() {
    for (var tries = 0; tries < 50; tries++) {
      var c = '';
      for (var i = 0; i < 4; i++) c += CODE_ALPHABET.charAt(rng(CODE_ALPHABET.length));
      if (!rooms.has(c)) return c;
    }
    return null;
  }

  function addPlayer(room, name, now) {
    var used = {};
    room.players.forEach(function (p) { used[p.slot] = true; });
    var slot = 0;
    while (used[slot]) slot++;
    room.seq += 1;
    var p = {
      id: 'p' + room.seq, token: crypto.randomBytes(16).toString('hex'),
      name: sanitizeName(name, 'Player ' + room.seq), slot: slot, color: PALETTE[slot], shape: SHAPES[slot],
      ready: false, connected: true, hover: null, lastSeen: now, hits: []
    };
    room.players.push(p);
    return p;
  }

  function bump(room, now) { room.version += 1; room.lastActive = now; }

  store.createRoom = function (name, now) {
    if (rooms.size >= LIMITS.maxRooms) return err('Server is full, try again later');
    var code = newCode();
    if (!code) return err('Could not allocate a room code');
    var room = {
      code: code, phase: 'lobby', players: [], seq: 0, host: null, levelIdx: 0, round: 0,
      path: [], knowledge: 0, collected: {}, spent: 0, votes: {}, deadline: 0, result: null,
      board: [], reactions: [], rseq: 0, version: 1, lastActive: now, created: now
    };
    var p = addPlayer(room, name, now);
    room.host = p.id;
    rooms.set(code, room);
    return { room: room, player: p };
  };

  function getRoom(code) {
    return rooms.get(String(code || '').toUpperCase().slice(0, 4)) || null;
  }
  store.getRoom = getRoom;

  store.join = function (code, name, now) {
    var room = getRoom(code);
    if (!room) return err('No such room');
    if (room.players.length >= LIMITS.maxPlayers) return err('Room is full');
    var p = addPlayer(room, name, now);
    bump(room, now);
    return { room: room, player: p };
  };

  // Look up a player and verify the token in constant time. Also applies the per-player rate limit.
  store.auth = function (code, pid, token, now, noRate) {
    var room = getRoom(code);
    if (!room) return err('No such room');
    var p = room.players.filter(function (x) { return x.id === pid; })[0];
    if (!p || typeof token !== 'string') return err('Not in this room');
    var a = Buffer.from(token), b = Buffer.from(p.token);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return err('Not in this room');
    p.lastSeen = now;
    if (!noRate) {
      p.hits = p.hits.filter(function (t) { return now - t < LIMITS.rateWindowMs; });
      if (p.hits.length >= LIMITS.rateMax) return err('Slow down');
      p.hits.push(now);
    }
    return { room: room, player: p };
  };

  function connectedPlayers(room) { return room.players.filter(function (p) { return p.connected; }); }

  function level(room) { return LEVELS[room.levelIdx]; }

  function clearVotes(room) { room.votes = {}; room.deadline = 0; }

  function startLevelState(room, idx) {
    var l = LEVELS[idx];
    room.levelIdx = idx; room.round += 1; room.phase = 'playing'; room.result = null;
    room.path = [l.start]; room.knowledge = l.knowledge; room.collected = {}; room.spent = 0;
    clearVotes(room);
    var t = l.tokens[l.start];
    if (t) { room.collected[l.start] = true; room.knowledge += t; }
  }

  store.start = function (code, pid, token, levelIdx, now) {
    var a = store.auth(code, pid, token, now);
    if (a.error) return a;
    var room = a.room;
    if (room.host !== pid) return err('Only the host can start');
    var idx = levelIdx | 0;
    if (!(idx >= 0 && idx < LEVELS.length)) return err('Unknown level');
    if (room.phase === 'playing') return err('A level is already running');
    if (room.phase === 'lobby') {
      var waiting = connectedPlayers(room).some(function (p) { return p.id !== room.host && !p.ready; });
      if (waiting) return err('Waiting for everyone to be ready');
    }
    startLevelState(room, idx);
    bump(room, now);
    return { room: room };
  };

  store.backToLobby = function (code, pid, token, now) {
    var a = store.auth(code, pid, token, now);
    if (a.error) return a;
    var room = a.room;
    if (room.host !== pid) return err('Only the host can do that');
    if (room.phase === 'playing') return err('A level is running');
    room.phase = 'lobby'; room.result = null;
    room.players.forEach(function (p) { p.ready = false; });
    clearVotes(room);
    bump(room, now);
    return { room: room };
  };

  store.setReady = function (code, pid, token, ready, now) {
    var a = store.auth(code, pid, token, now);
    if (a.error) return a;
    a.player.ready = !!ready;
    bump(a.room, now);
    return { room: a.room };
  };

  store.hover = function (code, pid, token, node, now) {
    var a = store.auth(code, pid, token, now);
    if (a.error) return a;
    if (node !== null && (typeof node !== 'string' || !Object.prototype.hasOwnProperty.call(GRAPH.nodes, node))) return err('Unknown node');
    if (a.player.hover === node) return { room: a.room, unchanged: true };
    a.player.hover = node;
    bump(a.room, now);
    return { room: a.room };
  };

  store.react = function (code, pid, token, r, now) {
    var a = store.auth(code, pid, token, now);
    if (a.error) return a;
    if (!(Number.isInteger(r) && r >= 0 && r < REACTIONS.length)) return err('Unknown reaction');
    var room = a.room;
    room.rseq += 1;
    room.reactions.push({ seq: room.rseq, pid: pid, r: r });
    if (room.reactions.length > 5) room.reactions.shift();
    bump(room, now);
    return { room: room };
  };

  function execute(room, node, now) {
    var l = level(room);
    room.path.push(node);
    room.knowledge -= 1; room.spent += 1;
    var t = l.tokens[node];
    if (t && !room.collected[node]) { room.collected[node] = true; room.knowledge += t; }
    clearVotes(room);
    if (node === l.goal) {
      var sp = KG.shortestPath(GRAPH, l.start, l.goal);
      var opt = sp ? sp.length - 1 : room.path.length - 1;
      var score = KG.scorePath(room.path, opt, room.spent);
      room.phase = 'won';
      room.result = { score: score, steps: room.path.length - 1, optimal: opt, sentence: KG.buildSentence(room.path, GRAPH), explain: l.explain };
      room.board.push({ levelId: l.id, title: l.title, score: score, steps: room.result.steps, team: connectedPlayers(room).length });
      room.board.sort(function (x, y) { return y.score - x.score; });
      if (room.board.length > LIMITS.boardMax) room.board.length = LIMITS.boardMax;
    } else if (room.knowledge < 1 || KG.neighbors(GRAPH, node).length === 0) {
      room.phase = 'lost';
      room.result = { score: 0, steps: room.path.length - 1, optimal: 0, sentence: '', explain: '' };
    }
    bump(room, now);
  }

  // Majority of connected players executes at once. With force (deadline passed) the plurality wins,
  // ties go to the earliest vote.
  function resolve(room, now, force) {
    if (room.phase !== 'playing') return false;
    var ids = Object.keys(room.votes);
    if (!ids.length) return false;
    var n = connectedPlayers(room).length;
    var counts = {}, first = {};
    ids.forEach(function (id) {
      var v = room.votes[id];
      counts[v.node] = (counts[v.node] || 0) + 1;
      if (first[v.node] === undefined || v.at < first[v.node]) first[v.node] = v.at;
    });
    var winner = null;
    Object.keys(counts).forEach(function (node) {
      if (winner === null || counts[node] > counts[winner] || (counts[node] === counts[winner] && first[node] < first[winner])) winner = node;
    });
    if (counts[winner] * 2 > n || force) { execute(room, winner, now); return true; }
    return false;
  }

  store.vote = function (code, pid, token, node, now) {
    var a = store.auth(code, pid, token, now);
    if (a.error) return a;
    var room = a.room;
    if (room.phase !== 'playing') return err('No level is running');
    if (typeof node !== 'string' || !KG.findEdge(GRAPH, room.path[room.path.length - 1], node)) return err('Not a connected node');
    if (room.knowledge < 1) return err('No knowledge left');
    if (!Object.keys(room.votes).length) room.deadline = now + LIMITS.voteMs;
    room.votes[pid] = { node: node, at: now };
    a.player.hover = node;
    if (!resolve(room, now, false)) bump(room, now);
    return { room: room };
  };

  store.setConnected = function (code, pid, connected, now) {
    var room = getRoom(code);
    if (!room) return;
    var p = room.players.filter(function (x) { return x.id === pid; })[0];
    if (!p) return;
    p.connected = !!connected; p.lastSeen = now;
    if (!connected) dropVote(room, pid, now);
    bump(room, now);
  };

  function dropVote(room, pid, now) {
    delete room.votes[pid];
    if (!Object.keys(room.votes).length) room.deadline = 0;
    else resolve(room, now, false);
  }

  function removePlayer(room, pid, now) {
    room.players = room.players.filter(function (p) { return p.id !== pid; });
    dropVote(room, pid, now);
    if (room.host === pid) {
      var next = connectedPlayers(room)[0] || room.players[0];
      room.host = next ? next.id : null;
    }
    bump(room, now);
  }

  store.leave = function (code, pid, token, now) {
    var a = store.auth(code, pid, token, now, true);
    if (a.error) return a;
    removePlayer(a.room, pid, now);
    if (!a.room.players.length) rooms.delete(a.room.code);
    return { room: a.room };
  };

  // Called periodically. Resolves vote timeouts, disconnects silent players, drops stale players and idle rooms.
  // Returns the rooms whose state changed.
  store.tick = function (now) {
    var changed = [];
    Array.from(rooms.values()).forEach(function (room) {
      var v = room.version;
      room.players.slice().forEach(function (p) {
        if (p.connected && now - p.lastSeen > LIMITS.staleConnectedMs) { p.connected = false; dropVote(room, p.id, now); bump(room, now); }
        else if (!p.connected && now - p.lastSeen > LIMITS.dropPlayerMs) removePlayer(room, p.id, now);
      });
      if (room.phase === 'playing' && room.deadline && now >= room.deadline) resolve(room, now, true);
      if (!room.players.length || now - room.lastActive > LIMITS.idleRoomMs) { rooms.delete(room.code); return; }
      if (room.version !== v) changed.push(room);
    });
    return changed;
  };

  store.publicState = function (room, now) {
    var l = level(room);
    return {
      code: room.code, phase: room.phase, host: room.host, round: room.round, version: room.version,
      levelId: l.id, levelTitle: l.title, start: l.start, goal: l.goal,
      path: room.path.slice(), knowledge: room.knowledge, collected: Object.assign({}, room.collected), spent: room.spent,
      players: room.players.map(function (p) {
        return { id: p.id, name: p.name, color: p.color, shape: p.shape, ready: p.ready, connected: p.connected, hover: p.hover };
      }),
      votes: Object.keys(room.votes).reduce(function (o, id) { o[id] = room.votes[id].node; return o; }, {}),
      deadline: room.deadline, now: now, result: room.result, board: room.board.slice(),
      reactions: room.reactions.slice(),
      levels: LEVELS.map(function (x) { return { id: x.id, title: x.title }; })
    };
  };

  return store;
}

module.exports = {
  createStore: createStore, sanitizeName: sanitizeName, LIMITS: LIMITS, PALETTE: PALETTE, SHAPES: SHAPES,
  REACTIONS: REACTIONS, LEVELS: LEVELS, GRAPH: GRAPH
};
