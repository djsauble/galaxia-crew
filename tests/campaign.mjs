// Headless full-campaign playthrough: a bot crew takes missions, shops, warps and fights until victory.
// Usage: node tests/campaign.mjs [skill] [origin] [runs]
import { createWorld, stepWorld, DT, planetById } from '../src/sim/world.js';
import { newCampaign, startCampaign, updateCampaign, questPoint, hail, canHail, warpTo, warpBlocked } from '../src/sim/campaign.js';
import { applyCrew } from '../src/sim/crew.js';
import { makeBot, botControls } from '../src/sim/bots.js';
import { TUNE } from '../src/sim/data.js';

const pick = (w, prefix) => w.dialog && w.dialog.options.find((o) => o.label.startsWith(prefix));
function choose(w, prefix) {
  const o = pick(w, prefix);
  if (!o || o.disabled) return false;
  o.act();
  return true;
}

function dock(w, log) {
  const c = w.c;
  if (!pick(w, 'Missions')) { // hostile planet: pay the fine or leave
    if (!choose(w, 'Pay')) w.dialog.options[w.dialog.options.length - 1].act();
    if (!w.dialog || !pick(w, 'Missions')) { w.dialog = null; return; }
  }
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
  if (!c.quest) {
    choose(w, 'Missions');
    const opts = w.dialog.options.filter((o) => o.label !== 'Back');
    const fin = opts.find((o) => o.label.startsWith('★'));
    const o = fin || opts[Math.floor(w.rng() * opts.length)];
    o.act();
    choose(w, 'Accept mission');
    log.push(`  t=${Math.round(c.time)}s  took "${c.quest.title}" L${c.quest.level}  gold=${c.gold} up=${JSON.stringify(c.up)} slots=${c.slots}`);
  }
  if (w.dialog) choose(w, 'Launch');
  w.dialog = null;
}

export function playCampaign({ skill = 'ok', origin = 'adventurers', seed = 1, maxT = 5400, verbose = false }) {
  const w = createWorld(seed);
  const c = newCampaign(origin);
  startCampaign(w, c);
  const bot = makeBot(skill, seed);
  const log = [];
  const home = planetById(w, c.lastPlanet);
  let lastDone = 0, enc = 0;
  let spins = 0, lastT = -1;
  while (c.time < maxT && !c.won) {
    if (c.time === lastT) { if (++spins > 500) throw new Error('stuck at t=' + c.time + ' dialog=' + (w.dialog ? w.dialog.id + ':' + w.dialog.options.map((o) => o.label + (o.disabled ? '(x)' : '')).join('|') : 'none') + ' quest=' + (c.quest ? c.quest.title : 'none') + ' gold=' + c.gold + ' rep=' + JSON.stringify(c.rep)); } else { spins = 0; lastT = c.time; }
    if (w.dialog) {
      const d = w.dialog;
      if (d.id === 'enc') { enc++; const en = d.options.filter((o) => !o.disabled); en[Math.floor(w.rng() * en.length)].act(); } else if (d.id === 'victory') break;
      else if (d.id === 'planet' || pick(w, 'Pay') || pick(w, 'Leave')) dock(w, log);
      else d.options[0].act();
      continue;
    }
    const p = w.player, q = c.quest;
    // where are we headed?
    let goalPlanet = null;
    if (!q) {
      // stay loyal to the home faction; if it has gone hostile, find a friendlier port
      const ok = w.planets.filter((pl) => pl.faction === home.faction && c.rep[pl.faction] >= TUNE.hostileRep);
      const pool = ok.length ? ok : w.planets.filter((pl) => c.rep[pl.faction] >= TUNE.hostileRep);
      goalPlanet = (pool.length ? pool : w.planets).reduce((a, b) => (Math.hypot(a.x - p.x, a.y - p.y) < Math.hypot(b.x - p.x, b.y - p.y) ? a : b));
    } else if (q.type === 'delivery') goalPlanet = planetById(w, q.dest);
    bot.goal = goalPlanet; bot.goalR = goalPlanet ? goalPlanet.radius + 380 : 0;
    if (p.alive) {
      const tgt = goalPlanet || (q && planetById(w, q.anchor));
      const pt = goalPlanet || (q ? questPoint(w, q) : null);
      if (tgt && pt && Math.hypot(pt.x - p.x, pt.y - p.y) > 3500 && Math.hypot(tgt.x - pt.x, tgt.y - pt.y) < 2600 && !warpBlocked(w)) warpTo(w, tgt);
      if (goalPlanet && w.nearPlanet === goalPlanet && canHail(w) && Math.hypot(p.vx, p.vy) < 260) { hail(w); continue; }
    }
    applyCrew(w, botControls(w, bot, DT), DT);
    stepWorld(w, DT);
    updateCampaign(w, DT);
    w.events.length = 0;
    if (c.questsDone !== lastDone) { lastDone = c.questsDone; log.push(`  t=${Math.round(c.time)}s  DONE #${c.questsDone}  gold=${c.gold} deaths=${c.deaths} rep=${JSON.stringify(c.rep)}`); }
  }
  if (verbose) console.log(log.join('\n'));
  return { won: c.won, time: Math.round(c.time), quests: c.questsDone, deaths: c.deaths, gold: c.gold, kills: c.kills, enc, up: c.up, hull: c.hull };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [skill = 'ok', origin = 'adventurers', runs = '3'] = process.argv.slice(2);
  for (let i = 0; i < Number(runs); i++) {
    const r = playCampaign({ skill, origin, seed: 100 + i * 13, verbose: i === 0 });
    console.log(JSON.stringify(r));
  }
}
