// Main guns (10 4.1 to 4.7): plasma with the Tri-Cannon fan, disint, bubble, storm, scrap. Owns w.shots (bolts and
// pellets), w.bubbles, the w.beams pool and the per-ship gun runtime s.gun = { cd, rr, heat, heatId, on, beamOn }.
// Barrels (K = 1 / 2 / 4): shot guns fire round-robin with one cooldown of 1 / (rate * K) and cost energy / K per
// shot; the beam is one ray with dps * K drawn from every mount. AI ships use Mk I with TECH[id].ai on top.
import { clamp, lerp, angDiff, localToWorld } from './util.js';
import { TUNE } from './data.js';
import { TECH, techMk, COMBAT_LINES } from './techdata.js';
import { emit, say, hostile, canAffect, stationOf, stationOff, K, shipById, gunsDmgMul } from './core.js';
import { damageShip, applyStatus, addKick } from './damage.js';
import { popRocket, strikeEntry, wellPull } from './heavies.js';
import { FP, launchFp, muzzleZ, hullHit, partHit, markFp, landFp, markPoint } from './fp.js';

const CAP_SHOTS = 400, CAP_BUBBLES = 48; // a full list skips the spawn, which then costs nothing (10 0.5)
const BOLT_SWAT = 22; // a bolt passing this close to a hostile rocket destroys it and is used up (v1)
const BEAM_TOUCH = 14; // rockets, kegs and mines this close to a ray are hit
const ROCKET_TOUCH = 10; // a bubble touches a rocket at bubble radius + this
const KEG_R = 16; // keg and mine hit radius when the entry carries none
const FAN_ORDER = [1, 0, 2]; // Tri-Cannon grid guns: nose, port, starboard in turn (fanMounts: port, nose, starboard)
const GUNS = ['plasma', 'disint', 'bubble', 'storm', 'scrap'];
const PLASMA = { id: 'plasma', mk: 1 };

// The AI's gun: Mk I, then its ai numbers. range is how far a shot flies; win the AI's firing window (gunReach).
// (reach stays the storm's Mk I jump reach.)
const AI_GUN = {};
for (const id of GUNS) {
  const e = TECH[id], m = e.mk[0], range = m.range ?? e.range;
  AI_GUN[id] = Object.freeze({ ...e, ...m, ...e.ai, range, win: e.ai.range ?? range });
}
const HEAT_DECAY = TECH.disint.heatDecay, BUB_R = TECH.bubble.r;

// Scratch (D31): muzzle, beam origin, lock point, and the one options object per call site kind.
const M = { x: 0, y: 0 }, O = { x: 0, y: 0 }, LP = { x: 0, y: 0, z: 0 }, C = { x: 0, y: 0 }, P = { x: 0, y: 0 };
const RAY = { ship: null, bub: null };
const HIT = [];
const AIM3 = { a: 0, pitch: 0, d: 0 };
const D = { x: 0, y: 0, vsShield: 1, vsHull: 1, pierce: 0, noShield: false, stationMul: 1, sub: null, src: null, srcTeam: null, fromPlayer: false, why: null, tick: false };
const SO = { dps: 0, src: null, srcTeam: null, fromPlayer: false, wild: false, raw: false };

// ---------------------------------------------------------------- the fitted gun

function gunOf(s) {
  const tg = s.tech && s.tech.gun;
  return tg || (s.isPlayer ? PLASMA : null);
}
function gunData(s) {
  const tg = gunOf(s);
  if (!tg) return null;
  return s.isPlayer ? techMk(tg.id, tg.mk) || techMk('plasma', 1) : AI_GUN[tg.id] || AI_GUN.plasma;
}

// Range of the fitted gun (AI window, bot distance, aim line). Bubbles: how far one flies.
export function gunReach(s) {
  const t = gunData(s);
  return t ? reachOf(s, t) : 0;
}
const reachOf = (s, t) => (t.kind === 'bubble' ? t.speed * t.life : s.isPlayer ? t.range : t.win);

// Projectile speed for lead aim: Infinity for the beam and the storm (nothing travels).
export function gunLeadSpeed(s) {
  const t = gunData(s);
  return !t || t.kind === 'beam' || t.kind === 'chain' ? Infinity : t.speed;
}

// Next pooled beam record; the pool grows to its peak and w.beams.n counts the live ones (10 0.2).
export function beamRec(w) {
  const B = w.beams, n = B.n | 0;
  let r = B[n];
  if (!r) { r = { x1: 0, y1: 0, x2: 0, y2: 0, wid: null, mk: 1, heat: 0, seg: 0, hit: false, owner: null, team: null, player: false, barrel: 0 }; B[n] = r; }
  B.n = n + 1;
  return r;
}

// Distance along a ray to a circle, or null (v1).
export function rayCircle(ox, oy, dx, dy, cx, cy, r) {
  const fx = cx - ox, fy = cy - oy;
  const t = fx * dx + fy * dy;
  if (t < -r) return null;
  const px = fx - dx * t, py = fy - dy * t;
  const d2 = px * px + py * py;
  if (d2 > r * r) return null;
  const th = t - Math.sqrt(r * r - d2);
  return th < 0 ? 0 : th;
}

// ---------------------------------------------------------------- firing

const FIRE = { bolt: firePlasma, beam: fireBeam, bubble: fireBubble, chain: fireStorm, pellets: fireScrap };

// While ctl.fire is held (safe to call every tick): station, stun, energy, cooldown, barrels and the fan.
export function fireGun(w, s, dt) {
  const ctl = s.ctl;
  if (!s.alive || !ctl || !ctl.fire) return;
  const t = gunData(s);
  if (!t || !FIRE[t.kind]) return;
  const k = K(s);
  if (!(k > 0)) return;
  const g = s.gun || (s.gun = newGun());
  if (stationOff(s, 'guns')) { denied(w, s, g, 'offline'); return; }
  if (s.stunT > 0) { denied(w, s, g, 'stunned'); return; }
  const mk = s.isPlayer ? Math.min(t.mk.length, Math.max(1, gunOf(s).mk | 0)) : 1;
  FIRE[t.kind](w, s, g, t, k, ctl, dt, mk);
}

function newGun() { return { cd: 0, rr: 0, heat: 0, heatId: null, on: false, beamOn: false }; }

// One discharge of a shot gun: cooldown, list room for n entries, energy (the crew pays energy / K). True when it
// fires; then the cooldown restarts (keeping the fraction of a tick, so 7.5-tick periods average out) and it is loud.
function discharge(w, s, g, t, k, list, n, cap) {
  if (g.cd > 1e-6) return false;
  if (list && list.length + n > cap) return false;
  if (s.isPlayer) {
    const cost = t.energy / k;
    if (!(s.energy >= cost)) return false;
    s.energy -= cost;
  }
  g.cd = Math.max(-0.05, g.cd) + 1 / (t.rate * k);
  lit(w, s, g);
  return true;
}
function lit(w, s, g) { g.on = true; g.t = w.t; s.lastLoudT = w.t; }

// Damage multiplier: the crew's GUNS power, the hull's bigger barrels and Sucker Punch; the AI's factors.
function gunMul(w, s) {
  if (!s.isPlayer) return TUNE.aiDmgMul * (s.dmgMul ?? 1);
  let m = gunsDmgMul(s) * ((s.hull && s.hull.gunMul) || 1);
  const d = s.tech && s.tech.defense;
  if (d && d.id === 'smoke') {
    const p = techMk('smoke', d.mk).suckerPunch;
    if (p > 0 && inSmoke(w, s, true)) m *= 1 + p;
  }
  return m;
}

// Inside a cloud of its own team: hidden from locks and targeting. own: a cloud it made itself (Sucker Punch, 10 5.5).
function inSmoke(w, o, own) {
  const cl = w.clouds;
  if (!cl) return false;
  for (let i = 0; i < cl.length; i++) {
    const c = cl[i], dx = c.x - o.x, dy = c.y - o.y;
    if ((own ? c.owner === o.id : c.team === o.team) && dx * dx + dy * dy < c.r * c.r) return true;
  }
  return false;
}

// The frozen { srcTeam, fromPlayer, spar } every entry and hit carries (90 3.4), kept per ship until it changes.
function srcOf(s, g) {
  const fromPlayer = !!s.isPlayer, spar = !!s.spar;
  let src = g.src;
  if (!src || src.srcTeam !== s.team || src.fromPlayer !== fromPlayer || src.spar !== spar) src = g.src = Object.freeze({ srcTeam: s.team, fromPlayer, spar });
  return src;
}

// Next barrel for a shot gun, its muzzle written into out.
function nextBarrel(s, g, out) {
  const h = s.hull, fan = h && h.fanMounts;
  const rr = g.rr | 0;
  if (fan) {
    const i = FAN_ORDER[rr % 3];
    g.rr = (rr + 1) % 3;
    localToWorld(s, fan[i][0], fan[i][1], out);
    return i;
  }
  const m = h && h.gunMounts, n = m ? m.length : 0;
  if (!n) { localToWorld(s, s.radius, 0, out); return 0; }
  const i = rr % n;
  g.rr = (i + 1) % n;
  localToWorld(s, m[i][0], m[i][1], out);
  return i;
}

// Barrels converge: every shot leaves its own mount for the point on the aim line at the target's lead distance (the
// gun's reach with nothing to aim at), so the wide mounts of a class 3 hull never straddle a fighter. The aim line
// starts where its controller measures ctl.aim from: the crew's aim assist from the mounts' centre, the nose on a
// fan hull (crew.js, the same point the ray starts at); the AI from the ship's centre (ai.js).
function aimPoint(w, s, ctl, t, out) {
  if (s.isPlayer) beamOrigin(s, C); else { C.x = s.x; C.y = s.y; }
  const aim = ctl.aim ?? s.a;
  let d = reachOf(s, t);
  const o = ctl.targetId != null ? shipById(w, ctl.targetId) : null;
  if (o && o.alive) {
    let px = o.x, py = o.y;
    if (s.isPlayer && w.lock === o && w.lockPoint) { px = w.lockPoint.x; py = w.lockPoint.y; }
    if (t.speed > 0) {
      const tt = Math.hypot(px - C.x, py - C.y) / t.speed;
      px += (o.vx || 0) * tt; py += (o.vy || 0) * tt;
    }
    d = Math.hypot(px - C.x, py - C.y);
  }
  d = Math.max(40, d);
  out.x = C.x + Math.cos(aim) * d; out.y = C.y + Math.sin(aim) * d;
  return out;
}
const toward = (m, p) => Math.atan2(p.y - m.y, p.x - m.x);

function shotEvent(w, s, wid, mk, x, y, a, barrel) {
  emit(w, { type: 'shot', wid, mk, x, y, a, ship: s, player: !!s.isPlayer, barrel });
}

function addShot(w, s, wid, mk, kind, src, x, y, a, speed, range, dmg, sub, barrel, hot) {
  w.shots.push({
    x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life: range / speed, dmg, wid, mk, kind, flown: 0,
    mx: x, my: y, hot, sub: sub ?? null, src, team: s.team, player: !!s.isPlayer, faction: s.faction ?? null, barrel,
  });
}

// 3D mode: the crew's shot leaves its muzzle at a pitch and meets hulls in 3D (flyShot3); z and vz ride on the entry. Everyone
// else's shots still fly and hit on the plane, and only slope from their gun's height to their target's, so they look right.
function addShot3(w, s, wid, mk, kind, src, x, y, z, a, pitch, speed, range, dmg, barrel, hot) {
  const cp = Math.cos(pitch), n = w.shots.length;
  addShot(w, s, wid, mk, kind, src, x, y, a, speed * cp, range * cp, dmg, null, barrel, hot);
  const b = w.shots[n];
  b.z = z; b.vz = speed * Math.sin(pitch); b.hit3 = true;
  markFp(w, b);
}
function slope(w, s, n0, ctl, t, i) {
  const o = ctl.targetId != null ? shipById(w, ctl.targetId) : null, z = muzzleZ(s, i, false);
  for (let n = n0; n < w.shots.length; n++) {
    const b = w.shots[n], secs = o ? Math.hypot(o.x - b.x, o.y - b.y) / t.speed : t.range / t.speed;
    b.z = z; b.vz = ((o ? o.z || 0 : 0) - z) / Math.max(0.1, secs);
  }
}

// Plasma: one bolt per shot round-robin; the Tri-Cannon's stock fan is three bolts at half damage, one per muzzle.
function firePlasma(w, s, g, t, k, ctl, dt, mk) {
  const fan = s.hull && s.hull.fanMounts;
  if (!discharge(w, s, g, t, k, w.shots, fan ? 3 : 1, CAP_SHOTS)) return;
  const src = srcOf(s, g), aim = ctl.aim ?? s.a, dmg = t.dmg * gunMul(w, s);
  if (fan) {
    for (let i = 0; i < 3; i++) {
      localToWorld(s, fan[i][0], fan[i][1], M);
      if (w.fp && s.isPlayer) {
        const z = muzzleZ(s, i, true);
        launchFp(w, M.x, M.y, z, t.speed, AIM3);
        addShot3(w, s, t.id, mk, 'bolt', src, M.x, M.y, z, AIM3.a + (i - 1) * t.fanSpread, AIM3.pitch, t.speed, t.range, dmg * t.fanDmg, i, 0);
        continue;
      }
      addShot(w, s, t.id, mk, 'bolt', src, M.x, M.y, aim + (i - 1) * t.fanSpread, t.speed, t.range, dmg * t.fanDmg, ctl.sub, i, 0);
    }
    localToWorld(s, fan[1][0], fan[1][1], M);
    shotEvent(w, s, t.id, mk, M.x, M.y, aim, 1);
    return;
  }
  const b = nextBarrel(s, g, M);
  if (w.fp && s.isPlayer) {
    const z = muzzleZ(s, b, false);
    launchFp(w, M.x, M.y, z, t.speed, AIM3);
    addShot3(w, s, t.id, mk, 'bolt', src, M.x, M.y, z, AIM3.a, AIM3.pitch, t.speed, t.range, dmg, b, 0);
    shotEvent(w, s, t.id, mk, M.x, M.y, AIM3.a, b);
    return;
  }
  const a = toward(M, aimPoint(w, s, ctl, t, P)), n0 = w.shots.length;
  addShot(w, s, t.id, mk, 'bolt', src, M.x, M.y, a, t.speed, t.range, dmg, ctl.sub, b, 0);
  if (w.fp) slope(w, s, n0, ctl, t, b);
  shotEvent(w, s, t.id, mk, M.x, M.y, a, b);
}

// Bubble: a slow bubble per shot round-robin; it drifts toward the crew's lock (10 4.5).
function fireBubble(w, s, g, t, k, ctl, dt, mk) {
  if (!discharge(w, s, g, t, k, w.bubbles, 1, CAP_BUBBLES)) return;
  const b = nextBarrel(s, g, M), three = w.fp && s.isPlayer;
  if (three) launchFp(w, M.x, M.y, muzzleZ(s, b, false), t.speed, AIM3);
  const aim = three ? AIM3.a : toward(M, aimPoint(w, s, ctl, t, P));
  w.bubbles.push({
    id: w.nextId++, x: M.x, y: M.y, vx: Math.cos(aim) * t.speed, vy: Math.sin(aim) * t.speed, life: t.life,
    soak: t.soak, soakMax: t.soak, dmg: t.dmg * gunMul(w, s), mk, lockId: s.isPlayer ? ctl.targetId ?? null : null,
    sub: ctl.sub ?? null, src: srcOf(s, g), team: s.team, player: !!s.isPlayer,
  });
  if (w.fp) {
    const q = w.bubbles[w.bubbles.length - 1];
    q.z = muzzleZ(s, b, false); q.hit3 = !!three; q.vz = three ? Math.tan(AIM3.pitch) * t.speed : -q.z / Math.max(0.5, 0.5 * t.life);
    if (three) markFp(w, q);
  }
  shotEvent(w, s, t.id, mk, M.x, M.y, aim, b);
}

// Scrap: a blast of pellets across a cone round-robin; Hot Scrap fixes its burn at the moment of firing.
function fireScrap(w, s, g, t, k, ctl, dt, mk) {
  const n = t.pellets;
  if (!discharge(w, s, g, t, k, w.shots, n, CAP_SHOTS)) return;
  const b = nextBarrel(s, g, M), three = w.fp && s.isPlayer, z = three ? muzzleZ(s, b, false) : 0;
  if (three) launchFp(w, M.x, M.y, z, t.speed, AIM3);
  const aim = three ? AIM3.a : toward(M, aimPoint(w, s, ctl, t, P)), src = srcOf(s, g), dmg = t.dmg * gunMul(w, s), n0 = w.shots.length;
  const hot = s.isPlayer && t.hotR > 0 ? t.hotDps * k * gunsDmgMul(s) : 0;
  for (let i = 0; i < n; i++) {
    const a = aim - t.cone + (2 * t.cone * (i + 0.5)) / n + w.rng.range(-t.jitter, t.jitter);
    const sp = t.speed * w.rng.range(1 - t.speedJit, 1 + t.speedJit);
    if (three) addShot3(w, s, t.id, mk, 'pellet', src, M.x, M.y, z, a, AIM3.pitch + w.rng.range(-0.6, 0.6) * t.cone, sp, t.range, dmg, b, hot);
    else addShot(w, s, t.id, mk, 'pellet', src, M.x, M.y, a, sp, t.range, dmg, ctl.sub, b, hot);
  }
  if (w.fp && !three) slope(w, s, n0, ctl, t, b);
  shotEvent(w, s, t.id, mk, M.x, M.y, aim, b);
}

// Storm: an instant pulse from the next mount to the best target in the cone, then jumps (10 4.6).
function fireStorm(w, s, g, t, k, ctl, dt, mk) {
  if (!discharge(w, s, g, t, k, null, 0, 0)) return;
  const b = nextBarrel(s, g, M), px = M.x, py = M.y, three = w.fp && s.isPlayer, pz = w.fp ? muzzleZ(s, b, false) : 0;
  if (three) launchFp(w, px, py, pz, 0, AIM3);
  const aim = three ? AIM3.a : toward(M, aimPoint(w, s, ctl, t, P));
  const src = srcOf(s, g), fromPlayer = !!s.isPlayer, range = t.range;
  shotEvent(w, s, t.id, mk, px, py, aim, b);
  const jammed = s.jamT > 0;
  let first = null;
  if (!jammed || fromPlayer) { // a jammed AI cannot snap; a jammed crew snaps in a narrow cone
    const cone = jammed ? t.jamCone : t.cone;
    const lock = ctl.targetId != null ? shipById(w, ctl.targetId) : null;
    if (lock && stormOff(w, s, lock, px, py, aim, cone, range) >= 0) first = lock;
    else {
      let bestOff = Infinity, bestD = Infinity;
      for (let i = 0; i < w.ships.length; i++) {
        const o = w.ships[i], off = stormOff(w, s, o, px, py, aim, cone, range);
        if (off < 0 || (three && !level(o, px, py, pz, cone))) continue;
        const d = Math.hypot(o.x - px, o.y - py);
        if (off < bestOff - 1e-9 || (off < bestOff + 1e-9 && d < bestD)) { bestOff = off; bestD = d; first = o; }
      }
    }
  }
  const pts = [px, py], zs = w.fp ? [pz] : undefined; // zs: the points' heights, 3D mode only
  if (first) { // the sun or a planet on the way grounds the bolt
    const dx = first.x - px, dy = first.y - py, d = Math.hypot(dx, dy) || 1;
    const hit = bodyOnRay(w, px, py, dx / d, dy / d, d);
    if (hit != null) { pts.push(px + (dx / d) * hit, py + (dy / d) * hit); first = null; if (zs) zs.push(pz); }
  } else {
    pts.push(px + Math.cos(aim) * range, py + Math.sin(aim) * range);
    if (zs) zs.push(three ? pz + Math.tan(AIM3.pitch) * range : 0);
  }
  if (!first) {
    kegsNear(w, pts[2], pts[3], t.kegR);
    emit(w, chainEvent(pts, zs, 0, mk, fromPlayer));
    return;
  }
  let amount = t.dmg * gunMul(w, s);
  let sub = ctl.sub;
  if (three) {
    const cp = Math.cos(AIM3.pitch);
    sub = first === w.fp.hit.ship && !w.fp.jam ? w.fp.hit.part : partHit(first, px, py, pz, Math.cos(aim) * cp, Math.sin(aim) * cp, Math.sin(AIM3.pitch));
    if (sub) w.counters.subChanges++;
  }
  damageShip(w, first, amount, opts(px, py, t, sub, src));
  pts.push(first.x, first.y);
  if (zs) zs.push(first.z || 0);
  kegsNear(w, first.x, first.y, t.kegR);
  HIT.length = 0;
  HIT.push(first);
  let prev = first;
  for (let j = 0; j < t.jumps; j++) {
    let next = null, bestS = Infinity;
    for (let i = 0; i < w.ships.length; i++) {
      const o = w.ships[i];
      if (!o.alive || o === s || HIT.includes(o) || !canAffect(s.team, fromPlayer, o) || inSmoke(w, o)) continue;
      const surf = Math.hypot(o.x - prev.x, o.y - prev.y) - o.radius - prev.radius;
      if (surf <= t.reach && surf < bestS) { bestS = surf; next = o; }
    }
    if (!next) break;
    amount *= t.falloff;
    damageShip(w, next, amount, opts(prev.x, prev.y, t, null, src)); // jumps land from the last ship, never sub-target
    pts.push(next.x, next.y);
    if (zs) zs.push(next.z || 0);
    kegsNear(w, next.x, next.y, t.kegR);
    HIT.push(next);
    prev = next;
  }
  emit(w, chainEvent(pts, zs, HIT.length, mk, fromPlayer));
  HIT.length = 0;
}
function chainEvent(pts, zs, n, mk, player) {
  const ev = { type: 'chain', pts, n, mk, player };
  if (zs) ev.zs = zs;
  return ev;
}
// 3D mode: is o inside the storm's cone up and down as well?
function level(o, px, py, pz, cone) {
  const d = Math.max(1, Math.hypot(o.x - px, o.y - py));
  return Math.abs(Math.atan2((o.z || 0) - pz, d) - AIM3.pitch) <= cone + Math.atan(o.radius / d);
}

// Angle off the aim line if o is a storm candidate from (px, py), else -1.
function stormOff(w, s, o, px, py, aim, cone, range) {
  if (!o || !o.alive || o === s || !canAffect(s.team, !!s.isPlayer, o) || inSmoke(w, o)) return -1;
  const dx = o.x - px, dy = o.y - py, d = Math.hypot(dx, dy);
  if (d - o.radius > range) return -1;
  const off = Math.abs(angDiff(aim, Math.atan2(dy, dx)));
  return off <= cone + Math.atan(o.radius / Math.max(1, d)) ? off : -1;
}

// Disintegration Ray: one ray per tick while held (10 4.4). Heat builds on one ship (the crew's ray only).
function fireBeam(w, s, g, t, k, ctl, dt, mk) {
  if (s.isPlayer) {
    const cost = t.energy * dt;
    if (!(s.energy >= cost) || (!g.beamOn && s.energy < t.start)) { if (g.beamOn) beamOff(w, s, g); return; }
    s.energy -= cost;
  }
  beamOrigin(s, O);
  const ox = O.x, oy = O.y, three = w.fp && s.isPlayer, oz = w.fp ? muzzleZ(s, 0, !!(s.hull && s.hull.fanMounts)) : 0;
  let aim, dx, dy, dz = 0;
  if (three) { // 3D mode: along the sight line, up and down too
    launchFp(w, ox, oy, oz, 0, AIM3);
    const cp = Math.cos(AIM3.pitch);
    aim = AIM3.a; dx = Math.cos(aim) * cp; dy = Math.sin(aim) * cp; dz = Math.sin(AIM3.pitch);
  } else { aim = toward(O, aimPoint(w, s, ctl, t, P)); dx = Math.cos(aim); dy = Math.sin(aim); }
  if (!g.beamOn) { g.beamOn = true; emit(w, { type: 'shot', wid: t.id, mk, x: ox, y: oy, a: aim, ship: s, player: !!s.isPlayer, barrel: 0, on: true }); }
  lit(w, s, g);
  const src = srcOf(s, g);
  const len = three ? castRay3(w, s, ox, oy, oz, dx, dy, dz, t.range, null) : castRay(w, s, ox, oy, dx, dy, t.range, null);
  const ship = RAY.ship, bub = RAY.bub;
  if (!three) touchRay(w, s, ox, oy, dx, dy, len);
  if (s.isPlayer) {
    if (ship) {
      if (g.heatId === ship.id) g.heat = Math.min(1, g.heat + t.heatRate * dt);
      else { g.heatId = ship.id; g.heat = 0; }
    } else g.heat = Math.max(0, g.heat - t.heatDecay * dt);
  }
  const heat = s.isPlayer ? g.heat : 0;
  const amount = t.dps * k * (1 + t.heatBonus * heat) * gunMul(w, s) * dt;
  const ex = ox + dx * len, ey = oy + dy * len;
  if (bub) soakBubble(w, bub, amount);
  else if (ship) {
    const sub = three ? ship === w.fp.hit.ship && !w.fp.jam ? w.fp.hit.part : partHit(ship, ox, oy, oz, dx, dy, dz) : ctl.sub;
    if (three) { w.fp.ez = oz + dz * len; if (sub) w.counters.subChanges++; }
    damageShip(w, ship, amount, opts(ex, ey, t, sub, src));
    if (three) w.fp.ez = null;
  }
  const n0 = w.beams.n;
  beamRecs(w, s, t.id, mk, heat, ex, ey, !!(ship || bub));
  if (w.fp) beamZ(w, n0, oz, three ? oz + dz * len : ship ? ship.z || 0 : 0);
  if (!(t.punch > 0) || !ship) return;
  // Mk III Punch-Through: on from the far side of the first ship, 60% to the next one in line, no heat of its own.
  const out = three ? len + 2 * ship.radius : exitDist(ox, oy, dx, dy, ship.x, ship.y, ship.radius);
  const x2 = ox + dx * out, y2 = oy + dy * out;
  const max2 = Math.max(0, t.range - out);
  const len2 = three ? castRay3(w, s, x2, y2, oz + dz * out, dx, dy, dz, max2, ship) : castRay(w, s, x2, y2, dx, dy, max2, ship);
  const ship2 = RAY.ship, bub2 = RAY.bub;
  if (!three) touchRay(w, s, x2, y2, dx, dy, len2);
  const fx = x2 + dx * len2, fy = y2 + dy * len2;
  if (bub2) soakBubble(w, bub2, amount * t.punch);
  else if (ship2) damageShip(w, ship2, amount * t.punch, opts(fx, fy, t, null, src));
  beamSet(beamRec(w), s, t.id, mk, heat, x2, y2, fx, fy, !!(ship2 || bub2), 1, 0);
  if (w.fp) beamZ(w, w.beams.n - 1, oz + dz * out, oz + dz * (out + len2));
}
function beamZ(w, n0, z1, z2) { for (let i = n0; i < w.beams.n; i++) { w.beams[i].z1 = z1; w.beams[i].z2 = z2; } }

// The ray starts at the centre of the gun mounts (the nose mount on a fan hull).
function beamOrigin(s, out) {
  const h = s.hull, fan = h && h.fanMounts;
  if (fan) return localToWorld(s, fan[1][0], fan[1][1], out);
  const m = h && h.gunMounts;
  if (!m || !m.length) return localToWorld(s, s.radius, 0, out);
  let lx = 0, ly = 0;
  for (let i = 0; i < m.length; i++) { lx += m[i][0]; ly += m[i][1]; }
  return localToWorld(s, lx / m.length, ly / m.length, out);
}

// One record per mount (three on the Tri-Cannon), all meeting at the end point.
function beamRecs(w, s, wid, mk, heat, ex, ey, hit) {
  const h = s.hull, m = h && (h.fanMounts || h.gunMounts);
  if (!m || !m.length) { beamSet(beamRec(w), s, wid, mk, heat, O.x, O.y, ex, ey, hit, 0, 0); return; }
  for (let i = 0; i < m.length; i++) {
    localToWorld(s, m[i][0], m[i][1], M);
    beamSet(beamRec(w), s, wid, mk, heat, M.x, M.y, ex, ey, hit, 0, i);
  }
}
function beamSet(r, s, wid, mk, heat, x1, y1, x2, y2, hit, seg, barrel) {
  r.x1 = x1; r.y1 = y1; r.x2 = x2; r.y2 = y2; r.wid = wid; r.mk = mk; r.heat = heat; r.seg = seg; r.hit = hit;
  r.owner = s.id; r.team = s.team; r.player = !!s.isPlayer; r.barrel = barrel;
}

function beamOff(w, s, g) {
  g.beamOn = false;
  const tg = gunOf(s);
  beamOrigin(s, O);
  emit(w, { type: 'shot', wid: 'disint', mk: tg ? tg.mk : 1, x: O.x, y: O.y, a: (s.ctl && s.ctl.aim) ?? s.a, ship: s, player: !!s.isPlayer, barrel: 0, on: false });
}

// Where a ray stops: the nearest ship it can affect (not skip), hostile bubble, or the sun or a planet. RAY says what.
function castRay(w, s, ox, oy, dx, dy, max, skip) {
  let best = max;
  RAY.ship = null; RAY.bub = null;
  const fromPlayer = !!s.isPlayer;
  for (let i = 0; i < w.ships.length; i++) {
    const o = w.ships[i];
    if (o === s || o === skip || !o.alive || !canAffect(s.team, fromPlayer, o)) continue;
    const d = rayCircle(ox, oy, dx, dy, o.x, o.y, o.radius);
    if (d != null && d < best) { best = d; RAY.ship = o; }
  }
  for (let i = 0; i < w.bubbles.length; i++) {
    const b = w.bubbles[i];
    if (!hostile(s.team, b.team)) continue;
    const d = rayCircle(ox, oy, dx, dy, b.x, b.y, BUB_R);
    if (d != null && d < best) { best = d; RAY.ship = null; RAY.bub = b; }
  }
  const d = bodyOnRay(w, ox, oy, dx, dy, best);
  if (d != null) { best = d; RAY.ship = null; RAY.bub = null; }
  return best;
}

// The same in 3D mode, hulls as their ellipsoids; what it brushes on the way (rockets, kegs, mines) goes off too.
const R3 = { x: 0, y: 0, z: 0 };
function castRay3(w, s, x, y, z, dx, dy, dz, max, skip) {
  let best = max;
  RAY.ship = null; RAY.bub = null; R3.x = x; R3.y = y; R3.z = z;
  for (let i = 0; i < w.ships.length; i++) {
    const o = w.ships[i];
    if (o === s || o === skip || !o.alive || !canAffect(s.team, true, o)) continue;
    const d = hullHit(o, x, y, z, dx, dy, dz);
    if (d >= 0 && d < best) { best = d; RAY.ship = o; }
  }
  for (let i = 0; i < w.bubbles.length; i++) {
    const b = w.bubbles[i];
    if (!hostile(s.team, b.team)) continue;
    const d = ballHit(R3, best, dx, dy, dz, b.x, b.y, b.z || 0, BUB_R);
    if (d >= 0) { best = d; RAY.ship = null; RAY.bub = b; }
  }
  const h = Math.hypot(dx, dy), d = h > 0 ? bodyOnRay(w, x, y, dx / h, dy / h, best * h) : null;
  if (d != null) { best = d / h; RAY.ship = null; RAY.bub = null; }
  for (let j = w.rockets.length - 1; j >= 0; j--) {
    const r = w.rockets[j];
    if (r && hostile(s.team, r.team) && ballHit(R3, best, dx, dy, dz, r.x, r.y, r.z || 0, BEAM_TOUCH + 4) >= 0) popRocket(w, r, 'disint');
  }
  for (let j = 0; j < w.kegs.length; j++) if (ballHit(R3, best, dx, dy, dz, w.kegs[j].x, w.kegs[j].y, 0, BEAM_TOUCH + 6) >= 0) strikeEntry(w, w.kegs[j]);
  return best;
}

// Hostile rockets near a ray pop; anyone's kegs and mines near it go off.
function touchRay(w, s, ox, oy, dx, dy, len) {
  for (let j = w.rockets.length - 1; j >= 0; j--) {
    const r = w.rockets[j];
    if (!r || !hostile(s.team, r.team)) continue;
    const d = rayCircle(ox, oy, dx, dy, r.x, r.y, BEAM_TOUCH);
    if (d != null && d <= len) popRocket(w, r, 'disint');
  }
  for (let j = 0; j < w.kegs.length; j++) {
    const e = w.kegs[j];
    const d = rayCircle(ox, oy, dx, dy, e.x, e.y, BEAM_TOUCH);
    if (d != null && d <= len) strikeEntry(w, e);
  }
}

// Distance along the ray to where it leaves the circle.
function exitDist(ox, oy, dx, dy, cx, cy, r) {
  const fx = cx - ox, fy = cy - oy, t = fx * dx + fy * dy;
  const px = fx - dx * t, py = fy - dy * t, h2 = r * r - (px * px + py * py);
  return h2 > 0 ? t + Math.sqrt(h2) : t;
}

// Nearest sun or planet along a ray within len, or null.
function bodyOnRay(w, ox, oy, dx, dy, len) {
  let best = null;
  for (let i = 0; i < w.bodies.length; i++) {
    const q = w.bodies[i];
    const d = rayCircle(ox, oy, dx, dy, q.x, q.y, q.radius);
    if (d != null && d <= len && (best == null || d < best)) best = d;
  }
  return best;
}

// Kegs and mines within r of a point go off.
function kegsNear(w, x, y, r) {
  for (let j = 0; j < w.kegs.length; j++) {
    const e = w.kegs[j];
    if (Math.hypot(e.x - x, e.y - y) <= r) strikeEntry(w, e);
  }
}

// A main-gun press that did nothing (crew only): the event at most twice a second, the line once per 4 s.
function denied(w, s, g, reason) {
  if (!s.isPlayer) return;
  if (w.t - (g.denyT ?? -99) < 0.5) return;
  g.denyT = w.t;
  emit(w, { type: 'denied', what: 'gun', reason, player: true });
  const line = COMBAT_LINES[`denied.gun.${reason}`];
  if (line && w.t - (g.sayT ?? -99) >= 4) { g.sayT = w.t; say(w, line.text, line.tone, line.role, line.verb); }
}

// Damage options, one object reused (10 0.2). Every hit carries the entry's src snapshot and its two v1 fields.
function opts(x, y, t, sub, src) {
  D.x = x; D.y = y; D.vsShield = t.vsShield; D.vsHull = t.vsHull; D.pierce = t.pierce; D.noShield = false;
  D.stationMul = t.stationMul; D.sub = sub ?? null; D.src = src || null;
  D.srcTeam = src ? src.srcTeam : null; D.fromPlayer = !!(src && src.fromPlayer); D.why = t.id;
  D.tick = t.kind === 'beam'; // the ray hurts every tick: its hit and shield events are summed (damage.js)
  return D;
}
function stOpts(src, dps) {
  SO.dps = dps; SO.src = src || null; SO.srcTeam = src ? src.srcTeam : null; SO.fromPlayer = !!(src && src.fromPlayer);
  return SO;
}

// ---------------------------------------------------------------- shots in flight

// Gun bookkeeping for every ship (whether or not fireGun ran): cooldowns tick, a beam that was not lit this tick
// switches off, its heat cools, and gun.on is true only on a tick the gun discharged.
function gunTick(w, dt) {
  const ships = w.ships;
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i], g = s.gun;
    if (!g) continue;
    if (g.cd > 0) g.cd -= dt;
    if (g.t !== w.t || !s.alive) {
      g.on = false;
      if (g.beamOn) beamOff(w, s, g);
      if (g.heat > 0) g.heat = Math.max(0, g.heat - HEAT_DECAY * dt);
    }
  }
}

// Bolts and pellets: wells bend them, then they test bubbles, ships, rockets, kegs and bodies along this tick's path.
export function updateShots(w, dt) {
  gunTick(w, dt);
  const shots = w.shots;
  for (let i = shots.length - 1; i >= 0; i--) {
    if (i >= shots.length) continue;
    const b = shots[i];
    let dead = (b.life -= dt) <= 0;
    if (!dead && w.wells.length && wellPull(w, b, dt)) dead = true; // swallowed
    if (!dead) dead = b.hit3 ? flyShot3(w, b, dt) : flyShot(w, b, dt);
    if (!dead && b.vz) b.z += b.vz * dt;
    if (dead) { shots[i] = shots[shots.length - 1]; shots.pop(); }
  }
}

function flyShot(w, b, dt) {
  const vx = b.vx, vy = b.vy, sp = Math.hypot(vx, vy);
  if (!(sp > 0)) return true;
  const len = sp * dt, dx = vx / sp, dy = vy / sp, x = b.x, y = b.y;
  const fromPlayer = !!(b.src && b.src.fromPlayer);
  // 1. a hostile bubble soaks it
  const bubbles = w.bubbles;
  for (let j = bubbles.length - 1; j >= 0; j--) {
    const q = bubbles[j];
    if (!hostile(b.team, q.team)) continue;
    const d = rayCircle(x, y, dx, dy, q.x, q.y, BUB_R);
    if (d != null && d <= len) {
      emit(w, { type: 'bubbleSoak', x: q.x, y: q.y });
      if ((q.soak -= b.dmg) <= 0) popAt(w, j, 'soak');
      return true;
    }
  }
  // 2. ships (the first it can affect, hit circle 0.9 radius)
  const ships = w.ships;
  for (let j = 0; j < ships.length; j++) {
    const o = ships[j];
    if (!o.alive || !canAffect(b.team, fromPlayer, o)) continue;
    const d = rayCircle(x, y, dx, dy, o.x, o.y, o.radius * 0.9);
    if (d != null && d <= len) { shotHit(w, b, o, x + dx * d, y + dy * d, dx, dy, d); return true; }
  }
  // 3. hostile rockets: a bolt is used up, a pellet swats and flies on
  const pellet = b.kind === 'pellet';
  const sr = pellet ? TECH.scrap.swatR : BOLT_SWAT;
  for (let j = w.rockets.length - 1; j >= 0; j--) {
    const r = w.rockets[j];
    if (!r || !hostile(b.team, r.team)) continue;
    const d = rayCircle(x, y, dx, dy, r.x, r.y, sr);
    if (d != null && d <= len) { popRocket(w, r, b.wid); if (!pellet) return true; }
  }
  // 4. anyone's kegs and mines go off, and use the shot up
  for (let j = 0; j < w.kegs.length; j++) {
    const e = w.kegs[j];
    const d = rayCircle(x, y, dx, dy, e.x, e.y, e.r || KEG_R);
    if (d != null && d <= len) { strikeEntry(w, e); return true; }
  }
  // 5. the sun and planets
  const d = bodyOnRay(w, x, y, dx, dy, len);
  if (d != null) { emit(w, { type: 'spark', x: x + dx * d, y: y + dy * d }); return true; }
  b.x = x + vx * dt; b.y = y + vy * dt; b.flown = (b.flown || 0) + len;
  return false;
}

// The crew's shots in 3D mode: the same five tests along the same path, with a height. A hull is its ellipsoid (fp.js) and the
// part hurt is the one the shot's own line meets. Bubbles, rockets, kegs and mines are balls a little bigger than on the
// plane; the sun and the planets stand far taller than anything flies.
function ballHit(b, len, dx, dy, dz, x, y, z, r) {
  const ex = x - b.x, ey = y - b.y, ez = z - b.z, t = ex * dx + ey * dy + ez * dz;
  if (t < -r) return -1;
  const h2 = r * r - (ex * ex + ey * ey + ez * ez - t * t);
  if (h2 < 0) return -1;
  const d = Math.max(0, t - Math.sqrt(h2));
  return d <= len ? d : -1;
}
function flyShot3(w, b, dt) {
  const sp = Math.hypot(b.vx, b.vy, b.vz);
  if (!(sp > 0)) return true;
  const len = sp * dt, dx = b.vx / sp, dy = b.vy / sp, dz = b.vz / sp;
  for (let j = w.bubbles.length - 1; j >= 0; j--) {
    const q = w.bubbles[j];
    if (!hostile(b.team, q.team) || ballHit(b, len, dx, dy, dz, q.x, q.y, q.z || 0, BUB_R) < 0) continue;
    emit(w, { type: 'bubbleSoak', x: q.x, y: q.y });
    if ((q.soak -= b.dmg) <= 0) popAt(w, j, 'soak');
    return true;
  }
  let hit = null, best = len + 1e-6;
  for (let j = 0; j < w.ships.length; j++) {
    const o = w.ships[j];
    if (!o.alive || !canAffect(b.team, true, o)) continue;
    const d = hullHit(o, b.x, b.y, b.z, dx, dy, dz);
    if (d >= 0 && d < best) { best = d; hit = o; }
  }
  if (hit) {
    b.sub = landFp(hit, b, b.x, b.y, b.z, dx, dy, dz);
    if (b.sub) w.counters.subChanges++; // the tip that teaches aiming at parts watches this
    b.z += dz * best;
    shotHit(w, b, hit, b.x + dx * best, b.y + dy * best, dx, dy, best);
    return true;
  }
  const pellet = b.kind === 'pellet', sr = (pellet ? TECH.scrap.swatR : BOLT_SWAT) + 4;
  for (let j = w.rockets.length - 1; j >= 0; j--) {
    const r = w.rockets[j];
    if (!r || !hostile(b.team, r.team) || ballHit(b, len, dx, dy, dz, r.x, r.y, r.z || 0, sr) < 0) continue;
    popRocket(w, r, b.wid);
    if (!pellet) return true;
  }
  for (let j = 0; j < w.kegs.length; j++) {
    const e = w.kegs[j];
    if (ballHit(b, len, dx, dy, dz, e.x, e.y, e.z || 0, (e.r || KEG_R) + 6) >= 0) { strikeEntry(w, e); return true; }
  }
  const h = Math.hypot(dx, dy), d = h > 0 ? bodyOnRay(w, b.x, b.y, dx / h, dy / h, len * h) : null;
  if (d != null) { emit(w, { type: 'spark', x: b.x + (dx / h) * d, y: b.y + (dy / h) * d, z: b.z }); return true; }
  b.x += b.vx * dt; b.y += b.vy * dt; b.flown = (b.flown || 0) + len;
  return false;
}

function shotHit(w, b, o, ix, iy, dx, dy, d) {
  const t = TECH[b.wid] || TECH.plasma;
  if (w.fp) w.fp.ez = b.z || 0;
  shotLands(w, b, o, ix, iy, dx, dy, d, t);
  if (w.fp) w.fp.ez = null;
}
function shotLands(w, b, o, ix, iy, dx, dy, d, t) {
  if (b.kind !== 'pellet') { damageShip(w, o, b.dmg, opts(ix, iy, t, b.sub, b.src)); return; }
  // pellets: falloff by distance flown, a nudge, and Hot Scrap close to the muzzle
  const m = techMk('scrap', b.mk), f = (b.flown || 0) + d;
  const fall = f <= m.fullR ? 1 : lerp(1, m.minFrac, Math.min(1, (f - m.fullR) / Math.max(1, m.range - m.fullR)));
  damageShip(w, o, b.dmg * fall, opts(ix, iy, t, b.sub, b.src));
  const kick = m.kick * (!b.player && o.isPlayer ? 0.5 : 1);
  addKick(w, o, dx * kick, dy * kick);
  if (b.hot > 0 && f <= m.hotR) applyStatus(w, o, 'burn', m.hotDur, stOpts(b.src, b.hot));
}

// ---------------------------------------------------------------- bubbles in flight

function bubData(b) { return b.player ? techMk('bubble', b.mk) : AI_GUN.bubble; }

// Bubbles: drift toward the lock, then hit a ship (damage, bubbled, pop), a rocket, a keg or a body, or expire.
export function updateBubbles(w, dt) {
  const list = w.bubbles;
  for (let i = list.length - 1; i >= 0; i--) {
    if (i >= list.length) continue;
    const b = list[i];
    if ((b.life -= dt) <= 0) { popAt(w, i, 'expire'); continue; }
    if (w.wells.length && wellPull(w, b, dt)) { list[i] = list[list.length - 1]; list.pop(); continue; } // swallowed
    const t = bubData(b);
    if (t.drift > 0 && b.lockId != null) steer(w, b, t.drift * (b.hit3 ? FP.drift : 1) * dt);
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.vz) b.z = b.hit3 ? b.z + b.vz * dt : Math.max(0, b.z + b.vz * dt);
    const why = bubbleTouch(w, b, t);
    if (why) popAt(w, i, why);
  }
}

function bubbleTouch(w, b, t) {
  const fromPlayer = !!(b.src && b.src.fromPlayer), ships = w.ships;
  for (let j = 0; j < ships.length; j++) {
    const o = ships[j];
    if (!o.alive || !canAffect(b.team, fromPlayer, o)) continue;
    const r = o.radius + BUB_R, dx = o.x - b.x, dy = o.y - b.y;
    if (dx * dx + dy * dy >= r * r) continue;
    if (b.hit3) { // 3D mode: it has to be level with the hull, and the part is the one it was drifting at
      if (Math.abs((o.z || 0) - b.z) > 0.5 * o.radius + BUB_R) continue;
      const v = Math.hypot(b.vx, b.vy, b.vz) || 1;
      b.sub = landFp(o, b, b.x - b.vx, b.y - b.vy, b.z - b.vz, b.vx / v, b.vy / v, b.vz / v, BUB_R);
      w.fp.ez = b.z;
    }
    damageShip(w, o, b.dmg, opts(b.x, b.y, TECH.bubble, b.sub, b.src));
    if (b.hit3) w.fp.ez = null;
    applyStatus(w, o, 'bubbled', t.bubDur, stOpts(b.src, 0)); // lands even when the shield ate the pop
    if (t.troubleR > 0) { // Bubble Trouble: every other enemy near the pop gets a bubble too
      for (let k = 0; k < ships.length; k++) {
        const q = ships[k];
        if (q === o || !q.alive || !canAffect(b.team, fromPlayer, q)) continue;
        if (Math.hypot(q.x - b.x, q.y - b.y) - q.radius <= t.troubleR) applyStatus(w, q, 'bubbled', t.bubDur, stOpts(b.src, 0));
      }
    }
    return 'hit';
  }
  for (let j = w.rockets.length - 1; j >= 0; j--) {
    const r = w.rockets[j];
    if (!r || !hostile(b.team, r.team)) continue;
    if (Math.hypot(r.x - b.x, r.y - b.y) < BUB_R + ROCKET_TOUCH) { popRocket(w, r, 'bubble'); return 'burst'; }
  }
  for (let j = 0; j < w.kegs.length; j++) {
    const e = w.kegs[j];
    if (Math.hypot(e.x - b.x, e.y - b.y) < BUB_R + (e.r || KEG_R)) { strikeEntry(w, e); return 'burst'; }
  }
  for (let j = 0; j < w.bodies.length; j++) {
    const q = w.bodies[j];
    if (Math.hypot(q.x - b.x, q.y - b.y) < q.radius + BUB_R) return 'body';
  }
  return null;
}

// Turn the bubble's velocity toward its lock point by at most turn radians.
function steer(w, b, turn) {
  const o = shipById(w, b.lockId);
  if (!o || !o.alive) return;
  if (b.markId === o.id) markPoint(o, b, LP); else { lockPoint(o, b.sub, LP); LP.z = o.z || 0; } // in 3D mode: the spot it was sent at
  if (b.hit3) {
    const v = Math.hypot(b.vx, b.vy), want = (LP.z - b.z) * v / Math.max(40, Math.hypot(LP.x - b.x, LP.y - b.y));
    b.vz += clamp(want - b.vz, -turn * v, turn * v);
  }
  const sp = Math.hypot(b.vx, b.vy), cur = Math.atan2(b.vy, b.vx);
  const a = cur + clamp(angDiff(cur, Math.atan2(LP.y - b.y, LP.x - b.x)), -turn, turn);
  b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp;
}

// The lock point (10 1.7): the chosen station's position ('weapons' is guns while online, else heavy), else the centre.
function lockPoint(o, sub, out) {
  let st = null;
  if (sub === 'weapons') { st = stationOf(o, 'guns'); if (!st || st.offline) st = stationOf(o, 'heavy') || st; } else if (sub) st = stationOf(o, sub);
  if (st) return localToWorld(o, st.lx, st.ly, out);
  out.x = o.x; out.y = o.y;
  return out;
}

// A beam drains a bubble's soak at its damage rate; at 0 the bubble pops.
function soakBubble(w, b, amount) {
  if ((b.soak -= amount) > 0) return;
  const i = w.bubbles.indexOf(b);
  if (i >= 0) popAt(w, i, 'soak');
}

function popAt(w, i, why) {
  const list = w.bubbles, b = list[i];
  emit(w, { type: 'bubblePop', x: b.x, y: b.y, why, player: !!b.player });
  list[i] = list[list.length - 1];
  list.pop();
}
