// Weapon effects (60 5.2, 5.3, with their 5.14 screen rows): every main-gun and heavy-weapon beat, and the meshes and
// frame quads for everything those weapons put in the world lists (bolts, pellets, beams, bubbles, rockets, torpedoes,
// wells, kegs, mines, flames). Each item has its own shape, motion, colour and sound cue:
//   plasma      cyan capsule bolts with a comet tail, a star at the muzzle (faction-coloured for AI; red rim when hostile)
//   disint      a magenta helix beam that fattens and bleaches as it heats, melting droplets and hull-coloured flecks
//   bubble      big wobbling soap bubbles with a hue-cycling rim (instanced, own shader), foam and pastel pops
//   storm       three-layer zigzag lightning that hops ship to ship, runes at the emitter, skittering arcs on victims
//   scrap       a smoky wedge blast of tumbling cutlery with hot tracers that cool with distance (the sim's falloff)
//   singularity a dark orb with orbiting motes, then a black well with swirls, spiralling streaks and a FWOOMP
//   swarm       pastel toy rockets (instanced) wiggling on heart trails and ribbons, popping in confetti
//   dragonfire  a sweeping fire cone with emerald tips, a flickering footprint wedge, smoke and embers
//   kegs        rolling wooden barrels (instanced) with team bands and lit fuses; fiery black-smoke booms that chain
//   mines       upright spiky iron barrels with a blinking red eye (60 7.3, 5.11)
//
// Exports
//   install(reg)            registers everything through fx/index.js's hooks: event handlers, per-frame ticks, the
//                           world-list drawers (shots, beams, bubbles, rockets, torps, wells, kegs, flames; these
//                           replace index.js's stand-ins) and one play() recipe per beat. Wiring code calls
//                           registerFx(await import('./fx/weapons.js')) or a static import + registerFx(mod).
//                           It also removes index.js's stand-in muzzle flash (DEFAULTS.shot).
//   WEAPON_FX_IDS           every id this module registers, `<tech>.<beat>` (plasma.muzzle, disint.heat, kegs.chain ...)
//   SOUND_OF                { id: sfx name } for the gallery's sound=1 (60 6.11); 'loop:<name>' marks a loop
//   setCalloutSink(fn)      comic callouts (60 5.1: POP!, ZAP!, KA-BLAM!, FWOOMP!, CUDDLED!, BA-BA-BOOM!), only for
//                           moments the crew caused, go through FxLayer.callout (index.js: one per 0.8 s, to its
//                           opts.onCallout). fn(str, x, y, colour) also hears the ones the layer let through (sim
//                           coordinates, CSS hex), so wire one or the other (the wiring uses onCallout); on a layer
//                           without .callout this sink is the only route and keeps the 0.8 s rule itself.
// Shared with world.js: the mine blast (mineBoom, 5.11, and its play() id mine.boom) and generic hull sparks and shield ripples are world.js's; the
// rocket that hits a smokescreen decoy (decoyHit) is tech.js's. This module adds only the item-specific layers on top.
//
// play(id, opts) staging (gallery `fx` mode, dev pages): opts { x, y (the cell), ship (the firer, optional), target
// (a ship to aim at, optional), player (crew-caused, default true), mk (1..3), a (aim) }. Beats that live in a world
// list are staged with short-lived demo entries drawn by the same drawers, and they raise the same events the sim
// would (hit, shield, bubblePop, implode, kegBoom ...) through fx.event, so world.js's sparks and ripples join in.
//
// Per frame nobody calls this module: FxLayer.sync runs its tick, then the list drawers. Hot paths allocate no objects
// and pass no doubles across calls (V8 boxes those): frame quads are written into one scratch row and copied into each
// batch's frame buffer (put(Q)), instance poses go through IP, ribbon heads through RH, random draws through FXR,
// particle spawns through PE (FxLayer.pe), and per-entity state lives in typed arrays found through WeakMaps (set once
// per entity). Measured on a busy fight (120 shots, 30 rockets, 20 bubbles, beams, a well, a flame, 12 kegs and mines):
// about 0.3 KB a frame here, plus about 0.9 KB that Particles.emit boxes for the spawns (pools.js). Events may
// allocate (they are per shot or moment).
// 3D mode (fx.fp, 91): every entry is drawn at its own height. A drawer sets pools.js' FPX[0] so that the classic heights
// below (3 for a bolt, 5 for a rocket) become the entry's z, and FPX[1] = KEEP, which put(Q) stamps on every quad: shots and
// beams are never left out around the crew's own ship. Long quads carry a pitch in F[15]. Bolts have their own figure
// (drawShot3): the crew's run from under the eye to the crosshair, enemy ones grow a red lamp that is never smaller than
// about two degrees, so what is coming at the glass can be read. Flames are a round cone of puffs along f.pitch.
// Reads from the sim (never writes): the lists of 90 3.4, w.ships (x, y, a, radius, team, alive, shCap, shFore,
// shAft, ctl.fire, tech.gun, burnT), w.player, w.t.
import * as THREE from '../../../vendor/three.module.min.js';
import { ToonLit, markRange } from '../light.js';
import { FACTIONS } from '../../sim/data.js';
import { TECH, techMk } from '../../sim/techdata.js';
import { shipColors, modelIdFor } from '../shipdata.js';
import { pstyle, qstyle, fxRand, fxRandN, FXR, fxRange, fxSign, hyp, bakeInked, GLYPH, SHAPE, FPX, KEEP } from './pools.js';
import { DEFAULTS, PE } from './index.js';
import { explode, RH, ribHead, markH } from './world.js';

const TAU = Math.PI * 2, PI = Math.PI;
const C = (h) => new THREE.Color(h);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrapA = (a) => { a %= TAU; return a > PI ? a - TAU : a < -PI ? a + TAU : a; };
const MKS = [1, 1, 1.12, 1.25], MKN = [1, 1, 1.25, 1.5];
const mks = (mk) => MKS[mk | 0] || 1;
const mkn = (mk) => MKN[mk | 0] || 1;
const hostileOf = (e) => e.team !== 'P' && !e.player;
const BUB_LIFE = TECH.bubble.life, SCRAP_FULL = TECH.scrap.fullR;

// ---------------------------------------------------------------- colours (linear, made once)
const W = C('#ffffff'), RED = C('#ff3b2e'), PLASMA = C('#59f0ff'), DIS = C('#ff4df0'), DIS_HALO = C('#8a2bff');
const MOLTEN = C('#ffb46b'), DIS_CORE = C('#ffd6fb');
const STORM_IN = C('#cfe8ff'), STORM_HALO = C('#8f7bff'), RUNE = C('#7dff8a'), STORM_H_IN = C('#ffc8c0'), STORM_H_HALO = C('#ff3b2e');
const SCRAP_HOT = C('#ff8a3d'), SCRAP_WHITE = C('#fff3b0'), SCRAP_FLASH = C('#ffb347'), STEEL = C('#c3c9d6'), STEEL_D = C('#a9b1c6'), IRON = C('#5a5f6e');
const SMOKE_C = C('#3a3c48'), TORP = C('#b56bff'), BLACK = C('#05040a'), PINK = C('#ff9fe0'), PINK_W = C('#ffd6f0'), BUB_RIM = C('#9fe8ff');
const FIRE_GOLD = C('#ffb02e'), FIRE_W = C('#ff8a2a'), FIRE_Y = C('#fff3a0'), EMERALD = C('#5dff7a'), WOOD = C('#8a5a2b'), WOOD_D = C('#6b4226');
const GOLD = C('#ffd34d'), GOLD_HI = C('#fff0a0').multiplyScalar(1.5), IRON_B = C('#3a3c48'), LAMP_ON = C('#ff6a5a').multiplyScalar(1.6);
const LAMP_OFF = C('#5a1814'), KEG_FLASH = C('#ff5a2a'), BUB_SOAK_P = C('#ff8a7a');
const PASTEL = ['#ff9fd6', '#8dffc8', '#ffe27a', '#9fd4ff', '#c9a6ff', '#ffc4a0'].map(C);
const BUB_RIMS = ['#ff7ad6', '#5fe8ff', '#ffe45a'].map(C);   // the 60 5.2 pastels, a little deeper so the film reads on dark space
const FCOL = {};
for (const id in FACTIONS) FCOL[id] = C(FACTIONS[id].color);
const JUNK = [GLYPH.fork, GLYPH.cog, GLYPH.nut, GLYPH.splinter];

// ---------------------------------------------------------------- particle and quad styles
const P_MUZ = pstyle({ c0: '#ffffff', c1: '#59f0ff', life: 0.18, s0: 5, s1: 2, drag: 3 });
const P_BUBTRAIL = pstyle({ c0: '#ffffff', c1: '#9fe8ff', life: 0.7, s0: 6, s1: 10, a0: 0.85, a1: 0, drag: 1.5, grav: 8, glyph: 'bubble', spin: 1, low: true });
const P_DROP = pstyle({ c0: '#ffffff', cm: '#ff9fe0', c1: '#9ff3ff', life: 0.35, s0: 7, s1: 3, drag: 2 });
const P_SPARK4 = pstyle({ c0: '#ffffff', c1: '#fff3a0', life: 0.4, s0: 11, s1: 4, drag: 2, glyph: 'spark4', spin: 4 });
const P_FOAM = pstyle({ c0: '#ffffff', c1: '#cfefff', life: 0.6, s0: 7, s1: 10, a0: 0.9, a1: 0, drag: 2.5, glyph: 'bubble', spin: 1 });
const P_MOLTEN = pstyle({ c0: '#fff0c0', cm: '#ffb46b', c1: '#ff5a1f', life: 0.5, s0: 6, s1: 3, drag: 1.2, grav: -60 });
const P_FLECK = pstyle({ c0: '#ffffff', life: 0.7, s0: 6, s1: 2, a0: 1, a1: 0, drag: 1.2, grav: 45, glyph: 'dot-hard', spin: 4 });
const P_MAG = pstyle({ c0: '#ffffff', cm: '#ff4df0', c1: '#8a2bff', life: 0.35, s0: 5, s1: 2, drag: 2.5 });
const P_ZAP = pstyle({ c0: '#ffffff', cm: '#cfe8ff', c1: '#8f7bff', life: 0.35, s0: 5, s1: 2, drag: 2 });
const P_SCRAP = pstyle({ c0: '#fff3b0', cm: '#ffb347', c1: '#ff5a2a', life: 0.35, s0: 5, s1: 2, drag: 2.2 });
const P_WAD = pstyle({ add: false, c0: '#efe3c4', c1: '#c9b48a', life: 1.0, s0: 7, s1: 7, a0: 1, a1: 0, drag: 2.4, glyph: 'confetti', spin: 8 });
const P_EMBER = pstyle({ c0: '#fff0b0', cm: '#ffb347', c1: '#ff4a1f', life: 0.25, s0: 5, s1: 2, drag: 1.5, glyph: 'ember', spin: 3, low: true });
const P_EMBER_L = pstyle({ c0: '#fff0b0', cm: '#ffb347', c1: '#ff4a1f', life: 1.2, s0: 6, s1: 3, drag: 0.9, grav: 12, glyph: 'ember', spin: 2, low: true });
const P_VIOLET = pstyle({ c0: '#ffffff', cm: '#d9b8ff', c1: '#b56bff', life: 0.6, s0: 8, s1: 2, drag: 1.5 });
const P_MOTE = pstyle({ c0: '#f0e0ff', c1: '#b56bff', life: 1.6, s0: 7, s1: 3, drag: 0.6, a0: 0.9, a1: 0, low: true });
const P_HEART = pstyle({ c0: '#ff6ec4', cm: '#ff9fe0', c1: '#ffffff', life: 0.5, s0: 7, s1: 15, a0: 1, a1: 0.1, drag: 2, glyph: 'heart', low: true });
const P_HEART_POP = pstyle({ c0: '#ffffff', cm: '#ff9fe0', c1: '#ff7ac8', life: 0.8, s0: 11, s1: 7, drag: 2, grav: 30, glyph: 'heart', spin: 3 });
const P_CONF = pstyle({ add: false, c0: '#ffffff', life: 1.2, s0: 7, s1: 7, a0: 1, a1: 0, drag: 2, grav: -8, glyph: 'confetti', spin: 9 });
const P_PUFF = pstyle({ add: false, c0: '#c8c8d8', c1: '#8a8aa0', life: 0.6, s0: 9, s1: 20, a0: 0.45, a1: 0, drag: 2, grav: 10, glyph: 'puff', spin: 1 });
// The cone (60 5.3): cream only at birth, gold, then red-orange; one in three ends emerald. The fire stays opaque into
// its late colours (a1 > 0) and is sized as the spec (10 -> 46 u), so the overlap does not wash out to cream.
const P_FLAME = pstyle({ c0: '#fff3a0', cm: '#ff9a2a', c1: '#ff4a1f', life: 0.7, lifeJ: 0.4, s0: 10, s1: 46, sizeJ: 0.5, drag: 1.6, a0: 0.85, a1: 0.3, low: true });
const P_FLAME_G = pstyle({ c0: '#fff3a0', cm: '#ff9a2a', c1: '#5dff7a', life: 0.7, lifeJ: 0.4, s0: 10, s1: 40, sizeJ: 0.5, drag: 1.6, a0: 0.85, a1: 0.5, low: true });
const P_WASH = pstyle({ c0: '#fff3a0', cm: '#ff8a2a', c1: '#ff4a1f', life: 0.4, s0: 10, s1: 18, drag: 1.5, a0: 0.9, a1: 0, low: true });
const P_SMOKE = pstyle({ add: false, c0: '#3a3c48', c1: '#23242c', life: 1.4, s0: 16, s1: 40, a0: 0.45, a1: 0, drag: 1.2, grav: 18, glyph: 'puff', spin: 0.8, fadeIn: 0.15, low: true });
const P_FIRE = pstyle({ c0: '#fff4c2', cm: '#ffb347', c1: '#ff4a1f', life: 0.6, lifeJ: 0.5, s0: 14, s1: 24, sizeJ: 0.6, drag: 2.4, glyph: 'dot-soft' });
const P_FUSE = pstyle({ c0: '#ffffff', cm: '#ffd27a', c1: '#ff8a3d', life: 0.3, s0: 4, s1: 1.5, drag: 2, grav: 40, low: true });
const P_RED = pstyle({ c0: '#ffffff', cm: '#ff8a7a', c1: '#ff3b2e', life: 0.4, s0: 6, s1: 2, drag: 2 });
const Q_SMOKE = qstyle({ add: false, shape: 'glyph', param: 'puff', c: '#3a3c48', w0: 20, w1: 60, a0: 0.6, a1: 0, life: 0.8, ease: 2, amode: 1, drag: 1.5, lifeJ: 0.3, sizeJ: 0.3 });
const Q_FLUFF = qstyle({ add: false, shape: 'glyph', param: 'fluff', c: '#ffffff', w0: 18, w1: 34, a0: 0.95, a1: 0, life: 0.9, ease: 2, amode: 1, drag: 2, sizeJ: 0.4, spin: 0.8 });
const Q_DUST = qstyle({ add: false, shape: 'glyph', param: 'puff', c: '#9a8a76', w0: 30, w1: 70, a0: 0.4, a1: 0, life: 0.6, ease: 2, amode: 1, drag: 2 });

// ---------------------------------------------------------------- frame quads through one scratch array
// F holds one quad in the FxQuads frame-buffer layout (x, height, z, rot, sx, sy, shape, param, r, g, b, a, flat,
// minPx, seed, pitch); put(Q) copies it in (with the entry's height and KEEP in 3D mode: both 0 in the classic view). The four setters are tiny so V8 inlines them (doubles stay unboxed).
const F = new Float64Array(16);
function put(Q) {
  if (Q.nf >= Q.frameCap) { Q.skipped++; return; }
  const f = Q.fb, o = Q.nf * 16;
  for (let i = 0; i < 16; i++) f[o + i] = F[i];
  f[o + 1] = F[1] + FPX[0]; f[o + 15] = F[15] + FPX[1];
  Q.nf++;
}
function qa(x, h, y, rot) { F[0] = x; F[1] = h; F[2] = y; F[3] = rot; }
function qb(sx, sy, shape, prm) { F[4] = sx; F[5] = sy; F[6] = shape; F[7] = prm; }
function qc(c, a) { F[8] = c.r; F[9] = c.g; F[10] = c.b; F[11] = a; }
function qd(flat, minPx, seed) { F[12] = flat; F[13] = minPx; F[14] = seed; F[15] = 0; }
const S_GLOW = SHAPE.glow, S_RING = SHAPE.ring, S_STREAK = SHAPE.streak, S_BEAM = SHAPE.beam, S_WEDGE = SHAPE.wedge;
const S_ARC = SHAPE.arc, S_DISC = SHAPE.disc, S_DASH = SHAPE.dash, S_SWIRL = SHAPE.swirl, S_STAR = SHAPE.star4, S_GLYPH = SHAPE.glyph;
// The per-frame loops do not call the setters at all: once a function outgrows V8's inlining budget, a double handed to
// a call (or returned from one) is boxed, so they write F[0..7] and F[11..14] themselves and only the colour object
// crosses a call (fcol). Ribbon heads go through RH the same way (world.js ribHead), instance poses through IP, random
// draws through fxRandN / FXR, and particle spawns through FxLayer.pe (the scratch PE, fx/world.js via fx/index.js).
function fcol(c) { F[8] = c.r; F[9] = c.g; F[10] = c.b; }
// one glow facing the camera / one flat streak along rot, the two most common frame quads (events and staging)
function fglow(Q, x, h, y, size, c, a) { qa(x, h, y, 0); qb(size, size, S_GLOW, 0); qc(c, a); qd(0, 0, 0); put(Q); }
function fstreak(Q, x, h, y, len, wid, rot, c, a, core, minPx) { qa(x, h, y, rot); qb(len, wid, S_STREAK, core); qc(c, a); qd(1, minPx, 0); put(Q); }
function fring(Q, x, h, y, r, c, a, thick, minPx) { qa(x, h, y, 0); qb((2 * r) / 0.85, (2 * r) / 0.85, S_RING, thick); qc(c, a); qd(1, minPx, 0); put(Q); }

// ---------------------------------------------------------------- callouts (60 5.1, bold rows)
// FxLayer.callout (index.js: one per 0.8 s, forwarded to its onCallout) when the layer has it; else this module's sink
let calloutSink = null;
export function setCalloutSink(fn) { calloutSink = typeof fn === 'function' ? fn : null; }
function callout(fx, str, x, y, colour) {
  // the sink hears only the callouts the layer let through (its 0.8 s rule), so wiring both never doubles them
  if (typeof fx.callout === 'function') { if (fx.callout(str, x, y, colour) && calloutSink) calloutSink(str, x, y, colour); return; }
  const W2 = fx.ext.wpn;
  if (!calloutSink || !W2 || fx.time - W2.calloutT < 0.8) return;
  W2.calloutT = fx.time;
  calloutSink(str, x, y, colour);
}

// ---------------------------------------------------------------- meshes (60 6.1: bubbles, rockets, torpedoes, kegs, mines)
// The kit's ToonLit with two tint masks: aData.y marks vertices tinted by instanceColor (A), aData.z vertices tinted
// by the instanced aTintB (B). aColor.a is the emissive weight (lamps, fuse tips). One draw call per mesh.
function projMat(o) {
  const m = new ToonLit(o);
  m.vertexShader = 'attribute vec3 aTintB;\n' + m.vertexShader.replace('vCol *= instanceColor;',
    'vCol = mix(vCol, vCol * instanceColor, aData.y);\n  vCol = mix(vCol, vCol * aTintB, aData.z);');
  return m;
}
// parts: [{ geo, pos, rot, scale, tag }] -> one non-indexed geometry (positions, normals) and a tag per vertex
function merge(parts) {
  const P = [], N = [], T = [];
  const m = new THREE.Matrix4(), nm = new THREE.Matrix3(), e = new THREE.Euler(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
  for (const pt of parts) {
    const g = pt.geo.index ? pt.geo.toNonIndexed() : pt.geo;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const r = pt.rot || [0, 0, 0], sc = pt.scale || [1, 1, 1], p = pt.pos || [0, 0, 0];
    m.compose(v.set(p[0], p[1], p[2]), q.setFromEuler(e.set(r[0], r[1], r[2])), s.set(sc[0], sc[1], sc[2]));
    nm.getNormalMatrix(m);
    const pa = g.getAttribute('position'), na = g.getAttribute('normal');
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i).applyMatrix4(m); P.push(v.x, v.y, v.z);
      v.fromBufferAttribute(na, i).applyMatrix3(nm).normalize(); N.push(v.x, v.y, v.z);
      T.push(pt.tag);
    }
    if (g !== pt.geo) g.dispose();
    pt.geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  return { geo: out, tags: T };
}
// look[tag] = { c: hex | (x, y, z) => hex, a: mask A, b: mask B, e: emissive }
function bakeTagged(parts, look) {
  const { geo, tags } = merge(parts), n = tags.length;
  let k = 0;
  const out = bakeInked(geo, (x, y, z) => { const L = look[tags[k++ % n]]; return typeof L.c === 'function' ? L.c(x, y, z) : L.c; }, false);
  geo.dispose();
  const D = out.getAttribute('aData').array, Cc = out.getAttribute('aColor').array;
  for (let i = 0; i < n; i++) { const L = look[tags[i]]; D[i * 4 + 1] = (L.a || 0) * 255; D[i * 4 + 2] = (L.b || 0) * 255; Cc[i * 4 + 3] = (L.e || 0) * 255; }
  return out;
}
const R90 = Math.PI / 2;
function rocketGeo() { // 10 x 5 u toy rocket along +x: body (A, pastel), nose (B, white or red), fins (A, darker), porthole
  const parts = [
    { geo: new THREE.CylinderGeometry(2.5, 2.4, 5.4, 12), rot: [0, 0, -R90], pos: [-0.4, 0, 0], tag: 0 },
    { geo: new THREE.SphereGeometry(2.4, 12, 6, 0, TAU, R90, R90), rot: [0, 0, -R90], pos: [-3.1, 0, 0], scale: [1, 0.55, 1], tag: 0 },
    { geo: new THREE.ConeGeometry(2.5, 4.2, 12), rot: [0, 0, -R90], pos: [4.4, 0, 0], tag: 1 },
    { geo: new THREE.SphereGeometry(1.05, 8, 6), pos: [0.8, 2.15, 0], tag: 3 },
  ];
  for (let i = 0; i < 3; i++) {
    const a = (i * TAU) / 3 + R90;
    parts.push({ geo: new THREE.BoxGeometry(2.8, 0.7, 2.6), rot: [a, 0, 0], pos: [-3.3, Math.cos(a) * 2.9, Math.sin(a) * 2.9], tag: 2 });
  }
  return bakeTagged(parts, [{ c: '#ffffff', a: 1 }, { c: '#ffffff', b: 1 }, { c: '#c4c4cc', a: 1 }, { c: '#5ad1ff', e: 0.6 }]);
}
function torpGeo() { // dark orb with a glowing violet equator
  return bakeTagged([
    { geo: new THREE.SphereGeometry(10, 18, 12), tag: 0 },
    { geo: new THREE.TorusGeometry(10.1, 1.2, 6, 24), rot: [R90, 0, 0], tag: 1 },
  ], [{ c: '#2a1d44' }, { c: '#c98bff', e: 0.9 }]);
}
function kegGeo() { // a barrel lying on its side (axis along z): wood staves, two iron bands (B), a team band (A), fuse on top
  const prof = [[0.01, -18], [10.5, -18], [12.8, -15], [14.6, -8], [15, 0], [14.6, 8], [12.8, 15], [10.5, 18], [0.01, 18]].map((p) => new THREE.Vector2(p[0], p[1]));
  const stave = (x, y, z) => (Math.abs(z) > 17.5 ? '#a8743e' : Math.floor(((Math.atan2(y, x) + PI) / TAU) * 12) % 2 ? '#8a5a2b' : '#7a4d24');
  return bakeTagged([
    { geo: new THREE.LatheGeometry(prof, 14), rot: [R90, 0, 0], tag: 0 },
    { geo: new THREE.TorusGeometry(14.0, 1.35, 5, 16), pos: [0, 0, 11.5], tag: 1 },
    { geo: new THREE.TorusGeometry(14.0, 1.35, 5, 16), pos: [0, 0, -11.5], tag: 1 },
    { geo: new THREE.TorusGeometry(15.1, 1.6, 5, 16), tag: 2 },
    { geo: new THREE.CylinderGeometry(1.1, 1.3, 6, 6), pos: [0, 17, 0], tag: 3 },
    { geo: new THREE.SphereGeometry(1.7, 8, 6), pos: [0, 20.5, 0], tag: 4 },
  ], [{ c: stave }, { c: '#ffffff', b: 1 }, { c: '#ffffff', a: 1 }, { c: '#4a3a2a' }, { c: '#ffcf6b', e: 0.35 }]);
}
function mineGeo() { // an upright iron barrel with 8 stubby spikes, a red and white hazard band and one red eye (A)
  const prof = [[0.01, -13], [10.5, -13], [13.6, -8], [15, 0], [13.6, 8], [10.5, 13], [0.01, 13]].map((p) => new THREE.Vector2(p[0], p[1]));
  const parts = [
    { geo: new THREE.LatheGeometry(prof, 16), tag: 0 },
    { geo: new THREE.TorusGeometry(15.3, 2.1, 5, 24), rot: [R90, 0, 0], tag: 1 },
    { geo: new THREE.CylinderGeometry(4.6, 5.2, 2.2, 12), pos: [0, 13.6, 0], tag: 2 },
    { geo: new THREE.SphereGeometry(3.3, 10, 8), pos: [0, 15.2, 0], tag: 3 },
  ];
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8 + 0.2, y = i % 2 ? 5.5 : -5.5, r = 14.8;
    parts.push({ geo: new THREE.ConeGeometry(2.6, 7, 6), rot: [0, -a, -R90], pos: [Math.cos(a) * r, y, Math.sin(a) * r], tag: 2 });
  }
  const hazard = (x, y, z) => (Math.floor(((Math.atan2(z, x) + PI) / TAU) * 10) % 2 ? '#f4f1e6' : '#ff3b2e');
  return bakeTagged(parts, [{ c: '#3a3c48' }, { c: hazard }, { c: '#5a5f6e' }, { c: '#ffffff', a: 1, e: 1 }]);
}

// The bubble's own material (60 5.2): 85% clear centre, a fresnel rim cycling pink -> cyan -> lemon with view angle and
// time, two highlights, vertex wobble. Per instance aB = (phase, wobble amplitude, hostile 0/1, soak flash 0..1).
const BUB_VS = `
uniform float uTime;
attribute vec4 aB;
varying vec3 vN, vV; varying vec4 vB;
void main() {
  vec3 p = position;
  p *= 1.0 + aB.y * sin(4.0 * uTime + aB.x + 2.2 * (p.x + p.y * 0.6 + p.z * 0.8));   // a slow jelly wobble, two lobes
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vV = cameraPosition - wp.xyz;
  vB = aB;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const BUB_FS = `
uniform float uTime; uniform vec3 uC0, uC1, uC2, uH0, uH1;
varying vec3 vN, vV; varying vec4 vB;
void main() {
  vec3 N = normalize(vN), V = normalize(vV);
  float nv = clamp(dot(N, V), 0.0, 1.0), fr = pow(1.0 - nv, 1.4);
  // the rim's hue runs round pink -> cyan -> lemon with view angle and time (a soap film), the middle stays 85% clear
  float h = fract(fr * 1.6 + uTime * 0.25 + vB.x * 0.159 + atan(N.z, N.x) * 0.16) * 3.0;
  vec3 c = h < 1.0 ? mix(uC0, uC1, h) : h < 2.0 ? mix(uC1, uC2, h - 1.0) : mix(uC2, uC0, h - 2.0);
  c = mix(c, mix(uH0, uH1, fr), vB.z);
  vec3 Nv = normalize(mat3(viewMatrix) * N);
  float s1 = smoothstep(0.955, 0.975, dot(Nv, normalize(vec3(-0.5, 0.5, 0.71))));   // the big window highlight, top-left
  float s2 = smoothstep(0.988, 0.995, dot(Nv, normalize(vec3(0.5, -0.45, 0.74))));  // and the small one, bottom-right
  float a = 0.1 + 0.9 * fr + 0.9 * s1 + 0.8 * s2 + 0.3 * vB.w;
  vec3 col = c * (0.6 + 1.0 * fr) + vec3(1.0) * (s1 + s2) + c * vB.w * 0.7;
  gl_FragColor = vec4(col, min(a, 1.0));
  #include <colorspace_fragment>
}`;
function bubbleMat(uTime) {
  return new THREE.ShaderMaterial({
    vertexShader: BUB_VS, fragmentShader: BUB_FS, transparent: true, depthWrite: false,
    uniforms: { uTime, uC0: { value: BUB_RIMS[0] }, uC1: { value: BUB_RIMS[1] }, uC2: { value: BUB_RIMS[2] }, uH0: { value: C('#ff6a5a') }, uH1: { value: RED } },
  });
}

const IP = new Float64Array(8);   // the next instance: x, height, y, heading, pitch, roll, scale, climb of the nose (3D mode; put zeroes it)
// An instanced mesh written from scratch every frame: begin(), put(...) per entity, end().
class Inst {
  constructor(geo, mat, cap, extra = null, order = 0) {
    this.cap = cap; this.n = 0; this.geo = geo; this.mat = mat;
    const m = (this.mesh = new THREE.InstancedMesh(geo, mat, cap));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    this.ex = null;
    if (extra) { this.ex = new THREE.InstancedBufferAttribute(new Float32Array(cap * extra[1]).fill(1), extra[1]).setUsage(THREE.DynamicDrawUsage); geo.setAttribute(extra[0], this.ex); }
    m.count = 0; m.frustumCulled = false; m.visible = false; m.renderOrder = order;
  }
  begin() { this.n = 0; }
  // one instance from IP (fill it first): position (sim x, height, sim y), heading (sim radians), pitch
  // about the long axis and roll about the cross axis (radians), uniform scale. The matrix is Ry(-a) Rx(pitch) Rz(roll)
  // (three's Euler 'YXZ') times the scale, written straight into the instance buffer. -> index or -1
  put() {
    if (this.n >= this.cap) return -1;
    const i = this.n++, M = this.mesh.instanceMatrix.array, o = i * 16, s = IP[6];
    const ct = Math.cos(-IP[3]), st = Math.sin(-IP[3]), cp = Math.cos(IP[4]), sp = Math.sin(IP[4]), cr = Math.cos(IP[5]), sr = Math.sin(IP[5]);
    M[o] = (ct * cr + st * sp * sr) * s; M[o + 1] = cp * sr * s; M[o + 2] = (-st * cr + ct * sp * sr) * s; M[o + 3] = 0;
    M[o + 4] = (-ct * sr + st * sp * cr) * s; M[o + 5] = cp * cr * s; M[o + 6] = (st * sr + ct * sp * cr) * s; M[o + 7] = 0;
    M[o + 8] = st * cp * s; M[o + 9] = -sp * s; M[o + 10] = ct * cp * s; M[o + 11] = 0;
    if (IP[7] !== 0) {   // Ry(-a) Rz(climb) Rx(pitch) Rz(roll)
      const cc = Math.cos(IP[7]), sc = Math.sin(IP[7]);
      for (let k = 0; k < 3; k++) {
        const c0 = k === 0 ? cr : k === 1 ? -sr : 0, c1 = k === 0 ? cp * sr : k === 1 ? cp * cr : -sp, c2 = k === 0 ? sp * sr : k === 1 ? sp * cr : cp;
        const x = c0 * cc - c1 * sc, y = c0 * sc + c1 * cc;
        M[o + k * 4] = (ct * x + st * c2) * s; M[o + k * 4 + 1] = y * s; M[o + k * 4 + 2] = (-st * x + ct * c2) * s;
      }
      IP[7] = 0;
    }
    M[o + 12] = IP[0]; M[o + 13] = IP[1] + FPX[0]; M[o + 14] = IP[2]; M[o + 15] = 1;
    return i;
  }
  colA(i, c, k = 1) { const A = this.mesh.instanceColor.array; A[i * 3] = c.r * k; A[i * 3 + 1] = c.g * k; A[i * 3 + 2] = c.b * k; }
  colB(i, c, k = 1) { const A = this.ex.array; A[i * 3] = c.r * k; A[i * 3 + 1] = c.g * k; A[i * 3 + 2] = c.b * k; }
  ex4(i, a, b, c, d) { const A = this.ex.array, o = i * 4; A[o] = a; A[o + 1] = b; A[o + 2] = c; A[o + 3] = d; }
  end() {
    const n = this.n, m = this.mesh;
    m.count = n; m.visible = n > 0;
    if (!n) return;
    markRange(m.instanceMatrix, n * 16); markRange(m.instanceColor, n * 3);
    if (this.ex) markRange(this.ex, n * this.ex.itemSize);
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.mesh.dispose(); }
}

// ---------------------------------------------------------------- per-entity state: WeakMap -> a slot in typed arrays
class Slots {
  constructor(cap, fields) {
    this.cap = cap; this.F = fields; this.map = new WeakMap(); this.d = new Float32Array(cap * fields);
    this.obj = new Array(cap).fill(null); this.seen = new Int32Array(cap).fill(-1);
    this.free = []; for (let i = cap - 1; i >= 0; i--) this.free.push(i);
    this.fresh = false;
  }
  // slot of entity o this frame (allocated on first sight, fields zeroed; this.fresh tells); -1 when full
  get(o, frame) {
    let i = this.map.get(o);
    this.fresh = false;
    if (i === undefined || this.obj[i] !== o) {
      if (!this.free.length) return -1;
      i = this.free.pop();
      this.map.set(o, i); this.obj[i] = o; this.fresh = true;
      this.d.fill(0, i * this.F, i * this.F + this.F);
    }
    this.seen[i] = frame;
    return i;
  }
  // free every slot not seen this frame; onFree(i) first
  sweep(frame, onFree) {
    for (let i = 0; i < this.cap; i++) {
      if (this.obj[i] === null || this.seen[i] === frame) continue;
      if (onFree) onFree(i);
      this.obj[i] = null; this.free.push(i);
    }
  }
  clear(onFree) { for (let i = 0; i < this.cap; i++) if (this.obj[i] !== null) { if (onFree) onFree(i); this.obj[i] = null; this.free.push(i); } }
}

// ---------------------------------------------------------------- zaps: layered lightning drawn as frame quads
// A zap is a zigzag of `segs` segments from (x0, y0) to (x1, y1) at height h, re-rolled every 0.04 s. Layered zaps
// draw a wide halo streak and an inner streak (white core) per segment (Stormcaller: core 3, inner 7, halo 20 u);
// plain ones (skitters, crawl arcs) draw one streak. Kept apart from the shared Lightning pool (20 bolts) so a busy
// storm never starves explosions and reactor sparks.
const ZF = 16, ZP = 13; // 0 x0 1 y0 2 x1 3 y1 4 h 5 life 6 max 7 width 8 alpha 9 jitter 10 reroll 11 segs 12 layered 13 palette 14 delay 15 h1 - h
// palettes (the `hostile` argument): 0 the crew's storm, 1 a hostile storm (red rim), 2 fire (Wildfire's flame tongues)
const Z_IN = [STORM_IN, STORM_H_IN, C('#fff3a0')], Z_HALO = [STORM_HALO, STORM_H_HALO, C('#ff5a1f')];
class Zaps {
  constructor(cap) { this.cap = cap; this.n = 0; this.skipped = 0; this.d = new Float32Array(cap * ZF); this.off = new Float32Array(cap * ZP); }
  // h1: the far end's height (3D mode; the same as h in the classic view)
  add(x0, y0, x1, y1, h, life, width, alpha, jitter, segs, layered, hostile, delay = 0, h1 = h) {
    if (this.n >= this.cap) { this.skipped++; return; }
    const o = this.n++ * ZF, d = this.d;
    d[o] = x0; d[o + 1] = y0; d[o + 2] = x1; d[o + 3] = y1; d[o + 4] = h + FPX[0]; d[o + 5] = life; d[o + 6] = life; d[o + 7] = width;
    d[o + 8] = alpha; d[o + 9] = jitter; d[o + 10] = 0; d[o + 11] = segs; d[o + 12] = layered; d[o + 13] = hostile; d[o + 14] = delay; d[o + 15] = h1 - h;
  }
  update(dt, Q) {
    const d = this.d, off = this.off, up = FPX[2] > 0 ? 0.8 : 0;   // up: the zigzag climbs and falls too (3D mode)
    let n = this.n;
    for (let i = 0; i < n; i++) {
      const o = i * ZF;
      if (d[o + 14] > 0) { d[o + 14] -= dt; continue; }
      const life = d[o + 5] - dt;
      if (life <= 0) { n--; if (i < n) { d.copyWithin(o, n * ZF, n * ZF + ZF); off.copyWithin(i * ZP, n * ZP, n * ZP + ZP); i--; } continue; }
      d[o + 5] = life;
      const segs = d[o + 11] | 0, b = i * ZP;
      const x0 = d[o], y0 = d[o + 1], dx = d[o + 2] - x0, dy = d[o + 3] - y0, len = hyp(dx, dy) || 1, px = -dy / len, py = dx / len;
      if ((d[o + 10] -= dt) <= 0) {
        d[o + 10] = 0.04;
        const amp = Math.min(40, d[o + 9] * len);
        let w = 0, mx = 1e-6;
        for (let k = 0; k <= segs; k++) { if (k) { fxRandN(1); w += FXR[0] * 2 - 1; } off[b + k] = w; }
        const end = off[b + segs];
        for (let k = 0; k <= segs; k++) { off[b + k] -= (end * k) / segs; mx = Math.max(mx, Math.abs(off[b + k])); }
        for (let k = 0; k <= segs; k++) off[b + k] = (off[b + k] / mx) * amp * Math.sin((PI * k) / segs);
      }
      const k = life / d[o + 6], a = d[o + 8] * Math.min(1, k * 2.5), wd = d[o + 7] * (0.6 + 0.4 * k), h = d[o + 4];
      const pal = d[o + 13] | 0, inC = Z_IN[pal] || STORM_IN, haloC = Z_HALO[pal] || STORM_HALO;
      let ax = x0 + px * off[b], ay = y0 + py * off[b], ah = h;
      const lay = d[o + 12] > 0, hw = wd * (lay ? 3.2 : 2.4);
      F[6] = S_STREAK; F[12] = 1; F[14] = 0;
      for (let s = 1; s <= segs; s++) {
        const t = s / segs, bx = x0 + dx * t + px * off[b + s], by = y0 + dy * t + py * off[b + s];
        const bh = h + d[o + 15] * t + up * off[b + segs - s];
        let sl = hyp(bx - ax, by - ay);
        F[0] = (ax + bx) * 0.5; F[2] = (ay + by) * 0.5; F[3] = Math.atan2(by - ay, bx - ax);
        if (up) { F[15] = Math.atan2(bh - ah, sl); sl = hyp(sl, bh - ah); } else F[15] = 0;
        const mh = (ah + bh) * 0.5;
        F[1] = mh; F[4] = sl + hw; F[5] = hw; F[7] = 0; fcol(haloC); F[11] = a * (lay ? 0.75 : 0.5); F[13] = lay ? 2 : 1.5; put(Q);
        F[1] = mh + 0.1; F[4] = sl + wd; F[5] = wd; F[7] = lay ? 0.42 : 0.45; fcol(inC); F[11] = a; F[13] = lay ? 1.5 : 1.2; put(Q);
        ax = bx; ay = by; ah = bh;
      }
      F[15] = 0;
    }
    this.n = n;
  }
  clear() { this.n = 0; }
}

// ---------------------------------------------------------------- spiral motes (the well's in-falling streaks)
// In 3D mode they fall in an upright disc that faces the crew, like the swirl they belong to.
const SF = 9, SP = new Float64Array(3); // 0 cx 1 cy 2 ang 3 rad 4 R 5 life 6 dir 7 hostile 8 height; SP: the next add's well
class Spirals {
  constructor(cap) { this.cap = cap; this.n = 0; this.d = new Float32Array(cap * SF); }
  // a mote at the rim of the well SP = (cx, cy, R): dir +-1, hostile
  add(dir, hostile) {
    if (this.n >= this.cap) return;
    const o = this.n++ * SF, d = this.d, R = SP[2];
    fxRandN(2);
    d[o] = SP[0]; d[o + 1] = SP[1]; d[o + 2] = FXR[0] * TAU; d[o + 3] = R * (0.85 + 0.15 * FXR[1]); d[o + 4] = R; d[o + 5] = 2.2; d[o + 6] = dir; d[o + 7] = hostile ? 1 : 0; d[o + 8] = FPX[0];
  }
  update(dt, Q, eye = null) {
    const d = this.d;
    let n = this.n;
    for (let i = 0; i < n; i++) {
      const o = i * SF, R = d[o + 4];
      let r = d[o + 3];
      const f = 1 - r / R, vr = 70 + 560 * f * f, va = (0.9 + 2.6 * f * f) * d[o + 6];
      r -= vr * dt; d[o + 2] += va * dt; d[o + 3] = r; d[o + 5] -= dt;
      if (r < 0.1 * R || d[o + 5] <= 0) { n--; if (i < n) { d.copyWithin(o, n * SF, n * SF + SF); i--; } continue; }
      const a = d[o + 2], x = d[o] + Math.cos(a) * r, y = d[o + 1] + Math.sin(a) * r;
      // along the motion: mostly tangential, tipped inward as it falls; longer and whiter near the core
      const tang = a + (d[o + 6] > 0 ? R90 : -R90) + 0.35 * d[o + 6], vt = Math.abs(va) * r;
      F[0] = x; F[1] = 3; F[2] = y; F[3] = tang; F[4] = 6 + Math.min(40, (vt + vr) * 0.05); F[5] = 2.6; F[6] = S_STREAK; F[7] = 0.4;
      if (eye) {
        const dx = d[o] - eye.x, dy = d[o + 1] - eye.y, l = hyp(dx, dy) || 1, rx = -dy / l, ry = dx / l, ct = Math.cos(a), th = tang, ch = Math.cos(th);
        F[0] = d[o] + rx * ct * r; F[1] = 3 + d[o + 8] + Math.sin(a) * r; F[2] = d[o + 1] + ry * ct * r;
        F[3] = ch >= 0 ? Math.atan2(ry, rx) : Math.atan2(-ry, -rx); F[15] = Math.atan2(Math.sin(th), Math.abs(ch));
      }
      fcol(d[o + 7] > 0 ? RED : f > 0.6 ? W : TORP); F[11] = Math.min(1, f * 3 + 0.15); F[12] = 1; F[13] = 1.2; F[14] = 0; put(Q); F[15] = 0;
    }
    this.n = n;
  }
  clear() { this.n = 0; }
}

// ---------------------------------------------------------------- module state (one per FxLayer, fx.ext.wpn)
const RK = 8, TK = 4, BK = 8, WK = 12, KK = 10, FK = 14; // fields per rocket, torp, bubble, well, keg, flame slot
class WeaponFx {
  constructor(fx) {
    this.fx = fx;
    const U = fx.U;
    this.bubbles = new Inst(new THREE.SphereGeometry(1, 22, 16), bubbleMat(U.uTime), 64, ['aB', 4], 32);
    this.rockets = new Inst(rocketGeo(), projMat({ inkMax: 0.7, rim: 0.25, rimColor: '#ffffff' }), 80, ['aTintB', 3], 0);
    this.torps = new Inst(torpGeo(), projMat({ inkMax: 0.9, rim: 1.4, rimColor: '#b56bff' }), 8, ['aTintB', 3], 0);
    this.kegs = new Inst(kegGeo(), projMat({ inkMax: 1.2 }), 48, ['aTintB', 3], 0);
    this.mines = new Inst(mineGeo(), projMat({ inkMax: 1.2, emit: 1.6 }), 48, ['aTintB', 3], 0);
    for (const m of [this.rockets, this.torps, this.kegs, this.mines]) m.ex.array.fill(1);
    fx.root.add(this.bubbles.mesh, this.rockets.mesh, this.torps.mesh, this.kegs.mesh, this.mines.mesh);
    this.sR = new Slots(80, RK); this.sT = new Slots(8, TK); this.sB = new Slots(64, BK); this.sW = new Slots(8, WK);
    this.sK = new Slots(96, KK); this.sF = new Slots(12, FK);
    this.zaps = new Zaps(40); this.spirals = new Spirals(220);
    this.ghosts = new Float32Array(8 * 6); this.ghostN = 0;           // fizzled kegs fading: x, y, yaw, t, hostile, -
    this.crawl = 0; this.calloutT = -9; this.cuddle = { n: 0, hits: 0, t: -9 }; this.stormPulseT = -9;
    this.demo = { shots: [], beams: [], bubbles: [], rockets: [], torps: [], wells: [], kegs: [], flames: [], emitters: [] };
    this.demo.beams.n = 0;
    this.demoShip = newShipState();
    this.drawn = { shots: 0, beams: 0, bubbles: 0, rockets: 0, torps: 0, wells: 0, kegs: 0, flames: 0 };
    this.tmp = { x: 0, y: 0, z: 0 };
  }
  clear() {
    const R = this.fx.ribbons;
    this.sR.clear((i) => R.release(this.sR.d[i * RK]));
    this.sT.clear((i) => R.release(this.sT.d[i * TK]));
    this.sB.clear(); this.sW.clear(); this.sK.clear(); this.sF.clear();
    this.zaps.clear(); this.spirals.clear(); this.ghostN = 0;
    for (const k in this.demo) this.demo[k].length = 0;
    this.demo.beams.n = 0;
    for (const m of [this.bubbles, this.rockets, this.torps, this.kegs, this.mines]) { m.begin(); m.end(); }
  }
  dispose() { for (const m of [this.bubbles, this.rockets, this.torps, this.kegs, this.mines]) { if (m.mesh.parent) m.mesh.parent.remove(m.mesh); m.dispose(); } }
}
function newShipState() {
  return { beamStart: -1, accM: 0, accF: 0, accS: 0, rip: 0, scar: 0, rum: 0, tId: -1, tc0: new THREE.Color(), tc1: new THREE.Color(), frame: -1,
    blamT: -9, blamN: 0, bub: 0, hugs: new Float32Array(4), hugI: 0, crawlT: 0, firing: 0 };
}
function shipState(fx, s) { const r = fx.rec(s); return r.wpn || (r.wpn = newShipState()); }
const wpn = (fx) => fx.ext.wpn;

// ---------------------------------------------------------------- helpers
const _p = { x: 0, y: 0, z: 0 };
// The muzzle of the barrel that fired, in three.js coordinates: the kit's anchor when the ship has a view, else the event.
function muzzleOf(fx, ev, out) {
  const s = ev.ship, v = s && fx.view(s.id);
  if (v && v.anchorWorld) { v.anchorWorld('muzzle', ev.barrel | 0, out); if (Number.isFinite(out.x)) { out.y -= FPX[0]; return out; } }
  out.x = ev.x; out.y = 4; out.z = ev.y;
  return out;
}
// the ship whose hull circle (times pad) holds (x, y), or null
function shipAt(w, x, y, pad, skipId) {
  const L = w && w.ships;
  if (!L) return null;
  let best = null, bd = Infinity;
  for (let i = 0; i < L.length; i++) {
    const s = L[i];
    if (s.alive === false || s.id === skipId) continue;
    const d = hyp(s.x - x, s.y - y), r = (s.radius || 20) * pad;
    if (d < r && d < bd) { bd = d; best = s; }
  }
  return best;
}
// the shield charge of the arc facing (x, y) (60 4: fore within +-90 degrees of the nose)
function arcCharge(s, x, y) {
  if (!(s.shCap > 0)) return 0;
  const fore = Math.abs(wrapA(Math.atan2(y - s.y, x - s.x) - (s.a || 0))) < R90;
  return fore ? s.shFore || 0 : s.oneArc ? s.shFore || 0 : s.shAft || 0;
}
const domeR = (s) => (s.radius || 20) * 1.3;
function crewShip(fx, s) { return !!(s && (s.isPlayer || s === fx.player)); }
function mkOfCrew(fx, line, id) { const p = fx.player, t = p && p.tech && p.tech[line]; return t && t.id === id ? t.mk | 0 : 0; }
// hull colours of a target (disintegration flecks): cached per target id on the shooter's state
function targetColours(st, s) {
  if (st.tId === s.id) return;
  st.tId = s.id;
  const c = shipColors(modelIdFor(s), s.livery || s.faction || 'adv');
  st.tc0.set(c.main); st.tc1.set(c.trim);
}
const near2 = (fx, x, y) => fx.near(x, y);

// ================================================================ main guns (60 5.2)
function onShot(fx, ev) {
  const wid = ev.wid;
  if (wid === 'disint') { beamToggle(fx, ev); return; }
  const crew = !!ev.player, S = fx.screen, a = ev.a || 0, mk = ev.mk | 0 || 1;
  if (crew) {
    if (wid === 'plasma') S.rumble('weapons', 0.1, 30);
    else if (wid === 'bubble') S.rumble('weapons', 0.2, 60);
    else if (wid === 'storm') { S.shake(2); if (fx.time - wpn(fx).stormPulseT >= 0.3) { wpn(fx).stormPulseT = fx.time; S.panelGlow('weapons', '#cfe8ff'); } }
    else if (wid === 'scrap') { S.shake(5); S.kick(-Math.cos(a) * 6, -Math.sin(a) * 6); S.rumble('weapons', 0.6, 90); S.panelGlow('weapons', '#ffb347'); }
  }
  if (!fx.near(ev.x, ev.y)) return;
  const m = muzzleOf(fx, ev, _p), host = !crew && ev.ship && ev.ship.team !== 'P';
  if (crew && fx.fp) { ownFlash(fx, m, a, wid, mk); return; }
  if (wid === 'bubble') bubbleMuzzle(fx, m.x, m.y, m.z, a, mk, crew);
  else if (wid === 'storm') stormMuzzle(fx, m.x, m.y, m.z, a, mk, host);
  else if (wid === 'scrap') scrapMuzzle(fx, m.x, m.y, m.z, a, mk, crew, host);
  else plasmaMuzzle(fx, m.x, m.y, m.z, a, mk, ev.ship, crew, host, !!(ev.ship && ev.ship.hull && ev.ship.hull.fanMounts));
}
// 3D mode: the crew look over their own barrel, so its clouds are left out and a small flash leaves with the shot, low in
// the view and off the crosshair
function ownFlash(fx, m, a, wid, mk) {
  const s = fx.player, P = fx.w && fx.w.fp ? fx.w.fp.pitch : 0, L = 30, c = Math.cos(a) * Math.cos(P), sn = Math.sin(a) * Math.cos(P), up = Math.sin(P), Q = fx.qOver;
  const x = m.x + c * L, h = m.y + up * L, y = m.z + sn * L, vx = s ? s.vx || 0 : 0, vy = s ? s.vy || 0 : 0, k = mks(mk), keep = FPX[1];
  FPX[1] = KEEP;
  const col = wid === 'disint' ? DIS : wid === 'storm' ? STORM_IN : wid === 'scrap' ? SCRAP_FLASH : wid === 'bubble' ? PINK : PLASMA;
  if (wid === 'scrap') {
    Q.setVel(fx.star(x, h, y, 26 * k, SCRAP_WHITE, 0.9, 0.1, 10, fxRand()), vx, 0, vy, 0);
    for (let i = 0; i < 3; i++) fx.q(Q_SMOKE, m.x + c * (90 + i * 30), m.y + up * 90 - 4 + i * 3, m.z + sn * (90 + i * 30), 0.8, fxRand() * TAU, vx + c * 90 + fxSign() * 25, 12, vy + sn * 90 + fxSign() * 25);
    for (let i = 0; i < 12; i++) { const t = a + fxSign() * 0.16, e = P + fxSign() * 0.16, sp = fxRange(380, 700); fx.p(P_SCRAP, x + c * 60, h + up * 60, y + sn * 60, vx + Math.cos(t) * sp, Math.sin(e) * sp, vy + Math.sin(t) * sp, 1.2); }
  } else if (wid === 'storm') {
    Q.setVel(fx.glyphQ(GLYPH.rune1 + ((fxRand() * 4) | 0), x + c * 30, h + up * 30, y + sn * 30, 4, RUNE, 0.8, 0.2, true, 0, 0, 7, 1), vx, 0, vy, 0);
    Q.setVel(fx.star(x, h, y, 11 * k, col, 0.9, 0.08, 14, fxRand()), vx, 0, vy, 0);
  } else if (wid === 'bubble') {
    for (let i = 0; i < 4; i++) fx.p(P_BUBTRAIL, x + c * 60 + fxSign() * 8, h + up * 60 + fxSign() * 6, y + sn * 60 + fxSign() * 8, vx + c * 120 + fxSign() * 40, fxSign() * 30, vy + sn * 120 + fxSign() * 40, 1);
  } else {
    Q.setVel(fx.star(x, h, y, 12 * k, col, 0.9, 0.06, 14, fxRand()), vx, 0, vy, 0);
    Q.setVel(fx.glow(x, h, y, 9 * k, col, 0.6, 0.07, 1.3), vx, 0, vy, 0);
  }
  FPX[1] = keep;
}
function boltColour(ship, crew) { return crew || !ship ? PLASMA : FCOL[ship.faction] || PLASMA; }
function plasmaMuzzle(fx, x, h, y, a, mk, ship, crew, host, fan) {
  const c = boltColour(ship, crew), k = mks(mk) * (fan ? 1.25 : 1);
  fx.star(x, h + 1, y, 14 * k, host ? RED : c, 1, 0.06, 14, a);
  fx.glow(x, h, y, 10 * k, c, 0.8, 0.06, 1.2);
  fx.burst(P_MUZ, crew ? 2 : 1.4, x, h, y, 220, 0.2, a, 0.3, 0, 0, 1, c);
}
function bubbleMuzzle(fx, x, h, y, a, mk, crew) {
  fx.burst(P_BUBTRAIL, 4 * mkn(mk) * (crew ? 1 : 0.7), x, h, y, 90, 0.4, a, 0.9, 0, 0, 1);
}
function stormMuzzle(fx, x, h, y, a, mk, host) {
  for (let i = 0; i < 4; i++) {   // four runes flash on a 10 u circle
    const t = (i * TAU) / 4 + fxRand() * 0.6, g = GLYPH.rune1 + ((fxRand() * 4) | 0);
    fx.glyphQ(g, x + Math.cos(t) * 10, h + 4, y + Math.sin(t) * 10, 11, host ? RED : RUNE, 1, 0.15, true, 0, 0, 13, 1);
  }
  fx.star(x, h + 2, y, 16 * mks(mk), host ? STORM_H_IN : STORM_IN, 1, 0.07, 16, fxRand());
}
function scrapMuzzle(fx, x, h, y, a, mk, crew, host) {
  const c = Math.cos(a), s = Math.sin(a), L = 90 * mks(mk), nk = crew ? 1 : 0.7;
  // the wedge flash: an outer orange fan and an inner pale one (half-angle 0.20 rad)
  fx.qOver.add(S_WEDGE, x + c * L * 0.5, h, y + s * L * 0.5, L, 2 * L * 0.2, L * 1.05, 2 * L * 0.2, a, SCRAP_FLASH.r, SCRAP_FLASH.g, SCRAP_FLASH.b, 0.95, 0, 0.09, 0.2, 1, 0, 0, 0, false);
  fx.qOver.add(S_WEDGE, x + c * L * 0.33, h + 0.2, y + s * L * 0.33, L * 0.66, 2 * L * 0.66 * 0.12, L * 0.7, 2 * L * 0.7 * 0.12, a, SCRAP_WHITE.r, SCRAP_WHITE.g, SCRAP_WHITE.b, 1, 0, 0.09, 0.12, 1, 0, 0, 0, false);
  for (let i = 0; i < 2; i++) fx.q(Q_SMOKE, x + c * (10 + i * 18), h + 6 + i, y + s * (10 + i * 18), 1, fxRand() * TAU, c * (60 + 40 * i) + fxSign() * 15, 6, s * (60 + 40 * i) + fxSign() * 15);
  fx.burst(P_SCRAP, 10 * nk, x, h, y, 380, 0.25, a, 0.22, 0, 0, 1, host ? RED : null);
  fx.burst(P_WAD, 3 * nk, x, h, y, 160, 0.3, a, 0.4);
  fx.glow(x, h, y, 14, SCRAP_HOT, 0.9, 0.3, 1.1);
}

// ---- bolts and pellets (w.shots)
function drawShots(fx, w, L) {
  const W2 = wpn(fx), Q = fx.qOver, D = W2.demo.shots;
  if (L && fx.fp) { FPX[1] = KEEP; for (let i = 0; i < L.length; i++) drawShot3(fx, Q, L[i]); FPX[0] = FPX[1] = 0; }
  else if (L) for (let i = 0; i < L.length; i++) drawShot(fx, Q, L[i]);
  for (let i = 0; i < D.length; i++) drawShot(fx, Q, D[i]);
  W2.drawn.shots = fx.frame;
}
function drawShot(fx, Q, b) {
  if (!fx.near(b.x, b.y)) return;
  const host = hostileOf(b);
  if (b.kind === 'pellet') { drawPellet(fx, Q, b, host); return; }
  const sp = hyp(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp, k = mks(b.mk);
  const c = b.player || !b.faction ? PLASMA : FCOL[b.faction] || PLASMA;
  // comet tail and a soft colour envelope, then the capsule: white core in the colour halo (friendly) or colour core
  // in a red rim (hostile). Four flat streaks along the flight, written straight into F.
  F[3] = Math.atan2(uy, ux); F[6] = S_STREAK; F[12] = 1; F[14] = 0; fcol(host ? RED : c);
  F[0] = b.x - ux * 26 * k; F[1] = 3; F[2] = b.y - uy * 26 * k; F[4] = 60 * k; F[5] = 8 * k; F[7] = 0; F[11] = 0.6; F[13] = 1.2; put(Q);
  F[0] = b.x - ux * 4 * k; F[1] = 2.9; F[2] = b.y - uy * 4 * k; F[4] = 50 * k; F[5] = 26 * k; F[11] = 0.7; F[13] = 0; put(Q);
  F[0] = b.x; F[2] = b.y;
  if (host) {
    F[1] = 3; F[4] = 36 * k; F[5] = 14 * k; F[11] = 1; F[13] = 2; put(Q);
    F[1] = 3.1; F[4] = 28 * k; F[5] = 7 * k; F[7] = 0.15; fcol(c); F[13] = 1.5; put(Q);
  } else { F[1] = 3; F[4] = 32 * k; F[5] = 11 * k; F[7] = 0.4; F[11] = 1; F[13] = 1.5; put(Q); }
}
// A bolt in 3D mode. Each streak is an axial billboard along the flight; a hostile one also carries a red lamp that keeps a
// minimum size in the view and swells as it comes, and pulses faster the nearer it is.
function drawShot3(fx, Q, b) {
  if (!fx.near(b.x, b.y)) return;
  const host = hostileOf(b), z = b.z || 0, vz = b.vz || 0, sp = hyp(b.vx, b.vy) || 1, pitch = Math.atan2(vz, sp);
  FPX[0] = z - 3;
  if (b.kind === 'pellet') { drawPellet(fx, Q, b, host); return; }
  const v3 = hyp(sp, vz), ux = b.vx / v3, uy = b.vy / v3, uz = vz / v3, k = mks(b.mk);
  const c = b.player || !b.faction ? PLASMA : FCOL[b.faction] || PLASMA;
  F[3] = Math.atan2(b.vy, b.vx); F[6] = S_STREAK; F[12] = 1; F[14] = 0; F[15] = pitch; fcol(host ? RED : c);
  // the comet tail, the soft envelope, then the capsule
  F[0] = b.x - ux * 34 * k; F[1] = 3 - uz * 34 * k; F[2] = b.y - uy * 34 * k; F[4] = 84 * k; F[5] = 9 * k; F[7] = 0; F[11] = 0.55; F[13] = 1.2; put(Q);
  F[0] = b.x - ux * 4 * k; F[1] = 3 - uz * 4 * k; F[2] = b.y - uy * 4 * k; F[4] = 54 * k; F[5] = 24 * k; F[11] = host ? 0.5 : 0.45; F[13] = 0; put(Q);
  F[0] = b.x; F[1] = 3; F[2] = b.y;
  if (!host) { F[4] = 34 * k; F[5] = 11 * k; F[7] = 0.4; F[11] = 1; F[13] = 2; put(Q); F[15] = 0; return; }
  F[4] = 38 * k; F[5] = 14 * k; F[11] = 0.9; F[13] = 2.5; put(Q);
  F[4] = 30 * k; F[5] = 7 * k; F[7] = 0.15; fcol(c); F[11] = 1; F[13] = 2; put(Q);
  F[15] = 0;
  const p = fx.player;
  if (!p) return;
  const dx = p.x - b.x, dy = p.y - b.y, d = hyp(dx, dy) || 1, at = (dx * b.vx + dy * b.vy) / (d * sp);   // at: 1 = straight at the crew
  if (at < 0.5) return;
  const near = clamp(1 - d / 700, 0, 1), beat = 0.8 + 0.2 * Math.sin(fx.time * (14 + 30 * near) + b.vx);
  F[3] = 0; F[4] = F[5] = Math.max(20 * k, 0.036 * d) * (1 + 0.5 * near) * beat; F[6] = S_GLOW; F[7] = 0; fcol(RED); F[11] = 0.75 * at; F[12] = 0; F[13] = 0; put(Q);
  F[4] = F[5] = Math.max(12 * k, 0.03 * d) * (1 + 0.8 * near); F[6] = S_STAR; F[7] = 9; fcol(c); F[11] = 0.8 * at; put(Q);
}
// a spinning junk glyph with a hot glow and a tracer that cool with distance flown (the sim's falloff)
function drawPellet(fx, Q, b, host) {
  const sp = hyp(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp, a = Math.atan2(uy, ux);
  const flown = b.flown || 0, range = flown + Math.max(0, b.life) * sp, hot = b.hot > 0 || (b.player && b.mk === 3 && flown < SCRAP_FULL);
  const fall = flown <= SCRAP_FULL ? 1 : clamp(1 - (flown - SCRAP_FULL) / Math.max(1, range - SCRAP_FULL), 0, 1);
  const seed = Math.abs(Math.sin(b.mx * 12.9898 + b.my * 78.233 + a * 37.719) * 43758.545) % 1;
  const rot = seed * 6.3 + (flown / 780) * (12 + 8 * seed) * (seed > 0.5 ? 1 : -1);
  const white = hot && flown < SCRAP_FULL, gc = host ? RED : white && !fx.fp ? SCRAP_WHITE : SCRAP_HOT;
  // the junk keeps at least 8 px on screen, so the cutlery and the cone still read at the camera's floor (ppu 0.5)
  let gs = Math.max(1, 8 / (11 * (fx.ppx || 1)));
  if (fx.fp && fx.player) { const px = b.x - fx.player.x, py = b.y - fx.player.y; gs = Math.min(1.1, (host ? 0.16 : 0.075) * hyp(px, py) / 11 + 0.1); }   // 3D: never big against the glass
  F[14] = 0;
  if (fall > 0.02) {
    F[0] = b.x - ux * 12; F[1] = 3; F[2] = b.y - uy * 12; F[3] = a; F[4] = (18 + 6 * fall) * gs * (fx.fp ? 1.6 : 1); F[5] = 3.4 * gs; F[6] = S_STREAK; F[7] = 0.3;
    F[15] = b.vz ? Math.atan2(b.vz, sp) : 0;
    fcol(gc); F[11] = 0.75 * fall; F[12] = 1; F[13] = 1.2; put(Q); F[15] = 0;
    F[0] = b.x - ux * 4; F[2] = b.y - uy * 4; F[3] = 0; F[4] = F[5] = (white ? 16 : 12) * (0.6 + 0.4 * fall) * gs; F[6] = S_GLOW; F[7] = 0;
    F[11] = (fx.fp && !host ? 0.35 : 0.85) * fall; F[12] = 0; F[13] = 0; put(Q);
  }
  F[0] = b.x; F[1] = 3.5; F[2] = b.y; F[3] = rot; F[4] = F[5] = 11 * gs; F[6] = S_GLYPH; F[7] = JUNK[(seed * 4) | 0]; fcol(fx.fp ? STEEL_D : STEEL); F[11] = 0.95; F[12] = 0; F[13] = 0; put(fx.fp ? fx.qAlpha : Q);   // 3D: solid junk, or a cone of it adds up to white
  if (hot && flown < SCRAP_FULL) {
    fxRandN(3);
    if (FXR[0] < fx.dtNow / 0.03) {
      PE[0] = b.x - ux * 8; PE[1] = 3; PE[2] = b.y - uy * 8; PE[3] = -ux * 40 + (FXR[1] * 2 - 1) * 20; PE[4] = 10; PE[5] = -uy * 40 + (FXR[2] * 2 - 1) * 20; PE[6] = 1;
      fx.pe(P_EMBER);
    }
  }
}

// ---- Disintegration Ray (w.beams)
function beamToggle(fx, ev) {
  const s = ev.ship, crew = !!ev.player;
  const st = s ? shipState(fx, s) : wpn(fx).demoShip;
  if (crew && fx.fp) { st.beamStart = ev.on ? fx.time : -1; if (ev.on) ownFlash(fx, muzzleOf(fx, ev, _p), ev.a || 0, 'disint', ev.mk | 0 || 1); return; }
  if (ev.on) {
    st.beamStart = fx.time;
    if (fx.near(ev.x, ev.y)) { const m = muzzleOf(fx, ev, _p); fx.glow(m.x, m.y + 1, m.z, 26 * mks(ev.mk), DIS, 1, 0.12, 1.4); fx.burst(P_MAG, crew ? 6 : 4, m.x, m.y, m.z, 160, 0.3, ev.a || 0, 0.5); }
  } else {
    st.beamStart = -1;
    if (fx.near(ev.x, ev.y)) fx.glow(ev.x, 4, ev.y, 18, DIS_HALO, 0.8, 0.15, 0.6);
  }
}
function beamOwner(fx, b) {
  const w = fx.w, s = b.owner >= 0 && w ? fx._ship(b.owner) : null;
  return s;
}
function drawBeams(fx, w, L) {
  const W2 = wpn(fx), n = L ? L.n | 0 : 0, D = W2.demo.beams;
  if (fx.fp) { FPX[1] = KEEP; for (let i = 0; i < n; i++) drawBeam3(fx, w, L[i], i); FPX[0] = FPX[1] = 0; }
  else for (let i = 0; i < n; i++) drawBeam(fx, w, L[i], i, null);
  for (let i = 0; i < D.length; i++) drawBeam(fx, w, D[i], i + 7, D[i].st);
  W2.drawn.beams = fx.frame;
}
function drawBeam(fx, w, b, i, demoSt) {
  const dx = b.x2 - b.x1, dy = b.y2 - b.y1, len = hyp(dx, dy);
  if (len < 1 || (!fx.near(b.x1, b.y1) && !fx.near(b.x2, b.y2))) return;
  const owner = demoSt ? null : beamOwner(fx, b), st = demoSt || (owner ? shipState(fx, owner) : wpn(fx).demoShip);
  const t = fx.time, heat = b.heat || 0, grow = st.beamStart < 0 ? 1 : clamp((t - st.beamStart) / 0.12, 0.05, 1);
  const seg = b.seg ? 0.6 : 1, k = mks(b.mk) * seg * grow, wob = 1 + 0.15 * Math.sin(t * 188 + i * 1.7), host = hostileOf(b);
  const a = Math.atan2(dy, dx), mx = (b.x1 + b.x2) * 0.5, my = (b.y1 + b.y2) * 0.5, Q = fx.qOver;
  // several mounts' rays meet at one end point: each is dimmer so the bundle stays magenta, not blown-out white
  const hm = owner && owner.hull ? (owner.hull.fanMounts ? 3 : owner.hull.gunMounts ? owner.hull.gunMounts.length : 1) : 1;
  const bright = seg * (hm > 1 ? 0.62 : 1), bodyW = 16 * k * (1 + 0.8 * heat) * wob, hk = heat * 0.35;
  _bc.r = DIS.r + (W.r - DIS.r) * hk; _bc.g = DIS.g + (W.g - DIS.g) * hk; _bc.b = DIS.b + (W.b - DIS.b) * hk;
  // halo (violet, or a red rim when hostile), the scrolling helix body, then the white core that fattens with heat
  F[0] = mx; F[2] = my; F[3] = a; F[12] = 1;
  F[1] = 3; F[4] = len + bodyW; F[5] = bodyW * 1.9; F[6] = S_STREAK; F[7] = 0; fcol(host ? RED : DIS_HALO); F[11] = 0.5 * bright; F[13] = 2.5; F[14] = 0; put(Q);
  F[1] = 3.1; F[4] = len; F[5] = bodyW; F[6] = S_BEAM; F[7] = 900; fcol(_bc); F[11] = bright; F[13] = 2; F[14] = 1 + (i % 7) * 0.1; put(Q);
  F[1] = 3.2; F[5] = (2 + 3 * heat) * k * wob; F[6] = S_STREAK; F[7] = 0.7; fcol(W); F[11] = 0.7 * bright; F[13] = 1.5; F[14] = 0; put(Q);
  // lens glow pulsing at 12 Hz, glare at the end point (26 u cold, 44 u at full heat)
  F[0] = b.x1; F[1] = 4; F[2] = b.y1; F[3] = 0; F[4] = F[5] = 18 * k * (0.8 + 0.25 * Math.sin(t * 75.4)); F[6] = S_GLOW; F[7] = 0; fcol(DIS); F[11] = 0.9 * seg; F[12] = 0; F[13] = 0; put(Q);
  if ((b.hit || demoSt) && (b.barrel | 0) === 0) { F[0] = b.x2; F[2] = b.y2; F[4] = F[5] = (26 + 18 * heat) * mks(b.mk) * seg * (0.9 + 0.1 * wob); fcol(DIS_CORE); F[11] = 0.85; put(Q); }
  if (b.seg) { F[0] = b.x1; F[1] = 5; F[2] = b.y1; F[3] = t * 3; F[4] = F[5] = 20; F[6] = S_STAR; F[7] = 14; fcol(DIS_CORE); F[11] = 0.9 + 0.1 * Math.sin(t * 60); put(Q); }
  // the impact, once per ray per frame (the first record of each ship, or the punch-through segment)
  if (!b.hit || (b.barrel | 0) !== 0 || st.frame === fx.frame * 2 + (b.seg ? 1 : 0)) return;
  st.frame = fx.frame * 2 + (b.seg ? 1 : 0);
  beamImpact(fx, w, b, st, owner, demoSt);
}
const _bc = new THREE.Color();
// The ray in 3D mode: the same layers along the true line from (x1, y1, z1) to (x2, y2, z2). The crew's own starts under the
// eye, so its lens glow is left out and its layers thin toward the glass (the shader's width cap).
function drawBeam3(fx, w, b, i) {
  const dx = b.x2 - b.x1, dy = b.y2 - b.y1, flat = hyp(dx, dy), z1 = b.z1 || 0, z2 = b.z2 || 0, len = hyp(flat, z2 - z1);
  if (len < 1 || (!fx.near(b.x1, b.y1) && !fx.near(b.x2, b.y2))) return;
  const owner = beamOwner(fx, b), st = owner ? shipState(fx, owner) : wpn(fx).demoShip, own = !!b.player;
  const t = fx.time, heat = b.heat || 0, grow = st.beamStart < 0 ? 1 : clamp((t - st.beamStart) / 0.12, 0.05, 1);
  const seg = b.seg ? 0.6 : 1, k = mks(b.mk) * seg * grow, wob = 1 + 0.15 * Math.sin(t * 188 + i * 1.7), host = hostileOf(b), Q = fx.qOver;
  const hm = owner && owner.hull ? (owner.hull.fanMounts ? 3 : owner.hull.gunMounts ? owner.hull.gunMounts.length : 1) : 1;
  const bright = seg * (hm > 1 ? 0.62 : 1), bodyW = 15 * k * (1 + 0.6 * heat) * wob, hk = heat * 0.3;
  _bc.r = DIS.r + (W.r - DIS.r) * hk; _bc.g = DIS.g + (W.g - DIS.g) * hk; _bc.b = DIS.b + (W.b - DIS.b) * hk;
  FPX[0] = (z1 + z2) * 0.5;
  F[0] = (b.x1 + b.x2) * 0.5; F[1] = 0; F[2] = (b.y1 + b.y2) * 0.5; F[3] = Math.atan2(dy, dx); F[12] = 1; F[15] = Math.atan2(z2 - z1, flat);
  F[4] = len + bodyW; F[5] = bodyW * 1.9; F[6] = S_STREAK; F[7] = 0; fcol(host ? RED : DIS_HALO); F[11] = 0.5 * bright; F[13] = 3; F[14] = 0; put(Q);
  F[4] = len; F[5] = bodyW; F[6] = S_BEAM; F[7] = 900; fcol(_bc); F[11] = 0.85 * bright; F[13] = 2.5; F[14] = 2.05 + (i % 7) * 0.1; put(Q);
  F[5] = (2 + 2.5 * heat) * k * wob; F[6] = S_STREAK; F[7] = 0.7; fcol(W); F[11] = 0.6 * bright; F[13] = 1.2; F[14] = 0; put(Q);
  F[12] = 0; F[13] = 0; F[15] = 0; F[3] = 0; F[6] = S_GLOW; F[7] = 0;
  if (!own || b.seg) {
    FPX[0] = z1; F[0] = b.x1; F[2] = b.y1; F[4] = F[5] = 22 * k * (0.8 + 0.25 * Math.sin(t * 75.4)); fcol(DIS); F[11] = 0.9 * seg; put(Q);
    if (host) { F[4] = F[5] = Math.max(16, 0.03 * hyp(b.x1 - fx.focusX, b.y1 - fx.focusY)); F[6] = S_STAR; F[7] = 9; F[11] = 0.8; put(Q); F[6] = S_GLOW; F[7] = 0; }
  }
  FPX[0] = z2;
  if (b.hit && (b.barrel | 0) === 0) { F[0] = b.x2; F[2] = b.y2; F[4] = F[5] = (24 + 12 * heat) * mks(b.mk) * seg * (0.9 + 0.1 * wob); fcol(DIS); F[11] = 0.7; put(Q); }
  if (!b.hit || (b.barrel | 0) !== 0 || st.frame === fx.frame * 2 + (b.seg ? 1 : 0)) return;
  st.frame = fx.frame * 2 + (b.seg ? 1 : 0);
  FPX[0] = z2 - 5;   // beamImpact's heights are about 5
  beamImpact(fx, w, b, st, owner, null);
}
// per beam per frame: no double crosses a call (the angle and heat are read from the beam), particles go through PE / FXR
function beamImpact(fx, w, b, st, owner, demo) {
  const dt = fx.dtNow, x = b.x2, y = b.y2, crew = !!b.player, S = fx.screen, heat = b.heat || 0, a = Math.atan2(y - b.y1, x - b.x1);
  if (crew && !demo) {
    if ((st.rum -= dt) <= 0) { st.rum = 0.1; S.rumble('weapons', 0.15 + 0.15 * heat, 110); }
    if (heat > 0.8) S.panelGlow('weapons', '#ff4df0', true);
  }
  const tgt = demo ? b.tgt || null : shipAt(w, x, y, 1.35, b.owner);
  if (!tgt) {   // a bubble in the way boils (60 5.2)
    const bub = bubbleNear(fx, x, y);
    if (bub) { const W2 = wpn(fx), i = W2.sB.get(bub, fx.frame); if (i >= 0) W2.sB.d[i * BK + 1] = fx.time; if (fxRand() < dt * 6) fx.p(P_BUBTRAIL, x, 5, y, fxSign() * 40, 20, fxSign() * 40); }
    return;
  }
  const shielded = demo ? !!b.shield : arcCharge(tgt, x, y) > 0;
  if (shielded) {   // the ray struggles: its last 40 u fray into three forks, magenta sparks skate over the dome
    const bx = x - Math.cos(a) * 40, by = y - Math.sin(a) * 40, Q = fx.qOver;
    for (let j = -1; j <= 1; j++) {
      const fa = a + j * 0.45 + Math.sin(fx.time * 40 + j) * 0.12, fl = 30 + 12 * fxRand();
      fstreak(Q, bx + Math.cos(fa) * fl * 0.5, 3.3, by + Math.sin(fa) * fl * 0.5, fl, 5, fa, DIS, 0.85, 0.3, 1.5);
    }
    st.accS += 10 * dt;
    while (st.accS >= 1) {
      st.accS -= 1; fxRandN(2);
      const ta = Math.atan2(y - tgt.y, x - tgt.x) + (FXR[0] < 0.5 ? R90 : -R90), sp = 80 + 80 * FXR[1];
      PE[0] = x; PE[1] = 5; PE[2] = y; PE[3] = Math.cos(ta) * sp; PE[4] = 10; PE[5] = Math.sin(ta) * sp; PE[6] = 1; fx.pe(P_MAG);
    }
    if ((st.rip -= dt) <= 0 && !demo) { st.rip = 0.15; const arc = Math.abs(wrapA(Math.atan2(y - tgt.y, x - tgt.x) - (tgt.a || 0))) < R90 ? 'fore' : 'aft'; fx.shields.ripple(fx.shieldState(tgt), tgt, arc, x, y, 6, false); }
    return;
  }
  // melting: molten droplets, flecks in the target's own hull colours peeling up, a scar that cools to soot
  targetColours(st, tgt);
  const m = 1 + heat;
  if (fx.fp) fx.glow(x, 5, y, 18 * (1 + 0.5 * heat), DIS_CORE, 0.35, 0.04, 1);
  else fx.glow(x, 5, y, 30 * (1 + 0.5 * heat), W, 0.7, 0.05, 1);
  st.accM += 14 * m * dt;
  while (st.accM >= 1) {
    st.accM -= 1; fxRandN(5);
    PE[0] = x + (FXR[0] * 2 - 1) * 6; PE[1] = 5; PE[2] = y + (FXR[1] * 2 - 1) * 6; PE[3] = (FXR[2] * 2 - 1) * 90 - Math.cos(a) * 30; PE[4] = 10 + 30 * FXR[3];
    PE[5] = (FXR[4] * 2 - 1) * 90 - Math.sin(a) * 30; PE[6] = 1; fx.pe(P_MOLTEN);
  }
  st.accF += 8 * m * dt;
  while (st.accF >= 1) {
    st.accF -= 1; fxRandN(6);
    PE[0] = x + (FXR[0] * 2 - 1) * 8; PE[1] = 6; PE[2] = y + (FXR[1] * 2 - 1) * 8; PE[3] = (FXR[2] * 2 - 1) * 30; PE[4] = 30 + 40 * FXR[3]; PE[5] = (FXR[4] * 2 - 1) * 30; PE[6] = 1;
    fx.pe(P_FLECK, FXR[5] < 0.5 ? st.tc0 : st.tc1);
  }
  if ((st.scar -= dt) <= 0 && tgt.id >= 0) {
    st.scar = 0.45;
    const c = Math.cos(tgt.a || 0), sn = Math.sin(tgt.a || 0), ddx = x - tgt.x, ddy = y - tgt.y;
    fx.decals.add(tgt.id, c * ddx + sn * ddy, -sn * ddx + c * ddy, fx.fp ? markH(tgt) : (tgt.radius || 20) * 0.45, a - (tgt.a || 0), 14 + 8 * heat, 1, 1.5);
  }
}
function bubbleNear(fx, x, y) {
  const L = fx.w && fx.w.bubbles;
  if (L) for (let i = 0; i < L.length; i++) { const q = L[i]; if (hyp(q.x - x, q.y - y) < 30) return q; }
  const D = wpn(fx).demo.bubbles;
  for (let i = 0; i < D.length; i++) { const q = D[i]; if (hyp(q.x - x, q.y - y) < 30) return q; }
  return null;
}

// ---- Bubble Blaster (w.bubbles)
function drawBubbles(fx, w, L) {
  const W2 = wpn(fx), M = W2.bubbles, D = W2.demo.bubbles;
  M.begin();
  if (fx.fp) FPX[1] = KEEP;
  if (L) for (let i = 0; i < L.length; i++) { if (fx.fp) FPX[0] = (L[i].z || 0) - 4; drawBubble(fx, W2, M, L[i]); }
  FPX[0] = 0;
  if (fx.fp && fx.player && (fx.player.bubStage | 0) >= 3) trapped(fx, w);
  FPX[1] = 0;
  for (let i = 0; i < D.length; i++) drawBubble(fx, W2, M, D[i]);
  M.end();
  W2.sB.sweep(fx.frame, null);
  W2.drawn.bubbles = fx.frame;
}
// 3D mode, the crew shut in a bubble: its wall stands before each window, along the nose and along the gun
function trapped(fx, w) {
  const s = fx.player, G = w && w.fp, t = fx.time, k = 1 + 0.03 * Math.sin(t * 5.3);
  for (let i = 0; i < 2; i++) {
    const a = i && G ? G.yaw : s.a || 0, e = i && G ? G.pitch : 0, d = 64, sz = (i ? 46 : 74) * k;
    if (i && (!G || Math.abs(wrapA(a - (s.a || 0))) < 0.35)) continue;
    F[0] = s.x + Math.cos(a) * d; F[1] = 12 + Math.sin(e) * d; F[2] = s.y + Math.sin(a) * d; F[3] = 0.12 * Math.sin(t * 2.1 + i); F[12] = 0; F[13] = 0; F[14] = 0; F[15] = 0;
    const Q = fx.qOver, sy = sz * (2 - k);
    F[4] = sz; F[5] = sy; F[6] = S_RING; F[7] = 0.013; fcol(W); F[11] = 0.6; put(Q);
    F[4] = sz * 0.965; F[5] = sy * 0.965; fcol(PINK); F[11] = 0.6; put(Q);
    F[4] = sz * 1.03; F[5] = sy * 1.03; fcol(BUB_RIM); F[11] = 0.5; put(Q);
    F[4] = sz * 0.86; F[5] = sy * 0.86; F[6] = S_ARC; F[7] = 0.12; F[3] = 2.35 + 0.1 * Math.sin(t * 1.7); fcol(W); F[11] = 1; put(Q);   // the shine, upper left
    F[7] = 0.04; F[3] = -0.8; F[11] = 0.8; put(Q);
  }
}
function drawBubble(fx, W2, M, b) {
  if (!fx.near(b.x, b.y)) return;
  const sl = W2.sB.get(b, fx.frame);
  if (sl < 0) return;
  const d = W2.sB.d, o = sl * BK, t = fx.time, dt = fx.dtNow;
  if (W2.sB.fresh) d[o + 3] = fxRand() * TAU;
  const age = BUB_LIFE - (b.life ?? BUB_LIFE), u = clamp(age / 0.12, 0, 1);
  const inflate = age >= 0.12 ? 1 : u < 0.6 ? 0.2 + 0.95 * (u / 0.6) : 1.15 - 0.15 * ((u - 0.6) / 0.4);
  const soakK = b.soakMax > 0 ? clamp(1 - b.soak / b.soakMax, 0, 1) : 0, soakT = t - d[o], boil = t - d[o + 1] < 0.1;
  const amp = (0.06 + 0.1 * soakK) * (soakT < 0.25 || boil ? 3 : 1);
  const r = 20 * mks(b.mk) * inflate, host = hostileOf(b);
  IP[0] = b.x; IP[1] = 4; IP[2] = b.y; IP[3] = 0; IP[4] = 0; IP[5] = 0; IP[6] = r;
  const i = M.put();
  if (i < 0) return;
  const X = M.ex.array, xo = i * 4;
  X[xo] = d[o + 3]; X[xo + 1] = amp; X[xo + 2] = host ? 1 : 0; X[xo + 3] = soakT < 0.3 ? 1 - soakT / 0.3 : 0;
  if (soakT < 0.3) {   // the swallowed shot swirls inside as a mote
    const ma = t * 14 + d[o + 3];
    F[0] = b.x + Math.cos(ma) * r * 0.35; F[1] = 5; F[2] = b.y + Math.sin(ma) * r * 0.35; F[3] = 0; F[4] = F[5] = 12; F[6] = S_GLOW; F[7] = 0;
    fcol(host ? PLASMA : BUB_SOAK_P); F[11] = 1 - soakT / 0.3; F[12] = 0; F[13] = 0; F[14] = 0; put(fx.qOver);
  }
  d[o + 2] += 3 * dt;
  if (d[o + 2] >= 1) {
    d[o + 2] -= 1;
    const sp = hyp(b.vx || 0, b.vy || 0) || 1;
    fxRandN(2);
    PE[0] = b.x - (b.vx / sp) * r; PE[1] = 4; PE[2] = b.y - (b.vy / sp) * r; PE[3] = (FXR[0] * 2 - 1) * 12; PE[4] = 8; PE[5] = (FXR[1] * 2 - 1) * 12; PE[6] = 0.9;
    fx.pe(P_BUBTRAIL);
  }
}
function onBubbleSoak(fx, ev) {
  const b = bubbleNear(fx, ev.x, ev.y);
  if (!b) return;
  const W2 = wpn(fx), i = W2.sB.get(b, fx.frame);
  if (i >= 0) W2.sB.d[i * BK] = fx.time;
}
function onBubblePop(fx, ev) {
  if (!fx.near(ev.x, ev.y)) return;
  const x = ev.x, y = ev.y, why = ev.why, crew = !!ev.player, nk = crew ? 1 : 0.7;
  if (why === 'expire') { fx.burst(P_DROP, 6 * nk, x, 4, y, 90, 0.4); return; }
  const mk = crew ? mkOfCrew(fx, 'gun', 'bubble') || 1 : 1, n = mkn(mk);
  fx.burst(P_DROP, 12 * n * nk, x, 4, y, 150, 0.5, 0, PI, 0, 0, 1.3);
  fx.ring(x, y, 0, 32, 0.18, W, 0.95, 4, 0.08);
  fx.burst(P_SPARK4, 3, x, 6, y, 120, 0.5);
  if (why === 'soak') fx.burst(P_MAG, 6, x, 5, y, 220, 0.3, 0, PI, 0, 0, 1, crew ? BUB_SOAK_P : PLASMA);
  if (why !== 'hit') return;
  const tgt = shipAt(fx.w, x, y, 1.9, -1);
  if (tgt && arcCharge(tgt, x, y) > 0) foam(fx, tgt, x, y);
  if (crew && mk === 3) trouble(fx, x, y, tgt);
}
function foam(fx, s, x, y) {   // the pop leaves foam sliding over the dome
  const a0 = Math.atan2(y - s.y, x - s.x), R = domeR(s);
  for (let i = 0; i < 10; i++) {
    const a = a0 + fxSign() * 0.7, sp = fxRange(40, 110), side = fxRand() < 0.5 ? R90 : -R90;
    fx.p(P_FOAM, s.x + Math.cos(a) * R, fx.fp ? fxSign() * R * 0.4 : 6, s.y + Math.sin(a) * R, Math.cos(a + side) * sp, fx.fp ? fxSign() * sp : 6, Math.sin(a + side) * sp);
  }
}
function trouble(fx, x, y, hit) {   // Bubble Trouble: bubbles thrown out to 120 u, mini pops on every neighbour
  for (let i = 0; i < 14; i++) { const a = (i * TAU) / 14 + fxSign() * 0.1, sp = 260; fx.p(P_FOAM, x, 5, y, Math.cos(a) * sp, 8, Math.sin(a) * sp, 1.5); }
  fx.ring(x, y, 0, 120, 0.35, PINK, 0.7, 4, 0.04);
  const L = fx.w && fx.w.ships;
  if (!L) return;
  for (let i = 0; i < L.length; i++) {
    const s = L[i];
    if (s === hit || s.alive === false || s.team === 'P' || hyp(s.x - x, s.y - y) - (s.radius || 20) > 120) continue;
    const h = FPX[0]; if (fx.fp) FPX[0] = s.z || 0;
    fx.after(0.15, FN.miniPop, s.x, s.y, s.radius || 20);
    FPX[0] = h;
  }
}
function bigPop(fx, s, crew) {   // a TRAPPED ship's big bubble finally bursts
  const r = s.radius || 20;
  fx.burst(P_DROP, 22, s.x, 6, s.y, 200, 0.5, 0, PI, 0, 0, 1.6);
  fx.burst(P_BUBTRAIL, 8, s.x, 8, s.y, 160, 0.5);
  fx.ring(s.x, s.y, r, r * 2.4, 0.25, W, 1, 5, 0.06);
  fx.ring(s.x, s.y, 0, r * 1.6, 0.2, PINK, 0.8, 4, 0.08);
  if (crew) callout(fx, 'POP!', s.x, s.y, '#ff9fe0');
}

// ---- Stormcaller (chain events, the emitter crawl)
function onChain(fx, ev) {
  const P = ev.pts, n = ev.n | 0, mk = ev.mk | 0 || 1, crew = !!ev.player;
  if (!P || P.length < 4) return;
  const W2 = wpn(fx), Z = W2.zaps;
  if (!fx.near(P[0], P[1]) && !fx.near(P[2], P[3])) return;
  const hostile = crew ? 0 : hostileChain(fx, P) ? 1 : 0;
  const H = fx.fp && ev.zs && ev.zs.length * 2 >= P.length ? ev.zs : null, H0 = FPX[0];   // 3D mode: a height per point
  if (H) { chain3(fx, Z, P, H, n, mk, crew, hostile); FPX[0] = H0; return; }
  if (n === 0) {   // no target: the bolt runs along the aim line and splits into three forks
    const x1 = P[2], y1 = P[3], a = Math.atan2(y1 - P[1], x1 - P[0]);
    Z.add(P[0], P[1], x1, y1, 4, 0.18, 7, 1, 0.12, 12, 1, hostile);
    for (let j = -1; j <= 1; j++) { const fa = a + j * 0.5 + fxSign() * 0.15, fl = fxRange(50, 90); Z.add(x1, y1, x1 + Math.cos(fa) * fl, y1 + Math.sin(fa) * fl, 4, 0.15, 4, 0.8, 0.25, 4, 0, hostile, 0.06); }
    fx.burst(P_ZAP, 5, x1, 4, y1, 120, 0.4);
    return;
  }
  const links = P.length / 2 - 1;
  for (let i = 0; i < links; i++) {
    const x0 = P[i * 2], y0 = P[i * 2 + 1], x1 = P[i * 2 + 2], y1 = P[i * 2 + 3], delay = i * 0.05, w0 = 7 * Math.pow(0.8, i) * mks(mk);
    Z.add(x0, y0, x1, y1, 4, 0.18, w0, 1, 0.14, 12, 1, hostile, delay);
    if (mk === 3 && i >= 3) Z.add(x0, y0, x1, y1, 4, 0.18, w0 * 0.8, 0.9, 0.2, 12, 1, hostile, delay + 0.01);   // Forked: a double bolt
    for (let b = 0, nb = 2 + (fxRand() < 0.5 ? 1 : 0); b < nb; b++) {   // side branches that die fast
      const t = fxRange(0.25, 0.75), bx = x0 + (x1 - x0) * t, by = y0 + (y1 - y0) * t, ba = Math.atan2(y1 - y0, x1 - x0) + fxSign() * 1.1, bl = fxRange(30, 70);
      Z.add(bx, by, bx + Math.cos(ba) * bl, by + Math.sin(ba) * bl, 4, 0.08, w0 * 0.5, 0.8, 0.3, 4, 0, hostile, delay);
    }
    fx.after(delay, FN.node, x1, y1, i, hostile, i === links - 1 && mk === 3 && n >= 2 ? 1 : 0);
  }
  // linger: the last shape hangs as a violet afterimage
  const lx0 = P[P.length - 4], ly0 = P[P.length - 3], lx1 = P[P.length - 2], ly1 = P[P.length - 1];
  Z.add(lx0, ly0, lx1, ly1, 3.5, 0.25, 6, 0.5, 0.12, 10, 0, 1, (links - 1) * 0.05 + 0.15);
  if (crew && n >= 3) callout(fx, 'ZAP!', P[P.length - 2], P[P.length - 1], '#cfe8ff');
}
// The same strokes between points with heights. The first link leaves from the emitter under the eye.
function chain3(fx, Z, P, H, n, mk, crew, hostile) {
  const links = P.length / 2 - 1;
  for (let i = 0; i < links; i++) {
    const x0 = P[i * 2], y0 = P[i * 2 + 1], x1 = P[i * 2 + 2], y1 = P[i * 2 + 3], z0 = H[i], z1 = H[i + 1], delay = i * 0.05, w0 = 7.5 * Math.pow(0.8, i) * mks(mk);
    FPX[0] = 0;
    Z.add(x0, y0, x1, y1, z0, 0.18, i ? w0 : w0 * 0.75, 1, i ? 0.1 : 0.05, i ? 12 : 16, 1, hostile, delay, z1);
    if (n && mk === 3 && i >= 3) Z.add(x0, y0, x1, y1, z0, 0.18, w0 * 0.8, 0.9, 0.2, 12, 1, hostile, delay + 0.01, z1);
    for (let b = 0, nb = 2 + (fxRand() < 0.5 ? 1 : 0); b < nb; b++) {
      const t = fxRange(0.35, 0.8), bx = x0 + (x1 - x0) * t, by = y0 + (y1 - y0) * t, bz = z0 + (z1 - z0) * t, ba = Math.atan2(y1 - y0, x1 - x0) + fxSign() * 1.1, bl = fxRange(30, 70);
      Z.add(bx, by, bx + Math.cos(ba) * bl, by + Math.sin(ba) * bl, bz, 0.1, w0 * 0.5, 0.8, 0.3, 4, 0, hostile, delay, bz + fxSign() * bl);
    }
    if (!n) {   // no target: it splits into forks at the end of the reach
      const a = Math.atan2(y1 - y0, x1 - x0);
      for (let j = -1; j <= 1; j++) { const fa = a + j * 0.5 + fxSign() * 0.15, fl = fxRange(50, 90); Z.add(x1, y1, x1 + Math.cos(fa) * fl, y1 + Math.sin(fa) * fl, z1, 0.15, 4, 0.8, 0.25, 4, 0, hostile, 0.06, z1 + fxSign() * 50); }
      FPX[0] = z1 - 4; fx.burst(P_ZAP, 5, x1, 4, y1, 120, 0.4);
      return;
    }
    FPX[0] = z1 - 5;
    fx.after(delay, FN.node, x1, y1, i, hostile, i === links - 1 && mk === 3 && n >= 2 ? 1 : 0);
  }
  if (crew && n >= 3) callout(fx, 'ZAP!', P[P.length - 2], P[P.length - 1], '#cfe8ff');
}
// the chain event names no firer: the ship whose hull holds the muzzle point fired it (an AI on the crew's side is friendly)
function hostileChain(fx, P) { const s = shipAt(fx.w, P[0], P[1], 1.8, -1); return s ? s.team !== 'P' : true; }
// per victim: a node flash, a ring, 0.35 s of arcs skittering over the hull, sparks; Forked's thunderclap on the last
function stormNode(fx, x, y, i, hostile, clap) {
  const W2 = wpn(fx), s = shipAt(fx.w, x, y, 1.2, -1), r = s ? s.radius || 20 : 20;
  fx.star(x, 6, y, 26, hostile ? STORM_H_IN : STORM_IN, 1, 0.12, 14, fxRand());
  fx.ring(x, y, 0, 40, 0.15, hostile ? STORM_H_IN : STORM_IN, 0.9, 4, 0.08);
  fx.burst(P_ZAP, 8, x, 5, y, 140, 0.5);
  for (let k = 0; k < 5; k++) {
    const a = fxRand() * TAU, d = r * fxRange(0.2, 0.75), l = fxRange(12, 20), b = a + fxSign() * 1.5, cx = x + Math.cos(a) * d, cy = y + Math.sin(a) * d;
    if (fx.fp) { const q = r * 0.5 * fxSign(); W2.zaps.add(cx, cy, cx + Math.cos(b) * l, cy + Math.sin(b) * l, 5 + q, fxRange(0.12, 0.35), 3, 0.9, 0.35, 4, 0, hostile, k * 0.06, 5 + q + fxSign() * l); }
    else W2.zaps.add(cx, cy, cx + Math.cos(b) * l, cy + Math.sin(b) * l, r * 0.5, fxRange(0.12, 0.35), 2.5, 0.9, 0.35, 4, 0, hostile, k * 0.06);
  }
  if (s && arcCharge(s, x, y) > 0) fx.hex(x, 8, y, 44, STORM_IN, 0.9, 0.18);
  if (clap) { fx.ring(x, y, 0, 90, 0.2, hostile ? STORM_H_IN : STORM_IN, 0.9, 5, 0.03); fx.burst(P_ZAP, 12, x, 6, y, 220, 0.5); }
}
// while a Stormcaller trigger is held: three little arcs crawl around each emitter
function stormCrawl(fx, w, dt) {
  const L = w && w.ships, W2 = wpn(fx);
  if (!L) return;
  if ((W2.crawl -= dt) > 0) return;
  W2.crawl = 0.08;
  for (let i = 0; i < L.length; i++) {
    const s = L[i], g = s.tech && s.tech.gun;
    if (!g || g.id !== 'storm' || s.alive === false || !s.ctl || !s.ctl.fire || !fx.near(s.x, s.y)) continue;
    const v = fx.view(s.id), host = s.team !== 'P' ? 1 : 0, nb = Math.min(4, (s.hull && s.hull.gunMounts && s.hull.gunMounts.length) || 1);
    for (let b = 0; b < nb; b++) {
      if (fx.fp && crewShip(fx, s)) continue;   // the crew's own emitter is under the glass
      const p = v && v.anchorWorld ? v.anchorWorld('muzzle', b, _p) : fx.anchor(s, 'gun', b, _p);
      const a = fxRand() * TAU, a2 = a + fxRange(1.2, 2.2);
      W2.zaps.add(p.x + Math.cos(a) * 9, p.z + Math.sin(a) * 9, p.x + Math.cos(a2) * 9, p.z + Math.sin(a2) * 9, p.y + 3, 0.1, 2.2, 0.9, 0.4, 4, 0, host);
    }
  }
}

// ---- Scrap Cannon impacts
function scrapHit(fx, ev) {
  const s = ev.ship;
  if (!s || s.id == null || !fx.near(ev.x, ev.y)) return;
  if (fxRand() < 0.25) {   // a bit of junk sticks in the hull for 2 s
    const c = Math.cos(s.a || 0), sn = Math.sin(s.a || 0), dx = ev.x - s.x, dy = ev.y - s.y;
    fx.decals.add(s.id, c * dx + sn * dy, -sn * dx + c * dy, fx.fp ? markH(s) : (s.radius || 20) * 0.5, fxRand() * TAU, 11, 2 + JUNK[(fxRand() * 4) | 0], 2, IRON);
  }
  fx.burst(P_SCRAP, 3, ev.x, 5, ev.y, 120, 0.5);
}
function scrapBlam(fx, s, x, y, crew) {   // five or more pellets from one blast on one ship
  const st = shipState(fx, s);
  if (fx.time - st.blamT > 0.15) { st.blamT = fx.time; st.blamN = 0; }
  if (++st.blamN !== 5) return;
  fx.ring(x, y, 0, 50, 0.12, SCRAP_WHITE, 0.95, 5, 0.08);
  fx.q(Q_DUST, x, 8, y, 1.2, fxRand() * TAU, 0, 4, 0);
  if (crew) callout(fx, 'KA-BLAM!', x, y, '#ffb347');
}
function scrapRicochet(fx, s, x, y) {   // pellets glance off the dome at the reflected angle, dim, tumbling
  const n = Math.atan2(y - s.y, x - s.x), a = n + fxSign() * 0.7, sp = fxRange(180, 300);
  const q = fx.qOver.add(S_GLYPH, x, 5, y, 10, 10, 8, 8, fxRand() * TAU, STEEL.r, STEEL.g, STEEL.b, 0.6, 0, 0.3, JUNK[(fxRand() * 4) | 0], 0, 0, 0, 0, false);
  fx.qOver.setVel(q, Math.cos(a) * sp, 10, Math.sin(a) * sp, 2); fx.qOver.setSpin(q, fxSign() * 18);
}

// ================================================================ heavy weapons (60 5.3)
function onHeavy(fx, ev) {
  const crew = !!ev.player, S = fx.screen, wid = ev.wid;
  if (crew) S.panelGlow('weapons', wid === 'singularity' ? '#b56bff' : wid === 'swarm' ? '#ff9fe0' : wid === 'kegs' ? '#ffb347' : '#ffb02e');
  if (wid === 'swarm') {
    if (crew) { const W2 = wpn(fx), e = techMk('swarm', ev.mk | 0 || 1); W2.cuddle.n = e ? e.n : 6; W2.cuddle.hits = 0; W2.cuddle.t = fx.time; }
    const T = ev.targets;   // the volley divides: a heart over every target
    if (T) for (let i = 0; i < T.length; i++) {
      const s = fx._ship(T[i]);
      if (!s || !fx.near(s.x, s.y)) continue;
      const q = fx.qOver.add(S_GLYPH, s.x, (s.radius || 20) + 16 + (fx.fp ? (s.z || 0) - FPX[0] : 0), s.y, 4, 4, fx.fp ? 34 : 18, fx.fp ? 34 : 18, 0, (crew ? PINK : RED).r, (crew ? PINK : RED).g, (crew ? PINK : RED).b, 1, 0, 0.3 + i * 0.06, GLYPH.heart, 0, 0, 2, 1, false);
      fx.qOver.setVel(q, s.vx || 0, 0, s.vy || 0, 0);
    }
    return;
  }
  if (!fx.near(ev.x, ev.y)) return;
  if (wid === 'singularity') { fx.ring(ev.x, ev.y, 0, 40, 0.2, TORP, 1, 4, 0.08); fx.glow(ev.x, 5, ev.y, 30, TORP, 0.9, 0.15); }
}

// ---- Cuddle Swarm (w.rockets)
function drawRockets(fx, w, L) {
  const W2 = wpn(fx), M = W2.rockets, D = W2.demo.rockets;
  M.begin();
  if (fx.fp) FPX[1] = KEEP;
  if (L) for (let i = 0; i < L.length; i++) { if (fx.fp) FPX[0] = (L[i].z || 0) - 5; drawRocket(fx, W2, M, L[i]); }
  FPX[0] = FPX[1] = 0;
  for (let i = 0; i < D.length; i++) drawRocket(fx, W2, M, D[i]);
  M.end();
  W2.sR.sweep(fx.frame, W2._relR || (W2._relR = (i) => fx.ribbons.release(W2.sR.d[i * RK])));
  W2.drawn.rockets = fx.frame;
}
// 3D mode: what the crew fires leaves from under the glass, so a toy is drawn small there and grows as it goes
function launchK(fx, e, d0, d1, k0) {
  if (!e.player || !fx.player) return 1;
  return clamp((hyp(fx.player.x - e.x, fx.player.y - e.y) - d0) / (d1 - d0), k0, 1);
}
function drawRocket(fx, W2, M, r) {
  const sl = W2.sR.get(r, fx.frame);
  if (sl < 0) return;
  const d = W2.sR.d, o = sl * RK, host = hostileOf(r), t = fx.time, dt = fx.dtNow;
  if (W2.sR.fresh) {   // launch pop: confetti and a little pink ring; then a pastel ribbon
    const ci = ((r.idx | 0) + ((r.volley | 0) % 6)) % 6;
    d[o + 1] = ci; d[o + 3] = fxRand() * TAU;
    const pc = PASTEL[ci];
    d[o] = fx.ribbons.alloc(3, pc, host ? RED : pc, 0.8, 0.35, true);
    if (fx.near(r.x, r.y)) { fx.burst(P_CONF, 3, r.x, 5, r.y, 90, 0.5, 0, PI, 0, 0, 1, PASTEL[(ci + 2) % 6]); fx.ring(r.x, r.y, 0, 14, 0.15, host ? RED : PINK, 0.9, 4, 0.1); }
  }
  if (!fx.near(r.x, r.y)) return;
  const a = r.a || 0, c = Math.cos(a), s = Math.sin(a), blind = r.blind > 0, k = mks(r.mk);
  const wig = (blind ? 6 : 3) * Math.sin(t * TAU * 9 + d[o + 3]);   // render-only wiggle, sideways
  const x = r.x - s * wig, y = r.y + c * wig;
  IP[0] = x; IP[1] = 5; IP[2] = y; IP[3] = a + Math.cos(t * TAU * 9 + d[o + 3]) * 0.25; IP[4] = t * 9 + d[o + 3]; IP[5] = 0; IP[6] = k;   // spins about its long axis
  if (fx.fp) {   // bigger toys, nose along the climb (from the height it gained, eased)
    const z = r.z || 0, ds = Math.max(1, (r.speed || 300) * dt);
    if (W2.sR.fresh) d[o + 4] = z;
    if (dt > 0) d[o + 5] += (Math.atan2(z - d[o + 4], ds) - d[o + 5]) * Math.min(1, dt * 12);
    d[o + 4] = z; IP[7] = d[o + 5]; IP[6] = 1.5 * k;
    IP[6] *= launchK(fx, r, 20, 190, 0.04);
    if (host && fx.player) {   // a rocket coming for the crew wears a red lamp
      const dd = hyp(fx.player.x - r.x, fx.player.y - r.y);
      F[0] = x; F[1] = 5; F[2] = y; F[3] = 0; F[4] = F[5] = Math.max(22, 0.034 * dd) * (0.8 + 0.2 * Math.sin(t * 22 + d[o + 3])); F[6] = S_GLOW; F[7] = 0; fcol(RED); F[11] = 0.7; F[12] = 0; F[13] = 0; F[14] = 0; put(fx.qOver);
    }
  }
  const i = M.put();
  if (i >= 0) { M.colA(i, PASTEL[d[o + 1] | 0]); M.colB(i, host ? RED : W); }
  RH[0] = x - c * 6 * k; RH[1] = 4; RH[2] = y - s * 6 * k; ribHead(fx.ribbons, d[o] | 0);
  d[o + 2] += dt;
  if (d[o + 2] >= 0.05) {
    d[o + 2] -= 0.05;
    fxRandN(2);
    PE[0] = x - c * 8; PE[1] = 4; PE[2] = y - s * 8; PE[3] = -c * 30 + (FXR[0] * 2 - 1) * 10; PE[4] = 6; PE[5] = -s * 30 + (FXR[1] * 2 - 1) * 10; PE[6] = 1;
    fx.pe(P_HEART, host ? RED : null);
  }
  if (blind) { F[0] = x; F[1] = 16; F[2] = y; F[3] = 0; F[4] = F[5] = 14; F[6] = S_GLYPH; F[7] = GLYPH['?']; fcol(W); F[11] = 1; F[12] = 0; F[13] = 0; F[14] = 0; put(fx.qOver); }
}
function onRocketPop(fx, ev) {
  if (!fx.near(ev.x, ev.y)) return;
  const x = ev.x, y = ev.y, crew = !!ev.player;
  if (!ev.hit) {
    if (ev.why === 'scrap') { explode(fx, 'XS', x, y, 8, 'adv'); return; }   // swatted by junk
    fx.burst(P_PUFF, 3, x, 5, y, 50, 0.4);
    return;
  }
  // a poof, not a boom: pink-white glow, hearts and spark4s, confetti, fluff, a pink ring; hearts drift up after
  fx.glow(x, 6, y, 40, PINK_W, 1, 0.12, 1.3);
  fx.burst(P_HEART_POP, crew ? 7 : 5, x, 6, y, 150, 0.6);
  fx.burst(P_SPARK4, 3, x, 6, y, 160, 0.5);
  for (let i = 0; i < 6; i++) { const a = fxRand() * TAU, sp = fxRange(60, 180); fx.p(P_CONF, x, 8, y, Math.cos(a) * sp, fxRange(10, 50), Math.sin(a) * sp, 1, PASTEL[i % 6]); }
  for (let i = 0; i < 3; i++) { const a = fxRand() * TAU; fx.q(Q_FLUFF, x, 9 + i, y, 1, a, Math.cos(a) * 30, 4, Math.sin(a) * 30); }
  fx.ring(x, y, 0, 45, 0.2, crew ? PINK : RED, 0.9, 4, 0.07);
  if (!crew) return;
  fx.screen.shake(2, 8);
  const W2 = wpn(fx), C2 = W2.cuddle;
  if (fx.time - C2.t < 8 && ++C2.hits === C2.n) callout(fx, 'CUDDLED!', x, y, '#ff9fe0');
  if (mkOfCrew(fx, 'heavy', 'swarm') === 3) {   // Hug Pile: the third and later hit on one ship within 2 s
    const s = shipAt(fx.w, x, y, 1.9, fx.player ? fx.player.id : -1);
    if (s) {
      const st = shipState(fx, s), H = st.hugs;
      H[st.hugI++ % 4] = fx.time;
      let n = 0;
      for (let i = 0; i < 4; i++) if (fx.time - H[i] <= 2 && H[i] > 0) n++;
      if (n >= 3) { fx.glyphQ(GLYPH.heart, x, 14, y, 4, PINK, 1, 0.3, true, 0, 0, 70, 1); fx.burst(P_HEART_POP, 16, x, 8, y, 200, 0.6); }
    }
  }
}

// ---- Singularity Torpedo (w.torps, w.wells)
function drawTorps(fx, w, L) {
  const W2 = wpn(fx), M = W2.torps, D = W2.demo.torps;
  M.begin();
  if (fx.fp) FPX[1] = KEEP;
  if (L) for (let i = 0; i < L.length; i++) { if (fx.fp) FPX[0] = (L[i].z || 0) - 5; drawTorp(fx, W2, M, L[i]); }
  FPX[0] = FPX[1] = 0;
  for (let i = 0; i < D.length; i++) drawTorp(fx, W2, M, D[i]);
  M.end();
  W2.sT.sweep(fx.frame, W2._relT || (W2._relT = (i) => fx.ribbons.release(W2.sT.d[i * TK])));
  W2.drawn.torps = fx.frame;
}
function drawTorp(fx, W2, M, e) {
  const sl = W2.sT.get(e, fx.frame);
  if (sl < 0) return;
  const d = W2.sT.d, o = sl * TK, host = hostileOf(e), t = fx.time, k = mks(e.mk);
  if (W2.sT.fresh) { d[o] = fx.ribbons.alloc(5, host ? RED : TORP, DIS_HALO, 0.8, 0.4, false); d[o + 1] = fxRand() * TAU; }
  if (!fx.near(e.x, e.y)) return;
  IP[0] = e.x; IP[1] = 5; IP[2] = e.y; IP[3] = t * 2; IP[4] = 0; IP[5] = 0; IP[6] = fx.fp ? k * launchK(fx, e, 0, 170, 0.15) : k;
  const i = M.put();
  if (i >= 0) M.colA(i, W);
  RH[0] = e.x; RH[1] = 3; RH[2] = e.y; ribHead(fx.ribbons, d[o] | 0);
  const Qa = fx.qAlpha, Q = fx.qOver;
  F[0] = e.x; F[1] = 1; F[2] = e.y; F[3] = 0; F[4] = F[5] = 26 * k; F[6] = S_DISC; F[7] = 0.4; fcol(BLACK); F[11] = 0.5; F[12] = 1; F[13] = 0; F[14] = 0; put(Qa);
  F[1] = 4; F[4] = F[5] = 34 * k; F[6] = S_GLOW; F[7] = 0; fcol(host ? RED : TORP); F[11] = 0.55; F[12] = 0; put(Q);
  F[1] = 6; F[4] = F[5] = 7; fcol(W); F[11] = 1;
  for (let j = 0; j < 2; j++) { const a = t * 6 + d[o + 1] + j * PI; F[0] = e.x + Math.cos(a) * 15 * k; F[2] = e.y + Math.sin(a) * 15 * k; put(Q); }
}
function drawWells(fx, w, L) {
  const W2 = wpn(fx), D = W2.demo.wells;
  if (fx.fp) FPX[1] = KEEP;
  if (L) for (let i = 0; i < L.length; i++) { if (fx.fp) FPX[0] = (L[i].z || 0) - 3; drawWell(fx, W2, w, L[i]); }
  FPX[0] = FPX[1] = 0;
  for (let i = 0; i < D.length; i++) drawWell(fx, W2, w, D[i]);
  W2.sW.sweep(fx.frame, null);
  W2.drawn.wells = fx.frame;
}
function drawWell(fx, W2, w, e) {
  const sl = W2.sW.get(e, fx.frame);
  if (sl < 0) return;
  const d = W2.sW.d, o = sl * WK, dt = fx.dtNow, R = e.r || 360, B = e.blast || 180, host = hostileOf(e);
  const dur = e.dur || 2.5, prog = clamp((e.t || 0) / dur, 0, 1), left = dur - (e.t || 0);
  const k = left < 0.25 ? 0.1 + 0.9 * clamp(left / 0.25, 0, 1) : 1;   // every layer contracts in the last 0.25 s
  d[o + 7] = e.x; d[o + 8] = e.y; d[o + 9] = R; d[o + 10] = e.eaten || 0; d[o + 11] = e.mk | 0; d[o + 5] = host ? 1 : 0;
  const rate = 3 + 5 * prog * prog;
  d[o] += rate * dt; d[o + 1] -= (2 + 6 * prog * prog) * dt;
  if (!fx.near(e.x, e.y)) return;
  const Q = fx.qOver, Qu = fx.qUnder, Qa = fx.qAlpha, t = fx.time, col = host ? RED : TORP;
  // the hole, the swirls, the wobbling accretion ring, the pull and blast footprints (rings: 2r / 0.85 across)
  F[0] = e.x; F[2] = e.y; F[12] = 1; F[14] = 0;
  F[1] = 1.5; F[3] = 0; F[4] = F[5] = 0.2 * R * k; F[6] = S_DISC; F[7] = 0.3; fcol(BLACK); F[11] = 0.85; F[13] = 0; put(Qa);
  F[1] = 2; F[3] = d[o]; F[4] = F[5] = 1.8 * R * k; F[6] = S_SWIRL; F[7] = 0.6; fcol(col); F[11] = 0.35; put(Q);
  F[1] = 2.1; F[3] = d[o + 1]; F[4] = F[5] = 1.4 * R * k; F[7] = -0.45; fcol(host ? RED : DIS_HALO); put(Q);
  const ra = 0.14 * R * k * (1 + 0.04 * Math.sin(t * 9.3));
  F[1] = 3; F[3] = 0; F[4] = F[5] = (2 * ra) / 0.85; F[6] = S_RING; F[7] = fx.fp ? 0.09 : 0.12; fcol(col); F[11] = fx.fp ? 0.75 : 0.9; F[13] = 2; put(Q);
  F[1] = 3.1; F[4] = F[5] = (2 * ra * 0.97) / 0.85; F[7] = fx.fp ? 0.015 : 0.05; fcol(W); if (fx.fp) F[11] = 0.6; F[13] = 1.5; put(Q);
  F[1] = fx.fp ? 3 : -6; F[3] = t * 0.5; F[4] = F[5] = (2 * R * k) / 0.85; F[6] = S_DASH; F[7] = 24; fcol(col); F[11] = 0.5; F[13] = 2.5; put(Qu);
  const hz = 1 + 5 * prog;
  d[o + 6] += hz * dt;
  F[1] = fx.fp ? 3 : -6.5; F[3] = 0; F[4] = F[5] = (2 * B * k) / 0.85; F[6] = S_RING; F[7] = 0.012; F[11] = 0.15 + 0.35 * (Math.sin(d[o + 6] * TAU) > 0 ? 1 : 0.15); put(Qu);
  // Event Horizon: a bright bead on the ring for every swallowed thing
  if ((e.mk | 0) === 3) {
    F[1] = 4; F[4] = F[5] = 10; F[6] = S_GLOW; F[7] = 0; fcol(W); F[11] = 1; F[12] = 0; F[13] = 0;
    for (let j = 0, n = Math.min(10, e.eaten || 0); j < n; j++) { const a = t * 3 + (j * TAU) / 10; F[0] = e.x + Math.cos(a) * ra; F[2] = e.y + Math.sin(a) * ra; if (fx.fp) F[1] = 3 + Math.sin(a * 2) * ra * 0.5; put(Q); }
  }
  // 60 streaks a second spiralling in from the rim
  d[o + 2] += 60 * dt * fx.quality;
  SP[0] = e.x; SP[1] = e.y; SP[2] = R * k;
  while (d[o + 2] >= 1) { d[o + 2] -= 1; W2.spirals.add(1, host); }
  // ships inside shed bits toward the core; the crew's ship shakes harder as the clock runs out
  const L = w && w.ships;
  if (!L) return;
  d[o + 3] += 5 * dt;
  const shed = d[o + 3] >= 1;
  if (shed) d[o + 3] -= 1;
  for (let i = 0; i < L.length; i++) {
    const s = L[i];
    if (s.alive === false) continue;
    const dx = e.x - s.x, dy = e.y - s.y, dd = hyp(dx, dy);
    if (dd >= R || dd < 1) continue;
    if (shed) { const hz3 = fx.fp ? (s.z || 0) - FPX[0] : 5; PE[0] = s.x; PE[1] = hz3; PE[2] = s.y; PE[3] = (dx / dd) * 160; PE[4] = fx.fp ? (-hz3 / dd) * 160 : 4; PE[5] = (dy / dd) * 160; PE[6] = 0.8; fx.pe(P_VIOLET); }
    if (s === fx.player) fx.screen.shake(90 * dt, 2 + 6 * prog);
  }
}
function wellSlotNear(W2, x, y) {
  const S = W2.sW, d = S.d;
  let best = -1, bd = 60;
  for (let i = 0; i < S.cap; i++) { if (S.obj[i] === null) continue; const dd = hyp(d[i * WK + 7] - x, d[i * WK + 8] - y); if (dd < bd) { bd = dd; best = i; } }
  return best;
}
function onWellOpen(fx, ev) {
  if (!fx.near(ev.x, ev.y)) return;
  const R = ev.r || 360, col = ev.team !== 'P' && !ev.player ? RED : TORP;
  fx.glow(ev.x, 5, ev.y, 70, W, 1, 0.12, 1.4);
  fx.ring(ev.x, ev.y, R * 0.5, R * 0.14, 0.25, col, 0.9, 3, 0.05);
  fx.burst(P_VIOLET, 14, ev.x, 5, ev.y, 260, 0.3);
}
function onWellSwallow(fx, ev) { if (fx.near(ev.x, ev.y)) { const W2 = wpn(fx), i = wellSlotNear(W2, ev.x, ev.y), R = i >= 0 ? W2.sW.d[i * WK + 9] : 360; fx.glow(ev.x, 6, ev.y, 0.2 * R * 1.6, W, 1, 0.08, 1.2); } }
function onImplode(fx, ev) {
  const x = ev.x, y = ev.y, B = ev.r || 180, crew = !!ev.player, S = fx.screen, near = fx.nearness(x, y);
  const W2 = wpn(fx), si = wellSlotNear(W2, x, y), d = W2.sW.d;
  const R = si >= 0 ? d[si * WK + 9] : B * 2, beads = si >= 0 && d[si * WK + 11] === 3 ? Math.min(10, d[si * WK + 10]) : 0, host = si >= 0 ? d[si * WK + 5] > 0 : !crew;
  if (near > 0) { S.shake(18 * near); S.rumble(null, 0.7 * near, 200); }
  const p = fx.player;
  if (p && hyp(p.x - x, p.y - y) < 900) S.flash('#b56bff', 0.35);
  if (crew && (ev.n | 0) >= 1) S.hitStop(50);
  if (crew && (ev.n | 0) >= 2) callout(fx, 'FWOOMP!', x, y, '#b56bff');
  if (!fx.near(x, y)) return;
  const g = 1 + 0.04 * beads, col = host ? RED : TORP;
  fx.glow(x, 8, y, 2.4 * B * g, W, 1, 0.12, 1.2);
  fx.glow(x, 7, y, 2.0 * B * g, col, 0.7, 0.2, 1.3);
  fx.ring(x, y, R, 0, 0.15, W, 0.8, 3, 0.03);
  fx.ring(x, y, 0, 1.4 * B * g, 0.45, W, 1, 5, 0.04);
  fx.after(0.06, FN.ring2, x, y, 1.4 * B * g, host ? 1 : 0);
  fx.burst(P_VIOLET, 40, x, 6, y, 360, 0.4);
  fx.glow(x, 2, y, 1.6 * B, col, 0.15, 1.5, 1.05);   // linger: a violet haze and a few slow motes
  fx.burst(P_MOTE, 6, x, 6, y, 40, 0.5);
}

// ---- Dragonfire (w.flames)
function drawFlames(fx, w, L) {
  const W2 = wpn(fx), D = W2.demo.flames, n = (L ? L.length : 0) + D.length;
  if (L) for (let i = 0; i < L.length; i++) {
    if (!fx.fp) { drawFlame(fx, W2, w, L[i], n); continue; }
    FPX[0] = (L[i].z || 0) - 5; FPX[1] = KEEP; drawFlame3(fx, W2, w, L[i], n);
  }
  FPX[0] = FPX[1] = 0;
  for (let i = 0; i < D.length; i++) drawFlame(fx, W2, w, D[i], n);
  W2.sF.sweep(fx.frame, null);
  W2.drawn.flames = fx.frame;
}
function drawFlame(fx, W2, w, f, nAlive) {
  const sl = W2.sF.get(f, fx.frame);
  if (sl < 0) return;
  const d = W2.sF.d, o = sl * FK, dt = fx.dtNow, host = hostileOf(f);
  const len = f.len || 380, half = f.half || 0.35, grow = Math.min(1, ((f.t || 0) + 0.02) / 0.15), Lc = len * (0.3 + 0.7 * grow);
  const a = f.a || 0, c = Math.cos(a), s = Math.sin(a);
  d[o + 6] = f.owner ?? -1; d[o + 7] = f.x; d[o + 8] = f.y; d[o + 9] = a; d[o + 10] = Lc; d[o + 11] = half; d[o + 12] = host ? 1 : 0;
  if (f.player && !f._demo) { fx.screen.panelGlow('weapons', '#ffb02e', true); if ((d[o + 5] -= dt) <= 0) { d[o + 5] = 0.1; fx.screen.rumble('weapons', 0.35, 120); } }
  if (!fx.near(f.x, f.y)) return;
  const Q = fx.qUnder, fl = 0.75 + 0.25 * Math.sin(fx.time * 47 + sl) * Math.sin(fx.time * 23);
  // the footprint: a flickering wedge in the cone's exact shape (danger red when hostile), and the nozzle glow
  F[3] = a; F[6] = S_WEDGE; F[12] = 1; F[14] = 0;
  F[0] = f.x + c * Lc * 0.5; F[1] = -4; F[2] = f.y + s * Lc * 0.5; F[4] = Lc; F[5] = 2 * Lc * Math.sin(half); F[7] = half; fcol(host ? RED : FIRE_W); F[11] = 0.24 * fl; F[13] = 2.5; put(Q);
  // a hot inner tongue over it, two thirds as long and flickering in length (the readable core of the flame)
  const Li = Lc * (0.55 + 0.12 * fl);
  F[0] = f.x + c * Li * 0.5; F[1] = 4; F[2] = f.y + s * Li * 0.5; F[4] = Li; F[5] = 2 * Li * Math.sin(half * 0.55); F[7] = half * 0.55; fcol(FIRE_GOLD); F[11] = 0.3 * fl; F[13] = 0; put(fx.qOver);
  F[0] = f.x; F[1] = 5; F[2] = f.y; F[3] = 0; F[4] = F[5] = (8 + 12 * grow) * 1.6 * (0.9 + 0.1 * fl); F[6] = S_GLOW; F[7] = 0; fcol(FIRE_Y); F[11] = 1; F[12] = 0; put(fx.qOver);
  // 140 flames a second (90 with more than two cones alive), fast enough to fill the cone; one in three ends emerald
  const owner = f.owner >= 0 && w ? fx._ship(f.owner) : null, ovx = owner ? owner.vx || 0 : 0, ovy = owner ? owner.vy || 0 : 0;
  d[o] += (nAlive > 2 ? 90 : 140) * dt * fx.quality;
  while (d[o] >= 1) {
    d[o] -= 1;
    fxRandN(4);
    const t = a + (FXR[0] * 2 - 1) * half * 0.85, sp = (Lc * 1.6 / 0.67) * (0.55 + 0.45 * FXR[1]);
    PE[0] = f.x; PE[1] = 5; PE[2] = f.y; PE[3] = Math.cos(t) * sp + ovx; PE[4] = -5 + 20 * FXR[2]; PE[5] = Math.sin(t) * sp + ovy; PE[6] = 1;
    fx.pe(FXR[3] < 0.33 ? P_FLAME_G : P_FLAME);
  }
  d[o + 1] += 30 * dt;   // smoke at the far end
  while (d[o + 1] >= 1) {
    d[o + 1] -= 1; fxRandN(2);
    const t = a + (FXR[0] * 2 - 1) * half, r = Lc * (0.75 + 0.25 * FXR[1]);
    PE[0] = f.x + Math.cos(t) * r; PE[1] = 12; PE[2] = f.y + Math.sin(t) * r; PE[3] = c * 30; PE[4] = 10; PE[5] = s * 30; PE[6] = 1; fx.pe(P_SMOKE);
  }
  d[o + 2] += 20 * dt;   // embers
  while (d[o + 2] >= 1) {
    d[o + 2] -= 1; fxRandN(4);
    const t = a + (FXR[0] * 2 - 1) * half, r = Lc * (0.2 + 0.7 * FXR[1]);
    PE[0] = f.x + Math.cos(t) * r; PE[1] = 8; PE[2] = f.y + Math.sin(t) * r; PE[3] = c * 60 + (FXR[2] * 2 - 1) * 30; PE[4] = 20; PE[5] = s * 60 + (FXR[3] * 2 - 1) * 30; PE[6] = 1; fx.pe(P_EMBER_L);
  }
  NUM[0] = a; NUM[1] = half; NUM[2] = Lc;
  flameWash(fx, w, f, d, o);
}
// The cone in 3D mode: round, along (f.a, f.pitch). From outside it is a fan with a hot tongue, turned to the eye. The crew
// look down the middle of their own, so theirs is a stream: puffs born well ahead of the glass, thinner and redder (additive
// fire piles up to white), and two flickering tongues from the nozzle under the eye. The crosshair stays readable.
const P_JET = pstyle({ c0: '#ffd27a', cm: '#ff7a1a', c1: '#d9300f', life: 0.62, lifeJ: 0.4, s0: 12, s1: 52, sizeJ: 0.6, drag: 1.4, a0: 0.5, a1: 0.12, low: true });
const P_JET_G = pstyle({ c0: '#ffe07a', cm: '#ff8a1a', c1: '#3fd35a', life: 0.62, lifeJ: 0.4, s0: 12, s1: 44, sizeJ: 0.6, drag: 1.4, a0: 0.5, a1: 0.2, low: true });
// The body of the fire: balls of flame running out along the cone, solid enough to have a colour (they are drawn with
// alpha; light alone piles up to white), each with a brighter heart. A ball's place in the cone is a hash of its number.
const FBALLS = 26, FC0 = C('#ffe27a'), FC1 = C('#ff8a1f'), FC2 = C('#b3230f'), FCH = C('#ff5a2a');
function jetBody(fx, f, L, half, own, host, sd) {
  const a = f.a || 0, P = f.pitch || 0, t = fx.time * 1.7, d0 = own ? 34 : 8, Qa = fx.qAlpha, Q = fx.qOver;
  F[3] = 0; F[12] = 0; F[13] = 0; F[14] = 0; F[15] = 0;
  for (let i = 0; i < FBALLS; i++) {
    const ph = t + i / FBALLS, cy = Math.floor(ph), u = ph - cy, h1 = Math.abs(Math.sin(i * 12.9898 + cy * 7.31 + sd) * 43758.5453) % 1, h2 = Math.abs(Math.sin(i * 78.233 + cy * 3.17 + sd) * 24634.6345) % 1;
    const r = Math.sqrt(h1) * half * (own ? 0.95 : 0.8), q = h2 * TAU + u * 1.4, ta = a + Math.cos(q) * r, te = P + Math.sin(q) * r, ce = Math.cos(te), dd = d0 + (L - d0) * u;
    const fade = Math.min(1, u * 7) * (u > 0.65 ? (1 - u) / 0.35 : 1), sz = (own ? 9 : 12) + (0.8 + 0.5 * h2) * L * 0.2 * u;
    if (u < 0.4) _bc.copy(FC0).lerp(FC1, u / 0.4); else _bc.copy(FC1).lerp(FC2, (u - 0.4) / 0.6);
    F[0] = f.x + Math.cos(ta) * ce * dd; F[1] = 5 + Math.sin(te) * dd + 14 * u * u; F[2] = f.y + Math.sin(ta) * ce * dd;
    F[4] = F[5] = sz * 1.35; F[6] = S_DISC; F[7] = 0.9; fcol(_bc); F[11] = (own ? 0.36 : 0.6) * fade; put(Qa);
    F[4] = F[5] = sz * 1.1; F[6] = S_GLOW; F[7] = 0; fcol(host ? FCH : u < 0.4 ? FC0 : FC1); F[11] = (own ? 0.26 : 0.42) * fade * (1 - 0.7 * u); put(Q);
  }
}
function drawFlame3(fx, W2, w, f, nAlive) {
  const sl = W2.sF.get(f, fx.frame);
  if (sl < 0) return;
  const d = W2.sF.d, o = sl * FK, dt = fx.dtNow, host = hostileOf(f), own = !!f.player;
  const len = f.len || 380, half = f.half || 0.35, grow = Math.min(1, ((f.t || 0) + 0.02) / 0.15), Lc = len * (0.3 + 0.7 * grow);
  const a = f.a || 0, P = f.pitch || 0, cp = Math.cos(P), sp = Math.sin(P), c = Math.cos(a) * cp, s = Math.sin(a) * cp;
  d[o + 6] = f.owner ?? -1; d[o + 7] = f.x; d[o + 8] = f.y; d[o + 9] = a; d[o + 10] = Lc; d[o + 11] = half; d[o + 12] = host ? 1 : 0;
  if (f.player) { fx.screen.panelGlow('weapons', '#ffb02e', true); if ((d[o + 5] -= dt) <= 0) { d[o + 5] = 0.1; fx.screen.rumble('weapons', 0.35, 120); } }
  if (!fx.near(f.x, f.y)) return;
  const fl = 0.75 + 0.25 * Math.sin(fx.time * 47 + sl) * Math.sin(fx.time * 23), Q = fx.qOver;
  F[12] = 1; F[14] = 0; F[13] = 0; F[15] = P; F[3] = a;
  if (own) {
    F[6] = S_STREAK; F[7] = 0.2;
    for (let j = 0; j < 2; j++) {
      const w1 = 0.05 * Math.sin(fx.time * (19 + 7 * j) + j * 2), Lj = Lc * (0.5 + 0.16 * Math.sin(fx.time * (31 - 6 * j) + j)), ca = Math.cos(a + w1) * cp, sa = Math.sin(a + w1) * cp;
      F[3] = a + w1; F[0] = f.x + ca * Lj * 0.5; F[1] = 5 + sp * Lj * 0.5; F[2] = f.y + sa * Lj * 0.5; F[4] = Lj; F[5] = 34 + 14 * j; fcol(j ? FIRE_W : FIRE_GOLD); F[11] = 0.42 * fl; put(Q);
    }
  } else {
    F[6] = S_WEDGE;
    F[0] = f.x + c * Lc * 0.5; F[1] = 5 + sp * Lc * 0.5; F[2] = f.y + s * Lc * 0.5; F[4] = Lc; F[5] = 2 * Lc * Math.sin(half); F[7] = half; fcol(host ? RED : FIRE_W); F[11] = 0.3 * fl; F[13] = 2.5; put(Q);
    const Li = Lc * (0.55 + 0.12 * fl);
    F[0] = f.x + c * Li * 0.5; F[1] = 5 + sp * Li * 0.5; F[2] = f.y + s * Li * 0.5; F[4] = Li; F[5] = 2 * Li * Math.sin(half * 0.55); F[7] = half * 0.55; fcol(FIRE_GOLD); F[11] = 0.32 * fl; F[13] = 0; put(Q);
    F[0] = f.x; F[1] = 5; F[2] = f.y; F[3] = 0; F[15] = 0; F[4] = F[5] = Math.max((8 + 12 * grow) * 1.6, 0.03 * hyp(f.x - fx.focusX, f.y - fx.focusY)); F[6] = S_GLOW; F[7] = 0; fcol(FIRE_Y); F[11] = 1; F[12] = 0; put(Q);
  }
  F[15] = 0;
  jetBody(fx, f, Lc, half, own, host, sl * 1.7);
  const owner = f.owner >= 0 && w ? fx._ship(f.owner) : null, ovx = owner ? owner.vx || 0 : 0, ovy = owner ? owner.vy || 0 : 0;
  const ahead = own ? 46 : 0;   // the crew's puffs start past the near fade
  FPX[1] = 0;
  d[o] += (nAlive > 2 ? 40 : 60) * dt * fx.quality;
  while (d[o] >= 1) {
    d[o] -= 1;
    fxRandN(5);
    const r = Math.sqrt(FXR[4]) * half * 0.9, q = FXR[0] * TAU, t = a + Math.cos(q) * r, e = P + Math.sin(q) * r, v = (Lc * 1.6 / 0.67) * (0.55 + 0.45 * FXR[1]), ce = Math.cos(e);
    PE[3] = Math.cos(t) * ce * v; PE[4] = Math.sin(e) * v; PE[5] = Math.sin(t) * ce * v;
    PE[0] = f.x + (PE[3] / v) * ahead; PE[1] = 5 + (PE[4] / v) * ahead; PE[2] = f.y + (PE[5] / v) * ahead; PE[3] += ovx; PE[5] += ovy; PE[6] = 1;
    fx.pe(FXR[3] < 0.33 ? P_JET_G : P_JET);
  }
  d[o + 1] += 18 * dt;   // smoke rolling off the far end
  while (d[o + 1] >= 1) {
    d[o + 1] -= 1; fxRandN(3);
    const t = a + (FXR[0] * 2 - 1) * half, e = P + (FXR[2] * 2 - 1) * half, r = Lc * (0.8 + 0.25 * FXR[1]);
    PE[0] = f.x + Math.cos(t) * r; PE[1] = 5 + Math.sin(e) * r; PE[2] = f.y + Math.sin(t) * r; PE[3] = c * 60 + ovx; PE[4] = 14; PE[5] = s * 60 + ovy; PE[6] = 1; fx.pe(P_SMOKE);
  }
  d[o + 2] += 26 * dt;   // embers
  while (d[o + 2] >= 1) {
    d[o + 2] -= 1; fxRandN(5);
    const t = a + (FXR[0] * 2 - 1) * half, e = P + (FXR[4] * 2 - 1) * half, r = Lc * (0.3 + 0.6 * FXR[1]);
    PE[0] = f.x + Math.cos(t) * r; PE[1] = 5 + Math.sin(e) * r; PE[2] = f.y + Math.sin(t) * r; PE[3] = c * 90 + ovx + (FXR[2] * 2 - 1) * 40; PE[4] = 20; PE[5] = s * 90 + ovy + (FXR[3] * 2 - 1) * 40; PE[6] = 1; fx.pe(P_EMBER_L);
  }
  NUM[0] = a; NUM[1] = half; NUM[2] = Lc;
  flameWash(fx, w, f, d, o);
}
const NUM = new Float64Array(3);   // numbers handed to flameWash (a, half, cone length)
// fire washing round a shielded dome in the cone: flames born on the dome running along its surface, an orange ripple
function flameWash(fx, w, f, d, o) {
  const L = w && w.ships;
  if (!L) return;
  const a = NUM[0], half = NUM[1], Lc = NUM[2], dt = fx.dtNow;
  d[o + 3] += 30 * dt;
  const emit = d[o + 3] >= 1;
  if (emit) d[o + 3] -= 1;
  d[o + 4] -= dt;
  for (let i = 0; i < L.length; i++) {
    const s = L[i];
    if (s.alive === false || s.id === f.owner || s.team === f.team) continue;
    const dx = s.x - f.x, dy = s.y - f.y, dd = hyp(dx, dy);
    if (dd - (s.radius || 20) > Lc || dd < 1 || Math.abs(wrapA(Math.atan2(dy, dx) - a)) > half + Math.atan((s.radius || 20) / dd)) continue;
    const ix = s.x - (dx / dd) * domeR(s), iy = s.y - (dy / dd) * domeR(s);
    if (arcCharge(s, ix, iy) <= 0) continue;
    if (emit) {
      fxRandN(3);
      const ta = Math.atan2(iy - s.y, ix - s.x) + (FXR[0] * 2 - 1) * 0.6, side = FXR[1] < 0.5 ? R90 : -R90, R = domeR(s), sp = 80 + 70 * FXR[2];
      PE[0] = s.x + Math.cos(ta) * R; PE[1] = fx.fp ? (s.z || 0) - FPX[0] + (FXR[2] - 0.5) * R : 6; PE[2] = s.y + Math.sin(ta) * R; PE[3] = Math.cos(ta + side) * sp; PE[4] = fx.fp ? (FXR[0] - 0.5) * 160 : 10; PE[5] = Math.sin(ta + side) * sp; PE[6] = 1.2;
      fx.pe(P_WASH);
    }
    if (d[o + 4] <= 0 && !f._demo) { const arc = Math.abs(wrapA(Math.atan2(iy - s.y, ix - s.x) - (s.a || 0))) < R90 ? 'fore' : 'aft'; fx.shields.ripple(fx.shieldState(s), s, arc, ix, iy, 5, false); }
  }
  if (d[o + 4] <= 0) d[o + 4] = 0.2;
}
function onFlameOn(fx, ev) {
  const s = ev.ship;
  if (!s || !fx.near(s.x, s.y)) return;
  const p = fx.anchor(s, 'heavy', 0, _p);
  fx.glow(p.x, p.y + 4, p.z, 20, FIRE_Y, 1, 0.15, 1.6);
  fx.burst(P_FIRE, 8, p.x, p.y + 4, p.z, 160, 0.3, s.a || 0, 0.4);
}
function onFlameOff(fx, ev) {   // the wedge fades in 0.2 s; embers hang in the cone for 1.5 s
  const W2 = wpn(fx), S = W2.sF, d = S.d, id = ev.ship ? ev.ship.id : -1;
  for (let i = 0; i < S.cap; i++) {
    if (S.obj[i] === null || d[i * FK + 6] !== id) continue;
    const o = i * FK, x = d[o + 7], y = d[o + 8], a = d[o + 9], L = d[o + 10], half = d[o + 11], c = Math.cos(a), s = Math.sin(a);
    if (!fx.near(x, y)) return;
    const col = d[o + 12] > 0 ? RED : FIRE_W;
    if (!fx.fp || !crewShip(fx, ev.ship)) fx.qUnder.add(S_WEDGE, x + c * L * 0.5, -4, y + s * L * 0.5, L, 2 * L * Math.sin(half), L, 2 * L * Math.sin(half), a, col.r, col.g, col.b, 0.2, 0, 0.2, half, 1, 2.5, 0, 0, false);
    for (let k = 0; k < 18; k++) { const t = a + fxSign() * half, r = L * fxRange(0.1, 0.95); fx.p(P_EMBER_L, x + Math.cos(t) * r, 8, y + Math.sin(t) * r, fxSign() * 15, 8, fxSign() * 15); }
    return;
  }
}
// Wildfire (Mk III): a burning wreck throws flame tongues at every enemy within 200 u that catches its burn
function wildfire(fx, ev) {
  const s = ev.ship, p = fx.player;
  if (!s || !(s.burnT > 0) || !p || mkOfCrew(fx, 'heavy', 'dragonfire') !== 3 || !fx.near(ev.x, ev.y)) return;
  const L = fx.w && fx.w.ships;
  if (!L) return;
  for (let i = 0; i < L.length; i++) {
    const o = L[i];
    if (o === s || o.alive === false || o.team === p.team || hyp(o.x - s.x, o.y - s.y) - (o.radius || 20) > 200) continue;
    leap(fx, ev.x, ev.y, o.x, o.y, fx.fp ? (o.z || 0) - FPX[0] : 6);
  }
}
function leap(fx, x0, y0, x1, y1, h1 = 6) {
  const W2 = wpn(fx), dx = x1 - x0, dy = y1 - y0;
  for (let k = 0; k < 3; k++) {
    W2.zaps.add(x0, y0, x1 + fxSign() * 10, y1 + fxSign() * 10, 6, 0.25, 8, 0.9, 0.22, 8, 1, 2, k * 0.03, h1);
    for (let j = 0; j < 6; j++) fx.p(P_FLAME, x0, 6, y0, dx / 0.3 + fxSign() * 30, fx.fp ? (h1 - 6) / 0.3 : 10, dy / 0.3 + fxSign() * 30, 0.5);
  }
}

// ---- Powder Kegs and mines (w.kegs)
function drawKegs(fx, w, L) {
  const W2 = wpn(fx), K = W2.kegs, M = W2.mines, D = W2.demo.kegs, now = w ? w.t || 0 : 0;
  K.begin(); M.begin();
  if (fx.fp) FPX[1] = KEEP;
  if (L) for (let i = 0; i < L.length; i++) { if (fx.fp) FPX[0] = L[i].z || 0; drawKeg(fx, W2, w, L[i], now); }
  FPX[0] = FPX[1] = 0;
  for (let i = 0; i < D.length; i++) drawKeg(fx, W2, w, D[i], fx.time);
  drawGhosts(fx, W2, K);
  K.end(); M.end();
  W2.sK.sweep(fx.frame, null);
  W2.drawn.kegs = fx.frame;
}
function drawKeg(fx, W2, w, e, now) {
  const sl = W2.sK.get(e, fx.frame);
  if (sl < 0) return;
  const d = W2.sK.d, o = sl * KK, dt = fx.dtNow, t = fx.time, host = hostileOf(e);
  if (W2.sK.fresh) { fxRandN(1); d[o] = Math.atan2(e.vy || 0, e.vx || 1); d[o + 3] = e.x; d[o + 4] = e.y; d[o + 6] = FXR[0] * TAU; }   // axis across the roll
  const mvx = (e.x - d[o + 3]) / Math.max(dt, 1e-4), mvy = (e.y - d[o + 4]) / Math.max(dt, 1e-4);
  d[o + 3] = e.x; d[o + 4] = e.y;
  if (!fx.near(e.x, e.y)) return;
  const Q = fx.qOver, lit = e.blowT != null;
  if (e.mine) {   // an upright spiky barrel; its eye blinks at 0.5 Hz, at 8 Hz once it has started its fuse
    const on = Math.sin((t + d[o + 6]) * TAU * (lit ? 8 : 0.5)) > (lit ? -0.2 : 0.6);
    IP[0] = e.x; IP[1] = 2; IP[2] = e.y; IP[3] = t * 0.4 + d[o + 6]; IP[4] = 0; IP[5] = 0; IP[6] = 1;
    const i = W2.mines.put();
    if (i >= 0) W2.mines.colA(i, on ? LAMP_ON : LAMP_OFF);
    if (on) { F[0] = e.x; F[1] = 18; F[2] = e.y; F[3] = 0; F[4] = F[5] = lit ? 26 : 16; F[6] = S_GLOW; F[7] = 0; fcol(RED); F[11] = lit ? 1 : 0.8; F[12] = 0; F[13] = 0; F[14] = 0; put(Q); }
    return;
  }
  // it rolls out of the stern, one full turn slowing to a stop over 0.6 s (so the fuse ends on top), then bobs
  const k = mks(e.mk), age = now - (e.born || 0), tumble = age < 0.6 ? (TAU / 0.3) * (age - (age * age) / 1.2) : 0;
  const bob = age > 0.6 ? Math.sin(t * 2.2 + d[o + 6]) * 1.5 : 0, creeping = e.sticky && e.armed && !lit && hyp(mvx, mvy) > 6;
  IP[0] = e.x; IP[1] = 8 + bob; IP[2] = e.y; IP[3] = d[o] + (creeping ? Math.sin(t * 50) * 0.25 : 0); IP[4] = 0; IP[5] = -tumble; IP[6] = fx.fp ? k * launchK(fx, e, 0, 90, 0.2) : k;
  const i = W2.kegs.put();
  if (i >= 0) { W2.kegs.colA(i, e.sticky ? GOLD_HI : host ? RED : GOLD); W2.kegs.colB(i, e.sticky ? GOLD : IRON_B); }
  if (!e.armed) return;
  // the lit fuse: a blinking glow in the team colour that speeds up as the nearest victim closes in, and a sparkle
  nearestFoe(w, e);
  const dd = NF[0] > 0 ? NF[0] : 300, f = clamp((300 - dd) / Math.max(1, 300 - (e.trig || 60)), 0, 1);
  d[o + 1] += (lit ? 12 : 1 + 5 * f) * dt;
  const tip = 21 * k + bob, blink = lit || Math.sin(d[o + 1] * TAU) > 0;
  const fc = host ? RED : e.sticky ? GOLD_HI : GOLD;
  if (blink) { F[0] = e.x; F[1] = 8 + tip; F[2] = e.y; F[3] = 0; F[4] = F[5] = lit ? 18 : 10; F[6] = S_GLOW; F[7] = 0; fcol(fc); F[11] = 1; F[12] = 0; F[13] = 0; F[14] = 0; put(Q); }
  d[o + 2] += (lit ? 30 : 6) * dt;
  while (d[o + 2] >= 1) {
    d[o + 2] -= 1; fxRandN(3);
    PE[0] = e.x; PE[1] = 8 + tip; PE[2] = e.y; PE[3] = (FXR[0] * 2 - 1) * 30; PE[4] = 20 + 30 * FXR[1]; PE[5] = (FXR[2] * 2 - 1) * 30; PE[6] = 1; fx.pe(P_FUSE);
  }
  const p = fx.player;
  if (p && hyp(p.x - e.x, p.y - e.y) < 700) {   // a dashed ring at the trigger distance (alpha 0.25, 60 5.3), near the crew only
    const rr = (e.r || 16) + (e.trig || 60);
    F[0] = e.x; F[1] = fx.fp ? 8 : -6; F[2] = e.y; F[3] = fx.time * 0.4; F[4] = F[5] = (2 * rr) / 0.85; F[6] = S_DASH; F[7] = 14; fcol(host ? RED : GOLD); F[11] = 0.25; F[12] = 1; F[13] = 2.5; F[14] = 0; put(fx.qUnder);
  }
  if (creeping) {   // Sticky Fuse: two tiny stern sparks push it along
    d[o + 5] += 6 * dt;
    while (d[o + 5] >= 1) {
      d[o + 5] -= 1;
      const sp = hyp(mvx, mvy) || 1;
      PE[0] = e.x - (mvx / sp) * 16; PE[1] = 8; PE[2] = e.y - (mvy / sp) * 16; PE[3] = -(mvx / sp) * 60; PE[4] = 5; PE[5] = -(mvy / sp) * 60; PE[6] = 1; fx.pe(P_FUSE);
    }
  }
}
// surface distance to the nearest ship that keg e would go off for (hostile to it) into NF[0], or 0 when none is near
const NF = new Float64Array(1);
function nearestFoe(w, e) {
  const L = w && w.ships;
  NF[0] = 0;
  if (!L) return;
  for (let i = 0; i < L.length; i++) {
    const s = L[i];
    if (s.alive === false || s.team === e.team || (e.team === 'X' ? false : s.team === 'N')) continue;
    const d = hyp(s.x - e.x, s.y - e.y) - (s.radius || 20);
    if (d < 300 && (NF[0] === 0 || d < NF[0])) NF[0] = Math.max(1, d);
  }
}
function drawGhosts(fx, W2, K) {   // fizzled kegs sink and shrink away over 0.5 s
  const G = W2.ghosts, dt = fx.dtNow;
  let n = W2.ghostN;
  for (let i = 0; i < n; i++) {
    const o = i * 6;
    G[o + 3] += dt;
    if (G[o + 3] >= 0.5) { n--; if (i < n) { G.copyWithin(o, n * 6, n * 6 + 6); i--; } continue; }
    const k = 1 - G[o + 3] / 0.5;
    IP[0] = G[o]; IP[1] = 8 - (1 - k) * 10; IP[2] = G[o + 1]; IP[3] = G[o + 2]; IP[4] = 0; IP[5] = 0; IP[6] = 0.3 + 0.7 * k;
    const j = K.put();
    if (j >= 0) { K.colA(j, G[o + 4] > 0 ? RED : GOLD, 0.6); K.colB(j, IRON_B); }
  }
  W2.ghostN = n;
}
function onKegDrop(fx, ev) {
  if (ev.player) fx.screen.panelGlow('weapons', '#ffb347');
  if (fx.near(ev.x, ev.y)) fx.q(Q_SMOKE, ev.x, 10, ev.y, 0.9, fxRand() * TAU, fxSign() * 10, 8, fxSign() * 10);
}
function onKegArm(fx, ev) { if (fx.near(ev.x, ev.y)) { fx.burst(P_FUSE, 8, ev.x, 26, ev.y, 90, 0.8); fx.glow(ev.x, 26, ev.y, 18, GOLD, 1, 0.12); } }
function onKegFizzle(fx, ev) {
  if (!fx.near(ev.x, ev.y)) return;
  fx.q(Q_SMOKE, ev.x, 24, ev.y, 0.6, 0, 0, 14, 0);
  const W2 = wpn(fx);
  if (W2.ghostN >= 8) return;
  const o = W2.ghostN++ * 6, G = W2.ghosts;
  G[o] = ev.x; G[o + 1] = ev.y; G[o + 2] = fxRand() * TAU; G[o + 3] = 0; G[o + 4] = ev.player ? 0 : 1;
}
function blastScreen(fx, x, y) {
  const near = fx.nearness(x, y), S = fx.screen, p = fx.player;
  if (near > 0) S.shake(10 * near, 24);
  if (p && hyp(p.x - x, p.y - y) < 300) S.flash('#ff8a3d', 0.15);
  if (near > 0.5) S.rumble(null, 0.7, 200);
}
function onKegBoom(fx, ev) {
  const x = ev.x, y = ev.y, B = ev.r || 150, crew = !!ev.player;
  blastScreen(fx, x, y);
  if (crew && (ev.chain | 0) >= 3) callout(fx, 'BA-BA-BOOM!', x, y, '#ffb347');
  chainSparks(fx, x, y);
  if (!fx.near(x, y)) return;
  fx.glow(x, 9, y, 2 * B, KEG_FLASH, 0.9, 0.2, 1.15);
  fx.glow(x, 10, y, B * 0.6, SCRAP_WHITE, 1, 0.12, 1.2);
  fx.burst(P_FIRE, 30, x, 8, y, 200, 0.45, 0, PI, 0, 0, 1.4);
  for (let i = 0; i < 8; i++) {   // black smoke thrown out as a donut
    const a = (i * TAU) / 8 + fxSign() * 0.3, r = B * 0.25, sp = fxRange(50, 90);
    const q = fx.qAlpha.add(S_GLYPH, x + Math.cos(a) * r, 14 + i * 0.3, y + Math.sin(a) * r, 34, 34, 90, 90, fxRand() * TAU, 0.06, 0.06, 0.08, 0.65, 0, fxRange(1.6, 2.2), GLYPH.puff, 0, 0, 2, 1, false);
    fx.qAlpha.setVel(q, Math.cos(a) * sp, fx.fp ? fxSign() * sp : 6, Math.sin(a) * sp, 0.9); fx.qAlpha.setSpin(q, fxSign() * 0.5);
  }
  fx.debrisBurst(6, x, y, 220, 3, 6, 2.5, WOOD, WOOD_D, 1, 0);   // wooden staves
  const hp = fx.qAlpha.add(S_RING, x, 10, y, 4, 4, 140, 140, 0, IRON.r, IRON.g, IRON.b, 1, 0, 0.3, 0.08, 1, 2, 1, 1, false);   // the iron hoop flies off
  fx.qAlpha.setVel(hp, fxSign() * 40, 0, fxSign() * 40, 0);
  fx.ring(x, y, 0, 1.2 * B, 0.3, SCRAP_WHITE, 0.9, 5, 0.04);
  fx.burst(P_EMBER_L, 10, x, 8, y, 160, 0.6);
}
// a spark races to every keg this blast just set off (they go 0.12 s later)
function chainSparks(fx, x, y) {
  const w = fx.w, L = w && w.kegs, D = wpn(fx).demo.kegs;
  if (L) for (let i = 0; i < L.length; i++) raceTo(fx, x, y, L[i]);
  for (let i = 0; i < D.length; i++) raceTo(fx, x, y, D[i]);
}
function raceTo(fx, x, y, e) {
  if (e.mine || e.blowT == null || e.blowT > 0.2) return;
  const dx = e.x - x, dy = e.y - y, d = hyp(dx, dy);
  if (d < 5 || d > (e.chainR || 200) + 5) return;
  const T = Math.max(0.06, e.blowT), vx = dx / T, vy = dy / T;
  const q = fx.qOver.add(S_STREAK, x, 8, y, 30, 4, 30, 4, Math.atan2(dy, dx), SCRAP_FLASH.r, SCRAP_FLASH.g, SCRAP_FLASH.b, 1, 0.6, T, 0.5, 1, 1.5, 0, 0, false);
  fx.qOver.setVel(q, vx, 0, vy, 0);
  const g = fx.qOver.add(S_GLOW, x, 9, y, 12, 12, 12, 12, 0, 1, 1, 1, 1, 1, T, 0, 0, 0, 0, 0, false);
  fx.qOver.setVel(g, vx, 0, vy, 0);
}
// a mine that has started its fuse pings once (its eye then blinks at 8 Hz); the blast itself is world.js's (5.11)
function onMineBeep(fx, ev) { if (fx.near(ev.x, ev.y)) { fx.ring(ev.x, ev.y, 10, 60, 0.25, RED, 0.8, 4, 0.06); fx.burst(P_RED, 4, ev.x, 16, ev.y, 80, 0.6); } }

// ================================================================ hits, shields, statuses, booms (item-specific layers)
function onHit(fx, ev) {
  const wid = ev.wid || ev.why;
  if (wid === 'scrap') { scrapHit(fx, ev); if (ev.ship) scrapBlam(fx, ev.ship, ev.x, ev.y, fromCrew(fx, ev)); }
}
function onShield(fx, ev) {
  const s = ev.ship, wid = ev.wid;
  if (!s || !fx.near(ev.x, ev.y)) return;
  if (wid === 'scrap') { scrapRicochet(fx, s, ev.x, ev.y); scrapBlam(fx, s, ev.x, ev.y, fromCrew(fx, ev)); }
  else if (wid === 'storm') fx.hex(ev.x, 8, ev.y, 44, STORM_IN, 0.9, 0.18);
  else if (wid === 'bubble') foam(fx, s, ev.x, ev.y);
}
// hit and shield events say who was hit (player = the crew's ship), not who fired: a crew-caused hit is one on a
// ship hostile to the crew's
function fromCrew(fx, ev) { const p = fx.player; return !!(p && ev.ship && ev.ship !== p && ev.ship.team !== p.team && !ev.player); }
function onStatus(fx, ev) {
  const s = ev.ship;
  if (!s || ev.id !== 'bubbled') return;
  const st = shipState(fx, s);
  if (ev.on) { st.bub = Math.max(st.bub, ev.stage | 0); return; }
  const was = st.bub;
  st.bub = 0;
  if (was >= 3 && fx.near(s.x, s.y)) bigPop(fx, s, !!(fx.player && s.team !== fx.player.team));
}
function onBoom(fx, ev) { wildfire(fx, ev); }

// scheduled beats (fx.after: numbers only)
const FN = {
  node(fx, x, y, i, hostile, clap) { stormNode(fx, x, y, i, hostile, clap); },
  miniPop(fx, x, y, r) { fx.burst(P_DROP, 8, x, 6, y, 110, 0.5); fx.ring(x, y, r * 0.5, r * 1.4, 0.18, W, 0.8, 4, 0.08); },
  ring2(fx, x, y, r, host) { fx.ring(x, y, 0, r, 0.45, host ? RED : TORP, 1, 4, 0.05); },
};

// ================================================================ per frame
function tick(fx, w, simDt, dt) {
  const W2 = wpn(fx);
  if (!W2) return;
  fx.dtNow = dt;
  stepDemos(fx, W2, dt);
  stormCrawl(fx, w, dt);
  if (fx.fp) FPX[1] = KEEP;
  W2.zaps.update(dt, fx.qOver);
  W2.spirals.update(dt, fx.qOver, fx.fp ? fx.player : null);
  FPX[1] = 0;
  // a list drawer that did not run last frame (no world, or a world without that list) still draws the demos
  const f = fx.frame - 1, Dn = W2.drawn;
  if (Dn.shots < f) drawShots(fx, w, null);
  if (Dn.beams < f) drawBeams(fx, w, null);
  if (Dn.bubbles < f) drawBubbles(fx, w, null);
  if (Dn.rockets < f) drawRockets(fx, w, null);
  if (Dn.torps < f) drawTorps(fx, w, null);
  if (Dn.wells < f) drawWells(fx, w, null);
  if (Dn.kegs < f) drawKegs(fx, w, null);
  if (Dn.flames < f) drawFlames(fx, w, null);
}

// ================================================================ demos for play() (the gallery's fx mode)
// Plain entries shaped like the sim's, stepped on the effects clock; when they land they raise the events the sim would.
function stepDemos(fx, W2, dt) {
  const D = W2.demo;
  for (let i = D.shots.length - 1; i >= 0; i--) {
    const b = D.shots[i];
    b.x += b.vx * dt; b.y += b.vy * dt; b.flown += hyp(b.vx, b.vy) * dt; b.life -= dt;
    const t = b.tgt;
    if (t && hyp(b.x - t.x, b.y - t.y) < (t.radius || 20)) {
      const ev = arcCharge(t, b.x, b.y) > 0 && !b.hull ? { type: 'shield', ship: t, arc: 'fore', x: b.x, y: b.y, amount: 6, left: 0.6, wid: b.wid, player: false }
        : { type: 'hit', ship: t, x: b.x, y: b.y, dmg: b.dmg || 6, wid: b.wid, why: b.wid, player: false };
      fx.event(ev);
      if (b.kind !== 'pellet') { D.shots.splice(i, 1); continue; }
      b.tgt = null;
    }
    if (b.life <= 0) D.shots.splice(i, 1);
  }
  for (let i = D.beams.length - 1; i >= 0; i--) {
    const b = D.beams[i];
    b.t += dt;
    if (b.heatUp) b.heat = Math.min(1, b.t / b.heatUp);
    if (b.t >= b.dur) { D.beams.splice(i, 1); fx.event({ type: 'shot', wid: 'disint', mk: b.mk, x: b.x1, y: b.y1, a: 0, ship: null, player: b.player, barrel: 0, on: false }); if (b.then) b.then(fx); }
  }
  D.beams.n = D.beams.length;
  for (let i = D.bubbles.length - 1; i >= 0; i--) {
    const b = D.bubbles[i];
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.soakEvery && (b.soakT -= dt) <= 0) { b.soakT = b.soakEvery; b.soak -= b.soakMax / 4; fx.event({ type: 'bubbleSoak', x: b.x, y: b.y }); }
    const t = b.tgt;
    let why = b.life <= 0 ? 'expire' : b.soak <= 0 ? 'soak' : t && hyp(b.x - t.x, b.y - t.y) < (t.radius || 20) + 20 ? 'hit' : null;
    if (b.popAt && b.life <= b.popAt) why = 'burst';
    if (!why) continue;
    D.bubbles.splice(i, 1);
    if (why === 'hit' && arcCharge(t, b.x, b.y) > 0) fx.event({ type: 'shield', ship: t, arc: 'fore', x: b.x, y: b.y, amount: 10, wid: 'bubble', player: false });
    fx.event({ type: 'bubblePop', x: b.x, y: b.y, why, player: b.player });
  }
  for (let i = D.rockets.length - 1; i >= 0; i--) {
    const r = D.rockets[i];
    if ((r.delay -= dt) > 0) continue;
    r.life -= dt; r.speed = Math.min(r.vmax, r.speed + 520 * dt);
    const t = r.tgt;
    if (t && !(r.blind > 0)) { const want = Math.atan2(t.y - r.y, t.x - r.x); r.a += clamp(wrapA(want - r.a), -r.turn * dt, r.turn * dt); }
    if (r.blind > 0) { r.blind -= dt; r.a += Math.sin(fx.time * 9 + r.idx) * 2 * dt; }
    r.x += Math.cos(r.a) * r.speed * dt; r.y += Math.sin(r.a) * r.speed * dt;
    const hit = t && hyp(r.x - t.x, r.y - t.y) < (t.radius || 20) + 12;
    if (hit || r.life <= 0) { D.rockets.splice(i, 1); fx.event({ type: 'rocketPop', x: r.x, y: r.y, hit: !!hit, player: r.player }); }
  }
  for (let i = D.torps.length - 1; i >= 0; i--) {
    const k = D.torps[i];
    k.x += k.vx * dt; k.y += k.vy * dt; k.fuse -= hyp(k.vx, k.vy) * dt;
    if (k.fuse > 0) continue;
    D.torps.splice(i, 1);
    D.wells.push({ x: k.x, y: k.y, r: k.wellR, blast: k.blast, t: 0, dur: 2.5, eaten: 0, mk: k.mk, team: k.team, player: k.player, eatEvery: k.eatEvery || 0, eatT: 0.3 });
    fx.event({ type: 'wellOpen', x: k.x, y: k.y, r: k.wellR, dur: 2.5, team: k.team, player: k.player });
  }
  for (let i = D.wells.length - 1; i >= 0; i--) {
    const e = D.wells[i];
    e.t += dt;
    if (e.eatEvery && (e.eatT -= dt) <= 0) { e.eatT = e.eatEvery; e.eaten++; fx.event({ type: 'wellSwallow', x: e.x, y: e.y, kind: 'shot' }); }
    if (e.t < e.dur) continue;
    fx.event({ type: 'implode', x: e.x, y: e.y, r: e.blast, dmg: 110, n: e.n ?? 2, player: e.player });
    D.wells.splice(i, 1);
  }
  for (let i = D.flames.length - 1; i >= 0; i--) {
    const f = D.flames[i];
    f.t += dt;
    if (f.sweep) f.a = f.a0 + Math.sin(f.t * 2.2) * f.sweep;
    if (f.t < f.dur) continue;
    D.flames.splice(i, 1);
    fx.event({ type: 'flameOff', ship: { id: f.owner }, range: f.len, half: f.half, player: f.player });
  }
  stepDemoKegs(fx, D.kegs, dt);
  for (let i = D.emitters.length - 1; i >= 0; i--) {   // timed callbacks for staged sequences
    const e = D.emitters[i];
    if ((e.t -= dt) > 0) continue;
    D.emitters.splice(i, 1);
    e.fn(fx);
  }
}
function stepDemoKegs(fx, K, dt) {
  const now = fx.time;
  for (let i = K.length - 1; i >= 0; i--) {
    const e = K[i];
    const age = now - e.born;
    if (!e.armed && age >= e.armIn) { e.armed = true; if (!e.mine) fx.event({ type: 'kegArm', x: e.x, y: e.y, player: e.player }); }
    e.x += e.vx * dt; e.y += e.vy * dt;
    const k = Math.max(0, 1 - 1.5 * dt); e.vx *= k; e.vy *= k;
    if (e.sticky && e.armed && e.blowT == null && e.tgt) { const dx = e.tgt.x - e.x, dy = e.tgt.y - e.y, d = hyp(dx, dy); if (d > 1) { const st = Math.min(d, 60 * dt); e.x += (dx / d) * st; e.y += (dy / d) * st; } }
    if (e.blowT == null && e.armed && e.tgt && hyp(e.tgt.x - e.x, e.tgt.y - e.y) - (e.tgt.radius || 20) < e.trig) { e.blowT = e.fuse; if (e.mine) fx.event({ type: 'mineBeep', x: e.x, y: e.y }); }
    if (e.blowAt != null && age >= e.blowAt && e.blowT == null) { e.blowT = 0; if (e.mine) { e.blowT = e.fuse; fx.event({ type: 'mineBeep', x: e.x, y: e.y }); } }
    if (e.fizzleAt != null && age >= e.fizzleAt) { K.splice(i, 1); fx.event({ type: 'kegFizzle', x: e.x, y: e.y, player: e.player }); continue; }
    if (e.blowT != null) e.blowT -= dt;
  }
  for (let i = K.length - 1; i >= 0; i--) {
    if (i >= K.length) continue;
    const e = K[i];
    if (e.blowT == null || e.blowT > 1e-6) continue;
    K.splice(i, 1);
    for (const o of K) if (hyp(o.x - e.x, o.y - e.y) <= e.chainR && (o.blowT == null || o.blowT > 0.12)) { o.blowT = 0.12; o.chain = e.chain + 1; }
    fx.event({ type: e.mine ? 'mineBoom' : 'kegBoom', x: e.x, y: e.y, r: e.blast, chain: e.chain + 1, player: e.player });
  }
}

// The stage for a play() call: where the firer is, where it aims, what it aims at.
function stageOf(fx, o) {
  const src = o.ship || null, tgt = o.target || null, mk = clamp(o.mk | 0 || 1, 1, 3), player = o.player !== false;
  let sx = src ? src.x : (o.x || 0) - 150, sy = src ? src.y : o.y || 0;
  let a = o.a ?? (tgt ? Math.atan2(tgt.y - sy, tgt.x - sx) : src ? src.a || 0 : 0);
  const tx = tgt ? tgt.x : sx + Math.cos(a) * 300, ty = tgt ? tgt.y : sy + Math.sin(a) * 300;
  if (src) { const r = src.radius || 26; sx += Math.cos(a) * r; sy += Math.sin(a) * r; }
  return { sx, sy, a, tx, ty, tgt: tgt || { id: -1, x: tx, y: ty, a: a + PI, radius: 24, team: 'E', alive: true, shCap: 0 }, src, mk, player,
    team: player ? 'P' : 'E', faction: o.faction || (src && src.faction) || 'pirates' };
}
const edge = (S, f = 1) => { const d = hyp(S.tx - S.sx, S.ty - S.sy) || 1, r = (S.tgt.radius || 24) * f; return { x: S.tx - ((S.tx - S.sx) / d) * r, y: S.ty - ((S.ty - S.sy) / d) * r }; };
const shotEv = (S, wid, extra) => Object.assign({ type: 'shot', wid, mk: S.mk, x: S.sx, y: S.sy, a: S.a, ship: S.src, player: S.player, barrel: 0 }, extra);
function later(fx, t, fn) { wpn(fx).demo.emitters.push({ t, fn }); }
function demoBolts(fx, S, n, gap, host) {
  for (let i = 0; i < n; i++) later(fx, i * gap, (f) => {
    const a = S.a + fxSign() * 0.02, sp = 950;
    f.event(shotEv(S, 'plasma', host ? { player: false, ship: { id: -1, team: 'E', faction: S.faction } } : {}));
    wpn(f).demo.shots.push({ x: S.sx, y: S.sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1.2, dmg: 6, wid: 'plasma', mk: S.mk, kind: 'bolt', flown: 0, mx: S.sx, my: S.sy,
      hot: 0, team: host ? 'E' : 'P', player: !host, faction: host ? S.faction : null, tgt: S.tgt, _demo: 1 });
  });
}
function demoBeam(fx, S, o) {
  const D = wpn(fx).demo.beams, e = edge(S, o.shield ? 1.3 : 0.6);
  fx.event(shotEv(S, 'disint', { on: true }));
  const st = newShipState();
  st.beamStart = fx.time;
  const b = { x1: S.sx, y1: S.sy, x2: o.toBubble ? o.toBubble.x : e.x, y2: o.toBubble ? o.toBubble.y : e.y, wid: 'disint', mk: S.mk, heat: o.heat || 0, seg: 0, hit: true, owner: -1,
    team: S.team, player: S.player, barrel: 0, t: 0, dur: o.dur || 1.6, heatUp: o.heatUp || 0, tgt: o.toBubble ? null : S.tgt, shield: !!o.shield, then: o.then || null, st, _demo: 1 };
  D.push(b);
  if (o.punch) {
    const d = hyp(S.tx - S.sx, S.ty - S.sy) || 1, ux = (S.tx - S.sx) / d, uy = (S.ty - S.sy) / d, r = S.tgt.radius || 24;
    D.push(Object.assign({}, b, { x1: S.tx + ux * r, y1: S.ty + uy * r, x2: S.tx + ux * (r + 220), y2: S.ty + uy * (r + 220), seg: 1, tgt: null, then: null, hit: false }));
  }
  D.n = D.length;
}
function demoBubble(fx, S, o = {}) {
  fx.event(shotEv(S, 'bubble', o.host ? { player: false } : {}));
  const sp = o.speed || 320, a = S.a;
  const b = { x: S.sx, y: S.sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: BUB_LIFE, soak: 22, soakMax: 22, mk: S.mk, team: o.host ? 'E' : 'P', player: !o.host,
    tgt: o.noTarget ? null : S.tgt, soakEvery: o.soakEvery || 0, soakT: 0.4, popAt: o.popAt ?? null, _demo: 1 };
  wpn(fx).demo.bubbles.push(b);
  return b;
}
function demoRockets(fx, S, n, o = {}) {
  fx.event({ type: 'heavy', wid: 'swarm', mk: S.mk, x: S.sx, y: S.sy, a: S.a, ship: S.src, player: S.player && !o.host, targets: S.tgt.id >= 0 ? [S.tgt.id] : [] });
  for (let i = 0; i < n; i++) {
    wpn(fx).demo.rockets.push({ x: S.sx, y: S.sy, a: S.a + (i % 2 ? 1 : -1) * (0.5 + 0.12 * Math.floor(i / 2)), speed: 160, vmax: 540, turn: 4.5, life: 4, mk: S.mk, idx: i, volley: 1,
      blind: o.blind ? 1.5 : 0, team: o.host ? 'E' : 'P', player: !o.host, tgt: S.tgt, delay: i * 0.05, _demo: 1 });
  }
}
function demoTorp(fx, S, o = {}) {
  const e = techMk('singularity', S.mk), d = hyp(S.tx - S.sx, S.ty - S.sy);
  fx.event({ type: 'heavy', wid: 'singularity', mk: S.mk, x: S.sx, y: S.sy, a: S.a, ship: S.src, player: S.player, targets: null });
  wpn(fx).demo.torps.push({ x: S.sx, y: S.sy, vx: Math.cos(S.a) * 360, vy: Math.sin(S.a) * 360, fuse: o.fuse ?? Math.max(60, d - 40), mk: S.mk, wellR: o.wellR || e.wellR * 0.7, blast: e.blastR * 0.7,
    team: S.team, player: S.player, eatEvery: o.eatEvery || 0, _demo: 1 });
}
function demoWell(fx, S, o = {}) {
  const e = techMk('singularity', S.mk), x = o.x ?? S.tx, y = o.y ?? S.ty, R = o.r || e.wellR * 0.6;
  wpn(fx).demo.wells.push({ x, y, r: R, blast: e.blastR * 0.6, t: 0, dur: 2.5, eaten: 0, mk: S.mk, team: o.host ? 'E' : S.team, player: S.player && !o.host, eatEvery: o.eatEvery || 0, eatT: 0.3, _demo: 1 });
  fx.event({ type: 'wellOpen', x, y, r: R, dur: 2.5, team: o.host ? 'E' : S.team, player: S.player });
}
function demoFlame(fx, S, o = {}) {
  const e = techMk('dragonfire', S.mk), f = { owner: -1, x: S.sx, y: S.sy, a: S.a, a0: S.a, len: Math.min(e.len, hyp(S.tx - S.sx, S.ty - S.sy) + 40), half: 0.35, t: 0, dur: o.dur || 1.5,
    mk: S.mk, team: o.host ? 'E' : S.team, player: S.player && !o.host, sweep: o.sweep || 0, _demo: 1 };
  wpn(fx).demo.flames.push(f);
  fx.event({ type: 'heavy', wid: 'dragonfire', mk: S.mk, x: S.sx, y: S.sy, a: S.a, ship: S.src, player: S.player, targets: null });
  if (S.src) fx.event({ type: 'flameOn', ship: S.src, range: f.len, half: f.half, player: f.player });
  else { fx.glow(S.sx, 5, S.sy, 20, FIRE_Y, 1, 0.15, 1.6); }
}
function demoKeg(fx, S, o = {}) {
  const e = techMk('kegs', S.mk), back = o.back ?? 40, a = S.a + PI;
  const k = { x: o.x ?? S.sx + Math.cos(a) * back, y: o.y ?? S.sy + Math.sin(a) * back, vx: Math.cos(a) * (o.roll ?? 40), vy: Math.sin(a) * (o.roll ?? 40), born: fx.time,
    armed: false, armIn: o.armIn ?? 0.7, blowT: null, chain: 0, mk: S.mk, team: o.host ? 'E' : S.team, player: S.player && !o.host, r: 16, trig: e.trig, fuse: o.mine ? 0.7 : 0,
    blast: o.mine ? 150 : e.blast, chainR: o.mine ? 150 : e.chainR, sticky: !!o.sticky, mine: !!o.mine, tgt: o.tgt || null, blowAt: o.blowAt ?? null, fizzleAt: o.fizzleAt ?? null, _demo: 1 };
  wpn(fx).demo.kegs.push(k);
  if (!o.mine && !o.quiet) fx.event({ type: 'kegDrop', x: k.x, y: k.y, player: k.player });
  return k;
}
function chainPts(S, hops) {   // a chain from the muzzle through the target and on to points beyond it
  const pts = [S.sx, S.sy, S.tx, S.ty];
  for (let i = 0; i < hops; i++) { const a = S.a + (i % 2 ? 1 : -1) * 1.2; pts.push(S.tx + Math.cos(a) * 110 * (1 + 0.4 * i), S.ty + Math.sin(a) * 110 * (1 + 0.4 * i)); }
  return pts;
}

const RECIPES = {
  'plasma.muzzle': (fx, S) => fx.event(shotEv(S, 'plasma')),
  'plasma.fan': (fx, S) => { const r = S.src ? { ...S.src, hull: { fanMounts: [[0, 0], [0, 0], [0, 0]] } } : { id: -1, team: 'P', hull: { fanMounts: [1] } }; fx.event(shotEv(S, 'plasma', { ship: r })); for (const d of [-1, 1]) fx.star(S.sx - Math.sin(S.a) * d * 14, 4, S.sy + Math.cos(S.a) * d * 14, 9, PLASMA, 1, 0.06, 14); },
  'plasma.bolt': (fx, S) => demoBolts(fx, S, 4, 0.25, false),
  'plasma.hostile': (fx, S) => demoBolts(fx, S, 4, 0.25, true),
  'plasma.hit': (fx, S) => { const e = edge(S); fx.event({ type: 'hit', ship: S.tgt, x: e.x, y: e.y, dmg: 6, wid: 'plasma', player: false }); },
  'plasma.shield': (fx, S) => { const e = edge(S, 1.3); fx.event({ type: 'shield', ship: S.tgt, arc: 'fore', x: e.x, y: e.y, amount: 7, left: 0.7, wid: 'plasma', player: false }); },
  'disint.start': (fx, S) => demoBeam(fx, S, { dur: 0.5 }),
  'disint.beam': (fx, S) => demoBeam(fx, S, { dur: 1.8, heat: 0.15 }),
  'disint.heat': (fx, S) => demoBeam(fx, S, { dur: 2.6, heatUp: 2 }),
  'disint.melt': (fx, S) => demoBeam(fx, S, { dur: 1.8, heat: 0.6 }),
  'disint.shield': (fx, S) => demoBeam(fx, S, { dur: 1.8, shield: true }),
  'disint.bubble': (fx, S) => { const b = demoBubble(fx, { ...S, player: false, team: 'E' }, { host: true, speed: 0, noTarget: true, popAt: 1.0 }); b.x = (S.sx + S.tx) / 2; b.y = (S.sy + S.ty) / 2; demoBeam(fx, S, { dur: 1.2, toBubble: b }); },
  'disint.kill': (fx, S) => demoBeam(fx, S, { dur: 0.9, heatUp: 0.9, then: (f) => f.event({ type: 'boom', x: S.tx, y: S.ty, size: S.tgt.radius, ship: S.tgt.id >= 0 ? S.tgt : null, player: false, why: 'disint' }) }),
  'disint.punch': (fx, S) => demoBeam(fx, { ...S, mk: 3 }, { dur: 1.8, heat: 0.4, punch: true }),
  'bubble.muzzle': (fx, S) => fx.event(shotEv(S, 'bubble')),
  'bubble.bubble': (fx, S) => demoBubble(fx, S),
  'bubble.hostile': (fx, S) => demoBubble(fx, { ...S, player: false }, { host: true }),
  'bubble.soak': (fx, S) => demoBubble(fx, S, { speed: 60, soakEvery: 0.35, noTarget: true }),
  'bubble.hit': (fx, S) => fx.event({ type: 'bubblePop', x: edge(S).x, y: edge(S).y, why: 'hit', player: S.player }),
  'bubble.pop': (fx, S) => fx.event({ type: 'bubblePop', x: S.tx, y: S.ty, why: 'burst', player: S.player }),
  'bubble.expire': (fx, S) => fx.event({ type: 'bubblePop', x: S.tx, y: S.ty, why: 'expire', player: S.player }),
  'bubble.foam': (fx, S) => { const e = edge(S, 1.3); fx.event({ type: 'shield', ship: S.tgt, arc: 'fore', x: e.x, y: e.y, amount: 10, wid: 'bubble', player: false }); fx.event({ type: 'bubblePop', x: e.x, y: e.y, why: 'burst', player: S.player }); },
  'bubble.trap': (fx, S) => { if (S.tgt.id >= 0) { shipState(fx, S.tgt).bub = 3; fx.event({ type: 'status', ship: S.tgt, id: 'bubbled', on: false, dur: 0, stage: 0, player: false, byPlayer: true }); } else bigPop(fx, S.tgt, true); },
  'bubble.trouble': (fx, S) => { const e = edge(S); trouble(fx, e.x, e.y, S.tgt); fx.event({ type: 'bubblePop', x: e.x, y: e.y, why: 'hit', player: S.player }); },
  'storm.muzzle': (fx, S) => { fx.event(shotEv(S, 'storm')); for (let i = 0; i < 6; i++) { const a = fxRand() * TAU; wpn(fx).zaps.add(S.sx + Math.cos(a) * 9, S.sy + Math.sin(a) * 9, S.sx + Math.cos(a + 1.6) * 9, S.sy + Math.sin(a + 1.6) * 9, 7, 0.1, 2.2, 0.9, 0.4, 4, 0, 0, i * 0.08); } },
  'storm.bolt': (fx, S) => { fx.event(shotEv(S, 'storm')); fx.event({ type: 'chain', pts: [S.sx, S.sy, S.tx, S.ty], n: 1, mk: S.mk, player: S.player }); },
  'storm.chain': (fx, S) => { fx.event(shotEv(S, 'storm')); fx.event({ type: 'chain', pts: chainPts(S, 2), n: 3, mk: S.mk, player: S.player }); },
  'storm.impact': (fx, S) => stormNode(fx, S.tx, S.ty, 0, 0, 0),
  'storm.shield': (fx, S) => { const e = edge(S, 1.3); fx.event({ type: 'shield', ship: S.tgt, arc: 'fore', x: e.x, y: e.y, amount: 11, left: 0.6, wid: 'storm', player: false }); fx.event({ type: 'chain', pts: [S.sx, S.sy, e.x, e.y], n: 1, mk: S.mk, player: S.player }); },
  'storm.fizz': (fx, S) => { fx.event(shotEv(S, 'storm')); fx.event({ type: 'chain', pts: [S.sx, S.sy, S.sx + Math.cos(S.a) * 300, S.sy + Math.sin(S.a) * 300], n: 0, mk: S.mk, player: S.player }); },
  'storm.forked': (fx, S) => { fx.event(shotEv(S, 'storm', { mk: 3 })); fx.event({ type: 'chain', pts: chainPts(S, 3), n: 4, mk: 3, player: S.player }); },
  'scrap.muzzle': (fx, S) => fx.event(shotEv(S, 'scrap')),
  'scrap.pellets': (fx, S) => demoPellets(fx, S, false),
  'scrap.hot': (fx, S) => demoPellets(fx, { ...S, mk: 3 }, true),
  'scrap.hit': (fx, S) => { for (let i = 0; i < 3; i++) { const e = edge(S); fx.event({ type: 'hit', ship: S.tgt, x: e.x + fxSign() * 8, y: e.y + fxSign() * 8, dmg: 6, wid: 'scrap', player: false }); } },
  'scrap.ricochet': (fx, S) => { for (let i = 0; i < 4; i++) { const e = edge(S, 1.3), j = fxSign() * 0.5, d = hyp(e.x - S.tx, e.y - S.ty); fx.event({ type: 'shield', ship: S.tgt, arc: 'fore', x: S.tx + ((e.x - S.tx) * Math.cos(j) - (e.y - S.ty) * Math.sin(j)) * (d ? 1 : 0), y: S.ty + ((e.x - S.tx) * Math.sin(j) + (e.y - S.ty) * Math.cos(j)), amount: 5, wid: 'scrap', player: false }); } },
  'scrap.swat': (fx, S) => fx.event({ type: 'rocketPop', x: (S.sx + S.tx) / 2, y: (S.sy + S.ty) / 2, hit: false, player: false, why: 'scrap' }),
  'scrap.blam': (fx, S) => { fx.event(shotEv(S, 'scrap')); for (let i = 0; i < 6; i++) { const e = edge(S, 0.8); fx.event({ type: 'hit', ship: S.tgt, x: e.x + fxSign() * 10, y: e.y + fxSign() * 10, dmg: 6, wid: 'scrap', player: false }); } },
  'singularity.launch': (fx, S) => fx.event({ type: 'heavy', wid: 'singularity', mk: S.mk, x: S.sx, y: S.sy, a: S.a, ship: S.src, player: S.player, targets: null }),
  'singularity.torpedo': (fx, S) => demoTorp(fx, S),
  'singularity.well': (fx, S) => demoWell(fx, S),
  'singularity.swallow': (fx, S) => demoWell(fx, S, { eatEvery: 0.35 }),
  'singularity.implode': (fx, S) => fx.event({ type: 'implode', x: S.tx, y: S.ty, r: 130, dmg: 110, n: 2, player: S.player }),
  'singularity.horizon': (fx, S) => demoWell(fx, { ...S, mk: 3 }, { eatEvery: 0.22 }),
  'swarm.launch': (fx, S) => demoRockets(fx, S, 6 + (S.mk - 1)),
  'swarm.rocket': (fx, S) => demoRockets(fx, S, 3),
  'swarm.hostile': (fx, S) => demoRockets(fx, { ...S, player: false }, 4, { host: true }),
  'swarm.blind': (fx, S) => demoRockets(fx, S, 3, { blind: true }),
  'swarm.split': (fx, S) => fx.event({ type: 'heavy', wid: 'swarm', mk: S.mk, x: S.sx, y: S.sy, a: S.a, ship: S.src, player: S.player, targets: S.tgt.id >= 0 ? [S.tgt.id] : [] }),
  'swarm.hit': (fx, S) => { const e = edge(S); fx.event({ type: 'rocketPop', x: e.x, y: e.y, hit: true, player: S.player }); },
  'swarm.fizzle': (fx, S) => fx.event({ type: 'rocketPop', x: S.tx, y: S.ty, hit: false, player: S.player }),
  'swarm.hugpile': (fx, S) => { for (let i = 0; i < 4; i++) later(fx, i * 0.12, (f) => { const e = edge(S); hugBurst(f, e.x, e.y, i); }); },
  'dragonfire.ignite': (fx, S) => demoFlame(fx, S, { dur: 0.5 }),
  'dragonfire.cone': (fx, S) => demoFlame(fx, S, { sweep: 0.25 }),
  'dragonfire.shield': (fx, S) => demoFlame(fx, S, { dur: 1.5 }),
  'dragonfire.end': (fx, S) => demoFlame(fx, S, { dur: 0.3 }),
  'dragonfire.wildfire': (fx, S) => { for (let i = 0; i < 2; i++) { const a = S.a + (i ? 1.1 : -1.1); leap(fx, S.tx, S.ty, S.tx + Math.cos(a) * 160, S.ty + Math.sin(a) * 160); } explode(fx, 'S', S.tx, S.ty, 24, 'fantasy'); },
  'kegs.drop': (fx, S) => demoKeg(fx, S, { fizzleAt: 2.2 }),
  'kegs.keg': (fx, S) => demoKeg(fx, S, { fizzleAt: 2.6 }),
  'kegs.arm': (fx, S) => demoKeg(fx, S, { armIn: 0.2, fizzleAt: 2.2, quiet: true }),
  'kegs.boom': (fx, S) => demoKeg(fx, S, { blowAt: 0.9 }),
  'kegs.chain': (fx, S) => { for (let i = 0; i < 4; i++) demoKeg(fx, S, { x: S.sx - 80 - i * 70, y: S.sy + (i % 2 ? 30 : -30), roll: 0, blowAt: i === 0 ? 1.0 : null, armIn: 0.3, quiet: i > 0 }); },
  'kegs.fizzle': (fx, S) => demoKeg(fx, S, { fizzleAt: 0.9 }),
  'kegs.sticky': (fx, S) => demoKeg(fx, { ...S, mk: 3 }, { x: S.tx - 170, y: S.ty, roll: 0, armIn: 0.3, sticky: true, tgt: S.tgt }),
  'mine.idle': (fx, S) => demoKeg(fx, S, { mine: true, x: S.tx - 90, y: S.ty, roll: 0, armIn: 0.2, fizzleAt: 2.3 }),
  'mine.beep': (fx, S) => demoKeg(fx, S, { mine: true, x: S.tx - 90, y: S.ty, roll: 0, armIn: 0.2, blowAt: 0.8 }),
};
function demoPellets(fx, S, hot) {
  fx.event(shotEv(S, 'scrap'));
  const range = techMk('scrap', S.mk).range;
  for (let i = 0; i < 6; i++) {
    const a = S.a - 0.2 + (0.4 * (i + 0.5)) / 6 + fxSign() * 0.02, sp = 780 * fxRange(0.92, 1.08);
    wpn(fx).demo.shots.push({ x: S.sx, y: S.sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: range / sp, dmg: 6, wid: 'scrap', mk: S.mk, kind: 'pellet', flown: 0, mx: S.sx, my: S.sy,
      hot: hot ? 4 : 0, team: S.team, player: S.player, tgt: S.tgt, hull: true, _demo: 1 });
  }
}
function hugBurst(fx, x, y, i) {
  fx.event({ type: 'rocketPop', x: x + fxSign() * 6, y: y + fxSign() * 6, hit: true, player: true });
  if (i >= 2) { fx.glyphQ(GLYPH.heart, x, 14, y, 4, PINK, 1, 0.3, true, 0, 0, 70, 1); fx.burst(P_HEART_POP, 16, x, 8, y, 200, 0.6); }
}

export const WEAPON_FX_IDS = Object.freeze(Object.keys(RECIPES));
export const SOUND_OF = Object.freeze({
  'plasma.muzzle': 'plasma', 'plasma.fan': 'plasma', 'plasma.bolt': 'plasma', 'plasma.hostile': 'eplasma', 'plasma.hit': 'hit', 'plasma.shield': 'shield',
  'disint.start': 'disintOn', 'disint.beam': 'loop:beam', 'disint.heat': 'loop:beam', 'disint.melt': 'disintHit', 'disint.shield': 'loop:beam', 'disint.bubble': 'loop:beam',
  'disint.kill': 'loop:beam', 'disint.punch': 'loop:beam',
  'bubble.muzzle': 'bubble', 'bubble.bubble': 'bubble', 'bubble.hostile': 'bubble', 'bubble.soak': 'bubbleSoak', 'bubble.hit': 'bubblePop', 'bubble.pop': 'bubblePop',
  'bubble.expire': 'bubblePop', 'bubble.foam': 'bubblePop', 'bubble.trap': 'bubbleTrap', 'bubble.trouble': 'bubblePop',
  'storm.muzzle': 'stormFizz', 'storm.bolt': 'storm', 'storm.chain': 'stormJump', 'storm.impact': 'storm', 'storm.shield': 'storm', 'storm.fizz': 'stormFizz', 'storm.forked': 'thunder',
  'scrap.muzzle': 'scrap', 'scrap.pellets': 'scrap', 'scrap.hot': 'scrap', 'scrap.hit': 'scrapHit', 'scrap.ricochet': 'scrapHit', 'scrap.swat': 'pop', 'scrap.blam': 'scrap',
  'singularity.launch': 'torpedo', 'singularity.torpedo': 'torpedo', 'singularity.well': 'loop:well', 'singularity.swallow': 'wellGulp', 'singularity.implode': 'implode',
  'singularity.horizon': 'loop:well',
  'swarm.launch': 'swarm', 'swarm.rocket': 'swarm', 'swarm.hostile': 'swarm', 'swarm.blind': 'swarm', 'swarm.split': 'swarmLock', 'swarm.hit': 'swarmHit',
  'swarm.fizzle': 'swarmMiss', 'swarm.hugpile': 'swarmHit',
  'dragonfire.ignite': 'dragonOn', 'dragonfire.cone': 'loop:flame', 'dragonfire.shield': 'loop:flame', 'dragonfire.end': 'dragonOn', 'dragonfire.wildfire': 'ignite',
  'kegs.drop': 'kegDrop', 'kegs.keg': 'kegDrop', 'kegs.arm': 'kegArm', 'kegs.boom': 'kegBoom', 'kegs.chain': 'kegBoom', 'kegs.fizzle': 'kegFizzle', 'kegs.sticky': 'kegArm',
  'mine.idle': 'mineBeep', 'mine.beep': 'mineBeep',
});

// ================================================================ install
export function install(reg) {
  // The list drawers and the muzzle are claimed again in the per-layer init: index.js installs its stand-ins when the
  // first FxLayer is made, which may be after this module was registered (draw: the last registration wins).
  const claim = () => {
    if (DEFAULTS && DEFAULTS.shot) reg.off('shot', DEFAULTS.shot);
    reg.draw('shots', drawShots); reg.draw('beams', drawBeams); reg.draw('bubbles', drawBubbles); reg.draw('rockets', drawRockets);
    reg.draw('torps', drawTorps); reg.draw('wells', drawWells); reg.draw('kegs', drawKegs); reg.draw('flames', drawFlames);
  };
  reg.init((fx) => {
    claim();
    fx.dtNow = 1 / 60;
    fx.ext.wpn = new WeaponFx(fx);
  });
  claim();
  reg.on('shot', onShot);
  reg.on('heavy', onHeavy);
  reg.on('chain', onChain);
  reg.on('bubblePop', onBubblePop);
  reg.on('bubbleSoak', onBubbleSoak);
  reg.on('rocketPop', onRocketPop);
  reg.on('wellOpen', onWellOpen);
  reg.on('wellSwallow', onWellSwallow);
  reg.on('implode', onImplode);
  reg.on('flameOn', onFlameOn);
  reg.on('flameOff', onFlameOff);
  reg.on('kegDrop', onKegDrop);
  reg.on('kegArm', onKegArm);
  reg.on('kegFizzle', onKegFizzle);
  reg.on('kegBoom', onKegBoom);
  reg.on('mineBeep', onMineBeep);
  reg.on('hit', onHit);
  reg.on('shield', onShield);
  reg.on('status', onStatus);
  reg.on('boom', onBoom);
  reg.tick(tick);
  for (const id of WEAPON_FX_IDS) reg.recipe(id, (fx, o) => { if (fx.ext.wpn) RECIPES[id](fx, stageOf(fx, o)); });
}
