// Mission props in w.props (30 2.2, 90 3.5): pickups, beacons, rocks and zones. No AI, never locked, never touched
// by weapons, blasts, wells or BOING. updateProps runs in stepWorld after the projectiles and kegs (90 4.3).
//
// Position model. A prop with an anchor sits at anchorPos(anchor) + (ox, oy); its own motion moves (ox, oy):
// pickups drift (dvx, dvy) and bounce back at `scatter` from their centre (cx, cy), rocks drift inside `circleR`
// and re-enter on the far side. An orbiting pickup (orbit: { planet, r, ang0 }) circles its planet at the Kepler
// rate instead. vx, vy is always the world velocity (frame plus own drift), so the bot can lead it. A prop made
// with vx, vy but no dvx, dvy takes that as its own drift.
//
// Fields added to the 90 3.5 shape (plain data): born (sim time it appeared), dvx, dvy (own drift), cx, cy (pickup
// drift centre), tx, ty, tossT (a pickup being tossed out to (tx, ty) over tossT seconds), held (a thief had it
// last tick). Who does what with pickups: the collect objective scoops them; the mission upkeep in
// complications.js moves the ones a thief carries, drops them where it dies, removes them when it escapes, and
// times out spilled gold. Here: drift, toss, runaway bales, hidden ones being seen, and a dropped orbiting egg
// staying where it fell.
import { TAU } from './util.js';
import { MT } from './missiondata.js';
import { emit, anchorPos, radarPips, bodyVel } from './core.js';

const AN = { x: 0, y: 0, vx: 0, vy: 0 }; // scratch for anchor positions (no allocation per tick)
const PV = { x: 0, y: 0 };

const BASE = { pickup: { r: MT.pickupR, skin: 'crate' }, beacon: { r: 60, skin: 'buoy' }, rock: { r: 28, skin: null }, zone: { r: 900, skin: 'glitter' } };

// o: any field of 90 3.5 plus the extras above. Returns the prop, already placed (x, y, vx, vy).
export function addProp(w, o) {
  const kind = o.kind || 'pickup', base = BASE[kind] || BASE.pickup;
  const p = {
    id: w.nextId++, kind, x: 0, y: 0, vx: 0, vy: 0, anchor: null, ox: 0, oy: 0,
    missionId: null, stage: null, tag: null, tags: [], skin: base.skin, r: base.r, born: w.t,
    ...o,
  };
  if (!Array.isArray(p.tags)) p.tags = p.tags ? [p.tags] : [];
  else p.tags = p.tags.slice();
  if (p.tag == null && p.tags.length) p.tag = p.tags[0];
  if (p.tag != null && !p.tags.includes(p.tag)) p.tags.unshift(p.tag);
  if (p.dvx == null && p.dvy == null) { p.dvx = o.vx || 0; p.dvy = o.vy || 0; }
  p.dvx = p.dvx || 0; p.dvy = p.dvy || 0;
  if (kind === 'pickup') {
    p.drift = p.drift || 0; p.scatter = p.scatter || 0; p.hidden = !!p.hidden; p.seen = p.seen ?? !p.hidden;
    p.runaway = !!p.runaway; p.runT = 0; p.restT = 0; p.orbit = p.orbit || null; p.value = p.value || 0;
    p.life = p.life || 0; p.carriedBy = p.carriedBy ?? null; p.held = false;
    p.cx = p.cx ?? p.ox; p.cy = p.cy ?? p.oy; p.tossT = p.tossT || 0; p.tx = p.tx ?? p.ox; p.ty = p.ty ?? p.oy;
  } else if (kind === 'beacon') {
    p.state = p.state || 'idle'; p.n = p.n || 0; p.label = p.label ?? null;
  } else if (kind === 'rock') {
    p.speed = p.speed || Math.hypot(p.dvx, p.dvy) || 60; p.circleR = p.circleR || 700; p.outside = false; p.retryT = 0;
  } else if (kind === 'zone') {
    p.litR = p.litR || 0; p.t = p.t || 0; p.dur = p.dur || 0;
  }
  place(w, p);
  w.props.push(p);
  return p;
}

// World position and velocity from the orbit, or the anchor plus the offset.
function place(w, p) {
  if (p.orbit) {
    const pl = planetOf(w, p.orbit.planet);
    if (!pl) return;
    const R = p.orbit.r, om = Math.sqrt(pl.mu / (R * R * R)), a = p.orbit.ang0 + om * w.t, v = om * R;
    bodyVel(pl, w.t, PV);
    p.x = pl.x + Math.cos(a) * R; p.y = pl.y + Math.sin(a) * R;
    p.vx = PV.x - Math.sin(a) * v; p.vy = PV.y + Math.cos(a) * v;
    return;
  }
  if (p.anchor) {
    anchorPos(w, p.anchor, AN);
    p.x = AN.x + p.ox; p.y = AN.y + p.oy;
    p.vx = AN.vx + p.dvx; p.vy = AN.vy + p.dvy;
  } else { p.vx = p.dvx; p.vy = p.dvy; } // a free prop's own drift already moved it
}

function planetOf(w, id) {
  for (const pl of w.planets) if (pl.id === id) return pl;
  return null;
}

// Moves the prop's offset (anchored) or position (free) by its own drift.
function drift(p, dt) {
  if (p.anchor) { p.ox += p.dvx * dt; p.oy += p.dvy * dt; } else { p.x += p.dvx * dt; p.y += p.dvy * dt; }
}

function pickupTick(w, p, dt, pl) {
  if (p.collected) return;
  if (p.carriedBy != null) { p.held = true; return; }
  if (p.held) { // just dropped: an orbiting egg stays where it fell, in its planet's frame
    p.held = false;
    if (p.orbit) {
      const planet = planetOf(w, p.orbit.planet);
      p.orbit = null;
      if (planet) { p.anchor = { a: planet.id, ox: 0, oy: 0 }; p.ox = p.x - planet.x; p.oy = p.y - planet.y; p.cx = p.ox; p.cy = p.oy; }
    }
    p.dvx = 0; p.dvy = 0; p.tossT = 0;
  }
  // hidden pickups show for RADAR 3+ or when close, and stay seen
  if (!p.seen && pl && (radarPips(pl) >= 3 || (pl.x - p.x) ** 2 + (pl.y - p.y) ** 2 < 500 * 500)) {
    p.seen = true;
    emit(w, { type: 'pickupSeen', x: p.x, y: p.y, id: p.id });
  }
  if (p.orbit) return;
  // tossed out of a ship: slide to its spot, then drift
  if (p.tossT > 0) {
    const k = Math.min(1, dt / p.tossT);
    const nx = p.ox + (p.tx - p.ox) * k, ny = p.oy + (p.ty - p.oy) * k;
    p.dvx = (nx - p.ox) / dt; p.dvy = (ny - p.oy) / dt;
    p.ox = nx; p.oy = ny;
    if ((p.tossT -= dt) <= 0) { p.tossT = 0; p.dvx = p.ddx || 0; p.dvy = p.ddy || 0; }
    return;
  }
  // runaway bales: bolt from a closing crew for 1.5 s, then sit puffed out for 2.5 s (catch them then)
  if (p.runaway && pl) {
    if (p.restT > 0) { p.restT -= dt; p.dvx = 0; p.dvy = 0; return; }
    if (p.runT > 0) {
      p.runT -= dt;
      const dx = p.x - pl.x, dy = p.y - pl.y, d = Math.hypot(dx, dy) || 1;
      const top = 0.6 * ((pl.hull && pl.hull.vmax) || pl.vmax || 400);
      p.dvx += (dx / d) * 260 * dt; p.dvy += (dy / d) * 260 * dt;
      const sp = Math.hypot(p.dvx, p.dvy);
      if (sp > top) { p.dvx *= top / sp; p.dvy *= top / sp; }
      drift(p, dt);
      if (p.runT <= 0) { p.runT = 0; p.restT = 2.5; p.dvx = 0; p.dvy = 0; }
      return;
    }
    const dx = p.x - pl.x, dy = p.y - pl.y, d = Math.hypot(dx, dy);
    if (d < 260 && d > 0 && ((pl.vx - p.vx) * dx + (pl.vy - p.vy) * dy) / d > 40) p.runT = 1.5;
  }
  // gentle drift, turning back at the scatter radius around its centre
  if (p.dvx || p.dvy) {
    drift(p, dt);
    if (p.scatter > 0) {
      const ox = (p.anchor ? p.ox : p.x) - p.cx, oy = (p.anchor ? p.oy : p.y) - p.cy;
      if (ox * ox + oy * oy > p.scatter * p.scatter && ox * p.dvx + oy * p.dvy > 0) { p.dvx = -p.dvx; p.dvy = -p.dvy; }
    }
  }
}

// Rocks drift inside a circle round their anchor and re-enter on the far side, never on top of a ship.
function rockTick(w, p, dt) {
  drift(p, dt);
  const ox = p.anchor ? p.ox : p.x, oy = p.anchor ? p.oy : p.y, R = p.circleR;
  if (ox * ox + oy * oy <= R * R) { p.outside = false; return; }
  p.outside = true;
  if ((p.retryT -= dt) > 0) return;
  p.retryT = 1;
  // the far side: where the rock's line of travel enters the circle
  const sp = Math.hypot(p.dvx, p.dvy) || 1, ux = p.dvx / sp, uy = p.dvy / sp;
  const b = ox * ux + oy * uy, c = ox * ox + oy * oy - R * R, disc = b * b - c;
  let ex = -ox, ey = -oy;
  if (disc > 0) { const t = -b - Math.sqrt(disc); ex = ox + ux * t; ey = oy + uy * t; }
  const nx = ex * 0.98, ny = ey * 0.98;
  let wx = nx, wy = ny;
  if (p.anchor) { anchorPos(w, p.anchor, AN); wx += AN.x; wy += AN.y; }
  for (const s of w.ships) if (s.alive && (s.x - wx) ** 2 + (s.y - wy) ** 2 < MT.rockClear * MT.rockClear) return;
  if (p.anchor) { p.ox = nx; p.oy = ny; } else { p.x = nx; p.y = ny; }
  p.outside = false;
}

export function updateProps(w, dt) {
  const props = w.props;
  if (!props.length) return;
  const pl = w.player && w.player.alive ? w.player : null;
  for (let i = 0; i < props.length; i++) {
    const p = props[i];
    if (p.kind === 'pickup') { pickupTick(w, p, dt, pl); if (p.carriedBy != null) continue; } else if (p.kind === 'rock') rockTick(w, p, dt);
    else if (p.kind === 'zone') p.t += dt;
    place(w, p);
  }
}

// Removes props by mission id (and stage, when given), in place.
export function removeMissionProps(w, missionId, stage = null) {
  const props = w.props;
  let j = 0;
  for (let i = 0; i < props.length; i++) {
    const p = props[i];
    if (p.missionId === missionId && (stage == null || p.stage === stage)) continue;
    props[j++] = p;
  }
  props.length = j;
}

// A random drift velocity of at most `speed` (layout rng) into out.dvx, out.dvy, for spawn code.
export function driftVel(rng, speed, out) {
  const a = rng() * TAU, v = speed * (0.4 + 0.6 * rng());
  out.dvx = Math.cos(a) * v; out.dvy = Math.sin(a) * v;
  return out;
}
