// Small math + RNG helpers shared by the simulation (no DOM access in src/sim).

export const TAU = Math.PI * 2;

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Smallest signed difference from angle a to angle b, in (-PI, PI].
export function angDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d <= -Math.PI) d += TAU;
  return d;
}

export function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

// Deterministic RNG (mulberry32) so headless balance runs are repeatable.
export function makeRng(seed) {
  let s = seed >>> 0 || 1;
  const rng = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.range = (lo, hi) => lo + (hi - lo) * rng();
  rng.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * rng());
  rng.pick = (arr) => arr[Math.floor(rng() * arr.length)];
  rng.chance = (p) => rng() < p;
  rng.sign = () => (rng() < 0.5 ? -1 : 1);
  return rng;
}

// Local ship coordinates (x forward, y to the ship's right on screen) -> world, written into out.
// Sim code always passes a scratch out (D31); v1 render callers still omit it and get a fresh object.
export function localToWorld(ship, lx, ly, out = {}) {
  const c = Math.cos(ship.a);
  const s = Math.sin(ship.a);
  out.x = ship.x + lx * c - ly * s;
  out.y = ship.y + lx * s + ly * c;
  return out;
}

// Level-indexed table lookup: a bad level (0, 9, NaN, undefined) never indexes past the table.
export function lvl(table, L) {
  return table[clamp((L | 0) || 1, 1, table.length) - 1];
}
