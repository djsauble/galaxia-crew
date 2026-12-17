// Input: gamepads (standard mapping) plus two keyboard "virtual pads" as a fallback.
// Every device exposes the same pad-like state, so the rest of the game never cares which it is.
import { blankControls } from './sim/crew.js';

const BTN = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'back', 'start', 'ls', 'rs', 'up', 'down', 'left', 'right'];
const DEAD = 0.18;

function dz(v) {
  const a = Math.abs(v);
  return a < DEAD ? 0 : (Math.sign(v) * (a - DEAD)) / (1 - DEAD);
}

class Device {
  constructor(id, type, name) {
    this.id = id; this.type = type; this.name = name;
    this.lx = 0; this.ly = 0; this.rx = 0; this.ry = 0; this.lt = 0; this.rt = 0;
    this.b = {}; this.p = {}; // held, pressed-this-frame
    this.flick = { up: false, down: false, left: false, right: false };
    this._flickT = { up: 0, down: 0, left: 0, right: 0 };
    this._held = {};
    for (const k of BTN) { this.b[k] = false; this.p[k] = false; }
    this.menu = { up: false, down: false, left: false, right: false, ok: false, back: false };
    this.connected = true;
  }

  _commit(next, dt) {
    for (const k of BTN) { this.p[k] = !!next[k] && !this.b[k]; this.b[k] = !!next[k]; }
    // stick/dpad flicks with auto-repeat, for menus and the engineering panel
    const dir = {
      up: this.ly < -0.55 || this.b.up, down: this.ly > 0.55 || this.b.down,
      left: this.lx < -0.55 || this.b.left, right: this.lx > 0.55 || this.b.right,
    };
    for (const k of ['up', 'down', 'left', 'right']) {
      this.flick[k] = false;
      if (dir[k]) {
        if (!this._held[k]) { this.flick[k] = true; this._flickT[k] = 0.38; } else {
          this._flickT[k] -= dt;
          if (this._flickT[k] <= 0) { this.flick[k] = true; this._flickT[k] = 0.13; }
        }
      }
      this._held[k] = dir[k];
    }
    const m = this.menu;
    m.up = this.flick.up; m.down = this.flick.down; m.left = this.flick.left; m.right = this.flick.right;
    m.ok = this.p.a || !!this._menuOk; m.back = this.p.b || !!this._menuBack;
    this._menuOk = false; this._menuBack = false;
  }
}

export class Input {
  constructor(target) {
    this.devices = new Map();
    this.keys = new Set();
    this.keyHits = new Set();
    this.mouse = { x: 0, y: 0, down: false, moved: 0 };
    this.kb2Active = false; // set true once the arrow-keys player has joined
    this.anyKey = false;
    this.kb1 = new Device('kb1', 'kb1', 'Keyboard (WASD + mouse)');
    this.kb2 = new Device('kb2', 'kb2', 'Keyboard (arrow keys)');
    this.devices.set('kb1', this.kb1);
    this.devices.set('kb2', this.kb2);

    window.addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Slash', 'Quote', 'Backspace'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.keyHits.add(e.code);
      this.keys.add(e.code);
      this.anyKey = true;
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    target.addEventListener('mousemove', (e) => { this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.moved = performance.now(); });
    target.addEventListener('mousedown', (e) => { if (e.button === 0) this.mouse.down = true; this.anyKey = true; });
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.down = false; });
    target.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('gamepadconnected', () => {});
  }

  poll(dt) {
    const K = this.keys, H = this.keyHits;
    const k = (c) => K.has(c) || H.has(c); // a very quick tap still counts for one frame
    this.kb2Join = H.has('ShiftRight');
    const axis = (neg, pos) => (k(pos) ? 1 : 0) - (k(neg) ? 1 : 0);

    // --- keyboard 1: WASD + mouse. Borrows the arrow keys until a second keyboard player joins.
    const d1 = this.kb1;
    const solo = !this.kb2Active;
    d1.lx = axis('KeyA', 'KeyD'); d1.ly = axis('KeyW', 'KeyS');
    const n1 = Math.hypot(d1.lx, d1.ly); if (n1 > 1) { d1.lx /= n1; d1.ly /= n1; }
    d1.kx = axis('KeyJ', 'KeyL'); d1.ky = axis('KeyI', 'KeyK'); // optional keyboard aim
    d1.rt = k('Space') || this.mouse.down ? 1 : 0;
    d1.lt = k('ShiftLeft') ? 1 : 0;
    d1._menuOk = H.has('Space') || H.has('KeyF') || (solo && H.has('Enter'));
    d1._menuBack = H.has('Escape') || H.has('KeyC') || (solo && H.has('Backspace'));
    d1._commit({
      a: k('KeyF'), b: k('KeyC'), x: k('KeyR') || k('Tab'), y: k('KeyM') || k('KeyT'), lb: k('KeyQ'), rb: k('KeyE'),
      lt: d1.lt, rt: d1.rt, back: k('KeyG'), start: k('Escape') || k('KeyP'), ls: k('KeyV'), rs: k('KeyZ'),
      up: solo && k('ArrowUp'), down: solo && k('ArrowDown'), left: solo && k('ArrowLeft'), right: solo && k('ArrowRight'),
    }, dt);

    // --- keyboard 2: arrow keys cluster
    const d2 = this.kb2;
    d2.lx = axis('ArrowLeft', 'ArrowRight'); d2.ly = axis('ArrowUp', 'ArrowDown');
    const n2 = Math.hypot(d2.lx, d2.ly); if (n2 > 1) { d2.lx /= n2; d2.ly /= n2; }
    d2.rt = k('Enter') || k('ShiftRight') ? 1 : 0;
    d2.lt = k('Slash') || k('ControlRight') ? 1 : 0;
    d2._menuOk = H.has('Enter');
    d2._menuBack = H.has('Backspace');
    d2._commit({
      a: k('Enter'), b: k('Backspace'), x: k('Period'), y: k('Comma'), lb: k('BracketLeft'), rb: k('BracketRight'),
      lt: d2.lt, rt: d2.rt, back: k('Quote'), start: k('Backslash'), ls: k('Semicolon'), rs: k('KeyL'),
    }, dt);

    // --- gamepads
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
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
      d._commit({
        a: B(0), b: B(1), x: B(2), y: B(3), lb: B(4), rb: B(5), lt: d.lt > 0.3, rt: d.rt > 0.3,
        back: B(8), start: B(9), ls: B(10), rs: B(11), up: B(12), down: B(13), left: B(14), right: B(15),
      }, dt);
      if (bt.some((q) => q.pressed)) this.anyKey = true;
    }
    for (const [id, d] of this.devices) if (d.type === 'pad') d.connected = seen.has(id);
    this.keyHits.clear();
  }

  // Merged menu input from a set of devices (or all of them).
  menu(devs) {
    const m = { up: false, down: false, left: false, right: false, ok: false, back: false, start: false };
    for (const d of devs || this.devices.values()) {
      if (!d.connected) continue;
      for (const kk of ['up', 'down', 'left', 'right', 'ok', 'back']) m[kk] = m[kk] || d.menu[kk];
      m.start = m.start || d.p.start;
    }
    return m;
  }

  rumble(dev, strong, ms) {
    if (!dev || dev.type !== 'pad') return;
    const gp = navigator.getGamepads()[dev.index];
    const act = gp && gp.vibrationActuator;
    if (act && act.playEffect) act.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: strong * 0.6 }).catch(() => {});
  }
}

// Build the crew control struct from each player's device and the stations they hold.
// `mouseAim(player)` returns a unit vector from the ship to the mouse inside that player's view.
export function crewControls(players, mouseAim) {
  const c = blankControls();
  const act = { warp: false, hail: false, pause: false };
  for (const pl of players) {
    const d = pl.device;
    if (!d.connected) continue;
    const R = pl.roles;
    const helm = R.includes('helm'), guns = R.includes('weapons'), eng = R.includes('eng');
    const kb = d.type !== 'pad';
    if (d.p.start) act.pause = true;
    if (helm) {
      c.helm.sx = d.lx; c.helm.sy = d.ly;
      if (guns) c.helm.brake = Math.max(c.helm.brake, d.lt);
      else { c.helm.boost = d.rt; c.helm.brake = d.lt; }
      if (d.p.y) act.warp = true;
      if (d.p.a) act.hail = true;
    }
    if (guns) {
      let ax = 0, ay = 0;
      if (helm) {
        if (kb) {
          if (d.kx || d.ky) { ax = d.kx; ay = d.ky; } else if (d.type === 'kb1') { const m = mouseAim(pl); if (m) { ax = m.x; ay = m.y; } }
          else { ax = d.lx; ay = d.ly; } // arrow-keys pilot: guns follow the stick
        } else { ax = d.rx; ay = d.ry; }
        c.weapons.fire = d.rt > 0.3;
      } else {
        if (d.type === 'kb1' && !(d.lx || d.ly)) { const m = mouseAim(pl); if (m) { ax = m.x; ay = m.y; } }
        else if (Math.hypot(d.rx, d.ry) > Math.hypot(d.lx, d.ly)) { ax = d.rx; ay = d.ry; } else { ax = d.lx; ay = d.ly; }
        c.weapons.fire = d.lt > 0.3 || d.rt > 0.3 || d.b.a;
      }
      c.weapons.ax = ax; c.weapons.ay = ay;
      c.weapons.next = d.p.rb; c.weapons.prev = d.p.lb; c.weapons.sub = d.p.x;
    }
    if (eng) {
      const e = c.eng;
      if (helm || guns) {
        e.up = d.p.up; e.down = d.p.down; e.left = d.p.left; e.right = d.p.right;
        e.repair = kb ? d.b.rs : d.b.b;
        e.shield = d.p.ls; e.cell = d.p.back;
      } else {
        e.up = d.flick.up; e.down = d.flick.down; e.left = d.flick.left; e.right = d.flick.right;
        e.repair = d.b.a || d.rt > 0.3;
        e.shield = d.p.x; e.cell = d.p.y;
      }
    }
  }
  return { c, act };
}

// Human-readable control hints for a player's device + stations.
export function hintsFor(pl) {
  const d = pl.device, R = pl.roles;
  const helm = R.includes('helm'), guns = R.includes('weapons'), eng = R.includes('eng');
  const pad = d.type === 'pad', k1 = d.type === 'kb1';
  const out = [];
  if (helm && guns) {
    if (pad) out.push('L-stick fly', 'R-stick aim', 'RT fire', 'LT brake', 'LB/RB weapon', 'X target part', 'Y warp map', 'A hail');
    else if (k1) out.push('WASD fly', 'Mouse aim + click fire', 'Shift brake', 'Q/E weapon', 'R target part', 'M warp map', 'F hail');
    else out.push('Arrows fly + aim', 'Enter fire', '/ brake', '[ ] weapon', '. target part', ', warp map');
  } else if (helm) {
    if (pad) out.push('L-stick steer', 'RT thrust', 'LT brake', 'Y warp map', 'A hail');
    else if (k1) out.push('WASD fly', 'Space thrust', 'Shift brake', 'M warp map', 'F hail');
    else out.push('Arrows fly', 'Enter thrust', '/ brake', ', warp map');
  } else if (guns) {
    if (pad) out.push('L-stick aim', 'LT or A fire', 'LB/RB weapon', 'X target part');
    else if (k1) out.push('Mouse or WASD aim', 'Space/click fire', 'Q/E weapon', 'R target part');
    else out.push('Arrows aim', 'Enter fire', '[ ] weapon', '. target part');
  }
  if (eng) {
    if (helm || guns) {
      if (pad) out.push('D-pad power', 'B repair', 'L3 shield type', 'Back energy cell');
      else out.push('Arrow keys power', 'Z repair', 'V shield type', 'G energy cell');
    } else if (pad) out.push('Stick: pick + power', 'Hold A: repair', 'X: shield type', 'Y: cell');
    else if (k1) out.push('WASD: pick + power', 'Hold Space: repair', 'R: shield type', 'M: cell');
    else out.push('Arrows: pick + power', 'Hold Enter: repair', '. shield type', ', cell');
  }
  return out;
}
