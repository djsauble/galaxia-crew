// Enemy and NPC AI: the scenes of 20 §10 items 6 to 8 (movement, enemy tech, the heavy token, flagship phases),
// target choice, mission modes (30 2.1), gun windows, structures, enemy tech gates and triggers (10 §7, 20 5.3),
// captains, jammed aim, and the AI helpers of 90 4.10. Each scene steps the real sim through simStep with the
// crew's ship (invulnerable, drifting) as the target. Run: node tests/ai.test.mjs
import { test, assert } from './lib/harness.mjs';
import { rangeWorld, QUIET } from './lib/worlds.mjs';
import { simStep, DT } from '../src/sim/game.js';
import { blankControls } from '../src/sim/crew.js';
import { spawnShip, spawnGroup } from '../src/sim/enemies.js';
import { setMode, startTelegraph, tokenFree, takeToken, releaseToken, initFlagship } from '../src/sim/ai.js';
import { arcOf, stationOf, K } from '../src/sim/core.js';
import { angDiff } from '../src/sim/util.js';
import { runYield, applyStatus, damageShip } from '../src/sim/damage.js';
import { fireGun } from '../src/sim/weapons.js';
import { fireHeavy } from '../src/sim/heavies.js';
import { addProp } from '../src/sim/props.js';
import { TUNE } from '../src/sim/data.js';
import { TECH, COMBAT_LINES } from '../src/sim/techdata.js';
import { AI_TECH, AI_LINES } from '../src/sim/fleetdata.js';

const CTL = blankControls();
const HEAVY_TELE = new Set(['singularity', 'swarm', 'dragonfire']);

// The crew's ship alone in quiet space, as the target: it never dies and never fires.
function scene(seed = 1, hull = 'men2', tech = {}) {
  const w = rangeWorld(seed, hull, tech);
  const p = w.player;
  p.invuln = 1e9;
  return { w, p };
}
const toward = (p, d, ang) => [p.x + Math.cos(ang) * d, p.y + Math.sin(ang) * d];

// Steps secs of sim; each(step) runs after every step. Returns the events with their time and where the crew's
// ship was at that moment: [{ t, e, px, py }]. ctl(step) may hand in the crew's controls for a step.
function play(w, secs, each, ctl) {
  const log = [];
  for (let i = 0, n = Math.round(secs / DT); i < n; i++) {
    simStep(w, (ctl && ctl(i)) || CTL, DT);
    for (const e of w.events) log.push({ t: w.t, e, px: w.player.x, py: w.player.y });
    w.events.length = 0; w.dialog = null;
    if (each) each(i);
  }
  return log;
}
const by = (log, type, s) => log.filter((x) => x.e.type === type && (s == null || x.e.ship === s));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const said = (log, text) => log.filter((x) => x.e.type === 'msg' && x.e.text.includes(text));
// A hostile rocket from the crew's side flying at ship s (the entry shape of 90 3.4).
function rocketAt(w, s, d) {
  const a = Math.atan2(s.vy, s.vx) + 1, x = s.x + Math.cos(a) * d, y = s.y + Math.sin(a) * d;
  const r = { id: w.nextId++, x, y, a: Math.atan2(s.y - y, s.x - x), speed: 300, vmax: 540, turn: 4.5, life: 4, dmg: 14, mk: 1,
    target: s.id, sub: null, decoy: null, blind: 0, think: 0, idx: 0, volley: 0,
    src: Object.freeze({ srcTeam: 'P', fromPlayer: true, spar: false }), team: 'P', player: true };
  w.rockets.push(r);
  return r;
}
// Is (x, y) clear of every planet, asteroid and the sun's heat for a ship of radius r (10 5.6)?
function clearOfBodies(w, x, y, r) {
  if (Math.hypot(x, y) <= 760 + r) return false;
  for (const b of [...w.planets, ...w.asteroids]) if (Math.hypot(x - b.x, y - b.y) < b.radius + r + 20) return false;
  return true;
}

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

test('a Men frigate (level 7) blinks when a rocket nears, never into a body', () => {
  // in open space the crew's Cuddle Swarm comes at it: after the opening grace it shimmers 0.3 s and jumps sideways
  const { w, p } = scene(4, 'men2', { heavy: { id: 'swarm', mk: 1 } });
  const [x, y] = toward(p, 700, 0.5);
  const f = spawnShip(w, 'frigate', 'men', 'E', x, y, 7, { a: 0.5 + Math.PI });
  assert.equal(f.tech.drive.id, 'blink');
  const near = [];
  const log = play(w, 30, () => {
    let d = Infinity;
    for (const r of w.rockets) if (r.team === 'P') d = Math.min(d, dist(r, f));
    near.push([w.t, d, f.hp / f.maxHp]);
  }, () => {
    if (w.t > 6 && p.heavy.cd <= 0) { const c = blankControls(); c.weapons.heavy = true; return c; }
    return null;
  });
  const blinks = by(log, 'maneuver', f).filter((x) => x.e.id === 'blink'), tele = by(log, 'telegraph', f).filter((x) => x.e.kind === 'blink');
  assert.ok(by(log, 'heavy').some((x) => x.e.ship === p), 'the crew launched its swarm');
  assert.ok(blinks.length > 0 && blinks.length === tele.length, `${blinks.length} blinks, ${tele.length} shimmers`);
  for (const b of blinks) {
    const t0 = tele.filter((x) => x.t <= b.t).at(-1);
    assert.ok(t0 && b.t - t0.t >= 0.3 - 1e-6 && b.t - t0.t < 0.35, 'a 0.3 s shimmer first');
    const at = near.find((n) => n[0] >= t0.t - 1e-9);
    assert.ok(at[1] < AI_TECH.blinkNear || at[2] < AI_TECH.lowHull, `a rocket ${Math.round(at[1])} u off as it began`);
    const jump = Math.hypot(b.e.toX - b.e.fromX, b.e.toY - b.e.fromY);
    assert.ok(jump > 100 && jump <= TECH.blink.ai.dist + 1e-6, `jumped ${Math.round(jump)} u`);
    assert.ok(clearOfBodies(w, b.e.toX, b.e.toY, f.radius));
  }
  const gaps = blinks.slice(1).map((b, i) => b.t - blinks[i].t);
  assert.ok(gaps.every((g) => g >= TECH.blink.ai.cd - 0.5), 'every 14 s at most');

  // beside a planet, with the crew square to the other side: the planet side is blocked, so it jumps away
  const w2 = rangeWorld(4, 'men2'), p2 = w2.player;
  p2.invuln = 1e9;
  const pl = w2.planets[0], ux = 1, uy = 0;
  const g = spawnShip(w2, 'frigate', 'men', 'E', pl.x + ux * (pl.radius + 100), pl.y + uy * (pl.radius + 100), 7, { a: Math.PI / 2 });
  p2.x = g.x - uy * 520; p2.y = g.y + ux * 520; p2.vx = p2.vy = 0;
  g.ai.met = 3; g.ai.graceT = 0; g.ai.target = p2.id; g.ai.think = 1;
  rocketAt(w2, g, 200);
  const log2 = play(w2, 0.6, () => { p2.vx = p2.vy = 0; });
  const b2 = by(log2, 'maneuver', g).filter((x) => x.e.id === 'blink');
  assert.equal(b2.length, 1, 'it blinked');
  assert.ok(clearOfBodies(w2, b2[0].e.toX, b2[0].e.toY, g.radius), 'not into the planet');
  assert.ok(Math.hypot(b2[0].e.toX - pl.x, b2[0].e.toY - pl.y) > Math.hypot(b2[0].e.fromX - pl.x, b2[0].e.fromY - pl.y) + 200, 'away from it');
  // boxed in on both sides: no shimmer at all, and the maneuver stays ready
  const w3 = rangeWorld(4, 'men2'), p3 = w3.player;
  p3.invuln = 1e9;
  const h = spawnShip(w3, 'frigate', 'men', 'E', QUIET.x, QUIET.y + 600, 7, { a: 0 });
  p3.x = h.x; p3.y = h.y - 520;
  for (const sx of [-1, 1]) for (let k = 1; k <= 13; k++) spawnShip(w3, 'gen', 'men', 'N', h.x + sx * (40 + 30 * k), h.y, 1, {});
  h.ai.met = 3; h.ai.graceT = 0; h.ai.target = p3.id; h.ai.think = 1;
  rocketAt(w3, h, 200);
  const log3 = play(w3, 0.5, () => { h.x = QUIET.x; h.y = QUIET.y + 600; h.vx = h.vy = 0; p3.vx = p3.vy = 0; });
  assert.equal(by(log3, 'telegraph', h).filter((x) => x.e.kind === 'blink').length, 0, 'no telegraph when blinkDest finds nothing');
  assert.equal(h.maneuver.charge, h.maneuver.cooldown, 'and no cooldown spent');
});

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
  const tele = by(log, 'telegraph', f), zaps = by(log, 'shot', f);
  assert.ok(tele.length > 0 && tele.every((x) => x.e.kind === 'storm' || x.e.kind === 'ram'), 'crackles (and prow glows) only');
  assert.ok(zaps.length > 0, 'and zaps');
  const crackles = tele.filter((x) => x.e.kind === 'storm');
  assert.ok(zaps[0].t >= crackles[0].t + 0.35 - 1e-9, 'never before the 0.35 s crackle');
});

test('a Fantasy fighter telegraphs and rams, then shows its back shield', () => {
  const { w, p } = scene(8);
  const [x, y] = toward(p, 1400, 2);
  const f = spawnShip(w, 'fighter', 'fantasy', 'E', x, y, 3, { a: 2 + Math.PI });
  let first = null, back = 0;
  const log = play(w, 30, () => {
    if (first == null && f.ai.target === p.id) first = w.t;
    if (f.ai.breakT > 0 && w.t > 5 && arcOf(f, p.x, p.y) === 'aft') back++;
  });
  const tele = by(log, 'telegraph', f).filter((x) => x.e.kind === 'ram');
  const go = by(log, 'maneuver', f).filter((x) => x.e.id === 'ramspeed');
  const hits = log.filter((x) => x.e.type === 'ram' && x.e.rammer === f && x.e.victim === p);
  assert.ok(tele.length > 0 && go.length > 0 && hits.length > 0, `${tele.length} wind-ups, ${go.length} charges, ${hits.length} rams`);
  assert.ok(tele[0].t >= first + AI_TECH.grace - 1e-9, 'not inside the opening grace');
  for (const g of go) {
    const t0 = tele.filter((x) => x.t <= g.t).at(-1);
    assert.ok(t0 && Math.abs(g.t - t0.t - TECH.ram.ai.tele) < 0.02, 'the prow glows 0.8 s first');
  }
  assert.ok(Math.abs(tele[0].e.dur - 0.8) < 1e-9);
  const warned = said(log, COMBAT_LINES.ramWarn.text);
  assert.ok(warned.length > 0 && warned.every((x) => x.e.role === 'helm'), 'the helm is warned');
  assert.ok(go.slice(1).every((g, i) => g.t - go[i].t >= TECH.ram.ai.cd - 0.1), 'every 16 s at most');
  assert.ok(back > 60, 'after the ram it turns its thin tail to the crew');
  // a ram that misses wide (the crew sidesteps the glow) still ends in the 2.2 s break-away
  f.maneuver.charge = f.maneuver.cooldown; f.ai.breakT = 0; f.ai.graceT = 0;
  f.x = p.x - 380; f.y = p.y; f.vx = 200; f.vy = 0; f.a = 0;
  let dodged = false, endT = null, breakAt = null;
  play(w, 4, () => {
    if (!dodged && f.tele && f.tele.kind === 'ram') { dodged = true; p.y += 700; } // the crew sidesteps the glow
    if (f.ramT > 0) endT = -1;
    else if (endT === -1) endT = w.t; // the burst ran out this tick (the AI sees it next tick)
    if (endT > 0 && !breakAt && f.ai.breakT > 0) breakAt = { d: dist(f, p), b: f.ai.breakT, lag: w.t - endT };
    p.vx = p.vy = 0;
  });
  assert.ok(dodged && breakAt && breakAt.lag <= 2 * DT + 1e-9, 'it wound up, charged past and broke away at once');
  assert.ok(breakAt.d > f.radius + p.radius + 30 + 100, `well clear of the crew when the burst ended (${Math.round(breakAt.d)} u)`);
  assert.ok(Math.abs(breakAt.b - TECH.ram.ai.breakT) < 0.05, 'a 2.2 s break');
});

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

test('a Pirate frigate (level 7) drops kegs astern and smokes at half hull', () => {
  const { w, p } = scene(10);
  const [x, y] = toward(p, 1500, -1);
  const f = spawnShip(w, 'frigate', 'pirates', 'E', x, y, 7, { a: Math.PI - 1 });
  let first = null;
  const snap = new Map(); // w.t -> the frigate's pose after that step
  const log = play(w, 30, () => {
    if (first == null && f.ai.target === p.id) first = w.t;
    snap.set(w.t, { x: f.x, y: f.y, a: f.a });
  });
  const drops = log.filter((x) => x.e.type === 'heavy' && x.e.ship === f);
  const kegs = log.filter((x) => x.e.type === 'kegDrop' && !x.e.player);
  assert.ok(drops.length >= 2 && kegs.length === drops.length, `${drops.length} kegs dropped`);
  assert.ok(drops[0].t >= first + AI_TECH.grace - 1e-9, 'none inside the opening grace');
  // each keg leaves astern, with the crew inside 520 u in the frigate's rear 120°
  for (const k of kegs) {
    const s = snap.get(k.t), back = s.a + Math.PI;
    assert.ok(Math.hypot(k.px - s.x, k.py - s.y) < TECH.kegs.ai.near + 10, 'the crew is close');
    assert.ok(Math.abs(angDiff(back, Math.atan2(k.py - s.y, k.px - s.x))) < TECH.kegs.ai.rearCone + 0.1, 'and behind');
    assert.ok(Math.cos(angDiff(back, Math.atan2(k.e.y - s.y, k.e.x - s.x))) > 0.9, 'the keg rolls out of the stern');
  }
  assert.ok(drops.slice(1).every((d, i) => d.t - drops[i].t >= TECH.kegs.ai.every - 0.05), 'one every 4 s at most');
  assert.ok(w.kegs.filter((k) => k.owner === f.id).length <= TECH.kegs.ai.max);
  assert.equal(by(log, 'gadget', f).length, 0, 'no smoke above half hull');
  // half hull: SMOKESCREEN and a 6 s break through its kegs
  f.x = p.x + 700; f.y = p.y; f.vx = f.vy = 0; f.a = Math.PI;
  f.hp = f.maxHp * 0.5;
  f.ai.state = 'approach'; f.ai.stateT = 0;
  const t0 = w.t, log2 = play(w, 8);
  const smoke = by(log2, 'gadget', f);
  assert.equal(smoke.length, 1, 'one smokescreen');
  assert.equal(smoke[0].e.id, 'smokescreen');
  assert.ok(smoke[0].t - t0 < 0.2, 'as it breaks off');
  assert.ok(f.ai.brokeOff && by(log2, 'smoke').length === 1, 'a cloud goes up');
  const log3 = play(w, 30, () => { f.hp = Math.min(f.hp, f.maxHp * 0.4); });
  assert.equal(by(log3, 'gadget', f).length, 0, 'once per fight');
});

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

test('level gates: below level 6 a frigate has nothing to press; a passive ship never fires or uses its tech', () => {
  const { w, p } = scene(37);
  const low = ['men', 'plush', 'fantasy', 'pirates'].map((f, i) => spawnShip(w, 'frigate', f, 'E', p.x + 500, p.y - 600 + i * 400, 5, {}));
  const quiet = ['men', 'plush', 'fantasy', 'pirates'].map((f, i) => spawnShip(w, 'frigate', f, 'E', p.x - 450, p.y - 600 + i * 400, 7, { passive: true, boss: true }));
  for (const q of quiet) q.hp = q.maxHp * 0.3; // every trigger met
  const log = play(w, 25, () => { for (const q of quiet) q.hp = Math.min(q.hp, q.maxHp * 0.3); });
  const loud = (s) => by(log, 'heavy', s).length + by(log, 'gadget', s).length + by(log, 'maneuver', s).length;
  for (const s of low) assert.equal(loud(s), 0, `${s.faction} level 5`);
  for (const s of quiet) {
    assert.equal(loud(s) + by(log, 'shot', s).length, 0, `${s.faction} passive`);
    assert.equal(by(log, 'telegraph', s).length, 0);
  }
  assert.ok(low.every((s) => by(log, 'shot', s).length > 0), 'the guns still work');
});

test('heavies at level 6: the right one at the right range, after the opening grace, on the item cooldown', () => {
  const RANGE = { men: [250, 800], plush: [300, 1100] };
  for (const [faction, seed] of [['men', 51], ['plush', 52], ['fantasy', 53]]) {
    const { w, p } = scene(seed);
    const [x, y] = toward(p, 1200, 0.2);
    const f = spawnShip(w, 'frigate', faction, 'E', x, y, 6, { a: 0.2 + Math.PI });
    let first = null;
    const pose = new Map();
    const log = play(w, 60, () => {
      if (first == null && f.ai.target === p.id) first = w.t;
      pose.set(w.t, { d: dist(f, p), off: Math.abs(angDiff(f.a, Math.atan2(p.y - f.y, p.x - f.x))) });
    });
    const id = f.tech.heavy.id, tele = by(log, 'telegraph', f).filter((x) => x.e.kind === id), fired = by(log, 'heavy', f);
    assert.ok(tele.length >= 2 && fired.length === tele.length, `${faction}: ${tele.length} wind-ups, ${fired.length} launches`);
    assert.ok(tele[0].t >= first + AI_TECH.grace - 1e-9, `${faction}: not in the opening grace`);
    for (const t of tele) {
      assert.ok(Math.abs(t.e.dur - TECH[id].ai.tele) < 1e-9, `${faction}: ${TECH[id].ai.tele} s wind-up`);
      const q = pose.get(t.t);
      if (RANGE[faction]) assert.ok(q.d >= RANGE[faction][0] - 15 && q.d <= RANGE[faction][1] + 15, `${faction} from ${Math.round(q.d)} u`);
      else assert.ok(q.d - p.radius < TECH.dragonfire.ai.useR + 15 && q.off < TECH.dragonfire.ai.useCone + 0.05, `fire from ${Math.round(q.d)} u, ${q.off.toFixed(2)} rad`);
    }
    const cd = TECH[id].cd * TECH[id].ai.cdMul;
    assert.ok(fired.slice(1).every((x, i) => x.t - fired[i].t >= cd - 0.1), `${faction}: the cooldown x 1.6 between`);
  }
});

test('a Plushie frigate (level 7) BOINGs a crew that gets cosy, after a 0.5 s inflate', () => {
  const { w, p } = scene(55);
  const f = spawnShip(w, 'frigate', 'plush', 'E', p.x + 260, p.y, 7, { a: Math.PI });
  f.ai.met = 3; // past the opening grace: the crew has been close all along
  let closeAt = null;
  const log = play(w, 6, () => {
    if (closeAt == null && dist(f, p) - f.radius - p.radius <= AI_TECH.boingR) closeAt = w.t;
    p.vx = p.vy = 0;
  });
  const tele = by(log, 'telegraph', f).filter((x) => x.e.kind === 'boing'), go = by(log, 'maneuver', f).filter((x) => x.e.id === 'boing');
  assert.ok(tele.length >= 1 && go.length >= 1, 'it inflated and boinged');
  assert.ok(Math.abs(go[0].t - tele[0].t - 0.5) < 0.02, 'after 0.5 s');
  assert.ok(tele[0].t >= closeAt - 1e-9, 'only once the crew was within 220 u');
  assert.ok(log.some((x) => x.e.type === 'fling' && x.e.ship === p), 'the crew is shoved');
});

test('a stun cancels a wind-up; the burst then waits for a fresh one', () => {
  const { w, p } = scene(39);
  const f = spawnShip(w, 'frigate', 'men', 'E', p.x + 500, p.y, 4, { a: Math.PI });
  let tele = false;
  play(w, 10, () => { if (!tele && f.tele) { tele = true; f.stunT = 1; } });
  assert.ok(tele, 'it wound up');
  assert.equal(f.tele, null);
});

// ---------------------------------------------------------------- 20 §10 item 7: the heavy token

test('heavy token: two level 7 frigates never overlap heavy wind-ups in 120 s, none starts while the crew is down', () => {
  for (const [faction, seed] of [['men', 61], ['plush', 62], ['fantasy', 63]]) {
    const { w, p } = scene(seed);
    const [a, b] = spawnGroup(w, ['frigate', 'frigate'], faction, 'E', p.x + 700, p.y + 200, 7, {});
    const spans = [], fires = [];
    let downStarts = 0;
    // the crew is stunned for 1.5 s, then nearly trapped in bubbles for 1.5 s, every 20 s
    const stunned = (t) => t % 20 > 10 && t % 20 < 11.5, trapped = (t) => t % 20 > 15 && t % 20 < 16.5;
    for (let i = 0; i < 120 / DT; i++) {
      simStep(w, CTL, DT);
      for (const e of w.events) {
        if (e.type === 'heavy' && (e.ship === a || e.ship === b)) fires.push({ s: e.ship, t: w.t });
        if (e.type !== 'telegraph' || !HEAVY_TELE.has(e.kind)) continue;
        spans.push({ s: e.ship, t0: w.t, t1: w.t + e.dur });
        const was = w.t - 2 * DT; // the state was set a step before the AI read it
        if ((stunned(w.t) && stunned(was)) || (trapped(w.t) && trapped(was))) downStarts++;
      }
      w.events.length = 0;
      if (stunned(w.t)) p.stunT = 1; else if (p.stunT > 0) p.stunT = 0;
      if (trapped(w.t)) { p.bubN = 2; p.bubT = 0.5; }
      p.x = QUIET.x; p.y = QUIET.y; p.vx = p.vy = 0;
    }
    assert.ok(spans.filter((q) => q.s === a).length >= 1 && spans.filter((q) => q.s === b).length >= 1, `${faction}: both wound up (${spans.length})`);
    for (const q of spans) for (const r of spans) {
      if (q.s !== r.s) assert.ok(q.t1 <= r.t0 || r.t1 <= q.t0, `${faction}: overlap at ${q.t0.toFixed(2)} and ${r.t0.toFixed(2)}`);
    }
    // the token is held 3 s after the weapon fires (level 7): the other ship never starts inside that
    for (const fx of fires) for (const q of spans) {
      if (q.s !== fx.s) assert.ok(!(q.t0 > fx.t && q.t0 < fx.t + AI_TECH.tokenHold[1] - 1e-6), `${faction}: started ${(q.t0 - fx.t).toFixed(2)} s after the other fired`);
    }
    assert.equal(downStarts, 0, `${faction}: no wind-up while the crew was down`);
  }
});

test('a stun during a heavy wind-up cancels it, frees the token and puts the heavy on half its cooldown', () => {
  const { w, p } = scene(65);
  const [a, b] = spawnGroup(w, ['frigate', 'frigate'], 'men', 'E', p.x + 600, p.y, 7, {});
  let hit = null;
  const log = play(w, 40, () => {
    for (const s of [a, b]) {
      if (!hit && s.tele && s.tele.kind === 'singularity' && s.tele.t > 0.3) {
        hit = { s, t: w.t };
        assert.ok(!tokenFree(w, s === a ? b : a), 'the other ship waits on the token');
        applyStatus(w, s, 'stun', 1, { src: p });
        assert.equal(s.tele, null, 'cancelled at once');
      }
    }
  });
  assert.ok(hit, 'a torpedo wound up');
  const { s } = hit, other = s === a ? b : a;
  assert.equal(log.filter((x) => x.e.type === 'heavy' && x.e.ship === s && x.t < hit.t + 1.2).length, 0, 'no torpedo');
  const cdMax = TECH.singularity.cd * TECH.singularity.ai.cdMul;
  const next = log.find((x) => x.t > hit.t && x.e.type === 'telegraph' && x.e.ship === s && x.e.kind === 'singularity');
  assert.ok(!next || next.t - hit.t >= cdMax / 2 - 0.1, 'half the cooldown before the next');
  const freed = log.find((x) => x.t > hit.t && x.e.type === 'telegraph' && x.e.ship === other && x.e.kind === 'singularity');
  assert.ok(freed && freed.t - hit.t < cdMax / 2, 'the other ship gets its turn before then');
});

// ---------------------------------------------------------------- 20 §10 item 8: flagships

test('flagship: bossPhase twice (70%, 35%), reels 2.5 s each time without fire or shield regen, no heavy in phase 1', () => {
  const { w, p } = scene(71);
  const [x, y] = toward(p, 700, 0.4);
  const fl = spawnShip(w, 'flagship', 'men', 'E', x, y, 6, { a: 0.4 + Math.PI });
  assert.deepEqual([fl.ai.phaseIdx, fl.ai.style, fl.shareTarget], [1, 'boss', null]);
  fl.shFore *= 0.3; fl.shAft *= 0.3; // room to regenerate
  const t0 = w.t, rows = [];
  const log = play(w, 50, () => {
    if (w.t - t0 > 6) fl.hp = Math.max(1, fl.hp - fl.maxHp * 0.02 * DT); // 2% of the hull a second from 6 s
    rows.push({ t: w.t, f: fl.hp / fl.maxHp, sh: fl.shFore + fl.shAft, st: fl.ai.staggerT, focus: fl.focus });
  });
  const phases = by(log, 'bossPhase', fl);
  assert.deepEqual(phases.map((x) => x.e.phase), [2, 3]);
  const at = (t) => rows.find((r) => r.t === t);
  assert.ok(at(phases[0].t).f <= 0.7 && at(phases[0].t).f > 0.69, `phase 2 at ${at(phases[0].t).f.toFixed(3)}`);
  assert.ok(at(phases[1].t).f <= 0.35 && at(phases[1].t).f > 0.34, `phase 3 at ${at(phases[1].t).f.toFixed(3)}`);
  for (const ph of phases) {
    const win = rows.filter((r) => r.t >= ph.t && r.t < ph.t + 2.5 - DT);
    assert.ok(win.every((r) => r.st > 0 && r.focus === 'even'), 'reeling, shields EVEN');
    assert.ok(win.every((r, i) => i === 0 || r.sh <= win[i - 1].sh + 1e-9), 'no shield regen');
    assert.equal(log.filter((x) => x.e.type === 'shot' && x.e.ship === fl && x.t > ph.t && x.t < ph.t + 2.5 - DT).length, 0, 'no fire');
    assert.ok(log.some((x) => x.t === ph.t && x.e.type === 'text' && x.e.str === AI_LINES.reelFloat), 'IT\'S REELING!');
    assert.ok(said(log, AI_LINES.reeling).some((x) => x.t === ph.t));
    assert.ok(said(log, AI_LINES.bark.men[ph.e.phase - 2]).some((x) => x.t === ph.t && x.e.text.startsWith(`${fl.name}: "`)), 'and the bark');
  }
  const p1 = log.filter((x) => x.t < phases[0].t);
  assert.ok(by(p1, 'shot', fl).length > 0, 'phase 1 fights with its guns');
  assert.equal(by(p1, 'heavy', fl).length + by(p1, 'gadget', fl).length, 0, 'no heavy and no gadget in phase 1');
  assert.ok(by(p1, 'telegraph', fl).every((x) => !HEAVY_TELE.has(x.e.kind)));
  assert.ok(by(log, 'heavy', fl).some((x) => x.t > phases[0].t), 'its torpedo from phase 2');
  assert.equal(fl.ai.R, 520 * AI_TECH.boss.range3, 'phase 3 closes in');
  assert.ok(Math.abs(fl.maneuver.cooldown - AI_TECH.flagship.men.manCd * AI_TECH.boss.man3) < 1e-9, 'and blinks more often');
});

test('flagship: with floor 0.15 it stays in phase 3 and never dies; spawned at hull 0.15 it starts in phase 3 silently; asleep runs no AI', () => {
  const { w, p } = scene(73);
  const a = spawnShip(w, 'flagship', 'plush', 'E', p.x + 700, p.y, 7, { floor: 0.15 });
  const o = { x: p.x, y: p.y, vsShield: 1, vsHull: 1, pierce: 1, stationMul: 0, why: 'test', srcTeam: 'P', fromPlayer: true };
  const log = play(w, 8, () => { if (a.alive) damageShip(w, a, a.maxHp * 0.05, o); });
  assert.ok(a.alive && a.hp >= a.maxHp * 0.15 - 1e-6, 'held at the floor');
  assert.equal(a.ai.phaseIdx, 3);
  assert.deepEqual(by(log, 'bossPhase', a).map((x) => x.e.phase), [2, 3]);
  const b = spawnShip(w, 'flagship', 'fantasy', 'E', p.x - 900, p.y, 7, { hull: 0.15 });
  assert.equal(b.ai.phaseIdx, 3);
  const c = spawnShip(w, 'flagship', 'men', 'E', p.x, p.y + 900, 7, { asleep: true, a: 1 });
  const cx = c.x, cy = c.y;
  const log2 = play(w, 6);
  assert.equal(by(log2, 'bossPhase', b).length, 0, 'no event for a flagship that starts low');
  assert.ok(by(log2, 'shot', b).length > 0, 'and it fights');
  assert.deepEqual([c.x, c.y, c.a, c.ctl.thrust, c.ctl.fire, c.tele], [cx, cy, 1, 0, false, null], 'the sleeper never stirs');
  assert.equal(log2.filter((x) => x.e.ship === c).length, 0);
});

test('flagship: hpMul, shieldMul and dmgMul of 0.65 scale its hull, shields, gun, heavy and ram damage to 0.65', () => {
  const { w, p } = scene(75);
  const m = { hpMul: 0.65, shieldMul: 0.65, dmgMul: 0.65 };
  for (const faction of ['men', 'plush', 'fantasy']) {
    const full = spawnShip(w, 'flagship', faction, 'E', p.x + 2000, p.y, 6, {});
    const small = spawnShip(w, 'flagship', faction, 'E', p.x - 2000, p.y, 6, m);
    assert.ok(Math.abs(small.maxHp / full.maxHp - 0.65) < 1 / full.maxHp + 1e-9, `${faction} hull`);
    assert.ok(Math.abs(small.shCapBase / full.shCapBase - 0.65) < 1 / full.shCapBase + 1e-9, `${faction} shields`);
    const gun = (s) => TUNE.aiDmgMul * s.dmgMul, hv = (s) => K(s) * TUNE.aiHeavyMul * s.dmgMul * s.heavyMul, ram = (s) => TUNE.aiRamMul * s.ramMul;
    for (const [what, fn] of [['gun', gun], ['heavy', hv], ['ram', ram]]) assert.ok(Math.abs(fn(small) / fn(full) - 0.65) < 1e-9, `${faction} ${what}`);
  }
  // and measured on the things it fires: the Big Hug's bubbles and rockets
  const dmgOf = (s) => {
    const nb = w.bubbles.length;
    s.gun.cd = 0; s.ctl.aim = 0; s.ctl.fire = true; fireGun(w, s, DT); s.ctl.fire = false;
    const bub = w.bubbles.slice(nb)[0];
    const nr = w.rockets.length;
    s.heavy.cd = 0; s.ctl.targetId = p.id; fireHeavy(w, s);
    for (let i = 0; i < 6; i++) simStep(w, CTL, DT);
    return [bub.dmg, w.rockets.slice(nr).find((r) => r.team === 'E')?.dmg];
  };
  const full = spawnShip(w, 'flagship', 'plush', 'E', p.x + 600, p.y + 3000, 6, {});
  const small = spawnShip(w, 'flagship', 'plush', 'E', p.x - 600, p.y + 3000, 6, m);
  const [fb, fr] = dmgOf(full), [sb, sr] = dmgOf(small);
  assert.ok(Math.abs(sb / fb - 0.65) < 1e-9 && Math.abs(sr / fr - 0.65) < 1e-9, `bubble ${sb / fb}, rocket ${sr / fr}`);
});

test('the Destiny blinks only to put its nose back on a crew that has flanked it', () => {
  const { w, p } = scene(79);
  const fl = spawnShip(w, 'flagship', 'men', 'E', QUIET.x, QUIET.y - 1500, 6, { a: 0 });
  const helm = stationOf(fl, 'helm');
  helm.integ = 0; helm.offline = true; helm.latched = true; // it cannot turn, so the crew stays where we put it
  const blinked = (s) => s.maneuver.charge < s.maneuver.cooldown;
  const put = (ang) => { // pinned where it is until it blinks; the crew 520 u off at a fixed bearing
    if (!blinked(fl)) { fl.x = QUIET.x; fl.y = QUIET.y - 1500; fl.vx = fl.vy = 0; }
    p.x = fl.x + Math.cos(ang) * 520; p.y = fl.y + Math.sin(ang) * 520; p.vx = p.vy = 0;
  };
  let log = play(w, 20, () => put(0.4));
  assert.equal(by(log, 'maneuver', fl).length, 0, 'never while the crew sits on its nose');
  const before = Math.abs(angDiff(fl.a, Math.atan2(p.y - fl.y, p.x - fl.x)));
  const t1 = w.t;
  put(Math.PI);
  log = play(w, 6, () => put(Math.PI));
  const b = by(log, 'maneuver', fl).filter((x) => x.e.id === 'blink');
  assert.ok(b.length === 1, `one reposition (${b.length})`);
  const t0 = by(log, 'telegraph', fl).find((x) => x.e.kind === 'blink');
  assert.ok(t0.t - t1 >= AI_TECH.boss.flank - 0.05, 'after the crew has sat off its nose for a second');
  const cx = QUIET.x - 520, cy = QUIET.y - 1500; // where the crew sat when it jumped
  const off = Math.abs(angDiff(fl.a, Math.atan2(cy - b[0].e.toY, cx - b[0].e.toX)));
  assert.ok(before < 0.5 && off < Math.PI - 0.5, `the crew is nearer its nose after the jump (${off.toFixed(2)} rad off)`);
  // the kit's 500 u, the distance it scored the landing spot for (10 §7), not a frigate's 380
  const jump = Math.hypot(b[0].e.toX - b[0].e.fromX, b[0].e.toY - b[0].e.fromY);
  assert.ok(Math.abs(jump - AI_TECH.flagship.men.blinkDist) < 1e-6, `jumped ${jump.toFixed(1)} u`);
});

test('every flagship uses its whole kit once it is hurt (gun, heavy, gadget, maneuver), with nothing non-finite', () => {
  const MAN = { men: 'blink', plush: 'boing', fantasy: 'ramspeed', pirates: 'afterburn' };
  for (const [faction, seed] of [['men', 91], ['plush', 92], ['fantasy', 93], ['pirates', 94]]) {
    const { w, p } = scene(seed);
    const [x, y] = toward(p, 900, 1);
    const fl = spawnShip(w, 'flagship', faction, 'E', x, y, 8, { hull: 0.6, a: 1 + Math.PI });
    assert.equal(fl.ai.phaseIdx, 2);
    assert.equal(fl.maneuver.cooldown, AI_TECH.flagship[faction].manCd);
    let bad = null;
    const log = play(w, 90, (i) => {
      // hurt enough for every gadget trigger without reaching phase 3: below half, and every 15 s a sudden 17% loss
      fl.hp = i % 900 < 36 ? fl.maxHp * 0.62 : Math.min(fl.hp, fl.maxHp * 0.45);
      if (i % 900 === 0) fl.shFore = 0; // as if the crew had shot an arc down
      if (faction === 'plush' && i % 600 < 300) { p.x = fl.x + 200; p.y = fl.y; } // come close for the BOING
      if (faction === 'men' && i % 600 < 120) { p.x = fl.x - Math.cos(fl.a) * 500; p.y = fl.y - Math.sin(fl.a) * 500; } // sit on its tail
      if (i % 30 === 0) for (const s of w.ships) for (const f of ['x', 'y', 'vx', 'vy', 'hp', 'shFore', 'shAft', 'a']) if (!Number.isFinite(s[f])) bad = `${s.type} ${f}`;
    });
    assert.equal(bad, null);
    assert.ok(by(log, 'shot', fl).length > 0, `${faction}: guns`);
    assert.ok(by(log, 'heavy', fl).length > 0, `${faction}: heavy`);
    assert.ok(by(log, 'gadget', fl).length > 0, `${faction}: gadget`);
    assert.ok(by(log, 'maneuver', fl).some((x) => x.e.id === MAN[faction]), `${faction}: ${MAN[faction]}`);
  }
});

test('AI lines fit the 120-character limit for everyone, with a name at its longest', () => {
  const name = 'Captain Sir Wobblesworth the Magnificent'; // longer than any name plate the game prints
  const lines = [AI_LINES.reeling, AI_LINES.reelFloat];
  for (const v of Object.values(AI_LINES.captain)) lines.push(`${name}: "${v}"`);
  for (const b of Object.values(AI_LINES.bark)) for (const v of b) lines.push(`${name}: "${v}"`);
  for (const l of lines) assert.ok(l.length <= 120, `${l.length}: ${l}`);
  assert.ok(AI_LINES.reelFloat.length <= 16, 'the float stays short');
});

test('flagship shield focus follows the crew round the hull every 2 s (FORE ahead, AFT behind, EVEN abeam)', () => {
  const { w, p } = scene(77);
  const fl = spawnShip(w, 'flagship', 'fantasy', 'E', p.x + 1200, p.y, 7, { a: 0, mode: 'park', home: { x: p.x + 1200, y: p.y }, homeR: 0 });
  for (const id of ['helm', 'engine']) { const st = stationOf(fl, id); st.integ = 0; st.offline = true; st.latched = true; } // it cannot turn or move
  const put = (ang) => { p.x = fl.x + Math.cos(ang) * 600; p.y = fl.y + Math.sin(ang) * 600; p.vx = p.vy = 0; };
  const seen = [];
  for (const [ang, want] of [[0, 'fore'], [Math.PI, 'aft'], [Math.PI / 2, 'even'], [0.9, 'fore'], [-2.2, 'aft']]) {
    put(ang);
    const log = play(w, 2.2, () => put(ang));
    assert.equal(fl.focus, want, `crew at ${ang.toFixed(1)} rad`);
    seen.push(...by(log, 'focus', fl).map((x) => x.e.focus));
  }
  assert.ok(seen.length >= 4 && seen.every((f) => ['fore', 'aft', 'even'].includes(f)), 'with focus events');
  put(0);
  play(w, 5, () => put(0));
  assert.ok(fl.foreShare > 0.7, `the share slews to the front (${fl.foreShare.toFixed(2)})`);
  put(Math.PI);
  play(w, 5, () => put(Math.PI));
  assert.ok(fl.foreShare < 0.3, `and to the back (${fl.foreShare.toFixed(2)})`);
});

test('a named captain loses its temper once below half hull: a line, 1 s of no fire, its gadget, then shorter pauses', () => {
  for (const [faction, gadget, line] of [['men', 'overcharge', 'Hmph. Recalculating.'], ['plush', 'patchup', 'Right. No more Mister Nice Captain!']]) {
    const { w, p } = scene(81);
    const c = spawnShip(w, 'frigate', faction, 'E', p.x + 450, p.y, 6, { boss: true, name: 'Captain Fuzz', a: Math.PI });
    const log = play(w, 6);
    assert.equal(by(log, 'gadget', c).length, 0, 'calm above half hull');
    c.hp = c.maxHp * 0.45;
    const t0 = w.t;
    const log2 = play(w, 4, () => { c.hp = Math.min(c.hp, c.maxHp * 0.45); });
    const lines = said(log2, line);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].e.text, `Captain Fuzz: "${line}"`);
    assert.equal(log2.filter((x) => x.e.type === 'shot' && x.e.ship === c && x.t < t0 + 1 - DT).length, 0, '1 s of no fire');
    const g = by(log2, 'gadget', c);
    assert.ok(g.length === 1 && g[0].e.id === gadget && g[0].t >= t0 + 1 - 1e-9, `${faction}: ${gadget} after the pause`);
    assert.ok(c.ai.temper);
    let was = c.ai.firing, offs = 0, worst = 0;
    const log3 = play(w, 20, () => {
      c.hp = Math.min(c.hp, c.maxHp * 0.45);
      if (was && !c.ai.firing) { offs++; worst = Math.max(worst, c.ai.burstT); }
      was = c.ai.firing;
    });
    assert.equal(said(log3, line).length, 0, 'once');
    assert.ok(offs > 3 && worst <= c.ai.burst[1] * AI_TECH.captain.offMul * 1.25 + DT, `pauses x 0.8 (longest ${worst.toFixed(2)} s)`);
  }
});

test('captain and flagship gadget triggers: BRACE on a sudden 15% loss, OVERCHARGE on a weak arc, SMOKESCREEN below 60%', () => {
  const { w, p } = scene(83);
  const o = { x: p.x, y: p.y, vsShield: 1, vsHull: 1, pierce: 1, stationMul: 0, why: 'test', srcTeam: 'P', fromPlayer: true, noShield: true };
  // Fantasy captain: 10% of its hull lost slowly does nothing; 16% within a second braces
  const f = spawnShip(w, 'frigate', 'fantasy', 'E', p.x + 500, p.y, 6, { boss: true, a: Math.PI });
  play(w, 6, () => { f.hp = Math.max(f.maxHp * 0.9, f.hp - f.maxHp * 0.02 * DT); });
  assert.equal(f.braceT, 0, 'slow wear: no brace');
  const log = play(w, 1.2, (i) => { if (i < 30) damageShip(w, f, f.maxHp * 0.16 / 30, o); });
  assert.equal(by(log, 'gadget', f).filter((x) => x.e.id === 'brace').length, 1, 'a sudden loss braces');
  // Men captain: drain the fore arc below 25%
  const m = spawnShip(w, 'frigate', 'men', 'E', p.x - 500, p.y, 6, { boss: true, a: 0 });
  play(w, 1);
  m.shFore = m.capFore * 0.1; m.delayFore = 99;
  const log2 = play(w, 0.5);
  assert.equal(by(log2, 'gadget', m).filter((x) => x.e.id === 'overcharge').length, 1);
  // Pirate captain: SMOKESCREEN at 60%, again only after its 28 s cooldown
  const s = spawnShip(w, 'frigate', 'pirates', 'E', p.x, p.y + 600, 6, { boss: true });
  s.hp = s.maxHp * 0.58;
  const log3 = play(w, 32, () => { s.hp = Math.min(s.hp, s.maxHp * 0.58); });
  const smokes = by(log3, 'gadget', s);
  assert.ok(smokes.length >= 2 && smokes.every((x) => x.e.id === 'smokescreen'), `${smokes.length} smokes`);
  assert.ok(smokes[1].t - smokes[0].t >= TECH.smoke.ai.cd - 0.1);
  // a plain level 6 frigate has no gadget at all
  const plain = spawnShip(w, 'frigate', 'men', 'E', p.x, p.y - 600, 6, {});
  assert.equal(plain.tech.defense, null);
});

test('a jammed AI shoots at the ghost (or a decoy), with no lock and no part, and then finds the crew again', () => {
  const { w, p } = scene(85);
  const sc = spawnShip(w, 'scout', 'men', 'E', p.x + 500, p.y, 1, { a: Math.PI });
  play(w, 2);
  assert.equal(sc.ai.target, p.id);
  applyStatus(w, sc, 'jammed', 3, { src: p });
  const gx = sc.jamGhost.x, gy = sc.jamGhost.y;
  assert.ok(Math.hypot(gx - p.x, gy - p.y) < 1, 'the ghost starts where the crew was');
  p.x += 900; p.vx = p.vy = 0; // the crew slips away
  // its aim (less the per-burst error, x 3 while jammed) points at the ghost, never at the crew
  const bare = () => sc.ctl.aim - sc.ai.aimErr * 3;
  let off = 0, crewOff = Infinity;
  play(w, 2, () => {
    p.vx = p.vy = 0;
    assert.equal(sc.ctl.targetId, null); assert.equal(sc.ctl.sub, null);
    off = Math.max(off, Math.abs(angDiff(bare(), Math.atan2(sc.jamGhost.y - sc.y, sc.jamGhost.x - sc.x))));
    crewOff = Math.min(crewOff, Math.abs(angDiff(bare(), Math.atan2(p.y - sc.y, p.x - sc.x))));
  });
  assert.ok(off < 0.05 && crewOff > 0.3, `aiming at the ghost (${off.toFixed(3)} rad off it, ${crewOff.toFixed(2)} off the crew)`);
  // a hostile decoy within 1400 u draws its aim
  const d = { id: w.nextId++, x: sc.x - 300, y: sc.y + 300, vx: 0, vy: 0, life: 6, owner: p.id, team: 'P' };
  w.decoys.push(d);
  sc.jamT = 2;
  let dOff = 0;
  play(w, 0.5, () => { p.vx = p.vy = 0; dOff = Math.max(dOff, Math.abs(angDiff(bare(), Math.atan2(d.y - sc.y, d.x - sc.x)))); });
  assert.ok(dOff < 0.05, `at the decoy (${dOff.toFixed(3)} rad off)`);
  w.decoys.length = 0;
  play(w, 3, () => { p.vx = p.vy = 0; });
  assert.equal(sc.jamT, 0);
  assert.equal(sc.ctl.targetId, p.id, 'locked on again');
});

test('a ship that ducks into its own smoke is shot at blind, not forgotten; new targets in smoke are never picked', () => {
  const { w, p } = scene(87);
  const sc = spawnShip(w, 'scout', 'men', 'E', p.x + 500, p.y, 1, { a: Math.PI });
  play(w, 1);
  assert.equal(sc.ai.target, p.id);
  w.clouds.push({ x: p.x, y: p.y, vx: 0, vy: 0, r: 300, t: 0, dur: 6, owner: p.id, team: 'P', player: true, jam: 1 });
  play(w, 1, () => { p.vx = p.vy = 0; });
  assert.equal(sc.ai.target, p.id, 'kept');
  assert.equal(sc.ctl.targetId, null, 'but no lock');
  const other = spawnShip(w, 'scout', 'men', 'E', p.x - 500, p.y, 1, { a: 0 });
  play(w, 1, () => { p.vx = p.vy = 0; });
  assert.notEqual(other.ai.target, p.id, 'a newcomer never picks a ship hidden in smoke');
});

// ---------------------------------------------------------------- determinism and the helpers

test('the AI is deterministic for a seed, tech and all', () => {
  const run = () => {
    const { w, p } = scene(41);
    const g = [
      ...spawnGroup(w, ['frigate', 'fighter', 'scout'], 'pirates', 'E', p.x + 1200, p.y, 5, {}),
      ...spawnGroup(w, ['frigate', 'frigate', 'fighter'], 'fantasy', 'E', p.x - 1200, p.y, 7, {}),
      ...spawnGroup(w, ['frigate', 'fighter'], 'plush', 'E', p.x, p.y + 1200, 7, {}),
      spawnShip(w, 'flagship', 'men', 'E', p.x, p.y - 1400, 6, { hull: 0.6 }),
    ];
    const log = play(w, 30);
    const kinds = log.filter((x) => ['telegraph', 'heavy', 'gadget', 'maneuver', 'ram'].includes(x.e.type)).map((x) => `${x.t.toFixed(3)} ${x.e.type} ${x.e.kind || x.e.wid || x.e.id || ''}`);
    return [g.map((s) => [s.x, s.y, s.a, s.ai.state, s.hp]), kinds];
  };
  const a = run();
  assert.ok(a[1].length > 10, `${a[1].length} tech moments`);
  assert.deepEqual(a, run());
});

test('a taunt ({ id, until } on ai.taunt, missions\' `taunt`) makes a ship pick that target until it runs out', () => {
  const { w, p } = scene(45);
  const e = spawnShip(w, 'fighter', 'men', 'E', p.x + 400, p.y, 2, {});
  const decoy = spawnShip(w, 'bulwark', 'fantasy', 'P', p.x + 900, p.y + 300, 2, { mode: 'park', passive: true, tag: 'dolga' });
  play(w, 1);
  assert.equal(e.ai.target, p.id);
  e.ai.taunt = { id: decoy.id, until: w.t + 3 };
  play(w, 2);
  assert.equal(e.ai.target, decoy.id, 'taunted');
  play(w, 2);
  assert.equal(e.ai.target, p.id, 'and back to the crew');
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
  // groups are one per encounter or stage: a token nobody will ask for again goes when another is taken
  w.tokens.clear();
  takeToken(w, c, 3);
  takeToken(w, a);
  c.alive = false;
  takeToken(w, b);
  assert.ok(!w.tokens.has('m:2'), 'a dead holder\'s token is pruned');
  takeToken(w, c, 1); c.alive = true; w.t += 1.01;
  releaseToken(w, b); takeToken(w, a, 5);
  assert.deepEqual([...w.tokens.keys()], ['m:1'], 'a run-out token is pruned');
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
