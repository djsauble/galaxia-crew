// World constants: factions, planets, the sun and the belt, power, roles, station ids, tech lines and TUNE.
// Not a barrel (90 2.8, D28): hulls, tech, fleets, campaign and mission tables live in their own *data.js files
// (v1's ORIGINS, HULLS, WEAPONS, AMMO, UPGRADES, CARGO and name lists are gone from here).
// Every table is frozen; code never mutates static data.

const deep = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') deep(v); return Object.freeze(o); };

export const FACTIONS = deep({
  men: {
    id: 'men', name: 'The Men', short: 'Men', color: '#4aa8ff', dark: '#1d4f8a',
    war: true, planets: ['whiskeron', 'vulpina'], lab: 'whiskeron', yard: 'vulpina',
    motto: 'Smart, flimsy and determined. They want to rule the galaxia because "it is their destiny".',
  },
  plush: {
    id: 'plush', name: 'The Plushies', short: 'Plushies', color: '#ff7ac8', dark: '#99306f',
    war: true, planets: ['hopperion', 'bambu'], lab: 'hopperion', yard: 'bambu',
    motto: 'Adorable, hard to resist and mischievous. They want to show everyone the power of cuteness. They may have gone too far.',
  },
  fantasy: {
    id: 'fantasy', name: 'The Fantasy', short: 'Fantasy', color: '#6fe36a', dark: '#2c7a32',
    war: true, planets: ['quillhaven', 'grizzelda'], lab: 'quillhaven', yard: 'grizzelda',
    motto: 'A coalition of elves, dwarves and orcs who want the world to be free (and to beat up the power hungry).',
  },
  pirates: {
    id: 'pirates', name: 'The Pirates', short: 'Pirates', color: '#ff5a4a', dark: '#7a1f18',
    war: false, planets: ['scallywag'], lab: 'scallywag', yard: 'scallywag',
    motto: 'Gimme gold.',
  },
});

export const WAR_FACTIONS = Object.freeze(['men', 'plush', 'fantasy']);
export const FACTION_IDS = Object.freeze(['men', 'plush', 'fantasy', 'pirates']); // display order everywhere
export const ROLES = Object.freeze(['helm', 'weapons', 'eng']);
export const STATION_IDS = Object.freeze(['helm', 'engine', 'reactor', 'guns', 'heavy']);
export const LINES = Object.freeze(['gun', 'heavy', 'defense', 'drive']);
export const SUB_CYCLE = Object.freeze([null, 'engine', 'weapons', 'helm', 'reactor']); // the gunner's target-part cycle

// Orbit radius, starting angle, body radius. Animal decides the 3D look.
export const PLANETS = deep([
  { id: 'whiskeron', name: 'Whiskeron', animal: 'cat', faction: 'men', orbitR: 2700, ang0: 0.6, radius: 210, color: '#f2a65a', accent: '#fff1d6' },
  { id: 'hopperion', name: 'Hopperion', animal: 'bunny', faction: 'plush', orbitR: 4100, ang0: 2.5, radius: 200, color: '#ffc4e6', accent: '#ffffff' },
  { id: 'grizzelda', name: 'Grizzelda', animal: 'bear', faction: 'fantasy', orbitR: 5500, ang0: 4.4, radius: 240, color: '#b9834f', accent: '#f1d2a5' },
  { id: 'scallywag', name: 'Scallywag Rock', animal: 'raccoon', faction: 'pirates', orbitR: 7000, ang0: 1.3, radius: 170, color: '#8a8f9c', accent: '#30333d' },
  { id: 'vulpina', name: 'Vulpina', animal: 'fox', faction: 'men', orbitR: 8600, ang0: 3.5, radius: 220, color: '#ff8243', accent: '#fff4e8' },
  { id: 'bambu', name: 'Bambu', animal: 'panda', faction: 'plush', orbitR: 10100, ang0: 5.5, radius: 250, color: '#f5f5f5', accent: '#2a2a33' },
  { id: 'quillhaven', name: 'Quillhaven', animal: 'owl', faction: 'fantasy', orbitR: 11600, ang0: 0.1, radius: 230, color: '#a98bd9', accent: '#f6e7b0' },
]);

export const SUN = Object.freeze({ radius: 420, mu: 2.5e7, heatR: 760 });
export const WORLD_R = 14500;
export const BELT = Object.freeze({ inner: 6500, outer: 7500, count: 44 });
export const PLANET_G = 50; // surface gravity; mu = G * R^2
export const PLANET_SPEED = 9; // orbital speed of planets (on rails), units/s
export const SOI_MULT = 5;

// Launch pips and the per-class budget live in hulldata.js (defaultPower, CLASS.pips).
// donorStart: the raise order a new ship starts with, oldest first (10 §3).
export const POWER = deep({
  systems: ['guns', 'engines', 'shields', 'radar'],
  labels: { guns: 'GUNS', engines: 'ENGINES', shields: 'SHIELDS', radar: 'RADAR' },
  maxPer: 4,
  donorStart: ['radar', 'engines', 'shields', 'guns'],
});

// Tunables (10 §13 is the single source of truth, plus the kept v1 key rationSeconds).
export const TUNE = deep({
  aiDmgMul: 0.42, // AI main guns hit softer than the crew's
  aiHeavyMul: 0.35, // AI heavies and area effects
  aiRamMul: 0.45,
  focusShare: { aft: 0.2, even: 0.5, fore: 0.8 },
  focusSlew: 0.4, // fore share moved per second
  bulwarkShare: 0.95,
  armorCap: 0.6,
  stationFracPlayer: 0.1, // fraction of max hull, focused on one station, that knocks it offline
  stationFracAI: 0.14,
  stationRegen: 10, // integrity/s auto-repair
  stationRepair: 38, // extra integrity/s while the engineer repairs (x ship.repairMul)
  stationSafePlayer: 3, // s a station cannot be worn after coming back online
  stationSafeAI: 1.5,
  hullRepair: 6, // hp/s while the engineer repairs the hull (x K)
  hullPerRation: 12, // hull repaired per ration (x K)
  stunSafe: 3,
  stunCapPlayer: 1, jamCapPlayer: 4, bubStageCapPlayer: 2,
  bossStunMul: 0.4, bossJamMul: 0.5, bossBubStageCap: 1,
  burnTick: 0.25, burnRepairMul: 3,
  capturePity: 0.5, captureBelow: 0.4,
  flareHull: 0.5, squishyMul: 0.5,
  cellGuard: 0.9,
  collideMinRel: 60, collideK: 0.05, collideCap: 12,
  crashCap: 40,
  ramBase: 35, ramPerSpeed: 0.1, ramRelCap: 700, ramPierce: 0.75, // TECH.ram reads these
  bonkK: 0.12, // unread until bonk damage lands (10 6.3, a 10 11.1 skip)
  kegCap: 32, mineCap: 48,
  techPriceMul: 1, // scales every tech price (10 8.2)
  rationSeconds: 100, // one ration eaten per this many seconds (v1)
});
