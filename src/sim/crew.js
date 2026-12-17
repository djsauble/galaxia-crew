// Turns the crew's control inputs (helm / weapons / engineering) into player-ship commands.
import { angDiff, localToWorld } from './util.js';
import { WEAPONS, POWER } from './data.js';
import { radarRange, station, emit, say } from './world.js';

export const SUB_TARGETS = [null, 'engine', 'weapon', 'helm', 'reactor'];
export const SUB_LABEL = { null: 'HULL', engine: 'ENGINE', weapon: 'WEAPONS', helm: 'HELM', reactor: 'REACTOR' };

export function blankControls() {
  return {
    helm: { sx: 0, sy: 0, boost: 0, brake: 0 },
    weapons: { ax: 0, ay: 0, fire: false, next: false, prev: false, sub: false },
    eng: { up: false, down: false, left: false, right: false, repair: false, shield: false, cell: false },
  };
}

// Rows on the engineering panel: 4 power systems, hull, then every station.
export function engRows(s) {
  const rows = POWER.systems.map((sys) => ({ type: 'power', sys, label: POWER.labels[sys] }));
  rows.push({ type: 'hull', id: 'hull', label: 'HULL' });
  for (const st of s.stations) {
    const label = st.kind === 'weapon' ? `WPN ${st.slot + 1}` : st.kind === 'reactor' ? 'REACTOR' : st.kind.toUpperCase();
    rows.push({ type: 'station', id: st.id, st, label });
  }
  return rows;
}

export function applyCrew(w, c, dt) {
  const s = w.player;
  if (!s || !s.alive) return;
  const ctl = s.ctl;
  if (!s.eng) s.eng = { row: 0 };

  // ---- helm
  const h = c.helm;
  const mag = Math.hypot(h.sx, h.sy);
  ctl.heading = mag > 0.25 ? Math.atan2(h.sy, h.sx) : null;
  ctl.thrust = Math.max(h.boost, mag > 0.5 ? Math.min(1, (mag - 0.5) / 0.4) : 0);
  ctl.brake = h.brake;

  // ---- weapons
  const g = c.weapons;
  if (Math.hypot(g.ax, g.ay) > 0.3) s.rawAim = Math.atan2(g.ay, g.ax);
  if (s.rawAim == null) s.rawAim = s.a;
  const armed = s.slots.map((sl, i) => (sl.weapon ? i : -1)).filter((i) => i >= 0);
  if (armed.length && (g.next || g.prev || !s.slots[ctl.slot]?.weapon)) {
    let k = armed.indexOf(ctl.slot);
    if (k < 0) k = 0; else k = (k + (g.next ? 1 : g.prev ? armed.length - 1 : 0)) % armed.length;
    ctl.slot = armed[k];
    if (g.next || g.prev) emit(w, { type: 'ui', name: 'swap' });
  }
  if (g.sub) {
    ctl.sub = SUB_TARGETS[(SUB_TARGETS.indexOf(ctl.sub) + 1) % SUB_TARGETS.length];
    emit(w, { type: 'ui', name: 'swap' });
  }
  const slot = s.slots[ctl.slot];
  const wd = slot && WEAPONS[slot.weapon];
  const mountSt = s.stations[3 + ctl.slot];
  const mount = mountSt ? localToWorld(s, mountSt.lx, mountSt.ly) : s;

  // target lock: the hostile closest to where the gunner is pointing
  const range = Math.min(2400, radarRange(s));
  let lock = null, bestScore = 1e9;
  for (const o of w.ships) {
    if (!o.alive || o.team !== 'E') continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d > range) continue;
    const off = Math.abs(angDiff(s.rawAim, Math.atan2(o.y - mount.y, o.x - mount.x)));
    const cone = (w.lock === o ? 0.42 : 0.26) + Math.atan2(o.radius, d);
    if (off > cone) continue;
    const score = off + d / 6000 - (w.lock === o ? 0.1 : 0);
    if (score < bestScore) { bestScore = score; lock = o; }
  }
  w.lock = lock;
  ctl.targetId = lock ? lock.id : null;
  let aim = s.rawAim;
  w.lockPoint = null;
  if (lock) {
    let tp = lock;
    if (ctl.sub) {
      const st = lock.stations.find((q) => q.kind === ctl.sub);
      if (st) tp = localToWorld(lock, st.lx, st.ly);
    }
    w.lockPoint = { x: tp.x, y: tp.y };
    if (wd && wd.kind === 'bolt') {
      const d = Math.hypot(tp.x - mount.x, tp.y - mount.y);
      const t = d / wd.speed;
      aim = Math.atan2(tp.y + lock.vy * t - mount.y, tp.x + lock.vx * t - mount.x);
    } else if (wd && wd.kind === 'beam') {
      aim = Math.atan2(tp.y - mount.y, tp.x - mount.x);
    }
  }
  ctl.aim = aim;
  for (let i = 0; i < s.slots.length; i++) { s.slots[i].want = g.fire && i === ctl.slot; s.slots[i].aim = null; s.slots[i].sub = null; }
  if (g.fire && mountSt && mountSt.offline && !s.offlineClick) { say(w, 'That weapon station is OFFLINE. Switch weapons!', 'warn', 'weapons'); s.offlineClick = 3; }
  if (s.offlineClick > 0) s.offlineClick -= dt;

  // ---- engineering
  const e = c.eng;
  const rows = engRows(s);
  const eng = s.eng;
  if (e.up) { eng.row = (eng.row + rows.length - 1) % rows.length; emit(w, { type: 'ui', name: 'move' }); }
  if (e.down) { eng.row = (eng.row + 1) % rows.length; emit(w, { type: 'ui', name: 'move' }); }
  if (eng.row >= rows.length) eng.row = 0;
  const row = rows[eng.row];
  if ((e.left || e.right) && row.type === 'power') {
    if (station(s, 'reactor').offline) say(w, 'Reactor OFFLINE. Power is locked until it is repaired!', 'warn', 'eng');
    else adjustPower(w, s, row.sys, e.right ? 1 : -1);
  }
  ctl.repair = null;
  if (e.repair) {
    if (row.type === 'hull') ctl.repair = 'hull';
    else if (row.type === 'station') ctl.repair = row.id;
    else {
      // on a power row: repair whatever needs it most
      let worst = null;
      for (const st of s.stations) if (st.integ < 100 && (!worst || st.integ < worst.integ)) worst = st;
      ctl.repair = worst && worst.integ < 80 ? worst.id : s.hp < s.maxHp ? 'hull' : null;
    }
  }
  if (e.shield) {
    s.shieldMode = s.shieldMode === 'E' ? 'K' : 'E';
    emit(w, { type: 'ui', name: 'shieldMode' });
    say(w, s.shieldMode === 'E' ? 'Shields tuned to ENERGY (plasma, rays)' : 'Shields tuned to KINETIC (missiles, rams)', 'info', 'eng');
  }
  if (e.cell && w.c) {
    if (w.c.cells > 0) {
      w.c.cells--; s.shield = s.maxShield; s.energy = 100; s.shieldDelay = 0;
      emit(w, { type: 'ui', name: 'cell' });
      say(w, 'Energy cell burned: shields and guns recharged!', 'good', 'eng');
    } else say(w, 'No energy cells left!', 'warn', 'eng');
  }
}

export function adjustPower(w, s, sys, d) {
  const p = s.power;
  const total = POWER.systems.reduce((a, k) => a + p[k], 0);
  if (d < 0) {
    if (p[sys] <= 0) return false;
    p[sys]--;
  } else {
    if (p[sys] >= POWER.maxPer) return false;
    if (total >= s.pips) {
      // borrow a pip from the fullest other system
      let from = null;
      for (const k of POWER.systems) if (k !== sys && p[k] > 0 && (!from || p[k] > p[from])) from = k;
      if (!from) return false;
      p[from]--;
    }
    p[sys]++;
  }
  emit(w, { type: 'ui', name: d > 0 ? 'pipUp' : 'pipDown' });
  return true;
}
