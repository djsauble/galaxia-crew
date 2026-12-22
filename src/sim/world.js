// The world: bodies and their motion, the ship list, the transient lists, and the fixed tick order (90 4.3).
import { TAU, makeRng } from './util.js';
import { PLANETS, BELT, PLANET_G, PLANET_SPEED, SOI_MULT, SUN } from './data.js';
import { WILDS } from './wilddata.js';
import { DT, bodyPosAt, gravityAt } from './core.js';
import { updateShip } from './ships.js';
import { updateAI } from './ai.js';
import { updateShots, updateBubbles } from './weapons.js';
import { updateRockets, updateTorps, updateKegs, updateFlames, wildfire } from './heavies.js';
import { updatePuffs, updateClouds, updateDecoys } from './gadgets.js';
import { updateProps } from './props.js';
import { collideShips } from './collide.js';
import { stepFp } from './fp.js';

export { DT, bodyPosAt, bodyVel, gravityAt, addToWorld, removeShip } from './core.js';

// The transient lists of 90 3.4 (w.beams is the pool and is reset with w.beams.n = 0).
const LISTS = ['shots', 'bubbles', 'rockets', 'torps', 'wells', 'kegs', 'flames', 'puffs', 'clouds', 'decoys'];

// Every field of 90 3.1 starts at its neutral value (tally stays undefined until balance tooling sets it).
export function createWorld(seed = 1) {
  const rng = makeRng(seed);
  const w = {
    seed, t: 0, rng, nextId: 1,
    sun: null, bodies: [], planets: [], asteroids: [],
    wilds: [], worlds: [], // the uninhabited worlds (91 §5; wilds.js), and both kinds: everything that pulls and is round
    ships: [], byId: new Map(), player: null,
    shots: [], bubbles: [], rockets: [], torps: [], wells: [], kegs: [], flames: [], puffs: [], clouds: [], decoys: [],
    beams: Object.assign([], { n: 0 }), props: [],
    events: [], kills: [], provoked: [],
    dmg: { arc: null, shield: 0, hull: 0, broke: false, killed: false, saved: false, yielded: false, blocked: null },
    c: null, dialog: null, pendingDialog: null,
    lock: null, lockPoint: null, nearPlanet: null, nearWild: null, hostilesNear: false,
    deadT: 0, patrolT: 0, patrolTeamT: 0, tipT: 0, tipLive: null,
    partRequest: null, lookable: [], alarmHit: null, tokens: new Map(),
    counters: {
      playerHits: 0, heavyUses: 0, gadgetUses: 0, maneuverUses: 0, focusChanges: 0, subChanges: 0, cellsBurned: 0,
      kegBooms: 0, warps: 0, rams: 0, squishyBumps: 0, feastRepairs: 0, repairHeldT: 0, brakeHeldT: 0,
    },
    notes: {}, range: false,
    fp: null, // 3D mode (fp.js); null is the classic view
  };
  w.sun = { id: 'sun', kind: 'sun', name: 'The Sun', x: 0, y: 0, radius: SUN.radius, mu: SUN.mu, soi: Infinity };
  w.bodies.push(w.sun);
  for (const p of PLANETS) {
    const b = { ...p, kind: 'planet', mu: PLANET_G * p.radius * p.radius, soi: p.radius * SOI_MULT, w: PLANET_SPEED / p.orbitR, x: 0, y: 0 };
    w.bodies.push(b);
    w.planets.push(b);
    w.worlds.push(b);
  }
  // The wild worlds fly by the same rules. Their sites carry this world's own exploring state (wilds.js fills it in).
  for (const p of WILDS) {
    const b = {
      ...p, kind: 'wild', mu: PLANET_G * p.radius * p.radius, soi: p.radius * SOI_MULT, w: PLANET_SPEED / p.orbitR, x: 0, y: 0,
      sites: p.sites.map((s) => ({ ...s, done: false, known: false, prog: 0, again: false, left: -1 })),
    };
    w.bodies.push(b);
    w.wilds.push(b);
    w.worlds.push(b);
  }
  // The belt turns as one piece with the pirate rock inside it, leaving a clear harbour around the rock.
  const rock = w.planets.find((p) => p.id === 'scallywag');
  for (let i = 0; i < BELT.count; i++) {
    const orbitR = rng.range(BELT.inner, BELT.outer);
    const ang0 = rock.ang0 + 0.2 + ((i + rng.range(0, 0.6)) / BELT.count) * (TAU - 0.4);
    w.asteroids.push({ id: 'a' + i, orbitR, ang0, w: rock.w, radius: rng.range(28, 75), x: 0, y: 0, seed: rng.int(0, 9999) });
  }
  updateBodies(w);
  return w;
}

// Each body is its own out: bodyPosAt reads orbitR, ang0 and w, then writes x and y.
export function updateBodies(w) {
  for (const b of w.worlds) bodyPosAt(b, w.t, b);
  for (const b of w.asteroids) bodyPosAt(b, w.t, b);
}

export function planetById(w, id) {
  for (const p of w.planets) if (p.id === id) return p;
  return undefined;
}

// An inhabited planet or a wild world: where a warp may end.
export function worldById(w, id) {
  for (const p of w.worlds) if (p.id === id) return p;
  return undefined;
}

// The coasting path (no thrust) behind the helm's trajectory line (D30): writes up to `steps` points into the
// caller's Float32Array(2 * steps) and returns one reused { n, hit } (read it before the next call).
const PATH = { n: 0, hit: null };
const PG = { x: 0, y: 0 }, PB = { x: 0, y: 0 };
export function predictPath(w, s, seconds, steps, out) {
  const max = Math.min(steps, out.length >> 1);
  let x = s.x, y = s.y, vx = s.vx, vy = s.vy, t = w.t;
  const h = seconds / steps;
  let hit = null, n = 0;
  for (let i = 0; i < max && !hit; i++) {
    gravityAt(w, x, y, t, PG);
    vx += PG.x * h; vy += PG.y * h;
    x += vx * h; y += vy * h; t += h;
    for (const b of w.bodies) {
      const p = b.orbitR ? bodyPosAt(b, t, PB) : b;
      const dx = p.x - x, dy = p.y - y, r = b.radius + s.radius;
      if (dx * dx + dy * dy < r * r) { hit = b; break; }
    }
    out[2 * n] = x; out[2 * n + 1] = y;
    n++;
  }
  PATH.n = n; PATH.hit = hit;
  return PATH;
}

// Keep only the ships that pass keep(s), in order, compacted into the same array; drop the rest from w.byId.
function pruneShips(w, keep) {
  const ships = w.ships;
  let j = 0;
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (keep(s)) ships[j++] = s; else w.byId.delete(s.id);
  }
  ships.length = j;
}

const ALIVE = (s) => s.alive && !s.gone;

// The tick order (90 4.3, 10 11.1), binding.
export function stepWorld(w, dt = DT) {
  w.t += dt;
  updateBodies(w);
  w.beams.n = 0;
  if (w.fp) stepFp(w, dt);
  const ships = w.ships;
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s.alive) continue;
    if (s.ai) updateAI(w, s, dt);
    updateShip(w, s, dt);
  }
  updateShots(w, dt);
  updateBubbles(w, dt);
  updateRockets(w, dt);
  updateTorps(w, dt);
  updateKegs(w, dt);
  updateFlames(w, dt);
  updatePuffs(w, dt);
  updateClouds(w, dt);
  updateDecoys(w, dt);
  updateProps(w, dt);
  collideShips(w, dt);
  wildfire(w); // a burning ship popped after updateFlames (puffs, rams) still spreads its fire before the prune
  pruneShips(w, ALIVE);
}

// Empties every transient list (mines included) and the beam pool: tow respawn and save load. Warp keeps them.
export function clearTransients(w) {
  for (let i = 0; i < LISTS.length; i++) w[LISTS[i]].length = 0;
  w.beams.n = 0;
  for (const s of w.ships) if (s.heavy && s.heavy.live) s.heavy.live.length = 0;
}
