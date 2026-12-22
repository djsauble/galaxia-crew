// Defense and drive items: passives, gadgets, maneuvers, smoke clouds, decoys, afterburn puffs (10 §5).
// Phase 0: decoys keep their v1 behaviour; everything else is a stub until phase 2.

const NEUTRAL = Object.freeze({
  shieldMul: 1, hullMul: 1, armorAdd: 0, thrustMul: 1, vmaxMul: 1, turnMul: 1, warpMul: 1, aimErrMul: 1,
  rocketTurnMul: 1, regenPct: 0, assist: 0, bounce: 0, harmlessBumps: 0,
});

export function techPassives(s, out = s.pass || (s.pass = {})) { return Object.assign(out, NEUTRAL); }
export function useGadget() { return false; }
export function useManeuver() { return false; }
export function gadgetTick() {}
export function blinkDest() { return false; }
export function updatePuffs() {}
export function updateClouds() {}
export function hiddenInSmoke() { return false; }

// Decoys drift and burn out (v1).
export function updateDecoys(w, dt) {
  for (let i = w.decoys.length - 1; i >= 0; i--) {
    const d = w.decoys[i];
    d.life -= dt; d.x += d.vx * dt; d.y += d.vy * dt;
    if (d.life <= 0) { w.events.push({ type: 'spark', x: d.x, y: d.y }); w.decoys.splice(i, 1); }
  }
}
