// Saves (40 §10, 90 10.4): every v1 fixture through the migration, the constructed cases of 40 10.7 (minus the
// mission-framework parts, which arrive in phase 3), and v2 round trips. Run: node tests/save.test.mjs [--full]
import { readFileSync } from 'node:fs';
import { test, assert, FULL } from './lib/harness.mjs';
import { freshWorld as fresh, runSteps } from './lib/worlds.mjs';
import { newWorld, loadGame } from '../src/sim/game.js';
import { serialize, deserialize, sanitize, migrateV1 } from '../src/sim/save.js';
import { newCampaign, missionLevel, pledge, startCampaign, win } from '../src/sim/campaign.js';
import { hubNode } from '../src/sim/dialogs.js';
import { mkQuest } from '../src/sim/legacyquests.js';
import { planetById } from '../src/sim/world.js';
import { HULLS } from '../src/sim/hulldata.js';
import { TECH } from '../src/sim/techdata.js';
import { PLANETS, LINES } from '../src/sim/data.js';
import { ORIGINS, LIVERIES } from '../src/sim/campdata.js';
import * as S from '../src/storage.js';

const FIXTURES = JSON.parse(readFileSync(new URL('./fixtures/v1-saves.json', import.meta.url), 'utf8'));

// The refund of 40 10.6 for a v1 save, written out independently of save.js.
const UP = { hull: [120, 220, 360], shield: [120, 220, 360], engine: [100, 200, 320], reactor: [150, 280, 450], cargo: [80, 160] };
const WPN = { plasma: 100, disint: 260, missile: 220, nano: 240, ram: 150, decoy: 120 };
const KIT = { adventurers: ['plasma', 'decoy'], pirates: ['plasma', 'ram'] };
function v1Refund(o) {
  const origin = ORIGINS[o.origin] ? o.origin : 'adventurers';
  let r = 0;
  for (const [k, p] of Object.entries(UP)) { const lv = Math.max(0, Math.min(p.length, Math.trunc(o.up?.[k] || 0))); for (let i = 0; i < lv; i++) r += p[i]; }
  for (const id of new Set([...(o.slots || []), ...(o.locker || [])])) if (WPN[id] && !KIT[origin].includes(id)) r += WPN[id];
  r += 6 * Math.min(16, o.ammo?.missile || 0) + 4 * Math.min(10, o.ammo?.decoy || 0);
  const starter = origin === 'pirates' ? 'destroyer' : 'tricannon';
  const price = { tricannon: 500, destroyer: 650, dreadnought: 1500 };
  for (const h of new Set([...(o.hullsOwned || []), o.hull])) {
    if (!price[h] || h === starter) continue;
    const n = h === 'tricannon' ? 'tricannon' : h === 'destroyer' ? 'rustbucket' : o.won ? `${o.won}3` : null;
    r += Math.max(0, price[h] - (n ? HULLS[n].price : 650));
  }
  return r;
}

// A v2 campaign in the save shape of 40 10.2.
function checkShape(c, label) {
  assert.equal(c.v, 2, label);
  assert.ok(ORIGINS[c.origin], label);
  assert.ok(Number.isInteger(c.gold) && c.gold >= 0, `${label}: gold ${c.gold}`);
  for (const f of ['men', 'plush', 'fantasy', 'pirates']) assert.ok(Number.isInteger(c.rep[f]) && c.rep[f] >= -100 && c.rep[f] <= 100, `${label}: rep ${f}`);
  assert.ok(c.ships[c.hull], `${label}: flies a ship it owns`);
  for (const [id, s] of Object.entries(c.ships)) {
    assert.ok(HULLS[id] && HULLS[id].playable, `${label}: ${id}`);
    assert.ok(s.hp >= 0.05 && s.hp <= 1, `${label}: hp`);
    for (const line of LINES) {
      const t = s.tech[line];
      assert.ok(t === null || (TECH[t.id] && TECH[t.id].line === line && t.mk >= 1 && t.mk <= 3), `${label}: ${id} ${line}`);
    }
  }
  assert.ok(LIVERIES.includes(c.livery), `${label}: livery`);
  assert.ok(PLANETS.some((p) => p.id === c.lastPlanet), `${label}: lastPlanet`);
  const L = missionLevel(c);
  assert.ok(Number.isInteger(L) && L >= 1 && L <= 8, `${label}: missionLevel ${L}`);
  if (c.ally) {
    assert.equal(c.rep[c.ally], 100, `${label}: ally pinned`);
    assert.ok(PLANETS.some((p) => p.id === c.homePort && p.faction === c.ally), `${label}: home port`);
  } else assert.equal(c.homePort, null, label);
}

// ---------------------------------------------------------------- v1 fixtures (90 10.4)

test('the 28 v1 fixtures are all here', () => {
  assert.equal(Object.keys(FIXTURES).length, 28);
});

test(`every v1 fixture migrates, loads and flies for ${FULL ? 60 : 10} s`, () => {
  for (const [name, str] of Object.entries(FIXTURES)) {
    const o = JSON.parse(str);
    const w = newWorld(7);
    const c = loadGame(w, str);
    assert.ok(c, `${name} did not load`);
    checkShape(c, name);
    assert.equal(c.mission, null, name);
    assert.equal(!!c.flags.lostPaperwork, !!o.quest, `${name}: lost paperwork exactly when it held a quest`);
    assert.equal(c.gold, Math.min(999999, (Number.isFinite(o.gold) ? Math.max(0, Math.trunc(o.gold)) : ORIGINS[o.origin].gold) + v1Refund(o)), `${name}: gold`);
    assert.equal(c.stats.v1Refund, v1Refund(o), `${name}: refund`);
    assert.ok(w.player && w.player.alive, `${name} has no ship`);
    assert.equal(c.flags.migrated, 1, `${name}: migrated`);
    runSteps(w, FULL ? 60 : 10);
    assert.equal(c.flags.migrated, 2, `${name}: the welcome node opened (D26)`);
    for (const k of ['x', 'y', 'hp']) assert.ok(Number.isFinite(w.player[k]), `${name}: ${k}`);
  }
});

test('40 10.7 case 1: a fresh v1 save per origin', () => {
  for (const o of ['adventurers', 'pirates']) {
    const c = deserialize(FIXTURES[`${o}-s5-fresh`]);
    checkShape(c, o);
    assert.equal(c.hull, ORIGINS[o].hull);
    assert.equal(c.rank, 1);
    assert.equal(c.stats.v1Refund, 24, 'only the six starting decoys come back as gold (40 10.6 step 5)');
    assert.equal(c.gold, ORIGINS[o].gold + 24);
    if (o === 'pirates') assert.deepEqual(c.ships.rustbucket.tech.drive, { id: 'boosters', mk: 1, paid: 0 }, 'free boosters');
  }
});

test('40 10.7 case 2: a maxed v1 adventurer who won for the Plushies', () => {
  const v1 = {
    v: 1, origin: 'adventurers', gold: 777, rep: { men: 20, plush: 90, fantasy: 10, pirates: -40 }, hull: 'dreadnought',
    hullsOwned: ['tricannon', 'destroyer', 'dreadnought'], slots: ['plasma', 'disint', 'missile', 'nano', 'ram'], locker: ['decoy'],
    up: { hull: 3, shield: 3, engine: 3, reactor: 3, cargo: 2 }, ammo: { missile: 16, decoy: 10 }, rations: 8, cells: 2,
    questsDone: 12, doneBy: { men: 2, plush: 10, fantasy: 0, pirates: 0 }, quest: null, lastPlanet: 'hopperion', won: 'plush',
  };
  const c = deserialize(JSON.stringify(v1));
  checkShape(c, 'maxed');
  assert.equal(c.hull, 'plush3');
  assert.equal(c.ally, 'plush');
  assert.equal(c.won, 'plush');
  assert.deepEqual(Object.keys(c.ships).sort(), ['plush3', 'rustbucket', 'tricannon']);
  assert.equal(c.rank, 8);
  assert.equal(c.gold, 777 + 3140 + 870 + 136 + 400);
  assert.equal(c.homePort, 'hopperion');
  assert.equal(c.story.chapter, 3);
});

test('40 10.7 case 3: a v1 save mid-quest, for every v1 quest type', () => {
  for (const type of ['raid', 'recon', 'battle', 'delivery', 'bounty', 'final']) {
    const v1 = JSON.parse(FIXTURES['adventurers-s5-midquest']);
    v1.quest = { ...v1.quest, type };
    const w = newWorld(5);
    const c = loadGame(w, JSON.stringify(v1));
    assert.equal(c.mission, null, type);
    assert.equal(c.quest, null, type);
    assert.equal(c.flags.lostPaperwork, 1, type);
    runSteps(w, 2);
  }
});

test('40 10.7 case 4: rep 84 and 9 missions for one faction, not won, in a Tri-Cannon', () => {
  const v1 = JSON.parse(FIXTURES['adventurers-s5-fresh']);
  Object.assign(v1, { rep: { men: 5, plush: 84, fantasy: 5, pirates: -40 }, questsDone: 9, doneBy: { men: 0, plush: 9, fantasy: 0, pirates: 0 } });
  const w = newWorld(5);
  const c = loadGame(w, JSON.stringify(v1));
  assert.equal(c.rep.plush, 60);
  assert.equal(c.ally, null);
  assert.equal(c.missionsDone, 9);
  assert.equal(c.rank, 6);
  assert.equal(missionLevel(c), 5);
  const hub = hubNode(w, planetById(w, 'hopperion'));
  assert.equal(hub.options[0].key, 'oath', 'the oath is the hub\'s first option');
  assert.ok(!hubNode(w, planetById(w, 'whiskeron')).options.some((o) => o.key === 'oath'));
});

test('40 10.7 case 5: damaged inputs give null or a working campaign', () => {
  const base = JSON.parse(FIXTURES['adventurers-s5-q3']);
  const variants = [
    { ...base, rep: undefined }, { ...base, slots: null }, { ...base, up: 7 }, { ...base, hull: 'banana' }, { ...base, gold: 'lots' },
    { ...base, gold: -5 }, { ...base, gold: 1e99 }, { ...base, lastPlanet: 'nowhere' }, { ...base, origin: 'wizards' }, { ...base, v: undefined },
  ];
  const strings = [...variants.map((o) => JSON.stringify(o)), FIXTURES['adventurers-s5-q3'].slice(0, 80), 'null', '[]', '', '{', '{"v":3,"origin":"pirates"}', '{"v":2}', '{"v":2,"origin":"wizards"}'];
  for (const s of strings) {
    const c = deserialize(s);
    if (c === null) continue;
    checkShape(c, s.slice(0, 40));
    const w = newWorld(3);
    startCampaign(w, c);
    runSteps(w, 2);
  }
  assert.equal(deserialize('null'), null);
  assert.equal(deserialize('[]'), null);
  assert.equal(deserialize(''), null);
  assert.equal(deserialize(JSON.stringify({ ...base, gold: 1e99 })).gold, 999999);
  assert.equal(deserialize(JSON.stringify({ ...base, gold: -5 })).gold, v1Refund(base));
  assert.equal(deserialize(JSON.stringify({ ...base, hull: 'banana' })).hull, 'tricannon');
  assert.equal(deserialize(JSON.stringify({ ...base, lastPlanet: 'nowhere' })).lastPlanet, 'hopperion');
  assert.equal(deserialize(JSON.stringify({ ...base, origin: 'wizards' })).origin, 'adventurers', 'v1: an unknown origin is an adventurer');
});

// ---------------------------------------------------------------- v2 round trips (40 10.7 case 6)

// A v2 campaign in every allegiance state, with a little of everything in it.
function states() {
  const out = [];
  const busy = (origin, seed) => {
    const w = fresh(origin, seed);
    const c = w.c;
    c.gold = 777; c.rank = 4; c.missionsDone = 3; c.time = 1234.5; c.ordnance = 3; c.tips.fly = 12; c.flags.mk2 = { plush: 1 };
    c.visits.hopperion = 3; c.chat.hopperion = 2; c.encCount.bard = 1; c.missionBag.mlog = ['c_convoy']; c.missionBag.mdone = { c_convoy: 2 };
    c.ships.men2 = { tech: { gun: { id: 'disint', mk: 2, paid: 300 }, heavy: null, defense: { id: 'aegis', mk: 1, paid: 180 }, drive: null }, hp: 0.42, paid: 650 };
    return w;
  };
  out.push(['free adventurers', busy('adventurers', 3).c]);
  out.push(['free pirates', busy('pirates', 4).c]);
  for (const f of ['men', 'plush', 'fantasy', 'pirates']) {
    const w = busy('adventurers', 5);
    w.c.rep[f] = 55; w.c.doneBy[f] = 4;
    pledge(w, f, planetById(w, f === 'pirates' ? 'scallywag' : w.planets.find((p) => p.faction === f).id));
    w.c.ships[`${f}3`] = { tech: { gun: null, heavy: { id: 'kegs', mk: 1, paid: 260 }, defense: null, drive: null }, hp: 1, paid: 1200 };
    out.push([`ally ${f}`, w.c]);
    if (f === 'plush') {
      const w2 = busy('adventurers', 6);
      w2.c.rep.plush = 55; w2.c.doneBy.plush = 4;
      pledge(w2, 'plush', planetById(w2, 'bambu'));
      win(w2);
      out.push(['won plush', w2.c]);
    }
  }
  return out;
}

test('deserialize(serialize(c)) deep-equals sanitize(c) in every allegiance state', () => {
  for (const [label, c] of states()) {
    const back = deserialize(serialize(c));
    assert.ok(back, label);
    checkShape(back, label);
    assert.deepEqual(back, sanitize(c), label);
    assert.deepEqual(sanitize(back), back, `${label}: sanitize is idempotent`);
    assert.equal(back.ships.men2.hp, 0.42, label);
  }
});

test('a held legacy quest survives a round trip and comes back travelling', () => {
  const w = fresh('adventurers', 8);
  const c = w.c;
  for (const type of ['raid', 'recon', 'battle', 'delivery', 'bounty']) {
    c.quest = mkQuest(w, type, planetById(w, 'hopperion'), 2);
    c.quest.state = 'active'; c.quest.wave = 2;
    const back = deserialize(serialize(c));
    assert.equal(back.quest.type, type);
    assert.equal(back.quest.state, 'travel');
    assert.equal(back.quest.title, c.quest.title);
    const w2 = newWorld(8);
    startCampaign(w2, back);
    runSteps(w2, 1);
    assert.equal(back.quest.type, type, 'still held after loading');
  }
});

test('the hull fraction of the ship being flown is saved', () => {
  const w = fresh('adventurers', 9);
  w.c.encT = 1e9;
  w.player.hp = w.player.maxHp * 0.5;
  runSteps(w, 0.1);
  const back = deserialize(serialize(w.c));
  assert.ok(Math.abs(back.ships.tricannon.hp - 0.5) < 0.01);
  const w2 = newWorld(9);
  startCampaign(w2, back);
  assert.ok(Math.abs(w2.player.hp / w2.player.maxHp - 0.5) < 0.01, 'and comes back damaged');
});

// ---------------------------------------------------------------- damaged v2 saves (40 10.7 case 8, minus mission parts)

test('40 10.7 case 8: damaged v2 saves load, the rank is rebuilt, a bad mission is dropped with the line', () => {
  const c = newCampaign('adventurers');
  c.missionsDone = 5;
  const base = JSON.parse(serialize(c));
  for (const [label, o] of [
    ['rank deleted', { ...base, rank: undefined }], ['rank lots', { ...base, rank: 'lots' }],
    ['rs nowhere', { ...base, ally: 'men', story: { ...base.story, rs: 'nowhere' } }],
    ['bag 7', { ...base, missionBag: 7 }], ['bad mission', { ...base, mission: { tpl: 'no_such_template' } }],
  ]) {
    const back = deserialize(JSON.stringify(o));
    assert.ok(back, label);
    checkShape(back, label);
    if (label.startsWith('rank')) assert.equal(back.rank, 6, label);
    if (label === 'rs nowhere') assert.equal(back.story.rs, null, label);
    if (label === 'bag 7') assert.deepEqual(back.missionBag, { mlog: [], mdone: {} }, label);
    const w = newWorld(4);
    startCampaign(w, back);
    if (label === 'bad mission') {
      assert.equal(back.mission, null);
      assert.equal(back.flags.lostPaperwork, 1);
      assert.ok(w.events.some((e) => e.type === 'msg' && /lost your paperwork/.test(e.text)), 'the lost-paperwork line');
    }
    runSteps(w, 1);
  }
});

test('the v1 migration is a pure function of its input', () => {
  for (const str of Object.values(FIXTURES)) assert.deepEqual(migrateV1(JSON.parse(str)), migrateV1(JSON.parse(str)));
  const garbage = migrateV1(42);
  assert.equal(garbage.origin, 'adventurers');
  checkShape(sanitize(garbage), 'garbage');
});

// ---------------------------------------------------------------- storage write-back (90 10.4, last bullet)

const fakeStore = () => {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
};

test('storage.js: a v1 save is read once, v2 written, the backup kept and v1 removed; a broken store never throws', () => {
  for (const [name, str] of Object.entries(FIXTURES)) {
    const st = fakeStore();
    st.setItem(S.V1_KEY, str);
    const c = S.readSave(st);
    assert.ok(c, `${name}: migrated`);
    assert.ok(st.m.has(S.SAVE_KEY), `${name}: v2 written`);
    assert.equal(JSON.parse(st.m.get(S.SAVE_KEY)).v, 2, `${name}: v2 shape`);
    assert.equal(st.m.get(S.BACKUP_KEY), str, `${name}: backup kept`);
    assert.ok(!st.m.has(S.V1_KEY), `${name}: v1 removed`);
    const again = S.readSave(st);
    assert.ok(again, `${name}: reads back from v2`);
    assert.equal(again.gold, c.gold, `${name}: same gold after the write-back`);
  }
  const boom = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  assert.equal(S.readSave(boom), null);
  assert.equal(S.writeSave({ v: 2 }, boom), false);
  S.wipeSave(boom);
  assert.deepEqual(S.readTrophies(boom), {});
  const t = fakeStore();
  S.addTrophy('plush', t); S.addTrophy('men', t);
  assert.deepEqual(S.readTrophies(t), { plush: true, men: true });
  t.setItem(S.SAVE_KEY, '{"v":2}');
  S.wipeSave(t);
  assert.ok(!t.m.has(S.SAVE_KEY), 'wipe drops the v2 save');
  assert.ok(t.m.has(S.TROPHY_KEY), 'wipe keeps the trophies');
});
