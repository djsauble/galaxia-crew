// Enemy and NPC AI (20 §5, 30 2.1): target choice, flying styles and mission modes, gun windows, turret
// tracking, bulwark screening, runners, steering around bodies and structures. It writes ship.ctl and
// ships.js executes it; it never fires a weapon itself. The one exception to "controls only" is the
// bulwark's sideways slide (20 5.7), which the control struct cannot express, so screen() nudges velocity.
// Heavy, gadget and maneuver triggers, captain temper and flagship phases arrive with task 2C.
import { TAU, clamp, angDiff } from './util.js';
import { WORLD_R, TUNE } from './data.js';
import { emit, hostile, isThreat, shipById, stationOff } from './core.js';
import { THREAT } from './fleetdata.js';
import { hiddenInSmoke } from './gadgets.js';

const SEEK = 2600; // v1: hostiles farther than this are ignored
const SUBS = ['helm', 'engine', 'reactor', 'weapons']; // 30% of bursts aim at a random part (10 1.7)

// Gun windows and aim per main gun (20 5.2). win: fire inside this range (storm: measured to the target's
// hull); lead: projectile speed for lead aim (0 = straight at the target); tele: the wind-up before a burst.
const GUN = {
  plasma: { win: 807, lead: 684, errMul: 1, tele: null, dur: 0, cone: 0, toHull: false },
  disint: { win: 620, lead: 0, errMul: 0.8, tele: 'beam', dur: 0.4, cone: 0, toHull: false },
  bubble: { win: 570, lead: 260, errMul: 1, tele: null, dur: 0, cone: 0, toHull: false },
  storm: { win: 520, lead: 0, errMul: 1, tele: 'storm', dur: 0.35, cone: 0.25, toHull: true },
  scrap: { win: 300, lead: 780, errMul: 1, tele: null, dur: 0, cone: 0, toHull: false },
};
const gunOf = (s) => GUN[s.tech && s.tech.gun && s.tech.gun.id] || GUN.plasma;

// Style ranges (20 5.1) by archetype.
const RANGE = {
  strafe: { _: 380 },
  kite: { fighter: 480, _: 520 },
  mob: { fighter: 260, frigate: 320, flagship: 380, _: 300 },
  hitrun: { _: 300 },
  screen: { _: 380 },
};
const rangeFor = (style, type) => { const r = RANGE[style]; return r ? r[type] ?? r._ : 0; };

// What each mode lets a ship do (30 2.1): F = steer by style when it has a target and shoot it; G = shoot
// back but keep flying the mode; '-' = never fires (runners, thieves, drones, sentries before the alarm).
// A mode not listed (a v1 leftover) flies as patrol.
const MODE = { patrol: 'F', guard: 'F', hunt: 'F', follow: 'F', haul: 'G', park: 'G', leave: '-', flee: '-', thief: '-', drone: '-', sentry: '-' };

const OUT = { h: 0, t: 0, b: 0 }; // steering result scratch (heading, thrust, brake): no allocation per tick

// ---------------------------------------------------------------- building and modes

// The AI record spawnShip hangs on a ship (90 3.2). o: { type, style, base, burst, err, mode, home, homeR,
// dest, route, speed, group, dir, phase, x, y }. home and dest are live points (D16); no home: the spawn point.
// base is the style a flagship's 'boss' wraps (its fleet's). speed: an optional cruise speed for haul.
export function makeAI(w, o) {
  const style = o.style, base = o.base || style;
  return {
    style, base, mode: o.mode || 'patrol',
    home: o.home || { x: o.x, y: o.y }, homeR: o.homeR || 500, dest: o.dest || null,
    route: o.route || null, routeIdx: 0, speed: o.speed ?? null, group: o.group ?? null,
    think: w.rng.range(0, 0.4), target: null, decoy: null, decoyHooked: null,
    burst: o.burst, err: o.err, burstT: w.rng.range(0, 2), firing: false, aimErr: 0, sub: null,
    dir: o.dir ?? w.rng.sign(), phase: o.phase ?? w.rng.range(0, TAU), R: rangeFor(base, o.type),
    state: base === 'hitrun' ? 'approach' : null, stateT: 0, breakT: 0, breakLen: 0, leaveT: 0, graceT: 0,
    cds: { heavy: 0, trick: 0, gadget: 0, maneuver: 0 }, temper: false, phaseIdx: 0, staggerT: 0, comboT: 0, comboStep: 0,
    wardId: null, wardT: 0, lostT: 0, brokeOff: false,
    armed: false, aimA: null, leashT: 0, homing: false, flipT: 2, escaped: false, postX: null, postY: null,
  };
}

// Fixed fore-arc share by archetype and mode (20 3.5, D17); null = fly EVEN (or the flagship's own focus).
export function shareFor(type, faction, mode) {
  if (mode === 'flee' || mode === 'leave' || type === 'freighter') return 0.2;
  if (type === 'bulwark') return TUNE.bulwarkShare ?? 0.95;
  if (type === 'fighter' || type === 'frigate') return faction === 'fantasy' ? 0.8 : faction === 'pirates' ? 0.2 : null;
  return null;
}

// A mode change rewrites the fixed shield share (20 3.5). opts may move home, homeR, dest, route or speed.
export function setMode(w, s, mode, opts) {
  const ai = s.ai;
  if (!ai) return;
  ai.mode = mode;
  if (opts) {
    for (const k of ['home', 'homeR', 'dest', 'route', 'speed']) if (opts[k] !== undefined) ai[k] = opts[k];
    if (opts.route !== undefined) ai.routeIdx = 0;
  }
  if (mode === 'hunt' && !(opts && opts.home) && w.player) ai.home = w.player;
  ai.leaveT = 0; ai.leashT = 0; ai.homing = false; ai.escaped = false;
  if (!s.oneArc) s.shareTarget = shareFor(s.type, s.faction, mode);
}

export function startTelegraph(w, s, kind, dur) {
  s.tele = { kind, t: 0, dur, x: s.x, y: s.y, a: s.a };
  emit(w, { type: 'telegraph', ship: s, kind, dur, x: s.x, y: s.y, a: s.a });
}

// The heavy token: one big wind-up at a time per spawn group (20 5.3). Used by the enemy tech of task 2C.
export function tokenFree(w, s) {
  const g = s.ai && s.ai.group;
  if (g == null || !w.tokens) return true;
  const t = w.tokens.get(g);
  if (!t || t.holder === s.id || t.until <= w.t) return true;
  const h = shipById(w, t.holder);
  return !h || !h.alive;
}
export function takeToken(w, s, holdS = Infinity) {
  const g = s.ai && s.ai.group;
  if (g == null) return;
  if (!w.tokens) w.tokens = new Map();
  const t = w.tokens.get(g);
  if (t) { t.holder = s.id; t.until = w.t + holdS; } else w.tokens.set(g, { holder: s.id, until: w.t + holdS });
}
export function releaseToken(w, s) {
  const g = s.ai && s.ai.group, t = g != null && w.tokens ? w.tokens.get(g) : null;
  if (t && t.holder === s.id) w.tokens.delete(g);
}

// A flagship's phase comes from its starting hull fraction, with no event (20 5.8, 90 12.3).
export function initFlagship(s) {
  if (!s.ai) return;
  const f = s.maxHp > 0 ? s.hp / s.maxHp : 1;
  s.ai.phaseIdx = f > 0.7 ? 1 : f > 0.35 ? 2 : 3;
}

// ---------------------------------------------------------------- targets

const hasTag = (o, t) => o.tag === t || (!!o.tags && o.tags.includes(t));

// Who an AI may shoot (20 5.4, D6, D14): never a harmless, asleep, disabled or yielded ship, a generator, a
// ship behind a barrier or one hidden in its own team's smoke; allies never shoot a capture mark.
function canTarget(w, s, o) {
  if (o === s || !o.alive || o.gone || !hostile(s.team, o.team)) return false;
  if (o.team === 'E' ? !isThreat(o) : o.harmless || o.asleep || o.disabled || o.yielded) return false;
  if (o.barrier || o.type === 'gen') return false;
  if (s.team === 'P' && o.capture) return false;
  return !hiddenInSmoke(w, o);
}

// v1 weights (the crew x 0.85, freighters x 1.3) plus the mission's aim flag; structures take the nearest
// hostile inside their range, the crew's ship winning a tie.
function pickTarget(w, s) {
  const ai = s.ai;
  ai.target = null;
  if (s.team === 'N') return;
  const struct = !!s.immovable;
  let best = struct ? s.range || 0 : SEEK, pick = null;
  for (const o of w.ships) {
    if (!canTarget(w, s, o)) continue;
    let d = Math.hypot(o.x - s.x, o.y - s.y);
    if (struct) { if (o.isPlayer) d -= 0.01; } else {
      if (o.isPlayer) d *= s.aim === 'player' ? 0.425 : 0.85;
      if (o.type === 'freighter') d *= 1.3;
      if (s.aim === 'protect' && (hasTag(o, 'convoy') || hasTag(o, 'ward'))) d *= 0.5;
    }
    if (d < best) { best = d; pick = o; }
  }
  if (pick) ai.target = pick.id;
}

// ---------------------------------------------------------------- the tick

export function updateAI(w, s, dt) {
  const ai = s.ai, ctl = s.ctl;
  if (!ai || !s.alive) return;
  ctl.fire = false; ctl.brake = 0;
  if (s.tele) tickTele(s, dt);
  if (ai.mode === 'sentry' && s.team === 'E') setMode(w, s, 'hunt'); // the alarm wakes a sentry (D8)
  const mode = ai.mode;
  if (mode === 'asleep' || mode === 'disabled' || s.asleep || s.disabled) { coast(ctl); return; }

  const kind = MODE[mode] || 'F';
  ai.think -= dt;
  if (ai.think <= 0) { ai.think = 0.4 + w.rng() * 0.2; if (kind !== '-') pickTarget(w, s); }
  if (kind === '-') ai.target = null;
  let tgt = ai.target != null ? shipById(w, ai.target) : null;
  if (tgt && !canTarget(w, s, tgt)) { tgt = null; ai.target = null; }

  if (ai.style === 'track') { track(w, s, tgt, dt); return; }
  runners(s);
  if (mode === 'guard') leash(s, dt);

  let hold = false;
  OUT.b = 0;
  const fightMode = kind === 'F' && !ai.homing;
  if (!(fightMode && ai.style === 'screen' && screen(w, s, tgt, dt))) {
    if (tgt && fightMode) hold = fight(w, s, tgt, dt); else modeSteer(w, s, tgt, dt);
  }
  if (!s.immovable) avoid(w, s);
  ctl.heading = OUT.h; ctl.thrust = OUT.t; ctl.brake = OUT.b;
  guns(w, s, tgt, dt, hold);
}

function coast(ctl) {
  ctl.heading = null; ctl.thrust = 0; ctl.fire = false; ctl.targetId = null; ctl.sub = null;
}

// A telegraph ends when its time is up; a stun cancels it without its move (20 5.3, 10 10.3). The guns'
// aiming line and crackle arm the burst they wind up.
function tickTele(s, dt) {
  const te = s.tele;
  if (s.stunT > 0) { s.tele = null; return; }
  te.t += dt;
  if (te.t >= te.dur) { s.tele = null; if ((te.kind === 'beam' || te.kind === 'storm') && s.ai.firing) s.ai.armed = true; }
}

// ---------------------------------------------------------------- styles (with a target)

// Steers by style; returns true when the style holds fire (a hitrun break).
function fight(w, s, tgt, dt) {
  const ai = s.ai;
  const dx = tgt.x - s.x, dy = tgt.y - s.y, d = Math.hypot(dx, dy) || 1, to = Math.atan2(dy, dx);
  const style = ai.style === 'boss' ? ai.base : ai.style;
  if (style === 'kite') {
    kite(s, tgt, d);
  } else if (style === 'mob') {
    // each ship owns a slot on a ring around the target that turns slowly; the squad shares dir (spawnGroup)
    const ang = ai.phase + 0.5 * w.t * ai.dir;
    const px = tgt.x + Math.cos(ang) * ai.R - s.x, py = tgt.y + Math.sin(ang) * ai.R - s.y;
    OUT.h = Math.atan2(py, px); OUT.t = Math.hypot(px, py) > 60 ? 1 : 0.4;
  } else if (style === 'charge') {
    if (ai.breakT > 0) { ai.breakT -= dt; OUT.h = to + Math.PI + ai.dir * 0.5; OUT.t = 1; } else {
      OUT.h = to; OUT.t = 1;
      // a pass close by (or past a structure it has to swerve around) ends the run: break away (v1)
      const pass = s.radius + tgt.radius + 30 + (tgt.immovable ? 160 + s.radius : 0);
      if (d < pass) ai.breakT = 2.2;
    }
  } else if (style === 'hitrun') {
    return hitrun(s, tgt, d, to, dt);
  } else if (style === 'haul') {
    circle(s, ai.home, ai.homeR, 1); // v1: a freighter under attack lumbers round its home
  } else { // strafe (v1): close to R, then circle
    if (w.rng.chance(dt * 0.12)) ai.dir = -ai.dir;
    const R = ai.R || 380, k = clamp((d - R) / R, -1, 1);
    OUT.h = to + ai.dir * (Math.PI / 2) * (1 - Math.max(0, k)) + (k < 0 ? ai.dir * 0.5 * -k : 0);
    OUT.t = 1;
  }
  return false;
}

// The Men hold the ring at R (20 5.1): far out they close at full speed, inside 0.75 R they back off, in
// between they orbit at 0.6 of top speed. Written as a velocity wanted in the target's frame (closing speed
// tapers so they can stop: AI ships only push forward and coast for seconds), so they hold the ring instead
// of bouncing through it. dir is the side they orbit on.
function kite(s, tgt, d) {
  const ai = s.ai, R = ai.R;
  const ux = (s.x - tgt.x) / d, uy = (s.y - tgt.y) / d; // outward
  const dr = d - R, vm = s.vmax;
  const vr = -Math.sign(dr) * Math.min(vm, Math.abs(dr), Math.sqrt(0.5 * s.accel * Math.abs(dr)));
  const vt = Math.min(0.6 * vm, Math.sqrt(Math.max(0, vm * vm - vr * vr))) * ai.dir;
  const c = (vt * vt) / d; // the pull toward the centre an orbit needs
  steerVel(s, (tgt.vx || 0) + ux * vr - uy * vt, (tgt.vy || 0) + uy * vr + ux * vt, -ux * c, -uy * c);
}

// Head along the change of velocity that turns the ship's velocity into (vx, vy), plus a feed-forward
// acceleration (fx, fy): AI thrust pushes only forward, so point there. The (accel / vmax) * v term holds
// speed against the arcade drag.
function steerVel(s, vx, vy, fx = 0, fy = 0) {
  const k = s.vmax > 0 ? s.accel / s.vmax : 0;
  const ax = (vx - s.vx) * 1.5 + vx * k + fx, ay = (vy - s.vy) * 1.5 + vy * k + fy, a = Math.hypot(ax, ay);
  OUT.h = a > 1 ? Math.atan2(ay, ax) : s.a; OUT.t = clamp(a / Math.max(1, s.accel), 0, 1);
}

// Pirates: approach the lead point, a wide pass firing inside 300 u, then break away and come again (20 5.1).
function hitrun(s, tgt, d, to, dt) {
  const ai = s.ai;
  ai.stateT += dt;
  if (ai.state === 'break') {
    OUT.h = to + Math.PI + ai.dir * 0.6; OUT.t = 1;
    if (ai.stateT >= (ai.breakLen || (s.type === 'fighter' || s.type === 'scout' ? 3 : 4))) { ai.state = 'approach'; ai.stateT = 0; ai.breakLen = 0; }
    return true;
  }
  // they run in on a line that just misses the target (on their dir side): a dash past, not a collision
  const off = (s.radius + tgt.radius + 40) * ai.dir, ox = -Math.sin(to) * off, oy = Math.cos(to) * off;
  if (ai.state === 'pass') {
    const step = 0.6 * s.turn * dt; // the pass turns at 0.6 x the ship's rate, so it overshoots
    OUT.h = s.a + clamp(angDiff(s.a, Math.atan2(tgt.y + oy - s.y, tgt.x + ox - s.x)), -step, step); OUT.t = 1;
    if (d > 340 || ai.stateT > 2.5) { ai.state = 'break'; ai.stateT = 0; }
    return false;
  }
  ai.state = 'approach';
  const t = d / Math.max(150, s.vmax);
  OUT.h = Math.atan2(tgt.y + (tgt.vy || 0) * t + oy - s.y, tgt.x + (tgt.vx || 0) * t + ox - s.x); OUT.t = 1;
  if (d < 300) { ai.state = 'pass'; ai.stateT = 0; }
  return false;
}

// Runners (20 5.6): a Pirate fighter below 30% hull or a frigate at half hull breaks off once, for 6 s.
function runners(s) {
  const ai = s.ai;
  if (ai.brokeOff || s.faction !== 'pirates' || ai.base !== 'hitrun') return;
  const f = s.hp / s.maxHp;
  if ((s.type === 'fighter' && f < 0.3) || (s.type === 'frigate' && f <= 0.5)) {
    ai.brokeOff = true; ai.state = 'break'; ai.stateT = 0; ai.breakLen = 6;
  }
}

// Bulwark (20 5.7): park on the line between its ward and the foe, nose to the foe, sliding sideways.
// Returns false when it has neither a ward nor a foe (the mode flies it instead).
function screen(w, s, foe, dt) {
  const ai = s.ai;
  ai.wardT -= dt;
  if (ai.wardT <= 0) {
    const id = pickWard(w, s);
    if (id !== ai.wardId) ai.postX = ai.postY = null;
    ai.wardT = 2; ai.wardId = id;
  }
  let ward = ai.wardId != null ? shipById(w, ai.wardId) : null;
  if (ward && (!ward.alive || ward.team !== s.team)) { ward = null; ai.wardId = null; }
  let px, py;
  if (ward && foe) {
    const ux = foe.x - ward.x, uy = foe.y - ward.y, n = Math.hypot(ux, uy) || 1, off = ward.radius + 110;
    px = ward.x + (ux / n) * off; py = ward.y + (uy / n) * off;
  } else if (ward) {
    px = ward.x + Math.cos(ward.a) * (ward.radius + 110); py = ward.y + Math.sin(ward.a) * (ward.radius + 110);
  } else if (foe) {
    const ux = s.x - foe.x, uy = s.y - foe.y, n = Math.hypot(ux, uy) || 1;
    px = foe.x + (ux / n) * 380; py = foe.y + (uy / n) * 380;
  } else return false;
  // the post moves with the fight: feed its velocity forward so the wall does not trail behind the line
  const pvx = ai.postX == null ? 0 : clamp((px - ai.postX) / dt, -s.vmax, s.vmax);
  const pvy = ai.postY == null ? 0 : clamp((py - ai.postY) / dt, -s.vmax, s.vmax);
  ai.postX = px; ai.postY = py;
  slide(s, px, py, pvx, pvy, dt);
  OUT.h = foe ? Math.atan2(foe.y - s.y, foe.x - s.x) : ward.a; OUT.t = 0;
  return true;
}

// Holonomic move toward (px, py): velocity += clamp((post - pos) * 2 + postVel - velocity, accel) * dt,
// capped at vmax (plus the drag term of steerVel, so the arcade drag does not leave it trailing).
function slide(s, px, py, pvx, pvy, dt) {
  if (s.stunT > 0 || stationOff(s, 'engine') || s.immovable) return;
  // far from the post, close no faster than it can stop (the 2 / s gain alone overshoots at the accel cap)
  const ex = px - s.x, ey = py - s.y, e = Math.hypot(ex, ey) || 1, g = Math.min(2, Math.sqrt(s.accel / e));
  const vx = ex * g + pvx, vy = ey * g + pvy, k = s.vmax > 0 ? s.accel / s.vmax : 0;
  let ax = vx - s.vx + vx * k, ay = vy - s.vy + vy * k;
  const a = Math.hypot(ax, ay), cap = s.accel;
  if (a > cap) { ax *= cap / a; ay *= cap / a; }
  s.vx += ax * dt; s.vy += ay * dt;
  const v = Math.hypot(s.vx, s.vy);
  if (v > s.vmax) { s.vx *= s.vmax / v; s.vy *= s.vmax / v; }
}

// The live ally within 900 u with the most threat, not a bulwark or scout; objectives and freighters win ties.
function pickWard(w, s) {
  let best = -1, id = null;
  for (const o of w.ships) {
    if (o === s || !o.alive || o.team !== s.team || o.type === 'bulwark' || o.type === 'scout') continue;
    if (Math.hypot(o.x - s.x, o.y - s.y) > 900) continue;
    let th = o.isPlayer ? THREAT.frigate : o.type === 'frigate' && o.boss ? THREAT.captain : THREAT[o.type] || 0;
    if (o.type === 'freighter' || hasTag(o, 'obj') || hasTag(o, 'boss') || hasTag(o, 'mark') || hasTag(o, 'keep')) th += 0.5;
    if (th > best) { best = th; id = o.id; }
  }
  return id;
}

// ---------------------------------------------------------------- modes (no target, or modes that never chase)

function circle(s, h, R, thrust) { // v1 patrol orbit
  const dx = s.x - h.x, dy = s.y - h.y, d = Math.hypot(dx, dy) || 1;
  OUT.h = Math.atan2(dy, dx) + s.ai.dir * (Math.PI / 2 + clamp((d - R) / R, -0.8, 0.8));
  OUT.t = thrust;
}

function goTo(s, x, y, thrust) {
  const dx = x - s.x, dy = y - s.y;
  OUT.h = Math.atan2(dy, dx); OUT.t = thrust;
  return Math.hypot(dx, dy);
}

// Arrive and hold at a point: nose on it, thrust (only while roughly facing it) up to a speed it can still
// stop from (the 170 u/s/s brake, easing in over the last `slow` units), brake when faster, and once there
// sit on the brake.
function arrive(s, x, y, slow) {
  const dx = x - s.x, dy = y - s.y, d = Math.hypot(dx, dy), sp = Math.hypot(s.vx, s.vy);
  if (d < 30) { OUT.h = s.a; OUT.t = 0; OUT.b = sp > 1 ? 1 : 0; return d; }
  const want = Math.min(s.vmax, Math.sqrt(200 * d), (d * s.vmax) / slow);
  OUT.h = Math.atan2(dy, dx);
  if (sp > want + 10) { OUT.t = 0; OUT.b = clamp((sp - want) / 60, 0.2, 1); return d; }
  const along = (s.vx * dx + s.vy * dy) / d, face = Math.cos(angDiff(s.a, OUT.h));
  OUT.t = s.vmax > 0 && face > 0 ? clamp((want - along) / Math.max(1, 0.5 * s.accel) + want / s.vmax, 0, 1) * face : 0;
  return d;
}

// Thrust that settles at speed v (null = full).
const cruise = (s, v) => (v == null || !(s.vmax > 0) ? 1 : clamp(v / s.vmax + (v - Math.hypot(s.vx, s.vy)) / Math.max(1, s.accel), 0, 1));

function awayFrom(s, p) {
  OUT.h = p ? Math.atan2(s.y - p.y, s.x - p.x) : s.a; OUT.t = 1;
}

function modeSteer(w, s, tgt, dt) {
  const ai = s.ai, p = w.player, h = ai.home;
  switch (ai.mode) {
    case 'leave': {
      awayFrom(s, p);
      ai.leaveT += dt;
      if (!p || ai.leaveT > 14 || Math.hypot(s.x - p.x, s.y - p.y) > 3200) s.gone = true;
      return;
    }
    case 'flee': {
      if (!ai.dest) { awayFrom(s, p); return; }
      if (goTo(s, ai.dest.x, ai.dest.y, 1) < 300) ai.escaped = true;
      return;
    }
    case 'thief': return thief(w, s);
    case 'haul': return haul(s, tgt);
    case 'park': { // hold station at home, nose to whatever it is shooting at
      if (arrive(s, h.x, h.y, 250) < 40) { OUT.t = 0; OUT.b = 1; if (tgt) OUT.h = Math.atan2(tgt.y - s.y, tgt.x - s.x); }
      return;
    }
    case 'follow': {
      if (!p) { circle(s, h, ai.homeR, 0.35); return; }
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      OUT.h = Math.atan2(p.y - s.y, p.x - s.x) + (d < 260 ? ai.dir * 1.4 : 0); OUT.t = d > 220 ? 1 : 0.2;
      return;
    }
    case 'hunt': {
      const q = h || p;
      if (q) goTo(s, q.x, q.y, 1); else { OUT.h = s.a; OUT.t = 0; }
      return;
    }
    case 'sentry': {
      const sn = s.sentry, r = sn && sn.route;
      if (!r || !r.length) { OUT.h = s.a; OUT.t = 0; return; }
      const i = (sn.idx | 0) % r.length;
      if (goTo(s, r[i].x, r[i].y, cruise(s, sn.speed || 0.4 * s.vmax)) < 60) sn.idx = (i + 1) % r.length;
      return;
    }
    case 'drone': {
      ai.flipT -= dt;
      if (ai.flipT <= 0) { ai.flipT = 2; ai.dir = -ai.dir; }
      circle(s, h, ai.homeR, 0.6);
      return;
    }
    default: { // patrol, guard (with the leash of 30 1.6)
      if (ai.homing) goTo(s, h.x, h.y, 1); else circle(s, h, ai.homeR, 0.35);
    }
  }
}

// Haul (v1, with a route): fly the route at the convoy's speed and stop at its end; no route: the dest, or
// round home like v1. A freighter never chases; it shoots back with its pop-gun as it goes.
function haul(s, tgt) {
  const ai = s.ai, r = ai.route;
  if (r && r.length) {
    let i = Math.min(ai.routeIdx | 0, r.length - 1), d = Math.hypot(r[i].x - s.x, r[i].y - s.y);
    while (d < 120 && i < r.length - 1) { i++; d = Math.hypot(r[i].x - s.x, r[i].y - s.y); }
    ai.routeIdx = i;
    if (i === r.length - 1 && d < 300) arrive(s, r[i].x, r[i].y, 200);
    else { goTo(s, r[i].x, r[i].y, cruise(s, ai.speed)); }
    return;
  }
  if (ai.dest) {
    const d = goTo(s, ai.dest.x, ai.dest.y, cruise(s, ai.speed));
    if (d < 150) OUT.t = 0;
    return;
  }
  circle(s, ai.home, ai.homeR, tgt ? 1 : 0.35);
}

// Thief (30 2.1): fly to the nearest free pickup, grab it on contact (< 40), then run for the exit.
function thief(w, s) {
  const ai = s.ai;
  if (s.carry == null) {
    let best = Infinity, pick = null;
    for (const q of w.props) {
      if (q.kind !== 'pickup' || q.carriedBy != null || q.taken) continue;
      const d = Math.hypot(q.x - s.x, q.y - s.y);
      if (d < best) { best = d; pick = q; }
    }
    if (pick) {
      goTo(s, pick.x, pick.y, best > 200 ? 1 : 0.5);
      if (best < 40) { s.carry = pick.id; pick.carriedBy = s.id; }
      return;
    }
  }
  if (ai.dest) { if (goTo(s, ai.dest.x, ai.dest.y, 1) < 300) ai.escaped = true; } else awayFrom(s, w.player);
}

// Guard leash (30 1.6): more than 3500 from home for 10 s in a row, fly straight home until inside homeR.
function leash(s, dt) {
  const ai = s.ai, h = ai.home, d = Math.hypot(s.x - h.x, s.y - h.y);
  ai.leashT = d > 3500 ? ai.leashT + dt : 0;
  if (ai.leashT > 10) ai.homing = true;
  if (ai.homing && d < ai.homeR) ai.homing = false;
}

// ---------------------------------------------------------------- steering around things

// v1's "steer away from bodies" override, last, now also around every immovable ship (20 5.1): inside the
// safe distance head out and to the side; a little farther out, bend a heading that would cut through the
// obstacle onto its tangent, so ships slide round turrets and outposts instead of grinding into them.
function avoid(w, s) {
  if (s.ai.mode !== 'leave' && s.x * s.x + s.y * s.y > (WORLD_R - 200) * (WORLD_R - 200)) { OUT.h = Math.atan2(-s.y, -s.x); OUT.t = 1; return; }
  let hard = false;
  for (const b of w.bodies) hard = dodge(s, b.x, b.y, b.radius + (b.kind === 'sun' ? 520 : 160) + s.radius, hard);
  for (const o of w.ships) if (o.immovable && o !== s && o.alive) hard = dodge(s, o.x, o.y, o.radius + 160 + s.radius, hard);
}

function dodge(s, cx, cy, safe, hard) {
  const dx = s.x - cx, dy = s.y - cy;
  if (Math.abs(dx) > safe + 400 || Math.abs(dy) > safe + 400) return hard;
  const d = Math.hypot(dx, dy);
  if (d < safe) { OUT.h = Math.atan2(dy, dx) + s.ai.dir * 0.7; OUT.t = 1; return true; }
  if (hard || OUT.t <= 0 || d > safe + 400) return hard;
  const ao = Math.atan2(-dy, -dx), hw = Math.asin(Math.min(1, safe / d)), off = angDiff(ao, OUT.h);
  if (Math.abs(off) < hw) OUT.h = ao + (off >= 0 ? hw : -hw);
  return hard;
}

// ---------------------------------------------------------------- guns

// Burst on / off (v1). One aim error per burst, scaled by the target's Smoke & Mirrors passive and x 3 while
// this ship is jammed; a random part on 30% of bursts.
function burst(w, s, tgt, dt) {
  const ai = s.ai;
  ai.burstT -= dt;
  if (ai.burstT > 0) return;
  ai.firing = !ai.firing;
  ai.burstT = (ai.firing ? ai.burst[0] : ai.burst[1]) * w.rng.range(0.8, 1.25);
  ai.armed = false;
  if (!ai.firing) return;
  const mul = ((tgt && tgt.pass && tgt.pass.aimErrMul) || 1) * (s.jamT > 0 ? 3 : 1);
  ai.aimErr = w.rng.range(-1, 1) * ai.err * mul;
  ai.sub = w.rng.chance(0.3) ? w.rng.pick(SUBS) : null;
}

// Aim angle at tgt for gun g without error: lead at the projectile's speed, or straight for rays and storms.
function aimAt(s, tgt, g) {
  const dx = tgt.x - s.x, dy = tgt.y - s.y;
  if (!g.lead) return Math.atan2(dy, dx);
  const t = Math.hypot(dx, dy) / g.lead;
  return Math.atan2(dy + (tgt.vy || 0) * t, dx + (tgt.vx || 0) * t);
}

// Mobile ships: aim (with error) whenever there is a target, fire in the gun's window while the burst is on.
// The ray and the storm wind up first (0.4 s aiming line, 0.35 s crackle) once per burst.
function guns(w, s, tgt, dt, hold) {
  const ai = s.ai, ctl = s.ctl;
  if (!tgt) { ctl.aim = s.a; ctl.targetId = null; ctl.sub = null; ai.firing = false; ai.armed = false; return; }
  burst(w, s, tgt, dt);
  const g = gunOf(s);
  ctl.aim = aimAt(s, tgt, g) + ai.aimErr * g.errMul;
  ctl.targetId = tgt.id;
  ctl.sub = s.jamT > 0 ? null : ai.sub;
  if (hold || !ai.firing || s.passive || s.team === 'N') return;
  const d = Math.hypot(tgt.x - s.x, tgt.y - s.y);
  if ((g.toHull ? d - tgt.radius : d) >= g.win || (g.cone && Math.abs(ai.aimErr) > g.cone)) return;
  if (g.tele && !ai.armed) {
    if (!s.tele && !(s.stunT > 0)) startTelegraph(w, s, g.tele, g.dur);
    return;
  }
  ctl.fire = true;
}

// Turrets and outposts (20 5.5): the turret's heading is its aim and turns at its 1.6 rad/s; the outpost's
// barrels track at 0.8 rad/s while the hub stays put. Fire only on target (0.12 rad) in the burst.
function track(w, s, tgt, dt) {
  const ai = s.ai, ctl = s.ctl, outpost = s.type === 'outpost';
  ctl.thrust = 0;
  if (ai.aimA == null) ai.aimA = s.a;
  const d = tgt ? Math.hypot(tgt.x - s.x, tgt.y - s.y) : Infinity;
  if (!tgt || d > (s.range || 0) + tgt.radius) {
    ai.lostT += dt; ai.firing = false; ai.armed = false;
    ctl.heading = null; ctl.aim = outpost ? ai.aimA : s.a; ctl.targetId = null; ctl.sub = null;
    return;
  }
  ai.lostT = 0;
  const g = gunOf(s), want = aimAt(s, tgt, g);
  let cur;
  if (outpost) {
    if (!(s.stunT > 0)) ai.aimA += clamp(angDiff(ai.aimA, want), -s.turn * dt, s.turn * dt);
    cur = ai.aimA; ctl.heading = null;
  } else { cur = s.a; ctl.heading = want; }
  burst(w, s, tgt, dt);
  ctl.aim = cur + ai.aimErr * g.errMul;
  ctl.targetId = tgt.id;
  ctl.sub = s.jamT > 0 ? null : ai.sub;
  if (!ai.firing || s.passive || s.team === 'N' || Math.abs(angDiff(cur, want)) >= 0.12) return;
  if ((g.toHull ? d - tgt.radius : d) >= Math.min(g.win, s.range || g.win)) return;
  if (g.tele && !ai.armed) {
    if (!s.tele && !(s.stunT > 0)) startTelegraph(w, s, g.tele, g.dur);
    return;
  }
  ctl.fire = true;
}
