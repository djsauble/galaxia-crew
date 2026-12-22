// The item matrix (10 11.3 item 7, 50 13.2 item 12 headless half): each of the 17 items on each of the 10 player
// hulls, used by the crew for 10 s against a dummy: no throw, the item's events fire, every number stays finite,
// no world list goes over its cap, and the Tri-Cannon fires a grid gun from all three muzzles. The AI half (an
// AI frigate firing at each hull) covers the main guns only until enemy tech lands. Then the bot crew (10 11.2,
// 20 9.1 and 9.2): its struct, power presets and focus, and each heavy, gadget and maneuver trigger.
// Run: node tests/items.test.mjs
import { test, assert } from './lib/harness.mjs';
import { rangeWorld, target, QUIET } from './lib/worlds.mjs';
import { simStep, DT } from '../src/sim/game.js';
import { blankControls } from '../src/sim/crew.js';
import { spawnShip } from '../src/sim/enemies.js';
import { damageShip, applyStatus } from '../src/sim/damage.js';
import { addMine } from '../src/sim/heavies.js';
import { angDiff } from '../src/sim/util.js';
import { makeBot, botControls, SKILLS } from '../src/sim/bots.js';
import { HULLS } from '../src/sim/hulldata.js';
import { TECH } from '../src/sim/techdata.js';

const HULL_IDS = ['tricannon', 'rustbucket', 'men2', 'plush2', 'fantasy2', 'pirates2', 'men3', 'plush3', 'fantasy3', 'pirates3'];
const ITEMS = ['plasma', 'disint', 'bubble', 'storm', 'scrap', 'singularity', 'swarm', 'dragonfire', 'kegs',
  'aegis', 'nanostitch', 'plate', 'smoke', 'blink', 'springy', 'ram', 'boosters'];

// What each item must show in 10 s (10 10.1 to 10.3). Guns also have to land on the dummy.
const EXPECT = {
  plasma: ['shot'], disint: ['shot'], bubble: ['shot', 'bubblePop'], storm: ['shot', 'chain'], scrap: ['shot'],
  singularity: ['heavy', 'wellOpen', 'implode'], swarm: ['heavy', 'rocketPop'], dragonfire: ['heavy', 'flameOn', 'flameOff'],
  kegs: ['heavy', 'kegDrop', 'kegArm'],
  aegis: ['gadget', 'gadgetEnd'], nanostitch: ['gadget', 'gadgetEnd'], plate: ['gadget', 'gadgetEnd'], smoke: ['gadget', 'smoke', 'gadgetEnd'],
  blink: ['maneuver'], springy: ['maneuver'], ram: ['maneuver', 'maneuverEnd'], boosters: ['maneuver', 'trailLit', 'maneuverEnd'],
};
const GADGET = { aegis: 'overcharge', nanostitch: 'patchup', plate: 'brace', smoke: 'smokescreen' };
const MANEUVER = { blink: 'blink', springy: 'boing', ram: 'ramspeed', boosters: 'afterburn' };

// List caps (10 0.5); kegs and mines are counted apart.
const CAPS = { shots: 400, bubbles: 48, rockets: 64, torps: 4, wells: 4, flames: 8, puffs: 96, clouds: 6, decoys: 6 };
function overCap(w) {
  for (const k in CAPS) if (w[k].length > CAPS[k]) return `${k} ${w[k].length} > ${CAPS[k]}`;
  let kegs = 0, mines = 0;
  for (const e of w.kegs) if (e.mine) mines++; else kegs++;
  if (kegs > 32) return `kegs ${kegs} > 32`;
  if (mines > 48) return `mines ${mines} > 48`;
  return null;
}

const FIELDS = ['x', 'y', 'vx', 'vy', 'a', 'hp', 'shFore', 'shAft', 'energy'];
function notFinite(w) {
  for (const s of w.ships) for (const f of FIELDS) if (s[f] != null && !Number.isFinite(s[f])) return `ship ${s.id} ${s.type} ${f} = ${s[f]}`;
  for (const k of ['shots', 'bubbles', 'rockets', 'torps', 'wells', 'kegs', 'flames', 'puffs', 'clouds', 'decoys']) {
    for (const e of w[k]) if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) return `${k} entry at ${e.x}, ${e.y}`;
  }
  for (let i = 0; i < w.beams.n; i++) { const b = w.beams[i]; if (![b.x1, b.y1, b.x2, b.y2].every(Number.isFinite)) return 'beam end not finite'; }
  return null;
}

// The crew's ship with one item at mark mk, a sturdy dummy 260 u ahead (kegs: astern), and 10 s of the crew using
// it: fire held for a gun, the heavy, gadget or maneuver pressed whenever it is ready.
function crewRun(hullId, id, mk, seed) {
  const t = TECH[id];
  const w = rangeWorld(seed, hullId, { [t.line]: { id, mk } });
  const s = w.player;
  const astern = id === 'kegs';
  const dx = astern ? -200 : 260;
  const dum = target(w, QUIET.x + dx, QUIET.y, { model: 'men2', radius: 36, maxHp: 400, shCapBase: 200, armor: 0.05, a: astern ? 0 : Math.PI, flags: { floor: 0.25 } });
  const seen = {}, barrels = new Set();
  let landed = false, problem = null;
  for (let i = 0; i < 600 && !problem; i++) {
    const c = blankControls();
    c.eng.smart = true;
    const a = Math.atan2(dum.y - s.y, dum.x - s.x);
    c.weapons.ax = Math.cos(a); c.weapons.ay = Math.sin(a);
    if (t.line === 'gun') c.weapons.fire = true;
    if (t.line === 'heavy' && s.heavy.cd <= 0 && i % 15 === 0) c.weapons.heavy = true;
    if (t.line === 'defense' && s.gadget.charge >= s.gadget.cooldown && i % 15 === 0) c.eng.gadget = true;
    if (t.line === 'drive' && s.maneuver.charge >= s.maneuver.cooldown && i % 15 === 0) c.helm.maneuver = true;
    simStep(w, c, DT);
    for (const ev of w.events) {
      if (ev.ship === dum && (ev.type === 'shield' || ev.type === 'hit')) landed = true;
      const mine = ev.ship === s || ev.rammer === s || ev.player === true;
      if (!mine) continue;
      if (ev.type === 'gadget' && ev.id !== GADGET[id]) continue;
      if (ev.type === 'maneuver' && ev.id !== MANEUVER[id]) continue;
      seen[ev.type] = (seen[ev.type] || 0) + 1;
      if (ev.type === 'shot' && ev.ship === s) barrels.add(ev.barrel);
    }
    w.events.length = 0;
    w.dialog = null;
    for (const b of w.shots) if (b.player) barrels.add(b.barrel);
    for (let j = 0; j < w.beams.n; j++) if (w.beams[j].player) barrels.add(w.beams[j].barrel);
    problem = overCap(w) || (i % 10 === 0 ? notFinite(w) : null);
    dum.x = QUIET.x + dx; dum.y = QUIET.y; dum.vx = 0; dum.vy = 0; // held still (pushes, wells, boing)
  }
  return { seen, barrels, landed, problem: problem || notFinite(w) };
}

for (const id of ITEMS) {
  test(`items, crew: ${TECH[id] ? TECH[id].name : id} on all ten hulls`, () => {
    const bad = [];
    HULL_IDS.forEach((hullId, k) => {
      const mk = id === 'plasma' ? 1 : (k % 3) + 1; // every mark on at least three hulls
      let r;
      try { r = crewRun(hullId, id, mk, 11 + k); } catch (e) { bad.push(`${hullId} Mk ${mk}: threw ${e.stack.split('\n').slice(0, 3).join(' | ')}`); return; }
      const missing = EXPECT[id].filter((ev) => !r.seen[ev]);
      if (missing.length) bad.push(`${hullId} Mk ${mk}: no ${missing.join(', ')}`);
      if (TECH[id].line === 'gun' && !r.landed) bad.push(`${hullId} Mk ${mk}: never landed on the dummy`);
      if (r.problem) bad.push(`${hullId} Mk ${mk}: ${r.problem}`);
      if (hullId === 'tricannon' && TECH[id].line === 'gun') {
        for (const b of [0, 1, 2]) if (!r.barrels.has(b)) bad.push(`tricannon Mk ${mk}: muzzle ${b} never fired (saw ${[...r.barrels].join(', ')})`);
      }
    });
    assert.deepEqual(bad, []);
  });
}

// ---------------------------------------------------------------- the AI half: main guns only for now

// Faction and level whose frigate carries each gun (20 4.1: plasma below level 3, the faction gun from 3).
const AI_GUN = { plasma: ['men', 1], disint: ['men', 3], bubble: ['plush', 3], storm: ['fantasy', 3], scrap: ['pirates', 3] };

for (const gun of Object.keys(AI_GUN)) {
  test(`items, AI: a frigate with ${TECH[gun].name} fires at all ten hulls`, () => {
    const [faction, level] = AI_GUN[gun], bad = [];
    HULL_IDS.forEach((hullId, k) => {
      const w = rangeWorld(31 + k, hullId);
      const s = w.player;
      s.floor = 0.2; // the target ship stays in the fight
      const d = gun === 'scrap' ? 240 : 380;
      const f = spawnShip(w, 'frigate', faction, 'E', QUIET.x + d, QUIET.y, level, { mode: 'hunt', a: Math.PI });
      if (!f.tech.gun || f.tech.gun.id !== gun) { bad.push(`${hullId}: the level ${level} ${faction} frigate carries ${f.tech.gun && f.tech.gun.id}`); return; }
      let shots = 0, landed = false, problem = null;
      try {
        for (let i = 0; i < 600 && !problem; i++) {
          simStep(w, null, DT);
          for (const ev of w.events) {
            if (ev.type === 'shot' && ev.ship === f) shots++;
            if ((ev.type === 'shield' || ev.type === 'hit') && ev.ship === s) landed = true;
          }
          w.events.length = 0;
          problem = overCap(w) || (i % 10 === 0 ? notFinite(w) : null);
          s.vx = 0; s.vy = 0;
        }
      } catch (e) { bad.push(`${hullId}: threw ${e.stack.split('\n').slice(0, 3).join(' | ')}`); return; }
      if (!shots) bad.push(`${hullId}: the frigate never fired`);
      if (!landed) bad.push(`${hullId}: nothing landed on the crew's ship`);
      if (problem) bad.push(`${hullId}: ${problem}`);
    });
    assert.deepEqual(bad, []);
  });
}

test('items: the matrix covers every TECH entry and every playable hull', () => {
  assert.deepEqual([...ITEMS].sort(), Object.keys(TECH).sort());
  assert.deepEqual([...HULL_IDS].sort(), Object.keys(HULLS).filter((id) => HULLS[id].playable).sort());
});

// ---------------------------------------------------------------- the bot crew uses every button (10 11.2)

// One bot step and one sim step; → the controls the bot sent.
function botStep(w, bot) {
  const c = botControls(w, bot, DT);
  const sent = { maneuver: c.helm.maneuver, heavy: c.weapons.heavy, gadget: c.eng.gadget, sx: c.helm.sx, sy: c.helm.sy };
  simStep(w, c, DT);
  w.events.length = 0;
  return sent;
}

test('bot: fills the section 5 struct with smart on, and the same struct every call', () => {
  const w = rangeWorld(5, 'men2');
  target(w, QUIET.x + 500, QUIET.y);
  const bot = makeBot('ok', 2);
  const c = botControls(w, bot, DT);
  assert.deepEqual(Object.keys(c.helm).sort(), ['boost', 'brake', 'maneuver', 'sx', 'sy']);
  assert.deepEqual(Object.keys(c.weapons).sort(), ['ax', 'ay', 'fire', 'heavy', 'sub']);
  assert.deepEqual(Object.keys(c.eng).sort(), ['cell', 'down', 'focusCycle', 'focusStep', 'gadget', 'left', 'push', 'repair', 'right', 'smart', 'up']);
  assert.equal(c.eng.smart, true);
  assert.equal(botControls(w, bot, DT), c);
  assert.deepEqual(Object.keys(SKILLS), ['kid', 'ok', 'ace']);
  for (const k of Object.values(SKILLS)) for (const f of ['tricks', 'react', 'flank']) assert.ok(f in k);
});

test('bot: power presets by pips in a fight (6: G3 S2 E1; 7: G3 S3 E1; 8: G3 S3 E2), reached through presses only', () => {
  const want = { tricannon: [3, 1, 2, 0], men2: [3, 1, 3, 0], men3: [3, 2, 3, 0] };
  for (const [hullId, [g, e, sh, r]] of Object.entries(want)) {
    const w = rangeWorld(5, hullId);
    const s = w.player;
    Object.assign(s.power, { guns: 0, engines: 4, shields: 0, radar: s.pips - 4 });
    const tg = target(w, QUIET.x + 600, QUIET.y);
    const bot = makeBot('ace', 1);
    for (let i = 0; i < 120; i++) { botStep(w, bot); tg.x = QUIET.x + 600; tg.y = QUIET.y; tg.hp = tg.maxHp; }
    assert.deepEqual(s.power, { guns: g, engines: e, shields: sh, radar: r }, hullId);
  }
});

test('bot: shield focus steps toward the nearest enemy (FORE ahead, AFT behind)', () => {
  for (const [dx, want] of [[500, 'fore'], [-500, 'aft']]) {
    const w = rangeWorld(5, 'tricannon');
    const s = w.player;
    const tg = target(w, QUIET.x + dx, QUIET.y);
    const bot = makeBot('ace', 1);
    for (let i = 0; i < 300; i++) {
      botStep(w, bot);
      s.x = QUIET.x; s.y = QUIET.y; s.vx = 0; s.vy = 0; s.a = 0;
      tg.x = QUIET.x + dx; tg.y = QUIET.y; tg.hp = tg.maxHp;
    }
    assert.equal(s.focus, want);
  }
});

// Each trigger of 10 11.2, set up by hand, for an ace (tricks 1): the bot presses within the time given.
const TRIGGERS = {
  singularity: { line: 'heavy', setup: (w) => [target(w, QUIET.x + 420, QUIET.y, { model: 'men2', radius: 36, maxHp: 500, type: 'frigate' })] },
  swarm: { line: 'heavy', setup: (w) => [target(w, QUIET.x + 700, QUIET.y)] },
  dragonfire: { line: 'heavy', setup: (w) => [target(w, QUIET.x + 220, QUIET.y, { maxHp: 500 })] },
  kegs: { line: 'heavy', setup: (w) => [target(w, QUIET.x - 250, QUIET.y, { maxHp: 500 })] },
  aegis: { line: 'defense', setup: (w) => [target(w, QUIET.x + 900, QUIET.y)], tick: (w, s, i) => { if (i % 10 === 0) damageShip(w, s, 30, { x: s.x + 30, y: s.y, srcTeam: 'E', why: 'plasma' }); } },
  nanostitch: { line: 'defense', setup: (w, s) => { s.hp = 0.5 * s.maxHp; return [target(w, QUIET.x + 900, QUIET.y)]; } },
  plate: { line: 'defense', setup: (w) => [target(w, QUIET.x + 900, QUIET.y)], tick: (w, s, i) => { if (i === 60) damageShip(w, s, 0.5 * (s.maxHp + s.shCap), { noShield: true, srcTeam: 'E', why: 'plasma' }); } },
  smoke: { line: 'defense', setup: (w) => [600, 650, 680].map((d, i) => target(w, QUIET.x + d, QUIET.y + (i - 1) * 120)) },
  blink: { line: 'drive', setup: (w, s) => { applyStatus(w, s, 'bubbled', 3, { raw: true }); return [target(w, QUIET.x + 900, QUIET.y)]; } },
  springy: { line: 'drive', setup: (w) => [target(w, QUIET.x + 200, QUIET.y)] },
  ram: { line: 'drive', setup: (w, s) => { s.vx = 150; return [target(w, QUIET.x + 330, QUIET.y, { maxHp: 500 })]; } },
  boosters: { line: 'drive', setup: (w, s) => { s.hp = 0.3 * s.maxHp; return [target(w, QUIET.x + 400, QUIET.y)]; } },
};
const PRESS = { heavy: 'heavy', defense: 'gadget', drive: 'maneuver' };

for (const [id, tr] of Object.entries(TRIGGERS)) {
  test(`bot: the ${TECH[id].name} trigger makes the crew use it`, () => {
    const w = rangeWorld(5, 'men2', { [tr.line]: { id, mk: 1 } });
    const s = w.player;
    s.floor = 0.1;
    const foes = tr.setup(w, s), spots = foes.map((f) => [f.x, f.y]);
    const bot = makeBot('ace', 4);
    let pressed = -1;
    for (let i = 0; i < 240 && pressed < 0; i++) {
      if (tr.tick) tr.tick(w, s, i);
      if (botStep(w, bot)[PRESS[tr.line]]) pressed = i;
      foes.forEach((f, k) => { f.x = spots[k][0]; f.y = spots[k][1]; f.vx = 0; f.vy = 0; f.hp = Math.max(f.hp, 0.5 * f.maxHp); });
      if (id !== 'ram') { s.x = QUIET.x; s.y = QUIET.y; s.vx = 0; s.vy = 0; s.a = 0; }
    }
    assert.ok(pressed >= 0, `no ${PRESS[tr.line]} press in 4 s`);
    assert.equal(bot.uses[PRESS[tr.line]], 1);
  });
}

test('bot: a ram telegraph is dodged sideways after react seconds; a kid reacts later than an ace', () => {
  const firstDodge = (skill) => {
    const w = rangeWorld(5, 'tricannon');
    const s = w.player;
    const r = target(w, QUIET.x + 600, QUIET.y, { a: Math.PI, maxHp: 500 }); // beyond 1.3 x fighting distance: no strafe
    r.tele = { kind: 'ram', t: 0, dur: 0.8, x: r.x, y: r.y, a: r.a };
    const bot = makeBot(skill, 4);
    for (let i = 0; i < 180; i++) {
      const c = botStep(w, bot);
      r.x = QUIET.x + 600; r.y = QUIET.y; r.a = Math.PI; r.tele.t += DT;
      s.x = QUIET.x; s.y = QUIET.y; s.vx = 0; s.vy = 0; s.a = 0;
      const h = Math.atan2(c.sy, c.sx);
      if (Math.abs(Math.abs(h) - Math.PI / 2) < 0.2) return w.t;
    }
    return Infinity;
  };
  const ace = firstDodge('ace'), kid = firstDodge('kid');
  assert.ok(ace >= SKILLS.ace.react && ace < SKILLS.ace.react + 0.3, `ace dodged at ${ace}`);
  assert.ok(kid >= SKILLS.kid.react && kid > ace, `kid dodged at ${kid}`);
});

test('bot: flanks a wall of shield (20 9.2): astern of a held bulwark within 5 s and there most of the fight', () => {
  for (const seed of [1, 2, 3]) {
    const w = rangeWorld(seed, 'tricannon');
    const s = w.player;
    const b = target(w, QUIET.x + 600, QUIET.y, { model: 'bulwark_men', radius: 30, maxHp: 1e5, shCapBase: 1e5, shareTarget: 0.95, a: Math.PI });
    const bot = makeBot('ok', seed);
    let astern = 0, first = Infinity;
    for (let i = 0; i < 900; i++) {
      botStep(w, bot);
      b.x = QUIET.x + 600; b.y = QUIET.y; b.vx = 0; b.vy = 0; b.a = Math.PI; b.hp = b.maxHp;
      if (Math.abs(angDiff(b.a + Math.PI, Math.atan2(s.y - b.y, s.x - b.x))) < Math.PI / 2) { astern++; first = Math.min(first, w.t); }
    }
    assert.ok(first < 5 && astern / 900 > 0.4, `seed ${seed}: astern first at ${first}, ${Math.round((100 * astern) / 900)}% of the time`);
  }
});

test('bot: never flies into a mine on its way (shoots it from range or steers round it)', () => {
  for (const seed of [1, 2, 3]) {
    const w = rangeWorld(seed, 'tricannon');
    const s = w.player;
    const m = addMine(w, { x: QUIET.x + 700, y: QUIET.y, armIn: 0 });
    const bot = makeBot('ok', seed);
    bot.goal = { x: QUIET.x + 1600, y: QUIET.y }; bot.goalR = 100;
    w.tally = {};
    let near = Infinity;
    for (let i = 0; i < 900; i++) {
      botStep(w, bot);
      if (w.kegs.includes(m)) near = Math.min(near, Math.hypot(s.x - m.x, s.y - m.y));
    }
    assert.ok(near > 200 && !w.tally.mine, `seed ${seed}: came within ${Math.round(near)} u, mine damage ${w.tally.mine || 0}`);
    assert.ok(Math.hypot(s.x - bot.goal.x, s.y - bot.goal.y) < 250, `seed ${seed}: reached its goal`);
  }
});

// ---------------------------------------------------------------- precedence (D2, 30 §6, 20 9 rules 1 to 3)

// A pinned hint stands in for missionHint until the mission framework lands; every field is the 90 3.8 shape.
const hintOf = (o) => ({ targets: [], spare: [], part: undefined, holdFire: false, power: [], focus: null, point: null, noise: null, ...o });

test('bot precedence: hint.targets beats the nearest foe; hint.spare is never shot', () => {
  const w = rangeWorld(5, 'tricannon');
  const near = target(w, QUIET.x + 300, QUIET.y + 40, { maxHp: 1e4 }), far = target(w, QUIET.x + 700, QUIET.y - 200, { maxHp: 1e4 });
  const bot = makeBot('ace', 2);
  bot.hint = hintOf({ targets: [far.id] });
  botStep(w, bot);
  assert.equal(bot.tgtId, far.id);
  bot.hint = hintOf({ spare: [near.id] });
  botStep(w, bot);
  assert.equal(bot.tgtId, far.id);
  bot.hint = hintOf({ spare: [near.id, far.id] });
  let fired = false;
  for (let i = 0; i < 60; i++) fired = botControls(w, bot, DT).weapons.fire || fired;
  assert.equal(bot.tgtId, null);
  assert.equal(fired, false);
});

test('bot precedence: holdFire stops the gun and the heavy; noise (alarm down) stops heavy, gadget and maneuver', () => {
  const w = rangeWorld(5, 'men2', { heavy: { id: 'swarm', mk: 1 }, defense: { id: 'smoke', mk: 1 }, drive: { id: 'springy', mk: 1 } });
  for (const d of [150, 180, 210]) target(w, QUIET.x + d, QUIET.y + d - 180, { maxHp: 1e4 }); // swarm, smokescreen and boing all want to go
  const s = w.player;
  const sent = (hint) => {
    const bot = makeBot('ace', 2);
    bot.hint = hint;
    const out = { fire: false, heavy: false, gadget: false, maneuver: false };
    for (let i = 0; i < 90; i++) {
      const c = botControls(w, bot, DT);
      for (const k of ['fire', 'heavy']) out[k] = out[k] || c.weapons[k];
      out.gadget = out.gadget || c.eng.gadget; out.maneuver = out.maneuver || c.helm.maneuver;
    }
    return out;
  };
  assert.deepEqual(sent(null), { fire: true, heavy: true, gadget: true, maneuver: true }, 'no hint: every trigger acts');
  assert.deepEqual(sent(hintOf({ holdFire: true })), { fire: false, heavy: false, gadget: true, maneuver: true });
  assert.deepEqual(sent(hintOf({ noise: { now: 1, max: 2 } })), { fire: true, heavy: false, gadget: false, maneuver: false });
  assert.ok(s.alive);
});

test('bot precedence: hint.power is met first, then the fight preset; hint.focus wins over the enemy bearing', () => {
  const w = rangeWorld(5, 'tricannon');
  const s = w.player;
  const tg = target(w, QUIET.x + 600, QUIET.y);
  const bot = makeBot('ace', 2);
  bot.hint = hintOf({ power: [['radar', 3]], focus: 'aft' });
  for (let i = 0; i < 300; i++) {
    botStep(w, bot);
    s.x = QUIET.x; s.y = QUIET.y; s.vx = 0; s.vy = 0; s.a = 0;
    tg.x = QUIET.x + 600; tg.y = QUIET.y; tg.hp = tg.maxHp;
  }
  assert.deepEqual(s.power, { guns: 3, engines: 0, shields: 0, radar: 3 });
  assert.equal(s.focus, 'aft');
});
