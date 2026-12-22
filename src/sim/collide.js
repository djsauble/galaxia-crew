// Contacts: ship against ship (ram, bump), ship against bodies (sun heat, world edge, crashes), AI push-out.
import { clamp } from './util.js';
import { SUN, WORLD_R } from './data.js';
import { hostile, bodyVel } from './core.js';
import { damageShip } from './damage.js';

export function collideShips(w, dt) {
  const ships = w.ships;
  for (let i = 0; i < ships.length; i++) {
    const a = ships[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < ships.length; j++) {
      const b = ships[j];
      if (!b.alive) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const rr = (a.radius + b.radius) * 0.85;
      if (Math.abs(dx) > rr || Math.abs(dy) > rr) continue;
      const d = Math.hypot(dx, dy);
      if (d >= rr || d < 0.001) continue;
      const nx = dx / d, ny = dy / d;
      const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny; // closing speed
      const ma = a.radius * a.radius, mb = b.radius * b.radius;
      const push = (rr - d);
      a.x -= nx * push * (mb / (ma + mb)); a.y -= ny * push * (mb / (ma + mb));
      b.x += nx * push * (ma / (ma + mb)); b.y += ny * push * (ma / (ma + mb));
      if (rel > 0) {
        const imp = (1.5 * rel) / (1 / ma + 1 / mb);
        a.vx -= (imp / ma) * nx; a.vy -= (imp / ma) * ny;
        b.vx += (imp / mb) * nx; b.vy += (imp / mb) * ny;
      }
      const foes = hostile(a.team, b.team) || ((a.isPlayer || b.isPlayer) && (a.team === 'N' || b.team === 'N') && (a.ramT > 0 || b.ramT > 0));
      if (!foes) continue;
      for (const [r, v] of [[a, b], [b, a]]) {
        if (r.ramT > 0) {
          const dmg = (r.ramDmg + clamp(rel, 0, 400) * (r.isPlayer ? 0.06 : 0.03)) * (r.hull.ram ? 1 : 0.6);
          damageShip(w, v, dmg, 'K', { why: 'ram', srcTeam: r.team, fromPlayer: r.isPlayer, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, stationMul: 1.5 });
          damageShip(w, r, 3 + Math.max(0, rel) * 0.01, 'K', { srcTeam: v.team });
          r.ramT = 0;
          w.events.push({ type: 'ram', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, player: r.isPlayer || v.isPlayer });
        }
      }
      if (a.bumpCd <= 0 && b.bumpCd <= 0 && rel > 70) {
        a.bumpCd = b.bumpCd = 0.5;
        const dmg = Math.min(6, (rel - 70) * 0.02);
        damageShip(w, a, dmg, 'K', { why: 'bump', srcTeam: b.team });
        damageShip(w, b, dmg, 'K', { why: 'bump', srcTeam: a.team, fromPlayer: a.isPlayer });
        w.events.push({ type: 'bump', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, player: a.isPlayer || b.isPlayer });
      }
    }
  }
}

// Player ship against the sun's heat, the world edge, planets and asteroids.
export function collideBodies(w, s, dt) {
  // sun heat
  const ds = Math.hypot(s.x, s.y);
  if (ds < SUN.heatR) {
    const k = 1 - (ds - SUN.radius) / (SUN.heatR - SUN.radius);
    damageShip(w, s, (8 + 40 * clamp(k, 0, 1)) * dt, 'E', { why: 'sun', vsShield: 1 });
    s.sunWarn = true;
  } else s.sunWarn = false;
  if (ds > WORLD_R) {
    const k = (ds - WORLD_R) * 0.5 + 80;
    s.vx -= (s.x / ds) * k * dt; s.vy -= (s.y / ds) * k * dt;
    s.edgeWarn = true;
  } else s.edgeWarn = false;
  bodyContacts(w, s, w.bodies);
  bodyContacts(w, s, w.asteroids);
}

const BV = { x: 0, y: 0 };
function bodyContacts(w, s, list) {
  for (const b of list) {
    const dx = s.x - b.x, dy = s.y - b.y;
    const rr = b.radius + s.radius * 0.8;
    if (Math.abs(dx) > rr || Math.abs(dy) > rr) continue;
    const d = Math.hypot(dx, dy);
    if (d >= rr || d < 0.001) continue;
    const nx = dx / d, ny = dy / d;
    if (b.orbitR) bodyVel(b, w.t, BV); else { BV.x = 0; BV.y = 0; }
    const rvx = s.vx - BV.x, rvy = s.vy - BV.y;
    const vn = rvx * nx + rvy * ny;
    s.x = b.x + nx * rr; s.y = b.y + ny * rr;
    if (vn < 0) {
      s.vx -= 1.45 * vn * nx; s.vy -= 1.45 * vn * ny;
      const imp = -vn;
      if (imp > 110) {
        damageShip(w, s, (imp - 110) * 0.1, 'K', { why: 'crash', x: s.x - nx * s.radius, y: s.y - ny * s.radius });
        w.events.push({ type: 'bump', x: s.x, y: s.y, player: true, hard: true });
      } else if (imp > 30) w.events.push({ type: 'bump', x: s.x, y: s.y, player: true });
    }
  }
}

// AI ships fly arcade-style and are simply pushed out of planets and the sun.
export function pushOutOfBodies(w, s) {
  for (const b of w.bodies) {
    const dx = s.x - b.x, dy = s.y - b.y;
    const rr = b.radius + s.radius;
    const d = Math.hypot(dx, dy);
    if (d < rr && d > 0.001) { s.x = b.x + (dx / d) * rr; s.y = b.y + (dy / d) * rr; }
  }
}
