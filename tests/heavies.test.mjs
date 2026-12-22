// Heavy weapons, kegs and mission mines (10 4.8 to 4.12, 11.3 item 12, the heavies part of item 7).
// Run: node tests/heavies.test.mjs
// Most tests drive fireHeavy and the four list updates directly (in tick order) on still targets with no
// shields and no armor, so the numbers below are 10-combat's tables with nothing else mixed in.
import { test, assert } from './lib/harness.mjs';
import { createWorld, stepWorld, updateBodies } from '../src/sim/world.js';
import { makeShip, refreshStats } from '../src/sim/ships.js';
import { spawnShip } from '../src/sim/enemies.js';
import { killShip, knockOut } from '../src/sim/damage.js';
import { useManeuver } from '../src/sim/gadgets.js';
import { TECH, COMBAT_LINES } from '../src/sim/techdata.js';
import { MT } from '../src/sim/missiondata.js';
import { TUNE } from '../src/sim/data.js';
import { DT, heft } from '../src/sim/core.js';
import {
  fireHeavy, updateRockets, updateTorps, updateKegs, updateFlames, addMine, strikeEntry, popRocket, wellPull, removeMissionMines, wildfire,
} from '../src/sim/heavies.js';

// Open space between the sun's heat ring and the inner planets: nothing here blocks or pulls during a test.
const X0 = 0, Y0 = -1800;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const ev = (w, type) => w.events.filter((e) => e.type === type);

// The crew's ship (Tri-Cannon: K 1, GUNS 2, so gunsDmgMul is 1 and damage is the table value).
function crew(w, id, mk = 1, o = {}) {
  const s = makeShip(w, {
    hull: o.hull || 'tricannon', isPlayer: true, team: 'P', x: o.x ?? X0, y: o.y ?? Y0, a: o.a ?? 0,
    tech: { heavy: id ? { id, mk } : null, defense: o.defense || null, drive: o.drive || null },
  });
  s.ctl.aim = o.a ?? 0;
  w.player = s;
  return s;
}

// A still target with no shields, no armor and lots of hull (no AI, so nothing moves it but the weapons).
function dummy(w, x, y, o = {}) {
  return makeShip(w, {
    hull: 'tricannon', type: o.type || 'fighter', team: o.team || 'E', x, y, a: o.a ?? Math.PI,
    maxHp: o.hp ?? 5000, shCapBase: 0, armor: 0, radius: o.radius, immovable: !!o.immovable,
  });
}

// Steps the heavies' part of the tick (10 11.1 step 3 order) for secs; each() runs first in every step.
function tick(w, secs, each) {
  for (let i = 0, n = Math.round(secs / DT); i < n; i++) {
    w.t += DT;
    updateBodies(w);
    if (each) each();
    updateRockets(w, DT); updateTorps(w, DT); updateKegs(w, DT); updateFlames(w, DT);
  }
}

// Steps until the predicate holds (or secs run out); returns the sim time it first held, or null.
function until(w, secs, pred, each) {
  for (let i = 0, n = Math.round(secs / DT); i < n; i++) {
    tick(w, DT, each);
    if (pred()) return w.t;
  }
  return null;
}

const rocket = (w, o) => {
  const r = { id: w.nextId++, x: 0, y: 0, a: 0, speed: 300, vmax: 370, turn: 2.1, life: 5, dmg: 10, mk: 1, target: null, sub: null,
    decoy: null, blind: 0, think: 0.3, idx: 0, volley: 0, src: { srcTeam: 'E', fromPlayer: false, spar: false }, team: 'E', player: false, ...o };
  w.rockets.push(r);
  return r;
};
const bubble = (w, o) => {
  const b = { id: w.nextId++, x: 0, y: 0, vx: 0, vy: 0, life: 2, soak: 18, soakMax: 18, dmg: 20, mk: 1, lockId: null,
    src: { srcTeam: 'E', fromPlayer: false, spar: false }, team: 'E', player: false, ...o };
  w.bubbles.push(b);
  return b;
};

// ---------------------------------------------------------------- shared rules (10 4.8)

test('denied: none, offline, stunned, cooldown, energy and ordnance, each costing nothing', () => {
  const w = createWorld(3);
  w.c = { ordnance: 1 };
  const bare = crew(w, null);
  assert.equal(fireHeavy(w, bare), false);
  assert.equal(ev(w, 'denied').at(-1).reason, 'none');

  const p = crew(w, 'singularity', 1);
  knockOut(w, p, 'heavy');
  assert.equal(fireHeavy(w, p), false);
  assert.equal(ev(w, 'denied').at(-1).reason, 'offline');
  const st = p.stations.find((q) => q.id === 'heavy');
  st.offline = false; st.integ = 100;

  p.stunT = 1;
  assert.equal(fireHeavy(w, p), false);
  assert.equal(ev(w, 'denied').at(-1).reason, 'stunned');
  p.stunT = 0;

  p.energy = TECH.singularity.energy - 1;
  assert.equal(fireHeavy(w, p), false);
  assert.equal(ev(w, 'denied').at(-1).reason, 'energy');
  assert.equal(p.energy, TECH.singularity.energy - 1);
  p.energy = 100;

  assert.ok(fireHeavy(w, p));
  assert.equal(p.energy, 100 - TECH.singularity.energy);
  assert.equal(w.c.ordnance, 0);
  assert.equal(p.heavy.cd, TECH.singularity.cd);
  assert.equal(p.heavy.cdMax, TECH.singularity.cd);
  assert.equal(fireHeavy(w, p), false); // a second press while the torpedo flies is an ordinary cooldown
  assert.equal(ev(w, 'denied').at(-1).reason, 'cooldown');
  assert.equal(w.torps.length, 1);

  p.heavy.cd = 0;
  assert.equal(fireHeavy(w, p), false);
  assert.equal(ev(w, 'denied').at(-1).reason, 'ordnance');
  assert.equal(p.heavy.cd, 0);
  assert.ok(ev(w, 'denied').every((e) => e.what === 'heavy' && e.player === true));
});

test('denied lines: to weapons from COMBAT_LINES, once per 4 s per reason; stunned and none are silent', () => {
  const w = createWorld(3);
  w.c = { ordnance: 0 };
  const p = crew(w, 'kegs', 1);
  const lines = () => ev(w, 'msg').map((m) => m.text);
  for (let i = 0; i < 3; i++) fireHeavy(w, p);
  assert.equal(ev(w, 'denied').length, 3);
  assert.deepEqual(lines(), [COMBAT_LINES['denied.heavy.ordnance'].text]);
  assert.equal(ev(w, 'msg')[0].role, 'weapons');
  assert.equal(lines()[0], 'Out of ordnance! Buy more at a planet\'s Stores.');
  w.t += 4.1;
  fireHeavy(w, p);
  assert.equal(lines().length, 2);
  p.stunT = 1; fireHeavy(w, p); p.stunT = 0;
  fireHeavy(w, crew(w, null));
  assert.equal(lines().length, 2);
  for (const r of ['offline', 'cooldown', 'energy', 'ordnance']) {
    const l = COMBAT_LINES[`denied.heavy.${r}`];
    assert.ok(l && l.role === 'weapons' && l.text.length <= 64, r);
  }
});

test('heavy damage scale: crew table x K x GUNS power; AI table x K x aiHeavyMul x dmgMul x heavyMul', () => {
  const w = createWorld(3);
  const p = crew(w, 'kegs', 1);
  fireHeavy(w, p);
  assert.ok(near(w.kegs[0].dmg, 70));
  const big = crew(w, 'kegs', 1, { hull: 'men3', x: X0 + 500 });
  big.power.guns = 4;
  fireHeavy(w, big);
  assert.equal(big.K, 4);
  assert.ok(near(w.kegs[1].dmg, 70 * 4 * 1.3));
  const ai = spawnShip(w, 'frigate', 'pirates', 'E', X0 - 500, Y0, 6);
  assert.equal(ai.tech.heavy.id, 'kegs');
  const before = ai.energy;
  assert.ok(fireHeavy(w, ai));
  assert.ok(near(w.kegs[2].dmg, 70 * ai.K * TUNE.aiHeavyMul * ai.dmgMul * ai.heavyMul));
  assert.equal(ai.energy, before); // AI ships spend no energy and no ordnance
});

test('AI cooldowns: frigates x 1.6, flagships x 1.25; AI kegs one every 4 s, flagship rows of 3 every 10 s', () => {
  const w = createWorld(3);
  const cases = [['frigate', 'men', 14 * 1.6], ['frigate', 'plush', 9 * 1.6], ['frigate', 'fantasy', 10 * 1.6], ['frigate', 'pirates', 4],
    ['flagship', 'men', 14 * 1.25], ['flagship', 'plush', 9 * 1.25], ['flagship', 'fantasy', 10 * 1.25], ['flagship', 'pirates', 10]];
  let x = X0;
  for (const [type, f, cd] of cases) {
    const s = spawnShip(w, type, f, 'E', (x += 700), Y0 + 3000, 6);
    assert.ok(fireHeavy(w, s), `${type} ${f}`);
    assert.ok(near(s.heavy.cd, cd), `${type} ${f}: ${s.heavy.cd}`);
  }
  assert.equal(w.kegs.filter((k) => k.owner === w.ships.at(-1).id).length, TECH.kegs.ai.row);
});

test('a full list skips the spawn and charges nothing (4 torpedoes)', () => {
  const w = createWorld(3);
  w.c = { ordnance: 9 };
  for (let i = 0; i < 4; i++) assert.ok(fireHeavy(w, crew(w, 'singularity', 1, { y: Y0 + i * 200 })));
  const p = crew(w, 'singularity', 1, { y: Y0 + 900 });
  assert.equal(fireHeavy(w, p), false);
  assert.equal(w.torps.length, 4);
  assert.equal(p.energy, 100);
  assert.equal(p.heavy.cd, 0);
  assert.equal(w.c.ordnance, 5);
});

// ---------------------------------------------------------------- singularity (10 4.9)

test('singularity: implosion 110 / 132 / 154 at the centre, wells 360 / 400 / 440, blasts 180 / 200 / 220', () => {
  for (const [mk, dmg, R, B] of [[1, 110, 360, 180], [2, 132, 400, 200], [3, 154, 440, 220]]) {
    const w = createWorld(3);
    const p = crew(w, 'singularity', mk);
    const t = dummy(w, X0 + 300, Y0);
    assert.ok(fireHeavy(w, p));
    tick(w, 4);
    const open = ev(w, 'wellOpen'), imp = ev(w, 'implode');
    assert.equal(open.length, 1);
    assert.equal(open[0].r, R);
    assert.equal(open[0].dur, 2.5);
    assert.equal(open[0].player, true);
    assert.equal(imp.length, 1);
    assert.equal(imp[0].r, B);
    assert.ok(near(imp[0].dmg, dmg));
    assert.equal(imp[0].n, 1);
    assert.ok(near(5000 - t.hp, dmg * 1.2, 1e-6), `mk ${mk}: ${5000 - t.hp}`); // dragged to the centre; vsHull 1.2
    assert.ok(t.stunT > 0);
    assert.equal(w.wells.length, 0);
  }
});

test('singularity: 360 u/s along the aim; fuse 600 with no lock, else the led lock distance clamped 200..900', () => {
  const w = createWorld(3);
  const p = crew(w, 'singularity', 1);
  fireHeavy(w, p);
  const k = w.torps[0], x0 = k.x;
  assert.ok(near(Math.hypot(k.vx, k.vy), 360));
  assert.ok(near(k.vx, 360));
  assert.equal(k.fuse, 600);
  tick(w, 1.6);
  assert.equal(w.torps.length, 1);
  tick(w, 0.1);
  assert.equal(w.torps.length, 0);
  assert.ok(Math.abs(w.wells[0].x - (x0 + 600)) <= 6.1);

  const fuseAt = (dx, vx) => {
    const v = createWorld(3), q = crew(v, 'singularity', 1), t = dummy(v, X0 + dx, Y0);
    t.vx = vx;
    v.lock = t; v.lockPoint = { x: t.x, y: t.y };
    fireHeavy(v, q);
    return v.torps[0].fuse;
  };
  assert.equal(fuseAt(120, 0), 200);
  assert.equal(fuseAt(1500, 0), 900);
  assert.ok(near(fuseAt(500, 0), 506, 1e-6)); // from the heavy mount, 6 u behind the centre
  const led = 506 / (1 - 100 / 360); // a target running straight away at 100 u/s
  assert.ok(near(fuseAt(500, 100), led, 1e-6), `${fuseAt(500, 100)} vs ${led}`);
});

test('singularity: opens near a ship it can hurt, or on a planet; a fifth well fizzles', () => {
  const w = createWorld(3);
  const p = crew(w, 'singularity', 1);
  dummy(w, X0 + 200, Y0 + 60);
  fireHeavy(w, p);
  tick(w, 0.6);
  assert.equal(w.wells.length, 1);
  assert.ok(Math.hypot(w.wells[0].x - (X0 + 200), w.wells[0].y - (Y0 + 60)) <= 26 + 50 + 6);

  const v = createWorld(3);
  const pl = v.planets.find((b) => b.id === 'whiskeron');
  const q = crew(v, 'singularity', 1, { x: pl.x - pl.radius - 100, y: pl.y });
  fireHeavy(v, q);
  tick(v, 0.5);
  assert.equal(v.wells.length, 1);
  assert.ok(Math.hypot(v.wells[0].x - pl.x, v.wells[0].y - pl.y) <= pl.radius + 10 + 6);

  const u = createWorld(3);
  for (let i = 0; i < 4; i++) { fireHeavy(u, crew(u, 'singularity', 1, { y: Y0 + i * 100 })); }
  tick(u, 1.8);
  assert.equal(u.wells.length, 4);
  u.torps.length = 0;
  fireHeavy(u, crew(u, 'singularity', 1, { y: Y0 + 1000 }));
  const sparks = ev(u, 'spark').length;
  tick(u, 1.8);
  assert.equal(u.wells.length, 4);
  assert.equal(ev(u, 'spark').length, sparks + 1);
});

test('singularity well: drags at pull x (1 - d / 2R) / heft, never past the centre; spares allies, structures, braced ships', () => {
  const w = createWorld(3);
  const p = crew(w, 'singularity', 1);
  fireHeavy(w, p);
  tick(w, 1.7);
  const wl = w.wells[0];
  assert.ok(wl);
  const foe = dummy(w, wl.x, wl.y + 200);
  const big = dummy(w, wl.x, wl.y - 200, { radius: 52 });
  const ally = dummy(w, wl.x + 200, wl.y, { team: 'P' });
  const neutral = dummy(w, wl.x - 200, wl.y, { team: 'N' });
  const fort = dummy(w, wl.x + 140, wl.y + 140, { immovable: true });
  const braced = dummy(w, wl.x - 140, wl.y - 140);
  braced.braceT = 2;
  const close = dummy(w, wl.x + 2, wl.y);
  tick(w, DT);
  const step = 300 * (1 - 0.5 * 200 / 360) * DT;
  assert.ok(near(wl.y + 200 - foe.y, step, 1e-9), `${wl.y + 200 - foe.y} vs ${step}`);
  assert.ok(near(big.y - (wl.y - 200), step / heft(big), 1e-9));
  assert.equal(ally.x, wl.x + 200);
  assert.ok(neutral.x > wl.x - 200); // the crew's well pulls neutrals too (harmlessly)
  assert.equal(fort.x, wl.x + 140);
  assert.equal(braced.x, wl.x - 140);
  assert.ok(near(close.x, wl.x) && near(close.y, wl.y)); // never past the centre
});

test('singularity well: bends hostile shots at 6 rad/s, swallows within 45 u; rockets chase the centre; mines are eaten whole', () => {
  const w = createWorld(3);
  const p = crew(w, 'singularity', 1);
  fireHeavy(w, p);
  tick(w, 1.7);
  const wl = w.wells[0];
  const shot = { x: wl.x + 100, y: wl.y + 100, vx: 0, vy: 500, team: 'E', kind: 'bolt' };
  assert.equal(wellPull(w, shot, DT), false);
  assert.ok(near(Math.hypot(shot.vx, shot.vy), 500, 1e-9));
  assert.ok(near(Math.atan2(shot.vy, shot.vx), Math.PI / 2 + 6 * DT, 1e-9));
  const pel = { x: wl.x + 30, y: wl.y, vx: 0, vy: 0, team: 'E', kind: 'pellet' };
  const friendly = { x: wl.x + 30, y: wl.y, vx: 10, vy: 0, team: 'P', kind: 'bolt' };
  assert.equal(wellPull(w, friendly, DT), false);
  assert.equal(friendly.vx, 10);
  assert.equal(wellPull(w, pel, DT), true);
  assert.equal(wl.eaten, 1);
  assert.equal(ev(w, 'wellSwallow').at(-1).kind, 'shot');
  const bub = { x: wl.x - 20, y: wl.y, vx: 0, vy: 100, soak: 18, team: 'E' };
  assert.equal(wellPull(w, bub, DT), true);
  assert.equal(ev(w, 'wellSwallow').at(-1).kind, 'bubble');

  rocket(w, { x: wl.x + 300, y: wl.y + 40, a: Math.PI, speed: 200, target: p.id });
  const m = addMine(w, { x: wl.x - 150, y: wl.y, dmg: 24 });
  tick(w, 0.8);
  assert.equal(w.rockets.length, 0);
  assert.ok(ev(w, 'wellSwallow').some((e) => e.kind === 'rocket'));
  assert.ok(!w.kegs.includes(m));
  assert.ok(ev(w, 'wellSwallow').some((e) => e.kind === 'mine'));
  assert.equal(ev(w, 'mineBoom').length, 0);
  assert.equal(ev(w, 'rocketPop').length, 0);
  assert.equal(wl.eaten, 4);
});

test('singularity implosion: full to 60 u surface, 40% at the rim; stun; pops rockets and bubbles; sets off kegs and mines', () => {
  const w = createWorld(3);
  const p = crew(w, 'singularity', 1);
  fireHeavy(w, p);
  tick(w, 1.7);
  const wl = w.wells[0];
  const mid = dummy(w, wl.x, wl.y + 120 + 26, { immovable: true }); // surface distance 120 of B 180
  const out = dummy(w, wl.x, wl.y - 181 - 26, { immovable: true });
  wl.t = wl.dur - 2 * DT;
  rocket(w, { x: wl.x + 100, y: wl.y + 100, a: 0, speed: 0, vmax: 0 });
  bubble(w, { x: wl.x - 100, y: wl.y + 100 });
  const m = addMine(w, { x: wl.x - 100, y: wl.y - 100, dmg: 24 });
  tick(w, 2 * DT);
  assert.equal(ev(w, 'implode').length, 1);
  assert.ok(near(5000 - mid.hp, 110 * (1 - 0.6 * 60 / 120) * 1.2, 1e-6), `${5000 - mid.hp}`);
  assert.equal(out.hp, 5000);
  assert.ok(mid.stunT > 0);
  assert.equal(w.rockets.length, 0);
  assert.equal(w.bubbles.length, 0);
  assert.ok(ev(w, 'bubblePop').some((e) => e.why === 'burst'));
  assert.ok(m.blowT != null);
  tick(w, 0.2);
  assert.equal(ev(w, 'mineBoom').length, 1);
});

test('Event Horizon (Mk III): +4 per swallow before K, at most +40; Mk II gets nothing', () => {
  const run = (mk, n) => {
    const w = createWorld(3);
    const p = crew(w, 'singularity', mk);
    fireHeavy(w, p);
    tick(w, 1.7);
    const wl = w.wells[0];
    for (let i = 0; i < n; i++) wellPull(w, { x: wl.x + 10, y: wl.y, vx: 0, vy: 0, team: 'E', kind: 'bolt' }, DT);
    tick(w, 3);
    return ev(w, 'implode')[0].dmg;
  };
  assert.ok(near(run(3, 3), 154 + 12));
  assert.ok(near(run(3, 25), 154 + 40));
  assert.ok(near(run(2, 5), 132));
  assert.equal(TECH.singularity.mk[2].horizonPer, 4);
});

test('singularity AI: 300 u/s, pull 180, fuse at the crew\'s position at launch (no lead)', () => {
  const w = createWorld(3);
  const p = crew(w, null, 1, { x: X0 + 700 });
  p.vx = 200;
  const ai = spawnShip(w, 'frigate', 'men', 'E', X0, Y0, 6);
  ai.a = 0; ai.ctl.aim = 0; ai.ctl.targetId = p.id;
  assert.equal(ai.tech.heavy.id, 'singularity');
  assert.ok(fireHeavy(w, ai));
  const k = w.torps[0];
  assert.ok(near(Math.hypot(k.vx, k.vy), 300));
  assert.ok(Math.abs(k.fuse - Math.hypot(p.x - k.x, p.y - k.y)) < 1e-6);
  p.x = X0 + 2000; // gone from the path: the fuse opens it
  tick(w, 2.5);
  assert.equal(w.wells[0].pull, 180);
  assert.equal(w.wells[0].team, 'E');
});

// ---------------------------------------------------------------- swarm (10 4.10)

test('swarm: 6 / 7 / 8 rockets of 14 / 15 / 16; one every 0.05 s, alternating port and starboard', () => {
  for (const [mk, n, dmg] of [[1, 6, 14], [2, 7, 15], [3, 8, 16]]) {
    const w = createWorld(3);
    const p = crew(w, 'swarm', mk);
    assert.ok(fireHeavy(w, p));
    assert.equal(w.rockets.length, 1);
    tick(w, 3 * DT);
    assert.equal(w.rockets.length, 2);
    tick(w, 3 * DT);
    assert.equal(w.rockets.length, 3);
    tick(w, 0.4);
    assert.equal(w.rockets.length, n);
    assert.ok(w.rockets.every((r) => near(r.dmg, dmg) && r.team === 'P' && r.player));
    assert.deepEqual(w.rockets.map((r) => r.idx).sort((a, b) => a - b), [...Array(n).keys()]);
    assert.equal(ev(w, 'heavy')[0].wid, 'swarm');
    assert.equal(ev(w, 'heavy')[0].mk, mk);
  }
  const w = createWorld(3);
  const p = crew(w, 'swarm', 1);
  dummy(w, X0 + 900, Y0);
  fireHeavy(w, p);
  const r0 = w.rockets[0];
  assert.ok(near(r0.a, -TECH.swarm.spread)); // first rocket to port
  assert.equal(r0.speed, TECH.swarm.speed0);
  tick(w, 3 * DT);
  assert.ok(w.rockets.some((r) => r.idx === 1 && r.a > 0));
});

test('swarm targets: the lock first, then nearest the lock point, at most 4, each rocket to target i mod count', () => {
  const w = createWorld(3);
  const p = crew(w, 'swarm', 1);
  const a = dummy(w, X0 + 600, Y0), b = dummy(w, X0 + 600, Y0 + 300), c = dummy(w, X0 + 600, Y0 - 450);
  const d = dummy(w, X0 + 200, Y0 + 900), e = dummy(w, X0 + 1000, Y0 + 300), far = dummy(w, X0 + 1200, Y0);
  w.lock = a; w.lockPoint = { x: a.x, y: a.y };
  fireHeavy(w, p);
  const t = ev(w, 'heavy')[0].targets;
  assert.deepEqual(t, [a.id, b.id, c.id, e.id]); // d is far from the lock point, far is out of reach (1100)
  assert.ok(!t.includes(far.id) && !t.includes(d.id));
  tick(w, 0.5);
  const per = (s) => w.rockets.filter((r) => r.target === s.id).length;
  assert.deepEqual([per(a), per(b), per(c), per(e)], [2, 2, 1, 1]);
  assert.ok(w.rockets.filter((r) => r.target === a.id).every((r) => r.sub === p.ctl.sub));

  const v = createWorld(3);
  const q = crew(v, 'swarm', 1);
  const x = dummy(v, X0 + 500, Y0), y = dummy(v, X0 + 300, Y0 + 300), z = dummy(v, X0 + 800, Y0 - 200);
  fireHeavy(v, q);
  assert.deepEqual(ev(v, 'heavy')[0].targets, [y.id, x.id, z.id]); // no lock: nearest the ship first
  tick(v, 0.5);
  assert.deepEqual([x, y, z].map((s) => v.rockets.filter((r) => r.target === s.id).length), [2, 2, 2]);
});

test('swarm targets: none while jammed; never a neutral unless locked; never a ship hidden in its own smoke', () => {
  const w = createWorld(3);
  const p = crew(w, 'swarm', 1);
  const a = dummy(w, X0 + 500, Y0), n = dummy(w, X0 + 400, Y0 + 100, { team: 'N' });
  const hid = dummy(w, X0 + 300, Y0 - 100);
  w.clouds.push({ x: hid.x, y: hid.y, vx: 0, vy: 0, r: 120, t: 0, dur: 6, owner: hid.id, team: 'E', player: false, jam: 1 });
  fireHeavy(w, p);
  assert.deepEqual(ev(w, 'heavy')[0].targets, [a.id]);
  p.heavy.cd = 0;
  w.lock = n; w.lockPoint = { x: n.x, y: n.y };
  fireHeavy(w, p);
  assert.deepEqual(ev(w, 'heavy')[1].targets, [n.id, a.id]);
  tick(w, 4.5); // the first two volleys play out
  assert.equal(w.rockets.length, 0);
  p.heavy.cd = 0;
  p.jamT = 2;
  a.y += 3000; n.y += 3000;
  const bait = dummy(w, X0 + 700, Y0 + 300); // a seeker would find it (within 700 u)
  fireHeavy(w, p);
  assert.deepEqual(ev(w, 'heavy')[2].targets, []);
  tick(w, 1.5); // unguided: they settle on the aim line and never home
  assert.equal(w.rockets.length, 6);
  assert.ok(w.rockets.every((r) => r.target == null && Math.abs(r.a) < 0.05));
  assert.equal(bait.hp, 5000);
});

test('swarm: rockets home and hit for their damage; Hug Pile (Mk III) adds 50% from the third hit within 2 s', () => {
  const hits = (mk) => {
    const w = createWorld(3);
    const p = crew(w, 'swarm', mk);
    const t = dummy(w, X0 + 450, Y0);
    w.lock = t; w.lockPoint = { x: t.x, y: t.y };
    fireHeavy(w, p);
    tick(w, 3);
    assert.equal(ev(w, 'rocketPop').filter((e) => e.hit).length, TECH.swarm.mk[mk - 1].n, `mk ${mk}`);
    return 5000 - t.hp;
  };
  assert.ok(near(hits(1), 6 * 14));
  assert.ok(near(hits(2), 7 * 15));
  assert.ok(near(hits(3), 2 * 16 + 6 * 16 * 1.5), `${hits(3)}`);
});

test('swarm: a rocket whose target dies takes the nearest within 600; with no target at launch it seeks within 700 along the aim', () => {
  const w = createWorld(3);
  const p = crew(w, 'swarm', 1);
  const a = dummy(w, X0 + 700, Y0);
  fireHeavy(w, p);
  tick(w, 0.5);
  const b = dummy(w, X0 + 900, Y0 + 100);
  killShip(w, a);
  tick(w, 3);
  assert.equal(ev(w, 'rocketPop').filter((e) => e.hit).length, 6);
  assert.ok(near(5000 - b.hp, 6 * 14));

  const v = createWorld(3);
  const q = crew(v, 'swarm', 1, { a: 0.3 });
  fireHeavy(v, q);
  assert.deepEqual(ev(v, 'heavy')[0].targets, []);
  tick(v, 1);
  const heads = v.rockets.map((r) => r.a);
  assert.ok(heads.every((h) => Math.abs(h - 0.3) < 0.05), `${heads}`); // settled on the aim line
  const lead = v.rockets.reduce((m, r) => (r.x > m.x ? r : m));
  const c = dummy(v, lead.x + Math.cos(0.3) * 400, lead.y + Math.sin(0.3) * 400 + 250);
  tick(v, 2.5);
  assert.ok(c.hp < 5000);

  const u = createWorld(3);
  fireHeavy(u, crew(u, 'swarm', 1));
  tick(u, 4.5);
  assert.equal(u.rockets.length, 0);
  assert.equal(ev(u, 'rocketPop').filter((e) => !e.hit).length, 6); // nothing found: a harmless poof at the end of life
});

test('swarm AI: 4 rockets (flagship 8) at its target, 370 u/s, turn 2.1, 5.5 s; lockWarn on and off for the crew', () => {
  const w = createWorld(3);
  const p = crew(w, null, 1, { x: X0 + 900 });
  const ai = spawnShip(w, 'frigate', 'plush', 'E', X0, Y0, 6);
  ai.a = 0; ai.ctl.aim = 0; ai.ctl.targetId = p.id;
  dummy(w, X0 - 300, Y0, { team: 'P' }); // an ally nearer the frigate: the AI still sends everything at its target
  assert.ok(fireHeavy(w, ai));
  assert.deepEqual(ev(w, 'heavy')[0].targets, [p.id]);
  tick(w, 0.3);
  assert.equal(w.rockets.length, TECH.swarm.ai.n);
  for (const r of w.rockets) {
    assert.equal(r.vmax, 370); assert.equal(r.turn, 2.1); assert.equal(r.target, p.id);
    assert.ok(near(r.dmg, 14 * ai.K * TUNE.aiHeavyMul * ai.dmgMul * ai.heavyMul));
  }
  assert.equal(ev(w, 'lockWarn').length, 1);
  assert.equal(ev(w, 'lockWarn')[0].on, true);
  tick(w, 6);
  assert.equal(w.rockets.length, 0);
  assert.equal(ev(w, 'lockWarn').at(-1).on, false);
  assert.ok(p.hp < p.maxHp || p.shFore + p.shAft < p.shCap);

  const boss = spawnShip(w, 'flagship', 'plush', 'E', X0, Y0 + 400, 6);
  boss.ctl.targetId = p.id;
  fireHeavy(w, boss);
  tick(w, 0.5);
  assert.equal(w.rockets.length, TECH.swarm.ai.nFlagship);
  assert.ok(w.rockets.every((r) => r.vmax === 370 && r.life > 4.9 && r.life <= 5.5 && r.target === p.id));
});

test('swarm rockets: decoys lure them harmlessly; blind ones do not steer; smoke slows their turn; popRocket; kegs go off', () => {
  const w = createWorld(3);
  const p = crew(w, null);
  w.decoys.push({ id: 900, x: X0 + 200, y: Y0 + 200, vx: 0, vy: 0, life: 6, owner: p.id, team: 'P' });
  const r = rocket(w, { x: X0 + 200, y: Y0 - 100, a: Math.PI / 2, target: p.id, decoy: 900 });
  tick(w, 1.5);
  assert.ok(!w.rockets.includes(r));
  assert.equal(ev(w, 'decoyHit').length, 1);
  assert.equal(p.hp, p.maxHp);

  const b = rocket(w, { x: X0 + 400, y: Y0, a: 0, target: p.id, blind: 0.5 });
  tick(w, 0.25);
  assert.equal(b.a, 0);

  const s1 = rocket(w, { x: X0 - 600, y: Y0 - 600, a: 0, target: p.id, speed: 0, vmax: 0 });
  p.pass.rocketTurnMul = 0.75;
  const a0 = s1.a;
  tick(w, DT);
  assert.ok(near(s1.a - a0, 2.1 * 0.75 * DT, 1e-9));
  popRocket(w, s1, 'test');
  assert.ok(!w.rockets.includes(s1));
  assert.equal(ev(w, 'rocketPop').at(-1).hit, false);

  const k = addMine(w, { x: X0 - 300, y: Y0 + 500, dmg: 24 });
  rocket(w, { x: X0 - 300, y: Y0 + 520, a: -Math.PI / 2, speed: 100, vmax: 100, target: null });
  tick(w, 0.2);
  assert.ok(k.blowT != null || ev(w, 'mineBoom').length === 1);
});

// ---------------------------------------------------------------- dragonfire (10 4.11)

test('dragonfire: 30 / 36 / 42 per s for 1.5 s, cone 380 / 420 / 460; burn 9 / 11 / 13 per s for 6 s after 0.25 s', () => {
  for (const [mk, dps, burn, len] of [[1, 30, 9, 380], [2, 36, 11, 420], [3, 42, 13, 460]]) {
    const w = createWorld(3);
    const p = crew(w, 'dragonfire', mk);
    const t = dummy(w, X0 + 200, Y0);
    assert.ok(fireHeavy(w, p));
    assert.equal(p.energy, 100 - 30);
    const f = w.flames[0];
    assert.equal(f.len, len); assert.equal(f.half, 0.35); assert.equal(f.dur, 1.5); assert.equal(f.dps, dps);
    assert.equal(ev(w, 'flameOn').length, 1);
    tick(w, 0.2);
    assert.equal(t.burnT, 0);
    tick(w, 0.1);
    assert.equal(t.burnT, 6);
    assert.equal(t.burnDps, burn);
    assert.equal(t.burnWild, mk === 3);
    tick(w, 1.3);
    assert.equal(w.flames.length, 0);
    assert.equal(ev(w, 'flameOff').length, 1);
    assert.ok(near(5000 - t.hp, dps * 1.5, 1e-6), `${5000 - t.hp}`);
  }
});

test('dragonfire cone: half-angle 0.35 + atan(r / d), length to the hull; planets block; the crew sweeps it', () => {
  const w = createWorld(3);
  const p = crew(w, 'dragonfire', 1);
  const mx = X0 - 6; // the Tri-Cannon heavy mount
  const at = (a, d) => dummy(w, mx + Math.cos(a) * d, Y0 + Math.sin(a) * d);
  const inA = at(0.35 + Math.atan(26 / 200) - 0.01, 200), outA = at(-(0.35 + Math.atan(26 / 200) + 0.01), 200);
  const inL = at(0, 380 + 26 - 1), outL = at(0.02, 380 + 26 + 2);
  fireHeavy(w, p);
  tick(w, 0.1);
  assert.ok(inA.hp < 5000 && inL.hp < 5000);
  assert.equal(outA.hp, 5000); assert.equal(outL.hp, 5000);
  p.ctl.aim = Math.PI; // swept round: the ships ahead are out of it now
  const hpA = inA.hp;
  tick(w, 0.1);
  assert.equal(inA.hp, hpA);
  assert.equal(w.flames[0].a, Math.PI);

  const v = createWorld(3);
  const pl = v.planets.find((b) => b.id === 'scallywag');
  const q = crew(v, 'dragonfire', 1, { x: pl.x - pl.radius - 30, y: pl.y });
  const behind = dummy(v, pl.x + pl.radius + 27, pl.y);
  assert.ok(Math.hypot(behind.x - (q.x - 6), behind.y - q.y) - 26 < 380);
  fireHeavy(v, q);
  tick(v, 1);
  assert.equal(behind.hp, 5000);
});

test('dragonfire: ends at once when its owner is stunned, loses the heavy station or dies; cooldown held until it ends', () => {
  for (const end of ['stun', 'station', 'dead']) {
    const w = createWorld(3);
    const p = crew(w, 'dragonfire', 1);
    fireHeavy(w, p);
    tick(w, 0.5, () => { p.heavy.cd = Math.max(0, p.heavy.cd - DT); });
    assert.equal(p.heavy.cd, TECH.dragonfire.cd);
    if (end === 'stun') p.stunT = 1; else if (end === 'station') knockOut(w, p, 'heavy'); else killShip(w, p);
    tick(w, DT);
    assert.equal(w.flames.length, 0, end);
    assert.equal(ev(w, 'flameOff').length, 1, end);
    assert.equal(ev(w, 'flameOff')[0].ship.id, p.id);
    assert.deepEqual(p.heavy.live, []);
  }
  const w = createWorld(3);
  const p = crew(w, 'dragonfire', 1);
  fireHeavy(w, p);
  tick(w, 1.5, () => { p.heavy.cd = Math.max(0, p.heavy.cd - DT); });
  assert.equal(w.flames.length, 0);
  assert.equal(p.heavy.cd, TECH.dragonfire.cd);
  assert.equal(fireHeavy(w, p), false);
});

test('dragonfire: pops hostile rockets and bubbles in the cone and sets off any keg or mine there', () => {
  const w = createWorld(3);
  const p = crew(w, 'dragonfire', 1);
  const r = rocket(w, { x: X0 + 150, y: Y0, a: Math.PI, speed: 0, vmax: 0, target: p.id });
  const own = rocket(w, { x: X0 + 160, y: Y0 + 10, speed: 0, vmax: 0, team: 'P', player: true, src: { srcTeam: 'P', fromPlayer: true, spar: false } });
  bubble(w, { x: X0 + 250, y: Y0 + 20 });
  const m = addMine(w, { x: X0 + 300, y: Y0 - 30, dmg: 24 });
  fireHeavy(w, p);
  tick(w, DT);
  assert.ok(!w.rockets.includes(r));
  assert.ok(w.rockets.includes(own));
  assert.equal(w.bubbles.length, 0);
  assert.ok(m.blowT != null);
});

test('Wildfire (Mk III): a burning ship that pops passes its burn to enemies within 200 u; Mk II does not', () => {
  for (const mk of [3, 2]) {
    const w = createWorld(3);
    const p = crew(w, 'dragonfire', mk);
    const a = dummy(w, X0 + 200, Y0), b = dummy(w, X0 + 200, Y0 + 200), c = dummy(w, X0 + 200, Y0 + 450);
    fireHeavy(w, p);
    tick(w, 0.3);
    assert.ok(a.burnT > 0 && b.burnT === 0);
    killShip(w, a);
    tick(w, DT);
    if (mk === 3) {
      assert.equal(b.burnT, TECH.dragonfire.burnDur);
      assert.equal(b.burnDps, a.burnDps);
      assert.equal(b.burnWild, true);
    } else assert.equal(b.burnT, 0);
    assert.equal(c.burnT, 0);
  }
});

test('dragonfire AI: 1.2 s of flame 340 u long fixed to the nose, at the AI damage factors', () => {
  const w = createWorld(3);
  const ai = spawnShip(w, 'frigate', 'fantasy', 'E', X0, Y0, 6);
  ai.a = 0.4; ai.ctl.aim = -1;
  assert.equal(ai.tech.heavy.id, 'dragonfire');
  assert.ok(fireHeavy(w, ai));
  const f = w.flames[0];
  assert.equal(f.len, 340); assert.equal(f.dur, 1.2); assert.equal(f.a, 0.4); assert.equal(f.wild, false);
  assert.ok(near(f.dps, 30 * ai.K * TUNE.aiHeavyMul * ai.dmgMul * ai.heavyMul));
  tick(w, 1.19);
  assert.equal(w.flames.length, 1);
  tick(w, 0.05);
  assert.equal(w.flames.length, 0);
});

// ---------------------------------------------------------------- powder kegs (10 4.12)

test('kegs: dropped astern at ship velocity x 0.35 - heading x 40, drag 1.5 / s; 70 / 84 / 98 boom, 150 / 160 / 170 blast', () => {
  for (const [mk, dmg, blast] of [[1, 70, 150], [2, 84, 160], [3, 98, 170]]) {
    const w = createWorld(3);
    const p = crew(w, 'kegs', mk);
    p.vx = 100;
    assert.ok(fireHeavy(w, p));
    const k = w.kegs[0];
    assert.ok(near(k.x, X0 - 26 - 14) && near(k.y, Y0));
    assert.ok(near(k.vx, 100 * 0.35 - 40) && near(k.vy, 0));
    assert.equal(k.dmg, dmg); assert.equal(k.blast, blast); assert.equal(k.team, 'P'); assert.equal(k.owner, p.id);
    assert.equal(k.mine, false); assert.equal(k.sticky, mk === 3);
    assert.equal(ev(w, 'kegDrop').length, 1);
    assert.equal(p.heavy.cd, 2.5);
    tick(w, 1);
    assert.ok(near(k.vx, -5 * Math.pow(1 - 1.5 * DT, 60), 1e-9));
  }
});

test('kegs: 4 / 5 / 6 alive per ship, the oldest fizzles; 32 dropped in the world at most', () => {
  for (const [mk, max] of [[1, 4], [2, 5], [3, 6]]) {
    const w = createWorld(3);
    const p = crew(w, 'kegs', mk);
    for (let i = 0; i <= max; i++) { p.heavy.cd = 0; p.x += 50; tick(w, 0.1); fireHeavy(w, p); }
    assert.equal(w.kegs.length, max);
    assert.equal(ev(w, 'kegFizzle').length, 1);
    assert.ok(w.kegs.every((k) => k.born > 0.1));
  }
  const w = createWorld(3);
  for (let s = 0; s < 9; s++) {
    const p = crew(w, 'kegs', 1, { x: X0 + s * 400, y: Y0 + 3000 });
    for (let i = 0; i < 4; i++) { p.heavy.cd = 0; p.y += 50; fireHeavy(w, p); tick(w, DT); }
  }
  assert.equal(w.kegs.length, 32);
  assert.equal(ev(w, 'kegFizzle').length, 4);
});

test('kegs: arm after 0.7 s; a hostile ship within 60 u of the hull sets one off; allies and neutrals never do', () => {
  const w = createWorld(3);
  const p = crew(w, 'kegs', 1);
  fireHeavy(w, p);
  const k = w.kegs[0];
  k.vx = 0; k.vy = 0;
  dummy(w, k.x, k.y + 70, { team: 'N' });
  dummy(w, k.x, k.y - 70, { team: 'P' });
  const foe = dummy(w, k.x + 2000, k.y);
  const armedAt = until(w, 2, () => k.armed);
  assert.ok(Math.abs(armedAt - 0.7) < 1.5 * DT, `${armedAt}`);
  assert.equal(ev(w, 'kegArm').length, 1);
  tick(w, 0.5);
  assert.ok(w.kegs.includes(k));
  foe.x = k.x - 26 - 59;
  tick(w, DT);
  assert.ok(!w.kegs.includes(k));
  const boom = ev(w, 'kegBoom')[0];
  assert.equal(boom.r, 150); assert.equal(boom.chain, 1); assert.equal(boom.player, true);
  assert.equal(w.counters.kegBooms, 1);
});

test('kegs: a hostile flying close before arming waits for the fuse to light', () => {
  const w = createWorld(3);
  const p = crew(w, 'kegs', 1);
  fireHeavy(w, p);
  const k = w.kegs[0];
  k.vx = 0; k.vy = 0;
  dummy(w, k.x + 50, k.y);
  tick(w, 0.6);
  assert.ok(w.kegs.includes(k));
  tick(w, 0.15);
  assert.equal(ev(w, 'kegBoom').length, 1);
});

test('keg blast: full inside 40 u of the hull, 40% at the rim, kick 220 / heft and flung 2 s; the dropper\'s team is untouched', () => {
  const w = createWorld(3);
  const p = crew(w, 'kegs', 1);
  fireHeavy(w, p);
  const k = w.kegs[0];
  k.vx = 0; k.vy = 0; k.x = X0 - 400; k.y = Y0;
  tick(w, 1);
  const a = dummy(w, k.x + 26 + 30, k.y); // surface 30: full, and it sets the keg off
  const b = dummy(w, k.x, k.y + 26 + 95); // surface 95 of 150
  const ally = dummy(w, k.x - 60, k.y, { team: 'P' });
  tick(w, DT);
  assert.ok(near(5000 - a.hp, 70 * 1.1, 1e-6), `${5000 - a.hp}`);
  assert.ok(near(5000 - b.hp, 70 * (1 - 0.6 * 55 / 110) * 1.1, 1e-6), `${5000 - b.hp}`);
  assert.equal(ally.hp, 5000); assert.equal(ally.vx, 0);
  assert.ok(near(a.vx, 220 / heft(a), 1e-9));
  assert.ok(near(b.vy, 220 / heft(b), 1e-9));
  assert.equal(a.flungT, 2); assert.equal(a.flungBy, p.id);
  assert.equal(ev(w, 'fling').length, 2);
});

test('kegs chain: struck by a weapon one blows at once, every keg within 200 u follows 0.12 s later', () => {
  const w = createWorld(3);
  const p = crew(w, 'kegs', 1);
  for (let i = 0; i < 3; i++) { p.heavy.cd = 0; fireHeavy(w, p); }
  w.kegs.forEach((k, i) => { k.x = X0 + 150 * i; k.y = Y0 + 600; k.vx = 0; k.vy = 0; });
  const [k0, k1, k2] = w.kegs;
  strikeEntry(w, k0); // unarmed: a struck keg still goes off (hitDelay 0)
  assert.equal(k0.blowT, 0);
  const times = [];
  for (let i = 0; i < 40; i++) { const n = ev(w, 'kegBoom').length; tick(w, DT); if (ev(w, 'kegBoom').length > n) times.push(w.t); }
  assert.equal(times.length, 3);
  assert.ok(Math.abs(times[1] - times[0] - 0.12) < 1.5 * DT && Math.abs(times[2] - times[1] - 0.12) < 1.5 * DT, `${times}`);
  assert.deepEqual(ev(w, 'kegBoom').map((e) => e.chain), [1, 2, 3]);
  assert.ok(![k0, k1, k2].some((k) => w.kegs.includes(k)));
  assert.equal(w.counters.kegBooms, 3);
});

test('kegs fizzle after 25 s with no blast; Sticky Fuse (Mk III) creeps at 70 u/s toward an enemy within 260 u', () => {
  const w = createWorld(3);
  const p = crew(w, 'kegs', 1);
  fireHeavy(w, p);
  tick(w, 24.9);
  assert.equal(w.kegs.length, 1);
  tick(w, 0.2);
  assert.equal(w.kegs.length, 0);
  assert.equal(ev(w, 'kegFizzle').length, 1);
  assert.equal(ev(w, 'kegBoom').length, 0);

  for (const mk of [3, 2]) {
    const v = createWorld(3);
    const q = crew(v, 'kegs', mk);
    fireHeavy(v, q);
    const k = v.kegs[0];
    k.vx = 0; k.vy = 0; k.x = X0; k.y = Y0 + 600;
    tick(v, 1);
    dummy(v, k.x + 220, k.y);
    tick(v, 0.5);
    assert.ok(near(k.x - X0, mk === 3 ? 35 : 0, 0.6), `mk ${mk}: ${k.x - X0}`);
  }
});

test('kegs AI: 3 alive per frigate', () => {
  const w = createWorld(3);
  const ai = spawnShip(w, 'frigate', 'pirates', 'E', X0, Y0, 6);
  for (let i = 0; i < 4; i++) { ai.heavy.cd = 0; ai.x += 60; assert.ok(fireHeavy(w, ai)); tick(w, DT); }
  assert.equal(w.kegs.length, TECH.kegs.ai.max);
  assert.equal(ev(w, 'kegFizzle').length, 1);
  assert.ok(w.kegs.every((k) => k.team === 'E' && !k.player && !k.sticky));
});

// ---------------------------------------------------------------- mission mines (10 4.12, 11.3 item 12)

test('addMine: the mine column (team X, 110 to the centre, 0.7 s fuse, 150 blast, 0.15 s strike and chain) and the mine cap', () => {
  const w = createWorld(3);
  const m = addMine(w, { x: X0, y: Y0, dmg: 30, missionId: 'm1', stage: 2 });
  assert.equal(m.mine, true); assert.equal(m.team, 'X'); assert.equal(m.owner, null);
  assert.equal(m.trig, MT.mineTrig); assert.equal(m.trigCentre, true); assert.equal(m.fuse, MT.mineFuse); assert.equal(m.blast, MT.mineBlast);
  assert.equal(m.dmg, 30); assert.equal(m.hitDelay, 0.15); assert.equal(m.chainR, 150); assert.equal(m.chainDelay, 0.15);
  assert.equal(m.armIn, 1.5); assert.equal(m.life, Infinity); assert.equal(m.kick, 0); assert.equal(m.why, 'mine');
  assert.equal(m.missionId, 'm1'); assert.equal(m.stage, 2);
  assert.equal(addMine(w, { x: X0, y: Y0 }).dmg, MT.mineDmg);
  for (let i = 2; i < 48; i++) assert.ok(addMine(w, { x: X0 + i * 300, y: Y0 + 4000 }));
  assert.equal(addMine(w, { x: X0, y: Y0 }), null);
  assert.equal(w.kegs.length, 48);
});

test('mines: a bolt sets one off 0.15 s later; a second mine 140 u away follows 0.15 s after that; they never fizzle', () => {
  const w = createWorld(3);
  const a = addMine(w, { x: X0, y: Y0, dmg: 24 });
  addMine(w, { x: X0 + 140, y: Y0, dmg: 24 });
  const c = addMine(w, { x: X0 + 2000, y: Y0, dmg: 24 });
  tick(w, 30);
  assert.equal(w.kegs.length, 3);
  const t0 = w.t;
  strikeEntry(w, a);
  const times = [];
  for (let i = 0; i < 40; i++) { const n = ev(w, 'mineBoom').length; tick(w, DT); if (ev(w, 'mineBoom').length > n) times.push(w.t - t0); }
  assert.equal(times.length, 2);
  assert.ok(Math.abs(times[0] - 0.15) < 1.5 * DT && Math.abs(times[1] - 0.3) < 1.5 * DT, `${times}`);
  assert.deepEqual(w.kegs, [c]);
  assert.equal(ev(w, 'kegFizzle').length, 0);
  assert.equal(w.counters.kegBooms, 0); // mines are not kegs
});

test('mines: a passing hunter starts the 0.7 s beep; the blast hurts everyone (24 at the centre, half at the rim)', () => {
  const w = createWorld(3);
  const m = addMine(w, { x: X0, y: Y0, dmg: 24 });
  tick(w, 2);
  const hunter = dummy(w, X0 - 400, Y0 + 100);
  const p = crew(w, null, 1, { x: X0 + 75, y: Y0 + 2000 });
  const n = dummy(w, X0 - 2000, Y0, { team: 'N' });
  let beep = null;
  for (let i = 0; i < 120 && beep == null; i++) { hunter.x += 400 * DT; tick(w, DT); if (ev(w, 'mineBeep').length) beep = w.t; }
  assert.ok(beep != null);
  hunter.x = X0; hunter.y = Y0 + 100; // it stopped to look
  p.y = Y0; n.x = X0; n.y = Y0 - 120;
  const boom = until(w, 1, () => ev(w, 'mineBoom').length > 0);
  assert.ok(Math.abs(boom - beep - 0.7) < 1.5 * DT, `${boom - beep}`);
  assert.ok(near(5000 - hunter.hp, 24 * (1 - 0.5 * 100 / 150), 1e-6), `${5000 - hunter.hp}`);
  assert.ok(near(5000 - n.hp, 24 * (1 - 0.5 * 120 / 150), 1e-6));
  assert.ok(p.hp < p.maxHp || p.shFore + p.shAft < p.shCap);
  assert.equal(n.team, 'N'); assert.equal(n.grudge, 0); // no grudge: a mine is nobody's shot
  assert.ok(!w.kegs.includes(m));
});

test('mines: asleep and immovable ships never set one off; forty dropped kegs never evict a mine', () => {
  const w = createWorld(3);
  const m = addMine(w, { x: X0, y: Y0, dmg: 24 });
  tick(w, 2);
  const sleepy = dummy(w, X0 + 50, Y0);
  sleepy.asleep = true;
  dummy(w, X0 - 50, Y0, { immovable: true });
  tick(w, 1);
  assert.equal(m.blowT, null);
  for (let s = 0; s < 10; s++) {
    const p = crew(w, 'kegs', 1, { x: X0 + 1000 + s * 300, y: Y0 + 3000 });
    for (let i = 0; i < 4; i++) { p.heavy.cd = 0; p.y += 30; fireHeavy(w, p); }
  }
  assert.ok(w.kegs.includes(m));
  assert.equal(w.kegs.filter((k) => !k.mine).length, 32);
});

test('mines: anchored ones ride their planet; a shove moves the offset without setting them off; BOING the same', () => {
  const w = createWorld(3);
  const pl = w.planets.find((b) => b.id === 'whiskeron');
  const m = addMine(w, { anchor: { a: 'whiskeron', ox: 0, oy: 0 }, ox: 500, oy: 0, dmg: 24, missionId: 'x', stage: 0 });
  assert.ok(near(m.x, pl.x + 500) && near(m.y, pl.y));
  tick(w, 3);
  assert.ok(near(m.x, pl.x + 500, 1e-9) && near(m.y, pl.y, 1e-9));
  m.vx = 0; m.vy = 300; // what BOING writes
  tick(w, 2);
  assert.ok(m.oy > 150 && near(m.y - pl.y, m.oy, 1e-9));
  assert.equal(m.blowT, null);

  const v = createWorld(3);
  const p = crew(v, null, 1, { drive: { id: 'springy', mk: 1 } });
  const mine = addMine(v, { x: X0 + 150, y: Y0, dmg: 24 });
  p.maneuver.charge = p.maneuver.cooldown * p.maneuver.charges;
  assert.ok(useManeuver(v, p));
  assert.ok(mine.vx > 0);
  tick(v, 0.5);
  assert.ok(mine.x > X0 + 150 + 50);
  assert.equal(mine.blowT, null);
  assert.equal(ev(v, 'mineBoom').length, 0);
});

test('removeMissionMines: by mission, optionally by stage; kegs stay', () => {
  const w = createWorld(3);
  for (const [id, st] of [['a', 0], ['a', 1], ['b', 0]]) addMine(w, { x: X0, y: Y0 + w.kegs.length * 300, missionId: id, stage: st });
  fireHeavy(w, crew(w, 'kegs', 1, { y: Y0 - 2000 }));
  removeMissionMines(w, 'a', 1);
  assert.deepEqual(w.kegs.filter((k) => k.mine).map((k) => `${k.missionId}${k.stage}`).sort(), ['a0', 'b0']);
  removeMissionMines(w, 'a');
  assert.deepEqual(w.kegs.filter((k) => k.mine).map((k) => k.missionId), ['b']);
  assert.equal(w.kegs.filter((k) => !k.mine).length, 1);
});

// ---------------------------------------------------------------- the whole tick

// 10 11.3 item 7, heavies part: each heavy on each player hull, pressed whenever it is ready for 10 s through the
// world tick, against a dummy ahead and one astern. Ships are pinned in place so gravity and kicks cannot spoil
// the geometry. Every heavy shows its whole life cycle, nothing throws, every number stays finite.
test('every heavy at Mk I and Mk III on all ten player hulls: 10 s through the world tick', () => {
  const HULL_IDS = ['tricannon', 'rustbucket', 'men2', 'plush2', 'fantasy2', 'pirates2', 'men3', 'plush3', 'fantasy3', 'pirates3'];
  const EXPECT = {
    singularity: ['heavy', 'wellOpen', 'implode'], swarm: ['heavy', 'rocketPop'],
    dragonfire: ['heavy', 'flameOn', 'flameOff'], kegs: ['heavy', 'kegDrop', 'kegArm', 'kegBoom'],
  };
  const finite = (...v) => v.every(Number.isFinite);
  for (const id of Object.keys(EXPECT)) for (const hull of HULL_IDS) for (const mk of [1, 3]) {
    const w = createWorld(5);
    const p = crew(w, id, mk, { hull });
    const ahead = dummy(w, X0 + p.radius + 260, Y0, { hp: 1e6 }), astern = dummy(w, X0 - p.radius - 80, Y0, { hp: 1e6 });
    const pins = [[p, p.x, p.y], [ahead, ahead.x, ahead.y], [astern, astern.x, astern.y]];
    w.lock = ahead;
    let uses = 0;
    for (let i = 0; i < 600; i++) {
      for (const [s, x, y] of pins) { s.x = x; s.y = y; s.vx = 0; s.vy = 0; s.a = s === p ? 0 : Math.PI; }
      w.lockPoint = { x: ahead.x, y: ahead.y };
      p.ctl.aim = 0;
      p.energy = 100;
      if (p.heavy.cd <= 0) p.ctl.heavy = true;
      stepWorld(w, DT);
      uses = w.counters.heavyUses;
      assert.ok(w.rockets.length <= 64 && w.torps.length <= 4 && w.wells.length <= 4 && w.flames.length <= 8);
      assert.ok(w.kegs.filter((k) => !k.mine).length <= 32);
      for (const l of [w.rockets, w.torps, w.wells, w.kegs, w.flames]) for (const e of l) assert.ok(finite(e.x, e.y), `${id} ${hull}`);
    }
    const tag = `${id} Mk ${mk} on ${hull}`;
    for (const type of EXPECT[id]) assert.ok(ev(w, type).length > 0, `${tag}: no ${type}`);
    assert.ok(uses >= 1, tag);
    assert.ok(ahead.hp < 1e6 || astern.hp < 1e6, `${tag}: nothing was hurt`);
    assert.ok(finite(p.x, p.y, p.hp, ahead.hp, astern.hp), tag);
    assert.ok(ev(w, 'heavy').every((e) => e.wid === id && e.mk === mk && e.player), tag);
  }
});

test('through the world tick: ctl.heavy fires once, counts one use, and no list passes its cap', () => {
  const w = createWorld(3);
  const p = crew(w, 'swarm', 3);
  for (let i = 0; i < 4; i++) dummy(w, X0 + 500 + i * 60, Y0 + 300 - i * 150);
  p.ctl.heavy = true;
  stepWorld(w, DT);
  assert.equal(p.ctl.heavy, false);
  assert.equal(w.counters.heavyUses, 1);
  assert.equal(ev(w, 'heavy').length, 1);
  for (let i = 0; i < 9; i++) for (let j = 0; j < 8; j++) fireHeavy(w, crew(w, 'swarm', 3, { x: X0 + 2000 + i * 80, y: Y0 - 3000 + j * 80 }));
  for (let i = 0; i < 60; i++) {
    stepWorld(w, DT);
    assert.ok(w.rockets.length <= 64 && w.torps.length <= 4 && w.wells.length <= 4 && w.flames.length <= 8);
    for (const r of w.rockets) assert.ok(Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.a));
  }
  assert.equal(w.rockets.length, 64);
});

test('wildfire(w) also catches a burning ship popped late in the tick (a ram), once', () => {
  const w = createWorld(3);
  const p = crew(w, 'dragonfire', 3);
  const a = dummy(w, X0 + 200, Y0), b = dummy(w, X0 + 200, Y0 + 200);
  fireHeavy(w, p);
  tick(w, 0.3);
  killShip(w, a, { srcTeam: 'P', fromPlayer: true, why: 'ram' }); // after the flames ran this tick
  wildfire(w);
  assert.equal(b.burnT, TECH.dragonfire.burnDur);
  b.burnT = 0;
  wildfire(w);
  tick(w, DT);
  assert.equal(b.burnT, 0);
});

test('stepWorld spreads Wildfire from a burning ship popped in the collision step, after updateFlames ran', () => {
  const w = createWorld(3);
  const p = crew(w, 'dragonfire', 3);
  const a = dummy(w, X0 + 200, Y0), b = dummy(w, X0 + 200, Y0 + 200);
  fireHeavy(w, p);
  tick(w, TECH.dragonfire.dur + 0.1); // the flame has ended; the burn (6 s) goes on
  assert.equal(w.flames.length, 0);
  assert.ok(a.burnT > 0 && a.burnWild, 'the flame set the first ship burning');
  assert.equal(b.burnT, 0);
  a.hp = 0.01; a.burnAcc = 0; // no burn tick this step: only the bump below (in collideShips) can finish it
  p.x = a.x - (p.radius + a.radius) * 0.6; p.y = a.y; p.vx = 400; p.vy = 0;
  stepWorld(w, DT);
  assert.ok(!w.ships.includes(a), 'the burning ship popped and was pruned this tick');
  assert.equal(b.burnT, TECH.dragonfire.burnDur, 'its fire spread before the prune');
});

test('AI heavy readiness matches the cooldown fireHeavy sets: kegs every 4 s, flagship keg rows every 10 s', () => {
  const w = createWorld(5);
  const fr = spawnShip(w, 'frigate', 'pirates', 'E', X0 + 500, Y0, 8, {});
  const fl = spawnShip(w, 'flagship', 'pirates', 'E', X0 - 900, Y0, 8, {});
  for (const [s, cd] of [[fr, TECH.kegs.ai.every], [fl, 10]]) {
    if (!s.tech.heavy || s.tech.heavy.id !== 'kegs') s.tech.heavy = { id: 'kegs', mk: 1 };
    s.heavy.cdMax = 0;
    refreshStats(s);
    assert.equal(s.heavy.cdMax, cd, `${s.type} kegs cdMax`);
    s.heavy.cd = 0;
    s.ctl.heavy = true;
    assert.ok(fireHeavy(w, s), `${s.type} drops kegs`);
    assert.ok(near(s.heavy.cd, s.heavy.cdMax), `${s.type}: readiness bar full right after the press`);
  }
  const t = spawnShip(w, 'frigate', 'men', 'E', X0 + 900, Y0 + 900, 8, {});
  t.tech.heavy = { id: 'singularity', mk: 1 };
  refreshStats(t);
  assert.ok(near(t.heavy.cdMax, TECH.singularity.cd * (TECH.singularity.ai.cdMul ?? 1.6)), 'other heavies: cd x 1.6 on frigates');
});
