// Mission behaviours for the bot crew (30 §6): travel, hold, sweep, shadow, flee, quiet, mark, avoid, part,
// ceasefire, focus, power. botControls runs the combat bot first (its target choice already honours the hint's
// targets and spare, its engineer the hint's power and focus, its gunner holdFire and the part presses), then
// hands the controls here: this module rewrites what a mission stage needs and returns the behaviour's id.
// Precedence (30 §6, D2): an EVADE stage flees; a sneak before the alarm is quiet (rule 2: no heavy, gadget or
// maneuver); then hail, hold, sweep, shadow, travel, and the combat bot's fight. A few fight habits a family crew
// picks up ride on top: a boss's escorts first, a boss we outreach kept at arm's length, a runner cut off and its
// ENGINE targeted, no shots through a bystander, the strong arc toward the ship being fought, and a scan that will
// not fill fed RADAR, GUNS or SHIELDS until it moves. It reads the hint and the world, never template internals.
import { angDiff, clamp } from './util.js';
import { SUN } from './data.js';
import { hostile, isThreat, stationOf, stationOff, topSpeed, thrustMul } from './core.js';
import { gunReach } from './weapons.js';
import { powerDonor } from './crew.js';
import { eyeOf, partPoint } from './fp.js';
import { MT } from './missiondata.js';

const POWER_SYS = ['guns', 'engines', 'shields', 'radar'];
const ROWS = ['guns', 'engines', 'shields', 'radar', 'cell']; // the smart cursor rows (10 §9)
const SENSOR_PAD = 80; // a sensor ring is a wall at its current radius + 80 (30 §6 quiet)
const SHADOW_R = 1200; // shadow: hostiles this close to a protected ship are worth a fight
const FLEE_CONE = 0.35; // flee: shoot only what is this close to the nose
const SWEEP_TURN = (70 * Math.PI) / 180;
const FOCI = ['aft', 'even', 'fore'];
const FIGHT = { plasma: 380, disint: 420, bubble: 400, storm: 360, scrap: 190 }; // fighting distance by gun (10 11.2)

function state() {
  return {
    // the hint point and its velocity (a live anchor proxy or a ship carries vx, vy; otherwise measured)
    px: 0, py: 0, pvx: 0, pvy: 0, pOk: false,
    pwrT: 0, subT: 0, want: { guns: 0, engines: 0, shields: 0, radar: 0 },
    fx: 0, fy: 0, planT: 0, goalX: 0, goalY: 0, wpX: 0, wpY: 0, // the sneak's smoothed heading and waypoint
    scanKey: -1, scanProg: 0, scanStall: 0, scanTry: -1, // a scan that will not move: which system to feed
    escId: 0, aimId: 0, aim: 0, // escorts before the boss: which one, and the gunner's aim on it
    focusT: 0, partT: 0, // partT (3D mode): seconds the wanted part has been in sight
    beh: null,
  };
}

// → the behaviour id, after rewriting out (the controls botControls built this step) for the stage.
export function missionBehaviour(w, bot, hint, out, dt) {
  const s = w.player;
  if (!s || !s.alive || !hint) return null;
  const mb = bot.mb || (bot.mb = state());
  const pt = safePoint(s, hint.body ? roundTo(s, hint) : hint.point);
  trackPoint(mb, pt, dt);
  const quiet = !!hint.noise; // a sneak before the alarm (the hint clears noise when the alarm goes up)
  const tgt = bot.tgtId != null ? w.byId.get(bot.tgtId) : null;
  const fighting = !!(tgt && tgt.alive);
  let beh = fighting ? 'fight' : 'travel';

  // ---- helm
  if (pt && hint.state === 'active' && hint.verb === 'EVADE') { flee(w, s, mb, hint, out, quiet); beh = 'flee'; }
  else if (pt && quiet) { sneak(w, s, mb, hint, out, dt); beh = 'quiet'; }
  else if (pt && hint.hail && !fighting) { hailApproach(w, s, mb, hint, out, quiet); beh = 'travel'; }
  // a hail waits for calm: a foe hanging about the planet is fought where it is, not waited out from the parking
  // spot (a short gun such as the Scrap Cannon never reaches a guard circling just outside it)
  else if (pt && hint.hail && fighting && Math.hypot(tgt.x - s.x, tgt.y - s.y) < 1500) avoidFight(w, s, hint, out);
  else if (pt && hint.hold && hint.state === 'active') { hold(w, s, mb, hint, out, quiet); beh = 'hold'; }
  else if (pt && hint.state === 'active' && sweepable(w, s, hint, fighting)) { sweep(w, s, mb, hint, out, quiet); beh = 'sweep'; }
  else if (pt && hint.state === 'active' && hint.protect && hint.protect.length && !hostileNearAny(w, hint.protect, SHADOW_R)) {
    shadow(w, s, mb, hint, out, quiet); beh = 'shadow';
  } else if (pt && hint.state === 'active' && hint.verb === 'SURVIVE' && outsideZone(s, hint)) { travel(w, s, mb, hint, out, quiet, false); beh = 'travel'; }
  else if (pt && !fighting) { travel(w, s, mb, hint, out, false, hint.state !== 'pending' && !!hint.hold); beh = 'travel'; }
  else if (fighting) avoidFight(w, s, hint, out);

  // a boss with its escorts still flying: the escorts go first (they die fast; the boss is a long job)
  let tg = tgt;
  if (beh === 'fight' && !quiet && tgt && (tgt.type === 'flagship' || tgt.type === 'outpost') && !(hint.marks && hint.marks.includes(tgt.id))) {
    const keep = mb.escId ? w.byId.get(mb.escId) : null;
    const e = keep && isThreat(keep) && Math.hypot(keep.x - s.x, keep.y - s.y) < 1400 ? keep : escortOf(w, s, tgt, hint);
    mb.escId = e ? e.id : 0;
    if (e) { fightOther(w, bot, mb, s, e, hint, out, dt); tg = e; }
  }

  // a boss whose guns we outreach: keep just outside its reach (a crew soon learns to stay off the big laser)
  if (beh === 'fight' && tg === tgt && tg && tg.type === 'flagship' && !quiet) {
    const mine = gunReach(s) || 0, theirs = gunReach(tg) || 0;
    if (mine > theirs + 150) kite(w, s, mb, bot, tg, Math.min(mine * 0.9, theirs + 80), hint, out);
  }

  // ---- weapons
  if (beh === 'flee') fleeGuns(w, bot, s, out);
  else if (quiet) { out.weapons.heavy = false; if (mark(w, bot, s, hint, out) && w.lock) beh = 'mark'; } // the gun: holdFire, below
  ceasefire(w, hint, out);
  if (beh === 'fight' && !quiet) clearShot(w, s, tg, hint, out);
  // a target that turns tail (a bounty, a smuggler, a thief): cut it off, ENGINE, engines up ("Target the ENGINE!")
  const runner = beh === 'fight' && !quiet && tg.ai && (tg.ai.mode === 'flee' || tg.ai.mode === 'thief') && !tg.immovable && !tg.disabled;
  if (runner && !w.fp) cutOff(w, s, tg, hint, out);
  mb.subT -= dt;
  if (runner && !hint.part && w.lock === tg && (s.ctl.sub || null) !== 'engine' && stationOf(tg, 'engine') && !stationOff(tg, 'engine') && mb.subT <= 0) {
    out.weapons.sub = true; mb.subT = 0.4;
  }

  // 3D mode has no part button: a part is hurt by shooting at it, so the helm flies round to where it shows
  if (w.fp && beh === 'fight' && !quiet) {
    const part = tg === tgt && hint.part && hint.marks && hint.marks.includes(tg.id) ? hint.part : runner && stationOf(tg, 'engine') && !stationOff(tg, 'engine') ? 'engine' : null;
    bot.fp.part = part;
    if (part) showPart(w, s, mb, tg, part, runner, hint, out, dt);
    else if (runner) cutOff(w, s, tg, hint, out);
  }

  // ---- engineering
  // a fight's FORE means "strong side to the enemy": the arc that faces the ship we are fighting (10 11.2)
  mb.focusT -= dt;
  if (beh === 'fight' && tg && (hint.focus === 'fore' || hint.focus == null)) {
    out.eng.focusStep = 0;
    if (mb.focusT <= 0 && !stationOff(s, 'reactor')) {
      mb.focusT = 0.6;
      const off = Math.abs(angDiff(s.a, Math.atan2(tg.y - s.y, tg.x - s.x)));
      const want = off <= (70 * Math.PI) / 180 ? 2 : off >= (110 * Math.PI) / 180 ? 0 : 1, cur = FOCI.indexOf(s.focus || 'even');
      if (cur >= 0 && want !== cur) out.eng.focusStep = want > cur ? 1 : -1;
    }
  }
  if (quiet) quietPower(mb, s, hint, out, dt);
  else if (runner) chasePower(mb, s, out, dt);
  else if (beh === 'hold' && hint.verb === 'SCAN') scanPower(w, s, mb, hint, out, dt);
  if (quiet) { out.helm.maneuver = false; out.eng.gadget = false; out.weapons.heavy = false; } // rule 2 of 30 §6
  mb.beh = beh;
  return beh;
}

// ---------------------------------------------------------------- the point and its velocity

// The point the helm flies for: the hint's, or (when it lies inside the sun's heat, which nothing worth having
// does) the nearest point outside it. null when the hint has none or it is not a number.
let P = null;
const SAFE = { x: 0, y: 0, vx: 0, vy: 0 };
function safePoint(s, pt) {
  P = null;
  if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
  const R = SUN.heatR + s.radius + 140, d = Math.hypot(pt.x, pt.y);
  if (d >= R) { P = pt; return pt; }
  const k = R / (d || 1);
  SAFE.x = d ? pt.x * k : R; SAFE.y = d ? pt.y * k : 0; SAFE.vx = 0; SAFE.vy = 0;
  P = SAFE;
  return SAFE;
}

// A place on a wild world (hint.body) that is round the corner: steer() does not avoid a circle that holds the target, so
// fly along an arc well above the ground until the place is in front of us.
const ARC = { x: 0, y: 0, vx: 0, vy: 0 };
function roundTo(s, hint) {
  const b = hint.body, pt = hint.point;
  if (!pt) return pt;
  const at = Math.atan2(s.y - b.y, s.x - b.x), off = angDiff(at, Math.atan2(pt.y - b.y, pt.x - b.x));
  if (Math.abs(off) < 0.6) return pt;
  const a = at + clamp(off, -0.7, 0.7), R = b.radius + 340;
  ARC.x = b.x + Math.cos(a) * R; ARC.y = b.y + Math.sin(a) * R; ARC.vx = pt.vx || 0; ARC.vy = pt.vy || 0;
  return ARC;
}

function trackPoint(mb, pt, dt) {
  if (!pt) { mb.pOk = false; return; }
  if (Number.isFinite(pt.vx) && Number.isFinite(pt.vy)) {
    mb.pvx = pt.vx; mb.pvy = pt.vy;
  } else if (mb.pOk && Math.abs(pt.x - mb.px) + Math.abs(pt.y - mb.py) < 40 && dt > 0) {
    // measured, smoothed; a jump (a new stage, the next gate or pickup) starts the measurement again
    mb.pvx += ((pt.x - mb.px) / dt - mb.pvx) * 0.15;
    mb.pvy += ((pt.y - mb.py) / dt - mb.pvy) * 0.15;
  } else { mb.pvx = 0; mb.pvy = 0; }
  mb.px = pt.x; mb.py = pt.y; mb.pOk = true;
}

// ---------------------------------------------------------------- flying by velocity

// Steer for a wanted velocity: turn the nose along the error, thrust while it points there, brake off speed we
// do not want. Gravity and drift are just more error, so this holds station against the sun as well as it flies.
function fly(s, vx, vy, out, noBrake) {
  const h = out.helm;
  h.sx = 0; h.sy = 0; h.boost = 0; h.brake = 0;
  const ex = vx - s.vx, ey = vy - s.vy, e = Math.hypot(ex, ey);
  if (e < 3) { h.sx = Math.cos(s.a) * 0.4; h.sy = Math.sin(s.a) * 0.4; return; }
  const want = Math.atan2(ey, ex), off = Math.abs(angDiff(s.a, want));
  h.sx = Math.cos(want) * 0.4; h.sy = Math.sin(want) * 0.4; // heading only: a stick under half-way does not thrust
  const acc = Math.max(1, s.accel * thrustMul(s));
  const thr = clamp((e * 3) / acc, 0, 1);
  h.boost = off < 0.35 ? thr : off < 1 ? thr * Math.cos(off) * 0.6 : 0;
  if (noBrake) return;
  const sp = Math.hypot(s.vx, s.vy), vw = Math.hypot(vx, vy);
  if (sp > vw + 15 && (ex * s.vx + ey * s.vy) < 0) h.brake = clamp((sp - vw) / 60, 0, 1);
}

// Speed that still stops (or slows to vEnd) within `left` units: the brake plus a turned-around engine.
const stopSpeed = (left, vEnd = 0) => Math.sqrt(vEnd * vEnd + 2 * 170 * 0.75 * Math.max(0, left));

// ---------------------------------------------------------------- keep-out circles (avoid)

// Circles the helm steers round: the sun's heat, planets, asteroids, structures, mines and armed hostile kegs,
// the hint's rocks and mines, and while sneaking its sensor rings (30 §6 avoid, quiet).
const OB = [];
let obN = 0;
function ob(x, y, r, kind) {
  let o = OB[obN];
  if (!o) OB[obN] = o = { x: 0, y: 0, r: 0, kind: '' };
  o.x = x; o.y = y; o.r = r; o.kind = kind;
  obN++;
}
function gather(w, s, hint, quiet, skipPlanet) {
  obN = 0;
  const R = s.radius;
  ob(0, 0, SUN.heatR + R + 120, 'sun');
  for (const p of w.worlds) if (p !== skipPlanet) ob(p.x, p.y, p.radius + R + 120, 'planet');
  const reach = 2600;
  for (const a of w.asteroids) if (Math.abs(a.x - s.x) < reach && Math.abs(a.y - s.y) < reach) ob(a.x, a.y, a.radius + R + 35, 'rock');
  for (const o of w.ships) {
    if (o === s || !o.alive) continue;
    // structures, and a sleeping flagship or any big bystander: things we would bump into and push against
    if (o.immovable || o.asleep || (o.team === 'N' && o.radius >= 40)) ob(o.x, o.y, o.radius + R + 45, 'struct');
  }
  for (const k of w.kegs) {
    if (!(k.mine || k.armed) || !hostile(s.team, k.team)) continue;
    if (Math.abs(k.x - s.x) < reach && Math.abs(k.y - s.y) < reach) ob(k.x, k.y, (k.trig || MT.mineTrig) + (k.mine ? 55 : R + 40), 'mine');
  }
  if (hint && hint.avoid) {
    for (const a of hint.avoid) {
      if (a.kind === 'sensor') { if (quiet) ob(a.x, a.y, a.r + SENSOR_PAD, 'sensor'); } else if (a.kind === 'mine') ob(a.x, a.y, a.r + 55, 'mine');
      else ob(a.x, a.y, a.r + R + 35, 'rock');
    }
  }
}

// The direction to fly (unit vector in DIR) toward (tx, ty): straight if the path is clear, else the tangent on
// the nearer side of the first circle in the way; from inside a circle, straight out. Circles that hold the
// target itself are ignored (a scan point beside a structure, a planet we are flying to).
const DIR = { x: 0, y: 0, inside: false, sensor: false };
function steer(s, tx, ty, look) {
  // nothing worth having is inside the sun's heat: aim for the edge of its circle instead
  const sun = OB[0], td = Math.hypot(tx, ty);
  if (obN && sun.kind === 'sun' && td < sun.r) { const k = (sun.r + 10) / (td || 1); tx = td ? tx * k : sun.r + 10; ty *= td ? k : 0; }
  const dx = tx - s.x, dy = ty - s.y, d = Math.hypot(dx, dy) || 1;
  let ux = dx / d, uy = dy / d;
  DIR.inside = false; DIR.sensor = false;
  for (let pass = 0; pass < 3; pass++) {
    let best = -1, bestGap = Infinity, inside = false;
    const L = Math.min(look, d);
    for (let i = 0; i < obN; i++) {
      const o = OB[i];
      if (o.kind !== 'sun' && Math.hypot(tx - o.x, ty - o.y) < o.r) continue;
      const ox = o.x - s.x, oy = o.y - s.y;
      if (Math.abs(ox) > L + o.r || Math.abs(oy) > L + o.r) continue;
      const od = Math.hypot(ox, oy);
      if (od < o.r) {
        if (o.kind === 'sensor') DIR.sensor = true;
        if (!inside || od - o.r < bestGap) { inside = true; best = i; bestGap = od - o.r; }
        continue;
      }
      if (inside) continue;
      const along = ox * ux + oy * uy;
      if (along <= 0 || along > L + o.r || Math.abs(ox * uy - oy * ux) >= o.r) continue;
      if (od - o.r < bestGap) { bestGap = od - o.r; best = i; }
    }
    if (best < 0) break;
    const o = OB[best], ox = o.x - s.x, oy = o.y - s.y, od = Math.hypot(ox, oy) || 1, to = Math.atan2(oy, ox);
    let a;
    if (inside) {
      // out of the circle, leaning toward the target side so we do not bounce back in
      a = to + Math.PI + clamp(angDiff(to + Math.PI, Math.atan2(uy, ux)), -1.2, 1.2);
      DIR.inside = true;
    } else {
      const side = angDiff(to, Math.atan2(uy, ux)) >= 0 ? 1 : -1;
      a = to + side * (Math.asin(Math.min(1, o.r / od)) + 0.06);
    }
    ux = Math.cos(a); uy = Math.sin(a);
    if (inside) break;
  }
  DIR.x = ux; DIR.y = uy;
  return DIR;
}

const lookOf = (s) => Math.max(450, Math.hypot(s.vx, s.vy) * 2);

// ---------------------------------------------------------------- travel and hold

// Head for the point at full speed, braking in time when `arrive` is set so we stop inside its radius.
function travel(w, s, mb, hint, out, quiet, arrive) {
  gather(w, s, hint, quiet, null);
  const pt = P, d = Math.hypot(pt.x - s.x, pt.y - s.y);
  const u = steer(s, pt.x, pt.y, lookOf(s));
  let v = topSpeed(s) * 1.1;
  if (arrive) v = Math.min(v, stopSpeed(d - (hint.radius || 250) * 0.5, 60));
  if (quiet) v = Math.min(v, quietSpeed(w, s, hint));
  fly(s, mb.pvx + u.x * v, mb.pvy + u.y * v, out, quiet && u.sensor);
}

// Station-keeping (30 §6 hold): wanted velocity = the point's velocity + (point − position) × 0.8, capped at
// 200 (or under speedMax); from afar, fly in with a speed we can still stop from.
function hold(w, s, mb, hint, out, quiet) {
  gather(w, s, hint, quiet, null);
  const pt = hint === SH ? hint.point : P, dx = pt.x - s.x, dy = pt.y - s.y, d = Math.hypot(dx, dy) || 1;
  const r = hint.radius || 250, inner = Math.max(40, r * 0.45);
  const cap = hint.speedMax ? Math.min(200, hint.speedMax * 0.55) : 200;
  let vx = mb.pvx, vy = mb.pvy;
  if (d > inner) {
    const u = steer(s, pt.x, pt.y, lookOf(s));
    let v = Math.min(stopSpeed(d - inner, 20), Math.max(cap, 0.8 * (d - inner)), topSpeed(s) * 1.1);
    if (d < r * 1.5) v = Math.min(v, cap, 0.8 * (d - inner) + 8);
    if (quiet) v = Math.min(v, quietSpeed(w, s, hint));
    vx += u.x * v; vy += u.y * v;
  }
  fly(s, vx, vy, out, quiet && DIR.sensor && d > inner);
}

// The hail stop: park in front of the planet (its radius + 300 on our side), matching its drift, then the
// harness (or the autopilot) hails once we are in range and slow.
const HP = { x: 0, y: 0, vx: 0, vy: 0 };
function hailApproach(w, s, mb, hint, out, quiet) {
  let pl = null;
  for (const p of w.planets) if (p.id === hint.hail) pl = p;
  if (!pl) { travel(w, s, mb, hint, out, quiet, true); return; }
  gather(w, s, hint, quiet, pl);
  const dx = s.x - pl.x, dy = s.y - pl.y, d = Math.hypot(dx, dy) || 1;
  const R = pl.radius + 300;
  HP.x = pl.x + (dx / d) * R; HP.y = pl.y + (dy / d) * R;
  // the planet's own drift: measured from its position last step
  const pvx = mb.hailId === pl.id ? (pl.x - mb.hx) / Math.max(1e-3, w.t - mb.ht) : 0;
  const pvy = mb.hailId === pl.id ? (pl.y - mb.hy) / Math.max(1e-3, w.t - mb.ht) : 0;
  mb.hailId = pl.id; mb.hx = pl.x; mb.hy = pl.y; mb.ht = w.t;
  const gx = HP.x - s.x, gy = HP.y - s.y, gd = Math.hypot(gx, gy) || 1;
  const u = steer(s, HP.x, HP.y, lookOf(s));
  const v = Math.min(topSpeed(s) * 1.1, stopSpeed(gd - 40, 30), Math.max(0, gd * 0.8));
  fly(s, (Number.isFinite(pvx) ? pvx : 0) + u.x * v, (Number.isFinite(pvy) ? pvy : 0) + u.y * v, out, false);
}

// ---------------------------------------------------------------- quiet: slipping between the rings

// Before the alarm every sensor ring is a wall that moves (30 §6 quiet): the helm leans away from any ring within
// 300 of its edge and slides round it on the side of the goal, smoothed so a ring sweeping past does not make the
// ship spin, and never brakes inside a ring (it leaves at once). Holds stop at the outer part of their radius.
function sneak(w, s, mb, hint, out, dt) {
  gather(w, s, hint, false, null); // planets, rocks, structures, mines: the tangent walls; sensors go in the field
  const pt = P, gx = pt.x - s.x, gy = pt.y - s.y, gd = Math.hypot(gx, gy) || 1;
  const r = hint.radius || 250, hold = !!hint.hold && hint.state === 'active';
  // the way round the rings that do not move (turrets, outposts): a waypoint, re-planned twice a second
  mb.planT -= dt;
  if (mb.planT <= 0 || Math.abs(mb.goalX - pt.x) + Math.abs(mb.goalY - pt.y) > 150) {
    mb.planT = 0.5; mb.goalX = pt.x; mb.goalY = pt.y;
    planPath(w, s, hint, pt.x, pt.y, WP);
    mb.wpX = WP.x; mb.wpY = WP.y;
  }
  const wx = mb.wpX - s.x, wy = mb.wpY - s.y, wd = Math.hypot(wx, wy) || 1;
  let fx = wx / wd, fy = wy / wd, inRing = false, near = Infinity;
  if (hint.avoid) {
    for (const a of hint.avoid) {
      if (a.kind !== 'sensor') continue;
      const dx = s.x - a.x, dy = s.y - a.y, d = Math.hypot(dx, dy) || 1;
      const gap = d - a.r - 40;
      near = Math.min(near, d - a.r);
      if (d < a.r) inRing = true;
      if (gap > 320 || Math.hypot(pt.x - a.x, pt.y - a.y) < a.r) continue;
      const k = gap <= 0 ? 4 : 2.5 * ((320 - gap) / 320) ** 2;
      const ux = dx / d, uy = dy / d;
      // push out, plus a slide round the ring toward the goal's side
      const side = ux * fy - uy * fx >= 0 ? 1 : -1;
      fx += ux * k + -uy * side * k * 0.6; fy += uy * k + ux * side * k * 0.6;
    }
  }
  const fl = Math.hypot(fx, fy) || 1;
  fx /= fl; fy /= fl;
  if (!mb.fx && !mb.fy) { mb.fx = fx; mb.fy = fy; }
  const a = inRing ? 0.35 : 0.12;
  mb.fx += (fx - mb.fx) * a; mb.fy += (fy - mb.fy) * a;
  const ml = Math.hypot(mb.fx, mb.fy) || 1;
  const L = 400;
  const u = steer(s, s.x + (mb.fx / ml) * L, s.y + (mb.fy / ml) * L, L);
  let v = inRing ? topSpeed(s) : near < 120 ? 120 : near < 400 ? 170 : 240;
  if (hold) {
    const inner = r * 0.8;
    if (gd < inner && !inRing && near > 60) v = 0;
    else v = Math.min(v, stopSpeed(gd - inner, 15) + 10);
  } else v = Math.min(v, stopSpeed(gd - r * 0.5, 90));
  fly(s, mb.pvx + u.x * v, mb.pvy + u.y * v, out, inRing);
}

// The shortest way from the ship to (gx, gy) that stays clear of the static sensor rings and structures, over the
// tangent graph of their circles (each widened, with ten points round it): → the first point to head for.
const PC = [], NX = new Float64Array(80), NY = new Float64Array(80), ND = new Float64Array(80), NP = new Int16Array(80), NV = new Uint8Array(80);
let pcN = 0;
const WP = { x: 0, y: 0 };
function pc(x, y, r) {
  let c = PC[pcN];
  if (!c) PC[pcN] = c = { x: 0, y: 0, r: 0 };
  c.x = x; c.y = y; c.r = r; pcN++;
}
function segFree(ax, ay, bx, by, skipA, skipB) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
  for (let i = 0; i < pcN; i++) {
    if (i === skipA || i === skipB) continue;
    const c = PC[i];
    const t = clamp(((c.x - ax) * dx + (c.y - ay) * dy) / L2, 0, 1);
    const px = ax + dx * t - c.x, py = ay + dy * t - c.y;
    if (px * px + py * py < c.r * c.r) return false;
  }
  return true;
}
function inCircle(x, y) {
  for (let i = 0; i < pcN; i++) { const c = PC[i]; if ((x - c.x) ** 2 + (y - c.y) ** 2 < c.r * c.r) return i; }
  return -1;
}
function planPath(w, s, hint, gx, gy, out) {
  out.x = gx; out.y = gy;
  pcN = 0;
  for (const o of w.ships) {
    if (!o.alive || !(o.immovable || o.asleep) || o === s || Math.hypot(o.x - s.x, o.y - s.y) > 5000) continue;
    const ring = o.sentry && o.team === 'N' && o.sentry.rNow > 0 ? (o.sentry.rNow || 0) + 90 : 0;
    pc(o.x, o.y, Math.max(ring, o.radius + s.radius + 60));
    if (pcN >= 7) break;
  }
  if (!pcN) return out;
  const sIn = inCircle(s.x, s.y), gIn = inCircle(gx, gy);
  if (segFree(s.x, s.y, gx, gy, sIn, gIn)) return out;
  // nodes: 0 the ship, 1 the goal, then ten round each circle
  let n = 2;
  NX[0] = s.x; NY[0] = s.y; NX[1] = gx; NY[1] = gy;
  for (let i = 0; i < pcN && n < 78; i++) {
    const c = PC[i];
    for (let k = 0; k < 10 && n < 80; k++) {
      const a = (k / 10) * Math.PI * 2, x = c.x + Math.cos(a) * c.r * 1.2, y = c.y + Math.sin(a) * c.r * 1.2;
      if (inCircle(x, y) >= 0) continue;
      NX[n] = x; NY[n] = y; n++;
    }
  }
  for (let i = 0; i < n; i++) { ND[i] = Infinity; NP[i] = -1; NV[i] = 0; }
  ND[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!NV[i] && ND[i] < Infinity && (u < 0 || ND[i] < ND[u])) u = i;
    if (u < 0 || u === 1) break;
    NV[u] = 1;
    for (let v = 0; v < n; v++) {
      if (NV[v] || v === u) continue;
      const d = ND[u] + Math.hypot(NX[v] - NX[u], NY[v] - NY[u]);
      if (d >= ND[v]) continue;
      if (!segFree(NX[u], NY[u], NX[v], NY[v], u === 0 ? sIn : -1, v === 1 ? gIn : -1)) continue;
      ND[v] = d; NP[v] = u;
    }
  }
  if (NP[1] < 0) return out; // no way round: straight on, the field and the walls do what they can
  let k = 1;
  while (NP[k] !== 0 && NP[k] >= 0) k = NP[k];
  out.x = NX[k]; out.y = NY[k];
  return out;
}

// ---------------------------------------------------------------- a scan that does not move

// The engineer feeds a scan what its hint asks. If the ring is not filling while we sit in it (an alarm swaps the
// hint's power for the fight row), it tries 3 pips in RADAR, then GUNS, then SHIELDS until the scan moves.
const SCAN_SYS = ['radar', 'guns', 'shields'];
function scanPower(w, s, mb, hint, out, dt) {
  if (mb.scanKey !== hint.stage) { mb.scanKey = hint.stage; mb.scanProg = hint.prog || 0; mb.scanStall = 0; mb.scanTry = -1; }
  const pt = P, inside = Math.hypot(pt.x - s.x, pt.y - s.y) < (hint.radius || 250);
  if ((hint.prog || 0) > mb.scanProg + 1e-6) { mb.scanProg = hint.prog; mb.scanStall = 0; } else if (inside) mb.scanStall += dt;
  if (mb.scanStall > 2) { mb.scanTry = (mb.scanTry + 1) % SCAN_SYS.length; mb.scanStall = 0; }
  if (mb.scanTry < 0) return;
  const want = mb.want;
  want.guns = 0; want.engines = 0; want.shields = 0; want.radar = 0;
  LEFT = s.pips || 6;
  const sys = SCAN_SYS[mb.scanTry];
  give(want, sys, sys === 'radar' ? 3 - (s.radarBonus || 0) : 3);
  if (hint.power) for (const [k, n] of hint.power) if (k in want) give(want, k, n);
  give(want, 'shields', 2); give(want, 'guns', 2); give(want, 'engines', 1);
  stepPower(mb, s, out, dt);
}

// ---------------------------------------------------------------- sweep (gates, pickups)

// Gates and pickups are flown through, not stopped at. Fights win over pickups once a target is close.
function sweepable(w, s, hint, fighting) {
  if (hint.verb === 'COLLECT') {
    if (!fighting || !hint.targets || !hint.targets.length) return true;
    const o = w.byId.get(hint.targets[0]);
    return !o || !o.alive || Math.hypot(o.x - s.x, o.y - s.y) > 1300;
  }
  if (hint.verb !== 'GO' || !hint.markers) return false;
  for (const mk of hint.markers) if (mk.kind === 'gate') return true;
  return false;
}

// Aim at the point led by its velocity; when the turn to the point after it is sharper than 70°, arrive no
// faster than min(280, sqrt(accel × 400)).
function sweep(w, s, mb, hint, out, quiet) {
  gather(w, s, hint, quiet, null);
  const pt = P;
  let dx = pt.x - s.x, dy = pt.y - s.y, d = Math.hypot(dx, dy) || 1;
  const t = Math.min(2, d / 300);
  const ax = pt.x + mb.pvx * t, ay = pt.y + mb.pvy * t;
  const u = steer(s, ax, ay, lookOf(s));
  const top = topSpeed(s) * 1.1;
  let v = top;
  let nx = null, ny = null, next = null;
  if (hint.markers) {
    for (const mk of hint.markers) if (mk.kind === 'gate' && mk.state === 'next') next = mk;
    if (next) for (const mk of hint.markers) if (mk.kind === 'gate' && mk.n === next.n + 1) { nx = mk.x; ny = mk.y; }
  }
  if (nx !== null) {
    const turn = Math.abs(angDiff(Math.atan2(dy, dx), Math.atan2(ny - pt.y, nx - pt.x)));
    if (turn > SWEEP_TURN) v = Math.min(v, stopSpeed(d - (hint.radius || 170) * 0.5, Math.min(280, Math.sqrt(s.accel * 400))));
  } else if (hint.verb === 'COLLECT') {
    v = Math.min(v, Math.max(140, d * 0.9)); // slow enough near a pickup to scoop it, not orbit it
  }
  if (quiet) v = Math.min(v, quietSpeed(w, s, hint));
  fly(s, mb.pvx + u.x * v, mb.pvy + u.y * v, out, true);
}

// ---------------------------------------------------------------- shadow (escorts)

function hostileNearAny(w, ids, r) {
  for (const id of ids) {
    const p = w.byId.get(id);
    if (!p || !p.alive) continue;
    for (const o of w.ships) {
      if (!isThreat(o)) continue;
      if (Math.abs(o.x - p.x) < r && Math.abs(o.y - p.y) < r && Math.hypot(o.x - p.x, o.y - p.y) < r) return true;
    }
  }
  return false;
}

// Keep pace with the convoy's point (it moves with them), station-keeping inside its radius.
const SH = { point: null, radius: 0, speedMax: null, avoid: null };
function shadow(w, s, mb, hint, out, quiet) {
  SH.point = P; SH.radius = Math.max(160, (hint.radius || 350) * 0.7); SH.avoid = hint.avoid;
  hold(w, s, mb, SH, out, quiet);
}

const outsideZone = (s, hint) => Math.hypot(P.x - s.x, P.y - s.y) > (hint.radius || 400) * 1.35;

// ---------------------------------------------------------------- flee

// Full thrust for the point, round whatever is in the way; no chasing.
function flee(w, s, mb, hint, out, quiet) {
  gather(w, s, hint, quiet, null);
  const pt = P;
  const u = steer(s, pt.x, pt.y, Math.max(600, Math.hypot(s.vx, s.vy) * 2.2));
  const v = topSpeed(s) * 1.5;
  fly(s, u.x * v, u.y * v, out, true);
  out.helm.boost = Math.max(out.helm.boost, Math.abs(angDiff(s.a, Math.atan2(u.y, u.x))) < 0.6 ? 1 : 0);
}

// While fleeing the gunner shoots only what is within 0.35 rad of the nose.
function fleeGuns(w, bot, s, out) {
  const reach = gunReach(s) || 600;
  let best = null, bestD = Infinity;
  for (const o of w.ships) {
    if (!isThreat(o) || o.barrier) continue;
    const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy);
    if (d - o.radius > reach * 0.95 || d >= bestD) continue;
    if (Math.abs(angDiff(s.a, Math.atan2(dy, dx))) > FLEE_CONE) continue;
    best = o; bestD = d;
  }
  const g = out.weapons;
  if (best) {
    const a = Math.atan2(best.y - s.y, best.x - s.x);
    g.ax = Math.cos(a); g.ay = Math.sin(a); bot.aim = a;
  } else {
    g.ax = Math.cos(s.a); g.ay = Math.sin(s.a); g.fire = false; bot.aim = s.a;
  }
}

// ---------------------------------------------------------------- fights: rocks and sensors still count

// The combat helm keeps its own keep-out circles (planets, the sun, asteroids, structures, kegs); add the
// mission's rocks and mines to whatever heading it chose.
function avoidFight(w, s, hint, out) {
  if (!hint.avoid || !hint.avoid.length) return;
  const h = out.helm, mag = Math.hypot(h.sx, h.sy);
  if (mag < 0.25) return;
  obN = 0;
  for (const a of hint.avoid) if (a.kind !== 'sensor') ob(a.x, a.y, a.r + (a.kind === 'mine' ? 55 : s.radius + 35), a.kind);
  const L = lookOf(s);
  const u = steer(s, s.x + (h.sx / mag) * L, s.y + (h.sy / mag) * L, L);
  h.sx = u.x * mag; h.sy = u.y * mag;
}

// The nearest escort worth clearing before a boss: a live hostile within 1100 of us or of the boss that is not
// itself a boss (generators first, then anything but a bulwark, then bulwarks), never one in hint.spare.
function escortOf(w, s, boss, hint) {
  let best = null, bestRank = 9, bestD = Infinity;
  for (const o of w.ships) {
    if (o === boss || !isThreat(o) || o.barrier || o.type === 'flagship' || o.type === 'outpost') continue;
    if (hint.spare && hint.spare.includes(o.id)) continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d > 1100 && Math.hypot(o.x - boss.x, o.y - boss.y) > 1100) continue;
    const rank = o.type === 'gen' ? 0 : o.type !== 'bulwark' ? 1 : 2;
    if (rank < bestRank || (rank === bestRank && d < bestD)) { best = o; bestRank = rank; bestD = d; }
  }
  return best;
}

// The combat bot's fight, aimed at another ship than the hint's first target: orbit at fighting distance,
// strafing, gunner on it with the skill's lag and error and the bot's trigger duty.
function fightOther(w, bot, mb, s, o, hint, out, dt) {
  const k = bot.k, dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy) || 1, to = Math.atan2(dy, dx);
  const reach = gunReach(s) || 600, R = (FIGHT[(s.tech && s.tech.gun && s.tech.gun.id) || 'plasma'] || 380) * (k.range / 380);
  let h = d > R * 1.3 ? to : d < R * 0.6 ? to + Math.PI + bot.dir * 0.6 : to + bot.dir * (Math.PI / 2) * k.strafe;
  gather(w, s, hint, false, null);
  const L = lookOf(s), u = steer(s, s.x + Math.cos(h) * L, s.y + Math.sin(h) * L, L);
  h = Math.atan2(u.y, u.x);
  out.helm.sx = Math.cos(h); out.helm.sy = Math.sin(h); out.helm.brake = 0; out.helm.boost = 0;
  // our own aim state: the combat gunner nudged bot.aim toward its target this step, which is not this one
  if (mb.aimId !== o.id) { mb.aimId = o.id; mb.aim = s.rawAim ?? s.a; }
  const want = to + (bot.noise || 0);
  mb.aim += angDiff(mb.aim, want) * Math.min(1, dt / Math.max(0.02, k.aimLag));
  bot.aim = mb.aim;
  out.weapons.ax = Math.cos(mb.aim); out.weapons.ay = Math.sin(mb.aim);
  out.weapons.fire = !!bot.fireOn && d - 0.9 * o.radius <= reach * 0.95;
  bot.tgtId = o.id;
}

// Orbit a ship at distance R: in from afar, out when too close, round it (the strafe side) in between.
function kite(w, s, mb, bot, o, R, hint, out) {
  gather(w, s, hint, false, null);
  const dx = s.x - o.x, dy = s.y - o.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
  const side = bot.dir || 1, tx = -uy * side, ty = ux * side;
  const radial = clamp((R - d) / 150, -1, 1); // + out, - in
  let vx = ux * radial * 260 + tx * 200, vy = uy * radial * 260 + ty * 200;
  const vl = Math.hypot(vx, vy) || 1, L = lookOf(s);
  const u = steer(s, s.x + (vx / vl) * L, s.y + (vy / vl) * L, L);
  fly(s, (o.vx || 0) + u.x * vl, (o.vy || 0) + u.y * vl, out, false);
}

// A runner is caught from the front: head for where it will be (led by its speed against ours) and once ahead of
// it, sit across its path so even slow bubbles meet it head on.
function cutOff(w, s, tgt, hint, out) {
  gather(w, s, hint, false, null);
  const tv = Math.hypot(tgt.vx, tgt.vy), d = Math.hypot(tgt.x - s.x, tgt.y - s.y);
  const lead = clamp(d / Math.max(120, topSpeed(s) - tv * 0.5), 0.5, 2.5);
  const ax = tgt.x + tgt.vx * lead, ay = tgt.y + tgt.vy * lead, ad = Math.hypot(ax - s.x, ay - s.y);
  const u = steer(s, ax, ay, lookOf(s));
  if (ad < 260) fly(s, tgt.vx + u.x * ad * 0.8, tgt.vy + u.y * ad * 0.8, out, false);
  else fly(s, u.x * topSpeed(s) * 1.3, u.y * topSpeed(s) * 1.3, out, true);
}

// 3D mode: get the wanted part of a ship into the gunner's sight, and keep it there. From a side where the hull hides it
// the helm goes round the way it is already on, to the nearest side it shows from (engines: astern); where it shows, a
// ship that sits still is fought as usual and a runner is followed. Shots at a mark that cannot find the part are saved.
const EYE = { x: 0, y: 0, z: 0 }, PT = { x: 0, y: 0, z: 0 };
const ROUND = { engine: 2.5, reactor: 1.6, helm: 0.6 }; // the bearing from its nose that shows a part best on every hull
function showPart(w, s, mb, o, part, runner, hint, out, dt) {
  eyeOf(s, 'gun', EYE);
  const seen = partPoint(o, part, EYE.x, EYE.y, EYE.z, PT);
  if (!seen && o.capture) out.weapons.fire = false;
  mb.partT = seen ? mb.partT + dt : 0;
  if (seen && !runner && mb.partT > 0.5) return;
  const at = angDiff(o.a, Math.atan2(s.y - o.y, s.x - o.x)), want = ROUND[part] ?? 1.3;
  const a = o.a + (at >= 0 ? 1 : -1) * (seen ? clamp(Math.abs(at), want - 0.3, want + 0.3) : want);
  const reach = gunReach(s) || 600, R = Math.min(reach * 0.6, 240) + o.radius, lead = clamp(Math.hypot(o.x - s.x, o.y - s.y) / Math.max(120, topSpeed(s)), 0, 1.5);
  const x = o.x + (o.vx || 0) * lead + Math.cos(a) * R, y = o.y + (o.vy || 0) * lead + Math.sin(a) * R, d = Math.hypot(x - s.x, y - s.y) || 1;
  gather(w, s, hint, false, null);
  ob(o.x, o.y, o.radius + s.radius + 50, 'struct'); // round it, not through it
  const u = steer(s, x, y, lookOf(s)), v = Math.min(topSpeed(s) * 1.3, stopSpeed(d - 30, 20), 40 + d);
  fly(s, (o.vx || 0) + u.x * v, (o.vy || 0) + u.y * v, out, d > 400);
}

// ---------------------------------------------------------------- weapons: mark, part, ceasefire

// mark: before the alarm the gunner points at the nearest sentry in hint.look, which locks and marks it.
function mark(w, bot, s, hint, out) {
  if (!hint.look || !hint.look.length) return false;
  let best = null, bestD = Infinity;
  for (const id of hint.look) {
    const o = w.byId.get(id);
    if (!o || !o.alive) continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d < bestD) { bestD = d; best = o; }
  }
  if (!best) return false;
  const a = Math.atan2(best.y - s.y, best.x - s.x);
  out.weapons.ax = Math.cos(a); out.weapons.ay = Math.sin(a); bot.aim = a;
  return true;
}

// A sleeping flagship or a bystander (team N) between us and the target soaks the shots, and a hit on a bystander
// is trouble: hold fire and slide sideways until the line is clear.
function clearShot(w, s, tgt, hint, out) {
  if (!tgt || !tgt.alive) return;
  const dx = tgt.x - s.x, dy = tgt.y - s.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
  let block = null, bestAlong = Infinity;
  for (const o of w.ships) {
    if (o === s || o === tgt || !o.alive || o.gone) continue;
    if (o.team !== 'N') continue; // our shots pass through friends; only a bystander (or a sleeper) catches them
    const ox = o.x - s.x, oy = o.y - s.y, along = ox * ux + oy * uy;
    if (along <= 0 || along >= d - tgt.radius * 0.5 || along >= bestAlong) continue;
    if (Math.abs(ox * uy - oy * ux) < o.radius + 14) { block = o; bestAlong = along; }
  }
  if (!block) return;
  out.weapons.fire = false; out.weapons.heavy = false;
  if (d - tgt.radius > (gunReach(s) || 600)) return; // out of reach: close in first, the line will change
  // slide off the line on the side we are already on (seen from the blocker)
  const side = ((block.x - s.x) * uy - (block.y - s.y) * ux) >= 0 ? -1 : 1;
  const h = out.helm, a = Math.atan2(uy, ux) + side * (Math.PI / 2);
  h.sx = Math.cos(a); h.sy = Math.sin(a); h.brake = 0;
}

// part: target-part presses only while locked on a mark. ceasefire: never while holding fire, never at a ship in
// hint.spare, and at a mark only while it is still in hint.targets.
function ceasefire(w, hint, out) {
  const g = out.weapons, lock = w.lock && w.lock.alive ? w.lock : null;
  const isMark = !!(lock && hint.marks && hint.marks.includes(lock.id));
  if (g.sub && !isMark) g.sub = false;
  if (hint.holdFire) { g.fire = false; g.heavy = false; }
  if (lock && hint.spare && hint.spare.includes(lock.id)) { g.fire = false; g.heavy = false; }
  if (isMark && !(hint.targets && hint.targets.includes(lock.id))) { g.fire = false; g.heavy = false; }
}

// ---------------------------------------------------------------- quiet: power and speed

// Stealth power (noise = GUNS + ENGINES <= MT.quietNoise): the hint's list first with GUNS and ENGINES capped,
// then ENGINES up to the cap, then SHIELDS and RADAR. Stepped one control a tenth of a second, like the bot's
// own engineer, whose presses this replaces.
let LEFT = 0;
function give(want, sys, n) {
  const add = clamp(Math.min(n, 4) - want[sys], 0, LEFT);
  want[sys] += add; LEFT -= add;
}
function quietPower(mb, s, hint, out, dt) {
  const want = mb.want, quietMax = MT.quietNoise ?? 2;
  want.guns = 0; want.engines = 0; want.shields = 0; want.radar = 0;
  LEFT = s.pips || 6;
  const rb = s.radarBonus || 0;
  if (hint.power) {
    for (const [sys, n] of hint.power) {
      if (!(sys in want)) continue;
      if (sys === 'guns' || sys === 'engines') give(want, sys, Math.min(n, quietMax - (sys === 'guns' ? want.engines : want.guns)));
      else give(want, sys, sys === 'radar' ? n - rb : n);
    }
  }
  give(want, 'engines', quietMax - want.guns);
  give(want, 'shields', 4); give(want, 'radar', 4 - rb);
  stepPower(mb, s, out, dt);
}

// A runner: GUNS 2, ENGINES 3, SHIELDS 1, then SHIELDS and GUNS (a fleeing ship does not shoot back).
function chasePower(mb, s, out, dt) {
  const want = mb.want;
  want.guns = 0; want.engines = 0; want.shields = 0; want.radar = 0;
  LEFT = s.pips || 6;
  give(want, 'guns', 2); give(want, 'engines', 3); give(want, 'shields', 1);
  give(want, 'shields', 3); give(want, 'guns', 4); give(want, 'engines', 4); give(want, 'shields', 4);
  stepPower(mb, s, out, dt);
}

// One control a tenth of a second toward mb.want, replacing the bot engineer's own power presses this step.
function stepPower(mb, s, out, dt) {
  const want = mb.want;
  const e = out.eng;
  e.up = false; e.down = false; e.left = false; e.right = false; e.push = null;
  mb.pwrT -= dt;
  if (mb.pwrT > 0 || stationOff(s, 'reactor')) return;
  const p = s.power;
  // take first (so a push never borrows from GUNS or ENGINES into noise), then push
  for (const sys of POWER_SYS) {
    if (p[sys] <= want[sys]) continue;
    const row = s.eng && ROWS.includes(s.eng.row) ? s.eng.row : 'guns';
    if (row === sys) e.left = true;
    else if ((ROWS.indexOf(sys) - ROWS.indexOf(row) + ROWS.length) % ROWS.length <= ROWS.length >> 1) e.down = true;
    else e.up = true;
    mb.pwrT = 0.1;
    return;
  }
  for (const sys of POWER_SYS) {
    if (p[sys] >= want[sys] || p[sys] >= 4) continue;
    if (powerDonor(s, sys) === 'spare') { e.push = sys; mb.pwrT = 0.1; return; }
  }
}

// Sneaking speed: slow enough to steer round a ring that is closing in, quicker in open space.
function quietSpeed(w, s, hint) {
  let near = Infinity;
  if (hint.avoid) for (const a of hint.avoid) if (a.kind === 'sensor') near = Math.min(near, Math.hypot(a.x - s.x, a.y - s.y) - a.r);
  return near < 250 ? 140 : near < 700 ? 190 : 260;
}
