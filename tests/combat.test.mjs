// Flight, power, damage, stations and the shared sim helpers. Run: node tests/combat.test.mjs
import { test, assert } from './lib/harness.mjs';
import { freshWorld as fresh, runSteps as run, dummy } from './lib/worlds.mjs';
import { predictPath, createWorld } from '../src/sim/world.js';
import { damageShip } from '../src/sim/damage.js';
import { makeShip } from '../src/sim/ships.js';
import { spawnShip } from '../src/sim/enemies.js';
import { blankControls, adjustPower, powerDonor } from '../src/sim/crew.js';
import { POWER, PLANET_SPEED } from '../src/sim/data.js';
import { HULLS } from '../src/sim/hulldata.js';
import { hostile, canAffect, isThreat, arcOf, heft, radarPips, stationOf, stationOff, shipById, anchorPos, K } from '../src/sim/core.js';
import { lvl, localToWorld } from '../src/sim/util.js';

// ---------------------------------------------------------------- v1 (assertions unchanged)

test('helm: stick turns and thrusts the ship; brake stops it', () => {
  const w = fresh();
  const c = blankControls();
  c.helm.sx = 1;
  run(w, 3, c);
  assert.ok(Math.hypot(w.player.vx, w.player.vy) > 200);
  c.helm.sx = 0; c.helm.brake = 1;
  run(w, 4, c);
  assert.ok(Math.hypot(w.player.vx, w.player.vy) < 40);
});

test('power pips never exceed the reactor budget', () => {
  const w = fresh();
  const s = w.player;
  for (let i = 0; i < 40; i++) adjustPower(w, s, POWER.systems[i % 4], i % 3 ? 1 : -1);
  const total = POWER.systems.reduce((a, k) => a + s.power[k], 0);
  assert.ok(total <= s.pips);
  for (const k of POWER.systems) assert.ok(s.power[k] >= 0 && s.power[k] <= POWER.maxPer);
});

test('matched shields absorb everything; mismatched shields leak half', () => {
  const w = fresh();
  const a = spawnShip(w, 'destroyer', 'men', 'E', 9000, 9000, 1); // energy shields
  const hp = a.hp;
  damageShip(w, a, 20, 'E');
  assert.equal(a.hp, hp);
  damageShip(w, a, 20, 'K');
  assert.ok(Math.abs(hp - a.hp - 10) < 0.01);
});

test('focused fire knocks a station offline and it comes back', () => {
  const w = fresh();
  const a = spawnShip(w, 'destroyer', 'men', 'E', 9000, 9000, 1);
  a.shield = 0;
  for (let i = 0; i < 6; i++) damageShip(w, a, 8, 'K', { sub: 'engine' });
  assert.ok(a.stations.find((s) => s.kind === 'engine').offline);
  w.c.encT = 1e9; a.team = 'N';
  run(w, 9);
  assert.ok(!a.stations.find((s) => s.kind === 'engine').offline);
});

test('trajectory prediction matches where the ship actually coasts', () => {
  const w = fresh();
  w.c.encT = 1e9;
  const path = predictPath(w, w.player, 8, 480);
  run(w, 8);
  const end = path.pts[path.pts.length - 1];
  assert.ok(Math.hypot(end.x - w.player.x, end.y - w.player.y) < 25);
});

// ---------------------------------------------------------------- shared helpers (core.js, util.js)

test('teams: P and E fight, neutrals only take the crew\'s hits, X is hostile to all', () => {
  assert.ok(hostile('P', 'E') && hostile('E', 'P'));
  assert.ok(!hostile('P', 'N') && !hostile('E', 'N') && !hostile('P', 'P'));
  assert.ok(hostile('X', 'P') && hostile('N', 'X'));
  assert.ok(canAffect('P', true, { team: 'N' }));
  assert.ok(!canAffect('E', false, { team: 'N' }));
  assert.ok(canAffect('E', false, { team: 'P' }));
});

test('arcs, heft, radar pips and level lookups', () => {
  const s = { x: 0, y: 0, a: 0 };
  assert.equal(arcOf(s, 10, 0), 'fore');
  assert.equal(arcOf(s, 0, 10), 'fore');
  assert.equal(arcOf(s, -10, 1), 'aft');
  assert.equal(arcOf({ ...s, oneArc: true }, -10, 0), 'fore');
  assert.equal(heft({ radius: 26 }), 1);
  assert.equal(heft({ radius: 5 }), 0.6);
  assert.equal(heft({ radius: 500 }), 3.5);
  assert.equal(radarPips({ power: { radar: 2 } }), 2);
  assert.equal(radarPips({ power: { radar: 3 }, radarBonus: 1 }), 4);
  assert.equal(radarPips({ power: { radar: 4 }, radarBonus: 1 }), 4);
  const t = [10, 20, 30];
  assert.deepEqual([lvl(t, 1), lvl(t, 3), lvl(t, 0), lvl(t, 9), lvl(t, NaN), lvl(t, undefined), lvl(t, 2.7)], [10, 30, 10, 30, 10, 10, 20]);
});

test('localToWorld writes into out when given one', () => {
  const ship = { x: 100, y: 50, a: Math.PI / 2 };
  const out = { x: 0, y: 0 };
  assert.equal(localToWorld(ship, 10, 0, out), out);
  assert.ok(Math.abs(out.x - 100) < 1e-9 && Math.abs(out.y - 60) < 1e-9);
  const fresh1 = localToWorld(ship, 0, 10);
  assert.ok(fresh1 !== out && Math.abs(fresh1.x - 90) < 1e-9);
});

test('stations by id, ships by id, and the threat test', () => {
  const w = fresh();
  const p = w.player;
  assert.equal(stationOf(p, 'helm').id, 'helm');
  assert.equal(stationOf(p, 'nope'), undefined);
  assert.equal(stationOff(p, 'helm'), false);
  assert.equal(stationOff(p, 'nope'), false);
  stationOf(p, 'helm').offline = true;
  assert.equal(stationOff(p, 'helm'), true);
  assert.equal(shipById(w, p.id), p);
  const e = dummy(w, 'scout', 'men', 9000, 9000);
  assert.equal(shipById(w, e.id), e);
  assert.ok(isThreat(e));
  e.harmless = true;
  assert.ok(!isThreat(e));
  assert.ok(!isThreat(p));
});

test('anchors resolve to world positions and velocities', () => {
  const w = fresh();
  const out = {};
  anchorPos(w, { a: 'sun', r: 1000, ang: Math.PI / 2 }, out);
  assert.ok(Math.abs(out.x) < 1e-9 && Math.abs(out.y - 1000) < 1e-9 && out.vx === 0 && out.vy === 0);
  const pl = w.planets.find((q) => q.id === 'hopperion');
  anchorPos(w, { a: 'hopperion', ox: 300, oy: -40 }, out);
  assert.ok(Math.abs(out.x - pl.x - 300) < 1e-9 && Math.abs(out.y - pl.y + 40) < 1e-9);
  assert.ok(Math.abs(Math.hypot(out.vx, out.vy) - PLANET_SPEED) < 1e-9);
  anchorPos(w, { a: 'belt', r: 7000, ang: 0.5 }, out);
  assert.ok(Math.abs(Math.hypot(out.x, out.y) - 7000) < 1e-6);
});

test('K reads a real 0 as 0 (a shield generator) and a missing K as 1', () => {
  assert.equal(K({ K: 0 }), 0);
  assert.equal(K({ K: 4 }), 4);
  assert.equal(K({}), 1);
});

// ---------------------------------------------------------------- phase-0 seams other engineers code against

const WORLD_FIELDS = ('seed t rng nextId sun bodies planets asteroids ships byId player shots bubbles rockets torps wells kegs '
  + 'flames puffs clouds decoys beams props events kills provoked dmg c dialog pendingDialog lock lockPoint nearPlanet '
  + 'hostilesNear deadT patrolT patrolTeamT tipT tipLive partRequest lookable alarmHit tokens counters notes range').split(' ');

test('createWorld sets every field of 90 3.1 to a neutral value', () => {
  const w = createWorld(4);
  const missing = WORLD_FIELDS.filter((k) => w[k] === undefined);
  assert.deepEqual(missing, []);
  assert.deepEqual(w.lookable, []);
  assert.equal(w.beams.n, 0);
  assert.ok(w.partRequest === null && w.alarmHit === null && w.range === false && w.tipT === 0);
});

test('w.beams.n counts the beams of the tick, so readers can loop i < w.beams.n', () => {
  const w = fresh();
  w.c.encT = 1e9;
  w.player.slots[0].weapon = 'disint';
  const c = blankControls();
  c.weapons.fire = true; c.weapons.ax = 1;
  run(w, 1 / 60, c);
  assert.ok(w.beams.n >= 1, `n = ${w.beams.n}`);
  assert.equal(w.beams.n, w.beams.length);
  run(w, 1 / 60);
  assert.equal(w.beams.n, 0);
});

test('damageShip also takes the 90 4.5 call shape (w, target, amount, o)', () => {
  const w = fresh();
  const a = dummy(w, 'scout', 'men', 9000, 9000);
  a.shield = 0;
  damageShip(w, a, 999, { srcTeam: 'P', fromPlayer: true, why: 'plasma' });
  assert.ok(!a.alive);
  assert.deepEqual(w.kills.map((k) => [k.ship, k.byPlayerTeam, k.byPlayer]), [[a, true, true]]);
  const b = dummy(w, 'destroyer', 'men', 9500, 9000);
  const hp = b.hp, sh = b.shield;
  damageShip(w, b, 20, { srcTeam: 'P' });
  assert.equal(b.hp, hp, 'a v2-shaped hit is soaked by the shield in full');
  assert.equal(b.shield, sh - 20);
});

test('makeShip says plainly that it still takes a v1 hull id', () => {
  const w = fresh();
  assert.throws(() => makeShip(w, { hull: HULLS.men2, team: 'E' }), /v1 hull id/);
});

test('powerDonor names no donor for a raise that would be refused', () => {
  const w = fresh();
  const s = w.player;
  s.power = { guns: 4, engines: 1, shields: 1, radar: 0 };
  s.pips = 6;
  assert.equal(powerDonor(s, 'guns'), null, 'already at 4');
  assert.equal(powerDonor(s, 'radar'), 'guns');
  s.power.engines = 0;
  assert.equal(powerDonor(s, 'radar'), 'spare');
  stationOf(s, 'reactor').offline = true;
  assert.equal(powerDonor(s, 'radar'), null, 'reactor offline');
});
