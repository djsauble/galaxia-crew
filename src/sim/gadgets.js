// Defense and drive items (10 §5): passives into s.pass, the four gadgets, the four maneuvers, blinkDest, and the
// world lists they leave behind (w.clouds, w.decoys, w.puffs). Collisions and the ram hit live in collide.js.
// The gadget and maneuver slots' cooldown and charges are fitted by ships.refreshStats; the use counters are ships'.
import { angDiff, localToWorld } from './util.js';
import { SUN, WORLD_R, TUNE } from './data.js';
import { TECH, techMk, COMBAT_LINES } from './techdata.js';
import { emit, say, floatText, hostile, canAffect, stationOff, K, maneuverRate, gadgetRate } from './core.js';
import { damageShip, applyStatus, endStatus, addKick } from './damage.js';
import { popRocket, strikeEntry } from './heavies.js';

// Ids are the brief's (fixed). Lines and the floating verbs are COMBAT_LINES' 'gadget.<id>' and 'shout.<id>'.
const GADGET = { aegis: 'overcharge', nanostitch: 'patchup', plate: 'brace', smoke: 'smokescreen' };
const MANEUVER = { blink: 'blink', springy: 'boing', ram: 'ramspeed', boosters: 'afterburn' };
const CAP = { puffs: 96, clouds: 6, decoys: 6 }; // 10 0.5: a full list skips the new spawn
const SMOKE_LINGER = 0.1; // s that smokeFreshT outlives the last tick inside the ship's own cloud

const NEUTRAL = Object.freeze({
  shieldMul: 1, hullMul: 1, armorAdd: 0, thrustMul: 1, vmaxMul: 1, turnMul: 1, warpMul: 1, aimErrMul: 1,
  rocketTurnMul: 1, regenPct: 0, assist: 0, bounce: 0, harmlessBumps: 0,
});

// ---------------------------------------------------------------- numbers

// The crew's ship uses its mark (techMk is precomputed); every other ship uses Mk I with the item's ai numbers on
// top, so no perk (10 §7), merged once per item so per-tick callers never allocate.
const AI = {};
function num(s, t) {
  if (s.isPlayer) return techMk(t.id, t.mk);
  return AI[t.id] || (AI[t.id] = Object.freeze({ ...techMk(t.id, 1), ...TECH[t.id].ai }));
}

// ---------------------------------------------------------------- passives

// Fills out (s.pass) from the fitted defense and drive (10 §5). Only the crew's ship gets passives (10 5.1).
// assist and bounce hold the factors themselves (flight assist 1.65, bounce 1.8); 0 keeps v1's 1.1 and 1.45.
export function techPassives(s, out = s.pass || (s.pass = {})) {
  Object.assign(out, NEUTRAL);
  const d = s.tech?.defense, v = s.tech?.drive;
  if (!s.isPlayer) return out;
  if (d && GADGET[d.id]) {
    const n = num(s, d);
    if (d.id === 'aegis') out.shieldMul = n.shieldMul;
    else if (d.id === 'nanostitch') out.regenPct = n.regenPct;
    else if (d.id === 'plate') { out.hullMul = n.hullMul; out.armorAdd = n.armor; }
    else { out.aimErrMul = n.aimErrMul; out.rocketTurnMul = n.rocketTurnMul; }
  }
  if (v && MANEUVER[v.id]) {
    const n = num(s, v);
    if (v.id === 'blink') out.warpMul = n.warpMul;
    else if (v.id === 'springy') { out.turnMul = n.turnMul; out.assist = n.assist; out.bounce = n.bounce; out.harmlessBumps = 1; }
    else if (v.id === 'ram') out.thrustMul = n.thrustMul;
    else out.vmaxMul = n.vmaxMul;
  }
  return out;
}

// ---------------------------------------------------------------- lines, denials, shared bits

const SAID = new WeakMap(); // ship -> { key: w.t when last said }, for the 4 s denial limit (10 10.4)
function line(w, s, key, gap) {
  const L = COMBAT_LINES[key];
  if (!L) return;
  if (gap) {
    let m = SAID.get(s);
    if (!m) SAID.set(s, (m = {}));
    if (m[key] != null && w.t - m[key] < gap) return;
    m[key] = w.t;
  }
  say(w, L.text, L.tone, L.role, L.verb ?? null);
}

// A press that did nothing: costs nothing, the event always fires (for the sound), the line at most every 4 s.
// The AI only presses when it is ready, so a refused AI press is silent.
function deny(w, s, what, reason) {
  if (!s.isPlayer) return false;
  emit(w, { type: 'denied', what, reason, player: true });
  line(w, s, `denied.${what}.${reason}`, 4);
  return false;
}

// One use: noise stamp, the event, and the verb floating over any other ship (the HUD shouts the crew's own from
// the gadget and maneuver events, 70 3.6.3).
function used(w, s, what, id, dur, ev) {
  s.lastLoudT = w.t;
  ev.type = what; ev.ship = s; ev.id = id; ev.dur = dur; ev.player = !!s.isPlayer;
  emit(w, ev);
  const v = !s.isPlayer && COMBAT_LINES[`shout.${id}`];
  if (v) floatText(w, s.x, s.y, v.text, 'verb');
}

const srcOf = (s) => Object.freeze({ srcTeam: s.team, fromPlayer: !!s.isPlayer, spar: !!s.spar });
const sternOf = (s, out) => (s.hull?.sternMount ? localToWorld(s, s.hull.sternMount[0], s.hull.sternMount[1], out) : localToWorld(s, -s.radius, 0, out));
// Reused applyStatus options. src is a ship or a list entry's frozen snapshot; srcTeam / fromPlayer win when set.
const STAT = { src: null, srcTeam: null, fromPlayer: null, dps: 0, wild: false, raw: false };

// ---------------------------------------------------------------- gadgets (engineer)

export function useGadget(w, s) {
  if (!s.alive) return false;
  const t = s.tech?.defense;
  if (!t || !GADGET[t.id]) return deny(w, s, 'gadget', 'none');
  const id = GADGET[t.id], n = num(s, t), g = s.gadget;
  if (id !== 'patchup' && stationOff(s, 'reactor')) return deny(w, s, 'gadget', 'offline');
  if (!s.isPlayer && s.stunT > 0) return deny(w, s, 'gadget', 'stunned'); // the crew's engineer is never stunned
  if (g.charge < g.cooldown) return deny(w, s, 'gadget', 'cooldown');
  let dur;
  if (id === 'overcharge') {
    dur = s.overT = n.dur;
    if (n.surge > 0) topUp(s, n.surge * s.shCap);
  } else if (id === 'patchup') {
    dur = s.patchT = n.patchDur;
    const safe = s.isPlayer ? TUNE.stationSafePlayer : TUNE.stationSafeAI;
    for (const st of s.stations) {
      if (!st.offline || st.latched) continue;
      st.offline = false; st.integ = Math.max(st.integ, n.reviveInteg); st.safeUntil = w.t + safe;
      emit(w, { type: 'station', ship: s, st, off: false, player: !!s.isPlayer });
    }
    endStatus(w, s, 'burn');
    endStatus(w, s, 'bubbled');
  } else if (id === 'brace') {
    dur = s.braceT = n.dur;
  } else {
    dur = n.cloudDur;
    smokescreen(w, s, n);
  }
  g.charge = 0;
  g.activeT = g.activeMax = dur;
  used(w, s, 'gadget', id, dur, {});
  if (s.isPlayer) line(w, s, `gadget.${id}`, 0);
  return true;
}

// Surge (Mk III): an instant top-up split by the current focus; what one arc cannot hold spills to the other.
function topUp(s, add) {
  const f = add * s.foreShare, a = add - f;
  const roomF = Math.max(0, s.capFore - s.shFore), roomA = Math.max(0, s.capAft - s.shAft);
  const gf = Math.min(roomF, f), ga = Math.min(roomA, a);
  const sf = Math.min(roomF - gf, a - ga);
  s.shFore += gf + sf;
  s.shAft += ga + Math.min(roomA - ga, f - gf);
}

// SMOKESCREEN (10 5.5): a cloud, a decoy off the stern, every hostile within jamR jammed, their rockets fooled.
const SM = { x: 0, y: 0 };
function smokescreen(w, s, n) {
  if (w.clouds.length < CAP.clouds) {
    w.clouds.push({ x: s.x, y: s.y, vx: s.vx * n.cloudDrift, vy: s.vy * n.cloudDrift, r: n.cloudR, t: 0, dur: n.cloudDur,
      owner: s.id, team: s.team, player: !!s.isPlayer, jam: n.jamAfter });
    emit(w, { type: 'smoke', x: s.x, y: s.y, r: n.cloudR, dur: n.cloudDur, team: s.team, player: !!s.isPlayer });
  }
  let decoy = null;
  if (w.decoys.length < CAP.decoys) {
    const p = sternOf(s, SM), ca = Math.cos(s.a), sa = Math.sin(s.a);
    decoy = { id: w.nextId++, x: p.x, y: p.y, vx: s.vx * n.cloudDrift - ca * n.decoySpeed, vy: s.vy * n.cloudDrift - sa * n.decoySpeed,
      life: n.decoyLife, owner: s.id, team: s.team };
    w.decoys.push(decoy);
  }
  const R2 = n.jamR * n.jamR;
  STAT.src = s;
  for (const o of w.ships) {
    if (o === s || !o.alive || !hostile(s.team, o.team)) continue;
    if ((o.x - s.x) ** 2 + (o.y - s.y) ** 2 <= R2) applyStatus(w, o, 'jammed', n.jam, STAT);
  }
  STAT.src = null;
  if (!decoy) return;
  for (const r of w.rockets) if (hostile(r.team, s.team) && (r.x - s.x) ** 2 + (r.y - s.y) ** 2 <= R2) r.decoy = decoy.id;
}

// ---------------------------------------------------------------- maneuvers (helm)

export function useManeuver(w, s) {
  if (!s.alive) return false;
  const t = s.tech?.drive;
  if (!t || !MANEUVER[t.id]) return deny(w, s, 'maneuver', 'none');
  const id = MANEUVER[t.id], n = num(s, t), m = s.maneuver;
  if (stationOff(s, 'engine')) return deny(w, s, 'maneuver', 'offline');
  if (s.stunT > 0) return deny(w, s, 'maneuver', 'stunned');
  if (m.charge < m.cooldown) return deny(w, s, 'maneuver', 'cooldown');
  const ev = {};
  let dur = 0;
  if (id === 'blink') {
    // an AI kit may jump further (the Destiny's 500 u, 10 §7: enemies.js sets s.ai.blinkDist)
    if (!blinkDest(w, s, s.ctl?.heading ?? s.a, s.ai?.blinkDist || n.dist, BD)) return deny(w, s, 'maneuver', 'blocked');
    ev.fromX = s.x; ev.fromY = s.y;
    s.x = BD.x; s.y = BD.y;
    ev.toX = s.x; ev.toY = s.y;
    blinkAway(w, s, n);
  } else if (id === 'boing') {
    boing(w, s, n);
    ev.r = n.r;
  } else if (id === 'ramspeed') {
    dur = s.ramT = n.burst;
    s.ramWinT = 0;
  } else {
    dur = s.afterT = n.dur;
    s.puffT = 0;
    ignite(w, s, n);
  }
  m.charge = Math.max(0, m.charge - m.cooldown); // Double Blink holds two cooldowns' worth
  m.activeT = m.activeMax = dur;
  endStatus(w, s, 'bubbled'); // every maneuver pops its own ship free (10 5.1)
  ev.x = s.x; ev.y = s.y;
  used(w, s, 'maneuver', id, dur, ev);
  return true;
}

// ---- BLINK (10 5.6)

const BD = { x: 0, y: 0 };

// The farthest clear point along dir: the full distance, then back in steps, minDist last; false when none is.
// The crew's BLINK and every AI blink go through here.
export function blinkDest(w, s, dir, dist, out) {
  const n = techMk('blink', 1), cx = Math.cos(dir), cy = Math.sin(dir), lo = Math.min(dist, n.minDist);
  for (let d = dist; ; d = Math.max(lo, d - n.step)) {
    const x = s.x + cx * d, y = s.y + cy * d;
    if (clearAt(w, s, x, y)) { out.x = x; out.y = y; return true; }
    if (d <= lo) return false;
  }
}

function clearAt(w, s, x, y) {
  const r = s.radius, d2 = x * x + y * y, hot = SUN.heatR + r;
  if (d2 >= WORLD_R * WORLD_R || d2 <= hot * hot) return false;
  if (inAny(x, y, r + 20, w.planets) || inAny(x, y, r + 20, w.asteroids)) return false;
  for (const p of w.props) {
    if (p.kind === 'rock' && (p.x - x) ** 2 + (p.y - y) ** 2 < (p.r + r + 20) ** 2) return false;
  }
  for (const o of w.ships) {
    if (o !== s && o.alive && (o.x - x) ** 2 + (o.y - y) ** 2 < (o.radius + r) ** 2) return false;
  }
  for (const e of w.kegs) { // an armed keg or mine this ship would set off (kegs measure to the hull, mines to the centre)
    if (!e.armed || !hostile(e.team, s.team)) continue;
    const d = Math.hypot(e.x - x, e.y - y);
    if ((e.trigCentre ? d : d - r) < e.trig) return false;
  }
  return true;
}

function inAny(x, y, pad, list) {
  for (const b of list) if ((b.x - x) ** 2 + (b.y - y) ** 2 < (b.radius + pad) ** 2) return true;
  return false;
}

// After the jump: a moment of invulnerability, rockets chasing us go blind, ships aiming at us are jammed.
function blinkAway(w, s, n) {
  s.invuln = Math.max(s.invuln || 0, n.invuln);
  for (const r of w.rockets) if (r.target === s.id && hostile(r.team, s.team)) r.blind = Math.max(r.blind || 0, n.blindRockets);
  STAT.src = s;
  for (const o of w.ships) {
    if (o.ai && o.alive && o.ai.target === s.id && hostile(o.team, s.team)) applyStatus(w, o, 'jammed', n.jam, STAT);
  }
  STAT.src = null;
}

// ---- BOING (10 5.7)

function boing(w, s, n) {
  const R = n.r, R2 = R * R;
  STAT.src = s;
  for (const o of w.ships) {
    if (o === s || !o.alive || o.team === s.team) continue;
    if (!hostile(s.team, o.team) && o.team !== 'N') continue; // neutrals are shoved too, harmlessly
    const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy) || 1, sd = Math.max(0, d - o.radius);
    if (sd > R) continue;
    applyStatus(w, o, 'stun', n.stun, STAT); // a turret in range stops turning; neutrals refuse statuses
    if (o.immovable || o.braceT > 0) continue;
    const k = n.kick * (1 - 0.5 * sd / R);
    addKick(w, o, (dx / d) * k, (dy / d) * k);
    o.flungT = n.flung; o.flungBy = s.id;
    emit(w, { type: 'fling', ship: o, by: s, player: !!o.isPlayer });
  }
  STAT.src = null;
  for (const r of w.rockets) {
    if (!hostile(r.team, s.team) || !near(r, s, R2)) continue;
    r.a = Math.atan2(r.y - s.y, r.x - s.x); r.blind = Math.max(r.blind || 0, n.rocketBlind); r.decoy = null;
  }
  for (const e of w.kegs) { // shoved, never set off (an anchored mine's push is updateKegs' to apply)
    if (!hostile(e.team, s.team) || !near(e, s, R2)) continue;
    const dx = e.x - s.x, dy = e.y - s.y, d = Math.hypot(dx, dy) || 1;
    e.vx = (dx / d) * n.kegPush; e.vy = (dy / d) * n.kegPush;
  }
  if (n.returnToSender) { // hostile bolts, pellets and bubbles turn round and are ours now
    const src = srcOf(s);
    for (const p of w.shots) if (hostile(p.team, s.team) && near(p, s, R2)) flip(p, s, src);
    for (const b of w.bubbles) if (hostile(b.team, s.team) && near(b, s, R2)) { flip(b, s, src); b.lockId = null; }
  }
  const bs = w.bubbles;
  for (let i = bs.length - 1; i >= 0; i--) {
    const b = bs[i];
    if (!hostile(b.team, s.team) || !near(b, s, R2)) continue;
    emit(w, { type: 'bubblePop', x: b.x, y: b.y, why: 'burst', player: !!b.player });
    bs[i] = bs[bs.length - 1]; bs.pop();
  }
}

const near = (p, s, R2) => (p.x - s.x) ** 2 + (p.y - s.y) ** 2 <= R2;
function flip(p, s, src) {
  p.vx = -p.vx; p.vy = -p.vy;
  p.team = s.team; p.player = !!s.isPlayer; p.src = src; p.sub = null;
  if ('faction' in p) p.faction = s.faction;
}

// ---- AFTERBURN (10 5.9)

const BURN = new WeakMap(); // ship -> its current burn: { id, src, lit, dps, burnDps }
function ignite(w, s, n) {
  let b = BURN.get(s);
  if (!b) BURN.set(s, (b = {}));
  const ai = s.isPlayer ? 1 : TUNE.aiHeavyMul * (s.dmgMul ?? 1) * (s.heavyMul ?? 1); // the helm's weapon: GUNS power no
  b.id = w.nextId++; b.src = srcOf(s); b.lit = false;
  b.dps = n.puffDps * K(s) * ai; b.burnDps = n.trailBurn * K(s) * ai;
  if (!(n.kick > 0)) return;
  // Kick-Start (Mk III): enemies close behind inside the rear cone are shoved away and set burning
  const back = s.a + Math.PI;
  STAT.src = s; STAT.dps = b.burnDps;
  for (const o of w.ships) {
    if (o === s || !o.alive || !hostile(s.team, o.team)) continue;
    const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy) || 1;
    if (d - o.radius > n.kickR || Math.abs(angDiff(back, Math.atan2(dy, dx))) > n.kickCone) continue;
    addKick(w, o, (dx / d) * n.kick, (dy / d) * n.kick);
    applyStatus(w, o, 'burn', n.trailBurnDur, STAT);
  }
  STAT.src = null; STAT.dps = 0;
}

const PP = { x: 0, y: 0 };
function dropPuff(w, s, n) {
  const b = BURN.get(s);
  if (!b || w.puffs.length >= CAP.puffs) return;
  const p = sternOf(s, PP);
  w.puffs.push({ x: p.x, y: p.y, r: n.puffR, t: 0, dur: n.puffLife, burnId: b.id, owner: s.id, dps: b.dps, burnDps: b.burnDps,
    burnDur: n.trailBurnDur, src: b.src, team: s.team, player: !!s.isPlayer });
  if (!b.lit) { b.lit = true; emit(w, { type: 'trailLit', ship: s, x: p.x, y: p.y }); }
}

// ---------------------------------------------------------------- per tick

// Recharge (power-driven for the crew, rate 1 for AI; paused while the needed station is offline), active timers
// and their end events, PATCH-UP's heal, Nano-Stitch's passive hull regen, and the afterburn trail.
export function gadgetTick(w, s, dt) {
  if (!s.alive) return;
  const d = s.tech?.defense, v = s.tech?.drive;
  if (d && GADGET[d.id]) {
    const g = s.gadget, n = num(s, d), id = GADGET[d.id];
    if (!stationOff(s, 'reactor')) charge(w, s, g, (s.isPlayer ? gadgetRate(s) : 1) * dt, 'gadget', id);
    if (s.patchT > 0) s.hp = Math.min(s.maxHp, s.hp + (n.heal / 100) * s.maxHp / n.patchDur * Math.min(dt, s.patchT));
    if (g.activeT > 0) {
      const left = id === 'overcharge' ? s.overT - dt : id === 'patchup' ? s.patchT - dt : id === 'brace' ? s.braceT - dt : g.activeT - dt;
      g.activeT = Math.max(0, left);
      if (g.activeT <= 0) emit(w, { type: 'gadgetEnd', ship: s, id, player: !!s.isPlayer });
    }
    if (s.isPlayer && s.pass?.regenPct > 0 && s.hp < s.maxHp && w.t - (s.lastHitT ?? -1e9) >= n.regenPause) {
      s.hp = Math.min(s.maxHp, s.hp + s.maxHp * (s.pass.regenPct / 100) * dt);
    }
  }
  if (s.overT > 0) s.overT = Math.max(0, s.overT - dt);
  if (s.patchT > 0) s.patchT = Math.max(0, s.patchT - dt);
  if (s.braceT > 0) s.braceT = Math.max(0, s.braceT - dt);
  if (v && MANEUVER[v.id]) {
    const m = s.maneuver, n = num(s, v), id = MANEUVER[v.id];
    const engOff = stationOff(s, 'engine'); // a running RAMMING SPEED or AFTERBURN stops at once
    if (!engOff) charge(w, s, m, (s.isPlayer ? maneuverRate(s) : 1) * dt, 'maneuver', id);
    if (s.ramT > 0) {
      s.ramT = engOff ? 0 : Math.max(0, s.ramT - dt);
      m.activeT = s.ramT;
      if (!s.ramT) endBurst(w, s, id, false);
    }
    if (s.afterT > 0) {
      s.afterT = engOff ? 0 : Math.max(0, s.afterT - dt);
      m.activeT = s.afterT;
      if (!s.afterT) endBurst(w, s, id, false);
      else for (s.puffT -= dt; s.puffT <= 0; s.puffT += n.puffEvery) dropPuff(w, s, n);
    }
  }
  if (s.ramWinT > 0) s.ramWinT = Math.max(0, s.ramWinT - dt);
  if (s.smokeFreshT > 0) s.smokeFreshT = Math.max(0, s.smokeFreshT - dt);
}

const endBurst = (w, s, id, hit) => emit(w, { type: 'maneuverEnd', ship: s, id, player: !!s.isPlayer, hit });

// charge fills to cooldown x charges; the crew gets 'ready' each time one more use becomes available.
function charge(w, s, g, add, what, id) {
  const cap = g.cooldown * g.charges;
  if (!(g.cooldown > 0) || !(g.charge < cap)) return;
  const before = Math.floor(g.charge / g.cooldown + 1e-9);
  g.charge = Math.min(cap, g.charge + add);
  if (s.isPlayer && Math.floor(g.charge / g.cooldown + 1e-9) > before) emit(w, { type: 'ready', what, id, player: true });
}

// ---------------------------------------------------------------- world lists

// Trail puffs sit still and burn whatever their owner can affect (one dose per burn per tick, however many of its
// puffs overlap); hostile rockets touching one are destroyed, kegs and mines touching one go off (10 5.9, 4.2).
const PUFF_O = { x: 0, y: 0, vsShield: 1, vsHull: 1, pierce: 0, noShield: false, stationMul: 0, sub: null, src: null, srcTeam: null, fromPlayer: false, why: 'boosters', tick: true };
const SEEN = []; // burn ids that already dosed the current ship this tick (scratch)
export function updatePuffs(w, dt) {
  const ps = w.puffs;
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    p.t += dt;
    if (p.t >= p.dur) { ps[i] = ps[ps.length - 1]; ps.pop(); }
  }
  if (!ps.length) return;
  for (const o of w.ships) {
    SEEN.length = 0;
    for (let i = 0; i < ps.length && o.alive; i++) {
      const p = ps[i];
      if (SEEN.includes(p.burnId) || !canAffect(p.team, p.src.fromPlayer, o)) continue;
      if ((o.x - p.x) ** 2 + (o.y - p.y) ** 2 >= (p.r + o.radius) ** 2) continue;
      SEEN.push(p.burnId);
      PUFF_O.x = p.x; PUFF_O.y = p.y; PUFF_O.src = p.src; PUFF_O.srcTeam = p.src.srcTeam; PUFF_O.fromPlayer = p.src.fromPlayer;
      damageShip(w, o, p.dps * dt, PUFF_O);
      if (!o.alive) break;
      STAT.src = p.src; STAT.dps = p.burnDps;
      applyStatus(w, o, 'burn', p.burnDur, STAT);
    }
  }
  PUFF_O.src = null; STAT.src = null; STAT.dps = 0;
  const rs = w.rockets;
  for (let i = rs.length - 1; i >= 0; i--) {
    const r = rs[i];
    for (const p of ps) {
      if (hostile(r.team, p.team) && (r.x - p.x) ** 2 + (r.y - p.y) ** 2 < p.r * p.r) { popRocket(w, r, 'puff'); break; }
    }
  }
  for (const e of w.kegs) { // anyone's keg or mine goes off
    for (const p of ps) {
      if ((e.x - p.x) ** 2 + (e.y - p.y) ** 2 < (p.r + (e.r ?? 16)) ** 2) { strikeEntry(w, e); break; }
    }
  }
}

// Clouds drift and run out. Hostile ships inside are jammed while inside and for cloud.jam after. A crew ship with
// Sucker Punch inside a cloud it made keeps smokeFreshT topped up: the renderer's gold muzzle flashes read it
// (weapons.js and heavies.js apply the +25% themselves).
export function updateClouds(w, dt) {
  const cs = w.clouds;
  for (let i = cs.length - 1; i >= 0; i--) {
    const c = cs[i];
    c.t += dt; c.x += c.vx * dt; c.y += c.vy * dt;
    if (c.t >= c.dur) { cs[i] = cs[cs.length - 1]; cs.pop(); }
  }
  if (!cs.length) return;
  for (const o of w.ships) {
    if (!o.alive) continue;
    for (const c of cs) {
      if ((o.x - c.x) ** 2 + (o.y - c.y) ** 2 >= c.r * c.r) continue;
      if (o.id === c.owner) {
        const d = o.tech?.defense;
        if (o.isPlayer && d?.id === 'smoke' && num(o, d).suckerPunch > 0) o.smokeFreshT = SMOKE_LINGER;
      } else if (hostile(c.team, o.team)) {
        STAT.srcTeam = c.team; STAT.fromPlayer = c.player;
        applyStatus(w, o, 'jammed', c.jam, STAT);
      }
    }
  }
  STAT.srcTeam = STAT.fromPlayer = null;
}

// Decoys drift away from the stern and burn out.
export function updateDecoys(w, dt) {
  const ds = w.decoys;
  for (let i = ds.length - 1; i >= 0; i--) {
    const d = ds[i];
    d.life -= dt; d.x += d.vx * dt; d.y += d.vy * dt;
    if (d.life <= 0) { emit(w, { type: 'spark', x: d.x, y: d.y }); ds[i] = ds[ds.length - 1]; ds.pop(); }
  }
}

// Inside a cloud of its own team: cannot be locked or targeted (10 5.5).
export function hiddenInSmoke(w, s) {
  for (const c of w.clouds) if (c.team === s.team && (s.x - c.x) ** 2 + (s.y - c.y) ** 2 < c.r * c.r) return true;
  return false;
}
