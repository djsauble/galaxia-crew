// The mission framework (30 1.2, 1.5, 1.9, 1.10, §5; 90 4.13): boards and offers, accept and abandon, structures
// and anchors, intel, the busy flag, hail deliveries, save helpers, the effective level, failure and wipe-out
// rewinds, approach vars, props, spawn specs, carry and clear. Run: node tests/framework.test.mjs
import { test, equal, ok, deepEqual } from './lib/harness.mjs';
import { missionWorld, missionShips, atMission } from './lib/worlds.mjs';
import { newWorld, newGame, simStep, DT } from '../src/sim/game.js';
import * as M from '../src/sim/missions.js';
import * as S from '../src/sim/spawns.js';
import * as P from '../src/sim/props.js';
import { MISSIONS, MT } from '../src/sim/missiondata.js';
import { blankControls } from '../src/sim/crew.js';
import { planetById } from '../src/sim/world.js';
import { PLANETS } from '../src/sim/data.js';
import { setRep, pledge, tierOf } from '../src/sim/campaign.js';
import { killShip } from '../src/sim/damage.js';

const fresh = (origin = 'adventurers', seed = 7) => { const w = newWorld(seed); newGame(w, origin); return w; };
const step = (w, secs, c = blankControls()) => { for (let i = 0, n = Math.round(secs / DT); i < n; i++) { simStep(w, c, DT); w.events.length = 0; w.dialog = null; } };
const ofMission = (w, m) => w.ships.filter((s) => s.missionId === m.uid && s.alive && !s.gone);
const tplWorld = (tpl, o = {}) => missionWorld(tpl, { seed: o.seed ?? 3, level: o.level });

test('a new crew\'s first board: c_delivery, nothing at heat 3, plain JSON, unique increasing uids', () => {
  const w = fresh();
  const board = M.offersFor(w, planetById(w, 'hopperion'));
  ok(board.length >= 2 && board.length <= 4, `${board.length} offers`);
  ok(board.some((o) => o.tpl === 'c_delivery'), board.map((o) => o.tpl).join());
  ok(!board.some((o) => o.heat === 3));
  deepEqual(JSON.parse(JSON.stringify(board)), board);
  const uids = board.map((o) => o.uid);
  ok(uids.every((u, i) => i === 0 || u > uids[i - 1]), uids.join());
  equal(M.offersFor(w, planetById(w, 'hopperion')), board, 'cached until the campaign clears c.offers');
  for (const o of board) {
    ok(o.title && o.brief && o.plan.length === MISSIONS[o.tpl].stages.length, o.tpl);
    ok(!/\{(hello|giver|F|E|planet|tp|dest|Es|cargo|callsign|captain|captainShort|gold|par)\}/.test(o.title + o.brief), `${o.tpl}: ${o.brief}`);
    equal(o.gold, Math.round(MISSIONS[o.tpl].gold * (1 + 0.2 * (o.level - 1))));
  }
});

test('offersFor and resolveVars read the live planet whatever they are handed: an id, the world\'s planet or a static row', () => {
  for (const id of ['whiskeron', 'hopperion', 'grizzelda', 'vulpina', 'bambu', 'quillhaven']) {
    const boards = ['live', 'id', 'row'].map((how) => {
      const w = fresh('adventurers', 9);
      return M.offersFor(w, how === 'live' ? planetById(w, id) : how === 'id' ? id : PLANETS.find((p) => p.id === id));
    });
    ok(boards[0].length > 0, `${id}: a board`);
    deepEqual(boards[1], boards[0], `${id}: by id`);
    deepEqual(boards[2], boards[0], `${id}: by the static row`);
  }
  const w = fresh('adventurers', 9), row = PLANETS.find((p) => p.id === 'bambu');
  for (const id of ['c_patrol', 'c_salvage', 'men_survey']) {
    const T = MISSIONS[id], a = S.resolveVars(w, T, row, w.rng);
    if (a == null) continue;
    for (const v of Object.values(a)) if (v && typeof v === 'object' && 'ox' in v) ok(Number.isFinite(v.ox) && Number.isFinite(v.oy), `${id}: a finite anchor from a static row`);
  }
  ok(S.safeOffset(w, { x: NaN, y: NaN, radius: 100 }, 500, 0) !== null, 'safeOffset never returns null');
});

test('boards are deterministic for a seed', () => {
  const a = fresh('adventurers', 11), b = fresh('adventurers', 11);
  deepEqual(M.offersFor(a, planetById(a, 'whiskeron')), M.offersFor(b, planetById(b, 'whiskeron')));
});

test('a HOSTILE planet has no board; a WARY one two common offers', () => {
  const w = fresh('adventurers', 5);
  setRep(w, 'men', -60, 'test', true);
  deepEqual(M.offersFor(w, planetById(w, 'whiskeron')), []);
  setRep(w, 'men', -10, 'test', true);
  w.c.offers = {}; w.c.missionsDone = 3; w.c.rank = 3;
  equal(tierOf(w.c, 'men'), 'WARY');
  const b = M.offersFor(w, planetById(w, 'whiskeron'));
  equal(b.length, 2);
  ok(b.every((o) => o.pool === 'common'), b.map((o) => o.tpl).join());
});

test('board slot 1: the signature only while it is eligible as it stands, else a faction draw (30 5.3)', () => {
  for (let seed = 1; seed <= 20; seed++) {
    // a signature in the log is not offered again while the faction pool has something
    const a = fresh('adventurers', seed);
    a.c.missionsDone = 5; a.c.rank = 4; a.c.missionBag.mlog = ['men_survey'];
    setRep(a, 'men', 40, 'test', true);
    a.c.offers = {};
    const ba = M.offersFor(a, planetById(a, 'whiskeron'));
    ok(!ba.some((o) => o.tpl === 'men_survey'), `seed ${seed}: ${ba.map((o) => o.tpl)}`);
    equal(ba[0].pool, 'faction', `seed ${seed}: ${ba.map((o) => `${o.tpl}:${o.pool}`)}`);
    // a signature outside its levels: slot 1 is still the planet's faction flavour, not an odd job
    const b = fresh('adventurers', seed);
    b.c.missionsDone = 8; b.c.rank = 7; b.c.hull = 'plush2';
    setRep(b, 'plush', 40, 'test', true);
    b.c.offers = {};
    const bb = M.offersFor(b, planetById(b, 'hopperion'));
    equal(bb[0].pool, 'faction', `seed ${seed}: ${bb.map((o) => `${o.tpl}:${o.pool}`)}`);
  }
});

test('the ally\'s planets show the story line first; the legend offer after the win is level 8 at 1.5x gold', () => {
  const w = fresh('adventurers', 9);
  w.c.missionsDone = 6; w.c.rank = 5;
  setRep(w, 'plush', 60, 'test', true);
  pledge(w, 'plush', planetById(w, 'hopperion'));
  const b = M.offersFor(w, planetById(w, 'bambu'));
  equal(b[0].story, 1, b.map((o) => o.tpl).join());
  equal(b[0].tag, 'story');
  ok(b[0].level >= 4);
  ok(b[0].vars._Es === w.c.story.rs && b[0].vars._E === w.c.story.enemy, JSON.stringify(b[0].vars));
  // locked row while side missions are owed
  w.c.story.chapter = 1; w.c.story.sideSince = 0; w.c.offers = {};
  const lb = M.offersFor(w, planetById(w, 'bambu'));
  ok(lb[0].locked && /Chapter 2: finish 2 more mission\(s\) first\./.test(lb[0].lockText), JSON.stringify(lb[0]));
  equal(M.acceptMission(w, lb[0]), null, 'a locked row cannot be accepted');
  // the win: a legend offer last, level 8, gold x1.5
  w.c.won = 'plush'; w.c.offers = {};
  const wb = M.offersFor(w, planetById(w, 'bambu'));
  const lg = wb[wb.length - 1];
  ok(lg.legend && lg.tag === 'legend' && lg.level === 8 && lg.title.startsWith('LEGEND: '), JSON.stringify(lg));
  equal(lg.gold, Math.round(MISSIONS[lg.tpl].gold * (1 + 0.2 * 7) * 1.5));
});

test('storyInit puts the dock at the story enemy\'s outer planet', () => {
  const w = fresh('adventurers', 4);
  setRep(w, 'men', 60, 'test', true);
  pledge(w, 'men', planetById(w, 'whiskeron'));
  const e = w.c.story.enemy;
  const outer = { men: 'vulpina', plush: 'bambu', fantasy: 'quillhaven' }[e];
  equal(w.c.story.rs, outer);
  ok(w.c.story.dockAng >= -1 && w.c.story.dockAng <= 1);
});

test('accept: the instance, the log of four, the offer leaves the board, target practice on the first mission', () => {
  const w = fresh('adventurers', 12);
  const pl = planetById(w, 'hopperion');
  const board = M.offersFor(w, pl);
  const o = board.find((x) => x.tpl === 'c_delivery');
  w.c.missionBag.mlog = ['a', 'b', 'c', 'd'];
  const m = M.acceptMission(w, o);
  ok(m && w.c.mission === m);
  deepEqual(w.c.missionBag.mlog, ['b', 'c', 'd', 'c_delivery']);
  ok(!w.c.offers.hopperion.includes(o));
  equal(m.stage, 0); equal(m.cp, 0); equal(m.ease, 0); equal(m.bonus, 'open');
  const junk = w.ships.filter((s) => s.tag === 'junk');
  equal(junk.length, MT.junkN);
  ok(junk.every((s) => s.harmless && s.passive && s.noBounty && s.stage === -1 && s.missionId === m.uid && s.team === 'E'));
  equal(M.acceptMission(w, board[0]), null, 'one mission at a time');
  // the junk leaves after MT.junkLife seconds of flight
  step(w, MT.junkLife + 2);
  equal(w.ships.filter((s) => s.tag === 'junk' && s.alive && !s.gone).length, 0);
});

test('abandon: every entity goes, then the campaign drops it (rep -3, no reward)', () => {
  const { w, m } = tplWorld('c_siege', { seed: 5 });
  w.player.x = 0; w.player.y = 0;
  const rep0 = w.c.rep[m.giver], gold0 = w.c.gold;
  // fly the crew onto the stage anchor so it activates
  const A = { x: 0, y: 0, vx: 0, vy: 0 };
  S.missionAnchor(w, m, m.rt.at, A);
  w.player.x = A.x + 900; w.player.y = A.y;
  step(w, 0.5);
  equal(m.rt.state, 'active');
  ok(ofMission(w, m).length > 3);
  M.abandonMission(w);
  equal(w.c.mission, null);
  equal(ofMission(w, m).length, 0);
  equal(w.props.filter((p) => p.missionId === m.uid).length, 0);
  equal(w.c.rep[m.giver], rep0 - 3);
  equal(w.c.gold, gold0);
});

test('structures: an outpost and its generators ride their anchor; the barrier drops with the last generator', () => {
  const { w, m } = tplWorld('c_siege', { seed: 6 });
  const A = { x: 0, y: 0, vx: 0, vy: 0 };
  S.missionAnchor(w, m, m.rt.at, A);
  w.player.x = A.x + 1200; w.player.y = A.y;
  step(w, 0.2);
  const keep = w.ships.find((s) => s.missionId === m.uid && s.type === 'outpost');
  const gens = w.ships.filter((s) => s.host === keep.id);
  ok(gens.length >= 2 && keep.barrier && keep.gens0 === gens.length);
  S.missionAnchor(w, m, m.rt.at, A);
  const off0 = { x: keep.x - A.x, y: keep.y - A.y };
  step(w, 3);
  S.missionAnchor(w, m, m.rt.at, A);
  ok(Math.hypot(keep.x - A.x - off0.x, keep.y - A.y - off0.y) < 1, 'the outpost keeps its place in the planet frame');
  ok(Math.hypot(keep.vx - A.vx, keep.vy - A.vy) < 1e-6, 'and moves with it');
  const pops = [];
  for (const g of gens) killShip(w, g, {});
  simStep(w, blankControls(), DT);
  for (const ev of w.events) if (ev.type === 'shieldPop') pops.push(ev);
  ok(!keep.barrier);
  equal(pops.length, 1);
});

test('missionIntel counts the rest of the mission; null for a none target', () => {
  const { w, m } = tplWorld('c_siege', { seed: 8 });
  const intel = M.missionIntel(w, m);
  equal(intel.faction, m.target);
  equal(intel.counts.outpost, 1);
  ok(intel.counts.gen >= 2 && intel.counts.turret >= 1, JSON.stringify(intel));
  const v = tplWorld('vul_trials', { seed: 8 });
  equal(M.missionIntel(v.w, v.m), null);
});

test('warp block, busy flag and hint for a delivery', () => {
  const { w, m } = tplWorld('c_delivery', { seed: 2 });
  equal(M.missionWarpBlock(w), 'Cargo too fragile to warp');
  step(w, 0.1);
  const h = M.missionHint(w);
  equal(h.stage, 1); equal(h.stages, 1);
  equal(h.hail, m.vars.dest);
  equal(M.missionPoint(w), h.point);
  const dest = planetById(w, m.vars.dest);
  const far = Math.hypot(w.player.x - dest.x, w.player.y - dest.y) > 2500;
  // busy for 20 s after the stage went active, then only within 2500 of the planet
  ok(M.missionBusy(w));
  step(w, 21);
  if (far && Math.hypot(w.player.x - dest.x, w.player.y - dest.y) > 2500) equal(M.missionBusy(w), false);
});

test('a hail at the delivery planet settles the mission and answers with a talk node into the hub', () => {
  const { w, m } = tplWorld('c_delivery', { seed: 2 });
  step(w, 0.1);
  const dest = planetById(w, m.vars.dest), gold0 = w.c.gold;
  const node = M.missionOnHail(w, dest);
  ok(node && node.kind === 'talk' && node.id === 'missionTalk' && node.options[0].key === 'ok', JSON.stringify(node && node.options));
  ok(node.text.includes(m.vars.cargo) && !node.text.includes('{'), node.text);
  equal(w.c.mission, null);
  equal(w.c.gold, gold0 + m.gold + (m.bonus === 'won' ? m.bonusGold : 0));
  w.dialog = node;
  node.options[0].act();
  ok(w.dialog && w.dialog.id === 'hub', 'ok opens the hub');
  equal(M.missionOnHail(w, dest), null, 'nothing held: no node');
});

test('strip and revive: rewound to the checkpoint, plain JSON, bad saves refused', () => {
  const { w, m } = tplWorld('c_distress', { seed: 4 });
  m.stage = 1; m.cp = 1; m.keep.walk = { x: 1 };
  const o = M.stripMission(m);
  ok(!('rt' in o)); equal(o.stage, 1); equal(o.cp, 1);
  deepEqual(JSON.parse(JSON.stringify(o)), o);
  const w2 = newWorld(4); newGame(w2, 'adventurers');
  const r = M.reviveMission(w2, JSON.parse(JSON.stringify(o)));
  ok(r && r.rt && r.rt.state === 'pending' && r.rt.cold && r.stage === 1);
  deepEqual(r.keep, { walk: { x: 1 } });
  for (const bad of [null, 7, [], { ...o, tpl: 'nope' }, { ...o, cp: 9 }, { ...o, cp: -1 }, { ...o, giverPlanet: 'mars' }, { ...o, level: NaN },
    { ...o, target: 'robots' }, { ...o, vars: { ...o.vars, A: { a: 'mars', ox: 0, oy: 0 } } }, { ...o, vars: { J: o.vars.J } }]) {
    equal(M.reviveMission(w2, bad), null, JSON.stringify(bad && bad.tpl));
  }
});

test('effective level: capped by the hull, eased down, never under the floor; legends skip the cap', () => {
  const w = fresh();
  const base = { level: 8, ease: 0, story: 0, finale: false, legend: false };
  equal(M.effectiveLevel(w, base), 5, 'a class 1 hull caps at 5');
  equal(M.effectiveLevel(w, { ...base, ease: 3 }), 2);
  equal(M.effectiveLevel(w, { ...base, level: 2, ease: 3 }), 1);
  equal(M.effectiveLevel(w, { ...base, legend: true }), 8);
  equal(M.effectiveLevel(w, { ...base, level: 5, ease: 3, finale: true, easeFloor: 3, story: 3 }), 3);
  equal(M.effectiveLevel(w, { ...base, level: 4, ease: 3, story: 1, easeFloor: 2 }), 2);
});

test('a failed stage: a line, one notch easier, bonus lost, 4 s beat, everything gone, cold respawn', () => {
  const { w, m } = tplWorld('c_distress', { seed: 13 });
  const A = { x: 0, y: 0, vx: 0, vy: 0 };
  S.missionAnchor(w, m, m.rt.at, A);
  w.player.x = A.x + 300; w.player.y = A.y; w.player.vx = A.vx; w.player.vy = A.vy;
  step(w, 0.2);
  equal(m.rt.state, 'active');
  const ward = ofMission(w, m).find((s) => s.tags.includes('ward'));
  ok(ward, 'the stuck freighter');
  const ev = [];
  killShip(w, ward, {});
  for (let i = 0; i < 30; i++) { simStep(w, blankControls(), DT); ev.push(...w.events); w.events.length = 0; }
  equal(m.rt.state, 'failed');
  ok(ev.some((e) => e.type === 'missionFail' && e.reason === 'ward'));
  equal(m.ease, 1); equal(m.fails, 1); equal(m.bonus, 'lost');
  for (let i = 0; i < Math.round(4.2 / DT); i++) { simStep(w, blankControls(), DT); w.events.length = 0; }
  // back to active at once (the crew never left), with a fresh freighter at 25% more hull
  equal(m.rt.state, 'active');
  const w2 = ofMission(w, m).find((s) => s.tags.includes('ward'));
  ok(w2 && w2.id !== ward.id);
  ok(w2.maxHp > ward.maxHp * 1.1, `${w2.maxHp} vs ${ward.maxHp} (one level down, then +25%)`);
});

test('a wipe-out rewinds to the checkpoint, cold, one notch easier, with nothing of the mission left', () => {
  const { w, m } = tplWorld('c_siege', { seed: 21 });
  const A = { x: 0, y: 0, vx: 0, vy: 0 };
  S.missionAnchor(w, m, m.rt.at, A);
  w.player.x = A.x + 1200; w.player.y = A.y;
  step(w, 0.2);
  // the generators fall: stage 2 is a checkpoint
  for (const g of ofMission(w, m).filter((s) => s.type === 'gen')) killShip(w, g, {});
  step(w, 2);
  equal(m.stage, 1); equal(m.cp, 1);
  killShip(w, w.player, {});
  step(w, 4);
  equal(m.stage, 1); equal(m.fails, 1); equal(m.ease, 1); equal(m.bonus, 'lost');
  equal(m.rt.cold, false, 'reactivated cold (arriveR 0) right after the tow');
  ok(ofMission(w, m).some((s) => s.type === 'outpost'), 'the respawn list put the keep back');
  ok(!ofMission(w, m).some((s) => s.type === 'gen'), 'without generators');
});

test('a wipe-out during a failed stage\'s 4 s beat is the same attempt: one notch, one fail', () => {
  const { w, m } = tplWorld('c_distress', { seed: 13 });
  const A = { x: 0, y: 0, vx: 0, vy: 0 };
  S.missionAnchor(w, m, m.rt.at, A);
  w.player.x = A.x + 300; w.player.y = A.y; w.player.vx = A.vx; w.player.vy = A.vy;
  step(w, 0.2);
  killShip(w, ofMission(w, m).find((s) => s.tags.includes('ward')), {});
  step(w, 0.5);
  equal(m.rt.state, 'failed');
  equal(m.ease, 1); equal(m.fails, 1);
  M.missionOnRespawn(w);
  equal(m.ease, 1, 'no second notch'); equal(m.fails, 1, 'no second fail');
  equal(m.stage, m.cp); equal(m.rt.state, 'pending'); equal(ofMission(w, m).length, 0);
  // a wipe-out in a stage that has not failed still counts
  M.missionOnRespawn(w);
  equal(m.ease, 2); equal(m.fails, 2);
});

test('an approach var is fixed on the crew\'s bearing when a stage activates, and survives a save unresolved', () => {
  const { w, m } = tplWorld('c_delivery', { seed: 3 });
  const dest = planetById(w, m.vars.dest);
  m.vars.Q = S.resolveVars(w, { vars: { dest: m.vars.dest, Q: { approach: 'dest', alt: 700 } } }, planetById(w, m.giverPlanet), w.rng, {}).Q;
  deepEqual(m.vars.Q, { approach: dest.id, alt: 700 });
  const X = { x: 0, y: 0, vx: 0, vy: 0 };
  S.missionAnchor(w, m, 'Q', X);
  ok(Math.hypot(X.x - dest.x, X.y - dest.y) < 1, 'until it activates, the planet itself');
  w.player.x = dest.x + 3000; w.player.y = dest.y;
  m.rt.dyn = {};
  S.resolveDyn(w, m);
  const q = m.rt.dyn.Q;
  ok(q && q.a === dest.id && Math.abs(Math.atan2(q.oy, q.ox)) < 0.05 && Math.abs(Math.hypot(q.ox, q.oy) - dest.radius - 700) < 1, JSON.stringify(q));
  S.missionAnchor(w, m, 'Q', X);
  ok(Math.abs(Math.hypot(X.x - dest.x, X.y - dest.y) - dest.radius - 700) < 1);
  const o = JSON.parse(JSON.stringify(M.stripMission(m)));
  ok(M.reviveMission(w, o), 'an unresolved approach var survives the save');
});

test('props: pickups drift inside their scatter; orbiting eggs circle at the Kepler rate; rocks stay in their circle', () => {
  const w = fresh();
  const pl = planetById(w, 'hopperion');
  const egg = P.addProp(w, { kind: 'pickup', orbit: { planet: pl.id, r: pl.radius + 300, ang0: 0 }, missionId: 99, tag: 'pod' });
  const crate = P.addProp(w, { kind: 'pickup', anchor: { a: pl.id, ox: 1500, oy: 0 }, ox: 0, oy: 0, cx: 0, cy: 0, drift: 15, scatter: 100, dvx: 15, dvy: 0, missionId: 99 });
  const rock = P.addProp(w, { kind: 'rock', anchor: { a: pl.id, ox: 3000, oy: 0 }, ox: 0, oy: 0, dvx: 80, dvy: 0, circleR: 300, missionId: 99 });
  for (let i = 0; i < 60 * 30; i++) { P.updateProps(w, DT); w.t += DT; }
  ok(Math.abs(Math.hypot(egg.x - pl.x, egg.y - pl.y) - (pl.radius + 300)) < 1);
  ok(Math.hypot(crate.ox, crate.oy) < 100 + 2, `${crate.ox}`);
  ok(Math.hypot(rock.ox, rock.oy) <= 300 + 80 * DT * 61, `${rock.ox},${rock.oy}`);
  P.removeMissionProps(w, 99);
  equal(w.props.length, 0);
});

test('spawn specs: level tables, ship lists, [out, tangent] offsets, layouts, MT keys', () => {
  const { w, m } = tplWorld('c_battle', { seed: 30 });
  m.rt.L = 5; m.rt.at = 'A';
  const ids = S.spawnSpecs(w, m, [
    { ship: { 1: 'scout', 4: 'frigate' }, team: 'E', tag: 'a', at: 'A' },
    { ship: ['fighter', 'scout'], team: 'E', tag: 'b', at: 'A', off: [300, 0] },
    { ship: 'scout', n: [1, 1, 1, 1, 3, 3, 3, 3], team: 'E', tag: 'c', at: 'A', layout: { circle: 600, dir: -1 }, speed: 50 },
    { ship: 'freighter', team: 'P', tag: 'ward', at: 'A', hpMul: 'ward' },
    { ship: 'scout', minL: 6, team: 'E', tag: 'never', at: 'A' },
  ], 0, m.rt.lrng || w.rng);
  const by = (t) => ids.map((id) => w.byId.get(id)).filter((s) => s.tags.includes(t));
  equal(by('a')[0].type, 'frigate');
  deepEqual(by('b').map((s) => s.type), ['fighter', 'scout']);
  equal(by('c').length, 3);
  ok(by('c').every((s) => s.ai.mode === 'haul' && s.ai.route.length >= 12), 'circlers haul round their circle');
  equal(by('never').length, 0);
  ok(by('ward')[0].maxHp > 200, 'ward hull x MT.wardHp');
  ok(ids.every((id) => m.rt.ids.has(id)));
});

test('a carried stage keeps its cast and relabels it; a cleared one sends ships home and removes structures', () => {
  const { w, m } = tplWorld('c_siege', { seed: 17 });
  const A = { x: 0, y: 0, vx: 0, vy: 0 };
  S.missionAnchor(w, m, m.rt.at, A);
  w.player.x = A.x + 1200; w.player.y = A.y;
  step(w, 0.2);
  const keep = ofMission(w, m).find((s) => s.type === 'outpost');
  const guards = ofMission(w, m).filter((s) => s.tags.includes('guard'));
  for (const g of ofMission(w, m).filter((s) => s.type === 'gen')) killShip(w, g, {});
  step(w, 2);
  equal(m.stage, 1);
  equal(keep.stage, 1, 'carried into the keep stage');
  ok(guards.filter((g) => g.alive).every((g) => g.stage === 1));
  killShip(w, keep, {});
  step(w, 0.5);
  equal(w.c.mission, null, 'settled');
  ok(guards.filter((g) => g.alive && !g.gone).every((g) => g.team === 'N' && g.ai.mode === 'leave' && g.missionId === null));
  ok(!w.ships.some((s) => s.type === 'turret' && s.missionId === m.uid), 'turrets removed at once');
});

// 30 1.9: a notch of ease makes the friends sturdier (+25% hull), never a lower level's smaller ship or level gate.
// Every convoy and ward of every template, at each level of its range, spawned after a tow at ease 0 and ease 1.
const isFriendSpec = (sp) => sp && sp.team === 'P' && [].concat(sp.tag || []).some((t) => t === 'convoy' || t === 'ward');
function friendHp(T, i, L, ease) {
  const { w, m } = missionWorld(T.id, { seed: 5, level: L });
  m.cp = i; m.stage = i;
  M.missionOnRespawn(w);
  m.ease = ease;
  w.events.length = 0;
  for (let k = 0; k < 120 && m.rt.state !== 'active'; k++) { atMission(w, m); simStep(w, blankControls(), DT); w.events.length = 0; w.dialog = null; }
  const fr = missionShips(w, m).filter((s) => s.team === 'P' && (s.tags.includes('convoy') || s.tags.includes('ward')));
  return { hp: fr.reduce((a, s) => a + s.maxHp, 0), n: fr.length, L: m.rt.L, active: m.rt.state === 'active' };
}
test('helping hand: one notch of ease gives every convoy and ward 25% more hull at its own level (30 1.9)', () => {
  const bad = [];
  let seen = 0;
  for (const T of Object.values(MISSIONS)) {
    const stages = T.stages.map((st, i) => ([...(st.spawn || []), ...(st.respawn || [])].some(isFriendSpec) ? i : -1)).filter((i) => i >= 0);
    if (!stages.length) continue;
    const [lo, hi] = T.lv || [T.level || 3, T.level || 3];
    for (const i of stages) {
      for (let L = Math.max(2, lo); L <= hi; L++) {
        const a = friendHp(T, i, L, 0), b = friendHp(T, i, L, 1);
        if (!a.active || !b.active || !a.n) { bad.push(`${T.id} stage ${i} L${L}: no friend (${a.n}/${b.n}, ${a.active}/${b.active})`); continue; }
        seen++;
        if (b.hp < 1.25 * a.hp - 1.01 * a.n) bad.push(`${T.id} stage ${i} L${L}: ${Math.round(a.hp)} -> ${Math.round(b.hp)} at ease 1 (L${a.L} -> L${b.L})`);
      }
    }
  }
  ok(seen >= 10, `${seen} cases`);
  deepEqual(bad, []);
});

// After the tow (30 1.9) the mission rewinds to its checkpoint; a stage the crew had already done comes back done at
// once and says nothing: no banner and no intro line for it, only the stage the crew was on.
test('a tow back to the checkpoint replays a finished stage without its banner or lines', () => {
  const { w, m } = tplWorld('c_patrol', { seed: 11, level: 2 });
  const T = MISSIONS.c_patrol, evs = [];
  const run = (secs, place) => { for (let k = 0, n = Math.round(secs / DT); k < n; k++) { if (place) atMission(w, m); simStep(w, blankControls(), DT); evs.push(...w.events); w.events.length = 0; w.dialog = null; } };
  m.keep.rings = { g: 4 }; // every ring flown (sticky)
  for (let k = 0; k < 10 && m.stage < 1; k++) run(0.5, true);
  equal(m.stage, 1, 'on to the nibblers');
  run(0.5, true);
  equal(m.rt.state, 'active');
  equal(m.cp, 0, 'the nibblers are no checkpoint');
  evs.length = 0;
  killShip(w, w.player, {});
  for (let k = 0; k < 40 && m.stage !== 0; k++) run(0.25, false);
  for (let k = 0; k < 40 && !(m.stage === 1 && m.rt.state === 'active'); k++) run(0.25, true);
  equal(m.stage, 1); equal(m.rt.state, 'active'); equal(m.ease, 1);
  const stages = evs.filter((e) => e.type === 'missionStage').map((e) => e.idx);
  deepEqual(stages, [1], 'only the stage the crew was on gets its banner again');
  const lines = evs.filter((e) => e.type === 'msg').map((e) => e.text);
  ok(!lines.includes(T.stages[0].say.start), `the rings line is not said again: ${JSON.stringify(lines)}`);
  ok(lines.includes(T.stages[1].say.start), 'the nibblers line is');
});
