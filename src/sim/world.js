// World simulation: bodies, ships, weapons, damage, AI. Pure logic, no DOM.
import { TAU, clamp, angDiff, makeRng, localToWorld } from './util.js';
import { FACTIONS, PLANETS, SUN, WORLD_R, BELT, PLANET_G, PLANET_SPEED, SOI_MULT, HULLS, WEAPONS, POWER, TUNE } from './data.js';

export const DT = 1 / 60;

// ---------------------------------------------------------------- world

export function createWorld(seed = 1) {
  const rng = makeRng(seed);
  const w = {
    t: 0, rng, nextId: 1,
    bodies: [], planets: [], asteroids: [],
    ships: [], shots: [], missiles: [], decoys: [], beams: [],
    events: [], kills: [], provoked: [],
    player: null, c: null, dialog: null,
  };
  w.sun = { id: 'sun', kind: 'sun', name: 'The Sun', x: 0, y: 0, radius: SUN.radius, mu: SUN.mu, soi: Infinity };
  w.bodies.push(w.sun);
  for (const p of PLANETS) {
    const b = { ...p, kind: 'planet', mu: PLANET_G * p.radius * p.radius, soi: p.radius * SOI_MULT, w: PLANET_SPEED / p.orbitR, x: 0, y: 0 };
    w.bodies.push(b);
    w.planets.push(b);
  }
  // The belt turns as one piece with the pirate rock inside it, leaving a clear harbour around the rock.
  const rock = w.planets.find((p) => p.id === 'scallywag');
  for (let i = 0; i < BELT.count; i++) {
    const orbitR = rng.range(BELT.inner, BELT.outer);
    const ang0 = rock.ang0 + 0.2 + ((i + rng.range(0, 0.6)) / BELT.count) * (TAU - 0.4);
    w.asteroids.push({ id: 'a' + i, orbitR, ang0, w: rock.w, radius: rng.range(28, 75), x: 0, y: 0, seed: rng.int(0, 9999) });
  }
  updateBodies(w);
  return w;
}

export function bodyPosAt(b, t) {
  if (!b.orbitR) return { x: 0, y: 0 };
  const a = b.ang0 + b.w * t;
  return { x: Math.cos(a) * b.orbitR, y: Math.sin(a) * b.orbitR };
}

export function bodyVel(b, t) {
  if (!b.orbitR) return { x: 0, y: 0 };
  const a = b.ang0 + b.w * t;
  const v = b.w * b.orbitR;
  return { x: -Math.sin(a) * v, y: Math.cos(a) * v };
}

function updateBodies(w) {
  for (const b of w.planets) { const p = bodyPosAt(b, w.t); b.x = p.x; b.y = p.y; }
  for (const b of w.asteroids) { const p = bodyPosAt(b, w.t); b.x = p.x; b.y = p.y; }
}

export function planetById(w, id) {
  return w.planets.find((p) => p.id === id);
}

// Gravity felt by the player ship, KSP-style "patched conics": inside a planet's sphere of
// influence only that planet pulls (plus the planet's own orbital acceleration, so parking
// orbits stay put while the planet moves); everywhere else only the sun pulls.
export function gravityAt(w, x, y, t, out) {
  for (const b of w.planets) {
    let bx = b.x, by = b.y;
    if (t !== w.t) { const p = bodyPosAt(b, t); bx = p.x; by = p.y; }
    const dx = bx - x, dy = by - y;
    if (Math.abs(dx) > b.soi || Math.abs(dy) > b.soi) continue;
    const d2 = dx * dx + dy * dy;
    if (d2 > b.soi * b.soi || d2 < 1) continue;
    const d = Math.sqrt(d2);
    const g = b.mu / Math.max(d2, b.radius * b.radius);
    out.x = (dx / d) * g - b.w * b.w * bx;
    out.y = (dy / d) * g - b.w * b.w * by;
    return out;
  }
  const d2 = x * x + y * y, d = Math.sqrt(d2);
  if (d < 1) { out.x = 0; out.y = 0; return out; }
  const g = SUN.mu / Math.max(d2, SUN.radius * SUN.radius);
  out.x = (-x / d) * g; out.y = (-y / d) * g;
  return out;
}

// Coasting path (no thrust) used for the helm's dashed trajectory line.
export function predictPath(w, s, seconds, steps) {
  const pts = [];
  const g = { x: 0, y: 0 };
  let x = s.x, y = s.y, vx = s.vx, vy = s.vy, t = w.t;
  const h = seconds / steps;
  let hit = null;
  for (let i = 0; i < steps && !hit; i++) {
    gravityAt(w, x, y, t, g);
    vx += g.x * h; vy += g.y * h;
    x += vx * h; y += vy * h; t += h;
    for (const b of w.bodies) {
      const p = b.orbitR ? bodyPosAt(b, t) : b;
      if (Math.hypot(p.x - x, p.y - y) < b.radius + s.radius) { hit = b; break; }
    }
    pts.push({ x, y });
  }
  return { pts, hit };
}

export function emit(w, ev) { w.events.push(ev); }
export function say(w, text, tone = 'info', role = 'all') { w.events.push({ type: 'msg', text, tone, role }); }

export function hostile(a, b) {
  return (a === 'P' && b === 'E') || (a === 'E' && b === 'P');
}

// ---------------------------------------------------------------- ships

export const PRESETS = {
  scout: { hull: 'scout', weapons: ['plasma'], ai: { style: 'strafe', range: 380, burst: [0.7, 1.4], err: 0.17 }, bounty: 8 },
  tri: { hull: 'tricannon', weapons: ['plasma'], ai: { style: 'strafe', range: 460, burst: [0.8, 1.5], err: 0.14 }, hpMul: 0.8, bounty: 15 },
  destroyer: { hull: 'destroyer', weapons: null, ai: { style: 'broadside', range: 500, burst: [1.1, 1.7], err: 0.13 }, hpMul: 0.8, bounty: 25 },
  freighter: { hull: 'freighter', weapons: ['plasma'], ai: { style: 'haul', range: 500, burst: [0.5, 2.2], err: 0.25 }, bounty: 30 },
  dread: { hull: 'dreadnought', weapons: null, ai: { style: 'broadside', range: 600, burst: [1.6, 1.3], err: 0.1 }, hpMul: 3.0, shieldMul: 1.8, scale: 1.25, bounty: 150, boss: true },
};

const FACTION_LOADOUT = {
  destroyer: { men: ['disint', 'plasma'], plush: ['missile', 'nano'], fantasy: ['plasma', 'ram'], pirates: ['plasma', 'ram'] },
  dread: { men: ['disint', 'plasma', 'missile'], plush: ['missile', 'nano', 'plasma'], fantasy: ['plasma', 'ram', 'missile'], pirates: ['plasma', 'ram', 'missile'] },
};

function makeStations(hull, scale, nSlots) {
  const st = [];
  const add = (id, kind, p, slot) => st.push({ id, kind, slot, lx: p[0] * scale, ly: p[1] * scale, integ: 100, offline: false });
  add('helm', 'helm', hull.helm);
  add('engine', 'engine', hull.engine);
  add('reactor', 'reactor', hull.reactor);
  for (let i = 0; i < nSlots; i++) add('w' + i, 'weapon', hull.mounts[i % hull.mounts.length], i);
  return st;
}

export function makeShip(w, o) {
  const hull = HULLS[o.hull];
  const scale = o.scale || 1;
  const nSlots = o.slots ? o.slots.length : hull.mounts.length;
  const s = {
    id: w.nextId++, hullId: hull.id, hull, scale,
    faction: o.faction, team: o.team || 'N', name: o.name || hull.name,
    x: o.x || 0, y: o.y || 0, vx: o.vx || 0, vy: o.vy || 0, a: o.a || 0,
    radius: hull.radius * scale,
    isPlayer: !!o.isPlayer, boss: !!o.boss, alive: true,
    maxHp: 1, hp: 1, maxShieldBase: 1, maxShield: 1, shield: 1,
    shieldMode: o.shieldMode || FACTIONS[o.faction]?.shield || 'E', shieldDelay: 0,
    accel: hull.accel, vmax: hull.vmax, turn: hull.turn,
    hpMul: o.hpMul || 1, shieldMul: o.shieldMul || 1, dmgMul: o.dmgMul || 1,
    up: o.up || null,
    power: { ...POWER.defaults }, pips: POWER.basePips, energy: 100,
    ammo: o.ammo || null,
    stations: makeStations(hull, scale, nSlots),
    slots: [],
    ctl: { heading: null, thrust: 0, brake: 0, aim: o.a || 0, slot: 0, sub: null, targetId: null, repair: null },
    ramT: 0, stun: 0, invuln: 0, hitFlash: 0, lastHitT: -99, lastHitType: null, thrusting: 0,
    warp: 0, bumpCd: 0,
    ai: null, questId: o.questId || null, bounty: o.bounty || 0, tag: o.tag || null,
  };
  const weapons = o.slots || [];
  for (let i = 0; i < nSlots; i++) s.slots.push({ weapon: weapons[i] || null, cd: 0, want: false, aim: null, sub: null });
  refreshStats(s);
  s.hp = s.maxHp; s.shield = s.maxShield;
  w.ships.push(s);
  return s;
}

// Recompute hull-derived stats (call after upgrades change).
export function refreshStats(s) {
  const h = s.hull, up = s.up || {};
  s.maxHp = Math.round(h.hp * s.hpMul * (1 + 0.3 * (up.hull || 0)));
  s.maxShieldBase = Math.round(h.shield * s.shieldMul * (1 + 0.3 * (up.shield || 0)));
  const e = 1 + 0.12 * (up.engine || 0);
  s.accel = h.accel * e; s.vmax = h.vmax * e; s.turn = h.turn;
  s.pips = POWER.basePips + (up.reactor || 0);
  s.maxShield = s.maxShieldBase * (s.isPlayer ? shieldPowerMul(s) : 1);
  if (s.hp > s.maxHp) s.hp = s.maxHp;
}

export const gunsRegen = (s) => 6 + 9 * s.power.guns;
export const gunsDmgMul = (s) => 0.7 + 0.15 * s.power.guns;
export const engineMul = (s) => 0.55 + 0.225 * s.power.engines;
export const shieldPowerMul = (s) => 0.6 + 0.2 * s.power.shields;
export const shieldRegen = (s) => 2 + 4 * s.power.shields;
export const radarRange = (s) => 1300 + 600 * s.power.radar;
export const warpRate = (s) => 1.5 + 1.5 * s.power.engines;

export function station(s, kind) {
  return s.stations.find((st) => st.kind === kind);
}

export function spawnShip(w, type, faction, team, x, y, level = 1, extra = {}) {
  const p = PRESETS[type];
  const weapons = p.weapons || FACTION_LOADOUT[type][faction];
  const lv = Math.max(0, level - 1);
  const s = makeShip(w, {
    hull: p.hull, faction, team, x, y, a: extra.a ?? w.rng.range(0, TAU),
    slots: weapons, scale: p.scale, boss: p.boss,
    hpMul: (p.hpMul || 1) * (1 + 0.08 * lv) * (extra.hpMul || 1),
    shieldMul: (p.shieldMul || 1) * (1 + 0.08 * lv),
    dmgMul: (1 + 0.06 * lv) * (extra.dmgMul || 1),
    bounty: Math.round(p.bounty * (1 + 0.15 * lv)),
    name: extra.name || `${FACTIONS[faction].short} ${HULLS[p.hull].name}`,
    questId: extra.questId, tag: extra.tag,
  });
  s.type = type;
  const style = weapons.includes('ram') && type === 'destroyer' ? 'charge' : p.ai.style;
  s.ai = {
    ...p.ai, style, mode: extra.mode || 'patrol', home: extra.home || null, homeR: extra.homeR || 500,
    dest: extra.dest || null, think: w.rng.range(0, 0.4), target: null, decoy: null,
    burstT: w.rng.range(0, 2), firing: false, aimErr: 0, dir: w.rng.sign(), phase: w.rng.range(0, TAU),
    breakT: 0, leaveT: 0,
  };
  if (style === 'charge') { s.ai.err = 0.22; s.ai.burst = [0.8, 1.9]; } // rammers are brawlers, not marksmen
  return s;
}

// ---------------------------------------------------------------- damage

export function damageShip(w, s, dmg, type, o = {}) {
  if (!s.alive || s.invuln > 0 || dmg <= 0) return 0;
  if (s.team === 'N' && o.fromPlayer) {
    // stray shots get a warning first; keep it up and they turn on you
    s.grudge = (s.grudge || 0) + dmg;
    if (s.grudge < (s.maxHp + s.maxShield) * 0.3) {
      if (!s.warned) { s.warned = true; w.events.push({ type: 'msg', text: `${s.name}: "Hey! Watch where you're shooting!"`, tone: 'warn', role: 'weapons' }); }
      return 0;
    }
    w.provoked.push(s);
  }
  const eff = type === 'N' ? 0.5 : s.shieldMode === type ? 1 : 0.5;
  const toShield = dmg * eff * (o.vsShield ?? 1);
  const absorbed = Math.min(s.shield, toShield);
  const frac = toShield > 0 ? (absorbed / toShield) * eff : 0;
  const hull = dmg * (1 - frac) * (o.vsHull ?? 1);
  s.shield -= absorbed;
  s.shieldDelay = s.isPlayer ? 3 - 0.5 * s.power.shields : 3;
  s.lastHitT = w.t; s.lastHitType = type;
  const hx = o.x ?? s.x, hy = o.y ?? s.y;
  if (absorbed > 0.01) w.events.push({ type: 'shield', x: hx, y: hy, ship: s, matched: eff === 1, player: s.isPlayer });
  if (hull > 0.01) {
    s.hp -= hull; s.hitFlash = 0.15;
    if (w.tally && s.isPlayer) w.tally[o.why || type] = (w.tally[o.why || type] || 0) + hull; // balance tooling
    w.events.push({ type: 'hit', x: hx, y: hy, dmg: hull, player: s.isPlayer, ship: s });
    const fr = s.isPlayer ? TUNE.stationFracPlayer : TUNE.stationFracAI;
    let loss = (hull / (s.maxHp * fr)) * 100 * (o.stationMul ?? 1);
    let st = null;
    if (o.sub) {
      const c = s.stations.filter((q) => q.kind === o.sub && !q.offline);
      st = c.length ? c[Math.floor(w.rng() * c.length)] : null;
    }
    if (!st) { st = s.stations[Math.floor(w.rng() * s.stations.length)]; loss *= 0.5; }
    hurtStation(w, s, st, loss);
    if (s.hp <= 0) killShip(w, s, o);
  }
  return hull;
}

function hurtStation(w, s, st, loss) {
  if (st.offline) return;
  st.integ -= loss; st.hitT = w.t;
  if (st.integ <= 0) {
    st.integ = 0; st.offline = true;
    w.events.push({ type: 'station', ship: s, st, off: true, player: s.isPlayer });
  }
}

export function killShip(w, s, o = {}) {
  if (!s.alive) return;
  s.alive = false; s.hp = 0;
  w.events.push({ type: 'boom', x: s.x, y: s.y, size: s.radius, ship: s, player: s.isPlayer });
  w.kills.push({ ship: s, byPlayerTeam: o.srcTeam === 'P', byPlayer: !!o.fromPlayer });
}

// ---------------------------------------------------------------- step

const G = { x: 0, y: 0 };

export function stepWorld(w, dt = DT) {
  w.t += dt;
  updateBodies(w);
  w.beams.length = 0;
  for (const s of w.ships) {
    if (!s.alive) continue;
    if (s.ai) updateAI(w, s, dt);
    updateShip(w, s, dt);
  }
  updateShots(w, dt);
  updateMissiles(w, dt);
  updateDecoys(w, dt);
  collideShips(w, dt);
  if (w.ships.some((s) => !s.alive || s.gone)) w.ships = w.ships.filter((s) => s.alive && !s.gone);
}

function updateShip(w, s, dt) {
  const ctl = s.ctl;
  if (s.stun > 0) { s.stun -= dt; ctl.thrust = 0; ctl.heading = null; for (const sl of s.slots) sl.want = false; }
  if (s.invuln > 0) s.invuln -= dt;
  if (s.hitFlash > 0) s.hitFlash -= dt;
  if (s.bumpCd > 0) s.bumpCd -= dt;

  // stations: auto-repair, engineer repair, come back online at 50%
  const hungry = s.isPlayer && w.c && w.c.rations <= 0;
  for (const st of s.stations) {
    let rate = TUNE.stationRegen * (hungry ? 0.5 : 1);
    if (ctl.repair === st.id) rate += TUNE.stationRepair;
    if (st.integ < 100 && (ctl.repair === st.id || w.t - (st.hitT || -9) > 2.5)) st.integ = Math.min(100, st.integ + rate * dt);
    if (st.offline && st.integ >= 50) {
      st.offline = false;
      w.events.push({ type: 'station', ship: s, st, off: false, player: s.isPlayer });
    }
  }
  const helmOk = !station(s, 'helm').offline;
  const engOk = !station(s, 'engine').offline;
  const reactorOk = !station(s, 'reactor').offline;

  // turning
  if (ctl.heading != null && helmOk) {
    const d = angDiff(s.a, ctl.heading);
    const step = s.turn * dt;
    s.a += clamp(d, -step, step);
  }
  const ca = Math.cos(s.a), sa = Math.sin(s.a);
  let thrust = engOk ? clamp(ctl.thrust, 0, 1) : 0;
  s.thrusting = thrust;

  if (s.isPlayer) {
    const em = engineMul(s);
    gravityAt(w, s.x, s.y, w.t, G);
    let ax = G.x, ay = G.y;
    let acc = s.accel * em * thrust;
    let vmax = s.vmax * (0.7 + 0.3 * em);
    if (s.ramT > 0) { acc += 520; vmax += 320; s.thrusting = 1; }
    ax += ca * acc; ay += sa * acc;
    s.vx += ax * dt; s.vy += ay * dt;
    if (thrust > 0 || s.ramT > 0) {
      // flight assist: bleed sideways drift so the ship goes where it points
      const lat = -s.vx * sa + s.vy * ca;
      const k = Math.min(1, 1.1 * dt * Math.max(thrust, s.ramT > 0 ? 1 : 0));
      s.vx += sa * lat * k; s.vy -= ca * lat * k;
    }
    let sp = Math.hypot(s.vx, s.vy);
    if (ctl.brake > 0 && sp > 0) {
      const dec = Math.min(sp, (engOk ? 170 : 60) * ctl.brake * dt);
      s.vx -= (s.vx / sp) * dec; s.vy -= (s.vy / sp) * dec; sp -= dec;
    }
    if (sp > vmax) {
      const k = 1 - Math.min(1, 2 * dt) * ((sp - vmax) / sp);
      s.vx *= k; s.vy *= k;
    }
    // power-driven systems
    s.maxShield = s.maxShieldBase * shieldPowerMul(s);
    if (s.shield > s.maxShield) s.shield = Math.max(s.maxShield, s.shield - 30 * dt);
    s.shieldDelay -= dt;
    if (s.shieldDelay <= 0 && reactorOk && s.shield < s.maxShield) s.shield = Math.min(s.maxShield, s.shield + shieldRegen(s) * dt);
    s.energy = Math.min(100, s.energy + gunsRegen(s) * dt);
    s.warp = Math.min(100, s.warp + (engOk ? warpRate(s) : 0) * dt);
    // engineer hull repair (the repair crew runs on snacks)
    if (ctl.repair === 'hull' && s.hp < s.maxHp && w.c) {
      const rate = w.c.rations > 0 ? TUNE.hullRepair : TUNE.hullRepair * 0.25;
      const add = Math.min(s.maxHp - s.hp, rate * dt);
      s.hp += add;
      if (w.c.rations > 0) {
        w.c.repairBank = (w.c.repairBank || 0) + add;
        if (w.c.repairBank >= TUNE.hullPerRation) { w.c.repairBank -= TUNE.hullPerRation; w.c.rations--; }
      }
    }
    collideBodies(w, s, dt);
  } else {
    // AI ships fly arcade-style: drag, no gravity
    let acc = s.accel * thrust;
    if (s.ramT > 0) acc += 240;
    const drag = s.accel / s.vmax;
    s.vx += (ca * acc - s.vx * drag) * dt;
    s.vy += (sa * acc - s.vy * drag) * dt;
    s.shieldDelay -= dt;
    if (s.shieldDelay <= 0 && reactorOk && s.shield < s.maxShield) s.shield = Math.min(s.maxShield, s.shield + 5 * dt);
    pushOutOfBodies(w, s);
  }
  if (s.ramT > 0) s.ramT -= dt;
  s.x += s.vx * dt; s.y += s.vy * dt;

  for (let i = 0; i < s.slots.length; i++) fireSlot(w, s, i, dt);
}

function collideBodies(w, s, dt) {
  // sun heat
  const ds = Math.hypot(s.x, s.y);
  if (ds < SUN.heatR) {
    const k = 1 - (ds - SUN.radius) / (SUN.heatR - SUN.radius);
    damageShip(w, s, (8 + 40 * clamp(k, 0, 1)) * dt, 'E', { why: 'sun', vsShield: 1 });
    s.sunWarn = true;
  } else s.sunWarn = false;
  if (ds > WORLD_R) {
    const k = (ds - WORLD_R) * 0.5 + 80;
    s.vx -= (s.x / ds) * k * dt; s.vy -= (s.y / ds) * k * dt;
    s.edgeWarn = true;
  } else s.edgeWarn = false;
  for (const list of [w.bodies, w.asteroids]) {
    for (const b of list) {
      const dx = s.x - b.x, dy = s.y - b.y;
      const rr = b.radius + s.radius * 0.8;
      if (Math.abs(dx) > rr || Math.abs(dy) > rr) continue;
      const d = Math.hypot(dx, dy);
      if (d >= rr || d < 0.001) continue;
      const nx = dx / d, ny = dy / d;
      const bv = b.orbitR ? bodyVel(b, w.t) : { x: 0, y: 0 };
      const rvx = s.vx - bv.x, rvy = s.vy - bv.y;
      const vn = rvx * nx + rvy * ny;
      s.x = b.x + nx * rr; s.y = b.y + ny * rr;
      if (vn < 0) {
        s.vx -= 1.45 * vn * nx; s.vy -= 1.45 * vn * ny;
        const imp = -vn;
        if (imp > 110) {
          damageShip(w, s, (imp - 110) * 0.1, 'K', { why: 'crash', x: s.x - nx * s.radius, y: s.y - ny * s.radius });
          w.events.push({ type: 'bump', x: s.x, y: s.y, player: true, hard: true });
        } else if (imp > 30) w.events.push({ type: 'bump', x: s.x, y: s.y, player: true });
      }
    }
  }
}

function pushOutOfBodies(w, s) {
  for (const b of w.bodies) {
    const dx = s.x - b.x, dy = s.y - b.y;
    const rr = b.radius + s.radius;
    const d = Math.hypot(dx, dy);
    if (d < rr && d > 0.001) { s.x = b.x + (dx / d) * rr; s.y = b.y + (dy / d) * rr; }
  }
}

// ---------------------------------------------------------------- weapons

function fireSlot(w, s, i, dt) {
  const slot = s.slots[i];
  if (slot.cd > 0) slot.cd -= dt;
  const wd = WEAPONS[slot.weapon];
  if (!wd || !slot.want) return;
  const st = s.stations[3 + i];
  if (st.offline) return;
  const player = s.isPlayer;
  const dmgMul = player ? gunsDmgMul(s) : TUNE.aiDmgMul * s.dmgMul;
  const m = localToWorld(s, st.lx, st.ly);
  const aim = slot.aim ?? s.ctl.aim;
  const sub = slot.sub ?? s.ctl.sub;
  const src = { srcTeam: s.team, fromPlayer: player };

  if (wd.kind === 'bolt') {
    if (slot.cd > 0) return;
    if (player) { if (s.energy < wd.energy) return; s.energy -= wd.energy; }
    slot.cd = 1 / wd.rate;
    const speed = player ? wd.speed : wd.speed * 0.72;
    const spread = s.hull.triple ? [-0.085, 0, 0.085] : [0];
    const dmg = wd.dmg * dmgMul * (s.hull.triple ? 0.5 : 1);
    for (const off of spread) {
      const a = aim + off;
      w.shots.push({
        x: m.x, y: m.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life: wd.range / speed,
        dmg, wd, team: s.team, sub, src, color: player ? wd.color : FACTIONS[s.faction].color,
      });
    }
    w.events.push({ type: 'shot', wid: wd.id, x: m.x, y: m.y, player });
  } else if (wd.kind === 'beam') {
    if (player) {
      const cost = wd.energy * dt;
      if (s.energy < cost || (s.energy < 6 && !slot.beamOn)) { slot.beamOn = false; return; }
      s.energy -= cost;
    }
    slot.beamOn = true;
    const dx = Math.cos(aim), dy = Math.sin(aim);
    let best = wd.range, hit = null;
    for (const o of w.ships) {
      if (!o.alive || o === s) continue;
      if (!(hostile(s.team, o.team) || (player && o.team === 'N'))) continue;
      const t = rayCircle(m.x, m.y, dx, dy, o.x, o.y, o.radius);
      if (t != null && t < best) { best = t; hit = o; }
    }
    for (const b of w.bodies) {
      const t = rayCircle(m.x, m.y, dx, dy, b.x, b.y, b.radius);
      if (t != null && t < best) { best = t; hit = null; }
    }
    const ex = m.x + dx * best, ey = m.y + dy * best;
    w.beams.push({ x1: m.x, y1: m.y, x2: ex, y2: ey, color: wd.color, wid: wd.id, player, hit: !!hit });
    if (hit) {
      const done = damageShip(w, hit, wd.dps * dmgMul * dt, wd.type, { ...src, why: wd.id, x: ex, y: ey, vsShield: wd.vsShield, vsHull: wd.vsHull, stationMul: wd.stationMul, sub });
      if (wd.leech && done > 0 && s.hp < s.maxHp) s.hp = Math.min(s.maxHp, s.hp + done * wd.leech);
    }
  } else if (wd.kind === 'missile') {
    if (slot.cd > 0) return;
    if (player) {
      if (s.ammo.missile <= 0 || s.energy < wd.energy) { noAmmo(w, s, slot, 'missile'); return; }
      s.ammo.missile--; s.energy -= wd.energy;
    }
    slot.cd = (1 / wd.rate) * (player ? 1 : 3.2);
    w.missiles.push({
      x: m.x, y: m.y, a: aim, speed: 180, vmax: player ? wd.speed : 370, turn: player ? 3.8 : 2.1,
      target: s.ctl.targetId, decoy: null, life: player ? 4.2 : 5.5, dmg: wd.dmg * dmgMul, wd, team: s.team, sub, src, think: 0,
      color: player ? wd.color : FACTIONS[s.faction].color,
    });
    w.events.push({ type: 'shot', wid: 'missile', x: m.x, y: m.y, player });
  } else if (wd.kind === 'ram') {
    if (slot.cd > 0 || !s.hull.ram) return;
    if (player) { if (s.energy < wd.energy) return; s.energy -= wd.energy; }
    slot.cd = wd.cooldown * (player ? 1 : 1.6);
    s.ramT = wd.burst;
    s.ramDmg = wd.dmg * dmgMul;
    w.events.push({ type: 'ramStart', x: s.x, y: s.y, player, ship: s });
  } else if (wd.kind === 'decoy') {
    if (slot.cd > 0) return;
    if (player) {
      if (s.ammo.decoy <= 0) { noAmmo(w, s, slot, 'decoy'); return; }
      s.ammo.decoy--;
    }
    slot.cd = wd.cooldown;
    w.decoys.push({ id: w.nextId++, x: s.x, y: s.y, vx: s.vx * 0.3 - Math.cos(s.a) * 60, vy: s.vy * 0.3 - Math.sin(s.a) * 60, life: wd.life, team: s.team });
    w.events.push({ type: 'shot', wid: 'decoy', x: s.x, y: s.y, player });
  }
}

function noAmmo(w, s, slot, kind) {
  slot.cd = 0.6;
  w.events.push({ type: 'noammo', kind, player: s.isPlayer });
}

// Distance along a ray to a circle, or null.
function rayCircle(ox, oy, dx, dy, cx, cy, r) {
  const fx = cx - ox, fy = cy - oy;
  const t = fx * dx + fy * dy;
  if (t < -r) return null;
  const px = fx - dx * t, py = fy - dy * t;
  const d2 = px * px + py * py;
  if (d2 > r * r) return null;
  const th = t - Math.sqrt(r * r - d2);
  return th < 0 ? 0 : th;
}

function updateShots(w, dt) {
  const shots = w.shots;
  for (let i = shots.length - 1; i >= 0; i--) {
    const b = shots[i];
    const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt;
    const len = Math.hypot(b.vx, b.vy) * dt;
    const dx = b.vx * dt / len, dy = b.vy * dt / len;
    let dead = (b.life -= dt) <= 0;
    if (!dead) {
      for (const o of w.ships) {
        if (!o.alive) continue;
        if (!(hostile(b.team, o.team) || (b.src.fromPlayer && o.team === 'N'))) continue;
        const t = rayCircle(b.x, b.y, dx, dy, o.x, o.y, o.radius * 0.9);
        if (t != null && t <= len) {
          damageShip(w, o, b.dmg, b.wd.type, { ...b.src, why: b.wd.id, x: b.x + dx * t, y: b.y + dy * t, vsShield: b.wd.vsShield, vsHull: b.wd.vsHull, stationMul: b.wd.stationMul, sub: b.sub });
          dead = true; break;
        }
      }
    }
    if (!dead) {
      // bolts can shoot down hostile missiles
      for (let j = w.missiles.length - 1; j >= 0; j--) {
        const m = w.missiles[j];
        if (!hostile(b.team, m.team)) continue;
        if (Math.abs(m.x - nx) < 22 && Math.abs(m.y - ny) < 22) {
          w.events.push({ type: 'boom', x: m.x, y: m.y, size: 10, small: true });
          w.missiles.splice(j, 1); dead = true; break;
        }
      }
    }
    if (!dead) {
      for (const body of w.bodies) {
        if (Math.abs(body.x - nx) < body.radius && Math.hypot(body.x - nx, body.y - ny) < body.radius) { dead = true; w.events.push({ type: 'spark', x: nx, y: ny }); break; }
      }
    }
    if (dead) { shots[i] = shots[shots.length - 1]; shots.pop(); } else { b.x = nx; b.y = ny; }
  }
}

function updateMissiles(w, dt) {
  for (let i = w.missiles.length - 1; i >= 0; i--) {
    const m = w.missiles[i];
    m.life -= dt; m.think -= dt;
    if (m.think <= 0) {
      m.think = 0.3;
      if (!m.decoy) {
        for (const d of w.decoys) {
          if (hostile(d.team, m.team) && Math.hypot(d.x - m.x, d.y - m.y) < 650 && w.rng.chance(0.55)) { m.decoy = d.id; break; }
        }
      }
      const cur = w.ships.find((o) => o.id === m.target && o.alive);
      if (!cur && !m.decoy) {
        // re-acquire the nearest hostile ahead
        let best = 900;
        for (const o of w.ships) {
          if (!o.alive || !hostile(m.team, o.team)) continue;
          const d = Math.hypot(o.x - m.x, o.y - m.y);
          if (d < best) { best = d; m.target = o.id; }
        }
      }
    }
    let tx = null, ty = null, tr = 0, tship = null, tdec = null;
    if (m.decoy) {
      tdec = w.decoys.find((d) => d.id === m.decoy);
      if (tdec) { tx = tdec.x; ty = tdec.y; tr = 10; } else m.decoy = null;
    }
    if (tx == null) {
      tship = w.ships.find((o) => o.id === m.target && o.alive);
      if (tship) { tx = tship.x; ty = tship.y; tr = tship.radius; }
    }
    if (tx != null) {
      const d = angDiff(m.a, Math.atan2(ty - m.y, tx - m.x));
      m.a += clamp(d, -m.turn * dt, m.turn * dt);
    }
    m.speed = Math.min(m.vmax, m.speed + 520 * dt);
    m.x += Math.cos(m.a) * m.speed * dt; m.y += Math.sin(m.a) * m.speed * dt;
    let boom = m.life <= 0;
    if (tx != null && Math.hypot(tx - m.x, ty - m.y) < tr + 14) boom = true;
    if (!boom) {
      for (const o of w.ships) {
        if (o.alive && (hostile(m.team, o.team) || (m.src.fromPlayer && o.team === 'N')) && Math.hypot(o.x - m.x, o.y - m.y) < o.radius + 10) { boom = true; break; }
      }
    }
    if (!boom) for (const b of w.bodies) if (Math.hypot(b.x - m.x, b.y - m.y) < b.radius) { boom = true; break; }
    if (boom) {
      w.events.push({ type: 'boom', x: m.x, y: m.y, size: 26, missile: true });
      for (const o of w.ships) {
        if (!o.alive || !(hostile(m.team, o.team) || (m.src.fromPlayer && o.team === 'N'))) continue;
        const d = Math.hypot(o.x - m.x, o.y - m.y) - o.radius;
        if (d < m.wd.splash) {
          const k = d < 16 ? 1 : 0.45;
          damageShip(w, o, m.dmg * k, 'K', { ...m.src, why: 'missile', x: m.x, y: m.y, stationMul: m.wd.stationMul, sub: m.sub });
        }
      }
      if (tdec && Math.hypot(tdec.x - m.x, tdec.y - m.y) < 40) tdec.life = 0;
      w.missiles.splice(i, 1);
    }
  }
}

function updateDecoys(w, dt) {
  for (let i = w.decoys.length - 1; i >= 0; i--) {
    const d = w.decoys[i];
    d.life -= dt; d.x += d.vx * dt; d.y += d.vy * dt;
    if (d.life <= 0) { w.events.push({ type: 'spark', x: d.x, y: d.y }); w.decoys.splice(i, 1); }
  }
}

function collideShips(w, dt) {
  const ships = w.ships;
  for (let i = 0; i < ships.length; i++) {
    const a = ships[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < ships.length; j++) {
      const b = ships[j];
      if (!b.alive) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const rr = (a.radius + b.radius) * 0.85;
      if (Math.abs(dx) > rr || Math.abs(dy) > rr) continue;
      const d = Math.hypot(dx, dy);
      if (d >= rr || d < 0.001) continue;
      const nx = dx / d, ny = dy / d;
      const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny; // closing speed
      const ma = a.radius * a.radius, mb = b.radius * b.radius;
      const push = (rr - d);
      a.x -= nx * push * (mb / (ma + mb)); a.y -= ny * push * (mb / (ma + mb));
      b.x += nx * push * (ma / (ma + mb)); b.y += ny * push * (ma / (ma + mb));
      if (rel > 0) {
        const imp = (1.5 * rel) / (1 / ma + 1 / mb);
        a.vx -= (imp / ma) * nx; a.vy -= (imp / ma) * ny;
        b.vx += (imp / mb) * nx; b.vy += (imp / mb) * ny;
      }
      const foes = hostile(a.team, b.team) || ((a.isPlayer || b.isPlayer) && (a.team === 'N' || b.team === 'N') && (a.ramT > 0 || b.ramT > 0));
      if (!foes) continue;
      for (const [r, v] of [[a, b], [b, a]]) {
        if (r.ramT > 0) {
          const dmg = (r.ramDmg + clamp(rel, 0, 400) * (r.isPlayer ? 0.06 : 0.03)) * (r.hull.ram ? 1 : 0.6);
          damageShip(w, v, dmg, 'K', { why: 'ram', srcTeam: r.team, fromPlayer: r.isPlayer, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, stationMul: 1.5 });
          damageShip(w, r, 3 + Math.max(0, rel) * 0.01, 'K', { srcTeam: v.team });
          r.ramT = 0;
          w.events.push({ type: 'ram', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, player: r.isPlayer || v.isPlayer });
        }
      }
      if (a.bumpCd <= 0 && b.bumpCd <= 0 && rel > 70) {
        a.bumpCd = b.bumpCd = 0.5;
        const dmg = Math.min(6, (rel - 70) * 0.02);
        damageShip(w, a, dmg, 'K', { why: 'bump', srcTeam: b.team });
        damageShip(w, b, dmg, 'K', { why: 'bump', srcTeam: a.team, fromPlayer: a.isPlayer });
        w.events.push({ type: 'bump', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, player: a.isPlayer || b.isPlayer });
      }
    }
  }
}

// ---------------------------------------------------------------- AI

function pickTarget(w, s) {
  const ai = s.ai;
  ai.decoy = null;
  if (s.team === 'N') { ai.target = null; return; }
  let best = 2600, tgt = null;
  for (const o of w.ships) {
    if (!o.alive || !hostile(s.team, o.team)) continue;
    let d = Math.hypot(o.x - s.x, o.y - s.y);
    if (o.isPlayer) d *= 0.85;
    if (o.type === 'freighter') d *= 1.3;
    if (d < best) { best = d; tgt = o; }
  }
  ai.target = tgt ? tgt.id : null;
  for (const d of w.decoys) {
    if (hostile(s.team, d.team) && Math.hypot(d.x - s.x, d.y - s.y) < 900 && (ai.decoyHooked === d.id || w.rng.chance(0.35))) {
      ai.decoy = d; ai.decoyHooked = d.id; break;
    }
  }
}

function updateAI(w, s, dt) {
  const ai = s.ai, ctl = s.ctl;
  ai.think -= dt;
  if (ai.think <= 0) { ai.think = 0.4 + w.rng() * 0.2; pickTarget(w, s); }
  for (const sl of s.slots) sl.want = false;
  let tgt = ai.decoy && ai.decoy.life > 0 ? ai.decoy : w.ships.find((o) => o.id === ai.target && o.alive);
  if (ai.mode === 'leave') tgt = null;

  let heading = s.a, thrust = 0.5;
  if (!tgt) {
    if (ai.mode === 'leave') {
      const p = w.player;
      heading = p ? Math.atan2(s.y - p.y, s.x - p.x) : s.a;
      thrust = 1;
      ai.leaveT += dt;
      if (!p || ai.leaveT > 14 || Math.hypot(s.x - p.x, s.y - p.y) > 3200) s.gone = true;
    } else if (ai.mode === 'haul' && ai.dest) {
      const dp = typeof ai.dest === 'function' ? ai.dest() : ai.dest;
      heading = Math.atan2(dp.y - s.y, dp.x - s.x);
      thrust = Math.hypot(dp.x - s.x, dp.y - s.y) > 150 ? 1 : 0;
    } else if (ai.mode === 'follow' && w.player) {
      const p = w.player;
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      heading = Math.atan2(p.y - s.y, p.x - s.x) + (d < 260 ? ai.dir * 1.4 : 0);
      thrust = d > 220 ? 1 : 0.2;
    } else {
      // patrol: circle home
      const h = ai.home ? (typeof ai.home === 'function' ? ai.home() : ai.home) : { x: s.x, y: s.y };
      const dx = s.x - h.x, dy = s.y - h.y;
      const d = Math.hypot(dx, dy) || 1;
      heading = Math.atan2(dy, dx) + ai.dir * (Math.PI / 2 + clamp((d - ai.homeR) / ai.homeR, -0.8, 0.8));
      thrust = 0.35;
    }
  } else {
    const dx = tgt.x - s.x, dy = tgt.y - s.y;
    const d = Math.hypot(dx, dy) || 1;
    const to = Math.atan2(dy, dx);
    const R = ai.range;
    if (ai.style === 'charge') {
      if (ai.breakT > 0) {
        ai.breakT -= dt; heading = to + Math.PI + ai.dir * 0.5; thrust = 1;
      } else {
        heading = to; thrust = 1;
        const ri = s.slots.findIndex((sl) => sl.weapon === 'ram');
        if (ri >= 0 && d < 430 && Math.abs(angDiff(s.a, to)) < 0.25) s.slots[ri].want = true;
        if (d < s.radius + tgt.radius + 30) ai.breakT = 2.2;
      }
    } else if (ai.style === 'haul') {
      // freighters keep lumbering around their route and let the escorts fight
      const h = ai.home ? (typeof ai.home === 'function' ? ai.home() : ai.home) : { x: s.x, y: s.y };
      const hx = s.x - h.x, hy = s.y - h.y, hd = Math.hypot(hx, hy) || 1;
      heading = Math.atan2(hy, hx) + ai.dir * (Math.PI / 2 + clamp((hd - ai.homeR) / ai.homeR, -0.8, 0.8));
      thrust = 1;
    } else {
      // strafe / broadside: close to range, then circle
      const k = clamp((d - R) / R, -1, 1);
      heading = to + ai.dir * (Math.PI / 2) * (1 - Math.max(0, k)) + (k < 0 ? ai.dir * 0.5 * -k : 0);
      thrust = ai.style === 'broadside' ? (d > R * 1.3 ? 1 : 0.55) : 1;
      if (w.rng.chance(dt * 0.12)) ai.dir = -ai.dir;
    }
    // weapons
    ai.burstT -= dt;
    if (ai.burstT <= 0) {
      ai.firing = !ai.firing;
      ai.burstT = (ai.firing ? ai.burst[0] : ai.burst[1]) * w.rng.range(0.8, 1.25);
      ai.aimErr = w.rng.range(-1, 1) * ai.err;
      ai.sub = w.rng.chance(0.3) ? w.rng.pick(['helm', 'engine', 'reactor', 'weapon']) : null;
    }
    const tvx = tgt.vx || 0, tvy = tgt.vy || 0;
    for (const sl of s.slots) {
      const wd = WEAPONS[sl.weapon];
      if (!wd || wd.kind === 'ram' || wd.kind === 'decoy') continue;
      sl.sub = ai.sub;
      if (wd.kind === 'bolt') {
        const tt = d / (wd.speed * 0.72);
        sl.aim = Math.atan2(dy + tvy * tt, dx + tvx * tt) + ai.aimErr;
        sl.want = ai.firing && d < wd.range * 0.85;
      } else if (wd.kind === 'beam') {
        sl.aim = to + ai.aimErr * 0.8;
        sl.want = ai.firing && d < wd.range;
      } else if (wd.kind === 'missile') {
        sl.aim = s.a;
        sl.want = ai.firing && d < 1300 && d > 250 && !ai.decoy;
      }
    }
    ctl.targetId = tgt.id || null;
  }
  // steer away from the sun and planets
  for (const b of w.bodies) {
    const dx = s.x - b.x, dy = s.y - b.y;
    const d = Math.hypot(dx, dy);
    const safe = b.radius + (b.kind === 'sun' ? 520 : 160) + s.radius;
    if (d < safe) { heading = Math.atan2(dy, dx) + ai.dir * 0.7; thrust = 1; }
  }
  ctl.heading = heading; ctl.thrust = thrust;
}
