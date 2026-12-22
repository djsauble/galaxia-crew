// Input: gamepads (standard mapping) and two keyboards (kb1: WASD + mouse, kb2: arrows), the crew control
// struct (90 5.1, 70 1.4) with the minimal mapping of 70 1.3, menu verbs (70 1.5) and the release guard.
// DOM-free at import time (90 1.1 rule 6): window and navigator are touched only inside Input's methods, so the
// Node tests can import crewControls and drive it with fake devices.

const PAD_BTN = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'back', 'start', 'ls', 'rs', 'up', 'down', 'left', 'right'];
// Physical keys per keyboard (70 1.3.2, 1.3.3). They never share a key. Mouse buttons ride on kb1.
const KB1_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyT', 'KeyF', 'KeyG', 'KeyZ', 'KeyX', 'KeyC', 'KeyV',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Space', 'ShiftLeft', 'Mouse0', 'Mouse2'];
const KB2_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'ShiftRight', 'Slash', 'Comma', 'Period', 'KeyM', 'KeyH',
  'KeyK', 'KeyL', 'Semicolon', 'Quote', 'KeyO', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Backspace', 'Backslash', 'BracketLeft', 'BracketRight'];
const GLOBAL_KEYS = ['Escape', 'KeyP', 'Tab'];
const PREVENT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Slash', 'Quote', 'Backspace', 'Backslash']);
const DEAD = 0.18;
export const SAFETY_HOLD = 0.6; // trigger safety (70 1.4)
export const CELL_HOLD = 0.5; // one-button energy cell (70 1.1 rule 6)
const DIRS = ['up', 'down', 'left', 'right'];
const POWER_KEYS = { kb1: ['Digit1', 'Digit2', 'Digit3', 'Digit4'], kb2: ['Digit7', 'Digit8', 'Digit9', 'Digit0'] };
const SYSTEMS = ['guns', 'engines', 'shields', 'radar'];

function dz(v) {
  const a = Math.abs(v);
  return a < DEAD ? 0 : (Math.sign(v) * (a - DEAD)) / (1 - DEAD);
}

// One device. b: held, p: pressed this frame, hf: seconds held, hp: seconds held last frame (for hold crossings).
// Pads key these by button name, keyboards by KeyboardEvent.code (mouse buttons as Mouse0 / Mouse2 on kb1).
export class Device {
  constructor(id, type, name, names = PAD_BTN) {
    this.id = id; this.type = type; this.name = name;
    this.names = names;
    this.lx = 0; this.ly = 0; this.rx = 0; this.ry = 0; this.lt = 0; this.rt = 0;
    this.b = {}; this.p = {}; this.hf = {}; this.hp = {};
    for (const k of names) { this.b[k] = false; this.p[k] = false; this.hf[k] = 0; this.hp[k] = 0; }
    this.flick = { up: false, down: false, left: false, right: false };
    this._flickT = { up: 0, down: 0, left: 0, right: 0 };
    this._dir = { up: false, down: false, left: false, right: false };
    this.guarded = new Set(); // release guard: ignored until seen released once
    this.dirGuard = new Set(); // the same for the four directions (menu flicks, the engineer's cursor)
    this.menu = { up: false, down: false, left: false, right: false, ok: false, back: false, alt: false, alt2: false,
      prev: false, next: false, start: false, crew: false, okHeld: 0, backHeld: 0 };
    this.connected = true;
  }

  // next: name -> held this frame. dir: the four directions held (stick or keys) for flicks with auto-repeat.
  _commit(next, dir, dt) {
    for (const k of this.names) {
      let on = !!next[k];
      if (this.guarded.has(k)) { if (!on) this.guarded.delete(k); on = false; }
      this.p[k] = on && !this.b[k];
      this.b[k] = on;
      this.hp[k] = this.hf[k];
      this.hf[k] = on ? this.hf[k] + dt : 0;
    }
    for (const k of DIRS) {
      this.flick[k] = false;
      if (this.dirGuard.has(k)) { if (!dir[k]) this.dirGuard.delete(k); this._dir[k] = false; continue; }
      if (dir[k]) {
        if (!this._dir[k]) { this.flick[k] = true; this._flickT[k] = 0.38; } else {
          this._flickT[k] -= dt;
          if (this._flickT[k] <= 0) { this.flick[k] = true; this._flickT[k] = 0.13; }
        }
      }
      this._dir[k] = dir[k];
    }
  }

  guard() {
    for (const k of this.names) if (this.b[k]) this.guarded.add(k);
    for (const k of DIRS) { if (this._dir[k]) this.dirGuard.add(k); this.flick[k] = false; this.menu[k] = false; }
  }
}

const held = (d, k) => !!(d.b && d.b[k]);
const pressed = (d, k) => !!(d.p && d.p[k]);
const heldFor = (d, k) => (d.hf && d.hf[k]) || 0;
// true on the frame a hold first reaches secs
const crossed = (d, k, secs) => heldFor(d, k) >= secs && ((d.hp && d.hp[k]) || 0) < secs;

export class Input {
  constructor(target) {
    this.devices = new Map();
    this.keys = new Set();
    this.keyHits = new Set();
    this.mouse = { x: 0, y: 0, down: false, right: false, moved: 0 };
    this.kb2Active = false; // set once the arrow-keys player has joined
    this.anyKey = false;
    this.kb2Join = false;
    this.global = { esc: false, p: false, tab: false }; // owned by no device (70 1.2)
    this._gHeld = { Escape: false, KeyP: false, Tab: false };
    this.kb1 = new Device('kb1', 'kb1', 'Keyboard (WASD + mouse)', KB1_KEYS);
    this.kb2 = new Device('kb2', 'kb2', 'Keyboard (arrow keys)', KB2_KEYS);
    this.devices.set('kb1', this.kb1);
    this.devices.set('kb2', this.kb2);
    if (typeof window === 'undefined') return;
    window.addEventListener('keydown', (e) => {
      if (PREVENT.has(e.code)) e.preventDefault();
      if (!e.repeat) this.keyHits.add(e.code);
      this.keys.add(e.code);
      this.anyKey = true;
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.down = this.mouse.right = false; });
    if (target) {
      target.addEventListener('mousemove', (e) => { this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.moved = performance.now(); });
      target.addEventListener('mousedown', (e) => {
        if (e.button === 0) { this.mouse.down = true; this.keyHits.add('Mouse0'); }
        if (e.button === 2) { this.mouse.right = true; this.keyHits.add('Mouse2'); }
        this.anyKey = true;
      });
      target.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.down = false; if (e.button === 2) this.mouse.right = false; });
  }

  poll(dt) {
    const K = this.keys, H = this.keyHits, m = this.mouse;
    const k = (c) => (c === 'Mouse0' ? m.down || H.has(c) : c === 'Mouse2' ? m.right || H.has(c) : K.has(c) || H.has(c)); // a quick tap still counts once
    const axis = (neg, pos) => (k(pos) ? 1 : 0) - (k(neg) ? 1 : 0);
    const solo = !this.kb2Active;
    this.kb2Join = H.has('ShiftRight');
    for (const g of GLOBAL_KEYS) {
      const on = K.has(g) || H.has(g);
      const hit = on && !this._gHeld[g];
      this._gHeld[g] = on;
      if (g === 'Escape') this.global.esc = hit; else if (g === 'KeyP') this.global.p = hit; else this.global.tab = hit;
    }

    // ---- keyboard 1: WASD + mouse. Borrows the arrows, Enter and Backspace for menus until kb2 joins.
    const d1 = this.kb1;
    d1.lx = axis('KeyA', 'KeyD'); d1.ly = axis('KeyW', 'KeyS');
    let n = Math.hypot(d1.lx, d1.ly); if (n > 1) { d1.lx /= n; d1.ly /= n; }
    const next1 = {};
    for (const c of KB1_KEYS) next1[c] = k(c);
    d1._commit(next1, {
      up: k('KeyW') || (solo && k('ArrowUp')), down: k('KeyS') || (solo && k('ArrowDown')),
      left: k('KeyA') || (solo && k('ArrowLeft')), right: k('KeyD') || (solo && k('ArrowRight')),
    }, dt);
    d1.solo = solo; d1.warpAlt = solo && H.has('KeyM'); // M is a second warp key while kb2 is out (70 1.2)
    this._menuKb(d1, {
      ok: H.has('Space') || H.has('KeyF') || (solo && H.has('Enter')), back: H.has('KeyC') || (solo && H.has('Backspace')),
      alt: H.has('KeyR'), alt2: H.has('KeyT'), prev: H.has('KeyQ'), next: H.has('KeyE'), start: false, crew: false,
      okDown: k('Space') || k('KeyF'), backDown: k('KeyC'),
    }, dt);

    // ---- keyboard 2: the arrow-keys cluster
    const d2 = this.kb2;
    d2.lx = axis('ArrowLeft', 'ArrowRight'); d2.ly = axis('ArrowUp', 'ArrowDown');
    n = Math.hypot(d2.lx, d2.ly); if (n > 1) { d2.lx /= n; d2.ly /= n; }
    const next2 = {};
    for (const c of KB2_KEYS) next2[c] = k(c);
    d2._commit(next2, { up: k('ArrowUp'), down: k('ArrowDown'), left: k('ArrowLeft'), right: k('ArrowRight') }, dt);
    this._menuKb(d2, {
      ok: H.has('Enter'), back: H.has('Backspace'), alt: H.has('Period'), alt2: H.has('Comma'),
      prev: H.has('BracketLeft'), next: H.has('BracketRight'), start: false, crew: H.has('Backslash'),
      okDown: k('Enter'), backDown: k('Backspace'),
    }, dt);

    // ---- gamepads
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const seen = new Set();
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      const id = 'pad' + gp.index;
      seen.add(id);
      let d = this.devices.get(id);
      if (!d) { d = new Device(id, 'pad', 'Controller ' + (gp.index + 1)); d.index = gp.index; this.devices.set(id, d); }
      d.connected = true;
      const ax = gp.axes, bt = gp.buttons;
      const B = (i) => !!(bt[i] && (bt[i].pressed || bt[i].value > 0.5));
      const V = (i) => (bt[i] ? bt[i].value : 0);
      d.lx = dz(ax[0] || 0); d.ly = dz(ax[1] || 0); d.rx = dz(ax[2] || 0); d.ry = dz(ax[3] || 0);
      d.lt = V(6); d.rt = V(7);
      const next = {
        a: B(0), b: B(1), x: B(2), y: B(3), lb: B(4), rb: B(5), lt: d.lt > 0.3, rt: d.rt > 0.3,
        back: B(8), start: B(9), ls: B(10), rs: B(11), up: B(12), down: B(13), left: B(14), right: B(15),
      };
      d._commit(next, { up: d.ly < -0.55 || next.up, down: d.ly > 0.55 || next.down, left: d.lx < -0.55 || next.left, right: d.lx > 0.55 || next.right }, dt);
      if (d.guarded.has('lt')) d.lt = 0;
      if (d.guarded.has('rt')) d.rt = 0;
      const mm = d.menu;
      for (const dir of DIRS) mm[dir] = d.flick[dir];
      mm.ok = d.p.a; mm.back = d.p.b; mm.alt = d.p.y; mm.alt2 = d.p.x; mm.prev = d.p.lb; mm.next = d.p.rb;
      mm.start = d.p.start; mm.crew = d.p.back; mm.okHeld = d.hf.a; mm.backHeld = d.hf.b;
      if (bt.some((q) => q && q.pressed)) this.anyKey = true;
    }
    for (const [id, d] of this.devices) if (d.type === 'pad') d.connected = seen.has(id);
    this.keyHits.clear();
  }

  _menuKb(d, o, dt) {
    const mm = d.menu;
    for (const dir of DIRS) mm[dir] = d.flick[dir];
    mm.ok = o.ok; mm.back = o.back; mm.alt = o.alt; mm.alt2 = o.alt2; mm.prev = o.prev; mm.next = o.next;
    mm.start = o.start; mm.crew = o.crew;
    mm.okHeld = o.okDown ? mm.okHeld + dt : 0; mm.backHeld = o.backDown ? mm.backHeld + dt : 0;
  }

  // Merged menu input from a set of devices (or all of them), plus the global keys: Esc is back, P is start,
  // Tab is crew (70 1.5).
  menu(devs) {
    const m = { up: false, down: false, left: false, right: false, ok: false, back: false, alt: false, alt2: false,
      prev: false, next: false, start: false, crew: false, okHeld: 0, backHeld: 0 };
    for (const d of devs || this.devices.values()) {
      if (!d.connected) continue;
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

  // Release guard (70 1.2): after a menu, dialog or screen closes, every button that is still down is ignored
  // until it has been seen released once, so the A that closed a menu does not also hail, fire or buy.
  guard() {
    for (const d of this.devices.values()) d.guard();
    this._gHeld.Escape = this._gHeld.KeyP = this._gHeld.Tab = true;
  }

  rumble(dev, strong, ms) {
    if (!dev || dev.type !== 'pad' || typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const gp = navigator.getGamepads()[dev.index];
    const act = gp && gp.vibrationActuator;
    if (act && act.playEffect) act.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: strong * 0.6 }).catch(() => {});
  }
}

// ---------------------------------------------------------------- the crew control struct

// The section 5 struct with neutral values (same shape as crew.blankControls).
export function emptyControls() {
  return {
    helm: { sx: 0, sy: 0, boost: 0, brake: 0, maneuver: false },
    weapons: { ax: 0, ay: 0, fire: false, heavy: false, sub: false },
    eng: { up: false, down: false, left: false, right: false, push: null, repair: false, smart: true,
      focusStep: 0, focusCycle: false, gadget: false, cell: false },
  };
}

// Which pad / key layout a seat uses (70 1.1): the stations it holds.
export function comboOf(roles) {
  const h = roles.includes('helm'), w = roles.includes('weapons'), e = roles.includes('eng');
  return h && w && e ? 'captain' : h && w ? 'pilotGunner' : h && e ? 'helmEng' : w && e ? 'weaponsEng' : h ? 'helm' : w ? 'weapons' : e ? 'eng' : 'none';
}

const OUT = { c: emptyControls(), act: { warp: false, hail: false, pause: false, crew: false }, hold: { cell: 0, safeFire: 0, safeHeavy: 0 } };

function resetOut() {
  const { helm, weapons, eng } = OUT.c;
  helm.sx = helm.sy = helm.boost = helm.brake = 0; helm.maneuver = false;
  weapons.ax = weapons.ay = 0; weapons.fire = weapons.heavy = weapons.sub = false;
  eng.up = eng.down = eng.left = eng.right = false; eng.push = null; eng.repair = false; eng.smart = true;
  eng.focusStep = 0; eng.focusCycle = false; eng.gadget = false; eng.cell = false;
  const a = OUT.act; a.warp = a.hail = a.pause = a.crew = false;
  const h = OUT.hold; h.cell = h.safeFire = h.safeHeavy = 0;
}

// Trigger safety (70 1.4): with safety on, fire is withheld until the input has been down 0.6 s, and the heavy
// press is issued when the heavy input reaches 0.6 s of hold instead of on the press.
function fireOf(d, names, safety) {
  let on = false, best = 0;
  for (const k of names) if (held(d, k)) { on = true; best = Math.max(best, heldFor(d, k)); }
  if (!safety) return { on, prog: 0 };
  return { on: on && best >= SAFETY_HOLD, prog: on ? Math.min(1, best / SAFETY_HOLD) : 0 };
}
function heavyOf(d, names, safety) {
  let press = false, best = 0;
  for (const k of names) {
    if (!safety) { if (pressed(d, k)) press = true; continue; }
    if (crossed(d, k, SAFETY_HOLD)) press = true;
    if (held(d, k)) best = Math.max(best, heldFor(d, k));
  }
  return { press, prog: safety && best > 0 ? Math.min(1, best / SAFETY_HOLD) : 0 };
}
function cellHold(d, k, hold) {
  const t = heldFor(d, k);
  if (t > 0) hold.cell = Math.max(hold.cell, Math.min(1, t / CELL_HOLD));
  return crossed(d, k, CELL_HOLD);
}

// players: [{ device, roles }]. mouseAim(player) -> { x, y } unit vector from the ship toward the cursor, or null.
// safety: the mission hint's holdFire. Returns { c, act, hold } (90 5.1); the object is reused every call.
export function crewControls(players, mouseAim = () => null, safety = false) {
  resetOut();
  const { c, act, hold } = OUT;
  for (const pl of players) {
    const d = pl.device;
    if (!d || !d.connected) continue;
    const R = pl.roles || [];
    const H = R.includes('helm'), W = R.includes('weapons'), E = R.includes('eng');
    const t = d.type;
    if (t === 'pad') {
      if (pressed(d, 'start')) act.pause = true;
      if (pressed(d, 'back')) act.crew = true;
      if (H) {
        c.helm.sx = d.lx; c.helm.sy = d.ly;
        if (!W) c.helm.boost = Math.max(c.helm.boost, d.rt); // HELM, HELM + ENG: RT thrusts
        c.helm.brake = Math.max(c.helm.brake, d.lt);
        if (pressed(d, 'lb')) c.helm.maneuver = true;
        if (pressed(d, 'y')) act.warp = true;
        if (pressed(d, 'a')) act.hail = true;
      }
      if (W) {
        let ax, ay;
        if (H) { ax = d.rx; ay = d.ry; } else if (Math.hypot(d.rx, d.ry) > Math.hypot(d.lx, d.ly)) { ax = d.rx; ay = d.ry; } else { ax = d.lx; ay = d.ly; }
        c.weapons.ax = ax; c.weapons.ay = ay;
        const solo = !H && !E; // WEAPONS alone: LT and A fire too, B is a second heavy
        const f = fireOf(d, solo ? ['rt', 'lt', 'a'] : ['rt'], safety);
        if (f.on) c.weapons.fire = true;
        hold.safeFire = Math.max(hold.safeFire, f.prog);
        const hv = heavyOf(d, solo ? ['rb', 'b'] : ['rb'], safety);
        if (hv.press) c.weapons.heavy = true;
        hold.safeHeavy = Math.max(hold.safeHeavy, hv.prog);
        if (pressed(d, 'x')) c.weapons.sub = true;
      }
      if (E) {
        const e = c.eng;
        if (!H && !W) { // dedicated: stick or D-pad with auto-repeat, A or RT repair, LB / RB focus, X gadget, hold Y cell
          e.smart = false;
          for (const dir of DIRS) if (d.flick[dir]) e[dir] = true;
          if (held(d, 'a') || held(d, 'rt')) e.repair = true;
          if (pressed(d, 'lb')) e.focusStep = -1;
          if (pressed(d, 'rb')) e.focusStep = 1;
          if (pressed(d, 'x')) e.gadget = true;
          if (cellHold(d, 'y', hold)) e.cell = true;
        } else { // shared: D-pad rows (CELL is a row), B repair, R3 cycles focus, L3 gadget
          for (const dir of DIRS) if (pressed(d, dir)) e[dir] = true;
          if (held(d, 'b')) e.repair = true;
          if (pressed(d, 'rs')) e.focusCycle = true;
          if (pressed(d, 'ls')) e.gadget = true;
        }
      }
    } else if (t === 'kb1') {
      if (H) {
        c.helm.sx = d.lx; c.helm.sy = d.ly;
        if (held(d, 'Space')) c.helm.boost = 1;
        if (held(d, 'ShiftLeft')) c.helm.brake = 1;
        if (pressed(d, 'KeyQ')) c.helm.maneuver = true;
        if (pressed(d, 'KeyT') || d.warpAlt) act.warp = true;
        if (pressed(d, 'KeyF')) act.hail = true;
      }
      if (W) {
        let aim = null;
        if (!H && (d.lx || d.ly)) aim = { x: d.lx, y: d.ly }; // a gunner without helm may aim with WASD while held
        else aim = mouseAim(pl);
        if (aim) { c.weapons.ax = aim.x; c.weapons.ay = aim.y; }
        const f = fireOf(d, H ? ['Mouse0'] : ['Mouse0', 'Space'], safety);
        if (f.on) c.weapons.fire = true;
        hold.safeFire = Math.max(hold.safeFire, f.prog);
        const hv = heavyOf(d, ['Mouse2', 'KeyE'], safety);
        if (hv.press) c.weapons.heavy = true;
        hold.safeHeavy = Math.max(hold.safeHeavy, hv.prog);
        if (pressed(d, 'KeyR')) c.weapons.sub = true;
      }
      if (E) kbEng(c.eng, d, 'kb1', !H && !W, hold);
    } else if (t === 'kb2') {
      if (pressed(d, 'Backslash')) act.crew = true;
      if (H) {
        c.helm.sx = d.lx; c.helm.sy = d.ly;
        if (!W && held(d, 'Enter')) c.helm.boost = 1; // Enter thrusts only when it is not fire
        if (held(d, 'Slash')) c.helm.brake = 1;
        if (pressed(d, 'ShiftRight')) c.helm.maneuver = true;
        if (pressed(d, 'KeyM')) act.warp = true;
        if (pressed(d, 'KeyH')) act.hail = true;
      }
      if (W) {
        c.weapons.ax = d.lx; c.weapons.ay = d.ly; // the guns follow the arrows
        const f = fireOf(d, ['Enter'], safety);
        if (f.on) c.weapons.fire = true;
        hold.safeFire = Math.max(hold.safeFire, f.prog);
        const hv = heavyOf(d, ['Comma'], safety);
        if (hv.press) c.weapons.heavy = true;
        hold.safeHeavy = Math.max(hold.safeHeavy, hv.prog);
        if (pressed(d, 'Period')) c.weapons.sub = true;
      }
      if (E) kbEng(c.eng, d, 'kb2', !H && !W, hold);
    }
  }
  return OUT;
}

// Keyboard engineering (70 1.3.2, 1.3.3). Dedicated: the cursor on WASD / arrows with auto-repeat, Space / Enter
// repairs the pick. Shared: no cursor, Z / K repairs (auto). Both: direct power keys, focus keys, gadget, cell hold.
function kbEng(e, d, t, dedicated, hold) {
  const k1 = t === 'kb1';
  e.smart = !dedicated;
  if (dedicated) for (const dir of DIRS) if (d.flick[dir]) e[dir] = true;
  POWER_KEYS[t].forEach((code, i) => { if (pressed(d, code)) e.push = SYSTEMS[i]; });
  if (held(d, k1 ? 'KeyZ' : 'KeyK') || (dedicated && held(d, k1 ? 'Space' : 'Enter'))) e.repair = true;
  if (pressed(d, k1 ? 'KeyX' : 'Semicolon')) e.focusStep = -1;
  if (pressed(d, k1 ? 'KeyC' : 'Quote')) e.focusStep = 1;
  if (pressed(d, k1 ? 'KeyV' : 'KeyL')) e.gadget = true;
  if (cellHold(d, k1 ? 'KeyG' : 'KeyO', hold)) e.cell = true;
}

// ---------------------------------------------------------------- hints (the 70 1.6 lists, plain text until BINDINGS)

// Items in [ ] of 70 1.6 appear only when that tech is fitted; tech = ship.tech (names from TECH via shortOf).
export function hintsFor(pl, tech = null, shortOf = (id) => id) {
  const d = pl.device, R = pl.roles || [];
  const combo = comboOf(R);
  const t = d.type, solo = (pl.crewSize || 1) <= 1;
  const man = tech && tech.drive ? shortOf(tech.drive.id, 'maneuver') : null;
  const hv = tech && tech.heavy ? shortOf(tech.heavy.id, 'heavy') : null;
  const gd = tech && tech.defense ? shortOf(tech.defense.id, 'gadget') : null;
  const out = [];
  const add = (s, on = true) => { if (on) out.push(s); };
  const H = R.includes('helm'), W = R.includes('weapons'), E = R.includes('eng');
  const swap = solo ? 'add a player' : 'swap stations';
  if (t === 'pad') {
    if (H) add(W ? 'L-stick fly' : 'L-stick steer');
    if (W) add(H ? 'R-stick aim' : 'Stick aim');
    if (H && !W) add('RT thrust');
    if (W) add('RT fire');
    if (H) { add('LT brake'); add(`LB ${man}`, !!man); }
    if (W) { add(`RB ${hv}`, !!hv); add('X target part'); }
    if (H) { add('Y warp map'); add('A hail'); }
    if (E && combo === 'eng') {
      add('Stick pick + power'); add('A hold: repair'); add('LB RB shields aft/fore'); add(`X ${gd}`, !!gd); add('Y hold: energy cell');
    } else if (E) {
      add('D-pad power'); add('B hold: repair'); add('R3 shields fore/aft'); add(`L3 ${gd}`, !!gd); add('D-pad to CELL, then right: energy cell');
    }
    add(`Back ${swap}`);
  } else if (t === 'kb1') {
    if (H) add('WASD fly');
    if (W) add('Mouse aim');
    if (H && !W) add('Space thrust');
    if (W) add('Click fire');
    if (H) { add('Shift brake'); add(`Q ${man}`, !!man); }
    if (W) { add(`R-click ${hv}`, !!hv); add('R target part'); }
    if (H) { add('T warp map'); add('F hail'); }
    if (E) {
      if (combo === 'eng') { add('WASD pick + power'); add('Space hold: repair'); } else { add('1-4 power'); add('Z hold: repair'); }
      add('X C shields aft/fore'); add(`V ${gd}`, !!gd); add('G hold: energy cell');
    }
    add(`Tab ${swap}`);
  } else {
    if (H) add(W ? 'Arrows fly + aim' : 'Arrows fly');
    if (W && !H) add('Arrows aim');
    if (H && !W) add('Enter thrust');
    if (W) add('Enter fire');
    if (H) { add('/ brake'); add(`R-Shift ${man}`, !!man); }
    if (W) { add(`, ${hv}`, !!hv); add('. target part'); }
    if (H) { add('M warp map'); add('H hail'); }
    if (E) {
      if (combo === 'eng') { add('Arrows pick + power'); add('Enter hold: repair'); } else { add('7-0 power'); add('K hold: repair'); }
      add("; ' shields aft/fore"); add(`L ${gd}`, !!gd); add('O hold: energy cell');
    }
    add(`\\ ${swap}`);
  }
  return out;
}

// The key a station's owner presses for one verb (prompts, and the {verb} tokens of 70 3.11 until chips land).
// roles: the stations the device's seat holds (decides the dedicated or shared layout).
const VERB_ROLE = { hail: 'helm', thrust: 'helm', brake: 'helm', maneuver: 'helm', warp: 'helm', fire: 'weapons', heavy: 'weapons', sub: 'weapons',
  power: 'eng', repair: 'eng', focusFore: 'eng', focusAft: 'eng', gadget: 'eng', cell: 'eng', crew: null, pause: null };
export const verbRole = (verb) => VERB_ROLE[verb];
export function keyFor(device, verb, roles = null) {
  const t = device ? device.type : 'pad';
  const R = roles || [];
  const ded = R.length === 1 && R[0] === 'eng', guns = R.includes('weapons'), helm = R.includes('helm');
  const K = {
    pad: { hail: 'A', thrust: guns ? 'L-stick' : 'RT', brake: 'LT', maneuver: 'LB', warp: 'Y', fire: 'RT', heavy: 'RB', sub: 'X',
      power: ded ? 'L-stick' : 'D-pad', repair: ded ? 'A' : 'B', focusFore: ded ? 'RB' : 'R3', focusAft: ded ? 'LB' : 'R3',
      gadget: ded ? 'X' : 'L3', cell: ded ? 'hold Y' : 'D-pad to CELL', crew: 'Back', pause: 'Start' },
    kb1: { hail: 'F', thrust: 'Space', brake: 'Shift', maneuver: 'Q', warp: 'T', fire: 'Click', heavy: 'R-click', sub: 'R',
      power: ded ? 'WASD' : '1-4', repair: ded ? 'Space' : 'Z', focusFore: 'C', focusAft: 'X', gadget: 'V', cell: 'hold G', crew: 'Tab', pause: 'Esc' },
    kb2: { hail: 'H', thrust: guns ? 'Arrows' : 'Enter', brake: '/', maneuver: 'R-Shift', warp: 'M', fire: 'Enter', heavy: ',', sub: '.',
      power: ded ? 'Arrows' : '7-0', repair: ded ? 'Enter' : 'K', focusFore: "'", focusAft: ';', gadget: 'L', cell: 'hold O', crew: '\\', pause: 'P' },
  };
  if (verb === 'thrust' && t === 'kb1' && !helm) return 'Space';
  return (K[t] && K[t][verb]) || '';
}

// Replace {verb} tokens in a line with the key of the seat that holds that verb's station: "Press {warp}" -> "Press [Y]".
export function fillVerbs(text, players) {
  if (!text || text.indexOf('{') < 0) return text;
  return text.replace(/\{(\w+)\}/g, (m, verb) => {
    if (!(verb in VERB_ROLE)) return m;
    const role = VERB_ROLE[verb];
    const pl = (players || []).find((p) => !role || (p.roles || []).includes(role)) || (players || [])[0];
    const key = keyFor(pl ? pl.device : null, verb, pl ? pl.roles : null);
    return key ? `[${key}]` : m;
  });
}
