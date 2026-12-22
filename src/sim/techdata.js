// The tech grid: four lines by four factions, three marks each (10 §4, §5, 8.1, 10.4).
// Phase 0 has the grid, prices and shares; TECH holds headers only until phase 1 writes the full entries.
import { TUNE } from './data.js';

export { LINES } from './data.js';

export const TECH_GRID = {
  gun: { men: 'disint', plush: 'bubble', fantasy: 'storm', pirates: 'scrap' },
  heavy: { men: 'singularity', plush: 'swarm', fantasy: 'dragonfire', pirates: 'kegs' },
  defense: { men: 'aegis', plush: 'nanostitch', fantasy: 'plate', pirates: 'smoke' },
  drive: { men: 'blink', plush: 'springy', fantasy: 'ram', pirates: 'boosters' },
};
export const TECH_PRICE = { gun: [140, 85, 140], heavy: [130, 80, 130], defense: [120, 70, 120], drive: [120, 70, 120] };
export const CLASS_PRICE = [1, 1.5, 2];
export const ORDNANCE = { cap: [8, 12, 16] };
export const FOCUS_SHARE = { aft: 0.2, even: 0.5, fore: 0.8 };

export const techPrice = (line, mk, cls) => Math.round(TECH_PRICE[line][mk - 1] * CLASS_PRICE[cls - 1] * TUNE.techPriceMul / 5) * 5;
export const ordnanceCap = (cls) => ORDNANCE.cap[cls - 1];

const t = (id, line, faction, kind, name) => ({ id, line, faction, kind, name, mk: [{}, {}, {}], ai: {} });
export const TECH = {
  plasma: { id: 'plasma', line: 'gun', faction: null, kind: 'bolt', name: 'Plasma Repeater', mk: [{}], ai: {}, perk: null },
  disint: t('disint', 'gun', 'men', 'beam', 'Disintegration Ray'),
  bubble: t('bubble', 'gun', 'plush', 'bubble', 'Bubble Blaster'),
  storm: t('storm', 'gun', 'fantasy', 'chain', 'Stormcaller'),
  scrap: t('scrap', 'gun', 'pirates', 'pellets', 'Scrap Cannon'),
  singularity: t('singularity', 'heavy', 'men', 'torpedo', 'Singularity Torpedo'),
  swarm: t('swarm', 'heavy', 'plush', 'rockets', 'Cuddle Swarm'),
  dragonfire: t('dragonfire', 'heavy', 'fantasy', 'flame', 'Dragonfire'),
  kegs: t('kegs', 'heavy', 'pirates', 'kegs', 'Powder Kegs'),
  aegis: t('aegis', 'defense', 'men', 'defense', 'Aegis Lattice'),
  nanostitch: t('nanostitch', 'defense', 'plush', 'defense', 'Nano-Stitch'),
  plate: t('plate', 'defense', 'fantasy', 'defense', 'Dwarven Plate'),
  smoke: t('smoke', 'defense', 'pirates', 'defense', 'Smoke & Mirrors'),
  blink: t('blink', 'drive', 'men', 'drive', 'Blink Drive'),
  springy: t('springy', 'drive', 'plush', 'drive', 'Springy Thrusters'),
  ram: t('ram', 'drive', 'fantasy', 'drive', 'Ram Prow'),
  boosters: t('boosters', 'drive', 'pirates', 'drive', 'Getaway Boosters'),
};

// Fixed fields merged with one mark's numbers (plasma has one mark).
export function techMk(id, mk) {
  const e = TECH[id];
  if (!e) return null;
  return { ...e, ...(e.mk[mk - 1] || e.mk[0]) };
}

export const COMBAT_LINES = {};

// Static tables are frozen (90 §2).
for (const t of [TECH_GRID, TECH_PRICE, CLASS_PRICE, ORDNANCE, FOCUS_SHARE, TECH, COMBAT_LINES]) Object.freeze(t);
