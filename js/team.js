(function (root) {
  'use strict';
  // Client for online team play. Talks to server/server.js with fetch (POST JSON) and EventSource (state stream).
  var session = null, es = null, handlers = { state: null, close: null }, offset = 0, hoverTimer = 0, lastHover;

  function api(path, body) {
    return fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json().catch(function () { return { error: 'Bad reply' }; }).then(function (j) { j.status = r.status; return j; }); });
  }

  // Resolves true only when the team API answers. Static hosting (file://, python http.server) gives false.
  function probe() {
    if (typeof fetch !== 'function' || typeof root.EventSource !== 'function') return Promise.resolve(false);
    if (root.location && root.location.protocol === 'file:') return Promise.resolve(false);
    return fetch('api/ping').then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return !!(j && j.team === true); }, function () { return false; });
  }

  function creds() { return { room: session.room, player: session.player, token: session.token }; }
  function act(path, extra) {
    if (!session) return Promise.resolve({ error: 'Not in a room' });
    return api(path, Object.assign(creds(), extra || {})).catch(function () { return { error: 'Network error' }; });
  }

  function openStream() {
    closeStream();
    var q = 'room=' + encodeURIComponent(session.room) + '&player=' + encodeURIComponent(session.player) + '&token=' + encodeURIComponent(session.token);
    es = new root.EventSource('api/events?' + q);
    es.addEventListener('state', function (ev) {
      var st; try { st = JSON.parse(ev.data); } catch (e) { return; }
      offset = (st.now || Date.now()) - Date.now();
      if (handlers.state) handlers.state(st);
    });
    es.onerror = function () {
      // EventSource retries by itself. A closed stream means the server rejected us (room gone).
      if (es && es.readyState === 2) { closeStream(); if (handlers.close) handlers.close(); }
    };
  }
  function closeStream() { if (es) { try { es.close(); } catch (e) { /* ignore */ } es = null; } }

  function enter(path, body) {
    return api(path, body).then(function (r) {
      if (r.error || !r.token) return { error: r.error || 'Could not join' };
      session = { room: r.room, player: r.player, token: r.token };
      openStream();
      if (handlers.state) handlers.state(r.state);
      return { ok: true, state: r.state };
    }, function () { return { error: 'Network error' }; });
  }

  root.KGTEAM = {
    probe: probe,
    onState: function (f) { handlers.state = f; },
    onClose: function (f) { handlers.close = f; },
    create: function (name) { return enter('api/room', { name: name }); },
    join: function (code, name) { return enter('api/join', { room: String(code || '').toUpperCase(), name: name }); },
    ready: function (r) { return act('api/ready', { ready: !!r }); },
    start: function (level) { return act('api/start', { level: level }); },
    lobby: function () { return act('api/lobby'); },
    vote: function (node) { return act('api/vote', { node: node }); },
    react: function (i) { return act('api/react', { r: i }); },
    // Hover is sent at most every 120ms and only when it changed.
    hover: function (node) {
      if (!session || node === lastHover) return;
      lastHover = node;
      if (hoverTimer) return;
      hoverTimer = setTimeout(function () { hoverTimer = 0; act('api/hover', { node: lastHover }); }, 120);
    },
    leave: function () {
      var p = session ? act('api/leave') : Promise.resolve();
      closeStream(); session = null; lastHover = undefined;
      return p;
    },
    active: function () { return !!session; },
    myId: function () { return session ? session.player : null; },
    // Server clock estimate in ms, used for vote countdowns.
    serverNow: function () { return Date.now() + offset; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
