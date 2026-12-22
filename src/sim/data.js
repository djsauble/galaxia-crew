// Static game data: factions, planets, hulls, weapons, upgrades.
// Balance numbers live here so tests/balance.mjs can sweep them.
// v1 tables (ORIGINS, HULLS, WEAPONS, AMMO, UPGRADES, CARGO, names) stay until phase 1 moves them (90 2.8).

export const FACTIONS = {
  men: {
    id: 'men',
    name: 'The Men',
    short: 'Men',
    color: '#4aa8ff',
    dark: '#1d4f8a',
    shield: 'E',
    war: true, planets: ['whiskeron', 'vulpina'], lab: 'whiskeron', yard: 'vulpina',
    motto: 'Smart, flimsy and determined. They want to rule the galaxia because "it is their destiny".',
  },
  plush: {
    id: 'plush',
    name: 'The Plushies',
    short: 'Plushies',
    color: '#ff7ac8',
    dark: '#99306f',
    shield: 'K',
    war: true, planets: ['hopperion', 'bambu'], lab: 'hopperion', yard: 'bambu',
    motto: 'Adorable, hard to resist and mischievous. They want to show everyone the power of cuteness. They may have gone too far.',
  },
  fantasy: {
    id: 'fantasy',
    name: 'The Fantasy',
    short: 'Fantasy',
    color: '#6fe36a',
    dark: '#2c7a32',
    shield: 'K',
    war: true, planets: ['quillhaven', 'grizzelda'], lab: 'quillhaven', yard: 'grizzelda',
    motto: 'A coalition of elves, dwarves and orcs who want the world to be free (and to beat up the power hungry).',
  },
  pirates: {
    id: 'pirates',
    name: 'The Pirates',
    short: 'Pirates',
    color: '#ff5a4a',
    dark: '#7a1f18',
    shield: 'E',
    war: false, planets: ['scallywag'], lab: 'scallywag', yard: 'scallywag',
    motto: 'Gimme gold.',
  },
};

export const WAR_FACTIONS = ['men', 'plush', 'fantasy'];
// v2 id lists, frozen (90 §2). The v1 tables of this file are frozen when phase 1 rewrites them.
export const FACTION_IDS = Object.freeze(['men', 'plush', 'fantasy', 'pirates']); // display order everywhere
export const ROLES = Object.freeze(['helm', 'weapons', 'eng']);
export const STATION_IDS = Object.freeze(['helm', 'engine', 'reactor', 'guns', 'heavy']);
export const LINES = Object.freeze(['gun', 'heavy', 'defense', 'drive']);
export const SUB_CYCLE = Object.freeze([null, 'engine', 'weapons', 'helm', 'reactor']);

export const ORIGINS = {
  adventurers: {
    id: 'adventurers',
    name: 'Adventurers',
    color: '#ffd34d',
    blurb: 'Everybody likes you a little. Start in a nimble Tri-Cannon with 100 gold. Pirates will pester you.',
    hull: 'tricannon',
    slots: ['plasma', 'decoy', null],
    gold: 100,
    rep: { men: 10, plush: 10, fantasy: 10, pirates: -40 },
    start: 'hopperion',
  },
  pirates: {
    id: 'pirates',
    name: 'Pirates',
    color: '#ff5a4a',
    blurb: 'Nobody trusts you (yet). Start in a ramming Destroyer with 250 gold. The law will pester you.',
    hull: 'destroyer',
    slots: ['plasma', 'ram', null, null],
    gold: 250,
    rep: { men: -10, plush: -10, fantasy: -10, pirates: 30 },
    start: 'scallywag',
  },
};

// Orbit radius, starting angle, body radius. Animal decides the 3D look.
export const PLANETS = [
  { id: 'whiskeron', name: 'Whiskeron', animal: 'cat', faction: 'men', orbitR: 2700, ang0: 0.6, radius: 210, color: '#f2a65a', accent: '#fff1d6' },
  { id: 'hopperion', name: 'Hopperion', animal: 'bunny', faction: 'plush', orbitR: 4100, ang0: 2.5, radius: 200, color: '#ffc4e6', accent: '#ffffff' },
  { id: 'grizzelda', name: 'Grizzelda', animal: 'bear', faction: 'fantasy', orbitR: 5500, ang0: 4.4, radius: 240, color: '#b9834f', accent: '#f1d2a5' },
  { id: 'scallywag', name: 'Scallywag Rock', animal: 'raccoon', faction: 'pirates', orbitR: 7000, ang0: 1.3, radius: 170, color: '#8a8f9c', accent: '#30333d' },
  { id: 'vulpina', name: 'Vulpina', animal: 'fox', faction: 'men', orbitR: 8600, ang0: 3.5, radius: 220, color: '#ff8243', accent: '#fff4e8' },
  { id: 'bambu', name: 'Bambu', animal: 'panda', faction: 'plush', orbitR: 10100, ang0: 5.5, radius: 250, color: '#f5f5f5', accent: '#2a2a33' },
  { id: 'quillhaven', name: 'Quillhaven', animal: 'owl', faction: 'fantasy', orbitR: 11600, ang0: 0.1, radius: 230, color: '#a98bd9', accent: '#f6e7b0' },
];

export const SUN = { radius: 420, mu: 2.5e7, heatR: 760 };
export const WORLD_R = 14500;
export const BELT = { inner: 6500, outer: 7500, count: 44 };
export const PLANET_G = 50; // surface gravity; mu = G * R^2
export const PLANET_SPEED = 9; // orbital speed of planets (on rails), units/s
export const SOI_MULT = 5;

// Station positions are in hull-local units (x forward). Mounts are weapon stations.
export const HULLS = {
  tricannon: {
    id: 'tricannon', name: 'Tri-Cannon', playable: true, price: 500,
    desc: 'Quick and round. Plasma fires in a triple spread. No ram.',
    hp: 110, shield: 60, accel: 170, turn: 3.2, vmax: 470, radius: 26, ram: false, triple: true,
    helm: [9, 0], engine: [-19, 0], reactor: [-5, 0],
    mounts: [[23, 0], [17, -11], [17, 11]],
  },
  destroyer: {
    id: 'destroyer', name: 'Destroyer', playable: true, price: 650,
    desc: 'Tough all-rounder with a ram prow and four weapon stations.',
    hp: 150, shield: 70, accel: 150, turn: 2.7, vmax: 440, radius: 32, ram: true,
    helm: [20, 0], engine: [-27, 0], reactor: [-12, 0],
    mounts: [[5, -16], [5, 16], [-11, -19], [-11, 19]],
  },
  dreadnought: {
    id: 'dreadnought', name: 'Dreadnought', playable: true, price: 1500,
    desc: 'A flying castle. Slow, huge, five weapon stations and a ram.',
    hp: 340, shield: 150, accel: 95, turn: 1.5, vmax: 350, radius: 56, ram: true,
    helm: [38, 0], engine: [-50, 0], reactor: [-14, 0],
    mounts: [[26, 0], [6, -24], [6, 24], [-22, -24], [-22, 24]],
  },
  scout: {
    id: 'scout', name: 'Scout', hp: 34, shield: 14, accel: 300, turn: 3.6, vmax: 340, radius: 15,
    helm: [6, 0], engine: [-9, 0], reactor: [-2, 0], mounts: [[10, 0]],
  },
  freighter: {
    id: 'freighter', name: 'Freighter', hp: 120, shield: 20, accel: 60, turn: 0.9, vmax: 120, radius: 38,
    helm: [26, 0], engine: [-30, 0], reactor: [-4, 0], mounts: [[10, 0]],
  },
};

// kind: bolt | beam | missile | ram | decoy.   type: E(nergy) K(inetic) N(ano)
// Shields set to the matching type absorb everything; mismatched shields let half through.
export const WEAPONS = {
  plasma: {
    id: 'plasma', name: 'Plasma Ray', short: 'PLASMA', kind: 'bolt', type: 'E', price: 100,
    dmg: 6, rate: 4, energy: 3, speed: 950, range: 950, color: '#59f0ff',
    vsShield: 1.2, vsHull: 1, stationMul: 1,
    desc: 'Rapid bolts. Cheap on energy and great at popping shields.',
  },
  disint: {
    id: 'disint', name: 'Disintegration Ray', short: 'DISINT', kind: 'beam', type: 'E', price: 260,
    dps: 30, energy: 28, range: 620, color: '#ff4df0',
    vsShield: 0.6, vsHull: 1.6, stationMul: 1,
    desc: 'A hungry beam that melts hulls. Weak against shields.',
  },
  missile: {
    id: 'missile', name: 'Antimatter Missiles', short: 'MISSILE', kind: 'missile', type: 'K', price: 220,
    dmg: 45, rate: 0.7, energy: 6, speed: 560, range: 1900, splash: 90, color: '#ffb02e', ammo: 'missile',
    vsShield: 1, vsHull: 1, stationMul: 1.2,
    desc: 'Homing boom. Uses ammo. Slips past energy shields.',
  },
  nano: {
    id: 'nano', name: 'Nanotech Beam', short: 'NANO', kind: 'beam', type: 'N', price: 240,
    dps: 8, energy: 14, range: 520, color: '#7dff8a', leech: 0.5,
    vsShield: 1, vsHull: 1, stationMul: 5,
    desc: 'Tiny robots! Knocks out enemy stations fast and patches your hull.',
  },
  ram: {
    id: 'ram', name: 'Ram', short: 'RAM', kind: 'ram', type: 'K', price: 150,
    dmg: 55, energy: 25, cooldown: 5, burst: 0.9, color: '#ffffff',
    vsShield: 1, vsHull: 1, stationMul: 1.5,
    desc: 'RAMMING SPEED! A burst of thrust and a very pointy nose. Ram hulls only.',
  },
  decoy: {
    id: 'decoy', name: 'Decoys', short: 'DECOY', kind: 'decoy', type: 'K', price: 120,
    cooldown: 3.5, energy: 4, life: 7, color: '#fff27a', ammo: 'decoy',
    desc: 'A blinking beacon that enemy ships and missiles chase instead of you.',
  },
};

export const AMMO = {
  missile: { name: 'Missile', price: 6, cap: 16 },
  decoy: { name: 'Decoy', price: 4, cap: 10 },
};

export const UPGRADES = {
  hull: { name: 'Hull Plating', desc: '+30% hull', prices: [120, 220, 360] },
  shield: { name: 'Shield Generator', desc: '+30% shields', prices: [120, 220, 360] },
  engine: { name: 'Engine Tuning', desc: '+12% thrust and top speed', prices: [100, 200, 320] },
  reactor: { name: 'Reactor Core', desc: '+1 power pip', prices: [150, 280, 450] },
  cargo: { name: 'Cargo Racks', desc: '+5 rations, +2 energy cells', prices: [80, 160] },
};

export const POWER = {
  systems: ['guns', 'engines', 'shields', 'radar'],
  labels: { guns: 'GUNS', engines: 'ENGINES', shields: 'SHIELDS', radar: 'RADAR' },
  basePips: 6,
  maxPer: 4,
  defaults: { guns: 2, engines: 2, shields: 1, radar: 1 },
  donorStart: ['radar', 'engines', 'shields', 'guns'],
};

// Tunables shared by sim + balance tests.
export const TUNE = {
  aiDmgMul: 0.42, // AI weapons hit softer than the player's
  stationFracPlayer: 0.1, // fraction of max hull, focused on one station, that knocks it offline
  stationFracAI: 0.14,
  stationRegen: 10, // integrity/s auto-repair
  stationRepair: 38, // extra integrity/s while the engineer repairs
  hullRepair: 6, // hp/s while engineer repairs hull (with rations)
  hullPerRation: 12,
  rationSeconds: 100, // one ration eaten per this many seconds
  deathGoldLoss: 0.2,
  questRep: 10,
  questRepPenalty: 6,
  alliedRep: 70,
  hostileRep: -25,
  finalQuests: 6,
  techPriceMul: 1, // v2 (10 8.2): scales every tech price
};

export const CARGO = [
  '400 squeaky toys', 'one suspicious cake', "the Queen's left sock", 'a crate of glitter (DO NOT OPEN)',
  'seven very loud ducks', 'an extremely fragile vase', 'a mountain of bubble wrap', 'emergency marshmallows',
  'a sleepy dragon egg', 'spare whiskers',
];

export const PIRATE_NAMES = ['Captain Grumblebeard', 'One-Sock Sally', 'Baron von Crumbs', 'Dread Pirate Fluffkins', 'Admiral Stinkeye', 'Mad Maggie Marmalade'];

export const NPC_NAMES = {
  men: ['Commander Brisk', 'Dr. Vex', 'Major Tidy', 'Admiral Poise', 'Lt. Ledger'],
  plush: ['Princess Snugglepuff', 'Sir Buttons', 'Captain Squish', 'Lady Fuzzlewump', 'General Boop'],
  fantasy: ['Thorin Ironbelly', 'Elowen Starleaf', 'Grukk the Polite', 'Bramble Oakenshield', 'Sister Moonwhistle'],
  pirates: PIRATE_NAMES,
};
