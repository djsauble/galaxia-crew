// Effect pools (60 6.1 to 6.9): particles (P+ additive, P~ alpha), FxQuads (Q+ over, Q+ under, Q~), lightning,
// ribbons, debris, decals, the glyph atlas and the render-only PRNG fxRand. Pure three.js: the DOM is touched only
// inside glyphAtlas() (a blank texture under Node). FxLayer (fx/index.js) owns one of each; nothing else should.
//
// Exports
//   fxSeed(n), fxRand(), fxRange(a, b), fxSign()   mulberry32; the only randomness any effect uses (60 0.2 item 6).
//   fxRandN(n), FXR      the next n draws of that sequence into the Float64Array FXR (per-frame paths: no boxed returns)
//   GLYPHS, GLYPH, glyphAtlas()                     the 8 x 4 glyph atlas of 6.2 (names -> cell index; cached texture)
//   SHAPE, pstyle(o), qstyle(o)                     FxQuad shape ids; particle and quad styles (hex colours turned into
//                                                   linear THREE.Color once, at definition time, never per spawn)
//   Particles(cap, additive, U)                     .emit(style, x, y, z, vx, vy, vz, sizeMul, colour?) .update(dt) .upload()
//   FxQuads(cap, mode, U, renderOrder)              .spawn(style, x, y, z, sizeMul, rot, vx, vy, vz, colour?) -> slot | -1,
//                                                   .add(...) (raw spawn), .frame(...) (an immediate quad for this frame only),
//                                                   .update(dt), .upload()
//   Lightning(cap)                                  .bolt(x0, y0, z0, x1, y1, z1, life, width, colour, alpha, jitter, branches)
//                                                   .update(dt, quads)  (writes streak frame quads; 12 segments per bolt)
//   Ribbons(cap, U)                                 .alloc(width, c0, c1, alpha, life, low) -> h | -1, .head(h, x, y, z),
//                                                   .point(h, x, y, z, age), .setWidth/.setAlpha/.setStyle, .release(h),
//                                                   .update(dt), .upload()
//   Debris(cap)                                     .spawn(x, y, z, vx, vy, vz, scale, life, colour, stretch, trail) .update(dt)
//   Decals(cap)                                     .add(shipId, lx, lz, y, rot, size, kind, life, colour) .update(dt, lookup, qAlpha, qAdd)
//   uniformsFrom(shared)                            the uniform objects the pools read (light.js SHARED by reference)
//   FP3, FPX, KEEP, setFp3(on)                      3D mode (91 section 3), see below. All zero in the classic view
//
// 3D mode. The classic view looks down on the flight plane, so half of these quads lie flat on it; from a cockpit in that
// plane they are edge on. FP3.uFp = 1 (FxLayer.sync sets it) makes the vertex shaders turn them instead:
//   flat 1, long shapes (streak, beam, wedge, chev, or anything clearly longer than wide)   an axial billboard: its long axis
//                       stays put in space (rot = heading, pitch = climb), its width turns to the eye. Its width is capped
//                       per end by an angle, so a beam that starts under the eye is a line, not a wall
//   flat 1, round shapes a billboard facing the eye (rings, discs, swirls, glyphs)
//   flat 2              flat in both modes (hull decals, marks that belong to the plane)
//   ribbons             the same axial turn, from the tangent in aTan (uploaded only in 3D)
// Everything also fades close to the eye, and big glows dim as they fill the pane, so no pile of additive quads can burn it
// white. FP3.uOwn = (x, height, y, radius) of the crew's own ship: what sits inside that sphere wraps the ship the eye is in
// and is not drawn (radius 0 = off). A quad marked KEEP (aMisc.w + 10) ignores the sphere: shots and beams, own and enemy.
// FPX is the scratch the CPU side shares: [0] a height every writer adds to what it is given (an event's ev.z, a ship's s.z, so
// recipes keep their classic heights of 3 to 10 above their ship), [1] KEEP while a drawer writes shots, [2] 1 in 3D mode.
//
// Per-frame contract: the owner calls update(fxDt) on every pool once per rendered frame, after every spawn and frame
// quad of that frame, then upload() (FxLayer.sync does both). Pools are dense: live items fill slots 0..n-1, a dead item
// is swap-removed, a full pool skips new spawns (and counts them in .skipped), and from 85% full it also skips spawns
// whose style is marked low priority. Only the live range is uploaded; a batch with nothing live is hidden. Nothing in
// update/spawn/frame allocates.
import * as THREE from '../../../vendor/three.module.min.js';
import { ToonLit, markRange } from '../light.js';

// ---------------------------------------------------------------- fxRand (mulberry32)
// The state lives in an Int32Array: a module-level `let` holding an int32 outside V8's 31-bit Smi range is re-boxed
// (allocated) on every call.
const _S = new Int32Array([1337]);
export function fxSeed(n) { _S[0] = (n >>> 0) || 1337; }
export function fxRand() {
  const s = (_S[0] = (_S[0] + 0x6d2b79f5) | 0);
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
// fxRandN(n): the next n draws of the same sequence into FXR[0..n-1]. A double returned by a call V8 does not inline is
// boxed; per-frame emitters (Particles.emit) take their draws this way.
export const FXR = new Float64Array(8);
export function fxRandN(n) {
  for (let i = 0; i < n; i++) {
    const s = (_S[0] = (_S[0] + 0x6d2b79f5) | 0);
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    FXR[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}
export const fxRange = (a, b) => a + (b - a) * fxRand();
export const fxSign = () => fxRand() * 2 - 1;
export const hyp = (a, b) => Math.sqrt(a * a + b * b); // Math.hypot is variadic and allocates in hot loops

export function uniformsFrom(S) {
  return { uTime: S.uTime, uPxWorld: S.uPxWorld, uBufH: S.uBufH, uInkPx: S.uInkPx };
}

// ---------------------------------------------------------------- glyph atlas (6.2)
export const GLYPHS = [
  'dot-soft', 'dot-hard', 'spark4', 'star5', 'heart', 'bubble', 'puff', 'fluff',
  'ember', 'hexshard', 'coin', 'button', 'confetti', 'leaf', 'splinter', 'shard',
  'Z', '?', '!', 'note', 'plus', 'stitch', 'spring', 'chevron',
  'rune1', 'rune2', 'rune3', 'rune4', 'fork', 'cog', 'nut', 'wrench',
];
export const GLYPH = Object.freeze(Object.fromEntries(GLYPHS.map((n, i) => [n, i])));

let _atlas = null;
export function glyphAtlas() {
  if (_atlas) return _atlas;
  if (typeof document === 'undefined') {
    _atlas = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    _atlas.needsUpdate = true;
    return _atlas;
  }
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 256;
  drawGlyphs(cv.getContext('2d'));
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace; // a mask, tinted per particle (3.2 rule 3)
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 1;
  _atlas = t;
  return t;
}

function drawGlyphs(g) {
  const TAU = Math.PI * 2;
  const cell = (name, fn) => { const i = GLYPH[name]; g.save(); g.translate((i % 8) * 64 + 32, ((i / 8) | 0) * 64 + 32); fn(); g.restore(); };
  const poly = (pts) => { g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); };
  const star = (n, ro, ri, rot = -Math.PI / 2) => { g.beginPath(); for (let i = 0; i < n * 2; i++) { const r = i % 2 ? ri : ro, a = rot + (i * Math.PI) / n; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); };
  const soft = (x, y, r, inner, mid, edge) => {
    const gr = g.createRadialGradient(x - r * 0.25, y - r * 0.3, 0, x, y, r);
    gr.addColorStop(0, inner); gr.addColorStop(0.62, mid); gr.addColorStop(1, edge);
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  };
  const stroke = (w, fn) => { g.lineWidth = w; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#fff'; g.beginPath(); fn(); g.stroke(); };
  const hole = (x, y, r) => { g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.globalCompositeOperation = 'source-over'; };
  g.clearRect(0, 0, 512, 256);
  g.fillStyle = '#fff';
  cell('dot-soft', () => { const gr = g.createRadialGradient(0, 0, 0, 0, 0, 30); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(-32, -32, 64, 64); });
  cell('dot-hard', () => { g.fillRect(-13, -13, 26, 26); });
  cell('spark4', () => { star(4, 28, 4.5); g.fill(); soft(0, 0, 12, 'rgba(255,255,255,1)', 'rgba(255,255,255,0.5)', 'rgba(255,255,255,0)'); });
  cell('star5', () => { star(5, 27, 11.5); g.fill(); g.fillStyle = '#d4d4d4'; star(5, 12, 5); g.fill(); });
  cell('heart', () => {
    g.beginPath(); g.moveTo(0, 24); g.bezierCurveTo(-30, 4, -24, -24, 0, -10); g.bezierCurveTo(24, -24, 30, 4, 0, 24); g.fill();
    g.fillStyle = '#ffffff'; g.globalAlpha = 0.9; g.beginPath(); g.ellipse(-10, -6, 5, 3.5, -0.6, 0, TAU); g.fill(); g.globalAlpha = 1;
  });
  cell('bubble', () => {
    g.fillStyle = 'rgba(255,255,255,0.16)'; g.beginPath(); g.arc(0, 0, 25, 0, TAU); g.fill();
    stroke(3.5, () => g.arc(0, 0, 25, 0, TAU));
    g.fillStyle = '#fff'; g.beginPath(); g.ellipse(-10, -11, 6.5, 4, -0.7, 0, TAU); g.fill();
    g.beginPath(); g.arc(11, 11, 2.6, 0, TAU); g.fill();
  });
  cell('puff', () => {
    for (const [x, y, r] of [[-11, 6, 14], [10, 7, 13], [0, -5, 16], [-14, -8, 10], [13, -6, 11]]) soft(x, y, r, 'rgba(255,255,255,1)', 'rgba(205,205,205,0.95)', 'rgba(180,180,180,0)');
  });
  cell('fluff', () => {
    for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU, r = 13 + (i % 3) * 2; soft(Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.75, 9 + (i % 2) * 2, 'rgba(255,255,255,1)', 'rgba(236,236,236,1)', 'rgba(220,220,220,0)'); }
    soft(0, 0, 15, 'rgba(255,255,255,1)', 'rgba(244,244,244,1)', 'rgba(230,230,230,0)');
  });
  cell('ember', () => { g.scale(1, 0.45); soft(0, 0, 28, 'rgba(255,255,255,1)', 'rgba(255,255,255,0.5)', 'rgba(255,255,255,0)'); });
  cell('hexshard', () => { g.fillStyle = 'rgba(255,255,255,0.35)'; poly([-20, -14, 20, -14, 6, 18]); g.fill(); stroke(4, () => poly([-20, -14, 20, -14, 6, 18])); });
  cell('coin', () => {
    g.fillStyle = '#b8b8b8'; g.beginPath(); g.arc(0, 0, 25, 0, TAU); g.fill();
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(-1, -1, 20, 0, TAU); g.fill();
    g.fillStyle = '#c4c4c4'; star(5, 11, 5); g.fill();
    g.fillStyle = '#ffffff'; g.globalAlpha = 0.9; g.beginPath(); g.ellipse(-9, -10, 5, 2.5, -0.7, 0, TAU); g.fill(); g.globalAlpha = 1;
  });
  cell('button', () => {
    g.fillStyle = '#e6e6e6'; g.beginPath(); g.arc(0, 0, 24, 0, TAU); g.fill();
    g.strokeStyle = '#bdbdbd'; g.lineWidth = 4; g.beginPath(); g.arc(0, 0, 19, 0, TAU); g.stroke();
    for (const [x, y] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) hole(x, y, 3.6);
  });
  cell('confetti', () => { g.rotate(0.3); g.fillRect(-13, -7, 26, 14); g.fillStyle = '#d0d0d0'; g.fillRect(-13, 2, 26, 5); });
  cell('leaf', () => {
    g.rotate(-0.7); g.beginPath(); g.moveTo(-26, 0); g.quadraticCurveTo(0, -20, 26, 0); g.quadraticCurveTo(0, 20, -26, 0); g.fill();
    g.strokeStyle = '#b8b8b8'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(-26, 0); g.lineTo(22, 0); g.stroke();
  });
  cell('splinter', () => { g.rotate(0.8); poly([-28, -2, -10, -5, 4, -3, 28, 0, 6, 4, -12, 5]); g.fill(); });
  cell('shard', () => { g.fillStyle = '#d8d8d8'; poly([0, -28, 13, 0, 0, 28, -13, 0]); g.fill(); g.fillStyle = '#fff'; poly([0, -28, 13, 0, 0, -4]); g.fill(); });
  const letter = (ch, size) => { g.font = `900 ${size}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 0, 2); };
  cell('Z', () => letter('Z', 50));
  cell('?', () => letter('?', 54));
  cell('!', () => letter('!', 54));
  cell('note', () => { g.beginPath(); g.ellipse(-8, 15, 10, 7.5, -0.4, 0, TAU); g.fill(); g.fillRect(-0.5, -24, 5, 40); g.beginPath(); g.moveTo(4.5, -24); g.quadraticCurveTo(20, -16, 16, -2); g.quadraticCurveTo(14, -12, 4.5, -12); g.fill(); });
  cell('plus', () => { g.fillRect(-6.5, -22, 13, 44); g.fillRect(-22, -6.5, 44, 13); });
  cell('stitch', () => stroke(8, () => { g.moveTo(-18, -18); g.lineTo(18, 18); g.moveTo(18, -18); g.lineTo(-18, 18); }));
  cell('spring', () => stroke(5, () => { g.moveTo(-24, 0); for (let i = 0; i < 7; i++) g.lineTo(-18 + i * 6, i % 2 ? 14 : -14); g.lineTo(24, 0); }));
  cell('chevron', () => stroke(9, () => { g.moveTo(-12, -20); g.lineTo(12, 0); g.lineTo(-12, 20); }));
  cell('rune1', () => stroke(6, () => { g.moveTo(0, -24); g.lineTo(0, 24); g.moveTo(0, -10); g.lineTo(14, -22); g.moveTo(0, 4); g.lineTo(-14, -8); }));
  cell('rune2', () => stroke(6, () => { g.moveTo(-18, 20); g.lineTo(0, -22); g.lineTo(18, 20); g.closePath(); g.moveTo(-22, 2); g.lineTo(22, 2); }));
  cell('rune3', () => stroke(6, () => { g.moveTo(0, -24); g.lineTo(14, -6); g.lineTo(0, 12); g.lineTo(-14, -6); g.closePath(); g.moveTo(0, 12); g.lineTo(0, 26); }));
  cell('rune4', () => stroke(6, () => { g.moveTo(-18, -20); g.lineTo(18, -20); g.moveTo(-14, -20); g.lineTo(10, 0); g.lineTo(-14, 20); g.lineTo(16, 20); }));
  cell('fork', () => { g.fillRect(-3, -2, 6, 28); g.fillRect(-12, -10, 24, 9); for (const x of [-12, -3, 6]) g.fillRect(x, -28, 6, 20); });
  cell('cog', () => { for (let i = 0; i < 8; i++) { g.save(); g.rotate((i / 8) * TAU); g.fillRect(-5, -27, 10, 12); g.restore(); } g.beginPath(); g.arc(0, 0, 19, 0, TAU); g.fill(); hole(0, 0, 7); });
  cell('nut', () => { g.fillStyle = '#d8d8d8'; star(6, 23, 23, 0); g.fill(); g.fillStyle = '#fff'; star(6, 19, 19, 0); g.fill(); hole(0, 0, 8.5); });
  cell('wrench', () => { g.rotate(-0.8); g.fillRect(-24, -4.5, 36, 9); g.beginPath(); g.arc(16, 0, 12, 0, TAU); g.fill(); g.globalCompositeOperation = 'destination-out'; g.fillRect(14, -5, 16, 10); g.globalCompositeOperation = 'source-over'; });
}

// ---------------------------------------------------------------- 3D mode (91 section 3)
export const FP3 = { uFp: { value: 0 }, uOwn: { value: new THREE.Vector4(0, 0, 0, 0) } };
export const FPX = new Float64Array(3), KEEP = 10;
export function setFp3(on) { FP3.uFp.value = FPX[2] = on ? 1 : 0; if (!on) { FPX[0] = FPX[1] = 0; FP3.uOwn.value.w = 0; } }
// how much of something at p the crew sees: 0 inside their own ship, 1 clear of it
const OWN_GLSL = `
uniform float uFp; uniform vec4 uOwn;
float ownFade(vec3 p) { return uOwn.w > 0.0 ? smoothstep(0.75, 1.35, distance(p, uOwn.xyz) / uOwn.w) : 1.0; }
`;

const up = markRange; // allocation-free upload of the first `count` elements (light.js)

// ---------------------------------------------------------------- styles
const _c = new THREE.Color();
const toCol = (v, d) => (v == null ? d : v.isColor ? v : new THREE.Color(v));

// Particle style. life (s), lifeJ (0..1 jitter), s0/s1 size (world-unit diameter, start/end), sizeJ, c0 -> cm -> c1
// colours over life, a0 -> a1 alpha, glyph (name or index), drag (per s), grav (vertical accel, + is up),
// spin (rad/s, random sign), fadeIn (fraction of life), add (P+ vs P~), low (skip from 85% full).
export function pstyle(o) {
  const c0 = toCol(o.c0 ?? o.c, new THREE.Color(1, 1, 1));
  const c1 = toCol(o.c1, c0);
  const cm = toCol(o.cm, new THREE.Color().copy(c0).lerp(c1, 0.5));
  return Object.freeze({
    add: o.add !== false, life: o.life ?? 0.5, lifeJ: o.lifeJ ?? 0.35, s0: o.s0 ?? o.s ?? 8, s1: o.s1 ?? (o.s0 ?? o.s ?? 8) * 0.5,
    sizeJ: o.sizeJ ?? 0.4, c0, cm, c1, a0: o.a0 ?? 1, a1: o.a1 ?? 0, glyph: typeof o.glyph === 'string' ? GLYPH[o.glyph] : (o.glyph ?? 0),
    drag: o.drag ?? 1.2, grav: o.grav ?? 0, spin: o.spin ?? 0, fadeIn: o.fadeIn ?? 0, low: !!o.low,
  });
}

export const SHAPE = Object.freeze({ glow: 0, ring: 1, arc: 2, streak: 3, beam: 4, wedge: 5, disc: 6, hex: 7, dash: 8, chev: 9, swirl: 10, star4: 11, glyph: 12 });

// Quad style. shape (name), add (Q+ vs Q~), flat (on the X-Z plane), w0/h0 -> w1/h1 size (world units; h defaults to w),
// a0 -> a1 alpha, life, c colour, param (glyph name allowed), minPx (min line width in CSS px), ease (size: 0 linear,
// 1 out-quad, 2 out-cubic), amode (alpha: 0 linear, 1 hold then fade, 2 quick in then fade), spin (rad/s of rotation),
// orient (1: turn along the velocity, 2: also stretch with speed), drag, low.
export function qstyle(o) {
  const w0 = o.w0 ?? o.w ?? 20, h0 = o.h0 ?? o.h ?? w0, w1 = o.w1 ?? w0, h1 = o.h1 ?? (o.w1 != null && o.h0 == null && o.h == null ? w1 : h0);
  return Object.freeze({
    shape: SHAPE[o.shape ?? 'glow'], add: o.add !== false, flat: o.flat ? 1 : 0, w0, h0, w1, h1, a0: o.a0 ?? 1, a1: o.a1 ?? 0,
    life: o.life ?? 0.3, c: toCol(o.c, new THREE.Color(1, 1, 1)), param: typeof o.param === 'string' ? GLYPH[o.param] : (o.param ?? 0),
    minPx: o.minPx ?? 0, ease: o.ease ?? 1, amode: o.amode ?? 0, spin: o.spin ?? 0, orient: o.orient ?? 0, drag: o.drag ?? 0, low: !!o.low,
    lifeJ: o.lifeJ ?? 0, sizeJ: o.sizeJ ?? 0,
  });
}

// ---------------------------------------------------------------- particles (6.4)
const PF = 28; // 0 x 1 y 2 z 3 vx 4 vy 5 vz 6 drag 7 grav 8 life 9 max 10 s0 11 s1 12 rot 13 spin 14-16 c0 17-19 cm 20-22 c1 23 a0 24 a1 25 glyph 26 fadeIn 27 -
const P_VS = OWN_GLSL + `
uniform float uBufH, uPxWorld, uMaxPt;
attribute vec4 aCol; attribute vec3 aP;
varying vec4 vCol; varying vec2 vG;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float p11 = projectionMatrix[1][1] * 0.5;
  float ps = aP.x * uBufH * p11 / max(1.0, -mv.z);
  float minPs = 2.0 * uBufH * uPxWorld * p11;
  vCol = aCol;
  if (ps < minPs) { vCol.a *= ps / minPs; ps = minPs; }
  if (uFp > 0.5) {
    float d = max(1.0, -mv.z), f = clamp((d - 16.0) / 90.0, 0.0, 1.0) * ownFade(position);
    f *= min(1.0, 0.09 * d / max(aP.x, 0.001));      // a puff wider than ~5 degrees thins out
    vCol.a *= f;
    if (f < 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vG = aP.yz; return; }
  }
  gl_PointSize = min(ps, uMaxPt);
  vG = aP.yz;
  gl_Position = projectionMatrix * mv;
}`;
const P_FS = `
uniform sampler2D uAtlas; uniform float uCore;
varying vec4 vCol; varying vec2 vG;
void main() {
  vec2 pc = gl_PointCoord - 0.5;
  float c = cos(vG.y), s = sin(vG.y);
  pc = vec2(c * pc.x - s * pc.y, s * pc.x + c * pc.y);
  if (abs(pc.x) > 0.5 || abs(pc.y) > 0.5) discard;
  float cell = floor(vG.x + 0.5);
  vec2 uv = vec2((mod(cell, 8.0) + 0.5 + pc.x * 0.94) / 8.0, 1.0 - (floor(cell / 8.0) + 0.5 + pc.y * 0.94) / 4.0);
  vec4 t = texture2D(uAtlas, uv);
  float a = vCol.a * t.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(vCol.rgb * t.rgb, vec3(1.0), uCore * t.a * t.a * t.a), a);
  #include <colorspace_fragment>
}`;

export class Particles {
  constructor(cap, additive, U) {
    this.cap = cap; this.n = 0; this.skipped = 0; this.additive = additive;
    this.d = new Float32Array(cap * PF);
    this.pos = new Float32Array(cap * 3); this.col = new Float32Array(cap * 4); this.pp = new Float32Array(cap * 3);
    const g = (this.geo = new THREE.BufferGeometry());
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    this.aP = new THREE.BufferAttribute(this.pp, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aCol', this.aCol); g.setAttribute('aP', this.aP);
    g.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uFp: FP3.uFp, uOwn: FP3.uOwn, uBufH: U.uBufH, uPxWorld: U.uPxWorld, uAtlas: { value: glyphAtlas() }, uCore: { value: additive ? 0.45 : 0 }, uMaxPt: { value: 400 } },
      vertexShader: P_VS, fragmentShader: P_FS, transparent: true, depthWrite: false, depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false; this.points.renderOrder = additive ? 41 : 11; this.points.visible = false;
    this.mul = 1; // auto-quality spawn multiplier (60 3.7), applied by burst helpers
  }
  // Max point size in px: the GPU's ALIASED_POINT_SIZE_RANGE[1]; FxLayer sets it from opts.renderer / maxPointSize.
  setMaxPoint(px) { this.mat.uniforms.uMaxPt.value = px; }
  emit(st, x, y, z, vx, vy, vz, sizeMul = 1, colour = null) {
    const n = this.n;
    if (n >= this.cap || (st.low && n >= this.cap * 0.85)) { this.skipped++; return false; }
    const d = this.d, o = n * PF, lj = st.lifeJ, sj = st.sizeJ;
    fxRandN(5);
    const life = st.life * (1 - lj * 0.5 + lj * FXR[0]), sz = sizeMul * (1 - sj * 0.5 + sj * FXR[1]);
    d[o] = x; d[o + 1] = y + FPX[0]; d[o + 2] = z; d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz;
    d[o + 6] = st.drag; d[o + 7] = st.grav; d[o + 8] = life; d[o + 9] = life; d[o + 10] = st.s0 * sz; d[o + 11] = st.s1 * sz;
    d[o + 12] = FXR[2] * 6.283; d[o + 13] = st.spin * (FXR[3] < 0.5 ? -1 : 1) * (0.5 + FXR[4]);
    const c0 = colour || st.c0, cm = colour ? colour : st.cm, c1 = colour ? (st.c1 === st.c0 ? colour : _c.copy(colour).lerp(st.c1, 0.6)) : st.c1;
    d[o + 14] = c0.r; d[o + 15] = c0.g; d[o + 16] = c0.b; d[o + 17] = cm.r; d[o + 18] = cm.g; d[o + 19] = cm.b;
    d[o + 20] = c1.r; d[o + 21] = c1.g; d[o + 22] = c1.b; d[o + 23] = st.a0; d[o + 24] = st.a1; d[o + 25] = st.glyph; d[o + 26] = st.fadeIn;
    this.n = n + 1;
    return true;
  }
  update(dt) {
    const d = this.d, P = this.pos, C = this.col, S = this.pp;
    let n = this.n;
    for (let i = 0; i < n; i++) {
      let o = i * PF;
      const life = d[o + 8] - dt;
      if (life <= 0) { n--; if (i < n) { d.copyWithin(o, n * PF, n * PF + PF); i--; } continue; }
      d[o + 8] = life;
      const dr = d[o + 6] > 0 ? Math.max(0, 1 - d[o + 6] * dt) : 1;
      d[o + 3] *= dr; d[o + 5] *= dr; d[o + 4] = d[o + 4] * dr + d[o + 7] * dt;
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt; d[o + 12] += d[o + 13] * dt;
      const k = 1 - life / d[o + 9], i3 = i * 3, i4 = i * 4;
      let r, g, b;
      if (k < 0.5) { const t = k * 2; r = d[o + 14] + (d[o + 17] - d[o + 14]) * t; g = d[o + 15] + (d[o + 18] - d[o + 15]) * t; b = d[o + 16] + (d[o + 19] - d[o + 16]) * t; }
      else { const t = k * 2 - 1; r = d[o + 17] + (d[o + 20] - d[o + 17]) * t; g = d[o + 18] + (d[o + 21] - d[o + 18]) * t; b = d[o + 19] + (d[o + 22] - d[o + 19]) * t; }
      let a = d[o + 23] + (d[o + 24] - d[o + 23]) * k;
      if (d[o + 26] > 0 && k < d[o + 26]) a *= k / d[o + 26];
      const ks = 1 - (1 - k) * (1 - k);
      P[i3] = d[o]; P[i3 + 1] = d[o + 1]; P[i3 + 2] = d[o + 2];
      C[i4] = r; C[i4 + 1] = g; C[i4 + 2] = b; C[i4 + 3] = a;
      S[i3] = d[o + 10] + (d[o + 11] - d[o + 10]) * ks; S[i3 + 1] = d[o + 25]; S[i3 + 2] = d[o + 12];
    }
    this.n = n;
  }
  upload() {
    const n = this.n;
    this.points.visible = n > 0;
    this.geo.setDrawRange(0, n);
    if (!n) return;
    up(this.aPos, n * 3); up(this.aCol, n * 4); up(this.aP, n * 3);
  }
  clear() { this.n = 0; }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

// ---------------------------------------------------------------- FxQuads (6.3)
const QF = 30; // 0-2 pos 3-5 vel 6 drag 7 life 8 max 9 w0 10 h0 11 w1 12 h1 13 rot 14 spin|speed0 15-17 rgb 18 a0 19 a1 20 shape 21 param 22 flat 23 minPx 24 seed 25 ease 26 amode 27 orient 28 pitch 29 keep
const Q_VS = OWN_GLSL + `
uniform float uPxWorld, uAdd;
attribute vec4 aPos; attribute vec4 aSize; attribute vec4 aCol; attribute vec4 aMisc;
varying vec2 vUv; varying vec4 vCol; varying vec4 vSh; varying vec4 vDim; varying vec2 vFp;
// 3D mode. vFp.x: 0..1 near fade (linear in depth), vFp.y: the half-width at this end (vUv.y is multiplied by it, so a quad
// that tapers toward the eye still interpolates straight).
void turned(float shape, float prm, vec2 sz, float th) {
  float keep = aMisc.w > 5.0 ? 1.0 : 0.0, pitch = aMisc.w - 10.0 * keep;
  vec3 C = aPos.xyz, E = cameraPosition - C;
  float dist = max(length(E), 1.0), minW = aMisc.y;
  if (keep < 0.5) vCol.a *= ownFade(C);
  float n0 = keep > 0.5 ? 5.0 : 16.0, n1 = keep > 0.5 ? 34.0 : 95.0;
  bool lies = aMisc.x > 0.5, rod = shape == 3.0 || shape == 4.0 || shape == 9.0;
  if (lies && (rod || shape == 5.0 || sz.x > 1.3 * sz.y)) {
    float cp = cos(pitch), L = sz.x, hw = 0.5 * sz.y;
    vec3 ax = vec3(cos(aPos.w) * cp, sin(pitch), sin(aPos.w) * cp), v = E / dist;
    vec3 across = ax - v * dot(ax, v);                 // the axis as the eye sees it
    float sn = length(across);
    across = sn > 0.0005 ? across / sn : normalize(cross(v, vec3(0.0, 1.0, 0.001)));
    vec3 sd = cross(across, v);
    vec3 P = C + ax * (position.x * 0.5 * L);
    // seen end on, a rod keeps a round face instead of vanishing (only when it is short for its distance)
    float dot1 = rod ? smoothstep(2.4, 1.4, L / dist) : 0.0, seen = L * sn + min(sz.y, 0.06 * dist) * (1.0 - sn);
    P += across * (position.x * 0.5 * (seen - L * sn) * dot1);
    float d = max(distance(P, cameraPosition), 1.0);
    if (rod) {
      hw = min(hw, (shape == 4.0 ? 0.026 : 0.032) * d);
      float share = shape == 3.0 ? max(prm, 0.25) : 0.4;
      hw = max(hw, 0.5 * minW * uPxWorld * d / share);
    }
    vDim = vec4(mix(L, seen, dot1), 2.0 * hw, th, 0.0);
    vUv = vec2(position.x, position.y * hw);
    vec4 mv = viewMatrix * vec4(P + sd * (position.y * hw), 1.0);
    vFp = vec2((-mv.z - n0) / (n1 - n0), hw);
    gl_Position = projectionMatrix * mv;
    return;
  }
  float ang = 0.5 * max(sz.x, sz.y) / dist;
  bool line = shape == 1.0 || shape == 2.0 || shape == 7.0 || shape == 8.0 || shape == 10.0;
  vCol.a *= line ? min(1.0, 0.6 / ang) : uAdd > 0.5 ? pow(min(1.0, 0.26 / ang), 1.6) : min(1.0, 1.1 / ang);   // light piles up to white, cloud does not
  if (line) vDim.z = min(th, max(0.016 * dist / (0.5 * sz.x), 0.008));   // a ring's stroke never grows past about a degree
  vUv = position.xy;
  float r0 = lies ? -aPos.w : aPos.w, c = cos(r0), s = sin(r0);
  vec2 l = position.xy * 0.5 * sz;
  vec4 mv = viewMatrix * vec4(C, 1.0);
  if (aMisc.x > 1.5) {                                // stays on the plane
    c = cos(aPos.w); s = sin(aPos.w); vUv.y = -vUv.y;
    mv = viewMatrix * vec4(C + vec3(l.x * c - l.y * s, 0.0, l.x * s + l.y * c), 1.0);
  } else mv.xy += vec2(l.x * c - l.y * s, l.x * s + l.y * c);
  vFp = vec2((-mv.z - n0) / (n1 - n0), 1.0);
  gl_Position = projectionMatrix * mv;
}
void main() {
  float shape = floor(aSize.z + 0.5), prm = aSize.w;
  vec2 sz = aSize.xy;
  vec4 mvC = modelViewMatrix * vec4(aPos.xyz, 1.0);
  float pxw = uPxWorld * max(1.0, -mvC.z);
  float minW = aMisc.y * pxw;
  float th = (shape == 1.0 || shape == 7.0) ? prm : min(0.07, 9.0 / max(sz.x, 1.0));   // arcs and dashes: ~4.5 u half-width
  if (minW > 0.0) {
    if (shape == 3.0 || shape == 4.0 || shape == 9.0) {
      float share = shape == 3.0 ? max(prm, 0.25) : 0.4;
      sz.y = max(sz.y, minW / share);
      sz.x = max(sz.x, sz.y);
    } else if (shape == 1.0 || shape == 2.0 || shape == 7.0 || shape == 8.0) {
      th = max(th, minW / max(sz.x, 0.001));
    } else if (shape == 5.0) {
      sz = max(sz, vec2(minW * 4.0));
    }
  }
  vCol = aCol;
  vUv = vec2(position.x, aMisc.x > 0.5 ? -position.y : position.y);
  vSh = vec4(shape, prm, aMisc.z, aMisc.w);
  vDim = vec4(sz, th, pxw);
  vFp = vec2(1.0);
  if (uFp > 0.5) { turned(shape, prm, aSize.xy, th); return; }
  float c = cos(aPos.w), s = sin(aPos.w);
  vec2 l = position.xy * 0.5 * sz;
  vec2 r = vec2(l.x * c - l.y * s, l.x * s + l.y * c);
  if (aMisc.x > 0.5) gl_Position = projectionMatrix * modelViewMatrix * vec4(aPos.xyz + vec3(r.x, 0.0, r.y), 1.0);
  else { mvC.xy += r; gl_Position = projectionMatrix * mvC; }
}`;
const Q_FS = `
uniform float uTime, uAdd; uniform sampler2D uAtlas;
varying vec2 vUv; varying vec4 vCol; varying vec4 vSh; varying vec4 vDim; varying vec2 vFp;
float sq(float x) { return x * x; }
float h1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float vn(float x) { float i = floor(x), f = fract(x); return mix(h1(i), h1(i + 1.0), f * f * (3.0 - 2.0 * f)); }
float band(float d, float th) { th = max(th, 0.001); return 1.0 - smoothstep(th * 0.5, th, d); }
void main() {
  int s = int(vSh.x + 0.5);
  float prm = vSh.y;
  vec2 p = vec2(vUv.x, vUv.y / vFp.y); float r2 = dot(p, p), r = sqrt(r2);   // vFp = (1, 1) in the classic view
  float a = 0.0, core = 0.0; vec3 tint = vec3(1.0);
  if (s == 0) {                                   // glow
    a = exp(-4.0 * r2) * (1.0 - smoothstep(0.7, 1.0, r));
    core = exp(-30.0 * r2) * 0.9;
  } else if (s == 1 || s == 2 || s == 8) {        // ring, arc, dash
    float th = vDim.z, d = abs(r - 0.85);
    a = band(d, th) + (s == 8 ? 0.0 : 0.3) * exp(-d * d / (th * th * 5.0)) * (1.0 - smoothstep(0.92, 1.0, r));
    core = band(d, th * 0.45) * 0.6;
    float ang = atan(p.y, p.x);
    if (s == 2) { float m = 1.0 - smoothstep(prm * 3.14159 * 0.8, prm * 3.14159, abs(ang)); a *= m; core *= m; }
    if (s == 8) { float f = fract((ang / 6.2831853 + 0.5) * max(prm, 1.0)); float m = smoothstep(0.0, 0.06, f) * (1.0 - smoothstep(0.52, 0.58, f)); a *= m; core *= m; }
  } else if (s == 3 || s == 4) {                  // streak, beam: capsule along X, white core, soft halo
    vec2 q = p * 0.5 * vDim.xy;
    float hw = 0.5 * vDim.y, L = max(0.5 * vDim.x - hw, 0.0);
    float d = length(vec2(max(abs(q.x) - L, 0.0), q.y)) / hw;
    float share = s == 3 ? prm : 0.14;
    float halo = pow(max(1.0 - d, 0.0), 1.25) * 0.85;
    float cm = share > 0.0 ? 1.0 - smoothstep(share * 0.55, share, d) : 0.0;
    if (s == 4) {
      float nz = vn(q.x * 0.05 - uTime * prm * 0.05 + vSh.z * 40.0) * 0.6 + vn(q.x * 0.16 - uTime * prm * 0.16) * 0.4;
      float body = 1.0 - smoothstep(0.30, 0.42, d);
      halo = halo * (0.5 + 0.7 * nz) + body * (0.55 + 0.45 * nz);
      if (vSh.z >= 2.0) {                          // 3D mode: a filament winding round the ray, in shares of its width
        float y1 = 0.22 * sin(q.x * 0.11 - uTime * 26.0), y = p.y;
        float f = (exp(-sq((y - y1) / 0.07)) + exp(-sq((y + y1) / 0.07))) * (1.0 - smoothstep(0.5, 0.9, d));
        halo += f * 0.35; core = f * 0.4;
      } else if (vSh.z >= 1.0) {
        float y1 = 4.0 * sin(q.x * 0.15 - uTime * 30.0);
        float f = exp(-sq((q.y - y1) / 1.3)) + exp(-sq((q.y + y1) / 1.3));
        halo += f * 0.7; core = f * 0.5;
      }
    } else halo *= mix(0.65, 1.0, smoothstep(-1.0, 1.0, p.x));
    a = max(halo, cm);
    core = max(core, cm);
  } else if (s == 5) {                            // wedge: apex at the left centre, opening toward +X, half-angle prm
    vec2 q = vec2((p.x + 1.0) * 0.5 * vDim.x, p.y * 0.5 * vDim.y);
    float ha = max(prm, 0.01), ang = abs(atan(q.y, max(q.x, 0.0001))), rr = length(q) / vDim.x;
    float e = 1.0 - smoothstep(ha * 0.8, ha, ang);
    a = e * (1.0 - smoothstep(0.78, 1.0, rr)) * mix(1.0, 0.5, rr);
    core = (1.0 - smoothstep(0.0, ha * 0.5, ang)) * (1.0 - rr) * 0.8 * e;
  } else if (s == 6) {                            // disc
    a = 1.0 - smoothstep(1.0 - max(prm, 0.02), 1.0, r);
    core = 0.0;
  } else if (s == 7) {                            // hex outline
    vec2 q = abs(p); float hd = max(q.x * 0.8660254 + q.y * 0.5, q.y), th = vDim.z, d = abs(hd - 0.85);
    a = band(d, th) + 0.25 * exp(-d * d / (th * th * 5.0)) + 0.06 * (1.0 - step(0.85, hd));
    core = band(d, th * 0.4) * 0.5;
  } else if (s == 9) {                            // chev: lane of marching chevrons along +X
    vec2 q = p * 0.5 * vDim.xy;
    float sp = vDim.x / max(prm, 1.0);
    float f = fract((q.x - abs(q.y) * 0.9) / sp - uTime * 1.6);
    a = (1.0 - smoothstep(0.1, 0.2, abs(f - 0.5))) * (1.0 - smoothstep(0.7, 1.0, abs(p.y))) * (1.0 - smoothstep(0.85, 1.0, abs(p.x)));
    core = a * 0.4;
  } else if (s == 10) {                           // swirl: three spiral arms
    float ang = atan(p.y, p.x);
    float arm = 0.5 + 0.5 * cos(3.0 * (ang - prm * r * 6.2831853));
    a = pow(max(arm, 0.0), 3.0) * (1.0 - smoothstep(0.35, 1.0, r)) * smoothstep(0.0, 0.18, r) + exp(-r2 * 10.0) * 0.35;
    core = exp(-r2 * 30.0) * 0.6;
  } else if (s == 11) {                           // star4
    float k = max(prm, 4.0);
    float sp = exp(-abs(p.y) * k) * (1.0 - smoothstep(0.0, 1.0, abs(p.x))) + exp(-abs(p.x) * k) * (1.0 - smoothstep(0.0, 1.0, abs(p.y)));
    a = sp + exp(-r2 * 14.0) * 0.8;
    core = exp(-r2 * 30.0) + sp * 0.5;
  } else {                                        // glyph from the atlas
    float cell = floor(prm + 0.5);
    vec2 uv = vec2((mod(cell, 8.0) + 0.5 + p.x * 0.47) / 8.0, 1.0 - (floor(cell / 8.0) + 0.5 - p.y * 0.47) / 4.0);
    vec4 t = texture2D(uAtlas, uv);
    a = t.a; tint = t.rgb; core = t.a * t.a * 0.2;
  }
  a *= vCol.a * clamp(vFp.x, 0.0, 1.0);
  if (a < 0.003) discard;
  gl_FragColor = vec4(mix(vCol.rgb * tint, vec3(1.0), clamp(core, 0.0, 1.0) * uAdd), min(a, 1.0));
  #include <colorspace_fragment>
}`;


export class FxQuads {
  // mode 'add' (Q+) or 'alpha' (Q~); frameCap = how many immediate quads one frame may submit
  constructor(cap, mode, U, renderOrder, frameCap = cap) {
    this.cap = cap; this.n = 0; this.nf = 0; this.skipped = 0; this.frameCap = frameCap;
    this.d = new Float32Array(cap * QF);
    this.gpu = new Float32Array(cap * 16);
    this.fb = new Float32Array(frameCap * 16);
    const g = (this.geo = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const ib = (this.ib = new THREE.InstancedInterleavedBuffer(this.gpu, 16, 1));
    ib.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPos', new THREE.InterleavedBufferAttribute(ib, 4, 0));
    g.setAttribute('aSize', new THREE.InterleavedBufferAttribute(ib, 4, 4));
    g.setAttribute('aCol', new THREE.InterleavedBufferAttribute(ib, 4, 8));
    g.setAttribute('aMisc', new THREE.InterleavedBufferAttribute(ib, 4, 12));
    g.instanceCount = 0;
    const add = mode !== 'alpha';
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uFp: FP3.uFp, uOwn: FP3.uOwn, uPxWorld: U.uPxWorld, uTime: U.uTime, uAdd: { value: add ? 1 : 0 }, uAtlas: { value: glyphAtlas() } },
      vertexShader: Q_VS, fragmentShader: Q_FS, transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide,
      blending: add ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = renderOrder; this.mesh.visible = false;
  }
  // Raw pooled spawn. Returns the slot (valid until the next update) or -1 when skipped.
  add(shape, x, y, z, w0, h0, w1, h1, rot, r, g, b, a0, a1, life, param, flat, minPx, ease, amode, low) {
    const n = this.n;
    if (n >= this.cap || (low && n >= this.cap * 0.85)) { this.skipped++; return -1; }
    const d = this.d, o = n * QF;
    d[o] = x; d[o + 1] = y + FPX[0]; d[o + 2] = z; d[o + 3] = 0; d[o + 4] = 0; d[o + 5] = 0; d[o + 6] = 0;
    d[o + 7] = life; d[o + 8] = life; d[o + 9] = w0; d[o + 10] = h0; d[o + 11] = w1; d[o + 12] = h1;
    d[o + 13] = rot; d[o + 14] = 0; d[o + 15] = r; d[o + 16] = g; d[o + 17] = b; d[o + 18] = a0; d[o + 19] = a1;
    d[o + 20] = shape; d[o + 21] = param; d[o + 22] = flat; d[o + 23] = minPx; d[o + 24] = fxRand(); d[o + 25] = ease; d[o + 26] = amode; d[o + 27] = 0;
    d[o + 28] = 0; d[o + 29] = FPX[1];
    this.n = n + 1;
    return n;
  }
  // Styled spawn. sizeMul scales both ends; colour (THREE.Color) overrides the style's.
  spawn(st, x, y, z, sizeMul = 1, rot = 0, vx = 0, vy = 0, vz = 0, colour = null) {
    const c = colour || st.c, lj = st.lifeJ, sj = st.sizeJ;
    const life = st.life * (lj ? 1 - lj * 0.5 + lj * fxRand() : 1), sm = sizeMul * (sj ? 1 - sj * 0.5 + sj * fxRand() : 1);
    const i = this.add(st.shape, x, y, z, st.w0 * sm, st.h0 * sm, st.w1 * sm, st.h1 * sm, rot, c.r, c.g, c.b, st.a0, st.a1, life, st.param, st.flat, st.minPx, st.ease, st.amode, st.low);
    if (i < 0) return -1;
    const d = this.d, o = i * QF;
    d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz; d[o + 6] = st.drag; d[o + 27] = st.orient;
    d[o + 14] = st.orient ? hyp(vx, vz) : st.spin * (fxRand() < 0.5 ? -1 : 1);
    if (st.orient) d[o + 13] = Math.atan2(vz, vx);
    return i;
  }
  // Tweak a slot right after spawning it (velocity, spin). No-ops for -1.
  setVel(i, vx, vy, vz, drag) { if (i < 0) return; const o = i * QF, d = this.d; d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz; d[o + 6] = drag; }
  setSpin(i, spin) { if (i >= 0) this.d[i * QF + 14] = spin; }
  setPitch(i, p) { if (i >= 0) this.d[i * QF + 28] = p; } // 3D mode: the climb of a long quad's axis
  setParam(i, p) { if (i >= 0) this.d[i * QF + 21] = p; }
  setSeed(i, s) { if (i >= 0) this.d[i * QF + 24] = s; }
  // An immediate quad for this frame only (bolts, beams, footprints, glows that their owner re-submits every frame).
  frame(shape, x, y, z, sx, sy, rot, r, g, b, a, param, flat, minPx = 0, seed = 0, pitch = 0) {
    if (this.nf >= this.frameCap) { this.skipped++; return; }
    const f = this.fb, o = this.nf * 16;
    f[o] = x; f[o + 1] = y + FPX[0]; f[o + 2] = z; f[o + 3] = rot; f[o + 4] = sx; f[o + 5] = sy; f[o + 6] = shape; f[o + 7] = param;
    f[o + 8] = r; f[o + 9] = g; f[o + 10] = b; f[o + 11] = a; f[o + 12] = flat; f[o + 13] = minPx; f[o + 14] = seed; f[o + 15] = pitch + FPX[1];
    this.nf++;
  }
  update(dt) {
    const d = this.d, G = this.gpu, fp = FPX[2] > 0;
    let n = this.n;
    for (let i = 0; i < n; i++) {
      const o = i * QF;
      const life = d[o + 7] - dt;
      if (life <= 0) { n--; if (i < n) { d.copyWithin(o, n * QF, n * QF + QF); i--; } continue; }
      d[o + 7] = life;
      if (d[o + 6] > 0) { const dr = Math.max(0, 1 - d[o + 6] * dt); d[o + 3] *= dr; d[o + 4] *= dr; d[o + 5] *= dr; }
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
      const k = 1 - life / d[o + 8], e = d[o + 25];
      const ks = e === 1 ? 1 - (1 - k) * (1 - k) : e === 2 ? 1 - (1 - k) * (1 - k) * (1 - k) : k;
      let w = d[o + 9] + (d[o + 11] - d[o + 9]) * ks, h = d[o + 10] + (d[o + 12] - d[o + 10]) * ks, rot = d[o + 13];
      const orient = d[o + 27];
      if (orient) {
        const sp = hyp(d[o + 3], d[o + 5]);
        if (sp > 1) rot = d[o + 13] = Math.atan2(d[o + 5], d[o + 3]);
        if (orient === 2 && d[o + 14] > 0) w = Math.max(h, w * (sp / d[o + 14]));
        if (fp) d[o + 28] = Math.atan2(d[o + 4], Math.max(sp, 1e-3));
      } else if (d[o + 14]) rot = d[o + 13] = rot + d[o + 14] * dt;
      const am = d[o + 26];
      let a = am === 1 ? (k < 0.6 ? d[o + 18] : d[o + 18] + (d[o + 19] - d[o + 18]) * ((k - 0.6) / 0.4))
        : am === 2 ? (k < 0.15 ? d[o + 18] * (k / 0.15) : d[o + 18] + (d[o + 19] - d[o + 18]) * ((k - 0.15) / 0.85))
          : d[o + 18] + (d[o + 19] - d[o + 18]) * k;
      if (a < 0) a = 0;
      const g = i * 16;
      G[g] = d[o]; G[g + 1] = d[o + 1]; G[g + 2] = d[o + 2]; G[g + 3] = rot;
      G[g + 4] = w; G[g + 5] = h; G[g + 6] = d[o + 20]; G[g + 7] = d[o + 21];
      G[g + 8] = d[o + 15]; G[g + 9] = d[o + 16]; G[g + 10] = d[o + 17]; G[g + 11] = a;
      G[g + 12] = d[o + 22]; G[g + 13] = d[o + 23]; G[g + 14] = d[o + 24]; G[g + 15] = d[o + 28] + d[o + 29];
      if (fp && orient && !d[o + 22]) G[g + 12] = 1;   // a spark that points along its flight needs an axis, not a screen angle
    }
    this.n = n;
  }
  upload() {
    const n = this.n, nf = Math.min(this.nf, this.cap - n), total = n + nf;
    if (nf > 0) { const G = this.gpu, F = this.fb, o = n * 16; for (let i = 0, e = nf * 16; i < e; i++) G[o + i] = F[i]; }
    if (this.nf > nf) this.skipped += this.nf - nf;
    this.nf = 0;
    this.geo.instanceCount = total;
    this.mesh.visible = total > 0;
    if (!total) return;
    markRange(this.ib, total * 16);
  }
  live() { return this.n + this.nf; }
  clear() { this.n = 0; this.nf = 0; }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

// ---------------------------------------------------------------- lightning (6.6)
const LP = 13, LF = 20; // 13 points (12 segments); fields: 0-2 a 3-5 b 6 life 7 max 8 width 9-11 rgb 12 alpha 13 jitter 14 reroll 15 branches 16 flick 17 seed
export class Lightning {
  constructor(cap = 20) {
    this.cap = cap; this.n = 0; this.skipped = 0;
    this.d = new Float32Array(cap * LF);
    this.off = new Float32Array(cap * LP);      // perpendicular offsets of the 13 joints
    this.br = new Float32Array(cap * 2 * 4);    // two branches: joint, angle, length, on
  }
  bolt(x0, y0, z0, x1, y1, z1, life, width, colour, alpha = 1, jitter = 0.14, branches = 2) {
    if (this.n >= this.cap) { this.skipped++; return -1; }
    const i = this.n++, d = this.d, o = i * LF;
    d[o] = x0; d[o + 1] = y0 + FPX[0]; d[o + 2] = z0; d[o + 3] = x1; d[o + 4] = y1 + FPX[0]; d[o + 5] = z1;
    d[o + 6] = life; d[o + 7] = life; d[o + 8] = width; d[o + 9] = colour.r; d[o + 10] = colour.g; d[o + 11] = colour.b;
    d[o + 12] = alpha; d[o + 13] = jitter; d[o + 14] = 0; d[o + 15] = branches; d[o + 16] = 1; d[o + 17] = fxRand();
    return i;
  }
  _roll(i) {
    const d = this.d, o = i * LF, off = this.off, b = i * LP;
    const len = hyp(d[o + 3] - d[o], d[o + 5] - d[o + 2]);
    const amp = Math.min(40, d[o + 13] * len);
    let w = 0, mx = 1e-6;
    for (let k = 0; k < LP; k++) { w += k ? fxSign() : 0; off[b + k] = w; }
    const end = off[b + LP - 1];
    for (let k = 0; k < LP; k++) { off[b + k] -= (end * k) / (LP - 1); mx = Math.max(mx, Math.abs(off[b + k])); }
    for (let k = 0; k < LP; k++) off[b + k] = (off[b + k] / mx) * amp * Math.sin((Math.PI * k) / (LP - 1)) ** 0.6;
    const br = this.br, bo = i * 8;
    for (let j = 0; j < 2; j++) {
      const on = j < d[o + 15] && fxRand() < 0.8;
      br[bo + j * 4] = 2 + ((fxRand() * (LP - 4)) | 0); br[bo + j * 4 + 1] = fxSign() * 0.9; br[bo + j * 4 + 2] = Math.min(70, len * fxRange(0.12, 0.3)); br[bo + j * 4 + 3] = on ? 1 : 0;
    }
    d[o + 16] = 0.7 + 0.3 * fxRand();
  }
  update(dt, Q) {
    const d = this.d, off = this.off, br = this.br, up3 = FPX[2] > 0 ? 0.8 : 0; // 3D mode: the kinks go up and down too
    let n = this.n;
    for (let i = 0; i < n; i++) {
      let o = i * LF;
      const life = d[o + 6] - dt;
      if (life <= 0) {
        n--;
        if (i < n) { d.copyWithin(o, n * LF, n * LF + LF); off.copyWithin(i * LP, n * LP, n * LP + LP); br.copyWithin(i * 8, n * 8, n * 8 + 8); i--; }
        continue;
      }
      d[o + 6] = life;
      d[o + 14] -= dt;
      if (d[o + 14] <= 0) { this._roll(i); d[o + 14] = 0.04; }
      const x0 = d[o], y0 = d[o + 1], z0 = d[o + 2], dx = d[o + 3] - x0, dy = d[o + 4] - y0, dz = d[o + 5] - z0;
      const len = hyp(dx, dz) || 1, px = -dz / len, pz = dx / len;
      const k = life / d[o + 7], a = d[o + 12] * d[o + 16] * Math.min(1, k * 2.5), w = d[o + 8] * (0.6 + 0.4 * k);
      const b = i * LP;
      let ax = x0 + px * off[b], az = z0 + pz * off[b], ay = y0;
      for (let s = 1; s < LP; s++) {
        const t = s / (LP - 1);
        const bx = x0 + dx * t + px * off[b + s], bz = z0 + dz * t + pz * off[b + s], by = y0 + dy * t + up3 * off[b + LP - 1 - s];
        const sl = hyp(bx - ax, bz - az), pt = up3 ? Math.atan2(by - ay, sl) : 0;
        Q.frame(3, (ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5, (up3 ? hyp(sl, by - ay) : sl) + w, w, Math.atan2(bz - az, bx - ax), d[o + 9], d[o + 10], d[o + 11], a, 0.32, 1, 1.5, 0, pt);
        ax = bx; ay = by; az = bz;
      }
      for (let j = 0; j < 2; j++) {
        const q = i * 8 + j * 4;
        if (!br[q + 3] || k < 0.45) continue;
        const s = br[q], t = s / (LP - 1);
        const sx = x0 + dx * t + px * off[b + s], sz = z0 + dz * t + pz * off[b + s];
        const ang = Math.atan2(dz, dx) + br[q + 1], bl = br[q + 2];
        const lift = up3 ? br[q + 1] * (j ? -1 : 1) * 0.8 : 0;   // the fork's climb
        Q.frame(3, sx + Math.cos(ang) * bl * 0.5, y0 + dy * t + up3 * off[b + LP - 1 - s] + Math.sin(lift) * bl * 0.5, sz + Math.sin(ang) * bl * 0.5, bl, w * 0.6, ang, d[o + 9], d[o + 10], d[o + 11], a * 0.7, 0.3, 1, 1.2, 0, lift);
      }
    }
    this.n = n;
  }
  clear() { this.n = 0; }
}

// ---------------------------------------------------------------- ribbons (6.5)
const RP = 24, RM = 20, _rib = new Float32Array((RP + 1) * 4); // points per ribbon; meta: 0 used 1 released 2 head 3 count 4 lastT 5 width 6-8 c0 9-11 c1 12 alpha 13 life 14-16 live head 17 low 18 hasHead 19 -
// In 3D mode position is the centre line and aTan = (tangent, half-width): the width turns to the eye here.
const R_VS = OWN_GLSL + `
attribute vec4 aCol; attribute float aSide; attribute vec4 aTan;
varying vec4 vCol; varying float vS; varying float vNear;
void main() {
  vCol = aCol; vS = aSide; vNear = 1.0;
  if (uFp > 0.5) {
    vec3 E = cameraPosition - position, sd = cross(aTan.xyz, E);
    float sl = length(sd), d = max(length(E), 1.0);
    sd = sl > 0.001 ? sd / sl : vec3(0.0);
    vec4 mv = viewMatrix * vec4(position + sd * (aSide * min(aTan.w, 0.03 * d)), 1.0);
    vNear = clamp((-mv.z - 24.0) / 150.0, 0.0, 1.0) * ownFade(position);
    gl_Position = projectionMatrix * mv;
    return;
  }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const R_FS = `
varying vec4 vCol; varying float vS; varying float vNear;
void main() {
  float e = 1.0 - vS * vS;
  float a = vCol.a * (0.25 + 0.75 * e) * vNear;
  gl_FragColor = vec4(mix(vCol.rgb, vec3(1.0), e * e * e * 0.4), a);
  #include <colorspace_fragment>
}`;

export class Ribbons {
  constructor(cap, U) {
    this.cap = cap; this.t = 0; this.used = 0; this.skipped = 0; this.nv = 0; this.ni = 0;
    this.pts = new Float32Array(cap * RP * 4);
    this.m = new Float32Array(cap * RM);
    const maxV = cap * (RP + 1) * 2;
    this.pos = new Float32Array(maxV * 3); this.col = new Float32Array(maxV * 4); this.side = new Float32Array(maxV);
    this.tan = new Float32Array(maxV * 4);   // 3D mode only (never uploaded in the classic view)
    this.idx = new Uint16Array(cap * RP * 6);
    const g = (this.geo = new THREE.BufferGeometry());
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    this.aSide = new THREE.BufferAttribute(this.side, 1).setUsage(THREE.DynamicDrawUsage);
    this.aTan = new THREE.BufferAttribute(this.tan, 4).setUsage(THREE.DynamicDrawUsage);
    this.aIdx = new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aCol', this.aCol); g.setAttribute('aSide', this.aSide); g.setAttribute('aTan', this.aTan); g.setIndex(this.aIdx);
    g.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({ uniforms: { uFp: FP3.uFp, uOwn: FP3.uOwn }, vertexShader: R_VS, fragmentShader: R_FS, transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.mesh.visible = false;
  }
  // A ribbon that follows a head you move each frame with head(). Colours: THREE.Color (head end, tail end).
  alloc(width, c0, c1, alpha = 1, life = 0.35, low = false) {
    if (this.used >= this.cap || (low && this.used >= this.cap * 0.85)) { this.skipped++; return -1; }
    const m = this.m;
    for (let h = 0; h < this.cap; h++) {
      const o = h * RM;
      if (m[o]) continue;
      m[o] = 1; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0; m[o + 4] = -1; m[o + 5] = width;
      m[o + 6] = c0.r; m[o + 7] = c0.g; m[o + 8] = c0.b; m[o + 9] = c1.r; m[o + 10] = c1.g; m[o + 11] = c1.b;
      m[o + 12] = alpha; m[o + 13] = life; m[o + 17] = low ? 1 : 0; m[o + 18] = 0;
      this.used++;
      return h;
    }
    return -1;
  }
  setWidth(h, w) { if (h >= 0) this.m[h * RM + 5] = w; }
  setStyle(h, c0, c1, life) {
    if (h < 0) return;
    const m = this.m, o = h * RM;
    m[o + 6] = c0.r; m[o + 7] = c0.g; m[o + 8] = c0.b; m[o + 9] = c1.r; m[o + 10] = c1.g; m[o + 11] = c1.b; m[o + 13] = life;
  }
  setAlpha(h, a) { if (h >= 0) this.m[h * RM + 12] = a; }
  head(h, x, y, z) {
    if (h < 0) return;
    const m = this.m, o = h * RM;
    if (!m[o] || m[o + 1]) return;
    y += FPX[0];
    m[o + 14] = x; m[o + 15] = y; m[o + 16] = z; m[o + 18] = 1;
    const cnt = m[o + 3];
    if (cnt > 0) {
      const p = (h * RP + m[o + 2]) * 4, P = this.pts;
      const dx = x - P[p], dz = z - P[p + 2];
      if (dx * dx + dz * dz < 144 && this.t - m[o + 4] < 0.03) return;
    }
    this._push(h, x, y, z, this.t);
  }
  // Push a stored point directly (a pre-built wake); t0 is its age in seconds.
  point(h, x, y, z, age = 0) { if (h >= 0 && this.m[h * RM]) this._push(h, x, y + FPX[0], z, this.t - age); }
  _push(h, x, y, z, t) {
    const m = this.m, o = h * RM, hd = (m[o + 2] + (m[o + 3] > 0 ? 1 : 0)) % RP, p = (h * RP + hd) * 4, P = this.pts;
    P[p] = x; P[p + 1] = y; P[p + 2] = z; P[p + 3] = t;
    m[o + 2] = hd; m[o + 3] = Math.min(RP, m[o + 3] + 1); m[o + 4] = this.t;
  }
  release(h) { if (h >= 0 && this.m[h * RM]) { this.m[h * RM + 1] = 1; this.m[h * RM + 18] = 0; } }
  update(dt) {
    this.t += dt;
    const m = this.m, P = this.pts, V = this.pos, C = this.col, S = this.side, I = this.idx, t = this.t, T = _rib, N = FPX[2] > 0 ? this.tan : null;
    let nv = 0, ni = 0;
    for (let h = 0; h < this.cap; h++) {
      const o = h * RM;
      if (!m[o]) continue;
      const life = m[o + 13];
      let cnt = m[o + 3];
      while (cnt > 0) { const tail = (h * RP + ((m[o + 2] - cnt + 1 + RP * 2) % RP)) * 4; if (t - P[tail + 3] < life) break; cnt--; }
      m[o + 3] = cnt;
      if (m[o + 1] && cnt === 0) { m[o] = 0; this.used--; continue; }
      // gather newest -> oldest into the scratch: x, y, z, age
      let k = 0;
      if (m[o + 18]) { T[0] = m[o + 14]; T[1] = m[o + 15]; T[2] = m[o + 16]; T[3] = 0; k = 1; }
      for (let j = 0; j < cnt; j++, k++) {
        const q = (h * RP + ((m[o + 2] - j + RP) % RP)) * 4;
        T[k * 4] = P[q]; T[k * 4 + 1] = P[q + 1]; T[k * 4 + 2] = P[q + 2]; T[k * 4 + 3] = t - P[q + 3];
      }
      if (k < 2) continue;
      let lx = 1, lz = 0;
      for (let j = 0; j < k; j++) {
        const a = j > 0 ? j - 1 : 0, b = j < k - 1 ? j + 1 : k - 1;
        let dx = T[a * 4] - T[b * 4], dz = T[a * 4 + 2] - T[b * 4 + 2], dl = hyp(dx, dz);
        if (dl < 1e-4) { dx = lx; dz = lz; dl = hyp(dx, dz) || 1; }
        lx = dx; lz = dz;
        const f = Math.min(1, T[j * 4 + 3] / life), w = m[o + 5] * 0.5 * (1 - f), sx = (-dz / dl) * w, sz = (dx / dl) * w;
        const r = m[o + 6] + (m[o + 9] - m[o + 6]) * f, g = m[o + 7] + (m[o + 10] - m[o + 7]) * f, bl = m[o + 8] + (m[o + 11] - m[o + 8]) * f;
        const al = m[o + 12] * (1 - f) ** 1.2, x = T[j * 4], y = T[j * 4 + 1], z = T[j * 4 + 2];
        const v3 = nv * 3, v4 = nv * 4;
        if (N) {
          V[v3] = V[v3 + 3] = x; V[v3 + 1] = V[v3 + 4] = y; V[v3 + 2] = V[v3 + 5] = z;
          N[v4] = N[v4 + 4] = dx; N[v4 + 1] = N[v4 + 5] = T[a * 4 + 1] - T[b * 4 + 1]; N[v4 + 2] = N[v4 + 6] = dz; N[v4 + 3] = N[v4 + 7] = w;
        } else { V[v3] = x + sx; V[v3 + 1] = y; V[v3 + 2] = z + sz; V[v3 + 3] = x - sx; V[v3 + 4] = y; V[v3 + 5] = z - sz; }
        C[v4] = r; C[v4 + 1] = g; C[v4 + 2] = bl; C[v4 + 3] = al; C[v4 + 4] = r; C[v4 + 5] = g; C[v4 + 6] = bl; C[v4 + 7] = al;
        S[nv] = -1; S[nv + 1] = 1;
        if (j > 0) { const a0 = nv - 2; I[ni] = a0; I[ni + 1] = a0 + 1; I[ni + 2] = nv; I[ni + 3] = a0 + 1; I[ni + 4] = nv + 1; I[ni + 5] = nv; ni += 6; }
        nv += 2;
      }
    }
    this.nv = nv; this.ni = ni;
  }
  upload() {
    const nv = this.nv, ni = this.ni;
    this.mesh.visible = ni > 0;
    this.geo.setDrawRange(0, ni);
    if (!ni) return;
    up(this.aPos, nv * 3); up(this.aCol, nv * 4); up(this.aSide, nv); up(this.aIdx, ni);
    if (FPX[2] > 0) up(this.aTan, nv * 4);
  }
  clear() { this.m.fill(0); this.used = 0; this.nv = 0; this.ni = 0; }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

// ---------------------------------------------------------------- debris (6.7)
const DF = 24; // 0-2 pos 3-5 vel 6-8 axis 9 spin 10 angle 11 scale 12 life 13 max 14-16 rgb 17 trail 18 trailT 19-21 stretch 22-23 -
// Bake a geometry into ToonLit's vertex format (position, normal, aColor sRGB bytes, aData, aInk) with its ink shell:
// the same triangles again with reversed winding and smooth outline normals (the direction from the centre, fine for
// the convex chunks and capsules used here). colourFn(x, y, z) -> hex string per vertex (default white).
export function bakeInked(src, colourFn = null, flat = true) {
  const g = src.index ? src.toNonIndexed() : src;
  const p = g.getAttribute('position'), sn = g.getAttribute('normal'), tri = p.count;
  const pos = new Float32Array(tri * 6), nrm = new Float32Array(tri * 6), ink = new Float32Array(tri * 2), col = new Uint8Array(tri * 8);
  for (let i = 0; i < tri; i++) { pos[i * 3] = p.getX(i); pos[i * 3 + 1] = p.getY(i); pos[i * 3 + 2] = p.getZ(i); }
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), cc = new THREE.Color();
  for (let i = 0; i < tri; i += 3) {
    a.fromArray(pos, i * 3); b.fromArray(pos, i * 3 + 3); c.fromArray(pos, i * 3 + 6);
    n.subVectors(b, a).cross(c.sub(a)).normalize();
    for (let k = 0; k < 3; k++) {
      if (flat || !sn) n.toArray(nrm, (i + k) * 3); else { nrm[(i + k) * 3] = sn.getX(i + k); nrm[(i + k) * 3 + 1] = sn.getY(i + k); nrm[(i + k) * 3 + 2] = sn.getZ(i + k); }
      const src3 = (i + [0, 2, 1][k]) * 3, dst = (tri + i + k) * 3;
      pos[dst] = pos[src3]; pos[dst + 1] = pos[src3 + 1]; pos[dst + 2] = pos[src3 + 2];
      a.fromArray(pos, src3).normalize().toArray(nrm, dst);
      ink[tri + i + k] = 1;
    }
  }
  for (let i = 0; i < tri * 2; i++) {
    cc.set(colourFn ? colourFn(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]) : '#ffffff');
    cc.convertLinearToSRGB();
    col[i * 4] = Math.round(cc.r * 255); col[i * 4 + 1] = Math.round(cc.g * 255); col[i * 4 + 2] = Math.round(cc.b * 255); col[i * 4 + 3] = 0;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('aColor', new THREE.BufferAttribute(col, 4, true));
  out.setAttribute('aData', new THREE.BufferAttribute(new Uint8Array(tri * 8), 4, true));
  out.setAttribute('aInk', new THREE.BufferAttribute(ink, 1));
  if (g !== src) g.dispose();
  return out;
}

// One flat-shaded shard: a squashed, lopsided octahedron.
function chunkGeo() {
  const base = new THREE.OctahedronGeometry(1, 0); // already non-indexed
  const p = base.getAttribute('position');
  const J = [[1.1, 0.1, 0.2], [-0.8, -0.05, 0.1], [0.15, 0.05, 0.9], [-0.1, -0.1, -0.75], [0.25, 0.55, -0.1], [-0.2, -0.45, 0.15]];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const v = J[x > 0.5 ? 0 : x < -0.5 ? 1 : z > 0.5 ? 2 : z < -0.5 ? 3 : y > 0.5 ? 4 : 5];
    p.setXYZ(i, v[0], v[1], v[2]);
  }
  const g = bakeInked(base);
  base.dispose();
  return g;
}

const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _ax = new THREE.Vector3();
export class Debris {
  constructor(cap) {
    this.cap = cap; this.n = 0; this.skipped = 0;
    this.d = new Float32Array(cap * DF);
    this.geo = chunkGeo();
    this.mat = new ToonLit({ flat: true, inkMax: 0.14 });
    const m = (this.mesh = new THREE.InstancedMesh(this.geo, this.mat, cap));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    m.count = 0; m.frustumCulled = false; m.visible = false;
    this.onTrail = null; // (x, y, z) => void: smoke puffs behind large chunks
  }
  // colour: THREE.Color (linear). stretch: 0 chunk, 1 plank (long and flat), 2 spike. trail: drag a smoke trail.
  spawn(x, y, z, vx, vy, vz, scale, life, colour, stretch = 0, trail = false) {
    if (this.n >= this.cap) { this.skipped++; return -1; }
    const i = this.n++, d = this.d, o = i * DF;
    d[o] = x; d[o + 1] = y + FPX[0]; d[o + 2] = z; d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz;
    _ax.set(fxSign(), fxSign(), fxSign()).normalize();
    d[o + 6] = _ax.x; d[o + 7] = _ax.y; d[o + 8] = _ax.z; d[o + 9] = fxRange(2, 8) * (fxRand() < 0.5 ? -1 : 1); d[o + 10] = fxRand() * 6.28;
    d[o + 11] = scale; d[o + 12] = life; d[o + 13] = life; d[o + 14] = colour.r; d[o + 15] = colour.g; d[o + 16] = colour.b;
    d[o + 17] = trail ? 1 : 0; d[o + 18] = 0;
    if (stretch === 1) { d[o + 19] = 2.4; d[o + 20] = 0.35; d[o + 21] = 0.7; }
    else if (stretch === 2) { d[o + 19] = 2.2; d[o + 20] = 0.6; d[o + 21] = 0.6; }
    else { d[o + 19] = 1; d[o + 20] = 0.75; d[o + 21] = 1; }
    return i;
  }
  update(dt) {
    const d = this.d, M = this.mesh.instanceMatrix.array, C = this.mesh.instanceColor.array;
    let n = this.n;
    const dr = Math.max(0, 1 - 0.4 * dt);
    for (let i = 0; i < n; i++) {
      const o = i * DF;
      const life = d[o + 12] - dt;
      if (life <= 0) { n--; if (i < n) { d.copyWithin(o, n * DF, n * DF + DF); i--; } continue; }
      d[o + 12] = life;
      d[o + 3] *= dr; d[o + 4] *= dr; d[o + 5] *= dr;
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt; d[o + 10] += d[o + 9] * dt;
      const sc = d[o + 11] * Math.min(1, life / 0.5);
      if (d[o + 17] && this.onTrail && (d[o + 18] -= dt) <= 0) { d[o + 18] = 0.05; this.onTrail(d[o], d[o + 1], d[o + 2], sc); }
      _q.setFromAxisAngle(_ax.set(d[o + 6], d[o + 7], d[o + 8]), d[o + 10]);
      _m4.compose(_v.set(d[o], d[o + 1], d[o + 2]), _q, _s.set(sc * d[o + 19], sc * d[o + 20], sc * d[o + 21]));
      _m4.toArray(M, i * 16);
      C[i * 3] = d[o + 14]; C[i * 3 + 1] = d[o + 15]; C[i * 3 + 2] = d[o + 16];
    }
    this.n = n;
  }
  upload() {
    const n = this.n, m = this.mesh;
    m.count = n; m.visible = n > 0;
    if (!n) return;
    markRange(m.instanceMatrix, n * 16); markRange(m.instanceColor, n * 3);
  }
  clear() { this.n = 0; }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.mesh.dispose(); }
}

// ---------------------------------------------------------------- decals (6.7)
// Stored in ship-local coordinates (lx forward, lz starboard, sim units) and re-projected every frame.
// kind: 0 dent (Q~ dark disc + faint pale rim), 1 scar (hot Q+ streak cooling into a Q~ soot streak), 2 + glyph index (Q~ glyph).
const DCF = 16; // 0 ship 1 lx 2 lz 3 y 4 rot 5 size 6 kind 7 life 8 max 9-11 rgb 12 born
const DENT = new THREE.Color('#1a1622'), PALE = new THREE.Color('#cfd6e6'), HOT = new THREE.Color('#ffb46b'), SOOT = new THREE.Color('#2a2430');
export class Decals {
  constructor(cap = 64) { this.cap = cap; this.n = 0; this.seq = 0; this.d = new Float32Array(cap * DCF); }
  add(shipId, lx, lz, y, rot, size, kind, life, colour = null) {
    const d = this.d;
    let i = -1, count = 0, oldest = -1, oldestB = Infinity;
    for (let k = 0; k < this.n; k++) if (d[k * DCF] === shipId) { count++; if (d[k * DCF + 12] < oldestB) { oldestB = d[k * DCF + 12]; oldest = k; } }
    if (count >= 6) i = oldest;
    else if (this.n < this.cap) i = this.n++;
    else return -1;
    const o = i * DCF;
    d[o] = shipId; d[o + 1] = lx; d[o + 2] = lz; d[o + 3] = y; d[o + 4] = rot; d[o + 5] = size; d[o + 6] = kind; d[o + 7] = life; d[o + 8] = life;
    const c = colour || PALE; d[o + 9] = c.r; d[o + 10] = c.g; d[o + 11] = c.b; d[o + 12] = this.seq++;
    return i;
  }
  update(dt, lookup, QA, QP) {
    const d = this.d;
    let n = this.n;
    for (let i = 0; i < n; i++) {
      const o = i * DCF;
      const s = lookup(d[o]);
      const life = d[o + 7] - dt;
      if (life <= 0 || !s || s.alive === false) { n--; if (i < n) { d.copyWithin(o, n * DCF, n * DCF + DCF); i--; } continue; }
      d[o + 7] = life;
      const c = Math.cos(s.a), sn = Math.sin(s.a), lx = d[o + 1], lz = d[o + 2];
      const x = s.x + lx * c - lz * sn, z = s.y + lx * sn + lz * c, y = d[o + 3], rot = s.a + d[o + 4], sz = d[o + 5];
      const k = 1 - life / d[o + 8], fade = Math.min(1, (life / d[o + 8]) * 4), kind = d[o + 6];
      if (kind === 0) {
        QA.frame(6, x, y, z, sz, sz * 0.8, rot, DENT.r, DENT.g, DENT.b, 0.45 * fade, 0.35, 1);
        QP.frame(1, x, y + 0.2, z, sz * 1.1, sz * 0.9, rot, PALE.r, PALE.g, PALE.b, 0.18 * fade, 0.08, 1);
      } else if (kind === 1) {
        const hot = Math.max(0, 1 - k / 0.4);
        QA.frame(3, x, y, z, sz, sz * 0.28, rot, SOOT.r, SOOT.g, SOOT.b, 0.5 * fade * (1 - hot * 0.5), 0.3, 1);
        if (hot > 0) QP.frame(3, x, y + 0.2, z, sz, sz * 0.3, rot, HOT.r, HOT.g, HOT.b, 0.9 * hot, 0.25, 1);
      } else QA.frame(12, x, y, z, sz, sz, rot, d[o + 9], d[o + 10], d[o + 11], 0.9 * fade, kind - 2, 1);
    }
    this.n = n;
  }
  clear() { this.n = 0; }
}
