// Saves (40 §10, 90 10.4): every v1 fixture through the migration (full tier: 60 s of autopilot and a menu walk),
// the constructed cases of 40 10.7 including the mission parts (mid-story round trip, lost paperwork), and v2
// round trips. Run: node tests/save.test.mjs [--full]
import { readFileSync } from 'node:fs';
import { test, assert, FULL } from './lib/harness.mjs';
import { freshWorld as fresh, runSteps } from './lib/worlds.mjs';
import { newWorld, loadGame, simStep, DT } from '../src/sim/game.js';
import { serialize, deserialize, sanitize, migrateV1 } from '../src/sim/save.js';
import { newCampaign, missionLevel, pledge, startCampaign, win } from '../src/sim/campaign.js';
import { offersFor, acceptMission } from '../src/sim/missions.js';
import { MISSIONS } from '../src/sim/missiondata.js';
import { hubNode, walk } from '../src/sim/dialogs.js';
import { makeAutopilot, autopilotStep } from '../src/sim/autopilot.js';
import { applyLoadout } from '../src/sim/scenarios.js';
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

// The autopilot flies (and drives every dialog, the welcome node included) for secs of sim time.
function autopilotRun(w, secs, seed = 7) {
  const ap = makeAutopilot({ seed });
  for (let i = 0, idle = 0, n = Math.round(secs / DT); i < n;) {
    const ctl = autopilotStep(w, ap, DT);
    w.events.length = 0;
    if (ctl) { simStep(w, ctl, DT); i++; idle = 0; } else assert.ok(++idle < 500, 'the autopilot stalled in a dialog');
  }
  return ap;
}

// Every node reachable from the hub at the crew's planet, to depth 3, opened without a throw; each passes the
// basics of the 90 7.1 contract.
function menuWalk(w, label, depth = 3) {
  const pl = planetById(w, w.c.lastPlanet);
  const visit = (path) => {
    w.dialog = hubNode(w, pl);
    if (!walk(w, path) || !w.dialog) return;
    const d = w.dialog, keys = d.options.map((o) => o.key);
    assert.equal(new Set(keys).size, keys.length, `${label} ${path.join('>')}: unique keys`);
    assert.ok(d.back != null && d.options[d.back], `${label} ${path.join('>')}: a no-change exit`);
    assert.doesNotThrow(() => JSON.parse(JSON.stringify(d.data)), `${label} ${path.join('>')}: data is plain JSON`);
    if (path.length < depth) for (const o of d.options) if (!o.disabled) visit([...path, o.key]);
  };
  visit([]);
  w.dialog = null;
}

test('the 28 v1 fixtures are all here', () => {
  assert.equal(Object.keys(FIXTURES).length, 28);
});

test(`every v1 fixture migrates, loads and flies for ${FULL ? '60 s of autopilot, then a menu walk' : '10 s'}`, () => {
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
    if (FULL) autopilotRun(w, 60); else runSteps(w, 10);
    assert.equal(c.flags.migrated, 2, `${name}: the welcome node opened (D26)`);
    for (const k of ['x', 'y', 'hp']) assert.ok(Number.isFinite(w.player[k]), `${name}: ${k}`);
    checkShape(c, `${name} after flying`);
    if (FULL) menuWalk(w, name);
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
    assert.ok(!('quest' in c) && !('qid' in c), `${type}: the v2 save shape has no quest (40 10.2)`);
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

// ---------------------------------------------------------------- the mission parts (40 10.3, 10.7 case 7; 30 1.10)

test('40 10.7 case 7: a mid-story round trip (Fantasy ally, chapter 2 held at its second checkpoint)', () => {
  const w = fresh('adventurers', 11);
  const c = w.c, griz = planetById(w, 'grizzelda');
  c.encT = 1e9;
  c.rep.fantasy = 55; c.doneBy.fantasy = 4; c.missionsDone = 9;
  pledge(w, 'fantasy', griz);
  applyLoadout(w, c, 7, 'fantasy'); // rank 7 in a Longship
  assert.equal(c.hull, 'fantasy2');
  c.story.chapter = 1; c.story.sideSince = 2; // what opens chapter 2 (STORY_GAP)
  c.offers = {};
  const offer = offersFor(w, griz).find((o) => o.story === 2 && !o.locked);
  assert.ok(offer, 'chapter 2 is on the ally\'s board');
  acceptMission(w, offer);
  const m = c.mission;
  assert.ok(m && m.story === 2, 'chapter 2 held');
  const stages = MISSIONS[m.tpl].stages;
  const cp = stages.findIndex((s, i) => i > 0 && s.checkpoint);
  assert.ok(cp > 0 && cp < stages.length - 1, `${m.tpl} has a second checkpoint before its last stage`);
  m.stage = cp + 1; m.cp = cp; // reached the second checkpoint and pressed on past it
  // the case's numbers: one side mission since chapter 1, three templates in the log, two in the done counts
  c.story.sideSince = 1;
  c.missionBag.mlog = ['c_patrol', 'c_convoy', m.tpl];
  c.missionBag.mdone = { st_fan_1: 1, c_patrol: 1 };
  const before = JSON.parse(JSON.stringify({ story: c.story, rank: c.rank, bag: c.missionBag }));

  const str = serialize(c);
  assert.equal(JSON.parse(str).mission.stage, cp, 'saved rewound to the checkpoint');
  assert.ok(!('rt' in JSON.parse(str).mission), 'no runtime part in the save');
  const back = deserialize(str);
  const w2 = newWorld(11);
  startCampaign(w2, back);
  assert.deepEqual(back.story, before.story, 'chapter, sideSince, enemy, rs and dockAng unchanged');
  assert.equal(back.rank, 7);
  assert.equal(missionLevel(back), 7);
  assert.deepEqual(back.missionBag.mlog, before.bag.mlog);
  assert.deepEqual(back.missionBag.mdone, before.bag.mdone);
  assert.ok(back.mission && back.mission.rt, 'the mission is live again');
  assert.equal(back.mission.uid, m.uid);
  assert.equal(back.mission.tpl, m.tpl);
  assert.equal(back.mission.stage, cp, 'at its checkpoint');
  assert.equal(back.mission.cp, cp);
  assert.ok(!back.flags.lostPaperwork, 'nothing was lost');
  runSteps(w2, 2);
  assert.ok(back.mission, 'still held after flying a little');
  // and a second save of the revived mission is the same mission at the same checkpoint
  const again = JSON.parse(serialize(back)).mission, first = JSON.parse(str).mission;
  for (const k of ['uid', 'tpl', 'seed', 'stage', 'cp', 'story', 'giver', 'target', 'level', 'gold', 'vars']) assert.deepEqual(again[k], first[k], k);
});

test('a phase 1-2 save holding a v1-style quest loads with the lost-paperwork line, once', () => {
  const o = JSON.parse(serialize(newCampaign('adventurers')));
  o.quest = { id: 3, type: 'raid', giver: 'plush', giverPlanet: 'hopperion', target: 'pirates', level: 2, gold: 90, anchor: 'hopperion', ox: 500, oy: 0, title: 'Raid' };
  const back = deserialize(JSON.stringify(o));
  assert.ok(back.mission, 'kept for startCampaign to judge');
  assert.deepEqual(sanitize(back), back, 'sanitize stays idempotent');
  const w = newWorld(4);
  startCampaign(w, back);
  assert.equal(back.mission, null);
  assert.equal(back.flags.lostPaperwork, 1);
  assert.equal(w.events.filter((e) => e.type === 'msg' && /lost your paperwork/.test(e.text)).length, 1, 'the line, once');
  assert.equal(deserialize(serialize(back)).mission, null, 'the next save is clean');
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
    if (label === 'rs nowhere') {
      const rs = PLANETS.find((p) => p.id === back.story.rs);
      assert.ok(rs && rs.faction === back.story.enemy, 'storyInit refilled the enemy dock');
    }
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
