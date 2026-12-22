// Space backdrop (60 §1): L0 sky dome, L1 nebula floor, L2-L4 parallax star layers, L5 speed motes. Six draw calls.
//
// Exports
//   SkyLayer          scene layer (90 8.2). new SkyLayer(parent) adds its six objects to `parent` (the THREE.Scene).
//     build(w)        nothing depends on the world; kept for the layer contract.
//     sync(w, simDt, fxDt, cam)   per frame, no allocation. Reads w.player (speed, afterT, ramT) for the motes only.
//                     Every layer positions itself in its vertex shader from the camera actually used to render
//                     (cameraPosition and viewMatrix), so it follows the game camera, shake, the preview and the
//                     gallery's orbit cameras with no per-frame CPU work. SHARED.uTime must be advanced (light.tick).
//     setFp(on)       3D mode's sky, built the first time it is asked for (build and sync call it from w.fp): L1 to L5 look
//                     down on a plane and are empty at eye level, so they are hidden and three layers take over that
//                     are right in every direction: a painted dome (a galactic band and clouds in the colours of the
//                     part of the system the crew is in), 2,900 stars on it (four sizes, twinkle, animal constellations in thin
//                     lines) and space dust in a box that wraps round the camera, drawn out into streaks by the ship's
//                     speed. Four draw calls per pane against classic's six.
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

// ================================================================ 3D MODE
// The dome's data (NoColorSpace; the shader colours it): r = cloud density, g = hue (0 the zone's first colour, 1 its
// second), b = the galactic band's light, a = the dust lanes that eat into it. u runs round the horizon, v from the nadir up.
const BAND = [0.34, 0.80, -0.50]; // the band's pole: the band crosses the horizon at a slant and passes well above it
function bakeDome3() {
  const W = 1024, H = 512, data = new Uint8Array(W * H * 4), l = Math.hypot(...BAND), bx = BAND[0] / l, by = BAND[1] / l, bz = BAND[2] / l;
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let j = 0; j < H; j++) {
    const th = ((j + 0.5) / H - 0.5) * Math.PI, y = Math.sin(th), c = Math.cos(th);
    for (let i = 0; i < W; i++) {
      const ph = ((i + 0.5) / W) * Math.PI * 2, x = -Math.cos(ph) * c, z = Math.sin(ph) * c; // three's sphere
      const wx = noise3(x * 1.7 + 3, y * 1.7 + 8, z * 1.7 + 5) - 0.5, wy = noise3(x * 1.7 + 31, y * 1.7 + 18, z * 1.7 + 25) - 0.5;
      const n = fbm3(x * 2.1 + wx * 1.5 + 7, y * 3.0 + wy * 1.5 + 7, z * 2.1 + wx + 7, 4);
      const d = x * bx + y * by + z * bz + wy * 0.22;
      const band = Math.exp(-(d * d) / 0.045), core = Math.exp(-(d * d) / 0.008);
      const lane = ss(0.50, 0.66, fbm3(x * 4.3 + 40, y * 4.3 + 12, z * 4.3 + 21, 3)) * Math.exp(-(d * d) / 0.02);
      const cloud = ss(0.46, 0.78, n);
      const o = (j * W + i) * 4;
      data[o] = srgbByte(cloud * (0.75 + 0.25 * band)); data[o + 1] = srgbByte(ss(0.3, 0.7, noise3(x * 1.3 + 60, y * 1.3 + 61, z * 1.3 + 62)));
      data[o + 2] = srgbByte(0.55 * band * (0.45 + 0.9 * n) + 0.45 * core * n); data[o + 3] = srgbByte(1 - lane);
    }
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.colorSpace = THREE.NoColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true;
  return t;
}
const DOME3_VS = `
varying vec2 vUv; varying vec3 vD;
void main(){ vUv = uv; vD = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position * 1000.0, 1.0); }`;
const DOME3_FS = `
uniform sampler2D uMap, uDetail; uniform vec3 uA, uB; uniform float uTime;
varying vec2 vUv; varying vec3 vD;
void main(){
  vec4 m = texture2D(uMap, vUv);
  float d1 = texture2D(uDetail, vUv * vec2(7.0, 3.5) + uTime * 0.0004).r, d2 = texture2D(uDetail, vUv * vec2(19.0, 9.5)).r;
  float fine = 0.62 * d1 + 0.38 * d2;
  float up = vD.y;
  vec3 c = mix(vec3(0.0038, 0.0048, 0.0200), vec3(0.0066, 0.0090, 0.0400), smoothstep(-0.7, 0.5, up));   // deep indigo, a touch lighter above
  float cloud = m.r * (0.35 + 1.1 * fine);
  c += mix(uA, uB, m.g) * cloud * cloud * 1.25;                                                         // clouds in the zone's two colours
  float band = m.b * m.b * (0.35 + 1.25 * fine) * m.a;
  c += band * mix(vec3(0.075, 0.040, 0.300), vec3(0.330, 0.120, 0.330), smoothstep(0.25, 0.85, m.b)) * 1.2; // the galactic band, violet with a rosy core
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.0011;            // hides banding in the dark
  gl_FragColor = vec4(max(c, 0.0), 1.0);
  #include <colorspace_fragment>
}`;
const STAR3_VS = `
attribute vec4 aLook;   // rgb (linear, brightness folded in), twinkle rate
attribute vec3 aMore;   // size in px of a 518 px pane, phase, 1 for a four-point sparkle
uniform float uBufH, uTime;
varying vec3 vC; varying float vA, vSp;
void main(){
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position * 1000.0, 1.0);
  gl_Position.z = gl_Position.w * 0.999999;   // at the far plane: transparent things draw after the opaque ones, so depth hides them
  float big = smoothstep(1.6, 3.4, aMore.x), s = aMore.x * uBufH / 518.0;
  float tw = sin(uTime * aLook.w + aMore.y) * sin(uTime * aLook.w * 0.37 + aMore.y * 2.1);
  gl_PointSize = max(1.25, s * (1.0 + 0.16 * big * tw));
  vC = aLook.rgb * min(1.0, s * s / 1.5); vA = 1.0 + (0.12 + 0.26 * big) * tw; vSp = aMore.z;
}`;
const STAR3_FS = `
varying vec3 vC; varying float vA, vSp;
void main(){
  vec2 p = gl_PointCoord - 0.5; float r = length(p) * 2.0, a;
  if (vSp > 0.5) a = (max(1.0 - abs(p.x) * 16.0, 0.0) * (1.0 - abs(p.y) * 2.0) + max(1.0 - abs(p.y) * 16.0, 0.0) * (1.0 - abs(p.x) * 2.0)) * 0.8 + exp(-20.0 * r * r) + 0.10 * (1.0 - smoothstep(0.0, 0.9, r));
  else a = 1.0 - smoothstep(0.35, 1.0, r);
  if (a <= 0.003) discard;
  gl_FragColor = vec4(vC * a * vA, 1.0);
  #include <colorspace_fragment>
}`;
const LINE3_VS = `
void main(){ gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position * 1000.0, 1.0); gl_Position.z = gl_Position.w * 0.999999; }`;
const LINE3_FS = `
uniform vec3 uCol;
void main(){ gl_FragColor = vec4(uCol, 1.0);
  #include <colorspace_fragment>
}`;
// Space dust: specks in a box of side uBox that wraps round the camera (so they stand still in the world), drawn as
// quads from the speck back along the ship's motion: dots at rest, streaks at speed.
const DUST3_VS = `
attribute vec4 aSeed;   // xyz in the box (0..1), w size and brightness
uniform float uBox, uPxWorld, uLen; uniform vec3 uVel;
varying vec2 vQ; varying float vA;
void main(){
  vec3 q = mod(aSeed.xyz * uBox - cameraPosition + 0.5 * uBox, uBox) - 0.5 * uBox;
  float d = length(q);
  vec3 tail = uVel * uLen, dir = normalize(tail + vec3(1e-4, 0.0, 0.0));
  vec3 side = cross(dir, normalize(q)); side /= max(length(side), 1e-3);
  float w = max(0.22 + 0.5 * aSeed.w, 0.62 * uPxWorld * d);
  vec3 p = q + tail * (position.y - 0.5) + dir * w * (position.y - 0.5) * 2.0 + side * w * position.x * 2.0;
  vQ = position.xy * 2.0;
  vA = (1.0 - smoothstep(0.30, 0.48, d / uBox)) * smoothstep(12.0, 60.0, d) * (0.35 + 0.65 * aSeed.w) * min(1.0, (0.22 + 0.5 * aSeed.w) / (0.35 * w) + 0.25);
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * p, 1.0);
}`;
const DUST3_FS = `
uniform vec3 uCol; uniform float uAlpha; varying vec2 vQ; varying float vA;
void main(){
  float a = (1.0 - smoothstep(0.2, 1.0, abs(vQ.x))) * (1.0 - smoothstep(0.5, 1.0, abs(vQ.y))) * vA * uAlpha;
  if (a <= 0.003) discard;
  gl_FragColor = vec4(uCol * a, 1.0);
  #include <colorspace_fragment>
}`;
// Constellations: the seven worlds' animals, each a handful of stars joined by thin lines. at = [turn round the horizon,
// height above it] in radians, r = half its width; points in its own square (x right, y up), lines by point number.
const CONSTELLATIONS = [
  { at: [0.35, 0.36], r: 0.17, p: [[-0.7, 0.9], [-0.75, 0.1], [-0.4, -0.6], [0.4, -0.6], [0.75, 0.1], [0.7, 0.9], [0.3, 0.45], [-0.3, 0.45]], l: [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 0] },                     // the Cat
  { at: [1.45, 0.42], r: 0.19, p: [[-0.35, 1.1], [-0.55, 0.3], [-0.5, -0.45], [0, -0.75], [0.5, -0.45], [0.55, 0.3], [0.35, 1.1], [0.12, 0.35], [-0.12, 0.35]], l: [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 0] }, // the Bunny
  { at: [2.5, 0.31], r: 0.20, p: [[-1, 0.8], [-0.8, -0.1], [0, -0.9], [0.8, -0.1], [1, 0.8], [0.35, 0.35], [-0.35, 0.35]], l: [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 0] },                                                   // the Fox
  { at: [-2.75, 0.45], r: 0.18, p: [[-0.8, 0.85], [-0.85, 0], [-0.45, -0.75], [0.45, -0.75], [0.85, 0], [0.8, 0.85], [0, 0.45], [0, -0.1]], l: [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 0, 6, 7] },                          // the Owl
  { at: [-1.75, 0.34], r: 0.18, p: [[-0.85, 0.65], [-0.8, 0], [-0.45, -0.65], [0.45, -0.65], [0.8, 0], [0.85, 0.65], [0.45, 0.7], [0, 0.6], [-0.45, 0.7]], l: [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 0] },      // the Bear
  { at: [-0.75, 0.40], r: 0.21, p: [[-1, -0.3], [-0.2, 0.05], [0.5, 0.1], [1, 0.5], [0.35, -0.35], [-0.3, -0.45], [-0.25, 0.6]], l: [0, 1, 1, 2, 2, 3, 2, 4, 4, 5, 5, 0, 1, 6] },                                              // the Rocket
];
const STARS3 = [ // share, size range, brightness range, twinkle range
  { n: 1750, size: [1.1, 1.6], bright: [0.35, 0.75], tw: [0.5, 1.6] },
  { n: 860, size: [1.5, 2.4], bright: [0.50, 0.95], tw: [0.6, 2.0] },
  { n: 190, size: [2.5, 3.9], bright: [0.80, 1.0], tw: [0.8, 2.6] },
  { n: 34, size: [13, 21], bright: [0.65, 1.0], tw: [0.7, 1.6], sparkle: 1 },
];
const COLS3 = [['#dbe6ff', 0.50], ['#9fc4ff', 0.16], ['#ffe2b0', 0.16], ['#ffb98a', 0.06], ['#ffc8e8', 0.07], ['#b8ffe6', 0.05]];
// The nebula colours of ZONES as linear colours: [outer edge, first, second].
const ZONE3 = ZONES.slice(0, 6).map((z) => [z[0], new THREE.Color(z[1]).multiplyScalar(z[3] * 2.4), new THREE.Color(z[2]).multiplyScalar(z[3] * 2.4)]);

class Sky3 {
  constructor() {
    this.g = new THREE.Group(); this.g.name = 'sky3'; this.g.visible = false;
    this.tex = bakeDome3();
    this.alpha = 0; this.placed = false;
    const add = (o, order) => { o.renderOrder = order; o.frustumCulled = false; this.g.add(o); return o; };
    this.dome = add(new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({
      vertexShader: DOME3_VS, fragmentShader: DOME3_FS, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
      uniforms: { uMap: { value: this.tex }, uDetail: { value: detailTexture() }, uTime: SHARED.uTime, uA: { value: ZONE3[4][1].clone() }, uB: { value: ZONE3[4][2].clone() } },
    })), -100);
    this._stars(add);
    this._dust(add);
  }
  _stars(add) {
    const rnd = mulberry(31337), col = new THREE.Color(), pos = [], look = [], more = [], lines = [];
    const l = Math.hypot(...BAND), put = (x, y, z, hex, br, tw, size, sp) => {
      col.set(hex); pos.push(x, y, z); look.push(col.r * br, col.g * br, col.b * br, tw); more.push(size, rnd() * 6.28, sp);
    };
    const pick = () => { let u = rnd(); for (const [h, share] of COLS3) { if (u < share) return h; u -= share; } return COLS3[0][0]; };
    const mixr = (r) => r[0] + rnd() * (r[1] - r[0]);
    for (const S of STARS3) for (let i = 0; i < S.n; i++) {
      let x, y, z;
      for (let k = 0; k < 12; k++) { // even over the sphere, thicker along the band
        y = rnd() * 2 - 1; const a = rnd() * Math.PI * 2, c = Math.sqrt(1 - y * y); x = Math.cos(a) * c; z = Math.sin(a) * c;
        const d = (x * BAND[0] + y * BAND[1] + z * BAND[2]) / l;
        if (rnd() < 0.3 + 0.7 * Math.exp(-(d * d) / 0.05)) break;
      }
      put(x, y, z, pick(), mixr(S.bright), mixr(S.tw), mixr(S.size), S.sparkle ? 1 : 0);
    }
    for (const C of CONSTELLATIONS) {
      const ca = Math.cos(C.at[0]), sa = Math.sin(C.at[0]), P = C.p.map(([u, v]) => {
        const h = C.at[1] + 0.08 + v * C.r * 0.8, a = C.at[0] + (u * C.r * 0.8) / Math.cos(h), c = Math.cos(h);
        return [Math.cos(a) * c, Math.sin(h), Math.sin(a) * c];
      });
      for (const q of P) put(q[0], q[1], q[2], '#e8f0ff', 0.9, 1.2, 3.3, 0);
      for (let i = 0; i < C.l.length; i += 2) { // each line stops short of its stars
        const a = P[C.l[i]], b = P[C.l[i + 1]], s = 0.09;
        for (const t of [s, 1 - s]) lines.push(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('aLook', new THREE.BufferAttribute(new Float32Array(look), 4));
    g.setAttribute('aMore', new THREE.BufferAttribute(new Float32Array(more), 3));
    const lit = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true };
    add(new THREE.Points(g, new THREE.ShaderMaterial({ ...lit, vertexShader: STAR3_VS, fragmentShader: STAR3_FS, uniforms: { uBufH: SHARED.uBufH, uTime: SHARED.uTime } })), -95);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(lines), 3));
    add(new THREE.LineSegments(lg, new THREE.ShaderMaterial({ ...lit, vertexShader: LINE3_VS, fragmentShader: LINE3_FS, uniforms: { uCol: { value: new THREE.Color('#7f9be0').multiplyScalar(0.12) } } })), -96);
  }
  _dust(add) {
    const N = 420, rnd = mulberry(8086), base = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry(), seed = new Float32Array(N * 4);
    for (let i = 0; i < N * 4; i++) seed[i] = rnd();
    g.index = base.index; g.setAttribute('position', base.attributes.position);
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4)); g.instanceCount = N;
    this.dustU = { uBox: { value: 1500 }, uPxWorld: SHARED.uPxWorld, uLen: { value: 0.03 }, uVel: { value: new THREE.Vector3() }, uCol: { value: new THREE.Color('#b9c9ff') }, uAlpha: { value: 0 } };
    this.dust = add(new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: DUST3_VS, fragmentShader: DUST3_FS, uniforms: this.dustU, side: THREE.DoubleSide,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true,
    })), -55);
  }
  // The clouds take the colours of the part of the system the crew is in; the dust follows the ship's speed.
  sync(w, dt) {
    const p = w && w.player, d = p ? Math.sqrt(p.x * p.x + p.y * p.y) : 9000, U = this.dome.material.uniforms;
    let i = 0;
    while (i < ZONE3.length - 1 && d > ZONE3[i][0]) i++;
    const k = this.placed ? Math.min(1, dt * 0.5) : 1;
    U.uA.value.lerp(ZONE3[i][1], k); U.uB.value.lerp(ZONE3[i][2], k);
    this.placed = true;
    const live = p && p.alive !== false, vx = live ? p.vx || 0 : 0, vy = live ? p.vy || 0 : 0, sp = Math.sqrt(vx * vx + vy * vy);
    const rush = live && (p.afterT > 0 || p.ramT > 0) ? 1 : 0, want = Math.min(0.85, 0.30 + sp / 420) + 0.25 * rush;
    this.alpha += (want - this.alpha) * Math.min(1, dt * 4);
    this.dustU.uAlpha.value = this.alpha;
    this.dustU.uVel.value.set(vx, 0, vy);
    this.dustU.uLen.value += ((rush ? 0.16 : 0.055) - this.dustU.uLen.value) * Math.min(1, dt * 5);
  }
  dispose() { for (const o of this.g.children) { o.geometry.dispose(); o.material.dispose(); } this.tex.dispose(); }
}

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
    this.fp = false; this.sky3 = null;   // 3D mode's sky (setFp)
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

  build(w) { this.setFp(!!(w && w.fp)); }

  setFp(on) {
    if (this.dead || on === this.fp) return;
    this.fp = on;
    if (on && !this.sky3) { this.sky3 = new Sky3(); this.parent.add(this.sky3.g); }
    for (const o of this.objs) o.visible = !on;
    this.motes.visible = false; this.moteA = 0;
    if (this.sky3) { this.sky3.g.visible = on; this.sky3.placed = false; }
  }

  sync(w, simDt, fxDt) {
    if (this.dead) return;
    if (!(fxDt > 0)) fxDt = 0;
    if (w && !!w.fp !== this.fp) this.setFp(!!w.fp);
    if (this.fp) { this.sky3.sync(w, fxDt); return; }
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
    if (this.sky3) { this.parent.remove(this.sky3.g); this.sky3.dispose(); this.sky3 = null; }
  }
}
