// The class ladder (20 1.6 E: a stock class N+1 hull beats a fully Mk III class N hull, measured on the hull and
// its guns only), the danger index rules of 20 8.4 as D42 left them, and the helping hand (30 1.9: a notch of ease
// never makes a ship hit harder, last longer or come with more friends). D42: the measured sweeps decide balance;
// 20 8.4's analytic P cannot see the crew's shield regen, so rule 1 stays on P (the raw tables start low), rule 2 is
// checked on the reach- and regen-aware dangerModel (tests/balance.mjs), and rule 3 prints both models per hull
// class as a diagnostic beside `npm run balance`, which is what holds the finale to its band.
// Run: node tests/ladder.test.mjs
// One-off check at gate 2 (D34): node tests/ladder.test.mjs --calibrate reproduces 20 8.4's P tables within 0.05
// with the formula as 20 8.4 wrote it (dangerIndexV1) and the tables it was written for (MT.scrap all 1).
import { test, assert } from './lib/harness.mjs';
import { rangeWorld, target, QUIET } from './lib/worlds.mjs';
import { simStep, DT } from '../src/sim/game.js';
import { damageShip } from '../src/sim/damage.js';
import { setFocus } from '../src/sim/crew.js';
import { spawnShip } from '../src/sim/enemies.js';
import { makeBot, botControls } from '../src/sim/bots.js';
import { HULLS } from '../src/sim/hulldata.js';
import { techMk } from '../src/sim/techdata.js';
import { MT, MISSIONS, SQUADS } from '../src/sim/missiondata.js';
import { LEVEL, THREAT } from '../src/sim/fleetdata.js';
import { lvl } from '../src/sim/util.js';
import { KITS, FINALE_LEVEL, raidIndex, finaleIndex, finaleFleets, finaleFight, dangerIndexV1, dangerModel } from './balance.mjs';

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

// The hull class that flies a level's raid (20 8.2): 1 to 5 class 1, 6 and 7 class 2, 8 class 3.
const clsOf = (L) => (L <= 5 ? 1 : L <= 7 ? 2 : 3);

// As flown (MT.scrap on the raid's damage), on dangerModel: every ordinary level stays well under the final its
// hull class flies (D42; the measured sweep reads the finales near v1's at about twice their raids' index).
test('danger index rule 2: nothing ordinary is tougher than the final (dangerModel, as flown, at most 0.75 x its class\'s finale)', () => {
  const fin = { 1: finaleIndex(1, dangerModel).mean, 2: finaleIndex(2, dangerModel).mean, 3: finaleIndex(3, dangerModel).mean };
  const lines = [];
  for (let L = 1; L <= 8; L++) {
    const d = raidIndex(L, true, dangerModel).mean, f = fin[clsOf(L)];
    lines.push(`L${L} ${d.toFixed(2)}/${f.toFixed(2)}`);
    assert.ok(Number.isFinite(d) && d <= 0.75 * f, `raid L${L} as flown ${d.toFixed(3)} vs the class ${clsOf(L)} finale ${f.toFixed(3)}`);
  }
  console.log(`      raid as flown / its class's finale: ${lines.join(', ')}`);
});

// Diagnostic (D42): both models of the finale core per hull class, printed beside the measured sweep; finite only.
test('danger index rule 3 (diagnostic): the finale core per hull class on 20 8.4\'s P and on dangerModel', () => {
  const lines = [];
  for (const cls of [1, 2, 3]) {
    const P = finaleIndex(cls).mean, d = finaleIndex(cls, dangerModel).mean;
    assert.ok(Number.isFinite(P) && Number.isFinite(d) && P > 0 && d > 0, `finale class ${cls}: P ${P}, dangerModel ${d}`);
    lines.push(`class ${cls} P ${P.toFixed(2)} model ${d.toFixed(2)}`);
  }
  console.log(`      ${lines.join(' | ')}`);
});

// ---------------------------------------------------------------- the helping hand (30 1.9)

// Each notch of ease spawns a mission's ships one effective level lower. That must never make one of them hit
// harder, nor bring more of them: the level ladder times MT.scrap climbs with the level, and so does each hostile
// spawn's own damage (its dmgMul × LEVEL.dmg × MT.scrap, or × MT.finaleClass in a finale) and its size (the threat
// of its squad row, or its count). A spawn written as level-gated variants (minL / maxL) is compared across its
// variants, so a variant swap cannot hide a step down.
const isFoe = (o, ally) => (!ally && (o.squad || o.ship || o.types || o.struct) && o.team !== 'P' && o.team !== 'N') || !!o.sentry;
const GATES = new Set(['minL', 'maxL', 'dmgMul', 'hpMul', 'shieldMul', 'say', 'squad', 'n']);
const slotOf = (sp) => JSON.stringify(Object.keys(sp).sort().filter((k) => !GATES.has(k)).map((k) => [k, sp[k]]));
function foeSpecs(v, path, out, ally = false) {
  if (Array.isArray(v)) { v.forEach((x) => foeSpecs(x, path, out, ally)); return out; }
  if (!v || typeof v !== 'object') return out;
  const al = ally || v.type === 'allies';
  if (isFoe(v, al)) out.push({ sp: v, slot: `${path}|${slotOf(v)}` });
  for (const [k, x] of Object.entries(v)) if (k !== 'say' && x && typeof x === 'object') foeSpecs(x, `${path}.${k}`, out, al);
  return out;
}
const okAt = (sp, L) => (sp.minL == null || L >= sp.minL) && (sp.maxL == null || L <= sp.maxL);
const specMul = (sp, k = 'dmgMul') => (typeof sp[k] === 'string' ? MT[sp[k]] : sp[k] ?? 1);
const rowThreat = (types) => types.reduce((a, t) => a + (THREAT[t] || 1), 0);
// The size of a spawn at effective level L: its squad row's threat ([shape, delta]: row L + delta), or its count.
function specSize(sp, L) {
  const sq = sp.squad;
  if (Array.isArray(sq) && SQUADS[sq[0]]) { const k = Math.min(8, L + (sq[1] | 0)); return k <= 0 ? 0 : rowThreat(SQUADS[sq[0]][k - 1]); }
  if (Array.isArray(sq)) return rowThreat(sq);
  if (Array.isArray(sp.n) && sp.n.length === 8) return lvl(sp.n, L);
  return Number.isFinite(sp.n) ? sp.n : 1;
}

test('helping hand: one notch of ease never makes a hostile spawn hit harder, last longer or bring more (30 1.9)', () => {
  const bad = [];
  for (let L = 2; L <= 8; L++) {
    const lo = lvl(LEVEL.dmg, L - 1) * lvl(MT.scrap, L - 1), hi = lvl(LEVEL.dmg, L) * lvl(MT.scrap, L);
    if (lo > hi + 1e-9) bad.push(`LEVEL.dmg × MT.scrap: L${L - 1} ${lo.toFixed(3)} > L${L} ${hi.toFixed(3)}`);
  }
  for (const T of Object.values(MISSIONS)) {
    const k = (L) => lvl(LEVEL.dmg, L) * (T.finale ? 1 : lvl(MT.scrap, L));
    const slots = {};
    T.stages.forEach((st, i) => { for (const f of foeSpecs([st.spawn, st.respawn, st.comps], `${i}`, [])) (slots[f.slot] = slots[f.slot] || []).push(f.sp); });
    for (const [slot, specs] of Object.entries(slots)) {
      for (const sp of specs) assert.ok(Number.isFinite(specMul(sp)) && specMul(sp) > 0, `${T.id}: dmgMul ${JSON.stringify(sp.dmgMul)}`);
      const at = (L) => Math.max(0, ...specs.filter((sp) => okAt(sp, L)).map((sp) => specMul(sp) * k(L)));
      const size = (L) => Math.max(0, ...specs.filter((sp) => okAt(sp, L)).map((sp) => specSize(sp, L)));
      // hull and shields grow with LEVEL.hp (spawnShip); a spec's own hpMul / shieldMul ride on top
      const tough = (L, key) => Math.max(0, ...specs.filter((sp) => okAt(sp, L)).map((sp) => specMul(sp, key) * lvl(LEVEL.hp, L)));
      for (let L = 2; L <= 8; L++) {
        const a = at(L - 1), b = at(L);
        if (a > 0 && b > 0 && a > b + 1e-9) bad.push(`${T.id} ${slot.slice(0, 60)}: damage L${L - 1} ${a.toFixed(2)} > L${L} ${b.toFixed(2)}`);
        if (b > 0 && size(L - 1) > size(L)) bad.push(`${T.id} ${slot.slice(0, 60)}: size L${L - 1} ${size(L - 1)} > L${L} ${size(L)}`);
        for (const key of ['hpMul', 'shieldMul']) {
          const h0 = tough(L - 1, key), h1 = tough(L, key);
          if (h0 > 0 && h1 > 0 && h0 > h1 + 1e-9) bad.push(`${T.id} ${slot.slice(0, 60)}: ${key} x LEVEL.hp L${L - 1} ${h0.toFixed(2)} > L${L} ${h1.toFixed(2)}`);
        }
      }
    }
  }
  assert.deepEqual(bad, []);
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
      const r = raidIndex(L, false, dangerIndexV1);
      near(r.mean, TABLE.raid[L - 1], `raid L${L}`);
      near(r.min, TABLE.range[L - 1][0], `raid L${L} lowest pairing`);
      near(r.max, TABLE.range[L - 1][1], `raid L${L} highest pairing`);
    }
    for (const cls of [3, 2, 1]) {
      const f = finaleIndex(cls, dangerIndexV1), [mean, men, plush, fantasy] = TABLE.finale[cls];
      near(f.mean, mean, `finale class ${cls}`);
      near(f.byFleet.men, men, `finale class ${cls} vs men`);
      near(f.byFleet.plush, plush, `finale class ${cls} vs plush`);
      near(f.byFleet.fantasy, fantasy, `finale class ${cls} vs fantasy`);
    }
    for (const cls of [3, 2]) {
      const ps = [];
      for (const kit of KITS) for (const fleet of finaleFleets(kit)) ps.push(dangerIndexV1(finaleFight(cls, fleet, kit), { hull: `${kit}${cls}`, tech: {} }));
      near(ps.reduce((a, b) => a + b, 0) / ps.length, TABLE.stock[cls], `finale in a stock class ${cls} hull (L${FINALE_LEVEL[cls - 1]})`);
    }
    assert.deepEqual(off, []);
  });
}
