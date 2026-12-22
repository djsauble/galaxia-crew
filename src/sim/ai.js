// Enemy and NPC AI: target choice, flying styles and gun bursts. It only writes ship controls.
import { clamp, angDiff } from './util.js';
import { WEAPONS } from './data.js';
import { emit, hostile } from './core.js';

function pickTarget(w, s) {
  const ai = s.ai;
  ai.decoy = null;
  if (s.team === 'N') { ai.target = null; return; }
  let best = 2600, tgt = null;
  for (const o of w.ships) {
    if (!o.alive || !hostile(s.team, o.team)) continue;
    let d = Math.hypot(o.x - s.x, o.y - s.y);
    if (o.isPlayer) d *= 0.85;
    if (o.type === 'freighter') d *= 1.3;
    if (d < best) { best = d; tgt = o; }
  }
  ai.target = tgt ? tgt.id : null;
  for (const d of w.decoys) {
    if (hostile(s.team, d.team) && Math.hypot(d.x - s.x, d.y - s.y) < 900 && (ai.decoyHooked === d.id || w.rng.chance(0.35))) {
      ai.decoy = d; ai.decoyHooked = d.id; break;
    }
  }
}

export function updateAI(w, s, dt) {
  const ai = s.ai, ctl = s.ctl;
  ai.think -= dt;
  if (ai.think <= 0) { ai.think = 0.4 + w.rng() * 0.2; pickTarget(w, s); }
  for (const sl of s.slots) sl.want = false;
  let tgt = ai.decoy && ai.decoy.life > 0 ? ai.decoy : w.ships.find((o) => o.id === ai.target && o.alive);
  if (ai.mode === 'leave') tgt = null;

  let heading = s.a, thrust = 0.5;
  if (!tgt) {
    if (ai.mode === 'leave') {
      const p = w.player;
      heading = p ? Math.atan2(s.y - p.y, s.x - p.x) : s.a;
      thrust = 1;
      ai.leaveT += dt;
      if (!p || ai.leaveT > 14 || Math.hypot(s.x - p.x, s.y - p.y) > 3200) s.gone = true;
    } else if (ai.mode === 'haul' && ai.dest) {
      const dp = typeof ai.dest === 'function' ? ai.dest() : ai.dest;
      heading = Math.atan2(dp.y - s.y, dp.x - s.x);
      thrust = Math.hypot(dp.x - s.x, dp.y - s.y) > 150 ? 1 : 0;
    } else if (ai.mode === 'follow' && w.player) {
      const p = w.player;
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      heading = Math.atan2(p.y - s.y, p.x - s.x) + (d < 260 ? ai.dir * 1.4 : 0);
      thrust = d > 220 ? 1 : 0.2;
    } else {
      // patrol: circle home
      const h = ai.home ? (typeof ai.home === 'function' ? ai.home() : ai.home) : { x: s.x, y: s.y };
      const dx = s.x - h.x, dy = s.y - h.y;
      const d = Math.hypot(dx, dy) || 1;
      heading = Math.atan2(dy, dx) + ai.dir * (Math.PI / 2 + clamp((d - ai.homeR) / ai.homeR, -0.8, 0.8));
      thrust = 0.35;
    }
  } else {
    const dx = tgt.x - s.x, dy = tgt.y - s.y;
    const d = Math.hypot(dx, dy) || 1;
    const to = Math.atan2(dy, dx);
    const R = ai.range;
    if (ai.style === 'charge') {
      if (ai.breakT > 0) {
        ai.breakT -= dt; heading = to + Math.PI + ai.dir * 0.5; thrust = 1;
      } else {
        heading = to; thrust = 1;
        const ri = s.slots.findIndex((sl) => sl.weapon === 'ram');
        if (ri >= 0 && d < 430 && Math.abs(angDiff(s.a, to)) < 0.25) s.slots[ri].want = true;
        if (d < s.radius + tgt.radius + 30) ai.breakT = 2.2;
      }
    } else if (ai.style === 'haul') {
      // freighters keep lumbering around their route and let the escorts fight
      const h = ai.home ? (typeof ai.home === 'function' ? ai.home() : ai.home) : { x: s.x, y: s.y };
      const hx = s.x - h.x, hy = s.y - h.y, hd = Math.hypot(hx, hy) || 1;
      heading = Math.atan2(hy, hx) + ai.dir * (Math.PI / 2 + clamp((hd - ai.homeR) / ai.homeR, -0.8, 0.8));
      thrust = 1;
    } else {
      // strafe / broadside: close to range, then circle
      const k = clamp((d - R) / R, -1, 1);
      heading = to + ai.dir * (Math.PI / 2) * (1 - Math.max(0, k)) + (k < 0 ? ai.dir * 0.5 * -k : 0);
      thrust = ai.style === 'broadside' ? (d > R * 1.3 ? 1 : 0.55) : 1;
      if (w.rng.chance(dt * 0.12)) ai.dir = -ai.dir;
    }
    // weapons
    ai.burstT -= dt;
    if (ai.burstT <= 0) {
      ai.firing = !ai.firing;
      ai.burstT = (ai.firing ? ai.burst[0] : ai.burst[1]) * w.rng.range(0.8, 1.25);
      ai.aimErr = w.rng.range(-1, 1) * ai.err;
      ai.sub = w.rng.chance(0.3) ? w.rng.pick(['helm', 'engine', 'reactor', 'weapon']) : null;
    }
    const tvx = tgt.vx || 0, tvy = tgt.vy || 0;
    for (const sl of s.slots) {
      const wd = WEAPONS[sl.weapon];
      if (!wd || wd.kind === 'ram' || wd.kind === 'decoy') continue;
      sl.sub = ai.sub;
      if (wd.kind === 'bolt') {
        const tt = d / (wd.speed * 0.72);
        sl.aim = Math.atan2(dy + tvy * tt, dx + tvx * tt) + ai.aimErr;
        sl.want = ai.firing && d < wd.range * 0.85;
      } else if (wd.kind === 'beam') {
        sl.aim = to + ai.aimErr * 0.8;
        sl.want = ai.firing && d < wd.range;
      } else if (wd.kind === 'missile') {
        sl.aim = s.a;
        sl.want = ai.firing && d < 1300 && d > 250 && !ai.decoy;
      }
    }
    ctl.targetId = tgt.id || null;
  }
  // steer away from the sun and planets
  for (const b of w.bodies) {
    const dx = s.x - b.x, dy = s.y - b.y;
    const d = Math.hypot(dx, dy);
    const safe = b.radius + (b.kind === 'sun' ? 520 : 160) + s.radius;
    if (d < safe) { heading = Math.atan2(dy, dx) + ai.dir * 0.7; thrust = 1; }
  }
  ctl.heading = heading; ctl.thrust = thrust;
}

// ---------------------------------------------------------------- v2 contract (20 §5), filled in phases 1 and 2

export function setMode(w, s, mode) { s.ai.mode = mode; }

export function startTelegraph(w, s, kind, dur) {
  s.tele = { kind, t: 0, dur, x: s.x, y: s.y, a: s.a };
  emit(w, { type: 'telegraph', ship: s, kind, dur, x: s.x, y: s.y, a: s.a });
}

export function tokenFree() { return true; }
export function takeToken() {}
export function releaseToken() {}
export function initFlagship() {}
