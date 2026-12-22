// The crew's control struct (70 1.4, 10 §9) → the player ship's ctl, power, shield focus, energy cell, the
// engineering cursor, and the gunner's lock with aim assist and part requests.
import { angDiff, localToWorld } from './util.js';
import { POWER, STATION_IDS, SUB_CYCLE, TUNE } from './data.js';
import { emit, say, stationOf, stationOff, lockRange } from './core.js';
import { fillShields, endStatus } from './damage.js';
import { gunLeadSpeed, gunReach } from './weapons.js';
import { aimFp, turnFp, triggerFp } from './fp.js';
import { hiddenInSmoke } from './gadgets.js';
import { COMBAT_LINES } from './techdata.js';

export const SUB_LABEL = { null: 'HULL', engine: 'ENGINE', weapons: 'WEAPONS', helm: 'HELM', reactor: 'REACTOR' };

const FOCUS_STEPS = ['aft', 'even', 'fore'];
const FOCUS_CYCLE = { even: 'fore', fore: 'aft', aft: 'even' };

function line(w, key, text, tone, role, verb = null) {
  const L = COMBAT_LINES[key];
  if (L) say(w, L.text, L.tone || tone, L.role || role, L.verb ?? verb);
  else say(w, text, tone, role, verb);
}

export function blankControls() {
  return {
    helm: { sx: 0, sy: 0, boost: 0, brake: 0, maneuver: false },
    weapons: { ax: 0, ay: 0, fire: false, heavy: false, sub: false },
    eng: { up: false, down: false, left: false, right: false, push: null, repair: false, smart: false, focusStep: 0, focusCycle: false, gadget: false, cell: false },
  };
}

// ---------------------------------------------------------------- the engineering cursor and repair

const ROWS_DEDICATED = Object.freeze(['guns', 'engines', 'shields', 'radar', 'repair']);
const ROWS_SMART = Object.freeze(['guns', 'engines', 'shields', 'radar', 'cell']);
export const engRows = (s, smart) => (smart ? ROWS_SMART : ROWS_DEDICATED);
// After a swap (70 2.6): the engineering cursor back to GUNS and the repair pick to AUTO.
export function resetEngCursor(s) { if (s && s.eng) { s.eng.row = 'guns'; s.eng.pick = 'auto'; } }

const PICKS_ALL = Object.freeze(['auto', 'hull', ...STATION_IDS]);
const PICKS_NO_HEAVY = Object.freeze(['auto', 'hull', ...STATION_IDS.filter((id) => id !== 'heavy')]);
// auto, hull, then the stations the ship has (70 1.4 order); heavy only while a heavy weapon is fitted.
export function repairPicks(s) {
  const heavy = !!(s.tech && s.tech.heavy);
  if (s.stations.length === STATION_IDS.length) return heavy ? PICKS_ALL : PICKS_NO_HEAVY;
  const out = ['auto', 'hull'];
  for (const id of STATION_IDS) if (stationOf(s, id) && (id !== 'heavy' || heavy)) out.push(id);
  return out;
}

const AUTO_ORDER = ['reactor', 'engine', 'helm', 'guns', 'heavy'];
// First match: an OFFLINE station (reactor, engine, helm, guns, heavy); the lowest station under 80%; a damaged hull.
export function autoRepairTarget(s) {
  const heavy = !!(s.tech && s.tech.heavy);
  for (const id of AUTO_ORDER) {
    if (id === 'heavy' && !heavy) continue;
    const st = stationOf(s, id);
    if (st && st.offline && !st.latched) return id;
  }
  let worst = null;
  for (const st of s.stations) {
    if (st.latched || (st.id === 'heavy' && !heavy)) continue;
    if (st.integ < 80 && (!worst || st.integ < worst.integ)) worst = st;
  }
  if (worst) return worst.id;
  return s.hp < s.maxHp ? 'hull' : null;
}

// ---------------------------------------------------------------- power (10 §3)

const routed = (p) => p.guns + p.engines + p.shields + p.radar;

// Where a +1 pip on sys comes from: 'spare', the system raised longest ago that still has a pip, or null when the
// raise is refused (sys at 4, the reactor offline, or nothing to take).
export function powerDonor(s, sys) {
  const p = s.power;
  if (p[sys] >= POWER.maxPer || stationOff(s, 'reactor')) return null;
  if (routed(p) < s.pips) return 'spare';
  let from = null;
  for (const k of POWER.systems) if (k !== sys && p[k] > 0 && (from === null || s.powerAge[k] < s.powerAge[from])) from = k;
  return from;
}

// ±1 pip; a raise takes a spare pip, else the donor's. Refused with the reactor offline.
export function adjustPower(w, s, sys, d) {
  const p = s.power;
  if (stationOff(s, 'reactor') || p[sys] == null) return false;
  if (d < 0) {
    if (p[sys] <= 0) return false;
    p[sys]--;
    emit(w, { type: 'ui', name: 'pipDown' });
    return true;
  }
  const from = powerDonor(s, sys);
  if (!from) return false;
  if (from !== 'spare') p[from]--;
  p[sys]++;
  s.powerAge[sys] = s.powerSeq++;
  emit(w, { type: 'ui', name: 'pipUp' });
  return true;
}

export const pushPower = (w, s, sys) => adjustPower(w, s, sys, 1);

// After the pip budget drops (an overclock ends): routed pips go one at a time, the system raised longest ago
// first, until they fit (D1). Spare pips simply vanish.
export function shrinkPower(s) {
  const p = s.power;
  while (routed(p) > s.pips) {
    let from = null;
    for (const k of POWER.systems) if (p[k] > 0 && (from === null || s.powerAge[k] < s.powerAge[from])) from = k;
    if (!from) break;
    p[from]--;
  }
}

function powerMove(w, s, sys, d) {
  if (stationOff(s, 'reactor')) {
    line(w, 'reactorPower', 'Reactor OFFLINE. Power is locked until it is repaired!', 'warn', 'eng', 'repair');
    emit(w, { type: 'ui', name: 'deny' });
    return false;
  }
  return adjustPower(w, s, sys, d);
}

// ---------------------------------------------------------------- shield focus and the energy cell

// The commanded focus; needs the reactor. Every change emits focus. → true if it changed.
export function setFocus(w, s, focus) {
  if (s.focus === focus || !(focus in TUNE.focusShare)) return false;
  if (stationOff(s, 'reactor')) {
    if (s.isPlayer) line(w, 'reactorFocus', 'Reactor OFFLINE. Shield focus is stuck until it is repaired!', 'warn', 'eng', 'repair');
    return false;
  }
  s.focus = focus;
  emit(w, { type: 'focus', ship: s, focus, player: s.isPlayer });
  if (s.isPlayer) w.counters.focusChanges++;
  return true;
}

// Fills both arcs, gun energy and clears jammed. Saved when everything is already 90% full and nothing is jammed.
export function burnCell(w, s) {
  const c = w.c;
  if (!c || !(c.cells > 0)) { line(w, 'cellNone', 'No energy cells left!', 'warn', 'eng'); return false; }
  const g = TUNE.cellGuard, full = (sh, cap) => cap <= 0 || sh >= g * cap;
  if (!(s.jamT > 0) && s.energy >= g * 100 && full(s.shFore, s.capFore) && full(s.shAft, s.capAft)) {
    line(w, 'cellSaved', 'Shields and guns are already full. Saving the cell!', 'info', 'eng');
    return false;
  }
  c.cells--;
  fillShields(s);
  s.energy = 100;
  endStatus(w, s, 'jammed');
  w.counters.cellsBurned++;
  emit(w, { type: 'ui', name: 'cell' });
  line(w, 'cellBurned', 'Energy cell burned: shields and guns recharged!', 'good', 'eng');
  return true;
}

// ---------------------------------------------------------------- the lock (10 4.1, 4.11)

const LOCKPT = new WeakMap(); // one lock point object per world, so w.lockPoint never allocates per tick
const MOUNT = { x: 0, y: 0 }, PART = { x: 0, y: 0 };

// The point aim assist uses on a target: the sub-targeted station ('weapons' = guns while up, else heavy), or the centre.
function partOf(t, sub) {
  if (!sub) return null;
  let st;
  if (sub === 'weapons') { st = stationOf(t, 'guns'); if (!st || st.offline) st = stationOf(t, 'heavy') || st; } else st = stationOf(t, sub);
  return st || null;
}

function lockable(w, s, o) {
  if (!o.alive || o === s) return false;
  if (o.team === 'E') { if (o.asleep || o.disabled || o.yielded) return false; } else if (!w.lookable.includes(o.id)) return false;
  return !hiddenInSmoke(w, o);
}

// Where aim is measured from: the nose on a fan hull, else the gun mounts' centre (weapons.js converges every
// barrel's shot from its own mount onto the aim line drawn from this point, and starts the ray here).
function aimOrigin(s, out) {
  const h = s.hull, gm = h.gunMounts, fan = h.fanMounts;
  if (fan) return localToWorld(s, fan[1][0], fan[1][1], out);
  if (!gm || !gm.length) return localToWorld(s, s.radius, 0, out);
  let mx = 0, my = 0;
  for (let i = 0; i < gm.length; i++) { mx += gm[i][0]; my += gm[i][1]; }
  return localToWorld(s, mx / gm.length, my / gm.length, out);
}

function updateLock(w, s, ctl, prev) {
  const speed = gunLeadSpeed(s), shotGun = speed > 0 && Number.isFinite(speed);
  const mount = aimOrigin(s, MOUNT);
  const range = lockRange(s);
  let lock = null, best = 1e9;
  for (const o of w.ships) {
    if (!lockable(w, s, o)) continue;
    const dx = o.x - s.x, dy = o.y - s.y;
    if (Math.abs(dx) > range || Math.abs(dy) > range) continue;
    const d = Math.hypot(dx, dy);
    if (d > range) continue;
    const off = Math.abs(angDiff(s.rawAim, Math.atan2(o.y - mount.y, o.x - mount.x)));
    const cone = (prev === o ? 0.42 : 0.26) + Math.atan2(o.radius, d);
    if (off > cone) continue;
    const score = off + d / 6000 - (prev === o ? 0.1 : 0);
    if (score < best) { best = score; lock = o; }
  }
  w.lock = lock;
  ctl.targetId = lock ? lock.id : null;
  if (!lock) { w.lockPoint = null; return s.rawAim; }
  // a mission's part request lands once, the tick that ship becomes the lock (30 2.1)
  const req = w.partRequest;
  if (req && lock !== prev && req.id === lock.id && ctl.sub !== req.part) { ctl.sub = req.part ?? null; w.counters.subChanges++; }
  const st = partOf(lock, ctl.sub);
  const tp = st ? localToWorld(lock, st.lx, st.ly, PART) : lock;
  let lp = LOCKPT.get(w);
  if (!lp) LOCKPT.set(w, (lp = { x: 0, y: 0 }));
  lp.x = tp.x; lp.y = tp.y;
  w.lockPoint = lp;
  if (!shotGun) return Math.atan2(tp.y - mount.y, tp.x - mount.x); // ray and lightning: straight at the point
  const t = Math.hypot(tp.x - mount.x, tp.y - mount.y) / speed;
  return Math.atan2(tp.y + (lock.vy || 0) * t - mount.y, tp.x + (lock.vx || 0) * t - mount.x);
}

// ---------------------------------------------------------------- applyCrew

const GUN3 = { reach: 0, dt: 0 };

export function applyCrew(w, c, dt) {
  const s = w.player;
  if (!s || !s.alive) { w.lock = null; w.lockPoint = null; return; }
  const ctl = s.ctl;

  // helm
  const h = c.helm;
  const mag = Math.hypot(h.sx || 0, h.sy || 0);
  ctl.heading = mag > 0.25 ? Math.atan2(h.sy, h.sx) : null;
  ctl.thrust = Math.max(h.boost || 0, mag > 0.5 ? Math.min(1, (mag - 0.5) / 0.4) : 0);
  ctl.brake = h.brake || 0;
  if (w.fp && c.fp && c.fp.turn != null) turnFp(w, s, ctl, c.fp, dt); // the cockpit steers left and right, not north and south
  if (h.brake > 0) w.counters.brakeHeldT += dt;
  if (h.maneuver) ctl.maneuver = true;

  // weapons
  const g = c.weapons;
  if (Math.hypot(g.ax || 0, g.ay || 0) > 0.3) s.rawAim = Math.atan2(g.ay, g.ax);
  if (s.rawAim == null) s.rawAim = s.a;
  const prev = w.lock;
  if (w.fp) { // 3D mode: no lock and no target part, only what is under the crosshair (fp.js)
    GUN3.reach = gunReach(s); GUN3.dt = dt;
    aimFp(w, s, ctl, c.fp || null, GUN3, lockable);
  } else if (s.jamT > 0) { // jammed: no lock, no assist, target part back to HULL
    w.lock = null; w.lockPoint = null; ctl.targetId = null; ctl.sub = null;
    ctl.aim = s.rawAim;
  } else {
    if (g.sub) {
      ctl.sub = SUB_CYCLE[(SUB_CYCLE.indexOf(ctl.sub) + 1) % SUB_CYCLE.length];
      w.counters.subChanges++;
      emit(w, { type: 'ui', name: 'sub' });
    }
    ctl.aim = updateLock(w, s, ctl, prev);
  }
  ctl.fire = !!g.fire;
  if (w.fp) triggerFp(w, s, ctl, g);
  if (g.heavy) ctl.heavy = true;

  // engineering
  const e = c.eng, eng = s.eng;
  const rows = engRows(s, e.smart);
  if (!rows.includes(eng.row)) eng.row = 'guns';
  if (e.up || e.down) {
    const i = rows.indexOf(eng.row);
    eng.row = rows[(i + (e.up ? rows.length - 1 : 1)) % rows.length];
    emit(w, { type: 'ui', name: 'move' });
  }
  const row = eng.row;
  if (e.left || e.right) {
    if (row === 'repair') {
      const picks = repairPicks(s);
      let i = picks.indexOf(eng.pick);
      if (i < 0) i = 0;
      const j = Math.max(0, Math.min(picks.length - 1, i + (e.right ? 1 : -1)));
      if (picks[j] !== eng.pick) { eng.pick = picks[j]; emit(w, { type: 'ui', name: 'pick' }); }
    } else if (row === 'cell') {
      if (e.right) { burnCell(w, s); eng.row = 'guns'; }
    } else powerMove(w, s, row, e.right ? 1 : -1);
  }
  if (e.push) powerMove(w, s, e.push, 1);
  if (e.repair) {
    w.counters.repairHeldT += dt;
    const auto = e.smart || row !== 'repair' || eng.pick === 'auto';
    ctl.repair = auto ? autoRepairTarget(s) : eng.pick;
    if (!ctl.repair && s.burnT > 0) ctl.repair = 'hull'; // holding repair always fights a fire
  } else ctl.repair = null;
  if (e.focusStep) {
    const i = FOCUS_STEPS.indexOf(s.focus);
    setFocus(w, s, FOCUS_STEPS[Math.max(0, Math.min(2, (i < 0 ? 1 : i) + Math.sign(e.focusStep)))]);
  }
  if (e.focusCycle) setFocus(w, s, FOCUS_CYCLE[s.focus] || 'fore');
  if (e.gadget) ctl.gadget = true;
  if (e.cell) burnCell(w, s);
}
