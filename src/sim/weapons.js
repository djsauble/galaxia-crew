// Weapons: v1 weapon slots (bolts, beams, missiles, ram, decoys), shots and missiles in flight.
// Phase 1 replaces the slots with the main-gun line (10 4.1 to 4.7).
import { clamp, angDiff, localToWorld } from './util.js';
import { FACTIONS, WEAPONS, TUNE } from './data.js';
import { hostile, gunsDmgMul } from './core.js';
import { damageShip } from './damage.js';

// v1: every slot runs each tick (cooldowns tick down; a slot fires while it is wanted).
export function fireGun(w, s, dt) {
  for (let i = 0; i < s.slots.length; i++) fireSlot(w, s, i, dt);
}

// Range and projectile speed of the selected weapon (AI windows, bot distance, aim line, lead aim).
export function gunReach(s) {
  const wd = WEAPONS[s.slots[s.ctl.slot]?.weapon];
  return wd ? wd.range || 0 : 0;
}
export function gunLeadSpeed(s) {
  const wd = WEAPONS[s.slots[s.ctl.slot]?.weapon];
  return wd && wd.kind === 'bolt' ? (s.isPlayer ? wd.speed : wd.speed * 0.72) : Infinity;
}

// Next beam record. v1 beams are a plain list cleared each tick, so w.beams.n always equals its length and
// readers may loop either way; phase 1 turns it into the reused pool of 10 0.2 (loop i < w.beams.n).
export function beamRec(w) {
  const b = {};
  w.beams.push(b);
  w.beams.n = w.beams.length;
  return b;
}

const MUZZLE = { x: 0, y: 0 };

function fireSlot(w, s, i, dt) {
  const slot = s.slots[i];
  if (slot.cd > 0) slot.cd -= dt;
  const wd = WEAPONS[slot.weapon];
  if (!wd || !slot.want) return;
  const st = s.stations[3 + i];
  if (st.offline) return;
  const player = s.isPlayer;
  const dmgMul = player ? gunsDmgMul(s) : TUNE.aiDmgMul * s.dmgMul;
  const m = localToWorld(s, st.lx, st.ly, MUZZLE);
  const aim = slot.aim ?? s.ctl.aim;
  const sub = slot.sub ?? s.ctl.sub;
  const src = { srcTeam: s.team, fromPlayer: player };

  if (wd.kind === 'bolt') {
    if (slot.cd > 0) return;
    if (player) { if (s.energy < wd.energy) return; s.energy -= wd.energy; }
    slot.cd = 1 / wd.rate;
    const speed = player ? wd.speed : wd.speed * 0.72;
    const spread = s.hull.triple ? [-0.085, 0, 0.085] : [0];
    const dmg = wd.dmg * dmgMul * (s.hull.triple ? 0.5 : 1);
    for (const off of spread) {
      const a = aim + off;
      w.shots.push({
        x: m.x, y: m.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life: wd.range / speed,
        dmg, wd, team: s.team, sub, src, color: player ? wd.color : FACTIONS[s.faction].color,
      });
    }
    w.events.push({ type: 'shot', wid: wd.id, x: m.x, y: m.y, player });
  } else if (wd.kind === 'beam') {
    if (player) {
      const cost = wd.energy * dt;
      if (s.energy < cost || (s.energy < 6 && !slot.beamOn)) { slot.beamOn = false; return; }
      s.energy -= cost;
    }
    slot.beamOn = true;
    const dx = Math.cos(aim), dy = Math.sin(aim);
    let best = wd.range, hit = null;
    for (const o of w.ships) {
      if (!o.alive || o === s) continue;
      if (!(hostile(s.team, o.team) || (player && o.team === 'N'))) continue;
      const t = rayCircle(m.x, m.y, dx, dy, o.x, o.y, o.radius);
      if (t != null && t < best) { best = t; hit = o; }
    }
    for (const b of w.bodies) {
      const t = rayCircle(m.x, m.y, dx, dy, b.x, b.y, b.radius);
      if (t != null && t < best) { best = t; hit = null; }
    }
    const ex = m.x + dx * best, ey = m.y + dy * best;
    const bm = beamRec(w);
    bm.x1 = m.x; bm.y1 = m.y; bm.x2 = ex; bm.y2 = ey; bm.color = wd.color; bm.wid = wd.id; bm.player = player; bm.hit = !!hit;
    if (hit) {
      const done = damageShip(w, hit, wd.dps * dmgMul * dt, wd.type, { ...src, why: wd.id, x: ex, y: ey, vsShield: wd.vsShield, vsHull: wd.vsHull, stationMul: wd.stationMul, sub });
      if (wd.leech && done > 0 && s.hp < s.maxHp) s.hp = Math.min(s.maxHp, s.hp + done * wd.leech);
    }
  } else if (wd.kind === 'missile') {
    if (slot.cd > 0) return;
    if (player) {
      if (s.ammo.missile <= 0 || s.energy < wd.energy) { noAmmo(w, s, slot, 'missile'); return; }
      s.ammo.missile--; s.energy -= wd.energy;
    }
    slot.cd = (1 / wd.rate) * (player ? 1 : 3.2);
    w.missiles.push({
      x: m.x, y: m.y, a: aim, speed: 180, vmax: player ? wd.speed : 370, turn: player ? 3.8 : 2.1,
      target: s.ctl.targetId, decoy: null, life: player ? 4.2 : 5.5, dmg: wd.dmg * dmgMul, wd, team: s.team, sub, src, think: 0,
      color: player ? wd.color : FACTIONS[s.faction].color,
    });
    w.events.push({ type: 'shot', wid: 'missile', x: m.x, y: m.y, player });
  } else if (wd.kind === 'ram') {
    if (slot.cd > 0 || !s.hull.ram) return;
    if (player) { if (s.energy < wd.energy) return; s.energy -= wd.energy; }
    slot.cd = wd.cooldown * (player ? 1 : 1.6);
    s.ramT = wd.burst;
    s.ramDmg = wd.dmg * dmgMul;
    w.events.push({ type: 'ramStart', x: s.x, y: s.y, player, ship: s });
  } else if (wd.kind === 'decoy') {
    if (slot.cd > 0) return;
    if (player) {
      if (s.ammo.decoy <= 0) { noAmmo(w, s, slot, 'decoy'); return; }
      s.ammo.decoy--;
    }
    slot.cd = wd.cooldown;
    w.decoys.push({ id: w.nextId++, x: s.x, y: s.y, vx: s.vx * 0.3 - Math.cos(s.a) * 60, vy: s.vy * 0.3 - Math.sin(s.a) * 60, life: wd.life, team: s.team });
    w.events.push({ type: 'shot', wid: 'decoy', x: s.x, y: s.y, player });
  }
}

function noAmmo(w, s, slot, kind) {
  slot.cd = 0.6;
  w.events.push({ type: 'noammo', kind, player: s.isPlayer });
}

// Distance along a ray to a circle, or null.
export function rayCircle(ox, oy, dx, dy, cx, cy, r) {
  const fx = cx - ox, fy = cy - oy;
  const t = fx * dx + fy * dy;
  if (t < -r) return null;
  const px = fx - dx * t, py = fy - dy * t;
  const d2 = px * px + py * py;
  if (d2 > r * r) return null;
  const th = t - Math.sqrt(r * r - d2);
  return th < 0 ? 0 : th;
}

export function updateShots(w, dt) {
  const shots = w.shots;
  for (let i = shots.length - 1; i >= 0; i--) {
    const b = shots[i];
    const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt;
    const len = Math.hypot(b.vx, b.vy) * dt;
    const dx = b.vx * dt / len, dy = b.vy * dt / len;
    let dead = (b.life -= dt) <= 0;
    if (!dead) {
      for (const o of w.ships) {
        if (!o.alive) continue;
        if (!(hostile(b.team, o.team) || (b.src.fromPlayer && o.team === 'N'))) continue;
        const t = rayCircle(b.x, b.y, dx, dy, o.x, o.y, o.radius * 0.9);
        if (t != null && t <= len) {
          damageShip(w, o, b.dmg, b.wd.type, { ...b.src, why: b.wd.id, x: b.x + dx * t, y: b.y + dy * t, vsShield: b.wd.vsShield, vsHull: b.wd.vsHull, stationMul: b.wd.stationMul, sub: b.sub });
          dead = true; break;
        }
      }
    }
    if (!dead) {
      // bolts can shoot down hostile missiles
      for (let j = w.missiles.length - 1; j >= 0; j--) {
        const m = w.missiles[j];
        if (!hostile(b.team, m.team)) continue;
        if (Math.abs(m.x - nx) < 22 && Math.abs(m.y - ny) < 22) {
          w.events.push({ type: 'boom', x: m.x, y: m.y, size: 10, small: true });
          w.missiles.splice(j, 1); dead = true; break;
        }
      }
    }
    if (!dead) {
      for (const body of w.bodies) {
        if (Math.abs(body.x - nx) < body.radius && Math.hypot(body.x - nx, body.y - ny) < body.radius) { dead = true; w.events.push({ type: 'spark', x: nx, y: ny }); break; }
      }
    }
    if (dead) { shots[i] = shots[shots.length - 1]; shots.pop(); } else { b.x = nx; b.y = ny; }
  }
}

// v1 homing missiles (w.missiles). Phase 2 replaces them with the heavies' rockets.
export function updateMissiles(w, dt) {
  for (let i = w.missiles.length - 1; i >= 0; i--) {
    const m = w.missiles[i];
    m.life -= dt; m.think -= dt;
    if (m.think <= 0) {
      m.think = 0.3;
      if (!m.decoy) {
        for (const d of w.decoys) {
          if (hostile(d.team, m.team) && Math.hypot(d.x - m.x, d.y - m.y) < 650 && w.rng.chance(0.55)) { m.decoy = d.id; break; }
        }
      }
      const cur = w.ships.find((o) => o.id === m.target && o.alive);
      if (!cur && !m.decoy) {
        // re-acquire the nearest hostile ahead
        let best = 900;
        for (const o of w.ships) {
          if (!o.alive || !hostile(m.team, o.team)) continue;
          const d = Math.hypot(o.x - m.x, o.y - m.y);
          if (d < best) { best = d; m.target = o.id; }
        }
      }
    }
    let tx = null, ty = null, tr = 0, tship = null, tdec = null;
    if (m.decoy) {
      tdec = w.decoys.find((d) => d.id === m.decoy);
      if (tdec) { tx = tdec.x; ty = tdec.y; tr = 10; } else m.decoy = null;
    }
    if (tx == null) {
      tship = w.ships.find((o) => o.id === m.target && o.alive);
      if (tship) { tx = tship.x; ty = tship.y; tr = tship.radius; }
    }
    if (tx != null) {
      const d = angDiff(m.a, Math.atan2(ty - m.y, tx - m.x));
      m.a += clamp(d, -m.turn * dt, m.turn * dt);
    }
    m.speed = Math.min(m.vmax, m.speed + 520 * dt);
    m.x += Math.cos(m.a) * m.speed * dt; m.y += Math.sin(m.a) * m.speed * dt;
    let boom = m.life <= 0;
    if (tx != null && Math.hypot(tx - m.x, ty - m.y) < tr + 14) boom = true;
    if (!boom) {
      for (const o of w.ships) {
        if (o.alive && (hostile(m.team, o.team) || (m.src.fromPlayer && o.team === 'N')) && Math.hypot(o.x - m.x, o.y - m.y) < o.radius + 10) { boom = true; break; }
      }
    }
    if (!boom) for (const b of w.bodies) if (Math.hypot(b.x - m.x, b.y - m.y) < b.radius) { boom = true; break; }
    if (boom) {
      w.events.push({ type: 'boom', x: m.x, y: m.y, size: 26, missile: true });
      for (const o of w.ships) {
        if (!o.alive || !(hostile(m.team, o.team) || (m.src.fromPlayer && o.team === 'N'))) continue;
        const d = Math.hypot(o.x - m.x, o.y - m.y) - o.radius;
        if (d < m.wd.splash) {
          const k = d < 16 ? 1 : 0.45;
          damageShip(w, o, m.dmg * k, 'K', { ...m.src, why: 'missile', x: m.x, y: m.y, stationMul: m.wd.stationMul, sub: m.sub });
        }
      }
      if (tdec && Math.hypot(tdec.x - m.x, tdec.y - m.y) < 40) tdec.life = 0;
      w.missiles.splice(i, 1);
    }
  }
}

// v2 bubbles (10 4.3) arrive in phase 1.
export function updateBubbles() {}
