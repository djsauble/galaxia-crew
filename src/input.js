// Input (70 §1, 90 5.1 to 5.3): the device layer (gamepads with the standard mapping, kb1 = WASD + mouse, kb2 = the
// arrow keys), hold timers, the release guard, the global keys (Esc, P, Tab), menu verbs per device, and the crew
// control struct. Everything a button does comes from BINDINGS (src/bindings.js): crewControls walks the binding
// table of each seat's device and combination, so the chips on screen can never drift from what the buttons do.
// DOM-free at import time (90 1.1 rule 6): window and navigator are touched only inside Input's methods, so the Node
// tests import crewControls and drive it with fake devices.
//
// EXPORTS
//   Device(id, type, name, names?)   one device. lx ly rx ry (sticks, WASD or arrows as a stick), lt rt (analog
//                    triggers), and per input name (pad buttons, KeyboardEvent.code, Mouse0 / Mouse2): b held, p pressed
//                    this frame, hf seconds held, hp seconds held last frame. flick { up down left right }: the flight
//                    cursor's presses with auto-repeat; menu { up down left right ok back alt alt2 prev next start crew
//                    okHeld backHeld }: this device's menu verbs (70 1.5, MENU in bindings.js), global keys excluded;
//                    touched: any input this frame (idle-controller toasts). _commit(next, dir, dt, mdir) is the poll
//                    step (tests drive it); guard() arms the release guard.
//   Input(target)    poll(dt) once per frame; devices (Map id -> Device: kb1, kb2, pad0..); kb1, kb2; mouse { x, y,
//                    down, right, moved (0: never), over (inside the window) }; global { esc, p, tab } (edges); kb2Active (main sets it: kb1 borrows the arrows,
//                    Enter, Backspace and M while it is false, 70 1.2; kb1.warpAlt: M pressed this frame); kb2Join;
//                    anyKey (audio unlock); list (the devices as an array, for per-frame loops);
//                    menu(devs) -> merged menu verbs of those devices plus the global keys (Esc back, P start, Tab
//                    crew); menuOf(d) -> d.menu; guard(); rumble(device, strength, ms); joined(players) -> devices.
//   crewControls(players, mouseAim, safety, noHelm)   -> { c, act, hold, look } (90 5.1), one reused object. players:
//                    [{ device, roles }] (roles derived from the seat model, seats.syncPlayers). mouseAim(player) -> unit
//                    vector { x, y } from the ship to the cursor (through the one camera) or null. safety: the hint's
//                    holdFire (trigger safety, 70 1.4). noHelm: the warp map is open, so every helm verb is blanked
//                    (and a gunner whose aim rides the helm's arrows keeps the last aim direction; a seat that holds
//                    helm and engineering drops its power cursor and repair pick too, the map's D-pad and stick).
//                    look: 3D mode's rates for fpview.js (all neutral in the classic view, whose tables never fill it):
//                    { turn -1..1 (right is +), turnKeys, x, y (right and up are +), keys, mouse (the pointer is the
//                    crosshair), free (steers and aims with the same keys), sight (the change-sight press), pilot, gunner
//                    (somebody with a working device holds that station) }. In 3D c.helm.sx, sy and c.weapons.ax, ay stay 0.
//   verbPressed(device, roles, verb), verbHeld(device, roles, verb)   one verb of one seat, from BINDINGS (warp map,
//                    screens that read a flight verb).
//   emptyControls(), SAFETY_HOLD, CELL_HOLD, comboOf. Chips, hint lists and key names for the screen are bindings.js's.
import { MENU, MENU_VERBS, KB1_BORROW, KEYSETS, GLOBAL_KEYS, HOLD, comboOf, devType, bindingsFor } from './bindings.js';

export { comboOf };
export const SAFETY_HOLD = HOLD.safety; // trigger safety (70 1.4)
export const CELL_HOLD = HOLD.cell; // one-button energy cell (70 1.1 rule 6)

const DIRS = ['up', 'down', 'left', 'right'];
const PAD_BTN = KEYSETS.pad.filter((k) => k !== 'lstick' && k !== 'rstick');
const BORROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Backspace', 'KeyM'];
const BORROWED = new Set(BORROW_KEYS);
const KB1_NAMES = [...KEYSETS.kb1.filter((k) => k !== 'MouseMove'), ...BORROW_KEYS];
const KB2_NAMES = KEYSETS.kb2.slice();
const PREVENT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Slash', 'Quote', 'Backspace', 'Backslash', 'Enter']);
const DEAD = 0.18, STICK_DIR = 0.55, TRIG = 0.3;
const REPEAT0 = 0.38, REPEAT = 0.13; // auto-repeat: first repeat, then every

function dz(v) {
  const a = Math.abs(v);
  return a < DEAD ? 0 : (Math.sign(v) * (a - DEAD)) / (1 - DEAD);
}
const NODIR = Object.freeze({ up: false, down: false, left: false, right: false });

// ---------------------------------------------------------------- one device

export class Device {
  constructor(id, type, name, names = null) {
    this.id = id; this.type = type; this.name = name;
    this.names = names || (type === 'kb1' ? KB1_NAMES : type === 'kb2' ? KB2_NAMES : PAD_BTN);
    this.lx = 0; this.ly = 0; this.rx = 0; this.ry = 0; this.lt = 0; this.rt = 0;
    this.b = {}; this.p = {}; this.hf = {}; this.hp = {};
    for (const k of this.names) { this.b[k] = false; this.p[k] = false; this.hf[k] = 0; this.hp[k] = 0; }
    this.flick = { up: false, down: false, left: false, right: false };
    this._fT = { up: 0, down: 0, left: 0, right: 0 }; this._fOn = { up: false, down: false, left: false, right: false };
    this._mT = { up: 0, down: 0, left: 0, right: 0 }; this._mOn = { up: false, down: false, left: false, right: false };
    this.guarded = new Set(); // release guard: ignored until seen released once
    this.dirGuard = new Set(); // the same for the four directions (menu flicks, the engineer's cursor)
    this.menu = { up: false, down: false, left: false, right: false, ok: false, back: false, alt: false, alt2: false,
      prev: false, next: false, start: false, crew: false, okHeld: 0, backHeld: 0 };
    this.connected = true; this.touched = false; this.solo = true;
  }

  // next: input name -> held this frame. dir: the four flight directions held (stick or keys), for the cursor's
  // auto-repeat. mdir: the menu's four directions (defaults to dir).
  _commit(next, dir = NODIR, dt = 0, mdir = dir) {
    let touched = false;
    for (const k of this.names) {
      let on = !!next[k];
      if (this.guarded.has(k)) { if (!on) this.guarded.delete(k); on = false; }
      this.p[k] = on && !this.b[k];
      if (this.p[k]) touched = true;
      this.b[k] = on;
      this.hp[k] = this.hf[k];
      this.hf[k] = on ? this.hf[k] + dt : 0;
    }
    for (const k of DIRS) {
      const g = this.dirGuard.has(k), f = !!dir[k], m = !!mdir[k];
      if (g && !f && !m) this.dirGuard.delete(k);
      this.flick[k] = repeat(this._fT, this._fOn, k, g ? false : f, dt);
      this.menu[k] = repeat(this._mT, this._mOn, k, g ? false : m, dt);
      if (this.flick[k] || this.menu[k]) touched = true;
    }
    this.touched = touched;
  }

  // Menu verbs from the MENU table (bindings.js); kb1 borrows kb2's menu keys while no arrow-keys player has joined.
  _menuVerbs(t) {
    const M = MENU[t], mm = this.menu, borrow = t === 'kb1' && this.solo ? KB1_BORROW.menu : null;
    for (const v of MENU_VERBS) {
      if (v === 'up' || v === 'down' || v === 'left' || v === 'right') continue;
      let on = anyPressed(this, M[v]);
      if (!on && borrow && borrow[v]) on = anyPressed(this, borrow[v]);
      mm[v] = on;
    }
    mm.okHeld = maxHeld(this, M.ok, borrow && borrow.ok);
    mm.backHeld = maxHeld(this, M.back, borrow && borrow.back);
  }

  guard() {
    for (const k of this.names) if (this.b[k]) this.guarded.add(k);
    for (const k of DIRS) {
      if (this._fOn[k] || this._mOn[k]) this.dirGuard.add(k);
      this.flick[k] = false; this.menu[k] = false; this._fOn[k] = false; this._mOn[k] = false;
    }
    this.menu.ok = this.menu.back = this.menu.alt = this.menu.alt2 = this.menu.prev = this.menu.next = false;
    this.menu.start = this.menu.crew = false;
  }
}

// A direction with auto-repeat: true on the first frame it is held, then after 0.38 s, then every 0.13 s.
function repeat(T, On, k, held, dt) {
  let out = false;
  if (held) {
    if (!On[k]) { out = true; T[k] = REPEAT0; } else { T[k] -= dt; if (T[k] <= 0) { out = true; T[k] = REPEAT; } }
  }
  On[k] = held;
  return out;
}

const held = (d, k) => !!(d.b && d.b[k]);
const pressed = (d, k) => !!(d.p && d.p[k]);
const heldFor = (d, k) => (d.hf && d.hf[k]) || 0;
// true on the frame a hold first reaches secs
const crossed = (d, k, secs) => heldFor(d, k) >= secs && ((d.hp && d.hp[k]) || 0) < secs;
function anyPressed(d, ins) { for (let i = 0; i < ins.length; i++) if (pressed(d, ins[i])) return true; return false; }
function anyHeld(d, ins) { for (let i = 0; i < ins.length; i++) if (held(d, ins[i])) return true; return false; }
function maxHeld(d, a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, heldFor(d, a[i]));
  if (b) for (let i = 0; i < b.length; i++) m = Math.max(m, heldFor(d, b[i]));
  return m;
}

// ---------------------------------------------------------------- the browser's devices

export class Input {
  constructor(target) {
    this.devices = new Map();
    this.keys = new Set();
    this.keyHits = new Set();
    this.mouse = { x: 0, y: 0, down: false, right: false, moved: 0, over: true };
    this.kb2Active = false; // main.js sets it once the arrow-keys player has joined
    this.anyKey = false;
    this.kb2Join = false;
    this.global = { esc: false, p: false, tab: false }; // owned by no device (70 1.2)
    this._gHeld = { Escape: false, KeyP: false, Tab: false };
    this._next = {}; this._dir = { up: false, down: false, left: false, right: false }; this._mdir = { up: false, down: false, left: false, right: false };
    this._kk = (c) => this._k(c); // made once: poll allocates no closures
    this._ax = (neg, pos) => (this._k(pos) ? 1 : 0) - (this._k(neg) ? 1 : 0);
    this.kb1 = new Device('kb1', 'kb1', 'Keyboard (WASD + mouse)');
    this.kb2 = new Device('kb2', 'kb2', 'Keyboard (arrow keys)');
    this.devices.set('kb1', this.kb1);
    this.devices.set('kb2', this.kb2);
    this.list = [this.kb1, this.kb2]; // the same devices as an array (per-frame loops allocate no iterator)
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', (e) => {
      if (PREVENT.has(e.code)) e.preventDefault();
      if (!e.repeat) this.keyHits.add(e.code);
      this.keys.add(e.code);
      this.anyKey = true;
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.down = this.mouse.right = this.mouse.over = false; });
    const tg = target || window;
    tg.addEventListener('mousemove', (e) => { this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.moved = performance.now(); this.mouse.over = true; });
    tg.addEventListener('mouseleave', () => { this.mouse.over = false; });
    tg.addEventListener('mousedown', (e) => {
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;   // a click lands where it is (rail hits), moved or not
      if (e.button === 0) { this.mouse.down = true; this.keyHits.add('Mouse0'); }
      if (e.button === 2) { this.mouse.right = true; this.keyHits.add('Mouse2'); }
      this.anyKey = true;
    });
    tg.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.down = false; if (e.button === 2) this.mouse.right = false; });
  }

  // a key is down now, or was tapped since the last poll (a quick tap still counts once)
  _k(c) {
    const m = this.mouse, H = this.keyHits;
    if (c === 'Mouse0') return m.down || H.has(c);
    if (c === 'Mouse2') return m.right || H.has(c);
    return this.keys.has(c) || H.has(c);
  }

  poll(dt) {
    const H = this.keyHits, next = this._next, dir = this._dir, mdir = this._mdir;
    const k = this._kk, axis = this._ax;
    const solo = !this.kb2Active;
    this.kb2Join = H.has('ShiftRight');
    for (const g of GLOBAL_KEYS) {
      const on = this.keys.has(g) || H.has(g);
      const hit = on && !this._gHeld[g];
      this._gHeld[g] = on;
      if (g === 'Escape') this.global.esc = hit; else if (g === 'KeyP') this.global.p = hit; else this.global.tab = hit;
    }

    // ---- keyboard 1: WASD + mouse. Borrows the arrows, Enter, Backspace (menus) and M (warp map) until kb2 joins.
    const d1 = this.kb1;
    d1.solo = solo;
    d1.lx = axis('KeyA', 'KeyD'); d1.ly = axis('KeyW', 'KeyS');
    let n = Math.hypot(d1.lx, d1.ly); if (n > 1) { d1.lx /= n; d1.ly /= n; }
    for (const c of d1.names) next[c] = BORROWED.has(c) ? solo && k(c) : k(c);
    dir.up = k('KeyW'); dir.down = k('KeyS'); dir.left = k('KeyA'); dir.right = k('KeyD');
    mdir.up = dir.up || (solo && k('ArrowUp')); mdir.down = dir.down || (solo && k('ArrowDown'));
    mdir.left = dir.left || (solo && k('ArrowLeft')); mdir.right = dir.right || (solo && k('ArrowRight'));
    d1._commit(next, dir, dt, mdir);
    d1._menuVerbs('kb1');
    d1.warpAlt = solo && d1.p.KeyM; // M: a second warp-map key while kb2 is out (70 1.2)

    // ---- keyboard 2: the arrow-keys cluster
    const d2 = this.kb2;
    d2.solo = false;
    d2.lx = axis('ArrowLeft', 'ArrowRight'); d2.ly = axis('ArrowUp', 'ArrowDown');
    n = Math.hypot(d2.lx, d2.ly); if (n > 1) { d2.lx /= n; d2.ly /= n; }
    for (const c of d2.names) next[c] = k(c);
    dir.up = k('ArrowUp'); dir.down = k('ArrowDown'); dir.left = k('ArrowLeft'); dir.right = k('ArrowRight');
    d2._commit(next, dir, dt, dir);
    d2._menuVerbs('kb2');
    if (solo && d2.touched) { // the borrowed keys belong to kb1 while kb2 is out: they do not make kb2 look busy
      let own = false;
      for (const c of d2.names) if (d2.p[c] && !BORROWED.has(c)) own = true;
      d2.touched = own;
    }

    // ---- gamepads
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const L = this.list;
    for (let i = 0; i < L.length; i++) L[i]._seen = false;
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      const id = 'pad' + gp.index;
      let d = this.devices.get(id);
      if (!d) { d = new Device(id, 'pad', 'Controller ' + (gp.index + 1)); d.index = gp.index; this.devices.set(id, d); L.push(d); }
      d._seen = true; d.connected = true;
      const ax = gp.axes, bt = gp.buttons;
      const B = (i) => !!(bt[i] && (bt[i].pressed || bt[i].value > 0.5));
      const V = (i) => (bt[i] ? bt[i].value : 0);
      d.lx = dz(ax[0] || 0); d.ly = dz(ax[1] || 0); d.rx = dz(ax[2] || 0); d.ry = dz(ax[3] || 0);
      d.lt = V(6); d.rt = V(7);
      next.a = B(0); next.b = B(1); next.x = B(2); next.y = B(3); next.lb = B(4); next.rb = B(5);
      next.lt = d.lt > TRIG; next.rt = d.rt > TRIG; next.back = B(8); next.start = B(9); next.ls = B(10); next.rs = B(11);
      next.up = B(12); next.down = B(13); next.left = B(14); next.right = B(15);
      dir.up = d.ly < -STICK_DIR || next.up; dir.down = d.ly > STICK_DIR || next.down;
      dir.left = d.lx < -STICK_DIR || next.left; dir.right = d.lx > STICK_DIR || next.right;
      d._commit(next, dir, dt, dir);
      if (d.guarded.has('lt')) d.lt = 0;
      if (d.guarded.has('rt')) d.rt = 0;
      d._menuVerbs('pad');
      if (d.touched) this.anyKey = true;
    }
    for (let i = 0; i < L.length; i++) { const d = L[i]; if (d.type === 'pad' && !d._seen) { d.connected = false; d.touched = false; } }
    H.clear();
  }

  // Merged menu input from a set of devices (or all of them), plus the global keys: Esc is back, P is start, Tab is
  // crew (70 1.5). A fresh object per call (one or two calls a frame).
  menu(devs) {
    const m = { up: false, down: false, left: false, right: false, ok: false, back: false, alt: false, alt2: false,
      prev: false, next: false, start: false, crew: false, okHeld: 0, backHeld: 0 };
    for (const d of devs || this.devices.values()) {
      if (!d || d.connected === false) continue;
      const dm = d.menu;
      for (const kk in m) {
        if (kk === 'okHeld' || kk === 'backHeld') m[kk] = Math.max(m[kk], dm[kk] || 0);
        else m[kk] = m[kk] || !!dm[kk];
      }
    }
    m.back = m.back || this.global.esc;
    m.start = m.start || this.global.p;
    m.crew = m.crew || this.global.tab;
    return m;
  }

  // One device's menu input (swap screen, the oath hold), global keys excluded.
  menuOf(d) { return d.menu; }

  // The devices of a list of seated players (connected or not).
  joined(players, out = []) {
    out.length = 0;
    for (const p of players) if (p.device) out.push(p.device);
    return out;
  }

  // Release guard (70 1.2): after a menu, dialog or screen closes, every button that is still down is ignored
  // until it has been seen released once, so the A that closed a menu does not also hail, fire or buy.
  guard() {
    for (const d of this.devices.values()) d.guard();
    for (const g of GLOBAL_KEYS) this._gHeld[g] = this.keys.has(g); // held now: ignored until released
    this.global.esc = this.global.p = this.global.tab = false;
  }

  rumble(dev, strong, ms) {
    if (!dev || dev.type !== 'pad' || typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const gp = navigator.getGamepads()[dev.index];
    const act = gp && gp.vibrationActuator;
    if (act && act.playEffect) act.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: strong * 0.6 }).catch(() => {});
  }
}

// ---------------------------------------------------------------- the crew control struct (90 5.1, 70 1.4)

// The section 5 struct with neutral values (same shape as crew.blankControls).
export function emptyControls() {
  return {
    helm: { sx: 0, sy: 0, boost: 0, brake: 0, maneuver: false },
    weapons: { ax: 0, ay: 0, fire: false, heavy: false, sub: false },
    eng: { up: false, down: false, left: false, right: false, push: null, repair: false, smart: true,
      focusStep: 0, focusCycle: false, gadget: false, cell: false },
  };
}

const OUT = { c: emptyControls(), act: { warp: false, hail: false, pause: false, crew: false }, hold: { cell: 0, safeFire: 0, safeHeavy: 0 },
  look: { turn: 0, turnKeys: false, x: 0, y: 0, keys: false, mouse: false, free: false, sight: false, pilot: false, gunner: false } };

function resetOut() {
  const { helm, weapons, eng } = OUT.c;
  helm.sx = helm.sy = helm.boost = helm.brake = 0; helm.maneuver = false;
  weapons.ax = weapons.ay = 0; weapons.fire = weapons.heavy = weapons.sub = false;
  eng.up = eng.down = eng.left = eng.right = false; eng.push = null; eng.repair = false; eng.smart = true;
  eng.focusStep = 0; eng.focusCycle = false; eng.gadget = false; eng.cell = false;
  const a = OUT.act; a.warp = a.hail = a.pause = a.crew = false;
  const h = OUT.hold; h.cell = h.safeFire = h.safeHeavy = 0;
  const k = OUT.look; k.turn = k.x = k.y = 0; k.turnKeys = k.keys = k.mouse = k.free = k.sight = k.pilot = k.gunner = false;
}

// One axis of a stick that also does something on its other axis (3D mode: across turns, up goes, down brakes). A thumb
// pushed to the side always drifts a little up or down, so an axis has to win a share of the other one before it counts.
const CROSS = 0.3;
const alone = (v, other, from) => Math.max(0, Math.min(1, (v - CROSS * Math.abs(other) - from) / (0.9 - from)));

// An analog-or-held input as 0..1: pad triggers and 3D mode's stick axes read their travel, everything else is 0 or 1.
function analog(d, ins) {
  let v = 0;
  for (let i = 0; i < ins.length; i++) {
    const k = ins[i];
    const a = k === 'lstick.up' ? alone(-d.ly, d.lx, 0.12) : k === 'lstick.down' ? alone(d.ly, d.lx, 0.35) : k === 'rt' && d.type === 'pad' ? d.rt : k === 'lt' && d.type === 'pad' ? d.lt : held(d, k) ? 1 : 0;
    if (a > v) v = a;
  }
  return v;
}
// Trigger safety (70 1.4): with safety on, fire is withheld until the input has been down 0.6 s; the heavy press is
// issued when the heavy input reaches 0.6 s of hold instead of on the press. prog fills the HUD's hold ring.
function fire(d, ins, safety, hold) {
  let on = false, best = 0;
  for (let i = 0; i < ins.length; i++) if (held(d, ins[i])) { on = true; best = Math.max(best, heldFor(d, ins[i])); }
  if (safety && on) hold.safeFire = Math.max(hold.safeFire, Math.min(1, best / SAFETY_HOLD));
  return safety ? on && best >= SAFETY_HOLD : on;
}
function heavy(d, ins, safety, hold) {
  let press = false, best = 0;
  for (let i = 0; i < ins.length; i++) {
    const k = ins[i];
    if (!safety) { if (pressed(d, k)) press = true; continue; }
    if (crossed(d, k, SAFETY_HOLD)) press = true;
    if (held(d, k)) best = Math.max(best, heldFor(d, k));
  }
  if (safety && best > 0) hold.safeHeavy = Math.max(hold.safeHeavy, Math.min(1, best / SAFETY_HOLD));
  return press;
}
// The 0.5 s one-button hold (energy cell): true on the frame the hold is reached; fills hold.cell.
function oneButtonHold(d, ins, secs, hold) {
  let fired = false;
  for (let i = 0; i < ins.length; i++) {
    const t = heldFor(d, ins[i]);
    if (t > 0) hold.cell = Math.max(hold.cell, Math.min(1, t / secs));
    if (crossed(d, ins[i], secs)) fired = true;
  }
  return fired;
}
function has(ins, k) { for (let i = 0; i < ins.length; i++) if (ins[i] === k) return true; return false; }

// Aim (70 1.3): pad R-stick, or either stick (the one pushed further) without helm; kb1 the mouse (W A S D while held,
// without helm); kb2 the arrows. Writes c.weapons.ax / ay.
function aim(w, b, d, pl, mouseAim, noHelm) {
  const ins = b.in;
  if (d.type === 'pad') {
    const L = has(ins, 'lstick'), R = has(ins, 'rstick');
    if (L && R && Math.hypot(d.lx, d.ly) > Math.hypot(d.rx, d.ry)) { w.ax = d.lx; w.ay = d.ly; } else if (R) { w.ax = d.rx; w.ay = d.ry; } else if (L) { w.ax = d.lx; w.ay = d.ly; }
    return;
  }
  if (noHelm && b.share) return; // the warp map has the arrows: the guns keep their last direction
  if (has(ins, 'MouseMove')) {
    if (has(ins, 'KeyW') && (d.lx || d.ly)) { w.ax = d.lx; w.ay = d.ly; return; }
    const m = mouseAim ? mouseAim(pl) : null;
    if (m) { w.ax = m.x; w.ay = m.y; }
    return;
  }
  if (d.lx || d.ly) { w.ax = d.lx; w.ay = d.ly; }
}

// 3D mode: the helm's left and right, and the gunner's sight. Held keys are read from b, so the release guard holds here too.
function steer3(d, K) {
  K.pilot = true;
  if (d.type === 'pad') { K.turn = Math.sign(d.lx) * alone(Math.abs(d.lx), d.ly, 0); return; }
  const L = d.type === 'kb1' ? 'KeyA' : 'ArrowLeft', R = d.type === 'kb1' ? 'KeyD' : 'ArrowRight';
  K.turn = (held(d, R) ? 1 : 0) - (held(d, L) ? 1 : 0); K.turnKeys = true;
}
function look3(d, b, t, K) {
  const ins = b.in;
  K.gunner = true;
  if (t.free) { K.free = true; return; }
  if (d.type === 'pad') { // either stick, the one pushed further; up looks up
    const R = !has(ins, 'lstick') || Math.hypot(d.rx, d.ry) >= Math.hypot(d.lx, d.ly);
    K.x = R ? d.rx : d.lx; K.y = -(R ? d.ry : d.ly);
    return;
  }
  const kb1 = d.type === 'kb1';
  K.keys = true; K.mouse = kb1;
  if (kb1 && !has(ins, 'KeyW')) return; // W A S D fly the ship: the pointer alone moves the sight
  K.x = (held(d, kb1 ? 'KeyD' : 'ArrowRight') ? 1 : 0) - (held(d, kb1 ? 'KeyA' : 'ArrowLeft') ? 1 : 0);
  K.y = (held(d, kb1 ? 'KeyW' : 'ArrowUp') ? 1 : 0) - (held(d, kb1 ? 'KeyS' : 'ArrowDown') ? 1 : 0);
}

// players: [{ device, roles }]. Returns { c, act, hold, look } (90 5.1); the object is reused every call.
export function crewControls(players, mouseAim = () => null, safety = false, noHelm = false) {
  resetOut();
  const { c, act, hold, look } = OUT;
  const H = c.helm, W = c.weapons, E = c.eng;
  for (let pi = 0; pi < players.length; pi++) {
    const pl = players[pi], d = pl.device;
    if (!d || d.connected === false) continue;
    const t = bindingsFor(devType(d), pl.roles || []);
    if (!t) continue;
    if (t.roles.includes('eng')) E.smart = t.smart;
    const ded = t.dedicated, kb1Solo = d.type === 'kb1' && d.solo !== false;
    // the warp map is the helm's device's (70 6.6): on a seat that also flies, the D-pad and stick rows of engineering
    // (the power cursor, the repair pick) wait too, so picking a planet never moves power
    const mapDev = noHelm && t.roles.includes('helm');
    const A = t.all, fp = t.view === '3d';
    for (let i = 0; i < A.length; i++) {
      const b = A[i], ins = b.in;
      if (b.role === 'helm' && noHelm) continue;
      if (mapDev && (b.verb === 'power' || b.verb === 'pick')) continue;
      switch (b.verb) {
        case 'fly': if (fp) steer3(d, look); else { H.sx = d.lx; H.sy = d.ly; } break;
        case 'thrust': if (!b.share) H.boost = Math.max(H.boost, analog(d, ins)); break; // a shared binding is the stick past half
        case 'brake': H.brake = Math.max(H.brake, analog(d, ins)); break;
        case 'maneuver': if (anyPressed(d, ins)) H.maneuver = true; break;
        case 'warp': if (anyPressed(d, ins) || (kb1Solo && anyPressed(d, KB1_BORROW.flight.warp))) act.warp = true; break;
        case 'hail': if (anyPressed(d, ins)) act.hail = true; break;
        case 'aim': if (fp) look3(d, b, t, look); else aim(W, b, d, pl, mouseAim, noHelm); break;
        case 'fire': if (fire(d, ins, safety, hold)) W.fire = true; break;
        case 'heavy': if (heavy(d, ins, safety, hold)) W.heavy = true; break;
        case 'sub': if (anyPressed(d, ins)) { W.sub = true; look.sight = fp; } break;
        case 'power': // the row cursor: auto-repeat on dedicated layouts, plain D-pad presses on the pad's shared one
          if (ded) { for (const k of DIRS) if (d.flick[k]) E[k] = true; } else for (const k of DIRS) if (pressed(d, k)) E[k] = true;
          break;
        case 'push': for (let j = 0; j < ins.length; j++) if (pressed(d, ins[j])) E.push = b.push[j]; break;
        case 'repair': if (anyHeld(d, ins)) E.repair = true; break;
        case 'focusAft': if (anyPressed(d, ins)) E.focusStep = -1; break;
        case 'focusFore': if (anyPressed(d, ins)) E.focusStep = 1; break;
        case 'focusCycle': if (anyPressed(d, ins)) E.focusCycle = true; break;
        case 'gadget': if (anyPressed(d, ins)) E.gadget = true; break;
        case 'cell': if (b.how !== 'row' && oneButtonHold(d, ins, b.hold || CELL_HOLD, hold)) E.cell = true; break; // the row is the cursor's
        case 'pause': if (!b.global && anyPressed(d, ins)) act.pause = true; break;
        case 'crew': if (!b.global && anyPressed(d, ins)) act.crew = true; break;
        default: break; // pick rides the power cursor
      }
    }
  }
  return OUT;
}

// One verb of one seat (BINDINGS): pressed this frame / held now. Global bindings (Esc, P, Tab) are the Input's.
export function verbPressed(dev, roles, verb) {
  const t = bindingsFor(devType(dev), roles);
  const b = t && t.verbs[verb];
  if (!b || b.global) return false;
  if (anyPressed(dev, b.in)) return true;
  return verb === 'warp' && dev.type === 'kb1' && dev.solo !== false && anyPressed(dev, KB1_BORROW.flight.warp);
}
export function verbHeld(dev, roles, verb) {
  const t = bindingsFor(devType(dev), roles);
  const b = t && t.verbs[verb];
  return !!b && !b.global && anyHeld(dev, b.in);
}
