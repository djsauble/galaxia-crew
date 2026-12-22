// World effects (60 5.6 to 5.13 and 4.4, with their 5.14 screen rows): explosions by tier with shockwave rings, debris,
// sparks, smoke, embers and faction garnish, the staged M and L death scenes and the crew's escape pods; hull hits;
// shield ripples, arc collapse and boot, focus sweeps; station knock-outs and their offline emitters; damage smoke and
// fire by hull fraction; collisions (plain, BOUNCE, the ram's side-swipe), crashes, rams and bonks; warp departure and
// arrival (and ships that leave without blowing up), incoming reinforcements; last stand; bounty coins; status effects
// off the model (burn, bubbled, stun, jammed) and the special states of 5.8; engine exhaust (5.12); AI telegraphs and the
// turret aim line (5.13); the 5.11 moments: pickups collected and spotted, runaway pickups bolting, scanning, gates,
// boarding, the stealth alarm on sentry ships, hailing, mission mines blowing; DISABLED / yielded flags; confetti.
//
// Exports
//   install(reg)           registers the event handlers, per-frame ticks, play() recipes and the escape-pod mesh
//                          (FxLayer does this itself through registerFx; see fx/index.js)
//   onAppear(fx, rec)      FxLayer calls it the first frame a sim ship is seen (reinforcement arrivals)
//   onVanish(fx, rec)      FxLayer calls it when a ship left w.ships without a boom (60 5.10: departure at 60%)
//   onRemove(fx, rec)      FxLayer calls it when a ship record goes away (releases its engine ribbons)
//   explode(fx, tier, x, y, r, faction, crew, noDebris)   one blast: tier 'XS' | 'S' | 'M' | 'L'
//   depart(fx, x, y, a, r, k), arrive(fx, x, y, a, r, k, shipId)   the two ends of a warp jump
//   cutTrails(fx, ship)    lets go of a ship's engine ribbons after a jump (BLINK, warp, respawn)
//   poseOf(fx, ship)       the ship record's pose request { pop, popK, popD, sq, sqD, sqA, boing } that tickPose turns
//                          into ShipView.pose every frame (fx/tech.js uses it for BOING, BLINK arrival and fling wobbles)
//   markH(ship)            3D mode: the height above the ship's centre for a decal of the event being handled (FPX[0] holds
//                          the event's own height), kept within 0.45 radii so that a mark always sits on the hull
//   WORLD_FX_IDS           the play() ids registered here
//   TRAIL_SMOKE, FLAME     particle styles other modules reuse
//   FQ + fqPut(quads), PE + pePut(pool, style, colour), RH + ribHead(ribbons, h) / ribHeadA, AP, decalsUpdate(decals,
//                          dt, fx)   the boxing-free pool writers every fx module's per-frame code uses (see below)
// Owners: propviews.js draws the props themselves (pickup bob and zip, beacon pings and pillars, gate hoop flash, dish
// spin, the alarm ring over sentry turrets); this file adds what 5.11 puts around them. Mines are drawn by
// fx/weapons.js (the keg list's mine skin); their blast is here. The ram wedge, plates, nodes and threads are fx/tech.js'.
// API details settled here: hailing plays on `ui {name: 'hail'}` (from the crew's ship to w.nearPlanet, else the
// nearest planet); the boarding tube runs from the crew's ship to the boardTick's `ship` (the mark), else the nearest
// other ship within 600 u (disabled or yielded ships first), while `boardTick` events keep arriving; the scan beam shows
// while `scanTick` events keep coming.
// 3D mode (91 section 3, fx.fp): the recipes keep their classic numbers and FPX[0] (pools.js) lifts all they write to the
// height of the ship or event in hand; every loop that sets it puts it back to 0. What differs is what the classic view
// could leave out because it looks straight down: sparks, debris, fluff and lightning also fly up and down, marks sit where
// the blow landed, arcs become rings, the light spill on the plane is left out, and blasts are dimmer (the eye looks along
// them, so their light adds up).
// Screen feedback goes through fx.screen (screenfx.js) only when the crew's ship is the one acting or hit (5.14), or
// scaled by nearness for explosions. Per frame nobody calls this module: FxLayer.sync runs its ticks (no allocation).
import * as THREE from '../../../vendor/three.module.min.js';
import { ToonLit, markRange } from '../light.js';
import { ANCHORS } from '../../sim/anchors.js';
import { pstyle, qstyle, fxRand, fxRandN, FXR, fxRange, fxSign, hyp, bakeInked, GLYPH, FPX } from './pools.js';
import { SUN } from '../../sim/data.js';

const TAU = Math.PI * 2, PI = Math.PI;
const C = (h) => new THREE.Color(h);
const W = C('#ffffff'), HOT = C('#fff4c2'), ORANGE = C('#ff9a3d'), WARM = C('#ffb46b'), RED = C('#ff3b2e'), SHIELD = C('#6fd3ff');
const GREEN = C('#7dff8a'), GOLD = C('#ffd34d'), BRONZE_C = C('#ffcf6b'), BARRIER = C('#ffe9a8'), CYAN = C('#9ff3ff'), VIOLET = C('#b28dff');
const YELLOW = C('#fff27a'), BLUEW = C('#cfe8ff'), RUNE = C('#ffcf6b'), WOOD = C('#8a5a2b'), PINK = C('#ff7ac8'), DUSTC = C('#9a8a76');
const BOING_Y = C('#ffd34d');
const PASTEL = ['#ff9fd6', '#8dffc8', '#ffe27a', '#9fd4ff', '#c9a6ff', '#ffc4a0'].map(C);
const FACS = ['adv', 'men', 'plush', 'fantasy', 'pirates'];
const FAC_I = { adv: 0, men: 1, plush: 2, fantasy: 3, pirates: 4 };
// hull colours for debris and flecks: { main: BUILDER hullA, trim: LIVERY paint } (50 appendix C; shipColors() later)
const HULLCOL = {
  adv: [C('#f4f1e6'), C('#ffd34d')], men: [C('#eef3fb'), C('#4aa8ff')], plush: [C('#fff0d9'), C('#ff7ac8')],
  fantasy: [C('#9a6a3e'), C('#6fe36a')], pirates: [C('#8a4d3c'), C('#ff5a4a')],
};
const FAC_RING = { adv: C('#ffd34d'), men: C('#7fb8ff'), plush: C('#ff9fe0'), fantasy: C('#6fe36a'), pirates: C('#ffb347') };
const STATION_C = { helm: C('#fff27a'), engine: C('#ff9d3d'), reactor: C('#bff6ff'), guns: C('#fff27a'), heavy: C('#ff9d3d') };

// ---------------------------------------------------------------- styles (colours converted once, here)
const FIRE = pstyle({ c0: '#fff4c2', cm: '#ffb347', c1: '#ff4a1f', life: 0.6, lifeJ: 0.5, s0: 1, s1: 1.8, sizeJ: 0.7, drag: 2.4, glyph: 'dot-soft' });
const SPARK = pstyle({ c0: '#ffffff', cm: '#ffe6a0', c1: '#ffb347', life: 0.45, s0: 5, s1: 1.5, drag: 1.8 });
const HIT_SPARK = pstyle({ c0: '#ffffff', cm: '#ffd27a', c1: '#ff9a3d', life: 0.3, s0: 6, s1: 2, drag: 2.2 });
const BRONZE = pstyle({ c0: '#fff3c8', cm: '#ffcf6b', c1: '#b0702a', life: 0.35, s0: 6, s1: 2, drag: 2.2 });
const EMBER = pstyle({ c0: '#fff0b0', cm: '#ffb347', c1: '#ff4a1f', life: 1.5, s0: 6, s1: 3, drag: 0.9, grav: 10, glyph: 'ember', spin: 2, low: true });
const SMOKE_LIGHT = pstyle({ add: false, c0: '#7a7f93', c1: '#4a4d5c', life: 1.6, s0: 12, s1: 32, a0: 0.4, a1: 0, drag: 0.8, grav: 12, glyph: 'puff', spin: 0.6, fadeIn: 0.15, low: true });
const SMOKE_DARK = pstyle({ add: false, c0: '#3a3c48', c1: '#23242c', life: 1.8, s0: 14, s1: 38, a0: 0.5, a1: 0, drag: 0.8, grav: 14, glyph: 'puff', spin: 0.6, fadeIn: 0.12, low: true });
export const TRAIL_SMOKE = pstyle({ add: false, c0: '#4a4d5c', c1: '#2a2b33', life: 0.9, s0: 8, s1: 20, a0: 0.4, a1: 0, drag: 1.2, glyph: 'puff', spin: 1, fadeIn: 0.1, low: true });
const SMALL_FIRE = pstyle({ c0: '#fff3a0', cm: '#ff9a3d', c1: '#ff4a1f', life: 0.5, s0: 10, s1: 17, drag: 1.2, grav: 30, a0: 0.95 });
export const FLAME = pstyle({ c0: '#fff3a0', cm: '#ffb02e', c1: '#ff5a1f', life: 0.7, lifeJ: 0.4, s0: 10, s1: 46, drag: 1.6, a0: 0.85, a1: 0, low: true });
const DUST = pstyle({ add: false, c0: '#a8987f', c1: '#6f6a78', life: 1.0, s0: 10, s1: 26, a0: 0.5, a1: 0, drag: 2, grav: 6, glyph: 'puff', spin: 1, low: true });
const FLUFF = pstyle({ add: false, c0: '#ffffff', c1: '#ffe8f4', life: 1.4, s0: 14, s1: 20, a0: 0.95, a1: 0, drag: 2.2, grav: 4, glyph: 'fluff', spin: 1.5 });
const HEXSHARD = pstyle({ c0: '#ffffff', cm: '#9fe8ff', c1: '#6fd3ff', life: 0.5, s0: 11, s1: 6, drag: 1.4, glyph: 'hexshard', spin: 9 });
const PLUS = pstyle({ c0: '#e8ffe8', c1: '#7dff8a', life: 0.9, s0: 11, s1: 13, a0: 1, a1: 0, drag: 2.5, grav: 34, glyph: 'plus' });
const COIN = pstyle({ c0: '#fff3b0', cm: '#ffd34d', c1: '#ffb020', life: 1.0, s0: 13, s1: 11, a1: 0.2, drag: 1.3, grav: 20, glyph: 'coin', spin: 6 });
const CONFETTI = pstyle({ add: false, c0: '#ffffff', life: 1.6, s0: 9, s1: 9, a0: 1, a1: 0, drag: 1.6, grav: -6, glyph: 'confetti', spin: 9 });
const BUTTON = pstyle({ add: false, c0: '#ffd6ec', life: 1.6, s0: 11, s1: 11, drag: 1.5, glyph: 'button', spin: 4 });
const LEAF = pstyle({ add: false, c0: '#7ee36a', c1: '#c8a040', life: 1.8, s0: 11, s1: 11, drag: 1.6, grav: -5, glyph: 'leaf', spin: 3 });
const MOTE = pstyle({ c0: '#f0ffb0', cm: '#b6ff8a', c1: '#ffcf6b', life: 1.1, s0: 6, s1: 3, drag: 1.2, grav: 14 });
const WARP_P = pstyle({ c0: '#ffffff', cm: '#9ff3ff', c1: '#b28dff', life: 0.6, s0: 8, s1: 2, drag: 1.0 });
const ZAP = pstyle({ c0: '#ffffff', cm: '#cfe8ff', c1: '#8f7bff', life: 0.35, s0: 5, s1: 2, drag: 2 });
const DOTS = pstyle({ c0: '#ffffff', life: 0.6, s0: 6, s1: 3, a0: 1, a1: 0, drag: 0.5, grav: 40, glyph: 'dot-hard', spin: 3 });
const STEAM = pstyle({ add: false, c0: '#f4f6ff', c1: '#c8cede', life: 0.8, s0: 10, s1: 26, a0: 0.4, a1: 0, drag: 1.5, grav: 20, glyph: 'puff', low: true });
const SMOKE_Q = qstyle({ add: false, shape: 'glyph', param: 'puff', c: '#3a3c48', w0: 30, w1: 70, a0: 0.55, a1: 0, life: 1.2, ease: 2, amode: 1, drag: 0.8, lifeJ: 0.3, sizeJ: 0.35 });
const FLUFF_Q = qstyle({ add: false, shape: 'glyph', param: 'fluff', c: '#ffffff', w0: 24, w1: 46, a0: 0.95, a1: 0, life: 1.6, ease: 2, amode: 1, drag: 1.2, lifeJ: 0.3, sizeJ: 0.4, spin: 0.6 });
const STREAK_SPARK = qstyle({ shape: 'streak', flat: true, c: '#ffe6a0', w0: 30, h0: 4.5, w1: 10, h1: 2, a0: 1, a1: 0, life: 0.5, param: 0.45, orient: 2, drag: 2.2, minPx: 1.2, lifeJ: 0.4, ease: 0 });
const DEBRIS_DARK = C('#4a4f63');

// ---------------------------------------------------------------- helpers
const facOf = (s) => (s && FACS.indexOf(s.faction) > 0 ? s.faction : s && s.livery && FAC_I[s.livery] ? s.livery : 'adv');
const crewOf = (fx, s) => !!(s && (s.isPlayer || s === fx.player));
const hullK = (s) => { const A = s && s.cls; return A === 3 ? 0.6 : A === 2 ? 0.8 : 1; };
function tierOf(ev) {
  const s = ev.ship;
  if (ev.small || ev.missile || !s) { const z = ev.size || 10; return z < 14 ? 'XS' : z < 34 ? 'S' : z < 50 ? 'M' : 'L'; }
  const t = s.type;
  if (t === 'flagship' || t === 'outpost' || s.cls === 3) return 'L';
  if (t === 'frigate' || t === 'bulwark' || t === 'freighter' || s.cls === 2) return 'M';
  return 'S';
}
const smaller = (t) => (t === 'L' ? 'M' : t === 'M' ? 'S' : 'XS');
function localOf(s, x, y, out) {
  const c = Math.cos(s.a || 0), sn = Math.sin(s.a || 0), dx = x - s.x, dy = y - s.y;
  out.x = c * dx + sn * dy; out.z = -sn * dx + c * dy;
  const r = (s.radius || 20) * 0.7, d = hyp(out.x, out.z);
  if (d > r) { out.x *= r / d; out.z *= r / d; }
  return out;
}
const _l = { x: 0, z: 0 }, _p = { x: 0, y: 0, z: 0 };

// The boxing-free frame-quad path for per-frame loops (fx/index.js re-exports it): fill FQ, then fqPut(fx.qOver |
// fx.qUnder | fx.qAlpha). Writes the batch's frame buffer exactly as FxQuads.frame does, without a double crossing a call.
// FQ[15] is the pitch of a long quad's axis (3D mode): fqPut zeroes it, so only who needs it sets it.
export const FQ = new Float64Array(16);   // 0 shape, 1 x, 2 y (height), 3 z, 4 sx, 5 sy, 6 rot, 7-9 rgb, 10 a, 11 param, 12 flat, 13 minPx, 14 seed, 15 pitch
export function fqPut(Q) {
  if (Q.nf >= Q.frameCap) { Q.skipped++; return; }
  const f = Q.fb, o = Q.nf * 16;
  f[o] = FQ[1]; f[o + 1] = FQ[2] + FPX[0]; f[o + 2] = FQ[3]; f[o + 3] = FQ[6]; f[o + 4] = FQ[4]; f[o + 5] = FQ[5]; f[o + 6] = FQ[0]; f[o + 7] = FQ[11];
  f[o + 8] = FQ[7]; f[o + 9] = FQ[8]; f[o + 10] = FQ[9]; f[o + 11] = FQ[10]; f[o + 12] = FQ[12]; f[o + 13] = FQ[13]; f[o + 14] = FQ[14]; f[o + 15] = FQ[15] + FPX[1]; FQ[15] = 0;
  Q.nf++;
}
// The same for particle spawns (pePut(pool, style, colour), behind FxLayer.pe, reads PE: x, h, y, vx, vh, vy, sizeMul),
// ribbon heads (ribHead / ribHeadA read RH: x, height, z, alpha) and the hull decals (decalsUpdate). Each writes the pool's
// typed arrays exactly as Particles.emit, Ribbons.head + setAlpha and Decals.update do (same fields, same fxRand draws,
// same quads in the same order), because V8 inlines none of those and a double passed to a call it does not inline is
// boxed. They follow pools.js' layouts (PF 28, RM 20, RP 24, DCF 16); .design/checks/fx-direct.mjs compares both paths.
// AP is FxLayer.anchorF's answer (x, height, z).
export const PE = new Float64Array(7), RH = new Float64Array(4), AP = new Float64Array(3);
const PF = 28, RM = 20, RP = 24, DCF = 16, _pcol = new THREE.Color();
export function pePut(P, st, colour) {
  const n = P.n;
  if (n >= P.cap || (st.low && n >= P.cap * 0.85)) { P.skipped++; return false; }
  const d = P.d, o = n * PF, lj = st.lifeJ, sj = st.sizeJ;
  fxRandN(5);
  const life = st.life * (1 - lj * 0.5 + lj * FXR[0]), sz = PE[6] * (1 - sj * 0.5 + sj * FXR[1]);
  d[o] = PE[0]; d[o + 1] = PE[1] + FPX[0]; d[o + 2] = PE[2]; d[o + 3] = PE[3]; d[o + 4] = PE[4]; d[o + 5] = PE[5];
  d[o + 6] = st.drag; d[o + 7] = st.grav; d[o + 8] = life; d[o + 9] = life; d[o + 10] = st.s0 * sz; d[o + 11] = st.s1 * sz;
  d[o + 12] = FXR[2] * 6.283; d[o + 13] = st.spin * (FXR[3] < 0.5 ? -1 : 1) * (0.5 + FXR[4]);
  const c0 = colour || st.c0, cm = colour || st.cm, c1 = colour ? (st.c1 === st.c0 ? colour : _pcol.copy(colour).lerp(st.c1, 0.6)) : st.c1;
  d[o + 14] = c0.r; d[o + 15] = c0.g; d[o + 16] = c0.b; d[o + 17] = cm.r; d[o + 18] = cm.g; d[o + 19] = cm.b;
  d[o + 20] = c1.r; d[o + 21] = c1.g; d[o + 22] = c1.b; d[o + 23] = st.a0; d[o + 24] = st.a1; d[o + 25] = st.glyph; d[o + 26] = st.fadeIn;
  P.n = n + 1;
  return true;
}
export function ribHead(R, h) {
  if (h < 0) return;
  const m = R.m, o = h * RM;
  if (!m[o] || m[o + 1]) return;
  const x = RH[0], y = RH[1] + FPX[0], z = RH[2], P = R.pts, cnt = m[o + 3];
  m[o + 14] = x; m[o + 15] = y; m[o + 16] = z; m[o + 18] = 1;
  if (cnt > 0) {
    const p = (h * RP + m[o + 2]) * 4, dx = x - P[p], dz = z - P[p + 2];
    if (dx * dx + dz * dz < 144 && R.t - m[o + 4] < 0.03) return;
  }
  const hd = (m[o + 2] + (cnt > 0 ? 1 : 0)) % RP, p = (h * RP + hd) * 4;
  P[p] = x; P[p + 1] = y; P[p + 2] = z; P[p + 3] = R.t;
  m[o + 2] = hd; m[o + 3] = Math.min(RP, cnt + 1); m[o + 4] = R.t;
}
export function ribHeadA(R, h) { ribHead(R, h); if (h >= 0) R.m[h * RM + 12] = RH[3]; }
// Decals.update(dt, lookup, QA, QP) for FxLayer.sync: ages the decals, drops those whose ship is gone and draws the rest on
// their ships through FQ / fqPut (ids are read as integers, so the lookup takes a small integer, not a double).
const DENT = C('#1a1622'), PALE = C('#cfd6e6'), DHOT = C('#ffb46b'), SOOT_D = C('#2a2430');
export function decalsUpdate(D, dt, fx) {
  const d = D.d, QA = fx.qAlpha, QP = fx.qOver, F = FQ;
  let n = D.n;
  for (let i = 0; i < n; i++) {
    const o = i * DCF, s = fx._ship(d[o] | 0), life = d[o + 7] - dt;
    if (life <= 0 || !s || s.alive === false) { n--; if (i < n) { d.copyWithin(o, n * DCF, n * DCF + DCF); i--; } continue; }
    d[o + 7] = life;
    const c = Math.cos(s.a), sn = Math.sin(s.a), lx = d[o + 1], lz = d[o + 2], sz = d[o + 5], kind = d[o + 6];
    const k = 1 - life / d[o + 8], fade = Math.min(1, (life / d[o + 8]) * 4);
    F[1] = s.x + lx * c - lz * sn; F[2] = d[o + 3]; F[3] = s.y + lx * sn + lz * c; F[6] = s.a + d[o + 4]; F[12] = 1; F[13] = 0; F[14] = 0;
    if (fx.fp && fx.player && s !== fx.player) {   // 3D mode: a mark facing the crew, lifted off the hull toward them
      const dx = fx.player.x - s.x, dy = fx.player.y - s.y, q = (0.35 * (s.radius || 20)) / (hyp(dx, dy) || 1);
      F[1] += dx * q; F[2] += s.z || 0; F[3] += dy * q;
    }
    if (kind === 0) {
      F[0] = 6; F[4] = sz; F[5] = sz * 0.8; F[7] = DENT.r; F[8] = DENT.g; F[9] = DENT.b; F[10] = 0.45 * fade; F[11] = 0.35; fqPut(QA);
      F[0] = 1; F[2] += 0.2; F[4] = sz * 1.1; F[5] = sz * 0.9; F[7] = PALE.r; F[8] = PALE.g; F[9] = PALE.b; F[10] = 0.18 * fade; F[11] = 0.08; fqPut(QP);
    } else if (kind === 1) {
      const hot = Math.max(0, 1 - k / 0.4);
      F[0] = 3; F[4] = sz; F[5] = sz * 0.28; F[7] = SOOT_D.r; F[8] = SOOT_D.g; F[9] = SOOT_D.b; F[10] = 0.5 * fade * (1 - hot * 0.5); F[11] = 0.3; fqPut(QA);
      if (hot > 0) { F[2] += 0.2; F[5] = sz * 0.3; F[7] = DHOT.r; F[8] = DHOT.g; F[9] = DHOT.b; F[10] = 0.9 * hot; F[11] = 0.25; fqPut(QP); }
    } else { F[0] = 12; F[4] = sz; F[5] = sz; F[7] = d[o + 9]; F[8] = d[o + 10]; F[9] = d[o + 11]; F[10] = 0.9 * fade; F[11] = kind - 2; fqPut(QA); }
  }
  D.n = n;
}

// ---------------------------------------------------------------- explosions (5.6)
const TIER = {
  XS: { core: 40, coreT: 0.15, star: 0, fire: 10, fireV: 130, fireL: 0.35, fireS: 10, sparks: 6, streaks: 0, smoke: 0, sm0: 0, sm1: 0, smL: 0, ring: 50, ringT: 0.18, ring2: 0, debris: 0, debrisL: 0, embers: 0, emberL: 0, after: 0, afterT: 0, shake: 3, g: 0.5, rumble: 0 },
  S: { core: 120, coreT: 0.25, star: 150, fire: 28, fireV: 190, fireL: 0.6, fireS: 16, sparks: 6, streaks: 16, smoke: 6, sm0: 30, sm1: 70, smL: 1.2, ring: 160, ringT: 0.3, ring2: 0, debris: 8, debrisL: 3, embers: 6, emberL: 1.5, after: 0, afterT: 0, shake: 8, g: 1, rumble: 0.3 },
  M: { core: 220, coreT: 0.3, star: 280, fire: 50, fireV: 240, fireL: 0.8, fireS: 22, sparks: 10, streaks: 30, smoke: 12, sm0: 40, sm1: 110, smL: 1.8, ring: 300, ringT: 0.4, ring2: 220, debris: 18, debrisL: 4, embers: 12, emberL: 1.5, after: 200, afterT: 1.2, shake: 14, g: 2, rumble: 0.6 },
  L: { core: 520, coreT: 0.45, star: 520, fire: 90, fireV: 320, fireL: 1.0, fireS: 32, sparks: 20, streaks: 60, smoke: 24, sm0: 60, sm1: 180, smL: 2.6, ring: 700, ringT: 0.6, ring2: 520, debris: 44, debrisL: 6, embers: 30, emberL: 3, after: 420, afterT: 2.5, shake: 30, g: 4, rumble: 1.0 },
};

export function explode(fx, tier, x, y, r, faction = 'adv', crew = false, noDebris = false) {
  const T = TIER[tier] || TIER.S, fac = HULLCOL[faction] ? faction : 'adv';
  const near = fx.nearness(x, y);
  // screen (5.14): every explosion shakes the view by nearness; M and L flash and rumble when close
  if (near > 0) {
    fx.screen.shake(T.shake * near);
    if (tier === 'M' && near > 0.74) fx.screen.flash('#ffb46b', 0.12);
    if (tier === 'L' && near > 0.3) { fx.screen.flash('#fff3b0', 0.5); fx.screen.hitStop(90); }
    if (T.rumble && near > 0.35) fx.screen.rumble(null, T.rumble * near, tier === 'L' ? 400 : tier === 'M' ? 200 : 100);
  }
  if (!fx.near(x, y)) return;
  const pirates = fac === 'pirates';
  const dim = fx.fp ? 0.6 : 1;   // 3D mode looks along the blast, so its light adds up over more of it
  fx.glow(x, 9, y, T.core, HOT, dim, T.coreT, 1.3);
  fx.glow(x, 7, y, T.core * 1.9, ORANGE, 0.55 * dim, T.coreT * 1.7, 1.35);
  if (tier !== 'XS') fx.glow(x, 5, y, T.core * 7, WARM, 0.08, T.coreT * 3, 1.1);   // wide bloom card
  if (!fx.fp) fx.flatGlow(x, -6, y, T.core * 3, WARM, 0.15, 0.2);                 // light spill on the plane (3D mode has no plane)
  if (T.star) fx.star(x, 10, y, T.star, W, dim, 0.1, 18, fxRand() * 0.6);
  fx.burst(FIRE, T.fire * dim, x, 7, y, T.fireV, 0.45, 0, PI, 0, 0, T.fireS);
  if (T.sparks) fx.burst(SPARK, T.sparks, x, 8, y, T.fireV * 1.4, 0.5);
  for (let i = 0, n = Math.round(T.streaks * fx.quality); i < n; i++) {
    const a = fxRand() * TAU, sp = 320 * (0.6 + 0.8 * fxRand()) * (tier === 'L' ? 1.5 : tier === 'M' ? 1.2 : 1);
    const e = fx.fp ? fxSign() : 0, ce = fx.fp ? Math.sqrt(1 - e * e) : 1;   // 3D mode: sparks fly up and down too
    fx.q(STREAK_SPARK, x + Math.cos(a) * r * 0.3, 8, y + Math.sin(a) * r * 0.3, tier === 'L' ? 1.6 : 1, 0, Math.cos(a) * sp * ce, sp * e, Math.sin(a) * sp * ce);
  }
  const nSmoke = Math.round(T.smoke * (pirates ? 1.5 : 1) * fx.quality);
  for (let i = 0; i < nSmoke; i++) {
    const a = fxRand() * TAU, d = r * 0.5 * fxRand(), sp = fxRange(18, 50) * (T.sm1 / 70);
    const s0 = T.sm0 * fxRange(0.7, 1.2), life = T.smL * fxRange(0.7, 1.1);
    const sh = i % 3 === 0 ? 0.25 : 0.12;
    const up = fx.fp ? fxSign() : 0;
    const q = fx.qAlpha.add(12, x + Math.cos(a) * d, 12 + i * 0.3 + up * d, y + Math.sin(a) * d, s0, s0, T.sm1 * fxRange(0.8, 1.2), T.sm1 * fxRange(0.8, 1.2), fxRand() * TAU,
      sh, sh * 1.03, sh * 1.2, 0.6, 0, life, GLYPH.puff, 0, 0, 2, 1, false);
    fx.qAlpha.setVel(q, Math.cos(a) * sp, 6 + up * sp, Math.sin(a) * sp, 0.6); fx.qAlpha.setSpin(q, fxSign() * 0.5);
  }
  const th = tier === 'XS' ? 0.07 : tier === 'S' ? 0.045 : tier === 'M' ? 0.03 : 0.02;
  fx.ring(x, y, 0, T.ring, T.ringT, W, 0.9, 4, th);
  if (T.ring2) {
    if (tier === 'L') {
      fx.ring(x, y, 0, T.ring2, 0.8, FAC_RING[fac], 0.85, 3, th * 1.4);
      fx.ring(x, y, 0, 900, 1.2, DUSTC, 0.2, 2, 0.06);
    } else fx.ring(x, y, 0, T.ring2, 0.55, ORANGE, 0.8, 3, th * 1.4);
  }
  if (T.debris && !noDebris) {
    const hc = HULLCOL[fac], big = tier === 'L' ? 4 : tier === 'M' ? 1 : 0;
    fx.debrisBurst(T.debris, x, y, T.fireV * 0.9, r * 0.06 + 2, r * 0.13 + 3, T.debrisL, hc[0], hc[1], 0, 0);
    for (let i = 0; i < big; i++) {
      const a = fxRand() * TAU, sp = fxRange(60, 130);
      fx.debris.spawn(x, 5, y, Math.cos(a) * sp, fx.fp ? fxSign() * sp : 10, Math.sin(a) * sp, r * 0.24 + 4, T.debrisL, i % 2 ? hc[1] : DEBRIS_DARK, 0, true);
    }
  }
  if (T.embers) fx.burst(EMBER, T.embers, x, 8, y, T.fireV * 0.6, 0.6);
  if (T.after) fx.glow(x, 3, y, T.after, ORANGE, 0.45, T.afterT, 0.9);
  garnish(fx, fac, T.g, x, y, r, tier);
  if (crew) fx.ext.pods.launch(x, y, fxRand() * TAU);
}

function garnish(fx, fac, g, x, y, r, tier) {
  if (fac === 'men') {
    const n = Math.max(1, Math.round(6 * Math.min(g, 2)));
    for (let i = 0; i < n; i++) {
      const a = fxRand() * TAU, l = r * fxRange(1.2, 2.6) * (tier === 'L' ? 1.6 : 1);
      if (fx.fp) { const e = fxSign() * l; fx.bolts.bolt(x + Math.cos(a) * r * 0.2, 6 + e * 0.1, y + Math.sin(a) * r * 0.2, x + Math.cos(a) * l, 6 + e, y + Math.sin(a) * l, 0.3, 4 + g, BLUEW, 1, 0.22, 1); }
      else fx.bolt(x + Math.cos(a) * r * 0.2, y + Math.sin(a) * r * 0.2, x + Math.cos(a) * l, y + Math.sin(a) * l, 6, 0.3, 4 + g, BLUEW, 1, 0.22, 1);
    }
    fx.ring(x, y, r * 0.3, r * 3 * Math.sqrt(g), 0.35, BLUEW, 0.8, 5, 0.05);
  } else if (fac === 'plush') {
    for (let i = 0, n = Math.round(8 * g * fx.quality); i < n; i++) {
      const a = fxRand() * TAU, sp = fxRange(20, 60) * (1 + g * 0.3);
      fx.q(FLUFF_Q, x + Math.cos(a) * r * 0.3, 14 + i * 0.2, y + Math.sin(a) * r * 0.3, 1 + g * 0.25, fxRand() * TAU, Math.cos(a) * sp, fx.fp ? fxSign() * sp : 4, Math.sin(a) * sp);
    }
    fx.burst(BUTTON, 2 * g, x, 10, y, 160, 0.4);
    for (let i = 0, n = Math.round(10 * g); i < n; i++) { const a = fxRand() * TAU, sp = fxRange(60, 220); fx.p(CONFETTI, x, 12, y, Math.cos(a) * sp, fxRange(10, 60), Math.sin(a) * sp, 1, PASTEL[i % 6]); }
  } else if (fac === 'fantasy') {
    fx.debrisBurst(6 * g, x, y, 170, 4 + r * 0.04, 7 + r * 0.06, 3.5, WOOD, C_WOOD2, 1, 0);
    fx.burst(MOTE, 10 * g, x, 10, y, 120, 0.8);
    fx.burst(LEAF, 4 * g, x, 12, y, 110, 0.5);
    fx.glyphQ(GLYPH.rune1 + ((fxRand() * 4) | 0), x, 14, y, 60 + 25 * g, RUNE, 1, 0.45, true, 0, 0, 90 + 35 * g, 1);
  } else if (fac === 'pirates') {
    for (let i = 0, n = Math.round(8 * g); i < n; i++) { const a = fxRand() * TAU, sp = fxRange(90, 220); fx.p(COIN, x, 10, y, Math.cos(a) * sp, fxRange(60, 140), Math.sin(a) * sp); }
  }
}
const C_WOOD2 = C('#6b4226');

// scheduled beats (fx.after: numbers only)
const FN = {
  pop(fx, x, y, r, ti, id) {
    explode(fx, ti === 1 ? 'S' : 'XS', x, y, r, 'adv');
    const v = fx.view(id); if (v && v.setFlash) v.setFlash(0.6);
  },
  inhale(fx, x, y, r) { fx.glow(x, 10, y, r * 3, W, 1, 0.15, 0.02); fx.glow(x, 10, y, r * 1.2, HOT, 1, 0.15, 0.05); },
  blast(fx, x, y, r, ti, fi, crew, id) {
    explode(fx, ti === 3 ? 'L' : ti === 2 ? 'M' : ti === 1 ? 'S' : 'XS', x, y, r, FACS[fi] || 'adv', !!crew);
    const d = fx.ext.deaths; if (d) d.end(id);
  },
};

function onBoom(fx, ev) {
  const s = ev.ship, x = ev.x, y = ev.y, r = (s && s.radius) || ev.size || 20, crew = !!ev.player;
  let tier = tierOf(ev);
  const fac = facOf(s);
  if (crew) {
    const S = fx.screen;
    S.shake(40); S.flash('#ff8a6b', 0.5); S.panelGlow('all', '#ff3b2e'); S.hitStop(90); S.rumble(null, 1, 600);
  }
  if (ev.why === 'disint' && s) {      // dissolve first, then one tier smaller (5.2)
    const hc = HULLCOL[fac];
    for (let i = 0, n = Math.round(60 * fx.quality); i < n; i++) {
      const a = fxRand() * TAU, d = r * Math.sqrt(fxRand()) * 0.8;
      fx.p(DOTS, x + Math.cos(a) * d, fxRange(2, 12), y + Math.sin(a) * d, fxSign() * 20, fxRange(30, 70), fxSign() * 20, 1, i % 2 ? hc[0] : hc[1]);
    }
    tier = smaller(tier);
    fx.after(0.5, FN.blast, x, y, r, tierIdx(tier), FAC_I[fac], crew ? 1 : 0, s.id);
    return;
  }
  if (tier === 'M' && s) {             // 3 XS pops on the hull over 0.3 s, then the blast (the crew's pods launch at it)
    for (let i = 0; i < 3; i++) { const a = fxRand() * TAU, d = r * fxRange(0.3, 0.7); fx.after(i * 0.1, FN.pop, x + Math.cos(a) * d, y + Math.sin(a) * d, r * 0.3, 0, s.id); }
    deathScene(fx, s, 0.3);
    fx.after(0.3, FN.blast, x, y, r, 2, FAC_I[fac], crew ? 1 : 0, s.id);
    return;
  }
  if (tier === 'L' && s) {             // 2.2 s: 7 S pops walking along the hull, an inhale, then the blast
    const c = Math.cos(s.a || 0), sn = Math.sin(s.a || 0);
    for (let i = 0; i < 7; i++) {
      const lx = r * (-0.8 + (1.6 * i) / 6) * (i % 2 ? 1 : 0.9), lz = r * fxSign() * 0.35;
      fx.after(i * 0.22, FN.pop, x + c * lx - sn * lz, y + sn * lx + c * lz, r * 0.35, 1, s.id);
    }
    deathScene(fx, s, 2.2);
    fx.after(2.05, FN.inhale, x, y, r);
    fx.after(2.2, FN.blast, x, y, r, 3, FAC_I[fac], crew ? 1 : 0, s.id);
    return;
  }
  explode(fx, tier, x, y, r, fac, crew);
}
const tierIdx = (t) => (t === 'L' ? 3 : t === 'M' ? 2 : t === 'S' ? 1 : 0);

// Death scenes keep the wreck's ShipView listing and flashing while the pops play (only when views are wired).
class Deaths {
  constructor() { this.L = []; for (let i = 0; i < 8; i++) this.L.push({ id: -1, t: 0, dur: 0 }); }
  start(id, dur) { for (const e of this.L) if (e.id < 0) { e.id = id; e.t = 0; e.dur = dur; return; } }
  end(id) { for (const e of this.L) if (e.id === id) e.id = -1; }
  tick(fx, dt) {
    for (let i = 0; i < this.L.length; i++) {
      const e = this.L[i];
      if (e.id < 0) continue;
      e.t += dt;
      if (e.t > e.dur + 0.5) { e.id = -1; continue; }
      const v = fx.view(e.id);
      if (v && v.pose) v.pose.roll = (e.dur > 1 ? 0.14 : 0.06) * Math.min(1, e.t / 0.4);
    }
  }
  clear() { for (const e of this.L) e.id = -1; }
}
function deathScene(fx, s, dur) { if (fx.views) fx.ext.deaths.start(s.id, dur); }

// ---------------------------------------------------------------- escape pods (the crew's ship, 5.6)
class Pods {
  constructor(fx) {
    this.fx = fx; this.cap = 12; this.n = 0;
    this.d = new Float32Array(this.cap * 10); // x y vx vy heading speed life phase ribbon roll
    const g = new THREE.CapsuleGeometry(2.4, 4.6, 3, 8);
    g.rotateZ(-Math.PI / 2);
    this.geo = bakeInked(g, (x, y) => (x > 3.2 ? '#ffd34d' : y > 1.2 && x > 0 ? '#59d8ff' : '#f4f1e6'), false);
    g.dispose();
    this.mat = new ToonLit({ inkMax: 0.5 });
    const m = (this.mesh = new THREE.InstancedMesh(this.geo, this.mat, this.cap));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.count = 0; m.frustumCulled = false; m.visible = false;
    fx.root.add(m);
    this.m4 = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler(); this.v = new THREE.Vector3(); this.s = new THREE.Vector3();
  }
  launch(x, y, a) {
    for (let k = 0; k < 3; k++) {
      if (this.n >= this.cap) return;
      const i = this.n++, o = i * 10, h = a + (k * TAU) / 3;
      const D = this.d;
      D[o] = x + Math.cos(h) * 8; D[o + 1] = y + Math.sin(h) * 8; D[o + 4] = h; D[o + 5] = 150; D[o + 6] = 3; D[o + 7] = fxRand() * TAU;
      D[o + 8] = this.fx.ribbons.alloc(3.5, W, CYAN, 0.8, 0.5);
    }
  }
  update(dt) {
    const D = this.d, R = this.fx.ribbons, M = this.mesh.instanceMatrix.array;
    let n = this.n;
    for (let i = 0; i < n; i++) {
      const o = i * 10;
      D[o + 6] -= dt;
      if (D[o + 6] <= 0) { R.release(D[o + 8]); n--; if (i < n) { D.copyWithin(o, n * 10, n * 10 + 10); i--; } continue; }
      D[o + 7] += dt;
      D[o + 4] += Math.sin(D[o + 7] * 5) * 1.6 * dt;               // wobbly paths
      D[o + 5] += (60 - D[o + 5]) * Math.min(1, dt * 1.5);         // putter down to a cruise
      D[o] += Math.cos(D[o + 4]) * D[o + 5] * dt; D[o + 1] += Math.sin(D[o + 4]) * D[o + 5] * dt;
      RH[0] = D[o] - Math.cos(D[o + 4]) * 6; RH[1] = 1; RH[2] = D[o + 1] - Math.sin(D[o + 4]) * 6; ribHead(R, D[o + 8] | 0);
      const sc = Math.min(1, D[o + 6] / 0.4) * Math.min(1, (3 - D[o + 6]) / 0.15 + 0.2);
      this.e.set(Math.sin(D[o + 7] * 7) * 0.3, -D[o + 4], 0, 'YXZ');
      this.m4.compose(this.v.set(D[o], 2 + Math.sin(D[o + 7] * 4) * 1.5, D[o + 1]), this.q.setFromEuler(this.e), this.s.set(sc, sc, sc));
      this.m4.toArray(M, i * 16);
    }
    this.n = n;
    const m = this.mesh;
    m.count = n; m.visible = n > 0;
    markRange(m.instanceMatrix, n * 16);
  }
  clear() { for (let i = 0; i < this.n; i++) this.fx.ribbons.release(this.d[i * 10 + 8]); this.n = 0; this.mesh.count = 0; this.mesh.visible = false; }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.mesh.dispose(); }
}

// ---------------------------------------------------------------- hits and shields (5.2 impact, 4.4)
function onHit(fx, ev) {
  const s = ev.ship, dmg = ev.dmg || 0;
  if (ev.player) {
    fx.screen.shake(Math.min(26, 4 + 0.6 * dmg) * (ev.braced ? 0.4 : 1), 26);
    fx.screen.rumble(null, 0.5, 120);
  }
  if (!fx.near(ev.x, ev.y)) return;
  const plate = s && s.tech && s.tech.defense && s.tech.defense.id === 'plate';
  hullHit(fx, ev.x, ev.y, dmg, plate);
}
function hullHit(fx, x, y, dmg, plate) {
  const k = Math.min(2.2, 0.8 + dmg / 18);
  fx.burst(plate ? BRONZE : HIT_SPARK, 5 * k, x, 5, y, 80 * k, 0.6);
  fx.glow(x, 6, y, 16 * k, plate ? BRONZE_C : WARM, 1, 0.1, 1.2);
  if (plate) fx.hex(x, 6, y, 14 * k, GOLD, 0.9, 0.18);
  if (dmg >= 14) fx.p(SMOKE_DARK, x, 8, y, fxSign() * 10, 20, fxSign() * 10, 0.7);
}

function onShield(fx, ev) {
  const s = ev.ship;
  if (ev.player) { fx.screen.shake(1); fx.screen.rumble(null, 0.15, 40); }
  if (!s || !fx.near(ev.x, ev.y)) return;
  shieldHit(fx, s, ev.arc, ev.x, ev.y, ev.amount || 8, !!ev.barrier);
  if (ev.braced) { fx.hex(ev.x, 8, ev.y, 30, BRONZE_C, 0.9, 0.2); fx.burst(BRONZE, 8, ev.x, 6, ev.y, 140, 0.6); }
}
function shieldHit(fx, s, arc, x, y, amount, barrier) {
  fx.shields.ripple(fx.shieldState(s), s, arc, x, y, amount, barrier);
  if (barrier) {
    fx.hex(x, 8, y, 42, BARRIER, 1, 0.25, 0, fxRand());
    const a0 = Math.atan2(y - s.y, x - s.x);
    fx.burst(HIT_SPARK, 4, x, 6, y, 160, 0.3, a0, 0.6, 0, 0, 1, BARRIER);
    return;
  }
  fx.glow(x, 6, y, 14 + amount * 0.3, SHIELD, 0.9, 0.12, 1.4);
  // three sparks sliding along the dome surface (tangential)
  const a = Math.atan2(y - s.y, x - s.x);
  for (let i = 0; i < 3; i++) {
    const t = a + (i % 2 ? 1 : -1) * PI / 2 + fxSign() * 0.3, sp = fxRange(60, 140);
    fx.p(HIT_SPARK, x, 6, y, Math.cos(t) * sp, fxRange(5, 25), Math.sin(t) * sp, 1, SHIELD);
  }
}

function onArcDown(fx, ev) {
  const s = ev.ship;
  if (ev.player) {
    const S = fx.screen;
    S.shake(6); S.flash('#6fd3ff', 0.12); S.panelGlow('eng', '#ff9a7a'); S.rumble(null, 0.4, 100);
  }
  if (!s || !fx.near(s.x, s.y)) return;
  arcDown(fx, s, ev.arc);
}
function arcDown(fx, s, arc) {
  fx.shields.arcDown(fx.shieldState(s), arc);
  const r = s.radius || 20, face = (s.a || 0) + (arc === 'aft' ? PI : 0), ax = fx.shieldState(s).axes;
  for (let i = 0, n = Math.round(12 * fx.quality); i < n; i++) {
    const t = face + fxSign() * 1.3, d = Math.max(ax[0], ax[2]) * fxRange(0.6, 1), sp = fxRange(80, 180);
    fx.p(HEXSHARD, s.x + Math.cos(t) * d, fxRange(4, 14), s.y + Math.sin(t) * d, Math.cos(t) * sp, fxRange(10, 50), Math.sin(t) * sp);
  }
  fx.ring(s.x + Math.cos(face) * r * 0.4, s.y + Math.sin(face) * r * 0.4, r, 2 * r, 0.25, SHIELD, 0.8, 1, 0.06);
}
function onArcUp(fx, ev) { const s = ev.ship; if (s) fx.shields.arcUp(fx.shieldState(s), ev.arc); }
function onFocus(fx, ev) {
  const s = ev.ship;
  if (!s) return;
  const toFore = ev.focus === 'fore' || (ev.focus === 'even' && (s.foreShare ?? 0.5) < 0.5);
  fx.shields.focus(fx.shieldState(s), toFore);
}
function onShieldPop(fx, ev) { const s = ev.ship; if (s) { arcDown(fx, s, 'fore'); if (!s.oneArc) arcDown(fx, s, 'aft'); } }

// ---------------------------------------------------------------- stations (5.7)
function onStation(fx, ev) {
  const s = ev.ship, st = ev.st;
  if (!s || !st || !fx.near(s.x, s.y)) return;
  stationMoment(fx, s, st, ev.off);
}
function stationMoment(fx, s, st, off) {
  const p = fx.stationPos(s, st, _p), r = s.radius || 20, id = st.id || 'helm';
  if (off) {
    const c = STATION_C[id] || YELLOW;
    fx.burst(SPARK, 14, p.x, p.y + 3, p.z, 150, 0.8, 0, PI, 0, 0, 1.6, c);
    fx.glow(p.x, p.y + 4, p.z, r * 1.1, c, 1, 0.14, 1.3);
    fx.star(p.x, p.y + 5, p.z, r * 1.2, c, 1, 0.1, 16, fxRand());
    fx.ring(p.x, p.z, 0, 0.8 * r, 0.22, c, 1, p.y + 2, 0.1);
    if (id === 'engine') fx.p(SMOKE_DARK, p.x, p.y, p.z, 0, 25, 0, 1.2);
    if (id === 'reactor' && !(fx.fp && s === fx.player)) fx.bolt(p.x - r * 0.3, p.z, p.x + r * 0.3, p.z + fxSign() * r * 0.2, p.y + 2, 0.18, 3, CYAN, 1, 0.3, 1);
  } else {
    fx.ring(p.x, p.z, 0, r, 0.25, GREEN, 0.9, p.y, 0.08);
    fx.burst(PLUS, 8, p.x, p.y + 4, p.z, 60, 0.6);
  }
}

// ---------------------------------------------------------------- per-frame: damage states and offline stations (5.7)
function dmgState(r) {
  return r.dmg || (r.dmg = { acc: new Float32Array(8), sparkT: fxRange(2, 4), st: new Float32Array(10), blink: 0 });
}
function tickShips(fx, w, simDt, dt) {
  const R = fx.recs;
  for (let i = 0; i < R.length; i++) {
    const r = R[i], s = r.ship;
    if (!s || s.alive === false || s.disabled || s.yielded || !fx.near(s.x, s.y)) continue;
    FPX[0] = r.z;
    const f = s.maxHp > 0 ? s.hp / s.maxHp : 1;
    const st = s.stations;
    let anyOff = false;
    if (st) for (let j = 0; j < st.length; j++) if (st[j].offline) { anyOff = true; break; }
    if (f > 0.7 && !anyOff) continue;
    const D = dmgState(r), A = D.acc, rad = s.radius || 20;
    const vx = (s.vx || 0) * 0.15, vy = (s.vy || 0) * 0.15;
    if (f <= 0.7) {
      const nSm = f > 0.4 ? 1 : f > 0.2 ? 2 : 3, rate = f > 0.4 ? 3 : 5, style = f > 0.4 ? SMOKE_LIGHT : SMOKE_DARK;
      for (let k = 0; k < nSm; k++) {
        A[k] += rate * dt;
        while (A[k] >= 1) { A[k] -= 1; const p = fx.anchor(s, 'smoke', k, _p); fx.p(style, p.x, p.y + 2, p.z, vx + fxSign() * 8, 6, vy + fxSign() * 8, 0.8 + rad / 60); }
      }
      const nF = f > 0.4 ? 0 : f > 0.2 ? 1 : 2;
      for (let k = 0; k < nF; k++) {
        A[3 + k] += 8 * dt;
        while (A[3 + k] >= 1) { A[3 + k] -= 1; const p = fx.anchor(s, 'smoke', k, _p); fx.p(SMALL_FIRE, p.x + fxSign() * 2, p.y + 1, p.z + fxSign() * 2, vx, 10, vy, 0.8 + rad / 80); }
      }
      if ((D.sparkT -= dt) <= 0) {
        D.sparkT = f > 0.2 ? fxRange(2, 4) : 0.5;
        const p = fx.anchor(s, 'smoke', (fxRand() * 3) | 0, _p);
        fx.burst(SPARK, 3, p.x, p.y + 2, p.z, 90, 0.8);
      }
      if (f <= 0.2) {
        D.blink += dt;
        const a = 0.25 * Math.max(0, Math.sin(D.blink * TAU * 1.5));
        if (a > 0.01) fx.frameQuad(0, s.x, 4, s.y, 4 * rad, 4 * rad, 0, RED, a, 0, 0);
        const v = fx.view(s.id);
        if (v && v.pose) v.pose.roll = 0.07 * Math.sin(D.blink * TAU * 0.5);
      }
    }
    if (anyOff) tickStations(fx, s, D, dt, rad);
  }
  FPX[0] = 0;
  const d = fx.ext.deaths; if (d) d.tick(fx, dt);
  fx.ext.pods.update(dt);
}
const STN = { helm: 0, engine: 1, reactor: 2, guns: 3, heavy: 4 };
function tickStations(fx, s, D, dt, rad) {
  const L = s.stations, T = D.st;
  for (let j = 0; j < L.length; j++) {
    const st = L[j];
    if (!st.offline) continue;
    const k = STN[st.id] ?? 0;
    if ((T[k] -= dt) > 0) continue;
    const p = fx.stationPos(s, st, _p);
    switch (st.id) {
      case 'helm':
        fx.burst(SPARK, 2, p.x, p.y, p.z, 70, 0.8, 0, PI, 0, 0, 0.8, YELLOW);
        if ((T[5] -= 0.5) <= 0) { T[5] = 2; fx.glyphQ(GLYPH['?'], p.x, p.y + rad * 0.6, p.z, 18 + rad * 0.2, YELLOW, 1, 0.9, true, 0, 0, 22 + rad * 0.2, 1); }
        T[k] = 0.5; break;
      case 'engine': {
        const e = fx.anchor(s, 'engine', 0, _p);
        const q = fx.qAlpha.add(12, e.x, e.y + 3, e.z, 14 + rad * 0.3, 14 + rad * 0.3, 30 + rad * 0.6, 30 + rad * 0.6, fxRand() * TAU, 0.08, 0.08, 0.1, 0.6, 0, 1.2, GLYPH.puff, 0, 0, 2, 1, true);
        fx.qAlpha.setVel(q, fxSign() * 10, 12, fxSign() * 10, 0.8);
        T[k] = fxRange(0.6, 1.2); break;
      }
      case 'reactor': {
        if (fx.fp && s === fx.player) { T[k] = 1 / 3; break; }   // 3D mode: the pilot sits inside it
        const a = fxRand() * TAU, l = fxRange(15, 25), cx = s.x + Math.cos(a) * rad * 0.4, cy = s.y + Math.sin(a) * rad * 0.4, b = a + fxSign() * 1.2;
        fx.bolt(cx, cy, cx + Math.cos(b) * l, cy + Math.sin(b) * l, rad * 0.35, 0.14, 2.5, CYAN, 1, 0.3, 0);
        T[k] = 1 / 3; break;
      }
      case 'guns': {
        const g = fx.anchor(s, 'gun', 0, _p);
        fx.p(SMOKE_LIGHT, g.x, g.y + 3, g.z, fxSign() * 5, 10, fxSign() * 5, 0.6);
        if ((T[6] -= 1 / 3) <= 0) { T[6] = 1; fx.p(SPARK, g.x, g.y + 3, g.z, fxSign() * 30, -40, fxSign() * 30, 0.8); }
        T[k] = 1 / 3; break;
      }
      case 'heavy': {
        const h = fx.anchor(s, 'heavy', 0, _p);
        fx.p(SPARK, h.x, h.y + 4, h.z, fxSign() * 30, fxRange(20, 60), fxSign() * 30, 0.5, ORANGE);
        if ((T[7] -= 0.25) <= 0) { T[7] = 0.5; fx.p(TRAIL_SMOKE, h.x, h.y + 5, h.z, 0, 18, 0, 0.5); }
        T[k] = 0.25; break;
      }
    }
  }
}

// ---------------------------------------------------------------- collisions (5.9)
function onCollision(fx, ev) {
  const light = Math.max(ev.dmgA || 0, ev.dmgB || 0) < 6, x = ev.x, y = ev.y;
  // a contact outside a charging rammer's front cone is a side-swipe (5.5): sparks along the flank, no jolt, the charge
  // carries on. It is not a COLLISION and must not look like one.
  const rm = !ev.boing ? (ev.a && ev.a.ramT > 0 ? ev.a : ev.b && ev.b.ramT > 0 ? ev.b : null) : null;
  if (rm) { if (fx.near(x, y)) sideSwipe(fx, rm, x, y); return; }
  if (ev.player) {
    const S = fx.screen, p = fx.player;
    if (!ev.boing) {
      S.shake(light ? 5 : 14);
      if (p) { const dx = p.x - x, dy = p.y - y, l = hyp(dx, dy) || 1, k = light ? 3 : 6; S.kick((dx / l) * k, (dy / l) * k); }
      S.panelGlow('helm', '#ffb347');
      S.rumble('helm', light ? 0.3 : 0.6, light ? 80 : 150);
    } else S.panelGlow('helm', '#ffd34d');
  }
  if (!fx.near(x, y)) return;
  collision(fx, x, y, light, !!ev.boing, ev.a, ev.b);
}
function collision(fx, x, y, light, boing, a, b) {
  if (boing) {
    fx.ring(x, y, 0, 50, 0.2, BOING_Y, 1, 4, 0.12);
    fx.ring(x, y, 0, 42, 0.26, W, 0.6, 4, 0, 2, 8, 9);
    squash(fx, a); squash(fx, b);
    return;
  }
  fx.burst(SPARK, light ? 8 : 20, x, 5, y, light ? 120 : 200, 0.6, 0, PI, 0, 0, 1, light ? GREY_W : null);
  if (light) { fx.p(DUST, x, 6, y, fxSign() * 20, 8, fxSign() * 20, 1); fx.p(DUST, x, 6, y, fxSign() * 20, 8, fxSign() * 20, 1); }
  else {
    fx.ring(x, y, 0, 40, 0.15, W, 0.9, 4, 0.1);
    fx.glow(x, 6, y, 40, WARM, 0.8, 0.12);
    dent(fx, a, x, y); dent(fx, b, x, y);
  }
}
const GREY_W = C('#cfd6e6');
// 3D mode: how high on a hull a mark goes, from the height of the event that made it
export function markH(s) { const r = 0.45 * (s.radius || 20), h = FPX[0] - (s.z || 0); return h > r ? r : h < -r ? -r : h; }
function dent(fx, s, x, y) {
  if (!s || s.alive === false) return;
  localOf(s, x, y, _l);
  fx.decals.add(s.id, _l.x, _l.z, fx.fp ? markH(s) : (s.radius || 20) * 0.45, fxRand() * TAU, (s.radius || 20) * 0.35, 0, 8);
}
function squash(fx, s, dur = 0.2, amp = 0.3) {
  if (!s || !fx.views || s.id == null) return;
  const P = poseOf(fx, s); P.sq = P.sqD = dur; P.sqA = amp;
}
const SWIPE = pstyle({ c0: '#ffffff', cm: '#ffe6a0', c1: '#ff9d2e', life: 0.45, s0: 9, s1: 3, drag: 1.2 });
function sideSwipe(fx, s, x, y) {
  const a = s.a || 0, vx = (s.vx || 0) * 0.6, vy = (s.vy || 0) * 0.6;
  for (let i = 0, n = Math.round(12 * fx.quality); i < n; i++) {   // streaming back along the flank, the way the hull scrapes
    const t = a + PI + fxSign() * 0.25, sp = fxRange(160, 340), o = fxSign() * (s.radius || 20) * 0.4;
    fx.p(SWIPE, x + Math.cos(a) * o, fxRange(3, 8), y + Math.sin(a) * o, vx + Math.cos(t) * sp, fxRange(0, 40), vy + Math.sin(t) * sp, 1);
    if (i % 2 === 0) fx.q(STREAK_SPARK, x + Math.cos(a) * o, 7, y + Math.sin(a) * o, 1.1, 0, vx + Math.cos(t) * sp, 0, vy + Math.sin(t) * sp);
  }
  fx.star(x, 8, y, 34, W, 1, 0.1, 14, a);
  fx.streak(x, 4, y, 40, 6, a, BRONZE_C, 0.8, 0.2, 0.4, 90, 3, 1.5);
}

function nearestBody(w, x, y) {
  let best = null, bd = Infinity, kind = 0;
  if (w) {
    const P = w.worlds || w.planets || [];
    for (let i = 0; i < P.length; i++) { const p = P[i], d = hyp(p.x - x, p.y - y) - p.radius; if (d < bd) { bd = d; best = p; kind = 1; } }
    const A = w.asteroids || [];
    for (let i = 0; i < A.length; i++) { const p = A[i], d = hyp(p.x - x, p.y - y) - p.radius; if (d < bd) { bd = d; best = p; kind = 2; } }
    const Pr = w.props || [];
    for (let i = 0; i < Pr.length; i++) { const p = Pr[i]; if (p.kind !== 'rock') continue; const d = hyp(p.x - x, p.y - y) - (p.r || 30); if (d < bd) { bd = d; best = p; kind = 2; } }
    if (w.sun) { const d = hyp(w.sun.x - x, w.sun.y - y) - (w.sun.radius || 420); if (d < bd) { bd = d; best = w.sun; kind = 3; } }
  }
  _nb.body = best; _nb.kind = kind;
  return _nb;
}
const _nb = { body: null, kind: 0 }, _pc = new THREE.Color();
function onCrash(fx, ev) {
  if (ev.boing) {   // Springy Thrusters: a free bounce off the rock or planet (BOUNCE!), squash and spring ring, no sparks
    if (ev.player) fx.screen.panelGlow('helm', '#ffd34d');
    if (fx.near(ev.x, ev.y)) collision(fx, ev.x, ev.y, true, true, ev.ship, null);
    return;
  }
  if (ev.player) {
    const S = fx.screen;
    S.shake(ev.hard ? 14 : 5); S.panelGlow('helm', '#ffb347'); S.rumble('helm', ev.hard ? 0.6 : 0.3, ev.hard ? 150 : 80);
  }
  if (!fx.near(ev.x, ev.y)) return;
  const nb = nearestBody(fx.w, ev.x, ev.y);
  crash(fx, ev.x, ev.y, nb.kind, nb.body, !!ev.hard);
}
function crash(fx, x, y, kind, body, hard) {
  if (kind === 1) {   // a planet: fluff in its body colour; it flinches (the planet layer's)
    _pc.set(body && body.color ? body.color : '#ffc4e6');
    for (let i = 0; i < 14; i++) { const a = fxRand() * TAU, sp = fxRange(40, 140); fx.p(FLUFF, x, 6, y, Math.cos(a) * sp, fxRange(10, 40), Math.sin(a) * sp, 1, _pc); }
  } else if (kind === 3) {
    fx.burst(FIRE, 14, x, 6, y, 140, 0.4, 0, PI, 0, 0, 12);
  } else {
    fx.burst(DUST, 12, x, 6, y, 90, 0.6);
    fx.debrisBurst(3, x, y, 80, 2.5, 4.5, 2, ROCK_A, ROCK_B);
  }
  if (hard) fx.ring(x, y, 0, 46, 0.18, W, 0.7, 4, 0.1);
  fx.burst(SPARK, hard ? 10 : 5, x, 5, y, 140, 0.5);
}
const ROCK_A = C('#8d8577'), ROCK_B = C('#6f6a78');

function onSpark(fx, ev) {
  if (!fx.near(ev.x, ev.y)) return;
  fx.burst(SPARK, 5, ev.x, 4, ev.y, 60, 0.5, 0, PI, 0, 0, 1, YELLOW);
  const nb = nearestBody(fx.w, ev.x, ev.y);
  if (nb.kind === 1 && nb.body) { _pc.set(nb.body.color || '#ffffff'); fx.p(FLUFF, ev.x, 5, ev.y, fxSign() * 30, 20, fxSign() * 30, 0.7, _pc); fx.p(FLUFF, ev.x, 5, ev.y, fxSign() * 30, 20, fxSign() * 30, 0.7, _pc); }
}

function onRam(fx, ev) {
  const rm = ev.rammer, v = ev.victim, x = ev.x, y = ev.y;
  const a = rm ? rm.a || 0 : 0;
  if (ev.player || ev.byPlayer) {
    const S = fx.screen;
    S.hitStop(70); S.shake(26); S.kick(Math.cos(a) * 14, Math.sin(a) * 14); S.flash('#ffffff', 0.3); S.rumble(null, 1, 300);
    if (ev.byPlayer) S.panelGlow('helm', '#ffffff');
  }
  if (!fx.near(x, y)) return;
  ram(fx, x, y, a, (v && v.radius) || 24, v);
}
const RAM_HOT = C('#fff1b8'), RAM_ORANGE = C('#ff9d2e');
function ram(fx, x, y, a, r, victim) {
  fx.star(x, 10, y, 4 * r, W, 1, 0.12, 16, a);
  fx.glow(x, 8, y, 2.5 * r, RAM_HOT, 1, 0.18, 1.3);
  fx.ring(x, y, 0, 3 * r, 0.25, W, 1, 4, 0.06);
  for (let i = 0, n = Math.round(40 * fx.quality); i < n; i++) {
    const t = a + fxSign() * 0.52, sp = fxRange(180, 520), c = i % 3 === 0 ? W : i % 3 === 1 ? GOLD : RAM_ORANGE;
    fx.p(SPARK, x, 7, y, Math.cos(t) * sp, fxRange(0, 80), Math.sin(t) * sp, 1.2, c);
  }
  const hc = HULLCOL[facOf(victim)];
  fx.debrisBurst(8, x, y, 220, 2.5, 5, 2.5, hc[0], hc[1]);
  fx.burst(HEXSHARD, 10, x, 8, y, 200, 0.5, a, 1.0, 0, 0, 1, BRONZE_C);
  dent(fx, victim, x, y);
}

function onBonk(fx, ev) {
  if (!fx.near(ev.x, ev.y)) return;
  fx.star(ev.x, 9, ev.y, 30, W, 1, 0.12, 14);
  fx.burst(SPARK, 10, ev.x, 6, ev.y, 150, 0.6);
}

// ---------------------------------------------------------------- warp (5.10)
const WARP_C = C('#9ff3ff'), WARP_V = C('#b28dff');
export function depart(fx, x, y, a, r, k = 1) {
  if (!fx.near(x, y)) return;
  fx.ring(x, y, 4 * r * k, 0, 0.2, WARP_C, 1, 4, 0.08);
  const sw = fx.qOver.add(10, x, 3, y, 10 * r * k, 10 * r * k, 0, 0, 0, WARP_C.r, WARP_C.g, WARP_C.b, 0.9, 0, 0.25, 0.6, 1, 0, 0, 0, false);
  fx.qOver.setSpin(sw, 9);
  const L = 600 * k;
  fx.streak(x + Math.cos(a) * L * 0.5, 4, y + Math.sin(a) * L * 0.5, L, 10 * k, a, WARP_C, 1, 0.3, 0.3, L * 1.15, 0, 2);
  fx.streak(x + Math.cos(a) * L * 0.4, 5, y + Math.sin(a) * L * 0.4, L * 0.8, 26 * k, a, WARP_V, 0.35, 0.22, 0, L, 0, 0);
  fx.glow(x, 6, y, 4 * r * k, W, 0.9, 0.15, 0.3);
  for (let i = 0, n = Math.round(40 * k * fx.quality); i < n; i++) {
    const d = fxRange(-0.2, 0.9) * L, off = fxSign() * r * 1.2 * k, sp = fxRange(500, 1400);
    const px = x + Math.cos(a) * d - Math.sin(a) * off, py = y + Math.sin(a) * d + Math.cos(a) * off;
    fx.p(WARP_P, px, fxRange(2, 10), py, Math.cos(a) * sp, 0, Math.sin(a) * sp, k, i % 3 === 2 ? WARP_V : null);
  }
}
export function arrive(fx, x, y, a, r, k = 1, shipId = -1) {
  if (shipId >= 0 && fx.views) { const v = fx.byId.get(shipId); if (v) { const P = v.pose || (v.pose = newPose()); P.pop = P.popD = 0.15; P.popK = 0.2; } }
  if (!fx.near(x, y)) return;
  fx.star(x, 10, y, 6 * r * k, W, 1, 0.15, 16, fxRand());
  fx.glow(x, 8, y, 4 * r * k, WARP_C, 0.8, 0.3, 1.4);
  fx.ring(x, y, 0, 6 * r * k, 0.4, WARP_C, 1, 4, 0.06);
  fx.ring(x, y, 0, 9 * r * k, 0.7, WARP_V, 0.5, 3, 0.05);
  fx.burst(WARP_P, 50 * k, x, 6, y, 320 * k, 0.5);
  const h = fx.ribbons.alloc(r * 1.2 * k, W, WARP_V, 0.75, 1.2);
  if (h >= 0) {
    const c = Math.cos(a), s = Math.sin(a), L = 300 * k;
    for (let i = 0; i <= 20; i++) { const t = i / 20; fx.ribbons.point(h, x - c * L * (1 - t), -2, y - s * L * (1 - t), 0.25 * (1 - t)); }
    fx.ribbons.release(h);
  }
}
function onWarp(fx, ev) {
  const f = ev.from, t = ev.to, p = fx.player;
  cutTrails(fx, p);
  const a = f && t ? Math.atan2(t.y - f.y, t.x - f.x) : 0, r = (p && p.radius) || 26;
  if (f) depart(fx, f.x, f.y, a, r, 1);
  if (t) arrive(fx, t.x, t.y, a, r, 1, p ? p.id : -1);
  fx.screen.flash('#d8c8ff', 0.85, true); fx.screen.speedLines(0.4); fx.screen.rumble(null, 0.6, 250);
}
function onRespawn(fx) { const p = fx.player; if (p) { cutTrails(fx, p); arrive(fx, p.x, p.y, p.a || 0, p.radius || 26, 0.8, p.id); } }
function onConvoySafe(fx, ev) {
  const s = ev.ship;
  if (!s) return;
  const r = fx.byId.get(s.id); if (r) r.boomed = true;
  depart(fx, s.x, s.y, s.a || 0, s.radius || 30, 0.6);
}
export function onVanish(fx, r) { depart(fx, r.x, r.y, r.a, r.r, 0.6); }

// reinforcements: a red-ringed swirl tightening over `secs`, then each newcomer arrives with the warp-in effect
function onIncoming(fx, ev) {
  const I = fx.ext.incoming, secs = ev.secs || 2;
  for (let i = 0; i < I.length; i++) if (I[i].until < fx.time) { I[i].x = ev.x; I[i].y = ev.y; I[i].until = fx.time + secs + 1.5; break; }
  if (!fx.near(ev.x, ev.y)) return;
  const sw = fx.qOver.add(10, ev.x, -6, ev.y, 200, 200, 0, 0, 0, RED.r, RED.g, RED.b, 0.6, 0.2, secs, 0.5, 1, 0, 0, 0, false);
  fx.qOver.setSpin(sw, 3);
  const dr = fx.qUnder.add(8, ev.x, -7, ev.y, 235, 235, 235, 235, 0, RED.r, RED.g, RED.b, 0.7, 0.4, secs, 16, 1, 2.5, 0, 1, false);
  fx.qUnder.setSpin(dr, 0.8);
}
export function onAppear(fx, r) {
  const I = fx.ext.incoming;
  if (!I) return;
  for (let i = 0; i < I.length; i++) {
    const e = I[i];
    if (e.until >= fx.time && hyp(r.x - e.x, r.y - e.y) < 400) { arrive(fx, r.x, r.y, r.a, r.r, 1, -1); return; }
  }
}

// ---------------------------------------------------------------- last stand (5.8) and bounty (5.6)
function onLastStand(fx, ev) {
  const s = ev.ship || fx.player;
  if (!s) return;
  const S = fx.screen;
  if (s === fx.player || s.isPlayer) { S.shake(12); S.flash('#ffffff', 0.3); S.rumble(null, 0.8, 250); }
  lastStand(fx, s.x, s.y, s.radius || 26);
}
function lastStand(fx, x, y, r) {
  for (let i = 0, n = Math.round(24 * fx.quality); i < n; i++) {
    const a = fxRand() * TAU, sp = fxRange(2, 3) * r * 2.2;
    fx.q(FLUFF_Q, x, 14 + i * 0.2, y, 1.1 + r / 60, fxRand() * TAU, Math.cos(a) * sp, fx.fp ? fxSign() * sp : 4, Math.sin(a) * sp);
  }
  fx.burst(BUTTON, 6, x, 10, y, r * 4, 0.4);
  fx.ring(x, y, 0, 4 * r, 0.3, W, 1, 6, 0.06);
  fx.glow(x, 8, y, 3 * r, W, 0.8, 0.2);
}
function onText(fx, ev) {
  if (ev.kind !== 'gold' || !fx.player || !fx.near(ev.x, ev.y)) return;
  coins(fx, ev.x, ev.y, fx.player);
}
function coins(fx, x, y, p) {
  for (let i = 0; i < 5; i++) {
    const ox = fxSign() * 20, oy = fxSign() * 20, life = 0.5 + i * 0.04;
    const q = fx.qOver.add(12, x + ox, 12, y + oy, 14, 14, 10, 10, 0, GOLD.r, GOLD.g, GOLD.b, 1, 0.6, life, GLYPH.coin, 0, 0, 0, 1, false);
    fx.qOver.setVel(q, (p.x - x - ox) / life + (p.vx || 0), fx.fp ? (-6 - FPX[0]) / life : 0, (p.y - y - oy) / life + (p.vy || 0), 0);
    fx.qOver.setSpin(q, 6);
  }
}

// ---------------------------------------------------------------- pose requests (only with ShipViews wired)
// A record's pose request: pop (scale 1 + popK easing to 1 over popD), sq (a squash for sqD seconds, depth sqA), boing
// (the BOING squash-and-stretch clock, -1 when idle). tickPose also reads ship state for the poses 5.8 and 5.13 ask
// for: TRAPPED bobs and tilts in its bubble, a flung ship tumbles, a BOING telegraph squashes down slowly. ShipView
// applies view.pose once and resets it, so these multiply into it every frame.
function newPose() { return { pop: 0, popK: 0, popD: 0.15, sq: 0, sqD: 0.2, sqA: 0.3, boing: -1 }; }
export function poseOf(fx, s) { const r = fx.rec(s); return r.pose || (r.pose = newPose()); }
function tickPose(fx, w, simDt, dt) {
  if (!fx.views) return;
  const R = fx.recs, t = fx.time;
  for (let i = 0; i < R.length; i++) {
    const r = R[i], P = r.pose, s = r.ship;
    if (!s || s.alive === false) continue;
    const trapped = (s.bubStage | 0) >= 3, flung = s.flungT > 0, T = r.tele, tb = T !== null && T.kind === 'boing' && T.t < T.dur;
    if (!trapped && !flung && !tb && (!P || (P.pop <= 0 && P.sq <= 0 && P.boing < 0))) continue;
    const v = fx.view(r.id);
    if (!v || !v.pose) continue;
    const vp = v.pose;
    if (P) {
      if (P.pop > 0) { P.pop -= dt; const k = 1 + P.popK * Math.max(0, P.pop / P.popD); vp.sx *= k; vp.sy *= k; vp.sz *= k; }
      if (P.sq > 0) { P.sq -= dt; const k = Math.sin((1 - Math.max(0, P.sq) / P.sqD) * PI) * P.sqA; vp.sy *= 1 - k; vp.sx *= 1 + 0.5 * k; vp.sz *= 1 + 0.5 * k; }
      if (P.boing >= 0) {   // 5.5 BOING: squash (Y 0.6, XZ 1.25) in 0.08 s, spring tall (Y 1.3, XZ 0.9), three damped wobbles
        const b = (P.boing += dt);
        let sy, sxz;
        if (b < 0.08) { const k = b / 0.08; sy = 1 - 0.4 * k; sxz = 1 + 0.25 * k; }
        else if (b < 0.2) { const k = (b - 0.08) / 0.12; sy = 0.6 + 0.7 * k; sxz = 1.25 - 0.35 * k; }
        else { const u = b - 0.2, e = Math.exp(-u * 6) * Math.cos(u * TAU * 6); sy = 1 + 0.3 * e; sxz = 1 - 0.1 * e; }
        vp.sy *= sy; vp.sx *= sxz; vp.sz *= sxz;
        if (b > 0.7) P.boing = -1;
      }
    }
    if (tb) { const k = Math.min(1, T.t / T.dur); vp.sy *= 1 - 0.3 * k; vp.sx *= 1 + 0.12 * k; vp.sz *= 1 + 0.12 * k; }
    if (trapped) { vp.oy += 3 * Math.sin(t * 2.4 + r.id); vp.roll += 0.087 * Math.sin(t * 1.7 + r.id * 0.7); }
    if (flung) vp.roll += 0.26 * Math.sin(t * TAU * 2);
  }
}

// ---------------------------------------------------------------- engine exhaust (5.12)
const EXH = { adv: C('#8fe3ff'), men: C('#9fc8ff'), plush: C('#ffb3e6'), fantasy: C('#b6ff8a'), pirates: C('#ffb86b') };
const EXH_TAIL = { adv: C('#3a6cff'), men: C('#5a6cff'), plush: C('#ff6ab8'), fantasy: C('#3fae5a'), pirates: C('#ff6a3a') };
const AB_HEAD = C('#cfe8ff'), AB_TAIL = C('#ff5a2a');
const EXH_P = pstyle({ c0: '#ffffff', c1: '#ffffff', life: 0.35, lifeJ: 0.3, s0: 1, s1: 0.35, sizeJ: 0.4, drag: 2.2, low: true });
const SOOT = pstyle({ add: false, c0: '#3a3c48', c1: '#25262f', life: 0.9, s0: 8, s1: 22, a0: 0.4, a1: 0, drag: 1.5, glyph: 'puff', spin: 1, low: true });
const STAR_PUFF = pstyle({ c0: '#ffe0f4', c1: '#ff9fd6', life: 0.6, s0: 9, s1: 4, drag: 1.5, glyph: 'star5', spin: 3, low: true });
const LEAF_EMBER = pstyle({ c0: '#d8ff9a', c1: '#6fe36a', life: 0.7, s0: 7, s1: 4, drag: 1.5, glyph: 'leaf', spin: 3, low: true });
const RIBBONED = { player: 1, fighter: 1, frigate: 1, bulwark: 1, freighter: 1, flagship: 1 };
function exState(r) { return r.ex || (r.ex = { rib: [-1, -1, -1, -1], ab: [0, 0, 0, 0], acc: 0, flavT: 0, aimA: 0.35, aimHot: 0 }); }
export function onRemove(fx, r) { const e = r.ex; if (!e) return; for (let i = 0; i < 4; i++) { fx.ribbons.release(e.rib[i]); e.rib[i] = -1; } }
// A ship that jumped (BLINK, warp, tow respawn) lets go of its engine ribbons, so no trail is stretched across the jump.
export function cutTrails(fx, s) { const r = s && s.id != null ? fx.byId.get(s.id) : null; if (r) onRemove(fx, r); }
// Getaway Boosters' passive look (5.5): exhaust 20% longer and tinted orange
const BOOST_X = C('#ffb86b');
const EXH_BOOST = {}; for (const f in EXH) EXH_BOOST[f] = EXH[f].clone().lerp(BOOST_X, 0.6);
const BOOST_TAIL = C('#ff6a3a');
function exhaust(fx, r, s, dt) {
  const A = ANCHORS[s.model], E = A && A.engines;
  if (!E || !E.length || s.disabled || s.asleep || s.yielded) return;
  const ab = s.afterT > 0, th = Math.max(s.thrusting || 0, s.ramT > 0 || ab ? 1.6 : 0), k = (s.radius || A.R0) / A.R0;
  const boost = !!(s.tech && s.tech.drive && s.tech.drive.id === 'boosters');
  const fac = facOf(s), col = s.ramT > 0 ? W : ab ? AB_HEAD : boost ? EXH_BOOST[fac] : EXH[fac], ex = exState(r), c = Math.cos(s.a || 0), sn = Math.sin(s.a || 0);
  const vx = s.vx || 0, vy = s.vy || 0, speed = hyp(vx, vy);
  ex.acc += 50 * th * dt * (s.team === 'E' ? 0.7 : 1);
  while (ex.acc >= 1) {   // numbers through FXR and PE: this runs per ship per frame
    ex.acc -= 1;
    fxRandN(5);
    const i = (FXR[0] * E.length) | 0, sp = 140 + 40 * FXR[1];
    fx.anchorF(s, 'engine', i);
    PE[0] = AP[0]; PE[1] = AP[1]; PE[2] = AP[2]; PE[3] = vx - c * sp + (FXR[2] * 2 - 1) * 15; PE[4] = (FXR[3] * 2 - 1) * 8; PE[5] = vy - sn * sp + (FXR[4] * 2 - 1) * 15;
    PE[6] = E[i][3] * k * 2.4 * (ab ? 1.3 : 1);
    fx.pe(EXH_P, col);
  }
  if (th > 0.2 && (ex.flavT -= dt) <= 0) {
    const p = fx.anchor(s, 'engine', 0, _p);
    if (fac === 'plush') { ex.flavT = 0.4; fx.p(STAR_PUFF, p.x, p.y + 2, p.z, vx - c * 60, 10, vy - sn * 60, 1); }
    else if (fac === 'pirates') { ex.flavT = 0.3; fx.p(SOOT, p.x, p.y + 2, p.z, vx - c * 50, 12, vy - sn * 50, 0.8 + k * 0.4); }
    else if (fac === 'fantasy') { ex.flavT = fxRange(0.5, 1.2); fx.p(LEAF_EMBER, p.x, p.y + 2, p.z, vx - c * 70, 10, vy - sn * 70, 1); }
    else ex.flavT = 1;
  }
  if (!RIBBONED[s.type] && !s.isPlayer) return;
  const R = fx.ribbons, on = th > 0.05 || speed > 40;
  for (let i = 0; i < Math.min(4, E.length); i++) {
    if (ex.rib[i] < 0) {
      if (!on) continue;
      ex.rib[i] = R.alloc(E[i][3] * k * 2, col, boost ? BOOST_TAIL : EXH_TAIL[fac], 0.7, boost ? 0.42 : 0.35, s.type === 'fighter' && s.team === 'E');
      ex.ab[i] = 0;
    }
    const h = ex.rib[i];
    if (h < 0) continue;
    if ((ab ? 1 : 0) !== ex.ab[i]) { ex.ab[i] = ab ? 1 : 0; R.setStyle(h, ab ? AB_HEAD : col, ab ? AB_TAIL : boost ? BOOST_TAIL : EXH_TAIL[fac], ab ? 1.05 : boost ? 0.42 : 0.35); }
    fx.anchorF(s, 'engine', i);
    RH[0] = AP[0] - c * 2; RH[1] = fx.fp ? AP[1] : -2; RH[2] = AP[2] - sn * 2; RH[3] = 0.35 + 0.4 * Math.min(1, th + speed / 600);
    ribHeadA(R, h);
  }
}

// ---------------------------------------------------------------- statuses and special states (5.8, the "added here" column)
const BURN_FLAME = pstyle({ c0: '#fff3a0', cm: '#ff8a2a', c1: '#5dff7a', life: 0.6, s0: 12, s1: 30, drag: 1.2, grav: 40, a0: 0.95 });
const BUBBLE_P = pstyle({ c0: '#e8fbff', c1: '#9fe8ff', life: 0.9, s0: 8, s1: 11, a0: 0.9, a1: 0, drag: 1.2, grav: 12, glyph: 'bubble', spin: 1 });
const DROPS = pstyle({ c0: '#ffffff', cm: '#ff9fe0', c1: '#9ff3ff', life: 0.35, s0: 6, s1: 3, drag: 2 });
const STARS = pstyle({ c0: '#fffbd0', c1: '#fff27a', life: 0.4, s0: 12, s1: 6, drag: 2.5, glyph: 'star5', spin: 6 });
const GLITTER = pstyle({ c0: '#ffffff', life: 0.9, s0: 9, s1: 5, a0: 1, a1: 0, drag: 1, grav: 12, glyph: 'spark4', spin: 2, low: true });
const FLAG_INK = C('#141228');
const BUB_C = C('#cfefff'), JAM_C = C('#c7a6ff'), FLAG = C('#ffffff'), POLE = C('#bfc6d8'), CAPTURE = C('#8dffa8'), ZC = C('#cfe8ff');
function stState(r) { return r.st || (r.st = { t: new Float32Array(14), reel: 0, sleep: 0 }); }
const WAKE = C('#ffe9a8');
function statuses(fx, r, s, dt, t) {
  const rad = s.radius || 20;
  const any = s.burnT > 0 || s.bubStage > 0 || s.bubN >= 1 || s.stunT > 0 || s.jamT > 0 || s.invuln > 0 || s.flungT > 0 || s.disabled || s.yielded || s.asleep || s.glitter || (r.st && r.st.reel > 0);
  if (fx.views) {   // ghost shimmer while invulnerable or asleep: a held request on the ShipView, so clear it when it ends
    const g = s.invuln > 0 ? 1 : s.asleep ? 0.5 : 0;
    if (g !== (r.ghost || 0)) { const v = fx.view(s.id); if (v && v.setGhost) { v.setGhost(g); r.ghost = g; } }
  }
  if (r.st && r.st.sleep && !s.asleep) {   // an asleep flagship wakes: its lights snap on with a ring (5.8)
    r.st.sleep = 0;
    fx.ring(s.x, s.y, 0, 2 * rad, 0.3, WAKE, 1, 4, 0.05); fx.glow(s.x, 6, s.y, 2.5 * rad, WAKE, 0.6, 0.2);
  }
  if (!any) return;
  const S = stState(r), T = S.t, c = Math.cos(s.a || 0), sn = Math.sin(s.a || 0);
  if (s.asleep) S.sleep = 1;
  if (s.burnT > 0) {
    T[0] += 24 * dt;
    while (T[0] >= 1) { T[0] -= 1; const p = fx.anchor(s, 'smoke', (fxRand() * 3) | 0, _p); fx.p(BURN_FLAME, p.x + fxSign() * 3, p.y + 2, p.z + fxSign() * 3, fxSign() * 8, 20, fxSign() * 8, 0.7 + rad / 80); }
    T[1] += 6 * dt;
    while (T[1] >= 1) { T[1] -= 1; fx.p(EMBER, s.x - c * rad * 0.6, 6, s.y - sn * rad * 0.6, fxSign() * 10, 6, fxSign() * 10, 0.8); }
    if (s.ctl && s.ctl.repair) {   // the engineer is holding repair: puffs of steam as the fire is beaten down
      T[10] += 4 * dt;
      while (T[10] >= 1) { T[10] -= 1; const p = fx.anchor(s, 'smoke', (fxRand() * 3) | 0, _p); fx.p(STEAM, p.x, p.y + 4, p.z, fxSign() * 12, 24, fxSign() * 12, 0.7 + rad / 60); }
    }
  }
  const stage = s.bubStage || 0;
  if (stage > 0) {
    if (stage < 3) for (let i = 0; i < 6; i++) {
      const a = (s.a || 0) + (i * TAU) / 6 + 0.3, j = stage === 2 ? 1 + 0.15 * Math.sin(t * 31.4 + i * 1.7) : 1, d = rad * 0.8;
      fx.frameQuad(12, s.x + Math.cos(a) * d, rad * 0.35, s.y + Math.sin(a) * d, rad * 0.6 * j, rad * 0.6 * j, 0, BUB_C, 0.9, GLYPH.bubble, 0);
    }
    T[2] += (stage >= 3 ? 4 : 2) * dt;
    while (T[2] >= 1) { T[2] -= 1; fx.p(BUBBLE_P, s.x - c * rad, 6, s.y - sn * rad, fxSign() * 10, 10, fxSign() * 10, 1 + rad / 60); }
  }
  if (s.stunT > 0 && (T[3] -= dt) <= 0) { T[3] = 0.3; const a = fxRand() * TAU; fx.burst(SPARK, 2, s.x + Math.cos(a) * rad * 0.6, rad * 0.4, s.y + Math.sin(a) * rad * 0.6, 60, 0.8, 0, PI, 0, 0, 0.8, YELLOW); }
  if (s.jamT > 0 && (T[4] -= dt) <= 0) {
    T[4] = 0.5;
    const q = fx.qOver.add(12, s.x + fxSign() * rad * 0.4, rad + 12, s.y + fxSign() * rad * 0.3, 16 + rad * 0.3, 16 + rad * 0.3, 22 + rad * 0.3, 22 + rad * 0.3, 0, JAM_C.r, JAM_C.g, JAM_C.b, 1, 0, 0.8, GLYPH['?'], 0, 0, 1, 1, false);
    fx.qOver.setVel(q, 0, 30, -20, 0);
  }
  if (s.invuln > 0) fx.frameQuad(8, s.x, 2, s.y, (2.8 * rad) / 0.85, (2.8 * rad) / 0.85, t * 3, W, 0.45 * Math.min(1, s.invuln / 0.2), 14, 1, 2);
  if (s.flungT > 0) {
    const vx = s.vx || 0, vy = s.vy || 0, v = hyp(vx, vy) || 1, ux = vx / v, uy = vy / v;
    for (let i = -1; i <= 1; i++) fx.frameQuad(3, s.x - ux * rad * 1.6 - uy * i * rad * 0.5, 4, s.y - uy * rad * 1.6 + ux * i * rad * 0.5, rad * 1.4, 4, Math.atan2(uy, ux), W, 0.5, 0.3, 1, 1.5);
  }
  if (s.disabled || s.yielded) {   // a little white flag on a stick, and a slow mint pulse: stop shooting
    const fl = Math.sin(t * 6) * 0.12, px = s.x, py = s.y, top = rad * 1.5, fw = Math.max(12, rad * 0.6), fh = Math.max(9, rad * 0.45);
    fx.frameQuad(6, px + fw * 0.55, top - fh * 0.5, py, fw * 1.25, fh * 1.35, fl, FLAG_INK, 0.8, 0.25, 0, 0, true);
    fx.frameQuad(3, px, top * 0.55, py, top, 3, PI / 2, POLE, 1, 0, 0, 1.5);
    fx.frameQuad(6, px + fw * 0.55, top - fh * 0.5 + fl * 3, py, fw, fh, fl, FLAG, 1, 0.12, 0);
    if ((T[5] -= dt) <= 0) { T[5] = 2; fx.ring(s.x, s.y, 0, 1.6 * rad, 1.0, CAPTURE, 0.8, 3, 0.05); }
  }
  if (s.asleep && (T[6] -= dt) <= 0) {
    T[6] = 1.5;
    const q = fx.qOver.add(12, s.x + rad * 0.3, rad * 0.8, s.y, 14 + rad * 0.2, 14 + rad * 0.2, 24 + rad * 0.3, 24 + rad * 0.3, 0.3, ZC.r, ZC.g, ZC.b, 1, 0, 1.4, GLYPH.Z, 0, 0, 1, 1, false);
    fx.qOver.setVel(q, 12, 30, -25, 0);
  }
  if (s.glitter) {
    T[7] += 6 * dt;
    while (T[7] >= 1) { T[7] -= 1; const a = fxRand() * TAU; fx.p(GLITTER, s.x + Math.cos(a) * rad * 0.7, rad * 0.4, s.y + Math.sin(a) * rad * 0.7, fxSign() * 15, 15, fxSign() * 15, 1, PASTEL[(fxRand() * 6) | 0]); }
    if ((T[8] -= dt) <= 0) { T[8] = 2; fx.star(s.x + fxSign() * rad * 0.5, rad * 0.5, s.y + fxSign() * rad * 0.5, rad * 0.8, W, 1, 0.25, 16); }
  }
  if (S.reel > 0) {   // a flagship reeling between phases
    S.reel -= dt;
    if ((T[9] -= dt) <= 0) { T[9] = 0.3; const p = fx.anchor(s, 'smoke', (fxRand() * 3) | 0, _p); fx.burst(SPARK, 6, p.x, p.y + 2, p.z, 120, 0.8); }
    for (let i = 0; i < 3; i++) { const a = t * TAU * 0.8 + (i * TAU) / 3; fx.frameQuad(12, s.x + Math.cos(a) * rad * 0.6, rad * 1.2, s.y + Math.sin(a) * rad * 0.6, rad * 0.3, rad * 0.3, 0, YELLOW, 1, GLYPH.star5, 0); }
    const v = fx.view(s.id); if (v && v.pose) v.pose.roll = 0.1;
    if (S.reel <= 0) fx.ring(s.x, s.y, 0, 2 * rad, 0.3, FAC_RING[facOf(s)], 1, 3, 0.05);
  }
}
const JAM_SPARK = pstyle({ c0: '#ffffff', cm: '#e2d2ff', c1: '#c7a6ff', life: 0.3, s0: 5, s1: 2, drag: 2.5, glyph: 'dot-hard', spin: 4 });
const BURN_C = C('#ff8a3d');
function onStatus(fx, ev) {
  const s = ev.ship;
  if (!s || !fx.near(s.x, s.y)) return;
  const rad = s.radius || 20;
  if (ev.on) {   // the moment a status takes hold (or a bubble stage rises): a small pop so the change is noticed
    if (ev.id === 'burn') { fx.burst(FIRE, 10, s.x, rad * 0.4, s.y, 120, 0.6, 0, PI, 0, 0, 1.2); fx.glow(s.x, 6, s.y, 2.2 * rad, BURN_C, 0.6, 0.15); }
    else if (ev.id === 'bubbled') { fx.ring(s.x, s.y, 0.4 * rad, (1 + 0.15 * (ev.stage || 1)) * rad, 0.22, CYAN, 0.8, 5, 0.07); fx.burst(BUBBLE_P, 3 + (ev.stage | 0) * 2, s.x, 8, s.y, 90, 0.5); }
    else if (ev.id === 'stun') fx.star(s.x, rad * 0.9, s.y, 1.6 * rad, YELLOW, 1, 0.12, 14, 0.4);
    else if (ev.id === 'jammed') {
      fx.burst(JAM_SPARK, 10, s.x, rad * 0.5, s.y, 110, 0.4, 0, PI, 0, 0, 1);
      fx.glyphQ(GLYPH['?'], s.x, rad + 12, s.y, 18 + rad * 0.3, JAM_C, 1, 0.6, true, 0, 0, 30 + rad * 0.3, 1);
    }
    return;
  }
  if (ev.id === 'burn') fx.p(STEAM, s.x, rad * 0.5, s.y, 0, 20, 0, 1 + rad / 40);
  else if (ev.id === 'bubbled') { fx.burst(DROPS, 12, s.x, 6, s.y, 150, 0.5, 0, PI, 0, 0, 1.4); fx.ring(s.x, s.y, 0, 32 + rad * 0.6, 0.18, W, 0.9, 4, 0.08); fx.burst(GLITTER, 3, s.x, 8, s.y, 100, 0.5); }
  else if (ev.id === 'stun') fx.burst(STARS, 5, s.x, rad * 0.8, s.y, 140, 0.5);
  else if (ev.id === 'jammed') fx.burst(JAM_SPARK, 6, s.x, rad * 0.5, s.y, 70, 0.4);
}
function onBossPhase(fx, ev) { const s = ev.ship; if (s) stState(fx.rec(s)).reel = 2.5; }

// ---------------------------------------------------------------- telegraphs and the turret aim line (5.13)
const TELE_PINK = C('#ff4df0'), TELE_VIO = C('#b56bff'), TELE_ORANGE = C('#ff8a3d'), TELE_BLUE = C('#7fb8ff'), TELE_CYAN = C('#cfe8ff'), NEUTRAL = C('#ffe27a');
function onTelegraph(fx, ev) {
  const s = ev.ship;
  if (!s) return;
  const r = fx.rec(s), T = r.tele || (r.tele = { kind: '', t: 0, dur: 0, x: 0, y: 0, a: 0 });
  T.kind = ev.kind; T.t = 0; T.dur = ev.dur || 0.5; T.a = ev.a ?? s.a ?? 0;
  const p = fx.player;
  T.x = p ? p.x : ev.x ?? s.x; T.y = p ? p.y : ev.y ?? s.y;   // where the crew is right now (singularity marks it)
  if (!fx.near(s.x, s.y)) return;
  const rad = s.radius || 20;
  if (ev.kind === 'storm') for (let i = 0; i < 4; i++) { const a = (i * TAU) / 4 + fxRand(); fx.bolt(s.x + Math.cos(a) * rad * 0.3, s.y + Math.sin(a) * rad * 0.3, s.x + Math.cos(a + 1) * rad * 0.9, s.y + Math.sin(a + 1) * rad * 0.9, rad * 0.4, T.dur, 2.5, TELE_CYAN, 1, 0.3, 0); }
  if (ev.kind === 'afterburn') { fx.after(0, FN_TELE.pop, s.id); fx.after(0.2, FN_TELE.pop, s.id); }
}
const FN_TELE = {
  pop(fx, id) {
    const s = fx._ship(id); if (!s) return;
    const p = fx.anchor(s, 'engine', 0, _p), rad = s.radius || 20;
    fx.glow(p.x, p.y + 2, p.z, 1.5 * rad, W, 1, 0.1, 1.3);
    fx.ring(p.x, p.z, rad * 0.2, rad * 0.9, 0.35, GREY_W, 0.4, p.y, 0.12);
  },
};
function drawTele(fx, r, s, dt, t) {
  const T = r.tele;
  if (!T || T.t >= T.dur || !T.kind) return;
  T.t += dt;
  const k = Math.min(1, T.t / T.dur), rad = s.radius || 20, a = s.a || 0, c = Math.cos(a), sn = Math.sin(a), hostile = s.team !== 'P';
  const danger = hostile ? RED : TELE_ORANGE;
  switch (T.kind) {
    case 'beam': {
      const p = fx.anchor(s, 'gun', 0, _p), L = 620;
      fx.frameQuad(3, p.x + c * L * 0.5, 3, p.z + sn * L * 0.5, L, 7, a, RED, 0.3, 0, 1, 2.5);
      fx.frameQuad(3, p.x + c * L * 0.5, 3, p.z + sn * L * 0.5, L, 3, a, TELE_PINK, 0.35, 0.3, 1, 2.5);
      fx.frameQuad(0, p.x, p.y + 3, p.z, 8 + 18 * k, 8 + 18 * k, 0, TELE_PINK, 1, 0, 0);
      break;
    }
    case 'storm': {
      const p = fx.anchor(s, 'gun', 0, _p);
      fx.frameQuad(5, p.x + c * 260, -4, p.z + sn * 260, 520, 2 * 520 * Math.sin(0.25), a, danger, 0.08, 0.25, 1, 2.5);
      if (Math.sin(t * 40) > 0) fx.frameQuad(12, p.x, p.y + 6, p.z, 14, 14, 0, GREEN, 1, GLYPH.rune1 + ((t * 10) | 0) % 4, 0);
      break;
    }
    case 'swarm': {
      const p = fx.anchor(s, 'heavy', 0, _p), pl = fx.player;
      fx.frameQuad(0, p.x, p.y + 4, p.z, rad * (0.8 + 0.4 * Math.sin(t * 20)), rad * (0.8 + 0.4 * Math.sin(t * 20)), 0, PINK, 0.9, 0, 0);
      if (pl && !fx.fp) { fx.frameQuad(12, pl.x, (pl.radius || 26) + 20, pl.y, 30, 30, 0, RED, 1, GLYPH.heart, 0); fx.frameQuad(12, pl.x, (pl.radius || 26) + 21, pl.y, 22, 22, 0, PINK, 1, GLYPH.heart, 0); }
      break;
    }
    case 'dragonfire': {
      const p = fx.anchor(s, 'prow', 0, _p), L = 380, g = 8 + 16 * k * (0.8 + 0.2 * Math.sin(t * 30));
      fx.frameQuad(0, p.x, p.y + 3, p.z, g * 2, g * 2, 0, TELE_ORANGE, 1, 0, 0);
      fx.frameQuad(5, p.x + c * L * 0.5, -4, p.z + sn * L * 0.5, L, 2 * L * Math.sin(0.35), a, danger, 0.12 + 0.1 * k, 0.35, 1, 2.5);
      break;
    }
    case 'ram': {   // the prow glow pulses three times, faster each time, over the chevron lane; the wedge itself is fx/tech.js'
      const p = fx.anchor(s, 'prow', 0, _p), pulse = Math.max(0, Math.sin(Math.pow(k, 1.6) * PI * 6));
      fx.frameQuad(0, p.x, p.y + 3, p.z, rad * 2, rad * 2, 0, RED, pulse, 0, 0);
      fx.frameQuad(9, p.x + c * 215, -5, p.z + sn * 215, 430, 2 * rad, a, RED, 0.35, 8, 1, 2.5);
      break;
    }
    case 'singularity': {
      const p = fx.anchor(s, 'heavy', 0, _p);
      fx.frameQuad(10, p.x, p.y + 3, p.z, rad * 2.4 * k + 10, rad * 2.4 * k + 10, t * 4, TELE_VIO, 0.6, 0.6, 0);
      fx.frameQuad(0, p.x, p.y + 4, p.z, rad * 2 * k + 6, rad * 2 * k + 6, 0, TELE_VIO, 0.9, 0, 0);
      fx.frameQuad(8, T.x, fx.fp ? -30 - FPX[0] : -6, T.y, (2 * 360) / 0.85, (2 * 360) / 0.85, t * 0.6, hostile ? RED : TELE_VIO, 0.5, 20, 2, 2.5);
      break;
    }
    case 'boing': fx.frameQuad(8, s.x, -6, s.y, (2 * 300) / 0.85, (2 * 300) / 0.85, t, danger, 0.45, 18, 1, 2.5); break;
    case 'blink': {
      const p = fx.anchor(s, 'drive', 0, _p);
      for (let i = 0; i < 3; i++) { const an = t * 12 + (i * TAU) / 3, d = rad * 1.5 * (1 - k); fx.frameQuad(0, p.x + Math.cos(an) * d, p.y + 4, p.z + Math.sin(an) * d, 10, 10, 0, TELE_BLUE, 1, 0, 0); }
      const v = fx.view(s.id); if (v && v.setFlash) v.setFlash(0.6 * Math.max(0, Math.sin(t * 62.8)));
      break;
    }
    default: break;
  }
}
function aimLine(fx, r, s, dt) {
  if (!s.aimLine) return;
  const ex = exState(r);
  ex.aimHot -= dt;
  ex.aimA += ((ex.aimHot > 0 ? 1 : 0.35) - ex.aimA) * Math.min(1, dt / (ex.aimHot > 0 ? 0.1 : 0.3));
  const p = fx.anchor(s, 'gun', 0, _p), a = s.a || 0, L = s.range || 800, col = s.team === 'E' ? RED : s.team === 'P' ? CAPTURE : NEUTRAL;
  fx.frameQuad(3, p.x + Math.cos(a) * L * 0.5, 3, p.z + Math.sin(a) * L * 0.5, L, 4, a, col, ex.aimA, 0.3, 1, 2.5);
}
function onShotAim(fx, ev) { const s = ev.ship; if (s && s.aimLine) exState(fx.rec(s)).aimHot = 0.3; }
function tickExtras(fx, w, simDt, dt) {
  const R = fx.recs, t = fx.time;
  for (let i = 0; i < R.length; i++) {
    const r = R[i], s = r.ship;
    if (!s || s.alive === false || !fx.near(s.x, s.y)) continue;
    FPX[0] = r.z;
    exhaust(fx, r, s, dt); statuses(fx, r, s, dt, t);   // emitters only advance with dt; frame quads are drawn every frame
    drawTele(fx, r, s, dt, t);
    aimLine(fx, r, s, dt);
  }
  FPX[0] = 0;
}

// ---------------------------------------------------------------- 5.11: pickups, scanning, gates, boarding, alarm, hailing, mines
const SPARK4 = pstyle({ c0: '#ffffff', cm: '#fff3b0', c1: '#ffd34d', life: 0.6, s0: 10, s1: 4, drag: 1.6, glyph: 'spark4', spin: 4 });
const BITS = pstyle({ c0: '#ffffff', c1: '#9ff3ff', life: 0.7, lifeJ: 0, s0: 6, s1: 4, a0: 1, a1: 0.5, drag: 0, sizeJ: 0.3, glyph: 'dot-hard', spin: 2 });
const GATE_P = pstyle({ c0: '#ffffff', cm: '#c8ffd0', c1: '#7dff8a', life: 0.5, s0: 7, s1: 3, drag: 1.6 });
const PUFF_RUN = pstyle({ add: false, c0: '#f4f6ff', c1: '#c8cede', life: 0.6, s0: 10, s1: 24, a0: 0.45, a1: 0, drag: 2, glyph: 'puff', spin: 1 });
const SPIKE_A = C('#5d6270'), SPIKE_B = C('#9aa0ad'), SCAN_C = C('#9ff3ff'), BOARD_C = C('#ffe27a');
const SKINS = ['crate', 'pod', 'barrel', 'gold', 'egg', 'fluff'];
const PICK_C = [C('#ffe27a'), C('#9ff3ff'), C('#8dffa8'), C('#ffd34d'), C('#ffb46b'), C('#ffc4e6')];
const FN5 = {
  // the collected item reaches the ship (propviews zips it there in 0.25 s): a ring on the ship and a few sparkles
  collect(fx, si, x, y) {
    const p = fx.player, px = p ? p.x : x, py = p ? p.y : y;
    if (!fx.near(px, py)) return;
    const c = PICK_C[si] || GOLD, r = p ? p.radius || 26 : 26;
    fx.ring(px, py, 0, 30 + r * 0.5, 0.2, c, 1, 6, 0.08);
    fx.burst(SPARK4, 6, px, 10, py, 90, 0.6, 0, PI, p ? p.vx || 0 : 0, p ? p.vy || 0 : 0, 1, c);
    if (si === 3) fx.burst(COIN, 6, px, 12, py, 120, 0.8, 0, PI, p ? p.vx || 0 : 0, p ? p.vy || 0 : 0);
  },
  // one "(" of the hail: a 60-degree arc that travels toward the planet and widens as it goes (0.6 s)
  wave(fx, x0, y0, x1, y1, pad, back) {
    const dx = x1 - x0, dy = y1 - y0, L = hyp(dx, dy) || 1, a = Math.atan2(dy, dx), go = Math.max(80, L - pad);
    const c = back ? GOLD : SCAN_C, ux = dx / L, uy = dy / L, r0 = back ? 50 : 34;
    const q = fx.qOver.add(fx.fp ? 1 : 2, x0 + ux * (back ? pad * 0.4 : 0), 6, y0 + uy * (back ? pad * 0.4 : 0), r0 * 2.35, r0 * 2.35, r0 * 5.5, r0 * 5.5, a,
      c.r, c.g, c.b, 1, 0, 0.6, fx.fp ? 0.05 : 1 / 6, 1, 2, 1, 0, false);   // along its own flight an arc is a ring
    fx.qOver.setVel(q, ux * go / 0.6, 0, uy * go / 0.6, 0);
  },
  perk(fx, x, y, pr) { fx.ring(x, y, pr, pr * 1.35, 0.4, GOLD, 0.8, 8, 0.03); },
};
const nearestPlanet = (w, x, y) => {
  let best = null, bd = Infinity;
  const P = (w && (w.worlds || w.planets)) || [];
  for (let i = 0; i < P.length; i++) { const d = hyp(P[i].x - x, P[i].y - y) - (P[i].radius || 200); if (d < bd) { bd = d; best = P[i]; } }
  return best;
};
function onPickup(fx, ev) { const si = SKINS.indexOf(ev.skin); fx.after(0.25, FN5.collect, si < 0 ? 0 : si, ev.x || 0, ev.y || 0); }
function onPickupSeen(fx, ev) { if (fx.near(ev.x, ev.y)) fx.burst(SPARK4, 8, ev.x, 10, ev.y, 80, 0.6, 0, PI, 0, 0, 1); }
// a runaway pickup that bolts: a puff of dust and a '!' (propviews squashes and stretches the item itself)
function tickRunaways(fx, w) {
  const P = w && w.props, M = fx.ext.runaway;
  if (!P || !M) return;
  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    if (p.kind !== 'pickup' || !p.runaway) continue;
    const sp = hyp(p.vx || 0, p.vy || 0), st = M.get(p.id);
    if (st === undefined) { M.set(p.id, sp > 80 ? 1 : 0); continue; }
    if (st === 0 && sp > 80) {
      M.set(p.id, 1);
      if (!fx.near(p.x, p.y)) continue;
      fx.burst(PUFF_RUN, 4, p.x, 6, p.y, 50, 0.3, Math.atan2(-(p.vy || 0), -(p.vx || 0)), 0.8);
      fx.glyphQ(GLYPH['!'], p.x, 34, p.y, 16, YELLOW, 1, 0.7, true, 0, 0, 30, 1);
    } else if (st === 1 && sp < 30) M.set(p.id, 0);
  }
  if (M.size > 96) M.clear();
}
// scanning: a thin beam from the crew's ship to the point while scanTick events keep coming; data bits stream home
function onScanTick(fx, ev) { const S = fx.ext.scan; S.last = fx.time; S.x = ev.x; S.y = ev.y; S.prog = ev.prog || 0; S.fixed = 0; }
function onScanDone(fx, ev) {
  fx.ext.scan.last = -9;
  if (!fx.near(ev.x, ev.y)) return;
  fx.ring(ev.x, ev.y, 0, 300, 0.5, SCAN_C, 0.9, 3, 0.03);
  fx.glow(ev.x, 8, ev.y, 120, SCAN_C, 0.8, 0.2);
  fx.burst(SPARK, 20, ev.x, 6, ev.y, 240, 0.6, 0, PI, 0, 0, 1, SCAN_C);
}
function tickScan(fx, dt) {
  const S = fx.ext.scan, p = fx.player;
  if (fx.time - S.last > 0.35 && !(S.fixed && fx.time < S.until)) return;
  const fixed = S.fixed && fx.time < S.until;
  if (!fixed && (!p || p.alive === false)) return;
  if (fixed) S.prog = Math.min(1, S.prog + dt / 1.5);
  const sx = fixed ? S.sx : p.x, sy = fixed ? S.sy : p.y, dx = S.x - sx, dy = S.y - sy, L = hyp(dx, dy);
  if (L < 1 || !fx.near(S.x, S.y)) return;
  const a = Math.atan2(dy, dx), wob = 0.75 + 0.25 * Math.sin(fx.time * 30);
  fx.qOver.frame(4, (sx + S.x) / 2, 5, (sy + S.y) / 2, L, 4, a, SCAN_C.r, SCAN_C.g, SCAN_C.b, 0.8 * wob, 300, 1, 2, 0);
  fx.qOver.frame(0, S.x, 6, S.y, 46 + 20 * S.prog, 46 + 20 * S.prog, 0, SCAN_C.r, SCAN_C.g, SCAN_C.b, 0.7 * wob, 0, 0, 0, 0);
  fx.qOver.frame(0, sx, 10, sy, 24, 24, 0, SCAN_C.r, SCAN_C.g, SCAN_C.b, 0.8, 0, 0, 0, 0);
  S.acc += (6 + 10 * S.prog) * dt * fx.quality;
  while (S.acc >= 1) {
    S.acc -= 1;
    const ox = fxSign() * 22, oy = fxSign() * 22, x0 = S.x + ox, y0 = S.y + oy;
    fx.p(BITS, x0, 6, y0, (sx - x0) / 0.7, 6, (sy - y0) / 0.7, 1);
  }
}
function onGate(fx, ev) {
  if (!fx.near(ev.x, ev.y)) return;
  const p = fx.player, a = p ? p.a || 0 : 0;
  fx.burst(GATE_P, 12, ev.x, 6, ev.y, 320, 0.3, a, 0.4, p ? (p.vx || 0) * 0.5 : 0, p ? (p.vy || 0) * 0.5 : 0, 1.2);
}
// boarding: a dashed tube grows from the crew's ship to the target with prog; three motes shuffle along it
function boardTarget(w, p) {
  let best = null, bd = 600;
  const L = (w && w.ships) || [];
  for (let i = 0; i < L.length; i++) {
    const s = L[i];
    if (s === p || s.alive === false || s.isPlayer) continue;
    const d = hyp(s.x - p.x, s.y - p.y) - (s.disabled || s.yielded ? 400 : 0);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}
function onBoardTick(fx, ev) {
  const B = fx.ext.board;
  B.last = fx.time; B.prog = Math.max(0, Math.min(1, ev.prog || 0)); B.fixed = 0;
  B.ship = ev.ship && typeof ev.ship === 'object' ? ev.ship : null;   // the mark (objectives.js names it)
}
function onBoarded(fx, ev) {
  const B = fx.ext.board, s = ev.ship && typeof ev.ship === 'object' ? ev.ship : fx.player && boardTarget(fx.w, fx.player);
  B.last = -9; B.fixed = 0; B.ship = null;
  if (!s || !fx.near(s.x, s.y)) return;
  fx.burst(STARS, 10, s.x, 12, s.y, 140, 0.6, 0, PI, 0, 0, 1.2);
  fx.ring(s.x, s.y, 0, 60 + (s.radius || 20) * 0.5, 0.3, BOARD_C, 1, 6, 0.08);
}
function tickBoard(fx, w) {
  const B = fx.ext.board, fixed = B.fixed && fx.time < B.until;
  if (!fixed && fx.time - B.last > 0.35) return;
  let sx, sy, tx, ty, r0 = 0, r1 = 0, tz = 0;   // tz: how steeply the tube climbs (3D mode)
  if (fixed) { B.prog = Math.min(1, (fx.time - B.t0) / 1.4); sx = B.sx; sy = B.sy; tx = B.tx; ty = B.ty; }
  else {
    const p = fx.player, m = B.ship, t = p && (m && m.alive !== false ? m : boardTarget(w, p));
    if (!t) return;
    sx = p.x; sy = p.y; tx = t.x; ty = t.y; r0 = (p.radius || 26) * 0.6; r1 = (t.radius || 20) * 0.6;
    if (fx.fp) tz = (t.z || 0) / Math.max(40, hyp(tx - sx, ty - sy));
  }
  const dx = tx - sx, dy = ty - sy, D = hyp(dx, dy);
  if (D < 1 || !fx.near(sx, sy)) return;
  const ux = dx / D, uy = dy / D, a = Math.atan2(dy, dx), L = Math.max(0, D - r0 - r1) * B.prog, off = (fx.time * 40) % 24;
  for (let d = off - 24; d < L; d += 24) {   // marching dashes, 14 u long with 10 u gaps
    const d0 = Math.max(0, d), d1 = Math.min(L, d + 14);
    if (d1 - d0 < 2) continue;
    const m = r0 + (d0 + d1) / 2;
    fx.qOver.frame(3, sx + ux * m, 3 + tz * m, sy + uy * m, d1 - d0, 6, a, BOARD_C.r, BOARD_C.g, BOARD_C.b, 0.9, 0.3, 1, 2, 0, tz);
  }
  for (let i = 0; i < 3; i++) {
    const f = r0 + ((fx.time * 0.7 + i / 3) % 1) * L;
    fx.qOver.frame(0, sx + ux * f, 6 + tz * f, sy + uy * f, 14, 14, 0, 1, 1, 1, 0.9, 0, 0, 0, 0);
  }
  fx.qOver.frame(0, sx + ux * (r0 + L), 5 + tz * (r0 + L), sy + uy * (r0 + L), 22, 22, 0, BOARD_C.r, BOARD_C.g, BOARD_C.b, 0.8, 0, 0, 0, 0);
}
// the stealth alarm: every sentry ship (propviews does the sentry turrets) throws a red ring and a '!'
function onAlarm(fx) {
  const L = (fx.w && fx.w.ships) || [];
  for (let i = 0; i < L.length; i++) {
    const s = L[i];
    if (!s.sentry || s.type === 'turret' || s.alive === false || !fx.near(s.x, s.y)) continue;
    if (fx.fp) FPX[0] = s.z || 0;
    alarmAt(fx, s.x, s.y, s.radius || 20);
  }
}
function alarmAt(fx, x, y, r) {
  fx.ring(x, y, 0, 300, 0.4, RED, 0.9, 4, 0.04);
  fx.glyphQ(GLYPH['!'], x, r + 24, y, 20 + r * 0.3, RED, 1, 0.8, true, 0, 0, 34 + r * 0.3, 1);
}
// hailing (ui 'hail'): three "(((" arcs travel from the crew's ship to the planet, and the planet answers with one
function onUi(fx, ev) {
  if (ev.name !== 'hail') return;
  const p = fx.player, w = fx.w;
  if (!p) return;
  const pl = (w && w.nearPlanet) || nearestPlanet(w, p.x, p.y);
  if (pl) hail(fx, p.x, p.y, pl.x, pl.y, pl.radius || 200);
}
function hail(fx, x0, y0, x1, y1, pr) {
  for (let i = 0; i < 3; i++) fx.after(i * 0.15, FN5.wave, x0, y0, x1, y1, pr, 0);
  fx.after(0.7, FN5.perk, x1, y1, pr);
  fx.after(0.75, FN5.wave, x1, y1, x0, y0, pr, 1);
}
// a mission mine blows: an S explosion without debris, plus six spikes (5.11); keg-or-mine screen row of 5.14
function onMineBoom(fx, ev) {
  const x = ev.x, y = ev.y, near = fx.nearness(x, y);
  if (near > 0) { fx.screen.shake(2 * near, 24); if (near > 0.84) fx.screen.flash('#ff8a3d', 0.15); if (near > 0.5) fx.screen.rumble(null, 0.7 * near, 200); }
  if (!fx.near(x, y)) return;
  explode(fx, 'S', x, y, 24, 'adv', false, true);
  fx.debrisBurst(6, x, y, 240, 3, 5, 2.4, SPIKE_A, SPIKE_B, 2);
}
// DISABLED (a capture mark) or yielded: the white flag pops up (statuses draws it) with a mint ring
function onGiveUp(fx, ev) {
  const s = ev.ship && typeof ev.ship === 'object' ? ev.ship : null;
  if (!s || !fx.near(s.x, s.y)) return;
  const r = s.radius || 20;
  fx.ring(s.x, s.y, 0, 1.8 * r, 0.6, CAPTURE, 1, 4, 0.06);
  fx.star(s.x, r * 1.4, s.y, r * 1.5, W, 1, 0.15, 14, 0.3);
  fx.burst(GLITTER, 6, s.x, r, s.y, 80, 0.6);
}
function confetti(fx, x, y, r) {
  for (let i = 0, n = Math.round(40 * fx.quality); i < n; i++) { const a = fxRand() * TAU, sp = fxRange(80, 260); fx.p(CONFETTI, x, 20, y, Math.cos(a) * sp, fxRange(20, 90), Math.sin(a) * sp, 1.2, PASTEL[i % 6]); }
  fx.star(x, 24, y, 4 * r, W, 1, 0.15, 16, 0);
  fx.ring(x, y, 0, 3 * r, 0.4, GOLD, 0.9, 6, 0.05);
}
function onFx(fx, ev) { if (ev.name === 'confetti') { const p = fx.player; if (p && fx.near(p.x, p.y)) confetti(fx, p.x, p.y, p.radius || 26); } }
function onPledge(fx) { const p = fx.player; if (p && fx.near(p.x, p.y)) confetti(fx, p.x, p.y, p.radius || 26); }
function tickMissions(fx, w, simDt, dt) { tickScan(fx, dt); tickBoard(fx, w); if (w) tickRunaways(fx, w); }

// ---------------------------------------------------------------- the sun (60 2.6): heat on the crew's ship, the flare ring
// Inside SUN.heatR the crew's ship glows orange and sheds embers straight away from the sun (10 to 40 a second by
// closeness). On `flare` a ring runs out from the sun (bodies.js draws it, 0 -> 2,200 u over 1.2 s); every ship it
// passes flashes on its sun-facing side for 0.2 s.
const HEAT_EMBER = pstyle({ c0: '#fff0b0', cm: '#ffb347', c1: '#ff5a1f', life: 0.5, s0: 6, s1: 2.5, drag: 0.3, glyph: 'ember', spin: 3, low: true });
const HEAT_C = C('#ff8a3d'), FLARE_C = C('#ffd27a');
function onFlare(fx) { const f = fx.ext.flare; if (f) { f.t = 0; f.r = 0; } }
function tickSun(fx, w, simDt, dt) {
  const sun = w && w.sun;
  if (!sun) return;
  const sx = sun.x || 0, sy = sun.y || 0, R = sun.radius || SUN.radius, heatR = sun.heatR || SUN.heatR;
  const p = fx.player, H = fx.ext.heat;
  if (p && p.alive !== false && H) {
    const d = hyp(p.x - sx, p.y - sy);
    if (d < heatR && d > 1) {
      const k = Math.min(1, Math.max(0, 1 - (d - R) / (heatR - R))), r = p.radius || 20, ux = (p.x - sx) / d, uy = (p.y - sy) / d;
      fx.frameQuad(0, p.x, 2, p.y, 5.2 * r, 5.2 * r, 0, HEAT_C, 0.5 * k * (0.85 + 0.15 * Math.sin(fx.time * 9)), 0, 0);
      H.acc += (10 + 30 * k) * dt * fx.quality;
      while (H.acc >= 1) {
        H.acc -= 1;
        const a = fxRand() * TAU, o = r * 0.6 * fxRand();
        fx.p(HEAT_EMBER, p.x + Math.cos(a) * o, 4 + 6 * fxRand(), p.y + Math.sin(a) * o, ux * 160 + (p.vx || 0) + fxSign() * 25, 8, uy * 160 + (p.vy || 0) + fxSign() * 25);
      }
    } else H.acc = 0;
  }
  const F = fx.ext.flare;
  if (!F || F.t < 0) return;
  F.t += dt;
  const r0 = F.r, r1 = (F.r = 2200 * Math.min(1, F.t / 1.2));
  if (r1 > r0) {
    const L = w.ships;
    for (let i = 0; i < L.length; i++) {
      const s = L[i];
      if (s.alive === false || !fx.near(s.x, s.y)) continue;
      const d = hyp(s.x - sx, s.y - sy);
      if (d <= r0 || d > r1 || d < 1) continue;
      const rad = s.radius || 20, o = 0.5 * rad / d;
      fx.glow(s.x - (s.x - sx) * o, 6, s.y - (s.y - sy) * o, 4 * rad, FLARE_C, 0.75, 0.2, 1.1);
    }
  }
  if (F.t > 1.2) F.t = -1;
}

// ---------------------------------------------------------------- install
const FAC_LIST = ['men', 'plush', 'fantasy', 'pirates'];
export function install(reg0) {
  const reg = Object.create(reg0);   // the same hooks, but recipe ids are also listed in WORLD_FX_IDS
  reg.recipe = (id, fn) => { if (!WORLD_FX_IDS.includes(id)) WORLD_FX_IDS.push(id); reg0.recipe(id, fn); };
  reg.init((fx) => {
    fx.ext.pods = new Pods(fx);
    fx.ext.deaths = new Deaths();
    const st = []; for (let i = 0; i < 12; i++) st.push({ s: null, f: 0, v: 0, t: 0 });
    fx.ext.staged = st; st.clear = () => { for (const e of st) e.s = null; };
    const inc = []; for (let i = 0; i < 6; i++) inc.push({ x: 0, y: 0, until: -1 });
    fx.ext.incoming = inc; inc.clear = () => { for (const e of inc) e.until = -1; };
    fx.ext.heat = { acc: 0, clear() { this.acc = 0; } };
    fx.ext.flare = { t: -1, r: 0, clear() { this.t = -1; } };
    fx.ext.scan = { last: -9, x: 0, y: 0, prog: 0, acc: 0, fixed: 0, until: 0, sx: 0, sy: 0, clear() { this.last = -9; this.fixed = 0; } };
    fx.ext.board = { last: -9, prog: 0, fixed: 0, until: 0, t0: 0, sx: 0, sy: 0, tx: 0, ty: 0, ship: null, clear() { this.last = -9; this.fixed = 0; this.ship = null; } };
    fx.ext.runaway = new Map();
  });
  reg.on('pickup', onPickup);
  reg.on('pickupSeen', onPickupSeen);
  reg.on('scanTick', onScanTick);
  reg.on('scanDone', onScanDone);
  reg.on('gate', onGate);
  reg.on('boardTick', onBoardTick);
  reg.on('boarded', onBoarded);
  reg.on('alarm', onAlarm);
  reg.on('ui', onUi);
  reg.on('mineBoom', onMineBoom);
  reg.on('disabled', onGiveUp);
  reg.on('yield', onGiveUp);
  reg.on('fx', onFx);
  reg.on('pledge', onPledge);
  reg.tick(tickMissions);
  reg.tick(tickStaged);
  reg.on('flare', onFlare);
  reg.tick(tickSun);
  reg.on('boom', onBoom);
  reg.on('hit', onHit);
  reg.on('shield', onShield);
  reg.on('arcDown', onArcDown);
  reg.on('arcUp', onArcUp);
  reg.on('focus', onFocus);
  reg.on('shieldPop', onShieldPop);
  reg.on('station', onStation);
  reg.on('collision', onCollision);
  reg.on('crash', onCrash);
  reg.on('spark', onSpark);
  reg.on('ram', onRam);
  reg.on('bonk', onBonk);
  reg.on('warp', onWarp);
  reg.on('respawn', onRespawn);
  reg.on('convoySafe', onConvoySafe);
  reg.on('incoming', onIncoming);
  reg.on('lastStand', onLastStand);
  reg.on('text', onText);
  reg.on('status', onStatus);
  reg.on('bossPhase', onBossPhase);
  reg.on('telegraph', onTelegraph);
  reg.on('shot', onShotAim);
  reg.tick(tickShips);
  reg.tick(tickExtras);
  reg.tick(tickPose);

  // play() recipes: o = { x, y, a, r, faction, ship, player }
  const X = (o) => (o.ship ? o.ship.x : o.x || 0), Y = (o) => (o.ship ? o.ship.y : o.y || 0), Rr = (o) => (o.ship && o.ship.radius) || o.r || 26;
  const crewScreen = (fx, o, fn) => { if (o.player) fn(fx.screen); };
  for (const t of ['XS', 'S', 'M', 'L']) {
    reg.recipe(`boom.${t}`, (fx, o) => explode(fx, t, X(o), Y(o), Rr(o), o.faction || 'adv', !!o.player));
    if (t !== 'XS') for (const f of FAC_LIST) reg.recipe(`boom.${t}.${f}`, (fx, o) => explode(fx, t, X(o), Y(o), Rr(o), f, false));
  }
  reg.recipe('boom.deathM', (fx, o) => onBoom(fx, { x: X(o), y: Y(o), ship: o.ship || { id: -1, x: X(o), y: Y(o), a: o.a || 0, radius: Rr(o), type: 'frigate', faction: o.faction || 'men' } }));
  reg.recipe('boom.deathL', (fx, o) => onBoom(fx, { x: X(o), y: Y(o), ship: o.ship || { id: -1, x: X(o), y: Y(o), a: o.a || 0, radius: Rr(o), type: 'flagship', faction: o.faction || 'pirates' } }));
  reg.recipe('boom.crew', (fx, o) => onBoom(fx, { x: X(o), y: Y(o), player: true, ship: { id: -1, x: X(o), y: Y(o), radius: Rr(o), cls: 1, isPlayer: true } }));
  reg.recipe('boom.disint', (fx, o) => onBoom(fx, { x: X(o), y: Y(o), why: 'disint', ship: o.ship || { id: -1, x: X(o), y: Y(o), radius: Rr(o), type: 'fighter', faction: o.faction || 'plush' } }));
  reg.recipe('boom.bounty', (fx, o) => { const p = fx.player || o.target; if (p) coins(fx, X(o), Y(o), p); });
  reg.recipe('hit.hull', (fx, o) => { hullHit(fx, X(o) + (o.dx || 0), Y(o) + (o.dy || 0), o.dmg ?? 8, false); crewScreen(fx, o, (S) => { S.shake(4 + 0.6 * (o.dmg ?? 8), 26); S.rumble(null, 0.5, 120); }); });
  reg.recipe('hit.big', (fx, o) => hullHit(fx, X(o) + (o.dx || 0), Y(o) + (o.dy || 0), 30, false));
  reg.recipe('hit.plate', (fx, o) => hullHit(fx, X(o) + (o.dx || 0), Y(o) + (o.dy || 0), o.dmg ?? 10, true));
  const shieldAt = (fx, o, arc, barrier) => {
    const s = o.ship;
    if (!s) return;
    const fa = (s.a || 0) + (arc === 'aft' ? PI : 0) + (o.off || 0), d = (s.radius || 26) * 1.2;
    shieldHit(fx, s, arc, s.x + Math.cos(fa) * d, s.y + Math.sin(fa) * d, o.amount ?? 12, barrier);
  };
  reg.recipe('shield.ripple', (fx, o) => shieldAt(fx, o, o.arc || 'fore', false));
  reg.recipe('shield.rippleAft', (fx, o) => shieldAt(fx, o, 'aft', false));
  reg.recipe('shield.barrier', (fx, o) => shieldAt(fx, o, 'fore', true));
  reg.recipe('shield.arcDown', (fx, o) => { if (o.ship) arcDown(fx, o.ship, o.arc || 'fore'); crewScreen(fx, o, (S) => { S.shake(6); S.flash('#6fd3ff', 0.12); S.panelGlow('eng', '#ff9a7a'); }); });
  reg.recipe('shield.arcUp', (fx, o) => { if (o.ship) fx.shields.arcUp(fx.shieldState(o.ship), o.arc || 'fore'); });
  reg.recipe('shield.focus', (fx, o) => { if (o.ship) fx.shields.focus(fx.shieldState(o.ship), o.toFore !== false); });
  for (const id of ['helm', 'engine', 'reactor', 'guns', 'heavy']) {
    reg.recipe(`station.${id}`, (fx, o) => { const s = o.ship; if (!s) return; const st = (s.stations || []).find((q) => q.id === id) || { id, lx: 0, ly: 0 }; stationMoment(fx, s, st, true); });
  }
  reg.recipe('station.online', (fx, o) => { const s = o.ship; if (!s) return; const st = (s.stations || [])[0] || { id: 'helm', lx: 0, ly: 0 }; stationMoment(fx, s, st, false); });
  reg.recipe('collision.light', (fx, o) => { collision(fx, X(o), Y(o), true, false, o.ship, o.other); crewScreen(fx, o, (S) => { S.shake(5); S.kick(3, 0); S.panelGlow('helm', '#ffb347'); }); });
  reg.recipe('collision.hard', (fx, o) => { collision(fx, X(o), Y(o), false, false, o.ship, o.other); crewScreen(fx, o, (S) => { S.shake(14); S.kick(6, 0); S.panelGlow('helm', '#ffb347'); }); });
  reg.recipe('collision.boing', (fx, o) => collision(fx, X(o), Y(o), true, true, o.ship, o.other));
  reg.recipe('crash.rock', (fx, o) => crash(fx, X(o), Y(o), 2, null, !!o.hard));
  reg.recipe('crash.planet', (fx, o) => crash(fx, X(o), Y(o), 1, { color: o.color || '#ffc4e6' }, !!o.hard));
  reg.recipe('spark', (fx, o) => fx.burst(SPARK, 5, X(o), 4, Y(o), 60, 0.5, 0, PI, 0, 0, 1, YELLOW));
  reg.recipe('ram.hit', (fx, o) => { ram(fx, X(o), Y(o), o.a || 0, Rr(o), o.ship); crewScreen(fx, o, (S) => { S.hitStop(70); S.shake(26); S.kick(Math.cos(o.a || 0) * 14, Math.sin(o.a || 0) * 14); S.flash('#ffffff', 0.3); S.panelGlow('helm', '#ffffff'); }); });
  reg.recipe('bonk', (fx, o) => onBonk(fx, { x: X(o), y: Y(o) }));
  reg.recipe('warp.depart', (fx, o) => depart(fx, X(o), Y(o), o.a || 0, Rr(o), 1));
  reg.recipe('warp.arrive', (fx, o) => arrive(fx, X(o), Y(o), o.a || 0, Rr(o), 1, o.ship ? o.ship.id : -1));
  reg.recipe('warp.leave', (fx, o) => depart(fx, X(o), Y(o), o.a || 0, Rr(o), 0.6));
  reg.recipe('warp', (fx, o) => {
    const a = o.a || 0, x = X(o), y = Y(o), L = o.dist || 500;
    depart(fx, x - Math.cos(a) * L, y - Math.sin(a) * L, a, Rr(o), 1); arrive(fx, x, y, a, Rr(o), 1, o.ship ? o.ship.id : -1);
    fx.screen.flash('#d8c8ff', 0.85, true); fx.screen.speedLines(0.4);
  });
  reg.recipe('incoming', (fx, o) => onIncoming(fx, { x: X(o), y: Y(o), secs: o.secs || 2 }));
  reg.recipe('lastStand', (fx, o) => { lastStand(fx, X(o), Y(o), Rr(o)); crewScreen(fx, o, (S) => { S.shake(12); S.flash('#ffffff', 0.3); }); });
  const setHp = (f) => (fx, o) => { if (o.ship) o.ship.hp = o.ship.maxHp * f; };
  reg.recipe('damage.light', setHp(0.6));
  reg.recipe('damage.heavy', setHp(0.3));
  reg.recipe('damage.critical', setHp(0.12));
  reg.recipe('damage.none', setHp(1));
  // wave 2: collisions vs the ram, statuses and states (staged on o.ship for a moment), telegraphs, 5.11
  reg.recipe('collision.sideswipe', (fx, o) => { const s = o.ship || standIn(o); sideSwipe(fx, s, X(o) + (o.dx || 0), Y(o) + (o.dy || 0)); });
  reg.recipe('crash.boing', (fx, o) => collision(fx, X(o), Y(o), true, true, o.ship, null));
  const ST = [['status.burn', 0, 2.5], ['status.bubbled', 1, 2.2], ['status.trapped', 1, 2.2], ['status.stun', 2, 1.6], ['status.jammed', 3, 2.2],
    ['state.invuln', 4, 1.4], ['state.flung', 5, 1.6], ['state.disabled', 6, 2.6], ['state.asleep', 7, 2.4], ['state.glitter', 8, 2.2], ['state.yield', 9, 2.6]];
  for (const [id, f, dur] of ST) reg.recipe(id, (fx, o) => {
    const s = o.ship;
    if (!s) return;
    const v = id === 'status.bubbled' ? 2 : id === 'status.trapped' ? 3 : SF_KIND[f] === 0 ? dur : 1;
    stageField(fx, s, f, v, dur);
    if (f < 4) onStatus(fx, { ship: s, id: SF_STATUS[f], on: true, stage: v });
    if (f === 6 || f === 9) onGiveUp(fx, { ship: s });
    if (f === 0 || f === 2 || f === 3 || (f === 1 && v < 3)) fx.after(dur, FN_ST.end, s.id, f);
  });
  reg.recipe('reel', (fx, o) => { if (o.ship) onBossPhase(fx, { ship: o.ship, phase: 2 }); });
  for (const [kind, dur] of [['beam', 0.4], ['storm', 0.35], ['swarm', 0.5], ['dragonfire', 0.7], ['ram', 1.0], ['singularity', 1.0], ['boing', 0.5], ['blink', 0.3], ['afterburn', 0.4]]) {
    reg.recipe(`tele.${kind}`, (fx, o) => { const s = o.ship; if (s) onTelegraph(fx, { ship: s, kind, dur, x: s.x, y: s.y, a: s.a }); });
  }
  reg.recipe('pickup.collect', (fx, o) => { const si = SKINS.indexOf(o.skin || 'gold'); FN5.collect(fx, si < 0 ? 3 : si, X(o), Y(o)); });
  reg.recipe('pickup.seen', (fx, o) => { fx.ring(X(o), Y(o), 60, 0, 0.3, W, 0.8, 4, 0.06); onPickupSeen(fx, { x: X(o), y: Y(o) }); });
  reg.recipe('pickup.bolt', (fx, o) => { fx.burst(PUFF_RUN, 4, X(o), 6, Y(o), 50, 0.3, (o.a || 0) + PI, 0.8); fx.glyphQ(GLYPH['!'], X(o), 34, Y(o), 16, YELLOW, 1, 0.7, true, 0, 0, 30, 1); });
  reg.recipe('scan', (fx, o) => {
    const S = fx.ext.scan;
    S.fixed = 1; S.until = fx.time + 1.6; S.x = X(o); S.y = Y(o); S.sx = X(o) - 280; S.sy = Y(o) + 70; S.prog = 0;
    fx.after(1.6, FN_ST.scanDone, X(o), Y(o));
  });
  reg.recipe('scan.done', (fx, o) => onScanDone(fx, { x: X(o), y: Y(o) }));
  reg.recipe('gate', (fx, o) => onGate(fx, { x: X(o), y: Y(o) }));
  reg.recipe('board', (fx, o) => {
    const B = fx.ext.board;
    B.fixed = 1; B.t0 = fx.time; B.until = fx.time + 1.6; B.sx = X(o) - 220; B.sy = Y(o) + 20; B.tx = X(o) + 40; B.ty = Y(o) - 10;
    fx.after(1.6, FN_ST.boarded, X(o) + 40, Y(o) - 10);
  });
  reg.recipe('boarded', (fx, o) => { fx.burst(STARS, 10, X(o), 12, Y(o), 140, 0.6, 0, PI, 0, 0, 1.2); fx.ring(X(o), Y(o), 0, 70, 0.3, BOARD_C, 1, 6, 0.08); });
  reg.recipe('alarm', (fx, o) => alarmAt(fx, X(o), Y(o), Rr(o)));
  reg.recipe('hail', (fx, o) => hail(fx, X(o) - 360, Y(o) + 110, X(o) + 180, Y(o) - 50, o.pr || 140));
  reg.recipe('mine.boom', (fx, o) => onMineBoom(fx, { x: X(o), y: Y(o), r: 150, chain: 1 }));
  reg.recipe('disabled', (fx, o) => { if (o.ship) { stageField(fx, o.ship, 6, 1, 2.6); onGiveUp(fx, { ship: o.ship }); } });
  reg.recipe('confetti', (fx, o) => confetti(fx, X(o), Y(o), Rr(o)));
}

// staged ship fields for play(): a dummy ship wears a status or state for `dur` seconds, then it is taken off again
// (timers count down, flags and stages are held). Only play() writes these, and only on the ship it was handed.
const SF = ['burnT', 'bubStage', 'stunT', 'jamT', 'invuln', 'flungT', 'disabled', 'asleep', 'glitter', 'yielded'];
const SF_KIND = [0, 1, 0, 0, 0, 0, 2, 2, 2, 2];   // 0 timer, 1 held number, 2 flag
const SF_STATUS = ['burn', 'bubbled', 'stun', 'jammed'];
function stageField(fx, s, f, v, dur) {
  const L = fx.ext.staged;
  let e = null;
  for (let i = 0; i < L.length; i++) if (L[i].s === s && L[i].f === f) { e = L[i]; break; }
  if (!e) for (let i = 0; i < L.length; i++) if (!L[i].s) { e = L[i]; break; }
  if (!e) return;
  e.s = s; e.f = f; e.v = v; e.t = dur;
  s[SF[f]] = SF_KIND[f] === 2 ? true : v;
}
function tickStaged(fx, w, simDt, dt) {
  const L = fx.ext.staged;
  for (let i = 0; i < L.length; i++) {
    const e = L[i];
    if (!e.s) continue;
    e.t -= dt;
    const k = SF_KIND[e.f];
    if (e.t <= 0) { e.s[SF[e.f]] = k === 2 ? false : 0; e.s = null; }
    else if (k === 0) e.s[SF[e.f]] = e.t;
  }
}
const FN_ST = {
  end(fx, id, f) { const s = fx._ship(id); if (s) onStatus(fx, { ship: s, id: SF_STATUS[f], on: false }); },
  scanDone(fx, x, y) { onScanDone(fx, { x, y }); },
  boarded(fx, x, y) { fx.burst(STARS, 10, x, 12, y, 140, 0.6, 0, PI, 0, 0, 1.2); fx.ring(x, y, 0, 70, 0.3, BOARD_C, 1, 6, 0.08); },
};
const _sw = { x: 0, y: 0, a: 0, vx: 0, vy: 0, radius: 26 };
function standIn(o) { _sw.x = o.x || 0; _sw.y = o.y || 0; _sw.a = o.a || 0; _sw.vx = Math.cos(_sw.a) * 400; _sw.vy = Math.sin(_sw.a) * 400; _sw.radius = o.r || 26; return _sw; }
export const WORLD_FX_IDS = [];
