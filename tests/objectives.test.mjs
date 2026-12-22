// Objectives, complications and the hint on real missions (30 1.6 to 1.11, 2.4, 2.5): stealth rings, suspicion
// and both alarm paths, delayed and level-gated comps, flares, the hint's shape for every primitive, Belt Run mine
// pairs, clouds, bonus kinds and a forced-fail retry. Run: node tests/objectives.test.mjs
import { test, assert } from './lib/harness.mjs';
import { newWorld, simStep, DT } from '../src/sim/game.js';
import { buildScenario } from '../src/sim/scenarios.js';
import { missionAnchor } from '../src/sim/spawns.js';
import { missionHint, stripMission, reviveMission } from '../src/sim/missions.js';
import { MISSIONS, MT } from '../src/sim/missiondata.js';
import { blankControls } from '../src/sim/crew.js';
import { noiseOf } from '../src/sim/complications.js';
import { BONUSES, fastTime } from '../src/sim/objectives.js';
import { damageShip } from '../src/sim/damage.js';
import { radarRange, lockRange } from '../src/sim/core.js';

const P = { x: 0, y: 0, vx: 0, vy: 0 };
function mission(tpl, o = {}) {
  for (let seed = o.seed || 7; seed < (o.seed || 7) + 20; seed++) {
    const w = newWorld(seed);
    const info = buildScenario(w, { kind: 'tpl', tpl, ...o });
    if (info && info.mission) return { w, m: info.mission };
  }
  throw new Error('no offer for ' + tpl);
}
const step = (w, n = 1, c = blankControls()) => { for (let i = 0; i < n; i++) simStep(w, c, DT); w.events.length = 0; };
function teleport(w, m, ref, dx = 0, dy = 0) {
  missionAnchor(w, m, ref, P);
  const p = w.player; p.x = P.x + dx; p.y = P.y + dy; p.vx = P.vx; p.vy = P.vy;
}
const mine = (w, m) => w.ships.filter((s) => s.missionId === m.uid && s.alive);
function power(s, g, e, sh, r) { s.power.guns = g; s.power.engines = e; s.power.shields = sh; s.power.radar = r; }

test('stealth: rings shrink when quiet, suspicion rises inside and the alarm wakes the guards', () => {
  const { w, m } = mission('men_quiet', { level: 3 });
  teleport(w, m, 'P', 1800, 0);
  step(w, 2);
  assert.equal(m.rt.state, 'active');
  const guards = mine(w, m).filter((s) => s.sentry);
  assert.ok(guards.length >= 4, 'outpost, turrets, scouts');
  assert.ok(guards.every((s) => s.team === 'N'));
  const scout = guards.find((s) => s.type === 'scout');
  const p = w.player;
  power(p, 3, 3, 0, 0);
  step(w, 40);
  assert.ok(Math.abs(scout.sentry.rNow - 600) < 1, `loud ring ${scout.sentry.rNow}`);
  power(p, 0, 1, 2, 3);
  assert.equal(noiseOf(p, w), 1);
  step(w, 15); // 0.25 s: half way
  assert.ok(scout.sentry.rNow < 600 && scout.sentry.rNow > 210, `easing ${scout.sentry.rNow}`);
  step(w, 30);
  assert.ok(Math.abs(scout.sentry.rNow - 600 * MT.quietRing) < 1, `quiet ring ${scout.sentry.rNow}`);
  const h = missionHint(w);
  assert.ok(h.noise && h.noise.now === 1 && h.noise.max === MT.quietNoise);
  assert.ok(h.holdFire);
  assert.ok(h.look.length >= 3);
  assert.deepEqual([...w.lookable].sort(), [...h.look].sort());
  assert.ok(h.markers.some((k) => k.kind === 'sensor'));
  // sit inside a ring: suspicion rises at dt / detectSecs
  p.x = scout.x + 50; p.y = scout.y; p.vx = scout.vx; p.vy = scout.vy;
  const s0 = m.rt.stealth.susp;
  step(w, 30);
  const det = m.rt.stealth.detectSecs;
  assert.ok(m.rt.stealth.susp > s0 + 0.4 / det, `susp ${m.rt.stealth.susp}`);
  for (let i = 0; i < 400 && !m.alarm; i++) { p.x = scout.x + 30; p.y = scout.y; p.vx = scout.vx; p.vy = scout.vy; step(w, 1); }
  assert.ok(m.alarm, 'alarm');
  assert.ok(guards.every((s) => !s.alive || s.team === 'E'), 'guards woke');
  assert.ok(guards.filter((s) => s.ai && !s.immovable).every((s) => s.ai.mode === 'hunt' || !s.alive));
  step(w, 2);
  const h2 = missionHint(w);
  assert.equal(h2.noise, null); assert.equal(h2.holdFire, false); assert.equal(h2.look.length, 0);
  assert.equal(w.lookable.length, 0);
});

test('stealth: a player hit on a sentry raises the alarm at once', () => {
  const { w, m } = mission('men_quiet', { level: 3 });
  teleport(w, m, 'P', 1800, 0);
  step(w, 2);
  const scout = mine(w, m).find((s) => s.type === 'scout' && s.sentry);
  damageShip(w, scout, 5, { src: w.player, x: scout.x, y: scout.y });
  assert.equal(w.alarmHit, scout);
  step(w, 1);
  assert.ok(m.alarm);
});

test('comps: delay, level gates and every trigger kind the templates use', () => {
  const { w, m } = mission('st_fan_3', { cls: 3 });
  // jump to the charge stage: stage 0 is goto the banner
  teleport(w, m, 'F');
  w.player.vx = P.vx; w.player.vy = P.vy;
  step(w, 200);
  if (m.stage === 0) { teleport(w, m, 'F'); step(w, 300); }
  assert.equal(m.stage, 1, 'charge stage');
  step(w, 100);
  const boss = mine(w, m).find((s) => s.type === 'flagship');
  assert.ok(boss);
  const st = MISSIONS.st_fan_3.stages[1];
  const idx = (pred) => st.comps.findIndex(pred);
  const horn2 = idx((c) => c.type === 'allies' && c.delay), taunt = idx((c) => c.type === 'taunt');
  boss.hp = boss.maxHp * 0.49;
  step(w, 2);
  assert.equal(m.rt.comps[horn2].state, 'delay', 'waiting out the 5 s delay');
  step(w, 60 * 5 + 5);
  assert.ok(m.rt.comps[horn2].fired && m.rt.comps[horn2].ids && m.rt.comps[horn2].ids.length === 1, 'Dolga arrived');
  // one reader of `when` and `delay` (complications.js): every comp that went off went off once
  st.comps.forEach((c, i) => { const cs = m.rt.comps[i]; if (!c.every) assert.equal(cs.n, cs.fired ? 1 : 0, `${c.type} ${i}: n ${cs.n}`); });
  assert.ok(['run', 'done'].includes(m.rt.comps[taunt].state));
  const dolga = w.byId.get(m.rt.comps[horn2].ids[0]);
  assert.equal(boss.ai.target, dolga.id, 'the boss is taunted');
});

test('flare: warns, then hits from the sun on the arc facing it; hint focus sun and SUN SNEEZE', () => {
  const { w, m } = mission('men_survey', { level: 2 });
  teleport(w, m, 'S2');
  step(w, 3);
  assert.equal(m.rt.state, 'active');
  const h = missionHint(w);
  assert.equal(h.timer && h.timer.label, 'SUN SNEEZE');
  const fi = MISSIONS.men_survey.stages[0].comps.findIndex((c) => c.type === 'flare');
  const cs = m.rt.comps[fi];
  let warned = false, flared = false, sunFocus = false;
  for (let i = 0; i < 60 * 20; i++) {
    teleport(w, m, 'S2');
    simStep(w, blankControls(), DT);
    for (const ev of w.events) { if (ev.type === 'flareWarn') warned = true; if (ev.type === 'flare') flared = true; }
    w.events.length = 0;
    if (cs.phase === 'warn' || cs.phase === 'burn') { const h2 = missionHint(w); if (h2.focus === 'sun' && h2.advice.eng === 'Flare! Shield toward the sun') sunFocus = true; }
  }
  assert.ok(warned && flared && sunFocus);
  assert.ok(cs.done >= 1);
});

test('hint: every primitive gives a sentence, a verb, a point and mutable power pairs', () => {
  for (const tpl of ['c_delivery', 'c_patrol', 'c_convoy', 'c_distress', 'c_siege', 'men_inspect', 'hop_egghunt', 'bambu_pillow', 'griz_honey', 'quill_lamp', 'fan_duel', 'scal_beltrun', 'pir_heist']) {
    const T = MISSIONS[tpl];
    const { w, m } = mission(tpl, { level: T.lv[0] });
    teleport(w, m, (T.stages[0].at || 'giverPlanet'));
    step(w, 3);
    const h = missionHint(w);
    assert.ok(h && h.text && h.verb && h.point, tpl);
    assert.ok(Array.isArray(h.power) && !Object.isFrozen(h.power) && h.power.every((p) => Array.isArray(p) && !Object.isFrozen(p)), tpl + ' power');
    assert.ok(!h.power.length || typeof h.power[0][0] === 'string');
    assert.ok(Number.isFinite(h.prog) && Number.isFinite(h.radius), tpl);
    for (const k of h.markers) assert.ok(Number.isFinite(k.x) && Number.isFinite(k.y) && k.kind, tpl + ' marker');
    for (const a of h.avoid) assert.ok(Number.isFinite(a.r), tpl + ' avoid');
    assert.ok(h.avoid.length <= 12 && h.targets.length <= 6, tpl);
    for (const role of ['helm', 'weapons', 'eng']) if (h.advice[role]) assert.ok(h.advice[role].length <= 36 && !h.advice[role].includes('{'), `${tpl} ${role}: ${h.advice[role]}`);
    assert.ok(!h.text.includes('{'), tpl + ' ' + h.text);
  }
});

test('mines: pairs sit off either side of the Belt Run gates; hint lists them', () => {
  const { w, m } = mission('scal_beltrun', { level: 1 });
  teleport(w, m, 'G1');
  step(w, 3);
  const mines = w.kegs.filter((e) => e.mine && e.missionId === m.uid);
  assert.equal(mines.length, 12);
  for (const g of ['G4', 'G5', 'G6', 'G7', 'G8', 'G9']) {
    missionAnchor(w, m, g, P);
    const near = mines.filter((e) => Math.abs(Math.hypot(e.x - P.x, e.y - P.y) - 300) < 2);
    assert.equal(near.length, 2, g);
  }
  w.player.power.radar = 2;
  step(w, 1);
  const h = missionHint(w);
  assert.ok(h.markers.filter((k) => k.kind === 'mine').length === 12);
  assert.ok(h.timer && h.timer.kind === 'hard' && h.timer.label === 'TIME LEFT');
});

test('cloud: ships inside get inCloud; a dark cloud lit hole is clear', () => {
  const { w, m } = mission('quill_lamp', { level: 2 });
  teleport(w, m, 'A', 300, 0);
  step(w, 3);
  assert.ok(w.player.inCloud, 'in the dark cloud');
  const zones = w.props.filter((p) => p.kind === 'zone' && p.missionId === m.uid);
  assert.equal(zones.length, 1);
});

test('cloud: radar range halved and the lock capped at MT.cloudLock inside; clear outside and in a lit hole', () => {
  const { w, m } = mission('quill_lamp', { level: 2 });
  const s = w.player;
  power(s, 1, 1, 1, 3);
  teleport(w, m, 'A', 2600, 0);
  step(w, 2);
  const clear = radarRange(s);
  assert.ok(!s.inCloud && clear > 1400 * 2, `outside: ${clear}`);
  assert.equal(lockRange(s), Math.min(2400, clear));
  teleport(w, m, 'A', 300, 0);
  step(w, 2);
  assert.ok(s.inCloud);
  assert.ok(Math.abs(radarRange(s) - clear * MT.cloudRadar) < 1e-6, `inside: ${radarRange(s)} vs ${clear}`);
  assert.ok(lockRange(s) <= MT.cloudLock, `lock ${lockRange(s)}`);
  // a dark cloud with a lit hole (the lamp's second stage): no penalty within litR
  const z = w.props.find((p) => p.kind === 'zone' && p.missionId === m.uid);
  z.litR = 900;
  step(w, 2);
  assert.ok(!s.inCloud, 'in the lit hole');
  assert.equal(radarRange(s), clear);
  assert.equal(lockRange(s), Math.min(2400, clear));
});

test('bonus kinds: lose the moment impossible, won at the end', () => {
  const t = {}, emitted = [];
  const w = { events: { push: (e) => emitted.push(e) }, player: { alive: true, hp: 40, maxHp: 100 }, ships: [], props: [], t: 0, tally: { flare: 0 } };
  const m = { tpl: 'c_siege', uid: 1, stage: 0, bonus: 'open', bonusText: 'x', bonusGold: 5, rt: { t: 1 }, vars: {} };
  BONUSES.hull.track(w, m, { frac: 0.5 }, t, DT);
  assert.equal(m.bonus, 'lost'); assert.equal(emitted[0].won, false);
  const m2 = { ...m, bonus: 'open' };
  BONUSES.noHazard.track(w, m2, { why: 'flare' }, {}, DT);
  w.tally.flare = 3;
  const t2 = { base: 0 };
  BONUSES.noHazard.track(w, m2, { why: 'flare' }, t2, DT);
  assert.equal(m2.bonus, 'lost');
  // a whole-mission clock is the mission's active time (the framework adds dt to m.time before the tracker runs)
  const m3 = { ...m, bonus: 'open', vars: { par: 30 }, time: 0 };
  const t3 = {};
  m3.time += 20; BONUSES.fast.track(w, m3, { secs: 'par', stage: null }, t3, 20);
  assert.equal(m3.bonus, 'open'); assert.ok(BONUSES.fast.won(w, m3, { secs: 'par', stage: null }, t3));
  m3.time += 20; BONUSES.fast.track(w, m3, { secs: 'par', stage: null }, t3, 20);
  assert.equal(m3.bonus, 'lost');
});

test('hint markers: two worlds stepped in turn keep their own markers', () => {
  const a = mission('c_patrol', { level: 1 }), b = mission('hop_egghunt', { level: 1 });
  step(a.w, 1);
  const ha = missionHint(a.w), snap = JSON.stringify(ha.markers.map((k) => [k.kind, Math.round(k.x), Math.round(k.y), k.label]));
  assert.ok(ha.markers.length > 0, 'c_patrol shows its rings');
  step(b.w, 1);
  const hb = missionHint(b.w);
  assert.ok(hb.markers.length > 0, 'the egg hunt shows its eggs');
  assert.equal(JSON.stringify(ha.markers.map((k) => [k.kind, Math.round(k.x), Math.round(k.y), k.label])), snap);
  assert.ok(!ha.markers.some((k) => hb.markers.includes(k)), 'no marker object is shared');
});

test('bonus fast: the clock is saved state, so a save and load mid-stage does not restart it', () => {
  // a stage clock (c_patrol: the rings in 45 s) rides in m.keep with the sticky gates
  const { w, m } = mission('c_patrol', { level: 1 });
  const b = MISSIONS.c_patrol.bonus, st = MISSIONS.c_patrol.stages[m.stage];
  assert.equal(st.id, b.stage);
  teleport(w, m, m.rt.at);
  step(w, 60 * 6);
  assert.equal(m.rt.state, 'active');
  const before = fastTime(m, b);
  assert.ok(before > 4, `clock ${before}`);
  const w2 = newWorld(99);
  buildScenario(w2, { kind: 'tpl', tpl: 'c_patrol', level: 1 });
  const m2 = reviveMission(w2, JSON.parse(JSON.stringify(stripMission(m))));
  assert.equal(fastTime(m2, b), before);
  // a whole-mission clock is m.time, which the save carries
  const d = mission('c_delivery', { level: 1 });
  d.m.time = 37.5;
  const d2 = reviveMission(newWorld(5), JSON.parse(JSON.stringify(stripMission(d.m))));
  assert.equal(fastTime(d2, MISSIONS.c_delivery.bonus), 37.5);
});

test('retry: a forced fail removes nothing of ours that lingers; ease rises; bonus lost', () => {
  const { w, m } = mission('c_convoy', { level: 2 });
  teleport(w, m, 'R1');
  step(w, 3);
  for (const s of mine(w, m).filter((s) => (s.tags || []).includes('convoy'))) s.hp = 0, s.alive = false;
  step(w, 3);
  assert.equal(m.rt.state, 'failed');
  assert.equal(m.ease, 1); assert.equal(m.bonus, 'lost');
});

