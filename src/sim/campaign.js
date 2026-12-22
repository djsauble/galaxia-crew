// Campaign: the crew's persistent state and its per-tick upkeep (40 §1 to §3, §8, §11, 12.2): reputation and
// tiers, patrols and backup, kill gold, the hangar's player ship and the wingman, docking, warp, the tow, mission
// settlement, story gating, the pledge and the win. Missions run in missions.js (which calls settleMission and
// dropMission), planet menus live in dialogs.js and shopnodes.js, encounters in encounters.js, coaching in tips.js
// and saves in save.js. The wild worlds are wilds.js and the little adventures on the dock planetevents.js (91 §5).
import { TAU, clamp } from './util.js';
import { FACTIONS, FACTION_IDS, PLANETS, TUNE, LINES } from './data.js';
import {
  REP, TIERS, PRICE_TIER, TOW, REFIT, STORY_GAP, PLANET_INFO, NPC_NAMES,
  blankCampaign, tierOfRep, rivalsOf, storyEnemyOf, patrolRow,
} from './campdata.js';
import { HULLS, CLASS } from './hulldata.js';
import { TECH, TECH_GRID, techPrice, ordnanceCap } from './techdata.js';
import { MISSIONS } from './missiondata.js';
import { relicNum } from './wilddata.js';
import { fill, TIER_MSG, PERK_SAY, BANNER, LABEL, MSG, TOW_MSG, MENU, WHY, LINE_LABEL } from './camptext.js';
import { emit, say, floatText, isThreat, stationOff, warpRate } from './core.js';
import { planetById, clearTransients, bodyVel, removeShip } from './world.js';
import { makeShip, refreshStats, resetPower, readyAll } from './ships.js';
import { fillShields, clearStatuses } from './damage.js';
import { shrinkPower } from './crew.js';
import { spawnShip } from './enemies.js';
import { setMode } from './ai.js';
import { updateMission, missionOnHail, missionOnRespawn, missionWarpBlock, missionBusy, storyInit, reviveMission } from './missions.js';
import { hubNode, fineNode, victoryNode, welcomeNode } from './dialogs.js';
import { startEncounter } from './encounters.js';
import { updateWilds, resetWilds } from './wilds.js';
import { planetEvent } from './planetevents.js';
import { tip, tipText, tipsTick, tipsDialog, nudgeSwap } from './tips.js';

export { serialize, deserialize } from './save.js';
export { rivalsOf } from './campdata.js';
export { storyEnemyOf as storyEnemy } from './campdata.js';
export { tip, tipPaced } from './tips.js'; // 40 7.1 and 30 1.2 import tip from here
export { hubNode, talkNode } from './dialogs.js'; // mission talk nodes close into the hub through the campaign (30 1.2)

const PLANET_FACTION = Object.fromEntries(PLANETS.map((p) => [p.id, p.faction]));
const PTAG = Object.fromEntries(PLANETS.map((p) => [p.id, `patrol:${p.id}`]));
const isPatrol = (s) => typeof s.tag === 'string' && s.tag.startsWith('patrol:');
const cls = (c) => HULLS[c.hull].cls;

// Per-world runtime state that is never saved: patrol approach memory, backup patrols, the last dock's notices.
const RT = new WeakMap();
function rt(w) {
  let r = RT.get(w);
  if (!r) RT.set(w, (r = { armed: {}, backup: {}, dock: null }));
  return r;
}
export const dockInfo = (w) => rt(w).dock;

// ---------------------------------------------------------------- state

export const newCampaign = (originId) => blankCampaign(originId);

// The level of trouble the crew is offered: its rank, capped by the class of the hull it flies (20 8.1).
export const missionLevel = (c) => Math.min(c.rank, CLASS.levelCap[HULLS[c.hull].cls - 1]);

export const rationCap = (c) => 6 + 4 * cls(c) + relicNum(c, 'rationRoom');
export const cellCap = (c) => 2 + cls(c) + relicNum(c, 'cellRoom');

// The ship being flown carries a heavy weapon that needs ordnance.
export function heavyUsesOrdnance(c) {
  const h = c.ships[c.hull] && c.ships[c.hull].tech.heavy;
  return !!(h && TECH[h.id] && TECH[h.id].usesOrdnance);
}

// ---------------------------------------------------------------- reputation (40 §2)

export function tierOf(c, f) {
  if (c.ally === f) return 'ALLIED';
  return tierOfRep(c.rep[f]);
}

// 3.1: the oath is on offer (the crew still has to dock at one of f's planets).
export const pledgeReady = (c, f) => !c.ally && !!FACTIONS[f] && c.rep[f] >= REP.trusted && c.doneBy[f] >= REP.trustedMissions;

// Writes a reputation and does everything that follows from it (40 2.3, from the delta line down).
function writeRep(w, f, v, why, quiet) {
  const c = w.c, before = c.rep[f], t0 = tierOf(c, f);
  c.rep[f] = v;
  const delta = v - before;
  if (delta !== 0) emit(w, { type: 'rep', faction: f, delta, why });
  const t1 = tierOf(c, f);
  if (t1 !== t0) {
    const up = TIERS.indexOf(t1) > TIERS.indexOf(t0);
    emit(w, { type: 'repTier', faction: f, from: t0, to: t1 });
    const msg = TIER_MSG[`${t0}>${t1}`];
    if (!quiet && msg) say(w, fill(msg, { F: FACTIONS[f].name }), up ? 'good' : 'warn');
    c.offers = {};
    if (w.player) patrolTeams(w);
    if (up && t1 === 'FRIENDLY') tip(w, 'mk2', 'all', tipText('mk2'));
  }
  pledgeTip(w, f);
  return delta;
}

// Every reputation change but the direct writes goes through here: the ally is pinned, gains are halved (rounded
// up) for a pledged crew until the war is won, and the ceiling is 45 pledged / 60 otherwise. → the real delta.
export function addRep(w, f, n, why = null) {
  const c = w.c;
  if (!FACTIONS[f] || f === c.ally || !Number.isFinite(n) || n === 0) return 0;
  const pledged = !!c.ally && !c.won;
  if (n > 0 && pledged) n = Math.ceil(n * REP.pledgedGainMul);
  const cap = pledged ? REP.capPledged : REP.capFree;
  return writeRep(w, f, clamp(Math.round(c.rep[f] + n), -100, cap), why, false);
}

// A direct write (fine, forged papers, the oath's hits and clamps, peace at the win). quiet skips the tier line.
export function setRep(w, f, v, why = null, quiet = false) {
  if (!FACTIONS[f] || !Number.isFinite(v)) return 0;
  return writeRep(w, f, clamp(Math.round(v), -100, 100), why, quiet);
}

// The first time a faction is ready to offer its oath (after a rep change or a settled mission, 2.3).
function pledgeTip(w, f) {
  if (pledgeReady(w.c, f)) tip(w, `pledge:${f}`, 'all', tipText(`pledge:${f}`));
}

// ---------------------------------------------------------------- story gating (40 3.2) and the board (5.4)

export const storyOpen = (c) => !!c.ally && !c.won && c.story.chapter < 3;
export const storyNeed = (c) => (storyOpen(c) ? Math.max(0, STORY_GAP[c.story.chapter] - c.story.sideSince) : 0);
export const storyReady = (c) => storyOpen(c) && storyNeed(c) === 0;

// The two facts the campaign adds to a planet's board: the state of the story line there, and legend offers.
export function boardRules(c, planet) {
  const f = typeof planet === 'string' ? PLANET_FACTION[planet] : planet && planet.faction;
  return {
    story: f !== c.ally || !storyOpen(c) ? null : storyReady(c) ? 'ready' : 'locked',
    storyNeed: storyNeed(c),
    legend: !!c.won,
  };
}

// ---------------------------------------------------------------- prices (40 4.2)

export function priceAt(c, planet, cat, base) {
  const f = planet.faction, t = tierOf(c, f);
  const k = c.won === f ? PRICE_TIER.HERO : (PRICE_TIER[t] ?? PRICE_TIER.WARY);
  const b = PLANET_INFO[planet.id].bias[cat] ?? 1;
  // a discount won on the dock (planetevents.js) and the Penguin Stamp
  const deal = c.wild && c.wild.deal && c.wild.deal.planet === planet.id ? 1 - c.wild.deal.pct / 100 : 1;
  return Math.max(1, Math.round(base * k * b * deal * relicNum(c, 'price', 1)));
}

export const refitRate = (planet) => (planet && planet.id === 'grizzelda' ? REFIT.forgeRefund : REFIT.refund);

const PLANET_NAME = Object.fromEntries(PLANETS.map((p) => [p.id, p.name]));

// What a buy on a line means at this planet (10 8.3, 40 5.6): this planet's item on that line and the next mark
// the ship lacks, with the first failing purchase rule as why (null when it can be bought).
export function techOffer(c, pl, line) {
  const id = TECH_GRID[line][pl.faction], cur = c.ships[c.hull].tech[line];
  const info = PLANET_INFO[pl.id], tier = tierOf(c, pl.faction);
  const mk = cur && cur.id === id ? cur.mk + 1 : 1;
  const price = mk <= 3 ? priceAt(c, pl, 'tech', techPrice(line, mk, cls(c))) : 0;
  let why = null;
  if (tier === 'WARY' || tier === 'HOSTILE') why = WHY.trust;
  else if (cur && cur.id !== id) why = fill(WHY.line, { LINE: LINE_LABEL[line], other: TECH[cur.id].name });
  else if (mk > 3) why = WHY.max;
  else if (mk >= 2 && info.tech === 'basic') why = fill(WHY.yard, { lab: PLANET_NAME[FACTIONS[pl.faction].lab] });
  else if (mk === 2 && tier === 'NEUTRAL') why = WHY.friendly;
  else if (mk === 3 && tier !== 'ALLIED') why = WHY.allies;
  else if (c.gold < price) why = WHY.gold;
  return { id, mk, price, why };
}

// ---------------------------------------------------------------- the player ship (40 12.2, 20 §2)

// The ship's tech struct from a hangar record: fresh objects, so the sim never holds campaign state.
const lineTech = (t) => (t ? { id: t.id, mk: t.mk } : null);
export function shipTech(rec) {
  const t = rec.tech;
  return { gun: lineTech(t.gun) || { id: 'plasma', mk: 1 }, heavy: lineTech(t.heavy), defense: lineTech(t.defense), drive: lineTech(t.drive) };
}

// Keep the hangar record's hull fraction in step with the ship being flown (saved with the crew).
export function syncHull(c, p) {
  const rec = c.ships[c.hull];
  if (rec && p && p.alive && p.maxHp > 0) rec.hp = clamp(p.hp / p.maxHp, 0.05, 1);
}

// Perk and boost fields on the crew's ship, then the sim's stat refresh (40 12.2, D1).
export function applyCrewPerks(w) {
  const c = w.c, s = w.player;
  if (!c || !s) return;
  const pips = s.pips;
  s.livery = c.livery;
  s.faction = FACTIONS[c.livery] ? c.livery : null;
  s.bonusPips = (c.ally === 'men' ? 1 : 0) + (c.boost.overclock ? 1 : 0);
  s.lastStand = c.ally === 'plush' ? c.perk.stuffing : 0;
  s.repairMul = c.boost.fed ? 1.5 : 1;
  s.glitter = c.boost.glitter > 0;
  s.crown = !!c.won;
  refreshStats(s);
  if (Number.isFinite(pips) && s.pips < pips) shrinkPower(s);
}

const PV = { x: 0, y: 0 }; // scratch for planet velocities (D31)

// Put a ship in a neat circular orbit around a planet (so nobody starts by falling into a bunny).
export function parkInOrbit(w, s, pl, dirX, dirY, alt = 330) {
  const d = Math.hypot(dirX, dirY) || 1;
  const R = pl.radius + alt;
  const nx = dirX / d, ny = dirY / d;
  s.x = pl.x + nx * R; s.y = pl.y + ny * R;
  const v = bodyVel(pl, w.t, PV), sp = Math.sqrt(pl.mu / R);
  s.vx = v.x - ny * sp; s.vy = v.y + nx * sp;
  s.a = Math.atan2(nx, -ny);
}

// Builds the crew's ship from the hangar record of c.hull, at its saved hull fraction, parked in orbit around
// planet (or where the old ship was). The old ship leaves the world at once; the wingman forms up on the new one.
export function makePlayerShip(w, planet, opts = {}) {
  const c = w.c, old = w.player, h = HULLS[c.hull], rec = c.ships[c.hull];
  const at = !planet && old ? old : null;
  if (old) { old.gone = true; if (w.byId.get(old.id) === old) removeShip(w, old); }
  const s = makeShip(w, {
    type: 'player', model: h.id, hull: h, cls: h.cls, K: h.K, faction: FACTIONS[c.livery] ? c.livery : null,
    team: 'P', name: h.name, isPlayer: true,
    x: at ? at.x : 0, y: at ? at.y : 0, vx: at ? at.vx : 0, vy: at ? at.vy : 0, a: at ? at.a : 0,
    radius: h.radius, tech: shipTech(rec), perk: h.perk, radarBonus: h.perk === 'computer' ? 1 : 0, livery: c.livery,
  });
  w.player = s; w.lock = null; w.lockPoint = null;
  applyCrewPerks(w);
  resetPower(s);
  readyAll(s);
  s.hp = Math.max(1, Math.round(s.maxHp * clamp(rec.hp, 0.05, 1)));
  if (planet) parkInOrbit(w, s, planet, planet.x, planet.y);
  if (opts.invuln) s.invuln = opts.invuln;
  ensureWingman(w, false);
  return s;
}

// Tech changed on the ship being flown (purchase, strip): same ship, same hull fraction, arcs full, all ready
// (10 8.3 rule 7). The tech bay's purchases and strips (shopnodes.js) come through here.
export function refitPlayerShip(w) {
  const c = w.c, s = w.player;
  if (!s) return;
  s.tech = shipTech(c.ships[c.hull]);
  applyCrewPerks(w); // the perk fields, then the sim's stat refresh (it keeps the hull fraction)
  readyAll(s);
  syncHull(c, s);
}

// The dock tops the rack up to 4 when the ship's heavy needs ordnance (40 5.2). Returns how many were added.
export function topUpOrdnance(c) {
  if (!heavyUsesOrdnance(c) || c.ordnance >= 4) return 0;
  const n = 4 - c.ordnance;
  c.ordnance = 4;
  return n;
}

// Lines on the ship being flown that hold an item (the stock gun does not count).
export const fittedLines = (c) => LINES.reduce((n, l) => n + (c.ships[c.hull].tech[l] ? 1 : 0), 0);

// ---------------------------------------------------------------- the Fellowship Wingman (40 3.3)

function findWingman(w) {
  for (const s of w.ships) if (s.alive && s.tag === 'wingman') return s;
  return null;
}

// One wingman at the crew's side while the Fantasy are its ally and it is not resting at port.
// talk: say the launch line (the very first spawn says hello instead).
function ensureWingman(w, talk) {
  const c = w.c, p = w.player;
  if (c.ally !== 'fantasy' || c.perk.wingDown || !p || !p.alive) return null;
  if (!c.perk.wingName) c.perk.wingName = NPC_NAMES.fantasy[0];
  let s = findWingman(w);
  if (!s) {
    s = spawnShip(w, 'fighter', 'fantasy', 'P', p.x, p.y, missionLevel(c), { tag: 'wingman', name: c.perk.wingName, mode: 'follow', home: p, homeR: 160 });
    besidePlayer(w, s);
    if (!c.flags.wingHello) { c.flags.wingHello = 1; say(w, fill(PERK_SAY.wingHello, { name: c.perk.wingName }), 'good'); talk = false; }
  }
  if (s.ai) s.ai.home = p;
  if (talk) say(w, fill(PERK_SAY.wingLaunch[c.visitsTotal % PERK_SAY.wingLaunch.length], { name: c.perk.wingName }), 'info');
  return s;
}

function besidePlayer(w, s) {
  const p = w.player;
  s.x = p.x - Math.sin(p.a) * 160; s.y = p.y + Math.cos(p.a) * 160;
  s.vx = p.vx; s.vy = p.vy; s.a = p.a;
}

// ---------------------------------------------------------------- setup

// Every ship that is neither the crew's nor a planet patrol leaves and every transient list empties (40 §8
// step 8; also on load).
function sweepWorld(w) {
  for (let i = w.ships.length - 1; i >= 0; i--) {
    const s = w.ships[i];
    if (!s.isPlayer && !isPatrol(s)) { s.gone = true; removeShip(w, s); }
  }
  clearTransients(w);
  if (w.tokens) w.tokens.clear(); // the heavy tokens of groups that just left (20 5.3)
}

function dropMissionProps(w) {
  let j = 0;
  for (const pr of w.props) if (!pr.missionId) w.props[j++] = pr;
  w.props.length = j;
}

// A new or loaded campaign enters the world: sweep, revive the held mission (10.5), refill the story dock, park the
// crew at its last planet (or the tow's choice if that turned hostile), stand up the patrols.
export function startCampaign(w, c) {
  w.c = c;
  RT.delete(w);
  c.offers = {};
  w.tipT = 0; w.tipLive = null; w.pendingDialog = null;
  sweepWorld(w);
  dropMissionProps(w);
  if (c.mission) {
    let m = null;
    try { m = reviveMission(w, c.mission); } catch { m = null; }
    c.mission = m || null;
    if (!m) {
      c.flags.lostPaperwork = 1;
      say(w, MSG.lostPaperwork, 'info');
    }
  }
  if (c.ally && c.story.rs == null) storyInit(w);
  const pl = planetById(w, towDestination(c, w)) || w.planets[0];
  makePlayerShip(w, pl);
  for (const p of w.planets) fillPatrols(w, p, true);
  patrolTeams(w);
  resetWilds(w);
  w.patrolT = 5; w.patrolTeamT = 2; w.deadT = 0;
}

// ---------------------------------------------------------------- patrols (40 2.5)

function patrolTeam(c, f) {
  const t = tierOf(c, f);
  return t === 'HOSTILE' ? 'E' : t === 'ALLIED' ? 'P' : 'N';
}

// Refill a planet's standing patrol (only while the crew is far away, unless this is the start).
function fillPatrols(w, pl, initial) {
  const c = w.c, p = w.player, tag = PTAG[pl.id];
  if (!initial && p && Math.hypot(p.x - pl.x, p.y - pl.y) < 3200) return;
  let alive = 0;
  for (const s of w.ships) if (s.alive && !s.gone && s.tag === tag) alive++;
  const L = missionLevel(c);
  const row = patrolRow(PLANET_INFO[pl.id].role, L);
  const want = row.length + (c.ally === pl.faction ? 1 : 0);
  for (let i = alive; i < want; i++) {
    const ang = w.rng.range(0, TAU), R = pl.radius + 420 + i * 140;
    spawnShip(w, i < row.length ? row[i] : 'fighter', pl.faction, patrolTeam(c, pl.faction), pl.x + Math.cos(ang) * R, pl.y + Math.sin(ang) * R, L,
      { tag, group: tag, mode: 'patrol', home: pl, homeR: R });
  }
}

// Is a threat within r of the crew? 0: none; 1: only ships of other factions; -1: one of faction f is among them.
function threatNear(w, r, f) {
  const p = w.player;
  let res = 0;
  for (const s of w.ships) {
    if (!isThreat(s) || Math.abs(s.x - p.x) > r || Math.abs(s.y - p.y) > r || Math.hypot(s.x - p.x, s.y - p.y) > r) continue;
    if (s.faction === f) return -1;
    res = 1;
  }
  return res;
}

// Patrol teams from the tiers, FRIENDLY backup, and the approach lines (every 2 s and after any tier change).
function patrolTeams(w) {
  const c = w.c, p = w.player, r = rt(w);
  const live = p && p.alive;
  for (const pl of w.planets) {
    const f = pl.faction, tier = tierOf(c, f), F = FACTIONS[f].short;
    const d = live ? Math.hypot(p.x - pl.x, p.y - pl.y) : Infinity;
    const b = r.backup[pl.id] || (r.backup[pl.id] = { on: false, calm: 0 });
    if (tier === 'FRIENDLY' && live) {
      const th = threatNear(w, 1500, f);
      if (!b.on && d < 2600 && th === 1) {
        b.on = true; b.calm = 0;
        say(w, fill(MSG.patrolBackup, { short: F }), 'good');
      } else if (b.on) {
        if (th === 0) { b.calm += 2; if (b.calm >= 6) b.on = false; } else b.calm = 0;
      }
    } else b.on = false;
    if (live) {
      if (d > 2500) r.armed[pl.id] = true;
      else if (r.armed[pl.id] && d < pl.radius + 900) {
        r.armed[pl.id] = false;
        if (tier === 'WARY') say(w, fill(MSG.patrolWary, { short: F }), 'warn');
        else if (tier === 'ALLIED') say(w, fill(MSG.patrolAllied, { short: F }), 'good');
      }
    }
    const team = b.on ? 'P' : patrolTeam(c, f), tag = PTAG[pl.id];
    for (const s of w.ships) {
      if (s.tag !== tag || !s.alive || s.provoked) continue;
      s.team = team;
      if (s.ai) s.ai.home = b.on && live ? p : pl;
    }
  }
}

// Strays wander off (40 2.5): only ships nobody else looks after.
function sweepStrays(w) {
  const p = w.player;
  for (const s of w.ships) {
    if (s.isPlayer || s.missionId || s.immovable || isPatrol(s) || s.tag === 'wingman' || s.tag === 'wild') continue; // wilds.js sends its own squads home
    if (s.ai && s.ai.mode === 'leave') continue;
    if (Math.hypot(s.x - p.x, s.y - p.y) > 4200) s.gone = true;
  }
}

// ---------------------------------------------------------------- kills, provocations

// The crew's shots turned a neutral hostile: its faction's neutrals within 1600 join in, and the faction takes the
// provoked hit once per incident (2.4). Sentries are the stealth alarm's business (D8) and yielded ships stay down.
function handleProvoked(w) {
  const c = w.c;
  for (const s of w.provoked) {
    if (s.team !== 'N' || !s.alive || s.sentry || s.yielded) continue;
    const f = s.faction;
    for (const o of w.ships) {
      if (o.team !== 'N' || o.isPlayer || o.sentry || o.yielded || o.faction !== f || Math.hypot(o.x - s.x, o.y - s.y) >= 1600) continue;
      o.team = 'E'; o.provoked = true;
      if (o.ai && (o.ai.mode === 'leave' || o.ai.mode === 'follow')) { setMode(w, o, 'patrol'); o.ai.home = w.player; o.ai.homeR = 400; }
    }
    if (FACTIONS[f] && f !== c.ally) {
      addRep(w, f, c.ally && rivalsOf(c.ally).includes(f) ? REP.provokeRival : REP.provoke, 'provoke');
      say(w, fill(MSG.provoked, { F: FACTIONS[f].name }), 'warn');
    }
  }
  w.provoked.length = 0;
}

// Finders Keepers (20 1.3): one kill in three drops a supply into the hold.
function keepers(w, s) {
  const c = w.c;
  let str;
  if (heavyUsesOrdnance(c) && c.ordnance < ordnanceCap(cls(c))) { c.ordnance++; str = PERK_SAY.keepersOrd; } else if (c.rations < rationCap(c)) { c.rations++; str = PERK_SAY.keepersRation; } else { c.gold += 5; c.stats.goldEarned += 5; str = PERK_SAY.keepersGold; }
  floatText(w, s.x, s.y - 30, str, 'perk', '#ffd34d');
}

// Kill gold (12.2), the -1 for non-mission ships (2.4), the wingman's rest and the crew's own wreck.
function handleKills(w) {
  const c = w.c, p = w.player;
  for (const k of w.kills) {
    const s = k.ship;
    if (s.isPlayer) {
      w.deadT = 3.2; c.deaths++; c.stats.tows++;
      emit(w, { type: 'playerDead' });
      continue;
    }
    if (s.tag === 'wingman') {
      c.perk.wingDown = true;
      say(w, fill(PERK_SAY.wingDown, { name: s.name }), 'warn');
      continue;
    }
    if (!k.byPlayerTeam) continue;
    if (s.team === 'E') {
      c.kills++;
      if (s.bounty > 0 && !s.noBounty) {
        const plunder = c.ally === 'pirates';
        const g = Math.round(s.bounty * (k.byPlayer ? 1 : 0.5) * (plunder ? 2 : 1) * relicNum(c, 'bounty', 1));
        c.gold += g; c.stats.goldEarned += g;
        floatText(w, s.x, s.y, plunder ? fill(PERK_SAY.plunder, { n: g }) : `+${g} gold`, 'gold', plunder ? '#ff5a4a' : '#ffd34d');
        emit(w, { type: 'ui', name: 'coin' });
        if (plunder) emit(w, { type: 'ui', name: 'coin' });
      }
      if (k.byPlayer && p && p.perk === 'keepers' && w.rng.chance(1 / 3)) keepers(w, s);
    }
    if (!s.missionId && s.tag !== 'wild' && FACTIONS[s.faction] && c.rep[s.faction] > REP.killFloor) addRep(w, s.faction, REP.kill, 'kill');
  }
  w.kills.length = 0;
}

// ---------------------------------------------------------------- per-step update (90 4.3 campaign order)

const PERIOD = () => TUNE.rationSeconds || 100;

export function updateCampaign(w, dt) {
  const c = w.c, p = w.player;
  if (!c || !p) return;
  c.time += dt;
  if (w.provoked.length) handleProvoked(w);
  if (w.kills.length) handleKills(w);

  // Emergency Stuffing used up (D12: read from the ship, not the event)
  if (c.ally === 'plush' && c.perk.stuffing > 0 && p.lastStand < c.perk.stuffing) {
    c.perk.stuffing = 0;
    say(w, PERK_SAY.stuffing, 'warn');
  }

  if (!p.alive) {
    w.deadT -= dt;
    if (w.deadT <= 0) tow(w);
    if (w.dialog) tipsDialog(w);
    return;
  }
  syncHull(c, p);

  if (w.pendingDialog) {
    w.pendingDialog.t -= dt;
    if (w.pendingDialog.t <= 0) { const make = w.pendingDialog.make; w.pendingDialog = null; w.dialog = make(); tipsDialog(w); return; }
  }

  // rations (Feast Hall hulls eat half as often)
  c.rationT += dt;
  if (c.rationT >= PERIOD() * (p.perk === 'feast' ? 2 : 1) * relicNum(c, 'rationTime', 1)) {
    c.rationT = 0;
    if (c.rations > 0 && --c.rations === 0) say(w, MSG.rationsOut, 'warn', 'eng');
  }

  // the Dragon's Odd Sock: a share of the drive's own charge on top (ships.js still brings it to full, and says so)
  const sock = relicNum(c, 'warp');
  if (sock > 0 && p.warp < 99 && !stationOff(p, 'engine')) p.warp = Math.min(99, p.warp + warpRate(p) * sock * dt);

  // the planet in hail range, and threats near the crew (the planet's own patrol never blocks a hail)
  let near = null, best = Infinity;
  for (const pl of w.planets) {
    const d = Math.hypot(pl.x - p.x, pl.y - p.y);
    if (d < pl.radius + 520 && d < best) { best = d; near = pl; }
  }
  w.nearPlanet = near;
  const own = near ? PTAG[near.id] : null;
  let hn = false;
  for (const s of w.ships) {
    if (!isThreat(s) || s.tag === own || Math.abs(s.x - p.x) > 1500 || Math.abs(s.y - p.y) > 1500) continue;
    if (Math.hypot(s.x - p.x, s.y - p.y) < 1500) { hn = true; break; }
  }
  w.hostilesNear = hn;

  // patrol upkeep, strays, the wingman
  w.patrolT -= dt;
  if (w.patrolT <= 0) {
    w.patrolT = 6;
    for (const pl of w.planets) fillPatrols(w, pl, false);
    sweepStrays(w);
    const wing = findWingman(w);
    if (wing && wing.ai && !wing.ai.target && Math.hypot(wing.x - p.x, wing.y - p.y) > 2500) besidePlayer(w, wing);
  }
  w.patrolTeamT -= dt;
  if (w.patrolTeamT <= 0) { w.patrolTeamT = 2; patrolTeams(w); }

  updateMission(w, dt);
  updateWilds(w, dt);
  tipsTick(w, dt);

  // random encounters out in calm open space (40 §6)
  const calm = !w.hostilesNear && !near && !w.nearWild && !w.pendingDialog && !w.dialog && Math.hypot(p.x, p.y) > 1500 && !missionBusy(w);
  if (calm) {
    c.encT -= dt;
    if (c.encT <= 0) { c.encT = w.rng.range(80, 130); startEncounter(w); }
  }

  // the first step after loading a migrated v1 save (D26)
  if (c.flags.migrated === 1 && !w.dialog) {
    c.flags.migrated = 2;
    w.dialog = welcomeNode(w, planetById(w, c.lastPlanet));
  }
  if (w.dialog) tipsDialog(w);
}

// ---------------------------------------------------------------- death and rescue (40 §8)

// Where the tow truck goes: the last planet unless it is hostile, else home, else the nearest friendly face,
// else the last planet anyway (the fine node opens on arrival).
export function towDestination(c, w = null) {
  if (tierOf(c, PLANET_FACTION[c.lastPlanet]) !== 'HOSTILE') return c.lastPlanet;
  if (c.ally && c.homePort) return c.homePort;
  if (w) {
    const at = w.player || planetById(w, c.lastPlanet);
    let best = null, bd = Infinity;
    for (const pl of w.planets) {
      if (tierOf(c, pl.faction) === 'HOSTILE') continue;
      const d = Math.hypot(pl.x - at.x, pl.y - at.y);
      if (d < bd) { bd = d; best = pl.id; }
    }
    if (best) return best;
  } else {
    for (const p of PLANETS) if (tierOf(c, p.faction) !== 'HOSTILE') return p.id;
  }
  return c.lastPlanet;
}

function tow(w) {
  const c = w.c;
  const pl = planetById(w, towDestination(c, w));
  // the bill, first match (8.4)
  let fee = 0, line;
  if (c.stats.tows <= 1) line = TOW_MSG.first;
  else if (c.boost.insured) { c.boost.insured = 0; line = TOW_MSG.insured; } else if (c.ally && pl.faction === c.ally) line = TOW_MSG.family;
  else {
    fee = c.ally ? Math.min(TOW.pledgedCap, Math.round(c.gold * TOW.pledgedRate)) : Math.min(TOW.cap, Math.round(c.gold * TOW.rate));
    line = TOW_MSG.fee;
  }
  c.gold = Math.max(0, c.gold - fee);
  c.boost.overclock = 0; c.boost.fed = 0; c.boost.glitter = 0;
  if (c.ally === 'plush') c.perk.stuffing = 1;
  c.perk.wingDown = false;
  say(w, fill(line, { planet: pl.name, ally: c.ally ? FACTIONS[c.ally].short : '', n: fee }), 'warn');
  if (c.mission && c.mission.story === 3 && cls(c) < 3) say(w, TOW_MSG.finale, 'info');
  // the sweep (8.8): ships, transient lists, then the mission rewinds (it says its own eased-retry line)
  sweepWorld(w);
  missionOnRespawn(w);
  dropMissionProps(w);
  c.lastPlanet = pl.id;
  c.ships[c.hull].hp = 1;
  makePlayerShip(w, pl, { invuln: 3 });
  w.player.warp = 0;
  c.rations = Math.max(c.rations, 3);
  c.cells = Math.max(c.cells, 1);
  topUpOrdnance(c);
  emit(w, { type: 'respawn' });
  emit(w, { type: 'save' });
  if (tierOf(c, pl.faction) === 'HOSTILE') w.dialog = fineNode(w, pl, MENU.fine.dumped);
}

// ---------------------------------------------------------------- docking (40 5.2), launch, warp

export function canHail(w) {
  return !!w.nearPlanet && !w.hostilesNear && !!w.player && w.player.alive && !w.dialog;
}

// Docking bookkeeping: everything but the menu.
export function dock(w, pl) {
  const c = w.c, p = w.player, r = rt(w);
  c.lastPlanet = pl.id;
  c.wild.deal = null; // yesterday's discount
  c.visits[pl.id] = (c.visits[pl.id] || 0) + 1;
  c.visitsTotal++;
  fillShields(p); clearStatuses(p);
  for (const st of p.stations) { st.integ = 100; st.offline = false; }
  const alt = clamp(Math.hypot(p.x - pl.x, p.y - pl.y) - pl.radius, 260, 500);
  parkInOrbit(w, p, pl, p.x - pl.x, p.y - pl.y, alt);
  // one-shot facts for the hub's notices (40 5.3), so building the hub has no side effects
  const f = pl.faction, tier = tierOf(c, f);
  r.dock = { planet: pl.id, repaired: false, topped: 0, mk2: false, migrated: false };
  if ((tier === 'FRIENDLY' || tier === 'ALLIED') && !(c.flags.mk2 && c.flags.mk2[f])) { c.flags.mk2 = { ...c.flags.mk2, [f]: 1 }; r.dock.mk2 = true; }
  if (c.flags.migrated && !c.flags.migratedDock) { c.flags.migratedDock = 1; r.dock.migrated = true; }
  if (c.ally === 'plush') c.perk.stuffing = 1;
  if (c.ally === 'fantasy') c.perk.wingDown = false;
  if (pl.id === c.homePort) {
    if (p.hp < p.maxHp) { p.hp = p.maxHp; r.dock.repaired = true; }
    if (c.rations < 6) c.rations = 6;
    if (c.cells === 0) c.cells = 1;
  }
  r.dock.topped = topUpOrdnance(c);
  applyCrewPerks(w);
  p.gadget.charge = p.gadget.cooldown * p.gadget.charges; // gadget and maneuver are full after docking (10 5.1)
  p.maneuver.charge = p.maneuver.cooldown * p.maneuver.charges;
  syncHull(c, p);
  emit(w, { type: 'dock', planet: pl.id, home: pl.id === c.homePort });
  if (c.ally && rivalsOf(c.ally).includes(f)) tip(w, 'rival', 'all', tipText('rival'));
}

export function hail(w) {
  const pl = w.nearPlanet, p = w.player, c = w.c;
  if (!pl || !p || !p.alive || !c) return false;
  if (w.hostilesNear) { say(w, MSG.cantDock, 'warn'); return false; }
  emit(w, { type: 'ui', name: 'hail' });
  if (tierOf(c, pl.faction) === 'HOSTILE') w.dialog = fineNode(w, pl);
  else dockAndOpen(w, pl, true);
  tipsDialog(w);
  return true;
}

// The docking half of a hail: bookkeeping, then a mission's own node (a delivery handed in, which may settle the
// mission), a little adventure on the dock (visit: a plain hail) or the hub. Also after a fine is paid.
export function dockAndOpen(w, pl, visit = false) {
  dock(w, pl);
  const node = missionOnHail(w, pl) || (visit ? planetEvent(w, pl) : null); // only here: past the HOSTILE check, after the dock
  emit(w, { type: 'save' });
  w.dialog = node || hubNode(w, pl);
}

// Leaving the hub: the wingman forms up, the nudge clears, the save is written.
export function launch(w) {
  const c = w.c;
  w.dialog = null;
  c.flags.swapNudge = 0;
  c.wild.deal = null;
  ensureWingman(w, true);
  syncHull(c, w.player);
  emit(w, { type: 'save' });
}

// The swap screen was opened by some other route (the dedicated button, the pause menu): the nudge has been seen.
export function swapNudgeSeen(w) {
  if (w.c) w.c.flags.swapNudge = 0;
}

export function warpBlocked(w) {
  const p = w.player, c = w.c;
  if (!p || !p.alive) return 'Ship destroyed';
  if (!c) return 'No warp here'; // the firing range and other worlds with no campaign
  if (p.warp < 100) return 'Warp drive charging';
  if (c.cells <= 0) return 'No energy cells';
  if (w.hostilesNear) return 'Enemies too close';
  if (stationOff(p, 'engine')) return 'Engine offline';
  return missionWarpBlock(w);
}

export function warpTo(w, pl) {
  if (warpBlocked(w)) return false;
  const p = w.player, c = w.c;
  c.cells--; p.warp = 0;
  const from = { x: p.x, y: p.y };
  parkInOrbit(w, p, pl, p.x - pl.x, p.y - pl.y, 400);
  clearStatuses(p); // statuses clear on a warp, and the arrival is safe for 1 s (10 §2, 1.8)
  p.invuln = Math.max(p.invuln || 0, 1);
  w.counters.warps++;
  const wing = findWingman(w);
  if (wing) besidePlayer(w, wing);
  emit(w, { type: 'warp', from, to: { x: p.x, y: p.y } });
  say(w, fill(MSG.warped, { planet: pl.name }), 'good');
  return true;
}

// ---------------------------------------------------------------- settlement (40 10.3)

// What settlement reads from a template: repGiver, repTarget, shine and whether the last stage is a deliver.
const NO_TPL = Object.freeze({ repGiver: 1, repTarget: 0, shine: Object.freeze([]), deliver: false });
function templateOf(m) {
  const T = MISSIONS[m.tpl];
  if (!T) return NO_TPL;
  const last = T.stages && T.stages[T.stages.length - 1];
  return { repGiver: T.repGiver ?? 1, repTarget: T.repTarget ?? 0, shine: T.shine || [], deliver: !!last && last.obj === 'deliver' };
}
const destOf = (m) => { const d = m.vars && m.vars.dest; return d && typeof d === 'object' ? d.a : d; };

const SETTLED = new WeakSet(); // an instance pays out once, whoever calls twice

// The one place a finished mission pays: gold, reputation, counters, rank, story, clean-up, the lines and events,
// the swap nudge, and the win after story chapter 3. missions.js decides the bonus and calls this exactly once.
export function settleMission(w, m, { bonus = false } = {}) {
  const c = w.c;
  if (!c || !m || SETTLED.has(m)) return false;
  SETTLED.add(m);
  const T = templateOf(m);
  // 1 pay
  const gold = (m.gold || 0) + (bonus ? m.bonusGold || 0 : 0);
  c.gold += gold; c.stats.goldEarned += gold;
  // 2 reputation (2.4)
  let up = addRep(w, m.giver, REP.mission * T.repGiver, 'mission');
  if (bonus) up += addRep(w, m.giver, REP.bonus, 'bonus');
  if (m.story) { if (c.story.enemy) addRep(w, c.story.enemy, REP.storyEnemy, 'story'); } else if (T.repTarget > 0 && FACTIONS[m.target] && m.target !== m.giver) addRep(w, m.target, (m.target === 'pirates' ? REP.victimPirates : REP.victim) * T.repTarget, 'target');
  const dest = PLANET_FACTION[destOf(m)];
  if (T.deliver && dest && dest !== m.giver) addRep(w, dest, REP.deliverTo, 'deliver');
  // 3 counters
  c.missionsDone++;
  if (FACTIONS[m.giver]) { c.doneBy[m.giver]++; if (c.ally) c.doneSince[m.giver]++; }
  if (m.tpl) c.missionBag.mdone[m.tpl] = (c.missionBag.mdone[m.tpl] || 0) + 1;
  // 4 rank: one step per mission, waiting one step above the hull's cap
  const cap = CLASS.levelCap[cls(c) - 1];
  if (c.rank <= cap) c.rank = Math.min(8, c.rank + 1);
  // 5 story
  if (m.story) { c.story.chapter = Math.max(c.story.chapter, m.story); c.story.sideSince = 0; } else if (storyOpen(c)) c.story.sideSince++;
  // 6 clean up
  c.boost.overclock = 0; c.boost.fed = 0;
  c.mission = null;
  c.offers = {};
  applyCrewPerks(w);
  // 7 tell everyone
  say(w, fill(up > 0 ? MSG.completeRep : MSG.complete, { gold, short: up > 0 ? FACTIONS[m.giver].short : '' }), 'good');
  emit(w, {
    type: 'missionDone', tpl: m.tpl, giver: m.giver, giverPlanet: m.giverPlanet, target: m.target,
    repGiver: T.repGiver, repTarget: T.repTarget, story: m.story || 0, gold, bonusWon: !!bonus, repUp: up > 0,
  });
  nudgeSwap(w, T.shine);
  if (FACTIONS[m.giver]) pledgeTip(w, m.giver);
  if (c.rank > cap) {
    if (cls(c) === 1) tip(w, 'bigger1', 'all', tipText('bigger1'));
    else if (cls(c) === 2) tip(w, 'bigger2', 'all', tipText('bigger2', c.ally ? 'pledged' : 'free'));
  }
  // 8 the end of the war
  if (m.story === 3) win(w);
  emit(w, { type: 'save' });
  return true;
}

// Abandoned (missions.abandonMission calls this once, after removing the mission's entities): 3 rep with the giver.
export function dropMission(w, m) {
  const c = w.c;
  if (!c || !m) return;
  addRep(w, m.giver, REP.abandon, 'abandon');
  c.boost.overclock = 0; c.boost.fed = 0;
  c.mission = null;
  c.offers = {};
  applyCrewPerks(w);
  say(w, m.giver === c.ally || !FACTIONS[m.giver] ? MSG.abandonedAlly : fill(MSG.abandoned, { F: FACTIONS[m.giver].name }), 'warn');
  emit(w, { type: 'save' });
}

// ---------------------------------------------------------------- the pledge (40 3.2) and the win (§11)

export function pledge(w, f, planet) {
  const c = w.c;
  if (!FACTIONS[f] || c.ally) return false;
  const pl = typeof planet === 'string' ? planetById(w, planet) : planet;
  const t0 = tierOf(c, f);
  // 1 to 3: the ally pinned at 100, the rivals' hit, everyone else clamped (events fire, pledge3 does the talking)
  c.ally = f;
  c.homePort = pl && pl.faction === f ? pl.id : FACTIONS[f].yard;
  c.livery = f;
  c.pledgeT = c.time;
  setRep(w, f, 100, 'pledge', true);
  emit(w, { type: 'repTier', faction: f, from: t0, to: 'ALLIED' });
  for (const r of rivalsOf(f)) setRep(w, r, c.rep[r] + REP.pledgeHit, 'pledge', true);
  for (const g of FACTION_IDS) if (g !== f && c.rep[g] > REP.capPledged) setRep(w, g, REP.capPledged, 'pledge', true);
  // 4 the story chain against the lowest rival
  c.story = { chapter: 0, sideSince: 0, enemy: storyEnemyOf(c), rs: null, dockAng: 0 };
  storyInit(w);
  // 5 to 8: the perk, the ship in its new colours, the patrols, the boards
  c.perk = { stuffing: f === 'plush' ? 1 : 0, wingName: f === 'fantasy' ? w.rng.pick(NPC_NAMES.fantasy) : null, wingDown: false };
  c.doneSince = { men: 0, plush: 0, fantasy: 0, pirates: 0 };
  applyCrewPerks(w);
  ensureWingman(w, false);
  patrolTeams(w);
  c.offers = {};
  emit(w, { type: 'pledge', faction: f });
  emit(w, { type: 'save' });
  return true;
}

// The ally's other planet becomes home (40 3.4).
export function setHomePort(w, pl) {
  const c = w.c;
  if (c.ally !== pl.faction || c.homePort === pl.id) return false;
  c.homePort = pl.id;
  emit(w, { type: 'homePort', planet: pl.id });
  emit(w, { type: 'save' });
  say(w, fill(MENU.allegiance.homeMoved, { planet: pl.name }), 'good');
  return true;
}

// Story chapter 3 settled: peace, the crown, hero prices, legend boards, and the victory node after 2.5 s.
export function win(w) {
  const c = w.c;
  if (!c.ally || c.won) return;
  c.won = c.ally;
  c.flags.crown = 1;
  for (const f of FACTION_IDS) if (c.rep[f] < -10) setRep(w, f, -10, 'peace');
  c.offers = {};
  applyCrewPerks(w);
  patrolTeams(w);
  emit(w, { type: 'trophy', faction: c.ally });
  w.pendingDialog = { t: 2.5, make: () => victoryNode(w, planetById(w, c.homePort)) };
}

// ---------------------------------------------------------------- the view-model the HUD and menus draw (40 3.6)

export function allegianceView(c) {
  const ally = c.ally, cap = ally && !c.won ? REP.capPledged : REP.capFree;
  const rivals = ally ? rivalsOf(ally) : [];
  const roleOf = (f) => (f === ally ? 'ally' : ally && f === c.story.enemy ? 'enemy' : rivals.includes(f) ? 'rival' : null);
  const chips = FACTION_IDS.map((f) => {
    const tier = tierOf(c, f);
    return {
      faction: f, short: FACTIONS[f].short, tier, tierIndex: TIERS.indexOf(tier), rep: c.rep[f], bar: (c.rep[f] + 100) / 200,
      cap: f === ally ? null : (cap + 100) / 200, locked: !!ally && f !== ally, role: roleOf(f), pledgeReady: pledgeReady(c, f),
    };
  });
  const planets = {};
  for (const p of PLANETS) {
    const tier = tierOf(c, p.faction), role = roleOf(p.faction), home = p.id === c.homePort;
    const sep = LABEL.sep, rival = role === 'rival' || role === 'enemy';
    planets[p.id] = { label: `${FACTIONS[p.faction].short}${sep}${tier}${home ? sep + LABEL.home : ''}${rival ? sep + LABEL.rival : ''}`, tier, home, role };
  }
  const boosts = [];
  if (ally === 'plush') boosts.push({ id: 'stuffing', on: c.perk.stuffing > 0 });
  if (ally === 'fantasy') boosts.push({ id: 'wingman', on: !c.perk.wingDown });
  if (c.boost.overclock) boosts.push({ id: 'overclock', on: true });
  if (c.boost.fed) boosts.push({ id: 'fed', on: true });
  if (c.boost.glitter > 0) boosts.push({ id: 'glitter', on: true });
  if (c.boost.insured) boosts.push({ id: 'insured', on: true });
  const banner = c.won ? BANNER.won[c.won] : ally ? BANNER.ally[ally] : BANNER.free[c.origin] || BANNER.free.adventurers;
  return { banner, ally, homePort: c.homePort, crown: !!c.won, chips, planets, boosts };
}
