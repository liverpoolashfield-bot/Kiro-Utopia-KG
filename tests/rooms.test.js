const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const Rooms = require('../server/rooms.js');
const { createServer, resolveStatic } = require('../server/server.js');
const FX = require('../js/fx.js');

function mk() { return Rooms.createStore(); }
function team(n, t0) {
  const st = mk();
  const c = st.createRoom('Host', t0 || 0);
  const ps = [c.player];
  for (let i = 1; i < n; i++) ps.push(st.join(c.room.code, 'P' + i, t0 || 0).player);
  return { st, room: c.room, ps, code: c.room.code };
}
function vote(t, i, node, now) { return t.st.vote(t.code, t.ps[i].id, t.ps[i].token, node, now); }
function startL(t, idx, now) { return t.st.start(t.code, t.ps[0].id, t.ps[0].token, idx, now); }

test('name sanitization strips markup and caps length', () => {
  assert.strictEqual(Rooms.sanitizeName('<b>Bob</b>'), 'bBobb');
  assert.strictEqual(Rooms.sanitizeName('x'.repeat(40)).length, 16);
  assert.strictEqual(Rooms.sanitizeName('   ', 'Player 2'), 'Player 2');
  assert.strictEqual(Rooms.sanitizeName(42, 'Z'), 'Z');
  assert.ok(!/[<>&"']/.test(Rooms.sanitizeName('a<>&"\'b')));
});

test('create, join, leave and host handover', () => {
  const t = team(3);
  assert.strictEqual(t.room.players.length, 3);
  assert.match(t.code, /^[A-Z]{4}$/);
  assert.strictEqual(new Set(t.ps.map(p => p.color)).size, 3);
  assert.strictEqual(new Set(t.ps.map(p => p.shape)).size, 3);
  t.st.leave(t.code, t.ps[0].id, t.ps[0].token, 1);
  assert.strictEqual(t.room.players.length, 2);
  assert.strictEqual(t.room.host, t.ps[1].id);
  assert.ok(t.st.join('nope', 'x', 1).error);
});

test('player and room caps', () => {
  const t = team(8);
  assert.ok(t.st.join(t.code, 'ninth', 0).error);
  const st = mk();
  for (let i = 0; i < 100; i++) assert.ok(st.createRoom('a', 0).room);
  assert.ok(st.createRoom('a', 0).error);
});

test('lobby needs ready players, only host starts', () => {
  const t = team(2);
  assert.ok(t.st.start(t.code, t.ps[1].id, t.ps[1].token, 0, 1).error);
  assert.match(startL(t, 0, 1).error, /ready/);
  t.st.setReady(t.code, t.ps[1].id, t.ps[1].token, true, 2);
  assert.ok(startL(t, 0, 3).room);
  assert.strictEqual(t.room.phase, 'playing');
  assert.deepStrictEqual(t.room.path, ['rain']);
  assert.ok(startL(t, 0, 4).error);
  assert.ok(t.st.start(t.code, t.ps[0].id, 'badtoken', 0, 5).error);
});

test('single player moves immediately and wins level 1', () => {
  const t = team(1);
  startL(t, 0, 1);
  assert.ok(vote(t, 0, 'water', 2).room);
  assert.deepStrictEqual(t.room.path, ['rain', 'water']);
  assert.strictEqual(t.room.knowledge, 4 - 1 + 1); // water token +1
  vote(t, 0, 'wet', 3);
  assert.strictEqual(t.room.phase, 'won');
  assert.strictEqual(t.room.result.optimal, 2);
  assert.strictEqual(t.room.board.length, 1);
});

test('invalid moves rejected', () => {
  const t = team(1);
  assert.match(vote(t, 0, 'water', 0).error, /No level/);
  startL(t, 0, 1);
  assert.ok(vote(t, 0, 'banana', 2).error);
  assert.ok(vote(t, 0, 'nonexistent', 2).error);
  assert.ok(vote(t, 0, { a: 1 }, 2).error);
  assert.ok(vote(t, 0, '__proto__', 2).error);
  assert.deepStrictEqual(t.room.path, ['rain']);
});

test('majority executes, no majority waits, vote can change', () => {
  const t = team(3);
  t.ps.slice(1).forEach(p => t.st.setReady(t.code, p.id, p.token, true, 1));
  startL(t, 0, 2);
  vote(t, 0, 'water', 3);
  assert.strictEqual(t.room.path.length, 1);
  assert.strictEqual(t.room.deadline, 3 + 5000);
  vote(t, 1, 'cloud', 4);
  assert.strictEqual(t.room.path.length, 1);
  vote(t, 1, 'water', 5); // changes vote, now 2 of 3
  assert.deepStrictEqual(t.room.path, ['rain', 'water']);
  assert.deepStrictEqual(t.room.votes, {});
  assert.strictEqual(t.room.deadline, 0);
});

test('timeout picks plurality, ties go to the earliest vote', () => {
  const t = team(4);
  t.ps.slice(1).forEach(p => t.st.setReady(t.code, p.id, p.token, true, 1));
  startL(t, 0, 2);
  vote(t, 0, 'cloud', 10);
  vote(t, 1, 'water', 20);
  assert.strictEqual(t.st.tick(10 + 4999).length, 0);
  assert.strictEqual(t.room.path.length, 1);
  assert.strictEqual(t.st.tick(10 + 5000).length, 1);
  assert.deepStrictEqual(t.room.path.slice(0, 2), ['rain', 'cloud']);
  startL(t, 0, 0); // still playing
  const u = team(3);
  u.ps.slice(1).forEach(p => u.st.setReady(u.code, p.id, p.token, true, 1));
  startL(u, 0, 2);
  vote(u, 0, 'cloud', 10); vote(u, 1, 'water', 11);
  u.st.tick(20000);
  assert.strictEqual(u.room.path[1], 'cloud'); // 1-1 tie, cloud voted first
});

test('disconnect removes votes and counts only connected players for majority', () => {
  const t = team(3);
  t.ps.slice(1).forEach(p => t.st.setReady(t.code, p.id, p.token, true, 1));
  startL(t, 0, 2);
  vote(t, 0, 'water', 3);
  t.st.setConnected(t.code, t.ps[2].id, false, 4); // now 2 connected, 1 vote of 2 is not a majority
  assert.strictEqual(t.room.path.length, 1);
  t.st.setConnected(t.code, t.ps[1].id, false, 5); // 1 connected, host vote is a majority
  assert.deepStrictEqual(t.room.path, ['rain', 'water']);
});

test('stale players are disconnected then dropped, idle rooms removed', () => {
  const t = team(2);
  t.st.tick(Rooms.LIMITS.staleConnectedMs + 1);
  assert.ok(t.room.players.every(p => !p.connected));
  t.st.tick(Rooms.LIMITS.staleConnectedMs + 1 + Rooms.LIMITS.dropPlayerMs + 1);
  assert.strictEqual(t.st.rooms.size, 0);
});

test('running out of knowledge loses the level', () => {
  const t = team(1);
  startL(t, 0, 1); // rain, knowledge 4
  const loop = ['cloud', 'rain', 'cloud', 'rain', 'cloud'];
  loop.forEach((n, i) => { if (t.room.phase === 'playing') vote(t, 0, n, 2 + i); });
  assert.strictEqual(t.room.phase, 'lost');
});

test('rate limit and reactions validation', () => {
  const t = team(1);
  let limited = false;
  for (let i = 0; i < 40; i++) { const r = t.st.react(t.code, t.ps[0].id, t.ps[0].token, 1, 100); if (r.error === 'Slow down') limited = true; }
  assert.ok(limited);
  assert.ok(t.st.react(t.code, t.ps[0].id, t.ps[0].token, 99, 99999).error);
  assert.ok(t.st.react(t.code, t.ps[0].id, t.ps[0].token, 'x', 99999).error);
  assert.ok(t.st.hover(t.code, t.ps[0].id, t.ps[0].token, 'nope', 99999).error);
});

test('static path traversal is rejected', () => {
  ['/../package.json', '/js/../server/rooms.js', '/js/%2e%2e/server/rooms.js', '/server/rooms.js', '/.agents/tasks/x', '/css/..%2f..%2fetc/passwd',
    '/js/a%00.js', '/js\\..\\x', '/package.json', '/tests/rooms.test.js', '/%zz'].forEach(p => assert.strictEqual(resolveStatic(p), null, p));
  assert.ok(resolveStatic('/').endsWith('index.html'));
  assert.ok(resolveStatic('/js/team.js').endsWith('team.js'));
});

test('marker helpers sanitize color and shape', () => {
  assert.strictEqual(FX.safeColor('red;"><script>'), '#999999');
  assert.strictEqual(FX.safeShape('evil'), 'circle');
  Rooms.SHAPES.forEach(s => assert.ok(FX.SHAPE_NAMES.includes(s)));
  assert.ok(!FX.markerSvg('#fff000', 'hex', '<x>', 20).includes('<x>'));
  assert.strictEqual(FX.shapePoints('circle', 5), null);
  assert.ok(FX.shapePoints('star', 5).length === 10);
});

// ---- HTTP + SSE ----
function listen(srv) { return new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv.address().port))); }
function req(port, method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port, method, path, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {} }, res => {
      let b = ''; res.on('data', c => { b += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (e) { /* not json */ } resolve({ status: res.statusCode, json: j, body: b, headers: res.headers }); });
    });
    r.on('error', e => { if (e.code === 'ECONNRESET' || e.code === 'EPIPE') resolve({ status: 0, body: '' }); else reject(e); });
    if (data) r.write(data);
    r.end();
  });
}
function sse(port, q) {
  const states = [], waiters = [];
  let reqObj;
  const ready = new Promise((resolve, reject) => {
    reqObj = http.get({ host: '127.0.0.1', port, path: '/api/events?' + q }, res => {
      if (res.statusCode !== 200) { res.resume(); return resolve({ status: res.statusCode }); }
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => {
        buf += c;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
          const m = /^data: (.*)$/m.exec(chunk);
          if (m) { const st = JSON.parse(m[1]); states.push(st); waiters.slice().forEach(w => w()); }
        }
      });
      resolve({ status: 200 });
    });
    reqObj.on('error', reject);
  });
  function waitFor(pred) {
    return new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('timeout waiting for state')), 3000);
      const check = () => { const f = states.slice().reverse().find(pred); if (f) { clearTimeout(to); resolve(f); return true; } return false; };
      if (!check()) { const w = () => { if (check()) waiters.splice(waiters.indexOf(w), 1); }; waiters.push(w); }
    });
  }
  return { ready, states, waitFor, close: () => reqObj.destroy() };
}

test('server: two clients share state over SSE and reach the goal', async () => {
  const srv = createServer();
  const port = await listen(srv);
  try {
    const a = (await req(port, 'POST', '/api/room', { name: 'Ann' })).json;
    assert.ok(a.token && a.room);
    const b = (await req(port, 'POST', '/api/join', { room: a.room.toLowerCase(), name: 'Bob<script>' })).json;
    assert.ok(b.token);
    assert.ok(!/[<>]/.test(b.state.players[1].name));
    const sa = sse(port, `room=${a.room}&player=${a.player}&token=${a.token}`);
    const sb = sse(port, `room=${a.room}&player=${b.player}&token=${b.token}`);
    assert.strictEqual((await sa.ready).status, 200);
    assert.strictEqual((await sb.ready).status, 200);
    await sa.waitFor(s => s.players.length === 2);
    const cred = x => ({ room: a.room, player: x.player, token: x.token });
    assert.strictEqual((await req(port, 'POST', '/api/start', Object.assign(cred(a), { level: 0 }))).status, 400); // Bob not ready
    await req(port, 'POST', '/api/ready', Object.assign(cred(b), { ready: true }));
    assert.strictEqual((await req(port, 'POST', '/api/start', Object.assign(cred(a), { level: 0 }))).status, 200);
    await sb.waitFor(s => s.phase === 'playing');
    await req(port, 'POST', '/api/vote', Object.assign(cred(a), { node: 'water' }));
    const mid = await sb.waitFor(s => s.votes[a.player] === 'water');
    assert.strictEqual(mid.path.length, 1);
    await req(port, 'POST', '/api/vote', Object.assign(cred(b), { node: 'water' }));
    const [x, y] = await Promise.all([sa.waitFor(s => s.path.length === 2), sb.waitFor(s => s.path.length === 2)]);
    assert.deepStrictEqual(x.path, y.path);
    await req(port, 'POST', '/api/vote', Object.assign(cred(a), { node: 'wet' }));
    await req(port, 'POST', '/api/vote', Object.assign(cred(b), { node: 'wet' }));
    const w = await sb.waitFor(s => s.phase === 'won');
    assert.strictEqual(w.result.steps, 2);
    assert.strictEqual(w.board.length, 1);
    // wrong token is rejected for actions and for the stream
    assert.strictEqual((await req(port, 'POST', '/api/react', { room: a.room, player: b.player, token: a.token, r: 0 })).status, 400);
    assert.strictEqual((await sse(port, `room=${a.room}&player=${b.player}&token=nope`).ready).status, 403);
    sa.close(); sb.close();
  } finally { srv.close(); srv.closeAllConnections(); }
});

test('server: body cap, bad json, static files, 404s', async () => {
  const srv = createServer();
  const port = await listen(srv);
  try {
    const big = await req(port, 'POST', '/api/room', JSON.stringify({ name: 'x'.repeat(5000) }));
    assert.ok(big.status === 413 || big.status === 0);
    assert.strictEqual((await req(port, 'POST', '/api/room', '{nope')).status, 400);
    assert.strictEqual((await req(port, 'POST', '/api/room', '[1]')).status, 400);
    assert.strictEqual((await req(port, 'GET', '/api/ping')).json.team, true);
    assert.strictEqual((await req(port, 'POST', '/api/unknown', {})).status, 404);
    const idx = await req(port, 'GET', '/');
    assert.strictEqual(idx.status, 200);
    assert.match(idx.body, /Monkey Reasoner/);
    assert.strictEqual(idx.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual((await req(port, 'GET', '/js/team.js')).status, 200);
    assert.strictEqual((await req(port, 'GET', '/server/server.js')).status, 404);
    assert.strictEqual((await req(port, 'GET', '/js/../server/server.js')).status, 404);
    assert.strictEqual((await req(port, 'GET', '/js/%2e%2e/server/server.js')).status, 404);
    assert.strictEqual((await req(port, 'GET', '/%2e%2e/package.json')).status, 404);
  } finally { srv.close(); srv.closeAllConnections(); }
});
