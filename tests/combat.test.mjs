// The combat core: damage pipeline, arcs, armor, stations, statuses, power, controls, movement, cleanup
// (10 11.3 items 1 to 6, 11, 13, 14; 90 10.2). Run: node tests/combat.test.mjs
import { test, assert } from './lib/harness.mjs';
import { freshWorld, rangeWorld, crewShip, target, dummy, runSteps as run, tap, eventsOf, QUIET } from './lib/worlds.mjs';
import { predictPath, createWorld, clearTransients, bodyPosAt, bodyVel } from '../src/sim/world.js';
import { DT, simStep } from '../src/sim/game.js';
import {
  damageShip, applyStatus, addKick, shieldTick, dropShields, fillShields, knockOut, killShip, statusTick, stationsTick, isBump,
} from '../src/sim/damage.js';
import { refreshStats, readyAll, topSpeed, updateShip } from '../src/sim/ships.js';
import {
  blankControls, applyCrew, adjustPower, pushPower, powerDonor, shrinkPower, engRows, repairPicks, autoRepairTarget, setFocus, burnCell, SUB_LABEL,
} from '../src/sim/crew.js';
import { POWER, PLANET_SPEED, STATION_IDS, TUNE } from '../src/sim/data.js';
import { HULLS } from '../src/sim/hulldata.js';
import { hostile, canAffect, isThreat, arcOf, heft, radarPips, stationOf, stationOff, shipById, anchorPos, K } from '../src/sim/core.js';
import { lvl, localToWorld } from '../src/sim/util.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} vs ${b}`);
const ahead = (t, d = 60) => ({ x: t.x + Math.cos(t.a) * d, y: t.y + Math.sin(t.a) * d });
const behind = (t, d = 60) => ({ x: t.x - Math.cos(t.a) * d, y: t.y - Math.sin(t.a) * d });
const steps = (w, s, n, fn) => { for (let i = 0; i < n; i++) fn(w, s, DT); };
const SIDE = { x: QUIET.x + 700, y: QUIET.y }; // a quiet spot for targets, clear of the crew's ship

// ---------------------------------------------------------------- 10 11.3 item 1: arcs

test('a hit from ahead drains only the fore arc, from behind only the aft arc, an internal hit neither', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { a: 0.4, shCapBase: 60 });
  assert.equal(t.shFore, 30); assert.equal(t.shAft, 30);
  damageShip(w, t, 10, ahead(t));
  assert.equal(w.dmg.arc, 'fore');
  assert.deepEqual([t.shFore, t.shAft, t.hp], [20, 30, 100]);
  damageShip(w, t, 12, behind(t));
  assert.deepEqual([t.shFore, t.shAft, t.hp], [20, 18, 100]);
  damageShip(w, t, 7, { noShield: true, x: t.x + 50, y: t.y });
  assert.deepEqual([t.shFore, t.shAft], [20, 18]);
  assert.equal(t.hp, 93);
  damageShip(w, t, 5, {}); // no impact point: internal
  assert.equal(t.hp, 88);
});

test('a broken arc lets the rest through (10 1.5 worked example) and says arcDown once', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { a: 0, shCapBase: 60 });
  t.shFore = 3;
  const hull = damageShip(w, t, 6, { ...ahead(t), vsShield: 1.2 });
  close(hull, 6 * (1 - 3 / 7.2), 1e-9);
  assert.equal(t.shFore, 0);
  assert.ok(w.dmg.broke);
  assert.equal(w.events.filter((e) => e.type === 'arcDown').length, 1);
  damageShip(w, t, 6, ahead(t)); // an empty arc: everything through, no second arcDown
  assert.equal(w.events.filter((e) => e.type === 'arcDown').length, 1);
  assert.equal(w.events.filter((e) => e.type === 'shield').length, 1);
});

test('OVERCHARGE: a hit that empties its arc keeps draining the other (no weak side)', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { a: 0, shCapBase: 60 });
  t.overT = 3;
  const hull = damageShip(w, t, 40, ahead(t));
  assert.equal(hull, 0);
  assert.deepEqual([t.shFore, t.shAft], [0, 20]);
});

// ---------------------------------------------------------------- item 2: focus

test('changing focus conserves the charge and reaches the new split in 0.75 s (EVEN to FORE)', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { shCapBase: 64 });
  t.shFore = 20; t.shAft = 32; t.noRegenT = 5; // no regen, so only the slew moves charge
  t.focus = 'fore';
  steps(w, t, 44, shieldTick);
  assert.ok(Math.abs(t.foreShare - 0.8) > 0.005, 'still shifting before 0.75 s');
  steps(w, t, 1, shieldTick);
  close(t.foreShare, 0.8, 1e-9, 'share');
  close(t.capFore, 51.2, 1e-6); close(t.capAft, 12.8, 1e-6);
  close(t.shFore, 39.2, 1e-6, 'fore 39/51'); close(t.shAft, 12.8, 1e-6, 'aft 13/13');
  close(t.shFore + t.shAft, 52, 1e-6, 'total kept');
  t.focus = 'aft';
  steps(w, t, 90, shieldTick);
  close(t.foreShare, 0.2, 1e-9);
  close(t.shFore + t.shAft, 52, 1e-6, 'total kept on the way back');
});

test('a bulwark holds 95% fore and a one-arc structure everything fore', () => {
  const w = rangeWorld();
  const b = target(w, SIDE.x, SIDE.y, { shCapBase: 240, shareTarget: TUNE.bulwarkShare });
  steps(w, b, 120, shieldTick);
  close(b.capFore, 0.95 * 240, 1e-6);
  const tur = target(w, SIDE.x, SIDE.y + 300, { shCapBase: 50, oneArc: true });
  assert.equal(tur.capFore, 50); assert.equal(tur.capAft, 0);
  damageShip(w, tur, 10, behind(tur));
  assert.equal(w.dmg.arc, 'fore');
  assert.equal(tur.shFore, 40);
});

// ---------------------------------------------------------------- item 3: regen

test('an arc under fire does not regen; the other arc does (the regen delay is per arc)', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { a: 0, shCapBase: 60 });
  t.shFore = 10; t.shAft = 10;
  const R = 3 + 0.02 * 60; // AI regen per second
  for (let i = 0; i < 120; i++) {
    if (i % 30 === 0) damageShip(w, t, 1, ahead(t));
    run(w, DT);
  }
  assert.ok(t.shFore <= 10, `fore ${t.shFore}`);
  close(t.shAft, 10 + R * 0.5 * 2, 0.2, 'aft gained half of R for 2 s');
});

test('a full arc spills its regen to the other arc when that arc is out of delay', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { shCapBase: 60 });
  t.shFore = 30; t.shAft = 0;
  steps(w, t, 60, shieldTick);
  close(t.shAft, 3 + 0.02 * 60, 1e-6, 'all of R reached the aft arc');
});

test('noRegenT stops both arcs (even OVERCHARGE); dropShields empties both with arcDown each', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { shCapBase: 60 });
  t.shFore = 12; t.shAft = 12; t.noRegenT = 2; t.overT = 5;
  steps(w, t, 60, shieldTick);
  assert.deepEqual([t.shFore, t.shAft], [12, 12]);
  steps(w, t, 61, shieldTick);
  assert.ok(t.shFore > 12 && t.shAft > 12, 'regen once noRegenT runs out');
  fillShields(t);
  w.events.length = 0;
  dropShields(w, t, 4);
  assert.deepEqual([t.shFore, t.shAft, t.noRegenT], [0, 0, 4]);
  assert.deepEqual(w.events.filter((e) => e.type === 'arcDown').map((e) => e.arc), ['fore', 'aft']);
  steps(w, t, 60, shieldTick);
  assert.deepEqual([t.shFore, t.shAft], [0, 0]);
});

test('arcUp fires once an arc that was down climbs back above 25%', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { a: 0, shCapBase: 60 });
  t.shFore = 1;
  damageShip(w, t, 5, ahead(t));
  w.events.length = 0;
  for (let i = 0; i < 60 * 8; i++) shieldTick(w, t, DT);
  assert.equal(w.events.filter((e) => e.type === 'arcUp' && e.arc === 'fore').length, 1);
  assert.ok(t.shFore > 0.25 * t.capFore);
});

test('the crew\'s shield regen and delay follow SHIELDS power (10 §3)', () => {
  const w = rangeWorld();
  const p = w.player; // tricannon: 60 shields
  p.power.shields = 2;
  p.shFore = 0; p.shAft = 0; p.delayFore = 0; p.delayAft = 0;
  shieldTick(w, p, 1);
  close(p.shFore + p.shAft, 60 * (0.035 + 0.065 * 2), 1e-9);
  damageShip(w, p, 1, ahead(p));
  close(p.delayFore, 3 - 0.5 * 2, 1e-9);
});

test('removing shield pips shrinks the arcs: overflow moves to the other arc, what fits nowhere is lost', () => {
  const w = rangeWorld();
  const p = w.player;
  p.power.shields = 2; fillShields(p);
  assert.equal(p.shFore + p.shAft, 60);
  p.power.shields = 0;
  shieldTick(w, p, DT);
  close(p.shCap, 36, 1e-9);
  close(p.shFore, 18, 1e-9); close(p.shAft, 18, 1e-9);
});

// ---------------------------------------------------------------- item 4: armor

test('armor 0.5 halves hull damage, pierce 1 ignores it, and armor never touches shields', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { a: 0, maxHp: 500, armor: 0.5 });
  assert.equal(damageShip(w, t, 20, { noShield: true }), 10);
  assert.equal(damageShip(w, t, 20, { noShield: true, pierce: 1 }), 20);
  assert.equal(damageShip(w, t, 20, { noShield: true, pierce: 0.5 }), 15);
  const sh = t.shFore;
  damageShip(w, t, 10, ahead(t));
  assert.equal(t.shFore, sh - 10);
  assert.equal(t.hp, 500 - 45);
});

// ---------------------------------------------------------------- item 5: stations

test('sub-targeted fire knocks out each of the five stations, and each comes back with a safe window', () => {
  for (const id of STATION_IDS) {
    const w = rangeWorld();
    const t = target(w, SIDE.x, SIDE.y, { maxHp: 2000 });
    for (let i = 0; i < 20 && !stationOf(t, id).offline; i++) damageShip(w, t, 30, { noShield: true, sub: id, srcTeam: 'P' });
    assert.ok(stationOf(t, id).offline, id);
    assert.equal(t.stations.filter((st) => st.offline).length, 1, `${id}: only that one`);
    run(w, 7.6);
    const st = stationOf(t, id);
    assert.ok(!st.offline && st.integ >= 50, `${id} back`);
    assert.ok(st.safeUntil > w.t, `${id}: safe window (AI 1.5 s)`);
    const integ = st.integ;
    damageShip(w, t, 30, { noShield: true, sub: id });
    assert.equal(st.integ, integ, `${id}: no wear inside the safe window`);
  }
});

test("'weapons' always picks the main gun while it is online, then the heavy station", () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { maxHp: 5000 });
  damageShip(w, t, 10, { noShield: true, sub: 'weapons' });
  assert.ok(stationOf(t, 'guns').integ < 100);
  assert.equal(stationOf(t, 'heavy').integ, 100);
  knockOut(w, t, 'guns');
  damageShip(w, t, 10, { noShield: true, sub: 'weapons' });
  assert.ok(stationOf(t, 'heavy').integ < 100);
});

test('stations: random-part wear is half, a missing station falls back, latched and DISABLED stations never regen', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { maxHp: 1000 });
  damageShip(w, t, 14, { noShield: true, sub: 'helm' }); // 14 / (1000 * 0.14) * 100 = 10
  close(100 - stationOf(t, 'helm').integ, 10, 1e-9);
  damageShip(w, t, 14, { noShield: true, sub: 'nothing' });
  assert.equal(t.stations.reduce((a, st) => a + (100 - st.integ), 0), 15, 'the second hit wore a random part at half');
  knockOut(w, t, 'engine');
  stationOf(t, 'engine').latched = true;
  const u = target(w, SIDE.x, SIDE.y + 400, { maxHp: 1000 });
  knockOut(w, u, 'helm');
  u.disabled = true;
  run(w, 10);
  assert.ok(stationOf(t, 'engine').offline && stationOf(t, 'engine').integ === 0, 'latched');
  assert.ok(stationOf(u, 'helm').offline, 'disabled ship');
  assert.ok(!stationOf(t, 'helm').offline && stationOf(t, 'helm').integ === 100);
});

test('the engineer repairs a station at 38/s on top of regen, and RADAR 3+ adds station wear', () => {
  const w = rangeWorld();
  const p = w.player;
  knockOut(w, p, 'engine');
  p.ctl.repair = 'engine';
  stationsTick(w, p, 1);
  close(stationOf(p, 'engine').integ, TUNE.stationRegen + TUNE.stationRepair, 1e-9);
  const t = target(w, SIDE.x, SIDE.y, { maxHp: 1000 });
  p.power.radar = 3;
  damageShip(w, t, 14, { noShield: true, sub: 'helm', fromPlayer: true, srcTeam: 'P' });
  close(100 - stationOf(t, 'helm').integ, 11, 1e-9, 'x 1.1 at RADAR 3');
});

test('a turret, an outpost and a generator survive a fight, a collision and a BOING with finite positions', () => {
  const w = rangeWorld(5, 'tricannon', { drive: { id: 'springy', mk: 1 } });
  const p = w.player;
  const tur = dummy(w, 'turret', 'men', p.x + 350, p.y, { level: 3 });
  const out = dummy(w, 'outpost', 'men', p.x, p.y + 650, { level: 3 });
  const gen = dummy(w, 'gen', 'men', p.x - 350, p.y);
  assert.equal(tur.stations.length, 2);
  assert.equal(out.shCapBase, 0);
  assert.equal(gen.stations.length, 0);
  const c = blankControls();
  for (const s of [tur, out, gen]) {
    c.weapons.ax = s.x - p.x; c.weapons.ay = s.y - p.y; c.weapons.fire = true;
    run(w, 2, c);
    p.energy = 100;
  }
  for (const s of [tur, out, gen]) damageShip(w, s, 40, { x: s.x + 10, y: s.y, sub: 'reactor', fromPlayer: true, srcTeam: 'P' });
  // a collision with each
  for (const s of [gen, tur]) {
    if (!s.alive) continue;
    p.x = s.x - s.radius - p.radius; p.y = s.y; p.vx = 300; p.vy = 0;
    run(w, 0.5);
  }
  p.x = tur.x - 150; p.y = tur.y; p.vx = 0; p.vy = 0;
  readyAll(p);
  tap(w, (k) => { k.helm.maneuver = true; });
  run(w, 2);
  for (const s of [p, tur, out, gen]) {
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.vx) && Number.isFinite(s.vy) && Number.isFinite(s.hp), s.type);
  }
  assert.ok(eventsOf(w, 'maneuver').length >= 1, 'BOING went off');
});

// ---------------------------------------------------------------- item 6: statuses

test('burn stops shield regen and burns down 3x faster while the engineer holds repair', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { shCapBase: 60 });
  t.shFore = 5; t.shAft = 5;
  assert.ok(applyStatus(w, t, 'burn', 6, { dps: 4, fromPlayer: true, srcTeam: 'P' }));
  const hp = t.hp;
  run(w, 1);
  assert.deepEqual([t.shFore, t.shAft], [5, 5]);
  close(hp - t.hp, 4, 1e-6, 'four 0.25 s ticks of dps 4 (no shields, no stations)');
  assert.equal(stationOf(t, 'helm').integ, 100);
  const p = w.player;
  applyStatus(w, p, 'burn', 6, { dps: 1 });
  const c = blankControls();
  c.eng.repair = true; c.eng.smart = true;
  run(w, 2.05, c);
  assert.equal(p.burnT, 0, 'out after 2 s with repair held');
  assert.ok(t.burnT > 0, 'the target, unrepaired, still burns');
  assert.ok(eventsOf(w, 'status').some((e) => e.id === 'burn' && e.on === false && e.ship === p));
});

test('burn re-applied keeps the longer time and the hotter fire, and never stacks', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y);
  applyStatus(w, t, 'burn', 6, { dps: 4 });
  applyStatus(w, t, 'burn', 3, { dps: 9 });
  assert.deepEqual([t.burnT, t.burnDps], [6, 9]);
  assert.equal(w.events.filter((e) => e.type === 'status' && e.on).length, 1);
});

test('bubbles: a fighter is TRAPPED after three, a scout after two, a flagship never past stage 1, the crew never past 2', () => {
  const w = rangeWorld();
  const f = target(w, SIDE.x, SIDE.y, { radius: 20 });
  for (let i = 0; i < 3; i++) applyStatus(w, f, 'bubbled', 2.5, { fromPlayer: true });
  assert.equal(f.bubStage, 3);
  assert.ok(w.events.some((e) => e.type === 'text' && e.str === 'TRAPPED!'));
  const sc = target(w, SIDE.x, SIDE.y + 200, { radius: 15, model: 'scout_men' });
  applyStatus(w, sc, 'bubbled', 2.5); assert.equal(sc.bubStage, 1);
  applyStatus(w, sc, 'bubbled', 2.5); assert.equal(sc.bubStage, 3);
  const boss = target(w, SIDE.x, SIDE.y + 600, { type: 'flagship', radius: 69.6, model: 'men3', hull: HULLS.men3 });
  for (let i = 0; i < 12; i++) applyStatus(w, boss, 'bubbled', 2.5);
  assert.equal(boss.bubStage, 1);
  const p = w.player;
  for (let i = 0; i < 6; i++) applyStatus(w, p, 'bubbled', 2.5);
  assert.equal(p.bubStage, 2);
  run(w, 2.6);
  assert.deepEqual([f.bubStage, f.bubN, p.bubStage], [0, 0, 0], 'the bubble pops when the timer runs out');
});

test('bubbles: a heavy ship under one bubble (no stage) sends no status event, on or off; a scout sends both', () => {
  const w = rangeWorld();
  const big = target(w, SIDE.x, SIDE.y, { radius: 36 }), sc = target(w, SIDE.x, SIDE.y + 300, { radius: 15 });
  assert.ok(applyStatus(w, big, 'bubbled', 2.5) && applyStatus(w, sc, 'bubbled', 2.5));
  assert.ok(big.bubN > 0 && big.bubN < 1 && big.bubStage === 0);
  run(w, 2.6);
  const ev = (s) => eventsOf(w, 'status').filter((e) => e.ship === s).map((e) => e.on);
  assert.deepEqual(ev(big), []);
  assert.deepEqual(ev(sc), [true, false]);
  assert.equal(big.bubN, 0);
});

test('bubbled stages slow thrust, top speed and turning; a structure cannot be bubbled', () => {
  const w = rangeWorld();
  const p = w.player;
  const c = blankControls();
  c.helm.sx = 1;
  run(w, 0.5, c);
  const free = Math.hypot(p.vx, p.vy);
  p.vx = 0; p.vy = 0;
  for (let i = 0; i < 2; i++) applyStatus(w, p, 'bubbled', 30);
  assert.equal(p.bubStage, 2);
  run(w, 0.5, c);
  close(Math.hypot(p.vx, p.vy) / free, 0.35, 0.02, 'stage 2: 35% thrust');
  p.vx = topSpeed(p); p.vy = 0;
  run(w, 3);
  close(Math.hypot(p.vx, p.vy), topSpeed(p) * 0.4, 2, 'stage 2: the excess over 40% top speed bleeds off fast');
  p.a = 0; c.helm.sx = 0; c.helm.sy = 1;
  run(w, 0.5, c);
  close(p.a, p.turn * 0.6 * 0.5, 0.02, 'stage 2: 60% turn rate');
  const tur = dummy(w, 'turret', 'men', SIDE.x, SIDE.y);
  assert.equal(applyStatus(w, tur, 'bubbled', 3), false);
});

test('stun: no thrust or turning, cannot be re-applied for 3 s after it ends, capped at 1 s on the crew', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y);
  assert.ok(applyStatus(w, t, 'stun', 1.5));
  t.ctl.thrust = 1; t.ctl.heading = 2;
  const a = t.a;
  run(w, 1);
  assert.equal(t.a, a, 'no turning');
  assert.ok(Math.hypot(t.vx, t.vy) < 1e-9, 'no thrust');
  run(w, 0.6);
  assert.equal(t.stunT, 0);
  assert.ok(t.stunSafe > 2.8);
  assert.equal(applyStatus(w, t, 'stun', 1.5), false, 'stun-proof for 3 s');
  run(w, 3);
  assert.ok(applyStatus(w, t, 'stun', 1.5));
  const p = w.player;
  applyStatus(w, p, 'stun', 2);
  assert.equal(p.stunT, TUNE.stunCapPlayer);
});

test('a stun cancels a telegraph; BRACE refuses new stuns and bubbles; raw stuns a flagship for the full time', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y);
  t.tele = { kind: 'ram', t: 0, dur: 0.8 };
  applyStatus(w, t, 'stun', 1);
  assert.equal(t.tele, null);
  const b = target(w, SIDE.x, SIDE.y + 300);
  b.braceT = 2;
  assert.equal(applyStatus(w, b, 'stun', 1), false);
  assert.equal(applyStatus(w, b, 'bubbled', 2), false);
  const boss = target(w, SIDE.x, SIDE.y + 700, { type: 'flagship', radius: 69.6, model: 'men3', hull: HULLS.men3 });
  applyStatus(w, boss, 'stun', 2);
  close(boss.stunT, 2 * TUNE.bossStunMul, 1e-9);
  boss.stunT = 0; boss.stunSafe = 0;
  applyStatus(w, boss, 'stun', 5, { raw: true });
  assert.equal(boss.stunT, 5);
  applyStatus(w, boss, 'jammed', 10);
  assert.equal(boss.jamT, 10 * TUNE.bossJamMul);
});

test('jammed: an AI gets a drifting ghost of its target and its rockets fly straight; the crew loses its lock', () => {
  const w = rangeWorld(3, 'tricannon');
  const p = w.player;
  const e = target(w, p.x + 500, p.y, { a: Math.PI, tech: { heavy: { id: 'swarm', mk: 1 } } });
  e.ai = { target: p.id };
  p.vx = 50; p.vy = 0;
  applyStatus(w, e, 'jammed', 3, { fromPlayer: true });
  assert.deepEqual([e.jamGhost.x, e.jamGhost.y, e.jamGhost.vx], [p.x, p.y, 50]);
  e.ai = null; // no brain: it only fires when told
  e.ctl.heavy = true; e.ctl.aim = Math.PI / 2;
  run(w, DT);
  const rs = w.rockets.filter((r) => r.team === 'E');
  assert.ok(rs.length > 0, 'the volley launched');
  assert.ok(rs.every((r) => r.target == null), 'a jammed launcher fires unguided');
  assert.deepEqual(eventsOf(w, 'heavy').find((ev) => ev.ship === e).targets, []);
  close(e.jamGhost.x, p.x - p.vx * 0, 60, 'the ghost drifted with the crew');
  // the crew: no lock while jammed
  const t = target(w, p.x, p.y + 300);
  const c = blankControls();
  c.weapons.ay = 1;
  run(w, DT, c);
  assert.equal(w.lock, t);
  applyStatus(w, p, 'jammed', 2);
  p.ctl.sub = 'engine';
  run(w, DT, c);
  assert.equal(w.lock, null);
  assert.equal(w.lockPoint, null);
  assert.equal(p.ctl.sub, null, 'target part back to HULL');
  assert.equal(p.jamT <= TUNE.jamCapPlayer, true);
});

test('statuses and kicks do nothing to the dead, the invulnerable, neutrals (unless raw) and the asleep', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y);
  killShip(w, t, {});
  for (const id of ['burn', 'bubbled', 'stun', 'jammed']) assert.equal(applyStatus(w, t, id, 2, { dps: 3 }), false, id);
  const v = [t.vx, t.vy];
  addKick(w, t, 500, 0);
  assert.deepEqual([t.vx, t.vy], v);
  const n = target(w, SIDE.x, SIDE.y + 300, { team: 'N' });
  assert.equal(applyStatus(w, n, 'stun', 1), false);
  assert.equal(applyStatus(w, n, 'stun', 1, { raw: true }), true);
  const s = target(w, SIDE.x, SIDE.y + 600);
  s.invuln = 1;
  assert.equal(applyStatus(w, s, 'jammed', 2), false);
  s.invuln = 0; s.asleep = true;
  assert.equal(applyStatus(w, s, 'burn', 2), false);
});

test('addKick divides by heft and skips structures and braced ships', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { radius: 52 }); // heft 2
  addKick(w, t, 100, 0);
  assert.equal(t.vx, 50);
  t.braceT = 1; addKick(w, t, 100, 0); assert.equal(t.vx, 50);
  t.braceT = 0; t.immovable = true; addKick(w, t, 100, 0); assert.equal(t.vx, 50);
});

test('the crew hears each status line once when it starts, and enemies show their status word', () => {
  const w = rangeWorld();
  const p = w.player;
  applyStatus(w, p, 'burn', 2, { dps: 1 });
  applyStatus(w, p, 'burn', 4, { dps: 1 });
  applyStatus(w, p, 'jammed', 1);
  const msgs = w.events.filter((e) => e.type === 'msg').map((e) => [e.role, e.verb]);
  assert.deepEqual(msgs, [['eng', 'repair'], ['weapons', null]]);
  const t = target(w, SIDE.x, SIDE.y);
  applyStatus(w, t, 'stun', 1, { fromPlayer: true });
  assert.ok(w.events.some((e) => e.type === 'text' && e.kind === 'status' && e.str === '???'));
});

// ---------------------------------------------------------------- item 11: damageShip hooks

test('hooks: a floor stops the hull but not station wear', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { maxHp: 100 });
  t.floor = 0.5;
  for (let i = 0; i < 10; i++) damageShip(w, t, 30, { noShield: true, sub: 'engine', srcTeam: 'P' });
  assert.equal(t.hp, 50);
  assert.ok(t.alive);
  assert.ok(stationOf(t, 'engine').offline, 'stop it, don\'t pop it');
});

test('hooks: a capture mark under 40% loses hull at half rate, from team P only', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { maxHp: 100 });
  t.capture = true; t.hp = 30;
  damageShip(w, t, 10, { noShield: true, srcTeam: 'P' });
  assert.equal(t.hp, 25);
  damageShip(w, t, 10, { noShield: true, srcTeam: 'E' });
  assert.equal(t.hp, 15);
});

test('hooks: a sparring partner hits at x0.6 and yields at 25% without entering w.kills', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { maxHp: 100 });
  assert.equal(damageShip(w, t, 10, { noShield: true, src: { srcTeam: 'E', fromPlayer: false, spar: true } }), 6);
  const sp = target(w, SIDE.x, SIDE.y + 300, { maxHp: 100 });
  sp.spar = true; sp.ai = { mode: 'patrol' };
  damageShip(w, sp, 500, { noShield: true, fromPlayer: true, srcTeam: 'P' });
  assert.equal(sp.hp, 25);
  assert.ok(sp.alive && sp.yielded && w.dmg.yielded);
  assert.equal(sp.team, 'N');
  assert.equal(sp.ai.mode, 'leave');
  assert.equal(w.kills.length, 0);
  assert.deepEqual(w.events.filter((e) => e.type === 'yield').map((e) => [e.ship, e.byPlayer]), [[sp, true]]);
  assert.equal(damageShip(w, sp, 50, { noShield: true, fromPlayer: true }), 0, 'a yielded ship takes nothing');
  const st = target(w, SIDE.x, SIDE.y + 600, { maxHp: 100, immovable: true });
  st.yield = 0.5; st.ai = { mode: 'track' };
  damageShip(w, st, 500, { noShield: true });
  assert.ok(st.yielded && st.passive && st.ai.mode === 'disabled', 'D7: a structure yields in place');
});

test('hooks: lastStand saves the crew once at 30% with 3 s of invuln', () => {
  const w = rangeWorld();
  const p = w.player;
  p.lastStand = 1;
  applyStatus(w, p, 'burn', 5, { dps: 2 });
  damageShip(w, p, 999, { noShield: true });
  assert.ok(p.alive && w.dmg.saved);
  assert.equal(p.hp, Math.ceil(0.3 * p.maxHp));
  assert.deepEqual([p.invuln, p.lastStand, p.burnT], [3, 0, 0]);
  assert.equal(damageShip(w, p, 999, { noShield: true }), 0);
  assert.equal(w.dmg.blocked, 'invuln');
  p.invuln = 0;
  damageShip(w, p, 999, { noShield: true });
  assert.ok(!p.alive && w.dmg.killed);
  assert.equal(w.events.filter((e) => e.type === 'lastStand').length, 1);
});

test('hooks: squishy halves a collision but not a plasma bolt', () => {
  const w = rangeWorld(3, 'plush2');
  const p = w.player;
  const k = 1 - p.armor;
  close(damageShip(w, p, 20, { noShield: true, why: 'collision' }), 10 * k, 1e-9);
  close(damageShip(w, p, 20, { noShield: true, why: 'plasma' }), 20 * k, 1e-9);
  for (const why of ['collision', 'crash', 'bonk', 'ram']) assert.ok(isBump(why));
  assert.ok(!isBump('plasma'));
  assert.equal(w.counters.squishyBumps, 1);
});

test('hooks: a flare reaches the hull at half and skips flareSafe ships', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y, { shCapBase: 0 });
  assert.equal(damageShip(w, t, 20, { x: 0, y: 0, why: 'flare' }), 10);
  t.flareSafe = true;
  assert.equal(damageShip(w, t, 20, { x: 0, y: 0, why: 'flare' }), 0);
  assert.equal(w.dmg.blocked, 'flareSafe');
});

test('hooks: asleep and disabled ships take nothing; a barrier blocks with a shield event', () => {
  const w = rangeWorld();
  const a = target(w, SIDE.x, SIDE.y); a.asleep = true;
  const d = target(w, SIDE.x, SIDE.y + 300); d.disabled = true;
  const b = target(w, SIDE.x, SIDE.y + 600); b.barrier = true;
  assert.equal(damageShip(w, a, 50, { noShield: true }), 0); assert.equal(w.dmg.blocked, 'asleep');
  assert.equal(damageShip(w, d, 50, { noShield: true }), 0); assert.equal(w.dmg.blocked, 'disabled');
  assert.equal(damageShip(w, b, 50, ahead(b)), 0); assert.equal(w.dmg.blocked, 'barrier');
  assert.deepEqual([a.hp, d.hp, b.hp, b.shFore], [100, 100, 100, 30]);
  assert.ok(w.events.some((e) => e.type === 'shield' && e.barrier && e.ship === b));
});

test('hooks: a hit on a neutral sentry sets w.alarmHit; stray shots are forgiven up to 30% then provoke', () => {
  const w = rangeWorld();
  const n = target(w, SIDE.x, SIDE.y, { team: 'N', maxHp: 100, shCapBase: 0 });
  n.sentry = { sensorR: 400 };
  damageShip(w, n, 5, { noShield: true, fromPlayer: true, srcTeam: 'P' });
  assert.equal(w.alarmHit, n);
  assert.equal(w.dmg.blocked, 'neutral');
  assert.equal(n.hp, 100);
  damageShip(w, n, 30, { noShield: true, fromPlayer: true, srcTeam: 'P' });
  assert.ok(n.provoked && w.provoked.includes(n));
  assert.ok(n.hp < 100);
  assert.equal(w.events.filter((e) => e.type === 'msg').length, 1, 'one warning');
});

test('hooks: a NaN amount returns 0, changes nothing, and w.dmg is reset on every call', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y);
  damageShip(w, t, 10, ahead(t));
  assert.equal(w.dmg.arc, 'fore');
  const before = JSON.stringify([t.hp, t.shFore, t.shAft, t.stations]);
  assert.equal(damageShip(w, t, NaN, ahead(t)), 0);
  assert.equal(damageShip(w, t, -5, ahead(t)), 0);
  assert.equal(JSON.stringify([t.hp, t.shFore, t.shAft, t.stations]), before);
  assert.deepEqual({ ...w.dmg }, { arc: null, shield: 0, hull: 0, broke: false, killed: false, saved: false, yielded: false, blocked: null });
});

test('damageShip scales a braced, spar-damaged hit on a squishy hull in the 10 1.5 order, with no station wear', () => {
  const w = rangeWorld(3, 'plush2');
  const p = w.player;
  p.braceT = 2;
  const hull = damageShip(w, p, 100, { noShield: true, why: 'collision', src: { srcTeam: 'E', fromPlayer: false, spar: true } });
  close(hull, 100 * 0.6 * 0.5 * 0.25 * (1 - p.armor), 1e-9);
  assert.ok(p.stations.every((st) => st.integ === 100));
});

test('a kill pushes w.kills with the credit and booms with the weapon id', () => {
  const w = rangeWorld();
  const t = target(w, SIDE.x, SIDE.y);
  damageShip(w, t, 999, { noShield: true, why: 'plasma', fromPlayer: true, srcTeam: 'P' });
  assert.ok(!t.alive);
  assert.deepEqual(w.kills.map((k) => [k.ship, k.byPlayerTeam, k.byPlayer]), [[t, true, true]]);
  assert.equal(w.events.find((e) => e.type === 'boom').why, 'plasma');
  assert.ok(w.counters.playerHits >= 1);
});

// ---------------------------------------------------------------- item 13: controls and power

test('the control struct has every field of 70 1.4, and a press acts once', () => {
  const c = blankControls();
  assert.deepEqual(Object.keys(c.helm).sort(), ['boost', 'brake', 'maneuver', 'sx', 'sy']);
  assert.deepEqual(Object.keys(c.weapons).sort(), ['ax', 'ay', 'fire', 'heavy', 'sub']);
  assert.deepEqual(Object.keys(c.eng).sort(), ['cell', 'down', 'focusCycle', 'focusStep', 'gadget', 'left', 'push', 'repair', 'right', 'smart', 'up']);
  const w = rangeWorld();
  const p = w.player;
  const k = blankControls();
  k.weapons.sub = true;
  simStep(w, k); simStep(w, k); // a held "press" outside the latch steps twice
  assert.equal(p.ctl.sub, 'weapons');
  run(w, 1, k); // the harness latch: once
  assert.equal(p.ctl.sub, 'helm');
  assert.equal(SUB_LABEL[p.ctl.sub], 'HELM');
  assert.equal(SUB_LABEL[null], 'HULL');
  assert.equal(p.ctl.heavy, false);
});

test('pressing only push reaches every split that uses all the pips (the donor rule)', () => {
  for (const pips of [6, 7, 8]) {
    const fake = { events: [] };
    const mk = (power, age) => ({ power: { ...power }, powerAge: { ...age }, powerSeq: 10, pips, stations: [] });
    const start = { guns: 2, engines: 2, shields: 1, radar: 1 };
    while (start.guns + start.engines + start.shields + start.radar < pips) start.shields++;
    const key = (s) => `${POWER.systems.map((k) => s.power[k]).join('')}|${POWER.systems.map((k) => s.powerAge[k]).join(',')}`;
    const seen = new Set(), reached = new Set();
    const queue = [mk(start, { radar: 0, engines: 1, shields: 2, guns: 3 })];
    while (queue.length) {
      const s = queue.shift();
      // ages only matter by their order: renumber so the state space stays finite
      const order = [...POWER.systems].sort((a, b) => s.powerAge[a] - s.powerAge[b]);
      order.forEach((k, i) => { s.powerAge[k] = i; });
      s.powerSeq = 4;
      const k = key(s);
      if (seen.has(k)) continue;
      seen.add(k);
      reached.add(POWER.systems.map((q) => s.power[q]).join(''));
      for (const sys of POWER.systems) {
        const n = mk(s.power, s.powerAge);
        n.powerSeq = 4;
        if (pushPower(fake, n, sys)) queue.push(n);
      }
    }
    let want = 0;
    for (let g = 0; g <= 4; g++) for (let e = 0; e <= 4; e++) for (let h = 0; h <= 4; h++) {
      const r = pips - g - e - h;
      if (r < 0 || r > 4) continue;
      want++;
      assert.ok(reached.has(`${g}${e}${h}${r}`), `${pips} pips: ${g}${e}${h}${r}`);
    }
    assert.equal(reached.size, want);
  }
});

test('power: a raise takes a spare pip first, then from the system raised longest ago; nothing moves with the reactor off', () => {
  const w = rangeWorld();
  const p = w.player;
  assert.deepEqual({ ...p.power }, { guns: 2, engines: 2, shields: 1, radar: 1 });
  assert.equal(powerDonor(p, 'guns'), 'radar', 'radar is the oldest at launch');
  assert.ok(adjustPower(w, p, 'guns', 1));
  assert.deepEqual({ ...p.power }, { guns: 3, engines: 2, shields: 1, radar: 0 });
  assert.equal(powerDonor(p, 'shields'), 'engines');
  assert.ok(adjustPower(w, p, 'shields', -1));
  assert.equal(powerDonor(p, 'radar'), 'spare');
  assert.ok(adjustPower(w, p, 'radar', 1));
  assert.deepEqual({ ...p.power }, { guns: 3, engines: 2, shields: 0, radar: 1 });
  p.power.guns = 4;
  assert.equal(adjustPower(w, p, 'guns', 1), false, 'at 4');
  assert.equal(powerDonor(p, 'guns'), null);
  knockOut(w, p, 'reactor');
  assert.equal(adjustPower(w, p, 'engines', -1), false);
  assert.equal(powerDonor(p, 'radar'), null);
  w.events.length = 0;
  tap(w, (c) => { c.eng.push = 'radar'; });
  assert.ok(eventsOf(w, 'msg').some((e) => /Reactor OFFLINE/.test(e.text)));
});

test('power never exceeds the budget, and shrinkPower takes the oldest raise first when pips drop (D1)', () => {
  const w = rangeWorld();
  const p = w.player;
  for (let i = 0; i < 40; i++) adjustPower(w, p, POWER.systems[i % 4], i % 3 ? 1 : -1);
  const total = () => POWER.systems.reduce((a, k) => a + p.power[k], 0);
  assert.ok(total() <= p.pips);
  for (const k of POWER.systems) assert.ok(p.power[k] >= 0 && p.power[k] <= POWER.maxPer);
  p.power = { guns: 2, engines: 2, shields: 2, radar: 1 }; p.pips = 7;
  p.powerAge = { radar: 0, engines: 5, shields: 9, guns: 7 };
  p.pips = 6; shrinkPower(p);
  assert.deepEqual({ ...p.power }, { guns: 2, engines: 2, shields: 2, radar: 0 });
  p.pips = 5; shrinkPower(p);
  assert.deepEqual({ ...p.power }, { guns: 2, engines: 1, shields: 2, radar: 0 });
});

test('the engineering cursor: rows by layout, wrap, repair picks, right on CELL burns one and returns to GUNS', () => {
  const w = rangeWorld();
  const p = w.player;
  assert.deepEqual([...engRows(p, false)], ['guns', 'engines', 'shields', 'radar', 'repair']);
  assert.deepEqual([...engRows(p, true)], ['guns', 'engines', 'shields', 'radar', 'cell']);
  assert.deepEqual([...repairPicks(p)], ['auto', 'hull', 'helm', 'engine', 'reactor', 'guns']);
  tap(w, (c) => { c.eng.up = true; });
  assert.equal(p.eng.row, 'repair', 'wraps to the bottom');
  tap(w, (c) => { c.eng.right = true; });
  tap(w, (c) => { c.eng.right = true; });
  assert.equal(p.eng.pick, 'helm');
  tap(w, (c) => { c.eng.smart = true; }); // a shared layout has no REPAIR row
  assert.equal(p.eng.row, 'guns');
  w.c = { cells: 1, rations: 3 }; // a pantry for the cell row: applyCrew alone, no campaign step
  p.shFore = 0;
  p.eng.row = 'cell';
  const k = blankControls();
  k.eng.smart = true; k.eng.right = true;
  applyCrew(w, k, DT);
  w.c = null;
  assert.equal(p.eng.row, 'guns');
  assert.equal(w.counters.cellsBurned, 1);
});

test('focusCycle goes EVEN, FORE, AFT, EVEN; focusStep stops at the ends; the reactor locks focus', () => {
  const w = rangeWorld();
  const p = w.player;
  const seen = [p.focus];
  for (let i = 0; i < 3; i++) { tap(w, (c) => { c.eng.focusCycle = true; }); seen.push(p.focus); }
  assert.deepEqual(seen, ['even', 'fore', 'aft', 'even']);
  assert.equal(eventsOf(w, 'focus').length, 3);
  assert.equal(w.counters.focusChanges, 3);
  for (let i = 0; i < 3; i++) tap(w, (c) => { c.eng.focusStep = 1; });
  assert.equal(p.focus, 'fore');
  tap(w, (c) => { c.eng.focusStep = -1; });
  assert.equal(p.focus, 'even');
  knockOut(w, p, 'reactor');
  assert.equal(setFocus(w, p, 'aft'), false);
  assert.equal(p.focus, 'even');
});

test('the energy cell is saved when everything is full, spent when jammed, and fills arcs and energy', () => {
  const w = rangeWorld();
  const p = w.player;
  w.c = { cells: 2, rations: 5 };
  fillShields(p); p.energy = 100;
  assert.equal(burnCell(w, p), false);
  assert.equal(w.c.cells, 2);
  assert.ok(w.events.some((e) => e.type === 'msg' && /Saving the cell/.test(e.text)));
  applyStatus(w, p, 'jammed', 3);
  assert.equal(burnCell(w, p), true, 'a jammed ship can always burn one');
  assert.deepEqual([w.c.cells, p.jamT], [1, 0]);
  p.shFore = 2; p.shAft = 1; p.energy = 10; p.delayFore = 2;
  assert.ok(burnCell(w, p));
  assert.deepEqual([p.shFore, p.shAft, p.energy, p.delayFore], [p.capFore, p.capAft, 100, 0]);
  assert.equal(burnCell(w, p), false, 'none left');
  w.c = null;
});

test('auto repair picks reactor before engine before a damaged hull, skips the heavy station with no heavy fitted', () => {
  const w = rangeWorld();
  const p = w.player;
  assert.equal(autoRepairTarget(p), null);
  p.hp -= 10;
  assert.equal(autoRepairTarget(p), 'hull');
  stationOf(p, 'guns').integ = 70;
  stationOf(p, 'helm').integ = 60;
  assert.equal(autoRepairTarget(p), 'helm', 'the lowest under 80%');
  knockOut(w, p, 'heavy');
  assert.equal(autoRepairTarget(p), 'helm', 'no heavy fitted');
  knockOut(w, p, 'engine');
  assert.equal(autoRepairTarget(p), 'engine');
  knockOut(w, p, 'reactor');
  assert.equal(autoRepairTarget(p), 'reactor');
});

test('engineer hull repair costs rations: 6 x K per second, one ration per 12 x K (24 x K with the Feast Hall)', () => {
  for (const [hull, per] of [['tricannon', 12], ['men2', 24], ['fantasy2', 48]]) {
    const w = rangeWorld(3, hull);
    const p = w.player;
    w.c = { rations: 9, cells: 0, repairBank: 0 }; // a pantry; ship updates only (simStep would run a campaign on it)
    p.hp = p.maxHp / 2;
    const hp = p.hp;
    for (let i = 0; i < 246; i++) { p.ctl.repair = 'hull'; updateShip(w, p, DT); }
    const got = p.hp - hp;
    close(got, 6 * p.K * 4.1, 1e-6, hull);
    assert.equal(9 - w.c.rations, Math.floor(got / per + 1e-6), `${hull} rations`);
    assert.equal(w.counters.feastRepairs > 0, p.perk === 'feast');
    w.c = null;
  }
});

// ---------------------------------------------------------------- the lock

test('the lock takes team E in the cone, skips the asleep and the disabled, accepts w.lookable, and leads the shot', () => {
  const w = rangeWorld();
  const p = w.player;
  const c = blankControls();
  c.weapons.ax = 1;
  const t = target(w, p.x + 500, p.y + 20);
  t.vy = 100;
  run(w, DT, c);
  assert.equal(w.lock, t);
  assert.equal(p.ctl.targetId, t.id);
  assert.ok(p.ctl.aim > Math.atan2(t.y - p.y, t.x - p.x), 'leads a moving target (plasma)');
  t.asleep = true;
  run(w, DT, c);
  assert.equal(w.lock, null);
  t.asleep = false; t.team = 'N';
  run(w, DT, c);
  assert.equal(w.lock, null, 'neutrals are not locked');
  w.lookable.push(t.id);
  run(w, DT, c);
  assert.equal(w.lock, t, 'a sentry the mission lets us look at');
  t.team = 'E'; w.lookable.length = 0;
  const far = target(w, p.x + 3000, p.y);
  t.alive = false;
  run(w, DT, c);
  assert.notEqual(w.lock, far, 'out of lock range');
});

test('a part request lands once on a new lock; the gunner can cycle away; lockPoint is the station', () => {
  const w = rangeWorld();
  const p = w.player;
  const c = blankControls();
  c.weapons.ax = 1;
  const t = target(w, p.x + 500, p.y);
  w.partRequest = { id: t.id, part: 'engine' };
  run(w, DT, c);
  assert.equal(p.ctl.sub, 'engine');
  const st = stationOf(t, 'engine'), pt = localToWorld(t, st.lx, st.ly, {});
  close(w.lockPoint.x, pt.x, 1e-6); close(w.lockPoint.y, pt.y, 1e-6);
  const lp = w.lockPoint;
  run(w, 0.2, c);
  assert.equal(w.lockPoint, lp, 'one reused point');
  tap(w, (k) => { k.weapons.ax = 1; k.weapons.sub = true; });
  assert.equal(p.ctl.sub, 'weapons');
  run(w, 0.5, c);
  assert.equal(p.ctl.sub, 'weapons', 'not forced again while the lock holds');
});

test('aim assist (from the mounts\' centre) and barrel convergence land every barrel of a wide hull on a small target', () => {
  for (const hull of ['plush3', 'men3', 'plush2', 'tricannon']) {
    const w = rangeWorld(3, hull, { gun: { id: 'plasma', mk: 1 } });
    const p = w.player;
    const t = target(w, p.x + 420, p.y + 30, { radius: 15, model: 'scout_men', maxHp: 1e6, shCapBase: 0 });
    const c = blankControls();
    c.weapons.ax = 1; c.weapons.fire = true;
    run(w, 1, c);
    c.weapons.fire = false;
    run(w, 1, c);
    const shots = eventsOf(w, 'shot').filter((e) => e.ship === p);
    const bolts = hull === 'tricannon' ? 1 : shots.length; // the fan's side bolts spread past a scout on purpose
    const per = 6 * p.hull.gunMul * (hull === 'tricannon' ? 0.5 : 1);
    assert.ok(shots.length >= 4, hull);
    assert.ok(new Set(shots.map((e) => e.barrel)).size === (hull === 'tricannon' ? 1 : p.K), `${hull}: every barrel fired`);
    assert.ok(1e6 - t.hp >= bolts * per - 1e-6, `${hull}: ${(1e6 - t.hp) / per} of ${shots.length} landed`);
  }
});

// ---------------------------------------------------------------- movement honours what heavies, gadgets and statuses set

test('movement: RAMMING SPEED and AFTERBURN add thrust and top speed; the engine going offline ends them', () => {
  const base = (tech, set) => {
    const w = rangeWorld(3, 'tricannon', tech);
    const p = w.player;
    set(p);
    run(w, 0.5);
    return [w, p, Math.hypot(p.vx, p.vy)];
  };
  const [, , coast] = base({}, () => {});
  const [, , ram] = base({ drive: { id: 'ram', mk: 1 } }, (p) => { p.ramT = 1; });
  const [, , aft] = base({ drive: { id: 'boosters', mk: 1 } }, (p) => { p.afterT = 1; });
  assert.ok(coast < 5, `coast ${coast}`);
  close(ram, 520 * 0.5, 15, 'ram burst +520');
  close(aft, 420 * 0.5, 15, 'afterburn +420');
  const [w, p] = base({ drive: { id: 'ram', mk: 1 } }, (q) => { q.ramT = 1; });
  knockOut(w, p, 'engine');
  const v = Math.hypot(p.vx, p.vy);
  run(w, 0.2);
  assert.ok(Math.hypot(p.vx, p.vy) <= v + 1, 'no burst with the engine offline');
  assert.equal(p.ramT, 0);
});

test('passives fold in through refreshStats: plate, aegis, ram prow, boosters, springy; the hull fraction is kept', () => {
  const w = rangeWorld();
  const p = w.player;
  p.hp = p.maxHp / 2;
  p.tech = { gun: { id: 'plasma', mk: 1 }, heavy: null, defense: { id: 'plate', mk: 3 }, drive: { id: 'boosters', mk: 2 } };
  refreshStats(p);
  assert.equal(p.maxHp, Math.round(110 * 1.3));
  close(p.hp / p.maxHp, 0.5, 1e-9, 'fraction kept');
  close(p.armor, 0.2, 1e-9);
  close(p.vmax, 470 * 1.18, 1e-9);
  p.tech = { gun: null, defense: { id: 'aegis', mk: 1 }, drive: { id: 'springy', mk: 3 } };
  refreshStats(p);
  assert.equal(p.tech.gun.id, 'plasma', 'an empty gun line is stock plasma');
  assert.equal(p.shCapBase, Math.round(60 * 1.2));
  close(p.turn, 3.2 * 1.3, 1e-9);
  p.tech = { gun: null, drive: { id: 'ram', mk: 2 } };
  refreshStats(p);
  close(p.accel, 170 * 1.18, 1e-9);
  const fw = rangeWorld(3, 'fantasy3', { defense: { id: 'plate', mk: 3 } });
  assert.equal(fw.player.armor, Math.min(0.6, 0.18 + 0.2));
});

test('a new player ship: pips by class, launch power, perks, full arcs, K and the gadget and maneuver ready', () => {
  for (const id of Object.keys(HULLS)) {
    const w = rangeWorld(3, id, { defense: { id: 'aegis', mk: 1 }, drive: { id: 'blink', mk: 3 } });
    const p = w.player, h = HULLS[id];
    assert.equal(p.type, 'player'); assert.equal(p.model, id); assert.equal(p.hullId, id);
    assert.equal(p.K, h.K); assert.equal(p.pips, h.pips); assert.equal(p.perk, h.perk);
    assert.equal(p.radarBonus, h.perk === 'computer' ? 1 : 0);
    assert.equal(POWER.systems.reduce((a, k) => a + p.power[k], 0), h.pips);
    close(p.shFore + p.shAft, p.shCap, 1e-9);
    assert.equal(p.stations.length, 5);
    assert.equal(p.gadget.charge, p.gadget.cooldown);
    assert.equal(p.maneuver.charges, 2, 'Double Blink');
    assert.equal(p.maneuver.charge, 2 * p.maneuver.cooldown);
  }
});

// ---------------------------------------------------------------- item 14: cleanup and caps

test('clearTransients empties every list (mines included) and the beam pool', () => {
  const w = createWorld(2);
  const lists = ['shots', 'bubbles', 'rockets', 'torps', 'wells', 'kegs', 'flames', 'puffs', 'clouds', 'decoys'];
  for (const k of lists) w[k].push({ x: 0, y: 0 }, { x: 1, y: 1 });
  w.kegs.push({ mine: true });
  w.beams.push({}, {}); w.beams.n = 2;
  clearTransients(w);
  for (const k of lists) assert.equal(w[k].length, 0, k);
  assert.equal(w.beams.n, 0);
});

test('a flame ends the tick its owner dies', () => {
  const w = rangeWorld(3, 'tricannon', { heavy: { id: 'dragonfire', mk: 1 } });
  const p = w.player;
  target(w, p.x + 200, p.y, { maxHp: 1000 });
  tap(w, (c) => { c.weapons.ax = 1; c.weapons.heavy = true; });
  assert.equal(w.flames.length, 1, 'lit');
  killShip(w, p, {});
  run(w, DT);
  assert.equal(w.flames.length, 0);
});

const CAP = { shots: 400, bubbles: 48, rockets: 64, torps: 4, wells: 4, flames: 8, puffs: 96, clouds: 6, decoys: 6 };
test('no list ever exceeds its cap in a busy fight', () => {
  for (const tech of [
    { gun: { id: 'scrap', mk: 3 }, heavy: { id: 'kegs', mk: 3 } },
    { gun: { id: 'bubble', mk: 3 }, heavy: { id: 'swarm', mk: 3 }, drive: { id: 'boosters', mk: 3 } },
    { gun: { id: 'plasma', mk: 1 }, heavy: { id: 'singularity', mk: 3 }, defense: { id: 'smoke', mk: 3 } },
  ]) {
    const w = rangeWorld(9, 'tricannon', tech);
    const p = w.player;
    for (let i = 0; i < 8; i++) target(w, p.x + 300 + 60 * i, p.y + (i % 2 ? 120 : -120), { maxHp: 5000, shCapBase: 500 });
    for (const [type, f] of [['frigate', 'men'], ['frigate', 'plush'], ['fighter', 'pirates'], ['fighter', 'fantasy'], ['scout', 'men']]) {
      dummy(w, type, f, p.x + 500 + w.rng() * 300, p.y + w.rng() * 600 - 300, { level: 8, hpMul: 50 });
    }
    const c = blankControls();
    c.weapons.ax = 1; c.weapons.fire = true; c.helm.sy = 0.2;
    for (let i = 0; i < 60 * 12; i++) {
      p.energy = 100; p.heavy.cd = 0; p.maneuver.charge = p.maneuver.cooldown; p.gadget.charge = p.gadget.cooldown; p.invuln = 1;
      c.weapons.heavy = i % 20 === 0; c.helm.maneuver = i % 90 === 0; c.eng.gadget = i % 120 === 0;
      simStep(w, c, DT);
      w.events.length = 0;
      for (const k in CAP) assert.ok(w[k].length <= CAP[k], `${k} ${w[k].length}`);
      assert.ok(w.kegs.filter((e) => !e.mine).length <= TUNE.kegCap && w.kegs.filter((e) => e.mine).length <= TUNE.mineCap);
      if (!p.alive) break;
    }
  }
});

// ---------------------------------------------------------------- the tick order and the world

test('the beam pool: w.beams.n counts this tick\'s beams and is reset every tick (readers loop i < n)', () => {
  const w = rangeWorld(3, 'tricannon', { gun: { id: 'disint', mk: 1 } });
  const c = blankControls();
  c.weapons.fire = true; c.weapons.ax = 1;
  run(w, DT, c);
  assert.ok(w.beams.n >= 1, `n = ${w.beams.n}`);
  const rec = w.beams[0];
  run(w, DT);
  assert.equal(w.beams.n, 0);
  run(w, DT, c);
  assert.equal(w.beams[0], rec, 'records are reused');
});

test('presses on ctl are consumed in the tick they act, whether or not they did anything (D39)', () => {
  const w = rangeWorld();
  const p = w.player;
  p.ctl.heavy = true; p.ctl.gadget = true; p.ctl.maneuver = true;
  run(w, DT);
  assert.deepEqual([p.ctl.heavy, p.ctl.gadget, p.ctl.maneuver], [false, false, false]);
});

test('dead and departed ships leave w.ships and w.byId at the end of the tick', () => {
  const w = rangeWorld();
  const a = target(w, SIDE.x, SIDE.y), b = target(w, SIDE.x, SIDE.y + 400);
  killShip(w, a, {}); b.gone = true;
  run(w, DT);
  assert.ok(!w.ships.includes(a) && !w.ships.includes(b));
  assert.equal(shipById(w, a.id), undefined);
  assert.equal(shipById(w, b.id), undefined);
  assert.equal(w.ships.length, w.byId.size);
});

test('the crew\'s ship flies: the stick turns and thrusts it, the brake stops it', () => {
  const w = rangeWorld();
  const c = blankControls();
  c.helm.sx = 1;
  run(w, 3, c);
  assert.ok(Math.hypot(w.player.vx, w.player.vy) > 200);
  c.helm.sx = 0; c.helm.brake = 1;
  run(w, 4, c);
  assert.ok(Math.hypot(w.player.vx, w.player.vy) < 40);
  assert.ok(w.counters.brakeHeldT > 3.9);
});

test('predictPath writes into the caller\'s Float32Array, returns one reused { n, hit } and matches the real coast', () => {
  const w = rangeWorld();
  const p = w.player;
  const pl = w.planets.find((q) => q.id === 'hopperion');
  const R = pl.radius + 330, sp = Math.sqrt(pl.mu / R), v = bodyVel(pl, w.t, {});
  p.x = pl.x + R; p.y = pl.y; p.vx = v.x; p.vy = v.y + sp;
  const out = new Float32Array(2 * 480);
  const r = predictPath(w, p, 8, 480, out);
  assert.equal(r.n, 480);
  assert.equal(r.hit, null);
  const ex = out[2 * 479], ey = out[2 * 479 + 1];
  assert.equal(predictPath(w, p, 1, 10, new Float32Array(20)), r, 'the same object every call');
  run(w, 8);
  assert.ok(Math.hypot(ex - p.x, ey - p.y) < 25, `${Math.hypot(ex - p.x, ey - p.y)}`);
  const dive = predictPath(w, { ...p, x: pl.x + 400, y: pl.y, vx: -300, vy: 0 }, 5, 100, out);
  assert.equal(dive.hit && dive.hit.id, 'hopperion');
  assert.ok(dive.n < 100);
  assert.equal(predictPath(w, p, 8, 100, new Float32Array(20)).n, 10, 'never writes past out');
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

test('localToWorld, bodyPosAt and bodyVel write into out (D31)', () => {
  const ship = { x: 100, y: 50, a: Math.PI / 2 };
  const out = { x: 0, y: 0 };
  assert.equal(localToWorld(ship, 10, 0, out), out);
  assert.ok(near(out.x, 100) && near(out.y, 60));
  const w = createWorld(1), pl = w.planets[0];
  assert.equal(bodyPosAt(pl, w.t, out), out);
  assert.ok(near(out.x, pl.x) && near(out.y, pl.y));
  assert.equal(bodyVel(pl, w.t, out), out);
  assert.ok(near(Math.hypot(out.x, out.y), PLANET_SPEED));
});

test('stations by id, ships by id, and the threat test', () => {
  const w = rangeWorld();
  const p = w.player;
  assert.equal(stationOf(p, 'helm').id, 'helm');
  assert.equal(stationOf(p, 'nope'), undefined);
  assert.equal(stationOff(p, 'helm'), false);
  assert.equal(stationOff(p, 'nope'), false);
  stationOf(p, 'helm').offline = true;
  assert.equal(stationOff(p, 'helm'), true);
  assert.equal(shipById(w, p.id), p);
  const e = target(w, SIDE.x, SIDE.y);
  assert.equal(shipById(w, e.id), e);
  assert.ok(isThreat(e));
  for (const f of ['harmless', 'asleep', 'disabled', 'yielded']) { e[f] = true; assert.ok(!isThreat(e), f); e[f] = false; }
  assert.ok(!isThreat(p));
});

test('anchors resolve to world positions and velocities', () => {
  const w = createWorld(3);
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
  assert.deepEqual(Object.values(w.counters).filter((v) => v !== 0), []);
});

test('the static tables of data.js are frozen', () => {
  for (const t of [TUNE, TUNE.focusShare, POWER, POWER.systems, STATION_IDS]) assert.ok(Object.isFrozen(t));
  assert.throws(() => { TUNE.aiDmgMul = 1; }, TypeError);
});

test('a campaign world steps with the crew aboard (smoke)', () => {
  const w = freshWorld();
  w.c.encT = 1e9;
  run(w, 2);
  assert.ok(w.player && w.player.alive);
  assert.ok(Number.isFinite(w.player.x));
});
