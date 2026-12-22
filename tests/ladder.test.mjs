// The class ladder (20 1.6 E: a stock class N+1 hull beats a fully Mk III class N hull, measured on the hull and
// its guns only) and the danger index rules (20 8.4 rules 1 to 3). Run: node tests/ladder.test.mjs
// One-off check at gate 2 (D34): node tests/ladder.test.mjs --calibrate reproduces 20 8.4's P tables within 0.05.
import { test, assert } from './lib/harness.mjs';
import { rangeWorld, target, QUIET } from './lib/worlds.mjs';
import { simStep, DT } from '../src/sim/game.js';
import { damageShip } from '../src/sim/damage.js';
import { setFocus } from '../src/sim/crew.js';
import { spawnShip } from '../src/sim/enemies.js';
import { makeBot, botControls } from '../src/sim/bots.js';
import { HULLS } from '../src/sim/hulldata.js';
import { techMk } from '../src/sim/techdata.js';
import { MT } from '../src/sim/missiondata.js';
import { KITS, FINALE_LEVEL, raidIndex, finaleIndex, finaleFleets, finaleFight, dangerIndex } from './balance.mjs';

const CLASS1 = ['tricannon', 'rustbucket'];
const CLASS2 = ['men2', 'plush2', 'fantasy2', 'pirates2'];
const CLASS3 = ['men3', 'plush3', 'fantasy3', 'pirates3'];
const DEFENSES = ['aegis', 'plate', 'nanostitch', 'smoke'];
const GUNS = ['disint', 'bubble', 'storm', 'scrap'];
const STEPS = [[CLASS1, CLASS2, 30], [CLASS2, CLASS3, 60]]; // class N, class N + 1, raw damage per second (1.6 B)

// ---------------------------------------------------------------- A. survivability on paper

// Shields, armored hull (hp × plate / (1 - armor - plate armor)) and EHP, stock or with one Mk III defense.
function paper(id, defense = null) {
  const h = HULLS[id], d = defense ? techMk(defense, 3) : null;
  const shields = h.shield * (d && d.id === 'aegis' ? d.shieldMul : 1);
  const hull = (h.hp * (d && d.id === 'plate' ? d.hullMul : 1)) / (1 - h.armor - (d && d.id === 'plate' ? d.armor : 0));
  return { shields, hull, ehp: shields + hull };
}

test('ladder, paper: every stock hull of the next class out-absorbs the best Mk III hull below it (20 1.6 A)', () => {
  for (const [lower, upper] of STEPS) {
    const best = { shields: 0, hull: 0, ehp: 0 };
    for (const id of lower) {
      best.shields = Math.max(best.shields, paper(id, 'aegis').shields);
      best.hull = Math.max(best.hull, paper(id, 'plate').hull);
      best.ehp = Math.max(best.ehp, paper(id, 'aegis').ehp, paper(id, 'plate').ehp);
    }
    for (const id of upper) {
      const p = paper(id);
      assert.ok(p.shields > best.shields, `${id} shields ${p.shields} > ${best.shields}`);
      assert.ok(p.hull > best.hull, `${id} armored hull ${p.hull.toFixed(1)} > ${best.hull.toFixed(1)}`);
      assert.ok(p.ehp > best.ehp, `${id} EHP ${p.ehp.toFixed(1)} > ${best.ehp.toFixed(1)}`);
      assert.ok(p.ehp / best.ehp >= 1.49, `${id} EHP x${(p.ehp / best.ehp).toFixed(3)}: about half as much again`);
    }
  }
});

// ---------------------------------------------------------------- B. pounding

// GUNS 2 and SHIELDS 2 (multipliers 1.0); spare pips to engines, then radar (1.6: the bigger ship's extra pips
// are a bonus, so they do not go to shields here).
function testPower(s) {
  const p = s.power;
  p.guns = 2; p.shields = 2; p.engines = Math.min(2, s.pips - 4); p.radar = s.pips - 4 - p.engines;
}

// Seconds a stationary hull survives a scripted emitter 420 u dead ahead: 6-damage bolts (vsShield 1) at
// dps / 6 per second, aim error uniform in ±0.14 rad (× the hull's Smoke & Mirrors passive) drawn from a
// low-discrepancy sequence so every hull meets the same stream; a bolt lands when it passes within 0.9 radius.
// No crew input except focus FORE.
function pound(id, defense, dps) {
  const w = rangeWorld(7, id, defense ? { defense: { id: defense, mk: 3 } } : {});
  const s = w.player;
  testPower(s);
  setFocus(w, s, 'fore');
  for (let i = 0; i < 180; i++) simStep(w, null, DT); // the arcs settle on FORE and fill
  w.events.length = 0;
  const err = 0.14 * ((s.pass && s.pass.aimErrMul) || 1), half = Math.atan((0.9 * s.radius) / 420);
  const o = { x: 0, y: 0, vsShield: 1, vsHull: 1, pierce: 0, stationMul: 1, srcTeam: 'E', fromPlayer: false, why: 'plasma' };
  const t0 = w.t;
  let due = 0, n = 0;
  while (s.alive && w.t - t0 < 200) {
    due += (dps / 6) * DT;
    while (due >= 1) {
      due -= 1; n++;
      if (Math.abs(((n * 0.6180339887498949) % 1) * 2 - 1) * err < half) {
        o.x = s.x + Math.cos(s.a) * s.radius; o.y = s.y + Math.sin(s.a) * s.radius;
        damageShip(w, s, 6, o);
      }
    }
    simStep(w, null, DT);
    w.events.length = 0;
  }
  return w.t - t0;
}

test('ladder, pounding: each stock class N+1 hull outlasts each class N hull with each Mk III defense (20 1.6 B)', () => {
  const lines = [];
  for (const [lower, upper, dps] of STEPS) {
    let worstStock = Infinity, worstName = '', bestTeched = 0, bestName = '';
    for (const id of upper) { const t = pound(id, null, dps); if (t < worstStock) { worstStock = t; worstName = id; } }
    for (const id of lower) {
      for (const d of DEFENSES) { const t = pound(id, d, dps); if (t > bestTeched) { bestTeched = t; bestName = `${id}+${d}`; } }
    }
    lines.push(`${dps} dps: stock ${worstName} ${worstStock.toFixed(1)} s vs ${bestName} III ${bestTeched.toFixed(1)} s`);
    assert.ok(worstStock > bestTeched, lines.at(-1));
  }
  console.log(`      ${lines.join('\n      ')}`);
});

// ---------------------------------------------------------------- C. shooting gallery

// The first four targets of 20 1.6 C, nose-on and held still: a level 4 fighter, a level 5 frigate, a level 6
// Fantasy frigate and a level 6 bulwark (arc and hull as the table gives them, no fleet factor except the Fantasy's).
const GALLERY = [
  { model: 'fighter_men', radius: 20, maxHp: 106, shCapBase: 63, armor: 0 },
  { model: 'men2', radius: 36, maxHp: 221, shCapBase: 143, armor: 0.05 },
  { model: 'fantasy2', radius: 36, maxHp: 268, shCapBase: 157, armor: 0.17, shareTarget: 0.8 },
  { model: 'bulwark_men', radius: 30, maxHp: 180, shCapBase: 360, armor: 0.1, shareTarget: 0.95 },
];

// Seconds for a fixed ok bot gunner, main gun only, on a stationary hull at GUNS 2, to destroy the row one after
// another at 300 u (the Scrap Cannon from its own 190 u).
function gallery(id, gun) {
  const w = rangeWorld(9, id, gun ? { gun: { id: gun, mk: 3 } } : {});
  const s = w.player;
  testPower(s);
  const bot = makeBot('ok', 3);
  const d = gun === 'scrap' ? 190 : 300, x = QUIET.x + d, y = QUIET.y;
  const t0 = w.t;
  for (const spec of GALLERY) {
    const tg = target(w, x, y, { ...spec, a: Math.PI, name: 'Dummy' });
    while (tg.alive && w.t - t0 < 400) {
      const c = botControls(w, bot, DT);
      c.helm.sx = 0; c.helm.sy = 0; c.helm.brake = 1; c.helm.maneuver = false; c.weapons.heavy = false;
      Object.assign(c.eng, { up: false, down: false, left: false, right: false, push: null, repair: false, focusStep: 0, gadget: false, cell: false });
      simStep(w, c, DT);
      w.events.length = 0;
      tg.x = x; tg.y = y; tg.vx = 0; tg.vy = 0; tg.a = Math.PI; // held still (pellets nudge)
      s.x = QUIET.x; s.y = QUIET.y; s.vx = 0; s.vy = 0;
    }
  }
  return w.t - t0;
}

test('ladder, shooting gallery: each stock class N+1 hull clears the row no slower than each class N hull with each Mk III gun (20 1.6 C)', () => {
  const lines = [];
  for (const [lower, upper] of STEPS) {
    let slowStock = 0, slowName = '', fastTeched = Infinity, fastName = '';
    for (const id of upper) { const t = gallery(id, null); if (t > slowStock) { slowStock = t; slowName = id; } }
    for (const id of lower) {
      for (const g of GUNS) { const t = gallery(id, g); if (t < fastTeched) { fastTeched = t; fastName = `${id}+${g}`; } }
    }
    lines.push(`stock ${slowName} ${slowStock.toFixed(1)} s vs ${fastName} III ${fastTeched.toFixed(1)} s`);
    assert.ok(slowStock < 400 && slowStock <= fastTeched, lines.at(-1));
  }
  console.log(`      ${lines.join('\n      ')}`);
});

// ---------------------------------------------------------------- the danger index (20 8.4)

test('danger index rule 1: with MT.scrap at 1 no ordinary level scores above 1.2', () => {
  for (let L = 1; L <= 8; L++) { const P = raidIndex(L).mean; assert.ok(P <= 1.2, `raid L${L} P ${P.toFixed(3)}`); }
});

test('danger index rule 2: nothing ordinary is tougher than the final (P × MT.scrap ≤ 1.30)', () => {
  for (let L = 1; L <= 8; L++) {
    const P = raidIndex(L).mean * MT.scrap[L - 1];
    assert.ok(P <= 1.3, `raid L${L} as flown ${P.toFixed(3)}`);
  }
});

test('danger index rule 3: the finale scores 1.2 to 1.5 in every hull class', () => {
  for (const cls of [1, 2, 3]) { const P = finaleIndex(cls).mean; assert.ok(P >= 1.2 && P <= 1.5, `finale class ${cls} P ${P.toFixed(3)}`); }
});

// ---------------------------------------------------------------- one-off calibration (D34)

const TABLE = {
  raid: [0.22, 0.37, 0.43, 0.71, 1.13, 0.90, 0.95, 0.63],
  range: [[0.16, 0.34], [0.26, 0.49], [0.31, 0.53], [0.48, 0.91], [0.72, 1.50], [0.71, 1.04], [0.47, 1.35], [0.29, 0.93]],
  finale: { 3: [1.37, 1.74, 1.27, 1.10], 2: [1.25, 1.59, 1.17, 0.98], 1: [1.34, 1.70, 1.26, 1.06] },
  stock: { 3: 1.99, 2: 1.76 }, // the finale in a stock flagship (L8) and a stock frigate (L7)
};

if (process.argv.includes('--calibrate')) {
  test('calibrate: the P tables of 20 8.4 reproduce within 0.05 while MT.scrap is all 1', () => {
    assert.ok(MT.scrap.every((v) => v === 1), 'MT.scrap has moved off 1: the tables no longer apply');
    const off = [], near = (got, want, what) => { if (!(Math.abs(got - want) <= 0.05)) off.push(`${what}: ${got.toFixed(3)} vs ${want}`); };
    for (let L = 1; L <= 8; L++) {
      const r = raidIndex(L);
      near(r.mean, TABLE.raid[L - 1], `raid L${L}`);
      near(r.min, TABLE.range[L - 1][0], `raid L${L} lowest pairing`);
      near(r.max, TABLE.range[L - 1][1], `raid L${L} highest pairing`);
    }
    for (const cls of [3, 2, 1]) {
      const f = finaleIndex(cls), [mean, men, plush, fantasy] = TABLE.finale[cls];
      near(f.mean, mean, `finale class ${cls}`);
      near(f.byFleet.men, men, `finale class ${cls} vs men`);
      near(f.byFleet.plush, plush, `finale class ${cls} vs plush`);
      near(f.byFleet.fantasy, fantasy, `finale class ${cls} vs fantasy`);
    }
    for (const cls of [3, 2]) {
      const ps = [];
      for (const kit of KITS) for (const fleet of finaleFleets(kit)) ps.push(dangerIndex(finaleFight(cls, fleet, kit), { hull: `${kit}${cls}`, tech: {} }));
      near(ps.reduce((a, b) => a + b, 0) / ps.length, TABLE.stock[cls], `finale in a stock class ${cls} hull (L${FINALE_LEVEL[cls - 1]})`);
    }
    assert.deepEqual(off, []);
  });
}
