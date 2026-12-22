// Defense and drive effects (60 5.4, 5.5 and their 5.14 screen rows): the four engineer gadgets (OVERCHARGE, PATCH-UP,
// BRACE, SMOKESCREEN with its cardboard decoy), the four helm maneuvers (BLINK with its blueprint, BOING, RAMMING SPEED
// with the glowing prow wedge, AFTERBURN with its burning trail), and the visible passives of the eight items.
//
// Exports
//   install(reg)       FxLayer installs it (fx/index.js, built in): event handlers, one per-frame tick, the drawers of
//                      w.clouds, w.decoys and w.puffs (they replace index.js's stand-ins) and the play() recipes
//   TECH_FX_IDS        the play() ids registered here, `<tech>.<beat>` (60 6.11): aegis.start, plate.hit, ram.wedge, ...
//   wedge(fx, s, k, hostile, mk)   draws a ram wedge on ship s at strength k (0..1) for this frame
//
// Where things come from (90 6.3, 6.4; 10 §5, 6.2): `gadget` / `gadgetEnd`, `maneuver` / `maneuverEnd`, `smoke`,
// `decoyHit`, `trailLit`, `fling`, `denied` (a blocked BLINK), `ram` (Bull Rush), `hit` / `shield` (BRACE plates light up,
// PATCH-UP patches go over the latest hits), `collision` (Spiked), `shot` (Sucker Punch). Running effects follow the
// sim's own timers (overT, patchT, braceT, ramT, afterT, smokeFreshT) and the lists w.clouds, w.decoys, w.puffs,
// w.rockets (fooled rockets for NOPE!; fx/weapons.js draws the '?' over them), w.shots (Return to Sender). It writes
// nothing to the sim. What the model itself does (spinning modules, the kit's wedge channel, engine flames, the armour
// clamp) is ShipView's; poses go through world.js poseOf, and a jump lets go of the engine ribbons (world.js cutTrails).
// Per-frame cost: a few hundred bytes of boxed numbers in a busy frame (V8, measured headless), none in the quad loops.
//
// 3D mode (91 section 3, fx.fp): everything is drawn at its owner's height (FPX[0] of pools.js, put back to 0 after each
// loop). The ram wedge is a flat drawing seen from above, so other ships carry wedge3 (a cone of light with bow shock
// rings) and the crew's own ram is bowRush, light streaming past the window. Smoke clouds have height, and the decoy
// stands upright with its painted face to the crew.
//
// API details settled here
//   - Decoys and blueprints (60 5.4, 5.5) are made from the owner's cached geometry: the owner's ShipView (opts.views)
//     lends its cache entry (refcounted through view.cache.get/release); without a view, FxLayer's opts.cache bakes one;
//     without either they fall back to frame quads (a cardboard disc, a blue outline). Six slots in all, 1 draw call
//     each (+1 for a decoy's stick); the glow mesh is not drawn (every glow channel is 0 anyway).
//   - Callouts ("GOOD AS NEW!", "CLANG!", "OVER HERE!", "NOPE!") go through fx.callout(), crew moments only.
//   - play() stages a beat on opts.ship when given; otherwise on one of eight FX-only stand-in ships at (x, y, a, r).
//     Staged runs write the item's timer on the ship they were handed (and only then), so domes, the screen and the
//     ShipView react in the gallery; timers set by the sim are only ever read. The passive beats (aegis.passive,
//     smoke.passive, boosters.passive, boosters.during) fit the item on that ship for a few seconds and put its own
//     back. FxLayer.play hands a copy instead of a ship of a live sim world, so none of this reaches the sim.
//   - Mk scaling (60 5.1): sizes x 1 / 1.12 / 1.25 and counts x 1 / 1.25 / 1.5; enemy versions x 0.7 with red rims.
// Per frame: no object allocation (records, ribbons, stand-ins and staged lists are made once; frame quads go through the
// boxing-free FQ path in the loops; numbers reach the draw functions through the scratch NUM).
import * as THREE from '../../../vendor/three.module.min.js';
import { ToonLit } from '../light.js';
import { makeShipMaterials, disposeShipMaterials, setTint, FX_MAX } from '../shipkit.js';
import { modelIdFor } from '../shipdata.js';
import { ANCHORS } from '../../sim/anchors.js';
import { pstyle, qstyle, fxRand, fxRandN, FXR, fxRange, fxSign, hyp, bakeInked, GLYPH, FPX } from './pools.js';
import { poseOf, cutTrails, FQ, fqPut, PE, RH, AP, ribHead } from './world.js';

const TAU = Math.PI * 2, PI = Math.PI;
const C = (h) => new THREE.Color(h);
const W = C('#ffffff'), OVER = C('#fff1b8'), MINT = C('#7dff8a'), PINK = C('#ff9fd6'), BRONZE = C('#ffcf6b'), IRON = C('#9aa0ad');
const DUST = C('#9a8a76'), SMOKE_A = C('#6f6a8c'), SMOKE_B = C('#3a3850'), SMOKE_T = C('#5f8f8a'), CARD = C('#c9a26b'), CARD_D = C('#8a6a3e');
const BLUE = C('#7fb8ff'), BLUE_W = C('#cfe8ff'), SPRING = C('#ff7ac8'), YEL = C('#ffd34d'), MINT2 = C('#8dffc8'), GOLD = C('#ffd34d');
const RAM_HOT = C('#fff1b8'), RAM_OR = C('#ff9d2e'), FIRE = C('#ff8a2a'), FIRE_W = C('#fff3a0'), FIRE_R = C('#c2301a'), SOOT = C('#2a2430');
const HOST = C('#ff3b2e'), CYAN = C('#9ff3ff'), LAV = C('#c7a6ff');
const MKS = [1, 1, 1.12, 1.25], MKN = [1, 1, 1.25, 1.5];
const OVER_K = 1, PATCH_K = 2, BRACE_K = 3, RAM_K = 4, AFTER_K = 5;
const STI = { helm: 0, engine: 1, reactor: 2, guns: 3, heavy: 4 };

// ---------------------------------------------------------------- styles (colours converted once)
const SPARKLE = pstyle({ c0: '#ffffff', cm: '#fff1b8', c1: '#ffe9a8', life: 0.6, s0: 8, s1: 3, drag: 0.6, grav: 30, glyph: 'spark4', spin: 3 });
const GOLD_FALL = pstyle({ c0: '#fff1b8', c1: '#ffcf6b', life: 0.9, s0: 9, s1: 4, drag: 1.2, grav: -50, glyph: 'spark4', spin: 3 });
const NANO = qstyle({ shape: 'streak', flat: true, c: '#7dff8a', w0: 20, h0: 6, w1: 12, h1: 4, a0: 1, a1: 0, life: 0.7, param: 0.45, orient: 1, drag: 3.2, minPx: 1.5, lifeJ: 0.3 });
const PLUS = pstyle({ c0: '#e8ffe8', c1: '#7dff8a', life: 0.9, s0: 11, s1: 13, a0: 1, a1: 0, drag: 2.5, grav: 34, glyph: 'plus' });
const STEAM = pstyle({ add: false, c0: '#f4f6ff', c1: '#c8cede', life: 0.8, s0: 12, s1: 30, a0: 0.45, a1: 0, drag: 1.5, grav: 24, glyph: 'puff' });
const DROPS = pstyle({ c0: '#ffffff', cm: '#ff9fe0', c1: '#9ff3ff', life: 0.35, s0: 6, s1: 3, drag: 2 });
const SHARD = pstyle({ c0: '#ffffff', cm: '#ffcf6b', c1: '#9aa0ad', life: 0.45, s0: 13, s1: 6, drag: 1.1, glyph: 'hexshard', spin: 8 });
const GOLD_SPARK = pstyle({ c0: '#ffffff', cm: '#ffe6a0', c1: '#ffcf6b', life: 0.4, s0: 6, s1: 2, drag: 2 });
const SPIKE_SPARK = pstyle({ c0: '#ffffff', cm: '#ffd27a', c1: '#ff9a3d', life: 0.35, s0: 6, s1: 2, drag: 1.8 });
const DUSTP = pstyle({ add: false, c0: '#a8987f', c1: '#6f6a78', life: 0.7, s0: 12, s1: 26, a0: 0.45, a1: 0, drag: 2, glyph: 'puff', spin: 1 });
const CAN_SMOKE = pstyle({ add: false, c0: '#8a84a8', c1: '#3a3850', life: 1.0, s0: 26, s1: 60, a0: 0.5, a1: 0, drag: 2.4, glyph: 'puff', spin: 1 });
const CONF_CARD = pstyle({ add: false, c0: '#d9b27a', c1: '#8a6a3e', life: 1.3, s0: 10, s1: 10, a0: 1, a1: 0, drag: 1.6, grav: -30, glyph: 'confetti', spin: 9 });
const PIXELS = pstyle({ c0: '#ffffff', cm: '#cfe8ff', c1: '#7fb8ff', life: 0.55, s0: 7, s1: 3, drag: 0.8, grav: 10, glyph: 'dot-hard', spin: 2 });
const BLINK_P = pstyle({ c0: '#ffffff', cm: '#cfe8ff', c1: '#7fb8ff', life: 0.45, s0: 7, s1: 2, drag: 1.6 });
const SPRING_P = pstyle({ c0: '#ffffff', cm: '#ff9fd6', c1: '#ff7ac8', life: 0.8, s0: 14, s1: 10, drag: 1.6, grav: 30, glyph: 'spring', spin: 5 });
const RAM_P = pstyle({ c0: '#ffffff', cm: '#fff1b8', c1: '#ff9d2e', life: 0.3, s0: 6, s1: 2, drag: 1.2 });
const LICK = pstyle({ c0: '#fff3a0', cm: '#ff8a2a', c1: '#c2301a', life: 0.4, s0: 18, s1: 6, drag: 1, grav: 34, low: true });
const LICK_B = pstyle({ c0: '#ffffff', cm: '#cfe8ff', c1: '#7fb8ff', life: 0.4, s0: 18, s1: 6, drag: 1, grav: 34, low: true });
const EMBER = pstyle({ c0: '#fff0b0', cm: '#ffb347', c1: '#ff4a1f', life: 1.2, s0: 6, s1: 3, drag: 0.9, grav: 12, glyph: 'ember', spin: 2, low: true });
const TRAIL_SM = pstyle({ add: false, c0: '#4a4d5c', c1: '#2a2b33', life: 1.4, s0: 20, s1: 44, a0: 0.35, a1: 0, drag: 0.8, grav: 10, glyph: 'puff', spin: 0.6, low: true });
const BACKFIRE_P = pstyle({ c0: '#ffffff', cm: '#ffd27a', c1: '#ff5a2a', life: 0.35, s0: 8, s1: 3, drag: 2 });
const WHOOSH = qstyle({ shape: 'streak', flat: true, c: '#ffffff', w0: 46, h0: 5, w1: 80, h1: 2, a0: 0.75, a1: 0, life: 0.3, param: 0.3, minPx: 1.5 });

// ---------------------------------------------------------------- helpers
const mkOf = (t) => (t && t.mk ? (t.mk < 1 ? 1 : t.mk > 3 ? 3 : t.mk | 0) : 1);
const defOf = (s) => (s && s.tech && s.tech.defense ? s.tech.defense : null);
const drvOf = (s) => (s && s.tech && s.tech.drive ? s.tech.drive : null);
const crewOf = (fx, s) => !!(s && (s.isPlayer || s === fx.player));
const hostOf = (s) => !!(s && s.team !== 'P' && !s.isPlayer);
const _a = { x: 0, y: 0, z: 0 }, _b = { x: 0, y: 0, z: 0 }, _c = new THREE.Color();
// a ship's per-ship tech state (on its FxLayer record): last frame's offline stations, burning, bubbled, hull and
// heading, the two latest hull hits (ship-local), and a few timers. Only ships in w.ships have one.
function tstOf(fx, s) {
  const r = s && s.id != null ? fx.byId.get(s.id) : null;
  if (!r || !r.tracked) return null;
  return r.tech || (r.tech = { hp: -1, plusT: 0.6, off: 0, burn: 0, bub: 0, hitN: 0, hx: new Float32Array(2), hz: new Float32Array(2),
    a: 0, aOk: 0, springT: 0, flareT: 0, glint: fxRand() * TAU });
}
const timerOf = (s, k) => (k === OVER_K ? s.overT : k === PATCH_K ? s.patchT : k === BRACE_K ? s.braceT : k === RAM_K ? s.ramT : s.afterT) || 0;
function setTimer(s, k, v) { if (k === OVER_K) s.overT = v; else if (k === PATCH_K) s.patchT = v; else if (k === BRACE_K) s.braceT = v; else if (k === RAM_K) s.ramT = v; else s.afterT = v; }
// Frame quads in loops are written straight into world.js' scratch row FQ and pushed with fqPut(batch): no double ever
// crosses a call there (V8 boxes a double passed to a call it does not inline, and the bigger loops overrun its budget).
const F = FQ;   // F[0] shape, 1-3 x y(height) z, 4-5 size, 6 rot, 7-9 colour (fc), 10 alpha, 11 param, 12 flat, 13 minPx
function fc(c) { F[7] = c.r; F[8] = c.g; F[9] = c.b; }   // only an object crosses this call
// numbers handed to the per-frame draw functions: NUM[0] time left (or wedge strength), NUM[1] fxDt
const NUM = new Float64Array(2);

// ---------------------------------------------------------------- running effects (one record per ship and kind)
function newRun() {
  return { kind: 0, ship: null, t: 0, dur: 1, mk: 1, staged: false, end: -1, host: false, crew: false, acc: 0, acc2: 0,
    blocked: 0, clang: false, hit: false, ph: 0, rib: new Int16Array([-1, -1, -1]), pf: new Float32Array(8) };
}
function runFor(T, s, kind) { const L = T.runs; for (let i = 0; i < L.length; i++) if (L[i].kind === kind && L[i].ship === s) return L[i]; return null; }
function freeRun(fx, R) { for (let k = 0; k < 3; k++) { fx.ribbons.release(R.rib[k]); R.rib[k] = -1; } R.kind = 0; R.ship = null; }
function startRun(fx, T, s, kind, dur, mk, staged) {
  let R = runFor(T, s, kind);
  if (R) freeRun(fx, R);
  else { const L = T.runs; for (let i = 0; i < L.length; i++) if (!L[i].kind) { R = L[i]; break; } }
  if (!R) return null;
  R.kind = kind; R.ship = s; R.t = 0; R.dur = dur > 0 ? dur : 1; R.mk = mk; R.staged = !!staged; R.end = -1;
  R.host = hostOf(s); R.crew = crewOf(fx, s); R.acc = R.acc2 = 0; R.blocked = 0; R.clang = false; R.hit = false; R.ph = fxRand() * TAU;
  R.pf.fill(0);
  if (staged) setTimer(s, kind, R.dur);
  return R;
}
const cnt = (R, n) => n * MKN[R.mk] * (R.host ? 0.7 : 1);

// ---------------------------------------------------------------- OVERCHARGE (aegis)
function startOver(fx, T, s, dur, mk, staged) {
  const R = startRun(fx, T, s, OVER_K, dur, mk, staged);
  if (!R || !fx.near(s.x, s.y)) return R;
  const r = s.radius || 26, tracked = fx.byId.has(s.id);
  if (tracked && s.shCap > 0) {   // a white-gold band sweeps both domes stern to bow; Surge: both jump to full brightness
    const st = fx.shieldState(s);
    fx.shields.focus(st, true);
    if (mk >= 3) { st.fore.flashT = 0.2; st.aft.flashT = 0.2; }
  }
  fx.ring(s.x, s.y, 0, 2.2 * r * MKS[mk], 0.35, OVER, 1, 6, 0.05);
  fx.glow(s.x, 8, s.y, 3 * r, OVER, 0.7, 0.2);
  if (mk >= 3) { fx.ring(s.x, s.y, 0, 3 * r, 0.3, W, 0.9, 7, 0.04); fx.glow(s.x, 10, s.y, 4.5 * r, W, 0.55, 0.2); }
  return R;
}
function drawOver(fx, R, s) {
  const left = NUM[0], dt = NUM[1], r = s.radius || 26, n = R.mk >= 3 ? 8 : 6, k = MKS[R.mk], blink = (left < 0.5 ? (Math.sin(left * PI * 8) > 0 ? 1 : 0.25) : 1) * (fx.fp ? 0.6 : 1);
  const spin = R.ph + R.t * 1.3, R1 = 1.5 * r, Q = fx.qOver;
  let px = 0, pz = 0;
  for (let i = 0; i <= n; i++) {   // the nodes orbit at 1.5 r, joined by a faint lattice line
    const a = spin + (i * TAU) / n, x = s.x + Math.cos(a) * R1, z = s.y + Math.sin(a) * R1, y = 0.35 * r + 0.08 * r * Math.sin(R.t * 3 + i);
    if (i > 0) { const dx = x - px, dz = z - pz; F[0] = 3; F[1] = (x + px) / 2; F[2] = y; F[3] = (z + pz) / 2; F[4] = Math.sqrt(dx * dx + dz * dz); F[5] = 3; F[6] = Math.atan2(dz, dx); fc(OVER); F[10] = 0.25 * blink; F[11] = 0.2; F[12] = 1; F[13] = 1.5; fqPut(Q); }
    px = x; pz = z;
    if (i === n) break;
    F[0] = 7; F[1] = x; F[2] = y; F[3] = z; F[4] = 0.5 * r * k; F[5] = 0.5 * r * k; F[6] = a; fc(OVER); F[10] = 0.95 * blink; F[11] = 0.13; F[12] = 0; F[13] = 1.5; fqPut(Q);
    F[0] = 0; F[1] = x; F[2] = y + 1; F[3] = z; F[4] = 0.3 * r * k; F[5] = 0.3 * r * k; F[6] = 0; fc(GOLD); F[10] = 0.75 * blink; F[11] = 0; F[12] = 0; F[13] = 0; fqPut(Q);
  }
  R.acc += cnt(R, 12) * dt * fx.quality;   // sparkles climbing the domes as they refill
  while (R.acc >= 1) {
    R.acc -= 1;
    const th = fxRand() * TAU, d = r * fxRange(0.95, 1.3);
    fx.p(SPARKLE, s.x + Math.cos(th) * d, fxRange(0, 0.25 * r), s.y + Math.sin(th) * d, (s.vx || 0) * 0.85, 34, (s.vy || 0) * 0.85, k);
  }
}
function endOver(fx, R, s) {
  if (fx.near(s.x, s.y)) { const r = s.radius || 26; fx.burst(GOLD_FALL, cnt(R, 8), s.x, 0.7 * r, s.y, 70, 0.2); fx.glow(s.x, 6, s.y, 2.5 * r, OVER, 0.4, 0.3); }
  freeRun(fx, R);
}

// ---------------------------------------------------------------- PATCH-UP (nanostitch)
const FN = {
  // a thread zips from the defense module to a station that was offline, then three stitches and a plus
  zip(fx, id, j) {
    const s = fx._ship(id), st = s && s.stations && s.stations[j];
    if (!st || !fx.near(s.x, s.y)) return;
    const d = fx.anchor(s, 'defense', 0, _a), p = fx.stationPos(s, st, _b), dx = p.x - d.x, dz = p.z - d.z, L = hyp(dx, dz) || 1;
    fx.streak((d.x + p.x) / 2, p.y + 2, (d.z + p.z) / 2, L, 3, Math.atan2(dz, dx), MINT, 0.9, 0.35, 0.3, L, 2, 1.5);
    const q = fx.qOver.add(0, d.x, p.y + 3, d.z, 10, 10, 8, 8, 0, W.r, W.g, W.b, 1, 0.4, 0.15, 0, 0, 0, 0, 0, false);
    fx.qOver.setVel(q, dx / 0.15, 0, dz / 0.15, 0);
    for (let k = 0; k < 3; k++) fx.after(0.15 + k * 0.1, FN.stitch, id, j, k);
    fx.after(0.5, FN.plus, id, j);
  },
  stitch(fx, id, j, k) {
    const s = fx._ship(id), st = s && s.stations && s.stations[j];
    if (!st) return;
    const p = fx.stationPos(s, st, _b), r = s.radius || 26, a = (s.a || 0) + PI / 2, o = (k - 1) * 0.16 * r;
    fx.glyphQ(GLYPH.stitch, p.x + Math.cos(a) * o, p.y + 0.4 * r, p.z + Math.sin(a) * o, 0.34 * r, PINK, 1, 0.9, true, 0, 0, 0.42 * r, 1);
  },
  plus(fx, id, j) {
    const s = fx._ship(id), st = s && s.stations && s.stations[j];
    if (!st) return;
    const p = fx.stationPos(s, st, _b);
    fx.burst(PLUS, 8, p.x, p.y + 4, p.z, 60, 0.6);
  },
  // a stitched patch (a heart at Mk III) over a smoke anchor or a recent hit, for 3 s
  patch(fx, id, lx, lz, y, size, heart) {
    fx.decals.add(id, lx, lz, y, fxRand() * TAU, size, 2 + (heart ? GLYPH.heart : GLYPH.stitch), 3, PINK);
  },
};
function startPatch(fx, T, s, dur, mk, staged) {
  const R = startRun(fx, T, s, PATCH_K, dur, mk, staged);
  if (!R) return R;
  for (let j = 0; j < 3; j++) R.rib[j] = fx.ribbons.alloc(5, MINT, PINK, 1, 0.3);
  if (!fx.near(s.x, s.y)) return R;
  const r = s.radius || 26, d = fx.anchor(s, 'defense', 0, _a), ts = tstOf(fx, s);
  for (let i = 0, n = Math.round(cnt(R, 24) * fx.quality); i < n; i++) {   // 24 nano-bots pour out of the defense module
    const a = fxRand() * TAU, sp = fxRange(90, 210);
    fx.q(NANO, d.x, d.y + 2, d.z, 1, 0, Math.cos(a) * sp + (s.vx || 0), 10, Math.sin(a) * sp + (s.vy || 0));
  }
  fx.glow(d.x, d.y + 3, d.z, 1.6 * r, MINT, 0.7, 0.2);
  if (ts && ts.burn) for (let k = 0; k < 3; k++) { const p = fx.anchor(s, 'smoke', k, _b); fx.p(STEAM, p.x, p.y + 3, p.z, fxSign() * 10, 26, fxSign() * 10, 0.9 + r / 60); }
  if (ts && ts.bub) { fx.burst(DROPS, 12, s.x, 6, s.y, 150, 0.5, 0, PI, 0, 0, 1.4); fx.ring(s.x, s.y, 0, 1.4 * r, 0.18, W, 0.9, 4, 0.08); }
  // the stations that were down a moment ago get a thread each, then "GOOD AS NEW!"
  let nz = 0;
  const L = s.stations;
  if (ts && L) for (let j = 0; j < L.length; j++) if (ts.off & (1 << (STI[L[j].id] ?? 7))) fx.after(0.05 + 0.12 * nz++, FN.zip, s.id, j);
  if (nz && R.crew) fx.callout('GOOD AS NEW!', s.x, s.y, '#7dff8a');
  // patches over the smoke anchors and the latest hits, appearing over 0.6 s
  const A = ANCHORS[s.model];
  if (A && s.id != null) {
    const k = (s.radius || A.R0) / A.R0, sm = A.smoke || [], h = (A.dome ? A.dome[1] : 0.4 * A.R0) * k * 0.9 + 3;
    let np = 0;
    for (let i = 0; i < sm.length && np < 4; i++, np++) fx.after(0.15 + 0.12 * np, FN.patch, s.id, sm[i][0] * k, sm[i][2] * k, h, 0.5 * r, mk >= 3 ? 1 : 0);
    if (ts) for (let i = 0; i < Math.min(2, ts.hitN); i++, np++) fx.after(0.15 + 0.12 * np, FN.patch, s.id, ts.hx[i], ts.hz[i], h, 0.5 * r, mk >= 3 ? 1 : 0);
  }
  return R;
}
function drawPatch(fx, R, s) {
  const dt = NUM[1], r = s.radius || 26, grow = Math.min(1, R.t / 0.35), Rb = fx.ribbons;
  for (let j = 0; j < 3; j++) {   // three threads winding round the ship
    const sg = j % 2 ? -1 : 1, ang = R.ph + j * 2.1 + sg * R.t * (5.5 + j), rad = r * (1.12 + 0.16 * j) * grow;
    RH[0] = s.x + Math.cos(ang) * rad; RH[1] = 0.45 * r + 0.35 * r * Math.sin(ang * 1.5 + j); RH[2] = s.y + Math.sin(ang) * rad; ribHead(Rb, R.rib[j]);
  }
  R.acc += 3 * dt;
  while (R.acc >= 1) {
    R.acc -= 1; fxRandN(2);
    PE[0] = s.x + (FXR[0] * 2 - 1) * 0.5 * r; PE[1] = 0.5 * r; PE[2] = s.y + (FXR[1] * 2 - 1) * 0.5 * r; PE[3] = (s.vx || 0) * 0.9; PE[4] = 22; PE[5] = (s.vy || 0) * 0.9; PE[6] = 0.9; fx.pe(PLUS);
  }
  const L = s.stations;
  if (R.mk >= 3 && L) {   // Double Stitch: every station wears a small turning ring of stitches
    const Q = fx.qOver;
    for (let j = 0; j < L.length; j++) {
      const p = fx.stationPos(s, L[j], _b);
      for (let q = 0; q < 3; q++) {
        const a = R.t * 3 + (q * TAU) / 3 + j;
        F[0] = 12; F[1] = p.x + Math.cos(a) * 0.26 * r; F[2] = p.y + 0.4 * r; F[3] = p.z + Math.sin(a) * 0.26 * r; F[4] = 0.26 * r; F[5] = 0.26 * r; F[6] = a; fc(PINK); F[10] = 0.95; F[11] = GLYPH.stitch; F[12] = 0; F[13] = 0; fqPut(Q);
      }
    }
  }
}
function endPatch(fx, R, s) {
  if (fx.near(s.x, s.y)) { const r = s.radius || 26; fx.ring(s.x, s.y, 0, 1.8 * r, 0.3, MINT, 1, 5, 0.06); fx.burst(PLUS, cnt(R, 6), s.x, 0.5 * r, s.y, 70, 0.6); }
  freeRun(fx, R);   // the threads retract: their ribbons are released and run out in 0.26 s
}

// ---------------------------------------------------------------- BRACE (plate)
const PLATES = 7;
function startBrace(fx, T, s, dur, mk, staged) {
  const R = startRun(fx, T, s, BRACE_K, dur, mk, staged);
  if (!R || !fx.near(s.x, s.y)) return R;
  const r = s.radius || 26, v = fx.view(s.id);
  if (v && v.setFlash) v.setFlash(0.5);
  fx.ring(s.x, s.y, 0, 1.6 * r, 0.25, DUST, 0.75, 2, 0.08);
  fx.burst(DUSTP, cnt(R, 8), s.x, 4, s.y, 90, 0.2);
  return R;
}
function plateAngle(R) { return R.ph + R.t * 0.8; }
function drawBrace(fx, R, s) {
  const left = NUM[0], dt = NUM[1], r = s.radius || 26, P = r * MKS[R.mk], ring = 1.25 * r, base = plateAngle(R), y = 0.32 * r;
  const blink = (left < 0.5 ? (Math.sin(left * PI * 8) > 0 ? 1 : 0.3) : 1) * (fx.fp ? 0.6 : 1),   // side on, the plates of a ring overlap
     QO = fx.qOver, QA = fx.qAlpha;
  for (let i = 0; i < PLATES; i++) {   // seven rune plates slam into place clockwise over 0.2 s, then the wall turns
    const ap = (R.t - (i * 0.2) / PLATES) / 0.06;
    if (ap <= 0) continue;
    const pop = ap < 1 ? ap * (1.35 - 0.35 * ap) : 1, fl = R.pf[i];
    if (fl > 0) R.pf[i] = Math.max(0, fl - dt);
    const f = fl / 0.15, a = base + (i * TAU) / PLATES, d = ring - 3 * f, x = s.x + Math.cos(a) * d, z = s.y + Math.sin(a) * d, sz = P * pop;
    _c.copy(IRON).lerp(OVER, f);
    F[0] = 6; F[1] = x; F[2] = y; F[3] = z; F[4] = 0.74 * sz; F[5] = 0.74 * sz; F[6] = 0; fc(_c); F[10] = 0.92 * blink; F[11] = 0.12; F[12] = 0; F[13] = 0; fqPut(QA);
    _c.copy(BRONZE).lerp(W, f);
    F[0] = 7; F[1] = x; F[2] = y + 0.5; F[3] = z; F[4] = sz; F[5] = sz; F[6] = 0; fc(_c); F[10] = blink; F[11] = 0.11; F[12] = 0; F[13] = 1.5; fqPut(QO);
    F[0] = 12; F[1] = x; F[2] = y + 1; F[3] = z; F[4] = 0.46 * sz; F[5] = 0.46 * sz; F[6] = 0; fc(_c); F[10] = 0.95 * blink; F[11] = GLYPH.rune1 + (i % 4); F[12] = 0; F[13] = 0; fqPut(QO);
    if (f > 0) { F[0] = 0; F[1] = x; F[2] = y + 2; F[3] = z; F[4] = 1.5 * sz; F[5] = 1.5 * sz; F[6] = 0; fc(OVER); F[10] = f; F[11] = 0; F[12] = 0; F[13] = 0; fqPut(QO); }
    if (R.mk >= 3) {   // Spiked: every plate grows a point
      const L = 0.5 * sz, cx = s.x + Math.cos(a) * (d + 0.42 * sz + L / 2), cz = s.y + Math.sin(a) * (d + 0.42 * sz + L / 2);
      F[0] = 5; F[1] = cx; F[2] = y; F[3] = cz; F[4] = L; F[5] = 0.6 * L; F[6] = a + PI; fc(W); F[10] = 0.9 * blink; F[11] = 0.35; F[12] = 1; F[13] = 2; fqPut(QO);
    }
  }
}
// a blocked hit lights the plate nearest the impact, knocks it in, and counts toward CLANG!
function braceHit(fx, R, s, x, y, taken) {
  const r = s.radius || 26, rel = Math.atan2(y - s.y, x - s.x) - plateAngle(R);
  const i = ((Math.round(rel / (TAU / PLATES)) % PLATES) + PLATES) % PLATES, a = plateAngle(R) + (i * TAU) / PLATES;
  R.pf[i] = 0.15;
  const px = s.x + Math.cos(a) * 1.25 * r, pz = s.y + Math.sin(a) * 1.25 * r;
  if (fx.near(px, pz)) fx.burst(GOLD_SPARK, cnt(R, 10), px, 0.32 * r, pz, 160, 0.7, a, 0.9);
  if (!R.crew) return;
  fx.screen.panelGlow('eng', '#ffcf6b');
  R.blocked += taken * 3;   // BRACE lets a quarter through (10 5.4): three times what got through was blocked
  if (!R.clang && R.blocked >= 40) { R.clang = true; fx.callout('CLANG!', s.x, s.y, '#ffcf6b'); }
}
function endBrace(fx, R, s) {
  if (fx.near(s.x, s.y)) {   // every plate breaks into four shards
    const r = s.radius || 26, base = plateAngle(R);
    for (let i = 0; i < PLATES; i++) {
      const a = base + (i * TAU) / PLATES, x = s.x + Math.cos(a) * 1.25 * r, z = s.y + Math.sin(a) * 1.25 * r;
      fx.burst(SHARD, 4 * MKN[R.mk], x, 0.32 * r, z, 160, 0.5, a, 0.8, (s.vx || 0) * 0.5, (s.vy || 0) * 0.5);
    }
  }
  freeRun(fx, R);
}

// ---------------------------------------------------------------- RAMMING SPEED (ram)
export function wedge(fx, s, k, host, mk) { NUM[0] = k; wedgeN(fx, s, host, mk); }
function wedgeN(fx, s, host, mk) {   // strength in NUM[0]
  const k = NUM[0];
  if (!(k > 0.01)) return;
  const p = fx.anchor(s, 'prow', 0, _a), r = s.radius || 26, a = s.a || 0, c = Math.cos(a), sn = Math.sin(a);
  if (fx.fp) { if (s === fx.player) bowRush(fx, s, k, mk); else wedge3(fx, s, p.x, p.y, p.z, k, host, mk); return; }
  const L = 1.6 * r * MKS[mk], ax = p.x + c * 1.2 * r, az = p.z + sn * 1.2 * r, rot = a + PI, Q = fx.qUnder;
  // flat at y = -2, apex 1.2 r ahead of the prow, opening aft: a soft outer spill, the orange body, the hot white-gold core
  F[0] = 5; F[1] = ax - c * L * 0.58; F[2] = -2.3; F[3] = az - sn * L * 0.58; F[4] = L * 1.16; F[5] = 2 * L * 1.16 * Math.sin(0.6); F[6] = rot; fc(host ? HOST : RAM_OR); F[10] = (host ? 0.55 : 0.3) * k; F[11] = 0.6; F[12] = 1; F[13] = 2.5; fqPut(Q);
  F[0] = 5; F[1] = ax - c * L * 0.5; F[2] = -2; F[3] = az - sn * L * 0.5; F[4] = L; F[5] = 2 * L * Math.sin(0.5); F[6] = rot; fc(RAM_OR); F[10] = 0.8 * k; F[11] = 0.5; F[12] = 1; F[13] = 2.5; fqPut(Q);
  F[0] = 5; F[1] = ax - c * L * 0.45; F[2] = -1.9; F[3] = az - sn * L * 0.45; F[4] = L * 0.9; F[5] = 2 * L * 0.9 * Math.sin(0.34); F[6] = rot; fc(RAM_HOT); F[10] = 0.9 * k; F[11] = 0.34; F[12] = 1; F[13] = 2; fqPut(Q);
  if (mk >= 3) { F[0] = 5; F[1] = ax - c * L * 0.4; F[2] = -1.8; F[3] = az - sn * L * 0.4; F[4] = L * 0.8; F[5] = 2 * L * 0.8 * Math.sin(0.2); F[6] = rot; fc(W); F[10] = 0.8 * k; F[11] = 0.2; F[12] = 1; F[13] = 2; fqPut(Q); }
  F[0] = 0; F[1] = ax - c * 0.2 * r; F[2] = 4; F[3] = az - sn * 0.2 * r; F[4] = 1.1 * r; F[5] = 1.1 * r; F[6] = 0; fc(RAM_HOT); F[10] = 0.45 * k; F[11] = 0; F[12] = 0; F[13] = 0; fqPut(fx.qOver);   // light ahead of the nose
}
// 3D mode. Another ship's wedge: the same three fans at the prow's height, turned to the eye, and a bow shock ring round
// the nose, which is what a rammer looks like when it is coming straight at the glass.
function wedge3(fx, s, px, h, pz, k, host, mk) {
  const r = s.radius || 26, a = s.a || 0, c = Math.cos(a), sn = Math.sin(a), L = 1.6 * r * MKS[mk], ax = px + c * 1.2 * r, az = pz + sn * 1.2 * r, Q = fx.qOver, t = fx.time;
  F[0] = 5; F[2] = h; F[6] = a + PI; F[12] = 1; F[13] = 2.5; F[14] = 0;
  F[1] = ax - c * L * 0.58; F[3] = az - sn * L * 0.58; F[4] = L * 1.16; F[5] = 2 * L * 1.16 * Math.sin(0.6); fc(host ? HOST : RAM_OR); F[10] = (host ? 0.55 : 0.3) * k; F[11] = 0.6; fqPut(Q);
  F[1] = ax - c * L * 0.5; F[3] = az - sn * L * 0.5; F[4] = L; F[5] = 2 * L * Math.sin(0.5); fc(RAM_OR); F[10] = 0.7 * k; F[11] = 0.5; fqPut(Q);
  F[1] = ax - c * L * 0.45; F[3] = az - sn * L * 0.45; F[4] = L * 0.9; F[5] = 2 * L * 0.9 * Math.sin(0.34); fc(RAM_HOT); F[10] = 0.7 * k; F[11] = 0.34; fqPut(Q);
  F[0] = 0; F[1] = ax; F[3] = az; F[4] = F[5] = 0.9 * r; F[6] = 0; fc(RAM_HOT); F[10] = 0.6 * k; F[11] = 0; F[12] = 0; F[13] = 0; fqPut(Q);
  for (let i = 0; i < 2; i++) {
    const q = (t * 2.2 + i * 0.5) % 1;
    F[0] = 1; F[1] = ax - c * L * q; F[3] = az - sn * L * q; F[4] = F[5] = (0.5 + 1.9 * q) * r; fc(host ? HOST : RAM_OR); F[10] = 0.6 * k * (1 - q); F[11] = 0.1; F[12] = 0; F[13] = 2; fqPut(Q);
  }
}
// The crew's own charge, from the seat: hot rings rush in from ahead and open round the glass, sparks fly past it.
function bowRush(fx, s, k, mk) {
  const r = s.radius || 26, a = s.a || 0, c = Math.cos(a), sn = Math.sin(a), Q = fx.qOver;
  F[0] = 1; F[2] = 0.4 * r; F[6] = 0; F[11] = 0.09; F[12] = 0; F[13] = 2; F[14] = 0;
  for (let i = 0; i < 4; i++) {
    const q = (fx.time * 1.7 + i * 0.25) % 1, d = r * (9 - 6.6 * q);
    F[1] = s.x + c * d; F[3] = s.y + sn * d; F[4] = F[5] = r * (2.2 + 1.4 * q) * MKS[mk]; fc(i % 2 ? RAM_OR : RAM_HOT); F[10] = 0.55 * k * Math.sin(PI * q); fqPut(Q);
  }
}
function startRam(fx, T, s, dur, mk, staged) {
  const R = startRun(fx, T, s, RAM_K, dur, mk, staged);
  if (!R) return R;
  R.rib[0] = fx.ribbons.alloc(10, RAM_OR, FIRE_R, 1, 0.2);
  R.rib[1] = fx.ribbons.alloc(10, RAM_OR, FIRE_R, 1, 0.2);
  if (fx.near(s.x, s.y)) { const p = fx.anchor(s, 'prow', 0, _a); fx.glow(p.x, 6, p.z, 2 * (s.radius || 26), RAM_HOT, 0.9, 0.15); }
  return R;
}
function drawRam(fx, R, s, live) {   // wedge strength in NUM[0], fxDt in NUM[1]
  const k = NUM[0], dt = NUM[1], r = s.radius || 26, a = s.a || 0, c = Math.cos(a), sn = Math.sin(a);
  wedgeN(fx, s, R.host, R.mk);
  fx.anchorF(s, 'prow', 0);
  const px = AP[0], pz = AP[2];
  F[0] = 0; F[1] = px; F[2] = AP[1] + 3; F[3] = pz; F[4] = 1.4 * r; F[5] = 1.4 * r; F[6] = 0; fc(RAM_HOT); F[10] = 0.8 * k; F[11] = 0; F[12] = 0; F[13] = 0; fqPut(fx.qOver);
  if (!live) return;
  // two bow-shock ribbons peel back from the wedge's arms; sparks stream off the apex
  const L = 1.6 * r * MKS[R.mk], ax = px + c * 1.2 * r, az = pz + sn * 1.2 * r;
  for (let j = 0; j < 2; j++) {
    const t = a + PI + (j ? 0.5 : -0.5);
    RH[0] = ax + Math.cos(t) * L; RH[1] = fx.fp ? AP[1] : -2; RH[2] = az + Math.sin(t) * L; ribHead(fx.ribbons, R.rib[j]);
  }
  R.acc += cnt(R, 30) * dt * fx.quality;
  while (R.acc >= 1) {
    R.acc -= 1; fxRandN(3);
    const t = a + PI + (FXR[0] * 2 - 1) * 0.6, sp = 120 + 140 * FXR[1];
    PE[0] = ax; PE[1] = fx.fp ? AP[1] : 2; PE[2] = az; PE[3] = (s.vx || 0) * 0.5 + Math.cos(t) * sp; PE[4] = fx.fp ? 240 * (FXR[2] - 0.5) : 30 * FXR[2]; PE[5] = (s.vy || 0) * 0.5 + Math.sin(t) * sp; PE[6] = MKS[R.mk];
    fx.pe(RAM_P);
  }
}
function endRam(fx, R, s) {
  if (R.hit) { freeRun(fx, R); return; }   // the hit shattered it (world.js draws the ram impact)
  R.end = 0;                               // a miss: the wedge gutters out over 0.2 s
  fx.ribbons.release(R.rib[0]); fx.ribbons.release(R.rib[1]); R.rib[0] = R.rib[1] = -1;
  if (fx.near(s.x, s.y)) { const p = fx.anchor(s, 'prow', 0, _a); fx.burst(RAM_P, cnt(R, 6), p.x + Math.cos(s.a || 0) * (s.radius || 26), 2, p.z + Math.sin(s.a || 0) * (s.radius || 26), 120, 0.4); }
}

// ---------------------------------------------------------------- AFTERBURN (boosters): backfire and the fire trail
function backfire(fx, s, x, y, mk, host) {
  const r = s ? s.radius || 26 : 26, a = s ? s.a || 0 : 0, c = Math.cos(a), sn = Math.sin(a), kick = mk >= 3;
  const L = kick ? 160 : 2.5 * r, ha = kick ? 1.05 : 0.4, Q = fx.pq(true, 3);
  // a wedge flash pointing aft from the stern (Kick-Start: across the whole rear 120 degrees)
  Q.add(5, x - c * L * 0.5, 3, y - sn * L * 0.5, L, 2 * L * Math.sin(Math.min(1.2, ha)), L * 1.1, 2 * L * 1.1 * Math.sin(Math.min(1.2, ha)), a + PI,
    FIRE.r, FIRE.g, FIRE.b, 0.95, 0, kick ? 0.18 : 0.1, ha, 1, 2, 1, 0, false);
  Q.add(5, x - c * L * 0.35, 3.5, y - sn * L * 0.35, L * 0.7, 2 * L * 0.7 * Math.sin(Math.min(1.2, ha * 0.6)), L * 0.75, 2 * L * 0.75 * Math.sin(Math.min(1.2, ha * 0.6)), a + PI,
    1, 0.95, 0.85, 1, 0, kick ? 0.14 : 0.08, ha * 0.6, 1, 2, 1, 0, false);
  for (let i = 0; i < 2; i++) {   // two smoke rings
    const d = 0.5 * r + i * 0.6 * r;
    fx.qAlpha.add(1, x - c * d, 2 + i, y - sn * d, r * 0.9, r * 0.9, r * 3.2, r * 3.2, 0, 0.23, 0.23, 0.29, 0.55, 0, 0.6 + 0.15 * i, 0.12, 1, 0, 1, 0, false);
  }
  fx.burst(BACKFIRE_P, (kick ? 30 : 8) * (host ? 0.7 : 1), x, 4, y, kick ? 300 : 200, 0.4, a + PI, kick ? 1.05 : 0.5);
  const w = fx.w;
  if (!kick || !w || !s) return;
  const L2 = w.ships;   // Kick-Start: whoosh streaks behind every ship it kicks
  for (let i = 0; i < L2.length; i++) {
    const o = L2[i];
    if (o === s || o.alive === false || o.team === s.team) continue;
    const dx = o.x - s.x, dy = o.y - s.y, d = hyp(dx, dy) || 1;
    if (d - (o.radius || 20) > 160 || Math.cos(Math.atan2(dy, dx) - (a + PI)) < 0.5) continue;
    const ux = dx / d, uy = dy / d, ro = o.radius || 20, ang = Math.atan2(uy, ux);
    for (let k = -1; k <= 1; k++) fx.q(WHOOSH, o.x - ux * ro * 1.5 - uy * k * ro * 0.5, 4, o.y - uy * ro * 1.5 + ux * k * ro * 0.5, 1, ang, ux * 60, 0, uy * 60);
  }
}
const PIDX = new Int32Array(128);
// The trail: each puff a patch of fire, the puffs of one burn joined by a fire ribbon coloured by age (white-yellow,
// orange, deep red, then black smoke), flame licks and a little smoke, embers as each puff runs out; hostile trails carry
// a dashed red outline. Kick-Start trails burn blue-white for their first 30%.
function drawPuffList(fx, T, L) {   // T.now: the clock the puffs' ages are measured on; T.dt: fxDt
  const now = T.now, dt = T.dt, n = Math.min(L.length, PIDX.length);
  if (!n) return;
  for (let i = 0; i < n; i++) {   // sort by burn, oldest first (the sim swap-removes, so list order means nothing)
    const p = L[i];
    let j = i - 1;
    while (j >= 0) { const q = L[PIDX[j]]; if (q.burnId < p.burnId || (q.burnId === p.burnId && q.t >= p.t)) break; PIDX[j + 1] = PIDX[j]; j--; }
    PIDX[j + 1] = i;
  }
  const QU = fx.qUnder, QA = fx.qAlpha;
  let licks = (T.lickAcc += 4 * n * dt * fx.quality), smokes = (T.smokeAcc += 0.5 * n * dt * fx.quality);
  for (let i = 0; i < n; i++) {
    const p = L[PIDX[i]];
    if (!fx.near(p.x, p.y)) continue;
    const u = Math.min(1, p.t / (p.dur || 4)), host = p.team !== 'P' && !p.player, blue = burnBlue(fx, T, p) ? 1 : 0;
    const R = p.r || 40, fl = 0.9 + 0.1 * Math.sin(now * 13 + PIDX[i]);
    F[0] = 0; F[1] = p.x; F[2] = -2; F[3] = p.y; F[4] = 2 * R * fl; F[5] = 2 * R * fl; F[6] = 0; fc(blue ? BLUE_W : FIRE); F[10] = (0.5 - 0.35 * u) * (u > 0.9 ? (1 - u) * 10 : 1); F[11] = 0; F[12] = 1; F[13] = 0; fqPut(QU);
    const nx = i + 1 < n ? L[PIDX[i + 1]] : null, pv = i > 0 ? L[PIDX[i - 1]] : null;
    const linked = !!(nx && nx.burnId === p.burnId), first = !(pv && pv.burnId === p.burnId);
    // a hostile trail wears a dashed red outline (5.13 footprints): dashes along both sides, a dashed cap at each end
    if (host && (first || !linked)) { F[0] = 8; F[1] = p.x; F[2] = -6; F[3] = p.y; F[4] = (2.3 * R) / 0.85; F[5] = (2.3 * R) / 0.85; F[6] = now * 0.6; fc(HOST); F[10] = 0.6; F[11] = 9; F[12] = 1; F[13] = 2.5; fqPut(QU); }
    if (host && linked) {
      const dx = nx.x - p.x, dy = nx.y - p.y, d = Math.sqrt(dx * dx + dy * dy) || 1, ox = (-dy / d) * 1.15 * R, oy = (dx / d) * 1.15 * R, rot = Math.atan2(dy, dx);
      for (let q = 0; q < 4; q++) {
        const f = q < 2 ? 0.25 + 0.5 * q : 0.25 + 0.5 * (q - 2), sg = q < 2 ? 1 : -1;
        F[0] = 3; F[1] = p.x + dx * f + ox * sg; F[2] = -6; F[3] = p.y + dy * f + oy * sg; F[4] = Math.min(18, d * 0.3); F[5] = 3; F[6] = rot; fc(HOST); F[10] = 0.6; F[11] = 0.4; F[12] = 1; F[13] = 2.5; fqPut(QU);
      }
    }
    if (linked) {
      const dx = nx.x - p.x, dy = nx.y - p.y, d = Math.sqrt(dx * dx + dy * dy);
      if (d > 1 && d < 6 * R) {
        const wd = 50 * (1 - 0.3 * u), rot = Math.atan2(dy, dx), mx = (p.x + nx.x) / 2, my = (p.y + nx.y) / 2;
        if (u < 0.72) {
          const ca = blue ? W : u < 0.2 ? FIRE_W : FIRE, cb = blue ? BLUE : u < 0.2 ? FIRE : FIRE_R, ct = blue ? u / 0.72 : u < 0.2 ? u / 0.2 : (u - 0.2) / 0.52;
          _c.r = ca.r + (cb.r - ca.r) * ct; _c.g = ca.g + (cb.g - ca.g) * ct; _c.b = ca.b + (cb.b - ca.b) * ct;
          // one soft stretched glow per link, overlapping into a continuous band of flame (no hard core: it is not a beam)
          const fl2 = 0.85 + 0.15 * Math.sin(now * 17 + PIDX[i] * 1.7);
          F[0] = 0; F[1] = mx; F[2] = -1.5; F[3] = my; F[4] = (d + wd) * 1.5; F[5] = wd * 1.35 * fl2; F[6] = rot; fc(_c); F[10] = 0.85 * (1 - 0.45 * u); F[11] = 0; F[12] = 1; F[13] = 0; fqPut(QU);
          if (u < 0.25) { F[0] = 0; F[1] = mx; F[2] = -1.2; F[3] = my; F[4] = (d + wd) * 1.2; F[5] = wd * 0.5; F[6] = rot; fc(blue ? W : FIRE_W); F[10] = 0.5 * (1 - u / 0.25); F[11] = 0; F[12] = 1; F[13] = 0; fqPut(QU); }
        } else { F[0] = 3; F[1] = mx; F[2] = 1; F[3] = my; F[4] = d + wd * 0.5; F[5] = wd; F[6] = rot; fc(SOOT); F[10] = 0.4 * (1 - u) / 0.28; F[11] = 0; F[12] = 1; F[13] = 0; fqPut(QA); }
      }
    }
    fxRandN(7);   // licks, smoke and embers: numbers through FXR and PE (this runs per puff per frame)
    if (licks >= 1 && FXR[0] < 4 / Math.max(4, n)) {
      licks -= 1;
      PE[0] = p.x + (FXR[1] * 2 - 1) * R * 0.5; PE[1] = 2; PE[2] = p.y + (FXR[2] * 2 - 1) * R * 0.5; PE[3] = (FXR[3] * 2 - 1) * 10; PE[4] = 30; PE[5] = (FXR[4] * 2 - 1) * 10; PE[6] = 1;
      fx.pe(blue ? LICK_B : LICK);
    }
    if (smokes >= 1 && u > 0.3 && FXR[5] < 2 / Math.max(2, n)) {
      smokes -= 1;
      PE[0] = p.x; PE[1] = 6; PE[2] = p.y; PE[3] = (FXR[3] * 2 - 1) * 8; PE[4] = 10; PE[5] = (FXR[4] * 2 - 1) * 8; PE[6] = 1; fx.pe(TRAIL_SM);
    }
    if (u > 0.85 && FXR[6] < 6 * dt) {
      PE[0] = p.x + (FXR[1] * 2 - 1) * R * 0.6; PE[1] = 3; PE[2] = p.y + (FXR[2] * 2 - 1) * R * 0.6; PE[3] = (FXR[4] * 2 - 1) * 30; PE[4] = 14; PE[5] = (FXR[3] * 2 - 1) * 30; PE[6] = 1; fx.pe(EMBER);
    }
  }
  T.lickAcc = Math.min(licks, 4); T.smokeAcc = Math.min(smokes, 2);
}
// Kick-Start trails: blue-white for the first 30% of the burn. The burn's start is remembered by burnId (16 recent).
function burnBlue(fx, T, p) {
  if (p.blue !== undefined) return p.blue;   // staged puffs carry it
  const now = T.now;
  const B = T.burnId;
  let k = -1;
  for (let i = 0; i < B.length; i++) if (B[i] === p.burnId) { k = i; break; }
  if (k < 0) {
    k = T.burnN++ % B.length; B[k] = p.burnId; T.burnT0[k] = now - p.t;
    const w = fx.w, o = w && w.byId ? w.byId.get(p.owner) : null, d = drvOf(o);
    T.burnMk3[k] = d && d.id === 'boosters' && mkOf(d) >= 3 ? 1 : 0;
    T.burnDur[k] = d && d.id === 'boosters' ? [2.5, 2.5, 2.75, 3][mkOf(d)] : 2.5;
  }
  return T.burnMk3[k] === 1 && now - p.t - T.burnT0[k] < 0.3 * T.burnDur[k];
}
// something touching the trail makes it flare at that spot
function trailTouch(fx, T, w, L) {
  const S = w.ships;
  for (let i = 0; i < S.length; i++) {
    const s = S[i];
    if (s.alive === false || !fx.near(s.x, s.y)) continue;
    const ts = tstOf(fx, s);
    if (!ts || (ts.flareT -= T.dt) > 0) continue;
    for (let j = 0; j < L.length; j++) {
      const p = L[j];
      if (p.owner === s.id) continue;
      const dx = s.x - p.x, dy = s.y - p.y, rr = (p.r || 40) + (s.radius || 20);
      if (dx * dx + dy * dy > rr * rr) continue;
      fx.glow(p.x, 4, p.y, 60, FIRE, 0.9, 0.2, 1.3); fx.burst(LICK, 12, p.x, 3, p.y, 140, 0.6);   // on the trail's own level
      ts.flareT = 0.35;
      break;
    }
  }
}

// ---------------------------------------------------------------- SMOKESCREEN: clouds
// 256 fixed random numbers: per-puff jitter without a call per lookup (the puff loop runs every frame)
const RT = new Float32Array(256);
for (let i = 0; i < 256; i++) { const v = Math.sin(i * 127.1 + 311.7) * 43758.5453; RT[i] = v - Math.floor(v); }
function drawCloud(fx, c, idx, per, now) {
  if (!fx.near(c.x, c.y)) return;
  const t = c.t || 0, dur = c.dur || 6, R = c.r || 260, grow = Math.min(1, t / 0.5), fade = Math.max(0, Math.min(1, (dur - t) / 1));
  if (fade <= 0) return;
  const p = fx.player, base = ((c.owner | 0) * 37 + idx * 101) & 255, QA = fx.qAlpha, QO = fx.qOver, rk = R / 260;
  const px = p && p.alive !== false ? p.x : 1e9, pz = p && p.alive !== false ? p.y : 1e9, pr = 1.2 * ((p && p.radius) || 26);
  for (let j = 0; j < per; j++) {
    const h1 = RT[(base + j * 3) & 255], h2 = RT[(base + j * 3 + 1) & 255], h3 = RT[(base + j * 3 + 2) & 255];
    const ang = h1 * TAU + t * 0.3 * (j % 2 ? 1 : -1) * (0.5 + h3), d = R * 0.82 * Math.sqrt(h2) * grow;
    const age = (t * (10 / per) + h3) % 1, size = (60 + 60 * age) * rk * (0.85 + 0.3 * h1) * (0.55 + 0.45 * grow);
    let a = 0.5 * Math.min(1, age / 0.12) * (1 - Math.max(0, (age - 0.75) / 0.25)) * fade;
    const x = c.x + Math.cos(ang) * d, z = c.y + Math.sin(ang) * d, dx = px - x, dz = pz - z, rr = size * 0.5 + pr;
    if (dx * dx + dz * dz < rr * rr) a *= 0.25;   // the crew never loses their ship in their own smoke
    if (a < 0.01) continue;
    if (j % 5 === 0) _c.copy(SMOKE_T); else _c.copy(SMOKE_A).lerp(SMOKE_B, age);
    F[0] = 12; F[1] = x; F[2] = fx.fp ? (h1 + h3 - 1) * R * 0.55 : 12 + j * 0.3; F[3] = z; F[4] = size; F[5] = size; F[6] = ang + h2 * 6; fc(_c); F[10] = a; F[11] = GLYPH.puff; F[12] = 0; F[13] = 0; fqPut(QA);
  }
  for (let k = 0; k < 12; k++) {   // mirror glints flickering white and cyan
    const f = Math.sin(now * 9 + k * 2.3 + base);
    if (f < 0.55) continue;
    const g1 = RT[(base + 150 + k * 2) & 255], g2 = RT[(base + 151 + k * 2) & 255], a = g1 * TAU + t * 0.2, d = R * 0.7 * Math.sqrt(g2) * grow;
    F[0] = 12; F[1] = c.x + Math.cos(a) * d; F[2] = fx.fp ? (g1 - 0.5) * R * 0.8 : 30 + k; F[3] = c.y + Math.sin(a) * d; F[4] = 14; F[5] = 14; F[6] = now * 2 + k; fc(k % 2 ? CYAN : W); F[10] = ((f - 0.55) / 0.45) * fade; F[11] = GLYPH.shard; F[12] = 0; F[13] = 0; fqPut(QO);
  }
}
function drawClouds(fx, w, L) { const T = fx.ext.tech, n = L.length, per = n > 2 ? 32 : 48; for (let i = 0; i < n; i++) drawCloud(fx, L[i], i, per, fx.time); if (T) T.simClouds = n; }
const FN_SM = {
  can(fx, x, y) {   // a canister bursts
    fx.burst(CAN_SMOKE, 6, x, 10, y, 70, 0.2);
    fx.glow(x, 8, y, 50, W, 0.7, 0.1); fx.burst(BACKFIRE_P, 4, x, 6, y, 120, 0.3);
  },
};
function onSmoke(fx, ev) {
  if (!fx.near(ev.x, ev.y)) return;
  // the owner: the event's ship when it names one, the crew's ship, or whoever owns the newest cloud of that team near
  // this spot (the event carries no ship; the cloud has already drifted with its owner by the time main drains events)
  let s = ev.ship || (ev.player ? fx.player : null);
  const w = fx.w;
  if (!s && w && w.clouds) {
    for (let i = w.clouds.length - 1; i >= 0; i--) {
      const c = w.clouds[i];
      if ((c.t || 0) <= 0.25 && (ev.team == null || c.team === ev.team) && Math.abs(c.x - ev.x) < 40 && Math.abs(c.y - ev.y) < 40) { s = w.byId ? w.byId.get(c.owner) : null; break; }
    }
  }
  canisters(fx, ev.x, ev.y, s ? s.a || 0 : 0, ev.r || 260);
}
function canisters(fx, x, y, a, R) {
  for (let k = 0; k < 4; k++) {   // four canisters pop out sideways and burst
    const side = k < 2 ? 1 : -1, t = a + side * PI / 2 + (k % 2 ? 0.5 : -0.5), d = R * 0.42;
    const q = fx.qAlpha.add(6, x, 10, y, 9, 9, 9, 9, 0, 0.25, 0.25, 0.3, 1, 1, 0.26, 0.3, 0, 0, 0, 0, false);
    fx.qAlpha.setVel(q, (Math.cos(t) * d) / 0.26, 0, (Math.sin(t) * d) / 0.26, 0);
    fx.after(0.26, FN_SM.can, x + Math.cos(t) * d, y + Math.sin(t) * d);
  }
  fx.glow(x, 8, y, 80, W, 0.6, 0.12);
  fx.ring(x, y, 0, R * 0.6, 0.4, SMOKE_A, 0.6, 2, 0.1);
}

// ---------------------------------------------------------------- decoys and blueprints: meshes from the ship's geometry
const PAIRS = 6;
class Pairs {
  constructor(fx) {
    this.fx = fx; this.S = []; this.skipped = 0; this.seq = 0;
    this.stickGeo = bakeInked(new THREE.BoxGeometry(1.6, 1, 1.6), () => '#8a5a2b');
    this.stickMat = new ToonLit({ flat: true, inkMax: 0.5 });
    for (let i = 0; i < PAIRS; i++) {
      const g = new THREE.Group(); g.visible = false; g.name = 'shipProp'; g.rotation.order = 'YXZ';
      const card = new THREE.Group(); g.add(card);
      const stick = new THREE.Mesh(this.stickGeo, this.stickMat); stick.frustumCulled = false; stick.position.y = -9; stick.scale.set(1, 24, 1); g.add(stick);
      fx.root.add(g);
      this.S.push({ g, card, stick, body: null, mats: null, entry: null, cache: null, kind: 0, key: 0, ship: null, ok: false,
        x: 0, y: 0, a: 0, r: 26, k: 1, t: 0, life: 0, seen: 0, glow: 0 });
    }
  }
  live() { let n = 0; for (let i = 0; i < PAIRS; i++) if (this.S[i].kind) n++; return n; }
  find(kind, key) { for (let i = 0; i < PAIRS; i++) { const p = this.S[i]; if (p.kind === kind && p.key === key) return p; } return null; }
  // the owner's baked geometry: its view lends its cache entry; else FxLayer's cache bakes one; else null
  geom(s, P) {
    const fx = this.fx, v = s && s.id != null ? fx.view(s.id) : null;
    if (v && v.entry && v.entry.ready && v.cache) {
      const e = v.entry; v.cache.get(e.modelId, e.livery, e.tech, e.lod, e.flags); P.cache = v.cache; return e;
    }
    const C2 = fx.cache;
    if (C2 && s) {
      const id = modelIdFor(s);
      if (!ANCHORS[id]) return null;
      const e = C2.get(id, s.livery || s.faction || 'adv', s.tech || null, 'play', null);
      C2.bakeNow(e);
      if (!e.ready || !e.body) { C2.release(e); return null; }
      P.cache = C2; return e;
    }
    return null;
  }
  acquire(kind, key, s, x, y, a, life) {
    let P = null;
    for (let i = 0; i < PAIRS; i++) if (!this.S[i].kind) { P = this.S[i]; break; }
    if (!P) { this.skipped++; return null; }
    const r = (s && s.radius) || 26, e = this.geom(s, P);
    P.kind = kind; P.key = key; P.ship = s; P.x = x; P.y = y; P.a = a; P.r = r; P.t = 0; P.life = life; P.seen = this.fx.frame; P.glow = 0;
    P.ok = !!e; P.entry = e;
    if (e) {
      if (!P.mats) {
        P.mats = makeShipMaterials(r, 0);
        P.body = new THREE.Mesh(e.body, P.mats.body); P.body.frustumCulled = false; P.card.add(P.body);
      } else P.body.geometry = e.body;
      for (let i = 0; i < FX_MAX; i++) P.mats.fx[i] = 0;   // every glow channel at 0
      setTint(P.mats, kind === 1 ? '#c9a26b' : '#7fb8ff', 1);
      P.mats.body.uniforms.uInkMax.value = r * 0.07; P.mats.body.uniforms.uSwayAmp.value = 0;
      const A = ANCHORS[e.modelId];
      P.k = r / (A ? A.R0 : r);
    }
    P.stick.visible = kind === 1;
    P.g.visible = P.ok;
    return P;
  }
  free(P) {
    if (P.entry && P.cache) P.cache.release(P.entry);
    P.entry = P.cache = null; P.kind = 0; P.ship = null; P.g.visible = false;
  }
  // a decoy (sim or staged) this frame
  decoy(d, now) {
    const fx = this.fx;
    let P = this.find(1, d.id);
    if (!P) {
      const w = fx.w, o = d.ownerShip || (w && w.byId ? w.byId.get(d.owner) : null) || null;
      P = this.acquire(1, d.id, o, d.x, d.y, o ? o.a || 0 : Math.atan2(-(d.vy || 0), -(d.vx || 1)), 0);
    }
    const r = P ? P.r : 26, a = P ? P.a : 0, wob = 0.3 * Math.sin(now * TAU * 3 + (d.id | 0)), fade = Math.min(1, Math.max(0, d.life ?? 1) / 0.3);
    if (P) {
      P.seen = fx.frame; P.x = d.x; P.y = d.y;
      if (P.ok) {
        P.g.position.set(d.x, 6 + Math.sin(now * 5 + d.id) * 1.5, d.y);
        P.g.rotation.set(wob, -a, 0);
        const up = fx.fp && fx.player ? PI / 2 : 0;   // 3D mode: the cut-out stands on its stick and shows its face to the crew
        if (P.card.rotation.x !== up) P.card.rotation.x = up;
        if (up) P.g.rotation.set(0, Math.atan2(fx.player.x - d.x, fx.player.y - d.y), wob * 0.6);
        P.card.scale.set(P.k, P.k * 0.06 * fade + 0.0001, P.k);
      }
    }
    if (!P || !P.ok) {   // no geometry to borrow: a cardboard disc on a stick
      F[0] = 6; F[1] = d.x; F[2] = 6; F[3] = d.y; F[4] = 1.9 * r * fade; F[5] = 1.3 * r * fade; F[6] = a + wob * 0.3; fc(CARD); F[10] = 0.92; F[11] = 0.08; F[12] = 1; F[13] = 0; fqPut(fx.qAlpha);
      F[0] = 6; F[1] = d.x; F[2] = 6.5; F[3] = d.y; F[4] = 1.2 * r * fade; F[5] = 0.7 * r * fade; F[6] = a + wob * 0.3; fc(CARD_D); F[10] = 0.6; F[11] = 0.3; F[12] = 1; F[13] = 0; fqPut(fx.qAlpha);
    }
    for (let i = 0; i < 2; i++) {   // two star glints twinkle on it
      const tw = Math.sin(now * 7 + i * 2.2 + d.id);
      if (tw <= 0) continue;
      const o = (i ? -0.35 : 0.3) * r, ca = Math.cos(a), sa = Math.sin(a);
      F[0] = 11; F[1] = d.x + ca * o - sa * (i ? 0.2 : -0.15) * r; F[2] = 14; F[3] = d.y + sa * o + ca * (i ? 0.2 : -0.15) * r; if (fx.fp) F[2] = (i ? 0.45 : -0.1) * r; F[4] = 18; F[5] = 18; F[6] = 0; fc(W); F[10] = tw * fade; F[11] = 14; F[12] = 0; F[13] = 0; fqPut(fx.qOver);
    }
  }
  // a BLINK blueprint where the ship left
  blueprint(s, x, y, a) {
    const fx = this.fx;
    let twin = null;
    for (let i = 0; i < PAIRS; i++) { const p = this.S[i]; if (p.kind === 2 && p.ship === s && p.t < 1) twin = p; }
    // a Double Blink hull with a jump still in hand keeps the blueprint up to 1 s, so a quick second jump finds it
    const m = s.maneuver, d = drvOf(s), again = !!(d && d.id === 'blink' && mkOf(d) >= 3 && m && m.cooldown > 0 && m.charge >= m.cooldown);
    const P = this.acquire(2, ++this.seq, s, x, y, a, again ? 1 : 0.4);
    if (twin) { twin.life = Math.max(twin.life, twin.t + 0.6); twin.glow = 1; if (P) { P.life = 0.6; P.glow = 1; } }   // Double Blink: both stay glowing
    if (P && P.ok) { P.g.position.set(x, fx.fp ? s.z || 0 : 0, y); P.g.rotation.set(0, -a, 0); P.card.rotation.x = 0; P.card.scale.set(P.k, P.k, P.k); }
    return P;
  }
  tick(dt, now) {
    const fx = this.fx, f = fx.frame;
    for (let i = 0; i < PAIRS; i++) {
      const P = this.S[i];
      if (P.kind === 1) { if (P.seen < f - 1) this.free(P); continue; }
      if (P.kind !== 2) continue;
      P.t += dt;
      if (P.t >= P.life) {   // it breaks into blue-white pixels
        if (fx.near(P.x, P.y)) for (let k = 0, n = Math.round(10 * fx.quality); k < n; k++) {
          const a = fxRand() * TAU, d = P.r * Math.sqrt(fxRand()) * 0.9;
          fx.p(PIXELS, P.x + Math.cos(a) * d, fxRange(2, 12), P.y + Math.sin(a) * d, Math.cos(a) * 40, fxRange(10, 40), Math.sin(a) * 40, 1.2);
        }
        this.free(P);
        continue;
      }
      const flick = 0.85 + 0.15 * Math.sin(now * 40 + i);
      if (P.ok) { P.g.visible = flick > 0.75 || P.glow > 0; }
      else { F[0] = 1; F[1] = P.x; F[2] = 2; F[3] = P.y; F[4] = (2.4 * P.r) / 0.85; F[5] = (1.7 * P.r) / 0.85; F[6] = P.a; fc(BLUE); F[10] = 0.8 * flick; F[11] = 0.06; F[12] = 1; F[13] = 2; fqPut(fx.qOver); }
      if (P.glow > 0) { F[0] = 0; F[1] = P.x; F[2] = 1; F[3] = P.y; F[4] = 3.2 * P.r; F[5] = 3.2 * P.r; F[6] = 0; fc(BLUE); F[10] = 0.45; F[11] = 0; F[12] = 0; F[13] = 0; fqPut(fx.qOver); }
    }
  }
  clear() { for (let i = 0; i < PAIRS; i++) if (this.S[i].kind) this.free(this.S[i]); }
  dispose() {
    this.clear();
    for (let i = 0; i < PAIRS; i++) { const P = this.S[i]; if (P.mats) disposeShipMaterials(P.mats); if (P.g.parent) P.g.parent.remove(P.g); }
    this.stickGeo.dispose(); this.stickMat.dispose();
  }
}

// ---------------------------------------------------------------- BLINK, BOING
function blinkFx(fx, T, s, x0, y0, x1, y1, crew) {
  cutTrails(fx, s);
  const r = s.radius || 26, mk = mkOf(drvOf(s)), k = MKS[mk], a = s.a || 0;
  if (fx.near(x0, y0)) {   // the ship folds into a standing line of light, and leaves its blueprint behind
    fx.qOver.add(3, x0, 0.6 * r, y0, 3 * r, 0.8 * r, 3 * r, 0, PI / 2, 1, 1, 1, 1, 0.5, 0.12, 0.45, 0, 0, 0, 0, false);
    fx.glow(x0, 6, y0, 2 * r, BLUE_W, 0.8, 0.12, 0.4);
    T.pairs.blueprint(s, x0, y0, a);
  }
  const dx = x1 - x0, dy = y1 - y0, L = hyp(dx, dy), ang = Math.atan2(dy, dx), nd = Math.min(30, Math.max(3, Math.floor(L / 28)));
  for (let i = 0; i < nd; i++) {   // a dashed line joins start and end for 0.2 s
    const m = ((i + 0.5) * L) / nd, dl = (L / nd) * 0.55;
    fx.streak(x0 + Math.cos(ang) * m, 3, y0 + Math.sin(ang) * m, dl, 4, ang, BLUE, 0.9, 0.2, 0.3, dl, 4, 2);
  }
  if (fx.near(x1, y1)) {   // the line unfolds where it arrives, a star, a ring, and the model pops in
    fx.qOver.add(3, x1, 0.6 * r, y1, 3 * r, 0.05 * r, 3 * r, 0.8 * r, PI / 2, 1, 1, 1, 1, 0, 0.12, 0.45, 0, 0, 0, 0, false);
    fx.star(x1, 10, y1, 2.5 * r * k, W, 1, 0.1, 16, 0.3);
    fx.burst(BLINK_P, 12 * MKN[mk] * (hostOf(s) ? 0.7 : 1), x1, 6, y1, 200, 0.5);
    fx.ring(x1, y1, 0, 2 * r, 0.25, BLUE, 1, 4, 0.06);
    if (fx.views && fx.byId.has(s.id)) { const P = poseOf(fx, s); P.pop = P.popD = 0.15; P.popK = 0.15; }
  }
  if (!crew) return;
  const S = fx.screen;
  S.flash('#cfe8ff', 0.25); S.speedLines(0.15); S.rumble('helm', 0.5, 80); S.panelGlow('helm', '#7fb8ff');
  const w = fx.w, R = w && w.rockets;
  let fooled = 0;
  if (R) for (let i = 0; i < R.length; i++) if (R[i].target === s.id && R[i].blind > 0) fooled++;
  if (fooled) fx.callout('NOPE!', x1, y1, '#7fb8ff');
}
const FN_M = {
  jab(fx, x, y, dir) {   // a blocked BLINK: the jab comes back with a few sparks
    const q = fx.qOver.add(3, x + Math.cos(dir) * 60, 4, y + Math.sin(dir) * 60, 60, 9, 40, 5, dir, BLUE.r, BLUE.g, BLUE.b, 1, 0, 0.14, 0.4, 1, 2, 0, 0, false);
    fx.star(x + Math.cos(dir) * 95, 6, y + Math.sin(dir) * 95, 26, BLUE_W, 1, 0.1, 14, dir);
    fx.qOver.setVel(q, -Math.cos(dir) * 400, 0, -Math.sin(dir) * 400, 0);
    fx.burst(BLINK_P, 4, x + Math.cos(dir) * 90, 4, y + Math.sin(dir) * 90, 120, 0.3);
  },
  ring(fx, x, y, R, i) {   // one of BOING's fat rings with a scalloped, wobbling edge
    const c = BOING_C[i] || W, th = 7 / Math.max(60, R);
    fx.ring(x, y, 0, R, 0.3, c, 1, 4 + i, th, 2);
    const q = fx.pq(true, 4).add(8, x, 4.5 + i, y, 0, 0, (2 * R * 1.03) / 0.85, (2 * R * 1.03) / 0.85, i, c.r, c.g, c.b, 0.6, 0, 0.3, 40, 1, 2, 1, 0, false);
    fx.qOver.setSpin(q, i % 2 ? 3 : -3);
  },
  rumble2(fx) { fx.screen.rumble('helm', 0.4, 60); },
};
const BOING_C = [SPRING, YEL, W, MINT2];
function boingFx(fx, s, R, crew) {
  const mk = mkOf(drvOf(s)), n = mk >= 3 ? 4 : 3;
  if (fx.views && fx.byId.has(s.id)) poseOf(fx, s).boing = 0;
  if (crew) {
    const S = fx.screen;
    S.punch(-0.06, 0.1); S.shake(6); S.rumble('helm', 0.6, 60); fx.after(0.12, FN_M.rumble2); S.panelGlow('helm', '#ff7ac8');
  }
  if (!fx.near(s.x, s.y)) return;
  for (let i = 0; i < n; i++) fx.after(i * 0.04, FN_M.ring, s.x, s.y, R, i);
  fx.burst(SPRING_P, 16 * MKN[mk] * (hostOf(s) ? 0.7 : 1), s.x, 8, s.y, R * 0.9, 0.5);
  if (mk < 3) return;
  const w = fx.w, L = w && w.shots;   // Return to Sender: every flipped shot pops a spring
  if (!L) return;
  let k = 0;
  for (let i = 0; i < L.length && k < 16; i++) {
    const p = L[i];
    if (p.team !== s.team || hyp(p.x - s.x, p.y - s.y) > R) continue;
    k++;
    fx.p(SPRING_P, p.x, 6, p.y, 0, 30, 0, 0.8); fx.star(p.x, 6, p.y, 22, MINT2, 1, 0.1, 14, 0);
  }
}

// ---------------------------------------------------------------- events
function onGadget(fx, ev) {
  const s = ev.ship, T = fx.ext.tech;
  if (!s || !T) return;
  const mk = mkOf(defOf(s)), crew = crewOf(fx, s);
  if (ev.id === 'overcharge') startOver(fx, T, s, ev.dur || 5, mk, false);
  else if (ev.id === 'patchup') startPatch(fx, T, s, ev.dur || 6, mk, false);
  else if (ev.id === 'brace') startBrace(fx, T, s, ev.dur || 3, mk, false);
  if (!crew) return;
  if (ev.id === 'smokescreen') fx.screen.panelGlow('eng', '#c7a6ff');
  else fx.screen.rumble('eng', 0.3, 150);   // the held engineering glow while it runs is screenfx's (from the timers)
}
function onGadgetEnd(fx, ev) {
  const s = ev.ship, T = fx.ext.tech;
  if (!s || !T) return;
  const R = runFor(T, s, ev.id === 'overcharge' ? OVER_K : ev.id === 'patchup' ? PATCH_K : ev.id === 'brace' ? BRACE_K : 0);
  if (R && R.end < 0 && !R.staged) endRun(fx, R, s);
}
function onManeuver(fx, ev) {
  const s = ev.ship, T = fx.ext.tech;
  if (!s || !T) return;
  const crew = crewOf(fx, s), mk = mkOf(drvOf(s));
  if (ev.id === 'blink') blinkFx(fx, T, s, ev.fromX ?? s.x, ev.fromY ?? s.y, ev.toX ?? s.x, ev.toY ?? s.y, crew);
  else if (ev.id === 'boing') boingFx(fx, s, ev.r || 300, crew);
  else if (ev.id === 'ramspeed') startRam(fx, T, s, ev.dur || 1, mk, false);
  else if (ev.id === 'afterburn') startRun(fx, T, s, AFTER_K, ev.dur || 2.5, mk, false);
}
function onManeuverEnd(fx, ev) {
  const s = ev.ship, T = fx.ext.tech;
  if (!s || !T || ev.id !== 'ramspeed') return;
  const R = runFor(T, s, RAM_K);
  if (R && R.end < 0 && !R.staged) { if (ev.hit) R.hit = true; endRun(fx, R, s); }
}
function onRam(fx, ev) {
  const rm = ev.rammer, T = fx.ext.tech;
  if (!rm || !T) return;
  const R = runFor(T, rm, RAM_K);
  if (R) R.hit = true;
  const d = drvOf(rm), v = ev.victim;
  if (d && d.id === 'ram' && mkOf(d) >= 3 && v && v.alive === false && fx.near(rm.x, rm.y)) {   // Bull Rush: re-ignites in a gold flash
    const p = fx.anchor(rm, 'prow', 0, _a), r = rm.radius || 26;
    fx.glow(p.x, 6, p.z, 4 * r, GOLD, 1, 0.25, 1.2); fx.ring(p.x, p.z, 0, 2 * r, 0.25, GOLD, 1, 4, 0.06);
  }
}
function onTrailLit(fx, ev) {
  const s = ev.ship;
  if (!fx.near(ev.x, ev.y)) return;
  backfire(fx, s, ev.x, ev.y, mkOf(drvOf(s)), hostOf(s));
}
function onFling(fx, ev) {
  const s = ev.ship;
  if (!s || !fx.near(s.x, s.y)) return;
  fx.star(s.x, 10, s.y, 20 + (s.radius || 20) * 0.4, W, 1, 0.12, 14, fxRand());
  if (fx.views && fx.byId.has(s.id)) { const P = poseOf(fx, s); P.sq = P.sqD = 0.3; P.sqA = 0.22; }
}
function onDenied(fx, ev) {
  if (ev.what !== 'maneuver' || ev.reason !== 'blocked') return;
  const s = fx.player;
  if (!s || !fx.near(s.x, s.y)) return;
  const dir = s.ctl && s.ctl.heading != null ? s.ctl.heading : s.a || 0, p = fx.anchor(s, 'prow', 0, _a);
  const q = fx.qOver.add(3, p.x + Math.cos(dir) * 30, 4, p.z + Math.sin(dir) * 30, 30, 10, 60, 8, dir, BLUE.r, BLUE.g, BLUE.b, 1, 1, 0.12, 0.4, 1, 2, 0, 0, false);
  fx.qOver.setVel(q, Math.cos(dir) * 400, 0, Math.sin(dir) * 400, 0);
  fx.glow(p.x + Math.cos(dir) * 70, 5, p.z + Math.sin(dir) * 70, 30, BLUE_W, 0.8, 0.14, 1.3);
  fx.after(0.12, FN_M.jab, p.x, p.z, dir);
}
function onDecoyHit(fx, ev) {
  if (!fx.near(ev.x, ev.y)) return;
  fx.burst(CONF_CARD, 12, ev.x, 12, ev.y, 170, 0.6);
  fx.star(ev.x, 10, ev.y, 40, W, 1, 0.1, 14, 0.2);
  const w = fx.w, p = fx.player, L = w && w.decoys;   // the crew's decoy fooled a rocket
  let mine = false;
  if (L && p) for (let i = 0; i < L.length; i++) if (L[i].owner === p.id && hyp(L[i].x - ev.x, L[i].y - ev.y) < 140) { mine = true; break; }
  if (mine) fx.callout('OVER HERE!', ev.x, ev.y, '#e0b878');
}
function onHit(fx, ev) {
  const s = ev.ship, T = fx.ext.tech;
  if (!s || !T) return;
  if (ev.braced) { const R = runFor(T, s, BRACE_K); if (R) braceHit(fx, R, s, ev.x ?? s.x, ev.y ?? s.y, ev.dmg || 0); }
  const d = defOf(s);
  if (d && d.id === 'nanostitch' && ev.x != null) {   // remember the latest hits (ship-local) for PATCH-UP's patches
    const ts = tstOf(fx, s);
    if (!ts) return;
    const c = Math.cos(s.a || 0), sn = Math.sin(s.a || 0), dx = ev.x - s.x, dy = ev.y - s.y, r = (s.radius || 20) * 0.6;
    let lx = c * dx + sn * dy, lz = -sn * dx + c * dy;
    const l = hyp(lx, lz); if (l > r) { lx *= r / l; lz *= r / l; }
    ts.hx[1] = ts.hx[0]; ts.hz[1] = ts.hz[0]; ts.hx[0] = lx; ts.hz[0] = lz; ts.hitN = Math.min(2, ts.hitN + 1);
  }
}
function onShield(fx, ev) {
  const s = ev.ship, T = fx.ext.tech;
  if (!s || !T || !ev.braced || ev.barrier) return;
  const R = runFor(T, s, BRACE_K);
  if (R) braceHit(fx, R, s, ev.x ?? s.x, ev.y ?? s.y, ev.amount || 0);
}
function spiked(s) { const d = defOf(s); return !!(d && d.id === 'plate' && mkOf(d) >= 3 && s.braceT > 0); }
function onCollision(fx, ev) {   // Spiked: whoever bumps a braced Mk III plate ship gets a burst of sparks and recoils
  const a = ev.a, b = ev.b, sp = spiked(a) ? a : spiked(b) ? b : null;
  if (!sp || !fx.near(ev.x, ev.y)) return;
  const o = sp === a ? b : a, dir = o ? Math.atan2(o.y - ev.y, o.x - ev.x) : 0;
  fx.burst(SPIKE_SPARK, 20, ev.x, 6, ev.y, 260, 0.5, dir, 0.9);
  fx.star(ev.x, 8, ev.y, 34, W, 1, 0.1, 14, 0);
  const T = fx.ext.tech, R = T && runFor(T, sp, BRACE_K);
  if (R) braceHit(fx, R, sp, ev.x, ev.y, 0);
  if (o && fx.views && fx.byId.has(o.id)) { const P = poseOf(fx, o); P.sq = P.sqD = 0.25; P.sqA = 0.35; }
}
function onShot(fx, ev) {   // Sucker Punch: inside its own smoke the ship's muzzle flashes are gold and 30% bigger
  const s = ev.ship;
  if (!s || !(s.smokeFreshT > 0) || ev.on === false || !fx.near(ev.x, ev.y)) return;
  const h = fx.anchor(s, 'gun', ev.barrel | 0, _a).y + 6;   // above the barrel, so the hull never hides it
  fx.star(ev.x, h, ev.y, 26, GOLD, 1, 0.1, 14, ev.a || 0);
  fx.glow(ev.x, h - 0.5, ev.y, 34, GOLD, 0.9, 0.12);
}

// ---------------------------------------------------------------- the frame
function endRun(fx, R, s) {
  if (R.kind === OVER_K) endOver(fx, R, s);
  else if (R.kind === PATCH_K) endPatch(fx, R, s);
  else if (R.kind === BRACE_K) endBrace(fx, R, s);
  else if (R.kind === RAM_K) endRam(fx, R, s);
  else freeRun(fx, R);
}
function tickRuns(fx, T, dt) {
  const L = T.runs;
  for (let i = 0; i < L.length; i++) {
    const R = L[i], s = R.ship;
    if (!R.kind) continue;
    if (!s || s.alive === false || s.gone) { freeRun(fx, R); continue; }
    if (fx.fp) FPX[0] = s.z || 0;
    R.t += dt;
    if (R.end >= 0) {   // only a missed ram gutters on
      R.end += dt;
      if (R.end >= 0.2) { freeRun(fx, R); continue; }
      if (fx.near(s.x, s.y)) { NUM[0] = 1 - R.end / 0.2; NUM[1] = dt; drawRam(fx, R, s, false); }
      continue;
    }
    if (s.standIn && (R.kind === RAM_K || R.kind === AFTER_K)) { const sp = 380; s.vx = Math.cos(s.a) * sp; s.vy = Math.sin(s.a) * sp; s.x += s.vx * dt; s.y += s.vy * dt; }
    let left;
    if (R.staged) { left = R.dur - R.t; setTimer(s, R.kind, left > 0 ? left : 0); }
    else left = timerOf(s, R.kind);
    if (left <= 0) { endRun(fx, R, s); continue; }
    if (!fx.near(s.x, s.y)) continue;
    NUM[0] = left; NUM[1] = dt;
    if (R.kind === OVER_K) drawOver(fx, R, s);
    else if (R.kind === PATCH_K) drawPatch(fx, R, s);
    else if (R.kind === BRACE_K) drawBrace(fx, R, s);
    else if (R.kind === RAM_K) { NUM[0] = Math.min(1, R.t / 0.15) * (1 + 0.1 * Math.sin(R.t * 125.7)); drawRam(fx, R, s, true); }
  }
  FPX[0] = 0;
}
// Passive looks and bookkeeping for every ship near the camera, and runs picked up from the timers when an event was
// missed (a layer built mid-effect).
function tickShips(fx, T, w, dt) {
  const L = w.ships, now = fx.time, QO = fx.qOver;
  for (let i = 0; i < L.length; i++) {
    const s = L[i];
    if (s.alive === false) continue;
    const ts = tstOf(fx, s);
    if (!ts) continue;
    if (fx.fp) FPX[0] = s.z || 0;
    const d = defOf(s), v = drvOf(s), r = s.radius || 26, near = fx.near(s.x, s.y);
    if (s.overT > 0 && !runFor(T, s, OVER_K)) startRun(fx, T, s, OVER_K, s.overT, mkOf(d), false);
    if (s.patchT > 0 && !runFor(T, s, PATCH_K)) { const R = startRun(fx, T, s, PATCH_K, s.patchT, mkOf(d), false); if (R) for (let j = 0; j < 3; j++) R.rib[j] = fx.ribbons.alloc(5, MINT, PINK, 1, 0.3); }
    if (s.braceT > 0 && !runFor(T, s, BRACE_K)) startRun(fx, T, s, BRACE_K, s.braceT, mkOf(d), false);
    if (s.ramT > 0 && !runFor(T, s, RAM_K)) startRam(fx, T, s, s.ramT, mkOf(v), false);
    if (near && d) {
      if (d.id === 'smoke') for (let k = 0; k < 3; k++) {   // three mirror glints orbit slowly
        const a = ts.glint + now * 0.5 + (k * TAU) / 3, f = Math.max(0, Math.sin(now * 2.3 + k * 2.1));
        F[0] = 12; F[1] = s.x + Math.cos(a) * 1.15 * r; F[2] = 0.4 * r; F[3] = s.y + Math.sin(a) * 1.15 * r; F[4] = 12; F[5] = 12; F[6] = now + k; fc(W); F[10] = 0.1 + 0.5 * f * f * f * f; F[11] = GLYPH.shard; F[12] = 0; F[13] = 0; fqPut(QO);
      } else if (d.id === 'nanostitch' && ts.hp >= 0 && s.hp > ts.hp + 1e-6 && s.hp < s.maxHp && !(s.patchT > 0)) {   // mending by itself
        if ((ts.plusT -= dt) <= 0) { ts.plusT = 1.2; const p = fx.anchor(s, 'smoke', (fxRand() * 3) | 0, _a); fx.p(PLUS, p.x, p.y + 6, p.z, 0, 20, 0, 1.1); }
      }
    }
    if (near && v) {
      if (v.id === 'blink' && s.maneuver && s.maneuver.cooldown > 0) {   // one mote per ready charge orbits the drive
        const n = Math.min(2, Math.floor(s.maneuver.charge / s.maneuver.cooldown + 1e-6));
        fx.anchorF(s, 'drive', 2);
        for (let k = 0; k < n; k++) {
          const a = now * 3 + k * PI, x = AP[0] + Math.cos(a) * 0.32 * r, z = AP[2] + Math.sin(a) * 0.32 * r;
          F[0] = 0; F[1] = x; F[2] = AP[1] + 5; F[3] = z; F[4] = 12; F[5] = 12; F[6] = 0; fc(BLUE); F[10] = 0.95; F[11] = 0; F[12] = 0; F[13] = 0; fqPut(QO);
          F[0] = 0; F[1] = x; F[2] = AP[1] + 5.5; F[3] = z; F[4] = 5; F[5] = 5; F[6] = 0; fc(W); F[10] = 1; F[11] = 0; F[12] = 0; F[13] = 0; fqPut(QO);
        }
      } else if (v.id === 'springy' && ts.aOk) {   // hard turns puff springs from the side thrusters
        let da = (s.a || 0) - ts.a; da -= Math.round(da / TAU) * TAU;
        if (Math.abs(da) > 1.8 * dt && (ts.springT -= dt) <= 0) {
          ts.springT = 0.14;
          const p = fx.anchor(s, 'drive', da > 0 ? 1 : 0, _a);
          fx.p(SPRING_P, p.x, p.y + 3, p.z, fxSign() * 30, 20, fxSign() * 30, 0.7); fx.p(SPRING_P, p.x, p.y + 3, p.z, fxSign() * 30, 20, fxSign() * 30, 0.6);
        }
      }
    }
    // the ram telegraph's wedge (5.13): it fades in to 0.6 with a red rim (world.js keeps the telegraph clock)
    const rc = fx.byId.get(s.id), te = rc && rc.tele;
    if (near && te && te.kind === 'ram' && te.t < te.dur) { NUM[0] = 0.6 * Math.min(1, te.t / te.dur); wedgeN(fx, s, hostOf(s), mkOf(v)); }
    // remember this frame for the next event
    let off = 0;
    const st = s.stations;
    if (st) for (let j = 0; j < st.length; j++) if (st[j].offline) off |= 1 << (STI[st[j].id] ?? 7);
    ts.off = off; ts.burn = s.burnT > 0 ? 1 : 0; ts.bub = (s.bubStage | 0) > 0 || s.bubN >= 1 ? 1 : 0; ts.hp = s.hp; ts.a = s.a || 0; ts.aOk = 1;
  }
  FPX[0] = 0;
}
function tick(fx, w, simDt, dt) {
  const T = fx.ext.tech;
  if (!T) return;
  T.dt = dt;
  for (let i = 0; i < STANDS; i++) if (T.stand[i].busyT > 0) T.stand[i].busyT -= dt;
  tickRuns(fx, T, dt);
  if (w && w.ships) tickShips(fx, T, w, dt);
  T.pairs.tick(dt, fx.time);
  tickStaged(fx, T, w, dt);
  if (w && w.puffs && w.puffs.length) trailTouch(fx, T, w, w.puffs);
}

// ---------------------------------------------------------------- staging for play() (gallery, dev pages)
const STANDS = 8, SCLOUDS = 3, SDECOYS = 3, SPUFFS = 32;
function newStand(i) {
  return { id: -1000 - i, type: 'standin', standIn: true, model: 'tricannon', x: 0, y: 0, a: 0, vx: 0, vy: 0, radius: 26, alive: true, isPlayer: false,
    team: 'P', tech: { gun: null, heavy: null, defense: null, drive: null }, stations: null, overT: 0, patchT: 0, braceT: 0, ramT: 0, afterT: 0, busyT: 0 };
}
function shipFor(fx, o, secs) {
  if (o.ship) return o.ship;
  const T = fx.ext.tech;
  let s = T.stand[0];
  for (let i = 0; i < STANDS; i++) if (T.stand[i].busyT <= 0) { s = T.stand[i]; break; }
  s.x = o.x || 0; s.y = o.y || 0; s.a = o.a || 0; s.vx = s.vy = 0; s.radius = o.r || 26; s.model = o.model || 'tricannon';
  s.team = o.team || 'P'; s.isPlayer = !!o.player; s.busyT = secs + 1;
  return s;
}
// Staged fits for the passive beats (aegis.passive, smoke.passive, boosters.passive / during): the ship handed to play()
// wears the item (and thrusts) for a few seconds, so the per-frame looks above, shields.js and world.js's exhaust draw
// it; then it gets its own line back. FIT items are shared and read-only.
const SFITS = 4, FIT = Object.freeze({ aegis: Object.freeze({ id: 'aegis', mk: 1 }), smoke: Object.freeze({ id: 'smoke', mk: 1 }), boosters: Object.freeze({ id: 'boosters', mk: 1 }) });
function stageFit(fx, s, line, id, secs, thrust) {
  const L = fx.ext.tech.sfits;
  let e = null;
  for (let i = 0; i < SFITS; i++) if (L[i].s === s && L[i].line === line) { e = L[i]; break; }
  if (!e) for (let i = 0; i < SFITS; i++) if (!L[i].s) { e = L[i]; break; }
  if (!e || !s.tech) return;
  if (e.s !== s) { e.prev = s.tech[line] || null; e.thr = s.thrusting || 0; }
  e.s = s; e.line = line; e.t = secs; e.thrust = !!thrust;
  s.tech[line] = FIT[id];
  if (thrust) s.thrusting = Math.max(e.thr, 1);
}
function tickFits(T, dt) {
  const L = T.sfits;
  for (let i = 0; i < SFITS; i++) {
    const e = L[i];
    if (!e.s || (e.t -= dt) > 0) continue;
    if (e.s.tech) e.s.tech[e.line] = e.prev;
    if (e.thrust) e.s.thrusting = e.thr;
    e.s = null; e.prev = null;
  }
}
function tickStaged(fx, T, w, dt) {
  const now = fx.time;
  let nc = 0;
  tickFits(T, dt);
  for (let i = 0; i < SCLOUDS; i++) { const c = T.sclouds[i]; if (c.on) { c.t += dt; c.x += c.vx * dt; c.y += c.vy * dt; if (c.t >= c.dur) c.on = false; else nc++; } }
  if (nc) { const per = nc + (T.simClouds || 0) > 2 ? 32 : 48; let k = 0; for (let i = 0; i < SCLOUDS; i++) if (T.sclouds[i].on) drawCloud(fx, T.sclouds[i], 10 + k++, per, now); }
  for (let i = 0; i < SDECOYS; i++) { const d = T.sdecoys[i]; if (d.on) { d.life -= dt; d.x += d.vx * dt; d.y += d.vy * dt; if (d.life <= 0) d.on = false; else T.pairs.decoy(d, now); } }
  let np = 0;
  for (let i = 0; i < SPUFFS; i++) { const p = T.spuffs[i]; if (p.on) { p.t += dt; if (p.t >= p.dur) p.on = false; else T.plist[np++] = p; } }
  T.plist.length = np;
  if (np) { T.now = now; drawPuffList(fx, T, T.plist); }
  T.simClouds = 0;
}
function stageCloud(fx, x, y, r, dur, owner) {
  const T = fx.ext.tech;
  for (let i = 0; i < SCLOUDS; i++) { const c = T.sclouds[i]; if (!c.on) { c.on = true; c.x = x; c.y = y; c.vx = 0; c.vy = 0; c.r = r; c.t = 0; c.dur = dur; c.owner = owner; return c; } }
  return null;
}
function stageDecoy(fx, s, life) {
  const T = fx.ext.tech, a = s.a || 0;
  for (let i = 0; i < SDECOYS; i++) {
    const d = T.sdecoys[i];
    if (d.on) continue;
    d.on = true; d.id = -2000 - (T.dseq++ % 1000); d.x = s.x - Math.cos(a) * (s.radius || 26); d.y = s.y - Math.sin(a) * (s.radius || 26);
    d.vx = -Math.cos(a) * 140; d.vy = -Math.sin(a) * 140; d.life = life; d.ownerShip = s;
    return d;
  }
  return null;
}
// a finished afterburn trail laid out behind (x, y), with its puffs' ages spread along it
function stageTrail(fx, x, y, a, host, blue) {
  const T = fx.ext.tech, id = -3000 - (T.dseq++ % 1000);
  for (let k = 0, i = 0; i < SPUFFS && k < 22; i++) {
    const p = T.spuffs[i];
    if (p.on) continue;
    const d = 30 + k * 34;
    p.on = true; p.x = x - Math.cos(a) * d + Math.sin(k * 0.7) * 6; p.y = y - Math.sin(a) * d + Math.cos(k * 0.9) * 6; p.r = 40; p.dur = 4; p.t = 0.4 + k * 0.12;
    p.burnId = id; p.team = host ? 'E' : 'P'; p.player = !host; p.owner = -1; p.blue = blue && k < 7;
    k++;
  }
}

// ---------------------------------------------------------------- install
export const TECH_FX_IDS = [];
export function install(reg) {
  const recipe = (id, fn) => { if (!TECH_FX_IDS.includes(id)) TECH_FX_IDS.push(id); reg.recipe(id, fn); };
  reg.init((fx) => {
    const stand = []; for (let i = 0; i < STANDS; i++) stand.push(newStand(i));
    const runs = []; for (let i = 0; i < 24; i++) runs.push(newRun());
    const sclouds = []; for (let i = 0; i < SCLOUDS; i++) sclouds.push({ on: false, x: 0, y: 0, vx: 0, vy: 0, r: 260, t: 0, dur: 6, owner: 0 });
    const sdecoys = []; for (let i = 0; i < SDECOYS; i++) sdecoys.push({ on: false, id: 0, x: 0, y: 0, vx: 0, vy: 0, life: 0, owner: -1, ownerShip: null });
    const spuffs = []; for (let i = 0; i < SPUFFS; i++) spuffs.push({ on: false, x: 0, y: 0, r: 40, t: 0, dur: 4, burnId: 0, team: 'P', player: true, owner: -1, blue: false });
    const T = {
      runs, stand, sclouds, sdecoys, spuffs, sfits: Array.from({ length: SFITS }, () => ({ s: null, line: '', prev: null, t: 0, thr: 0, thrust: false })), plist: [], pairs: new Pairs(fx), dt: 0, now: 0, dseq: 0, simClouds: 0, lickAcc: 0, smokeAcc: 0, lastBrace: null, lastBlink: null,
      burnId: new Float64Array(16).fill(-1e9), burnT0: new Float64Array(16), burnDur: new Float32Array(16), burnMk3: new Uint8Array(16), burnN: 0,
      pairStats() { return [this.pairs.live(), PAIRS, this.pairs.skipped]; },
      clear() {
        for (let i = 0; i < runs.length; i++) if (runs[i].kind) freeRun(fx, runs[i]);
        this.pairs.clear();
        for (const c of sclouds) c.on = false; for (const d of sdecoys) d.on = false; for (const p of spuffs) p.on = false;
        for (const s of stand) s.busyT = 0;
        tickFits(this, 1e9);
        this.burnId.fill(-1e9); this.lastBrace = this.lastBlink = null;
      },
      dispose() { this.pairs.dispose(); },
    };
    fx.ext.tech = T;
  });
  reg.on('gadget', onGadget);
  reg.on('gadgetEnd', onGadgetEnd);
  reg.on('maneuver', onManeuver);
  reg.on('maneuverEnd', onManeuverEnd);
  reg.on('ram', onRam);
  reg.on('smoke', onSmoke);
  reg.on('decoyHit', onDecoyHit);
  reg.on('trailLit', onTrailLit);
  reg.on('fling', onFling);
  reg.on('denied', onDenied);
  reg.on('hit', onHit);
  reg.on('shield', onShield);
  reg.on('collision', onCollision);
  reg.on('shot', onShot);
  reg.tick(tick);
  reg.draw('clouds', drawClouds);
  reg.draw('decoys', (fx, w, L) => { const T = fx.ext.tech; if (T) for (let i = 0; i < L.length; i++) T.pairs.decoy(L[i], fx.time); });
  reg.draw('puffs', (fx, w, L) => { const T = fx.ext.tech; if (T && L.length) { T.now = w.t || 0; drawPuffList(fx, T, L); } });

  // play(): o = { x, y, a, r, ship, player, mk, team, model }. Each stages one beat (60 6.11's `fx` mode).
  const X = (o) => (o.ship ? o.ship.x : o.x || 0), Y = (o) => (o.ship ? o.ship.y : o.y || 0), A = (o) => (o.ship ? o.ship.a || 0 : o.a || 0);
  const Rr = (o) => (o.ship && o.ship.radius) || o.r || 26, MK = (o, d = 1) => (o.mk >= 1 && o.mk <= 3 ? o.mk | 0 : d);
  const T_ = (fx) => fx.ext.tech;
  const crewS = (fx, o, s) => { if (o.player) fx.screen.rumble('eng', 0.3, 150); return s; };
  // OVERCHARGE
  recipe('aegis.start', (fx, o) => { const s = crewS(fx, o, shipFor(fx, o, 5)); startOver(fx, T_(fx), s, o.dur || 5, MK(o), true); });
  recipe('aegis.during', (fx, o) => { const s = shipFor(fx, o, 5); const R = startOver(fx, T_(fx), s, o.dur || 5, MK(o), true); if (R) R.t = 0.6; });
  recipe('aegis.surge', (fx, o) => { const s = shipFor(fx, o, 6); startOver(fx, T_(fx), s, o.dur || 6, 3, true); });
  recipe('aegis.end', (fx, o) => { const s = shipFor(fx, o, 1.2); startOver(fx, T_(fx), s, 1.1, MK(o), true); });
  // PATCH-UP
  const patch = (fx, o, mk, secs) => {
    const s = shipFor(fx, o, secs), ts = tstOf(fx, s);
    if (ts && s.stations && s.stations.length > 1) ts.off |= (1 << (STI[s.stations[0].id] ?? 7)) | (1 << (STI[s.stations[1].id] ?? 7));   // pretend two were down
    if (ts) ts.burn = 1;
    startPatch(fx, T_(fx), s, secs, mk, true);
    if (o.player) fx.screen.rumble('eng', 0.3, 150);
  };
  recipe('nanostitch.start', (fx, o) => patch(fx, o, MK(o), o.dur || 6));
  recipe('nanostitch.hull', (fx, o) => patch(fx, o, MK(o), o.dur || 6));
  recipe('nanostitch.stations', (fx, o) => patch(fx, o, MK(o), 2));
  recipe('nanostitch.double', (fx, o) => patch(fx, o, 3, o.dur || 6));
  recipe('nanostitch.end', (fx, o) => patch(fx, o, MK(o), 0.8));
  recipe('nanostitch.passive', (fx, o) => { for (let i = 0; i < 3; i++) fx.p(PLUS, X(o) + fxSign() * 14, 12, Y(o) + fxSign() * 14, 0, 20, 0, 0.8); });
  // BRACE
  recipe('plate.start', (fx, o) => { const s = crewS(fx, o, shipFor(fx, o, 3)); const R = startBrace(fx, T_(fx), s, o.dur || 3, MK(o), true); if (R) R.crew = !!o.player; });
  recipe('plate.during', (fx, o) => { const s = shipFor(fx, o, 3); const R = startBrace(fx, T_(fx), s, o.dur || 3, MK(o), true); if (R) R.t = 0.3; });
  recipe('plate.hit', (fx, o) => {
    const s = shipFor(fx, o, 3), T = T_(fx);
    let R = runFor(T, s, BRACE_K);
    if (!R) { R = startBrace(fx, T, s, 3, MK(o), true); if (R) R.t = 0.3; }
    if (!R) return;
    R.crew = !!o.player;
    for (let k = 0; k < 3; k++) fx.after(0.25 + k * 0.35, FN_P.hit, k);
    T.lastBrace = R;
  });
  recipe('plate.end', (fx, o) => { const s = shipFor(fx, o, 1); const R = startBrace(fx, T_(fx), s, 0.8, MK(o), true); if (R) R.t = 0.3; });
  recipe('plate.spiked', (fx, o) => {
    const s = shipFor(fx, o, 3), R = startBrace(fx, T_(fx), s, o.dur || 3, 3, true), r = Rr(o);
    if (R) R.t = 0.3;
    fx.after(0.5, FN_P.spike, X(o) + Math.cos(A(o)) * r * 1.3, Y(o) + Math.sin(A(o)) * r * 1.3, A(o));
  });
  recipe('plate.passive', (fx, o) => fx.play('hit.plate', o));
  // SMOKESCREEN
  recipe('smoke.start', (fx, o) => {
    const s = shipFor(fx, o, 6), r = o.cloudR || 260;
    canisters(fx, X(o), Y(o), A(o), r);
    stageCloud(fx, X(o), Y(o), r, o.dur || 6, s.id | 0);
    stageDecoy(fx, s, o.dur || 6);
    if (o.player) fx.screen.panelGlow('eng', '#c7a6ff');
  });
  recipe('smoke.cloud', (fx, o) => { const c = stageCloud(fx, X(o), Y(o), o.cloudR || 260, o.dur || 6, 7); if (c) c.t = 0.6; });
  recipe('smoke.decoy', (fx, o) => { const s = shipFor(fx, o, 6); stageDecoy(fx, s, o.dur || 4); });
  recipe('smoke.decoyHit', (fx, o) => { onDecoyHit(fx, { x: X(o), y: Y(o) }); if (o.player) fx.callout('OVER HERE!', X(o), Y(o), '#e0b878'); });
  recipe('smoke.end', (fx, o) => { const c = stageCloud(fx, X(o), Y(o), o.cloudR || 260, 6, 9); if (c) c.t = 4.6; });
  recipe('smoke.sucker', (fx, o) => { for (let k = 0; k < 4; k++) fx.after(k * 0.25, FN_P.sucker, X(o) + Math.cos(A(o)) * Rr(o), Y(o) + Math.sin(A(o)) * Rr(o), A(o)); });
  // BLINK
  const blink = (fx, o, from, to) => {
    const s = shipFor(fx, o, 1.5), a = A(o), L = o.dist || 360;
    const x1 = to ? X(o) : X(o) + Math.cos(a) * L, y1 = to ? Y(o) : Y(o) + Math.sin(a) * L;
    blinkFx(fx, T_(fx), s, from ? X(o) - Math.cos(a) * L : X(o), from ? Y(o) - Math.sin(a) * L : Y(o), x1, y1, !!o.player);
    if (s.standIn) { s.x = x1; s.y = y1; }
    T_(fx).lastBlink = s;
  };
  recipe('blink', (fx, o) => blink(fx, o, true, true));
  recipe('blink.depart', (fx, o) => blink(fx, o, false, false));
  recipe('blink.arrive', (fx, o) => blink(fx, o, true, true));
  recipe('blink.double', (fx, o) => { blink(fx, o, true, true); fx.after(0.35, FN_P.blink2, X(o), Y(o), A(o)); });
  recipe('blink.fooled', (fx, o) => { for (let k = 0; k < 3; k++) FN_P.qmark(fx, X(o) + (k - 1) * 50, Y(o) + (k % 2) * 30); if (o.player) fx.callout('NOPE!', X(o), Y(o), '#7fb8ff'); });
  recipe('blink.blocked', (fx, o) => {
    const p = fx.player;
    if (p) { onDenied(fx, { what: 'maneuver', reason: 'blocked', player: true }); return; }
    const a = A(o), x = X(o) + Math.cos(a) * Rr(o), y = Y(o) + Math.sin(a) * Rr(o);
    const q = fx.qOver.add(3, x + Math.cos(a) * 30, 4, y + Math.sin(a) * 30, 30, 6, 60, 5, a, BLUE.r, BLUE.g, BLUE.b, 1, 1, 0.12, 0.4, 1, 2, 0, 0, false);
    fx.qOver.setVel(q, Math.cos(a) * 400, 0, Math.sin(a) * 400, 0);
    fx.after(0.12, FN_M.jab, x, y, a);
  });
  recipe('blink.passive', (fx, o) => { for (let k = 0; k < 2; k++) fx.glow(X(o) + (k ? 10 : -10), 8, Y(o), 12, BLUE, 1, 0.6); });
  // BOING
  recipe('springy.start', (fx, o) => { const s = shipFor(fx, o, 1); boingFx(fx, s, o.radiusB || 300, !!o.player); });
  recipe('springy.wave', (fx, o) => { for (let i = 0; i < 3; i++) fx.after(i * 0.04, FN_M.ring, X(o), Y(o), o.radiusB || 300, i); });
  recipe('springy.fling', (fx, o) => { const s = shipFor(fx, o, 1), a = A(o); onFling(fx, { ship: s }); for (let k = -1; k <= 1; k++) fx.q(WHOOSH, X(o) - Math.cos(a) * 44 - Math.sin(a) * k * 12, 4, Y(o) - Math.sin(a) * 44 + Math.cos(a) * k * 12, 1, a, Math.cos(a) * 60, 0, Math.sin(a) * 60); });
  recipe('springy.return', (fx, o) => { for (let k = 0; k < 6; k++) { const a = (k * TAU) / 6; fx.p(SPRING_P, X(o) + Math.cos(a) * 120, 6, Y(o) + Math.sin(a) * 120, Math.cos(a) * 60, 30, Math.sin(a) * 60, 0.8); fx.star(X(o) + Math.cos(a) * 120, 6, Y(o) + Math.sin(a) * 120, 22, MINT2, 1, 0.1, 14, 0); } fx.after(0, FN_M.ring, X(o), Y(o), 340, 3); });
  recipe('springy.passive', (fx, o) => { for (let k = 0; k < 2; k++) fx.p(SPRING_P, X(o), 6, Y(o), fxSign() * 40, 20, fxSign() * 40, 0.7); });
  // RAMMING SPEED
  recipe('ram.ignite', (fx, o) => { const s = shipFor(fx, o, 1.2); startRam(fx, T_(fx), s, o.dur || 1, MK(o), true); });
  recipe('ram.wedge', (fx, o) => { const s = shipFor(fx, o, 1.2); const R = startRam(fx, T_(fx), s, o.dur || 1, MK(o), true); if (R) R.t = 0.15; });
  recipe('ram.miss', (fx, o) => { const s = shipFor(fx, o, 1); startRam(fx, T_(fx), s, 0.5, MK(o), true); });
  recipe('ram.sideswipe', (fx, o) => fx.play('collision.sideswipe', o));
  recipe('ram.bullrush', (fx, o) => {
    const s = shipFor(fx, o, 1.2), R = startRam(fx, T_(fx), s, o.dur || 1, 3, true), r = Rr(o);
    if (R) R.t = 0.15;
    const p = fx.anchor(s, 'prow', 0, _a); fx.glow(p.x, 6, p.z, 4 * r, GOLD, 1, 0.25, 1.2); fx.ring(p.x, p.z, 0, 2 * r, 0.25, GOLD, 1, 4, 0.06);
  });
  recipe('ram.enemy', (fx, o) => { const s = shipFor(fx, o, 1.2); if (s.standIn) s.team = 'E'; const R = startRam(fx, T_(fx), s, o.dur || 1, MK(o), true); if (R) R.host = true; });
  // AFTERBURN
  recipe('boosters.start', (fx, o) => { const s = shipFor(fx, o, 0.5), a = A(o), r = Rr(o); backfire(fx, s, X(o) - Math.cos(a) * r, Y(o) - Math.sin(a) * r, MK(o), false); });
  recipe('boosters.kick', (fx, o) => { const s = shipFor(fx, o, 0.5), a = A(o), r = Rr(o); backfire(fx, s, X(o) - Math.cos(a) * r, Y(o) - Math.sin(a) * r, 3, false); });
  recipe('boosters.trail', (fx, o) => stageTrail(fx, X(o), Y(o), A(o), o.team === 'E', MK(o) >= 3));
  recipe('boosters.enemy', (fx, o) => stageTrail(fx, X(o), Y(o), A(o), true, false));
  recipe('boosters.touch', (fx, o) => { fx.glow(X(o), 4, Y(o), 60, FIRE, 0.9, 0.2, 1.3); fx.burst(LICK, 12, X(o), 3, Y(o), 140, 0.6); });
  // the passives the per-frame code draws (60 5.4, 5.5): on a handed ship it wears the item for a few seconds; without
  // one, a short hint at (x, y)
  recipe('aegis.passive', (fx, o) => {
    if (o.ship) stageFit(fx, o.ship, 'defense', 'aegis', 4, false);
    else fx.hex(X(o), 8, Y(o), 2.6 * Rr(o), OVER, 0.5, 0.8);
  });
  recipe('smoke.passive', (fx, o) => {
    if (o.ship) { stageFit(fx, o.ship, 'defense', 'smoke', 4, false); return; }
    for (let k = 0; k < 3; k++) { const a = A(o) + (k * TAU) / 3; fx.glyphQ(GLYPH.shard, X(o) + Math.cos(a) * 1.15 * Rr(o), 0.4 * Rr(o), Y(o) + Math.sin(a) * 1.15 * Rr(o), 12, W, 0.6, 1.2, true, 0, 0, 12, 1); }
  });
  recipe('boosters.passive', (fx, o) => {
    if (o.ship) { stageFit(fx, o.ship, 'drive', 'boosters', 4, true); return; }
    const a = A(o), r = Rr(o);
    fx.burst(BACKFIRE_P, 6, X(o) - Math.cos(a) * r, 4, Y(o) - Math.sin(a) * r, 120, 0.4, a + PI, 0.25);
  });
  recipe('boosters.during', (fx, o) => {   // engine ribbons three times as long, blue-white turning orange (afterT > 0)
    const s = shipFor(fx, o, 3);
    if (o.ship) stageFit(fx, s, 'drive', 'boosters', 3, true);
    startRun(fx, T_(fx), s, AFTER_K, o.dur || 2.5, MK(o), true);
  });
}
const FN_P = {
  hit(fx, k) {   // three blocked hits on the staged wall, CLANG! on the third
    const T = fx.ext.tech, R = T && T.lastBrace;
    if (!R || R.kind !== BRACE_K || !R.ship) return;
    const s = R.ship, a = (s.a || 0) + (k - 1) * 0.9, r = s.radius || 26;
    braceHit(fx, R, s, s.x + Math.cos(a) * r * 2, s.y + Math.sin(a) * r * 2, 14);
    fx.burst(GOLD_SPARK, 6, s.x + Math.cos(a) * r * 1.6, 0.3 * r, s.y + Math.sin(a) * r * 1.6, 120, 0.5);
  },
  spike(fx, x, y, a) { fx.burst(SPIKE_SPARK, 20, x, 6, y, 260, 0.5, a, 0.9); fx.star(x, 8, y, 34, W, 1, 0.1, 14, 0); },
  sucker(fx, x, y, a) { fx.star(x, 4.5, y, 24, GOLD, 1, 0.08, 14, a); fx.glow(x, 4, y, 30, GOLD, 0.8, 0.08); },
  blink2(fx, x, y, a) {   // Double Blink: a second jump inside 1 s leaves both blueprints glowing
    const T = fx.ext.tech, s = T.lastBlink, L = 260;
    if (!s) return;
    const x0 = s.x, y0 = s.y, x1 = x0 + Math.cos(a + 0.6) * L, y1 = y0 + Math.sin(a + 0.6) * L;
    blinkFx(fx, T, s, x0, y0, x1, y1, false);
    if (s.standIn) { s.x = x1; s.y = y1; }
  },
  qmark(fx, x, y) { fx.glyphQ(GLYPH['?'], x, 22, y, 16, BLUE_W, 1, 1.2, true, 0, 0, 18, 1); },
};
