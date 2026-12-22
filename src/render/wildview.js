// The five wild worlds (91 §5): small empty planets, each one joke in one colour, with three places to explore.
//
//   Mossball   a green pompom under toadstools, with one sleepy giant of a mushroom
//   Puddle     all sea, and a very large rubber duck
//   Crumble    a biscuit with a bite out of it, and a cactus in a cowboy hat
//   Brrr       blue ice under fresh snow, and a snowman in two scarves
//   Grumble    dark crust over glowing cracks, with a cross face that slides round to look at you
//
// Exports
//   WildView   one world's models. bodies.js makes them and keeps them in BodyLayer.wilds (never in its `planets`).
//     new WildView(p, layer, kit)   p: a body of w.wilds { id, name, look, color, accent, radius, orbitR, x, y, sites };
//                layer: BodyLayer (its glow batch); kit: the helpers of bodies.js this file shares (WILD_KIT there)
//     root       'wild:' + id, at (x, -0.3 R, y) like every planet, so the flight plane cuts it at the same height
//     setFp(on)  3D mode. Places, hero and dressing stand differently for the two cameras. Classic looks down on the
//                globe, so each place leans up the screen and faces the camera, like the planets' faces do. In 3D the
//                crew flies past at the flight plane, so the places sit lower, stand upright and face outward: the side
//                they are scanned from. The bearing of a place is the sim's own (site.ang) in both.
//     update(w, dt, layer)   once per frame while visible; allocates nothing
//     squish     1 = just bumped into (BodyLayer.event)
//     dispose()
//
// A place has three looks, read from the sim's site every frame: not explored (raw), explored (fin: always with the
// crew's gold star flag, and something put right, lit up or tidied away) and "again" (a crate of supplies has turned up).
// When a place becomes explored the new look pops up in a ring of stars.
//
// Budgets as built: 10 to 12 draw calls and 16,000 to 24,000 triangles per world in view (Grumble the least, Mossball the
// most), up to 15 calls and 26,000 with a parcel hopping on all three places; glows not counted (they go through the
// layer's one batch). No two worlds are ever in view together (91 §5), and none with a planet.
//
// Frame of a place: local y is up, z is its front (toward the crew), x is right, and 1 unit is the world's radius R.
import * as THREE from '../../vendor/three.module.min.js';
import { Bake, tint } from './shipkit.js';
import { SHARED, GLSL, ToonLit, INK } from './light.js';
import { mulberry, fbm3, detailTexture } from './sky.js';

const TAU = Math.PI * 2;
const V3 = THREE.Vector3;
const RAW = 1, FIN = 2, AGAIN = 3; // when a part or a glow shows (0: always)
const LOOKS = { moss: 0, ocean: 1, desert: 2, ice: 3, lava: 4 };

// Classic's camera (camera.js): it looks down from +z. C points at it, U is up on the screen.
const C = new V3(0, 0.85, 0.527).normalize(), U = new V3(0, 0.527, -0.85).normalize();

// scratch: update() allocates no objects
const _a = new V3(), _b = new V3(), _col = new THREE.Color();
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const fr = (x) => x - Math.floor(x);
const ease = (k) => k * k * (3 - 2 * k);
// one hop per period: 0 at rest, up to 1
const hop = (t, every, len) => { const k = (t % every) / len; return k < 1 ? Math.sin(k * Math.PI) : 0; };

const PARTY = ['#ff7ac8', '#ffd34d', '#5ad1ff', '#7dff8a', '#c7a6ff', '#ff9a5c'].map((h) => new THREE.Color(h));

// ---------------------------------------------------------------- the ground
const GROUND_VS = `
attribute float aInk;
uniform float uPxWorld, uInkPx, uTime, uR;
varying vec3 vW, vN, vO; varying float vInk;
void main(){
  vec3 lp = position;
#if LOOK == 1
  vec3 q = normalize(position);                                 // the sea never lies still
  lp += q * uR * 0.007 * (sin(q.x * 9.0 + uTime * 1.3) + sin(q.z * 11.0 - uTime * 1.1) + sin(q.y * 8.0 + uTime * 0.9));
#endif
  vec4 wp = modelMatrix * vec4(lp, 1.0), mv = viewMatrix * wp;
  vec3 nW = normalize(mat3(modelMatrix) * normal);
  if (aInk > 0.5) mv.xyz += normalize(mat3(viewMatrix) * nW) * min(uInkPx * uPxWorld * -mv.z, 2.6);
  gl_Position = projectionMatrix * mv;
  vW = wp.xyz; vN = nW; vO = position; vInk = aInk;
}`;
const GROUND_FS = `
uniform vec3 uKeyDir, uSunPos, uSunCol, uInkColor, uRim, uSite[3], uDone;
uniform float uTime, uR;
varying vec3 vW, vN, vO; varying float vInk;
${GLSL.ramp3soft}${GLSL.noise}
void main(){
  if (vInk > 0.5) {
    gl_FragColor = vec4(uInkColor, 1.0);
  } else {
  vec3 P = normalize(vO), N = normalize(vN), c; float emit = 0.0, gloss = 0.0;
#if LOOK == 1
  // the sea: three flat blues with foam where they meet, and glitter
  vec3 q = P * 4.2 + vec3(uTime * 0.05, uTime * 0.09, -uTime * 0.04);
  float h = noise3(q) * 0.62 + noise3(q * 2.3 + 4.0 - uTime * 0.11) * 0.38;
  c = mix(vec3(0.030, 0.205, 0.500), vec3(0.055, 0.360, 0.720), smoothstep(0.40, 0.43, h));
  c = mix(c, vec3(0.125, 0.560, 0.860), smoothstep(0.55, 0.575, h));
  float edge = noise3(P * 13.0 + uTime * 0.2);
  c = mix(c, vec3(0.80, 0.95, 1.0), smoothstep(0.018, 0.010, abs(h - 0.575 - 0.03 * edge)) * smoothstep(0.35, 0.5, edge));
  gloss = 1.0;
  for (int i = 0; i < 3; i++) {                                 // rings of ripples round everything that floats
    float an = acos(clamp(dot(P, uSite[i]), -1.0, 1.0));
    float k = an * 26.0 - uTime * 1.6;
    c = mix(c, vec3(0.70, 0.92, 1.0), smoothstep(0.80, 0.90, sin(k)) * (1.0 - smoothstep(0.30, 0.52, an)) * 0.75);
  }
  { // the plughole pulls the sea round it: fast until somebody has looked after the plug
    vec3 S = uSite[2], e1 = normalize(cross(S, vec3(0.31, 0.2, 0.93))), e2 = cross(S, e1);
    float an = acos(clamp(dot(P, S), -1.0, 1.0)), th = atan(dot(P, e2), dot(P, e1));
    float sw = sin(th * 4.0 + log(an + 0.02) * 9.0 + uTime * mix(4.2, 1.0, uDone.z));
    float ring = 1.0 - smoothstep(0.36, 0.44, an);
    vec3 s = mix(vec3(0.020, 0.120, 0.360), vec3(0.45, 0.82, 0.98), smoothstep(-0.05, 0.12, sw));
    c = mix(c, s, ring * mix(1.0, 0.55, uDone.z));
  }
#elif LOOK == 2
  // a biscuit: golden, browner toward the baked edge, pricked and crumbly; the bite shows the pale inside
  float n = noise3(P * 5.0), f = noise3(P * 23.0), g = noise3(P * 37.0 + 5.0);
  c = mix(vec3(0.760, 0.440, 0.160), vec3(0.870, 0.560, 0.240), smoothstep(0.42, 0.50, n));
  c = mix(c, vec3(0.560, 0.270, 0.080), smoothstep(0.02, 0.10, -P.y - 0.32 + 0.12 * n));
  float dune = sin((P.x * 0.7 + P.y * 1.6 + P.z * 0.5) * 34.0 + noise3(P * 3.0) * 9.0);
  c *= 1.0 - 0.16 * smoothstep(0.72, 0.86, dune) * smoothstep(0.40, 0.55, noise3(P * 2.2 + 9.0));
  c = mix(c, vec3(0.930, 0.680, 0.360), smoothstep(0.66, 0.78, f) * 0.8);
  c = mix(c, vec3(0.560, 0.290, 0.100), smoothstep(0.72, 0.84, g) * 0.55);
  vec3 inn = mix(vec3(0.960, 0.790, 0.490), vec3(0.830, 0.560, 0.270), smoothstep(0.52, 0.60, noise3(vO / uR * 15.0)));
  inn = mix(inn, vec3(1.0, 0.93, 0.74), smoothstep(0.66, 0.70, noise3(vO / uR * 27.0)));
  float deep = 1.0 - length(vO) / uR;                           // a thin dark crust, then the crumb
  c = mix(c, mix(vec3(0.520, 0.240, 0.070), inn, smoothstep(0.050, 0.062, deep)), smoothstep(0.014, 0.020, deep));
  { // the echo runs out over the sand in rings
    float an = acos(clamp(dot(P, uSite[2]), -1.0, 1.0)), k = an * 22.0 - uTime * mix(3.4, 1.8, uDone.z);
    vec3 r = mix(vec3(0.45, 0.20, 0.10), 0.55 + 0.45 * cos(6.2832 * (floor(k / 6.2832) * 0.21 + vec3(0.0, 0.33, 0.67))), uDone.z);
    c = mix(c, r, smoothstep(0.72, 0.84, sin(k)) * smoothstep(0.24, 0.30, an) * (1.0 - smoothstep(0.42, 0.66, an)) * 0.85);
  }
#elif LOOK == 3
  // ice in flat facets, with snow lying on everything that faces up
  N = normalize(cross(dFdx(vW), dFdy(vW)));
  float n = noise3(P * 6.0), tone = noise3(P * 2.4 + 3.0) + 0.25 * dot(N, normalize(vec3(0.6, 0.2, -0.7)));
  c = mix(vec3(0.085, 0.330, 0.640), vec3(0.200, 0.560, 0.840), smoothstep(0.30, 0.62, tone));
  c = mix(c, vec3(0.470, 0.800, 0.960), smoothstep(0.66, 0.74, tone));
  float line = P.y + 0.42 * noise3(P * 3.1 + 1.0) + 0.05 * noise3(P * 19.0);
  float snow = smoothstep(0.745, 0.765, line);
  c = mix(c, vec3(0.070, 0.270, 0.560), smoothstep(0.69, 0.74, line) * (1.0 - snow) * 0.7);
  c = mix(c, mix(vec3(0.92, 0.96, 1.0), vec3(0.56, 0.76, 0.95), smoothstep(0.50, 0.56, noise3(P * 4.4 + 8.0))), snow);
  N = normalize(mix(N, normalize(vN), snow));                   // snow is soft
  gloss = 1.0 - snow;
  float tw = noise3(P * 60.0);
  c += vec3(0.6) * step(0.90, tw) * step(0.80, sin(uTime * 2.0 + tw * 400.0)) * snow;
#elif LOOK == 4
  // crust over a fire: thin cracks above, a glowing belly below; a slow beat runs through them
  float n = noise3(P * 3.1 + 2.0), n2 = noise3(P * 6.4 + 7.0), low = smoothstep(-0.10, -0.80, P.y);
  float v = min(abs(n - 0.5), 0.72 * abs(n2 - 0.5) + 0.014), w = 0.020 + 0.075 * low;
  float beat = 0.75 + 0.25 * sin(uTime * 1.7 + P.y * 7.0 + n * 6.0);
  vec3 crust = mix(vec3(0.150, 0.055, 0.070), vec3(0.255, 0.095, 0.085), smoothstep(0.44, 0.52, noise3(P * 9.0)));
  crust = mix(crust, vec3(0.390, 0.150, 0.095), smoothstep(0.060, 0.0, v - w));
  emit = 1.0 - smoothstep(w * 0.78, w, v);
  c = mix(crust, mix(vec3(1.0, 0.20, 0.035), vec3(1.0, 0.72, 0.16), smoothstep(w * 0.62, w * 0.18, v)) * (0.85 + 0.5 * beat), emit);
#else
  c = vec3(0.3, 0.6, 0.2);
#endif
  vec3 V = normalize(cameraPosition - vW);
  vec3 lit = c * mix(ramp3soft(dot(N, uKeyDir)), vec3(1.0), 0.22);  // a little fill light: a wild world is a cheerful place
  lit *= 1.0 + uSunCol * smoothstep(0.10, 0.20, dot(N, normalize(uSunPos - vW)));
  if (gloss > 0.0) { float s = max(dot(reflect(-uKeyDir, N), V), 0.0); lit += vec3(0.85, 0.95, 1.0) * smoothstep(0.955, 0.975, s) * gloss * 0.55; }
  float nv = max(dot(N, V), 0.0);
  lit += uRim * pow(1.0 - nv, 3.0) * 0.55;
  gl_FragColor = vec4(mix(lit, c, emit), 1.0);
  }
  #include <colorspace_fragment>
}`;
function groundMat(look, R, rim) {
  return new THREE.ShaderMaterial({
    vertexShader: GROUND_VS, fragmentShader: GROUND_FS, defines: { LOOK: LOOKS[look] ?? 0 },
    uniforms: {
      uKeyDir: SHARED.uKeyDir, uSunPos: SHARED.uSunPos, uSunCol: SHARED.uSunCol, uTime: SHARED.uTime, uPxWorld: SHARED.uPxWorld, uInkPx: SHARED.uInkPx,
      uInkColor: { value: new THREE.Color(INK) }, uRim: { value: new THREE.Color(rim) }, uR: { value: R },
      uSite: { value: [new V3(0, 1, 0), new V3(0, 1, 0), new V3(0, 1, 0)] }, uDone: { value: new V3() },
    },
  });
}
// A globe whose radius comes from shape(x, y, z, out): out.r in units of R.
// The ink outline is a coarser copy (line) of the same skin turned inside out, so ground and outline are one draw call.
function groundGeo(base, line, R, shape) {
  const nb = base.attributes.position.count, n = nb + line.attributes.position.count, o = { r: 1 };
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), K = new Float32Array(n);
  const p = new V3(), t1 = new V3(), t2 = new V3(), a = new V3(), b = new V3(), c = new V3(), at = (d, out) => { o.r = 1; shape(d.x, d.y, d.z, o); return out.copy(d).multiplyScalar(o.r); };
  for (let i = 0; i < n; i++) {
    const ink = i >= nb; p.fromBufferAttribute(ink ? line.attributes.position : base.attributes.position, ink ? i - nb : i).normalize();
    // the normal from the shape itself (three close points), so the seam of the sphere never shows
    t1.set(-p.z, 0, p.x); if (t1.lengthSq() < 1e-6) t1.set(1, 0, 0); t1.normalize(); t2.crossVectors(p, t1);
    at(b.copy(p).addScaledVector(t1, 0.012).normalize(), b); at(c.copy(p).addScaledVector(t2, 0.012).normalize(), c); at(p, a);
    if (ink && o.r < 0.95) a.multiplyScalar(0.9);                 // no outline down in a hole: it would poke out of the wall
    b.sub(a); c.sub(a); b.cross(c).normalize(); if (b.dot(p) < 0) b.negate();
    P[i * 3] = a.x * R; P[i * 3 + 1] = a.y * R; P[i * 3 + 2] = a.z * R; N[i * 3] = b.x; N[i * 3 + 1] = b.y; N[i * 3 + 2] = b.z;
    K[i] = ink ? 1 : 0;
  }
  const I = [], ix = (g, k) => (g.index ? g.index.getX(k) : k), cnt = (g) => (g.index ? g.index.count : g.attributes.position.count);
  for (let k = 0; k < cnt(base); k++) I.push(ix(base, k));
  for (let k = 0; k < cnt(line); k += 3) I.push(nb + ix(line, k), nb + ix(line, k + 2), nb + ix(line, k + 1));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('aInk', new THREE.BufferAttribute(K, 1));
  g.setIndex(I);
  return g;
}

// Glass and ice blocks: colour from the bake, its emit byte is how solid the middle is, and the edges are bright.
const GLASS_VS = `
attribute vec4 aColor; varying vec3 vCol, vN, vW; varying float vA;
${GLSL.s2l}
void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vA = aColor.a; vW = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vCol = s2l(aColor.rgb); gl_Position = projectionMatrix * (viewMatrix * wp); }`;
const GLASS_FS = `
uniform vec3 uKeyDir; varying vec3 vCol, vN, vW; varying float vA;
void main(){
  vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
  float nv = abs(dot(N, V)), e = pow(1.0 - nv, 2.2), s = smoothstep(0.978, 0.986, max(dot(reflect(-uKeyDir, N), V), 0.0));
  gl_FragColor = vec4(vCol * (0.75 + 0.5 * max(dot(N, uKeyDir), 0.0)) + vec3(0.7) * e * 0.5 + vec3(s), clamp(vA + e * 0.65 + s, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

let MATS = null;
function mats() {
  return (MATS ||= {
    toon: new ToonLit({ inkMax: 1.7, sway: 3.2, swayAxis: [0, 1, 0], swayFreq: 4.2, emit: 1.15 }), // sway: singing, hopping, bobbing
    cloth: new ToonLit({ inkMax: 1.3, sway: 5, swayAxis: [0, 0, 1], swayFreq: 3.1 }),
    glass: new THREE.ShaderMaterial({ vertexShader: GLASS_VS, fragmentShader: GLASS_FS, transparent: true, depthWrite: false, uniforms: { uKeyDir: SHARED.uKeyDir } }),
  });
}

// The kit's bake at its coarser tessellation, but with every outline asked for (at 'play' the kit drops the thin ones).
class Toy extends Bake {
  constructor() { super('play'); }
  part(geo, m, col, o) { return super.part(geo, m, col, o && o.ink === 1 ? { ...o, ink: 2 } : o); }
}

// ---------------------------------------------------------------- small models, all in units of R
const N0 = { ink: 0 }, SW = { sway: 1 };
const G = {
  big: new THREE.SphereGeometry(1, 16, 10), ball: new THREE.SphereGeometry(1, 11, 7), small: new THREE.SphereGeometry(1, 8, 5), bead: new THREE.SphereGeometry(1, 6, 4), dome: new THREE.SphereGeometry(1, 9, 3, 0, TAU, 0, Math.PI / 2),
  rock: new THREE.DodecahedronGeometry(1, 0), gem: new THREE.OctahedronGeometry(1, 0), cone: new THREE.ConeGeometry(1, 1, 9), cone5: new THREE.ConeGeometry(1, 1, 5),
};
const X = (x, y, z, sx = 1, sy = sx, sz = sx, rx = 0, ry = 0, rz = 0) =>
  new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(sx, sy, sz));
// a ball with as many corners as its size deserves
const round = (r) => (r > 0.19 ? G.big : r > 0.09 ? G.ball : r > 0.034 ? G.small : G.bead);
const ball = (b, x, y, z, rx, ry, rz, col, o) => b.part(round(Math.max(rx, ry, rz)), X(x, y, z, rx, ry, rz, o?.rot?.[0], o?.rot?.[1], o?.rot?.[2]), col, o);
const bead = (b, x, y, z, r, col, o = N0) => b.part(round(r), X(x, y, z, r), col, o);
const rock = (b, x, y, z, sx, sy, sz, col, seed = 0, o) => b.part(G.rock, X(x, y, z, sx, sy, sz, seed * 1.7, seed * 2.9, seed), col, { ao: 0.3, ...o });
const stick = (b, x, y0, z, len, r, col, o) => b.cyl('y', x, y0 + len / 2, z, len, r, r, col, { seg: 7, ...o });

// the ground a place stands on: flat on top, with skirts deep enough to hide how far the place leans off the globe
const SKIRT = { moss: '#74bd62', ocean: '#cdb377', desert: '#dca35c', ice: '#a9d8f3', lava: '#4d2a33' };
function mound(b, rx, rz, col, skirt, top = 0.035) {
  const g = new THREE.LatheGeometry([[1.2, -0.3], [1.08, -0.12], [0.98, -0.01], [0.84, top], [0.001, top + 0.006]].map((q) => new THREE.Vector2(q[0], q[1])), 20);
  b.part(g, X(0, 0, 0, rx, 1, rz), col, { ink: 1, ao: 0, colorFn: (x, y) => (y < -0.2 ? skirt : null) }); g.dispose();
}
// a toadstool; face: 'sleep' | 'sing' | '' ; eyes look along +z
function toadstool(b, x, y, z, h, w, cap, o = {}) {
  const sw = o.sway || 0, k = { sway: sw, ink: o.ink ?? 2 }, lo = w < 0.072;
  b.push(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0);
  b.cyl('y', 0, h * 0.36, 0, h * 0.8, w * 0.36, w * 0.24, o.stem || '#fff3dc', { ...k, seg: lo ? 6 : 10 });
  b.lathe('y', 0, h * 0.62, 0, lo ? [[0.02 * w, 0.0], [w, 0.02 * h], [w * 0.76, h * 0.28], [0.001, h * 0.42]] : [[0.02 * w, 0.0], [w * 0.9, -0.02 * h], [w, 0.05 * h], [w * 0.86, h * 0.24], [w * 0.5, h * 0.38], [0.001, h * 0.42]], cap, { ...k, seg: lo ? 9 : 14, colorFn: (px, py) => (py < h * 0.01 ? '#ffd9bd' : null) });
  const dots = o.dots ?? 6;
  for (let i = 0; i < dots; i++) {
    const a = i * 2.4 + 0.4, q = i ? 0.66 : 0.12;
    b.part(lo ? G.gem : round(w * 0.17), X(Math.cos(a) * w * q, h * (0.62 + 0.425 - 0.2 * q * q), Math.sin(a) * w * q, w * 0.17, w * 0.09, w * 0.17, Math.sin(a) * q, 0, -Math.cos(a) * q), o.dot || '#fff8ea', { ink: 0, ao: 0, sway: sw });
  }
  if (o.face) {
    const e = w * 0.055, ez = w * 0.3, ey = h * 0.42;
    for (const s of [-1, 1]) {
      if (o.face === 'sleep') b.torus('z', s * w * 0.13, ey, ez, e * 1.3, e * 0.36, '#3a2530', { ink: 0, arc: Math.PI, seg: 8, rot: [0, 0, Math.PI], sway: sw });
      else b.part(lo ? G.gem : G.bead, X(s * w * 0.12, ey, ez, e * (lo ? 1.3 : 1)), '#2a2030', { ink: 0, sway: sw });
      if (!lo) ball(b, s * w * 0.2, ey - h * 0.08, ez * 0.9, e * 1.2, e * 0.8, e * 0.6, '#ff9db5', { ink: 0, ao: 0, sway: sw });
    }
    if (o.face === 'sing') b.part(lo ? G.gem : G.small, X(0, ey - h * 0.13, ez, e * 1.2, e * 1.5, e * 0.7), '#7a2036', { ink: 0, sway: sw });
    else b.torus('z', 0, ey - h * 0.1, ez, e * 0.9, e * 0.3, '#3a2530', { ink: 0, arc: Math.PI, seg: 6, rot: [0, 0, Math.PI], sway: sw });
  }
  b.pop();
}
// the crew was here: a gold star on a bright flag (every explored place has one, so a child can count them)
function starFlag(b, K, x, z, h = 0.36, y = 0) {
  stick(b, x, y - 0.03, z, h + 0.03, 0.009, '#f4efe4', { ink: 1 });
  bead(b, x, y + h + 0.012, z, 0.018, '#ffd34d', { ink: 1 });
  b.box(x + 0.09, y + h - 0.065, z, 0.17, 0.115, 0.008, '#e8447a', { ink: 1, sway: 0.35 });
  for (const s of [-1, 1]) b.part(K.STAR, X(x + 0.09, y + h - 0.065, z + s * 0.007, 0.043, 0.043, 0.02, s < 0 ? Math.PI : 0), '#ffe27a', { ink: 0, ao: 0, sway: 0.35, emit: 0.6 });
}
const fish = (b, x, y, z, s, col, ry = 0) => {
  b.push(x, y, z, 0, ry, 0, s);
  ball(b, 0, 0, 0, 0.1, 0.075, 0.05, col); b.part(G.cone, X(-0.12, 0, 0, 0.055, 0.08, 0.02, 0, 0, -Math.PI / 2), tint(col, 0.85), { ink: 1 });
  for (const q of [-1, 1]) { bead(b, 0.055, 0.02, q * 0.042, 0.022, '#ffffff'); bead(b, 0.066, 0.022, q * 0.056, 0.012, '#1c1a28'); }
  b.pop();
};
function crab(b, x, y, z, s, up = 0) {
  b.push(x, y, z, 0, 0, 0, s);
  ball(b, 0, 0.05, 0, 0.1, 0.06, 0.07, '#ff6b4a');
  for (const q of [-1, 1]) {
    stick(b, q * 0.035, 0.09, 0.04, 0.06, 0.009, '#ff6b4a', { ink: 1 }); bead(b, q * 0.035, 0.16, 0.045, 0.024, '#ffffff', { ink: 1 }); bead(b, q * 0.035, 0.162, 0.066, 0.012, '#1c1a28');
    ball(b, q * 0.14, 0.08 + up * 0.09, 0.03, 0.045, 0.04, 0.03, '#ff8060'); b.part(G.cone, X(q * 0.16, 0.13 + up * 0.1, 0.03, 0.03, 0.05, 0.02, 0, 0, -q * 0.5), '#ff8060', { ink: 1 });
    for (let i = 0; i < 3; i++) b.cyl('x', q * 0.11, 0.02, -0.03 + i * 0.03, 0.07, 0.008, 0.008, '#e0543a', { ink: 0, seg: 5, rot: [0, 0, q * -0.5] });
  }
  b.torus('z', 0, 0.05, 0.068, 0.025, 0.005, '#7a2018', { ink: 0, arc: Math.PI, seg: 6, rot: [0, 0, Math.PI] });
  b.pop();
}
function penguin(b, x, z, s, col = '#26304e', sway = 1, ry = 0) {
  const o = { sway }, p = { sway, ink: 0 };
  b.push(x, 0.03, z, 0, ry, 0, s);
  b.part(G.small, X(0, 0.12, 0, 0.075, 0.12, 0.07), col, o); b.part(G.small, X(0, 0.1, 0.022, 0.056, 0.09, 0.056), '#ffffff', p);
  for (const q of [-1, 1]) {
    b.part(G.gem, X(q * 0.026, 0.19, 0.058, 0.017), '#ffffff', p); b.part(G.gem, X(q * 0.026, 0.19, 0.07, 0.01), '#14121f', p);
    b.part(G.gem, X(q * 0.078, 0.115, 0, 0.018, 0.085, 0.036, 0, 0, q * 0.3), col, p); b.part(G.gem, X(q * 0.032, 0.006, 0.034, 0.034, 0.012, 0.05), '#ff9a2e', p);
  }
  b.part(G.cone5, X(0, 0.168, 0.084, 0.018, 0.05, 0.013, Math.PI / 2), '#ff9a2e', p);
  b.pop();
}
// a square cloth of n x n checks lying at y
function checks(b, x, y, z, size, n, c0, c1, ry = 0) {
  const s = size / n;
  b.push(x, y, z, 0, ry, 0);
  b.box(0, -0.006, 0, size * 1.03, 0.01, size * 1.03, c1, { ink: 1 });
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if ((i + j) % 2 === 0) b.box((i + 0.5) * s - size / 2, 0.001, (j + 0.5) * s - size / 2, s, 0.006, s, c0, { ink: 0, ao: 0 });
  b.pop();
}
function sock(b, x, y, z, s, col, stripe, o = {}) {
  b.push(x, y, z, 0, 0, 0, s);
  b.box(0, -0.07, 0, 0.06, 0.14, 0.02, col, { ink: 1, bevel: 0.008, ...o }); b.box(0.028, -0.135, 0, 0.115, 0.05, 0.02, col, { ink: 1, bevel: 0.01, ...o });
  b.box(0, -0.025, 0, 0.064, 0.02, 0.024, stripe, { ...o, ink: 0 }); b.box(0, -0.065, 0, 0.064, 0.014, 0.024, stripe, { ...o, ink: 0 });
  b.box(0, 0.006, 0, 0.012, 0.03, 0.03, '#e8c07a', { ...o, ink: 0 });
  b.pop();
}
function letterZ(b, x, y, z, s, col) {
  b.box(x, y + s, z, s * 1.6, s * 0.36, 0.01, col, N0); b.box(x, y - s, z, s * 1.6, s * 0.36, 0.01, col, N0); b.box(x, y, z, s * 0.36, s * 2.2, 0.01, col, { ink: 0, rot: [0, 0, -0.65] });
}

// ---------------------------------------------------------------- the fifteen places
// Each gets s (the record: s.glow, s.mover, s.glass, s.anim) and three bakes: b always, raw until explored, fin after.
const PLACES = {
  // Two enormous feet stick out of a cave, and whoever owns them is asleep.
  snore(s, b, raw, fin, K) {
    rock(b, 0, 0.1, -0.1, 0.27, 0.25, 0.2, '#8d8479', 1); rock(b, -0.2, 0.05, -0.04, 0.14, 0.13, 0.13, '#7b736e', 2); rock(b, 0.21, 0.05, -0.05, 0.13, 0.15, 0.13, '#9a9184', 3);
    ball(b, 0, 0.27, -0.12, 0.2, 0.09, 0.15, '#7cc46a', { ink: 1 }); ball(b, 0.19, 0.19, -0.07, 0.09, 0.05, 0.08, '#94d67f', { ink: 1 });
    ball(b, 0, 0.08, 0.06, 0.135, 0.15, 0.05, '#17111f', N0);
    for (let i = 0; i < 7; i++) { const a = (i / 6) * Math.PI; rock(b, Math.cos(a) * 0.155, 0.06 + Math.sin(a) * 0.165, 0.075, 0.042, 0.04, 0.04, i % 2 ? '#a79d90' : '#8d8479', i); }
    for (const q of [-1, 1]) {
      b.push(q * 0.062, 0.06, 0.13, -0.15, q * 0.22, q * -0.12);
      ball(b, 0, 0.03, 0, 0.056, 0.085, 0.036, '#9a7be0'); ball(b, 0, 0.022, 0.026, 0.034, 0.046, 0.018, '#d8c6ff', N0);
      for (let i = -1; i <= 1; i++) bead(b, i * 0.034, 0.115, 0.004, 0.024, '#9a7be0', { ink: 1 });
      b.pop();
    }
    for (const c of [raw, fin]) { stick(c, 0.29, -0.02, 0.08, 0.17, 0.012, '#8a5a34'); c.box(0.29, 0.17, 0.085, 0.15, 0.1, 0.018, '#e2b777', { ink: 1, bevel: 0.006 }); }
    letterZ(raw, 0.262, 0.165, 0.099, 0.022, '#7a2a3a'); letterZ(raw, 0.32, 0.18, 0.099, 0.014, '#7a2a3a');
    fin.part(K.HEART, X(0.29, 0.17, 0.1, 0.034, 0.034, 0.01), '#e8447a', N0);
    // somebody tucked him in
    checks(fin, 0, 0.055, 0.19, 0.24, 4, '#5ad1ff', '#f6fbff', 0.1); ball(fin, 0, 0.09, 0.09, 0.12, 0.05, 0.05, '#ffffff', { ink: 1 });
    stick(fin, -0.27, -0.02, 0.12, 0.19, 0.01, '#5a4636'); ball(fin, -0.27, 0.2, 0.12, 0.034, 0.042, 0.034, '#ffd98a', { emit: 1, ink: 1 }); s.glow('glow', -0.27, 0.2, 0.14, 0.34, '#ffb347', 0.8, FIN, 'flicker');
    starFlag(fin, K, -0.17, -0.1, 0.52);
    for (let i = 0; i < 3; i++) s.rise('zee', 0.02, 0.16, 0.12, 0.13, '#d9ecff', 0.95, 0, 0.42, 3.6, i / 3, 0.16);
    s.anim = (t) => { const k = Math.sin(t * 1.75); s.in.scale.set(1 - k * 0.012, 1 + k * 0.03, 1 - k * 0.012); };
  },
  // Rows of small mushrooms on logs, and a tall conductor with a twig.
  choir(s, b, raw, fin, K) {
    for (let i = 0; i < 3; i++) b.cyl('x', 0.05, 0.02 + i * 0.065, 0.06 - i * 0.105, 0.5 - i * 0.05, 0.05, 0.05, i % 2 ? '#8f6238' : '#a5743f', { seg: 9 });
    const cols = ['#ff7f9f', '#ffd34d', '#7cc8ff', '#c39bff', '#ff9a5c'];
    let n = 0;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 5 - i; j++) { toadstool(b, 0.05 + (j - (4 - i) / 2) * 0.105, 0.055 + i * 0.065, 0.065 - i * 0.105, 0.135, 0.05, cols[n++ % 5], { face: 'sing', sway: 0.55, dots: 3 }); }
    toadstool(b, -0.31, -0.01, 0.12, 0.34, 0.1, '#e0413c', { face: 'sing', sway: 0.25, ry: 0.5, rz: 0.05 });
    b.cyl('y', -0.2, 0.17, 0.16, 0.16, 0.007, 0.004, '#6a4326', { ink: 1, seg: 5, rot: [0, 0, -0.75], sway: 0.9 }); bead(b, -0.13, 0.235, 0.16, 0.014, '#94d67f', { ink: 0, sway: 0.9 });
    raw.box(0.05, 0.02, 0.18, 0.09, 0.05, 0.04, '#8f6238', { ink: 1 });                 // one place is empty
    toadstool(fin, 0.05, 0.03, 0.19, 0.16, 0.06, '#7dff8a', { face: 'sing', sway: 0.8, dots: 3 });
    fin.part(K.STAR, X(0.05, 0.35, -0.2, 0.075, 0.075, 0.03), '#ffd34d', { emit: 0.7 }); stick(fin, 0.05, 0.12, -0.2, 0.17, 0.01, '#f4efe4', { ink: 1 });
    starFlag(fin, K, -0.26, -0.12, 0.42);
    for (let i = 0; i < 2; i++) s.rise('note', -0.02 + i * 0.16, 0.26, 0.05, 0.14, '#e8f2ff', 0.9, RAW, 0.3, 3.2, i / 2, 0.1);
    for (let i = 0; i < 6; i++) s.rise('note', -0.16 + i * 0.085, 0.24, 0.05, 0.16, PARTY[i], 1, FIN, 0.42, 2.8, i * 0.37, 0.12);
  },
  // Nine cups of warm tea and nobody there.
  picnic(s, b, raw, fin, K) {
    mound(b, 0.36, 0.32, '#8fd37a', SKIRT.moss, 0.058);
    checks(b, 0, 0.068, 0.02, 0.44, 6, '#e8443e', '#fff6ea', 0.35);
    b.push(-0.1, 0.075, -0.08, 0, 0.4, 0); b.box(0, 0.05, 0, 0.16, 0.09, 0.11, '#c98a45', { bevel: 0.012 }); b.box(0, 0.1, 0, 0.17, 0.014, 0.12, '#a86d32', { ink: 1 });
    b.torus('z', 0, 0.1, 0, 0.07, 0.009, '#8a5526', { arc: Math.PI, seg: 12 }); b.pop();
    b.cyl('y', 0.08, 0.105, -0.04, 0.06, 0.075, 0.07, '#ffb6d3', { seg: 14 }); b.cyl('y', 0.08, 0.14, -0.04, 0.016, 0.075, 0.072, '#fff6ea', { ink: 1, seg: 14 }); bead(b, 0.08, 0.165, -0.04, 0.02, '#e0233c', { ink: 1 });
    ball(raw, -0.02, 0.115, 0.12, 0.05, 0.045, 0.05, '#5ad1ff'); raw.cyl('x', 0.045, 0.12, 0.12, 0.05, 0.013, 0.008, '#5ad1ff', { ink: 1, rot: [0, 0, 0.5] }); bead(raw, -0.02, 0.165, 0.12, 0.013, '#ffffff', { ink: 1 });
    const cup = (c, x, y, z) => { c.cyl('y', x, y, z, 0.034, 0.016, 0.024, '#ffffff', { ink: 1, seg: 8 }); c.cyl('y', x, y + 0.017, z, 0.003, 0.018, 0.018, '#a8622c', { ink: 0, seg: 8 }); };
    for (let i = 0; i < 9; i++) { const a = i * 0.698 + 0.2, r = i % 2 ? 0.2 : 0.16; cup(raw, Math.cos(a) * r, 0.092, 0.03 + Math.sin(a) * r * 0.95); }
    stick(raw, 0.23, 0.04, 0.1, 0.15, 0.006, '#8a5a34', { ink: 1 }); raw.box(0.23, 0.18, 0.103, 0.1, 0.075, 0.006, '#fffdf2', { ink: 1 });
    for (let i = 0; i < 3; i++) raw.box(0.23, 0.198 - i * 0.018, 0.108, 0.07 - i * 0.012, 0.006, 0.003, '#8a93b8', N0);
    for (let i = 0; i < 4; i++) s.rise('glow', -0.16 + i * 0.1, 0.13, 0.12 - (i % 2) * 0.1, 0.09, '#ffffff', 0.34, RAW, 0.17, 2.2, i * 0.27, 0.03);
    // all washed up: a tower of nine clean cups
    let k = 0; for (let r = 0; r < 4; r++) for (let j = 0; j < 4 - r && k < 9; j++, k++) cup(fin, -0.02 + (j - (3 - r) / 2) * 0.052, 0.092 + r * 0.036, 0.13);
    for (let i = 0; i < 5; i++) { const a = 0.4 + i * 0.35; stick(fin, 0.2 * Math.cos(a) + 0.02, 0.05, 0.2 * Math.sin(a) + 0.02, 0.07, 0.005, '#4f9a54', N0); ball(fin, 0.2 * Math.cos(a) + 0.02, 0.125, 0.2 * Math.sin(a) + 0.02, 0.026, 0.02, 0.026, ['#ffffff', '#ffd34d', '#ff8fc0'][i % 3], { ink: 1 }); }
    for (let i = 0; i < 3; i++) s.glow('star4', -0.09 + i * 0.07, 0.17 + (i % 2) * 0.06, 0.16, 0.09, '#ffffff', 1, FIN, 'twinkle', i * 0.31);
    starFlag(fin, K, 0.26, -0.12, 0.42);
  },

  // A small galleon in a bubble, sailed by fish.
  wreck(s, b, raw, fin, K) {
    mound(b, 0.36, 0.28, '#f1dba0', SKIRT.ocean);
    b.push(0, 0.06, 0, 0.12, 0.35, 0.2);
    b.loft([[-0.27, 0.04, 0.07, 0.055], [-0.16, 0.0, 0.12, 0.09], [0.04, -0.01, 0.125, 0.09], [0.2, 0.02, 0.075, 0.06], [0.31, 0.065, 0.012, 0.012]], '#a5683a', { seg: 12 });
    b.box(-0.2, 0.1, 0, 0.15, 0.09, 0.15, '#8a5230', { bevel: 0.015 }); b.box(-0.2, 0.152, 0, 0.17, 0.018, 0.17, '#c98a4e', { ink: 1 });
    b.box(0.03, 0.07, 0, 0.32, 0.02, 0.15, '#d9a666', { ink: 1 });
    stick(b, 0.04, 0.06, 0, 0.32, 0.013, '#7a4a2a', { rot: [0, 0, 0.1] }); b.cyl('y', 0.045, 0.31, 0, 0.03, 0.03, 0.04, '#8a5230', { ink: 1, seg: 9 });
    b.fin([[0.0, 0.12], [0.16, 0.12], [0.15, 0.2], [0.11, 0.18], [0.1, 0.27], [0.0, 0.28]], 0, 0.008, '#f4ead2', { ink: 1, bevel: 0.002 });
    for (let i = 0; i < 3; i++) for (const c of [raw, fin]) c.cyl('z', -0.13 + i * 0.11 + 0.0, 0.07 + 0.02, 0.118 - Math.abs(i - 1) * 0.006, 0.02, 0.026, 0.026, c === raw ? '#26324e' : '#ffd98a', { ink: 1, seg: 10, emit: c === fin ? 1 : 0 });
    b.pop();
    fish(b, -0.12, 0.26, 0.05, 0.8, '#ff9a3c', -0.4); fish(b, 0.13, 0.16, 0.1, 0.6, '#ff6fa5', -0.9);
    fin.push(-0.13, 0.335, 0.05, 0, 0.3, 0.1); fin.box(0, 0, 0, 0.13, 0.02, 0.07, '#26304e', { ink: 1, bevel: 0.006 }); fin.box(0, 0.025, 0, 0.075, 0.04, 0.05, '#26304e', { ink: 1, bevel: 0.01 }); fin.box(0, 0.008, 0.036, 0.02, 0.02, 0.006, '#ffd34d', N0); fin.pop();
    s.glow('glow', 0.02, 0.12, 0.14, 0.42, '#ffcf6b', 0.55, FIN, 'flicker');
    starFlag(fin, K, 0.22, -0.13, 0.46);
    s.glass((g) => g.ell(0, 0.15, 0, 0.34, 0.32, 0.31, '#bfefff', { emit: 0.16 }), RAW);                  // the bubble pops when the crew has been
    for (let i = 0; i < 5; i++) s.rise('ring', -0.2 + i * 0.1, 0.16, 0.08, 0.07 + (i % 2) * 0.04, '#d8f6ff', 0.9, 0, 0.42, 2.6, i * 0.23, 0.05);
  },
  // A bottle with a letter in it, and the very small crab who wrote the letter.
  bottle(s, b, raw, fin, K) {
    b.torus('y', 0, 0.0, 0.02, 0.27, 0.03, '#eafaff', { ink: 0, seg: 26 });
    const float = (m, t) => { m.position.y = s.R * (0.075 + 0.016 * Math.sin(t * 1.6)); m.rotation.set(0.1, 0.35, 0.3 + 0.07 * Math.sin(t * 1.25)); };
    const inside = (g) => {
      g.cyl('x', -0.02, 0.0, 0.0, 0.17, 0.034, 0.034, '#fff3d0', { ink: 1, seg: 10 }); g.torus('x', -0.02, 0, 0, 0.036, 0.008, '#e8447a', { ink: 0, seg: 12 });
    };
    s.mover((g) => { inside(g); crab(g, -0.12, -0.055, 0.03, 0.62, 1); g.cyl('x', 0.335, 0, 0, 0.07, 0.034, 0.028, '#c08a50', { seg: 9 }); }, 'toon', float, RAW);
    s.mover(inside, 'toon', float, FIN);
    s.glass((g) => g.lathe('x', -0.24, 0, 0, [[0.001, 0.02], [0.06, 0.0], [0.115, 0.02], [0.125, 0.08], [0.125, 0.27], [0.1, 0.36], [0.05, 0.43], [0.04, 0.5], [0.05, 0.51], [0.05, 0.54], [0.036, 0.545]], '#39c978', { seg: 14, emit: 0.42 }), 0, float);
    ball(fin, -0.22, -0.03, 0.12, 0.15, 0.07, 0.11, '#f1dba0', { ink: 1 }); crab(fin, -0.21, 0.035, 0.13, 1, 1); ball(fin, -0.09, 0.055, 0.17, 0.034, 0.034, 0.034, '#fdf3ff', { gloss: 1 });
    s.glow('star4', -0.09, 0.08, 0.2, 0.13, '#ffffff', 1, FIN, 'twinkle', 0.2);
    fin.cyl('x', 0.3, 0.02, 0.14, 0.07, 0.03, 0.026, '#c08a50', { seg: 9, rot: [0, 0.8, 0.1] });
    starFlag(fin, K, -0.31, 0.02, 0.4);
    s.glow('star4', 0.1, 0.2, 0.08, 0.12, '#ffffff', 0.9, 0, 'twinkle', 0.6);
  },
  // The plug of the whole sea, and an octopus who hopes that nobody will pull it.
  plug(s, b, raw, fin, K) {
    b.torus('y', 0.05, 0.015, 0.0, 0.18, 0.028, '#cfd8ea', { seg: 26 }); b.cyl('y', 0.05, 0.0, 0.0, 0.03, 0.17, 0.17, '#0c1838', { ink: 0, seg: 22 });
    for (const [c, col, ring] of [[raw, '#39405e', '#e8edf7'], [fin, '#ffc93c', '#fff3c0']]) { // polished, it turns out to be gold
      c.lathe('y', 0.05, 0.015, 0, [[0.001, 0.09], [0.1, 0.085], [0.12, 0.065], [0.135, 0.02], [0.13, -0.01]], col, { seg: 18, gloss: 0.6 }); c.torus('z', 0.05, 0.125, 0, 0.036, 0.011, ring, { seg: 14 });
    }
    for (let i = 0; i < 6; i++) b.torus(i % 2 ? 'x' : 'z', 0.085 + i * 0.036, 0.155 + Math.sin(i / 5 * 2.2) * 0.075, -0.008 * i, 0.02, 0.0065, '#dfe6f4', { ink: 0, seg: 8 });
    stick(b, 0.31, -0.03, -0.05, 0.27, 0.017, '#cfd8ea'); bead(b, 0.31, 0.25, -0.05, 0.028, '#e8443e', { ink: 1 });
    // the octopus
    b.push(-0.24, 0.03, 0.05, 0, 0.35, 0);
    ball(b, 0, 0.15, 0, 0.1, 0.12, 0.095, '#ff8f7a', { sway: 0.2 });
    for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; b.torus('z', Math.cos(a) * 0.1, 0.03, Math.sin(a) * 0.1, 0.05, 0.022, i % 2 ? '#ff8f7a' : '#ff9f8c', { ink: 0, arc: Math.PI, seg: 6, rot: [0, -a, 0] }); }
    for (const q of [-1, 1]) { bead(b, q * 0.036, 0.16, 0.084, 0.026, '#ffffff'); bead(b, q * 0.036, 0.157, 0.104, 0.013, '#1c1a28'); b.torus('z', q * 0.036, 0.16, 0.1, 0.034, 0.005, '#2a3350', { ink: 0, seg: 14 }); }
    b.torus('z', 0, 0.108, 0.09, 0.02, 0.005, '#8a2a34', { ink: 0, arc: Math.PI, seg: 6, rot: [0, 0, Math.PI] }); b.box(0, 0.075, 0.094, 0.05, 0.026, 0.012, '#5ad1ff', { ink: 0 });
    b.pop();
    raw.push(0.24, 0.02, 0.2, -0.15, 0.1, 0); stick(raw, 0, -0.03, 0, 0.12, 0.008, '#f4efe4', { ink: 1 }); raw.cyl('z', 0, 0.13, 0, 0.012, 0.075, 0.075, '#ffd34d', { ink: 1, seg: 3, rot: [0, 0, 0] }); raw.box(0, 0.137, 0.01, 0.014, 0.05, 0.008, '#2a2030', N0); raw.box(0, 0.1, 0.01, 0.014, 0.013, 0.008, '#2a2030', N0); raw.pop();
    // two hundred years of lost property
    for (let i = 0; i < 9; i++) { const a = i * 0.9; fin.cyl('y', 0.25 + Math.cos(a) * 0.05, 0.015 + (i % 3) * 0.014, 0.2 + Math.sin(a) * 0.04, 0.012, 0.03, 0.03, '#ffd34d', { ink: 1, seg: 9 }); }
    fin.box(0.13, 0.05, 0.26, 0.04, 0.09, 0.05, '#e8443e', { ink: 1, bevel: 0.01 }); fin.box(0.13, 0.02, 0.285, 0.045, 0.035, 0.1, '#e8443e', { ink: 1, bevel: 0.01 });
    s.glow('star4', 0.02, 0.13, 0.08, 0.2, '#fff6b0', 1, FIN, 'twinkle', 0.1); s.glow('star4', 0.27, 0.08, 0.22, 0.12, '#fff6b0', 1, FIN, 'twinkle', 0.55);
    starFlag(fin, K, -0.1, -0.2, 0.44);
    for (let i = 0; i < 3; i++) s.rise('ring', 0.0 + i * 0.05, 0.08, 0.05, 0.06, '#d8f6ff', 0.8, RAW, 0.2, 1.7, i / 3, 0.04);
  },

  // A house with a loaf for a roof. The baker has been switched on for two hundred years.
  bakery(s, b, raw, fin, K) {
    mound(b, 0.35, 0.3, '#eec07a', SKIRT.desert);
    b.box(0, 0.11, -0.04, 0.38, 0.2, 0.24, '#fff0d2', { bevel: 0.02 }); b.box(0, 0.028, -0.04, 0.4, 0.05, 0.26, '#d9743e', { ink: 1, bevel: 0.01 });
    ball(b, 0, 0.225, -0.04, 0.25, 0.115, 0.17, '#d98a3c'); for (let i = 0; i < 4; i++) ball(b, -0.135 + i * 0.09, 0.322 - Math.abs(i - 1.5) * 0.018, -0.02, 0.018, 0.018, 0.1, '#ffe2ab', { ink: 0, rot: [0, 0.5, 0] });
    b.cyl('y', 0.17, 0.34, -0.12, 0.16, 0.036, 0.03, '#c2573a'); b.cyl('y', 0.17, 0.425, -0.12, 0.025, 0.044, 0.044, '#8a3c2a', { ink: 1 });
    b.box(-0.1, 0.09, 0.082, 0.1, 0.15, 0.02, '#a5562e', { ink: 1, bevel: 0.006 }); bead(b, -0.065, 0.085, 0.095, 0.01, '#ffd34d');
    for (const [c, col] of [[raw, '#3a2a3c'], [fin, '#ffb347']]) { c.box(0.085, 0.115, 0.082, 0.15, 0.1, 0.014, col, { ink: 1, emit: c === fin ? 1 : 0 }); }
    b.box(0.085, 0.115, 0.092, 0.012, 0.1, 0.008, '#d9743e', N0); b.box(0.085, 0.058, 0.1, 0.18, 0.016, 0.05, '#d9743e', { ink: 1 });
    for (let i = 0; i < 5; i++) b.box(0.085 + (i - 2) * 0.036, 0.182, 0.1, 0.036, 0.012, 0.07, i % 2 ? '#ffffff' : '#e8443e', { ink: i % 2 ? 0 : 1, rot: [0.45, 0, 0] });
    // Baker Unit 7
    for (const c of [raw, fin]) {
      const on = c === fin, lift = on ? 0.02 : 0, o = on ? { sway: 0.5 } : {};
      c.push(-0.25, 0.03, 0.17, 0, 0.3, 0);
      c.box(0, 0.075 + lift, 0, 0.1, 0.1, 0.075, '#9fb6d8', { bevel: 0.014, ...o }); c.box(0, 0.165 + lift, 0, 0.085, 0.065, 0.065, '#c4d4ec', { bevel: 0.014, ...o });
      for (const q of [-1, 1]) { bead(c, q * 0.02, 0.17 + lift, 0.034, 0.012, on ? '#5affff' : '#3a4560', { ink: 0, emit: on ? 1 : 0, ...o }); stick(c, q * 0.028, 0, 0, 0.03, 0.013, '#6f7f9e', { ink: 0 }); c.cyl('x', q * 0.068, 0.085 + lift + (on ? 0.02 : -0.015), 0.01, 0.05, 0.012, 0.012, '#6f7f9e', { ink: 0, seg: 6, rot: [0, 0, q * (on ? 0.9 : -0.9)], ...o }); }
      c.cyl('y', 0, 0.215 + lift, 0, 0.035, 0.032, 0.036, '#ffffff', { ink: 1, ...o }); ball(c, 0, 0.245 + lift, 0, 0.05, 0.032, 0.046, '#ffffff', { ink: 1, ...o });
      c.pop();
    }
    for (let i = 0; i < 3; i++) { fin.push(0.1 + i * 0.075, 0.055, 0.2 - i * 0.03, 0, 0.6, 0); ball(fin, 0, 0.0, 0, 0.055, 0.03, 0.03, '#d98a3c', { ink: 1 }); ball(fin, 0, 0.02, 0, 0.03, 0.013, 0.012, '#ffe2ab', N0); fin.pop(); }
    fin.box(0.175, 0.02, 0.17, 0.25, 0.02, 0.1, '#a5743f', { ink: 1, rot: [0, 0.36, 0] });
    s.glow('glow', 0.085, 0.12, 0.13, 0.4, '#ffb347', 0.75, FIN, 'flicker');
    for (let i = 0; i < 4; i++) s.rise('glow', 0.17, 0.44, -0.12, 0.15, '#fff2dc', 0.3, FIN, 0.34, 3, i / 4, 0.08);
    starFlag(fin, K, 0.31, -0.05, 0.42);
  },
  // Three tumbleweeds go round and round. A lizard in a waistcoat is the judge.
  derby(s, b, raw, fin, K) {
    mound(b, 0.38, 0.36, '#eec07a', SKIRT.desert);
    b.torus('y', 0, 0.02, 0, 0.245, 0.05, '#b5713a', { ink: 0, seg: 26 }); b.torus('y', 0, 0.045, 0, 0.3, 0.013, '#fff6e6', { ink: 0, seg: 26 }); b.torus('y', 0, 0.045, 0, 0.185, 0.013, '#fff6e6', { ink: 0, seg: 22 });
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; stick(b, Math.cos(a) * 0.3, 0.0, Math.sin(a) * 0.3, 0.05, 0.009, '#e8443e', { ink: 0 }); }
    // the line, and the banner over it
    b.push(0, 0, 0, 0, Math.PI / 2, 0);
    for (let i = 0; i < 5; i++) b.box(0, 0.072, 0.205 + i * 0.02, 0.03, 0.004, 0.02, i % 2 ? '#ffffff' : '#1c1a28', N0);
    for (const q of [0.18, 0.31]) stick(b, 0, 0.02, q, 0.2, 0.01, '#e8443e', { ink: 1 });
    for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) b.box(0, 0.19 + j * 0.026, 0.19 + i * 0.022, 0.012, 0.026, 0.022, (i + j) % 2 ? '#ffffff' : '#1c1a28', N0);
    b.pop();
    s.mover((g) => { for (let i = 0; i < 3; i++) { const a = i * 0.62; g.push(Math.cos(a) * 0.243, 0.115, Math.sin(a) * 0.243, i, a, 0, 1 - i * 0.12); for (let k = 0; k < 4; k++) g.torus('y', 0, 0, 0, 0.05, 0.008, k % 2 ? '#c99548' : '#9a6a30', { ink: 0, seg: 9, rot: [k * 0.8, k * 1.1, k * 0.5] }); g.part(G.rock, X(0, 0, 0, 0.038), '#8a5c28', { ink: 1 }); g.pop(); } }, 'toon',
      (m, t) => { m.rotation.y = -t * 1.5; m.position.y = s.R * 0.012 * Math.abs(Math.sin(t * 7)); });
    // the lizard
    b.push(-0.02, 0.03, 0, 0, 0.15, 0, 1.15);
    ball(b, 0, 0.08, 0, 0.045, 0.07, 0.04, '#6cc25a'); ball(b, 0, 0.078, 0.008, 0.05, 0.05, 0.04, '#8a4fc0', { ink: 1 }); ball(b, 0, 0.17, 0.02, 0.045, 0.036, 0.055, '#6cc25a'); b.cyl('y', 0, 0.075, 0.05, 0.05, 0.006, 0.006, '#ffd34d', { ink: 0 });
    for (const q of [-1, 1]) { bead(b, q * 0.028, 0.2, 0.03, 0.018, '#ffffff', { ink: 1 }); bead(b, q * 0.031, 0.203, 0.046, 0.009, '#1c1a28'); b.cyl('x', q * 0.06, 0.1, 0.02, 0.05, 0.01, 0.01, '#6cc25a', { ink: 0, rot: [0, 0, q * 0.7] }); }
    b.cyl('z', 0, 0.03, -0.08, 0.12, 0.004, 0.022, '#6cc25a', { ink: 1 }); b.cyl('y', 0.095, 0.135, 0.02, 0.036, 0.024, 0.012, '#ffd34d', { ink: 1, seg: 9 }); b.pop();
    // first prize
    fin.box(0.1, 0.055, -0.07, 0.07, 0.08, 0.07, '#ffffff', { ink: 1 }); fin.box(0.1, 0.06, -0.034, 0.012, 0.04, 0.004, '#e8443e', N0);
    fin.lathe('y', 0.1, 0.1, -0.07, [[0.028, 0], [0.01, 0.015], [0.01, 0.035], [0.034, 0.055], [0.04, 0.095], [0.032, 0.095], [0.001, 0.05]], '#ffd34d', { seg: 12 }); for (const q of [-1, 1]) fin.torus('z', 0.1 + q * 0.042, 0.17, -0.07, 0.018, 0.005, '#ffd34d', { ink: 0, seg: 8 });
    s.glow('star4', 0.12, 0.2, -0.04, 0.15, '#fff6b0', 1, FIN, 'twinkle', 0.3);
    starFlag(fin, K, -0.13, -0.11, 0.42);
  },
  // Somebody is trying to read down there.
  echo(s, b, raw, fin, K) {
    b.lathe('y', 0, -0.03, 0, [[0.34, -0.02], [0.27, 0.07], [0.23, 0.115], [0.19, 0.105], [0.165, 0.06], [0.14, 0.035], [0.001, 0.02]], '#e2a45c', { seg: 26, ao: 0.1, colorFn: (x, y, z) => { const r = Math.hypot(x, z); return r < 0.15 ? '#24142c' : r < 0.17 ? '#5a2f2a' : r < 0.2 ? '#a8683a' : null; } });
    for (let i = 0; i < 9; i++) { const a = i * 0.72 + 0.3; rock(b, Math.cos(a) * 0.24, 0.07, Math.sin(a) * 0.24, 0.04 + (i % 3) * 0.012, 0.035, 0.04, i % 2 ? '#f0c07c' : '#cf8f4c', i); }
    // two eyes in the dark
    ball(raw, 0, 0.05, -0.02, 0.13, 0.12, 0.12, '#2c1838', { ink: 0 });
    for (const q of [-1, 1]) s.glow('disc', q * 0.05, 0.14, 0.12, 0.065, '#fff3b0', 0.95, RAW, 'peep', 0);
    // books, a lamp and a pair of glasses
    for (let i = 0; i < 4; i++) fin.box(0.24 + (i % 2) * 0.012, 0.055 + i * 0.03, 0.14, 0.12, 0.028, 0.085, ['#5a8fe0', '#e8443e', '#5dbb63', '#c39bff'][i], { ink: 1, bevel: 0.004, rot: [0, 0.3 + i * 0.25, 0] });
    stick(fin, -0.19, 0.03, 0.12, 0.2, 0.009, '#6a4326'); fin.cyl('y', -0.15, 0.225, 0.11, 0.06, 0.055, 0.022, '#7dff8a', { ink: 1, seg: 12, rot: [0, 0, 0.35] });
    s.glow('glow', -0.12, 0.17, 0.12, 0.36, '#ffd98a', 0.75, FIN, 'flicker');
    ball(fin, 0, 0.07, -0.02, 0.135, 0.15, 0.12, '#5a3a78', { ink: 1 }); fin.push(0, 0.075, 0.085);
    for (const q of [-1, 1]) { ball(fin, q * 0.05, 0.075, 0.02, 0.042, 0.042, 0.02, '#fffbe6', { ink: 1, emit: 0.8 }); bead(fin, q * 0.05, 0.072, 0.04, 0.02, '#1c1a28'); fin.torus('z', q * 0.05, 0.075, 0.035, 0.05, 0.006, '#e8447a', { ink: 0, seg: 14 }); }
    fin.box(0, 0.078, 0.036, 0.02, 0.006, 0.006, '#e8447a', N0); fin.torus('z', 0, 0.02, 0.026, 0.024, 0.005, '#2c1838', { ink: 0, arc: Math.PI, seg: 6, rot: [0, 0, Math.PI] }); fin.pop();
    starFlag(fin, K, 0.1, -0.2, 0.44, 0.04);
  },

  // One hundred for left, one hundred for right.
  penguins(s, b, raw, fin, K) {
    mound(b, 0.38, 0.3, '#f4faff', SKIRT.ice);
    b.box(0, 0.1, -0.05, 0.13, 0.13, 0.1, '#ffffff', { bevel: 0.01 }); b.box(0, 0.168, -0.05, 0.07, 0.006, 0.016, '#26304e', N0); b.box(0, 0.1, 0.002, 0.1, 0.08, 0.004, '#5ad1ff', N0);
    b.box(-0.012, 0.09, 0.007, 0.014, 0.036, 0.004, '#ffffff', { ink: 0, rot: [0, 0, 0.75] }); b.box(0.014, 0.1, 0.007, 0.014, 0.062, 0.004, '#ffffff', { ink: 0, rot: [0, 0, -0.6] });
    for (const q of [-1, 1]) {
      const col = q < 0 ? '#4aa8ff' : '#ff5a4a';
      stick(b, q * 0.24, 0.0, -0.14, 0.3, 0.01, '#8a6a4a', { ink: 1 }); b.box(q * 0.24, 0.3, -0.135, 0.13, 0.075, 0.012, col, { ink: 1, bevel: 0.004 });
      b.part(G.cone5, X(q * 0.275, 0.3, -0.125, 0.026, 0.04, 0.006, 0, 0, -q * Math.PI / 2), '#ffffff', N0); b.box(q * 0.23, 0.3, -0.125, 0.055, 0.016, 0.006, '#ffffff', N0);
      for (let i = 0; i < 5; i++) penguin(b, q * (0.12 + (i % 3) * 0.085), 0.02 + Math.floor(i / 3) * 0.12 + (i % 2) * 0.03, 0.86 + (i % 2) * 0.12, i % 2 ? '#26304e' : '#334066', 0.7, -q * 0.35);
    }
    // the count is in: party hats and streamers
    for (const q of [-1, 1]) for (let i = 0; i < 5; i++) { const k = 0.86 + (i % 2) * 0.12; fin.part(G.cone, X(q * (0.12 + (i % 3) * 0.085), 0.03 + k * 0.262, 0.02 + Math.floor(i / 3) * 0.12 + (i % 2) * 0.03, 0.028, 0.065, 0.028), ['#ff7ac8', '#ffd34d', '#7dff8a'][i % 3], { ink: 1, sway: 0.7 }); }
    for (let i = 0; i < 9; i++) { const u = i / 8, x = -0.24 + u * 0.48, y = 0.335 - 0.09 * Math.sin(u * Math.PI); fin.part(G.cone5, X(x, y - 0.02, -0.13, 0.022, 0.045, 0.006, Math.PI), ['#ff7ac8', '#ffd34d', '#5ad1ff', '#7dff8a'][i % 4], { ink: 0, sway: 0.3 }); }
    for (let i = 0; i < 6; i++) s.rise('star4', -0.22 + i * 0.088, 0.42, 0.02, 0.09, PARTY[i], 1, FIN, -0.36, 2.6, i * 0.29, 0.09);
    starFlag(fin, K, 0, -0.17, 0.5);
  },
  // A whole pirate ship in one ice cube. Next to it: a hairdryer.
  icecube(s, b, raw, fin, K) {
    mound(b, 0.36, 0.33, '#f4faff', SKIRT.ice);
    b.push(0, 0.1, -0.02, 0, 0.3, 0.1);
    b.loft([[-0.13, 0, 0.04, 0.035], [-0.06, 0, 0.06, 0.05], [0.05, 0, 0.055, 0.048], [0.15, 0.02, 0.012, 0.012]], '#7a4630', { seg: 10 });
    b.box(-0.09, 0.055, 0, 0.07, 0.05, 0.07, '#93573a', { ink: 1 }); stick(b, 0.02, 0.03, 0, 0.18, 0.009, '#5a3826', { ink: 1 }); b.box(0.02, 0.15, 0.006, 0.12, 0.085, 0.006, '#23202e', { ink: 1 });
    ball(b, 0.02, 0.155, 0.014, 0.024, 0.02, 0.008, '#ffffff', N0); for (const q of [-1, 1]) { bead(b, 0.02 + q * 0.009, 0.157, 0.022, 0.006, '#23202e'); }
    b.pop();
    s.glass((g) => g.box(0, 0.175, -0.02, 0.4, 0.38, 0.34, '#8fd6ff', { bevel: 0.035, emit: 0.4 }), 0);
    for (const q of [-1, 1]) for (const k of [-1, 1]) { // bright edges, or a clear cube on snow is no cube at all
      b.box(q * 0.185, 0.175, -0.02 + k * 0.155, 0.012, 0.33, 0.012, '#eafaff', N0); b.box(0, 0.175 + q * 0.175, -0.02 + k * 0.155, 0.36, 0.012, 0.012, '#eafaff', N0); b.box(q * 0.185, 0.175 + k * 0.175, -0.02, 0.012, 0.012, 0.3, '#eafaff', N0);
    }
    ball(b, -0.08, 0.365, -0.06, 0.13, 0.04, 0.11, '#ffffff', { ink: 0 }); ball(b, 0.1, 0.362, 0.02, 0.09, 0.03, 0.09, '#ffffff', { ink: 0 });
    // the hairdryer
    b.push(0.26, 0.07, 0.17, 0, 0.75, 0); b.cyl('x', -0.02, 0.05, 0, 0.13, 0.034, 0.046, '#ff7ac8', { seg: 10 }); b.cyl('y', 0.025, 0.0, 0, 0.08, 0.017, 0.017, '#ff7ac8', { ink: 1, seg: 7 }); b.cyl('x', -0.09, 0.05, 0, 0.012, 0.028, 0.028, '#fff6b0', { ink: 1 }); b.pop();
    for (let i = 0; i < 6; i++) raw.part(G.cone5, X(-0.17 + i * 0.066, 0.36 - 0.0, 0.158, 0.013, 0.05 + (i % 3) * 0.02, 0.013, Math.PI), '#e6f7ff', { ink: 0 });
    // the moustache, and a neat round hole with the lamps lit behind it
    for (const q of [-1, 1]) { ball(fin, q * 0.05, 0.2, 0.165, 0.055, 0.026, 0.014, '#2a1c24', { ink: 0, rot: [0, 0, q * -0.3] }); ball(fin, q * 0.105, 0.212, 0.163, 0.03, 0.017, 0.012, '#2a1c24', { ink: 0, rot: [0, 0, q * 0.7] }); }
    for (const q of [-1, 1]) { fin.torus('z', q * 0.06, 0.275, 0.165, 0.03, 0.007, '#2a1c24', { ink: 0, seg: 14 }); bead(fin, q * 0.06, 0.275, 0.165, 0.011, '#2a1c24'); }
    ball(fin, 0, -0.005, 0.12, 0.3, 0.05, 0.22, '#7cc8ee', { ink: 0 });
    s.glow('glow', -0.03, 0.12, 0.02, 0.3, '#ffcf6b', 0.7, FIN, 'flicker');
    s.glow('star4', 0.17, 0.34, 0.16, 0.16, '#ffffff', 1, 0, 'twinkle', 0.4); s.glow('star4', -0.17, 0.12, 0.17, 0.12, '#ffffff', 1, 0, 'twinkle', 0.9);
    starFlag(fin, K, -0.27, -0.02, 0.46);
  },
  // It goes off with a rumble and a plop. The flavour is always a surprise.
  geyser(s, b, raw, fin, K) {
    b.lathe('y', 0, -0.05, 0, [[0.36, -0.03], [0.26, 0.05], [0.17, 0.12], [0.12, 0.19], [0.085, 0.2], [0.07, 0.17], [0.001, 0.15]], '#f4faff', { seg: 22, ao: 0.15, colorFn: (x, y, z) => (Math.hypot(x, z) < 0.08 ? '#ff9ac0' : null) });
    for (let i = 0; i < 6; i++) { const a = i * 1.05 + 0.2; ball(b, Math.cos(a) * 0.125, 0.11 - (i % 2) * 0.03, Math.sin(a) * 0.125, 0.032, 0.055 + (i % 2) * 0.02, 0.032, '#ff9ac0', { ink: 0, rot: [Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5] }); }
    const swirl = (g, n, c0, c1) => { for (let i = 0; i < n; i++) { const r = 0.098 * (1 - i / (n + 0.4)); g.torus('y', 0.006 * Math.cos(i * 2), 0.02 + i * 0.048, 0.006 * Math.sin(i * 2), r, 0.034, i % 2 ? c0 : c1, { seg: 16, rot: [0.1, i, 0.08] }); } g.part(G.cone, X(0, 0.03 + n * 0.048, 0, 0.034, 0.08, 0.034), c1, { ink: 1 }); };
    s.mover((g) => swirl(g, 4, '#ff9ac0', '#ffd0e2'), 'toon', (m, t) => { const k = t % 5.2, up = k < 1.6 ? Math.sin((k / 1.6) * Math.PI) : 0; m.position.y = s.R * 0.1; m.scale.set(1 - up * 0.15, 0.35 + up * 1.5, 1 - up * 0.15); m.rotation.y = t * 0.8; s.up = up; }, RAW);
    for (let i = 0; i < 8; i++) { const g = s.rise(i % 3 ? 'glow' : 'star4', 0, 0.42, 0, 0.09, PARTY[i % 6], 1, RAW, 0.16, 1.3, i * 0.13, 0.32); g.gate = () => s.up || 0; g.fan = i * 0.785; }
    // a proper sundae
    fin.push(0, 0.12, 0); swirl(fin, 5, '#ff9ac0', '#fff0c8'); ball(fin, 0, 0.36, 0, 0.034, 0.032, 0.034, '#e0233c'); fin.cyl('y', 0.02, 0.41, 0, 0.07, 0.004, 0.004, '#4f8a3a', { ink: 0, rot: [0, 0, -0.4] });
    fin.box(0.09, 0.26, -0.03, 0.05, 0.2, 0.02, '#e2a45c', { ink: 1, rot: [0, 0.3, -0.35] });
    for (let i = 0; i < 16; i++) { const a = i * 2.4, k = i / 16, r = 0.128 * (1 - k * 0.8); fin.box(Math.cos(a) * r, 0.03 + k * 0.2, Math.sin(a) * r, 0.026, 0.008, 0.008, ['#5ad1ff', '#ffd34d', '#7dff8a', '#c39bff'][i % 4], { ink: 0, rot: [0, i, i * 0.7] }); } fin.pop();
    // the professor and her bucket
    b.push(0.27, 0.0, 0.15, 0, 0.1, 0, 0.95); ball(b, 0, 0.07, 0, 0.05, 0.065, 0.045, '#ffffff'); ball(b, 0, 0.165, 0, 0.055, 0.05, 0.05, '#ffb6d9');
    for (const q of [-1, 1]) { ball(b, q * 0.026, 0.245, -0.005, 0.015, 0.055, 0.012, '#ffb6d9', { ink: 1, rot: [0, 0, -q * 0.2] }); b.torus('z', q * 0.022, 0.17, 0.045, 0.02, 0.006, '#8a4fc0', { ink: 0, seg: 12 }); bead(b, q * 0.022, 0.17, 0.045, 0.01, '#1c1a28'); }
    b.cyl('y', -0.075, 0.07, 0.04, 0.06, 0.024, 0.034, '#5ad1ff', { ink: 1, seg: 10 }); b.pop();
    starFlag(fin, K, -0.24, 0.02, 0.44);
  },

  // HIC!
  volcano(s, b, raw, fin, K) {
    b.lathe('y', 0, -0.07, 0, [[0.36, -0.03], [0.29, 0.08], [0.21, 0.22], [0.15, 0.36], [0.125, 0.385], [0.1, 0.375], [0.08, 0.33], [0.001, 0.32]], '#7d4a50', { seg: 18, colorFn: (x, y, z) => { const r = Math.hypot(x, z), a = Math.atan2(z, x); return r < 0.09 ? '#ffb02e' : r < 0.13 ? '#a5626a' : Math.sin(a * 3 + 2.6) > 0.72 && y > 0.12 ? '#ff7a2e' : null; } });
    for (let i = 0; i < 7; i++) { const a = i * 0.9 + 0.5; rock(b, Math.cos(a) * 0.28, 0.02, Math.sin(a) * 0.26, 0.06, 0.05, 0.055, i % 2 ? '#6a3d45' : '#8f565c', i); }
    ball(b, 0, 0.25, 0, 0.082, 0.02, 0.082, '#ffd34d', { emit: 1, ink: 0 });
    const face = (c, ok) => {
      for (const q of [-1, 1]) {
        c.push(q * 0.066, 0.17, 0.198, -0.42, q * 0.3, 0);
        if (ok) c.torus('z', 0, 0, 0.012, 0.028, 0.0075, '#2a1420', { ink: 0, arc: Math.PI, seg: 10 }); else { ball(c, 0, 0, 0, 0.04, 0.046, 0.02, '#ffffff', { ink: 1 }); bead(c, 0, -0.004, 0.018, 0.017, '#1c1a28'); }
        c.pop(); ball(c, q * 0.125, 0.115, 0.2, 0.026, 0.017, 0.012, '#ff8a7a', { ink: 0, rot: [-0.4, q * 0.5, 0] });
      }
      c.push(0, 0.1, 0.23, -0.42, 0, 0);
      if (ok) c.torus('z', 0, 0.02, 0.008, 0.045, 0.009, '#2a1420', { ink: 0, arc: Math.PI, seg: 10, rot: [0, 0, Math.PI] }); else { ball(c, 0, 0, 0.004, 0.027, 0.034, 0.014, '#4a1424', { ink: 1 }); }
      c.pop();
    };
    face(raw, false); face(fin, true);
    // a plaster, a flower, and hearts instead of hiccups
    fin.push(0.13, 0.225, 0.115, -0.4, 0.75, 0.5); fin.box(0, 0, 0, 0.1, 0.036, 0.012, '#ffd9bd', { ink: 1, bevel: 0.004 }); fin.box(0, 0, 0.007, 0.034, 0.028, 0.004, '#fff6ea', N0); fin.pop();
    stick(fin, -0.09, 0.27, 0.06, 0.13, 0.007, '#4f9a54', { ink: 0 }); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; bead(fin, -0.09 + Math.cos(a) * 0.028, 0.41 + Math.sin(a) * 0.028, 0.06, 0.018, '#ff8fc0'); } bead(fin, -0.09, 0.41, 0.075, 0.017, '#ffd34d');
    for (let i = 0; i < 3; i++) s.rise('heart', 0, 0.34, 0, 0.1, '#ff8fc0', 0.95, FIN, 0.4, 3.3, i / 3, 0.1);
    starFlag(fin, K, 0.27, -0.06, 0.4);
    // every hiccup throws a gold lump up, and it falls straight back in
    s.mover((g) => { rock(g, 0, 0, 0, 0.055, 0.045, 0.05, '#ffc93c', 1); rock(g, 0.06, -0.03, 0.02, 0.03, 0.03, 0.03, '#ffdf7a', 2); }, 'toon', (m, t) => { const k = (t % 3.4) / 1.15; m.visible = k < 1 && s.state === RAW; m.position.set(0, s.R * (0.26 + 1.5 * Math.max(0, k * (1 - k)) * 1.3), 0); m.rotation.set(t * 5, 0, t * 4); }, RAW);
    s.anim = (t) => { if (s.state !== RAW) { s.in.scale.set(1, 1, 1); s.in.position.y = 0; return; } const k = t % 3.4, h = k < 0.42 ? Math.sin((k / 0.42) * Math.PI) : 0; s.in.scale.set(1 - h * 0.06, 1 + h * 0.13, 1 - h * 0.06); s.in.position.y = s.R * 0.035 * h; };
    s.glow('glow', 0, 0.34, 0, 0.5, '#ff9a3c', 0.65, 0, 'flicker');
    for (let i = 0; i < 3; i++) s.rise('glow', 0, 0.42, 0, 0.2, '#ff8a5c', 0.3, RAW, 0.36, 2.6, i / 3, 0.08);
  },
  // Forty socks, all enormous, all a little bit burnt.
  laundry(s, b, raw, fin, K) {
    mound(b, 0.38, 0.28, '#6a3d45', SKIRT.lava);
    for (const q of [-1, 1]) { stick(b, q * 0.31, -0.02, -0.04, 0.4, 0.016, '#b5713a'); b.box(q * 0.31, 0.36, -0.04, 0.03, 0.02, 0.12, '#b5713a', { ink: 1 }); }
    for (let i = 0; i < 8; i++) { const u = (i + 0.5) / 8, y = 0.355 - 0.035 * Math.sin(u * Math.PI), dy = -0.035 * Math.PI * Math.cos(u * Math.PI) / 0.62; b.cyl('x', -0.31 + u * 0.62, y, -0.04, 0.08, 0.004, 0.004, '#ffffff', { ink: 0, seg: 5, rot: [0, 0, dy] }); }
    const line = (g, n, cols) => { for (let i = 0; i < n; i++) { const u = (i + 0.7) / (n + 0.4), y = 0.345 - 0.035 * Math.sin(u * Math.PI); sock(g, -0.3 + u * 0.6, y, -0.04, 1.02, cols[i % cols.length][0], cols[i % cols.length][1], { sway: 0.55 }); } };
    s.mover((g) => line(g, 3, [['#8a7f86', '#5a5058'], ['#9a8c80', '#5a5058'], ['#7f7a8c', '#5a5058']]), 'cloth', null, RAW);
    s.mover((g) => line(g, 6, [['#ff6f91', '#ffffff'], ['#ffd34d', '#ff8a3c'], ['#5ad1ff', '#ffffff'], ['#7ddc7a', '#ffe27a'], ['#c39bff', '#ffffff'], ['#ff9a5c', '#7a2a3a']]), 'cloth', null, FIN);
    // the basket: full, then empty
    for (const c of [raw, fin]) { c.cyl('y', 0.17, 0.06, 0.14, 0.09, 0.07, 0.09, '#d9a35c', { seg: 12 }); c.torus('y', 0.17, 0.105, 0.14, 0.09, 0.01, '#a5703a', { ink: 1, seg: 16 }); }
    for (let i = 0; i < 6; i++) { const a = i * 1.05; ball(raw, 0.17 + Math.cos(a) * 0.045, 0.12 + (i % 2) * 0.03, 0.14 + Math.sin(a) * 0.045, 0.045, 0.028, 0.04, ['#ff6f91', '#ffd34d', '#5ad1ff', '#7ddc7a', '#c39bff', '#ffffff'][i], { ink: 1 }); }
    // Mrs. Cinders
    b.push(-0.12, 0.02, 0.12, 0, 0.35, 0, 1.12);
    ball(b, 0, 0.1, 0, 0.075, 0.09, 0.065, '#e2553c'); ball(b, 0, 0.085, 0.024, 0.056, 0.07, 0.05, '#fff6ea', { ink: 0 }); ball(b, 0, 0.225, 0.02, 0.058, 0.052, 0.056, '#e2553c'); ball(b, 0, 0.21, 0.075, 0.036, 0.027, 0.036, '#f07a58', { ink: 1 });
    for (const q of [-1, 1]) {
      b.part(G.cone, X(q * 0.034, 0.285, -0.005, 0.014, 0.05, 0.014, 0, 0, -q * 0.3), '#ffe2ab', { ink: 1 }); bead(b, q * 0.028, 0.243, 0.062, 0.017, '#ffffff'); bead(b, q * 0.029, 0.243, 0.075, 0.009, '#1c1a28'); b.torus('z', q * 0.028, 0.243, 0.072, 0.02, 0.0036, '#ffd34d', { ink: 0, seg: 10 }); bead(b, q * 0.013, 0.217, 0.107, 0.005, '#7a2418');
      b.part(G.cone5, X(q * 0.12, 0.17, -0.045, 0.05, 0.12, 0.012, 0, 0, -q * 1.1), '#ff9a5c', { ink: 1 }); b.cyl('x', q * 0.085, 0.13, 0.03, 0.06, 0.016, 0.013, '#e2553c', { ink: 0, rot: [0, 0, q * 0.6] }); ball(b, q * 0.04, 0.015, 0.03, 0.03, 0.018, 0.042, '#e2553c', { ink: 1 });
    }
    b.cyl('z', 0.03, 0.03, -0.12, 0.15, 0.004, 0.03, '#e2553c', { ink: 1, rot: [0, 0.3, 0] }); b.pop();
    for (let i = 0; i < 3; i++) s.rise('glow', -0.075, 0.27, 0.23, 0.08, '#ffffff', 0.28, 0, 0.12, 1.9, i / 3, 0.05);
    for (let i = 0; i < 3; i++) s.glow('star4', -0.18 + i * 0.18, 0.27, 0.02, 0.12, '#ffffff', 1, FIN, 'twinkle', i * 0.33);
    starFlag(fin, K, 0.31, -0.04, 0.55);
  },
  // These are not crystals.
  tooth(s, b, raw, fin, K) {
    ball(b, 0, -0.03, -0.02, 0.36, 0.11, 0.27, '#ff8fa0', { ink: 1 }); ball(b, 0, 0.0, 0.05, 0.24, 0.09, 0.16, '#8a2440', { ink: 0 }); ball(b, 0, 0.055, 0.1, 0.13, 0.05, 0.09, '#ff6f86', { ink: 1 });
    const tooth = (c, h, w, col = '#fffdf4') => c.lathe('y', 0, 0, 0, [[w * 0.72, -0.05], [w * 0.95, h * 0.3], [w, h * 0.62], [w * 0.8, h * 0.9], [w * 0.4, h], [0.001, h * 0.95]], col, { seg: 10 });
    for (let i = 0; i < 7; i++) {
      if (i === 4) continue;                                                             // the wobbly one moves by itself
      const a = Math.PI * (0.04 + (i / 6) * 0.92), h = [0.15, 0.2, 0.25, 0.27, 0, 0.21, 0.15][i], w = [0.05, 0.055, 0.06, 0.065, 0, 0.055, 0.05][i];
      b.push(Math.cos(a) * -0.27, 0.04, 0.05 - Math.sin(a) * 0.19, Math.sin(a) * 0.12, 0, Math.cos(a) * -0.16); tooth(b, h, w, i % 2 ? '#fffdf4' : '#f4f1ff'); b.pop();
    }
    const at = Math.PI * (0.04 + (4 / 6) * 0.92), px = Math.cos(at) * -0.27, pz = 0.05 - Math.sin(at) * 0.19;
    s.mover((g) => { tooth(g, 0.3, 0.068, '#ffe9a0'); for (const q of [-1, 1]) { bead(g, q * 0.024, 0.17, 0.062, 0.012, '#2a1420'); } g.torus('z', 0, 0.125, 0.064, 0.016, 0.004, '#2a1420', { ink: 0, arc: Math.PI, seg: 6 }); }, 'toon', (m, t) => { const k = Math.sin(t * 9) * (0.4 + 0.6 * Math.max(0, Math.sin(t * 1.1))); m.position.set(px * s.R, 0.03 * s.R, pz * s.R); m.rotation.set(0.1, 0, 0.1 + 0.2 * k); }, RAW);
    for (let i = 0; i < 2; i++) s.rise('star4', px + 0.05 * (i ? 1 : -1), 0.36, pz, 0.08, '#ffe27a', 0.9, RAW, 0.06, 0.9, i / 2, 0.02);
    // a gap, a very big toothbrush, and a great deal of mint
    ball(fin, px, 0.055, pz + 0.01, 0.05, 0.016, 0.04, '#8a2440', { ink: 0 });
    fin.push(0.21, 0.14, 0.15, 0.25, 0, 0.5); fin.box(0, 0.0, 0, 0.036, 0.4, 0.024, '#5ad1ff', { ink: 1, bevel: 0.008 }); fin.box(0, 0.165, 0.028, 0.036, 0.1, 0.036, '#ffffff', { ink: 1 }); fin.box(0, 0.165, 0.044, 0.038, 0.034, 0.01, '#7dff8a', N0); fin.pop();
    for (let i = 0; i < 4; i++) s.glow('star4', -0.22 + i * 0.14, 0.24 + (i % 2) * 0.06, 0.02 - (i % 3) * 0.05, 0.15, '#ffffff', 1, FIN, 'twinkle', i * 0.27);
    starFlag(fin, K, -0.31, 0.12, 0.42);
  },
};

// ---------------------------------------------------------------- the worlds
// hero: a point on classic's disc [right, up] where the big friendly thing stands (in 3D it stands on the pole).
// build(V, d): d is the dressing's bake (in world units); V.around(n, seed, gap, fn) hands out free spots.
const WORLDS = {
  moss: {
    atmo: '#bff59a', strength: 0.62, hero: [0.06, -0.3], lean: 1.28,
    ground(V, K) {
      const R = V.R, fb = new Toy(), r = mulberry(11), tones = ['#8fd37a', '#6db45f', '#a9e08f', '#5fa556', '#7cc46a', '#bdea9a'];
      fb.part(K.GEO.shellRim, X(0, 0, 0, R * 0.985), V.p.color, { ink: 0, ao: 0, sway: 1 });
      // cushions of moss, thick and thin, all the way round (nothing here has a back)
      for (let i = 0; i < 88; i++) {
        const y = 1 - 2 * (i + 0.5) / 88, a = i * 2.39996 + r() * 0.35, s = Math.sqrt(1 - y * y), n = [Math.cos(a) * s, y, Math.sin(a) * s], w = R * (0.145 + 0.12 * r() * r()), d = R * 0.99 - 0.5 * w;
        fb.part(K.GEO.tuftCap, K.MUp(n[0] * d, n[1] * d, n[2] * d, n[0], n[1], n[2], w), tones[Math.floor(r() * tones.length)], { ink: 0, ao: 0, sway: 1 });
      }
      V.own(V.mesh(fb, (V.groundM = K.fluffMat(R, '#e9ffc0')), V.body));
    },
    dress(V, d) {
      const caps = ['#e8443e', '#ff8a5c', '#e8443e', '#f2b13c', '#c39bff', '#e8443e'];
      V.around(9, 5, 0.42, (n, i, r) => { V.on(d, n, 0.99, r() * TAU, (r() - 0.5) * 0.3); toadstool(d, 0, 0, 0, 0.16 + (i % 3) * 0.075, 0.065 + (i % 3) * 0.03, caps[i % 6], { dots: 5 }); if (i % 2) toadstool(d, 0.09, 0, 0.03, 0.09, 0.038, caps[(i + 2) % 6], { dots: 3, rz: -0.25 }); d.pop(); });
      V.around(20, 9, 0.2, (n, i, r) => { V.on(d, n, 1.045, r() * TAU); const c = ['#ffffff', '#ffd6ee', '#fff2a8'][i % 3]; for (let k = 0; k < 5; k++) d.part(G.gem, X(Math.cos(k * 1.257) * 0.021, 0.0, Math.sin(k * 1.257) * 0.021, 0.018, 0.01, 0.018), c, N0); d.part(G.gem, X(0, 0.006, 0, 0.014), '#ffb52e', N0); d.pop(); });
    },
    hero_(b) { toadstool(b, 0, -0.03, 0, 0.52, 0.27, '#e8443e', { face: 'sleep', dots: 9 }); toadstool(b, 0.24, -0.04, 0.06, 0.2, 0.09, '#ff8a5c', { dots: 4, rz: -0.2 }); toadstool(b, -0.21, -0.04, 0.08, 0.15, 0.07, '#f2b13c', { dots: 4, rz: 0.2 }); },
    heroAnim(m, t) { const k = Math.sin(t * 1.1); m.scale.set(1 - 0.012 * k, 1 + 0.022 * k, 1 - 0.012 * k); },
    motes: { shape: 'glow', cols: ['#eaffb0', '#ffffff'], n: 16, size: 0.05, up: 0.05, a: 0.65 },
  },
  ocean: {
    atmo: '#9fe4ff', strength: 0.75, hero: [-0.2, -0.32],
    ground(V) { V.globe(new THREE.SphereGeometry(1, 48, 28), '#c9f4ff', () => {}); },
    dress(V, d) {
      // desert islands with one palm each
      V.around(3, 3, 0.5, (n, i, r) => {
        V.on(d, n, 0.985, r() * TAU);
        ball(d, 0, -0.03, 0, 0.17, 0.075, 0.14, '#f6e0a4', { ink: 1 }); ball(d, 0.03, 0.02, 0, 0.09, 0.035, 0.08, '#8ad06a', { ink: 0 });
        let x = 0, y = 0.02; for (let k = 0; k < 5; k++) { d.cyl('y', x, y + 0.03, 0, 0.066, 0.017 - k * 0.0012, 0.016 - k * 0.0012, k % 2 ? '#a8743e' : '#c08a4e', { ink: 1, seg: 5, rot: [0, 0, -0.06 - k * 0.09] }); x += 0.007 + k * 0.006; y += 0.054; }
        for (let k = 0; k < 6; k++) { const a = k * 1.047; d.part(G.bead, new THREE.Matrix4().makeRotationY(a).premultiply(X(x, y + 0.01, 0)).multiply(X(0.075, -0.012, 0, 0.085, 0.012, 0.026, 0, 0, -0.42)), k % 2 ? '#4fae5a' : '#67c46a', { ink: 1 }); }
        for (let k = 0; k < 3; k++) bead(d, x + Math.cos(k * 2.1) * 0.022, y - 0.01, Math.sin(k * 2.1) * 0.022, 0.018, '#7a4a28', { ink: 0 });
        d.pop();
      });
      // a whale's tail, two sharks' fins (cardboard), a beach ball and a swimming ring
      V.around(6, 8, 0.36, (n, i, r) => {
        V.on(d, n, 0.99, r() * TAU);
        if (i === 0) { stick(d, 0, -0.04, 0, 0.15, 0.034, '#5a7fc8'); for (const q of [-1, 1]) ball(d, q * 0.075, 0.13, 0, 0.09, 0.03, 0.035, '#5a7fc8', { rot: [0, 0, q * 0.5] }); }
        else if (i < 3) d.fin([[-0.07, -0.04], [0.07, -0.04], [0.045, 0.04], [0.04, 0.1]], 0, 0.022, '#7f8fb0', { ink: 1, bevel: 0.006 });
        else if (i === 3) { ball(d, 0, 0.05, 0, 0.075, 0.075, 0.075, '#ffffff'); for (let k = 0; k < 3; k++) d.torus('y', 0, 0.05, 0, 0.072, 0.014, ['#e8443e', '#ffd34d', '#5ad1ff'][k], { ink: 0, seg: 16, rot: [Math.PI / 2, k * 1.05, 0] }); }
        else { d.torus('y', 0, 0.015, 0, 0.075, 0.03, '#ff7ac8', { seg: 18 }); for (let k = 0; k < 4; k++) bead(d, Math.cos(k * 1.57) * 0.078, 0.036, Math.sin(k * 1.57) * 0.078, 0.02, '#ffffff'); }
        d.pop();
      });
    },
    hero_(b) { // the duck
      b.torus('y', 0, 0.01, 0, 0.25, 0.022, '#eafaff', { ink: 0, seg: 26 });
      ball(b, 0, 0.12, -0.03, 0.2, 0.15, 0.25, '#ffd640'); ball(b, 0, 0.22, -0.235, 0.075, 0.07, 0.09, '#ffd640', { rot: [0.7, 0, 0] });
      ball(b, 0, 0.37, 0.1, 0.145, 0.14, 0.14, '#ffd640'); ball(b, 0, 0.335, 0.25, 0.085, 0.026, 0.07, '#ff8a2a', { ink: 1 }); ball(b, 0, 0.36, 0.24, 0.07, 0.02, 0.055, '#ff9f45', { ink: 0 });
      for (const q of [-1, 1]) { ball(b, q * 0.185, 0.14, -0.05, 0.04, 0.09, 0.14, '#ffc52e', { ink: 1, rot: [0.25, 0, q * -0.2] }); bead(b, q * 0.068, 0.415, 0.208, 0.033, '#1c1a28'); bead(b, q * 0.06, 0.43, 0.235, 0.012, '#ffffff'); ball(b, q * 0.1, 0.36, 0.2, 0.026, 0.018, 0.014, '#ffab4a', { ink: 0 }); }
    },
    heroAnim(m, t, V) { m.position.y = V.R * 0.014 * Math.sin(t * 1.5); m.rotation.z = 0.07 * Math.sin(t * 1.15); m.rotation.x = 0.05 * Math.sin(t * 0.9 + 1); },
    motes: { shape: 'star4', cols: ['#ffffff', '#d8f4ff'], n: 14, size: 0.09, up: 0.015, a: 0.95 },
  },
  desert: {
    atmo: '#ffc77a', strength: 0.6, band: 0.12, hero: [0.0, 0.46],
    ground(V) {
      // The bite: a big mouthful with four tooth marks along it, cut where classic's camera sees the edge of the globe, and
      // longer toward that camera than across (S: how much), so that both cameras see a bite.
      const S = 1 / 3.5 - 1, sq = (v) => v.addScaledVector(C, S * v.dot(C)), mx = 1.06 * Math.cos(3.61), my = 1.06 * Math.sin(3.61), bite = [[mx, my, 0.43]];
      for (let i = 0; i < 4; i++) bite.push([mx + 0.4 * Math.cos(-0.7 + i * 0.78), my + 0.4 * Math.sin(-0.7 + i * 0.78), 0.19]);
      for (let i = 0; i < bite.length; i++) { const [x, y, r] = bite[i], c = new V3(x, 0, 0).addScaledVector(U, y); bite[i] = [c, c.lengthSq() - r * r]; }
      const ax = new V3(Math.cos(3.61), 0, 0).addScaledVector(U, Math.sin(3.61)), q = new V3();
      // the grid's pole is in the middle of the bite and its rings crowd together there: a crisp edge for no extra corners
      const turn = new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), ax), grid = (nx, ny) => {
        const g = new THREE.SphereGeometry(1, nx, ny), P = g.attributes.position;
        for (let i = 0; i < P.count; i++) { q.fromBufferAttribute(P, i); const th = Math.PI * (Math.acos(clamp(q.y, -1, 1)) / Math.PI) ** 1.5, l = Math.hypot(q.x, q.z) || 1, sn = Math.sin(th); q.set((q.x / l) * sn, Math.cos(th), (q.z / l) * sn).applyQuaternion(turn); P.setXYZ(i, q.x, q.y, q.z); }
        return g;
      };
      V.globe(grid(60, 36), '#ffe3b0', (x, y, z, o) => {
        o.r = 1 + 0.02 * (fbm3(x * 5 + 9, y * 5 + 9, z * 5 + 9, 2) - 0.5);
        sq(q.set(x, y, z)); const a = q.lengthSq();
        for (const [c, m] of bite) { // where the ray from the middle enters the scoop
          const k = q.dot(c), w = k * k - a * m;
          if (k > 0 && w > 0) o.r = Math.min(o.r, (k - Math.sqrt(w)) / a);
        }
      }, grid(40, 24));
      V.bite = [ax.x, ax.y, ax.z];
    },
    dress(V, d) {
      V.avoid.push([V.bite, 0.66]);
      // chocolate chips, and the crumbs of the bite floating off
      V.around(22, 21, 0.24, (n, i, r) => { V.on(d, n, 1.0, r() * TAU); const s = 0.035 + r() * 0.025; d.lathe('y', 0, -0.012, 0, [[s, 0], [s * 0.95, s * 0.5], [s * 0.5, s * 0.95], [0.001, s * 1.15]], '#5e3420', { ink: 1, seg: 6 }); d.pop(); });
      const r = mulberry(4); for (let i = 0; i < 13; i++) { const k = 0.98 + r() * 0.42, s = 0.018 + r() * 0.04; d.push(V.bite[0] * k * V.R + (r() - 0.5) * 0.6 * V.R, V.bite[1] * k * V.R + (r() - 0.35) * 0.55 * V.R, V.bite[2] * k * V.R + (r() - 0.5) * 0.6 * V.R, 0, 0, 0, V.R); rock(d, 0, 0, 0, s, s * 0.8, s, i % 3 ? '#e6b060' : '#f7dca0', i, { ink: 1 }); d.pop(); }
      // small cacti, and half a custard cream
      V.around(4, 31, 0.4, (n, i) => { V.on(d, n, 0.99, i * 2.1); if (i === 3) { d.box(0, 0.08, 0, 0.2, 0.2, 0.03, '#e2a350', { bevel: 0.012, rot: [0.2, 0, 0.35] }); d.box(0, 0.08, -0.035, 0.18, 0.18, 0.035, '#fff3cc', { ink: 1, rot: [0.2, 0, 0.35] }); d.box(0, 0.08, -0.07, 0.2, 0.2, 0.03, '#e2a350', { bevel: 0.012, rot: [0.2, 0, 0.35] }); } else cactus(d, 0.62 + (i % 2) * 0.2, i); d.pop(); });
    },
    hero_(b) {
      cactus(b, 1.55, 0);
      b.push(0, 0.43, 0, 0.06, 0, 0.1); b.lathe('y', 0, 0, 0, [[0.001, 0.0], [0.15, 0.0], [0.165, 0.022], [0.145, 0.016], [0.085, 0.02], [0.08, 0.1], [0.05, 0.115], [0.001, 0.1]], '#c2703a', { seg: 18 }); b.torus('y', 0, 0.034, 0, 0.084, 0.012, '#e8443e', { ink: 0, seg: 18 }); b.pop();
      for (const q of [-1, 1]) { bead(b, q * 0.036, 0.33, 0.076, 0.02, '#1c1a28'); bead(b, q * 0.03, 0.337, 0.092, 0.007, '#ffffff'); ball(b, q * 0.06, 0.295, 0.062, 0.016, 0.011, 0.01, '#ff9db5', { ink: 0 }); }
      b.torus('z', 0, 0.3, 0.08, 0.022, 0.0055, '#1f4a2a', { ink: 0, arc: Math.PI, seg: 8, rot: [0, 0, Math.PI] });
    },
    heroAnim(m, t) { m.rotation.z = 0.05 * Math.sin(t * 1.3); },
    motes: { shape: 'glow', cols: ['#ffe2b0', '#fff6e0'], n: 12, size: 0.045, up: 0.05, a: 0.45 },
  },
  ice: {
    atmo: '#bfeaff', strength: 0.8, hero: [0.2, -0.24],
    ground(V) { V.globe(new THREE.IcosahedronGeometry(1, 8), '#e8fbff', (x, y, z, o) => { o.r = 1 + 0.055 * (fbm3(x * 2.6 + 5, y * 2.6 + 5, z * 2.6 + 5, 2) - 0.5); }); },
    dress(V, d) {
      // icicles under the snow line, spikes of ice, and fir trees that have given up shaking it off
      V.around(30, 41, 0.17, (n, i, r) => { const R = V.R, l = 0.09 + r() * 0.17; d.push(n[0] * R * 0.985, n[1] * R * 0.985 - l * 0.4 * R, n[2] * R * 0.985, 0, r() * 3, 0, R); d.part(G.cone5, X(0, 0, 0, 0.022 + l * 0.13, l, 0.022 + l * 0.13, Math.PI), i % 2 ? '#d8f6ff' : '#8fd6fb', { ink: 1, ao: 0 }); d.pop(); }, (y) => y > -0.72 && y < 0.02);
      V.around(4, 47, 0.4, (n, i, r) => { V.on(d, n, 0.97, r() * TAU); for (let k = 0; k < 4; k++) { const h = [0.3, 0.2, 0.16, 0.12][k], a = k * 2.2; d.part(G.gem, X(Math.cos(a) * 0.06 * (k ? 1 : 0), h * 0.35, Math.sin(a) * 0.06 * (k ? 1 : 0), 0.045, h, 0.045, Math.sin(a) * 0.35 * (k ? 1 : 0), a, -Math.cos(a) * 0.35 * (k ? 1 : 0)), k % 2 ? '#9fe0ff' : '#d3f4ff', { ink: 1 }); } d.pop(); }, (y) => y < 0.45);
      V.around(11, 53, 0.27, (n, i, r) => { V.on(d, n, 0.985, r() * TAU); const s = 0.8 + r() * 0.5; stick(d, 0, -0.02, 0, 0.07, 0.016, '#7a5236', { ink: 0 }); for (let k = 0; k < 3; k++) { const w = (0.085 - k * 0.022) * s, y = (0.075 + k * 0.062) * s; d.part(G.cone, X(0, y, 0, w, 0.095 * s, w), '#3f8f6a', { ink: 1 }); d.part(G.cone, X(0, y + 0.02 * s, 0, w * 0.74, 0.066 * s, w * 0.74), '#f6fbff', { ink: 0, ao: 0 }); } d.pop(); }, (y) => y > 0.12);
    },
    hero_(b) { // the snowman: two scarves, as the blurb says
      ball(b, 0, 0.1, 0, 0.175, 0.155, 0.165, '#ffffff'); ball(b, 0, 0.29, 0, 0.13, 0.12, 0.125, '#ffffff'); ball(b, 0, 0.455, 0.005, 0.105, 0.1, 0.1, '#ffffff');
      b.torus('y', 0, 0.385, 0, 0.098, 0.027, '#e8443e', { seg: 18, rot: [0.08, 0, 0.06] }); b.torus('y', 0, 0.345, 0, 0.115, 0.024, '#5dbb63', { seg: 18, rot: [-0.05, 0, -0.07] });
      b.box(0.07, 0.315, 0.115, 0.045, 0.13, 0.02, '#e8443e', { ink: 1, bevel: 0.005, rot: [-0.15, 0, 0.18] }); b.box(-0.06, 0.28, 0.125, 0.042, 0.12, 0.02, '#5dbb63', { ink: 1, bevel: 0.005, rot: [-0.1, 0, -0.15] });
      b.part(G.cone, X(0, 0.45, 0.145, 0.021, 0.11, 0.021, Math.PI / 2), '#ff8a2a', { ink: 1 });
      for (const q of [-1, 1]) { bead(b, q * 0.036, 0.482, 0.092, 0.015, '#1c1a28'); b.cyl('x', q * 0.185, 0.32, 0, 0.15, 0.009, 0.006, '#7a5236', { ink: 1, seg: 5, rot: [0, 0, q * 0.45] }); b.cyl('x', q * 0.245, 0.375, 0, 0.05, 0.006, 0.005, '#7a5236', { ink: 0, seg: 5, rot: [0, 0, q * 1.2] }); }
      for (let i = 0; i < 5; i++) { const a = -0.62 + i * 0.31; bead(b, Math.sin(a) * 0.055, 0.418 - Math.cos(a) * 0.012, 0.094, 0.0085, '#1c1a28'); }
      for (let i = 0; i < 2; i++) bead(b, 0, 0.225 - i * 0.075, 0.137 + i * 0.022, 0.015, '#1c1a28');
      b.part(G.dome, X(0, 0.5, 0, 0.103, 0.095, 0.1), '#5a8fe0', { ink: 1 }); b.torus('y', 0, 0.507, 0, 0.1, 0.022, '#ffffff', { ink: 0, seg: 18 }); bead(b, 0, 0.61, 0, 0.034, '#ffffff', { ink: 1 });
    },
    heroAnim(m, t, V) { const h = hop(t + 1, 6, 0.5); m.position.y = V.R * 0.05 * h; m.rotation.z = 0.045 * Math.sin(t * 1.4); },
    motes: { shape: 'star4', cols: ['#ffffff', '#d3f1ff'], n: 30, size: 0.07, up: 0.3, a: 0.95, fall: true },
    aurora: true,
  },
  lava: {
    atmo: '#ff9a55', strength: 0.8, hero: null,
    ground(V) { V.globe(new THREE.SphereGeometry(1, 48, 28), '#ff8a4a', (x, y, z, o) => { o.r = 1 + 0.05 * (fbm3(x * 4.2 + 3, y * 4.2 + 3, z * 4.2 + 3, 2) - 0.5); }); },
    dress(V, d) {
      V.avoid.push([[-0.34, 0.6, 0.72], 0.5]);
      V.around(17, 61, 0.26, (n, i, r) => { V.on(d, n, 0.97, r() * TAU, (r() - 0.5) * 0.4); const h = 0.1 + r() * 0.14; d.part(G.cone5, X(0, h * 0.42, 0, 0.055, h * 1.25, 0.055), i % 2 ? '#6b3840' : '#83484c', { ink: 1 }); d.part(G.cone5, X(0.055, h * 0.2, 0.02, 0.035, h * 0.7, 0.035, 0, 0, -0.35), '#5a2f38', { ink: 1 }); d.pop(); });
      V.around(7, 67, 0.32, (n, i, r) => { V.on(d, n, 0.98, r() * TAU); for (let k = 0; k < 3; k++) d.part(G.gem, X((k - 1) * 0.05, 0.05, 0, 0.03, 0.1 - Math.abs(k - 1) * 0.03, 0.03, 0, 0, (1 - k) * 0.4), k % 2 ? '#ffd08a' : '#ff9a4a', { ink: 1, emit: 0.55 }); d.pop(); });
    },
    face: true,
    motes: { shape: 'glow', cols: ['#ff8a3c', '#ffd08a'], n: 18, size: 0.05, up: 0.42, a: 0.9 },
  },
};
function cactus(b, s, i) {
  b.push(0, 0, 0, 0, 0, 0, s);
  const c = '#58a85c', o = { seg: 9 };
  b.cyl('y', 0, 0.11, 0, 0.26, 0.052, 0.05, c, o); b.part(G.dome, X(0, 0.238, 0, 0.0502), c, { ink: 1 });
  for (const q of i % 3 === 2 ? [1] : [-1, 1]) { const y = q < 0 ? 0.1 : 0.14; b.cyl('x', q * 0.075, y, 0, 0.07, 0.028, 0.028, c, { seg: 8, ink: 1 }); b.cyl('y', q * 0.108, y + 0.038, 0, 0.09, 0.029, 0.027, c, { seg: 8, ink: 1 }); b.part(G.dome, X(q * 0.108, y + 0.082, 0, 0.0275), c, { ink: 1 }); }
  for (let k = 0; k < 9; k++) { const a = k * 2.4; b.box(Math.cos(a) * 0.052, 0.03 + k * 0.022, Math.sin(a) * 0.052, 0.012, 0.004, 0.012, '#eaffd8', N0); }
  if (i) { for (let k = 0; k < 5; k++) bead(b, Math.cos(k * 1.257) * 0.022, 0.29, Math.sin(k * 1.257) * 0.022, 0.018, '#ff7ab0'); bead(b, 0, 0.297, 0, 0.014, '#ffe27a'); }
  b.pop();
}

// Where a thing stands and which way it looks, as a matrix. n: the spot (unit); classic: leaned toward the top of the
// screen, facing the camera, so that no place is seen from straight above; 3D: upright, facing out over the flight plane.
function seat(m, n, d, fp, lean = 0.86, out = _a) {
  let up = _b;
  if (fp) up.copy(n).multiplyScalar(0.6).add(out.set(0, 0.6, 0)).normalize();
  else {
    const off = Math.acos(clamp(n.dot(C), -1, 1)), th = clamp(off, lean, Math.max(lean, 1.3));
    up.copy(n).multiplyScalar(0.7).addScaledVector(U, 0.9); up.addScaledVector(C, -up.dot(C)).normalize().multiplyScalar(Math.sin(th)).addScaledVector(C, Math.cos(th));
  }
  const f = new V3(); if (fp) f.set(n.x, 0, n.z); else f.copy(C);
  if (f.lengthSq() < 1e-5) f.set(0, 0, 1);
  f.addScaledVector(up, -f.dot(up)).normalize();
  const x = new V3().crossVectors(up, f);
  return m.makeBasis(x, up.clone(), f).setPosition(n.x * d, n.y * d, n.z * d);
}
const onDisc = (x, y) => new V3(x, 0, 0).addScaledVector(U, y).addScaledVector(C, Math.sqrt(Math.max(0, 1 - x * x - y * y)));

// ================================================================ ONE WORLD
export class WildView {
  constructor(p, layer, K) {
    this.p = p; this.id = p.id; this.layer = layer; this.K = K; this.look = p.look;
    const R = (this.R = p.radius), W = (this.W = WORLDS[p.look] || WORLDS.moss);
    this.root = new THREE.Group(); this.root.name = 'wild:' + p.id;
    this.body = new THREE.Group(); this.root.add(this.body);
    this.owned = []; this.sites = []; this.avoid = [];
    this.t = 0; this.squish = 0; this.fp = false; this.yaw = 0; this.pitch = 0; this.groundM = null;
    // where the places are, for both cameras (dressing keeps clear of both, so nothing moves house with the camera)
    for (const s of p.sites) {
      const cs = Math.cos(s.ang), sn = Math.sin(s.ang);
      const S = { id: s.id, R, K, n2: new V3(cs * 0.76, 0.65, sn * 0.76), n3: new V3(cs * 0.9, 0.44, sn * 0.9), g: new THREE.Group(), in: new THREE.Group(), parts: [], movers: [], glows: [], anim: null, state: 0, again: false, popT: 0, up: 0 };
      S.g.matrixAutoUpdate = false; S.g.add(S.in); this.body.add(S.g); this.sites.push(S);
      this.avoid.push([[S.n2.x, S.n2.y, S.n2.z], 0.42], [[S.n3.x, S.n3.y, S.n3.z], 0.42]);
    }
    if (W.hero) { const h = onDisc(W.hero[0], W.hero[1]); this.heroN = h; this.avoid.push([[h.x, h.y, h.z], 0.36], [[0, 1, 0], 0.36]); }
    W.ground(this, K);
    if (!this.groundM.uniforms.uSite) this.siteU = null; else this.siteU = this.groundM.uniforms;
    const d = new Toy(); W.dress(this, d); this.own(this.mesh(d, mats().toon, this.body));
    if (W.hero) this.buildHero();
    if (W.face) this.buildFace();
    for (let i = 0; i < 3; i++) this.buildSite(this.sites[i]);
    this.motes = [];
    const mo = W.motes, r = mulberry(R * 3 + 1);
    for (let i = 0; i < mo.n; i++) { const a = r() * TAU, y = r() * 1.7 - 0.7, s = Math.sqrt(Math.max(0, 1 - Math.min(1, y * y))); this.motes.push({ x: Math.cos(a) * s, y, z: Math.sin(a) * s, ph: r(), f: 0.12 + r() * 0.14, col: new THREE.Color(mo.cols[i % mo.cols.length]) }); }
    this.atmo = new THREE.Mesh(K.GEO.shell, K.atmoMat(W.atmo, W.strength, 1.2, W.band || 0)); this.atmo.scale.setScalar(R * 1.2); this.atmo.renderOrder = -45; this.root.add(this.atmo);
    if (W.aurora) this.buildAurora();
    this.setFp(false, true);
  }

  // ---- building
  mesh(bake, mat, parent) { const m = new THREE.Mesh(bake.finish().body, mat); if (parent) parent.add(m); return m; }
  own(m) { this.owned.push(m); return m; }
  globe(base, rim, shape, line = new THREE.SphereGeometry(1, 40, 22)) { this.groundM = groundMat(this.look, this.R, rim); const g = groundGeo(base, line, this.R, shape); base.dispose(); line.dispose(); this.own(new THREE.Mesh(g, this.groundM)); this.body.add(this.owned[this.owned.length - 1]); }
  // frame on the ground at unit direction n, in units of R (pop it afterwards)
  on(b, n, d, spin = 0, lean = 0) { const e = this.K.upEuler(n, spin, lean), R = this.R; b.push(n[0] * d * R, n[1] * d * R, n[2] * d * R, e.x, e.y, e.z, R); }
  // n spots at least `gap` apart and clear of the places: fn(dir, i, random)
  around(n, seed, gap, fn, keep = (y) => y > -0.8) {
    const r = mulberry(seed), got = [], cg = Math.cos(gap);
    for (let tries = 0; got.length < n && tries < n * 60; tries++) {
      const y = r() * 2 - 1, a = r() * TAU, s = Math.sqrt(1 - y * y), v = [Math.cos(a) * s, y, Math.sin(a) * s];
      if (!keep(y)) continue;
      if (this.avoid.some(([q, g]) => v[0] * q[0] + v[1] * q[1] + v[2] * q[2] > Math.cos(g)) || got.some((q) => v[0] * q[0] + v[1] * q[1] + v[2] * q[2] > cg)) continue;
      got.push(v); fn(v, got.length - 1, r);
    }
    if (gap > 0.35) for (const v of got) this.avoid.push([v, 0.2]);   // small things keep off big ones
  }
  buildHero() {
    const b = new Toy(); b.push(0, 0, 0, 0, 0, 0, this.R); this.W.hero_(b); b.pop();
    this.heroG = new THREE.Group(); this.heroG.matrixAutoUpdate = false; this.body.add(this.heroG);
    this.heroT = new THREE.Group(); this.heroG.add(this.heroT);
    this.hero = this.own(this.mesh(b, mats().toon, this.heroT));
  }
  // Grumble's own face: two hot eyes under heavy brows and a mouth that has eaten something. It slides over the crust.
  buildFace() {
    const R = this.R, b = new Toy(), on = (x, y, lift, fn) => { const z = Math.sqrt(Math.max(0, 1 - x * x - y * y)); b.push(x * lift, y * lift, z * lift, -Math.asin(y), Math.asin(x / Math.sqrt(1 - y * y)), 0); fn(); b.pop(); };
    b.push(0, 0, 0, 0, 0, 0, R);
    for (const q of [-1, 1]) {
      on(q * 0.21, 0.12, 1.005, () => { ball(b, 0, 0, 0, 0.115, 0.125, 0.045, '#fff0b8', { emit: 0.55, ink: 2 }); });
      on(q * 0.225, 0.262, 1.045, () => b.box(0, 0, 0, 0.29, 0.075, 0.09, '#6b3840', { bevel: 0.022, rot: [0, 0, q * 0.36] }));
      on(q * 0.36, -0.06, 1.0, () => ball(b, 0, 0, 0, 0.065, 0.04, 0.02, '#ff7a5a', { ink: 0, emit: 0.35 }));
    }
    // the mouth: a wobbly line with one tooth out of step
    let px = 0, py = 0;
    for (let i = 0; i <= 10; i++) {
      const u = i / 5 - 1, x = u * 0.19, y = -0.2 - 0.075 * u * u + 0.024 * Math.sin(i * 1.9), l = Math.hypot(x - px, y - py), a = Math.atan2(y - py, x - px), mx = (x + px) / 2, my = (y + py) / 2;
      if (i) on(mx, my, 1.006, () => b.box(0, 0, 0, l + 0.024, 0.034, 0.03, '#ffc04a', { ink: 0, emit: 1, rot: [0, 0, a] }));
      if (i) on(mx, my, 1.0, () => b.box(0, 0, 0, l + 0.05, 0.066, 0.03, '#3a161c', { ink: 0, rot: [0, 0, a] }));
      px = x; py = y;
    }
    on(-0.07, -0.245, 1.012, () => b.box(0, 0, 0, 0.044, 0.055, 0.03, '#fffdf0', { ink: 1, bevel: 0.008 }));
    b.pop();
    this.faceG = new THREE.Group(); this.body.add(this.faceG);
    this.faceM = this.own(this.mesh(b, mats().toon, this.faceG));
    const e = new Toy(); e.push(0, 0, 0, 0, 0, 0, R);
    for (const q of [-1, 1]) { ball(e, q * 0.21, 0.11, 0.985, 0.05, 0.062, 0.05, '#1c1220', { ink: 0 }); bead(e, q * 0.21 - 0.018, 0.137, 1.026, 0.016, '#ffffff'); }
    e.pop(); this.eyesM = this.own(this.mesh(e, mats().toon, this.faceG));
  }
  buildAurora() {
    const R = this.R, K = this.K, g = new THREE.CylinderGeometry(1.34 * R, 1.18 * R, 0.5 * R, 64, 1, true);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: K.AURORA_VS, fragmentShader: K.AURORA_FS, side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: SHARED.uTime, uDetail: { value: detailTexture() } } }));
    m.position.y = 0.62 * R; m.rotation.x = 0.16; m.renderOrder = 3; this.root.add(m); this.aurora = m;
  }
  buildSite(s) {
    const R = this.R, K = this.K, T = mats(), bk = [new Toy(), new Toy(), new Toy()];
    for (const b of bk) b.push(0, 0, 0, 0, 0, 0, R);
    const col = (c) => (c instanceof THREE.Color ? c : new THREE.Color(c)), add = (g) => { s.glows.push(g); return g; };
    s.glow = (shape, x, y, z, size, hex, a, when = 0, mode = '', ph = 0) => add({ shape: K.SHAPE[shape], x: x * R, y: y * R, z: z * R, size: size * R, col: col(hex), a, when, mode, ph, h: 0, per: 1, drift: 0, gate: null, fan: 0 });
    // rises h over per seconds and fades (h below 0: it falls), swinging by drift
    s.rise = (shape, x, y, z, size, hex, a, when, h, per, ph, drift) => add({ shape: K.SHAPE[shape], x: x * R, y: y * R, z: z * R, size: size * R, col: col(hex), a, when, mode: 'rise', ph, h: h * R, per, drift: drift * R, gate: null, fan: -1 });
    s.part = (m, when) => { m.userData.when = when; s.in.add(m); s.parts.push(m); this.own(m); return m; };
    s.mover = (fn, mat, anim, when = 0) => { const b = new Toy(); b.push(0, 0, 0, 0, 0, 0, R); fn(b); b.pop(); const m = s.part(this.mesh(b, T[mat]), when); if (anim) s.movers.push({ m, anim }); return m; };
    s.glass = (fn, when = 0, anim = null) => { const b = new Toy(); b.push(0, 0, 0, 0, 0, 0, R); fn({ __proto__: b, ell: (...a) => b.ell(...a.slice(0, 7), { ...a[7], ink: 0, ao: 0 }), box: (...a) => b.box(...a.slice(0, 7), { ...a[7], ink: 0, ao: 0 }), lathe: (...a) => b.lathe(...a.slice(0, 6), { ...a[6], ink: 0, ao: 0 }) }); b.pop(); const m = s.part(this.mesh(b, T.glass), when); m.renderOrder = 2; if (anim) s.movers.push({ m, anim }); return m; };
    (PLACES[s.id] || PLACES.snore)(s, bk[0], bk[1], bk[2], K);
    bk.forEach((b, i) => { b.pop(); if (b.P.length) s.part(this.mesh(b, T.toon), i); });
    // supplies again: a crate with a ribbon
    s.mover((b) => { b.box(0, 0.055, 0, 0.12, 0.1, 0.1, '#e2a350', { bevel: 0.01 }); b.box(0, 0.055, 0, 0.026, 0.106, 0.106, '#e8447a', { ink: 0 }); b.box(0, 0.055, 0, 0.126, 0.106, 0.024, '#e8447a', { ink: 0 }); for (const q of [-1, 1]) b.part(G.bead, X(q * 0.026, 0.122, 0, 0.028, 0.018, 0.016, 0, 0, q * 0.4), '#ff8fc0', { ink: 1 }); }, 'toon', (m, t) => { m.position.set(0.02 * R, R * (0.03 + 0.05 * hop(t, 2.2, 0.45)), 0.27 * R); m.rotation.y = 0.3; m.scale.setScalar(1.25); }, AGAIN);
    s.glow('glow', 0.02, 0.12, 0.29, 0.42, '#7dff8a', 0.6, AGAIN, 'flicker'); s.glow('star4', 0.08, 0.2, 0.32, 0.16, '#ffffff', 1, AGAIN, 'twinkle', 0);
    this.stateOf(s, false, false);
  }

  // ---- state
  stateOf(s, done, again) {
    s.state = done ? FIN : RAW; s.again = again;
    for (const m of s.parts) { const q = m.userData.when; m.visible = q === 0 || q === s.state || (q === AGAIN && again); }
  }
  setFp(on, force = false) {
    if (on === this.fp && !force) return;
    this.fp = on;
    for (let i = 0; i < 3; i++) {
      const s = this.sites[i], n = on ? s.n3 : s.n2;
      seat(s.g.matrix, n, this.R * 0.985, on); s.g.matrixWorldNeedsUpdate = true;
      if (this.siteU) this.siteU.uSite.value[i].copy(n);
    }
    if (this.heroG) { seat(this.heroG.matrix, on ? _a.set(0, 1, 0).clone() : this.heroN, this.R * 0.985, on, this.W.lean); this.heroG.matrixWorldNeedsUpdate = true; }
    this.faceSet = false;
  }

  // ---- every frame
  update(w, dt, layer) {
    const p = this.p, R = this.R, t = (this.t += dt), fp = this.fp, pl = w && w.player;
    this.root.position.set(p.x, -0.3 * R, p.y);
    let sc = 1, jolt = 0;
    if (this.squish > 0) { this.squish = Math.max(0, this.squish - dt * 2.5); sc -= 0.05 * Math.sin(this.squish * 12) * this.squish; }
    if (this.look === 'moss') sc += 0.008 * Math.sin(t * 1.75);                            // it breathes with the snoring
    let dx = 0, dz = 1, far = 1e9;
    if (pl) { dx = pl.x - p.x; dz = pl.y - p.y; far = Math.sqrt(dx * dx + dz * dz); }
    if (this.look === 'lava' && far < 1400) { const k = t % 7; if (k < 0.7) jolt = Math.sin(k * 60) * (0.7 - k) * 0.03; } // the tummy rumbles
    this.body.scale.setScalar(sc); this.body.rotation.set(0, 0, jolt);
    // the hero looks at the ship: a glance in classic, all the way round in 3D
    if (this.heroT) {
      let want = fp ? Math.atan2(dx, dz) : clamp(Math.atan2(dx, dz + 500) * (far < 2500 ? 0.8 : 0), -0.7, 0.7), d = want - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw = this.faceSet ? this.yaw + d * Math.min(1, dt * 1.6) : want; this.faceSet = true;
      this.heroT.rotation.y = this.yaw; this.W.heroAnim(this.hero, t, this);
    }
    if (this.faceG) this.turnFace(dt, t, dx, dz, far);
    // the places
    for (let i = 0; i < 3; i++) {
      const s = this.sites[i], q = p.sites[i], done = !!q.done, again = done && !!q.again;
      if (done !== (s.state === FIN) || again !== s.again) { if (done && s.state === RAW && this.seen) s.popT = 1.4; this.stateOf(s, done, again); if (this.siteU) this.siteU.uDone.value.setComponent(i, done ? 1 : 0); }
      s.in.scale.set(1, 1, 1); s.in.position.set(0, 0, 0);
      if (s.anim) s.anim(t);
      if (s.popT > 0) { s.popT -= dt; const k = clamp((1.4 - s.popT) / 0.6, 0, 1), b = k < 1 ? 0.35 + 0.65 * (1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2) : 1; s.in.scale.multiplyScalar(Math.max(0.1, b)); }
      for (let j = 0; j < s.movers.length; j++) { const m = s.movers[j]; const v = m.m.userData.when; if (v === 0 || v === s.state || (v === AGAIN && s.again)) m.anim(m.m, t); }
    }
    this.seen = true;
    this.root.updateMatrixWorld(true);
    this.drawGlows(layer.glow, t, w);
  }
  turnFace(dt, t, dx, dz, far) {
    let yaw, pitch;
    if (this.fp) { yaw = Math.atan2(dx, dz); pitch = 0.13; } // under the places, so that they never stand on its nose
    else { // the middle of the disc is where the camera looks: the face drifts a little toward the ship from there
      const l = far > 1 ? Math.min(1, 2200 / far) * 0.14 : 0, k = far > 1 ? 1 / far : 0;
      yaw = -0.32 + dx * k * l; pitch = -0.93 + dz * k * l;
    }
    let d = yaw - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    const q = this.faceSet ? Math.min(1, dt * 1.8) : 1; this.faceSet = true;
    this.yaw += d * q; this.pitch += (pitch - this.pitch) * q;
    this.faceG.rotation.set(this.pitch, this.yaw, 0.03 * Math.sin(t * 0.7), this.fp ? 'YXZ' : 'XYZ');
    // blink, and look the last bit with the pupils
    const b = t % 4.3; this.eyesM.scale.y = b < 0.14 ? 0.15 : 1; this.eyesM.position.y = b < 0.14 ? 0.095 * this.R : 0;
    this.eyesM.position.x = clamp(d, -1, 1) * 0.045 * this.R;
  }

  drawGlows(B, t, w) {
    const K = this.K, GQ = K.GQ, R = this.R, S = K.SHAPE;
    for (let i = 0; i < 3; i++) {
      const s = this.sites[i];
      for (let j = 0; j < s.glows.length; j++) {
        const g = s.glows[j];
        if (g.when && g.when !== s.state && !(g.when === AGAIN && s.again)) continue;
        let a = g.a, size = g.size, x = g.x, y = g.y, z = g.z;
        if (g.mode === 'rise') {
          const k = fr(t / g.per + g.ph);
          y += g.h * k; a *= Math.min(1, k * 6) * (1 - k * k); size *= 0.65 + 0.5 * k;
          if (g.fan >= 0) { x += Math.cos(g.fan) * g.drift * k; z += Math.sin(g.fan) * g.drift * k; } else x += Math.sin(k * 5 + g.ph * 9) * g.drift;
          if (g.gate) a *= g.gate();
        } else if (g.mode === 'flicker') a *= 0.8 + 0.2 * Math.sin(t * 5 + g.x) * Math.sin(t * 8.3);
        else if (g.mode === 'twinkle') { const k = fr(t / 2.4 + g.ph); if (k > 0.35) continue; const q = Math.sin((k / 0.35) * Math.PI); a *= q; size *= 0.5 + 0.7 * q; }
        else if (g.mode === 'peep') { const k = fr(t / 5.5); if (k > 0.86 || (k > 0.4 && k < 0.425)) continue; x += Math.sin(t * 0.8) * 0.012 * R; }
        if (a < 0.01) continue;
        _a.set(x, y, z).applyMatrix4(s.in.matrixWorld);
        GQ[0] = _a.x; GQ[1] = _a.y; GQ[2] = _a.z; GQ[3] = GQ[4] = size; GQ[5] = g.shape === S.star4 ? t * 0.6 + g.ph * 6 : g.shape === S.note || g.shape === S.heart || g.shape === S.zee ? 0.22 * Math.sin(t * 2 + g.ph * 9) : 0; GQ[6] = a; GQ[7] = g.shape === S.ring ? 0.12 : 0.15; GQ[8] = 0;
        B.put(g.shape, g.col);
      }
      if (s.popT > 0) { // just explored: a ring of stars
        const k = 1 - s.popT / 1.4;
        _b.set(0, 0.2 * R, 0).applyMatrix4(s.in.matrixWorld);
        for (let j = 0; j < 14; j++) { const an = (j / 14) * TAU + k, d = (0.15 + 0.5 * ease(k)) * R; _a.set(Math.cos(an) * d, 0.2 * R + Math.sin(an) * d, 0.12 * R).applyMatrix4(s.g.matrixWorld); GQ[0] = _a.x; GQ[1] = _a.y; GQ[2] = _a.z; GQ[3] = GQ[4] = R * 0.17 * (1 - 0.4 * k); GQ[5] = t * 3 + j; GQ[6] = 1 - k * k; GQ[7] = 0.15; GQ[8] = 0; B.put(S.star4, PARTY[j % 6]); }
      }
    }
    // motes: spores, glints, dust, snow or sparks round the whole world
    const mo = this.W.motes;
    for (let i = 0; i < this.motes.length; i++) {
      const g = this.motes[i], k = fr(t * g.f + g.ph), h = 1.03 + mo.up * (mo.fall ? 1 - k : k), an = t * 0.05;
      const cs = Math.cos(an), sn = Math.sin(an);
      GQ[0] = this.root.position.x + (g.x * cs - g.z * sn) * h * R; GQ[1] = this.root.position.y + (g.y + (mo.fall ? 0.35 - 0.7 * k : 0)) * h * R; GQ[2] = this.root.position.z + (g.x * sn + g.z * cs) * h * R;
      GQ[3] = GQ[4] = mo.size * R; GQ[5] = t * 0.4 + i; GQ[6] = mo.a * Math.sin(k * Math.PI); GQ[7] = 0.15; GQ[8] = 0;
      B.put(S[mo.shape], g.col);
    }
    // a soft light round the world, so that it is found from far away
    GQ[0] = this.root.position.x; GQ[1] = this.root.position.y - (this.fp ? 0 : 0.9 * R); GQ[2] = this.root.position.z; GQ[3] = GQ[4] = (this.fp ? 5 : 8) * R; GQ[5] = 0; GQ[6] = 0.07; GQ[7] = 0.15; GQ[8] = this.fp ? 0 : 1;
    B.put(S.glow, _col.copy(this.atmo.material.uniforms.uCol.value));
  }

  dispose() {
    for (const m of this.owned) m.geometry.dispose();
    this.groundM.dispose(); this.atmo.material.dispose();
    if (this.aurora) { this.aurora.geometry.dispose(); this.aurora.material.dispose(); }
  }
}
