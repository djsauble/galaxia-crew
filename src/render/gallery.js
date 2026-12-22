// Gallery mode (50 §11, 60 6.11, 90 8.9): ?gallery=<mode> stages ships and tech for visual checks and screenshots.
//
// Exports
//   runGallery(scene, hud, audio, params) -> gallery { frame(dt), dispose(), report(), mode, views, info, state }
//             report() -> { mode, ships, calls, tris, missing, over, grey, greyOk, notice } for smoke evals
//     scene   anything with .renderer (a THREE.WebGLRenderer); Scene3D qualifies. The gallery draws its own THREE.Scene and
//             camera with that renderer and never touches the game's scene graph. Mode `one` calls
//             scene.renderPreview(rect, opts) when the scene has it, else drives its own ShipPreview (preview.js).
//     hud     the HUD facade: ctx, W, H, k, begin(), outlined(str, x, y, size, color, align). Labels only.
//     audio   the game's GameAudio (engine.js), an AudioRouter (its .audio is used), or nothing / a stub: the sound modes
//             then make their own GameAudio, switched on by the first click or key (the gesture WebAudio needs).
//     params  URLSearchParams, a query string or a plain object: gallery=<mode> plus the 50 §11 parameters
//             (hull, item, line, faction, livery, emblem, crown, highlight, ghost, wipeTo, accent, cam, ppu, lod, lv, dmg,
//             status, offline, thrust, fire, ready, gadget, maneuver, spin, sil, stats, anchors, t, bg, labels), plus
//             gun, heavy, defense, drive (e.g. drive=ram3): that loadout on every ship of hulls, livery, matrix and one.
//   registerGalleryMode(name, setup)   the hook every non-static mode uses (range, fx and sfx are registered here):
//             setup(ctx) -> { frame(dt), dispose(), overlay?(hud), labels?(hud), offsets?() -> { x, z, punch }, report?() },
//             ctx = { THREE, renderer, scene, camera, hud, audio, q, st, stage, project(x, z) -> { x, y, z } (HUD px),
//             setBounds({ cx, cz, w, h }), focus(cx, cz), setTitle(str) }, stage = { cache, addShip(item) -> ShipView,
//             views, clear() }. Each frame the gallery places its camera on the bounds (st.ppu, or a fit), runs
//             mode.frame(dt), renders ctx.scene with ctx.camera, then draws overlay (under the labels), its own labels and
//             the mode's labels. offsets() nudges the camera (screen shake, kick, punch).
//   Effect modes (60 6.11, 50 §11), loaded on demand with the effects stack (fx/index.js + fx/weapons.js), the sim and
//   the audio, so the static modes never depend on them:
//     range   a real sim world (newWorld(7), no campaign): the hull parked at (-13200, 0) heading +x with `item` at `mk`,
//             dummy fighters of a rival fleet 300 u ahead and 200 u apart (astern for kegs, with one walking into the keg
//             field), back 2 s after they pop; targets=1|3|5 (5 adds a bulwark and a frigate 500 u out). Guns hold fire;
//             heavy, gadget and maneuver are pressed every cooldown + 1 s. team=enemy: the item on an AI frigate of its
//             home faction (Mk I) hunting a parked Tri-Cannon. sound=1 routes the events through an AudioRouter.
//             cycle=<s> steps through every weapon at Mk I and Mk III (cycleItems=all: all 17 items; a heavy gets at
//             least 10 s and the kegs 12 s, so every blast, chain and implosion shows); speed=<x> runs the
//             sim faster (time-lapse checks, up to 4). Keys: [ ] item,
//             M mark, E team, Z zoom (0.5, 1.0, 1.6). Banner: item · mark · the events of the last 2 s.
//     fx      id=<FX id>|all (page=<n>, eight to a page): every play() recipe on a loop, staged on gallery ship views
//             (weapon ids get a firer on the left and a shielded target on the right). Keys: [ ] page (or id).
//     sfx     the sound test: every recipe, loop, fanfare and mood, grouped as 60 §8, click (or arrows + Enter) to play;
//             , and . (or a click on the bar) set the pitch.
//   registerGreyPart(name, make)       adds a part to `grey` beside the built-in hull, rock and Q~ quad: make() ->
//             THREE.Object3D whose top is flat #808080 at y = 0 (userData.tick(x, dt) if it must redraw each frame, as a
//             frame quad does). The gallery places it in the row and reads its pixel back.
//   GALLERY_MODES                      the static modes built here.
// Layouts are screen-aware: labels are HUD-sized, so spacing is worked out for the zoom the page is seen at (the
// requested ppu, else lay out, fit, re-lay until the zoom settles); tech wraps into two bands of 6 columns when 12 across
// do not fit a requested ppu, and marks holds the orbit camera still while each copy turns (one depth, one scale).
// Ships are real ShipViews (shipview.js) over one ShipCache, so the gallery shows exactly what the game draws; the
// gallery only fills each view's params (makeParams) from the switches, and sends the events the view listens to.
// Per frame (caller): gallery.frame(dt) once per animation frame. It advances its clock (t= freezes it after replaying
// the first t seconds, so screenshots repeat), writes SHARED uTime and the view uniforms (light.setView), updates every
// view, renders, then draws labels on the HUD canvas. It listens to keydown on window (arrows pan, + and - zoom, L lod,
// D damage, S status, T thrust, F fire, I silhouette, A anchors); dispose() removes that, frees every view, bake and
// material it made, and restores the shared uniforms, the clear colour and autoClear. Bakes happen when a layout is
// built (bakeNow), never in frame(); frame() allocates nothing but label strings.
import * as THREE from '../../vendor/three.module.min.js';
import { Bake, makeShipMaterials, disposeShipMaterials, disposeBaked, setTint, adoptShared, SHARED as KIT } from './shipkit.js';
import { SHARED as LIGHT, ToonLit, setView, CLEAR } from './light.js';
import { HULL_RECIPES, buildShip } from './hulls.js';
import { BUILDER, LIVERY } from './shipdata.js';
import { ShipCache, ShipView, ShipLayer, makeParams } from './shipview.js';
import { ShipPreview } from './preview.js';
import { techItem } from './modules.js';
import { FxQuads, SHAPE, uniformsFrom } from './fx/pools.js';
import { ANCHORS } from '../sim/anchors.js';
import { HULLS } from '../sim/hulldata.js';
import { TECH, TECH_GRID } from '../sim/techdata.js';
import { ARCH, fleetTech } from '../sim/fleetdata.js';
import { FACTIONS, FACTION_IDS } from '../sim/data.js';
import { FONT } from './hudkit.js';

export const GALLERY_MODES = Object.freeze(['hulls', 'npc', 'fleet', 'tech', 'marks', 'livery', 'matrix', 'one', 'grey']);
export const EFFECT_MODES = Object.freeze(['range', 'fx', 'sfx']);
const EXTRA = new Map(), GREY = new Map();
export function registerGalleryMode(name, setup) { EXTRA.set(name, setup); }
EXTRA.set('range', setupRange); EXTRA.set('fx', setupFx); EXTRA.set('sfx', setupSfx);
export function registerGreyPart(name, make) { GREY.set(name, make); }

const PLAYER = ['tricannon', 'rustbucket', 'men2', 'plush2', 'fantasy2', 'pirates2', 'men3', 'plush3', 'fantasy3', 'pirates3'];
const LIVERIES = ['adv', 'men', 'plush', 'fantasy', 'pirates'];
const LIVERY_NAME = { adv: 'Adventurers', men: 'Men', plush: 'Plushies', fantasy: 'Fantasy', pirates: 'Pirates' };
const LINES = ['gun', 'heavy', 'defense', 'drive'];
const LINE_HEAD = { gun: 'MAIN GUN', heavy: 'HEAVY', defense: 'DEFENSE', drive: 'DRIVE' };
const MK = ['Mk I', 'Mk II', 'Mk III'];
const SMALL = ['scout', 'fighter', 'bulwark', 'freighter'];
const TYPE_NAME = { scout: 'Scout', fighter: 'Fighter', bulwark: 'Bulwark', freighter: 'Freighter', frigate: 'Frigate', flagship: 'Flagship', turret: 'Turret', outpost: 'Outpost', gen: 'Shield generator' };
const STATUS_CYCLE = ['', 'burn', 'bubbled', 'stun', 'jammed'];
const LABEL = '#e8f0ff', DIM = '#9fb0d8', WARN = '#ff9a7a', GOOD = '#8dffa8', HEAD = '#ffd34d', INKY = '#1a1a2a';
const TAN23 = Math.tan((23 * Math.PI) / 180);
const SUN_FAR = [-6000, 0, -2500]; // the gallery's sun: far up-left on the flight plane, so every ship warms on one side
const STEP = 1 / 30;
const hash = (n) => { const s = Math.sin(n * 127.1) * 43758.5; return s - Math.floor(s); };
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------- parameters
function readParams(params) {
  const src = params instanceof URLSearchParams ? params : typeof params === 'string' ? new URLSearchParams(params) : null;
  const o = src ? null : params || {};
  const get = (k, d = null) => { const v = src ? src.get(k) : o[k]; return v == null || v === '' ? d : String(v); };
  return {
    get, has: (k) => get(k) != null,
    num: (k, d) => { const v = Number(get(k)); return get(k) == null || !Number.isFinite(v) ? d : v; },
    on: (k) => { const v = get(k); return v != null && v !== '0' && v !== 'false'; },
    list: (k) => (get(k) || '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

// ---------------------------------------------------------------- layouts: what each static mode puts on the stage
// An item: { model, livery, emblem, crown, tech, type, lod, x, z, a, radius, label }. A head: { x, z, text, size, color, align }.
// Half extents of a model on the flight plane at heading a (x across the screen, z down it), from its shield dome.
const extent = (model, radius, a = 0) => {
  const A = ANCHORS[model], r = radius || (A ? A.R0 : 30);
  if (!A) return [r, r];
  const s = r / A.R0, dx = A.dome[0] * s * 1.1, dz = A.dome[2] * s * 1.1, c = Math.abs(Math.cos(a)), n = Math.abs(Math.sin(a));
  return [dx * c + dz * n, dx * n + dz * c];
};
const rhoOf = (model, radius, a) => extent(model, radius, a)[1];
// Screen-aware spacing (labels are fixed-size HUD text, ships are world-sized): env = { pxu: HUD u per world unit at the
// zoom the layout is for, textW(str, size) in HUD u, stats: whether the stats lines show }. Neighbouring labels (12u) never
// touch, and stats lines (10u, on three levels) clear the ship three along.
let STAT_W = 230;
function lineUp(items, z, gap = 18, env = null) {
  const n = items.length, r = items.map((it) => extent(it.model, it.radius, it.a)[0]), xs = [0];
  const lw = items.map((it) => (env && it.label ? env.textW(it.label, 12) : 0));
  for (let i = 1; i < n; i++) {
    let d = r[i - 1] + gap + r[i];
    if (env) {
      d = Math.max(d, ((lw[i - 1] + lw[i]) / 2 + 14) / env.pxu);
      if (env.stats && i >= 3) d = Math.max(d, (STAT_W + 14) / env.pxu - (xs[i - 1] - xs[i - 3]));
    }
    xs.push(xs[i - 1] + d);
  }
  const left = xs[0] - r[0], right = xs[n - 1] + r[n - 1], mid = (left + right) / 2;
  items.forEach((it, i) => { it.x = xs[i] - mid; it.z = z; });
  return items;
}
const rowR = (items) => Math.max(...items.map((i) => rhoOf(i.model, i.radius, i.a)));
// The bare hull's own outline at heading a (its shield dome is roomier): half extents across and down the screen.
const FOOT = new Map();
function footprint(model, a) {
  let f = FOOT.get(model);
  if (!f) {
    const b = buildShip(model, { lod: 'play' }), P = b.body.attributes.position.array;
    let x0 = 0, x1 = 0, z1 = 0;
    for (let i = 0; i < P.length; i += 3) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); z1 = Math.max(z1, Math.abs(P[i + 2])); }
    disposeBaked(b); FOOT.set(model, (f = [x0, x1, z1]));
  }
  const c = Math.cos(a), n = Math.sin(a);
  let hx = 0, hz = 0;
  for (const x of [f[0], f[1]]) for (const z of [-f[2], f[2]]) { hx = Math.max(hx, Math.abs(x * c - z * n)); hz = Math.max(hz, Math.abs(x * n + z * c)); }
  return [hx, hz];
}
const factionName = (f) => (FACTIONS[f] ? FACTIONS[f].short : LIVERY_NAME[f] || f);
const hullLabel = (id) => (HULLS[id] ? `${HULLS[id].name} · class ${HULLS[id].cls}` : id);
const builderOf = (id) => (HULL_RECIPES[id] && FACTION_IDS.concat('adv').includes(HULL_RECIPES[id].builder) ? HULL_RECIPES[id].builder : 'adv');
const npcModel = (type, f) => (type === 'frigate' ? `${f}2` : type === 'flagship' ? `${f}3` : type === 'turret' || type === 'outpost' ? type : type === 'gen' ? 'shieldgen' : `${type}_${f}`);
const npcTech = (type, f, lv) => { try { return fleetTech(type, f, lv, false) || {}; } catch { return {}; } };
const npcItem = (type, f, lv) => ({ model: npcModel(type, f), livery: f, emblem: true, tech: npcTech(type, f, lv), type,
  radius: ARCH[type] ? ARCH[type].radius : undefined, label: type === 'gen' ? TYPE_NAME.gen : `${TYPE_NAME[type]} · ${factionName(f)}` });
const hullOf = (q) => (ANCHORS[q.get('hull')] && HULLS[q.get('hull')] ? q.get('hull') : 'men2');
// gun=, heavy=, defense=, drive= (for example drive=ram3) fit a loadout on every ship of a lineup; one= uses them too
const loadout = (q) => { const t = {}; for (const l of LINES) { const v = techItem(q.get(l)); if (v && TECH[v.id] && TECH[v.id].line === l) t[l] = v; } return t; };

const LAYOUT = {
  hulls(q, env) {
    const tech = loadout(q), it = (id) => ({ model: id, livery: q.get('livery', builderOf(id)), emblem: q.on('emblem'), tech, label: hullLabel(id) });
    const a = lineUp(PLAYER.slice(0, 6).map(it), 0, 34, env), b = lineUp(PLAYER.slice(6).map(it), 0, 24, env);
    const dz = rowR(a) + rowR(b) + Math.max(40, (env.stats ? 70 : 30) / env.pxu);   // room for the labels under row one
    b.forEach((i) => (i.z = dz));
    return { items: [...a, ...b], heads: [], title: Object.keys(tech).length ? 'Every player hull with the same loadout' : 'Every player hull, stock, in its builder\'s colours' };
  },
  npc(q, env) {
    // a table: factions down, archetypes across; turrets and the shield generator under it; the outposts in a 2 x 2 beside it
    const lv = q.num('lv', 1), items = [], heads = [];
    const colW = SMALL.map((t) => Math.max(Math.max(...FACTION_IDS.map((f) => extent(npcModel(t, f), ARCH[t].radius)[0])) + 14, (env.textW(TYPE_NAME[t], 14) + 14) / 2 / env.pxu));
    const rowH = FACTION_IDS.map((f) => Math.max(...SMALL.map((t) => extent(npcModel(t, f), ARCH[t].radius)[1])) + 12);
    const xs = [], zs = [];
    let x = 0, z = 0;
    colW.forEach((w, i) => { xs.push(x + w); x += 2 * w; heads.push({ x: xs[i], z: -rowH[0] - 14, text: TYPE_NAME[SMALL[i]], size: 14, color: HEAD }); });
    rowH.forEach((h, i) => { zs.push(z + h); z += 2 * h; heads.push({ x: -8, z: zs[i], text: factionName(FACTION_IDS[i]), size: 14, color: HEAD, align: 'right' }); });
    FACTION_IDS.forEach((f, fi) => SMALL.forEach((t, ti) => items.push(Object.assign(npcItem(t, f, lv), { x: xs[ti], z: zs[fi], label: '' }))));
    const st = lineUp([...FACTION_IDS.map((f) => npcItem('turret', f, lv)), npcItem('gen', 'men', lv)], 0, 26, env);
    st.forEach((i) => { i.x += x / 2; i.z = z + Math.max(40, 30 / env.pxu); });
    items.push(...st);
    const ow = Math.max(extent('outpost', ARCH.outpost.radius)[0] + 10, (env.textW(`${TYPE_NAME.outpost} · ${factionName('plush')}`, 12) + 14) / 2 / env.pxu);
    const ox = Math.max(x, ...st.map((i) => i.x + extent(i.model, i.radius)[0] + (env.textW(i.label, 12) / 2 + 8) / env.pxu)) + 40 + ow, oz = (z + 40) / 2 - ow;
    FACTION_IDS.forEach((f, i) => items.push(Object.assign(npcItem('outpost', f, lv), { x: ox + (i % 2) * 2 * ow, z: oz + Math.floor(i / 2) * 2 * ow })));
    return { items, heads, title: `Enemy craft and structures · level ${lv}` };
  },
  fleet(q) {
    const f = FACTION_IDS.includes(q.get('faction')) ? q.get('faction') : 'men', lv = q.num('lv', 1);
    const at = (t, x, z, label) => Object.assign(npcItem(t, f, lv), { x, z }, label == null ? {} : { label });
    const items = [at('flagship', 0, 0), at('frigate', 175, -150), at('bulwark', 190, 150), at('fighter', 310, -60), at('fighter', 310, 70, ''),
      at('scout', 410, -150), at('scout', 410, 160, ''), at('freighter', -215, 160), at('turret', -225, -175), at('outpost', -470, 0)];
    return { items, heads: [], title: `${FACTIONS[f].name}: do these belong together?` };
  },
  tech(q, env) {
    // nose up the screen (a little turned so the sides show): the narrow way across, so a row of 12 fits near ppu 1.0.
    // A requested zoom that cannot show 12 across (the nearest row draws about 12% bigger in the pitched camera) wraps the
    // grid into two bands of 6 columns: Men and Plushies over Fantasy and Pirates (pan with the arrows if it is taller).
    const hull = hullOf(q), lines = LINES.includes(q.get('line')) ? [q.get('line')] : LINES, a = -1.47;
    const [hx, hz] = footprint(hull, a), items = [], heads = [], pitch = 2 * hx + 4, gap = 18, livery = q.get('livery', builderOf(hull));
    const colX = (fi, mk) => (fi * 3 + mk - 1) * pitch + fi * gap;
    const wrap = !!env.wrap;   // build() asks again with wrap when 12 across do not fit at the requested ppu
    const bands = wrap ? [FACTION_IDS.slice(0, 2), FACTION_IDS.slice(2)] : [FACTION_IDS];
    const x0 = -colX(bands[0].length - 1, 3) / 2, rowP = 2 * hz + 16;
    let z = 0;
    bands.forEach((fs, bi) => {
      if (bi) z += rowP + Math.max(24, 44 / env.pxu);   // room for the next band's faction and Mk labels
      fs.forEach((f, fi) => {
        heads.push({ x: x0 + colX(fi, 2), z: z - hz - 12, dy: -18, text: factionName(f), size: 16, color: HEAD });   // dy: screen u above the Mk row
        for (let mk = 1; mk <= 3; mk++) heads.push({ x: x0 + colX(fi, mk), z: z - hz - 12, text: MK[mk - 1], size: 12, color: LABEL });
      });
      lines.forEach((line, ri) => {
        if (ri) z += rowP;
        heads.push({ x: x0 - hx - 4, z, text: LINE_HEAD[line], size: 14, color: HEAD, align: 'right' });
        fs.forEach((f, fi) => {
          for (let mk = 1; mk <= 3; mk++) items.push({ model: hull, livery, tech: { [line]: { id: TECH_GRID[line][f], mk } }, x: x0 + colX(fi, mk), z, a, label: '' });
        });
      });
    });
    return { items, heads, wrapable: !wrap, title: `${HULLS[hull].name} · one tech item per copy` };
  },
  marks(q) {
    const hull = hullOf(q), id = TECH[q.get('item')] && q.get('item') !== 'plasma' ? q.get('item') : 'storm', line = TECH[id].line;
    const items = lineUp([1, 2, 3].map((mk) => ({ model: hull, livery: q.get('livery', builderOf(hull)), tech: { [line]: { id, mk } }, label: MK[mk - 1] })), 0, 20);
    // the orbit camera holds still facing the row (so all three sit at one depth and draw at one scale); the models turn
    return { items, heads: [], cam: 'orbit', still: true, turn: 0.35, title: `${TECH[id].name} on the ${HULLS[hull].name}` };
  },
  livery(q, env) {
    const hull = hullOf(q);
    const tech = loadout(q);
    const a = lineUp(LIVERIES.map((l) => ({ model: hull, livery: l, emblem: false, tech, label: LIVERY_NAME[l] })), 0, 20, env);
    const b = lineUp(LIVERIES.map((l) => ({ model: hull, livery: l, emblem: l !== 'adv', tech, label: l === 'adv' ? 'Adventurers (no emblem)' : `${LIVERY_NAME[l]} + emblem` })), 2 * rowR(a) + Math.max(34, (env.stats ? 70 : 30) / env.pxu), 20, env);
    return { items: [...a, ...b], heads: [], title: `${hullLabel(hull)} in every livery` };
  },
  matrix(q) {
    const items = [], heads = [], pitch = 2 * extent('men3')[0] + 16, tech = loadout(q);
    let z = 0, prev = 0;
    PLAYER.forEach((id) => {
      const r = rhoOf(id);
      z += prev ? prev + r + 22 : 0; prev = r;
      LIVERIES.forEach((l, ci) => items.push({ model: id, livery: l, emblem: q.on('emblem') && l !== 'adv', tech, x: (ci - 2) * pitch, z, label: '' }));
      heads.push({ x: -2 * pitch - extent('men3')[0] - 8, z, text: HULLS[id].name, size: 13, color: LABEL, align: 'right' });
    });
    LIVERIES.forEach((l, ci) => heads.push({ x: (ci - 2) * pitch, z: -rhoOf('tricannon') - 26, text: LIVERY_NAME[l], size: 15, color: HEAD }));
    return { items, heads, title: 'Ten hulls × five liveries' };
  },
};

// coloured markers on every hardpoint (appendix C gizmos); its own small bake, one extra draw call per ship
function bakeGizmos(A) {
  if (!A || !A.heavy) return null;
  const b = new Bake('play', BUILDER.men), m = A.m;
  b.box(A.heavy[0], A.heavy[1] + 1.5 * m, A.heavy[2], 9 * m, 3 * m, 6 * m, '#ffe14a', { bevel: 0.5 });
  b.cyl('y', A.defense[0], A.defense[1] + 4 * m, A.defense[2], 8 * m, 3.2 * m, 2.8 * m, '#b46bff', {});
  b.box(A.stern[0], A.stern[1] + 2 * m, A.stern[2], 7 * m, 4 * m, 7 * m, '#ff8a2a', { bevel: 0.5 });
  for (const f of A.flank) { b.push(f[0], f[1], f[2], 0, Math.atan2(f[3], f[4]), 0, m); b.box(0, 0, 0.8, 7, 4.6, 1.5, '#35e0e0', { bevel: 0.3 }); b.pop(); }
  for (const d of A.drive) b.cyl('x', d[0], d[1], d[2], 9 * m, 2.4 * m, 2.4 * m, '#ff3b6b', {});
  if (A.prow) b.cyl('x', A.prow[0] + 3, A.prow[1], A.prow[2], 6, Math.max(A.prow[3], A.prow[4]), 0.2, '#ffffff', { seg: 6 });
  return b.finish();
}

// ---------------------------------------------------------------- the gallery
export function runGallery(scene, hud, audio, params) {
  const q = readParams(params);
  const renderer = scene.renderer;
  const mode = q.get('gallery', 'hulls');
  adoptShared(LIGHT); // ships, rocks and props read one set of light and view uniforms (a no-op once the game has done it)
  const saved = { clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), autoClear: renderer.autoClear,
    key: LIGHT.uKeyDir.value.clone(), sun: LIGHT.uSunPos.value.clone(), sunAmt: KIT.uSunAmt.value, ink: LIGHT.uInkPx.value, time: LIGHT.uTime.value };
  const root = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(46, 16 / 9, 5, 60000);
  const cache = new ShipCache({ max: 160 });
  const st = {
    lod: q.get('lod', 'auto'), dmg: clamp(q.num('dmg', 0), 0, 1), thrust: clamp(q.num('thrust', 0.85), 0, 1.6),
    fire: q.on('fire'), ready: clamp(q.num('ready', 1), 0, 1), gadget: q.on('gadget'), maneuver: q.on('maneuver'),
    spin: q.on('spin'), sil: q.on('sil'), stats: q.on('stats'), anchors: q.on('anchors'), labels: q.get('labels') !== '0',
    status: q.list('status'), statusAll: '', offline: new Set(q.list('offline')), ppu: q.num('ppu', 0), pan: [0, 0],
    frozen: q.has('t'), t0: Math.max(0, q.num('t', 0)), time: 0, bg: q.get('bg') ? '#' + q.get('bg').replace('#', '') : CLEAR,
  };
  const views = [], heads = [], greys = [], rowRz = new Map();
  let bounds = null, title = '', notice = '', ext = null, previewOpts = null, preview = null, ppuAuto = 1, kind = 'top', still = false, turn = 0;
  // label widths in HUD u (the HUD facade's ctx when there is one, else an estimate), for screen-aware layouts
  const mctx = hud && hud.ctx && hud.ctx.measureText ? hud.ctx : null;
  function textW(str, size) {
    if (!mctx) return String(str).length * size * 0.62;
    mctx.font = `700 ${size}px ${FONT}`;
    return mctx.measureText(String(str)).width;
  }
  STAT_W = textW('2 draw calls · 12,345 triangles · baked in 12 ms', 10);
  const v3 = new THREE.Vector3(), sz = new THREE.Vector2(), clearCol = new THREE.Color();
  const info = { calls: 0, tris: 0 };
  const SHOT = { type: 'shot', barrel: null }, HEAVY_EV = { type: 'heavy' }, FLAME_ON = { type: 'flameOn' }, FLAME_OFF = { type: 'flameOff' };
  const BLINK = { type: 'maneuver', id: 'blink', dur: 0.3 }, BOING = { type: 'maneuver', id: 'boing', dur: 0.3 };

  // ---- building and tearing down a layout
  function lodFor(i, it) {
    if (st.lod === 'play' || st.lod === 'close') return st.lod;
    if (mode === 'marks') return 'close';
    return i === 0 || it.type === 'flagship' ? 'close' : 'play';
  }
  function addShip(it) {
    const i = views.length, A = ANCHORS[it.model], p = makeParams();
    const t = it.tech || {}, L = (x) => techItem(x);
    const g = L(t.gun), h = L(t.heavy), d = L(t.defense), v = L(t.drive);
    Object.assign(p, {
      id: i + 1, x: it.x || 0, y: it.z || 0, a: it.a || 0, radius: it.radius || (A ? A.R0 : 30), modelId: it.model, type: it.type || 'player',
      livery: it.livery, isPlayer: !it.type, lod: it.lod || lodFor(i, it), spawnA: it.a || 0, track: true, aim: it.a || 0,
      gun: g ? g.id : 'plasma', gunMk: g ? g.mk : 1, heavy: h ? h.id : '', heavyMk: h ? h.mk : 0,
      defense: d ? d.id : '', defenseMk: d ? d.mk : 0, drive: v ? v.id : '', driveMk: v ? v.mk : 0,
    });
    const view = new ShipView(cache, null, { params: p, lod: p.lod, emblem: !!it.emblem, crown: !!it.crown, bakeNow: true });
    root.add(view.root);
    const e = view.entry, tris = e.tris + e.glowTris;
    const capTris = (it.model === 'outpost' ? 8000 : A && A.cls ? [14000, 21000, 30000][A.cls - 1] : 6500) * (p.lod === 'close' ? 2.2 : 1);
    const g0 = { it, view, p, base: it.a || 0, phase: hash(i + 1) * 6.28, missing: !HULL_RECIPES[it.model] || !A, giz: null, gizMats: null, gizMesh: null,
      flame: false, kegsOut: false };
    g0.label = g0.missing ? `Nobody built me yet: ${it.model}` : it.label || '';
    g0.rz = extent(it.model, p.radius, g0.base)[1];
    rowRz.set(p.y, Math.max(rowRz.get(p.y) || 0, g0.rz));   // labels of one row share a baseline (under its deepest ship)
    g0.stagger = i % 3; // stats lines of neighbours sit on three levels so they do not overlap
    g0.over = tris > capTris; g0.tris = tris; g0.cap = capTris;
    g0.stat = g0.over ? `Too chunky! ${fmt(tris)} of ${fmt(capTris)} triangles` : `2 draw calls · ${fmt(tris)} triangles · baked in ${Math.max(1, Math.round(e.ms))} ms`;
    views.push(g0);
    if (st.anchors) addGizmos(g0);
    if (st.sil) silhouette(g0, true);
    return view;
  }
  function addGizmos(g) {
    const b = bakeGizmos(g.view.A);
    if (!b) return;
    g.giz = b; g.gizMats = makeShipMaterials(g.p.radius, 1);
    g.gizMesh = new THREE.Mesh(b.body, g.gizMats.body); g.view.model.add(g.gizMesh);
  }
  function dropGizmos(g) { if (!g.giz) return; g.view.model.remove(g.gizMesh); disposeBaked(g.giz); disposeShipMaterials(g.gizMats); g.giz = g.gizMats = g.gizMesh = null; }
  function silhouette(g, on) { setTint(g.view.mats, '#000000', on ? 1 : 0); g.view.mats.glow.uniforms.uGlowAmt.value = on ? 0 : 1; }
  function clearAll() {
    for (const g of views) { dropGizmos(g); root.remove(g.view.root); g.view.dispose(); }
    rowRz.clear();
    views.length = 0;
    for (const o of greys) { root.remove(o); if (o.userData.dispose) o.userData.dispose(); else o.traverse((n) => { if (n.geometry) n.geometry.dispose(); if (n.material) n.material.dispose(); }); }
    greys.length = 0;
    heads.length = 0;
  }
  // The layout's box on the flight plane for a zoom of pxu HUD u per world unit (labels are screen-sized, so row heads in
  // the left margin (align right) count their real width).
  function measure(items, hs, pxu, ttl) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, hx0 = Infinity;
    const under = st.labels ? (st.stats ? 64 : 24) / pxu : 0;
    for (const it of items) {
      const A = ANCHORS[it.model], [rx, rz] = extent(it.model, it.radius || (A ? A.R0 : 30), it.a || 0);
      x0 = Math.min(x0, it.x - rx); x1 = Math.max(x1, it.x + rx); z0 = Math.min(z0, it.z - rz); z1 = Math.max(z1, it.z + rz + (it.label || !A ? under : 0));
    }
    if (!Number.isFinite(x0)) { x0 = -120; x1 = 120; z0 = -80; z1 = 80; }
    for (const h of hs) {
      const w = textW(h.text, h.size || 14) / pxu;
      if (h.align === 'right') hx0 = Math.min(hx0, h.x - w - 6 / pxu);
      else { x0 = Math.min(x0, h.x - w / 2); x1 = Math.max(x1, h.x + w / 2); }
      z0 = Math.min(z0, h.z - (10 - (h.dy || 0)) / pxu); z1 = Math.max(z1, h.z + 10 / pxu);
    }
    x0 = Math.min(x0, hx0);
    z0 -= st.labels && ttl ? 30 / pxu : 0;
    return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, w: x1 - x0, h: z1 - z0 };
  }
  // Every copy and every row head of a plan inside the view at zoom pxu (top camera, perspective included)?
  function fitsAcross(plan, pxu, Wu, Hu) {
    const B = measure(plan.items, plan.heads, pxu, plan.title);
    topPose(B.cx, B.cz, pxu, Hu);
    for (const it of plan.items) {
      const rx = extent(it.model, it.radius, it.a || 0)[0] * 0.8;
      for (const s of [-1, 1]) { v3.set(it.x + s * rx, 0, it.z).project(camera); if (Math.abs(v3.x) > 0.99) return false; }
    }
    for (const h of plan.heads) {
      if (h.align !== 'right') continue;
      v3.set(h.x, 0, h.z).project(camera);
      if (v3.x - (2 * (textW(h.text, h.size || 14) + 6)) / Wu < -1) return false;
    }
    return true;
  }
  function viewU() {
    renderer.getSize(sz);
    const W = sz.x || 1280, H = sz.y || 720, k = Math.min(W / 1280, H / 720);
    if (camera.aspect !== W / H) { camera.aspect = W / H; camera.updateProjectionMatrix(); }
    return [W / k, H / k];
  }
  function build() {
    clearAll(); notice = ''; title = '';
    if (mode === 'one') buildOne();
    else if (mode === 'grey') buildGrey();
    else if (LAYOUT[mode]) {
      // lay out for the zoom it will be seen at: the requested ppu, else fit, re-lay and re-fit until the zoom settles
      const [Wu, Hu] = viewU();
      let pxu = st.ppu || 1, plan = null;
      for (let pass = 0; pass < 4; pass++) {
        plan = LAYOUT[mode](q, { pxu, textW, stats: st.stats, Wu, fixed: !!st.ppu });
        kind = q.get('cam', plan.cam || 'top');
        bounds = measure(plan.items, plan.heads, pxu, plan.title);
        if (st.ppu || kind !== 'top') break;
        const fit = fitPpu(bounds, Wu, Hu);
        const settled = Math.abs(fit - pxu) < 0.05 * pxu;
        pxu = fit;
        if (settled) break;
      }
      if (st.ppu && kind === 'top' && plan.wrapable && !fitsAcross(plan, pxu, Wu, Hu)) {
        plan = LAYOUT[mode](q, { pxu, textW, stats: st.stats, Wu, fixed: true, wrap: true });
        bounds = measure(plan.items, plan.heads, pxu, plan.title);
      }
      // taller than the view at a requested zoom: show the top (headers first) and pan down with the arrows
      if (st.ppu && bounds.h * pxu > 0.92 * Hu) bounds.cz = bounds.cz - bounds.h / 2 + (0.44 * Hu) / pxu;
      still = !!plan.still; turn = plan.turn || 0;
      plan.items.forEach(addShip);
      heads.push(...plan.heads);
      title = plan.title || '';
    }
    warm();
  }
  // t= freezes the clock: replay the first t seconds once (fixed steps), so eased state lands where it would have.
  function warm() {
    if (!st.frozen) return;
    const n = Math.min(900, Math.round(st.t0 / STEP));
    for (let k = 0; k <= n; k++) { st.time = Math.min(st.t0, k * STEP); drive(st.time, STEP); }
    st.time = st.t0;
  }

  // ---- mode `one`: the preview stage (50 §10), full window
  function buildOne() {
    const hull = hullOf(q), livery = q.get('livery', builderOf(hull)), tech = loadout(q);
    const gh = q.get('ghost') ? q.get('ghost').split(':') : null, gi = gh && techItem(gh[1]);
    const gl = gi && TECH[gi.id] && TECH[gi.id].line === gh[0] ? gh[0] : null;
    previewOpts = { hull, tech, livery, highlight: LINES.includes(q.get('highlight')) ? q.get('highlight') : null,
      ghost: gl ? { line: gl, ...gi } : null, wipeTo: LIVERY[q.get('wipeTo')] ? q.get('wipeTo') : null, accent: q.get('accent'), t: 0 };
    if (q.has('emblem')) previewOpts.emblem = q.on('emblem'); else previewOpts.emblem = livery !== 'adv';
    if (typeof scene.renderPreview !== 'function') preview = new ShipPreview(renderer, cache);
    kind = 'stage';
    title = `${hullLabel(hull)}${gl ? ` · trying on ${TECH[previewOpts.ghost.id].name} ${MK[previewOpts.ghost.mk - 1]}` : ''}`;
  }

  // ---- mode `grey`: a Bake box, a ToonLit rock, a Q~ FxQuad and any registered parts, all #808080, flat tops to the camera
  function buildGrey() {
    const grey = '#808080';
    const add = (name, obj) => { obj.userData.grey = { name, val: -1 }; root.add(obj); greys.push(obj); };
    const b = new Bake('close', BUILDER.men);
    b.box(0, -10, 0, 60, 20, 60, grey, { ink: 2, ao: 0 });
    const box = b.finish(), mats = makeShipMaterials(30, 0);
    mats.body.uniforms.uSunAmt = { value: 0 };
    const hull = new THREE.Mesh(box.body, mats.body);
    hull.userData.dispose = () => { disposeBaked(box); disposeShipMaterials(mats); };
    add('hull', hull);
    const r = new Bake('close', BUILDER.men);
    r.cyl('y', 0, -10, 0, 20, 34, 30, grey, { seg: 7, ink: 2, ao: 0 });
    const rk = r.finish(), rock = new THREE.Mesh(rk.body, new ToonLit({ flat: true, inkMax: 2 }));
    rock.userData.dispose = () => disposeBaked(rk);
    add('rock', rock);
    // the effects' Q~ batch (alpha FxQuads): one flat disc, re-submitted every frame like any frame quad
    const fq = new FxQuads(1, 'alpha', uniformsFrom(LIGHT), 10, 1), c = new THREE.Color(grey);
    fq.mesh.userData.tick = (x) => { fq.frame(SHAPE.disc, x, 0, 0, 60, 60, 0, c.r, c.g, c.b, 1, 0.02, 1); fq.update(0); fq.upload(); };
    fq.mesh.userData.dispose = () => fq.dispose();
    add('quad', fq.mesh);
    for (const [name, make] of GREY) { try { add(name, make()); } catch { /* a part that cannot build stays out of the row */ } }
    greys.forEach((o, i) => { o.userData.grey.x = (i - (greys.length - 1) / 2) * 140; if (!o.userData.tick) o.position.x = o.userData.grey.x; });
    kind = 'down';
    bounds = { cx: 0, cz: 0, w: greys.length * 140 + 40, h: 160 };
  }
  const px = new Uint8Array(4);
  function readGrey() {
    const gl = renderer.getContext(), cv = renderer.domElement;
    for (const o of greys) {
      v3.set(o.userData.grey.x, 0, 0).project(camera);
      gl.readPixels(Math.round(((v3.x + 1) / 2) * cv.width), Math.round(((v3.y + 1) / 2) * cv.height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      o.userData.grey.val = px[0];
    }
  }

  // ---- registered modes (range, fx, sfx and later)
  function buildExtra() {
    const setup = EXTRA.get(mode);
    bounds = { cx: 0, cz: 0, w: 1000, h: 560 };
    if (!setup) { notice = `No such gallery mode: ${mode}. Try ${GALLERY_MODES.concat(EFFECT_MODES).join(', ')}.`; return; }
    const ctx = {
      THREE, renderer, scene: root, camera, hud, audio, q, st, stage: { cache, addShip, views, clear: clearAll },
      project(x, z) { return project(x, z); },
      setBounds(B) { bounds = B; fitKey = -1; },
      focus(cx, cz) { if (bounds) { bounds.cx = cx; bounds.cz = cz; } },
      setTitle(s) { title = s || ''; },
    };
    try { ext = setup(ctx); } catch (e) { notice = `That mode tripped over: ${e.message}`; ext = null; }
  }

  // ---- camera
  // Auto zoom: the top camera is a perspective view, so rows nearer the bottom of the screen draw bigger. Project the
  // layout's corners and shrink until they all sit inside the margins (twice is enough). Runs when the layout or size changes.
  let fitKey = -1;
  function topPose(fx, fz, ppu, Hu) { const h = Hu / ppu / 0.9989; camera.position.set(fx, h, fz + 0.62 * h); camera.lookAt(fx, 0, fz); camera.updateMatrixWorld(); }
  function fitPpu(B, Wu, Hu) {
    let ppu = clamp(Math.min((0.94 * Wu) / Math.max(1, B.w), (0.84 * Hu) / Math.max(1, 0.85 * B.h)), 0.12, 2.5);
    if (kind !== 'top') return ppu;
    for (let i = 0; i < 3; i++) {
      topPose(B.cx, B.cz, ppu, Hu);
      let mx = 0, my = 0;
      for (const [x, z] of [[B.cx - B.w / 2, B.cz - B.h / 2], [B.cx + B.w / 2, B.cz - B.h / 2], [B.cx - B.w / 2, B.cz + B.h / 2], [B.cx + B.w / 2, B.cz + B.h / 2]]) {
        v3.set(x, 0, z).project(camera); mx = Math.max(mx, Math.abs(v3.x)); my = Math.max(my, Math.abs(v3.y));
      }
      ppu = clamp(ppu * Math.min(0.95 / mx, 0.86 / my), 0.12, 2.5);
    }
    return ppu;
  }
  function placeCamera(t) {
    renderer.getSize(sz);
    const W = sz.x || 1280, H = sz.y || 720, k = Math.min(W / 1280, H / 720), Wu = W / k, Hu = H / k;
    if (camera.aspect !== W / H) { camera.aspect = W / H; camera.updateProjectionMatrix(); }
    const B = bounds || { cx: 0, cz: 0, w: 200, h: 200 };
    const off = ext && ext.offsets ? ext.offsets() : null;   // screen shake, kick and punch from an effect mode
    const fx = B.cx + st.pan[0] + (off ? off.x : 0), fz = B.cz + st.pan[1] + (off ? off.z : 0), punch = off ? 1 + off.punch : 1;
    if (fitKey !== W * 4096 + H + B.w + B.h) { fitKey = W * 4096 + H + B.w + B.h; ppuAuto = fitPpu(B, Wu, Hu, k); }
    const ppu = st.ppu || ppuAuto;
    if (kind === 'orbit') { // 40 degrees up, swinging 0.35 rad either side of the front (or still, facing the row: marks)
      const fit = Math.max((B.w / 2) / (TAN23 * camera.aspect), (B.h / 2) / TAN23) * 1.25 + 0.25 * Math.min(B.w, B.h);
      const dist = st.ppu ? fit / st.ppu : fit, el = (40 * Math.PI) / 180, az = still ? 0 : 0.35 * Math.sin(0.35 * t + 0.6);
      camera.position.set(fx + Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, fz + Math.cos(az) * Math.cos(el) * dist);
      camera.lookAt(fx, 0, fz);
      setView(camera, renderer, H / (2 * TAN23 * dist));
      LIGHT.uInkPx.value = 2.0; // the close-up ink of 50 3.4
    } else if (kind === 'down') {
      const h = Hu / ppu / (2 * TAN23);
      camera.position.set(fx, h, fz + 0.001); camera.lookAt(fx, 0, fz);
      setView(camera, renderer, ppu * k);
    } else {
      const h = (Hu / ppu / 0.9989) * punch; // the game camera's pose (70 3.0)
      camera.position.set(fx, h, fz + 0.62 * h); camera.lookAt(fx, 0, fz);
      setView(camera, renderer, ppu * k);
    }
    if (st.sil) LIGHT.uInkPx.value = 0;
  }

  // ---- the switches, as the params and events a ShipView reads (50 12.1, 9.6)
  function drive(t, dt) {
    const fire = st.fire, ready = st.ready, man = st.maneuver, gad = st.gadget ? 1 : 0;
    for (let i = 0; i < views.length; i++) {
      const g = views[i], p = g.p, v = g.view;
      const status = st.statusAll || st.status[i] || '';
      p.a = g.base + (st.spin ? 0.3 * t : 0) + turn * t;   // marks: each model turns in place
      p.aim = p.a + 0.55 * Math.sin(2 * Math.PI * 0.35 * t + g.phase);
      if (p.type === 'turret') p.a = p.spawnA + 0.6 * Math.sin(2 * Math.PI * 0.2 * t + g.phase);
      p.thrust = st.thrust; p.hp = 1 - st.dmg; p.maxHp = 1;
      p.offHelm = st.offline.has('helm'); p.offEngine = st.offline.has('engine'); p.offReactor = st.offline.has('reactor');
      p.offGuns = st.offline.has('guns'); p.offHeavy = st.offline.has('heavy');
      p.burnT = status === 'burn' ? 1 : 0; p.stunT = status === 'stun' ? 1 : 0; p.jamT = status === 'jammed' ? 1 : 0;
      p.bubStage = status === 'bubbled' ? 3 : status === 'bubbled2' ? 2 : status === 'bubbled1' ? 1 : 0;
      p.heavyCdMax = 10; p.heavyCd = (1 - ready) * 10;
      p.overT = p.patchT = p.braceT = p.smokeT = gad;
      p.ramT = man && p.drive === 'ram' ? 1 : 0; p.afterT = man && p.drive === 'boosters' ? 1 : 0;
      p.gunOn = fire && p.gun === 'disint'; p.gunHeat = p.gunOn ? 0.5 + 0.5 * Math.sin(1.3 * t) : 0;
      // events: shots every 0.45 s, the dragon's flame, a keg rolled off while reloading, maneuver beats every 1.2 s
      if (fire && p.gun !== 'disint' && Math.floor((t + g.phase) / 0.45) !== Math.floor((t - dt + g.phase) / 0.45)) v.onEvent(SHOT);
      const flame = fire && p.heavy === 'dragonfire';
      if (flame !== g.flame) { v.onEvent(flame ? FLAME_ON : FLAME_OFF); g.flame = flame; }
      const out = p.heavy === 'kegs' && ready < 1;
      if (out && !g.kegsOut) v.onEvent(HEAVY_EV);
      g.kegsOut = out;
      if (man && (p.drive === 'blink' || p.drive === 'springy') && Math.floor((t + g.phase) / 1.2) !== Math.floor((t - dt + g.phase) / 1.2)) v.onEvent(p.drive === 'blink' ? BLINK : BOING);
      v.updateFrom(p, dt, dt, t);
    }
  }

  // ---- labels (HUD canvas)
  const lp = { x: 0, y: 0, z: 0 };
  function project(x, z) { v3.set(x, 0, z).project(camera); lp.x = ((v3.x + 1) / 2) * hud.W; lp.y = ((1 - v3.y) / 2) * hud.H; lp.z = v3.z; return lp; }
  function drawLabels() {
    if (!hud || !hud.ctx) return;
    hud.begin();
    if (ext && ext.overlay) ext.overlay(hud);
    const col = st.sil ? INKY : LABEL, cx = hud.W / 2, k = hud.k;
    if (st.labels && kind !== 'stage') {
      for (const g of views) {
        project(g.p.x, g.p.y + (rowRz.get(g.p.y) || g.rz) * 0.92);
        if (lp.z > 1 || lp.x < -300 || lp.x > hud.W + 300) continue;
        if (g.label) hud.outlined(g.label, lp.x, lp.y + 8 * k, 12, g.missing ? '#ff7ae0' : col);
        if (st.stats) hud.outlined(g.stat, lp.x, lp.y + ((g.label ? 22 : 8) + g.stagger * 12) * k, 10, g.over ? WARN : DIM);
      }
      for (const h of heads) {
        project(h.x, h.z);
        const x = h.align === 'right' ? Math.max(lp.x, (textW(h.text, h.size || 14) + 6) * k) : lp.x;   // a row head stays on screen
        hud.outlined(h.text, x, lp.y + (h.dy || 0) * k, h.size || 14, st.sil ? INKY : h.color || LABEL, h.align || 'center');
      }
    }
    if (title && st.labels) hud.outlined(title, cx, 22 * k, 17, st.sil ? INKY : HEAD);
    if (st.sil) hud.outlined('Squint test! Whose ship is whose?', cx, 58 * k, 22, INKY);
    if (st.anchors) hud.outlined('yellow heavy · purple defense · orange stern · cyan flank · red drive · white prow', cx, hud.H - 46 * k, 13, LABEL);
    if (notice) hud.outlined(notice, cx, hud.H / 2, 22, HEAD);
    if (greys.length) {
      let bad = false, s = '';
      for (const o of greys) { const g = o.userData.grey; s += `${s ? ' · ' : ''}${g.name} ${g.val < 0 ? '?' : g.val}`; if (g.val < 0 || Math.abs(g.val - 128) > 2) bad = true; }
      hud.outlined(bad ? `Grey check FAILED: ${s}` : `Grey check: ${s}. All friends!`, cx, hud.H - 70 * k, 18, bad ? WARN : GOOD);
    }
    if (st.stats) hud.outlined(`${fmt(info.calls)} draw calls · ${fmt(info.tris)} triangles · ${views.length} ships · ppu ${(st.ppu || ppuAuto).toFixed(2)} · lod ${st.lod}`, cx, hud.H - 22 * k, 13, st.sil ? INKY : LABEL);
    if (ext && ext.labels) ext.labels(hud);
  }

  // ---- keys
  function onKey(e) {
    const c = e.code, step = 60 / (st.ppu || ppuAuto);
    if (c === 'ArrowLeft') st.pan[0] -= step; else if (c === 'ArrowRight') st.pan[0] += step;
    else if (c === 'ArrowUp') st.pan[1] -= step; else if (c === 'ArrowDown') st.pan[1] += step;
    else if (e.key === '+' || e.key === '=' || c === 'Equal' || c === 'NumpadAdd') st.ppu = clamp((st.ppu || ppuAuto) * 1.15, 0.1, 4);
    else if (e.key === '-' || c === 'Minus' || c === 'NumpadSubtract') st.ppu = clamp((st.ppu || ppuAuto) / 1.15, 0.1, 4);
    else if (c === 'KeyL') { st.lod = st.lod === 'auto' ? 'play' : st.lod === 'play' ? 'close' : 'auto'; if (LAYOUT[mode]) build(); }
    else if (c === 'KeyD') st.dmg = st.dmg >= 1 ? 0 : Math.min(1, st.dmg + 0.25);
    else if (c === 'KeyS') st.statusAll = STATUS_CYCLE[(STATUS_CYCLE.indexOf(st.statusAll) + 1) % STATUS_CYCLE.length];
    else if (c === 'KeyT') st.thrust = st.thrust < 0.5 ? 0.85 : st.thrust < 1 ? 1.6 : 0;
    else if (c === 'KeyF') st.fire = !st.fire;
    else if (c === 'KeyI') { st.sil = !st.sil; for (const g of views) silhouette(g, st.sil); }
    else if (c === 'KeyA') { st.anchors = !st.anchors; for (const g of views) (st.anchors ? addGizmos : dropGizmos)(g); }
    else return;
    e.preventDefault();
  }
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKey);

  // ---- start
  if (GALLERY_MODES.includes(mode)) build(); else buildExtra();
  let frames = 0;

  function frame(dt) {
    dt = Math.min(0.1, Math.max(0, dt || 0));
    const step = st.frozen ? 0 : dt;
    const t = st.frozen ? st.t0 : (st.time += dt);
    LIGHT.uTime.value = t;
    LIGHT.uSunPos.value.set(SUN_FAR[0], SUN_FAR[1], SUN_FAR[2]);
    KIT.uSunAmt.value = kind === 'down' ? 0 : 1;
    LIGHT.uKeyDir.value.copy(saved.key);
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.setClearColor(clearCol.set(st.sil ? '#ffffff' : st.bg), 1);
    renderer.clear();
    if (kind === 'stage') {
      renderer.getSize(sz);
      previewOpts.t = t;
      if (preview) preview.render({ x: 0, y: 0, w: sz.x, h: sz.y }, previewOpts);
      else scene.renderPreview({ x: 0, y: 0, w: sz.x, h: sz.y }, previewOpts);
      info.calls = renderer.info.render.calls; info.tris = renderer.info.render.triangles;
    } else {
      placeCamera(t);
      drive(t, step);
      for (let i = 0; i < greys.length; i++) { const u = greys[i].userData; if (u.tick) u.tick(u.grey.x, step); }
      if (ext) ext.frame(dt);
      renderer.render(root, camera);
      info.calls = renderer.info.render.calls; info.tris = renderer.info.render.triangles;
      if (greys.length && frames % 10 === 0) readGrey();
    }
    frames++;
    drawLabels();
  }
  function dispose() {
    if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey);
    if (ext && ext.dispose) ext.dispose();
    clearAll();
    if (preview) preview.dispose();
    cache.dispose();
    renderer.setClearColor(saved.clear, saved.alpha); renderer.autoClear = saved.autoClear;
    LIGHT.uKeyDir.value.copy(saved.key); LIGHT.uSunPos.value.copy(saved.sun); KIT.uSunAmt.value = saved.sunAmt;
    LIGHT.uInkPx.value = saved.ink; LIGHT.uTime.value = saved.time;
  }
  // A summary for smoke scripts (one eval): what is on stage, draw calls, models over their triangle cap, the grey values.
  function report() {
    const grey = {};
    for (const o of greys) grey[o.userData.grey.name] = o.userData.grey.val;
    const vals = Object.values(grey);
    return Object.assign({
      mode, ships: views.length, calls: info.calls, tris: info.tris, missing: views.filter((g) => g.missing).map((g) => g.it.model),
      over: views.filter((g) => g.over).map((g) => `${g.it.model}|${g.p.lod}|${g.tris}>${g.cap}`),
      grey, greyOk: vals.length > 0 && vals.every((v) => Math.abs(v - 128) <= 2), notice,
    }, ext && ext.report ? ext.report() : null);
  }
  return { frame, dispose, report, mode, views, info, state: st };
}

// ================================================================ effect modes (60 6.11, 50 §11): range, fx, sfx
const RANGE_ITEMS = ['plasma', 'disint', 'bubble', 'storm', 'scrap', 'singularity', 'swarm', 'dragonfire', 'kegs',
  'aegis', 'nanostitch', 'plate', 'smoke', 'blink', 'springy', 'ram', 'boosters'];
const WEAPON_ITEMS = RANGE_ITEMS.slice(0, 9);
const RIVAL = { men: 'pirates', plush: 'men', fantasy: 'plush', pirates: 'fantasy' };
const RANGE_G = [-13200, 0], ZOOMS = [0.5, 1.0, 1.6], STEP_DT = 1 / 60;
const QUIET_EV = new Set(['msg', 'text', 'ui', 'ready', 'save', 'lockWarn']);
const POOL_CAP = { 'P+': '4,500', 'P~': '1,350', 'Q+ over': '1,792', 'Q+ under': '512', 'Q~': '768', ribbons: '96', debris: '240', domes: '48', bolts: '20' };
const FONT_SIZE_CALLOUT = 16;

// The effects stack, the sim and the audio arrive only for the modes that need them.
function loadFxStack() {
  return Promise.all([import('./fx/index.js'), import('./fx/weapons.js'), import('./sky.js')])
    .then(([fx, weapons, sky]) => { fx.registerFx(weapons); return { fx, weapons, sky }; });
}
function loadAudio() {
  return Promise.all([import('../audio/engine.js'), import('../audio/router.js'), import('../audio/sfx.js'), import('../audio/music.js')])
    .then(([engine, router, sfx, music]) => ({ engine, router, sfx, music }));
}
// the GameAudio inside whatever main handed over (an engine, a router, or a silent stub)
const engineOf = (a) => (a && typeof a._tone === 'function' ? a : a && a.audio && typeof a.audio._tone === 'function' ? a.audio : null);
// WebAudio needs a user gesture: the first click or key starts the engine. -> remove()
function soundGate(get) {
  if (typeof window === 'undefined') return () => {};
  const on = () => { const e = get(); if (e && !e.ready()) e.start(); };
  window.addEventListener('pointerdown', on, true); window.addEventListener('keydown', on, true);
  return () => { window.removeEventListener('pointerdown', on, true); window.removeEventListener('keydown', on, true); };
}
// The effect modes' camera offsets: screenfx kick and punch plus a shake jitter hashed from a frame counter, so an
// fxseed screenshot repeats (60 6.11; render randomness never uses Math.random)
const jit = (n) => { const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s) - 0.5; };
function shakeOffsets(R) {
  R.fx.screen.cameraOffsets(R.so);
  const n = (R.shakeN = (R.shakeN || 0) + 1);
  R.off.x = R.so.kickX + jit(2 * n) * R.so.shake; R.off.z = R.so.kickY + jit(2 * n + 1) * R.so.shake; R.off.punch = R.so.punch;
  return R.off;
}
function hudAlpha(hud, a, fn) { const c = hud.ctx, was = c.globalAlpha; c.globalAlpha = a; fn(); c.globalAlpha = was; }
// floating comic callouts (60 5.1) for the effect modes: rise 30 px and fade over 1.2 s
function drawCallouts(hud, list, now, project) {
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i], age = now - c.t;
    if (age > 1.2) { list.splice(i, 1); continue; }
    const p = project(c.x, c.y);
    hudAlpha(hud, Math.min(1, (1.2 - age) / 0.4), () => hud.outlined(c.str, p.x, p.y - (24 + 30 * age) * hud.k, FONT_SIZE_CALLOUT, c.colour));
  }
}
function poolLines(hud, fx, prev, st) {   // live counts against capacity; a pool that skipped spawns in the last second in red
  if (!st.stats || !fx) return;
  const S = fx.stats(), k = hud.k, now = fx.time;
  let y = 60 * k;
  for (const key in S) {
    const [n, cap, sk] = S[key], p = prev[key] || (prev[key] = { sk, t: now, last: 0 });
    if (now - p.t >= 1) { p.last = sk - p.sk; p.sk = sk; p.t = now; }
    const warn = p.last > 0;
    hud.text(`${key.padEnd(9)} ${String(n).padStart(5)} / ${cap}`, 12 * k, y, 11, warn ? WARN : DIM, 'left', 600);
    if (warn) hud.text(`Too many sparkles! ${key} is full (${POOL_CAP[key] || cap}), skipped ${p.last}`, 170 * k, y, 11, WARN, 'left', 700);
    y += 14 * k;
  }
}

// ---------------------------------------------------------------- range: every item working for real
function setupRange(ctx) {
  const { q, st, hud, stage } = ctx;
  if (!q.has('ppu')) st.ppu = 1;
  const want = q.get('item', 'plasma');
  const S = {
    item: TECH[want] ? want : null, unknown: TECH[want] ? '' : want, mk: clamp(q.num('mk', 1) | 0, 1, 3),
    team: q.get('team') === 'enemy' ? 'enemy' : 'player', targets: [1, 3, 5].includes(q.num('targets', 3)) ? q.num('targets', 3) : 3,
    hull: HULLS[q.get('hull')] ? q.get('hull') : 'tricannon', sound: q.on('sound'), music: q.on('music'),
    cycle: Math.max(0, q.num('cycle', 0)), list: null, ci: 0, cycleT: 0, speed: clamp(q.num('speed', 1), 0.25, 4),
  };
  if (S.cycle > 0) {   // every weapon at Mk I and Mk III (cycleItems=all: all 17)
    const items = q.get('cycleItems') === 'all' ? RANGE_ITEMS : WEAPON_ITEMS;
    S.list = [];
    for (const it of items) for (const mk of [1, 3]) S.list.push([it, mk]);
    S.ci = Math.max(0, S.list.findIndex(([it, mk]) => it === S.item && mk === S.mk));
    [S.item, S.mk] = S.list[S.ci];
  }
  const R = { M: null, W: null, fx: null, layer: null, sky: null, router: null, engine: engineOf(ctx.audio), ownEngine: false, err: '', loading: true,
    dummies: [], attacker: null, controls: null, acc: 0, readyT: 0, pressT: -9, heavyT: 0, recent: [], counts: {}, callouts: [], pools: {},
    cam: { focus: { x: RANGE_G[0], y: RANGE_G[1] }, pxPerUnit: 1 }, off: { x: 0, z: 0, punch: 0 }, so: { shake: 0, kickX: 0, kickY: 0, punch: 0 },
    musicVol: 0, gate: null, view: { x: 0, y: 0, halfW: 640 }, sz: new THREE.Vector2(), walkT: 0 };
  ctx.setTitle('');
  ctx.setBounds({ cx: RANGE_G[0] + 150, cz: RANGE_G[1], w: 1000, h: 560 });

  Promise.all([loadFxStack(), import('../sim/game.js'), import('../sim/scenarios.js'), import('../sim/enemies.js'), import('../sim/crew.js'),
    import('../sim/ships.js'), import('../sim/world.js'), S.sound ? loadAudio() : null])
    .then(([stack, game, scen, enemies, crew, ships, world, audioMods]) => {
      if (R.disposed) return;
      R.M = { stack, game, scen, enemies, crew, ships, world, audioMods };
      if (audioMods) {
        if (!R.engine) { R.engine = new audioMods.engine.GameAudio(); R.ownEngine = true; }
        R.router = new audioMods.router.AudioRouter(R.engine);
        R.musicVol = R.engine.musicVol;
        if (!S.music) R.engine.setMusicVol(0);
        R.gate = soundGate(() => R.engine);
      }
      const fxm = stack.fx;
      R.layer = new ShipLayer(ctx.scene, { cache: stage.cache });
      R.sky = new stack.sky.SkyLayer(ctx.scene);
      R.fx = new fxm.FxLayer({ seed: q.num('fxseed', 1337), renderer: ctx.renderer, views: (id) => R.layer.view(id), cache: stage.cache,
        onCallout: (str, x, y, colour) => R.callouts.push({ str, x, y, colour, t: R.fx ? R.fx.time : 0 }) });
      ctx.scene.add(R.fx.root);
      R.controls = crew.blankControls();
      R.controls.eng.smart = true;
      R.loading = false;
      rebuild();
    })
    .catch((e) => { R.err = `The firing range tripped over: ${e.message}`; R.loading = false; });

  const it = () => (S.item ? TECH[S.item] : null);
  // time per item in the cycle: a heavy needs a cooldown, a flight and its blast (kegs: arm, a walker and the chain)
  const slotOf = (id) => (TECH[id] && TECH[id].line === 'heavy' ? Math.max(S.cycle, id === 'kegs' ? 12 : 10) : S.cycle);
  function park(s, x, y, a) { s.x = x; s.y = y; s.vx = 0; s.vy = 0; s.a = a; s.rawAim = a; if (s.ctl) s.ctl.aim = a; }
  function rebuild() {
    const M = R.M;
    if (!M) return;
    R.dummies.length = 0; R.attacker = null; R.recent.length = 0; R.counts = {}; R.readyT = 0; R.pressT = -9; R.walkT = 0; R.kegShift = 0; R.armT = -1;
    if (!S.item) { R.W = null; R.layer.build(null); R.fx.build(null); return; }
    try {
      const W = (R.W = M.game.newWorld(7)), t = it(), rival = RIVAL[t.faction] || 'pirates', enemy = S.team === 'enemy';
      M.scen.buildScenario(W, { kind: 'range', item: enemy ? 'plasma' : S.item, mk: S.mk, hull: enemy ? 'tricannon' : S.hull, level: 5, fleet: rival });
      const p = W.player;
      for (let i = W.ships.length - 1; i >= 0; i--) if (W.ships[i] !== p) M.world.removeShip(W, W.ships[i]);
      park(p, RANGE_G[0], RANGE_G[1], 0);
      if (enemy) spawnAttacker(); else layDummies(rival);
      W.events.length = 0;
      R.layer.build(W); R.fx.build(W);
      if (R.router) R.router.reset();
      R.err = '';
    } catch (e) { R.err = `The firing range tripped over: ${e.message}`; R.W = null; }
  }
  function layDummies(rival) {
    const astern = S.item === 'kegs', dir = astern ? -1 : 1, n = S.targets === 1 ? 1 : 3, G = RANGE_G;
    for (let i = 0; i < n; i++) addDummy('fighter', rival, G[0] + dir * 300, G[1] + (i - (n - 1) / 2) * 200, i === (n - 1) / 2 && astern);
    if (S.targets === 5) { addDummy('bulwark', rival, G[0] + dir * 500, G[1] - 230, false); addDummy('frigate', rival, G[0] + dir * 500, G[1] + 230, false); }
  }
  function addDummy(type, f, x, y, walker) {
    const d = { type, f, hx: x, hy: y, ha: Math.atan2(RANGE_G[1] - y, RANGE_G[0] - x), id: -1, deadT: 0, walker };
    spawnDummy(d); R.dummies.push(d);
  }
  function spawnDummy(d) {   // a dummy holds still and never fires
    const s = R.M.enemies.spawnShip(R.W, d.type, d.f, 'E', d.hx, d.hy, 5, { a: d.ha, mode: 'park' });
    s.ai = null; d.id = s.id; d.deadT = 0; d.bornT = R.W.t;
  }
  function spawnAttacker() {   // the item on an AI frigate of its home faction (Mk I), hunting the parked Tri-Cannon
    const t = it(), fac = t.faction || 'men', M = R.M;
    const s = M.enemies.spawnShip(R.W, 'frigate', fac, 'E', RANGE_G[0] + 480, RANGE_G[1] + 60, 8, { mode: 'hunt', a: Math.PI });
    const tech = { gun: { id: 'plasma', mk: 1 }, heavy: null, defense: null, drive: null };
    tech[t.line] = { id: S.item, mk: 1 };
    s.tech = tech; M.ships.refreshStats(s); M.ships.readyAll(s);
    R.attacker = { id: s.id, deadT: 0, heavyT: 0 };
  }
  function flameOf(W, s) { for (let i = 0; i < W.flames.length; i++) if (W.flames[i].owner === s.id) return true; return false; }
  function readyFor(W, s, line) {
    if (line === 'heavy') return !(s.heavy && s.heavy.cd > 0) && !flameOf(W, s);
    const g = line === 'defense' ? s.gadget : s.maneuver;
    if (!g || !(g.cooldown > 0) || g.charge < g.cooldown) return false;
    return line === 'defense' ? !(s.overT > 0 || s.patchT > 0 || s.braceT > 0) : !(s.ramT > 0 || s.afterT > 0);
  }
  function aimTarget(W) {
    if (R.attacker) return W.byId.get(R.attacker.id) || null;
    let best = null;
    for (let i = 0; i < R.dummies.length; i++) {
      const s = W.byId.get(R.dummies[i].id);
      if (s && s.alive && (!best || i === 1)) best = s;
    }
    return best;
  }
  function stepSim() {
    const W = R.W, M = R.M, c = R.controls, p = W.player, t = it(), line = t.line, crew = S.team === 'player';
    c.weapons.heavy = false; c.eng.gadget = false; c.helm.maneuver = false;
    const tg = aimTarget(W);
    if (tg && p) { c.weapons.ax = tg.x - p.x; c.weapons.ay = tg.y - p.y; }
    c.weapons.fire = crew && line === 'gun';
    if (crew && line !== 'gun' && p && p.alive) {   // press every cooldown + 1 s
      R.readyT = readyFor(W, p, line) ? R.readyT + STEP_DT : 0;
      if (R.readyT >= 1) {
        R.readyT = 0; R.pressT = W.t;
        if (line === 'heavy') c.weapons.heavy = true; else if (line === 'defense') c.eng.gadget = true; else c.helm.maneuver = true;
        if (S.item === 'kegs') R.kegShift = ((R.kegShift || 0) + 1) % 4;   // the parked hull edges forward so its kegs lay a row
      }
    }
    if (p) p.energy = 100;
    if (!crew && R.attacker) {   // the AI uses the item on its own; a nudge if it has not for cooldown + 3 s
      const a = W.byId.get(R.attacker.id);
      if (a && a.alive && line !== 'gun' && readyFor(W, a, line)) {
        if ((R.attacker.heavyT += STEP_DT) > 3) { R.attacker.heavyT = 0; if (line === 'heavy') a.ctl.heavy = true; else if (line === 'defense') a.ctl.gadget = true; else a.ctl.maneuver = true; }
      } else R.attacker.heavyT = 0;
    }
    M.game.simStep(W, c, STEP_DT);
    upkeep(W, p);
  }
  function upkeep(W, p) {
    const k = Math.min(1, 3 * STEP_DT), wells = W.wells.length > 0;
    let armed = 0;
    for (let i = 0; i < W.kegs.length; i++) if (W.kegs[i].armed && !W.kegs[i].mine) armed++;
    if (armed && R.armT < 0) R.armT = W.t;   // the first keg armed: its victim sets off 1.5 s later
    for (const d of R.dummies) {
      const s = W.byId.get(d.id);
      if (!s || !s.alive) { if ((d.deadT += STEP_DT) >= 2) spawnDummy(d); continue; }
      if (d.walker && (armed >= 3 || (armed >= 1 && W.t - Math.max(R.armT, d.bornT) > 1.5))) {   // the kegs' victim walks into the field
        const tx = RANGE_G[0] - 60, ty = RANGE_G[1], dx = tx - s.x, dy = ty - s.y, dd = Math.hypot(dx, dy);
        if (dd > 5) { s.x += (dx / dd) * 55 * STEP_DT; s.y += (dy / dd) * 55 * STEP_DT; s.a = Math.atan2(dy, dx); }
        s.vx = 0; s.vy = 0;
        continue;
      }
      if (s.flungT > 0 || wells) continue;
      s.x += (d.hx - s.x) * k; s.y += (d.hy - s.y) * k; s.vx = 0; s.vy = 0;
      s.a += Math.atan2(Math.sin(d.ha - s.a), Math.cos(d.ha - s.a)) * k;
    }
    if (!p) return;
    if (!p.alive) { rebuild(); return; }
    if (p.hp < 0.35 * p.maxHp) p.hp = 0.35 * p.maxHp;   // the parked hull never dies
    const busy = p.ramT > 0 || p.afterT > 0 || p.flungT > 0 || W.t - R.pressT < 1.2 || wells;
    if (!busy || S.item === 'kegs') {
      const hx = RANGE_G[0] + (S.item === 'kegs' ? 75 * (R.kegShift || 0) : 0);
      p.x += (hx - p.x) * k * 0.5; p.y += (RANGE_G[1] - p.y) * k; p.vx *= 1 - k; p.vy *= 1 - k;
      p.a += Math.atan2(Math.sin(-p.a), Math.cos(-p.a)) * k;
    }
    if (R.attacker) {
      const a = W.byId.get(R.attacker.id);
      if (!a || !a.alive) { if ((R.attacker.deadT += STEP_DT) >= 2) spawnAttacker(); }
    }
  }
  function setItem(i, mk) {
    if (i != null) S.item = RANGE_ITEMS[(i + RANGE_ITEMS.length) % RANGE_ITEMS.length];
    if (mk != null) S.mk = mk;
    S.unknown = '';
    rebuild();
  }
  function onKey(e) {
    const c = e.code;
    if (c === 'BracketRight' || c === 'BracketLeft') { const i = RANGE_ITEMS.indexOf(S.item); setItem((i < 0 ? 0 : i) + (c === 'BracketRight' ? 1 : -1), null); S.list = null; }
    else if (c === 'KeyM') { setItem(null, (S.mk % 3) + 1); S.list = null; }
    else if (c === 'KeyE') { S.team = S.team === 'enemy' ? 'player' : 'enemy'; rebuild(); }
    else if (c === 'KeyZ') { const i = ZOOMS.indexOf(st.ppu); st.ppu = ZOOMS[(i + 1) % ZOOMS.length]; }
    else return;
    e.preventDefault();
  }
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKey);

  function frame(dt) {
    const W = R.W, fx = R.fx;
    if (!fx) return;
    if (S.list && (S.cycleT += dt) >= slotOf(S.item)) {   // dev/weapons.html: the next weapon or mark
      S.cycleT = 0; S.ci = (S.ci + 1) % S.list.length;
      [S.item, S.mk] = S.list[S.ci];
      rebuild();
    }
    let n = 0;
    if (W) {
      R.acc += dt * S.speed;
      const most = Math.ceil(6 * S.speed);
      try { while (R.acc >= STEP_DT && n < most) { R.acc -= STEP_DT; stepSim(); n++; } } catch (e) { R.err = `The sim tripped over: ${e.message}`; R.W = null; }
      if (n === most) R.acc = 0;
    }
    const w = R.W;
    if (w) {
      const E = w.events;
      for (let i = 0; i < E.length; i++) {
        const ev = E[i];
        R.layer.event(ev); fx.event(ev);
        if (R.router) R.router.event(ev, w);
        if (!QUIET_EV.has(ev.type)) { R.recent.push(ev.type, w.t); R.counts[ev.type] = (R.counts[ev.type] || 0) + 1; }
      }
      E.length = 0;
      while (R.recent.length && w.t - R.recent[1] > 2) R.recent.splice(0, 2);
    }
    // the camera: the middle of the range, or between the parked hull and its attacker
    let fxX = RANGE_G[0] + (S.item === 'kegs' ? -1 : 1) * (S.targets === 5 ? 250 : 150), fxY = RANGE_G[1];
    if (w && R.attacker) { const a = w.byId.get(R.attacker.id), p = w.player; if (a && p) { fxX = (a.x + p.x) / 2; fxY = (a.y + p.y) / 2; } }
    const cf = R.cam.focus, e2 = Math.min(1, dt * 3);
    cf.x += (fxX - cf.x) * e2; cf.y += (fxY - cf.y) * e2;
    ctx.focus(cf.x, cf.y);
    ctx.renderer.getSize(R.sz);
    const k = Math.min(R.sz.x / 1280, R.sz.y / 720) || 1;
    R.cam.pxPerUnit = (st.ppu || 1) * k;
    fx.setViewSize(R.sz.x, R.sz.y);
    const simDt = n * STEP_DT;
    R.layer.sync(w, simDt, dt, R.cam);
    R.sky.sync(w, simDt, dt, R.cam);
    fx.sync(w, simDt, dt, R.cam);
    if (R.router && w) { R.view.x = cf.x; R.view.y = cf.y; R.view.halfW = R.sz.x / 2 / R.cam.pxPerUnit; R.router.frame(w, dt, R.view, 'play'); }
  }
  function offsets() { return R.fx ? shakeOffsets(R) : null; }
  function overlay(h) { if (R.fx) R.fx.screen.draw(h.ctx, null, null); }
  function labels(h) {
    const k = h.k, cx = h.W / 2, t = it();
    if (R.loading) { h.outlined('Setting up the firing range...', cx, h.H / 2, 22, HEAD); return; }
    if (R.err) h.outlined(R.err, cx, h.H / 2, 18, WARN);
    if (!t) { h.outlined(`Nothing to fire! Pick an item with [ and ].${S.unknown ? ` (${S.unknown}?)` : ''}`, cx, h.H / 2, 22, HEAD); return; }
    const seen = [];
    for (let i = 0; i < R.recent.length; i += 2) if (!seen.includes(R.recent[i])) seen.push(R.recent[i]);
    const mkTxt = S.team === 'enemy' ? 'Mk I' : MK[S.mk - 1];
    h.outlined(`${t.name} · ${mkTxt}${seen.length ? ' · ' + seen.slice(0, 9).join(', ') : ''}`, cx, 26 * k, 18, HEAD);
    const sub = S.team === 'enemy' ? `On an AI ${FACTIONS[t.faction || 'men'].short} frigate, hunting a parked Tri-Cannon (hostile colours)`
      : `${HULLS[S.hull].name} · ${S.targets} target${S.targets > 1 ? 's' : ''}${S.list ? ` · auto ${S.ci + 1} of ${S.list.length}` : ''}`;
    h.outlined(sub, cx, 50 * k, 13, LABEL);
    const by = h.H - (st.stats ? 44 : 18) * k;   // above the gallery's own stats line
    h.outlined(`[ ] item · M mark · E team · Z zoom (ppu ${(st.ppu || 1).toFixed(1)})`, cx, by, 12, DIM);
    if (R.engine && S.sound && !R.engine.ready()) h.outlined('Click anywhere to switch the sound on.', cx, by - 22 * k, 14, GOOD);
    if (R.fx) drawCallouts(h, R.callouts, R.fx.time, ctx.project);
    poolLines(h, R.fx, R.pools, st);
  }
  function dispose() {
    R.disposed = true;
    if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey);
    if (R.gate) R.gate();
    if (R.router) R.router.reset();
    if (R.engine) { if (R.ownEngine) R.engine.stop(); else R.engine.setMusicVol(R.musicVol); }
    if (R.layer) R.layer.dispose();
    if (R.sky) R.sky.dispose();
    if (R.fx) R.fx.dispose();
  }
  function report() {
    return { item: S.item, mk: S.mk, team: S.team, ready: !R.loading && !!R.W, err: R.err, events: R.counts,
      pools: R.fx ? R.fx.stats() : null, ships: R.W ? R.W.ships.length : 0 };
  }
  return { frame, dispose, overlay, labels, offsets, report };
}

// ---------------------------------------------------------------- fx: every play() recipe on a loop
const FX_SHIPISH = /^(shield|station|damage|hit|collision|ram|lastStand|boom\.(disint|bounty|crew)|status|reel|tele|focus|arc|gadget|maneuver|aegis|nanostitch|plate|smoke|blink|springy|boosters|overcharge|patchup|brace|boing|afterburn|ramspeed|invuln|flung|disabled|asleep|glitter|burn|bubbled|stun|jammed)/;
const FX_SRC = { plasma: 'tricannon', disint: 'men2', bubble: 'plush2', storm: 'fantasy2', scrap: 'pirates2', singularity: 'men2', swarm: 'plush2', dragonfire: 'fantasy2', kegs: 'pirates2', mine: 'tricannon' };
const FX_SOUND = [   // world and tech ids: the sound that goes with them in sound=1 (weapon ids use weapons.SOUND_OF)
  [/^boom\.XS/, 'pop'], [/^boom\.(S|disint|bounty)/, 'boomS'], [/^boom\.(M|deathM)/, 'boom'], [/^boom\.(L|deathL|crew)/, 'boomL'],
  [/^shield\.arcDown/, 'arcDown'], [/^shield\.arcUp/, 'arcUp'], [/^shield\.barrier/, 'barrier'], [/^shield/, 'shield'],
  [/^station\.online/, 'stationOn'], [/^station/, 'stationOff'], [/^hit/, 'hit'], [/^collision\.boing/, 'springBump'], [/^collision/, 'collision'],
  [/^crash\.rock/, 'rockBump'], [/^crash\.planet/, 'fluffBump'], [/^ram/, 'ram'], [/^bonk/, 'bonk'], [/^warp/, 'warp'], [/^incoming/, 'incoming'],
  [/^lastStand/, 'lastStand'], [/^spark/, 'pop'], [/^mine\.boom/, 'mineBoom'],
];
function fxSoundOf(id, weapons) {
  if (weapons.SOUND_OF[id]) return weapons.SOUND_OF[id];
  for (const [re, name] of FX_SOUND) if (re.test(id)) return name;
  return null;
}
function fakeShip(id, model, x, y, a, o) {
  const A = ANCHORS[model];
  return Object.assign({ id, model, x, y, a, vx: 0, vy: 0, radius: A ? A.R0 : 26, type: 'fighter', faction: 'men', team: 'E', cls: A ? A.cls || 0 : 1, alive: true,
    hp: 100, maxHp: 100, shCap: 60, shFore: 34, shAft: 26, capFore: 34, capAft: 26, foreShare: 0.55, focus: 'even', thrusting: 0,
    burnT: 0, stunT: 0, jamT: 0, overT: 0, ramT: 0, afterT: 0, braceT: 0, patchT: 0, invuln: 0, bubStage: 0, flungT: 0,
    stations: ['helm', 'engine', 'reactor', 'guns', 'heavy'].map((k, i) => ({ id: k, lx: [12, -20, -8, 16, -4][i], ly: [0, 0, 0, 6, -6][i], offline: false, integ: 100 })),
    tech: { gun: { id: 'plasma', mk: 1 }, heavy: null, defense: null, drive: null }, gun: { on: false, heat: 0 }, heavy: { cd: 0, cdMax: 0 },
    gadget: { charge: 0, cooldown: 0, charges: 1, activeT: 0, activeMax: 5 }, maneuver: { charge: 0, cooldown: 0, charges: 1, activeT: 0, activeMax: 1 } }, o);
}
function setupFx(ctx) {
  const { q, st, stage } = ctx;
  const want = q.get('id', 'all'), all = want === 'all', mk = clamp(q.num('mk', 2) | 0, 1, 3);
  const R = { M: null, fx: null, sky: null, engine: engineOf(ctx.audio), ownEngine: false, gate: null, err: '', loading: true, page: Math.max(0, q.num('page', 0) | 0),
    id: want, cells: [], w: null, viewsById: new Map(), callouts: [], pools: {}, cam: { focus: { x: 0, y: 0 }, pxPerUnit: 1 }, loops: [], sz: new THREE.Vector2(),
    off: { x: 0, z: 0, punch: 0 }, so: { shake: 0, kickX: 0, kickY: 0, punch: 0 } };
  if (!all && !q.has('ppu')) st.ppu = 1;
  ctx.setTitle('');
  Promise.all([loadFxStack(), q.on('sound') ? loadAudio() : null]).then(([stack, audioMods]) => {
    if (R.disposed) return;
    R.M = { stack, audioMods };
    if (audioMods) {
      if (!R.engine) { R.engine = new audioMods.engine.GameAudio(); R.ownEngine = true; }
      R.musicVol = R.engine.musicVol; R.engine.setMusicVol(0);
      R.gate = soundGate(() => R.engine);
    }
    R.sky = new stack.sky.SkyLayer(ctx.scene);
    R.fx = new stack.fx.FxLayer({ seed: q.num('fxseed', 1337), renderer: ctx.renderer, views: (id) => R.viewsById.get(id) || null, cache: stage.cache,
      onCallout: (str, x, y, colour) => R.callouts.push({ str, x, y, colour, t: R.fx ? R.fx.time : 0 }) });
    ctx.scene.add(R.fx.root);
    R.loading = false;
    build();
  }).catch((e) => { R.err = `The sparkle stage tripped over: ${e.message}`; R.loading = false; });

  function idsOnPage() {
    const ids = R.M.stack.fx.FX_IDS;
    if (all) return ids.slice(R.page * 8, R.page * 8 + 8);
    return [R.id];
  }
  function pages() { return Math.max(1, Math.ceil(R.M.stack.fx.FX_IDS.length / 8)); }
  function build() {
    stage.clear();
    R.viewsById.clear();
    const beams = []; beams.n = 0;
    const w = (R.w = { t: 0, ships: [], byId: new Map(), player: null, planets: [{ x: 99999, y: 99999, radius: 210, color: '#f2a65a' }], asteroids: [], props: [], bodies: [],
      shots: [], bubbles: [], rockets: [], torps: [], wells: [], kegs: [], flames: [], puffs: [], clouds: [], decoys: [], beams, events: [] });
    const ids = idsOnPage(), weapons = R.M.stack.weapons, known = R.M.stack.fx.FX_IDS;
    R.cells = [];
    const add = (model, x, y, a, o, tech) => {
      const v = stage.addShip({ model, livery: o.faction || 'adv', emblem: !!o.emblem, x, z: y, a, type: o.type === 'player' ? undefined : o.type || 'fighter', tech: tech || {}, label: '' });
      const g = stage.views[stage.views.length - 1], s = fakeShip(g.p.id, model, x, y, a, o);
      w.ships.push(s); w.byId.set(s.id, s); R.viewsById.set(s.id, v);
      return s;
    };
    ids.forEach((id, i) => {
      const cx = all ? ((i % 4) - 1.5) * 560 : 0, cy = all ? (Math.floor(i / 4) - 0.5) * 470 : 0;
      const cell = { id, x: cx, y: cy, t: 0.3 + i * 0.12, every: /\.(L|deathL|crew)|death|warp|incoming|heat|horizon|well|cone|chain|sticky|torpedo|swallow/.test(id) ? 3.8 : 2.6,
        known: known.includes(id), src: null, tgt: null, ship: null };
      if (weapons.WEAPON_FX_IDS.includes(id)) {
        const tech = id.split('.')[0], fac = TECH[tech] ? TECH[tech].faction || 'adv' : 'adv', rival = RIVAL[fac] || 'pirates', line = TECH[tech] ? TECH[tech].line : 'gun';
        cell.src = add(FX_SRC[tech] || 'tricannon', cx - 150, cy, 0, { team: 'P', isPlayer: true, faction: fac === 'adv' ? null : fac, type: 'player', shCap: 0 }, TECH[tech] ? { [line]: { id: tech, mk } } : {});
        cell.tgt = add(`fighter_${rival}`, cx + 140, cy, Math.PI, { faction: rival, emblem: true });
      } else if (FX_SHIPISH.test(id)) cell.ship = add('men2', cx, cy, 0.3 * (i - 4), { faction: 'men', type: 'frigate', emblem: true, hp: 50 });
      R.cells.push(cell);
    });
    // the player for world.js's crew-only beats: the first firer, else a far-away stand-in
    w.player = R.cells.find((c) => c.src) ? R.cells.find((c) => c.src).src : fakeShip(-7, 'tricannon', 99999, 99999, 0, { team: 'P', isPlayer: true });
    if (all) ctx.setBounds({ cx: 0, cz: -20, w: 4 * 560 - 60, h: 2 * 470 + 60 }); else ctx.setBounds({ cx: 0, cz: 0, w: 760, h: 420 });
    R.fx.build(w);
  }
  function play(c) {
    const fx = R.fx;
    if (!c.known) return;
    const o = c.src ? { x: c.x, y: c.y, ship: c.src, target: c.tgt, player: true, mk }
      : { x: c.x, y: c.y, a: 0.4, r: c.ship ? c.ship.radius : 30, ship: c.ship, other: c.ship, faction: 'men', player: false, target: { x: c.x + 200, y: c.y, vx: 0, vy: 0 }, dist: 300, mk };
    if (c.tgt) { c.tgt.hp = c.tgt.maxHp; c.tgt.burnT = 0; c.tgt.bubStage = 0; c.tgt.shFore = c.tgt.capFore; c.tgt.shAft = c.tgt.capAft; }
    fx.play(c.id, o);
    const e = R.engine, name = e && e.ready() ? fxSoundOf(c.id, R.M.stack.weapons) : null;
    if (!name) return;
    if (name.startsWith('loop:')) { const l = name.slice(5); e.setLoop(l, 1); R.loops.push({ l, t: 1.6 }); } else e.sfx(name, 0.9);
  }
  function onKey(e) {
    if (e.code !== 'BracketRight' && e.code !== 'BracketLeft') return;
    const d = e.code === 'BracketRight' ? 1 : -1;
    if (!R.M) return;
    if (all) R.page = (R.page + d + pages()) % pages();
    else { const ids = R.M.stack.fx.FX_IDS, i = ids.indexOf(R.id); R.id = ids[(Math.max(0, i) + d + ids.length) % ids.length]; }
    build();
    e.preventDefault();
  }
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKey);
  function frame(dt) {
    const fx = R.fx, w = R.w;
    if (!fx || !w) return;
    const frozen = st.frozen && fx.time >= st.t0, d = frozen ? 0 : dt;
    w.t += d;
    for (const c of R.cells) if ((c.t -= d) <= 0) { c.t = c.every; play(c); }
    for (let i = R.loops.length - 1; i >= 0; i--) { const L = R.loops[i]; if ((L.t -= dt) <= 0) { if (R.engine) R.engine.setLoop(L.l, 0); R.loops.splice(i, 1); } }
    ctx.renderer.getSize(R.sz);
    const k = Math.min(R.sz.x / 1280, R.sz.y / 720) || 1;
    R.cam.focus.x = 0; R.cam.focus.y = 0; R.cam.pxPerUnit = (st.ppu || 0.5) * k;
    fx.setViewSize(R.sz.x, R.sz.y);
    w.events.length = 0;
    R.sky.sync(w, d, d, R.cam);
    fx.sync(w, d, d, R.cam);
  }
  function offsets() { return R.fx ? shakeOffsets(R) : null; }
  function overlay(h) { if (R.fx) R.fx.screen.draw(h.ctx, null, null); }
  function labels(h) {
    const k = h.k, cx = h.W / 2;
    if (R.loading) { h.outlined('Warming up the sparkles...', cx, h.H / 2, 22, HEAD); return; }
    if (R.err) { h.outlined(R.err, cx, h.H / 2, 18, WARN); return; }
    for (const c of R.cells) {
      const p = ctx.project(c.x, c.y + (all ? 150 : 170));
      h.outlined(c.known ? c.id : `No such sparkle: ${c.id}`, p.x, p.y, all ? 14 : 18, c.known ? LABEL : WARN);
    }
    h.outlined(all ? `Effects · page ${R.page + 1} of ${pages()} · [ and ] turn the page` : `Effect: ${R.id} · [ and ] for the next one`, cx, 24 * k, 17, HEAD);
    if (R.engine && q.on('sound') && !R.engine.ready()) h.outlined('Click anywhere to switch the sound on.', cx, h.H - 40 * k, 14, GOOD);
    drawCallouts(h, R.callouts, R.fx.time, ctx.project);
    poolLines(h, R.fx, R.pools, st);
  }
  function dispose() {
    R.disposed = true;
    if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey);
    if (R.gate) R.gate();
    if (R.engine) { for (const L of R.loops) R.engine.setLoop(L.l, 0); if (R.ownEngine) R.engine.stop(); else R.engine.setMusicVol(R.musicVol); }
    if (R.sky) R.sky.dispose();
    if (R.fx) R.fx.dispose();
  }
  function report() { return { ids: R.cells.map((c) => c.id), unknown: R.cells.filter((c) => !c.known).map((c) => c.id), page: R.page, pools: R.fx ? R.fx.stats() : null, ready: !R.loading && !R.err }; }
  return { frame, dispose, overlay, labels, offsets, report };
}

// ---------------------------------------------------------------- sfx: the sound test
const SFX_SHORT = { 'Main guns and heavy weapons': 'Guns and heavies', 'Gadgets, maneuvers and telegraphs': 'Gadgets and maneuvers',
  'Shields, hull and status': 'Shields and hull', 'Explosions, collisions and the world': 'Booms and bumps',
  'Missions, pickups, shops and crew screens': 'Missions and shops' };
// a label cut to fit maxW px (an ellipsis when it must), in the font the HUD facade draws it with
function fitText(c, str, maxW, px, weight) {
  c.font = `${weight} ${Math.round(px)}px ${FONT}`;
  if (c.measureText(str).width <= maxW) return str;
  let s = str;
  while (s.length > 2 && c.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}
function setupSfx(ctx) {
  const { hud } = ctx;
  const R = { engine: engineOf(ctx.audio), ownEngine: false, mods: null, err: '', groups: [], rects: [], sel: 0, pitch: 1, last: '', lastT: -9, on: new Set(),
    arg: {}, gate: null, bar: null, t: 0, music: false, musicVol: 0.6 };
  ctx.setTitle('');
  loadAudio().then((mods) => {
    if (R.disposed) return;
    R.mods = mods;
    if (!R.engine) { R.engine = new mods.engine.GameAudio(); R.ownEngine = true; }
    R.musicVol = R.engine.musicVol || 0.6;
    R.engine.setMusicVol(0);
    const G = mods.sfx.SFX_GROUPS || { Sounds: mods.sfx.SFX_NAMES || [] };
    for (const t in G) R.groups.push({ title: SFX_SHORT[t] || t, kind: 'sfx', names: G[t] });
    R.groups.push({ title: 'Loops (click: on / off)', kind: 'loop', names: mods.engine.ENGINE_LOOPS });
    R.groups.push({ title: 'Fanfares', kind: 'sting', names: mods.music.STING_NAMES });
    R.groups.push({ title: 'Music moods', kind: 'mood', names: ['music off', ...mods.music.MOOD_NAMES] });
  }).catch((e) => { R.err = `The sound box tripped over: ${e.message}`; });
  const FACS = ['men', 'plush', 'fantasy', 'pirates'];
  function play(g, name) {
    const e = R.engine;
    if (!e) return;
    if (!e.ready()) e.start();
    R.last = name; R.lastT = R.t;
    if (g.kind === 'sfx') {
      const A = R.mods.sfx.SFX_ARGS && R.mods.sfx.SFX_ARGS[name], i = (R.arg[name] = ((R.arg[name] ?? -1) + 1) % (A ? A.length : 1));
      e.sfx(name, 1, R.pitch, 0, A ? A[i] : undefined);
    } else if (g.kind === 'loop') {
      const on = !R.on.has(name);
      if (on) R.on.add(name); else R.on.delete(name);
      e.setLoop(name, on ? 1 : 0, R.pitch);
    } else if (g.kind === 'sting') {
      const i = (R.arg[name] = ((R.arg[name] ?? -1) + 1) % 4);
      e.sting(name, name === 'bossPhase' ? 2 + (i % 2) : FACS[i]);
    } else if (name === 'music off') { R.music = false; e.setMusicVol(0); }
    else { R.music = true; e.setMusicVol(R.musicVol); e.setMood(name); }
  }
  function layout(h) {   // columns that flow top to bottom: group heads, then a button per name
    const k = h.k, top = 92 * k, bottom = h.H - 30 * k, gap = 8 * k, mx = 24 * k;
    for (let cols = 8, rh = 17 * k; cols <= 12; cols++, rh *= 0.94) {   // more, shorter columns until it all fits
      const cw = (h.W - 2 * mx) / cols;
      let x = mx, y = top;
      R.rects.length = 0;
      for (const g of R.groups) {
        if (y + rh * 2 > bottom) { x += cw; y = top; }
        R.rects.push({ head: g.title, x, y, w: cw - 6 * k, h: rh });
        y += rh + 2 * k;
        for (const name of g.names) {
          if (y + rh > bottom) { x += cw; y = top; }
          R.rects.push({ g, name, x, y, w: cw - 6 * k, h: rh - 2 * k });
          y += rh;
        }
        y += gap;
      }
      if (x + cw <= h.W - mx + 1) break;
    }
    R.bar = { x: h.W / 2 - 160 * k, y: 62 * k, w: 320 * k, h: 10 * k };
  }
  function hit(px, py) {
    const b = R.bar;
    if (b && px >= b.x - 6 && px <= b.x + b.w + 6 && py >= b.y - 8 && py <= b.y + b.h + 8) { R.pitch = Math.round((0.5 + 1.5 * clamp((px - b.x) / b.w, 0, 1)) * 20) / 20; return; }
    for (let i = 0; i < R.rects.length; i++) {
      const r = R.rects[i];
      if (r.g && px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) { R.sel = i; play(r.g, r.name); return; }
    }
  }
  const onDown = (e) => hit(e.clientX, e.clientY);
  function onKey(e) {
    const c = e.code;
    const items = R.rects;
    if (!items.length) return;
    const step = (d) => { let i = R.sel; do { i = (i + d + items.length) % items.length; } while (!items[i].g); R.sel = i; };
    if (c === 'ArrowDown') step(1); else if (c === 'ArrowUp') step(-1);
    else if (c === 'ArrowRight' || c === 'ArrowLeft') { const cur = items[R.sel]; let best = R.sel, bd = Infinity; for (let i = 0; i < items.length; i++) { const r = items[i]; if (!r.g || (c === 'ArrowRight' ? r.x <= cur.x + 1 : r.x >= cur.x - 1)) continue; const d = Math.abs(r.y - cur.y) + Math.abs(r.x - cur.x) * 0.2; if (d < bd) { bd = d; best = i; } } R.sel = best; }
    else if (c === 'Enter' || c === 'Space') { const r = items[R.sel]; if (r && r.g) play(r.g, r.name); }
    else if (e.key === ',' || e.key === '<' || c === 'Comma') R.pitch = Math.max(0.5, Math.round((R.pitch - 0.05) * 20) / 20);
    else if (e.key === '.' || e.key === '>' || c === 'Period') R.pitch = Math.min(2, Math.round((R.pitch + 0.05) * 20) / 20);
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  if (typeof window !== 'undefined') { window.addEventListener('pointerdown', onDown); window.addEventListener('keydown', onKey, true); }
  function frame(dt) { R.t += dt; }
  function labels(h) {
    const k = h.k, cx = h.W / 2, c = h.ctx;
    h.outlined('Sound test! Click a button, make a noise.', cx, 26 * k, 20, HEAD);
    if (R.err) { h.outlined(R.err, cx, h.H / 2, 18, WARN); return; }
    if (!R.groups.length) { h.outlined('Tuning the kazoos...', cx, h.H / 2, 18, LABEL); return; }
    layout(h);
    if (R.items0 == null) { R.items0 = 1; const i = R.rects.findIndex((r) => r.g); R.sel = Math.max(0, i); }
    const b = R.bar;
    c.save();
    c.fillStyle = 'rgba(40,48,96,0.9)'; c.fillRect(b.x, b.y, b.w, b.h);
    c.fillStyle = '#ffd34d'; c.fillRect(b.x, b.y, b.w * ((R.pitch - 0.5) / 1.5), b.h);
    c.restore();
    h.outlined(`Pitch × ${R.pitch.toFixed(2)}   (, and . or click the bar)`, cx, b.y - 10 * k, 12, LABEL);
    for (let i = 0; i < R.rects.length; i++) {
      const r = R.rects[i];
      if (r.head) { h.text(fitText(c, r.head, r.w, 11 * k, 800), r.x, r.y + r.h / 2, 11, HEAD, 'left', 800); continue; }
      const lit = R.last === r.name && R.t - R.lastT < 0.4, on = r.g.kind === 'loop' && R.on.has(r.name), sel = i === R.sel;
      c.save();
      c.fillStyle = on ? 'rgba(141,255,168,0.28)' : lit ? 'rgba(255,211,77,0.35)' : 'rgba(24,30,66,0.85)';
      c.strokeStyle = sel ? '#ffd34d' : 'rgba(90,110,180,0.6)'; c.lineWidth = sel ? 2 : 1;
      c.beginPath(); c.roundRect(r.x, r.y, r.w, r.h, 4 * k); c.fill(); c.stroke();
      c.restore();
      h.text(fitText(c, r.name, r.w - 10 * k, 10.5 * k, 600), r.x + 6 * k, r.y + r.h / 2 + 1, 10.5, on ? GOOD : LABEL, 'left', 600);
    }
    if (R.engine && !R.engine.ready()) h.outlined('Click anywhere to switch the sound on.', cx, h.H - 14 * k, 14, GOOD);
    else if (R.last) h.outlined(`Playing: ${R.last}${R.music ? ` · music on` : ''}`, cx, h.H - 14 * k, 13, DIM);
  }
  function dispose() {
    R.disposed = true;
    if (typeof window !== 'undefined') { window.removeEventListener('pointerdown', onDown); window.removeEventListener('keydown', onKey, true); }
    if (R.engine) { for (const n of R.on) R.engine.setLoop(n, 0); if (R.ownEngine) R.engine.stop(); else R.engine.setMusicVol(R.musicVol); }
  }
  function report() { return { groups: R.groups.map((g) => [g.title, g.names.length]), buttons: R.rects.filter((r) => r.g).length, ready: !!(R.engine && R.engine.ready()) }; }
  return { frame, dispose, labels, report };
}
