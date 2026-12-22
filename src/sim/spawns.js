// Mission placement: vars, anchors, safe offsets, spawn specs, structures, text tokens (30 1.4, 2.1, 2.3).
// Phase 0: v1's safeOffset lives here (the v1 quests use it); the rest are stubs until phase 3.
import { TAU } from './util.js';
import { WORLD_R } from './data.js';
import { anchorPos } from './core.js';

// An offset from a planet that is clear of the sun, other planets and the edge of the map.
export function safeOffset(w, pl, r, prefer, rng = w.rng) {
  let best = null, bestScore = -1;
  for (let i = 0; i < 14; i++) {
    const a = (prefer ?? rng.range(0, TAU)) + (i === 0 ? 0 : rng.range(-1, 1) * (0.4 + i * 0.25));
    const x = pl.x + Math.cos(a) * r, y = pl.y + Math.sin(a) * r;
    const dSun = Math.hypot(x, y);
    let score = Math.min(dSun - 1900, WORLD_R - 900 - dSun);
    for (const o of w.planets) if (o !== pl) score = Math.min(score, Math.hypot(o.x - x, o.y - y) - o.radius - 900);
    if (score > bestScore) { bestScore = score; best = { ox: Math.cos(a) * r, oy: Math.sin(a) * r }; }
    if (score > 0) break;
  }
  return best;
}

export function resolveVars() { return {}; }

// A var holding an anchor, or a planet id ('giverPlanet' = the mission's giver planet). Unknown refs give the origin.
const AT = { a: '', ox: 0, oy: 0 }; // scratch planet anchor: this runs per tick per anchored ship (D15)
export function missionAnchor(w, m, ref, out) {
  const v = m && m.vars && m.vars[ref];
  if (v && typeof v === 'object') return anchorPos(w, v, out);
  const id = ref === 'giverPlanet' && m ? m.giverPlanet : typeof v === 'string' ? v : ref;
  for (const p of w.planets) if (p.id === id) { AT.a = id; return anchorPos(w, AT, out); }
  out.x = 0; out.y = 0; out.vx = 0; out.vy = 0;
  return out;
}

export function spawnSpecs() { return []; }
export function placeStructures() {}
export const fillTokens = (str) => str;
