// Player hulls and hull classes (20 1.1 to 1.5): stats, prices, perks and shipyard text. Part positions are
// derived from anchors.js at load and ride on each record read-only.
import { ANCHORS, stationsOf } from './anchors.js';

export const CLASS = { K: [1, 2, 4], gunMul: [1, 1.25, 1.5], pips: [6, 7, 8], levelCap: [5, 7, 8], bankMax: [0.6, 0.42, 0.22] };

const PERK = {
  fan: ['Triple Spread', 'Triple Spread: three cannons; stock plasma fires all three at once.'],
  keepers: ['Finders Keepers', 'Finders Keepers: one kill in three drops free supplies.'],
  computer: ['Clever Computer', 'Clever Computer: RADAR acts one pip stronger.'],
  squishy: ['Squishy', 'Squishy: bumps, crashes and rams hurt half as much.'],
  feast: ['Feast Hall', 'Feast Hall: rations last twice as long.'],
};
const GATE = ['NEUTRAL', 'FRIENDLY', 'ALLIED'];

const hull = (id, name, cls, faction, price, hp, shield, armor, accel, turn, vmax, radius, perk, bias, desc, soldAt) => ({
  id, name, cls, faction, playable: true, price, gate: GATE[cls - 1],
  hp, shield, armor, accel, turn, vmax, radius, pips: CLASS.pips[cls - 1], gunMul: CLASS.gunMul[cls - 1],
  perk, perkName: PERK[perk][0], perkLine: PERK[perk][1], fan: perk === 'fan', bias, desc, soldAt, K: CLASS.K[cls - 1],
});

export const HULLS = {
  tricannon: hull('tricannon', 'Tri-Cannon', 1, null, 300, 110, 60, 0, 170, 3.2, 470, 26, 'fan', 'Quick and cheerful',
    'Quick, round and cheerful. Its plasma comes out in threes, which is two more than most.', ['vulpina', 'bambu', 'grizzelda']),
  rustbucket: hull('rustbucket', 'Rustbucket', 1, 'pirates', 250, 130, 50, 0.05, 155, 2.9, 450, 28, 'keepers', 'Tougher than it looks',
    'Held together with rivets, tape and stubbornness. Tougher than it looks. It has to be.', ['scallywag']),
  men2: hull('men2', 'Lancer', 2, 'men', 650, 240, 180, 0.05, 160, 2.8, 450, 36, 'computer', 'Shields and brains',
    'Sleek, clever and a bit delicate. Enormous shields, a computer that reads radar for you, and a hull like a biscuit.', ['vulpina']),
  plush2: hull('plush2', 'Snugglecraft', 2, 'plush', 650, 300, 120, 0.05, 150, 3.0, 430, 36, 'squishy', 'Big, soft, twirly',
    'A big squishy cuddle with engines. Turns on a button and bounces off things that would dent anyone else.', ['bambu']),
  fantasy2: hull('fantasy2', 'Longship', 2, 'fantasy', 650, 270, 110, 0.15, 165, 2.5, 440, 36, 'feast', 'Armor and appetite',
    'Dwarf-forged oak and iron. Shots bounce off. So do most other things. Comes with its own feast hall.', ['grizzelda']),
  pirates2: hull('pirates2', 'Marauder', 2, 'pirates', 650, 250, 135, 0.10, 175, 2.8, 480, 36, 'keepers', 'Fast and grabby',
    'Fast, mean and suspiciously cheap for what it is. Shakes loose change out of everything it pops.', ['scallywag']),
  men3: hull('men3', 'Destiny', 3, 'men', 1500, 640, 540, 0.05, 130, 2.1, 410, 58, 'computer', 'A fortress of shields',
    'The Men\'s finest: a flying fortress of shields with a reactor that does sums for fun. It is, they say, your destiny.', ['vulpina']),
  plush3: hull('plush3', 'Big Hug', 3, 'plush', 1500, 850, 340, 0.05, 120, 2.3, 390, 58, 'squishy', 'The biggest, softest',
    'The biggest, softest ship in the galaxia. Nobody has ever wriggled out of a Big Hug.', ['bambu']),
  fantasy3: hull('fantasy3', 'Mountain King', 3, 'fantasy', 1500, 760, 320, 0.18, 135, 1.9, 400, 58, 'feast', 'A mountain with engines',
    'A mountain with engines. The dwarves hollowed it out, the elves polished it, the orcs added the horns.', ['grizzelda']),
  pirates3: hull('pirates3', 'Kraken', 3, 'pirates', 1500, 720, 380, 0.12, 140, 2.1, 430, 58, 'keepers', 'All arms, all teeth',
    'All arms, all teeth, all yours. Gimme gold? Gimme EVERYTHING.', ['scallywag']),
};

// Part positions in hull-local sim units (x forward, y starboard), scaled from the art anchors (20 1.5).
// Cached and deep-frozen: every ship of a model shares the result, so a ship copies station lx, ly into its own
// station records when it is built (20 1.5) and nothing writes here (a stray write throws in module code).
const PARTS = new Map();
const frozen = (a) => Object.freeze(a.map((v) => Object.freeze(v)));
export function partsOf(modelId, radius) {
  const key = `${modelId}|${radius}`;
  let p = PARTS.get(key);
  if (p) return p;
  const A = ANCHORS[modelId];
  if (!A) throw new Error(`partsOf: no ANCHORS entry for model '${modelId}'`);
  const s = radius / A.R0;
  const xy = (v) => Object.freeze([v[0] * s, v[2] * s]);
  const st = stationsOf(modelId);
  p = Object.freeze({
    stations: frozen(Object.keys(st).map((id) => ({ id, lx: st[id][0] * s, ly: st[id][1] * s }))),
    gunMounts: frozen(A.guns.map(xy)),
    heavyMount: A.heavy ? xy(A.heavy) : null,
    sternMount: A.stern ? xy(A.stern) : Object.freeze([-radius, 0]),
    fanMounts: A.fan ? frozen([xy(A.fan[0]), xy(A.guns[0]), xy(A.fan[1])]) : null,
  });
  PARTS.set(key, p);
  return p;
}

// The derived part fields ride on each hull record as read-only fields (90 2.3, 20 1.5), attached once here
// from the leaf data file anchors.js. Every table in this file is frozen (90 §2).
for (const h of Object.values(HULLS)) Object.freeze(Object.assign(h, partsOf(h.id, h.radius)));
Object.freeze(HULLS);
Object.freeze(CLASS);
for (const k of Object.keys(CLASS)) Object.freeze(CLASS[k]);

// Launch power: 6 pips guns 2, engines 2, shields 1, radar 1; the 7th to shields, the 8th to guns, more to shields then guns.
export function defaultPower(pips) {
  const p = { guns: 2, engines: 2, shields: 1, radar: 1 };
  let left = pips - 6;
  if (left > 0) { p.shields++; left--; }
  if (left > 0) { p.guns++; left--; }
  while (left > 0 && (p.shields < 4 || p.guns < 4)) { if (p.shields < 4) p.shields++; else p.guns++; left--; }
  return p;
}
