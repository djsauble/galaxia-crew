// Campaign (40 12.3 items 1 to 6, 9 to 11, 13 to 16, 18 as far as phases 1 and 2 reach; the mission framework,
// the confirm nodes and the full tip registry arrive in phase 3), plus the one sim step and the ship list.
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
  hail, updateCampaign, tierOf, addRep, pledge, missionLevel, parkInOrbit, applyCrewPerks, towDestination,
  completeQuest, rivalsOf, priceAt, allegianceView, settleMission, storyReady, newCampaign, startCampaign, warpBlocked, warpTo,
} from '../src/sim/campaign.js';
import { choose, walk } from '../src/sim/dialogs.js';
import { tipPaced } from '../src/sim/tips.js';
import { encounterKinds, startEncounter } from '../src/sim/encounters.js';
import { mkQuest } from '../src/sim/legacyquests.js';
import { addProp } from '../src/sim/props.js';
import { ORIGINS, TIP, REP, NPC_NAMES, PLANET_INFO } from '../src/sim/campdata.js';
import { HULLS, CLASS } from '../src/sim/hulldata.js';
import { techPrice } from '../src/sim/techdata.js';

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
  assert.equal(at(0), 'NEUTRAL'); assert.equal(at(29), 'NEUTRAL'); assert.equal(at(30), 'FRIENDLY'); assert.equal(at(100), 'FRIENDLY');
  c.ally = 'men';
  assert.equal(at(-50), 'ALLIED');
});

test('12.3 item 2: addRep ceilings, halving, the ally pinned, one tier event per crossing', () => {
  const w = quiet(fresh());
  const c = w.c;
  c.rep.men = 55;
  assert.equal(addRep(w, 'men', 10), 5); assert.equal(c.rep.men, 60, 'unpledged ceiling 60');
  assert.equal(addRep(w, 'men', 10), 0, 'a swallowed gain');
  c.rep.men = 25;
  w.events.length = 0;
  addRep(w, 'men', 4); addRep(w, 'men', 4); addRep(w, 'men', -4); addRep(w, 'men', 4);
  assert.equal(w.events.filter((e) => e.type === 'repTier').length, 3, 'up, down, up');
  assert.equal(w.events.filter((e) => e.type === 'rep').length, 4);
  c.ally = 'plush'; c.rep.plush = 100;
  for (const [n, half] of [[10, 5], [5, 3], [4, 2], [3, 2], [2, 1], [1, 1]]) { c.rep.men = 0; addRep(w, 'men', n); assert.equal(c.rep.men, half, `+${n} halves to +${half}`); }
  c.rep.men = 0; addRep(w, 'men', -6); assert.equal(c.rep.men, -6, 'losses are never halved');
  c.rep.men = 40; addRep(w, 'men', 20); assert.equal(c.rep.men, 45, 'pledged ceiling 45');
  assert.equal(addRep(w, 'plush', -30), 0); assert.equal(c.rep.plush, 100, 'the ally is pinned');
  c.won = 'plush'; c.rep.men = 50; addRep(w, 'men', 20); assert.equal(c.rep.men, 60, 'after winning: 60 and no halving');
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
  assert.ok(walk(w, ['oath', 'swear', 'b', 'ok']));
  assert.equal(c.ally, 'plush'); assert.equal(c.homePort, 'hopperion'); assert.equal(c.livery, 'plush');
  assert.equal(c.rep.men, 5); assert.equal(c.rep.fantasy, -3); assert.equal(c.rep.pirates, 45, 'not a rival, but capped at 45');
  for (const f of ['men', 'fantasy', 'pirates']) assert.ok(c.rep[f] <= REP.capPledged);
  assert.ok(rivalsOf('plush').includes(c.story.enemy), 'the story enemy is a rival');
  assert.equal(c.story.enemy, 'fantasy', 'the rival with the lowest rep');
  assert.equal(w.player.lastStand, 1, 'Emergency Stuffing packed');
  // Mk III at the lab (after Mk I and II of the ally's item)
  c.ships.tricannon.tech.defense = { id: 'nanostitch', mk: 2, paid: 150 };
  dockAt(w, 'hopperion');
  choose(w, 'tech');
  assert.ok(!option(w, 'buy:defense').disabled, option(w, 'buy:defense').why);
  assert.match(option(w, 'buy:defense').label, /Mk III/);
  // the flagship at the ally's yard
  dockAt(w, 'bambu');
  choose(w, 'yard');
  assert.ok(!option(w, 'hull:plush3').disabled, option(w, 'hull:plush3').why);
  // patrols at ally planets fly with the crew
  run(w, 3);
  const pats = w.ships.filter((s) => s.tag === 'patrol:bambu' || s.tag === 'patrol:hopperion');
  assert.ok(pats.length >= 4 && pats.every((s) => s.team === 'P'), pats.map((s) => s.team).join());
});

test('the Fantasy oath brings a named wingman; Plunder doubles bounties', () => {
  const w = quiet(fresh('adventurers', 12));
  const c = w.c;
  c.rep.fantasy = 50; c.doneBy.fantasy = 4;
  pledge(w, 'fantasy', planetById(w, 'quillhaven'));
  const wing = w.ships.find((s) => s.tag === 'wingman');
  assert.ok(wing && wing.team === 'P' && NPC_NAMES.fantasy.includes(wing.name), 'one wingman from the extras pool');
  assert.equal(c.perk.wingName, wing.name);
  const p = fresh('pirates', 13);
  p.c.encT = 1e9;
  p.c.rep.pirates = 50; p.c.doneBy.pirates = 4;
  pledge(p, 'pirates', planetById(p, 'scallywag'));
  const foe = dummy(p, 'scout', 'men', p.player.x + 900, p.player.y);
  const g0 = p.c.gold;
  killShip(p, foe, { srcTeam: 'P', fromPlayer: true });
  run(p, 0.1);
  assert.equal(p.c.gold - g0, foe.bounty * 2, 'PLUNDER');
});

// ---------------------------------------------------------------- the tech list and the shipyard (12.3 items 4 to 6)

test('12.3 item 4: tech and hull gates', () => {
  const w = quiet(fresh());
  const c = w.c;
  c.gold = 9999;
  const techWhy = (planet, line) => { dockAt(w, planet); choose(w, 'tech'); return option(w, `buy:${line}`).why; };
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
  const hullWhy = (planet, id) => { dockAt(w, planet); choose(w, 'yard'); return option(w, `hull:${id}`).why; };
  c.rep.men = 10;
  assert.equal(hullWhy('vulpina', 'men2'), 'Needs FRIENDLY', 'class 2 at NEUTRAL');
  c.rep.men = 40;
  assert.equal(hullWhy('vulpina', 'men2'), null);
  assert.equal(hullWhy('vulpina', 'men3'), 'Allies only', 'class 3 unless ally');
});

test('12.3 item 5: line lock, strip refunds (50%, 80% at Grizzelda), class prices', () => {
  const w = quiet(fresh());
  const c = w.c;
  c.gold = 9999; c.rep.fantasy = 40; c.rep.plush = 40;
  dockAt(w, 'hopperion');
  choose(w, 'tech');
  const price = option(w, 'buy:gun').cost;
  assert.equal(price, priceAt(c, planetById(w, 'hopperion'), 'tech', techPrice('gun', 1, 1)));
  assert.ok(choose(w, 'buy:gun'));
  assert.deepEqual(c.ships.tricannon.tech.gun, { id: 'bubble', mk: 1, paid: price });
  assert.equal(w.player.tech.gun.id, 'bubble', 'the ship has it at once');
  assert.ok(w.events.some((e) => e.type === 'install' && e.line === 'gun'));
  dockAt(w, 'quillhaven');
  choose(w, 'tech');
  assert.match(option(w, 'buy:gun').why, /MAIN GUN holds the Bubble Blaster/);
  for (const [planet, rate] of [['bambu', 0.5], ['grizzelda', 0.8]]) {
    c.ships.tricannon.tech.gun = { id: 'bubble', mk: 1, paid: 126 };
    dockAt(w, planet);
    choose(w, 'tech');
    const g0 = c.gold;
    assert.ok(choose(w, 'strip:gun'));
    assert.equal(c.gold - g0, Math.floor(126 * rate), `${planet} refunds ${rate * 100}%`);
    assert.equal(c.ships.tricannon.tech.gun, null);
    assert.equal(w.player.tech.gun.id, 'plasma', 'back to stock');
  }
  assert.equal(techPrice('gun', 1, 2), Math.round((techPrice('gun', 1, 1) * 1.5) / 5) * 5, 'class 2 = class 1 × 1.5');
  c.ships.tricannon.tech.heavy = { id: 'kegs', mk: 1, paid: 0 };
  dockAt(w, 'grizzelda');
  choose(w, 'tech');
  const g0 = c.gold;
  choose(w, 'strip:heavy');
  assert.equal(c.gold, g0, 'free items refund nothing');
});

test('12.3 item 6: the hangar keeps each ship\'s tech and hull, and every buy or swap clears the boards', () => {
  const w = quiet(fresh());
  const c = w.c;
  c.gold = 9999; c.rep.plush = 40; c.rank = 6;
  c.ships.tricannon.tech.defense = { id: 'nanostitch', mk: 1, paid: 120 };
  w.player.hp = w.player.maxHp * 0.6;
  dockAt(w, 'bambu');
  c.offers = { bambu: [] };
  choose(w, 'yard');
  assert.ok(choose(w, 'hull:plush2'));
  assert.equal(c.hull, 'plush2'); assert.deepEqual(c.offers, {});
  assert.equal(w.player.hullId, 'plush2'); assert.equal(w.player.tech.defense, null, 'a new hull has an empty grid');
  assert.equal(w.player.hp, w.player.maxHp);
  assert.ok(Math.abs(c.ships.tricannon.hp - 0.6) < 0.01, 'the old ship keeps its damage in the hangar');
  assert.equal(missionLevel(c), 6, 'the first mission in the frigate is one level up');
  c.offers = { bambu: [] };
  assert.ok(choose(w, 'fly:tricannon'));
  assert.equal(c.hull, 'tricannon'); assert.deepEqual(c.offers, {});
  assert.equal(w.player.tech.defense.id, 'nanostitch', 'its tech is right where it was left');
  assert.ok(Math.abs(w.player.hp / w.player.maxHp - 0.6) < 0.01, 'swapping is never a free repair');
  assert.equal(missionLevel(c), 5, 'back in class 1: level 5, rank kept');
  assert.equal(c.rank, 6);
  assert.ok(option(w, 'fly:tricannon').disabled, 'flying it now');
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
          if (state >= 2) { const f = ['men', 'plush', 'fantasy', 'pirates'][state - 2]; c.rep[f] = 50; c.doneBy[f] = 4; pledge(w, f, w.planets.find((p) => p.faction === f)); }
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
          const o = d.options.filter((x) => !x.disabled)[pick % d.options.filter((x) => !x.disabled).length];
          o.act();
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
  updateCampaign(w, DT);
  assert.ok(w.player.alive, 'towed home');
  assert.deepEqual(lists.filter((k) => w[k].length), []);
  assert.equal(w.beams.n, 0);
  assert.ok(!w.props.some((p) => p.missionId), 'no mission props left');
  assert.ok(w.player.invuln > 0 && w.player.warp === 0 && w.player.hp === w.player.maxHp, 'patched up, 3 s of invuln, warp empty');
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
  r = tow((w, c) => { c.gold = 400; c.stats.tows = 1; c.boost.insured = 1; c.boost.overclock = 1; c.boost.fed = 1; c.boost.glitter = 2; });
  assert.equal(r.fee, 0, 'insured'); assert.equal(r.c.boost.insured, 0);
  assert.deepEqual([r.c.boost.overclock, r.c.boost.fed, r.c.boost.glitter], [0, 0, 0], 'timed boosts are lost');
  r = tow((w, c) => { c.gold = 1000; c.stats.tows = 1; c.rep.plush = 50; c.doneBy.plush = 4; pledge(w, 'plush', planetById(w, 'hopperion')); c.perk.stuffing = 0; });
  assert.equal(r.fee, 0, 'towed home to an ally planet'); assert.equal(r.c.perk.stuffing, 1, 'stuffing restored');
  r = tow((w, c) => { c.gold = 1000; c.stats.tows = 1; c.rep.men = 50; c.doneBy.men = 4; pledge(w, 'men', planetById(w, 'whiskeron')); c.lastPlanet = 'hopperion'; c.rep.plush = 10; });
  assert.equal(r.fee, 75, 'pledged, elsewhere: 10%, at most 75');
  r = tow((w, c) => { c.stats.tows = 1; c.rep.plush = -50; });
  assert.notEqual(r.c.lastPlanet, 'hopperion', 'not back to a hostile planet');
  assert.equal(tierOf(r.c, planetById(r.w, r.c.lastPlanet).faction) === 'HOSTILE', false);
  r = tow((w, c) => { c.stats.tows = 1; for (const f of ['men', 'plush', 'fantasy', 'pirates']) c.rep[f] = -80; });
  assert.equal(r.c.lastPlanet, 'hopperion', 'everyone hostile: the last planet anyway');
  r = tow((w, c) => { c.rep.fantasy = 50; c.doneBy.fantasy = 4; pledge(w, 'fantasy', planetById(w, 'quillhaven')); c.perk.wingDown = true; });
  assert.ok(r.w.ships.some((s) => s.tag === 'wingman' && s.alive), 'the wingman is back');
  const w = quiet(fresh('adventurers', 15));
  w.c.rations = 0; w.c.cells = 0;
  wreck(w);
  updateCampaign(w, DT);
  assert.ok(w.c.rations >= 3 && w.c.cells >= 1, 'enough to warp back');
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
  c.rep.men = -60; c.gold = 500;
  dockAt(w, 'whiskeron');
  assert.equal(option(w, 'pay').sub, '100 gold');
  choose(w, 'leave');
  assert.equal(w.dialog, null); assert.ok(w.player.invuln > 0);
});

// ---------------------------------------------------------------- settlement (12.3 item 13), legacy quests

test('12.3 item 13: a completed quest pays once and moves reputation, counters and rank', () => {
  const w = quiet(fresh('adventurers', 17));
  const c = w.c;
  c.offers = { hopperion: [] };
  const q = mkQuest(w, 'raid', planetById(w, 'hopperion'), 1);
  c.quest = q;
  const g0 = c.gold, r0 = { ...c.rep };
  w.events.length = 0;
  completeQuest(w);
  completeQuest(w); // a second call finds nothing to settle
  assert.equal(c.gold - g0, q.gold);
  assert.equal(w.events.filter((e) => e.type === 'missionDone').length, 1);
  assert.equal(w.events.filter((e) => e.type === 'nudge').length, 1);
  assert.equal(c.rep.plush - r0.plush, REP.mission);
  assert.equal(c.rep[q.target] - r0[q.target], REP.victim);
  assert.equal(c.missionsDone, 1); assert.equal(c.doneBy.plush, 1); assert.equal(c.rank, 2);
  assert.equal(c.quest, null); assert.deepEqual(c.offers, {});
  assert.ok(c.flags.swapNudge);
  // pledged: gains halved for non-allies
  c.rep.men = 50; c.doneBy.men = 4;
  pledge(w, 'men', planetById(w, 'whiskeron'));
  c.quest = mkQuest(w, 'raid', planetById(w, 'bambu'), 2);
  const p0 = c.rep.plush;
  completeQuest(w);
  assert.equal(c.rep.plush - p0, 5);
  assert.equal(c.story.sideSince, 1, 'side missions count toward the final');
  // abandoning costs 3 with the giver and pays nothing
  dockAt(w, 'vulpina');
  c.quest = mkQuest(w, 'raid', planetById(w, 'bambu'), 2);
  const g1 = c.gold, b0 = c.rep.plush;
  assert.ok(walk(w, ['missions', 'abandon', 'yes']));
  assert.equal(c.quest, null); assert.equal(c.gold, g1); assert.equal(c.rep.plush, b0 - 3);
});

test('the final battle is offered to allies after the side missions, and winning ends the war', () => {
  const w = quiet(fresh('adventurers', 18));
  const c = w.c;
  c.rep.plush = 50; c.doneBy.plush = 4;
  pledge(w, 'plush', planetById(w, 'hopperion'));
  dockAt(w, 'hopperion');
  choose(w, 'missions');
  assert.ok(!w.dialog.options.some((o) => o.tone === 'star'), 'not yet');
  c.story.sideSince = 3; c.offers = {};
  dockAt(w, 'hopperion');
  choose(w, 'missions');
  const fin = w.dialog.options.find((o) => o.tone === 'star');
  assert.ok(fin, 'the starred final');
  choose(w, fin.key); choose(w, 'accept');
  assert.equal(c.quest.type, 'final');
  completeQuest(w);
  assert.equal(c.won, 'plush'); assert.equal(c.flags.crown, 1);
  assert.ok(Object.values(c.rep).every((r) => r >= -10), 'peace');
  assert.ok(w.events.some((e) => e.type === 'trophy' && e.faction === 'plush'));
  run(w, 3);
  assert.equal(allegianceView(c).banner, 'HUGGERS OF THE GALAXIA');
  assert.equal(storyReady(c), false);
});

test('settleMission takes the mission framework\'s instances too (40 10.3)', () => {
  const w = quiet(fresh('adventurers', 19));
  const c = w.c;
  c.mission = { uid: 1, tpl: 'nonexistent', giver: 'men', giverPlanet: 'whiskeron', target: 'pirates', gold: 90, bonusGold: 30, story: 0, vars: {} };
  const g0 = c.gold;
  settleMission(w, c.mission, { bonus: true });
  assert.equal(c.gold - g0, 120); assert.equal(c.mission, null); assert.equal(c.missionBag.mdone.nonexistent, 1);
});

// ---------------------------------------------------------------- the level rule (12.3 item 14)

test('12.3 item 14: a class 1 crew waits at level 5; a frigate opens 6 and 7', () => {
  const w = quiet(fresh('adventurers', 20));
  const c = w.c;
  for (let i = 0; i < 9; i++) { c.quest = mkQuest(w, 'raid', planetById(w, 'hopperion'), missionLevel(c)); completeQuest(w); }
  assert.equal(c.rank, 6, 'waits one step above the cap');
  assert.equal(missionLevel(c), 5);
  c.ships.plush2 = { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: 650 };
  c.hull = 'plush2';
  assert.equal(missionLevel(c), 6);
  c.quest = mkQuest(w, 'raid', planetById(w, 'hopperion'), missionLevel(c)); completeQuest(w);
  assert.equal(missionLevel(c), 7);
  c.hull = 'tricannon';
  assert.equal(missionLevel(c), 5); assert.equal(c.rank, 7);
  for (const k of [1, 2, 3]) assert.equal(CLASS.levelCap[k - 1], [5, 7, 8][k - 1]);
});

// ---------------------------------------------------------------- patrols and strays (40 2.5; 12.3 item 15)

test('patrol rows follow the mission level and teams follow the tiers', () => {
  const w = quiet(fresh('adventurers', 21));
  const c = w.c;
  const types = (id) => w.ships.filter((s) => s.tag === `patrol:${id}`).map((s) => s.type).sort().join();
  assert.equal(types('vulpina'), 'scout,scout');
  c.rep.men = -40;
  run(w, 2.2);
  assert.ok(w.ships.filter((s) => s.tag === 'patrol:vulpina').every((s) => s.team === 'E'), 'HOSTILE: on sight');
  c.rank = 8; c.ships.plush3 = { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: 0 }; c.hull = 'plush3';
  for (const s of w.ships) if (s.tag === 'patrol:vulpina') s.gone = true;
  w.player.x = 0; w.player.y = 14000; // far from every planet so the upkeep refills
  run(w, 6.5);
  assert.equal(types('vulpina'), 'bulwark,frigate', 'yard row at level 7 and 8');
});

test('12.3 item 15: strays wander off; mission ships, structures and the wingman stay', () => {
  const w = quiet(fresh('adventurers', 22));
  const c = w.c;
  c.rep.fantasy = 50; c.doneBy.fantasy = 4;
  pledge(w, 'fantasy', planetById(w, 'quillhaven'));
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

// ---------------------------------------------------------------- ordnance at the dock (12.3 item 16)

test('12.3 item 16: docking tops ordnance up to 4; no ordnance heavy, no ordnance rows', () => {
  const w = quiet(fresh());
  const c = w.c;
  dockAt(w, 'hopperion');
  choose(w, 'stores');
  assert.ok(option(w, 'ord').disabled && option(w, 'ordFill').disabled);
  assert.equal(option(w, 'ord').why, 'no heavy weapon needs it');
  c.ships.tricannon.tech.heavy = { id: 'swarm', mk: 1, paid: 130 };
  c.ordnance = 0;
  dockAt(w, 'hopperion');
  assert.equal(c.ordnance, 4);
  c.ordnance = 9;
  dockAt(w, 'hopperion');
  assert.equal(c.ordnance, 9);
  choose(w, 'stores');
  assert.ok(!option(w, 'ord').disabled || option(w, 'ord').why !== 'no heavy weapon needs it');
});

// ---------------------------------------------------------------- docking and warp refresh the ship (10 5.1, 1.8, §2)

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
  assert.ok(!warpBlocked(w), warpBlocked(w));
  assert.ok(warpTo(w, planetById(w, 'whiskeron')));
  assert.ok(p.invuln >= 1);
  assert.deepEqual([p.burnT, p.jamT, p.bubN, p.stunT], [0, 0, 0, 0]);
  w.c = null; p.warp = 100;
  assert.equal(warpBlocked(w), 'No warp here');
  assert.equal(warpTo(w, planetById(w, 'hopperion')), false);
});

// ---------------------------------------------------------------- names (12.3 item 18), kill gold

test('12.3 item 18: no planet leader or story character is in the extras pools', () => {
  const pool = new Set(Object.values(NPC_NAMES).flat());
  for (const info of Object.values(PLANET_INFO)) assert.ok(!pool.has(info.leader.name), info.leader.name);
  for (const n of ['Grukk the Polite', 'Dolga Copperkettle', 'Nimble Nell', 'Big Brain', 'Grandma Marmalade']) assert.ok(!pool.has(n), n);
});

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
});
