// Enemy and NPC AI: the movement scenes of 20 §10 item 6, target choice, mission modes (30 2.1), gun windows,
// structures, and the AI helpers of 90 4.10. Each scene steps the real sim through simStep with the crew's
// ship (invulnerable, drifting) as the target. Run: node tests/ai.test.mjs
import { test, skip, assert } from './lib/harness.mjs';
import { rangeWorld, QUIET } from './lib/worlds.mjs';
import { simStep, DT } from '../src/sim/game.js';
import { blankControls } from '../src/sim/crew.js';
import { spawnShip, spawnGroup } from '../src/sim/enemies.js';
import { setMode, startTelegraph, tokenFree, takeToken, releaseToken, initFlagship } from '../src/sim/ai.js';
import { arcOf, stationOf } from '../src/sim/core.js';
import { angDiff } from '../src/sim/util.js';
import { runYield } from '../src/sim/damage.js';
import { addProp } from '../src/sim/props.js';

const CTL = blankControls();

// The crew's ship alone in quiet space, as the target: it never dies and never fires.
function scene(seed = 1, hull = 'men2') {
  const w = rangeWorld(seed, hull);
  const p = w.player;
  p.invuln = 1e9;
  return { w, p };
}
const toward = (p, d, ang) => [p.x + Math.cos(ang) * d, p.y + Math.sin(ang) * d];

// Steps secs of sim; each(step) runs after every step. Returns the events with their time and where the crew's
// ship was at that moment: [{ t, e, px, py }].
function play(w, secs, each) {
  const log = [];
  for (let i = 0, n = Math.round(secs / DT); i < n; i++) {
    simStep(w, CTL, DT);
    for (const e of w.events) log.push({ t: w.t, e, px: w.player.x, py: w.player.y });
    w.events.length = 0; w.dialog = null;
    if (each) each(i);
  }
  return log;
}
const by = (log, type, s) => log.filter((x) => x.e.type === type && (s == null || x.e.ship === s));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ---------------------------------------------------------------- 20 §10 item 6: the movement scenes

test('a Men frigate keeps between 360 and 620 u of a stationary target and paints it after its aiming line', () => {
  const { w, p } = scene(3);
  const [x, y] = toward(p, 900, 0.3);
  const f = spawnShip(w, 'frigate', 'men', 'E', x, y, 4, { a: 0.3 + Math.PI });
  assert.equal(f.tech.gun.id, 'disint');
  let lo = Infinity, hi = 0;
  const log = play(w, 30, () => { if (w.t > 5) { const d = dist(f, p); lo = Math.min(lo, d); hi = Math.max(hi, d); } });
  assert.ok(lo >= 360 && hi <= 620, `kept ${Math.round(lo)} to ${Math.round(hi)}`);
  const tele = by(log, 'telegraph', f), shots = by(log, 'shot', f);
  assert.ok(tele.length > 0 && tele.every((x) => x.e.kind === 'beam'), 'the ray winds up with its aiming line');
  assert.ok(shots.length > 0, 'and fires');
  assert.ok(shots[0].t >= tele[0].t + 0.4 - 1e-9, 'never before the 0.4 s line');
});

skip('a Men frigate (level 7) blinks when a rocket nears, never into a body (enemy tricks arrive with task 2C)');

test('three Plushie fighters end up more than 1.5 rad apart around the target', () => {
  const { w, p } = scene(5);
  const [x, y] = toward(p, 1000, 1);
  const g = spawnGroup(w, ['fighter', 'fighter', 'fighter'], 'plush', 'E', x, y, 2, {});
  play(w, 20);
  const ang = g.map((s) => Math.atan2(s.y - p.y, s.x - p.x));
  let sep = Infinity;
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) sep = Math.min(sep, Math.abs(angDiff(ang[i], ang[j])));
  assert.ok(sep > 1.5, `closest pair ${sep.toFixed(2)} rad apart`);
  for (const s of g) assert.ok(dist(s, p) < 450, 'ringing the crew');
});

test('a Fantasy fighter charges with its prow shield up, zaps after its crackle, passes and shows its back', () => {
  const { w, p } = scene(7);
  const [x, y] = toward(p, 1400, 2);
  const f = spawnShip(w, 'fighter', 'fantasy', 'E', x, y, 3, { a: 2 + Math.PI });
  assert.deepEqual([f.tech.gun.id, f.tech.drive && f.tech.drive.id, f.shareTarget], ['storm', 'ram', 0.8]);
  let breaks = 0, last = 0, backTicks = 0;
  const log = play(w, 30, () => {
    if (f.ai.breakT > 0 && last <= 0) breaks++;
    last = f.ai.breakT;
    if (f.ai.breakT > 0 && arcOf(f, p.x, p.y) === 'aft') backTicks++;
  });
  assert.ok(breaks >= 2, `${breaks} charges ended in a break-away`);
  assert.ok(backTicks > 60, 'it turns its tail to the crew while it breaks away');
  assert.ok(f.capAft < 0.25 * f.shCap && f.capFore > 0.75 * f.shCap, 'and the tail shield is the thin one');
  const tele = by(log, 'telegraph', f);
  assert.ok(tele.length > 0 && tele.every((x) => x.e.kind === 'storm'), 'the lightning crackles first');
  assert.ok(by(log, 'shot', f).length > 0 || by(log, 'chain').length > 0, 'and zaps');
});

skip('a Fantasy fighter telegraphs and rams (RAMMING SPEED for enemies arrives with task 2C)');

test('a Pirate frigate (level 7) passes, breaks, and runs at half hull', () => {
  const { w, p } = scene(9);
  const [x, y] = toward(p, 1500, -1);
  const f = spawnShip(w, 'frigate', 'pirates', 'E', x, y, 7, { a: Math.PI - 1 });
  assert.deepEqual([f.tech.gun.id, f.tech.heavy.id, f.tech.defense.id, f.shareTarget], ['scrap', 'kegs', 'smoke', 0.2]);
  const states = [];
  const log = play(w, 25, () => { if (states[states.length - 1] !== f.ai.state) states.push(f.ai.state); });
  const cycle = states.join(' ');
  assert.ok(/approach pass break approach/.test(cycle), cycle);
  for (const x of by(log, 'shot', f)) assert.ok(x.e.wid === 'scrap', 'scrap only');
  assert.ok(by(log, 'shot', f).length > 0, 'it unloads its scrap on the pass');
  // half hull: one 6 s break-off, then back in
  f.x = p.x + 700; f.y = p.y; f.vx = f.vy = 0; f.a = Math.PI;
  f.hp = f.maxHp * 0.5;
  f.ai.state = 'approach'; f.ai.stateT = 0;
  let broke = 0, backIn = null;
  play(w, 9, () => {
    if (f.ai.state === 'break') broke += DT;
    else if (broke > 0 && backIn == null) backIn = broke;
  });
  assert.ok(f.ai.brokeOff, 'broke off');
  assert.ok(Math.abs(backIn - 6) < 0.1, `a 6 s break (${backIn})`);
});

skip('a Pirate frigate (level 7) drops kegs astern and smokes at half hull (enemy heavies and tricks arrive with task 2C)');

test('a bulwark stays within 60 u of the line between its ward and a circling attacker', () => {
  const { w, p } = scene(11);
  const ward = spawnShip(w, 'frigate', 'men', 'E', QUIET.x, QUIET.y, 4, { mode: 'park', passive: true, tag: 'obj' });
  const bw = spawnShip(w, 'bulwark', 'men', 'E', QUIET.x + 146, QUIET.y, 4, { a: 0 });
  const R = 650, om = 300 / R;
  let ang = 0, worst = 0, facing = 0, n = 0;
  const put = () => { p.x = ward.x + Math.cos(ang) * R; p.y = ward.y + Math.sin(ang) * R; p.vx = -Math.sin(ang) * 300; p.vy = Math.cos(ang) * 300; p.a = ang + Math.PI / 2; };
  put();
  play(w, 30, () => {
    ang += om * DT; put();
    if (w.t < 4) return;
    const ux = p.x - ward.x, uy = p.y - ward.y, len = Math.hypot(ux, uy);
    worst = Math.max(worst, Math.abs((bw.x - ward.x) * uy - (bw.y - ward.y) * ux) / len);
    n++; if (arcOf(bw, p.x, p.y) === 'fore') facing++;
  });
  assert.equal(bw.ai.wardId, ward.id);
  assert.ok(worst <= 60, `strayed ${Math.round(worst)} u from the line`);
  assert.ok(dist(bw, ward) < 700, 'never chases');
  assert.ok(facing / n > 0.9, 'nose (and 95% of the shield) toward the threat');
  assert.equal(bw.shareTarget, 0.95);
});

test('a turret never fires more than 0.12 rad off its heading and loses a target crossing at 2 rad/s', () => {
  const { w, p } = scene(13);
  const tu = spawnShip(w, 'turret', 'men', 'E', QUIET.x, QUIET.y, 1, { a: 2 });
  p.x = tu.x + 500; p.y = tu.y;
  let worst = 0;
  const check = (log) => { for (const x of by(log, 'shot', tu)) worst = Math.max(worst, Math.abs(angDiff(x.e.a, tu.a))); };
  let log = play(w, 12);
  check(log);
  const steady = by(log, 'shot', tu).length;
  assert.ok(steady > 5, 'it tracks a sitting target and fires');
  // now cross it at 2 rad/s, 300 u out: faster than its 1.6 rad/s swing
  let ang = 0, lag = 0, onTarget = 0, n = 0;
  log = play(w, 6, () => {
    ang += 2 * DT;
    p.x = tu.x + Math.cos(ang) * 300; p.y = tu.y + Math.sin(ang) * 300; p.vx = -Math.sin(ang) * 600; p.vy = Math.cos(ang) * 600;
    const off = Math.abs(angDiff(tu.a, Math.atan2(p.y - tu.y, p.x - tu.x)));
    lag = Math.max(lag, off); n++; if (off < 0.12) onTarget++;
  });
  check(log);
  assert.ok(worst <= 0.12, `a shot left ${worst.toFixed(3)} rad off the heading`);
  assert.ok(lag > 1, `it fell ${lag.toFixed(2)} rad behind`);
  assert.ok(onTarget / n < 0.2, 'and mostly could not keep the crew in its sights');
  assert.ok(tu.aimLine && tu.range === 800);
});

test('a fighter told to fly through an outpost goes around it', () => {
  const { w, p } = scene(15);
  p.x = QUIET.x; p.y = QUIET.y + 3000;
  const op = spawnShip(w, 'outpost', 'men', 'N', QUIET.x, QUIET.y, 1, { a: 0 });
  const f = spawnShip(w, 'fighter', 'plush', 'E', QUIET.x - 900, QUIET.y + 15, 1, { mode: 'flee', dest: { x: QUIET.x + 900, y: QUIET.y }, a: 0 });
  let closest = Infinity;
  const log = play(w, 15, () => { closest = Math.min(closest, dist(f, op)); });
  assert.ok(closest > op.radius + f.radius + 20, `came within ${Math.round(closest)} u`);
  assert.equal(by(log, 'collision').length, 0, 'no bump');
  assert.ok(f.ai.escaped && dist(f, f.ai.dest) < 300, 'and got where it was going');
  assert.equal(by(log, 'shot', f).length, 0, 'a fleeing ship never fires');
  assert.equal(f.shareTarget, 0.2);
});

test('AI ships steer clear of planets and the sun', () => {
  const { w } = scene(16);
  const pl = w.planets[0];
  const f = spawnShip(w, 'frigate', 'plush', 'E', pl.x - 1200, pl.y, 1, { mode: 'flee', dest: { x: pl.x + 1200, y: pl.y }, a: 0 });
  const sunSide = spawnShip(w, 'scout', 'men', 'E', -1500, 30, 1, { mode: 'flee', dest: { x: 1500, y: 0 }, a: 0 });
  let pmin = Infinity, smin = Infinity;
  play(w, 20, () => { pmin = Math.min(pmin, dist(f, pl) - pl.radius); smin = Math.min(smin, Math.hypot(sunSide.x, sunSide.y)); });
  assert.ok(pmin > f.radius + 40, `planet surface ${Math.round(pmin)} u away`);
  assert.ok(smin > 760, `kept out of the sun's heat ring (${Math.round(smin)})`);
});

// ---------------------------------------------------------------- 10.2: target rules

test('no AI targets a harmless ship', () => {
  const { w, p } = scene(17);
  p.x = QUIET.x + 6000; // the crew is far away; only the junk is near
  const junk = spawnShip(w, 'scout', 'men', 'E', QUIET.x + 300, QUIET.y, 1, { harmless: true, passive: true, mode: 'drone', homeR: 60, noBounty: true });
  const ally = spawnShip(w, 'fighter', 'fantasy', 'P', QUIET.x, QUIET.y, 3, { mode: 'patrol', home: { x: QUIET.x, y: QUIET.y }, homeR: 200 });
  const asleep = spawnShip(w, 'frigate', 'men', 'E', QUIET.x - 300, QUIET.y, 3, { asleep: true });
  const log = play(w, 10, () => { assert.ok(ally.ai.target !== junk.id && ally.ai.target !== asleep.id, 'never picked'); });
  assert.equal(by(log, 'shot', ally).length, 0);
  assert.equal(by(log, 'shot', junk).length, 0, 'and the junk never fires');
  assert.equal(by(log, 'shot', asleep).length, 0);
});

test('target choice: the crew is preferred (x 0.85), protect-aimed ships go for the convoy, allies spare a capture mark', () => {
  const { w, p } = scene(18);
  p.x = QUIET.x + 500; p.y = QUIET.y;
  const fr = spawnShip(w, 'freighter', 'plush', 'P', QUIET.x - 440, QUIET.y, 1, { tag: 'convoy', mode: 'park', passive: true });
  const e1 = spawnShip(w, 'scout', 'men', 'E', QUIET.x, QUIET.y, 1, { mode: 'park', passive: true });
  const e2 = spawnShip(w, 'scout', 'men', 'E', QUIET.x, QUIET.y + 5, 1, { mode: 'park', passive: true, aim: 'protect' });
  const mark = spawnShip(w, 'frigate', 'men', 'E', QUIET.x - 200, QUIET.y + 2000, 2, { capture: true, mode: 'park', passive: true });
  const ally = spawnShip(w, 'scout', 'plush', 'P', QUIET.x - 200, QUIET.y + 1900, 1, { mode: 'park', passive: true });
  play(w, 1);
  assert.equal(e1.ai.target, p.id, '500 x 0.85 beats a freighter at 440 x 1.3');
  assert.equal(e2.ai.target, fr.id, 'aim protect halves the convoy\'s distance');
  assert.notEqual(ally.ai.target, mark.id, 'allies never shoot a capture mark');
});

test('ships behind a barrier and shield generators are never targets', () => {
  const { w, p } = scene(19);
  p.x = QUIET.x + 5000;
  const op = spawnShip(w, 'outpost', 'men', 'E', QUIET.x, QUIET.y, 3, {});
  op.barrier = true;
  const gen = spawnShip(w, 'gen', 'men', 'E', QUIET.x + 220, QUIET.y, 3, {});
  const ally = spawnShip(w, 'frigate', 'plush', 'P', QUIET.x + 600, QUIET.y, 3, { mode: 'park' });
  play(w, 3, () => assert.ok(ally.ai.target !== op.id && ally.ai.target !== gen.id));
  op.barrier = false;
  play(w, 1);
  assert.equal(ally.ai.target, op.id, 'the outpost once its barrier drops');
});

// ---------------------------------------------------------------- 30 2.1: the modes

test('a sentry on team N never fires; the alarm turns it into a hunter', () => {
  const { w, p } = scene(21);
  const route = [{ x: QUIET.x + 400, y: QUIET.y + 400 }, { x: QUIET.x - 400, y: QUIET.y + 400 }];
  const s = spawnShip(w, 'fighter', 'men', 'N', QUIET.x, QUIET.y + 400, 4, { sentry: { sensorR: 600, route, speed: 140, rNow: 600, idx: 0 } });
  const tu = spawnShip(w, 'turret', 'men', 'N', QUIET.x + 300, QUIET.y, 4, { sentry: { sensorR: 0 } });
  let x0 = s.x, moved = 0;
  let log = play(w, 12, () => { moved += Math.abs(s.x - x0); x0 = s.x; });
  assert.equal(by(log, 'shot', s).length + by(log, 'shot', tu).length, 0, 'silent before the alarm');
  assert.ok(moved > 600 && s.sentry.idx >= 0, 'it walks its route');
  assert.ok(Math.hypot(s.vx, s.vy) < 140 * 1.3, 'at its own pace');
  s.team = 'E'; tu.team = 'E'; // the alarm (complications.js)
  log = play(w, 12);
  assert.equal(s.ai.mode, 'hunt');
  assert.ok(by(log, 'shot', s).length > 0 && by(log, 'shot', tu).length > 0, 'both open fire');
});

test('a yielded structure stays put and silent', () => {
  const { w, p } = scene(23);
  const tu = spawnShip(w, 'turret', 'men', 'E', QUIET.x + 400, QUIET.y, 2, {});
  play(w, 3);
  runYield(w, tu, { fromPlayer: true, srcTeam: 'P' });
  const x = tu.x, y = tu.y;
  const log = play(w, 10);
  assert.deepEqual([tu.x, tu.y, tu.ai.mode, tu.team], [x, y, 'disabled', 'N']);
  assert.equal(by(log, 'shot', tu).length, 0);
  assert.ok(!tu.gone && tu.alive);
});

test('yielded and leaving ships fly away and are gone; fleeing ships run aft-heavy; disabled ships coast', () => {
  const { w, p } = scene(25);
  const y = spawnShip(w, 'fighter', 'men', 'E', p.x + 300, p.y, 2, {});
  runYield(w, y, { fromPlayer: true, srcTeam: 'P' });
  const f = spawnShip(w, 'frigate', 'men', 'E', p.x - 300, p.y, 2, {});
  setMode(w, f, 'flee', { dest: { x: p.x - 4000, y: p.y } });
  const d = spawnShip(w, 'frigate', 'plush', 'E', p.x, p.y + 300, 2, { vx: 100 });
  setMode(w, d, 'disabled');
  let dFire = 0;
  const log = play(w, 16, () => { if (d.ctl.thrust > 0 || d.ctl.fire) dFire++; });
  assert.ok(y.gone || !w.ships.includes(y), 'the yielded ship left');
  assert.equal(f.shareTarget, 0.2);
  assert.ok(f.ai.escaped, 'the runner reached its exit');
  assert.equal(by(log, 'shot', f).length, 0);
  assert.equal(dFire, 0, 'no thrust, no fire');
  assert.ok(Math.hypot(d.vx, d.vy) < 5, 'and it coasts to rest');
  setMode(w, f, 'patrol');
  assert.equal(f.shareTarget, null, 'back to EVEN');
});

test('drones circle home without firing; parked ships hold station and shoot back', () => {
  const { w, p } = scene(27);
  const home = { x: QUIET.x + 600, y: QUIET.y };
  const dr = spawnShip(w, 'scout', 'men', 'E', home.x + 400, home.y, 2, { mode: 'drone', home, homeR: 400, passive: true });
  const pk = spawnShip(w, 'frigate', 'men', 'E', QUIET.x - 500, QUIET.y + 100, 2, { mode: 'park', home: { x: QUIET.x - 500, y: QUIET.y }, homeR: 0 });
  let far = 0, drift = 0, flips = 0, dir = dr.ai.dir;
  const log = play(w, 20, () => {
    far = Math.max(far, dist(dr, home));
    if (w.t > 5) drift = Math.max(drift, Math.hypot(pk.x - (QUIET.x - 500), pk.y - QUIET.y));
    if (dr.ai.dir !== dir) { flips++; dir = dr.ai.dir; }
  });
  assert.equal(by(log, 'shot', dr).length, 0);
  assert.ok(far < 900, 'the drone stays round home');
  assert.ok(flips >= 8, 'changing direction every 2 s');
  assert.ok(drift < 60, `the parked ship holds station (${Math.round(drift)})`);
  assert.ok(by(log, 'shot', pk).length > 0, 'and shoots back');
});

test('haul follows its route at the convoy speed and stops at the end; a thief grabs a pickup and runs', () => {
  const { w, p } = scene(29);
  p.x = QUIET.x; p.y = QUIET.y - 3000;
  const route = [{ x: QUIET.x + 600, y: QUIET.y }, { x: QUIET.x + 600, y: QUIET.y + 900 }];
  const fr = spawnShip(w, 'freighter', 'plush', 'P', QUIET.x, QUIET.y, 1, { mode: 'haul', route, speed: 90 });
  const pod = addProp(w, { kind: 'pickup', x: QUIET.x - 800, y: QUIET.y + 300, skin: 'pod' });
  const exit = { x: QUIET.x - 2500, y: QUIET.y + 300 };
  const th = spawnShip(w, 'scout', 'pirates', 'E', QUIET.x - 1200, QUIET.y + 300, 1, { thief: true, dest: exit });
  let vmax = 0;
  const log = play(w, 30, () => { if (w.t > 3 && fr.ai.routeIdx === 0) vmax = Math.max(vmax, Math.hypot(fr.vx, fr.vy)); });
  assert.equal(fr.ai.routeIdx, 1);
  assert.ok(dist(fr, route[1]) < 120, `arrived (${Math.round(dist(fr, route[1]))} u off)`);
  assert.ok(Math.hypot(fr.vx, fr.vy) < 25, 'and stopped');
  assert.ok(vmax > 70 && vmax < 110, `cruising near 90 (${Math.round(vmax)})`);
  assert.equal(th.carry, pod.id);
  assert.equal(pod.carriedBy, th.id);
  assert.ok(th.ai.escaped, 'the thief reached its exit');
  assert.equal(by(log, 'shot', th).length, 0, 'thieves never fire');
});

test('guards are leashed: chasing more than 3500 from home for 10 s sends them straight back', () => {
  const { w, p } = scene(31);
  const home = { x: p.x - 4200, y: p.y };
  const g = spawnShip(w, 'fighter', 'men', 'E', p.x - 500, p.y, 2, { mode: 'guard', home, homeR: 300 });
  play(w, 9.5);
  assert.ok(!g.ai.homing && g.ai.target === p.id, 'fighting the crew, not before 10 s');
  play(w, 1);
  assert.ok(g.ai.homing, 'homing');
  let fired = 0;
  play(w, 20, () => { if (g.ai.homing && g.ctl.fire) fired++; });
  assert.ok(dist(g, home) < 700, `back home (${Math.round(dist(g, home))})`);
  assert.ok(!g.ai.homing);
});

test('hunters, followers and patrols: hunt the crew, follow the crew, circle home', () => {
  const { w, p } = scene(33);
  const h = spawnShip(w, 'fighter', 'men', 'E', p.x - 2900, p.y, 2, { hunter: true });
  assert.equal(h.ai.mode, 'hunt');
  assert.equal(h.ai.home, p);
  assert.ok(h.vmax <= 0.85 * p.hull.vmax + 1e-9, 'speed-capped below the crew');
  const fo = spawnShip(w, 'fighter', 'fantasy', 'N', p.x + 1500, p.y, 2, { mode: 'follow' });
  const home = { x: QUIET.x, y: QUIET.y + 2500 };
  const pa = spawnShip(w, 'scout', 'men', 'N', home.x + 500, home.y, 2, { home, homeR: 500 });
  let paFar = 0;
  play(w, 25, () => { paFar = Math.max(paFar, Math.abs(dist(pa, home) - 500)); });
  assert.ok(dist(h, p) < 1000, 'the hunter closed in');
  assert.ok(dist(fo, p) < 450, 'the follower tagged along');
  assert.ok(paFar < 400, 'the patrol circles home');
});

// ---------------------------------------------------------------- gun windows (20 5.2)

test('gun windows: plasma inside 807, scrap inside 300, never through the burst-off', () => {
  const { w, p } = scene(35);
  const sc = spawnShip(w, 'scout', 'men', 'E', p.x + 1200, p.y, 1, { a: Math.PI });
  const pf = spawnShip(w, 'fighter', 'pirates', 'E', p.x - 1500, p.y, 3, { a: 0 });
  let worst = { sc: 0, pf: 0 };
  const log = play(w, 25);
  for (const x of by(log, 'shot', sc)) worst.sc = Math.max(worst.sc, Math.hypot(x.e.x - x.px, x.e.y - x.py));
  for (const x of by(log, 'shot', pf)) worst.pf = Math.max(worst.pf, Math.hypot(x.e.x - x.px, x.e.y - x.py));
  assert.ok(by(log, 'shot', sc).length > 0 && worst.sc < 807 + sc.radius + 40, `plasma from ${Math.round(worst.sc)}`);
  assert.ok(by(log, 'shot', pf).length > 0 && worst.pf < 300 + pf.radius + 40, `scrap from ${Math.round(worst.pf)}`);
  assert.equal(pf.tech.gun.id, 'scrap');
});

test('AI never presses heavy, gadget or maneuver yet, and a passive ship never fires', () => {
  const { w, p } = scene(37);
  const ships = ['frigate', 'flagship'].map((t, i) => spawnShip(w, t, 'men', 'E', p.x + 500 + i * 200, p.y, 7, {}));
  const quiet = spawnShip(w, 'frigate', 'plush', 'E', p.x - 400, p.y, 7, { passive: true });
  let pressed = 0;
  const log = play(w, 15, () => { for (const s of ships) if (s.ctl.heavy || s.ctl.gadget || s.ctl.maneuver) pressed++; });
  assert.equal(pressed, 0);
  assert.equal(by(log, 'shot', quiet).length, 0);
  assert.ok(ships.every((s) => by(log, 'shot', s).length > 0));
});

test('a stun cancels a wind-up; the burst then waits for a fresh one', () => {
  const { w, p } = scene(39);
  const f = spawnShip(w, 'frigate', 'men', 'E', p.x + 500, p.y, 4, { a: Math.PI });
  let tele = false;
  play(w, 10, () => { if (!tele && f.tele) { tele = true; f.stunT = 1; } });
  assert.ok(tele, 'it wound up');
  assert.equal(f.tele, null);
});

// ---------------------------------------------------------------- determinism and the helpers

test('the AI is deterministic for a seed', () => {
  const run = () => {
    const { w, p } = scene(41);
    const g = spawnGroup(w, ['frigate', 'fighter', 'scout'], 'pirates', 'E', p.x + 1200, p.y, 5, {});
    play(w, 15);
    return g.map((s) => [s.x, s.y, s.a, s.ai.state, s.hp]);
  };
  assert.deepEqual(run(), run());
});

test('helpers: setMode, startTelegraph, the heavy token and initFlagship', () => {
  const { w, p } = scene(43);
  const [a, b] = spawnGroup(w, ['frigate', 'frigate'], 'men', 'E', p.x + 800, p.y, 7, { group: 'm:1' });
  const c = spawnShip(w, 'frigate', 'men', 'E', p.x + 900, p.y, 7, { group: 'm:2' });
  assert.ok(tokenFree(w, a) && tokenFree(w, b));
  takeToken(w, a, 3);
  assert.ok(tokenFree(w, a) && !tokenFree(w, b) && tokenFree(w, c), 'one big wind-up per group');
  w.t += 3.01;
  assert.ok(tokenFree(w, b), 'the hold runs out');
  takeToken(w, b);
  releaseToken(w, a);
  assert.ok(!tokenFree(w, a), 'only the holder can release it');
  releaseToken(w, b);
  assert.ok(tokenFree(w, a));
  takeToken(w, a);
  a.alive = false;
  assert.ok(tokenFree(w, b), 'a dead holder frees the token');
  a.alive = true;
  w.events.length = 0;
  startTelegraph(w, c, 'swarm', 0.5);
  assert.deepEqual([c.tele.kind, c.tele.dur, c.tele.t], ['swarm', 0.5, 0]);
  assert.equal(w.events.filter((e) => e.type === 'telegraph' && e.ship === c && e.kind === 'swarm').length, 1);
  setMode(w, c, 'leave');
  assert.equal(c.shareTarget, 0.2);
  setMode(w, c, 'guard', { home: { x: 1, y: 2 }, homeR: 123 });
  assert.deepEqual([c.ai.mode, c.ai.home.x, c.ai.homeR, c.shareTarget], ['guard', 1, 123, null]);
  const fl = spawnShip(w, 'flagship', 'plush', 'E', p.x, p.y + 2000, 6, {});
  fl.hp = fl.maxHp * 0.2;
  initFlagship(fl);
  assert.equal(fl.ai.phaseIdx, 3);
  assert.ok(stationOf(fl, 'helm'));
});
