// Campaign: the crew's persistent state and its per-tick upkeep (40 §1 to §3, §8, §11, 12.2): reputation and
// tiers, patrols, kill gold, the hangar's player ship, docking, warp, the tow, settlement, the pledge and the win.
// Planet menus live in dialogs.js, encounters in encounters.js, coaching in tips.js, saves in save.js, and the
// v1 quests that keep phases 1 and 2 playable in legacyquests.js.
import { TAU, clamp } from './util.js';
import { FACTIONS, FACTION_IDS, PLANETS, TUNE, LINES } from './data.js';
import {
  REP, TIERS, PRICE_TIER, TOW, REFIT, STORY_GAP, PLANET_INFO, NPC_NAMES,
  blankCampaign, tierOfRep, rivalsOf, storyEnemyOf, patrolRow,
} from './campdata.js';
import { HULLS, CLASS } from './hulldata.js';
import { TECH, TECH_GRID, techPrice, ordnanceCap } from './techdata.js';
import { MISSIONS } from './missiondata.js';
import { emit, say, floatText, isThreat, stationOff } from './core.js';
import { planetById, clearTransients, bodyVel, removeShip } from './world.js';
import { makeShip, refreshStats, resetPower, readyAll } from './ships.js';
import { fillShields, clearStatuses } from './damage.js';
import { shrinkPower } from './crew.js';
import { spawnShip } from './enemies.js';
import { setMode } from './ai.js';
import { updateMission, missionOnHail, missionOnRespawn, missionWarpBlock, missionBusy, storyInit, reviveMission } from './missions.js';
import { hubNode, fineNode, victoryNode, welcomeNode, talkNode } from './dialogs.js';
import { startEncounter } from './encounters.js';
import { tip, tipsTick, nudgeSwap } from './tips.js';
import {
  updateQuest, releaseQuestShips, dropQuestShips, questRespawn, reviveQuest, questWarpBlock, questBusy, questTemplate,
} from './legacyquests.js';

export { serialize, deserialize } from './save.js';
export { rivalsOf } from './campdata.js';
export { storyEnemyOf as storyEnemy } from './campdata.js';
// v1 names the phase-1 browser adapter still reads
export { tierOfRep as repTier } from './campdata.js';
export { questPoint } from './legacyquests.js';

const PLANET_FACTION = Object.fromEntries(PLANETS.map((p) => [p.id, p.faction]));
const PLANET_NAME = Object.fromEntries(PLANETS.map((p) => [p.id, p.name]));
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

export const rationCap = (c) => 6 + 4 * cls(c);
export const cellCap = (c) => 2 + cls(c);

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

export const pledgeReady = (c, f) => !c.ally && !!FACTIONS[f] && c.rep[f] >= REP.trusted && c.doneBy[f] >= REP.trustedMissions;

const TIER_MSG = {
  'WARY>NEUTRAL': '{F} have stopped glaring at you. Their Mk I tech is for sale.',
  'NEUTRAL>FRIENDLY': '{F} now call you FRIENDS! Mk II tech and their frigate are for sale.',
  'FRIENDLY>NEUTRAL': '{F} have cooled off. No more Mk II or frigates from them for now.',
  'NEUTRAL>WARY': '{F} are getting WARY of you. Their tech bays are closed until you make it up to them.',
  'WARY>HOSTILE': '{F} are now HOSTILE! Their patrols will shoot on sight.',
  'HOSTILE>WARY': '{F} have agreed to stop shooting at you. Mostly.',
};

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
    if (!quiet && msg) say(w, msg.replace('{F}', FACTIONS[f].name), up ? 'good' : 'warn');
    c.offers = {};
    if (w.player) patrolTeams(w);
    if (up && t1 === 'FRIENDLY') tip(w, 'mk2', 'all', 'FRIENDLY factions sell Mk II tech at their lab world and a frigate at their shipyard world.');
  }
  pledgeTip(w, f);
  return delta;
}

export function addRep(w, f, n, why = null) {
  const c = w.c;
  if (!FACTIONS[f] || f === c.ally || !Number.isFinite(n) || n === 0) return 0;
  const pledged = !!c.ally && !c.won;
  if (n > 0 && pledged) n = Math.ceil(n * REP.pledgedGainMul);
  const cap = pledged ? REP.capPledged : REP.capFree;
  return writeRep(w, f, clamp(Math.round(c.rep[f] + n), -100, cap), why, false);
}

export function setRep(w, f, v, why = null, quiet = false) {
  if (!FACTIONS[f] || !Number.isFinite(v)) return 0;
  return writeRep(w, f, clamp(Math.round(v), -100, 100), why, quiet);
}

function pledgeTip(w, f) {
  if (!pledgeReady(w.c, f)) return;
  const F = FACTIONS[f];
  const text = f === 'pirates' ? 'The Pirates want you as their ALLY! Visit Scallywag Rock to take the oath.'
    : `${F.name} want you as their ALLY! Visit ${PLANET_NAME[F.planets[0]]} or ${PLANET_NAME[F.planets[1]]} to take the oath.`;
  tip(w, `pledge:${f}`, 'all', text);
}

// ---------------------------------------------------------------- story gating (40 3.2) and the board (5.4)

export const storyOpen = (c) => !!c.ally && !c.won && c.story.chapter < 3;
export const storyNeed = (c) => (storyOpen(c) ? Math.max(0, STORY_GAP[c.story.chapter] - c.story.sideSince) : 0);
export const storyReady = (c) => storyOpen(c) && storyNeed(c) === 0;

export function boardRules(c, planet) {
  return {
    story: planet.faction !== c.ally || !storyOpen(c) ? null : storyReady(c) ? 'ready' : 'locked',
    storyNeed: storyNeed(c),
    legend: !!c.won,
  };
}

// Phases 1 and 2: the v1 final battle stands in for the story chain. It is offered on the ally's boards once the
// crew has flown this many side missions since the oath.
export const LEGACY_FINAL_GAP = 3;
export const legacyFinalTarget = (c, planet) => (storyOpen(c) && planet.faction === c.ally && c.story.sideSince >= LEGACY_FINAL_GAP ? c.story.enemy : null);

// ---------------------------------------------------------------- prices (40 4.2)

export function priceAt(c, planet, cat, base) {
  const f = planet.faction, t = tierOf(c, f);
  const k = c.won === f ? PRICE_TIER.HERO : (PRICE_TIER[t] ?? PRICE_TIER.WARY);
  const b = PLANET_INFO[planet.id].bias[cat] ?? 1;
  return Math.max(1, Math.round(base * k * b));
}

export const refitRate = (planet) => (planet && planet.id === 'grizzelda' ? REFIT.forgeRefund : REFIT.refund);

const LINE_LABEL = { gun: 'MAIN GUN', heavy: 'HEAVY WEAPON', defense: 'DEFENSE', drive: 'DRIVE' };

// What a buy on a line means at this planet (10 8.3, 40 5.6): this planet's item on that line and the next mark
// the ship lacks, with the first failing purchase rule as why (null when it can be bought).
export function techOffer(c, pl, line) {
  const id = TECH_GRID[line][pl.faction], cur = c.ships[c.hull].tech[line];
  const info = PLANET_INFO[pl.id], tier = tierOf(c, pl.faction);
  const mk = cur && cur.id === id ? cur.mk + 1 : 1;
  const price = mk <= 3 ? priceAt(c, pl, 'tech', techPrice(line, mk, cls(c))) : 0;
  let why = null;
  if (tier === 'WARY' || tier === 'HOSTILE') why = 'They do not trust you yet';
  else if (cur && cur.id !== id) why = `${LINE_LABEL[line]} holds the ${TECH[cur.id].name}. Refit at a shipyard first.`;
  else if (mk > 3) why = 'Fully upgraded';
  else if (mk >= 2 && info.tech === 'basic') why = `Mk I only here. See ${PLANET_NAME[FACTIONS[pl.faction].lab]}.`;
  else if (mk === 2 && tier === 'NEUTRAL') why = 'Needs FRIENDLY';
  else if (mk === 3 && tier !== 'ALLIED') why = 'Allies only';
  else if (c.gold < price) why = 'Not enough gold';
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
// planet (or where the old ship was). The old ship leaves the world at once.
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
// (10 8.3 rule 7).
export function refitPlayerShip(w) {
  const c = w.c, s = w.player;
  if (!s) return;
  s.tech = shipTech(c.ships[c.hull]);
  refreshStats(s);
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

// ---------------------------------------------------------------- the Fellowship Wingman (40 3.3)

const WING_LINES = ['"Onward!"', '"For the snack table!"', '"I shall guard your left. Or right. One of them."'];

function findWingman(w) {
  for (const s of w.ships) if (s.alive && s.tag === 'wingman') return s;
  return null;
}

// One wingman at the crew's side while the Fantasy are its ally and it is not resting at port.
// talk: say the launch line (first spawn ever: the hello).
function ensureWingman(w, talk) {
  const c = w.c, p = w.player;
  if (c.ally !== 'fantasy' || c.perk.wingDown || !p || !p.alive) return null;
  if (!c.perk.wingName) c.perk.wingName = NPC_NAMES.fantasy[0];
  let s = findWingman(w);
  if (!s) {
    s = spawnShip(w, 'fighter', 'fantasy', 'P', p.x, p.y, missionLevel(c), { tag: 'wingman', name: c.perk.wingName, mode: 'follow', home: p, homeR: 160 });
    besidePlayer(w, s);
    if (!c.flags.wingHello) { c.flags.wingHello = 1; say(w, `${c.perk.wingName}: "Wingman reporting! I brought snacks and a sword."`, 'good'); talk = false; }
  }
  if (s.ai) s.ai.home = p;
  if (talk) say(w, `${c.perk.wingName}: ${WING_LINES[c.visitsTotal % 3]}`, 'info');
  return s;
}

function besidePlayer(w, s) {
  const p = w.player;
  s.x = p.x - Math.sin(p.a) * 160; s.y = p.y + Math.cos(p.a) * 160;
  s.vx = p.vx; s.vy = p.vy; s.a = p.a;
}

// ---------------------------------------------------------------- setup

// Every ship that is neither the crew's nor a planet patrol leaves, every transient list empties and mission
// props go (40 §8 step 8; also on load).
function sweepWorld(w) {
  for (let i = w.ships.length - 1; i >= 0; i--) {
    const s = w.ships[i];
    if (!s.isPlayer && !isPatrol(s)) { s.gone = true; removeShip(w, s); }
  }
  clearTransients(w);
}

function dropMissionProps(w) {
  let j = 0;
  for (const pr of w.props) if (!pr.missionId) w.props[j++] = pr;
  w.props.length = j;
}

export function startCampaign(w, c) {
  w.c = c;
  RT.delete(w);
  c.offers = {};
  sweepWorld(w);
  dropMissionProps(w);
  if (c.mission) {
    let m = null;
    try { m = reviveMission(w, c.mission); } catch { m = null; }
    c.mission = m || null;
    if (!m) {
      c.flags.lostPaperwork = 1;
      say(w, 'Mission control lost your paperwork. Pick a fresh mission at any planet.', 'info');
    }
  }
  if (c.quest) reviveQuest(c.quest);
  if (c.ally && c.story.rs === null) storyInit(w);
  const pl = planetById(w, towDestination(c, w)) || w.planets[0];
  makePlayerShip(w, pl);
  for (const p of w.planets) fillPatrols(w, p, true);
  patrolTeams(w);
  w.patrolT = 5; w.patrolTeamT = 2; w.deadT = 0;
}

// ---------------------------------------------------------------- patrols (40 2.5)

function patrolTeam(c, f) {
  const t = tierOf(c, f);
  return t === 'HOSTILE' ? 'E' : t === 'ALLIED' ? 'P' : 'N';
}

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
        say(w, `${F} patrol: "Friends in trouble! Moving to assist."`, 'good');
      } else if (b.on) {
        if (th === 0) { b.calm += 2; if (b.calm >= 6) b.on = false; } else b.calm = 0;
      }
    } else b.on = false;
    if (live) {
      if (d > 2500) r.armed[pl.id] = true;
      else if (r.armed[pl.id] && d < pl.radius + 900) {
        r.armed[pl.id] = false;
        if (tier === 'WARY') say(w, `${F} patrol: "We are watching you. Keep your hands where our scanners can see them."`, 'warn');
        else if (tier === 'ALLIED') say(w, `${F} patrol: "Welcome back, allies. The lane is clear."`, 'good');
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
    if (s.isPlayer || s.missionId || s.immovable || isPatrol(s) || s.tag === 'wingman') continue;
    if (s.ai && s.ai.mode === 'leave') continue;
    if (Math.hypot(s.x - p.x, s.y - p.y) > 4200) s.gone = true;
  }
}

// ---------------------------------------------------------------- kills, provocations

function handleProvoked(w) {
  const c = w.c;
  for (const s of w.provoked) {
    if (s.team !== 'N' || !s.alive) continue;
    const f = s.faction;
    for (const o of w.ships) {
      if (o.team !== 'N' || o.isPlayer || o.faction !== f || Math.hypot(o.x - s.x, o.y - s.y) >= 1600) continue;
      o.team = 'E'; o.provoked = true;
      if (o.ai && (o.ai.mode === 'leave' || o.ai.mode === 'follow')) { setMode(w, o, 'patrol'); o.ai.home = w.player; o.ai.homeR = 400; }
    }
    if (FACTIONS[f] && f !== c.ally) {
      addRep(w, f, c.ally && rivalsOf(c.ally).includes(f) ? REP.provokeRival : REP.provoke, 'provoke');
      say(w, `You attacked ${FACTIONS[f].name}! They will remember that.`, 'warn');
    }
  }
  w.provoked.length = 0;
}

// Finders Keepers (20 1.3): one kill in three drops a supply into the hold.
function keepers(w, s) {
  const c = w.c;
  let str;
  if (heavyUsesOrdnance(c) && c.ordnance < ordnanceCap(cls(c))) { c.ordnance++; str = '+1 ordnance'; } else if (c.rations < rationCap(c)) { c.rations++; str = '+1 ration'; } else { c.gold += 5; c.stats.goldEarned += 5; str = '+5 gold'; }
  floatText(w, s.x, s.y - 30, `FINDERS KEEPERS! ${str}`, 'perk', '#ffd34d');
}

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
      say(w, `${s.name}: "A mere dent! I shall meet you at the next port!"`, 'warn');
      continue;
    }
    if (!k.byPlayerTeam) continue;
    if (s.team === 'E') {
      c.kills++;
      if (s.bounty > 0 && !s.noBounty) {
        const plunder = c.ally === 'pirates';
        const g = Math.round(s.bounty * (k.byPlayer ? 1 : 0.5) * (plunder ? 2 : 1));
        c.gold += g; c.stats.goldEarned += g;
        floatText(w, s.x, s.y, plunder ? `PLUNDER +${g}` : `+${g} gold`, 'gold', plunder ? '#ff5a4a' : '#ffd34d');
        emit(w, { type: 'ui', name: 'coin' });
        if (plunder) emit(w, { type: 'ui', name: 'coin' });
      }
      if (k.byPlayer && p && p.perk === 'keepers' && w.rng.chance(1 / 3)) keepers(w, s);
    }
    if (!s.missionId && FACTIONS[s.faction] && c.rep[s.faction] > REP.killFloor) addRep(w, s.faction, REP.kill, 'kill');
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
    say(w, 'POOF! Emergency stuffing! We are still here. Dock anywhere to re-stuff.', 'warn');
  }

  if (!p.alive) {
    w.deadT -= dt;
    if (w.deadT <= 0) tow(w);
    return;
  }
  syncHull(c, p);

  if (w.pendingDialog) {
    w.pendingDialog.t -= dt;
    if (w.pendingDialog.t <= 0) { const make = w.pendingDialog.make; w.pendingDialog = null; w.dialog = make(); return; }
  }

  // rations (Feast Hall hulls eat half as often)
  c.rationT += dt;
  if (c.rationT >= PERIOD() * (p.perk === 'feast' ? 2 : 1)) {
    c.rationT = 0;
    if (c.rations > 0 && --c.rations === 0) say(w, 'ENGINEER: out of rations! Repairs are slow until we restock.', 'warn', 'eng');
  }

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

  if (c.quest && updateQuest(w, dt)) completeQuest(w);
  updateMission(w, dt);
  tipsTick(w, dt);

  // random encounters out in calm open space (40 §6)
  const calm = !w.hostilesNear && !near && !w.pendingDialog && !w.dialog && Math.hypot(p.x, p.y) > 1500 && !missionBusy(w) && !questBusy(c.quest);
  if (calm) {
    c.encT -= dt;
    if (c.encT <= 0) { c.encT = w.rng.range(80, 130); startEncounter(w); }
  }

  // the first step after loading a migrated v1 save (D26)
  if (c.flags.migrated === 1 && !w.dialog) {
    c.flags.migrated = 2;
    w.dialog = welcomeNode(w, planetById(w, c.lastPlanet));
  }
}

// ---------------------------------------------------------------- death and rescue (40 §8)

// Where the tow truck goes: the last planet unless it is hostile, else home, else the nearest friendly face.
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

const EASE = 'Word is the enemy got cocky and sent a ship home. Try that mission again!';

function tow(w) {
  const c = w.c;
  const pl = planetById(w, towDestination(c, w));
  const P = pl.name;
  let fee = 0, line;
  if (c.stats.tows <= 1) line = `Rescued and patched up at ${P}. First tow is free! (The driver is a fan.)`;
  else if (c.boost.insured) { c.boost.insured = 0; line = `Rescued at ${P}. Destiny Insurance paid the tow truck. Form 88-Q: approved.`; } else if (c.ally && pl.faction === c.ally) line = `Your ${FACTIONS[c.ally].short} friends towed you home to ${P}. No charge for family.`;
  else {
    fee = c.ally ? Math.min(TOW.pledgedCap, Math.round(c.gold * TOW.pledgedRate)) : Math.min(TOW.cap, Math.round(c.gold * TOW.rate));
    line = `Rescued and patched up at ${P}. The tow truck cost ${fee} gold.`;
  }
  c.gold = Math.max(0, c.gold - fee);
  c.boost.overclock = 0; c.boost.fed = 0; c.boost.glitter = 0;
  if (c.ally === 'plush') c.perk.stuffing = 1;
  c.perk.wingDown = false;
  sweepWorld(w);
  missionOnRespawn(w);
  dropMissionProps(w);
  const finale = (c.mission && c.mission.story === 3) || (c.quest && c.quest.type === 'final');
  const eased = c.quest ? questRespawn(c.quest) : false;
  c.lastPlanet = pl.id;
  c.ships[c.hull].hp = 1;
  makePlayerShip(w, pl, { invuln: 3 });
  w.player.warp = 0;
  c.rations = Math.max(c.rations, 3);
  c.cells = Math.max(c.cells, 1);
  topUpOrdnance(c);
  say(w, line, 'warn');
  if (finale && cls(c) < 3) say(w, 'That flagship is a monster. Your allies\' shipyard has one of your own...', 'info');
  if (eased) say(w, EASE, 'quest');
  emit(w, { type: 'respawn' });
  emit(w, { type: 'save' });
  if (tierOf(c, pl.faction) === 'HOSTILE') w.dialog = fineNode(w, pl, 'The tow truck dumps you here and leaves, quickly.');
}

// ---------------------------------------------------------------- docking (40 5.2), launch, warp

export function canHail(w) {
  return !!w.nearPlanet && !w.hostilesNear && !!w.player && w.player.alive && !w.dialog;
}

// Docking bookkeeping: everything but the menu.
export function dock(w, pl) {
  const c = w.c, p = w.player, r = rt(w);
  c.lastPlanet = pl.id;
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
  if (c.ally && rivalsOf(c.ally).includes(f)) tip(w, 'rival', 'all', 'Rivals still trade with you, but reputation with them is slow to earn and tops out early.');
}

export function hail(w) {
  const pl = w.nearPlanet, p = w.player, c = w.c;
  if (!pl || !p || !p.alive) return false;
  if (w.hostilesNear) { say(w, "Can't dock while enemies are near!", 'warn'); return false; }
  emit(w, { type: 'ui', name: 'hail' });
  if (tierOf(c, pl.faction) === 'HOSTILE') { w.dialog = fineNode(w, pl); return true; }
  dockAndOpen(w, pl);
  return true;
}

// The docking half of a hail: bookkeeping, then a mission's own node or the hub (also after a fine is paid).
export function dockAndOpen(w, pl) {
  dock(w, pl);
  const node = missionOnHail(w, pl) || deliverQuest(w, pl); // only here: past the HOSTILE check, after the dock
  emit(w, { type: 'save' });
  w.dialog = node || hubNode(w, pl);
}

// Leaving the hub: the wingman forms up, the nudge clears, the save is written.
export function launch(w) {
  const c = w.c;
  w.dialog = null;
  c.flags.swapNudge = 0;
  ensureWingman(w, true);
  syncHull(c, w.player);
  emit(w, { type: 'save' });
}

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
  const q = questWarpBlock(c.quest);
  if (q) return q;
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
  if (w.counters) w.counters.warps++;
  const wing = findWingman(w);
  if (wing) besidePlayer(w, wing);
  emit(w, { type: 'warp', from, to: { x: p.x, y: p.y } });
  say(w, `Warped to ${pl.name}!`, 'good');
  return true;
}

// ---------------------------------------------------------------- settlement (40 10.3)

// What settlement reads from a template; a legacy quest carries its own.
function templateOf(m) {
  if (m.legacy) return m.legacy;
  const T = MISSIONS[m.tpl];
  if (!T) return { repGiver: 1, repTarget: 0, shine: [], deliver: false };
  const last = T.stages && T.stages[T.stages.length - 1];
  return { repGiver: T.repGiver ?? 1, repTarget: T.repTarget ?? 0, shine: T.shine || [], deliver: !!last && last.obj === 'deliver' };
}

export function settleMission(w, m, { bonus = false } = {}) {
  const c = w.c, T = templateOf(m);
  // 1 pay
  const gold = (m.gold || 0) + (bonus ? m.bonusGold || 0 : 0);
  c.gold += gold; c.stats.goldEarned += gold;
  // 2 reputation (40 2.4)
  let up = addRep(w, m.giver, REP.mission * T.repGiver, 'mission');
  if (bonus) up += addRep(w, m.giver, REP.bonus, 'bonus');
  if (m.story) { if (c.story.enemy) addRep(w, c.story.enemy, REP.storyEnemy, 'story'); } else if (T.repTarget > 0 && FACTIONS[m.target] && m.target !== m.giver) addRep(w, m.target, (m.target === 'pirates' ? REP.victimPirates : REP.victim) * T.repTarget, 'target');
  const dest = m.vars ? m.vars.dest : m.dest;
  if (T.deliver && PLANET_FACTION[dest] && PLANET_FACTION[dest] !== m.giver) addRep(w, PLANET_FACTION[dest], REP.deliverTo, 'deliver');
  // 3 counters
  c.missionsDone++;
  c.doneBy[m.giver]++;
  if (c.ally) c.doneSince[m.giver]++;
  if (m.tpl) c.missionBag.mdone[m.tpl] = (c.missionBag.mdone[m.tpl] || 0) + 1;
  // 4 rank: one step per mission, waiting one step above the hull's cap
  const cap = CLASS.levelCap[cls(c) - 1];
  if (c.rank <= cap) c.rank = Math.min(8, c.rank + 1);
  // 5 story
  if (m.story) { c.story.chapter = m.story; c.story.sideSince = 0; } else if (storyOpen(c)) c.story.sideSince++;
  // 6 clean up
  c.boost.overclock = 0; c.boost.fed = 0;
  if (m.legacy) c.quest = null; else c.mission = null;
  c.offers = {};
  applyCrewPerks(w);
  // 7 tell everyone
  say(w, `MISSION COMPLETE! +${gold} gold.${up > 0 ? ` ${FACTIONS[m.giver].short} like you more.` : ''}`, 'good');
  emit(w, {
    type: 'missionDone', tpl: m.tpl || m.kind, giver: m.giver, giverPlanet: m.giverPlanet, target: m.target,
    repGiver: T.repGiver, repTarget: T.repTarget, story: m.story || 0, gold, bonusWon: !!bonus, repUp: up > 0,
  });
  nudgeSwap(w, T.shine);
  pledgeTip(w, m.giver);
  if (c.rank > cap) {
    if (cls(c) === 1) tip(w, 'bigger1', 'all', 'The jobs have stopped getting bigger. Ask a shipyard about a frigate!');
    else if (cls(c) === 2) tip(w, 'bigger2', 'all', c.ally ? 'The jobs have stopped getting bigger. Ask your allies about their flagship!' : 'The jobs have stopped getting bigger. Flagships are for sworn allies: take an oath!');
  }
  // 8 the end of the war
  if (m.story === 3) win(w);
  emit(w, { type: 'save' });
}

export function dropMission(w, m) {
  const c = w.c;
  addRep(w, m.giver, REP.abandon, 'abandon');
  c.boost.overclock = 0; c.boost.fed = 0;
  if (m.legacy) c.quest = null; else c.mission = null;
  c.offers = {};
  applyCrewPerks(w);
  say(w, m.giver === c.ally ? 'Mission abandoned.' : `Mission abandoned. ${FACTIONS[m.giver].name} trust you a little less.`, 'warn');
  emit(w, { type: 'save' });
}

// A legacy quest as settlement sees it.
const questAsMission = (q) => ({
  legacy: questTemplate(q), tpl: null, kind: `legacy:${q.type}`, uid: q.id, giver: q.giver, giverPlanet: q.giverPlanet,
  target: q.target, gold: q.gold, bonusGold: 0, story: q.type === 'final' ? 3 : 0, dest: q.dest || null,
});

export function completeQuest(w) {
  const q = w.c.quest;
  if (!q) return;
  releaseQuestShips(w, q);
  settleMission(w, questAsMission(q), { bonus: false });
}

export function abandonQuest(w) {
  const q = w.c.quest;
  if (!q) return;
  dropQuestShips(w, q);
  dropMission(w, questAsMission(q));
}

// A delivery handed in at its planet (the hail completes it).
function deliverQuest(w, pl) {
  const q = w.c.quest;
  if (!q || q.type !== 'delivery' || q.dest !== pl.id) return null;
  const cargo = q.cargo, gold = q.gold;
  completeQuest(w);
  const what = cargo ? cargo[0].toUpperCase() + cargo.slice(1) : 'The cargo';
  return talkNode(w, pl, 'happy', `${what}! Finally! Here is ${gold} gold. You have no idea how long we have waited for this.`, 'Happy to help');
}

// ---------------------------------------------------------------- the pledge (40 3.2) and the win (§11)

export function pledge(w, f, planet) {
  const c = w.c;
  if (!FACTIONS[f] || c.ally) return false;
  const pl = typeof planet === 'string' ? planetById(w, planet) : planet;
  const t0 = tierOf(c, f);
  c.ally = f;
  c.homePort = pl && pl.faction === f ? pl.id : FACTIONS[f].yard;
  c.livery = f;
  c.pledgeT = c.time;
  setRep(w, f, 100, 'pledge', true);
  emit(w, { type: 'repTier', faction: f, from: t0, to: 'ALLIED' });
  for (const r of rivalsOf(f)) setRep(w, r, c.rep[r] + REP.pledgeHit, 'pledge', true);
  for (const g of FACTION_IDS) if (g !== f && c.rep[g] > REP.capPledged) setRep(w, g, REP.capPledged, 'pledge', true);
  c.story = { chapter: 0, sideSince: 0, enemy: storyEnemyOf(c), rs: null, dockAng: 0 };
  storyInit(w);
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
  say(w, `Home port moved to ${pl.name}. The pantry and the free repairs come with it.`, 'good');
  return true;
}

export function win(w) {
  const c = w.c;
  if (!c.ally) return;
  c.won = c.ally;
  c.flags.crown = 1;
  for (const f of FACTION_IDS) if (c.rep[f] < -10) setRep(w, f, -10, 'peace', true);
  c.offers = {};
  applyCrewPerks(w);
  patrolTeams(w);
  emit(w, { type: 'trophy', faction: c.ally });
  w.pendingDialog = { t: 2.5, make: () => victoryNode(w, planetById(w, c.homePort)) };
}

// ---------------------------------------------------------------- the view-model the HUD and menus draw (40 3.6)

const BANNER = {
  ally: { men: 'CREW OF DESTINY', plush: 'HONORARY PLUSHIES', fantasy: 'CHAMPIONS OF THE FREE', pirates: 'CREW OF THE ROCK' },
  won: { men: 'RULERS OF THE GALAXIA (TIDILY)', plush: 'HUGGERS OF THE GALAXIA', fantasy: 'HEROES OF THE FREE GALAXIA', pirates: 'PIRATE KINGS' },
};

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
    planets[p.id] = { label: `${FACTIONS[p.faction].short} · ${tier}${home ? ' · HOME' : ''}${role === 'rival' || role === 'enemy' ? ' · RIVAL' : ''}`, tier, home, role };
  }
  const boosts = [];
  if (ally === 'plush') boosts.push({ id: 'stuffing', on: c.perk.stuffing > 0 });
  if (ally === 'fantasy') boosts.push({ id: 'wingman', on: !c.perk.wingDown });
  if (c.boost.overclock) boosts.push({ id: 'overclock', on: true });
  if (c.boost.fed) boosts.push({ id: 'fed', on: true });
  if (c.boost.glitter > 0) boosts.push({ id: 'glitter', on: true });
  if (c.boost.insured) boosts.push({ id: 'insured', on: true });
  const banner = c.won ? BANNER.won[c.won] : ally ? BANNER.ally[ally] : c.origin === 'pirates' ? 'FREELANCE SCOUNDRELS' : 'FREE AGENTS';
  return { banner, ally, homePort: c.homePort, crown: !!c.won, chips, planets, boosts };
}

// Lines on the ship being flown that hold an item (the stock gun does not count).
export const fittedLines = (c) => LINES.reduce((n, l) => n + (c.ships[c.hull].tech[l] ? 1 : 0), 0);
