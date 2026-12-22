// The world: bodies and their motion, the ship list, and the fixed tick order of stepWorld.
import { TAU, makeRng } from './util.js';
import { PLANETS, BELT, PLANET_G, PLANET_SPEED, SOI_MULT, SUN } from './data.js';
import { DT, bodyPosAt, gravityAt } from './core.js';
import { updateShip } from './ships.js';
import { updateAI } from './ai.js';
import { updateShots, updateBubbles, updateMissiles } from './weapons.js';
import { updateRockets, updateTorps, updateKegs, updateFlames } from './heavies.js';
import { updatePuffs, updateClouds, updateDecoys } from './gadgets.js';
import { updateProps } from './props.js';
import { collideShips } from './collide.js';

export { DT, bodyPosAt, bodyVel, gravityAt, addToWorld, removeShip } from './core.js';
// v1 render code imports these from world.js (phase 1 moves the HUD to ships.js).
export { gunsRegen, gunsDmgMul, engineMul, shieldRegen, warpRate, radarRange } from './core.js';

// Every field of 90 3.1 starts at its neutral value (tally stays undefined until balance tooling sets it).
export function createWorld(seed = 1) {
  const rng = makeRng(seed);
  const w = {
    seed, t: 0, rng, nextId: 1,
    bodies: [], planets: [], asteroids: [],
    ships: [], byId: new Map(), shots: [], missiles: [], decoys: [], beams: Object.assign([], { n: 0 }),
    bubbles: [], rockets: [], torps: [], wells: [], kegs: [], flames: [], puffs: [], clouds: [], props: [],
    events: [], kills: [], provoked: [], dmg: {},
    player: null, c: null, dialog: null, pendingDialog: null,
    lock: null, lockPoint: null, nearPlanet: null, hostilesNear: false,
    deadT: 0, patrolT: 0, patrolTeamT: 0, tipT: 0, tipLive: null,
    partRequest: null, lookable: [], alarmHit: null, range: false,
    counters: {
      playerHits: 0, heavyUses: 0, gadgetUses: 0, maneuverUses: 0, focusChanges: 0, subChanges: 0, cellsBurned: 0,
      kegBooms: 0, warps: 0, rams: 0, squishyBumps: 0, feastRepairs: 0, repairHeldT: 0, brakeHeldT: 0,
    },
    notes: {}, tokens: new Map(),
  };
  w.sun = { id: 'sun', kind: 'sun', name: 'The Sun', x: 0, y: 0, radius: SUN.radius, mu: SUN.mu, soi: Infinity };
  w.bodies.push(w.sun);
  for (const p of PLANETS) {
    const b = { ...p, kind: 'planet', mu: PLANET_G * p.radius * p.radius, soi: p.radius * SOI_MULT, w: PLANET_SPEED / p.orbitR, x: 0, y: 0 };
    w.bodies.push(b);
    w.planets.push(b);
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
  for (const b of w.planets) bodyPosAt(b, w.t, b);
  for (const b of w.asteroids) bodyPosAt(b, w.t, b);
}

export function planetById(w, id) {
  for (const p of w.planets) if (p.id === id) return p;
  return undefined;
}

// Coasting path (no thrust) used for the helm's dashed trajectory line. Phase 1 moves it to D30's out array.
const PG = { x: 0, y: 0 }, PB = { x: 0, y: 0 };
export function predictPath(w, s, seconds, steps) {
  const pts = [];
  const g = PG;
  let x = s.x, y = s.y, vx = s.vx, vy = s.vy, t = w.t;
  const h = seconds / steps;
  let hit = null;
  for (let i = 0; i < steps && !hit; i++) {
    gravityAt(w, x, y, t, g);
    vx += g.x * h; vy += g.y * h;
    x += vx * h; y += vy * h; t += h;
    for (const b of w.bodies) {
      const p = b.orbitR ? bodyPosAt(b, t, PB) : b;
      if (Math.hypot(p.x - x, p.y - y) < b.radius + s.radius) { hit = b; break; }
    }
    pts.push({ x, y });
  }
  return { pts, hit };
}

// Keep only the ships that pass keep(s), in order, compacted into the same array; drop the rest from w.byId.
export function pruneShips(w, keep) {
  const ships = w.ships;
  let j = 0;
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (keep(s)) ships[j++] = s; else w.byId.delete(s.id);
  }
  ships.length = j;
}

const ALIVE = (s) => s.alive && !s.gone;

export function stepWorld(w, dt = DT) {
  w.t += dt;
  updateBodies(w);
  w.beams.length = 0; w.beams.n = 0; // v1 keeps beams as a list rebuilt each tick, so n always equals length
  for (const s of w.ships) {
    if (!s.alive) continue;
    if (s.ai) updateAI(w, s, dt);
    updateShip(w, s, dt);
  }
  updateShots(w, dt);
  updateBubbles(w, dt);
  updateMissiles(w, dt);
  updateRockets(w, dt);
  updateTorps(w, dt);
  updateKegs(w, dt);
  updateFlames(w, dt);
  updatePuffs(w, dt);
  updateClouds(w, dt);
  updateDecoys(w, dt);
  updateProps(w, dt);
  collideShips(w, dt);
  pruneShips(w, ALIVE);
}

// Empties every transient list (tow respawn and save load). v1 code clears its own lists.
export function clearTransients(w) {
  for (const k of ['shots', 'missiles', 'decoys', 'bubbles', 'rockets', 'torps', 'wells', 'kegs', 'flames', 'puffs', 'clouds']) w[k].length = 0;
  w.beams.length = 0; w.beams.n = 0;
}
