// Enemy and NPC AI (20 §5, 30 2.1, 10 §7): target choice, flying styles and mission modes, gun windows, turret
// tracking, bulwark screening, runners, steering around bodies and structures, and the enemy use of tech: heavies,
// tricks, maneuvers and gadgets behind the gates of 20 5.3 (level, the heavy token, opening grace, no pile-on),
// telegraphs and stun cancels, captain temper, flagship phases with the stagger and shield focus tracking (D23),
// and jammed ghost aim. It writes ship.ctl and ships.js executes it; it never fires a weapon itself. Where the
// control struct cannot say it, it writes a few ship fields directly: the bulwark's sideways slide (20 5.7), a
// boss's focus and noRegenT in a stagger, and the item cooldown a cancelled wind-up costs.
import { TAU, clamp, angDiff } from './util.js';
import { WORLD_R, TUNE } from './data.js';
import { emit, say, floatText, hostile, isThreat, shipById, stationOff } from './core.js';
import { THREAT, FLEET_TECH, AI_TECH, AI_LINES } from './fleetdata.js';
import { TECH, techMk, COMBAT_LINES } from './techdata.js';
import { hiddenInSmoke, blinkDest } from './gadgets.js';

const SEEK = 2600; // v1: hostiles farther than this are ignored
const SUBS = ['helm', 'engine', 'reactor', 'weapons']; // 30% of bursts aim at a random part (10 1.7)
const U = AI_TECH, FT = FLEET_TECH;

// Gun windows and aim per main gun (20 5.2). win: fire inside this range (storm: measured to the target's
// hull); lead: projectile speed for lead aim (0 = straight at the target); tele: the wind-up before a burst.
const GUN = {
  plasma: { win: 807, lead: 684, errMul: 1, tele: null, dur: 0, cone: 0, toHull: false },
  disint: { win: 620, lead: 0, errMul: 0.8, tele: 'beam', dur: 0.4, cone: 0, toHull: false },
  bubble: { win: 570, lead: 260, errMul: 1, tele: null, dur: 0, cone: 0, toHull: false },
  storm: { win: 520, lead: 0, errMul: 1, tele: 'storm', dur: 0.35, cone: 0.25, toHull: true },
  scrap: { win: 300, lead: 780, errMul: 1, tele: null, dur: 0, cone: 0, toHull: false },
};
// Each gun's aim error factor, for the balance models (tests/balance.mjs reads it, so it cannot drift from GUN).
export const GUN_ERR = Object.freeze(Object.fromEntries(Object.entries(GUN).map(([k, g]) => [k, g.errMul])));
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
// A mode not listed (a v1 leftover) flies as patrol. Tech: F modes use all of it, G modes heavies and gadgets.
const MODE = { patrol: 'F', guard: 'F', hunt: 'F', follow: 'F', haul: 'G', park: 'G', leave: '-', flee: '-', thief: '-', drone: '-', sentry: '-' };

// Which gadget and maneuver each defense and drive item carries (10 8.1).
const GADGET = { aegis: 'overcharge', nanostitch: 'patchup', plate: 'brace', smoke: 'smokescreen' };
const MANEUVER = { blink: 'blink', springy: 'boing', ram: 'ramspeed', boosters: 'afterburn' };

// An item's AI numbers: Mk I with its ai fields on top (10 §7), merged once per item.
const NUM = {};
const num = (id) => NUM[id] || (NUM[id] = Object.freeze({ ...techMk(id, 1), ...TECH[id].ai }));

// Scratch, so the per-tick path never allocates: steering result (heading, thrust, brake), the point a blind ship
// aims at, and a blink landing point.
const OUT = { h: 0, t: 0, b: 0 };
const GH = { id: null, x: 0, y: 0, vx: 0, vy: 0, radius: 0, immovable: false, isPlayer: false };
const BD = { x: 0, y: 0 };
const RAM_SAID = new WeakMap(); // w -> w.t of the last 'Enemy is RAMMING!' line

// ---------------------------------------------------------------- building and modes

// The AI record spawnShip hangs on a ship (90 3.2). o: { type, style, base, burst, err, mode, home, homeR,
// dest, route, speed, group, dir, phase, level, x, y }. home and dest are live points (D16); no home: the spawn
// point. base is the style a flagship's 'boss' wraps (its fleet's). speed: an optional cruise speed for haul.
// level gates the tech (20 5.3) and sets how long the heavy token is held.
export function makeAI(w, o) {
  const style = o.style, base = o.base || style, R = rangeFor(base, o.type);
  return {
    style, base, mode: o.mode || 'patrol',
    home: o.home || { x: o.x, y: o.y }, homeR: o.homeR || 500, dest: o.dest || null,
    route: o.route || null, routeIdx: 0, speed: o.speed ?? null, group: o.group ?? null,
    think: w.rng.range(0, 0.4), target: null, decoy: null, decoyHooked: null,
    burst: o.burst, err: o.err, burstT: w.rng.range(0, 2), firing: false, aimErr: 0, sub: null,
    dir: o.dir ?? w.rng.sign(), phase: o.phase ?? w.rng.range(0, TAU), R, R0: R,
    state: base === 'hitrun' ? 'approach' : null, stateT: 0, breakT: 0, breakLen: 0, leaveT: 0, graceT: 0,
    cds: { heavy: 0, trick: 0, gadget: 0, maneuver: 0 }, temper: false, phaseIdx: 0, staggerT: 0, comboT: 0, comboStep: 0,
    wardId: null, wardT: 0, lostT: 0, brokeOff: false,
    armed: false, aimA: null, leashT: 0, homing: false, flipT: 2, escaped: false, postX: null, postY: null,
    // enemy tech (2C)
    level: o.level ?? 1, met: 0, pend: null, pendDir: 0, go: null, ramming: false, smokeDue: false, gadgetDue: false,
    holdT: 0, focusT: 0, flankT: 0, manCd0: 0, blinkDist: 0, hist: null, histT: 0, histI: 0,
    hid: null, ghost: { x: 0, y: 0, vx: 0, vy: 0 }, taunt: null,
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

// The heavy token: one big wind-up at a time per spawn group (20 5.3). A ship takes it when its heavy telegraph
// starts and holds it until 3 s (4 s at level 6 and below) after the weapon fires; a dead holder frees it.
export function tokenFree(w, s) {
  const g = s.ai && s.ai.group;
  if (g == null || !w.tokens) return true;
  const t = w.tokens.get(g);
  if (!t || t.holder === s.id) return true;
  const h = shipById(w, t.holder);
  if (t.until <= w.t || !h || !h.alive) { w.tokens.delete(g); return true; } // run out: forget it
  return false;
}
export function takeToken(w, s, holdS = Infinity) {
  const g = s.ai && s.ai.group;
  if (g == null) return;
  if (!w.tokens) w.tokens = new Map();
  // groups are one per encounter or stage, so a run-out token or one a dead ship held is never asked for again
  for (const [k, o] of w.tokens) { const h = shipById(w, o.holder); if (o.until <= w.t || !h || !h.alive) w.tokens.delete(k); }
  const t = w.tokens.get(g);
  if (t) { t.holder = s.id; t.until = w.t + holdS; } else w.tokens.set(g, { holder: s.id, until: w.t + holdS });
}
export function releaseToken(w, s) {
  const g = s.ai && s.ai.group, t = g != null && w.tokens ? w.tokens.get(g) : null;
  if (t && t.holder === s.id) w.tokens.delete(g);
}

// A flagship's phase comes from its starting hull fraction, with no event (20 5.8, 90 12.3). Phase 3's tempo
// (closer range, quicker maneuver) comes with it.
export function initFlagship(s) {
  const ai = s.ai;
  if (!ai) return;
  const f = s.maxHp > 0 ? s.hp / s.maxHp : 1, B = U.boss;
  ai.phaseIdx = f > B.at[0] ? 1 : f > B.at[1] ? 2 : 3;
  tempo(s);
}

// Phase 3 closes in and maneuvers more often; computed from the base values, so it can run more than once.
function tempo(s) {
  const ai = s.ai, three = ai.phaseIdx >= 3;
  if (ai.R0 == null) ai.R0 = ai.R;
  ai.R = ai.R0 * (three ? U.boss.range3 : 1);
  if (ai.manCd0 > 0 && s.maneuver) s.maneuver.cooldown = ai.manCd0 * (three ? U.boss.man3 : 1);
}

// ---------------------------------------------------------------- targets

const hasTag = (o, t) => o.tag === t || (!!o.tags && o.tags.includes(t));

// Who an AI may shoot (20 5.4, D6, D14): never a harmless, asleep, disabled or yielded ship, a generator or a
// ship behind a barrier; allies never shoot a capture mark. Smoke is pickTarget's: a ship hiding in its own
// team's smoke is never picked, but a target that ducks into it is kept and aimed at blind (10 5.5).
function canTarget(w, s, o) {
  if (o === s || !o.alive || o.gone || !hostile(s.team, o.team)) return false;
  if (o.team === 'E' ? !isThreat(o) : o.harmless || o.asleep || o.disabled || o.yielded) return false;
  if (o.barrier || o.type === 'gen') return false;
  return !(s.team === 'P' && o.capture);
}

// v1 weights (the crew x 0.85, freighters x 1.3) plus the mission's aim flag; structures take the nearest
// hostile inside their range, the crew's ship winning a tie. A taunt ({ id, until }, missions' `taunt`) wins.
function pickTarget(w, s) {
  const ai = s.ai, was = ai.target;
  ai.target = null;
  if (s.team === 'N') return;
  if (ai.taunt) {
    const o = w.t < ai.taunt.until ? shipById(w, ai.taunt.id) : null;
    if (o && canTarget(w, s, o)) { ai.target = o.id; return; }
    if (!o) ai.taunt = null;
  }
  const struct = !!s.immovable;
  let best = struct ? s.range || 0 : SEEK, pick = null;
  for (const o of w.ships) {
    if (!canTarget(w, s, o) || (o.id !== was && hiddenInSmoke(w, o))) continue;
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

// What the ship aims and steers at: its target, or (jammed, or its target hidden in smoke) a hostile decoy within
// 1400 u, else the ghost: where the target was when it was lost, drifting with its velocity then (10 §2, 5.5).
function aimOf(w, s, tgt, dt) {
  const ai = s.ai, hid = hiddenInSmoke(w, tgt), g = ai.ghost;
  if (hid && ai.hid !== tgt.id) { g.x = tgt.x; g.y = tgt.y; g.vx = tgt.vx || 0; g.vy = tgt.vy || 0; }
  else if (hid) { g.x += g.vx * dt; g.y += g.vy * dt; }
  ai.hid = hid ? tgt.id : null;
  if (!hid && !(s.jamT > 0)) return tgt;
  let best = 1400 * 1400, q = null;
  for (const d of w.decoys) {
    if (!hostile(s.team, d.team)) continue;
    const dd = (d.x - s.x) ** 2 + (d.y - s.y) ** 2;
    if (dd < best) { best = dd; q = d; }
  }
  if (!q) q = s.jamT > 0 && s.jamGhost ? s.jamGhost : g;
  GH.x = q.x; GH.y = q.y; GH.vx = q.vx || 0; GH.vy = q.vy || 0; GH.radius = tgt.radius;
  return GH;
}

// ---------------------------------------------------------------- the tick

export function updateAI(w, s, dt) {
  const ai = s.ai, ctl = s.ctl;
  if (!ai || !s.alive) return;
  ctl.fire = false; ctl.brake = 0;
  if (ai.pend && !s.tele) cancel(w, s, s.stunT > 0); // a stun (or a yield) cut the wind-up short
  if (s.tele) tickTele(s, dt);
  if (ai.mode === 'sentry' && s.team === 'E') setMode(w, s, 'hunt'); // the alarm wakes a sentry (D8)
  const mode = ai.mode;
  if (mode === 'asleep' || mode === 'disabled' || s.asleep || s.disabled) { coast(w, s); return; }

  if (ai.graceT > 0) ai.graceT -= dt;
  if (ai.holdT > 0) ai.holdT -= dt;
  if (ai.cds.trick > 0) ai.cds.trick -= dt;
  if (s.type === 'flagship') boss(w, s, dt);
  else if (s.type === 'frigate' && s.boss) temper(w, s);
  if (s.tech.defense && s.tech.defense.id === 'plate') hullHistory(s, dt);

  const kind = MODE[mode] || 'F';
  ai.think -= dt;
  if (ai.think <= 0) { ai.think = 0.4 + w.rng() * 0.2; if (kind !== '-') pickTarget(w, s); }
  if (kind === '-') ai.target = null;
  let tgt = ai.target != null ? shipById(w, ai.target) : null;
  if (tgt && !canTarget(w, s, tgt)) { tgt = null; ai.target = null; }
  if (tgt) { // the opening grace starts when the ship first acquires anyone, and again when it first sees the crew
    if (!(ai.met & 1) || (tgt.isPlayer && !(ai.met & 2))) ai.graceT = U.grace;
    ai.met |= tgt.isPlayer ? 3 : 1;
  }
  const aim = tgt ? aimOf(w, s, tgt, dt) : null, blind = !!aim && aim !== tgt;

  if (ai.style === 'track') { track(w, s, tgt, aim, blind, dt); return; }
  runners(s);
  if (mode === 'guard') leash(s, dt);
  if (ai.ramming && !(s.ramT > 0)) { ai.ramming = false; ai.breakT = num('ram').breakT; } // hit or miss: break away

  let hold = false;
  OUT.b = 0;
  const fightMode = kind === 'F' && !ai.homing;
  if (!(fightMode && ai.style === 'screen' && screen(w, s, aim, dt))) {
    if (aim && fightMode) hold = fight(w, s, aim, dt); else modeSteer(w, s, aim, dt);
  }
  if (!s.immovable) avoid(w, s);
  ctl.heading = OUT.h; ctl.thrust = OUT.t; ctl.brake = OUT.b;
  guns(w, s, aim, blind, dt, hold || ai.holdT > 0 || ai.staggerT > 0);
  if (ai.staggerT > 0) { ctl.heading = null; ctl.thrust = 0; ctl.fire = false; return; } // reeling (20 5.8)
  useTech(w, s, tgt, aim, kind);
}

function coast(w, s) {
  const ctl = s.ctl;
  ctl.heading = null; ctl.thrust = 0; ctl.fire = false; ctl.targetId = null; ctl.sub = null;
  ctl.heavy = false; ctl.gadget = false; ctl.maneuver = false;
  if (s.ai.pend || s.ai.go) cancel(w, s, false);
  if (s.tele) s.tele = null;
}

// A telegraph ends when its time is up; a stun cancels it without its move (20 5.3, 10 10.3). The guns'
// aiming line and crackle arm the burst they wind up; a tech wind-up hands its move to useTech this tick.
function tickTele(s, dt) {
  const te = s.tele, ai = s.ai;
  if (s.stunT > 0) { s.tele = null; return; }
  te.t += dt;
  if (te.t < te.dur) return;
  s.tele = null;
  if (ai.pend) { ai.go = ai.pend; ai.pend = null; }
  else if ((te.kind === 'beam' || te.kind === 'storm') && ai.firing) ai.armed = true;
}

// A wind-up that will not happen. Stunned (or staggered) mid-telegraph, the item goes on half its cooldown, the
// reward for a well-timed BOING (20 5.3); otherwise (lost its target, asleep, a flee order) it costs nothing.
function cancel(w, s, penalty) {
  const ai = s.ai, what = ai.pend || ai.go;
  ai.pend = null; ai.go = null;
  if (what === 'heavy') {
    releaseToken(w, s);
    if (penalty) s.heavy.cd = Math.max(s.heavy.cd, s.heavy.cdMax / 2);
  } else if (what && penalty) {
    const m = s.maneuver;
    m.charge = Math.min(m.charge, m.cooldown / 2);
  }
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
      // a pass close by (or past a structure it has to swerve around) ends the run: break away (v1). Not while
      // a ram winds up or runs: the ram's own end starts the break
      const pass = s.radius + tgt.radius + 30 + (tgt.immovable ? 160 + s.radius : 0);
      if (d < pass && !ai.ramming && ai.pend !== 'ram' && ai.go !== 'ram') ai.breakT = 2.2;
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

// Runners (20 5.6): a Pirate fighter below 30% hull or a frigate at half hull breaks off once, for 6 s; a frigate
// that carries the smoke (its level 7 trick, or a captain's gadget) goes up in it first (10 §7).
function runners(s) {
  const ai = s.ai;
  if (ai.brokeOff || s.faction !== 'pirates' || ai.base !== 'hitrun') return;
  const f = s.hp / s.maxHp;
  if ((s.type === 'fighter' && f < 0.3) || (s.type === 'frigate' && f <= 0.5)) {
    ai.brokeOff = true; ai.state = 'break'; ai.stateT = 0; ai.breakLen = 6;
    if (s.type === 'frigate' && s.tech.defense && s.tech.defense.id === 'smoke') ai.smokeDue = true;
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

// Burst off-time: a tempered captain and a flagship past phase 1 pause less between bursts (20 5.8).
function offMul(s) {
  const ai = s.ai;
  if (s.type === 'flagship') return U.boss.offMul[clamp(ai.phaseIdx || 1, 1, 3) - 1];
  return ai.temper ? U.captain.offMul : 1;
}

// Burst on / off (v1). One aim error per burst, scaled by the target's Smoke & Mirrors passive (x 3 while this
// ship is jammed, applied as it aims); a random part on 30% of bursts.
function burst(w, s, tgt, dt) {
  const ai = s.ai;
  ai.burstT -= dt;
  if (ai.burstT > 0) return;
  ai.firing = !ai.firing;
  ai.burstT = (ai.firing ? ai.burst[0] : ai.burst[1] * offMul(s)) * w.rng.range(0.8, 1.25);
  ai.armed = false;
  if (!ai.firing) return;
  ai.aimErr = w.rng.range(-1, 1) * ai.err * ((tgt && tgt.pass && tgt.pass.aimErrMul) || 1);
  ai.sub = w.rng.chance(0.3) ? w.rng.pick(SUBS) : null;
}

// x 3 while jammed; x 1.5 inside a mission cloud (30 2.5: complications.js keeps ship.inCloud)
const errOf = (s, g) => s.ai.aimErr * g.errMul * (s.jamT > 0 ? 3 : 1) * (s.inCloud ? 1.5 : 1);

// Aim angle at tgt for gun g without error: lead at the projectile's speed, or straight for rays and storms.
function aimAt(s, tgt, g) {
  const dx = tgt.x - s.x, dy = tgt.y - s.y;
  if (!g.lead) return Math.atan2(dy, dx);
  const t = Math.hypot(dx, dy) / g.lead;
  return Math.atan2(dy + (tgt.vy || 0) * t, dx + (tgt.vx || 0) * t);
}

// Mobile ships: aim (with error) whenever there is a target, fire in the gun's window while the burst is on.
// The ray and the storm wind up first (0.4 s aiming line, 0.35 s crackle) once per burst. Blind (jammed, or the
// target in smoke) it shoots at the ghost or the decoy with no lock and no part.
function guns(w, s, tgt, blind, dt, hold) {
  const ai = s.ai, ctl = s.ctl;
  if (!tgt) { ctl.aim = s.a; ctl.targetId = null; ctl.sub = null; ai.firing = false; ai.armed = false; return; }
  burst(w, s, tgt, dt);
  const g = gunOf(s);
  ctl.aim = aimAt(s, tgt, g) + errOf(s, g);
  ctl.targetId = blind ? null : tgt.id;
  ctl.sub = blind || s.jamT > 0 ? null : ai.sub;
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
function track(w, s, tgt, aim, blind, dt) {
  const ai = s.ai, ctl = s.ctl, outpost = s.type === 'outpost';
  ctl.thrust = 0;
  if (ai.aimA == null) ai.aimA = s.a;
  const d = aim ? Math.hypot(aim.x - s.x, aim.y - s.y) : Infinity;
  if (!aim || d > (s.range || 0) + aim.radius) {
    ai.lostT += dt; ai.firing = false; ai.armed = false;
    ctl.heading = null; ctl.aim = outpost ? ai.aimA : s.a; ctl.targetId = null; ctl.sub = null;
    return;
  }
  ai.lostT = 0;
  const g = gunOf(s), want = aimAt(s, aim, g);
  let cur;
  if (outpost) {
    if (!(s.stunT > 0)) ai.aimA += clamp(angDiff(ai.aimA, want), -s.turn * dt, s.turn * dt);
    cur = ai.aimA; ctl.heading = null;
  } else { cur = s.a; ctl.heading = want; }
  burst(w, s, aim, dt);
  ctl.aim = cur + errOf(s, g);
  ctl.targetId = blind ? null : tgt.id;
  ctl.sub = blind || s.jamT > 0 ? null : ai.sub;
  if (!ai.firing || s.passive || s.team === 'N' || Math.abs(angDiff(cur, want)) >= 0.12) return;
  if ((g.toHull ? d - aim.radius : d) >= Math.min(g.win, s.range || g.win)) return;
  if (g.tele && !ai.armed) {
    if (!s.tele && !(s.stunT > 0)) startTelegraph(w, s, g.tele, g.dur);
    return;
  }
  ctl.fire = true;
}

// ---------------------------------------------------------------- enemy tech (10 §7, 20 5.3)

// The level gates of 20 4.1, checked again here (fleetTech already leaves out what a level does not allow); the
// flagship carries its whole kit at every level.
function levelOk(s, what) {
  if (s.type === 'flagship') return true;
  const L = s.ai.level;
  if (what === 'heavy') return L >= FT.heavyFrom;
  if (what === 'gadget') return L >= FT.gadgetFrom;
  if (what === 'ram' && s.type === 'fighter') return L >= FT.fighterRamFrom;
  return L >= FT.trickFrom;
}

// No pile-on while the crew is down: stunned or nearly trapped (bubble stage 2).
function crewDown(w, s) {
  const p = w.player;
  return s.team === 'E' && !!p && p.alive && (p.stunT > 0 || (p.bubStage | 0) >= 2);
}

// One new thing per tick at most: a wind-up that just finished acts; otherwise a gadget, a maneuver or trick
// (fighting modes only), then a heavy. Passive, neutral, stunned, reeling and runner ships use nothing.
function useTech(w, s, tgt, aim, kind) {
  const ai = s.ai;
  if (ai.go) { act(w, s, tgt, aim, kind); return; }
  if (!s.tech || s.passive || s.team === 'N' || kind === '-' || s.stunT > 0) return;
  if (gadget(w, s, tgt)) return;
  if (!tgt || s.tele) return;
  if (kind === 'F' && !ai.homing && maneuver(w, s, tgt, aim)) return;
  heavy(w, s, aim);
}

function windUp(w, s, kind, dur, what, dir = 0) {
  s.ai.pend = what; s.ai.pendDir = dir;
  startTelegraph(w, s, kind, dur);
}

// The move at the end of a wind-up, pressed this tick (updateShip runs it right after). A ship that lost its
// target or stopped fighting meanwhile lets it go at no cost.
function act(w, s, tgt, aim, kind) {
  const ai = s.ai, ctl = s.ctl, what = ai.go;
  if (!tgt || s.passive || s.team === 'N' || kind === '-' || s.stunT > 0) { cancel(w, s, false); return; }
  ai.go = null;
  const to = Math.atan2(aim.y - s.y, aim.x - s.x);
  if (what === 'heavy') {
    ctl.aim = to; // the torpedo flies at where the target is now (its fuse too); the flame and kegs ignore it
    ctl.heavy = true;
    takeToken(w, s, ai.level <= FT.heavyFrom ? U.tokenHold[0] : U.tokenHold[1]);
    return;
  }
  if (what === 'blink') ctl.heading = ai.pendDir;
  else if (what === 'ram') { ctl.heading = to; ai.ramming = true; }
  ctl.maneuver = true;
}

// Heavies (10 4.9 to 4.12 "AI", 20 5.3 ranges). The flagship holds its heavy back in phase 1. Kegs have no
// wind-up and take no token: one every 4 s while the target sits within 520 u in the rear 120°.
function heavy(w, s, aim) {
  const h = s.tech.heavy, ai = s.ai;
  if (!h || s.heavy.cd > 0 || stationOff(s, 'heavy') || !levelOk(s, 'heavy') || ai.graceT > 0 || crewDown(w, s)) return false;
  if (s.type === 'flagship' && ai.phaseIdx < 2) return false;
  const e = num(h.id), dx = aim.x - s.x, dy = aim.y - s.y, d = Math.hypot(dx, dy), to = Math.atan2(dy, dx);
  if (h.id === 'kegs') {
    if (d >= e.near || Math.abs(angDiff(s.a + Math.PI, to)) > e.rearCone) return false;
    s.ctl.heavy = true;
    return true;
  }
  if (h.id === 'dragonfire') {
    if (d - aim.radius >= e.useR || Math.abs(angDiff(s.a, to)) > e.useCone) return false;
  } else {
    const r = U.heavyR[h.id];
    if (!r || d < r[0] || d > r[1]) return false;
  }
  if (!tokenFree(w, s)) return false;
  takeToken(w, s); // held through the wind-up; act() sets the hold after the shot
  windUp(w, s, h.id, e.tele, 'heavy');
  return true;
}

// Tricks and maneuvers (10 §7, 6.2): Men BLINK, Plushie BOING, Fantasy RAMMING SPEED, the Kraken's AFTERBURN.
// Each waits out the opening grace; rams and BOINGs never start while the crew is down.
function maneuver(w, s, tgt, aim) {
  const v = s.tech.drive, ai = s.ai, m = s.maneuver;
  if (!v || !MANEUVER[v.id] || m.charge < m.cooldown || stationOff(s, 'engine') || ai.graceT > 0) return false;
  const id = MANEUVER[v.id], flag = s.type === 'flagship', n = num(v.id), kit = (flag && U.flagship[s.faction]) || null;
  if (!levelOk(s, id === 'ramspeed' ? 'ram' : 'trick')) return false;
  const dx = aim.x - s.x, dy = aim.y - s.y, d = Math.hypot(dx, dy), to = Math.atan2(dy, dx);
  if (id === 'ramspeed') { // within 430 u and nose on (v1 trigger); 0.8 s glowing prow (flagship 1.0 s)
    if (crewDown(w, s) || ai.breakT > 0 || d > n.trigR || Math.abs(angDiff(s.a, to)) > n.trigCone) return false;
    windUp(w, s, 'ram', flag ? n.teleFlagship : n.tele, 'ram');
    if (tgt.isPlayer) ramWarn(w);
    return true;
  }
  if (id === 'boing') { // the crew cosy within 220 u (the Big Hug: 260)
    const R = (kit && kit.boingR) || U.boingR;
    if (crewDown(w, s) || d - s.radius - aim.radius > R) return false;
    windUp(w, s, 'boing', n.tele, 'boing');
    return true;
  }
  if (id === 'blink') {
    if (ai.cds.trick > 0) return false;
    const dir = flag ? reposition(w, s, aim, ai.blinkDist || n.dist) : sidestep(w, s, to, n.dist); // the distance gadgets.js jumps
    if (dir == null) return false;
    windUp(w, s, 'blink', n.tele, 'blink', dir);
    return true;
  }
  if (id === 'afterburn') { // the Kraken lights it on the way into a pass, a strafing run across the crew's path
    if (ai.state !== 'approach' || d > 600 || Math.abs(angDiff(s.a, to)) > 0.5) return false;
    windUp(w, s, 'afterburn', n.tele, 'afterburn');
    return true;
  }
  return false;
}

function ramWarn(w) {
  const L = COMBAT_LINES.ramWarn, last = RAM_SAID.get(w);
  if (!L || (last != null && w.t - last < 3)) return;
  RAM_SAID.set(w, w.t);
  say(w, L.text, L.tone, L.role, L.verb ?? null);
}

// The Men frigate's BLINK (10 §7): when a crew rocket, torpedo or keg blast is about to land, or its hull is
// below half, it jumps sideways to the crew's bearing, on whichever side blinkDest finds clear, or not at all.
function sidestep(w, s, to, dist) {
  if (!(s.hp < U.lowHull * s.maxHp || incoming(w, s))) return null;
  for (let k = 0; k < 2; k++) {
    const dir = to + (k ? -s.ai.dir : s.ai.dir) * (Math.PI / 2);
    if (blinkDest(w, s, dir, dist, BD)) return dir;
  }
  s.ai.cds.trick = 0.5; // both sides blocked: look again shortly
  return null;
}

function incoming(w, s) {
  const R2 = U.blinkNear * U.blinkNear;
  for (const r of w.rockets) if (hostile(r.team, s.team) && (r.x - s.x) ** 2 + (r.y - s.y) ** 2 < R2) return true;
  for (const t of w.torps) if (hostile(t.team, s.team) && (t.x - s.x) ** 2 + (t.y - s.y) ** 2 < R2) return true;
  for (const k of w.kegs) if (k.blowT != null && hostile(k.team, s.team) && (k.x - s.x) ** 2 + (k.y - s.y) ** 2 < R2) return true;
  return false;
}

// The Destiny's BLINK (10 §7): after the crew has sat off its nose for a moment, it jumps to the clear point that
// best puts its nose back on the crew at its fighting range; nothing better than staying put, no blink.
function reposition(w, s, aim, dist) {
  const ai = s.ai;
  if (ai.flankT < U.boss.flank) return null;
  ai.cds.trick = 0.5; // a search costs a few blinkDest calls: at most twice a second
  let best = noseScore(s, aim, s.x, s.y) - 0.5, dir = null;
  for (let i = 0; i < 12; i++) {
    const a = s.a + (i * TAU) / 12;
    if (!blinkDest(w, s, a, dist, BD)) continue;
    const sc = noseScore(s, aim, BD.x, BD.y);
    if (sc < best) { best = sc; dir = a; }
  }
  return dir;
}
// How badly a spot at (x, y) serves s (heading kept): the crew's angle off the nose plus the range error.
const noseScore = (s, aim, x, y) => Math.abs(angDiff(s.a, Math.atan2(aim.y - y, aim.x - x))) + Math.abs(Math.hypot(aim.x - x, aim.y - y) - s.ai.R) / 400;

// Gadgets (10 §7): named captains from level 6 and flagships from phase 2 on their triggers; the captain's
// temper fires it once at the end of its pause; the Pirate frigate's SMOKESCREEN trick goes off as it breaks.
function gadget(w, s, tgt) {
  const d = s.tech.defense, ai = s.ai, g = s.gadget;
  if (ai.smokeDue && ai.state !== 'break') ai.smokeDue = false;
  if (!d || !GADGET[d.id] || g.charge < g.cooldown) return false;
  const id = GADGET[d.id];
  if (id !== 'patchup' && stationOff(s, 'reactor')) return false;
  let go;
  if (ai.smokeDue && id === 'smokescreen') go = ai.graceT <= 0 && levelOk(s, s.boss ? 'gadget' : 'trick');
  else if (s.type === 'flagship' ? ai.phaseIdx < 2 : !(s.type === 'frigate' && s.boss && levelOk(s, 'gadget'))) return false;
  else if (ai.gadgetDue) go = ai.holdT <= 0;
  else go = (!!tgt || w.t - (s.lastHitT ?? -99) < 3) && trigger(s, id);
  if (!go) return false;
  ai.smokeDue = false; ai.gadgetDue = false;
  s.ctl.gadget = true;
  return true;
}

function trigger(s, id) {
  const G = U.gadget;
  if (id === 'overcharge') return (s.capFore > 0 && s.shFore < G.overArc * s.capFore) || (s.capAft > 0 && s.shAft < G.overArc * s.capAft);
  if (id === 'patchup') {
    if (s.hp < G.patchHull * s.maxHp) return true;
    let off = 0;
    for (const st of s.stations) if (st.offline) off++;
    return off >= G.patchStations;
  }
  if (id === 'brace') return hullLost(s) >= G.braceLost * s.maxHp;
  return s.hp < G.smokeHull * s.maxHp;
}

// BRACE's trigger, "lost 15% of max hull within 3 s": the hull sampled every 0.5 s over the last 3 s.
const HIST_STEP = 0.5;
function hullHistory(s, dt) {
  const ai = s.ai;
  if (!ai.hist) { ai.hist = new Array(Math.round(U.gadget.braceSecs / HIST_STEP) + 1).fill(s.hp); ai.histT = HIST_STEP; }
  ai.histT -= dt;
  if (ai.histT > 0) return;
  ai.histT += HIST_STEP;
  ai.hist[ai.histI] = s.hp;
  ai.histI = (ai.histI + 1) % ai.hist.length;
}
function hullLost(s) {
  const h = s.ai.hist;
  if (!h) return 0;
  let top = s.hp;
  for (const v of h) if (v > top) top = v;
  return top - s.hp;
}

// ---------------------------------------------------------------- captains and flagships (20 5.8)

// A named captain's one beat: the first time its hull drops below half, 1 s of no fire, a line, then its gadget
// (level 6 and up), and shorter pauses between bursts from then on.
function temper(w, s) {
  const ai = s.ai;
  if (ai.temper || !(s.hp < U.captain.at * s.maxHp)) return;
  ai.temper = true; ai.holdT = U.captain.hold;
  ai.gadgetDue = !!(s.tech.defense && GADGET[s.tech.defense.id]) && levelOk(s, 'gadget');
  const L = AI_LINES.captain;
  say(w, `${s.name}: "${L[s.faction] || L._}"`, 'warn', 'all');
}

// Phases by hull fraction, only ever forward; the reel on entering 2 and 3; the shield focus that follows the crew
// round the hull every 2 s (forced EVEN while it reels); and how long the crew has sat off its nose.
function boss(w, s, dt) {
  const ai = s.ai, B = U.boss;
  if (!ai.phaseIdx) initFlagship(s);
  const f = s.maxHp > 0 ? s.hp / s.maxHp : 1, want = f > B.at[0] ? 1 : f > B.at[1] ? 2 : 3;
  while (ai.phaseIdx < want) reel(w, s, ++ai.phaseIdx);
  if (ai.staggerT > 0) ai.staggerT = Math.max(0, ai.staggerT - dt);
  const p = w.player && w.player.alive ? w.player : ai.target != null ? shipById(w, ai.target) : null;
  const off = p ? Math.abs(angDiff(s.a, Math.atan2(p.y - s.y, p.x - s.x))) : 0;
  ai.flankT = p && off > B.foreCone ? ai.flankT + dt : 0;
  ai.focusT -= dt;
  if (ai.staggerT > 0) focus(w, s, 'even');
  else if (ai.focusT <= 0) {
    ai.focusT = B.focusEvery;
    focus(w, s, !p ? 'even' : off <= B.foreCone ? 'fore' : off >= B.aftCone ? 'aft' : 'even');
  }
}

function focus(w, s, f) {
  if (s.focus === f) return;
  s.focus = f;
  emit(w, { type: 'focus', ship: s, focus: f, player: false });
}

// The reel (20 5.8): 2.5 s of no thrust and no fire, any wind-up lost (and its item on half cooldown), EVEN
// shields that do not regenerate, the event, the float, the call to everyone and the flagship's bark.
function reel(w, s, phase) {
  const ai = s.ai, B = U.boss;
  ai.staggerT = B.stagger;
  if (s.tele) s.tele = null;
  if (ai.pend || ai.go) cancel(w, s, true);
  ai.ramming = false;
  focus(w, s, 'even');
  ai.focusT = 0;
  s.noRegenT = Math.max(s.noRegenT || 0, B.stagger);
  tempo(s);
  emit(w, { type: 'bossPhase', ship: s, phase });
  floatText(w, s.x, s.y, AI_LINES.reelFloat, 'callout');
  say(w, AI_LINES.reeling, 'good', 'all');
  const bark = AI_LINES.bark[s.faction];
  if (bark && bark[phase - 2]) say(w, `${s.name}: "${bark[phase - 2]}"`, 'warn', 'all');
}
