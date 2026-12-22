// Complications, stealth, weather and convoy helpers (30 1.7, 2.4 to 2.6), plus the small mission helpers that
// objectives.js and hint.js share (tags and scope, refs and live points, spawning at a point, radio beats).
//
// How the stage machine (missions.js) drives a stage's complications (90 4.13), per entry c of stage.comps and
// its state cs = m.rt.comps[i]:
//   COMPS[c.type].arm(w, m, c, cs)       at every activation of the stage (cs.fired false, nothing running)
//   COMPS[c.type].tick(w, m, c, cs, dt)  every active tick (and once with dt 0 at activation, so { on: 'start' }
//                                         fires with it): evaluates c.when (30 1.7, plus { wave }, { lost, tag },
//                                         { on: 'mine', tag }, { have }) and c.minL / c.maxL, waits c.delay, starts
//                                         the effect once (cs.fired, cs.firedT, cs.n), then runs whatever it keeps
//                                         doing (clocks, flares, warnings, sparks, flights)
//   COMPS[c.type].fire(w, m, c, cs)      starts the effect now, whatever the trigger (tests, harnesses)
// stealthTick(w, m, dt) runs every tick while a mission is held: the mission upkeep (live points, cloud flags,
// carried and spilled pickups, mine hits, w.lookable, w.partRequest's release) and the stealth rules. The
// objective ticks call it too; it runs once per tick.
//
// Radio beats (stage.say[beat]: a string, { role, text }, or a list: said in order, except a complication's
// beats, which pick one at random; a template's war.say[stageId][beat] wins when a 'pirates' target resolved to
// a war faction): a comp's own `say` when its effect happens (ambush: when it spawns; reinforce: when its
// warning starts; flare: each warning; shieldDrop: each lens warning; thieves: when they spawn); flare
// `flareOver<n>` then `flareOver` after burn n (or the comp's `over` name / list); shieldDrop `shieldsDown` and
// `shieldsUp` (or its `down` / `over`) and `byLost` when the lens ship is lost; `cloud` (the crew first flies
// into a mission cloud in a stage), `bonk` (a sparring partner gives up), zap's line, and `alarm` (the stealth
// alarm: the stage's own line, else an earlier stage's, else the default; forceAlarm only says the stage's own).
// A milestone beat (sayOnce) is said at most once per activation, also when a `say` comp used the same name.
import { TAU, clamp, lvl, makeRng } from './util.js';
import { FACTIONS, WAR_FACTIONS } from './data.js';
import { emit, say, floatText, isThreat, stationOf, anchorPos } from './core.js';
import { damageShip, dropShields, fillShields, knockOut, applyStatus } from './damage.js';
import { addMine } from './heavies.js';
import { setMode } from './ai.js';
import { MT, MISSIONS, HELLO, picket } from './missiondata.js';
import { buildSquad } from './enemies.js';
import { addProp } from './props.js';
import { missionAnchor, spawnSpecs, fillTokens } from './spawns.js';
import { effectiveLevel } from './missions.js';

const EMPTY = Object.freeze({});
const NO_LIST = Object.freeze([]);

// ---------------------------------------------------------------- templates, stages, tags, scope

export const tplOf = (m) => MISSIONS[m.tpl];
export const stageOf = (m) => (m.rt && m.rt.stageObj) || (MISSIONS[m.tpl] ? MISSIONS[m.tpl].stages[m.stage] : null);
export const pOf = (st) => (st && st.p) || EMPTY;
export const levelOf = (w, m) => clamp(((m.rt && m.rt.L) || effectiveLevel(w, m) || m.level || 1) | 0, 1, 8);

// A number that may be given per level: { L: [8 values] }, a list read with lvl(), or { <minLevel>: value }.
export function num(v, L) {
  if (Array.isArray(v)) return lvl(v, L);
  if (v && typeof v === 'object') {
    if (Array.isArray(v.L)) return lvl(v.L, L);
    let best = null;
    for (const k of Object.keys(v)) if (/^\d+$/.test(k) && +k <= L && (best == null || +k > best)) best = +k;
    return best == null ? undefined : v[best];
  }
  return v;
}

export function hasTag(s, t) {
  if (s.tag === t || (s.tags && s.tags.includes(t))) return true;
  return t === 'sentry' ? !!s.sentry : t === 'hunter' ? !!s.hunter : false;
}

// The first stage index whose entities still belong to the current stage: carried stages chain back (30 1.5).
export function scopeFrom(m) {
  const sts = MISSIONS[m.tpl].stages;
  let k = m.stage;
  while (k > 0 && sts[k] && sts[k].carry) k--;
  return k;
}
// A mission entity of the current stage (the practice junk has stage -1 and is never in scope, 30 1.13).
export const inScope = (m, s, k0) => s.missionId === m.uid && s.stage != null && s.stage >= k0 && s.stage <= m.stage;

// Live, in-scope mission ships with tag t, written into out (cleared first).
export function tagged(w, m, t, out) {
  out.length = 0;
  const k0 = scopeFrom(m);
  for (const s of w.ships) if (s.alive && !s.gone && inScope(m, s, k0) && hasTag(s, t)) out.push(s);
  return out;
}
export function countTagged(w, m, t) {
  const k0 = scopeFrom(m);
  let n = 0;
  for (const s of w.ships) if (s.alive && !s.gone && !s.yielded && inScope(m, s, k0) && hasTag(s, t)) n++;
  return n;
}
export function firstTagged(w, m, t) {
  const k0 = scopeFrom(m);
  for (const s of w.ships) if (s.alive && !s.gone && inScope(m, s, k0) && hasTag(s, t)) return s;
  return null;
}

export function planetOf(w, id) {
  for (const p of w.worlds) if (p.id === id) return p;
  return null;
}
// A ref naming a planet (a planet id, 'giverPlanet', or a var holding a planet id) → the planet id, or null.
export function planetIdOf(m, ref) {
  if (ref === 'giverPlanet') return m.giverPlanet;
  if (typeof ref !== 'string') return null;
  const v = m.vars ? m.vars[ref] : undefined;
  if (typeof v === 'string') return v;
  return v === undefined ? ref : null;
}

// Faction keyword of a spawn spec (30 2.1; spawns.js resolves the same way for what it spawns).
export function factionOf(w, m, f) {
  const tgt = m.target && m.target !== 'none' ? m.target : m.giver;
  if (!f || f === 'target' || f === 'enemy' || f === 'foe') return FACTIONS[tgt] ? tgt : 'pirates';
  if (f === 'giver' || f === 'ally') return m.giver;
  if (f === 'dest') { const p = planetOf(w, planetIdOf(m, 'dest')); return p ? p.faction : tgt; }
  return FACTIONS[f] ? f : tgt;
}

// ---------------------------------------------------------------- places

// The stage's anchor ref: its own `at`, else the nearest earlier stage's, else the giver planet (30 1.5).
// fixed: skip '@tag' refs (a frame that does not ride on a ship).
export function stageAt(m, idx = m.stage, fixed = false) {
  const sts = MISSIONS[m.tpl].stages;
  for (let k = Math.min(idx, sts.length - 1); k >= 0; k--) {
    const at = sts[k].at;
    if (at && !(fixed && at[0] === '@')) return at;
  }
  return 'giverPlanet';
}

// Any mission ref (a var, '@tag', a planet id, 'giverPlanet', an anchor or a point object) → world position and
// velocity in out. '@tag' with no live entity: where it was last seen, else the stage anchor (spawns.js).
export function refPos(w, m, ref, out) {
  if (ref && typeof ref === 'object') {
    if (ref.x != null) { out.x = ref.x; out.y = ref.y; out.vx = ref.vx || 0; out.vy = ref.vy || 0; return out; }
    return anchorPos(w, ref, out);
  }
  return missionAnchor(w, m, ref || 'giverPlanet', out);
}
export const stagePos = (w, m, out) => refPos(w, m, stageAt(m), out);

// The belt frame turns as one piece with Scallywag Rock.
const beltSpin = (w) => { const r = planetOf(w, 'scallywag'); return r ? r.ang0 + r.w * w.t : 0; };

// An anchor at the world point (x, y) in the frame of ref (30 1.4): a planet frame moves with the planet, a belt
// frame turns with the belt, a sun frame (and '@tag' refs) stays put. Mines and props are stored this way.
export function anchorAt(w, m, ref, x, y) {
  if (typeof ref === 'string' && ref[0] === '@') ref = stageAt(m, m.stage, true);
  const v = typeof ref === 'string' ? (m.vars ? m.vars[ref] : undefined) : ref;
  const an = v && typeof v === 'object' && v.x == null ? v : null;
  if (an && an.a === 'belt') return { a: 'belt', r: Math.hypot(x, y), ang: Math.atan2(y, x) - beltSpin(w) };
  const pid = an ? (an.a === 'sun' ? null : an.orbit ?? an.approach ?? an.a) : planetIdOf(m, ref);
  const p = pid ? planetOf(w, pid) : null;
  if (p) return { a: p.id, ox: x - p.x, oy: y - p.y };
  return { a: 'sun', r: Math.hypot(x, y), ang: Math.atan2(y, x) };
}

// The body a ref's frame hangs on (the sun for sun and belt anchors, else its planet) → { x, y } in out.
export function bodyOf(w, m, ref, out) {
  const v = typeof ref === 'string' && m.vars ? m.vars[ref] : null;
  const an = v && typeof v === 'object' ? v : null;
  const pid = an ? (an.a === 'sun' || an.a === 'belt' ? null : an.orbit ?? an.approach ?? an.a) : planetIdOf(m, ref);
  const p = pid ? planetOf(w, pid) : null;
  out.x = p ? p.x : 0; out.y = p ? p.y : 0;
  return out;
}

// Live points (D16): a point object that follows a ref plus a fixed world offset, refreshed every active tick by
// the upkeep. ai.home and ai.dest of the ships complications place point at these (or at a ship itself).
export function livePoint(w, m, ref, ox = 0, oy = 0) {
  return addLive(w, m, { pt: { x: 0, y: 0, vx: 0, vy: 0 }, ref, ox, oy, ship: null, fwd: 0, side: 0, stage: m.stage });
}
// A point fwd ahead of and side to the right of a ship, in its frame (guards riding along with a galleon).
export function followPoint(w, m, ship, fwd, side) {
  return addLive(w, m, { pt: { x: ship.x, y: ship.y, vx: 0, vy: 0 }, ref: null, ox: 0, oy: 0, ship, fwd, side, stage: m.stage });
}
function addLive(w, m, L) {
  const list = m.rt.live3 || (m.rt.live3 = []);
  list.push(L);
  if (list.length > 200) list.splice(0, list.length - 200);
  refreshPoint(w, m, L);
  return L.pt;
}
const TMP = { x: 0, y: 0, vx: 0, vy: 0 };
function refreshPoint(w, m, L) {
  const pt = L.pt, s = L.ship;
  if (s) {
    if (!s.alive) return; // a lost leader leaves the point where it was
    const c = Math.cos(s.a), sn = Math.sin(s.a);
    pt.x = s.x + c * L.fwd - sn * L.side; pt.y = s.y + sn * L.fwd + c * L.side; pt.vx = s.vx; pt.vy = s.vy;
    return;
  }
  refPos(w, m, L.ref, TMP);
  pt.x = TMP.x + L.ox; pt.y = TMP.y + L.oy; pt.vx = TMP.vx; pt.vy = TMP.vy;
}
function refreshLive(w, m) {
  const list = m.rt.live3;
  if (!list || !list.length) return;
  const k0 = scopeFrom(m);
  let j = 0;
  for (let i = 0; i < list.length; i++) {
    const L = list[i];
    if (L.stage < k0) continue; // an earlier stage's point: nothing in scope holds it any more
    refreshPoint(w, m, L);
    list[j++] = L;
  }
  list.length = j;
}

// ---------------------------------------------------------------- text

const TOKEN_RE = /\{(\w+)\}/g;
// Show-time tokens (30 1.3) through spawns.fillTokens; anything it leaves is filled from live, then the vars.
export function fillText(w, m, str, live = null) {
  if (!str) return '';
  let s = fillTokens(str, m, live);
  if (typeof s !== 'string') s = str;
  if (s.indexOf('{') < 0) return s;
  const v = m.vars || EMPTY;
  return s.replace(TOKEN_RE, (all, k) => {
    if (live && live[k] != null) return String(live[k]);
    if (k === 'hello') return HELLO[m.giver] || all;
    if (k === 'F' || k === 'E') { const f = m.target && m.target !== 'none' ? m.target : m.giver; return FACTIONS[f] ? FACTIONS[f].short : all; }
    const x = v[k];
    if (typeof x === 'number') return String(x);
    if (typeof x === 'string') { const p = planetOf(w, x); return p && k !== 'captain' && k !== 'callsign' && k !== 'cargo' ? p.name : x; }
    return all;
  });
}

// A stage's radio line by beat name (dflt when the stage has none) → true if something was said. pick: a list
// picks one at random (complication beats) instead of being said in order.
export function sayBeat(w, m, st, beat, live = null, dflt = null, role = 'all', tone = 'quest', pick = false) {
  if (!beat) return false;
  const T = MISSIONS[m.tpl];
  let v;
  if (T && T.war && T.war.say && st && WAR_FACTIONS.includes(m.target)) { const ws = T.war.say[st.id]; if (ws && ws[beat] != null) v = ws[beat]; }
  if (v == null && w.fp && st && st.in3 && st.in3.say) v = st.in3.say[beat]; // 3D mode's words, where the classic ones would mislead
  if (v == null && st && st.say) v = st.say[beat];
  if (v == null) v = dflt;
  if (v == null || v === '') return false;
  if (Array.isArray(v)) {
    if (pick) return v.length ? sayOne(w, m, v[Math.floor(w.rng() * v.length)], live, role, tone) : false;
    let any = false;
    for (const x of v) any = sayOne(w, m, x, live, role, tone) || any;
    return any;
  }
  return sayOne(w, m, v, live, role, tone);
}
// A milestone beat (gate2, half, wave3, ...): at most once per activation of the stage.
export function sayOnce(w, m, st, beat, live = null, dflt = null, role = 'all', tone = 'quest') {
  const said = saidOf(m);
  if (!beat || said.has(beat)) return false;
  said.add(beat);
  return sayBeat(w, m, st, beat, live, dflt, role, tone);
}
function saidOf(m) {
  const rt = m.rt;
  if (!rt.said3 || rt.said3.stage !== m.stage || (rt.t || 0) < rt.said3.t) rt.said3 = Object.assign(new Set(), { stage: m.stage, t: 0 });
  rt.said3.t = rt.t || 0;
  return rt.said3;
}
function sayOne(w, m, v, live, role, tone) {
  const text = fillText(w, m, typeof v === 'string' ? v : v && v.text, live);
  if (!text) return false;
  say(w, text, (typeof v === 'object' && v.tone) || tone, (typeof v === 'object' && v.role) || role);
  return true;
}
// The n-th name of a beat list (flare `over`, shieldDrop `down` / `over`), or the one name.
const nth = (b, n) => (Array.isArray(b) ? b[n - 1] : b);
// A complication's own line: a list picks one; the name counts as said for the milestone beats.
function compSay(w, m, st, beat) {
  const said = saidOf(m);
  if (said.has(beat)) return false;
  said.add(beat);
  return sayBeat(w, m, st, beat, null, null, 'all', 'quest', true);
}

// ---------------------------------------------------------------- spawning

// Keys of a complication that are about the complication, not the ships it brings.
const COMP_KEYS = new Set(['type', 'when', 'delay', 'say', 'emit', 'every', 'from', 'of', 'dist', 'warn', 'minL', 'maxL', 'then',
  'alarm', 'over', 'down', 'label', 'downLabel', 'kind', 'again', 'first', 'within', 'effect', 'by', 'secs', 'off', 'at', 'ships', 'minK']);

// A complication's own ship spec (spawn flags ride on the complication, 30 1.7): its squad, ship or types, with
// minK folded into the squad row.
function compSpec(c) {
  const sp = {};
  for (const k of Object.keys(c)) if (!COMP_KEYS.has(k)) sp[k] = c[k];
  if (c.minK != null && Array.isArray(c.squad)) sp.squad = [c.squad[0], c.squad[1] || 0, c.minK];
  return sp;
}

// Ships of a spec placed at the world point (x, y), through spawns.spawnSpecs (so they get the mission's rules:
// level, faction, MT.scrap or the finale class, ease, flags, ids). xo: fields that win (mode, home, dest...).
export function spawnAt(w, m, spec, x, y, xo = EMPTY) {
  const sp = norm({ ...spec, ...xo, at: { x, y, vx: 0, vy: 0 } });
  delete sp.off; delete sp.offs; delete sp.dir;
  return shipsOf(w, spawnSpecs(w, m, [sp], m.stage, rngOf(w, m)));
}
// Specs the template places itself (their own at / off / layout), through spawns.spawnSpecs.
export function spawnPlaced(w, m, specs) {
  return shipsOf(w, spawnSpecs(w, m, specs.map((sp) => norm({ ...sp })), m.stage, rngOf(w, m)));
}
// `types: [...]` (a literal list, one ship each) is the spawn spec's `ship` list.
function norm(sp) {
  if (sp.types && !sp.ship && !sp.squad) { sp.ship = sp.types; delete sp.types; }
  return sp;
}
function shipsOf(w, ids) {
  const out = [];
  for (const id of ids || NO_LIST) { const s = w.byId.get(id); if (s) out.push(s); }
  return out;
}

// The layout RNG of this activation (missions.js seeds m.rt.lrng at every activation, 30 1.5).
export function rngOf(w, m) {
  const rt = m.rt;
  return rt.lrng || (rt.lrng = makeRng((m.seed | 0) * 31 + m.stage));
}

// ---------------------------------------------------------------- triggers

const P1 = { x: 0, y: 0, vx: 0, vy: 0 };
// Has c.when happened? The kinds of 30 1.7 and the templates' extras: { wave: n } (defend wave n spawned),
// { lost: n, tag } (n tagged ships destroyed or yielded this activation), { on: 'mine', tag } (a tagged ship
// caught by a mission mine), { have: n } (the objective's count).
export function triggered(w, m, c, cs, extraOnly = false) {
  const wh = c.when, rt = m.rt, o = rt.obj || EMPTY;
  const tag = wh && (wh.tag ?? c.tag);
  if (wh && wh.wave != null) return (o.wave || 0) >= wh.wave;
  if (wh && wh.lost != null) return lostCount(w, m, tag) >= wh.lost;
  if (wh && wh.on === 'mine') return !!(rt.mineHit && rt.mineHit.has(tag));
  if (wh && wh.have != null) return (o.have || 0) >= wh.have;
  if (extraOnly) return false;
  if (!wh || wh.on === 'start') return true;
  if (wh.t != null) return (rt.t || 0) >= wh.t;
  if (wh.prog != null) return (rt.prog ?? o.prog ?? 0) >= wh.prog - 1e-9;
  if (wh.left != null) {
    const n = countTagged(w, m, tag || mainTag(stageOf(m)));
    if (n > (cs.seen || 0)) cs.seen = n;
    return cs.seen > 0 && n <= wh.left;
  }
  if (wh.hull != null) { const s = firstTagged(w, m, tag || 'boss'); return !!s && s.hp <= wh.hull * s.maxHp + 1e-6; }
  if (wh.gate != null) return (o.g || 0) >= wh.gate;
  if (wh.on === 'alarm') return !!m.alarm;
  if (wh.on === 'board') return !!o.boardStart;
  if (wh.on === 'provoked') {
    const k0 = scopeFrom(m);
    for (const s of w.ships) if (s.provoked && inScope(m, s, k0) && hasTag(s, tag)) return true;
    return false;
  }
  if (wh.dist) {
    const p = w.player;
    if (!p || !p.alive) return false;
    stagePos(w, m, P1);
    const d = Math.hypot(P1.x - p.x, P1.y - p.y);
    return d >= wh.dist[0] && d <= wh.dist[1];
  }
  return false;
}
// A { left } without a tag counts the ships the stage's primitive is about.
const MAIN_TAG = { destroy: 'obj', escort: 'convoy', defend: 'ward', disable: 'mark' };
const mainTag = (st) => (st && MAIN_TAG[st.obj] ? pOf(st).tag || MAIN_TAG[st.obj] : 'obj');
const lvGate = (w, m, c) => (c.minL == null || levelOf(w, m) >= c.minL) && (c.maxL == null || levelOf(w, m) <= c.maxL);

// Tagged mission ships of this activation that were destroyed or yielded (kept as refs, so the dead stay seen).
function lostCount(w, m, tag) {
  const rt = m.rt, k0 = scopeFrom(m);
  const lost = rt.lost3 || (rt.lost3 = { t: -1, refs: new Map() });
  if ((rt.t || 0) < lost.t) lost.refs.clear(); // a new activation
  lost.t = rt.t || 0;
  let set = lost.refs.get(tag);
  if (!set) lost.refs.set(tag, (set = new Set()));
  for (const s of w.ships) if (s.alive && inScope(m, s, k0) && hasTag(s, tag)) set.add(s);
  let n = 0;
  for (const s of set) if (!s.alive || s.yielded) n++;
  return n;
}

// ---------------------------------------------------------------- the comp state machine

// cs.state: 'armed' → 'delay' → the effect: 'run' (something to keep doing), 'wait' (an ambush waiting for room),
// 'warn' (a reinforcement's warning) → 'done' (or 'again' with `every`).
function resetCs(cs) {
  cs.state = 'armed'; cs.armT = 0; cs.dly = 0; cs.wt = 0; cs.ids = null; cs.subs = null; cs.phase = null;
  cs.left = 0; cs.of = 0; cs.x = 0; cs.y = 0; cs.ox = 0; cs.oy = 0; cs.dest = null; cs.done = 0; cs.warned = false; cs.hadBy = false;
  cs.nextT = 0; cs.warnT = 0;
  return cs;
}

function arm(w, m, c, cs) {
  resetCs(cs);
  cs.armT = m.rt.t || 0;
  const B = T[c.type];
  if (B && B.arm) B.arm(w, m, c, cs);
}
// A stage restart nobody told us about (time in state went backwards): arm again.
function fresh(w, m, c, cs) {
  if (!cs.state || (m.rt.t || 0) < (cs.armT || 0) - 1e-6) { arm(w, m, c, cs); cs.fired = false; cs.n = 0; }
}

// The effect starts now (the trigger and the delay were the caller's business).
function fire(w, m, c, cs) {
  if (cs.state == null) arm(w, m, c, cs);
  if (cs.state !== 'armed' && cs.state !== 'delay') return false;
  if (!T[c.type] || !lvGate(w, m, c)) { cs.state = 'done'; return false; }
  go(w, m, c, cs);
  return true;
}

function go(w, m, c, cs) {
  const st = stageOf(m), B = T[c.type];
  cs.state = 'run';
  cs.fired = true; cs.firedT = w.t; cs.n = (cs.n || 0) + 1;
  const spoke = B.go ? B.go(w, m, c, cs, st) : false;
  if (!spoke) {
    if (c.say) compSay(w, m, st, c.say);
    if (c.emit) emit(w, { ...c.emit });
  }
  if (cs.state === 'run' && !B.run) cs.state = 'done';
}

function tick(w, m, c, cs, dt) {
  fresh(w, m, c, cs);
  if (cs.state === 'armed' && triggered(w, m, c, cs)) {
    const d = num(c.delay, levelOf(w, m)) || 0;
    if (d > 0) { cs.state = 'delay'; cs.dly = d; } else fire(w, m, c, cs);
  }
  if (cs.state === 'delay') { cs.dly -= dt; if (cs.dly <= 1e-9) fire(w, m, c, cs); }
  if (cs.state === 'run' || cs.state === 'wait' || cs.state === 'warn') T[c.type].run(w, m, c, cs, stageOf(m), dt);
  if (cs.subs) runSubs(w, m, cs.subs, dt);
  if (cs.state === 'done' && c.every) { cs.state = 'again'; cs.wt = num(c.every, levelOf(w, m)); }
  if (cs.state === 'again') { cs.wt -= dt; if (cs.wt <= 0) go(w, m, c, cs); }
}

// Nested complications (timer.then, sentries.alarm): one or a list, fired at once, ticking with their holder.
function goSub(w, m, spec, list) {
  if (!spec) return;
  if (Array.isArray(spec)) { for (const s of spec) goSub(w, m, s, list); return; }
  if (!T[spec.type]) return;
  const s = { c: spec, cs: resetCs({ fired: false, firedT: 0, n: 0 }) };
  s.cs.armT = m.rt.t || 0;
  if (T[spec.type].arm) T[spec.type].arm(w, m, spec, s.cs);
  list.push(s);
  if (!lvGate(w, m, spec)) { s.cs.state = 'done'; return; }
  const d = num(spec.delay, levelOf(w, m)) || 0;
  if (d > 0) { s.cs.state = 'delay'; s.cs.dly = d; } else go(w, m, spec, s.cs);
}
function runSubs(w, m, list, dt) {
  for (const { c, cs } of list) {
    if (cs.state === 'delay') { cs.dly -= dt; if (cs.dly <= 0) go(w, m, c, cs); }
    if (cs.state === 'run' || cs.state === 'wait' || cs.state === 'warn') T[c.type].run(w, m, c, cs, stageOf(m), dt);
  }
}

// Comps of this stage that bring ships tagged t (or hunters) and have been triggered but not spawned yet (a
// warning running, an ambush waiting for room, a delay, a pressure clock); a { left } trigger on t that is due
// now is fired here first. destroy and evade hold the stage open on this (30 1.6).
export function wavePending(w, m, t) {
  const st = stageOf(m), comps = st && st.comps, rt = m.rt;
  if (!comps || !rt.comps) return false;
  for (let i = 0; i < comps.length; i++) {
    const c = comps[i], cs = rt.comps[i];
    if (!cs || !(c.type === 'ambush' || c.type === 'reinforce' || c.type === 'timer')) continue;
    const spec = c.type === 'timer' ? c.then : c;
    if (!spec || Array.isArray(spec) || !bringsTag(spec, t) || !lvGate(w, m, c)) continue;
    if (cs.state === 'delay' || cs.state === 'wait' || cs.state === 'warn') return true;
    if (c.type === 'timer' && cs.state === 'run') return true;
    if (cs.subs) for (const s of cs.subs) if (s.cs.state === 'delay' || s.cs.state === 'warn' || s.cs.state === 'wait') return true;
    if (cs.state === 'armed' && c.when && c.when.left != null && triggered(w, m, c, cs)) {
      const d = num(c.delay, levelOf(w, m)) || 0;
      if (d > 0) { cs.state = 'delay'; cs.dly = d; return true; }
      if (fire(w, m, c, cs)) return true;
    }
  }
  return false;
}
const tagIs = (x, t) => x === t || (Array.isArray(x) && x.includes(t));
function bringsTag(c, t) {
  if (tagIs(c.tag, t) || (t === 'hunter' && c.hunter)) return true;
  if (c.ships) for (const s of c.ships) if (tagIs(s.tag, t) || (t === 'hunter' && s.hunter)) return true;
  return false;
}

// ---------------------------------------------------------------- geometry helpers for the types

const A = { x: 0, y: 0, vx: 0, vy: 0 }, B2 = { x: 0, y: 0, vx: 0, vy: 0 }, CEN = { x: 0, y: 0, n: 0 };
const SCR = [];

function centroid(w, m, tag, out) {
  tagged(w, m, tag, SCR);
  out.x = 0; out.y = 0; out.n = SCR.length;
  for (const s of SCR) { out.x += s.x; out.y += s.y; }
  if (out.n) { out.x /= out.n; out.y /= out.n; }
  return out;
}

// "Ahead" for an ambush (30 1.7): from the player toward the stage anchor; for a convoy, its way along the route;
// for the anchor (or a tagged ship), toward the crew.
function aheadAngle(w, m, of, rx, ry) {
  const p = w.player;
  if (of === 'convoy') {
    tagged(w, m, 'convoy', SCR);
    const s = SCR[0];
    if (s && s.ai && s.ai.route && s.ai.route.length) {
      const q = s.ai.route[Math.min(s.ai.routeIdx | 0, s.ai.route.length - 1)];
      return Math.atan2(q.y - ry, q.x - rx);
    }
    if (s && Math.hypot(s.vx, s.vy) > 5) return Math.atan2(s.vy, s.vx);
  }
  if (of === 'anchor' || (typeof of === 'string' && of[0] === '@')) return p ? Math.atan2(p.y - ry, p.x - rx) : 0;
  stagePos(w, m, A);
  const dx = A.x - rx, dy = A.y - ry;
  if (Math.hypot(dx, dy) > 300) return Math.atan2(dy, dx);
  return p ? (Math.hypot(p.vx, p.vy) > 20 ? Math.atan2(p.vy, p.vx) : p.a) : 0;
}

// The spawn bearing for `from` round a reference point (rx, ry): ahead, behind, flank, out (away from the
// anchor's sun or planet), in (toward it), far (the side away from the crew), or a var / ref to come from.
function fromAngle(w, m, from, of, rx, ry, rng) {
  if (from === 'behind') return aheadAngle(w, m, of, rx, ry) + Math.PI;
  if (from === 'flank' || from === 'side') return aheadAngle(w, m, of, rx, ry) + (rng() < 0.5 ? -1 : 1) * Math.PI / 2;
  if (from === 'out' || from === 'in') {
    bodyOf(w, m, stageAt(m, m.stage, true), B2);
    const a = Math.atan2(ry - B2.y, rx - B2.x);
    return from === 'in' ? a + Math.PI : a;
  }
  if (from === 'far' || from === 'away') { const p = w.player; return p ? Math.atan2(ry - p.y, rx - p.x) : 0; }
  if (typeof from === 'string' && from !== 'ahead') { refPos(w, m, from, B2); return Math.atan2(B2.y - ry, B2.x - rx); }
  return aheadAngle(w, m, of, rx, ry);
}

function refPoint(w, m, of, out) {
  const p = w.player;
  if (of === 'convoy') { centroid(w, m, 'convoy', CEN); if (!CEN.n) centroid(w, m, 'ward', CEN); if (CEN.n) { out.x = CEN.x; out.y = CEN.y; return out; } }
  if (typeof of === 'string' && of[0] === '@') return refPos(w, m, of, out);
  if (of === 'anchor' || !p) return stagePos(w, m, out);
  out.x = p.x; out.y = p.y;
  return out;
}

// What a spawned attacker circles: the protected ship for aim 'protect', else the crew's ship (live objects).
function homeFor(w, m, c) {
  if (c.aim === 'protect') { const s = firstTagged(w, m, 'convoy') || firstTagged(w, m, 'ward'); if (s) return s; }
  return w.player || livePoint(w, m, stageAt(m));
}

// One complication's ships at a point: its `ships` specs, else its own squad / ship spec.
function compShips(w, m, c, x, y, xo) {
  if (!c.ships) return spawnAt(w, m, compSpec(c), x, y, xo);
  const out = [];
  for (const sp of c.ships) out.push(...spawnAt(w, m, { faction: c.faction, team: c.team, ...sp }, x, y, xo));
  return out;
}
const huntsAll = (c) => !!c.hunter || !!(c.ships && c.ships.some((s) => s.hunter));

const sirenIf = (w, ships) => { for (const s of ships) if (s.team === 'E') { emit(w, { type: 'ui', name: 'alarm' }); return; } };
const playerVmax = (w) => (w.player && w.player.hull && w.player.hull.vmax) || 420;
const LABEL = { helm: 'HELM', engine: 'ENGINE', reactor: 'REACTOR', guns: 'MAIN GUN', heavy: 'HEAVY' };

// ---------------------------------------------------------------- the types

const T = {
  // Hostiles `dist` from the reference on one side (±0.5 rad), once nothing else hostile is within 2500.
  ambush: {
    go(w, m, c, cs) { cs.state = 'wait'; cs.wt = 0; return true; },
    run(w, m, c, cs, st, dt) {
      if (cs.state !== 'wait') return;
      cs.wt -= dt;
      if (cs.wt > 0) return;
      cs.wt = 2;
      const p = w.player;
      if (!p || !p.alive) return;
      for (const s of w.ships) if (isThreat(s) && Math.abs(s.x - p.x) < 2500 && Math.abs(s.y - p.y) < 2500 && Math.hypot(s.x - p.x, s.y - p.y) < 2500) return;
      const rng = rngOf(w, m), of = c.of || 'player';
      refPoint(w, m, of, A);
      const a = fromAngle(w, m, c.from || 'ahead', of, A.x, A.y, rng) + rng.range(-0.5, 0.5), d = c.dist ?? 1300;
      const ships = compShips(w, m, c, A.x + Math.cos(a) * d, A.y + Math.sin(a) * d,
        huntsAll(c) ? { mode: 'hunt' } : { mode: c.mode || 'guard', home: homeFor(w, m, c), homeR: c.homeR ?? 400 });
      cs.ids = ships.map((s) => s.id);
      cs.state = 'done';
      if (!ships.length) return; // an empty squad skips the beat and its line
      if (c.say) compSay(w, m, st, c.say);
      if (c.emit) emit(w, { ...c.emit });
      sirenIf(w, ships);
    },
  },

  // Says its line and shows an incoming arrow `warn` seconds early, then spawns on the far side of the anchor.
  reinforce: {
    go(w, m, c, cs, st) {
      const rng = rngOf(w, m), at = c.at || stageAt(m);
      refPos(w, m, at, A);
      const a = fromAngle(w, m, c.from || 'far', 'anchor', A.x, A.y, rng) + rng.range(-0.3, 0.3), d = c.dist ?? 1600;
      cs.ox = Math.cos(a) * d; cs.oy = Math.sin(a) * d; cs.x = A.x + cs.ox; cs.y = A.y + cs.oy;
      cs.warnT = num(c.warn ?? 5, levelOf(w, m));
      cs.state = 'warn';
      if (c.say) compSay(w, m, st, c.say);
      if (cs.warnT > 0) emit(w, { type: 'incoming', x: cs.x, y: cs.y, secs: cs.warnT });
      return true;
    },
    run(w, m, c, cs, st, dt) {
      if (cs.state !== 'warn') return;
      const at = c.at || stageAt(m);
      refPos(w, m, at, A);
      cs.x = A.x + cs.ox; cs.y = A.y + cs.oy;
      cs.warnT -= dt;
      if (cs.warnT > 0) return;
      const xo = huntsAll(c) ? { mode: 'hunt' }
        : { mode: c.mode || 'guard', home: c.aim === 'protect' ? homeFor(w, m, c) : livePoint(w, m, at), homeR: c.homeR ?? 600 };
      const ships = compShips(w, m, c, cs.x, cs.y, xo);
      cs.ids = ships.map((s) => s.id);
      cs.state = 'done';
      if (c.emit) emit(w, { ...c.emit });
      sirenIf(w, ships);
    },
  },

  // Friendly ships of the giver faction on team P, a level up and hitting harder (v1 battle allies), at the
  // comp's `at` (default the stage anchor) and `off` (negative: toward the crew; default 300 on the near side).
  // A ship spec with its own `at` is placed as it says.
  allies: {
    go(w, m, c, cs) {
      const base = { faction: c.faction || 'giver', team: 'P', tag: c.tag || 'ally', lv: c.lv ?? 1, dmgMul: c.dmgMul ?? 1.3, mode: c.mode || 'guard' };
      if (c.hpMul != null) base.hpMul = c.hpMul;
      const at = c.at || stageAt(m), off = c.off ?? -300, p = w.player;
      refPos(w, m, at, A);
      let ux = 1, uy = 0;
      if (p) { const dx = p.x - A.x, dy = p.y - A.y, d = Math.hypot(dx, dy); if (d > 1) { ux = dx / d; uy = dy / d; } }
      const x = A.x - ux * off, y = A.y - uy * off; // off < 0: toward the crew
      const home = livePoint(w, m, at), out = [];
      const one = (sp) => out.push(...(sp.at != null ? spawnPlaced(w, m, [{ ...base, ...sp }])
        : spawnAt(w, m, { ...base, ...sp }, x, y, sp.home != null ? EMPTY : { home, homeR: sp.homeR ?? c.homeR ?? 600 })));
      if (c.ships) for (const sp of c.ships) one(sp);
      else one({ ...compSpec(c), atLeast: 'scout' });
      cs.ids = out.map((s) => s.id);
      return false;
    },
  },

  // A clock: bonus (shows the clock for a fast bonus), pressure (fires `then` at zero, again every `again` s),
  // hard (the stage fails, 'late'; +25% a notch of ease).
  timer: {
    go(w, m, c, cs) {
      const secs = num(c.secs, levelOf(w, m)) || 0;
      cs.left = c.kind === 'hard' ? secs * (1 + 0.25 * (m.ease || 0)) : secs;
      cs.of = cs.left;
      return false;
    },
    run(w, m, c, cs, st, dt) {
      cs.left -= dt;
      if (cs.left > 0) return;
      if (c.kind === 'hard') { (m.rt.obj || (m.rt.obj = {})).compFail = 'late'; cs.state = 'done'; cs.left = 0; return; }
      if (c.then) goSub(w, m, c.then, cs.subs || (cs.subs = []));
      if (c.again) { cs.left = num(c.again, levelOf(w, m)); cs.of = cs.left; return; }
      cs.left = 0; cs.state = 'done';
    },
  },

  // The tagged ship stops fighting and runs for the exit at a fraction of the crew hull's top speed; within
  // 300 of it, it has escaped (ai.escaped; the objective fails the stage).
  flee: {
    go(w, m, c, cs) { cs.dest = livePoint(w, m, c.to || stageAt(m)); cs.ids = []; fleeApply(w, m, c, cs); return false; },
    run(w, m, c, cs) { fleeApply(w, m, c, cs); },
  },

  // Changes tagged ships in place: team, an extra tag, mission flags, a hull multiplier, latched stations, a
  // name, a cruise speed.
  turn: {
    go(w, m, c) {
      for (const s of tagged(w, m, c.tag, [])) turnShip(w, m, c, s);
      return false;
    },
  },

  // Sun weather (2.5): a warning, then a burn that hits every ship within MT.flareR from the sun's direction.
  flare: {
    go(w, m, c, cs) { cs.nextT = num(c.first ?? 12, levelOf(w, m)); cs.phase = 'idle'; cs.done = 0; return true; },
    run(w, m, c, cs, st, dt) {
      const warn = c.warn ?? 5, secs = c.secs ?? 5;
      if (cs.phase === 'burn') {
        const frac = c.frac ?? MT.flareFrac, R = MT.flareR;
        for (const s of w.ships) {
          if (!s.alive || !(s.shCap > 0) || Math.abs(s.x) > R || Math.abs(s.y) > R || s.x * s.x + s.y * s.y > R * R) continue;
          damageShip(w, s, (frac * s.shCap * dt) / secs, { x: 0, y: 0, why: 'flare', stationMul: 0, tick: true });
        }
        cs.warnT -= dt;
        if (cs.warnT > 0) return;
        cs.done++; cs.phase = 'idle';
        if (c.over) sayBeat(w, m, st, nth(c.over, cs.done), null, null, 'all', 'quest', true);
        else if (!sayBeat(w, m, st, `flareOver${cs.done}`)) sayBeat(w, m, st, 'flareOver', null, null, 'all', 'quest', true);
        if (c.every) cs.nextT = Math.max(warn + 0.5, num(c.every, levelOf(w, m)) - secs);
        else cs.state = 'done';
        return;
      }
      cs.nextT -= dt;
      if (cs.phase === 'idle' && cs.nextT <= warn) {
        cs.phase = 'warn';
        emit(w, { type: 'flareWarn', secs: Math.max(0, cs.nextT) });
        sayBeat(w, m, st, c.say || 'flare', null, 'The sun is winding up a sneeze! Strong shield toward the sun!', 'all', 'warn', true);
      }
      if (cs.phase === 'warn' && cs.nextT <= 0) {
        cs.phase = 'burn'; cs.warnT = secs;
        emit(w, { type: 'flare' });
        if (c.emit) emit(w, { ...c.emit });
      }
    },
  },

  // Belt weather: drifting rock props round the anchor, never dropped on top of anyone.
  rocks: {
    go(w, m, c) {
      const rng = rngOf(w, m), at = c.at || stageAt(m), L = levelOf(w, m);
      const n = num(c.count ?? 8, L), R = c.r ?? 700, sp = c.speed || [40, 90], sz = c.size || [18, 40];
      refPos(w, m, at, A);
      const an = anchorAt(w, m, at, A.x, A.y);
      for (let i = 0; i < n; i++) {
        let x = 0, y = 0;
        for (let k = 0; k < 8; k++) {
          const a = rng.range(0, TAU), d = Math.sqrt(rng()) * R * 0.95;
          x = A.x + Math.cos(a) * d; y = A.y + Math.sin(a) * d;
          if (clearOfShips(w, x, y, MT.rockClear)) break;
        }
        const h = rng.range(0, TAU), v = rng.range(sp[0], sp[1]);
        addProp(w, { kind: 'rock', anchor: an, ox: x - A.x, oy: y - A.y, x, y, vx: 0, vy: 0, dvx: Math.cos(h) * v, dvy: Math.sin(h) * v,
          r: rng.range(sz[0], sz[1]), speed: v, circleR: R, outside: false, retryT: 0, missionId: m.uid, stage: m.stage, tag: 'rock', tags: ['rock'] });
      }
      return false;
    },
  },

  // A radar-eating zone (2.5). A second cloud of the same skin at the same anchor updates the first.
  cloud: {
    go(w, m, c) {
      const at = c.at || stageAt(m);
      refPos(w, m, at, A);
      const skin = c.skin || 'glitter';
      for (const z of w.props) {
        if (z.kind !== 'zone' || z.missionId !== m.uid || z.skin !== skin || Math.hypot(z.x - A.x, z.y - A.y) > 60) continue;
        z.r = c.r ?? z.r; z.litR = c.litR ?? 0; z.dur = c.secs ?? 0; z.born = w.t; z.t = 0; z.stage = m.stage;
        return false;
      }
      addProp(w, { kind: 'zone', skin, anchor: anchorAt(w, m, at, A.x, A.y), ox: 0, oy: 0, x: A.x, y: A.y, vx: 0, vy: 0, r: c.r ?? 900, litR: c.litR ?? 0,
        t: 0, dur: c.secs ?? 0, born: w.t, missionId: m.uid, stage: m.stage, tag: 'cloud', tags: ['cloud'] });
      return false;
    },
  },

  // Mission mines through combat's addMine (2.2): ring, scatter (200 apart) or pairs either side of gates, across
  // the line from the gate before.
  mines: {
    go(w, m, c) {
      const rng = rngOf(w, m), L = levelOf(w, m), at = c.at || stageAt(m);
      const dmg = MT.mineDmg * (1 + 0.08 * (L - 1)), n = Math.min(12, num(c.count ?? 6, L));
      const pts = [];
      if (c.layout === 'pairs') {
        const gates = c.gates || NO_LIST, all = pOf(stageOf(m)).gates || gates, off = c.off ?? 300;
        for (const g of gates) {
          const i = all.indexOf(g), prev = all[i - 1] ?? all[i + 1];
          refPos(w, m, g, A);
          if (prev) refPos(w, m, prev, B2); else { B2.x = 0; B2.y = 0; }
          const a = Math.atan2(A.y - B2.y, A.x - B2.x) + Math.PI / 2;
          pts.push([g, A.x + Math.cos(a) * off, A.y + Math.sin(a) * off], [g, A.x - Math.cos(a) * off, A.y - Math.sin(a) * off]);
        }
      } else {
        refPos(w, m, at, A);
        const R = c.r ?? 500, ph = c.phase ?? rng.range(0, TAU);
        for (let i = 0; i < n; i++) {
          if (c.layout === 'scatter') {
            let x = A.x, y = A.y;
            for (let k = 0; k < 20; k++) {
              const a = rng.range(0, TAU), d = Math.sqrt(rng()) * R;
              x = A.x + Math.cos(a) * d; y = A.y + Math.sin(a) * d;
              let ok = true;
              for (const q of pts) if (Math.hypot(q[1] - x, q[2] - y) < 200) { ok = false; break; }
              if (ok) break;
            }
            pts.push([at, x, y]);
          } else {
            const a = (i / n) * TAU + ph;
            pts.push([at, A.x + Math.cos(a) * R, A.y + Math.sin(a) * R]);
          }
        }
      }
      for (let i = 0; i < pts.length && i < 12; i++) {
        const [ref, x, y] = pts[i];
        addMine(w, { anchor: anchorAt(w, m, ref, x, y), ox: 0, oy: 0, dmg, missionId: m.uid, stage: m.stage });
      }
      return false;
    },
  },

  // Every `every` s: 2 s of sparks on a random online station of the crew's ship, then it is knocked out.
  zap: {
    go(w, m, c, cs) { cs.nextT = num(c.first ?? 4, levelOf(w, m)); cs.phase = 'idle'; cs.left = 0; cs.dest = null; return true; },
    run(w, m, c, cs, st, dt) {
      const p = w.player;
      if (!p || !p.alive) return;
      if (cs.phase === 'spark') {
        cs.left -= dt; cs.wt -= dt;
        const sta = cs.dest && stationOf(p, cs.dest);
        if (sta && cs.wt <= 0) {
          cs.wt = 0.25;
          const c0 = Math.cos(p.a), s0 = Math.sin(p.a);
          emit(w, { type: 'spark', x: p.x + c0 * sta.lx - s0 * sta.ly, y: p.y + s0 * sta.lx + c0 * sta.ly });
        }
        if (cs.left > 0) return;
        if (sta) knockOut(w, p, cs.dest);
        cs.phase = 'idle'; cs.nextT = num(c.every ?? 9, levelOf(w, m)); cs.dest = null;
        return;
      }
      cs.nextT -= dt;
      if (cs.nextT > 0) return;
      let n = 0;
      for (const s of p.stations) if (!s.offline) n++;
      if (!n) { cs.nextT = 1; return; }
      let k = Math.floor(w.rng() * n);
      for (const s of p.stations) if (!s.offline && k-- === 0) { cs.dest = s.id; break; }
      cs.phase = 'spark'; cs.left = 2; cs.wt = 0;
      sayBeat(w, m, st, c.say || 'zap', { STATION: LABEL[cs.dest] || String(cs.dest).toUpperCase() }, 'Sparks in the {STATION}!', 'eng', 'warn', true);
    },
  },

  // Stealth guards (2.4) on team N with a sensor ring each (spawnSentries places them); every one also carries
  // the tag 'sentry'. `alarm` (one comp or a list) fires when the alarm is raised.
  sentries: {
    arm(w, m) { m.alarm = false; m.rt.stealth = null; },
    go(w, m, c) {
      const S = stealthState(w, m);
      if (c.alarm) S.alarmSpecs.push(c.alarm);
      const st = stageOf(m);
      if (pOf(st).detectSecs != null) S.detectSecs = pOf(st).detectSecs * (1 + 0.25 * (m.ease || 0));
      for (const spec of c.ships || NO_LIST) spawnSentries(w, m, spec);
      return false;
    },
  },

  // Thief scouts that each carry one pickup toward a point `exit` units out (2.1 thief, 30 1.7).
  thieves: {
    go(w, m, c, cs, st) {
      const rng = rngOf(w, m), L = levelOf(w, m), at = c.at || stageAt(m), n = num(c.n ?? 1, L) | 0;
      refPos(w, m, at, A);
      const a0 = rng.range(0, TAU), out = [], from = c.from ?? 1400, ex = c.exit ?? 2200;
      for (let i = 0; i < n; i++) {
        const a = a0 + (i / Math.max(1, n)) * TAU + rng.range(-0.3, 0.3);
        const dest = livePoint(w, m, at, Math.cos(a) * ex, Math.sin(a) * ex);
        out.push(...spawnAt(w, m, { ship: 'scout', n: 1, faction: c.faction || 'target', team: 'E', tag: c.tag || 'thief', thief: true,
          noBounty: c.noBounty, name: c.name, skin: c.skin }, A.x + Math.cos(a) * from, A.y + Math.sin(a) * from, { mode: 'thief', dest }));
      }
      cs.ids = out.map((s) => s.id);
      if (out.length) { if (c.say) compSay(w, m, st, c.say); if (c.emit) emit(w, { ...c.emit }); }
      return true;
    },
  },

  // The lens (st_men_3): while a ship tagged `by` lives, every `every` s after a `warn` telegraph, the tagged
  // ships' shields drop for `secs` (dropShields). Without by and every it happens once, at once.
  shieldDrop: {
    go(w, m, c, cs) {
      cs.phase = 'wait'; cs.nextT = c.every ? num(c.first ?? 0, levelOf(w, m)) : 0; cs.warned = false; cs.done = 0; cs.hadBy = false;
      return !!c.every;
    },
    run(w, m, c, cs, st, dt) {
      let by = null;
      if (c.by) {
        by = firstTagged(w, m, c.by);
        if (by) cs.hadBy = true;
        else if (cs.phase !== 'down') {
          if (cs.hadBy) sayBeat(w, m, st, 'byLost');
          cs.state = 'done'; cs.phase = null;
          return;
        }
      }
      const warn = c.warn ?? (c.every ? 3 : 0), secs = num(c.secs ?? 12, levelOf(w, m));
      if (cs.phase === 'wait') {
        cs.nextT -= dt;
        if (!cs.warned && cs.nextT <= warn) {
          cs.warned = true;
          if (c.every && c.say) compSay(w, m, st, c.say);
          if (by && warn > 0) emit(w, { type: 'telegraph', ship: by, kind: 'lens', dur: warn, x: by.x, y: by.y, a: by.a });
        }
        if (cs.nextT > 0) return;
        for (const s of tagged(w, m, c.tag, SCR)) dropShields(w, s, secs);
        cs.done++;
        if (c.every) sayBeat(w, m, st, c.down ? nth(c.down, cs.done) : 'shieldsDown', null, null, 'all', 'quest', true);
        if (c.every && c.emit) emit(w, { ...c.emit });
        cs.phase = 'down'; cs.left = secs;
        return;
      }
      if (cs.phase === 'down') {
        cs.left -= dt;
        if (cs.left > 0) return;
        if (!c.every) { cs.state = 'done'; cs.phase = null; return; }
        sayBeat(w, m, st, c.over ? nth(c.over, cs.done) : 'shieldsUp', null, null, 'all', 'quest', true);
        cs.phase = 'wait'; cs.warned = false; cs.nextT = Math.max(warn, num(c.every, levelOf(w, m)) - secs);
      }
    },
  },

  // applyStatus(..., { raw: true }) on tagged ships (optionally only within `within` of the anchor).
  status: {
    go(w, m, c) {
      if (c.within) refPos(w, m, c.at || stageAt(m), A);
      for (const s of tagged(w, m, c.tag, SCR)) if (!c.within || Math.hypot(s.x - A.x, s.y - A.y) <= c.within) applyStatus(w, s, c.effect || 'stun', c.secs ?? 5, { raw: true });
      return false;
    },
  },

  // For secs, ships tagged `tag` pick the live ship tagged `by` as their target.
  taunt: {
    go(w, m, c, cs) { cs.left = c.secs ?? 10; return false; },
    run(w, m, c, cs, st, dt) {
      cs.left -= dt;
      const by = firstTagged(w, m, c.by);
      if (cs.left <= 0 || !by) { cs.state = 'done'; return; }
      for (const s of tagged(w, m, c.tag, SCR)) if (s.ai && s.team !== by.team && s.team !== 'N') { s.ai.target = by.id; if (s.ai.think < 0.3) s.ai.think = 0.3; }
    },
  },

  refill: { go(w, m, c) { for (const s of tagged(w, m, c.tag, SCR)) fillShields(s); return false; } },

  forceAlarm: {
    go(w, m, c, cs, st) { raiseAlarm(w, m, true); return false; },
  },

  // Optional gold pickups dropped at the tagged ship; each one scooped adds to the mission's reward (STRETCH).
  spill: {
    go(w, m, c) {
      const s = firstTagged(w, m, c.tag), rng = rngOf(w, m);
      if (!s) return false;
      const n = num(c.n ?? 3, levelOf(w, m)), at = stageAt(m, m.stage, true);
      for (let i = 0; i < n; i++) {
        const a = rng.range(0, TAU), d = s.radius + rng.range(40, 160), x = s.x + Math.cos(a) * d, y = s.y + Math.sin(a) * d;
        addProp(w, { kind: 'pickup', skin: c.skin || 'gold', r: 18, x, y, vx: 0, vy: 0, anchor: anchorAt(w, m, at, x, y), ox: 0, oy: 0,
          drift: 0, scatter: 0, hidden: false, seen: true, value: c.value ?? 12, life: c.life ?? 40, born: w.t, carriedBy: null,
          missionId: m.uid, stage: m.stage, tag: 'spill', tags: ['spill'] });
      }
      return false;
    },
  },

  // Speaks its beat (and pushes its emit) when its trigger fires.
  say: { go() { return false; } },
};

function clearOfShips(w, x, y, r) {
  for (const s of w.ships) {
    const R = r + s.radius;
    if (s.alive && Math.abs(s.x - x) < R && Math.abs(s.y - y) < R && Math.hypot(s.x - x, s.y - y) < R) return false;
  }
  return true;
}

function fleeApply(w, m, c, cs) {
  for (const s of tagged(w, m, c.tag, SCR)) {
    if (!s.ai || s.disabled || s.yielded || cs.ids.includes(s.id)) continue;
    cs.ids.push(s.id);
    setMode(w, s, 'flee', { dest: cs.dest });
    s.vmax = (c.speedOfPlayer ?? 0.55) * playerVmax(w);
    if (c.focus === 'fore') s.shareTarget = 0.8; else if (c.focus === 'even') s.shareTarget = null;
  }
}

const TURN_FLAGS = ['floor', 'capture', 'disabled', 'spar', 'yield', 'asleep', 'flareSafe', 'passive', 'aim', 'hunter', 'thief', 'harmless', 'noBounty', 'skin', 'boss'];
function turnShip(w, m, c, s) {
  const ai = s.ai;
  if (c.team && c.team !== s.team) {
    s.team = c.team;
    // a bystander that joins the fight guards the spot where it stands (in the stage's frame, so it moves along)
    if (c.team === 'E' && ai && !c.mode && (ai.mode === 'park' || ai.mode === 'drone' || ai.mode === 'haul' || ai.mode === 'patrol' || ai.mode === 'follow')) {
      setMode(w, s, 'guard', { home: livePoint(w, m, anchorAt(w, m, stageAt(m, m.stage, true), s.x, s.y)), homeR: c.homeR ?? 450 });
    }
    if (c.team !== 'N') s.passive = false;
  }
  if (c.mode && ai) setMode(w, s, c.mode, c.home ? { home: livePoint(w, m, c.home), homeR: c.homeR } : undefined);
  if (c.addTag) {
    const add = Array.isArray(c.addTag) ? c.addTag : [c.addTag];
    s.tags = s.tags ? [...s.tags] : [];
    for (const t of add) if (!s.tags.includes(t)) s.tags.push(t);
    if (!s.tag) s.tag = s.tags[0];
  }
  const fl = c.flags || EMPTY;
  for (const k of TURN_FLAGS) {
    const v = fl[k] !== undefined ? fl[k] : c[k];
    if (v !== undefined) s[k] = v;
  }
  if (s.capture && !(s.floor > 0) && fl.floor !== 0 && c.floor !== 0) s.floor = MT.markFloor;
  if (c.hpMul && c.hpMul !== 1) { const f = s.maxHp > 0 ? s.hp / s.maxHp : 1; s.maxHp = Math.round(s.maxHp * c.hpMul); s.hp = Math.max(1, f * s.maxHp); }
  if (c.name) s.name = fillText(w, m, c.name);
  if (c.speed != null) { if (ai) ai.speed = c.speed; if (s.sentry) s.sentry.speed = c.speed; }
  if (c.latch) {
    for (const id of Object.keys(c.latch)) {
      const sta = stationOf(s, id);
      if (!sta) continue;
      if (c.latch[id] === 'off') { sta.integ = 0; sta.offline = true; sta.latched = true; } else { sta.latched = false; sta.integ = 100; sta.offline = false; }
    }
  }
  if (s.hunter && !s.immovable) s.vmax = Math.min(s.vmax, (MT.hunterSpeed - 0.05 * (m.ease || 0)) * playerVmax(w));
}

// ---------------------------------------------------------------- sentries

// One `sentries` spec (30 2.4, 3.2 to 4.5): ship / ship list / squad (incl. 'picket') guards placed by
//   circle: R (or { r, dir, speed }), dir ±1, speed   evenly round `at`, flying the circle
//   arc: { r, gap, sweep, speed }                    round `at`, centred on the crew's bearing, each patrolling ±sweep
//   follow: { tag, off: [[fwd, side], ...] }          riding along with a tagged ship (escort: { of: '@tag', offs } too)
// or a placed spec (a struct with turretFlags, a ship with its own at / off / route) through spawns.spawnSpecs.
// sentry: { sensorR, speed } is the ring. Each guard is spawned through spawnAt, so it gets the mission's rules.
function spawnSentries(w, m, spec) {
  if (!lvGate(w, m, spec)) return;
  const rng = rngOf(w, m), L = levelOf(w, m), at = spec.at || stageAt(m);
  const sen = spec.sentry || EMPTY, circ = spec.circle, fol = spec.follow || (spec.escort && { tag: spec.escort.of, off: spec.escort.offs });
  const speed = spec.speed ?? sen.speed ?? (spec.arc && spec.arc.speed) ?? (circ && typeof circ === 'object' ? circ.speed : null) ?? 80;
  const sensorR = sen.sensorR ?? 600;
  if (!circ && !spec.arc && !fol) { for (const s of spawnPlaced(w, m, [{ ...spec, sentry: { sensorR, speed, ...sen } }])) guard(s, null, speed); return; }
  const base = { ...spec, team: 'N', sentry: { sensorR, speed } };
  for (const k of ['circle', 'arc', 'follow', 'escort', 'lane', 'layout', 'dir', 'speed', 'offs', 'off', 'n', 'squad', 'ship', 'types', 'minL', 'maxL']) delete base[k];
  const types = sentryTypes(w, m, spec, L);
  refPos(w, m, at, A);
  const one = (i, x, y, route) => {
    const [s] = spawnAt(w, m, { ...base, ship: types[i], n: 1 }, x, y, { mode: 'sentry' });
    if (s) guard(s, route, speed);
  };
  if (circ) {
    const R = typeof circ === 'object' ? circ.r ?? 900 : circ, dir = spec.dir ?? (typeof circ === 'object' ? circ.dir : null) ?? 1, a0 = rng.range(0, TAU), n = types.length;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * TAU, route = [];
      for (let k = 1; k <= 8; k++) { const b = a + dir * (k / 8) * TAU; route.push(livePoint(w, m, at, Math.cos(b) * R, Math.sin(b) * R)); }
      one(i, A.x + Math.cos(a) * R, A.y + Math.sin(a) * R, route);
    }
  } else if (spec.arc) {
    const { r: R = 1700, gap = 0.55, sweep = 0.2 } = spec.arc, p = w.player, n = types.length;
    const mid = p ? Math.atan2(p.y - A.y, p.x - A.x) : 0;
    for (let i = 0; i < n; i++) {
      const a = mid + (i - (n - 1) / 2) * gap;
      one(i, A.x + Math.cos(a) * R, A.y + Math.sin(a) * R, [livePoint(w, m, at, Math.cos(a - sweep) * R, Math.sin(a - sweep) * R), livePoint(w, m, at, Math.cos(a + sweep) * R, Math.sin(a + sweep) * R)]);
    }
  } else {
    const lead = firstTagged(w, m, String(fol.tag || '').replace(/^@/, '')), offs = fol.off || [[600, 0]];
    for (let i = 0; i < Math.max(types.length, 1) && i < offs.length; i++) {
      const [fwd, side] = offs[i];
      const pt = lead ? followPoint(w, m, lead, fwd, side) : livePoint(w, m, at);
      one(Math.min(i, types.length - 1), pt.x, pt.y, [pt]);
    }
  }
}
// The guards a spec asks for: ship (a type or a list) times n, or a squad row ('picket' or [shape, delta]).
function sentryTypes(w, m, spec, L) {
  let types;
  if (spec.ship) {
    const n = Math.max(0, num(spec.n ?? 1, L) | 0);
    types = Array.isArray(spec.ship) ? spec.ship.slice() : new Array(n).fill(spec.ship);
  } else if (spec.squad === 'picket' || (Array.isArray(spec.squad) && spec.squad[0] === 'picket')) {
    types = picket(clamp(L + (Array.isArray(spec.squad) ? spec.squad[1] || 0 : 0), 1, 8)).slice();
  } else if (Array.isArray(spec.squad)) types = buildSquad(spec.squad[0], L + (spec.squad[1] || 0), factionOf(w, m, spec.faction));
  else types = spec.types ? spec.types.slice() : ['scout'];
  if (!spec.ship && m.ease >= 2 && types.length > 1) types.pop();
  return types;
}
// A spawned guard: team N, the 'sentry' tag, its ring and route.
function guard(s, route, speed) {
  if (!s.sentry) return;
  s.team = 'N'; s.passive = false;
  if (!(s.tags && s.tags.includes('sentry'))) { s.tags = s.tags ? [...s.tags, 'sentry'] : ['sentry']; if (!s.tag) s.tag = 'sentry'; }
  const sn = s.sentry;
  s.sentry = { ...sn, route: route || sn.route || null, speed: sn.speed ?? speed, rNow: sn.sensorR || 0, idx: 0, looking: false, flat: null };
}

// ---------------------------------------------------------------- stealth (2.4)

// Noise = pips in GUNS + ENGINES, plus MT.shotNoise for MT.shotNoiseSecs after the gun, heavy, gadget or maneuver
// was used (ship.lastLoudT). Pass w for its clock; without it the last stealth tick's time is used.
let NOW = 0;
export function noiseOf(s, w = null) {
  if (!s || !s.power) return 0;
  const t = w ? w.t : NOW;
  return (s.power.guns | 0) + (s.power.engines | 0) + (t - (s.lastLoudT ?? -99) < MT.shotNoiseSecs ? MT.shotNoise : 0);
}

function stealthState(w, m) {
  let S = m.rt.stealth;
  if (!S) {
    const st = stageOf(m);
    S = m.rt.stealth = {
      susp: 0, looking: false, noise: 0, marks: new Map(), sentryIds: [], detectSecs: (pOf(st).detectSecs ?? MT.detectSecs) * (1 + 0.25 * (m.ease || 0)),
      alarmSpecs: [], alarmSubs: [], lastT: -1, suspQ: 0, quiet: true, alarmT: -99,
    };
  }
  return S;
}

// Live sentries of the mission that have not been alarmed (team N) → S.sentryIds.
function collectSentries(w, m, S) {
  const ids = S.sentryIds;
  ids.length = 0;
  for (const s of w.ships) if (s.missionId === m.uid && s.sentry && s.alive && !s.gone && !s.yielded && s.team === 'N') ids.push(s.id);
  return ids;
}

function stealthStep(w, m, dt) {
  let S = m.rt.stealth;
  if (!S) {
    let any = false;
    for (const s of w.ships) if (s.missionId === m.uid && s.sentry && s.alive && s.team === 'N') { any = true; break; }
    if (!any) return;
    S = stealthState(w, m);
  }
  if (S.lastT === w.t) return;
  S.lastT = w.t; NOW = w.t;
  if (S.alarmSubs.length) runSubs(w, m, S.alarmSubs, dt);
  if (m.alarm) { S.noise = 0; S.looking = false; S.sentryIds.length = 0; return; }
  const ids = collectSentries(w, m, S), p = w.player;
  if (!p || !p.alive) return;
  const noise = noiseOf(p, w), quiet = noise <= MT.quietNoise;
  S.noise = noise; S.quiet = quiet;
  let inside = false;
  for (const id of ids) {
    const s = w.byId.get(id), sn = s.sentry, R = sn.sensorR || 0;
    if (!(R > 0)) { sn.rNow = 0; sn.looking = false; continue; }
    // the ring eases between its loud and quiet sizes over 0.5 s; a cloud shrinks it further
    const want = R * (quiet ? MT.quietRing : 1) * (s.inCloud ? 0.6 : 1), step = ((R * (1 - MT.quietRing)) / 0.5) * dt;
    sn.rNow = sn.rNow == null ? want : sn.rNow + clamp(want - sn.rNow, -step, step);
    sn.looking = Math.hypot(p.x - s.x, p.y - s.y) < sn.rNow;
    if (sn.looking) inside = true;
    if (w.lock === s) S.marks.set(id, w.t + MT.markSecs); // a lock is silent and marks the guard
  }
  S.looking = inside;
  const det = S.detectSecs || MT.detectSecs;
  S.susp = clamp(S.susp + (inside ? dt / det : -dt / (2 * det)), 0, 1);
  const q = Math.ceil(S.susp * 10);
  if (q !== S.suspQ) { S.suspQ = q; emit(w, { type: 'suspicion', v: Math.round(S.susp * 100) / 100 }); }
  const hit = w.alarmHit;
  if (hit && hit.missionId === m.uid && hit.sentry) { w.alarmHit = null; raiseAlarm(w, m); return; }
  if (S.susp >= 1) raiseAlarm(w, m);
}

// The alarm (2.4): every sentry wakes on team E (ships hunt, structures open fire), the sentries' alarm entries
// fire, the alarm line is said. quiet (forceAlarm): only the current stage's own alarm line, if it has one.
export function raiseAlarm(w, m, quiet = false) {
  if (!m || m.alarm) return false;
  m.alarm = true;
  const S = stealthState(w, m);
  S.susp = 1; S.looking = false; S.alarmT = w.t;
  emit(w, { type: 'alarm' });
  emit(w, { type: 'suspicion', v: 1 });
  const sts = MISSIONS[m.tpl].stages;
  if (!quiet) {
    let k = m.stage;
    while (k > 0 && !(sts[k].say && sts[k].say.alarm)) k--;
    sayBeat(w, m, sts[k], 'alarm', null, 'They spotted us! Battle stations!', 'all', 'warn');
  } else sayBeat(w, m, sts[m.stage], 'alarm', null, null, 'all', 'warn');
  const cap = (MT.hunterSpeed - 0.05 * (m.ease || 0)) * playerVmax(w);
  for (const s of w.ships) {
    if (s.missionId !== m.uid || !s.sentry || !s.alive || s.yielded || s.team !== 'N') continue;
    s.team = 'E'; s.passive = false;
    if (!s.immovable && s.ai) { setMode(w, s, 'hunt'); s.hunter = true; s.vmax = Math.min(s.vmax, cap); }
  }
  for (const spec of S.alarmSpecs) goSub(w, m, spec, S.alarmSubs);
  return true;
}

// ---------------------------------------------------------------- upkeep (every active tick)

export function stealthTick(w, m, dt) {
  if (!m || !m.rt) return;
  missionUpkeep(w, m, dt);
}

// Once per sim tick: live points, cloud flags, carried and spilled pickups, mine hits, stealth.
export function missionUpkeep(w, m, dt) {
  const rt = m.rt;
  if (!rt || rt.upT === w.t || !MISSIONS[m.tpl]) return;
  rt.upT = w.t;
  refreshLive(w, m);
  weather(w, m);
  pickups(w, m, dt);
  mineWatch(w, m);
  bonks(w, m);
  stealthStep(w, m, dt);
  // D25: the lock accepts un-alarmed guards with a ring; the part request lasts while a disable stage waits on it
  const S = rt.stealth, look = w.lookable;
  if (look && (S || look.length)) {
    look.length = 0;
    if (S && !m.alarm) for (const id of S.sentryIds) { const s = w.byId.get(id); if (s && s.sentry && s.sentry.sensorR > 0) look.push(id); }
  }
  const st = stageOf(m), req = w.partRequest;
  if (req && req === rt.partReq && !(rt.state === 'active' && st && st.obj === 'disable' && rt.obj && rt.obj.part)) w.partRequest = null;
}

// Cloud zones (2.5): every ship inside gets inCloud (radar x MT.cloudRadar, lock capped at MT.cloudLock, AI aim
// error x 1.5, sentry rings x 0.6; the crew code, combat and the AI read the flag). A dark cloud's lit hole is
// clear. clearClouds() drops the flags when the mission's clouds are gone.
function weather(w, m) {
  const rt = m.rt;
  let any = false;
  for (let i = w.props.length - 1; i >= 0; i--) {
    const z = w.props[i];
    if (z.kind !== 'zone' || z.missionId !== m.uid) continue;
    if (z.dur > 0 && w.t - (z.born ?? w.t) >= z.dur) { w.props.splice(i, 1); continue; }
    any = true;
  }
  if (!any && !rt.cloudy) return;
  rt.cloudy = any;
  const p = w.player;
  for (const s of w.ships) {
    let inC = false;
    if (any) {
      for (const z of w.props) {
        if (z.kind !== 'zone' || z.missionId !== m.uid) continue;
        const d = Math.hypot(s.x - z.x, s.y - z.y);
        if (d < z.r && !(z.skin === 'dark' && z.litR > 0 && d < z.litR)) { inC = true; break; }
      }
    }
    if (inC || s.inCloud) {
      if (inC && !s.inCloud && s === p && rt.state === 'active') sayOnce(w, m, stageOf(m), 'cloud');
      s.inCloud = inC;
    }
  }
}

// A sparring partner that gives up says something cheerful (the stage's `bonk`, at most every 2 s).
function bonks(w, m) {
  const rt = m.rt;
  let seen = rt.bonked3;
  for (const s of w.ships) {
    if (!s.yielded || s.missionId !== m.uid || !s.spar) continue;
    if (!seen) seen = rt.bonked3 = new Set();
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    if (w.t - (rt.bonkT ?? -9) >= 2 && sayBeat(w, m, stageOf(m), 'bonk', null, null, 'all', 'quest', true)) rt.bonkT = w.t;
  }
}
export function clearClouds(w) {
  for (const s of w.ships) if (s.inCloud) s.inCloud = false;
}

// Pickups a thief carries ride along, drop where it dies and are gone for good when it gets away; spilled gold is
// scooped by flying over it and fades after its life (30 1.7).
function pickups(w, m, dt) {
  const p = w.player, rt = m.rt;
  for (let i = w.props.length - 1; i >= 0; i--) {
    const q = w.props[i];
    if (q.kind !== 'pickup' || q.missionId !== m.uid) continue;
    if (q.carriedBy != null) {
      const s = w.byId.get(q.carriedBy);
      if (s && s.alive && s.ai && s.ai.escaped) { // got away with it
        w.props.splice(i, 1);
        rt.lostPickups = (rt.lostPickups || 0) + 1;
        s.carry = null; s.team = 'N';
        setMode(w, s, 'leave');
        continue;
      }
      if (!s || !s.alive || s.gone) { q.carriedBy = null; q.vx = 0; q.vy = 0; } else { q.x = s.x; q.y = s.y; q.vx = s.vx; q.vy = s.vy; } // shot down: drop it here
      if (q.anchor) { anchorPos(w, q.anchor, A); q.ox = q.x - A.x; q.oy = q.y - A.y; }
      continue;
    }
    if (!hasTag(q, 'spill')) continue;
    if (q.life && w.t - (q.born ?? w.t) >= q.life) { w.props.splice(i, 1); continue; }
    if (!p || !p.alive || Math.hypot(p.x - q.x, p.y - q.y) >= p.radius + MT.pickupR) continue;
    w.props.splice(i, 1);
    const g = Math.round((q.value || 0) * (1 + 0.2 * ((m.level || 1) - 1)));
    m.gold = (m.gold || 0) + g;
    floatText(w, q.x, q.y, `+${g} gold in the bag`, 'gold');
    emit(w, { type: 'pickup', skin: q.skin, x: q.x, y: q.y });
  }
}

// { on: 'mine', tag }: a mission mine that blew with a tagged ship inside its blast (rt.mineHit holds the tags).
// Mission ships are kept as refs, so one the blast killed (already gone from w.ships) still counts.
function mineWatch(w, m) {
  const rt = m.rt;
  if ((rt.t || 0) < (rt.mwT || 0) && rt.mineHit) rt.mineHit.clear(); // a new activation
  rt.mwT = rt.t || 0;
  const seen = rt.mines3 || (rt.mines3 = new Map()), refs = rt.refs3 || (rt.refs3 = new Set());
  let any = false;
  for (const e of w.kegs) {
    if (!e.mine || e.missionId !== m.uid) continue;
    any = true;
    let q = seen.get(e.id);
    if (!q) seen.set(e.id, (q = { x: 0, y: 0, r: 0, t: 0 }));
    q.x = e.x; q.y = e.y; q.r = e.blast || MT.mineBlast; q.t = w.t;
  }
  if (!any && !seen.size) { if (refs.size) refs.clear(); return; }
  for (const s of w.ships) if (s.missionId === m.uid && s.alive && !s.isPlayer) refs.add(s);
  for (const [id, q] of seen) {
    if (q.t === w.t) continue;
    seen.delete(id);
    if (w.t - q.t > 0.05) continue; // cleared with its stage, not blown
    for (const s of refs) {
      if (Math.hypot(s.x - q.x, s.y - q.y) > q.r + s.radius) continue;
      const hit = rt.mineHit || (rt.mineHit = new Set());
      if (s.tag) hit.add(s.tag);
      if (s.tags) for (const t of s.tags) hit.add(t);
      if (s.hunter) hit.add('hunter');
    }
  }
  for (const s of refs) if (!s.alive || s.gone || s.missionId !== m.uid) refs.delete(s);
}

// ---------------------------------------------------------------- the table

export const COMPS = {};
for (const k of Object.keys(T)) COMPS[k] = { arm, tick, fire };
Object.freeze(COMPS);
