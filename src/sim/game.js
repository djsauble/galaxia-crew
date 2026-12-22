// The one sim step, plus world and game setup (90 4.1, D32). The browser, the bots and every harness step here.
import { DT } from './core.js';
import { createWorld, stepWorld } from './world.js';
import { applyCrew } from './crew.js';
import { newCampaign, startCampaign, updateCampaign } from './campaign.js';
import { deserialize } from './save.js';

export { DT };

export const newWorld = (seed) => createWorld(seed);

// A new campaign for an origin; the crew parks at the origin's planet.
export function newGame(w, originId) {
  const c = newCampaign(originId);
  startCampaign(w, c);
  return c;
}

// → c, or null when the string is not a save we can read.
export function loadGame(w, saveString) {
  const c = deserialize(saveString);
  if (!c) return null;
  startCampaign(w, c);
  return c;
}

// controls null: nobody is at the stations (the title-screen demo); the ship keeps its last commands.
// A world without a campaign (the gallery's firing range, unit tests) steps the world only, and drops the kills,
// provoked neutrals and sentry alarm that only the campaign reads (so the lists never grow).
export function simStep(w, controls, dt = DT) {
  if (controls) applyCrew(w, controls, dt);
  stepWorld(w, dt);
  if (w.c) updateCampaign(w, dt);
  else { w.kills.length = 0; w.provoked.length = 0; w.alarmHit = null; }
}

export const canStep = (w) => !w.dialog;
