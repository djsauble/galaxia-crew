// Saves: campaign state <-> string (40 §10). Pure: main.js does the storage (storage.js).
import { clamp } from './util.js';
import { FACTIONS, PLANETS, LINES } from './data.js';
import { ORIGINS, LIVERIES, NPC_NAMES, blankCampaign, rivalsOf, storyEnemyOf } from './campdata.js';
import { HULLS, CLASS } from './hulldata.js';
import { TECH } from './techdata.js';
import { WILD_BY_ID, SITE_BY_ID, RELICS, EVENT_BY_ID } from './wilddata.js';
import { stripMission } from './missions.js';

// ---------------------------------------------------------------- field helpers (40 10.4); none can throw

const int = (x, dflt, lo, hi) => (Number.isFinite(x) ? clamp(Math.trunc(x), lo, hi) : dflt);
const num = (x, dflt) => (Number.isFinite(x) ? x : dflt);
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const obj = (x) => (isObj(x) ? x : {});
const fac = (x) => (typeof x === 'string' && Object.hasOwn(FACTIONS, x) ? x : null);
const planet = (x, dflt) => (PLANETS.some((p) => p.id === x) ? x : dflt);
const planetOfFaction = (x, f) => PLANETS.some((p) => p.id === x && p.faction === f);
const strOr = (x, max, dflt) => (typeof x === 'string' && x.length <= max ? x : dflt);

// ---------------------------------------------------------------- serialize / deserialize

// The mission is saved rewound to its last checkpoint (30 1.10); the board cache is never saved (40 10.2).
export function serialize(c) {
  let mission = null;
  try { mission = c.mission ? stripMission(c.mission) : null; } catch { mission = null; }
  const x = c.wild || {}; // the version before the wild worlds drops c.wild but keeps flags: a copy there survives a visit to it
  return JSON.stringify({ ...c, offers: {}, mission, flags: { ...c.flags, wildDone: x.done || {}, wildRelics: x.relics || {} } });
}

export function deserialize(str) {
  try {
    const o = JSON.parse(str);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    if (Number(o.v) === 2) return sanitize(o);
    if (Number(o.v) === 1 || (o.v === undefined && Array.isArray(o.slots) && typeof o.up === 'object')) return sanitize(migrateV1(o));
    return null; // newer or unknown version: do not guess
  } catch { return null; }
}

// ---------------------------------------------------------------- sanitize (40 10.5)

const KEEP_TECH = (line, t) => {
  if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !Object.hasOwn(TECH, t.id) || TECH[t.id].line !== line || t.id === 'plasma') return null;
  return { id: t.id, mk: int(t.mk, 1, 1, 3), paid: int(t.paid, 0, 0, 999999) };
};

// Only finite numbers (as integers), true (as 1) and plain objects of those survive (tips, flags).
function flat(x, depth = 0) {
  const out = {};
  for (const [k, v] of Object.entries(obj(x))) {
    if (Number.isFinite(v)) out[k] = Math.trunc(v);
    else if (v === true) out[k] = 1;
    else if (depth === 0 && v && typeof v === 'object' && !Array.isArray(v)) out[k] = flat(v, 1);
  }
  return out;
}

// Known keys of a default object, each through an int guard.
function ints(dflt, x, lo = 0, hi = 1e9) {
  const o = obj(x);
  for (const k of Object.keys(dflt)) dflt[k] = int(o[k], dflt[k], lo, hi);
  return dflt;
}

// A map of string keys to non-negative integers (visits, chat, encCount).
function counts(x, keyOk = () => true) {
  const out = {};
  for (const [k, v] of Object.entries(obj(x))) if (keyOk(k) && Number.isFinite(v)) out[k] = clamp(Math.trunc(v), 0, 1e9);
  return out;
}

export function sanitize(o) {
  if (!o || typeof o !== 'object' || !Object.hasOwn(ORIGINS, o.origin)) return null;
  const origin = ORIGINS[o.origin];
  const c = blankCampaign(o.origin);

  // 1-3 gold, allegiance, reputation
  c.gold = int(o.gold, c.gold, 0, 999999);
  c.ally = fac(o.ally); c.won = fac(o.won);
  if (c.won && !c.ally) c.ally = c.won;
  c.exAlly = fac(o.exAlly) !== c.ally ? fac(o.exAlly) : null;
  const rep = obj(o.rep);
  for (const f of Object.keys(c.rep)) c.rep[f] = int(rep[f], c.rep[f], -100, 100);
  const cap = c.ally ? (c.won ? 60 : 45) : 60;
  for (const f of Object.keys(c.rep)) c.rep[f] = f === c.ally ? 100 : Math.min(cap, c.rep[f]);

  // 4-5 the hangar and the ship being flown
  c.ships = {};
  for (const [id, s] of Object.entries(obj(o.ships))) {
    const h = Object.hasOwn(HULLS, id) && HULLS[id];
    if (!h || !h.playable) continue;
    if (h.cls === 3 && h.faction !== c.ally && h.faction !== c.exAlly) continue;
    const so = obj(s), to = obj(so.tech), tech = {};
    for (const line of LINES) tech[line] = KEEP_TECH(line, to[line]);
    c.ships[id] = { tech, hp: clamp(num(so.hp, 1), 0.05, 1), paid: int(so.paid, 0, 0, 999999) };
  }
  if (!Object.keys(c.ships).length) c.ships = blankCampaign(o.origin).ships;
  c.hull = Object.hasOwn(c.ships, o.hull) ? o.hull : Object.keys(c.ships)[0];

  // 6-7 home port, livery, last planet
  if (c.ally) {
    const F = FACTIONS[c.ally];
    c.homePort = planetOfFaction(o.homePort, c.ally) ? o.homePort : F.yard || F.planets[0];
  }
  c.livery = LIVERIES.includes(o.livery) ? o.livery : c.ally || origin.livery;
  c.pledgeT = c.ally && Number.isFinite(o.pledgeT) ? Math.max(0, o.pledgeT) : null;
  c.lastPlanet = planet(o.lastPlanet, origin.start);

  // 8 consumables, counters, timers, rank
  c.rations = int(o.rations, c.rations, 0, 99);
  c.cells = int(o.cells, c.cells, 0, 99);
  c.ordnance = int(o.ordnance, c.ordnance, 0, 99);
  c.rationT = clamp(num(o.rationT, 0), 0, 1e6);
  c.repairBank = clamp(num(o.repairBank, 0), 0, 1e6);
  c.time = clamp(num(o.time, 0), 0, 1e9);
  c.kills = int(o.kills, 0, 0, 1e9);
  c.deaths = int(o.deaths, 0, 0, 1e9);
  c.encT = clamp(num(o.encT, c.encT), 5, 600);
  c.encSeen = int(o.encSeen, 0, 0, 1e9);
  c.lastEnc = typeof o.lastEnc === 'string' && o.lastEnc.length <= 20 ? o.lastEnc : null;
  c.visitsTotal = int(o.visitsTotal, 0, 0, 1e9);
  c.missionsDone = int(o.missionsDone, 0, 0, 9999);
  c.rank = int(o.rank, Math.min(8, c.missionsDone + 1), 1, 8);

  // 9 story
  const st = obj(o.story);
  c.story.chapter = c.won ? 3 : int(st.chapter, 0, 0, 3);
  c.story.sideSince = int(st.sideSince, 0, 0, 99);
  if (c.ally) {
    const e = fac(st.enemy);
    c.story.enemy = e && e !== c.ally && (rivalsOf(c.ally).includes(e) || e === c.exAlly) ? e : storyEnemyOf(c);
  }
  c.story.rs = c.story.enemy && planetOfFaction(st.rs, c.story.enemy) ? st.rs : null;
  c.story.dockAng = num(st.dockAng, 0);

  // 10 small maps
  const pk = obj(o.perk);
  c.perk.stuffing = int(pk.stuffing, 0, 0, 1);
  c.perk.wingName = strOr(pk.wingName, 40, null);
  if (c.ally === 'fantasy' && !c.perk.wingName) c.perk.wingName = NPC_NAMES.fantasy[0];
  c.perk.wingDown = pk.wingDown === true || pk.wingDown === 1;
  ints(c.boost, o.boost, 0, 3);
  for (const k of ['overclock', 'fed', 'insured']) c.boost[k] = Math.min(1, c.boost[k]);
  ints(c.stats, o.stats, 0, 1e9);
  ints(c.doneBy, o.doneBy, 0, 9999);
  ints(c.doneSince, o.doneSince, 0, 9999);
  c.visits = counts(o.visits, (k) => planet(k, null));
  c.chat = counts(o.chat, (k) => planet(k, null));
  c.encCount = counts(o.encCount, (k) => k.length <= 20);
  c.tips = flat(o.tips);
  c.flags = flat(o.flags);

  // 10b exploring (91 §5): only sites, worlds, relics and events that exist; a rumour about an explored site is old news
  const wo = isObj(o.wild) ? o.wild : { done: c.flags.wildDone, relics: c.flags.wildRelics }, own = (table) => (k) => Object.hasOwn(table, k), marks = (x, table) => Object.fromEntries(Object.keys(counts(x, own(table))).filter((k) => x[k] >= 1).map((k) => [k, 1]));
  for (const [k, v] of Object.entries(counts(wo.done, own(SITE_BY_ID)))) if (v >= 1) c.wild.done[k] = Math.min(v, c.missionsDone + 1);
  c.wild.known = marks(wo.known, SITE_BY_ID);
  c.wild.seen = marks(wo.seen, WILD_BY_ID);
  c.wild.relics = marks(wo.relics, RELICS);
  c.wild.lead = typeof wo.lead === 'string' && own(SITE_BY_ID)(wo.lead) && !c.wild.done[wo.lead] ? wo.lead : null;
  c.wild.evAt = int(wo.evAt, 0, 0, c.visitsTotal);
  c.wild.evSeen = counts(wo.evSeen, own(EVENT_BY_ID));
  const deal = obj(wo.deal);
  if (planet(deal.planet, null) && int(deal.pct, 0, 0, 25) > 0) c.wild.deal = { planet: deal.planet, pct: int(deal.pct, 0, 0, 25) };

  delete c.flags.wildDone; delete c.flags.wildRelics;

  // 11-12 the mission (revived or dropped by startCampaign), the framework's bag, the uid counter
  c.mission = isObj(o.mission) ? o.mission : null;
  // A save from the phase 1-2 builds may hold a v1-style quest. It becomes a mission nobody can revive, so
  // startCampaign drops it and the crew hears the lost-paperwork line once.
  if (!c.mission && isObj(o.quest)) c.mission = { v: 0, tpl: null, quest: strOr(o.quest.type, 20, null) };
  c.missionBag = bag(o.missionBag);
  c.mid = int(o.mid, 1, 1, 1e9);
  return c;
}

function bag(x) {
  let b = {};
  try {
    const s = JSON.stringify(obj(x));
    if (s.length <= 20000) b = JSON.parse(s);
  } catch { b = {}; }
  b.mlog = Array.isArray(b.mlog) && b.mlog.length <= 4 && b.mlog.every((t) => typeof t === 'string') ? b.mlog : [];
  const md = obj(b.mdone);
  b.mdone = Object.values(md).every((n) => Number.isInteger(n) && n >= 0) ? md : {};
  return b;
}

// ---------------------------------------------------------------- migrateV1 (40 10.6)

// v1 prices, frozen into the migration because v2 data no longer has them.
const V1 = {
  up: { hull: [120, 220, 360], shield: [120, 220, 360], engine: [100, 200, 320], reactor: [150, 280, 450], cargo: [80, 160] },
  wpn: { plasma: 100, disint: 260, missile: 220, nano: 240, ram: 150, decoy: 120 },
  hull: { tricannon: 500, destroyer: 650, dreadnought: 1500 },
  kit: { adventurers: { hull: 'tricannon', wpn: ['plasma', 'decoy'] }, pirates: { hull: 'destroyer', wpn: ['plasma', 'ram'] } },
};
const FAV_ORDER = ['men', 'plush', 'fantasy'];

export function migrateV1(o) {
  o = obj(o);
  const origin = Object.hasOwn(ORIGINS, o.origin) ? o.origin : 'adventurers';
  const c = blankCampaign(origin);
  const kit = V1.kit[origin];

  // 2 reputation
  const rep = obj(o.rep);
  for (const f of Object.keys(c.rep)) c.rep[f] = int(rep[f], c.rep[f], -100, 100);
  const won = fac(o.won);

  let refund = 0;
  // 3 upgrades
  const up = obj(o.up);
  for (const [k, prices] of Object.entries(V1.up)) {
    const lv = int(up[k], 0, 0, prices.length);
    for (let i = 0; i < lv; i++) refund += prices[i];
  }
  // 4 weapons not in the origin's starting kit
  const ids = new Set([...(Array.isArray(o.slots) ? o.slots : []), ...(Array.isArray(o.locker) ? o.locker : [])]);
  for (const id of ids) if (Object.hasOwn(V1.wpn, id) && !kit.wpn.includes(id)) refund += V1.wpn[id];
  // 5 ammo
  const ammo = obj(o.ammo);
  refund += 6 * int(ammo.missile, 0, 0, 16) + 4 * int(ammo.decoy, 0, 0, 10);
  c.ordnance = 0;

  // 6 hulls
  let fav = null;
  for (const f of origin === 'pirates' ? ['pirates', ...FAV_ORDER] : [...FAV_ORDER, 'pirates']) if (fav === null || c.rep[f] > c.rep[fav]) fav = f;
  const map = (h) => (h === 'tricannon' ? 'tricannon' : h === 'destroyer' ? 'rustbucket' : h === 'dreadnought' ? (won ? `${won}3` : `${fav}2`) : null);
  const owned = new Set([...(Array.isArray(o.hullsOwned) ? o.hullsOwned : []), o.hull].filter((h) => Object.hasOwn(V1.hull, h)));
  for (const h of owned) {
    const n = map(h);
    if (!HULLS[n]) continue;
    c.ships[n] = c.ships[n] || { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: 0 };
    if (h !== kit.hull) refund += Math.max(0, V1.hull[h] - (HULLS[n].price || 0));
  }
  const flown = map(o.hull);
  c.hull = flown && c.ships[flown] ? flown : ORIGINS[origin].hull;
  if (!c.ships[c.hull]) c.ships[c.hull] = blankCampaign(origin).ships[c.hull] || { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: 0 };

  // 7 gold
  c.gold = int(o.gold, c.gold, 0, 999999) + refund;
  c.stats.v1Refund = refund;

  // 8 progress: the mission count is a statistic now; the rank waits one step above the hull's cap
  c.missionsDone = int(o.questsDone, 0, 0, 9999);
  c.rank = Math.min(8, c.missionsDone + 1, CLASS.levelCap[HULLS[c.hull].cls - 1] + 1);
  const done = obj(o.doneBy);
  for (const f of Object.keys(c.doneBy)) c.doneBy[f] = int(done[f], 0, 0, 999);
  c.kills = int(o.kills, 0, 0, 1e9);
  c.deaths = int(o.deaths, 0, 0, 1e9);
  c.time = clamp(num(o.time, 0), 0, 1e9);
  c.encSeen = int(o.encSeen, 0, 0, 1e9);
  c.encT = 45;

  // 9 place and supplies
  c.lastPlanet = planet(o.lastPlanet, ORIGINS[origin].start);
  c.rations = int(o.rations, 8, 0, 20);
  c.cells = int(o.cells, 2, 0, 7);

  // 10 the v1 quest types do not exist any more: no penalty, just a note
  c.mission = null;
  if (o.quest) c.flags.lostPaperwork = 1;

  // 11 tips an old crew does not need again
  const t = obj(o.tips);
  if (t.arrow) c.tips.fly = 1;
  for (const k of ['lock', 'repair', 'warp']) if (t[k]) c.tips[k] = 1;
  if (c.missionsDone > 0) for (const k of ['welcome', 'cruise', 'brake', 'battle', 'practice']) c.tips[k] = 1;

  // 12 allegiance: only a won v1 save is pledged
  if (won) {
    c.won = won; c.ally = won; c.livery = won; c.story.chapter = 3; c.flags.crown = 1;
    if (planetOfFaction(c.lastPlanet, won)) c.homePort = c.lastPlanet;
  }
  c.flags.migrated = 1;
  return c;
}
