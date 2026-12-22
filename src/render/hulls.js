// Hull recipes (50 §6, appendix C) and the ship assembler. Coordinates: x forward, y up, z starboard, design units.
//
// Exports
//   HULL_RECIPES[modelId] = { builder, build(b, p, ctx), anim? }   the ten player hulls plus NPC_RECIPES (npchulls.js),
//                          merged. Named HULL_RECIPES so it never shadows the sim's HULLS (D29). builder 'faction' = the
//                          ship's faction palette (structures). anim = [{ node, kind, axis, rate, at }] for hull nodes 15-18.
//                          ctx = { gun, gunMk, gunGlow, faction, livery, lod, hi, tech, mark } (mark = the emblem layers or null).
//   PLAYER_HULLS, NPC_MODELS   model id lists in gallery order.
//   buildShip(modelId, opts) -> baked { body, glow, tris, verts, glowTris, R0, guns, model, lod, ms, missing }
//       opts = { livery, lod: 'play'|'close', tech, mk, emblem, crown, gizmos, mods }
//       tech: { gun, heavy, defense, drive }, each null, an item id, or { id, mk } (the sim's ship.tech works as is);
//             gun null or 'plasma' is the stock gun. mk = the mark used for bare ids (default 1).
//       livery: 'adv'|'men'|'plush'|'fantasy'|'pirates' (default: the hull's own). emblem: wear the livery's emblem
//             (default: any livery but 'adv'; the caller passes false for an unpledged crew). crown: the victory crown.
//       gizmos: anchor markers (gallery anchors=1). mods: a modules.js namespace to use instead of the imported one.
//       Also accepts the appendix C form buildShip(Bake, hullId, livery, lod, tech, mk, MOD, giz).
//       An id with no recipe bakes a magenta box (missing: true) instead of throwing.
//   statusKit(b, A), gizmos(b, A)   the status overlays every ship carries (3.12) and the anchors=1 markers.
//   BUILDER, LIVERY   re-exported from shipdata.js for code written against appendix C.
// The assembler draws the hull (with the livery emblem in each recipe's slots), then the tech through modules.js's
// fitTech (guns on nodes 1.., heavy 7, defense 9, drive 11, prow 14, socket caps on empty lines, the kegs' powder locker;
// the same frames techPivots reports to ShipView), then the crown and the status kit. Without fitTech (a sketch MOD) it
// fits the parts itself. Baking is not a hot path (1 to 15 ms): ShipCache calls it from its queue or behind a menu.
// The caller owns the returned geometries (disposeBaked from shipkit.js). dev/kit-check.mjs checks budgets and anchors.
import { Bake, FX, NODE, tint } from './shipkit.js';
import { BUILDER, LIVERY, EMBLEMS, PATCH, ACCENT, liveryFaction } from './shipdata.js';
import { ANCHORS, stationsOf } from '../sim/anchors.js';
import { NPC_RECIPES, NPC_MODELS } from './npchulls.js';
import * as MODULES from './modules.js';

export { BUILDER, LIVERY, NPC_MODELS };
const WARM = ACCENT.warm;
const LEAF = [[10, 0], [16, 6], [17, 14], [12, 23], [2, 30], [-12, 35], [-25, 36], [-21, 28], [-23, 22], [-18, 16], [-17, 0]];
// gold veins on a LEAF sail (midrib and three side veins), drawn in the sail's frame
function leafVeins(b, p, y = 0.85) {
  for (const pts of [[[4, 0.5], [-22, 34.5], [-23.4, 33.6], [2, 0.5]], [[-2, 9], [13, 14], [12.6, 15.2], [-3, 10.4]],
    [[-9, 18], [6, 25], [5.4, 26.1], [-9.8, 19.3]], [[-7, 15.5], [-18.5, 17], [-18.3, 18.2], [-7.6, 16.8]]]) b.plate(pts, y, 0.4, p.stripe, { ink: 0, bevel: 0.1 });
}

const PLAYER = {
  tricannon: {
    builder: 'adv',
    build(b, p, ctx) {
      // saucer: lower hull, rim band, painted dome, cream cap
      b.lathe('y', 0, 0, 0, [[0.01, -5.6], [12, -5.3], [21, -3.2], [25, -1.0]], p.hullB, { ao: 0.3 });
      b.lathe('y', 0, 0, 0, [[25, -1.0], [25.6, 0.1], [24.6, 1.2]], p.stripe, { ao: 0 });
      b.lathe('y', 0, 0, 0, [[24.6, 1.2], [20, 3.1], [12, 4.9], [0.01, 5.5]], p.paint, { ao: 0.12 });
      b.lathe('y', 0, 0, 0, [[10.5, 5.15], [9.5, 5.9], [0.01, 6.2]], p.hullA, { ao: 0, ink: 1 });
      // rim lights
      for (let i = 0; i < 9; i++) { const a = -2.2 + i * 0.55; b.box(Math.cos(a) * -25.3, 0.1, Math.sin(a) * 25.3, 1.2, 1.0, 1.8, WARM, { emit: 1, ch: FX.lights, ink: 0, rot: [0, a, 0] }); }
      // cockpit
      b.torus('y', 5, 5.6, 0, 7.4, 0.9, p.trim, { ink: 1 });
      b.ell(5, 6.2, 0, 7.2, 5.2, 6.6, p.glass, { gloss: 1, emit: 0.35, ch: FX.canopy });
      // stub wings, pods, tail fins, and the two fixed wing cannons: always live, glowing in the fitted gun's colour
      b.mirror(() => {
        b.plate([[7, 9], [20, 13], [19, 20.5], [5, 21.5], [-2, 16]], 1.0, 2.2, p.paint2, { bevel: 0.6 });
        b.plate([[16.5, 13.4], [20, 14], [19, 20.2], [15.8, 20.6]], 1.25, 0.5, p.stripe, { bevel: 0.1, ink: 0 });
        b.cyl('x', 13, 0.4, 15.5, 16, 2.6, 2.2, p.metal, {});
        b.plate([[-14, 5.5], [-26, 6.5], [-29.5, 13], [-22, 13]], 7.2, 1.3, p.paint2, { bevel: 0.4, rot: [0.5, 0, 0] });
        b.cyl('x', 23, 0.6, 15.5, 5.6, 1.5, 1.2, p.dark, {});
        b.cyl('x', 26, 0.6, 15.5, 0.9, 1.5, 1.5, ctx.gunGlow, { emit: 1, ch: FX.gun, ink: 0 }); b.halo(26.6, 0.6, 15.5, 3.4, ctx.gunGlow, FX.gun, 0.9);
        b.emblem(ctx.mark, 7.5, 1.15, 17, 5);
      });
      b.plinth(21, 4.6, 0, 3.2);
      // aft dome pod (the defense mount sits on it)
      b.ell(-15.5, 4.4, 0, 4.6, 3.4, 4.6, p.hullA, { ink: 2 });
      b.torus('y', -15.5, 4.6, 0, 4.4, 0.6, p.trim, { ink: 0 });
      b.engine(-27.5, 0.2, 0, 5.6, 7);
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + 0.5; b.box(Math.cos(a) * 14, 5.15 - Math.abs(Math.cos(a)) * 0.9, Math.sin(a) * 15, 7, 0.25, 0.5, tint(p.paint, 0.72), { ink: 0, rot: [0, -a, 0], ao: 0 }); }
    },
  },
  rustbucket: {
    builder: 'pirates',
    build(b, p, ctx) {
      b.loft([[-23, 0, 10, 5], [-10, 0, 13, 6], [8, 0.3, 12.5, 5.6], [20, 0, 8.5, 4.2], [27, -0.5, 4.5, 2.6]], p.hullA, { n: 4.5, ao: 0.4 });
      b.loft([[-12, 0.1, 13.3, 6.2], [-4, 0.2, 13.4, 6.2]], PATCH[2], { n: 4.5, ink: 0, ao: 0.4 });
      b.loft([[12, 0.2, 11.6, 5.4], [18, 0.1, 9.6, 4.7]], p.paint, { n: 4.5, ink: 0, ao: 0.4 });
      b.loft([[-21, 0, 10.86, 5.55], [-17, 0, 11.78, 5.86]], p.paint2, { n: 4.5, ink: 0, ao: 0.4 }); // livery band aft
      for (const z of [-3, -1, 1, 3]) b.cyl('x', 29, -1.2, z, 4.5, 1.1, 0.1, p.trim, { seg: 5 });
      // wheelhouse with a tilted roof in livery paint, amber windows and a crooked stovepipe
      b.box(3, 8.6, 3, 10, 5.6, 9, p.hullB, { bevel: 1 });
      b.push(3, 11.9, 3, 0.06, 0, 0.05);
      b.box(0, 0, 0, 11.6, 1, 10.6, p.paint, { bevel: 0.3 });
      b.emblem(ctx.mark, 0, 0.65, 0, 7);
      b.pop();
      b.windows([[8.1, 9.2, 0.4], [8.1, 9.2, 3], [8.1, 9.2, 5.6]], 0.4, 1.8, 1.8, p.glass, FX.canopy);
      b.cyl('y', -1, 14, 6, 6.5, 1.3, 1.0, p.dark, { rot: [0.14, 0, -0.1] });
      // teal outrigger to port, stub wing in livery paint2 (teal patch) to starboard
      b.loft([[-14, 0, 3, 3, -19], [-10, 0, 4.2, 3.6, -19], [4, 0, 4.2, 3.6, -19], [9, 0, 2, 2, -19]], PATCH[0], { n: 3.5 });
      b.box(-8, 0.5, -14, 3, 2, 8, p.metal, { bevel: 0.4 }); b.box(2, 0.5, -14, 3, 2, 8, p.metal, { bevel: 0.4 });
      b.plate([[7, 12], [3, 20.5], [-8, 21.5], [-10, 12]], 1.6, 1.6, p.paint2, { bevel: 0.4 });
      b.plate([[2, 13], [0, 19], [-5, 19.5], [-6, 13]], 1.85, 0.4, PATCH[0], { bevel: 0.1, ink: 0 });
      b.emblem(ctx.mark, -2, 1.9, 16.5, 5);
      b.engine(-26, 0.5, 3, 5.4, 6); b.engine(-24.5, -0.5, -7.5, 3.0, 4); b.engine(-15.5, 0, -19, 2.1, 3);
      // pennant on a leaning pole at the port quarter
      b.cyl('y', -20, 9.5, -7, 9, 0.6, 0.5, p.metal, { rot: [0, 0, 0.08] });
      b.fin([[-20.6, 14], [-27.5, 12.5], [-20.6, 10.8]], -7, 0.4, p.stripe, { sway: 0.5 });
      b.plinth(14, 5.4, 2, 3.2);
      b.cyl('y', -4, 5.1, -19, 3.2, 1.7, 1.7, ACCENT.wood, {}); b.box(2, 4.7, -19, 3.2, 2.4, 3.2, PATCH[1], { bevel: 0.3, rot: [0, 0.3, 0] }); // outrigger cargo
      b.rivets([[-16, 5.6, 6], [-16, 5.6, -6], [-6, 6.1, 9], [-6, 6.1, -9], [14, 5.5, 8], [14, 5.5, -8]], 0.5, tint(p.hullA, 1.25));
    },
  },
  men2: {
    builder: 'men',
    build(b, p, ctx) {
      b.loft([[-36, 0, 5, 4.5], [-24, 0, 8, 6.2], [-2, 0.5, 7.5, 5.8], [20, 0.2, 5, 4], [33, 0, 2.8, 2.4]], p.hullA, { n: 2.6, ao: 0.3, smooth: 3 });
      b.loft([[33, 0, 2.8, 2.4], [42, 0, 1.5, 1.3], [52, 0, 0.1, 0.1]], p.paint, { n: 2.6 });
      b.loft([[-30, 5.2, 2.2, 1], [-10, 6.0, 2.6, 0.9], [4, 5.9, 2.2, 0.8]], p.paint, { n: 3, ink: 0, ao: 0 });
      b.ell(15, 3.6, 0, 9.5, 2.9, 3.4, p.glass, { gloss: 1, emit: 0.35, ch: FX.canopy });
      b.mirror(() => {
        b.plate([[8, 6], [-6, 31], [-17, 31], [-21, 7]], 1.6, 1.6, p.hullA, { bevel: 0.5 });
        b.plate([[8, 6.2], [-6, 31], [-9.5, 31], [3, 6.2]], 1.9, 0.5, p.paint, { bevel: 0.1, ink: 0 });
        b.plate([[-15, 12], [-16.2, 28], [-18.2, 28], [-19, 12]], 1.9, 0.5, p.hullB, { bevel: 0.1, ink: 0 });
        b.loft([[-26, 0.8, 2.4, 2.4, 31], [-14, 0.8, 3, 3, 31], [-3, 0.8, 2.4, 2.4, 31], [6, 0.8, 0.2, 0.2, 31]], p.hullB, { n: 2.2 });
        b.loft([[-3, 0.8, 2.45, 2.45, 31], [6, 0.8, 0.2, 0.2, 31]], p.paint2, { n: 2.2, ink: 0 });
        b.engine(-27.5, 0.8, 31, 1.9, 3);
        b.engine(-38, 0, 3.7, 3.3, 5);
        b.plinth(-4, 2.6, 14, 3.4);
        b.fin([[-17, 3.6], [-24, 3.6], [-26.5, 7.6], [-22.5, 7.6]], 31, 0.7, p.paint, {});
        b.windows([0, 1, 2, 3].map((i) => [22 - i * 4.2, 2.2, 4.3]), 1.8, 0.9, 0.5);
        b.emblem(ctx.mark, -10, 1.75, 20, 8);
      });
      // the halo ring on four struts
      b.torus('x', -28, 0, 0, 13.5, 0.85, p.trim, { seg: 28 });
      for (const a of [0.8, 2.34, 3.94, 5.48]) b.box(-28, Math.sin(a) * 9.5, Math.cos(a) * 9.5, 1.2, 7.5, 0.8, p.trim, { rot: [-a + Math.PI / 2, 0, 0], ink: 0 });
      b.cyl('y', -19, 6.3, 0, 1.2, 3.6, 3.4, p.metal, { ink: 1 });
    },
  },
  plush2: {
    builder: 'plush',
    build(b, p, ctx) {
      b.ell(-2, 0, 0, 31, 13, 25, p.hullA, { ao: 0.42 });
      b.ell(-2, -3.5, 0, 31.6, 10, 25.6, p.hullB, { ink: 0, ao: 0.3 });
      b.ell(23, -0.5, 0, 12, 9, 14.5, p.paint, { ao: 0.3 });
      b.ell(31.5, 1.2, 0, 3.4, 2.6, 4.2, p.paint2, { gloss: 0.6 });
      b.mirror(() => {
        b.ell(18, 10.5, 17, 8.5, 4, 8.5, p.hullB, { rot: [0.35, 0, 0] });
        b.ell(18.6, 12.3, 17.8, 5.4, 2.4, 5.4, p.paint, { rot: [0.35, 0, 0], ink: 0, ao: 0 });
        b.ell(26.5, 6.4, 6.6, 3.7, 3.7, 3.7, p.glass, { gloss: 1 });
        b.ell(28.6, 1.5, 12, 3.2, 2.2, 3.2, '#ff9db5', { ink: 0, ao: 0 });
        // mitten arm with a lilac button
        b.loft([[-10, -1, 6, 6, 27.5], [-6, -1, 7, 6.6, 27.5], [10, -1, 7, 6.6, 27.5], [14, -1, 6, 6, 27.5], [17.5, -1, 3.4, 3.4, 27.5]], p.hullB, { n: 2 });
        b.ell(-11, -1, 27.5, 5.2, 5.6, 5.6, p.hullB, { ink: 2 });
        b.cyl('y', 9, 5.3, 27.5, 0.8, 2.2, 2.2, p.trim, { ink: 1 });
        b.ell(-27, 0, 12.5, 6, 6, 6, '#ffffff', {});
        b.engine(-32.5, 0, 12.5, 3.4, 3);
        b.plinth(4, 6.0, 27.5, 3.4);
        b.emblem(ctx.mark, -4.5, 5.75, 27.5, 6);
      });
      b.ell(-31, 0, 0, 7.5, 7.5, 7.5, '#ffffff', {});
      b.engine(-38.5, 0, 0, 4.2, 3.5);
      // the dashed seam down the back
      for (let i = 0; i < 14; i++) { const x = -27 + i * 3.6; const y = 13 * Math.sqrt(Math.max(0, 1 - ((x + 2) / 31) ** 2)); b.box(x, y + 0.1, 0, 2.0, 0.35, 0.7, p.paint2, { ink: 0, ao: 0, rot: [0, 0, -Math.atan2((x + 2) * 13 / 31, y * 31 / 13 + 0.01) * 0.8] }); }
      // heart patch (a livery with an emblem sews it on top)
      b.push(-13, 12.6, 0, 0, 0, -0.33);
      b.cyl('y', 0, 0, -2.1, 0.5, 2.9, 2.9, p.paint, { ink: 0, ao: 0 }); b.cyl('y', 0, 0, 2.1, 0.5, 2.9, 2.9, p.paint, { ink: 0, ao: 0 });
      b.plate([[1.2, -4.6], [1.2, 4.6], [-5.8, 0]], 0.25, 0.5, p.paint, { ink: 0, bevel: 0 });
      b.emblem(ctx.mark, -1, 0.45, 0, 10);
      b.pop();
    },
  },
  fantasy2: {
    builder: 'fantasy',
    build(b, p, ctx) {
      b.loft([[-37, 3.5, 2, 2.5], [-29, 1, 8, 5], [-10, 0, 11.5, 6], [10, 0, 11, 5.6], [27, 1, 6.5, 4.6], [37, 3, 2.4, 3]], p.hullA, { n: 3.2, ao: 0.4 });
      b.plate([[-29, -6], [-10, -9.5], [10, -9], [27, -4.5], [34, 0], [27, 4.5], [10, 9], [-10, 9.5], [-29, 6]], 5.6, 0.8, p.hullB, { ink: 0, bevel: 0.1 });
      b.mirror(() => {
        b.loft([[-30, 5.4, 0.7, 0.7, 7.6], [-10, 5.8, 0.7, 0.7, 11.2], [10, 5.6, 0.7, 0.7, 10.6], [28, 5.6, 0.7, 0.7, 6], [36.5, 6, 0.6, 0.6, 1.6]], p.trim, { n: 2, ink: 0, seg: 6 });
        // elven leaf sail-wing
        b.push(0, 5.5, 10.5, -0.26, 0, 0);
        b.plate(LEAF, 0.6, 1.2, p.paint, { bevel: 0.45 });
        leafVeins(b, p);
        b.emblem(ctx.mark, -6, 0.9, 18, 10);
        b.pop();
        // dwarven round shields on the gunwale
        for (const [x, c] of [[-33, p.paint2], [-1, p.metal], [29, p.paint2]]) { b.cyl('z', x, 2.6, 11.9 - Math.abs(x) * 0.07, 1.1, 3.5, 3.5, c, {}); b.ell(x, 2.6, 12.6 - Math.abs(x) * 0.07, 1.3, 1.3, 0.9, p.trim, { ink: 0 }); }
        b.cyl('x', 33, 1.6, 5.6, 10, 1.5, 0.2, ACCENT.bone, { rot: [0, -0.22, 0.2] }); // orcish tusk
        b.engine(-36, -0.4, 5, 3.6, 5);
        b.cyl('y', -3, 7.6, 17, 4.4, 3.9, 3.4, p.hullB, {}); // fighting top
      });
      // prow curl, mast with an elf-light lantern and a pennant, sea chest, plank seams
      b.loft([[36, 3, 2.2, 2.6], [39, 7, 1.6, 1.6], [39.5, 11, 1.2, 1.2]], p.hullA, { n: 2 });
      b.torus('z', 37.2, 12.6, 0, 2.6, 0.95, p.trim, {});
      b.cyl('y', 2, 15, 0, 20, 1.2, 0.9, p.hullB, {});
      b.ell(2, 26, 0, 2.2, 2.6, 2.2, p.glass, { emit: 1, ch: FX.lights });
      b.halo(2, 26, 0, 7, p.glass, FX.lights, 0.6);
      b.fin([[1, 22.5], [-9, 21], [1, 19.5]], 0, 0.5, p.paint, { sway: 0.5 });
      b.box(-23, 6.9, 0, 5, 2.6, 3.6, p.hullA, { bevel: 0.5 }); b.box(-23, 7.0, 0, 1.2, 2.7, 3.7, p.trim, { ink: 0 });
      for (const z of [-3.2, 0, 3.2]) b.box(-4, 6.05, z, 44, 0.2, 0.35, p.dark, { ink: 0, ao: 0 });
    },
  },
  pirates2: {
    builder: 'pirates',
    build(b, p, ctx) {
      b.loft([[-33, 0, 10.5, 5.6], [-14, 0, 14, 6.8], [6, 0, 13, 6.4], [20, 0, 16.5, 6], [31, 0, 15.5, 5.2], [37, -0.6, 9.5, 3.6]], p.hullA, { n: 4.5, ao: 0.4 });
      // slate cheek plate with a saw-tooth trailing edge, and bone teeth
      b.plate([[14, -17.5], [33, -16.5], [38, -9], [38, 9], [33, 16.5], [14, 17.5], [17, 12], [13, 8], [17, 3], [13, -2], [17, -7], [13, -12]], 6.9, 1.3, p.hullB, { bevel: 0.4 });
      b.emblem(ctx.mark, 26, 7.0, -9, 8);
      for (const z of [-8, -4, 0, 4, 8]) b.cyl('x', 39.5, -1.2, z, 5.5, 1.7, 0.15, p.trim, { seg: 5 });
      // livery hoop bands, and patch plates at odd angles (two in livery paint, one bare steel)
      b.loft([[-1, 0, 13.75, 6.94], [5, 0, 13.45, 6.82]], p.paint, { n: 4.5, ink: 0, ao: 0.4 });
      b.loft([[-32, 0, 11.1, 6.0], [-28, 0, 11.75, 6.25]], p.paint2, { n: 4.5, ink: 0, ao: 0.4 });
      b.box(-20, 6.35, 9, 9, 0.5, 6, p.paint2, { ink: 0, rot: [0, 0.2, 0] });
      b.box(-22, 5.75, -6, 8, 0.5, 6, p.paint, { ink: 0, rot: [0, -0.15, 0] });
      b.box(8, 6.45, -8, 6, 0.5, 5, PATCH[2], { ink: 0, rot: [0, 0.1, 0] });
      // bridge shoved to port: roof in livery paint, amber windows, crooked mast with a crow's nest and a black flag
      b.box(-6, 10.5, -5, 12, 7.5, 10, p.hullB, { bevel: 1.2 });
      b.push(-6, 14.7, -5, 0, 0, 0.05);
      b.box(0, 0, 0, 13.5, 1.2, 11.5, p.paint, { bevel: 0.4 });
      b.emblem(ctx.mark, 0, 0.75, 0, 8);
      b.pop();
      b.windows([[0.1, 11.4, -8], [0.1, 11.4, -5], [0.1, 11.4, -2]], 0.4, 2.0, 2.0, p.glass, FX.canopy);
      b.windows([[-9.5, 11.4, 0.1], [-6, 11.4, 0.1], [-2.5, 11.4, 0.1]], 2.0, 2.0, 0.4, p.glass, FX.canopy);
      b.cyl('y', -10, 21, -8, 14, 0.9, 0.7, p.metal, { rot: [0.1, 0, 0.06] });
      b.cyl('y', -10.6, 24, -8.9, 2, 2.2, 1.8, p.hullA, {});
      b.fin([[-11, 30], [-20, 27.5], [-11, 25.5]], -9.4, 0.5, p.stripe, { sway: 0.5 });
      // nacelles: a huge teal one to starboard, a small mustard one to port
      b.loft([[-33, 0, 6, 6, 21], [-26, 0, 7.4, 7.4, 21], [-6, 0, 7.4, 7.4, 21], [0, 0, 5, 5, 21], [3, 0, 2.5, 2.5, 21]], PATCH[0], { n: 3 });
      b.box(-14, 0, 13.5, 6, 3, 6, p.metal, { bevel: 0.6 }); b.box(-26, 0, 13.5, 5, 3, 6, p.metal, { bevel: 0.6 });
      b.loft([[-26, 0, 7.8, 7.8, 21], [-20, 0, 7.8, 7.8, 21]], p.paint, { n: 3, ink: 0 }); // livery bands on the nacelles
      b.loft([[-24, 0, 5.2, 5.2, -17.5], [-20, 0, 5.2, 5.2, -17.5]], p.paint, { n: 3, ink: 0 });
      b.engine(-36, 0, 21, 5.6, 5);
      b.loft([[-31, 0, 4, 4, -17.5], [-24, 0, 4.8, 4.8, -17.5], [-13, 0, 4.8, 4.8, -17.5], [-9, 0, 2.6, 2.6, -17.5]], PATCH[1], { n: 3 });
      b.box(-20, 0, -13, 5, 2.6, 5, p.metal, { bevel: 0.5 });
      b.engine(-33.5, 0, -17.5, 3.6, 4);
      b.engine(-36.5, 0, 0, 4.6, 5);
      // crane arm with a hook over the port bow, stovepipe, deck cargo
      b.box(12, 9, -15, 14, 1.6, 1.6, p.metal, { rot: [0, 0.5, 0.25] });
      b.torus('x', 18.5, 10.2, -19.4, 2.2, 0.6, p.trim, { arc: Math.PI * 1.3 });
      b.cyl('y', -9.5, 17, -1.5, 5, 1.2, 1.0, p.dark, { rot: [0.12, 0, -0.1] });
      b.plinth(27, 6.9, 5, 3.3); b.plinth(-14, 7.6, 21, 3.3);
      b.box(18, 8.0, -9, 5, 3, 5, p.paint2, { bevel: 0.4, rot: [0, 0.4, 0] }); b.cyl('y', -22, 7.9, 6, 3.4, 1.8, 1.8, ACCENT.wood, {});
      b.rivets([[-28, 6.2, 4], [-28, 6.2, -4], [0, 6.5, 10], [0, 6.5, -10], [-14, 6.9, -2], [20, 6.1, 12]], 0.6, tint(p.hullA, 1.25));
    },
  },
  men3: {
    builder: 'men',
    build(b, p, ctx) {
      b.loft([[-64, 0, 9, 8], [-46, 0, 13.5, 10.5], [-10, 1, 14.5, 11], [24, 0.5, 10, 8.4], [54, 0, 5.2, 4.6]], p.hullA, { n: 2.8, ao: 0.35 });
      b.loft([[54, 0, 5.2, 4.6], [76, 0, 2.2, 2], [92, 0, 0.1, 0.1]], p.paint, { n: 2.8 });
      b.loft([[-58, 8.4, 3.4, 1.2], [-20, 11, 4, 1.2], [20, 8.6, 3.2, 1], [50, 4.6, 2, 0.8]], p.paint, { n: 3, ink: 0, ao: 0 });
      b.ell(44, 4.4, 0, 9, 2.8, 4, p.glass, { gloss: 1, emit: 0.35, ch: FX.canopy });
      // the ring: white torus, painted upper face, inner light band
      b.torus('y', -8, 0, 0, 44, 3.8, p.hullA, { seg: 48 });
      b.torus('y', -8, 0.9, 0, 44, 3.2, p.paint, { seg: 48, ink: 0 });
      b.torus('y', -8, 1.2, 0, 40.9, 0.7, p.glow, { seg: 48, ink: 0, emit: 1, ch: FX.lights });
      b.mirror(() => {
        b.plate([[2, 12], [-1, 41], [-15, 41], [-22, 12]], 2.2, 2.2, p.hullA, { bevel: 0.6 });
        b.plate([[-4, 15], [-5.5, 38], [-12, 38], [-16, 15]], 2.5, 0.5, p.hullB, { bevel: 0.1, ink: 0 });
        b.emblem(ctx.mark, -8, 2.65, 27, 13);
        b.box(22, 0.5, 17, 2.4, 2, 20, p.trim, { rot: [0, 0.55, 0], bevel: 0.5 });
        b.box(-42, 0.5, 18, 2.4, 2, 20, p.trim, { rot: [0, -0.5, 0], bevel: 0.5 });
        for (const [x, z] of [[20.3, 33.7], [-36.3, 33.7]]) b.plinth(x, 4.6, z, 4.8);
        b.engine(-66, 0, 9.5, 5, 6);
        b.windows([0, 1, 2, 3, 4, 5, 6].map((i) => [30 - i * 6, 4.5, 9.4 + (i > 3 ? 1.5 : 0) + (i > 1 ? 1.2 : 0)]), 2.6, 1.3, 0.6);
      });
      b.engine(-69, 0, 0, 6.6, 7);
      // command spire with a glowing crown ring
      b.box(-10, 15, 0, 15, 9, 12, p.hullA, { bevel: 1.6 });
      b.box(-10, 23, 0, 9.5, 8, 8, p.hullB, { bevel: 1.2 });
      b.box(-5.2, 23.5, 0, 0.5, 3, 6, p.glass, { emit: 1, ch: FX.canopy, ink: 0 });
      b.cyl('y', -10, 33, 0, 13, 1.1, 0.3, p.trim, {});
      b.torus('y', -10, 30, 0, 5.2, 0.8, p.glow, { emit: 1, ch: FX.lights, ink: 1 });
      b.halo(-10, 30, 0, 14, p.glow, FX.lights, 0.5);
      b.ell(36, 8.0, 0, 3.4, 1.7, 3.0, p.hullB, {}); b.ell(-32, 11.2, 0, 4, 2, 3.6, p.hullB, {}); // sensor blisters
    },
  },
  plush3: {
    builder: 'plush',
    build(b, p, ctx) {
      b.ell(-8, 0, 0, 40, 20, 38, p.hullA, { ao: 0.45 });
      b.ell(-8, -5, 0, 40.8, 16, 38.8, p.hullB, { ink: 0, ao: 0.3 });
      b.ell(30, 5, 0, 18, 17, 19, p.hullA, { ao: 0.35 });
      b.ell(44, 1, 0, 8.5, 7, 10.5, '#fffaf0', {});
      b.ell(51.5, 2.6, 0, 3.2, 2.6, 4, p.paint2, { gloss: 0.6 });
      b.mirror(() => {
        b.ell(33, 19, 15, 9.5, 4.5, 9.5, p.hullB, { rot: [0.4, 0, 0] });
        b.ell(33.6, 21, 15.8, 6, 2.6, 6, p.paint, { rot: [0.4, 0, 0], ink: 0, ao: 0 });
        b.ell(42.5, 10.5, 8, 4.6, 4.6, 4.6, p.glass, { gloss: 1 });
        b.ell(43, 2, 15, 4, 2.6, 4, '#ff9db5', { ink: 0, ao: 0 });
        // the hug: fat links curving forward into a pair of paws
        const pts = [[0, 38, 10.5], [20, 49, 9.6], [42, 50, 9.2], [58, 40, 9]];
        for (let i = 0; i < pts.length; i++) b.ell(pts[i][0], 0, pts[i][1], pts[i][2] * 1.25, pts[i][2], pts[i][2] * 1.2, i % 2 ? p.hullB : p.hullA, { rot: [0, -[0.5, 0.1, -0.35, -0.9][i], 0] });
        b.emblem(ctx.mark, 0, 10.6, 38, 11);
        b.ell(65, 0, 29, 11, 9.6, 11.5, p.paint, {});
        b.cyl('y', 66, 9.3, 28, 0.8, 4.4, 4.4, '#ffd9ea', { ink: 0 });
        for (const [dx, dz] of [[6, -3], [7.5, 2], [5, 6.5]]) b.cyl('y', 66 + dx - 3, 8.6, 28 + dz, 0.8, 1.9, 1.9, '#ffd9ea', { ink: 0 });
        b.ell(-44, 0, 21, 9, 9, 9, '#ffffff', {});
        b.engine(-52.5, 0, 21, 5.2, 4);
        b.plinth(22, 9.4, 50, 4.8); b.plinth(44, 9.2, 50, 4.8);
      });
      b.ell(-52, 0, 0, 11.5, 11.5, 11.5, '#ffffff', {});
      b.engine(-63, 0, 0, 6.4, 5);
      // the heart reactor window: it beats on the pulse channel
      b.push(-18, 19.6, 0, 0, 0, -0.18);
      b.cyl('y', 0, 0, -4.2, 0.8, 5.8, 5.8, '#ff9be0', { emit: 1, ch: FX.pulse, ink: 1 }); b.cyl('y', 0, 0, 4.2, 0.8, 5.8, 5.8, '#ff9be0', { emit: 1, ch: FX.pulse, ink: 1 });
      b.plate([[2.4, -9.2], [2.4, 9.2], [-11.6, 0]], 0.4, 0.8, '#ff9be0', { emit: 1, ch: FX.pulse, ink: 1, bevel: 0 });
      b.pop();
      b.halo(-20, 21, 0, 22, '#ff7ac8', FX.pulse, 0.45);
      for (let i = 0; i < 9; i++) { const x = -44 + i * 4.2 + (i > 3 ? 26 : 0); if (x > -30 && x < -4) continue; const y = 20 * Math.sqrt(Math.max(0, 1 - ((x + 8) / 40) ** 2)); b.box(x, y + 0.1, 0, 2.6, 0.4, 0.9, p.paint2, { ink: 0, ao: 0 }); }
    },
  },
  fantasy3: {
    builder: 'fantasy',
    build(b, p, ctx) {
      const { rock: ROCK, rock2: ROCK2, stone: STONE } = ACCENT;
      b.loft([[-62, 0, 22, 9], [-38, 0, 30, 11], [0, 0, 30, 11], [30, 0, 22, 9.5], [54, 0, 10, 6.5], [68, 0.5, 4, 4.5]], p.hullB, { n: 4.5, ao: 0.4 });
      b.plate([[-60, -20], [-38, -27.5], [0, -27.5], [30, -19.5], [53, -8], [64, 0], [53, 8], [30, 19.5], [0, 27.5], [-38, 27.5], [-60, 20]], 11.5, 0.9, p.hullA, { ink: 0, bevel: 0.1 });
      for (const [x, hw, hh] of [[-46, 28, 10.4], [-14, 30.4, 11.3], [24, 24.5, 10]]) b.box(x, 0, 0, 2.6, hh * 2 + 0.7, hw * 2 + 0.7, p.metal, { bevel: 0.8, ink: 0 });
      // the mountain with a snow cap and a gold crown; two sub-peaks
      b.cyl('y', -8, 27.5, 0, 34, 24, 1.2, ROCK, { seg: 7, ao: 0.35 });
      b.cyl('y', -8, 39.2, 0, 11.6, 8.6, 0.8, ACCENT.snow, { seg: 7, ao: 0 });
      b.cyl('y', -30, 20, 11, 18, 13, 1, ROCK2, { seg: 6, rot: [0, 0.4, 0] });
      b.cyl('y', 10, 18.5, -12, 15, 12, 1, ROCK2, { seg: 6, rot: [0, 0.9, 0] });
      b.torus('y', -8, 36.6, 0, 7.4, 1.2, p.trim, {});
      for (let i = 0; i < 5; i++) { const a = i * 1.2566; b.cyl('y', -8 + Math.cos(a) * 7.4, 39.4, Math.sin(a) * 7.4, 4.6, 1.3, 0.1, p.trim, { seg: 5, ink: 1 }); }
      // the keep: gatehouse with merlons and a forge-glow gate (the helm)
      b.box(17, 16.5, 0, 8, 11, 13, STONE, { bevel: 0.8 });
      for (const z of [-5.2, -2.6, 0, 2.6, 5.2]) b.box(20.2, 22.8, z, 1.6, 1.8, 1.6, STONE, { ink: 0 });
      b.box(21.2, 14.6, 0, 0.6, 6.4, 5, '#ff8a3d', { emit: 1, ch: FX.canopy, ink: 0 });
      b.halo(23, 14.6, 0, 9, '#ff8a3d', FX.lights, 0.5);
      b.mirror(() => {
        b.cyl('y', 9, 21, 17, 20, 5, 5, STONE, {});
        b.cyl('y', 9, 35.5, 17, 9, 6.4, 0.3, p.paint2, {});
        for (const [x0, z0, k, aft] of [[-30, 28.5, 1.1, true], [24, 23, 0.82, false]]) {
          b.push(x0, 9.5, z0, -0.26, 0, 0, k);
          b.plate(LEAF, 0.6, 1.3, p.paint, { bevel: 0.45 });
          leafVeins(b, p);
          if (aft) b.emblem(ctx.mark, -6, 0.9, 18, 11);
          b.pop();
        }
        b.cyl('x', 61, 2, 8.5, 16, 2.6, 0.2, ACCENT.bone, { rot: [0, -0.2, 0.22] }); // great tusk
        for (const [x, z] of [[-56, 24.8], [-45, 28.7], [36, 20.3], [46, 14.3]]) { b.cyl('z', x, 3, z, 1.5, 5, 5, x % 4 ? p.paint2 : p.metal, {}); b.ell(x, 3, z + 0.9, 1.8, 1.8, 1.1, p.trim, { ink: 0 }); }
        for (let i = 0; i < 6; i++) b.cyl('y', -56 + i * 7.5 + (i > 2 ? 44 : 0), 13, (i > 2 ? 21.5 - (i - 3) * 4.2 : 25 + i * 1.2), 4, 1.1, 0.1, ACCENT.bone, { seg: 5, ink: 1 });
        b.cyl('y', -48, 16, 8, 10, 2.3, 2.0, p.metal, {}); // forge chimney
        b.cyl('y', -48, 21.1, 8, 0.4, 1.7, 1.7, '#ff8a3d', { emit: 1, ch: FX.lights, ink: 0 });
        b.engine(-66, 0, 8, 7, 7); b.engine(-64, 0, 22, 5, 5);
        b.plinth(28, 10.4, 12, 4.8); b.plinth(-14, 11.8, 25.5, 4.8);
        b.cyl('y', -52, 12, 17, 4, 2.4, 2.4, p.hullA, {}); b.cyl('y', -52, 12, 17, 1, 2.55, 2.55, p.metal, { ink: 0 }); // ale barrel
      });
      b.cyl('y', -42, 17.5, 0, 13, 2.7, 2.3, p.metal, {});
      b.cyl('y', -42, 24.1, 0, 0.4, 2.0, 2.0, '#ff8a3d', { emit: 1, ch: FX.lights, ink: 0 });
      b.halo(-42, 25, 0, 8, '#ff8a3d', FX.pulse, 0.5);
    },
  },
  pirates3: {
    builder: 'pirates',
    build(b, p, ctx) {
      b.loft([[-58, 2, 9, 7], [-50, 2, 16, 10.5], [-34, 2, 24, 14], [-10, 1, 27, 14], [8, 0, 22, 11], [18, 0, 15, 8]], p.hullA, { n: 2.6, ao: 0.4, smooth: 3 });
      b.loft([[-42, 2, 21.2, 12.7], [-36, 2, 23.6, 14.0], [-30, 2, 25.4, 14.6]], PATCH[0], { n: 2.6, ink: 0, ao: 0.4 });
      b.loft([[-6, 0.8, 27.3, 14.2], [0, 0.5, 25.9, 13.4], [5, 0.2, 24.2, 12.3]], p.paint, { n: 2.6, ink: 0, ao: 0.4 }); // livery hoop
      b.loft([[-54, 2, 13.4, 9.2], [-50, 2, 16.5, 10.9]], PATCH[2], { n: 2.6, ink: 0, ao: 0.4 });
      b.emblem(ctx.mark, -8, 15.4, 0, 12);
      // beak
      b.cyl('x', 25, 2.2, 0, 13, 6.2, 0.3, p.trim, { seg: 6, rot: [0, 0, -0.12] });
      b.cyl('x', 22.5, -4, 0, 9, 4.6, 0.3, p.trim, { seg: 6, rot: [0, 0, 0.2] });
      // a wrecked ship's cabin for a bridge, a tall crooked mast and a big black flag
      b.box(-22, 19.5, 0, 13, 8, 11, p.hullB, { bevel: 1.2 });
      b.box(-22, 24, 0, 14.5, 1.3, 12.5, p.paint, { bevel: 0.4, rot: [0.05, 0, 0.05] });
      b.windows([[-15.4, 20.5, -3.2], [-15.4, 20.5, 0], [-15.4, 20.5, 3.2]], 0.4, 2.4, 2.2, p.glass, FX.canopy);
      b.cyl('y', -27, 34, -3, 20, 1.2, 0.8, p.metal, { rot: [0.08, 0, 0.07] });
      b.cyl('y', -28, 38, -3.6, 2.4, 2.8, 2.3, p.hullA, {});
      b.fin([[-29, 45.5], [-45, 41.5], [-29, 37.5]], -4.2, 0.6, p.stripe, { sway: 0.6 });
      b.mirror(() => {
        b.plate([[-30, 22], [-40, 42], [-47, 37], [-50, 44], [-58, 34], [-53, 27], [-60, 14], [-50, 10]], 4, 2.2, p.paint2, { bevel: 0.6 }); // tail fin
        b.emblem(ctx.mark, -46, 4.2, 26, 10);
        // lamp eyes under angry iron brows
        b.ell(8, 5, 18.5, 7, 7, 7, '#ffb347', { emit: 1, ch: FX.lights });
        b.box(6.5, 11.2, 18.5, 12, 2.4, 5, p.metal, { bevel: 0.8, rot: [0.45, 0.3, -0.2] });
        b.ell(13.2, 5, 22, 2.6, 5.4, 2.6, p.dark, { ink: 0, rot: [0, -0.7, 0] });
        b.halo(11, 6, 21, 14, '#ffb347', FX.lights, 0.4);
        const arms = [
          [[14, 6], [30, 7], [44, 9], [58, 8], [70, 5]],
          [[13, 13], [28, 20], [42, 28], [56, 30], [67, 25]],
          [[10, 19], [22, 34], [36, 45], [50, 48], [61, 42]],
        ];
        arms.forEach((path, ai) => {
          for (let i = 0; i < path.length - 1; i++) {
            const [x0, z0] = path[i], [x1, z1] = path[i + 1];
            const len = Math.hypot(x1 - x0, z1 - z0) + 1.5, w = [8.6, 7.4, 6.2, 5][i] * (ai === 0 ? 0.85 : 1);
            const col = [p.hullA, p.hullB, p.paint2, p.hullA][i];
            b.box((x0 + x1) / 2, -0.5, (z0 + z1) / 2, len, w * 0.8, w, col, { bevel: 1.2, rot: [0, -Math.atan2(z1 - z0, x1 - x0), 0], sway: i >= 2 ? (i - 1) * 0.35 : 0, ink: i ? 2 : 1 });
            if (i > 0) b.ell(x0, -0.5, z0, w * 0.62, w * 0.5, w * 0.62, p.metal, { ink: 0, sway: i >= 2 ? (i - 1) * 0.3 : 0 });
          }
          const [tx, tz] = path[path.length - 1];
          if (ai === 2) b.ell(tx, -0.5, tz, 5.4, 4.6, 5.4, p.metal, { sway: 0.9 });
          else b.cyl('x', tx + 3, -0.5, tz - 0.6, 8, 2.4, 0.2, p.trim, { seg: 5, sway: 0.9, rot: [0, 0.3, 0] });
        });
        b.engine(-54.5, -1, 13, 5, 5);
        b.plinth(36, 4.6, 45, 4.6); b.plinth(42, 4.2, 28, 4.6);
        b.cyl('y', -8, 14.4, 12, 1.2, 3.4, 3.1, p.metal, { ink: 1 }); // riveted hatch
        b.rivets([[-8, 15.1, 15], [-8, 15.1, 9], [-11, 15.1, 12], [-5, 15.1, 12]], 0.5, tint(p.metal, 1.5));
      });
      b.engine(-62, 1.5, 0, 6.2, 6);
    },
  },
};

export const PLAYER_HULLS = ['tricannon', 'rustbucket', 'men2', 'plush2', 'fantasy2', 'pirates2', 'men3', 'plush3', 'fantasy3', 'pirates3'];
export const HULL_RECIPES = { ...PLAYER, ...NPC_RECIPES };

// ---------------------------------------------------------------- the assembler
// anchors=1 markers: yellow heavy, purple defense, orange stern, cyan flank, red drive, white prow
export function gizmos(b, A) {
  const m = A.m;
  b.node(0);
  b.box(A.heavy[0], A.heavy[1] + 1.5 * m, A.heavy[2], 9 * m, 3 * m, 6 * m, '#ffe14a', { bevel: 0.5 });
  b.cyl('y', A.defense[0], A.defense[1] + 4 * m, A.defense[2], 8 * m, 3.2 * m, 2.8 * m, '#b46bff', {});
  b.box(A.stern[0], A.stern[1] + 2 * m, A.stern[2], 7 * m, 4 * m, 7 * m, '#ff8a2a', { bevel: 0.5 });
  for (const f of A.flank) { b.push(f[0], f[1], f[2], 0, Math.atan2(f[3], f[4]), 0, m); b.box(0, 0, 0.8, 7, 4.6, 1.5, '#35e0e0', { bevel: 0.3 }); b.pop(); }
  for (const d of A.drive) b.cyl('x', d[0], d[1], d[2], 9 * m, 2.4 * m, 2.4 * m, '#ff3b6b', {});
  if (A.prow) b.cyl('x', A.prow[0] + 3, A.prow[1], A.prow[2], 6, Math.max(A.prow[3], A.prow[4]), 0.2, '#ffffff', { seg: 6 });
}
// Status overlays baked into every glow mesh (3.12), culled until their channel is raised.
export function statusKit(b, A) {
  const R = A.R0, d = A.dome;
  b.node(0).shell3(0, d[1] * 0.15, 0, d[0] * 0.92, d[1] * 0.9, d[2] * 0.92, '#ff9be8', FX.bubbled, 0.75); // bubbled: soap bubble
  b.node(NODE.spin); // stun: three stars circling overhead
  for (let i = 0; i < 3; i++) { const a = i * 2.094; b.halo(Math.cos(a) * R * 0.7, d[1] + 4, Math.sin(a) * R * 0.7, R * 0.2, '#fff27a', FX.stun, 1, 5); }
  b.node(0);
  for (const s of (A.smoke || [[0, d[1] * 0.4, 0]])) b.flame(s[0], s[1], s[2], R * 0.09, R * 0.45, '#ff8a3d', FX.burn, [0, 1, 0]); // burn: flame tufts
  for (const sx of [-0.35, 0.3]) b.halo(R * sx, d[1] + 3, R * 0.25 * Math.sign(sx), R * 0.2, '#8dffb0', FX.jam, 0.9, 4); // jammed: static sparkles
}
// Powder locker on the heavy anchor when kegs ride the stern (8.2), module units; used if modules.js has none of its own.
function powderLocker(b, p, mk) {
  const band = mk === 3 ? ACCENT.gold : '#5b616e';
  b.box(0, 1.3, 0, 5, 2.6, 3.6, ACCENT.wood, { bevel: 0.4 });
  for (const x of [-1.4, 1.4]) b.box(x, 1.3, 0, 0.5, 2.7, 3.7, band, { ink: 0 });
  for (const a of [0.62, -0.62]) b.box(0, 2.66, 0, 3.6, 0.12, 0.45, '#ff5a4a', { ink: 0, ao: 0, rot: [0, a, 0] });
  b.torus('y', 1.6, 2.8, 1.1, 1.1, 0.25, ACCENT.bone, { ink: 0 });
  b.halo(1.6, 3.2, 1.1, 1.5, ACCENT.socket, FX.heavy, 0.9);
}
// Stock plasma turret drawn when modules.js offers no gun recipe (keeps every hull armed in a partial checkout).
function fallbackGun(b, p) {
  b.cyl('y', 0, 0.5, 0, 1.0, 3.0, 2.7, p.metal, {});
  b.ell(0, 1.2, 0, 2.6, 2.0, 2.6, p.hullA, {});
  for (const s of [-1, 1]) { b.cyl('x', 4.2, 1.6, s, 6.5, 0.75, 0.6, p.dark, {}); b.cyl('x', 7.3, 1.6, s, 0.9, 0.95, 0.95, '#59f0ff', { emit: 1, ch: FX.gun, ink: 0 }); }
  b.halo(7.8, 1.6, 0, 3.2, '#59f0ff', FX.gun, 0.9);
}
const GUN_GLOW = { plasma: '#59f0ff', disint: '#ff4df0', bubble: '#8ff3ff', storm: '#8fd0ff', scrap: '#ffb86b' };
const HEAVY_CAP = [4.2, 4.4, 7];
const LINES = ['gun', 'heavy', 'defense', 'drive'];
const clampMk = (n) => Math.max(1, Math.min(3, Math.round(Number(n) || 1)));
function normTech(tech, mk) {
  const out = {};
  for (const line of LINES) {
    const t = tech && tech[line];
    out[line] = !t ? null : typeof t === 'string' ? { id: t, mk: clampMk(mk) } : t.id ? { id: t.id, mk: clampMk(t.mk ?? mk) } : null;
  }
  if (!out.gun || out.gun.id === 'plasma') out.gun = { id: 'plasma', mk: 1 };
  return out;
}
const now = () => (globalThis.performance ? globalThis.performance.now() : 0);

export function buildShip(...args) {
  let id, o;
  if (typeof args[0] === 'function') { // appendix C form: (Bake, hullId, livery, lod, tech, mk, MOD, giz)
    const [, h, livery, lod, tech, mk, mods, giz] = args;
    id = h; o = { livery, lod, tech, mk, mods, gizmos: giz };
  } else if (args[0] && typeof args[0] === 'object') { o = args[0]; id = o.model || o.hull || o.id; } else { id = args[0]; o = args[1] || {}; }
  const t0 = now();
  const lod = o.lod === 'close' ? 'close' : 'play';
  const R = HULL_RECIPES[id], A = ANCHORS[id];
  if (!R || !A) { // nobody built this one yet: a magenta box of the default radius
    const b = new Bake(lod, { metal: '#4a546e', trim: '#ff8ad8', glow: '#ff3bd6' });
    b.box(0, 0, 0, 30, 12, 30, '#ff3bd6', { bevel: 2 });
    const out = b.finish();
    return Object.assign(out, { R0: 20, guns: [], model: id, lod, missing: true, ms: now() - t0 });
  }
  const mods = o.mods || MODULES;
  const livery = LIVERY[o.livery] ? o.livery : R.builder === 'faction' ? 'men' : R.builder;
  const faction = liveryFaction(livery);
  const p = { ...BUILDER[R.builder === 'faction' ? faction : R.builder], ...LIVERY[livery] };
  const b = new Bake(lod, p);
  const T = normTech(o.tech, o.mk ?? 1);
  const emblemOn = o.emblem ?? livery !== 'adv';
  const gunGlow = (mods.GUN_GLOW && mods.GUN_GLOW[T.gun.id]) || GUN_GLOW[T.gun.id] || GUN_GLOW.plasma;
  const ctx = { gun: T.gun.id, gunMk: T.gun.mk, gunGlow, faction, livery, lod, hi: b.hi, tech: T, mark: emblemOn ? EMBLEMS[livery] : null };
  b.node(0); R.build(b, p, ctx); b.node(0);
  // tech at the hardpoints: modules.js's fitTech (the same frames its techPivots reports to ShipView), else the loop below
  if (typeof mods.fitTech === 'function') mods.fitTech(b, p, A, T, { caps: true });
  else fitLoop(b, p, A, T, mods);
  b.node(0);
  if (o.gizmos && A.heavy) gizmos(b, A);
  if (o.crown) { // the victory crown: a gold ring with five spikes, 0.25 R0 above the helm
    const h = stationsOf(id).helm || [0, 0], y = A.dome[1] * 0.75 + 0.25 * A.R0, r = 0.1 * A.R0;
    b.torus('y', h[0], y, h[1], r, r * 0.22, ACCENT.gold, { gloss: 1 });
    for (let i = 0; i < 5; i++) { const a = i * 1.2566; b.cyl('y', h[0] + Math.cos(a) * r, y + r * 0.55, h[1] + Math.sin(a) * r, r * 1.1, r * 0.3, 0.05, ACCENT.gold, { seg: 5, gloss: 1 }); }
  }
  statusKit(b, A);
  const out = b.finish();
  return Object.assign(out, { R0: A.R0, guns: A.guns, model: id, lod, missing: false, ms: now() - t0 });
}
// Fallback fitting for a modules namespace without fitTech (the appendix sketch's MOD): guns on every mount (node gun0 + i),
// heavy on node 7 (kegs on the stern rack plus the powder locker), defense on node 9 with flank pads, drive pods on node 11,
// prow parts on node 14, and a socket cap on every empty line.
function fitLoop(b, p, A, T, mods) {
  const m = A.m;
  const gunFn = (mods.GUNS && mods.GUNS[T.gun.id]) || (mods.GUNS && mods.GUNS.plasma) || fallbackGun;
  A.guns.forEach((g, i) => { b.node(NODE.gun0 + i).push(g[0], g[1], g[2], 0, 0, 0, m); gunFn(b, p, T.gun.mk); b.pop(); });
  b.node(0);
  if (A.heavy) { // hulls with tech sockets (player hulls; enemy frigates and flagships)
    const H = T.heavy && mods.HEAVY && mods.HEAVY[T.heavy.id];
    if (H) {
      const kegs = T.heavy.id === 'kegs', at = kegs ? A.stern : A.heavy;
      b.node(NODE.heavy).push(at[0], at[1], at[2], 0, kegs ? Math.PI : 0, 0, m); H(b, p, T.heavy.mk); b.pop();
      if (kegs) { // the powder locker stands where the socket cap was; on node 7 so it slides with the rack's install pop
        const L = mods.powderLocker || mods.kegLocker || (mods.HEAVY && mods.HEAVY.locker) || powderLocker;
        b.node(NODE.heavy).push(A.heavy[0], A.heavy[1], A.heavy[2], 0, 0, 0, m); L(b, p, T.heavy.mk); b.pop();
      }
      b.node(0);
    } else b.cap(A.heavy[0], A.heavy[1], A.heavy[2], HEAVY_CAP[A.cls - 1] || 4.4);
    const D = T.defense && mods.DEFENSE && mods.DEFENSE[T.defense.id];
    if (D) {
      // flank pads live in hull space; each pad frame has +z pointing out of the hull
      const pads = A.flank.map((f) => (fn) => { const keep = b.M.clone(); b.M.copy(b.stack[b.stack.length - 1]); b.push(f[0], f[1], f[2], 0, Math.atan2(f[3], f[4]), 0, m); fn(); b.pop(); b.M.copy(keep); });
      b.node(NODE.defense).push(A.defense[0], A.defense[1], A.defense[2], 0, 0, 0, m); D(b, p, T.defense.mk, pads); b.pop().node(0);
    } else b.cap(A.defense[0], A.defense[1], A.defense[2], 3.2 * m);
    const dv = T.drive && T.drive.id, DR = dv && mods.DRIVE && (dv === 'ram' ? mods.DRIVE.ramPod : mods.DRIVE[dv]);
    if (DR) {
      A.drive.forEach((d) => { const side = d[2] >= 0 ? 1 : -1; b.node(NODE.drive).push(d[0], d[1], d[2], 0, 0, 0, m); DR(b, p, T.drive.mk, side); b.pop(); });
      const [px, py, pz, hw, hh] = A.prow;
      if (dv === 'ram' && mods.ramProw) { b.node(NODE.prow).push(px, py, pz); mods.ramProw(b, p, T.drive.mk, Math.max(m, hw / 4), hw, hh); b.pop(); }
      if (dv === 'springy' && T.drive.mk >= 2 && mods.springBumper) { b.node(NODE.prow).push(px, py, pz); mods.springBumper(b, p, T.drive.mk, Math.max(0.8, Math.min(1.6, hw / 3))); b.pop(); }
      b.node(0);
    } else for (const d of A.drive) b.cap(d[0], d[1] + 2.0 * m, d[2], 2.4 * m);
  }
}
