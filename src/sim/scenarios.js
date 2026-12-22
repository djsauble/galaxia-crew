// Reference fights and debug starts shared by the tests, the fight sweep and main.js's ?scenario= (90 8.9):
// the reference loadouts (LOADOUT, 20 8.2), applyLoadout, and buildScenario for 'raid', 'finale', 'range' and
// 'tpl' (one mission template, accepted and ready to fly: tests/missions.mjs and ?scenario=tpl) and 'wild' (the crew
// arriving at a place on a wild world, 91 §5).
import { TAU, clamp } from './util.js';
import { FACTIONS, FACTION_IDS, WAR_FACTIONS, LINES, PLANETS, SUN, WORLD_R } from './data.js';
import { bodyPosAt } from './core.js';
import { HULLS } from './hulldata.js';
import { TECH, TECH_GRID, techPrice, ordnanceCap } from './techdata.js';
import { MT, MISSIONS } from './missiondata.js';
import { REP } from './campdata.js';
import { makeShip } from './ships.js';
import { planetById, removeShip, clearTransients } from './world.js';
import { spawnShip, spawnGroup, buildSquad } from './enemies.js';
import { newCampaign, startCampaign, makePlayerShip, setRep, pledge } from './campaign.js';
import { offersFor, acceptMission, reviveMission, storyInit } from './missions.js';
import { missionAnchor } from './spawns.js';
import { siteWorld } from './wilds.js';
import { WILD_BY_ID, SITE_BY_ID, SITE_WORLD } from './wilddata.js';

const KITS = ['men', 'plush', 'fantasy', 'pirates'];
const FINALE_LEVEL = [5, 7, 8]; // the finale flown in a class 1 / 2 / 3 hull uses that level's row (20 8.2)

// ---------------------------------------------------------------- reference loadouts (20 8.2)

// LOADOUT[level][kit] = { hull, tech: { gun, heavy, defense, drive } }, each line { id, mk } (paid 0 when free)
// or null (a null gun is stock plasma). Kit = hull and every item from that faction's column. The pirate kit
// flies the Rustbucket with its free Getaway Boosters I in class 1, as the pirate origin starts.
const item = (line, kit) => ({ id: TECH_GRID[line][kit], mk: 1 });
function refRow(L, kit) {
  const t = { gun: null, heavy: null, defense: null, drive: null };
  if (L <= 5) {
    if (kit === 'pirates') t.drive = { id: 'boosters', mk: 1, paid: 0 };
    if (L >= 2) t.defense = item('defense', kit);
    if (L >= 3) t.gun = item('gun', kit);
    if (L >= 4) t.heavy = item('heavy', kit);
    return { hull: kit === 'pirates' ? 'rustbucket' : 'tricannon', tech: t };
  }
  if (L >= 7) { t.defense = item('defense', kit); t.gun = item('gun', kit); t.heavy = item('heavy', kit); }
  return { hull: `${kit}${L >= 8 ? 3 : 2}`, tech: t };
}
const freeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v); return Object.freeze(o); };
const rows = {};
for (let L = 1; L <= 8; L++) { rows[L] = {}; for (const kit of KITS) rows[L][kit] = refRow(L, kit); }
export const LOADOUT = freeze(rows);

// What the crew paid for a line: every mark up to mk, at the hull's class price.
function paidFor(line, mk, cls) {
  let n = 0;
  for (let m = 1; m <= mk; m++) n += techPrice(line, m, cls);
  return n;
}

// Sets c.rank, c.hull, c.ships (one hull, that tech), full ordnance, cells and rations, FRIENDLY standing with
// the kit's faction, and rebuilds the crew's ship where it is (20 9.4). over: { hull, tech } replaces the row's
// hull or tech (buildScenario's tech, item and hull options).
export function applyLoadout(w, c, level, kit = 'men', over = null) {
  const L = clamp((level | 0) || 1, 1, 8);
  const ref = LOADOUT[L][kit] || LOADOUT[L].men;
  const hullId = (over && over.hull) || ref.hull, h = HULLS[hullId];
  const src = (over && over.tech) || ref.tech;
  const tech = { gun: null, heavy: null, defense: null, drive: null };
  for (const line of LINES) {
    const t = src[line];
    if (!t || (line === 'gun' && t.id === 'plasma')) continue;
    const mk = clamp(t.mk || 1, 1, 3);
    tech[line] = { id: t.id, mk, paid: t.paid ?? paidFor(line, mk, h.cls) };
  }
  c.hull = hullId;
  c.ships = { [hullId]: { tech, hp: 1, paid: h.price } };
  c.rank = L;
  c.ordnance = ordnanceCap(h.cls);
  c.cells = Math.max(c.cells || 0, h.cls > 1 ? 3 : 2);
  c.rations = Math.max(c.rations || 0, 6);
  if (w.c === c) {
    if (c.rep && kit in c.rep && c.rep[kit] < REP.friendly) setRep(w, kit, REP.friendly, 'loadout', true);
    const old = w.player && w.player.alive ? w.player : null;
    makePlayerShip(w, old ? null : planetById(w, c.lastPlanet) || w.planets[0]);
  }
  return w.player;
}

// ---------------------------------------------------------------- quiet space

// A point well clear of the sun, the belt and every planet's sphere of influence for the next five minutes
// (planets drift 9 u/s), so a fight is only the fight. Deterministic: depends on w.t only.
const RADII = [3500, 4900, 8100, 9350, 10850, 12600];
const BP = { x: 0, y: 0 };
function quietPoint(w, out = { x: 0, y: 0 }) {
  let best = -Infinity;
  for (const R of RADII) {
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * TAU, x = Math.cos(a) * R, y = Math.sin(a) * R;
      let m = R - SUN.heatR;
      for (const p of w.worlds) {
        for (let t = 0; t <= 300 && m > best; t += 20) {
          bodyPosAt(p, w.t + t, BP);
          m = Math.min(m, Math.hypot(BP.x - x, BP.y - y) - p.soi);
        }
      }
      if (m > best) { best = m; out.x = x; out.y = y; }
    }
  }
  return out;
}

// ---------------------------------------------------------------- scenarios

// opts (numbers may come as strings from the URL): kind 'raid' | 'finale' | 'range' | 'tpl'; level 1..8 (raid,
// range, tpl); cls 1..3 (finale, and a story finale's hull class); kit 'men' | 'plush' | 'fantasy' | 'pirates';
// fleet (the enemy faction); tech:
//   'full' (default; 'ref' for tpl): the level's hull with Mk `mk` of the kit's item on all four lines
//   'ref':  exactly the 20 8.2 row (what the sweeps measure)
//   'none': the hull with nothing fitted
// item + mk: just that item fitted (the firing range). hull: another player hull.
// tpl: tpl (template id), legend (the legend variant, level 8), revive (a stripped instance to load instead of a
// fresh offer, for the save tests). See tplScenario.
// → { kind, level, cls, kit, fleet, tech, point, foes: [ids], allies: [ids], boss } (tpl adds tpl, planet, mission)
//   or null for an unknown kind or template.
// wild: tpl is a world or a site of wilddata.js (default: the first site of Mossball), level and kit as for a raid; no random
// encounters and nothing saved up. → { kind, level, cls, kit, world, site, point, foes, allies, boss }.
export function buildScenario(w, opts = {}) {
  const o = readOpts(w, opts);
  if (o.kind === 'range') return range(w, o);
  if (o.kind === 'raid' || o.kind === 'finale') return fight(w, o);
  if (o.kind === 'tpl') return tplScenario(w, o, opts);
  if (o.kind === 'wild') return wildScenario(w, o, opts);
  return null;
}

function readOpts(w, opts) {
  const num = (v, d) => (v == null || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
  const kit = KITS.includes(opts.kit) ? opts.kit : 'men';
  const kind = opts.kind || opts.scenario || 'raid';
  const war = kind === 'finale';
  const foes = war ? WAR_FACTIONS : FACTION_IDS;
  const fleet = foes.includes(opts.fleet) && opts.fleet !== kit ? opts.fleet : foes.find((f) => f !== kit);
  return {
    kind, kit, fleet,
    level: clamp(Math.round(num(opts.level, 3)), 1, 8),
    cls: clamp(Math.round(num(opts.cls, 3)), 1, 3),
    tech: opts.tech || (kind === 'tpl' ? 'ref' : 'full'),
    mk: clamp(Math.round(num(opts.mk, 1)), 1, 3),
    item: TECH[opts.item] ? opts.item : null,
    hull: HULLS[opts.hull] ? opts.hull : null,
  };
}

// The loadout override for applyLoadout (null = the reference row).
function techFor(o, L) {
  const hull = o.hull || LOADOUT[L][o.kit].hull;
  if (o.item) return { hull, tech: { [TECH[o.item].line]: { id: o.item, mk: o.mk } } };
  if (o.tech && typeof o.tech === 'object') return { hull, tech: o.tech };
  if (o.tech === 'none') return { hull, tech: {} };
  if (o.tech === 'ref') return o.hull ? { hull, tech: LOADOUT[L][o.kit].tech } : null;
  const t = {};
  for (const line of LINES) t[line] = { id: TECH_GRID[line][o.kit], mk: o.mk };
  return { hull, tech: t };
}

// The side of the fight's centre the crew starts on: sunward when the centre is far out, so nobody starts near
// the world edge.
const crewSide = (P) => Math.atan2(P.y, P.x) + (Math.hypot(P.x, P.y) > 8000 ? Math.PI : 0);

// The crew at rest, nose on to the fight's centre.
function place(s, x, y, a) {
  s.x = x; s.y = y; s.vx = 0; s.vy = 0; s.a = a; s.rawAim = a;
  if (s.ctl) s.ctl.aim = a;
}

// The raid (std(L) plus two freighters of one fleet, at level L, with MT.scrap as missions spawn them) or the
// finale core (30 4.1 as D42 tuned it: the flagship on MT.finaleBoss's ladder and std(L) escorts at the class
// factor, and the crew's allies one level up), around a crew with the level's loadout (20 8.4, 9.4).
function fight(w, o) {
  if (!w.c) startCampaign(w, newCampaign(o.kit === 'pirates' ? 'pirates' : 'adventurers'));
  const c = w.c;
  c.encT = 1e9; // no random encounters in a reference fight
  const finale = o.kind === 'finale';
  const L = finale ? FINALE_LEVEL[o.cls - 1] : o.level;
  applyLoadout(w, c, L, o.kit, techFor(o, L));
  const P = quietPoint(w), dir = crewSide(P);
  const home = { x: P.x, y: P.y }, ux = Math.cos(dir), uy = Math.sin(dir);
  const D = finale ? 1300 : 1100;
  place(w.player, P.x + ux * D, P.y + uy * D, dir + Math.PI);
  const info = { kind: o.kind, level: L, cls: HULLS[c.hull].cls, kit: o.kit, fleet: o.fleet, tech: typeof o.tech === 'string' ? o.tech : 'custom', point: home, foes: [], allies: [], boss: null };
  if (!finale) {
    const scrap = MT.scrap[L - 1] || 1;
    for (const s of spawnGroup(w, buildSquad('std', L, o.fleet), o.fleet, 'E', P.x, P.y, L, { mode: 'patrol', home, homeR: 420, dmgMul: scrap, a: dir })) info.foes.push(s.id);
    for (const s of spawnGroup(w, ['freighter', 'freighter'], o.fleet, 'E', P.x, P.y, L, { mode: 'patrol', home, homeR: 600, dmgMul: scrap, a: dir }, 180)) info.foes.push(s.id);
    return info;
  }
  const f = MT.finaleClass[info.cls - 1]; // the same class factor a story finale's spawns get (spawns.js)
  const mul = { hpMul: f, shieldMul: f, dmgMul: f, a: dir };
  // the boss on its own level ladder and std(L) escorts, as the story finales spawn them (D42; tests/balance.mjs finaleFight)
  const lad = (MT.finaleBoss || []).find((r) => r[0] === L) || [L, 1, 1, 1];
  const boss = spawnShip(w, 'flagship', o.fleet, 'E', P.x, P.y, L, { tag: 'boss', mode: 'guard', home, homeR: 300, hpMul: f * lad[2], shieldMul: f * lad[3], dmgMul: f * lad[1], a: dir });
  info.boss = boss.id; info.foes.push(boss.id);
  for (const s of spawnGroup(w, buildSquad('std', L, o.fleet), o.fleet, 'E', P.x - ux * 500, P.y - uy * 500, L, { tag: 'obj', mode: 'patrol', home, homeR: 500, ...mul }, 160)) info.foes.push(s.id);
  const ax = P.x + ux * (D - 300), ay = P.y + uy * (D - 300);
  for (const s of spawnGroup(w, ['frigate', 'fighter', 'fighter', 'scout'], o.kit, 'P', ax, ay, Math.min(8, L + 1), { tag: 'ally', mode: 'follow', home: w.player, homeR: 220, hpMul: 1.5, dmgMul: 1.3, a: dir + Math.PI }, 140)) info.allies.push(s.id);
  return info;
}

// The crew at rest above a wild world, a little to one side of the place it came for, nose on to it.
function wildScenario(w, o, opts) {
  const id = opts.tpl || 'mossball', siteId = SITE_BY_ID[id] ? id : WILD_BY_ID[id] ? WILD_BY_ID[id].sites[0].id : null;
  if (!siteId) return null;
  if (!w.c) startCampaign(w, newCampaign(o.kit === 'pirates' ? 'pirates' : 'adventurers'));
  const c = w.c, b = w.wilds.find((q) => q.id === SITE_WORLD[siteId]), s = b.sites.find((q) => q.id === siteId);
  c.encT = 1e9;
  applyLoadout(w, c, o.level, o.kit, techFor(o, o.level));
  c.missionsDone = Math.max(c.missionsDone, o.level - 1);
  const at = siteWorld(b, s), P = siteWorld(b, { ang: s.ang + 0.35 }, {}, 950);
  place(w.player, P.x, P.y, Math.atan2(at.y - P.y, at.x - P.x));
  return { kind: 'wild', level: o.level, cls: HULLS[c.hull].cls, kit: o.kit, fleet: o.fleet, tech: typeof o.tech === 'string' ? o.tech : 'custom', world: b.id, site: s.id, point: at, foes: [], allies: [], boss: null };
}

// The firing range: no campaign (w.c null, w.range true), the crew's ship alone in quiet space, and a row of
// target dummies of one fleet that never move or shoot back.
function range(w, o) {
  for (let i = w.ships.length - 1; i >= 0; i--) removeShip(w, w.ships[i]);
  clearTransients(w);
  w.c = null; w.range = true; w.dialog = null; w.pendingDialog = null;
  const over = techFor(o, o.level) || { hull: LOADOUT[o.level][o.kit].hull, tech: LOADOUT[o.level][o.kit].tech };
  const h = HULLS[over.hull], tech = { gun: { id: 'plasma', mk: 1 }, heavy: null, defense: null, drive: null };
  for (const line of LINES) { const t = over.tech[line]; if (t) tech[line] = { id: t.id, mk: clamp(t.mk || 1, 1, 3) }; }
  const P = quietPoint(w), dir = crewSide(P);
  const s = makeShip(w, {
    type: 'player', model: h.id, hull: h, cls: h.cls, K: h.K, team: 'P', name: h.name, isPlayer: true,
    x: P.x, y: P.y, a: dir + Math.PI, radius: h.radius, tech, perk: h.perk, radarBonus: h.perk === 'computer' ? 1 : 0,
  });
  w.player = s; w.lock = null; w.lockPoint = null;
  place(s, P.x + Math.cos(dir) * 500, P.y + Math.sin(dir) * 500, dir + Math.PI);
  const info = { kind: 'range', level: o.level, cls: h.cls, kit: o.kit, fleet: o.fleet, tech: o.item || o.tech, point: { x: P.x, y: P.y }, foes: [], allies: [], boss: null };
  const nx = -Math.sin(dir), ny = Math.cos(dir);
  ['fighter', 'frigate', 'bulwark'].forEach((type, i) => {
    const d = spawnShip(w, type, o.fleet, 'E', P.x + nx * (i - 1) * 220, P.y + ny * (i - 1) * 220, o.level, { a: dir, mode: 'park' });
    d.ai = null; // a dummy: it holds still and never fires
    info.foes.push(d.id);
  });
  return info;
}

// ---------------------------------------------------------------- one mission template (tests/missions.mjs, ?scenario=tpl)

// The kit a template is flown with when none is given: the giving faction's, else the Men's.
const planetFaction = (id) => (PLANETS.find((p) => p.id === id) || {}).faction;
export const tplKit = (T) => (T.faction && KITS.includes(T.faction) ? T.faction : T.planet ? planetFaction(T.planet) : 'men');

// The level a template is flown at: the given one inside its range, else its lowest. Story chapters: their level in
// use (chapter 1: 4, chapter 2: 5; a finale: the level of the hull class's reference row, 20 8.2).
function tplLevel(T, opts, cls, legend) {
  if (legend) return 8;
  if (T.story === 3 || T.finale) return FINALE_LEVEL[cls - 1];
  const lo = T.story ? Math.max(T.levelMin || (T.story === 1 ? 4 : 5), 1) : (T.lv && T.lv[0]) || 1;
  const hi = T.story ? 8 : (T.lv && T.lv[1]) || 8;
  const n = Number(opts.level);
  return opts.level != null && opts.level !== '' && Number.isFinite(n) ? clamp(Math.round(n), lo, hi) : lo;
}

// Planets that may give the template, the kit's own first.
function giverPlanets(T, kit) {
  let ids = PLANETS.map((p) => p.id);
  if (T.planet) ids = [T.planet];
  else if (T.faction) ids = FACTIONS[T.faction] ? [...FACTIONS[T.faction].planets] : ids;
  else if (T.givers) ids = ids.filter((id) => T.givers.includes(planetFaction(id)));
  return ids.sort((a, b) => (planetFaction(b) === kit) - (planetFaction(a) === kit));
}

// The template's offer, drawn the way the game draws it: boards from offersFor at the giving planets until the
// template shows up (the cache and the recent-missions log are cleared between draws, so nothing excludes it).
function forceOffer(w, T, planets, legend) {
  const c = w.c;
  // a legend is never a template already on the board, and a signature the crew has never flown always is
  if (legend && c.missionBag) c.missionBag.mdone = { ...c.missionBag.mdone, [T.id]: 1 };
  for (let i = 0; i < 600; i++) {
    const pl = planetById(w, planets[i % planets.length]);
    c.offers = {};
    if (c.missionBag) c.missionBag.mlog = [];
    const board = offersFor(w, pl) || [];
    for (const o of board) if (o && !o.locked && o.tpl === T.id && !!o.legend === !!legend) { c.offers = {}; return { offer: o, planet: pl }; }
  }
  c.offers = {};
  return null;
}

// The standing a run needs: nobody hostile, the giver at least at the template's tier; a story chapter pledges
// the crew to its faction with the chapter before it done (and the story enemy `fleet` when given).
function tplStanding(w, T, planets, fleet, legend) {
  const c = w.c;
  for (const f of FACTION_IDS) if (c.rep[f] < REP.neutral) setRep(w, f, REP.neutral, 'scenario', true);
  if (T.story || legend) {
    const f = T.story ? T.faction : planetFaction(planets[0]);
    if (!c.ally) pledge(w, f, planetById(w, FACTIONS[f].planets[0]));
    if (T.story) {
      if (WAR_FACTIONS.includes(fleet) && fleet !== c.ally && c.story.enemy !== fleet) { c.story.enemy = fleet; c.story.rs = null; storyInit(w); }
      c.story.chapter = T.story - 1; c.story.sideSince = 9;
    }
    if (legend) c.won = c.ally;
    return;
  }
  const giver = planetFaction(planets[0]);
  const need = T.minTier === 'FRIENDLY' ? REP.friendly : REP.neutral;
  if (FACTIONS[giver] && c.rep[giver] < need) setRep(w, giver, need, 'scenario', true);
}

// A point dist short of (ax, ay), preferring the side facing (fx, fy), clear of the sun, the planets and the edge.
const PS = { x: 0, y: 0 };
function shortOf(w, ax, ay, fx, fy, dist) {
  const a0 = Math.atan2(fy - ay, fx - ax);
  let best = null, bestScore = -Infinity;
  for (let i = 0; i < 24; i++) {
    const a = a0 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (TAU / 24);
    const x = ax + Math.cos(a) * dist, y = ay + Math.sin(a) * dist, r = Math.hypot(x, y);
    let score = Math.min(r - SUN.heatR - 1400, WORLD_R - 700 - r);
    for (const p of w.worlds) score = Math.min(score, Math.hypot(p.x - x, p.y - y) - p.radius - 700);
    if (score > 0) { PS.x = x; PS.y = y; return PS; }
    if (score > bestScore) { bestScore = score; best = a; }
  }
  PS.x = ax + Math.cos(best) * dist; PS.y = ay + Math.sin(best) * dist;
  return PS;
}

// Parks the crew where a run starts: at the giver planet when the first stage starts at once or close by,
// otherwise max(1900, arriveR + 600) short of the stage's anchor, at rest, nose on (30 7.1, v1 1900).
const AP = { x: 0, y: 0, vx: 0, vy: 0 };
function placeForStage(w, m, idx = m.stage) {
  const T = MISSIONS[m.tpl], st = T && T.stages[idx], s = w.player;
  if (!st || !s) return null;
  let at = st.at;
  for (let i = idx; at == null && i > 0; i--) at = T.stages[i - 1].at;
  missionAnchor(w, m, at || 'giverPlanet', AP);
  const arr = st.arriveR ?? MT.arriveR;
  const D = Math.max(1900, arr + 600), d = Math.hypot(AP.x - s.x, AP.y - s.y);
  if (arr === 0 || d <= D) return { x: AP.x, y: AP.y, moved: false };
  const home = planetById(w, m.giverPlanet) || w.planets[0];
  const P = shortOf(w, AP.x, AP.y, home.x, home.y, D);
  const a = Math.atan2(AP.y - P.y, AP.x - P.x);
  place(s, P.x, P.y, a);
  return { x: AP.x, y: AP.y, moved: true };
}

// opts: tpl, level, kit, cls (a finale's hull class), fleet (the target or story enemy when there is a choice),
// tech/hull/item/mk (as for fights; tech 'none' with hull 'tricannon' is the stock-hull run), legend, revive.
function tplScenario(w, o, opts) {
  const T = MISSIONS[opts.tpl || 'c_delivery'];
  if (!T) return null;
  const legend = !!opts.legend && !T.story;
  const kit = KITS.includes(opts.kit) ? opts.kit : tplKit(T);
  const planets = giverPlanets(T, kit);
  if (!planets.length) return null;
  const origin = planetFaction(planets[0]) === 'pirates' || kit === 'pirates' ? 'pirates' : 'adventurers';
  if (!w.c || (w.c.origin !== origin && !w.c.missionsDone && !w.c.mission)) startCampaign(w, newCampaign(origin));
  const c = w.c;
  c.encT = 1e9; // no random encounters in a proof run
  if (!c.missionBag) c.missionBag = { mlog: [], mdone: {} };
  const L = tplLevel(T, opts, o.cls, legend);
  tplStanding(w, T, planets, opts.fleet, legend);
  const over = techFor({ ...o, kit }, L);
  applyLoadout(w, c, L, kit, over);
  c.missionsDone = Math.max(c.missionsDone || 0, L - 1, 1); // past the first-board rules and the target practice
  const home = planetById(w, planets[0]);
  if (home) makePlayerShip(w, home);
  let m = null, planet = home;
  if (opts.revive) {
    m = reviveMission(w, typeof opts.revive === 'string' ? JSON.parse(opts.revive) : opts.revive);
    if (!m) return null;
    c.mission = m;
    planet = planetById(w, m.giverPlanet) || home;
  } else {
    const got = forceOffer(w, T, planets, legend);
    if (!got) return null;
    planet = got.planet;
    makePlayerShip(w, planet);
    acceptMission(w, got.offer);
    m = c.mission;
    if (!m || m.tpl !== T.id) return null;
    c.offers = {};
  }
  const at = placeForStage(w, m);
  return {
    kind: 'tpl', tpl: T.id, level: m.level ?? L, cls: HULLS[c.hull].cls, kit, fleet: m.target, tech: typeof o.tech === 'string' ? o.tech : 'custom',
    point: at ? { x: at.x, y: at.y } : null, foes: [], allies: [], boss: null, planet: planet ? planet.id : null, mission: m, legend,
  };
}
