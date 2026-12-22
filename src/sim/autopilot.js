// Headless crew: the bot's controls, a dialog driver that presses option keys, the shopping policy of 20 9.3
// through the 40 5.13 key sequences, and harness hail, warp and travel. Used by tests/campaign.mjs and ?auto=.
import { LINES } from './data.js';
import { HULLS } from './hulldata.js';
import { TECH_GRID } from './techdata.js';
import { planetById } from './world.js';
import {
  hail, canHail, warpTo, warpBlocked, tierOf, priceAt, techOffer, fittedLines, rationCap, cellCap, questPoint,
} from './campaign.js';
import { missionHint } from './missions.js';
import { choose, walk } from './dialogs.js';
import { makeBot, botControls } from './bots.js';

const RESERVE = 60;
const HULL_LIST = Object.values(HULLS);
const has = (w, key) => !!(w.dialog && w.dialog.options.some((o) => o.key === key && !o.disabled));
const optOf = (w, key) => w.dialog && w.dialog.options.find((o) => o.key === key);

// loyal: the faction whose planets the crew calls home (default: the faction of the planet it starts at).
export function makeAutopilot({ skill = 'ok', seed = 1, loyal = null, shop = true, encounter = 'random' } = {}) {
  return { bot: makeBot(skill, seed), loyal, shop, encounter, enc: 0, log: [], done: false, hop: 0, spins: 0, home: null, homeT: 0 };
}

// ---------------------------------------------------------------- what to buy (20 9.3)

// The cheapest hull of the next class the crew may buy at its standing, or null.
function nextHull(c) {
  const k = HULLS[c.hull].cls;
  if (k >= 3) return null;
  let best = null;
  for (const h of HULL_LIST) {
    if (h.cls !== k + 1 || c.ships[h.id]) continue;
    const f = h.faction;
    const ok = h.cls === 2 ? (tierOf(c, f) === 'FRIENDLY' || tierOf(c, f) === 'ALLIED') : c.ally === f;
    if (ok && (!best || h.price < best.price)) best = h;
  }
  return best;
}

const saving = (c) => !!nextHull(c) && fittedLines(c) >= 3;

// Tech: defense, gun, heavy, drive; breadth first on class 1 and 2, depth first on class 3; never strips.
function buyTech(w, ap, pl) {
  const c = w.c;
  if (!choose(w, 'tech')) return;
  const order = ['defense', 'gun', 'heavy', 'drive'];
  const affordable = (line) => { const o = techOffer(c, pl, line); return !o.why && c.gold - o.price >= RESERVE; };
  const buy = (line) => { if (saving(c) || !affordable(line)) return false; const before = c.gold; return choose(w, `buy:${line}`) && c.gold < before; };
  const mkOf = (line) => { const t = c.ships[c.hull].tech[line]; return t ? t.mk : 0; };
  // a line already committed to another faction's item can never be served here (the bot never strips)
  const open = (line) => { const t = c.ships[c.hull].tech[line]; return !t || t.id === TECH_GRID[line][pl.faction]; };
  if (HULLS[c.hull].cls >= 3) {
    for (const line of order) while (buy(line)) { /* as high as this planet sells it */ }
  } else {
    for (let mk = 1; mk <= 3; mk++) {
      // breadth first: no mark m until every line this planet could serve has mark m - 1
      if (mk > 1 && order.some((l) => open(l) && mkOf(l) < mk - 1)) break;
      for (const line of order) if (mkOf(line) === mk - 1) buy(line);
    }
  }
  choose(w, 'back');
}

// Docked at the hub: the oath, stores, shipyard, tech, a mission, launch (40 5.13).
export function shopAt(w, ap, planet) {
  const c = w.c, pl = planet || planetById(w, w.dialog.planet);
  if (!pl) { w.dialog = null; return; }
  if (has(w, 'oath') && (!ap.loyal || ap.loyal === pl.faction)) walk(w, ['oath', 'swear', 'a', 'ok']);
  if (ap.shop) {
    if (choose(w, 'stores')) {
      choose(w, 'repair');
      for (let i = 0; i < 20 && c.rations < Math.min(6, rationCap(c)); i++) if (!choose(w, 'ration')) break;
      const cells = HULLS[c.hull].cls > 1 ? 3 : 2;
      for (let i = 0; i < 6 && c.cells < Math.min(cells, cellCap(c)); i++) if (!choose(w, 'cell')) break;
      choose(w, 'ordFill');
      choose(w, 'back');
    }
    if (has(w, 'yard') && choose(w, 'yard')) {
      let best = null;
      for (const o of w.dialog.options) {
        if (!o.key.startsWith('hull:') || o.disabled) continue;
        const h = HULLS[o.key.slice(5)];
        if (h.cls <= HULLS[c.hull].cls) continue; // only ever a step up the ladder
        if (c.gold - o.cost >= RESERVE && (!best || h.cls > HULLS[best.key.slice(5)].cls)) best = o;
      }
      if (best) { choose(w, best.key); ap.log.push(`  t=${Math.round(c.time)}s  bought ${c.hull} gold=${c.gold}`); }
      choose(w, 'back');
    }
    buyTech(w, ap, pl);
  }
  if (!c.quest && !c.mission && choose(w, 'missions')) {
    const offers = w.dialog.options.filter((o) => o.key.startsWith('offer:') && !o.disabled);
    if (offers.length) {
      const star = offers.find((o) => o.tone === 'star');
      const o = star || offers[Math.floor(w.rng() * offers.length)];
      choose(w, o.key);
      choose(w, 'accept');
      const q = c.quest;
      if (q) ap.log.push(`  t=${Math.round(c.time)}s  took "${q.title}" L${q.level} at ${pl.id}  gold=${c.gold} hull=${c.hull} tech=${techLine(c)}`);
    }
    if (w.dialog && w.dialog.id !== 'hub') choose(w, 'back');
  }
  if (w.dialog && w.dialog.id === 'hub') choose(w, 'launch');
  w.dialog = null;
}

const techLine = (c) => LINES.map((l) => { const t = c.ships[c.hull].tech[l]; return t ? `${t.id}${t.mk}` : '-'; }).join(',');

// ---------------------------------------------------------------- dialogs by key

function driveDialog(w, ap) {
  const d = w.dialog, c = w.c;
  switch (d.id) {
    case 'enc': {
      ap.enc++;
      const en = d.options.filter((o) => !o.disabled);
      const o = ap.encounter === 'pay' ? (en.find((x) => x.kind === 'pay') || en[0]) : en[Math.floor(w.rng() * en.length)];
      o.act();
      break;
    }
    case 'victory': ap.done = true; choose(w, 'keep'); break;
    case 'welcome': choose(w, 'ok'); break;
    case 'fine': if (!choose(w, 'pay')) choose(w, 'leave'); break;
    case 'hub': shopAt(w, ap, planetById(w, d.planet)); break;
    case 'pledge1': if (!choose(w, 'swear')) choose(w, 'later'); break;
    case 'pledge2': if (!choose(w, 'a')) choose(w, 'back'); break;
    case 'pledge3': choose(w, 'ok'); break;
    default: {
      const o = d.back != null ? d.options[d.back] : d.options.find((x) => !x.disabled);
      if (o && !o.disabled) o.act(); else w.dialog = null;
    }
  }
  if (w.dialog === d) { if (++ap.spins > 20) w.dialog = null; } else ap.spins = 0;
}

// ---------------------------------------------------------------- travel

// Where to go with no job: loyal planets (alternating lab and yard), the yard world when the next hull is
// affordable, and any planet that will have us if the home side turned hostile.
function homeGoal(w, ap) {
  const c = w.c, p = w.player;
  const f = c.ally || ap.loyal;
  const target = nextHull(c);
  if (target && c.gold >= priceAt(c, planetById(w, target.soldAt[0]), 'hull', target.price) + RESERVE) {
    const yard = planetById(w, target.soldAt[0]);
    if (tierOf(c, yard.faction) !== 'HOSTILE') return yard;
  }
  const mine = w.planets.filter((pl) => pl.faction === f && tierOf(c, pl.faction) !== 'HOSTILE');
  if (mine.length) {
    const i = ap.hop % mine.length;
    return mine[i].id === c.lastPlanet && mine.length > 1 ? mine[(i + 1) % mine.length] : mine[i];
  }
  const ok = w.planets.filter((pl) => tierOf(c, pl.faction) !== 'HOSTILE');
  const pool = ok.length ? ok : w.planets;
  let best = pool[0];
  for (const pl of pool) if (Math.hypot(pl.x - p.x, pl.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y)) best = pl;
  return best;
}

const GP = { x: 0, y: 0 };

// Controls for one sim step, or null when this call handled a dialog or a hail instead (do not step then).
export function autopilotStep(w, ap, dt) {
  const c = w.c;
  if (!c) return botControls(w, ap.bot, dt); // the firing range: no planets to visit, no shopping, just fly and fight
  if (!ap.loyal) { const start = planetById(w, c.lastPlanet); ap.loyal = start ? start.faction : 'plush'; }
  if (w.dialog) { driveDialog(w, ap); return null; }
  const p = w.player, q = c.quest, bot = ap.bot;
  // where are we headed? (the bot flies there whenever nothing needs shooting)
  let goalPlanet = null, pt = null;
  const hint = missionHint(w);
  if (hint && hint.point) pt = hint.point;
  else if (!q) {
    // the home goal is re-chosen once a second (and after every dock), not every tick
    if ((ap.homeT -= dt) <= 0 || !ap.home) { ap.homeT = 1; ap.home = homeGoal(w, ap); }
    goalPlanet = ap.home;
  }
  else if (q.type === 'delivery') goalPlanet = planetById(w, q.dest);
  else pt = questPoint(w, q, GP);
  if (goalPlanet) pt = goalPlanet;
  bot.goal = pt; bot.goalR = goalPlanet ? goalPlanet.radius + 380 : 250;
  if (p.alive) {
    const tgt = goalPlanet || (q && q.anchor ? planetById(w, q.anchor) : null);
    if (tgt && pt && Math.hypot(pt.x - p.x, pt.y - p.y) > 3500 && Math.hypot(tgt.x - pt.x, tgt.y - pt.y) < 2600 && !warpBlocked(w)) warpTo(w, tgt);
    if (goalPlanet && w.nearPlanet === goalPlanet && canHail(w) && Math.hypot(p.vx, p.vy) < 260 && hail(w)) { ap.hop++; ap.home = null; return null; }
    if (hint && hint.hail && w.nearPlanet && canHail(w) && hail(w)) return null;
  }
  return botControls(w, bot, dt);
}
