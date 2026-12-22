// 3D mode's view state (91 4; src/fpview.js): the gunner's sight (stick, keys, mouse), the slow-down over a target, the
// pilot's eased wheel, the seat that steers and aims with the same keys, changing sight, and what the sim gets each frame.
// Run: node tests/fpview.test.mjs
import { test, assert } from './lib/harness.mjs';
import { rangeWorld, target, QUIET } from './lib/worlds.mjs';
import { makeView3, stepView3, recentre, RATE } from '../src/fpview.js';
import { setFp, FP, sightOf } from '../src/sim/fp.js';
import { simStep, DT } from '../src/sim/game.js';
import { blankControls } from '../src/sim/crew.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const near = (a, b, e, msg) => assert.ok(Math.abs(a - b) <= e, `${msg}: ${a} is not within ${e} of ${b}`);
const LOOK = { turn: 0, turnKeys: false, x: 0, y: 0, keys: false, mouse: false, free: false, sight: false, pilot: true, gunner: true, fov: RATE.fov, aspect: 1.2, ptr: null };
const look = (o) => ({ ...LOOK, ...o });

function world(tech = {}, opts = {}) {
  const w = rangeWorld(3, 'tricannon', tech, opts);
  setFp(w, true);
  const V = makeView3();
  stepView3(V, w, look(), 1 / 60);
  return { w, V, s: w.player };
}
// secs of the view alone (the sim stands still) at so many frames a second
function frames(V, w, inp, secs, hz = 60) { for (let i = 0, n = Math.round(secs * hz); i < n; i++) stepView3(V, w, inp, 1 / hz); return V; }
// Put a ship under the crosshair the way fp.js reports it.
function under(w, o, d = 400) { w.fp.hit.ship = o; w.fp.hit.d = d; w.fp.jam = false; }

test('the first frame looks along the nose; the classic view gets nothing to steer by', () => {
  const { w, V, s } = world({}, { a: 0.7 });
  assert.equal(V.yaw, s.a); assert.equal(V.pitch, 0); assert.equal(V.camYaw, s.a);
  assert.equal(V.cf.yaw, s.a); assert.equal(V.cf.sight, 'gun'); assert.equal(V.cf.turn, 0);
  setFp(w, false);
  stepView3(V, w, look({ x: 1 }), 1 / 60);
  assert.equal(V.set, false, 'the mode off: the next 3D frame starts over');
});

test('stick: right turns right, up looks up, a small push is small, and the gun stops at its limits', () => {
  const a = world(), b = world();
  frames(a.V, a.w, look({ x: 1, y: 1 }), 0.5); frames(b.V, b.w, look({ x: 0.5 }), 0.5);
  assert.ok(a.V.yaw > 0.5 && a.V.pitch > 0.2, 'positive yaw is to the right, positive pitch is up');
  assert.ok(b.V.yaw < 0.4 * a.V.yaw, 'half a push is much less than half the speed');
  frames(a.V, a.w, look({ y: 1 }), 5); near(a.V.pitch, FP.pitchMax, 1e-9, 'top');
  frames(a.V, a.w, look({ y: -1 }), 5); near(a.V.pitch, -FP.pitchMax, 1e-9, 'bottom');
  frames(a.V, a.w, look({ x: 1 }), 9); assert.ok(Math.abs(a.V.yaw) <= Math.PI + 1e-9, 'yaw stays wrapped all the way round');
});

test('letting go stops the sight almost at once', () => {
  const { w, V } = world();
  frames(V, w, look({ x: 1 }), 0.6);
  const at = V.yaw;
  frames(V, w, look(), 1);
  assert.ok(wrap(V.yaw - at) < 0.09, `ran on for ${wrap(V.yaw - at)} rad`);
});

test('the same push goes equally far at 30, 60 and 144 frames a second, stick, keys and wheel', () => {
  for (const [name, inp] of [['stick', look({ x: 0.9, y: 0.3 })], ['keys', look({ x: 1, keys: true })]]) {
    const out = [30, 60, 144].map((hz) => { const { w, V } = world(); return frames(V, w, inp, 1, hz).yaw; });
    for (const v of out) near(v, out[1], 0.045 * out[1], `${name} at another frame rate`);
  }
});

test('keys: a tap is a nudge, a held key builds up to the full rate', () => {
  const tap = world(), hold = world();
  frames(tap.V, tap.w, look({ x: 1, keys: true }), 0.08); frames(tap.V, tap.w, look({ keys: true }), 0.5);
  assert.ok(tap.V.yaw > 0.003 && tap.V.yaw < 0.03, `a tap moved ${tap.V.yaw} rad`);
  frames(hold.V, hold.w, look({ x: 1, keys: true }), 1.5);
  const y = hold.V.yaw; frames(hold.V, hold.w, look({ x: 1, keys: true }), 0.5);
  near((hold.V.yaw - y) / 0.5, RATE.yaw, 0.03, 'the full rate');
  frames(hold.V, hold.w, look({ x: -1, keys: true }), 0.1);
  assert.ok(hold.V.vx > -0.5 * RATE.yaw, 'the other way starts gently again');
});

test('a narrow sight turns slower, so a scope is not twitchy', () => {
  const wide = world(), slim = world();
  frames(wide.V, wide.w, look({ x: 1, fov: 60 }), 1); frames(slim.V, slim.w, look({ x: 1, fov: 30 }), 1);
  near(wide.V.yaw / slim.V.yaw, 2, 0.05, 'twice the view, twice the speed');
});

test('slow-down: gentle over a ship, less over a huge one, a little beside one, none when jammed', () => {
  const speed = (radius, set = () => {}) => {
    const { w, V } = world(), o = target(w, QUIET.x + 400, QUIET.y, { radius });
    if (radius) under(w, o);
    set(w, o);
    frames(V, w, look({ x: 1 }), 1);
    const y = V.yaw; frames(V, w, look({ x: 1 }), 0.25);
    return wrap(V.yaw - y) / 0.25;
  };
  const free = speed(0), small = speed(20), huge = speed(400), jam = speed(20, (w) => { w.fp.jam = true; });
  near(free, RATE.yaw, 0.02, 'nothing there'); near(jam, RATE.yaw, 0.02, 'a jammed sight recognises nothing');
  assert.ok(small > 0.3 * free && small < 0.5 * free, `over a fighter: ${small}`);
  assert.ok(huge > small * 1.5 && huge < free, `over a hull that fills the glass: ${huge}`);
  const beside = speed(0, (w, o) => { w.lock = o; w.fp.lockT = FP.lockHold; });
  assert.ok(beside > small && beside < free, 'just beside one: a little');
});

test('nothing pulls the crosshair: a still stick near a still ship stays put', () => {
  const { w, V } = world(), o = target(w, QUIET.x + 400, QUIET.y + 14, { radius: 20 });
  under(w, o);
  V.yaw = V.camYaw = 0.03; V.pitch = V.camPitch = 0.01;
  frames(V, w, look(), 3);
  assert.equal(V.yaw, 0.03); assert.equal(V.pitch, 0.01);
});

test('the sight rides along with part of a target\'s drift, and lets go of it cleanly', () => {
  const { w, V } = world(), o = target(w, QUIET.x + 400, QUIET.y, { radius: 20 });
  under(w, o); stepView3(V, w, look(), 1 / 60);
  for (let i = 0; i < 60; i++) { o.y += 1; stepView3(V, w, look(), 1 / 60); }
  const went = Math.atan2(60, 400);
  assert.ok(V.yaw > 0.5 * went && V.yaw < 0.8 * went, `followed ${V.yaw} of ${went} rad`);
  const y = V.yaw; w.fp.hit.ship = null; o.y += 200;
  frames(V, w, look(), 0.5); assert.equal(V.yaw, y, 'gone from under the crosshair: no more pull');
  under(w, o); frames(V, w, look(), 0.1); assert.equal(V.yaw, y, 'coming back is not a drift');
});

// where a direction lands on the glass of the camera, -1..1 (the inverse of fpview's ray; the rig does the same with matrices)
function onGlass(V, fov, aspect) {
  const c = Math.cos, s = Math.sin, d = [c(V.yaw) * c(V.pitch), s(V.yaw) * c(V.pitch), s(V.pitch)], Y = V.camYaw, P = V.camPitch;
  const f = [c(Y) * c(P), s(Y) * c(P), s(P)], r = [-s(Y), c(Y), 0], u = [-c(Y) * s(P), -s(Y) * s(P), c(P)];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], tv = Math.tan(fov * Math.PI / 360);
  return { x: dot(d, r) / dot(d, f) / (tv * aspect), y: dot(d, u) / dot(d, f) / tv };
}

test('mouse: the pointer is the crosshair, anywhere on the glass, with the camera up, down or level', () => {
  for (const fov of [28, 38, 62]) for (const lift of [-1, 0, 1]) for (const x of [-1, -0.5, 0, 0.3, 1]) for (const y of [-1, -0.4, 0, 0.7, 1]) {
    const { w, V } = world({}, { a: 2.9 });
    const ptr = { x: 0, y: lift, pan: true };
    frames(V, w, look({ mouse: true, fov, ptr }), 2);
    ptr.x = x; ptr.y = y; ptr.pan = false;
    stepView3(V, w, look({ mouse: true, fov, ptr }), 1 / 60);
    const g = onGlass(V, fov, LOOK.aspect);
    near(g.x, x, 1e-6, `x at fov ${fov}, lift ${lift}`); near(g.y, y, 1e-6, `y at fov ${fov}, lift ${lift}`);
    assert.ok(Math.abs(V.pitch) <= FP.pitchMax + 1e-9);
    assert.equal(V.cf.yaw, V.yaw); assert.equal(V.cf.pitch, V.pitch);
  }
});

test('mouse: the view pans near the edges only, faster further out, and never while the pointer is off the glass', () => {
  const turned = (x, pan = true) => { const { w, V } = world(); frames(V, w, look({ mouse: true, ptr: { x, y: 0, pan } }), 1); return V.camYaw; };
  assert.equal(turned(0), 0); assert.equal(turned(0.6), 0, 'the middle of the glass holds still');
  assert.ok(turned(0.8) > 0 && turned(1) > 2.5 * turned(0.8), 'the edge turns the view');
  near(turned(-1), -turned(1), 1e-9, 'both ways alike'); near(turned(1), RATE.pan, 1e-6, 'the full rate');
  near(turned(7), turned(1), 1e-9, 'a pointer in the pilot\'s window counts as the nearest edge');
  assert.equal(turned(1, false), 0, 'over the dock or outside the page: no pan');
});

test('mouse: the crosshair stops at the rim of the glass, round or not, and the rim is where the view turns', () => {
  const at = (ptr) => { const { w, V } = world(); stepView3(V, w, look({ mouse: true, ptr: { pan: false, gx: 0, gy: 0, rx: 0.8, ry: 0.7, p: 2, ...ptr } }), 1 / 60); return onGlass(V, RATE.fov, LOOK.aspect); };
  let g = at({ x: 0.3, y: -0.2 }); near(g.x, 0.3, 1e-6, 'inside: the pointer itself'); near(g.y, -0.2, 1e-6, 'inside');
  g = at({ x: 1, y: 0 }); near(g.x, 0.8, 1e-6, 'the side'); g = at({ x: 3, y: 3 });
  near((g.x / 0.8) ** 2 + (g.y / 0.7) ** 2, 1, 1e-6, 'a corner of a round glass');
  g = at({ x: 1, y: 1, p: 5 }); assert.ok(g.x > 0.62 && g.x < 0.8 && g.y > 0.62 && g.y < 0.7, 'a corner of a box'); g = at({ x: 1, y: -1, p: 0, gy: -0.1, ry: 0.5 }); near(g.y, -0.6, 1e-6, 'a glass that is not in the middle');
  const { w, V } = world(); frames(V, w, look({ mouse: true, ptr: { x: 0.8, y: 0, pan: true, gx: 0, gy: 0, rx: 0.8, ry: 0.8, p: 2 } }), 1);
  near(V.camYaw, RATE.pan, 1e-6, 'the rim pans at the full rate');
});

test('mouse: not slowed or carried by a target, and not a jump when the stick takes over', () => {
  const { w, V } = world(), o = target(w, QUIET.x + 400, QUIET.y, { radius: 20 });
  under(w, o);
  frames(V, w, look({ mouse: true, ptr: { x: 0.5, y: 0.2, pan: true } }), 0.5);
  const aim = V.yaw, cam = V.camYaw;
  assert.ok(V.mouse && aim > cam, 'the crosshair is right of the middle');
  w.fp.hit.ship = null;
  stepView3(V, w, look(), 1 / 60);
  assert.equal(V.mouse, false); near(V.yaw, aim, 1e-9, 'the gun stays where it was');
  assert.ok(V.camYaw > cam && V.camYaw < aim, 'the camera glides after it');
  frames(V, w, look(), 1.5); assert.equal(V.camYaw, V.yaw); near(V.yaw, aim, 1e-9, 'and arrives');
});

test('a mouse that has never moved leaves the view alone, and the keys of a gunner without the helm still turn it', () => {
  const { w, V } = world();
  frames(V, w, look({ mouse: true, keys: true }), 0.5); assert.equal(V.yaw, 0);
  frames(V, w, look({ mouse: true, keys: true, x: 1 }), 0.8); assert.ok(V.yaw > 0.4);
  const y = V.camYaw; frames(V, w, look({ mouse: true, keys: true, x: 1, ptr: { x: 0, y: 0, pan: true } }), 0.3); assert.ok(V.camYaw > y, 'also with the pointer in the window');
});

test('the wheel: a tap is a small turn, a held key a full one, the stick has a curve, right is right', () => {
  const { w, V } = world();
  const key = look({ turn: 1, turnKeys: true });
  const first = stepView3(V, w, key, 1 / 60).turn;
  near(first, RATE.turnTap, 1e-9, 'the first touch');
  frames(V, w, key, 0.5); assert.equal(V.cf.turn, 1);
  assert.equal(stepView3(V, w, look({ turnKeys: true }), 1 / 60).turn, 0, 'let go: nothing');
  near(stepView3(V, w, look({ turn: -1, turnKeys: true }), 1 / 60).turn, -RATE.turnTap, 1e-9, 'the other way starts over');
  const half = stepView3(V, w, look({ turn: 0.5 }), 1 / 60).turn;
  assert.ok(half > 0.3 && half < 0.5); assert.equal(stepView3(V, w, look({ turn: -1 }), 1 / 60).turn, -1);
});

test('in the sim: the wheel turns the hull to the right, and the hull turns no faster than the mode allows', () => {
  const { w, V, s } = world(), c = blankControls();
  let last = s.a, most = 0;
  for (let i = 0; i < 60; i++) { c.fp = stepView3(V, w, look({ turn: 1, turnKeys: true }), DT); simStep(w, c, DT); most = Math.max(most, wrap(s.a - last)); last = s.a; }
  assert.ok(wrap(s.a) > 0.2, `turned ${wrap(s.a)} rad in a second`);
  assert.ok(most <= s.turn * FP.turn * DT * 1.02, `largest step ${most}, allowed ${s.turn * FP.turn * DT}`);
});

test('absolute angles: a frame with 0, 1 or 8 sim steps leaves the gun on the same line', () => {
  const run = (steps) => {
    const { w, V } = world(), c = blankControls();
    for (let i = 0; i < 24; i++) { c.fp = stepView3(V, w, look({ x: 0.8, y: 0.2 }), 1 / 30); for (let k = 0; k < steps[i % steps.length]; k++) simStep(w, c, DT); }
    simStep(w, c, DT);
    return w.fp;
  };
  const a = run([2]), b = run([0, 4]), d = run([8]);
  near(b.yaw, a.yaw, 1e-9, 'uneven frames'); near(d.yaw, a.yaw, 1e-9, 'slow frames'); near(d.pitch, a.pitch, 1e-9, 'pitch');
});

test('change sight: with no heavy weapon it says so; with one it goes there and back', () => {
  const a = world();
  stepView3(a.V, a.w, look({ sight: true }), 1 / 60);
  assert.equal(a.V.told, 'none'); assert.equal(a.V.cf.sight, 'gun');
  stepView3(a.V, a.w, look(), 1 / 60); assert.equal(a.V.told, null, 'told once');
  const b = world({ heavy: { id: 'swarm', mk: 1 } });
  stepView3(b.V, b.w, look({ sight: true }), 1 / 60);
  assert.equal(b.V.told, 'sight'); assert.equal(b.V.cf.sight, 'heavy'); assert.equal(b.V.kind, 'heavy');
  stepView3(b.V, b.w, look(), 1 / 60); assert.equal(b.V.cf.sight, 'heavy', 'it stays');
  b.w.player.tech.heavy = null; stepView3(b.V, b.w, look(), 1 / 60); assert.equal(b.V.cf.sight, 'gun', 'sold: back to the gun');
});

test('kegs: the sight looks out of the back, turns with the hull, and the gun comes back to where it looked', () => {
  const { w, V, s } = world({ heavy: { id: 'kegs', mk: 1 } });
  assert.equal(sightOf(s, 'heavy'), 'stern');
  frames(V, w, look({ x: 1 }), 0.4); frames(V, w, look(), 0.5);
  const y = V.yaw;
  stepView3(V, w, look({ sight: true }), 1 / 60);
  assert.equal(V.kind, 'stern'); near(wrap(V.camYaw - s.a), Math.PI, 1e-9, 'astern'); near(wrap(V.cf.yaw - s.a - Math.PI), 0, 1e-9, 'the gun too');
  s.a = 1; frames(V, w, look({ x: 1 }), 0.3); near(wrap(V.camYaw - s.a - Math.PI), 0, 1e-9, 'bolted to the hull');
  stepView3(V, w, look({ sight: true }), 1 / 60); near(V.yaw, y, 1e-9, 'back where it was');
});

test('one set of keys for both: the sim aims, the guns lean to the enemy near the nose, smoothly across it', () => {
  const { w, V, s } = world(), o = target(w, QUIET.x + 500, QUIET.y);
  const inp = look({ free: true, keys: true });
  const flat = (a) => { s.a = a; frames(V, w, inp, 1.5); return wrap(Math.atan2(V.flat.y, V.flat.x)); };
  assert.ok(Number.isNaN(stepView3(V, w, inp, 1 / 60).yaw), 'no yaw: fp.js finds the height by itself');
  assert.equal(flat(1.5), 1.5, 'nothing near the nose: straight ahead');
  let last = null, gain = 0;
  for (let a = -0.5; a <= 0.5001; a += 0.05) {
    const f = flat(a);
    if (last != null) { assert.ok(f >= last - 1e-6, `turning right moves the guns right (nose at ${a})`); gain = Math.max(gain, (f - last) / 0.05); }
    assert.ok(Math.abs(f) <= Math.abs(a) + 1e-6, 'never past the enemy'); last = f;
  }
  assert.ok(flat(0.1) < 0.05, 'near it the guns do most of the work'); near(flat(0), 0, 1e-6, 'dead ahead'); assert.ok(gain < 2.6, `never a lurch (${gain})`);
  o.asleep = true; near(flat(0.2), 0.2, 1e-6, 'not at a sleeping guard');
});

test('a bot: the view follows the sim\'s own aim, and the controls stay the bot\'s', () => {
  const { w, V } = world({ heavy: { id: 'swarm', mk: 1 } });
  w.fp.yaw = 1; w.fp.pitch = 0.2; w.fp.sight = 'heavy';
  const cf = frames(V, w, null, 1).cf;
  near(V.yaw, 1, 1e-4, 'yaw'); near(V.pitch, 0.2, 1e-4, 'pitch'); assert.equal(V.sight, 'heavy');
  assert.ok(cf.turn === null && Number.isNaN(cf.yaw));
});

test('a warp jump or a new ship looks along the nose again; plain flight does not', () => {
  const { w, V, s } = world();
  frames(V, w, look({ x: 1 }), 0.5);
  const y = V.yaw; s.x += 60; stepView3(V, w, look(), 1 / 60); assert.ok(V.yaw >= y, 'flying on keeps the sight');
  s.x += 9000; s.a = -1; stepView3(V, w, look(), 1 / 60); near(V.yaw, -1, 1e-9, 'a jump');
  frames(V, w, look({ x: 1 }), 0.5); recentre(V, s); assert.equal(V.camYaw, s.a);
});
