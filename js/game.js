(function () {
  'use strict';
  var KG = window.KG, D = window.KGDATA, G = D.graph;
  var HINT_COST = 2;
  var canvas = document.getElementById('board');
  var ctx = canvas.getContext('2d');
  var overlay = document.getElementById('overlay');
  var W = canvas.width, H = canvas.height; // logical size; backing store is scaled by devicePixelRatio
  var DPR = 1;
  function fitCanvas() {
    DPR = window.KGFX.dprFor(window.devicePixelRatio);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  }
  var s = null; // level state
  var anim = null; // monkey animation {from,to,t}
  var facing = 1;
  var best = {};
  var L = window.KGLEARN || null;
  var studied = {}, studying = false, menuOpen = false, pending = null;
  var BASE_LEVELS = D.levels.length;
  var SESSION_PAGES = 8, STUDY_DELAY = 800;
  var A = window.KGARC;
  var store = null;
  try { store = window.localStorage; } catch (e) { store = null; }
  var data = A.load(store);
  // mode: free | daily | endless. run holds the session combo and the endless-run state.
  var mode = 'free', raceOn = false, difficulty = 'normal';
  var run = { combo: 0, noHint: 0, lives: 3, points: 0, cleared: 0 };
  var lastShare = '';
  // Team play: `team` is the latest server state. The server is authoritative; s is a view of it.
  var T = window.KGTEAM || null, team = null, teamAvail = null, teamName = '', teamLevelSel = 0, lastRseq = -1;
  var TEAM_REACTIONS = ['Nice!', 'Hmm...', 'Wow!', 'This way!', 'Oops', 'Go go go!'];

  function today() { return new Date().toISOString().slice(0, 10); }
  function persist() { A.save(store, data); }
  function resetRun() { run = { combo: 0, noHint: 0, lives: 3, points: 0, cleared: 0 }; }

  function esc(t) {
    return String(t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function $(id) { return document.getElementById(id); }
  function pos(id) { var n = G.nodes[id]; return { x: n.x * (W - 100) + 50, y: n.y * (H - 80) + 40 }; }

  // Hand-made levels ignore learned edges so their puzzle and score baseline stay as authored.
  function levelGraph(l) {
    if (l.generated) return G;
    return { nodes: G.nodes, edges: G.edges.filter(function (e) { return !e.learned; }) };
  }

  function startLevel(i, keepGraph) {
    if (!keepGraph) applyPending();
    var l = D.levels[i];
    if (!l) { showMenu(); return; }
    s = { idx: i, level: l, path: [l.start], knowledge: l.knowledge, spent: 0,
          collected: {}, over: false, hint: '', hintUsed: false,
          g: levelGraph(l), t0: Date.now(), tEnd: 0, rivalWon: false };
    s.rivalPath = raceOn ? KG.shortestPath(s.g, l.start, l.goal) : null;
    anim = null;
    menuOpen = false;
    collect(l.start);
    overlay.className = 'hidden';
    updateHud();
  }

  function collect(node) {
    var t = s.level.tokens[node];
    if (t && !s.collected[node]) { s.collected[node] = true; s.knowledge += t; return t; }
    return 0;
  }

  function current() { return s.path[s.path.length - 1]; }

  function move(to) {
    if (!s || s.over || anim) return;
    var from = current();
    if (!KG.findEdge(s.g, from, to)) return;
    if (s.knowledge < 1) return;
    s.knowledge -= 1; s.spent += 1;
    s.path.push(to);
    anim = { from: from, to: to, t: 0 };
    facing = pos(to).x >= pos(from).x ? 1 : -1;
    FX.play('hop');
  }

  function arrive() {
    var node = current();
    if (mode === 'team') return arriveTeam(node);
    var gained = collect(node);
    anim = null;
    s.land = 1;
    var np = pos(node);
    FX.spawn(np.x, np.y + 4, 8, ['#d9cdb8', '#b9a98c'], { dir: -Math.PI / 2, spread: 3.1, speed: 50, gravity: 60, life: 0.5, size: 2.5 });
    if (gained) {
      FX.spawn(np.x, np.y - 20, 18, ['#ffd84a', '#fff4b0', '#ffffff'], { speed: 110, life: 0.8, size: 3 });
      FX.floatText(np.x, np.y - 44, '+' + gained, '#ffd84a');
      FX.play('token');
    }
    updateHud();
    if (node === s.level.goal) return finish(true);
    var canMove = s.knowledge >= 1 && KG.neighbors(s.g, node).length > 0;
    if (!canMove) finish(false);
  }

  function finish(won) {
    s.over = true;
    var l = s.level, text = '';
    var sp = KG.shortestPath(s.g, l.start, l.goal);
    var opt = sp ? sp.length - 1 : s.path.length - 1;
    s.tEnd = Date.now();
    if (won) {
      var score = Math.max(0, KG.scorePath(s.path, opt, s.spent) - (s.hintUsed ? 10 : 0));
      if (!best[l.id] || score > best[l.id]) best[l.id] = score;
      var steps = s.path.length - 1, p = A.par(opt), term = A.golfTerm(steps, p);
      var nStars = A.stars(steps, p, s.hintUsed);
      var seconds = (s.tEnd - s.t0) / 1000;
      var speed = A.speedBonus(seconds, A.parSeconds(p));
      var fin = A.resolveFinish(run, mode, true, l.id, steps <= p, s.hintUsed);
      var mult = A.comboMultiplier(run.combo);
      var raceBonus = raceOn && !s.rivalWon ? 50 : 0;
      var total = A.totalScore(score + raceBonus, nStars, mult, speed);
      var record = A.settleWin(data, l.id, total, nStars).record;
      run.points += total; run.cleared += 1;
      var used = '';
      for (var i = 0; i < s.path.length - 1; i++) {
        var le = KG.findEdge(G, s.path[i], s.path[i + 1]);
        if (le && le.learned) {
          used += '<li>' + esc(KG.edgeClause(G, le.from, le.to)) + (le.inferred ? ' (inferred)' : '') +
            (le.url ? ' (source: <a href="' + esc(le.url) + '" target="_blank" rel="noopener">Wikipedia: ' + esc(le.title) + '</a>)' : '') + '</li>';
        }
      }
      var themes = {}, usedLearned = false;
      s.path.forEach(function (n) { themes[D.themes[G.nodes[n].theme].name] = true; });
      for (var k = 0; k < s.path.length - 1; k++) {
        var ke = KG.findEdge(G, s.path[k], s.path[k + 1]);
        if (ke && ke.learned) usedLearned = true;
      }
      var daily = '';
      if (mode === 'daily' && s.dailyDate) {
        var prevLast = data.daily.last;
        if (prevLast !== s.dailyDate) {
          data.daily.streak = A.nextDailyStreak(prevLast, data.daily.streak, s.dailyDate);
          data.daily.last = s.dailyDate;
          data.daily.results[s.dailyDate] = { score: total, stars: nStars };
        }
        lastShare = A.shareText({ date: s.dailyDate, stars: nStars, term: term, seconds: seconds, streak: data.daily.streak });
        daily = '<p>Daily streak: <b>' + data.daily.streak + '</b> day(s)</p><p class="share">' + esc(lastShare) +
          '</p><div class="row"><button data-act="copy">Copy result</button></div>';
      }
      var gp = pos(l.goal);
      FX.spawn(gp.x, gp.y, 70, ['#ff6b6b', '#ffd84a', '#6dff8a', '#6db8ff', '#d98cff'], { speed: 220, lift: 120, gravity: 220, life: 1.4, size: 3.5, square: true });
      FX.spawn(gp.x, gp.y, 24 + 12 * nStars, ['#ffd84a', '#fff'], { speed: 160, life: 1, size: 3 });
      FX.floatText(gp.x, gp.y - 40, '+' + total, '#6dff8a');
      if (mult > 1) FX.floatText(gp.x, gp.y - 62, 'combo x' + mult, '#ff9a4a');
      FX.play('win');
      var earned = A.checkAchievements(data, { stars: nStars, themesCrossed: Object.keys(themes).length,
        usedLearned: usedLearned, comboStreak: run.combo, noHintStreak: run.noHint });
      persist();
      var badgeHtml = earned.map(function (b) { return '<p class="good">Badge earned: ' + esc(A.BADGES[b]) + '</p>'; }).join('');
      var starStr = '';
      for (var si = 0; si < 3; si++) starStr += '<span class="star' + (si < nStars ? ' on' : '') + '" style="animation-delay:' + (si * 0.25) + 's">' + FX.starSvg(si < nStars, 32) + '</span>';
      text = '<h2 class="good">Level complete!</h2>' +
        '<p><b>Original:</b> ' + esc(l.baseSentence) + '</p>' +
        '<p><b>Improved:</b> ' + esc(KG.buildSentence(s.path, G)) + '</p>' +
        '<p><b>How the graph helped:</b> ' + esc(l.explain) + '</p>' +
        (used ? '<p><b>Learned facts used:</b></p><ul>' + used + '</ul>' : '') +
        '<p>Graphs crossed: ' + Object.keys(themes).join(', ') + '. Steps: ' + steps +
        ' (best possible ' + opt + '). Score: <b>' + score + '</b></p>' +
        '<p class="stars">' + starStr + ' <span class="term">' + esc(term) + '</span></p>' +
        '<p>Time: ' + seconds.toFixed(1) + 's (speed bonus ' + speed + '). Combo x' + mult +
        (raceOn ? '. Race: ' + (raceBonus ? 'you beat the rival (+50)' : 'the rival got there first') : '') +
        '. Total: <b>' + total + '</b>' + (record ? ' <span class="good">New record!</span>' : '') + '</p>' +
        '<p>Rank: <span class="rank">' + esc(A.rankFor(data.points)) + '</span> (' + data.points + ' points)</p>' + badgeHtml + daily +
        '<div class="row">' + (hasNext() ? '<button data-act="next">Next level</button>' : '') +
        (fin.replay ? '<button data-act="retry">Replay</button>' : '') +
        '<button data-act="menu">Levels</button></div>';
    } else {
      var lf = A.resolveFinish(run, mode, false, l.id, false, false);
      FX.addShake(8); FX.play('lose');
      if (lf.over) return endRun();
      text = '<h2 class="bad">The monkey ran out of knowledge</h2>' +
        (mode === 'endless' ? '<p>Lives left: ' + run.lives + '</p>' : '') +
        '<p>Path so far: ' + esc(s.path.map(function (n) { return G.nodes[n].label; }).join(' > ')) + '</p>' +
        '<p>Tip: collect gold tokens and avoid detours. Rain, water and plants link the graphs.</p>' +
        '<div class="row">' + (lf.replay ? '<button data-act="retry">Try again</button>' : '<button data-act="next">Next level</button>') +
        '<button data-act="menu">Levels</button></div>';
    }
    overlay.innerHTML = text;
    overlay.className = '';
  }

  // Next level by id, not array index, so newly generated levels never shift the target.
  function nextIdx() {
    if (mode === 'endless') {
      // Endless uses authored levels only so leaderboard scores are comparable across devices.
      var f = function (l) { return !l.generated; };
      var e = A.nextLevelIndex(D.levels, s.level.id, f);
      return e < 0 ? A.nextLevelIndex(D.levels, -Infinity, f) : e;
    }
    return A.nextLevelIndex(D.levels, s.level.id);
  }
  function hasNext() { return nextIdx() >= 0 && D.levels[nextIdx()].id !== s.level.id; }

  function endRun() {
    var sc = run.points;
    var h = '<h2 class="bad">Run over</h2><p>Levels cleared: ' + run.cleared + '. Run score: <b>' + sc + '</b></p>';
    if (A.qualifiesForLeaderboard(data, sc)) {
      h += '<p>New high score! Enter your initials:</p><input id="initials" maxlength="3" value="AAA" autocomplete="off">' +
        '<div class="row"><button data-act="saveScore">Save score</button></div>';
    } else {
      h += '<div class="row"><button data-act="menu">Menu</button></div>';
    }
    overlay.innerHTML = h;
    overlay.className = '';
  }

  function showBoard() {
    var h = '<h2>Leaderboard (Endless Run)</h2>';
    if (!data.top.length) h += '<p>No scores yet. Play an Endless Run.</p>';
    else {
      h += '<table><tr><th>#</th><th>Name</th><th>Score</th><th>Levels</th><th>Date</th></tr>';
      data.top.forEach(function (e, i) {
        h += '<tr><td>' + (i + 1) + '</td><td>' + esc(e.name) + '</td><td>' + e.score + '</td><td>' + e.levels +
          '</td><td>' + esc(e.date) + '</td></tr>';
      });
      h += '</table>';
    }
    overlay.innerHTML = h + '<div class="row"><button data-act="menu">Back</button></div>';
    overlay.className = '';
  }

  function showBadges() {
    var h = '<h2>Badges</h2><p>Rank: <b>' + esc(A.rankFor(data.points)) + '</b> (' + data.points + ' points)</p><ul>';
    Object.keys(A.BADGES).forEach(function (k) {
      h += '<li class="' + (data.badges[k] ? 'good' : 'badge-off') + '">' + FX.starSvg(!!data.badges[k], 16) + ' ' + esc(A.BADGES[k]) + '</li>';
    });
    overlay.innerHTML = h + '</ul><div class="row"><button data-act="menu">Back</button></div>';
    overlay.className = '';
  }

  function leaveTeam() {
    if (T) T.leave();
    team = null; teamAvail = null; lastRseq = -1;
    if (mode === 'team') { mode = 'free'; s = null; anim = null; }
    $('teamBar').className = 'hidden';
  }

  function showMenu() {
    if (mode === 'team') leaveTeam();
    if (applyPending()) s = null;
    var h = '<h1>Monkey Reasoner</h1>' +
      '<p>Guide the monkey across knowledge graphs to turn a weak sentence into a well reasoned one. ' +
      'Each hop along a relation costs 1 knowledge. Collect gold tokens to earn more. ' +
      'Click a connected node, or press its number key, to move. The sentence at the top builds as you travel. ' +
      'A hint costs ' + HINT_COST + ' knowledge.</p><h2>Levels</h2><div class="row">';
    D.levels.forEach(function (l, i) {
      var b = data.best[l.id];
      h += '<button data-act="level" data-i="' + i + '">' + l.id + '. ' + esc(l.title) +
        (best[l.id] ? ' (' + best[l.id] + ')' : '') + (b ? ' ' + FX.starSvg(true, 14).repeat(Math.max(0, Math.min(3, b.stars | 0))) : '') + '</button>';
    });
    h += '</div><h2>Compete</h2><p>Rank: <b>' + esc(A.rankFor(data.points)) + '</b> (' + data.points +
      ' points). Daily streak: ' + data.daily.streak + '. Par golf: finish in the fewest hops for 3 stars. ' +
      'Consecutive par levels build a combo up to x3. Endless Run gives 3 lives.</p><div class="row">' +
      '<button data-act="team">Team play</button><button data-act="daily">Daily Challenge</button><button data-act="endless">Endless Run</button>' +
      '<button data-act="race">Race: ' + (raceOn ? 'On' : 'Off') + '</button>' +
      '<button data-act="diff">Rival: ' + esc(difficulty) + '</button>' +
      '<button data-act="board">Leaderboard</button><button data-act="badges">Badges</button>' +
      '<button data-act="mute">Sound: ' + (FX.isMuted() ? 'off' : 'on') + '</button>';
    overlay.innerHTML = h + '</div>';
    overlay.className = '';
    menuOpen = true;
  }

  function updateHud() {
    if (!s) return;
    $('levelTitle').textContent = 'Level ' + s.level.id + ': ' + s.level.title;
    $('knowledge').textContent = 'Knowledge: ' + s.knowledge;
    $('baseSentence').textContent = s.level.baseSentence;
    $('liveSentence').textContent = s.path.length > 1 ? KG.buildSentence(s.path, G) : '(move the monkey)';
    $('hintText').textContent = s.hint;
    $('stats').textContent = (mode === 'daily' ? 'Daily  ' : '') +
      (s.rivalPath ? (s.rivalWon ? 'Rival won!' : 'Race on') : '');
    var hearts = '';
    if (mode === 'endless') for (var hi = 0; hi < 3; hi++) hearts += hi < run.lives ? '\u2764' : '\u2661';
    $('hearts').textContent = hearts;
    var cm = A.comboMultiplier(run.combo), cb = $('comboBadge');
    cb.textContent = 'Combo x' + cm;
    cb.className = cm > 1 ? 'hot' : '';
    if (s.knowledge > (s.maxK || 0)) s.maxK = s.knowledge;
    var frac = Math.max(0, Math.min(1, s.knowledge / Math.max(1, s.maxK || 1)));
    $('meterFill').style.width = (frac * 100) + '%';
    $('knowledgeBox').className = s.knowledge <= 2 ? 'low' : '';
    $('hintBtn').disabled = s.over || s.knowledge <= HINT_COST || mode === 'team';
  }


  // ---- Team play ----
  function amHost() { return !!(team && T && team.host === T.myId()); }
  function playerById(id) { return team ? team.players.filter(function (p) { return p.id === id; })[0] : null; }
  function connectedCount() { return team ? Math.max(1, team.players.filter(function (p) { return p.connected; }).length) : 1; }
  function needed() { return Math.floor(connectedCount() / 2) + 1; }

  function playerChip(p) {
    return FX.markerSvg(p.color, p.shape, p.name, 22) + '<span>' + esc(p.name) + '</span>';
  }

  function showTeam(msg) {
    menuOpen = false; overlay.className = '';
    if (!T) { overlay.innerHTML = '<h2>Team play</h2><p>Team play is not available in this build.</p><div class="row"><button data-act="menu">Back</button></div>'; return; }
    if (teamAvail === null) {
      overlay.innerHTML = '<h2>Team play</h2><p>Checking for a team server...</p>';
      T.probe().then(function (ok) { teamAvail = ok; showTeam(); });
      return;
    }
    if (!teamAvail) {
      overlay.innerHTML = '<h2>Team play</h2><p class="bad">Team play needs the Node server.</p>' +
        '<p>You are on static hosting (file:// or a plain web server), so rooms are not available. Start the game server with ' +
        '<code>node server/server.js</code> and open <code>http://localhost:8000</code>. Solo play works as usual.</p>' +
        '<div class="row"><button data-act="menu">Back</button></div>';
      return;
    }
    if (!team || !T.active()) {
      overlay.innerHTML = '<h2>Team play</h2><p>Play together. One shared monkey, one knowledge meter. Everyone votes on the next hop and the majority decides ' +
        '(after 5 seconds the most popular vote wins).</p>' + (msg ? '<p class="bad">' + esc(msg) + '</p>' : '') +
        '<p><label>Your name <input id="teamName" maxlength="16" autocomplete="off" value="' + esc(teamName) + '"></label></p>' +
        '<div class="row"><button data-act="teamCreate">Create room</button></div>' +
        '<p><label>Room code <input id="teamCode" maxlength="4" autocomplete="off" size="5"></label> <button data-act="teamJoin">Join</button></p>' +
        '<div class="row"><button data-act="menu">Back</button></div>';
      return;
    }
    var h = '<h2>Team lobby</h2><p>Room code: <b class="roomcode">' + esc(team.code) + '</b>. Share it with your team (up to 8 players).</p><ul class="players">';
    team.players.forEach(function (p) {
      var st = p.id === team.host ? 'host' : (p.ready ? 'ready' : 'waiting');
      h += '<li class="' + (p.connected ? '' : 'offline') + '">' + playerChip(p) + ' <em>' + (p.connected ? st : 'offline') + '</em></li>';
    });
    h += '</ul>';
    if (msg) h += '<p class="bad">' + esc(msg) + '</p>';
    var me = playerById(T.myId());
    if (amHost()) {
      h += '<p><label>Level <select id="teamLevel">';
      team.levels.forEach(function (l, i) { h += '<option value="' + i + '"' + (i === teamLevelSel ? ' selected' : '') + '>' + l.id + '. ' + esc(l.title) + '</option>'; });
      h += '</select></label></p><div class="row"><button data-act="teamStart">Start level</button>';
    } else {
      h += '<div class="row"><button data-act="teamReady">' + (me && me.ready ? 'Not ready' : 'Ready') + '</button>';
    }
    overlay.innerHTML = h + '<button data-act="teamLeave">Leave room</button></div>';
  }

  function teamBar() {
    var bar = $('teamBar');
    if (!team || team.phase === 'lobby') { bar.className = 'hidden'; return; }
    var h = '<div class="chips">';
    team.players.forEach(function (p) {
      var v = team.votes[p.id];
      h += '<span class="chip' + (p.connected ? '' : ' offline') + (T && p.id === T.myId() ? ' me' : '') + '">' + playerChip(p) +
        (v && G.nodes[v] ? ' <small>' + esc(G.nodes[v].label) + '</small>' : '') + '</span>';
    });
    h += '</div><div class="reacts">';
    TEAM_REACTIONS.forEach(function (t, i) { h += '<button type="button" data-react="' + i + '">' + esc(t) + '</button>'; });
    bar.innerHTML = h + '<button type="button" data-act="teamLeave">Leave</button></div>';
    bar.className = '';
  }

  function teamApply(st) {
    team = st;
    if (mode !== 'team') { mode = 'team'; resetRun(); }
    if (st.phase === 'lobby') { s = null; anim = null; teamBar(); showTeam(); return; }
    var li = A.indexById(D.levels, st.levelId), l = D.levels[li];
    if (!l) return;
    if (!s || s.teamRound !== st.round) {
      s = { idx: li, level: l, path: st.path.slice(), knowledge: st.knowledge, spent: st.spent, collected: Object.assign({}, st.collected),
            over: false, hint: '', hintUsed: false, g: levelGraph(l), t0: Date.now(), tEnd: 0, rivalWon: false, rivalPath: null,
            teamRound: st.round, fxDone: Object.assign({}, st.collected), maxK: st.knowledge };
      anim = null; menuOpen = false;
      overlay.className = 'hidden';
    } else {
      var from = current(), grew = st.path.length === s.path.length + 1;
      s.path = st.path.slice(); s.knowledge = st.knowledge; s.spent = st.spent; s.collected = Object.assign({}, st.collected);
      if (grew && !anim) {
        anim = { from: from, to: current(), t: 0 };
        facing = pos(anim.to).x >= pos(from).x ? 1 : -1;
        FX.play('hop');
      } else if (grew || st.path.length !== s.path.length) anim = null;
    }
    var wasOver = s.over;
    s.over = st.phase !== 'playing';
    if (s.over && !wasOver) s.tEnd = Date.now();
    if (!s.over && !wasOver) overlay.className = 'hidden';
    var first = lastRseq < 0;
    st.reactions.forEach(function (r) {
      if (r.seq <= lastRseq || first) return;
      var p = playerById(r.pid), cp = pos(current());
      var slot = team.players.indexOf(p);
      FX.floatText(cp.x + (slot - 3.5) * 22, cp.y - 60, TEAM_REACTIONS[r.r] || '', p ? FX.safeColor(p.color) : '#fff');
    });
    lastRseq = st.reactions.length ? st.reactions[st.reactions.length - 1].seq : Math.max(lastRseq, 0);
    teamBar(); updateHud();
    if (s.over && !anim) showTeamResult();
  }

  function arriveTeam(node) {
    anim = null; s.land = 1;
    var np = pos(node);
    FX.spawn(np.x, np.y + 4, 8, ['#d9cdb8', '#b9a98c'], { dir: -Math.PI / 2, spread: 3.1, speed: 50, gravity: 60, life: 0.5, size: 2.5 });
    var t = s.level.tokens[node];
    if (t && s.collected[node] && !s.fxDone[node]) {
      s.fxDone[node] = true;
      FX.spawn(np.x, np.y - 20, 18, ['#ffd84a', '#fff4b0', '#ffffff'], { speed: 110, life: 0.8, size: 3 });
      FX.floatText(np.x, np.y - 44, '+' + t, '#ffd84a');
      FX.play('token');
    }
    updateHud();
    if (s.over) showTeamResult();
  }

  function showTeamResult() {
    if (!team || !s || !team.result) return;
    var st = team, r = st.result, l = s.level, h;
    if (st.phase === 'won') {
      if (!s.fxEnd) {
        s.fxEnd = true;
        var gp = pos(l.goal);
        FX.spawn(gp.x, gp.y, 70, ['#ff6b6b', '#ffd84a', '#6dff8a', '#6db8ff', '#d98cff'], { speed: 220, lift: 120, gravity: 220, life: 1.4, size: 3.5, square: true });
        FX.play('win');
      }
      var p = A.par(r.optimal), stars = A.stars(r.steps, p, false), starStr = '';
      for (var i = 0; i < 3; i++) starStr += '<span class="star' + (i < stars ? ' on' : '') + '" style="animation-delay:' + (i * 0.25) + 's">' + FX.starSvg(i < stars, 32) + '</span>';
      h = '<h2 class="good">Team cleared the level!</h2><p><b>Original:</b> ' + esc(l.baseSentence) + '</p>' +
        '<p><b>Improved:</b> ' + esc(r.sentence) + '</p><p><b>How the graph helped:</b> ' + esc(r.explain) + '</p>' +
        '<p>Steps: ' + r.steps + ' (best possible ' + r.optimal + '). Team score: <b>' + r.score + '</b></p><p class="stars">' + starStr + '</p>';
    } else {
      if (!s.fxEnd) { s.fxEnd = true; FX.addShake(8); FX.play('lose'); }
      h = '<h2 class="bad">The team ran out of knowledge</h2><p>Path: ' + esc(st.path.map(function (n) { return G.nodes[n].label; }).join(' > ')) + '</p>' +
        '<p>Tip: collect gold tokens and avoid detours.</p>';
    }
    if (st.board.length) {
      h += '<h3>Room leaderboard</h3><table><tr><th>#</th><th>Level</th><th>Score</th><th>Steps</th><th>Team</th></tr>';
      st.board.forEach(function (b, i) {
        h += '<tr><td>' + (i + 1) + '</td><td>' + esc(b.title) + '</td><td>' + b.score + '</td><td>' + b.steps + '</td><td>' + b.team + '</td></tr>';
      });
      h += '</table>';
    }
    if (amHost()) h += '<div class="row"><button data-act="teamNext">Next level</button><button data-act="teamRetry">Replay</button><button data-act="teamLobby">Lobby</button>';
    else h += '<p>Waiting for the host to pick the next level.</p><div class="row">';
    overlay.innerHTML = h + '<button data-act="teamLeave">Leave room</button></div>';
    overlay.className = '';
  }

  function teamLevelIdx(delta) {
    var i = 0;
    team.levels.forEach(function (l, k) { if (l.id === team.levelId) i = k; });
    return (i + delta + team.levels.length) % team.levels.length;
  }

  function teamErr(r) { if (r && r.error) { if (team && team.phase === 'lobby') showTeam(r.error); else FX.floatText(W / 2, 40, r.error, '#ff8a8a'); } }

  function teamOverlayAct(act, ev) {
    if (act === 'team') { teamAvail = null; showTeam(); }
    else if (act === 'teamCreate' || act === 'teamJoin') {
      var nm = $('teamName'), cd = $('teamCode');
      teamName = nm ? nm.value : '';
      var code = cd ? cd.value.trim().toUpperCase() : '';
      if (act === 'teamJoin' && !/^[A-Z]{4}$/.test(code)) return showTeam('Enter the 4 letter room code.');
      var pr = act === 'teamCreate' ? T.create(teamName) : T.join(code, teamName);
      pr.then(function (r) { if (r.error) showTeam(r.error); });
    }
    else if (act === 'teamReady') { var me = playerById(T.myId()); T.ready(!(me && me.ready)).then(teamErr); }
    else if (act === 'teamStart') T.start(teamLevelSel).then(teamErr);
    else if (act === 'teamNext') T.start(teamLevelIdx(1)).then(teamErr);
    else if (act === 'teamRetry') T.start(teamLevelIdx(0)).then(teamErr);
    else if (act === 'teamLobby') T.lobby().then(teamErr);
    else if (act === 'teamLeave') { leaveTeam(); showMenu(); }
  }

  if (T) {
    T.onState(teamApply);
    T.onClose(function () { leaveTeam(); teamAvail = true; showTeam('The room closed.'); });
  }

  function drawTeamMarks(opts) {
    var byNode = {};
    team.players.forEach(function (p, i) {
      if (!p.connected) return;
      var v = team.votes[p.id], node = v || p.hover;
      if (!node || !G.nodes[node]) return;
      (byNode[node] = byNode[node] || []).push({ p: p, voted: !!v });
    });
    Object.keys(byNode).forEach(function (id) {
      var np = pos(id), list = byNode[id], votes = 0;
      list.forEach(function (m, i) {
        var a = -Math.PI / 2 - 0.9 + i * 0.7, rr = 34;
        var x = np.x + Math.cos(a) * rr, y = np.y + Math.sin(a) * rr;
        if (m.voted) votes++;
        FX.drawMarker(ctx, x, y, m.voted ? 9 : 7, m.p.color, m.p.shape, m.p.name, { ring: !m.voted, alpha: m.voted ? 1 : 0.85 });
      });
      if (votes && opts.indexOf(id) >= 0) {
        ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
        FX.outlineText(ctx, votes + '/' + needed(), np.x, np.y - 40 - Math.floor((list.length - 1) / 6) * 0, '#ffd84a');
      }
    });
    if (team.deadline && !s.over) {
      var frac = Math.max(0, Math.min(1, (team.deadline - T.serverNow()) / 5000));
      ctx.fillStyle = 'rgba(255,216,74,0.85)'; ctx.fillRect(0, 0, W * frac, 4);
    }
  }

  function teamStatus() {
    if (!team || s.over) return '';
    var n = Object.keys(team.votes).length;
    if (!team.deadline) return 'Team: vote for the next hop';
    return 'Team: ' + n + ' vote(s), need ' + needed() + ', ' + Math.max(0, Math.ceil((team.deadline - T.serverNow()) / 1000)) + 's';
  }

  function teamClick(x, y) {
    options().forEach(function (e) {
      var p = pos(e.to);
      if (Math.hypot(p.x - x, p.y - y) < 28) { FX.play('click'); T.vote(e.to).then(teamErr); }
    });
  }

  function options() { return KG.neighbors(s.g, current()); }

  var FX = window.KGFX;
  var clock = 0, lastTs = 0, tokenSeen = {};
  var HOP_MS = 520;

  function burstAt(id, n, colors, o) { var p = pos(id); FX.spawn(p.x, p.y, n, colors, o); }

  function draw(ts) {
    var dt = lastTs ? Math.min(0.05, Math.max(0, (ts - lastTs) / 1000)) : 0.016;
    lastTs = ts || 0; clock += dt;
    FX.update(dt);
    var so = FX.shakeOffset();
    if (canvas.width !== Math.round(W * FX.dprFor(window.devicePixelRatio))) fitCanvas();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    FX.drawBackground(ctx, W, H, FX.animTime(clock), 212);
    if (!s) { requestAnimationFrame(draw); return; }
    ctx.translate(so.x, so.y);
    var elapsed = (s.over ? s.tEnd : Date.now()) - s.t0;
    $('timer').textContent = (elapsed / 1000).toFixed(1) + 's';
    var rivalNode = null;
    if (s.rivalPath && s.rivalPath.length > 1) {
      var rivalMs = A.rivalInterval(difficulty);
      rivalNode = s.rivalPath[A.rivalHops(elapsed, rivalMs, s.rivalPath.length)];
      if (!s.over && !s.rivalWon && A.rivalFinished(elapsed, rivalMs, s.rivalPath.length)) { s.rivalWon = true; updateHud(); FX.play('lose'); }
    }
    var opts = options().map(function (e) { return e.to; });
    var cur = current();
    var pulse = 0.5 + 0.5 * Math.sin(clock * 4);
    // node halos in theme colors
    Object.keys(G.nodes).forEach(function (id) {
      var n = G.nodes[id], p = pos(id);
      if (n.learned && !s.level.generated) return;
      var gr = ctx.createRadialGradient(p.x, p.y, 8, p.x, p.y, 44);
      gr.addColorStop(0, D.themes[n.theme].color); gr.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.22; ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(p.x, p.y, 44, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    });
    // edges: curved, reverse edges bend opposite ways, flowing dots on reachable ones
    s.g.edges.forEach(function (e) {
      var a = pos(e.from), b = pos(e.to);
      var active = e.from === cur && !s.over;
      var c = FX.drawEdge(ctx, a, b, {
        color: active ? (e.learned ? '#7dffd0' : '#ffffff') : (e.learned ? 'rgba(78,203,154,0.4)' : 'rgba(255,255,255,0.18)'),
        width: active ? 2.5 : 1.2, dash: e.learned ? [6, 5] : null, t: clock, flow: active, flowColor: e.learned ? '#7dffd0' : '#ffd84a'
      });
      if (active) {
        var lp = FX.quadAt(a, c, b, 0.5);
        ctx.font = '12px sans-serif'; ctx.textAlign = 'center';
        FX.outlineText(ctx, e.rel, lp.x, lp.y - 5, '#ffd84a');
      }
    });
    // glowing trail along visited edges, older hops dimmer
    ctx.save();
    ctx.lineCap = 'round'; ctx.shadowColor = '#ffd84a'; ctx.shadowBlur = 10; ctx.lineWidth = 4;
    for (var pi = 0; pi < s.path.length - 1; pi++) {
      var ta = pos(s.path[pi]), tb = pos(s.path[pi + 1]);
      ctx.strokeStyle = 'rgba(255,216,74,' + (0.25 + 0.55 * (pi + 1) / (s.path.length - 1)).toFixed(2) + ')';
      ctx.beginPath(); ctx.moveTo(ta.x, ta.y); ctx.lineTo(tb.x, tb.y); ctx.stroke();
    }
    ctx.restore();
    // nodes
    ctx.font = '13px sans-serif'; ctx.textAlign = 'center';
    Object.keys(G.nodes).forEach(function (id) {
      var n = G.nodes[id], p = pos(id);
      if (n.learned && !s.level.generated) return;
      var visited = s.path.indexOf(id) >= 0;
      var idx = opts.indexOf(id);
      var reach = idx >= 0 && !s.over;
      if (reach) {
        ctx.fillStyle = 'rgba(255,255,255,' + (0.1 + 0.18 * pulse).toFixed(2) + ')';
        ctx.beginPath(); ctx.arc(p.x, p.y, 28 + 4 * pulse, 0, Math.PI * 2); ctx.fill();
      }
      FX.drawNode(ctx, p.x, p.y, 22, D.themes[n.theme].color, n.theme, { dim: !visited, hideIcon: reach });
      if (reach) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(p.x, p.y, 22, 0, Math.PI * 2); ctx.stroke(); }
      if (id === s.level.goal) {
        ctx.strokeStyle = '#6dff8a'; ctx.lineWidth = 4;
        ctx.shadowColor = '#6dff8a'; ctx.shadowBlur = 8 + 10 * pulse;
        ctx.beginPath(); ctx.arc(p.x, p.y, 27 + 2 * pulse, 0, Math.PI * 2); ctx.stroke();
        ctx.shadowBlur = 0;
      }
      if (s.level.tokens[id] && !s.collected[id]) {
        var by = FX.isReduced() ? 0 : Math.sin(clock * 3 + p.x) * 2;
        FX.drawStar(ctx, p.x + 18, p.y - 18 + by, 13, '#ffd84a', '#b8860b');
        ctx.fillStyle = '#222'; ctx.font = 'bold 11px sans-serif'; ctx.fillText('+' + s.level.tokens[id], p.x + 18, p.y - 15 + by); ctx.font = '13px sans-serif';
      }
      FX.outlineText(ctx, n.label, p.x, p.y + 40, '#fff');
      if (reach) { ctx.font = 'bold 15px sans-serif'; FX.outlineText(ctx, String(idx + 1), p.x, p.y + 5, '#fff'); ctx.font = '13px sans-serif'; }
    });
    if (mode === 'team' && team) { drawTeamMarks(opts); $('stats').textContent = teamStatus(); }
    // monkeys
    var mp, sx = 1, sy = 1, bobY = 0;
    var reduced = FX.isReduced();
    if (anim) {
      anim.t += dt * 1000 / HOP_MS;
      var a = pos(anim.from), b = pos(anim.to), t = Math.min(1, anim.t);
      var te = FX.ease.inOutQuad(t);
      mp = { x: a.x + (b.x - a.x) * te, y: a.y + (b.y - a.y) * te - Math.sin(t * Math.PI) * 30 };
      var st = Math.sin(t * Math.PI);
      sy = 1 + 0.18 * st; sx = 1 - 0.12 * st;
      if (t < 0.15) { sy = 1 - 0.2 * (1 - t / 0.15); sx = 1 + 0.15 * (1 - t / 0.15); }
      if (anim.t >= 1) arrive();
    } else {
      var c = pos(cur); mp = { x: c.x, y: c.y };
      if (s.land > 0) { s.land = Math.max(0, s.land - dt * 4); sy = 1 - 0.2 * s.land; sx = 1 + 0.15 * s.land; }
      if (!reduced) bobY = Math.sin(clock * 3) * 1.5;
    }
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    var gp = anim ? pos(anim.from) : mp;
    if (anim) { var gb = pos(anim.to); var gt = FX.ease.inOutQuad(anim.t); gp = { x: gp.x + (gb.x - gp.x) * gt, y: gp.y + (gb.y - gp.y) * gt }; }
    ctx.beginPath(); ctx.ellipse(gp.x, gp.y + 2, 12, 4, 0, 0, Math.PI * 2); ctx.fill();
    if (rivalNode && G.nodes[rivalNode]) {
      var rp = pos(rivalNode);
      FX.drawMonkey(ctx, rp.x + 22, rp.y + 6, { facing: -1, tint: '#6a6fb8', dark: '#3c3f80', t: clock, bob: reduced ? 0 : Math.sin(clock * 3 + 1) * 1.5 });
    }
    FX.drawMonkey(ctx, mp.x, mp.y + 4, { facing: facing, sx: sx, sy: sy, t: clock, bob: bobY });
    FX.drawParticles(ctx);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    requestAnimationFrame(draw);
  }

  canvas.addEventListener('click', function (ev) {
    if (!s || s.over) return;
    var r = canvas.getBoundingClientRect();
    var x = (ev.clientX - r.left) * W / r.width, y = (ev.clientY - r.top) * H / r.height;
    if (mode === 'team') return teamClick(x, y);
    options().forEach(function (e) {
      var p = pos(e.to);
      if (Math.hypot(p.x - x, p.y - y) < 28) move(e.to);
    });
    updateHud();
  });

  document.addEventListener('keydown', function (ev) {
    if (!s || s.over || overlay.className !== 'hidden') return;
    var i = parseInt(ev.key, 10);
    if (i >= 1 && options()[i - 1]) {
      if (mode === 'team') { FX.play('click'); T.vote(options()[i - 1].to).then(teamErr); } else { move(options()[i - 1].to); updateHud(); }
    }
  });

  canvas.addEventListener('mousemove', function (ev) {
    if (mode !== 'team' || !s || s.over || !T) return;
    var r = canvas.getBoundingClientRect();
    var x = (ev.clientX - r.left) * W / r.width, y = (ev.clientY - r.top) * H / r.height, hit = null;
    options().forEach(function (e) { var p = pos(e.to); if (Math.hypot(p.x - x, p.y - y) < 28) hit = e.to; });
    T.hover(hit);
  });
  canvas.addEventListener('mouseleave', function () { if (mode === 'team' && T) T.hover(null); });
  $('teamBar').addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t.getAttribute) return;
    var rc = t.getAttribute('data-react');
    if (rc !== null && T) { FX.play('click'); T.react(parseInt(rc, 10)).then(teamErr); }
    else if (t.getAttribute('data-act') === 'teamLeave') { leaveTeam(); showMenu(); }
  });
  overlay.addEventListener('change', function (ev) {
    if (ev.target && ev.target.id === 'teamLevel') teamLevelSel = parseInt(ev.target.value, 10) || 0;
  });

  $('hintBtn').addEventListener('click', function () {
    if (!s || s.over || s.knowledge <= HINT_COST) return;
    s.knowledge -= HINT_COST; s.hintUsed = true; s.hint = 'Hint: ' + s.level.hint;
    updateHud();
  });
  $('menuBtn').addEventListener('click', function () { FX.play('click'); showMenu(); });
  function syncMute() { $('muteBtn').textContent = 'Sound: ' + (FX.isMuted() ? 'off' : 'on'); }
  $('muteBtn').addEventListener('click', function () { FX.setMuted(!FX.isMuted()); syncMute(); FX.play('click'); });
  syncMute();

  overlay.addEventListener('click', function (ev) {
    var act = ev.target.getAttribute && ev.target.getAttribute('data-act');
    if (!act) return;
    FX.play('click');
    if (act.indexOf('team') === 0) return teamOverlayAct(act, ev);
    if (act === 'level') { mode = 'free'; resetRun(); startLevel(parseInt(ev.target.getAttribute('data-i'), 10)); }
    else if (act === 'daily') {
      applyPending();
      var di = A.dailyLevelIndex(today(), D.levels);
      mode = 'daily'; resetRun(); startLevel(di, true);
      if (s) s.dailyDate = today();
    }
    else if (act === 'endless') { mode = 'endless'; resetRun(); startLevel(0); }
    else if (act === 'next') {
      var id = s.level.id;
      applyPending();
      var ni = nextIdx();
      if (mode === 'daily') mode = 'free';
      if (ni < 0) showMenu(); else startLevel(ni, true);
    }
    else if (act === 'retry') {
      var ri = A.indexById(D.levels, s.level.id);
      var wasDaily = mode === 'daily', dd = s.dailyDate;
      if (ri < 0) showMenu(); else { startLevel(ri, true); if (wasDaily && s) s.dailyDate = dd; }
    }
    else if (act === 'menu') showMenu();
    else if (act === 'race') { raceOn = !raceOn; showMenu(); }
    else if (act === 'diff') { difficulty = difficulty === 'easy' ? 'normal' : difficulty === 'normal' ? 'hard' : 'easy'; showMenu(); }
    else if (act === 'mute') { FX.setMuted(!FX.isMuted()); syncMute(); showMenu(); }
    else if (act === 'board') showBoard();
    else if (act === 'badges') showBadges();
    else if (act === 'saveScore') {
      var inp = $('initials');
      A.addLeaderboard(data, inp ? inp.value : '', run.points, run.cleared, today());
      persist(); showBoard();
    }
    else if (act === 'copy') {
      var btn = ev.target;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(lastShare).then(function () { btn.textContent = 'Copied!'; },
          function () { btn.textContent = 'Select the text above to copy'; });
      } else btn.textContent = 'Select the text above to copy';
    }
  });

  function setStatus(t) { $('studyStatus').textContent = t; }

  function learnedCount() {
    return G.edges.filter(function (e) { return e.learned && !e.inferred; }).length;
  }

  function addGeneratedLevels() {
    if (!L) return;
    D.levels.length = BASE_LEVELS;
    var gen = L.validLevels(G, L.generateLevels(G, 4, D.levels.length + 1, D.levels));
    gen.forEach(function (l) { D.levels.push(l); });
  }

  // Study works on a copy of the graph. The copy replaces the live graph only while no level is
  // being played, so the player, hints and levels never point at deleted nodes or edges.
  function applyPending() {
    if (!pending) return false;
    G.nodes = pending.nodes; G.edges = pending.edges;
    pending = null;
    addGeneratedLevels();
    L.save(G, studied);
    return true;
  }

  function studyNow() {
    if (!L || studying) return;
    if (typeof fetch !== 'function') { setStatus('Study: offline'); return; }
    var titles = L.nextTitles(G, studied, SESSION_PAGES);
    if (!titles.length) { setStatus('Study: nothing new (' + learnedCount() + ' facts known)'); return; }
    studying = true;
    $('studyBtn').disabled = true;
    setStatus('Study: learning...');
    var p, work;
    try {
      work = L.cloneGraph(G);
      p = L.study(work, titles, studied, { fetchFn: function (u, o) { return fetch(u, o); }, delayMs: STUDY_DELAY });
    } catch (e) { p = Promise.reject(e); }
    p.then(function (r) {
      pending = work;
      if (menuOpen || !s) { if (applyPending()) s = null; }
      setStatus(r.pages === 0 ? 'Study: offline' :
        'Study: learned ' + r.addedEdges + ' new facts (' + learnedCount() + ' total)');
      if (menuOpen) showMenu();
    }).catch(function () { setStatus('Study: offline'); }).then(function () {
      studying = false; $('studyBtn').disabled = false;
    });
  }

  $('studyBtn').addEventListener('click', studyNow);

  var lg = '';
  Object.keys(D.themes).forEach(function (k) {
    lg += '<span><span class="dot" style="background:' + D.themes[k].color + '"></span>' + D.themes[k].name + '</span>';
  });
  $('legend').innerHTML = lg + '<span>Gold = knowledge token. Green ring = goal.</span>';

  if (L) {
    try {
      var stored = L.load(G);
      studied = stored.studied;
      L.improve(G);
      addGeneratedLevels();
      if (learnedCount()) setStatus('Study: ' + learnedCount() + ' facts from memory');
    } catch (e) { /* ignore corrupt knowledge */ }
  } else {
    $('studyBtn').style.display = 'none';
  }

  showMenu();
  requestAnimationFrame(draw);
  setTimeout(studyNow, 1000);
})();
