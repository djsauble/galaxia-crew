// The tech grid: four lines by four factions, three marks each, plus stock plasma (10 §4, §5, 8.1, 10.4; 90 2.4).
// Every number is 10-combat's. Field names are 90 2.4's and binding. Conventions for every entry:
// - fixed numbers sit at the top level, per-mark numbers in mk[0..2] (every mark has the same keys), the AI's
//   numbers under ai (AI ships use Mk I with these overrides and no perk: 10 §7);
// - guns are per barrel (10 4.1), heavies before K and the AI factors (10 4.8);
// - perk numbers are 0 below Mk III and, unless noted, hold the bonus itself (0.25 = +25%); plate's spiked is the
//   one multiplier (1 = no perk); flags are 0/1; cones and half-angles are radians, distances u, times s;
// - ai.cdMul is the frigate multiplier (flagships use 1.25, 10 4.8).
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
export const FOCUS_SHARE = TUNE.focusShare; // one table: the sim reads TUNE, the HUD and the dock read this

export const techPrice = (line, mk, cls) => Math.round(TECH_PRICE[line][mk - 1] * CLASS_PRICE[cls - 1] * TUNE.techPriceMul / 5) * 5;
export const ordnanceCap = (cls) => ORDNANCE.cap[cls - 1];

const head = (id, line, faction, kind, name, short, desc, card, perk) => ({
  id, line, faction, kind, name, short, desc, card,
  perk: perk ? { id: perk[0], name: perk[1], desc: perk[2] } : null,
  usesOrdnance: id === 'singularity' || id === 'swarm' || id === 'kegs',
  gadget: null, maneuver: null,
});
const verb = (id, name, short) => ({ id, name, short });

export const TECH = {
  // ---------------------------------------------------------------- main guns (10 4.3 to 4.7)
  plasma: {
    ...head('plasma', 'gun', null, 'bolt', 'Plasma Repeater', 'PLASMA',
      'Pew pew pew! The trusty starter gun. Cheap on energy and great at popping shields.',
      ['6 dmg · 4 shots/s · 950 range']),
    dmg: 6, rate: 4, energy: 3, speed: 950, range: 950, vsShield: 1.2, vsHull: 1, pierce: 0, stationMul: 1,
    fanSpread: 0.085, fanDmg: 0.5, // Tri-Cannon: three bolts at -0.085, 0, +0.085 rad, half damage each
    mk: [{}],
    ai: { speed: 684 },
  },
  disint: {
    ...head('disint', 'gun', 'men', 'beam', 'Disintegration Ray', 'RAY',
      'A hungry beam that melts hulls like toast. Hold it steady and it gets hotter. Shields make it sulk.',
      ['26 dmg/s · 620 range', '31 dmg/s · 660 range', '36 dmg/s · 700 · PUNCH-THROUGH'],
      ['punchThrough', 'Punch-Through', 'The ray carries on through the first ship and hits the next one in line for 60%.']),
    energy: 24, start: 6, // per second on every hull (one ray); needs 6 to switch on
    vsShield: 0.6, vsHull: 1.5, pierce: 0.5, stationMul: 1,
    heatRate: 0.5, heatBonus: 0.5, heatDecay: 2, // heat +0.5/s on one ship (full in 2 s), damage x (1 + 0.5 heat), -2/s off target
    mk: [
      { dps: 26, range: 620, punch: 0 },
      { dps: 31, range: 660, punch: 0 },
      { dps: 36, range: 700, punch: 0.6 }, // the next ship in line takes 60%
    ],
    ai: { tele: 0.4, errMul: 0.8 },
  },
  bubble: {
    ...head('bubble', 'gun', 'plush', 'bubble', 'Bubble Blaster', 'BUBBLES',
      'Big wobbly bubbles that are hard to miss. They slow ships down and gobble up enemy shots. Three bubbles and they\'re STUCK!',
      ['20 pop · slows 2.5 s', '24 pop · slows 2.75 s', '28 pop · 3 s · BUBBLE TROUBLE'],
      ['bubbleTrouble', 'Bubble Trouble', 'A bubble that pops on a ship also bubbles every other enemy within 120 u.']),
    rate: 1.25, energy: 9, speed: 320, life: 2.2, r: 20,
    vsShield: 1, vsHull: 1, pierce: 0, stationMul: 1,
    drift: 0.9, // rad/s toward the lock point
    mk: [
      { dmg: 20, bubDur: 2.5, soak: 18, troubleR: 0 },
      { dmg: 24, bubDur: 2.75, soak: 22, troubleR: 0 },
      { dmg: 28, bubDur: 3.0, soak: 26, troubleR: 120 },
    ],
    ai: { rate: 0.625, speed: 260, drift: 0 },
  },
  storm: {
    ...head('storm', 'gun', 'fantasy', 'chain', 'Stormcaller', 'STORM',
      'Zap one, zap them all! Lightning that never misses and hops to their friends. Shields hate it.',
      ['11 zap · 2 jumps', '13 zap · 2 jumps', '15.5 zap · 3 jumps · FORKED'],
      ['forked', 'Forked', 'A third jump, and the lightning keeps more of its zap at every hop.']),
    rate: 2, energy: 5, range: 520, cone: 0.3, // range is to the first target's surface; cone + atan(r / d)
    vsShield: 1.3, vsHull: 0.8, pierce: 0, stationMul: 1,
    kegR: 40, // kegs and mines this close to a link's end go off
    jamCone: 0.12, // the crew's snap cone while jammed
    mk: [
      { dmg: 11, jumps: 2, falloff: 0.6, reach: 240 },
      { dmg: 13, jumps: 2, falloff: 0.6, reach: 260 },
      { dmg: 15.5, jumps: 3, falloff: 0.75, reach: 280 },
    ],
    ai: { rate: 1, cone: 0.25, tele: 0.35 },
  },
  scrap: {
    ...head('scrap', 'gun', 'pirates', 'pellets', 'Scrap Cannon', 'SCRAP',
      'A bucket of rusty bits, fired very fast. Brutal up close, useless far away. Also swats missiles.',
      ['6 x 6.5 dmg · 380 range', '6 x 7.8 dmg · 400 range', '6 x 9.1 dmg · 420 · HOT SCRAP'],
      ['hotScrap', 'Hot Scrap', 'Pellets that hit within 130 u of the muzzle set the target burning.']),
    rate: 1, energy: 13, pellets: 6, cone: 0.2, jitter: 0.02, speed: 780, speedJit: 0.08,
    vsShield: 0.9, vsHull: 1.15, pierce: 0.2, stationMul: 1.3,
    fullR: 130, minFrac: 0.35, // full damage to 130 u flown, then down to 35% at range
    kick: 6, // u/s along the pellet (halved when an AI pellet hits the crew)
    swatR: 30, // a hostile rocket this close is destroyed; the pellet flies on
    hotDps: 4, hotDur: 3, // Hot Scrap burn: 4 x K per second x gunsDmgMul (no gunMul) for 3 s
    mk: [
      { dmg: 6.5, range: 380, hotR: 0 },
      { dmg: 7.8, range: 400, hotR: 0 },
      { dmg: 9.1, range: 420, hotR: 130 },
    ],
    ai: { rate: 0.8, pellets: 5, range: 300 }, // range: the AI fires only inside 300 u
  },

  // ---------------------------------------------------------------- heavy weapons (10 4.8 to 4.12)
  singularity: {
    ...head('singularity', 'heavy', 'men', 'torpedo', 'Singularity Torpedo', 'TORPEDO',
      'Opens a tiny, hungry hole in space. It slurps in ships and shots, then goes FWOOMP.',
      ['110 boom · 360 pull', '132 boom · 400 pull', '154 boom · 440 · EVENT HORIZON'],
      ['eventHorizon', 'Event Horizon', 'Every enemy shot, rocket, keg or mine the well swallows makes the FWOOMP bigger.']),
    cd: 14, ordnance: 1, energy: 10,
    speed: 360, fuseMin: 200, fuseMax: 900, fuseDefault: 600, proxR: 50, // proxR: opens at ship.radius + 50
    wellDur: 2.5, pull: 300, bendRate: 6, kegDrag: 200, swallowR: 45,
    vsShield: 1, vsHull: 1.2, pierce: 0.3, stationMul: 1.5,
    fullS: 60, edge: 0.4, // full damage to 60 u surface distance, 40% at the blast rim
    stun: 1,
    mk: [
      { dmg: 110, wellR: 360, blastR: 180, horizonPer: 0, horizonCap: 0 },
      { dmg: 132, wellR: 400, blastR: 200, horizonPer: 0, horizonCap: 0 },
      { dmg: 154, wellR: 440, blastR: 220, horizonPer: 4, horizonCap: 40 }, // +4 per swallow (before K), up to +40
    ],
    ai: { speed: 300, pull: 180, tele: 1.0, cdMul: 1.6 },
  },
  swarm: {
    ...head('swarm', 'heavy', 'plush', 'rockets', 'Cuddle Swarm', 'SWARM',
      'A flock of little rockets that each pick someone to hug. Explosively.',
      ['6 rockets · 14 dmg each', '7 rockets · 15 dmg each', '8 rockets · 16 dmg · HUG PILE'],
      ['hugPile', 'Hug Pile', 'The third and later rockets to hit the same ship within 2 s do +50%.']),
    cd: 9, ordnance: 1, energy: 8,
    reach: 1100, maxTargets: 4, launchGap: 0.05, spread: 0.5, spreadStep: 0.12, // heading a +- (0.5 + 0.12 floor(i / 2))
    speed0: 160, accel: 520, vmax: 540, turn: 4.5, life: 4, hitPad: 12, // hit at ship.radius + 12
    reacquireR: 600, findR: 700, think: 0.3, // target died: nearest within 600; no target at launch: look within 700 every 0.3 s
    vsShield: 1, vsHull: 1, pierce: 0, stationMul: 1.2,
    mk: [
      { n: 6, dmg: 14, hugN: 0, hugT: 0, hugMul: 0 },
      { n: 7, dmg: 15, hugN: 0, hugT: 0, hugMul: 0 },
      { n: 8, dmg: 16, hugN: 3, hugT: 2, hugMul: 0.5 }, // the 3rd and later hit within 2 s: +50%
    ],
    ai: { vmax: 370, turn: 2.1, life: 5.5, n: 4, nFlagship: 8, tele: 0.5, cdMul: 1.6 },
  },
  dragonfire: {
    ...head('dragonfire', 'heavy', 'fantasy', 'flame', 'Dragonfire', 'DRAGONFIRE',
      'A great big cone of fire. Burning ships keep burning, even behind shields. (No dragons were bothered.)',
      ['30 flame/s · burn 9/s', '36 flame/s · burn 11/s', '42 flame/s · burn 13/s · WILDFIRE'],
      ['wildfire', 'Wildfire', 'When a burning ship pops, every enemy within 200 u catches its burn.']),
    cd: 10, ordnance: 0, energy: 30, // cooldown starts when the flame ends
    dur: 1.5, half: 0.35, // cone half-angle (+ atan(r / d))
    vsShield: 0.7, vsHull: 1, pierce: 0, stationMul: 1,
    burnDur: 6, igniteT: 0.25, // burn takes hold after 0.25 s of exposure
    mk: [
      { dps: 30, burnDps: 9, len: 380, wildR: 0 },
      { dps: 36, burnDps: 11, len: 420, wildR: 0 },
      { dps: 42, burnDps: 13, len: 460, wildR: 200 },
    ],
    ai: { tele: 0.7, dur: 1.2, len: 340, useR: 300, useCone: 0.4, cdMul: 1.6 },
  },
  kegs: {
    ...head('kegs', 'heavy', 'pirates', 'kegs', 'Powder Kegs', 'KEGS',
      'Roll barrels of boom out the back. Whoever chases you gets a surprise. Shoot one to set off the lot.',
      ['70 boom · 4 kegs out', '84 boom · 5 kegs out', '98 boom · 6 kegs · STICKY FUSE'],
      ['stickyFuse', 'Sticky Fuse', 'An armed keg creeps toward the nearest enemy within 260 u.']),
    cd: 2.5, ordnance: 1, energy: 0,
    r: 16, armIn: 0.7, trig: 60, fuse: 0, hitDelay: 0, // trig to the ship's surface
    full: 40, edge: 0.4, kick: 220, flung: 2, chainR: 200, chainDelay: 0.12, life: 25,
    vsShield: 1, vsHull: 1.1, pierce: 0.2, stationMul: 1.3,
    drag: 1.5, dropBack: 40, dropKeep: 0.35, // leaves the stern mount at ship velocity x 0.35 - heading x 40, drag 1.5/s
    mk: [
      { dmg: 70, blast: 150, max: 4, stickyR: 0, stickySpeed: 0 },
      { dmg: 84, blast: 160, max: 5, stickyR: 0, stickySpeed: 0 },
      { dmg: 98, blast: 170, max: 6, stickyR: 260, stickySpeed: 70 },
    ],
    ai: { every: 4, near: 520, rearCone: 1.05, max: 3, row: 3 }, // rearCone: half-angle about the tail (rear 120°)
  },

  // ---------------------------------------------------------------- defense: passives and gadgets (10 5.2 to 5.5)
  aegis: {
    ...head('aegis', 'defense', 'men', 'defense', 'Aegis Lattice', 'AEGIS',
      'Bigger, smarter shields. OVERCHARGE: for a few seconds they refill like mad and have no weak side.',
      ['+20% shields · OVERCHARGE 5 s', '+35% shields · OVERCHARGE 5.5 s', '+50% shields · 6 s · SURGE'],
      ['surge', 'Surge', 'OVERCHARGE instantly adds 30% of shield capacity, split by the current focus.']),
    gadget: verb('overcharge', 'OVERCHARGE', 'OVERCHARGE'),
    cd: 30, regenMul: 3,
    mk: [
      { shieldMul: 1.2, dur: 5, surge: 0 },
      { shieldMul: 1.35, dur: 5.5, surge: 0 },
      { shieldMul: 1.5, dur: 6, surge: 0.3 },
    ],
    ai: { dur: 5, cd: 30 },
  },
  nanostitch: {
    ...head('nanostitch', 'defense', 'plush', 'defense', 'Nano-Stitch', 'STITCH',
      'Tiny sewing robots mend the hull all by themselves. PATCH-UP: every broken station pops back on and the hull knits itself.',
      ['mends 0.5%/s · PATCH-UP 18%', 'mends 0.6%/s · PATCH-UP 22%', '0.7%/s · 26% · DOUBLE STITCH'],
      ['doubleStitch', 'Double Stitch', 'While PATCH-UP runs, no station can be knocked offline.']),
    gadget: verb('patchup', 'PATCH-UP', 'PATCH-UP'),
    cd: 35, regenPause: 3, stationRegenMul: 1.5, stationDelay: 1.5, patchDur: 6, reviveInteg: 60,
    mk: [ // regenPct: percent of max hull per second; heal: percent of max hull over patchDur
      { regenPct: 0.5, heal: 18, doubleStitch: 0 },
      { regenPct: 0.6, heal: 22, doubleStitch: 0 },
      { regenPct: 0.7, heal: 26, doubleStitch: 1 },
    ],
    ai: { heal: 10, cd: 40 },
  },
  plate: {
    ...head('plate', 'defense', 'fantasy', 'defense', 'Dwarven Plate', 'PLATE',
      'Thick, grumpy armor. More hull, less ouch. BRACE: hunker down and shrug off almost anything for a moment.',
      ['+15% hull · +10 armor · BRACE 3 s', '+22% hull · +15 armor · BRACE 3.5 s', '+30% hull · +20 armor · 4 s · SPIKED'],
      ['spiked', 'Spiked', 'While braced, a ship that bumps into you takes three times the damage and you take none.']),
    gadget: verb('brace', 'BRACE', 'BRACE'),
    cd: 24, dmgMul: 0.25,
    mk: [ // armor is added to the hull's (total capped at 0.6); spiked multiplies the bumper's share (1 = no perk)
      { hullMul: 1.15, armor: 0.10, dur: 3, spiked: 1 },
      { hullMul: 1.22, armor: 0.15, dur: 3.5, spiked: 1 },
      { hullMul: 1.30, armor: 0.20, dur: 4, spiked: 3 },
    ],
    ai: { dur: 3, cd: 25 },
  },
  smoke: {
    ...head('smoke', 'defense', 'pirates', 'defense', 'Smoke & Mirrors', 'SMOKE',
      'Enemies aim worse at you. SMOKESCREEN: poof! They lose their lock and their missiles chase a fake you.',
      ['foes aim 35% worse · 5 s jam', 'foes aim 50% worse · 5.5 s jam', '65% worse · 6 s jam · SUCKER PUNCH'],
      ['suckerPunch', 'Sucker Punch', 'While you sit in your own smoke, your main gun and heavy hit 25% harder.']),
    gadget: verb('smokescreen', 'SMOKESCREEN', 'SMOKE'),
    cd: 28, cloudDur: 6, cloudDrift: 0.25, decoySpeed: 140, decoyLife: 6, jamR: 1400, jamAfter: 1,
    mk: [
      { aimErrMul: 1.35, rocketTurnMul: 0.85, cloudR: 260, jam: 5, suckerPunch: 0 },
      { aimErrMul: 1.5, rocketTurnMul: 0.8, cloudR: 290, jam: 5.5, suckerPunch: 0 },
      { aimErrMul: 1.65, rocketTurnMul: 0.75, cloudR: 320, jam: 6, suckerPunch: 0.25 },
    ],
    ai: { cd: 28 },
  },

  // ---------------------------------------------------------------- drive: passives and maneuvers (10 5.6 to 5.9, 6.2)
  blink: {
    ...head('blink', 'drive', 'men', 'drive', 'Blink Drive', 'BLINK',
      'Warp charges faster. BLINK: pop out of here and into over there. Missiles get very confused.',
      ['warp +40% · BLINK 420', 'warp +60% · BLINK 480', 'warp +80% · 540 · DOUBLE BLINK'],
      ['doubleBlink', 'Double Blink', 'BLINK holds two charges, so you can pop twice in a row.']),
    maneuver: verb('blink', 'BLINK', 'BLINK'),
    cd: 12, minDist: 120, step: 30, invuln: 0.3, blindRockets: 1.2, jam: 1,
    mk: [
      { warpMul: 1.4, dist: 420, charges: 1 },
      { warpMul: 1.6, dist: 480, charges: 1 },
      { warpMul: 1.8, dist: 540, charges: 2 },
    ],
    ai: { dist: 380, tele: 0.3, cd: 14 },
  },
  springy: {
    ...head('springy', 'drive', 'plush', 'drive', 'Springy Thrusters', 'SPRINGY',
      'Tighter turns, and bumping into things just goes boing. BOING: shove every nearby enemy and missile away.',
      ['turn +15% · BOING 300', 'turn +22% · BOING 340', 'turn +30% · 380 · RETURN TO SENDER'],
      ['returnToSender', 'Return to Sender', 'BOING also flips enemy bolts, pellets and bubbles. They fly straight back and now they are yours!']),
    maneuver: verb('boing', 'BOING', 'BOING'),
    cd: 14, stun: 0.8, flung: 2, kegPush: 300, rocketBlind: 1.5,
    assist: 1.65, bounce: 1.8, // flight assist 1.1 -> 1.65; bounce off bodies 1.45 -> 1.8
    mk: [ // kick at the centre, x (1 - 0.5 s / r) at surface distance s
      { turnMul: 1.15, r: 300, kick: 360, returnToSender: 0 },
      { turnMul: 1.22, r: 340, kick: 400, returnToSender: 0 },
      { turnMul: 1.30, r: 380, kick: 440, returnToSender: 1 },
    ],
    ai: { r: 300, kick: 360, tele: 0.5, cd: 14 },
  },
  ram: {
    ...head('ram', 'drive', 'fantasy', 'drive', 'Ram Prow', 'RAM PROW',
      'A big pointy nose and extra thrust. Bumping a ship hurts you both; RAMMING SPEED hurts only them.',
      ['thrust +12% · RAM x1.0', 'thrust +18% · RAM x1.2', 'thrust +24% · RAM x1.4 · BULL RUSH'],
      ['bullRush', 'Bull Rush', 'A ram that pops its target fills the maneuver right back up.']),
    maneuver: verb('ramspeed', 'RAMMING SPEED', 'RAM SPEED'),
    // 'window' is quoted only so the purity scan (tests/arch) does not read the key as the browser global
    cd: 10, accel: 520, topAdd: 320, turnMul: 0.5, 'window': 0.4, cone: 1.05, // cone: half-angle of the front 120°
    base: TUNE.ramBase, perSpeed: TUNE.ramPerSpeed, relCap: TUNE.ramRelCap, pierce: TUNE.ramPierce, // TUNE owns these (10 §13)
    stationMul: 1.5, // (35 + 0.1 min(rel, 700)) x K x dmgMul
    keep: 0.35, knockBase: 300, knockMin: 80, knockMax: 500, flung: 2,
    mk: [
      { thrustMul: 1.12, dmgMul: 1.0, burst: 0.9, stun: 1.5, bullRush: 0 },
      { thrustMul: 1.18, dmgMul: 1.2, burst: 1.0, stun: 1.75, bullRush: 0 },
      { thrustMul: 1.24, dmgMul: 1.4, burst: 1.1, stun: 2.0, bullRush: 1 },
    ],
    ai: { tele: 0.8, teleFlagship: 1.0, accel: 240, burst: 0.9, breakT: 2.2, trigR: 430, trigCone: 0.25, cd: 16 },
  },
  boosters: {
    ...head('boosters', 'drive', 'pirates', 'drive', 'Getaway Boosters', 'BOOSTERS',
      'A higher top speed for quick exits. AFTERBURN: a burst of speed that leaves a trail of fire behind you.',
      ['speed +12% · AFTERBURN 2.5 s', 'speed +18% · AFTERBURN 2.75 s', 'speed +24% · 3 s · KICK-START'],
      ['kickStart', 'Kick-Start', 'Lighting the AFTERBURN kicks away anyone right behind you and sets them burning.']),
    maneuver: verb('afterburn', 'AFTERBURN', 'AFTERBURN'),
    cd: 16, accel: 420, topAdd: 320,
    puffEvery: 0.12, puffR: 40, puffLife: 4, puffDps: 12, trailBurnDur: 4, // puff damage 12 x K per second
    mk: [ // trailBurn x K per second; Kick-Start: within kickR inside the rear kickCone (half-angle), kick u/s
      { vmaxMul: 1.12, dur: 2.5, trailBurn: 8, kickR: 0, kickCone: 0, kick: 0 },
      { vmaxMul: 1.18, dur: 2.75, trailBurn: 10, kickR: 0, kickCone: 0, kick: 0 },
      { vmaxMul: 1.24, dur: 3.0, trailBurn: 12, kickR: 160, kickCone: 1.05, kick: 300 },
    ],
    ai: { cd: 15, tele: 0.4 },
  },
};

// techMk(id, mk): the entry's fixed fields merged with one mark's numbers, precomputed and frozen.
// Plasma has one mark; any mark outside 1..3 reads the nearest one. Unknown ids give null.
const MARKS = {};
for (const id of Object.keys(TECH)) {
  const e = TECH[id];
  MARKS[id] = e.mk.map((m) => Object.freeze({ ...e, ...m }));
}
export function techMk(id, mk) {
  const m = MARKS[id];
  if (!m) return null;
  return m[Math.min(m.length, Math.max(1, mk | 0)) - 1];
}

// The purchase gate of 10 8.3 and 40 5.6, minus gold and words (the campaign owns both). Pure.
// tech: { gun, heavy, defense, drive } of the hull (null or { id, mk }); tier: the faction's tier;
// marksSold: the marks this planet fits ([1, 2, 3] at a lab world and the port, [1] at a yard world).
// Returns { state, mk } for the faction's item on that line: state is 'buy', 'max', 'locked-rep',
// 'locked-line' or 'locked-yard' (first failing rule wins, 40 5.6 order); mk is the next mark (0 when max).
const TIER_RANK = { HOSTILE: 0, WARY: 1, NEUTRAL: 2, FRIENDLY: 3, ALLIED: 4 };
const NEED = [2, 3, 4]; // Mk I NEUTRAL, Mk II FRIENDLY, Mk III ALLIED
export function techGate(tech, line, faction, tier, marksSold = [1, 2, 3]) {
  const id = TECH_GRID[line][faction];
  const have = tech && tech[line];
  const rank = TIER_RANK[tier] ?? 0;
  const mk = have && have.id === id ? have.mk + 1 : 1;
  if (rank < NEED[0]) return { state: 'locked-rep', mk };
  if (have && have.id !== id) return { state: 'locked-line', mk: 1 };
  if (mk > 3) return { state: 'max', mk: 0 };
  if (!marksSold.includes(mk)) return { state: 'locked-yard', mk };
  if (rank < NEED[mk - 1]) return { state: 'locked-rep', mk };
  return { state: 'buy', mk };
}

// Gold back for stripping a line (10 8.3 rule 5): free items (paid 0) refund nothing.
export const techRefund = (entry, rate) => (entry ? Math.floor((entry.paid || 0) * rate) : 0);

// Every line combat says or floats (10 §2, §3, §5, §6, §9, 10.4). { text, role, tone, verb }: one role at most
// 64 characters, 'all' at most 120 (70 3.11); verb is the control whose key chip the HUD shows (40 7.1 tokens).
// Keys: the status, cell and reactor lines; 'denied.<what>.<reason>' (only reasons that speak; the event always
// fires); 'gadget.<id>' the engineer's line on use; 'shout.<id>' the verb that floats over the ship on use;
// 'float.<status>' over an enemy; 'callout.<what>' the contact words (the HUD adds the number); '{name}' is the
// neutral ship's name.
const L = (text, role, tone = 'warn', verb = null) => ({ text, role, tone, verb });
export const COMBAT_LINES = {
  onFire: L('WE\'RE ON FIRE! Engineer, hold REPAIR to put it out!', 'eng', 'warn', 'repair'),
  bubbledMan: L('BUBBLED! Helm, use your maneuver to pop free!', 'helm', 'warn', 'maneuver'),
  bubbledNoMan: L('BUBBLED! Hang on, it will pop in a moment.', 'helm'),
  stunned: L('STUNNED!', 'all'),
  jammed: L('JAMMED! Can\'t lock on. Aim by eye!', 'weapons'),
  cellBurned: L('Energy cell burned: shields and guns recharged!', 'eng', 'good'),
  cellSaved: L('Shields and guns are already full. Saving the cell!', 'eng', 'info'),
  cellNone: L('No energy cells left!', 'eng'),
  reactorPower: L('Reactor OFFLINE. Power is locked until it is repaired!', 'eng', 'warn', 'repair'),
  reactorFocus: L('Reactor OFFLINE. Shield focus is stuck until it is repaired!', 'eng', 'warn', 'repair'),
  ramWarn: L('Enemy is RAMMING! Dodge!', 'helm'),
  neutralShot: L('{name}: "Hey! Watch where you\'re shooting!"', 'weapons'),
  neutralBump: L('{name}: "Hey! Watch it!"', 'helm'),
  'arcDown.fore': L('FORE SHIELD DOWN!', 'all'),
  'arcDown.aft': L('AFT SHIELD DOWN!', 'all'),

  'denied.gun.offline': L('MAIN GUN OFFLINE! Engineer, fix it!', 'weapons'),
  'denied.heavy.offline': L('HEAVY station OFFLINE! Engineer, fix it!', 'weapons'),
  'denied.heavy.cooldown': L('Heavy weapon reloading.', 'weapons', 'info'),
  'denied.heavy.energy': L('Not enough gun energy! More GUNS power, please.', 'weapons'),
  'denied.heavy.ordnance': L('Out of ordnance! Buy more at a planet\'s Stores.', 'weapons'),
  'denied.gadget.offline': L('REACTOR offline: the gadget is stuck!', 'eng'),
  'denied.gadget.cooldown': L('Gadget still charging. More SHIELDS power speeds it up.', 'eng', 'info'),
  'denied.maneuver.offline': L('ENGINE offline: no fancy flying!', 'helm'),
  'denied.maneuver.cooldown': L('Maneuver still charging. More ENGINES power speeds it up.', 'helm', 'info'),
  'denied.maneuver.blocked': L('BLINK blocked: something\'s in the way!', 'helm'),

  'gadget.overcharge': L('OVERCHARGE! Shields going bonkers!', 'eng', 'good'),
  'gadget.patchup': L('PATCH-UP! The stitch-bots are on it.', 'eng', 'good'),
  'gadget.brace': L('BRACE! Hold on to your snacks!', 'eng', 'good'),
  'gadget.smokescreen': L('SMOKESCREEN! Poof!', 'eng', 'good'),

  'shout.overcharge': L('OVERCHARGE!', 'all', 'good'),
  'shout.patchup': L('PATCH-UP!', 'all', 'good'),
  'shout.brace': L('BRACE!', 'all', 'good'),
  'shout.smokescreen': L('SMOKESCREEN!', 'all', 'good'),
  'shout.blink': L('BLINK!', 'all', 'good'),
  'shout.boing': L('BOING!', 'all', 'good'),
  'shout.ramspeed': L('RAMMING SPEED!', 'all', 'good'),
  'shout.afterburn': L('AFTERBURN!', 'all', 'good'),

  'float.burn': L('ON FIRE!', 'all', 'good'),
  'float.bubbled': L('TRAPPED!', 'all', 'good'),
  'float.stun': L('???', 'all', 'good'),
  'float.jammed': L('WHERE\'D THEY GO?', 'all', 'good'),

  'callout.collision': L('COLLISION', 'all'),
  'callout.crash': L('CRASH', 'all'),
  'callout.bounce': L('BOUNCE!', 'all', 'info'),
  'callout.ram': L('RAM!', 'all', 'good'),
  'callout.rammed': L('RAMMED!', 'all'),
  'callout.bonk': L('BONK!', 'all', 'good'),
};

// Static tables are frozen all the way down (90 §2): a stray write throws in module code.
const deepFreeze = (o) => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};
for (const t of [TECH_GRID, TECH_PRICE, CLASS_PRICE, ORDNANCE, FOCUS_SHARE, TECH, COMBAT_LINES, MARKS]) deepFreeze(t);
