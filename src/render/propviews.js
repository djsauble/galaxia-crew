// Mission props (60 §7, 5.11; 90 3.5, 8.2 PropLayer): cargo pods and pickups, beacons and listening posts, drifting
// rocks, weather clouds, and the lamps, tethers and barrier ribs of mission structures. Reads the sim, writes nothing.
//
// Exports
//   PropLayer          new PropLayer(parent, opts). parent: the THREE.Scene (or a Group); the layer adds one Group to it.
//     opts.fx          anything with frameQuad(shape, x, y, z, sx, sy, rot, colour, alpha, param, flat, minPx, alphaBlend)
//                      (FxLayer, fx/index.js). Every glow, lamp, ring, ping, puff and sparkle goes through it as a frame
//                      quad. Without it the layer makes and owns three FxQuads batches (Q+ over, Q+ under, Q~: 3 more draw
//                      calls) and updates and uploads them itself at the end of sync.
//     opts.rockMeshes  true: also draw the `rock` props' meshes (three shapes of 60 2.7). Off by default, because in the
//                      game BodyLayer draws mission rocks in its asteroid meshes (60 7.3); this layer adds their dust trail.
//     build(w)         new world (new game, load): forget per-prop state.
//     sync(w, simDt, fxDt, cam)   once per rendered frame, before FxLayer.sync (90 8.2 layer order). No object allocation, except
//                      a small record the first time a prop or structure id is seen (0.2 to 0.3 KB a frame of boxed
//                      numbers remain in the quad calls). Reads w.props (3.5: pickup, beacon, rock,
//                      zone), w.ships (structures: turret, outpost, gen; their team, sentry, barrier, host, gens0, alive),
//                      w.player (pickup zip target), w.c.mission.giver (banner colour). cam = { focus: { x, y } } or
//                      { x, y }: the point the camera looks at (weather puff budget); optional.
//     event(ev)        pickup, pickupSeen, gate, scanTick, boom (a generator's tether snaps), shieldPop, alarm.
//     dispose()        removes and frees everything it made.
//     stats()          { draws, instances, quads }
//   PROP_SKINS         the skins drawn: { pickup: [6], beacon: [8], zone: ['glitter', 'dark'] }
// Draw calls: one InstancedMesh per prop skin in use (ToonLit, ink outline baked in with the kit's Bake; hidden while
// empty), rocks in three shapes (only with rockMeshes), one rib batch while an outpost barrier stands, one light-pillar
// batch while a beacon is `next`. Every glow, ring, puff and sparkle is a frame quad (FxLayer's batches).
// 3D mode (w.fp, 91): everything flat turns to the eye by itself (frameQuad's flat 1). On top of that a race gate stands
// upright and turns its open side to the crew until they are close, then holds still while they fly through it; pickups are
// drawn half again as big; weather is a bank of cloud with height, not a sheet; lamps shine from where the lamp is; and
// what belongs to a structure sits at its height (s.z).
// Not here (other owners): mines (FxLayer's keg mesh), structure models and turret aim lines (ShipLayer / fx/world.js),
// the barrier dome itself (ShieldBatch, via FxLayer), HUD rings and markers (overlays.js).
import * as THREE from '../../vendor/three.module.min.js';
import { Bake } from './shipkit.js';
import { ToonLit, SHARED, markRange } from './light.js';
import { FxQuads, SHAPE, GLYPH, uniformsFrom } from './fx/pools.js';
import { ANCHORS } from '../sim/anchors.js';
import { FACTIONS } from '../sim/data.js';

const TAU = Math.PI * 2;
const { sin, cos, min, max, abs, sqrt, atan2 } = Math;
const hypot = (x, y) => sqrt(x * x + y * y); // Math.hypot boxes its result in V8; this one inlines (sync is per frame)
const fract = (x) => x - Math.floor(x);
const rnd = (n) => fract(sin(n * 127.1 + 311.7) * 43758.5453);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const C = (hex) => new THREE.Color(hex);

export const PROP_SKINS = Object.freeze({
  pickup: ['crate', 'pod', 'barrel', 'gold', 'egg', 'fluff'],
  beacon: ['buoy', 'post', 'gate', 'bonfire', 'jump', 'lamp', 'ring', 'banner'],
  zone: ['glitter', 'dark'],
});
const PICK_GLOW = { crate: C('#ffe27a'), pod: C('#9ff3ff'), barrel: C('#8dffa8'), gold: C('#ffd34d'), egg: C('#ffb46b'), fluff: C('#ffc4e6') };
const COL = {
  white: C('#ffffff'), idle: C('#ffe9b0'), next: C('#9ff3ff'), done: C('#7dff8a'), gold: C('#ffd34d'), warm: C('#ffb86b'),
  swirl: C('#b28dff'), shield: C('#6fd3ff'), barrier: C('#ffe9a8'), core: C('#ffe27a'), mint: C('#8dffa8'),
  sentry: C('#ffe27a'), hostile: C('#ff3b2e'), dust: C('#b0764a'), pink: C('#ffc4e6'), ink: C('#05061a'), murk: C('#231a57'), lit: C('#ffe9a8'),
  fire: [C('#ffb02e'), C('#5dff7a'), C('#ff5a2a')], pastel: [C('#ff9fe0'), C('#9ff3ff'), C('#fff3a0'), C('#8dffc8')],
  leaf: C('#8ce06a'), rib: C('#e6f8ff'),
};
const STATE_COL = { idle: COL.idle, next: COL.next, done: COL.done };
const ROCK_TINT = [C('#8d8577'), C('#6f6a78'), C('#9a8468'), C('#8d8577'), C('#9a6b4f'), C('#6f6a78'), C('#bfe6f2'), C('#9a8468')];

// ---------------------------------------------------------------- skins, baked with the ship kit
const WOOD = '#b07a44', WOOD_D = '#7a4f2a', METAL = '#8b8f9e', DARK = '#3a3c48', ROPE = '#d9b77a';
const SKIN = {
  crate(b) {
    b.box(0, 0, 0, 16, 14.5, 14.5, WOOD, { bevel: 1.1 });
    for (const y of [-3.6, 3.6]) b.box(0, y, 0, 16.3, 0.8, 14.8, WOOD_D, { ink: 0 });
    for (const z of [-7.35, 7.35]) b.box(0, 0, z, 18.5, 1.6, 0.5, WOOD_D, { ink: 0, rot: [0, 0, 0.72] });
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) b.box(sx * 7.1, sy * 6.4, sz * 6.4, 3.2, 3, 3, METAL, { bevel: 0.6, ink: 1, gloss: 0.6 });
    b.torus('x', 0, 7.2, 0, 3.4, 0.75, ROPE, { arc: Math.PI });
  },
  pod(b) {
    b.ell(0, 0, 0, 11.5, 7, 7, '#e9eef7', { gloss: 0.3 });
    b.cyl('x', 0, 0, 0, 5, 7.25, 7.25, '#3a8fd8', { ink: 0 });
    for (const x of [-10.6, 10.6]) b.ell(x, 0, 0, 1.6, 4.2, 4.2, DARK, { ink: 1 });
    for (const x of [-5.5, 5.5]) b.torus('x', x, 6.4, 0, 2.3, 0.65, METAL, { arc: Math.PI });
    b.ell(0, 7.2, 0, 1.6, 1.4, 1.6, '#c8fbff', { emit: 1, ink: 1 });
  },
  barrel(b) {
    b.lathe('y', 0, 0, 0, [[0.01, -7.5], [5.4, -7.5], [6.6, -3.8], [7, 0], [6.6, 3.8], [5.4, 7.5], [0.01, 7.5]], '#c08a52', { seg: 16 });
    for (const y of [-4.8, 4.8]) b.torus('y', 0, y, 0, 6.55, 0.6, METAL, { ink: 0 });
    b.torus('y', 0, 0, 0, 7.05, 1.1, '#39b85a', { ink: 0 });
    b.cyl('y', 0, 8.4, 0, 2.4, 1.9, 1.5, '#d9b07a');
  },
  gold(b) {
    b.box(0, -2.5, 0, 16, 9, 11, '#9a5f2e', { bevel: 1 });
    for (const x of [-5.5, 5.5]) b.box(x, -2.5, 0, 1.6, 9.3, 11.3, '#e0b040', { ink: 0 });
    b.box(7.9, -1.4, 0, 1, 2.6, 2.4, '#e0b040', { ink: 1 });
    b.push(-8, 2.1, 0, 0, 0, 1.95); b.box(5.5, 1.3, 0, 11, 2.6, 11, '#9a5f2e', { bevel: 0.8 }); b.box(5.5, 1.5, 0, 11.2, 2.8, 2, '#e0b040', { ink: 0 }); b.pop();
    b.ell(0, 2.2, 0, 7.4, 2.6, 5, '#f0b830', { ink: 1 });   // the heap
    const coins = [[-3, 3.6, -2], [1, 4.4, 2], [4, 3.6, -2.5], [-1, 5.2, 0], [3, 5, 0.5], [-4.5, 3.8, 2.5], [6.8, 2.4, 1.5], [8.6, -1.2, -2.5], [9.3, -4.2, 1.2], [-6, 2.8, -2.6]];
    coins.forEach(([x, y, z], i) => b.cyl('y', x, y, z, 0.8, 2.8, 2.8, '#ffd34d', { rot: [rnd(i) * 0.8, 0, rnd(i + 9) * 0.8], gloss: 0.8, seg: 12, ink: 1 }));
    b.ell(0.5, 5.6, -0.5, 1.7, 1.7, 1.7, '#ff4d8a', { gloss: 1, ink: 1 });
  },
  egg(b) {
    b.torus('y', 0, -5, 0, 7.6, 3.1, '#c99a4a', { ao: 0.4 });
    for (let i = 0; i < 9; i++) { const a = i * 0.7; b.cyl('x', cos(a) * 7.8, -3.6 + (i % 3) * 0.7, sin(a) * 7.8, 9, 0.45, 0.45, '#e8c46a', { rot: [0, -a + 1.2, 0.3], ink: 0 }); }
    b.ell(0, 2.4, 0, 6.6, 9, 6.6, '#f6eedc', { gloss: 0.3 });
    for (let i = 0; i < 14; i++) {
      const a = rnd(i) * TAU, yy = -0.4 + rnd(i + 3) * 1.2, r = sqrt(max(0, 1 - yy * yy * 0.6));
      b.ell(cos(a) * 6.3 * r, 2.4 + yy * 7.5, sin(a) * 6.3 * r, 0.9, 0.9, 0.9, '#b08a6a', { ink: 0 });
    }
    b.push(5.2, 4, 3.4, 0, -0.6, 0); for (let i = 0; i < 3; i++) b.box(0.2, i * 1.6 - 1.6, 0, 0.4, 1.9, 0.5, '#ffb46b', { emit: 1, ink: 0, rot: [0, 0, (i % 2 ? 0.7 : -0.7)] }); b.pop();
  },
  fluff(b) {
    b.ell(0, 0, 0, 8, 7.5, 8, '#fff3fa');
    const bumps = [[6, 2, 0], [-5.5, 2.5, 2], [0, 6, 1], [2, -1, 6], [-2, 0, -6], [4, 4, -4], [-4, 4.5, -3], [3, -4, -3]];
    bumps.forEach(([x, y, z], i) => b.ell(x, y, z, 4.2, 3.8, 4.2, i % 3 ? '#ffe4f1' : '#ffd0e6'));
    for (let i = 0; i < 4; i++) { const a = i * 1.6 + 0.4; b.cyl('y', cos(a) * 9.5, 3 + i, sin(a) * 9.5, 5, 0.3, 0.6, '#ffe4f1', { rot: [sin(a) * 0.9, 0, -cos(a) * 0.9], ink: 0 }); }
  },
  // beacons
  buoy(b) {
    b.torus('y', 0, 0, 0, 6, 2.4, '#ff5a4a', { ao: 0.3 });
    for (let i = 0; i < 4; i++) b.torus('y', 0, 0, 0, 6, 2.45, '#ffffff', { arc: 0.6, rot: [0, i * Math.PI / 2, 0], ink: 0 });
    for (let i = 0; i < 3; i++) { const a = i * TAU / 3; b.push(cos(a) * 3, 11, sin(a) * 3, 0, -a, 0.27); b.cyl('y', 0, 0, 0, 22.6, 0.8, 0.8, METAL, { ink: 1 }); b.pop(); }
    b.cyl('y', 0, 23, 0, 2.6, 2.2, 2.6, DARK);
    b.ell(0, 26, 0, 2.2, 2.8, 2.2, '#fff6dc', { emit: 1, ink: 1 });
    b.cyl('y', 0, 29, 0, 1, 2.6, 0.6, DARK);
    b.push(0, 17, 0, 0, 0, 0); b.cyl('x', 2.4, 0, 0, 1.4, 0.4, 0.4, METAL, { ink: 0 }); b.lathe('x', 3, 0, 0, [[0.01, 0], [2.4, 0.6], [4, 1.8]], '#e9eef7', { seg: 12, ink: 1 }); b.pop();
  },
  post(b) {
    b.ell(0, -1.5, 0, 7, 3.2, 7, '#5a6478');
    b.torus('y', 0, -0.5, 0, 6.8, 0.9, '#ffb02e', { ink: 0 });
    b.cyl('y', 0, 14, 0, 28, 1.7, 1.1, '#c9d2e2');
    for (const y of [9, 18]) b.cyl('y', 0, y, 0, 1.2, 2.4, 2.4, DARK, { ink: 0 });
  },
  postHead(b) {   // the spinning head: three dishes and the blinking tip
    [[26, 0], [33, 2.1], [40, 4.2]].forEach(([y, a]) => {
      b.push(0, y, 0, 0, a, 0);
      b.cyl('x', 2, 0, 0, 4, 0.5, 0.5, METAL, { ink: 0 });
      b.lathe('x', 4, 0, 0, [[0.01, 0], [2.6, 0.7], [4.4, 2.2], [4.8, 2.9]], '#eef3fb', { seg: 14 });
      b.cyl('x', 7, 0, 0, 2.6, 0.35, 0.2, METAL, { ink: 0 });
      b.pop();
    });
    b.cyl('y', 0, 33, 0, 16, 0.9, 0.9, '#c9d2e2', { ink: 1 });
    b.ell(0, 46, 0, 1.6, 2, 1.6, '#ff7a66', { emit: 1, ink: 1 });
  },
  gate(b) {
    b.torus('y', 0, 0, 0, 90, 6, '#c9cee0', { seg: 64 });
    b.torus('y', 0, 3.4, 0, 90, 2.2, '#9ff3ff', { seg: 64, emit: 0.7, ink: 0 });
    for (let i = 0; i < 8; i++) { const a = i * TAU / 8; b.push(cos(a) * 90, 5.8, sin(a) * 90, 0, -a, 0); b.box(0, 0, 0, 5, 1.6, 9, '#fff6dc', { emit: 1, ink: 1 }); b.pop(); }
    for (let i = 0; i < 4; i++) { const a = i * TAU / 4 + TAU / 16; b.push(cos(a) * 90, 0, sin(a) * 90, 0, -a, 0); b.box(0, 0, 0, 15, 15, 7, '#6a7088', { bevel: 1.2 }); b.pop(); }
  },
  bonfire(b) {
    b.ell(0, -3, 0, 10, 3.6, 10, '#4a4a5a');
    b.lathe('y', 0, 0, 0, [[0.01, 0], [5, 0.4], [8.4, 4.2], [9.2, 6.4], [8.2, 6.6], [5, 2.2]], '#3a3c48', { seg: 16 });
    b.torus('y', 0, 6.2, 0, 8.8, 0.7, '#e8b84a', { ink: 0 });
    b.cyl('x', 0, 4.4, 0, 11, 1.5, 1.5, '#7a4f2a', { rot: [0, 0.6, 0] }); b.cyl('x', 0, 4.8, 0, 11, 1.4, 1.4, '#8a5a2a', { rot: [0, -0.7, 0] });
    b.ell(0, 5, 0, 3.6, 1.2, 3.6, '#ffb02e', { emit: 1, ink: 0 });
  },
  pylon(b) {
    b.cyl('y', 0, 0, 0, 4, 5.2, 4.4, '#4a4462');
    b.cyl('y', 0, 9, 0, 14, 3, 1.6, '#6a6488');
    for (let i = 0; i < 3; i++) { const a = i * TAU / 3; b.box(cos(a) * 4.2, 3, sin(a) * 4.2, 1.2, 7, 4, '#4a4462', { rot: [0, -a, 0], ink: 1 }); }
    b.ell(0, 17.5, 0, 2.2, 3, 2.2, '#e4d0ff', { emit: 1, ink: 1 });
  },
  lamp(b) {
    b.ell(0, -2, 0, 6.5, 3, 6.5, '#6a5a4a');
    b.torus('y', 0, -1, 0, 6.2, 0.8, '#e8b84a', { ink: 0 });
    for (let i = 0; i < 4; i++) b.torus('z', 0, 2 + i * 2.6, 0, 1.2, 0.35, METAL, { rot: [0, (i % 2) * 1.57, 0], ink: 0 });
    b.cyl('y', 0, 12, 0, 1.6, 3.8, 3.8, '#c99a3e');
    b.ell(0, 16.4, 0, 3.4, 4.2, 3.4, '#fff0b8', { emit: 1, ink: 1 });
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.785; b.box(cos(a) * 3.3, 16.4, sin(a) * 3.3, 0.7, 7.4, 0.7, '#c99a3e', { ink: 0 }); }
    b.cyl('y', 0, 21, 0, 1.4, 3.6, 1.2, '#c99a3e');
    b.torus('z', 0, 22.6, 0, 1.3, 0.4, METAL, { ink: 0 });
  },
  banner(b) {
    b.ell(0, -2, 0, 7, 3.2, 7, '#6a5a4a');
    b.torus('y', 0, -1, 0, 6.8, 0.8, '#e8b84a', { ink: 0 });
    b.cyl('y', 0, 20, 0, 40, 1, 0.8, '#8a5a2a');
    b.cyl('y', 0, 38, 0, 1.2, 1.4, 1.4, '#e8b84a', { ink: 0 });
    b.ell(0, 41, 0, 1.7, 1.7, 1.7, '#ffd34d', { gloss: 1 });
  },
  pennant(b) {   // white: tinted to the giver's colour per instance; three strips so the tip sways more than the hoist
    const strips = [[0, 7, 0.08], [7, 15, 0.45], [15, 24, 1]];
    strips.forEach(([x0, x1, sw], i) => {
      const tip = i === 2;
      const pts = tip ? [[x0, 0], [x1, -2], [x1 - 5, -6], [x1, -10], [x0, -12]] : [[x0, 0], [x1, -0.8 * (i + 1)], [x1, -12 + 0.8 * (i + 1)], [x0, -12]];
      b.fin(pts, 0, 0.8, '#ffffff', { sway: sw, ink: 1, bevel: 0.2 });
    });
    b.box(1.5, -6, 0, 1.2, 11, 1.1, '#ffd34d', { ink: 0 });
  },
};
const ROCK_SHAPES = 3, ROCK_NAMES = ['rock0', 'rock1', 'rock2'];
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), fx = x - xi, fy = y - yi, fz = z - zi;
  const h = (a, b, c) => rnd(a * 157.31 + b * 113.07 + c * 271.93);
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz), L = (a, b, t) => a + (b - a) * t;
  return L(L(L(h(xi, yi, zi), h(xi + 1, yi, zi), u), L(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
    L(L(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), L(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
}
// 60 2.7: displaced icosahedron, 2 to 4 craters, flat faces, crater floors darker and ridges lighter, X-Z footprint near 1.
function rockGeometry(k) {
  const g = new THREE.IcosahedronGeometry(1, 2), P = g.attributes.position, n = P.count;
  const craters = [];
  for (let i = 0; i < 2 + (k % 3); i++) { const a = rnd(k * 11 + i) * TAU, e = (rnd(k * 7 + i) - 0.3) * 1.2; craters.push([cos(a) * cos(e), sin(e), sin(a) * cos(e)]); }
  const shade = new Float32Array(n), v = new THREE.Vector3();
  let fp = 0;
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(P, i).normalize();
    const nz = vnoise(v.x * 1.7 + k * 5, v.y * 1.7, v.z * 1.7) * 0.6 + vnoise(v.x * 3.4, v.y * 3.4 + k * 3, v.z * 3.4) * 0.3 + vnoise(v.x * 7, v.y * 7, v.z * 7 + k) * 0.1;
    let d = 1 + (nz - 0.5) * 0.6, s = 0.9 + (nz - 0.5) * 0.7;
    for (const c of craters) { const dot = v.x * c[0] + v.y * c[1] + v.z * c[2], ang = Math.acos(min(1, max(-1, dot))); if (ang < 0.45) { d -= 0.22 * (1 - ang / 0.45); s = 0.68; } else if (ang < 0.56) { d += 0.06; s = 1.18; } }
    v.multiplyScalar(d); P.setXYZ(i, v.x, v.y * 0.82, v.z); shade[i] = s;
    fp = max(fp, hypot(v.x, v.z));
  }
  for (let i = 0; i < n; i++) P.setXYZ(i, P.getX(i) / fp, P.getY(i) / fp, P.getZ(i) / fp);
  g.computeVertexNormals();
  let i = 0;
  const colorFn = () => { const s = shade[i++] || 1, c = Math.round(min(255, 214 * s)); return '#' + c.toString(16).padStart(2, '0').repeat(3); };
  return { g, colorFn };
}

function bakeSkin(name) {
  const b = new Bake('close');
  if (name.startsWith('rock')) {
    const { g, colorFn } = rockGeometry(+name.slice(4));
    b.part(g, new THREE.Matrix4(), '#d6d6d6', { colorFn, ao: 0.25 }); g.dispose();
  } else SKIN[name](b);
  const out = b.finish();
  out.glow.dispose();
  return out.body;
}
const SKIN_R = { crate: 12, pod: 12, barrel: 9, gold: 12, egg: 11, fluff: 11, buoy: 12, post: 10, postHead: 10, gate: 90, bonfire: 10, pylon: 6, lamp: 8, banner: 8, pennant: 10, rock0: 1, rock1: 1, rock2: 1 };
const SKIN_CAP = { gate: 12, pylon: 48, rock0: 32, rock1: 32, rock2: 32 };
const TINTED = { pennant: 1, gate: 1, rock0: 1, rock1: 1, rock2: 1 };

// Light pillars (5.11, a beacon marked `next`): a camera-facing vertical strip standing on the beacon, one draw call.
const PILLAR_VS = `
varying vec2 vUv;
void main(){
  vec3 base = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float wd = length(instanceMatrix[0].xyz), ht = length(instanceMatrix[1].xyz);
  vec3 to = cameraPosition - base; to.y = 0.0;
  vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), normalize(to + vec3(0.0001, 0.0, 0.0))));
  gl_Position = projectionMatrix * viewMatrix * vec4(base + side * position.x * wd + vec3(0.0, position.y * ht, 0.0), 1.0);
  vUv = vec2(position.x + 0.5, position.y);
}`;
const PILLAR_FS = `
uniform vec3 uCol; uniform float uAlpha, uTime;
varying vec2 vUv;
void main(){
  float e = 1.0 - abs(vUv.x * 2.0 - 1.0), core = smoothstep(0.75, 1.0, e);
  float a = (pow(e, 1.6) * 0.7 + core * 0.6) * pow(1.0 - vUv.y, 1.3) * uAlpha * (0.85 + 0.15 * sin(uTime * 5.0 - vUv.y * 9.0));
  gl_FragColor = vec4(mix(uCol, vec3(1.0), core * 0.6), a);
  #include <colorspace_fragment>
}`;

// the fallback quad sink when no FxLayer is given (dev pages, or before the wiring phase)
class OwnQuads {
  constructor(group) {
    const U = uniformsFrom(SHARED);
    this.qOver = new FxQuads(640, 'add', U, 40); this.qUnder = new FxQuads(256, 'add', U, 0); this.qAlpha = new FxQuads(256, 'alpha', U, 10);
    this.all = [this.qOver, this.qUnder, this.qAlpha];
    group.add(this.qOver.mesh, this.qUnder.mesh, this.qAlpha.mesh);
  }
  frameQuad(shape, x, y, z, sx, sy, rot, c, a, param = 0, flat = 0, minPx = 0, alphaBlend = false) {
    (alphaBlend ? this.qAlpha : y < 0 ? this.qUnder : this.qOver).frame(shape, x, y, z, sx, sy, rot, c.r, c.g, c.b, a, param, flat ? 1 : 0, minPx, 0);
  }
  flush(dt) { for (let i = 0; i < 3; i++) { this.all[i].update(dt); this.all[i].upload(); } }
  live() { return this.qOver.live() + this.qUnder.live() + this.qAlpha.live(); }
  dispose() { this.qOver.dispose(); this.qUnder.dispose(); this.qAlpha.dispose(); }
}

const S_GLOW = SHAPE.glow, S_RING = SHAPE.ring, S_STREAK = SHAPE.streak, S_BEAM = SHAPE.beam, S_WEDGE = SHAPE.wedge, S_DISC = SHAPE.disc;
const S_HEX = SHAPE.hex, S_DASH = SHAPE.dash, S_SWIRL = SHAPE.swirl, S_STAR = SHAPE.star4, S_GLYPH = SHAPE.glyph;
const G_COIN = GLYPH.coin, G_FLUFF = GLYPH.fluff, G_LEAF = GLYPH.leaf, G_BANG = GLYPH['!'];
const RING_K = 2 / 0.85;   // a ring quad of size s draws its line at radius 0.425 s
const OUTPOST_RIM = 46 * 90 / 70;   // the hub's ring (50 7.6) at the sim radius
// scratch (no allocation in sync)
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _c = new THREE.Color(), _c2 = new THREE.Color();

export class PropLayer {
  constructor(parent, opts = {}) {
    this.root = new THREE.Group(); this.root.name = 'props';
    parent.add(this.root);
    this.own = opts.fx ? null : new OwnQuads(this.root);
    this.fx = opts.fx || this.own;
    this.mesh = {}; this.n = {}; this.list = []; this.rockMeshes = !!opts.rockMeshes;
    const skins = [...PROP_SKINS.pickup, 'buoy', 'post', 'postHead', 'gate', 'bonfire', 'pylon', 'lamp', 'banner', 'pennant'];
    if (this.rockMeshes) skins.push(...ROCK_NAMES);
    for (const name of skins) {
      const R = SKIN_R[name], cap = SKIN_CAP[name] || 24;
      const mat = new ToonLit({ inkMax: 0.07 * R, sway: name === 'pennant' ? 2.2 : 0, swayFreq: 3.1, flat: name.startsWith('rock') });
      const m = new THREE.InstancedMesh(bakeSkin(name), mat, cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (TINTED[name]) { m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3); m.instanceColor.setUsage(THREE.DynamicDrawUsage); }
      m.count = 0; m.visible = false; m.frustumCulled = false; m.name = 'prop:' + name;
      this.root.add(m); this.mesh[name] = m; this.n[name] = 0; this.list.push(name);
    }
    // barrier ribs (60 7.6): a meridian from the dome's rim to its pole, facing each live generator
    const rg = new THREE.TorusGeometry(1, 0.026, 5, 18, Math.PI / 2);
    this.ribMat = new THREE.MeshBasicMaterial({ color: COL.rib, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
    this.ribs = new THREE.InstancedMesh(rg, this.ribMat, 24);
    this.ribs.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.ribs.count = 0; this.ribs.visible = false; this.ribs.frustumCulled = false; this.ribs.renderOrder = 31;
    this.root.add(this.ribs);
    const pg = new THREE.PlaneGeometry(1, 1); pg.translate(0, 0.5, 0);
    this.pillarMat = new THREE.ShaderMaterial({ vertexShader: PILLAR_VS, fragmentShader: PILLAR_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uCol: { value: COL.next }, uAlpha: { value: 0.45 }, uTime: SHARED.uTime } });
    this.pillars = new THREE.InstancedMesh(pg, this.pillarMat, 24);
    this.pillars.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.pillars.count = 0; this.pillars.visible = false; this.pillars.frustumCulled = false; this.pillars.renderOrder = 41;
    this.root.add(this.pillars); this.np = 0;
    this.recs = new Map(); this.structs = new Map();
    this.ghosts = []; for (let i = 0; i < 8; i++) this.ghosts.push({ on: false, skin: 'crate', x: 0, y: 0, t: 0 });
    this.snaps = []; for (let i = 0; i < 8; i++) this.snaps.push({ on: false, x0: 0, y0: 0, x1: 0, y1: 0, t: 0 });
    this.t = 0; this.frameNo = 0; this.alarmT = -99; this.w = null; this.quads = 0; this.lastDt = 0; this.fp = false; this.pl = null;
  }
  build(w) { this.recs.clear(); this.structs.clear(); this.w = w; for (const g of this.ghosts) g.on = false; for (const s of this.snaps) s.on = false; }
  dispose() {
    for (const k of this.list) { const m = this.mesh[k]; m.geometry.dispose(); m.material.dispose(); m.dispose(); }
    this.ribs.geometry.dispose(); this.ribMat.dispose(); this.ribs.dispose();
    this.pillars.geometry.dispose(); this.pillarMat.dispose(); this.pillars.dispose();
    if (this.own) this.own.dispose();
    this.root.parent?.remove(this.root);
  }
  stats() { let d = (this.ribs.visible ? 1 : 0) + (this.pillars.visible ? 1 : 0), inst = 0; for (const k of this.list) if (this.mesh[k].visible) { d++; inst += this.mesh[k].count; } return { draws: d + (this.own ? 3 : 0), instances: inst, quads: this.quads }; }

  // ---------------------------------------------------------------- per-prop records
  rec(id) {
    let r = this.recs.get(id);
    if (!r) this.recs.set(id, r = { f: 0, state: null, doneT: -99, flashT: -99, spinT: -99, dish: 0, seenT: -99, face: 9 });
    r.f = this.frameNo;
    return r;
  }
  nearestProp(kind, skin, x, y, R) {
    const P = this.w && this.w.props;
    if (!P) return null;
    let best = null, bd = R * R;
    for (let i = 0; i < P.length; i++) { const p = P[i]; if (p.kind !== kind || (skin && p.skin !== skin)) continue; const d = (p.x - x) ** 2 + (p.y - y) ** 2; if (d < bd) { bd = d; best = p; } }
    return best;
  }
  event(ev) {
    const t = this.t;
    switch (ev.type) {
      case 'pickup': {   // the item shrinks and zips to the ship
        const g = this.ghosts.find((q) => !q.on);
        if (g && PICK_GLOW[ev.skin]) { g.on = true; g.skin = ev.skin; g.x = ev.x; g.y = ev.y; g.t = 0; }
        break;
      }
      case 'pickupSeen': { const p = this.nearestProp('pickup', null, ev.x, ev.y, 80); if (p) this.rec(p.id).seenT = t; break; }
      case 'gate': { const p = this.nearestProp('beacon', 'gate', ev.x, ev.y, 400); if (p) this.rec(p.id).flashT = t; break; }
      case 'scanTick': { const p = this.nearestProp('beacon', 'post', ev.x, ev.y, 400); if (p) this.rec(p.id).spinT = t; break; }
      case 'boom': {   // a shield generator dies: its tether snaps back toward the hub
        const id = ev.ship && typeof ev.ship === 'object' ? ev.ship.id : ev.ship, g = this.structs.get(id);
        if (g && g.type === 'gen' && g.hx != null) { const s = this.snaps.find((q) => !q.on); if (s) { s.on = true; s.x0 = g.hx; s.y0 = g.hy; s.x1 = g.x; s.y1 = g.y; s.t = 0; } }
        break;
      }
      case 'shieldPop': { const id = ev.ship && typeof ev.ship === 'object' ? ev.ship.id : ev.ship, o = this.structs.get(id); if (o) o.popT = t; break; }
      case 'alarm': this.alarmT = t; break;
      default:
    }
  }

  // ---------------------------------------------------------------- the frame
  sync(w, simDt, fxDt, cam) {
    this.w = w; this.frameNo++; this.lastDt = fxDt || 0;
    const t = (this.t += fxDt || 0), F = this.fx;
    this.quads = 0; this.np = 0; this.fp = !!w.fp; this.pl = w.player || null;
    const LS = this.list;
    for (let i = 0; i < LS.length; i++) this.n[LS[i]] = 0;
    const fxX = cam ? (cam.focus ? cam.focus.x : cam.x) ?? 0 : (w.player ? w.player.x : 0);
    const fxY = cam ? (cam.focus ? cam.focus.y : cam.y) ?? 0 : (w.player ? w.player.y : 0);
    const giver = w.c && w.c.mission && w.c.mission.giver;
    const pen = FACTIONS[giver] ? _c2.set(FACTIONS[giver].color) : _c2.copy(COL.gold);
    let puffs = 0;
    const P = w.props || [];
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      if (p.kind === 'pickup') this.pickup(p, t);
      else if (p.kind === 'beacon') this.beacon(p, t, pen);
      else if (p.kind === 'rock') this.rock(p, t);
      else if (p.kind === 'zone') puffs = this.zone(p, t, fxX, fxY, puffs);
    }
    // collected pickups zipping to the ship (0.25 s)
    const pl = w.player;
    for (let gi = 0; gi < this.ghosts.length; gi++) {
      const g = this.ghosts[gi];
      if (!g.on) continue;
      g.t += fxDt || 0;
      const k = g.t / 0.25;
      if (k >= 1) { g.on = false; continue; }
      const tx = pl ? pl.x : g.x, ty = pl ? pl.y : g.y, e = k * k;
      const x = g.x + (tx - g.x) * e, y = g.y + (ty - g.y) * e, sc = 1 - 0.8 * k;
      this.put(g.skin, x, 4, y, t * 6, sc, sc, sc);
      const L = hypot(x - g.x, y - g.y);
      if (L > 4) this.q(S_STREAK, (x + g.x) / 2, 3, (y + g.y) / 2, L + 12, 10, atan2(y - g.y, x - g.x), PICK_GLOW[g.skin], 0.6 * (1 - k), 0.3, 1, 2);
    }
    this.structures(w, t, fxDt || 0);
    // upload the instanced meshes
    for (let i = 0; i < LS.length; i++) {
      const k = LS[i], m = this.mesh[k], n = this.n[k];
      m.count = n; m.visible = n > 0;
      if (!n) continue;
      markRange(m.instanceMatrix, n * 16);
      if (m.instanceColor) markRange(m.instanceColor, n * 3);
    }
    const pm = this.pillars;
    pm.count = this.np; pm.visible = this.np > 0;
    markRange(pm.instanceMatrix, this.np * 16);
    // forget props that are gone (every 2 s)
    if (this.frameNo % 120 === 0) {
      for (const [id, r] of this.recs) if (this.frameNo - r.f > 90) this.recs.delete(id);
      for (const [id, s] of this.structs) if (this.frameNo - s.f > 600) this.structs.delete(id);
    }
    if (this.own) this.own.flush(fxDt || 0);
  }
  // one instance of a skin: position (three.js), yaw, scale, optional pitch/roll and tint
  put(skin, x, h, y, yaw, sx, sy, sz, rx = 0, rz = 0, tint = null) {
    const m = this.mesh[skin], i = this.n[skin];
    if (i >= m.instanceMatrix.count) return;
    _e.set(rx, yaw, rz, 'YXZ'); _q.setFromEuler(_e);
    _m.compose(_p.set(x, h, y), _q, _s.set(sx, sy, sz));
    m.setMatrixAt(i, _m);
    if (m.instanceColor) m.setColorAt(i, tint || COL.white);
    this.n[skin] = i + 1;
  }
  q(shape, x, h, y, sx, sy, rot, c, a, param = 0, flat = 0, minPx = 0, alpha = false) {
    if (a <= 0.003) return;
    this.fx.frameQuad(shape, x, h, y, sx, sy, rot, c, a, param, flat, minPx, alpha);
    this.quads++;
  }
  ring(x, h, y, r, c, a, th = 0.04) { this.q(S_RING, x, h, y, r * RING_K, r * RING_K, 0, c, a, th, 1, 2); }

  // ---------------------------------------------------------------- pickups (7.1, 5.11)
  pickup(p, t) {
    if (p.hidden && !p.seen) return;
    const r = this.rec(p.id), id = p.id, skin = PICK_GLOW[p.skin] ? p.skin : 'crate';
    const ph = rnd(id) * TAU, bob = sin(t * TAU * 0.5 + ph) * 3;
    let sx = 1, sy = 1, sz = 1, rx = 0, rz = 0, yaw = t * 0.8 + ph;
    if (skin === 'egg') rz = sin(t * 1.7 + ph) * 0.16;
    if (skin === 'fluff') { const k = sin(t * 4.2 + ph) * 0.1; sy = 1 + k; sx = sz = 1 - k * 0.5; }
    if (p.runT > 0) { const sp = hypot(p.vx || 0, p.vy || 0); yaw = -atan2(p.vy || 0, p.vx || 0); sx = 1 + min(0.35, sp / 600); sy = sz = 1 - min(0.2, sp / 1200); }
    else if (p.restT > 0) { const k = 1 + 0.05 + 0.05 * sin(t * TAU * 3); sx = sy = sz = k; }
    const seen = clamp01((t - r.seenT) / 0.3), pop = r.seenT > -90 && seen < 1 ? seen * (1.25 - 0.25 * seen) : 1;
    sx *= pop; sy *= pop; sz *= pop;
    if (this.fp) { sx *= 1.5; sy *= 1.5; sz *= 1.5; }
    this.put(skin, p.x, 6 + bob, p.y, yaw, sx, sy, sz, rx, rz);
    const gc = PICK_GLOW[skin];
    if (this.fp) this.q(S_GLOW, p.x, 6 + bob, p.y, 96, 96, 0, gc, 0.4); else this.q(S_GLOW, p.x, -4, p.y, 72, 72, 0, gc, 0.25);
    const g = fract(t / 2 + rnd(id + 7));
    if (g < 0.075) this.q(S_STAR, p.x + 5, 16 + bob, p.y - 3, 18, 18, 0, COL.white, sin(g / 0.075 * Math.PI) * 0.9, 6);
    if (seen < 1 && r.seenT > -90) this.ring(p.x, 4, p.y, 60 * (1 - seen), gc, 0.8 * (1 - seen), 0.06);
    if (skin === 'gold') { const c = fract(t * 2 + rnd(id + 3)); this.q(S_GLYPH, p.x + sin(id) * 4, 12 + c * 14 + bob, p.y + cos(id) * 3, 9, 9, 0, COL.gold, 1 - c, G_COIN); }
    else if (skin === 'fluff') { const c = fract(t + rnd(id + 5)), a = rnd(id + Math.floor(t + rnd(id + 5))) * TAU; this.q(S_GLYPH, p.x + cos(a) * (8 + c * 18), 6 + c * 12 + bob, p.y + sin(a) * (8 + c * 18), 10, 10, c * 2, COL.pink, 0.55 * (1 - c), G_FLUFF, 0, 0, true); }
    else if (skin === 'egg') this.q(S_GLOW, p.x + 4, 9 + bob, p.y + 3, 20, 20, 0, gc, 0.45 + 0.25 * sin(t * 3.1 + ph));
    else if (skin === 'pod') { if (fract(t * 1.2 + rnd(id)) < 0.3) this.q(S_GLOW, p.x, 14 + bob, p.y, 18, 18, 0, gc, 0.9); }
  }

  // ---------------------------------------------------------------- beacons (7.2, 5.11)
  beacon(p, t, pen) {
    const r = this.rec(p.id), id = p.id, st = STATE_COL[p.state] ? p.state : 'idle', sc = STATE_COL[st], ph = rnd(id) * 7;
    if (r.state !== st) { if (r.state !== null && st === 'done') r.doneT = t; r.state = st; }
    const x = p.x, y = p.y, bright = st === 'idle' ? 0.35 : st === 'next' ? 0.75 + 0.25 * sin(t * 6) : 0.9;
    const skin = p.skin;
    // pings and the light pillar
    if (skin !== 'ring' && skin !== 'gate') {
      if (st === 'idle') { const q = fract(t / 3 + ph); if (q < 0.34) { const k = q / 0.34; this.ring(x, 2, y, 80 * k, sc, 0.35 * (1 - k), 0.05); } }
      else if (st === 'next') {
        const q = fract(t / 1.5 + ph); if (q < 0.67) { const k = q / 0.67; this.ring(x, 2, y, 120 * k, COL.next, 0.6 * (1 - k), 0.05); }
        if (this.np < this.pillars.instanceMatrix.count) { _m.makeScale(18, 220, 1).setPosition(x, 0, y); this.pillars.setMatrixAt(this.np++, _m); }   // the 220 u light pillar
      }
    }
    const dk = t - r.doneT;
    if (dk >= 0 && dk < 0.6) {   // the moment it is done: one ring and a spray of sparks
      const k = dk / 0.5; if (k < 1) this.ring(x, 3, y, 200 * k * (2 - k), skin === 'banner' ? COL.gold : COL.done, 0.8 * (1 - k), 0.05);
      for (let i = 0; i < 12; i++) { const a = i * TAU / 12 + id, d = 20 + dk * 140, u = dk / 0.6; this.q(skin === 'banner' ? S_GLYPH : S_STAR, x + cos(a) * d, 10 + dk * 40 - dk * dk * 60 + (this.fp ? sin(i * 2.4) * d * 0.7 : 0), y + sin(a) * d, this.fp ? 20 : 10, this.fp ? 20 : 10, a, skin === 'banner' ? COL.leaf : COL.done, 1 - u, skin === 'banner' ? G_LEAF : 6); }
    }
    const yaw = rnd(id + 1) * TAU;
    switch (skin) {
      case 'buoy': this.put('buoy', x, -2 + sin(t * 1.6 + ph) * 1.5, y, yaw + t * 0.1, 1, 1, 1); this.q(S_GLOW, x, 27, y, 30, 30, 0, sc, 0.25 + 0.6 * bright); break;
      case 'post': {
        const spin = t - r.spinT < 0.35;
        r.dish += (spin ? 7 : 0.35) * (this.lastDt || 0.016);
        // 3D: a post on a wild world marks its place from far off, and sinks out of the way before it stands in the picture
        const up = this.fp && p.tag === 'wild' && this.pl ? clamp01((hypot(x - this.pl.x, y - this.pl.y) - 260) / 140) : 1;
        if (up <= 0) break;
        this.put('post', x, (up - 1) * 48, y, yaw, 1, 1, 1); this.put('postHead', x, (up - 1) * 48, y, r.dish, 1, 1, 1);
        if (fract(t * 0.8 + ph) < 0.4 || st !== 'idle') this.q(S_GLOW, x, 46, y, 26, 26, 0, st === 'idle' ? COL.hostile : sc, bright);
        break;
      }
      case 'gate': {
        const fk = clamp01(1 - (t - r.flashT) / 0.4);
        _c.copy(COL.white).lerp(COL.done, fk); if (fk > 0) _c.multiplyScalar(1 + fk * 0.8);
        if (this.fp) { this.gate3(r, x, y, t, sc, st, fk); break; }
        this.put('gate', x, -6, y, 0, 1, 1, 1, 0, 0, _c);
        for (let i = 0; i < 8; i++) {   // eight chevron lights chasing around the hoop
          const a = i * TAU / 8, k = fract(t * 0.9 - i / 8), lv = 0.25 + 0.75 * k * k * k;
          this.q(S_GLOW, x + cos(a) * 90, 2, y + sin(a) * 90, 22, 22, 0, fk > 0 ? COL.done : sc, lv * (st === 'idle' ? 0.6 : 1));
        }
        if (st === 'next') this.ring(x, -2, y, 90, COL.next, 0.25 + 0.15 * sin(t * 4), 0.08);
        if (fk > 0) { this.ring(x, 0, y, 92, COL.done, fk, 0.1); const k = 1 - fk; this.ring(x, 2, y, 150 * k, COL.done, 0.8 * fk, 0.05); }
        break;
      }
      case 'bonfire': {
        this.put('bonfire', x, sin(t * 1.3 + ph) * 1.2, y, yaw, 1, 1, 1);
        this.q(S_GLOW, x, 8, y, 50, 50, 0, COL.fire[0], 0.35 + 0.08 * sin(t * 11));
        for (let i = 0; i < 10; i++) {   // tri-colour flames rising (soft discs, so the colours stay colours)
          const q = fract(t * 1.1 + i / 10 + ph), s = 13 * (1 - q) + 3;
          this.q(S_DISC, x + sin(i * 2.1 + t * 3) * 4 * (1 - q), 9 + q * 26, y + cos(i * 1.7 + t * 2) * 3 * (1 - q), s, s * 1.3, 0, COL.fire[i % 3], (1 - q) * 0.6, 0.7);
        }
        break;
      }
      case 'jump': {
        for (let i = 0; i < 4; i++) { const a = i * TAU / 4 + t * 0.05; this.put('pylon', x + cos(a) * 120, -4, y + sin(a) * 120, -a, 1, 1, 1); this.q(S_GLOW, x + cos(a) * 120, 14, y + sin(a) * 120, 22, 22, 0, st === 'idle' ? COL.swirl : sc, 0.8); }
        this.q(S_SWIRL, x, -5, y, 240, 240, t * 0.4, COL.swirl, 0.55, 0.6, 1);
        this.q(S_GLOW, x, 4, y, 90, 90, 0, COL.swirl, 0.35 + 0.1 * sin(t * 2));
        break;
      }
      case 'lamp': this.put('lamp', x, sin(t * 1.4 + ph) * 1.5, y, yaw, 1, 1, 1); this.q(S_GLOW, x, 16, y, 52, 52, 0, st === 'idle' ? COL.warm : sc, 0.3 + 0.3 * bright); break;
      case 'ring': {
        const c = st === 'idle' ? COL.next : sc, a = st === 'idle' ? 0.35 : st === 'next' ? 0.6 + 0.25 * sin(t * 4) : 0.75;
        this.ring(x, -3, y, 60, c, a, 0.05);
        this.q(S_DASH, x, -3, y, 68 * RING_K, 68 * RING_K, t * 0.3, c, a * 0.7, 36, 1, 1.5);
        this.q(S_GLOW, x, -4, y, 90, 90, 0, c, a * 0.3);
        break;
      }
      case 'banner': {
        this.put('banner', x, sin(t * 1.2 + ph) * 1, y, yaw, 1, 1, 1);
        const u = st === 'done' ? clamp01(dk >= 0 ? dk / 0.6 : 1) : 0, e = 1 - (1 - u) * (1 - u);   // runs up the pole in 0.6 s and unfurls
        this.put('pennant', x + cos(-yaw) * 1, 13 + e * 25, y + sin(-yaw) * 1, yaw, 0.22 + 0.78 * e, 1 - 0.5 * (1 - e), 1, 0, 0, pen);
        if (st === 'done') { const g = fract(t / 2.2 + ph); if (g < 0.1) this.q(S_STAR, x, 42, y, 16, 16, 0, COL.gold, sin(g / 0.1 * Math.PI)); }
        break;
      }
      default:
    }
  }

  // 3D mode's gate (tint in _c). r.face: where its open side looks, 9 = not set yet
  gate3(r, x, y, t, sc, st, fk) {
    const p = this.pl, dx = p ? p.x - x : 1, dy = p ? p.y - y : 0, d = hypot(dx, dy), to = atan2(dy, dx);
    if (r.face > 8) r.face = to;
    else if (d > 260) {   // either side will do: the shorter way round
      let da = to - r.face; da -= Math.round(da / Math.PI) * Math.PI;
      r.face += da * min(1, this.lastDt * 2.5);
    }
    const ux = -sin(r.face), uy = cos(r.face);
    this.put('gate', x, 0, y, -r.face, 1, 1, 1, 0, -Math.PI / 2, _c);
    for (let i = 0; i < 8; i++) {
      const a = i * TAU / 8, k = fract(t * 0.9 - i / 8), lv = 0.35 + 0.65 * k * k * k;
      this.q(S_GLOW, x + ux * cos(a) * 90, sin(a) * 90, y + uy * cos(a) * 90, 34, 34, 0, fk > 0 ? COL.done : sc, lv * (st === 'idle' ? 0.6 : 1), 0, 0, 5);
    }
    if (st === 'next') {   // rings fall into the hoop: fly here
      for (let i = 0; i < 2; i++) { const k = fract(t * 0.6 + i / 2); this.ring(x, 0, y, 90 + 70 * (1 - k), COL.next, 0.5 * k, 0.04); }
      this.q(S_GLOW, x, 0, y, 190, 190, 0, COL.next, 0.16 + 0.06 * sin(t * 4));
    }
    if (fk > 0) { this.ring(x, 0, y, 92, COL.done, fk, 0.1); const k = 1 - fk; this.ring(x, 0, y, 92 + 150 * k, COL.done, 0.8 * fk, 0.05); }
  }

  // ---------------------------------------------------------------- rocks (7.3) with a short dust trail
  rock(p, t) {
    const id = p.id, k = id % ROCK_SHAPES, R = p.r || 28, sp = hypot(p.vx || 0, p.vy || 0);
    const rate = 0.05 + rnd(id + 2) * 0.35, a = t * rate + rnd(id) * TAU;
    if (this.rockMeshes) this.put(ROCK_NAMES[k], p.x, -R * 0.2, p.y, a, R, R, R, a * 0.7, 0.3, ROCK_TINT[id % ROCK_TINT.length]);
    if (sp > 5) {
      const dx = -(p.vx || 0) / sp, dy = -(p.vy || 0) / sp;
      for (let i = 0; i < 5; i++) { const d = R * (0.7 + i * 0.55), s = R * (1.1 + i * 0.25); this.q(S_DISC, p.x + dx * d, this.fp ? 0 : -6, p.y + dy * d, s, s, 0, COL.dust, 0.2 * (1 - i / 5), 0.9, 1, 0, true); }
    }
  }

  // ---------------------------------------------------------------- weather clouds (7.4): at most 60 puffs a frame
  zone(p, t, fx, fy, puffs) {
    const R = p.r || 900, dark = p.skin === 'dark', id = p.id;
    const off = hypot(p.x - fx, p.y - fy) - R, fp = this.fp;
    if (off > (fp ? 6000 : 2600)) return puffs;
    const fade = (fp ? clamp01((6000 - off) / 1500) : 1) * (p.dur > 0 && p.t != null ? clamp01(min(p.t / 1.5, (p.dur - p.t) / 1.5)) : 1);
    const n = Math.round(min(40, max(10, 30 * R / 900))), litR = dark ? p.litR || 0 : 0;
    for (let i = 0; i < n && puffs < 60; i++) {
      const a0 = rnd(id * 13 + i) * TAU, d = sqrt(rnd(id * 7 + i * 3 + 1)) * R * 0.8, s = (400 + rnd(id * 3 + i) * 200) * min(1, 0.45 + R / 1500);
      const a = a0 + t * 0.025 * (1.3 - d / R) * (i % 2 ? 1 : -1), px = p.x + cos(a) * d, py = p.y + sin(a) * d;
      if (litR > 0 && d < litR + s * 0.25) continue;
      const edge = 1 - clamp01((d - R * 0.6) / (R * 0.4)) * 0.6, breath = 1 + 0.08 * sin(t * 0.5 + i);
      const h = fp ? (rnd(id * 17 + i) - 0.5) * R * 0.7 * (1.1 - d / R) : dark ? -12 + (i % 3) * 2 : 8 + (i % 3) * 3;
      // inside a 3D cloud the puffs around the crew thin out: what is close stays in sight, what is far is swallowed
      const thin = fp ? clamp01((hypot(px - fx, py - fy) - 60) / 420) : 1, sz = s * breath * (fp && dark ? 1.35 : 1);
      this.q(S_DISC, px, h, py, sz, sz, a, dark ? (fp && i % 5 > 1 ? COL.murk : COL.ink) : COL.pink, (dark ? 0.55 : fp ? 0.24 : 0.18) * edge * fade * thin, 0.95, 1, 0, true);
      puffs++;
    }
    if (dark && litR > 0) this.q(S_GLOW, p.x, 2, p.y, litR * 2.4, litR * 2.4, 0, COL.lit, 0.2 * fade, 0, 1);
    if (!dark) for (let i = 0; i < 26; i++) {   // pastel twinkles inside the glitter
      const a = rnd(id * 5 + i) * TAU + t * 0.03, d = sqrt(rnd(id * 9 + i)) * R * 0.85, k = sin(t * 2.3 + i * 1.7);
      if (k > 0.2) this.q(S_STAR, p.x + cos(a) * d, fp ? (rnd(id * 11 + i) - 0.5) * R * 0.5 : 12, p.y + sin(a) * d, 34, 34, 0, COL.pastel[i % 4], (k - 0.2) * 1.2 * fade, 6);
    }
    return puffs;
  }

  // ---------------------------------------------------------------- structures (7.5, 7.6): lamps, tethers, ribs, the burst
  structures(w, t, dt) {
    const S = w.ships || [], fn = this.frameNo;
    let nr = 0;
    for (let i = 0; i < S.length; i++) {
      const s = S[i], ty = s.type;
      if (ty !== 'gen' && ty !== 'outpost' && ty !== 'turret') continue;
      let g = this.structs.get(s.id);
      if (!g) this.structs.set(s.id, g = { type: ty, x: 0, y: 0, hx: null, hy: null, popT: -99, f: 0 });
      g.f = fn; g.x = s.x; g.y = s.y;
      if (s.alive === false) continue;
      const z = this.fp ? s.z || 0 : 0;
      if (ty === 'gen') {
        const h = this.hostOf(s, S);
        // the orb's glow and two counter-rotating rings
        this.q(S_GLOW, s.x, z + 14, s.y, 60, 60, 0, COL.shield, 0.55 + 0.15 * sin(t * 4 + s.id));
        this.q(S_DASH, s.x, z + 13, s.y, 13 * RING_K, 13 * RING_K, t * 1.6, COL.shield, 0.8, 5, 1, 1.5);
        this.q(S_DASH, s.x, z + 15, s.y, 18 * RING_K, 18 * RING_K, -t * 1.1, COL.shield, 0.6, 7, 1, 1.5);
        if (h) {
          g.hx = h.x; g.hy = h.y;
          const dx = h.x - s.x, dy = h.y - s.y, L = hypot(dx, dy), ux = dx / (L || 1), uy = dy / (L || 1), a = atan2(dy, dx), len = max(0, L - 34);
          // the tether: a beam scrolling toward the hub, with a slow lightning flicker
          this.q(S_BEAM, s.x + ux * len / 2, z + 10, s.y + uy * len / 2, len, 8, a, COL.shield, 0.75, 90, 1, 2);
          const k = Math.floor(t / 0.11) + s.id * 7;
          if (rnd(k) < 0.55) this.bolt(s.x, s.y, s.x + ux * len, s.y + uy * len, z + 11, 5, k, COL.rib, 0.5);
          // and a rib on the hub's barrier dome, facing this generator
          if (h.barrier && nr < this.ribs.instanceMatrix.count) {
            const A = ANCHORS[h.model] || ANCHORS.outpost, kk = (h.radius || 90) / (A ? A.R0 : 70) * 1.06;
            const ax = (A && A.dome ? A.dome[0] : 64) * kk, ay = (A && A.dome ? A.dome[1] : 30) * kk;
            _q.setFromAxisAngle(_p.set(0, 1, 0), -a + Math.PI);
            _m.compose(_s.set(h.x, this.fp ? h.z || 0 : 0, h.y), _q, _p.set(ax, ay, ax));
            this.ribs.setMatrixAt(nr++, _m);
          }
        }
      } else if (ty === 'outpost') {
        const popped = !s.barrier && (s.gens0 > 0 || g.popT > -90);
        if (popped) { this.q(S_GLOW, s.x, z + 48, s.y, 120, 120, 0, COL.core, 0.7 + 0.3 * sin(t * 5)); this.q(S_RING, s.x, this.fp ? z + 48 : 6, s.y, 40 * RING_K, 40 * RING_K, 0, COL.core, 0.45 + 0.3 * sin(t * 5), 0.08, 1, 2); }   // the exposed core
        const pk = t - g.popT;
        if (pk >= 0 && pk < 0.7) {   // the barrier bursts
          const k = clamp01(pk / 0.4);
          if (k < 1) this.ring(s.x, z + 6, s.y, 300 * k, COL.barrier, 0.9 * (1 - k), 0.06);
          if (pk < 0.15) this.q(S_GLOW, s.x, z + 30, s.y, 260, 260, 0, COL.barrier, 0.6 * (1 - pk / 0.15));
          for (let j = 0; j < 18; j++) { const a = j * TAU / 18 + s.id, d = 80 + pk * 260, u = pk / 0.7; this.q(S_HEX, s.x + cos(a) * d, z + 20 + pk * 50 - pk * pk * 80 + (this.fp ? sin(j * 2.4) * d * 0.6 : 0), s.y + sin(a) * d, 16, 16, a + pk * 6, COL.rib, 1 - u, 0.15); }
        }
        if (s.team === 'P') {   // a friendly outpost: mint rim lights (and the Owl Lighthouse's lamp)
          for (let j = 0; j < 6; j++) { const a = j * TAU / 6 + 0.5; this.q(S_GLOW, s.x + cos(a) * OUTPOST_RIM, z + 8, s.y + sin(a) * OUTPOST_RIM, 26, 26, 0, COL.mint, 0.6 + 0.3 * sin(t * 2 + j)); }
          if (s.faction === 'fantasy') { const a = t * 0.7; this.q(S_WEDGE, s.x + cos(a) * 300, this.fp ? z + 44 : -7, s.y + sin(a) * 300, 600, 600 * 2 * Math.tan(0.13) * 1.15, a, COL.barrier, 0.2, 0.13, 1); this.q(S_GLOW, s.x, z + 44, s.y, 50, 50, 0, COL.barrier, 0.8); }
        }
      } else if (ty === 'turret' && s.sentry) {   // a sentry turret sweeps a slow lamp; red after the alarm
        const red = s.team === 'E', c = red ? COL.hostile : COL.sentry, a = (s.spawnA ?? s.a ?? 0) + sin(t * 0.55 + s.id) * 0.9, L = 260;
        this.q(S_WEDGE, s.x + cos(a) * L / 2, this.fp ? z + 18 : -6, s.y + sin(a) * L / 2, L, L * 2 * Math.tan(0.3) * 1.15, a, c, red ? 0.28 : 0.2, 0.3, 1);
        const look = this.fp && this.pl ? max(0, cos(a - atan2(this.pl.y - s.y, this.pl.x - s.x))) : 0, gs = 22 + 60 * look ** 12;   // the lamp flares as it sweeps over the crew
        this.q(S_GLOW, s.x, z + 18, s.y, gs, gs, 0, c, 0.9);
        const ak = t - this.alarmT;
        if (ak >= 0 && ak < 0.6) { const k = clamp01(ak / 0.4); if (k < 1) this.ring(s.x, z + 4, s.y, 300 * k, COL.hostile, 0.8 * (1 - k), 0.05); this.q(S_GLYPH, s.x, z + 46 + ak * 20, s.y, 30, 30, 0, COL.hostile, 1 - ak / 0.6, G_BANG); }
      }
    }
    const rb = this.ribs;
    rb.count = nr; rb.visible = nr > 0;
    if (nr) { markRange(rb.instanceMatrix, nr * 16); this.ribMat.opacity = 0.5 + 0.15 * sin(t * 3); }
    // tethers snapping back toward the hub as a whipping bolt (0.3 s)
    for (let i = 0; i < this.snaps.length; i++) {
      const sn = this.snaps[i];
      if (!sn.on) continue;
      sn.t += dt;
      const k = sn.t / 0.3;
      if (k >= 1) { sn.on = false; continue; }
      const ex = sn.x1 + (sn.x0 - sn.x1) * k, ey = sn.y1 + (sn.y0 - sn.y1) * k;
      this.bolt(sn.x0, sn.y0, ex, ey, 12, 18 * (1 - k), Math.floor(t / 0.04) + 31, COL.white, 1 - k);
    }
  }
  hostOf(s, S) {
    if (s.host != null) {
      const h = this.w && this.w.byId && this.w.byId.get ? this.w.byId.get(s.host) : null;
      if (h) return h.alive === false ? null : h;
      for (let i = 0; i < S.length; i++) if (S[i].id === s.host) return S[i].alive === false ? null : S[i];
    }
    let best = null, bd = 1e12;   // fallback (60 10.3): the nearest outpost of the same mission
    for (let i = 0; i < S.length; i++) { const o = S[i]; if (o.type !== 'outpost' || o.alive === false || o.missionId !== s.missionId) continue; const d = (o.x - s.x) ** 2 + (o.y - s.y) ** 2; if (d < bd) { bd = d; best = o; } }
    return best;
  }
  // a jagged line of streak quads from (x0, y0) to (x1, y1), re-rolled by `seed`
  bolt(x0, y0, x1, y1, h, jit, seed, c, a) {
    const N = 5, dx = x1 - x0, dy = y1 - y0, L = hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    let px = x0, py = y0;
    for (let i = 1; i <= N; i++) {
      const u = i / N, off = i === N ? 0 : (rnd(seed * 13 + i) - 0.5) * 2 * jit;
      const qx = x0 + dx * u + nx * off, qy = y0 + dy * u + ny * off, sl = hypot(qx - px, qy - py);
      this.q(S_STREAK, (px + qx) / 2, h, (py + qy) / 2, sl + 3, 3.5, atan2(qy - py, qx - px), c, a, 0.4, 1, 1.5);
      px = qx; py = qy;
    }
  }
}
