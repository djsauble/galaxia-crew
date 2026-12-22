// Enemy and NPC ships: one ship from the archetype tables, a ring of them, and squad lists (20 3.1, 6.2).
import { TAU, clamp } from './util.js';
import { FACTIONS } from './data.js';
import { stationOf } from './core.js';
import { ARCH, FLEET, LEVEL, THREAT, AI_TECH, fleetTech } from './fleetdata.js';
import { HULLS, partsOf } from './hulldata.js';
import { MT, SQUADS } from './missiondata.js';
import { makeShip } from './ships.js';
import { makeAI, shareFor, initFlagship } from './ai.js';
import { fitShip } from './fp.js';

// A turret reaches min(800, its gun's reach) (20 3.6); an outpost always 700.
const TURRET_RANGE = { plasma: 800, disint: 620, bubble: 570, storm: 520, scrap: 300 };
const NAME = { scout: 'Scout', fighter: 'Fighter', bulwark: 'Bulwark', freighter: 'Freighter', turret: 'Turret', outpost: 'Outpost', gen: 'Shield Generator' };
// Mission flags (30 2.1) that ride from `extra` onto the ship untouched.
const FLAGS = ['floor', 'capture', 'disabled', 'spar', 'yield', 'asleep', 'flareSafe', 'passive', 'aim', 'hunter', 'thief', 'harmless', 'sentry', 'carry', 'skin'];

// The hull record an NPC model flies with (20 3.1): shared and frozen per model, like HULLS.
const HULL = new Map();
function hullRec(model, A) {
  const key = `${model}|${A.radius}`;
  let h = HULL.get(key);
  if (!h) HULL.set(key, (h = Object.freeze({ id: model, cls: A.cls, radius: A.radius, K: A.K, ...partsOf(model, A.radius) })));
  return h;
}

const modelOf = (A, type, faction) => (A.model === 'class2' ? `${faction}2` : A.model === 'class3' ? `${faction}3` : A.model === 'small' ? `${type}_${faction}` : A.model);

// spawnShip(w, type, faction, team, x, y, level, extra) -> ship (20 3.1). extra carries mission multipliers
// (hpMul, shieldMul, dmgMul), boss (a frigate becomes a named captain), the AI's mode, home, homeR, dest,
// route, speed, group, dir and phase, a starting hull fraction (hull), latched stations (latch), anchor,
// heading (a), name, tag (string or list), missionId, stage, and the mission flags of 30 2.1.
export function spawnShip(w, type, faction, team, x, y, level = 1, extra = {}) {
  const A = ARCH[type], F = FLEET[faction];
  if (!A) throw new Error(`spawnShip: unknown archetype '${type}'`);
  if (!F) throw new Error(`spawnShip: unknown faction '${faction}'`);
  const L = clamp((level | 0) || 1, 1, 8);
  const captain = type === 'frigate' && !!extra.boss;
  const model = modelOf(A, type, faction);
  const struct = !!A.structure;
  const tech = fleetTech(type, faction, L, captain);
  const hp = LEVEL.hp[L - 1], dmg = LEVEL.dmg[L - 1], xd = extra.dmgMul || 1;

  let style = A.ai ? A.ai.style : null, base = style;
  if (style === 'faction') { style = type === 'flagship' ? 'boss' : F.style; base = F.style; }
  const mode = extra.mode || (extra.asleep ? 'asleep' : extra.disabled ? 'disabled' : extra.sentry ? 'sentry'
    : extra.thief ? 'thief' : extra.hunter ? 'hunt' : 'patrol');
  const ai = A.ai ? makeAI(w, {
    type, style, base, burst: A.ai.burst, err: A.ai.err * F.err, mode, x, y, level: L,
    home: extra.home || (mode === 'hunt' ? w.player : null), homeR: extra.homeR, dest: extra.dest, route: extra.route,
    speed: extra.speed, group: extra.group, dir: extra.dir, phase: extra.phase,
  }) : null;

  const flags = {};
  for (const k of FLAGS) if (extra[k] !== undefined) flags[k] = extra[k];
  if (flags.capture && flags.floor == null) flags.floor = MT.markFloor; // marks are forgiving (30 1.6)

  const tags = Array.isArray(extra.tag) ? [...extra.tag] : extra.tag ? [extra.tag] : [];
  const a = extra.a ?? w.rng.range(0, TAU);
  const s = makeShip(w, {
    type, model, hull: hullRec(model, A), cls: A.cls, K: A.K, faction, team,
    name: extra.name || `${FACTIONS[faction].short} ${A.model === 'class2' || A.model === 'class3' ? HULLS[model].name : NAME[type]}`,
    tag: tags[0] ?? null, tags, isPlayer: false, boss: captain || type === 'flagship',
    x, y, vx: extra.vx || 0, vy: extra.vy || 0, a, radius: A.radius,
    maxHp: Math.round(A.hp * F.hp * hp * (captain ? 1.3 : 1) * (extra.hpMul || 1)),
    shCapBase: Math.round(A.shield * F.shield * hp * (extra.shieldMul || 1)),
    armor: Math.min(0.6, A.armor + F.armor),
    // structures keep their own tracking rates (20 5.5); everything else takes the fleet's handling
    accel: A.accel * (struct ? 1 : F.accel), turn: A.turn * (struct ? 1 : F.turn), vmax: A.vmax * (struct ? 1 : F.vmax),
    tech, dmgMul: A.dmgMul * F.dmg * dmg * xd, heavyMul: A.heavyMul || 1, ramMul: (A.ramMul || 1) * dmg * xd,
    perk: null, radarBonus: 0, livery: extra.livery ?? null,
    bounty: Math.round(A.bounty * F.bounty * LEVEL.bounty[L - 1]) * (captain ? 2 : 1), noBounty: !!extra.noBounty,
    immovable: struct, anchor: extra.anchor ?? null, oneArc: !!A.flags.oneArc, aimLine: !!A.flags.aimLine,
    range: type === 'turret' ? TURRET_RANGE[tech.gun.id] || 800 : type === 'outpost' ? 700 : 0,
    shareTarget: A.flags.oneArc ? null : shareFor(type, faction, mode),
    ai, flags, missionId: extra.missionId ?? null, stage: extra.stage ?? null,
  });
  if (extra.hull != null) s.hp = Math.max(1, Math.round(s.maxHp * clamp(extra.hull, 0, 1)));
  if (extra.latch) {
    for (const id of Object.keys(extra.latch)) {
      const st = stationOf(s, id);
      if (st && extra.latch[id] === 'off') { st.integ = 0; st.offline = true; st.latched = true; }
    }
  }
  // hunters are capped below the crew's top speed so engine power outruns them (30 2.1)
  if (extra.hunter && w.player && w.player.hull) s.vmax = Math.min(s.vmax, MT.hunterSpeed * w.player.hull.vmax);
  if (type === 'flagship') {
    // the flagship's maneuver runs on its own cooldown (10 §7: Destiny 18 s, Big Hug 12, Mountain King 14, Kraken 15)
    const k = AI_TECH.flagship[faction];
    if (k && s.ai && s.tech.drive && s.maneuver.cooldown > 0) {
      s.ai.manCd0 = k.manCd;
      if (k.blinkDist) s.ai.blinkDist = k.blinkDist; // the Destiny's 500 u BLINK (gadgets.js jumps it, ai.js aims it)
      s.maneuver.cooldown = k.manCd; s.maneuver.charge = k.manCd * s.maneuver.charges;
    }
    initFlagship(s); // after the starting hull and the cooldown: phase 3 shortens it
  }
  fitShip(w, s);
  return s;
}

// A ring of ships around (cx, cy). The ring shares one heavy-token group, one side (dir) and mob slots spread
// evenly round the target (20 5.1, 5.3).
export function spawnGroup(w, types, faction, team, cx, cy, level, extra = {}, spread = 260) {
  const out = [], n = types.length;
  if (!n) return out;
  const group = extra.group ?? `grp:${w.nextId}`;
  const dir = extra.dir ?? w.rng.sign(), ph = w.rng.range(0, TAU);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + w.rng.range(0, 0.6), r = n > 1 ? spread : 0;
    out.push(spawnShip(w, types[i], faction, team, cx + Math.cos(a) * r, cy + Math.sin(a) * r, level,
      { ...extra, group, dir, phase: extra.phase ?? ph + (i / n) * TAU }));
  }
  return out;
}

// Row k of a squad shape (30 1.12) after the fleet substitutions of 20 6.2. k <= 0 is empty; k > 8 is row 8.
export function buildSquad(shape, k, faction) {
  const rows = SQUADS[shape];
  if (!rows || !(k > 0)) return [];
  const row = [...rows[Math.min(Math.ceil(k), rows.length) - 1]];
  if (faction === 'plush') { // the last frigate of a row with two or more becomes two fighters (cute chaos)
    const i = row.lastIndexOf('frigate');
    if (i >= 0 && row.indexOf('frigate') !== i) row.splice(i, 1, 'fighter', 'fighter');
  } else if (faction === 'pirates') { // pirates do not stand still for anyone
    for (let i = 0; i < row.length; i++) if (row[i] === 'bulwark') row[i] = 'frigate';
  }
  return row;
}

export function squadThreat(types) {
  let n = 0;
  for (const t of types) n += THREAT[t] || 0;
  return n;
}
