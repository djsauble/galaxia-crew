// Headless balance sweep: a bot crew flies each mission type at each level.
// Usage: node tests/balance.mjs [runs]
import { createWorld, stepWorld, DT, planetById, refreshStats } from '../src/sim/world.js';
import { newCampaign, startCampaign, updateCampaign, questPoint } from '../src/sim/campaign.js';
import { applyCrew } from '../src/sim/crew.js';
import { makeBot, botControls } from '../src/sim/bots.js';
import { HULLS } from '../src/sim/data.js';

// What a crew can realistically afford by each mission level.
export const LOADOUT = {
  1: {},
  2: { up: { hull: 1 } },
  3: { up: { hull: 1, shield: 1 } },
  4: { up: { hull: 1, shield: 1, reactor: 1 } },
  5: { up: { hull: 1, shield: 1, reactor: 1 }, add: ['disint'] },
  6: { up: { hull: 2, shield: 1, reactor: 1 }, add: ['disint', 'missile'] },
  7: { up: { hull: 2, shield: 2, reactor: 1, engine: 1 }, add: ['disint', 'missile'] },
};

export function runMission({ type, level, skill, seed, origin = 'adventurers', maxT = 300, hull }) {
  const w = createWorld(seed);
  const c = newCampaign(origin);
  const lo = LOADOUT[Math.min(7, level)];
  Object.assign(c.up, lo.up || {});
  if (hull) { c.hull = hull; c.slots = HULLS[hull].mounts.map((_, i) => (i === 0 ? 'plasma' : null)); }
  for (const id of lo.add || []) { const i = c.slots.indexOf(null); if (i >= 0) c.slots[i] = id; }
  if (c.slots.includes('missile')) c.ammo.missile = 10;
  c.questsDone = level - 1;
  c.encT = 1e9;
  startCampaign(w, c);
  refreshStats(w.player); w.player.hp = w.player.maxHp;
  // take the mission from the home planet via the same generator the game uses
  const home = planetById(w, c.lastPlanet);
  w.dialog = null;
  const q = makeQuest(w, type, home);
  c.quest = q;
  // start a short hop from the objective so the test is about the fight, not the commute
  const pt = questPoint(w, q);
  const p = w.player;
  const a = Math.atan2(pt.y, pt.x);
  p.x = pt.x + Math.cos(a) * 1900; p.y = pt.y + Math.sin(a) * 1900; p.vx = 0; p.vy = 0;
  if (type === 'delivery') { p.x = pt.x + Math.cos(a) * 5000; p.y = pt.y + Math.sin(a) * 5000; }
  const bot = makeBot(skill, seed);
  w.tally = {};
  let minHp = 1, offline = 0, done = false, dead = false;
  while (w.t < maxT) {
    applyCrew(w, botControls(w, bot, DT), DT);
    stepWorld(w, DT);
    updateCampaign(w, DT);
    w.events.length = 0;
    if (w.dialog) { // delivery arrival etc: just accept
      w.dialog = null;
    }
    if (!w.player.alive || c.deaths > 0) { dead = true; break; }
    minHp = Math.min(minHp, w.player.hp / w.player.maxHp);
    offline += w.player.stations.filter((s) => s.offline).length * DT;
    if (type === 'delivery' && w.nearPlanet && w.nearPlanet.id === q.dest && !w.hostilesNear) { done = true; break; }
    if (!c.quest) { done = true; break; }
  }
  return { win: done && !dead, dead, t: w.t, minHp, offline, gold: c.gold, tally: w.tally };
}

function makeQuest(w, type, home) {
  // reach into the dialog tree: Missions -> pick the right type. Regenerate until it shows up.
  const c = w.c;
  for (let i = 0; i < 60; i++) {
    c.offers = {};
    const saveRep = { ...c.rep }, saveDone = { ...c.doneBy };
    if (type === 'final') { c.rep[home.faction] = 90; c.doneBy[home.faction] = 9; }
    w.dialog = null;
    // open planet menu -> missions
    w.nearPlanet = home;
    const offers = offersFor(w, home);
    c.rep = saveRep; c.doneBy = saveDone;
    const q = offers.find((o) => o.type === type);
    if (q) return q;
  }
  throw new Error('no quest of type ' + type);
}

import { planetDialog } from '../src/sim/campaign.js';
function offersFor(w, home) {
  w.dialog = planetDialog(w, home);
  w.dialog.options[0].act();
  const offers = w.c.offers[home.id];
  w.dialog = null;
  return offers;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const runs = Number(process.argv[2] || 12);
  const types = process.argv[3] ? process.argv[3].split(',') : ['raid', 'recon', 'battle', 'bounty', 'delivery', 'final'];
  const skills = ['kid', 'ok', 'ace'];
  console.log('type      lvl  ' + skills.map((s) => `${s.padEnd(4)} win  minHp  time`).join('   '));
  for (const type of types) {
    const levels = type === 'final' ? [5, 6, 7] : type === 'bounty' ? [3, 4, 5, 6] : [1, 2, 3, 4, 5, 6];
    for (const level of levels) {
      let line = `${type.padEnd(9)} ${String(level).padEnd(4)}`;
      for (const skill of skills) {
        let win = 0, hp = 0, t = 0;
        for (let i = 0; i < runs; i++) {
          const r = runMission({ type, level, skill, seed: 1000 + i * 7 + level });
          win += r.win ? 1 : 0; hp += r.dead ? 0 : r.minHp; t += r.t;
        }
        line += ` ${skill.padEnd(4)} ${String(Math.round((win / runs) * 100)).padStart(3)}%  ${(hp / runs).toFixed(2)}  ${String(Math.round(t / runs)).padStart(4)}s  `;
      }
      console.log(line);
    }
  }
}
