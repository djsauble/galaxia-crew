// Ship views (50 3.10 to 3.12, §9; 90 8.2, 8.3): the cache of baked ship geometry, one ShipView per sim ship,
// readShip (the only reader of sim ship fields), and ShipLayer, the scene layer that owns the views.
//
// Exports
//   readShip(ship, out) -> out      Copies what a view needs from a sim ship (90 3.2, 50 12.1) into a params object made by
//                                   makeParams(). Allocates no objects. Every sim field name the ship art reads is in this function.
//   makeParams()                    A blank params object (the shape readShip fills; the preview and the gallery fill it by hand).
//   shipKey(modelId, livery, tech, lod, flags)  The cache key of 50 3.11, e.g. 'men2|plush|1|0|disint2|-|aegis1|blink3|close'.
//                                   lod: 'play' | 'close', or for 3D mode 'eye' | 'eyeclose': the same two with closed hull ends
//                                   (shipkit BAKE), kept apart so that the classic bakes are byte for byte what they were.
//   ShipCache                       Baked geometry by key, refcounted. get / prewarm / bakeNow / release / tick / sweep / dispose.
//                                   tick(camX, camY) bakes at most ONE queued entry per call; sweep(now) every 10 s.
//   ShipView                        One ship: root Group > model Group > body Mesh + glow Mesh (2 draw calls). The ONLY writer
//                                   of that ship's node matrices, fx channels and uniforms. update(ship, simDt, fxDt, time) per
//                                   frame (ship = null once it has died: the death scene of 9.1); updateFrom(params, ...) for
//                                   callers without a sim ship (preview, gallery); onEvent(ev); pose, setFlash(k), setGhost(k),
//                                   anchorWorld(name, i, out), dispose().
//   ShipLayer                       The scene layer of 90 8.2: build(w), sync(w, simDt, fxDt, cam), event(ev), dispose(), plus
//                                   view(id), setAllegiance(ally), prewarmIntel(intel, level), stats().
//
// Per-frame contract (what the caller does)
//   main/scene: drain w.events -> layer.event(ev) for every event, then layer.sync(w, simDt, fxDt, cam) once, then render.
//   simDt is 0 while paused or in hit-stop (motion that follows the sim holds); fxDt is 0 only in the pause menu.
//   cam is the camera object (cam.focus.x / .y, else cam.x / .y): the bake queue serves the waiting ship nearest to it.
//   The shared view uniforms (SHARED.uTime, uPxWorld, uInkPx, uBufH) are written once per frame by the caller (light.setView).
//   Effects (60) reach a model only through view.pose (written each frame, applied and reset by the next update),
//   view.setFlash(k) and view.setGhost(k); they read positions with view.anchorWorld(name, i, out).
//
// API details this file settles (the contract left them open)
//   - anchorWorld writes three.js world coordinates into out (out.x = sim x, out.y = height, out.z = sim y) and returns out.
//   - Death scenes: on `boom` the layer keeps a frigate-sized view 0.3 s and a flagship-sized view 2.2 s (60 5.6), updating
//     it with update(null); smaller ships are dropped at once. A disintegration kill (why 'disint') keeps any view for the
//     0.5 s dissolve (60 5.2). A ship that leaves w.ships without a boom is dropped at once. dispose() frees a cache it made.
//   - Mission prewarm: main calls layer.prewarmIntel(missionIntel(w, m), level) on accept and on every missionStage
//     (this file never imports the missions module).
//   - Hull nodes 15 to 18 move only if the recipe declares HULL_RECIPES[id].anim = [{ node, kind: 'spin'|'bob', axis, rate, at }]
//     (the Plushie turret's spring on hullA is built in).
//   - Props made of ship geometry (60's decoy and blink blueprint): e = cache.get(...); cache.bakeNow(e); meshes from e.body /
//     e.glow with their own makeShipMaterials + setTint; cache.release(e) when the prop goes away.
//   - 3D mode (w.fp; a view is made for one mode, opts.eye, and scene.build remakes them on a switch): heights come from s.z,
//     banking is cut to EYE.bank because a tilted hull hides its parts from the gunner, the nose follows a climb, the detail
//     follows the apparent size (_detail) and every station chars its own part of the hull as it breaks (_uniforms).
//   - view.model and view.root keep matrixAutoUpdate off: _pose() writes their matrices (position fields are kept for readers).
import * as THREE from '../../vendor/three.module.min.js';
import { makeShipMaterials, disposeShipMaterials, hashSeed, NODE, FX, Bake, BAKE, ZONE_MAX } from './shipkit.js';
import { buildShip, HULL_RECIPES } from './hulls.js';
import { MUZZLE, RECOIL, LINE_NODES, techPivots } from './modules.js';
import { modelIdFor, liveryFaction } from './shipdata.js';
import { ANCHORS, stationsOf } from '../sim/anchors.js';
import { fleetTech } from '../sim/fleetdata.js';
import { zonesOf } from '../sim/fp.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };
const toward = (v, to, step) => (v < to ? Math.min(to, v + step) : Math.max(to, v - step));
const hash = (n) => { const s = Math.sin(n * 127.1) * 43758.5; return s - Math.floor(s); };   // 50 9.4: repeatable, no Math.random
const STRUCTS = { turret: 1, outpost: 1, gen: 1, shieldgen: 1 };
const FACTION_IDS = { men: 1, plush: 1, fantasy: 1, pirates: 1 };
const LINES = ['gun', 'heavy', 'defense', 'drive'];
const BANK = [0.6, 0.6, 0.42, 0.22], BOB = [1.2, 1.2, 1.0, 0.6], SLEW = [10, 10, 8, 6];
// 3D mode. near, far: apparent size (radius / distance) above which a ship gets its fine bake, and below which it goes back.
const EYE = Object.freeze({ bank: 0.35, climb: 0.0045, climbMax: 0.2, near: 0.07, far: 0.052 });   // 0.07: about 50 px in radius through the plasma scope
const STN = Object.freeze({ helm: 0, engine: 1, reactor: 2, guns: 3, heavy: 4 });   // slots of p.hurt
const NO_ANCHOR = Object.freeze([0, 0, 0]);   // frozen like every pivot point (see pivot())

// ------------------------------------------------------------------ readShip

export function makeParams() {
  return {
    id: 0, x: 0, y: 0, z: 0, vz: 0, a: 0, radius: 20, alive: true, modelId: '', type: '', livery: 'adv', crown: false,
    isPlayer: false, boss: false, lod: 'play',
    gun: 'plasma', gunMk: 1, heavy: '', heavyMk: 0, defense: '', defenseMk: 0, drive: '', driveMk: 0,
    hp: 1, maxHp: 1, offHelm: false, offEngine: false, offReactor: false, offGuns: false, offHeavy: false,
    thrust: 0, brake: 0, aim: 0, track: true, gunHeat: 0, gunOn: false, heavyCd: 0, heavyCdMax: 0,
    overT: 0, patchT: 0, braceT: 0, ramT: 0, afterT: 0, smokeT: 0,
    burnT: 0, bubStage: 0, stunT: 0, jamT: 0, invuln: 0, asleep: false, disabled: false,
    teleKind: '', teleT: 0, teleDur: 0, spawnA: 0, preview: false,
    hurt: new Float32Array(5),   // per station (STN): 0 sound .. 1 knocked out. Drawn in 3D mode only
  };
}

// The only place that reads sim field names (50 12.1). Missing fields fall back to the neutral values of that table.
export function readShip(s, o) {
  o.id = s.id; o.x = s.x; o.y = s.y; o.z = s.z || 0; o.vz = s.vz || 0; o.a = s.a || 0; o.radius = s.radius || 20; o.alive = s.alive !== false;
  o.modelId = modelIdFor(s); o.type = s.type || '';
  o.livery = s.livery || s.faction || 'adv'; o.crown = !!s.crown;
  o.isPlayer = !!s.isPlayer; o.boss = !!s.boss;
  o.lod = o.isPlayer || o.boss || o.type === 'flagship' ? 'close' : 'play';
  const t = s.tech;
  const g = t && t.gun, h = t && t.heavy, d = t && t.defense, v = t && t.drive;
  o.gun = g ? g.id : 'plasma'; o.gunMk = g ? g.mk || 1 : 1;
  o.heavy = h ? h.id : ''; o.heavyMk = h ? h.mk || 1 : 0;
  o.defense = d ? d.id : ''; o.defenseMk = d ? d.mk || 1 : 0;
  o.drive = v ? v.id : ''; o.driveMk = v ? v.mk || 1 : 0;
  o.hp = s.hp ?? 1; o.maxHp = s.maxHp || 1;
  o.offHelm = o.offEngine = o.offReactor = o.offGuns = o.offHeavy = false;
  const st = s.stations;
  if (st) for (let i = 0; i < st.length; i++) {
    const x = st[i], q = STN[x.id];
    if (q !== undefined) o.hurt[q] = x.offline ? 1 : (x.integ ?? 100) >= 99 ? 0 : 0.7 - 0.0034 * clamp(x.integ, 0, 100);   // soot shows from about 0.4 on
    if (!x.offline) continue;
    if (x.id === 'helm') o.offHelm = true; else if (x.id === 'engine') o.offEngine = true;
    else if (x.id === 'reactor') o.offReactor = true; else if (x.id === 'guns') o.offGuns = true;
    else if (x.id === 'heavy') o.offHeavy = true;
  }
  const c = s.ctl;
  o.thrust = s.thrusting || 0; o.brake = c ? c.brake || 0 : 0;
  o.aim = c && c.aim != null ? c.aim : o.a;
  o.track = o.isPlayer || !s.ai || !!s.ai.target;
  const gs = s.gun;   // the runtime gun record; `on` is the beam (50 9.2)
  o.gunHeat = gs ? gs.heat || 0 : 0; o.gunOn = !!(gs && (gs.beamOn || (gs.on && o.gun === 'disint')));
  o.heavyCd = s.heavy ? s.heavy.cd || 0 : 0; o.heavyCdMax = s.heavy ? s.heavy.cdMax || 0 : 0;
  o.overT = s.overT || 0; o.patchT = s.patchT || 0; o.braceT = s.braceT || 0; o.ramT = s.ramT || 0;
  o.afterT = s.afterT || 0; o.smokeT = s.smokeFreshT || 0;
  o.burnT = s.burnT || 0; o.bubStage = s.bubStage || 0; o.stunT = s.stunT || 0; o.jamT = s.jamT || 0; o.invuln = s.invuln || 0;
  o.asleep = !!s.asleep; o.disabled = !!s.disabled;
  const te = s.tele;
  o.teleKind = te ? te.kind || '' : ''; o.teleT = te ? te.t || 0 : 0; o.teleDur = te ? te.dur || 0 : 0;
  o.spawnA = s.spawnA ?? o.a;
  return o;
}

// ------------------------------------------------------------------ cache

const part = (t, stock) => (t && t.id ? (t.id === 'plasma' ? 'plasma' : t.id + (t.mk || 1)) : stock);
export function shipKey(modelId, livery, tech, lod, flags) {
  return `${modelId}|${livery}|${flags && flags.emblem ? 1 : 0}|${flags && flags.crown ? 1 : 0}|${part(tech && tech.gun, 'plasma')}|`
    + `${part(tech && tech.heavy, '-')}|${part(tech && tech.defense, '-')}|${part(tech && tech.drive, '-')}|${lod}`;
}
const techCopy = (t) => {
  const o = {};
  for (const l of LINES) { const x = t && t[l]; o[l] = x && x.id ? { id: x.id, mk: x.mk || 1 } : null; }
  if (!o.gun) o.gun = { id: 'plasma', mk: 1 };
  return o;
};

export class ShipCache {
  constructor({ max = 40, idle = 30 } = {}) {
    this.map = new Map(); this.queue = []; this.max = max; this.idle = idle; this.seq = 0;
    this.bakes = 0; this.lastBakeMs = 0;
  }
  _entry(modelId, livery, tech, lod, flags) {
    const key = shipKey(modelId, livery, tech, lod, flags);
    let e = this.map.get(key);
    if (!e) {
      if (this.map.size >= this.max) this._evict();
      e = { key, modelId, livery, tech: techCopy(tech), lod, flags: { emblem: !!(flags && flags.emblem), crown: !!(flags && flags.crown) },
        body: null, glow: null, ready: false, queued: false, refs: 0, idleSince: -1, used: 0, waiters: [], tris: 0, glowTris: 0, ms: 0 };
      this.map.set(key, e);
    }
    e.used = ++this.seq;
    return e;
  }
  _enqueue(e) { if (!e.ready && !e.queued) { e.queued = true; this.queue.push(e); } }
  // A view wants this geometry: refcount + 1, queued for baking if new (3.11).
  get(modelId, livery, tech, lod, flags) {
    const e = this._entry(modelId, livery, tech, lod, flags);
    e.refs++; e.idleSince = -1;
    this._enqueue(e);
    return e;
  }
  // Queue a bake nobody waits for yet (reinforcements, ambushes, mission flagships).
  prewarm(modelId, livery, tech, lod, flags) {
    const e = this._entry(modelId, livery, tech, lod, flags);
    this._enqueue(e);
    return e;
  }
  release(e) {
    if (!e) return;
    e.refs = Math.max(0, e.refs - 1); e.used = ++this.seq;
    if (!e.refs) e.idleSince = -1;   // stamped by the next sweep
  }
  // Synchronous bake: the crew's ship, the preview, the gallery.
  bakeNow(e) {
    if (e.ready) return e;
    const t0 = performance.now();
    let out;
    BAKE.solid = e.lod === 'eye' || e.lod === 'eyeclose';
    try { out = buildShip(e.modelId, { livery: e.livery, emblem: e.flags.emblem, crown: e.flags.crown, tech: e.tech, lod: e.lod === 'close' || e.lod === 'eyeclose' ? 'close' : 'play' }); }
    catch (err) { console.warn('ship bake failed', e.key, err); out = null; }
    BAKE.solid = false;
    if (!out || !out.body) out = missingModel(e.modelId);
    e.body = out.body; e.glow = out.glow; e.tris = out.tris || 0; e.glowTris = out.glowTris || 0;
    e.ms = e.ms0 = performance.now() - t0; this.lastBakeMs = e.ms; this.bakes++;
    e.ready = true;
    if (e.queued) { e.queued = false; this._unqueue(e); }
    for (let i = 0; i < e.waiters.length; i++) e.waiters[i]._attach();
    e.waiters.length = 0;
    return e;
  }
  _unqueue(e) {
    const q = this.queue, i = q.indexOf(e);
    if (i < 0) return;
    for (let j = i; j < q.length - 1; j++) q[j] = q[j + 1];
    q.length--;
  }
  // Once per frame: bake at most ONE queued entry, the one whose nearest waiting ship is closest to the camera;
  // prewarmed entries nobody waits for go last, oldest first.
  tick(camX = 0, camY = 0) {
    const q = this.queue;
    if (!q.length) return null;
    let best = null, bestD = Infinity;
    for (let i = 0; i < q.length; i++) {
      const e = q[i], ws = e.waiters;
      for (let j = 0; j < ws.length; j++) {
        const p = ws[j].p, dx = p.x - camX, dy = p.y - camY, d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = e; }
      }
    }
    if (!best) best = q[0];
    q.length && this.bakeNow(best);
    return best;
  }
  // Call every 10 s: dispose entries nobody has used for `idle` seconds.
  sweep(now) {
    for (const e of this.map.values()) {
      if (e.refs) continue;
      if (e.idleSince < 0) e.idleSince = now;
      else if (now - e.idleSince >= this.idle) this._drop(e);
    }
  }
  _evict() {
    let old = null;
    for (const e of this.map.values()) if (!e.refs && (!old || e.used < old.used)) old = e;
    if (old) this._drop(old);
  }
  _drop(e) {
    if (e.queued) { e.queued = false; this._unqueue(e); }
    if (e.body) e.body.dispose();
    if (e.glow) e.glow.dispose();
    e.body = e.glow = null; e.ready = false;
    this.map.delete(e.key);
  }
  stats() {
    let ready = 0, tris = 0;
    for (const e of this.map.values()) if (e.ready) { ready++; tris += e.tris; }
    return { entries: this.map.size, ready, queued: this.queue.length, bakes: this.bakes, lastBakeMs: this.lastBakeMs, tris };
  }
  dispose() { for (const e of [...this.map.values()]) this._drop(e); this.queue.length = 0; }
}

// A model id with no recipe still draws: a magenta box of its radius (the gallery labels it "Nobody built me yet").
function missingModel(id) {
  const A = ANCHORS[id], r = A ? A.R0 : 20;
  const b = new Bake('play');
  b.box(0, 0, 0, r * 1.6, r * 0.5, r * 1.2, '#ff3bd8', { bevel: r * 0.08 });
  return b.finish();
}

// ------------------------------------------------------------------ view

const _v = new THREE.Vector3();
// Node matrices are written without passing a single float through a call (V8 boxes floats that cross a non-inlined call,
// and that is garbage per frame): the numbers go into the argument block J, then pivot(out, P, axis) builds
//   out = T(P) · R · T(J.t) · S(J.s) · T(-P)
// with P an [x, y, z] pivot in hull-local design units and R a turn of J[0] radians about axis (0 none, 1 x, 2 y, 3 z),
// or (axis 4) Ry(J[0]) · Rx(J[7]) for the singularity's tilted spin. setJ() resets J to no turn, no shift, unit scale.
// Every P is a FROZEN array (anchors.js data is frozen; frz() freezes the rest): reading P[k] where frozen and plain
// double arrays meet makes V8 box each read, which is garbage per call.
const J = new Float64Array(8), J0 = new Float64Array([0, 0, 0, 0, 1, 1, 1, 0]);
const frz = (x, y, z) => Object.freeze([x, y, z]);
const NONE = 0, AX = 1, AY = 2, AZ = 3, AYX = 4, ORIGIN = frz(0, 0, 0);
const setJ = () => J.set(J0);
function pivot(out, P, axis) {
  const e = out.elements, c = Math.cos(J[0]), s = Math.sin(J[0]);
  let r00 = 1, r01 = 0, r02 = 0, r10 = 0, r11 = 1, r12 = 0, r20 = 0, r21 = 0, r22 = 1;
  if (axis === AY) { r00 = c; r02 = s; r20 = -s; r22 = c; }
  else if (axis === AX) { r11 = c; r12 = -s; r21 = s; r22 = c; }
  else if (axis === AZ) { r00 = c; r01 = -s; r10 = s; r11 = c; }
  else if (axis === AYX) { const c2 = Math.cos(J[7]), s2 = Math.sin(J[7]); r00 = c; r01 = s * s2; r02 = s * c2; r11 = c2; r12 = -s2; r20 = -s; r21 = c * s2; r22 = c * c2; }
  const sx = J[4], sy = J[5], sz = J[6], tx = J[1], ty = J[2], tz = J[3], px = P[0], py = P[1], pz = P[2];
  const l00 = r00 * sx, l10 = r10 * sx, l20 = r20 * sx, l01 = r01 * sy, l11 = r11 * sy, l21 = r21 * sy, l02 = r02 * sz, l12 = r12 * sz, l22 = r22 * sz;
  e[0] = l00; e[1] = l10; e[2] = l20; e[3] = 0;
  e[4] = l01; e[5] = l11; e[6] = l21; e[7] = 0;
  e[8] = l02; e[9] = l12; e[10] = l22; e[11] = 0;
  e[12] = px + r00 * tx + r01 * ty + r02 * tz - (l00 * px + l01 * py + l02 * pz);
  e[13] = py + r10 * tx + r11 * ty + r12 * tz - (l10 * px + l11 * py + l12 * pz);
  e[14] = pz + r20 * tx + r21 * ty + r22 * tz - (l20 * px + l21 * py + l22 * pz);
  e[15] = 1;
  return out;
}
const _L = new THREE.Matrix4();
const LINE_I = { gun: 0, heavy: 1, defense: 2, drive: 3 };
// Install pop: 0 -> 1 over 0.4 s with a back-ease overshoot to about 1.18 (50 9.4).
const popScale = (u) => { if (u >= 1) return 1; const k = u - 1; return Math.max(0, 1 + 3.42 * k * k * k + 2.42 * k * k); };
// BOING: 0.4 at 0.08 s, 1.5 at 0.2 s, 1.0 at 0.5 s (50 9.4).
const boingScale = (t) => {
  const ss = (u) => u * u * (3 - 2 * u);
  if (t < 0.08) return 1 - 0.6 * ss(t / 0.08);
  if (t < 0.2) return 0.4 + 1.1 * ss((t - 0.08) / 0.12);
  if (t < 0.5) return 1.5 - 0.5 * ss((t - 0.2) / 0.3);
  return 1;
};

export class ShipView {
  // ship: a sim ship, or null with opts.params (preview, gallery). opts: { emblem, crown, params, preview, seed, bakeNow, eye }
  constructor(cache, ship, opts = {}) {
    this.cache = cache;
    this.p = makeParams();
    if (ship) readShip(ship, this.p); else if (opts.params) Object.assign(this.p, opts.params);
    this.p.preview = !!opts.preview;
    this.id = this.p.id;
    this.eye = !!opts.eye;   // drawn for 3D mode
    this.lod = opts.lod || (this.eye ? (this.p.lod === 'close' ? 'eyeclose' : 'eye') : this.p.lod);   // fixed for the life of the view (50 3.10), but see _detail
    this.root = new THREE.Group();
    this.model = new THREE.Group();
    this.root.matrixAutoUpdate = this.model.matrixAutoUpdate = false;   // _pose() writes both matrices
    this.root.add(this.model);
    this.pose = { sx: 1, sy: 1, sz: 1, roll: 0, pitch: 0, ox: 0, oy: 0, oz: 0, hidden: false };
    this.body = this.glow = null; this.entry = null;
    this.dead = false; this.dyingLeft = 0; this.stamp = 0;
    // animation state (numbers only)
    this.t = 0; this.lastA = this.p.a; this.bank = 0; this.pitch = 0; this.baseRoll = 0; this.basePitch = 0; this.baseY = 0;
    this.yaw = new Float32Array(6); this.recoil = new Float32Array(6); this.recoilDur = new Float32Array(6).fill(0.12);
    this.squash = 0; this.gunFlash = 0; this.heavyYaw = 0; this.lid = 0; this.jaw = 0; this.flameOn = false;
    this.kegT = 9; this.kegOut = false; this.kegIn = 1;
    this.ringPh = 0; this.reelPh = 0; this.ballPh = 0; this.coilPh = 0; this.spinPh = 0; this.hullPh = 0;
    this.boingT = 9; this.springT = 9; this.blinkT = 0; this.gadgetT = 0; this.smokeT = 0; this.maneuverT = 0; this.maneuverId = '';
    this.brace = 0; this.wedge = 0; this.engine = 0; this.coughT = 0; this.coughNext = 0.8;
    this.teleKind = ''; this.teleAge = 0; this.teleDur = 0;
    this.kickX = 0; this.kickZ = 0; this.kickRoll = 0; this.kickT = 0; this.baseX = 0; this.baseZ = 0; this.heading = this.p.a;
    this.flash = 0; this.ghostAsk = 0; this.stutterT = 0;
    this.u = { damage: 0, burn: 0, wobble: 0, stun: 0, jam: 0, ghost: 0, lights: 1, canopy: 1 };
    this.pop = new Float64Array([1, 1, 1, 1]); this.popT = new Float64Array([9, 9, 9, 9]);   // install pop per line (gun heavy defense drive)
    this.focusLine = ''; this.focusT = 0; this.focusHold = null; this.focusNow = '';   // focusHold: a line held lit (the preview's highlight)
    this.sdt = 0; this.fdt = 0; this.readyH = 1; this.aimH = 0; this.frozen = false; this.defOn = false; this.posX = this.p.x; this.posZ = this.p.y; this.posH = this.p.z || 0;
    this.emblem = !!(opts.emblem ?? (FACTION_IDS[this.p.livery] && !this.p.isPlayer));
    this.crown = !!(opts.crown ?? this.p.crown);
    this._setModel(this.p.modelId, opts.seed);
    this._key();
    this.entry = cache.get(this.p.modelId, this.p.livery, this.techObj, this.lod, this.flags);
    if (opts.bakeNow) cache.bakeNow(this.entry);
    if (this.entry.ready) this._attach(); else this.entry.waiters.push(this);
  }
  _setModel(modelId, seed) {
    const A = ANCHORS[modelId];
    this.modelId = modelId;
    this.A = A || { R0: this.p.radius, cls: 0, m: 1, guns: [], engines: [], dome: [this.p.radius, this.p.radius * 0.5, this.p.radius] };
    const A2 = this.A, cls = A2.cls || 0, typ = this.p.type;
    this.structure = !!(STRUCTS[typ] || STRUCTS[modelId]);
    this.isTurret = modelId === 'turret'; this.isOutpost = modelId === 'outpost';
    this.cls = cls; this.big = cls === 3 || typ === 'flagship';
    this.bankMax = this.structure ? 0 : BANK[cls]; this.bob = this.structure ? 0.4 : BOB[cls]; this.slew = this.structure ? (this.isOutpost ? 6 : 10) : SLEW[cls];
    this.tri = !!A2.fan;
    const dy = A2.dome ? A2.dome[1] : A2.R0 * 0.4;
    this.mid = frz(0, 0.4 * dy, 0);
    this.stY = 0.35 * dy;
    // station points keyed by their full anchor name, so anchorWorld('station:helm') looks up without building strings
    this.stPts = {};
    if (A) { const S = stationsOf(modelId); for (const k in S) this.stPts['station:' + k] = S[k]; }
    // the drive pods pop about the midpoint of the two drive mounts (one node carries both)
    const d = A2.drive;
    this.drivePiv = d && d.length ? frz((d[0][0] + d[d.length - 1][0]) / 2, (d[0][1] + d[d.length - 1][1]) / 2, (d[0][2] + d[d.length - 1][2]) / 2) : this.mid;
    const ra = HULL_RECIPES && HULL_RECIPES[modelId] && HULL_RECIPES[modelId].anim;   // copied with frozen pivots (see pivot())
    this.recipeAnim = ra ? ra.map((a) => ({ ...a, at: a.at ? frz(a.at[0], a.at[1], a.at[2]) : NO_ANCHOR })) : null;
    // the Plushie turret's head rides a coil spring on hullA (npchulls: helix from y = gun mount - 2.3 up to the mount)
    this.springBase = modelId === 'turret' && liveryFaction(this.p.livery) === 'plush' && A2.guns.length ? frz(0, A2.guns[0][1] - 2.3, 0) : null;
    if (this.mats) disposeShipMaterials(this.mats);
    this.mats = makeShipMaterials(this.p.preview ? A2.R0 : this.p.radius, seed ?? (this.p.preview ? hashSeed(modelId) : (this.p.id * 0.6180339 % 1) * 50), this.eye);
    if (this.eye) {   // zonesOf at the design radius is in design units, ship axes (x forward, y starboard, z up)
      const Z = A ? zonesOf(modelId, A.R0) : [], q = this.mats.zones, n = q.n.value = Math.min(ZONE_MAX, Z.length);
      this.zoneSt = new Uint8Array(ZONE_MAX);
      for (let i = 0; i < n; i++) { q.at[i].set(Z[i].x, Z[i].z, Z[i].y, 1 / Z[i].r); this.zoneSt[i] = STN[Z[i].id]; q.hurt[i] = this.p.hurt[this.zoneSt[i]]; }
    }
    for (let i = 0; i < this.mats.nodes.length; i++) this.mats.nodes[i].identity();
  }
  // The key parts this view was baked with, kept as plain fields so a change is found without building strings.
  _key() {
    const p = this.p;
    this.k = { model: p.modelId, livery: p.livery, emblem: !!this.emblem, crown: !!this.crown, gun: p.gun, gunMk: p.gunMk,
      heavy: p.heavy, heavyMk: p.heavyMk, defense: p.defense, defenseMk: p.defenseMk, drive: p.drive, driveMk: p.driveMk };
    const L = (id, mk) => (id ? { id, mk } : null);
    this.techObj = { gun: L(p.gun || 'plasma', p.gunMk || 1), heavy: L(p.heavy, p.heavyMk), defense: L(p.defense, p.defenseMk), drive: L(p.drive, p.driveMk) };
    this.flags = { emblem: !!this.emblem, crown: !!this.crown };
    this.piv = techPivots(this.A, this.techObj, this.piv || {});   // hull-space pivots of the moving module parts
  }
  keyChanged() {
    const p = this.p, k = this.k;
    return k.model !== p.modelId || k.livery !== p.livery || k.emblem !== !!this.emblem || k.crown !== !!this.crown
      || k.gun !== p.gun || k.gunMk !== p.gunMk || k.heavy !== p.heavy || k.heavyMk !== p.heavyMk
      || k.defense !== p.defense || k.defenseMk !== p.defenseMk || k.drive !== p.drive || k.driveMk !== p.driveMk;
  }
  // Swap to the geometry for the current params (a refit, a livery change, a new hull). now = bake synchronously.
  rekey(now = false) {
    const old = this.entry;
    if (this.p.modelId !== this.k.model) {   // a new hull: the old meshes cannot use the new materials
      if (this.body) this.model.remove(this.body, this.glow);
      this.body = this.glow = null;
      this._setModel(this.p.modelId);
    }
    this._key();
    const e = this.cache.get(this.p.modelId, this.p.livery, this.techObj, this.lod, this.flags);
    if (e === old) { this.cache.release(old); return; }
    this._unwait(old);
    this.entry = e;
    if (now) this.cache.bakeNow(e);
    if (e.ready) this._attach(); else e.waiters.push(this);   // the old meshes keep drawing until the new bake is ready
    this.cache.release(old);
  }
  // 3D mode: the fine bake for what is big in a window (it queues like any bake; the coarse one draws until it is there).
  // px, pz: the crew's ship. The crew's own ship is seen only when it is lost, and then from close by.
  _detail(px, pz) {
    if (this.p.lod === 'close' || !this.entry) return;
    const dx = this.p.x - px, dz = this.p.y - pz, k = this.p.radius / Math.sqrt(dx * dx + dz * dz + 1), fine = this.lod === 'eyeclose';
    if (fine ? k > EYE.far : k < EYE.near) return;
    this.lod = fine ? 'eye' : 'eyeclose';
    this.rekey();
  }
  _unwait(e) { if (!e) return; const i = e.waiters.indexOf(this); if (i >= 0) e.waiters.splice(i, 1); }
  _attach() {
    const e = this.entry;
    if (!e || !e.ready) return;
    if (this.body) { this.model.remove(this.body, this.glow); }
    this.body = new THREE.Mesh(e.body, this.mats.body);
    this.glow = new THREE.Mesh(e.glow, this.mats.glow);
    this.glow.renderOrder = 20;   // the ship glow slot of 60 3.2
    this.body.matrixAutoUpdate = this.glow.matrixAutoUpdate = false;
    this.model.add(this.body, this.glow);
  }
  get ready() { return !!this.body; }

  setFlash(k) { if (k > this.flash) this.flash = k; }
  setGhost(k) { this.ghostAsk = k; }
  // The preview's highlight: hold a line lit (gold pulse and gold ink) until cleared with null.
  setFocus(line) { this.focusHold = line || null; }
  // Plays the install pop (and the 0.6 s gold pulse) on a line, as on the `install` event.
  popLine(line) { const i = LINE_I[line]; if (i !== undefined) { this.popT[i] = 0; this.focusLine = line; this.focusT = 0.6; } }

  onEvent(ev) {
    const p = this.p;
    switch (ev.type) {
      case 'shot': {
        this.gunFlash = 1;
        const rc = RECOIL[p.gun];
        const K = this.A.guns.length;
        if (p.gun === 'bubble') this.squash = 0.15;
        if (this.springBase) this.springT = 0;
        if (rc && rc[0] > 0 && K) {
          let b = ev.barrel;
          if (this.tri) b = 0;   // the Tri-Cannon fires as one: the nose turret takes every shot's recoil
          if (b == null || b < 0) for (let i = 0; i < K; i++) { this.recoil[i] = rc[0]; this.recoilDur[i] = rc[1]; }
          else { b = Math.min(b, K - 1); this.recoil[b] = rc[0]; this.recoilDur[b] = rc[1]; }
        }
        break;
      }
      case 'heavy':
        if (p.heavy === 'kegs') { this.kegT = 0; this.kegOut = true; this.kegIn = 0; }
        if (p.heavy === 'dragonfire') this.flameOn = true;
        break;
      case 'flameOn': this.flameOn = true; break;
      case 'flameOff': this.flameOn = false; break;
      case 'hit': {
        this.flash = 1;
        let dx = p.x - (ev.x ?? p.x), dy = p.y - (ev.y ?? p.y);
        const l = Math.hypot(dx, dy);
        if (l > 1e-6) { dx /= l; dy /= l; } else { dx = -Math.cos(p.a); dy = -Math.sin(p.a); }
        const amp = this.big ? 0.6 : 1.5;
        this.kickX = dx * amp; this.kickZ = dy * amp;
        this.kickRoll = 0.12 * (dx * -Math.sin(p.a) + dy * Math.cos(p.a));   // roll away from the hit (starboard is (-sin a, cos a))
        this.kickT = 0.2;
        break;
      }
      case 'lastStand': this.flash = 1; break;
      case 'gadget': this.gadgetT = ev.dur || 3; if (p.defense === 'smoke') this.smokeT = 3; break;
      case 'gadgetEnd': this.gadgetT = 0; break;
      case 'maneuver':
        this.maneuverId = ev.id || ''; this.maneuverT = ev.dur || 0.3;
        if (p.drive === 'blink' || ev.id === 'blink') this.blinkT = 0.3;
        if (p.drive === 'springy' || ev.id === 'boing') this.boingT = 0;
        break;
      case 'maneuverEnd': this.maneuverT = 0; break;
      case 'telegraph': this.teleKind = ev.kind || ''; this.teleAge = 0; this.teleDur = ev.dur || 0.8; break;
      case 'install': this.popLine(ev.line); break;
      case 'bossPhase': this.stutterT = 2.5; break;
      default: break;
    }
  }

  // Per frame. ship = null once it has died (9.1): frozen in its last pose, engines and lights fall to 0.
  update(ship, simDt, fxDt, time) {
    if (ship) { readShip(ship, this.p); this.dead = false; } else this.dead = true;
    this._apply(simDt, fxDt, time);
  }
  // Per frame for callers without a sim ship (the preview, the gallery): params is a makeParams() object they fill.
  updateFrom(params, simDt, fxDt, time) {
    if (params !== this.p) Object.assign(this.p, params);
    this.dead = false;
    this._apply(simDt, fxDt, time);
  }

  // The frame, in small steps that read the clocks from the view (no float crosses a call, so no garbage per frame).
  _apply(simDt, fxDt, t) {
    this.sdt = simDt; this.fdt = fxDt; this.t = t;
    this._pose(); this._timers(); this._guns(); this._heavyNodes(); this._defenseNodes(); this._driveNodes(); this._hullNodes();
    this._channels(); this._uniforms();
  }
  // 9.1: position, scale, heading, bank, pitch, idle sway, bob, hit kick, then the effects' pose (applied, then reset).
  _pose() {
    const p = this.p, A = this.A, pose = this.pose, sdt = this.sdt, fdt = this.fdt, t = this.t, id = this.id;
    if (!this.dead) {
      if (sdt > 0 && !p.preview) {   // the preview's turntable neither banks nor pitches
        const turn = wrap(p.a - this.lastA) / sdt;
        this.bank += (clamp(turn * 0.25, -this.bankMax, this.bankMax) * (this.eye ? EYE.bank : 1) - this.bank) * Math.min(1, sdt * 6);
        const pt = (0.05 * p.thrust - 0.04 * p.brake) * (this.cls === 3 ? 0.4 : 1) + (this.eye ? clamp(p.vz * EYE.climb, -EYE.climbMax, EYE.climbMax) : 0);
        this.pitch += (pt - this.pitch) * Math.min(1, sdt * 4);
      }
      this.lastA = p.a;
      if (this.kickT > 0) this.kickT = Math.max(0, this.kickT - fdt);
      const kk = this.kickT / 0.2, ke = kk * kk;
      this.baseRoll = this.bank + 0.03 * Math.sin(1.3 * t + id) + this.kickRoll * ke;
      this.basePitch = this.pitch;
      this.baseY = this.structure ? Math.sin(t + id) * this.bob : Math.sin(2 * t + id) * this.bob;
      this.baseX = this.kickX * ke; this.baseZ = this.kickZ * ke;
      this.heading = this.isTurret ? p.spawnA : p.a;
      this.posX = p.x; this.posZ = p.y; this.posH = p.z || 0;   // p.z: 3D mode's height off the plane
    }
    // root = T(ship); model = T(offset) · Ry(-heading) · Rx(roll) · Rz(pitch) · S (three's 'YXZ' order), written directly
    const re = this.root.matrix.elements;
    re[12] = this.posX; re[13] = this.posH; re[14] = this.posZ;
    const rp = this.root.position; rp.x = this.posX; rp.y = this.posH; rp.z = this.posZ;
    const sc = p.radius / A.R0, sx = sc * pose.sx, sy = sc * pose.sy, sz = sc * pose.sz;
    const ax = this.baseRoll + pose.roll, ay = -this.heading, az = this.basePitch + pose.pitch;
    const a = Math.cos(ax), b = Math.sin(ax), c = Math.cos(ay), d = Math.sin(ay), e = Math.cos(az), f = Math.sin(az);
    const ce = c * e, cf = c * f, de = d * e, df = d * f, me = this.model.matrix.elements;
    me[0] = (ce + df * b) * sx; me[1] = a * f * sx; me[2] = (cf * b - de) * sx; me[3] = 0;
    me[4] = (de * b - cf) * sy; me[5] = a * e * sy; me[6] = (df + ce * b) * sy; me[7] = 0;
    me[8] = a * d * sz; me[9] = -b * sz; me[10] = a * c * sz; me[11] = 0;
    me[12] = this.baseX + pose.ox; me[13] = this.baseY + pose.oy; me[14] = this.baseZ + pose.oz; me[15] = 1;
    this.root.visible = !!this.body && !pose.hidden;
    pose.sx = pose.sy = pose.sz = 1; pose.roll = pose.pitch = pose.ox = pose.oy = pose.oz = 0; pose.hidden = false;
    this.root.updateMatrixWorld(true);
  }
  _timers() {
    const p = this.p, ft = this.fdt;
    this.gunFlash *= Math.exp(-ft / 0.06);
    if (this.squash > 0) this.squash = Math.max(0, this.squash - ft);
    const rc = RECOIL[p.gun], rcA = rc ? rc[0] : 1;
    for (let i = 0; i < 6; i++) if (this.recoil[i] > 0) this.recoil[i] = Math.max(0, this.recoil[i] - rcA / this.recoilDur[i] * ft);
    this.springT += ft; this.boingT += ft;
    if (this.stutterT > 0) this.stutterT -= ft;
    if (this.gadgetT > 0) this.gadgetT -= ft;
    if (this.smokeT > 0) this.smokeT -= ft;
    if (this.maneuverT > 0) this.maneuverT -= ft;
    if (this.blinkT > 0) this.blinkT -= ft;
    if (this.focusT > 0) this.focusT -= ft;
    if (this.teleKind) {
      this.teleAge += this.sdt;
      if (!this.dead && !p.teleKind && this.teleAge > 0.05) this.teleKind = '';   // finished or cancelled by the sim
    }
    const pop = this.pop, popT = this.popT;
    for (let i = 0; i < 4; i++) { if (popT[i] < 1) { popT[i] += ft / 0.4; pop[i] = popScale(popT[i]); } else pop[i] = 1; }
    this.readyH = p.heavyCdMax > 0 ? clamp(1 - p.heavyCd / p.heavyCdMax, 0, 1) : 1;
    this.aimH = wrap(p.aim - p.a);
    this.frozen = this.dead || p.stunT > 0 || p.offHelm;
  }
  // 9.2: every turret turns to the aim (or droops, freezes, parks, scans); recoil, the bubble squash, the beam hum, the pop.
  _guns() {
    const p = this.p, A = this.A, m = A.m || 1, N = this.mats.nodes, t = this.t, id = this.id;
    const guns = A.guns || [], K = Math.min(6, guns.length);
    const droop = !this.dead && (p.offGuns || p.disabled), aimH = this.aimH;
    const step = this.slew * this.sdt;
    const popG = this.pop[0], sq = this.squash / 0.15;
    const hum = p.gun === 'disint' && p.gunOn ? 0.1 * (2 * hash(Math.floor(t * 30) + id) - 1) : 0;
    for (let i = 0; i < K; i++) {
      const g = guns[i], rest = this.isOutpost && g[0] < 0 ? Math.PI : 0;
      let target = this.yaw[i], twitch = 0;
      if (p.preview) target = rest + 0.5 * Math.sin(TAU * 0.4 * t + i * 0.9);
      else if (p.asleep) target = rest;
      else if (droop) { target = rest + (hash(id * 13 + i) * 2 - 1) * 0.6; twitch = 0.05 * Math.sin(TAU * 7 * t + i); }
      else if (this.frozen) target = this.yaw[i];
      else if (this.isTurret) target = wrap(p.a - p.spawnA);
      else if (this.isOutpost) target = rest + clamp(wrap(aimH - rest), -1.6, 1.6);
      else if (p.track) target = aimH;
      else target = 0.25 * Math.sin(0.6 * t + id);
      if (p.preview) this.yaw[i] = target;   // the preview's sweep is posed directly, so a frozen clock still shows it
      else this.yaw[i] += clamp(wrap(target - this.yaw[i]), -step, step);
      setJ(); J[0] = -(this.yaw[i] + twitch); J[1] = -this.recoil[i] * m; J[2] = hum * m;
      J[4] = popG * (1 - 0.2 * sq); J[5] = J[6] = popG * (1 + 0.15 * sq);
      pivot(N[NODE.gun0 + i], g, AY);
    }
    for (let i = K; i < 6; i++) N[NODE.gun0 + i].identity();
  }
  // 9.4 heavy: the base yaws for the aiming heavies and pops; node 8 is the torpedo, the lid, the jaw or the last keg.
  // Pivots come from modules.techPivots for this loadout (hull-local design units).
  _heavyNodes() {
    const p = this.p, A = this.A, m = A.m || 1, N = this.mats.nodes, ft = this.fdt, hv = p.heavy, pv8 = this.piv.heavyAnim, ready = this.readyH;
    if (hv === 'singularity' || hv === 'dragonfire') {
      const tgt = p.preview ? 0.35 * Math.sin(0.5 * this.t) : !this.frozen && !p.offHeavy && !p.asleep && p.track && !this.dead ? this.aimH : this.heavyYaw;
      const st = 5 * this.sdt;
      this.heavyYaw = p.preview ? tgt : this.heavyYaw + clamp(wrap(tgt - this.heavyYaw), -st, st);
    } else this.heavyYaw = 0;
    const H7 = N[NODE.heavy], H8 = N[NODE.heavyAnim];
    setJ(); J[0] = -this.heavyYaw; J[4] = J[5] = J[6] = this.pop[1];
    pivot(H7, (hv === 'kegs' ? A.stern : A.heavy) || this.mid, AY);
    if (!pv8) { H8.copy(H7); return; }
    setJ();
    if (hv === 'singularity') {          // sphere and rings ARE the torpedo: they grow back as it reloads, and spin
      this.spinPh += 1.5 * ft;
      J[0] = this.spinPh; J[7] = 0.4; J[4] = J[5] = J[6] = Math.cbrt(p.preview ? 1 : ready);
      H8.multiplyMatrices(H7, pivot(_L, pv8, AYX));
    } else if (hv === 'swarm') {         // the lid is shut while reloading and flips open 1.25 rad when ready
      this.lid = p.preview ? 1.25 : toward(this.lid, ready >= 1 && !this.dead ? 1.25 : 0, 8 * ft);
      J[0] = this.lid;
      H8.multiplyMatrices(H7, pivot(_L, pv8, AZ));
    } else if (hv === 'dragonfire') {    // the jaw drops 0.5 rad while the flame is on
      this.jaw = toward(this.jaw, this.flameOn && !this.dead ? 1 : 0, ft / 0.1);
      J[0] = -0.5 * this.jaw;
      H8.multiplyMatrices(H7, pivot(_L, pv8, AZ));
    } else if (hv === 'kegs') {          // the aft-most keg slides 4 units aft in 0.15 s and is gone, then grows back in 0.2 s
      this.kegT += ft;
      let slide = 0, s = 1;
      if (this.kegOut) {
        if (this.kegT < 0.15) slide = this.kegT / 0.15;
        else { s = 0; if (ready >= 1 || p.preview) { this.kegOut = false; this.kegIn = 0; } }
      } else if (this.kegIn < 1) { this.kegIn = Math.min(1, this.kegIn + ft / 0.2); s = this.kegIn; }
      J[1] = (this.piv.kegAft || -1) * 4 * m * slide; J[4] = J[5] = J[6] = s;
      H8.multiplyMatrices(H7, pivot(_L, pv8, NONE));
    } else H8.copy(H7);
  }
  // 9.4 defense: the core and flank add-ons pop about the defense anchor; BRACE clamps the slabs out; node 10 spins.
  _defenseNodes() {
    const p = this.p, N = this.mats.nodes, ft = this.fdt, df = p.defense, pv10 = this.piv.defenseAnim;
    this.defOn = p.overT > 0 || p.patchT > 0 || p.braceT > 0 || p.smokeT > 0 || this.gadgetT > 0 || this.smokeT > 0;
    this.brace = toward(this.brace, df === 'plate' && !this.dead && (p.braceT > 0 || this.gadgetT > 0) ? 1 : 0, ft / 0.1);
    const D9 = N[NODE.defense], D10 = N[NODE.defenseAnim];
    setJ(); J[4] = J[5] = J[6] = this.pop[2];
    pivot(D9, this.A.defense || this.mid, NONE);
    if (this.brace > 0) { setJ(); J[4] = J[6] = 1 + 0.06 * this.brace; D9.premultiply(pivot(_L, ORIGIN, NONE)); }
    if (!pv10 || df === 'plate') { D10.copy(D9); return; }
    setJ();
    if (df === 'aegis') { this.ringPh += 0.8 * (p.overT > 0 || this.gadgetT > 0 ? 4 : 1) * ft; J[0] = this.ringPh; D10.multiplyMatrices(D9, pivot(_L, pv10, AY)); }
    else if (df === 'nanostitch') { this.reelPh += (p.patchT > 0 || this.gadgetT > 0 ? 12 : 0.5) * ft; J[0] = this.reelPh; D10.multiplyMatrices(D9, pivot(_L, pv10, AZ)); }
    else if (df === 'smoke') { this.ballPh += (p.smokeT > 0 || this.smokeT > 0 ? 6 : 1.5) * ft; J[0] = this.ballPh; D10.multiplyMatrices(D9, pivot(_L, pv10, AY)); }
    else D10.copy(D9);
  }
  // 9.4 drive: both pods pop together; blink coils spin, springy springs bounce and BOING; the prow shudders while ramming.
  _driveNodes() {
    const p = this.p, A = this.A, N = this.mats.nodes, ft = this.fdt, t = this.t, dv = p.drive;
    const D11 = N[NODE.drive], pS = this.piv.driveS, pP = this.piv.driveP;
    setJ(); J[4] = J[5] = J[6] = this.pop[3];
    pivot(D11, this.drivePiv, NONE);
    if (dv === 'blink' && pS && pP) {
      this.coilPh += (this.blinkT > 0 || this.teleKind === 'blink' ? 10 : 2) * ft;
      setJ(); J[0] = this.coilPh;
      N[NODE.driveS].multiplyMatrices(D11, pivot(_L, pS, AX)); N[NODE.driveP].multiplyMatrices(D11, pivot(_L, pP, AX));
    } else if (dv === 'springy' && pS && pP) {
      setJ(); J[4] = this.boingT < 0.5 ? boingScale(this.boingT) : 1 + 0.12 * Math.min(1, p.thrust) * Math.sin(9 * t);
      N[NODE.driveS].multiplyMatrices(D11, pivot(_L, pS, NONE)); N[NODE.driveP].multiplyMatrices(D11, pivot(_L, pP, NONE));
    } else { N[NODE.driveS].copy(D11); N[NODE.driveP].copy(D11); }
    const ramming = p.ramT > 0 && !this.dead;
    setJ(); J[4] = J[5] = J[6] = this.pop[3];
    if (ramming) { J[2] = 0.3 * (2 * hash(Math.floor(t * 30)) - 1); J[3] = 0.3 * (2 * hash(Math.floor(t * 30) + 7) - 1); }
    pivot(N[NODE.prow], A.prow || NO_ANCHOR, NONE);
    if (ramming) this.wedge = toward(this.wedge, 1, ft / 0.15);
    else if (this.teleKind === 'ram' && this.teleDur > 0) this.wedge = Math.max(this.wedge > 0.6 ? toward(this.wedge, 0, ft / 0.2) : 0, 0.6 * clamp(this.teleAge / this.teleDur, 0, 1));
    else this.wedge = toward(this.wedge, 0, ft / 0.2);
  }
  // Hull nodes 15 to 18 and the spin node. The Plushie turret's head rides a coil spring (hullA) that boings when it fires.
  _hullNodes() {
    const N = this.mats.nodes, ra = this.recipeAnim;
    for (let i = NODE.hullA; i <= NODE.hullD; i++) N[i].identity();
    if (this.springBase) {
      const st = this.springT, q = st < 0.6 ? 0.35 * Math.exp(-st * 7) * Math.cos(st * 26) : 0;
      setJ(); J[5] = 1 - q; pivot(N[NODE.hullA], this.springBase, NONE);
      setJ(); J[2] = -q * 2.3; N[NODE.gun0].premultiply(pivot(_L, ORIGIN, NONE));
    }
    if (ra) {
      this.hullPh += this.fdt;
      for (let i = 0; i < ra.length; i++) {
        const a = ra[i];
        setJ();
        if (a.kind === 'bob') { J[2] = (a.amp || 1) * this.gunFlash * Math.sin(this.hullPh * (a.rate || 20)); pivot(N[a.node], a.at || NO_ANCHOR, NONE); }
        else { J[0] = this.hullPh * (a.rate || 1); pivot(N[a.node], a.at || NO_ANCHOR, a.axis === 'x' ? AX : a.axis === 'z' ? AZ : AY); }
      }
    }
    setJ(); J[0] = 5 * this.t; pivot(N[NODE.spin], ORIGIN, AY);
  }
  // 3.8, 9.2, 9.3, 9.5: every fx channel.
  _channels() {
    const p = this.p, fx = this.mats.fx, t = this.t, ft = this.fdt, id = this.id, dead = this.dead, u = this.u, ready = this.readyH;
    let lt = 1, ct = 1;
    if (dead) { lt = 0; ct = 0; }
    else if (p.asleep || p.disabled) { lt = 0.2; ct = 0.2; }
    else {
      if (p.offReactor || this.stutterT > 0) lt = hash(Math.floor(t * 10) + id * 3.7) > 0.5 ? 0.9 : 0.05;
      if (p.offHelm || this.stutterT > 0) ct = hash(Math.floor(t * 10) + id * 5.1) > 0.5 ? 0.9 : 0.05;
    }
    u.lights = dead ? toward(u.lights, 0, 3 * ft) : lt;
    u.canopy = dead ? toward(u.canopy, 0, 3 * ft) : ct;
    fx[FX.on] = 1; fx[FX.lights] = u.lights; fx[FX.canopy] = u.canopy;
    // engines (9.3): a pilot light, thrust, +0.6 for RAMMING SPEED and AFTERBURN; rise 12/s, fall 5/s; cough, sputter
    let et = dead || p.offEngine || p.stunT > 0 || p.asleep || p.disabled ? 0 : Math.max(0.1, p.thrust) + (p.ramT > 0 || p.afterT > 0 ? 0.6 : 0);
    if (!dead && p.offEngine) {
      this.coughT += ft;
      if (this.coughT > this.coughNext) { this.coughT = 0; this.coughNext = 0.6 + 0.6 * hash(t * 3.3 + id); }
      if (this.coughT < 0.1) et = 0.4;
    }
    this.engine = p.preview ? et : et > this.engine ? Math.min(et, this.engine + 12 * ft) : Math.max(et, this.engine - 5 * ft);
    fx[FX.engine] = !dead && p.hp < 0.4 * p.maxHp && hash(Math.floor(12 * t) + id) > 0.85 ? this.engine * 0.3 : this.engine;
    // main gun: shot flash, beam heat, the beam/storm wind-up; heavy readiness; gadget, maneuver and wedge
    let gch = Math.max(this.gunFlash, p.gunOn ? 0.6 + 0.4 * p.gunHeat : 0);
    if ((this.teleKind === 'beam' || this.teleKind === 'storm') && this.teleDur > 0) gch = Math.max(gch, clamp(this.teleAge / this.teleDur, 0, 1));
    if (p.preview) gch = Math.max(gch, 0.35 + 0.25 * Math.sin(3 * t));
    const quiet = dead || p.asleep || p.disabled;
    fx[FX.gun] = quiet || p.offGuns ? 0 : gch;
    fx[FX.heavy] = quiet || p.offHeavy ? 0 : p.preview || ready >= 1 ? 1 : 0.15 + 0.5 * ready;
    fx[FX.defense] = dead ? 0 : this.defOn ? 1 : 0.35;
    fx[FX.drive] = dead ? 0 : p.afterT > 0 ? 1.6 : p.ramT > 0 || this.maneuverT > 0 || this.blinkT > 0 ? 1 : 0.12;
    fx[FX.wedge] = p.ramT > 0 && !dead ? this.wedge * (0.9 + 0.2 * hash(Math.floor(t * 20) + id)) : this.wedge;
    // statuses and damage (9.5), eased on the effects clock
    if (!dead) {
      u.damage = toward(u.damage, clamp(1 - p.hp / p.maxHp, 0, 1), 2 * ft);
      u.burn = toward(u.burn, p.burnT > 0 ? 1 : 0, 5 * ft);
      u.wobble = toward(u.wobble, clamp(p.bubStage, 0, 3) / 3, 5 * ft);
      u.stun = toward(u.stun, p.stunT > 0 ? 1 : 0, 8 * ft);
      u.jam = toward(u.jam, p.jamT > 0 ? 1 : 0, 8 * ft);
    }
    u.ghost = toward(u.ghost, Math.max(!dead && p.invuln > 0 ? 1 : 0, this.ghostAsk), 8 * ft);
    this.flash = Math.max(0, this.flash - ft / 0.12);
    fx[FX.burn] = u.burn;
    fx[FX.bubbled] = u.wobble * (Math.round(p.bubStage) === 2 ? 1 + 0.15 * Math.sin(12 * t) : 1);
    fx[FX.stun] = u.stun; fx[FX.jam] = u.jam;
    fx[FX.pulse] = 0.75 + 0.25 * Math.sin(2.4 * t + id);
  }
  // Body uniforms, written only when they change (a uniform's value field holds numbers and objects, so V8 boxes each store).
  _uniforms() {
    const U = this.mats.body.uniforms, u = this.u;
    if (U.uDamage.value !== u.damage) U.uDamage.value = u.damage;
    if (U.uBurn.value !== u.burn) U.uBurn.value = u.burn;
    if (U.uWobble.value !== u.wobble) U.uWobble.value = u.wobble;
    if (U.uStun.value !== u.stun) U.uStun.value = u.stun;
    if (U.uJam.value !== u.jam) U.uJam.value = u.jam;
    if (U.uGhost.value !== u.ghost) U.uGhost.value = u.ghost;
    const fv = this.eye ? this.flash * 0.35 : this.flash;   // in a gun sight a full white flash would fill the glass
    if (U.uFlash.value !== fv) U.uFlash.value = fv;
    if (this.eye && !this.dead) {   // a part chars within half a second of the hit, and is clean again as fast as it is mended
      const q = this.mats.zones, k = 2.5 * this.fdt;
      for (let i = 0; i < q.n.value; i++) q.hurt[i] = toward(q.hurt[i], this.p.hurt[this.zoneSt[i]], k);
    }
    const fl = this.focusHold || (this.focusT > 0 ? this.focusLine : '');
    if (fl !== this.focusNow) {
      this.focusNow = fl;
      const fr = fl && LINE_NODES[fl];
      if (fr) U.uFocus.value.set(fr[0], fr[1]); else U.uFocus.value.set(-9, -9);
    }
  }

  // World position of an anchor (50 §5, 12.3), following the turret yaw and module nodes. out gets three.js world
  // coordinates (x, height, z = sim y). Never fails: missing anchors fall back as 50 §5 lists.
  anchorWorld(name, i = 0, out = _v) {
    const A = this.A, N = this.mats.nodes, m = A.m || 1, R0 = A.R0;
    let x = 0, y = 0, z = 0, node = 0, q;
    switch (name) {
      case 'gun': case 'muzzle': {
        const g = A.guns || [];
        if (name === 'muzzle' && this.tri && A.fan && i !== 1) {
          q = A.fan[i === 2 ? 1 : 0]; x = q[0]; y = q[1]; z = q[2];
          break;
        }
        const k = this.tri ? 0 : i < g.length ? i : 0;
        q = g[k];
        if (!q) { q = this.mid; x = q[0]; y = q[1]; z = q[2]; break; }
        x = q[0]; y = q[1]; z = q[2]; node = NODE.gun0 + k;
        if (name === 'muzzle') { const mz = muzzleOf(this.p.gun, this.p.gunMk); x += mz[0] * m; y += mz[1] * m; }
        break;
      }
      case 'heavy': q = A.heavy || this.mid; node = A.heavy ? NODE.heavy : 0; break;
      case 'stern': q = A.stern || [-R0, 0, 0]; break;
      case 'defense': q = A.defense || this.mid; node = A.defense ? NODE.defense : 0; break;
      case 'flank': q = (A.flank && (A.flank[i] || A.flank[0])) || this.mid; node = A.flank ? NODE.defense : 0; break;
      case 'drive': q = (A.drive && (A.drive[i] || A.drive[0])) || this.mid; node = A.drive ? NODE.drive : 0; break;
      case 'prow': q = A.prow || [R0, 0, 0]; node = A.prow ? NODE.prow : 0; break;
      case 'engine': q = (A.engines && (A.engines[i] || A.engines[0])) || [-R0, 0, 0]; break;
      case 'smoke': q = (A.smoke && (A.smoke[i] || A.smoke[0])) || this.mid; break;
      default: { const s = this.stPts[name]; q = null; if (s) { x = s[0]; y = this.stY; z = s[1]; } }
    }
    if (q && name !== 'gun' && name !== 'muzzle') { x = q[0]; y = q[1]; z = q[2]; }
    _v.set(x, y, z);
    if (node) _v.applyMatrix4(N[node]);
    _v.applyMatrix4(this.model.matrixWorld);
    out.x = _v.x; out.y = _v.y; out.z = _v.z;
    return out;
  }

  dispose() {
    if (this.root.parent) this.root.parent.remove(this.root);
    this._unwait(this.entry);
    this.cache.release(this.entry);
    this.entry = null;
    disposeShipMaterials(this.mats);
    this.body = this.glow = null;
  }
}

// MUZZLE[item][mk] (50 8.1) as [x, y] in module units: accepts a per-mark array, an object keyed by mark, or one pair.
function muzzleOf(id, mk) {
  const t = MUZZLE && MUZZLE[id];
  if (!t) return NO_ANCHOR;
  if (typeof t[0] === 'number') return t;
  if (Array.isArray(t)) return t[Math.min(t.length, mk || 1) - 1] || t[0];
  return t[mk] || t[1] || NO_ANCHOR;
}

// ------------------------------------------------------------------ layer

const LOD = Object.freeze({ play: 'play', close: 'close' }), LOD3 = Object.freeze({ play: 'eye', close: 'eyeclose' });
const BOOM_HOLD = { M: 0.3, L: 2.2 };   // death-scene lengths of 60 5.6
const tierOf = (v) => {
  const ty = v.p.type, c = v.cls;
  if (ty === 'flagship' || ty === 'outpost' || v.modelId === 'outpost' || c === 3) return 'L';
  if (ty === 'frigate' || ty === 'bulwark' || ty === 'freighter' || c === 2 || /^(bulwark|freighter)_/.test(v.modelId)) return 'M';
  return 'S';
};

export class ShipLayer {
  // parent: the THREE.Scene (or a Group in it). opts: { cache } to share a ShipCache (the preview uses the same one).
  constructor(parent, opts = {}) {
    this.parent = parent;
    this.group = new THREE.Group();
    this.group.name = 'ships';
    parent.add(this.group);
    this.cache = opts.cache || new ShipCache(); this.ownCache = !opts.cache;
    this.views = new Map(); this.list = [];
    this.stamp = 0; this.t = 0; this.lastSweep = 0;
    this.allegiance = null; this.playerId = -1;
    this.fp = false;   // 3D mode, as of the last build
  }
  // A new world (new game, load): drop every view, prewarm the small craft every fight starts with (3.11).
  build(w) {
    for (let i = this.list.length - 1; i >= 0; i--) this._remove(i);
    this.playerId = w && w.player ? w.player.id : -1;
    this.fp = !!(w && w.fp);
    for (const f of ['men', 'plush', 'fantasy', 'pirates']) for (const type of ['scout', 'fighter']) {
      this.cache.prewarm(modelIdFor({ type, faction: f }), f, { gun: { id: 'plasma', mk: 1 } }, this.fp ? 'eye' : 'play', { emblem: true, crown: false });
    }
  }
  setAllegiance(ally) { this.allegiance = ally || null; }
  // Bake the ships a mission is about to spawn (on accept and on every missionStage). intel = missionIntel(w, m).
  prewarmIntel(intel, level = 1) {
    if (!intel || !intel.counts) return;
    const f = intel.faction;
    for (const type in intel.counts) {
      if (!(intel.counts[type] > 0)) continue;
      const modelId = modelIdFor({ type, faction: f });
      if (!ANCHORS[modelId]) continue;
      this.cache.prewarm(modelId, f, fleetTech(type, f, level, false), (this.fp ? LOD3 : LOD)[type === 'flagship' ? 'close' : 'play'], { emblem: !!FACTION_IDS[f], crown: false });
    }
  }
  view(id) { return this.views.get(id); }
  get player() { return this.views.get(this.playerId); }
  _emblem(v) { const p = v.p; return p.isPlayer ? p.livery === this.allegiance && !!FACTION_IDS[p.livery] : !!FACTION_IDS[p.livery]; }
  _create(s) {
    const v = new ShipView(this.cache, s, { emblem: s.isPlayer ? s.livery === this.allegiance && !!FACTION_IDS[s.livery] : undefined, bakeNow: !!s.isPlayer, eye: this.fp });
    this.views.set(v.id, v); this.list.push(v);
    this.group.add(v.root);
    if (s.isPlayer) this.playerId = v.id;
    return v;
  }
  _remove(i) {
    const v = this.list[i];
    this.list[i] = this.list[this.list.length - 1]; this.list.length--;
    if (this.views.get(v.id) === v) this.views.delete(v.id);
    v.dispose();
  }
  // Every event, in order, before sync. Events that name no ship go to the crew's ship.
  event(ev) {
    const sh = ev.ship;
    const id = sh == null ? this.playerId : typeof sh === 'number' ? sh : sh.id;
    const v = this.views.get(id);
    if (!v) return;
    if (ev.type === 'boom') {
      // the wreck stays for its death scene (M 0.3 s, L 2.2 s), or for the 0.5 s dissolve of a disintegration kill (60 5.2)
      v.dyingLeft = ev.why === 'disint' ? 0.5 : BOOM_HOLD[tierOf(v)] || 0;
      if (!v.dyingLeft) v.root.visible = false;
      v.boomed = true;
      return;
    }
    if (sh == null && ev.type !== 'install' && ev.type !== 'lastStand') return;
    v.onEvent(ev);
  }
  sync(w, simDt, fxDt, cam) {
    this.t += fxDt;
    const stamp = ++this.stamp, ships = (w && w.ships) || [];
    for (let i = 0; i < ships.length; i++) {
      const s = ships[i];
      if (s.alive === false || s.gone) continue;
      let v = this.views.get(s.id);
      if (!v) v = this._create(s);
      v.stamp = stamp;
      if (v.boomed) continue;
      v.update(s, simDt, fxDt, this.t);
      const em = this._emblem(v);
      v.emblem = em; v.crown = v.p.crown;
      if (v.keyChanged()) v.rekey(v.p.isPlayer);
      if (this.fp && w.player) v._detail(w.player.x, w.player.y);
    }
    for (let i = this.list.length - 1; i >= 0; i--) {
      const v = this.list[i];
      if (v.stamp === stamp && !v.boomed) continue;
      if (v.dyingLeft > 0) {
        v.update(null, simDt, fxDt, this.t);
        v.dyingLeft -= fxDt;
        if (v.dyingLeft <= 0) this._remove(i);
      } else if (v.stamp !== stamp || v.boomed) this._remove(i);
    }
    if (this.cache.queue.length) {
      const f = cam && (cam.focus || cam), pl = w && w.player;
      if (f && f.x != null) this.cache.tick(f.x, f.y); else if (pl) this.cache.tick(pl.x, pl.y); else this.cache.tick(0, 0);
    }
    if (this.t - this.lastSweep >= 10) { this.lastSweep = this.t; this.cache.sweep(this.t); }
  }
  stats() {
    let drawn = 0;
    for (let i = 0; i < this.list.length; i++) if (this.list[i].root.visible) drawn++;
    return { views: this.list.length, drawn, drawCalls: drawn * 2, ...this.cache.stats() };
  }
  dispose() {
    for (let i = this.list.length - 1; i >= 0; i--) this._remove(i);
    this.parent.remove(this.group);
    if (this.ownCache) this.cache.dispose();
  }
}
