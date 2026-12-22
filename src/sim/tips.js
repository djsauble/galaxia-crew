// One-time coaching tips (40 §7): tip and tipPaced (D10), the flight-tip pass of 7.2 with the three hull-perk rows
// (D4), "done when" watching through w.counters and ship state, never events (D12, D13), and the after-mission
// swap nudge (7.4). The texts are camptext.TIPS. Menu and progress tips (7.3) fire at once with tip() where their
// action happens (campaign.js, shopnodes.js). Seen tips are saved in c.tips.
import { TIP } from './campdata.js';
import { TIPS, fill } from './camptext.js';
import { TECH } from './techdata.js';
import { angDiff } from './util.js';
import { LINES, PLANETS, FACTIONS, WAR_FACTIONS } from './data.js';
import { emit, arcOf, hostile, isThreat, stationOff, shipById } from './core.js';
import { gunReach } from './weapons.js';
import { missionHint, missionBusy } from './missions.js';
import { tierOf, techOffer, warpBlocked } from './campaign.js';

// ---------------------------------------------------------------- the registry (40 7.2, 7.3, D4)

// The one registry of tip texts is camptext.TIPS: { [key]: { role, text } }, a text object holding the variants of
// one key. Verb tokens ({hail}, {fire}, ...) stay for the UI to swap for key chips; content tokens ({planet},
// {heavy name}, {STATION}, {F}, {planetA}, {planetB}) are filled here when the tip fires. Role lines are at most 64
// characters and `all` lines at most 120, with every content token at its longest (TIP_LONGEST).
//
// 3D mode (w.fp): a tip that teaches steering or aiming has a second wording, text3, and is remembered apart from the
// classic one (`${key}:3d` in c.tips), so a crew that knows the classic controls still gets a lesson in its first 3D
// flight. `look` and `sight` belong to 3D mode alone. The three ideas of the mode come in this order: look through the
// sight (look, lock), shoot the part you want to break (part), change sight (sight).
export { TIPS };
export const fillTip = fill;

// The menu and progress keys (7.3); every other key is a flight tip that tipsTick fires, in table order.
export const MENU_TIPS = Object.freeze(['pledge', 'mk2', 'newhull', 'bigger1', 'bigger2', 'rival']);
export const FLIGHT_TIPS = Object.freeze(Object.keys(TIPS).filter((k) => !MENU_TIPS.includes(k)));

// The key a tip is remembered by in this view (built once: the flight pass runs every tick).
const KEY3 = Object.freeze(Object.fromEntries(Object.keys(TIPS).filter((k) => TIPS[k].text3).map((k) => [k, `${k}:3d`])));
export const tipKey = (w, key) => (w.fp && KEY3[key]) || key;
// Lines the missions send through tip() that name a classic control, and what they say in 3D mode.
export const OBJ_TIPS_3D = Object.freeze({ 'obj:stealth:w': 'WEAPONS: hold fire! Look at a guard to mark it for Helm.' });

const STATION = { helm: 'HELM', engine: 'ENGINE', reactor: 'REACTOR', guns: 'MAIN GUN', heavy: 'HEAVY' };
const longest = (xs) => xs.reduce((a, b) => (b.length > a.length ? b : a), '');
const planetName = (id) => PLANETS.find((p) => p.id === id).name;

// The longest value each content token can take (for the string-limit tests).
export const TIP_LONGEST = Object.freeze({
  planet: longest(PLANETS.map((p) => p.name)),
  'heavy name': longest(Object.values(TECH).filter((t) => t.line === 'heavy').map((t) => t.name)),
  STATION: longest(Object.values(STATION)),
  F: longest(WAR_FACTIONS.map((f) => FACTIONS[f].name)),
  planetA: longest(WAR_FACTIONS.map((f) => planetName(FACTIONS[f].planets[0]))),
  planetB: longest(WAR_FACTIONS.map((f) => planetName(FACTIONS[f].planets[1]))),
});

// The text of a menu or progress tip for key and variant (pledge:<f> takes the faction).
export function tipText(key, variant = null) {
  if (key.startsWith('pledge:')) {
    const f = key.slice(7), F = FACTIONS[f];
    if (f === 'pirates') return TIPS.pledge.text.pirates;
    return fillTip(TIPS.pledge.text.war, { F: F.name, planetA: planetName(F.planets[0]), planetB: planetName(F.planets[1]) });
  }
  const t = TIPS[key] && TIPS[key].text;
  return typeof t === 'string' ? t : t ? t[variant] : null;
}

// ---------------------------------------------------------------- tip, tipPaced (40 7.1, D10)

// Shows a tip once per save. Returns true if it was shown now. The HUD draws the tip event as a coach card.
export function tip(w, key, role, text) {
  const c = w.c;
  if (!c || c.tips[key]) return false;
  c.tips[key] = Math.max(1, Math.floor(c.time));
  if (w.fp && OBJ_TIPS_3D[key]) text = OBJ_TIPS_3D[key];
  emit(w, { type: 'tip', key, role, text });
  const L = { key, t: TIP.live, n: 0, m: 0, id: null };
  w.tipLive = L;
  const k = WATCH[key];
  if (k && w.player && w.player.alive) k.start(w, L);
  return true;
}

// A tip that waits its turn: never while another tip is fresh, a dialog is open or the ship is wrecked. Missions
// call it for objective coaching (30 1.6); the flight-tip pass uses it too.
export function tipPaced(w, key, role, text) {
  if (w.tipT > 0 || w.dialog || !w.player || !w.player.alive) return false;
  if (!tip(w, key, role, text)) return false;
  w.tipT = TIP.gap;
  return true;
}

// ---------------------------------------------------------------- "done when" (40 7.2 last column; D12, D13)

// start(w, L) snapshots what done(w, L, dt) compares against, in L.n / L.m / L.id.
const counted = (k) => ({ start: (w, L) => { L.n = w.counters[k]; }, done: (w, L) => w.counters[k] > L.n });
const held = (k, secs) => ({ start: (w, L) => { L.n = w.counters[k]; }, done: (w, L) => w.counters[k] - L.n >= secs });
const DIALOG = { start: (w, L) => { L.n = w.c.visitsTotal; }, done: (w, L) => !!w.dialog || w.c.visitsTotal > L.n };
const firstOffline = (p) => { for (const s of p.stations) if (s.offline) return s.id; return null; };

const WATCH = {
  welcome: DIALOG,
  tech: DIALOG,
  fly: { start: () => {}, done: (w, L, dt) => { const p = w.player; L.n = Math.hypot(p.vx, p.vy) > 150 ? L.n + dt : 0; return L.n >= 2; } },
  practice: counted('playerHits'),
  lock: counted('playerHits'),
  cruise: { start: (w, L) => { L.n = w.player.power.engines; }, done: (w, L) => w.player.power.engines > L.n },
  brake: held('brakeHeldT', 0.5),
  battle: {
    start: (w, L) => { L.n = w.player.power.guns; L.m = w.player.power.shields; },
    done: (w, L) => w.player.power.guns > L.n || w.player.power.shields > L.m,
  },
  focus: counted('focusChanges'),
  focusEven: counted('focusChanges'),
  flank: {
    start: (w, L) => { L.id = w.lock ? w.lock.id : null; },
    done: (w, L) => { const t = L.id != null ? shipById(w, L.id) : null; return !!t && t.alive && arcOf(t, w.player.x, w.player.y) === 'aft'; },
  },
  part: counted('subChanges'), // in 3D: a shot that landed on a part
  look: { start: (w, L) => { L.n = w.fp ? w.fp.yaw : 0; }, done: (w, L) => !!w.fp && Math.abs(angDiff(L.n, w.fp.yaw)) > 0.4 },
  sight: { start: (w, L) => { L.id = w.fp ? w.fp.sight : null; }, done: (w, L) => !!w.fp && w.fp.sight !== L.id },
  heavy: counted('heavyUses'),
  gadget: counted('gadgetUses'),
  maneuver: counted('maneuverUses'),
  kegShot: counted('kegBooms'),
  repair: held('repairHeldT', 2),
  offline: {
    start: (w, L) => { L.id = firstOffline(w.player); },
    done: (w, L) => L.id != null && !stationOff(w.player, L.id),
  },
  cell: counted('cellsBurned'),
  warp: {
    start: (w, L) => { w.notes.warpMap = false; L.n = w.counters.warps; },
    done: (w, L) => !!w.notes.warpMap || w.counters.warps > L.n,
  },
};

for (const k in KEY3) WATCH[KEY3[k]] = WATCH[k]; // both wordings are done the same way

function done(w, L) {
  emit(w, { type: 'tipDone', key: L.key });
  w.tipLive = null;
}

// The live tip's condition, each tick; it times out silently after TIP.live seconds.
function watch(w, dt) {
  const L = w.tipLive;
  if (!L) return;
  const k = WATCH[L.key], p = w.player;
  if (k && p && p.alive && w.c && k.done(w, L, dt)) { done(w, L); return; }
  if ((L.t -= dt) <= 0) w.tipLive = null;
}

// A dialog just opened (a hail, an encounter, a delayed node): the tips whose "done when" is that. The sim stops
// while a dialog is open, so the campaign calls this the moment it opens one.
export function tipsDialog(w) {
  const L = w.tipLive;
  if (L && WATCH[L.key] === DIALOG) done(w, L);
}

// ---------------------------------------------------------------- per-world trackers (state deltas, no events)

// Arc hits (a hit resets that arc's regen delay), damaging bumps (bumpCd jumps) and donor moves (one power row up
// and another down in the same tick). Reset whenever the crew's ship object changes.
const TRACK = new WeakMap();
function tracker(w, p) {
  let s = TRACK.get(w);
  if (!s) TRACK.set(w, (s = { ship: null, dF: 0, dA: 0, hitF: -99, hitF2: -99, hitA: -99, hitA2: -99, bump: 0, hp: 0, sh: 0, g: 0, e: 0, sp: 0, r: 0, collided: false, donor: false }));
  if (s.ship !== p) {
    s.ship = p; s.dF = p.delayFore; s.dA = p.delayAft; s.bump = p.bumpCd; s.hp = p.hp; s.sh = p.shFore + p.shAft;
    s.g = p.power.guns; s.e = p.power.engines; s.sp = p.power.shields; s.r = p.power.radar;
  }
  return s;
}

function track(w, p, s, dt) {
  if (p.delayFore > 0 && p.delayFore > s.dF - dt + 1e-6) { s.hitF2 = s.hitF; s.hitF = w.t; }
  if (p.delayAft > 0 && p.delayAft > s.dA - dt + 1e-6) { s.hitA2 = s.hitA; s.hitA = w.t; }
  s.dF = p.delayFore; s.dA = p.delayAft;
  const sh = p.shFore + p.shAft;
  if (p.bumpCd > s.bump + 1e-9 && (p.hp < s.hp || sh < s.sh - 1e-6)) s.collided = true;
  s.bump = p.bumpCd; s.hp = p.hp; s.sh = sh;
  const P = p.power;
  const up = P.guns > s.g || P.engines > s.e || P.shields > s.sp || P.radar > s.r;
  const down = P.guns < s.g || P.engines < s.e || P.shields < s.sp || P.radar < s.r;
  if (up && down) s.donor = true;
  s.g = P.guns; s.e = P.engines; s.sp = P.shields; s.r = P.radar;
}

// ---------------------------------------------------------------- trigger helpers (allocation-free)

const since = (c, k, secs) => !!c.tips[k] && c.time - c.tips[k] >= secs;
const near2 = (a, x, y, r) => { const dx = x - a.x, dy = y - a.y; return dx * dx + dy * dy < r * r; };
const frac = (v, cap) => (cap > 0 ? v / cap : 1);

function junkNear(w, p) {
  for (const s of w.ships) if (s.alive && (s.tag === 'junk' || (s.tags && s.tags.includes('junk'))) && near2(p, s.x, s.y, 900)) return true;
  return false;
}

function brakeNeeded(w, p) {
  const h = missionHint(w), pt = h && h.point;
  if (!pt || !near2(p, pt.x, pt.y, 900)) return false;
  return Math.hypot(p.vx - (pt.vx || 0), p.vy - (pt.vy || 0)) > 250;
}

// The arc that is low (below 25%) while the other is healthy (above 60%), or null.
function weakArc(p) {
  const f = frac(p.shFore, p.capFore), a = frac(p.shAft, p.capAft);
  if (!(p.capFore > 0 && p.capAft > 0)) return null;
  return f < 0.25 && a > 0.6 ? 'fore' : a < 0.25 && f > 0.6 ? 'aft' : null;
}

// Focused away from EVEN, and the arc left thin took two hits in 10 s.
function weakSideHit(w, p, s) {
  if (p.focus === 'fore') return s.hitA2 >= w.t - 10;
  if (p.focus === 'aft') return s.hitF2 >= w.t - 10;
  return false;
}

// The empty arc of a target whose other arc is above 40%, or null.
function emptyArc(t) {
  if (!(t.capFore > 0 && t.capAft > 0)) return null;
  if (t.shFore <= 0 && t.shAft > 0.4 * t.capAft) return 'fore';
  if (t.shAft <= 0 && t.shFore > 0.4 * t.capFore) return 'aft';
  return null;
}

function heavyReady(c, p) {
  const h = p.tech && p.tech.heavy, T = h && TECH[h.id];
  if (!T || !p.heavy || p.heavy.cd > 0 || stationOff(p, 'heavy')) return false;
  return !T.usesOrdnance || c.ordnance >= (T.ordnance || 1);
}

const ready = (r) => !!r && r.cooldown > 0 && r.charge >= r.cooldown;

function rammerNear(w, p) {
  for (const s of w.ships) if (s.tele && s.tele.kind === 'ram' && isThreat(s) && near2(p, s.x, s.y, 700)) return true;
  return false;
}

function wellNear(w, p) {
  for (const e of w.wells) if (hostile(e.team, p.team) && near2(p, e.x, e.y, 600)) return true;
  return false;
}

function kegNear(w, p, r) {
  for (const e of w.kegs) if (!e.mine && hostile(e.team, p.team) && near2(p, e.x, e.y, r)) return true;
  return false;
}

function rocketsInbound(w, p) {
  let n = 0;
  for (const r of w.rockets) if (r.target === p.id && r.decoy == null && !(r.blind > 0) && hostile(r.team, p.team) && ++n >= 3) return true;
  return false;
}

function warpWorthIt(w, c, p) {
  if (p.warp < 100 || w.hostilesNear || !(c.cells > 0) || warpBlocked(w)) return false;
  const h = missionHint(w), pt = h && h.point;
  return !!pt && !near2(p, pt.x, pt.y, 4000);
}

// Something on this planet's tech list the crew could buy right now (checked at most once a second).
const TECH_CHECK = new WeakMap();
function techBuyable(w, c, pl) {
  if (w.t < (TECH_CHECK.get(w) || 0)) return false;
  TECH_CHECK.set(w, w.t + 1);
  if (tierOf(c, pl.faction) === 'HOSTILE') return false;
  for (const line of LINES) if (!techOffer(c, pl, line).why) return true;
  return false;
}

// ---------------------------------------------------------------- the flight-tip pass (40 7.2)

const go = (w, key, text = (w.fp && TIPS[key].text3) || TIPS[key].text) => tipPaced(w, tipKey(w, key), TIPS[key].role, text);

// One tick: done-watching, the trackers, then the table in order; at most one tip per TIP.gap.
export function tipsTick(w, dt) {
  if (w.tipT > 0) w.tipT = Math.max(0, w.tipT - dt);
  watch(w, dt);
  const c = w.c, p = w.player;
  if (!c || !p || !p.alive || !p.power) return;
  const st = tracker(w, p);
  track(w, p, st, dt);
  if (w.tipT > 0 || w.dialog) return;
  flightTips(w, c, p, st);
}

function flightTips(w, c, p, st) {
  const T = c.tips, near = w.nearPlanet, hn = w.hostilesNear, fp = w.fp;
  if (!T.welcome && !c.mission && c.missionsDone === 0 && c.time >= 2 && near && tierOf(c, near.faction) !== 'HOSTILE'
    && go(w, 'welcome', fillTip(TIPS.welcome.text, { planet: near.name }))) return;
  if (!T[tipKey(w, 'fly')] && c.mission && !near && go(w, 'fly')) return;
  if (fp && !T.look && !hn && (T.welcome || !near) && go(w, 'look')) return;
  if (!T[tipKey(w, 'practice')] && c.missionsDone === 0 && junkNear(w, p) && go(w, 'practice')) return; // junk: the first mission only (30 1.13)
  if (!T.cruise && since(c, tipKey(w, 'fly'), 15) && !hn && p.power.engines < 3 && go(w, 'cruise')) return;
  if (!T.brake && brakeNeeded(w, p) && go(w, 'brake')) return;
  if (!T[tipKey(w, 'lock')] && hn && go(w, 'lock')) return;
  if (fp && !T['part:3d'] && hn && since(c, 'lock:3d', 4) && go(w, 'part')) return;
  if (fp && !T.sight && p.tech && p.tech.heavy && !stationOff(p, 'heavy') && (T.look || T['lock:3d'])
    && go(w, 'sight', fillTip(TIPS.sight.text, { 'heavy name': TECH[p.tech.heavy.id].name }))) return;
  if (!T.battle && since(c, tipKey(w, 'lock'), 5) && hn && go(w, 'battle')) return;
  if (!T.focus) {
    const a = weakArc(p);
    if (a && p.focus !== a && Math.max(st.hitF, st.hitA, p.lastHitT ?? -99) >= w.t - 3 && go(w, 'focus', TIPS.focus.text[a])) return;
  }
  if (!T.focusEven && weakSideHit(w, p, st) && go(w, 'focusEven', TIPS.focusEven.text[p.focus])) return;
  const t = w.lock && w.lock.alive ? w.lock : null;
  if (t) {
    if (!T.arcs) { const a = emptyArc(t); if (a && go(w, 'arcs', TIPS.arcs.text[a])) return; }
    if (!T.flank && (t.foreShare ?? 0.5) >= 0.7 && arcOf(t, p.x, p.y) === 'fore' && go(w, 'flank')) return;
    if (!fp && !T.part && c.kills >= 4 && p.ctl && p.ctl.sub == null && go(w, 'part')) return;
    if (!T.heavy && heavyReady(c, p) && go(w, 'heavy', fillTip(TIPS.heavy.text, { 'heavy name': TECH[p.tech.heavy.id].name }))) return;
  }
  if (!T.gadget && hn && ready(p.gadget)) {
    const d = p.tech.defense && TECH[p.tech.defense.id], id = d && d.gadget && d.gadget.id;
    if (id && TIPS.gadget.text[id] && go(w, 'gadget', TIPS.gadget.text[id])) return;
  }
  if (!T.maneuver && ready(p.maneuver) && (hn || since(c, tipKey(w, 'fly'), 30))) {
    const d = p.tech.drive && TECH[p.tech.drive.id], id = d && d.maneuver && d.maneuver.id;
    if (id && TIPS.maneuver.text[id] && go(w, 'maneuver', TIPS.maneuver.text[id])) return;
  }
  if (!T.collision && st.collided && go(w, 'collision')) return;
  if (!T.ramWarn && hn && rammerNear(w, p) && go(w, 'ramWarn')) return;
  if (!T.well && w.wells.length && wellNear(w, p) && go(w, 'well')) return;
  if (!T.kegs && w.kegs.length && kegNear(w, p, 400) && go(w, 'kegs')) return;
  if (!T.kegShot && T.kegs && w.kegs.length && kegNear(w, p, gunReach(p)) && go(w, 'kegShot')) return;
  if (!T.rockets && w.rockets.length >= 3 && rocketsInbound(w, p) && go(w, 'rockets')) return;
  if (!T.repair && p.hp < p.maxHp * 0.6 && go(w, 'repair')) return;
  if (!T.offline) {
    const id = firstOffline(p);
    if (id && go(w, 'offline', fillTip(TIPS.offline.text, { STATION: STATION[id] || id.toUpperCase() }))) return;
  }
  if (!T.cell && p.hp < p.maxHp * 0.35 && c.cells > 0 && p.shFore <= 0 && p.shAft <= 0 && go(w, 'cell')) return;
  if (!T.donor && st.donor && go(w, 'donor')) return;
  if (!T.warp && c.mission && warpWorthIt(w, c, p) && go(w, 'warp')) return;
  if (!T.wild && (T.tech || c.missionsDone >= 4) && c.missionsDone >= 2 && !missionBusy(w) && !near && !hn && c.wild && !Object.keys(c.wild.seen).length && go(w, 'wild')) return;
  if (!T.tech && c.missionsDone >= 1 && near && techBuyable(w, c, near) && go(w, 'tech')) return;
  // the hull-perk rows (D4): first launch in a computer hull, the first squishy bump, the first feast repair
  if (!T['perk:computer'] && p.perk === 'computer' && go(w, 'perk:computer')) return;
  if (!T['perk:squishy'] && w.counters.squishyBumps > 0 && go(w, 'perk:squishy')) return;
  if (!T['perk:feast'] && w.counters.feastRepairs > 0 && go(w, 'perk:feast')) return;
}

// ---------------------------------------------------------------- the swap nudge (40 7.4), UI facts (D13)

// After every settled mission: the planet menu's Swap stations row pulses and the UI shows the nudge card.
export function nudgeSwap(w, shine) {
  w.c.flags.swapNudge = true;
  emit(w, { type: 'nudge', name: 'swap', shine: shine ? [...shine] : [] });
}

// UI-only facts reported by main.js: 'warpMap' when the warp map opens.
export function tipsNote(w, what) {
  w.notes[what] = true;
}
