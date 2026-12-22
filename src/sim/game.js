// The one sim step, plus world and game setup. The browser, the bots and every harness step through here.
import { DT } from './core.js';
import { createWorld, stepWorld } from './world.js';
import { applyCrew } from './crew.js';
import { newCampaign, startCampaign, updateCampaign } from './campaign.js';
import { deserialize } from './save.js';

export { DT };

export const newWorld = (seed) => createWorld(seed);

export function newGame(w, originId) {
  const c = newCampaign(originId);
  startCampaign(w, c);
  return c;
}

export function loadGame(w, saveString) {
  const c = deserialize(saveString);
  if (!c) return null;
  startCampaign(w, c);
  return c;
}

// controls null: nobody is at the stations (the title-screen demo); the ship keeps its last commands.
export function simStep(w, controls, dt = DT) {
  if (controls) applyCrew(w, controls, dt);
  stepWorld(w, dt);
  updateCampaign(w, dt);
}

export const canStep = (w) => !w.dialog;
