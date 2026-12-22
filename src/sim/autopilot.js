// Headless crew: the bot's controls plus a dialog driver, a shopping policy, and harness hail and warp.
// Used by tests/campaign.mjs (and, from phase 1, by ?auto=). Phase 0 is v1's campaign harness logic.
import { TUNE } from './data.js';
import { planetById } from './world.js';
import { questPoint, hail, canHail, warpTo, warpBlocked } from './campaign.js';
import { choose } from './dialogs.js';
import { makeBot, botControls } from './bots.js';

const has = (w, prefix) => w.dialog && w.dialog.options.find((o) => o.label.startsWith(prefix));

// loyal: the faction whose planets the crew calls home (default: the faction of the planet it starts at).
export function makeAutopilot({ skill = 'ok', seed = 1, loyal = null, shop = true, encounter = 'random' } = {}) {
  return { bot: makeBot(skill, seed), loyal, shop, encounter, enc: 0, log: [], done: false };
}

// Docked at a planet: settle a fine if needed, shop, take a mission, launch.
export function shopAt(w, ap) {
  const c = w.c;
  if (!has(w, 'Missions')) { // hostile planet: pay the fine or leave
    if (!choose(w, 'Pay')) w.dialog.options[w.dialog.options.length - 1].act();
    if (!w.dialog || !has(w, 'Missions')) { w.dialog = null; return; }
  }
  if (ap.shop) {
    choose(w, 'Stores');
    choose(w, 'Repair hull');
    for (let i = 0; i < 12 && c.rations < 6; i++) if (!choose(w, 'Rations')) break;
    for (let i = 0; i < 4 && c.cells < 3; i++) if (!choose(w, 'Energy cell')) break;
    for (let i = 0; i < 8 && c.ammo.missile < 8; i++) if (!choose(w, 'Missile')) break;
    choose(w, 'Back');
    // upgrades, cheapest sensible first
    choose(w, 'Upgrades');
    for (const name of ['Hull Plating', 'Shield Generator', 'Reactor Core', 'Hull Plating', 'Shield Generator', 'Engine Tuning']) {
      if (c.gold > 60) choose(w, name);
    }
    choose(w, 'Back');
    // weapons into empty stations
    for (const wname of ['Disintegration Ray', 'Antimatter Missiles']) {
      const id = wname.startsWith('Dis') ? 'disint' : 'missile';
      if (c.slots.includes(id) || !c.slots.includes(null)) continue;
      choose(w, 'Weapon stations');
      const empty = w.dialog.options.find((o) => o.label.includes('(empty)'));
      if (empty) { empty.act(); if (!choose(w, wname)) choose(w, 'Back'); }
      choose(w, 'Back');
    }
  }
  if (!c.quest) {
    choose(w, 'Missions');
    const opts = w.dialog.options.filter((o) => o.label !== 'Back');
    const fin = opts.find((o) => o.label.startsWith('★'));
    const o = fin || opts[Math.floor(w.rng() * opts.length)];
    o.act();
    choose(w, 'Accept mission');
    ap.log.push(`  t=${Math.round(c.time)}s  took "${c.quest.title}" L${c.quest.level}  gold=${c.gold} up=${JSON.stringify(c.up)} slots=${c.slots}`);
  }
  if (w.dialog) choose(w, 'Launch');
  w.dialog = null;
}

// Controls for one sim step, or null when this call handled a dialog or a hail instead (do not step then).
export function autopilotStep(w, ap, dt) {
  const c = w.c;
  if (!ap.loyal) ap.loyal = planetById(w, c.lastPlanet).faction;
  if (w.dialog) {
    const d = w.dialog;
    if (d.id === 'enc') {
      ap.enc++;
      const en = d.options.filter((o) => !o.disabled);
      en[Math.floor(w.rng() * en.length)].act();
    } else if (d.id === 'victory') ap.done = true;
    else if (d.id === 'planet' || has(w, 'Pay') || has(w, 'Leave')) shopAt(w, ap, w.nearPlanet);
    else d.options[0].act();
    return null;
  }
  const p = w.player, q = c.quest, bot = ap.bot;
  // where are we headed?
  let goalPlanet = null;
  if (!q) {
    // stay loyal to the home faction; if it has gone hostile, find a friendlier port
    const ok = w.planets.filter((pl) => pl.faction === ap.loyal && c.rep[pl.faction] >= TUNE.hostileRep);
    const pool = ok.length ? ok : w.planets.filter((pl) => c.rep[pl.faction] >= TUNE.hostileRep);
    goalPlanet = (pool.length ? pool : w.planets).reduce((a, b) => (Math.hypot(a.x - p.x, a.y - p.y) < Math.hypot(b.x - p.x, b.y - p.y) ? a : b));
  } else if (q.type === 'delivery') goalPlanet = planetById(w, q.dest);
  bot.goal = goalPlanet; bot.goalR = goalPlanet ? goalPlanet.radius + 380 : 0;
  if (p.alive) {
    const tgt = goalPlanet || (q && planetById(w, q.anchor));
    const pt = goalPlanet || (q ? questPoint(w, q) : null);
    if (tgt && pt && Math.hypot(pt.x - p.x, pt.y - p.y) > 3500 && Math.hypot(tgt.x - pt.x, tgt.y - pt.y) < 2600 && !warpBlocked(w)) warpTo(w, tgt);
    if (goalPlanet && w.nearPlanet === goalPlanet && canHail(w) && Math.hypot(p.vx, p.vy) < 260) { hail(w); return null; }
  }
  return botControls(w, bot, dt);
}
