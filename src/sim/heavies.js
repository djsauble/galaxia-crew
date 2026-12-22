// Heavy weapons (10 4.8 to 4.12): Singularity torpedoes and wells, Cuddle Swarm rockets, Dragonfire flames,
// Powder Kegs and mission mines. Owns w.rockets, w.torps, w.wells, w.kegs (kegs and mines) and w.flames.
// One code path for the crew and AI ships: the crew uses its fitted mark, AI ships Mk I with the `ai` numbers.
import { clamp, lerp, angDiff, localToWorld } from './util.js';
import { TUNE } from './data.js';
import { MT } from './missiondata.js';
import { TECH, techMk, COMBAT_LINES } from './techdata.js';
import { emit, say, hostile, canAffect, stationOf, stationOff, K, heft, shipById, anchorPos, gunsDmgMul, lockRange } from './core.js';
import { damageShip, applyStatus, addKick } from './damage.js';
import { FP, launchFp, heavyZ } from './fp.js';

// Caps (10 0.5): a full list skips the new spawn and charges nothing.
const ROCKET_CAP = 64, TORP_CAP = 4, WELL_CAP = 4, FLAME_CAP = 8;
const KEG_CAP = TUNE.kegCap, MINE_CAP = TUNE.mineCap, AI_HEAVY = TUNE.aiHeavyMul;
const CD_FRIGATE = 1.6, CD_FLAGSHIP = 1.25, FLAG_ROW_CD = 10;   // AI cooldowns (10 4.8, §7: keg rows every 10 s)
const ROW_GAP = 44;           // spacing of a flagship's keg row
const LINE_GAP = 4;           // a denied line repeats at most once per 4 s per reason (10 10.4)
const TORP_R = 10, DECOY_R = 16, ROCKET_KEG_PAD = 6;

// Per-world state that is not part of the world's shape.
const VOLLEYS = new WeakMap();   // w -> swarm volleys still launching (10 4.10 step 2)
const LINE_T = new WeakMap();    // w -> { reason: w.t of the last denied line }
const WARN = new WeakMap();      // w -> rockets chasing the crew at the last tick (lockWarn)
const HUGS = new WeakMap();      // ship -> recent Hug Pile hit times

// Scratch (no allocation in the per-tick loops).
const P = { x: 0, y: 0 }, Q = { x: 0, y: 0 }, AN = { x: 0, y: 0, vx: 0, vy: 0 };
const DO = {}, SO = {};

const snap = (s) => Object.freeze({ srcTeam: s.team, fromPlayer: !!s.isPlayer, spar: !!s.spar });
const gone = (s) => !s || !s.alive || s.gone;

// heavy.live: ids of the ship's torpedo or flame in flight.
function liveAdd(s, id) { if (Array.isArray(s.heavy.live)) s.heavy.live.push(id); else s.heavy.live = [id]; }
function liveDel(s, id) {
  const l = s && s.heavy && s.heavy.live;
  if (!Array.isArray(l)) return;
  const i = l.indexOf(id);
  if (i >= 0) { l[i] = l[l.length - 1]; l.pop(); }
}

// One damageShip call with an entry's or item's multipliers (the options object is reused).
function hurt(w, ship, amount, x, y, m, src, why, sub = null) {
  DO.x = x; DO.y = y; DO.vsShield = m.vsShield; DO.vsHull = m.vsHull; DO.pierce = m.pierce; DO.noShield = false;
  DO.stationMul = m.stationMul; DO.sub = sub; DO.src = src; DO.srcTeam = src.srcTeam; DO.fromPlayer = src.fromPlayer; DO.why = why;
  DO.tick = why === 'dragonfire'; // the flame hurts every tick: its events are summed (damage.js)
  return damageShip(w, ship, amount, DO);
}

function status(w, ship, id, dur, src, dps = 0, wild = false) {
  SO.src = src; SO.dps = dps; SO.wild = wild; SO.raw = false;
  return applyStatus(w, ship, id, dur, SO);
}

// ---------------------------------------------------------------- shared helpers

function mountOf(s, out) {
  const m = s.hull && s.hull.heavyMount;
  return m ? localToWorld(s, m[0], m[1], out) : localToWorld(s, s.radius * 0.6, 0, out);
}

// The firer's lock: the gunner's lock for the crew, the AI's target otherwise.
function lockOf(w, s) {
  const t = s.isPlayer ? w.lock : s.ctl && s.ctl.targetId != null ? shipById(w, s.ctl.targetId) : null;
  return gone(t) ? null : t;
}

// Where a locked part sits (10 1.7): 'weapons' is guns while it is online, else heavy; centre when missing.
function partPos(t, sub, out) {
  let st = null;
  if (sub === 'weapons') { st = stationOf(t, 'guns'); if (!st || st.offline) st = stationOf(t, 'heavy'); } else if (sub) st = stationOf(t, sub);
  if (st && !st.offline) return localToWorld(t, st.lx, st.ly, out);
  out.x = t.x; out.y = t.y;
  return out;
}

// own: inside a cloud this ship made (Sucker Punch); otherwise a cloud of its team (hidden from the other side).
function inSmoke(w, s, own) {
  for (const c of w.clouds) {
    if (own ? c.owner !== s.id : c.team !== s.team) continue;
    const dx = s.x - c.x, dy = s.y - c.y;
    if (dx * dx + dy * dy < c.r * c.r) return true;
  }
  return false;
}

// Table value -> damage (10 4.8): crew K x GUNS power (x Sucker Punch inside its own smoke, 10 5.5);
// AI K x aiHeavyMul x dmgMul x heavyMul.
function heavyScale(w, s) {
  if (!s.isPlayer) return K(s) * AI_HEAVY * (s.dmgMul ?? 1) * (s.heavyMul ?? 1);
  const d = s.tech && s.tech.defense;
  const punch = (d && d.id === 'smoke' && techMk('smoke', d.mk)?.suckerPunch) || 0;
  return K(s) * gunsDmgMul(s) * (punch > 0 && inSmoke(w, s, true) ? 1 + punch : 1);
}

function cooldownOf(s, e) {
  if (s.isPlayer) return e.cd;
  if (e.id === 'kegs') return s.type === 'flagship' ? FLAG_ROW_CD : e.ai.every;
  return e.cd * (s.type === 'flagship' ? CD_FLAGSHIP : e.ai.cdMul ?? CD_FRIGATE);
}

// True when the sun or a planet lies on the segment (flames and cone effects).
function bodyBetween(w, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
  for (const b of w.bodies) {
    let u = L2 > 0 ? ((b.x - x1) * dx + (b.y - y1) * dy) / L2 : 0;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const px = x1 + dx * u - b.x, py = y1 + dy * u - b.y;
    if (px * px + py * py < b.radius * b.radius) return true;
  }
  return false;
}

function touchesBody(w, x, y, pad) {
  for (const b of w.bodies) {
    const dx = x - b.x, dy = y - b.y, r = b.radius + pad;
    if (dx * dx + dy * dy < r * r) return true;
  }
  return false;
}

function popBubble(w, i) {
  const b = w.bubbles[i];
  emit(w, { type: 'bubblePop', x: b.x, y: b.y, why: 'burst', player: b.player });
  w.bubbles[i] = w.bubbles[w.bubbles.length - 1];
  w.bubbles.pop();
}

// Blasts and cones destroy hostile rockets and bubbles in reach and set off every keg and mine (a keg blast
// leaves the kegs to its chain rule, which has its own delay).
function clearArea(w, team, x, y, r, cone, kegs = true) {
  const r2 = r * r;
  for (let i = w.rockets.length - 1; i >= 0; i--) {
    const k = w.rockets[i];
    if (hostile(team, k.team) && inArea(k.x - x, k.y - y, r2, cone)) popRocket(w, k, 'blast');
  }
  for (let i = w.bubbles.length - 1; i >= 0; i--) {
    const b = w.bubbles[i];
    if (hostile(team, b.team) && inArea(b.x - x, b.y - y, r2, cone)) popBubble(w, i);
  }
  if (kegs) for (const e of w.kegs) if (inArea(e.x - x, e.y - y, r2, cone)) strikeEntry(w, e);
}

function inArea(dx, dy, r2, cone) {
  const d2 = dx * dx + dy * dy;
  if (d2 > r2) return false;
  return !cone || d2 < 1 || Math.abs(angDiff(cone.a, Math.atan2(dy, dx))) <= cone.half;
}

// ---------------------------------------------------------------- firing (10 4.8)

function deny(w, s, reason) {
  if (!s.isPlayer) return false;
  emit(w, { type: 'denied', what: 'heavy', reason, player: true });
  const line = COMBAT_LINES[`denied.heavy.${reason}`];
  if (line && line.text) {
    let last = LINE_T.get(w);
    if (!last) LINE_T.set(w, (last = {}));
    if (!(w.t - (last[reason] ?? -1e9) < LINE_GAP)) {
      last[reason] = w.t;
      say(w, line.text, line.tone, line.role, line.verb);
    }
  }
  return false;
}

function flameOf(w, s) {
  for (const f of w.flames) if (f.owner === s.id) return f;
  return null;
}

function heavyEvent(w, s, e, mk, x, y, a, targets) {
  emit(w, { type: 'heavy', wid: e.id, mk, x, y, a, ship: s, player: !!s.isPlayer, targets });
}

// One press of the weapons heavy button (or an AI's ctl.heavy). Costs only when something launched. updateShip
// counts the crew's uses (w.counters.heavyUses) and stamps lastLoudT when this returns true.
export function fireHeavy(w, s) {
  const t = s.tech && s.tech.heavy;
  const mk = t ? (s.isPlayer ? t.mk : 1) : 0;
  const e = t && FIRE[t.id] ? techMk(t.id, mk) : null;
  if (!e) return deny(w, s, 'none');
  if (stationOff(s, 'heavy')) return deny(w, s, 'offline');
  if (s.stunT > 0) return deny(w, s, 'stunned');
  const h = s.heavy || (s.heavy = { cd: 0, cdMax: 0, live: [] });
  if (h.cd > 0 || flameOf(w, s)) return deny(w, s, 'cooldown');
  if (s.isPlayer) {
    if (!((s.energy ?? 0) >= e.energy)) return deny(w, s, 'energy');
    if (e.usesOrdnance && w.c && !(w.c.ordnance >= e.ordnance)) return deny(w, s, 'ordnance');
  }
  if (!FIRE[t.id](w, s, e, mk)) return false;
  h.cdMax = cooldownOf(s, e); h.cd = h.cdMax;
  if (s.isPlayer) {
    s.energy -= e.energy;
    if (e.usesOrdnance && w.c) w.c.ordnance -= e.ordnance;
  }
  s.lastLoudT = w.t;
  return true;
}

const AIM3 = { a: 0, pitch: 0, d: 0 }; // fp.js launchFp's answer (3D mode)
const FIRE = { singularity: fireTorp, swarm: fireSwarm, dragonfire: fireFlame, kegs: fireKegs };

// ---------------------------------------------------------------- singularity (10 4.9)

function fireTorp(w, s, e, mk) {
  if (w.torps.length >= TORP_CAP) return false;
  const ai = !s.isPlayer, m = mountOf(s, P), three = w.fp && !ai;
  const speed = ai ? e.ai.speed : e.speed;
  let fuse = e.fuseDefault, a = s.ctl.aim ?? s.a;
  if (three) launchFp(w, m.x, m.y, heavyZ(s), speed, AIM3);
  const t = lockOf(w, s);
  if (three) { // 3D mode: at what the crosshair is on, or down the sight line
    a = AIM3.a;
    if (w.fp.hit.ship && !w.fp.jam) fuse = clamp(AIM3.d, e.fuseMin, e.fuseMax);
  } else if (t) {
    // the crew's fuse leads the lock point by the target's velocity; an AI's is the target's position at launch
    const lp = !ai && w.lockPoint && t === w.lock ? w.lockPoint : t;
    fuse = clamp(ai ? Math.hypot(lp.x - m.x, lp.y - m.y) : intercept(lp.x - m.x, lp.y - m.y, t.vx, t.vy, speed), e.fuseMin, e.fuseMax);
  }
  const sc = heavyScale(w, s);
  const k = {
    id: w.nextId++, x: m.x, y: m.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, fuse, mk, owner: s.id, src: snap(s),
    team: s.team, player: !!s.isPlayer,
    dmg: e.dmg * sc, wellR: e.wellR, blast: e.blastR, pull: ai ? e.ai.pull : e.pull, bonus: (e.horizonPer || 0) * sc, bonusCap: (e.horizonCap || 0) * sc,
  };
  if (w.fp) { k.z = heavyZ(s); k.vz = three ? Math.tan(AIM3.pitch) * speed : -k.z / Math.max(0.3, fuse / speed); }
  w.torps.push(k);
  liveAdd(s, k.id);
  heavyEvent(w, s, e, mk, m.x, m.y, a, null);
  return true;
}

// Distance a projectile at speed sp flies to meet a point at (dx, dy) moving at (vx, vy); the plain distance
// when it can never catch up.
function intercept(dx, dy, vx, vy, sp) {
  const a = vx * vx + vy * vy - sp * sp, b = 2 * (dx * vx + dy * vy), c = dx * dx + dy * dy;
  let t = -1;
  if (Math.abs(a) < 1e-9) t = b < 0 ? -c / b : -1;
  else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const r = Math.sqrt(disc), t1 = (-b - r) / (2 * a), t2 = (-b + r) / (2 * a);
      t = t1 > 0 && (t1 < t2 || t2 <= 0) ? t1 : t2;
    }
  }
  return t > 0 ? sp * t : Math.sqrt(c);
}

function openWell(w, k) {
  const S = TECH.singularity;
  if (w.wells.length >= WELL_CAP) { emit(w, { type: 'spark', x: k.x, y: k.y }); return; }
  w.wells.push({
    id: k.id, x: k.x, y: k.y, r: k.wellR, blast: k.blast, t: 0, dur: S.wellDur, pull: k.pull, dmg: k.dmg, eaten: 0,
    mk: k.mk, owner: k.owner, src: k.src, team: k.team, player: k.player, bonus: k.bonus, bonusCap: k.bonusCap,
  });
  if (w.fp) { w.wells[w.wells.length - 1].z = k.z || 0; w.fp.ez = k.z || 0; }
  emit(w, { type: 'wellOpen', x: k.x, y: k.y, r: k.wellR, dur: S.wellDur, team: k.team, player: k.player });
  if (w.fp) w.fp.ez = null;
}

// Torpedoes fly straight and open on their fuse, near a ship they can hurt, or on the sun or a planet;
// wells drag ships, bend shots and implode after 2.5 s.
export function updateTorps(w, dt) {
  const S = TECH.singularity;
  const torps = w.torps;
  for (let i = torps.length - 1; i >= 0; i--) {
    const k = torps[i];
    k.x += k.vx * dt; k.y += k.vy * dt;
    if (k.vz) k.z += k.vz * dt;
    k.fuse -= Math.hypot(k.vx, k.vy) * dt;
    let open = k.fuse <= 0 || touchesBody(w, k.x, k.y, TORP_R);
    for (let j = 0; !open && j < w.ships.length; j++) {
      const o = w.ships[j];
      if (gone(o) || !canAffect(k.team, k.src.fromPlayer, o)) continue;
      const dx = o.x - k.x, dy = o.y - k.y, dz = w.fp && k.player ? (o.z || 0) - k.z : 0, r = o.radius + S.proxR; // 3D mode: it may fly over
      if (dx * dx + dy * dy + dz * dz < r * r) open = true;
    }
    if (!open) continue;
    torps[i] = torps[torps.length - 1]; torps.pop();
    liveDel(shipById(w, k.owner), k.id);
    openWell(w, k);
  }
  const wells = w.wells;
  for (let i = wells.length - 1; i >= 0; i--) {
    const wl = wells[i];
    wl.t += dt;
    for (const o of w.ships) {
      if (gone(o) || o.immovable || o.braceT > 0 || !canAffect(wl.team, wl.src.fromPlayer, o)) continue;
      const dx = wl.x - o.x, dy = wl.y - o.y, d2 = dx * dx + dy * dy;
      if (d2 >= wl.r * wl.r || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const step = Math.min(d, (wl.pull * (1 - 0.5 * d / wl.r) / heft(o)) * dt);   // a position drag, never past the centre
      o.x += (dx / d) * step; o.y += (dy / d) * step;
    }
    if (wl.t < wl.dur) continue;
    wells[i] = wells[wells.length - 1]; wells.pop();
    implode(w, wl, S);
  }
}

function implode(w, wl, S) {
  const B = wl.blast, dmg = wl.dmg + Math.min(wl.bonusCap, wl.bonus * wl.eaten);
  let n = 0;
  for (const o of w.ships) {
    if (gone(o) || !canAffect(wl.team, wl.src.fromPlayer, o)) continue;
    const s = Math.max(0, Math.hypot(o.x - wl.x, o.y - wl.y) - o.radius);
    if (s > B) continue;
    n++;
    hurt(w, o, dmg * (s <= S.fullS ? 1 : lerp(1, S.edge, (s - S.fullS) / (B - S.fullS))), wl.x, wl.y, S, wl.src, 'singularity');
    if (o.alive) status(w, o, 'stun', S.stun, wl.src);
  }
  clearArea(w, wl.team, wl.x, wl.y, B, null);
  emit(w, { type: 'implode', x: wl.x, y: wl.y, r: B, dmg, n, player: wl.player });
}

function wellFor(w, obj) {
  for (const wl of w.wells) {
    if (!hostile(wl.team, obj.team)) continue;
    const dx = wl.x - obj.x, dy = wl.y - obj.y;
    if (dx * dx + dy * dy < wl.r * wl.r) return wl;
  }
  return null;
}

function swallow(w, wl, obj, kind) {
  wl.eaten++;
  emit(w, { type: 'wellSwallow', x: wl.x, y: wl.y, kind });
  return true;
}

// A hostile well bends a shot or bubble toward its centre (6 rad/s), steers a rocket at it, or drags a keg or
// mine (200 u/s; an anchored mine's offset). Within 45 u of the centre it is swallowed: the caller removes it
// (no blast, no damage) when this returns true. weapons.js calls it for shots and bubbles.
export function wellPull(w, obj, dt) {
  if (!w.wells.length) return false;
  const wl = wellFor(w, obj);
  if (!wl) return false;
  const S = TECH.singularity;
  const dx = wl.x - obj.x, dy = wl.y - obj.y, d = Math.hypot(dx, dy);
  const kind = obj.blast !== undefined ? (obj.mine ? 'mine' : 'keg') : obj.turn !== undefined ? 'rocket' : obj.soak !== undefined ? 'bubble' : 'shot';
  if (d < S.swallowR) return swallow(w, wl, obj, kind);
  const to = Math.atan2(dy, dx);
  if (kind === 'keg' || kind === 'mine') {
    const step = Math.min(d, S.kegDrag * dt), mx = (dx / d) * step, my = (dy / d) * step;
    obj.x += mx; obj.y += my;
    if (obj.anchor) { obj.ox += mx; obj.oy += my; }
  } else if (kind === 'rocket') {
    obj.a += clamp(angDiff(obj.a, to), -obj.turn * dt, obj.turn * dt);
  } else {
    const sp = Math.hypot(obj.vx, obj.vy), a = Math.atan2(obj.vy, obj.vx) + clamp(angDiff(Math.atan2(obj.vy, obj.vx), to), -S.bendRate * dt, S.bendRate * dt);
    obj.vx = Math.cos(a) * sp; obj.vy = Math.sin(a) * sp;
  }
  return false;
}

// ---------------------------------------------------------------- swarm (10 4.10)

// Targets chosen on the press: the lock first, then hostiles nearest the lock point. A jammed launcher gets none
// and its rockets go unguided (10 §2). The crew's auto-picks skip neutrals (only a deliberate lock aims at one),
// so a volley never provokes a patrol.
function swarmTargets(w, s, e) {
  const out = [];
  if (s.jamT > 0) return out;
  const lock = lockOf(w, s), three = w.fp && s.isPlayer; // 3D mode: only what the sight can see
  const reach = s.isPlayer ? Math.min(e.reach, lockRange(s)) : e.reach;
  const ok = (o) => !gone(o) && o !== s && !o.asleep && !o.disabled && !o.yielded && !inSmoke(w, o, false)
    && (o === lock ? canAffect(s.team, !!s.isPlayer, o) : hostile(s.team, o.team)) && Math.hypot(o.x - s.x, o.y - s.y) <= reach
    && (!three || o === lock || Math.abs(angDiff(s.rawAim, Math.atan2(o.y - s.y, o.x - s.x))) <= FP.swarmCone + Math.atan(o.radius / Math.max(1, Math.hypot(o.x - s.x, o.y - s.y))));
  if (lock && ok(lock)) out.push(lock);
  const max = s.isPlayer ? e.maxTargets : 1;   // the AI sends its whole volley at its target
  if (out.length < max) {
    const ox = lock ? lock.x : s.x, oy = lock ? lock.y : s.y;
    const c = w.ships.filter((o) => o !== lock && ok(o));
    c.sort((a, b) => Math.hypot(a.x - ox, a.y - oy) - Math.hypot(b.x - ox, b.y - oy) || a.id - b.id);
    for (const o of c) { if (out.length >= max) break; out.push(o); }
  }
  return out.map((o) => o.id);
}

function fireSwarm(w, s, e, mk) {
  if (w.rockets.length >= ROCKET_CAP) return false;
  const ai = !s.isPlayer, lock = lockOf(w, s), targets = swarmTargets(w, s, e);
  const v = {
    id: w.nextId++, ship: s, n: ai ? (s.type === 'flagship' ? e.ai.nFlagship : e.ai.n) : e.n, i: 0, t: 0, gap: e.launchGap,
    targets, lockId: lock ? lock.id : null, sub: s.isPlayer ? s.ctl.sub ?? null : null, aim: s.ctl.aim ?? s.a,
    mk, dmg: e.dmg * heavyScale(w, s), vmax: ai ? e.ai.vmax : e.vmax, turn: ai ? e.ai.turn : e.turn, life: ai ? e.ai.life : e.life,
    src: snap(s), team: s.team, player: !!s.isPlayer, unguided: s.jamT > 0,
  };
  const m = mountOf(s, P);
  heavyEvent(w, s, e, mk, m.x, m.y, v.aim, targets);
  launchRocket(w, v);
  if (v.i < v.n) {
    let q = VOLLEYS.get(w);
    if (!q) VOLLEYS.set(w, (q = []));
    q.push(v);
  }
  return true;
}

// Rocket i leaves at 0.05 i s, alternating port and starboard, fanned off the heading (or the aim with no
// target), assigned to target i mod count. With no target it settles on the aim line: a seeker looks for a ship
// within 700 u every 0.3 s; an unguided one (jammed launcher) just flies straight down the aim line.
function launchRocket(w, v) {
  const S = TECH.swarm, s = v.ship, i = v.i++;
  if (w.rockets.length >= ROCKET_CAP) return;
  const tid = v.targets.length ? v.targets[i % v.targets.length] : null;
  const a = (tid != null ? s.a : v.aim) + (i % 2 ? 1 : -1) * (S.spread + S.spreadStep * Math.floor(i / 2));
  const m = mountOf(s, P);
  w.rockets.push({
    id: w.nextId++, x: m.x, y: m.y, a, speed: S.speed0, vmax: v.vmax, turn: v.turn, life: v.life, dmg: v.dmg, mk: v.mk,
    target: tid, sub: tid != null && tid === v.lockId ? v.sub : null, decoy: null, blind: 0, think: S.think, idx: i,
    volley: v.id, src: v.src, team: v.team, player: v.player, aim: v.aim, seek: tid == null && !v.unguided, unguided: v.unguided,
  });
  if (w.fp) w.rockets[w.rockets.length - 1].z = heavyZ(s);
}

function decoyById(w, id) {
  for (const d of w.decoys) if (d.id === id) return d;
  return null;
}

// Nearest hostile a rocket may chase (never a neutral, a sleeper or a ship hidden in its own smoke).
function acquire(w, r, R) {
  let best = null, bd = R * R;
  for (const o of w.ships) {
    if (gone(o) || !hostile(r.team, o.team) || o.asleep || o.disabled || o.yielded) continue;
    const dx = o.x - r.x, dy = o.y - r.y, d2 = dx * dx + dy * dy;
    if (d2 < bd && !inSmoke(w, o, false) && !(w.fp && r.player && Math.abs(angDiff(r.a, Math.atan2(dy, dx))) > FP.swarmCone)) { bd = d2; best = o; }
  }
  return best;
}

// Hug Pile (Mk III): the third and later rockets to hit one ship within 2 s do +50%.
function hugMul(w, r, o) {
  const e = techMk('swarm', r.mk);
  if (!r.player || !e || !(e.hugN > 1)) return 1;
  let h = HUGS.get(o);
  if (!h) HUGS.set(o, (h = new Array(e.hugN - 1).fill(-1e9)));
  const pile = w.t - h[0] <= e.hugT;
  h.shift(); h.push(w.t);
  return pile ? 1 + e.hugMul : 1;
}

function removeRocket(w, i) {
  w.rockets[i] = w.rockets[w.rockets.length - 1];
  w.rockets.pop();
}

export function updateRockets(w, dt) {
  const S = TECH.swarm;
  const q = VOLLEYS.get(w);
  if (q && q.length) {
    for (let i = q.length - 1; i >= 0; i--) {
      const v = q[i];
      v.t += dt;
      if (!gone(v.ship)) while (v.i < v.n && v.t >= v.i * v.gap - 1e-9) launchRocket(w, v);
      if (v.i >= v.n || gone(v.ship)) { q[i] = q[q.length - 1]; q.pop(); }
    }
  }
  const rockets = w.rockets, pl = w.player && w.player.alive ? w.player : null;
  let chasing = 0;
  for (let i = rockets.length - 1; i >= 0; i--) {
    const r = rockets[i];
    r.life -= dt;
    if (r.blind > 0) r.blind -= dt;
    // steering: a hostile well wins, then a decoy, then the target (its sub-targeted part), else the aim line
    const wl = w.wells.length ? wellFor(w, r) : null;
    let gx = 0, gy = 0, have = false, turn = r.turn, dec = null;
    if (wl) { if (wellPull(w, r, dt)) { removeRocket(w, i); continue; } } else if (!(r.blind > 0)) {
      if (r.decoy != null) { dec = decoyById(w, r.decoy); if (dec) { gx = dec.x; gy = dec.y; have = true; } else r.decoy = null; }
      if (!have) {
        let t = r.target != null ? shipById(w, r.target) : null;
        if (t && gone(t)) { t = null; r.target = null; r.sub = null; r.think = 0; }
        if (!t && !r.unguided && (r.think -= dt) <= 0) {
          r.think = S.think;
          t = acquire(w, r, r.seek ? S.findR : S.reacquireR);
          if (t) { r.target = t.id; r.seek = false; }
        }
        if (t) {
          partPos(t, r.sub, Q); gx = Q.x; gy = Q.y; have = true;
          turn *= (t.pass && t.pass.rocketTurnMul) || 1;
        } else if ((r.seek || r.unguided) && r.aim != null) { r.a += clamp(angDiff(r.a, r.aim), -turn * dt, turn * dt); }
      }
      if (have) r.a += clamp(angDiff(r.a, Math.atan2(gy - r.y, gx - r.x)), -turn * dt, turn * dt);
    }
    r.speed = Math.min(r.vmax, r.speed + S.accel * dt);
    r.x += Math.cos(r.a) * r.speed * dt; r.y += Math.sin(r.a) * r.speed * dt;
    if (dec && Math.hypot(dec.x - r.x, dec.y - r.y) < DECOY_R) { emit(w, { type: 'decoyHit', x: r.x, y: r.y }); removeRocket(w, i); continue; }
    let hit = null;
    for (const o of w.ships) {
      if (gone(o) || !canAffect(r.team, r.src.fromPlayer, o)) continue;
      const dx = o.x - r.x, dy = o.y - r.y, rr = o.radius + S.hitPad;
      if (dx * dx + dy * dy < rr * rr) { hit = o; break; }
    }
    if (hit) {
      hurt(w, hit, r.dmg * hugMul(w, r, hit), r.x, r.y, S, r.src, 'swarm', hit.id === r.target ? r.sub : null);
      emit(w, { type: 'rocketPop', x: r.x, y: r.y, hit: true, player: r.player });
      removeRocket(w, i);
      continue;
    }
    let keg = null;
    for (const e of w.kegs) {
      const dx = e.x - r.x, dy = e.y - r.y, rr = e.r + ROCKET_KEG_PAD;
      if (dx * dx + dy * dy < rr * rr) { keg = e; break; }
    }
    if (keg) strikeEntry(w, keg);
    if (keg || r.life <= 0 || touchesBody(w, r.x, r.y, 0)) {
      emit(w, { type: 'rocketPop', x: r.x, y: r.y, hit: false, player: r.player });
      removeRocket(w, i);
      continue;
    }
    if (pl && r.target === pl.id && r.decoy == null && !(r.blind > 0) && hostile(r.team, pl.team)) chasing++;
  }
  const was = WARN.get(w) || 0;
  if ((was > 0) !== (chasing > 0)) emit(w, { type: 'lockWarn', on: chasing > 0, n: chasing });
  WARN.set(w, chasing);
}

// Destroys rocket r with no damage (shot down, swatted, burnt, blasted, shoved). weapons.js and gadgets.js call it.
export function popRocket(w, r, why) {
  const i = w.rockets.indexOf(r);
  if (i < 0) return;
  emit(w, { type: 'rocketPop', x: r.x, y: r.y, hit: false, player: r.player, why });
  removeRocket(w, i);
}

// ---------------------------------------------------------------- dragonfire (10 4.11)

function fireFlame(w, s, e, mk) {
  if (w.flames.length >= FLAME_CAP) return false;
  const ai = !s.isPlayer, sc = heavyScale(w, s), m = mountOf(s, P);
  const f = {
    id: w.nextId++, owner: s.id, x: m.x, y: m.y, a: ai ? s.a : s.ctl.aim ?? s.a, len: ai ? e.ai.len : e.len, half: e.half,
    t: 0, dur: ai ? e.ai.dur : e.dur, mk, dps: e.dps * sc, burnDps: e.burnDps * sc, wild: !ai && e.wildR > 0,
    exposure: new Map(), src: snap(s), team: s.team, player: !!s.isPlayer,
  };
  w.flames.push(f);
  liveAdd(s, f.id);
  heavyEvent(w, s, e, mk, f.x, f.y, f.a, null);
  emit(w, { type: 'flameOn', ship: s, range: f.len, half: f.half, player: f.player });
  return true;
}

function endFlame(w, f, s) {
  emit(w, { type: 'flameOff', ship: s || { id: f.owner }, range: f.len, half: f.half, player: f.player });
  liveDel(s, f.id);
}

const CONE = { a: 0, half: 0 };

// A flame lives 1.5 s (AI 1.2 s), follows the gunner's aim (an AI's nose), and ends at once if its owner dies,
// is stunned or loses its heavy station. The cooldown is held full until it ends.
export function updateFlames(w, dt) {
  const D = TECH.dragonfire, flames = w.flames;
  for (let i = flames.length - 1; i >= 0; i--) {
    const f = flames[i], s = shipById(w, f.owner);
    if (gone(s) || s.stunT > 0 || stationOff(s, 'heavy')) { endFlame(w, f, s); flames[i] = flames[flames.length - 1]; flames.pop(); continue; }
    f.t += dt;
    mountOf(s, P); f.x = P.x; f.y = P.y;
    f.a = s.isPlayer ? s.ctl.aim ?? s.a : s.a;
    if (w.fp) { f.z = heavyZ(s); f.pitch = s.isPlayer ? w.fp.pitch : 0; }
    if (s.heavy) s.heavy.cd = s.heavy.cdMax;
    for (const o of w.ships) {
      if (gone(o) || o === s || !canAffect(f.team, f.src.fromPlayer, o)) continue;
      const dx = o.x - f.x, dy = o.y - f.y, d = Math.hypot(dx, dy);
      if (d - o.radius > f.len) continue;
      if (d > 1e-6 && Math.abs(angDiff(f.a, Math.atan2(dy, dx))) > f.half + Math.atan(o.radius / d)) continue;
      if (w.fp && s.isPlayer && d > 1e-6 && Math.abs(Math.atan2((o.z || 0) - f.z, d) - f.pitch) > f.half + Math.atan(o.radius / d)) continue;
      if (bodyBetween(w, f.x, f.y, o.x, o.y)) continue;
      hurt(w, o, f.dps * dt, f.x, f.y, D, f.src, 'dragonfire');
      const was = f.exposure.get(o.id) || 0;
      f.exposure.set(o.id, was + dt);
      if (was < D.igniteT && was + dt >= D.igniteT - 1e-9 && o.alive) status(w, o, 'burn', D.burnDur, f.src, f.burnDps, f.wild);
    }
    CONE.a = f.a; CONE.half = f.half;
    clearArea(w, f.team, f.x, f.y, f.len, CONE);
    if (f.t >= f.dur - 1e-9) { endFlame(w, f, s); flames[i] = flames[flames.length - 1]; flames.pop(); }
  }
  wildfire(w);
}

// Wildfire (Mk III): a burning ship that pops passes its burn, at full length, to every enemy within 200 u.
// Dead ships stay in w.ships until the end of the tick: updateFlames runs this for pops up to the flames (burn
// ticks, guns, rockets, wells, kegs), and stepWorld may run it again just before the prune for the rest of the
// tick (puffs, collisions, rams). The ship's burnWild flag makes it fire once.
export function wildfire(w) {
  let R = -1;
  for (const o of w.ships) {
    if (o.alive || !o.burnWild || !(o.burnT > 0)) continue;
    o.burnWild = false;
    const src = o.burnSrc;
    if (!src) continue;
    if (R < 0) R = techMk('dragonfire', 3).wildR;
    const team = src.srcTeam ?? src.team, fp = src.fromPlayer ?? !!src.isPlayer;
    for (const p of w.ships) {
      if (gone(p) || p === o || !canAffect(team, fp, p)) continue;
      if (Math.hypot(p.x - o.x, p.y - o.y) - p.radius <= R) status(w, p, 'burn', TECH.dragonfire.burnDur, src, o.burnDps, true);
    }
  }
}

// ---------------------------------------------------------------- kegs and mines (10 4.12)

function fizzle(w, i) {
  const e = w.kegs[i];
  emit(w, { type: 'kegFizzle', x: e.x, y: e.y, player: e.player });
  w.kegs[i] = w.kegs[w.kegs.length - 1];
  w.kegs.pop();
}

// Index of the oldest dropped keg (of one owner, or of anyone with owner null); -1 if none.
function oldestKeg(w, owner) {
  let best = -1, born = Infinity;
  for (let i = 0; i < w.kegs.length; i++) {
    const e = w.kegs[i];
    if (e.mine || (owner != null && e.owner !== owner)) continue;
    if (e.born < born) { born = e.born; best = i; }
  }
  return best;
}

function fireKegs(w, s, e, mk) {
  const ai = !s.isPlayer, row = ai && s.type === 'flagship' ? e.ai.row || 1 : 1;
  const max = ai ? (e.ai.max || 3) * (row > 1 ? 2 : 1) : e.max;
  const sc = heavyScale(w, s), src = snap(s);
  for (let j = 0; j < row; j++) dropKeg(w, s, e, mk, (j - (row - 1) / 2) * ROW_GAP, max, sc, src);
  const ca = Math.cos(s.a), sa = Math.sin(s.a), back = s.radius + 14;
  heavyEvent(w, s, e, mk, s.x - ca * back, s.y - sa * back, s.a + Math.PI, null);
  return true;
}

function dropKeg(w, s, e, mk, side, max, sc, src) {
  let own = 0;
  for (const k of w.kegs) if (!k.mine && k.owner === s.id) own++;
  for (; own >= max; own--) fizzle(w, oldestKeg(w, s.id));
  let dropped = 0;
  for (const k of w.kegs) if (!k.mine) dropped++;
  if (dropped >= KEG_CAP) fizzle(w, oldestKeg(w, null));
  const ca = Math.cos(s.a), sa = Math.sin(s.a), back = s.radius + 14;
  const x = s.x - ca * back - sa * side, y = s.y - sa * back + ca * side;
  w.kegs.push({
    id: w.nextId++, x, y, vx: s.vx * e.dropKeep - ca * e.dropBack, vy: s.vy * e.dropKeep - sa * e.dropBack,
    born: w.t, armed: false, armIn: e.armIn, fuseT: 0, blowT: null, chain: 0, mk, owner: s.id, src, team: s.team, player: !!s.isPlayer,
    r: e.r, trig: e.trig, trigCentre: false, fuse: e.fuse, hitDelay: e.hitDelay, blast: e.blast, dmg: e.dmg * sc,
    full: e.full, edge: e.edge, kick: e.kick, flung: e.flung, chainR: e.chainR, chainDelay: e.chainDelay, life: e.life,
    vsShield: e.vsShield, vsHull: e.vsHull, pierce: e.pierce, stationMul: e.stationMul, why: 'kegs', drag: e.drag,
    sticky: s.isPlayer && e.stickyR > 0, stickyR: e.stickyR || 0, stickySpeed: e.stickySpeed || 0,
    anchor: null, ox: 0, oy: 0, missionId: null, stage: null, mine: false,
  });
  emit(w, { type: 'kegDrop', x, y, player: !!s.isPlayer });
}

// A mission mine (30 2.2): the keg entity with the mine column's numbers for anything not given. Anchored
// mines sit at anchor + (ox, oy); without an anchor at (x, y). Null at the mine cap.
export function addMine(w, o = {}) {
  let n = 0;
  for (const e of w.kegs) if (e.mine) n++;
  if (n >= MINE_CAP) return null;
  const team = o.team || 'X', anchor = o.anchor || null;
  const e = {
    id: w.nextId++, x: o.x || 0, y: o.y || 0, vx: 0, vy: 0, born: w.t, armed: false, armIn: o.armIn ?? 1.5, fuseT: 0, blowT: null,
    chain: 0, mk: 1, owner: null, src: Object.freeze({ srcTeam: team, fromPlayer: false, spar: false }), team, player: false,
    r: 16, trig: o.trig ?? MT.mineTrig, trigCentre: true, fuse: o.fuse ?? MT.mineFuse, hitDelay: o.hitDelay ?? 0.15,
    blast: o.blast ?? MT.mineBlast, dmg: o.dmg ?? MT.mineDmg, full: 0, edge: 0.5, kick: 0, flung: 0,
    chainR: o.chainR ?? 150, chainDelay: o.chainDelay ?? 0.15, life: Infinity,
    vsShield: 1, vsHull: 1, pierce: 0, stationMul: 1.2, why: 'mine', drag: TECH.kegs.drag,
    sticky: false, stickyR: 0, stickySpeed: 0,
    anchor, ox: anchor ? o.ox || 0 : 0, oy: anchor ? o.oy || 0 : 0, missionId: o.missionId ?? null, stage: o.stage ?? null, mine: true,
  };
  if (anchor) { anchorPos(w, anchor, AN); e.x = AN.x + e.ox; e.y = AN.y + e.oy; }
  w.kegs.push(e);
  return e;
}

// A weapon touched keg or mine e (any team, armed or not): it blows after its hitDelay.
export function strikeEntry(w, e) {
  if (e.blowT == null || e.blowT > e.hitDelay) e.blowT = e.hitDelay;
}

export function removeMissionMines(w, missionId, stage = null) {
  const kegs = w.kegs;
  for (let i = kegs.length - 1; i >= 0; i--) {
    const e = kegs[i];
    if (e.mine && e.missionId === missionId && (stage == null || e.stage === stage)) { kegs[i] = kegs[kegs.length - 1]; kegs.pop(); }
  }
}

// Anchored mines ride their anchor; a push (vx, vy; BOING) or a drag moves their offset instead.
function moveEntry(w, e, dt) {
  const k = Math.max(0, 1 - e.drag * dt);
  if (e.anchor) {
    if (e.vx || e.vy) { e.ox += e.vx * dt; e.oy += e.vy * dt; e.vx *= k; e.vy *= k; }
    anchorPos(w, e.anchor, AN);
    e.x = AN.x + e.ox; e.y = AN.y + e.oy;
    return;
  }
  e.x += e.vx * dt; e.y += e.vy * dt;
  e.vx *= k; e.vy *= k;
}

// The nearest ship that would set e off (hostile to it, moving, awake) within reach r, measured to its
// surface (or centre for mines); null if none.
function nearestFoe(w, e, r, centre) {
  let best = null, bd = Infinity;
  for (const s of w.ships) {
    if (gone(s) || s.immovable || s.asleep || !hostile(e.team, s.team)) continue;
    const dx = s.x - e.x, dy = s.y - e.y, reach = r + (centre ? 0 : s.radius), d2 = dx * dx + dy * dy;
    if (d2 <= reach * reach && d2 < bd) { bd = d2; best = s; }
  }
  return best;
}

export function updateKegs(w, dt) {
  const kegs = w.kegs;
  for (let i = kegs.length - 1; i >= 0; i--) {
    const e = kegs[i];
    const age = w.t - e.born;
    if (!e.armed && age >= e.armIn - 1e-9) {
      e.armed = true;
      if (!e.mine) emit(w, { type: 'kegArm', x: e.x, y: e.y, player: e.player });
    } else if (e.armed) e.fuseT += dt;
    if (age >= e.life && e.blowT == null) { fizzle(w, i); continue; }
    moveEntry(w, e, dt);
    if (e.sticky && e.armed && e.blowT == null) {
      const t = nearestFoe(w, e, e.stickyR, true);
      if (t) {
        const dx = t.x - e.x, dy = t.y - e.y, d = Math.hypot(dx, dy), step = Math.min(d, e.stickySpeed * dt);
        if (d > 1e-6) { e.x += (dx / d) * step; e.y += (dy / d) * step; }
      }
    }
    if (w.wells.length && wellPull(w, e, dt)) { kegs[i] = kegs[kegs.length - 1]; kegs.pop(); continue; }
    if (e.blowT != null) e.blowT -= dt;
    else if (e.armed && nearestFoe(w, e, e.trig, e.trigCentre)) {
      e.blowT = e.fuse;
      if (e.mine && e.fuse > 0) emit(w, { type: 'mineBeep', x: e.x, y: e.y });
    }
  }
  // Blasts after every countdown has moved, so a chain link set off this tick waits its full delay.
  for (let i = kegs.length - 1; i >= 0; i--) {
    if (i >= kegs.length) continue;
    const e = kegs[i];
    if (e.blowT == null || e.blowT > 1e-6) continue;
    kegs[i] = kegs[kegs.length - 1]; kegs.pop();
    blast(w, e);
  }
}

const UNIT = { x: 1, y: 0 };

function blast(w, e) {
  const B = e.blast, fp = e.src.fromPlayer;
  for (const o of w.ships) {
    if (gone(o) || !canAffect(e.team, fp, o)) continue;
    const dx = o.x - e.x, dy = o.y - e.y, d = Math.hypot(dx, dy);
    const s = e.mine ? d : Math.max(0, d - o.radius);
    if (s > B) continue;
    hurt(w, o, e.dmg * (s <= e.full ? 1 : lerp(1, e.edge, (s - e.full) / (B - e.full))), e.x, e.y, e, e.src, e.why);
    if (e.kick > 0 && o.alive && !o.immovable && !(o.braceT > 0)) {
      if (d > 1e-6) { UNIT.x = dx / d; UNIT.y = dy / d; } else { UNIT.x = 1; UNIT.y = 0; }
      addKick(w, o, UNIT.x * e.kick, UNIT.y * e.kick);
      o.flungT = e.flung; o.flungBy = e.owner;
      emit(w, { type: 'fling', ship: o, by: shipById(w, e.owner) || { id: e.owner }, player: !!o.isPlayer });
    }
  }
  for (const k of w.kegs) {
    const dx = k.x - e.x, dy = k.y - e.y;
    if (dx * dx + dy * dy <= e.chainR * e.chainR && (k.blowT == null || k.blowT > e.chainDelay)) { k.blowT = e.chainDelay; k.chain = e.chain + 1; }
  }
  clearArea(w, e.team, e.x, e.y, B, null, false);
  emit(w, { type: e.mine ? 'mineBoom' : 'kegBoom', x: e.x, y: e.y, r: B, chain: e.chain + 1, player: e.player });
  if (!e.mine && w.counters) w.counters.kegBooms++;
}
