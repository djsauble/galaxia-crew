// Mission tunables, squads and shared mission lines (30 1.6, 1.9, 1.12, 4.1). Templates live in mtemplates.js
// and mstory.js (encoding notes at the top of mtemplates.js) and are merged into MISSIONS here. Imports only
// those two files.
import { TEMPLATES } from './mtemplates.js';
import { STORY } from './mstory.js';

export const MT = {
  arriveR: 1300, siteRing: 150,
  // extra dmgMul on mission-spawned hostiles, by effective level 1..8. Balance pass (90 9.6): raised where every
  // level read above 70% hull, up to the ceiling of 20 8.4 rule 2 (the raid as flown at most 1.30: L5's 1.19 caps
  // it at 1.09), and no higher at L3 and L4 than keeps LEVEL.dmg x scrap climbing, so a notch of ease (30 1.9)
  // never hits harder. The rest of the scrap comes from squad deltas (30 7.2 step 2)
  scrap: [1, 1, 1.1, 1.05, 1.05, 1.4, 1.35, 2.05],
  // finale boss and escort multipliers by the crew's hull class: hull, shields, damage. A class 1 hull has a third of
  // a class 3's hull and one barrel, so its boss hits softer and regenerates less (AI regen is 3 + 2% of shCap).
  // Balance pass: class 2 0.8 -> 0.85, which holds 20 8.4 rule 3 (1.2 to 1.5) with the flagship's lighter shields
  finaleClass: [0.65, 0.85, 1],
  sparDmg: 0.6, sparYield: 0.25,
  markFloor: 0.15,
  convoyHp: 2.0, wardHp: 2.0,
  hunterSpeed: 0.85, // x player hull base vmax
  quietNoise: 2, quietRing: 0.35, detectSecs: 3, shotNoise: 3, shotNoiseSecs: 2,
  safetyHold: 0.6, markSecs: 8,
  mineDmg: 24, mineTrig: 110, mineBlast: 150, mineFuse: 0.7,
  flareFrac: 0.75, flareR: 2200,
  cloudRadar: 0.5, cloudLock: 700,
  pickupR: 45, boardR: 260, boardRel: 140,
  rockClear: 400,
  junkN: 3, junkDist: 500, junkHull: 0.3, junkLife: 120,
};

// Row k (1..8) of each squad shape. k <= 0 is an empty squad; k > 8 uses row 8.
export const SQUADS = {
  std: [
    ['scout'], ['scout', 'scout'], ['fighter', 'scout'], ['frigate', 'scout'], ['frigate', 'fighter', 'scout'],
    ['frigate', 'frigate', 'scout'], ['frigate', 'frigate', 'fighter', 'scout'], ['frigate', 'frigate', 'frigate', 'fighter', 'scout'],
  ],
  swarm: [
    ['scout'], ['scout', 'scout'], ['scout', 'scout', 'scout'], ['fighter', 'scout', 'scout'], ['fighter', 'fighter', 'scout', 'scout'],
    ['fighter', 'fighter', 'fighter', 'scout', 'scout'], ['fighter', 'fighter', 'fighter', 'fighter', 'scout', 'scout'],
    ['fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'scout', 'scout', 'scout'],
  ],
  guard: [
    ['scout'], ['scout', 'scout'], ['fighter', 'scout'], ['bulwark', 'scout'], ['bulwark', 'fighter', 'scout'],
    ['bulwark', 'frigate', 'scout'], ['bulwark', 'frigate', 'fighter', 'scout'], ['bulwark', 'frigate', 'frigate', 'fighter', 'scout'],
  ],
};

// Stealth guards by level.
export const picket = (L) => (L >= 8 ? ['fighter', 'fighter', 'scout', 'scout']
  : L >= 6 ? ['fighter', 'fighter', 'scout']
    : L >= 4 ? ['fighter', 'scout', 'scout']
      : ['scout', 'scout', 'scout']);

// The 23 non-story templates and the 12 story chapters, ids unique (90 2.6). A non-story template that the bot
// cannot complete ships with weight 0 and a TODO here (90 10.3); none does today.
export const MISSIONS = { ...TEMPLATES, ...STORY };

export const HELLO = { men: 'Assignment form 12-B:', plush: 'Pretty please with sprinkles:', fantasy: 'A quest, brave ones!', pirates: 'Got a job for ye.' };

// The finale's boss greeting, by story enemy, said when a stage with `bossHello` starts (30 4.1). The Pirates
// are a story enemy only through side-switching (STRETCH, 30 §9).
export const BOSS_HELLO = {
  men: '{E} Flagship: "You are not on today\'s schedule. Prepare to be rescheduled."',
  plush: '{E} Flagship: "Awww, you came to play! We brought ALL the bubbles!"',
  fantasy: '{E} Flagship: "A worthy foe at last! The bards are already taking notes!"',
  pirates: '{E} Flagship: "Oi! That is OUR gold now. Finders keepers!"',
};

export const FAIL_LINES = {
  convoy: 'We lost the convoy. Another one is loading up. Head back to the marker.',
  ward: 'We could not hold it. They are patching it up. Head back and try again.',
  popped: 'You were supposed to STOP it, not pop it. Good news: here comes another one.',
  escaped: 'It got away! Word is it has circled back. Have another go.',
  short: 'Not enough left to grab. A fresh batch is on its way.',
  late: 'Too slow! The clock has been wound back. Again!',
};

export const EASE_LINES = [
  'Word is the enemy got cocky and sent a ship home. Try again!',
  'The other side is still celebrating. They will be sloppy this time.',
  'Take two! Fewer baddies, same brave crew.',
];

// The leader's thank-you when a hail delivery stage has no `done` beat of its own (30 1.6).
export const DONE_LINE = 'Delivered! Thank you kindly.';

export const OBJ_TIPS = {
  'obj:gates': { role: 'helm', text: 'HELM: fly through the numbered rings, in order.' },
  'obj:destroy': { role: 'weapons', text: 'WEAPONS: the yellow brackets are your targets.' },
  'obj:scan': { role: 'eng', text: 'ENGINEER: scans need RADAR 2 or more. More power is faster.' },
  'obj:escort': { role: 'all', text: 'Stay near the convoy. If you wander off, they stop and wait.' },
  'obj:defend': { role: 'all', text: 'Enemies come in waves. Stay close to what you are guarding.' },
  'obj:collect': { role: 'helm', text: 'HELM: just fly over a pickup to scoop it up.' },
  'obj:deliver': { role: 'helm', text: 'HELM: fly to the planet, then press {hail} when close.' },
  'obj:disable': { role: 'weapons', text: 'WEAPONS: shoot the part it names, then STOP. Do not pop it!' },
  'obj:evade': { role: 'eng', text: 'ENGINEER: press {focusAft} for AFT, then power to ENGINES!' },
  'obj:stealth': { role: 'eng', text: 'ENGINEER: run quiet! 2 pips or fewer in GUNS + ENGINES.' },
  'obj:stealth:w': { role: 'weapons', text: 'WEAPONS: hold fire! Point at a guard to mark it for Helm.' },
  'obj:survive': { role: 'eng', text: 'ENGINEER: hang in there! Keep those stations repaired.' },
};

// Static tables are frozen, nested rows too (90 §2); the templates froze themselves.
const deep = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deep(v); return Object.freeze(o); };
for (const t of [MT, SQUADS, MISSIONS, HELLO, BOSS_HELLO, FAIL_LINES, EASE_LINES, OBJ_TIPS]) deep(t);
