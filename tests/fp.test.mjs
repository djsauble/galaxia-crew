// 3D mode in the sim (91 1 to 3; src/sim/fp.js): the classic game stays what it was, ships change size and back, shots go
// where the sight points and hurt the part they land on, every gun and heavy weapon works from its own sight, the
// jammer blinds the sight, and long fights stay sound. Balance is measured elsewhere (tests/balance.mjs --both).
// Run: node tests/fp.test.mjs
import { test, assert } from './lib/harness.mjs';
import { rangeWorld, dummy, runSteps, eventsOf, tap, QUIET } from './lib/worlds.mjs';
import { makeHands, handsControls } from './lib/hands.mjs';
import { runFight } from './balance.mjs';
import { newWorld, simStep, DT } from '../src/sim/game.js';
import { buildScenario } from '../src/sim/scenarios.js';
import { makeBot, botControls } from '../src/sim/bots.js';
import { blankControls } from '../src/sim/crew.js';
import { stationOf, stationOff } from '../src/sim/core.js';
import { damageShip } from '../src/sim/damage.js';
import { missionHint } from '../src/sim/missions.js';
import { TECH } from '../src/sim/techdata.js';
import { FP, setFp, zonesOf, hullHit, partHit, partPoint, eyeOf, sightOf } from '../src/sim/fp.js';

const TYPES = ['scout', 'fighter', 'bulwark', 'freighter', 'frigate', 'flagship'], FLEETS = ['men', 'plush', 'fantasy', 'pirates'];
const GUNS = ['plasma', 'disint', 'bubble', 'storm', 'scrap'];
const near = (a, b, e, msg) => assert.ok(Math.abs(a - b) <= e, `${msg}: ${a} is not within ${e} of ${b}`);

// The crew alone in quiet space in 3D mode, with a dummy (it holds still, level with the crew, and never fires) dist
// away at bearing b off ITS nose: 0 looks it in the face, 180 at its engines.
function range(type, fac, b, dist = 330, tech = {}, opts = {}) {
  const w = rangeWorld(3, opts.hull || 'tricannon', { gun: { id: 'plasma', mk: 1 }, ...tech });
  setFp(w, true);
  const s = w.player, o = dummy(w, type, fac, s.x + dist, s.y, { a: Math.PI + (b * Math.PI) / 180, level: opts.level || 1 });
  o.ai = null; o.immovable = true; o.shCapBase = 0; o.shFore = o.shAft = 0;
  if (opts.tough !== false) { o.maxHp = o.hp = 1e5; o.wearHp = 0; }
  return { w, s, o };
}
// The controls of one look: at a point, or straight along yaw and pitch.
const E = { x: 0, y: 0, z: 0 }, P = { x: 0, y: 0, z: 0 };
function lookAt(w, x, y, z, sight = 'gun', c = blankControls()) {
  const s = w.player;
  eyeOf(s, sightOf(s, sight) === 'stern' ? 'gun' : sight, E);
  c.fp = { turn: 0, yaw: Math.atan2(y - E.y, x - E.x), pitch: Math.atan2(z - E.z, Math.hypot(x - E.x, y - E.y)), sight };
  return c;
}
// Holds the crew's ship in place (recoil, bumps) and its stations whole, for one step with these controls.
function hold(w, c) { const s = w.player, x = s.x, y = s.y, a = s.a; s.energy = s.energyMax ?? s.energy; simStep(w, c, DT); s.x = x; s.y = y; s.a = a; s.vx = s.vy = 0; }
function firePart(w, o, part, secs, sight = 'gun') {
  for (let i = 0; i < secs * 60; i++) {
    eyeOf(w.player, sight, E);
    if (!partPoint(o, part, E.x, E.y, E.z, P)) return stationOff(o, part);
    const c = lookAt(w, P.x, P.y, P.z, sight);
    c.weapons.fire = true;
    hold(w, c);
    if (stationOff(o, part)) return true;
  }
  return false;
}

// ---------------------------------------------------------------- the classic view

// A number for everything that flies and how it is doing.
function digest(w) {
  let h = 2166136261;
  const mix = (v) => {
    const n = typeof v === 'boolean' ? +v : Number.isFinite(v) ? Math.round(v * 1000) : 7;
    h = Math.imul(h ^ (n | 0), 16777619) >>> 0; h = Math.imul(h ^ Math.floor(n / 4294967296), 16777619) >>> 0;
  };
  mix(w.t);
  for (const k of ['ships', 'shots', 'bubbles', 'rockets', 'wells', 'kegs']) mix(w[k].length);
  for (const s of w.ships) { for (const v of [s.x, s.y, s.vx, s.vy, s.a, s.hp, s.shFore, s.shAft, s.radius, s.alive]) mix(v); for (const q of s.stations) mix(q.integ); }
  for (const b of w.shots) { mix(b.x); mix(b.y); mix(b.dmg); }
  return h.toString(16);
}
// Fights and missions flown by the bots, and what they came to on the last version before 3D mode (15, 30, 45 and 60 s in,
// then the next number of the world's dice). The worlds nobody lives on are taken out: they are new in both views, and
// staged fights keep clear of them. If a change to the CLASSIC game moves these on purpose, print them again and say so.
const CLASSIC = [
  [{ kind: 'raid', level: 3, kit: 'men', fleet: 'plush' }, '809371c8 5f880ce8 bae02ec4 8398cad', 702691388],
  [{ kind: 'raid', level: 4, kit: 'plush', fleet: 'fantasy' }, '52d1c8 db35334c edad8b2c f79b3f87', 575070565],
  [{ kind: 'raid', level: 6, kit: 'fantasy', fleet: 'pirates' }, 'ad4ce64f b929d222 b7e662e5 71d78c9', 981075154],
  [{ kind: 'raid', level: 7, kit: 'pirates', fleet: 'men' }, '426022a6 374ecf14 e94e8152 779b1d98', 606600301],
  [{ kind: 'finale', level: 3, cls: 2, kit: 'men', fleet: 'men' }, '4af2e017 98010bcb b7166b7f f8884e8e', 77916345],
  [{ kind: 'tpl', tpl: 'c_patrol', level: 2, kit: 'men' }, 'd2f3c813 c235a806 5f8e122a 3c42ddbd', 783927620],
  [{ kind: 'tpl', tpl: 'men_inspect', level: 3, kit: 'men' }, 'a1f3b0c4 52aa33cf b90f5ad8 f1e0dc51', 372119641],
];
function flyClassic(o, before = null) {
  const w = newWorld(41);
  w.wilds.length = 0; w.worlds = w.planets; w.bodies = w.bodies.filter((b) => b.kind !== 'wild');
  if (before) before(w);
  buildScenario(w, o);
  if (before) before(w);
  const bot = makeBot('ok', 41), out = [];
  for (let i = 1; i <= 3600; i++) {
    simStep(w, botControls(w, bot, DT), DT);
    w.events.length = 0; w.dialog = null;
    if (i % 900 === 0) out.push(digest(w));
  }
  return [out.join(' '), Math.floor(w.rng() * 1e9)];
}
for (const [o, want, dice] of CLASSIC) {
  test(`the classic game is what it was before 3D mode: ${o.tpl || o.kind} level ${o.level}, ${o.kit}`, () => {
    assert.deepEqual(flyClassic(o), [want, dice]);
  });
}
test('switching to 3D and back before anything happens leaves the classic game exactly as it was', () => {
  const [o, want, dice] = CLASSIC[1];
  assert.deepEqual(flyClassic(o, (w) => { setFp(w, true); setFp(w, false); }), [want, dice]);
});
test('the classic view carries no heights: no event, shot or ship knows of z', () => {
  const w = newWorld(41);
  buildScenario(w, { kind: 'raid', level: 4, kit: 'men', fleet: 'plush' });
  const bot = makeBot('ok', 41);
  for (let i = 0; i < 1200; i++) {
    const c = botControls(w, bot, DT);
    assert.ok(!c.fp, 'the bots steer the classic way');
    simStep(w, c, DT);
    for (const ev of w.events) assert.equal(ev.z, undefined, `${ev.type} has a height`);
    w.events.length = 0;
  }
  for (const s of w.ships) assert.ok(!s.z && s.size3 === undefined, `${s.name} was touched`);
});

// ---------------------------------------------------------------- the switch

test('on, off, on: every ship is its 3D size, its own size, and its 3D size again', () => {
  const w = rangeWorld(3, 'men2'), all = [];
  for (const [i, type] of [...TYPES, 'turret', 'outpost'].entries()) all.push(dummy(w, type, FLEETS[i % 4], QUIET.x + 600 * (i + 1), QUIET.y));
  const own = all.map((o) => [o.radius, o.hull, o.stations.map((q) => [q.lx, q.ly])]), mine = w.player.radius;
  const check = (k3, msg) => all.forEach((o, i) => {
    const k = k3 ? FP.size[o.type] : 1;
    near(o.radius, own[i][0] * k, 1e-6, `${msg}: ${o.type} radius`);
    o.stations.forEach((q, j) => { near(q.lx, own[i][2][j][0] * k, 1e-6, `${msg}: ${o.type} ${q.id}`); near(q.ly, own[i][2][j][1] * k, 1e-6, `${msg}: ${o.type} ${q.id}`); });
    near(o.hull.radius, o.radius, 1e-6, `${msg}: ${o.type} hull`);
  });
  setFp(w, true); check(true, 'on'); setFp(w, true); check(true, 'on twice');
  setFp(w, false); check(false, 'off'); setFp(w, false); check(false, 'off twice');
  for (let i = 0; i < 5; i++) { setFp(w, true); setFp(w, false); }
  check(false, 'after five times');
  setFp(w, true); check(true, 'on again');
  const late = dummy(w, 'fighter', 'men', QUIET.x, QUIET.y + 900);
  near(late.radius, all[1].radius, 1e-6, 'a ship that arrives in 3D mode comes in the 3D size');
  setFp(w, false);
  near(late.radius, own[1][0], 1e-6, 'and gets its own size when the crew goes back');
  assert.equal(w.player.radius, mine, "the crew's own ship never changes");
});

test('switching in the middle of a fight, again and again, loses nobody and breaks nothing', () => {
  const w = newWorld(5), info = buildScenario(w, { kind: 'raid', level: 5, kit: 'men', fleet: 'plush' }), bot = makeBot('ok', 5);
  for (let i = 0; i < 2400; i++) {
    if (i % 200 === 100) setFp(w, !w.fp);
    simStep(w, botControls(w, bot, DT), DT);
    w.events.length = 0; w.dialog = null;
    for (const s of w.ships) assert.ok(Number.isFinite(s.x + s.y + (s.z || 0) + s.hp + s.radius), `tick ${i}: ${s.name} is not a number`);
  }
  assert.ok(info.foes.some((id) => { const o = w.byId.get(id); return !o || o.hp < o.maxHp; }), 'the crew hit something in both views');
});

// ---------------------------------------------------------------- where shots go

for (const gun of GUNS) {
  test(`${gun}: aimed at the engine from behind, the quarter and the side, it goes offline on every enemy hull`, () => {
    const slow = [];
    for (const type of TYPES) for (const fac of FLEETS) for (const b of [180, 135, 91]) {
      const { w, o } = range(type, fac, b, 250, { gun: { id: gun, mk: 1 } }, { tough: false, level: 3 });
      o.floor = 0.5; // it may not pop before its engine does
      const limit = gun === 'bubble' ? 60 : 30;
      if (!firePart(w, o, 'engine', limit)) slow.push(`${type} ${fac} from ${b}: engine at ${Math.round(stationOf(o, 'engine').integ)}`);
    }
    assert.deepEqual(slow, []);
  });
}

test('the part under the crosshair is the part that gets hurt, and the others are not', () => {
  for (const part of ['engine', 'guns', 'reactor', 'helm']) {
    const { w, o } = range('flagship', 'men', part === 'engine' ? 180 : 90, 330, {}, { tough: false, hull: 'men2' }); // (the Tri-Cannon's fan spreads)
    o.floor = 0.5;
    eyeOf(w.player, 'gun', E);
    assert.ok(partPoint(o, part, E.x, E.y, E.z, P), `${part} shows from there`);
    const c = lookAt(w, P.x, P.y, P.z);
    hold(w, c);
    assert.equal(w.fp.hit.ship, o); assert.equal(w.fp.hit.part, part, 'the card names it');
    assert.equal(w.player.ctl.sub, part === 'guns' ? 'weapons' : part);
    assert.ok(firePart(w, o, part, 30), `${part} went offline`);
    for (const q of o.stations) if (q.id !== part) assert.ok(q.integ > 60, `${q.id} is at ${q.integ} after shooting the ${part}`);
  }
});

test('plain hull: a shot between the parts hurts the hull, and no part goes offline from one', () => {
  const { w, o } = range('flagship', 'plush', 0);
  eyeOf(w.player, 'gun', E);
  // a point of the bow that belongs to no part, found the way a gunner would: by looking around
  let at = null;
  for (let i = -20; i <= 20 && !at; i++) for (let j = -6; j <= 6 && !at; j++) {
    const yaw = (i / 20) * Math.atan2(o.radius, 330), pitch = (j / 6) * 0.05 + Math.atan2(-E.z, 330), k = Math.cos(pitch);
    const d = [Math.cos(yaw) * k, Math.sin(yaw) * k, Math.sin(pitch)];
    if (hullHit(o, E.x, E.y, E.z, ...d) > 0 && !partHit(o, E.x, E.y, E.z, ...d)) at = { yaw, pitch };
  }
  assert.ok(at, 'there is bare hull to see from the front');
  const c = blankControls(), hp = o.hp;
  c.fp = { turn: 0, yaw: at.yaw, pitch: at.pitch, sight: 'gun' }; c.weapons.fire = true;
  hold(w, c);
  assert.equal(w.fp.hit.ship, o); assert.equal(w.fp.hit.part, null, 'the card says HULL'); assert.equal(w.player.ctl.sub, null);
  for (let i = 0; i < 180; i++) hold(w, c);
  assert.ok(o.hp < hp, 'the hull is hurt'); assert.ok(o.stations.every((q) => !q.offline));
});

for (const gun of GUNS) {
  test(`${gun}: aimed high over a ship, or past its side, it does no harm`, () => {
    for (const [dy, dz] of [[0, 1.6], [3.5, 0], [-3.5, 0]]) { // the Tri-Cannon fans its bolts out a little: well beside it
      const { w, o } = range('frigate', 'men', 90, 330, { gun: { id: gun, mk: 1 } }), hp = o.hp;
      const c = lookAt(w, o.x, o.y + dy * o.radius, dz * o.radius);
      c.weapons.fire = true;
      for (let i = 0; i < 240; i++) { hold(w, c); assert.equal(w.fp.hit.ship, null, 'nothing under the crosshair'); }
      if (gun === 'storm') continue; // it finds what is near its line by itself: the next test
      assert.equal(o.hp, hp, `aimed ${dy ? 'beside' : 'over'} it`);
    }
  });
}
test('storm: a ship well off the sight line, sideways or up, is left alone', () => {
  const wide = TECH.storm.cone + 0.5;
  for (const [yaw, pitch] of [[wide, 0], [-wide, 0], [0, FP.pitchMax]]) {
    const { w, o } = range('fighter', 'men', 90, 330, { gun: { id: 'storm', mk: 1 } }), hp = o.hp, c = blankControls();
    c.fp = { turn: 0, yaw, pitch, sight: 'gun' }; c.weapons.fire = true;
    for (let i = 0; i < 180; i++) hold(w, c);
    assert.equal(o.hp, hp, `sight at ${yaw.toFixed(2)}, ${pitch.toFixed(2)}`);
  }
});

test('ships weave up and down, come level when they are close, and are hit where they are seen', () => {
  const { w, s, o } = range('fighter', 'pirates', 90, 480);
  o.immovable = false;
  let lo = 0, hi = 0, hits = 0;
  for (let i = 0; i < 20 * 60; i++) {
    const c = lookAt(w, o.x, o.y, o.z);
    c.weapons.fire = true; o.x = s.x + 480; o.y = s.y; o.vx = o.vy = 0;
    hold(w, c);
    lo = Math.min(lo, o.z); hi = Math.max(hi, o.z);
    assert.equal(w.fp.hit.ship, o, 'looking at it is looking at it, however high it is');
    for (const ev of w.events) if (ev.type === 'hit' && ev.ship === o) hits++;
    w.events.length = 0;
  }
  assert.ok(hi > 30 && lo < -30, `it weaves (${lo.toFixed(0)} to ${hi.toFixed(0)})`);
  assert.ok(hits > 40, `the bolts follow it up and down (${hits} hits)`);
  for (let i = 0; i < 240; i++) { o.x = s.x + o.radius + s.radius + 60; o.y = s.y; o.vx = o.vy = 0; hold(w, blankControls()); }
  near(o.z, 0, 3, 'side by side it is level with the crew, or ships could fly through each other');
});

test('the guns lead a moving target: shots meet a ship that crosses the sight', () => {
  for (const v of [0, 90, 180]) {
    const { w, s, o } = range('fighter', 'men', 90, 420);
    o.immovable = false;
    let shots = 0, hits = 0, y = s.y - 200;
    for (let i = 0; i < 260; i++) {
      y += v * DT; o.x = s.x + 420; o.y = y; o.vx = 0; o.vy = v;
      const c = lookAt(w, o.x, o.y, o.z);
      c.weapons.fire = i < 200;
      hold(w, c);
      for (const ev of w.events) { if (ev.type === 'shot' && ev.player) shots++; if (ev.type === 'hit' && ev.ship === o) hits++; }
      w.events.length = 0;
    }
    assert.ok(shots > 5 && hits >= 0.8 * shots, `at ${v} a second: ${hits} hits of ${shots} shots`);
  }
});

test('jammed: nothing is recognised or led, but the guns still fire where they point', () => {
  const { w, s, o } = range('frigate', 'men', 90), hp = o.hp;
  s.jamT = 60;
  const c = lookAt(w, o.x, o.y, o.z || 0);
  c.weapons.fire = true;
  for (let i = 0; i < 180; i++) { s.jamT = 60; hold(w, c); assert.equal(w.lock, null); assert.equal(w.fp.jam, true); }
  assert.equal(s.ctl.targetId, null); assert.equal(s.ctl.sub, null);
  assert.ok(o.hp < hp, 'a shot straight at it still hits');
  s.jamT = 0;
  hold(w, c);
  assert.equal(w.lock, o, 'and the sight clears');
});

test('the lock stays a moment after the sight leaves a ship, then goes', () => {
  const { w, o } = range('fighter', 'men', 90);
  hold(w, lookAt(w, o.x, o.y, o.z || 0));
  assert.equal(w.lock, o);
  const away = blankControls();
  away.fp = { turn: 0, yaw: 2.5, pitch: 0, sight: 'gun' };
  for (let i = 0; i < 0.5 * FP.lockHold * 60; i++) hold(w, away);
  assert.equal(w.lock, o, 'the target card does not flicker');
  for (let i = 0; i < FP.lockHold * 60; i++) hold(w, away);
  assert.equal(w.lock, null);
});

test('a flat aim (bots, a keyboard that flies and shoots) finds the height by itself', () => {
  const { w, s, o } = range('scout', 'fantasy', 90, 450), hp = o.hp;
  for (let i = 0; i < 600; i++) {
    const c = blankControls();
    c.weapons.ax = 1; c.weapons.ay = 0; c.weapons.fire = true;
    o.x = s.x + 450; o.y = s.y;
    hold(w, c);
  }
  assert.ok(o.hp < hp, 'it hits a weaving ship');
});

// ---------------------------------------------------------------- the heavy weapons

const heavyKit = (id) => ({ heavy: { id, mk: 2 } });
test('each heavy weapon is fired from its own sight with the trigger, once a press, and hits what it looks at', () => {
  for (const id of ['singularity', 'swarm', 'dragonfire']) {
    const { w, s, o } = range('frigate', 'men', 90, id === 'dragonfire' ? 230 : 380, heavyKit(id), { hull: 'men2' }), hp = o.hp;
    s.energy = s.energyMax ?? s.energy;
    let fired = 0;
    for (let i = 0; i < 6 * 60; i++) {
      const c = lookAt(w, o.x, o.y, o.z || 0, 'heavy');
      c.weapons.fire = i < 90; // held: still only one
      hold(w, c);
      for (const ev of w.events) {
        if (ev.type === 'heavy' && ev.player) fired++;
        assert.ok(!(ev.type === 'shot' && ev.player), 'the main gun is silent while the crew looks through the heavy sight');
      }
      w.events.length = 0;
    }
    assert.equal(fired, 1, `${id}: one press, one shot`);
    assert.ok(o.hp < hp, `${id} hit what the sight was on`);
  }
});

test('the heavy button works from the gun sight too', () => {
  const { w, o } = range('frigate', 'men', 90, 380, heavyKit('singularity'), { hull: 'men2' }), hp = o.hp;
  for (let i = 0; i < 6 * 60; i++) { const c = lookAt(w, o.x, o.y, o.z || 0); c.weapons.heavy = i === 0; hold(w, c); }
  assert.ok(o.hp < hp);
});

test('a torpedo sent over a ship opens beyond it, not in it', () => {
  const { w, o } = range('fighter', 'men', 90, 170, heavyKit('singularity'), { hull: 'men2' }), c = lookAt(w, o.x, o.y, 110, 'heavy');
  c.weapons.fire = true;
  let open = null;
  for (let i = 0; i < 5 * 60 && !open; i++) { hold(w, c); open = w.events.find((ev) => ev.type === 'wellOpen') || null; w.events.length = 0; }
  assert.ok(open && open.x - o.x > o.radius + 40 && open.z > 60, `it opened ${open ? `${Math.round(open.x - w.player.x)} away, ${Math.round(open.z)} up` : 'never'}`);
});

test('kegs: the sight looks astern, and the barrels roll out there and blow up a chaser', () => {
  const { w, s, o } = range('fighter', 'pirates', 180, 330, heavyKit('kegs'), { hull: 'men2' }), hp = o.hp;
  assert.equal(sightOf(s, 'heavy'), 'stern');
  eyeOf(s, 'stern', E);
  assert.ok(E.x < s.x - 0.5 * s.radius, 'the camera sits at the stern');
  o.immovable = false;
  const c = lookAt(w, s.x + 400, s.y, 0, 'heavy');
  c.weapons.fire = true;
  hold(w, c);
  assert.equal(w.kegs.length, 1); assert.ok(w.kegs[0].x < s.x, 'behind the ship');
  for (let i = 0; i < 90; i++) hold(w, blankControls());
  o.x = w.kegs[0].x - 20; o.y = w.kegs[0].y; o.vx = o.vy = 0;
  for (let i = 0; i < 60; i++) hold(w, blankControls());
  assert.ok(o.hp < hp, 'boom');
});

// ---------------------------------------------------------------- what comes the other way

test('rockets and bubbles can be shot down by looking at them, and not by looking over them', () => {
  for (const what of ['rockets', 'bubbles']) for (const over of [false, true]) {
    const { w, s } = range('fighter', 'plush', 90, 5000);
    const e = what === 'rockets'
      ? { id: w.nextId++, x: s.x + 300, y: s.y, a: Math.PI, speed: 0, vmax: 0, turn: 0, life: 9, dmg: 10, mk: 1, target: null, sub: null, decoy: null, blind: 9, think: 9, idx: 0, volley: 0, src: { srcTeam: 'E', fromPlayer: false }, team: 'E', player: false, aim: Math.PI, seek: false, unguided: true, z: 25 }
      : { id: w.nextId++, x: s.x + 300, y: s.y, vx: 0, vy: 0, life: 9, soak: 6, soakMax: 6, dmg: 5, mk: 1, lockId: null, sub: null, src: { srcTeam: 'E', fromPlayer: false }, team: 'E', player: false, z: 25, vz: 0 };
    w[what].push(e);
    for (let i = 0; i < 90; i++) {
      e.x = s.x + 300; e.y = s.y; e.z = 25;
      const c = lookAt(w, e.x, e.y, over ? 110 : 25);
      c.weapons.fire = true;
      hold(w, c);
      if (!w[what].includes(e)) break;
    }
    assert.equal(w[what].includes(e), over, `${what}, aimed ${over ? 'over' : 'at'} it`);
  }
});

test("who hurts whom: the enemy hits the crew harder in 3D, the crew hits harder too, and a convoy takes no more than its size", () => {
  // the same hit of 10, in both views: [what the ship lost in 3D over what it lost in the classic view]
  const ratio = (pick, o) => {
    const [flat, deep] = [false, true].map((on) => {
      const w = rangeWorld(3, 'tricannon');
      if (on) setFp(w, true);
      const t = pick(w);
      t.armor = 0; t.shFore = t.shAft = 0; t.maxHp = t.hp = 1e4;
      damageShip(w, t, 10, { x: t.x, y: t.y, why: 'plasma', ...o });
      return 1e4 - t.hp;
    });
    assert.ok(flat > 0 && deep > 0);
    return deep / flat;
  };
  const enemy = (w) => dummy(w, 'frigate', 'men', QUIET.x + 400, QUIET.y);
  const boss = (w) => Object.assign(dummy(w, 'flagship', 'men', QUIET.x + 400, QUIET.y), { boss: true });
  const convoy = (type) => (w) => Object.assign(dummy(w, type, 'men', QUIET.x + 400, QUIET.y), { team: 'P' });
  near(ratio((w) => w.player, { srcTeam: 'E' }), FP.hurt, 0.01, 'the crew, hit by an enemy');
  near(ratio(enemy, { fromPlayer: true }), FP.punch, 0.01, 'an enemy, hit by the crew');
  near(ratio(boss, { fromPlayer: true }), FP.punchBoss, 0.01, 'a flagship, hit by the crew');
  for (const type of ['scout', 'freighter']) near(ratio(convoy(type), { srcTeam: 'E' }), FP.friend / FP.size[type], 0.01, `a ${type} in a convoy`);
});

test('enemy gunners aim closer and wait less in 3D the higher their level, flagships do not, and all of it goes back', () => {
  const w = rangeWorld(3, 'men2'), at = (type, level, extra = {}) => dummy(w, type, 'men', QUIET.x + 700, QUIET.y, { level, mode: 'patrol', ...extra });
  const all = [at('fighter', 1), at('frigate', 5), at('fighter', 8), at('flagship', 8)];
  all[3].boss = true;
  assert.ok(all.every((o) => o.ai && o.ai.err > 0));
  const own = all.map((o) => [o.ai.err, o.ai.burst]);
  const same = (o, i) => { assert.equal(o.ai.err, own[i][0]); assert.equal(o.ai.burst, own[i][1]); };
  for (let turn = 0; turn < 3; turn++) {
    setFp(w, true);
    [0, 4, 7].forEach((L, i) => {
      near(all[i].ai.err, own[i][0] * FP.err[L], 1e-9, `aim of level ${L + 1}`);
      near(all[i].ai.burst[1], own[i][1][1] * FP.pause[L], 1e-9, `pause of level ${L + 1}`);
      assert.equal(all[i].ai.burst[0], own[i][1][0]);
    });
    same(all[3], 3);
    setFp(w, false);
    all.forEach(same);
  }
  for (const list of [FP.err, FP.pause]) { assert.equal(list.length, 8); assert.ok(list.every((k) => k > 0.5 && k <= 1)); }
});

test('a ship to be captured that runs with its shields aft carries them even in 3D, where its engine only shows from behind', () => {
  const w = rangeWorld(3, 'men2'), o = dummy(w, 'frigate', 'men', QUIET.x + 700, QUIET.y);
  Object.assign(o, { ai: null, capture: true, focus: 'aft', shareTarget: 0.2, shCapBase: 100, foreShare: 0.2 });
  runSteps(w, 3); near(o.foreShare, 0.2, 1e-6, 'classic: thin in front, so get in front of it');
  setFp(w, true); runSteps(w, 3); near(o.foreShare, FP.runner, 1e-6, '3D: even');
  setFp(w, false); runSteps(w, 3); near(o.foreShare, 0.2, 1e-6, 'and aft again in the classic view');
});

test('an enemy crew takes longer to start mending a part in 3D', () => {
  assert.ok(FP.mend > 2.5);
  const { w, o } = range('frigate', 'men', 180);
  const q = stationOf(o, 'engine');
  q.integ = 40; q.hitT = w.t;
  runSteps(w, FP.mend - 0.3);
  assert.equal(q.integ, 40);
  runSteps(w, 1.3);
  assert.ok(q.integ > 40);
});

// ---------------------------------------------------------------- whole fights

test('long fights stay sound: no number is lost, with bots and with hands, over every fleet and kit', () => {
  for (const [i, o] of [
    { kind: 'raid', level: 8, kit: 'men', fleet: 'plush' }, { kind: 'raid', level: 6, kit: 'plush', fleet: 'pirates' },
    { kind: 'raid', level: 7, kit: 'fantasy', fleet: 'men' }, { kind: 'finale', level: 5, cls: 3, kit: 'pirates', fleet: 'fantasy' },
  ].entries()) for (const hands of [false, true]) {
    const w = newWorld(60 + i);
    setFp(w, true);
    buildScenario(w, o);
    const H = hands ? makeHands('kid', i + 1) : null, bot = makeBot('ok', i + 1);
    for (let n = 0; n < 60 * 60; n++) {
      simStep(w, H ? handsControls(w, H, DT) : botControls(w, bot, DT), DT);
      if (n % 15 === 0) {
        for (const s of w.ships) assert.ok(Number.isFinite(s.x + s.y + s.vx + s.vy + s.a + (s.z || 0) + (s.vz || 0) + s.hp + s.shFore + s.shAft), `${o.kind} ${o.kit} tick ${n}: ${s.name}`);
        for (const k of ['shots', 'bubbles', 'rockets', 'torps', 'kegs', 'wells']) for (const e of w[k]) assert.ok(Number.isFinite(e.x + e.y + (e.z || 0)), `${o.kind} ${o.kit} tick ${n}: ${k}`);
        const F = w.fp;
        assert.ok(Number.isFinite(F.yaw + F.pitch + F.p.x + F.p.y + F.p.z + F.turnV), 'the sight');
        assert.ok(Math.abs(F.pitch) <= FP.pitchMax + 1e-9);
      }
      for (const ev of w.events) assert.ok(ev.type === 'msg' || ev.type === 'text' || Number.isFinite(ev.z), `${ev.type} has no height`);
      w.events.length = 0; w.dialog = null;
      if (w.player && !w.player.alive) break;
    }
  }
});

test('a crew of small children on two pads wins its first raids in 3D', () => {
  let won = 0, n = 0;
  for (const level of [1, 2]) for (const [i, fleet] of FLEETS.entries()) {
    n++;
    if (runFight({ kind: 'raid', level, fleet, kit: FLEETS[(i + 1) % 4], skill: 'kid', seed: 500 + i, fp: true, hands: true, maxT: 300 }).win) won++;
  }
  assert.ok(won >= n - 1, `${won} of ${n}`);
});

test('the helm in the cockpit: right turns right, the wheel eases in, and letting go stops the turn', () => {
  const { w, s } = range('fighter', 'men', 90, 3000), a0 = s.a;
  const steer = (turn) => { const c = blankControls(); c.fp = { turn, yaw: 0, pitch: 0, sight: 'gun' }; return c; };
  simStep(w, steer(1), DT);
  const first = s.a - a0;
  for (let i = 0; i < 60; i++) simStep(w, steer(1), DT);
  assert.ok(s.a - a0 > 0.2, 'positive is to starboard'); assert.ok(first < 0.02, 'it does not snap');
  for (let i = 0; i < 60; i++) simStep(w, steer(0), DT);
  const rest = s.a;
  for (let i = 0; i < 60; i++) simStep(w, steer(0), DT);
  near(s.a, rest, 0.02, 'and it holds its heading');
});

test('the two chases say where the engine is in 3D (behind), keep the classic words, and follow a change of view', () => {
  for (const [tpl, classic, in3] of [['st_pir_2', /FRONT/, /BEHIND/], ['pir_heist', /front/, /behind/]]) {
    const w = newWorld(11), bot = makeBot('ok', 1);
    buildScenario(w, { kind: 'tpl', tpl, level: 4, kit: 'pirates' });
    const helm = () => { simStep(w, botControls(w, bot, DT), DT); const h = missionHint(w); return h ? h.advice.helm : ''; };
    let a = '';
    for (let i = 0; i < 3600 && !classic.test(a); i++) a = helm();
    assert.match(a, classic, `${tpl} classic`);
    setFp(w, true);
    assert.match(helm(), in3, `${tpl} in 3D`);
    setFp(w, false);
    assert.match(helm(), classic, `${tpl} and back`);
  }
});
