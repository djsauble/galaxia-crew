// The mission framework (30 1.2, 1.5, 1.9, 1.10, §5; 90 3.7, 3.9, 4.13): boards and offers, the live instance,
// the stage machine (pending -> active -> done | failed), carry and respawn, completion and the settlement call,
// failure and wipe-out rewinds with the rubber band, clean-up by mission id, the save helpers and the hooks the
// campaign calls. Objectives, complications and the hint body are objectives.js, complications.js and hint.js;
// placement, spawn specs and tokens are spawns.js.
//
// The seams with those files (90 4.13), per tick of a held mission:
//   refreshPoints + placeStructures (spawns.js), then stealthTick(w, m, dt) every tick in every state (the mission
//   upkeep and stealth of complications.js), then the stage machine:
//   activation: m.rt.lrng, m.rt.L (effective level), m.rt.Lf (the same with no ease: friendly convoys and wards),
//     m.rt.at, respawn and spawn lists through spawnSpecs, then
//     OBJECTIVES[obj].start(w, m, st, m.rt.obj), then m.rt.comps (one state per stage.comps entry) armed with
//     COMPS[type].arm and ticked once (so { on: 'start' } fires with the activation);
//   active: OBJECTIVES[obj].tick(w, m, st, m.rt.obj, dt) -> { prog, done, fail, popped }; then for each comp entry
//     COMPS[type].tick(w, m, c, cs, dt), the one reader of `when`, the level gates and `delay` (it fires the effect
//     once: cs.fired, firedT, n); BONUSES[kind].track while the bonus is open;
//   then the hint: buildHint(w, m, m.rt.hint) refills the one hint object in place (this file sets a floor of
//   scalar fields first); objectives.js keeps w.partRequest (the reused m.rt.partReq).
// Beats said here (stage.say; a war target reads say.<beat>War or the template's war.say first): pending (a stage
// becomes current), start, then the
// finale's boss greeting when the stage has bossHello, done (popped instead when m.keep.popped is set on a
// disable stage, or the objective reports popped), fail. A beat is a string, { role, text, tone } or a list said
// in order.
import { TAU, clamp, makeRng } from './util.js';
import { FACTIONS, WAR_FACTIONS, PLANETS } from './data.js';
import { TIERS, TIP } from './campdata.js';
import { HULLS, CLASS } from './hulldata.js';
import { MT, MISSIONS, FAIL_LINES, EASE_LINES, OBJ_TIPS, BOSS_HELLO, DONE_LINE } from './missiondata.js';
import { emit, say, removeShip, shipById } from './core.js';
import { spawnShip } from './enemies.js';
import { setMode } from './ai.js';
import { removeMissionMines } from './heavies.js';
import { removeMissionProps } from './props.js';
import { OBJECTIVES, BONUSES, deliverPlanet as deliverPlanetId } from './objectives.js';
import { COMPS, stealthTick, raiseAlarm } from './complications.js';
import { buildHint } from './hint.js';
import {
  resolveVars, missionAnchor, spawnSpecs, placeStructures, fillTokens, refreshPoints, resolveDyn, stageAt, followAnchor,
  firstTagged, textOf, beatOf, missionSquad, factionOf, byLevel,
} from './spawns.js';
import { missionLevel, tierOf, boardRules, settleMission, dropMission } from './campaign.js';
import * as camp from './campaign.js'; // optional re-exports (tipPaced, hubNode, talkNode), read at call time only

const PLANET_FACTION = Object.fromEntries(PLANETS.map((p) => [p.id, p.faction]));
const PLANET_NAME = Object.fromEntries(PLANETS.map((p) => [p.id, p.name]));
const planetById = (w, id) => { for (const p of w.planets) if (p.id === id) return p; return null; };
const num = (x, d) => (Number.isFinite(x) ? x : d);

// The hint verb per primitive (30 1.11).
export const VERB = Object.freeze({
  goto: 'GO', destroy: 'DESTROY', scan: 'SCAN', escort: 'ESCORT', defend: 'DEFEND', collect: 'COLLECT',
  deliver: 'DELIVER', disable: 'DISABLE', evade: 'EVADE', stealth: 'SNEAK', survive: 'SURVIVE',
});
// The tag each primitive is about by default (the respawn rule of 30 1.5).
const PRIM_TAG = { destroy: 'obj', escort: 'convoy', defend: 'ward', disable: 'mark' };
const BEAT_DONE = 1.5, BEAT_FAIL = 4, BUSY_SECS = 20;

const tplOf = (m) => (m && MISSIONS[m.tpl]) || null;

// ---------------------------------------------------------------- the runtime part (90 3.7)

function newHint() {
  return {
    title: '', stage: 1, stages: 1, state: 'pending', verb: 'GO', text: '',
    bonus: null, count: null, timer: null, prog: 0,
    point: null, radius: 250, hold: false, speedMax: null, hail: null, warpTo: null, noWarp: null,
    targets: [], objN: 0, marks: [], spare: [], look: [], part: null, holdFire: false, protect: [],
    avoid: [], power: [], focus: null, noise: null, susp: 0,
    advice: { helm: '', weapons: '', eng: '' }, markers: [], shine: [],
  };
}

function newRt(w, m) {
  const T = tplOf(m);
  return {
    state: 'pending', cold: true, t: 0, beatT: 0, lrng: null, stageObj: T ? T.stages[m.stage] : null, L: 0, Lf: 0,
    ids: new Set(), points: {}, lastSeen: {}, obj: {}, comps: [], timers: [], bonusT: {}, stealth: null,
    wave: { k: 0, of: 0, spawnedT: 0, clearedT: 0 }, recentT: -1e9, hint: newHint(),
    // framework extras: progress, the stage anchor ref, follower points (spawns.js), prop ids, the target-practice
    // junk, coaching keys waiting their turn, the stage last announced, the stages a tow replays without a word
    // (quietBelow: the crew already did them, missionOnRespawn), reused objects
    prog: 0, quietBelow: 0, at: T ? stageAt(T, m.stage) : 'giverPlanet', dyn: {}, follow: [], props: [], junk: [], tips: [], shown: -1,
    easeLine: false, failReason: null, hp: { x: 0, y: 0 }, hb: { text: '', gold: 0, state: 'open' }, partReq: { id: 0, part: null },
  };
}

const rtOf = (w, m) => m.rt || (m.rt = newRt(w, m));

// ---------------------------------------------------------------- levels (30 1.1)

// max(floor, min(level, hull cap) - ease); legend missions skip the cap. Floors: 1, story chapters 2, finales 3.
// ease: the notches to take off (default the mission's own; 0 gives the level its friendly convoys and wards keep).
export function effectiveLevel(w, m, ease = m && m.ease) {
  if (!m) return 1;
  const c = w && w.c, h = c && HULLS[c.hull];
  const cap = h ? CLASS.levelCap[h.cls - 1] : 8;
  const floor = num(m.easeFloor, m.finale ? 3 : m.story ? 2 : 1);
  const base = m.legend ? num(m.level, 8) : Math.min(num(m.level, 1), cap);
  return clamp(Math.max(floor, base - (ease | 0)) | 0, 1, 8);
}

// ---------------------------------------------------------------- boards (30 §5)

const tierIdx = (t) => TIERS.indexOf(t);
const minTierOk = (T, tier) => tierIdx(tier) >= tierIdx(T.minTier || 'WARY');
const giversOk = (T, f) => !T.givers || (T.givers === 'war' ? WAR_FACTIONS.includes(f) : T.givers.includes(f));
const mainOf = (T) => T.main || (T.stages && T.stages[0] && T.stages[0].obj) || null;
const weightOf = (T) => num(T.weight, 2);
const heatOf = (T) => T.heat || 1;

// Which pool a slot draws from: 'local' (the planet's signature), 'faction', 'flavour' (either), 'common'.
function poolOk(T, slot, pl) {
  if (slot === 'local') return T.pool === 'planet' && T.planet === pl.id;
  if (slot === 'faction') return T.pool === 'faction' && T.faction === pl.faction;
  if (slot === 'flavour') return (T.pool === 'faction' && T.faction === pl.faction) || (T.pool === 'planet' && T.planet === pl.id);
  return T.pool === 'common' && giversOk(T, pl.faction);
}

// The faction a template's target keyword names for this giver (30 1.4), or null when it cannot be offered.
// 'dest' is settled after the vars.
function resolveTarget(w, c, T, giver) {
  let kw = T.target || 'none';
  const ally = c.ally;
  if (kw === 'pirates' && (giver === 'pirates' || ally === 'pirates')) kw = 'foe';
  if (kw === 'pirates' || kw === 'none' || kw === 'dest') return kw;
  if (kw === 'enemy') return c.story && c.story.enemy && c.story.enemy !== ally ? c.story.enemy : null;
  if (kw === 'foe') {
    const cands = WAR_FACTIONS.filter((f) => f !== giver && f !== ally);
    if (!cands.length) return null;
    if (cands.length === 1) return cands[0];
    const enemy = c.story && c.story.enemy;
    if (ally && enemy && cands.includes(enemy)) return w.rng.chance(0.7) ? enemy : w.rng.pick(cands.filter((f) => f !== enemy));
    const sorted = cands.slice().sort((a, b) => (c.rep[a] ?? 0) - (c.rep[b] ?? 0));
    return w.rng.chance(0.6) ? sorted[0] : w.rng.pick(sorted.slice(1));
  }
  return FACTIONS[kw] && kw !== ally ? kw : null;
}

const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

// The warnings worth printing on a card (30 5.6).
function stagePills(st, L) {
  const out = [];
  const comps = st.comps || [];
  if (comps.some((x) => x.type === 'ambush' || x.type === 'thieves')) out.push('AMBUSH LIKELY');
  if (comps.some((x) => x.type === 'reinforce') || (st.obj === 'defend' && st.p && st.p.waves)) out.push('REINFORCEMENTS');
  let secs = 0;
  for (const x of comps) {
    const s = num(byLevel(x.secs, L), 0);
    if (x.type === 'timer' && (x.kind === 'pressure' || x.kind === 'hard') && s > 0) secs = secs ? Math.min(secs, s) : s;
  }
  const ps = st.p ? num(byLevel(st.p.secs, L), 0) : 0;
  if (!secs && (st.obj === 'survive' || st.obj === 'defend') && ps > 0) secs = ps;
  if (secs) out.push(`TIMER ${mmss(secs)}`);
  return out;
}

// A template resolved for one planet at one level: target, vars, gold, text and the plan (30 5.6). null when it
// cannot be offered here (no target that is not the ally, no planet for a var).
function makeOffer(w, pl, T, level, legend = false) {
  const c = w.c, giver = pl.faction;
  let target = resolveTarget(w, c, T, giver);
  if (target === null) return null;
  const ctx = { giver, target: target === 'dest' ? null : target, enemy: c.story && c.story.enemy, ally: c.ally, c, noAlly: T.target === 'dest' };
  const vars = resolveVars(w, T, pl, w.rng, ctx);
  if (!vars) return null;
  if (target === 'dest') target = PLANET_FACTION[vars.dest] || null;
  if (!target || (target !== 'none' && target === c.ally)) return null;
  const story = T.story || 0, mul = 1 + 0.2 * (level - 1), lg = legend ? 1.5 : 1;
  const o = {
    uid: 0, tpl: T.id, seed: 1 + Math.floor(w.rng() * 2147483646), title: '', brief: '',
    tag: legend ? 'legend' : story === 3 ? 'final' : story ? 'story' : T.pool === 'planet' ? 'signature' : T.pool === 'faction' ? 'faction' : 'odd',
    pool: T.pool, level, heat: heatOf(T), shine: (T.shine || []).slice(), main: mainOf(T),
    giver, giverPlanet: pl.id, target, vars,
    gold: Math.round((T.gold || 0) * mul * lg), bonusGold: T.bonus ? Math.round((T.bonusGold || 0) * mul * lg) : 0, bonusText: null,
    plan: [], pills: [], story, legend, locked: false, lockText: null,
    levelMin: T.levelMin ?? null, easeFloor: T.easeFloor ?? null, finale: !!T.finale,
  };
  o.title = fillTokens(textOf(T, 'title', o) || T.id, o);
  if (legend) o.title = `LEGEND: ${o.title}`;
  o.brief = fillTokens((w.fp && T.brief3) || textOf(T, 'brief', o) || '', o); // brief3 and a stage's in3: 3D mode's words
  if (T.bonus) o.bonusText = fillTokens(T.bonus.text || '', o);
  const all = new Set();
  for (const st of T.stages) {
    const pills = stagePills(st, level);
    for (const p of pills) all.add(p);
    o.plan.push({ obj: st.obj, text: fillTokens((w.fp && st.in3 && st.in3.hud) || st.hud || '', o), pills });
  }
  o.pills = [...all];
  return o;
}

function weightedOffer(w, pl, cands, L) {
  const list = cands.slice();
  while (list.length) {
    let sum = 0;
    for (const T of list) sum += weightOf(T);
    let r = w.rng() * sum, k = 0;
    for (; k < list.length - 1; k++) { r -= weightOf(list[k]); if (r < 0) break; }
    const o = makeOffer(w, pl, list[k], L);
    if (o) return o;
    list.splice(k, 1);
  }
  return null;
}

// One weighted draw for a slot with the relaxations of 30 5.2 (the main clause, then the log oldest first, then
// the common pool). Slot 1 offers the signature only when it is eligible as it stands (no relaxation), else it is
// a faction draw (5.3). prefer: an extra test tried first (the heat rules of 5.4). null when nothing fits.
function drawSlot(w, pl, ctx, slot, board, prefer = null) {
  const c = w.c, mlog = (c.missionBag && c.missionBag.mlog) || [];
  const onBoard = new Set(), mains = new Set();
  for (const o of board) if (o && !o.locked) { onBoard.add(o.tpl); mains.add(o.main); }
  const slots = slot === 'common' ? ['common'] : slot === 'local' ? ['local', 'faction', 'common'] : [slot, 'common'];
  for (const s of slots) {
    for (let relax = 0; relax <= (s === 'local' ? 0 : mlog.length + 1); relax++) {
      const allowLog = new Set(relax >= 2 ? mlog.slice(0, relax - 1) : []);
      const cands = [];
      for (const id in MISSIONS) {
        const T = MISSIONS[id];
        if (T.pool === 'story' || weightOf(T) <= 0 || onBoard.has(id) || !poolOk(T, s, pl)) continue;
        if (!T.lv || ctx.L < T.lv[0] || ctx.L > T.lv[1] || !minTierOk(T, ctx.tier)) continue;
        if (ctx.enemyPlanet && T.target !== 'pirates') continue;
        if (mlog.includes(id) && !allowLog.has(id)) continue;
        if (relax === 0 && mains.has(mainOf(T))) continue;
        cands.push(T);
      }
      const pref = prefer ? cands.filter(prefer) : null;
      const o = (pref && pref.length && weightedOffer(w, pl, pref, ctx.L)) || (!prefer || !pref.length ? weightedOffer(w, pl, cands, ctx.L) : null);
      if (o) return o;
    }
  }
  return null;
}

// The heat rules of 30 5.4 over the drawn slots: a test the redraw should pass, or null when the board is fine.
function heatFix(board, from, ctx) {
  const drawn = board.slice(from).filter(Boolean);
  const count = (k) => drawn.filter((o) => o.heat === k).length;
  if (count(3) > 1 || (ctx.first && count(3) > 0)) return (T) => heatOf(T) < 3;
  if (ctx.L <= 2 && !count(1)) return (T) => heatOf(T) === 1;
  if (ctx.L >= 3 && !drawn.some((o) => o.heat >= 2)) return (T) => heatOf(T) >= 2 && (count(3) === 0 || heatOf(T) < 3);
  if (ctx.L >= 5 && count(1) > 1) return (T) => heatOf(T) >= 2 && (count(3) === 0 || heatOf(T) < 3);
  return null;
}

function storyOffer(w, pl, chapter, L) {
  const c = w.c;
  let T = null;
  for (const id in MISSIONS) { const t = MISSIONS[id]; if (t.pool === 'story' && t.faction === c.ally && t.story === chapter) { T = t; break; } }
  if (!T) return null;
  if (c.story && !c.story.rs) storyInit(w);
  return makeOffer(w, pl, T, clamp(Math.max(L, T.levelMin ?? (chapter === 1 ? 4 : 5)), 1, 8));
}

function lockedRow(c, rules) {
  const n = (c.story ? c.story.chapter | 0 : 0) + 1, k = rules.storyNeed;
  return {
    uid: 0, tpl: null, seed: 0, title: `Chapter ${n}`, brief: '', tag: n === 3 ? 'final' : 'story', pool: 'story', level: 0, heat: 3,
    shine: [], main: null, giver: c.ally, giverPlanet: null, target: c.story ? c.story.enemy : null, vars: {}, gold: 0, bonusGold: 0,
    bonusText: null, plan: [], pills: [], story: n, legend: false, locked: true, lockText: `Chapter ${n}: finish ${k} more mission(s) first.`,
  };
}

function legendOffer(w, pl, tier, board) {
  const onBoard = new Set(board.map((o) => o.tpl));
  const cands = [];
  for (const id in MISSIONS) {
    const T = MISSIONS[id];
    if (T.pool === 'story' || weightOf(T) <= 0 || onBoard.has(id) || !minTierOk(T, tier)) continue;
    if (poolOk(T, 'flavour', pl) || poolOk(T, 'common', pl)) cands.push(T);
  }
  while (cands.length) {
    const T = cands.splice(Math.floor(w.rng() * cands.length), 1)[0];
    const o = makeOffer(w, pl, T, 8, true);
    if (o) return o;
  }
  return null;
}

function signatureOf(pl) {
  for (const id in MISSIONS) { const T = MISSIONS[id]; if (T.pool === 'planet' && T.planet === pl.id && weightOf(T) > 0) return T; }
  return null;
}

function buildBoard(w, pl) {
  const c = w.c, f = pl.faction, tier = tierOf(c, f);
  if (tier === 'HOSTILE') return [];
  const L = missionLevel(c), rules = boardRules(c, pl);
  const enemyPlanet = !!c.ally && !c.won && !!c.story && c.story.enemy === f;
  const ctx = { L, tier, enemyPlanet, first: (c.missionsDone | 0) === 0 };
  const board = [];
  if (rules.story === 'ready') { const o = storyOffer(w, pl, (c.story.chapter | 0) + 1, L); if (o) board.push(o); } else if (rules.story === 'locked') board.push(lockedRow(c, rules));
  const from = board.length;
  const two = tier === 'WARY' || enemyPlanet;
  const slots = two ? ['common', 'common'] : ['local', 'faction', c.ally === f && w.rng.chance(0.5) ? 'flavour' : 'common'];
  if (slots[0] === 'local') {
    // the signature while it has never been completed, else half the time; otherwise a faction draw
    const sig = signatureOf(pl), done = sig && c.missionBag && c.missionBag.mdone && c.missionBag.mdone[sig.id];
    if (!sig || (done && !w.rng.chance(0.5))) slots[0] = 'faction';
  }
  for (const s of slots) board.push(drawSlot(w, pl, ctx, s, board));
  // a brand new crew always gets the gentle delivery in the last slot (30 5.4)
  const last = board.length - 1;
  if (ctx.first && MISSIONS.c_delivery && !board.slice(from).some((o) => o && o.tpl === 'c_delivery')) {
    const o = makeOffer(w, pl, MISSIONS.c_delivery, L);
    if (o) board[last] = o;
  }
  // the heat rules: redraw the last slot, then the one before, up to 8 times each (never the guaranteed delivery)
  for (let k = 0; k < 16; k++) {
    const want = heatFix(board, from, ctx);
    if (!want) break;
    let idx = k < 8 ? last : last - 1;
    if (ctx.first && board[idx] && board[idx].tpl === 'c_delivery') idx--;
    if (idx < from) break;
    const others = board.filter((_, j) => j !== idx);
    const slot = two ? 'common' : idx - from === 0 ? (slots[0] === 'local' ? 'local' : 'faction') : idx - from === 1 ? 'faction' : slots[2];
    const o = drawSlot(w, pl, ctx, slot, others, want);
    if (o && want(MISSIONS[o.tpl])) board[idx] = o;
  }
  const out = board.filter(Boolean);
  if (rules.legend) { const o = legendOffer(w, pl, tier, out); if (o) out.push(o); }
  for (const o of out) if (!o.locked) o.uid = c.mid++;
  return out;
}

// The board for a planet, cached in c.offers until the campaign clears the cache (30 §5, 40 5.4). planet: an id, the
// world's planet, or a static PLANETS row (a menu opened through hubNode without a hail): always read as the live one.
export function offersFor(w, planet) {
  const c = w && w.c;
  const pl = w && planet ? planetById(w, typeof planet === 'string' ? planet : planet.id) : null;
  if (!c || !pl) return [];
  if (!c.offers) c.offers = {};
  return c.offers[pl.id] || (c.offers[pl.id] = buildBoard(w, pl));
}

// ---------------------------------------------------------------- accept and abandon

const OFFER_KEYS = ['uid', 'tpl', 'seed', 'title', 'brief', 'tag', 'heat', 'shine', 'plan', 'pills', 'bonusText', 'story', 'legend',
  'giver', 'giverPlanet', 'target', 'level', 'levelMin', 'easeFloor', 'finale', 'gold', 'bonusGold', 'vars'];

// Copies the offer into c.mission (30 1.10, 5.6), logs the template, removes the offer from its board, says the
// first objective, and on a crew's very first mission lays out the target practice (1.13). → the instance | null.
export function acceptMission(w, offer) {
  const c = w && w.c;
  if (!c || !offer || offer.locked || c.mission) return null;
  const T = MISSIONS[offer.tpl];
  if (!T || !T.stages || !T.stages.length) return null;
  const m = { v: 1 };
  for (const k of OFFER_KEYS) m[k] = offer[k] === undefined ? null : JSON.parse(JSON.stringify(offer[k]));
  Object.assign(m, {
    scouted: false, ease: 0, fails: 0, time: 0, bonus: 'open', stage: 0, cp: 0, keep: {}, alarm: false,
    story: offer.story || 0, legend: !!offer.legend, finale: !!(offer.finale || T.finale),
    levelMin: offer.levelMin ?? T.levelMin ?? null, easeFloor: offer.easeFloor ?? T.easeFloor ?? null,
  });
  if (!Number.isFinite(m.uid) || m.uid <= 0) m.uid = c.mid++;
  m.rt = newRt(w, m);
  c.mission = m;
  const bag = c.missionBag || (c.missionBag = { mlog: [], mdone: {} });
  if (!Array.isArray(bag.mlog)) bag.mlog = [];
  bag.mlog.push(m.tpl);
  while (bag.mlog.length > 4) bag.mlog.shift();
  const list = c.offers && c.offers[m.giverPlanet];
  if (list) { const i = list.findIndex((o) => o === offer || (o.uid === offer.uid && o.tpl === offer.tpl)); if (i >= 0) list.splice(i, 1); }
  const first = m.plan && m.plan[0] && m.plan[0].text ? m.plan[0].text : fillTokens(T.stages[0].hud || '', m);
  say(w, `New mission: ${first}`, 'quest');
  if ((c.missionsDone | 0) === 0) targetPractice(w, m);
  refreshHint(w, m, T);
  return m;
}

// Every mission entity leaves (ships at once, props and mines quietly), then the campaign drops it (30 1.9).
export function abandonMission(w) {
  const c = w && w.c, m = c && c.mission;
  if (!m) return;
  removeAll(w, m);
  clearAid(w);
  dropMission(w, m);
  if (c.mission === m) c.mission = null;
}

// ---------------------------------------------------------------- target practice (30 1.13)

// MT.junkN dented pirate scouts MT.junkDist ahead of the parked ship, 140 apart across its heading, anchored to the
// giver planet: harmless (no threat anywhere), passive, no bounty, stage -1 (stage changes leave them alone).
function targetPractice(w, m) {
  const p = w.player, pl = planetById(w, m.giverPlanet);
  if (!p || !pl) return;
  const ca = Math.cos(p.a), sa = Math.sin(p.a), n = MT.junkN;
  for (let i = 0; i < n; i++) {
    const lat = (i - (n - 1) / 2) * 140;
    const x = p.x + ca * MT.junkDist - sa * lat, y = p.y + sa * MT.junkDist + ca * lat;
    const home = followAnchor(w, m, { a: pl.id, ox: 0, oy: 0 }, x - pl.x, y - pl.y);
    const s = spawnShip(w, 'scout', 'pirates', 'E', x, y, 1, {
      missionId: m.uid, stage: -1, group: `${m.uid}:junk`, tag: 'junk', name: 'SPACE JUNK', skin: 'junk', hull: MT.junkHull,
      passive: true, noBounty: true, harmless: true, mode: 'drone', home, homeR: 60, a: p.a + (i * TAU) / n,
    });
    m.rt.junk.push({ id: s.id, t: 0 });
  }
}

// Gone MT.junkLife seconds after it appears, or when the crew is 2500 away.
function junkTick(w, m, dt) {
  const list = m.rt.junk, p = w.player;
  for (let i = list.length - 1; i >= 0; i--) {
    const j = list[i], s = shipById(w, j.id);
    if (!s || !s.alive || s.gone) { list.splice(i, 1); continue; }
    j.t += dt;
    if (j.t > MT.junkLife || (p && (s.x - p.x) ** 2 + (s.y - p.y) ** 2 > 2500 * 2500)) { s.gone = true; list.splice(i, 1); }
  }
}

// ---------------------------------------------------------------- clean-up by id (30 1.9)

// Removes every entity of the mission at once: ships, props, mines (mines without a blast).
function removeAll(w, m) {
  const ships = w.ships;
  for (let i = ships.length - 1; i >= 0; i--) {
    const s = ships[i];
    if (s.missionId !== m.uid) continue;
    s.gone = true;
    removeShip(w, s);
  }
  removeMissionProps(w, m.uid);
  removeMissionMines(w, m.uid);
  for (const s of w.ships) if (s.inCloud) s.inCloud = false; // the mission's clouds went with its props
  if (m.rt) { m.rt.ids.clear(); m.rt.props.length = 0; m.rt.junk.length = 0; }
}

// A finished stage (30 1.5): ships that can fly leave (hostiles turn neutral), structures and ships that cannot
// fly go at once, props and mines go quietly. The target-practice junk (stage -1) is left alone.
function clearStage(w, m) {
  const ships = w.ships;
  for (let i = ships.length - 1; i >= 0; i--) {
    const s = ships[i];
    if (s.missionId !== m.uid || s.stage === -1 || !s.alive) continue;
    if (s.immovable || s.disabled || s.asleep || !s.ai) { s.gone = true; removeShip(w, s); continue; }
    if (s.team === 'E') s.team = 'N';
    setMode(w, s, 'leave');
    s.missionId = null; s.stage = null;
    if (m.rt) m.rt.ids.delete(s.id);
  }
  removeMissionProps(w, m.uid);
  removeMissionMines(w, m.uid);
  for (const s of w.ships) if (s.inCloud) s.inCloud = false;
  if (m.rt) m.rt.props.length = 0;
}

// Carried entities take the next stage's index (30 1.5).
function relabel(w, m, idx) {
  for (const s of w.ships) if (s.missionId === m.uid && s.stage !== -1) s.stage = idx;
  for (const p of w.props) if (p.missionId === m.uid) p.stage = idx;
  for (const e of w.kegs) if (e.mine && e.missionId === m.uid) e.stage = idx;
}

function clearAid(w) {
  if (w.lookable) w.lookable.length = 0;
  w.partRequest = null;
}

// ---------------------------------------------------------------- lines and coaching

const PART_LABEL = { engine: 'ENGINE', weapons: 'WEAPONS', guns: 'WEAPONS', heavy: 'WEAPONS', helm: 'HELM', reactor: 'REACTOR' };

// Show-time tokens for a stage's lines (30 1.3).
function liveTokens(w, m, st) {
  const p = (st && st.p) || {}, out = {};
  const ward = firstTagged(w, m, p.tag && (st.obj === 'defend' || st.obj === 'escort') ? p.tag : 'ward') || firstTagged(w, m, 'convoy');
  if (ward && ward.name) out.ward = ward.name;
  const h = m.rt && m.rt.hint;
  const part = (h && h.part) || (p.parts && p.parts[0]);
  if (part) out.PART = PART_LABEL[part] || String(part).toUpperCase();
  if (st && st.obj === 'scan') { out.SYS = String(p.sys || 'radar').toUpperCase(); out.min = String(p.min ?? 2); }
  return out;
}

// Says a beat: a string, { role, text, tone }, or a list said in order. → true if anything was said.
function sayValue(w, m, st, v, tone, role) {
  if (v == null || v === '') return false;
  if (Array.isArray(v)) { let any = false; for (const x of v) any = sayValue(w, m, st, x, tone, role) || any; return any; }
  const text = typeof v === 'string' ? v : v.text;
  if (!text) return false;
  say(w, fillTokens(text, m, liveTokens(w, m, st)), (typeof v === 'object' && v.tone) || tone, (typeof v === 'object' && v.role) || role);
  return true;
}
const sayBeat = (w, m, T, st, beat, tone = 'quest', role = 'all') => sayValue(w, m, st, beatOf(T, st, beat, m), tone, role);

function coachKeys(st) {
  const p = st.p || {}, o = st.obj;
  if (o === 'goto') return p.gates ? ['obj:gates'] : [];
  if (o === 'deliver') return (p.how || 'hail') === 'hail' ? ['obj:deliver'] : [];
  if (o === 'stealth') return ['obj:stealth', 'obj:stealth:w'];
  if (o === 'scan' && p.sys && p.sys !== 'radar') return []; // the RADAR tip would mislead a lamp or a bonfire
  return OBJ_TIPS[`obj:${o}`] ? [`obj:${o}`] : [];
}

// D10: the campaign's paced tip (tips.js, re-exported by campaign.js), with a local stand-in that follows the same
// rules (never while another tip is fresh, a dialog is open or the ship is wrecked).
function pacedTip(w, key, role, text) {
  if (typeof camp.tipPaced === 'function') return camp.tipPaced(w, key, role, text);
  const c = w.c;
  if (!c || !c.tips || c.tips[key] || w.tipT > 0 || w.dialog || !w.player || !w.player.alive) return false;
  c.tips[key] = Math.max(1, Math.floor(c.time));
  emit(w, { type: 'tip', key, role, text });
  w.tipLive = { key, t: TIP.live };
  w.tipT = TIP.gap;
  return true;
}

// The first coaching line of a stage kind waits its turn in the one tip queue (30 1.6).
function tipsTick(w, m) {
  const keys = m.rt.tips, c = w.c;
  while (keys.length && c.tips && c.tips[keys[0]]) keys.shift();
  if (!keys.length) return;
  const t = OBJ_TIPS[keys[0]];
  if (!t || pacedTip(w, keys[0], t.role, t.text)) keys.shift();
}

// ---------------------------------------------------------------- the stage machine (30 1.5)

const AP = { x: 0, y: 0, vx: 0, vy: 0 };

function inside(w, m, T) {
  const st = T.stages[m.stage], p = w.player;
  if (!p || !p.alive) return false;
  const R = st.arriveR ?? MT.arriveR;
  if (R <= 0) return true;
  missionAnchor(w, m, m.rt.at, AP);
  return (p.x - AP.x) ** 2 + (p.y - AP.y) ** 2 <= R * R;
}

const firstTagOf = (sp) => { const t = sp && sp.tag; return Array.isArray(t) ? t[0] : t ?? null; };

// The tag the stage's primitive is about (for the warm respawn check), or null.
function primTag(st) {
  const p = st.p || {};
  if (PRIM_TAG[st.obj]) return p.tag || PRIM_TAG[st.obj];
  if (st.obj === 'scan' && p.tag) return p.tag;
  const to = st.obj === 'stealth' ? p.to ?? st.at : null;
  if (typeof to === 'string' && to.charCodeAt(0) === 64) return to.slice(1);
  return null;
}

// A stage becomes the current one: the missionStage event (HUD banner, model prewarm) and the pending beat.
function announce(w, m, T) {
  const rt = m.rt;
  if (rt.shown === m.stage) return;
  rt.shown = m.stage;
  if (m.stage < rt.quietBelow) return; // a stage done before the tow: no banner, no line (it is done again at once)
  const st = T.stages[m.stage];
  emit(w, { type: 'missionStage', idx: m.stage, id: st.id, verb: VERB[st.obj] || 'GO' });
  sayBeat(w, m, T, st, 'pending');
}

function activate(w, m, T) {
  const rt = m.rt, i = m.stage, st = T.stages[i];
  const cold = rt.cold;
  rt.stageObj = st; rt.at = stageAt(T, i);
  rt.lrng = makeRng(((m.seed | 0) * 31 + i) >>> 0 || 1);
  rt.L = effectiveLevel(w, m); rt.Lf = effectiveLevel(w, m, 0);
  if (cold) { m.alarm = false; rt.stealth = null; rt.lastSeen = {}; rt.dyn = {}; }
  resolveDyn(w, m);
  const idBefore = w.nextId;
  // the cold-start cast: on a cold start, or when the tagged thing the primitive is about died in the beat
  const tag = primTag(st);
  if (st.respawn && st.respawn.length && (cold || (tag && !firstTagged(w, m, tag)))) {
    for (const sp of st.respawn) { const t = firstTagOf(sp); if (t == null || !firstTagged(w, m, t)) spawnSpecs(w, m, [sp], i, rt.lrng); }
  }
  spawnSpecs(w, m, st.spawn, i, rt.lrng);
  rt.obj = {}; rt.timers.length = 0; rt.prog = 0; rt.t = 0;
  rt.wave.k = 0; rt.wave.of = 0; rt.wave.spawnedT = 0; rt.wave.clearedT = 0;
  rt.state = 'active'; rt.cold = false; rt.recentT = w.t; rt.failReason = null;
  const O = OBJECTIVES[st.obj];
  if (O && O.start) O.start(w, m, st, rt.obj);
  const comps = st.comps || [];
  rt.comps = comps.map(() => ({ fired: false, firedT: 0, n: 0, seen: 0, nextT: 0, warnT: 0, state: null }));
  for (let k = 0; k < comps.length; k++) { const C = COMPS[comps[k].type]; if (C && C.arm) C.arm(w, m, comps[k], rt.comps[k]); }
  if (i >= rt.quietBelow) sayBeat(w, m, T, st, 'start');
  if (st.bossHello && BOSS_HELLO[m.target]) say(w, fillTokens(BOSS_HELLO[m.target], m), 'quest');
  if (rt.easeLine) { rt.easeLine = false; say(w, EASE_LINES[Math.floor(rt.lrng() * EASE_LINES.length)] || EASE_LINES[0], 'quest'); }
  compsTick(w, m, st, 0); // { on: 'start' } fires with the activation
  let hostile = false;
  for (const s of w.ships) if (s.id >= idBefore && s.missionId === m.uid && s.team === 'E' && !s.harmless && s.alive) { hostile = true; break; }
  if (hostile) emit(w, { type: 'ui', name: 'alarm' });
  for (const k of coachKeys(st)) if (!(w.c.tips && w.c.tips[k]) && !rt.tips.includes(k)) rt.tips.push(k);
}

// Each entry's state machine is complications.js's: COMPS[type].tick reads `when` (30 1.7 and the templates' extra
// kinds), the level gates and `delay`, fires the effect once and runs what it keeps doing. The framework drives
// it every active tick (and once at activation, so { on: 'start' } fires with it) and stops when the stage ends.
function compsTick(w, m, st, dt) {
  const comps = st.comps || [], rt = m.rt;
  for (let k = 0; k < comps.length; k++) {
    const cs = rt.comps[k], C = COMPS[comps[k].type];
    if (!cs || !C) continue;
    C.tick(w, m, comps[k], cs, dt);
    if (w.c.mission !== m || rt.state !== 'active') return;
  }
}

function activeTick(w, m, T, dt) {
  const rt = m.rt, st = rt.stageObj, O = OBJECTIVES[st.obj];
  m.time += dt; rt.t += dt;
  const idBefore = w.nextId;
  const r = O && O.tick ? O.tick(w, m, st, rt.obj, dt) : null;
  if (r && Number.isFinite(r.prog)) rt.prog = clamp(r.prog, 0, 1);
  if (w.c.mission !== m || rt.state !== 'active') return;
  compsTick(w, m, st, dt);
  if (w.c.mission !== m || rt.state !== 'active') return;
  const b = T.bonus;
  if (b && m.bonus === 'open') { const B = BONUSES[b.kind]; if (B && B.track) B.track(w, m, b, rt.bonusT, dt); }
  if (w.c.mission !== m || rt.state !== 'active') return;
  if (r && r.fail) { failStage(w, m, T, r.fail); return; }
  if (r && r.done) {
    // a wave that arrived this tick holds a destroy or defend stage open for one more look (30 1.6)
    if ((st.obj === 'destroy' || st.obj === 'defend') && w.nextId > idBefore) {
      for (const s of w.ships) if (s.id >= idBefore && s.missionId === m.uid && s.alive && s.team === 'E') return;
    }
    stageDone(w, m, T, false, !!r.popped);
  }
}

// The objective was met (30 1.5 done). quiet: the done line is shown elsewhere (a hail delivery's dialog).
function stageDone(w, m, T, quiet = false, popped = false) {
  const rt = m.rt, i = m.stage, st = T.stages[i], next = T.stages[i + 1];
  if (!quiet && i >= rt.quietBelow) {
    const pop = (popped || (st.obj === 'disable' && m.keep && m.keep.popped)) && beatOf(T, st, 'popped', m) != null;
    sayBeat(w, m, T, st, pop ? 'popped' : 'done');
  }
  rt.state = 'done'; rt.recentT = w.t; rt.beatT = BEAT_DONE; rt.prog = 1;
  if (!next) { completeMission(w, m, T); return; }
  if (next.carry) relabel(w, m, i + 1); else clearStage(w, m);
  if (next.checkpoint) { m.cp = i + 1; emit(w, { type: 'save' }); }
}

function nextStage(w, m, T) {
  const rt = m.rt;
  m.stage++;
  rt.stageObj = T.stages[m.stage]; rt.at = stageAt(T, m.stage);
  rt.state = 'pending'; rt.cold = false; rt.prog = 0; rt.t = 0; rt.obj = {}; rt.comps = []; rt.timers.length = 0;
  announce(w, m, T);
  if (inside(w, m, T)) activate(w, m, T);
}

function loseBonus(w, m, T) {
  if (m.bonus !== 'open') return;
  m.bonus = 'lost';
  if (T.bonus) emit(w, { type: 'bonus', won: false, text: m.bonusText, gold: m.bonusGold });
}

const hardTimer = (st) => !!(st && st.comps && st.comps.some((x) => x.type === 'timer' && x.kind === 'hard'));

// The objective failed (30 1.9): a line, one notch easier, the bonus lost; after 4 s everything goes and the stage
// waits, cold, for the crew to come back.
function failStage(w, m, T, reason) {
  const rt = m.rt, st = rt.stageObj;
  if (!sayBeat(w, m, T, st, 'fail', 'warn')) say(w, FAIL_LINES[reason] || FAIL_LINES.late, 'warn');
  m.fails++; m.ease = Math.min(3, (m.ease | 0) + 1);
  loseBonus(w, m, T);
  if (hardTimer(st) && m.keep) delete m.keep[st.id]; // a late run starts again at ring one
  emit(w, { type: 'missionFail', reason });
  rt.state = 'failed'; rt.beatT = BEAT_FAIL; rt.recentT = w.t; rt.failReason = reason;
}

function rewindFailed(w, m, T) {
  const rt = m.rt;
  removeAll(w, m);
  rt.state = 'pending'; rt.cold = true; rt.easeLine = true; rt.prog = 0; rt.t = 0; rt.obj = {}; rt.comps = []; rt.timers.length = 0;
  rt.follow.length = 0; rt.points = {};
  if (rt.live) rt.live.length = 0;
  if (inside(w, m, T)) activate(w, m, T);
}

// Complete (30 1.9): decide the bonus, clear the world as for a finished stage, then settle exactly once.
function completeMission(w, m, T) {
  const rt = m.rt;
  if (m.bonus === 'open') {
    const b = T.bonus, B = b && BONUSES[b.kind];
    const won = !!(B && B.won && B.won(w, m, b, rt.bonusT));
    m.bonus = won ? 'won' : 'lost';
    if (b) {
      emit(w, { type: 'bonus', won, text: m.bonusText, gold: m.bonusGold });
      if (won) say(w, `BONUS! +${m.bonusGold} gold: ${m.bonusText}`, 'good');
    }
  }
  clearStage(w, m);
  // target practice nobody finished goes with the mission (junkTick stops with it)
  for (const j of rt.junk) { const s = shipById(w, j.id); if (s && s.stage === -1) s.gone = true; }
  rt.junk.length = 0;
  rt.state = 'done';
  clearAid(w);
  settleMission(w, m, { bonus: m.bonus === 'won' });
  if (w.c.mission === m) w.c.mission = null;
}

// One tick of the held mission, from updateCampaign (90 4.3).
export function updateMission(w, dt) {
  const c = w.c, m = c && c.mission;
  if (!m) { clearAid(w); w.alarmHit = null; return; }
  const T = tplOf(m);
  if (!T) { w.alarmHit = null; return; }
  const rt = rtOf(w, m);
  refreshPoints(w, m);
  placeStructures(w, m);
  junkTick(w, m, dt);
  stealthTick(w, m, dt);
  announce(w, m, T);
  switch (rt.state) {
    case 'pending': if (inside(w, m, T)) activate(w, m, T); break;
    case 'active': activeTick(w, m, T, dt); break;
    case 'done': if ((rt.beatT -= dt) <= 0) nextStage(w, m, T); break;
    case 'failed': if ((rt.beatT -= dt) <= 0) rewindFailed(w, m, T); break;
    default: rt.state = 'pending';
  }
  // a player hit on a sentry (damageShip records it): read and cleared every tick (30 2.4)
  const hit = w.alarmHit;
  w.alarmHit = null;
  if (c.mission !== m) { clearAid(w); return; }
  if (hit && hit.sentry && hit.missionId === m.uid && !m.alarm) raiseAlarm(w, m);
  if (rt.state === 'active') tipsTick(w, m);
  refreshHint(w, m, T);
}

// ---------------------------------------------------------------- the hint (30 1.11)

// The planet a hail delivery stage is handed in at (objectives.js owns the rule), or null for any other stage.
function deliverPlanet(w, m, st) {
  if (!st || st.obj !== 'deliver' || ((st.p && st.p.how) || 'hail') !== 'hail') return null;
  return planetById(w, deliverPlanetId(w, m, st));
}

// The one hint object (30 1.11): a few framework fields as a floor (scalars only: hint.js swaps some lists for
// frozen tables), then hint.js refills all of it in place. objectives.js keeps w.partRequest (m.rt.partReq).
function refreshHint(w, m, T) {
  const rt = m.rt, h = rt.hint, i = Math.min(m.stage, T.stages.length - 1), st = T.stages[i];
  h.title = m.title; h.stage = i + 1; h.stages = T.stages.length; h.state = rt.state;
  h.verb = rt.state === 'pending' ? 'GO' : VERB[st.obj] || 'GO';
  h.prog = rt.prog;
  missionAnchor(w, m, rt.at, AP);
  rt.hp.x = AP.x; rt.hp.y = AP.y; h.point = rt.hp; h.radius = 250;
  const dp = deliverPlanet(w, m, st);
  h.hail = dp ? dp.id : null;
  buildHint(w, m, h);
}

export function missionHint(w) {
  const m = w && w.c && w.c.mission;
  if (!m) return null;
  if (!m.rt) { const T = tplOf(m); if (!T) return null; rtOf(w, m); refreshHint(w, m, T); }
  return m.rt.hint;
}

export function missionPoint(w) {
  const h = missionHint(w);
  return h ? h.point : null;
}

// ---------------------------------------------------------------- campaign hooks

// A hail at the planet a deliver stage names hands the job in (30 1.6): the stage completes (and the mission, when
// it was the last stage) and the planet's leader answers in a talk node whose one option opens the hub.
export function missionOnHail(w, planet) {
  const c = w && w.c, m = c && c.mission;
  if (!m || !planet) return null;
  const T = tplOf(m);
  if (!T) return null;
  const rt = rtOf(w, m), st = T.stages[m.stage];
  if (rt.state !== 'active' && rt.state !== 'pending') return null;
  const dp = deliverPlanet(w, m, st);
  if (!dp || dp.id !== planet.id) return null;
  let line = beatOf(T, st, 'done', m);
  if (Array.isArray(line)) line = line.map((x) => (typeof x === 'string' ? x : x.text)).join(' ');
  else if (line && typeof line === 'object') line = line.text;
  const text = fillTokens(line || DONE_LINE, m, liveTokens(w, m, st));
  const tpl = m.tpl;
  if (rt.state === 'pending') activate(w, m, T);
  stageDone(w, m, T, true);
  return camp.talkNode(w, planet, 'happy', text, undefined, tpl); // 90 7.2: ok → the hub, data { tpl }
}

// The tow truck brought the crew back (30 1.9): everything goes, the mission rewinds to its checkpoint, cold, one
// notch easier, the bonus lost. Sticky progress in m.keep stays. A wipe-out during a failed stage's beat is the
// same attempt, already counted: it rewinds without a second notch.
export function missionOnRespawn(w) {
  const c = w && w.c, m = c && c.mission;
  if (!m) return;
  const T = tplOf(m);
  removeAll(w, m);
  clearAid(w);
  if (!T) return;
  const st = T.stages[m.stage], counted = !!(m.rt && m.rt.state === 'failed'), died = m.stage | 0;
  if (hardTimer(st) && m.keep) delete m.keep[st.id];
  m.stage = clamp(m.cp | 0, 0, T.stages.length - 1);
  if (!counted) { m.fails++; m.ease = Math.min(3, (m.ease | 0) + 1); }
  loseBonus(w, m, T);
  m.rt = newRt(w, m);
  m.rt.quietBelow = died; // the stages between the checkpoint and this one replay without their lines
  say(w, EASE_LINES[(m.fails - 1) % EASE_LINES.length], 'quest');
  refreshHint(w, m, T);
}

export function missionWarpBlock(w) {
  const m = w && w.c && w.c.mission, T = tplOf(m);
  if (!T) return null;
  const st = T.stages[m.stage];
  return (st && st.noWarp) || T.noWarp || null;
}

// True while random encounters must stay away (30 1.2).
export function missionBusy(w) {
  const m = w && w.c && w.c.mission, T = tplOf(m);
  if (!T || !m.rt) return false;
  const rt = m.rt, st = T.stages[m.stage], p = w.player;
  const dp = rt.state === 'active' ? deliverPlanet(w, m, st) : null;
  if (dp) return w.t - rt.recentT < BUSY_SECS || (!!p && (p.x - dp.x) ** 2 + (p.y - dp.y) ** 2 < 2500 * 2500);
  if (rt.state === 'active' || rt.state === 'failed' || rt.state === 'done') return true;
  if (w.t - rt.recentT < BUSY_SECS) return true;
  if (p) {
    const R = (st.arriveR ?? MT.arriveR) + 1500;
    missionAnchor(w, m, rt.at, AP);
    return (p.x - AP.x) ** 2 + (p.y - AP.y) ** 2 < R * R;
  }
  return false;
}

// What the rest of the mission would throw at the crew (30 1.2, D11): per archetype, the team E and sentry ships of
// the stages from m.stage on, at the mission's level. null for a 'none' target or when nothing hostile spawns.
export function missionIntel(w, m) {
  const T = tplOf(m);
  if (!T || !m.target || m.target === 'none') return null;
  const counts = {};
  const add = (type, n = 1) => { if (type && n > 0) counts[type] = (counts[type] || 0) + n; };
  const L = effectiveLevel(w, m), mm = { ...m, rt: { L } };
  const okL = (x) => (x.minL == null || L >= x.minL) && (x.maxL == null || L <= x.maxL);
  const addSpec = (sp, sentry = false) => {
    if (!sp || typeof sp !== 'object' || !okL(sp)) return;
    if (sp.ships) { for (const x of sp.ships) addSpec({ team: sp.team, faction: sp.faction, ...x }, sentry); return; }
    if (!sentry && !sp.sentry && (sp.team || 'E') !== 'E') return;
    const f = factionOf(m, sp.faction);
    if (sp.ship) { if (Array.isArray(sp.ship)) for (const t of sp.ship) add(t); else add(byLevel(sp.ship, L), num(byLevel(sp.n, L), 1)); } else if (sp.squad) for (const t of missionSquad(w, mm, sp.squad, f, sp.minK)) add(t);
    else if (sp.struct === 'outpost') {
      const dflt = sp.garrison === 'default' ? (L >= 7 ? [4, 3] : L >= 5 ? [3, 2] : [2, 1]) : [0, 0];
      add('outpost');
      add('gen', num(byLevel(sp.gens, L), dflt[0]));
      const tu = byLevel(sp.turrets, L);
      add('turret', Array.isArray(tu) ? tu.length : num(tu, dflt[1]));
    } else if (sp.struct) { const o = sp.offs || sp.offsets; add(sp.struct, o ? o.length : num(byLevel(sp.n, L), 1)); }
  };
  const addComp = (c) => {
    if (!c || !okL(c)) return;
    if (Array.isArray(c)) { for (const x of c) addComp(x); return; }
    const f = factionOf(m, c.faction || 'target');
    if ((c.type === 'ambush' || c.type === 'reinforce') && (c.team || 'E') === 'E') {
      if (c.squad) for (const t of missionSquad(w, mm, c.squad, f, c.minK)) add(t);
      if (c.ships) for (const x of c.ships) addSpec({ team: c.team, faction: c.faction, ...x });
    }
    if (c.type === 'sentries') for (const x of c.ships || []) addSpec(x, true);
    if (c.type === 'thieves') add('scout', num(byLevel(c.n, L), 1));
    if (c.alarm) addComp(c.alarm);
    if (c.then) addComp(c.then);
  };
  for (let i = Math.max(0, m.stage | 0); i < T.stages.length; i++) {
    const st = T.stages[i];
    for (const sp of st.spawn || []) addSpec(sp);
    for (const c of st.comps || []) addComp(c);
    if (st.obj === 'defend' && st.p && Array.isArray(st.p.waves)) {
      for (const wv of st.p.waves) {
        const sq = wv && (wv.squad || wv);
        for (const t of missionSquad(w, mm, sq, factionOf(m, (wv && wv.faction) || 'target'), wv && wv.minK)) add(t);
      }
    }
  }
  return Object.keys(counts).length ? { faction: m.target, counts } : null;
}

// The story dock (30 4.1): the enemy's outer planet and how far the dock is turned from straight out.
export function storyInit(w) {
  const c = w && w.c;
  if (!c || !c.story || !c.story.enemy) return;
  let rs = null;
  for (const p of PLANETS) if (p.faction === c.story.enemy && (!rs || p.orbitR > rs.orbitR)) rs = p;
  c.story.rs = rs ? rs.id : null;
  c.story.dockAng = w.rng.range(-1, 1);
}

// ---------------------------------------------------------------- save and load (30 1.10)

// The plain object to save: no runtime part, rewound to the last checkpoint.
export function stripMission(m) {
  if (!m || typeof m !== 'object') return null;
  const o = {};
  for (const k of Object.keys(m)) if (k !== 'rt') o[k] = m[k];
  o.stage = m.cp | 0; o.cp = m.cp | 0;
  return JSON.parse(JSON.stringify(o));
}

const isAnchor = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && (v.a !== undefined || v.orbit !== undefined || v.approach !== undefined);
function anchorOk(v) {
  if (v.approach !== undefined) return !!PLANET_NAME[v.approach] && Number.isFinite(v.alt ?? 0);
  if (v.orbit !== undefined) return !!PLANET_NAME[v.orbit] && Number.isFinite(v.r) && Number.isFinite(v.ang);
  if (v.a === 'sun' || v.a === 'belt') return Number.isFinite(v.r) && Number.isFinite(v.ang);
  return !!PLANET_NAME[v.a] && Number.isFinite(v.ox ?? 0) && Number.isFinite(v.oy ?? 0);
}

// Validates a stored mission and rebuilds its runtime, pending and cold at its checkpoint. null if unusable.
export function reviveMission(w, o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const T = MISSIONS[o.tpl];
  if (!T || !T.stages || !T.stages.length) return null;
  const n = T.stages.length, int = (x) => (Number.isFinite(x) ? Math.trunc(x) : NaN);
  const cp = int(o.cp);
  if (!(cp >= 0 && cp < n)) return null;
  if (o.stage != null && !(int(o.stage) >= 0 && int(o.stage) < n)) return null;
  if (!FACTIONS[o.giver] || !PLANET_NAME[o.giverPlanet]) return null;
  if (!(o.target === 'none' || FACTIONS[o.target])) return null;
  for (const k of ['uid', 'seed', 'level', 'gold']) if (!Number.isFinite(o[k])) return null;
  const vars = o.vars && typeof o.vars === 'object' && !Array.isArray(o.vars) ? o.vars : null;
  if (!vars) return null;
  for (const k of Object.keys(T.vars || {})) if (!(k in vars)) return null; // every place the template needs
  for (const [k, v] of Object.entries(vars)) {
    if (isAnchor(v)) { if (!anchorOk(v)) return null; continue; }
    if (typeof v === 'number' && !Number.isFinite(v)) return null;
    if (v !== null && typeof v === 'object') return null;
    const spec = T.vars && T.vars[k];
    if (spec && typeof spec === 'object' && spec.planet !== undefined && !PLANET_NAME[v]) return null;
    if ((k === '_Es' && !PLANET_NAME[v]) || (k === '_E' && !FACTIONS[v])) return null;
  }
  const str = (x, d = '') => (typeof x === 'string' ? x : d);
  const m = {
    v: 1, uid: int(o.uid), tpl: o.tpl, seed: int(o.seed), title: str(o.title, T.title || o.tpl),
    story: clamp(int(o.story) || 0, 0, 3), legend: !!o.legend, scouted: !!o.scouted,
    giver: o.giver, giverPlanet: o.giverPlanet, target: o.target, level: clamp(int(o.level), 1, 8),
    levelMin: Number.isFinite(o.levelMin) ? o.levelMin : T.levelMin ?? null,
    easeFloor: Number.isFinite(o.easeFloor) ? o.easeFloor : T.easeFloor ?? null, finale: !!(o.finale || T.finale),
    ease: clamp(int(o.ease) || 0, 0, 3), fails: Math.max(0, int(o.fails) || 0), time: Math.max(0, num(o.time, 0)),
    gold: Math.max(0, num(o.gold, 0)), bonusGold: Math.max(0, num(o.bonusGold, 0)),
    bonus: ['open', 'won', 'lost'].includes(o.bonus) ? o.bonus : 'open',
    vars: JSON.parse(JSON.stringify(vars)), stage: cp, cp,
    keep: o.keep && typeof o.keep === 'object' && !Array.isArray(o.keep) ? JSON.parse(JSON.stringify(o.keep)) : {},
    alarm: !!o.alarm, brief: str(o.brief), tag: str(o.tag, 'odd'), heat: clamp(int(o.heat) || 1, 1, 3),
    shine: Array.isArray(o.shine) ? o.shine.filter((x) => typeof x === 'string') : (T.shine || []).slice(),
    plan: Array.isArray(o.plan) ? o.plan : [], pills: Array.isArray(o.pills) ? o.pills : [],
    bonusText: typeof o.bonusText === 'string' ? o.bonusText : null,
  };
  m.rt = newRt(w, m);
  if (w && w.c) refreshHint(w, m, T);
  return m;
}
