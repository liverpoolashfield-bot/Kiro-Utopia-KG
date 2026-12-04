'use strict';
// Static file server plus team-play API (SSE for state, POST JSON for actions). No dependencies.
var http = require('node:http');
var fs = require('node:fs');
var path = require('node:path');
var Rooms = require('./rooms.js');

var ROOT = path.resolve(__dirname, '..');
var MAX_BODY = 2048;
var MAX_SSE = 400;
var HEARTBEAT_MS = 15000, TICK_MS = 500;
var CREATE_PER_MIN = 10;
var MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};
// Only these top-level locations are ever served. server/, tests/ and .agents/ are never reachable.
var PUBLIC_DIRS = ['css', 'js'];
var PUBLIC_FILES = ['index.html'];

function headers(extra) {
  var h = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache' };
  return Object.assign(h, extra || {});
}

function resolveStatic(urlPath) {
  var p;
  try { p = decodeURIComponent(urlPath); } catch (e) { return null; }
  if (p.indexOf('\0') >= 0 || p.indexOf('\\') >= 0) return null;
  if (p === '/') p = '/index.html';
  var parts = p.split('/').filter(Boolean);
  if (parts.some(function (x) { return x === '..' || x === '.' || x.charAt(0) === '.'; })) return null;
  var ok = (parts.length === 1 && PUBLIC_FILES.indexOf(parts[0]) >= 0) || (parts.length >= 2 && PUBLIC_DIRS.indexOf(parts[0]) >= 0);
  if (!ok) return null;
  var full = path.resolve(ROOT, parts.join(path.sep));
  if (full.indexOf(ROOT + path.sep) !== 0) return null;
  return full;
}

function createServer(opts) {
  opts = opts || {};
  var now = opts.now || Date.now;
  var store = Rooms.createStore(opts.store || {});
  var clients = new Map(); // room code -> Set of {res, pid}
  var sseCount = 0;
  var createLog = new Map(); // ip -> timestamps
  var timers = [];

  function send(res, status, obj) {
    var body = JSON.stringify(obj);
    res.writeHead(status, headers({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) }));
    res.end(body);
  }

  function broadcast(room) {
    var set = clients.get(room.code);
    if (!set) return;
    var data = 'event: state\ndata: ' + JSON.stringify(store.publicState(room, now())) + '\n\n';
    set.forEach(function (c) { if (!c.res.writableEnded && !c.res.destroyed) c.res.write(data); });
  }

  function readJson(req, res, cb) {
    var size = 0, chunks = [], done = false;
    req.on('data', function (c) {
      if (done) return;
      size += c.length;
      if (size > MAX_BODY) { done = true; send(res, 413, { error: 'Body too large' }); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', function () {
      if (done) return;
      done = true;
      var obj;
      try { obj = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return send(res, 400, { error: 'Bad JSON' }); }
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return send(res, 400, { error: 'Bad JSON' });
      cb(obj);
    });
    req.on('error', function () { done = true; });
  }

  function reply(res, r, extra) {
    if (r.error) return send(res, r.error === 'Slow down' ? 429 : 400, { error: r.error });
    broadcast(r.room);
    send(res, 200, Object.assign({ ok: true }, extra || {}));
  }

  function creds(b) { return [String(b.room || ''), String(b.player || ''), String(b.token || '')]; }

  function api(req, res, url) {
    var route = url.pathname;
    if (req.method === 'GET' && route === '/api/ping') return send(res, 200, { ok: true, team: true });
    if (req.method === 'GET' && route === '/api/events') return events(req, res, url);
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
    readJson(req, res, function (b) {
      var t = now(), c = creds(b);
      var r;
      if (route === '/api/room' || route === '/api/join') {
        var ip = req.socket.remoteAddress || '?';
        var log = (createLog.get(ip) || []).filter(function (x) { return t - x < 60000; });
        if (log.length >= CREATE_PER_MIN) return send(res, 429, { error: 'Slow down' });
        log.push(t); createLog.set(ip, log);
        r = route === '/api/room' ? store.createRoom(b.name, t) : store.join(b.room, b.name, t);
        if (r.error) return send(res, 400, { error: r.error });
        broadcast(r.room);
        return send(res, 200, { ok: true, room: r.room.code, player: r.player.id, token: r.player.token, state: store.publicState(r.room, t) });
      }
      if (route === '/api/vote') r = store.vote(c[0], c[1], c[2], b.node, t);
      else if (route === '/api/ready') r = store.setReady(c[0], c[1], c[2], b.ready, t);
      else if (route === '/api/start') r = store.start(c[0], c[1], c[2], b.level, t);
      else if (route === '/api/lobby') r = store.backToLobby(c[0], c[1], c[2], t);
      else if (route === '/api/react') r = store.react(c[0], c[1], c[2], b.r, t);
      else if (route === '/api/hover') {
        r = store.hover(c[0], c[1], c[2], b.node === null ? null : b.node, t);
        if (!r.error && r.unchanged) return send(res, 200, { ok: true });
      }
      else if (route === '/api/leave') {
        r = store.leave(c[0], c[1], c[2], t);
        if (!r.error) { dropClients(c[0], c[1]); if (store.getRoom(c[0])) broadcast(r.room); return send(res, 200, { ok: true }); }
      }
      else return send(res, 404, { error: 'Not found' });
      reply(res, r);
    });
  }

  function dropClients(code, pid) {
    var set = clients.get(String(code).toUpperCase());
    if (!set) return;
    set.forEach(function (c) { if (c.pid === pid) { try { c.res.end(); } catch (e) { /* ignore */ } } });
  }

  function events(req, res, url) {
    var code = (url.searchParams.get('room') || '').toUpperCase();
    var pid = url.searchParams.get('player') || '', token = url.searchParams.get('token') || '';
    var t = now();
    var a = store.auth(code, pid, token, t, true);
    if (a.error) return send(res, 403, { error: a.error });
    if (sseCount >= MAX_SSE) return send(res, 503, { error: 'Too many connections' });
    res.writeHead(200, headers({ 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }));
    res.write('retry: 2000\n\n');
    var set = clients.get(code);
    if (!set) { set = new Set(); clients.set(code, set); }
    res.on('error', function () { /* client went away */ });
    var client = { res: res, pid: pid };
    set.add(client); sseCount += 1;
    store.setConnected(code, pid, true, t);
    broadcast(a.room);
    req.on('close', function () {
      if (!set.delete(client)) return;
      sseCount -= 1;
      var still = false;
      set.forEach(function (c) { if (c.pid === pid) still = true; });
      if (!still) {
        store.setConnected(code, pid, false, now());
        var room = store.getRoom(code);
        if (room) broadcast(room);
      }
      if (!set.size) clients.delete(code);
    });
  }

  var server = http.createServer(function (req, res) {
    var url;
    try { url = new URL(req.url, 'http://localhost'); } catch (e) { return send(res, 400, { error: 'Bad URL' }); }
    if (url.pathname.indexOf('/api/') === 0) return api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
    var file = resolveStatic(url.pathname);
    if (!file) return send(res, 404, { error: 'Not found' });
    fs.stat(file, function (e, st) {
      if (e || !st.isFile()) return send(res, 404, { error: 'Not found' });
      res.writeHead(200, headers({ 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size }));
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).on('error', function () { res.destroy(); }).pipe(res);
    });
  });

  timers.push(setInterval(function () {
    store.tick(now()).forEach(broadcast);
  }, TICK_MS));
  timers.push(setInterval(function () {
    var t = now();
    clients.forEach(function (set, code) {
      set.forEach(function (c) {
        if (!c.res.writableEnded && !c.res.destroyed) c.res.write(': hb\n\n');
      });
    });
    touchAll(t);
  }, HEARTBEAT_MS));
  function touchAll(t) {
    clients.forEach(function (set, code) {
      var room = store.getRoom(code);
      if (!room) return;
      set.forEach(function (c) {
        room.players.forEach(function (p) { if (p.id === c.pid) p.lastSeen = t; });
      });
    });
  }
  timers.forEach(function (x) { if (x.unref) x.unref(); });

  server.store = store;
  server.stopTimers = function () { timers.forEach(clearInterval); clients.forEach(function (set) { set.forEach(function (c) { try { c.res.end(); } catch (e) { /* ignore */ } }); }); };
  server.on('close', server.stopTimers);
  return server;
}

module.exports = { createServer: createServer, resolveStatic: resolveStatic, MAX_BODY: MAX_BODY };

if (require.main === module) {
  var port = parseInt(process.env.PORT, 10) || 8000;
  createServer().listen(port, function () { console.log('Monkey Reasoner on http://localhost:' + port); });
}
