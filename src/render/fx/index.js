// FxLayer (60 §6, 90 8.2 and 8.4): the scene layer that owns every effect pool and the shield domes, routes sim events
// to effect recipes, draws the world lists every frame, and offers frameQuad to ship views and props.
//
// Exports
//   FxLayer(opts)            opts: { shared (light.js SHARED by default), screen (screenfx by default), seed (fxRand),
//                            views: (shipId) => ShipView | null (for setFlash / setGhost / pose / anchorWorld, and the
//                            cached geometry the smokescreen decoy and the BLINK blueprint are made from; optional),
//                            cache: a ShipCache to bake decoy / blueprint geometry from when a ship has no view (optional),
//                            onCallout(str, x, y, colour): the comic callouts of 60 5.1 ("GOOD AS NEW!", "CLANG!",
//                            "OVER HERE!", "NOPE!"); the wiring points it at hud.floatText (optional),
//                            renderer or maxPointSize: the GPU's largest point sprite (ALIASED_POINT_SIZE_RANGE, 60 6.4),
//                            read once; particles never ask for more (400 px until it is known) }
//     .setMaxPointSize(px)   the same, later (scene.js can call it once it has a renderer)
//     .root                  THREE.Group: add it to the scene once. 8 draw calls at most (+1 while escape pods fly, +2 per
//                            live smokescreen decoy, +1 per BLINK blueprint, 6 of those at most: 60 6.1);
//                            fx/weapons.js adds its projectile meshes inside the 14 of 60 6.1. Empty batches are hidden
//     .build(w)              new world (new game, load): forget every effect silently
//     .sync(w, simDt, fxDt, cam)   once per rendered frame, after the other layers (so their frameQuads land this frame).
//                            cam = { focus: {x, y}, pxPerUnit } (camera.js); fxDt drives every effect, simDt is 0 while
//                            the sim is held. Also calls screen.update(fxDt, w). Allocates no objects; particle spawns,
//                            ribbon heads and the hull decals write the pools' arrays directly (world.js pePut, ribHead,
//                            decalsUpdate), so only a few hundred bytes of boxed numbers a frame are left in a busy fight
//                            (the stand-in 'shots' draw boxes about 30 B per live shot until fx/weapons.js replaces it;
//                            per-frame paths should pass numbers in scratch arrays)
//     .event(ev)             every sim event, in order (scene.event forwards them)
//     .play(id, opts)        stage one effect by id (gallery / dev pages): opts { x, y, a, r, faction, ship, player, ... }.
//                            It never writes a ship of a live sim world (w.rng): such a ship is staged on a copy
//     .frameQuad(shape, x, y, z, sx, sy, rot, colour, alpha, param, flat, minPx, alphaBlend, pitch)
//                            one quad for this frame only, in three.js world coordinates (y up; sim y is z). shape is a
//                            SHAPE name or id, colour a THREE.Color. Additive below y 0 goes to the under batch. flat 1 lies
//                            on the plane in the classic view and turns to the eye in 3D mode, flat 2 lies there in both;
//                            pitch (3D mode) is the climb of a long quad's axis
//     .fp                    true in 3D mode (91): sync reads cam.fp (fpcams.js' cull object), else w.fp. Recipes that need a
//                            different figure from inside the plane test it; everything else is turned by the shaders
//                            (pools.js FP3)
//     .setOwnHidden(on)      3D mode only, sticky, on until told otherwise (scene.renderViews sets it per pane and lifts it
//                            afterwards). While on, what wraps the crew's own ship is left out: its
//                            exhaust, trails, muzzle clouds, smoke, status rings and dome, everything whose centre is inside
//                            0.75 to 1.35 of the ship's radius (shots and beams, own and enemy, are never left out). Its
//                            shield then shows from inside: a blow lights a curved film over the glass where it landed
//                            (shields.js), so the HUD needs none. Off: the ship is dressed as others see it (an outside
//                            camera). It only sets a uniform, so it may be called between two renders of one frame.
//                            It lifts itself while the crew's ship is gone, so their own explosion shows
//     .callout(str, x, y, colour)   a comic callout (60 5.1): crew moments only, at most one per 0.8 s (later ones are
//                            dropped); forwarded to opts.onCallout and kept in .calloutLog (last 4 { str, x, y, colour, t })
//     .setViewSize(w, h)     CSS size of the view (for the effect cull radius), .setQuality(mul) spawn-count multiplier
//     .stats()               { pool: [live, capacity, skipped] } for ?stats=1
//     .dispose()
//   FX_IDS                   every registered effect id (fills as modules register)
//   registry                 the hooks recipe modules use: recipe(id, fn(fx, opts)), on(evType, fn(fx, ev)),
//                            tick(fn(fx, w, simDt, fxDt)), draw(listName, fn(fx, w, list)) (last one wins), init(fn(fx))
//   DEFAULTS                 stand-in handlers a later module may unregister (DEFAULTS.shot: a plain muzzle flash)
//   registerFx(mod)          install a recipe module: it exports install(registry). fx/world.js and fx/tech.js are built
//                            in (tech.js replaces the stand-in drawers of w.clouds, w.decoys and w.puffs); fx/weapons.js
//                            is added with a static import + registerFx call in the wiring code (or the gallery). The
//                            built-ins install first whatever the order, so a later module's drawers always win; modules
//                            registered after an FxLayer was made get their init hooks run on its next sync
//   FQ, fqPut(quads)         the boxing-free frame-quad path for per-frame loops: fill the Float64Array FQ (shape, x, y, z,
//                            sx, sy, rot, r, g, b, a, param, flat, minPx, seed, pitch) and call fqPut(fx.qOver | qUnder | qAlpha):
//                            no double crosses a call (a double passed to a call V8 does not inline is boxed)
//   PE, FxLayer.pe(style, colour)   the same for a particle spawn: PE = (x, h, y, vx, vh, vy, sizeMul). FxLayer.p, burst
//                            and ringBurst fill PE themselves, so they draw exactly what Particles.emit would
//
// Event routing (90 section 6): FxLayer.event hands every event to the handlers registered for its type. world.js takes
// the general, impact, contact, status, telegraph, mission (5.11) and campaign moments (warp, respawn, hit, shield,
// arcDown, arcUp, station, boom, yield, lastStand, spark, focus, status, telegraph, collision, crash, ram, bonk, fling's
// pose, bossPhase, flare, convoySafe, incoming, shieldPop, scanTick, scanDone, pickup, pickupSeen, gate, boardTick,
// boarded, disabled, alarm, ui 'hail', mineBoom, pledge, fx 'confetti', text 'gold'); tech.js the item moments (gadget,
// gadgetEnd, maneuver, maneuverEnd, smoke, decoyHit, trailLit, fling, denied 'blocked', ram for Bull Rush, the BRACE and
// PATCH-UP reactions to hit / shield / collision, shot for Sucker Punch); fx/weapons.js the main-gun and heavy events.
//
// Coordinates: the recipe helpers below take sim-plane positions (x, y) and a height h; three.js gets (x, h, y).
// Heights follow 60 3.6: decals -8..-6, ribbons -2, ships 0, shots 3, explosion cores and sparks 4..10.
// In 3D mode those stay heights above the thing they belong to: event() adds ev.z, the per-ship loops add s.z and after()
// remembers the height a beat was made at, all through pools.js' FPX[0]. anchor, anchorF and stationPos answer relative to it.
import * as THREE from '../../../vendor/three.module.min.js';
import { SHARED } from '../light.js';
import { ANCHORS } from '../../sim/anchors.js';
import { FACTIONS } from '../../sim/data.js';
import { Particles, FxQuads, Lightning, Ribbons, Debris, Decals, SHAPE, GLYPH, fxSeed, fxRand, fxRandN, FXR, hyp, pstyle, uniformsFrom, FP3, FPX, KEEP, setFp3 } from './pools.js';
import { ShieldBatch, newShieldState } from './shields.js';
import { screenfx } from '../screenfx.js';
import * as worldFx from './world.js';
import { PE, AP, pePut, decalsUpdate } from './world.js';
import * as techFx from './tech.js';

const TAU = Math.PI * 2;
const SMOKE_X = [-0.3, 0.2, -0.55], SMOKE_Z = [0.2, -0.25, -0.1];   // the stand-in smoke anchors (fractions of R0)

// ---------------------------------------------------------------- registry
const REG = { recipes: new Map(), ids: [], on: Object.create(null), ticks: [], drawNames: [], drawFns: [], inits: [], mods: new Set(), owner: new Map(), cur: null };
export const FX_IDS = REG.ids;
export const registry = {
  // an id belongs to one module: a second module registering it would silently replace the first one's look
  recipe(id, fn) {
    const was = REG.owner.get(id);
    if (was !== undefined && was !== REG.cur) console.warn(`fx: effect id '${id}' is registered by two modules; the later one wins`);
    if (!REG.recipes.has(id)) REG.ids.push(id);
    REG.recipes.set(id, fn); REG.owner.set(id, REG.cur);
  },
  on(type, fn) { (REG.on[type] || (REG.on[type] = [])).push(fn); },
  off(type, fn) { const L = REG.on[type]; if (L) { const i = L.indexOf(fn); if (i >= 0) L.splice(i, 1); } },
  tick(fn) { REG.ticks.push(fn); },
  draw(list, fn) { const i = REG.drawNames.indexOf(list); if (i >= 0) REG.drawFns[i] = fn; else { REG.drawNames.push(list); REG.drawFns.push(fn); } },
  init(fn) { REG.inits.push(fn); },
};
export function registerFx(mod) {
  ensureBuiltins();   // the built-ins first, so a module registered before the first FxLayer still wins its drawers
  if (!mod || REG.mods.has(mod) || typeof mod.install !== 'function') return;
  REG.mods.add(mod);
  REG.cur = mod;
  try { mod.install(registry); } finally { REG.cur = null; }
}
let builtins = false;
function ensureBuiltins() {
  if (builtins) return;
  builtins = true;
  installLists(registry);
  registerFx(worldFx);
  registerFx(techFx);
}

// the boxing-free frame-quad path lives in world.js (tech.js uses it too); re-exported here, with the particle-spawn
// scratch PE (x, h, y, vx, vh, vy, sizeMul) that FxLayer.pe(style, colour?) reads
export { FQ, fqPut, PE, AP } from './world.js';

// ---------------------------------------------------------------- shared constants
const C = (h) => new THREE.Color(h);
const FCOL = {};
for (const id in FACTIONS) FCOL[id] = C(FACTIONS[id].color);
const COL = {
  white: C('#ffffff'), plasma: C('#59f0ff'), hostile: C('#ff3b2e'), disint: C('#ff4df0'), disintHalo: C('#8a2bff'),
  pellet: C('#ff8a3d'), pelletCore: C('#5a5f6e'), bubble: C('#9ff3ff'), bubbleH: C('#ff6a5a'), rocket: C('#ff9fd6'),
  torp: C('#b56bff'), black: C('#05040a'), wood: C('#8a5a2b'), gold: C('#ffd34d'), fire: C('#ff8a2a'), smoke: C('#6f6a8c'),
  cardboard: C('#c9a26b'), mint: C('#8dffa8'),
};
const EMPTY = Object.freeze({}), SCH = 9;   // SCH: a scheduled beat is its delay, seven numbers and the height it was made at
const _a = { x: 0, y: 0, z: 0 };
const PROW0 = Object.freeze([0, 0, 0]);   // "no prow anchor": the nose at R0 (frozen like ANCHORS, so reads stay monomorphic)

// the largest point sprite the GPU draws (WebGL ALIASED_POINT_SIZE_RANGE[1]), or 0 when there is no renderer
function readMaxPoint(r) {
  try { const gl = r && r.getContext && r.getContext(); const v = gl && gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE); return v ? v[1] : 0; } catch { return 0; }
}
// live shield generators feeding outpost `id` (gen.host), for the barrier's brightness
function liveGens(L, id) { let n = 0; for (let i = 0; i < L.length; i++) { const g = L[i]; if (g.type === 'gen' && g.host === id && g.alive !== false) n++; } return n; }

// ---------------------------------------------------------------- the layer
export class FxLayer {
  constructor(opts = {}) {
    ensureBuiltins();
    const U = (this.U = uniformsFrom(opts.shared || SHARED));
    this.screen = opts.screen || screenfx;
    this.views = opts.views || null;
    this.cache = opts.cache || null;
    this.onCallout = opts.onCallout || null;
    this.calloutT = -9; this.calloutN = 0;
    this.calloutLog = []; for (let i = 0; i < 4; i++) this.calloutLog.push({ str: '', x: 0, y: 0, colour: '', t: -9 });
    if (opts.seed != null) fxSeed(opts.seed);
    this.root = new THREE.Group(); this.root.name = 'FxLayer';
    this.pAdd = new Particles(4500, true, U);
    this.pAlpha = new Particles(1350, false, U);
    this.qOver = new FxQuads(1792, 'add', U, 40);
    this.qUnder = new FxQuads(512, 'add', U, 0);
    this.qAlpha = new FxQuads(768, 'alpha', U, 10);
    this.bolts = new Lightning(20);
    this.ribbons = new Ribbons(96, U);
    this.debris = new Debris(240);
    this.decals = new Decals(64);
    this.shields = new ShieldBatch(48);
    this.root.add(this.qUnder.mesh, this.ribbons.mesh, this.qAlpha.mesh, this.pAlpha.points, this.shields.mesh, this.qOver.mesh, this.pAdd.points, this.debris.mesh);
    this.w = null; this.time = 0; this.frame = 0; this.quality = 1;
    this.recs = []; this.byId = new Map();
    this.focusX = 0; this.focusY = 0; this.ppx = 1; this.viewW = 1280; this.viewH = 720; this.cullR = 2600; this.cull2 = 2600 * 2600;
    this.player = null;
    this.ext = {};                       // per-module state (pods, incoming warnings, ...)
    // scheduler: delayed beats without closures (fn refs + numbers)
    this.schedN = 0; this.schedFn = new Array(64).fill(null); this.schedD = new Float32Array(64 * SCH);
    this.fp = false; this.ownHidden = true;   // 3D mode
    this.debris.onTrail = (x, y, z, sc) => {
      fxRandN(2);
      PE[0] = x; PE[1] = y; PE[2] = z; PE[3] = (FXR[0] * 2 - 1) * 6; PE[4] = 8; PE[5] = (FXR[1] * 2 - 1) * 6; PE[6] = 0.6 + sc * 0.08;
      pePut(this.pAlpha, worldFx.TRAIL_SMOKE, null);
    };
    this._inits = 0;
    this._runInits();
    this.maxPointSize = 400;
    this.setMaxPointSize(opts.maxPointSize || readMaxPoint(opts.renderer));
  }
  setMaxPointSize(px) { if (!(px > 0)) return; this.maxPointSize = px; this.pAdd.setMaxPoint(px); this.pAlpha.setMaxPoint(px); }
  _runInits() { while (this._inits < REG.inits.length) REG.inits[this._inits++](this); }

  build(w) {
    this.w = w;
    this.pAdd.clear(); this.pAlpha.clear(); this.qOver.clear(); this.qUnder.clear(); this.qAlpha.clear();
    this.bolts.clear(); this.ribbons.clear(); this.debris.clear(); this.decals.clear(); this.shields.clear();
    for (let i = 0; i < this.recs.length; i++) worldFx.onRemove(this, this.recs[i]);
    this.recs.length = 0; this.byId.clear(); this.schedN = 0;
    for (const k in this.ext) { const e = this.ext[k]; if (e && e.clear) e.clear(); }
  }
  setViewSize(w, h) { this.viewW = w; this.viewH = h; }
  setQuality(mul) { this.quality = mul; }
  setOwnHidden(on) { this.ownHidden = !!on; this._own(); }
  _own() {
    const p = this.player, o = FP3.uOwn.value, on = this.fp && this.ownHidden && p && p.alive !== false;
    if (on) o.set(p.x, p.z || 0, p.y, p.radius || 26); else o.w = 0;
  }

  // ---------------------------------------------------------------- per frame
  sync(w, simDt, fxDt, cam) {
    if (w !== this.w) this.build(w);
    this._runInits();
    this.time += fxDt; this.frame++;
    if (cam) {
      if (cam.focus) { this.focusX = cam.focus.x; this.focusY = cam.focus.y; }
      if (cam.pxPerUnit) this.ppx = cam.pxPerUnit;
    }
    const dv = 0.5 * hyp(this.viewW / this.ppx, (1.18 * this.viewH) / this.ppx);
    this.cullR = Math.max(2600, 1.4 * dv); this.cull2 = this.cullR * this.cullR;
    this.player = w ? w.player : null;
    this.fp = cam && cam.fp !== undefined ? !!cam.fp : !!(w && w.fp);
    setFp3(this.fp); FPX[0] = FPX[1] = 0;
    this._own();
    this.screen.update(fxDt, w);
    if (w) this._track(w);
    this._sched(fxDt);
    const T = REG.ticks;
    for (let i = 0; i < T.length; i++) T[i](this, w, simDt, fxDt);
    // shield domes
    const S = this.shields;
    S.begin();
    const R = this.recs;
    for (let i = 0; i < R.length; i++) {
      const r = R[i], s = r.ship;
      if (!s || s.alive === false || !((s.shCap || 0) > 0 || s.barrier) || !this.near(s.x, s.y)) continue;
      S.add(r.sh || (r.sh = newShieldState()), s, fxDt, s.barrier && !(s.shCap > 0) && w ? liveGens(w.ships, s.id) : -1);
    }
    S.end();
    // world lists
    if (w) {
      const N = REG.drawNames, F = REG.drawFns;
      for (let i = 0; i < N.length; i++) { const L = w[N[i]]; if (L) F[i](this, w, L); }
    }
    FPX[0] = 0; FPX[1] = this.fp ? KEEP : 0;   // arcs are drawn even around the crew's own ship
    this.bolts.update(fxDt, this.qOver);
    FPX[1] = 0;
    decalsUpdate(this.decals, fxDt, this);
    this.pAdd.update(fxDt); this.pAlpha.update(fxDt);
    this.qOver.update(fxDt); this.qUnder.update(fxDt); this.qAlpha.update(fxDt);
    this.ribbons.update(fxDt); this.debris.update(fxDt);
    this.pAdd.upload(); this.pAlpha.upload(); this.qOver.upload(); this.qUnder.upload(); this.qAlpha.upload();
    this.ribbons.upload(); this.debris.upload();
  }
  _ship(id) {
    const w = this.w;
    if (!w) return null;
    if (w.byId) return w.byId.get(id) || null;
    const r = this.byId.get(id);
    return r ? r.ship : null;
  }
  // Ship records: one per sim ship seen, kept while it lives; holds its shield state and module state.
  // A ship first met through an event (not yet in w.ships) is dropped silently if it never shows up there.
  rec(s, tracked = false) {
    let r = this.byId.get(s.id);
    if (!r) {
      r = { id: s.id, ship: s, seen: this.frame, tracked, boomed: false, born: this.time, sh: null, dmg: null, pose: null, ex: null, st: null, tele: null,
        tech: null, ghost: 0, x: s.x, y: s.y, a: s.a || 0, r: s.radius || 20, z: this.fp ? s.z || 0 : 0 };
      this.byId.set(s.id, r); this.recs.push(r);
      if (tracked) { const h = FPX[0]; FPX[0] = r.z; worldFx.onAppear(this, r); FPX[0] = h; }
    }
    return r;
  }
  shieldState(s) { const r = this.rec(s); return r.sh || (r.sh = newShieldState()); }
  _track(w) {
    const L = w.ships, f = this.frame;
    for (let i = 0; i < L.length; i++) {
      const s = L[i];
      const r = this.rec(s, true);
      r.tracked = true; r.ship = s; r.seen = f; r.x = s.x; r.y = s.y; r.a = s.a || 0; r.r = s.radius || r.r; r.z = this.fp ? s.z || 0 : 0;
      if (s.alive === false) r.boomed = true;
    }
    const R = this.recs;
    for (let i = 0; i < R.length; i++) {
      const r = R[i];
      if (r.seen === f) continue;
      if (r.tracked && !r.boomed && !(r.ship && r.ship.alive === false)) { FPX[0] = r.z; worldFx.onVanish(this, r); FPX[0] = 0; }
      worldFx.onRemove(this, r);
      this.byId.delete(r.id);
      const last = R.pop();
      if (i < R.length) { R[i] = last; i--; }
    }
  }
  // ---------------------------------------------------------------- scheduler
  after(delay, fn, a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0) {
    if (this.schedN >= 64) return;
    const i = this.schedN++, o = i * SCH, D = this.schedD;
    this.schedFn[i] = fn; D[o] = delay; D[o + 1] = a; D[o + 2] = b; D[o + 3] = c; D[o + 4] = d; D[o + 5] = e; D[o + 6] = f; D[o + 7] = g; D[o + 8] = FPX[0];
  }
  _sched(dt) {
    const D = this.schedD, F = this.schedFn;
    for (let i = 0; i < this.schedN; i++) {
      const o = i * SCH;
      if ((D[o] -= dt) > 0) continue;
      const fn = F[i], a = D[o + 1], b = D[o + 2], c = D[o + 3], d = D[o + 4], e = D[o + 5], f = D[o + 6], g = D[o + 7];
      const n = --this.schedN;
      FPX[0] = D[o + 8];
      if (i < n) { D.copyWithin(o, n * SCH, n * SCH + SCH); F[i] = F[n]; }
      F[n] = null; i--;
      fn(this, a, b, c, d, e, f, g);
      FPX[0] = 0;
    }
  }
  // ---------------------------------------------------------------- events
  event(ev) {
    if (ev.type === 'boom' && ev.ship) { const r = this.byId.get(ev.ship.id); if (r) r.boomed = true; }
    const L = REG.on[ev.type];
    if (!L) return;
    FPX[0] = this.fp ? ev.z || 0 : 0;
    for (let i = 0; i < L.length; i++) L[i](this, ev);
    FPX[0] = 0;
  }
  play(id, opts) {
    const fn = REG.recipes.get(id);
    if (!fn) return false;
    let o = opts || EMPTY;
    // play() stages a look by writing timers and flags on opts.ship (fake ships of the gallery and dev pages). A ship
    // of a live sim world (one with w.rng) is never written (90 3, 8.2): the recipe gets a stand-in copy of it (same
    // id and pose, its own tech record), so a debug play() on the real game changes nothing the sim reads.
    const s = o.ship, w = this.w;
    if (s && w && w.rng && w.byId && w.byId.get(s.id) === s) o = { ...o, ship: { ...s, tech: s.tech ? { ...s.tech } : null, standIn: true } };
    fn(this, o);
    return true;
  }
  // A comic callout (60 5.1): 14 px outlined float text in the effect's colour, crew moments only (the caller checks),
  // at most one per 0.8 s. calloutLog is a ring of the last four (newest at (calloutN - 1) % 4).
  callout(str, x, y, colour) {
    if (this.time - this.calloutT < 0.8) return false;
    this.calloutT = this.time;
    const e = this.calloutLog[this.calloutN++ % 4];
    e.str = str; e.x = x; e.y = y; e.colour = colour; e.t = this.time;
    if (this.onCallout) this.onCallout(str, x, y, colour);
    return true;
  }
  // ---------------------------------------------------------------- helpers for recipes (sim plane + height)
  near(x, y) { const dx = x - this.focusX, dy = y - this.focusY; return dx * dx + dy * dy < this.cull2; }
  nearness(x, y) { const p = this.player; if (!p) return 0; return Math.max(0, 1 - hyp(x - p.x, y - p.y) / 1900); }
  view(id) { return this.views ? this.views(id) : null; }
  pq(add, h) { return add ? (h < 0 ? this.qUnder : this.qOver) : this.qAlpha; }
  frameQuad(shape, x, y, z, sx, sy, rot, colour, alpha, param = 0, flat = 0, minPx = 0, alphaBlend = false, pitch = 0) {
    const sh = typeof shape === 'string' ? SHAPE[shape] : shape;
    const prm = sh === 12 && typeof param === 'string' ? GLYPH[param] : param;
    (alphaBlend ? this.qAlpha : y < 0 ? this.qUnder : this.qOver).frame(sh, x, y, z, sx, sy, rot, colour.r, colour.g, colour.b, alpha, prm, flat === 2 ? 2 : flat ? 1 : 0, minPx, 0, pitch);
  }
  // a particle at (x, h, y) with velocity (vx, vh, vy)
  p(st, x, h, y, vx, vh, vy, sizeMul = 1, colour = null) {
    PE[0] = x; PE[1] = h; PE[2] = y; PE[3] = vx; PE[4] = vh; PE[5] = vy; PE[6] = sizeMul;
    return pePut(st.add ? this.pAdd : this.pAlpha, st, colour);
  }
  // the same from the scratch PE (x, h, y, vx, vh, vy, sizeMul): per-frame emitters pass no doubles across a call
  pe(st, colour = null) { return pePut(st.add ? this.pAdd : this.pAlpha, st, colour); }
  // n particles thrown from a point: speed jitter 0.25..1.25 (v1), within `cone` of `dir` (sim radians) when cone < PI
  burst(st, n, x, h, y, speed, up = 0.35, dir = 0, cone = Math.PI, ivx = 0, ivy = 0, sizeMul = 1, colour = null) {
    n = Math.round(n * this.quality);
    const P = st.add ? this.pAdd : this.pAlpha;
    for (let i = 0; i < n; i++) {
      fxRandN(3);
      const a = cone >= Math.PI ? FXR[0] * TAU : dir + (FXR[0] * 2 - 1) * cone, sp = speed * (0.25 + FXR[1]);
      PE[0] = x; PE[1] = h; PE[2] = y; PE[3] = Math.cos(a) * sp + ivx; PE[4] = (FXR[2] - 0.3) * up * sp; PE[5] = Math.sin(a) * sp + ivy; PE[6] = sizeMul;
      if (this.fp) {   // seen from the side a flat burst is a line: throw a ball (or a round cone)
        const v = FXR[2] * 2 - 1, e = cone >= Math.PI ? v : v * Math.sin(Math.min(1.5, cone)), c = Math.sqrt(1 - e * e);
        PE[3] = Math.cos(a) * sp * c + ivx; PE[4] = e * sp; PE[5] = Math.sin(a) * sp * c + ivy;
      }
      pePut(P, st, colour);
    }
  }
  // n particles on a ring of radius r around (x, y), moving outward at speed
  ringBurst(st, n, x, h, y, r, speed, up = 0.2, colour = null, sizeMul = 1) {
    n = Math.round(n * this.quality);
    const P = st.add ? this.pAdd : this.pAlpha;
    for (let i = 0; i < n; i++) {
      fxRandN(3);
      const a = FXR[0] * TAU, c = Math.cos(a), s = Math.sin(a), sp = speed * (0.5 + FXR[1] * 0.7);
      PE[0] = x + c * r; PE[1] = h; PE[2] = y + s * r; PE[3] = c * sp; PE[4] = (FXR[2] - (this.fp ? 0.5 : 0.3)) * (this.fp ? 1.6 : up) * sp; PE[5] = s * sp; PE[6] = sizeMul;
      pePut(P, st, colour);
    }
  }
  q(st, x, h, y, sizeMul = 1, rot = 0, vx = 0, vh = 0, vy = 0, colour = null) { return this.pq(st.add, h).spawn(st, x, h, y, sizeMul, rot, vx, vh, vy, colour); }
  glow(x, h, y, size, colour, alpha = 1, life = 0.15, grow = 1.15, add = true) {
    return this.pq(add, h).add(0, x, h, y, size, size, size * grow, size * grow, 0, colour.r, colour.g, colour.b, alpha, 0, life, 0, 0, 0, 1, 0, false);
  }
  flatGlow(x, h, y, size, colour, alpha = 0.15, life = 0.2, grow = 1.1) {
    return this.pq(true, h).add(0, x, h, y, size, size, size * grow, size * grow, 0, colour.r, colour.g, colour.b, alpha, 0, life, 0, 1, 0, 1, 0, false);
  }
  star(x, h, y, size, colour, alpha = 1, life = 0.12, sharp = 14, rot = 0) {
    return this.qOver.add(11, x, h, y, size, size, size * 1.2, size * 1.2, rot, colour.r, colour.g, colour.b, alpha, 0, life, sharp, 0, 0, 1, 0, false);
  }
  // flat ring growing from radius r0 to r1 (world units) over life; thick = band half-width as a fraction of the radius
  ring(x, y, r0, r1, life, colour, alpha = 1, h = 3, thick = 0.07, minPx = 2, shape = 1, param = 0) {
    const i = this.pq(true, h).add(shape, x, h, y, (2 * r0) / 0.85, (2 * r0) / 0.85, (2 * r1) / 0.85, (2 * r1) / 0.85, 0, colour.r, colour.g, colour.b, alpha, 0, life, shape === 1 ? thick : param, 1, minPx, 1, 0, false);
    return i;
  }
  streak(x, h, y, len, wid, rot, colour, alpha, life, core = 0.35, len1 = len, wid1 = wid, minPx = 1.5) {
    return this.pq(true, h).add(3, x, h, y, len, wid, len1, wid1, rot, colour.r, colour.g, colour.b, alpha, 0, life, core, 1, minPx, 1, 0, false);
  }
  hex(x, h, y, size, colour, alpha, life, flat = 0, rot = 0, line = 0.08) {
    return this.qOver.add(7, x, h, y, size, size, size * 1.1, size * 1.1, rot, colour.r, colour.g, colour.b, alpha, 0, life, line, flat, 2, 1, 0, false);
  }
  glyphQ(glyph, x, h, y, size, colour, alpha, life, add = true, flat = 0, rot = 0, size1 = size, amode = 0) {
    return this.pq(add, h).add(12, x, h, y, size, size, size1, size1, rot, colour.r, colour.g, colour.b, alpha, 0, life, typeof glyph === 'string' ? GLYPH[glyph] : glyph, flat, 0, 1, amode, false);
  }
  bolt(x0, y0, x1, y1, h, life, width, colour, alpha = 1, jitter = 0.14, branches = 2) { return this.bolts.bolt(x0, h, y0, x1, h, y1, life, width, colour, alpha, jitter, branches); }
  debrisBurst(n, x, y, speed, s0, s1, life, colA, colB, stretch = 0, trails = 0, h = 4) {
    n = Math.round(n * this.quality);
    for (let i = 0; i < n; i++) {
      const a = fxRand() * TAU, sp = speed * (0.3 + fxRand());
      this.debris.spawn(x, h, y, Math.cos(a) * sp, (fxRand() - (this.fp ? 0.5 : 0.4)) * sp * (this.fp ? 1.5 : 0.4), Math.sin(a) * sp, s0 + (s1 - s0) * fxRand(), life * (0.7 + 0.3 * fxRand()), i % 2 ? colB : colA, stretch, i < trails);
    }
  }
  // Anchor of a ship in three.js world coordinates: out = { x, y (height), z }. Allocates nothing (per-frame callers). name: prow, stern, heavy, defense,
  // engine, smoke, gun, drive (i: 0 starboard, 1 port, 2 between them), flank (i 0..3), station:<id>. Read from ANCHORS
  // (hull-local, x forward, z starboard), scaled by radius / R0. A ship without the anchor gets a sensible stand-in.
  anchor(s, name, i = 0, out = _a) {
    this.anchorF(s, name, i);
    out.x = AP[0]; out.y = AP[1]; out.z = AP[2];
    return out;
  }
  // The same into the scratch AP (x, y (height), z) for per-frame callers: storing a double into an object field
  // boxes it, a typed array does not.
  anchorF(s, name, i = 0) {
    const A = ANCHORS[s.model], R0 = A ? A.R0 : s.radius || 20, k = (s.radius || R0) / R0;
    let lx = 0, ly = 0, lz = 0;
    if (A) {
      let v = null;
      if (name === 'smoke') v = A.smoke && A.smoke[i % A.smoke.length];
      else if (name === 'engine') v = A.engines && A.engines.length ? A.engines[i % A.engines.length] : null;
      else if (name === 'gun' || name === 'muzzle') v = A.guns && A.guns.length ? A.guns[i % A.guns.length] : null;
      else if (name === 'prow') v = A.prow || PROW0;
      else if (name === 'stern') v = A.stern || null;
      else if (name === 'heavy' || name === 'defense') v = A[name] || null;
      else if (name === 'flank') v = A.flank ? A.flank[i % A.flank.length] : null;
      else if (name === 'drive' && A.drive && A.drive.length) {
        if (i >= 2) { const a = A.drive[0], b = A.drive[A.drive.length - 1]; lx = (a[0] + b[0]) / 2; ly = (a[1] + b[1]) / 2; lz = (a[2] + b[2]) / 2; }
        else v = A.drive[i % A.drive.length];
      }
      if (v) { lx = v[0]; ly = v[1]; lz = v[2]; if (v === PROW0) lx = R0; }
      else if (name === 'smoke') { const d = A.dome ? A.dome[1] : 8; lx = SMOKE_X[i % 3] * R0; ly = 0.4 * d; lz = SMOKE_Z[i % 3] * R0; }
      else if (name === 'engine' || name === 'stern') { lx = -R0; }
      else if (name === 'drive' && !(A.drive && A.drive.length)) { lx = -0.75 * R0; lz = i >= 2 ? 0 : (i % 2 ? -0.35 : 0.35) * R0; }
      else if (name === 'defense' || name === 'heavy') { lx = -0.3 * R0; ly = 0.3 * R0; }
    } else if (name === 'smoke') { lx = SMOKE_X[i % 3] * R0; ly = 0.3 * R0; lz = SMOKE_Z[i % 3] * R0; }
    else if (name === 'prow') lx = R0;
    else if (name === 'stern' || name === 'engine') lx = -R0;
    else if (name === 'drive') { lx = -0.75 * R0; lz = i >= 2 ? 0 : (i % 2 ? -0.35 : 0.35) * R0; }
    else if (name === 'defense' || name === 'heavy') { lx = -0.3 * R0; ly = 0.3 * R0; }
    const c = Math.cos(s.a || 0), sn = Math.sin(s.a || 0);
    AP[0] = s.x + (lx * c - lz * sn) * k; AP[1] = ly * k + (this.fp ? (s.z || 0) - FPX[0] : 0); AP[2] = s.y + (lx * sn + lz * c) * k;
  }
  // a sim station { lx, ly } (already in sim units) -> three.js coordinates; height from the dome
  stationPos(s, st, out = _a) {
    const c = Math.cos(s.a || 0), sn = Math.sin(s.a || 0);
    out.x = s.x + st.lx * c - st.ly * sn; out.z = s.y + st.lx * sn + st.ly * c; out.y = (s.radius || 20) * 0.3 + (this.fp ? (s.z || 0) - FPX[0] : 0);
    return out;
  }
  stats() {
    const f = (p, cap) => [p.n !== undefined ? p.n + (p.nf || 0) : 0, cap, p.skipped];
    return {
      'P+': f(this.pAdd, 4500), 'P~': f(this.pAlpha, 1350), 'Q+ over': [this.qOver.n, 1792, this.qOver.skipped], 'Q+ under': [this.qUnder.n, 512, this.qUnder.skipped],
      'Q~': [this.qAlpha.n, 768, this.qAlpha.skipped], ribbons: [this.ribbons.used, 96, this.ribbons.skipped], debris: [this.debris.n, 240, this.debris.skipped],
      domes: [this.shields.n, 48, this.shields.skipped], bolts: [this.bolts.n, 20, this.bolts.skipped],
      'ship props': this.ext.tech ? this.ext.tech.pairStats() : [0, 6, 0],
    };
  }
  dispose() {
    this.pAdd.dispose(); this.pAlpha.dispose(); this.qOver.dispose(); this.qUnder.dispose(); this.qAlpha.dispose();
    this.ribbons.dispose(); this.debris.dispose(); this.shields.dispose();
    for (const k in this.ext) { const e = this.ext[k]; if (e && e.dispose) e.dispose(); }
    if (this.root.parent) this.root.parent.remove(this.root);
  }
}

// ---------------------------------------------------------------- default world-list drawers
// Plain, readable stand-ins drawn as frame quads so every list shows in play before fx/weapons.js and fx/tech.js
// replace them (registry.draw(name, fn): the last registration wins).
const _fc = new THREE.Color();
function teamHostile(e) { return e.team !== 'P' && !e.player; }
function shotCol(b) {
  if (b.wid === 'disint') return COL.disint;
  if (b.kind === 'pellet' || b.wid === 'scrap') return COL.pellet;
  if (b.player) return COL.plasma;
  return FCOL[b.faction] || COL.plasma;
}
const MK = [1, 1, 1.12, 1.25];
const MUZZLE = pstyle({ c0: '#ffffff', c1: '#ffd27a', life: 0.18, s0: 5, s1: 2, drag: 3 });
// Stand-in handlers fx/weapons.js replaces: registry.off('shot', DEFAULTS.shot) before registering its own muzzle beats.
export const DEFAULTS = {
  shot(fx, ev) {
    if (ev.on === false || !fx.near(ev.x, ev.y)) return;
    const c = ev.wid === 'disint' ? COL.disint : ev.wid === 'scrap' ? COL.pellet : ev.player ? COL.plasma : (ev.ship && FCOL[ev.ship.faction]) || COL.plasma;
    const k = MK[ev.mk | 0] || 1, a = ev.a || 0;
    fx.star(ev.x, 4, ev.y, 16 * k, c, 1, 0.07, 14, a);
    fx.burst(MUZZLE, 2, ev.x, 4, ev.y, 160, 0.2, a, 0.35, 0, 0, 1, c);
    if (ev.player) fx.screen.rumble('weapons', ev.wid === 'scrap' ? 0.6 : 0.1, ev.wid === 'scrap' ? 90 : 30);
  },
};
function installLists(reg) {
  reg.on('shot', DEFAULTS.shot);
  reg.draw('shots', (fx, w, L) => {
    const Q = fx.qOver;
    for (let i = 0; i < L.length; i++) {
      const b = L[i];
      if (!fx.near(b.x, b.y)) continue;
      const a = Math.atan2(b.vy, b.vx), c = shotCol(b), k = MK[b.mk | 0] || 1, host = teamHostile(b);
      if (b.kind === 'pellet') {
        Q.frame(3, b.x, 3, b.y, 18 * k, 6 * k, a, c.r, c.g, c.b, 0.85, 0.2, 1, 1.5, 0);
        if (host) Q.frame(0, b.x, 3, b.y, 16, 16, 0, COL.hostile.r, COL.hostile.g, COL.hostile.b, 0.6, 0, 0, 0, 0);
        continue;
      }
      if (host) {
        Q.frame(3, b.x, 3, b.y, 34 * k, 12 * k, a, COL.hostile.r, COL.hostile.g, COL.hostile.b, 0.7, 0, 1, 2, 0);
        Q.frame(3, b.x, 3, b.y, 28 * k, 6 * k, a, c.r, c.g, c.b, 1, 0, 1, 1.5, 0);
      } else Q.frame(3, b.x, 3, b.y, 30 * k, 9 * k, a, c.r, c.g, c.b, 1, 0.45, 1, 1.5, 0);
    }
  });
  reg.draw('beams', (fx, w, L) => {
    const n = L.n | 0, t = fx.time;
    for (let i = 0; i < n; i++) {
      const b = L[i], dx = b.x2 - b.x1, dy = b.y2 - b.y1, len = hyp(dx, dy);
      if (len < 1) continue;
      const heat = b.heat || 0, k = (MK[b.mk | 0] || 1) * (b.seg ? 0.6 : 1), wob = 1 + 0.15 * Math.sin(t * 188 + i);
      const host = teamHostile(b), wid = 16 * (1 + 0.8 * heat) * k * wob;
      _fc.copy(COL.disint).lerp(COL.white, heat * 0.45);
      if (host) fx.qOver.frame(3, (b.x1 + b.x2) / 2, 3, (b.y1 + b.y2) / 2, len, wid * 1.5, Math.atan2(dy, dx), COL.hostile.r, COL.hostile.g, COL.hostile.b, 0.45, 0, 1, 2.5, 0);
      fx.qOver.frame(4, (b.x1 + b.x2) / 2, 3, (b.y1 + b.y2) / 2, len, wid, Math.atan2(dy, dx), _fc.r, _fc.g, _fc.b, 1, 900, 1, 2, 1 + (i % 7) * 0.1);
      const g = (26 + 18 * heat) * k;
      fx.qOver.frame(0, b.x2, 4, b.y2, g * 1.6, g * 1.6, 0, _fc.r, _fc.g, _fc.b, 0.9, 0, 0, 0, 0);
    }
  });
  reg.draw('bubbles', (fx, w, L) => {
    for (let i = 0; i < L.length; i++) {
      const b = L[i];
      if (!fx.near(b.x, b.y)) continue;
      const c = teamHostile(b) ? COL.bubbleH : COL.bubble, wob = 1 + 0.06 * Math.sin(fx.time * 4 + i);
      fx.qOver.frame(12, b.x, 4, b.y, 44 * wob, 42 / wob, 0, c.r, c.g, c.b, 0.9, GLYPH.bubble, 0, 0, 0);
    }
  });
  reg.draw('rockets', (fx, w, L) => {
    for (let i = 0; i < L.length; i++) {
      const r = L[i];
      if (!fx.near(r.x, r.y)) continue;
      const c = teamHostile(r) ? COL.hostile : COL.rocket;
      fx.qOver.frame(3, r.x, 4, r.y, 14, 6, r.a || 0, c.r, c.g, c.b, 1, 0.4, 1, 1.5, 0);
      fx.qOver.frame(0, r.x - Math.cos(r.a || 0) * 8, 4, r.y - Math.sin(r.a || 0) * 8, 14, 14, 0, c.r, c.g, c.b, 0.6, 0, 0, 0, 0);
    }
  });
  reg.draw('torps', (fx, w, L) => {
    for (let i = 0; i < L.length; i++) {
      const t = L[i];
      fx.qAlpha.frame(6, t.x, 2, t.y, 26, 26, 0, 0, 0, 0, 0.5, 0.4, 1);
      fx.qOver.frame(0, t.x, 4, t.y, 30, 30, 0, COL.torp.r, COL.torp.g, COL.torp.b, 0.9, 0, 0, 0, 0);
    }
  });
  reg.draw('wells', (fx, w, L) => {
    for (let i = 0; i < L.length; i++) {
      const e = L[i], R = e.r || 360, c = teamHostile(e) ? COL.hostile : COL.torp, left = Math.max(0, 1 - (e.t || 0) / (e.dur || 2.5));
      fx.qAlpha.frame(6, e.x, 1, e.y, R * 0.2, R * 0.2, 0, COL.black.r, COL.black.g, COL.black.b, 0.85, 0.3, 1);
      fx.qOver.frame(10, e.x, 2, e.y, R * 1.8, R * 1.8, fx.time * (3 + 5 * (1 - left)), c.r, c.g, c.b, 0.35, 0.6, 1, 0, 0);
      fx.qOver.frame(8, e.x, -6, e.y, (2 * R) / 0.85, (2 * R) / 0.85, fx.time * 0.5, c.r, c.g, c.b, 0.6, 24, 1, 2.5, 0);
      if (e.blast) fx.qOver.frame(1, e.x, -6, e.y, (2 * e.blast) / 0.85, (2 * e.blast) / 0.85, 0, c.r, c.g, c.b, 0.4 + 0.4 * Math.max(0, Math.sin(fx.time * TAU * (1 + 5 * (1 - left)))), 0.03, 1, 2.5, 0);
    }
  });
  reg.draw('kegs', (fx, w, L) => {
    for (let i = 0; i < L.length; i++) {
      const k = L[i];
      if (!fx.near(k.x, k.y)) continue;
      const host = teamHostile(k), c = k.mine ? COL.hostile : host ? COL.hostile : COL.gold;
      fx.qAlpha.frame(6, k.x, 2, k.y, 32, 32, 0, COL.wood.r, COL.wood.g, COL.wood.b, k.mine ? 0 : 0.95, 0.15, 1);
      if (k.mine) fx.qAlpha.frame(12, k.x, 2, k.y, 34, 34, fx.time, 0.35, 0.36, 0.42, 1, GLYPH.cog, 1);
      const hz = k.blowT != null ? 8 : k.mine ? 0.5 : k.armed ? 2 : 0;
      if (hz && Math.sin(fx.time * TAU * hz) > 0) fx.qOver.frame(0, k.x, 6, k.y, 14, 14, 0, c.r, c.g, c.b, 1, 0, 0, 0, 0);
    }
  });
  reg.draw('flames', (fx, w, L) => {
    for (let i = 0; i < L.length; i++) {
      const f = L[i], len = f.len || 380, half = f.half || 0.35, k = Math.min(1, ((f.t || 0) + 0.05) / 0.15), l = len * (0.3 + 0.7 * k);
      const c = teamHostile(f) ? COL.hostile : COL.fire, fl = 0.85 + 0.15 * Math.sin(fx.time * 40 + i);
      fx.qOver.frame(5, f.x + Math.cos(f.a) * l * 0.5, -4, f.y + Math.sin(f.a) * l * 0.5, l, 2 * l * Math.sin(half), f.a, c.r, c.g, c.b, 0.3 * fl, half, 1, 2.5, 0);
      fx.burst(worldFx.FLAME, 2, f.x, 4, f.y, 420, 0.1, f.a, half * 0.8);
    }
  });
  reg.draw('puffs', (fx, w, L) => {
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      if (!fx.near(p.x, p.y)) continue;
      const age = (p.t || 0) / (p.dur || 4), c = teamHostile(p) ? COL.hostile : COL.fire;
      fx.qOver.frame(0, p.x, -2, p.y, (p.r || 40) * 2, (p.r || 40) * 2, 0, c.r, c.g, c.b, 0.5 - 0.35 * age, 0, 1, 0, 0);
    }
  });
  reg.draw('clouds', (fx, w, L) => {
    for (let i = 0; i < L.length; i++) {
      const cl = L[i], r = cl.r || 260, fade = Math.min(1, ((cl.dur || 6) - (cl.t || 0)) / 1);
      for (let j = 0; j < 10; j++) {
        const a = j * 2.4 + fx.time * 0.3 * (j % 2 ? 1 : -1), d = r * (0.25 + 0.6 * ((j * 0.37) % 1));
        fx.qAlpha.frame(12, cl.x + Math.cos(a) * d, 8 + j, cl.y + Math.sin(a) * d, r * 0.8, r * 0.8, a, COL.smoke.r, COL.smoke.g, COL.smoke.b, 0.45 * fade, GLYPH.puff, 0);
      }
    }
  });
  reg.draw('decoys', (fx, w, L) => {
    for (let i = 0; i < L.length; i++) {
      const d = L[i];
      fx.qAlpha.frame(6, d.x, 3, d.y, 40, 30, Math.sin(fx.time * 18.8) * 0.3, COL.cardboard.r, COL.cardboard.g, COL.cardboard.b, 0.9, 0.1, 1);
      fx.qOver.frame(11, d.x + 8, 6, d.y - 6, 16, 16, 0, 1, 1, 1, 0.5 + 0.5 * Math.sin(fx.time * 9 + i), 14, 0, 0, 0);
    }
  });
}
