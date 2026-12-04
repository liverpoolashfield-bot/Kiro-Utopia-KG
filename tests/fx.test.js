const test = require('node:test');
const assert = require('node:assert');
const FX = require('../js/fx.js');

test('particle count is capped', () => {
  for (let i = 0; i < 30; i++) FX.spawn(0, 0, 50, ['#fff']);
  assert.ok(FX.count() <= 200);
});

test('audio calls fail silently without AudioContext', () => {
  assert.doesNotThrow(() => { FX.play('hop'); FX.play('win'); FX.play('nope'); FX.setMuted(true); FX.play('click'); });
  assert.strictEqual(FX.isMuted(), true);
  FX.setMuted(false);
});

test('update expires particles', () => {
  FX.update(5);
  assert.strictEqual(FX.count(), 0);
});

test('starSvg returns font-free markup and clamps size', () => {
  const on = FX.starSvg(true, 32), off = FX.starSvg(false, 9999);
  assert.ok(on.startsWith('<svg') && on.includes('#ffd84a'));
  assert.ok(off.includes('fill="none"') && off.includes('width="64"'));
  assert.ok(!/[\u2605\u2606]/.test(on + off));
});

test('easing functions stay in range and hit endpoints', () => {
  for (const k of ['linear', 'inOutQuad', 'outCubic', 'outBack']) {
    assert.ok(Math.abs(FX.ease[k](0)) < 1e-9, k);
    assert.ok(Math.abs(FX.ease[k](1) - 1) < 1e-9, k);
    assert.ok(Math.abs(FX.ease[k](-5)) < 1e-9, k);
    assert.ok(Math.abs(FX.ease[k](9) - 1) < 1e-9, k);
    assert.ok(Math.abs(FX.ease[k](NaN)) < 1e-9, k);
  }
  for (let t = 0; t <= 1; t += 0.05) {
    assert.ok(FX.ease.inOutQuad(t) >= 0 && FX.ease.inOutQuad(t) <= 1);
    assert.ok(FX.ease.outCubic(t) >= 0 && FX.ease.outCubic(t) <= 1);
  }
  assert.ok(FX.ease.outBack(0.7) > 1);
});

test('starPoints gives 2n vertices alternating radii, first point up', () => {
  const p = FX.starPoints(10, 20, 10, 4, 5);
  assert.strictEqual(p.length, 10);
  assert.ok(Math.abs(p[0].x - 10) < 1e-9 && Math.abs(p[0].y - 10) < 1e-9);
  assert.ok(Math.abs(Math.hypot(p[1].x - 10, p[1].y - 20) - 4) < 1e-9);
  assert.strictEqual(FX.starPoints(0, 0, 5, 2, 1).length, 6);
});

test('edgeControl bends opposite ways for reverse edges; quadAt hits endpoints', () => {
  const a = { x: 0, y: 0 }, b = { x: 100, y: 0 };
  const c1 = FX.edgeControl(a, b), c2 = FX.edgeControl(b, a);
  assert.ok(c1.y > 0 && c2.y < 0);
  assert.deepStrictEqual(FX.quadAt(a, c1, b, 0), a);
  assert.deepStrictEqual(FX.quadAt(a, c1, b, 1), b);
  assert.deepStrictEqual(FX.edgeControl(a, a), { x: 0, y: 0 });
});

test('reduced motion freezes ambient animation time', () => {
  FX.setReduced(true);
  assert.strictEqual(FX.animTime(12.5), 0);
  FX.setReduced(false);
  assert.strictEqual(FX.animTime(12.5), 12.5);
});

test('dprFor clamps the device pixel ratio', () => {
  assert.strictEqual(FX.dprFor(2), 2);
  assert.strictEqual(FX.dprFor(0), 1);
  assert.strictEqual(FX.dprFor(undefined), 1);
  assert.strictEqual(FX.dprFor(5), 3);
});
