// The 23 non-story mission templates (30 §3), with every string. Pure data, no imports (90 1.1 rule 4).
// Schema: 30 1.3, 1.5, 1.7, 1.8 and 90 2.6. Where 30 gives a behaviour only in prose, these forms are used (and
// mstory.js uses them too); spawns.js and missions.js read the vars, spawn specs and stage fields, complications.js
// and objectives.js the complications and beats.
//
// TEMPLATE  war: { title, brief, say: { <stageId>: { <beat>: line } } }: used instead when a 'pirates' target
//   resolved to a war faction (c_bounty's grudge match).
// VARS  { angle: <planet> } is a number (a clear direction round that planet); orbit / sun / belt `ang` may be
//   the name of an earlier number var; `turn: rad` is added to any resolved angle; site 'rs' is the story dock
//   planet and prefer 'dock' is 'out' turned by c.story.dockAng; a numeric `dir` is radians from 'out'.
// SPAWN SPECS (stage.spawn / respawn)  n: a count or a level table (8 numbers, read with lvl at the effective
//   level); minL / maxL: only at those levels; ship: a type or a list of types (one ship each); name / skin: a
//   string or a list (ship i takes entry i); squad: [shape, delta] or a literal list of types; off: the group
//   centre this far beyond `at` from the crew (negative: the near side); offs: [[out, tangent], ...] per ship;
//   spread: ring radius; home: '@tag' or a var (a live point); homeR: a number or [lo, hi] over the ships;
//   lane: [a, b] + gap + speed (haul back and forth); circle: { r, speed | speedOfPlayer, dir } (fly round `at`);
//   escort: { of: '@tag', offs: [[fwd, side], ...] }; hpMul / dmgMul: a number or an MT key ('wardHp',
//   'sparDmg'); speedMul (x top speed), focus (shield focus), spare (into hint.spare), face: 'tangent'.
//   Pickups: orbit: { alt: [lo, hi] } round the `at` planet (the lowest `hidden` are the hidden ones), over
//   (seconds to toss them out), popped (n when m.keep.popped).
// COMPLICATIONS  minL / maxL level gates; counts as plain level tables; squads [shape, delta] with atLeast (a
//   type); ambush / reinforce take ship + n or squad, and spawn flags (hunter, spar, tag, name, ...); `from` may
//   be a ref (a var to come from); allies take ships: [{ types: [...] | ship, ... }] placed at the comp's at /
//   off (300 on the near side by default); sentries ships take circle: R + dir + speed, arc: { r, gap, sweep },
//   follow: { tag, off: [[fwd, side]] }, or a placed spec (struct); type 'say' only speaks its beat.
// LINES  a string (whole crew) or { role, text } (one station); a list is said in order (missions.js beats) or
//   picked from at random (complication beats). Beats: pending, start, done (popped instead when the mark was
//   popped), fail, and bossHello's greeting (missions.js); every complication's `say`, alarm, cloud, bonk, zap,
//   flareOver[n], shieldsDown, shieldsUp, byLost (complications.js); gate<n>, half, point<n>, honest, found,
//   kill<n>, wave<n>, got<n>, disabled, boarding, limping, wait, antics, weak (objectives.js).
// Also read: p.to on a stealth stage (st_pir_1), turn `speed`, { on: 'mine', tag }.
// BALANCE PASS (90 9.6, 30 7.2 steps 2 and 3, from the missions sweep, ok and kid bots, 12 seeds): squads one
// step up in c_delivery, c_patrol, c_convoy, c_bounty, plush_parade, quill_lamp and two in c_battle (more ships,
// longer fights, with the kid's first try held); one step down in c_siege and pir_heist (the kid, or even the ok
// crew, lost too many first tries); sturdier friends where the kid lost the ward or convoy rather than the fight:
// c_distress's ward x4.5 and quill_lamp's x3 (was MT.wardHp, 2), plush_parade floats x2.4 (1.6), the Lifeboat x6 (4);
// griz_honey sends one more honey hunter at every level.
// BALANCE ROUND II (D42; MT.scrap about doubled at levels 3 to 8): one more step from level 3 in c_patrol's
// nibblers and the c_salvage and hop_egghunt ambushes, c_convoy's first ambush up a step to level 5; c_battle back
// to one step from level 4; sturdier friends where the sweep lost them under the heavier fire (c_convoy x2.8 / x4.5
// from level 6, c_distress's ward x4.5 / 5.5 / 7.5 / 10 / 16 at levels 1-2 / 3-5 / 6 / 7 / 8, quill_lamp's lighthouse x3 / 7 / 9 at 5- /
// 6-7 / 8, plush_parade floats x2.8 / 6 from level 7, the Lifeboat x8 / 12 / 16 at 5- / 6 / 7+); softer guns where
// the kid lost most first tries to one source: c_siege's fort, turrets and guards (x0.45, x0.6), pir_heist's escort
// (x0.6), bambu_pillow's pillow pilots (x0.7), griz_honey's bees (x0.45, one fewer from level 5).

const PI = Math.PI;

// Faction-pool and signature templates weigh 2 (30 5.3); c_delivery is 3.
export const TEMPLATES = deep({
  // ---------------------------------------------------------------- 3.1 common pool

  c_delivery: {
    id: 'c_delivery', pool: 'common', faction: null, planet: null, givers: null,
    lv: [1, 8], heat: 1, minTier: 'WARY', weight: 3,
    target: 'pirates', repGiver: 1, repTarget: 0, shine: ['helm'], main: 'deliver',
    title: 'Special Delivery',
    brief: '{hello} Carry {cargo} to {dest} and hail the planet when you arrive. It is too wobbly for warp, so you will have to fly it by hand. Somebody has been sniffing around the cargo lanes.',
    gold: 55, bonusGold: 20,
    vars: {
      dest: { planet: 'friendly', not: ['target'] },
      cargo: { cargo: true },
      par: { dist: ['giverPlanet', 'dest'], base: 45, per: 200 },
    },
    stages: [{
      id: 'carry', obj: 'deliver', at: 'dest', arriveR: 0,
      p: { to: 'dest', how: 'hail' },
      comps: [
        { type: 'ambush', when: { dist: [2200, 5200] }, squad: ['std', 1], faction: 'target', from: 'ahead', of: 'player',
          dist: 1300, aim: 'player', say: 'ambush' },
      ],
      hud: 'Deliver to {dest} and hail',
      say: {
        start: 'Cargo aboard: {cargo}. Too wobbly for warp, so fly it by hand!',
        // one line for both cases of 30 3.1: "The Pirates!" or "The Men!"
        ambush: 'The {F}! They want the {cargo}!',
        done: 'The {cargo}! Finally! Here is {gold} gold. You have no idea how long we have waited for this.',
      },
    }],
    bonus: { kind: 'fast', secs: 'par', stage: null, text: 'Express delivery: under {par} seconds' },
    noWarp: 'Cargo too fragile to warp',
  },

  c_patrol: {
    id: 'c_patrol', pool: 'common', faction: null, planet: null, givers: null,
    lv: [1, 5], heat: 1, minTier: 'WARY', weight: 2,
    target: 'pirates', repGiver: 1, repTarget: 1, shine: ['helm'], main: 'goto',
    title: 'Buoy Patrol',
    brief: '{hello} Our four navigation buoys need a check-up. Fly through each ring around {planet}, in order. Buoy number four keeps reporting "nibbling noises". Please look into the nibbling.',
    gold: 60, bonusGold: 20,
    vars: {
      a0: { angle: 'giverPlanet' },
      G1: { orbit: 'giverPlanet', alt: 350, ang: 'a0' },
      G2: { orbit: 'giverPlanet', alt: 800, ang: 'a0', turn: PI / 2 },
      G3: { orbit: 'giverPlanet', alt: 350, ang: 'a0', turn: PI },
      G4: { orbit: 'giverPlanet', alt: 800, ang: 'a0', turn: 3 * PI / 2 },
    },
    stages: [{
      id: 'rings', obj: 'goto', at: 'G1', arriveR: 0,
      p: { gates: ['G1', 'G2', 'G3', 'G4'], gateR: 170, skin: 'buoy' },
      comps: [{ type: 'timer', secs: 45, kind: 'bonus' }],
      hud: 'Fly through the buoy rings', countLabel: 'rings',
      say: {
        start: 'Four buoys, four rings, in order. Mind the gravity: it bends your line.',
        gate2: 'Buoy two says hello. Buoy two says that to everyone.',
      },
    }, {
      id: 'nibblers', obj: 'destroy', at: 'G4', arriveR: 0,
      p: { tag: 'obj' },
      spawn: [
        { squad: ['std', 1], maxL: 2, faction: 'target', team: 'E', tag: 'obj', at: 'G4', off: 1100, mode: 'guard', home: 'G4', homeR: 300 },
        { squad: ['std', 2], minL: 3, faction: 'target', team: 'E', tag: 'obj', at: 'G4', off: 1100, mode: 'guard', home: 'G4', homeR: 300 },
      ],
      hud: 'Chase off the buoy nibblers',
      say: {
        start: 'Uh oh. Somebody is nibbling on buoy number four!',
        done: 'Nibblers gone. Buoys happy. Buoy two says hello again.',
      },
    }],
    bonus: { kind: 'fast', secs: 45, stage: 'rings', text: 'All four rings in 45 seconds' },
    noWarp: null,
  },

  c_salvage: {
    id: 'c_salvage', pool: 'common', faction: null, planet: null, givers: null,
    lv: [1, 6], heat: 1, minTier: 'WARY', weight: 2,
    target: 'pirates', repGiver: 1, repTarget: 1, shine: ['helm', 'eng'], main: 'collect',
    title: 'Lost and Found',
    brief: '{hello} A freighter sneezed near {planet} and dropped seven crates. Scoop up at least five and bring them home. A couple rolled under the couch, so to speak: more RADAR power helps you spot them.',
    gold: 65, bonusGold: 25,
    vars: { A: { site: 'giverPlanet', r: [1500, 1900] } },
    stages: [{
      id: 'grab', obj: 'collect', at: 'A',
      p: { tag: 'pod', need: 5 },
      spawn: [{ prop: 'pickup', n: 7, tag: 'pod', at: 'A', scatter: 650, skin: 'crate', hidden: 2, drift: 15 }],
      comps: [
        { type: 'thieves', when: { prog: 0.4 }, n: [1, 1, 2, 2, 3, 3, 3, 3], from: 1400, exit: 2200, faction: 'target', name: 'Scavenger', say: 'thieves' },
        { type: 'ambush', when: { prog: 0.6 }, maxL: 2, squad: ['std', -1], faction: 'target', from: 'flank', dist: 1300, aim: 'player', say: 'ambush' },
        { type: 'ambush', when: { prog: 0.6 }, minL: 3, squad: ['std', 0], faction: 'target', from: 'flank', dist: 1300, aim: 'player', say: 'ambush' },
      ],
      hud: 'Scoop up the crates', countLabel: 'crates',
      say: {
        start: 'Seven crates out there. We need five. Finders keepers does NOT apply.',
        thieves: "Scavengers! Those crates are ours! Well, somebody's!",
        ambush: 'And they brought friends. Rude.',
      },
    }, {
      id: 'home', obj: 'deliver', at: 'giverPlanet', arriveR: 0,
      p: { to: 'giverPlanet', how: 'hail' },
      hud: 'Hail {planet} to hand them in',
      say: { done: 'Every crate counted. You may keep the bubble wrap.' },
    }],
    bonus: { kind: 'count', tag: 'pod', n: 7, text: 'Bring back all seven crates' },
    noWarp: null,
  },

  // The worked example of 90 2.6, verbatim.
  c_convoy: {
    id: 'c_convoy', pool: 'common', faction: null, planet: null, givers: null,
    lv: [2, 8], heat: 2, minTier: 'WARY', weight: 2,
    target: 'pirates', repGiver: 1, repTarget: 1, shine: ['weapons', 'eng'], main: 'escort',
    title: 'Convoy Duty',
    brief: '{hello} Convoy {callsign} is hauling {cargo} to the jump point. They are slow, nervous, and delicious to raiders. Stay close and get at least one freighter there in one piece.',
    gold: 85, bonusGold: 30,
    vars: {
      R1: { orbit: 'giverPlanet', alt: 500 },
      R2: { rel: 'R1', d: 1300, dir: 'out' },
      R3: { rel: 'R1', d: 3100, dir: 'out' },
      callsign: { pick: ['Buttercup', 'Wobble', 'Biscuit', 'Noodle', 'Pudding'] },
      cargo: { cargo: true },
    },
    stages: [{
      id: 'walk', obj: 'escort', at: 'R1', arriveR: 900, checkpoint: true,
      p: { tag: 'convoy', route: ['R2', 'R3'], speed: 90, slow: 35, leash: 1100, need: 1 },
      spawn: [
        { ship: 'freighter', n: 2, maxL: 5, faction: 'giver', team: 'P', tag: 'convoy', at: 'R1', spread: 120, hpMul: 2.8, name: '{callsign}', mode: 'haul' },
        { ship: 'freighter', n: 2, minL: 6, faction: 'giver', team: 'P', tag: 'convoy', at: 'R1', spread: 120, hpMul: 4.5, name: '{callsign}', mode: 'haul' },
      ],
      respawn: [], carry: false,
      comps: [
        { type: 'ambush', when: { prog: 0.3 }, maxL: 5, squad: ['std', 1], faction: 'target', from: 'ahead', of: 'convoy',
          dist: 1200, aim: 'protect', say: 'ambush1' },
        { type: 'ambush', when: { prog: 0.3 }, minL: 6, squad: ['std', 0], faction: 'target', from: 'ahead', of: 'convoy',
          dist: 1200, aim: 'protect', say: 'ambush1' },
        { type: 'ambush', when: { prog: 0.7 }, squad: ['swarm', 1], faction: 'target', from: 'behind', of: 'convoy',
          dist: 1200, aim: 'protect', say: 'ambush2' },
      ],
      hud: 'Walk the convoy to the jump point',
      countLabel: 'safe',
      say: {
        start: 'This is convoy {callsign}. We are slow, we are nervous, and we are full of {cargo}.',
        ambush1: 'Raiders ahead! {callsign} is hiding behind you.',
        ambush2: 'More of them, behind us! Why is it always behind us?',
        done: 'Jump point reached. {callsign} out. You were very brave. We were very loud.',
      },
    }],
    bonus: { kind: 'allAlive', tag: 'convoy', text: 'Both freighters make the jump' },
    noWarp: null,
  },

  c_distress: {
    id: 'c_distress', pool: 'common', faction: null, planet: null, givers: null,
    lv: [2, 8], heat: 2, minTier: 'WARY', weight: 2,
    target: 'pirates', repGiver: 1, repTarget: 1, shine: ['weapons', 'eng'], main: 'defend',
    title: 'Mayday!',
    brief: '{hello} One of our freighters is stuck near {planet} with a broken engine and raiders circling. Keep it safe while the crew fixes things, then walk it to the jump point.',
    gold: 80, bonusGold: 30,
    vars: {
      A: { site: 'giverPlanet', r: [1900, 2400] },
      J: { rel: 'A', d: 1500, dir: 'out' },
    },
    stages: [{
      id: 'hold', obj: 'defend', at: 'A',
      p: { tag: 'ward', waves: [{ squad: ['std', -1] }, { squad: ['swarm', 0] }, { squad: ['std', 0] }], gap: 8, aimFirst: 'protect' },
      spawn: [
        ...[[1, 2, 4.5], [3, 5, 5.5], [6, 6, 7.5], [7, 7, 10], [8, 8, 16]].map(([minL, maxL, hpMul]) => ({ ship: 'freighter', n: 1, minL, maxL, faction: 'giver', team: 'P',
          tag: ['ward', 'convoy'], at: 'A', hpMul, mode: 'park', home: 'A', latch: { engine: 'off' }, name: 'Stuck Freighter' })),
      ],
      hud: 'Guard the stuck freighter', countLabel: 'waves',
      say: {
        start: 'Mayday! Our engine made a noise like a sad trombone and now we are stuck.',
        wave2: 'Here they come again! Do the pew-pew thing!',
        wave3: 'Last lot! Probably! We are not good at counting!',
        done: 'Engine fixed! It was a sock. There was a sock in the engine.',
      },
    }, {
      id: 'walk', obj: 'escort', at: 'A', arriveR: 0, checkpoint: true, carry: true,
      p: { tag: 'convoy', route: ['J'], speed: 70, slow: 35 },
      respawn: [
        ...[[1, 2, 4.5], [3, 5, 5.5], [6, 6, 7.5], [7, 7, 10], [8, 8, 16]].map(([minL, maxL, hpMul]) => ({ ship: 'freighter', n: 1, minL, maxL, faction: 'giver', team: 'P',
          tag: ['ward', 'convoy'], at: 'A', hpMul, hull: 1, mode: 'haul', name: 'Stuck Freighter' })),
      ],
      comps: [
        { type: 'turn', when: { on: 'start' }, tag: 'ward', latch: { engine: 'free' } },
        { type: 'ambush', when: { prog: 0.5 }, squad: ['swarm', -1], faction: 'target', from: 'behind', of: 'convoy',
          dist: 1200, aim: 'protect', say: 'ambush' },
      ],
      hud: 'Walk it to the jump point',
      say: {
        ambush: 'They are back for the sock!',
        done: 'Home safe. We will never speak of the sock.',
      },
    }],
    bonus: { kind: 'wardHull', tag: 'ward', frac: 0.5, text: 'Keep the freighter above half hull' },
    noWarp: null,
  },

  c_bounty: {
    id: 'c_bounty', pool: 'common', faction: null, planet: null, givers: null,
    lv: [3, 8], heat: 3, minTier: 'WARY', weight: 2,
    target: 'pirates', repGiver: 1, repTarget: 1, shine: ['weapons', 'helm'], main: 'destroy',
    title: 'Wanted: {captainShort}',
    brief: '{hello} The pirate {captain} has been stealing desserts across the galaxia. Hunt them down near {tp}. Fair warning: when it goes badly, {captain} runs. Knock out the ENGINE and they cannot.',
    gold: 90, bonusGold: 30,
    vars: {
      tp: { planet: 'target' },
      A: { site: 'tp', r: [1700, 1700] },
      X: { rel: 'A', d: 2500, dir: 'out' },
      captain: { name: 'target' },
    },
    stages: [{
      id: 'hunt', obj: 'destroy', at: 'A',
      p: { tag: 'obj', count: 1 },
      spawn: [
        { ship: 'frigate', n: 1, faction: 'target', team: 'E', tag: 'obj', at: 'A', name: '{captain}', mode: 'guard', home: 'A', opts: { boss: true } },
        { squad: ['std', -1], faction: 'target', team: 'E', tag: 'escort', at: 'A', mode: 'guard', home: 'A' },
      ],
      comps: [
        { type: 'flee', when: { hull: 0.35, tag: 'obj' }, tag: 'obj', to: 'X', speedOfPlayer: 0.8, focus: 'aft', say: 'flee' },
        { type: 'say', when: { hull: 0.35, tag: 'obj' }, say: 'run' },
      ],
      hud: 'Defeat {captainShort}',
      say: {
        start: "{captain}: \"You'll never take my desserts!\"",
        flee: '{captain}: "On second thought, keep ONE dessert. Bye!"',
        run: { role: 'weapons', text: 'They are running! Target the ENGINE!' },
        done: '{captain}: "Fine. FINE. The pudding is in the cargo hold."',
        fail: '{captain} got away, cackling. Word is they are already back at the hideout.',
      },
    }],
    bonus: { kind: 'part', tag: 'obj', part: 'engine', text: "Knock out the captain's ENGINE" },
    noWarp: null,
    // 30 calls the grudge title 'Grudge Match: {captainShort}'; with the longest name that runs past 26 characters.
    war: {
      title: 'Grudge: {captainShort}',
      brief: '{captain} of the {F} called our captain a "space potato". Find them near {tp} and settle it. They run when they are losing: aim for the ENGINE.',
      say: { hunt: { start: '{captain}: "Space potato! I said what I said!"' } },
    },
  },

  c_battle: {
    id: 'c_battle', pool: 'common', faction: null, planet: null, givers: ['men', 'plush', 'fantasy'],
    lv: [2, 8], heat: 3, minTier: 'NEUTRAL', weight: 2,
    target: 'foe', repGiver: 1, repTarget: 1, shine: ['helm', 'weapons', 'eng'], main: 'destroy',
    title: 'Hold the Line',
    brief: '{hello} A {F} attack fleet is closing on {planet}. Join the {giver} defenders and send every enemy ship packing. Watch for the big escort with the glowing nose: all shield in front, all soft behind.',
    gold: 95, bonusGold: 30,
    vars: { A: { site: 'giverPlanet', r: [2300, 2300] } },
    stages: [{
      id: 'clash', obj: 'destroy', at: 'A',
      p: { tag: 'obj' },
      spawn: [
        { squad: ['guard', 2], maxL: 3, faction: 'target', team: 'E', tag: 'obj', at: 'A', off: 500, mode: 'guard', home: 'A' },
        { squad: ['guard', 1], minL: 4, faction: 'target', team: 'E', tag: 'obj', at: 'A', off: 500, mode: 'guard', home: 'A' },
      ],
      comps: [
        // std(L-1), at least one scout, 300 on the near side, a level up, damage x 1.3 (the allies defaults)
        { type: 'allies', when: { on: 'start' }, squad: ['std', -1], lv: 1, dmgMul: 1.3 },
        { type: 'say', when: { dist: [0, 1600] }, minL: 4, say: 'bulwark' },
        { type: 'reinforce', when: { left: 1, tag: 'obj' }, squad: ['swarm', 1], faction: 'target', tag: 'obj', say: 'reinforce' },
      ],
      hud: 'Destroy the {F} fleet',
      say: {
        start: 'The fleets are engaging! Destroy every enemy ship.',
        bulwark: { role: 'helm', text: 'That big one is all shield up front. Get behind it!' },
        reinforce: 'Second wave coming around the far side!',
        done: 'They are running! {planet} is safe. Somebody put the kettle on.',
      },
    }],
    bonus: { kind: 'allyAlive', text: 'At least one defender still flying' },
    noWarp: null,
  },

  c_siege: {
    id: 'c_siege', pool: 'common', faction: null, planet: null, givers: null,
    lv: [4, 8], heat: 3, minTier: 'NEUTRAL', weight: 2,
    target: 'foe', repGiver: 1, repTarget: 1, shine: ['weapons', 'helm'], main: 'destroy',
    title: 'Knock Knock',
    brief: '{hello} The {F} have parked a fort near {tp} and it is hogging the lane. Its shield comes from the generators around it: pop those first, then knock the fort down. Its guns cannot chase you, so pick your distance. Knock knock.',
    gold: 95, bonusGold: 30,
    vars: {
      tp: { planet: 'target' },
      A: { site: 'tp', r: [1700, 1700] },
    },
    stages: [{
      id: 'gens', obj: 'destroy', at: 'A',
      p: { tag: 'gen' },
      spawn: [
        { struct: 'outpost', faction: 'target', team: 'E', tag: 'keep', at: 'A', garrison: 'default', dmgMul: 0.45, turretFlags: { dmgMul: 0.45 } },
        // balance pass: std(L-3), the keep's turrets are the fight (sweep: at std(L-2) a kid crew won 50% at L5)
        { squad: ['std', -3], faction: 'target', team: 'E', tag: 'guard', at: 'A', mode: 'guard', home: 'A', dmgMul: 0.6 },
      ],
      comps: [{ type: 'say', when: { dist: [0, 1100] }, say: 'turrets' }],
      hud: 'Smash the shield generators', countLabel: 'generators',
      advice: { weapons: 'Generators first', helm: 'Stay out of turret range' },
      say: {
        start: 'There is the fort. See the glowing tethers? Follow them to the generators.',
        kill1: 'One generator down! The dome is flickering.',
        turrets: { role: 'helm', text: 'Turrets turn slowly. Stay at the edge of their range.' },
        done: 'The dome is down! Now knock on the front door. Loudly.',
      },
    }, {
      id: 'keep', obj: 'destroy', at: 'A', arriveR: 0, checkpoint: true, carry: true,
      p: { tag: 'keep' },
      respawn: [{ struct: 'outpost', faction: 'target', team: 'E', tag: 'keep', at: 'A', garrison: 'default', gens: 0, dmgMul: 0.45, turretFlags: { dmgMul: 0.45 } }],
      comps: [
        { type: 'reinforce', when: { on: 'start' }, squad: ['swarm', -3], faction: 'target', dmgMul: 0.6, say: 'reinforce' },
      ],
      hud: 'Destroy the outpost',
      advice: { weapons: 'Hit the fort', helm: 'Stay out of turret range' },
      say: {
        reinforce: 'They called for help! Little ones, round the far side!',
        done: "Knock knock. Who's there? Nobody. The fort is gone.",
      },
    }],
    bonus: { kind: 'hull', frac: 0.5, text: 'Never drop below half hull' },
    noWarp: null,
  },

  // ---------------------------------------------------------------- 3.2 the Men: science and order

  men_survey: {
    id: 'men_survey', pool: 'planet', faction: 'men', planet: 'whiskeron', givers: null,
    lv: [2, 8], heat: 2, minTier: 'NEUTRAL', weight: 2,
    target: 'foe', repGiver: 1, repTarget: 1, shine: ['eng', 'helm'], main: 'scan',
    title: 'Sunny Side Up',
    brief: 'The Whiskeron Solar Observatory requires three readings of the sun. Park in each buoy ring with RADAR at 2 or more. Caution: the sun sneezes. When it does, point your strong shield at it. Do not stare at the sun. It is staring at you.',
    gold: 80, bonusGold: 30,
    vars: {
      S1: { sun: 1600, ang: 'toward:giverPlanet', off: -0.5 },
      S2: { sun: 1600, ang: 'toward:giverPlanet' },
      S3: { sun: 1600, ang: 'toward:giverPlanet', off: 0.5 },
    },
    stages: [{
      id: 'scan3', obj: 'scan', at: 'S2',
      p: { pts: ['S1', 'S2', 'S3'], r: 330, secs: 6, sys: 'radar', min: 2, skin: 'buoy' },
      comps: [
        { type: 'flare', first: 12, every: 30, warn: 5, secs: 5, say: 'flare' },
        { type: 'ambush', when: { prog: 0.34 }, squad: ['swarm', -1], faction: 'target', from: 'out', dist: 1300, aim: 'player', say: 'ambush1' },
        { type: 'ambush', when: { prog: 0.67 }, squad: ['std', -1], faction: 'target', from: 'out', dist: 1300, aim: 'player', say: 'ambush2' },
      ],
      hud: 'Scan the sun buoys', countLabel: 'buoys',
      advice: { helm: 'Hover in the ring: sun pulls', eng: 'RADAR 2+ to scan' },
      say: {
        start: 'Three buoys, one enormous sun. It pulls, so keep a little thrust on.',
        flare: 'The sun is winding up a sneeze! Strong shield toward the sun!',
        flareOver: 'Bless you, sun.',
        ambush1: 'A {F} patrol was sunbathing nearby. They are cross.',
        ambush2: 'More sunbathers. Somebody took their towel.',
        done: 'Data received. The sun is, as suspected, hot. Science!',
      },
    }],
    bonus: { kind: 'noHazard', why: 'flare', text: 'No hull damage from sun sneezes' },
    noWarp: null,
  },

  vul_trials: {
    id: 'vul_trials', pool: 'planet', faction: 'men', planet: 'vulpina', givers: null,
    lv: [1, 8], heat: 1, minTier: 'NEUTRAL', weight: 2,
    target: 'none', repGiver: 1, repTarget: 0, shine: ['helm', 'weapons', 'eng'], main: 'goto',
    title: 'The Fox Trot',
    brief: "Welcome to the Vulpina Proving Grounds. Today's test has three parts: flying, shooting, and not falling apart. Please sign the waiver. Then sign the waiver for the waiver.",
    gold: 70, bonusGold: 25,
    vars: {
      a0: { angle: 'giverPlanet' },
      G1: { orbit: 'giverPlanet', alt: 350, ang: 'a0' },
      G2: { orbit: 'giverPlanet', alt: 900, ang: 'a0', turn: PI / 3 },
      G3: { orbit: 'giverPlanet', alt: 350, ang: 'a0', turn: 2 * PI / 3 },
      G4: { orbit: 'giverPlanet', alt: 900, ang: 'a0', turn: PI },
      G5: { orbit: 'giverPlanet', alt: 350, ang: 'a0', turn: 4 * PI / 3 },
      G6: { orbit: 'giverPlanet', alt: 900, ang: 'a0', turn: 5 * PI / 3 },
      A: { site: 'giverPlanet', r: [1500, 1500] },
    },
    stages: [{
      id: 'slalom', obj: 'goto', at: 'G1', arriveR: 0,
      p: { gates: ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'], gateR: 170, skin: 'ring' },
      hud: 'Fly the slalom', countLabel: 'rings',
      say: { start: 'Part one: flying. Six rings. The gravity is provided free of charge.' },
    }, {
      id: 'range', obj: 'destroy', at: 'A',
      p: { tag: 'obj', count: 5 },
      spawn: [
        // drones fly at 60% of a scout's top speed at L 1, +10% a level up to 100% (30 3.2)
        { ship: 'scout', n: 5, faction: 'giver', team: 'E', tag: 'obj', at: 'A', mode: 'drone', home: 'A', homeR: [400, 650], spread: 520,
          passive: true, noBounty: true, speedMul: [0.6, 0.7, 0.8, 0.9, 1, 1, 1, 1], name: 'Target Drone' },
        { ship: 'scout', n: 2, faction: 'giver', team: 'N', tag: 'inspector', at: 'A', mode: 'drone', home: 'A', homeR: 500, spread: 500,
          passive: true, noBounty: true, spare: true, name: 'INSPECTOR', skin: 'inspector' },
      ],
      comps: [{ type: 'say', when: { on: 'provoked', tag: 'inspector' }, say: 'inspector' }],
      hud: 'Pop the target drones', countLabel: 'drones',
      advice: { weapons: 'Brackets only. No clipboards!' },
      say: {
        start: 'Part two: shooting. Bracketed drones only. The ones with clipboards are inspectors. Do NOT pop an inspector.',
        inspector: 'The inspector is filling in a form about you.',
      },
    }, {
      id: 'stress', obj: 'survive', at: 'A', arriveR: 0,
      p: { secs: 40, zone: { r: 700 } },
      spawn: [{ struct: 'turret', n: [2, 2, 2, 3, 3, 3, 3, 3], faction: 'giver', team: 'E', tag: 'tester', at: 'A', spread: 500,
        spar: true, name: 'Test Turret' }],
      comps: [{ type: 'zap', first: 4, every: [9, 9, 9, 7, 7, 7, 7, 7] }],
      hud: 'Stay in the test zone',
      say: {
        start: 'Part three: not falling apart. Engineer, this one is yours. Things will spark.',
        done: 'PASSED! Your certificate is in the post. The certificate is also a form.',
      },
    }],
    bonus: { kind: 'fast', secs: 150, stage: null, text: 'Certified in under 150 seconds' },
    noWarp: null,
  },

  men_inspect: {
    id: 'men_inspect', pool: 'faction', faction: 'men', planet: null, givers: null,
    lv: [2, 8], heat: 2, minTier: 'NEUTRAL', weight: 2,
    target: 'pirates', repGiver: 1, repTarget: 1, shine: ['weapons', 'helm'], main: 'disable',
    title: 'Routine Inspection',
    brief: 'Three freighters are on the trade lane near {planet}. Regulations require a scan of each: fly close with RADAR at 2 or more. If one turns out to be a smuggler, stop it. "Stop" means ENGINE. It does not mean explode.',
    gold: 85, bonusGold: 30,
    vars: {
      A: { site: 'giverPlanet', r: [2000, 2000] },
      E1: { rel: 'A', d: 1500, dir: 'tangent' },
      E2: { rel: 'A', d: -1500, dir: 'tangent' },
      X: { rel: 'A', d: 6000, dir: 'tangent' },
    },
    stages: [{
      id: 'scan3', obj: 'scan', at: 'A',
      p: { tag: 'lane', r: 380, secs: 4, sys: 'radar', min: 2, reveal: [2, 3] },
      spawn: [{ ship: 'freighter', n: 3, faction: 'giver', team: 'N', tag: 'lane', at: 'E1', lane: ['E1', 'E2'], gap: 600,
        speed: 70, mode: 'haul', spare: true, noBounty: true, name: 'Trade Freighter' }],
      hud: 'Scan the freighters', countLabel: 'scanned',
      advice: { weapons: 'No shooting. Yet.' },
      say: {
        start: 'Three freighters. Scan each one. Do NOT shoot anyone. Yet.',
        honest: 'Scan says: socks. Declared cargo: socks. All in order.',
        found: 'Scan says: 400 squeaky toys. Declared: ZERO squeaky toys. SMUGGLER!',
      },
    }, {
      id: 'stop', obj: 'disable', at: 'A', arriveR: 0, checkpoint: true, carry: true,
      p: { tag: 'mark', parts: ['engine'], board: { r: 260, secs: 5, relMax: 140 } },
      respawn: [{ ship: 'freighter', n: 1, faction: 'giver', team: 'E', tag: 'mark', at: 'A', capture: true, hpMul: 1.5, name: 'Smuggler' }],
      comps: [
        { type: 'turn', when: { on: 'start' }, tag: 'mark', team: 'E', flags: { capture: true }, hpMul: 1.5, name: 'Smuggler' },
        { type: 'flee', when: { on: 'start' }, tag: 'mark', to: 'X', speedOfPlayer: 0.55 },
        // bodyguards 500 out: the crew is right beside the smuggler when the scan gives it away
        { type: 'ambush', when: { on: 'start' }, squad: ['std', -1], faction: 'target', from: 'flank', of: 'player', dist: 500, aim: 'player' },
      ],
      hud: 'Stop the smuggler: ENGINE only',
      advice: { weapons: 'Target ENGINE, then STOP', helm: 'Get alongside, match speed' },
      say: {
        disabled: 'Engine out! Now pull alongside and hold still for the boarding party.',
        done: 'Boarding party aboard. They found the squeaky toys. All 400. It is very noisy in there.',
        fail: 'The smuggler slipped away. Another one just tried the same trick. Go!',
      },
    }],
    bonus: { kind: 'clean', tag: 'mark', frac: 0.6, text: 'Board it with 60% hull or more' },
    noWarp: null,
  },

  men_quiet: {
    id: 'men_quiet', pool: 'faction', faction: 'men', planet: null, givers: null,
    lv: [3, 8], heat: 2, minTier: 'FRIENDLY', weight: 2,
    target: 'foe', repGiver: 1, repTarget: 1, shine: ['eng', 'helm'], main: 'stealth',
    title: 'Quiet, Please',
    brief: 'The {F} have built an outpost near {tp} and we would like to know what it is saying. Sneak in, listen, sneak out. Run quiet: 2 pips or fewer in GUNS + ENGINES, and no shooting. RADAR and SHIELDS are silent. RADAR is your friend.',
    gold: 95, bonusGold: 35,
    vars: {
      tp: { planet: 'target' },
      A: { site: 'tp', r: [1500, 1500] },
      P: { rel: 'A', d: 420, dir: 'out' },
      X: { rel: 'A', d: 2600, dir: 'out' },
    },
    stages: [{
      id: 'sneak', obj: 'stealth', at: 'P', arriveR: 2400,
      p: { r: 200 },
      comps: [{
        type: 'sentries',
        ships: [
          // the outpost only wakes with the alarm; its two turrets 300 either side listen (P is 516 from both)
          { struct: 'outpost', faction: 'target', tag: ['keep', 'sentry'], at: 'A', gens: 0, turrets: [[0, 300], [0, -300]],
            sentry: { sensorR: 0 }, turretFlags: { sentry: { sensorR: 650 } } },
          { ship: 'scout', n: [2, 2, 2, 2, 3, 3, 4, 4], faction: 'target', tag: 'sentry', at: 'A', circle: 900, dir: 1, speed: 80,
            sentry: { sensorR: 600 } },
        ],
        alarm: { type: 'reinforce', squad: ['std', -1], faction: 'target' },
      }],
      hud: 'Sneak up to the outpost',
      say: {
        start: 'The rings on the ground are what they can hear. Pull your power down and watch them shrink.',
        alarm: 'They spotted us! So much for quiet. Battle stations!',
        done: 'In position. Antenna out. Nobody sneeze.',
      },
    }, {
      id: 'listen', obj: 'scan', at: 'A', arriveR: 0, carry: true,
      p: { tag: 'keep', r: 520, secs: 10, sys: 'radar', min: 2, label: 'LISTENING' },
      hud: 'Listen in: hold still, RADAR up',
      say: { half: 'Recording... they are arguing about whose turn it is to do the dishes.' },
    }, {
      id: 'scram', obj: 'evade', at: 'X', arriveR: 0, carry: true,
      p: { mode: 'reach', r: 400 },
      comps: [
        { type: 'forceAlarm', when: { on: 'start' } }, // quiet: the start line says it
        { type: 'reinforce', when: { on: 'start' }, squad: ['swarm', -1], faction: 'target', from: 'tp', hunter: true },
      ],
      hud: 'They heard us. RUN!',
      say: {
        start: 'They noticed the antenna. Time to go! Shields aft, everything to engines!',
        done: 'Clean getaway. The recording is 90% dishes. Priceless.',
      },
    }],
    bonus: { kind: 'unseen', until: 'scram', text: 'Not spotted until the getaway' },
    noWarp: null,
  },

  // ---------------------------------------------------------------- 3.3 the Plushies: cute chaos

  hop_egghunt: {
    id: 'hop_egghunt', pool: 'planet', faction: 'plush', planet: 'hopperion', givers: null,
    lv: [1, 6], heat: 1, minTier: 'NEUTRAL', weight: 2,
    target: 'pirates', repGiver: 1, repTarget: 1, shine: ['helm', 'eng'], main: 'collect',
    title: 'The Great Egg Hunt',
    brief: 'EGG HUNT! We hid nine sparkly eggs in orbit around Hopperion. Then we forgot where. Find six and bring the basket home! Three are extra sneaky: more RADAR makes them twinkle.',
    gold: 65, bonusGold: 25,
    vars: {},
    stages: [{
      id: 'hunt', obj: 'collect', at: 'giverPlanet', arriveR: 0,
      p: { tag: 'pod', need: 6 },
      // orbits from radius + 250 to + 700; the three lowest are the hidden ones
      spawn: [{ prop: 'pickup', n: 9, tag: 'pod', at: 'giverPlanet', skin: 'egg', orbit: { alt: [250, 700] }, hidden: 3 }],
      comps: [
        { type: 'thieves', when: { prog: 0.33 }, n: [1, 1, 2, 2, 3, 3, 3, 3], from: 1400, exit: 2500, faction: 'target', name: 'Egg Bandit', say: 'thieves' },
        { type: 'ambush', when: { prog: 0.66 }, maxL: 2, squad: ['std', -1], faction: 'target', from: 'flank', dist: 1300, aim: 'player', say: 'ambush' },
        { type: 'ambush', when: { prog: 0.66 }, minL: 3, squad: ['std', 0], faction: 'target', from: 'flank', dist: 1300, aim: 'player', say: 'ambush' },
      ],
      hud: 'Find the eggs', countLabel: 'eggs',
      say: {
        start: 'Nine eggs, all going round and round. Fly an orbit and scoop them as you pass!',
        got3: 'Three! This one has stripes. Stripes are the best.',
        thieves: 'EGG BANDITS! They are taking the sparkly ones!',
        ambush: "The bandits' big cousins are here. They are not sparkly.",
      },
    }, {
      id: 'basket', obj: 'deliver', at: 'giverPlanet', arriveR: 0,
      p: { to: 'giverPlanet', how: 'hail' },
      hud: 'Hail Hopperion with the basket',
      say: { done: 'You found them! This one is for you. It is chocolate. Probably.' },
    }],
    bonus: { kind: 'count', tag: 'pod', n: 9, text: 'Find all nine eggs' },
    noWarp: null,
  },

  bambu_pillow: {
    id: 'bambu_pillow', pool: 'planet', faction: 'plush', planet: 'bambu', givers: null,
    lv: [2, 8], heat: 2, minTier: 'NEUTRAL', weight: 2,
    target: 'none', repGiver: 1, repTarget: 0, shine: ['weapons', 'eng'], main: 'survive',
    title: 'The Great Pillow Fight',
    brief: "PILLOW FIGHT! Bambu's finest pillow pilots challenge you. Rules: no biting, no crying, nobody gets really hurt. Last 50 seconds in the ring, then tickle the champion's WEAPONS until they give up.",
    gold: 75, bonusGold: 25,
    vars: {
      A: { site: 'giverPlanet', r: [1500, 1500] },
      captain: { name: 'giver' },
    },
    stages: [{
      id: 'fight', obj: 'survive', at: 'A',
      p: { secs: 50, zone: { r: 900 } },
      spawn: [{ squad: ['swarm', 0], faction: 'giver', team: 'E', tag: 'pillow', at: 'A', mode: 'guard', home: 'A', spar: true, name: 'Pillow Pilot', dmgMul: 0.7 }],
      comps: [
        { type: 'reinforce', when: { t: 25 }, squad: ['swarm', -1], faction: 'giver', tag: 'pillow', spar: true, name: 'Pillow Pilot', dmgMul: 0.7, say: 'reinforce' },
      ],
      hud: 'Pillow fight! Stay in the ring',
      say: {
        start: 'PILLOW FIGHT! Last one in the ring is a soggy biscuit!',
        bonk: ['Bonked! I am out! That TICKLES!', 'No fair, you used the fluffy side!'],
        reinforce: 'More pillows! We brought the BIG pillows!',
      },
    }, {
      id: 'champ', obj: 'disable', at: 'A', arriveR: 0, carry: true,
      p: { tag: 'mark', parts: ['guns'] },
      // the champion: a fighter at L 2-3, a frigate from L 4; it hits like a sparring partner (MT.sparDmg)
      spawn: [
        { ship: 'fighter', maxL: 3, faction: 'giver', team: 'E', tag: 'mark', at: 'A', name: '{captain}', hpMul: 1.4,
          capture: true, floor: 0.25, dmgMul: 'sparDmg', noBounty: true, mode: 'guard', home: 'A' },
        { ship: 'frigate', minL: 4, faction: 'giver', team: 'E', tag: 'mark', at: 'A', name: '{captain}', hpMul: 1.4,
          capture: true, floor: 0.25, dmgMul: 'sparDmg', noBounty: true, mode: 'guard', home: 'A' },
      ],
      hud: "Tickle the champion's WEAPONS",
      advice: { weapons: 'Target WEAPONS, then STOP' },
      say: {
        start: '{captain}: "You fought well. Now face the CHAMPION. Go for my WEAPONS, if you dare!"',
        bonk: ['Bonked! I am out! That TICKLES!', 'No fair, you used the fluffy side!'],
        done: '{captain}: "Hee hee! Stop! I give up! You are the Pillow Champion!"',
      },
    }],
    bonus: { kind: 'count', tag: 'pillow', n: 'all', text: 'Bonk out every pillow pilot' },
    noWarp: null,
  },

  plush_parade: {
    id: 'plush_parade', pool: 'faction', faction: 'plush', planet: null, givers: null,
    lv: [2, 8], heat: 2, minTier: 'NEUTRAL', weight: 2,
    target: 'foe', repGiver: 1, repTarget: 1, shine: ['helm', 'weapons'], main: 'escort',
    title: 'The Parade Must Go On',
    brief: 'It is the Fluffiest Parade of the Year! Three floats, one glitter cloud, and zero party poopers. That last part is your job. Get at least two floats to the grandstand. They wander. They are floats.',
    gold: 85, bonusGold: 30,
    vars: {
      R1: { orbit: 'giverPlanet', alt: 500 },
      R2: { rel: 'R1', d: 1200, dir: 'out' },
      R3: { rel: 'R1', d: 2400, dir: 'out' },
      R4: { rel: 'R1', d: 3500, dir: 'out' },
      C: { rel: 'R1', d: 1800, dir: 'out' },
    },
    stages: [{
      id: 'parade', obj: 'escort', at: 'R1', arriveR: 900,
      // The wandering float is STRETCH (90 11.1): only the waving antic is asked for.
      p: { tag: 'convoy', route: ['R2', 'R3', 'R4'], speed: 80, slow: 35, need: 2, antics: { wave: { every: 20, secs: 4 } } },
      // three floats in line astern, 120 apart (30 2.6)
      spawn: [
        { ship: 'freighter', faction: 'giver', team: 'P', maxL: 6, tag: 'convoy', at: 'R1', hpMul: 2.8, mode: 'haul', name: 'Cupcake Float', skin: 'cupcake' },
        { ship: 'freighter', faction: 'giver', team: 'P', maxL: 6, tag: 'convoy', at: 'R1', off: [-120, 0], hpMul: 2.8, mode: 'haul', name: 'Duck Float', skin: 'duck' },
        { ship: 'freighter', faction: 'giver', team: 'P', maxL: 6, tag: 'convoy', at: 'R1', off: [-240, 0], hpMul: 2.8, mode: 'haul', name: 'Balloon Float', skin: 'balloon' },
        { ship: 'freighter', faction: 'giver', team: 'P', minL: 7, tag: 'convoy', at: 'R1', hpMul: 6, mode: 'haul', name: 'Cupcake Float', skin: 'cupcake' },
        { ship: 'freighter', faction: 'giver', team: 'P', minL: 7, tag: 'convoy', at: 'R1', off: [-120, 0], hpMul: 6, mode: 'haul', name: 'Duck Float', skin: 'duck' },
        { ship: 'freighter', faction: 'giver', team: 'P', minL: 7, tag: 'convoy', at: 'R1', off: [-240, 0], hpMul: 6, mode: 'haul', name: 'Balloon Float', skin: 'balloon' },
      ],
      comps: [
        { type: 'cloud', when: { on: 'start' }, skin: 'glitter', r: 900, at: 'C' },
        { type: 'ambush', when: { prog: 0.25 }, squad: ['swarm', 0], faction: 'target', from: 'ahead', of: 'convoy', dist: 1200, aim: 'protect', say: 'ambush1' },
        { type: 'ambush', when: { prog: 0.6 }, squad: ['std', 0], faction: 'target', from: 'flank', of: 'convoy', dist: 1200, aim: 'protect', say: 'ambush2' },
        { type: 'ambush', when: { prog: 0.85 }, minL: 5, squad: ['swarm', -1], faction: 'target', from: 'behind', of: 'convoy', dist: 1200, aim: 'protect' },
      ],
      hud: 'Guard the parade floats', countLabel: 'floats',
      say: {
        start: 'Floats ready! Confetti ready! Everybody wave!',
        antics: 'Float two has stopped to wave at an asteroid.',
        ambush1: 'PARTY POOPERS! They are shooting at the cupcake!',
        cloud: 'Into the glitter! Radar goes fuzzy in here. Engineer, more RADAR!',
        ambush2: 'Poopers in the glitter! I can hear them being grumpy!',
        done: 'The parade made it! Best. Parade. EVER. You get the big rosette.',
      },
    }],
    bonus: { kind: 'allAlive', tag: 'convoy', text: 'All three floats reach the grandstand' },
    noWarp: null,
  },

  plush_surprise: {
    id: 'plush_surprise', pool: 'faction', faction: 'plush', planet: null, givers: null,
    lv: [3, 8], heat: 2, minTier: 'FRIENDLY', weight: 2,
    target: 'foe', repGiver: 1, repTarget: 1, shine: ['eng', 'helm'], main: 'stealth',
    title: 'Surprise Party',
    brief: 'SURPRISE PARTY! The {F} outpost near {tp} does not know it is having one. Sneak in quietly, drop off the glitter cake, and zoom away before it goes POOF. Run quiet (2 pips or fewer in GUNS + ENGINES) and no shooting. Shhh.',
    gold: 95, bonusGold: 35,
    vars: {
      tp: { planet: 'target' },
      A: { site: 'tp', r: [1500, 1500] },
      D: { rel: 'A', d: 150, dir: 'out' },
      X: { rel: 'A', d: 2600, dir: 'out' },
    },
    stages: [{
      id: 'sneak', obj: 'stealth', at: 'D', arriveR: 2400,
      p: { r: 260 },
      comps: [{
        type: 'sentries',
        ships: [
          // one turret 300 out on the tangent (two, either side, from L 5); D is 335 from them
          { struct: 'outpost', maxL: 4, faction: 'target', tag: ['keep', 'sentry'], at: 'A', gens: 0, turrets: [[0, 300]],
            sentry: { sensorR: 0 }, turretFlags: { sentry: { sensorR: 650 } } },
          { struct: 'outpost', minL: 5, faction: 'target', tag: ['keep', 'sentry'], at: 'A', gens: 0, turrets: [[0, 300], [0, -300]],
            sentry: { sensorR: 0 }, turretFlags: { sentry: { sensorR: 650 } } },
          { ship: 'scout', n: [1, 1, 1, 1, 1, 2, 2, 2], faction: 'target', tag: 'sentry', at: 'A', circle: 700, dir: 1, speed: 80, sentry: { sensorR: 550 } },
          { ship: 'scout', n: 2, faction: 'target', tag: 'sentry', at: 'A', circle: 1050, dir: -1, speed: 80, sentry: { sensorR: 550 } },
        ],
        alarm: { type: 'reinforce', squad: ['std', -1], faction: 'target' },
      }],
      hud: 'Sneak up to the outpost door',
      say: {
        start: 'Shhh. The rings are their ears. Pull the power down and the ears get small.',
        alarm: 'They saw us! The surprise is ruined! Deliver the cake anyway!',
        done: 'We are in! Get the cake to the door. Gently!',
      },
    }, {
      id: 'cake', obj: 'deliver', at: 'D', arriveR: 0, carry: true,
      p: { to: 'D', how: 'touch', r: 200, speedMax: 160, dwell: 3 },
      hud: 'Hold still: lighting the candles',
      say: { done: 'Candles lit. Party in three... two...' },
    }, {
      id: 'zoom', obj: 'evade', at: 'A', arriveR: 0, carry: true,
      p: { mode: 'lose', loseDist: 2000, loseSecs: 6 },
      comps: [
        { type: 'cloud', when: { t: 4 }, skin: 'glitter', r: 900, at: 'A', secs: 30, say: 'poof' },
        { type: 'status', when: { t: 4 }, tag: 'sentry', effect: 'jammed', secs: 10, within: 900 },
        { type: 'forceAlarm', when: { t: 4 } },
        { type: 'reinforce', when: { t: 5 }, squad: ['swarm', -1], faction: 'target', from: 'tp', hunter: true },
      ],
      hud: 'Zoom away before the POOF!',
      say: {
        poof: 'POOF! Happy surprise party! They cannot see a thing in there!',
        alarm: 'Now they are cross AND sparkly. Zoom!',
        done: 'We got away! They are sneezing glitter. They will be sparkly for WEEKS.',
      },
    }],
    bonus: { kind: 'unseen', until: 'zoom', text: 'Not spotted before the POOF' },
    noWarp: null,
  },

  // ---------------------------------------------------------------- 3.4 the Fantasy: heroics

  griz_honey: {
    id: 'griz_honey', pool: 'planet', faction: 'fantasy', planet: 'grizzelda', givers: null,
    lv: [1, 6], heat: 1, minTier: 'NEUTRAL', weight: 2,
    target: 'none', repGiver: 1, repTarget: 0, shine: ['helm', 'eng'], main: 'collect',
    title: 'The Honey Run',
    brief: 'The Great Feast of Grizzelda needs honey. The honey is in the asteroid belt. The honey is guarded by SPACE BEES. We felt you should know that. Bring back at least four barrels. Honey is sloshy: no warp.',
    gold: 70, bonusGold: 25,
    vars: { B: { belt: 6700, ang: 'near:giverPlanet' } },
    stages: [{
      id: 'barrels', obj: 'collect', at: 'B',
      p: { tag: 'pod', need: 4 },
      spawn: [{ prop: 'pickup', n: 6, tag: 'pod', at: 'B', scatter: 600, skin: 'barrel', drift: 10 }],
      comps: [
        { type: 'rocks', count: 8, r: 700 },
        // Space Bees: 1 + L of the giver's scouts (plain plasma), stinging at 60%
        { type: 'ambush', when: { prog: 0.5 }, ship: 'scout', n: [3, 4, 5, 6, 6, 7, 8, 9], faction: 'giver', tag: 'hunter', hunter: true,
          dmgMul: 0.45, noBounty: true, name: 'Space Bee', skin: 'bee', from: 'out', dist: 1300, aim: 'player', say: 'bees' },
      ],
      hud: 'Grab honey barrels', countLabel: 'barrels',
      say: {
        start: 'There is the honey! Mind the rocks. Do not mind the buzzing. Yet.',
        bees: 'SPACE BEES! They want their honey back! Grab what you can!',
      },
    }, {
      id: 'buzzoff', obj: 'evade', at: 'B', arriveR: 0, carry: true,
      p: { mode: 'lose', loseDist: 2000, loseSecs: 6 },
      hud: 'Outrun the space bees!',
      say: {
        start: 'Enough honey! RUN! Shields aft, they sting from behind!',
        done: 'The bees have lost interest. Bees are like that.',
      },
    }, {
      id: 'feast', obj: 'deliver', at: 'giverPlanet', arriveR: 0,
      p: { to: 'giverPlanet', how: 'hail' },
      hud: 'Hail Grizzelda with the honey',
      say: { done: 'HONEY! The feast is saved! Sit, sit. You are having thirds.' },
    }],
    bonus: { kind: 'count', tag: 'pod', n: 6, text: 'Bring back all six barrels' },
    noWarp: 'Honey is too sloshy to warp',
  },

  quill_lamp: {
    id: 'quill_lamp', pool: 'planet', faction: 'fantasy', planet: 'quillhaven', givers: null,
    lv: [2, 8], heat: 2, minTier: 'NEUTRAL', weight: 2,
    target: 'pirates', repGiver: 1, repTarget: 1, shine: ['eng', 'weapons'], main: 'scan',
    title: 'Keep the Lamp Lit',
    brief: 'Quillhaven sits at the very edge of the dark, and tonight the lighthouse lamp is flickering. Park beside it and feed it SHIELD power, then keep the lighthouse standing until dawn. Whooo will guard the lamp? You.',
    gold: 85, bonusGold: 30,
    vars: { A: { site: 'giverPlanet', r: [1400, 1400], prefer: 'out' } },
    stages: [{
      id: 'lamp', obj: 'scan', at: 'A',
      p: { pts: ['A'], sys: 'shields', min: 3, secs: 5, r: 300, label: 'LIGHTHOUSE' },
      spawn: [
        { struct: 'outpost', maxL: 5, faction: 'giver', team: 'P', tag: 'ward', at: 'A', gens: 0, turrets: 1, hpMul: 3, name: 'Owl Lighthouse' },
        { struct: 'outpost', minL: 6, maxL: 7, faction: 'giver', team: 'P', tag: 'ward', at: 'A', gens: 0, turrets: 1, hpMul: 7, name: 'Owl Lighthouse' },
        { struct: 'outpost', minL: 8, faction: 'giver', team: 'P', tag: 'ward', at: 'A', gens: 0, turrets: 1, hpMul: 9, name: 'Owl Lighthouse' },
      ],
      comps: [{ type: 'cloud', when: { on: 'start' }, skin: 'dark', r: 1600, at: 'A' }],
      hud: 'Charge the lamp: SHIELDS 3+',
      say: {
        start: 'It is dark out here. Radar only sees half as far. Park by the lighthouse and give it SHIELD power.',
        done: 'The lamp is lit! Stay in the light and you can see them coming.',
      },
    }, {
      id: 'watch', obj: 'defend', at: 'A', arriveR: 0, checkpoint: true, carry: true,
      p: { tag: 'ward', waves: [{ squad: ['swarm', 0] }, { squad: ['std', 0] }, { squad: ['guard', 1] }], gap: 10, from: 'out', aimFirst: 'protect' },
      respawn: [
        { struct: 'outpost', maxL: 5, faction: 'giver', team: 'P', tag: 'ward', at: 'A', gens: 0, turrets: 1, hpMul: 3, hull: 1, name: 'Owl Lighthouse' },
        { struct: 'outpost', minL: 6, maxL: 7, faction: 'giver', team: 'P', tag: 'ward', at: 'A', gens: 0, turrets: 1, hpMul: 7, hull: 1, name: 'Owl Lighthouse' },
        { struct: 'outpost', minL: 8, faction: 'giver', team: 'P', tag: 'ward', at: 'A', gens: 0, turrets: 1, hpMul: 9, hull: 1, name: 'Owl Lighthouse' },
      ],
      comps: [
        { type: 'cloud', when: { on: 'start' }, skin: 'dark', r: 1600, litR: 900, at: 'A' },
        // from L 4 the night watch flies in with the third wave (two waves cleared)
        { type: 'allies', when: { have: 2 }, minL: 4, squad: ['std', -2], lv: 1, say: 'allies' },
      ],
      hud: 'Guard the lighthouse', countLabel: 'waves',
      say: {
        wave1: 'Shapes in the dark! Here they come!',
        wave2: 'More of them, from the side. They do not like the light.',
        wave3: 'The big ones are coming. Hold fast!',
        allies: 'Hoo-hoo! The night watch is here to help!',
        done: 'Dawn! They are slinking off. The lamp never even flickered. Much.',
      },
    }],
    bonus: { kind: 'wardHull', tag: 'ward', frac: 0.6, text: 'Keep the lighthouse above 60% hull' },
    noWarp: null,
  },

  fan_duel: {
    id: 'fan_duel', pool: 'faction', faction: 'fantasy', planet: null, givers: null,
    lv: [2, 8], heat: 2, minTier: 'NEUTRAL', weight: 2,
    target: 'foe', repGiver: 1, repTarget: 0, shine: ['weapons', 'helm'], main: 'destroy',
    title: 'A Matter of Honour',
    brief: '{captain} of the {F} called our captain a "space potato". Honour demands a duel! Fly to the duelling ring and stop to salute. Fight only the champion: the two seconds are just there to gasp.',
    gold: 80, bonusGold: 30,
    vars: {
      A: { site: 'giverPlanet', r: [1700, 1700] },
      captain: { name: 'target' },
    },
    stages: [{
      id: 'salute', obj: 'goto', at: 'A',
      p: { r: 300, speedMax: 120, dwell: 2 },
      spawn: [
        // the champion 600 beyond the ring: a fighter (hull x 1.6) at L 2-3, a frigate (hull x 1.4) from L 4
        { ship: 'fighter', n: [1, 1, 1, 0, 0, 0, 0, 0], faction: 'target', team: 'N', tag: 'obj', at: 'A', off: 600, hpMul: 1.6,
          name: '{captain}', yield: 0.2, mode: 'park', noBounty: true },
        { ship: 'frigate', n: [0, 0, 0, 1, 1, 1, 1, 1], faction: 'target', team: 'N', tag: 'obj', at: 'A', off: 600, hpMul: 1.4,
          name: '{captain}', yield: 0.2, mode: 'park', noBounty: true },
        // the seconds: two scouts (a fighter and a scout from L 5)
        { ship: 'scout', n: [2, 2, 2, 2, 1, 1, 1, 1], faction: 'target', team: 'N', tag: 'second', at: 'A', mode: 'drone', home: 'A',
          homeR: 750, spread: 750, spare: true, noBounty: true, name: 'Second' },
        { ship: 'fighter', n: [0, 0, 0, 0, 1, 1, 1, 1], faction: 'target', team: 'N', tag: 'second', at: 'A', off: [0, 750], mode: 'drone',
          home: 'A', homeR: 750, spare: true, noBounty: true, name: 'Second' },
      ],
      hud: 'Stop in the ring to salute',
      advice: { helm: 'Stop in the ring and hold' },
      say: { start: '{captain}: "So. The potato arrives. Salute, and let us begin."' },
    }, {
      id: 'duel', obj: 'destroy', at: 'A', arriveR: 0, carry: true,
      p: { tag: 'obj', toFrac: 0.2 },
      comps: [
        { type: 'turn', when: { on: 'start' }, tag: 'obj', team: 'E' },
        { type: 'turn', when: { on: 'provoked', tag: 'second' }, tag: 'second', team: 'E', say: 'provoked' },
        { type: 'refill', when: { hull: 0.5, tag: 'obj' }, minL: 4, tag: 'obj', say: 'wind' },
      ],
      hud: 'Duel the champion until they yield',
      advice: { weapons: 'Champion only, not seconds!' },
      say: {
        start: 'Salutes exchanged. FIGHT! (Leave the seconds alone. It is rude.)',
        wind: '{captain}: "I have not yet begun to huff!"',
        provoked: 'You hit a second! That is NOT in the rules! Now they are all cross!',
        done: '{captain}: "I yield! You fight like an orc. That is a compliment. Probably."',
      },
    }],
    bonus: { kind: 'noHit', tag: 'second', text: 'Never hit the seconds' },
    noWarp: null,
  },

  fan_rescue: {
    id: 'fan_rescue', pool: 'faction', faction: 'fantasy', planet: null, givers: null,
    lv: [3, 8], heat: 2, minTier: 'FRIENDLY', weight: 2,
    target: 'foe', repGiver: 1, repTarget: 1, shine: ['weapons', 'helm'], main: 'disable',
    title: 'No One Left Behind',
    brief: 'The {F} have locked some of our friends on a prison barge near {tp}: two elves, a dwarf, and an orc who was only asking for directions. Stop the barge (ENGINE, and gently!), pull alongside, and see the lifeboat safely away.',
    gold: 95, bonusGold: 35,
    vars: {
      tp: { planet: 'target' },
      A: { site: 'tp', r: [2000, 2000] },
      E1: { rel: 'A', d: 1500, dir: 'tangent' },
      E2: { rel: 'A', d: -1500, dir: 'tangent' },
      J: { rel: 'A', d: 2200, dir: 'out' },
    },
    stages: [{
      id: 'stop', obj: 'disable', at: 'A',
      p: { tag: 'mark', parts: ['engine'], board: { r: 260, secs: 6, relMax: 140 } },
      spawn: [
        // friends aboard: it cannot be destroyed (a capture mark's floor)
        { ship: 'freighter', faction: 'target', team: 'E', tag: 'mark', at: 'E1', lane: ['E1', 'E2'], gap: 600, speed: 80,
          mode: 'haul', hpMul: 1.5, capture: true, name: 'Prison Barge' },
        { squad: ['guard', -1], faction: 'target', team: 'E', tag: 'escort', at: 'A', mode: 'guard', home: '@mark' },
      ],
      hud: 'Stop the barge: ENGINE only',
      advice: { weapons: 'Target ENGINE, then STOP', helm: 'Get alongside, match speed' },
      say: {
        start: 'There is the barge. Knock out the engine and nothing else. Our friends are in there!',
        disabled: 'It is stopped! Pull alongside and hold steady.',
        done: 'Everybody out! The orc says thank you. Twice. He is very polite.',
      },
    }, {
      id: 'home', obj: 'escort', at: 'A', arriveR: 0, checkpoint: true, carry: true,
      p: { tag: 'convoy', route: ['J'], speed: 100, slow: 45, need: 1 },
      respawn: [{ ship: 'freighter', faction: 'target', team: 'E', tag: 'mark', at: 'A', hpMul: 1.5, capture: true, disabled: true, name: 'Prison Barge' }],
      spawn: [
        ...[[1, 5, 8], [6, 6, 12], [7, 8, 16]].map(([minL, maxL, hpMul]) => ({ ship: 'scout', minL, maxL, faction: 'giver', team: 'P', tag: 'convoy', at: '@mark',
          passive: true, hpMul, mode: 'haul', name: 'Lifeboat' })),
      ],
      comps: [
        { type: 'ambush', when: { prog: 0.2 }, squad: ['swarm', -1], faction: 'target', from: 'behind', of: 'convoy', dist: 1200, aim: 'protect', say: 'ambush1' },
        { type: 'ambush', when: { prog: 0.65 }, squad: ['std', -2], faction: 'target', from: 'ahead', of: 'convoy', dist: 1200, aim: 'protect', say: 'ambush2' },
      ],
      hud: 'See the lifeboat to the jump point',
      say: {
        ambush1: 'They want their prisoners back! Guard the lifeboat!',
        ambush2: 'More ahead! Clear the way!',
        done: 'The lifeboat is away! Tonight the elves will sing about you. Pack a snack. It is a long song.',
      },
    }],
    bonus: { kind: 'clean', tag: 'mark', frac: 0.5, text: 'Board the barge at half hull or more' },
    noWarp: null,
  },

  // ---------------------------------------------------------------- 3.5 the Pirates: heists

  scal_beltrun: {
    id: 'scal_beltrun', pool: 'planet', faction: 'pirates', planet: 'scallywag', givers: null,
    lv: [1, 8], heat: 1, minTier: 'NEUTRAL', weight: 2,
    target: 'foe', repGiver: 1, repTarget: 0, shine: ['helm'], main: 'goto',
    title: 'The Belt Run',
    brief: 'Every proper pirate flies the Belt Run. Ten rings through the rocks and round the powder kegs, as fast as you dare. Beat two minutes or Grandma Marmalade will laugh at you. She does it backwards.',
    gold: 70, bonusGold: 25,
    // out along the inner belt and back along the outer, 700 apart (30 3.5); angles are from Scallywag Rock
    vars: {
      G1: { belt: 6650, ang: 0.25 }, G2: { belt: 6650, ang: 0.35 }, G3: { belt: 6650, ang: 0.45 },
      G4: { belt: 6650, ang: 0.55 }, G5: { belt: 6650, ang: 0.65 },
      G6: { belt: 7350, ang: 0.65 }, G7: { belt: 7350, ang: 0.55 }, G8: { belt: 7350, ang: 0.45 },
      G9: { belt: 7350, ang: 0.35 }, G10: { belt: 7350, ang: 0.25 },
      M: { belt: 7000, ang: 0.45 },
      X: { orbit: 'giverPlanet', alt: 600 },
    },
    stages: [{
      id: 'run', obj: 'goto', at: 'G1', arriveR: 600,
      p: { gates: ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10'], gateR: 170, skin: 'ring' },
      hint: { power: [['engines', 3], ['radar', 2], ['shields', 1]] },
      comps: [
        { type: 'rocks', count: 14, r: 1600, at: 'M' },
        { type: 'mines', layout: 'pairs', gates: ['G4', 'G5', 'G6', 'G7', 'G8', 'G9'], off: 300 },
        { type: 'timer', secs: 120, kind: 'hard' },
        // "the law": swarm(max(1, L - 1)) hunters 900 behind
        { type: 'ambush', when: { gate: 5 }, squad: ['swarm', -1], atLeast: 'scout', faction: 'target', from: 'behind', of: 'player', dist: 900,
          hunter: true, say: 'law' },
        { type: 'say', when: { on: 'mine', tag: 'hunter' }, say: 'kaboom' },
      ],
      hud: 'Fly the Belt Run', countLabel: 'rings',
      advice: { eng: 'RADAR 2 shows the keg rings' },
      say: {
        start: 'Ten rings! Clock is running! Round the kegs, not through them!',
        law: 'Halfway! Oh, and the law has joined the race. Lead them through the kegs!',
        kaboom: 'HA! Right into a keg! Grandma is cackling!',
        fail: 'Too slow! Grandma is laughing. Back to ring one.',
      },
    }, {
      id: 'harbour', obj: 'evade', at: 'X', arriveR: 0, carry: true,
      p: { mode: 'reach', r: 500 },
      hud: 'Lose them at the harbour',
      say: {
        start: 'Run is done! Back to harbour: the big guns will see them off.',
        done: 'Home! Grandma Marmalade says "not bad". From her, that is a parade.',
      },
    }],
    bonus: { kind: 'fast', secs: 60, stage: 'run', text: 'Finish the run in under a minute' },
    noWarp: null,
  },

  pir_heist: {
    id: 'pir_heist', pool: 'faction', faction: 'pirates', planet: null, givers: null,
    lv: [2, 8], heat: 2, minTier: 'NEUTRAL', weight: 2,
    target: 'foe', repGiver: 1, repTarget: 1, shine: ['weapons', 'helm'], main: 'disable',
    title: "Stick 'Em Up",
    brief: 'Gimme gold. Specifically: THEIR gold. A {F} treasure hauler is passing {tp}. Knock out its ENGINE, park alongside while the lads shovel, then grab the loot and scarper before the law turns up. Pop the hauler and most of the gold burns.',
    gold: 90, bonusGold: 35,
    vars: {
      tp: { planet: 'target' },
      A: { site: 'tp', r: [1500, 1500] },
      E1: { rel: 'A', d: 1500, dir: 'tangent' },
      E2: { rel: 'A', d: -1500, dir: 'tangent' },
      X: { rel: 'A', d: 6000, dir: 'tangent' },
    },
    stages: [{
      id: 'stop', obj: 'disable', at: 'A',
      p: { tag: 'mark', parts: ['engine'], board: { r: 260, secs: 6, relMax: 140 }, onKill: 'advance' },
      spawn: [
        // the one mark in the game that can be popped (floor 0)
        { ship: 'freighter', faction: 'target', team: 'E', tag: 'mark', at: 'E1', lane: ['E1', 'E2'], gap: 600, speed: 80,
          mode: 'haul', hpMul: 1.5, capture: true, floor: 0, name: 'Treasure Hauler' },
        // balance pass: guard(L-2) (sweep: at guard(L-1) the ok crew won 50% first time at L5, hull 0.21)
        { squad: ['guard', -2], faction: 'target', team: 'E', tag: 'escort', at: 'A', mode: 'guard', home: '@mark', dmgMul: 0.6 },
      ],
      comps: [{ type: 'flee', when: { hull: 0.9, tag: 'mark' }, tag: 'mark', to: 'X', speedOfPlayer: 0.5, say: 'flee' }],
      hud: 'Stop the hauler: ENGINE only',
      advice: { weapons: 'Target ENGINE, then STOP', helm: 'Get in front of her' },
      in3: { advice: { helm: 'Get behind her' }, say: { flee: 'She is running! Stay behind her and hit that engine!' } }, // 3D mode: an engine only shows from behind
      say: {
        start: 'There she is, fat with gold. ENGINE first. Do not pop her, the gold burns!',
        flee: 'She is running! Get in front and hit that engine!',
        disabled: 'Dead in the water! Pull alongside, the lads are fetching their shovels.',
        popped: 'You POPPED her? Most of the gold is confetti now. Grab what is left.',
        done: 'Gold going out the airlock! Scoop it up!',
      },
    }, {
      id: 'grab', obj: 'collect', at: 'A', arriveR: 0, carry: true,
      p: { tag: 'pod', need: 4, needPopped: 2 },
      // seven gold pods tossed out over 6 s; three if the hauler was popped
      spawn: [{ prop: 'pickup', n: 7, popped: 3, tag: 'pod', at: '@mark', over: 6, scatter: 350, drift: 25, skin: 'gold' }],
      comps: [{
        type: 'timer', secs: 20, kind: 'pressure', label: 'THE LAW ARRIVES',
        then: { type: 'reinforce', squad: ['std', -2], faction: 'target', hunter: true, say: 'law' },
      }],
      hud: 'Grab the gold', countLabel: 'pods',
      say: { law: 'Here comes the law! Grab and go!' },
    }, {
      id: 'scarper', obj: 'evade', at: 'A', arriveR: 0, carry: true,
      p: { mode: 'lose', loseDist: 2200, loseSecs: 8 },
      hud: 'Scarper! Lose the law',
      say: {
        start: 'Pockets full! Scarper! Shields aft!',
        done: 'Clean away with the loot. Gimme gold? GOT gold.',
      },
    }],
    bonus: { kind: 'count', tag: 'pod', n: 7, text: 'Grab all seven gold pods' },
    noWarp: null,
  },

  pir_smuggle: {
    id: 'pir_smuggle', pool: 'faction', faction: 'pirates', planet: null, givers: null,
    lv: [2, 8], heat: 2, minTier: 'NEUTRAL', weight: 2,
    target: 'dest', repGiver: 1, repTarget: 0, shine: ['eng', 'helm'], main: 'stealth',
    title: 'Nothing to Declare',
    brief: 'Take these barrels to {dest}. If anybody asks, they are full of soup. There is a customs line outside the planet: slip through it quiet-like. 2 pips or fewer in GUNS + ENGINES, and no shooting. Soup is sloshy: no warp.',
    gold: 95, bonusGold: 35,
    vars: { dest: { planet: 'friendly' } },
    stages: [{
      // through the line: within 1250 of dest (its surface + 700, give or take the 350 ring of 30 3.5), on any
      // bearing, so the long way round counts too
      id: 'slip', obj: 'stealth', at: 'dest', arriveR: 3400,
      p: { r: 1250 },
      comps: [{
        type: 'sentries',
        // picket(L) on an arc of radius 1700 round dest, centred on the crew's bearing, each patrolling ±0.2 rad
        ships: [{ squad: 'picket', faction: 'target', tag: 'sentry', at: 'dest', arc: { r: 1700, gap: 0.55, sweep: 0.2, speed: 70 },
          speed: 70, sentry: { sensorR: 800, speed: 70 } }],
        alarm: { type: 'reinforce', minL: 4, squad: ['std', -3], faction: 'target' },
      }],
      hud: 'Slip through the customs line',
      say: {
        pending: 'Barrels aboard. Remember: soup. Lovely, legal soup.',
        start: 'Customs line ahead. Go quiet and thread the gap, or take the long way round.',
        alarm: 'Customs! Act natural! ...Not THAT natural!',
        done: 'Through! Easy as soup.',
      },
    }, {
      id: 'sell', obj: 'deliver', at: 'dest', arriveR: 0,
      p: { to: 'dest', how: 'hail' },
      hud: 'Hail {dest} to sell the soup',
      say: { done: 'Soup, eh? ...This is the best soup we have ever had. Here is {gold} gold. Bring more soup.' },
    }],
    bonus: { kind: 'unseen', until: null, text: 'Customs never spots you' },
    noWarp: 'Soup is too sloshy to warp',
  },
});

// Templates are never mutated: freeze them all the way down (90 §2).
function deep(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deep(v);
  return Object.freeze(o);
}
