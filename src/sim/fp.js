// 3D MODE in the sim. The crew looks out of the ship: the helm through the cockpit,
// the gunner through the sight of the weapon in use. Nothing locks on. What is under the crosshair is what a shot
// is sent at, and the part it lands on is the part it hurts.
//
// w.fp is null in the classic view and every 3D branch in the sim tests it, so the classic game runs exactly as before
// (no field is read, no w.rng draw is made). The flight stays on the plane (x, y): collisions, gravity, the AI's
// aim and its hits are all flat. z (up) exists for three things only: where the crew's shots go, how high a hull is
// drawn, and where a shot meets it.
//
//   setFp(w, on)            switch the mode; ships already flying are resized. Safe to call with the same value twice.
//   fitShip(w, s)           spawnShip's hook: the 3D size of a new ship, and its gunners' aim (nothing in the classic view)
//   stepFp(w, dt)           once per tick, before anything flies: every hull's height s.z and climb s.vz
//   zonesOf(model, radius)  the parts a shot can hit, [{ id, x, y, z, r }] in ship axes (x forward, y starboard, z up),
//                           frozen and cached. id is the station it hurts; a part may have several zones (engines)
//   hullOf(s, out)          the hull's ellipsoid semi-axes { a, b, c } (forward, starboard, up)
//   hullHit(s, x, y, z, dx, dy, dz)   distance along a ray (unit direction) to the hull, 0 from inside, -1 for a miss
//   partHit(s, x, y, z, dx, dy, dz, fat)   the station id a line through the hull meets, or null for plain hull
//   eyeOf(s, kind, out)     { x, y, z } of a viewport: 'cockpit' | 'gun' | 'heavy' | 'stern'. The renderer puts its cameras
//                           here and the aim ray starts here, so the picture and the hit test cannot disagree
//   sightOf(s, sight)       which eye a sight uses: 'heavy' looks from 'stern' when kegs are fitted
//   aimFp(w, s, ctl, cf, gun, can)   the gunner's tick (crew.js): turns the controls' yaw and pitch (or, with none, a bot's
//                           flat aim) into w.fp.hit, w.fp.p, w.lock, w.lockPoint, ctl.aim, ctl.targetId and ctl.sub
//                           cf.part: which part a flat aim looks for (bots only; a mission's part request needs no asking)
//   partPoint(o, part, x, y, z, out)   where to aim from x, y, z to hurt that part, false while the hull hides it
//   launchFp(w, x, y, z, speed, out)   { a, pitch, d }: how to leave a muzzle so the shot meets the crosshair's point,
//                           led by the target's present velocity (a target that turns can still dodge)
//   markFp(w, b)            a crew shot b remembers what the crosshair was on when it left: the ship, the part, and where on it
//   landFp(o, b, x, y, z, dx, dy, dz, fat)   the part b hurts where it meets ship o: the marked one if it lands near
//                           where it was sent, else what its own line meets. The barrels sit beside the sight, so without
//                           this the card could say GUNS and the shot find the helm behind them
//   markPoint(o, b, out)    where that marked point of ship o is now
//   triggerFp(w, s, ctl, g)     the trigger fires the weapon looked through
//   turnFp(w, s, ctl, cf, dt)   the helm's relative steering: left and right turn the ship, eased so the view never snaps
//
// w.fp = { yaw, pitch, sight, turnV, hit: { ship, part, d, x, y, z }, p: { x, y, z }, lockT, lockId, jam, trig, ez }
//   yaw (world) and pitch: where the gun points; sight: 'gun' | 'heavy'; hit.ship and hit.part: under the crosshair right
//   now, hit.x, y, z the spot in that ship's own axes; p: the point shots are sent to; w.lock lags hit.ship a little so the target card does not flicker. jam: the sight
//   is scrambled (no lock, no lead); trig: the trigger was down last tick; ez: the height core.emit gives events right now.
import { angDiff, clamp, localToWorld } from './util.js';
import { ANCHORS } from './anchors.js';
import { partsOf } from './hulldata.js';
import { lockRange, shipById, stationOf } from './core.js';

const deepFreeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v); return Object.freeze(o); };

// Every number of the mode that a playtest may want to move.
export const FP = deepFreeze({
  size: { scout: 1.8, fighter: 1.8, bulwark: 1.6, freighter: 1.5, frigate: 1.6, flagship: 1.35, turret: 1.4, gen: 1, outpost: 1 },
  alt: { scout: 78, fighter: 72, bulwark: 34, freighter: 16, frigate: 46, flagship: 24 }, // how far off the plane they weave
  altHz: 0.42, altRate: 55, altNear: [150, 520], // rad/s; units/s; back on the plane by the time hulls can touch
  hurt: 1.2, // everything that hits the crew's ship hits this much harder
  err: [1, 1, 1, 0.85, 1, 0.9, 0.8, 0.75], // enemy gunners of level 1 to 8 miss by this share of their classic error
  pause: [1, 1, 1, 0.9, 1, 0.95, 0.85, 0.8], // and wait this share of their pause (5 and 6 are the steep steps of the classic game: hardly any more)
  friend: 0.9, // convoys and bystanders take this share, over how much bigger they are here: a bigger lifeboat stops more of what is shot at it
  punch: 1.2, punchBoss: 1.1, // the crew's own hits count for more, as with no lock fewer land (captains and flagships: less, they are hard to miss)
  charge: 0.55, // enemy shields refill at this share of their speed: a pause to find the target again must not undo the work
  runner: 0.5, // fore share of a ship to be captured that runs with its shields aft: its engine only shows from behind here, so getting in front of it (the classic answer) finds thin shields and no engine
  turn: 0.42, turnEase: 9, // share of the hull's turn rate the helm gets, and how fast it builds up
  pitchMax: 0.62,
  soft: 0.05, lockHold: 0.8, // how near the crosshair a ship counts as looked at (rad), and for how long after
  pad: 3, // a hull is this much taller and wider than drawn (units)
  zone: { engine: 1.4, guns: 1.25, heavy: 1.35, helm: 1.3, reactor: 1.25 }, // a part counts as hit this far round what is drawn
  wear: 2.2, wearBoss: 3.3, mend: 5, // a shot that finds a part hurts it this much more (it had to be aimed there; a flagship turns its engines away most of the time, so there more still), and an enemy crew takes this long to start mending it (s)
  markR: 0.16, // a shot this near where it was sent (radii) hurts the part the sight was on
  zoneDepth: 1.3, zoneOrder: 0.45, // a part deeper than this many radii behind the skin is hidden by the hull; nearer parts first
  drift: 2, // the crew's bubbles turn after what they were sent at this much harder: they have a height to miss by too
  swarmCone: 0.5, // rockets pick targets this near the sight line (rad)
  botCone: 0.5, // a flat aim (bots, a keyboard that flies and shoots) finds its own pitch for ships this near its line
});

// ---------------------------------------------------------------- shapes

const ZONES = new Map();
export function zonesOf(model, radius) {
  const key = `${model}|${radius}`;
  let Z = ZONES.get(key);
  if (Z) return Z;
  Z = [];
  const A = ANCHORS[model];
  if (A) {
    const k = radius / A.R0, m = A.m || 1, R = A.R0, small = !A.cls, st = partsOf(model, radius).stations;
    const at = (id) => st.find((q) => q.id === id);
    const add = (id, x, y, z, r) => { if (at(id)) Z.push({ id, x: x * k, y: y * k, z: z * k, r: r * k * FP.zone[id] }); };
    for (const e of A.engines || []) add('engine', e[0] + 2 * m, e[2], e[1], Math.max(1.35 * e[3], (small ? 0.24 : 0.15) * R));
    for (const g of A.guns || []) add('guns', g[0] + 1.5 * m, g[2], g[1] + 1.6 * m, Math.max(4.2 * m, (small ? 0.22 : 0.13) * R));
    for (const g of A.fan || []) add('guns', g[0] - 4 * m, g[2], g[1], Math.max(4 * m, 0.13 * R));
    if (A.heavy) add('heavy', A.heavy[0], A.heavy[2], A.heavy[1] + 2.2 * m, Math.max(5 * m, 0.14 * R));
    const h = at('helm'), c = at('reactor');
    if (h) Z.push({ id: 'helm', x: h.lx, y: h.ly, z: 0.5 * A.dome[1] * k, r: Math.max(4 * m, (small ? 0.24 : 0.16) * R) * k * FP.zone.helm });
    if (c) Z.push({ id: 'reactor', x: c.lx, y: c.ly, z: 0, r: (small ? 0.22 : 0.2) * R * k * FP.zone.reactor });
  }
  ZONES.set(key, deepFreeze(Z));
  return Z;
}

export function hullOf(s, out) {
  const A = ANCHORS[s.model], k = A ? s.radius / A.R0 : 1, d = A ? A.dome : null;
  out.a = (d ? d[0] * k : s.radius) + FP.pad; out.b = (d ? d[2] * k : s.radius) + FP.pad;
  out.c = Math.max(d ? d[1] * k : 0, 0.36 * s.radius) + FP.pad;
  return out;
}

// A ray in ship axes: the scratch every hit test fills.
const L = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 }, H = { a: 1, b: 1, c: 1 };
function toShip(s, x, y, z, dx, dy, dz) {
  const c = Math.cos(s.a), n = Math.sin(s.a), ex = x - s.x, ey = y - s.y;
  L.x = ex * c + ey * n; L.y = -ex * n + ey * c; L.z = z - (s.z || 0);
  L.dx = dx * c + dy * n; L.dy = -dx * n + dy * c; L.dz = dz;
}
function enter() {
  const { a, b, c } = H, x = L.x / a, y = L.y / b, z = L.z / c, dx = L.dx / a, dy = L.dy / b, dz = L.dz / c;
  const C = x * x + y * y + z * z - 1;
  if (C <= 0) return 0;
  const A = dx * dx + dy * dy + dz * dz, B = x * dx + y * dy + z * dz, q = B * B - A * C;
  if (q < 0 || B > 0) return -1;
  return (-B - Math.sqrt(q)) / A;
}
export function hullHit(s, x, y, z, dx, dy, dz) {
  toShip(s, x, y, z, dx, dy, dz); hullOf(s, H);
  return enter();
}

// The part the line meets: near the middle of its zone counts for it, lying behind other parts counts against it.
// fat: how wide the thing that flies along it is (a bubble touches more than a bolt).
export function partHit(s, x, y, z, dx, dy, dz, fat = 0) {
  toShip(s, x, y, z, dx, dy, dz); hullOf(s, H);
  const t0 = enter(), Z = zonesOf(s.model, s.radius);
  if (t0 < 0) return null;
  let best = 9, id = null;
  for (let i = 0; i < Z.length; i++) {
    const q = Z[i], ex = q.x - L.x, ey = q.y - L.y, ez = q.z - L.z, t = ex * L.dx + ey * L.dy + ez * L.dz;
    if (t < 0 || t - t0 > FP.zoneDepth * s.radius) continue;
    let off = Math.sqrt(Math.max(0, ex * ex + ey * ey + ez * ez - t * t)) / (q.r + fat);
    if (off > 1) continue;
    off += FP.zoneOrder * Math.max(0, t - t0) / s.radius + (q.id === 'reactor' ? 0.2 : 0);
    if (off < best) { best = off; id = q.id; }
  }
  return id;
}

// ---------------------------------------------------------------- the crew's viewports

export const sightOf = (s, sight) => (sight === 'heavy' ? (s.tech && s.tech.heavy && s.tech.heavy.id === 'kegs' ? 'stern' : 'heavy') : sight);
export function eyeOf(s, kind, out) {
  const A = ANCHORS[s.model] || ANCHORS[s.hull && s.hull.id] || ANCHORS.tricannon, k = s.radius / A.R0, m = A.m || 1;
  let x = 0, y = 0, z = 0;
  if (kind === 'gun' && A.guns.length) {
    for (const g of A.guns) { x += g[0]; y += g[2]; z = Math.max(z, g[1]); }
    x /= A.guns.length; y /= A.guns.length; z += 4 * m;
  } else if (kind === 'heavy' && A.heavy) { x = A.heavy[0]; y = A.heavy[2]; z = A.heavy[1] + 5 * m; } else if (kind === 'stern' && A.stern) { x = A.stern[0]; y = A.stern[2]; z = A.stern[1] + 4 * m; } else {
    x = Math.min(A.stations && A.stations.helm ? A.stations.helm[0] : 0.4 * A.R0, 0.6 * A.R0); y = 0; z = 0.75 * A.dome[1];
  }
  localToWorld(s, x * k, y * k, out);
  out.z = z * k + (s.z || 0);
  return out;
}

// ---------------------------------------------------------------- mode and motion

export function setFp(w, on) {
  if (!!w.fp === !!on) return;
  const p = w.player;
  w.fp = on ? { yaw: p ? p.rawAim ?? p.a : 0, pitch: 0, sight: 'gun', turnV: 0, hit: { ship: null, part: null, d: 0, x: 0, y: 0, z: 0 }, p: { x: 0, y: 0, z: 0 }, lockT: 0, lockId: null, jam: false, trig: false, ez: null } : null;
  w.lock = null; w.lockPoint = null;
  for (const k of ['shots', 'bubbles', 'rockets', 'torps', 'wells', 'flames']) for (const e of w[k]) { e.z = 0; e.vz = 0; e.hit3 = false; }
  w.beams.length = 0; w.beams.n = 0;
  for (const s of w.ships) resize(w, s);
}
export function fitShip(w, s) { if (w.fp) resize(w, s); }

// The enemy's gunners in 3D mode: a steadier aim and shorter pauses. Captains and flagships shoot
// as ever: those fights are long enough. The ship's own numbers are kept and come back with the classic view.
const BURSTS = new Map();
function press(w, s) {
  const ai = s.ai;
  if (!ai || (!w.fp && ai.err0 === undefined)) return;
  if (ai.err0 === undefined) { ai.err0 = ai.err; ai.burst0 = ai.burst; }
  if (!w.fp || s.team !== 'E' || s.boss) { ai.err = ai.err0; ai.burst = ai.burst0; return; }
  const L = clamp((ai.level | 0) || 1, 1, 8) - 1;
  ai.err = ai.err0 * FP.err[L];
  if (!ai.burst0) return;
  let B = BURSTS.get(ai.burst0);
  if (!B) BURSTS.set(ai.burst0, (B = FP.pause.map((k) => Object.freeze([ai.burst0[0], ai.burst0[1] * k]))));
  ai.burst = B[L];
}

const HULL3 = new Map();
function resize(w, s) {
  if (s.isPlayer) { s.z = 0; s.vz = 0; return; }
  press(w, s);
  const want = w.fp ? FP.size[s.type] || 1 : 1, k = want / (s.size3 || 1);
  if (!w.fp) { s.z = 0; s.vz = 0; }
  if (k === 1) return;
  s.size3 = want; s.radius *= k;
  for (const q of s.stations) { q.lx *= k; q.ly *= k; }
  const key = `${s.model}|${s.radius}`;
  let h = HULL3.get(key);
  if (!h) HULL3.set(key, (h = Object.freeze({ ...s.hull, radius: s.radius, ...partsOf(s.model, s.radius) })));
  s.hull = h;
}

const smooth = (v, a, b) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export function stepFp(w, dt) {
  const p = w.player, step = FP.altRate * dt;
  for (const s of w.ships) {
    if (s === p || !s.alive) continue;
    const amp = s.immovable || s.asleep || s.disabled ? 0 : FP.alt[s.type] || 0;
    const gap = p && p.alive ? Math.hypot(s.x - p.x, s.y - p.y) - s.radius - p.radius : 1e9;
    const want = s.ramT > 0 ? 0 : amp * smooth(gap, FP.altNear[0], FP.altNear[1]) * Math.sin(w.t * FP.altHz + s.id * 2.39996);
    const d = clamp(want - (s.z || 0), -step, step);
    s.z = (s.z || 0) + d; s.vz = dt > 0 ? d / dt : 0;
  }
  for (const r of w.rockets) { // rockets home on the plane; their height follows their target's
    const t = r.target != null ? shipById(w, r.target) : null;
    r.z = (r.z || 0) + ((t ? t.z || 0 : 0) - (r.z || 0)) * Math.min(1, 2.2 * dt);
  }
}

export function turnFp(w, s, ctl, cf, dt) {
  const F = w.fp, want = clamp(cf.turn, -1, 1) * FP.turn * s.turn;
  F.turnV += (want - F.turnV) * Math.min(1, FP.turnEase * dt);
  if (Math.abs(F.turnV) < 1e-3) { F.turnV = 0; ctl.heading = null; return; }
  ctl.heading = s.a + F.turnV * dt;
}

// ---------------------------------------------------------------- the gunner

const E = { x: 0, y: 0, z: 0 };
const LOCKPT = new WeakMap();
const SUB = { guns: 'weapons', heavy: 'weapons' };

export function aimFp(w, s, ctl, cf, gun, can) {
  const F = w.fp, hit = F.hit, P = F.p;
  F.sight = cf && cf.sight === 'heavy' && s.tech.heavy ? 'heavy' : 'gun';
  if (cf && Number.isFinite(cf.yaw)) { F.yaw = cf.yaw; F.pitch = clamp(cf.pitch || 0, -FP.pitchMax, FP.pitchMax); } else flatAim(w, s, can, cf && cf.part);
  s.rawAim = Math.atan2(Math.sin(F.yaw), Math.cos(F.yaw));
  const kind = sightOf(s, F.sight) === 'stern' ? 'gun' : F.sight;
  eyeOf(s, kind, E);
  const cp = Math.cos(F.pitch), dx = Math.cos(F.yaw) * cp, dy = Math.sin(F.yaw) * cp, dz = Math.sin(F.pitch), range = lockRange(s);
  let best = range, ship = null, near = null, nearOff = FP.soft;
  for (let i = 0; i < w.ships.length; i++) {
    const o = w.ships[i];
    if (!can(w, s, o)) continue;
    const t = hullHit(o, E.x, E.y, E.z, dx, dy, dz);
    if (t >= 0) { if (t < best) { best = t; ship = o; } continue; }
    const ex = o.x - E.x, ey = o.y - E.y, ez = (o.z || 0) - E.z, d = Math.hypot(ex, ey, ez);
    if (d > range) continue;
    const off = Math.acos(clamp((ex * dx + ey * dy + ez * dz) / Math.max(1, d), -1, 1)) - Math.atan2(o.radius, d);
    if (off < nearOff) { nearOff = off; near = o; }
  }
  hit.ship = ship; hit.d = best; hit.part = ship ? partHit(ship, E.x, E.y, E.z, dx, dy, dz) : null;
  const d = ship ? best : gun.reach;
  P.x = E.x + dx * d; P.y = E.y + dy * d; P.z = E.z + dz * d;
  if (ship) { toShip(ship, P.x, P.y, P.z, 1, 0, 0); hit.x = L.x; hit.y = L.y; hit.z = L.z; }
  F.jam = s.jamT > 0;
  if (F.jam) { // jammed: the sight still points and the guns still fire, but nothing is recognised or led
    w.lock = null; w.lockPoint = null; ctl.targetId = null; ctl.sub = null; ctl.aim = s.rawAim; F.lockT = 0;
    return;
  }
  // the target card, the missions and the bots read w.lock: what is looked at, held a moment after the sight leaves it
  let lock = ship || near;
  if (lock) { F.lockId = lock.id; F.lockT = FP.lockHold; } else if (F.lockT > 0) {
    F.lockT -= gun.dt;
    const o = shipById(w, F.lockId);
    if (o && can(w, s, o)) lock = o;
  }
  w.lock = lock || null;
  if (lock) {
    let lp = LOCKPT.get(w);
    if (!lp) LOCKPT.set(w, (lp = { x: 0, y: 0 }));
    lp.x = ship ? P.x : lock.x; lp.y = ship ? P.y : lock.y;
    w.lockPoint = lp;
  } else w.lockPoint = null;
  ctl.targetId = ship ? ship.id : null;
  ctl.sub = hit.part ? SUB[hit.part] || hit.part : null;
  ctl.aim = s.rawAim;
}

// No yaw and pitch in the controls (a bot, or a keyboard that flies and shoots with the same keys): keep the flat aim and
// look up or down at what is nearest its line. A part the mission (or the bot: want) asks for is found too, if it can be
// seen from here.
const FA = { off: 0, yaw: 0, pitch: 0 };
function flatAim(w, s, can, want) {
  const F = w.fp;
  F.yaw = s.rawAim ?? s.a; F.pitch = 0;
  eyeOf(s, 'gun', E);
  FA.off = FP.botCone; FA.yaw = F.yaw;
  let ship = null;
  for (let i = 0; i < w.ships.length; i++) if (can(w, s, w.ships[i]) && nearer(F.yaw, w.ships[i])) ship = w.ships[i];
  const cap = Math.min(FA.off, 0.06);
  for (const r of w.rockets) if (r.team !== s.team) { FA.off = Math.min(FA.off, cap); if (nearer(F.yaw, r)) ship = null; }
  for (const k of w.kegs) { FA.off = Math.min(FA.off, cap); if (nearer(F.yaw, k)) ship = null; }
  const q = w.partRequest, part = ship && (want || (q && q.id === ship.id && q.part));
  if (part) partAim(ship, part);
  F.yaw = FA.yaw; F.pitch = clamp(FA.pitch, -FP.pitchMax, FP.pitchMax);
}
function nearer(yaw, o) {
  const dx = o.x - E.x, dy = o.y - E.y, off = Math.abs(angDiff(yaw, Math.atan2(dy, dx)));
  if (off >= FA.off) return false;
  FA.off = off; FA.pitch = Math.atan2((o.z || 0) - E.z, Math.max(1, Math.hypot(dx, dy)));
  return true;
}
function partAim(o, part) {
  if (!partPoint(o, part, E.x, E.y, E.z, PP)) return;
  const dx = PP.x - E.x, dy = PP.y - E.y;
  FA.yaw += angDiff(Math.atan2(o.y - E.y, o.x - E.x), Math.atan2(dy, dx)); FA.pitch = Math.atan2(PP.z - E.z, Math.hypot(dx, dy)); // the gunner's own error stays on
}
const PP = { x: 0, y: 0, z: 0 };
// Where to aim from (x, y, z) to hurt a part that still works ('weapons' = guns, then heavy): the middle of the first of
// its zones that is not hidden behind the rest of the hull. → true and out, or false when it cannot be seen from there.
export function partPoint(o, part, x, y, z, out) {
  const c = Math.cos(o.a), n = Math.sin(o.a);
  for (const q of zonesOf(o.model, o.radius)) {
    if (q.id !== part && SUB[q.id] !== part) continue;
    const st = stationOf(o, q.id);
    if (!st || st.offline) continue;
    out.x = o.x + q.x * c - q.y * n; out.y = o.y + q.x * n + q.y * c; out.z = (o.z || 0) + q.z;
    const dx = out.x - x, dy = out.y - y, dz = out.z - z, d = Math.hypot(dx, dy, dz) || 1;
    if (partHit(o, x, y, z, dx / d, dy / d, dz / d) === q.id) return true;
  }
  return false;
}

// The trigger fires what is looked through: the main gun while held, or the heavy weapon once per press.
export function triggerFp(w, s, ctl, g) {
  const F = w.fp, on = !!g.fire;
  if (F.sight === 'heavy') {
    ctl.fire = false;
    if (on && !F.trig) ctl.heavy = true;
  }
  F.trig = on;
}

export function launchFp(w, x, y, z, speed, out) {
  const F = w.fp, o = F.hit.ship, P = F.p;
  let px = P.x, py = P.y, pz = P.z;
  if (o && !F.jam && speed > 0 && Number.isFinite(speed)) {
    for (let i = 0; i < 2; i++) {
      const t = Math.hypot(px - x, py - y, pz - z) / speed;
      px = P.x + (o.vx || 0) * t; py = P.y + (o.vy || 0) * t; pz = P.z + (o.vz || 0) * t;
    }
  }
  const h = Math.hypot(px - x, py - y);
  out.a = Math.atan2(py - y, px - x); out.pitch = Math.atan2(pz - z, Math.max(1, h)); out.d = Math.hypot(h, pz - z);
  return out;
}

export function markFp(w, b) {
  const h = w.fp.hit, on = h.ship && !w.fp.jam;
  b.markId = on ? h.ship.id : 0; b.markPart = on ? h.part : null; b.mx = h.x; b.my = h.y; b.mz = h.z;
}
export function landFp(o, b, x, y, z, dx, dy, dz, fat = 0) {
  if (b.markId === o.id) {
    toShip(o, x, y, z, dx, dy, dz);
    const ex = b.mx - L.x, ey = b.my - L.y, ez = b.mz - L.z, t = ex * L.dx + ey * L.dy + ez * L.dz, r = FP.markR * o.radius + fat;
    if (ex * ex + ey * ey + ez * ez - t * t <= r * r) return b.markPart;
  }
  return partHit(o, x, y, z, dx, dy, dz, fat);
}
export function markPoint(o, b, out) {
  const c = Math.cos(o.a), n = Math.sin(o.a);
  out.x = o.x + b.mx * c - b.my * n; out.y = o.y + b.mx * n + b.my * c; out.z = (o.z || 0) + b.mz;
  return out;
}

// The height the heavy launcher fires from.
export function heavyZ(s) {
  const A = ANCHORS[s.model] || ANCHORS[s.hull && s.hull.id];
  return (A && A.heavy ? A.heavy[1] * (s.radius / A.R0) : 0) + (s.z || 0);
}

// The height a barrel fires from: its own mount's, over the ship.
export function muzzleZ(s, i, fan) {
  const A = ANCHORS[s.model] || ANCHORS[s.hull && s.hull.id];
  if (!A) return s.z || 0;
  const g = fan && A.fan ? (i === 1 ? A.guns[0] : A.fan[i === 0 ? 0 : 1]) : A.guns[i] || A.guns[0];
  return (g ? g[1] * (s.radius / A.R0) : 0) + (s.z || 0);
}

// The station nearest a point of the hull: what a shot that met no part wears, at half rate (damage.js).
export function nearestStation(s, x, y) {
  let best = 1e18, st = null;
  const c = Math.cos(s.a), n = Math.sin(s.a), lx = (x - s.x) * c + (y - s.y) * n, ly = -(x - s.x) * n + (y - s.y) * c;
  for (const q of s.stations) {
    const d = (q.lx - lx) ** 2 + (q.ly - ly) ** 2;
    if (d < best) { best = d; st = q; }
  }
  return st || stationOf(s, 'reactor') || null;
}
