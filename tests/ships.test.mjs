// Hulls, anchors, the spawnShip matrix, fleet tech, squads, perks and the level rule
// (20 §10 items 1, 3, 4, 5; 50 13.2 item 9). Run: node tests/ships.test.mjs
import { test, assert } from './lib/harness.mjs';
import { freshWorld, runSteps, QUIET, eventsOf } from './lib/worlds.mjs';
import { newWorld, simStep } from '../src/sim/game.js';
import { ANCHORS, stationsOf } from '../src/sim/anchors.js';
import { HULLS, CLASS, partsOf, defaultPower } from '../src/sim/hulldata.js';
import { ARCH, FLEET, LEVEL, FLEET_TECH, THREAT, fleetTech } from '../src/sim/fleetdata.js';
import { spawnShip, spawnGroup, buildSquad, squadThreat } from '../src/sim/enemies.js';
import { TECH_GRID, ordnanceCap } from '../src/sim/techdata.js';
import { STATION_IDS, FACTION_IDS } from '../src/sim/data.js';
import { damageShip } from '../src/sim/damage.js';
import { radarPips } from '../src/sim/core.js';
import { blankControls } from '../src/sim/crew.js';
import { missionLevel, makePlayerShip, settleMission, rationCap } from '../src/sim/campaign.js';
import { serialize, deserialize } from '../src/sim/save.js';

const TYPES = Object.keys(ARCH);
const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 0, 9, NaN, undefined];
const clampL = (L) => Math.min(8, Math.max(1, (L | 0) || 1));
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// The model id every archetype resolves to for a faction (20 3.1).
const modelOf = (type, f) => ({ class2: `${f}2`, class3: `${f}3`, small: `${type}_${f}` })[ARCH[type].model] || ARCH[type].model;
const SPAWN_MODELS = [...new Set(TYPES.flatMap((t) => FACTION_IDS.map((f) => modelOf(t, f))))];

// ---------------------------------------------------------------- 20 §10 item 1: player hulls

// The stat table of 20 1.2 and the yard cards of 1.4, to the digit.
const STATS = {
  //            cls faction    price  hp   sh   armor accel turn vmax  r  perk
  tricannon: [1, null, 300, 110, 60, 0, 170, 3.2, 470, 26, 'fan'],
  rustbucket: [1, 'pirates', 250, 130, 50, 0.05, 155, 2.9, 450, 28, 'keepers'],
  men2: [2, 'men', 650, 240, 180, 0.05, 160, 2.8, 450, 36, 'computer'],
  plush2: [2, 'plush', 650, 300, 120, 0.05, 150, 3.0, 430, 36, 'squishy'],
  fantasy2: [2, 'fantasy', 650, 270, 110, 0.15, 165, 2.5, 440, 36, 'feast'],
  pirates2: [2, 'pirates', 650, 250, 135, 0.10, 175, 2.8, 480, 36, 'keepers'],
  men3: [3, 'men', 1500, 640, 540, 0.05, 130, 2.1, 410, 58, 'computer'],
  plush3: [3, 'plush', 1500, 850, 340, 0.05, 120, 2.3, 390, 58, 'squishy'],
  fantasy3: [3, 'fantasy', 1500, 760, 320, 0.18, 135, 1.9, 400, 58, 'feast'],
  pirates3: [3, 'pirates', 1500, 720, 380, 0.12, 140, 2.1, 430, 58, 'keepers'],
};
const SOLD = { tricannon: ['vulpina', 'bambu', 'grizzelda'], rustbucket: ['scallywag'], men2: ['vulpina'], plush2: ['bambu'],
  fantasy2: ['grizzelda'], pirates2: ['scallywag'], men3: ['vulpina'], plush3: ['bambu'], fantasy3: ['grizzelda'], pirates3: ['scallywag'] };

test('HULLS: the ten playable hulls with the stats, prices, gates and perks of 20 1.2 to 1.4', () => {
  assert.deepEqual(Object.keys(HULLS).sort(), Object.keys(STATS).sort());
  for (const [id, [cls, faction, price, hp, shield, armor, accel, turn, vmax, radius, perk]] of Object.entries(STATS)) {
    const h = HULLS[id];
    assert.equal(h.id, id);
    assert.ok(h.playable, id);
    assert.deepEqual([h.cls, h.faction, h.price, h.hp, h.shield, h.armor, h.accel, h.turn, h.vmax, h.radius, h.perk],
      [cls, faction, price, hp, shield, armor, accel, turn, vmax, radius, perk], id);
    assert.equal(h.gate, ['NEUTRAL', 'FRIENDLY', 'ALLIED'][cls - 1], id);
    assert.equal(h.pips, CLASS.pips[cls - 1], id);
    assert.equal(h.gunMul, CLASS.gunMul[cls - 1], id);
    assert.equal(h.K, CLASS.K[cls - 1], id);
    assert.equal(h.fan, id === 'tricannon', id);
    assert.deepEqual(h.soldAt, SOLD[id], id);
    for (const k of ['name', 'perkName', 'perkLine', 'bias', 'desc']) assert.ok(typeof h[k] === 'string' && h[k].length > 0, `${id}.${k}`);
    assert.ok(h.perkLine.startsWith(h.perkName), id);
    assert.ok(h.desc.length <= 125, `${id} desc length ${h.desc.length}`);
  }
  assert.deepEqual(Object.keys(CLASS).sort(), ['K', 'bankMax', 'gunMul', 'levelCap', 'pips']);
  assert.deepEqual([...CLASS.levelCap], [5, 7, 8]);
});

test('HULLS: no coordinates are authored; every position field is exactly the partsOf derivation', () => {
  const POS = ['stations', 'gunMounts', 'heavyMount', 'sternMount', 'fanMounts'];
  for (const h of Object.values(HULLS)) {
    const p = partsOf(h.id, h.radius);
    for (const k of POS) assert.equal(h[k], p[k], `${h.id}.${k}`);
    for (const [k, v] of Object.entries(h)) if (!POS.includes(k)) assert.ok(!Array.isArray(v) || k === 'soldAt', `${h.id}.${k} is not a coordinate`);
  }
});

// Derived parts for every player hull and every model id an archetype can resolve to (20 1.5, §10 item 1).
test('derived parts: K gun mounts, stations within 0.8 x radius, the right station sets, the fan', () => {
  const cases = [
    ...Object.values(HULLS).map((h) => [h.id, h.radius, h.K, 'ship']),
    ...TYPES.flatMap((t) => FACTION_IDS.map((f) => [modelOf(t, f), ARCH[t].radius, ARCH[t].K, t])),
  ];
  for (const [id, radius, K, kind] of cases) {
    const p = partsOf(id, radius);
    assert.equal(p.gunMounts.length, K, `${id}: gun mounts`);
    for (const st of p.stations) assert.ok(Math.hypot(st.lx, st.ly) <= 0.8 * radius + 1e-9, `${id}.${st.id} inside 0.8 r`);
    const ids = p.stations.map((s) => s.id).sort();
    if (kind === 'turret' || kind === 'outpost') assert.deepEqual(ids, ['guns', 'reactor'], id);
    else if (kind === 'gen') assert.deepEqual(ids, [], id);
    else assert.deepEqual(ids, [...STATION_IDS].sort(), id);
    assert.ok(Array.isArray(p.sternMount) && p.sternMount.length === 2, `${id}: stern`);
    if (ARCH[kind] && !ANCHORS[id].heavy) assert.equal(p.heavyMount, null, `${id}: no heavy mount`);
  }
  assert.equal(HULLS.tricannon.fanMounts.length, 3);
  assert.deepEqual(HULLS.tricannon.fanMounts[1], HULLS.tricannon.gunMounts[0]); // port, nose, starboard
  assert.ok(HULLS.tricannon.fanMounts[0][1] < 0 && HULLS.tricannon.fanMounts[2][1] > 0);
  // the flagship's parts sit at s = 69.6 / 58 = 1.2
  const f = partsOf('men3', 69.6), h = partsOf('men3', 58);
  assert.ok(near(f.gunMounts[0][0], h.gunMounts[0][0] * 1.2, 1e-9));
  assert.throws(() => partsOf('nonesuch', 10), /ANCHORS/);
});

test('defaultPower: 6 pips 2/2/1/1, 7 adds shields, 8 adds guns, then shields before guns', () => {
  assert.deepEqual(defaultPower(6), { guns: 2, engines: 2, shields: 1, radar: 1 });
  assert.deepEqual(defaultPower(7), { guns: 2, engines: 2, shields: 2, radar: 1 });
  assert.deepEqual(defaultPower(8), { guns: 3, engines: 2, shields: 2, radar: 1 });
  assert.deepEqual(defaultPower(9), { guns: 3, engines: 2, shields: 3, radar: 1 });
  assert.deepEqual(defaultPower(10), { guns: 3, engines: 2, shields: 4, radar: 1 }); // a flagship with both bonus pips
  for (let p = 6; p <= 11; p++) {
    const d = defaultPower(p), sum = d.guns + d.engines + d.shields + d.radar;
    assert.equal(sum, p, `${p} pips`);
    for (const v of Object.values(d)) assert.ok(v >= 0 && v <= 4);
  }
});

// ---------------------------------------------------------------- 50 13.2 item 9: anchors

test('anchors: every model has R0, m and dome; hull shapes, stations, fans and spawnable models all present', () => {
  for (const [id, A] of Object.entries(ANCHORS)) {
    assert.ok(A.R0 > 0 && A.m > 0, id);
    assert.ok(Array.isArray(A.dome) && A.dome.length === 3, `${id}: dome`);
    for (const p of Object.values(stationsOf(id))) assert.ok(Math.hypot(p[0], p[1]) <= 0.8 * A.R0 + 1e-9, `${id}: station inside 0.8 R0`);
  }
  for (const h of Object.values(HULLS)) {
    const A = ANCHORS[h.id];
    assert.ok(A, h.id);
    assert.equal(A.cls, h.cls, h.id);
    assert.equal(A.R0, h.radius, `${h.id}: design radius is the hit radius`);
    assert.equal(A.guns.length, [1, 2, 4][h.cls - 1], `${h.id}: guns`);
    assert.equal(A.flank.length, 4, `${h.id}: flank pads`);
    assert.equal(A.drive.length, 2, `${h.id}: drive mounts`);
    assert.ok(A.prow && A.heavy && A.stern && A.defense, h.id);
    assert.deepEqual(Object.keys(stationsOf(h.id)).sort(), [...STATION_IDS].sort(), h.id);
  }
  assert.deepEqual(Object.keys(stationsOf('turret')).sort(), ['guns', 'reactor']);
  assert.deepEqual(Object.keys(stationsOf('outpost')).sort(), ['guns', 'reactor']);
  assert.deepEqual(Object.keys(stationsOf('shieldgen')), []);
  assert.equal(ANCHORS.tricannon.fan.length, 2);
  assert.ok(ANCHORS.fighter_fantasy.prow, 'the Fantasy fighter rams, so it has a prow');
  for (const id of SPAWN_MODELS) assert.ok(ANCHORS[id], `spawnable model ${id}`);
  const open = [];
  const walk = (v, path) => { if (v && typeof v === 'object') { if (!Object.isFrozen(v)) open.push(path); for (const k of Object.keys(v)) walk(v[k], `${path}.${k}`); } };
  walk(ANCHORS, 'ANCHORS');
  assert.deepEqual(open, [], 'ANCHORS is frozen all the way down (90 §2)');
});

// ---------------------------------------------------------------- 20 §10 item 3: the spawnShip matrix

function expected(type, f, level, captain) {
  const A = ARCH[type], F = FLEET[f], L = clampL(level), struct = A.structure;
  return {
    maxHp: Math.round(A.hp * F.hp * LEVEL.hp[L - 1] * (captain ? 1.3 : 1)),
    shCapBase: Math.round(A.shield * F.shield * LEVEL.hp[L - 1]),
    armor: Math.min(0.6, A.armor + F.armor),
    accel: A.accel * (struct ? 1 : F.accel), turn: A.turn * (struct ? 1 : F.turn), vmax: A.vmax * (struct ? 1 : F.vmax),
    dmgMul: A.dmgMul * F.dmg * LEVEL.dmg[L - 1], heavyMul: A.heavyMul || 1, ramMul: (A.ramMul || 1) * LEVEL.dmg[L - 1],
    bounty: Math.round(A.bounty * F.bounty * LEVEL.bounty[L - 1]) * (captain ? 2 : 1),
  };
}

test('spawnShip: every archetype x faction x level (bad levels clamp) matches ARCH x FLEET x LEVEL', () => {
  const w = newWorld(5);
  let n = 0;
  for (const type of TYPES) {
    for (const f of FACTION_IDS) {
      for (const level of LEVELS) {
        for (const captain of type === 'frigate' ? [false, true] : [false]) {
          const s = spawnShip(w, type, f, 'E', 1000 + n, 1000, level, captain ? { boss: true } : {});
          n++;
          const L = clampL(level), e = expected(type, f, level, captain), tag = `${type}/${f}/L${String(level)}${captain ? '/captain' : ''}`;
          for (const k of Object.keys(e)) {
            assert.ok(Number.isFinite(s[k]), `${tag}: ${k} finite`);
            assert.ok(near(s[k], e[k], 1e-9), `${tag}: ${k} ${s[k]} vs ${e[k]}`);
          }
          assert.ok(s.armor <= 0.6, tag);
          assert.equal(s.type, type, tag);
          assert.equal(s.model, modelOf(type, f), tag);
          assert.ok(ANCHORS[s.model], `${tag}: model has anchors`);
          assert.equal(s.K, ARCH[type].K, tag);
          assert.equal(s.radius, ARCH[type].radius, tag);
          assert.equal(s.hull.gunMounts.length, ARCH[type].K, tag);
          assert.equal(s.boss, type === 'flagship' || captain, `${tag}: boss`);
          assert.deepEqual(s.tech, fleetTech(type, f, L, captain), `${tag}: tech`);
          assert.equal(s.hp, s.maxHp, tag);
          assert.equal(!!s.immovable, !!ARCH[type].structure, tag);
          if (type === 'turret') { assert.ok(s.oneArc && s.aimLine && s.range > 0, tag); assert.equal(s.range, Math.min(800, { plasma: 800, disint: 620, bubble: 570, storm: 520, scrap: 300 }[s.tech.gun.id]), tag); }
          if (type === 'outpost') assert.equal(s.range, 700, tag);
          if (type === 'outpost' || type === 'gen') assert.equal(s.shCapBase, 0, tag);
          if (type === 'gen') assert.equal(s.ai, null, tag); else assert.ok(s.ai && s.ai.mode === 'patrol', tag);
        }
      }
    }
  }
});

test('spawnShip: the spec\'s worked numbers (frigate ladder, level 1 fleets, bounties)', () => {
  const r = (v, L) => Math.round(v * LEVEL.hp[L - 1]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((L) => r(170, L)), [170, 184, 197, 213, 221, 255, 281, 374]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((L) => r(110, L)), [110, 119, 128, 138, 143, 165, 182, 242]);
  const w = newWorld(2);
  const ehp = (s) => s.shCapBase + s.maxHp / (1 - s.armor);
  const want = { men: 306, plush: 303, fantasy: 320, pirates: 278 };
  for (const f of FACTION_IDS) assert.ok(Math.abs(ehp(spawnShip(w, 'frigate', f, 'E', 0, 0, 1)) - want[f]) < 2.5, f);
  const men = spawnShip(w, 'frigate', 'men', 'E', 0, 0, 1);
  assert.deepEqual([men.shCapBase, men.maxHp], [154, 145]);
  const L8 = { scout: 18, fighter: 35, frigate: 70, bulwark: 62, freighter: 66, turret: 26, gen: 18, outpost: 176, flagship: 660 };
  for (const [t, b] of Object.entries(L8)) {
    assert.equal(spawnShip(w, t, 'men', 'E', 0, 0, 1).bounty, ARCH[t].bounty, t);
    assert.equal(spawnShip(w, t, 'men', 'E', 0, 0, 8).bounty, b, t);
    assert.equal(spawnShip(w, t, 'pirates', 'E', 0, 0, 1).bounty, Math.round(ARCH[t].bounty * 1.25), `${t} pirates pay more`);
  }
  assert.equal(spawnShip(w, 'frigate', 'men', 'E', 0, 0, 8, { boss: true }).bounty, 140);
  const fl = spawnShip(w, 'flagship', 'plush', 'E', 0, 0, 8);
  assert.deepEqual([fl.radius, fl.K], [69.6, 4]);
  assert.equal(fl.maxHp, Math.round(2500 * 1.2 * 2.2));
});

test('fleetTech follows FLEET_TECH: plasma first, faction guns from 3, heavies and gadgets from 6, tricks from 7', () => {
  const ids = (t) => [t.gun && t.gun.id, t.heavy && t.heavy.id, t.defense && t.defense.id, t.drive && t.drive.id];
  for (const f of FACTION_IDS) {
    const G = (line) => TECH_GRID[line][f];
    for (let L = 1; L <= 8; L++) {
      for (const type of TYPES) {
        for (const cap of type === 'frigate' ? [false, true] : [false]) {
          const t = fleetTech(type, f, L, cap), tag = `${type}/${f}/L${L}${cap ? '/captain' : ''}`;
          for (const e of [t.gun, t.heavy, t.defense, t.drive]) if (e) assert.equal(e.mk, 1, tag);
          if (type === 'flagship') { assert.deepEqual(ids(t), [G('gun'), G('heavy'), G('defense'), G('drive')], tag); continue; }
          const gun = ARCH[type].gun === 'faction' && L >= FLEET_TECH.gunFrom ? G('gun') : 'plasma';
          assert.equal(t.gun.id, gun, tag);
          if (type !== 'frigate') {
            assert.equal(t.heavy, null, tag);
            assert.equal(t.defense, null, tag);
            assert.equal(t.drive && t.drive.id, type === 'fighter' && f === 'fantasy' && L >= FLEET_TECH.fighterRamFrom ? 'ram' : null, tag);
            continue;
          }
          assert.equal(t.heavy && t.heavy.id, L >= FLEET_TECH.heavyFrom ? G('heavy') : null, `${tag}: no frigate heavy below 6`);
          const trick = L >= FLEET_TECH.trickFrom;
          const gadget = cap && L >= FLEET_TECH.gadgetFrom;
          if (f === 'pirates') {
            assert.equal(t.defense && t.defense.id, trick || gadget ? 'smoke' : null, `${tag}: smoke is the pirates' trick and gadget`);
            assert.equal(t.drive, null, tag);
          } else {
            assert.equal(t.defense && t.defense.id, gadget ? G('defense') : null, `${tag}: no captain gadget below 6`);
            assert.equal(t.drive && t.drive.id, trick ? G('drive') : null, `${tag}: no trick below 7`);
          }
        }
      }
    }
  }
  assert.deepEqual(fleetTech('frigate', 'men', 0, false), fleetTech('frigate', 'men', 1, false));
  assert.deepEqual(fleetTech('frigate', 'men', 99, false), fleetTech('frigate', 'men', 8, false));
  assert.deepEqual(ids(fleetTech('nonesuch', 'men', 5)), ['plasma', null, null, null]);
});

test('spawnShip: shield profiles, structures, mission flags and multipliers pass through', () => {
  const w = newWorld(4);
  const sh = (t, f, o) => spawnShip(w, t, f, 'E', 0, 0, 4, o).shareTarget;
  assert.equal(sh('scout', 'fantasy'), null); // flies EVEN
  assert.equal(sh('fighter', 'men'), null);
  assert.equal(sh('frigate', 'plush'), null);
  assert.equal(sh('fighter', 'fantasy'), 0.8);
  assert.equal(sh('frigate', 'fantasy'), 0.8);
  assert.equal(sh('fighter', 'pirates'), 0.2);
  assert.equal(sh('frigate', 'pirates'), 0.2);
  assert.equal(sh('freighter', 'men'), 0.2);
  assert.equal(sh('bulwark', 'men'), 0.95);
  assert.equal(sh('flagship', 'men'), null);
  assert.equal(sh('frigate', 'men', { mode: 'flee' }), 0.2);
  const tu = spawnShip(w, 'turret', 'men', 'E', 0, 0, 1);
  assert.ok(tu.oneArc && tu.foreShare === 1);
  assert.equal(tu.ai.style, 'track');
  // styles: faction style on fighters and frigates, boss on flagships; scouts strafe, bulwarks screen, freighters haul
  const st = (t, f) => spawnShip(w, t, f, 'E', 0, 0, 1).ai.style;
  assert.deepEqual(FACTION_IDS.map((f) => st('fighter', f)), ['kite', 'mob', 'charge', 'hitrun']);
  assert.deepEqual(FACTION_IDS.map((f) => st('frigate', f)), ['kite', 'mob', 'charge', 'hitrun']);
  assert.deepEqual(FACTION_IDS.map((f) => st('flagship', f)), ['boss', 'boss', 'boss', 'boss']);
  assert.deepEqual(['scout', 'bulwark', 'freighter', 'outpost'].map((t) => st(t, 'plush')), ['strafe', 'screen', 'haul', 'track']);
  assert.ok(Math.abs(spawnShip(w, 'fighter', 'plush', 'E', 0, 0, 1).ai.err - 0.14 * 1.15) < 1e-12);
  // mission flags, tags, a starting hull fraction, latched stations, the capture floor
  const m = spawnShip(w, 'frigate', 'men', 'E', 0, 0, 3, { tag: ['obj', 'mark'], capture: true, passive: true, aim: 'player', hull: 0.4,
    latch: { engine: 'off' }, missionId: 'm1', stage: 2, name: 'Captain Test', noBounty: true, mode: 'guard', homeR: 300 });
  assert.deepEqual([m.tag, m.tags], ['obj', ['obj', 'mark']]);
  assert.ok(m.capture && m.passive && m.aim === 'player' && m.noBounty);
  assert.equal(m.floor, 0.15); // MT.markFloor
  assert.equal(m.hp, Math.round(m.maxHp * 0.4));
  assert.ok(m.stations.find((s) => s.id === 'engine').offline && m.stations.find((s) => s.id === 'engine').latched);
  assert.deepEqual([m.missionId, m.stage, m.name, m.ai.mode, m.ai.homeR], ['m1', 2, 'Captain Test', 'guard', 300]);
  assert.equal(spawnShip(w, 'frigate', 'men', 'E', 0, 0, 3, { capture: true, floor: 0 }).floor, 0, 'pir_heist opts out');
  assert.equal(spawnShip(w, 'scout', 'men', 'N', 0, 0, 1, { sentry: { sensorR: 500 } }).ai.mode, 'sentry');
  assert.equal(spawnShip(w, 'scout', 'men', 'E', 0, 0, 1, { thief: true }).ai.mode, 'thief');
  assert.equal(spawnShip(w, 'flagship', 'men', 'N', 0, 0, 5, { asleep: true }).ai.mode, 'asleep');
  // the finale's class factor scales hull, shields, gun, heavy and ram alike (20 §10 item 8, last clause)
  const a = spawnShip(w, 'flagship', 'fantasy', 'E', 0, 0, 7), b = spawnShip(w, 'flagship', 'fantasy', 'E', 0, 0, 7, { hpMul: 0.65, shieldMul: 0.65, dmgMul: 0.65 });
  assert.ok(Math.abs(b.maxHp - 0.65 * a.maxHp) <= 1 && Math.abs(b.shCapBase - 0.65 * a.shCapBase) <= 1);
  assert.ok(near(b.dmgMul, 0.65 * a.dmgMul) && near(b.ramMul, 0.65 * a.ramMul) && b.heavyMul === a.heavyMul);
  // a flagship's phase comes from its starting hull, with no event
  w.events.length = 0;
  assert.equal(spawnShip(w, 'flagship', 'men', 'E', 0, 0, 6).ai.phaseIdx, 1);
  assert.equal(spawnShip(w, 'flagship', 'men', 'E', 0, 0, 6, { hull: 0.5 }).ai.phaseIdx, 2);
  assert.equal(spawnShip(w, 'flagship', 'men', 'E', 0, 0, 6, { hull: 0.15 }).ai.phaseIdx, 3);
  assert.equal(w.events.filter((e) => e.type === 'bossPhase').length, 0);
  // unknown ids (v1's destroyer included) fail loudly
  assert.throws(() => spawnShip(w, 'destroyer', 'men', 'E', 0, 0, 1), /archetype/);
  assert.throws(() => spawnShip(w, 'scout', 'nobody', 'E', 0, 0, 1), /faction/);
});

test('spawnGroup: a ring around the centre sharing one group, one side and evenly spread mob slots', () => {
  const w = newWorld(6);
  const g = spawnGroup(w, ['fighter', 'fighter', 'fighter', 'frigate'], 'plush', 'E', 500, 500, 3, { tag: 'obj', mode: 'guard' }, 300);
  assert.equal(g.length, 4);
  for (const s of g) {
    assert.ok(Math.abs(Math.hypot(s.x - 500, s.y - 500) - 300) < 1e-6);
    assert.deepEqual([s.ai.group, s.ai.dir, s.tag, s.ai.mode], [g[0].ai.group, g[0].ai.dir, 'obj', 'guard']);
  }
  const ph = g.map((s) => s.ai.phase).sort((a, b) => a - b);
  for (let i = 1; i < ph.length; i++) assert.ok(Math.abs(ph[i] - ph[i - 1] - Math.PI / 2) < 1e-9);
  assert.notEqual(spawnGroup(w, ['scout'], 'men', 'E', 0, 0, 1)[0].ai.group, g[0].ai.group);
  assert.equal(spawnGroup(w, ['scout'], 'men', 'E', 0, 0, 1, { group: 'm1:0' })[0].ai.group, 'm1:0');
  const one = spawnGroup(w, ['scout'], 'men', 'E', 77, 88, 1)[0];
  assert.deepEqual([one.x, one.y], [77, 88]);
  assert.deepEqual(spawnGroup(w, [], 'men', 'E', 0, 0, 1), []);
});

test('buildSquad: the eight rows per shape and the fleet substitutions of 20 6.2', () => {
  assert.deepEqual(buildSquad('std', 0, 'men'), []);
  assert.deepEqual(buildSquad('std', -2, 'men'), []);
  assert.deepEqual(buildSquad('nonesuch', 3, 'men'), []);
  assert.deepEqual(buildSquad('std', 4, 'men'), ['frigate', 'scout']);
  assert.deepEqual(buildSquad('std', 12, 'men'), buildSquad('std', 8, 'men'));
  // Plushies: the last frigate of a row with two or more becomes two fighters
  assert.deepEqual(buildSquad('std', 5, 'plush'), ['frigate', 'fighter', 'scout']);
  assert.deepEqual(buildSquad('std', 6, 'plush'), ['frigate', 'fighter', 'fighter', 'scout']);
  assert.deepEqual(buildSquad('std', 8, 'plush'), ['frigate', 'frigate', 'fighter', 'fighter', 'fighter', 'scout']);
  // Pirates: a bulwark becomes a frigate
  assert.deepEqual(buildSquad('guard', 6, 'pirates'), ['frigate', 'frigate', 'scout']);
  assert.deepEqual(buildSquad('guard', 6, 'fantasy'), ['bulwark', 'frigate', 'scout']);
  for (const shape of ['std', 'swarm', 'guard']) {
    for (let k = 1; k <= 8; k++) {
      for (const f of FACTION_IDS) assert.equal(squadThreat(buildSquad(shape, k, f)), squadThreat(buildSquad(shape, k, 'men')), `${shape} ${k} ${f}: same threat`);
    }
  }
  assert.equal(squadThreat(['frigate', 'fighter', 'scout']), THREAT.frigate + THREAT.fighter + THREAT.scout);
  const row = buildSquad('std', 7, 'plush');
  row.push('x');
  assert.equal(buildSquad('std', 7, 'plush').length, row.length - 1, 'a fresh array every call');
});

// ---------------------------------------------------------------- 20 §10 item 4: perks

test('perk keepers: about one supply in three kills over 300 seeded kills, never overfilling', () => {
  const w = freshWorld('pirates', 21);
  const c = w.c, p = w.player;
  assert.equal(p.perk, 'keepers');
  c.rations = 0; c.ordnance = 0; c.encT = 1e9;
  let drops = 0;
  for (let i = 0; i < 300; i++) {
    const s = { id: -1 - i, team: 'E', type: 'scout', alive: false, x: p.x + 400, y: p.y, bounty: 0, noBounty: true, faction: null, missionId: 'test', tag: null };
    w.kills.push({ ship: s, byPlayerTeam: true, byPlayer: true });
    simStep(w, null);
    drops += w.events.filter((e) => e.type === 'text' && /^FINDERS KEEPERS!/.test(e.str)).length;
    w.events.length = 0; w.dialog = null;
    assert.ok(c.rations <= rationCap(c), 'rations never overfill');
    assert.ok(c.ordnance <= ordnanceCap(1), 'ordnance never overfills');
  }
  assert.ok(drops > 75 && drops < 125, `${drops} drops in 300 kills`);
  assert.equal(c.rations, rationCap(c), 'the pantry filled up first (no ordnance heavy fitted)');
});

test('perk computer: RADAR acts one pip stronger, so a 1-pip radar can scan', () => {
  const w = freshWorld('adventurers', 22);
  const c = w.c;
  c.ships.men2 = { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: 0 };
  c.hull = 'men2';
  const s = makePlayerShip(w, null);
  s.power.radar = 1;
  assert.equal(radarPips(s), 2);
  s.power.radar = 4;
  assert.equal(radarPips(s), 4, 'never past 4');
  c.hull = 'tricannon';
  const t = makePlayerShip(w, null);
  t.power.radar = 1;
  assert.equal(radarPips(t), 1);
});

test('perk squishy: bumps hurt half as much, a plasma bolt does not', () => {
  const w = newWorld(23);
  const hit = (perk, why) => {
    const s = spawnShip(w, 'frigate', 'men', 'E', 3000, 3000, 1);
    s.perk = perk; s.shFore = s.shAft = 0;
    const hp = s.hp;
    damageShip(w, s, 20, { why, x: s.x + 50, y: s.y, srcTeam: 'P' });
    return hp - s.hp;
  };
  for (const why of ['collision', 'crash', 'bonk', 'ram']) assert.ok(near(hit('squishy', why), 0.5 * hit(null, why), 1e-6), why);
  assert.ok(near(hit('squishy', 'plasma'), hit(null, 'plasma'), 1e-6));
  assert.ok(hit(null, 'plasma') > 0);
});

test('perk squishy: a 300 u/s collision costs a Snugglecraft half what it costs a Lancer', () => {
  const dmg = (hullId) => {
    const w = freshWorld('adventurers', 24);
    const c = w.c;
    c.ships[hullId] = { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: 0 };
    c.hull = hullId; c.encT = 1e9;
    const p = makePlayerShip(w, null);
    p.x = QUIET.x; p.y = QUIET.y; p.vx = 300; p.vy = 0; p.a = 0; p.shFore = p.shAft = 0; p.noRegenT = 5;
    const d = spawnShip(w, 'frigate', 'men', 'N', QUIET.x + p.radius + 36 + 4, QUIET.y, 1, { mode: 'park', passive: true });
    d.ai = null;
    const hp = p.hp;
    runSteps(w, 0.25);
    assert.ok(eventsOf(w, 'collision').some((e) => e.a === p || e.b === p), `${hullId}: a collision`);
    return hp - p.hp; // the hull it cost (the event carries the collision's damage before the hull perk)
  };
  const soft = dmg('plush2'), hard = dmg('men2');
  assert.ok(hard > 0, 'the Lancer takes collision damage');
  assert.ok(Math.abs(soft - 0.5 * hard) < 0.05 * hard + 0.01, `${soft} vs ${hard}`);
});

test('perk feast: repairing 240 hull uses half the rations', () => {
  const used = (hullId) => {
    const w = freshWorld('adventurers', 25);
    const c = w.c;
    c.ships[hullId] = { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: 0 };
    c.hull = hullId; c.encT = 1e9; c.rations = 40; c.repairBank = 0; c.rationT = 0;
    const p = makePlayerShip(w, null);
    p.x = QUIET.x; p.y = QUIET.y; p.vx = p.vy = 0;
    p.hp = p.maxHp - 240;
    const ctl = blankControls();
    ctl.eng.repair = true; ctl.eng.smart = true;
    const r0 = c.rations;
    for (let t = 0; t < 60 && p.hp < p.maxHp - 0.01; t += 1) runSteps(w, 1, ctl);
    assert.ok(p.hp >= p.maxHp - 0.01, `${hullId}: repaired`);
    return r0 - c.rations + c.repairBank / (12 * 2 * (p.perk === 'feast' ? 2 : 1)); // whole rations plus the part eaten
  };
  const feast = used('fantasy2'), plain = used('men2');
  assert.ok(Math.abs(plain - 10) < 0.05, `${plain}`); // 240 / (12 x K 2)
  assert.ok(Math.abs(feast - 5) < 0.05, `${feast}`); // 240 / (24 x K 2)
});

// ---------------------------------------------------------------- 20 §10 item 5: the level rule

test('mission level: a rank capped by the hull class (5 / 7 / 8), kept through hull swaps and a save', () => {
  const w = freshWorld('adventurers', 26);
  const c = w.c;
  const done = () => settleMission(w, { giver: 'plush', giverPlanet: 'hopperion', target: 'pirates', gold: 0, bonusGold: 0, story: 0, legacy: { repGiver: 1, repTarget: 0, shine: [], deliver: false } }, {});
  assert.equal(c.rank, 1);
  const seen = [];
  for (let i = 0; i < 8; i++) { seen.push(missionLevel(c)); done(); }
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 5, 5, 5], 'class 1 never passes 5');
  assert.equal(c.rank, 6, 'the rank waits one step above the cap');
  c.ships.plush2 = { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: 650 };
  c.hull = 'plush2';
  assert.equal(missionLevel(c), 6, 'the first mission in a frigate is level 6');
  done();
  assert.equal(missionLevel(c), 7, 'and the next 7');
  done(); done();
  assert.equal(missionLevel(c), 7, 'level 8 needs a flagship');
  assert.equal(c.rank, 8);
  c.ships.plush3 = { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: 1500 };
  c.hull = 'plush3';
  assert.equal(missionLevel(c), 8);
  c.hull = 'tricannon';
  assert.equal(missionLevel(c), 5, 'back in the Tri-Cannon: level 5, rank kept');
  assert.equal(c.rank, 8);
  const back = deserialize(serialize(c));
  assert.equal(back.rank, 8, 'rank survives a save and a load');
  assert.equal(missionLevel(back), 5);
});
