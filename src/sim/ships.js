// Ships: building one, hull-derived stats, and the per-ship update (movement, systems, firing).
import { clamp, angDiff } from './util.js';
import { FACTIONS, HULLS, POWER, TUNE } from './data.js';
import { station, gravityAt, addToWorld, engineMul, shieldPowerMul, shieldRegen, gunsRegen, warpRate } from './core.js';
import { stationsTick } from './damage.js';
import { collideBodies, pushOutOfBodies } from './collide.js';
import { fireGun } from './weapons.js';

export {
  gunsRegen, gunsDmgMul, engineMul, shieldPowerMul, shieldRegen, radarRange, warpRate,
  thrustMul, topSpeed, shieldRegenRate, shieldDelayFor, lockRange, maneuverRate, gadgetRate, pathSeconds,
  hullRepairRate, hullPerRation,
} from './core.js';

function makeStations(hull, scale, nSlots) {
  const st = [];
  const add = (id, kind, p, slot) => st.push({ id, kind, slot, lx: p[0] * scale, ly: p[1] * scale, integ: 100, offline: false });
  add('helm', 'helm', hull.helm);
  add('engine', 'engine', hull.engine);
  add('reactor', 'reactor', hull.reactor);
  for (let i = 0; i < nSlots; i++) add('w' + i, 'weapon', hull.mounts[i % hull.mounts.length], i);
  return st;
}

// v1 options: o.hull is a v1 HULLS id from data.js. Phase 1A switches to the 90 4.4 options (o.hull a record).
export function makeShip(w, o) {
  if (typeof o.hull !== 'string' || !HULLS[o.hull]) {
    throw new Error(`makeShip: the phase-0 build takes a v1 hull id (got ${o.hull && typeof o.hull === 'object' ? 'a hull record' : String(o.hull)}); the 90 4.4 options arrive with phase 1A`);
  }
  const hull = HULLS[o.hull];
  const scale = o.scale || 1;
  const nSlots = o.slots ? o.slots.length : hull.mounts.length;
  const s = {
    id: w.nextId++, hullId: hull.id, hull, scale,
    faction: o.faction, team: o.team || 'N', name: o.name || hull.name,
    x: o.x || 0, y: o.y || 0, vx: o.vx || 0, vy: o.vy || 0, a: o.a || 0,
    radius: hull.radius * scale,
    isPlayer: !!o.isPlayer, boss: !!o.boss, alive: true,
    maxHp: 1, hp: 1, maxShieldBase: 1, maxShield: 1, shield: 1,
    shieldMode: o.shieldMode || FACTIONS[o.faction]?.shield || 'E', shieldDelay: 0,
    accel: hull.accel, vmax: hull.vmax, turn: hull.turn,
    hpMul: o.hpMul || 1, shieldMul: o.shieldMul || 1, dmgMul: o.dmgMul || 1,
    up: o.up || null,
    power: { ...POWER.defaults }, pips: POWER.basePips, energy: 100,
    ammo: o.ammo || null,
    stations: makeStations(hull, scale, nSlots),
    slots: [],
    ctl: { heading: null, thrust: 0, brake: 0, aim: o.a || 0, slot: 0, sub: null, targetId: null, repair: null },
    ramT: 0, stun: 0, invuln: 0, hitFlash: 0, lastHitT: -99, lastHitType: null, thrusting: 0,
    warp: 0, bumpCd: 0,
    ai: null, questId: o.questId || null, bounty: o.bounty || 0, tag: o.tag || null,
  };
  const weapons = o.slots || [];
  for (let i = 0; i < nSlots; i++) s.slots.push({ weapon: weapons[i] || null, cd: 0, want: false, aim: null, sub: null });
  refreshStats(s);
  s.hp = s.maxHp; s.shield = s.maxShield;
  addToWorld(w, s);
  return s;
}

// Recompute hull-derived stats (call after upgrades change).
export function refreshStats(s) {
  const h = s.hull, up = s.up || {};
  s.maxHp = Math.round(h.hp * s.hpMul * (1 + 0.3 * (up.hull || 0)));
  s.maxShieldBase = Math.round(h.shield * s.shieldMul * (1 + 0.3 * (up.shield || 0)));
  const e = 1 + 0.12 * (up.engine || 0);
  s.accel = h.accel * e; s.vmax = h.vmax * e; s.turn = h.turn;
  s.pips = POWER.basePips + (up.reactor || 0);
  s.maxShield = s.maxShieldBase * (s.isPlayer ? shieldPowerMul(s) : 1);
  if (s.hp > s.maxHp) s.hp = s.maxHp;
}

export function resetPower(s) {
  s.power = { ...POWER.defaults };
}

// Everything ready and full (after a purchase or a hangar swap).
export function readyAll(s) {
  s.shield = s.maxShield; s.shieldDelay = 0; s.energy = 100;
  for (const sl of s.slots || []) sl.cd = 0;
}

const G = { x: 0, y: 0 };

export function updateShip(w, s, dt) {
  const ctl = s.ctl;
  if (s.stun > 0) { s.stun -= dt; ctl.thrust = 0; ctl.heading = null; for (const sl of s.slots) sl.want = false; }
  if (s.invuln > 0) s.invuln -= dt;
  if (s.hitFlash > 0) s.hitFlash -= dt;
  if (s.bumpCd > 0) s.bumpCd -= dt;

  // stations: auto-repair, engineer repair, come back online at 50%
  stationsTick(w, s, dt);
  const helmOk = !station(s, 'helm').offline;
  const engOk = !station(s, 'engine').offline;
  const reactorOk = !station(s, 'reactor').offline;

  // turning
  if (ctl.heading != null && helmOk) {
    const d = angDiff(s.a, ctl.heading);
    const step = s.turn * dt;
    s.a += clamp(d, -step, step);
  }
  const ca = Math.cos(s.a), sa = Math.sin(s.a);
  let thrust = engOk ? clamp(ctl.thrust, 0, 1) : 0;
  s.thrusting = thrust;

  if (s.isPlayer) {
    const em = engineMul(s);
    gravityAt(w, s.x, s.y, w.t, G);
    let ax = G.x, ay = G.y;
    let acc = s.accel * em * thrust;
    let vmax = s.vmax * (0.7 + 0.3 * em);
    if (s.ramT > 0) { acc += 520; vmax += 320; s.thrusting = 1; }
    ax += ca * acc; ay += sa * acc;
    s.vx += ax * dt; s.vy += ay * dt;
    if (thrust > 0 || s.ramT > 0) {
      // flight assist: bleed sideways drift so the ship goes where it points
      const lat = -s.vx * sa + s.vy * ca;
      const k = Math.min(1, 1.1 * dt * Math.max(thrust, s.ramT > 0 ? 1 : 0));
      s.vx += sa * lat * k; s.vy -= ca * lat * k;
    }
    let sp = Math.hypot(s.vx, s.vy);
    if (ctl.brake > 0 && sp > 0) {
      const dec = Math.min(sp, (engOk ? 170 : 60) * ctl.brake * dt);
      s.vx -= (s.vx / sp) * dec; s.vy -= (s.vy / sp) * dec; sp -= dec;
    }
    if (sp > vmax) {
      const k = 1 - Math.min(1, 2 * dt) * ((sp - vmax) / sp);
      s.vx *= k; s.vy *= k;
    }
    // power-driven systems
    s.maxShield = s.maxShieldBase * shieldPowerMul(s);
    if (s.shield > s.maxShield) s.shield = Math.max(s.maxShield, s.shield - 30 * dt);
    s.shieldDelay -= dt;
    if (s.shieldDelay <= 0 && reactorOk && s.shield < s.maxShield) s.shield = Math.min(s.maxShield, s.shield + shieldRegen(s) * dt);
    s.energy = Math.min(100, s.energy + gunsRegen(s) * dt);
    s.warp = Math.min(100, s.warp + (engOk ? warpRate(s) : 0) * dt);
    // engineer hull repair (the repair crew runs on snacks)
    if (ctl.repair === 'hull' && s.hp < s.maxHp && w.c) {
      const rate = w.c.rations > 0 ? TUNE.hullRepair : TUNE.hullRepair * 0.25;
      const add = Math.min(s.maxHp - s.hp, rate * dt);
      s.hp += add;
      if (w.c.rations > 0) {
        w.c.repairBank = (w.c.repairBank || 0) + add;
        if (w.c.repairBank >= TUNE.hullPerRation) { w.c.repairBank -= TUNE.hullPerRation; w.c.rations--; }
      }
    }
    collideBodies(w, s, dt);
  } else {
    // AI ships fly arcade-style: drag, no gravity
    let acc = s.accel * thrust;
    if (s.ramT > 0) acc += 240;
    const drag = s.accel / s.vmax;
    s.vx += (ca * acc - s.vx * drag) * dt;
    s.vy += (sa * acc - s.vy * drag) * dt;
    s.shieldDelay -= dt;
    if (s.shieldDelay <= 0 && reactorOk && s.shield < s.maxShield) s.shield = Math.min(s.maxShield, s.shield + 5 * dt);
    pushOutOfBodies(w, s);
  }
  if (s.ramT > 0) s.ramT -= dt;
  s.x += s.vx * dt; s.y += s.vy * dt;

  fireGun(w, s, dt);
}
