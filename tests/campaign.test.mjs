// Campaign (40 12.3 items 1 to 6, 9 to 11, 13 to 16, 18; the three hull-perk tips of D4), plus the one sim step,
// the ship list, the pledge's lasting effects, patrols and backup, provocation, the wingman, the home port, story
// gating, settlement, the win, allegianceView and the tip registry (40 §7: pacing, triggers, done-watching).
// Run: node tests/campaign.test.mjs
import { test, assert } from './lib/harness.mjs';
import { freshWorld as fresh, runSteps as run, dummy } from './lib/worlds.mjs';
import { newWorld, newGame, simStep, canStep, DT } from '../src/sim/game.js';
import { stepWorld, planetById } from '../src/sim/world.js';
import { killShip, applyStatus, damageShip } from '../src/sim/damage.js';
import { buildScenario } from '../src/sim/scenarios.js';
import { makeAutopilot, autopilotStep } from '../src/sim/autopilot.js';
import { applyCrew, blankControls } from '../src/sim/crew.js';
import {
  hail, updateCampaign, tierOf, addRep, setRep, pledge, win, missionLevel, parkInOrbit, applyCrewPerks, towDestination,
  rivalsOf, priceAt, allegianceView, settleMission, dropMission, storyOpen, storyNeed, storyReady, boardRules,
  newCampaign, startCampaign, warpBlocked, warpTo, makePlayerShip, refitPlayerShip, setHomePort, swapNudgeSeen, launch,
} from '../src/sim/campaign.js';
import { choose, walk } from '../src/sim/dialogs.js';
import { tip, tipPaced, tipsTick, tipsNote, TIPS, FLIGHT_TIPS, MENU_TIPS, TIP_LONGEST, fillTip, tipText } from '../src/sim/tips.js';
import { encounterKinds, startEncounter } from '../src/sim/encounters.js';
import { offersFor, acceptMission, missionHint } from '../src/sim/missions.js';
import { MISSIONS } from '../src/sim/missiondata.js';
import { addProp } from '../src/sim/props.js';
import { ORIGINS, TIP, REP, NPC_NAMES, PLANET_INFO, STORY_GAP } from '../src/sim/campdata.js';
import { HULLS, CLASS } from '../src/sim/hulldata.js';
import { techPrice } from '../src/sim/techdata.js';
import { FACTIONS, FACTION_IDS, PLANETS } from '../src/sim/data.js';

// Park the crew at a planet and hail it (the patrol check and the threat scan are the campaign's next tick).
function dockAt(w, id) {
  const pl = planetById(w, id);
  parkInOrbit(w, w.player, pl, 1, 0, 300);
  w.nearPlanet = pl; w.hostilesNear = false; w.dialog = null;
  assert.ok(hail(w), `hail ${id}`);
  return pl;
}
const option = (w, key) => w.dialog.options.find((o) => o.key === key);
const quiet = (w) => { w.c.encT = 1e9; return w; };
const evs = (w, type) => w.events.filter((e) => e.type === type);
const blankHull = () => ({ tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: 0 });
const oathAt = (w, f, planet) => { const c = w.c; c.rep[f] = 50; c.doneBy[f] = 4; assert.ok(pledge(w, f, planetById(w, planet))); };

// A mission instance as the framework hands it to settlement (30 1.10; settlement reads only these fields).
let UID = 1000;
const inst = (o) => ({ uid: UID++, tpl: null, title: 'Test job', giver: 'plush', giverPlanet: 'hopperion', target: 'pirates',
  gold: 80, bonusGold: 30, bonus: 'open', level: 1, story: 0, scouted: false, vars: {}, ...o });
// A real template with a property (the settlement table reads repGiver, repTarget and the last stage's obj).
const tplWhere = (pred, what) => {
  const id = Object.keys(MISSIONS).find((k) => !MISSIONS[k].story && pred(MISSIONS[k]));
  assert.ok(id, `a non-story template with ${what} (missiondata)`);
  return id;
};
const lastObj = (T) => T.stages && T.stages[T.stages.length - 1].obj;

// ---------------------------------------------------------------- v1 (kept)

test('both origins start in a stable parking orbit', () => {
  for (const o of Object.keys(ORIGINS)) {
    const w = quiet(fresh(o));
    const pl = planetById(w, w.c.lastPlanet);
    const d0 = Math.hypot(w.player.x - pl.x, w.player.y - pl.y);
    run(w, 60);
    const d1 = Math.hypot(w.player.x - pl.x, w.player.y - pl.y);
    assert.ok(w.player.hp === w.player.maxHp, 'no damage while idle');
    assert.ok(Math.abs(d1 - d0) < 120, `orbit drifted ${d1 - d0}`);
  }
});

test('hailing needs a nearby planet', () => {
  const w = fresh();
  w.player.x = 12000; w.player.y = 3000;
  run(w, 0.1);
  assert.equal(hail(w), false);
});

// ---------------------------------------------------------------- the one step (game.js)

const snapshot = (w) => JSON.stringify({
  t: w.t, time: w.c.time, gold: w.c.gold, rng: w.rng(),
  ships: w.ships.map((s) => [s.id, s.x, s.y, s.vx, s.vy, s.a, s.hp, s.shFore, s.shAft, s.alive]),
});

test('simStep is the crew step, then the world step, then the campaign step', () => {
  const a = fresh('pirates', 11), b = fresh('pirates', 11);
  const c = blankControls();
  c.helm.sx = 0.6; c.helm.sy = -0.8; c.weapons.ax = 1; c.weapons.fire = true; c.eng.repair = true;
  for (let i = 0; i < 900; i++) {
    simStep(a, c, DT);
    applyCrew(b, c, DT); stepWorld(b, DT); updateCampaign(b, DT);
    a.events.length = 0; b.events.length = 0; a.dialog = null; b.dialog = null;
  }
  assert.equal(snapshot(a), snapshot(b));
});

test('one seed, one game: two runs agree exactly', () => {
  const play = () => {
    const w = newWorld(21);
    newGame(w, 'adventurers');
    const c = blankControls();
    c.helm.sx = -1; c.weapons.ay = 1; c.weapons.fire = true;
    run(w, 40, c);
    return snapshot(w);
  };
  assert.equal(play(), play());
});

test('simStep with no controls leaves the crew\'s commands alone (title demo)', () => {
  const w = quiet(fresh());
  const ctl = { ...w.player.ctl };
  for (let i = 0; i < 120; i++) { simStep(w, null, DT); w.events.length = 0; }
  assert.deepEqual(w.player.ctl, ctl);
  assert.ok(canStep(w));
  w.dialog = { id: 'x', options: [] };
  assert.ok(!canStep(w));
});

test('the firing range (no campaign): the autopilot flies it, warp is refused, kills and provoked never pile up', () => {
  const w = newWorld(5);
  newGame(w, 'adventurers');
  const info = buildScenario(w, { kind: 'range', item: 'swarm', mk: 3 });
  assert.equal(w.c, null);
  const ap = makeAutopilot({ seed: 5 });
  for (let i = 0; i < 600; i++) {
    const ctl = autopilotStep(w, ap, DT);
    assert.ok(ctl, 'controls every step');
    simStep(w, ctl, DT);
    w.events.length = 0;
  }
  w.player.warp = 100;
  assert.equal(warpBlocked(w), 'No warp here');
  assert.ok(info.foes.length === 3 && w.counters.playerHits > 0, 'the bot shoots the dummies');
  killShip(w, dummy(w, 'fighter', 'men', w.player.x - 2000, w.player.y), { srcTeam: 'P', fromPlayer: true });
  const n = dummy(w, 'fighter', 'men', w.player.x + 2000, w.player.y, { team: 'N' });
  damageShip(w, n, 999, { noShield: true, fromPlayer: true, srcTeam: 'P' });
  assert.ok(w.kills.length && w.provoked.length);
  simStep(w, null, DT);
  assert.deepEqual([w.kills.length, w.provoked.length, w.alarmHit], [0, 0, null]);
});

test('w.byId stays in step with w.ships through kills and a tow', () => {
  const w = quiet(fresh('adventurers', 9));
  const ships = w.ships;
  const check = () => {
    assert.equal(w.ships, ships, 'the same array throughout');
    assert.equal(w.byId.size, w.ships.length);
    for (const s of w.ships) assert.equal(w.byId.get(s.id), s);
  };
  check();
  const foe = w.ships.find((s) => !s.isPlayer);
  killShip(w, foe, {});
  run(w, 0.1);
  assert.ok(!w.byId.has(foe.id));
  check();
  const stray = dummy(w, 'scout', 'men', 9000, 9000, { team: 'N' }); // not a patrol: the tow sweeps it
  killShip(w, w.player, {});
  run(w, 5);
  assert.ok(w.player.alive, 'towed home');
  assert.ok(!w.ships.includes(stray) && !w.byId.has(stray.id), 'the tow removed the stray');
  check();
});

test('runSteps(w, secs) steps the sim exactly secs × 60 times', () => {
  const w = quiet(fresh());
  for (const secs of [1 / 60, 0.1, 0.5, 1, 2, 3, 5, 8]) {
    const t0 = w.t;
    run(w, secs);
    assert.equal(Math.round((w.t - t0) / DT), Math.round(secs * 60), `${secs} s`);
  }
});

// ---------------------------------------------------------------- origins and the crew's ship (40 §9, 12.2)

test('origins start as 40 §9 says', () => {
  const a = fresh('adventurers'), p = fresh('pirates');
  for (const [w, o] of [[a, 'adventurers'], [p, 'pirates']]) {
    const c = w.c, O = ORIGINS[o];
    assert.equal(c.hull, O.hull); assert.equal(c.gold, O.gold); assert.deepEqual(c.rep, O.rep);
    assert.equal(c.rations, 8); assert.equal(c.cells, 2); assert.equal(c.ordnance, 0); assert.equal(c.rank, 1);
    assert.equal(c.lastPlanet, O.start); assert.equal(w.player.hullId, O.hull); assert.equal(w.player.livery, O.livery);
    assert.equal(w.player.tech.gun.id, 'plasma'); assert.equal(w.player.tech.heavy, null); assert.equal(w.player.tech.defense, null);
    assert.equal(c.mission, null);
  }
  assert.equal(a.player.tech.drive, null);
  assert.deepEqual(p.c.ships.rustbucket.tech.drive, { id: 'boosters', mk: 1, paid: 0 });
  assert.deepEqual(p.player.tech.drive, { id: 'boosters', mk: 1 });
});

test('applyCrewPerks sets the 12.2 fields, and an ended overclock gives its pip back (D1)', () => {
  const w = quiet(fresh());
  const c = w.c, s = w.player;
  c.ally = 'men'; c.boost.overclock = 1; c.boost.fed = 1; c.boost.glitter = 2; c.won = 'men'; c.livery = 'men';
  applyCrewPerks(w);
  assert.equal(s.bonusPips, 2); assert.equal(s.pips, HULLS.tricannon.pips + 2); assert.equal(s.repairMul, 1.5);
  assert.equal(s.glitter, true); assert.equal(s.crown, true); assert.equal(s.livery, 'men');
  s.power.guns = 4; s.power.engines = 2; s.power.shields = 1; s.power.radar = 1; // all 8 routed
  c.boost.overclock = 0;
  applyCrewPerks(w);
  const routed = s.power.guns + s.power.engines + s.power.shields + s.power.radar;
  assert.ok(routed <= s.pips, `routed ${routed} fits ${s.pips}`);
  c.ally = 'plush'; c.perk.stuffing = 1;
  applyCrewPerks(w);
  assert.equal(s.lastStand, 1); assert.equal(s.bonusPips, 0);
});

// ---------------------------------------------------------------- reputation (40 §2; 12.3 items 1, 2)

test('12.3 item 1: tier boundaries, and ALLIED only through c.ally', () => {
  const c = fresh().c;
  const at = (r) => { c.rep.men = r; return tierOf(c, 'men'); };
  assert.equal(at(-26), 'HOSTILE'); assert.equal(at(-25), 'WARY'); assert.equal(at(-1), 'WARY');
  assert.equal(at(0), 'NEUTRAL'); assert.equal(at(29), 'NEUTRAL'); assert.equal(at(30), 'FRIENDLY');
  assert.equal(at(60), 'FRIENDLY'); assert.equal(at(100), 'FRIENDLY', 'a number alone is never ALLIED');
  c.ally = 'men';
  assert.equal(at(-50), 'ALLIED');
  assert.equal(tierOf(c, 'plush'), 'NEUTRAL');
});

test('12.3 item 2: addRep ceilings, halving, the ally pinned, one tier event per crossing', () => {
  const w = quiet(fresh());
  const c = w.c;
  c.rep.men = 55;
  assert.equal(addRep(w, 'men', 10), 5); assert.equal(c.rep.men, 60, 'unpledged ceiling 60');
  w.events.length = 0;
  assert.equal(addRep(w, 'men', 10), 0, 'a swallowed gain');
  assert.equal(evs(w, 'rep').length, 0, 'a swallowed gain emits nothing');
  c.rep.men = 25;
  addRep(w, 'men', 4); addRep(w, 'men', 4); addRep(w, 'men', -4); addRep(w, 'men', 4);
  assert.equal(evs(w, 'repTier').length, 3, 'up, down, up');
  assert.equal(evs(w, 'rep').length, 4);
  assert.deepEqual(evs(w, 'repTier')[0], { type: 'repTier', faction: 'men', from: 'NEUTRAL', to: 'FRIENDLY' });
  assert.ok(evs(w, 'msg').some((e) => e.text === 'The Men now call you FRIENDS! Mk II tech and their frigate are for sale.' && e.tone === 'good'));
  c.offers = { whiskeron: [] };
  addRep(w, 'men', -10);
  assert.deepEqual(c.offers, {}, 'a tier change clears the boards');
  c.ally = 'plush'; c.rep.plush = 100;
  for (const [n, half] of [[10, 5], [5, 3], [4, 2], [3, 2], [2, 1], [1, 1]]) { c.rep.men = 0; addRep(w, 'men', n); assert.equal(c.rep.men, half, `+${n} halves to +${half}`); }
  c.rep.men = 0; addRep(w, 'men', -6); assert.equal(c.rep.men, -6, 'losses are never halved');
  c.rep.men = 40; addRep(w, 'men', 20); assert.equal(c.rep.men, 45, 'pledged ceiling 45');
  assert.equal(addRep(w, 'plush', -30), 0); assert.equal(c.rep.plush, 100, 'the ally is pinned');
  c.won = 'plush'; c.rep.men = 50; addRep(w, 'men', 20); assert.equal(c.rep.men, 60, 'after winning: 60 and no halving');
  assert.equal(addRep(w, 'none', -6), 0, 'not a faction: nothing');
});

test('setRep writes directly and still tells the HUD, the boards and the patrols; quiet skips only the line', () => {
  const w = quiet(fresh('adventurers', 31));
  const c = w.c;
  c.offers = { whiskeron: [] };
  w.events.length = 0;
  setRep(w, 'men', -40, 'test', true);
  assert.equal(c.rep.men, -40);
  assert.equal(evs(w, 'rep')[0].delta, -50);
  assert.equal(evs(w, 'repTier').length, 1);
  assert.equal(evs(w, 'msg').length, 0, 'quiet');
  assert.deepEqual(c.offers, {});
  assert.ok(w.ships.filter((s) => s.tag === 'patrol:vulpina').every((s) => s.team === 'E'), 'HOSTILE patrols at once');
  setRep(w, 'men', -17, 'fine');
  assert.ok(evs(w, 'msg').some((e) => e.text === 'The Men have agreed to stop shooting at you. Mostly.'));
  assert.ok(w.ships.filter((s) => s.tag === 'patrol:vulpina').every((s) => s.team === 'N'));
});

// ---------------------------------------------------------------- the pledge (40 §3; 12.3 item 3)

test('12.3 item 3: the oath is offered at 50 and 4, and changes what 3.2 says', () => {
  const w = quiet(fresh());
  const c = w.c;
  c.gold = 5000;
  c.rep.plush = 49; c.doneBy.plush = 4;
  dockAt(w, 'hopperion');
  assert.ok(!option(w, 'oath'), 'not at 49');
  c.rep.plush = 50; c.doneBy.plush = 3;
  dockAt(w, 'hopperion');
  assert.ok(!option(w, 'oath'), 'not at 3 missions');
  c.doneBy.plush = 4; c.rep.men = 20; c.rep.fantasy = 12; c.rep.pirates = 55;
  dockAt(w, 'hopperion');
  assert.equal(w.dialog.options[0].key, 'oath');
  w.events.length = 0;
  assert.ok(walk(w, ['oath', 'swear', 'b', 'ok']));
  assert.equal(c.ally, 'plush'); assert.equal(c.homePort, 'hopperion'); assert.equal(c.livery, 'plush');
  assert.ok(c.pledgeT != null);
  assert.equal(c.rep.plush, 100); assert.equal(tierOf(c, 'plush'), 'ALLIED');
  assert.equal(c.rep.men, 5); assert.equal(c.rep.fantasy, -3); assert.equal(c.rep.pirates, 45, 'not a rival, but capped at 45');
  for (const f of ['men', 'fantasy', 'pirates']) assert.ok(c.rep[f] <= REP.capPledged);
  assert.ok(rivalsOf('plush').includes(c.story.enemy), 'the story enemy is a rival');
  assert.equal(c.story.enemy, 'fantasy', 'the rival with the lowest rep');
  assert.deepEqual([c.story.chapter, c.story.sideSince], [0, 0]);
  assert.equal(w.player.lastStand, 1, 'Emergency Stuffing packed');
  assert.equal(w.player.livery, 'plush', 'the ship wears the ally\'s colours at once');
  assert.ok(evs(w, 'pledge').some((e) => e.faction === 'plush'));
  assert.ok(evs(w, 'repTier').some((e) => e.faction === 'plush' && e.to === 'ALLIED'));
  assert.ok(evs(w, 'save').length > 0);
  assert.ok(storyReady(c), 'chapter 1 is on the board at once');
  // Mk III at the lab (after Mk I and II of the ally's item)
  c.ships.tricannon.tech.defense = { id: 'nanostitch', mk: 2, paid: 150 };
  w.player.lastStand = 0;
  refitPlayerShip(w); // the tech bay's path: the perk fields come back with the refit
  assert.equal(w.player.lastStand, c.perk.stuffing);
  assert.equal(w.player.tech.defense.id, 'nanostitch');
  dockAt(w, 'hopperion');
  choose(w, 'tech');
  assert.ok(!option(w, 'buy:defense').disabled, option(w, 'buy:defense').why);
  assert.match(option(w, 'buy:defense').label, /Mk III/);
  // the flagship at the ally's yard
  dockAt(w, 'bambu');
  choose(w, 'yard');
  assert.ok(!option(w, 'hull:plush3').disabled, option(w, 'hull:plush3').why);
  // patrols at ally planets fly with the crew, one ship stronger
  run(w, 3);
  const pats = w.ships.filter((s) => s.tag === 'patrol:bambu' || s.tag === 'patrol:hopperion');
  assert.ok(pats.length >= 4 && pats.every((s) => s.team === 'P'), pats.map((s) => s.team).join());
  assert.equal(pledge(w, 'men', planetById(w, 'whiskeron')), false, 'one oath per crew');
});

test('a pirate oath hits all three war factions; a war oath never hits the Pirates', () => {
  const p = quiet(fresh('pirates', 32));
  p.c.rep.men = 20; p.c.rep.plush = 0; p.c.rep.fantasy = -30;
  oathAt(p, 'pirates', 'scallywag');
  assert.deepEqual([p.c.rep.men, p.c.rep.plush, p.c.rep.fantasy], [5, -15, -45]);
  assert.equal(p.c.story.enemy, 'fantasy');
  assert.equal(p.c.homePort, 'scallywag');
  const a = quiet(fresh('adventurers', 33));
  a.c.rep.pirates = 10;
  oathAt(a, 'men', 'vulpina');
  assert.equal(a.c.rep.pirates, 10, 'no hit');
  assert.equal(a.c.homePort, 'vulpina', 'home is where the oath was taken');
  assert.equal(a.player.bonusPips, 1, 'Destiny Core');
});

test('the Fantasy oath brings a named wingman; Plunder doubles bounties', () => {
  const w = quiet(fresh('adventurers', 12));
  const c = w.c;
  w.events.length = 0;
  oathAt(w, 'fantasy', 'quillhaven');
  const wing = w.ships.find((s) => s.tag === 'wingman');
  assert.ok(wing && wing.team === 'P' && NPC_NAMES.fantasy.includes(wing.name), 'one wingman from the extras pool');
  assert.equal(c.perk.wingName, wing.name);
  assert.ok(Math.abs(Math.hypot(wing.x - w.player.x, wing.y - w.player.y) - 160) < 1, '160 off the crew\'s side');
  assert.ok(evs(w, 'msg').some((e) => e.text === `${wing.name}: "Wingman reporting! I brought snacks and a sword."`));
  assert.equal(w.ships.filter((s) => s.tag === 'wingman').length, 1, 'only one');
  const p = fresh('pirates', 13);
  p.c.encT = 1e9;
  oathAt(p, 'pirates', 'scallywag');
  const foe = dummy(p, 'scout', 'men', p.player.x + 900, p.player.y);
  const g0 = p.c.gold;
  killShip(p, foe, { srcTeam: 'P', fromPlayer: true });
  p.events.length = 0;
  run(p, 0.1);
  assert.equal(p.c.gold - g0, foe.bounty * 2, 'PLUNDER');
});

test('the wingman: launch lines, warps along, rests when downed, back at the next dock or tow', () => {
  const w = quiet(fresh('adventurers', 34));
  const c = w.c;
  oathAt(w, 'fantasy', 'grizzelda');
  const wingAlive = () => w.ships.filter((s) => s.tag === 'wingman' && s.alive);
  dockAt(w, 'grizzelda');
  w.events.length = 0;
  launch(w);
  assert.ok(evs(w, 'msg').some((e) => e.text.startsWith(`${c.perk.wingName}: "`)), 'a launch line');
  assert.equal(wingAlive().length, 1);
  // warps along
  w.player.warp = 100; c.cells = 2; w.hostilesNear = false;
  assert.ok(warpTo(w, planetById(w, 'whiskeron')));
  const wing = wingAlive()[0];
  assert.ok(Math.hypot(wing.x - w.player.x, wing.y - w.player.y) < 200);
  // downed: rests until the next dock
  w.events.length = 0;
  killShip(w, wing, { srcTeam: 'E' });
  run(w, 0.1);
  assert.equal(c.perk.wingDown, true);
  assert.equal(wingAlive().length, 0);
  assert.equal(allegianceView(c).boosts.find((b) => b.id === 'wingman').on, false);
  dockAt(w, 'whiskeron');
  assert.equal(c.perk.wingDown, false);
  launch(w);
  assert.equal(wingAlive().length, 1, 'back after the dock');
  // the strays cleanup never takes it, however far it is
  wingAlive()[0].x += 5000;
  run(w, 7);
  assert.equal(wingAlive().length, 1);
});

test('the Plushies\' Emergency Stuffing: used once per trip, recharged by a dock', () => {
  const w = quiet(fresh('adventurers', 35));
  const c = w.c;
  oathAt(w, 'plush', 'bambu');
  const p = w.player;
  p.x = 9000; p.y = 9000; p.vx = 0; p.vy = 0;
  damageShip(w, p, p.maxHp * 5, { noShield: true });
  assert.ok(p.alive && p.lastStand === 0, 'the killing blow was stuffed');
  run(w, 0.1);
  assert.equal(c.perk.stuffing, 0);
  assert.equal(allegianceView(c).boosts.find((b) => b.id === 'stuffing').on, false);
  dockAt(w, 'bambu');
  assert.equal(c.perk.stuffing, 1); assert.equal(w.player.lastStand, 1);
});

test('home port (40 3.4): moved at the ally\'s other planet; free repairs and the pantry on docking there', () => {
  const w = quiet(fresh('adventurers', 36));
  const c = w.c;
  oathAt(w, 'plush', 'hopperion');
  assert.equal(setHomePort(w, planetById(w, 'whiskeron')), false, 'not a planet of the ally');
  w.events.length = 0;
  assert.ok(setHomePort(w, planetById(w, 'bambu')));
  assert.equal(c.homePort, 'bambu');
  assert.deepEqual(evs(w, 'homePort')[0], { type: 'homePort', planet: 'bambu' });
  assert.ok(evs(w, 'msg').some((e) => e.text === 'Home port moved to Bambu. The pantry and the free repairs come with it.'));
  w.player.hp = w.player.maxHp * 0.4; c.rations = 2; c.cells = 0;
  const g0 = c.gold;
  w.events.length = 0;
  dockAt(w, 'bambu');
  assert.equal(w.player.hp, w.player.maxHp); assert.equal(c.gold, g0, 'free');
  assert.equal(c.rations, 6); assert.equal(c.cells, 1);
  assert.deepEqual(evs(w, 'dock')[0], { type: 'dock', planet: 'bambu', home: true });
  assert.equal(allegianceView(c).planets.bambu.home, true);
  assert.match(allegianceView(c).planets.bambu.label, /HOME/);
  w.player.hp = w.player.maxHp * 0.4;
  dockAt(w, 'hopperion');
  assert.ok(w.player.hp < w.player.maxHp, 'not free away from home');
});

// ---------------------------------------------------------------- the tech bay and the shipyard (12.3 items 4 to 6)

// buy:<line> never spends: it opens techConfirm, and yes fits it (40 5.6).
function buy(w, line) {
  const c = w.c, g0 = c.gold, t0 = JSON.stringify(c.ships[c.hull].tech);
  assert.ok(choose(w, `buy:${line}`), `buy:${line} enabled`);
  assert.equal(w.dialog.id, 'techConfirm');
  assert.equal(c.gold, g0, 'no gold before yes'); assert.equal(JSON.stringify(c.ships[c.hull].tech), t0, 'no tech before yes');
  assert.ok(choose(w, 'yes'));
}
// strip:<line> opens refitConfirm, and yes strips it (40 5.8).
function strip(w, line) {
  assert.ok(choose(w, `strip:${line}`), `strip:${line} enabled`);
  assert.equal(w.dialog.id, 'refitConfirm');
  assert.ok(choose(w, 'yes'));
}

test('12.3 item 4: tech and hull gates', () => {
  const w = quiet(fresh());
  const c = w.c;
  c.gold = 9999;
  const techWhy = (planet, line) => { dockAt(w, planet); choose(w, 'tech'); return option(w, `buy:${line}`).why || null; };
  c.rep.men = -5;
  assert.equal(techWhy('whiskeron', 'gun'), 'They do not trust you yet', 'Mk I refused at WARY');
  c.rep.men = 10;
  assert.equal(techWhy('whiskeron', 'gun'), null, 'Mk I at NEUTRAL');
  c.ships.tricannon.tech.gun = { id: 'disint', mk: 1, paid: 140 };
  assert.equal(techWhy('whiskeron', 'gun'), 'Needs FRIENDLY', 'Mk II at NEUTRAL');
  c.rep.men = 40;
  assert.equal(techWhy('whiskeron', 'gun'), null, 'Mk II at FRIENDLY');
  assert.match(techWhy('vulpina', 'gun'), /Mk I only here/, 'Mk II at a yard world');
  c.ships.tricannon.tech.gun.mk = 2;
  assert.equal(techWhy('whiskeron', 'gun'), 'Allies only', 'Mk III unless ally');
  const hullWhy = (planet, id) => { dockAt(w, planet); choose(w, 'yard'); return option(w, `hull:${id}`).why || null; };
  c.rep.men = 10;
  assert.equal(hullWhy('vulpina', 'men2'), 'Needs FRIENDLY', 'class 2 at NEUTRAL');
  c.rep.men = 40;
  assert.equal(hullWhy('vulpina', 'men2'), null);
  assert.equal(hullWhy('vulpina', 'men3'), 'Allies only', 'class 3 unless ally');
});

test('12.3 item 5: line lock, confirmed buys, strip refunds (50%, 80% by every route at Grizzelda), class prices', () => {
  const w = quiet(fresh());
  const c = w.c;
  c.gold = 9999; c.rep.fantasy = 40; c.rep.plush = 40;
  dockAt(w, 'hopperion');
  choose(w, 'tech');
  const price = option(w, 'buy:gun').cost;
  assert.equal(price, priceAt(c, planetById(w, 'hopperion'), 'tech', techPrice('gun', 1, 1)));
  const g0 = c.gold;
  w.events.length = 0;
  buy(w, 'gun');
  assert.equal(c.gold, g0 - price);
  assert.deepEqual(c.ships.tricannon.tech.gun, { id: 'bubble', mk: 1, paid: price });
  assert.equal(w.player.tech.gun.id, 'bubble', 'the ship has it at once');
  assert.ok(evs(w, 'install').some((e) => e.line === 'gun' && e.id === 'bubble' && e.mk === 1));
  dockAt(w, 'quillhaven');
  choose(w, 'tech');
  assert.match(option(w, 'buy:gun').why, /MAIN GUN holds the Bubble Blaster/);
  assert.ok(option(w, 'buy:gun').disabled);
  const routes = {
    tech: () => { choose(w, 'tech'); },
    yard: () => { choose(w, 'yard'); choose(w, 'refit'); },
    service: () => { choose(w, 'service'); if (w.dialog.id !== 'refit') choose(w, 'open'); },
  };
  for (const [planet, rate, via] of [['bambu', 0.5, 'tech'], ['bambu', 0.5, 'yard'], ['grizzelda', 0.8, 'tech'], ['grizzelda', 0.8, 'yard'], ['grizzelda', 0.8, 'service']]) {
    c.ships.tricannon.tech.gun = { id: 'bubble', mk: 1, paid: 126 };
    refitPlayerShip(w);
    dockAt(w, planet);
    routes[via]();
    assert.equal(w.dialog.id, via === 'tech' ? 'tech' : 'refit', `${planet} ${via}`);
    const g1 = c.gold;
    strip(w, 'gun');
    assert.equal(c.gold - g1, Math.floor(126 * rate), `${planet} via ${via} refunds ${rate * 100}%`);
    assert.equal(c.ships.tricannon.tech.gun, null);
    assert.equal(w.player.tech.gun.id, 'plasma', 'back to stock');
  }
  dockAt(w, 'quillhaven');
  choose(w, 'tech');
  assert.ok(!option(w, 'buy:gun').disabled, 'the line is free again');
  assert.equal(techPrice('gun', 1, 2), Math.round((techPrice('gun', 1, 1) * 1.5) / 5) * 5, 'class 2 = class 1 × 1.5');
  c.ships.tricannon.tech.heavy = { id: 'kegs', mk: 1, paid: 0 };
  refitPlayerShip(w);
  dockAt(w, 'grizzelda');
  choose(w, 'tech');
  const g2 = c.gold;
  strip(w, 'heavy');
  assert.equal(c.gold, g2, 'free items refund nothing');
});

test('12.3 item 6: the hangar keeps each ship\'s tech and hull, and every buy or swap clears the boards', () => {
  const w = quiet(fresh());
  const c = w.c;
  c.gold = 9999; c.rep.plush = 40; c.rank = 6;
  c.ships.tricannon.tech.defense = { id: 'nanostitch', mk: 1, paid: 120 };
  refitPlayerShip(w);
  w.player.hp = w.player.maxHp * 0.6;
  dockAt(w, 'bambu');
  c.offers = { bambu: [] };
  choose(w, 'yard');
  const g0 = c.gold;
  assert.ok(choose(w, 'hull:plush2'));
  assert.equal(w.dialog.id, 'yardConfirm');
  assert.equal(c.gold, g0, 'no gold before yes'); assert.equal(c.hull, 'tricannon');
  assert.ok(choose(w, 'yes'));
  assert.equal(c.hull, 'plush2'); assert.deepEqual(c.offers, {});
  assert.equal(w.player.hullId, 'plush2'); assert.equal(w.player.tech.defense, null, 'a new hull has an empty grid');
  assert.equal(w.player.hp, w.player.maxHp);
  assert.ok(Math.abs(c.ships.tricannon.hp - 0.6) < 0.01, 'the old ship keeps its damage in the hangar');
  assert.equal(missionLevel(c), 6, 'the first mission in the frigate is one level up');
  // fit the frigate, then swap back and forth
  dockAt(w, 'bambu');
  choose(w, 'tech');
  buy(w, 'drive');
  assert.equal(c.ships.plush2.tech.drive.id, 'springy');
  w.player.hp = w.player.maxHp * 0.8;
  dockAt(w, 'bambu');
  choose(w, 'yard');
  c.offers = { bambu: [] };
  assert.ok(choose(w, 'fly:tricannon'));
  assert.equal(c.hull, 'tricannon'); assert.deepEqual(c.offers, {});
  assert.equal(w.player.tech.defense.id, 'nanostitch', 'its tech is right where it was left');
  assert.equal(w.player.tech.drive, null);
  assert.ok(Math.abs(w.player.hp / w.player.maxHp - 0.6) < 0.01, 'swapping is never a free repair');
  assert.equal(missionLevel(c), 5, 'back in class 1: level 5, rank kept');
  assert.equal(c.rank, 6);
  assert.ok(option(w, 'fly:tricannon').disabled, 'flying it now');
  c.offers = { bambu: [] };
  assert.ok(choose(w, 'fly:plush2'));
  assert.deepEqual(c.offers, {});
  assert.equal(w.player.tech.drive.id, 'springy');
  assert.ok(Math.abs(w.player.hp / w.player.maxHp - 0.8) < 0.01);
});

// ---------------------------------------------------------------- encounters (12.3 item 9)

test('12.3 item 9: every encounter kind and option runs, with 0 and 9999 gold', () => {
  const kinds = ['shakedown', 'customs', 'hugtax', 'bard', 'hunters', 'recruiters', 'carepackage', 'loyalty', 'gimme', 'fanclub'];
  const seen = new Set();
  for (const gold of [0, 9999]) {
    for (let state = 0; state < 6; state++) {
      for (let seed = 1; seed <= 12; seed++) {
        for (let pick = 0; pick < 3; pick++) {
          const w = quiet(fresh(state % 2 ? 'pirates' : 'adventurers', seed));
          const c = w.c;
          c.missionsDone = 3;
          if (state >= 2) { const f = FACTION_IDS[state - 2]; oathAt(w, f, w.planets.find((p) => p.faction === f).id); }
          if (state === 5) { c.won = c.ally; }
          c.gold = gold;
          w.player.x = 9000; w.player.y = 9000; w.player.vx = 0; w.player.vy = 0;
          startEncounter(w);
          const d = w.dialog;
          assert.equal(d.id, 'enc');
          seen.add(d.data.kind);
          for (const o of d.options) {
            assert.ok(['pay', 'gift', 'trick', 'talk', 'fight'].includes(o.kind), `${d.data.kind}/${o.key} kind`);
            if (o.kind === 'pay' && o.cost != null) assert.equal(!!o.disabled, c.gold < o.cost, `${d.data.kind}/${o.key} disabled exactly when unaffordable`);
            if (o.disabled) assert.ok(o.why, `${d.data.kind}/${o.key} why`);
          }
          const en = d.options.filter((x) => !x.disabled);
          en[pick % en.length].act();
          assert.equal(w.dialog, null);
          run(w, 2);
          assert.ok(Number.isFinite(c.gold) && c.gold >= 0);
        }
      }
    }
  }
  for (const k of kinds) assert.ok(seen.has(k), `never saw ${k}`);
});

test('encounter eligibility follows standing (40 §6)', () => {
  const c = fresh().c;
  const has = (k) => encounterKinds(c).some((e) => e.kind === k);
  assert.ok(has('shakedown') && has('customs') && has('hugtax') && has('bard'));
  assert.ok(!has('carepackage') && !has('fanclub') && !has('gimme'));
  c.rep.men = -30;
  assert.equal(encounterKinds(c).find((e) => e.kind === 'hunters').faction, 'men', 'a HOSTILE war faction sends hunters');
  const p = fresh('pirates').c;
  assert.ok(encounterKinds(p).some((e) => e.kind === 'hunters' && e.weight === 2));
  assert.ok(encounterKinds(p).some((e) => e.kind === 'gimme'), 'unpledged with pirates FRIENDLY');
});

// ---------------------------------------------------------------- death and rescue (40 §8; 12.3 item 10)

// Kill the crew and run until the wreck timer is nearly out; the next updateCampaign tows.
function wreck(w) {
  killShip(w, w.player, {});
  run(w, 0.1);
  w.deadT = 1e-6;
}

test('12.3 item 10: the tow empties every transient list and drops mission props', () => {
  const w = quiet(fresh('adventurers', 9));
  wreck(w);
  const lists = ['shots', 'bubbles', 'rockets', 'torps', 'wells', 'kegs', 'flames', 'puffs', 'clouds', 'decoys'];
  for (const k of lists) w[k].push({ id: -1, x: 0, y: 0, team: 'E', player: false });
  addProp(w, { kind: 'pickup', missionId: 7, x: 1, y: 1 });
  w.events.length = 0;
  updateCampaign(w, DT);
  assert.ok(w.player.alive, 'towed home');
  assert.deepEqual(lists.filter((k) => w[k].length), []);
  assert.equal(w.beams.n, 0);
  assert.ok(!w.props.some((p) => p.missionId), 'no mission props left');
  assert.ok(w.player.invuln > 0 && w.player.warp === 0 && w.player.hp === w.player.maxHp, 'patched up, 3 s of invuln, warp empty');
  assert.ok(evs(w, 'respawn').length === 1 && evs(w, 'save').length >= 1);
});

test('12.3 item 10: tow destination and the bill, row by row', () => {
  const tow = (setup) => {
    const w = quiet(fresh('adventurers', 14));
    setup(w, w.c);
    const g0 = w.c.gold;
    killShip(w, w.player, {});
    run(w, 4);
    return { w, c: w.c, fee: g0 - w.c.gold };
  };
  let r = tow((w, c) => { c.gold = 1000; });
  assert.equal(r.fee, 0, 'the first tow is free'); assert.equal(r.c.lastPlanet, 'hopperion');
  r = tow((w, c) => { c.gold = 1000; c.stats.tows = 1; });
  assert.equal(r.fee, 150, 'free agent: 20%, at most 150');
  r = tow((w, c) => { c.gold = 400; c.stats.tows = 1; });
  assert.equal(r.fee, 80, 'free agent: 20% of 400');
  r = tow((w, c) => { c.gold = 400; c.stats.tows = 1; c.boost.insured = 1; c.boost.overclock = 1; c.boost.fed = 1; c.boost.glitter = 2; });
  assert.equal(r.fee, 0, 'insured'); assert.equal(r.c.boost.insured, 0);
  assert.deepEqual([r.c.boost.overclock, r.c.boost.fed, r.c.boost.glitter], [0, 0, 0], 'timed boosts are lost');
  r = tow((w, c) => { c.gold = 1000; c.stats.tows = 1; oathAt(w, 'plush', 'hopperion'); c.perk.stuffing = 0; });
  assert.equal(r.fee, 0, 'towed home to an ally planet'); assert.equal(r.c.perk.stuffing, 1, 'stuffing restored');
  r = tow((w, c) => { c.gold = 1000; c.stats.tows = 1; oathAt(w, 'men', 'whiskeron'); c.lastPlanet = 'hopperion'; c.rep.plush = 10; });
  assert.equal(r.fee, 75, 'pledged, elsewhere: 10%, at most 75');
  r = tow((w, c) => { c.stats.tows = 1; c.rep.plush = -50; });
  assert.notEqual(r.c.lastPlanet, 'hopperion', 'not back to a hostile planet');
  assert.equal(tierOf(r.c, planetById(r.w, r.c.lastPlanet).faction) === 'HOSTILE', false);
  r = tow((w, c) => { c.stats.tows = 1; oathAt(w, 'men', 'vulpina'); c.rep.plush = -50; });
  assert.equal(r.c.lastPlanet, 'vulpina', 'pledged and the last planet is hostile: home');
  const all = quiet(fresh('adventurers', 14));
  all.c.stats.tows = 1;
  for (const f of FACTION_IDS) all.c.rep[f] = -80;
  wreck(all);
  updateCampaign(all, DT);
  assert.equal(all.c.lastPlanet, 'hopperion', 'everyone hostile: the last planet anyway');
  assert.equal(all.dialog && all.dialog.id, 'fine', 'with the fine on arrival');
  assert.match(all.dialog.text, /The tow truck dumps you here and leaves, quickly\./);
  r = tow((w, c) => { oathAt(w, 'fantasy', 'quillhaven'); c.perk.wingDown = true; });
  assert.ok(r.w.ships.some((s) => s.tag === 'wingman' && s.alive), 'the wingman is back');
  const w = quiet(fresh('adventurers', 15));
  w.c.rations = 0; w.c.cells = 0;
  wreck(w);
  updateCampaign(w, DT);
  assert.ok(w.c.rations >= 3 && w.c.cells >= 1, 'enough to warp back');
  assert.equal(w.c.deaths, 1); assert.equal(w.c.stats.tows, 1);
});

test('a tow during the final battle in a small hull points at the flagship for sale', () => {
  const w = quiet(fresh('adventurers', 37));
  const c = w.c;
  oathAt(w, 'plush', 'hopperion');
  c.story.chapter = 2; c.story.sideSince = STORY_GAP[2]; c.offers = {};
  const fin = offersFor(w, planetById(w, 'hopperion')).find((o) => o.story === 3 && !o.locked);
  assert.ok(fin, 'the final is on the ally\'s board');
  acceptMission(w, fin);
  assert.equal(c.mission && c.mission.story, 3);
  c.stats.tows = 1;
  wreck(w);
  w.events.length = 0;
  updateCampaign(w, DT);
  const lines = evs(w, 'msg').map((e) => e.text);
  const i = lines.findIndex((t) => t.startsWith('Your Plushies friends towed you home'));
  assert.ok(i >= 0, lines.join(' | '));
  assert.equal(lines[i + 1], 'That flagship is a monster. Your allies\' shipyard has one of your own...');
});

test('a crew whose last planet turned hostile starts somewhere friendly', () => {
  const c = newCampaign('adventurers');
  c.rep.plush = -60;
  const dest = towDestination(c);
  assert.notEqual(dest, 'hopperion');
  const w = newWorld(3);
  startCampaign(w, c);
  const pl = planetById(w, dest);
  assert.ok(Math.hypot(w.player.x - pl.x, w.player.y - pl.y) < pl.radius + 600, `parked at ${dest}`);
});

// ---------------------------------------------------------------- loading (40 10.5, D26)

test('startCampaign: a mission that will not revive is dropped with the one lost-paperwork line', () => {
  const c = newCampaign('adventurers');
  c.mission = { v: 1, uid: 3, tpl: 'no_such_template', giver: 'plush', giverPlanet: 'hopperion', stage: 0, cp: 0 };
  const w = newWorld(4);
  startCampaign(w, c);
  assert.equal(c.mission, null); assert.equal(c.flags.lostPaperwork, 1);
  assert.equal(evs(w, 'msg').filter((e) => e.text === 'Mission control lost your paperwork. Pick a fresh mission at any planet.').length, 1);
});

test('startCampaign: a pledged save without its story dock gets one (storyInit)', () => {
  const c = newCampaign('adventurers');
  c.ally = 'plush'; c.rep.plush = 100; c.homePort = 'hopperion'; c.livery = 'plush';
  c.story = { chapter: 1, sideSince: 0, enemy: 'men', rs: null, dockAng: 0 };
  const w = newWorld(4);
  startCampaign(w, c);
  assert.ok(PLANETS.some((p) => p.id === c.story.rs && p.faction === 'men'), `rs ${c.story.rs}`);
  assert.ok(Number.isFinite(c.story.dockAng));
});

test('D26: the first step after loading a migrated v1 save opens the welcome node, once', () => {
  const w = quiet(fresh('adventurers', 38));
  w.c.flags.migrated = 1;
  updateCampaign(w, DT);
  assert.equal(w.dialog && w.dialog.id, 'welcome');
  assert.equal(w.c.flags.migrated, 2);
  w.dialog = null;
  updateCampaign(w, DT);
  assert.equal(w.dialog, null);
});

// ---------------------------------------------------------------- hostile planets (12.3 item 11)

test('12.3 item 11: the fine, the empty pockets rule, and the planet\'s own patrol never blocks a hail', () => {
  const w = quiet(fresh('adventurers', 16));
  const c = w.c;
  c.rep.pirates = -60; c.gold = 30;
  const pl = planetById(w, 'scallywag');
  parkInOrbit(w, w.player, pl, 1, 0, 300);
  run(w, 2.2); // patrols re-evaluated: the Rock's patrol is hostile and right here
  assert.ok(w.ships.some((s) => s.tag === 'patrol:scallywag' && s.team === 'E' && Math.hypot(s.x - w.player.x, s.y - w.player.y) < 1500), 'a hostile patrol nearby');
  assert.equal(w.nearPlanet, pl);
  assert.equal(w.hostilesNear, false, 'its own patrol does not count');
  assert.ok(hail(w));
  assert.equal(w.dialog.id, 'fine');
  assert.equal(option(w, 'pay').label, 'Turn out your pockets and apologise');
  assert.ok(!option(w, 'pay').disabled);
  assert.ok(choose(w, 'pay'));
  assert.equal(c.gold, 0); assert.equal(c.rep.pirates, REP.fineSetsTo);
  assert.equal(w.dialog.id, 'hub', 'docked as normal');
  assert.ok(w.ships.filter((s) => s.tag === 'patrol:scallywag' && !s.provoked).every((s) => s.team === 'N'), 'the patrol stands down');
  c.rep.men = -60; c.gold = 500;
  dockAt(w, 'whiskeron');
  assert.equal(option(w, 'pay').sub, '100 gold');
  choose(w, 'leave');
  assert.equal(w.dialog, null); assert.ok(w.player.invuln > 0);
  oathAt(w, 'plush', 'hopperion');
  c.rep.men = -60;
  dockAt(w, 'whiskeron');
  assert.equal(option(w, 'pay').sub, '150 gold', 'a rival charges 150');
});

test('a hostile that is not the planet\'s own patrol still blocks the hail', () => {
  const w = quiet(fresh('adventurers', 39));
  const pl = planetById(w, 'hopperion');
  parkInOrbit(w, w.player, pl, 1, 0, 300);
  dummy(w, 'fighter', 'pirates', w.player.x + 600, w.player.y);
  run(w, 0.1);
  assert.equal(w.hostilesNear, true);
  w.events.length = 0;
  assert.equal(hail(w), false);
  assert.ok(evs(w, 'msg').some((e) => e.text === 'Can\'t dock while enemies are near!'));
});

// ---------------------------------------------------------------- settlement (40 10.3; 12.3 item 13)

test('12.3 item 13: a delivery completed through the mission framework pays once and moves everything', () => {
  const w = quiet(fresh('adventurers', 17));
  const c = w.c;
  const home = planetById(w, 'hopperion');
  const offer = offersFor(w, home).find((o) => o.tpl === 'c_delivery');
  assert.ok(offer, 'a new crew is always offered Special Delivery');
  assert.ok(acceptMission(w, offer) !== false);
  const m = c.mission;
  assert.ok(m && m.tpl === 'c_delivery');
  run(w, 0.5);
  const dest = planetById(w, m.vars.dest);
  const g0 = c.gold, r0 = { ...c.rep };
  for (const s of w.ships) if (s.team === 'E') s.gone = true;
  parkInOrbit(w, w.player, dest, 1, 0, 300);
  run(w, 0.2);
  w.events.length = 0;
  assert.ok(hail(w), 'hail the destination');
  const done = evs(w, 'missionDone');
  assert.equal(done.length, 1, 'one missionDone');
  assert.equal(evs(w, 'nudge').length, 1, 'one nudge');
  const T = MISSIONS.c_delivery, ev = done[0];
  assert.equal(c.gold - g0, m.gold + (ev.bonusWon ? m.bonusGold : 0), 'gold, plus the bonus when won');
  assert.equal(ev.gold, c.gold - g0);
  assert.deepEqual([ev.tpl, ev.giver, ev.giverPlanet, ev.story], ['c_delivery', 'plush', 'hopperion', 0]);
  assert.deepEqual(evs(w, 'nudge')[0].shine, T.shine);
  const giverUp = REP.mission * T.repGiver + (ev.bonusWon ? REP.bonus : 0);
  assert.equal(c.rep.plush - r0.plush, giverUp);
  if (dest.faction !== 'plush') assert.equal(c.rep[dest.faction] - r0[dest.faction], REP.deliverTo, 'the delivery thank-you');
  assert.deepEqual([c.missionsDone, c.doneBy.plush, c.rank, c.missionBag.mdone.c_delivery], [1, 1, 2, 1]);
  assert.equal(c.mission, null); assert.deepEqual(c.offers, {});
  assert.ok(c.flags.swapNudge);
  run(w, 1);
  assert.equal(c.gold - g0, ev.gold, 'paid exactly once');
});

test('12.3 item 13: the reputation table of 2.4 for free agents and pledged crews; abandoning costs 3', () => {
  const tplT = tplWhere((T) => (T.repTarget ?? 0) > 0 && lastObj(T) !== 'deliver', 'a target loss');
  const tplD = tplWhere((T) => lastObj(T) === 'deliver' && (T.repTarget ?? 0) === 0, 'a deliver last stage');
  const T = MISSIONS[tplT], D = MISSIONS[tplD];
  const w = quiet(fresh('adventurers', 40));
  const c = w.c;
  c.rep.plush = 0; c.rep.men = 0; c.rep.fantasy = 0; c.rep.pirates = -20;
  // free agents: giver +10/unit (+3 bonus), target -6/unit (pirates -4)
  let m = inst({ tpl: tplT, giver: 'plush', target: 'men' });
  const g0 = c.gold;
  assert.equal(settleMission(w, m, { bonus: true }), true);
  assert.equal(c.gold - g0, m.gold + m.bonusGold);
  assert.equal(c.rep.plush, REP.mission * (T.repGiver ?? 1) + REP.bonus);
  assert.equal(c.rep.men, REP.victim * T.repTarget);
  assert.equal(settleMission(w, m, { bonus: true }), false, 'the same instance never pays twice');
  assert.equal(c.gold - g0, m.gold + m.bonusGold);
  settleMission(w, inst({ tpl: tplT, giver: 'fantasy', target: 'pirates' }));
  assert.equal(c.rep.pirates, -20 + REP.victimPirates * T.repTarget, 'pirates lose 4 per unit');
  settleMission(w, inst({ tpl: tplT, giver: 'men', target: 'men' }));
  assert.equal(c.rep.men, REP.victim * T.repTarget + REP.mission * (T.repGiver ?? 1), 'never against the giver');
  const f0 = c.rep.fantasy;
  settleMission(w, inst({ tpl: tplD, giver: 'plush', target: 'pirates', vars: { dest: 'grizzelda' } }));
  assert.equal(c.rep.fantasy - f0, REP.deliverTo, 'a delivery handed in at another faction\'s planet');
  const p0 = c.rep.plush;
  settleMission(w, inst({ tpl: tplD, giver: 'plush', target: 'pirates', vars: { dest: 'bambu' } }));
  assert.equal(c.rep.plush - p0, Math.min(REP.capFree, p0 + REP.mission * (D.repGiver ?? 1)) - p0, 'no thank-you from the giver');
  assert.equal(c.missionsDone, 5); assert.equal(c.missionBag.mdone[tplT], 3); assert.equal(c.missionBag.mdone[tplD], 2);
  // pledged: gains halved, the ally pinned, story chapters hit the story enemy instead of the target
  c.rep.men = 50; c.doneBy.men = 4;
  oathAt(w, 'men', 'whiskeron');
  c.rep.plush = 0; c.rep.fantasy = 0;
  settleMission(w, inst({ tpl: tplT, giver: 'plush', target: 'fantasy' }), { bonus: true });
  assert.equal(c.rep.plush, Math.ceil(REP.mission * (T.repGiver ?? 1) * REP.pledgedGainMul) + Math.ceil(REP.bonus * REP.pledgedGainMul));
  assert.equal(c.rep.fantasy, REP.victim * T.repTarget, 'losses are not halved');
  assert.equal(c.doneSince.plush, 1);
  assert.equal(c.story.sideSince, 1, 'side missions count toward the next chapter');
  const enemy = c.story.enemy, e0 = c.rep[enemy];
  settleMission(w, inst({ tpl: null, story: 1, giver: 'men', giverPlanet: 'whiskeron', target: enemy }));
  assert.equal(c.rep[enemy] - e0, REP.storyEnemy);
  assert.equal(c.rep.men, 100, 'the ally is pinned');
  assert.deepEqual([c.story.chapter, c.story.sideSince], [1, 0]);
  // abandoning
  const b0 = c.rep.plush, gold = c.gold;
  c.mission = inst({ giver: 'plush' });
  c.offers = { bambu: [] };
  w.events.length = 0;
  dropMission(w, c.mission);
  assert.equal(c.mission, null); assert.equal(c.gold, gold); assert.equal(c.rep.plush, b0 + REP.abandon);
  assert.deepEqual(c.offers, {});
  assert.ok(evs(w, 'msg').some((e) => e.text === 'Mission abandoned. The Plushies trust you a little less.'));
  dropMission(w, inst({ giver: 'men' }));
  assert.equal(c.rep.men, 100, 'abandoning the ally costs nothing');
  assert.ok(evs(w, 'msg').some((e) => e.text === 'Mission abandoned.'));
});

test('12.3 item 13: abandoning through the menus costs 3 with the giver, pays nothing and clears the boards', () => {
  const w = quiet(fresh('adventurers', 58));
  const c = w.c;
  dockAt(w, 'hopperion');
  assert.ok(walk(w, ['missions', 'offer:0', 'accept']), 'accept the first offer');
  const m = c.mission;
  assert.ok(m && m.giver === 'plush');
  assert.ok(!c.flags.swapNudge);
  const g0 = c.gold, r0 = c.rep.plush;
  c.offers.bambu = [];
  w.events.length = 0;
  assert.ok(walk(w, ['missions', 'abandon']));
  assert.equal(w.dialog.id, 'abandonConfirm');
  assert.equal(c.mission, m, 'nothing happens before yes');
  assert.ok(choose(w, 'yes'));
  assert.equal(c.mission, null); assert.equal(c.gold, g0); assert.equal(c.rep.plush, r0 + REP.abandon);
  assert.equal(w.dialog.id, 'board', 'back to the board');
  assert.ok(w.dialog.options.some((o) => o.key.startsWith('offer:')), 'a fresh board, offers again');
  assert.deepEqual(Object.keys(c.offers), ['hopperion'], 'every other board was cleared');
  assert.equal(evs(w, 'missionDone').length, 0);
  assert.ok(!w.ships.some((s) => s.missionId === m.uid || (s.missionId != null && s.missionId === m.id)), 'its ships are gone');
});

test('settlement clears the timed boosts and pays the bonus into the completion line', () => {
  const w = quiet(fresh('adventurers', 41));
  const c = w.c;
  c.boost.overclock = 1; c.boost.fed = 1; c.boost.glitter = 3;
  applyCrewPerks(w);
  assert.equal(w.player.bonusPips, 1);
  w.events.length = 0;
  settleMission(w, inst({ gold: 90, bonusGold: 30 }), { bonus: true });
  assert.deepEqual([c.boost.overclock, c.boost.fed, c.boost.glitter], [0, 0, 3], 'overclock and buffet end, glitter stays');
  assert.equal(w.player.bonusPips, 0);
  assert.ok(evs(w, 'msg').some((e) => e.text === 'MISSION COMPLETE! +120 gold. Plushies like you more.' && e.tone === 'good'));
  assert.ok(evs(w, 'save').length >= 1);
});

// ---------------------------------------------------------------- story gating and the win (40 3.2, §11)

test('story gating: chapter 1 at once, then two side missions before each chapter; the boards say so', () => {
  const w = quiet(fresh('adventurers', 18));
  const c = w.c;
  const hop = planetById(w, 'hopperion'), bam = planetById(w, 'bambu'), whisk = planetById(w, 'whiskeron');
  assert.equal(storyOpen(c), false); assert.equal(boardRules(c, hop).story, null);
  oathAt(w, 'plush', 'hopperion');
  assert.deepEqual(boardRules(c, hop), { story: 'ready', storyNeed: 0, legend: false });
  assert.equal(boardRules(c, whisk).story, null, 'only at the ally\'s planets');
  assert.equal(boardRules(c, 'bambu').story, 'ready', 'a planet id works too');
  for (let ch = 1; ch <= 3; ch++) {
    assert.equal(storyNeed(c), STORY_GAP[ch - 1]);
    for (let k = 0; k < STORY_GAP[ch - 1]; k++) {
      assert.deepEqual(boardRules(c, bam), { story: 'locked', storyNeed: STORY_GAP[ch - 1] - k, legend: false });
      settleMission(w, inst({ giver: 'plush' }));
    }
    assert.ok(storyReady(c), `chapter ${ch} ready`);
    if (ch < 3) settleMission(w, inst({ story: ch, giver: 'plush', target: c.story.enemy }));
  }
  assert.equal(c.story.chapter, 2); assert.equal(c.won, null);
  assert.equal(c.missionsDone, 2 + STORY_GAP[1] + STORY_GAP[2], 'at least 7 missions after the oath');
});

test('winning: chapter 3 settles into peace, the crown, hero prices, legend boards and the victory node', () => {
  const w = quiet(fresh('adventurers', 42));
  const c = w.c;
  oathAt(w, 'plush', 'hopperion');
  c.rep.men = -60; c.rep.pirates = -80;
  c.story.chapter = 2; c.story.sideSince = 2;
  w.events.length = 0;
  settleMission(w, inst({ story: 3, giver: 'plush', target: c.story.enemy, gold: 720, bonusGold: 0 }));
  assert.equal(c.won, 'plush'); assert.equal(c.flags.crown, 1); assert.equal(c.story.chapter, 3);
  assert.ok(FACTION_IDS.every((f) => c.rep[f] >= -10), 'peace: nobody is HOSTILE');
  assert.ok(evs(w, 'trophy').some((e) => e.faction === 'plush'));
  assert.ok(evs(w, 'missionDone').some((e) => e.story === 3));
  assert.equal(w.player.crown, true);
  assert.equal(storyOpen(c), false);
  assert.deepEqual(boardRules(c, planetById(w, 'hopperion')), { story: null, storyNeed: 0, legend: true });
  assert.equal(priceAt(c, planetById(w, 'bambu'), 'tech', 100), Math.round(100 * 0.7 * PLANET_INFO.bambu.bias.tech));
  c.rep.men = 50; addRep(w, 'men', 20);
  assert.equal(c.rep.men, 60, 'the ceiling is back to 60, no halving');
  assert.equal(w.dialog, null);
  // the victory node opens 2.5 s later (stepped by hand: runSteps closes dialogs)
  const w2 = quiet(fresh('adventurers', 43));
  oathAt(w2, 'fantasy', 'grizzelda');
  settleMission(w2, inst({ story: 3, giver: 'fantasy', target: w2.c.story.enemy }));
  for (let i = 0; i < 2.4 * 60; i++) { simStep(w2, null, DT); assert.equal(w2.dialog, null); w2.events.length = 0; }
  for (let i = 0; i < 0.3 * 60 && !w2.dialog; i++) simStep(w2, null, DT);
  assert.equal(w2.dialog && w2.dialog.id, 'victory', 'the victory node after 2.5 s');
  assert.equal(allegianceView(w2.c).banner, 'HEROES OF THE FREE GALAXIA');
  win(w2);
  assert.equal(w2.c.won, 'fantasy', 'winning twice changes nothing');
});

// ---------------------------------------------------------------- the level rule (12.3 item 14)

test('12.3 item 14: a class 1 crew waits at level 5; a frigate opens 6 and 7', () => {
  const w = quiet(fresh('adventurers', 20));
  const c = w.c;
  for (let i = 0; i < 9; i++) settleMission(w, inst({ level: missionLevel(c) }));
  assert.equal(c.rank, 6, 'waits one step above the cap');
  assert.equal(missionLevel(c), 5);
  assert.ok(c.tips.bigger1, 'the bigger1 tip');
  c.ships.plush2 = blankHull();
  c.hull = 'plush2';
  assert.equal(missionLevel(c), 6);
  settleMission(w, inst({ level: missionLevel(c) }));
  assert.equal(missionLevel(c), 7);
  settleMission(w, inst({ level: 7 })); settleMission(w, inst({ level: 7 }));
  assert.equal(missionLevel(c), 7); assert.equal(c.rank, 8);
  assert.ok(c.tips.bigger2, 'the bigger2 tip');
  c.hull = 'tricannon';
  assert.equal(missionLevel(c), 5); assert.equal(c.rank, 8);
  for (const k of [1, 2, 3]) assert.equal(CLASS.levelCap[k - 1], [5, 7, 8][k - 1]);
});

// ---------------------------------------------------------------- patrols, backup, strays (40 2.5; 12.3 item 15)

test('patrol rows follow the mission level and teams follow the tiers', () => {
  const w = quiet(fresh('adventurers', 21));
  const c = w.c;
  const types = (id) => w.ships.filter((s) => s.tag === `patrol:${id}`).map((s) => s.type).sort().join();
  assert.equal(types('vulpina'), 'scout,scout');
  c.rep.men = -40;
  run(w, 2.2);
  assert.ok(w.ships.filter((s) => s.tag === 'patrol:vulpina').every((s) => s.team === 'E'), 'HOSTILE: on sight');
  c.rank = 8; c.ships.plush3 = blankHull(); c.hull = 'plush3';
  for (const s of w.ships) if (s.tag === 'patrol:vulpina') s.gone = true;
  w.player.x = 0; w.player.y = 14000; // far from every planet so the upkeep refills
  run(w, 6.5);
  assert.equal(types('vulpina'), 'bulwark,frigate', 'yard row at level 7 and 8');
});

test('FRIENDLY backup: the patrol joins a fight near its planet, never against its own, and stands down after 6 calm s', () => {
  const w = quiet(fresh('adventurers', 44));
  const c = w.c;
  c.rep.men = 40;
  const pl = planetById(w, 'vulpina');
  const pats = () => w.ships.filter((s) => s.tag === 'patrol:vulpina' && s.alive);
  parkInOrbit(w, w.player, pl, 1, 0, 900);
  run(w, 2.2);
  assert.ok(pats().every((s) => s.team === 'N'));
  // one of their own picks the fight: no help
  const own = dummy(w, 'fighter', 'men', w.player.x + 800, w.player.y, { mode: 'park' });
  run(w, 2.2);
  assert.ok(pats().every((s) => s.team === 'N'), 'they will not shoot their own');
  own.gone = true;
  const pir = dummy(w, 'fighter', 'pirates', w.player.x + 800, w.player.y, { mode: 'park' });
  w.events.length = 0;
  for (let i = 0; i < 2.2 * 60; i++) { simStep(w, null, DT); w.dialog = null; }
  assert.ok(pats().length && pats().every((s) => s.team === 'P' && s.ai.home === w.player), 'backup');
  assert.equal(evs(w, 'msg').filter((e) => e.text === 'Men patrol: "Friends in trouble! Moving to assist."').length, 1, 'said once');
  pir.gone = true;
  run(w, 3);
  assert.ok(pats().every((s) => s.team === 'P'), 'still with us after 3 calm s');
  run(w, 6);
  assert.ok(pats().every((s) => s.team === 'N' && s.ai.home === pl), 'back to orbit');
});

test('patrol approach lines: WARY watch you, ALLIED welcome you back', () => {
  const w = quiet(fresh('adventurers', 45));
  const c = w.c;
  c.rep.men = -10;
  const pl = planetById(w, 'whiskeron');
  w.player.x = pl.x + 4000; w.player.y = pl.y; w.player.vx = 0; w.player.vy = 0;
  run(w, 2.2);
  parkInOrbit(w, w.player, pl, 1, 0, 500);
  w.events.length = 0;
  for (let i = 0; i < 2.2 * 60; i++) { simStep(w, null, DT); w.dialog = null; }
  assert.ok(evs(w, 'msg').some((e) => e.text === 'Men patrol: "We are watching you. Keep your hands where our scanners can see them."' && e.tone === 'warn'));
});

test('12.3 item 15: strays wander off; mission ships, structures and the wingman stay', () => {
  const w = quiet(fresh('adventurers', 22));
  oathAt(w, 'fantasy', 'quillhaven');
  const p = w.player;
  const convoy = dummy(w, 'freighter', 'men', p.x + 6000, p.y, { team: 'P', missionId: 3 });
  const struct = dummy(w, 'turret', 'men', p.x - 6000, p.y, { team: 'E', missionId: null });
  const enc = dummy(w, 'scout', 'plush', p.x, p.y + 6000, { team: 'N', tag: 'enc' });
  run(w, 30);
  assert.ok(w.ships.includes(convoy), 'mission convoy');
  assert.ok(w.ships.includes(struct), 'immovable structure');
  assert.ok(w.ships.some((s) => s.tag === 'wingman'), 'wingman');
  assert.ok(!w.ships.includes(enc), 'an old encounter ship is gone');
});

// ---------------------------------------------------------------- kills and provocation (40 2.4, 12.2)

test('kill gold: full for the crew, half for allies, rep -1 for non-mission ships', () => {
  const w = quiet(fresh('adventurers', 23));
  const c = w.c;
  const a = dummy(w, 'fighter', 'men', 9000, 9000), b = dummy(w, 'fighter', 'men', 9100, 9000), m = dummy(w, 'fighter', 'men', 9200, 9000, { missionId: 4 });
  const g0 = c.gold, r0 = c.rep.men;
  killShip(w, a, { srcTeam: 'P', fromPlayer: true });
  killShip(w, b, { srcTeam: 'P', fromPlayer: false });
  killShip(w, m, { srcTeam: 'P', fromPlayer: true });
  run(w, 0.1);
  assert.equal(c.gold - g0, a.bounty + Math.round(b.bounty * 0.5) + m.bounty);
  assert.equal(c.rep.men - r0, -2, 'the mission ship costs nothing extra');
  assert.equal(c.kills, 3);
  c.rep.men = REP.killFloor;
  killShip(w, dummy(w, 'fighter', 'men', 9000, 9300), { srcTeam: 'P', fromPlayer: true });
  run(w, 0.1);
  assert.equal(c.rep.men, REP.killFloor, 'never below -40 for kills');
});

test('provocation: neutrals of that faction within 1600 join in, -6 once (-10 for a pledged crew\'s rival)', () => {
  const setup = (pledgeTo) => {
    const w = quiet(fresh('adventurers', 46));
    if (pledgeTo) oathAt(w, pledgeTo, w.planets.find((p) => p.faction === pledgeTo).id);
    const c = w.c;
    c.rep.men = 10;
    const p = w.player;
    p.x = 9000; p.y = 9000; p.vx = 0; p.vy = 0;
    const a = dummy(w, 'fighter', 'men', 9600, 9000, { team: 'N', mode: 'park' });
    const b = dummy(w, 'fighter', 'men', 10400, 9000, { team: 'N', mode: 'park' });
    const far = dummy(w, 'fighter', 'men', 12000, 9000, { team: 'N', mode: 'park' });
    const other = dummy(w, 'fighter', 'plush', 9700, 9000, { team: 'N', mode: 'park' });
    const sentry = dummy(w, 'fighter', 'men', 9800, 9100, { team: 'N', mode: 'park', sentry: { sensorR: 400 } });
    // past the stray-shot grudge (0.3 of hull and shields), not enough to sink them
    for (const s of [a, b]) damageShip(w, s, 0.31 * (s.maxHp + s.shCap), { noShield: true, fromPlayer: true, srcTeam: 'P' });
    assert.ok(a.alive && b.alive && a.provoked && b.provoked);
    w.events.length = 0;
    simStep(w, null, DT);
    return { w, c, a, b, far, other, sentry };
  };
  let r = setup(null);
  assert.deepEqual([r.a.team, r.b.team, r.far.team, r.other.team, r.sentry.team], ['E', 'E', 'N', 'N', 'N']);
  assert.equal(r.c.rep.men, 10 + REP.provoke, 'once per incident');
  assert.equal(evs(r.w, 'msg').filter((e) => e.text === 'You attacked The Men! They will remember that.').length, 1);
  r = setup('plush');
  assert.equal(r.c.rep.men, 10 + REP.provokeRival, 'a rival of the ally');
  r = setup('pirates');
  assert.equal(r.c.rep.men, 10 + REP.provokeRival, 'every war faction is a pirate ally\'s rival');
});

// ---------------------------------------------------------------- ordnance, docking, warp (12.3 item 16)

test('12.3 item 16: docking tops ordnance up to 4; no ordnance heavy, no ordnance rows', () => {
  const w = quiet(fresh());
  const c = w.c;
  dockAt(w, 'hopperion');
  choose(w, 'stores');
  assert.ok(option(w, 'ord').disabled && option(w, 'ordFill').disabled);
  assert.equal(option(w, 'ord').why, 'no heavy weapon needs it');
  assert.equal(option(w, 'ordFill').why, 'no heavy weapon needs it');
  c.ships.tricannon.tech.heavy = { id: 'swarm', mk: 1, paid: 130 };
  refitPlayerShip(w);
  c.ordnance = 0;
  dockAt(w, 'hopperion');
  assert.equal(c.ordnance, 4);
  c.ordnance = 9;
  dockAt(w, 'hopperion');
  assert.equal(c.ordnance, 9);
  choose(w, 'stores');
  assert.notEqual(option(w, 'ord').why, 'no heavy weapon needs it');
});

test('docking fills the gadget and maneuver; a warp clears statuses and gives 1 s of invuln; no campaign, no warp', () => {
  const w = quiet(fresh('pirates'));
  const c = w.c, p = w.player;
  assert.ok(p.maneuver.cooldown > 0, 'the pirates fly with boosters');
  p.maneuver.charge = 0; p.gadget.charge = 0;
  dockAt(w, 'scallywag');
  assert.equal(p.maneuver.charge, p.maneuver.cooldown * p.maneuver.charges);
  assert.equal(p.gadget.charge, p.gadget.cooldown * p.gadget.charges);
  w.dialog = null;
  applyStatus(w, p, 'burn', 6, { dps: 2 });
  applyStatus(w, p, 'jammed', 3);
  assert.ok(p.burnT > 0 && p.jamT > 0);
  p.warp = 100; c.cells = 2; w.hostilesNear = false;
  assert.equal(warpBlocked(w), null);
  const w0 = w.counters.warps;
  assert.ok(warpTo(w, planetById(w, 'whiskeron')));
  assert.equal(w.counters.warps, w0 + 1);
  assert.equal(c.cells, 1); assert.equal(p.warp, 0);
  assert.ok(p.invuln >= 1);
  assert.deepEqual([p.burnT, p.jamT, p.bubN, p.stunT], [0, 0, 0, 0]);
  p.warp = 100; c.cells = 0;
  assert.equal(warpBlocked(w), 'No energy cells');
  c.cells = 1; w.hostilesNear = true;
  assert.equal(warpBlocked(w), 'Enemies too close');
  w.c = null; p.warp = 100;
  assert.equal(warpBlocked(w), 'No warp here');
  assert.equal(warpTo(w, planetById(w, 'hopperion')), false);
});

// ---------------------------------------------------------------- allegianceView (40 3.6)

test('allegianceView: banners, chips, planet labels and boosts in every state', () => {
  const w = quiet(fresh('adventurers', 47));
  const c = w.c;
  let v = allegianceView(c);
  assert.equal(v.banner, 'FREE AGENTS');
  assert.deepEqual(v.chips.map((x) => x.faction), FACTION_IDS);
  assert.deepEqual(v.chips.map((x) => x.tier), ['NEUTRAL', 'NEUTRAL', 'NEUTRAL', 'HOSTILE']);
  assert.ok(v.chips.every((x) => !x.locked && x.role === null && x.cap === (REP.capFree + 100) / 200));
  assert.equal(v.chips[0].bar, (10 + 100) / 200);
  assert.equal(v.planets.hopperion.label, 'Plushies · NEUTRAL');
  assert.deepEqual(v.boosts, []);
  assert.equal(allegianceView(fresh('pirates').c).banner, 'FREELANCE SCOUNDRELS');
  c.rep.plush = 50; c.doneBy.plush = 4;
  assert.equal(allegianceView(c).chips[1].pledgeReady, true);
  oathAt(w, 'plush', 'hopperion');
  c.boost.fed = 1; c.boost.insured = 1;
  v = allegianceView(c);
  assert.equal(v.banner, 'HONORARY PLUSHIES');
  assert.equal(v.ally, 'plush'); assert.equal(v.homePort, 'hopperion'); assert.equal(v.crown, false);
  const chip = (f) => v.chips.find((x) => x.faction === f);
  assert.deepEqual([chip('plush').role, chip('plush').tier, chip('plush').tierIndex, chip('plush').cap, chip('plush').locked], ['ally', 'ALLIED', 4, null, false]);
  assert.equal(chip(c.story.enemy).role, 'enemy');
  const otherRival = rivalsOf('plush').find((f) => f !== c.story.enemy);
  assert.equal(chip(otherRival).role, 'rival');
  assert.equal(chip('pirates').role, null);
  assert.ok(['men', 'fantasy', 'pirates'].every((f) => chip(f).locked && chip(f).cap === (REP.capPledged + 100) / 200));
  assert.equal(v.planets.hopperion.label, 'Plushies · ALLIED · HOME');
  assert.match(v.planets.whiskeron.label, /· RIVAL$/);
  assert.match(v.planets.grizzelda.label, /· RIVAL$/);
  assert.doesNotMatch(v.planets.scallywag.label, /RIVAL/);
  assert.deepEqual(v.boosts.map((b) => b.id), ['stuffing', 'fed', 'insured']);
  assert.ok(JSON.parse(JSON.stringify(v)), 'plain data');
  for (const [f, banner] of [['men', 'CREW OF DESTINY'], ['fantasy', 'CHAMPIONS OF THE FREE'], ['pirates', 'CREW OF THE ROCK']]) {
    const x = quiet(fresh('adventurers', 48));
    oathAt(x, f, x.planets.find((p) => p.faction === f).id);
    assert.equal(allegianceView(x.c).banner, banner);
    x.c.won = f;
    assert.equal(allegianceView(x.c).crown, true);
  }
});

// ---------------------------------------------------------------- the swap nudge (40 7.4)

test('the swap nudge: every settled mission sets it; the crew row, accepting, launching or the swap screen clear it', () => {
  const w = quiet(fresh('adventurers', 49));
  const c = w.c;
  for (let i = 0; i < 2; i++) {
    w.events.length = 0;
    settleMission(w, inst({}));
    assert.equal(evs(w, 'nudge').length, 1, `mission ${i + 1}`);
    assert.ok(c.flags.swapNudge);
  }
  dockAt(w, 'hopperion');
  assert.equal(option(w, 'crew').tone, 'nudge');
  w.events.length = 0;
  assert.ok(choose(w, 'crew'));
  assert.deepEqual(evs(w, 'openCrew'), [{ type: 'openCrew', from: 'planet' }]);
  assert.equal(w.dialog.id, 'hub', 'the dialog stays open');
  assert.ok(!c.flags.swapNudge);
  settleMission(w, inst({}));
  launch(w);
  assert.ok(!c.flags.swapNudge, 'cleared on launch');
  settleMission(w, inst({}));
  swapNudgeSeen(w);
  assert.ok(!c.flags.swapNudge, 'cleared when the swap screen opens another way');
});

// ---------------------------------------------------------------- tips (40 §7; D4, D10, D12, D13)

test('the tip registry: every line within its limit, tokens filled at their longest (40 7.1, 12.3 item 17)', () => {
  const problems = [];
  const texts = (k) => { const t = TIPS[k].text; return typeof t === 'string' ? [t] : Object.values(t); };
  for (const k of Object.keys(TIPS)) {
    const role = TIPS[k].role;
    assert.ok(['helm', 'weapons', 'eng', 'all'].includes(role), k);
    for (const t of texts(k)) {
      const s = fillTip(t, TIP_LONGEST);
      assert.doesNotMatch(s, /\{(planet|heavy name|STATION|F|planetA|planetB)\}/, `${k}: content token left`);
      const max = role === 'all' ? 120 : 64;
      if (s.length > max) problems.push(`${k} (${s.length} > ${max}): ${s}`);
      if (role !== 'all') assert.match(s, /^(HELM|WEAPONS|ENGINEER): /, `${k} starts with its station`);
    }
  }
  for (const f of FACTION_IDS) {
    const s = tipText(`pledge:${f}`);
    assert.ok(s && !s.includes('{') && s.length <= 120, s);
  }
  assert.deepEqual(problems, []);
  assert.equal(TIP_LONGEST['heavy name'], 'Singularity Torpedo');
  assert.equal(TIP_LONGEST.planet, 'Scallywag Rock');
  for (const k of ['welcome', 'fly', 'practice', 'cruise', 'brake', 'lock', 'battle', 'focus', 'focusEven', 'arcs', 'flank', 'part', 'heavy',
    'gadget', 'maneuver', 'collision', 'ramWarn', 'well', 'kegs', 'kegShot', 'rockets', 'repair', 'offline', 'cell', 'donor', 'warp', 'tech',
    'perk:computer', 'perk:squishy', 'perk:feast']) assert.ok(FLIGHT_TIPS.includes(k), `flight tip ${k}`);
  assert.deepEqual([...MENU_TIPS].sort(), ['bigger1', 'bigger2', 'mk2', 'newhull', 'pledge', 'rival']);
});

test('paced tips wait out the gap, then flow again (D10)', () => {
  const w = quiet(fresh());
  run(w, 3); // let the welcome tip have its turn
  run(w, TIP.gap + 1);
  assert.equal(tipPaced(w, 'test:a', 'helm', 'A'), true);
  assert.equal(tipPaced(w, 'test:b', 'helm', 'B'), false, 'inside the gap');
  assert.equal(w.tipT, TIP.gap);
  w.tipT = 0.5;
  run(w, 1);
  assert.equal(w.tipT, 0);
  assert.equal(tipPaced(w, 'test:b', 'helm', 'B'), true, 'after the gap');
  assert.equal(tipPaced(w, 'test:a', 'helm', 'A'), false, 'once per save');
  w.tipT = 0;
  w.dialog = { id: 'x', options: [] };
  assert.equal(tipPaced(w, 'test:c', 'helm', 'C'), false, 'never over a dialog');
  w.dialog = null;
  w.player.alive = false;
  assert.equal(tipPaced(w, 'test:c', 'helm', 'C'), false, 'never while wrecked');
  w.player.alive = true;
  assert.equal(w.c.tips['test:c'], undefined, 'nothing recorded');
  assert.equal(tip(w, 'test:c', 'all', 'C'), true, 'the raw tip ignores the pacing');
  assert.equal(tip(w, 'test:c', 'all', 'C'), false);
});

// Every flight tip fires in a scripted scene, once (40 12.3 item 17). Every other flight tip is marked seen, so
// only this one can fire; setup may tick once first to let the trackers see "before".
function tipScene(key, setup, { origin = 'adventurers', seed = 50 } = {}) {
  const w = quiet(fresh(origin, seed)), c = w.c;
  c.tips = Object.fromEntries(FLIGHT_TIPS.filter((k) => k !== key).map((k) => [k, 1]));
  c.time = 100;
  w.tipT = 0; w.dialog = null; w.events.length = 0;
  setup(w, c, w.player);
  w.tipT = 0; w.dialog = null; w.events.length = 0;
  tipsTick(w, DT);
  const ev = evs(w, 'tip').filter((e) => e.key === key);
  assert.equal(ev.length, 1, `${key} fires`);
  assert.equal(ev[0].role, TIPS[key].role, `${key} role`);
  assert.ok(c.tips[key] > 0);
  w.tipT = 0; w.events.length = 0;
  tipsTick(w, DT);
  assert.equal(evs(w, 'tip').length, 0, `${key} never twice`);
  return { w, text: ev[0].text };
}
const prime = (w) => { w.tipT = 1e9; tipsTick(w, DT); }; // trackers see the "before" state, nothing may fire

test('every flight tip of 40 7.2 fires in its scene, once, with its text', () => {
  const far = (w) => { const p = w.player; p.x = 9000; p.y = 9000; p.vx = 0; p.vy = 0; w.nearPlanet = null; w.hostilesNear = false; };
  let r = tipScene('welcome', (w) => { w.nearPlanet = planetById(w, 'hopperion'); });
  assert.equal(r.text, 'Welcome aboard! HELM: press {hail} to hail Hopperion and find a mission.');
  tipScene('fly', (w, c) => { far(w); c.mission = inst({}); });
  tipScene('practice', (w) => { far(w); dummy(w, 'scout', 'pirates', 9500, 9000, { tag: 'junk', harmless: true, passive: true }); });
  tipScene('cruise', (w, c, p) => { far(w); p.power.engines = 2; });
  tipScene('lock', (w) => { far(w); w.hostilesNear = true; });
  tipScene('battle', (w) => { far(w); w.hostilesNear = true; });
  r = tipScene('focus', (w, c, p) => { far(w); p.focus = 'even'; p.shFore = 0.1 * p.capFore; p.shAft = p.capAft; p.lastHitT = w.t; });
  assert.equal(r.text, TIPS.focus.text.fore);
  r = tipScene('focusEven', (w, c, p) => {
    far(w); p.focus = 'fore'; prime(w);
    p.delayAft = 3; prime(w); p.delayAft = 3;
  });
  assert.equal(r.text, TIPS.focusEven.text.fore);
  r = tipScene('arcs', (w, c, p) => {
    far(w);
    const t = dummy(w, 'frigate', 'men', 9600, 9000);
    t.capFore = 50; t.capAft = 50; t.shFore = 0; t.shAft = 40; w.lock = t;
  });
  assert.equal(r.text, TIPS.arcs.text.fore);
  tipScene('flank', (w) => { far(w); const t = dummy(w, 'bulwark', 'men', 9600, 9000); t.a = Math.PI; t.foreShare = 0.9; w.lock = t; });
  tipScene('part', (w, c, p) => { far(w); c.kills = 4; p.ctl.sub = null; w.lock = dummy(w, 'fighter', 'men', 9600, 9000); });
  r = tipScene('heavy', (w, c) => {
    far(w); c.ships.tricannon.tech.heavy = { id: 'swarm', mk: 1, paid: 0 }; refitPlayerShip(w); c.ordnance = 4;
    w.lock = dummy(w, 'fighter', 'men', 9600, 9000);
  });
  assert.equal(r.text, 'WEAPONS: the Cuddle Swarm is ready. Press {heavy}!');
  r = tipScene('gadget', (w, c) => { far(w); c.ships.tricannon.tech.defense = { id: 'aegis', mk: 1, paid: 0 }; refitPlayerShip(w); w.hostilesNear = true; });
  assert.equal(r.text, TIPS.gadget.text.overcharge);
  r = tipScene('maneuver', (w) => { far(w); w.hostilesNear = true; }, { origin: 'pirates' });
  assert.equal(r.text, TIPS.maneuver.text.afterburn);
  tipScene('collision', (w, c, p) => { far(w); prime(w); p.bumpCd = 0.5; p.hp -= 5; });
  tipScene('ramWarn', (w) => {
    far(w); w.hostilesNear = true;
    const s = dummy(w, 'fighter', 'fantasy', 9500, 9000);
    s.tele = { kind: 'ram', t: 0, dur: 0.8, x: s.x, y: s.y, a: Math.PI };
  });
  tipScene('well', (w) => { far(w); w.wells.push({ id: -1, x: 9300, y: 9000, r: 300, team: 'E', player: false }); });
  tipScene('kegs', (w) => { far(w); w.kegs.push({ id: -1, x: 9200, y: 9000, team: 'E', player: false, mine: false }); });
  tipScene('kegShot', (w) => { far(w); w.kegs.push({ id: -1, x: 9300, y: 9000, team: 'E', player: false, mine: false }); });
  tipScene('rockets', (w, c, p) => { far(w); for (let i = 0; i < 3; i++) w.rockets.push({ id: -1 - i, x: 9400, y: 9000 + i * 20, target: p.id, decoy: null, blind: 0, team: 'E', player: false }); });
  tipScene('repair', (w, c, p) => { far(w); p.hp = p.maxHp * 0.5; });
  r = tipScene('offline', (w, c, p) => { far(w); p.stations.find((s) => s.id === 'engine').offline = true; });
  assert.equal(r.text, 'ENGINEER: ENGINE is OFFLINE! Hold {repair} to fix it.');
  tipScene('cell', (w, c, p) => { far(w); p.hp = p.maxHp * 0.3; p.shFore = 0; p.shAft = 0; c.cells = 1; });
  tipScene('donor', (w, c, p) => { far(w); prime(w); p.power.guns += 1; p.power.radar -= 1; });
  tipScene('tech', (w, c) => { c.missionsDone = 1; c.gold = 500; w.nearPlanet = planetById(w, 'hopperion'); w.hostilesNear = false; });
  tipScene('perk:computer', (w, c) => { c.ships.men2 = blankHull(); c.hull = 'men2'; makePlayerShip(w, planetById(w, 'vulpina')); far(w); });
  tipScene('perk:squishy', (w, c) => { c.ships.plush2 = blankHull(); c.hull = 'plush2'; makePlayerShip(w, null); far(w); damageShip(w, w.player, 20, { why: 'collision', noShield: true }); });
  tipScene('perk:feast', (w) => { far(w); w.counters.feastRepairs = 1; });
});

test('the brake and warp tips read the mission hint\'s point', () => {
  // a real offer from the first board (the framework places the point)
  const hold = (w, pred) => {
    const offers = offersFor(w, planetById(w, 'hopperion'));
    const o = offers.find((x) => !x.locked && pred(MISSIONS[x.tpl])) || null;
    assert.ok(o, 'a suitable offer');
    acceptMission(w, o);
    run(w, 0.5);
    const h = missionHint(w);
    assert.ok(h && h.point, 'the hint has a point');
    return h.point;
  };
  tipScene('brake', (w) => {
    const pt = hold(w, () => true), p = w.player;
    p.x = pt.x + 500; p.y = pt.y; p.vx = (pt.vx || 0) + 400; p.vy = pt.vy || 0;
    w.nearPlanet = null; w.hostilesNear = false;
  });
  tipScene('warp', (w, c) => {
    const pt = hold(w, (T) => !T.noWarp), p = w.player;
    p.x = pt.x > 0 ? pt.x - 7000 : pt.x + 7000; p.y = pt.y; p.vx = 0; p.vy = 0;
    p.warp = 100; c.cells = 2;
    for (const s of w.ships) if (s.team === 'E') s.gone = true;
    w.nearPlanet = null; w.hostilesNear = false;
  });
});

test('done-watching: the live tip ticks off from counters and state, or times out silently (D12, D13)', () => {
  const live = (key, setup, act, { origin = 'adventurers' } = {}) => {
    const { w } = tipScene(key, setup, { origin });
    assert.equal(w.tipLive && w.tipLive.key, key);
    act(w, w.c, w.player);
    w.events.length = 0;
    tipsTick(w, DT);
    assert.deepEqual(evs(w, 'tipDone'), [{ type: 'tipDone', key }], `${key} done`);
    assert.equal(w.tipLive, null);
    return w;
  };
  const far = (w) => { const p = w.player; p.x = 9000; p.y = 9000; p.vx = 0; p.vy = 0; w.nearPlanet = null; w.hostilesNear = false; };
  live('lock', (w) => { far(w); w.hostilesNear = true; }, (w) => { w.counters.playerHits++; });
  live('cruise', (w, c, p) => { far(w); p.power.engines = 2; }, (w, c, p) => { p.power.engines = 3; });
  live('battle', (w) => { far(w); w.hostilesNear = true; }, (w, c, p) => { p.power.shields++; });
  live('repair', (w, c, p) => { far(w); p.hp = p.maxHp / 2; }, (w) => { w.counters.repairHeldT += 2; });
  live('heavy', (w, c) => {
    far(w); c.ships.tricannon.tech.heavy = { id: 'swarm', mk: 1, paid: 0 }; refitPlayerShip(w); c.ordnance = 4;
    w.lock = dummy(w, 'fighter', 'men', 9600, 9000);
  }, (w) => { w.counters.heavyUses++; });
  live('offline', (w, c, p) => { far(w); p.stations.find((s) => s.id === 'reactor').offline = true; },
    (w, c, p) => { p.stations.find((s) => s.id === 'reactor').offline = false; });
  live('flank', (w) => { far(w); const t = dummy(w, 'bulwark', 'men', 9600, 9000); t.a = Math.PI; t.foreShare = 0.9; w.lock = t; },
    (w) => { w.lock.a = 0; });
  live('cell', (w, c, p) => { far(w); p.hp = p.maxHp * 0.3; p.shFore = 0; p.shAft = 0; c.cells = 1; }, (w) => { w.counters.cellsBurned++; });
  // brake and warp fired raw (their triggers need a mission point; see the test above)
  const b = quiet(fresh('adventurers', 57));
  b.tipT = 1e9; // no flight tip may take over the watch
  assert.ok(tip(b, 'brake', 'helm', TIPS.brake.text));
  b.counters.brakeHeldT += 0.4; b.events.length = 0; tipsTick(b, DT);
  assert.equal(evs(b, 'tipDone').length, 0, 'brake: not yet');
  b.counters.brakeHeldT += 0.1; tipsTick(b, DT);
  assert.deepEqual(evs(b, 'tipDone'), [{ type: 'tipDone', key: 'brake' }]);
  b.notes.warpMap = true;
  assert.ok(tip(b, 'warp', 'helm', TIPS.warp.text));
  b.events.length = 0; tipsTick(b, DT);
  assert.equal(evs(b, 'tipDone').length, 0, 'warp: an old open of the map does not count');
  tipsNote(b, 'warpMap'); tipsTick(b, DT);
  assert.deepEqual(evs(b, 'tipDone'), [{ type: 'tipDone', key: 'warp' }]);
  assert.equal(tip(b, 'warp', 'helm', TIPS.warp.text), false, 'once');
  // fly: speed above 150 for 2 s
  const { w } = tipScene('fly', (x, c) => { x.player.x = 9000; x.player.y = 9000; x.nearPlanet = null; c.mission = inst({}); });
  w.player.vx = 200; w.player.vy = 0;
  for (let i = 0; i < 1.5 * 60; i++) tipsTick(w, DT);
  assert.equal(w.tipLive && w.tipLive.key, 'fly', 'not yet');
  w.player.vx = 100; tipsTick(w, DT); w.player.vx = 200;
  w.events.length = 0;
  for (let i = 0; i < 2.05 * 60; i++) tipsTick(w, DT);
  assert.ok(evs(w, 'tipDone').some((e) => e.key === 'fly'), 'two seconds in a row');
  // welcome: a dialog opens (the hail)
  const h = tipScene('welcome', (x) => { x.nearPlanet = planetById(x, 'hopperion'); }).w;
  h.events.length = 0;
  dockAt(h, 'hopperion');
  assert.deepEqual(evs(h, 'tipDone'), [{ type: 'tipDone', key: 'welcome' }]);
  // a tip with no condition times out silently after TIP.live seconds
  const t = tipScene('collision', (x, c, p) => { x.player.x = 9000; x.player.y = 9000; prime(x); p.bumpCd = 0.5; p.hp -= 5; }).w;
  t.events.length = 0;
  for (let i = 0; i < (TIP.live + 0.1) * 60; i++) tipsTick(t, DT);
  assert.equal(t.tipLive, null);
  assert.equal(evs(t, 'tipDone').length, 0);
});

test('menu and progress tips fire at once from their actions (40 7.3)', () => {
  const w = quiet(fresh('adventurers', 51));
  const c = w.c;
  c.rep.plush = 25;
  w.tipT = 5; // pacing does not hold them back
  addRep(w, 'plush', 10);
  assert.ok(c.tips.mk2, 'mk2 on the first FRIENDLY');
  c.rep.plush = 45; c.doneBy.plush = 4;
  w.events.length = 0;
  addRep(w, 'plush', 10);
  const t = evs(w, 'tip').find((e) => e.key === 'pledge:plush');
  assert.ok(t, 'pledge:plush');
  assert.equal(t.text, 'The Plushies want you as their ALLY! Visit Hopperion or Bambu to take the oath.');
  assert.ok(!c.tips['pledge:men']);
  c.rep.men = 50; c.doneBy.men = 3;
  settleMission(w, inst({ giver: 'men', giverPlanet: 'whiskeron' }));
  assert.ok(c.tips['pledge:men'], 'or by the mission that completes the count');
  const p = quiet(fresh('pirates', 52));
  p.c.doneBy.pirates = 3; p.c.rep.pirates = 60;
  settleMission(p, inst({ giver: 'pirates', giverPlanet: 'scallywag' }));
  assert.ok(evs(p, 'tip').some((e) => e.key === 'pledge:pirates' && e.text === 'The Pirates want you as their ALLY! Visit Scallywag Rock to take the oath.'));
  oathAt(w, 'plush', 'hopperion');
  w.events.length = 0;
  dockAt(w, 'grizzelda');
  assert.ok(evs(w, 'tip').some((e) => e.key === 'rival'), 'rival on the first dock at a rival planet');
  w.events.length = 0;
  dockAt(w, 'whiskeron');
  assert.equal(evs(w, 'tip').length, 0, 'once');
  c.ships.plush2 = blankHull(); c.hull = 'plush2'; c.rank = 8;
  settleMission(w, inst({}));
  assert.ok(evs(w, 'tip').some((e) => e.key === 'bigger2' && e.text === TIPS.bigger2.text.pledged));
  const u = quiet(fresh('adventurers', 53));
  u.c.ships.men2 = blankHull(); u.c.hull = 'men2'; u.c.rank = 8;
  settleMission(u, inst({}));
  assert.ok(evs(u, 'tip').some((e) => e.key === 'bigger2' && e.text === TIPS.bigger2.text.free));
});

// ---------------------------------------------------------------- the hull-perk tips (D4)

test('D4 perk:computer: the first launch in a Lancer or a Destiny, once, paced like a flight tip', () => {
  const w = quiet(fresh('adventurers', 54));
  const c = w.c;
  c.gold = 9999; c.rep.men = 40;
  c.tips.welcome = 1;
  run(w, 10);
  assert.ok(!c.tips['perk:computer'], 'not in the Tri-Cannon');
  dockAt(w, 'vulpina');
  choose(w, 'yard');
  choose(w, 'hull:men2'); choose(w, 'yes');
  assert.equal(c.hull, 'men2');
  dockAt(w, 'vulpina');
  assert.ok(choose(w, 'launch'));
  w.tipT = 0;
  run(w, TIP.gap * 3);
  const ev = (w.c.tips['perk:computer'] > 0);
  assert.ok(ev, 'fired after the launch');
  assert.equal(TIPS['perk:computer'].text, 'ENGINEER: Clever Computer! RADAR works one pip stronger.');
  assert.equal(TIPS['perk:computer'].role, 'eng');
  const t0 = c.tips['perk:computer'];
  dockAt(w, 'vulpina'); choose(w, 'launch');
  run(w, TIP.gap * 2);
  assert.equal(c.tips['perk:computer'], t0, 'once per save');
});

test('D4 perk:squishy: the first bump that damages a Snugglecraft or a Big Hug, never another hull', () => {
  for (const [hull, want] of [['plush2', true], ['plush3', true], ['tricannon', false]]) {
    const w = quiet(fresh('adventurers', 55));
    const c = w.c;
    c.tips.welcome = 1;
    if (hull !== 'tricannon') { c.ships[hull] = blankHull(); c.hull = hull; makePlayerShip(w, null); }
    const p = w.player;
    p.x = 9000; p.y = 9000; p.vx = 0; p.vy = 0;
    run(w, 1);
    assert.ok(!c.tips['perk:squishy'], `${hull}: nothing before a bump`);
    damageShip(w, p, 3, { why: 'bonk', noShield: true }); // a bump that only meets the shields does not count:
    p.shFore = 0; p.shAft = 0; p.delayFore = 5; p.delayAft = 5;
    damageShip(w, p, 12, { why: 'crash', x: p.x + p.radius, y: p.y });
    w.tipT = 0;
    run(w, 0.5);
    assert.equal(!!c.tips['perk:squishy'], want, `${hull}: ${w.counters.squishyBumps} squishy bumps`);
    assert.equal(w.counters.squishyBumps > 0, want);
  }
  assert.equal(TIPS['perk:squishy'].text, 'HELM: Squishy hull! Bumps and crashes only hurt half as much.');
  assert.equal(TIPS['perk:squishy'].role, 'helm');
});

test('D4 perk:feast: the first hull repair in a Longship or a Mountain King', () => {
  for (const [hull, want] of [['fantasy2', true], ['fantasy3', true], ['men2', false]]) {
    const w = quiet(fresh('adventurers', 56));
    const c = w.c;
    c.tips.welcome = 1; c.tips.repair = 1;
    c.ships[hull] = blankHull(); c.hull = hull; makePlayerShip(w, null);
    c.tips['perk:computer'] = 1;
    const p = w.player;
    p.x = 9000; p.y = 9000; p.vx = 0; p.vy = 0;
    p.hp = p.maxHp * 0.5;
    const ctl = blankControls();
    ctl.eng.repair = true;
    w.tipT = 0;
    run(w, 2, ctl);
    assert.equal(!!c.tips['perk:feast'], want, `${hull}: ${w.counters.feastRepairs} feast repairs`);
  }
  assert.equal(TIPS['perk:feast'].text, 'ENGINEER: Feast Hall! Our rations go twice as far.');
  assert.equal(TIPS['perk:feast'].role, 'eng');
});

// ---------------------------------------------------------------- names (12.3 item 18)

test('12.3 item 18: no planet leader or story character is in the extras pools', () => {
  const pool = new Set(Object.values(NPC_NAMES).flat());
  for (const info of Object.values(PLANET_INFO)) assert.ok(!pool.has(info.leader.name), info.leader.name);
  for (const n of ['Grukk the Polite', 'Dolga Copperkettle', 'Nimble Nell', 'Big Brain', 'Grandma Marmalade']) assert.ok(!pool.has(n), n);
  assert.ok(FACTIONS.men && PLANETS.length === 7);
});
