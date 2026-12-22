// The station dock (70-ux 3.3, 3.7 to 3.12; brief 5.1): HELM, WEAPONS (guns + target readout) and ENGINEERING
// panels along the bottom of the ONE shared view, their tabs, and the rail. Same layout for 1, 2 and 3 players;
// only owner tags and key chips change. Drawn with hudkit.js in HUD units (u). Reads the sim, never writes it.
//
// EXPORTS
//   dockRects(Wu, Hu, out) -> { D, x0, cx, helm, weapons, eng, rail }   rectangles in u (70 3.3)
//   DOCK_CHIPS                 70 1.6 as data, per device and layout (W: helm with weapons, H: weapons with helm,
//                              D: dedicated engineer, S: shared), read from bindings.js (dev pages print it)
//   dockChips(dev, roles)      -> { helm, weapons, eng } chip sets for a seat of that device holding those roles
//                              (bindings.panelChips: the one table the controls, hints and chips all come from)
//   class Dock
//     new Dock(kit?)           kit: the HUD's HudKit (needed only for the draw(fr) form)
//     rects                    the last dockRects (u); the HUD hands screenfx `rects.<role> x kit.k` (CSS px)
//     hot                      { swap, pause } rail items as drawn last frame (u; w 0 when absent), for mouse hits
//     event(ev)                give it every sim event (hud.event): ready, heavy, denied, focus, nudge
//     draw(kit, w, ui)  or  draw(fr) with fr.w and the ui fields below (the HUD frame object, read whole)
//                              once per frame, after kit.begin() / kit.units(); no allocation in steady state
//     resize()                 no-op (rects follow kit.Wu / kit.Hu every frame)
//
// ui, filled by the HUD each frame (every field optional):
//   t | time     HUD clock in seconds (blinks, pulses, flashes)
//   hint         crewHint(w) or null    (advice, part, targets, holdFire, power, focus, noise, speedMax, noWarp)
//   owner, devs  seats owner map { helm, weapons, eng } -> seat 0..2, and the device type per seat index
//                ('pad' | 'kb1' | 'kb2' | null). Or players: [{ device (type or { type }), seat, roles }] (G.players),
//                or crew: the seats model ({ owner }) plus devs. Default: seat 0 on a pad holds all three.
//                Each panel's tag is its owner's seat; its chips are that seat's device and line-up (bindings.js).
//   hints | opts.hints   the "Control hints" option; false hides the chips and the HELM hint row
//   hold         crewControls().hold { cell, safeFire, safeHeavy } 0..1 (hold rings)
//   toast        null | { text, chip, post? }: the rail toast for an idle controller (70 2.5), the chip between the two
//   radarPips(s), powerDonor(s, sys), topSpeed(s), maneuverRate(s), gadgetRate(s)   the sim's pure readers
//   warpBlocked  warpBlocked(w) as a function, or its value (string | null) for this frame
//                Readers are optional (local fallbacks), so the dock never imports sim behaviour modules.
// In 3D mode (w.fp, sim/fp.js) the target card shows the ship the gunner looks at: all its parts, and the bracket sits on
// the one under the crosshair (w.fp.hit.part). There is no part to cycle, so its chip changes the sight instead, and the
// box of the weapon being looked through wears a bright rim.
// Reads from the sim: w.player (90 3.2), w.lock, w.c (cells, rations, ordnance), TECH and FOCUS_SHARE (techdata.js).
import { COL, ROLE_COLOR, ROLE_NAME, ROLE_ICON, ROLES, STATUS_COLOR, FACTION_COLOR, hullColor } from './hudkit.js';
import { TECH, FOCUS_SHARE } from '../sim/techdata.js';
import { panelChips, devType, SWAP_CHIP, PAUSE_CHIP } from '../bindings.js';

// ------------------------------------------------------------------ layout and chips

const rect = (r, x, y, w, h) => { r = r || {}; r.x = x; r.y = y; r.w = w; r.h = h; return r; };
export function dockRects(Wu, Hu, out = {}) {
  const D = Hu - 150, cx = Wu / 2, x0 = cx - 630;
  out.D = D; out.x0 = x0; out.cx = cx;
  out.helm = rect(out.helm, x0, D + 2, 300, 122);
  out.weapons = rect(out.weapons, x0 + 310, D + 2, 440, 122);
  out.eng = rect(out.eng, x0 + 760, D + 2, 500, 122);
  out.rail = rect(out.rail, 0, Hu - 24, Wu, 24);
  return out;
}

const devOf = devType;   // 'pad' | 'kb1' | 'kb2' from a type or a device object
export const DOCK_CHIPS = (() => {
  const o = { helm: {}, weapons: {}, eng: {}, swap: SWAP_CHIP, pause: PAUSE_CHIP };
  for (const d of ['pad', 'kb1', 'kb2']) {
    o.helm[d] = panelChips(d, 'helm').helm; o.helm[d + 'W'] = panelChips(d, 'pilotGunner').helm;
    o.weapons[d] = panelChips(d, 'weapons').weapons; o.weapons[d + 'H'] = panelChips(d, 'pilotGunner').weapons;
    o.eng[d + 'D'] = panelChips(d, 'eng').eng; o.eng[d + 'S'] = panelChips(d, 'captain').eng;
  }
  return o;
})();
export const dockChips = (dev, roles) => panelChips(dev, roles);
// The bindings combo of the seat that holds `role` (no allocation): its stations from the owner map.
function comboOf(owner, seat) {
  const h = owner.helm === seat, w = owner.weapons === seat, e = owner.eng === seat;
  return h && w && e ? 'captain' : h && w ? 'pilotGunner' : h && e ? 'helmEng' : w && e ? 'weaponsEng' : h ? 'helm' : w ? 'weapons' : 'eng';
}

// ------------------------------------------------------------------ names and small helpers

const SHORT = { plasma: 'PLASMA', disint: 'RAY', bubble: 'BUBBLES', storm: 'STORM', scrap: 'SCRAP', singularity: 'TORPEDO', swarm: 'SWARM', dragonfire: 'DRAGONFIRE', kegs: 'KEGS' };
const GADGET = { aegis: 'OVERCHARGE', nanostitch: 'PATCH-UP', plate: 'BRACE', smoke: 'SMOKE' };
const MANEUVER = { blink: 'BLINK', springy: 'BOING', ram: 'RAM SPEED', boosters: 'AFTERBURN' };
const ORDNANCE = { singularity: true, swarm: true, kegs: true };
const FACTION = { disint: 'men', bubble: 'plush', storm: 'fantasy', scrap: 'pirates', singularity: 'men', swarm: 'plush', dragonfire: 'fantasy', kegs: 'pirates', aegis: 'men', nanostitch: 'plush', plate: 'fantasy', smoke: 'pirates', blink: 'men', springy: 'plush', ram: 'fantasy', boosters: 'pirates' };
const shortOf = (id) => (TECH[id] && TECH[id].short) || SHORT[id] || String(id).toUpperCase();
const gadgetOf = (id) => (TECH[id] && TECH[id].gadget && TECH[id].gadget.short) || GADGET[id] || '';
const maneuverOf = (id) => (TECH[id] && TECH[id].maneuver && TECH[id].maneuver.short) || MANEUVER[id] || '';
const factionOf = (id) => (TECH[id] && TECH[id].faction !== undefined ? TECH[id].faction : FACTION[id] || null);
const usesOrdnance = (id) => (TECH[id] && TECH[id].usesOrdnance !== undefined ? !!TECH[id].usesOrdnance : !!ORDNANCE[id]);

const SYS = ['guns', 'engines', 'shields', 'radar'];
const SYS_LABEL = ['GUNS', 'ENGINES', 'SHIELDS', 'RADAR'];
const ST_IDS = ['helm', 'engine', 'reactor', 'guns', 'heavy'];
const PART_NAME = { null: 'HULL', engine: 'ENGINE', weapons: 'WEAPONS', weapon: 'WEAPONS', helm: 'HELM', reactor: 'REACTOR' };
const PART_3D = { engine: 'ENGINES', guns: 'GUNS', heavy: 'HEAVY', helm: 'COCKPIT', reactor: 'REACTOR' };   // as on the reticle (fphud.js)
const PART_OF_ST = { helm: 'helm', engine: 'engine', reactor: 'reactor', guns: 'weapons', heavy: 'weapons' };
const REPAIR_SLOTS = ['auto', 'hull', 'helm', 'engine', 'reactor', 'guns', 'heavy'];
const REPAIR_ICON = { auto: 'wand', hull: 'hull', helm: 'helm', engine: 'engine', reactor: 'reactor', guns: 'guns', heavy: 'heavy' };
const PLASMA = { id: 'plasma', mk: 1 };
const NOPOOL = { charge: 0, cooldown: 1, charges: 0, activeT: 0, activeMax: 1 };
const NOHEAVY = { cd: 0, cdMax: 1 };
const NOPOWER = { guns: 0, engines: 0, shields: 0, radar: 0 };
const R = { align: 'right' }, RDIM = { align: 'right', alpha: 0.4 }, GLYPH = { glyph: true }, NO = {};
const DASH = [3, 3], NODASH = [];

const NUMS = [], SECS = [], XN = [], ACTIVE = [], PCT = [], UPPER = new Map();
const num = (n) => { n = Math.round(n); return n >= 0 && n < 10000 ? NUMS[n] || (NUMS[n] = String(n)) : String(n); };
const secs = (n) => { n = Math.max(0, Math.ceil(n)); return n < 1000 ? SECS[n] || (SECS[n] = n + 's') : n + 's'; };
const xn = (n) => { n = Math.max(0, Math.round(n)); return n < 1000 ? XN[n] || (XN[n] = 'x' + n) : 'x' + n; };
const activeS = (n) => { n = Math.max(0, Math.ceil(n)); return n < 1000 ? ACTIVE[n] || (ACTIVE[n] = `ACTIVE ${n}s`) : `ACTIVE ${n}s`; };
const pct = (f) => { const n = Math.max(0, Math.min(100, Math.round(f * 100))); return PCT[n] || (PCT[n] = n + '%'); };
const upper = (s) => { let u = UPPER.get(s); if (!u) { u = String(s).toUpperCase(); if (UPPER.size < 200) UPPER.set(s, u); } return u; };
const blink = (t, hz) => (t * hz * 2) % 2 < 1;
const fade = (t, t0, dur) => { const a = t - t0; return a >= 0 && a < dur ? 1 - a / dur : 0; };
const shakeX = (t, t0) => { const a = t - t0; return a >= 0 && a < 0.3 ? Math.sin(a * 70) * 3.5 * (1 - a / 0.3) : 0; };
const clamp01 = (v) => (v > 1 ? 1 : v > 0 ? v : 0);
// A tech name that does not fit its room (DRAGONFIRE, OVERCHARGE) steps down to 13u, then 12u, before it is cut.
const nameSize = (kit, str, room) => (kit.measure(str, 14, 700) <= room ? 14 : kit.measure(str, 13, 700) <= room ? 13 : 12);
const angDiff = (a, b) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

function stationOf(s, id) {
  const L = s && s.stations;
  if (!L) return null;
  for (let i = 0; i < L.length; i++) if (L[i].id === id) return L[i];
  return null;
}
const isOff = (s, id) => { const st = stationOf(s, id); return !!(st && st.offline); };
const integOf = (st) => (st ? clamp01((st.integ === undefined ? 100 : st.integ) / 100) : 1);

// Fallbacks for the sim's pure readers (10 §3); the HUD passes the real ones in ui.
const radarPipsF = (s) => Math.min(4, ((s.power && s.power.radar) || 0) + (s.radarBonus || 0));
function powerDonorF(s, sys) {
  const p = s.power || NOPOWER;
  if (p.guns + p.engines + p.shields + p.radar < (s.pips || 0)) return 'spare';
  let best = null, bestAge = Infinity;
  for (let i = 0; i < 4; i++) {
    const k = SYS[i];
    if (k === sys || p[k] <= 0) continue;
    const age = s.powerAge ? s.powerAge[k] || 0 : [3, 1, 2, 0][i];
    if (age < bestAge) { bestAge = age; best = k; }
  }
  return best;
}

// ------------------------------------------------------------------ the dock

export class Dock {
  constructor(kit = null) {
    this.kit = kit && typeof kit.chip === 'function' ? kit : null;
    this.U = { t: 0, hint: null, hints: true, reminders: true, owner: null, devs: null, hold: null, toast: null, radarPips: null, powerDonor: null,
      warpBlocked: null, topSpeed: null, maneuverRate: null, gadgetRate: null };
    this._owner = { helm: 0, weapons: 0, eng: 0 }; this._devs = [null, null, null];
    this.rects = dockRects(1280, 720);
    this.t = 0;
    this.zone = null;                                                // panel being drawn (layout checks)
    this.fl = { maneuver: -9, heavy: -9, gadget: -9, shot: -9 };     // 'ready' flashes, heavy launch
    this.sh = { maneuver: -9, heavy: -9, gadget: -9, fire: -9, cell: -9 };   // 'denied' shakes
    this.own = { helm: -1, weapons: -1, eng: -1 };
    this.tagT = { helm: -9, weapons: -9, eng: -9 };
    this.pow = [-1, -1, -1, -1];
    this.move = { from: -1, to: -1, t: -9 };
    this.nudgeT = -99; this.focusT = -9;
    this.hot = { swap: { x: 0, y: 0, w: 0, h: 0 }, pause: { x: 0, y: 0, w: 0, h: 0 } };
  }

  event(ev) {
    const t = this.t;
    switch (ev.type) {
      case 'ready': if (ev.player !== false && this.fl[ev.what] !== undefined) this.fl[ev.what] = t; break;
      case 'heavy': if (ev.player) this.fl.shot = t; break;
      case 'denied': if (ev.player !== false && this.sh[ev.what] !== undefined) this.sh[ev.what] = t; break;
      case 'focus': if (ev.player) this.focusT = t; break;
      case 'nudge': if (ev.name === 'swap') this.nudgeT = t; break;
    }
  }

  resize() {}

  // Copies the frame's fields into one scratch object (no allocation).
  _norm(f) {
    const U = this.U;
    U.t = f.t ?? f.time ?? 0; U.hint = f.hint || null; U.hold = f.hold || null; U.toast = f.toast || null;
    U.hints = (f.hints ?? (f.opts ? f.opts.hints : undefined)) !== false;
    U.reminders = (f.reminders ?? (f.opts ? f.opts.reminders : undefined)) !== false;
    U.radarPips = fn(f.radarPips); U.powerDonor = fn(f.powerDonor); U.topSpeed = fn(f.topSpeed);
    U.maneuverRate = fn(f.maneuverRate); U.gadgetRate = fn(f.gadgetRate); U.warpBlocked = f.warpBlocked ?? null;
    U.owner = f.owner || (f.crew && f.crew.owner) || null; U.devs = f.devs || null;
    if (!U.owner && Array.isArray(f.players) && f.players.length) {
      const O = this._owner, D = this._devs;
      D[0] = D[1] = D[2] = null;
      for (let i = 0; i < f.players.length; i++) {
        const pl = f.players[i], seat = pl.seat ?? i, d = pl.device;
        D[seat] = typeof d === 'string' ? d : d && d.type ? d.type : 'pad';
        const r = pl.roles || ROLES;
        for (let j = 0; j < r.length; j++) O[r[j]] = seat;
      }
      U.owner = O; if (!U.devs) U.devs = D;
    }
    return U;
  }

  draw(a, b, cc) {
    let kit, w, ui;
    if (a && typeof a.chip === 'function') { kit = a; w = b; ui = this._norm(cc || NO); } else { kit = this.kit; ui = this._norm(a || NO); w = a && a.w; }
    if (!kit) return;
    const t = ui.t, c = kit.ctx, rc = dockRects(kit.Wu, kit.Hu, this.rects);
    this.t = t;
    const s = w && w.player;
    ui.three = !!(w && w.fp);
    const owner = ui.owner || DEF_OWNER, devs = ui.devs || DEF_DEVS;
    for (let i = 0; i < 3; i++) {
      const r = ROLES[i];
      if (this.own[r] !== owner[r]) { if (this.own[r] >= 0) this.tagT[r] = t; this.own[r] = owner[r]; }
    }
    if (s && s.power) this._trackPower(s, t, ui);

    for (let i = 0; i < 3; i++) {
      const role = ROLES[i], P = rc[role], seat = owner[role] ?? 0;
      const dev = devOf(devs[seat]);
      kit.panel(P.x, P.y, P.w, P.h, ROLE_COLOR[role], 0.86);
      c.save(); c.beginPath(); c.roundRect(P.x, P.y, P.w, P.h, 8); c.clip();
      this.zone = P;
      const hH = owner.helm === seat, hW = owner.weapons === seat;
      // the owner's chips: that seat's device and line-up, straight from bindings.js
      const set = panelChips(dev, comboOf(owner, seat))[role] || DEF_SET[role];
      let headR = P.x + P.w - 8;
      if (ui.hints) headR = this._headChip(kit, P, set.head);
      this._header(kit, P, role, seat, t);
      if (s) {
        if (role === 'helm') this._helm(kit, w, s, ui, P, set, t);
        else if (role === 'weapons') this._weapons(kit, w, s, ui, P, set, t);
        else this._eng(kit, w, s, ui, P, set, !(hH || hW), t, headR);
      }
      this.zone = null;
      c.restore();
    }
    if (s) for (let i = 0; i < 3; i++) this._tab(kit, s, ui, ROLES[i], rc[ROLES[i]], t);
    this._rail(kit, ui, rc, devs, t);
    if (s && ui.hint && ui.hint.holdFire && ui.hold && (ui.hold.safeFire > 0 || ui.hold.safeHeavy > 0)) this._safetyPill(kit, rc.weapons, rc.D);
  }

  // ---- panel header (70 3.3): icon, name, owner tag + swap arrows; right-aligned stick chip
  _header(kit, P, role, seat, t) {
    const c = kit.ctx, col = ROLE_COLOR[role], ga = c.globalAlpha;
    c.globalAlpha = ga * 0.13; c.fillStyle = col;
    c.beginPath(); c.roundRect(P.x + 1, P.y + 1, P.w - 2, 23, R_TOP); c.fill();
    c.globalAlpha = ga * 0.35; c.fillRect(P.x + 8, P.y + 24, P.w - 16, 1);
    c.globalAlpha = ga;
    const cy = P.y + 13;
    kit.icon(ROLE_ICON[role], P.x + 16, cy, 16, col);
    kit.text(ROLE_NAME[role], P.x + 30, cy + 0.5, 14, col, 'left', 700);
    let x = P.x + 30 + kit.measure(ROLE_NAME[role], 14, 700) + 8;
    const fl = t - this.tagT[role] < 0.6 && blink(t, 5);
    x += kit.seatTag(seat, x, cy, fl ? FLASH : NO) + 4;
    kit.icon('swap', x + 5, cy, 10, COL.dim);
  }
  _headChip(kit, P, head) {
    const right = P.x + P.w - 8, cy = P.y + 13;
    if (!head) return right;
    const vw = kit.measure(head[1], 12, 600), cw = kit.chipWidth(head[0]);
    kit.text(head[1], right, cy + 0.5, 12, COL.label, 'right', 600);
    kit.chip(head[0], right - vw - 5, cy, R);
    return right - vw - 5 - cw;
  }

  // ---- 3.7 HELM
  _helm(kit, w, s, ui, P, L, t) {
    const c = kit.ctx, X = P.x, Y = P.y, hints = ui.hints, h = ui.hint;
    // SPEED
    const sp = s.alive === false ? 0 : Math.hypot(s.vx || 0, s.vy || 0), top = Math.max(1, ui.topSpeed ? ui.topSpeed(s) : s.vmax || 400);
    let match = false;
    if (h && h.speedMax > 0 && h.point && Number.isFinite(h.point.x)) match = Math.hypot(s.x - h.point.x, s.y - h.point.y) <= (h.radius || 0);
    const bx = match ? X + 104 : X + 62, bw = match ? 128 : 170;
    kit.text(match ? 'MATCH SPEED' : 'SPEED', X + 8, Y + 36.5, match ? 12 : 14, match ? COL.objective : COL.label, 'left', 700);
    kit.bar(bx, Y + 31, bw, 10, sp / top, COL.helm);
    let ncol = '#ffffff';
    if (match) {
      const nx = bx + bw * clamp01(h.speedMax / top);
      c.fillStyle = COL.objective; c.fillRect(nx - 1, Y + 28, 2, 16);
      c.beginPath(); c.moveTo(nx - 4, Y + 27); c.lineTo(nx + 4, Y + 27); c.lineTo(nx, Y + 31); c.closePath(); c.fill();
      if (sp > h.speedMax) ncol = blink(t, 3) ? '#ff5a4a' : '#ff9a7a';
      else { ncol = COL.good; kit.icon('tick', X + 292 - kit.measure(num(sp), 16, 700) - 10, Y + 36, 12, COL.good); }
    }
    kit.text(num(sp), X + 292, Y + 36.5, 16, ncol, 'right', 700);
    // hint row
    if (hints) kit.chipRow(L.row, X + 8, Y + 58);
    // WARP
    kit.text('WARP', X + 8, Y + 80.5, 14, COL.label, 'left', 700);
    const wf = (s.warp || 0) / 100, full = wf >= 0.999;
    let why = null;
    if (full) {
      why = typeof ui.warpBlocked === 'function' ? ui.warpBlocked(w) : ui.warpBlocked;
      if (!why && h && typeof h.noWarp === 'string') why = h.noWarp;
    }
    if (!full) kit.wordBar(X + 62, Y + 72, 170, 16, wf, '#6a55b0', 'CHARGING');
    else if (why) kit.wordBar(X + 62, Y + 72, 170, 16, 1, '#4d5370', upper(why), undefined, '#d6dbef');
    else { kit.wordBar(X + 62, Y + 72, 170, 16, 1, COL.warp, 'READY'); shine(c, X + 62, Y + 72, 170, 16, t, 0); }
    if (hints) kit.chip(L.warp, X + 292, Y + 80, full && !why ? R : RDIM);
    // maneuver row (only with a drive fitted)
    const dr = s.tech && s.tech.drive;
    if (!dr) return;
    const m = s.maneuver || NOPOOL, eOff = isOff(s, 'engine'), yc = Y + 105;
    const dx = shakeX(t, this.sh.maneuver);
    if (dx) { c.save(); c.translate(dx, 0); }
    this._flash(kit, X + 4, Y + 94, 292, 22, fade(t, this.fl.maneuver, 0.45));
    kit.techIcon(dr.id, X + 18, yc, 20);
    if (eOff) kit.icon('cross', X + 18, yc, 18, '#ff5a4a');
    const mn = maneuverOf(dr.id), ms = nameSize(kit, mn, 98);
    kit.text(kit.fit(mn, 98, ms, 700), X + 34, yc + 0.5, ms, eOff ? '#8a90a8' : '#ffffff', 'left', 700);
    const ready = m.charge >= m.cooldown;
    if (eOff) kit.wordBar(X + 136, Y + 97, 110, 16, m.charge / (m.cooldown || 1), '#4d5370', 'OFFLINE', undefined, '#ff7a66');
    else if (m.activeT > 0) kit.wordBar(X + 136, Y + 97, 110, 16, m.activeT / (m.activeMax || 1), '#ffffff', 'GO!');
    else if (ready) { kit.wordBar(X + 136, Y + 97, 110, 16, 1, COL.helm, m.charges > 1 ? 'READY x2' : 'READY'); shine(c, X + 136, Y + 97, 110, 16, t, 1); }
    else {
      const rate = ui.maneuverRate ? ui.maneuverRate(s) : 0.5 + 0.25 * ((s.power && s.power.engines) || 0);
      kit.wordBar(X + 136, Y + 97, 110, 16, m.charge / (m.cooldown || 1), '#3a7fa0', secs((m.cooldown - m.charge) / Math.max(0.05, rate)));
    }
    if (hints) kit.chip(L.man, X + 292, yc, ready && !eOff ? R : RDIM);
    if (dx) c.restore();
  }

  // ---- 3.8 WEAPONS: guns (x 8 to 200), then the target readout (x 208 to 432)
  _weapons(kit, w, s, ui, P, L, t) {
    const c = kit.ctx, X = P.x, Y = P.y, hints = ui.hints, h = ui.hint;
    const safety = !!(h && h.holdFire), hold = ui.hold || NO;
    // energy
    const ef = (s.energy || 0) / 100, low = ef < 0.15;
    kit.icon('bolt', X + 15, Y + 35, 14, COL.energy);
    kit.wordBar(X + 26, Y + 28, 174, 14, ef, low && blink(t, 2) ? '#ff9a7a' : COL.energy, low ? 'LOW ENERGY' : 'ENERGY');
    // main gun box
    const g = (s.tech && s.tech.gun) || PLASMA, gid = g.id || 'plasma', gf = factionOf(gid);
    const gOff = isOff(s, 'guns'), gcol = gf ? FACTION_COLOR[gf] : COL.weapons;
    const dxF = shakeX(t, this.sh.fire);
    if (dxF) { c.save(); c.translate(dxF, 0); }
    this._box(kit, X + 8, Y + 46, gOff ? '#59607a' : gcol, 0);
    if (w.fp && s.tech && s.tech.heavy && w.fp.sight !== 'heavy') this._inUse(c, X + 8, Y + 46);
    this._icon(kit, gid, X + 24, Y + 64, gOff, t);
    const far = !!(w.fp && w.fp.sight === 'heavy'); // 3D: the trigger fires what is looked through
    let chipL = X + 194;
    if (hints && !far) chipL -= kit.chipWidth(L.fire);
    this._nameMk(kit, gid === 'plasma' ? 0 : g.mk || 1, shortOf(gid), X + 42, Y + 57, chipL - 6, gOff, gcol);
    let st = 'ready', sc = COL.label;
    if (gOff) { st = 'OFFLINE'; sc = blink(t, 2) ? COL.offline : '#9a5048'; }
    else if (safety) { st = 'HOLD FIRE'; sc = COL.warn; }
    else if ((s.energy || 0) < 4) { st = 'no energy'; sc = COL.warn; }
    // gun.on is true only on the tick a shot leaves, so "firing" follows the held trigger (or a lit beam)
    else if ((s.ctl && s.ctl.fire) || (s.gun && (s.gun.on || s.gun.beamOn))) { st = 'firing'; sc = COL.energy; }
    kit.text(st, X + 42, Y + 74.5, 14, sc, 'left', 600);
    if (hints && !far) {
      if (safety) kit.holdChip(L.fire, X + 194, Y + 64, hold.safeFire || 0, RED_RING);
      else kit.chip(L.fire, X + 194, Y + 64, R);
    }
    if (dxF) c.restore();
    // heavy box (only with a heavy fitted)
    const hv = s.tech && s.tech.heavy;
    if (hv) {
      const hs = s.heavy || NOHEAVY, hOff = isOff(s, 'heavy'), hf = factionOf(hv.id), hcol = hf ? FACTION_COLOR[hf] : COL.weapons;
      const dxH = shakeX(t, this.sh.heavy);
      if (dxH) { c.save(); c.translate(dxH, 0); }
      this._box(kit, X + 8, Y + 84, hOff ? '#59607a' : hcol, Math.max(fade(t, this.fl.heavy, 0.45), 0.6 * fade(t, this.fl.shot, 0.3)));
      if (w.fp && w.fp.sight === 'heavy') this._inUse(c, X + 8, Y + 84);
      const cd = hs.cd > 0 ? hs.cd : 0, frac = cd > 0 ? clamp01(cd / (hs.cdMax || 1)) : 0;
      this._icon(kit, hv.id, X + 24, Y + 102, hOff, t, frac);
      const hc = far ? L.fire : L.heavy;
      let cl = X + 194;
      if (hints) cl -= kit.chipWidth(hc);
      this._nameMk(kit, hv.mk || 1, shortOf(hv.id), X + 42, Y + 95, cl - 6, hOff, hcol);
      const ord = usesOrdnance(hv.id) && !!w.c, have = ord ? w.c.ordnance || 0 : 0;   // no campaign (the range): no count
      let x = X + 42;
      const yy = Y + 112.5;
      if (hOff) { kit.text('OFFLINE', x, yy, 14, blink(t, 2) ? COL.offline : '#9a5048', 'left', 700); x += kit.measure('OFFLINE', 14, 700); }
      else if (ord && have <= 0) { kit.text('EMPTY', x, yy, 14, COL.offline, 'left', 700); x += kit.measure('EMPTY', 14, 700); }
      else if (cd <= 0) { kit.text('READY', x, yy, 14, COL.good, 'left', 700); x += kit.measure('READY', 14, 700); }
      else {
        const sw = kit.measure(secs(cd), 14, 700), room = cl - 6 - x - sw - 4 - (ord ? 14 + kit.measure(xn(have), 14, 700) + 6 : 0);
        const bw = Math.max(20, Math.min(44, room));
        kit.bar(x, yy - 4.5, bw, 8, 1 - frac, hcol);
        kit.text(secs(cd), x + bw + 4, yy, 14, COL.label, 'left', 700);
        x += bw + 4 + sw;
      }
      if (ord) {
        kit.icon('rocket', x + 12, yy - 0.5, 12, COL.ordnance);
        kit.text(xn(have), x + 19, yy, 14, have > 0 ? COL.ordnance : COL.offline, 'left', 700);
      }
      if (hints) {
        if (safety) kit.holdChip(hc, X + 194, Y + 102, Math.max(hold.safeHeavy || 0, far ? hold.safeFire || 0 : 0), RED_RING);
        else kit.chip(hc, X + 194, Y + 102, hOff || cd > 0 || (ord && have <= 0) ? RDIM : R);
      }
      if (dxH) c.restore();
    }
    // rule and target readout
    c.fillStyle = 'rgba(255,255,255,0.14)'; c.fillRect(X + 204, Y + 30, 1, 86);
    this._target(kit, w, s, ui, X, Y, L, hints, t);
  }

  // A gun or heavy box: radius 6u, 1.5u border in the item's faction colour, an optional white flash.
  _box(kit, x, y, col, flash) {
    const c = kit.ctx, ga = c.globalAlpha;
    c.beginPath(); c.roundRect(x, y, 192, 36, 6);
    c.globalAlpha = ga * 0.16; c.fillStyle = col; c.fill();
    c.globalAlpha = ga; c.lineWidth = 1.5; c.strokeStyle = col; c.stroke();
    if (flash > 0) { c.globalAlpha = ga * flash * 0.45; c.fillStyle = '#ffffff'; c.fill(); c.globalAlpha = ga; }
  }
  // 3D mode: this is the weapon on the gunner's glass right now.
  _inUse(c, x, y) {
    c.beginPath(); c.roundRect(x - 2, y - 2, 196, 40, 8); c.lineWidth = 2.5; c.strokeStyle = '#ffffff'; c.stroke();
    c.beginPath(); c.moveTo(x - 4, y + 11); c.lineTo(x + 4, y + 18); c.lineTo(x - 4, y + 25); c.closePath(); c.fillStyle = '#ffffff'; c.fill();
  }
  // Tech icon 24u, a dark clockwise wipe for a cooldown, greyed and crossed when its station is down.
  _icon(kit, id, x, y, off, t, wipe = 0) {
    const c = kit.ctx;
    kit.techIcon(id, x, y, 24);
    if (wipe > 0) {
      c.save(); c.beginPath(); c.roundRect(x - 12, y - 12, 24, 24, 4.3); c.clip();
      c.beginPath(); c.moveTo(x, y); c.arc(x, y, 18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * wipe); c.closePath();
      c.fillStyle = 'rgba(5,8,22,0.66)'; c.fill(); c.restore();
    }
    if (off) {
      c.fillStyle = 'rgba(30,34,52,0.6)'; c.beginPath(); c.roundRect(x - 12, y - 12, 24, 24, 4.3); c.fill();
      kit.icon('cross', x, y, 20, blink(t, 2) ? '#ff5a4a' : '#a8443c');
    }
  }
  // Item name (capitals, cut to fit) and its mark as three 6u pips after it.
  _nameMk(kit, mk, name, x, y, right, off, col) {
    const c = kit.ctx, pipsW = mk ? 26 : 0, room = Math.max(16, Math.min(96, right - x - pipsW));
    const sz = nameSize(kit, name, room);
    const nm = kit.fit(name, room, sz, 700);
    kit.text(nm, x, y + 0.5, sz, off ? '#8a90a8' : '#ffffff', 'left', 700);
    if (!mk) return;
    let px = x + kit.measure(nm, sz, 700) + 9;
    for (let i = 0; i < 3; i++, px += 8) {
      c.beginPath(); c.arc(px, y + 0.5, 3, 0, Math.PI * 2);
      if (i < mk) { c.fillStyle = off ? '#8a90a8' : col; c.fill(); } else { c.lineWidth = 1.2; c.strokeStyle = 'rgba(255,255,255,0.4)'; c.stroke(); }
    }
  }

  // ---- 3.9 target readout (x 208 to 432)
  _target(kit, w, s, ui, X, Y, L, hints, t) {
    const c = kit.ctx, lock = w.lock, h = ui.hint, x0 = X + 208, xr = X + 432;
    if (!lock || lock.alive === false) {
      const ga = c.globalAlpha; c.globalAlpha = ga * 0.55;
      kit.icon('weapons', x0 + 112, Y + 42, 18, COL.dim);
      kit.text('NO TARGET', x0 + 112, Y + 62.5, 14, COL.dim, 'center', 700);
      kit.text(w.fp ? 'Look at an enemy' : 'Point at an enemy', x0 + 112, Y + 84.5, 14, COL.label, 'center', 600);
      c.globalAlpha = ga;
      if (w.fp && hints && s.tech && s.tech.heavy) {   // two weapons: say how to look through the other one
        const cw = kit.chipWidth(L.sub), tw = kit.measure('change sight', 14, 600), xx = x0 + 112 - (cw + 6 + tw) / 2;
        kit.chip(L.sub, xx, Y + 108); kit.text('change sight', xx + cw + 6, Y + 108.5, 14, COL.label, 'left', 600);
      }
      return;
    }
    const tagged = !!(h && Array.isArray(h.targets) && h.targets.includes(lock.id));
    // name row
    let sr = xr;
    if (lock.disabled) {
      kit.text('DISABLED', sr, Y + 36.5, 14, COL.good, 'right', 700);
      sr -= kit.measure('DISABLED', 14, 700) + 4;
      kit.icon('tick', sr - 7, Y + 36, 14, COL.good); sr -= 16;
    } else {
      let n = 0;
      if (lock.jamT > 0) { sr = this._status(kit, 'jammed', lock.jamT, sr, Y + 36); n++; }
      if (lock.stunT > 0) { sr = this._status(kit, 'stun', lock.stunT, sr, Y + 36); n++; }
      if (lock.bubT > 0 && (lock.bubStage > 0 || lock.bubN > 0) && n < 3) { sr = this._status(kit, 'bubbled', lock.bubT, sr, Y + 36); n++; }
      if (lock.burnT > 0 && n < 3) { sr = this._status(kit, 'burn', lock.burnT, sr, Y + 36); n++; }
    }
    if (lock.faction) kit.emblem(lock.faction, x0 + 8, Y + 36, 16);
    let nx = x0 + 20;
    const marks = (lock.boss ? 14 : 0) + (tagged ? 14 : 0);
    const nm = kit.fit(lock.name || upper(lock.type || 'ship'), Math.max(20, Math.min(112, sr - 6 - nx - marks)), 14, 700);
    kit.text(nm, nx, Y + 36.5, 14, '#ffffff', 'left', 700);
    nx += kit.measure(nm, 14, 700) + 4;
    if (lock.boss) { kit.icon('crown', nx + 6, Y + 35.5, 12, COL.gold); nx += 14; }
    if (tagged) kit.icon('diamond', nx + 6, Y + 36, 11, COL.objective);
    // hull row and armor band
    const hf = clamp01((lock.hp || 0) / (lock.maxHp || 1));
    kit.text('HULL', x0, Y + 56.5, 14, COL.label, 'left', 700);
    kit.bar(x0 + 42, Y + 51, 130, 10, hf, COL.enemy);
    const ab = 130 * clamp01((lock.armor || 0) / 0.6);
    if (ab > 0) {
      c.fillStyle = COL.armor; c.fillRect(x0 + 42, Y + 63, ab, 3);
      kit.icon('armor', x0 + 42 + ab + 4, Y + 64.5, 8, COL.armor);
    }
    kit.text(pct(hf), xr, Y + 56.5, 14, '#ffffff', 'right', 700);
    // arcs row
    this._arcs(kit, s, lock, x0, Y, t);
    // stations row
    if (w.fp) this._parts3(kit, w, s, h, lock, x0, xr, Y, L, hints, tagged, t);
    else this._parts(kit, s, ui, lock, x0, xr, Y, L, hints, tagged, t);
  }
  _status(kit, id, secsLeft, right, y) {
    const str = secs(secsLeft), col = STATUS_COLOR[id], tw = kit.measure(str, 14, 700);
    kit.text(str, right, y + 0.5, 14, col, 'right', 700);
    kit.icon(id, right - tw - 9, y, 14, col);
    return right - tw - 22;
  }
  _arcs(kit, s, L, x0, Y, t) {
    const c = kit.ctx, yb = Y + 70, cap = L.shCap || L.shCapBase || 0;
    if (L.barrier) {
      kit.icon('lock', x0 + 7, Y + 80, 14, '#ffe9a8');
      kit.text(kit.fit('SHIELDED: pop the generators', 224 - 22, 14, 700), x0 + 18, Y + 80.5, 14, '#ffe9a8', 'left', 700);
      return;
    }
    if (!(cap > 0) && !(L.capFore > 0) && !(L.capAft > 0)) { kit.text('NO SHIELDS', x0, Y + 80.5, 14, COL.dim, 'left', 700); return; }
    const scale = Math.max(1, cap * Math.max(FOCUS_SHARE.fore, 1 - FOCUS_SHARE.aft), L.capFore || 0, L.capAft || 0);
    if (L.oneArc) {
      kit.text('SHIELD', x0, Y + 75.5, 14, COL.label, 'left', 700);
      this._arcBar(kit, x0 + 62, yb, 120, L.shFore || 0, L.capFore || cap, Math.max(1, L.capFore || cap), false, false, t);
      return;
    }
    const bear = Math.atan2(s.y - L.y, s.x - L.x);
    const foreFaces = Math.abs(angDiff(bear, L.a || 0)) <= Math.PI / 2;
    kit.text('AFT', x0, Y + 75.5, 14, COL.label, 'left', 700);
    kit.icon('tail', x0 + 12, Y + 90, 10, COL.shield, L.focus === 'aft' ? FILL : NO);
    this._arcBar(kit, x0 + 32, yb, 56, L.shAft || 0, L.capAft || 0, scale, true, !foreFaces, t);
    kit.icon('ship', x0 + 104, Y + 75, 20, '#c9d3e6', NO);
    this._arcBar(kit, x0 + 120, yb, 56, L.shFore || 0, L.capFore || 0, scale, false, foreFaces, t);
    kit.text('FORE', x0 + 182, Y + 75.5, 14, COL.label, 'left', 700);
    kit.icon('nose', x0 + 197, Y + 90, 10, COL.shield, L.focus === 'fore' ? FILL : NO);
    c.setLineDash(NODASH);
  }
  // One arc bar: fills outward from the ship glyph (AFT leftward), tick at the arc's current maximum.
  _arcBar(kit, x, y, w, ch, capNow, scale, leftward, facing, t) {
    const c = kit.ctx, f = clamp01(ch / scale), m = clamp01(capNow / scale), down = ch <= 0.5;
    c.beginPath(); c.roundRect(x, y, w, 10, 3);
    c.fillStyle = 'rgba(255,255,255,0.10)'; c.fill();
    if (down) { c.setLineDash(DASH); c.lineWidth = 1.5; c.strokeStyle = COL.shieldDown; c.stroke(); c.setLineDash(NODASH); }
    else {
      const fw = Math.max(3, w * f);
      c.beginPath(); c.roundRect(leftward ? x + w - fw : x, y, fw, 10, 3);
      c.fillStyle = facing ? (blink(t, 1) ? COL.shield : '#8fdcff') : COL.shield; c.fill();
    }
    const tx = leftward ? x + w - w * m : x + w * m;
    c.fillStyle = '#ffffff'; c.fillRect(tx - 0.75, y - 2, 1.5, 14);
    if (facing) {
      c.beginPath(); c.roundRect(x - 1.5, y - 1.5, w + 3, 13, 4); c.lineWidth = 1.5; c.strokeStyle = '#ffffff'; c.stroke();
      c.beginPath(); c.moveTo(x + w / 2 - 4, y - 5); c.lineTo(x + w / 2 + 4, y - 5); c.lineTo(x + w / 2, y - 1.5); c.closePath();
      c.fillStyle = '#ffffff'; c.fill();
    }
    if (down) kit.text('DOWN', x + w / 2, y + 19.5, 12, COL.shieldDown, 'center', 700);
    else if (facing) kit.text('FACING', x + w / 2, y + 19.5, 12, '#ffffff', 'center', 700);
  }
  _parts(kit, s, ui, L, x0, xr, Y, chips, hints, tagged, t) {
    const c = kit.ctx, h = ui.hint, yc = Y + 109;
    const want = h && typeof h.part === 'string' && tagged ? normPart(h.part) : null;
    const sel = normPart(s.ctl ? s.ctl.sub : null);
    // capture mark done: the wanted part is out (or the mark latched DISABLED)
    if (L.disabled || (L.capture && want && partOff(L, want))) {
      kit.icon('tick', x0 + 8, yc, 16, COL.good);
      kit.text('DONE! HOLD FIRE', x0 + 22, yc + 0.5, 14, COL.good, 'left', 700);
      return;
    }
    const all = (ui.radarPips ? ui.radarPips(s) : radarPipsF(s)) >= 2;
    for (let i = 0; i < 5; i++) {
      const id = ST_IDS[i], st = stationOf(L, id);
      if (!st) continue;
      const part = PART_OF_ST[id], isSel = part === sel;
      if (!all && !isSel) continue;
      const cx = x0 + 10 + i * 24, f = integOf(st);
      let col = COL.dim;
      if (st.offline) col = blink(t, 2) ? '#ff5a4a' : '#9a3a34';
      kit.icon(id, cx, yc, 15, col);
      if (st.offline) kit.icon('cross', cx, yc, 14, '#ff5a4a');
      else if (f < 0.6) { c.beginPath(); c.arc(cx, yc, 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f); c.lineWidth = 2; c.strokeStyle = COL.caution; c.stroke(); }
      if (isSel) brackets(c, cx, yc, 11, COL.objective);
      if (want && part === want) {
        const a = sel === want ? 1 : 0.45 + 0.55 * Math.abs(Math.sin(t * 5));
        c.globalAlpha *= a; c.beginPath(); c.moveTo(cx - 4, Y + 96); c.lineTo(cx + 4, Y + 96); c.lineTo(cx, Y + 100.5); c.closePath();
        c.fillStyle = COL.objective; c.fill(); c.globalAlpha /= a;
      }
    }
    const pn = PART_NAME[sel] || 'HULL';
    let px = x0 + 124;
    if (want && sel === want) { kit.icon('tick', px + 6, yc, 12, COL.good); px += 14; }
    kit.text(pn, px, yc + 0.5, 14, COL.objective, 'left', 700);
    if (hints) kit.chip(chips.sub, xr, yc, R);
  }

  // 3D mode: every part with its health, the bracket on the one under the crosshair right now.
  _parts3(kit, w, s, h, L, x0, xr, Y, chips, hints, tagged, t) {
    const c = kit.ctx, yc = Y + 109, want = h && typeof h.part === 'string' && tagged ? normPart(h.part) : null, H = w.fp.hit, on = H.ship === L ? H.part : null;
    if (L.disabled || (L.capture && want && partOff(L, want))) {
      kit.icon('tick', x0 + 8, yc, 16, COL.good);
      kit.text('DONE! HOLD FIRE', x0 + 22, yc + 0.5, 14, COL.good, 'left', 700);
      return;
    }
    let cx = x0 + 10;
    for (let i = 0; i < 5; i++) {
      const id = ST_IDS[i], st = stationOf(L, id);
      if (!st) continue;
      const f = integOf(st), hot = id === on, wish = want && PART_OF_ST[id] === want;
      kit.icon(id, cx, yc, hot ? 17 : 15, st.offline ? (blink(t, 2) ? '#ff5a4a' : '#9a3a34') : hot ? '#ffffff' : COL.label);
      if (st.offline) kit.icon('cross', cx, yc, 14, '#ff5a4a');
      else if (f < 0.995) { c.beginPath(); c.arc(cx, yc, 10.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f); c.lineWidth = 2; c.strokeStyle = hullColor(f, t); c.stroke(); }
      if (hot) brackets(c, cx, yc, 11.5, COL.objective);
      if (wish && !st.offline) {
        const ga = c.globalAlpha; c.globalAlpha = ga * (hot ? 1 : 0.45 + 0.55 * Math.abs(Math.sin(t * 5)));
        c.beginPath(); c.moveTo(cx - 4.5, Y + 93.5); c.lineTo(cx + 4.5, Y + 93.5); c.lineTo(cx, Y + 98.5); c.closePath(); c.fillStyle = COL.objective; c.fill(); c.globalAlpha = ga;
      }
      cx += 22.5;
    }
    const chip = hints && s.tech && s.tech.heavy ? chips.sub : null;
    if (chip) { const cw = kit.chipWidth(chip); kit.chip(chip, xr, yc, R); kit.icon('swap', xr - cw - 9, yc, 12, COL.label); }
    if (H.ship === L) kit.text(PART_3D[on] || 'HULL', x0 + 117, yc + 0.5, 14, PART_OF_ST[on] === want && want ? COL.good : COL.objective, 'left', 700);
  }

  // ---- 3.12 ENGINEERING
  _eng(kit, w, s, ui, P, L, dedicated, t, headR) {
    const c = kit.ctx, X = P.x, Y = P.y, hints = ui.hints, h = ui.hint;
    const p = s.power || NOPOWER, cs = w.c || NO;
    const rOff = isOff(s, 'reactor');
    const row = s.eng && s.eng.row ? s.eng.row : 'guns';
    // header: reactor strip, right-aligned left of the stick chip
    const n = s.pips || 6, routed = p.guns + p.engines + p.shields + p.radar, bonus = s.bonusPips || 0;
    let dx = headR - 8 - (n * 10 - 2);
    for (let i = 0; i < n; i++, dx += 10) {
      c.beginPath(); c.arc(dx + 4, Y + 13, 4, 0, Math.PI * 2);
      if (i < routed) { c.fillStyle = COL.eng; c.fill(); }
      else { c.lineWidth = 1.5; c.strokeStyle = blink(t, 1) ? COL.good : '#4f8f63'; c.stroke(); }
      if (i >= n - bonus) { c.beginPath(); c.arc(dx + 4, Y + 13, 5.5, 0, Math.PI * 2); c.lineWidth = 1.5; c.strokeStyle = COL.shield; c.stroke(); }
    }
    // column rules, then the power column (x 8 to 206)
    c.fillStyle = 'rgba(255,255,255,0.10)'; c.fillRect(X + 210, Y + 30, 1, 86); c.fillRect(X + 340, Y + 30, 1, 86);
    const spare = routed < n;
    let donor = null;
    if (!spare) {
      const sys = L.cursor && SYS.includes(row) ? row : null;
      donor = ui.powerDonor ? ui.powerDonor(s, sys) : powerDonorF(s, sys);
      if (donor === 'spare') donor = null;
    }
    const want = h && Array.isArray(h.power) ? h.power : null;
    const ga = c.globalAlpha;
    for (let i = 0; i < 4; i++) {
      const sys = SYS[i], ry = Y + 26 + i * 23, yc = ry + 11;
      if (L.cursor && row === sys) cursorBox(c, X + 4, ry, 202, 22);
      if (rOff) c.globalAlpha = ga * 0.4;
      if (hints && L.keys) kit.chip(L.keys[i], X + 8, yc, NO);
      kit.text(SYS_LABEL[i], X + 32, yc + 0.5, 14, '#ffffff', 'left', 700);
      const v = p[sys] || 0;
      for (let j = 0; j < 4; j++) {
        const px = X + 122 + j * 18;
        c.beginPath(); c.roundRect(px, yc - 6, 15, 12, 3);
        c.fillStyle = j < v ? COL.eng : COL.pipOff; c.fill();
        if (j < v && i === 3 && j >= 2) kit.icon('eng', px + 7.5, yc, 9, COL.ink, LW2);
      }
      if (i === 3 && s.radarBonus > 0) {
        c.beginPath(); c.roundRect(X + 104, yc - 6, 15, 12, 3);
        c.fillStyle = 'rgba(90,200,255,0.6)'; c.fill(); c.setLineDash(DASH); c.lineWidth = 1.2; c.strokeStyle = COL.shield; c.stroke(); c.setLineDash(NODASH);
      }
      if (want) for (let k = 0; k < want.length; k++) {
        if (!want[k] || want[k][0] !== sys || !(want[k][1] > 0)) continue;
        const px = X + 122 + (Math.min(4, want[k][1]) - 1) * 18;
        c.beginPath(); c.roundRect(px - 1.5, yc - 7.5, 18, 15, 4); c.lineWidth = 1.5; c.strokeStyle = COL.objective; c.stroke();
        c.beginPath(); c.moveTo(px + 3.5, ry - 1); c.lineTo(px + 11.5, ry - 1); c.lineTo(px + 7.5, ry + 3); c.closePath(); c.fillStyle = COL.objective; c.fill();
      }
      if (donor === sys) kit.icon('down', X + 200, yc, 10, COL.warn);
      c.globalAlpha = ga;
    }
    // the pip on its way from the donor row to the receiving row (0.2 s)
    const mv = this.move, age = t - mv.t;
    if (age >= 0 && age < 0.2 && mv.from >= 0) {
      const f = age / 0.2, y0 = Y + 37 + mv.from * 23, y1 = Y + 37 + mv.to * 23;
      const px = X + 122 + Math.max(0, p[SYS[mv.to]] - 1) * 18;
      c.beginPath(); c.roundRect(px, y0 + (y1 - y0) * f - 6, 15, 12, 3); c.fillStyle = '#fff3b0'; c.fill();
    }
    // focus and cell column (x 214 to 336)
    const fx = X + 214;
    kit.text('FOCUS', fx, Y + 36.5, 12, '#9fdcff', 'left', 700);
    if (hints) { let r = X + 336; for (let i = L.focus.length - 1; i >= 0; i--) r -= kit.chip(L.focus[i], r, Y + 36, R) + 4; }
    this._focus(kit, s, h, fx, Y + 48, t, rOff);
    // cell row
    const cells = cs.cells || 0, cy = Y + 86;
    if (L.cellRow && row === 'cell') cursorBox(c, fx - 4, Y + 75, 126, 22);
    kit.icon('battery', fx + 8, cy, 16, COL.cell);
    kit.text('CELL', fx + 20, cy + 0.5, 14, '#ffffff', 'left', 700);
    kit.text(xn(cells), Math.max(fx + 58, fx + 24 + kit.measure('CELL', 14, 700)), cy + 0.5, 14, cells > 0 ? COL.cell : COL.offline, 'left', 700);
    if (hints) {
      const dxC = shakeX(t, this.sh.cell);
      if (L.cellRow) {
        if (row === 'cell') {
          const a = 0.6 + 0.4 * Math.abs(Math.sin(t * 4));
          const cw = kit.chip('►', X + 336 + dxC, cy, a > 0.8 ? R : RDIM);
          kit.text('burn', X + 336 - cw - 5, cy + 0.5, 12, COL.label, 'right', 600);
        }
      } else kit.holdChip(L.cell, X + 336 + dxC, cy, (ui.hold && ui.hold.cell) || 0, CELL_RING);
    }
    // noise (stealth only)
    if (h && h.noise && Number.isFinite(h.noise.now) && Number.isFinite(h.noise.max)) {
      const q = h.noise.now <= h.noise.max, ny = Y + 108;
      kit.icon('ear', fx + 7, ny, 14, q ? COL.good : '#ff5a4a');
      kit.text(q ? 'QUIET' : 'LOUD', fx + 18, ny + 0.5, 14, q ? COL.good : '#ff5a4a', 'left', 700);
      kit.icon(q ? 'tick' : 'speaker', fx + 18 + kit.measure(q ? 'QUIET' : 'LOUD', 14, 700) + 10, ny, 12, q ? COL.good : '#ff5a4a');
      kit.text(noiseStr(h.noise.now, h.noise.max), X + 336, ny + 0.5, 14, '#ffffff', 'right', 700);
    }
    // repair and gadget column (x 344 to 492)
    this._repair(kit, s, ui, L, X, Y, cs, dedicated, row, hints, t);
    const df = s.tech && s.tech.defense;
    if (!df) return;
    const gd = s.gadget || NOPOOL, gy = Y + 86;
    const dxG = shakeX(t, this.sh.gadget);
    if (dxG) { c.save(); c.translate(dxG, 0); }
    this._flash(kit, X + 340, Y + 75, 156, 42, fade(t, this.fl.gadget, 0.45));
    kit.techIcon(df.id, X + 353, gy, 18);
    let cr = X + 492;
    if (hints) cr -= kit.chip(L.gadget, X + 492, gy, gd.charge >= gd.cooldown && !(rOff && df.id !== 'nanostitch') ? R : RDIM) + 5;
    const gn = gadgetOf(df.id), gs = nameSize(kit, gn, cr - (X + 366));
    kit.text(kit.fit(gn, cr - (X + 366), gs, 700), X + 366, gy + 0.5, gs, '#ffffff', 'left', 700);
    if (rOff && df.id !== 'nanostitch') kit.wordBar(X + 344, Y + 99, 148, 14, gd.charge / (gd.cooldown || 1), '#4d5370', 'OFFLINE', undefined, '#ff7a66');
    else if (gd.activeT > 0) kit.wordBar(X + 344, Y + 99, 148, 14, gd.activeT / (gd.activeMax || 1), '#ffffff', activeS(gd.activeT));
    else if (gd.charge >= gd.cooldown) { kit.wordBar(X + 344, Y + 99, 148, 14, 1, COL.eng, 'READY'); shine(c, X + 344, Y + 99, 148, 14, t, 2); }
    else {
      const rate = ui.gadgetRate ? ui.gadgetRate(s) : 0.5 + 0.25 * (p.shields || 0);
      kit.wordBar(X + 344, Y + 99, 148, 14, gd.charge / (gd.cooldown || 1), '#a88f3c', secs((gd.cooldown - gd.charge) / Math.max(0.05, rate)));
    }
    if (dxG) c.restore();
  }
  // Three-segment switch AFT 32u · EVEN 46u · FORE 44u at (x, y, 122, 24).
  _focus(kit, s, h, x, y, t, rOff) {
    const c = kit.ctx, f = s.focus || 'even', ga = c.globalAlpha;
    const pulse = fade(t, this.focusT, 0.35);
    if (rOff) c.globalAlpha = ga * 0.5;
    for (let i = 0; i < 3; i++) {
      const sx = x + SEG_X[i], sw = SEG_W[i], on = SEG[i] === f;
      c.beginPath(); c.roundRect(sx + 1, y, sw - 2, 24, 5);
      if (on) {
        c.fillStyle = COL.shield; c.fill();
        if (pulse > 0) { c.globalAlpha = ga * pulse * 0.6; c.fillStyle = '#ffffff'; c.fill(); c.globalAlpha = rOff ? ga * 0.5 : ga; }
        c.beginPath(); c.moveTo(sx + sw / 2 - 4, y + 0.5); c.lineTo(sx + sw / 2 + 4, y + 0.5); c.lineTo(sx + sw / 2, y - 3.5); c.closePath(); c.fill();
      } else { c.lineWidth = 1.5; c.strokeStyle = '#7f8bb0'; c.stroke(); }
      kit.text(SEG_LABEL[i], sx + sw / 2, y + 12.5, 14, on ? COL.ink : '#7f8bb0', 'center', 700);
    }
    // chevrons while charge is still moving between the arcs
    const target = FOCUS_SHARE[f] ?? 0.5, share = s.foreShare ?? target;
    if (Math.abs(share - target) > 0.02) {
      const dir = target > share ? 1 : -1;
      c.fillStyle = '#ffffff';
      for (let i = 0; i < 3; i++) {
        let u = ((t * 1.6 + i / 3) % 1);
        if (dir < 0) u = 1 - u;
        const cx = x + 6 + u * 110, a = Math.sin(u * Math.PI);
        c.globalAlpha = ga * 0.75 * a;
        c.beginPath(); c.moveTo(cx - 2.5 * dir, y + 20); c.lineTo(cx + 2.5 * dir, y + 22.5); c.lineTo(cx - 2.5 * dir, y + 25); c.closePath(); c.fill();
      }
    }
    c.globalAlpha = ga;
    // the mission's wanted focus: a yellow caret under the segment
    let wf = h && h.focus;
    if (wf === 'sun') wf = Math.abs(angDiff(Math.atan2(-s.y, -s.x), s.a || 0)) <= Math.PI / 2 ? 'fore' : 'aft';
    const wi = SEG.indexOf(wf);
    if (wi >= 0) {
      const cx = x + SEG_X[wi] + SEG_W[wi] / 2;
      c.beginPath(); c.moveTo(cx - 5, y + 29.5); c.lineTo(cx + 5, y + 29.5); c.lineTo(cx, y + 25); c.closePath();
      c.fillStyle = COL.objective; c.fill();
    }
  }
  _repair(kit, s, ui, L, X, Y, cs, dedicated, row, hints, t) {
    const c = kit.ctx, burning = s.burnT > 0, yc = Y + 36;
    if (L.cursor && L.pick && row === 'repair') cursorBox(c, X + 340, Y + 25, 156, 47);
    // REPAIR (PUT OUT FIRE while burning), its hold chip, and NO SNACKS when the rations ran out. Where the
    // three do not fit side by side, the snacks notice takes turns with the label (1.5 s each).
    let label = burning ? 'PUT OUT FIRE' : 'REPAIR', ls = 14;
    const chipW = hints ? kit.chipWidth(L.repair) : 0, starved = cs !== NO && (cs.rations || 0) <= 0;
    if (kit.measure(label, 14, 700) + 6 + chipW > 148) ls = 12;
    const baseW = kit.measure(label, ls, 700), room = 148 - baseW - 6 - chipW - 6;
    let lcol = burning ? STATUS_COLOR.burn : '#ffffff';
    if (starved && room < kit.measure('NO SNACKS', 12, 700) && (t % 3) >= 1.5) { label = 'NO SNACKS'; ls = 12; lcol = COL.warn; }
    kit.text(label, X + 344, yc + 0.5, ls, lcol, 'left', 700);
    const fixing = s.ctl && s.ctl.repair;
    if (hints) kit.holdChip(L.repair, X + 344 + Math.max(baseW, kit.measure(label, ls, 700)) + 6, yc, fixing ? (t * 0.9) % 1 : 0, NO);
    if (starved && room >= kit.measure('NO SNACKS', 12, 700)) kit.text('NO SNACKS', X + 492, yc + 0.5, 12, COL.warn, 'right', 700);
    // repair strip: wand, hull, helm, engine, reactor, guns, heavy (heavy only when fitted)
    const pick = dedicated && s.eng ? s.eng.pick || 'auto' : 'auto', sy = Y + 59;
    for (let i = 0; i < 7; i++) {
      const id = REPAIR_SLOTS[i], cx = X + 353 + i * 21;
      if (id === 'heavy' && !(s.tech && s.tech.heavy)) continue;
      let f = 1, offl = false;
      if (id === 'hull') f = clamp01((s.hp || 0) / (s.maxHp || 1));
      else if (id !== 'auto') { const st = stationOf(s, id); if (!st) continue; f = integOf(st); offl = !!st.offline; }
      const busy = !!fixing && fixing === id;
      c.beginPath(); c.arc(cx, sy, 9, 0, Math.PI * 2);
      c.fillStyle = busy ? (blink(t, 2) ? 'rgba(141,255,168,0.45)' : 'rgba(141,255,168,0.2)') : 'rgba(255,255,255,0.07)'; c.fill();
      if (id !== 'auto') {
        c.beginPath(); c.arc(cx, sy, 9, 0, Math.PI * 2); c.lineWidth = 2; c.strokeStyle = 'rgba(255,255,255,0.12)'; c.stroke();
        if (f > 0.005) {
          c.beginPath(); c.arc(cx, sy, 9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f);
          c.strokeStyle = offl ? '#ff5a4a' : hullColor(f, t); c.stroke();
        }
      }
      let col = id === 'auto' ? (!dedicated || pick === 'auto' ? COL.eng : COL.dim) : '#dfe6ff';
      if (offl) col = blink(t, 2) ? '#ff5a4a' : '#9a3a34';
      kit.icon(REPAIR_ICON[id], cx, sy, 11, col);
      if (offl) kit.icon('cross', cx, sy, 12, '#ff5a4a');
      if (busy) kit.icon('eng', cx + 7, sy - 7, 8, COL.good);
      if (L.pick && dedicated && pick === id) { c.beginPath(); c.roundRect(cx - 10.5, sy - 10.5, 21, 21, 5); c.lineWidth = 1.5; c.strokeStyle = '#ffffff'; c.stroke(); }
    }
  }

  // ---- tabs (70 3.3): a station alert, else the mission's advice for that station
  _tab(kit, s, ui, role, P, t) {
    const alert = alertFor(s, role, ui.three);
    const a = !alert && ui.hint && ui.hint.advice ? ui.hint.advice[role] : null, adv = typeof a === 'string' && a ? a : null;
    if (!alert && !adv) return;
    const c = kit.ctx, str = kit.fit(alert || adv, P.w - 16 - 40, 14, 700);
    const tw = kit.measure(str, 14, 700) + 20 + 18, x = P.x + 8, y = P.y - 24;
    const on = !alert || blink(t, 2);
    c.beginPath(); c.roundRect(x, y, tw, 24, R_TAB);
    c.fillStyle = alert ? (on ? '#c23a2e' : '#8a2a22') : ROLE_COLOR[role]; c.fill();
    c.lineWidth = 1.5; c.strokeStyle = 'rgba(5,8,22,0.5)'; c.stroke();
    const col = alert ? '#ffffff' : COL.ink;
    kit.icon(alert ? 'cross' : 'arrow', x + 16, y + 12, alert ? 11 : 10, col);
    kit.text(str, x + 28, y + 12.5, 14, col, 'left', 700);
  }

  // ---- rail (70 3.3): SWAP STATIONS / ADD A PLAYER with one chip per device type; PAUSE on the right
  _rail(kit, ui, rc, devs, t) {
    const c = kit.ctx, R0 = rc.rail, cy = R0.y + 12;
    c.fillStyle = 'rgba(6,9,24,0.92)'; c.fillRect(R0.x, R0.y, R0.w, R0.h);
    c.fillStyle = 'rgba(120,150,255,0.28)'; c.fillRect(R0.x, R0.y, R0.w, 1);
    let pad = false, k1 = false, k2 = false, n = 0;
    for (let i = 0; i < devs.length; i++) {
      const d = devs[i];
      if (!d) continue;
      n++;
      if (d === 'kb1') k1 = true; else if (d === 'kb2') k2 = true; else pad = true;
    }
    if (!n) pad = true;
    const hot = this.hot, hs = hot.swap, hp = hot.pause;
    hs.w = 0;
    // centre item
    const toast = ui.toast;
    if (toast && toast.text) {
      const cw = toast.chip ? kit.chipWidth(toast.chip, GLYPH) + 8 : 0, pw = toast.post ? kit.measure(toast.post, 14, 700) : 0;
      let x = rc.cx - (kit.measure(toast.text, 14, 700) + cw + pw) / 2;
      kit.text(toast.text, x, cy + 0.5, 14, '#ffffff', 'left', 700);
      x += kit.measure(toast.text, 14, 700) + 8;
      if (toast.chip) x += kit.chip(toast.chip, x, cy, GLYPH) + 8;
      if (toast.post) kit.text(toast.post, x, cy + 0.5, 14, '#ffffff', 'left', 700);
    } else {
      const word = n > 1 ? 'SWAP STATIONS' : 'ADD A PLAYER';
      let cw = 0;
      if (pad) cw += kit.chipWidth(SWAP_CHIP.pad, GLYPH) + 5;
      if (k1) cw += kit.chipWidth(SWAP_CHIP.kb1) + 5;
      if (k2) cw += kit.chipWidth(SWAP_CHIP.kb2) + 5;
      const tw = 16 + 6 + kit.measure(word, 14, 700) + 8 + cw - 5;
      const nudge = n > 1 && ui.reminders && t - this.nudgeT < 20, sc = nudge ? 1 + 0.03 * (1 - Math.cos(t * Math.PI * 2)) : 1;
      hs.x = rc.cx - tw / 2 - 10; hs.y = cy - 11; hs.w = tw + 20; hs.h = 22;
      c.save(); c.translate(rc.cx, cy); c.scale(sc, sc);
      let x = -tw / 2;
      c.beginPath(); c.roundRect(x - 10, -11, tw + 20, 22, 11);
      c.fillStyle = nudge ? 'rgba(255,226,122,0.16)' : 'rgba(255,211,77,0.07)'; c.fill();
      c.lineWidth = 1.5; c.strokeStyle = nudge ? '#ffe27a' : 'rgba(255,211,77,0.35)'; c.stroke();
      kit.icon('swap', x + 8, 0, 16, COL.eng);
      x += 22;
      kit.text(word, x, 0.5, 14, COL.eng, 'left', 700);
      x += kit.measure(word, 14, 700) + 8;
      if (pad) x += kit.chip(SWAP_CHIP.pad, x, 0, GLYPH) + 5;
      if (k1) x += kit.chip(SWAP_CHIP.kb1, x, 0, NO) + 5;
      if (k2) kit.chip(SWAP_CHIP.kb2, x, 0, NO);
      c.restore();
    }
    // PAUSE, right (Esc stands for both keyboards)
    const right = R0.x + R0.w - 12;
    let x = right;
    if (k1 || k2) x -= kit.chip(PAUSE_CHIP.kb1, x, cy, R) + 4;
    if (pad) x -= kit.chip(PAUSE_CHIP.pad, x, cy, R) + 4;
    kit.text('PAUSE', x - 2, cy + 0.5, 12, COL.dim, 'right', 700);
    const pw = kit.measure('PAUSE', 12, 700);
    hp.x = x - 4 - pw; hp.y = R0.y; hp.w = right - hp.x; hp.h = R0.h;
  }

  // Trigger safety pill over the WEAPONS panel while a fire or heavy input is held (70 3.8).
  _safetyPill(kit, P, D) {
    const c = kit.ctx, str = 'HOLD FIRE! Keep holding to shoot anyway.';
    const tw = kit.measure(str, 14, 700) + 40, x = P.x + P.w / 2 - tw / 2, y = D - 58;
    c.beginPath(); c.roundRect(x, y, tw, 28, 14);
    c.fillStyle = 'rgba(8,12,30,0.94)'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = '#ff5a4a'; c.stroke();
    kit.icon('warn', x + 16, y + 14, 13, '#ff9a7a');
    kit.text(str, x + 28, y + 14.5, 14, '#ff9a7a', 'left', 700);
  }

  _flash(kit, x, y, w, h, a) {
    if (a <= 0) return;
    const c = kit.ctx, ga = c.globalAlpha;
    c.globalAlpha = ga * a * 0.35; c.fillStyle = '#ffffff';
    c.beginPath(); c.roundRect(x, y, w, h, 5); c.fill(); c.globalAlpha = ga;
  }

  // Notices a pip moving from one row to another, for the 0.2 s slide.
  _trackPower(s, t, ui) {
    const P = this.pow, p = s.power;
    if (P[0] >= 0) {
      let up = -1, down = -1;
      for (let i = 0; i < 4; i++) { const d = p[SYS[i]] - P[i]; if (d > 0) up = i; else if (d < 0) down = i; }
      if (up >= 0 && down >= 0) { this.move.from = down; this.move.to = up; this.move.t = t; }
    }
    for (let i = 0; i < 4; i++) P[i] = p[SYS[i]];
  }
}

const fn = (v) => (typeof v === 'function' ? v : null);
const DEF_SET = panelChips('pad', 'captain');
const DEF_OWNER = { helm: 0, weapons: 0, eng: 0 };
const DEF_DEVS = ['pad'];
const FLASH = { flash: true };
const FILL = { fill: true };
const LW2 = { lw: 2.2 };
const RED_RING = { align: 'right', ring: '#ff5a4a' };
const CELL_RING = { align: 'right', ring: '#9ff3ff' };
const R_TOP = [7, 7, 0, 0], R_TAB = [7, 7, 0, 0];
const SEG = ['aft', 'even', 'fore'], SEG_LABEL = ['AFT', 'EVEN', 'FORE'], SEG_X = [0, 32, 78], SEG_W = [32, 46, 44];
const NOISE = new Map();
const noiseStr = (a, b) => { const k = a * 100 + b; let s = NOISE.get(k); if (!s) { s = `${a}/${b}`; NOISE.set(k, s); } return s; };
const normPart = (p) => (p === 'weapon' || p === 'guns' || p === 'heavy' ? 'weapons' : p || null);
function partOff(L, part) {
  if (part === 'weapons') return isOff(L, 'guns') && (!stationOf(L, 'heavy') || isOff(L, 'heavy'));
  return isOff(L, part);
}
function brackets(c, x, y, r, col) {
  const a = 4;
  c.beginPath();
  c.moveTo(x - r, y - r + a); c.lineTo(x - r, y - r); c.lineTo(x - r + a, y - r);
  c.moveTo(x + r - a, y - r); c.lineTo(x + r, y - r); c.lineTo(x + r, y - r + a);
  c.moveTo(x + r, y + r - a); c.lineTo(x + r, y + r); c.lineTo(x + r - a, y + r);
  c.moveTo(x - r + a, y + r); c.lineTo(x - r, y + r); c.lineTo(x - r, y + r - a);
  c.lineWidth = 1.8; c.strokeStyle = col; c.stroke();
}
// A calm highlight that sweeps across a READY bar every 3.5 s (phase staggers the bars).
function shine(c, x, y, w, h, t, phase) {
  const u = ((t + phase * 1.1) % 3.5) / 0.7;
  if (u >= 1) return;
  const bx = x - 24 + (w + 24) * u, ga = c.globalAlpha;
  c.save(); c.beginPath(); c.roundRect(x, y, w, h, Math.min(h / 2, 6)); c.clip();
  c.globalAlpha = ga * 0.32; c.fillStyle = '#ffffff';
  c.beginPath(); c.moveTo(bx + 8, y); c.lineTo(bx + 20, y); c.lineTo(bx + 12, y + h); c.lineTo(bx, y + h); c.closePath(); c.fill();
  c.restore();
}
function cursorBox(c, x, y, w, h) {
  c.beginPath(); c.roundRect(x, y, w, h, 5);
  c.fillStyle = 'rgba(255,211,77,0.2)'; c.fill();
  c.lineWidth = 1.5; c.strokeStyle = COL.eng; c.stroke();
}
// Station alerts per panel, in priority order (70 3.7, 3.8, 3.12).
function alertFor(s, role, three) {
  if (!s || s.alive === false) return null;
  if (role === 'helm') {
    if (isOff(s, 'helm')) return "HELM OFFLINE: can't steer!";
    if (isOff(s, 'engine')) return 'ENGINE OFFLINE: no thrust!';
    if (s.stunT > 0) return 'STUNNED!';
    if (s.bubT > 0 && (s.bubStage > 0 || s.bubN > 0)) return s.bubStage >= 3 ? 'TRAPPED!' : 'BUBBLED!';
    return null;
  }
  if (role === 'weapons') {
    if (isOff(s, 'guns')) return 'MAIN GUN OFFLINE!';
    if (s.tech && s.tech.heavy && isOff(s, 'heavy')) return 'HEAVY OFFLINE!';
    if (s.stunT > 0) return 'STUNNED!';
    if (s.jamT > 0) return three ? 'JAMMED: shoot at the middle!' : 'JAMMED: aim by eye!';
    return null;
  }
  if (isOff(s, 'reactor')) return 'REACTOR OFFLINE: power is locked!';
  return null;
}
