// Fixture builders shared by the sim tests. Everything steps through game.simStep.
//   freshWorld(origin, seed)              a new campaign, parked at the origin's planet
//   rangeWorld(seed, hullId, tech, opts)  no campaign (w.c null): the crew's ship alone in quiet space
//   crewShip(w, hullId, tech, opts)       (re)builds the crew's ship from a player hull and a tech struct
//   dummy(w, type, faction, x, y, opts)   one ship of an archetype through spawnShip (team E unless opts.team)
//   target(w, x, y, opts)                 a plain AI-shaped ship with no AI: it never moves or fires by itself
//   kitShip(w, level, kit)                the crew's ship with a reference loadout (scenarios.applyLoadout)
//   runSteps(w, secs, controls)           steps exactly round(secs * 60) times; presses act on the first step only
//   tap(w, set)                           one step with a blank struct that set(c) filled in (a single press)
//   eventsOf(w, type)                     every event of a type seen by runSteps/tap on this world
import { newWorld, newGame, simStep, DT } from '../../src/sim/game.js';
import { blankControls } from '../../src/sim/crew.js';
import { makeShip } from '../../src/sim/ships.js';
import { removeShip } from '../../src/sim/world.js';
import { HULLS, partsOf } from '../../src/sim/hulldata.js';
import { spawnShip } from '../../src/sim/enemies.js';
import { applyLoadout } from '../../src/sim/scenarios.js';

// Quiet space: far from the sun, every planet's sphere of influence and the belt for well over a minute.
export const QUIET = Object.freeze({ x: 9000, y: 9000 });

export function freshWorld(origin = 'adventurers', seed = 3) {
  const w = newWorld(seed);
  newGame(w, origin);
  return w;
}

export function rangeWorld(seed = 3, hullId = 'tricannon', tech = {}, opts = {}) {
  const w = newWorld(seed);
  w.range = true;
  crewShip(w, hullId, tech, opts);
  return w;
}

export function crewShip(w, hullId = 'tricannon', tech = {}, opts = {}) {
  if (w.player) removeShip(w, w.player);
  const s = makeShip(w, {
    type: 'player', isPlayer: true, team: 'P', hull: HULLS[hullId], model: hullId, tech, name: 'Your ship',
    x: QUIET.x, y: QUIET.y, a: 0, ...opts,
  });
  w.player = s;
  w.lock = null; w.lockPoint = null;
  return s;
}

export function dummy(w, type, faction, x, y, opts = {}) {
  return spawnShip(w, type, faction, opts.team || 'E', x, y, opts.level || 1, opts);
}

export function target(w, x, y, opts = {}) {
  const model = opts.model || 'fighter_men', radius = opts.radius ?? 20;
  const hull = { id: model, cls: 0, radius, K: opts.K ?? 1, ...partsOf(model, radius) };
  return makeShip(w, {
    type: 'fighter', model, hull, team: 'E', faction: 'men', name: 'Target', x, y, a: Math.PI,
    maxHp: 100, shCapBase: 60, armor: 0, accel: 180, turn: 3, vmax: 420, ...opts,
  });
}

export function kitShip(w, level, kit) {
  applyLoadout(w, w.c, level, kit);
  return w.player;
}

// The press latch of 70 1.4, headless: pressed fields reach the sim for exactly one step.
const PRESSES = { helm: ['maneuver'], weapons: ['heavy', 'sub'], eng: ['up', 'down', 'left', 'right', 'push', 'focusStep', 'focusCycle', 'gadget', 'cell'] };
const NONE = { push: null, focusStep: 0 };
function clearPresses(c) {
  for (const role in PRESSES) for (const k of PRESSES[role]) if (c[role]) c[role][k] = k in NONE ? NONE[k] : false;
}
const copyControls = (c) => ({ helm: { ...c.helm }, weapons: { ...c.weapons }, eng: { ...c.eng } });

const LOG = new WeakMap();
function logOf(w) {
  let log = LOG.get(w);
  if (!log) LOG.set(w, (log = []));
  return log;
}
function step(w, c) {
  simStep(w, c, DT);
  const log = logOf(w);
  for (const ev of w.events) log.push(ev);
  w.events.length = 0;
  w.dialog = null;
}

// Events are drained into a log (see eventsOf) and any dialog is closed, so long runs never stall.
export function runSteps(w, secs, controls = blankControls()) {
  const c = copyControls(controls);
  for (let i = 0, n = Math.round(secs / DT); i < n; i++) {
    step(w, c);
    if (i === 0) clearPresses(c);
  }
  return w;
}

export function tap(w, set) {
  const c = blankControls();
  set(c);
  step(w, c);
  return w;
}

export function eventsOf(w, type) {
  return [...(LOG.get(w) || []), ...w.events].filter((ev) => ev.type === type);
}
