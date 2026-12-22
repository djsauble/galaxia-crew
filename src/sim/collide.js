// Contacts (10 §6): ship against ship (the ram first, then the plain collision), ship against bodies (crash, sun
// heat, world edge, rocks), and the AI push-out. Bonk damage is the 90 11.1 skip: a flung ship just bounces.
import { clamp, angDiff, localToWorld } from './util.js';
import { SUN, WORLD_R, TUNE } from './data.js';
import { TECH, techMk, COMBAT_LINES } from './techdata.js';
import { emit, say, hostile, canAffect, heft, K, bodyVel } from './core.js';
import { damageShip, applyStatus } from './damage.js';

const BUMP_CD = 0.5; // s between two damaging bumps of the same ship (updateShip counts bumpCd down)
const RESTITUTION = 1.5; // ship against ship and ship against structure (v1 impulse factor)
const BOUNCE = 1.45; // ship against a body; Springy Thrusters raise it through pass.bounce
const SAID = new WeakSet(); // neutrals that already told the crew to watch it

// Ram numbers: the crew's ship by its mark, everyone else Mk I with the ai numbers on top (10 §7).
let RAM_AI = null;
function ramNum(s) {
  if (!s.isPlayer) return RAM_AI || (RAM_AI = Object.freeze({ ...techMk('ram', 1), ...TECH.ram.ai }));
  const d = s.tech?.drive;
  return techMk('ram', d?.id === 'ram' ? d.mk : 1); // precomputed and frozen by techdata
}

// Dwarven Plate Mk III braced: the other ship takes this many times its share and the braced ship none (Spiked).
function spiked(s) {
  const d = s.tech?.defense;
  if (!(s.braceT > 0) || !s.isPlayer || d?.id !== 'plate') return 1;
  return techMk('plate', d.mk).spiked || 1;
}

// ---------------------------------------------------------------- ship against ship

const O = { x: 0, y: 0, vsShield: 1, vsHull: 1, pierce: 0, noShield: false, stationMul: 1, sub: null, src: null, srcTeam: null, fromPlayer: false, why: 'collision' };
function opts(x, y, src, stationMul, pierce, sub, why) {
  O.x = x; O.y = y; O.src = src; O.srcTeam = src.team; O.fromPlayer = !!src.isPlayer;
  O.stationMul = stationMul; O.pierce = pierce; O.sub = sub; O.why = why;
  return O;
}

export function collideShips(w, dt) {
  const ships = w.ships, n = ships.length;
  for (let i = 0; i < n; i++) {
    const a = ships[i];
    for (let j = i + 1; j < n && a.alive && !a.gone; j++) {
      const b = ships[j];
      if (!b.alive || b.gone || (a.immovable && b.immovable)) continue;
      const rr = 0.85 * (a.radius + b.radius);
      const dx = b.x - a.x, dy = b.y - a.y;
      if (dx > rr || dx < -rr || dy > rr || dy < -rr) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr) continue;
      let d = Math.sqrt(d2), nx = 1, ny = 0; // unit vector a -> b; ships stacked exactly part along x
      if (d > 1e-6) { nx = dx / d; ny = dy / d; } else d = 0;
      if (a.ramT > 0 && ram(w, a, b, nx, ny, d, rr)) continue;
      if (b.ramT > 0 && ram(w, b, a, -nx, -ny, d, rr)) continue;
      bump(w, a, b, nx, ny, d, rr);
    }
  }
}

// Moves the pair apart along n (a -> b): a structure never moves; otherwise the split is by mass (radius²).
function separate(a, b, nx, ny, over) {
  if (a.immovable) { b.x += nx * over; b.y += ny * over; return; }
  if (b.immovable) { a.x -= nx * over; a.y -= ny * over; return; }
  const ma = a.radius * a.radius, mb = b.radius * b.radius, k = over / (ma + mb);
  a.x -= nx * k * mb; a.y -= ny * k * mb;
  b.x += nx * k * ma; b.y += ny * k * ma;
}

// Reflects the movable ship m off the structure st (n points from st to m); returns the closing speed.
function reflect(m, st, nx, ny) {
  const vn = (m.vx - (st.vx || 0)) * nx + (m.vy - (st.vy || 0)) * ny;
  if (vn < 0) { m.vx -= RESTITUTION * vn * nx; m.vy -= RESTITUTION * vn * ny; }
  return Math.max(0, -vn);
}

// The plain collision (10 6.1): a mishap that hurts both hostile ships by closing speed and relative size.
function bump(w, a, b, nx, ny, d, rr) {
  const ra = a.radius / (a.radius + b.radius), x = a.x + nx * d * ra, y = a.y + ny * d * ra; // contact point
  let rel;
  separate(a, b, nx, ny, rr - d);
  if (a.immovable) rel = reflect(b, a, nx, ny);
  else if (b.immovable) rel = reflect(a, b, -nx, -ny);
  else {
    rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (rel > 0) {
      const ma = a.radius * a.radius, mb = b.radius * b.radius, imp = (RESTITUTION * rel) / (1 / ma + 1 / mb);
      a.vx -= (imp / ma) * nx; a.vy -= (imp / ma) * ny;
      b.vx += (imp / mb) * nx; b.vy += (imp / mb) * ny;
    }
    rel = Math.max(0, rel);
  }
  if (rel <= TUNE.collideMinRel || a.bumpCd > 0 || b.bumpCd > 0) return;
  const foes = hostile(a.team, b.team);
  const neutral = !foes && ((a.isPlayer && b.team === 'N') || (b.isPlayer && a.team === 'N'));
  if (!foes && !neutral) return; // allies and bystanders: a bounce and nothing else
  a.bumpCd = b.bumpCd = BUMP_CD;
  const E = Math.min(TUNE.collideCap, TUNE.collideK * (rel - TUNE.collideMinRel));
  let dA, dB;
  if (a.immovable || b.immovable) { dA = E * (a.immovable ? 0.25 : 1.75); dB = E * (b.immovable ? 0.25 : 1.75); }
  else {
    const ma = a.radius * a.radius, mb = b.radius * b.radius;
    dA = E * clamp((2 * mb) / (ma + mb), 0.25, 1.75);
    dB = E * clamp((2 * ma) / (ma + mb), 0.25, 1.75);
  }
  if (neutral) { if (a.isPlayer) dB = 0; else dA = 0; } // only the crew pays for bumping a bystander
  const boing = !!(a.pass?.harmlessBumps || b.pass?.harmlessBumps);
  if (boing || a.ramT > 0 || b.ramT > 0) dA = dB = 0; // Springy, or a side-swipe during a charge
  if (a.ramWinT > 0) dA = 0; // the rammer's window after a hit
  if (b.ramWinT > 0) dB = 0;
  const sa = spiked(a), sb = spiked(b);
  if (sa > 1) { dB *= sa; dA = 0; }
  if (sb > 1) { dA *= sb; dB = 0; }
  if (dA > 0) damageShip(w, a, dA, opts(x, y, b, 0.5, 0, null, 'collision'));
  if (dB > 0) damageShip(w, b, dB, opts(x, y, a, 0.5, 0, null, 'collision'));
  O.src = null;
  emit(w, { type: 'collision', a, b, x, y, dmgA: dA, dmgB: dB, rel, player: !!(a.isPlayer || b.isPlayer), boing });
  if (neutral) {
    const nb = a.isPlayer ? b : a;
    const L = COMBAT_LINES.neutralBump;
    if (L && !SAID.has(nb)) { SAID.add(nb); say(w, L.text.replace('{name}', nb.name), L.tone, L.role, L.verb); }
  }
}

// RAMMING SPEED connecting (10 6.2): r touches v inside its front cone. Returns false for a side-swipe or a ship r
// cannot affect, which then bumps (harmlessly, while the charge lasts) and lets the charge carry on.
const ST = { x: 0, y: 0 };
function ram(w, r, v, nx, ny, d, rr) {
  if (!canAffect(r.team, !!r.isPlayer, v)) return false;
  const n = ramNum(r);
  if (Math.abs(angDiff(r.a, Math.atan2(ny, nx))) >= n.cone) return false;
  const rel = Math.max(0, (r.vx - v.vx) * nx + (r.vy - v.vy) * ny);
  const k = r.isPlayer ? n.dmgMul : TUNE.aiRamMul * (r.ramMul ?? 1); // speed is the ram's scale: no GUNS, no dmgMul
  const dmg = (n.base + n.perSpeed * Math.min(rel, n.relCap)) * K(r) * k;
  const f = r.radius / (r.radius + v.radius), x = r.x + nx * d * f, y = r.y + ny * d * f;
  separate(r, v, nx, ny, rr - d);
  // the victim's station nearest the contact point takes the wear
  let sub = null, best = Infinity;
  for (const st of v.stations) {
    const p = localToWorld(v, st.lx, st.ly, ST), dd = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (dd < best) { best = dd; sub = st.id; }
  }
  const hull = damageShip(w, v, dmg, opts(x, y, r, n.stationMul, n.pierce, sub, 'ram'));
  O.src = null;
  const dealt = hull + (w.dmg?.shield || 0);
  if (v.alive && !v.immovable && !(v.braceT > 0)) {
    const kn = clamp((n.knockBase * heft(r)) / heft(v), n.knockMin, n.knockMax);
    v.vx += Math.cos(r.a) * kn; v.vy += Math.sin(r.a) * kn;
    v.flungT = n.flung; v.flungBy = r.id;
    emit(w, { type: 'fling', ship: v, by: r, player: !!v.isPlayer });
  }
  if (v.alive) applyStatus(w, v, 'stun', n.stun, STUN_O(r)); // flagships x 0.4 and the crew's cap are applyStatus'
  r.vx *= n.keep; r.vy *= n.keep;
  if (v.immovable) reflect(r, v, -nx, -ny); // bounce clear of a structure
  r.ramT = 0; r.ramWinT = n.window;
  r.bumpCd = Math.max(r.bumpCd || 0, BUMP_CD); v.bumpCd = Math.max(v.bumpCd || 0, BUMP_CD);
  if (!v.alive && n.bullRush && r.maneuver) r.maneuver.charge = Math.max(r.maneuver.charge, r.maneuver.cooldown); // Bull Rush
  if (r.maneuver) r.maneuver.activeT = 0;
  if (r.isPlayer) w.counters.rams++;
  emit(w, { type: 'ram', rammer: r, victim: v, x, y, dmg: dealt, rel, byPlayer: !!r.isPlayer, player: !!(r.isPlayer || v.isPlayer) });
  emit(w, { type: 'maneuverEnd', ship: r, id: 'ramspeed', player: !!r.isPlayer, hit: true });
  return true;
}

const SO = { src: null, dps: 0, wild: false, raw: false };
const STUN_O = (r) => { SO.src = r; return SO; };

// ---------------------------------------------------------------- ship against bodies

// Movable ships: the crew's always, AI ships only while flung. Sun heat, the world edge's push and crash damage
// are the crew's alone (AI sun heat is the 90 11.1 skip).
const HEAT = { x: 0, y: 0, vsShield: 1, vsHull: 1, pierce: 0, noShield: false, stationMul: 1, sub: null, src: null, srcTeam: null, fromPlayer: false, why: 'sun', tick: true };
export function collideBodies(w, s, dt) {
  if (s.immovable || !s.alive) return;
  const ds = Math.hypot(s.x, s.y);
  if (s.isPlayer) {
    s.sunWarn = ds < SUN.heatR;
    if (s.sunWarn) {
      const k = clamp(1 - (ds - SUN.radius) / (SUN.heatR - SUN.radius), 0, 1);
      damageShip(w, s, (8 + 40 * k) * dt, HEAT); // impact at the sun picks the arc facing it
      if (!s.alive) return;
    }
    s.edgeWarn = ds > WORLD_R;
  }
  if (ds > WORLD_R) {
    const k = (ds - WORLD_R) * 0.5 + 80;
    s.vx -= (s.x / ds) * k * dt; s.vy -= (s.y / ds) * k * dt;
  }
  for (const b of w.bodies) {
    if (b.orbitR) bodyVel(b, w.t, BV); else BV.x = BV.y = 0;
    if (!touch(w, s, b.x, b.y, b.radius, BV.x, BV.y)) return;
  }
  for (const b of w.asteroids) {
    bodyVel(b, w.t, BV);
    if (!touch(w, s, b.x, b.y, b.radius, BV.x, BV.y)) return;
  }
  for (const p of w.props) { // mission rocks behave like the belt rock they look like; their drift is the reference
    if (p.kind === 'rock' && !touch(w, s, p.x, p.y, p.r, p.vx || 0, p.vy || 0)) return;
  }
}

// One body contact: push out, bounce, and for the crew a crash above 110 u/s. Returns false if the ship died.
const BV = { x: 0, y: 0 };
const CRASH = { x: 0, y: 0, vsShield: 1, vsHull: 1, pierce: 0, noShield: false, stationMul: 1, sub: null, src: null, srcTeam: null, fromPlayer: false, why: 'crash' };
function touch(w, s, bx, by, br, bvx, bvy) {
  const dx = s.x - bx, dy = s.y - by, rr = br + s.radius * 0.8;
  if (dx > rr || dx < -rr || dy > rr || dy < -rr) return true;
  const d = Math.hypot(dx, dy);
  if (d >= rr || d < 0.001) return true;
  const nx = dx / d, ny = dy / d;
  const vn = (s.vx - bvx) * nx + (s.vy - bvy) * ny;
  s.x = bx + nx * rr; s.y = by + ny * rr;
  if (vn >= 0) return true;
  const e = s.pass?.bounce || BOUNCE;
  s.vx -= e * vn * nx; s.vy -= e * vn * ny;
  const imp = -vn;
  if (!s.isPlayer || imp <= 30) return true;
  const x = s.x - nx * s.radius, y = s.y - ny * s.radius, hard = imp > 110;
  const boing = !!s.pass?.harmlessBumps; // Springy: crashes are free (sun heat still hurts)
  const dmg = hard && !boing ? Math.min(TUNE.crashCap, (imp - 110) * 0.1) : 0;
  emit(w, { type: 'crash', ship: s, x, y, dmg, hard, player: true, boing });
  if (dmg > 0) { CRASH.x = x; CRASH.y = y; damageShip(w, s, dmg, CRASH); }
  return s.alive;
}

// AI ships fly arcade-style and are simply pushed out of planets and the sun (v1). Structures never move.
export function pushOutOfBodies(w, s) {
  if (s.immovable) return;
  for (const b of w.bodies) {
    const dx = s.x - b.x, dy = s.y - b.y, rr = b.radius + s.radius;
    if (dx > rr || dx < -rr || dy > rr || dy < -rr) continue;
    const d = Math.hypot(dx, dy);
    if (d < rr && d > 0.001) { s.x = b.x + (dx / d) * rr; s.y = b.y + (dy / d) * rr; }
  }
}
