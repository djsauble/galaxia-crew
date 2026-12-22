// NPC hull recipes (50 §7, appendix D): scout, fighter, bulwark, freighter per faction, the turret base, the outpost hub
// and the shield generator. Merged into HULL_RECIPES by hulls.js, which also bolts on the gun modules at ANCHORS[id].guns.
//
// Exports
//   NPC_RECIPES[modelId] = { builder, build(b, p, ctx), anim? }. builder 'faction' means the ship's faction palette
//                        (structures). turret and outpost dress per faction (ctx.faction: 'adv' borrows the pirates'):
//                        hex pad, toy drum on a spring (node hullA), stone tower, raft; ringed hub, toy castle with a
//                        wind-up key (node hullA, declared in outpost.anim), keep on a floating rock, scrap fort.
//   NPC_MODELS           model ids in gallery order: 16 craft (4 archetypes x 4 factions), then turret, shieldgen, outpost.
// A recipe draws only the hull, in design units (x forward, y up, z starboard); b is a shipkit Bake whose palette p is
// { ...BUILDER[builder], ...LIVERY[livery] }; ctx = { faction, livery, gun, gunGlow, mark, hi, ... } (see hulls.js).
// Engines must match ANCHORS[id].engines. Nothing here runs per frame.
import { FX, NODE } from './shipkit.js';
import { PATCH, ACCENT } from './shipdata.js';

const { bone: BONE, gold: GOLD, stone: STONE, cell: CELL } = ACCENT;
const LEAF = [[10, 0], [16, 6], [17, 14], [12, 23], [2, 30], [-12, 35], [-25, 36], [-21, 28], [-23, 22], [-18, 16], [-17, 0]];
const eng = (b, x, y, z, r, len = 4) => b.engine(x, y, z, r, len, false);
const eyes = (b, x, y, z, r) => { for (const s of [-1, 1]) b.ell(x, y, s * z, r, r, r, '#1b2340', { gloss: 1 }); };
const reactor = (b, p, x, y, z, r) => {
  b.cyl('y', x, y - r * 0.9, z, r * 0.8, r * 1.1, r * 1.1, p.metal, {});
  b.ell(x, y, z, r, r, r, p.glow, { emit: 1, ch: FX.pulse });
  b.torus('y', x, y, z, r * 1.35, r * 0.18, p.trim, { ink: 0 });
  b.halo(x, y, z, r * 3, p.glow, FX.pulse, 0.6);
};
// cargo spine shared by every freighter: iron keel, two engines, three cradles
function spine(b, p) {
  b.box(-4, -4.6, 0, 54, 3, 9, p.metal, { bevel: 0.8 });
  for (const s of [-1, 1]) b.engine(-35, -2.4, s * 7, 4, 5, false);
  for (const x of [18.5, 3.5, -11.5]) b.box(x, -2.4, 0, 1.6, 2.4, 20, p.dark, { ink: 0 });
}
// every turret base carries a power cell (its reactor station) at (-8.5, 2.2, 0)
function powerCell(b, p, y = 2.2) {
  b.cyl('y', -8.5, y - 1.2, 0, 1.6, 2.3, 1.9, p.metal, { ink: 1 });
  b.ell(-8.5, y, 0, 1.8, 1.8, 1.8, CELL, { emit: 1, ch: FX.pulse, gloss: 0.6 });
  b.halo(-8.5, y + 0.4, 0, 5, CELL, FX.pulse, 0.55);
}

const TAU7 = (Math.PI * 2) / 7;
const TURRET_BASE = {
  men(b, p) { // white hexagonal pad, painted edge band, three stubby legs with lights
    b.lathe('y', 0, 0, 0, [[0.01, -4.5], [10.5, -4.5], [13, -1.6], [12.2, 1], [7, 2.8], [0.01, 3.2]], p.hullA, { seg: 6, ao: 0.3 });
    b.lathe('y', 0, 0, 0, [[12.95, -1.7], [13.25, -0.6], [12.5, 0.9]], p.paint, { seg: 6, ink: 0, ao: 0 });
    for (let i = 0; i < 3; i++) {
      const a = i * 2.094 + 0.5;
      b.box(Math.cos(a) * 14, -1, Math.sin(a) * 14, 7, 2, 3, p.metal, { bevel: 0.5, rot: [0, -a, 0] });
      b.box(Math.cos(a) * 17.2, -0.4, Math.sin(a) * 17.2, 1.2, 1.2, 1.4, p.glow, { emit: 1, ch: FX.lights, ink: 0, rot: [0, -a, 0] });
    }
    powerCell(b, p, 3.4);
  },
  plush(b, p) { // a toy drum with polka dots, rope lugs and a ribbon bow; the head rides a coil spring (node hullA bobs it)
    b.cyl('y', 0, -2.6, 0, 7, 12, 12, p.paint, { ao: 0.3 });
    for (const y of [-6, 0.8]) b.torus('y', 0, y, 0, 12, 0.9, p.hullA, { ink: 1 });
    // six chunky tension lugs outside the rim and a bow on one side, so the outline reads as a lumpy toy, not a disc
    for (let i = 0; i < 7; i++) { const a = i * TAU7 + 0.45; b.box(Math.cos(a) * 13.4, -2.6, Math.sin(a) * 13.4, 3.6, 5.4, 3.4, p.hullA, { bevel: 0.9, rot: [0, -a, 0] }); }
    b.push(-7.4, -0.6, 13.6, 0, 0.5, 0);   // the bow sits between two lugs, on the port quarter
    for (const s of [-1, 1]) b.ell(s * 3.4, 0, 1.6, 3.8, 1.8, 2.6, p.stripe, { rot: [0, s * 0.5, 0] });
    b.ell(0, 0, 1.4, 1.5, 1.5, 1.5, p.stripe, {});
    for (const s of [-1, 1]) b.box(s * 1.4, -0.6, 3.6, 1.1, 0.4, 3.6, p.stripe, { ink: 1, rot: [0, s * 0.35, 0] });
    b.pop();
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + 0.2; b.ell(Math.cos(a) * 11.9, -2.6 + (i % 2 ? 1.2 : -1.2), Math.sin(a) * 11.9, 0.6, 1.4, 1.4, p.hullA, { ink: 0, ao: 0, rot: [0, -a, 0] }); }
    b.cyl('y', 0, 1.0, 0, 0.6, 11.4, 11.4, p.hullA, { ink: 0, ao: 0 });
    b.node(NODE.hullA).helix(0, 1.1, 0, 2.6, 0.45, 3, 2.3, '#dfe7f5', { rot: [0, 0, Math.PI / 2], gloss: 0.6, ink: 1 }).node(0);
    powerCell(b, p, 2.7);
  },
  fantasy(b, p) { // a round stone tower top: eight merlons standing proud of the wall (a cog from above) and a rune band
    b.cyl('y', 0, -2.1, 0, 9, 11.5, 11.5, STONE, { ao: 0.35, seg: b.hi ? 20 : 12 });
    b.cyl('y', 0, 2.5, 0, 0.4, 10.6, 10.6, ACCENT.rock2, { ink: 0, ao: 0 });
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + Math.PI / 8; b.box(Math.cos(a) * 12.3, 2.4, Math.sin(a) * 12.3, 3.4, 4.8, 3.6, STONE, { bevel: 0.3, rot: [0, -a, 0] }); }
    b.torus('y', 0, -1.2, 0, 11.6, 0.35, '#ffcf6b', { emit: 1, ch: FX.lights, ink: 0 });
    b.plinth(0, 3.4, 0, 3.6);
    powerCell(b, p, 3.4);
  },
  pirates(b, p) { // a raft: five planks on three barrels, and a ragged swaying pennant
    for (const z of [-8, 0, 8]) { b.cyl('x', 0, -1.4, z, 20, 3, 3, ACCENT.wood, {}); for (const x of [-6, 6]) b.cyl('x', x, -1.4, z, 1, 3.2, 3.2, p.metal, { ink: 0 }); }
    [-9.6, -4.8, 0, 4.8, 9.6].forEach((z, i) => b.box(i % 2 ? 0.6 : -0.6, 2.0, z, 24 - (i % 3), 0.9, 4.4, i === 3 ? PATCH[1] : '#9a6a3e', { bevel: 0.25, rot: [0, (i - 2) * 0.02, 0] }));
    b.plinth(0, 3.4, 0, 3.4);
    b.cyl('y', 9, 7, -9, 10, 0.45, 0.35, p.metal, { rot: [0.08, 0, -0.06] });
    b.fin([[9, 12], [1.5, 10.6], [3.5, 9.6], [0.5, 8.6], [9, 8]], -9, 0.35, p.stripe === '#1c1a22' ? '#1c1a22' : p.paint, { sway: 0.6 });
    powerCell(b, p, 3.6);
  },
};

export const NPC_RECIPES = {
  // ---------------- scouts (R0 15, 1 gun, module scale 0.6)
  scout_men: { builder: 'men', build(b, p) {
    b.loft([[-12, 0, 2.2, 2], [-4, 0, 3, 2.4], [8, 0, 2, 1.6]], p.hullA, { n: 2.6, smooth: 2 });
    b.loft([[8, 0, 2, 1.6], [17, 0, 0.1, 0.1]], p.paint, { n: 2.6 });
    b.ell(3.5, 1.7, 0, 3.2, 1.2, 1.5, p.glass, { gloss: 1, emit: 0.35, ch: FX.canopy });
    b.mirror(() => { b.plate([[3, 2.4], [-8, 11], [-12.5, 11], [-11, 2.4]], 0.7, 0.9, p.hullA, { bevel: 0.3 }); b.plate([[3, 2.5], [-8, 11], [-10, 11], [0.4, 2.5]], 0.9, 0.3, p.paint, { bevel: 0.05, ink: 0 }); });
    b.torus('x', -9.5, 0, 0, 4.8, 0.42, p.trim, {});
    eng(b, -14, 0, 0, 2.0, 3); b.plinth(-3.5, 2.7, 0, 2);
  } },
  scout_plush: { builder: 'plush', build(b, p) {
    b.ell(0, 0, 0, 10, 7, 9, p.hullA, { ao: 0.4 });
    b.ell(6, -0.4, 0, 6, 5, 6.6, p.paint, {});
    b.mirror(() => { b.ell(4.5, 6.2, 5.6, 3.4, 1.8, 3.4, p.hullB, { rot: [0.4, 0, 0] }); b.plate([[1, 8], [-4, 14], [-8.5, 12.5], [-5, 8]], 0.4, 0.8, p.stripe, { bevel: 0.3 }); });
    eyes(b, 9.3, 3.0, 2.8, 1.6);
    b.ell(-10.5, 0, 0, 4, 4, 4, '#ffffff', {}); eng(b, -15.5, 0, 0, 2.2, 2); b.plinth(-1, 7.1, 0, 2);
  } },
  scout_fantasy: { builder: 'fantasy', build(b, p) {
    b.loft([[-11, 0, 1.6, 1.6], [0, 0, 2.3, 2], [11, 0.5, 1.1, 1.2], [16, 1.6, 0.2, 0.4]], p.hullA, { n: 3 });
    b.mirror(() => { b.push(2.5, 0.6, 1.2, -0.2, 0, 0, 0.44); b.plate(LEAF, 0.6, 1.6, p.paint, { bevel: 0.5 }); b.plate([[4, 0.5], [-22, 34.5], [-23.8, 33.2], [1.4, 0.5]], 0.95, 0.6, p.stripe, { ink: 0, bevel: 0.1 }); b.pop(); });
    b.ell(5, 2.3, 0, 1.6, 1.6, 1.6, p.glass, { emit: 1, ch: FX.lights }); b.halo(5, 2.3, 0, 4.5, p.glass, FX.lights, 0.5);
    eng(b, -13, 0, 0, 1.9, 3); b.plinth(-3, 2.5, 0, 2);
  } },
  scout_pirates: { builder: 'pirates', build(b, p) {
    b.loft([[-9, 0, 4.5, 3], [0, 0, 5.5, 3.4], [9, 0, 3.5, 2.4], [13.5, -0.3, 1.5, 1.2]], p.hullA, { n: 4.5, ao: 0.4 });
    b.cyl('x', -8, 1.6, 3, 10, 3.6, 3.6, PATCH[0], {}); eng(b, -15.5, 1.6, 3, 3.3, 3);
    b.fin([[-2, 3], [-10, 3], [-12, 9.5], [-8.6, 7], [-7, 10], [-4, 6.4]], -2.4, 0.6, PATCH[1], {});
    b.plate([[4, -5], [-1, -11.5], [-6, -11], [-6, -5]], 0.6, 1.0, p.hullB, { bevel: 0.3 });
    for (const z of [-1.2, 1.2]) b.cyl('x', 15, -0.6, z, 3, 0.8, 0.1, BONE, { seg: 5 });
    b.plinth(5, 3.5, -1.5, 2);
  } },
  // ---------------- fighters (R0 20, 1 gun, module scale 0.8)
  fighter_men: { builder: 'men', build(b, p) {
    b.loft([[-9, 0, 3.4, 3], [2, 0, 4, 3.2], [12, 0, 2.4, 2]], p.hullA, { n: 2.6, smooth: 2 });
    b.loft([[12, 0, 2.4, 2], [20, 0, 0.1, 0.1]], p.paint, { n: 2.6 });
    b.ell(6, 2.3, 0, 4, 1.5, 2, p.glass, { gloss: 1, emit: 0.35, ch: FX.canopy });
    b.mirror(() => {
      b.loft([[-16, 0, 1.8, 1.8, 9], [0, 0, 2.3, 2.3, 9], [9, 0, 1.4, 1.4, 9]], p.hullB, { n: 2.4 });
      b.loft([[9, 0, 1.4, 1.4, 9], [15, 0, 0.1, 0.1, 9]], p.paint2, { n: 2.4 });
      b.plate([[4, 3], [2, 8], [-8, 8], [-9, 3]], 0.7, 1.0, p.hullA, { bevel: 0.3 });
      b.plate([[-1, 10.5], [9, 18.5], [4.5, 19], [-9, 11]], 0.7, 0.9, p.hullA, { bevel: 0.3 });
      b.plate([[-1, 10.6], [9, 18.5], [7, 18.7], [-3.4, 10.7]], 0.85, 0.3, p.paint, { ink: 0, bevel: 0.05 });
      eng(b, -18, 0, 9, 1.7, 2.5);
    });
    b.plinth(-3, 3.4, 0, 2.4);
    b.box(-14.5, 0.4, 0, 2, 0.8, 16.5, p.trim, { bevel: 0.25 });
    eng(b, -11.5, 0, 0, 2.4, 3);
  } },
  fighter_plush: { builder: 'plush', build(b, p) {
    b.ell(0, 0, 0, 13, 7.5, 10, p.hullA, { ao: 0.4 });
    b.ell(8.5, -0.3, 0, 6.5, 5.2, 6.8, p.paint, {});
    b.mirror(() => { b.ell(-1, 0, 13.5, 6.4, 2.6, 6.4, p.hullB, {}); b.ell(6.5, 6.6, 6, 3.8, 1.9, 3.8, p.hullB, { rot: [0.4, 0, 0] }); });
    eyes(b, 11.6, 3.4, 3.2, 1.8);
    b.cyl('y', -3, 7.3, 0, 0.9, 2.4, 2.4, p.trim, {});
    b.ell(-13.5, 0, 0, 4.6, 4.6, 4.6, '#ffffff', {}); eng(b, -19, 0, 0, 2.6, 2);
  } },
  fighter_fantasy: { builder: 'fantasy', build(b, p) { // an orc raider; it rams from level 3, so its iron prow lights on the wedge channel
    b.loft([[-15, 0, 7, 4], [0, 0, 8, 4.4], [12, 0, 4.6, 3]], p.hullB, { n: 4, ao: 0.4 });
    b.node(NODE.prow);
    b.loft([[12, 0, 4.6, 3], [19.5, -0.4, 1, 1.2]], p.metal, { n: 4 });
    b.box(15.7, 2.05, 0, 5, 0.3, 1.4, '#ffb347', { emit: 1, ch: FX.wedge, ink: 0, rot: [0, 0, -0.29] }); b.halo(20.5, -0.2, 0, 5, '#ffb347', FX.wedge, 0.9);
    b.node(0);
    b.box(-3, 0.2, 0, 4, 9.2, 16.6, p.paint, { bevel: 0.5, ink: 0 });
    b.mirror(() => {
      b.cyl('x', 18, 1, 4.6, 9, 1.4, 0.15, BONE, { seg: 5, rot: [0, -0.25, 0.25] });
      for (let i = 0; i < 3; i++) b.cyl('z', -10 + i * 6.5, 2.6, 8.6, 4.5, 1.1, 0.1, BONE, { seg: 5, rot: [-0.4, 0, 0] });
      eng(b, -17.5, 0, 4, 2.6, 3);
    });
    b.plinth(3, 4.9, 0, 2.4);
    b.cyl('y', -9, 9, 0, 10, 0.5, 0.4, p.dark, {}); b.fin([[-9.4, 14], [-16.5, 12], [-9.4, 9.6]], 0, 0.4, '#b5352a', { sway: 0.5 });
  } },
  fighter_pirates: { builder: 'pirates', build(b, p) {
    b.loft([[-13, 0, 6, 3.6], [0, 0, 7, 4], [11, 0, 5, 3], [17.5, -0.4, 2, 1.6]], p.hullA, { n: 4.5, ao: 0.4 });
    b.plate([[6, 6], [1, 19.5], [-8, 20.5], [-10, 6]], 1.5, 1.4, PATCH[0], { bevel: 0.4 });
    b.plate([[6.6, 6], [1.6, 19.6], [0, 19.8], [4.6, 6]], 1.7, 0.4, BONE, { ink: 0, bevel: 0.05 });
    b.plate([[4, -6], [-2, -11.5], [-8, -11], [-9, -6]], 1.2, 1.2, PATCH[1], { bevel: 0.4 });
    b.box(-2, 5.4, -1.5, 7, 3.2, 6, p.hullB, { bevel: 0.8 });
    b.windows([[1.6, 5.6, -3.2], [1.6, 5.6, -1.5], [1.6, 5.6, 0.2]], 0.3, 1.3, 1.2, p.glass, FX.canopy);
    b.fin([[-6, 4], [-13, 4], [-15.5, 10], [-12, 8], [-10.5, 10.4]], 2, 0.6, p.paint, {});
    for (const z of [-1.6, 0, 1.6]) b.cyl('x', 19, -0.8, z, 3.4, 0.8, 0.1, BONE, { seg: 5 });
    eng(b, -16, 0, 2.6, 3.2, 3); eng(b, -14.5, 0, -4, 2.0, 2.5);
    b.plinth(7, 4.2, -0.5, 2.4);
  } },
  // ---------------- bulwarks (R0 30, module scale 1.0): a huge shield in front, a bare glowing reactor at the back
  bulwark_men: { builder: 'men', build(b, p) {
    b.loft([[-23, 0, 6, 5], [-6, 0, 8.5, 6.2], [9, 0, 7.5, 5.4], [14, 0, 5, 4]], p.hullA, { n: 2.8, ao: 0.35 });
    b.box(19, 1, 0, 3, 13, 21, p.hullA, { bevel: 0.9, rot: [0, 0, 0.3] });
    b.box(20.3, 1.6, 0, 0.5, 8, 15, p.paint, { ink: 0, rot: [0, 0, 0.3] });
    b.mirror(() => {
      b.box(14.5, 1, 18.5, 3, 13, 17, p.hullA, { bevel: 0.9, rot: [0, -0.5, 0.3] });
      b.box(15.6, 1.6, 18.9, 0.5, 8, 11, p.paint, { ink: 0, rot: [0, -0.5, 0.3] });
      b.box(16.4, 5.4, 18.9, 0.5, 1.2, 13, p.glow, { emit: 1, ch: FX.lights, ink: 0, rot: [0, -0.5, 0.3] });
      b.box(10, 0, 10, 9, 2, 2.4, p.trim, { bevel: 0.4, rot: [0, -0.9, 0] });
      eng(b, -25, 0, 3.6, 2.8, 3);
    });
    b.plinth(2, 6.5, 0, 3);
    b.box(21, 5.6, 0, 0.5, 1.2, 17, p.glow, { emit: 1, ch: FX.lights, ink: 0, rot: [0, 0, 0.3] });
    reactor(b, p, -15, 7.6, 0, 3.2);
  } },
  bulwark_plush: { builder: 'plush', build(b, p) {
    b.ell(-7, 0, 0, 15, 9, 13, p.hullA, { ao: 0.4 });
    b.ell(15, 1, 0, 7.5, 12, 25, p.paint, { rot: [0, 0, 0.3], ao: 0.3 });
    for (const [y, z] of [[5, -11], [5, 11], [-1, 0], [7, 0]]) b.cyl('x', 20.5 - y * 0.3, y + 1, z, 1.2, 2.2, 2.2, p.trim, { rot: [0, 0, 0.3] });
    b.mirror(() => { b.ell(3, 9.5, 8, 4.2, 2.1, 4.2, p.hullB, { rot: [0.4, 0, 0] }); b.ell(-16, 0, 8, 5, 5, 5, '#ffffff', {}); eng(b, -22, 0, 8, 2.8, 2); });
    b.plinth(-8, 9.3, 0, 3);
    eyes(b, 6.2, 9.6, 3.4, 1.9);
    reactor(b, p, -19, 6.4, 0, 3.2);
  } },
  bulwark_fantasy: { builder: 'fantasy', build(b, p) {
    b.box(-7, 0, 0, 26, 10, 15, p.hullB, { bevel: 1.8, ao: 0.4 });
    for (const x of [-15, 1]) b.box(x, 0, 0, 2.4, 10.6, 15.6, p.metal, { bevel: 0.6, ink: 0 });
    b.push(15, 3.5, 0, 0, 0, 0.6);
    b.cyl('x', 0, 0, 0, 3, 21, 21, p.metal, { seg: 14 });
    b.torus('x', 1.7, 0, 0, 19.4, 1.4, GOLD, { seg: 14 });
    b.cyl('x', 1.7, 0, 0, 0.5, 15, 15, p.paint2, { seg: 14, ink: 0 });
    b.box(1.9, 0, 0, 0.5, 30, 3, GOLD, { ink: 0 }); b.box(1.9, 0, 0, 0.5, 3, 30, GOLD, { ink: 0 });
    b.ell(2.4, 0, 0, 2.4, 5, 5, GOLD, {});
    b.pop();
    b.cyl('y', -13, 9, 4, 8, 1.6, 1.3, p.metal, {});
    b.mirror(() => eng(b, -22.5, 0, 4.4, 3, 3));
    b.plinth(-4, 5.9, 0, 3);
    reactor(b, p, -16, 7.4, -2.5, 3.0);
  } },
  bulwark_pirates: { builder: 'pirates', build(b, p) {
    b.loft([[-23, 0, 7, 4.5], [-4, 0, 9.5, 5.6], [9, 0, 8, 5], [13, 0, 5, 3.6]], p.hullA, { n: 4.5, ao: 0.4 });
    b.push(16, 3, 0, 0, 0, 0.45);
    b.box(0, 0, 0, 2.4, 17, 15, p.hullA, { bevel: 0.6 });
    b.box(-0.4, -1, 15.5, 2.4, 15, 14, p.hullB, { bevel: 0.6, rot: [0, -0.25, 0.05] });
    b.box(-0.6, 1, -15, 2.4, 14, 13, PATCH[0], { bevel: 0.6, rot: [0, 0.3, -0.06] });
    for (const z of [-19, -12, -5, 2, 9, 16, 21]) b.cyl('y', 0, 9.4 + (z % 3), z, 3.4, 1.2, 0.1, BONE, { seg: 4 });
    b.cyl('x', 1.3, 1, 0, 0.5, 5.2, 5.2, '#ffcf3a', { ink: 0 }); for (const s of [-1, 1]) b.cyl('x', 1.6, 2.2, s * 1.9, 0.3, 1, 1, '#1c1a22', { ink: 0 });
    b.box(1.6, -1.2, 0, 0.3, 0.9, 5, '#1c1a22', { ink: 0 });
    b.pop();
    b.cyl('y', -14, 6.6, 1, 6, 3.4, 3.0, p.metal, {}); b.cyl('y', -14, 9.8, 1, 0.5, 2.4, 2.4, p.glow, { emit: 1, ch: FX.pulse, ink: 0 }); b.halo(-14, 10.5, 1, 8, p.glow, FX.pulse, 0.6);
    eng(b, -25.5, 0, 3.4, 3.3, 3); eng(b, -24, 0, -4.6, 2.2, 2.5);
    b.plinth(-2, 6.3, 0, 3);
  } },
  // ---------------- freighters (R0 38, 1 gun, module scale 1.0): spine + cab + three cargo units
  freighter_men: { builder: 'men', build(b, p) { spine(b, p);
    b.loft([[20, 1, 7, 6], [29, 1, 7.6, 6.2], [36, 0.5, 4.5, 3.6], [40, 0.2, 1, 1]], p.hullA, { n: 2.8, smooth: 2 });
    b.ell(33.5, 3.6, 0, 4.5, 2.2, 3.6, p.glass, { gloss: 1, emit: 0.35, ch: FX.canopy });
    for (const x of [11, -4, -19]) { b.cyl('z', x, 1.6, 0, 21, 6.2, 6.2, p.hullA, {}); for (const z of [-6, 6]) b.cyl('z', x, 1.6, z, 2.4, 6.35, 6.35, p.paint, { ink: 0 }); for (const s of [-1, 1]) b.cyl('z', x, 1.6, s * 10.9, 0.8, 5, 5, p.hullB, { ink: 0 }); }
    b.plinth(27, 7.4, 0, 3);
  } },
  freighter_plush: { builder: 'plush', build(b, p) { spine(b, p);
    b.ell(27, 1.5, 0, 9.5, 8.4, 9.5, p.hullA, { ao: 0.4 }); b.ell(33, 0.6, 0, 5, 4.6, 6, p.paint, {});
    b.mirror(() => b.ell(30, 8.4, 5.6, 3.6, 1.8, 3.6, p.hullB, { rot: [0.4, 0, 0] })); eyes(b, 35, 4, 3.0, 1.7);
    [['#ff9db5', 11], ['#8ff3c8', -4], ['#fff3a8', -19]].forEach(([c, x], i) => {
      b.box(x, 1.6, 0, 12, 12, 19 - i * 2, c, { bevel: 1.2 });
      b.box(x, 1.6, 0, 12.3, 12.3, 2.2, p.paint, { ink: 0 }); b.box(x, 1.6, 0, 2.2, 12.3, 19.3 - i * 2, p.paint, { ink: 0 });
      for (const s of [-1, 1]) b.ell(x, 8.6, s * 1.9, 1.3, 1.2, 2.0, p.paint, {});
    });
    b.plinth(25, 9.4, 0, 3);
  } },
  freighter_fantasy: { builder: 'fantasy', build(b, p) { spine(b, p);
    b.box(25, 1.8, 0, 11, 10.5, 14, p.hullA, { bevel: 1 });
    b.cyl('y', 25, 10.6, 0, 7, 10.5, 0.4, p.paint2, { seg: 4, rot: [0, Math.PI / 4, 0] });
    b.box(30.6, 2.6, 0, 0.4, 3, 6, p.glass, { emit: 1, ch: FX.canopy, ink: 0 });
    b.loft([[30.5, -1, 6.4, 2.4], [36, -0.6, 3.4, 1.8], [39, 0, 0.6, 0.8]], p.hullB, { n: 3 });
    for (const z of [-6.4, 0, 6.4]) { b.lathe('x', 5.5, 0.6, z, [[2.4, 0], [3.2, 2.8], [3.4, 5.5], [3.2, 8.2], [2.4, 11]], p.hullA, { seg: 9 }); for (const dx of [2.6, 8.4]) b.cyl('x', 5.5 + dx, 0.6, z, 0.7, 3.5, 3.5, p.metal, { ink: 0 }); }
    b.box(-4, 0.4, 0, 12, 7, 16, p.hullB, { bevel: 1 }); b.cyl('x', -4, 3.9, 0, 12, 8, 8, p.hullA, { seg: 10 }); for (const dx of [-4, 4]) b.box(-4 + dx, 2.2, 0, 1.4, 11.5, 16.6, GOLD, { ink: 0, bevel: 0.3 });
    for (const [x, z, r] of [[-17, -4, 5], [-21, 4, 4.6], [-15, 5, 4]]) b.ell(x, 0.5, z, r, r * 0.9, r, '#e6d9b8', {});
    b.plinth(30, 3.4, 0, 3);
  } },
  freighter_pirates: { builder: 'pirates', build(b, p) { spine(b, p);
    b.box(26, 1.6, 0, 12, 10, 13, p.hullA, { bevel: 1.2 });
    b.windows([[32.1, 3.4, -4], [32.1, 3.4, 0], [32.1, 3.4, 4]], 0.4, 2.2, 2.6, p.glass, FX.canopy);
    for (const z of [-4.5, -1.5, 1.5, 4.5]) b.cyl('x', 33.6, -2.6, z, 4, 1.1, 0.1, BONE, { seg: 5 });
    b.box(11, 1.6, 0, 12, 11.5, 19, p.hullB, { bevel: 0.8, rot: [0, 0.05, 0] }); b.box(12, 7.5, 3, 7, 0.5, 8, PATCH[1], { ink: 0 });
    b.box(-4, 1.2, 0, 12, 10.5, 17, PATCH[0], { bevel: 0.8, rot: [0, -0.06, 0] }); for (const z of [-5, 0, 5]) b.box(-4, 6.6, z, 12.3, 0.4, 1.4, p.dark, { ink: 0 });
    b.box(-19, -0.6, 0, 11, 6.5, 15, p.hullA, { bevel: 0.8 }); b.ell(-19, 3.4, 0, 5, 3.6, 6.4, '#ffcf3a', { gloss: 0.8 });
    b.cyl('y', 22, 12, -4, 9, 0.5, 0.4, p.metal, {}); b.fin([[21.6, 16.5], [14.5, 14.6], [21.6, 12.6]], -4, 0.4, p.stripe, { sway: 0.5 });
    b.plinth(26, 7.5, 0, 3);
  } },
  // ---------------- structures (palette and base follow the ship's faction)
  turret: { builder: 'faction', build(b, p, ctx) { (TURRET_BASE[ctx.faction] || TURRET_BASE.men)(b, p); } },
  shieldgen: { builder: 'faction', build(b, p) {
    b.lathe('y', 0, 0, 0, [[0.01, -3], [7, -3], [8.5, -1], [7, 1], [0.01, 1.4]], p.hullB, {});
    b.torus('y', 0, 0, 0, 8.2, 0.7, p.paint, { ink: 0 });
    for (let i = 0; i < 3; i++) { const a = i * 2.094; b.box(Math.cos(a) * 5, 5, Math.sin(a) * 5, 1.4, 9, 1.4, p.hullA, { bevel: 0.3, rot: [Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35] }); }
    b.ell(0, 9, 0, 3.6, 3.6, 3.6, CELL, { emit: 1, ch: FX.pulse }); b.halo(0, 9, 0, 12, CELL, FX.pulse, 0.7);
  } },
  // the hub follows the ship's faction (7.6); every hub keeps its two gun pads at (+-47, 4.3, 0) and its reactor at the centre.
  // anim: the Plushie castle's wind-up key turns on node hullA (ShipView reads HULL_RECIPES[id].anim)
  outpost: { builder: 'faction', anim: [{ node: NODE.hullA, kind: 'spin', axis: 'y', rate: 0.8, at: [0, 0, 0] }],
    build(b, p, ctx) { (OUTPOST_HUB[ctx.faction] || OUTPOST_HUB.men)(b, p); } },
};

// gun pad drum under each built-in gun: top at y 4.3, so the gun module sits on it
const gunPads = (b, p, top = p.metal, lid = ACCENT.socket) => { for (const x of [47, -47]) { b.cyl('y', x, 1.5, 0, 5.6, 9.5, 8.4, top, {}); b.cyl('y', x, 4.15, 0, 0.3, 6.6, 6.6, lid, { ink: 0 }); } };
const OUTPOST_HUB = {
  men(b, p) { // a drum with a warm window band, a painted ring on six spokes with six pads, a spire with a pulsing beacon
    b.lathe('y', 0, 0, 0, [[0.01, -10], [20, -10], [26, -4], [26, 4], [18, 10], [8, 14], [0.01, 15]], p.hullA, { ao: 0.35 });
    b.torus('y', 0, 4.4, 0, 25.6, 0.9, ACCENT.warm, { emit: 1, ch: FX.lights, ink: 0 });
    b.torus('y', 0, 0, 0, 46, 3.6, p.hullB, { seg: 48 });
    b.torus('y', 0, 1.2, 0, 46, 2.9, p.paint, { seg: 48, ink: 0 });
    for (let i = 0; i < 6; i++) {
      const a = i * 1.0472, r = i % 2 ? 52 : 47;
      b.box(Math.cos(a) * 35, -0.5, Math.sin(a) * 35, 20, 2.6, 3.6, p.trim, { bevel: 0.7, rot: [0, -a, 0] });
      b.cyl('y', Math.cos(a) * r, 1.5, Math.sin(a) * r, 5, 9.5, 8.4, p.metal, {});
      b.cyl('y', Math.cos(a) * r, 4.15, Math.sin(a) * r, 0.3, 6.6, 6.6, i % 2 ? CELL : ACCENT.socket, { ink: 0 });
    }
    b.cyl('y', 0, 24, 0, 18, 1.4, 0.4, p.trim, {}); b.ell(0, 33.5, 0, 1.6, 1.6, 1.6, p.glow, { emit: 1, ch: FX.pulse }); b.halo(0, 33.5, 0, 9, p.glow, FX.pulse, 0.7);
    b.torus('y', 0, 17, 0, 14, 0.7, p.glow, { emit: 1, ch: FX.lights, ink: 1 });
  },
  plush(b, p) { // a toy castle on a pink doughnut with cream icing, and a big lilac wind-up key on top
    b.cyl('y', 0, 0, 0, 16, 22, 22, p.hullA, { ao: 0.35, seg: b.hi ? 24 : 14 });
    b.cyl('y', 0, 8.2, 0, 0.6, 20.5, 20.5, p.hullB, { ink: 0, ao: 0 });
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4, x = Math.cos(a) * 21, z = Math.sin(a) * 21;
      b.cyl('y', x, 4, z, 24, 7, 7, i % 2 ? p.hullA : p.hullB, { ao: 0.3 });
      b.cyl('y', x, 21, z, 10, 8.6, 0.5, p.paint, {});
      b.ell(x, 26.6, z, 1.4, 1.4, 1.4, p.stripe, { ink: 0 });
      b.windows([[x + Math.cos(a) * 7, 8, z + Math.sin(a) * 7]], 0.5, 3, 2.2, ACCENT.warm, FX.lights, [0, -a, 0]);
    }
    for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) b.windows([[Math.cos(a) * 22.1, 2, Math.sin(a) * 22.1]], 0.5, 4, 3, ACCENT.warm, FX.lights, [0, -a, 0]);
    // the heart reactor on the roof, under the key
    b.ell(0, 9.6, 0, 4.5, 2, 4.5, '#ff9be0', { emit: 1, ch: FX.pulse, ink: 1 }); b.halo(0, 11, 0, 16, '#ff7ac8', FX.pulse, 0.5);
    b.node(NODE.hullA);
    b.cyl('y', 0, 15, 0, 10, 1.3, 1.3, p.trim, {});
    for (const s of [-1, 1]) b.torus('z', s * 5.2, 24, 0, 4.4, 1.3, p.trim, {});
    b.box(0, 24, 0, 3, 3, 3, p.trim, { bevel: 0.8 });
    b.node(0);
    // the doughnut ring, its icing and sprinkles, and four cream bridges
    b.torus('y', 0, 0, 0, 46, 4.4, p.paint, { seg: 48 });
    b.torus('y', 0, 1.9, 0, 46, 3.3, p.hullA, { seg: 48, ink: 0 });
    for (let i = 0; i < 18; i++) { const a = i * 0.349 + 0.1, r = 46 + ((i * 7) % 5 - 2); b.box(Math.cos(a) * r, 5.0, Math.sin(a) * r, 1.6, 0.4, 0.6, ['#8ff3ff', '#fff3a8', '#b58cff', '#ff9db5'][i % 4], { ink: 0, ao: 0, rot: [0, i * 0.9, 0] }); }
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; b.box(Math.cos(a) * 34, -0.5, Math.sin(a) * 34, 16, 2.4, 5, p.hullB, { bevel: 1, rot: [0, -a, 0] }); }
    gunPads(b, p, p.hullB, p.paint);
  },
  fantasy(b, p) { // a stone keep on a floating rock, two towers with green roofs and banners, an oak walkway on twelve posts
    const { stone: STONE2, rock: ROCK, rock2: ROCK2 } = ACCENT;
    b.cyl('y', 0, -14, 0, 24, 8, 26, ROCK, { seg: 7, ao: 0.4 });
    b.cyl('y', 6, -30, -4, 10, 0.5, 6, ROCK2, { seg: 6 });
    b.box(0, 6, 0, 20, 16, 20, STONE2, { bevel: 1, ao: 0.35 });
    for (let i = 0; i < 12; i++) { const s = i % 3, side = Math.floor(i / 3), t = -7 + s * 7, c = [[t, 9.2], [9.2, t], [-t, -9.2], [-9.2, -t]][side]; b.box(c[0], 15.2, c[1], 3.4, 2.6, 3.4, STONE2, { bevel: 0.3, ink: 0 }); }
    b.box(10.2, 3.5, 0, 0.6, 8, 6, '#ff8a3d', { emit: 1, ch: FX.lights, ink: 0 }); b.halo(12, 3.5, 0, 9, '#ff8a3d', FX.lights, 0.5);
    b.ell(0, 15.5, 0, 2.6, 3.2, 2.6, p.glass, { emit: 1, ch: FX.pulse }); b.halo(0, 16, 0, 12, p.glass, FX.pulse, 0.6);
    for (const [x, z] of [[-8, 11], [8, -11]]) {
      b.cyl('y', x, 10, z, 24, 5, 5, STONE2, {});
      b.cyl('y', x, 26, z, 8, 6.4, 0.3, p.paint2, {});
      b.cyl('y', x, 33, z, 6, 0.3, 0.3, p.metal, { ink: 0 });
      b.fin([[x, 36], [x - 8, 34.5], [x - 6, 33], [x, 32]], z, 0.3, p.paint, { sway: 0.6 });
    }
    // oak walkway: plank segments on twelve posts, tied to the rock by four rope bridges
    for (let i = 0; i < 24; i++) { const a = (i + 0.5) * Math.PI / 12; b.box(Math.cos(a) * 46, 1.2, Math.sin(a) * 46, 12.6, 1.2, 7, i % 2 ? p.hullA : p.hullB, { bevel: 0.3, rot: [0, -a + Math.PI / 2, 0] }); }
    for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6 + 0.13, r = i % 2 ? 42.6 : 49.4; b.cyl('y', Math.cos(a) * r, -2.5, Math.sin(a) * r, 8, 0.9, 0.9, p.hullB, { ink: 1 }); }
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; b.box(Math.cos(a) * 32, 0.8, Math.sin(a) * 32, 22, 0.6, 3.4, p.hullA, { ink: 1, rot: [0, -a, 0] }); }
    gunPads(b, p, STONE2, p.trim);
  },
  pirates(b, p) { // a scrap fort: three hulks lashed and stacked, a crow's-nest tower, lanterns, a broken ring of planks
    [[0, p.hullA, 0], [70, p.hullB, 5], [150, PATCH[0], 10]].forEach(([deg, col, y]) => {
      b.push(0, y, 0, 0, (deg * Math.PI) / 180, 0);
      b.loft([[-20, 0, 8, 5.5], [-8, 0, 10.5, 6.5], [10, 0, 10, 6], [20, -0.5, 5.5, 3.8]], col, { n: 4.5, ao: 0.4 });
      for (const x of [-10, 6]) b.box(x, 0, 0, 2.2, 13.6, 21.4, p.metal, { ink: 0 });
      for (const z of [-1.6, 0, 1.6]) b.cyl('x', 21.5, -1, z, 3.6, 0.9, 0.1, ACCENT.bone, { seg: 5 });
      b.pop();
    });
    b.box(-4, 17.5, 2, 10, 5, 9, PATCH[1], { bevel: 0.6, rot: [0, 0.3, 0.04] });
    b.windows([[1.2, 17.8, 0], [1.2, 17.8, 3.2]], 0.4, 1.8, 1.8, p.glass, FX.lights);
    b.box(14, 9.5, 9, 5, 4, 5, PATCH[1], { bevel: 0.4, rot: [0, 0.5, 0] }); b.cyl('y', -16, 8, -10, 4, 2, 2, ACCENT.wood, {}); b.box(-6, 22.5, -2, 3, 3, 3, ACCENT.wood, { bevel: 0.3, rot: [0, 0.3, 0] });
    b.cyl('y', 3, 12, -4, 6, 3.6, 3, p.metal, {}); b.cyl('y', 3, 15.2, -4, 0.5, 2.6, 2.6, p.glow, { emit: 1, ch: FX.pulse, ink: 0 }); b.halo(3, 16, -4, 12, p.glow, FX.pulse, 0.6);
    b.cyl('y', -10, 26, -6, 30, 1.2, 0.8, p.metal, { rot: [0.06, 0, 0.05] });
    b.cyl('y', -10.8, 38, -6.6, 4, 3.2, 2.6, ACCENT.wood, {});
    b.fin([[-11, 48], [-24, 45], [-11, 42]], -6.8, 0.5, p.stripe, { sway: 0.6 });
    for (const [x, y, z] of [[18, 4, 6], [-14, 9, 14], [-8, 14, -14], [12, 13, -10], [-20, 2, -4], [6, 20, 8]]) { b.ell(x, y, z, 1.3, 1.6, 1.3, ACCENT.warm, { emit: 1, ch: FX.lights, ink: 0 }); b.halo(x, y, z, 5, '#ffb347', FX.lights, 0.6); }
    // a broken ring of mismatched planks (1.6 pi of it, gap to the rear-starboard) and three crooked spokes
    for (let i = 0; i < 20; i++) { const a = -0.1 * Math.PI + (i + 0.5) * (1.6 * Math.PI / 20), r = 46 + ((i * 5) % 3 - 1) * 0.8; b.box(Math.cos(a) * r, 0.6 + (i % 2) * 0.4, Math.sin(a) * r, 10, 1, 7, [p.hullA, ACCENT.wood, PATCH[2], '#9a6a3e'][i % 4], { bevel: 0.25, rot: [0.03 * ((i % 3) - 1), -a + Math.PI / 2, 0] }); }
    for (const a of [0, 2.2, Math.PI]) b.box(Math.cos(a) * 32, 0, Math.sin(a) * 32, 24, 2, 3, p.metal, { bevel: 0.4, rot: [0, -a + 0.05, 0.04] });
    gunPads(b, p, p.hullB, PATCH[1]);
  },
};

export const NPC_MODELS = [
  ...['scout', 'fighter', 'bulwark', 'freighter'].flatMap((t) => ['men', 'plush', 'fantasy', 'pirates'].map((f) => `${t}_${f}`)),
  'turret', 'shieldgen', 'outpost',
];
