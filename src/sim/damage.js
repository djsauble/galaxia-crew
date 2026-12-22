// The damage pipeline (10 1.5), shield arcs and their tick (1.2, 1.3), stations by id (1.6, 1.7), statuses (§2),
// kicks, yields and kills. damageShip is the only way anything loses shield or hull.
import { clamp } from './util.js';
import { TUNE } from './data.js';
import { emit, say, floatText, arcOf, stationOf, stationOff, radarPips, heft, shieldPowerMul, shieldRegenRate, shieldDelayFor } from './core.js';
import { FP, nearestStation } from './fp.js';
import { MT } from './missiondata.js';
import { TECH, COMBAT_LINES } from './techdata.js';

const NO_OPTS = Object.freeze({});
const RADAR_WEAR = [1, 1, 1, 1.1, 1.2]; // station wear dealt by the crew's weapons, by RADAR pips (10 §3)

export const isBump = (why) => why === 'collision' || why === 'crash' || why === 'bonk' || why === 'ram';

// Who hit: o.src is the attacking ship or a list entry's frozen { srcTeam, fromPlayer, spar } snapshot.
const fromPlayerOf = (o) => (o.fromPlayer != null ? !!o.fromPlayer : !!(o.src && (o.src.fromPlayer ?? o.src.isPlayer)));
const srcTeamOf = (o) => o.srcTeam ?? (o.src ? o.src.srcTeam ?? o.src.team ?? null : null);

// A line from COMBAT_LINES (10 10.4), with the spec's text as the fallback.
function line(w, key, text, tone, role, verb = null) {
  const L = COMBAT_LINES[key];
  if (L) say(w, L.text, L.tone || tone, L.role || role, L.verb ?? verb);
  else say(w, text, tone, role, verb);
}

// ---------------------------------------------------------------- the damage call (10 1.5)

// Callers that hurt every tick (o.tick: beams, flames, sun heat, trail puffs) send at most one shield and one hit
// event per ship every 0.1 s, carrying the sum since the last one (10 0.2: never an event per tick per ship).
// → the amount to send, or -1 to stay quiet this tick.
const TICK_EV = 0.1 - 1e-9;
function tickSum(w, t, sumKey, atKey, v) {
  const sum = (t[sumKey] || 0) + v;
  if (w.t - (t[atKey] ?? -1) < TICK_EV) { t[sumKey] = sum; return -1; }
  t[sumKey] = 0; t[atKey] = w.t;
  return sum;
}

// Returns the hull points actually removed.
export function damageShip(w, t, amount, o) {
  if (o === null || typeof o !== 'object') o = NO_OPTS;
  const d = w.dmg;
  d.arc = null; d.shield = 0; d.hull = 0; d.broke = false; d.killed = false; d.saved = false; d.yielded = false; d.blocked = null;
  if (!t.alive || !(amount > 0)) return 0; // !(amount > 0) also rejects NaN

  // 2: windows and flags that block everything
  if (t.invuln > 0) { d.blocked = 'invuln'; return 0; }
  if (t.asleep) { d.blocked = 'asleep'; return 0; }
  if (t.disabled || t.yielded) { d.blocked = 'disabled'; return 0; }
  if (o.why === 'flare' && t.flareSafe) { d.blocked = 'flareSafe'; return 0; }

  // 3: an outpost behind live generators
  if (t.barrier) {
    d.blocked = 'barrier';
    const x = o.x ?? t.x, y = o.y ?? t.y;
    emit(w, { type: 'shield', ship: t, arc: arcOf(t, x, y), x, y, amount: 0, left: 1, wid: o.why ?? null, player: t.isPlayer, braced: t.braceT > 0, barrier: true });
    return 0;
  }

  // 4: v1 stray-shot rule for neutrals
  const fp = fromPlayerOf(o);
  if (t.team === 'N' && fp) {
    if (t.sentry) w.alarmHit = t; // missions read and clear it
    t.grudge = (t.grudge || 0) + amount;
    if (t.grudge < 0.3 * (t.maxHp + t.shCap)) {
      if (!t.warned) {
        t.warned = true;
        const L = COMBAT_LINES.neutralShot;
        if (L) say(w, L.text.replace('{name}', t.name), L.tone, L.role, L.verb ?? null);
        else say(w, `${t.name}: "Hey! Watch where you're shooting!"`, 'warn', 'weapons');
      }
      d.blocked = 'neutral';
      return 0;
    }
    if (!t.provoked) { t.provoked = true; w.provoked.push(t); }
  }

  // 5: scale before shields, in this order
  if (o.src && o.src.spar) amount *= MT.sparDmg;
  if (t.perk === 'squishy' && isBump(o.why)) amount *= TUNE.squishyMul;
  if (t.braceT > 0) amount *= TECH.plate?.dmgMul ?? 0.25;
  if (w.fp) amount *= t.isPlayer ? FP.hurt : fp ? (t.boss ? FP.punchBoss : FP.punch) : t.team === 'E' ? 1 : FP.friend / (t.size3 || 1);

  // 6: the arc facing the impact
  let through = amount;
  if (!o.noShield && o.x != null && t.shCap > 0) {
    const arc = arcOf(t, o.x, o.y), fore = arc === 'fore';
    const want = amount * (o.vsShield ?? 1), delay = shieldDelayFor(t);
    d.arc = arc;
    const before = fore ? t.shFore : t.shAft;
    const a1 = Math.min(before, want);
    if (fore) { t.shFore -= a1; t.delayFore = delay; } else { t.shAft -= a1; t.delayAft = delay; }
    let took = a1, a2 = 0, other = 0;
    if (t.overT > 0 && want > took) { // OVERCHARGE: no weak side, the rest drains the other arc
      other = fore ? t.shAft : t.shFore;
      a2 = Math.min(other, want - took);
      if (fore) { t.shAft -= a2; t.delayAft = delay; } else { t.shFore -= a2; t.delayFore = delay; }
      took += a2;
    }
    d.shield = took;
    if (took > 0) {
      through = amount * (1 - took / want);
      const cap = fore ? t.capFore : t.capAft, sent = o.tick ? tickSum(w, t, 'evSh', 'evShT', took) : took;
      if (sent >= 0) emit(w, { type: 'shield', ship: t, arc, x: o.x, y: o.y, amount: sent, left: cap > 0 ? (fore ? t.shFore : t.shAft) / cap : 0,
        wid: o.why ?? null, player: t.isPlayer, braced: t.braceT > 0, barrier: false });
    }
    if (before > 0 && (fore ? t.shFore : t.shAft) <= 1e-9) {
      if (fore) t.shFore = 0; else t.shAft = 0;
      d.broke = true;
      arcDown(w, t, arc);
    }
    if (a2 > 0 && (fore ? t.shAft : t.shFore) <= 1e-9) {
      if (fore) t.shAft = 0; else t.shFore = 0;
      arcDown(w, t, fore ? 'aft' : 'fore');
    }
  }

  // 7: armor, then station wear from the raw hull number
  let raw = through * (o.vsHull ?? 1) * (1 - t.armor * (1 - (o.pierce ?? 0)));
  if (o.why === 'flare') raw *= TUNE.flareHull;
  if (raw <= 0.01) {
    if (fp && !t.isPlayer && d.shield > 0) w.counters.playerHits++;
    return 0;
  }
  if ((o.stationMul ?? 1) > 0 && !(t.braceT > 0)) wearStation(w, t, raw, o);

  // 8: capture pity, floors and yields, then the hull
  let hull = raw;
  const team = srcTeamOf(o);
  if (t.capture && team === 'P' && t.hp < TUNE.captureBelow * t.maxHp) hull *= TUNE.capturePity;
  const yieldF = t.yield != null ? t.yield : t.spar ? MT.sparYield : 0;
  const floorHp = Math.max(t.floor || 0, yieldF) * t.maxHp;
  hull = Math.min(hull, Math.max(0, t.hp - floorHp)); // damage past the floor is discarded
  t.hp -= hull; t.hitFlash = 0.15; t.lastHitT = w.t;
  d.hull = hull;
  const sent = o.tick ? tickSum(w, t, 'evHit', 'evHitT', hull) : hull;
  if (sent >= 0) emit(w, { type: 'hit', ship: t, x: o.x ?? t.x, y: o.y ?? t.y, dmg: sent, arc: d.arc, wid: o.why ?? null, why: o.why ?? null,
    player: t.isPlayer, braced: t.braceT > 0 });
  if (w.tally && t.isPlayer) { const k = o.why || 'other'; w.tally[k] = (w.tally[k] || 0) + hull; } // balance tooling
  if (fp && !t.isPlayer) w.counters.playerHits++;
  if (t.isPlayer && t.perk === 'squishy' && hull > 0 && isBump(o.why)) w.counters.squishyBumps++;
  if (yieldF > 0 && t.hp <= yieldF * t.maxHp + 0.01) { runYield(w, t, o); d.yielded = true; return hull; }

  // 9: Emergency Stuffing, or the end
  if (t.hp <= 0) {
    if (t.lastStand > 0) {
      t.hp = Math.ceil(0.3 * t.maxHp); t.lastStand -= 1; t.invuln = 3;
      if (t.burnT > 0) endBurn(w, t);
      emit(w, { type: 'lastStand', ship: t });
      d.saved = true;
    } else {
      killShip(w, t, o);
      d.killed = true;
    }
  }
  return hull;
}

export function killShip(w, s, o = NO_OPTS) {
  if (!s.alive) return;
  s.alive = false; s.hp = 0;
  emit(w, { type: 'boom', x: s.x, y: s.y, size: s.radius, ship: s, player: s.isPlayer, small: false, why: o.why ?? null });
  w.kills.push({ ship: s, byPlayerTeam: srcTeamOf(o) === 'P', byPlayer: fromPlayerOf(o) });
}

// A sparring partner or honourable opponent gives up (10 1.5 note, D7). Not a kill: no bounty, no reputation.
export function runYield(w, s, o = NO_OPTS) {
  s.yielded = true; s.team = 'N';
  clearStatuses(s);
  s.tele = null;
  if (s.immovable) {
    s.passive = true;
    if (s.ai) s.ai.mode = 'disabled';
  } else if (s.ai) {
    s.ai.mode = 'leave'; s.ai.leaveT = 0;
    s.shareTarget = 0.2; // runners show their tail (20 3.5)
  }
  emit(w, { type: 'yield', ship: s, byPlayer: fromPlayerOf(o) });
}

// ---------------------------------------------------------------- stations (10 1.6, 1.7)

// The sub-targeted station, or null for the random-part rule. 'weapons' is the main gun while it is up.
function subStation(t, sub) {
  if (!sub) return null;
  let st;
  if (sub === 'weapons' || sub === 'weapon') {
    st = stationOf(t, 'guns');
    if (!st || st.offline) st = stationOf(t, 'heavy');
  } else st = stationOf(t, sub);
  return st && !st.offline ? st : null;
}

const doubleStitch = (s) => s.patchT > 0 && !!s.tech && !!s.tech.defense && s.tech.defense.id === 'nanostitch' && s.tech.defense.mk >= 3;

export function wearStation(w, t, raw, o = NO_OPTS) {
  const sts = t.stations;
  if (!sts || sts.length === 0) return; // generators
  let loss = (raw / (t.maxHp * (t.isPlayer ? TUNE.stationFracPlayer : TUNE.stationFracAI))) * 100 * (o.stationMul ?? 1);
  if (fromPlayerOf(o) && w.player && w.player !== t) loss *= RADAR_WEAR[radarPips(w.player)] || 1;
  let st = subStation(t, o.sub);
  if (!st) { // no part: a random one at half wear; in 3D mode the one nearest where the shot landed
    st = w.fp && !t.isPlayer && fromPlayerOf(o) && o.x != null ? nearestStation(t, o.x, o.y) : sts[Math.floor(w.rng() * sts.length)];
    loss *= 0.5;
  } else if (w.fp && !t.isPlayer && fromPlayerOf(o)) loss *= t.boss ? FP.wearBoss : FP.wear;
  if (st.offline || w.t < st.safeUntil) return;
  st.integ -= loss; st.hitT = w.t;
  if (st.integ <= 0) {
    if (doubleStitch(t)) st.integ = 1;
    else {
      st.integ = 0; st.offline = true;
      emit(w, { type: 'station', ship: t, st, off: true, player: t.isPlayer });
    }
  }
}

// Scripted failure (missions' zap): ignores safeUntil.
export function knockOut(w, s, id) {
  const st = stationOf(s, id);
  if (!st) return;
  st.integ = 0; st.hitT = w.t;
  if (!st.offline) { st.offline = true; emit(w, { type: 'station', ship: s, st, off: true, player: s.isPlayer }); }
}

// Auto-regen after a quiet spell, engineer repair (ctl.repair), back online at 50 with a safe window.
// Latched stations and every station of a DISABLED ship stay where they are.
export function stationsTick(w, s, dt) {
  const sts = s.stations;
  if (!sts.length || s.disabled) return;
  const player = s.isPlayer;
  const stitch = player && s.tech && s.tech.defense && s.tech.defense.id === 'nanostitch';
  const N = TECH.nanostitch || NO_OPTS;
  const regen = TUNE.stationRegen * (stitch ? N.stationRegenMul ?? 1.5 : 1) * (player && w.c && w.c.rations <= 0 ? 0.5 : 1);
  const quiet = stitch ? N.stationDelay ?? 1.5 : w.fp && !player ? FP.mend : 2.5;
  const fix = s.ctl.repair;
  for (let i = 0; i < sts.length; i++) {
    const st = sts[i];
    if (st.latched) continue;
    const fixing = fix === st.id;
    if (st.integ < 100 && (fixing || w.t - st.hitT > quiet)) {
      st.integ = Math.min(100, st.integ + (regen + (fixing ? TUNE.stationRepair * (s.repairMul || 1) : 0)) * dt);
    }
    if (st.offline && st.integ >= 50) {
      st.offline = false;
      st.safeUntil = w.t + (player ? TUNE.stationSafePlayer : TUNE.stationSafeAI);
      emit(w, { type: 'station', ship: s, st, off: false, player });
    }
  }
}

// ---------------------------------------------------------------- shield arcs (10 1.2, 1.3)

function arcDown(w, s, arc) {
  if (arc === 'fore') s.foreDown = true; else s.aftDown = true;
  emit(w, { type: 'arcDown', ship: s, arc, player: s.isPlayer });
}

function syncCaps(s) {
  s.shCap = s.shCapBase * (s.isPlayer ? shieldPowerMul(s) : 1);
  s.capFore = s.shCap * s.foreShare;
  s.capAft = s.shCap - s.capFore;
}

// Charge follows capacity: what no longer fits moves to the other arc; what fits in neither is lost.
function overflow(s) {
  if (s.shFore > s.capFore) { const ex = s.shFore - s.capFore; s.shFore = s.capFore; s.shAft = Math.min(s.capAft, s.shAft + ex); }
  if (s.shAft > s.capAft) { const ex = s.shAft - s.capAft; s.shAft = s.capAft; s.shFore = Math.min(s.capFore, s.shFore + ex); }
}

export function shieldTick(w, s, dt) {
  if (!(s.shCapBase > 0)) return; // outposts and generators have nothing to tick
  const target = s.oneArc ? 1 : w.fp && s.capture && s.focus === 'aft' ? FP.runner : s.shareTarget ?? TUNE.focusShare[s.focus] ?? 0.5;
  const slew = TUNE.focusSlew * dt;
  s.foreShare += clamp(target - s.foreShare, -slew, slew);
  syncCaps(s);
  overflow(s);
  s.delayFore -= dt; s.delayAft -= dt;
  if (s.noRegenT > 0) s.noRegenT -= dt;
  if (!stationOff(s, 'reactor') && !(s.burnT > 0) && !(s.noRegenT > 0)) {
    const over = s.overT > 0;
    if (over) { s.delayFore = 0; s.delayAft = 0; }
    const R = shieldRegenRate(s) * (over ? TECH.aegis?.regenMul ?? 3 : 1) * (w.fp && s.team === 'E' ? FP.charge : 1);
    const gF = s.delayFore <= 0 ? R * s.foreShare * dt : 0;
    const gA = s.delayAft <= 0 ? R * (1 - s.foreShare) * dt : 0;
    const addF = Math.min(gF, Math.max(0, s.capFore - s.shFore));
    const addA = Math.min(gA, Math.max(0, s.capAft - s.shAft));
    s.shFore += addF; s.shAft += addA;
    // a full arc's portion spills to the other arc if that one is out of delay
    if (gF > addF && s.delayAft <= 0) s.shAft = Math.min(s.capAft, s.shAft + gF - addF);
    if (gA > addA && s.delayFore <= 0) s.shFore = Math.min(s.capFore, s.shFore + gA - addA);
  }
  if (s.foreDown && s.shFore > 0.25 * s.capFore) { s.foreDown = false; emit(w, { type: 'arcUp', ship: s, arc: 'fore', player: s.isPlayer }); }
  if (s.aftDown && s.shAft > 0.25 * s.capAft) { s.aftDown = false; emit(w, { type: 'arcUp', ship: s, arc: 'aft', player: s.isPlayer }); }
}

// Both arcs to capacity, both delays to 0 (docking, energy cell, missions' refill). Not regen: works always.
export function fillShields(s) {
  syncCaps(s);
  s.shFore = s.capFore; s.shAft = s.capAft;
  s.delayFore = 0; s.delayAft = 0;
  s.foreDown = false; s.aftDown = false;
}

// Missions' shieldDrop and scripted boss moments. A longer drop already running is not shortened.
export function dropShields(w, s, secs) {
  if (s.shFore > 0) { s.shFore = 0; arcDown(w, s, 'fore'); }
  if (s.shAft > 0) { s.shAft = 0; arcDown(w, s, 'aft'); }
  s.noRegenT = Math.max(s.noRegenT || 0, secs);
}

// ---------------------------------------------------------------- statuses (10 §2)

function statusEv(w, s, id, on, dur, stage, byPlayer) {
  emit(w, { type: 'status', ship: s, id, on, dur, stage, player: s.isPlayer, byPlayer });
}

// Player status lines: said when a status goes from off to on, at most once per 8 s per status.
function statusLine(w, s, id) {
  const said = s.lineT || (s.lineT = {});
  if (w.t - (said[id] ?? -99) < 8) return;
  said[id] = w.t;
  if (id === 'burn') line(w, 'onFire', "WE'RE ON FIRE! Engineer, hold REPAIR to put it out!", 'warn', 'eng', 'repair');
  else if (id === 'bubbled') {
    if (s.tech && s.tech.drive) line(w, 'bubbledMan', 'BUBBLED! Helm, use your maneuver to pop free!', 'warn', 'helm', 'maneuver');
    else line(w, 'bubbledNoMan', 'BUBBLED! Hang on, it will pop in a moment.', 'warn', 'helm');
  } else if (id === 'stun') line(w, 'stunned', 'STUNNED!', 'warn', 'all');
  else if (id === 'jammed') {
    if (w.fp) line(w, 'jammed3', 'JAMMED! The sight is scrambled. Aim by eye!', 'warn', 'weapons'); // nothing locks on in 3D mode
    else line(w, 'jammed', "JAMMED! Can't lock on. Aim by eye!", 'warn', 'weapons');
  }
}

// The enemy status words over a ship the crew affected (10 §2): COMBAT_LINES 'float.<id>'.
const ENEMY_WORD = { burn: 'ON FIRE!', bubbled: 'TRAPPED!', stun: '???', jammed: "WHERE'D THEY GO?" };
const enemyWord = (w, s, id) => floatText(w, s.x, s.y, COMBAT_LINES[`float.${id}`]?.text || ENEMY_WORD[id], 'status');

function statusOn(w, s, id, dur, byPlayer, stage = 0) {
  statusEv(w, s, id, true, dur, stage, byPlayer);
  if (s.isPlayer) statusLine(w, s, id);
  else if (byPlayer && id !== 'bubbled') enemyWord(w, s, id);
}

// → true if it took hold. o = { dps, src, srcTeam, fromPlayer, wild, raw } (10 §2).
export function applyStatus(w, s, id, dur, o = NO_OPTS) {
  if (!s.alive || s.invuln > 0 || s.barrier || s.asleep || s.disabled || s.yielded) return false;
  const raw = !!o.raw;
  if ((!raw && s.team === 'N') || !(dur > 0)) return false;
  const byPlayer = fromPlayerOf(o);
  const boss = !raw && s.type === 'flagship';
  if (id === 'burn') {
    const was = s.burnT > 0;
    s.burnT = Math.max(s.burnT, dur);
    s.burnDps = was ? Math.max(s.burnDps, o.dps || 0) : o.dps || 0;
    s.burnWild = (was && s.burnWild) || !!o.wild;
    const b = s.burnSrc || (s.burnSrc = { srcTeam: null, fromPlayer: false, spar: false });
    b.srcTeam = srcTeamOf(o); b.fromPlayer = byPlayer; b.spar = !!(o.src && o.src.spar);
    if (!was) { s.burnAcc = 0; statusOn(w, s, 'burn', dur, byPlayer); }
    return true;
  }
  if (id === 'bubbled') {
    if (s.immovable || s.braceT > 0) return false;
    const cap = raw ? 3 : boss ? TUNE.bossBubStageCap : s.isPlayer ? TUNE.bubStageCapPlayer : 3;
    const before = s.bubStage;
    s.bubN = Math.min(Math.max(cap, 0), s.bubN + 1 / heft(s));
    s.bubT = dur;
    s.bubStage = Math.floor(Math.min(3, s.bubN));
    if (s.bubStage !== before) {
      if (before === 0) statusOn(w, s, 'bubbled', dur, byPlayer, s.bubStage);
      else statusEv(w, s, 'bubbled', true, dur, s.bubStage, byPlayer);
      if (s.bubStage === 3 && byPlayer && !s.isPlayer) enemyWord(w, s, 'bubbled');
    }
    return true;
  }
  if (id === 'stun') {
    if (s.braceT > 0 || (!raw && s.stunSafe > 0)) return false;
    let t = dur;
    if (boss) t *= TUNE.bossStunMul;
    if (!raw && s.isPlayer) t = Math.min(t, TUNE.stunCapPlayer);
    const was = s.stunT > 0;
    s.stunT = Math.max(s.stunT, t);
    s.tele = null; // a telegraph in progress is cancelled
    if (!was) statusOn(w, s, 'stun', t, byPlayer);
    return true;
  }
  if (id === 'jammed') {
    let t = dur;
    if (boss) t *= TUNE.bossJamMul;
    if (!raw && s.isPlayer) t = Math.min(t, TUNE.jamCapPlayer);
    const was = s.jamT > 0;
    s.jamT = Math.max(s.jamT, t);
    if (!was) {
      if (s.ai) { // the ghost: where its target was, drifting with the target's velocity at that moment
        const tg = s.ai.target, q = (tg && typeof tg === 'object' ? tg : w.byId.get(tg)) || w.player || s;
        const g = s.jamGhost || (s.jamGhost = { x: 0, y: 0, vx: 0, vy: 0 });
        g.x = q.x; g.y = q.y; g.vx = q.vx || 0; g.vy = q.vy || 0;
      }
      statusOn(w, s, 'jammed', t, byPlayer);
    }
    return true;
  }
  return false;
}

const BURN_O = { noShield: true, vsShield: 1, vsHull: 1, pierce: 0, stationMul: 0, why: 'burn', src: null, srcTeam: null, fromPlayer: false };

function endBurn(w, s) {
  s.burnT = 0; s.burnDps = 0; s.burnAcc = 0; s.burnWild = false;
  statusEv(w, s, 'burn', false, 0, 0, false);
}

// A heavy ship under one bubble (bubN < 1) never showed a stage or sent 'on', so it sends no 'off' either.
function popBubble(w, s) {
  const shown = s.bubStage > 0;
  s.bubN = 0; s.bubT = 0; s.bubStage = 0;
  if (shown) statusEv(w, s, 'bubbled', false, 0, 0, false);
}

// Burn ticks, timers, bubStage, ends. Holding repair burns a fire down 3x faster.
export function statusTick(w, s, dt) {
  if (s.burnT > 0) {
    s.burnAcc = (s.burnAcc || 0) + dt;
    const b = s.burnSrc;
    BURN_O.src = b; BURN_O.srcTeam = b ? b.srcTeam : null; BURN_O.fromPlayer = !!(b && b.fromPlayer);
    while (s.burnAcc >= TUNE.burnTick - 1e-9 && s.alive && s.burnT > 0) { // every 0.25 s (15 ticks, float-safe)
      s.burnAcc -= TUNE.burnTick;
      damageShip(w, s, s.burnDps * TUNE.burnTick, BURN_O);
    }
    if (!s.alive) return;
    s.burnT -= dt * (s.ctl.repair ? TUNE.burnRepairMul : 1);
    if (s.burnT <= 0) endBurn(w, s);
  }
  if (s.bubN > 0) {
    s.bubT -= dt;
    if (s.bubT <= 0) popBubble(w, s); // the bubble pops
  }
  s.bubStage = Math.floor(Math.min(3, s.bubN));
  if (s.stunT > 0) {
    s.stunT -= dt;
    if (s.stunT <= 0) { s.stunT = 0; s.stunSafe = TUNE.stunSafe; statusEv(w, s, 'stun', false, 0, 0, false); }
  } else if (s.stunSafe > 0) s.stunSafe = Math.max(0, s.stunSafe - dt);
  if (s.jamT > 0) {
    const g = s.jamGhost;
    if (g) { g.x += g.vx * dt; g.y += g.vy * dt; }
    s.jamT -= dt;
    if (s.jamT <= 0) { s.jamT = 0; statusEv(w, s, 'jammed', false, 0, 0, false); }
  }
}

// Ends a status early with its event (energy cell on jam, PATCH-UP on burn and bubbles, a maneuver on bubbles).
export function endStatus(w, s, id) {
  if (id === 'burn' && s.burnT > 0) endBurn(w, s);
  else if (id === 'bubbled' && s.bubN > 0) popBubble(w, s);
  else if (id === 'stun' && s.stunT > 0) { s.stunT = 0; s.stunSafe = TUNE.stunSafe; statusEv(w, s, 'stun', false, 0, 0, false); }
  else if (id === 'jammed' && s.jamT > 0) { s.jamT = 0; statusEv(w, s, 'jammed', false, 0, 0, false); }
}

// Docking, warp, respawn, yield: every status gone at once (no events; the HUD reads the fields).
export function clearStatuses(s) {
  s.burnT = 0; s.burnDps = 0; s.burnAcc = 0; s.burnWild = false;
  s.bubN = 0; s.bubT = 0; s.bubStage = 0;
  s.stunT = 0; s.stunSafe = 0;
  s.jamT = 0;
}

// ---------------------------------------------------------------- kicks

export function addKick(w, s, dvx, dvy) {
  if (!s.alive || s.immovable || s.braceT > 0) return;
  const h = heft(s);
  s.vx += dvx / h; s.vy += dvy / h;
}
