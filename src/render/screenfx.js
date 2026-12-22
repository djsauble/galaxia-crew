// Whole-view feedback (60 3.5, 5.14): view flash, vignettes, speed lines, dock panel glows on the HUD canvas, and the
// camera's shake / kick / punch, the hit-stop hold and rumble requests. One instance, `screenfx`, shared by the effect
// recipes (fx/*), main.js, the camera and the HUD. DOM-free at import time (sprites are made on the first draw).
//
// Exports: ScreenFx (class), screenfx (the shared instance). Methods:
//   flash(colour, alpha, big)        view flash: crew-wide moments only. Fades 1.6 alpha/s. Capped at 0.6 unless `big`
//                                    (warp). At most one per 0.3 s: a request inside that window is dropped unless stronger
//   shake(n, cap = 40)               add n world units of jitter (v1 units), decaying 60/s; this request never pushes the total
//                                    past `cap`, the total never past 40
//   kick(dx, dy)                     one-off camera offset in sim units, 0.06 s half-life
//   punch(p, seconds)                camera height x (1 + p), held `seconds`, then eased back (BOING -0.06, AFTERBURN +0.05)
//   hitStop(ms)                      ask the loop to hold the sim (capped at 90 ms, never stacked)
//   speedLines(seconds)              14 radial strokes at the view edge while > 0
//   panelGlow(role, colour, held, left)  role 'helm' | 'weapons' | 'eng' | 'all'. held false: a 0.2 s pulse;
//                                    held true: lasts while re-asked each frame (`left` s to go: blinks twice in the last 0.5 s)
//   rumble(role, strength, ms)       forwarded to onRumble(role, strength, ms) (main sets it; role null = every pad)
//   cameraOffsets(out) -> out        { shake, kickX, kickY, punch } for the camera, every frame
//   holdLeft() -> seconds            > 0 while a hit-stop holds (main passes `held = holdLeft() > 0 && !G.bot` to the loop)
//   update(dt, w)                    once per rendered frame on the effects clock (FxLayer.sync calls it; call it yourself
//                                    only if there is no FxLayer). Decays everything and reads w.player for the vignettes and
//                                    for the held glows of running gadgets and maneuvers (5.14)
//   draw(ctx, dock, view)            once per frame from the HUD, after world overlays: the one vignette, the flash, speed
//                                    lines and panel glows. dock = { helm, weapons, eng } rects {x, y, w, h} in CSS px;
//                                    view = {x, y, w, h} (defaults to the canvas client size). Draws nothing it need not
//   reset()                          forget everything (new world)
// Colours are CSS hex strings. Nothing here allocates per frame.

const ROLES = ['helm', 'weapons', 'eng'];
const TAU = Math.PI * 2;

function glowRec() { return { pulseA: 0, pulseC: '#ffffff', heldC: '#ffffff', heldT: 0, left: 99 }; }

export class ScreenFx {
  constructor() {
    this.onRumble = null;
    this.rumbleLog = [];             // last few requests { role, s, ms, t } for debug pages (reused objects)
    for (let i = 0; i < 6; i++) this.rumbleLog.push({ role: null, s: 0, ms: 0, t: -9 });
    this.rumbleN = 0;
    this.sprites = null;
    this.glows = { helm: glowRec(), weapons: glowRec(), eng: glowRec() };
    this.reset();
  }
  reset() {
    this.t = 0; this.shakeV = 0; this.shakeFloor = 0; this.kx = 0; this.ky = 0; this.pv = 0; this.pTarget = 0; this.pHold = 0;
    this.flashC = '#ffffff'; this.flashA = 0; this.flashAge = 9; this.flashBig = false; this.hold = 0; this.lines = 0;
    this.vig = 0; this.rumbleT = 0;
    for (let i = 0; i < 3; i++) { const g = this.glows[ROLES[i]]; g.pulseA = 0; g.heldT = 0; }
  }
  // ---------------------------------------------------------------- requests
  flash(colour, alpha, big = false) {
    if (!big) alpha = Math.min(alpha, 0.6);
    if (this.flashAge < 0.3 && alpha <= this.flashA) return;
    this.flashC = colour; this.flashA = Math.max(alpha, this.flashAge < 0.3 ? this.flashA : 0); this.flashAge = 0; this.flashBig = big;
  }
  shake(n, cap = 40) { if (n > 0) this.shakeV = Math.min(40, Math.max(this.shakeV, Math.min(cap, this.shakeV + n))); }
  kick(dx, dy) { this.kx += dx; this.ky += dy; }
  punch(p, seconds = 0.1) { if (Math.abs(p) >= Math.abs(this.pTarget) || this.pHold <= 0) { this.pTarget = p; this.pHold = seconds; } }
  hitStop(ms) { if (this.hold > 0) return; this.hold = Math.min(90, ms) / 1000; }
  speedLines(seconds) { this.lines = Math.max(this.lines, seconds); }
  panelGlow(role, colour, held = false, left = 99) {
    if (role === 'all' || role == null) { for (let i = 0; i < 3; i++) this.panelGlow(ROLES[i], colour, held, left); return; }
    const g = this.glows[role];
    if (!g) return;
    if (held) { g.heldC = colour; g.heldT = 0.15; g.left = left; } else { g.pulseA = 0.7; g.pulseC = colour; }
  }
  rumble(role, strength, ms) {
    if (this.onRumble) this.onRumble(role, strength, ms);
    const r = this.rumbleLog[this.rumbleN++ % this.rumbleLog.length];
    r.role = role; r.s = strength; r.ms = ms; r.t = this.t;
  }
  // ---------------------------------------------------------------- reads
  cameraOffsets(out) {
    out.shake = Math.max(this.shakeV, this.shakeFloor); out.kickX = this.kx; out.kickY = this.ky; out.punch = this.pv;
    return out;
  }
  holdLeft() { return this.hold; }
  // ---------------------------------------------------------------- per frame
  update(dt, w) {
    this.t += dt;
    this.shakeV = Math.max(0, this.shakeV - 60 * dt);
    const kd = Math.pow(0.5, dt / 0.06); this.kx *= kd; this.ky *= kd;
    if (this.pHold > 0) { this.pHold -= dt; this.pv += (this.pTarget - this.pv) * Math.min(1, dt / 0.04); }
    else { this.pTarget = 0; this.pv += (0 - this.pv) * Math.min(1, dt / 0.12); }
    this.flashAge += dt; this.flashA = Math.max(0, this.flashA - 1.6 * dt);
    this.hold = Math.max(0, this.hold - dt); this.lines = Math.max(0, this.lines - dt);
    for (let i = 0; i < 3; i++) { const g = this.glows[ROLES[i]]; g.pulseA = Math.max(0, g.pulseA - 3.5 * dt); g.heldT -= dt; g.left -= dt; }
    this.shakeFloor = 0;
    const p = w && w.player;
    this.vig = 0;
    if (!p) return;
    // vignette by priority: warp, death, low hull, burn, heat, stun, jammed, bubbled
    if (this.flashBig && this.flashA > 0.12) this.vig = 0;
    else if (p.alive === false || (w.deadT || 0) > 0) this.vig = 1;
    else if (p.maxHp > 0 && p.hp / p.maxHp < 0.3) this.vig = 2;
    else if (p.burnT > 0) this.vig = 3;
    else if (p.sunWarn) this.vig = 4;
    else if (p.stunT > 0) this.vig = 5;
    else if (p.jamT > 0) this.vig = 6;
    else if ((p.bubStage || 0) > 0 || (p.bubN || 0) >= 1) this.vig = 7;
    if (p.alive === false) return;
    // held feedback from running maneuvers and gadgets (5.14)
    this.rumbleT -= dt;
    const tick = this.rumbleT <= 0;
    if (tick) this.rumbleT = 0.1;
    if (p.ramT > 0) { this.shakeFloor = 3; this.speedLines(0.1); this.panelGlow('helm', '#fff1b8', true, p.ramT); }
    if (p.afterT > 0) {
      this.shakeFloor = 3; this.speedLines(0.1); this.punch(0.05, 0.1); this.panelGlow('helm', '#ff8a2a', true, p.afterT);
      if (tick) this.rumble('helm', 0.4, 120);
    }
    if (p.overT > 0) this.panelGlow('eng', '#fff1b8', true, p.overT);
    if (p.patchT > 0) this.panelGlow('eng', '#7dff8a', true, p.patchT);
    if (p.braceT > 0) this.panelGlow('eng', '#ffcf6b', true, p.braceT);
    const fl = w.flames;
    if (fl) for (let i = 0; i < fl.length; i++) {
      const f = fl[i];
      if (f.owner === p.id || f.owner === p) { this.panelGlow('weapons', '#ffb02e', true, (f.dur || 1.5) - (f.t || 0)); if (tick) this.rumble('weapons', 0.35, 120); break; }
    }
    const gun = p.gun;
    if (gun && (gun.beamOn || (gun.on && p.tech && p.tech.gun && p.tech.gun.id === 'disint'))) {
      const heat = gun.heat || 0;
      if (heat > 0.8) this.panelGlow('weapons', '#ff4df0', true);
      if (tick) this.rumble('weapons', 0.15 + 0.15 * heat, 120);
    }
  }
  // ---------------------------------------------------------------- drawing (HUD canvas)
  _makeSprites() {
    if (typeof document === 'undefined') return null;
    const mk = (fn) => { const c = document.createElement('canvas'); c.width = c.height = 256; fn(c.getContext('2d')); return c; };
    const vig = (inner, outer, edge) => mk((g) => {
      const gr = g.createRadialGradient(128, 128, 128 * 0.55, 128, 128, 128 * 1.42);
      gr.addColorStop(0, inner); gr.addColorStop(0.55, outer); gr.addColorStop(1, edge);
      g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    });
    const star = mk((g) => {
      g.translate(128, 128); g.beginPath();
      for (let i = 0; i < 10; i++) { const r = i % 2 ? 46 : 112, a = -Math.PI / 2 + (i * Math.PI) / 5; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      g.closePath(); g.fillStyle = '#fff27a'; g.fill(); g.lineWidth = 14; g.strokeStyle = '#3a2a00'; g.stroke();
      g.fillStyle = '#fffbd0'; g.beginPath(); g.arc(-18, -22, 16, 0, TAU); g.fill();
    });
    const bubble = mk((g) => {
      g.translate(128, 128);
      const gr = g.createRadialGradient(-30, -30, 10, 0, 0, 120);
      gr.addColorStop(0, 'rgba(255,255,255,0.10)'); gr.addColorStop(0.8, 'rgba(159,232,255,0.18)'); gr.addColorStop(1, 'rgba(255,159,224,0.55)');
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 118, 0, TAU); g.fill();
      g.lineWidth = 8; g.strokeStyle = 'rgba(255,255,255,0.8)'; g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.ellipse(-45, -50, 26, 15, -0.7, 0, TAU); g.fill();
    });
    return {
      death: vig('rgba(60,0,10,0)', 'rgba(60,0,16,0.35)', 'rgba(40,0,10,0.95)'),
      low: vig('rgba(255,59,46,0)', 'rgba(255,59,46,0.35)', 'rgba(255,40,30,1)'),
      burn: vig('rgba(255,138,61,0)', 'rgba(255,120,40,0.4)', 'rgba(93,255,122,0.9)'),
      heat: vig('rgba(255,138,61,0)', 'rgba(255,150,40,0.45)', 'rgba(255,90,20,1)'),
      bubbled: vig('rgba(159,232,255,0)', 'rgba(159,232,255,0.25)', 'rgba(255,159,224,0.9)'),
      star, bubble,
    };
  }
  draw(ctx, dock, view) {
    const vx = view ? view.x : 0, vy = view ? view.y : 0;
    const W = view ? view.w : ctx.canvas.clientWidth || ctx.canvas.width, H = view ? view.h : ctx.canvas.clientHeight || ctx.canvas.height;
    const k = H / 720, t = this.t;
    if (!this.sprites) this.sprites = this._makeSprites();
    const S = this.sprites;
    if (!S) return;
    ctx.save();
    // the one vignette (3.5)
    const v = this.vig;
    if (v === 1) { ctx.globalAlpha = 0.55; ctx.drawImage(S.death, vx, vy, W, H); }
    else if (v === 2) { ctx.globalAlpha = 0.25 + 0.10 * Math.sin(t * TAU * 1.2); ctx.drawImage(S.low, vx, vy, W, H); }
    else if (v === 3) { ctx.globalAlpha = 0.185 + 0.065 * Math.sin(t * 23) * Math.sin(t * 7.3); ctx.drawImage(S.burn, vx, vy, W, H); }
    else if (v === 4) { const wb = 1 + 0.03 * Math.sin(t * 3.1); ctx.globalAlpha = 0.24 + 0.06 * Math.sin(t * 4.3); ctx.drawImage(S.heat, vx - (W * (wb - 1)) / 2, vy - (H * (wb - 1)) / 2, W * wb, H * wb); }
    else if (v === 5) {
      ctx.globalAlpha = 0.9;
      const sz = 34 * k, rx = W * 0.5 - 40 * k, ry = H * 0.5 - 40 * k;
      for (let i = 0; i < 8; i++) { const a = t * TAU * 0.5 + (i * TAU) / 8; ctx.drawImage(S.star, vx + W / 2 + Math.cos(a) * rx - sz / 2, vy + H / 2 + Math.sin(a) * ry - sz / 2, sz, sz); }
    } else if (v === 6) {
      ctx.globalAlpha = 0.18; ctx.fillStyle = '#c7a6ff';
      let s = (Math.floor(t * 12) * 48271 + 11) % 2147483647 || 1;
      for (let i = 0; i < 6; i++) { s = (s * 16807) % 2147483647; const y = (s / 2147483647) * H; s = (s * 16807) % 2147483647; ctx.fillRect(vx, vy + y, W, (2 + (s % 5)) * k); }
    } else if (v === 7) {
      ctx.globalAlpha = 0.6; ctx.drawImage(S.bubbled, vx, vy, W, H);
      ctx.globalAlpha = 0.85;
      for (let i = 0; i < 4; i++) {
        const sz = (70 + 10 * Math.sin(t * 3 + i * 2)) * k, cx = i % 2 ? vx + W - 70 * k : vx + 70 * k, cy = i < 2 ? vy + 70 * k : vy + H - 70 * k;
        ctx.drawImage(S.bubble, cx - sz / 2 + Math.sin(t * 2.1 + i) * 6 * k, cy - sz / 2 + Math.cos(t * 1.7 + i) * 6 * k, sz, sz);
      }
    }
    // flash
    if (this.flashA > 0.004) { ctx.globalAlpha = Math.min(1, this.flashA); ctx.fillStyle = this.flashC; ctx.fillRect(vx, vy, W, H); }
    // speed lines: 14 radial strokes at the view edge
    ctx.globalCompositeOperation = 'lighter';         // glows and streaks add light, like the 3D effects
    if (this.lines > 0) {
      ctx.globalAlpha = 0.2 * Math.min(1, this.lines / 0.1); ctx.strokeStyle = '#ffffff'; ctx.lineCap = 'round';
      const cx = vx + W / 2, cy = vy + H / 2, R = Math.hypot(W, H) / 2;
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * TAU + 0.21 * Math.sin(i * 7.7), j = 0.5 + 0.5 * Math.sin(t * 31 + i * 3.3);
        const r0 = R * (0.62 + 0.12 * j), r1 = R * 1.02, c = Math.cos(a), s = Math.sin(a);
        ctx.lineWidth = (2 + 2 * j) * k;
        ctx.beginPath(); ctx.moveTo(cx + c * r0, cy + s * r0 * 0.8); ctx.lineTo(cx + c * r1, cy + s * r1 * 0.8); ctx.stroke();
      }
    }
    // dock panel glows: 6 px at a, 14 px at a / 3, just outside the panel border
    if (dock) for (let i = 0; i < 3; i++) {
      const role = ROLES[i], g = this.glows[role], rc = dock[role];
      if (!rc) continue;
      let a = 0, col = g.pulseC;
      if (g.heldT > 0) {
        a = 0.35 + 0.10 * Math.sin(this.t * TAU * 2); col = g.heldC;
        if (g.left < 0.5 && Math.sin(g.left * TAU * 2) < 0) a *= 0.25;
      }
      if (g.pulseA > a) { a = g.pulseA; col = g.pulseC; }
      if (a <= 0.01) continue;
      ctx.strokeStyle = col;
      this._rr(ctx, rc, 9 * k, 14 * k, a / 3);
      this._rr(ctx, rc, 5 * k, 6 * k, a);
    }
    ctx.restore();
  }
  _rr(ctx, rc, pad, lw, a) {
    const x = rc.x - pad, y = rc.y - pad, w = rc.w + pad * 2, h = rc.h + pad * 2, r = Math.min(16 * (lw / 6), w / 2, h / 2);
    ctx.globalAlpha = a; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.stroke();
  }
}

export const screenfx = new ScreenFx();
