// The 12 story chapters, three per faction, the third being the final battle (30 §4). Pure data, no imports.
// Same forms as mtemplates.js (see its header). Story fields (90 2.6, D20): story 1..3, levelMin (chapter 1: 4,
// else 5), easeFloor (finales 3, else 2), finale (chapter 3: no MT.scrap; MT.finaleClass on the boss, its escorts
// and enemy reinforcements). `faction` is the ally that offers it; `target: 'enemy'` is the story enemy.
// `bossHello` marks the stage whose start also says BOSS_HELLO[m.target] (missiondata.js). The sleeping flagships'
// shots are STRETCH (90 11.1) and are left out.
// Balance pass (90 9.6, 30 7.2 step 2): st_plush_2's squads one step up, st_fan_2's one step down (a kid crew in a
// class 1 hull won its first try 25% of the time), one Fun Police thief a wave in st_plush_1, and tougher lads in
// st_pir_3. The finale core is untouched; the boss itself is fleetdata.js's flagship row and MT.finaleClass.
// Balance round II (D42): the finales are v1's fight again in every hull class (see FINALE_BOSS and FIN below); the
// escorts are std(L) (frigate, fighter, scout at level 5, as v1, more at 7 and 8, fewer on a retry); st_men_3's
// flagship calls its escorts back at half hull. Chapters 1 and 2 met MT.scrap's rise with squads one step up in
// st_plush_1's ambushes, st_fan_1's and st_pir_2's squads and st_plush_2's lap reinforcements, a sturdier Big Brain
// (x4) in st_men_2, and st_fan_2's keep and turrets at x0.35 (the kid lost the class 1 chapter to them).

// One chapter's shared fields: chapter n of faction f (30 4.1 table).
const chapter = (f, n) => ({
  pool: 'story', faction: f, planet: null, givers: null, lv: [1, 8], heat: 3, minTier: 'ALLIED', weight: 1,
  target: 'enemy', repGiver: 1, repTarget: 1,
  story: n, levelMin: n === 1 ? 4 : 5, easeFloor: n === 3 ? 3 : 2, finale: n === 3,
  gold: [150, 200, 400][n - 1], bonusGold: [50, 60, 0][n - 1], noWarp: null,
});

// The dock: the enemy flagship's home for the whole chain, 1900 out from c.story.rs (30 4.1).
const K = { site: 'rs', r: [1900, 1900], prefer: 'dock' };

// The v1 final, kept as the core of every chapter 3 (30 4.1). ESCORTS and ALLY_CAST are spawn-list forms (ESCORTS
// is std(L): v1's frigate, fighter, scout at level 5; ALLY_CAST a literal squad); ALLIES is the form an `allies`
// complication takes (types), placed 300 on the near side.
const BOSS = { ship: 'flagship', faction: 'target', team: 'E', tag: 'boss', at: 'K', mode: 'guard', home: 'K', homeR: 300, name: '{E} Flagship' };
const ESCORTS = { squad: ['std', 0], faction: 'target', team: 'E', tag: 'obj', at: 'K', off: 500, mode: 'guard', home: 'K' };
const ALLY = { faction: 'giver', team: 'P', tag: 'ally', lv: 1, dmgMul: 1.3, hpMul: 1.5 };
const ALLIES = { ...ALLY, types: ['frigate', 'fighter', 'fighter', 'scout'] };
const ALLY_CAST = { ...ALLY, squad: ['frigate', 'fighter', 'fighter', 'scout'], at: 'K', off: -300, mode: 'guard', home: 'K', homeR: 600 };
const HUGGERS = ['fighter', 'fighter', 'fighter', 'scout', 'scout', 'scout']; // the Plushie finale's allies: more bodies

// The finale's helping hand (D42, 30 1.9). A finale spawns at the effective level max(3, level - ease), and
// LEVEL.dmg barely moves between levels 3 and 5, so a retried class 1 finale used to be the same fight. The boss has
// its own ladder by effective level instead, [level, damage, hull, shields] on top of MT.finaleClass, one spec per
// level gated by minL / maxL: each notch of ease takes about a quarter off its damage (with LEVEL.dmg, x1.33 a
// level), and its hull and shields (with LEVEL.hp) never grow on a retry. Shields climb slower than LEVEL.hp from
// level 6, since MT.finaleClass multiplies them too and a boss regrows 3 + 2% of them a second.
export const FINALE_BOSS = [[3, 0.6, 0.8, 0.8], [4, 0.76, 0.9, 0.9], [5, 1, 1, 1], [6, 1.21, 1, 0.87], [7, 1.52, 1, 0.8], [8, 1.52, 1, 0.6]];
// Each finale's own boss on top: a damage factor (one, or by level) and a hull factor by effective level 3..8 (its
// twist makes it easier or harder than the core, and not the same way in every hull class). Damage x LEVEL.dmg and
// hull x LEVEL.hp never fall with the level (tests/ladder.test.mjs).
const FIN = {
  // levels 3 and 4 are a class 1 crew's retries: x1.2 (was 1.35) took the kid's by-the-third from 67% to 100%;
  // level 8 x1.8 (was 1.7) brought the ok crew's class 3 first try from 83% to 67%
  men: { dmg: [1.2, 1.2, 1.25, 1.5, 1.5, 1.8], hp: [1.15, 1.15, 1.15, 1.3, 1.3, 2.5] },
  // level 7 x1.06 (was 1): the kid crew won its class 2 first try 58%, now 42%
  plush: { dmg: [1, 1, 1, 1, 1.06, 1], hp: [0.7, 0.7, 0.7, 0.95, 0.95, 1] },
  // level 6 is a class 3 crew's third try: x0.91 (was 0.95) took the kid's by-the-third from 58% to 75%
  fantasy: { dmg: [1, 1, 1.2, 0.91, 1.05, 0.95], hp: [1.3, 1.3, 1.3, 1.13, 1.03, 0.78] },
  // levels 7 and 8 hit 10% softer: the ok crew won its class 2 and 3 first try 50% (12 seeds; now 58% and 67%)
  pirates: { dmg: [1, 1, 1, 1, 0.9, 0.9], hp: [0.6, 0.6, 0.6, 1, 1, 0.75] },
};
const r2 = (x) => Math.round(100 * x) / 100;
const at = (v, i) => (Array.isArray(v) ? v[i] : v);
const boss = (o, f) => FINALE_BOSS.map(([L, dmg, hp, sh], i) => ({
  ...BOSS, ...o, ...(i ? { minL: L } : {}), ...(i < FINALE_BOSS.length - 1 ? { maxL: L } : {}),
  dmgMul: r2(dmg * at(FIN[f].dmg, i)), hpMul: r2(hp * FIN[f].hp[i] * (o.hpMul ?? 1)), shieldMul: r2(sh * (o.shieldMul ?? 1)),
}));

export const STORY = deep({
  // ---------------------------------------------------------------- 4.2 the Men: "The Destiny Protocol"

  st_men_1: {
    ...chapter('men', 1), id: 'st_men_1', shine: ['eng', 'helm'], main: 'stealth',
    title: 'Step One: Measure Everything',
    brief: 'The Destiny Protocol has three steps. Step One: measure the {E} flagship. It is parked at its dock near {Es}, fast asleep. Sneak in quietly, scan it nose to tail, and leave before it wakes up cranky. Quiet means 2 pips or fewer in GUNS + ENGINES.',
    vars: {
      K,
      N: { rel: 'K', d: 380, dir: 'tangent' },
      T: { rel: 'K', d: -380, dir: 'tangent' },
      X: { rel: 'K', d: 3000, dir: 'out' },
    },
    stages: [{
      id: 'sneak', obj: 'stealth', at: 'N', arriveR: 2600,
      p: { r: 220 },
      spawn: [{ ship: 'flagship', faction: 'target', team: 'N', tag: 'sleeper', at: 'K', face: 'tangent', asleep: true, name: '{E} Flagship' }],
      comps: [{
        type: 'sentries',
        ships: [
          // turrets 450 out and in (589 from the nose and the tail), two fighters at 1000, two scouts at 1400 the other way
          { struct: 'turret', faction: 'target', tag: 'sentry', at: 'K', offsets: [[450, 0], [-450, 0]], sentry: { sensorR: 650 } },
          { ship: 'fighter', n: 2, faction: 'target', tag: 'sentry', at: 'K', circle: 1000, dir: 1, speed: 80, sentry: { sensorR: 600 } },
          { ship: 'scout', n: 2, faction: 'target', tag: 'sentry', at: 'K', circle: 1400, dir: -1, speed: 80, sentry: { sensorR: 550 } },
        ],
        alarm: { type: 'reinforce', squad: ['std', -2], faction: 'target' },
      }],
      hud: 'Sneak up to the sleeping flagship',
      say: {
        start: 'Dr. Vex: "There it is. Enormous. Asleep. Please keep it that way."',
        alarm: 'They have seen us! Measure faster!',
        done: 'At the nose. Begin measuring. For science, and for destiny.',
      },
    }, {
      id: 'measure', obj: 'scan', at: 'N', arriveR: 0, carry: true,
      p: { pts: ['N', 'T'], order: true, r: 260, secs: 8, sys: 'radar', min: 2, label: 'MEASURING' },
      hud: 'Scan it: nose, then tail', countLabel: 'scans',
      say: { point1: 'Nose measured: 40% bigger than regulation. Now the tail.' },
    }, {
      id: 'tiptoe', obj: 'evade', at: 'X', arriveR: 0, carry: true,
      p: { mode: 'reach', r: 400 },
      comps: [
        { type: 'forceAlarm', when: { on: 'start' } }, // quiet: the start line says it
        { type: 'reinforce', when: { on: 'start' }, squad: ['swarm', -2], faction: 'target', hunter: true },
      ],
      hud: 'It is waking up. Tiptoe. FAST.',
      say: {
        start: 'Dr. Vex: "It yawned. It YAWNED. Leave. Leave now!"',
        done: 'Dr. Vex: "Wonderful numbers. Terrible, wonderful numbers. Step One: complete."',
      },
    }],
    bonus: { kind: 'unseen', until: 'tiptoe', text: 'Not spotted before it wakes' },
  },

  // Always starts at Whiskeron, whichever Men planet offers it.
  st_men_2: {
    ...chapter('men', 2), id: 'st_men_2', shine: ['eng', 'weapons'], main: 'escort',
    title: 'Step Two: Charge the Lens',
    brief: 'Step Two: the research ship Big Brain must charge the Destiny Lens with fresh sunlight. Escort it from Whiskeron down to the sun, then guard it through three solar sneezes. Point your strong shield at the sun each time. Big Brain did not pack a hat.',
    vars: {
      R1: { orbit: 'whiskeron', alt: 500 },
      S: { sun: 1500, ang: 'toward:whiskeron' },
    },
    stages: [{
      id: 'descent', obj: 'escort', at: 'R1', arriveR: 900,
      p: { tag: 'convoy', route: ['S'], speed: 80, slow: 35, need: 1, stay: true },
      // sunscreen: flareSafe
      spawn: [{ ship: 'freighter', faction: 'giver', team: 'P', tag: ['convoy', 'ward'], at: 'R1', hpMul: 4, flareSafe: true, mode: 'haul', name: 'Big Brain' }],
      comps: [
        { type: 'ambush', when: { prog: 0.5 }, squad: ['std', -2], faction: 'target', from: 'ahead', of: 'convoy', dist: 1200, aim: 'protect', say: 'ambush' },
      ],
      hud: 'Escort Big Brain down to the sun',
      say: {
        start: 'Big Brain: "Ready to descend. Please note that we did not pack a hat."',
        ambush: 'Big Brain: "Hostiles! We are a SCIENCE vessel! We have a strongly worded letter!"',
      },
    }, {
      id: 'charge', obj: 'defend', at: 'S', arriveR: 0, checkpoint: true, carry: true,
      p: { tag: 'ward', secs: 75, count: { flares: 3 } },
      respawn: [{ ship: 'freighter', faction: 'giver', team: 'P', tag: ['convoy', 'ward'], at: 'S', hpMul: 4, hull: 1, flareSafe: true, mode: 'park', home: 'S', name: 'Big Brain' }],
      comps: [
        { type: 'flare', first: 15, every: 25, warn: 5, secs: 5, say: 'flare' },
        { type: 'reinforce', when: { t: 3 }, squad: ['swarm', -2], faction: 'target', aim: 'protect' },
        { type: 'reinforce', when: { t: 28 }, squad: ['std', -2], faction: 'target' },
        { type: 'reinforce', when: { t: 53 }, squad: ['guard', -2], faction: 'target' },
      ],
      hud: 'Guard Big Brain while it charges', countLabel: 'lens',
      say: {
        start: 'Lens open. Three sneezes of sunlight and we are done. Guard us!',
        flare: 'Sneeze incoming! Strong shield toward the sun! (We are fine. Sunscreen.)',
        flareOver1: 'Lens at one third. It tingles.',
        flareOver2: 'Two thirds! It is glowing!',
        done: 'Lens charged! It glows like a tiny sun. A tiny, smug sun. Step Two: complete.',
      },
    }],
    bonus: { kind: 'wardHull', tag: 'ward', frac: 0.6, text: 'Keep Big Brain above 60% hull' },
  },

  st_men_3: {
    ...chapter('men', 3), id: 'st_men_3', shine: ['weapons', 'eng'], main: 'escort',
    title: 'Step Three: Destiny',
    brief: "Step Three. The {E} flagship is awake, annoyed, and waiting at {Es}. Big Brain will fire the Destiny Lens every 30 seconds: each shot knocks the flagship's shields flat for 12 seconds. Guard Big Brain. Shoot when the shields drop. It is our destiny. You may share it.",
    vars: {
      K,
      F: { rel: 'K', d: 800, dir: 'out' },
      F0: { rel: 'K', d: 2400, dir: 'out' },
    },
    stages: [{
      id: 'advance', obj: 'escort', at: 'F0', arriveR: 1300,
      p: { tag: 'convoy', route: ['F'], speed: 80, need: 0, stay: true },
      // the boss's shields are x 1.25 to pay for the windows; the escort frigate goes for Big Brain
      spawn: [
        { ship: 'freighter', faction: 'giver', team: 'P', tag: ['convoy', 'lens'], at: 'F0', hpMul: 4, mode: 'haul', name: 'Big Brain' },
        ...boss({ shieldMul: 1.25 }, 'men'),
        { ...ESCORTS, squad: undefined, ship: 'frigate', aim: 'protect' },
        { ...ESCORTS, squad: ['std', -2] },
      ],
      comps: [{ type: 'allies', when: { on: 'start' }, ships: [ALLIES] }],
      hud: 'Bring Big Brain into firing range',
      say: { start: 'All ships: Step Three. Destiny is scheduled for today. Please be punctual.' },
    }, {
      id: 'destiny', obj: 'destroy', at: 'K', arriveR: 0, checkpoint: true, carry: true, bossHello: true,
      p: { tag: 'boss', count: 1 },
      respawn: [
        ...boss({ shieldMul: 1.25 }, 'men'),
        { ...ESCORTS, squad: undefined, ship: 'frigate', aim: 'protect' },
        { ...ESCORTS, squad: ['std', -2] },
        ALLY_CAST,
        { ship: 'freighter', faction: 'giver', team: 'P', tag: ['convoy', 'lens'], at: 'F', hpMul: 4, mode: 'park', home: 'F', name: 'Big Brain' },
      ],
      comps: [
        // if Big Brain is lost the stage carries on without windows (byLost)
        { type: 'shieldDrop', tag: 'boss', by: 'lens', first: 10, every: 30, warn: 3, secs: 12, label: 'LENS FIRES IN', downLabel: 'SHIELDS DOWN', say: 'lens' },
        // at half hull the flagship calls its escorts back (balance round II: the Lens alone made it a walkover)
        { type: 'reinforce', when: { hull: 0.5, tag: 'boss' }, squad: ['std', -2], faction: 'target', say: 'half' },
      ],
      hud: 'Destroy the {E} flagship',
      say: {
        start: 'Big Brain in position. The Lens fires every 30 seconds. Shoot when the shields drop!',
        lens: 'Lens firing in three... two... one...',
        shieldsDown: 'SHIELDS DOWN! Twelve seconds! Everything you have!',
        shieldsUp: 'Shields are back. Regroup. Next shot in 18 seconds.',
        half: '{E} Flagship: "This was NOT in our schedule! All escorts: report to me AT ONCE!"',
        byLost: 'Big Brain is venting smoke. No more Lens. We do this the hard way.',
        done: 'Target destroyed. Destiny: achieved. Please remain seated for the 400 meetings.',
      },
    }],
    bonus: null,
  },

  // ---------------------------------------------------------------- 4.3 the Plushies: "Operation Mega-Hug"

  // Always happens at Bambu.
  st_plush_1: {
    ...chapter('plush', 1), id: 'st_plush_1', shine: ['helm', 'weapons'], main: 'collect',
    title: 'The Stuffing Drive',
    brief: 'OPERATION MEGA-HUG is go! Step one: stuffing. SO much stuffing. A fluff freighter burst near Bambu and ten bouncy bales are loose in the glitter. Catch eight before the {E} Fun Police vacuum them up. Bales hop away when you get close, then get tired. Scoop them THEN.',
    vars: { A: { site: 'bambu', r: [1800, 1800] } },
    stages: [{
      id: 'fluff', obj: 'collect', at: 'A',
      p: { tag: 'pod', need: 8, r: 55 },
      spawn: [{ prop: 'pickup', n: 10, tag: 'pod', at: 'A', skin: 'fluff', runaway: true, scatter: 800 }],
      comps: [
        { type: 'cloud', when: { on: 'start' }, skin: 'glitter', r: 1200 },
        // balance pass: one thief a wave (two let the ok crew finish only 42-75% first time, short of bales)
        { type: 'thieves', when: { prog: 0.25 }, n: 1, faction: 'target', name: 'Fun Police', say: 'thieves' },
        { type: 'ambush', when: { prog: 0.4 }, squad: ['std', -1], faction: 'target', from: 'flank', dist: 1300, aim: 'player', say: 'ambush' },
        { type: 'thieves', when: { prog: 0.6 }, n: 1, faction: 'target', name: 'Fun Police' },
        { type: 'ambush', when: { prog: 0.75 }, squad: ['swarm', -1], faction: 'target', from: 'flank', dist: 1300, aim: 'player' },
      ],
      hud: 'Catch the fluff bales', countLabel: 'bales',
      advice: { helm: 'Wait till it hops, then scoop' },
      say: {
        start: 'General Boop: "FLUFF EVERYWHERE! Chase a bale, it hops, it gets puffed. Scoop it then!"',
        thieves: 'The {E} Fun Police are here with VACUUMS! Not the fluff!',
        ambush: 'More Fun Police! They are so SERIOUS!',
      },
    }, {
      id: 'drop', obj: 'deliver', at: 'bambu', arriveR: 0,
      p: { to: 'bambu', how: 'hail' },
      hud: 'Hail Bambu with the stuffing',
      say: { done: 'So much stuffing! The Mega-Hug is going to be SO squishy. Step one: done!' },
    }],
    bonus: { kind: 'count', tag: 'pod', n: 10, text: 'Catch all ten bales' },
  },

  st_plush_2: {
    ...chapter('plush', 2), id: 'st_plush_2', shine: ['helm'], main: 'destroy',
    title: 'Wrap It Up',
    brief: 'Step two: every good present needs a bow! The {E} flagship is napping at its dock near {Es}. Shoo its guards away, then fly two laps around it through the ribbon rings to tie the bow. It will wake up grumpy, so then you zoom. Do NOT shoot the flagship. It bounces off. We checked.',
    vars: {
      K,
      // a lap of four ribbon rings 520 round the flagship (about 3,270 long)
      W1: { rel: 'K', d: 520, dir: 0 },
      W2: { rel: 'K', d: 520, dir: Math.PI / 2 },
      W3: { rel: 'K', d: 520, dir: Math.PI },
      W4: { rel: 'K', d: 520, dir: 3 * Math.PI / 2 },
      X: { rel: 'K', d: 3000, dir: 'out' },
    },
    stages: [{
      id: 'guards', obj: 'destroy', at: 'K',
      p: { tag: 'obj' },
      spawn: [
        { ship: 'flagship', faction: 'target', team: 'N', tag: 'sleeper', at: 'K', asleep: true, name: '{E} Flagship' },
        { squad: ['swarm', 0], faction: 'target', team: 'E', tag: 'obj', at: 'K', mode: 'guard', home: 'K', homeR: 600 },
        { struct: 'turret', faction: 'target', team: 'E', tag: 'obj', at: 'K', offsets: [[450, 0], [-450, 0]] },
      ],
      hud: 'Shoo the guards off the flagship',
      advice: { weapons: 'Guards only. NOT the flagship!' },
      say: { start: 'There it is, snoring. Shoo the guards away. Remember: NOT the flagship.' },
    }, {
      id: 'wrap', obj: 'goto', at: 'K', checkpoint: true, carry: true,
      p: { gates: ['W1', 'W2', 'W3', 'W4', 'W1', 'W2', 'W3', 'W4'], gateR: 150, skin: 'ring' },
      respawn: [{ ship: 'flagship', faction: 'target', team: 'N', tag: 'sleeper', at: 'K', asleep: true, name: '{E} Flagship' }],
      comps: [
        { type: 'timer', secs: 50, kind: 'bonus' },
        { type: 'reinforce', when: { gate: 4 }, squad: ['std', 0], faction: 'target', say: 'lap' },
      ],
      hud: 'Tie the bow', countLabel: 'rings',
      advice: { helm: 'Slow is smooth. Tight turns!' },
      say: {
        start: 'Ribbon out! Two laps round the flagship. Tight turns, Helm: slow is smooth!',
        lap: 'One lap! It looks SO pretty. Uh oh, company!',
        done: 'Bow tied! Biggest bow in the galaxia! ...It moved. IT MOVED.',
      },
    }, {
      id: 'zoom', obj: 'evade', at: 'X', arriveR: 0, carry: true,
      p: { mode: 'reach', r: 400 },
      comps: [{ type: 'reinforce', when: { on: 'start' }, squad: ['swarm', -1], faction: 'target', hunter: true }],
      hud: 'It is awake and grumpy. ZOOM!',
      say: { done: 'We got away! It woke up wearing a bow and it cannot reach the knot. Step two: done!' },
    }],
    bonus: { kind: 'fast', secs: 50, stage: 'wrap', text: 'Tie the bow in 50 seconds' },
  },

  // The boss is never destroyed: it ends the game hugged, not popped (30 4.6).
  st_plush_3: {
    ...chapter('plush', 3), id: 'st_plush_3', shine: ['helm', 'weapons'], main: 'destroy',
    title: 'The Biggest Hug',
    brief: 'This is it: the BIGGEST HUG. The {E} flagship is at {Es}, wearing our bow and looking cross. Wear it down until it goes wobbly, knock out its ENGINE so it cannot run away, then hold it close while Big Hug does the rest. Nobody can resist. Nobody.',
    vars: { K },
    stages: [{
      id: 'wobble', obj: 'destroy', at: 'K', arriveR: 1300, bossHello: true,
      p: { tag: 'boss', count: 1, toFrac: 0.15 },
      spawn: [...boss({ floor: 0.15, skin: 'bow' }, 'plush'), ESCORTS],
      comps: [
        { type: 'allies', when: { on: 'start' }, ships: [{ ...ALLY, types: HUGGERS }] },
        { type: 'cloud', when: { on: 'start' }, skin: 'glitter', r: 1500 },
        { type: 'say', when: { hull: 0.5, tag: 'boss' }, say: 'half' },
      ],
      hud: 'Wear the flagship down until it wobbles',
      say: {
        start: 'Princess Snugglepuff: "EVERYBODY! Biggest hug ever! Wear it down till it goes wobbly!"',
        half: '{E} Flagship: "Stop being ADORABLE at us!"',
        done: 'It is WOBBLY! Now the ENGINE, so it cannot run from the hug!',
      },
    }, {
      id: 'hug', obj: 'disable', at: 'K', arriveR: 0, checkpoint: true, carry: true,
      p: { tag: 'boss', parts: ['engine'], board: { r: 340, secs: 8, relMax: 160 } },
      respawn: [
        ...boss({ capture: true, floor: 0.15, hull: 0.15, skin: 'bow' }, 'plush'),
        { ...ALLY_CAST, squad: HUGGERS },
        { ...ESCORTS, squad: ['std', -2] },
      ],
      comps: [
        { type: 'turn', when: { on: 'start' }, tag: 'boss', flags: { capture: true } },
        { type: 'cloud', when: { on: 'start' }, skin: 'glitter', r: 1500 },
        { type: 'reinforce', when: { on: 'start' }, squad: ['swarm', -2], faction: 'target' },
        // it is wobbly: every 25 s its shields fizzle for 8 (a class 1 kit cannot out-shoot a flagship's regen alone)
        { type: 'shieldDrop', tag: 'boss', first: 6, every: 25, warn: 2, secs: 8, label: 'WOBBLE IN', downLabel: 'WOBBLY', say: 'wobbleSoon' },
        // Big Hug flies in to the boss as the hug starts (nothing can hurt it); the closing arms are art
        { type: 'allies', when: { on: 'board' }, at: 'K', off: 1400,
          ships: [{ ship: 'flagship', faction: 'giver', team: 'P', tag: 'hugger', passive: true, floor: 1, mode: 'park', home: '@boss', name: 'Big Hug' }] },
      ],
      hud: 'ENGINE out, then hold it close',
      // a flagship's shields come back between wobbles: wear them at full GUNS (the disable row is GUNS 2)
      hint: { power: [['guns', 3], ['shields', 2], ['engines', 1]] },
      advice: { helm: 'Hold on tight and match speed', weapons: 'ENGINE, then STOP' },
      say: {
        wobbleSoon: 'It is going wobbly again...',
        shieldsDown: 'WOBBLY! Its shields went fizzy. ENGINE, now!',
        shieldsUp: 'Shields back. Keep at it, it will wobble again!',
        disabled: 'Engine out! Get in close and hold on. Big Hug is coming!',
        boarding: 'HUG IN PROGRESS. Do not let go!',
        done: 'Hugged! It has stopped struggling. It is... hugging back. Nobody can resist.',
      },
    }],
    bonus: null,
  },

  // ---------------------------------------------------------------- 4.4 the Fantasy: "The Song of the Free"

  // Always happens around Grizzelda.
  st_fan_1: {
    ...chapter('fantasy', 1), id: 'st_fan_1', shine: ['eng', 'helm'], main: 'scan',
    title: 'Call the Three Peoples',
    brief: 'The Coalition rides only when three bonfires burn: one for the elves, one for the dwarves, one for the orcs. Light each one: park in its ring and give your GUNS 3 power so the plasma catches. The {E} would much rather they stayed dark.',
    vars: {
      B1: { site: 'grizzelda', r: [1600, 1600] },
      B2: { belt: 6650, ang: 'near:grizzelda' },
      B3: { site: 'grizzelda', r: [2200, 2200], prefer: 'opp:B1' },
    },
    stages: [{
      id: 'elf', obj: 'scan', at: 'B1',
      p: { pts: ['B1'], sys: 'guns', min: 3, secs: 5, r: 330, label: 'ELF FIRE', skin: 'bonfire' },
      comps: [{ type: 'ambush', when: { prog: 0.4 }, squad: ['swarm', -1], faction: 'target', from: 'flank', dist: 1300, aim: 'player' }],
      hud: 'Light the elf bonfire: GUNS 3+',
      say: {
        start: 'Elowen: "Three bonfires call the three peoples. Park in the ring and give your GUNS power."',
        done: 'The elf fire burns silver! One.',
      },
    }, {
      id: 'dwarf', obj: 'scan', at: 'B2', checkpoint: true,
      p: { pts: ['B2'], sys: 'guns', min: 3, secs: 5, r: 330, label: 'DWARF FIRE', skin: 'bonfire' },
      hint: { power: [['guns', 3], ['radar', 2], ['shields', 1]] },
      comps: [
        { type: 'rocks', count: 8, r: 600 },
        // six kegs 520 out: 190 clear of the bonfire ring, with 300-wide gaps between their trigger rings
        { type: 'mines', layout: 'ring', count: 6, r: 520 },
        { type: 'ambush', when: { prog: 0.5 }, squad: ['std', -1], faction: 'target', from: 'flank', dist: 1300, aim: 'player' },
      ],
      hud: 'Light the dwarf bonfire: GUNS 3+',
      advice: { eng: 'GUNS 3, RADAR 2 for keg rings' },
      say: {
        start: 'The dwarves mined their own bonfire. For safety. Thread the gap, or pop a keg from far away.',
        done: 'The dwarf fire burns gold! Two.',
      },
    }, {
      id: 'orc', obj: 'scan', at: 'B3', checkpoint: true,
      p: { pts: ['B3'], sys: 'guns', min: 3, secs: 5, r: 330, label: 'ORC FIRE', skin: 'bonfire' },
      spawn: [{ squad: ['guard', 0], faction: 'target', team: 'E', tag: 'obj', at: 'B3', mode: 'guard', home: 'B3', homeR: 250 }],
      hud: 'Light the orc bonfire: GUNS 3+',
      say: {
        start: 'The {E} are sitting on the orc bonfire. Kindly remove them.',
        done: 'Three fires burning! The elves sing, the dwarves hum, and the orcs want to know about snacks.',
      },
    }],
    bonus: { kind: 'hull', frac: 0.6, text: 'Never drop below 60% hull' },
  },

  st_fan_2: {
    ...chapter('fantasy', 2), id: 'st_fan_2', shine: ['weapons'], main: 'destroy',
    title: 'Storm the Keep',
    brief: "The {E} have locked Grukk the Polite in a floating keep near {Es}. He has asked them nicely to let him out. Three times. Smash the three shield generators, crack the keep's REACTOR to pop the lock, scoop up his escape pod, and ride for home.",
    vars: {
      A: { site: 'rs', r: [1600, 1600], prefer: 'dock+2' },
      X: { rel: 'A', d: 2800, dir: 'out' },
    },
    stages: [{
      id: 'gens', obj: 'destroy', at: 'A',
      p: { tag: 'gen', count: 3 },
      spawn: [
        { struct: 'outpost', faction: 'target', team: 'E', tag: ['keep', 'mark'], at: 'A', gens: 3, turrets: 2, capture: true, floor: 0.3, name: 'Floating Keep', dmgMul: 0.35, turretFlags: { dmgMul: 0.35 } },
        { squad: ['std', -3], faction: 'target', team: 'E', tag: 'guard', at: 'A', mode: 'guard', home: 'A' },
      ],
      hud: 'Smash the shield generators', countLabel: 'generators',
      advice: { weapons: 'Generators first' },
      say: {
        start: 'Elowen: "The keep\'s dome shrugs off everything. Three generators feed it. Smash them!"',
        kill1: 'One down! The dome is flickering.',
        done: 'The dome is gone! Weapons: target the REACTOR to pop the lock.',
      },
    }, {
      id: 'lock', obj: 'disable', at: 'A', arriveR: 0, checkpoint: true, carry: true,
      p: { tag: 'mark', parts: ['reactor'] },
      respawn: [{ struct: 'outpost', faction: 'target', team: 'E', tag: ['keep', 'mark'], at: 'A', gens: 0, turrets: 2, capture: true, floor: 0.3, name: 'Floating Keep', dmgMul: 0.35, turretFlags: { dmgMul: 0.35 } }],
      comps: [{ type: 'reinforce', when: { on: 'start' }, squad: ['swarm', -3], faction: 'target' }],
      hud: "Crack the keep's REACTOR",
      advice: { weapons: 'Target REACTOR, then STOP' },
      say: { done: 'Grukk: "Excuse me. The door appears to have opened. I shall let myself out. Thank you."' },
    }, {
      id: 'pod', obj: 'collect', at: 'A', arriveR: 0, carry: true,
      p: { tag: 'pod', need: 1, r: 60 },
      spawn: [{ prop: 'pickup', n: 1, tag: 'pod', at: '@mark', skin: 'pod', drift: 30 }],
      comps: [{ type: 'reinforce', when: { t: 5 }, squad: ['guard', -3], faction: 'target' }],
      hud: "Scoop up Grukk's escape pod",
      say: { done: 'Grukk: "Most kind. Shall we leave? I believe they are upset."' },
    }, {
      id: 'ride', obj: 'evade', at: 'X', arriveR: 0, carry: true,
      p: { mode: 'reach', r: 400 },
      hud: 'Ride for home!',
      say: { done: 'Grukk the Polite is free! He has already written the {E} a thank-you note. And a stern one.' },
    }],
    bonus: { kind: 'hull', frac: 0.5, text: 'Never drop below half hull' },
  },

  st_fan_3: {
    ...chapter('fantasy', 3), id: 'st_fan_3', shine: ['helm', 'weapons', 'eng'], main: 'goto',
    title: 'The Last Charge',
    brief: 'The bonfires burn and the Coalition has come: elves, dwarves, orcs and you. The {E} flagship waits at {Es}. Fly to the banner and stop to raise it, then we charge together. When you hear a horn, help is coming. Today we beat up the power hungry. Then we feast.',
    vars: {
      K,
      F: { rel: 'K', d: 1400, dir: 'out' },
    },
    stages: [{
      id: 'banner', obj: 'goto', at: 'F', arriveR: 1300,
      p: { r: 300, speedMax: 150, dwell: 2 },
      spawn: [{ prop: 'beacon', skin: 'banner', at: 'F' }],
      hud: 'Stop at the banner to rally the fleet',
      advice: { helm: 'Stop in the ring and hold' },
      say: {
        start: 'Elowen: "Fly to the banner and hold. When it rises, we charge together."',
        done: 'The banner is up! FOR THE FREE! (And for the feast afterwards!)',
      },
    }, {
      id: 'charge', obj: 'destroy', at: 'K', arriveR: 0, checkpoint: true, bossHello: true,
      p: { tag: 'boss', count: 1 },
      // the escort frigate is a bulwark here: flank it
      // the escorts are guard(L); a flagship crew meets guard(7), as the Plushies' bubbles stick to its slow hull
      spawn: [...boss({}, 'fantasy'), { ...ESCORTS, squad: ['guard', 0], maxL: 7 }, { ...ESCORTS, squad: ['guard', -1], minL: 8 }],
      comps: [
        { type: 'allies', when: { on: 'start' }, ships: [ALLIES] },
        // first horn: Elowen's wing dives in and the flagship is jammed
        { type: 'allies', when: { hull: 0.75, tag: 'boss' }, emit: { type: 'horn', n: 1 }, say: 'horn1',
          ships: [{ ...ALLY, hpMul: 1, ship: 'fighter', n: 2, name: 'Starleaf Wing' }] },
        { type: 'status', when: { hull: 0.75, tag: 'boss' }, tag: 'boss', effect: 'jammed', secs: 10 },
        // the boss calls one extra wave; then the second horn: Dolga draws its fire
        { type: 'reinforce', when: { hull: 0.5, tag: 'boss' }, squad: ['swarm', -2], faction: 'target' },
        { type: 'allies', when: { hull: 0.5, tag: 'boss' }, delay: 5, at: '@boss', off: 700, emit: { type: 'horn', n: 2 }, say: 'horn2',
          ships: [{ ...ALLY, hpMul: 2, ship: 'bulwark', tag: ['dolga', 'ally'], name: 'Dolga Copperkettle' }] },
        { type: 'taunt', when: { hull: 0.5, tag: 'boss' }, delay: 5, tag: 'boss', by: 'dolga', secs: 10 },
        { type: 'taunt', when: { hull: 0.5, tag: 'boss' }, delay: 5, tag: 'obj', by: 'dolga', secs: 10 },
        // third horn: Grukk arrives beside the boss: stunned, shields down
        { type: 'allies', when: { hull: 0.25, tag: 'boss' }, at: '@boss', off: 350, emit: { type: 'horn', n: 3 }, say: 'horn3',
          ships: [{ ...ALLY, hpMul: 1, ship: 'frigate', name: 'Grukk the Polite' }] },
        { type: 'status', when: { hull: 0.25, tag: 'boss' }, tag: 'boss', effect: 'stun', secs: 5 },
        { type: 'shieldDrop', when: { hull: 0.25, tag: 'boss' }, tag: 'boss', secs: 8 },
      ],
      hud: 'Destroy the {E} flagship',
      advice: { helm: 'Flank the glowing nose' },
      say: {
        horn1: 'A horn! Elowen\'s wing dives in: "Their gunners cannot see through starlight!" (Flagship jammed!)',
        horn2: 'A deeper horn! Dolga Copperkettle: "Hit ME, you great tin bucket!" (She is drawing its fire!)',
        horn3: 'The loudest horn of all! Grukk: "EXCUSE ME!" ...CRUNCH. (Flagship stunned, shields down!)',
        done: 'The flagship is firewood! The galaxia is FREE! The feast will last eleven days.',
      },
    }],
    bonus: null,
  },

  // ---------------------------------------------------------------- 4.5 the Pirates: "The Biggest Score"

  st_pir_1: {
    ...chapter('pirates', 1), id: 'st_pir_1', shine: ['eng', 'helm'], main: 'stealth',
    title: 'Case the Joint',
    brief: 'The biggest score in the galaxia: the {E} treasury. First we need a peek. A treasure galleon is doing its rounds near {Es}. Its escorts watch the front and the sides, so slip up BEHIND it, nice and quiet, scan its hold, and slink off. No shooting. Shooting is for later.',
    vars: {
      A: { site: 'rs', r: [2000, 2000], prefer: 'dock+2' },
      X: { rel: 'A', d: 2800, dir: 'out' },
    },
    stages: [{
      // the goal is the galleon itself (p.to), which only exists once the stage is live at A
      id: 'tail', obj: 'stealth', at: 'A', arriveR: 2600,
      p: { to: '@galleon', r: 380 },
      spawn: [{ ship: 'freighter', faction: 'target', team: 'N', tag: 'galleon', at: 'A', hpMul: 3, circle: { r: 700, speed: 60, dir: 1 },
        noBounty: true, spare: true, name: 'Treasure Galleon' }],
      comps: [
        {
          type: 'sentries',
          // two fighters 350 off each side and a scout 600 ahead, riding along: a spot 300 astern is 461 from the side
          // escorts, outside their quiet rings (175) and inside their loud ones
          ships: [
            { ship: 'fighter', n: 2, faction: 'target', tag: 'sentry', at: 'A', follow: { tag: 'galleon', off: [[0, 350], [0, -350]] }, sentry: { sensorR: 500 } },
            { ship: 'scout', n: 1, faction: 'target', tag: 'sentry', at: 'A', follow: { tag: 'galleon', off: [[600, 0]] }, sentry: { sensorR: 550 } },
          ],
          alarm: { type: 'reinforce', squad: ['std', -2], faction: 'target' },
        },
        // rumbled: the galleon speeds up to 120 but keeps circling
        { type: 'turn', when: { on: 'alarm' }, tag: 'galleon', speed: 120 },
      ],
      hud: 'Sneak up behind the treasure galleon',
      advice: { helm: 'Come up from behind her' },
      say: {
        start: 'One-Sock Sally: "There\'s the galleon. Come up behind her, quiet-like."',
        alarm: 'Rumbled! Finish the peek and leg it!',
        done: 'Right on her tail. Radar up, have a peek.',
      },
    }, {
      id: 'peek', obj: 'scan', at: 'A', arriveR: 0, carry: true,
      p: { tag: 'galleon', r: 420, secs: 10, sys: 'radar', min: 2 },
      hud: 'Scan the hold: stay close, RADAR up',
      advice: { helm: 'Stay on her tail' },
      say: {
        half: 'Scan says: gold. And more gold. And a very small amount of cheese.',
        done: 'Sally: "It all goes to the flagship. THE flagship. Oh, that is a big ship. Slink off, quick."',
      },
    }, {
      id: 'slink', obj: 'evade', at: 'X', arriveR: 0, carry: true,
      // no forced alarm: a perfect ghost run is possible
      p: { mode: 'auto', r: 400 },
      hud: 'Slink away',
      say: {
        alarm: 'Rumbled! Leg it!',
        done: 'Sally: "Now we know where the gold sleeps. Step one of the Biggest Score: done."',
      },
    }],
    bonus: { kind: 'unseen', until: null, text: 'Never spotted at all' },
  },

  st_pir_2: {
    ...chapter('pirates', 2), id: 'st_pir_2', shine: ['helm', 'weapons'], main: 'disable',
    title: 'The Key to the Vault',
    brief: 'The vault needs a key, and the key is on a {E} courier that never stops and never looks back. Runners keep their shields aft, so get out in FRONT of it. Knock out the ENGINE, hold alongside while Nimble Nell nips aboard, then lose the law in the keg field. The kegs are ours. Mostly.',
    brief3: 'The vault needs a key, and the key is on a {E} courier that never stops and never looks back. Its engine is at the back, so get BEHIND it. Knock out the ENGINE, hold alongside while Nimble Nell nips aboard, then lose the law in the keg field. The kegs are ours. Mostly.',
    vars: {
      A: { site: 'rs', r: [2600, 2600], prefer: 'dock-2' },
      Kf: { rel: 'A', d: 2600, dir: 'out' },
    },
    stages: [{
      id: 'chase', obj: 'disable', at: 'A', arriveR: 2200,
      p: { tag: 'mark', parts: ['engine'], board: { r: 260, secs: 6, relMax: 140 } },
      spawn: [
        // circling A at 1500 at about half the crew's top speed, never stopping; the key must survive (floor 0.12)
        { ship: 'frigate', faction: 'target', team: 'E', tag: 'mark', at: 'A', hpMul: 1.2, capture: true, floor: 0.12, focus: 'aft',
          circle: { r: 1500, speedOfPlayer: 0.5, dir: 1 }, name: 'Courier' },
        { squad: ['std', -1], faction: 'target', team: 'E', tag: 'escort', at: 'A', mode: 'guard', home: '@mark', homeR: 300 },
      ],
      hud: 'Stop the courier: get ahead, ENGINE',
      advice: { helm: 'Get in FRONT of it', weapons: 'Target ENGINE, then STOP' },
      in3: { // 3D mode: an engine only shows from behind
        hud: 'Stop the courier: get behind, ENGINE', advice: { helm: 'Get BEHIND it' },
        say: { start: 'Sally: "There\'s the courier. Get BEHIND it, where the engine glows. ENGINE only!"' },
      },
      say: {
        start: 'Sally: "There\'s the courier. Shields all at the back, so get in FRONT. ENGINE only!"',
        disabled: "She's stopped! Alongside, quick. Nimble Nell is going across.",
        done: 'Nell: "Got it! It is a very big key. It does not fit in my pocket."',
      },
    }, {
      // 30 4.5 has one evade stage whose point is Kf while the crew is more than 600 from it; that pulls the crew
      // back into the field for as long as the law chases, so the field is reached first, then the law is lost.
      id: 'kegs', obj: 'goto', at: 'Kf', arriveR: 0, checkpoint: true,
      p: { r: 600 },
      comps: [
        { type: 'reinforce', when: { on: 'start' }, squad: ['std', 0], faction: 'target', hunter: true },
        { type: 'rocks', count: 12, r: 700, at: 'Kf' },
        // the law sets the kegs off too
        { type: 'mines', layout: 'scatter', count: 10, r: 600, at: 'Kf' },
        { type: 'say', when: { on: 'mine', tag: 'hunter' }, say: 'kaboom' },
      ],
      hud: 'Lead the law into the keg field',
      advice: { helm: 'Weave through the kegs' },
      say: {
        start: "Law's coming! Head for the keg field and let THEM find the kegs.",
        kaboom: "BOOM! That's one who won't be writing a ticket.",
      },
    }, {
      id: 'lose', obj: 'evade', at: 'Kf', arriveR: 0, carry: true,
      p: { mode: 'lose', loseDist: 2200, loseSecs: 8 },
      comps: [{ type: 'say', when: { on: 'mine', tag: 'hunter' }, say: 'kaboom' }],
      hud: 'Lose the law in the keg field',
      advice: { helm: 'Weave through the kegs' },
      say: {
        kaboom: "BOOM! That's one who won't be writing a ticket.",
        done: "Lost 'em. We have the key and we know the ship. One job left, and it's the big one.",
      },
    }],
    bonus: { kind: 'clean', tag: 'mark', frac: 0.5, text: 'Board the courier at half hull or more' },
  },

  st_pir_3: {
    ...chapter('pirates', 3), id: 'st_pir_3', shine: ['helm', 'eng'], main: 'destroy',
    title: 'The Biggest Score',
    brief: 'This is the big one. The {E} flagship is at {Es} with the whole treasury in its belly. Crack it open, grab the gold, and get out before the rest of their fleet arrives. The lads will be along to help. Eventually. Gimme gold.',
    vars: {
      K,
      X: { rel: 'K', d: 3000, dir: 'out' },
    },
    stages: [{
      id: 'crack', obj: 'destroy', at: 'K', arriveR: 1300, bossHello: true,
      p: { tag: 'boss', count: 1 },
      spawn: [...boss({}, 'pirates'), ESCORTS],
      comps: [
        // the lads turn up 20 s late; the flagship leaks optional gold as it breaks. Balance pass (30 7.2 step 3):
        // the lads hit and last harder than the core allies, as the crew flies this one in the Pirates' kit against
        // the Men's flagship (12-seed sweep, class 1: kid first try 0% -> 33% and by the third 0% -> 50%; ok first
        // try 67% -> 75% at lowest hull 0.30 -> 0.34; class 2 kid first try 75% -> 100%)
        { type: 'allies', when: { t: 20 }, ships: [{ ...ALLIES, hpMul: 2.5, dmgMul: 3 }], say: 'lads' },
        { type: 'spill', when: { hull: 0.75, tag: 'boss' }, tag: 'boss', n: 3, skin: 'gold', value: 12, say: 'spill' },
        { type: 'spill', when: { hull: 0.5, tag: 'boss' }, tag: 'boss', n: 3, skin: 'gold', value: 12 },
        { type: 'spill', when: { hull: 0.25, tag: 'boss' }, tag: 'boss', n: 3, skin: 'gold', value: 12 },
      ],
      hud: 'Crack open the {E} flagship',
      say: {
        start: 'Sally: "That\'s her. The lads are right behind us. ...The lads are SUPPOSED to be right behind us."',
        lads: 'The lads: "Sorry we\'re late! There was a sale on eyepatches."',
        spill: "She's leaking gold! Helm, swoop and scoop if you dare!",
        done: "She's cracked wide open! It's RAINING gold! Grab it!",
      },
    }, {
      // the treasure is this stage's own spawn, so a retry finds it floating there
      id: 'loot', obj: 'collect', at: 'K', checkpoint: true,
      p: { tag: 'pod', need: 6 },
      spawn: [{ prop: 'pickup', n: 10, tag: 'pod', at: 'K', skin: 'gold', scatter: 500, drift: 30 }],
      comps: [{
        type: 'timer', secs: 30, kind: 'pressure', label: 'FLEET ARRIVES',
        then: { type: 'reinforce', squad: ['guard', -1], faction: 'target', hunter: true, say: 'fleet' },
      }],
      hud: 'Grab the treasure', countLabel: 'pods',
      say: { fleet: 'Their whole fleet is coming! Grab and go!' },
    }, {
      id: 'getaway', obj: 'evade', at: 'X', arriveR: 0, carry: true,
      p: { mode: 'reach', r: 500 },
      hud: 'Getaway! Reach the marker',
      say: {
        start: 'Pockets full! Getaway! Shields aft!',
        done: 'Clean away with the whole treasury. All hail the PIRATE KINGS!',
      },
    }],
    bonus: null,
  },
});

function deep(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deep(v);
  return Object.freeze(o);
}
