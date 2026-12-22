// Damage pipeline, kills, station wear and repair. v1 behaviour; the v2 arcs, statuses and yields are stubs.
import { TUNE } from './data.js';
import { heft } from './core.js';

// ---------------------------------------------------------------- damage

// v1 callers pass a shield type 4th: damageShip(w, s, dmg, 'E' | 'K' | 'N', o). Calls written to the 90 4.5
// contract, damageShip(w, s, amount, o), also work until phase 1A lands the 10 1.5 pipeline: with no shield
// types in v2, such a hit counts as matched (the shield soaks it at full strength, like a v2 arc).
export function damageShip(w, s, dmg, type, o = {}) {
  if (type !== null && typeof type === 'object') { o = type; type = o.type ?? s.shieldMode; }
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
    wearStation(w, s, hull, o);
    if (s.hp <= 0) killShip(w, s, o);
  }
  return hull;
}

// Hull damage wears a station: the targeted part (o.sub) if it is still up, else a random one at half the wear.
export function wearStation(w, s, raw, o = {}) {
  const fr = s.isPlayer ? TUNE.stationFracPlayer : TUNE.stationFracAI;
  let loss = (raw / (s.maxHp * fr)) * 100 * (o.stationMul ?? 1);
  let st = null;
  if (o.sub) {
    const c = s.stations.filter((q) => q.kind === o.sub && !q.offline);
    st = c.length ? c[Math.floor(w.rng() * c.length)] : null;
  }
  if (!st) { st = s.stations[Math.floor(w.rng() * s.stations.length)]; loss *= 0.5; }
  hurtStation(w, s, st, loss);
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

// ---------------------------------------------------------------- stations

// Auto-repair, engineer repair (ctl.repair), back online at 50%.
export function stationsTick(w, s, dt) {
  const ctl = s.ctl;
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
}

export function knockOut(w, s, id) {
  const st = s.stations.find((q) => q.id === id);
  if (!st) return;
  st.integ = 0; st.hitT = w.t;
  if (!st.offline) { st.offline = true; w.events.push({ type: 'station', ship: s, st, off: true, player: s.isPlayer }); }
}

// ---------------------------------------------------------------- shields (v1 has one pool; the v2 arcs land in phase 1)

export function shieldTick() {}
export function fillShields(s) { s.shield = s.maxShield; s.shieldDelay = 0; }
export function dropShields(w, s, secs) { s.shield = 0; s.noRegenT = Math.max(s.noRegenT || 0, secs); }

// ---------------------------------------------------------------- statuses, kicks, yields (phase 1 and 2)

export function applyStatus() { return false; }
export function statusTick() {}
export function clearStatuses(s) { s.stun = 0; }

export function addKick(w, s, dvx, dvy) {
  if (!s.alive || s.immovable || s.braceT > 0) return;
  const h = heft(s);
  s.vx += dvx / h; s.vy += dvy / h;
}

export function runYield() {}

export const isBump = (why) => why === 'collision' || why === 'crash' || why === 'bonk' || why === 'ram';
