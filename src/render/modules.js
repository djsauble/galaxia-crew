// Tech modules (50 §8, appendix E): stock plasma and the 16 grid items as bolt-on parts, Mk I to III.
//
// Exports (all bake-time code; nothing here runs per frame, so allocation is fine):
//   GUNS[id](b, p, mk)              main gun on one gun mount (node gun0 + i set by the caller), barrel along +x
//   HEAVY[id](b, p, mk)             heavy weapon on node 7 (kegs: the stern rack, frame turned to face aft); moving part on node 8
//   DEFENSE[id](b, p, mk, pads)     defense core on node 9, moving part on node 10; pads[i](fn) draws fn in flank pad i's frame
//   DRIVE[id](b, p, mk, side)       one drive pod on node 11 (side +1 starboard, -1 port), moving parts on 12 / 13.
//                                   DRIVE.ramPod (alias DRIVE.ram) is the Ram Prow's bellows pod.
//   ramProw(b, p, mk, s, hw, hh)    the ram at the prow tip (node 14); springBumper(b, p, mk, k) Springy Mk II+ nose ball
//   kegLocker(b, p, mk)             the Powder Kegs' powder locker on the heavy anchor
//   cap(b, p, x, y, z, r)           the hazard-yellow empty-socket cap (top centre at x, y, z)
//   fitTech(b, p, A, tech, o)       attach a whole loadout at the anchors A = ANCHORS[modelId]: guns on every mount, heavy,
//                                   defense with flank pads, drive pods and prow parts, and caps on empty lines (o.caps false
//                                   skips the caps). tech = { gun, heavy, defense, drive }, each { id, mk } | 'disint3' | null.
//   techPivots(A, tech, out)        hull-space pivots of the animated nodes for that loadout (once per bake; see below)
//   MUZZLE[id][mk] = [x, y]         barrel tip in module units; GUN_GLOW[id] muzzle colour; RECOIL[id] = [units, seconds]
//   techItem(v)                     normalise a line entry to { id, mk } | null
// Imports only shipdata.js (palettes). The b passed in is a shipkit Bake (push, pop, node, box, ell, cyl, torus, lathe,
// loft, plate, fin, helix, halo, flame).
// Modules draw in module units (x forward, y up from the mount) inside a frame the caller placed at the anchor and scaled
// by ANCHORS[id].m, start on the caller's node and end on it. Items keep their home faction's colours on any hull.
// Mark language: Mk II is about 1.2x and adds one more of something; Mk III about 1.4x with gold or bone trim and a glow.
// The aegis, nano-stitch and plate cores scale 1.0 / 1.2 / 1.4 (CORE_K); smoke keeps its stacks' height (their tops are
// anchorWorld('defense') + 8 for 60's smoke) and grows by count; the swarm box grows taller with its rockets.

import { BUILDER, ACCENT } from './shipdata.js';

// Home-faction builder palettes (tech ignores the livery) and the shared accents of 50 4.1.
const M = BUILDER.men, P = BUILDER.plush, R = BUILDER.pirates;
const { gold: GOLD, bone: BONE, iron: IRON, socket: CAPY } = ACCENT, AMBER = '#ffb347';
// node indices (50 3.7) and fx channels (50 3.8), fixed by the spec
const N = { gun0: 1, heavy: 7, heavyAnim: 8, defense: 9, defenseAnim: 10, drive: 11, driveS: 12, driveP: 13, prow: 14 };
const CH = { on: 0, engine: 3, gun: 4, heavy: 5, defense: 6, drive: 7, wedge: 8 };

const fr = (o) => Object.freeze(o);
export const GUN_GLOW = fr({ plasma: '#59f0ff', disint: '#ff4df0', bubble: '#8ff3ff', storm: '#8fd0ff', scrap: '#ffb86b' });
export const MUZZLE = fr({
  plasma: fr({ 1: [7.8, 1.6], 2: [7.8, 1.6], 3: [7.8, 1.6] }),
  disint: fr({ 1: [9, 1.7], 2: [11, 1.7], 3: [13, 1.7] }),
  bubble: fr({ 1: [6.5, 2.3], 2: [7.7, 2.3], 3: [8.8, 2.3] }),
  storm: fr({ 1: [5.2, 4.2], 2: [5.2, 4.2], 3: [5.2, 4.2] }),
  scrap: fr({ 1: [8, 2.6], 2: [8, 2.6], 3: [8, 2.6] }),
});
// turret recoil on a shot: distance in module units and the time it takes to come back (9.2); bubble squashes instead
export const RECOIL = fr({ plasma: [1.2, 0.12], disint: [0, 0.12], bubble: [0, 0.15], storm: [0.4, 0.12], scrap: [2.0, 0.2] });

export function techItem(v) {
  if (!v) return null;
  if (typeof v === 'string') { const m = /^([a-z]+?)([123])?$/.exec(v); return m ? { id: m[1], mk: Number(m[2] || 1) } : null; }
  return v.id ? { id: v.id, mk: Math.min(3, Math.max(1, Math.round(v.mk) || 1)) } : null;
}

// ---------------------------------------------------------------- main guns (8.1)
export const GUNS = {
  plasma(b, p) {
    b.cyl('y', 0, 0.5, 0, 1.0, 3.0, 2.7, p.metal, {});
    b.ell(0, 1.2, 0, 2.6, 2.0, 2.6, p.hullA, {});
    for (const s of [-1, 1]) { b.cyl('x', 4.2, 1.6, s, 6.5, 0.75, 0.6, p.dark, {}); b.cyl('x', 7.3, 1.6, s, 0.9, 0.95, 0.95, GUN_GLOW.plasma, { emit: 1, ch: CH.gun, ink: 0 }); }
    b.halo(7.8, 1.6, 0, 3.2, GUN_GLOW.plasma, CH.gun, 0.9);
  },
  disint(b, p, mk) {
    const L = [7, 9, 11][mk - 1];
    b.cyl('y', 0, 0.5, 0, 1.0, 3.0, 2.6, M.hullB, {});
    b.box(0, 1.6, 0, 4.6, 2.2, 3.4, M.hullA, { bevel: 0.6 });
    for (const s of [-1, 1]) b.box(2 + L / 2, 1.7, s * 1.25, L, 0.9, 0.7, M.hullA, { bevel: 0.2 });
    b.box(2 + L * 0.55, 1.7, 0, L * 0.6, 0.6, 0.9, GUN_GLOW.disint, { emit: 1, ch: CH.on, ink: 0 });
    for (let i = 0; i < mk - 1; i++) b.torus('x', 4 + i * 3, 1.7, 0, 1.9, 0.35, M.trim, { ink: 1, gloss: 0.8 });
    if (mk === 3) for (const s of [-1, 1]) b.plate([[-1, s * 1.7], [-3.4, s * 3.6], [-4.4, s * 3.6], [-2.6, s * 1.7]], 2.3, 0.5, '#4aa8ff', { bevel: 0.1 });
    b.halo(2 + L, 1.7, 0, 2.6 + mk * 0.5, GUN_GLOW.disint, CH.on, 0.8);
    b.halo(2 + L, 1.7, 0, 3.4 + mk * 0.5, GUN_GLOW.disint, CH.gun, 0.6); // flares while the beam is on
  },
  bubble(b, p, mk) {
    const k = [1, 1.18, 1.36][mk - 1];
    b.cyl('y', 0, 0.5, 0, 1.0, 3.0, 2.7, P.hullB, {});
    b.ell(-1.4, 2.6, 0, 2.5, 2.5, 2.5, '#8ff3ff', { gloss: 1 });
    b.lathe('x', -0.2, 2.3, 0, [[1.1, 0], [1.3, 3 * k], [2.1 * k, 5 * k], [3.3 * k, 6.2 * k]], '#b8f0d8', {});
    b.torus('x', 6.3 * k, 2.3, 0, 3.4 * k, 0.45, '#ff7ac8', {});
    if (mk >= 2) { b.torus('x', 7.4 * k, 2.3, 0, 2.5 * k, 0.4, '#fff3a8', {}); for (const s of [-1, 1]) b.ell(-2.2, 1.8, s * 2.4, 1.3, 1.3, 1.3, '#8ff3ff', { gloss: 1 }); }
    if (mk === 3) {
      b.torus('x', 8.4 * k, 2.3, 0, 1.6 * k, 0.36, '#b58cff', {});
      b.ell(-0.5, 6.2, 0, 1.2, 1.2, 1.2, '#e8fbff', { gloss: 1, sway: 0.3 });
      b.halo(-0.5, 6.2, 0, 3.0, '#e8fbff', CH.on, 0.6);
    }
    b.halo(6.5 * k, 2.3, 0, 3.4 * k, GUN_GLOW.bubble, CH.gun, 0.7);
  },
  storm(b, p, mk) {
    const r = [1.2, 1.5, 1.8][mk - 1], n = mk + 1;
    b.cyl('y', 0, 0.6, 0, 1.2, 3.0, 2.6, IRON, {});
    b.cyl('y', 0.8, 2.6, 0, 3.6, 1.5, 0.9, GOLD, { rot: [0, 0, -0.55] });
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + 0.5; b.cyl('x', 4.6, 4.2 + Math.sin(a) * (r + 0.7), Math.cos(a) * (r + 0.7), 4.6, 0.5, 0.1, GOLD, { seg: 5 }); }
    b.ell(5.2, 4.2, 0, r, r, r, GUN_GLOW.storm, { emit: 1, ch: CH.on });
    if (mk >= 2) b.torus('x', 2.9, 4.2, 0, r + 1.2, 0.3, GOLD, {});
    if (mk === 3) for (let i = 0; i < 3; i++) { const a = i * 2.094; b.box(5.2, 4.2 + Math.sin(a) * 3.3, Math.cos(a) * 3.3, 0.9, 0.9, 0.9, '#bfe6ff', { emit: 1, ch: CH.on, bevel: 0.2, sway: 0.2 }); }
    b.halo(5.2, 4.2, 0, r * 3.2, GUN_GLOW.storm, CH.on, 0.8);
    b.halo(5.2, 4.2, 0, r * 4.8, GUN_GLOW.storm, CH.gun, 0.5); // flares 1.5x on gun
  },
  scrap(b, p, mk) {
    b.cyl('y', 0, 0.6, 0, 1.2, 3.2, 2.8, R.metal, {});
    b.box(0, 2.3, 0, 4.6, 2.8, 4.4, R.hullA, { bevel: 0.5 });
    const zs = [[0], [-1.7, 1.7], [-2.5, 0, 2.5]][mk - 1], r0 = [1.5, 1.25, 1.15][mk - 1];
    zs.forEach((z, i) => {
      const y = 2.5 + (mk === 3 && i === 1 ? 0.9 : 0);
      b.cyl('x', 4.6, y, z, 6, r0, r0 * 1.4, R.hullB, {});
      b.torus('x', 7.5, y, z, r0 * 1.45, 0.32, BONE, { ink: 0 });
      b.cyl('x', 7.4, y, z, 0.4, r0 * 1.1, r0 * 1.1, '#14121a', { ink: 0 });
    });
    b.box(-1.2, 4.5, 0.8, 2.8, 1.9, 2.6, '#c9a23a', { bevel: 0.3, rot: [0.1, 0.3, 0.08] });
    if (mk === 3) {
      b.ell(-0.4, 4.4, -1.6, 0.95, 0.9, 0.9, BONE, {}); // the skull charm, with glowing eyes
      for (const s of [-1, 1]) b.halo(0.45, 4.6, -1.6 + s * 0.38, 0.55, '#ff8a3d', CH.on, 1);
      for (const z of [-3.6, 3.6]) b.cyl('x', 7.2, 2.2, z, 2.6, 0.5, 0.05, BONE, { seg: 4 });
      zs.forEach((z, i) => b.halo(7.7, 2.5 + (i === 1 ? 0.9 : 0), z, 1.9, '#ff8a3d', CH.on, 0.7)); // Hot Scrap: muzzles glow
    }
    b.halo(8, 2.6, 0, 3.4 + mk * 0.5, GUN_GLOW.scrap, CH.gun, 0.8);
  },
};

// ---------------------------------------------------------------- heavy weapons (8.2)
// Pivots of each heavyAnim part in module units, so ShipView can turn, scale or slide it (9.4).
const SING_R = [1.9, 2.3, 2.8];
const swarmBox = (mk) => { const cols = [2, 3, 3][mk - 1], rows = [2, 2, 3][mk - 1]; return { cols, rows, lx: 4.4 + cols * 1.1, lz: 2.6 + rows * 1.5, h: [3.8, 4.4, 5.0][mk - 1] }; };
const DRAGON_K = [1, 1.15, 1.3];
// the mark's size step (8: 1.0, about 1.2, about 1.4) for the defense cores; flank add-ons stay put (they gain pads)
const CORE_K = [1, 1.2, 1.4];
const kegRow = (mk) => { const n = mk + 1, xs = []; for (let i = 0; i < n; i++) xs.push(2.6 - i * 2.5); return xs; };
const kegY = (x) => 2.55 - 0.1 * (x + 0.5); // rails slope down toward the aft end (+x in the turned frame)

export const HEAVY = {
  singularity(b, p, mk) {
    const r = SING_R[mk - 1], cy = 2.6 + r;
    b.box(-0.5, 1.2, 0, 8.5, 2.4, 5, M.hullA, { bevel: 0.7 });
    for (const s of [-1, 1]) b.box(-0.5, 2.5, s * 2.2, 8.5, 0.8, 0.7, '#4aa8ff', { bevel: 0.2, ink: 0 });
    for (const s of [-1, 1]) b.box(1.2, 2.5, s * (r * 0.75), 1.2, 1.4, 0.7, M.hullB, { bevel: 0.2 }); // cradle arms
    if (mk === 3) for (const s of [-1, 1]) b.plate([[-2, s * 2.5], [-4.6, s * 4.6], [-5.6, s * 4.6], [-4.2, s * 2.5]], 1.9, 0.5, '#4aa8ff', { bevel: 0.1 });
    b.node(N.heavyAnim);
    b.ell(1.2, cy, 0, r, r, r, '#120a24', { gloss: 0.9 });
    b.torus('y', 1.2, cy, 0, r + 1.0, 0.3, '#b28dff', { emit: 1, ch: CH.heavy, ink: 0 });
    if (mk >= 2) b.torus('x', 1.2, cy, 0, r + 1.5, 0.26, '#b28dff', { emit: 1, ch: CH.heavy, ink: 0 });
    if (mk === 3) b.torus('z', 1.2, cy, 0, r + 2.0, 0.24, '#d8c8ff', { emit: 1, ch: CH.heavy, ink: 0 });
    b.halo(1.2, cy, 0, r * 3.2, '#b28dff', CH.heavy, 0.7);
    b.node(N.heavy);
  },
  swarm(b, p, mk) {
    const { cols, rows, lx, lz, h } = swarmBox(mk);
    b.box(0, h / 2, 0, lx, h, lz, P.hullB, { bevel: 0.9 });
    b.box(0, h / 2, 0, lx + 0.2, h + 0.1, 1.0, '#fff3a8', { ink: 0 }); b.box(0, h / 2, 0, 1.0, h + 0.1, lz + 0.2, '#fff3a8', { ink: 0 });
    const cs = ['#ff9db5', '#8ff3ff', '#fff3a8', '#b58cff'];
    const rk = h / 3.8;   // rockets grow with the box
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = (i - (cols - 1) / 2) * 1.9, z = (j - (rows - 1) / 2) * 1.9;
      b.cyl('y', x, h + 0.05 * rk, z, 1.3 * rk, 0.72, 0.72, cs[(i + j * 2) % 4], { ink: 0 });
      b.cyl('y', x, h + 1.2 * rk, z, 1.0 * rk, 0.72, 0.05, '#ffffff', { ink: 0 });
    }
    // the lid: a gift-box lid hinged at the box's rear top edge, baked SHUT over the rockets; node 8 flips it open when ready
    b.node(N.heavyAnim);
    b.push(-lx / 2 - 0.2, h, 0);
    b.box(lx / 2 + 0.2, 0.9, 0, lx + 0.5, 1.8, lz + 0.5, '#ff7ac8', { bevel: 0.45 });
    b.box(lx / 2 + 0.2, 0.9, 0, lx + 0.6, 1.9, 1.0, '#fff3a8', { ink: 0 }); b.box(lx / 2 + 0.2, 0.9, 0, 1.0, 1.9, lz + 0.6, '#fff3a8', { ink: 0 });
    if (mk === 3) {
      for (const s of [-1, 1]) b.ell(lx / 2 + 0.2, 2.2, s * 1.3, 0.9, 0.7, 1.3, '#fff3a8', { rot: [s * 0.3, 0, 0] });
      b.ell(lx / 2 + 0.2, 2.1, 0, 0.7, 0.7, 0.7, '#ffe14a', { ink: 0 });
      b.halo(lx / 2 + 0.2, 2.7, 0, 2.6, '#fff3a8', CH.on, 0.8, 4);
    }
    b.pop();
    b.node(N.heavy);
  },
  dragonfire(b, p, mk) {
    const k = DRAGON_K[mk - 1], G = '#3f8f4a', G2 = '#2c7a32';
    b.cyl('y', 0, 0.6, 0, 1.2, 3.6, 3.2, IRON, {});
    for (const z of mk >= 2 ? [-1.8, 1.8] : [0]) b.ell(-2.6, 2.6, z, 2.4, 2.1, mk >= 2 ? 1.9 : 2.4, '#b5352a', { gloss: 0.5 });
    b.push(0, 0, 0, 0, 0, 0, k);
    b.loft([[-1, 2.6, 1.3, 1.3], [2, 3.4, 1.5, 1.5], [4.2, 3.8, 1.9, 1.7]], G, { n: 2.4 });
    b.box(6.0, 4.0, 0, 4.6, 2.4, 3.2, G, { bevel: 0.7 });
    b.box(8.6, 3.6, 0, 3.0, 1.4, 2.4, G, { bevel: 0.5 });
    for (const s of [-1, 1]) {
      b.box(6.9, 4.7, s * 1.5, 0.7, 0.7, 0.5, '#ffcf3a', { emit: 1, ch: CH.heavy, ink: 0 });
      b.cyl('x', 3.4, 5.9, s * 1.2, 2.4 + mk * 0.7, 0.1, 0.65, BONE, { seg: 5, rot: [0, 0, -0.5] });
      if (mk === 3) for (let i = 0; i < 3; i++) b.cyl('z', 5 - i * 1.1, 4 + i * 0.3, s * 2.3, 1.8, s > 0 ? 0.5 : 0.05, s > 0 ? 0.05 : 0.5, GOLD, { seg: 4 });
    }
    if (mk >= 2) b.fin([[4, 5.1], [1, 5.6], [-0.6, 4.2], [1.6, 4.4]], 0, 0.5, GOLD, {});
    // lower jaw baked shut; node 8 drops it 0.5 rad about (6.2, 2.9) while the flame is on
    b.node(N.heavyAnim);
    b.box(8.0, 2.5, 0, 3.8, 0.8, 2.2, G2, { bevel: 0.3 });
    if (mk === 3) b.box(8.0, 2.95, 0, 3.6, 0.2, 2.35, GOLD, { ink: 0 }); // gold jaw trim
    b.node(N.heavy);
    if (mk === 3) b.flame(10.2, 3.0, 0, 0.6, 2.6, AMBER, CH.on, [1, 0, 0]); // the pilot flame that never goes out
    b.halo(10.4, 3.0, 0, 3.4, '#ff8a3d', CH.heavy, 0.6);
    b.pop();
  },
  // In the stern frame, turned by pi: +x points aft. The aft-most keg (x = 2.6) rides node 8 and rolls off on a shot.
  kegs(b, p, mk) {
    const xs = kegRow(mk), gold = mk === 3, x0 = xs[xs.length - 1] - 1.9, x1 = 4.4;
    for (const s of [-1, 1]) b.box((x0 + x1) / 2, 0.75, s * 1.9, x1 - x0, 0.8, 0.8, '#6b4226', { rot: [0, 0, -0.1] });
    for (const x of [x0 + 0.6, x1 - 0.6]) b.box(x, 0.4, 0, 0.8, 0.6, 4.6, '#6b4226', {});
    xs.forEach((x, i) => {
      const y = kegY(x);
      if (i === 0) b.node(N.heavyAnim);
      b.lathe('z', x, y, -2.2, [[1.2, 0], [1.6, 1.1], [1.7, 2.2], [1.6, 3.3], [1.2, 4.4]], '#8a5a34', { seg: 9 });
      for (const zz of [-1.1, 1.1]) b.cyl('z', x, y, zz, 0.45, 1.75, 1.75, gold ? GOLD : R.metal, { ink: 0 });
      for (const rz of [0.78, -0.78]) b.box(x, y, 2.3, 1.6, 0.4, 0.2, '#ff5a4a', { ink: 0, rot: [0, 0, rz] });
      b.halo(x, y + 2, 0, 1.6, CAPY, CH.heavy, 0.9);
      b.node(N.heavy);
    });
    if (gold) { // a skull on a post guards the rack's aft corner
      b.cyl('y', x1 - 0.5, 2.2, -2.9, 3.6, 0.3, 0.3, R.metal, {});
      b.ell(x1 - 0.5, 4.3, -2.9, 1.0, 1.0, 1.1, BONE, {});
      for (const s of [-1, 1]) b.halo(x1 + 0.4, 4.4, -2.9 + s * 0.4, 0.45, '#ff8a3d', CH.on, 1);
    }
  },
};

// The Powder Kegs' powder locker: a crate where the heavy socket cap was, so the item shows on both of its anchors.
export function kegLocker(b, p, mk) {
  const band = mk === 3 ? GOLD : R.metal;
  b.box(0, 1.3, 0, 5, 2.6, 3.6, '#8a5a34', { bevel: 0.4 });
  for (const x of [-1.4, 1.4]) b.box(x, 1.3, 0, 0.5, 2.7, 3.7, band, { ink: 0 });
  for (const rz of [0.62, -0.62]) b.box(0, 2.66, 0, 3.6, 0.12, 0.45, '#ff5a4a', { ink: 0, rot: [0, rz, 0] });
  b.torus('y', 1.6, 2.85, 1.05, 1.1, 0.25, '#efe6cf', { ink: 1 });
  b.halo(1.6, 3.4, 1.05, 1.4, CAPY, CH.heavy, 0.9);
}

// ---------------------------------------------------------------- defense (8.3): core + flank add-ons (Mk I front pads only)
const padsFor = (pads, mk) => pads.slice(0, mk === 1 ? 2 : 4);
export const DEFENSE = {
  aegis(b, p, mk, pads) {
    b.push(0, 0, 0, 0, 0, 0, CORE_K[mk - 1]);
    b.cyl('y', 0, 0.7, 0, 1.4, 2.8, 2.4, M.hullB, {});
    b.cyl('y', 0, 4.0, 0, 5.2, 0.9, 0.6, M.hullA, {});
    b.ell(0, 7.0, 0, 1.1, 1.1, 1.1, '#7fd4ff', { emit: 1, ch: CH.defense });
    b.halo(0, 7, 0, 4.5, '#7fd4ff', CH.defense, 0.7);
    b.node(N.defenseAnim);
    b.torus('y', 0, 5.2, 0, 3.4, 0.32, '#7fd4ff', { emit: 1, ch: CH.defense, ink: 1 });
    for (let i = 0; i < 6; i++) b.box(Math.cos(i * 1.047) * 3.4, 5.2, Math.sin(i * 1.047) * 3.4, 0.9, 0.9, 0.9, M.hullA, { bevel: 0.2 });
    if (mk >= 2) b.torus('y', 0, 4.0, 0, 4.7, 0.28, '#7fd4ff', { emit: 1, ch: CH.defense, ink: 1, rot: [0.3, 0, 0] });
    if (mk === 3) b.torus('y', 0, 6.8, 0, 2.3, 0.26, '#d8f4ff', { emit: 1, ch: CH.on, ink: 0, rot: [-0.5, 0, 0.2] });
    b.node(N.defense);
    if (mk === 3) { for (let i = 0; i < 3; i++) b.cyl('y', Math.cos(i * 2.094) * 0.8, 9, Math.sin(i * 2.094) * 0.8, 2.6, 0.3, 0.05, GOLD, { seg: 5 }); b.halo(0, 10.6, 0, 2.4, '#d8f4ff', CH.on, 0.8, 4); }
    b.pop();
    padsFor(pads, mk).forEach((pad) => pad(() => {
      b.box(0, 1.0, 0.9, 6.5, 4.4, 0.6, M.hullA, { bevel: 0.25 });
      b.box(0, 1.0, 1.25, 5.2, 0.7, 0.2, '#7fd4ff', { emit: 1, ch: CH.defense, ink: 0 });
      if (mk === 3) b.box(0, 3.3, 0.9, 6.7, 0.5, 0.7, GOLD, { ink: 0 });
    }));
  },
  nanostitch(b, p, mk, pads) {
    b.push(0, 0, 0, 0, 0, 0, CORE_K[mk - 1]);
    b.cyl('y', 0, 0.5, 0, 1.0, 3.0, 2.8, P.hullB, {});
    b.node(N.defenseAnim);
    b.cyl('z', 0, 2.9, 0, 4.4, 1.7, 1.7, '#ff7ac8', {});
    for (const z of [-0.9, 0, 0.9]) b.torus('z', 0, 2.9, z, 1.72, 0.14, '#ffc9e3', { ink: 0 }); // windings
    for (const s of [-1, 1]) b.cyl('z', 0, 2.9, s * 2.45, 0.5, 2.4, 2.4, P.hullA, {});
    b.node(N.defense);
    b.cyl('y', 0.8, 5.4, 0.6, 8, 0.3, 0.05, mk === 3 ? GOLD : '#dfe7f5', { rot: [0.5, 0, -0.5], gloss: 1, seg: 6 });
    if (mk >= 2) {
      b.ell(-2.8, 1.5, -1.8, 1.7, 1.3, 1.7, '#ff5a7a', {});
      [['#ffffff', 0.4], ['#8ff3ff', -0.5], ['#fff3a8', 0.1]].forEach(([c, a], i) => {
        b.cyl('y', -2.8 + a, 3.1, -1.8 + (i - 1) * 0.6, 2.2, 0.12, 0.12, '#dfe7f5', { ink: 0, seg: 4 });
        b.ell(-2.8 + a, 4.3, -1.8 + (i - 1) * 0.6, 0.4, 0.4, 0.4, c, { ink: 0, gloss: 0.8 });
      });
    }
    if (mk === 3) {
      b.cyl('x', 0, 5.6, -0.4, 3.6, 1.3, 1.3, '#8ff3c8', {});
      for (const s of [-1, 1]) b.cyl('x', s * 2.0, 5.6, -0.4, 0.45, 1.9, 1.9, P.hullA, {});
      b.halo(0, 5.6, -0.4, 2.4, '#8dffa8', CH.on, 0.45);
    }
    b.halo(0, 3.5, 0, 6, '#8dffa8', CH.defense, 0.6);
    b.pop();
    const cs = ['#8ff3ff', '#fff3a8', '#b58cff', '#ff9db5'];
    padsFor(pads, mk).forEach((pad, i) => pad(() => {
      b.box(0, 0.4, 0.6, 6.5, 4.5, 0.5, cs[i], { bevel: 0.2, rot: [0, 0, i % 2 ? 0.08 : -0.06] });
      for (let k = -2; k <= 2; k++) { b.box(k * 1.3, 2.3, 0.95, 0.7, 0.25, 0.15, '#99306f', { ink: 0 }); b.box(k * 1.3, -1.5, 0.95, 0.7, 0.25, 0.15, '#99306f', { ink: 0 }); }
    }));
  },
  plate(b, p, mk, pads) {
    b.push(0, 0, 0, 0, 0, 0, CORE_K[mk - 1]);
    b.box(0, 1.6, 0, 6, 3.2, 4.6, IRON, { bevel: 0.8 });
    b.box(0, 3.7, 0, 7.4, 1.2, 3.6, IRON, { bevel: 0.4 });
    b.box(0, 4.36, 0, 3.4, 0.16, 1.6, AMBER, { emit: 1, ch: CH.defense, ink: 0 });
    if (mk >= 2) for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(sx * 3.1, 4.9, sz * 1.3, 1.1, 1.2, 1.0, IRON, { bevel: 0.2 });
    if (mk === 3) { b.box(0, 2.2, 0, 6.2, 0.7, 4.8, GOLD, { ink: 0 }); for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.cyl('y', sx * 3.1, 6.2, sz * 1.3, 1.5, 0.45, 0.05, GOLD, { seg: 4 }); b.halo(0, 4.8, 0, 3.2, AMBER, CH.on, 0.6); }
    b.pop();
    padsFor(pads, mk).forEach((pad) => pad(() => {
      const h = mk === 3 ? 5.4 : 4.6;
      b.box(0, 0.3, 0.85, 7.0, h, 1.5, IRON, { bevel: 0.5 });
      b.ell(0, 0.3, 1.75, 1.3, 1.3, 0.7, GOLD, { gloss: 0.6 });
      if (mk >= 2) { b.box(0, 0.3 + h / 2 - 0.35, 1.0, 7.1, 0.5, 1.6, GOLD, { ink: 0 }); b.box(0, 0.3 - h / 2 + 0.35, 1.0, 7.1, 0.5, 1.6, GOLD, { ink: 0 }); }
      if (mk === 3) {
        for (const x of [-2.3, 2.3]) b.box(x, 0.3, 1.65, 1.6, 0.4, 0.12, AMBER, { emit: 1, ch: CH.defense, ink: 0 });
        for (const x of [-3, 3]) b.cyl('z', x, 0.3 + h / 2 - 1, 2.2, 1.6, 0.45, 0.05, BONE, { seg: 4 });
      }
    }));
  },
  smoke(b, p, mk, pads) {
    b.cyl('y', 0, 0.5, 0, 1.0, 3.2, 3.0, R.metal, {});
    [[0, 0, 7.4, 0.08], [-2.3, 1.6, 5.8, -0.12], [1.7, -1.9, 8.6, 0.1]].slice(0, mk).forEach(([x, z, h, t]) => {
      b.cyl('y', x, 1 + h / 2, z, h, 1.4, 1.1, R.metal, { rot: [t, 0, t] });
      b.cyl('y', x + t * -4, 1 + h * 0.55, z + t * 4, 0.9, 1.35, 1.35, R.hullA, { ink: 0, rot: [t, 0, t] });
      b.cyl('y', x + t * -h, 1 + h, z + t * h, 0.7, 1.2, 1.6, R.dark, { rot: [t, 0, t] });
    });
    if (mk === 3) {
      b.cyl('y', 2.8, 4, 2.4, 6, 0.25, 0.25, R.metal, { ink: 0 });
      b.node(N.defenseAnim);
      b.cyl('y', 2.8, 8.2, 2.4, 1.3, 1.0, 1.7, '#dfe7f5', { seg: 7, gloss: 1 });
      b.cyl('y', 2.8, 9.5, 2.4, 1.3, 1.7, 1.0, '#dfe7f5', { seg: 7, gloss: 1 });
      b.halo(2.8, 8.85, 2.4, 2.6, '#ffffff', CH.on, 0.5, 4);
      b.node(N.defense);
    }
    padsFor(pads, mk).forEach((pad) => pad(() => {
      b.push(0, 0.6, 0.9, -0.45, 0, 0);
      b.box(0, 0, 0, 6.4, 5.0, 0.7, '#c9a23a', { bevel: 0.35 });
      b.box(0, 0, 0.42, 5.2, 3.8, 0.2, '#cfeaff', { gloss: 1, emit: 0.2, ch: CH.defense, ink: 0 });
      b.pop();
    }));
  },
};

// ---------------------------------------------------------------- drive (8.4): one pod per drive mount, prow parts on node 14
const SPRING_CUP = 3.1; // the springy pod's mount cup: springs squash in x about it
function ramPod(b, p, mk) {
  const k = [0.8, 1, 1.2][mk - 1];
  b.cyl('x', 0, 0, 0, 5 * k, 2.2 * k, 1.8 * k, '#b5823a', {});
  for (const x of [-1.2, 0.6]) b.torus('x', x * k, 0, 0, 2.05 * k, 0.28 * k, '#7a4a22', { ink: 0 }); // bellows pleats
  b.cyl('x', -3 * k, 0, 0, 1.2 * k, 2.4 * k, 2.0 * k, IRON, {});
  if (mk === 3) b.torus('x', 2.5 * k, 0, 0, 1.85 * k, 0.3 * k, GOLD, { ink: 0 });
  b.flame(-3.6 * k, 0, 0, 1.5 * k, 7 * k, p.glow, CH.engine);
}
export const DRIVE = {
  blink(b, p, mk, side) {
    const n = mk + 1;
    b.cyl('x', 0, 0, 0, 9, 0.7, 0.7, '#d8c8ff', { gloss: 1, emit: 0.5, ch: CH.drive });
    for (const x of [-4.6, 4.6]) b.cyl('x', x, 0, 0, 1.1, 1.25, 1.25, M.hullA, {});
    b.box(0, 0, -side * 1.7, 2.6, 1.0, 2.8, M.hullB, { bevel: 0.3 });
    b.node(side > 0 ? N.driveS : N.driveP);
    for (let i = 0; i < n; i++) b.torus('x', -3.2 + (6.4 / (n - 1 || 1)) * i, 0, 0, 1.9, 0.36, '#b28dff', { emit: 1, ch: CH.drive, ink: 1 });
    b.node(N.drive);
    if (mk === 3) { for (const s of [-1, 1]) b.cyl('x', 6.6, 0, s * 0.6, 3, 0.22, 0.08, M.hullA, { seg: 5 }); b.halo(7.6, 0, 0, 2.6, '#b28dff', CH.on, 0.8); }
    b.halo(0, 0, 0, 4.5, '#b28dff', CH.drive, 0.5);
  },
  springy(b, p, mk, side) {
    const r = [2.4, 2.8, 3.2][mk - 1];
    b.cyl('x', 3.8, 0, 0, 1.4, 2.0, 2.0, P.hullB, {});
    b.node(side > 0 ? N.driveS : N.driveP); // spring, pom and nozzle all squash about the cup
    b.helix(-3.2, 0, 0, 1.7, 0.34, mk + 2, 6.4, '#dfe7f5', { gloss: 0.6 });
    b.ell(-5.6, 0, 0, r, r, r, '#ff7ac8', {});
    b.ell(-5.0, r * 0.45, r * 0.35, r * 0.35, r * 0.3, r * 0.35, '#ffc9e3', { ink: 0 }); // fluff glint
    b.cyl('x', -5.6 - r, 0, 0, 1.2, 1.9, 1.5, P.hullA, {});
    b.flame(-6.2 - r, 0, 0, 1.2, 6, '#ffb3ec', CH.engine);
    b.node(N.drive);
  },
  boosters(b, p, mk, side) {
    const k = mk === 3 ? 1.2 : 1, col = side > 0 ? '#c9483a' : '#3f8f8a';
    b.push(0, 0, 0, 0, side * 0.06, 0, k * (side > 0 ? 1 : 0.9));
    const bottle = (y, z, r, c) => {
      b.cyl('x', 0, y, z, 8, r, r, c, {});
      b.cyl('x', 5.2, y, z, 2.4, r, 0.3, BONE, {});
      b.cyl('x', -4.8, y, z, 1.6, r * 1.15, r * 0.7, R.metal, {});
      for (const x of [-2, 2]) b.cyl('x', x, y, z, 0.7, r + 0.12, r + 0.12, '#8b8f98', { ink: 0 });
      b.fin([[-2.4, y + r], [-5.2, y + r + 1.8], [-5.2, y + r]], z, 0.4, '#d9d2c0', {});
      b.flame(-5.6, y, z, r * 0.7, r * 5, '#ffb86b', CH.drive); b.halo(-6, y, z, r * 2.2, '#ffb86b', CH.drive, 0.7);
    };
    bottle(0, 0, 1.9, col);
    if (mk >= 2) bottle(2.6, side * 1.6, 1.35, '#c9a23a');
    if (mk === 3) { b.cyl('x', 0.5, -0.2, -side * 2.8, 5, 1.1, 1.1, '#ffcf3a', {}); b.box(0.5, 0.95, -side * 2.8, 3, 0.15, 0.6, '#ff5a4a', { emit: 1, ch: CH.on, ink: 0 }); b.halo(3.3, -0.2, -side * 2.8, 1.5, '#ffcf3a', CH.on, 0.7); }
    b.pop();
  },
  ramPod,
  ram: ramPod,
};

// The Ram Prow at the prow tip (unscaled frame): s = max(m, hw / 4), hw / hh = the nose's half-width / half-height.
export function ramProw(b, p, mk, s, hw, hh) {
  const L = [7, 8.5, 10][mk - 1] * s, w = Math.max(hw + 0.8, 2.6 * s), h = Math.max(hh + 0.8, 2.0 * s);
  b.box(-1.5 * s, 0, 0, 3 * s, h * 2, w * 2, IRON, { bevel: 0.5 * s });
  b.box(-1.5 * s, 0, 0, 1.0 * s, h * 2 + 0.3, w * 2 + 0.3, GOLD, { ink: 0 });
  b.loft([[0, 0, w, h], [L * 0.55, 0, w * 0.55, h * 0.5], [L, 0, 0.1, 0.12]], IRON, { n: 4.5 });
  b.box(L * 0.45, h * 0.62, 0, L * 0.9, 0.35 * s, 0.6 * s, GOLD, { ink: 0, rot: [0, 0, -Math.atan2(h, L) * 0.95] });
  // amber seams along both cutting edges: dark at rest, lit on the wedge channel
  for (const sg of [-1, 1]) for (const [x0, z0, x1, z1] of [[0, w, L * 0.55, w * 0.55], [L * 0.55, w * 0.55, L, 0.1]]) {
    b.box((x0 + x1) / 2, 0, sg * ((z0 + z1) / 2 + 0.08 * s), Math.hypot(x1 - x0, z1 - z0), 0.3 * s, 0.3 * s, AMBER, { emit: 1, ch: CH.wedge, ink: 0, rot: [0, sg * Math.atan2(z0 - z1, x1 - x0), 0] });
  }
  b.halo(L, 0, 0, 3 * s, AMBER, CH.wedge, 0.9);
  if (mk >= 2) for (const sg of [-1, 1]) b.cyl('x', 2.4 * s, -0.4 * s, sg * (w + 0.7 * s), 6 * s, 0.95 * s, 0.1, BONE, { seg: 5, rot: [0, -sg * 0.22, 0] });
  if (mk === 3) {
    for (const sg of [-1, 1]) {
      b.cyl('x', 1.2 * s, 1.2 * s, sg * (w + 0.4 * s), 4.4 * s, 0.7 * s, 0.1, BONE, { seg: 5, rot: [0, -sg * 0.3, 0.35] });
      b.torus('z', -1.6 * s, h + 0.6 * s, sg * w * 0.7, 1.9 * s, 0.6 * s, GOLD, { arc: 4.4, rot: [0, 0, 0.6] });
    }
    b.box(L * 0.3, h * 0.3, 0, L * 0.4, 0.2, w * 0.9, AMBER, { emit: 1, ch: CH.wedge, ink: 0, rot: [0, 0, -Math.atan2(h, L) * 0.95] });
    b.halo(-1.5 * s, h + 0.4 * s, 0, 2.2 * s, AMBER, CH.on, 0.55);
  }
}

// Springy Thrusters Mk II and III: a rubber bumper ball on the nose; k = clamp(prow.hw / 3, 0.8, 1.6).
export function springBumper(b, p, mk, k) {
  b.ell(1.6 * k, 0, 0, 2.6 * k, 2.4 * k, 2.8 * k, '#ff5a7a', { gloss: 0.6 });
  if (mk === 3) {
    b.halo(4.3 * k, 0.4 * k, 0, 1.5 * k, '#ffffff', CH.on, 0.9, 5);
    for (const sg of [-1, 1]) b.ell(0.2 * k, 0, sg * 3.1 * k, 1.5 * k, 1.4 * k, 1.5 * k, '#ff5a7a', { gloss: 0.6 });
  }
}

// The empty socket: metal ring with a hazard-yellow lid. (x, y, z) is the top centre, r the ring radius.
export function cap(b, p, x, y, z, r) {
  const h = r > 5 ? 2 : 1.4;
  b.cyl('y', x, y - h / 2, z, h, r, r * 0.95, p.metal, { ink: 1 });
  b.cyl('y', x, y + 0.05, z, 0.3, r * 0.77, r * 0.77, CAPY, { ink: 0 });
}

// ---------------------------------------------------------------- assembly at the hardpoints (50 §5 frames)
const DRIVE_CAP_UP = 2.0; // drive anchors are pod axes; the cap sits on top, where a pod's back would be (as hulls.js does)
// the kit's own cap (with its close-LOD hazard wedges) when the Bake has one, else ours
const capAt = (b, p, a, r) => (typeof b.cap === 'function' && b.p ? b.cap(a[0], a[1], a[2], r) : cap(b, p, a[0], a[1], a[2], r));
const sideOf = (d) => (d[2] >= 0 ? 1 : -1);
const proWedge = (A, m) => Math.max(m, A.prow[3] / 4);
const bumperK = (A) => Math.max(0.8, Math.min(1.6, A.prow[3] / 3));

// Attach a loadout to a hull being baked. A = ANCHORS[modelId]; p = the hull's palette (builder + livery).
// Leaves the bake on node 0. Small craft and structures (no heavy anchor) get guns only.
export function fitTech(b, p, A, tech, o = {}) {
  const m = A.m, t = tech || {}, caps = o.caps !== false;
  const at = (a, ry = 0, s = m) => b.push(a[0], a[1], a[2], 0, ry, 0, s);
  const g = techItem(t.gun), gun = g && GUNS[g.id] ? g : { id: 'plasma', mk: 1 };
  A.guns.forEach((a, i) => { b.node(N.gun0 + i); at(a); GUNS[gun.id](b, p, gun.mk); b.pop(); });
  b.node(0);
  if (!A.heavy) return;
  const hv = techItem(t.heavy), df = techItem(t.defense), dr = techItem(t.drive);
  if (hv && HEAVY[hv.id]) {
    const kegs = hv.id === 'kegs';
    b.node(N.heavy); at(kegs ? A.stern : A.heavy, kegs ? Math.PI : 0); HEAVY[hv.id](b, p, hv.mk); b.pop();
    if (kegs) { at(A.heavy); kegLocker(b, p, hv.mk); b.pop(); }
    b.node(0);
  } else if (caps) capAt(b, p, A.heavy, 4.2 * m);
  if (df && DEFENSE[df.id]) {
    // each pad leaves the defense frame for its flank frame (+z out of the hull) and comes back
    const pads = A.flank.map((f) => (fn) => { b.pop(); b.push(f[0], f[1], f[2], 0, Math.atan2(f[3], f[4]), 0, m); fn(); b.pop(); at(A.defense); });
    b.node(N.defense); at(A.defense); DEFENSE[df.id](b, p, df.mk, pads); b.pop(); b.node(0);
  } else if (caps) capAt(b, p, A.defense, 3.2 * m);
  if (dr && DRIVE[dr.id]) {
    for (const d of A.drive) { b.node(N.drive); at(d); DRIVE[dr.id](b, p, dr.mk, sideOf(d)); b.pop(); }
    const P0 = A.prow;
    if (dr.id === 'ram') { b.node(N.prow); at(P0, 0, 1); ramProw(b, p, dr.mk, proWedge(A, m), P0[3], P0[4]); b.pop(); }
    if (dr.id === 'springy' && dr.mk >= 2) { b.node(N.prow); at(P0, 0, 1); springBumper(b, p, dr.mk, bumperK(A)); b.pop(); }
    b.node(0);
  } else if (caps) for (const d of A.drive) capAt(b, p, [d[0], d[1] + DRIVE_CAP_UP * m, d[2]], 2.4 * m);
}

// Hull-space pivots for the animated nodes of a fitted loadout (9.4), computed once per bake, read every frame by whoever
// writes the node matrices. Fills out = { heavyAnim, defenseAnim, driveS, driveP, prow, kegAft }: each [x, y, z] or null.
// heavyAnim: singularity sphere centre (scale + spin), swarm lid hinge (Rz), dragon jaw hinge (Rz), kegs: the aft-most keg's
// centre (it slides kegAft * 4 units along hull x and scales back about this point). defenseAnim: aegis mast and smoke mirror
// ball (Ry), nanostitch reel axle (Rz); plate BRACE scales node 9 about the hull origin. driveS / driveP: blink coil axis (Rx),
// springy mount cup (scale in x). Gun turrets yaw about ANCHORS guns[i]; nodes 7, 9, 11 and 14 pop about their anchors.
// Every pivot is a frozen array, like the anchors.js data it sits beside (ShipView's pivot() relies on that; see there).
export function techPivots(A, tech, out = {}) {
  out.heavyAnim = out.defenseAnim = out.driveS = out.driveP = null; out.kegAft = 0;
  out.prow = A.prow ? Object.freeze([A.prow[0], A.prow[1], A.prow[2]]) : null;
  if (!A.heavy) return out;
  const t = tech || {}, m = A.m, hv = techItem(t.heavy), df = techItem(t.defense), dr = techItem(t.drive);
  const at = (a, x, y, z, flip = false) => Object.freeze([a[0] + (flip ? -x : x) * m, a[1] + y * m, a[2] + (flip ? -z : z) * m]);
  if (hv) {
    const mk = hv.mk;
    if (hv.id === 'singularity') out.heavyAnim = at(A.heavy, 1.2, 2.6 + SING_R[mk - 1], 0);
    else if (hv.id === 'swarm') { const s = swarmBox(mk); out.heavyAnim = at(A.heavy, -s.lx / 2 - 0.2, s.h, 0); }
    else if (hv.id === 'dragonfire') out.heavyAnim = at(A.heavy, 6.2 * DRAGON_K[mk - 1], 2.9 * DRAGON_K[mk - 1], 0);
    else if (hv.id === 'kegs') { out.heavyAnim = at(A.stern, 2.6, kegY(2.6), 0, true); out.kegAft = -1; }
  }
  if (df) {
    if (df.id === 'aegis') out.defenseAnim = at(A.defense, 0, 0, 0);
    else if (df.id === 'nanostitch') out.defenseAnim = at(A.defense, 0, 2.9 * CORE_K[df.mk - 1], 0);
    else if (df.id === 'smoke' && df.mk === 3) out.defenseAnim = at(A.defense, 2.8, 8.85, 2.4);
    else if (df.id === 'plate') out.defenseAnim = Object.freeze([0, 0, 0]);
  }
  if (dr && (dr.id === 'blink' || dr.id === 'springy')) {
    const x = dr.id === 'springy' ? SPRING_CUP : 0;
    for (const d of A.drive) { const v = at(d, x, 0, 0); if (sideOf(d) > 0) out.driveS = v; else out.driveP = v; }
  }
  return out;
}

// The node range each line draws on (50 3.7): uFocus for the preview's highlight and the install pop's gold pulse.
export const LINE_NODES = fr({ gun: fr([1, 6]), heavy: fr([7, 8]), defense: fr([9, 10]), drive: fr([11, 14]) });
