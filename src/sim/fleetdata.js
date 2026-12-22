// Enemy presets: archetypes, fleet factors, level scaling, and which tech each fleet carries (20 §3, §4).
// Pure data plus one pure function; spawnShip (enemies.js), the art's bake prewarm and the gallery read them.
import { TECH_GRID } from './techdata.js';

const small = (type, o) => ({ type, model: 'small', cls: 0, structure: false, flags: {}, heavyMul: 1, ramMul: 1, ...o });

// Level 1 values before fleet and level factors (20 3.2). model: 'class2' -> `${faction}2`, 'class3' -> `${faction}3`,
// 'small' -> `${type}_${faction}`, anything else is the literal model id. gun / heavy: 'plasma' | 'faction' | 'none'.
export const ARCH = {
  scout: small('scout', { radius: 15, K: 1, hp: 34, shield: 16, armor: 0, accel: 300, turn: 3.6, vmax: 340,
    gun: 'plasma', heavy: 'none', dmgMul: 1, ai: { style: 'strafe', burst: [0.7, 1.4], err: 0.17 }, bounty: 8, threat: 1 }),
  fighter: small('fighter', { radius: 20, K: 1, hp: 85, shield: 50, armor: 0, accel: 180, turn: 3.0, vmax: 420,
    gun: 'faction', heavy: 'none', dmgMul: 1.25, ramMul: 0.7, ai: { style: 'faction', burst: [0.8, 1.5], err: 0.14 }, bounty: 16, threat: 2 }),
  frigate: { type: 'frigate', model: 'class2', radius: 36, K: 2, cls: 2, hp: 170, shield: 110, armor: 0.05, accel: 140, turn: 2.4, vmax: 390,
    gun: 'faction', heavy: 'faction', dmgMul: 1, heavyMul: 0.6, ramMul: 0.5,
    ai: { style: 'faction', burst: [1.1, 1.7], err: 0.13 }, bounty: 32, threat: 4, structure: false, flags: {} },
  bulwark: small('bulwark', { radius: 30, K: 1, hp: 120, shield: 240, armor: 0.10, accel: 110, turn: 0.8, vmax: 300,
    gun: 'plasma', heavy: 'none', dmgMul: 1, ai: { style: 'screen', burst: [1.0, 1.6], err: 0.15 }, bounty: 28, threat: 4 }),
  freighter: small('freighter', { radius: 38, K: 1, hp: 140, shield: 40, armor: 0.10, accel: 60, turn: 0.9, vmax: 120,
    gun: 'plasma', heavy: 'none', dmgMul: 0.8, ai: { style: 'haul', burst: [0.5, 2.2], err: 0.25 }, bounty: 30, threat: 1 }),
  flagship: { type: 'flagship', model: 'class3', radius: 69.6, K: 4, cls: 3, hp: 2500, shield: 1000, armor: 0.15, accel: 85, turn: 1.3, vmax: 320,
    gun: 'faction', heavy: 'faction', dmgMul: 1.25, heavyMul: 0.3, ramMul: 0.3,
    ai: { style: 'faction', burst: [1.6, 1.3], err: 0.10 }, bounty: 300, threat: 16, structure: false, flags: {} },
  turret: { type: 'turret', model: 'turret', radius: 22, K: 1, cls: 0, hp: 80, shield: 50, armor: 0.10, accel: 0, turn: 1.6, vmax: 0,
    gun: 'faction', heavy: 'none', dmgMul: 1, heavyMul: 1, ramMul: 1,
    ai: { style: 'track', burst: [1.1, 1.4], err: 0.10 }, bounty: 12, threat: 2, structure: true, flags: { oneArc: 1, aimLine: 1 } },
  outpost: { type: 'outpost', model: 'outpost', radius: 90, K: 2, cls: 0, hp: 425, shield: 0, armor: 0.25, accel: 0, turn: 0.8, vmax: 0,
    gun: 'faction', heavy: 'none', dmgMul: 0.7, heavyMul: 1, ramMul: 1,
    ai: { style: 'track', burst: [1.1, 1.7], err: 0.14 }, bounty: 80, threat: 4, structure: true, flags: {} },
  gen: { type: 'gen', model: 'shieldgen', radius: 18, K: 0, cls: 0, hp: 50, shield: 0, armor: 0, accel: 0, turn: 0, vmax: 0,
    gun: 'none', heavy: 'none', dmgMul: 1, heavyMul: 1, ramMul: 1, ai: null, bounty: 8, threat: 1, structure: true, flags: {} },
};

// What makes the four fleets feel different before any tech (20 3.4). style replaces 'faction' on fighters,
// frigates and flagships only.
export const FLEET = {
  men: { hp: 0.85, shield: 1.40, armor: 0, dmg: 0.90, accel: 1, turn: 1, vmax: 1, err: 0.85, bounty: 1, style: 'kite' },
  plush: { hp: 1.20, shield: 0.80, armor: 0, dmg: 1.15, accel: 1, turn: 1.15, vmax: 1, err: 1.15, bounty: 1, style: 'mob' },
  fantasy: { hp: 1.05, shield: 0.95, armor: 0.12, dmg: 1.00, accel: 1.1, turn: 1, vmax: 0.95, err: 1.20, bounty: 1, style: 'charge' },
  pirates: { hp: 0.95, shield: 0.90, armor: 0.05, dmg: 1.00, accel: 1, turn: 1, vmax: 1.10, err: 1, bounty: 1.25, style: 'hitrun' },
};

export const LEVEL = { // index = level - 1; always read through lvl(table, L)
  hp: [1.00, 1.08, 1.16, 1.25, 1.30, 1.50, 1.65, 2.20],
  dmg: [1.00, 1.06, 1.12, 1.18, 1.20, 1.32, 1.40, 1.85],
  bounty: [1.00, 1.15, 1.30, 1.45, 1.60, 1.75, 1.90, 2.20],
};

export const FLEET_TECH = { gunFrom: 3, heavyFrom: 6, trickFrom: 7, gadgetFrom: 6, fighterRamFrom: 3 };

export const THREAT = { scout: 1, fighter: 2, frigate: 4, bulwark: 4, freighter: 1, turret: 2, gen: 1, outpost: 4, captain: 6, flagship: 16 };

// The loadout an enemy of this type flies at this level (20 4.1, D5). Mk I only; the AI never gets perks or
// passives. Tricks and maneuvers ride on `drive`; gadgets and the Pirates' SMOKESCREEN trick on `defense`.
// The flagship carries its whole kit at every level (its phases switch parts of it on, 20 5.8).
const item = (id) => ({ id, mk: 1 });
export function fleetTech(type, faction, level, captain = false) {
  const out = { gun: item('plasma'), heavy: null, defense: null, drive: null };
  const A = ARCH[type];
  if (!A || !TECH_GRID.gun[faction]) return out;
  const L = Math.min(8, Math.max(1, (level | 0) || 1));
  const T = FLEET_TECH;
  if (type === 'flagship') {
    out.gun = item(TECH_GRID.gun[faction]); out.heavy = item(TECH_GRID.heavy[faction]);
    out.defense = item(TECH_GRID.defense[faction]); out.drive = item(TECH_GRID.drive[faction]);
    return out;
  }
  if (A.gun === 'faction' && L >= T.gunFrom) out.gun = item(TECH_GRID.gun[faction]);
  if (type === 'frigate') {
    if (L >= T.heavyFrom) out.heavy = item(TECH_GRID.heavy[faction]);
    if (captain && L >= T.gadgetFrom) out.defense = item(TECH_GRID.defense[faction]);
    if (L >= T.trickFrom) {
      if (faction === 'pirates') out.defense = item('smoke');
      else out.drive = item(TECH_GRID.drive[faction]);
    }
  }
  if (type === 'fighter' && faction === 'fantasy' && L >= T.fighterRamFrom) out.drive = item('ram');
  return out;
}

// Static tables are frozen all the way down (90 §2).
const deepFreeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
  return Object.freeze(o);
};
for (const t of [ARCH, FLEET, LEVEL, FLEET_TECH, THREAT]) deepFreeze(t);
