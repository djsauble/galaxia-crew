// Headless crew (90 4.12, D27): the bot's controls, a dialog driver that presses option keys (90 7.3), the
// shopping policy of 20 9.3 through the 40 5.13 key sequences, travel between planets, and the harness hail and
// warp that the crew's act flags do in the browser. Now and then, between two jobs, the crew makes a trip to a wild world
// (91 §5) and scans a place or two. Used by tests/campaign.mjs, the dev pages and ?auto=.
import { makeRng } from './util.js';
import { FACTIONS, LINES } from './data.js';
import { HULLS } from './hulldata.js';
import { TECH_GRID, techPrice } from './techdata.js';
import { planetById } from './world.js';
import { wildHint } from './wilds.js';
import { hail, canHail, warpTo, warpBlocked, tierOf, priceAt } from './campaign.js';
import { missionHint } from './missions.js';
import { choose, walk } from './dialogs.js';
import { makeBot, botControls } from './bots.js';

const RESERVE = 60; // gold the shopper never spends below (20 9.3)
const ORDER = ['defense', 'gun', 'heavy', 'drive']; // tech purchase order (20 9.3 step 4)
const HULL_LIST = Object.values(HULLS);
const HAIL_SPEED = 260; // the harness hails only below this speed (30 §6 `hail`)
// A mission that will not go is abandoned at the next planet: after this many failed attempts, seconds held, or
// seconds on one stage and attempt with nothing changing; story chapters get more of each. After giving up a
// chapter the crew flies SIDE_JOBS side missions (gold, upgrades) before it takes the chapter again.
const GIVE_UP = { fails: 4, secs: 1500, stall: 600, storyFails: 8, storySecs: 3600, storyStall: 900 };
const SIDE_JOBS = 2;
// Trips to the wild worlds: the first after `first` missions, then every `gap`; at most `sites` places or `secs` seconds a
// trip; only with a cell to spare and a hull above `fit`, and home again below `weak` or after `idle` seconds with nothing to do.
const TRIP = { first: 2, gap: 2, sites: 2, secs: 180, fit: 0.6, weak: 0.3, idle: 9 };

const optOf = (w, key) => (w.dialog ? w.dialog.options.find((o) => o.key === key) : null);
const has = (w, key) => { const o = optOf(w, key); return !!o && !o.disabled; };
const at = (w, id) => !!w.dialog && w.dialog.id === id;
const fitted = (rec) => LINES.reduce((n, l) => n + (rec.tech[l] ? 1 : 0), 0);
const techLine = (c) => LINES.map((l) => { const t = c.ships[c.hull].tech[l]; return t ? `${t.id}${t.mk}` : '-'; }).join(',');

// loyal: the side the crew works for until it pledges (default: the faction of the planet it starts at).
// encounter: 'random' picks any enabled encounter option; 'pay' prefers paying, then gifts, then talk.
export function makeAutopilot({ skill = 'ok', seed = 1, loyal = null, shop = true, encounter = 'random' } = {}) {
  return {
    bot: makeBot(skill, seed), rng: makeRng((seed >>> 0) * 4 + 7), loyal, shop, encounter,
    log: [], done: false, enc: 0, spins: 0, forced: 0,
    uid: null, heldT: 0, quit: null, // the mission held, how long it has been held, one to abandon
    stallKey: '', stallT: 0, sideFirst: 0, seenDone: 0, // stage-and-attempt timer; side jobs owed before a story retry
    lastDock: null, restT: 0, // the planet docked at last; a pause before docking there again with no job
    deaths: 0, towT: 0, // after a tow, a short window to dock and shop before trying again
    trip: null, tripAt: TRIP.first, finds: 0, events: 0, // the trip under way ({ world, t, idle, finds, deaths }), missions done before the next; counters
  };
}

// ---------------------------------------------------------------- what to buy (20 9.3)

const homeOf = (c, ap) => c.ally || ap.loyal;

// The cheapest hull of the next class the crew may buy at its standing (class 2: FRIENDLY with its maker;
// class 3: the ally's flagship), or null. Ties go to the home side's hull.
function nextHull(w, ap) {
  const c = w.c, k = HULLS[c.hull].cls;
  if (k >= 3) return null;
  let best = null, bestPrice = Infinity;
  for (const h of HULL_LIST) {
    if (!h.playable || h.cls !== k + 1 || c.ships[h.id]) continue;
    const t = tierOf(c, h.faction);
    if (h.cls === 2 ? t !== 'FRIENDLY' && t !== 'ALLIED' : c.ally !== h.faction) continue;
    const yard = planetById(w, h.soldAt[0]);
    if (!yard) continue;
    const price = priceAt(c, yard, 'hull', h.price);
    if (price < bestPrice || (price === bestPrice && h.faction === homeOf(c, ap))) { best = { h, yard, price }; bestPrice = price; }
  }
  return best;
}

// Back to the hub through each node's no-change exit (40 5.1 rule 8). false when the dialog closed instead.
function toHub(w) {
  for (let i = 0; i < 6 && w.dialog && w.dialog.id !== 'hub'; i++) {
    const d = w.dialog, o = d.back != null ? d.options[d.back] : null;
    if (o && !o.disabled) choose(w, o.key); else w.dialog = null;
  }
  return at(w, 'hub');
}

// Presses an option that may open a confirm pop-up, and confirms it (techConfirm, yardConfirm, abandonConfirm).
function pressAndConfirm(w, key, confirmId) {
  if (!choose(w, key)) return false;
  if (at(w, confirmId)) return choose(w, 'yes');
  return true;
}

// Stores (20 9.3 step 1): repair; rations to 6; cells to 2 (3 in a class 2 or 3 hull); fill ordnance if enabled.
function stores(w) {
  const c = w.c;
  if (!choose(w, 'stores')) return;
  choose(w, 'repair');
  for (let i = 0; i < 20 && c.rations < 6; i++) if (!choose(w, 'ration')) break;
  const cells = HULLS[c.hull].cls > 1 ? 3 : 2;
  for (let i = 0; i < 6 && c.cells < cells; i++) if (!choose(w, 'cell')) break;
  choose(w, 'ordFill');
  toHub(w);
}

// Shipyard (step 2): the highest-class enabled hull above the one flown, if gold - price >= reserve. A hull the
// crew bought gets at least one item fitted before the next one is bought.
function shipyard(w, ap, pl) {
  const c = w.c, rec = c.ships[c.hull], cls = HULLS[c.hull].cls;
  if (!has(w, 'yard') || cls >= 3 || (rec.paid > 0 && fitted(rec) === 0)) return;
  if (!choose(w, 'yard')) return;
  const sale = (w.dialog.data && Array.isArray(w.dialog.data.sale)) ? w.dialog.data.sale : [];
  let best = null;
  for (const o of w.dialog.options) {
    const h = o.key.startsWith('hull:') && !o.disabled ? HULLS[o.key.slice(5)] : null;
    if (!h || h.cls <= cls) continue;
    const row = sale.find((x) => x.optKey === o.key);
    const cost = Number.isFinite(o.cost) ? o.cost : row && Number.isFinite(row.price) ? row.price : priceAt(c, pl, 'hull', h.price);
    if (c.gold - cost < RESERVE) continue;
    if (!best || h.cls > best.h.cls || (h.cls === best.h.cls && cost < best.cost)) best = { key: o.key, h, cost };
  }
  if (best && pressAndConfirm(w, best.key, 'yardConfirm') && c.hull === best.h.id) {
    ap.log.push(`  t=${Math.round(c.time)}s  bought the ${best.h.name} (${best.h.id}) gold=${c.gold}`);
  }
  toHub(w);
}

// What a buy:<line> would cost here: the option's cost, else the cell's price, else the price rule (40 5.6).
function buyCost(w, line, pl) {
  const o = optOf(w, `buy:${line}`);
  if (o && Number.isFinite(o.cost)) return o.cost;
  const cell = cellOf(w, line);
  if (cell && Number.isFinite(cell.price)) return cell.price;
  const c = w.c, t = c.ships[c.hull].tech[line], id = TECH_GRID[line][pl.faction];
  const mk = t && t.id === id ? t.mk + 1 : 1;
  return mk > 3 ? Infinity : priceAt(c, pl, 'tech', techPrice(line, mk, HULLS[c.hull].cls));
}
function cellOf(w, line) {
  const lines = w.dialog && w.dialog.data && w.dialog.data.lines;
  const row = Array.isArray(lines) ? lines.find((r) => r.line === line) : null;
  return row && Array.isArray(row.cells) ? row.cells.find((x) => x.optKey === `buy:${line}`) : null;
}
// This planet sells the next mark on that line (the purchase may still be unaffordable).
function sells(w, line) {
  const o = optOf(w, `buy:${line}`);
  if (!o) return false;
  const cell = cellOf(w, line);
  return cell ? cell.state === 'buy' : !o.disabled;
}

// Tech (steps 3 and 4): nothing while saving for the next hull with three lines fitted; otherwise defense, gun,
// heavy, drive while gold - price >= reserve: breadth first on class 1 and 2 hulls, depth first on a flagship.
// Never a strip, so a line holding another faction's item stays as it is.
function techBay(w, ap, pl) {
  const c = w.c;
  if (!choose(w, 'tech')) return;
  const rec = () => c.ships[c.hull];
  const mkOf = (line) => { const t = rec().tech[line]; return t ? t.mk : 0; };
  const open = (line) => { const t = rec().tech[line]; return !t || t.id === TECH_GRID[line][pl.faction]; };
  const target = nextHull(w, ap);
  const buy = (line) => {
    if (!at(w, 'tech') || (target && fitted(rec()) >= 3)) return false;
    const o = optOf(w, `buy:${line}`), cost = buyCost(w, line, pl);
    if (!o || o.disabled || c.gold - cost < RESERVE) return false;
    const before = c.gold, mk = mkOf(line) + 1;
    const ok = pressAndConfirm(w, o.key, 'techConfirm') && c.gold < before;
    if (!at(w, 'tech')) { toHub(w); if (!choose(w, 'tech')) return false; }
    if (ok) ap.log.push(`  t=${Math.round(c.time)}s  fitted ${rec().tech[line].id} Mk ${mk} at ${pl.id} gold=${c.gold}`);
    return ok;
  };
  if (HULLS[c.hull].cls >= 3) {
    // depth first: each line as high as this planet sells it before the next; stop to save for a mark it sells
    for (const line of ORDER) {
      while (sells(w, line) && buy(line)) { /* the next mark */ }
      if (sells(w, line)) break;
    }
  } else {
    for (let mk = 1; mk <= 3; mk++) {
      if (mk > 1 && ORDER.some((l) => open(l) && mkOf(l) < mk - 1)) break; // breadth first
      for (const line of ORDER) if (open(line) && mkOf(line) === mk - 1) buy(line);
    }
  }
  toHub(w);
}

// ---------------------------------------------------------------- missions (40 5.13)

// A held mission that will not go: too many failed attempts, held for too long, or stuck on one stage.
function giveUp(m, ap) {
  const story = m.story > 0;
  return (m.fails || 0) >= (story ? GIVE_UP.storyFails : GIVE_UP.fails) || ap.heldT >= (story ? GIVE_UP.storySecs : GIVE_UP.secs)
    || ap.stallT >= (story ? GIVE_UP.storyStall : GIVE_UP.stall);
}

// Abandon the mission marked to quit: missions, abandon, yes.
function abandon(w, ap) {
  const c = w.c, m = c.mission;
  if (!m || ap.quit !== m.uid || !choose(w, 'missions')) return;
  if (pressAndConfirm(w, 'abandon', 'abandonConfirm') && !c.mission) {
    ap.log.push(`  t=${Math.round(c.time)}s  abandoned "${m.title}" (${m.tpl}) on stage ${m.stage + 1} after ${(m.fails || 0) + 1} tries`);
    if (m.story > 0) ap.sideFirst = SIDE_JOBS;
    ap.quit = null; ap.uid = null;
  }
  toHub(w);
}

// Take a job at a planet of the home side: the story chapter if it is offered (unless side jobs are owed after
// giving one up), else the planet's signature, else offer:0 (else the first enabled offer); then accept.
function takeMission(w, ap, pl) {
  const c = w.c, home = homeOf(c, ap);
  const away = pl.faction !== home && tierOf(c, home) !== 'HOSTILE'; // a home side that shoots on sight: work for anyone
  if (c.mission || away || !choose(w, 'missions')) return;
  if (at(w, 'board')) {
    const offers = (w.dialog.data && w.dialog.data.offers) || [];
    const offer = (o) => offers[Number(o.key.slice(6))] || {};
    const open = w.dialog.options.filter((o) => o.key.startsWith('offer:') && !o.disabled && !(ap.sideFirst > 0 && offer(o).story > 0));
    const pick = open.find((o) => offer(o).story > 0) || open.find((o) => offer(o).tag === 'signature')
      || open.find((o) => o.key === 'offer:0') || open[0];
    if (pick && choose(w, pick.key) && at(w, 'brief')) choose(w, 'accept');
    const m = c.mission;
    if (m) ap.log.push(`  t=${Math.round(c.time)}s  took "${m.title}" (${m.tpl}) L${m.level} at ${pl.id} gold=${c.gold} hull=${c.hull} tech=${techLine(c)}`);
  }
  toHub(w);
}

// ---------------------------------------------------------------- docked: the hub (40 5.13)

// The whole visit, by key: the oath, stores, shipyard, tech bay, abandon or take a mission, launch.
export function shopAt(w, ap, planet) {
  const c = w.c, pl = planet || (w.dialog && planetById(w, w.dialog.planet));
  if (!c || !pl || !w.dialog) return;
  ap.lastDock = pl.id;
  if (has(w, 'oath') && (!ap.loyal || ap.loyal === pl.faction)) {
    if (walk(w, ['oath', 'swear', 'a', 'ok'])) ap.log.push(`  t=${Math.round(c.time)}s  PLEDGED to ${pl.faction} at ${pl.id} after ${c.missionsDone} missions`);
  }
  if (ap.shop) {
    if (toHub(w)) stores(w);
    if (toHub(w)) shipyard(w, ap, pl);
    if (toHub(w)) techBay(w, ap, pl);
  }
  if (toHub(w)) abandon(w, ap);
  if (toHub(w)) takeMission(w, ap, pl);
  if (!c.mission) ap.restT = 20; // nothing taken here: do not dock again at once
  if (toHub(w)) choose(w, 'launch');
  if (w.dialog) { ap.forced++; w.dialog = null; }
}

// ---------------------------------------------------------------- every other node, by key

function encounter(w, ap, no = null) { // no: the key of the option that does nothing (a wild place, a planet event)
  const en = w.dialog.options.filter((o) => !o.disabled && o.key !== no);
  let o = null;
  if (ap.encounter === 'pay') o = en.find((x) => x.kind === 'pay') || en.find((x) => x.kind === 'gift') || en.find((x) => x.kind === 'talk') || en[0];
  else if (en.length) o = en[Math.floor(ap.rng() * en.length)];
  if (!no) ap.enc++;
  if (!o || !choose(w, o.key)) w.dialog = null;
  return o ? o.key : null;
}

function driveDialog(w, ap) {
  const d = w.dialog;
  switch (d.id) {
    case 'hub': shopAt(w, ap, planetById(w, d.planet)); break;
    case 'enc': encounter(w, ap); break;
    case 'site': {
      const key = encounter(w, ap, 'leave');
      ap.finds++;
      ap.log.push(`  t=${Math.round(w.c.time)}s  explored ${d.data.wild}: ${d.data.site} ${key} gold=${w.c.gold}`);
      break;
    }
    case 'event': {
      const key = encounter(w, ap, 'skip');
      ap.events++;
      ap.log.push(`  t=${Math.round(w.c.time)}s  event at ${d.planet}: ${d.data.event} ${key} gold=${w.c.gold}`);
      break;
    }
    case 'fine': if (!choose(w, 'pay')) choose(w, 'leave'); break;
    case 'victory': ap.done = true; choose(w, 'keep'); break;
    case 'pledge1': if (!(ap.loyal === null || ap.loyal === d.data?.faction) || !choose(w, 'swear')) choose(w, 'later'); break;
    case 'pledge2': if (!choose(w, 'a')) choose(w, 'back'); break;
    default: { // welcome, pledge3, a mission's talk node, chat, service...: the no-change exit (40 5.1 rule 8)
      const o = d.back != null ? d.options[d.back] : d.options.find((x) => !x.disabled);
      if (!o || !choose(w, o.key)) w.dialog = null;
    }
  }
  // a node that keeps coming back is closed by force (never seen with the 7.1 contract; counted for the harness)
  if (w.dialog && ++ap.spins > 40) { ap.forced++; ap.spins = 0; w.dialog = null; }
}

// ---------------------------------------------------------------- travel

// The nearest planet that will have us (giving up a mission, or nowhere at home will).
function nearestOk(w, c) {
  const p = w.player;
  let best = null, bd = Infinity;
  for (const pl of w.planets) {
    if (tierOf(c, pl.faction) === 'HOSTILE') continue;
    const d = Math.hypot(pl.x - p.x, pl.y - p.y);
    if (d < bd) { bd = d; best = pl; }
  }
  return best;
}

// Where to dock next (40 5.13 travel): any friendly planet to drop a mission; the yard world once the next
// hull is affordable; else the home side's planets in turn (the start planet first), so both its lab and its
// shipyard get visited.
function dockGoal(w, ap) {
  const c = w.c;
  if (c.mission) return nearestOk(w, c);
  const next = nextHull(w, ap);
  const rec = c.ships[c.hull];
  if (next && c.gold >= next.price + RESERVE && !(rec.paid > 0 && fitted(rec) === 0) && tierOf(c, next.yard.faction) !== 'HOSTILE') return next.yard;
  const f = homeOf(c, ap);
  const mine = (FACTIONS[f] ? FACTIONS[f].planets : []).map((id) => planetById(w, id)).filter((pl) => pl && tierOf(c, pl.faction) !== 'HOSTILE');
  if (!mine.length) return nearestOk(w, c);
  if (!ap.lastDock) return mine.find((pl) => pl.id === c.lastPlanet) || mine[0];
  return mine.find((pl) => pl.id !== ap.lastDock) || mine[0];
}

// The trip under way (started here when it is time for one), or null. In a reference scenario (c.encT out of reach) only the
// world the crew stands at counts, so a staged fight is never left for a walk. The world of the last rumour first, then the nearest
// with a place left to see.
function tripOf(w, ap, dt) {
  const c = w.c, p = w.player;
  const t = ap.trip;
  if (t) {
    t.t += dt;
    t.hint = wildHint(w, t.world);
    t.idle = t.hint ? 0 : t.idle + dt;
    const fight = !!t.hint && t.hint.targets.length > 0;
    if (c.deaths !== t.deaths || c.mission || t.idle > TRIP.idle || (!fight && (ap.finds - t.finds >= TRIP.sites || t.t > TRIP.secs || p.hp < TRIP.weak * p.maxHp)) || t.t > 2 * TRIP.secs) ap.trip = null;
    return ap.trip;
  }
  if (c.mission || c.missionsDone < ap.tripAt || c.cells < 1 || (c.encT > 1e6 && !w.nearWild) || !p.alive || p.hp < TRIP.fit * p.maxHp || w.hostilesNear) return null;
  let best = null, bd = Infinity;
  for (const b of w.wilds) {
    if (!b.sites.some((s) => !s.done || s.again)) continue;
    const d = b.sites.some((s) => s.id === c.wild.lead) ? 0 : far(p, b);
    if (d < bd) { bd = d; best = b; }
  }
  if (!best) return null;
  ap.tripAt = c.missionsDone + TRIP.gap;
  ap.trip = { world: best, t: 0, idle: 0, finds: ap.finds, deaths: c.deaths, hint: wildHint(w, best) };
  return ap.trip;
}

const speed = (p) => Math.hypot(p.vx, p.vy);
const far = (p, q) => Math.hypot(q.x - p.x, q.y - p.y);

// Controls for one sim step, or null when this call drove a dialog or docked instead (do not step then).
export function autopilotStep(w, ap, dt) {
  const c = w.c, bot = ap.bot;
  if (!c) { bot.goal = null; bot.hint = undefined; return botControls(w, bot, dt); } // the firing range: fly and fight
  if (!ap.loyal) { const start = planetById(w, c.lastPlanet); ap.loyal = c.ally || (start ? start.faction : 'plush'); }
  if (w.dialog) { driveDialog(w, ap); return null; }
  ap.spins = 0;
  const p = w.player, m = c.mission;
  // the mission held: how long, how long on this stage and attempt, and whether to give it up at the next planet
  if (c.missionsDone > ap.seenDone) { ap.sideFirst = Math.max(0, ap.sideFirst - (c.missionsDone - ap.seenDone)); ap.seenDone = c.missionsDone; }
  if (!m) { ap.uid = null; ap.heldT = 0; ap.quit = null; ap.stallT = 0; } else {
    if (m.uid !== ap.uid) { ap.uid = m.uid; ap.heldT = 0; }
    const key = `${m.uid}:${m.stage}:${m.fails}`;
    if (key !== ap.stallKey) { ap.stallKey = key; ap.stallT = 0; }
    ap.heldT += dt; ap.stallT += dt;
    if (ap.quit !== m.uid && giveUp(m, ap)) ap.quit = m.uid;
  }
  if (c.deaths !== ap.deaths) { ap.deaths = c.deaths; ap.towT = 6; }
  ap.restT -= dt;
  const trip = p ? tripOf(w, ap, dt) : null;
  if (trip) {
    bot.hint = trip.hint; bot.goal = null; bot.goalR = 0;
    if (far(p, trip.world) > 3500 && !warpBlocked(w)) warpTo(w, trip.world);
    return botControls(w, bot, dt);
  }
  const follow = !!m && ap.quit !== m.uid; // fly the mission from its hint (30 §6), else ignore it
  const goal = follow ? null : dockGoal(w, ap);
  bot.hint = follow ? undefined : null;
  bot.goal = goal; bot.goalR = goal ? goal.radius + 380 : 0;
  if (p && p.alive) {
    const hint = follow ? missionHint(w) : null;
    if (hint) {
      // a deliver stage: press hail at its planet; a far stage: warp where the hint says (30 §6 travel, hail)
      if (hint.hail && w.nearPlanet && w.nearPlanet.id === hint.hail && canHail(w) && speed(p) < HAIL_SPEED && hail(w)) return null;
      const to = hint.warpTo ? planetById(w, hint.warpTo) : null;
      if (to && !warpBlocked(w)) warpTo(w, to);
    }
    // just towed: dock at the planet we were dropped at and shop before trying again
    if (ap.towT > 0) {
      ap.towT -= dt;
      const pl = w.nearPlanet;
      if (pl && canHail(w) && tierOf(c, pl.faction) !== 'HOSTILE' && hail(w)) { ap.towT = 0; return null; }
    }
    if (goal) {
      if (far(p, goal) > 3500 && !warpBlocked(w)) warpTo(w, goal);
      const rest = ap.restT > 0 && goal.id === ap.lastDock && !m;
      if (!rest && w.nearPlanet === goal && canHail(w) && speed(p) < HAIL_SPEED && hail(w)) return null;
    }
  }
  return botControls(w, bot, dt);
}
