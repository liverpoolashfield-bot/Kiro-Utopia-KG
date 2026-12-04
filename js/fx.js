// Procedural art, particles and WebAudio synth. No assets. Global KGFX.
(function (root) {
  'use strict';
  var MAX_P = 200, MAX_F = 24;
  var reduced = false;
  try { reduced = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { reduced = false; }
  var parts = [], floats = [], shake = 0;

  function spawn(x, y, n, colors, o) {
    o = o || {};
    if (reduced) n = Math.min(n, 4);
    for (var i = 0; i < n; i++) {
      if (parts.length >= MAX_P) parts.shift();
      var a = o.dir !== undefined ? o.dir + (Math.random() - 0.5) * (o.spread || 1) : Math.random() * Math.PI * 2;
      var v = (o.speed || 90) * (0.4 + Math.random() * 0.8);
      parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (o.lift || 0),
        g: o.gravity === undefined ? 160 : o.gravity, life: 0, max: (o.life || 0.7) * (0.7 + Math.random() * 0.6),
        r: (o.size || 3) * (0.6 + Math.random() * 0.8), c: colors[i % colors.length], sq: !!o.square });
    }
  }
  function floatText(x, y, text, color) {
    if (floats.length >= MAX_F) floats.shift();
    floats.push({ x: x, y: y, text: text, color: color || '#ffd84a', life: 0, max: 1.1 });
  }
  function update(dt) {
    var i, p;
    for (i = parts.length - 1; i >= 0; i--) {
      p = parts[i]; p.life += dt;
      if (p.life >= p.max) { parts.splice(i, 1); continue; }
      p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
    }
    for (i = floats.length - 1; i >= 0; i--) {
      floats[i].life += dt; floats[i].y -= 28 * dt;
      if (floats[i].life >= floats[i].max) floats.splice(i, 1);
    }
    shake = Math.max(0, shake - dt * 24);
  }
  function drawParticles(ctx) {
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
      ctx.fillStyle = p.c;
      if (p.sq) ctx.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 1.4);
      else { ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.2832); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
    ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center';
    for (var j = 0; j < floats.length; j++) {
      var f = floats[j];
      ctx.globalAlpha = Math.max(0, 1 - f.life / f.max);
      ctx.fillStyle = '#000'; ctx.fillText(f.text, f.x + 1, f.y + 1);
      ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
  }
  function addShake(n) { if (!reduced) shake = Math.min(10, shake + n); }
  function shakeOffset() {
    if (reduced || shake <= 0) return { x: 0, y: 0 };
    return { x: (Math.random() - 0.5) * shake, y: (Math.random() - 0.5) * shake };
  }

  // Monkey sprite. o: {facing:1|-1, sx, sy, tint, t}. Origin is the feet.
  function drawMonkey(ctx, x, y, o) {
    o = o || {};
    var f = o.facing < 0 ? -1 : 1, fur = o.tint || '#8a5a2b', dark = o.dark || '#5e3b18', skin = '#f1c99a';
    var bob = o.bob || 0;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.scale(f * (o.sx || 1), o.sy || 1);
    ctx.lineCap = 'round';
    // tail
    ctx.strokeStyle = fur; ctx.lineWidth = 4;
    var sw = Math.sin((o.t || 0) * 4) * 4;
    ctx.beginPath(); ctx.moveTo(-8, -10); ctx.bezierCurveTo(-26, -8 + sw, -24, -32, -14, -30 + sw); ctx.stroke();
    // arms
    ctx.lineWidth = 4.5;
    ctx.beginPath(); ctx.moveTo(-8, -17); ctx.lineTo(-14, -9 + sw * 0.3); ctx.moveTo(8, -17); ctx.lineTo(14, -9 - sw * 0.3); ctx.stroke();
    // legs
    ctx.strokeStyle = dark; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(-4, -8); ctx.lineTo(-5, 0); ctx.moveTo(4, -8); ctx.lineTo(5, 0); ctx.stroke();
    // body
    ctx.fillStyle = fur; ctx.beginPath(); ctx.ellipse(0, -14, 10, 11, 0, 0, 6.2832); ctx.fill();
    ctx.fillStyle = skin; ctx.beginPath(); ctx.ellipse(0, -11, 6, 7, 0, 0, 6.2832); ctx.fill();
    // head and ears
    ctx.fillStyle = fur; ctx.beginPath(); ctx.arc(0, -33, 11, 0, 6.2832); ctx.fill();
    ctx.beginPath(); ctx.arc(-11, -34, 5, 0, 6.2832); ctx.arc(11, -34, 5, 0, 6.2832); ctx.fill();
    ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(-11, -34, 2.8, 0, 6.2832); ctx.arc(11, -34, 2.8, 0, 6.2832); ctx.fill();
    ctx.beginPath(); ctx.ellipse(1, -30, 8, 6.5, 0, 0, 6.2832); ctx.fill();
    // face
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(-3, -35, 3, 0, 6.2832); ctx.arc(5, -35, 3, 0, 6.2832); ctx.fill();
    ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(-2.2, -35, 1.5, 0, 6.2832); ctx.arc(5.8, -35, 1.5, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = dark; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(1.5, -30, 3, 0.2, Math.PI - 0.2); ctx.stroke();
    ctx.restore();
  }

  // Easing functions. All map [0,1] to [0,1] (easeOutBack overshoots above 1 mid-way) and clamp the input.
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : (v === v ? v : 0); }
  var ease = {
    linear: function (t) { return clamp01(t); },
    inOutQuad: function (t) { t = clamp01(t); return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; },
    outCubic: function (t) { t = clamp01(t); return 1 - Math.pow(1 - t, 3); },
    outBack: function (t) { t = clamp01(t); var c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }
  };
  // Time used by ambient animation. Frozen at 0 under reduced motion.
  function animTime(t) { return reduced ? 0 : t; }
  function setReduced(r) { reduced = !!r; }

  // Vertices of an n-pointed star centered at (cx,cy), first point straight up.
  function starPoints(cx, cy, outer, inner, n) {
    n = Math.max(3, Math.floor(n || 5));
    var pts = [];
    for (var i = 0; i < n * 2; i++) {
      var r = i % 2 === 0 ? outer : inner, a = -Math.PI / 2 + i * Math.PI / n;
      pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
    return pts;
  }
  function drawStar(ctx, cx, cy, outer, fill, stroke) {
    var pts = starPoints(cx, cy, outer, outer * 0.45, 5);
    ctx.beginPath();
    pts.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.lineJoin = 'round'; ctx.stroke(); }
  }

  // Quadratic curve control point: offset the midpoint perpendicular to the edge.
  // Reverse edges bend the other way so A->B and B->A do not overlap.
  function edgeControl(a, b, bend) {
    var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y;
    var len = Math.hypot(dx, dy) || 1, k = (bend === undefined ? 0.12 : bend) * len;
    return { x: mx - dy / len * k, y: my + dx / len * k };
  }
  function quadAt(a, c, b, t) {
    var u = 1 - t;
    return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
  }
  function drawEdge(ctx, a, b, o) {
    o = o || {};
    var c = edgeControl(a, b, o.bend);
    ctx.save();
    ctx.strokeStyle = o.color || 'rgba(255,255,255,0.2)'; ctx.lineWidth = o.width || 1.2; ctx.lineCap = 'round';
    ctx.setLineDash(o.dash || []);
    if (o.dash && !reduced) ctx.lineDashOffset = -(o.t || 0) * 10;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(c.x, c.y, b.x, b.y); ctx.stroke();
    ctx.setLineDash([]);
    // arrow head near the target, along the curve tangent
    var end = quadAt(a, c, b, 0.82), tip = quadAt(a, c, b, 0.86);
    var ang = Math.atan2(tip.y - end.y, tip.x - end.x);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath(); ctx.moveTo(tip.x + Math.cos(ang) * 4, tip.y + Math.sin(ang) * 4);
    ctx.lineTo(tip.x - Math.cos(ang - 0.5) * 8, tip.y - Math.sin(ang - 0.5) * 8);
    ctx.lineTo(tip.x - Math.cos(ang + 0.5) * 8, tip.y - Math.sin(ang + 0.5) * 8);
    ctx.fill();
    // flowing dots show direction on reachable edges
    if (o.flow && !reduced) {
      ctx.fillStyle = o.flowColor || '#ffd84a';
      for (var i = 0; i < 3; i++) {
        var f = ((o.t || 0) * 0.5 + i / 3) % 1, p = quadAt(a, c, b, 0.12 + f * 0.7);
        ctx.globalAlpha = Math.sin(f * Math.PI);
        ctx.beginPath(); ctx.arc(p.x, p.y, 2.6, 0, 6.2832); ctx.fill();
      }
    }
    ctx.restore();
    return c;
  }

  // Text with a dark outline so labels stay readable on any background.
  function outlineText(ctx, text, x, y, fill, outline) {
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineWidth = 3.5; ctx.strokeStyle = outline || 'rgba(8,12,18,0.85)';
    ctx.strokeText(text, x, y); ctx.fillStyle = fill || '#fff'; ctx.fillText(text, x, y);
    ctx.restore();
  }

  // Themed procedural node icon, drawn in white-ish ink inside a circle of radius r at (x,y).
  function drawNodeIcon(ctx, theme, x, y, r) {
    var k = r / 22;
    ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
    ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.strokeStyle = 'rgba(255,255,255,0.92)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
    if (theme === 'animals') { // paw
      ctx.beginPath(); ctx.ellipse(0, 4, 7, 5.5, 0, 0, 6.2832); ctx.fill();
      [[-8, -4], [-3, -9], [3, -9], [8, -4]].forEach(function (q) { ctx.beginPath(); ctx.ellipse(q[0], q[1], 2.6, 3.4, 0, 0, 6.2832); ctx.fill(); });
    } else if (theme === 'nature') { // leaf
      ctx.beginPath(); ctx.moveTo(-9, 8); ctx.bezierCurveTo(-12, -6, 0, -12, 10, -9); ctx.bezierCurveTo(12, 2, 2, 11, -9, 8); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-8, 7); ctx.lineTo(6, -5); ctx.stroke();
    } else if (theme === 'science') { // atom
      ctx.lineWidth = 1.6;
      for (var i = 0; i < 3; i++) { ctx.beginPath(); ctx.ellipse(0, 0, 10, 4, i * Math.PI / 3, 0, 6.2832); ctx.stroke(); }
      ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, 6.2832); ctx.fill();
    } else { // learned: sparkle
      ctx.beginPath(); ctx.moveTo(0, -10); ctx.quadraticCurveTo(1.5, -1.5, 10, 0); ctx.quadraticCurveTo(1.5, 1.5, 0, 10);
      ctx.quadraticCurveTo(-1.5, 1.5, -10, 0); ctx.quadraticCurveTo(-1.5, -1.5, 0, -10); ctx.fill();
    }
    ctx.restore();
  }

  // Soft shadowed, glossy node disc with icon.
  function drawNode(ctx, x, y, r, color, theme, o) {
    o = o || {};
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
    var g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, color); g.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.globalAlpha = o.dim ? 0.75 : 1;
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = g; ctx.globalAlpha = (o.dim ? 0.75 : 1) * 0.55; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, r - 1, 0, 6.2832); ctx.stroke();
    ctx.restore();
    if (!o.hideIcon) drawNodeIcon(ctx, theme, x, y, r * 0.8);
  }

  // Layered background: sky gradient, drifting stars, then two parallax hill silhouettes.
  function drawBackground(ctx, W, H, t, hue) {
    var h = (hue + Math.sin(t * 0.1) * 12) % 360;
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'hsl(' + h + ',40%,12%)'); g.addColorStop(1, 'hsl(' + ((h + 40) % 360) + ',42%,26%)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    var i, layer;
    for (layer = 1; layer <= 2; layer++) {
      ctx.fillStyle = 'rgba(255,255,255,' + (0.05 * layer) + ')';
      for (i = 0; i < 14; i++) {
        var x = ((i * 137 * layer + t * 6 * layer) % (W + 40)) - 20;
        var y = (i * 71 * layer + Math.sin(t * 0.3 + i) * 8 * layer) % H;
        ctx.beginPath(); ctx.arc(x, y, 2 + layer * 2, 0, 6.2832); ctx.fill();
      }
    }
    var hills = [{ base: 0.82, amp: 26, sp: 3, a: 0.10, f: 0.012 }, { base: 0.9, amp: 20, sp: 8, a: 0.16, f: 0.02 }];
    hills.forEach(function (hl, li) {
      ctx.fillStyle = 'hsla(' + ((h + 20) % 360) + ',35%,' + (8 + li * 4) + '%,' + (0.5 + li * 0.2) + ')';
      ctx.beginPath(); ctx.moveTo(0, H);
      for (var px = 0; px <= W; px += 20) ctx.lineTo(px, H * hl.base + Math.sin(px * hl.f + t * hl.sp * 0.05 + li * 2) * hl.amp);
      ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
    });
    // vignette
    var v = ctx.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, W * 0.7);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  }

  // Backing-store size for HiDPI. Logical size stays W x H; ratio is clamped to [1,3].
  function dprFor(ratio) { var r = Number(ratio); return r >= 1 ? Math.min(3, r) : 1; }

  // Audio: lazily created on first user gesture, fails silently.
  var ac = null, muted = false, MUTE_KEY = 'kg-mute-v1';
  try { muted = root.localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { muted = false; }
  function ensure() {
    if (ac) return ac;
    try {
      var C = root.AudioContext || root.webkitAudioContext;
      if (!C) return null;
      ac = new C();
    } catch (e) { ac = null; }
    return ac;
  }
  function tone(freq, start, dur, type, vol) {
    try {
      var c = ensure(); if (!c || muted) return;
      if (c.state === 'suspended' && c.resume) c.resume();
      var o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + start;
      o.type = type || 'square'; o.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.06, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(c.destination); o.start(t0); o.stop(t0 + dur + 0.02);
    } catch (e) { /* audio unavailable */ }
  }
  var SFX = {
    hop: function () { tone(330, 0, 0.09, 'triangle'); tone(520, 0.05, 0.09, 'triangle'); },
    token: function () { tone(880, 0, 0.08, 'square', 0.05); tone(1320, 0.07, 0.12, 'square', 0.05); },
    win: function () { [523, 659, 784, 1047].forEach(function (f, i) { tone(f, i * 0.12, 0.2, 'square', 0.06); }); },
    lose: function () { tone(300, 0, 0.2, 'sawtooth'); tone(200, 0.18, 0.35, 'sawtooth'); },
    click: function () { tone(660, 0, 0.04, 'square', 0.04); }
  };
  function play(name) { try { if (SFX[name]) SFX[name](); } catch (e) { /* ignore */ } }
  function setMuted(m) {
    muted = !!m;
    try { root.localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) { /* ignore */ }
  }

  // Inline SVG star so no font glyph is needed. Returns markup with fixed attributes only.
  function starSvg(on, size) {
    var n = Math.max(8, Math.min(64, Math.floor(Number(size) || 16)));
    return '<svg class="star-svg' + (on ? ' on' : '') + '" width="' + n + '" height="' + n + '" viewBox="0 0 24 24" aria-hidden="true">' +
      '<polygon points="12,1.8 15.1,8.6 22.4,9.3 16.9,14.2 18.6,21.5 12,17.7 5.4,21.5 7.1,14.2 1.6,9.3 8.9,8.6" ' +
      'fill="' + (on ? '#ffd84a' : 'none') + '" stroke="' + (on ? '#ffb300' : '#6b7785') + '" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  }


  // Player markers for team play: color plus shape plus initial, so color is never the only cue.
  var SHAPE_NAMES = ['circle', 'square', 'triangle', 'diamond', 'hex', 'plus', 'star', 'cross'];
  function safeColor(c) { return /^#[0-9a-fA-F]{6}$/.test(String(c)) ? String(c) : '#999999'; }
  function safeShape(sh) { return SHAPE_NAMES.indexOf(sh) >= 0 ? sh : 'circle'; }
  function rot(pts, a) {
    var ca = Math.cos(a), sa = Math.sin(a);
    return pts.map(function (p) { return [p[0] * ca - p[1] * sa, p[0] * sa + p[1] * ca]; });
  }
  function ngon(n, r, off) {
    var pts = [];
    for (var i = 0; i < n; i++) { var a = off + i * 2 * Math.PI / n; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
    return pts;
  }
  // Points centered on 0,0 for a shape of radius r. Returns null for a circle.
  function shapePoints(shape, r) {
    switch (safeShape(shape)) {
      case 'square': return ngon(4, r * 1.25, Math.PI / 4);
      case 'triangle': return ngon(3, r * 1.2, -Math.PI / 2);
      case 'diamond': return ngon(4, r * 1.3, 0);
      case 'hex': return ngon(6, r * 1.1, 0);
      case 'star': return starPoints(0, 0, r * 1.3, r * 0.55, 5).map(function (q) { return [q.x, q.y]; });
      case 'plus': case 'cross': {
        var a = r * 1.3, b = r * 0.45;
        var pl = [[-b, -a], [b, -a], [b, -b], [a, -b], [a, b], [b, b], [b, a], [-b, a], [-b, b], [-a, b], [-a, -b], [-b, -b]];
        return shape === 'cross' ? rot(pl, Math.PI / 4) : pl;
      }
      default: return null;
    }
  }
  function initialOf(name) { var ch = Array.from(String(name || '?'))[0] || '?'; return ch.toUpperCase(); }
  function drawMarker(ctx, x, y, r, color, shape, name, o) {
    o = o || {};
    var pts = shapePoints(shape, r);
    ctx.save();
    ctx.globalAlpha = o.alpha === undefined ? 1 : o.alpha;
    ctx.beginPath();
    if (!pts) ctx.arc(x, y, r, 0, Math.PI * 2);
    else { pts.forEach(function (p, i) { if (i) ctx.lineTo(x + p[0], y + p[1]); else ctx.moveTo(x + p[0], y + p[1]); }); ctx.closePath(); }
    if (!o.ring) { ctx.fillStyle = safeColor(color); ctx.fill(); }
    ctx.lineWidth = o.ring ? 2.5 : 1.5; ctx.strokeStyle = o.ring ? safeColor(color) : '#10141c';
    if (o.ring) ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.restore();
    if (!o.ring && r >= 7) {
      ctx.font = 'bold ' + Math.round(r * 1.1) + 'px sans-serif'; ctx.textAlign = 'center';
      ctx.fillStyle = '#10141c'; ctx.fillText(initialOf(name), x, y + r * 0.38);
    }
  }
  function markerSvg(color, shape, name, size) {
    var n = Math.max(12, Math.min(48, Math.floor(Number(size) || 20))), r = n * 0.3, c = n / 2;
    var pts = shapePoints(shape, r);
    var body = pts ? '<polygon points="' + pts.map(function (p) { return (c + p[0]).toFixed(1) + ',' + (c + p[1]).toFixed(1); }).join(' ') + '"'
      : '<circle cx="' + c + '" cy="' + c + '" r="' + r.toFixed(1) + '"';
    var ini = initialOf(name).replace(/[&<>"']/g, '');
    return '<svg class="marker-svg" width="' + n + '" height="' + n + '" viewBox="0 0 ' + n + ' ' + n + '" aria-hidden="true">' + body +
      ' fill="' + safeColor(color) + '" stroke="#10141c" stroke-width="1.2"/><text x="' + c + '" y="' + (c + n * 0.12).toFixed(1) +
      '" text-anchor="middle" font-size="' + (n * 0.34).toFixed(1) + '" font-weight="bold" font-family="sans-serif" fill="#10141c">' + ini + '</text></svg>';
  }

  root.KGFX = { shapePoints: shapePoints, drawMarker: drawMarker, markerSvg: markerSvg, safeColor: safeColor, safeShape: safeShape, initialOf: initialOf, SHAPE_NAMES: SHAPE_NAMES, starSvg: starSvg, ease: ease, animTime: animTime, setReduced: setReduced, starPoints: starPoints, drawStar: drawStar,
    edgeControl: edgeControl, quadAt: quadAt, drawEdge: drawEdge, outlineText: outlineText, drawNode: drawNode, drawNodeIcon: drawNodeIcon, dprFor: dprFor, spawn: spawn, floatText: floatText, update: update, drawParticles: drawParticles,
    addShake: addShake, shakeOffset: shakeOffset, drawMonkey: drawMonkey, drawBackground: drawBackground,
    play: play, setMuted: setMuted, isMuted: function () { return muted; },
    isReduced: function () { return reduced; }, count: function () { return parts.length; } };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.KGFX;
})(typeof window !== 'undefined' ? window : globalThis);
