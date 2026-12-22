// Enemy presets: archetypes, fleet factors, level scaling, which tech each fleet carries (20 §3, §4), and how the AI
// uses it (20 §5, 10 §7). Pure data plus one pure function; spawnShip (enemies.js), ai.js, the art's bake prewarm
// and the gallery read them.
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
  // balance pass (90 9.6, 20 8.5 knobs 7 and 9, against v1's final): shields 1000 -> 500, nearer v1's Dreadnought
  // (270 shields on 1020 hull), since AI shields regrow 3 + 2% of capacity a second and no class 1 gun outpaced
  // 1000 (st_pir_3 in a class 1 hull: no win in 900 s, even for the ace bot); aim 0.10 -> 0.25, so the Men's ray
  // aims about as loosely as v1's 0.14 (20 1.6 B) rather than 0.07 and no longer lands every burst on a small hull
  flagship: { type: 'flagship', model: 'class3', radius: 69.6, K: 4, cls: 3, hp: 2500, shield: 500, armor: 0.15, accel: 85, turn: 1.3, vmax: 320,
    gun: 'faction', heavy: 'faction', dmgMul: 1.25, heavyMul: 0.3, ramMul: 0.3,
    ai: { style: 'faction', burst: [1.6, 1.3], err: 0.25 }, bounty: 300, threat: 16, structure: false, flags: {} },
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

// How AI ships use their tech (20 5.3, 5.6, 5.8; 10 §7). The items' own AI numbers (telegraph lengths, ram and
// dragonfire triggers, keg rules, cooldowns) are TECH[id].ai; these are the gates and triggers around them.
// Distances in sim units, times in seconds.
export const AI_TECH = {
  grace: 5, // no heavy, trick or ram this long after a ship first acquires the crew
  tokenHold: [4, 3], // the heavy token is held this long after the weapon fires: level 6 and below, then above
  heavyR: { singularity: [250, 800], swarm: [300, 1100] }, // centre-distance window (dragonfire, kegs: TECH ai)
  blinkNear: 250, // a crew rocket, torpedo or keg blast this close makes a Men frigate blink...
  lowHull: 0.5, // ...as does its hull below this fraction
  boingR: 220, // a Plushie frigate BOINGs the crew this close (hull to hull)
  captain: { at: 0.5, hold: 1, offMul: 0.8 }, // temper: below half hull, 1 s of no fire, then shorter pauses
  gadget: { overArc: 0.25, patchHull: 0.5, patchStations: 2, braceLost: 0.15, braceSecs: 3, smokeHull: 0.6 },
  boss: {
    at: [0.7, 0.35], // hull fractions that start phases 2 and 3
    stagger: 2.5, offMul: [1, 0.85, 0.65], range3: 0.75, man3: 0.7, // phase 3: closes in, maneuver x 0.7
    focusEvery: 2, foreCone: 70 * Math.PI / 180, aftCone: 110 * Math.PI / 180, // shield focus tracking (10 1.9, D23)
    flank: 1, // the Destiny blinks to put its nose back on a crew that has sat off its nose this long
  },
  // flagship maneuvers: own cooldowns; the Destiny's BLINK is 500 u (enemies.js puts it in s.ai.blinkDist, which
  // ai.js aims and gadgets.js jumps), the Big Hug BOINGs the crew within 260 u
  flagship: { men: { manCd: 18, blinkDist: 500 }, plush: { manCd: 12, boingR: 260 }, fantasy: { manCd: 14 }, pirates: { manCd: 15 } },
};

// What AI ships say (20 5.8). A name-plated line reads `{name}: "{line}"`. Lines for everyone: 120 characters at most.
export const AI_LINES = {
  captain: { men: 'Hmph. Recalculating.', _: 'Right. No more Mister Nice Captain!' },
  reeling: 'The flagship is reeling! Everything you have, NOW!',
  reelFloat: "IT'S REELING!",
  bark: { // entering phase 2, entering phase 3
    men: ['Adjusting the schedule. You are now item one.', 'This is NOT in the plan! Deploy everything!'],
    plush: ['No more Mister Fluffy!', 'GROUP HUG! EVERYBODY! NOW!'],
    fantasy: ['A fine blow! Now taste the dragon!', 'For glory! RAMMING SPEED! Again! AGAIN!'],
    pirates: ['Right. Break out the good barrels.', 'Smoke! Kegs! Everything! And somebody guard the gold!'],
  },
};

// Static tables are frozen all the way down (90 §2).
const deepFreeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
  return Object.freeze(o);
};
for (const t of [ARCH, FLEET, LEVEL, FLEET_TECH, THREAT, AI_TECH, AI_LINES]) deepFreeze(t);
