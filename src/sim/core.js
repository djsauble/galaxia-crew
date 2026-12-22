// Shared low-level helpers every sim module uses: events, teams, arcs, stations, ship lookup, anchors.
// Body motion, gravity and the power formulas live here too (world.js and ships.js re-export them), so
// ships, damage, collisions, weapons and gadgets can use them without an import cycle.
import { clamp, angDiff } from './util.js';
import { SUN, TUNE } from './data.js';
import { MT } from './missiondata.js';

export const DT = 1 / 60;

// ---------------------------------------------------------------- events

// 3D mode (fp.js) gives every event a height: the shot's own while one lands (w.fp.ez), else its ship's.
export function emit(w, ev) {
  if (w.fp && ev.z === undefined) ev.z = w.fp.ez ?? (ev.ship ? ev.ship.z || 0 : 0);
  w.events.push(ev);
}
export function say(w, text, tone = 'info', role = 'all', verb = null) { w.events.push({ type: 'msg', text, tone, role, verb }); }
export function floatText(w, x, y, str, kind = 'callout', color = null) { w.events.push({ type: 'text', x, y, str, kind, color }); }

// ---------------------------------------------------------------- teams

export function hostile(a, b) {
  return (a === 'P' && b === 'E') || (a === 'E' && b === 'P') || a === 'X' || b === 'X';
}

// The single who-can-hit-whom test for every weapon, area effect and status (10 0.2).
export function canAffect(team, fromPlayer, target) {
  return hostile(team, target.team) || (fromPlayer && target.team === 'N');
}

// D14: the only "is there a threat?" test in the game.
export function isThreat(s) {
  return s.alive && s.team === 'E' && !s.harmless && !s.asleep && !s.disabled && !s.yielded;
}

// ---------------------------------------------------------------- ships

export function arcOf(s, x, y) {
  return s.oneArc ? 'fore' : Math.abs(angDiff(s.a, Math.atan2(y - s.y, x - s.x))) <= Math.PI / 2 ? 'fore' : 'aft';
}

// Stations are found by id only, never by index; a missing station is undefined (structures have fewer).
export function stationOf(s, id) {
  const sts = s.stations;
  for (let i = 0; i < sts.length; i++) if (sts[i].id === id) return sts[i];
  return undefined;
}
export function stationOff(s, id) {
  const st = stationOf(s, id);
  return !!st && st.offline;
}

export const radarPips = (s) => Math.min(4, s.power.radar + (s.radarBonus || 0));
export const K = (s) => s.K ?? 1; // 0 is real (a shield generator)
export const heft = (s) => clamp(s.radius / 26, 0.6, 3.5);

export function shipById(w, id) { return w.byId.get(id); }

export function addToWorld(w, s) { w.ships.push(s); w.byId.set(s.id, s); return s; }
export function removeShip(w, s) {
  const i = w.ships.indexOf(s);
  if (i >= 0) w.ships.splice(i, 1);
  w.byId.delete(s.id);
}

// ---------------------------------------------------------------- bodies

// out defaults to a fresh object for v1 render callers; sim code always passes one (D31).
export function bodyPosAt(b, t, out = {}) {
  if (!b.orbitR) { out.x = 0; out.y = 0; return out; }
  const a = b.ang0 + b.w * t;
  out.x = Math.cos(a) * b.orbitR; out.y = Math.sin(a) * b.orbitR;
  return out;
}

export function bodyVel(b, t, out = {}) {
  if (!b.orbitR) { out.x = 0; out.y = 0; return out; }
  const a = b.ang0 + b.w * t;
  const v = b.w * b.orbitR;
  out.x = -Math.sin(a) * v; out.y = Math.cos(a) * v;
  return out;
}

// Gravity felt by the player ship, KSP-style "patched conics": inside a planet's (or a wild world's) sphere of
// influence only that planet pulls (plus the planet's own orbital acceleration, so parking
// orbits stay put while the planet moves); everywhere else only the sun pulls.
const GP = { x: 0, y: 0 };
export function gravityAt(w, x, y, t, out) {
  for (const b of w.worlds) {
    let bx = b.x, by = b.y;
    if (t !== w.t) { bodyPosAt(b, t, GP); bx = GP.x; by = GP.y; }
    const dx = bx - x, dy = by - y;
    if (Math.abs(dx) > b.soi || Math.abs(dy) > b.soi) continue;
    const d2 = dx * dx + dy * dy;
    if (d2 > b.soi * b.soi || d2 < 1) continue;
    const d = Math.sqrt(d2);
    const g = b.mu / Math.max(d2, b.radius * b.radius);
    out.x = (dx / d) * g - b.w * b.w * bx;
    out.y = (dy / d) * g - b.w * b.w * by;
    return out;
  }
  const d2 = x * x + y * y, d = Math.sqrt(d2);
  if (d < 1) { out.x = 0; out.y = 0; return out; }
  const g = SUN.mu / Math.max(d2, SUN.radius * SUN.radius);
  out.x = (-x / d) * g; out.y = (-y / d) * g;
  return out;
}

// Resolves { a: planetId, ox, oy } | { a: 'sun', r, ang } | { a: 'belt', r, ang } | { orbit: planetId, r, ang }
// to world position and velocity in out. The belt turns as one piece with Scallywag Rock.
const VEL = { x: 0, y: 0 };
function planetOf(w, id) {
  for (const p of w.worlds) if (p.id === id) return p;
  return undefined;
}
export function anchorPos(w, an, out) {
  if (an.a === 'sun') {
    out.x = Math.cos(an.ang) * an.r; out.y = Math.sin(an.ang) * an.r; out.vx = 0; out.vy = 0;
    return out;
  }
  if (an.a === 'belt') {
    const rock = planetOf(w, 'scallywag');
    const a = rock.ang0 + rock.w * w.t + an.ang, v = rock.w * an.r;
    out.x = Math.cos(a) * an.r; out.y = Math.sin(a) * an.r; out.vx = -Math.sin(a) * v; out.vy = Math.cos(a) * v;
    return out;
  }
  const p = planetOf(w, an.orbit ?? an.a);
  if (an.orbit != null) { out.x = p.x + Math.cos(an.ang) * an.r; out.y = p.y + Math.sin(an.ang) * an.r; } else { out.x = p.x + (an.ox || 0); out.y = p.y + (an.oy || 0); }
  bodyVel(p, w.t, VEL);
  out.vx = VEL.x; out.vy = VEL.y;
  return out;
}

// ---------------------------------------------------------------- power formulas (10 §3; ships.js re-exports them)
// Per pip, whatever the hull's total. AI ships carry neutral pips and use their own branches where 10 gives one.

export const gunsRegen = (s) => 6 + 9 * s.power.guns; // gun energy per second
export const gunsDmgMul = (s) => 0.7 + 0.15 * s.power.guns; // main gun, heavy and the burn they apply (player)
export const thrustMul = (s) => 0.55 + 0.225 * s.power.engines;
export const topSpeed = (s) => s.vmax * (0.7 + 0.3 * thrustMul(s));
export const shieldPowerMul = (s) => 0.6 + 0.2 * s.power.shields; // capacity
export const shieldRegenRate = (s) => (s.isPlayer ? s.shCapBase * (0.035 + 0.065 * s.power.shields) : 3 + 0.02 * s.shCap);
export const shieldDelayFor = (s) => (s.isPlayer ? 3 - 0.5 * s.power.shields : 3);
// a mission cloud (30 2.5; complications.js keeps s.inCloud) halves the scope and caps the lock
export const radarRange = (s) => (1300 + 600 * radarPips(s)) * (s.inCloud ? MT.cloudRadar : 1); // scope range
export const lockRange = (s) => Math.min(2400, radarRange(s), s.inCloud ? MT.cloudLock : Infinity);
export const warpRate = (s) => (1.5 + 1.5 * s.power.engines) * (s.pass ? s.pass.warpMul || 1 : 1); // % per second
export const maneuverRate = (s) => (s.isPlayer ? 0.5 + 0.25 * s.power.engines : 1);
export const gadgetRate = (s) => (s.isPlayer ? 0.5 + 0.25 * s.power.shields : 1);
export const pathSeconds = (s) => 6 + 5 * radarPips(s); // trajectory line length
export const hullRepairRate = (s) => TUNE.hullRepair * K(s) * (s.repairMul || 1); // hp per second
export const hullPerRation = (s) => TUNE.hullPerRation * K(s) * (s.perk === 'feast' ? 2 : 1);
