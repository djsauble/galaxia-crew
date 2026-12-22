// Space backdrop (60 §1): L0 sky dome, L1 nebula floor, L2-L4 parallax star layers, L5 speed motes. Six draw calls.
//
// Exports
//   SkyLayer          scene layer (90 8.2). new SkyLayer(parent) adds its six objects to `parent` (the THREE.Scene).
//     build(w)        nothing depends on the world; kept for the layer contract.
//     sync(w, simDt, fxDt, cam)   per frame, no allocation. Reads w.player (speed, afterT, ramT) for the motes only.
//                     Every layer positions itself in its vertex shader from the camera actually used to render
//                     (cameraPosition and viewMatrix), so it follows the game camera, shake, the preview and the
//                     gallery's orbit cameras with no per-frame CPU work. SHARED.uTime must be advanced (light.tick).
//     event(ev)       unused.
//     dispose()       removes and frees everything it made (the shared detail texture stays; it is a singleton).
//   detailTexture()   the 256 x 256 tileable greyscale noise (period 8, NoColorSpace, repeat wrap), baked once on first
//                     use and shared with the sun, the belt and the beams (60 1.3).
//   noise3(x, y, z), fbm3(x, y, z, oct), noise2(x, y), mulberry(seed)   CPU noise and PRNG for bakes (render-only).
//   STAR_LAYERS       the layer table (depth, tile, count) for the gallery's stats.
import * as THREE from '../../vendor/three.module.min.js';
import { SHARED, GLSL } from './light.js';

// ---------------------------------------------------------------- CPU noise (bakes only)
export function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const PERM = new Uint8Array(512);
{ const r = mulberry(7177), p = []; for (let i = 0; i < 256; i++) p.push(i); for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]; }
const sm = (t) => t * t * (3 - 2 * t);
const h3 = (x, y, z) => PERM[(PERM[(PERM[x & 255] + y) & 255] + z) & 255] / 255;
export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = sm(x - xi), fy = sm(y - yi), fz = sm(z - zi);
  const X = xi & 255, Y = yi & 255, Z = zi & 255;
  const a = h3(X, Y, Z) + (h3(X + 1, Y, Z) - h3(X, Y, Z)) * fx, b = h3(X, Y + 1, Z) + (h3(X + 1, Y + 1, Z) - h3(X, Y + 1, Z)) * fx;
  const c = h3(X, Y, Z + 1) + (h3(X + 1, Y, Z + 1) - h3(X, Y, Z + 1)) * fx, d = h3(X, Y + 1, Z + 1) + (h3(X + 1, Y + 1, Z + 1) - h3(X, Y + 1, Z + 1)) * fx;
  const e = a + (b - a) * fy, f = c + (d - c) * fy;
  return e + (f - e) * fz;
}
export function fbm3(x, y, z, oct = 3) {
  let s = 0, amp = 0.5, tot = 0;
  for (let o = 0; o < oct; o++) { s += amp * noise3(x, y, z); tot += amp; x = x * 2.03 + 17.1; y = y * 2.03 + 3.3; z = z * 2.03 + 9.7; amp *= 0.5; }
  return s / tot;
}
const h2 = (x, y) => PERM[(PERM[x & 255] + y) & 255] / 255;
// period > 0 makes it tile with that lattice period
export function noise2(x, y, period = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = sm(x - xi), fy = sm(y - yi);
  let x0 = xi, y0 = yi, x1 = xi + 1, y1 = yi + 1;
  if (period) { x0 = ((x0 % period) + period) % period; x1 = ((x1 % period) + period) % period; y0 = ((y0 % period) + period) % period; y1 = ((y1 % period) + period) % period; }
  const a = h2(x0 & 255, y0 & 255), b = h2(x1 & 255, y0 & 255), c = h2(x0 & 255, y1 & 255), d = h2(x1 & 255, y1 & 255);
  const e = a + (b - a) * fx, f = c + (d - c) * fx;
  return e + (f - e) * fy;
}

// ---------------------------------------------------------------- textures
let _detail = null;
export function detailTexture() {
  if (_detail) return _detail;
  const N = 256, data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = (i / N) * 8, v = (j / N) * 8;
    const n = 0.5 * noise2(u, v, 8) + 0.27 * noise2(u * 2, v * 2, 16) + 0.15 * noise2(u * 4, v * 4, 32) + 0.08 * noise2(u * 8, v * 8, 64);
    const g = Math.max(0, Math.min(255, Math.round(((n - 0.5) * 1.7 + 0.5) * 255)));
    const k = (j * N + i) * 4; data[k] = data[k + 1] = data[k + 2] = g; data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  return (_detail = t);
}

const srgbByte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
const hexRGB = (hex) => { const n = parseInt(hex.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

// L0: soft indigo sky with a galactic band and specks (sRGB maths, the canvas colours of 60 1.2).
function bakeDome() {
  const W = 1024, H = 512, data = new Uint8Array(W * H * 4);
  const c0 = hexRGB('#060818'), c1 = hexRGB('#0b1030'), cb = hexRGB('#1a1f52'), cv = hexRGB('#3a2a6e');
  const bl = Math.hypot(0.57, 0.35, 0.74), bx = 0.57 / bl, by = 0.35 / bl, bz = 0.74 / bl;
  for (let j = 0; j < H; j++) {
    const th = (1 - (j + 0.5) / H) * Math.PI, st = Math.sin(th), ct = Math.cos(th);
    for (let i = 0; i < W; i++) {
      const ph = ((i + 0.5) / W) * Math.PI * 2;
      // sphere direction, then the dome's rotateZ(PI / 2): (x, y, z) -> (-y, x, z)
      const dx = -ct, dy = -Math.cos(ph) * st, dz = Math.sin(ph) * st;
      const n = fbm3(dx * 2.2 + 5, dy * 2.2 + 5, dz * 2.2 + 5, 3);
      const dot = dx * bx + dy * by + dz * bz, b = Math.exp(-(dot * dot) / 0.18);
      const nn = Math.min(1, Math.max(0, (n - 0.3) * 2.2));
      let r = c0[0] + (c1[0] - c0[0]) * nn, g = c0[1] + (c1[1] - c0[1]) * nn, bb = c0[2] + (c1[2] - c0[2]) * nn;
      if (b > 0.01) {
        const m = b * (0.5 + 0.5 * fbm3(dx * 5 + 2, dy * 5 + 2, dz * 5 + 2, 2)), v = b * Math.max(0, nn - 0.55);
        r += cb[0] * m + cv[0] * v; g += cb[1] * m + cv[1] * v; bb += cb[2] * m + cv[2] * v;
      }
      const k = (j * W + i) * 4; data[k] = srgbByte(r); data[k + 1] = srgbByte(g); data[k + 2] = srgbByte(bb); data[k + 3] = 255;
    }
  }
  // No one-texel specks: the dome is magnified about 5x under the game camera and they would blur into grey blobs.
  // The star layers carry every point of light.
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true;
  return t;
}

// L1: world-anchored nebula, colour-zoned by distance from the sun (60 1.3). Covers world +-17,000.
const ZONES = [ // [outer edge, hueA, hueB, peak]
  [1800, '#ffb44a', '#ff7a3d', 0.22],
  [5000, '#c2457a', '#7a3fb0', 0.18],
  [6300, '#1f8f8a', '#2a56c8', 0.16],
  [7700, '#b5532e', '#6b2a1e', 0.18],
  [12000, '#5b2a9d', '#2a3fa8', 0.16],
  [14500, '#6fa8d8', '#6fa8d8', 0.07],
  [Infinity, '#000000', '#000000', 0],
];
function zoneAt(d, outA, outB) {
  // blend over +-600 u at each boundary
  let z = 0; while (d > ZONES[z][0]) z++;
  let w0 = 1, z2 = z;
  const lo = z > 0 ? ZONES[z - 1][0] : -1e9, hi = ZONES[z][0];
  if (d - lo < 600 && z > 0) { z2 = z - 1; w0 = 0.5 + 0.5 * ((d - lo) / 600); }
  else if (hi - d < 600) { z2 = z + 1; w0 = 0.5 + 0.5 * ((hi - d) / 600); }
  const A = hexRGB(ZONES[z][1]), B = hexRGB(ZONES[z][2]), A2 = hexRGB(ZONES[z2][1]), B2 = hexRGB(ZONES[z2][2]);
  const p = ZONES[z][3] * w0 + ZONES[z2][3] * (1 - w0);
  for (let q = 0; q < 3; q++) { outA[q] = A[q] * w0 + A2[q] * (1 - w0); outB[q] = B[q] * w0 + B2[q] * (1 - w0); }
  return p;
}
function bakeNebula() {
  const N = 512, data = new Uint8Array(N * N * 4), A = [0, 0, 0], B = [0, 0, 0], wisp = hexRGB('#1f6f8f');
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = ((i + 0.5) / N - 0.5) * 34000, z = ((j + 0.5) / N - 0.5) * 34000, d = Math.hypot(x, z);
    const peak = zoneAt(d, A, B);
    const px = x / 5200, pz = z / 5200;
    const wx = px + 0.6 * (noise2(px * 1.3 + 11, pz * 1.3 + 3) + 0.5 * noise2(px * 2.6 + 5, pz * 2.6 + 9) - 0.75);
    const wz = pz + 0.6 * (noise2(px * 1.3 + 41, pz * 1.3 + 17) + 0.5 * noise2(px * 2.6 + 23, pz * 2.6 + 31) - 0.75);
    const f = 0.5 * noise2(wx * 2, wz * 2) + 0.27 * noise2(wx * 4 + 3, wz * 4 + 7) + 0.15 * noise2(wx * 8 + 1, wz * 8 + 5) + 0.08 * noise2(wx * 16, wz * 16);
    const t = Math.min(1, Math.max(0, (f - 0.35) / 0.45)), dens = t * t * (3 - 2 * t);
    const hue = noise2(px * 1.7 + 70, pz * 1.7 + 70);
    const hmix = Math.min(1, Math.max(0, (hue - 0.35) * 3.3));
    const fade = 1 - Math.min(1, Math.max(0, (d - 13500) / 3000));
    let r = A[0] + (B[0] - A[0]) * hmix, g = A[1] + (B[1] - A[1]) * hmix, b = A[2] + (B[2] - A[2]) * hmix;
    if (d > 7700 && d < 12000 && hue > 0.72) { const k = (hue - 0.72) * 3; r += (wisp[0] - r) * k; g += (wisp[1] - g) * k; b += (wisp[2] - b) * k; }
    const k = peak * dens * fade * 1.35, o = (j * N + i) * 4;
    data[o] = srgbByte(r * k); data[o + 1] = srgbByte(g * k); data[o + 2] = srgbByte(b * k); data[o + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- shaders
// The point where the camera's centre ray meets the plane y (the gallery's orbit cameras get a clamped answer).
const CAM_FOCUS = `vec2 camFocus(float y){
  vec3 dir = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  float dy = min(dir.y, -0.08);
  float t = min((cameraPosition.y - y) / -dy, 40000.0);
  return cameraPosition.xz + dir.xz * t;
}\n`;

const DOME_VS = `
varying vec2 vUv;
${CAM_FOCUS}
void main(){
  vUv = uv;
  vec2 f = camFocus(0.0);
  float ax = f.y * 2.5e-5, az = -f.x * 2.5e-5;          // 2% of plane speed
  vec3 p = position;
  float cz = cos(az), sz = sin(az); p = vec3(cz * p.x - sz * p.y, sz * p.x + cz * p.y, p.z);
  float cx = cos(ax), sx = sin(ax); p = vec3(p.x, cx * p.y - sx * p.z, sx * p.y + cx * p.z);
  gl_Position = projectionMatrix * (viewMatrix * vec4(cameraPosition + p * 1000.0, 1.0));
}`;
const DOME_FS = `
uniform sampler2D uMap; varying vec2 vUv;
void main(){ gl_FragColor = vec4(texture2D(uMap, vUv).rgb, 1.0);
  #include <colorspace_fragment>
}`;

const NEB_VS = `
varying vec3 vW;
void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * (viewMatrix * wp); }`;
const NEB_FS = `
uniform sampler2D uNeb, uDetail; uniform float uTime, uGain;
varying vec3 vW;
void main(){
  vec2 tc = (vW.xz + vec2(0.0, 4030.0)) / 34000.0 + 0.5;
  float d = texture2D(uDetail, vW.xz / 2600.0 + uTime * vec2(0.0015, 0.0009)).r;
  float d2 = texture2D(uDetail, vW.xz / 7300.0 - uTime * vec2(0.0006, 0.0011)).r;
  vec3 rgb = texture2D(uNeb, tc).rgb * (0.4 + 0.62 * d + 0.3 * d2) * uGain;
  gl_FragColor = vec4(rgb, 1.0);
  #include <colorspace_fragment>
}`;

const STAR_VS = `
attribute vec4 aLook;   // rgb (linear, brightness folded in), twinkle rate
attribute vec2 aMore;   // size in px, phase (+10 when the star is a 4-point sparkle)
uniform float uT, uY, uBufH, uTime;
varying vec3 vC; varying float vA, vSp;
${CAM_FOCUS}
void main(){
  vec2 c = camFocus(uY);
  vec2 q = mod(position.xz - c + 0.5 * uT, uT) - 0.5 * uT;
  float edge = max(abs(q.x), abs(q.y)) / uT;
  float fade = 1.0 - smoothstep(0.36, 0.48, edge);
  vec4 mv = viewMatrix * vec4(c.x + q.x, uY + position.y, c.y + q.y, 1.0);
  gl_Position = projectionMatrix * mv;
  vSp = step(9.0, aMore.y);
  float ph = aMore.y - vSp * 10.0;
  float tw = 0.8 + 0.2 * sin(uTime * aLook.w + ph);
  gl_PointSize = max(1.0, aMore.x * uBufH / 720.0);
  vC = aLook.rgb; vA = fade * tw;
}`;
const STAR_FS = `
varying vec3 vC; varying float vA, vSp;
void main(){
  vec2 p = gl_PointCoord - 0.5;
  float r = length(p) * 2.0, a;
  if (vSp > 0.5) a = (max(1.0 - abs(p.x) * 9.0, 0.0) + max(1.0 - abs(p.y) * 9.0, 0.0)) * (1.0 - r) + smoothstep(0.45, 0.0, r);
  else a = 1.0 - smoothstep(0.55, 1.0, r);
  if (a <= 0.003) discard;
  gl_FragColor = vec4(vC * a * vA, 1.0);
  #include <colorspace_fragment>
}`;

const MOTE_VS = `
attribute vec2 aMore;
uniform float uT, uY, uBufH;
varying float vA;
${CAM_FOCUS}
void main(){
  vec2 c = camFocus(uY);
  vec2 q = mod(position.xz - c + 0.5 * uT, uT) - 0.5 * uT;
  float edge = max(abs(q.x), abs(q.y)) / uT;
  vA = (1.0 - smoothstep(0.36, 0.48, edge)) * aMore.y;
  gl_Position = projectionMatrix * (viewMatrix * vec4(c.x + q.x, uY + position.y, c.y + q.y, 1.0));
  gl_PointSize = max(1.0, aMore.x * uBufH / 720.0);
}`;
const MOTE_FS = `
uniform vec3 uCol; uniform float uAlpha; varying float vA;
void main(){
  float r = length(gl_PointCoord - 0.5) * 2.0, a = (1.0 - smoothstep(0.4, 1.0, r)) * vA * uAlpha;
  if (a <= 0.003) discard;
  gl_FragColor = vec4(uCol * a, 1.0);
  #include <colorspace_fragment>
}`;

// ---------------------------------------------------------------- the layer
export const STAR_LAYERS = [
  { name: 'far', n: 2200, T: 36000, y: -9000, size: [1.0, 1.6], bright: [0.35, 0.7], sparkle: 0, order: -80 },
  { name: 'mid', n: 1800, T: 18000, y: -3500, size: [1.4, 2.4], bright: [0.5, 0.9], sparkle: 0, order: -70 },
  { name: 'near', n: 680, T: 9600, y: -1200, size: [2.0, 3.4], bright: [0.7, 1.0], sparkle: 0.12, order: -60 },
];
const STAR_COLS = [['#cfe0ff', 0.6], ['#ffe2b0', 0.2], ['#ffc8e8', 0.12], ['#c8ffe6', 0.08]];

export class SkyLayer {
  constructor(parent) {
    this.parent = parent;
    this.objs = [];
    this.moteA = 0;
    const add = (o, order) => { o.renderOrder = order; o.frustumCulled = false; parent.add(o); this.objs.push(o); return o; };

    // L0 dome
    this.domeTex = bakeDome();
    const domeGeo = new THREE.SphereGeometry(1, 48, 24).rotateZ(Math.PI / 2);
    add(new THREE.Mesh(domeGeo, new THREE.ShaderMaterial({
      vertexShader: DOME_VS, fragmentShader: DOME_FS, uniforms: { uMap: { value: this.domeTex } },
      side: THREE.BackSide, depthTest: false, depthWrite: false,
    })), -100);

    // L1 nebula floor
    this.nebTex = bakeNebula();
    const nebGeo = new THREE.PlaneGeometry(50000, 44000).rotateX(-Math.PI / 2);
    this.neb = add(new THREE.Mesh(nebGeo, new THREE.ShaderMaterial({
      vertexShader: NEB_VS, fragmentShader: NEB_FS,
      uniforms: { uNeb: { value: this.nebTex }, uDetail: { value: detailTexture() }, uTime: SHARED.uTime, uGain: { value: 1 } },
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true,
    })), -90);
    this.neb.position.set(0, -6500, -5500);

    // L2-L4 stars
    const rnd = mulberry(90210), col = new THREE.Color();
    this.stars = STAR_LAYERS.map((L, li) => {
      const pos = new Float32Array(L.n * 3), look = new Float32Array(L.n * 4), more = new Float32Array(L.n * 2);
      for (let i = 0; i < L.n; i++) {
        pos[i * 3] = rnd() * L.T; pos[i * 3 + 1] = (rnd() - 0.5) * 300 * (li + 1); pos[i * 3 + 2] = rnd() * L.T;
        let u = rnd(), hex = STAR_COLS[0][0];
        for (const [h, share] of STAR_COLS) { if (u < share) { hex = h; break; } u -= share; }
        col.set(hex);
        const sp = rnd() < L.sparkle;
        const br = L.bright[0] + rnd() * (L.bright[1] - L.bright[0]);
        look[i * 4] = col.r * br; look[i * 4 + 1] = col.g * br; look[i * 4 + 2] = col.b * br; look[i * 4 + 3] = 0.6 + rnd() * 1.8;
        more[i * 2] = sp ? 5 + rnd() * 2 : L.size[0] + rnd() * (L.size[1] - L.size[0]);
        more[i * 2 + 1] = rnd() * 6.28 + (sp ? 10 : 0);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aLook', new THREE.BufferAttribute(look, 4));
      g.setAttribute('aMore', new THREE.BufferAttribute(more, 2));
      return add(new THREE.Points(g, new THREE.ShaderMaterial({
        vertexShader: STAR_VS, fragmentShader: STAR_FS,
        uniforms: { uT: { value: L.T }, uY: { value: L.y }, uBufH: SHARED.uBufH, uTime: SHARED.uTime },
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true,
      })), L.order);
    });

    // L5 speed motes (above the plane)
    const MN = 230, mpos = new Float32Array(MN * 3), mmore = new Float32Array(MN * 2);
    for (let i = 0; i < MN; i++) {
      mpos[i * 3] = rnd() * 4800; mpos[i * 3 + 1] = 40 + rnd() * 120; mpos[i * 3 + 2] = rnd() * 4800;
      mmore[i * 2] = 1.5 + rnd(); mmore[i * 2 + 1] = 0.6 + rnd() * 0.4;
    }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(mpos, 3));
    mg.setAttribute('aMore', new THREE.BufferAttribute(mmore, 2));
    this.moteMat = new THREE.ShaderMaterial({
      vertexShader: MOTE_VS, fragmentShader: MOTE_FS,
      uniforms: { uT: { value: 4800 }, uY: { value: 0 }, uBufH: SHARED.uBufH, uCol: { value: new THREE.Color('#9fb4ff') }, uAlpha: { value: 0 } },
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true,
    });
    this.motes = add(new THREE.Points(mg, this.moteMat), -55);
    this.motes.visible = false;
  }

  build() {}

  sync(w, simDt, fxDt) {
    if (this.dead) return;
    if (!(fxDt > 0)) fxDt = 0;
    const p = w && w.player;
    let want = 0;
    if (p && p.alive !== false) {
      const sp = Math.hypot(p.vx || 0, p.vy || 0);
      want = (p.afterT > 0 || p.ramT > 0) ? 0.5 : Math.min(0.35, Math.max(0, (sp - 120) / 300));
    }
    this.moteA += (want - this.moteA) * Math.min(1, fxDt * 4);
    this.moteMat.uniforms.uAlpha.value = this.moteA;
    this.motes.visible = this.moteA > 0.004;
  }

  event() {}

  dispose() {
    this.dead = true;
    for (const o of this.objs) { this.parent.remove(o); o.geometry.dispose(); o.material.dispose(); }
    this.objs.length = 0;
    this.domeTex.dispose(); this.nebTex.dispose();
  }
}
