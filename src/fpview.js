// 3D mode's view state: where the pilot and the gunner are looking. Pure (no DOM, no three.js, no imports beyond the
// sim's own maths), so the Node tests can drive it (tests/fpview.test.mjs). The devices give rates, presses and a pointer
// (input.js look, main.js), this file turns them into ABSOLUTE angles once per drawn frame, and the sim gets those as
// controls.fp (sim/fp.js, crew.js). Absolute, because the loop runs 0 to 8 steps a frame: a change per frame would be
// lost on some frames and applied eight times on others.
//
// EXPORTS
//   RATE                    every number of the feel, for a playtest to move
//   makeView3() -> V        yaw, pitch: where the gun points (world radians, up is +), which is the crosshair
//                           camYaw, camPitch: where the right pane's camera points. The same as the crosshair for sticks,
//                           keys and bots; with a mouse the crosshair roams the glass and the camera follows at the edges,
//                           so the rig draws the camera here and pane.cross is yaw, pitch seen through it
//                           sight: 'gun' | 'heavy'; kind: 'gun' | 'heavy' | 'stern' (kegs are aimed out of the back: that window
//                           is bolted to the hull, so nothing turns it but the helm)
//                           mouse: the pointer is the crosshair this frame
//                           told: 'sight' (the sight changed this frame) | 'none' (asked, but nothing else is fitted) | null
//                           flat: { x, y } the guns' direction for a seat that steers and aims with the same keys; main.js
//                           writes it to weapons.ax, ay and the sim finds the height (cf.yaw is NaN)
//                           cf: { turn, yaw, pitch, sight }, what goes to the sim this frame as controls.fp
//   stepView3(V, w, inp, dt) -> V.cf   once per frame before loop.feed, never inside a sim step. inp = null for a bot
//                           (the view follows the sim's own aim), else crewControls().look plus, from main.js:
//                             fov, aspect   the right pane's (vertical degrees; width / height): a narrow sight turns slower
//                             ptr           null, or { x, y, pan, gx, gy, rx, ry, p }: the pointer on the right pane, -1..1
//                                           (up is +, beyond 1 is off it), pan false while it is over the dock or outside the
//                                           window. g, r: the middle and half size of the glass inside the painted frame, in
//                                           the same units: the crosshair stops there. p: its corners, 2 for an ellipse, more
//                                           for a box with cut corners, 0 for a plain box
//   recentre(V, s)          look along the nose again (a new ship, a warp jump, the mode switched on)
//
// THE FEEL, and why. Sticks: a curve, so small pushes are small, with a quick start and a quicker stop. Keys: a tap is a
// nudge and the rate builds while the key is held, else one tap jumps a whole fighter. Both slow down over an enemy (less
// over a huge one, so its other parts stay in reach) and ride along with most of its drift, so a small hand corrects instead
// of chasing (measured with a clumsy scripted gunner who sees everything a quarter of a second late: about twice as
// long on the hull with the stick, two to three times with the keys). Neither pulls the crosshair onto anything: "nothing locks on" is the
// point of the mode. A seat that flies and shoots with the same four keys has no
// aim of its own, so its guns lean toward the enemy nearest the nose, less and less near it: turning the ship past an
// enemy draws the crosshair slowly across its parts.
import { FP, eyeOf, sightOf } from './sim/fp.js';
import { lockRange } from './sim/core.js';

export const RATE = Object.freeze({
  yaw: 1.75, pitch: 0.95, fov: 40, // rad/s at full push through a sight this many degrees tall
  curve: 1.8, ease: 12, stop: 32, // stick curve; 1/s: how fast the sight gets going, and how fast it stops
  tap: 0.09, ramp: 0.85, // keys: share of the full rate at the first touch, seconds until all of it
  slow: 0.36, slowBig: 0.75, big: 0.35, near: 0.5, slowEase: 12, // over a ship; over one this many radians wide; just beside one
  carry: 0.7, carryNear: 0.55, // share of a target's drift across the glass that the sight follows: on it, just beside it (not the mouse)
  turnCurve: 1.35, turnTap: 0.3, turnRamp: 0.4, // the same three ideas for the ship's wheel (sim/fp.js eases the hull itself)
  edge: 0.62, pan: 1.7, panPitch: 0.9, panCurve: 1.6, // the mouse: the view pans from this far out, up to these rates (rad/s)
  sternPitch: -0.07, // the stern window looks a little down, at the wake (the same angle as in render/fpcams.js)
  lean: 0.65, leanCone: 0.42, leanEase: 9, // same-keys seats: how much of the way the guns lean, and within what angle
  follow: 12, glide: 9, // 1/s: a bot's aim; the crosshair gliding back to the middle when the mouse leaves the gunner's seat
  jump: 1500, // a ship that moved this far in one frame was warped
});

const { abs, atan2, cos, exp, hypot, max, min, pow, sign, sin, tan, PI } = Math;
const wrap = (a) => atan2(sin(a), cos(a));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const toward = (rate, dt) => 1 - exp(-rate * dt);

export function makeView3() {
  return {
    yaw: 0, pitch: 0, camYaw: 0, camPitch: 0, sight: 'gun', kind: 'gun', mouse: false, told: null, flat: { x: 1, y: 0 },
    cf: { turn: null, yaw: NaN, pitch: 0, sight: 'gun' },
    set: false, // main.js clears it when a world starts or the mode is switched on
    ship: null, x: 0, y: 0, // the ship the view belongs to, and where it was last frame
    vx: 0, vy: 0, slow: 1, lean: 0,
    keyX: { d: 0, t: 0 }, keyY: { d: 0, t: 0 }, keyT: { d: 0, t: 0 }, // which way a key is held, and for how long
    fwd: 0, fwdPitch: 0, // where the gun looked before the stern window opened
    on: null, onYaw: 0, onPitch: 0, // the ship under the crosshair last frame, and its bearing
  };
}

export function recentre(V, s) {
  V.yaw = V.camYaw = V.fwd = s.a; V.pitch = V.camPitch = V.fwdPitch = 0;
  V.vx = V.vy = V.lean = 0; V.slow = 1; V.on = null; V.kind = 'gun'; // stepView3 opens the stern window again if it is in use
}

const curve = (v, p) => sign(v) * pow(min(1, abs(v)), p);
// A held key as a push of 0..1 that starts at tap and is full after ramp seconds. A new direction starts over.
function press(K, d, tap, ramp, dt) {
  if (d !== K.d) { K.d = d; K.t = 0; }
  if (!d) return 0;
  const v = d * (tap + (1 - tap) * pow(min(1, K.t / ramp), 1.5));
  K.t += dt;
  return v;
}
// How far one axis of the sight moves this frame.
function glide(v, want, dt) { return v + (want - v) * toward(abs(want) > abs(v) && want * v >= 0 ? RATE.ease : RATE.stop, dt); }

function slowdown(w) {
  const F = w.fp, h = F.jam ? null : F.hit.ship;
  if (h) return RATE.slow + (RATE.slowBig - RATE.slow) * min(1, atan2(h.radius, max(1, F.hit.d)) / RATE.big);
  return !F.jam && w.lock && F.lockT >= FP.lockHold ? RATE.near : 1; // fp.js refills lockT while a ship is beside the crosshair
}

const EYE = { x: 0, y: 0, z: 0 };
// The sight follows part of the target's own drift, so a child can stay on a weaving scout without chasing every wobble.
function carry(V, w, s) {
  const F = w.fp, over = F.hit.ship, h = F.jam ? null : over || (F.lockT >= FP.lockHold ? w.lock : null), share = over ? RATE.carry : RATE.carryNear;
  if (!h) { V.on = null; return; }
  eyeOf(s, V.kind, EYE);
  const dx = h.x - EYE.x, dy = h.y - EYE.y, yaw = atan2(dy, dx), pitch = atan2((h.z || 0) - EYE.z, max(1, hypot(dx, dy)));
  if (V.on === h) {
    const a = wrap(yaw - V.onYaw), b = pitch - V.onPitch;
    if (abs(a) < 0.08 && abs(b) < 0.08) { V.yaw += a * share; V.pitch += b * share; } // more is a blink, not a drift
  }
  V.on = h; V.onYaw = yaw; V.onPitch = pitch;
}

// A seat with one set of keys: where the guns point, relative to the nose.
function leanOf(w, s) {
  const range = lockRange(s);
  let near = RATE.leanCone, off = 0;
  for (let i = 0; i < w.ships.length; i++) {
    const o = w.ships[i];
    if (o === s || !o.alive || o.team !== 'E' || o.asleep || o.disabled || o.yielded) continue;
    const dx = o.x - s.x, dy = o.y - s.y;
    if (dx * dx + dy * dy > range * range) continue;
    const a = wrap(atan2(dy, dx) - s.a);
    if (abs(a) < near) { near = abs(a); off = a; }
  }
  const u = near / RATE.leanCone;
  return off * RATE.lean * (1 - u * u);
}

export function stepView3(V, w, inp, dt) {
  const s = w && w.player, F = w && w.fp, cf = V.cf;
  V.told = null;
  if (!s || !F) { V.set = false; return cf; }
  if (!V.set) { V.set = true; V.sight = 'gun'; V.ship = s; recentre(V, s); } else if (V.ship !== s || abs(s.x - V.x) + abs(s.y - V.y) > RATE.jump) { V.ship = s; recentre(V, s); }
  V.x = s.x; V.y = s.y;

  // which weapon is looked through
  const heavy = !!(s.tech && s.tech.heavy);
  if (!inp) V.sight = F.sight;
  else if (inp.sight) { if (heavy) { V.sight = V.sight === 'gun' ? 'heavy' : 'gun'; V.told = 'sight'; } else V.told = 'none'; }
  if (!heavy) V.sight = 'gun';
  cf.sight = V.sight;
  const kind = sightOf(s, V.sight), stern = kind === 'stern';
  if (stern !== (V.kind === 'stern')) { // the window at the back: remember where the camera looked, and go back to it afterwards
    if (stern) { V.fwd = V.camYaw; V.fwdPitch = V.camPitch; } else { V.yaw = V.camYaw = V.fwd; V.pitch = V.camPitch = V.fwdPitch; }
    V.vx = V.vy = 0; V.on = null;
  }
  V.kind = kind;

  // the wheel
  if (!inp) cf.turn = null;
  else cf.turn = inp.turnKeys ? press(V.keyT, sign(inp.turn), RATE.turnTap, RATE.turnRamp, dt) : curve(inp.turn, RATE.turnCurve);

  if (stern) {
    V.yaw = V.camYaw = wrap(s.a + PI); V.pitch = V.camPitch = RATE.sternPitch; V.mouse = false;
    cf.yaw = inp ? V.yaw : NaN; cf.pitch = inp ? V.pitch : 0;
    return cf;
  }

  if (!inp || inp.free) { // the sim aims (a bot, or one set of keys for everything): the view follows it
    if (inp) {
      V.lean += (leanOf(w, s) - V.lean) * toward(RATE.leanEase, dt);
      V.flat.x = cos(s.a + V.lean); V.flat.y = sin(s.a + V.lean);
    }
    const k = toward(RATE.follow, dt);
    V.yaw = wrap(V.yaw + wrap(F.yaw - V.yaw) * k); V.pitch += (F.pitch - V.pitch) * k;
    V.camYaw = V.yaw; V.camPitch = V.pitch; V.mouse = false; V.on = null;
    cf.yaw = NaN; cf.pitch = 0;
    return cf;
  }

  // the sight: sticks and keys turn it, the pointer moves about in it
  const fov = inp.fov > 0 ? inp.fov : RATE.fov, wide = fov / RATE.fov, ptr = inp.mouse ? inp.ptr : null;
  V.slow += ((ptr ? 1 : slowdown(w)) - V.slow) * toward(RATE.slowEase, dt);
  const px = inp.keys ? press(V.keyX, sign(inp.x), RATE.tap, RATE.ramp, dt) : curve(inp.x, RATE.curve);
  const py = inp.keys ? press(V.keyY, sign(inp.y), RATE.tap, RATE.ramp, dt) : curve(inp.y, RATE.curve);
  V.vx = glide(V.vx, px * RATE.yaw * wide * V.slow, dt); V.vy = glide(V.vy, py * RATE.pitch * wide * V.slow, dt);
  if (ptr) {
    const tv = tan(fov * PI / 360), th = tv * (inp.aspect || 1), gx = ptr.gx || 0, gy = ptr.gy || 0, rx = ptr.rx || 1, ry = ptr.ry || 1;
    let ux = (ptr.x - gx) / rx, uy = (ptr.y - gy) / ry; // on the glass: its rim is 1
    if (ptr.p) { const n = max(1, pow(pow(abs(ux), ptr.p) + pow(abs(uy), ptr.p), 1 / ptr.p)); ux /= n; uy /= n; } else { ux = clamp(ux, -1, 1); uy = clamp(uy, -1, 1); }
    const mx = gx + ux * rx, my = gy + uy * ry;
    const ex = ptr.pan ? pow(max(0, abs(ux) - RATE.edge) / (1 - RATE.edge), RATE.panCurve) * sign(ux) : 0;
    const ey = ptr.pan ? pow(max(0, abs(uy) - RATE.edge) / (1 - RATE.edge), RATE.panCurve) * sign(uy) : 0;
    V.camYaw += (V.vx + ex * RATE.pan * wide) * dt;
    const top = max(0, FP.pitchMax - fov * PI / 360); // the gun can reach every point of the glass, so the crosshair never leaves the pointer
    V.camPitch = clamp(V.camPitch + (V.vy + ey * RATE.panPitch * wide) * dt, -top, top);
    // the ray through that point of the glass: forward + right * x + up * y
    const cy = cos(V.camYaw), sy = sin(V.camYaw), cp = cos(V.camPitch), sp = sin(V.camPitch), x = mx * th, y = my * tv;
    const dx = cy * cp - sy * x - cy * sp * y, dy = sy * cp + cy * x - sy * sp * y;
    V.yaw = atan2(dy, dx); V.pitch = clamp(atan2(sp + cp * y, hypot(dx, dy)), -FP.pitchMax, FP.pitchMax);
    V.camYaw = wrap(V.camYaw); V.mouse = true; V.on = null;
  } else {
    const k = exp(-RATE.glide * dt), offY = wrap(V.yaw - V.camYaw) * k, offP = (V.pitch - V.camPitch) * k; // a mouse had it a moment ago
    carry(V, w, s);
    V.yaw = wrap(V.yaw + V.vx * dt); V.pitch = clamp(V.pitch + V.vy * dt, -FP.pitchMax, FP.pitchMax);
    V.camYaw = abs(offY) > 1e-4 ? wrap(V.yaw - offY) : V.yaw; V.camPitch = abs(offP) > 1e-4 ? V.pitch - offP : V.pitch;
    V.mouse = false;
  }
  cf.yaw = V.yaw; cf.pitch = V.pitch;
  return cf;
}
