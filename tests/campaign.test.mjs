// Campaign: start, hailing, quests, the one sim step and the ship list. Run: node tests/campaign.test.mjs
import { test, assert } from './lib/harness.mjs';
import { freshWorld as fresh, runSteps as run, dummy } from './lib/worlds.mjs';
import { newWorld, newGame, simStep, canStep, DT } from '../src/sim/game.js';
import { stepWorld } from '../src/sim/world.js';
import { killShip } from '../src/sim/damage.js';
import { applyCrew, blankControls } from '../src/sim/crew.js';
import { hail, updateCampaign } from '../src/sim/campaign.js';
import { tipPaced } from '../src/sim/tips.js';
import { ORIGINS } from '../src/sim/data.js';
import { TIP } from '../src/sim/campdata.js';
import { runMission } from './balance.mjs';

// ---------------------------------------------------------------- v1 (assertions unchanged)

test('both origins start in a stable parking orbit', () => {
  for (const o of Object.keys(ORIGINS)) {
    const w = fresh(o);
    w.c.encT = 1e9;
    const pl = w.planets.find((p) => p.id === w.c.lastPlanet);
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

test('a starter crew wins the first mission of each kind', () => {
  for (const type of ['raid', 'recon', 'battle', 'delivery']) {
    const r = runMission({ type, level: 1, skill: 'ok', seed: 42 });
    assert.ok(r.win, `${type} level 1 failed`);
  }
});

// ---------------------------------------------------------------- the one step (game.js)

const snapshot = (w) => JSON.stringify({
  t: w.t, time: w.c.time, gold: w.c.gold, rng: w.rng(),
  ships: w.ships.map((s) => [s.id, s.x, s.y, s.vx, s.vy, s.a, s.hp, s.shield, s.alive]),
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
  const w = fresh();
  w.c.encT = 1e9;
  const ctl = { ...w.player.ctl };
  for (let i = 0; i < 120; i++) { simStep(w, null, DT); w.events.length = 0; }
  assert.deepEqual(w.player.ctl, ctl);
  assert.ok(canStep(w));
  w.dialog = { id: 'x', options: [] };
  assert.ok(!canStep(w));
});

test('w.byId stays in step with w.ships through kills and a tow', () => {
  const w = fresh('adventurers', 9);
  w.c.encT = 1e9;
  const ships = w.ships;
  const check = () => {
    assert.equal(w.ships, ships, 'pruning compacts the same array');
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

test('the tow empties every transient list (40 §8)', () => {
  const w = fresh('adventurers', 9);
  w.c.encT = 1e9;
  // entries in the lists whose phase-0 updaters are stubs, so they sit there until something clears them
  const lists = ['rockets', 'torps', 'wells', 'kegs', 'flames', 'puffs', 'clouds'];
  for (const k of lists) w[k].push({ id: -1, x: 0, y: 0, team: 'E', player: false });
  run(w, 1);
  assert.ok(lists.every((k) => w[k].length === 1));
  killShip(w, w.player, {});
  run(w, 5);
  assert.ok(w.player.alive, 'towed home');
  const left = [...lists, 'shots', 'bubbles', 'decoys', 'missiles'].filter((k) => w[k].length);
  assert.deepEqual(left, []);
  assert.equal(w.beams.n, 0);
});

// ---------------------------------------------------------------- the test helpers and paced tips

test('runSteps(w, secs) steps the sim exactly secs × 60 times', () => {
  const w = fresh();
  w.c.encT = 1e9;
  for (const secs of [1 / 60, 0.1, 0.5, 1, 2, 3, 5, 8]) {
    const t0 = w.t;
    run(w, secs);
    assert.equal(Math.round((w.t - t0) / DT), Math.round(secs * 60), `${secs} s`);
  }
});

test('paced tips wait out the gap, then flow again (D10)', () => {
  const w = fresh();
  w.c.encT = 1e9;
  assert.equal(tipPaced(w, 'test:a', 'helm', 'A'), true);
  assert.equal(tipPaced(w, 'test:b', 'helm', 'B'), false, 'inside the gap');
  assert.equal(w.tipT, TIP.gap);
  run(w, TIP.gap + 1);
  assert.equal(w.tipT, 0);
  assert.equal(tipPaced(w, 'test:b', 'helm', 'B'), true, 'after the gap');
  assert.equal(tipPaced(w, 'test:a', 'helm', 'A'), false, 'once per save');
});
