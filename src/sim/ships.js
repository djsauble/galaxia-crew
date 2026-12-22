// Ships: building one (90 4.4), hull stats with tech passives, power, and the per-ship update (90 4.4 order):
// statuses → stations → shields → movement → body contacts → position → regen → gadgetTick → fire.
import { clamp, angDiff } from './util.js';
import { TUNE } from './data.js';
import { emit, gravityAt, addToWorld, stationOff, thrustMul, topSpeed, gunsRegen, warpRate, shieldPowerMul, hullRepairRate, hullPerRation } from './core.js';
import { stationsTick, shieldTick, statusTick, fillShields, endStatus } from './damage.js';
import { collideBodies, pushOutOfBodies } from './collide.js';
import { fireGun } from './weapons.js';
import { fireHeavy } from './heavies.js';
import { techPassives, useGadget, useManeuver, gadgetTick } from './gadgets.js';
import { HULLS, CLASS, defaultPower } from './hulldata.js';
import { TECH } from './techdata.js';

// The power formulas live in core.js (no import cycles); this is their public home (90 4.4).
export {
  gunsRegen, gunsDmgMul, thrustMul, topSpeed, shieldPowerMul, shieldRegenRate, shieldDelayFor, radarRange, lockRange,
  warpRate, maneuverRate, gadgetRate, pathSeconds, hullRepairRate, hullPerRation,
} from './core.js';

// ---------------------------------------------------------------- building

const techEntry = (e) => (e && e.id ? { id: e.id, mk: e.mk || 1 } : null);
// The ship's own copy of a tech struct: { gun, heavy, defense, drive }, gun stock plasma when empty (10 0.4).
function normTech(t) {
  t = t || {};
  return { gun: techEntry(t.gun) || { id: 'plasma', mk: 1 }, heavy: techEntry(t.heavy), defense: techEntry(t.defense), drive: techEntry(t.drive) };
}

function hullOf(o) {
  if (o.hull && typeof o.hull === 'object') return o.hull;
  return HULLS[typeof o.hull === 'string' ? o.hull : o.model] || null;
}

const NEUTRAL_PASS = () => ({ shieldMul: 1, hullMul: 1, armorAdd: 0, thrustMul: 1, vmaxMul: 1, turnMul: 1, warpMul: 1,
  aimErrMul: 1, rocketTurnMul: 1, regenPct: 0, assist: 0, bounce: 0, harmlessBumps: 0 });

// Mission flags are copied verbatim (30 2.1), except onto the fields that hold the ship together.
const OWN = new Set(['id', 'hull', 'hullId', 'stations', 'power', 'ctl', 'gun', 'heavy', 'gadget', 'maneuver', 'pass', 'eng',
  'tech', 'jamGhost', 'lineT', 'burnSrc', 'powerAge', 'alive', 'isPlayer', 'ai']);

// o: { type, model, hull (record or HULLS id), cls, K, faction, team, name, tag, tags, isPlayer, boss, x, y, vx, vy, a,
// radius, maxHp, shCapBase, armor, accel, turn, vmax, tech, dmgMul, heavyMul, ramMul, perk, radarBonus, livery,
// bounty, noBounty, immovable, anchor, oneArc, aimLine, range, shareTarget, ai, flags, missionId, stage }.
// The player's stats come from refreshStats; an AI ship's are the explicit numbers spawnShip computed.
export function makeShip(w, o) {
  const hull = hullOf(o);
  if (!hull) throw new Error(`makeShip: no hull record for ${String(o.hull ?? o.model)}`);
  const player = !!o.isPlayer;
  const a = o.a || 0;
  const perk = o.perk !== undefined ? o.perk : player ? hull.perk || null : null;
  const tags = o.tags || (o.tag ? [o.tag] : []);
  const s = {
    // identity and team
    id: w.nextId++, type: o.type || (player ? 'player' : 'ship'), model: o.model || hull.id, hullId: hull.id, hull,
    cls: o.cls ?? hull.cls ?? 0, K: o.K ?? hull.K ?? 1, faction: o.faction ?? null, team: o.team || (player ? 'P' : 'N'),
    name: o.name || hull.name || o.type || 'Ship', tag: o.tag ?? tags[0] ?? null, tags,
    isPlayer: player, boss: !!o.boss, alive: true, gone: false, missionId: o.missionId ?? null, stage: o.stage ?? null,
    bounty: o.bounty || 0, noBounty: !!o.noBounty, livery: o.livery ?? null, crown: false, glitter: false, skin: null,
    // motion
    x: o.x || 0, y: o.y || 0, vx: o.vx || 0, vy: o.vy || 0, a, radius: o.radius ?? hull.radius ?? 20,
    accel: o.accel ?? hull.accel ?? 0, turn: o.turn ?? hull.turn ?? 0, vmax: o.vmax ?? hull.vmax ?? 0, thrusting: 0,
    immovable: !!o.immovable, anchor: o.anchor ?? null, spawnA: a,
    bumpCd: 0, flungT: 0, flungBy: null, sunWarn: false, edgeWarn: false,
    // hull, armor, shields
    hp: 0, maxHp: o.maxHp ?? hull.hp ?? 1, armor: o.armor ?? hull.armor ?? 0, hitFlash: 0, lastHitT: -99,
    shCapBase: o.shCapBase ?? hull.shield ?? 0, shCap: 0, focus: 'even', foreShare: 0.5, shareTarget: o.shareTarget ?? null,
    oneArc: !!o.oneArc, shFore: 0, shAft: 0, capFore: 0, capAft: 0, delayFore: 0, delayAft: 0, noRegenT: 0,
    foreDown: false, aftDown: false, barrier: false, grudge: 0, warned: false, provoked: false, invuln: 0,
    stations: (hull.stations || []).map((st) => ({ id: st.id, lx: st.lx, ly: st.ly, integ: 100, offline: false, hitT: -99, safeUntil: 0, latched: false })),
    // power and pools (AI ships carry neutral values)
    power: { guns: 2, engines: 2, shields: 2, radar: 2 }, pips: 0, bonusPips: 0, repairMul: 1, lastStand: 0,
    radarBonus: o.radarBonus ?? (perk === 'computer' ? 1 : 0), perk,
    powerAge: { radar: 0, engines: 1, shields: 2, guns: 3 }, powerSeq: 4,
    energy: 100, warp: 0, eng: { row: 'guns', pick: 'auto' }, rawAim: a,
    // tech and its runtime
    tech: normTech(o.tech), pass: NEUTRAL_PASS(),
    gun: { cd: 0, rr: 0, heat: 0, heatId: null, on: false, beamOn: false },
    heavy: { cd: 0, cdMax: 0, live: [] },
    gadget: { charge: 0, cooldown: 0, charges: 1, activeT: 0, activeMax: 0 },
    maneuver: { charge: 0, cooldown: 0, charges: 1, activeT: 0, activeMax: 0 },
    overT: 0, patchT: 0, braceT: 0, ramT: 0, ramWinT: 0, afterT: 0, puffT: 0, smokeFreshT: 0, tele: null, lastLoudT: -99,
    dmgMul: o.dmgMul ?? 1, heavyMul: o.heavyMul ?? 1, ramMul: o.ramMul ?? 1,
    // statuses (10 §2)
    burnT: 0, burnDps: 0, burnSrc: { srcTeam: null, fromPlayer: false, spar: false }, burnWild: false, burnAcc: 0,
    bubN: 0, bubT: 0, bubStage: 0, stunT: 0, stunSafe: 0, jamT: 0, jamGhost: { x: 0, y: 0, vx: 0, vy: 0 }, lineT: {},
    // mission flags (30 2.1)
    floor: 0, capture: false, disabled: false, spar: false, yield: null, yielded: false, asleep: false, flareSafe: false,
    passive: false, aim: null, hunter: false, thief: false, harmless: false, sentry: null, carry: null,
    // structures
    aimLine: !!o.aimLine, range: o.range ?? 0, host: null, gens0: 0,
    ai: o.ai || null,
    ctl: { heading: null, thrust: 0, brake: 0, maneuver: false, aim: a, fire: false, heavy: false, sub: null, targetId: null, repair: null, gadget: false },
  };
  if (o.flags) for (const k in o.flags) if (!OWN.has(k)) s[k] = o.flags[k];
  if (s.latch) { // { <station>: 'off' }: held offline from the start (30 2.1)
    for (const id in s.latch) for (const st of s.stations) if (st.id === id) { st.integ = 0; st.offline = true; st.latched = true; }
  }
  s.hp = s.maxHp;
  if (player) s.pips = (hull.pips || CLASS.pips[Math.max(1, s.cls) - 1] || 6) + s.bonusPips;
  refreshStats(s);
  if (player) Object.assign(s.power, defaultPower(s.pips));
  s.foreShare = s.oneArc ? 1 : s.shareTarget ?? TUNE.focusShare[s.focus];
  readyAll(s);
  addToWorld(w, s);
  return s;
}

// AI cooldowns: heavies run × 1.6 on frigates and × 1.25 on flagships (10 4.8); gadgets and maneuvers use TECH ai.cd.
function fitCharge(g, e, ai) {
  const T = e && TECH[e.id];
  g.cooldown = T ? (ai ? T.ai?.cd ?? T.cd : T.cd) || 0 : 0;
  g.charges = T && !ai ? T.mk?.[e.mk - 1]?.charges || 1 : 1; // Double Blink holds two
  const max = g.cooldown * g.charges;
  if (g.charge > max) g.charge = max;
}
function fitRuntime(s) {
  const t = s.tech, ai = !s.isPlayer, H = t.heavy && TECH[t.heavy.id], flag = s.type === 'flagship';
  // AI cooldowns as heavies.js runs them: kegs every ai.every s (flagship rows every 10 s), else cd x 1.6 / 1.25
  s.heavy.cdMax = !H ? 0 : !ai ? H.cd || 0 : H.id === 'kegs' ? (flag ? 10 : H.ai.every)
    : (H.cd || 0) * (flag ? 1.25 : H.ai?.cdMul ?? 1.6);
  fitCharge(s.gadget, t.defense, ai);
  fitCharge(s.maneuver, t.drive, ai);
}

// Player: hull × passives, pips; keeps the hull fraction; clamps the arcs (10 1.1, 8.3 rule 7). AI: arcs and tech
// runtime only (its numbers are spawnShip's). Callers run shrinkPower when the pips dropped (D1).
export function refreshStats(s) {
  if (!s.tech || !s.tech.gun) s.tech = normTech(s.tech);
  techPassives(s, s.pass);
  const p = s.pass;
  if (s.isPlayer) {
    const h = s.hull;
    const frac = s.maxHp > 0 ? clamp(s.hp / s.maxHp, 0, 1) : 1;
    s.maxHp = Math.round(h.hp * (p.hullMul || 1));
    s.hp = s.alive ? frac * s.maxHp : 0;
    s.shCapBase = Math.round(h.shield * (p.shieldMul || 1));
    s.armor = Math.min(TUNE.armorCap, (h.armor || 0) + (p.armorAdd || 0));
    s.accel = h.accel * (p.thrustMul || 1);
    s.turn = h.turn * (p.turnMul || 1);
    s.vmax = h.vmax * (p.vmaxMul || 1);
    s.pips = (h.pips || CLASS.pips[Math.max(1, s.cls) - 1] || 6) + (s.bonusPips || 0);
  }
  s.shCap = s.shCapBase * (s.isPlayer ? shieldPowerMul(s) : 1);
  s.capFore = s.shCap * s.foreShare;
  s.capAft = s.shCap - s.capFore;
  if (s.shFore > s.capFore) s.shFore = s.capFore;
  if (s.shAft > s.capAft) s.shAft = s.capAft;
  fitRuntime(s);
}

// Launch power for the hull's pips and a fresh donor order (radar oldest, then engines, shields, guns).
export function resetPower(s) {
  Object.assign(s.power, defaultPower(s.pips));
  s.powerAge.radar = 0; s.powerAge.engines = 1; s.powerAge.shields = 2; s.powerAge.guns = 3;
  s.powerSeq = 4;
}

// Everything ready and full (launch, after a purchase or a hangar swap).
export function readyAll(s) {
  fillShields(s);
  s.energy = 100;
  s.heavy.cd = 0;
  s.gadget.charge = s.gadget.cooldown * s.gadget.charges;
  s.maneuver.charge = s.maneuver.cooldown * s.maneuver.charges;
}

// ---------------------------------------------------------------- the per-ship update

const BUB_THRUST = [1, 0.6, 0.35, 0.1], BUB_TOP = [1, 0.6, 0.4, 0.15], BUB_TURN = [1, 0.8, 0.6, 0.3]; // 10 §2
const G = { x: 0, y: 0 };

export function updateShip(w, s, dt) {
  if (s.invuln > 0) s.invuln -= dt;
  if (s.hitFlash > 0) s.hitFlash -= dt;
  if (s.bumpCd > 0) s.bumpCd -= dt;
  if (s.flungT > 0) s.flungT -= dt;
  statusTick(w, s, dt);
  if (!s.alive) return;
  stationsTick(w, s, dt);
  shieldTick(w, s, dt);
  move(w, s, dt);
  if (!s.alive) return; // a crash or the sun
  regen(w, s, dt);
  gadgetTick(w, s, dt);
  if (!s.alive) return;
  fire(w, s, dt);
}

// Flight assist bleeds sideways drift while thrusting: v1's 1.1; pass.assist holds Springy Thrusters' 1.65 (10 5.7).
const assistOf = (s) => (s.pass.assist > 0 ? s.pass.assist : 1.1);

function move(w, s, dt) {
  const ctl = s.ctl, stunned = s.stunT > 0, st = s.bubStage | 0;
  const engOk = !stationOff(s, 'engine');
  const ram = s.ramT > 0 && engOk && !stunned, aft = s.afterT > 0 && engOk && !stunned; // bursts end with the engine
  if (ctl.heading != null && !stunned && !stationOff(s, 'helm')) {
    let turn = s.turn * BUB_TURN[st];
    if (s.ramT > 0) turn *= TECH.ram?.turnMul ?? 0.5; // a committed charge
    if (s.tele && s.tele.kind === 'ram') turn *= 0.3; // winding up
    const step = turn * dt;
    s.a += clamp(angDiff(s.a, ctl.heading), -step, step);
  }
  if (s.immovable) { s.thrusting = 0; return; } // structures turn in place; missions place them (D15)
  const thr = engOk && !stunned ? clamp(ctl.thrust || 0, 0, 1) : 0;
  s.thrusting = ram || aft ? 1.6 : thr;
  const ca = Math.cos(s.a), sa = Math.sin(s.a);
  if (s.isPlayer) {
    gravityAt(w, s.x, s.y, w.t, G);
    let acc = s.accel * thrustMul(s) * thr, vmax = topSpeed(s);
    if (ram) { acc += TECH.ram?.accel ?? 520; vmax += TECH.ram?.topAdd ?? 320; }
    if (aft) { acc += TECH.boosters?.accel ?? 420; vmax += TECH.boosters?.topAdd ?? 320; }
    acc *= BUB_THRUST[st]; vmax *= BUB_TOP[st];
    s.vx += (G.x + ca * acc) * dt; s.vy += (G.y + sa * acc) * dt;
    const pull = ram || aft ? 1 : thr; // bursts fly with full flight assist
    if (pull > 0) {
      const lat = -s.vx * sa + s.vy * ca;
      const k = Math.min(1, assistOf(s) * dt * pull);
      s.vx += sa * lat * k; s.vy -= ca * lat * k;
    }
    brakeAndCap(s, engOk, vmax, st, dt);
  } else {
    // AI ships fly arcade-style: drag, no gravity (v1)
    let acc = s.accel * thr;
    if (ram) acc += TECH.ram?.ai?.accel ?? 240;
    if (aft) acc += TECH.boosters?.accel ?? 420;
    acc *= BUB_THRUST[st];
    const drag = s.vmax > 0 ? s.accel / s.vmax : 0;
    s.vx += (ca * acc - s.vx * drag) * dt;
    s.vy += (sa * acc - s.vy * drag) * dt;
    if (st > 0 || ctl.brake > 0) brakeAndCap(s, engOk, st > 0 ? s.vmax * BUB_TOP[st] : Infinity, st, dt);
  }
  if (s.isPlayer || s.flungT > 0) collideBodies(w, s, dt); else pushOutOfBodies(w, s);
  s.x += s.vx * dt; s.y += s.vy * dt;
}

// Brake (weak with the engine offline), then bleed speed above the cap (3x faster while bubbled).
function brakeAndCap(s, engOk, vmax, st, dt) {
  const brake = s.ctl.brake || 0;
  let sp = Math.hypot(s.vx, s.vy);
  if (brake > 0 && sp > 0) {
    const dec = Math.min(sp, (engOk ? 170 : 60) * brake * dt);
    s.vx -= (s.vx / sp) * dec; s.vy -= (s.vy / sp) * dec; sp -= dec;
  }
  if (sp > vmax) {
    const k = 1 - Math.min(1, (st > 0 ? 6 : 2) * dt) * ((sp - vmax) / sp);
    s.vx *= k; s.vy *= k;
  }
}

// Gun energy, warp charge, engineer hull repair (rations), heavy cooldown. Gadget and maneuver charge, passive
// hull regen and the active-effect timers are gadgetTick's.
function regen(w, s, dt) {
  if (s.isPlayer) {
    s.energy = Math.min(100, s.energy + gunsRegen(s) * dt);
    if (!stationOff(s, 'engine')) s.warp = Math.min(100, s.warp + warpRate(s) * dt);
    const c = w.c;
    if (c && s.ctl.repair === 'hull' && s.hp < s.maxHp) {
      const fed = c.rations > 0;
      const add = Math.min(s.maxHp - s.hp, hullRepairRate(s) * (fed ? 1 : 0.25) * dt);
      s.hp += add;
      if (s.perk === 'feast' && add > 0) w.counters.feastRepairs++;
      if (fed) {
        c.repairBank = (c.repairBank || 0) + add;
        const per = hullPerRation(s);
        if (c.repairBank >= per) { c.repairBank -= per; c.rations--; }
      }
    }
  }
  const h = s.heavy;
  if (h.cd > 0) {
    h.cd -= dt;
    if (h.cd <= 0) {
      h.cd = 0;
      if (s.isPlayer && s.tech.heavy) emit(w, { type: 'ready', what: 'heavy', id: s.tech.heavy.id, player: true });
    }
  }
}

// fireGun runs while fire is held (stations, stun, energy, cooldown, barrels, lastLoudT); the gun's per-tick
// bookkeeping (cooldown, heat, a beam switching off, gun.on) is weapons.js's. Presses are consumed in the tick
// they act (D39), whether or not they did anything.
function fire(w, s, dt) {
  const ctl = s.ctl;
  if (ctl.fire) fireGun(w, s, dt);
  if (ctl.heavy) { ctl.heavy = false; if (fireHeavy(w, s)) used(w, s, 'heavyUses'); }
  if (ctl.gadget) { ctl.gadget = false; if (useGadget(w, s)) used(w, s, 'gadgetUses'); }
  if (ctl.maneuver) {
    ctl.maneuver = false;
    if (useManeuver(w, s)) {
      used(w, s, 'maneuverUses');
      if (s.bubN > 0) endStatus(w, s, 'bubbled'); // every maneuver pops its own ship's bubbles (10 5.1)
    }
  }
}

function used(w, s, counter) {
  s.lastLoudT = w.t;
  if (s.isPlayer) w.counters[counter]++;
}
