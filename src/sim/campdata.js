// Campaign numbers and tables (40 §0.1, §1, 2.5, 4.1, 4.2, §9; 90 2.7), plus the few pure helpers that
// both campaign.js and save.js need (save.js may not import campaign.js). Data file: imports only data.
import { WAR_FACTIONS } from './data.js';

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
export const LIVERIES = ['adv', 'pirates', 'men', 'plush', 'fantasy'];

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

// Random extras only: no planet leader and no story character (40 0.1).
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

// Encounter squads by encounter level 1..6 (40 §6).
export const ENC_SQUADS = [['scout'], ['scout', 'scout'], ['fighter', 'scout'], ['fighter', 'fighter'], ['frigate', 'scout'], ['frigate', 'fighter']];

// Standing patrols by planet role, one row per level band: levels 1-3, 4-6, 7-8 (40 2.5).
// Ally planets add one fighter on top.
export const PATROL_ROWS = {
  lab: [['scout', 'scout'], ['fighter', 'scout'], ['fighter', 'fighter']],
  yard: [['scout', 'scout'], ['fighter', 'scout'], ['frigate', 'bulwark']],
  port: [['scout', 'scout'], ['fighter', 'scout'], ['frigate', 'fighter']],
};

// What each planet does (40 4.1) and its price bias (40 4.2; a missing key is 1).
const info = (role, roleName, name, title, v, service, servicePrice, rationName, bias, hulls = []) => ({
  role, roleName, leader: { name, title, v },
  tech: role === 'yard' ? 'basic' : 'full', yard: role !== 'lab', hulls, service, servicePrice, rationName, bias,
});
export const PLANET_INFO = {
  whiskeron: info('lab', 'The Whiskeron Institute', 'Dr. Vex', 'Director of Very Serious Science', 0, 'overclock', 60, 'Nutrient paste',
    { repair: 1.0, rations: 1.4, cells: 0.6, ordnance: 1.0, tech: 0.9 }),
  vulpina: info('yard', 'Vulpina Fleet Yards', 'Admiral Poise', 'Keeper of the Schedule', 2, 'insurance', 40, 'Regulation lunch',
    { repair: 0.8, rations: 1.2, cells: 0.8, ordnance: 1.0, tech: 1.0, hull: 1.0 }, ['tricannon', 'men2', 'men3']),
  hopperion: info('lab', 'The Royal Toy Workshop', 'Princess Snugglepuff', 'Ruler of All That Is Soft', 0, 'glitter', 10, 'Cupcakes',
    { repair: 1.0, rations: 0.6, cells: 1.0, ordnance: 1.3, tech: 0.9 }),
  bambu: info('yard', 'The Bambu Stuffing Yards', 'General Boop', 'Supreme Commander of Naps', 1, 'buffet', 20, 'Bamboo buns',
    { repair: 0.8, rations: 0.8, cells: 1.2, ordnance: 1.2, tech: 1.0, hull: 1.0 }, ['tricannon', 'plush2', 'plush3']),
  grizzelda: info('yard', 'The Great Forge', 'Brunna Ironbelly', 'Forgemaster', 1, 'reforge', 0, 'Stew',
    { repair: 0.5, rations: 1.0, cells: 1.3, ordnance: 0.8, tech: 1.0, hull: 1.0 }, ['tricannon', 'fantasy2', 'fantasy3']),
  quillhaven: info('lab', 'The Owlery', 'Elowen Starleaf', 'Keeper of the Great Book', 0, 'oracle', 15, 'Seed cake',
    { repair: 1.2, rations: 1.0, cells: 0.8, ordnance: 1.2, tech: 0.9 }),
  scallywag: info('port', 'The Rock Bazaar', 'One-Sock Sally', 'Queen of the Rock', 1, 'papers', 120, 'Mystery jerky',
    { repair: 1.3, rations: 1.2, cells: 1.2, ordnance: 0.6, tech: 1.1, hull: 1.1 }, ['rustbucket', 'pirates2', 'pirates3']),
};

// ---------------------------------------------------------------- pure helpers (campaign.js re-exports the contract names)

// The tier a reputation number shows (40 2.1). ALLIED is never a number: it is c.ally (campaign tierOf).
export function tierOfRep(r) {
  if (r < REP.hostile) return 'HOSTILE';
  if (r < REP.neutral) return 'WARY';
  if (r < REP.friendly) return 'NEUTRAL';
  return 'FRIENDLY';
}

// The rivals of an ally (40 3.2): the other two war factions, or all three for a pirate ally.
const RIVALS = { men: ['plush', 'fantasy'], plush: ['men', 'fantasy'], fantasy: ['men', 'plush'], pirates: WAR_FACTIONS.slice() };
export const rivalsOf = (f) => RIVALS[f] || [];

// The rival with the lowest reputation; ties in the order men, plush, fantasy (40 3.2).
export function storyEnemyOf(c) {
  let best = null;
  for (const r of rivalsOf(c.ally)) if (best === null || c.rep[r] < c.rep[best]) best = r;
  return best;
}

// Patrol row for a planet role at a mission level (40 2.5).
export const patrolRow = (role, L) => PATROL_ROWS[role][L >= 7 ? 2 : L >= 4 ? 1 : 0];

// A brand new crew in the v2 save shape (40 10.2). campaign.newCampaign returns exactly this.
export function blankCampaign(originId) {
  const o = ORIGINS[originId];
  const tech = { gun: null, heavy: null, defense: null, drive: null };
  for (const line of Object.keys(o.tech)) tech[line] = { ...o.tech[line] };
  const zero = () => ({ men: 0, plush: 0, fantasy: 0, pirates: 0 });
  return {
    v: 2, origin: o.id, gold: o.gold, rep: { ...o.rep },
    ally: null, homePort: null, pledgeT: null, exAlly: null, livery: o.livery,
    hull: o.hull, ships: { [o.hull]: { tech, hp: 1, paid: 0 } },
    rations: 8, cells: 2, ordnance: 0, rationT: 0, repairBank: 0,
    lastPlanet: o.start,
    missionsDone: 0, rank: 1, doneBy: zero(), doneSince: zero(),
    mission: null, missionBag: { mlog: [], mdone: {} }, mid: 1,
    story: { chapter: 0, sideSince: 0, enemy: null, rs: null, dockAng: 0 },
    won: null,
    perk: { stuffing: 0, wingName: null, wingDown: false },
    boost: { overclock: 0, fed: 0, glitter: 0, insured: 0 },
    time: 0, kills: 0, deaths: 0,
    encT: 45, encSeen: 0, lastEnc: null, encCount: {},
    tips: {}, flags: {},
    visits: {}, visitsTotal: 0, chat: {},
    // exploring (91 §5; wilds.js, planetevents.js): done site → missions done when it was explored, + 1; known sites from
    // rumours; seen worlds; relics owned; lead: the site the last rumour is about; evAt: visitsTotal at the last planet
    // event, evSeen: how often each has come up; deal: { planet, pct } until the crew launches
    wild: { done: {}, known: {}, seen: {}, relics: {}, lead: null, evAt: 0, evSeen: {}, deal: null },
    stats: { goldEarned: 0, goldSpent: 0, tows: 0, v1Refund: 0 },
    // runtime only, never saved
    offers: {},
  };
}

// Static tables are frozen, nested rows too (90 §2).
const deepFreeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v); return Object.freeze(o); };
for (const t of [ORIGINS, TIERS, LIVERIES, REP, PRICE_TIER, STORE, TOW, REFIT, STORY_GAP, TIP, NPC_NAMES, CARGO, ENC_SQUADS, PATROL_ROWS, PLANET_INFO, RIVALS]) deepFreeze(t);
