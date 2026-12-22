// Mission placement (30 1.3, 1.4, 2.1, 2.3; 90 4.13): vars, anchors, safe offsets, spawn specs, structures, live
// points and text tokens. Everything a mission places is an anchor, because planets move 9 u/s. The data
// encoding read here is the one documented at the top of mtemplates.js (30's forms plus its additions).
//
// VARS (resolveVars, at offer time with w.rng; stored resolved in offer.vars and then m.vars):
//   { planet: 'target' | 'friendly' | <id>, not }    a planet id ('target' in not: every planet of the target)
//   { site: <planet ref>, r: [lo, hi], prefer }      { a: planet, ox, oy } through safeOffset; prefer: an angle,
//                                                    'out', 'opp:<var>' or 'dock' (out turned by c.story.dockAng)
//   { rel: <anchor var>, d, dir }                    the same frame, d along dir ('out', 'tangent', rad from out)
//   { sun: r, ang }, { belt: r, ang }, { orbit: <planet ref>, alt, ang }   ang: rad, 'toward:<ref>',
//                                                    'near:<ref>' (belt), or the name of an earlier number var
//   { angle: <planet ref> }                          a number: a clear direction round that planet
//   { name: 'target' | 'giver' | 'pirate' | 'enemy' }, { cargo: true }, { pick: [...] }, { dist: [a, b], base, per }
//   `turn: rad` is added to any resolved angle (ang, prefer, dir). Planet refs: 'giverPlanet', 'rs' (the story
//   dock planet), a var holding a planet id, or an id. Story templates also get _E (enemy) and _Es (its planet).
//
// REFS (missionAnchor): a var, '@tag' (the first live mission entity with that tag, else where it was last seen,
// else the stage anchor), 'giverPlanet', a planet id, or a point object { x, y }.
//
// SPAWN SPECS (spawnSpecs: stage.spawn, stage.respawn, and complications that place things at an `at`):
//   ship (a type, or a list: one ship each) and n (a count or { L: [8] }) | squad: [shape, delta] or
//   ['picket', d] (minK keeps the row at k or more) | struct | prop | ships: [spec, ...]
//   minL / maxL (only at those effective levels), faction ('target' | 'giver' | 'enemy' | 'ally' | 'dest' | id),
//   team (E; sentries N), tag (string or list), at (default: the stage anchor), off (the group's centre this far
//   beyond `at` from the crew; negative: the near side; or [out, tangent]), offs / offsets: [[out, tangent], ...]
//   per ship or structure, spread (ring
//   radius, 260), lv, name / skin (string or a list, ship i takes entry i), hpMul / shieldMul / dmgMul (a number
//   or an MT key: 'wardHp', 'convoyHp', 'sparDmg'), hull (start fraction), latch, mode, home ('@tag' or a var;
//   default the spec's `at`), homeR (a number or [lo, hi] spread over the ships), speed, speedMul (x top speed),
//   focus (shield focus), face ('tangent' | 'out' | 'player' | rad), spare (hint.spare), opts (spawnShip extra),
//   every mission flag of 30 2.1, and these layouts:
//     lane: [a, b] with gap      haul back and forth between two refs at `speed`, ships `gap` apart from `at`
//     circle: { r, speed | speedOfPlayer, dir }      evenly round `at`, flying the circle for ever
//     escort: { of: '@tag', offs: [[fwd, side], ...] }  hold station on a moving ship
//     arc: { r, gap, sweep, speed }                 round `at`, centred on the crew's bearing, patrolling +-sweep
//   struct: 'outpost' (gens, turrets: n | [[out, tangent]], garrison: 'default', turretFlags) | 'turret' | 'gen'
//   prop: 'pickup' (n, scatter, drift, hidden (count), runaway, value, orbit: { alt: [lo, hi] } round the `at`
//     planet, over (toss them out over n s), popped (n when m.keep.popped)) | 'beacon' (at may be a list) |
//     'rock' | 'zone'
// Every ship gets missionId, stage, group `${uid}:${stage}`, MT.scrap (team E outside finales) or MT.finaleClass
// (team E in a finale), and the ease rules of 30 1.9 (friendly hull +25% a notch, hunter speed -5% a notch).
import { TAU, clamp, lvl, localToWorld } from './util.js';
import { FACTIONS, WAR_FACTIONS, PLANETS, WORLD_R } from './data.js';
import { NPC_NAMES, CARGO, tierOfRep } from './campdata.js';
import { HULLS } from './hulldata.js';
import { FOCUS_SHARE } from './techdata.js';
import { MT, SQUADS, MISSIONS, picket, HELLO } from './missiondata.js';
import { emit, anchorPos, shipById, stationOf } from './core.js';
import { spawnShip, buildSquad } from './enemies.js';
import { addProp, driftVel } from './props.js';

const PLANET_NAME = Object.fromEntries(PLANETS.map((p) => [p.id, p.name]));
const PLANET_FACTION = Object.fromEntries(PLANETS.map((p) => [p.id, p.faction]));

export const hasTag = (o, t) => !!o && (o.tag === t || (!!o.tags && o.tags.includes(t)));
export const levelOf = (m) => clamp(((m && m.rt && m.rt.L) || (m && m.level) || 1) | 0, 1, 8);
// Friendly convoys and wards (team P, tagged convoy or ward) keep the level with no ease (m.rt.Lf), so a notch of
// ease only adds its +25% hull (30 1.9) and never swaps them for a smaller level's ship or level gate.
const isFriend = (sp) => sp.team === 'P' && !sp.sentry && (sp.tag === 'convoy' || sp.tag === 'ward' || (Array.isArray(sp.tag) && (sp.tag.includes('convoy') || sp.tag.includes('ward'))));
const levelFor = (m, sp) => (isFriend(sp) && m && m.rt && m.rt.Lf ? clamp(m.rt.Lf | 0, 1, 8) : levelOf(m));
const planetById = (w, id) => { for (const p of w.planets) if (p.id === id) return p; return null; };
const num = (x, d) => (Number.isFinite(x) ? x : d);
const atOf = (m, sp) => sp.at ?? (m.rt && m.rt.at) ?? 'giverPlanet';
const MT_KEYS = { wardHp: 'wardHp', convoyHp: 'convoyHp', sparDmg: 'sparDmg', ward: 'wardHp', convoy: 'convoyHp', spar: 'sparDmg' };
const mtNum = (v, d) => (typeof v === 'string' && MT_KEYS[v] ? MT[MT_KEYS[v]] : num(v, d));

// A level table: [8 numbers], { L: [8 values] }, or { <minLevel>: value } (the largest key <= L; below every key,
// the smallest); anything else is returned as it is.
export function byLevel(v, L) {
  if (Array.isArray(v)) return v.length === 8 && v.every((x) => typeof x === 'number') ? lvl(v, L) : v;
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v.L)) return lvl(v.L, L);
  let best = null, low = null;
  for (const k in v) {
    if (!/^\d+$/.test(k)) return v;
    const n = +k;
    if (low == null || n < low) low = n;
    if (n <= L && (best == null || n > best)) best = n;
  }
  return low == null ? v : v[best ?? low];
}
const levelOk = (sp, L) => (sp.minL == null || L >= sp.minL) && (sp.maxL == null || L <= sp.maxL);

// ---------------------------------------------------------------- safe offsets (v1)

// The clearance score of a point: clear of the sun by 1900, of planets by radius + 900, of the edge by 900.
export function clearance(w, x, y, skip = null) {
  const dSun = Math.hypot(x, y);
  let score = Math.min(dSun - 1900, WORLD_R - 900 - dSun);
  for (const o of w.planets) if (o !== skip) score = Math.min(score, Math.hypot(o.x - x, o.y - y) - o.radius - 900);
  return score;
}

// An offset from a planet that is clear of the sun, other planets and the edge of the map (14 tries; the preferred
// angle first, kept if it is safe).
export function safeOffset(w, pl, r, prefer, rng = w.rng) {
  let best = null, bestScore = -Infinity;
  for (let i = 0; i < 14; i++) {
    const a = (prefer ?? rng.range(0, TAU)) + (i === 0 ? 0 : rng.range(-1, 1) * (0.4 + i * 0.25));
    const x = pl.x + Math.cos(a) * r, y = pl.y + Math.sin(a) * r;
    const score = clearance(w, x, y, pl);
    if (score > bestScore || !best) { bestScore = score; best = { ox: Math.cos(a) * r, oy: Math.sin(a) * r }; }
    if (score > 0) break;
  }
  return best; // never null: a planet without a position (NaN scores) still gets an offset
}

// ---------------------------------------------------------------- factions, names, text

// A spec's faction keyword for this mission. A 'none' target spars with the giver's own ships.
export function factionOf(m, f) {
  if (f == null || f === 'target' || f === 'enemy' || f === 'foe') return m.target && m.target !== 'none' && FACTIONS[m.target] ? m.target : m.giver;
  if (f === 'giver' || f === 'ally') return m.giver;
  if (f === 'dest') return PLANET_FACTION[m.vars && m.vars.dest] || m.giver;
  return FACTIONS[f] ? f : m.giver;
}

// `{captain}` cut down for titles and the HUD (30 1.3).
export function captainShort(name) {
  if (!name) return '';
  let s = String(name);
  const i = s.indexOf(' the ');
  if (i >= 0) s = s.slice(0, i);
  const words = s.split(' ').filter(Boolean);
  if (words.length > 1) words.shift();
  s = words.join(' ');
  return s.startsWith('von ') ? s.slice(4) : s;
}

// War-target variants apply when a 'pirates' target resolved to a war faction (a pirate giver, or a crew pledged
// to the Pirates): the template-level war: { title, brief, say: { <stageId>: { <beat> } } } the data uses, or the
// older <key>War fields (titleWar, briefWar, say.startWar), still read.
export const warOn = (T, m) => !!(T && T.target === 'pirates' && m && WAR_FACTIONS.includes(m.target));

// A template text field (title, brief) with its war variant.
export function textOf(T, key, m) {
  if (!T) return null;
  if (warOn(T, m)) {
    if (T[key + 'War'] != null) return T[key + 'War'];
    if (T.war && T.war[key] != null) return T.war[key];
  }
  return T[key] ?? null;
}

// A stage's say beat with its war variant: a string, { role, text, tone }, or a list.
export function beatOf(T, st, beat, m) {
  if (!st) return null;
  const say = st.say || null;
  if (warOn(T, m)) {
    if (say && say[beat + 'War'] != null) return say[beat + 'War'];
    if (T.war && T.war.say && T.war.say[st.id] && T.war.say[st.id][beat] != null) return T.war.say[st.id][beat];
  }
  return say ? say[beat] ?? null : null;
}

// Offer-time tokens (stored filled) and show-time ones (live: { ward, PART, SYS, min, STATION, ... }). Unknown
// tokens are left as they are ({hail}, {focusAft} and the other verb chips are the HUD's).
export function fillTokens(str, m, live = null) {
  if (typeof str !== 'string' || str.indexOf('{') < 0 || !m) return str;
  const v = m.vars || {};
  return str.replace(/\{([A-Za-z]+)\}/g, (all, k) => {
    if (live && live[k] != null) return String(live[k]);
    switch (k) {
      case 'hello': return HELLO[m.giver] || '';
      case 'giver': return FACTIONS[m.giver] ? FACTIONS[m.giver].short : '';
      case 'F': { const f = factionOf(m, 'target'); return FACTIONS[f] ? FACTIONS[f].short : ''; }
      case 'E': { const f = v._E || factionOf(m, 'target'); return FACTIONS[f] ? FACTIONS[f].short : ''; }
      case 'planet': return PLANET_NAME[m.giverPlanet] || '';
      case 'tp': case 'dest': return PLANET_NAME[v[k]] || all;
      case 'Es': return PLANET_NAME[v._Es] || all;
      case 'captainShort': return v.captain ? captainShort(v.captain) : all;
      case 'gold': return m.gold != null ? String(m.gold) : all;
      default: {
        const x = v[k];
        if (typeof x === 'number') return String(x);
        if (typeof x === 'string') return k === 'captain' || k === 'callsign' || k === 'cargo' ? x : PLANET_NAME[x] || x;
        return all;
      }
    }
  });
}

// ---------------------------------------------------------------- vars (30 1.4)

const tierOf = (c, f) => (c && c.ally === f ? 'ALLIED' : tierOfRep(c && c.rep ? c.rep[f] : 0));
const outAng = (pl) => Math.atan2(pl.y, pl.x);
const rockAng = (w) => { const r = planetById(w, 'scallywag'); return r ? r.ang0 + r.w * w.t : 0; };
const wrap = (a) => {
  let x = (a + Math.PI) % TAU;
  if (x < 0) x += TAU;
  return x - Math.PI;
};

function planetRef(w, ref, vars, gp, ctx) {
  if (ref == null || ref === 'giverPlanet') return gp;
  if (ref === 'rs') return planetById(w, (ctx.c && ctx.c.story && ctx.c.story.rs) || vars._Es);
  const v = vars[ref];
  if (typeof v === 'string') return planetById(w, v);
  if (v && typeof v === 'object' && (v.a || v.orbit)) return planetById(w, v.orbit || v.a);
  return planetById(w, ref);
}

// The world point of an anchor var and its frame's 'out' unit vector (from its planet, or from the sun).
const VP = { x: 0, y: 0, vx: 0, vy: 0 };
function framePoint(w, an, out) {
  anchorPos(w, an, out);
  const pl = an.orbit ? planetById(w, an.orbit) : an.a && an.a !== 'sun' && an.a !== 'belt' ? planetById(w, an.a) : null;
  const dx = out.x - (pl ? pl.x : 0), dy = out.y - (pl ? pl.y : 0), d = Math.hypot(dx, dy);
  if (d < 1) { const a = pl ? outAng(pl) : 0; out.ux = Math.cos(a); out.uy = Math.sin(a); } else { out.ux = dx / d; out.uy = dy / d; }
  return out;
}

// A point fixed in world space, written as a sun anchor.
export const worldAnchor = (x, y) => ({ a: 'sun', r: Math.hypot(x, y), ang: Math.atan2(y, x) });

// An anchor moved by a world-space offset, in the anchor's own frame (rigid with the planet, the belt or the sun).
export function offsetAnchor(w, an, dx, dy) {
  if (!an) return worldAnchor(dx, dy);
  if (an.a === 'sun') { anchorPos(w, an, VP); return worldAnchor(VP.x + dx, VP.y + dy); }
  if (an.a === 'belt') {
    anchorPos(w, an, VP);
    const x = VP.x + dx, y = VP.y + dy;
    return { a: 'belt', r: Math.hypot(x, y), ang: Math.atan2(y, x) - rockAng(w) };
  }
  if (an.orbit) return { a: an.orbit, ox: Math.cos(an.ang) * an.r + dx, oy: Math.sin(an.ang) * an.r + dy };
  return { a: an.a, ox: (an.ox || 0) + dx, oy: (an.oy || 0) + dy };
}

// 'out' and friends -> a world angle, from the frame's out vector; `turn` is added.
function dirAngle(dir, ux, uy, turn = 0) {
  const out = Math.atan2(uy, ux);
  let a;
  if (dir == null || dir === 'out') a = out;
  else if (dir === 'in') a = out + Math.PI;
  else if (dir === 'tangent' || dir === 'perp') a = out + Math.PI / 2;
  else if (dir === '-tangent') a = out - Math.PI / 2;
  else a = out + num(+dir, 0);
  return a + num(turn, 0);
}

// An angle field: a number, the name of an earlier number var, 'toward:<ref>' or 'near:<ref>' (+-rad suffix).
function angleOf(w, ang, vars, gp, ctx, rng, belt) {
  if (typeof ang === 'number') return ang;
  if (typeof ang !== 'string') return null;
  if (typeof vars[ang] === 'number') return vars[ang];
  const mm = /^(toward|near):([A-Za-z0-9_]+)([+-][0-9.]+)?$/.exec(ang);
  if (mm) {
    const pl = planetRef(w, mm[2], vars, gp, ctx);
    if (!pl) return null;
    const a = belt ? wrap(outAng(pl) - rockAng(w)) : outAng(pl);
    return a + (mm[3] ? parseFloat(mm[3]) : 0);
  }
  const mv = /^([A-Za-z0-9_]+)([+-][0-9.]+)$/.exec(ang);
  if (mv && typeof vars[mv[1]] === 'number') return vars[mv[1]] + parseFloat(mv[2]);
  return null;
}

function preferAngle(w, prefer, pl, vars, ctx) {
  if (prefer == null) return undefined;
  if (typeof prefer === 'number') return prefer;
  if (typeof vars[prefer] === 'number') return vars[prefer];
  if (prefer.startsWith('opp:')) {
    const v = vars[prefer.slice(4)];
    if (!v || typeof v !== 'object') return undefined;
    anchorPos(w, v, VP);
    return Math.atan2(VP.y - pl.y, VP.x - pl.x) + Math.PI;
  }
  const mm = /^(out|dock)([+-][0-9.]+)?$/.exec(prefer);
  if (!mm) return undefined;
  const base = outAng(pl) + (mm[1] === 'dock' ? num(ctx.c && ctx.c.story && ctx.c.story.dockAng, 0) : 0);
  return base + (mm[2] ? parseFloat(mm[2]) : 0);
}

function pickPlanet(w, spec, vars, ctx, rng, gp, key) {
  const not = new Set();
  for (const n of spec.not || []) {
    if (n === 'target') { for (const p of PLANETS) if (p.faction === ctx.target) not.add(p.id); } else if (n === 'giverPlanet') not.add(gp.id);
    else if (typeof vars[n] === 'string') not.add(vars[n]);
    else not.add(n);
  }
  let pool;
  if (spec.planet === 'target') {
    const f = !ctx.target || ctx.target === 'none' ? ctx.giver : ctx.target;
    pool = PLANETS.filter((p) => p.faction === f && !not.has(p.id));
  } else if (spec.planet === 'friendly') {
    pool = PLANETS.filter((p) => p.id !== gp.id && p.faction !== 'pirates' && !not.has(p.id) && tierOf(ctx.c, p.faction) !== 'HOSTILE'
      && !(ctx.noAlly && ctx.ally && p.faction === ctx.ally && key === 'dest'));
  } else return planetById(w, spec.planet) ? spec.planet : undefined;
  if (!pool.length) return undefined;
  return rng.pick(pool).id;
}

function resolveVar(w, key, spec, vars, ctx, rng, gp) {
  if (spec === null || typeof spec !== 'object') return spec;
  if (Array.isArray(spec)) return spec.slice();
  const turn = num(spec.turn, 0);
  if (spec.planet !== undefined) return pickPlanet(w, spec, vars, ctx, rng, gp, key);
  if (spec.angle !== undefined) {
    const pl = planetRef(w, spec.angle, vars, gp, ctx);
    if (!pl) return undefined;
    const o = safeOffset(w, pl, pl.radius + 1000, undefined, rng);
    return Math.atan2(o.oy, o.ox) + turn;
  }
  if (spec.dock) return resolveVar(w, key, { site: 'rs', r: [1900, 1900], prefer: 'dock', turn }, vars, ctx, rng, gp);
  if (spec.site !== undefined) {
    const pl = planetRef(w, spec.site, vars, gp, ctx);
    if (!pl) return undefined;
    const r = Array.isArray(spec.r) ? rng.range(spec.r[0], spec.r[1]) : num(spec.r, 1500);
    const pa = preferAngle(w, spec.prefer, pl, vars, ctx);
    const off = safeOffset(w, pl, r, pa == null ? undefined : pa + turn, rng);
    return { a: pl.id, ox: off.ox, oy: off.oy };
  }
  if (spec.rel !== undefined) {
    const base = vars[spec.rel];
    if (!base || typeof base !== 'object') return undefined;
    const P = framePoint(w, base, { x: 0, y: 0, vx: 0, vy: 0, ux: 1, uy: 0 });
    const a = dirAngle(spec.dir, P.ux, P.uy, turn), d = num(spec.d, 0);
    let x = P.x + Math.cos(a) * d, y = P.y + Math.sin(a) * d;
    // re-checked with the safeOffset score and mirrored if unsafe (30 1.4)
    const home = base.orbit ? planetById(w, base.orbit) : base.a && base.a !== 'sun' && base.a !== 'belt' ? planetById(w, base.a) : null;
    const s0 = clearance(w, x, y, home);
    if (s0 < 0) {
      const mx = P.x - Math.cos(a) * d, my = P.y - Math.sin(a) * d;
      if (clearance(w, mx, my, home) > s0) { x = mx; y = my; }
    }
    return offsetAnchor(w, base, x - P.x, y - P.y);
  }
  if (spec.sun !== undefined) {
    let ang = angleOf(w, spec.ang, vars, gp, ctx, rng, false);
    if (ang == null) ang = rng.range(0, TAU);
    return { a: 'sun', r: num(spec.sun, 1600), ang: ang + turn + num(spec.off, 0) };
  }
  if (spec.belt !== undefined) {
    let ang = angleOf(w, spec.ang, vars, gp, ctx, rng, true);
    if (ang == null) ang = rng.range(0.25, TAU - 0.25);
    ang = wrap(ang + turn + num(spec.off, 0));
    if (Math.abs(ang) < 0.25) ang = ang < 0 ? -0.25 : 0.25; // never on top of Scallywag Rock
    return { a: 'belt', r: num(spec.belt, 7000), ang };
  }
  if (spec.orbit !== undefined) {
    const pl = planetRef(w, spec.orbit, vars, gp, ctx);
    if (!pl) return undefined;
    let ang = angleOf(w, spec.ang, vars, gp, ctx, rng, false);
    if (ang == null && (spec.k != null || spec.ang === 'a0')) {
      // orbit gates share one safe base angle per offer: a0 + k * step (step pi/2 by default)
      const key = `a0:${pl.id}`;
      if (ctx[key] == null) { const o = safeOffset(w, pl, pl.radius + 1000, undefined, rng); ctx[key] = Math.atan2(o.oy, o.ox); }
      ang = ctx[key] + num(spec.k, 0) * num(spec.step, Math.PI / 2);
    }
    if (ang == null) ang = rng.range(0, TAU);
    return { orbit: pl.id, r: pl.radius + num(spec.alt, 500), ang: ang + turn };
  }
  if (spec.approach !== undefined) {
    // fixed when the stage activates, from the crew's bearing (resolveDyn); until then it is the planet itself
    const pl = planetRef(w, spec.approach, vars, gp, ctx);
    return pl ? { approach: pl.id, alt: num(spec.alt, 700) } : undefined;
  }
  if (spec.name !== undefined) {
    const f = spec.name === 'pirate' ? 'pirates' : spec.name === 'giver' ? ctx.giver : spec.name === 'enemy' ? ctx.enemy || ctx.target : ctx.target;
    return rng.pick(NPC_NAMES[FACTIONS[f] ? f : ctx.giver] || NPC_NAMES.pirates);
  }
  if (spec.cargo) return rng.pick(CARGO);
  if (spec.pick) return rng.pick(spec.pick);
  if (spec.dist) {
    const a = refPoint(w, spec.dist[0], vars, gp, ctx, { x: 0, y: 0 }), b = refPoint(w, spec.dist[1], vars, gp, ctx, { x: 0, y: 0 });
    return Math.round(num(spec.base, 0) + Math.hypot(a.x - b.x, a.y - b.y) / num(spec.per, 200));
  }
  return JSON.parse(JSON.stringify(spec));
}

function refPoint(w, ref, vars, gp, ctx, out) {
  const v = vars[ref];
  if (v && typeof v === 'object' && (v.a || v.orbit)) { anchorPos(w, v, VP); out.x = VP.x; out.y = VP.y; return out; }
  const pl = planetRef(w, ref, vars, gp, ctx) || gp;
  out.x = pl.x; out.y = pl.y;
  return out;
}

// Every var of a template, in order (30 1.4). ctx: { target, giver, enemy, ally, c, noAlly }. null when a var
// cannot be resolved (no friendly planet left, no story dock): the template is not offered.
export function resolveVars(w, tpl, giverPlanet, rng = w.rng, ctx = {}) {
  const T = typeof tpl === 'string' ? MISSIONS[tpl] : tpl;
  // the live planet even when handed a static PLANETS row (no x, y): a board opened through hubNode without a hail
  const gp = giverPlanet ? planetById(w, typeof giverPlanet === 'string' ? giverPlanet : giverPlanet.id) : null;
  const vars = {};
  if (!T || !gp) return vars;
  const cx = { giver: gp.faction, target: null, c: w.c, ...ctx };
  if (T.story && cx.c && cx.c.story) {
    if (cx.c.story.rs) vars._Es = cx.c.story.rs;
    if (cx.c.story.enemy) vars._E = cx.c.story.enemy;
  }
  for (const [k, spec] of Object.entries(T.vars || {})) {
    const v = resolveVar(w, k, spec, vars, cx, rng, gp);
    if (v === undefined) return null;
    vars[k] = v;
  }
  return vars;
}

// ---------------------------------------------------------------- anchors and live points

// The anchor ref of stage i: its own `at`, else the stage before's (30 1.4); else the giver planet.
export function stageAt(T, i) {
  const st = T && T.stages;
  if (!st) return 'giverPlanet';
  for (let k = Math.min(i, st.length - 1); k >= 0; k--) if (st[k] && st[k].at != null) return st[k].at;
  return 'giverPlanet';
}

// var | '@tag' | planet id | 'giverPlanet' | { x, y } -> out { x, y, vx, vy }
export function missionAnchor(w, m, ref, out, depth = 0) {
  if (ref && typeof ref === 'object') {
    if (ref.x !== undefined) { out.x = ref.x; out.y = ref.y; out.vx = ref.vx || 0; out.vy = ref.vy || 0; return out; }
    return anchorPos(w, ref, out);
  }
  if (typeof ref === 'string' && m) {
    if (ref.charCodeAt(0) === 64) return tagPos(w, m, ref, out, depth); // '@'
    const v = m.vars && m.vars[ref];
    if (v && typeof v === 'object' && (v.a !== undefined || v.orbit !== undefined)) return anchorPos(w, v, out);
    const dyn = v && v.approach !== undefined && m.rt && m.rt.dyn && m.rt.dyn[ref];
    if (dyn) return anchorPos(w, dyn, out);
    const id = ref === 'giverPlanet' ? m.giverPlanet : typeof v === 'string' ? v : v && v.approach !== undefined ? v.approach : ref;
    const pl = planetById(w, id);
    if (pl) { PA.a = pl.id; return anchorPos(w, PA, out); }
  }
  out.x = 0; out.y = 0; out.vx = 0; out.vy = 0;
  return out;
}
const PA = { a: '', ox: 0, oy: 0 };

const TAGS = new Map(); // '@mark' -> 'mark' without slicing every tick
const tagOfRef = (ref) => { let t = TAGS.get(ref); if (t === undefined) TAGS.set(ref, (t = ref.slice(1))); return t; };

function tagPos(w, m, ref, out, depth) {
  const tag = tagOfRef(ref), rt = m.rt;
  const s = firstTagged(w, m, tag);
  if (s) {
    out.x = s.x; out.y = s.y; out.vx = s.vx || 0; out.vy = s.vy || 0;
    if (rt) { const ls = rt.lastSeen[tag] || (rt.lastSeen[tag] = { x: 0, y: 0 }); ls.x = s.x; ls.y = s.y; }
    return out;
  }
  const ls = rt && rt.lastSeen[tag];
  if (ls) { out.x = ls.x; out.y = ls.y; out.vx = 0; out.vy = 0; return out; }
  const T = MISSIONS[m.tpl];
  let at = T ? stageAt(T, m.stage) : 'giverPlanet';
  if (depth > 1 || (typeof at === 'string' && at.charCodeAt(0) === 64)) at = 'giverPlanet';
  return missionAnchor(w, m, at, out, depth + 1);
}

// The first live mission ship with the tag (the target-practice junk excluded), else the first prop with it.
export function firstTagged(w, m, tag) {
  for (const s of w.ships) if (s.missionId === m.uid && s.alive && !s.gone && s.stage !== -1 && hasTag(s, tag)) return s;
  for (const p of w.props) if (p.missionId === m.uid && !p.collected && hasTag(p, tag)) return p;
  return null;
}

// The live point object for a ref (ai.home and routes point at these; D16), stable for the mission's runtime.
export function livePoint(w, m, ref) {
  if (ref && typeof ref === 'object') return ref.x !== undefined ? ref : followAnchor(w, m, ref, 0, 0);
  const pts = m.rt.points;
  let p = pts[ref];
  if (!p) { p = pts[ref] = { x: 0, y: 0, vx: 0, vy: 0 }; missionAnchor(w, m, ref, p); }
  return p;
}

// Live points that ride an anchor (plus a world offset fixed in its frame) or a ship (a local offset, x forward).
export function followAnchor(w, m, an, dx, dy) {
  const f = { pt: { x: 0, y: 0, vx: 0, vy: 0 }, an: offsetAnchor(w, an, dx, dy), id: null, lx: 0, ly: 0 };
  m.rt.follow.push(f);
  anchorPos(w, f.an, f.pt);
  return f.pt;
}
export function followShip(w, m, s, lx, ly) {
  const f = { pt: { x: 0, y: 0, vx: 0, vy: 0 }, an: null, id: s.id, lx, ly };
  m.rt.follow.push(f);
  refreshFollower(w, f);
  return f.pt;
}
const TP = { x: 0, y: 0 };
function refreshFollower(w, f) {
  if (f.an) { anchorPos(w, f.an, f.pt); return; }
  const s = shipById(w, f.id);
  if (!s || !s.alive) return; // a dead leader leaves the point where it was
  localToWorld(s, f.lx, f.ly, TP);
  f.pt.x = TP.x; f.pt.y = TP.y; f.pt.vx = s.vx; f.pt.vy = s.vy;
}

// Every live point of the mission, once per tick before anything reads them.
export function refreshPoints(w, m) {
  const rt = m.rt;
  for (const k in rt.points) missionAnchor(w, m, k, rt.points[k]);
  for (let i = 0; i < rt.follow.length; i++) refreshFollower(w, rt.follow[i]);
}

// The anchor a spawn at `ref` hangs from: the var's own anchor, a planet's, or a world-fixed one ('@tag', points).
export function anchorOf(w, m, ref) {
  if (ref && typeof ref === 'object') return ref.a !== undefined || ref.orbit !== undefined ? ref : worldAnchor(ref.x, ref.y);
  const v = m.vars && m.vars[ref];
  if (v && typeof v === 'object' && (v.a !== undefined || v.orbit !== undefined)) return v;
  if (v && v.approach !== undefined && m.rt && m.rt.dyn && m.rt.dyn[ref]) return m.rt.dyn[ref];
  const id = ref === 'giverPlanet' ? m.giverPlanet : typeof v === 'string' ? v : v && v.approach !== undefined ? v.approach : ref;
  if (typeof id === 'string' && planetById(w, id)) return { a: id, ox: 0, oy: 0 };
  missionAnchor(w, m, ref, VP);
  return worldAnchor(VP.x, VP.y);
}

// The approach vars of a mission (30 3.5 pir_smuggle): alt above the planet's surface on the crew's bearing,
// fixed when a stage activates (missions.js calls this; rt.dyn is cleared on a cold start).
export function resolveDyn(w, m) {
  const rt = m.rt, p = w.player;
  if (!rt.dyn) rt.dyn = {};
  for (const k in m.vars) {
    const v = m.vars[k];
    if (!v || typeof v !== 'object' || v.approach === undefined || rt.dyn[k]) continue;
    const pl = planetById(w, v.approach);
    if (!pl) continue;
    const a = p ? Math.atan2(p.y - pl.y, p.x - pl.x) : outAng(pl), r = pl.radius + num(v.alt, 700);
    rt.dyn[k] = { a: pl.id, ox: Math.cos(a) * r, oy: Math.sin(a) * r };
  }
}

// The frame at a ref: its point and the unit 'out' vector (away from its planet; for '@tag' and points, away from
// the giver planet).
function frameAt(w, m, ref, out) {
  missionAnchor(w, m, ref, out);
  const an = typeof ref === 'string' && ref.charCodeAt(0) !== 64 ? anchorOf(w, m, ref) : null;
  let cx = 0, cy = 0;
  const pl = an ? (an.orbit ? planetById(w, an.orbit) : an.a !== 'sun' && an.a !== 'belt' ? planetById(w, an.a) : null) : planetById(w, m.giverPlanet);
  if (pl) { cx = pl.x; cy = pl.y; }
  let dx = out.x - cx, dy = out.y - cy;
  const d = Math.hypot(dx, dy);
  if (d < 1) { const a = pl ? outAng(pl) : 0; dx = Math.cos(a); dy = Math.sin(a); } else { dx /= d; dy /= d; }
  out.ux = dx; out.uy = dy;
  return out;
}

// ---------------------------------------------------------------- squads

// [shape, delta, minK] | 'picket' | ['picket', d] | a literal type list -> archetypes at the effective level, then
// the ease trim of 30 1.9 (at ease 2+ a squad loses its last ship, never below one).
export function missionSquad(w, m, sq, faction, minK = null) {
  if (!sq) return [];
  const L = levelOf(m), shape = Array.isArray(sq) ? sq[0] : sq;
  let types;
  if (shape === 'picket') types = picket(clamp(L + num(Array.isArray(sq) ? sq[1] : 0, 0), 1, 8)).slice();
  else if (typeof shape === 'string' && SQUADS[shape]) {
    let k = L + num(Array.isArray(sq) ? sq[1] : 0, 0);
    const lo = minK ?? (Array.isArray(sq) ? sq[2] : null);
    if (lo != null) k = Math.max(lo, k);
    types = buildSquad(shape, Math.min(8, k), faction);
  } else if (Array.isArray(sq)) types = sq.slice();
  else return [];
  if ((m.ease | 0) >= 2 && types.length > 1) types.pop();
  return types;
}

// ---------------------------------------------------------------- ships (30 2.1)

const SHIP_FLAGS = ['capture', 'floor', 'spar', 'yield', 'passive', 'aim', 'hunter', 'thief', 'asleep', 'flareSafe', 'harmless', 'noBounty', 'disabled', 'carry'];
const listAt = (v, i) => (Array.isArray(v) ? v[Math.min(i, v.length - 1)] : v);

// Hull, shield and damage multipliers for one ship (30 2.1, 1.9, 4.1).
function shipMuls(w, m, sp, team, tags, L, faction) {
  let hpMul = mtNum(sp.hpMul, NaN);
  let shieldMul = mtNum(sp.shieldMul, 1), dmgMul = mtNum(sp.dmgMul, 1);
  if (!Number.isFinite(hpMul)) hpMul = team === 'P' && tags.includes('ward') ? MT.wardHp : team === 'P' && tags.includes('convoy') ? MT.convoyHp : 1;
  if (team === 'P' && (tags.includes('convoy') || tags.includes('ward'))) hpMul *= 1 + 0.25 * (m.ease | 0);
  if (team === 'E' || sp.sentry) {
    if (m.finale) {
      const c = w.c, cls = c && HULLS[c.hull] ? HULLS[c.hull].cls : (w.player && w.player.cls) || 3;
      const k = MT.finaleClass[clamp(cls, 1, 3) - 1];
      hpMul *= k; shieldMul *= k; dmgMul *= k * ((MT.finaleFleet && MT.finaleFleet[faction]) || 1);
    } else if (!sp.noScrap) dmgMul *= lvl(MT.scrap, L);
  }
  return { hpMul, shieldMul, dmgMul };
}

// A route of refs -> live points; laps > 1 repeats it so a hauler never reaches its end.
function routeOf(w, m, refs, laps = 1) {
  if (!refs || !refs.length) return null;
  const pts = refs.map((r) => (r && typeof r === 'object' && r.x !== undefined ? r : livePoint(w, m, r)));
  if (laps <= 1) return pts;
  const out = [];
  for (let k = 0; k < laps; k++) for (const p of pts) out.push(p);
  return out;
}

const playerVmax = (w) => (w.player && w.player.hull && w.player.hull.vmax) || 420;

// One ship of a spec. lay: { route, sentry (its patrol), speed, home, anchor } from the layout. Returns the ship.
function spawnOne(w, m, sp, type, faction, team, x, y, a, stageIdx, L, i, lay) {
  const tags = sp.tag == null ? [] : Array.isArray(sp.tag) ? sp.tag.slice() : [sp.tag];
  const extra = { missionId: m.uid, stage: stageIdx, group: `${m.uid}:${stageIdx}`, tag: tags, a, ...shipMuls(w, m, sp, team, tags, L, faction) };
  for (const k of SHIP_FLAGS) if (sp[k] !== undefined) extra[k] = sp[k];
  if (sp.aimFirst && i === 0) extra.aim = sp.aimFirst;
  const name = listAt(byLevel(sp.name, L), i), skin = listAt(byLevel(sp.skin, L), i);
  if (name) extra.name = fillTokens(name, m);
  if (skin) extra.skin = skin;
  if (sp.hull != null) extra.hull = byLevel(sp.hull, L);
  if (sp.latch) extra.latch = sp.latch;
  const hr = byLevel(sp.homeR, L);
  if (Array.isArray(hr)) extra.homeR = hr[0] + ((hr[1] - hr[0]) * i) / Math.max(1, (sp._n || 1) - 1);
  else if (hr != null) extra.homeR = byLevel(hr, L);
  else if (lay.homeR != null) extra.homeR = lay.homeR;
  if (sp.dest != null) extra.dest = livePoint(w, m, sp.dest);
  let speed = sp.speed != null ? byLevel(sp.speed, L) : null;
  if (lay.speed != null) speed = lay.speed;
  if (speed != null) extra.speed = speed;
  if (lay.route) extra.route = lay.route;
  else if (sp.route) extra.route = routeOf(w, m, sp.route, sp.loop ? 12 : 1);
  if (sp.sentry) {
    extra.sentry = { sensorR: 600, ...sp.sentry, route: null, speed: sp.sentry.speed ?? speed ?? 80, rNow: 0, idx: 0 };
    if (lay.sentry || lay.route) extra.sentry.route = lay.sentry || lay.route;
    else if (sp.sentry.route) extra.sentry.route = routeOf(w, m, sp.sentry.route);
    extra.sentry.rNow = extra.sentry.sensorR;
    team = 'N';
  }
  extra.home = lay.home || livePoint(w, m, sp.home != null ? sp.home : atOf(m, sp));
  extra.mode = sp.mode || (extra.asleep ? 'asleep' : extra.disabled ? 'disabled' : extra.sentry ? 'sentry'
    : extra.thief ? 'thief' : extra.hunter ? 'hunt' : lay.route ? 'haul' : 'guard');
  if (extra.mode === 'hunt' && sp.home == null) delete extra.home;
  if (extra.mode === 'guard' && extra.homeR == null) extra.homeR = 420;
  if (extra.disabled) team = 'N';
  if (sp.opts) Object.assign(extra, sp.opts);
  if (lay.anchor) extra.anchor = lay.anchor;
  const s = spawnShip(w, type, faction, team, x, y, L, extra);
  if (sp.speedMul != null) s.vmax *= num(byLevel(sp.speedMul, L), 1);
  if (extra.hunter && w.player && w.player.hull) s.vmax = Math.min(s.vmax, Math.max(0.5, MT.hunterSpeed - 0.05 * (m.ease | 0)) * playerVmax(w));
  if (sp.focus && FOCUS_SHARE[sp.focus] != null) { s.focus = sp.focus; s.shareTarget = FOCUS_SHARE[sp.focus]; }
  if (sp.spare) s.spare = true;
  if (lay.anchor) s.anchor = lay.anchor;
  if (sp.asleep) { s.vx = 0; s.vy = 0; }
  return s;
}

// The group centre of a spec: `at`, moved `off` beyond it from the crew (negative: the near side).
function centreOf(w, m, sp, at) {
  const P = frameAt(w, m, at, { x: 0, y: 0, vx: 0, vy: 0, ux: 1, uy: 0, dx: 0, dy: 0 });
  if (Array.isArray(sp.off) && typeof sp.off[0] === 'number') {
    const o = num(sp.off[0], 0), t = num(sp.off[1], 0);
    P.dx = P.ux * o - P.uy * t; P.dy = P.uy * o + P.ux * t;
    return P;
  }
  const off = num(sp.off, 0);
  if (off) {
    const p = w.player;
    let ux = P.ux, uy = P.uy;
    if (p) { const dx = P.x - p.x, dy = P.y - p.y, d = Math.hypot(dx, dy); if (d > 1) { ux = dx / d; uy = dy / d; } }
    P.dx = ux * off; P.dy = uy * off;
  }
  return P;
}

const outTan = (P, o, t) => [P.ux * o - P.uy * t, P.uy * o + P.ux * t]; // [out, tangent] -> world offset

// Positions (and layout routes) for n ships; calls each(i, x, y, heading | null, lay).
// The templates use the top-level forms of mtemplates.js's header: circle (R, or { r, dir, speed, speedOfPlayer })
// with dir, lane: [a, b], escort: { of, offs }, follow: { tag, off }, arc, offs. The older nested form, layout:
// { circle: R, dir } | { line: [a, b], gap } | { follow: '@tag', at: [[fwd, side]] } | { arc }, is still read.
function layoutOf(sp) {
  const L = sp.layout && typeof sp.layout === 'object' ? sp.layout : null;
  const src = L || sp;
  if (src.circle != null) {
    const C = typeof src.circle === 'object' ? src.circle : { r: src.circle };
    return { kind: 'circle', r: num(C.r, 900), dir: C.dir ?? src.dir ?? sp.dir ?? 1, speed: C.speed ?? src.speed ?? null, speedOfPlayer: C.speedOfPlayer ?? null };
  }
  if (src.line || src.lane) return { kind: 'line', ends: src.line || src.lane, gap: src.gap ?? sp.gap };
  if (src.follow || src.escort) {
    const f = src.follow || src.escort;
    if (typeof f === 'string') return { kind: 'follow', of: f, offs: src.at || [[-300, 0]] };
    return { kind: 'follow', of: f.of || f.tag, offs: f.offs || f.off || f.at || [[-300, 0]] };
  }
  if (src.arc) return { kind: 'arc', ...src.arc };
  if (sp.offs || sp.offsets) return { kind: 'offs', offs: sp.offs || sp.offsets };
  return null;
}

function layoutShips(w, m, sp, n, P, at, rng, each) {
  const cx = P.x + P.dx, cy = P.y + P.dy, Y = layoutOf(sp);
  if (Y && Y.kind === 'circle') {
    const C = Y, R = num(C.r, 900), dir = C.dir || 1;
    const speed = C.speedOfPlayer != null ? C.speedOfPlayer * playerVmax(w) : C.speed ?? sp.speed ?? null;
    const an = anchorOf(w, m, at), a0 = rng() * TAU;
    for (let i = 0; i < n; i++) {
      const ai = a0 + (i / n) * TAU, pts = [];
      for (let k = 1; k <= 12; k++) { const b = ai + dir * (k / 12) * TAU; pts.push(followAnchor(w, m, an, P.dx + Math.cos(b) * R, P.dy + Math.sin(b) * R)); }
      const route = [];
      for (let lap = 0; lap < 24; lap++) for (const q of pts) route.push(q);
      each(i, cx + Math.cos(ai) * R, cy + Math.sin(ai) * R, ai + dir * Math.PI / 2, { route: sp.sentry ? null : route, sentry: pts, speed });
    }
    return;
  }
  if (Y && Y.kind === 'line') {
    const pa = livePoint(w, m, Y.ends[0]), pb = livePoint(w, m, Y.ends[1]);
    const S = { x: 0, y: 0, vx: 0, vy: 0 };
    missionAnchor(w, m, at, S);
    const dx = pb.x - pa.x, dy = pb.y - pa.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, gap = num(Y.gap, 600);
    // ships start at `at` and line up toward the far end, each heading for the far end first
    const t0 = clamp((S.x - pa.x) * ux + (S.y - pa.y) * uy, 0, len), toB = t0 < len / 2;
    const speed = sp.speed != null ? byLevel(sp.speed, levelOf(m)) : null;
    for (let i = 0; i < n; i++) {
      const t = clamp(t0 + (toB ? 1 : -1) * i * gap, 0, len), route = [];
      for (let k = 0; k < 24; k++) route.push((k % 2 === 0) === toB ? pb : pa);
      each(i, pa.x + ux * t, pa.y + uy * t, Math.atan2(toB ? uy : -uy, toB ? ux : -ux), { route, speed });
    }
    return;
  }
  if (Y && Y.kind === 'follow') {
    const lead = firstTagged(w, m, String(Y.of || '').replace(/^@/, ''));
    const offs = Y.offs;
    for (let i = 0; i < n; i++) {
      const [fwd, side] = offs[i % offs.length];
      if (lead && lead.stations) {
        const pt = followShip(w, m, lead, fwd, side);
        each(i, pt.x, pt.y, lead.a, { sentry: [pt], home: pt, homeR: 120 });
      } else each(i, cx + fwd, cy + side, null, {});
    }
    return;
  }
  if (Y && Y.kind === 'arc') {
    const { r: R = 1700, gap = 0.55, sweep = 0.2 } = Y, p = w.player, an = anchorOf(w, m, at);
    const mid = p ? Math.atan2(p.y - P.y, p.x - P.x) : Math.atan2(P.uy, P.ux);
    for (let i = 0; i < n; i++) {
      const a = mid + (i - (n - 1) / 2) * gap;
      const pts = [followAnchor(w, m, an, Math.cos(a - sweep) * R, Math.sin(a - sweep) * R), followAnchor(w, m, an, Math.cos(a + sweep) * R, Math.sin(a + sweep) * R)];
      each(i, P.x + Math.cos(a) * R, P.y + Math.sin(a) * R, a + Math.PI / 2, { sentry: pts, speed: Y.speed ?? null });
    }
    return;
  }
  if (Y && Y.kind === 'offs') {
    for (let i = 0; i < n; i++) { const o = Y.offs[i % Y.offs.length], [dx, dy] = outTan(P, o[0], o[1]); each(i, cx + dx, cy + dy, null, {}); }
    return;
  }
  const spread = n > 1 ? num(byLevel(sp.spread, levelOf(m)), 260) : 0, ph = rng() * TAU;
  for (let i = 0; i < n; i++) {
    const a = ph + (i / n) * TAU + rng.range(0, 0.6);
    each(i, cx + Math.cos(a) * spread, cy + Math.sin(a) * spread, null, {});
  }
}

function headingFor(w, sp, x, y, P, rng) {
  const p = w.player, face = sp.face;
  if (typeof face === 'number') return Math.atan2(P.uy, P.ux) + face;
  if (face === 'out') return Math.atan2(P.uy, P.ux);
  if (face === 'tangent') return Math.atan2(P.uy, P.ux) + Math.PI / 2;
  if (p) return Math.atan2(p.y - y, p.x - x);
  return rng() * TAU;
}

function spawnShips(w, m, sp, types, stageIdx, rng, ids) {
  if (!types.length) return;
  const L = clamp(levelFor(m, sp) + num(sp.lv, 0), 1, 8);
  const faction = factionOf(m, sp.faction);
  const team = sp.sentry ? 'N' : sp.team || 'E';
  const at = atOf(m, sp);
  const P = centreOf(w, m, sp, at);
  const an = anchorOf(w, m, at);
  const spec = { ...sp, _n: types.length };
  layoutShips(w, m, spec, types.length, P, at, rng, (i, x, y, a, lay) => {
    const head = Number.isFinite(sp.a) ? sp.a : sp.face != null || a == null ? headingFor(w, sp, x, y, P, rng) : a;
    if (sp.asleep) lay.anchor = offsetAnchor(w, an, x - P.x, y - P.y);
    const s = spawnOne(w, m, spec, types[i], faction, team, x, y, head, stageIdx, L, i, lay);
    ids.push(s.id);
  });
}

// ---------------------------------------------------------------- structures (30 2.3, 20 3.6)

const GARRISON = (L) => (L >= 7 ? [4, 3] : L >= 5 ? [3, 2] : [2, 1]);

function structOne(w, m, sp, type, faction, team, an, P, dx, dy, stageIdx, L, i) {
  const lay = { anchor: offsetAnchor(w, an, dx, dy), home: null };
  return spawnOne(w, m, { ...sp, mode: sp.mode || 'guard' }, type, faction, team, P.x + dx, P.y + dy,
    Math.atan2(dy || P.uy, dx || P.ux), stageIdx, L, i, lay);
}

function spawnStruct(w, m, sp, stageIdx, rng, ids) {
  const L = clamp(levelFor(m, sp) + num(sp.lv, 0), 1, 8);
  const faction = factionOf(m, sp.faction);
  const team = sp.sentry ? 'N' : sp.team || 'E';
  const at = atOf(m, sp);
  const P = centreOf(w, m, sp, at), an = anchorOf(w, m, at);
  if (sp.struct === 'outpost') {
    const host = structOne(w, m, sp, 'outpost', faction, team, an, P, P.dx, P.dy, stageIdx, L, 0);
    ids.push(host.id);
    const [dg, dt] = GARRISON(L);
    let gens = byLevel(sp.gens, L), turrets = byLevel(sp.turrets, L);
    if (sp.garrison === 'default') { gens = gens ?? dg; turrets = turrets ?? dt; }
    gens = num(gens, 0);
    const ph = rng() * TAU, gsp = { faction: sp.faction, team, tag: 'gen', noScrap: sp.noScrap, name: 'Shield Generator' };
    for (let i = 0; i < gens; i++) {
      const a = ph + (i / gens) * TAU;
      const g = structOne(w, m, gsp, 'gen', faction, team, an, P, P.dx + Math.cos(a) * 220, P.dy + Math.sin(a) * 220, stageIdx, L, i);
      g.host = host.id;
      ids.push(g.id);
    }
    host.gens0 = gens;
    host.barrier = gens > 0;
    const offs = Array.isArray(turrets) ? turrets : null, nt = offs ? offs.length : num(turrets, 0), tph = rng() * TAU;
    const tsp = { faction: sp.faction, team: sp.team, tag: sp.turretTag || 'turret', noScrap: sp.noScrap, spar: sp.spar, ...(sp.turretFlags || {}) };
    for (let i = 0; i < nt; i++) {
      let dx, dy;
      if (offs) [dx, dy] = outTan(P, offs[i][0], offs[i][1]); else { const a = tph + (i / nt) * TAU; dx = Math.cos(a) * 300; dy = Math.sin(a) * 300; }
      ids.push(structOne(w, m, tsp, 'turret', faction, tsp.sentry ? 'N' : team, an, P, P.dx + dx, P.dy + dy, stageIdx, L, i).id);
    }
    return;
  }
  // standalone turrets or generators: [out, tangent] offsets, or a ring of radius `spread`
  const offs = sp.offs || sp.offsets || (Array.isArray(sp.turrets) ? sp.turrets : null);
  const n = offs ? offs.length : num(byLevel(sp.n, L), 1), R = num(byLevel(sp.spread, L), n > 1 ? 300 : 0), ph = rng() * TAU;
  for (let i = 0; i < n; i++) {
    let dx, dy;
    if (offs) [dx, dy] = outTan(P, offs[i][0], offs[i][1]); else { const a = ph + (i / n) * TAU; dx = Math.cos(a) * R; dy = Math.sin(a) * R; }
    ids.push(structOne(w, m, sp, sp.struct, faction, team, an, P, P.dx + dx, P.dy + dy, stageIdx, L, i).id);
  }
}

// ---------------------------------------------------------------- props (30 2.2)

function spawnProps(w, m, sp, stageIdx, rng, pids) {
  const kind = sp.prop, L = levelOf(m);
  const tags = sp.tag == null ? [] : Array.isArray(sp.tag) ? sp.tag.slice() : [sp.tag];
  const base = { kind, missionId: m.uid, stage: stageIdx, tag: tags[0] ?? null, tags };
  if (kind === 'beacon') {
    const refs = Array.isArray(sp.at) ? sp.at : [atOf(m, sp)];
    refs.forEach((ref, i) => {
      pids.push(addProp(w, { ...base, anchor: anchorOf(w, m, ref), skin: sp.skin || 'buoy', r: sp.r ?? 60,
        n: refs.length > 1 ? i + 1 : num(sp.n, 0), label: sp.label ?? null, state: sp.state || 'idle' }).id);
    });
    return;
  }
  const at = atOf(m, sp);
  const P = centreOf(w, m, sp, at), an = offsetAnchor(w, anchorOf(w, m, at), P.dx, P.dy);
  let n = num(byLevel(sp.n, L), 1);
  if (sp.popped != null && m.keep && m.keep.popped) n = num(byLevel(sp.popped, L), n);
  if (kind === 'zone') {
    pids.push(addProp(w, { ...base, anchor: an, skin: sp.skin || 'glitter', r: sp.r ?? 900, litR: sp.litR || 0, dur: sp.dur || sp.secs || 0 }).id);
    return;
  }
  if (kind === 'rock') {
    const R = num(sp.r, 700), size = sp.size || [18, 40], speed = sp.speed || [40, 90];
    for (let i = 0; i < n; i++) {
      const a = rng() * TAU, d = Math.sqrt(rng()) * R * 0.95, v = rng.range(speed[0], speed[1]), va = rng() * TAU;
      pids.push(addProp(w, { ...base, anchor: an, ox: Math.cos(a) * d, oy: Math.sin(a) * d, r: rng.range(size[0], size[1]),
        speed: v, circleR: R, dvx: Math.cos(va) * v, dvy: Math.sin(va) * v }).id);
    }
    return;
  }
  // pickups
  const hidden = num(byLevel(sp.hidden, L), 0), D = { dvx: 0, dvy: 0 };
  if (sp.orbit) {
    const pl = planetById(w, an.orbit || an.a) || planetById(w, m.giverPlanet);
    const alt = sp.orbit.alt || [250, 700];
    for (let i = 0; i < n; i++) {
      const r = pl.radius + (n > 1 ? alt[0] + ((alt[1] - alt[0]) * i) / (n - 1) : alt[0]);
      pids.push(addProp(w, { ...base, skin: sp.skin || 'egg', r: sp.r ?? MT.pickupR, orbit: { planet: pl.id, r, ang0: rng() * TAU },
        hidden: i < hidden, value: sp.value || 0, runaway: !!sp.runaway }).id);
    }
    return;
  }
  const scatter = num(sp.scatter, 300), order = [];
  for (let i = 0; i < n; i++) order.push(i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
  const hid = new Set(order.slice(0, hidden)), toss = num(sp.over, 0);
  // tossed out of a ship: each one leaves the hull's rim in turn and slides out to its spot over the toss time
  const src = toss > 0 && typeof at === 'string' && at.charCodeAt(0) === 64 ? firstTagged(w, m, at.slice(1)) : null;
  const rim = toss > 0 ? ((src && src.radius) || 30) + 30 : 0;
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, d = Math.max(rim, Math.sqrt(rng()) * scatter), ox = Math.cos(a) * d, oy = Math.sin(a) * d;
    if (sp.drift) driftVel(rng, sp.drift, D); else { D.dvx = 0; D.dvy = 0; }
    const o = { ...base, anchor: an, cx: 0, cy: 0, skin: sp.skin || 'crate', r: sp.r ?? MT.pickupR, drift: sp.drift || 0, scatter,
      hidden: hid.has(i), runaway: !!sp.runaway, value: sp.value || 0, life: sp.life || 0 };
    if (toss > 0) {
      Object.assign(o, { ox: Math.cos(a) * rim, oy: Math.sin(a) * rim, tx: ox, ty: oy, tossT: toss * (0.3 + (0.7 * (i + 1)) / n), ddx: D.dvx, ddy: D.dvy, dvx: 0, dvy: 0 });
    } else Object.assign(o, { ox, oy, dvx: D.dvx, dvy: D.dvy });
    pids.push(addProp(w, o).id);
  }
}

// ---------------------------------------------------------------- the entry point

// Spawns a list of specs for stage stageIdx with the layout rng. Returns the ids of the ships it made; every ship
// id goes into m.rt.ids and every prop id into m.rt.props.
export function spawnSpecs(w, m, specs, stageIdx = m.stage, rng = (m.rt && m.rt.lrng) || w.rng) {
  const ids = [];
  if (!specs || !m || !m.rt) return ids;
  const list = Array.isArray(specs) ? specs : [specs];
  for (const sp of list) {
    if (!sp || typeof sp !== 'object') continue;
    const L = levelFor(m, sp);
    if (!levelOk(sp, L)) continue;
    if (sp.ships) { for (const x of sp.ships) ids.push(...spawnSpecs(w, m, [{ faction: sp.faction, team: sp.team, at: sp.at, ...x }], stageIdx, rng)); continue; }
    if (sp.ship) {
      const ship = byLevel(sp.ship, L);
      const types = Array.isArray(ship) ? ship.slice() : typeof ship === 'string' ? new Array(Math.max(0, num(byLevel(sp.n, L), 1) | 0)).fill(ship) : [];
      spawnShips(w, m, sp, types, stageIdx, rng, ids);
    } else if (sp.squad) {
      let types = missionSquad(w, m, sp.squad, factionOf(m, sp.faction), sp.minK);
      if (!types.length && sp.atLeast) types = [typeof sp.atLeast === 'string' ? sp.atLeast : 'scout'];
      spawnShips(w, m, sp, types, stageIdx, rng, ids);
    } else if (sp.struct) spawnStruct(w, m, sp, stageIdx, rng, ids);
    else if (sp.prop) spawnProps(w, m, sp, stageIdx, rng, m.rt.props);
  }
  for (const id of ids) m.rt.ids.add(id);
  return ids;
}

// ---------------------------------------------------------------- per tick (D15)

// Anchored ships (structures, and sleepers until they wake) sit at their anchor; an outpost's barrier lasts while
// any of its generators lives (30 2.3), then drops for good with a shieldPop.
export function placeStructures(w, m) {
  const ships = w.ships;
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (s.missionId !== m.uid || !s.alive) continue;
    if (s.anchor && (s.immovable || s.asleep)) {
      anchorPos(w, s.anchor, VP);
      s.x = VP.x; s.y = VP.y; s.vx = VP.vx; s.vy = VP.vy;
    }
    if (s.barrier && s.gens0 > 0) {
      let live = 0;
      for (let j = 0; j < ships.length; j++) { const g = ships[j]; if (g.host === s.id && g.alive && !g.gone) live++; }
      if (!live) { s.barrier = false; emit(w, { type: 'shieldPop', ship: s }); }
    }
  }
}

// Station label for the {STATION} token (zap).
export const STATION_LABEL = Object.freeze({ helm: 'HELM', engine: 'ENGINE', reactor: 'REACTOR', guns: 'MAIN GUN', heavy: 'HEAVY' });
export const stationLabel = (s, id) => (stationOf(s, id) ? STATION_LABEL[id] || id.toUpperCase() : null);
