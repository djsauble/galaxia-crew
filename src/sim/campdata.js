// Campaign numbers and tables (40 §0.1, §1, §9; 90 2.7). The v1 campaign still reads its own tables
// from data.js; phase 1 switches it over to these.

export const ORIGINS = {
  adventurers: {
    id: 'adventurers', name: 'Adventurers', color: '#ffd34d', livery: 'adv',
    blurb: 'Everybody likes you a little. Start in a nimble Tri-Cannon with 100 gold and a clean record. Pirates will pester you.',
    hull: 'tricannon', tech: {},
    gold: 100, rep: { men: 10, plush: 10, fantasy: 10, pirates: -40 }, start: 'hopperion',
  },
  pirates: {
    id: 'pirates', name: 'Pirates', color: '#ff5a4a', livery: 'pirates',
    blurb: 'Nobody trusts you (yet). Start in a patched-up Rustbucket with Getaway Boosters and 250 gold. The law will pester you.',
    hull: 'rustbucket', tech: { drive: { id: 'boosters', mk: 1, paid: 0 } },
    gold: 250, rep: { men: -10, plush: -10, fantasy: -10, pirates: 30 }, start: 'scallywag',
  },
};

export const TIERS = ['HOSTILE', 'WARY', 'NEUTRAL', 'FRIENDLY', 'ALLIED'];

export const REP = {
  hostile: -25, neutral: 0, friendly: 30,
  trusted: 50, trustedMissions: 4,
  capFree: 60,
  capPledged: 45,
  mission: 10, bonus: 3,
  victim: -6, victimPirates: -4,
  deliverTo: 3,
  abandon: -3,
  storyEnemy: -10,
  kill: -1, killFloor: -40,
  provoke: -6, provokeRival: -10,
  pledgeHit: -15, pledgedGainMul: 0.5,
  fine: 100, fineRival: 150, fineSetsTo: -17,
};

export const PRICE_TIER = { WARY: 1.25, NEUTRAL: 1, FRIENDLY: 0.9, ALLIED: 0.8, HERO: 0.7 };
export const STORE = { ration: 5, cell: 15, ordnance: 6, ordnanceDock: 4, repairPerClass: 50 };
export const TOW = { rate: 0.2, cap: 150, pledgedRate: 0.1, pledgedCap: 75 };
export const REFIT = { refund: 0.5, forgeRefund: 0.8 };
export const STORY_GAP = [0, 2, 2];
export const TIP = { gap: 8, live: 12 };

export const NPC_NAMES = {
  men: ['Commander Brisk', 'Major Tidy', 'Lt. Ledger', 'Inspector Crisp'],
  plush: ['Sir Buttons', 'Captain Squish', 'Lady Fuzzlewump', 'Corporal Pompom'],
  fantasy: ['Hilda Hammertoe', 'Bramble Acornshield', 'Sister Moonwhistle', 'Old Mossbeard'],
  pirates: ['Captain Grumblebeard', 'Baron von Crumbs', 'Captain Fluffkins the Fearsome', 'Admiral Stinkeye', 'Mad Maggie Marmalade'],
};
export const PIRATE_NAMES = NPC_NAMES.pirates;

export const CARGO = [
  '400 squeaky toys', 'one suspicious cake', "the Queen's left sock", 'a crate of glitter (DO NOT OPEN)',
  'seven very loud ducks', 'an extremely fragile vase', 'a mountain of bubble wrap', 'emergency marshmallows',
  'a sleepy dragon egg', 'spare whiskers',
];

export const ENC_SQUADS = [['scout'], ['scout', 'scout'], ['fighter', 'scout'], ['fighter', 'fighter'], ['frigate', 'scout'], ['frigate', 'fighter']];

// Filled in phase 1 (40 2.5 and 4.1).
export const PATROL_ROWS = { lab: [], yard: [], port: [] };
export const PLANET_INFO = {};

// Static tables are frozen (90 §2).
for (const t of [ORIGINS, TIERS, REP, PRICE_TIER, STORE, TOW, REFIT, STORY_GAP, TIP, NPC_NAMES, PIRATE_NAMES, CARGO, ENC_SQUADS, PATROL_ROWS, PLANET_INFO]) Object.freeze(t);
