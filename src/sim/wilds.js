// The five wild worlds (91 §5): flying low, scanning a place, what guards it, the dialog when the scan is done, what it
// pays, ambushes, supplies that grow back, and the hint that tells the crew what to do. All words and numbers are in
// wilddata.js; what the crew has done is in c.wild (campdata.js) and saved with it.
//
//   updateWilds(w, dt)        the campaign's tick, after the mission's. Sets w.nearWild
//   syncWilds(w)              copies c.wild onto w.wilds[].sites (done, known, again); startCampaign and every find call it
//   resetWilds(w)             forgets everything under way (a new or loaded campaign)
//   wildHint(w, world)        what to do next near a wild world, in missionHint's shape (hint.js), or null. Without `world`: the
//                             ambush under way, else the wild world the crew is at, else a rumour to follow. With `world`: that
//                             one from any distance (the autopilot). One object per sim world, refilled in place. Extra
//                             fields: wild (id), site (id), body (the world, for a pilot to fly round)
//   crewHint(w)               the one hint a screen should show: the mission's, unless the crew is exploring
//   siteWorld(world, site, out, alt)   { x, y } of a site, just above the surface
//   scanningSite(w)           the site the ship is in position to scan (in its ring, slow, nothing in the way; the scan runs if
//                             RADAR has power), or null
//   giveLoot(w, out, at, from)   pays an outcome (wilddata.js) → the words for the dialog. at: a planet, for rep and deals;
//                             from: whose gadget a ship with nothing fitted gets
//   priceOf(w, cost), payCost(w, cost), tryLuck(w, p), optionRow(w, o)   options with a cost and a risk (planetevents.js too)
//   startAmbush(w, o)         { faction, world, site, option, planet }: a squad that means it
//   lootLevel(c)              1..6: what purses and squads are counted by
//   exploreView(c)            plain rows for a map or a log: { worlds: [{ id, name, seen, done, total, lead, again }], relics }
//
// A place needs three stations: HELM flies into the ring just above it and slower than WILD.speedMax against the ground
// (hovering, orbiting low and sitting on the ground all count), ENGINEERING feeds RADAR (2 pips take WILD.secs, more is
// faster), and WEAPONS first clears what guards it. Progress keeps when the crew leaves. The scan uses the events the
// HUD, the effects and the sound already know: scanTick, scanDone, ui 'scan'. Nothing here draws from w.rng until a guard
// has to appear or a gamble is taken, and never while a node is being built, so a run that stays away is untouched.
//
// Guards: 'locks' (two harmless generators) and 'cannon' (a turret) ride with their world, so this tick moves them; a
// 'squad' shows itself when the crew comes close and makes for its place (a crew that explores the rest is left alone). They are tagged 'wild': beating them costs no reputation.
import { clamp } from './util.js';
import { FACTIONS } from './data.js';
import { ENC_SQUADS } from './campdata.js';
import { WILD, WILDS, GOLD, RELICS, FINDS, AGAIN, AGAIN_OPTIONS, SITE_BY_ID, SITE_WORLD, WT, hasRelic, relicNum } from './wilddata.js';
import { fill, WHY } from './camptext.js';
import { HULLS } from './hulldata.js';
import { TECH, TECH_GRID, ordnanceCap } from './techdata.js';
import { emit, say, radarPips, bodyVel } from './core.js';
import { addProp } from './props.js';
import { spawnShip, spawnGroup } from './enemies.js';
import { setMode } from './ai.js';
import { missionBusy, missionHint } from './missions.js';
import { marker, setPoint, resetPools } from './objectives.js';
import { mkNode, opt, grantTech, roman } from './shopnodes.js';
import { addRep, tierOf, missionLevel, rationCap, cellCap, applyCrewPerks, heavyUsesOrdnance, syncHull } from './campaign.js';

const NAG = 6; // seconds between two reminders to a station
const REMATCH = 6; // seconds before a lost game can be played again without flying off first
const PROOF = 1e6; // c.encT above this: a proof run of one mission, nothing else may happen (scenarios.js)

// What is under way in one sim world, never saved: the world whose guards and beacons stand (up), its guards, the site
// the helm is heading for, the ring the ship is in, an ambush, the guards the gunner has been told about, and a site on hold:
// one the crew has just turned down (until it flies off) or lost a game at (until holdT).
const RT = new WeakMap();
function rt(w) {
  let r = RT.get(w);
  if (!r) RT.set(w, (r = { up: null, guards: [], beacons: [], focus: null, ring: null, scanning: false, hold: null, holdT: 0, told: new Set(), tickT: 0, nagT: 0, boostT: 0, fight: null, at: -1, hint: null }));
  return r;
}

export function resetWilds(w) {
  const r = RT.get(w);
  if (r) dropBeacons(w, r);
  RT.delete(w);
  w.nearWild = null;
  for (const b of w.wilds) for (const s of b.sites) { s.prog = 0; s.left = -1; }
  syncWilds(w);
}

export function syncWilds(w) {
  const c = w.c, x = c && c.wild;
  if (!x) return;
  rt(w).at = c.missionsDone;
  for (const b of w.wilds) {
    for (const s of b.sites) {
      s.done = !!x.done[s.id];
      s.known = s.done || !!x.known[s.id] || !!x.seen[b.id];
      s.again = s.done && c.missionsDone >= x.done[s.id] - 1 + WILD.regrow;
    }
  }
}

// ---------------------------------------------------------------- where things are

export function siteWorld(b, s, out = {}, alt = WILD.alt) {
  const R = b.radius + alt;
  out.x = b.x + Math.cos(s.ang) * R; out.y = b.y + Math.sin(s.ang) * R;
  return out;
}

const siteById = (w, id) => { for (const b of w.wilds) for (const s of b.sites) if (s.id === id) return s; return null; };
const todo = (s) => !s.done || s.again;
const guarded = (s) => !s.done && !!s.guard && s.left !== 0;
const cls = (c) => HULLS[c.hull].cls;
export const lootLevel = (c) => clamp(missionLevel(c) - 1, 1, 6);
const the = (s) => `the ${s.name}`;
const up1 = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// Whoever is up to no good out here: pirates, unless they are friends of the crew.
const rogues = (c) => (c.ally === 'pirates' || (!c.ally && c.rep.pirates >= 0) ? 'men' : 'pirates');

const S = { x: 0, y: 0 }, V = { x: 0, y: 0 };

// The site a pilot should make for: the nearest unexplored one, else the nearest with supplies. The one already chosen
// (r.focus, kept by the tick only: a screen that asks for the hint changes nothing) keeps a little lead, so the arrow does
// not flicker, and one on hold is left alone.
function pickSite(w, r, b) {
  const p = w.player;
  let best = null, bd = Infinity;
  for (const s of b.sites) {
    if (!todo(s) || s.id === r.hold) continue;
    siteWorld(b, s, S);
    let d = Math.hypot(S.x - p.x, S.y - p.y);
    if (s.id === r.focus) d *= 0.75;
    if (s.done) d += 1e5;
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

// ---------------------------------------------------------------- the tick

export function updateWilds(w, dt) {
  const c = w.c, p = w.player, r = rt(w);
  if (!c.wild) return;
  if (r.at !== c.missionsDone) regrow(w);
  let b = null, alt = Infinity;
  for (const q of w.wilds) { const d = Math.hypot(q.x - p.x, q.y - p.y) - q.radius; if (d < alt) { alt = d; b = q; } }
  w.nearWild = alt < WILD.near ? b : null;
  r.ring = null; r.scanning = false;
  const quiet = missionBusy(w) || (c.encT > PROOF && !!c.mission);
  if (w.nearWild && !quiet && !w.nearPlanet && !c.wild.seen[b.id]) { c.wild.seen[b.id] = 1; syncWilds(w); say(w, b.blurb, 'quest'); }
  const go = w.nearWild ? pickSite(w, r, b) : null;
  r.focus = go ? go.id : null;
  guards(w, r, b, alt, quiet);
  if (r.fight) ambushTick(w, r);
  if (!w.nearWild || quiet) return;
  // what stands in the way is news once, when the helm makes for it
  for (const g of r.guards) if (g.site.id === r.focus && g.ships && guarded(g.site) && !r.told.has(r.focus)) { r.told.add(r.focus); say(w, WT[g.site.guard], 'warn', 'weapons'); }
  scan(w, r, b, dt);
}

// Missions were done since the last look: word gets round when a place has something to take again.
function regrow(w) {
  const was = [];
  for (const b of w.wilds) was.push(b.sites.some((s) => s.again));
  const first = rt(w).at < 0;
  syncWilds(w);
  if (!first) w.wilds.forEach((b, i) => { if (!was[i] && b.sites.some((s) => s.again)) say(w, fill(WT.regrown, { world: b.name }), 'info'); });
}

function nag(w, r, text, tone, role) {
  if (w.t - r.nagT < NAG && r.nagT > 0) return;
  r.nagT = w.t;
  say(w, text, tone, role);
}

function scan(w, r, b, dt) {
  const c = w.c, p = w.player;
  let s = null;
  for (const q of b.sites) {
    siteWorld(b, q, S);
    const d = Math.hypot(S.x - p.x, S.y - p.y);
    if (q.id === r.hold && (d > WILD.ring * 1.5 || w.t > r.holdT)) r.hold = null;
    if (d < WILD.ring && todo(q)) s = q;
  }
  if (!s || s.id === r.hold || r.fight || w.dialog) return;
  r.ring = s;
  if (guarded(s)) { nag(w, r, WT.busy, 'warn', 'weapons'); return; }
  bodyVel(b, w.t, V);
  if (Math.hypot(p.vx - V.x, p.vy - V.y) > WILD.speedMax) { nag(w, r, WT.fast, 'warn', 'helm'); return; }
  r.scanning = true;
  const pips = radarPips(p);
  if (pips <= 0) { nag(w, r, WT.weak, 'warn', 'eng'); return; }
  if (pips === 1 && !r.boostT) { r.boostT = 1; say(w, WT.boost, 'info', 'eng'); }
  s.prog = Math.min(1, s.prog + (pips / 2 / WILD.secs) * dt);
  r.tickT -= dt;
  siteWorld(b, s, S);
  if (s.prog < 1) {
    if (r.tickT <= 0) { r.tickT = 0.5; emit(w, { type: 'scanTick', x: S.x, y: S.y, prog: s.prog }); }
    return;
  }
  if (w.pendingDialog) return; // somebody is about to speak: the place waits its turn
  emit(w, { type: 'scanDone', x: S.x, y: S.y });
  emit(w, { type: 'ui', name: 'scan' });
  s.prog = 0.5; r.hold = s.id; r.holdT = Infinity; // turned down: fly off and back for a shorter look
  w.pendingDialog = { t: 0.7, make: () => siteNode(w, b, s) };
}

export function scanningSite(w) {
  const r = RT.get(w);
  return r && r.scanning ? r.ring : null;
}

// ---------------------------------------------------------------- guards and beacons

const LOCKS = [-0.3, 0.3]; // bearings of the two locks from their door
function guards(w, r, b, alt, quiet) {
  if (r.up && (r.up !== b || alt > WILD.dead)) takeDown(w, r);
  if (!r.up) {
    if (!b || alt > WILD.live || quiet) return;
    bringUp(w, r, b);
  }
  bodyVel(r.up, w.t, V);
  const p = w.player;
  for (const g of r.guards) {
    if (!g.ships) {
      siteWorld(r.up, g.site, S);
      if (quiet || r.fight || g.site.left === 0 || g.site.id !== r.focus || Math.hypot(S.x - p.x, S.y - p.y) > WILD.guardR) continue;
      callSquad(w, g);
    }
    let n = 0;
    for (let i = 0; i < g.ships.length; i++) {
      const s = g.ships[i];
      if (s.alive && !s.yielded) n++;
      if (!s.immovable) continue;
      siteWorld(r.up, { ang: g.site.ang + g.at[i] }, S, g.alt);
      s.x = S.x; s.y = S.y; s.vx = V.x; s.vy = V.y;
    }
    if (n !== g.site.left) {
      g.site.left = n;
      if (n === 0) { say(w, fill(WT.clear, { site: g.site.name }), 'good'); r.nagT = 0; }
    }
  }
}

function bringUp(w, r, b) {
  const c = w.c, L = clamp(missionLevel(c), 1, 8), f = rogues(c);
  r.up = b; r.guards = []; r.beacons = [];
  for (const s of b.sites) {
    siteWorld(b, s, S);
    r.beacons.push(addProp(w, { kind: 'beacon', skin: 'post', r: WILD.ring, state: todo(s) ? 'next' : 'done', label: null, tag: 'wild', tags: ['wild', s.id], anchor: { a: b.id, ox: S.x - b.x, oy: S.y - b.y } }));
    if (!guarded(s)) continue;
    const g = { site: s, ships: null, at: s.guard === 'locks' ? LOCKS : [0.38], alt: s.guard === 'locks' ? 38 : 44 };
    r.guards.push(g);
    if (s.guard === 'squad') continue;
    const n = s.left < 0 ? g.at.length : s.left, locks = s.guard === 'locks';
    g.ships = [];
    for (let i = 0; i < n; i++) {
      siteWorld(b, { ang: s.ang + g.at[i] }, S, g.alt);
      g.ships.push(spawnShip(w, locks ? 'gen' : 'turret', f, 'E', S.x, S.y, locks ? Math.min(L, 4) : L, {
        tag: 'wild', group: `wild:${s.id}`, name: WT.names[s.guard], noBounty: true, harmless: locks, a: s.ang + g.at[i],
      }));
    }
    s.left = n;
  }
}

// Somebody got here first: they come out from behind the place when the crew is close.
function callSquad(w, g) {
  const c = w.c, r = rt(w), b = r.up, L = lootLevel(c), row = ENC_SQUADS[L - 1];
  const types = g.site.left < 0 ? row : row.slice(0, g.site.left);
  siteWorld(b, g.site, S, WILD.guardHome);
  g.ships = spawnGroup(w, types, rogues(c), 'E', S.x, S.y, L, { tag: 'wild', group: `wild:${g.site.id}`, mode: 'patrol', home: b, homeR: b.radius + WILD.guardHome }, 90);
  g.site.left = g.ships.length;
  emit(w, { type: 'ui', name: 'alarm' });
}

function dropBeacons(w, r) {
  if (!r.beacons.length) return;
  let j = 0;
  for (const p of w.props) if (!r.beacons.includes(p)) w.props[j++] = p;
  w.props.length = j;
  r.beacons = [];
}

// The crew has left: old things fade out of the world, ships fly home. How many are left is remembered.
function takeDown(w, r) {
  for (const g of r.guards) {
    if (!g.ships) continue;
    for (const s of g.ships) if (s.alive && !s.gone) { if (s.immovable) s.gone = true; else setMode(w, s, 'leave'); }
  }
  dropBeacons(w, r);
  r.up = null; r.guards = [];
}

// ---------------------------------------------------------------- ambushes

// o: { faction, world, site, option } on a wild world (the option's win is the prize), or { faction, planet } at a planet.
export function startAmbush(w, o) {
  const c = w.c, p = w.player, r = rt(w), L = lootLevel(c), at = o.world || o.planet;
  const f = o.faction || rogues(c), a = at ? Math.atan2(p.y - at.y, p.x - at.x) : 0;
  const x = p.x + Math.cos(a) * WILD.ambushD, y = p.y + Math.sin(a) * WILD.ambushD;
  const ships = spawnGroup(w, ENC_SQUADS[L - 1], f, 'E', x, y, L, { tag: 'wild', group: `ambush:${w.nextId}`, mode: 'patrol', home: p, homeR: 400 }, 120);
  r.fight = { ships, at, world: o.world || null, site: o.site || null, option: o.option || null };
  say(w, o.site ? WT.ambush : WT.ambushEvent, 'warn');
  emit(w, { type: 'ui', name: 'alarm' });
  return ships;
}

function ambushTick(w, r) {
  const F = r.fight, p = w.player;
  let up = 0, lost = false, near = Infinity; // the fight may drift: it is lost only once the squad itself is far behind too
  for (const s of F.ships) { if (!s.alive || s.yielded) continue; if (s.gone) lost = true; else { up++; near = Math.min(near, Math.hypot(s.x - p.x, s.y - p.y)); } }
  if (up && near > WILD.giveUp && F.at && Math.hypot(p.x - F.at.x, p.y - F.at.y) > WILD.giveUp) { for (const s of F.ships) if (s.alive && !s.gone) setMode(w, s, 'leave'); lost = true; up = 0; }
  if (up) return;
  if (lost || !F.site) {
    r.fight = null;
    if (lost && F.site) say(w, fill(WT.fled, { site: F.site.name }), 'info');
    return;
  }
  if (w.dialog || w.pendingDialog) return;
  r.fight = null;
  const words = finish(w, F.world, F.site, F.option.win), text = F.option.lose.won;
  w.pendingDialog = { t: 1, make: () => foundNode(w, F.world, F.site, text, words, true) };
}

// ---------------------------------------------------------------- costs, luck and rows (planet events use them too)

const amount = (c, q) => q[0] + q[1] * lootLevel(c);
export function priceOf(w, cost) { return cost && cost.gold ? amount(w.c, cost.gold) : 0; }
function short(w, cost) {
  const c = w.c;
  if (!cost) return null;
  if (cost.gold && c.gold < priceOf(w, cost)) return WHY.gold;
  if (cost.rations && c.rations < cost.rations) return WHY.rations;
  if (cost.cells && c.cells < cost.cells) return WT.noCells;
  return null;
}
export function payCost(w, cost) {
  const c = w.c;
  if (short(w, cost)) { emit(w, { type: 'ui', name: 'deny' }); return false; }
  if (!cost) return true;
  const n = priceOf(w, cost);
  if (n) { c.gold -= n; c.stats.goldSpent += n; emit(w, { type: 'ui', name: 'coin' }); }
  c.rations -= cost.rations || 0; c.cells -= cost.cells || 0;
  return true;
}

// Glitter and the Conductor's Twig both help; a gamble uses up one glitter charge, as in encounters.js.
export function tryLuck(w, chance) {
  const c = w.c, glitter = c.boost.glitter > 0;
  if (glitter) { c.boost.glitter--; if (w.player) w.player.glitter = c.boost.glitter > 0; }
  return w.rng.chance(Math.min(0.95, chance + (glitter ? 0.2 : 0) + relicNum(c, 'luck')));
}

// A row of a node from an option of wilddata.js, without its act.
export function optionRow(w, o, vars = {}) {
  const c = w.c, n = o.cost && o.cost.gold ? priceOf(w, o.cost) : o.win && typeof o.win.gold === 'string' ? amount(c, GOLD[o.win.gold]) : 0;
  const why = short(w, o.cost), v = { ...vars, n };
  const sold = o.win && o.win.mark && !markLine(c) && fittedAny(c); // no line can take the part: say so before the crew chooses
  return opt(o.key, fill(o.label, v), { kind: o.kind, sub: fill(sold ? (o.cost ? WT.markSubPay : WT.markSub) : o.sub, v), ...(o.cost && o.cost.gold ? { cost: n } : null), disabled: !!why, why });
}

// ---------------------------------------------------------------- what a place pays

const techOf = (c) => c.ships[c.hull].tech;
const fittedAny = (c) => Object.values(techOf(c)).some(Boolean);

// The lowest mark on the ship goes up by one: to Mk II, or Mk III on the ally's items (what its labs sell). → the line.
const LINE_ORDER = ['gun', 'defense', 'heavy', 'drive'];
function markLine(c) {
  let best = null;
  for (const line of LINE_ORDER) {
    const t = techOf(c)[line];
    if (!t || t.mk >= (c.ally && TECH[t.id].faction === c.ally ? 3 : 2)) continue;
    if (!best || t.mk < techOf(c)[best].mk) best = line;
  }
  return best;
}

// Rations and cells fit a little over the cap, as gifts do (encounters.js); what does not fit is sold on the spot.
function store(c, key, n, cap, each) {
  const got = clamp(cap - c[key], 0, n);
  c[key] += got;
  return [got, (n - got) * each];
}
const count = (pair, n) => fill(pair[n === 1 ? 0 : 1], { n });
function listOf(a) {
  if (a.length < 2) return a.join('');
  return `${a.slice(0, -1).join(', ')}${WT.and}${a[a.length - 1]}`;
}

// The site a rumour is about: an unexplored one the crew has not heard of, the best kind first, then the nearest.
const LEAD_RANK = { treasure: 0, upgrade: 0, supplies: 4000 };
function rumour(w) {
  const x = w.c.wild, p = w.player;
  let best = null, bd = Infinity;
  for (const b of w.wilds) {
    const d = Math.hypot(b.x - p.x, b.y - p.y);
    for (const s of b.sites) {
      if (x.done[s.id]) continue; // the save, not the site: finish() has only just written it
      const k = d + LEAD_RANK[s.finds] + (x.known[s.id] ? 1e5 : 0);
      if (k < bd) { bd = k; best = s; }
    }
  }
  return best;
}

export function giveLoot(w, out, at = null, from = null) {
  const c = w.c, p = w.player, x = c.wild, got = [], more = [];
  const purse = (k) => amount(c, GOLD[k]);
  let gold = out.gold ? purse(out.gold) : 0, sold = 0; // sold: what a line of its own already names
  if (out.rations) { const [n, left] = store(c, 'rations', out.rations, rationCap(c) + 4, 4); if (n) got.push(count(WT.rations, n)); gold += left; }
  if (out.cells) { const [n, left] = store(c, 'cells', out.cells, cellCap(c) + 2, 10); if (n) got.push(count(WT.cells, n)); gold += left; }
  if (out.ord) {
    const [n, left] = heavyUsesOrdnance(c) ? store(c, 'ordnance', out.ord, ordnanceCap(cls(c)), 4) : [0, out.ord * 4];
    if (n) got.push(count(WT.ord, n));
    gold += left;
  }
  if (out.mark) {
    const line = markLine(c);
    if (line) {
      const t = techOf(c)[line];
      grantTech(w, line, t.id, t.mk + 1, t.paid || 0);
      more.push(fill(WT.mark, { item: TECH[t.id].name, mk: roman(t.mk + 1) }));
    } else if (!fittedAny(c)) {
      const id = TECH_GRID.drive[from || 'men'];
      grantTech(w, 'drive', id, 1, 0);
      more.push(fill(WT.markFirst, { item: TECH[id].name }));
    } else { const n = purse('l'); sold += n; more.push(fill(WT.markNone, { n })); }
  }
  if (out.relic) {
    const R = RELICS[out.relic];
    if (hasRelic(c, R.id)) { const n = purse('l'); sold += n; more.push(fill(WT.relicAgain, { n })); } else {
      x.relics[R.id] = 1;
      more.push(fill(WT.relic, { name: R.name, text: R.text }));
      emit(w, { type: 'fx', name: 'confetti' });
    }
  }
  if (out.lead) {
    const s = rumour(w);
    if (s) {
      x.lead = s.id; x.known[s.id] = 1;
      syncWilds(w);
      more.push(fill(WT.lead, { site: s.name, world: worldName(s.id) }));
    } else { const n = purse('m'); sold += n; more.push(fill(WT.leadNone, { n })); }
  }
  if (out.hull && p) {
    const was = p.hp, h = p.hp + out.hull * p.maxHp;
    p.hp = out.hull > 0 ? Math.min(p.maxHp, h) : Math.min(p.hp, Math.max(WILD.hullFloor * p.maxHp, h));
    syncHull(c, p); // the save is written before the next tick
    if (p.hp !== was) more.push(out.hull > 0 ? WT.repaired : WT.knocked);
  }
  if (out.deal && at) { x.deal = { planet: at.id, pct: out.deal }; more.push(fill(WT.deal, { n: out.deal })); }
  if (out.fed) { c.boost.fed = 1; c.rations = Math.max(c.rations, rationCap(c)); more.push(WT.fed); }
  if (out.overclock) { c.boost.overclock = 1; more.push(WT.overclock); }
  if (out.glitter) { c.boost.glitter = Math.min(3, c.boost.glitter + 1); more.push(WT.glitter); }
  if (out.fed || out.overclock || out.glitter) applyCrewPerks(w);
  if (out.rep && at) addRep(w, at.faction, out.rep, 'enc');
  if (out.repTo) for (const f in out.repTo) addRep(w, f, out.repTo[f], 'enc');
  if (gold) got.unshift(fill(WT.gold, { n: gold }));
  if (gold + sold) {
    c.gold += gold + sold; c.stats.goldEarned += gold + sold;
    emit(w, { type: 'ui', name: 'coin' });
  }
  return [got.length ? fill(WT.got, { list: listOf(got) }) : '', ...more].filter(Boolean).join('\n');
}
const worldName = (siteId) => WILDS.find((b) => b.id === SITE_WORLD[siteId]).name;

// A place is explored: written down, paid, saved. The last of all fifteen brings the Explorer's Badge.
function finish(w, b, s, out) {
  const c = w.c, x = c.wild, r = rt(w), again = s.done;
  x.done[s.id] = c.missionsDone + 1;
  if (x.lead === s.id) x.lead = null;
  s.prog = 0; s.left = 0; r.hold = null; r.focus = null;
  let words = giveLoot(w, out, null, FINDS[s.id].who.faction);
  if (!again && !hasRelic(c, 'badge') && Object.keys(SITE_BY_ID).every((id) => x.done[id])) words = `${words}\n${WT.allDone}\n${giveLoot(w, { relic: 'badge' })}`;
  syncWilds(w);
  for (const q of r.beacons) if (q.tags.includes(s.id)) q.state = 'done';
  emit(w, { type: 'save' });
  return words;
}

// ---------------------------------------------------------------- the dialogs

const titleOf = (b, s) => fill(WT.siteTitle, { world: b.name, site: s.name });

// What the crew sees when a scan is done. kind 'enc' gives the rows the encounters' icons.
export function siteNode(w, b, s) {
  const again = s.done, D = FINDS[s.id];
  const vars = { site: the(s), world: b.name };
  const rows = (again ? AGAIN_OPTIONS : D.options).map((o) => ({ ...optionRow(w, o, vars), act: () => take(w, b, s, o) }));
  rows.push(opt('leave', WT.leave, { kind: 'talk', sub: WT.leaveSub, act: () => { w.dialog = null; } }));
  return mkNode('site', 'enc', null, again ? up1(fill(AGAIN[b.id], vars)) : D.text, rows, {
    back: 'leave', title: titleOf(b, s), speaker: { ...D.who, mood: again ? 'happy' : D.who.mood }, data: { wild: b.id, site: s.id, again },
  });
}

function take(w, b, s, o) {
  if (!payCost(w, o.cost)) return;
  const ok = o.p == null || tryLuck(w, o.p), out = ok ? o.win : o.lose;
  if (out.fight) {
    const go = () => { w.dialog = null; startAmbush(w, { world: b, site: s, option: o }); };
    w.dialog = mkNode('found', 'enc', null, out.text, [opt('ok', WT.okFight, { kind: 'fight', act: go })], { back: 'ok', title: WT.fightTitle, speaker: { ...FINDS[s.id].who, mood: 'angry' }, data: { wild: b.id, site: s.id } });
    emit(w, { type: 'ui', name: 'transmission' });
    return;
  }
  if (out.retry) rt(w).holdT = w.t + REMATCH;
  w.dialog = foundNode(w, b, s, out.text, out.retry ? '' : finish(w, b, s, out), ok);
}

function foundNode(w, b, s, text, words, ok) {
  return mkNode('found', 'enc', null, words ? `${text}\n\n${words}` : text, [opt('ok', ok ? WT.ok : WT.okPlain, { act: () => { w.dialog = null; } })], {
    back: 'ok', title: ok ? WT.foundTitle : WT.luckTitle, speaker: { ...FINDS[s.id].who, mood: ok ? 'happy' : 'neutral' }, data: { wild: b.id, site: s.id, ok },
  });
}

// ---------------------------------------------------------------- the hint

const P = (...pairs) => Object.freeze(pairs.map((p) => Object.freeze(p)));
const POWER = {
  go: P(['engines', 3], ['radar', 2], ['shields', 1]), scan: P(['radar', 3], ['engines', 2], ['shields', 1]),
  shoot: P(['guns', 3], ['shields', 2], ['engines', 1]), far: P(['engines', 4], ['shields', 1], ['radar', 1]),
};
const NONE = Object.freeze([]);

// Every sentence the hint can say, made once.
const LINES = new Map();
function linesOf(s) {
  let l = LINES.get(s.id);
  if (!l) {
    const v = { site: s.name, world: worldName(s.id) };
    LINES.set(s.id, (l = { title: fill(WT.title, { world: v.world.toUpperCase() }), go: fill(WT.go, v), scan: fill(WT.scan, v), shoot: fill(WT.shoot, v), follow: fill(WT.follow, v) }));
  }
  return l;
}

function blankHint() {
  return {
    title: '', stage: 1, stages: 2, state: 'active', verb: 'GO', text: '', point: null, radius: 0, hold: false, speedMax: null, hail: null, warpTo: null, noWarp: null,
    targets: [], marks: [], spare: [], look: [], protect: [], avoid: [], markers: [], shine: NONE, objN: 0, part: null, holdFire: false, noise: null, susp: 0,
    count: null, timer: null, prog: 0, bonus: null, power: NONE, focus: 'even', advice: { helm: null, weapons: null, eng: null }, wild: null, site: null, body: null,
  };
}
const advise = (h, a) => { h.advice.helm = a.helm; h.advice.weapons = a.weapons; h.advice.eng = a.eng; };

const Q = { x: 0, y: 0, vx: 0, vy: 0 };
export function wildHint(w, world = null) {
  const c = w && w.c, p = w && w.player;
  if (!c || !c.wild || !p || !p.alive) return null;
  const r = rt(w);
  if (r.fight) return fightHint(r);
  if (missionBusy(w)) return null;
  let b = world || w.nearWild, far = false;
  if (!world && b && (c.mission || w.nearPlanet) && Math.hypot(b.x - p.x, b.y - p.y) - b.radius > WILD.lineup) b = null; // passing by with a job in hand, or parked at a planet
  let s = b ? pickSite(w, r, b) : null;
  if (!s && !world && !c.mission && c.wild.lead && (c.wild.lead !== r.hold || !w.nearWild)) { // not to the place just turned down
    s = siteById(w, c.wild.lead);
    b = s ? w.wilds.find((q) => q.sites.includes(s)) : null;
    far = true;
  }
  if (!s) return null;
  const h = r.hint || (r.hint = blankHint()), L = linesOf(s), stop = guarded(s);
  resetPools(h);
  h.targets.length = 0; h.markers.length = 0;
  h.wild = b.id; h.site = s.id; h.body = b; h.objN = 0; h.focus = 'even'; h.speedMax = null; h.warpTo = null; h.prog = 0;
  h.stages = s.guard && !s.done ? 3 : 2; h.stage = 1; h.state = 'active'; h.hold = true;
  bodyVel(b, w.t, V);
  Q.vx = V.x; Q.vy = V.y;
  const d = Math.hypot(b.x - p.x, b.y - p.y);
  if (d > 3500) h.warpTo = b.id;
  if (far && b !== w.nearWild) {
    h.stages = 1; h.title = WT.titleLead; h.text = L.follow; h.verb = 'GO'; h.state = 'pending'; h.hold = false; h.power = POWER.far;
    advise(h, WT.adviceFar);
    Q.x = b.x; Q.y = b.y;
    setPoint(h, Q, b.radius + 900, false);
    marker(h, 'site', b.x, b.y, b.radius + 200, WT.ringLead);
    return h;
  }
  h.title = L.title;
  siteWorld(b, s, Q, WILD.hover);
  setPoint(h, Q, WILD.ring * 0.7, true);
  const inRing = r.ring === s;
  if (stop) {
    for (const g of r.guards) if (g.site === s && g.ships) for (const e of g.ships) if (e.alive && !e.gone && !e.yielded) h.targets.push(e.id);
    h.objN = h.targets.length;
  }
  if (h.targets.length) {
    h.stage = 2; h.verb = 'DESTROY'; h.text = L.shoot; h.power = POWER.shoot; h.focus = 'fore'; h.radius = 700; h.hold = false;
    advise(h, WT.adviceShoot);
    siteWorld(b, s, S);
    marker(h, 'site', S.x, S.y, WILD.ring, WT.ringStop);
    return h;
  }
  h.verb = 'SCAN'; h.speedMax = WILD.speedMax; h.prog = s.prog;
  h.stage = inRing ? h.stages : stop ? 1 : h.stages - 1;
  h.text = inRing ? L.scan : L.go; h.power = inRing ? POWER.scan : POWER.go;
  advise(h, inRing ? WT.adviceScan : WT.adviceGo);
  siteWorld(b, s, S);
  const k = marker(h, 'ring', S.x, S.y, WILD.ring, WT.ringLabel);
  k.word = WT.ringWord; k.prog = s.prog; k.state = 'todo';
  return h;
}

function fightHint(r) {
  const h = r.hint || (r.hint = blankHint());
  resetPools(h);
  h.targets.length = 0; h.markers.length = 0;
  h.title = WT.titleFight; h.text = WT.fight; h.verb = 'DESTROY'; h.state = 'active'; h.stage = 1; h.stages = 1; h.hold = false; h.speedMax = null;
  h.warpTo = null; h.prog = 0; h.power = POWER.shoot; h.focus = 'fore'; h.wild = null; h.site = r.fight.site ? r.fight.site.id : null; h.body = null; h.point = null; h.radius = 0;
  advise(h, WT.adviceShoot);
  for (const s of r.fight.ships) {
    if (!s.alive || s.gone || s.yielded) continue;
    if (!h.targets.length) setPoint(h, s, 400, false);
    h.targets.push(s.id);
  }
  h.objN = h.targets.length;
  return h;
}

export function crewHint(w) {
  const m = missionHint(w);
  const h = wildHint(w);
  return h || m;
}

// ---------------------------------------------------------------- for maps and logs

export function exploreView(c) {
  const x = c.wild;
  return {
    worlds: WILDS.map((b) => ({
      id: b.id, name: b.name, color: b.color, seen: !!x.seen[b.id], total: b.sites.length, done: b.sites.filter((s) => x.done[s.id]).length,
      lead: SITE_WORLD[x.lead] === b.id ? SITE_BY_ID[x.lead].name : null,
      again: b.sites.some((s) => x.done[s.id] && c.missionsDone >= x.done[s.id] - 1 + WILD.regrow),
    })),
    relics: Object.values(RELICS).filter((R) => x.relics[R.id]).map((R) => ({ id: R.id, name: R.name, text: R.text })),
  };
}
