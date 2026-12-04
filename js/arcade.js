(function (root) {
  'use strict';
  var STORE_KEY = 'kg-scores-v1';
  var RANKS = [
    { min: 0, title: 'Novice Monkey' }, { min: 150, title: 'Banana Scout' },
    { min: 400, title: 'Vine Swinger' }, { min: 900, title: 'Graph Walker' },
    { min: 1800, title: 'Reasoning Ape' }, { min: 3500, title: 'Graph Grandmaster' }
  ];
  var BADGES = {
    first_ace: 'First Ace: finish a level at par with no hint (3 stars)',
    streak3: '3-Win Streak: three par-or-better levels in a row',
    cross3: 'Cross all 3 graphs: one path through Animals, Nature and Science',
    no_hint_run: 'No-Hint Run: three levels in a row without a hint',
    learned_finder: 'Learned-Fact Finder: win using a fact learned from Wikipedia',
    daily3: 'Daily 3 Days: a daily streak of three days'
  };
  var DIFFICULTY = { easy: 2600, normal: 1700, hard: 1000 };

  function par(optimalSteps) { return Math.max(1, Math.floor(Number(optimalSteps) || 1)); }

  function golfTerm(steps, p) {
    var d = steps - p;
    if (d <= -2 || (steps === 1 && p > 1)) return 'Ace';
    if (d === -1) return 'Birdie';
    if (d === 0) return 'Par';
    if (d === 1) return 'Bogey';
    return 'Double bogey+';
  }

  function stars(steps, p, hintUsed) {
    var d = steps - p;
    if (d <= 0 && !hintUsed) return 3;
    if (d <= 0 || d === 1) return 2;
    return 1;
  }

  // streak = consecutive par-or-better levels. x1 for 0-1, then +0.5 per level, capped at x3.
  function comboMultiplier(streak) {
    var n = Math.max(0, Math.floor(Number(streak) || 0));
    return Math.min(3, 1 + Math.max(0, n - 1) * 0.5);
  }

  function parSeconds(p) { return 6 + 4 * par(p); }

  function speedBonus(secondsTaken, parSecs) {
    var t = Number(secondsTaken), p = Number(parSecs);
    if (!isFinite(t) || !isFinite(p)) return 0;
    return Math.max(0, Math.round((p - t) * 2));
  }

  // Layered on top of KG.scorePath: base score, star bonus and speed bonus, times the combo.
  function totalScore(baseScore, starCount, combo, speed) {
    var b = Math.max(0, Number(baseScore) || 0);
    var st = Math.max(0, Math.min(3, Number(starCount) || 0));
    var c = Math.max(1, Number(combo) || 1);
    return Math.round((b + st * 20 + Math.max(0, Number(speed) || 0)) * c);
  }

  function rankFor(points) {
    var r = RANKS[0];
    RANKS.forEach(function (x) { if (points >= x.min) r = x; });
    return r.title;
  }

  // Deterministic rng (mulberry32 seeded by an FNV-1a hash of the string).
  function seededRng(str) {
    var h = 2166136261, i;
    str = String(str);
    for (i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    var a = h >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Same level for everybody on a date. Generated (per-device) levels are excluded.
  function dailyLevelIndex(dateString, levels) {
    var pool = [];
    levels.forEach(function (l, i) { if (!l.generated) pool.push(i); });
    if (!pool.length) return levels.length ? 0 : -1;
    return pool[Math.floor(seededRng('monkey-daily-' + dateString)() * pool.length)];
  }

  function dayNumber(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d));
    return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : NaN;
  }

  // Returns the new streak when a daily is won on `today`.
  function nextDailyStreak(lastDate, streak, today) {
    if (lastDate === today) return Math.max(1, streak || 1);
    var diff = dayNumber(today) - dayNumber(lastDate);
    return diff === 1 ? (streak || 0) + 1 : 1;
  }

  function shareText(r) {
    var st = '';
    for (var i = 0; i < 3; i++) st += i < r.stars ? '\uD83C\uDF4C' : '\u2B1B';
    return 'Monkey Reasoner Daily ' + r.date + '  ' + r.stars + ' stars  ' + String(r.term).toLowerCase() +
      '  ' + Number(r.seconds).toFixed(1) + 's  ' + st + (r.streak > 1 ? '  streak ' + r.streak : '');
  }

  // Race: rival hops along the shortest path, one hop per interval.
  function rivalInterval(difficulty) { return DIFFICULTY[difficulty] || DIFFICULTY.normal; }
  function rivalHops(elapsedMs, intervalMs, pathLen) {
    var hops = Math.floor(Math.max(0, elapsedMs) / intervalMs);
    return Math.min(hops, Math.max(0, pathLen - 1));
  }
  function rivalFinished(elapsedMs, intervalMs, pathLen) {
    return pathLen > 1 && rivalHops(elapsedMs, intervalMs, pathLen) >= pathLen - 1;
  }

  function indexById(levels, id) {
    for (var i = 0; i < levels.length; i++) if (levels[i].id === id) return i;
    return -1;
  }
  // Index of the level with the next higher id than currentId, or -1.
  // Optional filter(level) limits the candidates (endless uses it to skip generated levels).
  function nextLevelIndex(levels, currentId, filter) {
    var bi = -1;
    levels.forEach(function (l, i) {
      if (filter && !filter(l)) return;
      if (l.id > currentId && (bi < 0 || l.id < levels[bi].id)) bi = i;
    });
    return bi;
  }

  function initials(name) {
    var t = String(name == null ? '' : name).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
    return t || 'AAA';
  }

  // ---- persistence ----
  function emptyData() {
    return { best: {}, top: [], daily: { last: '', streak: 0, results: {} }, points: 0, badges: {} };
  }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : 0; }

  function sanitize(raw) {
    var d = emptyData();
    if (!raw || typeof raw !== 'object') return d;
    if (raw.best && typeof raw.best === 'object') {
      Object.keys(raw.best).forEach(function (k) {
        var b = raw.best[k];
        if (b && typeof b === 'object') d.best[k] = { score: num(b.score), stars: Math.max(0, Math.min(3, num(b.stars))) };
      });
    }
    if (Array.isArray(raw.top)) {
      d.top = raw.top.filter(function (e) { return e && typeof e === 'object'; }).map(function (e) {
        return { name: initials(e.name), score: num(e.score), levels: num(e.levels), date: String(e.date || '').slice(0, 10) };
      }).sort(function (a, b) { return b.score - a.score; }).slice(0, 10);
    }
    if (raw.daily && typeof raw.daily === 'object') {
      d.daily.last = typeof raw.daily.last === 'string' ? raw.daily.last.slice(0, 10) : '';
      d.daily.streak = Math.max(0, num(raw.daily.streak));
      if (raw.daily.results && typeof raw.daily.results === 'object') {
        Object.keys(raw.daily.results).slice(-30).forEach(function (k) {
          var r = raw.daily.results[k];
          if (r && typeof r === 'object') d.daily.results[k.slice(0, 10)] = { score: num(r.score), stars: num(r.stars) };
        });
      }
    }
    d.points = Math.max(0, num(raw.points));
    if (raw.badges && typeof raw.badges === 'object') {
      Object.keys(BADGES).forEach(function (k) { if (raw.badges[k]) d.badges[k] = true; });
    }
    return d;
  }

  function load(storage) {
    try {
      var t = storage && storage.getItem(STORE_KEY);
      return t ? sanitize(JSON.parse(t)) : emptyData();
    } catch (e) { return emptyData(); }
  }
  function save(storage, data) {
    try { storage.setItem(STORE_KEY, JSON.stringify(data)); return true; } catch (e) { return false; }
  }

  // Updates per-level best. Returns true when the score is a new record.
  function recordLevel(data, levelId, score, starCount) {
    var b = data.best[levelId];
    var record = !b || score > b.score;
    if (record) data.best[levelId] = { score: score, stars: starCount };
    else if (starCount > b.stars) b.stars = starCount;
    return record;
  }

  // Session combo accounting for a win. A level only grows the combo (or the no-hint
  // streak) if it is not already part of the current chain, so replaying or alternating
  // between two levels cannot farm the multiplier or the no-hint badge. A miss resets the chain.
  function advanceRun(run, levelId, onPar, hintUsed) {
    if (!run.comboIds) run.comboIds = {};
    if (!run.hintIds) run.hintIds = {};
    if (!onPar) { run.combo = 0; run.comboIds = {}; }
    else if (!run.comboIds[levelId]) { run.combo += 1; run.comboIds[levelId] = true; }
    if (hintUsed) { run.noHint = 0; run.hintIds = {}; }
    else if (!run.hintIds[levelId]) { run.noHint += 1; run.hintIds[levelId] = true; }
    run.lastId = levelId;
    return run;
  }
  // Decides what a finished level does to the run. Pure apart from mutating `run`.
  // Returns {over, replay}: over ends an endless run, replay says whether Replay/Try again is offered.
  function resolveFinish(run, mode, won, levelId, onPar, hintUsed) {
    var endless = mode === 'endless';
    if (won) {
      advanceRun(run, levelId, onPar, hintUsed);
      return { over: false, replay: !endless };
    }
    run.combo = 0; run.noHint = 0; run.comboIds = {}; run.hintIds = {};
    if (endless) run.lives -= 1;
    return { over: endless && run.lives <= 0, replay: !endless };
  }
  // Records a win and adds lifetime points only for the improvement over the previous best.
  function settleWin(data, levelId, total, starCount) {
    var b = data.best[levelId];
    var gained = Math.max(0, total - (b ? b.score : 0));
    var record = recordLevel(data, levelId, total, starCount);
    data.points += gained;
    return { record: record, gained: gained };
  }

  function addLeaderboard(data, name, score, levels, date) {
    data.top.push({ name: initials(name), score: Math.max(0, Math.round(score)), levels: levels || 0, date: date || '' });
    data.top.sort(function (a, b) { return b.score - a.score; });
    data.top = data.top.slice(0, 10);
  }
  function qualifiesForLeaderboard(data, score) {
    return score > 0 && (data.top.length < 10 || score > data.top[data.top.length - 1].score);
  }

  // ctx: {stars, themesCrossed, usedLearned, comboStreak, noHintStreak}. Returns newly earned badge ids.
  function checkAchievements(data, ctx) {
    var won = [];
    function give(id, ok) { if (ok && !data.badges[id]) { data.badges[id] = true; won.push(id); } }
    give('first_ace', ctx.stars === 3);
    give('streak3', ctx.comboStreak >= 3);
    give('cross3', ctx.themesCrossed >= 3);
    give('no_hint_run', ctx.noHintStreak >= 3);
    give('learned_finder', !!ctx.usedLearned);
    give('daily3', data.daily.streak >= 3);
    return won;
  }

  var api = {
    STORE_KEY: STORE_KEY, BADGES: BADGES, RANKS: RANKS, DIFFICULTY: DIFFICULTY,
    par: par, golfTerm: golfTerm, stars: stars, comboMultiplier: comboMultiplier,
    parSeconds: parSeconds, speedBonus: speedBonus, totalScore: totalScore, rankFor: rankFor,
    seededRng: seededRng, dailyLevelIndex: dailyLevelIndex, nextDailyStreak: nextDailyStreak,
    shareText: shareText, rivalInterval: rivalInterval, rivalHops: rivalHops, rivalFinished: rivalFinished,
    indexById: indexById, nextLevelIndex: nextLevelIndex, initials: initials,
    emptyData: emptyData, sanitize: sanitize, load: load, save: save, recordLevel: recordLevel, advanceRun: advanceRun, resolveFinish: resolveFinish, settleWin: settleWin,
    addLeaderboard: addLeaderboard, qualifiesForLeaderboard: qualifiesForLeaderboard,
    checkAchievements: checkAchievements
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.KGARC = api;
})(typeof window !== 'undefined' ? window : globalThis);
