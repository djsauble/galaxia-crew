// Fixture builders shared by the sim tests. Everything steps through game.simStep.
import { newWorld, newGame, simStep, DT } from '../../src/sim/game.js';
import { blankControls } from '../../src/sim/crew.js';
import { spawnShip } from '../../src/sim/enemies.js';
import { applyLoadout } from '../../src/sim/scenarios.js';

// A new game for an origin, parked at its start planet.
export function freshWorld(origin = 'adventurers', seed = 3) {
  const w = newWorld(seed);
  newGame(w, origin);
  return w;
}

// One ship of an archetype (team E unless opts.team), at level opts.level.
export function dummy(w, type, faction, x, y, opts = {}) {
  return spawnShip(w, type, faction, opts.team || 'E', x, y, opts.level || 1, opts);
}

// The crew's ship with the reference loadout for a level and kit (scenarios.applyLoadout).
export function kitShip(w, level, kit) {
  applyLoadout(w, w.c, level, kit);
  return w.player;
}

// Steps the sim for secs (exactly Math.round(secs * 60) steps) with the same controls every step. Events are
// drained into a log (see eventsOf) and any dialog is closed, so long runs never stall.
const LOG = new WeakMap();
export function runSteps(w, secs, controls = blankControls()) {
  let log = LOG.get(w);
  if (!log) LOG.set(w, (log = []));
  for (let i = 0, n = Math.round(secs / DT); i < n; i++) {
    simStep(w, controls, DT);
    for (const ev of w.events) log.push(ev);
    w.events.length = 0;
    w.dialog = null;
  }
  return w;
}

// Every event of a type seen by runSteps on this world, plus any still queued.
export function eventsOf(w, type) {
  return [...(LOG.get(w) || []), ...w.events].filter((ev) => ev.type === type);
}
