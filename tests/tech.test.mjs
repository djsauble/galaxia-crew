// Tech data and the five main guns (10 §4, §5, 8.1 to 8.3, 10.4; 90 2.4, 4.6). Run: node tests/tech.test.mjs
// 10 11.3 items 8 and 15, and the guns part of item 7. The gun tests drive weapons.js directly (D32 allows it)
// on makeShip ships stripped of shields and armor, so each number checked here is a gun's.
import { test, assert } from './lib/harness.mjs';
import { createWorld } from '../src/sim/world.js';
import { makeShip } from '../src/sim/ships.js';
import { DT, K } from '../src/sim/core.js';
import { localToWorld, angDiff, lerp } from '../src/sim/util.js';
import { HULLS } from '../src/sim/hulldata.js';
import { TUNE, FACTION_IDS } from '../src/sim/data.js';
import {
  TECH, TECH_GRID, techMk, TECH_PRICE, CLASS_PRICE, ORDNANCE, techPrice, ordnanceCap, FOCUS_SHARE, COMBAT_LINES,
  LINES, techGate, techRefund,
} from '../src/sim/techdata.js';
import { fireGun, gunReach, gunLeadSpeed, updateShots, updateBubbles, beamRec, rayCircle } from '../src/sim/weapons.js';

const near = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), msg || `${a} != ${b}`);

// ---------------------------------------------------------------- fixtures

// A world with no bodies in the way (tests add their own) and an event log.
function world(seed = 7) {
  const w = createWorld(seed);
  w.bodies.length = 0;
  w.log = [];
  return w;
}

// A ship built by makeShip (90 4.4), then stripped of shields and armor at GUNS 2 so every number is the gun's.
function ship(w, o = {}) {
  const s = makeShip(w, {
    hull: o.hull || HULLS.rustbucket, type: o.type || (o.isPlayer ? 'player' : 'fighter'), isPlayer: !!o.isPlayer,
    team: o.team || 'E', faction: o.faction ?? null, x: o.x ?? 0, y: o.y ?? 0, a: o.a ?? 0, radius: o.radius, K: o.K,
    maxHp: o.hp ?? 5000, shCapBase: 0, armor: 0, dmgMul: o.dmgMul ?? 1,
    tech: { gun: o.gun ? { id: o.gun, mk: o.mk || 1 } : null, defense: o.defense || null },
  });
  s.maxHp = s.hp = o.hp ?? 5000;
  s.shCapBase = s.shCap = s.shFore = s.shAft = s.capFore = s.capAft = 0;
  s.armor = 0;
  s.power.guns = 2;
  s.energy = 100;
  s.ctl.aim = o.a ?? 0;
  s.ctl.fire = !!o.fire;
  if (s.isPlayer) w.player = s;
  return s;
}
const crew = (w, hullId, gun = 'plasma', mk = 1, o = {}) => ship(w, { hull: HULLS[hullId], isPlayer: true, team: 'P', gun, mk, fire: true, ...o });
// An AI gunner on a small one-barrel hull (or o.K barrels) with Mk I of its gun.
const aiShip = (w, gun = 'plasma', o = {}) => {
  const K = o.K || 1, mounts = [];
  for (let i = 0; i < K; i++) mounts.push([20, (i - (K - 1) / 2) * 10]);
  const stations = (o.stations || []).map((id) => ({ id, lx: 0, ly: 0 }));
  return ship(w, { hull: { id: 'fighter_men', cls: K > 1 ? 2 : 0, radius: 20, K, stations, gunMounts: mounts, fanMounts: null, gunMul: 1 }, team: 'E', gun, fire: true, ...o });
};
const dummy = (w, x, y, o = {}) => ship(w, { team: o.team || (w.player && w.player.team === 'E' ? 'P' : 'E'), x, y, radius: 20, ...o });

// One sim tick of the gun systems only: time, the beam pool, every shooter's gun, shots and bubbles.
function tick(w, shooters, n = 1) {
  for (let i = 0; i < n; i++) {
    w.t += DT;
    w.beams.n = 0;
    for (const s of shooters) fireGun(w, s, DT);
    updateShots(w, DT);
    updateBubbles(w, DT);
    for (const ev of w.events) w.log.push(ev);
    w.events.length = 0;
  }
}
const evs = (w, type, f = () => true) => w.log.filter((e) => e.type === type && f(e));
const lost = (s) => s.maxHp - s.hp;
const beams = (w) => w.beams.slice(0, w.beams.n);

// ---------------------------------------------------------------- TECH integrity (10 8.1, 90 2.4)

const IDS = ['plasma', 'disint', 'bubble', 'storm', 'scrap', 'singularity', 'swarm', 'dragonfire', 'kegs',
  'aegis', 'nanostitch', 'plate', 'smoke', 'blink', 'springy', 'ram', 'boosters'];

// 90 2.4: fixed / per mark / ai field names, binding.
const FIELDS = {
  plasma: ['dmg rate energy speed range vsShield vsHull pierce stationMul fanSpread fanDmg', '', 'speed'],
  disint: ['energy start vsShield vsHull pierce stationMul heatRate heatBonus heatDecay', 'dps range punch', 'tele errMul'],
  bubble: ['rate energy speed life r vsShield vsHull pierce stationMul drift', 'dmg bubDur soak troubleR', 'rate speed drift'],
  storm: ['rate energy range cone vsShield vsHull pierce stationMul kegR jamCone', 'dmg jumps falloff reach', 'rate cone tele'],
  scrap: ['rate energy pellets cone jitter speed speedJit vsShield vsHull pierce stationMul fullR minFrac kick swatR hotDps hotDur', 'dmg range hotR', 'rate pellets range'],
  singularity: ['cd ordnance energy speed fuseMin fuseMax fuseDefault proxR wellDur pull bendRate kegDrag swallowR vsShield vsHull pierce stationMul fullS edge stun', 'dmg wellR blastR horizonPer horizonCap', 'speed pull tele cdMul'],
  swarm: ['cd ordnance energy reach maxTargets launchGap spread spreadStep speed0 accel vmax turn life hitPad reacquireR findR think vsShield vsHull pierce stationMul', 'n dmg hugN hugT hugMul', 'vmax turn life n nFlagship tele cdMul'],
  dragonfire: ['cd ordnance energy dur half vsShield vsHull pierce stationMul burnDur igniteT', 'dps burnDps len wildR', 'tele dur len useR useCone cdMul'],
  kegs: ['cd ordnance energy r armIn trig fuse hitDelay full edge kick flung chainR chainDelay life vsShield vsHull pierce stationMul drag dropBack dropKeep', 'dmg blast max stickyR stickySpeed', 'every near rearCone max row'],
  aegis: ['cd regenMul', 'shieldMul dur surge', 'dur cd'],
  nanostitch: ['cd regenPause stationRegenMul stationDelay patchDur reviveInteg', 'regenPct heal doubleStitch', 'heal cd'],
  plate: ['cd dmgMul', 'hullMul armor dur spiked', 'dur cd'],
  smoke: ['cd cloudDur cloudDrift decoySpeed decoyLife jamR jamAfter', 'aimErrMul rocketTurnMul cloudR jam suckerPunch', 'cd'],
  blink: ['cd minDist step invuln blindRockets jam', 'warpMul dist charges', 'dist tele cd'],
  springy: ['cd stun flung kegPush rocketBlind assist bounce', 'turnMul r kick returnToSender', 'r kick tele cd'],
  ram: ['cd accel topAdd turnMul window cone base perSpeed relCap pierce stationMul keep knockBase knockMin knockMax flung', 'thrustMul dmgMul burst stun bullRush', 'tele teleFlagship accel burst breakT trigR trigCone cd'],
  boosters: ['cd accel topAdd puffEvery puffR puffLife puffDps trailBurnDur', 'vmaxMul dur trailBurn kickR kickCone kick', 'cd tele'],
};
const words = (s) => (s ? s.split(' ') : []);

test('TECH: the 17 items of the brief, the grid points at them, lines and factions agree', () => {
  assert.deepEqual(Object.keys(TECH).sort(), [...IDS].sort());
  assert.deepEqual(Object.keys(TECH_GRID), [...LINES]);
  for (const line of LINES) {
    assert.deepEqual(Object.keys(TECH_GRID[line]), [...FACTION_IDS]);
    for (const f of FACTION_IDS) {
      const e = TECH[TECH_GRID[line][f]];
      assert.equal(e.line, line, e.id);
      assert.equal(e.faction, f, e.id);
    }
  }
  assert.equal(TECH.plasma.line, 'gun');
  assert.equal(TECH.plasma.faction, null);
  for (const id of IDS) assert.equal(TECH[id].id, id);
});

test('TECH: every entry carries the 90 2.4 field names, the same keys on every mark, and finite numbers', () => {
  for (const id of IDS) {
    const e = TECH[id], [fixed, mk, ai] = FIELDS[id].map(words);
    for (const f of fixed) assert.ok(Number.isFinite(e[f]), `${id}.${f}`);
    assert.equal(e.mk.length, id === 'plasma' ? 1 : 3, id);
    for (const m of e.mk) {
      assert.deepEqual(Object.keys(m).sort(), [...mk].sort(), `${id} mark keys`);
      for (const f of mk) assert.ok(Number.isFinite(m[f]), `${id}.mk.${f}`);
    }
    assert.deepEqual(Object.keys(e.ai).sort(), [...ai].sort(), `${id}.ai keys`);
    for (const f of ai) assert.ok(Number.isFinite(e.ai[f]), `${id}.ai.${f}`);
  }
});

test('TECH: names, shorts, ordnance, gadgets and maneuvers of 10 8.1', () => {
  const NAMES = {
    plasma: ['Plasma Repeater', 'PLASMA'], disint: ['Disintegration Ray', 'RAY'], bubble: ['Bubble Blaster', 'BUBBLES'],
    storm: ['Stormcaller', 'STORM'], scrap: ['Scrap Cannon', 'SCRAP'], singularity: ['Singularity Torpedo', 'TORPEDO'],
    swarm: ['Cuddle Swarm', 'SWARM'], dragonfire: ['Dragonfire', 'DRAGONFIRE'], kegs: ['Powder Kegs', 'KEGS'],
    aegis: ['Aegis Lattice', 'AEGIS'], nanostitch: ['Nano-Stitch', 'STITCH'], plate: ['Dwarven Plate', 'PLATE'],
    smoke: ['Smoke & Mirrors', 'SMOKE'], blink: ['Blink Drive', 'BLINK'], springy: ['Springy Thrusters', 'SPRINGY'],
    ram: ['Ram Prow', 'RAM PROW'], boosters: ['Getaway Boosters', 'BOOSTERS'],
  };
  const VERBS = {
    aegis: ['gadget', 'overcharge', 'OVERCHARGE', 'OVERCHARGE'], nanostitch: ['gadget', 'patchup', 'PATCH-UP', 'PATCH-UP'],
    plate: ['gadget', 'brace', 'BRACE', 'BRACE'], smoke: ['gadget', 'smokescreen', 'SMOKESCREEN', 'SMOKE'],
    blink: ['maneuver', 'blink', 'BLINK', 'BLINK'], springy: ['maneuver', 'boing', 'BOING', 'BOING'],
    ram: ['maneuver', 'ramspeed', 'RAMMING SPEED', 'RAM SPEED'], boosters: ['maneuver', 'afterburn', 'AFTERBURN', 'AFTERBURN'],
  };
  const KIND = { plasma: 'bolt', disint: 'beam', bubble: 'bubble', storm: 'chain', scrap: 'pellets', singularity: 'torpedo', swarm: 'rockets', dragonfire: 'flame', kegs: 'kegs' };
  for (const id of IDS) {
    const e = TECH[id];
    assert.deepEqual([e.name, e.short], NAMES[id], id);
    assert.equal(e.kind, KIND[id] || e.line, id);
    assert.equal(e.usesOrdnance, ['singularity', 'swarm', 'kegs'].includes(id), id);
    assert.equal(e.perk === null, id === 'plasma', id);
    if (e.perk) assert.ok(e.perk.id && e.perk.name && e.perk.desc, id);
    const v = VERBS[id];
    assert.deepEqual(e.gadget, v && v[0] === 'gadget' ? { id: v[1], name: v[2], short: v[3] } : null, `${id} gadget`);
    assert.deepEqual(e.maneuver, v && v[0] === 'maneuver' ? { id: v[1], name: v[2], short: v[3] } : null, `${id} maneuver`);
  }
});

test('TECH: headline numbers per mark (10 4.1 table at GUNS 2, 4.8, 5.x) and marks climb', () => {
  const dps = (id, mk) => { const m = techMk(id, mk); return m.dmg * m.rate; };
  near(dps('plasma', 1), 24);
  near(dps('plasma', 1) * TECH.plasma.vsShield, 28.8);
  near(3 * TECH.plasma.dmg * TECH.plasma.fanDmg * TECH.plasma.rate, 36); // the fan, all three landing
  [[26, 15.6, 39], [31, 18.6, 46.5], [36, 21.6, 54]].forEach(([r, sh, hu], i) => {
    const m = techMk('disint', i + 1);
    near(m.dps, r); near(m.dps * m.vsShield, sh); near(m.dps * m.vsHull, hu);
  });
  [25, 30, 35].forEach((v, i) => near(dps('bubble', i + 1), v));
  [[22, 28.6, 17.6, 43], [26, 33.8, 20.8, 51], [31, 40.3, 24.8, 85]].forEach(([r, sh, hu, all], i) => {
    const m = techMk('storm', i + 1);
    near(dps('storm', i + 1), r); near(r * m.vsShield, sh); near(r * m.vsHull, hu);
    let pulse = 0, d = m.dmg;
    for (let j = 0; j <= m.jumps; j++) { pulse += d; d *= m.falloff; }
    near(pulse * m.rate, all, 0.01);
  });
  [[39, 35.1, 44.85], [46.8, 42.12, 53.82], [54.6, 49.14, 62.79]].forEach(([r, sh, hu], i) => {
    const m = techMk('scrap', i + 1), v = m.dmg * m.pellets * m.rate;
    near(v, r); near(v * m.vsShield, sh); near(v * m.vsHull, hu);
  });
  for (const id of IDS) {
    const mk = TECH[id].mk;
    if (mk.length < 3) continue;
    for (const f of Object.keys(mk[0])) {
      if (['jumps', 'max', 'charges', 'n', 'dur', 'cd'].includes(f)) assert.ok(mk[2][f] >= mk[0][f], `${id}.${f} never drops`);
    }
  }
  assert.ok(techMk('scrap', 3).hotR === 130 && techMk('disint', 3).punch === 0.6 && techMk('bubble', 3).troubleR === 120);
  assert.equal(techMk('storm', 3).jumps, 3);
  near(techMk('storm', 3).falloff, 0.75);
});

test('techMk: merged, frozen and precomputed; marks clamp; unknown ids give null; every table is frozen', () => {
  const m = techMk('bubble', 2);
  assert.equal(m, techMk('bubble', 2));
  assert.equal(m.id, 'bubble');
  assert.equal(m.dmg, 24);
  assert.equal(m.speed, 320);
  assert.equal(m.name, 'Bubble Blaster');
  assert.ok(Object.isFrozen(m));
  assert.equal(techMk('plasma', 3), techMk('plasma', 1));
  assert.equal(techMk('storm', 0).dmg, 11);
  assert.equal(techMk('storm', 9).dmg, 15.5);
  assert.equal(techMk('nope', 1), null);
  for (const t of [TECH, TECH_GRID, TECH_PRICE, CLASS_PRICE, ORDNANCE, FOCUS_SHARE, COMBAT_LINES, TECH.scrap, TECH.scrap.mk, TECH.scrap.mk[2], TECH.scrap.ai, TECH.scrap.card, TECH.aegis.gadget, TECH.aegis.perk]) {
    assert.ok(Object.isFrozen(t));
  }
  assert.throws(() => { TECH.scrap.mk[0].dmg = 99; }, TypeError);
});

// ---------------------------------------------------------------- prices and purchase rules (10 8.2, 8.3)

test('techPrice reproduces the 8.2 table for every class; Mk III totals; ordnance caps; focus shares', () => {
  const TABLE = {
    gun: [[140, 85, 140], [210, 130, 210], [280, 170, 280]],
    heavy: [[130, 80, 130], [195, 120, 195], [260, 160, 260]],
    defense: [[120, 70, 120], [180, 105, 180], [240, 140, 240]],
    drive: [[120, 70, 120], [180, 105, 180], [240, 140, 240]],
  };
  assert.equal(TUNE.techPriceMul, 1);
  for (const line of LINES) for (let cls = 1; cls <= 3; cls++) for (let mk = 1; mk <= 3; mk++) {
    assert.equal(techPrice(line, mk, cls), TABLE[line][cls - 1][mk - 1], `${line} Mk ${mk} class ${cls}`);
  }
  const total = (cls) => LINES.reduce((a, line) => a + [1, 2, 3].reduce((b, mk) => b + techPrice(line, mk, cls), 0), 0);
  assert.deepEqual([total(1), total(2), total(3)], [1325, 1990, 2650]);
  assert.equal(techPrice('gun', 1, 1) + techPrice('gun', 2, 1) + techPrice('gun', 3, 1), 365);
  assert.deepEqual([ordnanceCap(1), ordnanceCap(2), ordnanceCap(3)], [8, 12, 16]);
  assert.deepEqual({ ...FOCUS_SHARE }, { aft: 0.2, even: 0.5, fore: 0.8 });
  assert.equal(FOCUS_SHARE, TUNE.focusShare, 'the HUD and the sim read one focus table');
  const r = TECH.ram;
  assert.deepEqual([r.base, r.perSpeed, r.relCap, r.pierce], [TUNE.ramBase, TUNE.ramPerSpeed, TUNE.ramRelCap, TUNE.ramPierce], 'TUNE owns the ram numbers (10 §13)');
  assert.deepEqual([...CLASS_PRICE], [1, 1.5, 2]);
});

test('purchase rules: line exclusivity, reputation gates, order, yard worlds, max, refunds (10 8.3, 40 5.6)', () => {
  const none = { gun: null, heavy: null, defense: null, drive: null };
  const lab = [1, 2, 3], yard = [1];
  // reputation: Mk I needs NEUTRAL, Mk II FRIENDLY, Mk III ALLIED
  assert.deepEqual(techGate(none, 'gun', 'plush', 'WARY', lab), { state: 'locked-rep', mk: 1 });
  assert.deepEqual(techGate(none, 'gun', 'plush', 'HOSTILE', lab), { state: 'locked-rep', mk: 1 });
  assert.deepEqual(techGate(none, 'gun', 'plush', 'NEUTRAL', lab), { state: 'buy', mk: 1 });
  const mk1 = { ...none, gun: { id: 'bubble', mk: 1, paid: 140 } };
  assert.deepEqual(techGate(mk1, 'gun', 'plush', 'NEUTRAL', lab), { state: 'locked-rep', mk: 2 });
  assert.deepEqual(techGate(mk1, 'gun', 'plush', 'FRIENDLY', lab), { state: 'buy', mk: 2 });
  const mk2 = { ...none, gun: { id: 'bubble', mk: 2, paid: 225 } };
  assert.deepEqual(techGate(mk2, 'gun', 'plush', 'FRIENDLY', lab), { state: 'locked-rep', mk: 3 });
  assert.deepEqual(techGate(mk2, 'gun', 'plush', 'ALLIED', lab), { state: 'buy', mk: 3 });
  assert.deepEqual(techGate({ ...none, gun: { id: 'bubble', mk: 3 } }, 'gun', 'plush', 'ALLIED', lab), { state: 'max', mk: 0 });
  // exclusivity: the line holds another faction's item, whatever the tier
  for (const f of ['men', 'fantasy', 'pirates']) assert.equal(techGate(mk1, 'gun', f, 'ALLIED', lab).state, 'locked-line', f);
  assert.equal(techGate(mk1, 'heavy', 'men', 'NEUTRAL', lab).state, 'buy'); // other lines stay free
  // a yard world fits Mk I only
  assert.deepEqual(techGate(none, 'drive', 'fantasy', 'FRIENDLY', yard), { state: 'buy', mk: 1 });
  assert.deepEqual(techGate({ ...none, drive: { id: 'ram', mk: 1 } }, 'drive', 'fantasy', 'ALLIED', yard), { state: 'locked-yard', mk: 2 });
  // WARY beats every other reason (40 5.6 order)
  assert.equal(techGate(mk1, 'gun', 'men', 'WARY', lab).state, 'locked-rep');
  // refunds: half (or 80% at the Great Reforge), floored; free items give nothing
  assert.equal(techRefund({ id: 'bubble', mk: 2, paid: 225 }, 0.5), 112);
  assert.equal(techRefund({ id: 'bubble', mk: 2, paid: 225 }, 0.8), 180);
  assert.equal(techRefund({ id: 'boosters', mk: 1, paid: 0 }, 0.5), 0);
  assert.equal(techRefund(null, 0.5), 0);
});

test('purchase rules: fitting takes effect at once and keeps the hull fraction (10 8.3 rule 7)', async () => {
  const { freshWorld } = await import('./lib/worlds.mjs');
  const { refreshStats } = await import('../src/sim/ships.js');
  const w = freshWorld('adventurers', 5);
  const p = w.player;
  p.hp = p.maxHp * 0.5;
  const base = p.maxHp;
  p.tech.defense = { id: 'plate', mk: 1 };
  refreshStats(p);
  assert.equal(p.maxHp, Math.round(HULLS[p.hullId].hp * TECH.plate.mk[0].hullMul));
  assert.ok(p.maxHp > base);
  near(p.hp / p.maxHp, 0.5, 1e-3);
  p.tech.gun = { id: 'storm', mk: 1 };
  refreshStats(p);
  assert.equal(gunReach(p), TECH.storm.range);
});

// ---------------------------------------------------------------- text limits (10 11.3 item 15, 70 3.11, 9.1)

test('text limits: shop lines 125, card lines 40 ending Mk III with the perk, perk lines, short names', () => {
  for (const id of IDS) {
    const e = TECH[id];
    assert.ok(e.desc.length > 20 && e.desc.length <= 125, `${id} desc ${e.desc.length}`);
    assert.equal(e.card.length, id === 'plasma' ? 1 : 3, id);
    for (const c of e.card) assert.ok(c.length > 5 && c.length <= 40, `${id} card "${c}" ${c.length}`);
    if (e.perk) {
      assert.ok(e.card[2].endsWith(e.perk.name.toUpperCase()), `${id}: Mk III card ends with ${e.perk.name}`);
      assert.ok(e.perk.desc.length <= 125, `${id} perk ${e.perk.desc.length}`);
    }
    assert.ok(e.name.length <= 20 && e.short.length <= 12 && e.short === e.short.toUpperCase(), id);
    for (const v of [e.gadget, e.maneuver]) if (v) assert.ok(v.short.length <= 12 && v.name.length <= 14, id);
    for (const t of [e.desc, ...e.card, e.perk ? e.perk.desc : '']) assert.ok(!/[–—]/.test(t), `${id}: no long dashes`);
  }
});

test('COMBAT_LINES: every line within 64 (one role) or 120 (all), valid roles, tones and verbs, the keys others use', () => {
  const ROLES = ['helm', 'weapons', 'eng', 'all'], TONES = ['info', 'warn', 'good'];
  const VERBS = ['hail', 'thrust', 'brake', 'maneuver', 'warp', 'fire', 'heavy', 'sub', 'power', 'repair', 'focusFore', 'focusAft', 'gadget', 'cell', 'crew'];
  for (const [key, l] of Object.entries(COMBAT_LINES)) {
    assert.ok(ROLES.includes(l.role) && TONES.includes(l.tone), key);
    assert.ok(l.verb === null || VERBS.includes(l.verb), `${key} verb`);
    const text = l.text.replace(/\{name\}/g, 'W'.repeat(24)); // a name at its longest
    assert.ok(text.length <= (l.role === 'all' ? 120 : 64), `${key}: ${text.length}`);
    assert.ok(!/\{(?!name\})/.test(l.text), `${key}: only the {name} token`);
  }
  const need = ['onFire', 'bubbledMan', 'bubbledNoMan', 'stunned', 'jammed', 'cellBurned', 'cellSaved', 'cellNone', 'reactorPower',
    'reactorFocus', 'ramWarn', 'denied.gun.offline', 'denied.heavy.offline', 'denied.heavy.cooldown', 'denied.heavy.energy',
    'denied.heavy.ordnance', 'denied.gadget.offline', 'denied.gadget.cooldown', 'denied.maneuver.offline',
    'denied.maneuver.cooldown', 'denied.maneuver.blocked'];
  for (const k of need) assert.ok(COMBAT_LINES[k], k);
  for (const id of IDS) {
    const v = TECH[id].gadget || TECH[id].maneuver;
    if (!v) continue;
    assert.equal(COMBAT_LINES[`shout.${v.id}`].text, `${v.name}!`, v.id);
    if (TECH[id].gadget) assert.ok(COMBAT_LINES[`gadget.${v.id}`].text.startsWith(`${v.name}!`) && COMBAT_LINES[`gadget.${v.id}`].role === 'eng', v.id);
  }
  assert.equal(COMBAT_LINES.onFire.verb, 'repair');
  assert.equal(COMBAT_LINES.bubbledMan.verb, 'maneuver');
});

// ---------------------------------------------------------------- plasma and the class barrel rule (10 4.1, 4.3)

test('plasma: 4 bolts a second per barrel at 3 energy, 950 u/s for 950 u; the crew\'s damage scales with GUNS', () => {
  const w = world(), p = crew(w, 'rustbucket');
  tick(w, [p], 60);
  const shots = evs(w, 'shot');
  assert.equal(shots.length, 4);
  assert.ok(shots.every((e) => e.wid === 'plasma' && e.mk === 1 && e.barrel === 0 && e.player && e.ship === p));
  near(p.energy, 100 - 4 * 3);
  const b = w.shots[w.shots.length - 1];
  near(Math.hypot(b.vx, b.vy), 950);
  near(b.dmg, 6 * (0.7 + 0.15 * 2) * HULLS.rustbucket.gunMul);
  assert.equal(b.kind, 'bolt');
  assert.equal(b.team, 'P');
  assert.ok(Object.isFrozen(b.src) && b.src.srcTeam === 'P' && b.src.fromPlayer === true && b.src.spar === false);
  p.ctl.fire = false;
  tick(w, [p], 61);
  assert.equal(w.shots.length, 0, 'every bolt is gone after its 1 s of life');
  p.power.guns = 4;
  p.ctl.fire = true;
  tick(w, [p], 1);
  near(w.shots[0].dmg, 6 * 1.3 * HULLS.rustbucket.gunMul);
});

test('barrels: class 2 fires twice as often round-robin at half the energy; class 3 four times; gunMul on damage', () => {
  for (const [hull, k] of [['men2', 2], ['men3', 4]]) {
    const w = world(), p = crew(w, hull);
    assert.equal(K(p), k);
    tick(w, [p], 60);
    const shots = evs(w, 'shot');
    assert.equal(shots.length, 4 * k, hull);
    assert.deepEqual(shots.slice(0, 2 * k).map((e) => e.barrel), [...Array(2 * k)].map((_, i) => i % k), hull);
    near(p.energy, 100 - 4 * k * (3 / k), 1e-9, hull); // the pool drains at the same rate on every hull
    near(w.shots[0].dmg, 6 * HULLS[hull].gunMul, 1e-9, hull);
    const h = HULLS[hull], first = w.shots.find((b) => b.barrel === 1), m = localToWorld(p, h.gunMounts[1][0], h.gunMounts[1][1], {});
    assert.ok(Math.hypot(first.mx - m.x, first.my - m.y) < 1e-6, `${hull}: shot leaves its mount`);
  }
});

test('barrels converge on the aim line at the target\'s distance (crew: from the mounts\' centre, AI: from its centre) or at reach', () => {
  for (const hull of ['men3', 'plush3', 'pirates3', 'plush2']) {
    const w = world(), e = ship(w, { hull: HULLS[hull], team: 'E', gun: 'plasma', fire: true }), fighter = ship(w, { team: 'P', x: 260, radius: 20 });
    e.ctl.targetId = fighter.id;
    tick(w, [e], 30);
    e.ctl.fire = false;
    tick(w, [e], 30);
    near(lost(fighter), evs(w, 'shot').length * 6 * TUNE.aiDmgMul, 1e-9, `AI ${hull}: every bolt lands`);
    // the crew's aim assist measures from the mounts' centre (crew.js), and every barrel converges on that line
    const w2 = world(), p = crew(w2, hull), f2 = dummy(w2, 260, 0, { radius: 20 });
    const gm = p.hull.gunMounts, c = localToWorld(p, gm.reduce((a, m) => a + m[0], 0) / gm.length, gm.reduce((a, m) => a + m[1], 0) / gm.length, {});
    p.ctl.targetId = f2.id;
    p.ctl.aim = Math.atan2(f2.y - c.y, f2.x - c.x);
    tick(w2, [p], 30);
    p.ctl.fire = false;
    tick(w2, [p], 30);
    near(lost(f2), evs(w2, 'shot').length * 6 * HULLS[hull].gunMul, 1e-9, `crew ${hull}: every bolt lands`);
  }
  const w = world(), e = ship(w, { hull: HULLS.men3, team: 'E', gun: 'plasma', fire: true });
  tick(w, [e], 15);
  assert.equal(w.shots.length, 4);
  for (const b of w.shots) near(b.my + Math.tan(Math.atan2(b.vy, b.vx)) * (950 - b.mx), 0, 1e-6, 'they meet on the aim line at 950 u');
});

test('class 2 plasma keeps 8 shots a second although its period is 7.5 ticks', () => {
  const w = world(), p = crew(w, 'pirates2');
  for (let i = 0; i < 600; i++) { p.energy = 100; tick(w, [p], 1); }
  assert.equal(evs(w, 'shot').length, 80);
});

test('Tri-Cannon fan: each plasma shot is three half-damage bolts, one from each muzzle, at -0.085, 0, +0.085', () => {
  const w = world(), p = crew(w, 'tricannon', 'plasma', 1, { a: 0.7 });
  p.ctl.aim = 0.3;
  tick(w, [p], 1);
  assert.equal(evs(w, 'shot').length, 1);
  assert.equal(evs(w, 'shot')[0].barrel, 1);
  assert.equal(w.shots.length, 3);
  const fan = HULLS.tricannon.fanMounts;
  for (const b of w.shots) {
    const m = localToWorld(p, fan[b.barrel][0], fan[b.barrel][1], {});
    assert.ok(Math.hypot(b.mx - m.x, b.my - m.y) < 1e-6, 'from its own muzzle');
    near(angDiff(0.3, Math.atan2(b.vy, b.vx)), (b.barrel - 1) * 0.085, 1e-9);
    near(b.dmg, 3);
  }
  assert.deepEqual(w.shots.map((b) => b.barrel).sort(), [0, 1, 2]);
  near(p.energy, 97);
  tick(w, [p], 59);
  assert.equal(evs(w, 'shot').length, 4);
});

test('Tri-Cannon with a grid gun: shots leave the nose, port and starboard muzzles in turn at one-barrel rate', () => {
  for (const gun of ['bubble', 'storm', 'scrap']) {
    const w = world(), p = crew(w, 'tricannon', gun);
    tick(w, [p], 180);
    const bs = evs(w, 'shot').map((e) => e.barrel);
    assert.deepEqual(bs, [1, 0, 2, 1, 0, 2].slice(0, bs.length), gun);
    const t = TECH[gun];
    assert.equal(bs.length, Math.ceil(3 * t.rate), gun);
  }
});

test('the AI\'s plasma: 684 u/s for 950 u, damage x aiDmgMul x dmgMul, no gunMul, no energy', () => {
  const w = world(), e = aiShip(w, 'plasma', { dmgMul: 1.3, K: 2 });
  tick(w, [e], 60);
  assert.equal(evs(w, 'shot').length, 8);
  const b = w.shots[0];
  near(Math.hypot(b.vx, b.vy), 684);
  near(b.flown + b.life * 684, 950, 1e-9);
  near(b.dmg, 6 * TUNE.aiDmgMul * 1.3);
  assert.equal(b.player, false);
  assert.equal(e.energy, 100, 'AI ships never spend gun energy');
});

test('a bolt hits the first ship it can affect: allies are passed, the crew\'s bolts stop on neutrals, planets stop all', () => {
  const w = world(), p = crew(w, 'rustbucket');
  const ally = ship(w, { team: 'P', x: 150, y: 0, radius: 20 }), foe = dummy(w, 400, 0);
  tick(w, [p], 1);
  p.ctl.fire = false;
  tick(w, [p], 40);
  assert.equal(lost(ally), 0);
  near(lost(foe), 6 * TECH.plasma.vsHull);
  // the AI's bolts pass through a neutral; the crew's stop on it
  const w2 = world(), e = aiShip(w2, 'plasma'), neutral = ship(w2, { team: 'N', x: 150, radius: 20 }), victim = ship(w2, { team: 'P', x: 400, radius: 20 });
  tick(w2, [e], 1);
  e.ctl.fire = false;
  tick(w2, [e], 50);
  assert.equal(lost(neutral), 0);
  assert.ok(lost(victim) > 0);
  const w3 = world(), q = crew(w3, 'rustbucket'), n3 = ship(w3, { team: 'N', x: 150, radius: 20, hp: 1e6 }), behind = dummy(w3, 400, 0);
  tick(w3, [q], 1);
  q.ctl.fire = false;
  tick(w3, [q], 40);
  assert.equal(lost(behind), 0);
  assert.equal(w3.shots.length, 0);
  assert.ok(n3.grudge > 0 || n3.hp < n3.maxHp || n3.warned, 'the stray shot reached the neutral');
  // a planet in the way: spark, gone
  const w4 = world(), r = crew(w4, 'rustbucket'), far = dummy(w4, 600, 0);
  w4.bodies.push({ id: 'p', kind: 'planet', x: 300, y: 0, radius: 60 });
  tick(w4, [r], 1);
  r.ctl.fire = false;
  tick(w4, [r], 60);
  assert.equal(lost(far), 0);
  assert.equal(evs(w4, 'spark').length, 1);
  assert.ok(Math.abs(evs(w4, 'spark')[0].x - 240) < 20);
});

// ---------------------------------------------------------------- the gun's shared rules (10 4.1, 10.4)

test('no fire while stunned or with the guns station offline (denied event and one line); no energy, no shot', () => {
  const w = world(), p = crew(w, 'rustbucket', 'plasma');
  p.stunT = 1;
  tick(w, [p], 30);
  assert.equal(evs(w, 'shot').length, 0);
  assert.ok(evs(w, 'denied').every((e) => e.what === 'gun' && e.reason === 'stunned'));
  assert.equal(evs(w, 'msg').length, 0, 'stunned is silent');
  p.stunT = 0;
  p.stations.find((s) => s.id === 'guns').offline = true;
  tick(w, [p], 300);
  assert.equal(evs(w, 'shot').length, 0);
  const d = evs(w, 'denied', (e) => e.reason === 'offline');
  assert.ok(d.length >= 2 && d.length <= 10, `${d.length} denied events in 5 s`);
  assert.ok(d.every((e) => e.what === 'gun' && e.player === true));
  const lines = evs(w, 'msg');
  assert.equal(lines.length, 2, 'the line at most once per 4 s');
  assert.equal(lines[0].text, COMBAT_LINES['denied.gun.offline'].text);
  assert.equal(lines[0].role, 'weapons');
  p.stations.find((s) => s.id === 'guns').offline = false;
  p.energy = 2;
  tick(w, [p], 10);
  assert.equal(evs(w, 'shot').length, 0);
  p.energy = 3;
  tick(w, [p], 1);
  assert.equal(evs(w, 'shot').length, 1);
  // AI ships never emit denied
  const e = aiShip(w, 'plasma', { stations: ['guns'] });
  e.stations[0].offline = true;
  const n = evs(w, 'denied').length;
  tick(w, [e], 60);
  assert.equal(evs(w, 'denied').length, n);
});

test('gun.on is true only on a tick the gun discharges; lastLoudT marks it; cooldown ticks without fireGun', () => {
  const w = world(), p = crew(w, 'rustbucket');
  tick(w, [p], 1);
  assert.equal(p.gun.on, true);
  near(p.lastLoudT, w.t);
  tick(w, [p], 1);
  assert.equal(p.gun.on, false);
  p.ctl.fire = false;
  tick(w, [p], 30);
  assert.ok(p.gun.cd <= 1e-6, 'ready again while not firing');
  p.ctl.fire = true;
  tick(w, [p], 1);
  assert.equal(evs(w, 'shot').length, 2);
});

test('gunReach and gunLeadSpeed by gun, for the crew and for the AI (20 5.2 windows)', () => {
  const w = world();
  const R = { plasma: [950, 950], disint: [620, 620], bubble: [704, 572], storm: [520, 520], scrap: [380, 300] };
  const S = { plasma: [950, 684], disint: [Infinity, Infinity], bubble: [320, 260], storm: [Infinity, Infinity], scrap: [780, 780] };
  for (const gun of Object.keys(R)) {
    const p = crew(w, 'rustbucket', gun), e = aiShip(w, gun);
    near(gunReach(p), R[gun][0], 1e-9, gun);
    near(gunReach(e), R[gun][1], 1e-9, gun);
    assert.equal(gunLeadSpeed(p), S[gun][0], gun);
    assert.equal(gunLeadSpeed(e), S[gun][1], gun);
  }
  assert.equal(gunReach(crew(w, 'rustbucket', 'disint', 3)), 700);
  assert.equal(gunReach(crew(w, 'rustbucket', 'scrap', 2)), 400);
  const bare = crew(w, 'rustbucket');
  bare.tech.gun = null;
  assert.equal(gunReach(bare), 950, 'an empty gun line is stock plasma');
});

test('list caps: shots never pass 400 and bubbles never pass 48; a full list costs nothing', () => {
  const w = world(), gunners = [];
  for (let i = 0; i < 40; i++) gunners.push(crew(w, 'men3', 'scrap', 1, { y: i * 200 }));
  tick(w, gunners, 120);
  assert.ok(w.shots.length <= 400 && w.shots.length > 300);
  const w2 = world(), bubblers = [];
  for (let i = 0; i < 20; i++) bubblers.push(crew(w2, 'men3', 'bubble', 1, { y: i * 200 }));
  let most = 0;
  for (let i = 0; i < 120; i++) { tick(w2, bubblers, 1); most = Math.max(most, w2.bubbles.length); }
  assert.equal(most, 48);
  const before = bubblers.map((s) => s.energy);
  tick(w2, bubblers, 1);
  assert.ok(w2.bubbles.length <= 48);
  assert.ok(bubblers.some((s, i) => s.energy === before[i] && s.gun.cd <= 1e-6), 'a skipped bubble spends no energy');
});

// ---------------------------------------------------------------- disint (10 4.4)

test('disint: heat builds on one ship in 2 s, damage x (1 + 0.5 heat), 24 energy a second, one beam record per mount', () => {
  const w = world(), p = crew(w, 'men2', 'disint'), foe = dummy(w, 300, 0);
  let expect = 0;
  for (let i = 0; i <= 120; i++) {
    tick(w, [p], 1);
    const heat = Math.min(1, i * 0.5 * DT);
    near(p.gun.heat, heat, 1e-9);
    expect += 26 * 2 * HULLS.men2.gunMul * (1 + 0.5 * heat) * DT * TECH.disint.vsHull;
    const bs = beams(w);
    assert.equal(bs.length, 2);
    for (const r of bs) {
      assert.equal(r.seg, 0); assert.equal(r.wid, 'disint'); assert.equal(r.hit, true); assert.equal(r.owner, p.id);
      near(r.x2, 300 - foe.radius, 1e-6); near(r.heat, heat, 1e-9);
    }
    assert.deepEqual(bs.map((r) => r.barrel), [0, 1]);
  }
  near(lost(foe), expect, 1e-9);
  near(p.energy, 100 - 24 * 121 * DT, 1e-9);
  near(p.gun.heat, 1, 1e-9);
  assert.equal(evs(w, 'shot').length, 1);
  assert.equal(evs(w, 'shot')[0].on, true);
  p.ctl.fire = false;
  tick(w, [p], 1);
  assert.equal(evs(w, 'shot').length, 2);
  assert.equal(evs(w, 'shot')[1].on, false);
  assert.equal(w.beams.n, 0);
  near(p.gun.heat, 1 - 2 * DT, 1e-9);
  tick(w, [p], 60);
  assert.equal(p.gun.heat, 0);
});

test('disint: a held ray sends one hit or shield event per target per 0.1 s with the summed amount (10 0.2)', () => {
  const w = world(), p = crew(w, 'men2', 'disint'), foe = dummy(w, 300, 0);
  tick(w, [p], 60);
  const hits = evs(w, 'hit', (e) => e.ship === foe);
  assert.ok(hits.length >= 9 && hits.length <= 11, `${hits.length} hit events in 1 s`);
  near(hits.reduce((a, e) => a + e.dmg, 0) + (foe.evHit || 0), lost(foe), 1e-9, 'every point is sent or pending');
  foe.x = 5000;
  const sh = dummy(w, 300, 0);
  sh.shCap = sh.capFore = sh.capAft = sh.shFore = sh.shAft = 1000;
  tick(w, [p], 60);
  const shields = evs(w, 'shield', (e) => e.ship === sh);
  assert.ok(shields.length >= 9 && shields.length <= 11, `${shields.length} shield events in 1 s`);
  near(shields.reduce((a, e) => a + e.amount, 0) + (sh.evSh || 0), 2000 - sh.shFore - sh.shAft, 1e-9);
});

test('disint: heat restarts on a new ship and falls on nothing; needs 6 energy to switch on; AI rays never heat', () => {
  const w = world(), p = crew(w, 'rustbucket', 'disint'), a = dummy(w, 300, 0);
  tick(w, [p], 60);
  assert.ok(p.gun.heat > 0.45);
  a.x = 300; a.y = 400; // swing off target
  tick(w, [p], 10);
  near(p.gun.heat, Math.max(0, 0.5 - 0.5 * DT - 10 * 2 * DT), 1e-6);
  const b = dummy(w, 250, 0);
  tick(w, [p], 1);
  assert.equal(p.gun.heatId, b.id);
  assert.equal(p.gun.heat, 0);
  const w2 = world(), q = crew(w2, 'rustbucket', 'disint');
  q.energy = 5.9;
  tick(w2, [q], 5);
  assert.equal(w2.beams.n, 0);
  assert.equal(evs(w2, 'shot').length, 0);
  q.energy = 6.5;
  tick(w2, [q], 1);
  assert.equal(w2.beams.n, 1);
  const w3 = world(), e = aiShip(w3, 'disint', { K: 2, dmgMul: 1.2 }), crewShip = ship(w3, { team: 'P', x: 300, radius: 26 });
  tick(w3, [e], 120);
  assert.equal(e.gun.heat, 0);
  near(lost(crewShip), 26 * 2 * TUNE.aiDmgMul * 1.2 * 2 * TECH.disint.vsHull, 1e-9);
});

test('disint on the Tri-Cannon: one ray from the nose, drawn as three beams meeting at the end point', () => {
  const w = world(), p = crew(w, 'tricannon', 'disint'), foe = dummy(w, 300, 0);
  tick(w, [p], 30);
  const bs = beams(w);
  assert.equal(bs.length, 3);
  assert.deepEqual(bs.map((r) => r.barrel), [0, 1, 2]);
  for (const r of bs) { near(r.x2, bs[0].x2); near(r.y2, bs[0].y2); }
  near(bs[0].x2, 300 - foe.radius, 1e-6);
  assert.ok(bs.every((r) => r.hit));
  const fan = HULLS.tricannon.fanMounts;
  bs.forEach((r, i) => { const m = localToWorld(p, fan[i][0], fan[i][1], {}); near(r.x1, m.x, 1e-9); near(r.y1, m.y, 1e-9); });
  assert.ok(lost(foe) > 0);
});

test('disint Mk III Punch-Through: the next ship in line takes 60% and gets its own beam segment; planets block rays', () => {
  const w = world(), p = crew(w, 'rustbucket', 'disint', 3), a = dummy(w, 250, 0), b = dummy(w, 450, 0), c = dummy(w, 600, 0);
  tick(w, [p], 30);
  near(lost(b), lost(a) * 0.6, 1e-9);
  assert.equal(lost(c), 0);
  const bs = beams(w);
  assert.equal(bs.length, 2);
  assert.equal(bs[1].seg, 1);
  near(bs[1].x1, 250 + a.radius, 0.2);
  near(bs[1].x2, 450 - b.radius, 0.2);
  const w2 = world(), q = crew(w2, 'rustbucket', 'disint', 1), behind = dummy(w2, 500, 0);
  w2.bodies.push({ id: 'p', kind: 'planet', x: 300, y: 0, radius: 50 });
  tick(w2, [q], 30);
  assert.equal(lost(behind), 0);
  near(beams(w2)[0].x2, 250, 0.1);
  assert.equal(beams(w2)[0].hit, false);
});

// ---------------------------------------------------------------- bubble (10 4.5)

test('bubble: 1.25 a second, 9 energy, 320 u/s, 2.2 s of life, soak 18, pops with "expire"', () => {
  const w = world(), p = crew(w, 'rustbucket', 'bubble');
  tick(w, [p], 120);
  assert.equal(evs(w, 'shot').length, 3);
  near(p.energy, 100 - 27, 1e-9);
  const b = w.bubbles[0];
  near(Math.hypot(b.vx, b.vy), 320);
  assert.ok(b.soak === 18 && b.soakMax === 18 && b.mk === 1 && b.player && b.team === 'P' && Number.isInteger(b.id));
  near(b.dmg, 20 * HULLS.rustbucket.gunMul);
  p.ctl.fire = false;
  tick(w, [p], 140);
  assert.equal(w.bubbles.length, 0);
  assert.equal(evs(w, 'bubblePop', (e) => e.why === 'expire').length, 3);
});

test('bubble: a hit does its pop damage, bubbles the ship (even through shields) and pops with "hit"', () => {
  const w = world(), p = crew(w, 'rustbucket', 'bubble'), foe = dummy(w, 300, 0);
  tick(w, [p], 1);
  p.ctl.fire = false;
  tick(w, [p], 60);
  near(lost(foe), 20);
  assert.ok(foe.bubN > 0, 'bubbled');
  assert.equal(evs(w, 'bubblePop', (e) => e.why === 'hit').length, 1);
  assert.equal(w.bubbles.length, 0);
});

test('bubble: drifts toward the lock at most 0.9 rad/s and turns a near miss into a hit; AI bubbles do not drift', () => {
  const w = world(), p = crew(w, 'rustbucket', 'bubble'), foe = dummy(w, 400, 90);
  p.ctl.targetId = foe.id;
  tick(w, [p], 1);
  p.ctl.fire = false;
  const b = w.bubbles[0];
  assert.equal(b.lockId, foe.id);
  let a0 = Math.atan2(b.vy, b.vx);
  for (let i = 0; i < 30 && w.bubbles.length; i++) {
    tick(w, [p], 1);
    const a1 = Math.atan2(b.vy, b.vx);
    assert.ok(Math.abs(angDiff(a0, a1)) <= 0.9 * DT + 1e-9);
    a0 = a1;
  }
  tick(w, [p], 120);
  assert.ok(lost(foe) > 0, 'the drift made it land');
  const w2 = world(), e = aiShip(w2, 'bubble'), crewShip = ship(w2, { team: 'P', x: 400, y: 90, radius: 20 });
  e.ctl.targetId = crewShip.id;
  tick(w2, [e], 1);
  e.ctl.fire = false;
  assert.equal(w2.bubbles[0].lockId, null);
  near(Math.hypot(w2.bubbles[0].vx, w2.bubbles[0].vy), 260);
  tick(w2, [e], 150);
  assert.equal(lost(crewShip), 0);
  const w3 = world(), e3 = aiShip(w3, 'bubble');
  tick(w3, [e3], 600);
  assert.equal(evs(w3, 'shot').length, Math.ceil(10 * 0.625));
});

test('bubble soak: hostile bolts are swallowed (18 soak = three plasma bolts) and the bubble pops with "soak"', () => {
  const w = world(), p = crew(w, 'rustbucket', 'bubble', 1, { x: 0 });
  const e = aiShip(w, 'plasma', { x: 700, a: Math.PI, dmgMul: 6 / (6 * TUNE.aiDmgMul) }); // 6 damage a bolt
  tick(w, [p], 1);
  p.ctl.fire = false;
  const b = w.bubbles[0];
  tick(w, [e], 31); // three bolts
  e.ctl.fire = false;
  tick(w, [e], 70);
  const soaks = evs(w, 'bubbleSoak');
  assert.equal(soaks.length, 3);
  assert.equal(evs(w, 'bubblePop', (ev) => ev.why === 'soak').length, 1);
  assert.ok(!w.bubbles.includes(b));
  assert.ok(b.soak <= 0);
  assert.equal(lost(p), 0, 'the three bolts never reached the crew');
});

test('Bubble Trouble (Mk III): the pop bubbles every other enemy within 120 u; Mk I does not', () => {
  for (const mk of [1, 3]) {
    const w = world(), p = crew(w, 'rustbucket', 'bubble', mk), a = dummy(w, 300, 0), b = dummy(w, 320, 100), c = dummy(w, 300, 300);
    tick(w, [p], 1);
    p.ctl.fire = false;
    tick(w, [p], 60);
    assert.ok(a.bubN > 0, `Mk ${mk}: target`);
    assert.equal(b.bubN > 0, mk === 3, `Mk ${mk}: neighbour`);
    assert.equal(c.bubN, 0, `Mk ${mk}: far away`);
    assert.equal(lost(b), 0);
  }
});

test('bubbles pop on the sun and planets ("body")', () => {
  const w = world(), p = crew(w, 'rustbucket', 'bubble');
  w.bodies.push({ id: 'p', kind: 'planet', x: 300, y: 0, radius: 60 });
  tick(w, [p], 1);
  p.ctl.fire = false;
  tick(w, [p], 60);
  assert.equal(evs(w, 'bubblePop', (e) => e.why === 'body').length, 1);
});

// ---------------------------------------------------------------- storm (10 4.6)

test('storm: a pulse hits the best target then jumps twice with x0.6 falloff; one chain event with every point', () => {
  const w = world(), p = crew(w, 'rustbucket', 'storm');
  const a = dummy(w, 300, 0), b = dummy(w, 480, 40), c = dummy(w, 660, 0), d = dummy(w, 840, 0);
  tick(w, [p], 1);
  const mul = HULLS.rustbucket.gunMul * TECH.storm.vsHull;
  near(lost(a), 11 * mul);
  near(lost(b), 11 * 0.6 * mul);
  near(lost(c), 11 * 0.36 * mul);
  assert.equal(lost(d), 0, 'Mk I jumps twice');
  const ch = evs(w, 'chain')[0];
  assert.equal(ch.n, 3);
  assert.equal(ch.pts.length, 8);
  assert.deepEqual(ch.pts.slice(2), [300, 0, 480, 40, 660, 0]);
  assert.equal(evs(w, 'shot').length, 1);
  near(p.energy, 95);
  tick(w, [p], 59);
  assert.equal(evs(w, 'chain').length, 2, 'two pulses a second');
});

test('storm Mk III (Forked): three jumps at x0.75; jumps only reach 280 u surface to surface', () => {
  const w = world(), p = crew(w, 'rustbucket', 'storm', 3);
  const y = HULLS.rustbucket.gunMounts[0][1]; // on the aim line: equal angles, the nearest goes first
  const a = dummy(w, 300, y), b = dummy(w, 500, y), c = dummy(w, 700, y), d = dummy(w, 900, y), far = dummy(w, 1300, y);
  tick(w, [p], 1);
  const mul = HULLS.rustbucket.gunMul * TECH.storm.vsHull;
  [a, b, c, d].forEach((s, i) => near(lost(s), 15.5 * 0.75 ** i * mul));
  assert.equal(lost(far), 0);
  assert.equal(evs(w, 'chain')[0].n, 4);
});

test('storm: prefers the locked ship in the cone, else the smallest angle; reaches 520 u to the surface', () => {
  const w = world(), p = crew(w, 'rustbucket', 'storm');
  const ahead = dummy(w, 400, 0), side = dummy(w, 300, 75);
  p.ctl.targetId = side.id;
  tick(w, [p], 1);
  assert.deepEqual(evs(w, 'chain')[0].pts.slice(2, 4), [300, 75]);
  p.ctl.targetId = null;
  ahead.x = 2000; side.x = 2000; // out of jump reach of each other
  const near1 = dummy(w, 500, 0), edge = dummy(w, 300, 220);
  tick(w, [p], 30);
  assert.deepEqual(evs(w, 'chain')[1].pts.slice(2, 4), [500, 0]);
  assert.equal(lost(edge), 0);
  const w2 = world(), q = crew(w2, 'rustbucket', 'storm'), out = dummy(w2, 545, 0); // muzzle + 520 + radius short of it
  const m = localToWorld(q, q.hull.gunMounts[0][0], q.hull.gunMounts[0][1], {});
  out.x = m.x + 520 + 20 + 5;
  tick(w2, [q], 1);
  const fizz = evs(w2, 'chain')[0];
  assert.equal(fizz.n, 0);
  near(fizz.pts[2], m.x + 520, 1e-9);
  out.x = m.x + 520 + 20 - 5;
  tick(w2, [q], 30);
  assert.equal(evs(w2, 'chain')[1].n, 1);
  near(q.energy, 90, 1e-9, 'a fizzle still costs energy');
});

test('storm: a jammed crew snaps in 0.12 rad, a jammed AI cannot snap, a planet grounds the bolt, smoke hides ships', () => {
  const w = world(), p = crew(w, 'rustbucket', 'storm'), off = dummy(w, 300, 60); // about 0.2 rad off the aim line
  p.jamT = 2;
  tick(w, [p], 1);
  assert.equal(evs(w, 'chain')[0].n, 0);
  p.jamT = 0;
  tick(w, [p], 30);
  assert.equal(evs(w, 'chain')[1].n, 1);
  const w2 = world(), e = aiShip(w2, 'storm'), crewShip = ship(w2, { team: 'P', x: 300, radius: 26 });
  e.jamT = 2;
  tick(w2, [e], 60);
  assert.equal(lost(crewShip), 0);
  assert.ok(evs(w2, 'chain').every((c) => c.n === 0));
  e.jamT = 0;
  tick(w2, [e], 60);
  assert.ok(lost(crewShip) > 0);
  const w3 = world(), q = crew(w3, 'rustbucket', 'storm'), hid = dummy(w3, 400, 0);
  w3.bodies.push({ id: 'p', kind: 'planet', x: 200, y: 0, radius: 40 });
  tick(w3, [q], 1);
  assert.equal(lost(hid), 0);
  assert.equal(evs(w3, 'chain')[0].n, 0);
  w3.bodies.length = 0;
  w3.clouds.push({ x: 400, y: 0, vx: 0, vy: 0, r: 200, t: 0, dur: 6, owner: null, team: 'E', player: false, jam: 5 });
  tick(w3, [q], 30);
  assert.equal(lost(hid), 0, 'a ship in its own team\'s smoke cannot be targeted');
});

test('storm: the AI pulses once a second per barrel in a 0.25 rad cone, and links jump to the crew\'s allies', () => {
  const w = world(), e = aiShip(w, 'storm', { K: 2 }), crewShip = ship(w, { team: 'P', x: 300, radius: 26 }), wing = ship(w, { team: 'P', x: 420, y: 60, radius: 20 });
  tick(w, [e], 60);
  assert.equal(evs(w, 'chain').length, 2);
  near(lost(crewShip), 2 * 11 * TUNE.aiDmgMul * TECH.storm.vsHull);
  near(lost(wing), 2 * 11 * 0.6 * TUNE.aiDmgMul * TECH.storm.vsHull);
  const w2 = world(), e2 = aiShip(w2, 'storm'), side = ship(w2, { team: 'P', x: 300, y: 110, radius: 20 }); // about 0.36 rad
  tick(w2, [e2], 60);
  assert.equal(lost(side), 0);
});

test('storm: AI links jump the Mk I 240 u surface to surface, not the 520 u firing range', () => {
  const w = world(), e = aiShip(w, 'storm'), first = ship(w, { team: 'P', x: 300, radius: 26 });
  const ally = ship(w, { team: 'P', x: 300, y: 26 + 20 + 244, radius: 20 }); // 244 u from the first target's surface
  tick(w, [e], 60);
  assert.ok(lost(first) > 0);
  assert.equal(lost(ally), 0, 'out of jump reach');
  assert.ok(evs(w, 'chain').every((c) => c.n === 1));
  ally.y = 26 + 20 + 236;
  tick(w, [e], 60);
  assert.ok(lost(ally) > 0, 'inside jump reach');
});

// ---------------------------------------------------------------- scrap (10 4.7)

test('scrap: six pellets across +-0.20 rad at 780 u/s +-8%, one blast a second, 13 energy; the AI fires five at 0.8/s', () => {
  const w = world(), p = crew(w, 'rustbucket', 'scrap');
  p.ctl.aim = 1;
  tick(w, [p], 1);
  assert.equal(w.shots.length, 6);
  const angs = w.shots.map((b) => angDiff(1, Math.atan2(b.vy, b.vx))).sort((a, b) => a - b);
  angs.forEach((a, i) => assert.ok(Math.abs(a - (-0.2 + (0.4 * (i + 0.5)) / 6)) <= 0.02 + 1e-9, `pellet ${i}`));
  for (const b of w.shots) {
    const sp = Math.hypot(b.vx, b.vy);
    assert.ok(sp >= 780 * 0.92 - 1e-9 && sp <= 780 * 1.08 + 1e-9);
    near((b.life + DT) * sp, 380, 1e-9);
    near(b.flown, sp * DT, 1e-9);
    near(Math.hypot(b.x - b.mx, b.y - b.my), b.flown, 1e-9);
    assert.ok(b.kind === 'pellet' && b.hot === 0 && b.barrel === 0);
  }
  near(p.energy, 87);
  tick(w, [p], 119);
  assert.equal(evs(w, 'shot').length, 2);
  const w2 = world(), e = aiShip(w2, 'scrap');
  tick(w2, [e], 1);
  assert.equal(w2.shots.length, 5);
  tick(w2, [e], 599);
  assert.equal(evs(w2, 'shot').length, 8);
});

// A pellet flying straight at a target from the left; its damage is the table value x the falloff at the hit.
function pellet(w, from, mk = 1, o = {}) {
  const b = {
    x: from, y: 0, vx: 780, vy: 0, life: 2, dmg: o.dmg ?? 6.5, wid: 'scrap', mk, kind: 'pellet', flown: o.flown ?? 0, mx: from, my: 0,
    hot: o.hot ?? 0, sub: null, src: Object.freeze({ srcTeam: o.team || 'P', fromPlayer: (o.team || 'P') === 'P', spar: false }),
    team: o.team || 'P', player: (o.team || 'P') === 'P', faction: null, barrel: 0,
  };
  w.shots.push(b);
  return b;
}

test('scrap falloff: full damage to 130 u flown, then down to 35% at the pellet\'s range', () => {
  for (const [flown, frac] of [[0, 1], [100, 1], [130, 1], [255, lerp(1, 0.35, 0.5)], [380, 0.35]]) {
    const w = world(), t = dummy(w, 0, 0, { radius: 50 });
    pellet(w, -100, 1, { flown: flown - 55 }); // the hit circle (0.9 x 50) is 55 u ahead
    tick(w, [], 10);
    near(lost(t), 6.5 * frac * TECH.scrap.vsHull, 1e-6, `${flown} u`);
  }
});

test('scrap: a pellet nudges what it hits (6 u/s, halved for an AI pellet on the crew) and swats rockets as it flies on', () => {
  const w = world(), t = dummy(w, 100, 0, { radius: 26 });
  pellet(w, 0);
  tick(w, [], 10);
  near(t.vx, 6, 1e-9);
  const w2 = world(), c = ship(w2, { isPlayer: true, team: 'P', x: 100, radius: 26 });
  pellet(w2, 0, 1, { team: 'E' });
  tick(w2, [], 10);
  near(c.vx, 3, 1e-9);
  const w3 = world(), rocket = { id: 99, x: 100, y: 25, a: 0, speed: 0, vmax: 0, turn: 0, life: 5, dmg: 1, mk: 1, target: null, sub: null, decoy: null, blind: 0, think: 1, idx: 0, volley: 1, src: Object.freeze({ srcTeam: 'E', fromPlayer: false, spar: false }), team: 'E', player: false };
  w3.rockets.push(rocket);
  const pel = pellet(w3, 0);
  tick(w3, [], 10);
  assert.ok(w3.shots.includes(pel), 'the pellet flies on');
  assert.ok(evs(w3, 'rocketPop').length === 1 || !w3.rockets.includes(rocket), 'the rocket is swatted');
  const w4 = world();
  w4.rockets.push({ ...rocket, y: 15 });
  const bolt = { ...pellet(w4, 0), kind: 'bolt', wid: 'plasma' };
  w4.shots[0] = bolt;
  tick(w4, [], 10);
  assert.equal(w4.shots.length, 0, 'a bolt is used up on the rocket');
});

test('Hot Scrap (Mk III): pellets that hit within 130 u of the muzzle set the target burning; farther ones do not', () => {
  const w = world(), p = crew(w, 'rustbucket', 'scrap', 3);
  tick(w, [p], 1);
  const hot = w.shots[0].hot;
  near(hot, 4 * 1 * (0.7 + 0.15 * 2), 1e-9, 'burn dps fixed at firing, no gunMul');
  const wa = world(), a = dummy(wa, 100, 0, { radius: 26 });
  pellet(wa, 0, 3, { hot });
  tick(wa, [], 10);
  assert.ok(a.burnT > 0, 'burning');
  const wb = world(), b = dummy(wb, 100, 0, { radius: 26 });
  pellet(wb, 0, 3, { hot, flown: 100 });
  tick(wb, [], 10);
  assert.equal(b.burnT, 0);
  const wc = world(), c = dummy(wc, 100, 0, { radius: 26 });
  pellet(wc, 0, 1);
  tick(wc, [], 10);
  assert.equal(c.burnT, 0, 'Mk I pellets are never hot');
});

// ---------------------------------------------------------------- hooks into heavies (90 4.7) and the pool

test('a bolt sets off a keg or mine it touches and is used up; a ray strikes kegs along it', () => {
  const w = world(), p = crew(w, 'rustbucket');
  const keg = { id: 50, x: 200, y: 0, vx: 0, vy: 0, born: 0, armed: true, armIn: 0, fuseT: 0, blowT: null, chain: 0, mk: 1, owner: null, src: Object.freeze({ srcTeam: 'X', fromPlayer: false, spar: false }), team: 'X', player: false, r: 16, trig: 110, trigCentre: true, fuse: 0.7, hitDelay: 0.15, blast: 150, dmg: 24, full: 0, edge: 0.5, kick: 0, chainR: 150, chainDelay: 0.15, life: Infinity, vsShield: 1, vsHull: 1, pierce: 0, stationMul: 1.2, why: 'mine', sticky: false, stickyR: 0, stickySpeed: 0, anchor: null, ox: 0, oy: 0, missionId: 'm', stage: 0, mine: true };
  w.kegs.push(keg);
  const behind = dummy(w, 400, 0);
  tick(w, [p], 1);
  p.ctl.fire = false;
  tick(w, [p], 30);
  assert.equal(lost(behind), 0);
  assert.equal(w.shots.length, 0);
  assert.ok(keg.blowT != null || !w.kegs.includes(keg), 'struck');
});

test('a hostile well swallows a bolt flying into it', () => {
  const w = world(), e = aiShip(w, 'plasma'), crewShip = ship(w, { team: 'P', x: 800, radius: 26 });
  w.wells.push({ id: 60, x: 400, y: 0, r: 360, blast: 180, t: 0, dur: 2.5, pull: 300, dmg: 110, eaten: 0, mk: 1, owner: crewShip.id, src: Object.freeze({ srcTeam: 'P', fromPlayer: true, spar: false }), team: 'P', player: true });
  tick(w, [e], 1);
  e.ctl.fire = false;
  tick(w, [e], 90);
  assert.equal(lost(crewShip), 0);
  assert.equal(w.shots.length, 0);
});

test('beamRec reuses pooled records; rayCircle measures to the near edge', () => {
  const w = world();
  w.beams.n = 0;
  const a = beamRec(w), b = beamRec(w);
  assert.notEqual(a, b);
  assert.equal(w.beams.n, 2);
  w.beams.n = 0;
  assert.equal(beamRec(w), a);
  assert.equal(beamRec(w), b);
  assert.equal(w.beams.length, 2);
  near(rayCircle(0, 0, 1, 0, 100, 0, 10), 90);
  assert.equal(rayCircle(0, 0, 1, 0, 100, 30, 10), null);
  assert.equal(rayCircle(0, 0, 1, 0, -100, 0, 10), null);
  assert.equal(rayCircle(0, 0, 1, 0, 5, 0, 10), 0);
});

test('the guns are deterministic for a seed', () => {
  const run = () => {
    const w = world(11), p = crew(w, 'men2', 'scrap'), e = aiShip(w, 'storm', { x: 300, a: Math.PI, K: 2 });
    p.ctl.aim = 0.05;
    dummy(w, 250, 20);
    tick(w, [p, e], 240);
    return JSON.stringify([w.shots.map((b) => [b.x, b.y, b.dmg]), p.hp, e.hp, w.log.length]);
  };
  assert.equal(run(), run());
});

// ---------------------------------------------------------------- through the one sim step (game.simStep)

test('the crew\'s Tri-Cannon holding fire through simStep: bolts from all three muzzles, a grid gun in turn', async () => {
  const { freshWorld, runSteps, eventsOf } = await import('./lib/worlds.mjs');
  const { blankControls } = await import('../src/sim/crew.js');
  const w = freshWorld('adventurers', 3);
  w.c.encT = 1e9;
  const c = blankControls();
  c.weapons.fire = true;
  runSteps(w, DT, c);
  assert.deepEqual(w.shots.filter((b) => b.player).map((b) => b.barrel).sort(), [0, 1, 2]);
  w.player.tech.gun = { id: 'scrap', mk: 1 };
  runSteps(w, 3.5, c);
  const bs = eventsOf(w, 'shot').filter((e) => e.player && e.wid === 'scrap').map((e) => e.barrel);
  assert.deepEqual(bs.slice(0, 3), [1, 0, 2], 'grid gun from every muzzle in turn');
});

test('Sucker Punch (smoke Mk III) adds 25% to the crew gun only inside a cloud the crew made itself (10 5.5)', () => {
  const dmgIn = (cloudOwner, mk = 3) => {
    const w = world();
    const p = crew(w, 'rustbucket', 'plasma', 1, { defense: { id: 'smoke', mk } });
    if (cloudOwner) w.clouds.push({ x: p.x, y: p.y, r: 300, t: 0, dur: 10, team: 'P', owner: cloudOwner === 'own' ? p.id : 9999, player: cloudOwner === 'own' });
    tick(w, [p], 1);
    return w.shots[0].dmg;
  };
  const base = dmgIn(null);
  near(dmgIn('own'), base * (1 + techMk('smoke', 3).suckerPunch));
  near(dmgIn('ally'), base, 1e-9, 'an ally\'s cloud of the same team gives no Sucker Punch');
  near(dmgIn('own', 2), base, 1e-9, 'Mk II has no Sucker Punch');
});
