// Planets, the sun, asteroids and the pirate belt (60 §2): the seven fluffy animal planets with their v1 faces, moods,
// atmospheres, clouds, rings, moons, satellites, landmarks and role stations; the sun in sunglasses with a living
// corona; asteroid variety and the belt dressing; allied and home-port dressing. The five wild worlds (91 5) have a file of
// their own, wildview.js: this layer makes, places, squishes and frees them like its planets, and lends them its glow batch.
//
// Exports
//   BodyLayer         scene layer (90 8.2). new BodyLayer(parent) adds its objects to `parent` (the THREE.Scene).
//     build(w)        (re)link to a world: reads w.planets, w.wilds, w.asteroids, w.sun (v1 shapes: planets are PLANETS rows with
//                     x, y, w; asteroids { orbitR, ang0, w, radius, x, y, seed }). Planet and sun models are baked once per
//                     planet id and kept across worlds. sync() calls it by itself when it sees a different world.
//     sync(w, simDt, fxDt, cam)   once per frame. Allocates no objects: the per-frame glows and instance matrices pass their
//                     numbers through scratch arrays (GQ, ZM) so V8 boxes none of them; 0.1 to 0.8 KB a frame of boxed
//                     numbers remain inside three.js setters. Everything here runs on fxDt (it keeps moving behind a
//                     planet menu; 0 in the pause menu); positions come from the sim bodies. Reads w.player (look-at,
//                     lab dishes, sun giggle, fireworks), w.nearPlanet (hail), w.t (belt turn), w.props (kind 'rock'
//                     draw in the asteroid meshes, 60 7.3), and from the camera.js object `cam`: cam.focus {x, y},
//                     cam.h (camera height = visible world height) and cam.aspect (optional, default 16/9) to switch
//                     whole groups off when they cannot be on screen (60 3.2). With cam = null everything is drawn.
//                     The caller advances SHARED.uTime with light.tick(fxDt) and calls light.setView before rendering.
//                     3D mode (w.fp, read by build and sync): the crew looks at these bodies from the side, so faces, the
//                     sun's rays and upright moons turn toward the crew's ship (all its viewports stand on it) instead of
//                     up to the shared camera; what lies flat on the flight plane there (hazes, lighthouse beams, the
//                     flare's ring) turns to the eye; the belt's pebbles and dust spread above and below the plane.
//                     Hand it a cam with a large h (fpcams.js cull) and nothing is ever switched off. Classic is untouched
//     event(ev)       dock {planet, home} and ui {name: 'hail'} (head pop, eyes widen; hearts at the home port),
//                     flareWarn {secs} and flare (sun swell, O mouth, flare ring), crash near a planet (it squishes).
//     setAllegiance(ally, homePort, crown)   allied bunting and gold rim on the ally's planets; at the home port a
//                     flagpole, lighthouse sweep, shuttles and fireworks; crown = won (fireworks at every allied
//                     planet, a gold crown on the flagpole). Call on load, on `pledge`, `homePort` and victory.
//     setPlanetMood(planetId, tier)   'HOSTILE' | 'WARY' | 'NEUTRAL' | 'FRIENDLY' | 'ALLIED' (60 2.2). Call on load and on
//                     every `repTier`. Unset planets show NEUTRAL (ALLIED on the ally's planets).
//     stats()         { draws, tris } of what is switched on (dev pages and the gallery; walks the scene, not per frame).
//     onSound         null, or (name, x, y) => void: called once per home-port firework burst ('firework') and per
//                     sunglasses glint ('glint'), with sim-plane x, y; main.js points it at the audio router's at().
//     planets, wilds  Map id -> view: the seven planets, and apart from them the wild worlds (WildView)
//     dispose()       removes and frees what it made (shared materials stay; they are module singletons).
// Budgets as built: 9 to 15 draw calls per visible planet (atmosphere, fluff, face, 2 pupils, 2 lids when shut,
// expression, clouds, rings, moons, role station; +3 allied) and 17,400 to 20,100 triangles (at most 21,900 with the
// allied, home-port and victory dressing; 60 2.1 caps a planet at 22,000): tufts are 9-sided caps standing on the surface, moons,
// rings and props bake at the kit's 'play' tessellation. 9 draw calls for the sun, 6 for every asteroid and mission rock,
// 3 for the belt dressing, and 1 for every glow (halos, hazes, lanterns, glints, sweeps, fireworks) through a local
// instanced quad batch that uses the FxQuads vertex layout (60 6.3), so a later wiring step can route it to fx.frameQuad.
// Bakes use the ship kit's Bake (one vertex format and colour convention); planets carry no ink, props and moons do.
import * as THREE from '../../vendor/three.module.min.js';
import { Bake, tint } from './shipkit.js';
import { SHARED, GLSL, ToonLit, INK, markRange } from './light.js';
import { detailTexture, noise2, fbm3, mulberry } from './sky.js';
import { FACTIONS, SUN } from '../sim/data.js';
import { PLANET_INFO } from '../sim/campdata.js';
import { WildView } from './wildview.js';

const TAU = Math.PI * 2;
const FACE_TILT = -1.02; // tips the face up toward the camera (v1)
const TIERS = ['HOSTILE', 'WARY', 'NEUTRAL', 'FRIENDLY', 'ALLIED'];

// scratch (sync allocates no objects)
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _s = new THREE.Vector3();
const SRND = mulberry(424242);
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _e = new THREE.Euler(), _c = new THREE.Color();
const _AX = new THREE.Vector3();

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hyp = (x, y) => Math.sqrt(x * x + y * y); // Math.hypot boxes its result in V8: this one inlines (sync is per frame)
const hash1 = (n) => { const h = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return h - Math.floor(h); }; // render-only, no allocation
const ease = (k) => k * k * (3 - 2 * k);
// T(x, y, z) * Rz(th) * S(sx, sy, sz) written straight into a matrix array at o. The numbers travel in ZM
// [x, y, z, th, sx, sy, sz] rather than as arguments: a double passed to a call V8 does not inline is boxed (allocates).
const ZM = new Float64Array(7);
function zmat(e, o) {
  const c = Math.cos(ZM[3]), s = Math.sin(ZM[3]), sx = ZM[4], sy = ZM[5];
  e[o] = c * sx; e[o + 1] = s * sx; e[o + 2] = 0; e[o + 3] = 0;
  e[o + 4] = -s * sy; e[o + 5] = c * sy; e[o + 6] = 0; e[o + 7] = 0;
  e[o + 8] = 0; e[o + 9] = 0; e[o + 10] = ZM[6]; e[o + 11] = 0;
  e[o + 12] = ZM[0]; e[o + 13] = ZM[1]; e[o + 14] = ZM[2]; e[o + 15] = 1;
}

// ---------------------------------------------------------------- the glow batch (FxQuads layout, frame mode only)
const SHAPE = { glow: 0, ring: 1, star4: 2, wedge: 3, disc: 4, zee: 5, heart: 6, beam: 7, note: 8 };
const GLOW_VS = `
attribute vec4 aPos, aSize, aCol, aMisc;
varying vec2 vUv; varying vec4 vCol; varying float vShape, vParam;
void main(){
  vUv = uv; vCol = aCol; vShape = aSize.z; vParam = aSize.w;
  vec2 c = position.xy * aSize.xy;
  float cr = cos(aPos.w), sr = sin(aPos.w);
  c = vec2(cr * c.x - sr * c.y, sr * c.x + cr * c.y);
  vec4 mv;
  if (aMisc.x > 1.5) {                                          // a beam along (cos rot, 0, sin rot), its width turned to the eye
    vec3 d = vec3(cr, 0.0, sr), w = cross(d, cameraPosition - aPos.xyz);
    mv = viewMatrix * vec4(aPos.xyz + d * (position.x * aSize.x) + w / max(length(w), 1.0) * (position.y * aSize.y), 1.0);
  } else if (aMisc.x > 0.5) mv = viewMatrix * vec4(aPos.x + c.x, aPos.y, aPos.z + c.y, 1.0);
  else { mv = viewMatrix * vec4(aPos.xyz, 1.0); mv.xy += c; }
  gl_Position = projectionMatrix * mv;
}`;
const GLOW_FS = `
varying vec2 vUv; varying vec4 vCol; varying float vShape, vParam;
void main(){
  vec2 p = vUv * 2.0 - 1.0; float r = length(p), a = 0.0; int s = int(vShape + 0.5);
  if (s == 0) a = exp(-4.0 * r * r) * (1.0 - smoothstep(0.8, 1.0, r));
  else if (s == 1) a = 1.0 - smoothstep(0.0, max(vParam, 0.01), abs(r - 0.85));
  else if (s == 2) { a = (max(0.0, 1.0 - abs(p.x) * 7.0) * (1.0 - abs(p.y)) + max(0.0, 1.0 - abs(p.y) * 7.0) * (1.0 - abs(p.x))) * 0.9 + exp(-16.0 * r * r); }
  else if (s == 3) { vec2 q = vec2(p.x + 1.0, p.y); float an = abs(atan(q.y, q.x));
    a = (1.0 - smoothstep(vParam * 0.55, vParam, an)) * smoothstep(0.85, 1.05, q.x) * (1.0 - smoothstep(1.75, 2.0, q.x)); }
  else if (s == 4) a = 1.0 - smoothstep(1.0 - max(vParam, 0.02), 1.0, r);
  else if (s == 5) { vec2 q = abs(p); float bar = step(q.x, 0.62) * (step(abs(p.y - 0.62), 0.14) + step(abs(p.y + 0.62), 0.14));
    float dg = step(abs(p.x + p.y * 0.95), 0.16) * step(q.y, 0.62); a = clamp(bar + dg, 0.0, 1.0); }
  else if (s == 7) { float u = vUv.x, wd = 0.10 + 0.90 * u, v = abs(p.y) / wd; a = (1.0 - u) * (1.0 - u) * exp(-3.5 * v * v) * (1.0 - smoothstep(0.7, 1.0, v)) / (0.35 + u); }
  else if (s == 8) { vec2 q = vec2(p.x + 0.26, (p.y + 0.55) * 1.3); float st = step(abs(p.x - 0.02), 0.07) * step(abs(p.y - 0.12), 0.68);  // a quaver
    float fl = step(0.0, p.x) * step(p.x, 0.5) * step(abs(p.y - 0.62 + p.x * 0.75), 0.17); a = max(max(1.0 - smoothstep(0.30, 0.36, length(q)), st), fl); }
  else { vec2 q = vec2(p.x, p.y * 1.1 + 0.25); float h = pow(q.x * q.x + q.y * q.y - 0.45, 3.0) - q.x * q.x * q.y * q.y * q.y; a = 1.0 - smoothstep(-0.01, 0.01, h); }
  if (a <= 0.002) discard;
  gl_FragColor = vec4(vCol.rgb * a * vCol.a, 1.0);
  #include <colorspace_fragment>
}`;
// The glows drawn every frame pass their numbers in GQ = [x, y, z, sx, sy, rot, alpha, param, flat] and call
// G.put(shape, col): a double passed to a call V8 does not inline is boxed (garbage per frame). gqv(v) sets the position
// from a Vector3 and zeroes rot, param and flat. flat: 0 faces the eye, 1 lies on the plane, 2 is a beam (3D mode). G.add(...) with plain arguments stays for the occasional glows.
const GQ = new Float64Array(9);
const gqv = (v) => { GQ[0] = v.x; GQ[1] = v.y; GQ[2] = v.z; GQ[5] = 0; GQ[7] = 0; GQ[8] = 0; };
class GlowBatch {
  constructor(parent, cap, order) {
    this.cap = cap; this.n = 0; this.parent = parent;
    const base = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
    g.index = base.index; g.setAttribute('position', base.attributes.position); g.setAttribute('uv', base.attributes.uv);
    this.data = new Float32Array(cap * 16);
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, 16, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPos', new THREE.InterleavedBufferAttribute(this.buf, 4, 0));
    g.setAttribute('aSize', new THREE.InterleavedBufferAttribute(this.buf, 4, 4));
    g.setAttribute('aCol', new THREE.InterleavedBufferAttribute(this.buf, 4, 8));
    g.setAttribute('aMisc', new THREE.InterleavedBufferAttribute(this.buf, 4, 12));
    g.instanceCount = 0;
    this.geo = g;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: GLOW_VS, fragmentShader: GLOW_FS, transparent: true, depthWrite: false, depthTest: true,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = order;
    parent.add(this.mesh);
  }
  begin() { this.n = 0; }
  // put(shape, col): the same with the numbers taken from GQ (the per-frame glows use it; see GQ)
  put(shape, col) {
    const q = GQ, a = q[6];
    if (this.n >= this.cap || a <= 0.003) return;
    const d = this.data, o = this.n++ * 16;
    d[o] = q[0]; d[o + 1] = q[1]; d[o + 2] = q[2]; d[o + 3] = q[5];
    d[o + 4] = q[3]; d[o + 5] = q[4]; d[o + 6] = shape; d[o + 7] = q[7];
    d[o + 8] = col.r; d[o + 9] = col.g; d[o + 10] = col.b; d[o + 11] = a;
    d[o + 12] = q[8]; d[o + 13] = 0; d[o + 14] = 0; d[o + 15] = 0;
  }
  // col: a THREE.Color (linear). flat = 1 lays it on the X-Z plane at y, turned by rot.
  add(shape, x, y, z, sx, sy, rot, col, a, param = 0, flat = 0) {
    if (this.n >= this.cap || a <= 0.003) return;
    const d = this.data, o = this.n++ * 16;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = rot;
    d[o + 4] = sx; d[o + 5] = sy; d[o + 6] = shape; d[o + 7] = param;
    d[o + 8] = col.r; d[o + 9] = col.g; d[o + 10] = col.b; d[o + 11] = a;
    d[o + 12] = flat; d[o + 13] = 0; d[o + 14] = 0; d[o + 15] = 0;
  }
  end() {
    this.geo.instanceCount = this.n;
    markRange(this.buf, this.n * 16);
    this.mesh.visible = this.n > 0;
  }
  dispose() { this.parent.remove(this.mesh); this.geo.dispose(); this.mesh.material.dispose(); }
}

// ---------------------------------------------------------------- materials
const FLUFF_VS = `
attribute vec4 aColor; attribute vec4 aData;
uniform float uR;
varying vec3 vCol, vW, vN, vO, vR; varying float vFur, vD;
${GLSL.s2l}
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vO = position / uR; vR = normalize(mat3(modelMatrix) * position);
  float d = length(position) / uR; vD = d;
  vCol = s2l(aColor.rgb) * mix(0.6, 1.0, smoothstep(0.88, 1.12, d));
  vFur = aData.w / 255.0;
  gl_Position = projectionMatrix * (viewMatrix * wp);
}`;
const FLUFF_FS = `
uniform vec3 uKeyDir, uSunPos, uSunCol, uRim;
varying vec3 vCol, vW, vN, vO, vR; varying float vFur, vD;
${GLSL.ramp3soft}${GLSL.noise}
void main(){
  vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
  float body = 1.0 - smoothstep(1.12, 1.3, vD);                // ears and tails stand off the body
  vec3 Ns = normalize(mix(N, normalize(vR), 0.7 * body * (0.3 + 0.7 * vFur))); // sheen follows the outline, not every tuft
  float sunSide = smoothstep(0.10, 0.20, dot(N, normalize(uSunPos - vW)));
  vec3 c = vCol * ramp3soft(dot(N, uKeyDir)) * (1.0 + uSunCol * sunSide);
  float st = noise3(vec3(vO.x * 30.0, vO.y * 5.0, vO.z * 30.0)) * 0.7 + noise3(vec3(vO.x * 70.0, vO.y * 12.0, vO.z * 70.0)) * 0.6;
  float fur = 1.0 - 0.10 * vFur * st * 1.4;
  float nv = max(dot(Ns, V), 0.0);
  vec3 sheen = mix(vCol * 1.6 + 0.04, uRim, 0.4);
  c = c * fur + sheen * pow(1.0 - nv, 2.0) * 0.38 * vFur + uRim * pow(1.0 - nv, 4.0) * 0.25 * (0.4 + 0.6 * body) * (0.35 + 0.65 * vFur);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
function fluffMat(R, rimHex) {
  return new THREE.ShaderMaterial({
    vertexShader: FLUFF_VS, fragmentShader: FLUFF_FS,
    uniforms: { uKeyDir: SHARED.uKeyDir, uSunPos: SHARED.uSunPos, uSunCol: SHARED.uSunCol, uR: { value: R }, uRim: { value: new THREE.Color(rimHex) } },
  });
}
const ATMO_VS = `
varying vec3 vNv, vV;
void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vNv = normalMatrix * normal; vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`;
const ATMO_FS = `
uniform vec3 uCol; uniform float uStrength, uIn, uBand;
varying vec3 vNv, vV;
void main(){
  float t = abs(dot(normalize(vNv), normalize(vV)));
  float a = pow(clamp(t / uIn, 0.0, 1.0), 2.0) * uStrength;
  if (uBand > 0.0) a *= 1.0 - smoothstep(uIn, uIn + uBand, t);   // a ring that stands off the limb
  gl_FragColor = vec4(uCol * a, 1.0);
  #include <colorspace_fragment>
}`;
function atmoMat(hex, strength, shell = 1.2, band = 0) {
  return new THREE.ShaderMaterial({
    vertexShader: ATMO_VS, fragmentShader: ATMO_FS, side: THREE.BackSide, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uCol: { value: new THREE.Color(hex) }, uStrength: { value: strength }, uIn: { value: Math.sqrt(1 - 1 / (shell * shell)) }, uBand: { value: band } },
  });
}

// Asteroids: ToonLit plus a per-instance surface kind (stone, rust, ice, gold, crystal) painted in the shader.
const ROCK_VS = `
attribute vec4 aColor; attribute float aInk; attribute float aKind;
uniform float uPxWorld, uInkPx;
varying vec3 vCol, vW, vN, vO; varying float vInk, vKind;
${GLSL.s2l}
void main(){
  vec4 lp = instanceMatrix * vec4(position, 1.0);
  vec3 nW = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
  float sc = length(instanceMatrix[0].xyz);
  vec4 wp = modelMatrix * lp;
  vec4 mv = viewMatrix * wp;
  if (aInk > 0.5) mv.xyz += normalize(mat3(viewMatrix) * nW) * min(uInkPx * uPxWorld * -mv.z, 0.07 * sc);
  gl_Position = projectionMatrix * mv;
  vCol = s2l(aColor.rgb) * instanceColor; vInk = aInk; vW = wp.xyz; vN = nW; vO = position; vKind = aKind;
}`;
const ROCK_FS = `
uniform vec3 uKeyDir, uSunPos, uSunCol, uInkColor; uniform float uTime;
varying vec3 vCol, vW, vN, vO; varying float vInk, vKind;
${GLSL.ramp3}${GLSL.noise}
void main(){
  vec3 c;
  if (vInk > 0.5) c = uInkColor;
  else {
    vec3 N = normalize(vN);
    c = vCol;
    int k = int(vKind + 0.5);
    float n = noise3(vO * 5.0 + vKind * 3.1);
    if (k == 1) c = mix(c, vec3(0.85, 0.32, 0.08), step(0.80, n) * 0.85);
    vec3 lit = c * ramp3(dot(N, uKeyDir));
    lit *= 1.0 + uSunCol * smoothstep(0.10, 0.20, dot(N, normalize(uSunPos - vW)));
    if (k == 2) { float nv = max(dot(N, normalize(cameraPosition - vW)), 0.0); lit += vec3(0.35, 0.55, 0.65) * pow(1.0 - nv, 3.0) * 0.6; }
    if (k == 3 || k == 4) {
      float v = noise3(vO * 3.2 + 11.0), vein = 1.0 - smoothstep(0.0, 0.035, abs(v - 0.5));
      vec3 g = k == 3 ? vec3(1.0, 0.62, 0.07) : mix(vec3(1.0, 0.16, 0.7), vec3(0.16, 0.9, 1.0), step(0.5, noise3(vO * 1.3)));
      lit = mix(lit, g * (0.8 + 0.5 * sin(uTime * 3.0 + vO.x * 9.0)), vein * 0.9);
    }
    c = lit;
  }
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
function rockMat() {
  return new THREE.ShaderMaterial({
    vertexShader: ROCK_VS, fragmentShader: ROCK_FS,
    uniforms: { uKeyDir: SHARED.uKeyDir, uSunPos: SHARED.uSunPos, uSunCol: SHARED.uSunCol, uTime: SHARED.uTime,
      uPxWorld: SHARED.uPxWorld, uInkPx: SHARED.uInkPx, uInkColor: { value: new THREE.Color(INK) } },
  });
}

// The sun: unlit vertex colours, lenses (emissive byte) get the sweeping glint.
const SUNFACE_VS = `
attribute vec4 aColor;
varying vec3 vCol, vL, vNv; varying float vLens;
${GLSL.s2l}
void main(){ vCol = s2l(aColor.rgb); vLens = aColor.a; vL = position; vNv = normalMatrix * normal;
  gl_Position = projectionMatrix * (modelViewMatrix * vec4(position, 1.0)); }`;
const SUNFACE_FS = `
uniform float uGlint, uR;
varying vec3 vCol, vL, vNv; varying float vLens;
void main(){
  vec3 c = vCol * (0.78 + 0.22 * max(normalize(vNv).z, 0.0));
  float band = 1.0 - smoothstep(0.0, 0.045 * uR, abs(vL.x + vL.y * 0.7 - uGlint));
  c += vec3(1.0) * band * vLens * 0.9 + vec3(0.25, 0.2, 0.35) * vLens * smoothstep(0.0, 0.2 * uR, vL.y - 0.12 * uR);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
const SURF_VS = `
varying vec2 vUv; varying vec3 vNv, vV;
void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vNv = normalMatrix * normal; vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`;
const SURF_FS = `
uniform sampler2D uMap; uniform float uTime, uHot;
varying vec2 vUv; varying vec3 vNv, vV;
void main(){
  vec3 c = texture2D(uMap, vUv + vec2(uTime * 0.004, 0.0)).rgb;
  float nv = max(dot(normalize(vNv), normalize(vV)), 0.0);
  c = mix(c * vec3(1.0, 0.78, 0.5), c, smoothstep(0.0, 0.55, nv)) * (1.0 + uHot);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
const LIMB_FS = `
uniform vec3 uCol; uniform float uAmt;
varying vec2 vUv; varying vec3 vNv, vV;
void main(){ float nv = max(dot(normalize(vNv), normalize(vV)), 0.0); gl_FragColor = vec4(uCol * pow(1.0 - nv, 3.0) * uAmt, 1.0);
  #include <colorspace_fragment>
}`;
const CORONA_VS = `
varying vec2 vP;
uniform float uR;
void main(){ vP = position.xy / uR; gl_Position = projectionMatrix * (modelViewMatrix * vec4(position, 1.0)); }`;
const CORONA_FS = `
uniform float uTime, uReach, uAmt;
varying vec2 vP;
${GLSL.noise}
void main(){
  float rho = length(vP), a = atan(vP.y, vP.x);
  float n = noise3(vec3(cos(a) * 3.0, sin(a) * 3.0, rho * 4.0 - uTime * 0.5)) * 0.7 + noise3(vec3(cos(a) * 7.0, sin(a) * 7.0, rho * 6.0 - uTime * 0.9)) * 0.3;
  float L = (0.35 + 0.65 * n) * uReach;
  float i = 1.0 - smoothstep(0.0, 1.3 * L, rho - 1.0);
  vec3 c0 = vec3(1.0, 0.92, 0.58), c1 = vec3(1.0, 0.69, 0.07), c2 = vec3(1.0, 0.34, 0.03), c3 = vec3(1.0, 0.1, 0.012);
  vec3 c = i > 0.66 ? mix(c1, c0, (i - 0.66) / 0.34) : i > 0.33 ? mix(c2, c1, (i - 0.33) / 0.33) : mix(c3, c2, i / 0.33);
  float al = smoothstep(0.0, 0.35, i) * uAmt;
  gl_FragColor = vec4(c * al, 1.0);
  #include <colorspace_fragment>
}`;
const HEAT_VS = `
varying vec2 vP;
void main(){ vP = position.xy; gl_Position = projectionMatrix * (modelViewMatrix * vec4(position, 1.0)); }`;
const HEAT_FS = `
uniform float uTime, uR, uHeatR;
varying vec2 vP;
${GLSL.noise}
void main(){
  float rho = length(vP), a = atan(vP.y, vP.x);
  float k = clamp((rho - uR) / (uHeatR - uR), 0.0, 1.0);
  float al = pow(1.0 - k, 1.5) * 0.30 * (0.6 + 0.4 * sin(22.0 * k - 3.0 * uTime + 2.0 * noise3(vec3(cos(a) * 2.0, sin(a) * 2.0, uTime * 0.1))));
  al += 0.35 * (1.0 - smoothstep(0.0, 0.012, abs(k - 0.985)));
  vec3 c = mix(vec3(1.0, 0.25, 0.05), vec3(1.0, 0.64, 0.2), 1.0 - k);
  gl_FragColor = vec4(c * al, 1.0);
  #include <colorspace_fragment>
}`;
const AURORA_VS = `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * (modelViewMatrix * vec4(position, 1.0)); }`;
const AURORA_FS = `
uniform float uTime; uniform sampler2D uDetail;
varying vec2 vUv;
void main(){
  float n = texture2D(uDetail, vec2(vUv.x * 4.0 + uTime * 0.02, 0.15 + vUv.y * 0.08)).r;
  float n2 = texture2D(uDetail, vec2(vUv.x * 9.0 - uTime * 0.035, 0.6 + uTime * 0.01)).r;
  float curtain = smoothstep(0.3, 0.75, n * 0.6 + n2 * 0.55) * smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
  vec3 c = mix(vec3(0.21, 1.0, 0.27), vec3(0.45, 0.27, 1.0), smoothstep(0.15, 0.85, vUv.y));
  gl_FragColor = vec4(c * curtain * 0.32, 1.0);
  #include <colorspace_fragment>
}`;
const DUST_VS = `
varying vec2 vP;
void main(){ vP = position.xy; gl_Position = projectionMatrix * (modelViewMatrix * vec4(position, 1.0)); }`;
const DUST_FS = `
uniform sampler2D uDetail; uniform vec3 uCol;
varying vec2 vP;
void main(){
  float rho = length(vP), a = atan(vP.y, vP.x) / 6.2831853 + 0.5;
  float k = (rho - 6300.0) / 1400.0;
  float edge = smoothstep(0.0, 0.35, k) * (1.0 - smoothstep(0.65, 1.0, k));
  float s = texture2D(uDetail, vec2(a * 24.0, k * 0.6)).r * 0.65 + texture2D(uDetail, vec2(a * 61.0, k * 1.7)).r * 0.55;
  float al = 0.5 * edge * smoothstep(0.25, 0.85, s);
  gl_FragColor = vec4(uCol, al);
  #include <colorspace_fragment>
}`;
// Clouds: soft white puffs, lit like everything else, with edges that fade so they read as vapour, not marshmallow.
const CLOUD_VS = `
attribute vec4 aColor;
varying vec3 vCol, vW, vN;
${GLSL.s2l}
void main(){
  vec4 wp = modelMatrix * (instanceMatrix * vec4(position, 1.0));
  vN = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal)); vW = wp.xyz;
  vCol = s2l(aColor.rgb) * instanceColor;
  gl_Position = projectionMatrix * (viewMatrix * wp);
}`;
const CLOUD_FS = `
uniform vec3 uKeyDir, uSunPos, uSunCol; uniform float uAlpha;
varying vec3 vCol, vW, vN;
${GLSL.ramp3soft}
void main(){
  vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
  vec3 c = vCol * mix(vec3(0.62, 0.66, 0.8), vec3(1.0), ramp3soft(dot(N, uKeyDir)).g);
  c *= 1.0 + uSunCol * smoothstep(0.10, 0.20, dot(N, normalize(uSunPos - vW)));
  float a = uAlpha * smoothstep(0.02, 0.5, max(dot(N, V), 0.0));
  gl_FragColor = vec4(c, a);
  #include <colorspace_fragment>
}`;
const FLAG_VS = `
uniform float uTime, uAmp;
varying vec2 vUv; varying float vShade;
void main(){ vUv = uv; vec3 p = position; float k = uv.x;
  float wv = sin(uTime * 4.0 - k * 6.0) * uAmp * k; p.z += wv; vShade = 0.8 + 0.25 * cos(uTime * 4.0 - k * 6.0) * k;
  gl_Position = projectionMatrix * (modelViewMatrix * vec4(p, 1.0)); }`;
const FLAG_FS = `
uniform sampler2D uMap; varying vec2 vUv; varying float vShade;
void main(){ vec4 t = texture2D(uMap, vUv); gl_FragColor = vec4(t.rgb * vShade, 1.0);
  #include <colorspace_fragment>
}`;

// ---------------------------------------------------------------- geometry helpers
const GEO = {
  sph: new THREE.SphereGeometry(1, 14, 10),
  sph12: new THREE.SphereGeometry(1, 12, 7),
  body: new THREE.SphereGeometry(1, 40, 26),
  sphLo: new THREE.SphereGeometry(1, 12, 8),
  puff: new THREE.SphereGeometry(1, 10, 6),
  tuft: new THREE.SphereGeometry(1, 9, 6),
  // a tuft without its buried bottom: the top 120 degrees of a 9 x 6 sphere, pole along +Y (stood on the surface normal;
  // the cut ring always lies inside the body sphere, so it never shows)
  tuftCap: new THREE.SphereGeometry(1, 9, 4, 0, Math.PI * 2, 0, Math.PI * 2 / 3),
  cloud: new THREE.SphereGeometry(1, 9, 5),
  shellLo: new THREE.SphereGeometry(1, 28, 14),
  shellRim: new THREE.SphereGeometry(1, 24, 12), // the allied gold rim: its alpha is 0 at the limb, so facets never show
  shell: new THREE.SphereGeometry(1, 40, 20),
  bead: new THREE.SphereGeometry(1, 8, 6),
  // allied dressing lines (3-sided tubes, scaled uniformly by the ring radius)
  buntLine: new THREE.TorusGeometry(1, 0.003 / 1.22, 3, 40),
  crownBand: new THREE.TorusGeometry(1, 0.01 / 0.035, 3, 16),
  cone: new THREE.ConeGeometry(1, 1, 16),
  cone8: new THREE.ConeGeometry(1, 1, 8),
  coneSeg: new THREE.ConeGeometry(1, 1, 16, 6),
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 14),
  cyl8: new THREE.CylinderGeometry(1, 1, 1, 8),
  dodeca: new THREE.DodecahedronGeometry(1, 0),
  ico: new THREE.IcosahedronGeometry(1, 0),
  halfDisc: new THREE.CircleGeometry(1, 28, Math.PI, Math.PI),
  disc: new THREE.CircleGeometry(1, 28),
  arcLow: new THREE.TorusGeometry(1, 0.15, 6, 20, Math.PI).rotateZ(Math.PI),
  arcUp: new THREE.TorusGeometry(1, 0.15, 6, 20, Math.PI),
  arcThin: new THREE.TorusGeometry(1, 0.07, 6, 24, Math.PI).rotateZ(Math.PI),
  ring: new THREE.TorusGeometry(1, 0.08, 8, 48),
};
function starGeo(points = 5, inner = 0.45, depth = 0.25) {
  const sh = new THREE.Shape();
  for (let i = 0; i <= points * 2; i++) { const a = Math.PI / 2 + (i / (points * 2)) * TAU, r = i % 2 ? inner : 1; const x = Math.cos(a) * r, y = Math.sin(a) * r; if (i) sh.lineTo(x, y); else sh.moveTo(x, y); }
  return new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
}
function heartGeo(depth = 0.2) {
  const sh = new THREE.Shape();
  sh.moveTo(0, -0.9); sh.bezierCurveTo(-0.2, -0.6, -1, -0.25, -1, 0.25); sh.bezierCurveTo(-1, 0.75, -0.4, 1.0, 0, 0.55);
  sh.bezierCurveTo(0.4, 1.0, 1, 0.75, 1, 0.25); sh.bezierCurveTo(1, -0.25, 0.2, -0.6, 0, -0.9);
  return new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: depth * 0.4, bevelSize: 0.08, bevelSegments: 2, curveSegments: 10 }).translate(0, 0, -depth / 2);
}
function crescentGeo() {
  const sh = new THREE.Shape();
  sh.absarc(0, 0, 1, Math.PI * 0.3, Math.PI * 1.7, false);
  sh.absarc(0.42, 0, 0.78, Math.PI * 1.62, Math.PI * 0.38, true);
  return new THREE.ExtrudeGeometry(sh, { depth: 0.36, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 3, curveSegments: 24 }).translate(0, 0, -0.18);
}
const STAR = starGeo(), HEART = heartGeo(), STAR4 = starGeo(4, 0.35, 0.2);

// T x R(xyz) x S, like v1's add()
function M(x, y, z, sx = 1, sy = sx, sz = sx, rx = 0, ry = 0, rz = 0) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}
// matrix that puts local +Y along dir (unit), at p, scaled
function MUp(px, py, pz, dx, dy, dz, sx = 1, sy = sx, sz = sx, spin = 0) {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, dy, dz).normalize());
  if (spin) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spin));
  return new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(sx, sy, sz));
}
const put = (b, geo, col, m, o = {}) => b.part(geo, m, col, o);
// Euler that turns local +Y onto n (then spins about it and leans about local Z)
function upEuler(n, spin = 0, lean = 0) {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(n[0], n[1], n[2]).normalize());
  if (spin) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spin));
  if (lean) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), lean));
  return new THREE.Euler().setFromQuaternion(q);
}
// push a frame standing on the surface along unit n at distance d
function pushUp(b, n, d, spin = 0, lean = 0) { const e = upEuler(n, spin, lean); b.push(n[0] * d, n[1] * d, n[2] * d, e.x, e.y, e.z); return e; }
// a point in the bake's current frame, as a plain array (for glows that follow a baked part)
const here = (b, x, y, z) => { const v = new THREE.Vector3(x, y, z).applyMatrix4(b.M); return [v.x, v.y, v.z]; };

// Front surfaces of a face (the body sphere plus muzzles), in face-local units, for placing features on the skin.
class Face {
  constructor(R) { this.R = R; this.ells = []; }
  surf(cx, cy, cz, rx, ry, rz) { this.ells.push([cx, cy, cz, rx, ry, rz]); }
  at(x, y, n) {
    const R = this.R; let best = -Infinity;
    const s = R * R - x * x - y * y;
    if (s > 0) { best = Math.sqrt(s); n.set(x, y, best).normalize(); } else n.set(0, 0, 1);
    for (const [cx, cy, cz, rx, ry, rz] of this.ells) {
      const u = (x - cx) / rx, v = (y - cy) / ry, k = 1 - u * u - v * v;
      if (k <= 0) continue;
      const z = cz + rz * Math.sqrt(k);
      if (z > best) { best = z; n.set((x - cx) / (rx * rx), (y - cy) / (ry * ry), (z - cz) / (rz * rz)).normalize(); }
    }
    return best;
  }
}
// run fn with the bake's frame on the skin at (x, y): local x right, y up, z out of the skin
function onFace(b, F, x, y, lift, fn) {
  const n = new THREE.Vector3(), z = F.at(x, y, n);
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n));
  b.push(x + n.x * lift, y + n.y * lift, z + n.z * lift, e.x, e.y, e.z);
  fn(); b.pop();
}
// spread n unit directions; keep(x, y, z) filters
function dirs(n, seed, keep) {
  const r = mulberry(seed), out = [];
  for (let tries = 0; out.length < n && tries < n * 40; tries++) {
    const u = r() * 2 - 1, th = r() * TAU, s = Math.sqrt(1 - u * u);
    const x = s * Math.cos(th), y = u, z = s * Math.sin(th);
    if (keep(x, y, z, r)) out.push([x, y, z]);
  }
  return out;
}
const faceClear = (x, y, z) => !(z > 0.5 && Math.abs(x) < 0.62 && y > -0.55 && y < 0.62);

// keep orbiting things under y = -15 (world): ring tilt and radius to a centre offset below the planet centre
const lowY = (R, r, tilt, thick) => Math.min(0, -15 + 0.3 * R - r * Math.sin(tilt) - thick);

// ---------------------------------------------------------------- per-planet look (60 2.3)
const LOOK = {
  whiskeron: { atmo: '#ffc38a', strength: 0.7, clouds: { n: 9, cols: ['#fff4e0', '#ffe9cc'], size: 0.09, flat: 0.25, stretch: 2.8, w: 0.05 } },
  vulpina: { atmo: '#9fe0ff', strength: 0.7, clouds: { n: 6, cols: ['#eef8ff', '#d8f0ff'], size: 0.09, flat: 0.3, stretch: 2.4, w: -0.04 } },
  hopperion: { atmo: '#ff9fd6', strength: 0.65, clouds: { n: 10, cols: ['#ffffff', '#ffd6ee'], size: 0.105, flat: 0.55, stretch: 1.4, w: 0.04 } },
  bambu: { atmo: '#a8f0c8', strength: 0.6, clouds: { n: 5, cols: ['#ffffff'], size: 0.12, flat: 0.5, stretch: 1.6, w: 0.03 } },
  grizzelda: { atmo: '#b8e986', strength: 0.7, clouds: { n: 8, cols: ['#f4f8f0', '#e4eee0'], size: 0.11, flat: 0.35, stretch: 2.0, w: 0.025 } },
  quillhaven: { atmo: '#c7a6ff', strength: 0.62, clouds: null },
  scallywag: { atmo: '#9aa58c', strength: 0.45, clouds: { n: 6, cols: ['#8c8b92', '#6e6d78'], size: 0.09, flat: 0.55, stretch: 1.4, w: 0.06 } },
};
function roleOf(p) {
  const info = PLANET_INFO && PLANET_INFO[p.id];
  if (info && info.role) return info.role;
  if (p.faction === 'pirates') return 'port';
  const f = FACTIONS[p.faction];
  return f && f.yard === p.id ? 'yard' : 'lab';
}

// Shared materials (one program each). Props and faces carry ink only where the bake asked for it.
let MATS = null;
function mats() {
  if (MATS) return MATS;
  MATS = {
    face: new ToonLit({ inkMax: 2.4, sway: 3.5, swayAxis: [0, 0, 1], swayFreq: 5 }),
    prop: new ToonLit({ inkMax: 2.2, sway: 2.5, swayAxis: [0, 1, 0], swayFreq: 12 }),
    book: new ToonLit({ inkMax: 1.4, sway: 3, swayAxis: [0, 1, 0], swayFreq: 7 }),
    bunting: new ToonLit({ inkMax: 1.2, sway: 4, swayAxis: [0, 1, 0], swayFreq: 3.2 }),
    cloud: new THREE.ShaderMaterial({ vertexShader: CLOUD_VS, fragmentShader: CLOUD_FS, transparent: true, depthWrite: false,
      uniforms: { uKeyDir: SHARED.uKeyDir, uSunPos: SHARED.uSunPos, uSunCol: SHARED.uSunCol, uAlpha: { value: 0.9 } } }),
    rayMat: new THREE.MeshBasicMaterial({ vertexColors: true }),
    prom: new THREE.MeshBasicMaterial({ color: '#ff9d2e', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  };
  return MATS;
}
function meshOf(bake, mat, parent) {
  const geo = bake.finish().body;
  const m = new THREE.Mesh(geo, mat);
  if (parent) parent.add(m);
  return m;
}

// ================================================================ PLANETS
class PlanetView {
  constructor(p, layer) {
    this.p = p; this.id = p.id; this.layer = layer;
    const R = (this.R = p.radius), look = (this.look = LOOK[p.id] || LOOK.hopperion);
    this.role = roleOf(p);
    this.rnd = mulberry(p.orbitR * 7 + R);
    this.root = new THREE.Group(); this.root.name = 'planet:' + p.id;
    this.wob = new THREE.Group(); this.root.add(this.wob);
    this.head = new THREE.Group(); this.head.rotation.x = FACE_TILT; this.wob.add(this.head);
    this.tiltG = new THREE.Group(); this.head.add(this.tiltG);
    this.F = new Face(R);
    this.spins = []; this.selfSpins = []; this.glows = []; this.pivots = []; this.meshes = []; this.faceCam = [];
    this.mood = 'NEUTRAL'; this.moods = {};
    this.eyes = [];
    this.fluffM = fluffMat(R, look.atmo);
    this.atmoHex = look.atmo; this.atmoStr = look.strength;
    this.t = 0; this.blinkT = 1 + this.rnd() * 3; this.blinkK = 0; this.idleT = 4 + this.rnd() * 6; this.idleK = -1;
    this.popT = 0; this.widen = 0; this.squish = 0;
    this.lookX = 0; this.lookY = 0; this.lidRest = 0;
    this.faction = p.faction; this.fcol = new THREE.Color(FACTIONS[p.faction]?.color || '#ffffff');
    this.allied = false; this.home = false; this.crown = false;
    this.fp = false; this.faceSet = false; this.yaw3 = 0;   // 3D mode (setFp)
    this.build();
  }

  // 3D mode: the head turns to the crew's ship (face3) instead of up to the shared camera. The yaw is taken first ('YXZ').
  setFp(on) {
    if (on === this.fp) return;
    this.fp = on; this.faceSet = false;
    this.head.rotation.set(FACE_TILT, 0, 0, on ? 'YXZ' : 'XYZ');
    if (this.strap) { this.strap.visible = !on; this.strap3.visible = on; }
  }
  face3(w, dt) {
    const pl = w && w.player, p = this.p;
    if (!pl) return;
    const dx = pl.x - p.x, dz = pl.y - p.y, yaw = Math.atan2(dx, dz), up = Math.min(0.32, Math.atan2(0.3 * this.R + 12, hyp(dx, dz)));
    if (!this.faceSet) { this.faceSet = true; this.yaw3 = yaw; }
    const d = Math.atan2(Math.sin(yaw - this.yaw3), Math.cos(yaw - this.yaw3)); // it follows a fast ship a little late
    this.yaw3 += d * Math.min(1, dt * 2.5);
    this.head.rotation.set(-0.05 - up, this.yaw3, 0, 'YXZ');
  }
  addGlow(o, x, y, z, shape, size, hex, a, mode = 0, f = 1, ph = 0, flat = 0) {
    const g = { o, x, y, z, shape: SHAPE[shape], size, col: new THREE.Color(hex), a, mode, f, ph, flat };
    this.glows.push(g); return g;
  }
  orbit(tiltX, tiltZ, y, w, phase = 0) {
    const g = new THREE.Group(); g.rotation.set(tiltX, 0, tiltZ); g.position.y = y; this.root.add(g);
    const s = new THREE.Group(); s.rotation.y = phase; g.add(s);
    this.spins.push({ g: s, w, ph: phase });
    return s;
  }
  mesh(bake, mat, parent) { const m = meshOf(bake, mat, parent); this.meshes.push(m); return m; }
  // a mesh baked in head-local coordinates that animates about a pivot (matrix set by hand, so AO and fur stay right)
  pivot(bake, mat, px, py, pz) {
    const m = this.mesh(bake, mat, this.tiltG); m.matrixAutoUpdate = false;
    const pv = { m, px, py, pz, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1, tx: 0, ty: 0, tz: 0 };
    this.pivots.push(pv); return pv;
  }

  build() {
    const p = this.p, R = this.R, F = this.F, L = mats();
    const fb = (this.fb = new Bake('close')); // fluff: body, tufts, ears, muzzles (FluffMat; sway byte = fur)
    const kb = (this.kb = new Bake('close')); // face features and landmarks (ToonLit)
    put(fb, GEO.body, p.color, M(0, 0, 0, R), { ink: 0, ao: 0, sway: 1, colorFn: (x, y, z) => this.furAt(x, y, z) });
    this.animal(fb, kb);
    this.tufts(fb);
    this.extras(kb);
    this.fluff = this.mesh(fb, this.fluffM, this.tiltG);
    this.face = this.mesh(kb, L.face, this.tiltG);
    if (this.strapOpt) this.straps(L.face);
    this.buildEyes();
    for (const t of TIERS) { this.moods[t] = this.buildMood(t); this.moods[t].visible = t === this.mood; }
    // atmosphere
    this.atmo = new THREE.Mesh(GEO.shell, atmoMat(this.atmoHex, this.atmoStr));
    this.atmo.scale.setScalar(R * 1.2); this.atmo.renderOrder = -45; this.root.add(this.atmo);
    this.clouds();
    this.orbitals();
    this.roleProp();
    // faint faction haze under the planet (60 1.3)
    this.addGlow(this.root, 0, -1.2 * R, 0, 'glow', 12 * R, FACTIONS[p.faction]?.color || '#ffffff', 0.06, 0, 1, 0, 1);
  }

  // ---------------------------------------------------------------- fur colour per planet (unit dir, face-local)
  furAt(x, y, z) {
    const p = this.p;
    switch (p.id) {
      case 'whiskeron': {
        if (y < -0.64 && z > 0.1) return '#fff1d6';                                   // cream chest
        const top = y > 0.55 || z < -0.25;
        if (top) for (const c of [-0.32, 0, 0.32]) if (Math.abs(x - c - 0.08 * Math.sin(y * 6)) < 0.065) return '#d98a3e'; // tabby stripes
        return null;
      }
      case 'vulpina': return y < -0.42 && z > 0.05 ? '#fff4e8' : null;
      case 'bambu': return Math.abs(y + 0.08) < 0.27 && z < 0.3 ? '#2a2a33' : null;      // the saddle band
      case 'grizzelda': return y < -0.55 && z > 0.2 ? '#cf9e6a' : null;
      default: return null;
    }
  }
  tuftCol(x, y, z, r) {
    const p = this.p, c = this.furAt(x, y, z);
    if (c) return c;
    if (p.id === 'hopperion') return r() < 0.25 ? '#ffd3ec' : p.color;
    if (p.id === 'bambu' || p.id === 'vulpina') return p.color;
    if (p.id === 'scallywag') return r() < 0.3 ? '#9a9fab' : p.color;
    return r() < 0.22 ? tint(p.color, 1.08) : p.color;
  }
  tufts(fb) {
    const p = this.p, R = this.R, r = mulberry(p.radius * 13 + p.orbitR);
    // most tufts on the visible silhouette band and the front, none on the hidden back
    const forest = p.id === 'grizzelda' ? (x, y, z) => y > 0.55 && z < 0.45 && Math.abs(x) < 0.9 : () => false;
    const ears = this.earDirs || [];
    const nearEar = (x, y, z) => ears.some((e) => x * e[0] + y * e[1] + z * e[2] > 0.95);
    const ds = dirs(70, p.orbitR + 3, (x, y, z, rr) => faceClear(x, y, z) && !forest(x, y, z) && !nearEar(x, y, z) && z > -0.3 && (z < 0.42 || rr() < 0.3));
    const big = p.id === 'grizzelda' ? 1.2 : 1;
    ds.forEach(([x, y, z], i) => {
      const s = R * [0.1, 0.15, 0.21][i % 3] * big * (0.9 + r() * 0.2);
      const d = R - 0.42 * s, col = this.tuftCol(x, y, z, r);
      if (p.id === 'scallywag' && i % 2 === 0) {                                     // half are rocks
        put(fb, GEO.dodeca, r() < 0.5 ? '#6f6a78' : '#7d7886', M(x * d, y * d, z * d, s * 0.85, s * 0.7, s * 0.8, r() * 3, r() * 3, r() * 3), { ink: 0, ao: 0.25, sway: 0 });
      } else if (p.id === 'quillhaven') {                                          // feathers: flat shingles, cream tips
        const n = new THREE.Vector3(x, y, z), down = new THREE.Vector3(0, -1, 0).addScaledVector(n, n.y).normalize();
        const side = new THREE.Vector3().crossVectors(down, n);
        const m = new THREE.Matrix4().makeBasis(side, down.clone().negate(), n).scale(new THREE.Vector3(s * 0.8, s * 1.15, s * 0.35));
        m.setPosition(x * (R + s * 0.05), y * (R + s * 0.05), z * (R + s * 0.05));
        put(fb, GEO.tuft, p.color, m, { ink: 0, ao: 0, sway: 1, colorFn: (lx, ly) => (ly < -0.45 ? '#f6e7b0' : null) });
      } else put(fb, GEO.tuftCap, col, MUp(x * d, y * d, z * d, x, y, z, s), { ink: 0, ao: 0, sway: 1 });
    });
  }

  // ---------------------------------------------------------------- faces (v1 shapes, kept; then enriched)
  // a flat feature that hugs the skin (patches, masks, discs, cheeks): it rises `lift` above it at its centre
  skin(b, col, x, y, rx, ry, lift, rotZ = 0, o = {}) {
    const rz = Math.max(lift * 2.5, 0.05 * this.R);
    onFace(b, this.F, x, y, 0, () => put(b, GEO.sph, col, M(0, 0, lift - rz, rx, ry, rz, 0, 0, rotZ), { ink: 0, ao: 0, ...o }));
  }
  // an eye sits on the skin, turned to its normal; v1's layout (x, y, r) kept
  eye(kb, x, y, r, patch) {
    const R = this.R, n = new THREE.Vector3(), rr = r * R;
    if (patch) this.skin(kb, patch, x * R * 1.02, y * R, 0.24 * R, 0.29 * R, 0.022 * R, x < 0 ? 0.4 : -0.4);
    const sz = this.F.at(x * R, y * R, n);
    const c = new THREE.Vector3(x * R, y * R, sz).addScaledVector(n, 0.045 * R - 0.6 * rr);
    const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n));
    kb.push(c.x, c.y, c.z, e.x, e.y, e.z);
    put(kb, GEO.sph, '#ffffff', M(0, 0, 0, rr, rr * 1.1, rr * 0.6), { ink: 0, ao: 0.08 });
    kb.pop();
    this.eyes.push({ x: c.x, y: c.y, z: c.z, r: rr, e });
  }
  animal(fb, kb) {
    const p = this.p, R = this.R, F = this.F, a = p.animal, body = p.color, acc = p.accent;
    const pink = '#ff9db5', black = '#22202a', white = '#ffffff';
    const fur = { ink: 0, ao: 0.12, sway: 1 }, smooth = { ink: 0, ao: 0.12, sway: 0.25 }, feat = { ink: 0, ao: 0.1 };
    this.mouth = { x: 0, y: -0.2 * R, w: 0.12 * R, kind: 'smile' };
    this.cheeks = [[-0.5, -0.12], [0.5, -0.12]];
    const ED = { cat: [0.55, 0.85], bunny: [0.3, 0.95], bear: [0.68, 0.78], panda: [0.68, 0.78], fox: [0.62, 0.74], raccoon: [0.62, 0.82], owl: [0.55, 0.92] }[a];
    if (ED) { const l = Math.hypot(ED[0], ED[1]); this.earDirs = [[ED[0] / l, ED[1] / l, 0], [-ED[0] / l, ED[1] / l, 0]]; }
    this.browCol = tint(body, 0.5);
    if (a === 'cat') {
      // left ear flicks: its own pivot mesh; the right ear sits in the fluff
      const ear = (b, s) => {
        put(b, GEO.cone, body, M(s * 0.55 * R, 0.85 * R, 0, 0.3 * R, 0.6 * R, 0.22 * R, 0, 0, -s * 0.35), fur);
        put(b, GEO.cone, pink, M(s * 0.55 * R, 0.83 * R, 0.07 * R, 0.18 * R, 0.4 * R, 0.16 * R, 0, 0, -s * 0.35), smooth);
        put(b, GEO.sph12, '#fff1d6', M(s * 0.55 * R, 0.78 * R, 0.1 * R, 0.07 * R, 0.12 * R, 0.05 * R, 0, 0, -s * 0.35), smooth);
      };
      ear(fb, 1);
      const eb = new Bake('close'); ear(eb, -1);
      this.earPivot = this.pivot(eb, this.fluffM, -0.5 * R, 0.62 * R, 0);
      this.eye(kb, -0.3, 0.18, 0.15); this.eye(kb, 0.3, 0.18, 0.15);
      F.surf(-0.11 * R, -0.12 * R, 0.84 * R, 0.14 * R, 0.11 * R, 0.13 * R); F.surf(0.11 * R, -0.12 * R, 0.84 * R, 0.14 * R, 0.11 * R, 0.13 * R);
      put(fb, GEO.sph, '#fff1d6', M(-0.11 * R, -0.12 * R, 0.84 * R, 0.14 * R, 0.11 * R, 0.13 * R), smooth); // muzzle puffs
      put(fb, GEO.sph, '#fff1d6', M(0.11 * R, -0.12 * R, 0.84 * R, 0.14 * R, 0.11 * R, 0.13 * R), smooth);
      put(kb, GEO.sph, pink, M(0, -0.02 * R, R * 0.99, 0.075 * R, 0.05 * R, 0.05 * R), { ...feat, gloss: 0.6 });
      for (const s of [-1, 1]) for (const k of [-0.1, 0.05]) put(kb, GEO.box, white, M(s * 0.55 * R, (k - 0.1) * R, 0.86 * R, 0.42 * R, 0.012 * R, 0.012 * R, 0, 0, s * k * 2), feat);
      for (const s of [-1, 1]) for (let k = 0; k < 3; k++) put(kb, GEO.sph12, '#c4824a', M(s * (0.07 + k * 0.05) * R, -0.1 * R, 0.965 * R, 0.008 * R, 0.008 * R, 0.006 * R), feat); // whisker dots
      this.mouth = { x: 0, y: -0.19 * R, w: 0.1 * R, kind: 'w' };
      this.tail = { n: 14, a0: -1.05, a1: 0.15, out: 0.3, col: (i) => (i >= 12 ? '#fff1d6' : (i >> 1) % 2 ? '#d98a3e' : body), size: 0.115, swing: 0.35, hz: 0.25 };
    } else if (a === 'bunny') {
      const ear = (b, s) => {
        put(b, GEO.sph, body, M(s * 0.32 * R, 1.35 * R, 0, 0.17 * R, 0.62 * R, 0.12 * R, 0, 0, -s * 0.16), fur);
        put(b, GEO.sph, pink, M(s * 0.32 * R, 1.35 * R, 0.07 * R, 0.09 * R, 0.48 * R, 0.08 * R, 0, 0, -s * 0.16), smooth);
      };
      ear(fb, -1);
      const eb = new Bake('close'); ear(eb, 1);
      this.earPivot = this.pivot(eb, this.fluffM, 0.25 * R, 0.82 * R, 0);
      this.eye(kb, -0.28, 0.2, 0.13); this.eye(kb, 0.28, 0.2, 0.13);
      F.surf(-0.08 * R, -0.07 * R, 0.86 * R, 0.12 * R, 0.09 * R, 0.12 * R); F.surf(0.08 * R, -0.07 * R, 0.86 * R, 0.12 * R, 0.09 * R, 0.12 * R);
      put(fb, GEO.sph, '#ffe6f3', M(-0.08 * R, -0.07 * R, 0.86 * R, 0.12 * R, 0.09 * R, 0.12 * R), smooth);
      put(fb, GEO.sph, '#ffe6f3', M(0.08 * R, -0.07 * R, 0.86 * R, 0.12 * R, 0.09 * R, 0.12 * R), smooth);
      put(kb, GEO.sph, pink, M(0, 0.0, R * 1.0, 0.06 * R, 0.05 * R, 0.05 * R), { ...feat, gloss: 0.6 });
      put(kb, GEO.box, white, M(0, -0.2 * R, 0.955 * R, 0.12 * R, 0.14 * R, 0.04 * R), feat);       // the buck teeth
      put(kb, GEO.box, '#e8d8e0', M(0, -0.2 * R, 0.976 * R, 0.006 * R, 0.13 * R, 0.01 * R), feat);
      for (const [cx, cy] of this.cheeks) this.skin(kb, pink, cx * R, cy * R, 0.12 * R, 0.08 * R, 0.012 * R);
      this.mouth = { x: 0, y: -0.115 * R, w: 0.075 * R, kind: 'w' };
    } else if (a === 'bear' || a === 'panda') {
      const panda = a === 'panda';
      for (const s of [-1, 1]) {
        put(fb, GEO.sph, panda ? '#2a2a33' : body, M(s * 0.68 * R, 0.78 * R, 0, 0.28 * R, 0.28 * R, 0.18 * R), panda ? smooth : fur);
        if (!panda) put(fb, GEO.sph, acc, M(s * 0.68 * R, 0.78 * R, 0.08 * R, 0.16 * R, 0.16 * R, 0.12 * R), smooth);
      }
      this.eye(kb, -0.3, 0.2, 0.11, panda ? '#2a2a33' : null); this.eye(kb, 0.3, 0.2, 0.11, panda ? '#2a2a33' : null);
      F.surf(0, -0.1 * R, 0.86 * R, 0.3 * R, 0.24 * R, 0.22 * R);
      put(fb, GEO.sph, panda ? '#ffffff' : acc, M(0, -0.1 * R, 0.86 * R, 0.3 * R, 0.24 * R, 0.22 * R), smooth);
      const nb = new Bake('close');
      put(nb, GEO.sph, '#2a2228', M(0, -0.02 * R, 1.05 * R, 0.09 * R, 0.07 * R, 0.06 * R), { ...feat, gloss: 0.7 });
      this.nosePivot = this.pivot(nb, mats().face, 0, -0.02 * R, 1.05 * R);
      for (const [cx, cy] of this.cheeks) this.skin(kb, pink, cx * R, cy * R, 0.12 * R, 0.08 * R, 0.012 * R);
      this.mouth = { x: 0, y: -0.19 * R, w: 0.09 * R, kind: 'smile' };
      if (panda) this.browCol = '#2a2a33';
    } else if (a === 'fox') {
      this.earTips = [];
      for (const s of [-1, 1]) {
        put(fb, GEO.coneSeg, body, M(s * 0.6 * R, 0.95 * R, 0, 0.3 * R, 0.8 * R, 0.2 * R, 0, 0, -s * 0.3), { ...fur, colorFn: (x, y) => (y > 0.14 ? '#2a2228' : null) });
        put(fb, GEO.cone, '#fff4e8', M(s * 0.57 * R, 0.88 * R, 0.07 * R, 0.16 * R, 0.46 * R, 0.1 * R, 0, 0, -s * 0.3), smooth);
        this.earTips.push([s * 0.73 * R, 1.36 * R, 0]);
      }
      F.surf(0, -0.25 * R, 0.72 * R, 0.55 * R, 0.4 * R, 0.4 * R);
      put(fb, GEO.sph, acc, M(0, -0.25 * R, 0.72 * R, 0.55 * R, 0.4 * R, 0.4 * R), smooth);
      for (const s of [-1, 1]) put(fb, GEO.sph12, '#fff4e8', M(s * 0.62 * R, -0.2 * R, 0.62 * R, 0.16 * R, 0.12 * R, 0.12 * R), fur); // cheek ruff
      this.eye(kb, -0.3, 0.2, 0.12); this.eye(kb, 0.3, 0.2, 0.12);
      put(kb, GEO.sph, '#2a2228', M(0, -0.08 * R, 1.08 * R, 0.08 * R, 0.06 * R, 0.06 * R), { ...feat, gloss: 0.7 });
      this.mouth = { x: 0, y: -0.24 * R, w: 0.11 * R, kind: 'smile' };
      this.cheeks = [[-0.48, -0.1], [0.48, -0.1]];
      this.tail = { n: 13, a0: -1.15, a1: 0.35, out: 0.18, col: (i) => (i >= 10 ? '#fff4e8' : body), size: 0.17, swing: 0.2, hz: 0.18 };
    } else if (a === 'raccoon') {
      for (const s of [-1, 1]) {
        put(fb, GEO.sph, body, M(s * 0.62 * R, 0.82 * R, 0, 0.24 * R, 0.26 * R, 0.16 * R), fur);
        put(fb, GEO.sph, acc, M(s * 0.62 * R, 0.86 * R, 0.07 * R, 0.13 * R, 0.14 * R, 0.1 * R), smooth);
      }
      for (const s of [-1, 1]) this.skin(kb, acc, s * 0.34 * R, 0.2 * R, 0.3 * R, 0.24 * R, 0.02 * R, s * 0.3); // bandit mask
      this.eye(kb, -0.3, 0.2, 0.12);
      put(kb, GEO.sph, '#141218', M(0.3 * R, 0.2 * R, 0.95 * R, 0.16 * R, 0.16 * R, 0.07 * R), feat);                     // eyepatch, arr
      this.strapOpt = feat;   // the patch's strap is its own mesh: see straps()
      F.surf(0, -0.14 * R, 0.86 * R, 0.26 * R, 0.2 * R, 0.2 * R);
      put(fb, GEO.sph, '#f2f2f4', M(0, -0.14 * R, 0.86 * R, 0.26 * R, 0.2 * R, 0.2 * R), smooth);
      put(kb, GEO.sph, '#141218', M(0, -0.06 * R, 1.03 * R, 0.08 * R, 0.06 * R, 0.06 * R), { ...feat, gloss: 0.7 });
      this.mouth = { x: 0.01 * R, y: -0.21 * R, w: 0.1 * R, kind: 'smile', tooth: true };
      this.browCol = '#30333d';
      this.tail = { n: 14, a0: Math.PI + 0.95, a1: Math.PI - 0.3, out: 0.22, col: (i) => ((i >> 1) % 2 ? '#30333d' : '#9a9fab'), size: 0.15, swing: 0.25, hz: 0.2 };
    } else if (a === 'owl') {
      for (const s of [-1, 1]) put(fb, GEO.cone, body, M(s * 0.55 * R, 0.92 * R, 0, 0.2 * R, 0.5 * R, 0.16 * R, 0, 0, -s * 0.55), fur);
      for (const s of [-1, 1]) this.skin(fb, acc, s * 0.32 * R, 0.18 * R, 0.3 * R, 0.3 * R, 0.02 * R, 0, { sway: 0.3 }); // facial discs
      this.eye(kb, -0.32, 0.18, 0.19); this.eye(kb, 0.32, 0.18, 0.19);
      put(kb, GEO.cone, '#ffb02e', M(0, -0.08 * R, 1.0 * R, 0.09 * R, 0.2 * R, 0.09 * R, Math.PI * 0.6, 0, 0), { ...feat, gloss: 0.4 });
      this.mouth = { x: 0, y: -0.3 * R, w: 0.07 * R, kind: 'none' };
      this.cheeks = [[-0.55, -0.15], [0.55, -0.15]];
      this.browCol = tint(body, 0.45);
    }
    if (this.tail) this.buildTail();
  }
  // The eyepatch's strap: a straight bar reads well from above, but at eye level it sticks out past the head like a stick,
  // so 3D mode shows one that goes round it (setFp).
  straps(mat) {
    const R = this.R, a = new Bake('close'), b = new Bake('close'), n = new THREE.Vector3(0.3, 0.2, 0.95).normalize();
    put(a, GEO.box, '#141218', M(0.36 * R, 0.4 * R, 0.86 * R, 0.8 * R, 0.035 * R, 0.035 * R, 0, 0, 0.55), this.strapOpt);
    const t = new THREE.Vector3(Math.cos(0.5), -Math.sin(0.5), 0); t.addScaledVector(n, -t.dot(n)).normalize();
    const pts = [];
    for (let i = 0; i <= 16; i++) { const k = -1.7 + 0.2125 * i; pts.push(n.clone().multiplyScalar(Math.cos(k)).addScaledVector(t, Math.sin(k)).multiplyScalar(1.03 * R)); }
    put(b, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.021 * R, 5, false), '#141218', new THREE.Matrix4(), this.strapOpt);
    this.strap = this.mesh(a, mat, this.tiltG); this.strap3 = this.mesh(b, mat, this.tiltG); this.strap3.visible = false;
  }
  buildTail() {
    // the tail wraps round the outline of the head (face plane), thick in the middle, flicking out at the tip
    const T = this.tail, R = this.R, b = new Bake('close');
    let bx = 0, by = 0, bz = 0;
    for (let i = 0; i < T.n; i++) {
      const k = i / (T.n - 1), a = T.a0 + (T.a1 - T.a0) * k;
      const rad = R * (1.04 + 0.08 * Math.sin(k * Math.PI) + T.out * k * k);
      const x = Math.cos(a) * rad, y = Math.sin(a) * rad, z = R * (0.22 - 0.2 * k);
      const sz = R * T.size * (0.78 + 0.4 * Math.sin(k * Math.PI * 0.9));
      put(b, GEO.puff, T.col(i), M(x, y, z, sz), { ink: 0, ao: 0, sway: 1 });
      if (i === 0) { bx = x; by = y; bz = z; }
    }
    this.tailPivot = this.pivot(b, this.fluffM, bx, by, bz);
  }

  // pupils (normal and allied-star variants), lids, per eye
  buildEyes() {
    const R = this.R, L = mats(), owl = this.p.animal === 'owl', cat = this.p.animal === 'cat';
    for (const e of this.eyes) {
      const mk = (star) => {
        const b = new Bake('close'), r = e.r;
        b.push(e.x, e.y, e.z, e.e.x, e.e.y, e.e.z);
        if (owl) put(b, GEO.sphLo, '#ffb52e', M(0, 0, 0.058 * R, r * 0.72, r * 0.78, r * 0.42), { ink: 0, ao: 0, gloss: 0.3 });
        put(b, GEO.sphLo, '#1a1622', M(0, 0, 0.07 * R + (owl ? 0.012 * R : 0), r * (owl ? 0.42 : cat ? 0.48 : 0.55), r * (owl ? 0.46 : 0.65), r * 0.4), { ink: 0, ao: 0, gloss: 0.5 });
        if (star) put(b, STAR, '#ffffff', M(r * 0.18, r * 0.22, 0.115 * R, r * 0.24, r * 0.24, r * 0.2), { ink: 0, ao: 0, emit: 1 });
        else put(b, GEO.sphLo, '#ffffff', M(r * 0.2, r * 0.25, 0.11 * R, r * 0.18, r * 0.18, r * 0.14), { ink: 0, ao: 0, emit: 1 });
        put(b, GEO.sphLo, '#ffffff', M(-r * 0.18, -r * 0.2, 0.105 * R, r * 0.08, r * 0.08, r * 0.06), { ink: 0, ao: 0, emit: 1 });
        b.pop();
        return this.pivot(b, L.face, e.x, e.y, e.z);
      };
      e.pupil = mk(false); e.star = mk(true); e.star.m.visible = false;
      // lid: a skin-coloured dome hinged at the top of the eye, with a dark lash line on its lower edge
      const b = new Bake('close'), ry = e.r * 1.24, lidCol = this.p.animal === 'raccoon' ? this.p.accent : this.p.animal === 'panda' ? '#2a2a33' : this.p.color;
      b.push(e.x, e.y, e.z, e.e.x, e.e.y, e.e.z);
      put(b, GEO.sph, lidCol, M(0, 0, 0, e.r * 1.14, ry, 0.125 * R + 0.03 * e.r), { ink: 0, ao: 0, sway: 0.4, colorFn: (x, y) => (y < -0.8 ? '#2a1e28' : null) });
      const hinge = here(b, 0, ry, 0);
      b.pop();
      e.lid = this.pivot(b, this.fluffM, hinge[0], hinge[1], hinge[2]); e.lid.sy = 0.001;
    }
  }

  // brows and mouth for one mood, baked on the skin
  buildMood(tier) {
    const R = this.R, F = this.F, b = new Bake('close'), mo = this.mouth, bc = this.browCol, feat = { ink: 0, ao: 0 };
    const ink = '#2a1a24', red = '#7a1f3a';
    // brows
    if (tier !== 'NEUTRAL') {
      this.eyes.forEach((e, i) => {
        const s = Math.sign(e.x) || 1;
        let ang = 0, lift = 0;
        if (tier === 'HOSTILE') { ang = s * (28 * Math.PI) / 180; lift = -0.03; }
        else if (tier === 'WARY') { ang = i === 0 ? 0 : -s * 0.21; lift = i === 0 ? 0 : 0.05; }
        else if (tier === 'FRIENDLY') { ang = -s * 0.14; lift = 0.05; }
        else if (tier === 'ALLIED') { ang = -s * 0.21; lift = 0.08; }
        const y = e.y + e.r * 1.25 + (0.06 + lift) * R;
        onFace(b, F, e.x, y, 0.006 * R, () => put(b, GEO.sph12, bc, M(0, 0, 0, e.r * 0.95, 0.032 * R, 0.03 * R, 0, 0, ang), feat));
      });
      if (this.p.id === 'scallywag') {                                              // a brow over the patch too
        const ang = tier === 'HOSTILE' ? -0.49 : tier === 'WARY' ? 0 : 0.2;
        onFace(b, F, 0.3 * R, 0.43 * R, 0.006 * R, () => put(b, GEO.sph12, bc, M(0, 0, 0, 0.14 * R, 0.03 * R, 0.03 * R, 0, 0, ang), feat));
      }
    }
    // blush on the friendly side of the scale
    if (tier === 'FRIENDLY' || tier === 'ALLIED') for (const [cx, cy] of this.cheeks) onFace(b, F, cx * R, cy * R, 0.004 * R, () => put(b, GEO.sph12, '#ff8fb0', M(0, 0, 0, 0.13 * R, 0.085 * R, 0.02 * R), feat));
    // mouth
    const w = mo.w * (tier === 'FRIENDLY' ? 1.3 : 1);
    const arc = (geo, x, y, sx, sy) => onFace(b, F, mo.x + x, mo.y + y, 0.004 * R, () => put(b, geo, ink, M(0, 0, 0, sx, sy, sx * 0.6), feat));
    if (tier === 'HOSTILE') arc(GEO.arcUp, 0, -0.04 * R, w * 0.85, w * 0.55);
    else if (tier === 'WARY') onFace(b, F, mo.x, mo.y, 0.004 * R, () => put(b, GEO.box, ink, M(0, 0, 0, w * 1.5, 0.02 * R, 0.02 * R, 0, 0, 0.06), feat));
    else if (tier === 'ALLIED') {
      onFace(b, F, mo.x, mo.y + 0.01 * R, 0.003 * R, () => {
        put(b, GEO.halfDisc, red, M(0, 0, 0, w * 1.25, w * 1.0, 1), feat);
        put(b, GEO.sph12, '#ff6f8a', M(0, -w * 0.62, 0.002 * R, w * 0.55, w * 0.3, 0.01 * R), feat);
        put(b, GEO.box, '#ffffff', M(0, -w * 0.08, 0.003 * R, w * 1.5, w * 0.14, 0.01 * R), feat);
        put(b, GEO.arcLow, ink, M(0, 0, 0, w * 1.25, w * 1.0, w * 0.3), feat);
      });
    } else if (mo.kind === 'w') { arc(GEO.arcLow, -w * 0.48, 0, w * 0.5, w * 0.42); arc(GEO.arcLow, w * 0.48, 0, w * 0.5, w * 0.42); }
    else if (mo.kind === 'smile' || (mo.kind === 'none' && tier !== 'NEUTRAL')) arc(GEO.arcLow, 0, 0, w, w * 0.6);
    if (mo.tooth && tier !== 'WARY') onFace(b, F, mo.x + w * 0.35, mo.y - w * (tier === 'HOSTILE' ? 0.15 : 0.55), 0.006 * R, () => put(b, GEO.box, '#ffd34d', M(0, 0, 0, 0.035 * R, 0.045 * R, 0.02 * R), { ...feat, gloss: 0.9, emit: 0.3 }));
    return this.mesh(b, mats().face, this.tiltG);
  }

  // ---------------------------------------------------------------- landmarks, stitches, flags (head frame)
  extras(kb) {
    const p = this.p, R = this.R, r = this.rnd;
    const unit = (x, y, z) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
    if (p.id === 'hopperion') {
      // the seam from the crown, round the back, to the chin; and a sewn-on heart patch on the left side
      for (let i = 0; i < 40; i++) {
        const a = -0.15 + (i / 39) * (Math.PI * 1.1), [dx, dy, dz] = unit(0, Math.cos(a), -Math.sin(a));
        put(kb, GEO.box, '#e58fc0', MUp(dx * R * 1.08, dy * R * 1.08, dz * R * 1.08, dx, dy, dz, 0.07 * R, 0.012 * R, 0.02 * R, Math.PI / 4), { ink: 0, ao: 0 });
      }
      const n = new THREE.Vector3(...unit(-0.86, 0.12, 0.42));
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      const at = n.clone().multiplyScalar(R * 1.1);
      put(kb, HEART, '#ff8fc0', new THREE.Matrix4().compose(at, q, new THREE.Vector3(0.17 * R, 0.17 * R, 0.25 * R)), { ink: 0, ao: 0.1 });
      const q45 = q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 4));
      for (let i = 0; i < 16; i++) {                                              // cross stitches round its edge
        const t = (i / 16) * TAU, hx = Math.sin(t) ** 3, hy = (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17;
        const lp = new THREE.Vector3(hx * 0.16 * R, (hy * 0.95 + 0.05) * 0.16 * R, 0.05 * R).applyQuaternion(q).add(at);
        put(kb, GEO.box, '#ffffff', new THREE.Matrix4().compose(lp, q45, new THREE.Vector3(0.035 * R, 0.008 * R, 0.01 * R)), { ink: 0, ao: 0 });
      }
    } else if (p.id === 'grizzelda') {
      // a pine forest across the crown behind the ears
      const trees = dirs(22, 991, (x, y, z) => y > 0.6 && z < 0.4 && Math.abs(x) < 0.85 && !(Math.abs(x) < 0.28 && z > -0.15));
      for (const [x, y, z] of trees) {
        const h = R * (0.1 + r() * 0.06), d = R * 1.02;
        put(kb, GEO.cyl8, '#6b4a2e', MUp(x * d, y * d, z * d, x, y, z, 0.012 * R, h * 0.3, 0.012 * R), { ink: 0 });
        put(kb, GEO.cone8, '#2f7d4a', MUp(x * (d + h * 0.55), y * (d + h * 0.55), z * (d + h * 0.55), x, y, z, h * 0.32, h * 0.8, h * 0.32), { ink: 2, ao: 0.25, colorFn: (lx, ly) => (ly > 0.28 ? '#f2f6ff' : null) });
      }
      // a small stone keep between the ears: three towers, red pennants, torches; the tallest is the forge chimney
      pushUp(kb, unit(0, 0.93, 0.3), R * 0.97);
      kb.box(0, 0.05 * R, 0, 0.34 * R, 0.1 * R, 0.16 * R, '#9a9aa8', { bevel: 0.01 * R, ink: 2 });
      for (let k = 0; k < 5; k++) kb.box((k - 2) * 0.07 * R, 0.11 * R, 0.075 * R, 0.035 * R, 0.03 * R, 0.02 * R, '#9a9aa8', { ink: 1 });
      kb.box(0, 0.04 * R, 0.081 * R, 0.06 * R, 0.07 * R, 0.01 * R, '#5a3a1c', { ink: 0 });
      for (const [tx, th, tr] of [[-0.15, 0.2, 0.05], [0.15, 0.17, 0.05], [0.0, 0.3, 0.055]]) {
        kb.cyl('y', tx * R, th * R * 0.5 + 0.05 * R, -0.03 * R, th * R, tr * R, tr * R * 0.92, '#a4a4b2', { ink: 2, seg: 10 });
        if (tx !== 0) {
          kb.cyl('y', tx * R, th * R + 0.085 * R, -0.03 * R, 0.07 * R, tr * R * 1.15, 0.002, '#5a5a6e', { ink: 2, seg: 10 });
          kb.cyl('y', tx * R, th * R + 0.14 * R, -0.03 * R, 0.05 * R, 0.003 * R, 0.003 * R, '#3a3a48', { ink: 0 });
          kb.box(tx * R + 0.035 * R, th * R + 0.15 * R, -0.03 * R, 0.07 * R, 0.035 * R, 0.004 * R, '#e04a4a', { ink: 1, sway: 1 });
          const [gx, gy, gz] = here(kb, tx * R, th * R * 0.75 + 0.05 * R, 0.03 * R);
          this.addGlow(this.tiltG, gx, gy, gz, 'glow', 0.13 * R, '#ffb02e', 0.85, 2, 9, tx * 7);
        }
      }
      kb.box(0, 0.36 * R, -0.03 * R, 0.08 * R, 0.035 * R, 0.08 * R, '#4a4a58', { ink: 1 });
      this.chimney = here(kb, 0, 0.39 * R, -0.03 * R);
      kb.pop();
    } else if (p.id === 'quillhaven') {
      // the crooked wizard tower on the crown, crystal ball on top, lit windows
      pushUp(kb, unit(0.18, 0.95, -0.02), R * 0.96, 0.3, -0.12);
      kb.cyl('y', 0, 0.12 * R, 0, 0.24 * R, 0.095 * R, 0.075 * R, '#6b5a9a', { ink: 2, seg: 12 });
      kb.push(0, 0.23 * R, 0, 0, 0, 0.18);
      kb.cyl('y', 0, 0.09 * R, 0, 0.2 * R, 0.075 * R, 0.065 * R, '#75649f', { ink: 2, seg: 12 });
      kb.torus('y', 0, 0.0, 0, 0.078 * R, 0.01 * R, '#4f4280', { ink: 1, seg: 20 });
      kb.box(0.02 * R, 0.1 * R, 0.066 * R, 0.035 * R, 0.05 * R, 0.01 * R, '#ffe9a8', { ink: 0, emit: 1 });
      this.addGlow(this.tiltG, ...here(kb, 0.02 * R, 0.1 * R, 0.075 * R), 'glow', 0.07 * R, '#ffe9a8', 0.6, 2, 3);
      kb.push(0, 0.2 * R, 0, 0, 0, -0.22);
      kb.cyl('y', 0, 0.09 * R, 0, 0.18 * R, 0.1 * R, 0.003 * R, '#3a2f66', { ink: 2, seg: 12 });
      kb.cyl('y', 0, 0.22 * R, 0, 0.05 * R, 0.008 * R, 0.008 * R, '#d9a441', { ink: 1, seg: 6 });
      kb.ell(0, 0.28 * R, 0, 0.045 * R, 0.045 * R, 0.045 * R, '#b28dff', { ink: 1, emit: 0.85, gloss: 1 });
      this.addGlow(this.tiltG, ...here(kb, 0, 0.28 * R, 0), 'glow', 0.32 * R, '#b28dff', 0.9, 3, 0.5);
      kb.pop(); kb.pop();
      kb.box(-0.03 * R, 0.13 * R, 0.088 * R, 0.03 * R, 0.045 * R, 0.01 * R, '#ffe9a8', { ink: 0, emit: 1 });
      kb.pop();
    } else if (p.id === 'scallywag') {
      // crooked mast with the black flag, and a heap of gold on the back of the head
      const n = unit(-0.28, 0.95, -0.12);
      const e = pushUp(kb, n, R * 0.97, 0.5, 0.12);
      kb.cyl('y', 0, 0.3 * R, 0, 0.6 * R, 0.022 * R, 0.016 * R, '#7a5a3c', { ink: 2, seg: 8 });
      kb.cyl('x', 0.06 * R, 0.56 * R, 0, 0.2 * R, 0.01 * R, 0.01 * R, '#7a5a3c', { ink: 2, seg: 6 });
      kb.cyl('y', 0, 0.62 * R, 0, 0.04 * R, 0.03 * R, 0.022 * R, '#5a3a1c', { ink: 1, seg: 8 });
      kb.pop();
      this.flagAt = { pos: [n[0] * R * 0.97, n[1] * R * 0.97, n[2] * R * 0.97], e };
      const heap = dirs(30, 31337, (x, y, z) => y > 0.45 && z < -0.02 && z > -0.75 && x > -0.05);
      for (const [x, y, z] of heap) put(kb, GEO.cyl8, '#ffcf3a', MUp(x * R * 1.03, y * R * 1.03, z * R * 1.03, x + (r() - 0.5) * 0.8, y, z + (r() - 0.5) * 0.8, 0.045 * R, 0.012 * R, 0.045 * R), { ink: 0, gloss: 0.8, ao: 0 });
      this.goldHeap = heap.slice(0, 8);
    }
  }

  // ---------------------------------------------------------------- clouds (instanced puffs orbiting the world Y axis)
  clouds() {
    // Clouds drift in a ring round the face (about the face axis, 52 to 78 degrees out from it), hugging the fur at
    // 1.06 R: they always show, never cover the eyes or mouth, and never rise off the planet into the flight lanes.
    const C = this.look.clouds;
    if (!C) return;
    const R = this.R, r = mulberry(this.p.orbitR + 77);
    const b = new Bake('close');
    for (const [x, y, z, s] of [[0, 0, 0, 1], [0.85, -0.1, 0.12, 0.7], [-0.8, -0.12, -0.06, 0.66]]) put(b, GEO.cloud, '#ffffff', M(x, y, z, s), { ink: 0, ao: 0.3 });
    const geo = b.finish().body;
    const im = new THREE.InstancedMesh(geo, mats().cloud, C.n);
    const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
    for (let i = 0; i < C.n; i++) {
      const ph = (i / C.n) * TAU + r() * 0.35, th = (52 + r() * 26) * (Math.PI / 180);
      Y.set(Math.cos(ph) * Math.sin(th), Math.sin(ph) * Math.sin(th), Math.cos(th));
      X.set(-Math.sin(ph), Math.cos(ph), 0); Z.crossVectors(X, Y);
      const d = R * (1.06 + r() * 0.03), s = R * C.size * (0.75 + r() * 0.5);
      const m = new THREE.Matrix4().makeBasis(X, Y, Z).scale(new THREE.Vector3(s * C.stretch, s * C.flat, s)).setPosition(Y.x * d, Y.y * d, Y.z * d);
      im.setMatrixAt(i, m);
      im.setColorAt(i, new THREE.Color(C.cols[i % C.cols.length]));
    }
    im.frustumCulled = false;
    im.renderOrder = 2;
    const g = new THREE.Group(); this.head.add(g); g.add(im); this.meshes.push(im);
    this.spins.push({ g, w: C.w * 2, ph: r() * TAU, z: true });
  }

  // ---------------------------------------------------------------- rings, moons, satellites, per planet
  orbitals() {
    const p = this.p, R = this.R, L = mats(), r = this.rnd;
    const id = p.id;
    if (id === 'whiskeron') {
      // 44 solar panels at 1.55 R, tilt 12 deg
      const tilt = 0.21, rr = 1.55 * R, b = new Bake('play');
      this.panels = [];
      for (let i = 0; i < 44; i++) {
        const a = (i / 44) * TAU;
        b.push(Math.cos(a) * rr, 0, Math.sin(a) * rr, 0, -a, 0.6);
        b.box(0, 0, 0, 0.05 * R, 0.006 * R, 0.11 * R, '#2b4fa8', { ink: 1, gloss: 0.8, colorFn: (x, y, z) => (Math.abs(z) > 0.42 || Math.abs(x) > 0.42 ? '#8fd0ff' : null) });
        b.box(-0.03 * R, 0, 0, 0.012 * R, 0.004 * R, 0.004 * R, '#c8d0e0', { ink: 0 });
        b.pop();
        this.panels.push(a);
      }
      b.torus('y', 0, 0, 0, rr - 0.035 * R, 0.004 * R, '#c8d0e0', { ink: 1, seg: 64 });
      this.panelRing = this.orbit(tilt, 0.1, lowY(R, rr, tilt, 0.06 * R), 0.05);
      this.mesh(b, L.prop, this.panelRing);
      // the ball of yarn moon with a loose thread
      const mb = new Bake('play'), mr = 0.15 * R;
      mb.ell(0, 0, 0, mr, mr, mr, '#ff6b8b', { ink: 2, ao: 0.1 });
      for (let k = 0; k < 6; k++) mb.torus('y', 0, 0, 0, mr * 1.0, mr * 0.07, '#e04a6e', { ink: 0, rot: [k * 0.55, k * 0.9, k * 0.3], seg: 18 });
      const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(mr, 0, 0), new THREE.Vector3(mr * 2, -mr * 0.4, mr * 0.6), new THREE.Vector3(mr * 2.8, mr * 0.1, mr * 1.4), new THREE.Vector3(0.5 * R + mr, -mr * 0.3, mr * 2)]);
      put(mb, new THREE.TubeGeometry(curve, 16, mr * 0.07, 4, false), '#ff6b8b', new THREE.Matrix4(), { ink: 2 });
      this.moon(mb, 2.1 * R, 90, mr);
    } else if (id === 'vulpina') {
      for (const [rr, w, tz] of [[1.45 * R, 0.08, 0.35], [1.7 * R, -0.08, 0.35]]) {
        const b = new Bake('play');
        b.torus('y', 0, 0, 0, rr, 0.012 * R, '#dfe8f5', { ink: 2, seg: 56 });
        for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU; b.box(Math.cos(a) * rr, 0.012 * R, Math.sin(a) * rr, 0.05 * R, 0.008 * R, 0.014 * R, '#7fd4ff', { ink: 0, emit: 1, rot: [0, -a + Math.PI / 2, 0] }); }
        if (w < 0) for (let i = 0; i < 6; i++) {                                    // hull wedges waiting for launch
          const a = (i / 6) * TAU + 0.3;
          b.push(Math.cos(a) * rr, 0.03 * R, Math.sin(a) * rr, 0, -a - Math.PI / 2, 0);
          b.cyl('x', 0, 0, 0, 0.14 * R, 0.035 * R, 0.002 * R, '#4aa8ff', { ink: 2, seg: 4, rot: [Math.PI / 4, 0, 0] });
          b.box(-0.05 * R, 0.01 * R, 0, 0.03 * R, 0.01 * R, 0.08 * R, '#dfe8f5', { ink: 1 });
          b.pop();
        }
        const g = this.orbit(tz, 0.1, lowY(R, rr, tz, 0.05 * R), w);
        this.mesh(b, L.prop, g);
      }
      // two dish satellites with solar wings and blinking lights
      const sb = new Bake('play'), so = 2.0 * R, g = this.orbit(0.12, 0, lowY(R, so, 0.12, 0.1 * R), 0.06, 0.7);
      for (const a of [0, Math.PI]) {
        sb.push(Math.cos(a) * so, 0, Math.sin(a) * so, 0, -a, 0);
        sb.box(0, 0, 0, 0.06 * R, 0.05 * R, 0.05 * R, '#e8eef8', { ink: 2, bevel: 0.006 * R });
        sb.lathe('x', 0.04 * R, 0, 0, [[0.002, 0], [0.04 * R, 0.012 * R], [0.05 * R, 0.022 * R], [0.046 * R, 0.026 * R], [0.02 * R, 0.014 * R], [0.002, 0.006 * R]], '#ffffff', { ink: 2 });
        for (const s of [-1, 1]) sb.box(0, 0, s * 0.09 * R, 0.05 * R, 0.004 * R, 0.1 * R, '#2b4fa8', { ink: 1, gloss: 0.6 });
        sb.pop();
        this.addGlow(g, Math.cos(a) * so, 0.04 * R, Math.sin(a) * so, 'glow', 0.07 * R, '#ffffff', 1, 1, 1, a);
      }
      this.mesh(sb, L.prop, g);
    } else if (id === 'hopperion') {
      // carrot moon, tumbling
      const mb = new Bake('play'), cl = 0.3 * R;
      mb.cyl('x', 0, 0, 0, cl, 0.075 * R, 0.008 * R, '#ff9a3d', { ink: 2, seg: 12 });
      for (let k = 1; k < 5; k++) mb.torus('x', -cl / 2 + k * cl * 0.18, 0, 0, 0.075 * R * (1 - k * 0.18), 0.006 * R, '#e07a26', { ink: 0, seg: 16 });
      for (let k = 0; k < 3; k++) mb.ell(-cl / 2 - 0.04 * R, 0, (k - 1) * 0.025 * R, 0.06 * R, 0.018 * R, 0.014 * R, '#4fbf4a', { ink: 1, rot: [0, 0, (k - 1) * 0.5] });
      const moon = this.moon(mb, 2.0 * R, 70, 0.1 * R);
      this.selfSpins.push({ o: moon, ax: new THREE.Vector3(0.3, 1, 0.5).normalize(), w: 0.4, a: 0 });
      // three giant sewing buttons
      const bb = new Bake('play'), bo = 1.6 * R, g = this.orbit(0.15, -0.1, lowY(R, bo, 0.15, 0.1 * R), 0.07, 1.1);
      ['#9fd4ff', '#fff3a0', '#c9a6ff'].forEach((c, i) => {
        const a = (i / 3) * TAU;
        bb.push(Math.cos(a) * bo, 0, Math.sin(a) * bo, 0.9, -a, 0.3);
        bb.cyl('y', 0, 0, 0, 0.025 * R, 0.09 * R, 0.09 * R, c, { ink: 2, seg: 18 });
        bb.torus('y', 0, 0.013 * R, 0, 0.075 * R, 0.008 * R, tint(c, 0.85), { ink: 0, seg: 18 });
        for (const [hx, hz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bb.cyl('y', hx * 0.022 * R, 0.014 * R, hz * 0.022 * R, 0.004 * R, 0.011 * R, 0.011 * R, tint(c, 0.5), { ink: 0, seg: 6 });
        bb.pop();
      });
      this.mesh(bb, L.prop, g);
      // sparkles drifting inside the atmosphere
      for (let i = 0; i < 10; i++) { const a = r() * TAU, rr = R * (1.08 + r() * 0.1); this.addGlow(this.root, Math.cos(a) * rr, (r() - 0.6) * R * 0.5, Math.sin(a) * rr, 'star4', 0.07 * R, i % 2 ? '#ffffff' : '#ffd6ee', 0.9, 5, 1 + r() * 2, r() * 6); }
    } else if (id === 'bambu') {
      const tilt = 0.14, rr = 1.5 * R, b = new Bake('play');
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * TAU, seg = (TAU * rr) / 28;
        b.push(Math.cos(a) * rr, 0, Math.sin(a) * rr, 0, -a, 0);
        b.cyl('z', 0, 0, 0, seg * 0.96, 0.03 * R, 0.03 * R, i % 3 ? '#5fbf5a' : '#6fcf62', { ink: 2, seg: 7 });
        b.torus('z', 0, 0, seg * 0.48, 0.032 * R, 0.007 * R, '#3f8f3a', { ink: 0, seg: 7 });
        if (i % 3 === 0) for (const s of [-1, 1]) b.plate([[0.11 * R, 0], [0.05 * R, 0.016 * R], [0, 0], [0.05 * R, -0.016 * R]], 0.012 * R, 0.004 * R, '#8fe07a', { ink: 0, bevel: 0, rot: [0, s * 0.6, 0.3] });
        b.pop();
      }
      this.mesh(b, L.prop, this.orbit(tilt, -0.06, lowY(R, rr, tilt, 0.06 * R), 0.03));
      // rice-ball dumpling moon
      const mb = new Bake('play'), mr = 0.14 * R;
      mb.lathe('y', 0, -mr * 0.8, 0, [[0.001, 0], [mr * 0.9, mr * 0.1], [mr, mr * 0.6], [mr * 0.75, mr * 1.4], [mr * 0.3, mr * 1.7], [0.001, mr * 1.62]], '#ffffff', { ink: 2, seg: 16 });
      mb.cyl('y', 0, -mr * 0.25, 0, mr * 0.5, mr * 1.02, mr * 1.0, '#1f5a3a', { ink: 2, seg: 16 });
      this.moon(mb, 2.2 * R, 110, mr);
    } else if (id === 'grizzelda') {
      // standing stones with runes that pulse in sequence
      const rr = 1.5 * R, b = new Bake('play'), g = this.orbit(0.12, 0, lowY(R, rr, 0.12, 0.15 * R), 0.02);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        b.push(Math.cos(a) * rr, 0, Math.sin(a) * rr, 0, -a + Math.PI / 2, (r() - 0.5) * 0.2);
        b.box(0, 0, 0, 0.05 * R, 0.12 * R, 0.035 * R, '#8a8a98', { ink: 2, bevel: 0.008 * R });
        b.box(0, 0.06 * R + 0.012 * R, 0, 0.06 * R, 0.014 * R, 0.04 * R, '#6e6e7c', { ink: 1 });
        b.pop();
        this.addGlow(g, Math.cos(a) * (rr + 0.02 * R), 0.01 * R, Math.sin(a) * (rr + 0.02 * R), 'star4', 0.06 * R, '#7dff8a', 0.9, 4, 12, i);
      }
      this.mesh(b, L.prop, g);
      // honeycomb moon (flat-shaded icosahedron with a hex pattern) and its warm glow
      const mb = new Bake('play'), mr = 0.15 * R, ico = new THREE.IcosahedronGeometry(1, 1);
      ico.computeVertexNormals();
      put(mb, ico, '#ffb52e', M(0, 0, 0, mr), { ink: 2, ao: 0.15, colorFn: (x, y, z) => (fbm3(x * 4, y * 4, z * 4, 1) > 0.55 ? '#e08a1e' : null) });
      for (let k = 0; k < 8; k++) { const d = dirs(1, 400 + k, () => true)[0]; put(mb, GEO.cyl8, '#c06a12', MUp(d[0] * mr, d[1] * mr, d[2] * mr, d[0], d[1], d[2], mr * 0.16, mr * 0.08, mr * 0.16), { ink: 0 }); }
      const moon = this.moon(mb, 2.1 * R, 95, mr);
      this.addGlow(moon, 0, 0, 0, 'glow', mr * 3.4, '#ffb52e', 0.35, 3, 0.4);
      this.chimneyGlow = this.addGlow(this.tiltG, 0, 0, 0, 'glow', 0.16 * R, '#ff8a2a', 0.9, 2, 7);
    } else if (id === 'quillhaven') {
      // aurora crown (a ribbon band around the top of the head)
      const ag = new THREE.CylinderGeometry(0.92 * R, 0.84 * R, 0.32 * R, 72, 1, true);
      const am = new THREE.Mesh(ag, new THREE.ShaderMaterial({
        vertexShader: AURORA_VS, fragmentShader: AURORA_FS, side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uTime: SHARED.uTime, uDetail: { value: detailTexture() } },
      }));
      am.position.y = 0.98 * R; am.renderOrder = -45; this.tiltG.add(am); this.meshes.push(am);
      // storybook crescent with a dangling star
      const mb = new Bake('play'), mr = 0.16 * R;
      put(mb, crescentGeo(), '#fff3b0', M(0, 0, 0, mr), { ink: 2, ao: 0.1 });
      mb.cyl('y', -mr * 0.15, -mr * 0.75, 0, mr * 0.7, mr * 0.015, mr * 0.015, '#d8c890', { ink: 0 });
      put(mb, STAR, '#ffe066', M(-mr * 0.15, -mr * 1.15, 0, mr * 0.2), { ink: 1, emit: 0.4 });
      const moon = this.moon(mb, 2.2 * R, 120, mr, true);
      this.addGlow(moon, -mr * 0.15, -mr * 1.15, 0, 'star4', mr * 0.7, '#fff3b0', 0.7, 5, 1.5);
      // three floating spellbooks with flapping covers
      const bb = new Bake('play'), bo = 1.6 * R, g = this.orbit(0.1, 0.1, lowY(R, bo, 0.1, 0.1 * R), 0.09, 0.4);
      ['#a0303a', '#2f5a9a', '#3f7d3a'].forEach((c, i) => {
        const a = (i / 3) * TAU, s = 0.07 * R;
        bb.push(Math.cos(a) * bo, 0, Math.sin(a) * bo, 0.2, -a, 0.15);
        bb.box(0, 0, 0, s * 1.4, s * 0.35, s, '#fff3d6', { ink: 1 });
        bb.box(0, s * 0.24, 0, s * 1.5, s * 0.1, s * 1.08, c, { ink: 2, sway: 1 });
        bb.box(0, -s * 0.24, 0, s * 1.5, s * 0.1, s * 1.08, c, { ink: 2 });
        bb.box(-s * 0.72, 0, 0, s * 0.1, s * 0.58, s * 1.08, tint(c, 0.7), { ink: 1 });
        bb.box(0.2 * s, s * 0.3, 0, s * 0.3, s * 0.02, s * 0.3, '#ffcf6b', { ink: 0, emit: 0.6, sway: 1 });
        bb.pop();
      });
      this.mesh(bb, L.book, g);
    } else if (id === 'scallywag') {
      // scrap ring with lanterns strung between
      const b = new Bake('play'), g = this.orbit(0.18, 0.05, lowY(R, 1.8 * R, 0.18, 0.1 * R), 0.035);
      const junk = ['#7a5a3c', '#5a5f6e', '#8a3d2e'];
      for (let i = 0; i < 60; i++) {
        const a = r() * TAU, rr = R * (1.4 + r() * 0.4), y = (r() - 0.5) * 0.08 * R, c = junk[i % 3], s = R * (0.025 + r() * 0.03);
        b.push(Math.cos(a) * rr, y, Math.sin(a) * rr, r() * 3, r() * 3, r() * 3);
        const k = i % 3;
        if (k === 0) b.box(0, 0, 0, s * 1.6, s * 1.4, s * 1.4, c, { ink: 2 });
        else if (k === 1) b.cyl('y', 0, 0, 0, s * 1.8, s * 0.8, s * 0.8, c, { ink: 2, seg: 6 });
        else b.box(0, 0, 0, s * 2.4, s * 0.25, s * 1.6, c, { ink: 2 });
        b.pop();
      }
      for (let i = 0; i < 14; i++) { const a = (i / 14) * TAU, rr = 1.6 * R; this.addGlow(g, Math.cos(a) * rr, 0.02 * R, Math.sin(a) * rr, 'glow', 0.09 * R, '#ffb86b', 0.9, 2, 6, i); }
      this.mesh(b, L.prop, g);
      // three ramshackle dock platforms at the equator
      const db = new Bake('play'), dg = this.orbit(0, 0, Math.min(0, -15 + 0.3 * R - 0.05 * R), 0, 0);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + 0.6;
        db.push(Math.cos(a) * R * 1.02, 0, Math.sin(a) * R * 1.02, 0, -a, 0);
        db.box(0.12 * R, 0, 0, 0.26 * R, 0.02 * R, 0.12 * R, '#8a5a2b', { ink: 2 });
        for (let k = 0; k < 5; k++) db.box(0.02 * R + k * 0.05 * R, 0.012 * R, 0, 0.004 * R, 0.004 * R, 0.12 * R, '#5a3a1c', { ink: 0 });
        db.cyl('y', 0.24 * R, -0.03 * R, 0.05 * R, 0.08 * R, 0.008 * R, 0.008 * R, '#5a3a1c', { ink: 1 });
        db.cyl('y', 0.24 * R, 0.04 * R, -0.04 * R, 0.08 * R, 0.006 * R, 0.006 * R, '#4a4a52', { ink: 1 });
        db.pop();
        this.addGlow(dg, Math.cos(a) * R * 1.27, 0.03 * R, Math.sin(a) * R * 1.27, 'glow', 0.07 * R, '#ff5a4a', 1, 2, 5, i);
      }
      this.mesh(db, L.prop, dg);
    }
  }
  // a moon: baked around its origin, on a circular orbit; returns its holder (for self spin and glows)
  moon(bake, orbitR, period, mr, upright) {
    const R = this.R, y = Math.min(0, -15 + 0.3 * R - mr * 1.3);
    const g = this.orbit(0.06, 0, y, TAU / period, this.rnd() * TAU);
    const holder = new THREE.Group(); holder.position.set(orbitR, 0, 0); g.add(holder);
    if (upright) { holder.rotation.order = 'YXZ'; this.faceCam.push({ h: holder, s: this.spins[this.spins.length - 1] }); }
    this.mesh(bake, mats().prop, holder);
    return holder;
  }

  // ---------------------------------------------------------------- role station (60 2.4)
  roleProp() {
    const R = this.R, b = new Bake('play'), f = this.faction, role = this.role, s = R;
    const orbitR = role === 'lab' ? 1.75 * R : 1.9 * R, period = role === 'lab' ? 120 : 140;
    const g = this.orbit(0.08, 0.05, Math.min(0, -15 + 0.3 * R - 0.25 * R), TAU / period, this.rnd() * TAU);
    const holder = new THREE.Group(); holder.position.set(orbitR, 0, 0); g.add(holder);
    this.roleHolder = holder;
    const at = (x, y, z, shape, size, hex, a, mode, fq, ph) => this.addGlow(holder, x, y, z, shape, size, hex, a, mode, fq, ph);
    if (role === 'lab') this.dish = true;
    if (role === 'lab' && f === 'men') {
      b.torus('y', 0, 0, 0, 0.12 * s, 0.03 * s, '#e8eef8', { ink: 2, seg: 20 });
      for (let k = 0; k < 4; k++) { const a = (k / 4) * TAU; b.box(Math.cos(a) * 0.06 * s, 0, Math.sin(a) * 0.06 * s, 0.1 * s, 0.012 * s, 0.012 * s, '#c8d0e0', { ink: 1, rot: [0, -a, 0] }); }
      b.ell(0, 0, 0, 0.035 * s, 0.035 * s, 0.035 * s, '#c8d0e0', { ink: 2 });
      b.lathe('y', 0, 0.04 * s, 0, [[0.003 * s, 0], [0.08 * s, 0.03 * s], [0.15 * s, 0.08 * s], [0.14 * s, 0.088 * s], [0.075 * s, 0.042 * s], [0.003 * s, 0.014 * s]], '#ffffff', { ink: 2, seg: 18 });
      b.cyl('y', 0, 0.12 * s, 0, 0.09 * s, 0.004 * s, 0.004 * s, '#c8d0e0', { ink: 0 });
      b.ell(0, 0.17 * s, 0, 0.022 * s, 0.022 * s, 0.022 * s, '#ff4df0', { ink: 1, emit: 1 });
      at(0, 0.17 * s, 0, 'glow', 0.12 * s, '#ff4df0', 0.9, 3, 1.3); at(0, 0.17 * s, 0, 'star4', 0.09 * s, '#ffffff', 0.6, 5, 4);
      for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU; at(Math.cos(a) * 0.15 * s, 0, Math.sin(a) * 0.15 * s, 'glow', 0.035 * s, '#7fd4ff', 0.9, 1, 1, k * 0.5); }
      this.dish = true;
    } else if (role === 'lab' && f === 'plush') {
      b.box(0, 0, 0, 0.26 * s, 0.1 * s, 0.1 * s, '#ffd6ee', { ink: 2, bevel: 0.015 * s });
      b.box(-0.08 * s, 0.1 * s, 0, 0.1 * s, 0.12 * s, 0.09 * s, '#ffd6ee', { ink: 2, bevel: 0.015 * s });
      b.box(0.03 * s, 0.17 * s, 0, 0.24 * s, 0.06 * s, 0.08 * s, '#ffc4e6', { ink: 2, bevel: 0.015 * s });
      b.cyl('z', -0.12 * s, 0.17 * s, 0.06 * s, 0.03 * s, 0.07 * s, 0.07 * s, '#9fd4ff', { ink: 2, seg: 20 });   // the hand-wheel dish
      b.cyl('z', -0.12 * s, 0.17 * s, 0.08 * s, 0.01 * s, 0.03 * s, 0.03 * s, '#fff3a0', { ink: 1, seg: 14 });
      b.cyl('y', 0.12 * s, 0.1 * s, 0, 0.08 * s, 0.006 * s, 0.003 * s, '#e8eef8', { ink: 1, sway: 1 });         // the needle bobs
      b.cyl('y', 0.12 * s, 0.17 * s, 0, 0.04 * s, 0.018 * s, 0.018 * s, '#ff8fc0', { ink: 1, seg: 10 });
      b.cyl('y', 0.0, 0.22 * s, 0, 0.05 * s, 0.025 * s, 0.025 * s, '#fff3a0', { ink: 1, seg: 12 });           // a spool
      at(-0.12 * s, 0.17 * s, 0.1 * s, 'star4', 0.06 * s, '#fff3a0', 0.7, 5, 2);
    } else if (role === 'lab' && f === 'fantasy') {
      for (let k = 0; k < 4; k++) b.box((k % 2) * 0.01 * s, k * 0.035 * s, 0, 0.18 * s - k * 0.02 * s, 0.032 * s, 0.12 * s, ['#a0303a', '#2f5a9a', '#3f7d3a', '#8a5a2b'][k], { ink: 2, rot: [0, k * 0.25, 0] });
      b.lathe('x', 0.02 * s, 0.19 * s, 0, [[0.012 * s, -0.08 * s], [0.016 * s, 0.02 * s], [0.035 * s, 0.08 * s], [0.08 * s, 0.12 * s]], '#d9a441', { ink: 2, seg: 18, rot: [0, 0, 0.5] });
      at(0, -0.04 * s, 0, 'ring', 0.34 * s, '#ffcf6b', 0.55, 3, 0.6, 0, 1).param = 0.08;
      for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU; at(Math.cos(a) * 0.15 * s, -0.04 * s, Math.sin(a) * 0.15 * s, 'star4', 0.04 * s, '#ffcf6b', 0.8, 4, 8, k); }
      this.dish = true;
    } else if (role === 'yard') {
      const lat = f === 'fantasy' ? '#8a5a2b' : f === 'plush' ? '#ffc4e6' : '#e8eef8';
      if (f === 'plush') for (let k = 0; k < 16; k++) { const a = (k / 16) * TAU; b.box(Math.cos(a) * 0.25 * s, 0, Math.sin(a) * 0.25 * s, 0.09 * s, 0.06 * s, 0.06 * s, ['#ff9fe0', '#9ff3ff', '#fff3a0', '#8dffc8'][k % 4], { ink: 2, bevel: 0.01 * s, rot: [0, -a, 0] }); }
      else {
        b.torus('y', 0, 0, 0, 0.25 * s, 0.014 * s, lat, { ink: 2, seg: 36 });
        b.torus('y', 0, 0.06 * s, 0, 0.25 * s, 0.01 * s, lat, { ink: 2, seg: 36 });
        for (let k = 0; k < 12; k++) { const a = (k / 12) * TAU; b.cyl('y', Math.cos(a) * 0.25 * s, 0.03 * s, Math.sin(a) * 0.25 * s, 0.06 * s, 0.008 * s, 0.008 * s, lat, { ink: 1 }); }
      }
      // the half-built hull inside
      if (f === 'men') { b.cyl('x', 0, 0.03 * s, 0, 0.3 * s, 0.07 * s, 0.004 * s, '#4aa8ff', { ink: 2, seg: 4, rot: [Math.PI / 4, 0, 0] }); b.box(-0.08 * s, 0.03 * s, 0, 0.12 * s, 0.03 * s, 0.18 * s, '#dfe8f5', { ink: 2 }); }
      else if (f === 'plush') { b.ell(0, 0.03 * s, 0, 0.16 * s, 0.08 * s, 0.1 * s, '#ff9fe0', { ink: 2 }); b.ell(0.05 * s, 0.1 * s, 0, 0.05 * s, 0.04 * s, 0.05 * s, '#ffffff', { ink: 1 }); b.cyl('x', -0.02 * s, 0.13 * s, 0, 0.08 * s, 0.01 * s, 0.01 * s, '#d9a441', { ink: 1 }); b.box(-0.06 * s, 0.13 * s, 0, 0.01 * s, 0.05 * s, 0.04 * s, '#d9a441', { ink: 1 }); }
      else { b.lathe('x', 0, 0.03 * s, 0, [[0.003, -0.16 * s], [0.06 * s, -0.08 * s], [0.08 * s, 0.05 * s], [0.04 * s, 0.16 * s]], '#a06a3a', { ink: 2, seg: 10 }); for (let k = 0; k < 4; k++) b.box((k - 1.5) * 0.06 * s, 0.11 * s, 0, 0.012 * s, 0.012 * s, 0.2 * s, '#6b4a2e', { ink: 1 }); b.box(0.2 * s, 0.0, 0.12 * s, 0.05 * s, 0.03 * s, 0.03 * s, '#3a3c48', { ink: 2 }); }
      const navA = f === 'fantasy' ? '#ffb86b' : f === 'plush' ? '#ff9fe0' : '#7fd4ff';
      at(0.25 * s, 0.07 * s, 0, 'glow', 0.06 * s, '#ff4a4a', 1, 1, 1, 0); at(-0.25 * s, 0.07 * s, 0, 'glow', 0.06 * s, '#5aff8a', 1, 1, 1, 0.5);
      at(0.05 * s, 0.08 * s, 0.03 * s, 'star4', 0.09 * s, '#cfe8ff', 1, 7, 2);                            // welding sparks
      for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU + 0.26; at(Math.cos(a) * 0.25 * s, 0.065 * s, Math.sin(a) * 0.25 * s, 'glow', 0.035 * s, navA, 0.9, 4, 4, k); }
      if (f === 'fantasy') at(0.2 * s, 0.02 * s, 0.12 * s, 'glow', 0.08 * s, '#ff8a2a', 0.9, 2, 6);
      if (f === 'plush') { b.cyl('y', 0, 0.14 * s, 0, 0.04 * s, 0.008 * s, 0.008 * s, '#d9a441', { ink: 1 }); }
    } else {
      // the pirates' junk raft: planks, barrels, a stolen dock ring, striped awning, string lights, crooked chimney
      for (let k = 0; k < 6; k++) b.box((k - 2.5) * 0.06 * s, 0, (k % 2) * 0.01 * s, 0.055 * s, 0.02 * s, 0.3 * s - (k % 3) * 0.03 * s, k % 2 ? '#8a5a2b' : '#7a4e24', { ink: 2, rot: [0, (k % 3 - 1) * 0.06, 0] });
      for (const [x, z] of [[-0.1, -0.08], [-0.05, -0.1], [0.12, 0.08]]) b.cyl('y', x * s, 0.04 * s, z * s, 0.06 * s, 0.026 * s, 0.026 * s, '#a06a3a', { ink: 2, seg: 10 });
      b.torus('z', 0.05 * s, 0.08 * s, -0.11 * s, 0.08 * s, 0.012 * s, '#5a5f6e', { ink: 2, seg: 20, arc: Math.PI * 1.3 });
      for (let k = 0; k < 5; k++) b.box(0.05 * s + (k - 2) * 0.028 * s, 0.13 * s, 0.06 * s, 0.028 * s, 0.006 * s, 0.12 * s, k % 2 ? '#ffffff' : '#e0403a', { ink: 1, rot: [0.25, 0, 0] });
      b.cyl('y', 0.12 * s, 0.1 * s, -0.05 * s, 0.14 * s, 0.015 * s, 0.012 * s, '#3a3c48', { ink: 2, seg: 8, rot: [0, 0, 0.2] });
      for (let k = 0; k < 7; k++) at((k - 3) * 0.045 * s, 0.1 * s - Math.abs(k - 3) * 0.006 * s, 0.13 * s, 'glow', 0.035 * s, k % 2 ? '#ffd34d' : '#ff9f4a', 1, 2, 4, k);
      at(0.11 * s, 0.19 * s, -0.04 * s, 'glow', 0.07 * s, '#8a8a90', 0.25, 3, 0.7);
    }
    this.mesh(b, mats().prop, holder);
  }

  // ---------------------------------------------------------------- allied and home-port dressing (60 2.5)
  dress(allied, home, crown, allyHex) {
    const R = this.R;
    for (const m of [this.buntingMesh, this.homeMesh, this.shuttles]) if (m) { m.parent.remove(m); m.geometry.dispose(); }
    this.buntingMesh = this.homeMesh = this.shuttles = null;
    if (this.goldRim) this.goldRim.visible = false;
    this.allied = allied; this.home = home; this.crown = crown;
    if (!allied) return;
    const fc = allyHex || FACTIONS[this.faction]?.color || '#ffffff';
    // bunting: 36 pennants on a sagging line round the equator at 1.22 R
    const b = new Bake('play'), rr = 1.22 * R, y = Math.min(0, -15 + 0.3 * R - 0.12 * R);
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * TAU, sag = -Math.abs(Math.sin(((i % 6) / 6) * Math.PI)) * 0.04 * R;
      b.push(Math.cos(a) * rr, sag, Math.sin(a) * rr, 0, -a + Math.PI / 2, 0);
      b.cyl('y', 0, -0.045 * R, 0, 0.09 * R, 0.05 * R, 0, i % 2 ? '#ffd34d' : fc, { ink: 1, seg: 3, sway: 1, rot: [0, 0, Math.PI] });
      b.pop();
    }
    put(b, GEO.buntLine, '#f6efe0', M(0, -0.005 * R, 0, rr, rr, rr, Math.PI / 2), { ink: 0 });
    this.buntingMesh = meshOf(b, mats().bunting, this.root); this.buntingMesh.position.y = y;
    if (!this.goldRim) {
      this.goldRim = new THREE.Mesh(GEO.shellRim, atmoMat('#ffe27a', 0.35, 1.28 / 1.21, 0.16));
      this.goldRim.scale.setScalar(R * 1.28); this.goldRim.renderOrder = -45; this.root.add(this.goldRim);
    }
    this.goldRim.visible = true;
    if (!home) return;
    // the home port: a flagpole on the crown flying a big pennant with a gold star (and a crown after the win)
    const hb = new Bake('play'), n = new THREE.Vector3(-0.35, 0.92, -0.15).normalize();
    hb.push(n.x * R * 0.98, n.y * R * 0.98, n.z * R * 0.98, Math.atan2(n.z, n.y), 0, -Math.atan2(n.x, n.y));
    hb.cyl('y', 0, 0.35 * R, 0, 0.7 * R, 0.014 * R, 0.01 * R, '#e8eef8', { ink: 2, seg: 8 });
    put(hb, GEO.bead, '#ffd34d', M(0, 0.71 * R, 0, 0.025 * R), { ink: 1, gloss: 0.8 });
    hb.fin([[0, 0], [0.42 * R, -0.07 * R], [0, -0.16 * R]], 0, 0.01 * R, fc, { ink: 2, sway: 1, rot: [0, 0, 0] });
    hb.push(0.013 * R, 0.62 * R, 0.0, 0, 0, 0);
    put(hb, STAR, '#ffd34d', M(0.11 * R, -0.08 * R, 0.008 * R, 0.045 * R), { ink: 0, emit: 0.5, sway: 1 });
    hb.pop();
    if (crown) for (let k = 0; k < 5; k++) { const a = (k / 5) * TAU; hb.cyl('y', Math.cos(a) * 0.035 * R, 0.76 * R, Math.sin(a) * 0.035 * R, 0.05 * R, 0.012 * R, 0, '#ffd34d', { ink: 1, seg: 5 }); }
    if (crown) put(hb, GEO.crownBand, '#ffd34d', M(0, 0.74 * R, 0, 0.035 * R, 0.035 * R, 0.035 * R, Math.PI / 2), { ink: 1 });
    hb.pop();
    this.homeMesh = meshOf(hb, mats().face, this.tiltG);
    // welcome shuttles on a 1.9 R circuit
    const sb = new Bake('play'), so = 1.9 * R, sg = this.homeOrbit || (this.homeOrbit = this.orbit(0.05, 0, Math.min(0, -15 + 0.3 * R - 10), 0.3));
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU;
      sb.push(Math.cos(a) * so, 0, Math.sin(a) * so, 0, -a - Math.PI / 2, 0);
      sb.cyl('x', 0, 0, 0, 8, 2.2, 0.4, '#ffffff', { ink: 2, seg: 6 });
      sb.box(-1, 0, 0, 3, 0.6, 6, fc, { ink: 1 });
      sb.pop();
    }
    this.shuttles = meshOf(sb, mats().prop, sg);
  }

  // ---------------------------------------------------------------- per frame
  setMood(tier) {
    if (!this.moods[tier]) return;
    this.mood = tier;
    for (const t of TIERS) this.moods[t].visible = t === tier;
    const hostile = tier === 'HOSTILE';
    _c.set(this.atmoHex); if (hostile) _c.lerp(ANGRY, 0.3);
    this.atmo.material.uniforms.uCol.value.copy(_c);
    this.fluffM.uniforms.uRim.value.copy(_c);
    this.atmo.material.uniforms.uStrength.value = this.atmoStr * (hostile ? 0.6 : 1) * (this.allied ? 1.12 : 1);
    for (const e of this.eyes) { e.pupil.m.visible = tier !== 'ALLIED'; e.star.m.visible = tier === 'ALLIED'; }
  }
  pop() { this.popT = 0.25; this.widen = 0.6; this.wakeT = 4; }
  // the lab dish leans toward the crew's ship when it is within 2,500 u (60 2.4)
  trackDish(w, dt) {
    const h = this.roleHolder, pl = w && w.player;
    _v.setFromMatrixPosition(h.matrixWorld);
    _v2.set(0, 1, 0);
    if (pl && hyp(pl.x - this.p.x, pl.y - this.p.y) < 2500) {
      _v2.set(pl.x - _v.x, 0, pl.y - _v.z).normalize().multiplyScalar(0.75);
      _v2.y = 1;
      _m.copy(h.parent.matrixWorld).invert(); _v2.transformDirection(_m);
    }
    _q.setFromUnitVectors(_AX.set(0, 1, 0), _v2.normalize());
    h.quaternion.slerp(_q, Math.min(1, dt * 2));
    h.updateMatrixWorld(true);
  }

  update(w, dt, layer) {
    const p = this.p, R = this.R, t = (this.t += dt);
    this.root.position.set(p.x, -0.3 * R, p.y);
    const k0 = p.orbitR;
    this.wob.rotation.set(0, Math.sin(t * 0.31 + k0) * 0.08, Math.sin(t * 0.5 + k0) * 0.05);
    if (this.fp) this.face3(w, dt);
    // hail pop and crash squish
    let sc = 1;
    if (this.popT > 0) { this.popT -= dt; const k = 1 - Math.max(0, this.popT) / 0.25; sc *= 1 + 0.08 * Math.sin(k * Math.PI); }
    if (this.squish > 0) { this.squish = Math.max(0, this.squish - dt * 2.5); sc *= 1 - 0.05 * Math.sin(this.squish * 12) * this.squish; }
    this.wob.scale.setScalar(sc);
    this.widen = Math.max(0, this.widen - dt);
    if (this.wakeT > 0) this.wakeT -= dt;
    for (let i = 0; i < this.spins.length; i++) { const s = this.spins[i]; if (s.z) s.g.rotation.z = s.ph + t * s.w; else s.g.rotation.y = s.ph + t * s.w; }
    for (let i = 0; i < this.selfSpins.length; i++) { const s = this.selfSpins[i]; s.a += s.w * dt; s.o.quaternion.setFromAxisAngle(s.ax, s.a); }
    this.animate(w, dt, t);
    for (let i = 0; i < this.faceCam.length; i++) { const f = this.faceCam[i]; f.h.rotation.set(this.fp ? 0 : FACE_TILT * 0.85, (this.fp ? this.yaw3 : 0) - f.s.g.rotation.y, 0); }
    for (let i = 0; i < this.pivots.length; i++) {
      const pv = this.pivots[i];
      _q.setFromEuler(_e.set(pv.rx, pv.ry, pv.rz));
      _m.compose(_v.set(pv.px + pv.tx, pv.py + pv.ty, pv.pz + pv.tz), _q, _s.set(pv.sx, pv.sy, pv.sz));
      _m2.makeTranslation(-pv.px, -pv.py, -pv.pz);
      pv.m.matrix.multiplyMatrices(_m, _m2);
    }
    this.root.updateMatrixWorld(true);
    if (this.dish) this.trackDish(w, dt);
    this.drawGlows(layer.glow, t, w, dt);
  }

  animate(w, dt, t) {
    const p = this.p, R = this.R, pl = w && w.player;
    // look at the crew's ship when it is near; otherwise drift
    let lx = Math.sin(t * 0.37 + p.orbitR) * 0.4, ly = Math.sin(t * 0.23 + 1.7) * 0.25, near = false, dist = 1e9;
    if (pl) {
      const dx = pl.x - p.x, dz = pl.y - p.y;
      dist = hyp(dx, dz);
      if (dist < 2500) {
        near = true;
        this.head.updateWorldMatrix(true, false);
        _m.copy(this.head.matrixWorld).invert();
        _v.set(pl.x, 0, pl.y).applyMatrix4(_m);
        const l = hyp(_v.x, _v.y) || 1;
        lx = _v.x / l; ly = _v.y / l;
      }
    }
    // per-animal idles
    let lidRest = this.mood === 'WARY' ? 0.3 : 0, blinkLen = 0.12;
    if (p.animal === 'panda') {
      const awake = (near && dist < 1200) || this.wakeT > 0;
      lidRest = awake ? 0 : 0.35;
      this.idleT -= dt;
      if (this.idleT <= 0 && !awake) { this.idleK = 2.5; this.idleT = 9 + this.rnd() * 6; }
      if (this.idleK > 0) { this.idleK -= dt; lidRest = 1; if (awake) this.idleK = 0; }
    } else if (p.animal === 'raccoon') {
      this.idleT -= dt;
      if (this.idleT <= 0) { this.idleK = 1.6; this.idleT = 5 + this.rnd() * 4; }
      if (this.idleK > 0) { this.idleK -= dt; lidRest = Math.max(lidRest, 0.5); lx = Math.sin(this.idleK * 9) > 0 ? 1 : -1; ly = 0; }
    } else if (p.animal === 'owl') {
      blinkLen = 0.3;
      this.idleT -= dt;
      if (this.idleT <= 0) { this.idleK = 2.3; this.idleT = 10 + this.rnd() * 6; }
      let tilt = 0;
      if (this.idleK > 0) { this.idleK -= dt; const k = 2.3 - this.idleK; tilt = 0.3 * (k < 0.4 ? ease(k / 0.4) : k < 1.9 ? 1 : ease(Math.max(0, (2.3 - k) / 0.4))); }
      this.tiltG.rotation.z = tilt;
    } else if (p.animal === 'cat' && this.earPivot) {
      this.idleT -= dt;
      if (this.idleT <= 0) { this.idleK = 0.2; this.idleT = 7 + this.rnd() * 5; }
      this.earPivot.rz = this.idleK > 0 ? 0.3 * Math.sin(((0.2 - this.idleK) / 0.2) * Math.PI) : 0;
      if (this.idleK > 0) this.idleK -= dt;
    } else if (p.animal === 'bunny' && this.earPivot) {
      this.idleT -= dt;
      if (this.idleT <= 0) { this.idleK = 1.6; this.idleT = 8 + this.rnd() * 6; }
      let a = 0;
      if (this.idleK > 0) { this.idleK -= dt; const k = 1.6 - this.idleK; a = k < 0.3 ? -0.9 * ease(k / 0.3) : k < 1.0 ? -0.9 : -0.9 * Math.exp(-(k - 1) * 7) * Math.cos((k - 1) * 18); }
      this.earPivot.rz = a;
    } else if ((p.animal === 'bear') && this.nosePivot) {
      this.idleT -= dt;
      if (this.idleT <= 0) { this.idleK = 0.15; this.idleT = 6 + this.rnd() * 4; }
      const k = this.idleK > 0 ? 1 + 0.15 * Math.sin(((0.15 - this.idleK) / 0.15) * Math.PI) : 1;
      this.nosePivot.sx = this.nosePivot.sy = this.nosePivot.sz = k;
      if (this.idleK > 0) this.idleK -= dt;
      this.wob.rotation.z += Math.sin(t * 0.25) * 0.04;                                // contented sway
    }
    if (this.tailPivot) { const T = this.tail; this.tailPivot.rz = Math.sin(t * TAU * T.hz) * T.swing * 0.5; this.tailPivot.rx = Math.sin(t * TAU * T.hz * 0.7 + 1) * T.swing * 0.3; }
    // blink
    this.blinkT -= dt;
    if (this.blinkT <= 0) { this.blinkK = blinkLen; this.blinkT = 3 + this.rnd() * 3; }
    let lid = lidRest;
    if (this.blinkK > 0) { this.blinkK -= dt; lid = Math.max(lid, Math.sin((1 - Math.max(0, this.blinkK) / blinkLen) * Math.PI)); }
    if (this.widen > 0) lid = Math.min(lid, 0);
    this.lookX += (lx - this.lookX) * Math.min(1, dt * 6); this.lookY += (ly - this.lookY) * Math.min(1, dt * 6);
    const wide = 1 + 0.15 * Math.min(1, this.widen / 0.3);
    const side = this.mood === 'WARY' ? 0.2 : 0;
    const shift = this.p.animal === 'owl' ? 0.18 : 0.35;
    for (let i = 0; i < this.eyes.length; i++) {
      const e = this.eyes[i];
      const ox = clamp(this.lookX + side * Math.sign(this.lookX || 1), -1, 1) * shift * e.r, oy = this.lookY * shift * 0.85 * e.r;
      const dz = -0.6 * e.r * (1 - Math.sqrt(Math.max(0, 1 - (ox / e.r) ** 2 - (oy / (1.1 * e.r)) ** 2)));
      e.pupil.tx = e.star.tx = ox; e.pupil.ty = e.star.ty = oy; e.pupil.tz = e.star.tz = dz;
      e.pupil.sx = e.pupil.sy = e.star.sx = e.star.sy = wide;
      e.lid.sy = Math.max(0.001, lid);
      e.lid.m.visible = lid > 0.02;
    }
  }

  drawGlows(G, t, w, dt) {
    const R = this.R;
    for (let gi = 0; gi < this.glows.length; gi++) {
      const g = this.glows[gi];
      let a = g.a;
      switch (g.mode) {
        case 1: a *= (Math.sin((t * g.f + g.ph) * TAU) > 0.2 ? 1 : 0.08); break;               // blink
        case 2: a *= 0.7 + 0.3 * Math.sin(t * g.f + g.ph * 3.1) * Math.sin(t * g.f * 1.7 + g.ph); break; // flicker
        case 3: a *= 0.6 + 0.4 * Math.sin(t * g.f * TAU + g.ph); break;                         // pulse
        case 4: { const k = ((t * 2 - g.ph / g.f * 12) % 12 + 12) % 12; a *= k < 1.2 ? 1 - k / 1.2 : 0.12; break; } // chase in sequence
        case 5: a *= Math.max(0, Math.sin(t * g.f + g.ph * 1.7)) ** 3; break;                    // twinkle
        case 7: { const h = Math.sin(Math.floor(t * 20) * 12.9898 + g.ph * 78.2) * 43758.5; a *= h - Math.floor(h) < 0.5 ? 1 : 0.2; break; } // welding sparks
        default: break;
      }
      if (a < 0.01) continue;
      if (g.at) _v.set(g.at[0], g.at[1], g.at[2]); else _v.set(g.x, g.y, g.z);
      _v.applyMatrix4(g.o.matrixWorld);
      gqv(_v); GQ[3] = GQ[4] = g.size; GQ[5] = g.flat ? 0 : t * 0.3; GQ[6] = a; GQ[7] = g.param || 0.15; GQ[8] = g.flat ? 1 : 0;
      if (g.flat && this.fp) { GQ[1] = -0.3 * R; GQ[3] = GQ[4] = g.size * 0.5; GQ[6] = a * 0.8; GQ[8] = 0; }   // seen from the side: a halo round the world
      G.put(g.shape, g.col);
    }
    // solar panel glints (Whiskeron): the panel facing the sun flashes
    if (this.panels) {
      const spin = this.panelRing.rotation.y, cx = this.p.x, cz = this.p.y, sl = hyp(cx, cz) || 1;
      for (let i = 0; i < this.panels.length; i++) {
        const a = this.panels[i] - spin, d = -(Math.cos(a) * cx + Math.sin(a) * cz) / sl;
        if (d < 0.992) continue;
        _v.set(Math.cos(this.panels[i]) * 1.55 * R, 0.02 * R, Math.sin(this.panels[i]) * 1.55 * R).applyMatrix4(this.panelRing.matrixWorld);
        G.add(SHAPE.star4, _v.x, _v.y, _v.z, 0.16 * R, 0.16 * R, 0, GLINT, (d - 0.992) / 0.008, 0);
      }
    }
    // Vulpina's ear-tip beacons, alternating
    if (this.earTips) for (let i = 0; i < 2; i++) {
      const on = Math.sin(t * Math.PI * 2 * 0.5 + i * Math.PI) > 0;
      if (!on) continue;
      _v.set(this.earTips[i][0], this.earTips[i][1], this.earTips[i][2]).applyMatrix4(this.tiltG.matrixWorld);
      G.add(SHAPE.glow, _v.x, _v.y, _v.z, 0.12 * R, 0.12 * R, 0, BEACON, 0.95, 0);
    }
    // Grizzelda's forge: chimney glow and drifting sparks
    if (this.chimney) {
      _v.set(this.chimney[0], this.chimney[1], this.chimney[2]).applyMatrix4(this.tiltG.matrixWorld);
      gqv(_v); GQ[3] = GQ[4] = 0.16 * R; GQ[6] = 0.75 + 0.25 * Math.sin(t * 11) * Math.sin(t * 7.3); G.put(SHAPE.glow, FORGE);
      for (let i = 0; i < 9; i++) {
        const k = (t * 0.35 + i / 9) % 1;
        GQ[0] = _v.x + Math.sin(i * 2.3 + t) * 0.03 * R * k; GQ[1] = _v.y + k * 0.35 * R; GQ[2] = _v.z - k * 0.1 * R;
        GQ[3] = GQ[4] = 0.03 * R; GQ[6] = (1 - k) * 0.9; G.put(SHAPE.glow, FORGE);
      }
    }
    // Scallywag's gold tooth and gold heap glints
    if (this.goldHeap) {
      for (let i = 0; i < this.goldHeap.length; i++) {
        const k = (t * 0.5 + i * 0.37) % 4;
        if (k > 0.18) continue;
        const d = this.goldHeap[i];
        _v.set(d[0] * R * 1.05, d[1] * R * 1.05, d[2] * R * 1.05).applyMatrix4(this.tiltG.matrixWorld);
        G.add(SHAPE.star4, _v.x, _v.y, _v.z, 0.1 * R, 0.1 * R, 0, GOLD, Math.sin((k / 0.18) * Math.PI), 0);
      }
      const k = t % 4;
      if (k < 0.2 && this.mood !== 'WARY') {
        _v.set(this.mouth.x + this.mouth.w * 0.35, this.mouth.y - this.mouth.w * 0.55, R * 1.02).applyMatrix4(this.tiltG.matrixWorld);
        G.add(SHAPE.star4, _v.x, _v.y, _v.z, 0.09 * R, 0.09 * R, 0, GOLD, Math.sin((k / 0.2) * Math.PI), 0);
      }
    }
    // Bambu's sleepy Z's
    if (this.p.animal === 'panda' && this.idleK > 0) {
      for (let i = 0; i < 3; i++) {
        const k = clamp((2.5 - this.idleK - i * 0.5) / 2, 0, 1);
        if (k <= 0 || k >= 1) continue;
        _v.set((0.35 + i * 0.12 + Math.sin(k * 6) * 0.05) * R, (0.9 + k * 0.8) * R, 0.3 * R).applyMatrix4(this.tiltG.matrixWorld);
        G.add(SHAPE.zee, _v.x, _v.y, _v.z, 0.12 * R * (0.8 + i * 0.2), 0.12 * R * (0.8 + i * 0.2), 0, WHITE, Math.sin(k * Math.PI), 0);
      }
    }
    // allied: breathing gold rim, home port lighthouse, fireworks, shuttles' glow tails
    if (this.goldRim && this.goldRim.visible) this.goldRim.material.uniforms.uStrength.value = 0.26 * (1 + 0.15 * Math.sin(t * TAU * 0.2));
    if (this.home) {
      const cx = this.p.x, cz = this.p.y, a = t * 0.5;
      for (let s = 0; s < 2; s++) {
        const aa = a + s * Math.PI, L = 5 * R;
        GQ[0] = cx + Math.cos(aa) * L * 0.5; GQ[1] = -7; GQ[2] = cz + Math.sin(aa) * L * 0.5; GQ[3] = L; GQ[4] = L * 0.5; GQ[5] = aa;
        GQ[6] = 0.10; GQ[7] = 0.122; GQ[8] = 1; // alpha 0.10 (60 2.5)
        if (this.fp) { GQ[1] = 0.2 * R; GQ[4] = L * 0.34; GQ[6] = 0.34; GQ[8] = 2; } // from the side: a soft beam out of the world
        G.put(this.fp ? SHAPE.beam : SHAPE.wedge, this.fcol);
      }
      if (this.homeOrbit) for (let i = 0; i < 3; i++) {
        const an = (i / 3) * TAU, so = 1.9 * R;
        _v.set(Math.cos(an) * so, 0, Math.sin(an) * so).applyMatrix4(this.homeOrbit.matrixWorld);
        gqv(_v); GQ[3] = GQ[4] = 22; GQ[6] = 0.8; G.put(SHAPE.glow, this.fcol);
      }
    }
    if ((this.home || (this.crown && this.allied)) && w && w.player && hyp(w.player.x - this.p.x, w.player.y - this.p.y) < 2500) this.fireworks(G, t);
    if (this.hearts > 0) {
      this.hearts -= dt;
      for (let i = 0; i < 16; i++) {
        const k = clamp(1.6 - this.hearts - (i % 8) * 0.08, 0, 1);
        if (k <= 0 || k >= 1) continue;
        const an = i * 2.4;
        const hx = Math.cos(an) * R * 0.6, hz = Math.sin(an) * R * 0.4, c3 = this.fp ? Math.cos(this.yaw3) : 1, s3 = this.fp ? Math.sin(this.yaw3) : 0;
        G.add(i % 2 ? SHAPE.heart : SHAPE.star4, this.p.x + hx * c3 + hz * s3, -0.3 * R + R * (0.8 + k * 1.2), this.p.y + hz * c3 - hx * s3, 0.15 * R, 0.15 * R, 0, i % 2 ? PINK : GOLD, Math.sin(k * Math.PI), 0);
      }
    }
  }
  fireworks(G, t) {
    const R = this.R;
    const per = 3.2, k = (t % per) / per, n = Math.floor(t / per);
    if (k > 0.35) return;
    const an = hash1(n * 97 + this.p.orbitR) * TAU;
    // bursts pop round the outline (on screen), never over the face
    let cx = this.p.x + Math.cos(an) * R * 1.75, cz = this.p.y + Math.sin(an) * R * 1.3 - 0.5 * R, cy = 0.9 * R, ux = 1, uz = 0;
    if (this.fp) { // seen from the side: over the shoulders and the crown, spreading across the viewer's own left and right
      ux = Math.cos(this.yaw3); uz = -Math.sin(this.yaw3);
      cx = this.p.x + ux * Math.cos(an) * R * 1.7; cz = this.p.y + uz * Math.cos(an) * R * 1.7; cy = (0.35 + 1.1 * Math.abs(Math.sin(an))) * R;
    }
    const life = k / 0.35, cols = this.fwCols || (this.fwCols = [this.fcol, GOLD, WHITE]);
    if (n !== this.fwN) { this.fwN = n; const S = this.layer && this.layer.onSound; if (S) S('firework', cx, cz); }
    G.add(SHAPE.ring, cx, cy, cz, 180 * life, 180 * life, 0, cols[n % 3], 1 - life, 0.06);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU + hash1(n * 31 + i) * 0.2, sp = 140 * 0.9 * (0.6 + hash1(n * 17 + i * 3) * 0.5);
      const gx = cx + Math.cos(a) * sp * life * ux, gz = cz + Math.cos(a) * sp * life * uz + Math.sin(a * 1.3) * sp * life * 0.3;
      G.add(SHAPE.glow, gx, cy + Math.sin(a) * sp * life * 0.8 - 40 * life * life, gz, 20, 20, 0, cols[i % 3], (1 - life) * 0.9, 0);
      G.add(SHAPE.star4, gx, cy + Math.sin(a) * sp * life * 0.8 - 40 * life * life, gz, 12, 12, 0, WHITE, (1 - life) * 0.8, 0);
    }
  }

  dispose() {
    const shared = new Set(Object.values(mats()));
    for (const m of [...this.meshes, this.buntingMesh, this.homeMesh, this.shuttles]) {
      if (!m) continue;
      if (m.geometry && !Object.values(GEO).includes(m.geometry)) m.geometry.dispose();
      if (m.material && !shared.has(m.material) && m.material !== this.fluffM) { if (m.material.uniforms?.uMap) m.material.uniforms.uMap.value.dispose(); m.material.dispose(); }
    }
    this.fluffM.dispose(); this.atmo.material.dispose();
    if (this.goldRim) this.goldRim.material.dispose();
  }
}
const GLINT = new THREE.Color('#fff6d8'), BEACON = new THREE.Color('#7fd4ff'), FORGE = new THREE.Color('#ff8a2a');
const GOLD = new THREE.Color('#ffd34d'), WHITE = new THREE.Color('#ffffff'), PINK = new THREE.Color('#ff8fc0'), ANGRY = new THREE.Color('#ff5a4a');

// the pirate flag: canvas-drawn raccoon mask over crossed bones, waving in its shader
function pirateFlag(R) {
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 80;
  const x = cv.getContext('2d');
  x.fillStyle = '#141218'; x.fillRect(0, 0, 128, 80);
  x.strokeStyle = '#f4f0e8'; x.lineWidth = 9; x.lineCap = 'round';
  x.beginPath(); x.moveTo(36, 66); x.lineTo(92, 26); x.moveTo(36, 26); x.lineTo(92, 66); x.stroke();
  x.fillStyle = '#f4f0e8';
  for (const [px, py] of [[34, 62], [94, 22], [34, 30], [94, 70]]) { x.beginPath(); x.arc(px, py, 6, 0, TAU); x.fill(); }
  x.beginPath(); x.ellipse(64, 34, 30, 16, 0, 0, TAU); x.fill();
  x.fillStyle = '#141218';
  x.beginPath(); x.ellipse(52, 34, 9, 7, 0.2, 0, TAU); x.ellipse(76, 34, 9, 7, -0.2, 0, TAU); x.fill();
  x.fillStyle = '#f4f0e8'; x.beginPath(); x.arc(54, 33, 2.5, 0, TAU); x.arc(78, 33, 2.5, 0, TAU); x.fill();
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.PlaneGeometry(0.34 * R, 0.2 * R, 10, 3).translate(0.17 * R, 0, 0);
  const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    vertexShader: FLAG_VS, fragmentShader: FLAG_FS, side: THREE.DoubleSide,
    uniforms: { uTime: SHARED.uTime, uAmp: { value: 0.03 * R }, uMap: { value: tex } },
  }));
  return m;
}

// ================================================================ THE SUN
function sunGranules() {
  // soft blotches of #ffd84a and #ffe680 with warmer #ffc02e lanes between granules (smooth, so it never aliases)
  const W = 512, H = 256, data = new Uint8Array(W * H * 4);
  const A = [255, 216, 74], B = [255, 236, 140], L = [255, 178, 40];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = (i / W) * 12, v = (j / H) * 6;
    const n = noise2(u, v, 12) * 0.6 + noise2(u * 2.1, v * 2.1, 0) * 0.4;
    const c1 = noise2(u * 3, v * 3, 36), c2 = noise2(u * 6.3 + 9, v * 6.3, 0);
    const lane = Math.max(1 - Math.min(1, Math.abs(c1 - 0.5) / 0.07), 0.6 * (1 - Math.min(1, Math.abs(c2 - 0.5) / 0.06)));
    const k = Math.min(1, Math.max(0, (n - 0.35) * 2.2)), lk = lane * lane * (3 - 2 * lane) * 0.75;
    const o = (j * W + i) * 4;
    for (let q = 0; q < 3; q++) { const base = A[q] + (B[q] - A[q]) * k; data[o + q] = Math.round(base + (L[q] - base) * lk); }
    data[o + 3] = 255;
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
class SunView {
  constructor(R) {
    this.R = R; this.t = 0; this.meshes = []; this.mats = [];
    this.root = new THREE.Group(); this.root.name = 'sun';
    this.head = new THREE.Group(); this.head.rotation.x = FACE_TILT; this.root.add(this.head);
    const add = (geo, mat, parent = this.head, order) => { const m = new THREE.Mesh(geo, mat); parent.add(m); this.meshes.push(m); this.mats.push(mat); if (order != null) m.renderOrder = order; return m; };
    // surface
    this.gran = sunGranules();
    this.surfMat = new THREE.ShaderMaterial({ vertexShader: SURF_VS, fragmentShader: SURF_FS, uniforms: { uMap: { value: this.gran }, uTime: SHARED.uTime, uHot: { value: 0 } } });
    this.surf = add(GEO.body, this.surfMat); this.surf.scale.setScalar(R);
    // limb glow
    this.limbMat = new THREE.ShaderMaterial({ vertexShader: SURF_VS, fragmentShader: LIMB_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uCol: { value: new THREE.Color('#fff3b0') }, uAmt: { value: 1.2 } } });
    add(GEO.shell, this.limbMat, this.head, -45).scale.setScalar(R * 1.02);
    // corona: a flame ring in the face plane, behind the centre
    this.corMat = new THREE.ShaderMaterial({ vertexShader: CORONA_VS, fragmentShader: CORONA_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: SHARED.uTime, uR: { value: R }, uReach: { value: 1 }, uAmt: { value: 1 } } });
    add(new THREE.RingGeometry(0.98 * R, 2.3 * R, 96, 1), this.corMat, this.head, -45).position.z = -0.05 * R;
    // rays: the v1 crown of twelve, now instanced and breathing, and a smaller counter-turning crown behind
    const cone = new THREE.ConeGeometry(1, 1, 12, 3), cc = new Float32Array(cone.attributes.position.count * 3), c0 = new THREE.Color('#ff9d2e'), c1 = new THREE.Color('#ffe680');
    for (let i = 0; i < cone.attributes.position.count; i++) { const k = cone.attributes.position.getY(i) + 0.5; _c.copy(c0).lerp(c1, k); cc[i * 3] = _c.r; cc[i * 3 + 1] = _c.g; cc[i * 3 + 2] = _c.b; }
    cone.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    this.crown = new THREE.Group(); this.head.add(this.crown);
    this.crownB = new THREE.Group(); this.crownB.position.z = -0.12 * R; this.head.add(this.crownB);
    this.rays = new THREE.InstancedMesh(cone, mats().rayMat, 12); this.rays.frustumCulled = false; this.crown.add(this.rays);
    this.raysB = new THREE.InstancedMesh(cone, mats().rayMat, 12); this.raysB.frustumCulled = false; this.crownB.add(this.raysB);
    this.meshes.push(this.rays, this.raysB);
    // prominences: three half-torus arcs on the limb
    this.prom = new THREE.InstancedMesh(new THREE.TorusGeometry(1, 0.136, 8, 24, Math.PI), mats().prom, 3);
    this.prom.frustumCulled = false; this.prom.renderOrder = -45; this.head.add(this.prom); this.meshes.push(this.prom);
    this.proms = [0, 1, 2].map((i) => ({ a: i * 2.1, t: -i * 1.3, life: 3, wait: 1 }));
    // face: sunglasses (gradient lenses that glint), the grin, brows for the heat-zone giggle, the O for a flare
    const fb = new Bake('close'), F = new Face(R), sf = { ink: 0, ao: 0 };
    for (const s of [-1, 1]) {
      onFace(fb, F, s * 0.33 * R, 0.18 * R, 0.02 * R, () => {
        fb.box(0, 0, 0, 0.44 * R, 0.28 * R, 0.08 * R, '#1a1422', { ...sf, bevel: 0.06 * R });
        put(fb, GEO.box, '#2a2233', M(0, 0, 0.035 * R, 0.38 * R, 0.22 * R, 0.03 * R), { ...sf, emit: 1, colorFn: (x, y) => (y < 0 ? '#4a3a66' : '#2a2233') });
      });
    }
    onFace(fb, F, 0, 0.24 * R, 0.03 * R, () => fb.box(0, 0, 0, 0.26 * R, 0.05 * R, 0.05 * R, '#1a1422', sf));
    onFace(fb, F, -0.36 * R, -0.12 * R, 0.005 * R, () => put(fb, GEO.sph12, '#ff9d2e', M(0, 0, 0, 0.1 * R, 0.06 * R, 0.01 * R), sf));
    onFace(fb, F, 0.36 * R, -0.12 * R, 0.005 * R, () => put(fb, GEO.sph12, '#ff9d2e', M(0, 0, 0, 0.1 * R, 0.06 * R, 0.01 * R), sf));
    this.faceMat = new THREE.ShaderMaterial({ vertexShader: SUNFACE_VS, fragmentShader: SUNFACE_FS, uniforms: { uGlint: { value: -9 }, uR: { value: R } } });
    this.face = add(fb.finish().body, this.faceMat);
    const gb = new Bake('close');
    onFace(gb, F, 0, -0.24 * R, 0.01 * R, () => {
      put(gb, GEO.halfDisc, '#7a2a1a', M(0, 0.04 * R, 0, 0.3 * R, 0.17 * R, 1), sf);
      put(gb, GEO.box, '#ffffff', M(0, 0.015 * R, 0.002 * R, 0.4 * R, 0.05 * R, 0.01 * R), sf);
      put(gb, GEO.arcThin, '#2a2233', M(0, 0.04 * R, 0.003 * R, 0.3 * R, 0.17 * R, 0.06 * R), sf);
    });
    this.grin = add(gb.finish().body, this.faceMat); this.grin.matrixAutoUpdate = true;
    const ob = new Bake('close');
    onFace(ob, F, 0, -0.26 * R, 0.01 * R, () => { put(ob, GEO.disc, '#7a2a1a', M(0, 0, 0, 0.11 * R, 0.13 * R, 1), sf); put(ob, GEO.ring, '#2a2233', M(0, 0, 0.002 * R, 0.11 * R, 0.13 * R, 0.1 * R), sf); });
    this.oMouth = add(ob.finish().body, this.faceMat); this.oMouth.visible = false;
    const bb = new Bake('close');
    for (const s of [-1, 1]) onFace(bb, F, s * 0.33 * R, 0.43 * R, 0.01 * R, () => put(bb, GEO.arcUp, '#c06a12', M(0, 0, 0, 0.14 * R, 0.07 * R, 0.04 * R, 0, 0, s * 0.15), sf));
    this.brows = add(bb.finish().body, this.faceMat); this.brows.visible = false;
    // the heat shimmer annulus on the flight plane
    const hg = new THREE.RingGeometry(R * 0.96, SUN.heatR, 128, 1);
    this.heatMat = new THREE.ShaderMaterial({ vertexShader: HEAT_VS, fragmentShader: HEAT_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: SHARED.uTime, uR: { value: R }, uHeatR: { value: SUN.heatR } } });
    const heat = (this.heat = add(hg, this.heatMat, this.root, -45)); heat.rotation.x = -Math.PI / 2; heat.position.y = -8 + 0.3 * R;
    // state
    this.glintT = 2; this.burpT = 4; this.burp = { a: 0, t: 0, on: false }; this.react = 0; this.browPop = 0;
    this.warn = 0; this.warnLeft = 0; this.flareT = -1; this.swell = 1;
    this.fp = false;
    this.burpDots = new Float32Array(20 * 4);
  }
  // 3D mode: the face, the corona and the rays (all in one plane) turn to the crew's ship; the heat shimmer, a flat ring on
  // the flight plane, would be a line across the view, and a wide warm glow stands in for it (update).
  setFp(on) {
    this.fp = on; this.heat.visible = !on;
    this.corMat.uniforms.uAmt.value = on ? 0.72 : 1;
    this.head.rotation.set(FACE_TILT, 0, 0, on ? 'YXZ' : 'XYZ');
  }
  flareWarn(secs) { this.warn = Math.max(0.5, secs || 3); this.warnLeft = this.warn; }
  flare() { this.flareT = 0; this.warnLeft = 0; }
  update(w, dt, G) {
    const R = this.R, t = (this.t += dt), s = w && w.sun;
    this.root.position.set(s ? s.x : 0, -0.3 * R, s ? s.y : 0);
    this.crown.rotation.z = t * 0.12; this.crownB.rotation.z = -t * 0.07;
    // flare: swell over the warning, the corona reaches twice as far, the grin becomes an O
    let target = 1, reach = 1, hot = 0;
    if (this.warnLeft > 0) { this.warnLeft -= dt; const k = 1 - this.warnLeft / this.warn; target = 1 + 0.12 * ease(clamp(k, 0, 1)); reach = 1 + ease(clamp(k, 0, 1)); hot = 0.2 * k; }
    if (this.flareT >= 0) { this.flareT += dt; if (this.flareT > 1.6) this.flareT = -1; }
    this.swell += (target - this.swell) * Math.min(1, dt * (target > this.swell ? 6 : 1.5));
    this.head.scale.setScalar(this.swell);
    this.corMat.uniforms.uReach.value = reach;
    this.surfMat.uniforms.uHot.value = hot;
    const warning = this.warnLeft > 0;
    this.grin.visible = !warning; this.oMouth.visible = warning;
    // heat-zone giggle
    const pl = w && w.player;
    const inHeat = pl && hyp(pl.x - (s ? s.x : 0), pl.y - (s ? s.y : 0)) < SUN.heatR;
    this.react += ((inHeat ? 1 : 0) - this.react) * Math.min(1, dt * 5);
    this.brows.visible = this.react > 0.05;
    this.brows.position.y = this.react * 0.04 * R; this.brows.scale.setScalar(0.6 + 0.4 * this.react);
    this.grin.scale.set(1 + 0.25 * this.react, 1 + 0.1 * this.react, 1);
    if (this.fp && pl) {
      const dx = pl.x - this.root.position.x, dz = pl.y - this.root.position.z;
      this.head.rotation.set(-Math.min(0.3, Math.atan2(0.3 * R, hyp(dx, dz))), Math.atan2(dx, dz), 0, 'YXZ');
    }
    // rays breathe
    const RA = this.rays.instanceMatrix.array, RB = this.raysB.instanceMatrix.array, PA = this.prom.instanceMatrix.array;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU, len = (i % 2 ? 0.55 : 0.8) * R * (1 + 0.18 * Math.sin(1.7 * t + 2.1 * i)) * (1 + 0.3 * (reach - 1));
      ZM[0] = Math.cos(a) * (R + len * 0.4); ZM[1] = Math.sin(a) * (R + len * 0.4); ZM[2] = 0; ZM[3] = a - Math.PI / 2;
      ZM[4] = 0.2 * R; ZM[5] = len; ZM[6] = 0.14 * R; zmat(RA, i * 16);
      const lb = 0.35 * R * (1 + 0.12 * Math.sin(1.3 * t + i));
      const ab = a + Math.PI / 12;
      ZM[0] = Math.cos(ab) * (R + lb * 0.35); ZM[1] = Math.sin(ab) * (R + lb * 0.35); ZM[2] = 0; ZM[3] = ab - Math.PI / 2;
      ZM[4] = 0.15 * R; ZM[5] = lb; ZM[6] = 0.1 * R; zmat(RB, i * 16);
    }
    this.rays.instanceMatrix.needsUpdate = true; this.raysB.instanceMatrix.needsUpdate = true;
    // prominences
    for (let i = 0; i < 3; i++) {
      const P = this.proms[i];
      P.t += dt;
      if (P.t > P.life + P.wait) { P.t = 0; P.a = SRND() * TAU; P.wait = 1 + SRND() * 3; }
      const k = P.t < 0 ? 0 : P.t < P.life ? Math.sin((P.t / P.life) * Math.PI) : 0, ps = 0.22 * R * Math.max(0.001, k);
      ZM[0] = Math.cos(P.a) * R * 0.97; ZM[1] = Math.sin(P.a) * R * 0.97; ZM[2] = 0.03 * R; ZM[3] = P.a - Math.PI / 2;
      ZM[4] = ps; ZM[5] = ps * 1.2; ZM[6] = ps; zmat(PA, i * 16);
    }
    this.prom.instanceMatrix.needsUpdate = true;
    // sunglasses glint: sweeps both lenses in 0.5 s every 5 s, then a star on the outer corner
    this.glintT -= dt;
    if (this.glintT < -0.65) { this.glintT = 5; this.glinted = false; }
    this.faceMat.uniforms.uGlint.value = this.glintT < 0 ? -0.75 * R + (-this.glintT / 0.5) * 1.6 * R : -9 * R;
    this.root.updateMatrixWorld(true);
    // halos and the star flare (glow batch)
    const cx = this.root.position.x, cy = this.root.position.y, cz = this.root.position.z;
    const pulse = warning ? 1 + 0.25 * Math.sin(t * TAU * 2) : 1 + 0.05 * Math.sin(t * TAU * 0.3);
    gqv(this.root.position); GQ[3] = GQ[4] = 3.4 * R * pulse * this.swell; GQ[6] = this.fp ? 0.26 : 0.5; G.put(SHAPE.glow, SUN_HALO); // level with it the halo lies behind the corona, not beside it: less of it
    GQ[1] = cy - 20; GQ[3] = GQ[4] = 7.5 * R * pulse; GQ[6] = 0.2; G.put(SHAPE.glow, SUN_HALO2);
    GQ[1] = cy; GQ[3] = GQ[4] = 9 * R; GQ[5] = t * 0.02; GQ[6] = 0.08; G.put(SHAPE.star4, SUN_HALO);
    GQ[3] = GQ[4] = 7 * R; GQ[5] = t * 0.02 + Math.PI / 4; GQ[6] = 0.06; G.put(SHAPE.star4, SUN_HALO);
    if (this.fp) { GQ[3] = GQ[4] = 4.2 * SUN.heatR; GQ[5] = 0; GQ[6] = 0.16 + 0.10 * this.react; G.put(SHAPE.glow, SUN_HALO2); }
    if (this.glintT < -0.5 && this.glintT > -0.65) {
      if (!this.glinted) { this.glinted = true; const S = this.layer && this.layer.onSound; if (S) S('glint', cx, cz); }
      _v.set(0.55 * R, 0.3 * R, 0.95 * R).applyMatrix4(this.head.matrixWorld);
      G.add(SHAPE.star4, _v.x, _v.y, _v.z, 0.24 * R, 0.24 * R, 0, WHITE, Math.sin(((-this.glintT - 0.5) / 0.15) * Math.PI), 0);
    }
    // burps: a puff of sparks from a limb point every 6 to 10 s
    this.burpT -= dt;
    if (this.burpT <= 0) { this.burpT = 6 + SRND() * 4; this.burp.a = SRND() * TAU; this.burp.t = 0; this.burp.on = true; }
    if (this.burp.on) {
      const B = this.burp; B.t += dt;
      if (B.t > 0.9) B.on = false;
      else {
        this.head.getWorldQuaternion(_q2);
        _v.set(Math.cos(B.a) * R, Math.sin(B.a) * R, 0.1 * R).applyMatrix4(this.head.matrixWorld);
        const k = B.t / 0.8;
        G.add(SHAPE.ring, _v.x, _v.y, _v.z, 0.8 * R * Math.min(1, B.t / 0.5), 0.8 * R * Math.min(1, B.t / 0.5), 0, SUN_CORE, Math.max(0, 1 - B.t / 0.5), 0.08);
        for (let i = 0; i < 20; i++) {
          const da = B.a + (((i * 0.6180339) % 1) - 0.5) * 1.4, sp = 220 * (0.6 + ((i * 0.37) % 1) * 0.6);
          _v2.set(Math.cos(da) * sp * B.t, Math.sin(da) * sp * B.t, 0).applyQuaternion(_q2);
          GQ[0] = _v.x + _v2.x; GQ[1] = _v.y + _v2.y; GQ[2] = _v.z + _v2.z; GQ[3] = GQ[4] = 26; GQ[5] = GQ[7] = GQ[8] = 0; GQ[6] = Math.max(0, 1 - k);
          G.put(SHAPE.glow, SUN_CORE);
        }
      }
    }
    // the flare ring sweeping out over the flight plane
    if (this.flareT >= 0) {
      const k = this.flareT / 1.2;
      if (k < 1) {
        const rr = 2200 * ease(k);
        const lie = this.fp ? 0 : 1; // in 3D a shell of light bursting past the viewer
        G.add(SHAPE.ring, cx, -6, cz, rr * 2, rr * 2, 0, FLARE, 1 - k, 40 / Math.max(rr, 40), lie);
        G.add(SHAPE.glow, cx, -10, cz, rr * 2.2, rr * 2.2, 0, FLARE, 0.25 * (1 - k), 0, lie);
      }
    }
  }
  dispose() { for (const m of this.meshes) if (!Object.values(GEO).includes(m.geometry)) m.geometry.dispose(); for (const m of this.mats) if (m !== mats().rayMat && m !== mats().prom) m.dispose(); this.gran.dispose(); }
}
const SUN_HALO = new THREE.Color('#ffcf5a'), SUN_HALO2 = new THREE.Color('#ff8a3d'), SUN_CORE = new THREE.Color('#ffd84a'), FLARE = new THREE.Color('#ffd27a');

// ================================================================ ASTEROIDS AND THE BELT
// One base rock: displaced icosahedron, craters, flat faces, footprint normalised, its own ink shell.
function rockShape(seed, detail = 2) {
  const src = new THREE.IcosahedronGeometry(1, detail), pos = src.attributes.position, r = mulberry(seed * 131 + 7);
  const craters = [];
  for (let k = 0, n = 2 + Math.floor(r() * 3); k < n; k++) { const u = r() * 2 - 1, th = r() * TAU, s = Math.sqrt(1 - u * u); craters.push([s * Math.cos(th), u, s * Math.sin(th)]); }
  const off = r() * 50, P = [], shade = [];
  for (let i = 0; i < pos.count; i++) {
    _v.fromBufferAttribute(pos, i).normalize();
    let d = 1 + 0.22 * (fbm3(_v.x * 1.6 + off, _v.y * 1.6 + off, _v.z * 1.6 + off, 3) * 2 - 1) * 1.6;
    let sh = 1;
    for (const c of craters) {
      const ang = Math.acos(clamp(_v.x * c[0] + _v.y * c[1] + _v.z * c[2], -1, 1));
      if (ang < 0.45) { d -= 0.18 * (1 - (ang / 0.45) ** 2); sh = 0.75; }
      else if (ang < 0.62) d += 0.05 * Math.sin(((ang - 0.45) / 0.17) * Math.PI);
    }
    if (d > 1.1 && sh === 1) sh = 1.12;
    P.push(_v.x * d, _v.y * d * 0.82, _v.z * d); shade.push(sh);
  }
  let mx = 0;
  for (let i = 0; i < P.length; i += 3) mx = Math.max(mx, Math.hypot(P[i], P[i + 2]));
  for (let i = 0; i < P.length; i++) P[i] /= mx;
  // body (flat normals) then the ink shell (reversed winding, unit-direction outline normals)
  const n = pos.count, out = new Float32Array(n * 2 * 3), nor = new Float32Array(n * 2 * 3), col = new Uint8Array(n * 2 * 4), ink = new Uint8Array(n * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (let f = 0; f < n; f += 3) {
    a.fromArray(P, f * 3); b.fromArray(P, f * 3 + 3); c.fromArray(P, f * 3 + 6);
    e1.subVectors(b, a); e2.subVectors(c, a); const fn = e1.cross(e2).normalize();
    const fs = (shade[f] + shade[f + 1] + shade[f + 2]) / 3;
    for (let k = 0; k < 3; k++) {
      const i = f + k;
      out[i * 3] = P[i * 3]; out[i * 3 + 1] = P[i * 3 + 1]; out[i * 3 + 2] = P[i * 3 + 2];
      nor[i * 3] = fn.x; nor[i * 3 + 1] = fn.y; nor[i * 3 + 2] = fn.z;
      const g = Math.round(clamp(224 * fs, 0, 255)); col[i * 4] = col[i * 4 + 1] = col[i * 4 + 2] = g; col[i * 4 + 3] = 0;
      // shell vertex: same position, reversed order
      const j = n + f + (2 - k);
      out[j * 3] = P[i * 3]; out[j * 3 + 1] = P[i * 3 + 1]; out[j * 3 + 2] = P[i * 3 + 2];
      _v.fromArray(P, i * 3).normalize(); nor[j * 3] = _v.x; nor[j * 3 + 1] = _v.y; nor[j * 3 + 2] = _v.z;
      col[j * 4] = col[j * 4 + 1] = col[j * 4 + 2] = 0; ink[j] = 255;
    }
  }
  src.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 4, true));
  g.setAttribute('aInk', new THREE.BufferAttribute(ink, 1, true));
  return g;
}
const ROCK_TINT = { stone: ['#8d8577', '#6f6a78', '#9a8468'], rust: '#9a6b4f', ice: '#bfe6f2', gold: '#4a4658', crystal: '#5a5470' };
const PROP_TINT = ROCK_TINT.stone.map((h) => new THREE.Color(h)), PROP_AX = new THREE.Vector3(0.3, 0.8, 0.5).normalize();
const RJ = new Float64Array(4); // Rocks scratch: x, y, radius, angle
function rockKind(seed) { const m = seed % 16; return m < 9 ? 0 : m < 12 ? 1 : m < 14 ? 2 : m < 15 ? 3 : 4; }

class Rocks {
  constructor(parent, cap) {
    this.cap = cap; this.parent = parent;
    this.mat = rockMat();
    this.shapes = []; this.kinds = [];
    for (let s = 0; s < 6; s++) {
      const geo = rockShape(s + 1);
      const kind = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aKind', kind);
      const im = new THREE.InstancedMesh(geo, this.mat, cap);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.setColorAt(0, _c.set('#ffffff')); im.instanceColor.setUsage(THREE.DynamicDrawUsage);
      im.count = 0; im.frustumCulled = false; parent.add(im);
      this.shapes.push(im); this.kinds.push(kind);
    }
    this.n = new Int32Array(6);
  }
  begin(t) { this.n.fill(0); this.t = t; }
  // Per-frame adds pass objects and small ints only (a double handed to a call that is not inlined gets boxed): the
  // numbers travel in the RJ scratch. L = the rock's look { shape, ax (unit), ph, spin, col, kind }; a = { x, y, radius }.
  addAsteroid(a, L) { RJ[0] = a.x; RJ[1] = a.y; RJ[2] = a.radius; RJ[3] = L.ph + L.spin * this.t; this._put(L.shape, L.ax, L.col, L.kind); }
  // a mission rock (w.props kind 'rock'): stone tint by id, slow tumble
  addProp(pr) {
    const sd = typeof pr.id === 'number' ? pr.id : 7;
    RJ[0] = pr.x; RJ[1] = pr.y; RJ[2] = pr.r || 30; RJ[3] = this.t * 0.6 + sd;
    this._put(sd % 6, PROP_AX, PROP_TINT[sd % 3], 0);
  }
  // T(x, -0.2 r, y) R(axis ax, angle RJ[3]) S(r), written straight into the instance arrays (three's compose, inlined)
  _put(shape, ax, col, kind) {
    const s = shape % 6, i = this.n[s];
    if (i >= this.cap) return;
    this.n[s]++;
    const im = this.shapes[s], m = im.instanceMatrix.array, o = i * 16, r = RJ[2], h = RJ[3] * 0.5, sn = Math.sin(h);
    const qx = ax.x * sn, qy = ax.y * sn, qz = ax.z * sn, qw = Math.cos(h);
    const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz, xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2;
    const wx = qw * x2, wy = qw * y2, wz = qw * z2;
    m[o] = (1 - (yy + zz)) * r; m[o + 1] = (xy + wz) * r; m[o + 2] = (xz - wy) * r; m[o + 3] = 0;
    m[o + 4] = (xy - wz) * r; m[o + 5] = (1 - (xx + zz)) * r; m[o + 6] = (yz + wx) * r; m[o + 7] = 0;
    m[o + 8] = (xz + wy) * r; m[o + 9] = (yz - wx) * r; m[o + 10] = (1 - (xx + yy)) * r; m[o + 11] = 0;
    m[o + 12] = RJ[0]; m[o + 13] = -r * 0.2; m[o + 14] = RJ[1]; m[o + 15] = 1;
    const c = im.instanceColor.array, k = i * 3;
    c[k] = col.r; c[k + 1] = col.g; c[k + 2] = col.b;
    this.kinds[s].array[i] = kind;
  }
  end() {
    for (let s = 0; s < 6; s++) {
      const im = this.shapes[s], n = this.n[s];
      im.count = n;
      markRange(im.instanceMatrix, n * 16); markRange(im.instanceColor, n * 3); markRange(this.kinds[s], n);
    }
  }
  dispose() { for (const im of this.shapes) { this.parent.remove(im); im.geometry.dispose(); im.dispose(); } this.mat.dispose(); }
}

// The belt dressing: pebbles, a dust lane, derelict hull chunks, lookout shacks, harbour buoys. Turns as one piece.
class Belt {
  constructor(parent, w) {
    this.parent = parent;
    this.g = new THREE.Group(); this.g.name = 'belt'; parent.add(this.g);
    const rock = w.planets.find((p) => p.id === 'scallywag');
    this.rock = rock;
    const a0 = rock ? rock.ang0 : 0, r = mulberry(6060);
    this.ang0 = a0;
    // pebbles: one low-detail rock shape, static instances inside the turning group
    const pg = rockShape(1, 1), pm = rockMat();
    pg.setAttribute('aKind', new THREE.InstancedBufferAttribute(new Float32Array(360), 1));
    this.peb = new THREE.InstancedMesh(pg, pm, 360); this.peb.frustumCulled = false;
    for (let i = 0; i < 360; i++) {
      let a; do { a = r() * TAU; } while (Math.abs(((a - a0 + Math.PI * 3) % TAU) - Math.PI) < 0.2);
      const rr = 6400 + r() * 1200, s = 3 + r() * 7;
      _q.setFromEuler(_e.set(r() * 6, r() * 6, r() * 6));
      _m.compose(_v.set(Math.cos(a) * rr, -60 + r() * 45, Math.sin(a) * rr), _q, _s.set(s, s, s));
      this.peb.setMatrixAt(i, _m);
      const t = ROCK_TINT.stone[i % 3]; _c.set(t).multiplyScalar(0.7); this.peb.setColorAt(i, _c);
    }
    this.g.add(this.peb);
    // the dust lane
    const dg = new THREE.RingGeometry(6300, 7700, 160, 1);
    this.dust = new THREE.Mesh(dg, new THREE.ShaderMaterial({
      vertexShader: DUST_VS, fragmentShader: DUST_FS, transparent: true, depthWrite: false,
      uniforms: { uDetail: { value: detailTexture() }, uCol: { value: new THREE.Color('#b0764a') } },
    }));
    this.dust.rotation.x = -Math.PI / 2; this.dust.position.y = -70; this.dust.renderOrder = -45; this.g.add(this.dust);
    // derelicts, shacks and buoys, baked into one inked mesh
    const b = new Bake('play');
    for (let i = 0; i < 5; i++) {
      const a = a0 + 0.6 + i * 1.15 + r() * 0.3, rr = 6500 + r() * 1000, s = 6 + r() * 4;
      b.push(Math.cos(a) * rr, -30, Math.sin(a) * rr, r() * 2, r() * 6, r() * 2, s);
      b.box(0, 0, 0, 6, 1.4, 4, '#3a3c48', { bevel: 0.25 });
      b.box(1.5, 0.9, 0.5, 2.2, 0.8, 2.2, '#4a4c58', { bevel: 0.15 });
      b.cyl('x', -3.4, 0, 0, 1.4, 0.7, 0.9, '#2a2c36', { seg: 8 });
      b.box(-1, 0.75, -1.2, 1.6, 0.12, 0.25, '#ff8a3d', { ink: 0, emit: 0.4 });
      b.pop();
    }
    this.shackRocks = w.asteroids.filter((a) => a.seed % 9 === 0).slice(0, 5);
    for (const a of this.shackRocks) {
      const ang = a.ang0;
      b.push(Math.cos(ang) * a.orbitR, -a.radius * 0.2 + a.radius * 0.75, Math.sin(ang) * a.orbitR, 0, -ang, 0);
      b.box(0, 9, 0, 22, 18, 18, '#8a5a2b', { bevel: 1.2 });
      b.cyl('y', 0, 22, 0, 10, 15, 0.5, '#6b4a2e', { seg: 4, rot: [0, Math.PI / 4, 0] });
      b.box(11.5, 8, 0, 1, 6, 6, '#ffe9a8', { ink: 0, emit: 1 });
      b.pop();
    }
    this.buoys = [];
    for (const side of [-1, 1]) for (const rr of [6600, 6850, 7150, 7400]) {
      const a = a0 + side * 0.2;
      b.push(Math.cos(a) * rr, -20, Math.sin(a) * rr, 0, 0, 0);
      for (let k = 0; k < 4; k++) b.cyl('y', 0, k * 3.5 + 1.75, 0, 3.5, 1.6, 1.6, k % 2 ? '#ffffff' : '#e0403a', { seg: 10, ink: k === 0 || k === 3 ? 2 : 1 });
      b.ell(0, 15, 0, 2, 2, 2, '#ff4a4a', { ink: 1, emit: 1 });
      b.pop();
      this.buoys.push([Math.cos(a) * rr, -5, Math.sin(a) * rr, Math.abs(rr - 7000)]);
    }
    this.deco = meshOf(b, mats().prop, this.g);
    this.lantern = new THREE.Color('#ff4a4a'); this.shackGlow = new THREE.Color('#ffd27a');
  }
  // 3D mode: from inside, 360 pebbles along a ring 44000 long are an empty sky, and drawing all of them costs more than
  // the fight. So only those near the ship are drawn (near3), three times as dense, in a band 560 deep above and below the
  // plane but clear of the flight path: nothing solid-looking may drift through the ship. Dust puffs replace the dust lane.
  setFp(on) {
    this.fp = on; this.dust.visible = !on; this.deco.visible = true;
    const M = this.peb.instanceMatrix, C = this.peb.instanceColor;
    if (on && !this.peb0) {
      this.peb0 = M.array.slice(); this.col0 = C.array.slice();   // the classic belt, put back as it was
      this.field = new Float32Array(FIELD * 5);
      for (let i = 0; i < FIELD; i++) {
        const o = i * 5, a = ((i + hash1(i * 4.7)) / FIELD) * TAU, rr = 6350 + 1300 * hash1(i * 2.9 + 3), h = hash1(i * 7.3 + 1);
        this.field[o] = Math.cos(a) * rr; this.field[o + 1] = (i % 2 ? 1 : -1) * (50 + 230 * h * h); this.field[o + 2] = Math.sin(a) * rr;
        this.field[o + 3] = 3 + 8 * hash1(i * 3.3 + 5) ** 2; this.field[o + 4] = i % 360;   // size, and the classic pebble whose turn and tint it has
      }
    }
    this.nearX = this.nearZ = 1e9;
    if (!on && this.peb0) { M.array.set(this.peb0); C.array.set(this.col0); this.peb.count = 360; this.peb.visible = true; markRange(M, 360 * 16); markRange(C, 360 * 3); }
  }
  // px, pz: the ship in the turning belt's own frame. The far ones grow out of nothing, so none pops in.
  near3(px, pz) {
    if (Math.abs(px - this.nearX) + Math.abs(pz - this.nearZ) < 40) return;
    this.nearX = px; this.nearZ = pz;
    const F = this.field, M = this.peb.instanceMatrix.array, C = this.peb.instanceColor.array, B = this.peb0, K = this.col0;
    let n = 0;
    for (let i = 0; i < FIELD && n < 360; i++) {
      const o = i * 5, dx = F[o] - px, dz = F[o + 2] - pz, d2 = dx * dx + dz * dz;
      if (d2 > FIELD_R * FIELD_R) continue;
      const src = F[o + 4], b = src * 16, m = n * 16, k = F[o + 3] * Math.min(1, (FIELD_R - Math.sqrt(d2)) / 500);
      const old = Math.sqrt(B[b] * B[b] + B[b + 1] * B[b + 1] + B[b + 2] * B[b + 2]) || 1;
      for (let j = 0; j < 12; j++) M[m + j] = B[b + j] / old * k;
      M[m + 12] = F[o]; M[m + 13] = F[o + 1]; M[m + 14] = F[o + 2]; M[m + 15] = 1;
      C[n * 3] = K[src * 3]; C[n * 3 + 1] = K[src * 3 + 1]; C[n * 3 + 2] = K[src * 3 + 2];
      n++;
    }
    this.peb.count = n; this.peb.visible = n > 0;
    markRange(this.peb.instanceMatrix, n * 16); markRange(this.peb.instanceColor, n * 3);
  }
  update(w, t, G) {
    const rock = this.rock;
    this.g.rotation.y = rock ? -rock.w * w.t : 0;
    if (!this.g.visible) return;
    this.g.updateMatrixWorld(true);
    if (this.fp) {
      const pl = w.player, e = this.g.matrixWorld.elements, x = pl ? pl.x : 0, z = pl ? pl.y : 0;
      this.near3(e[0] * x + e[2] * z, e[8] * x + e[10] * z);   // the inverse of a turn about y
      const r = hyp(x, z);
      this.deco.visible = r > 6300 - DECO_R && r < 7700 + DECO_R;   // wrecks and buoys: about 20 across, a dot from further off
      this.puffs(w, G);
    }
    for (let i = 0; i < this.buoys.length; i++) {
      const B = this.buoys[i], rank = B[3] > 300 ? 0 : 1;          // outer pair first, then the inner pair: toward the rock
      const k = (t * 2 + 2 - rank * 0.5) % 2;
      _v.set(B[0], B[1], B[2]).applyMatrix4(this.g.matrixWorld);
      gqv(_v); GQ[3] = GQ[4] = 36; GQ[6] = k < 0.35 ? 1 : 0.15; G.put(SHAPE.glow, this.lantern);
    }
    for (let i = 0; i < this.shackRocks.length; i++) {
      const a = this.shackRocks[i];
      _v.set(Math.cos(a.ang0) * a.orbitR, a.radius * 0.6 + 8, Math.sin(a.ang0) * a.orbitR).applyMatrix4(this.g.matrixWorld);
      gqv(_v); GQ[3] = GQ[4] = 30; GQ[6] = 0.7 + 0.2 * Math.sin(t * 5 + a.seed); G.put(SHAPE.glow, this.shackGlow);
    }
  }
  // Dust seen from inside: big soft puffs round the belt, brighter in the distance and gone before they reach the eye.
  puffs(w, G) {
    const pl = w.player, px = pl ? pl.x : 0, pz = pl ? pl.y : 0;
    for (let i = 0; i < 84; i++) {
      const a = (i / 84) * TAU, rr = 6500 + 1000 * hash1(i * 3.1), s = 700 + 600 * hash1(i * 5.7);
      _v.set(Math.cos(a) * rr, (hash1(i * 9.1) - 0.5) * 260, Math.sin(a) * rr).applyMatrix4(this.g.matrixWorld);
      const d = hyp(_v.x - px, _v.z - pz);
      gqv(_v); GQ[3] = s * 1.5; GQ[4] = s * 0.62; GQ[6] = 0.055 * ease(clamp((d - 350) / 900, 0, 1)) * (1 - 0.6 * clamp((d - 1500) / 3000, 0, 1)); // from afar they add up along the band
      G.put(SHAPE.glow, i % 3 ? DUST_A : DUST_B);
    }
  }
  dispose() {
    this.parent.remove(this.g);
    this.peb.geometry.dispose(); this.peb.material.dispose(); this.peb.dispose();
    this.dust.geometry.dispose(); this.dust.material.dispose();
    this.deco.geometry.dispose();
  }
}

const FIELD = 1080, FIELD_R = 2300, DECO_R = 5000; // 3D mode: pebbles round the belt, and how far they and the wrecks are drawn
const DUST_A = new THREE.Color('#b0764a'), DUST_B = new THREE.Color('#8a5a6e');

// What wildview.js shares with the planets here (handed over, so the two files do not import each other).
const WILD_KIT = { SHAPE, GQ, GEO, STAR, HEART, MUp, upEuler, fluffMat, atmoMat, AURORA_VS, AURORA_FS };

// ================================================================ THE LAYER
export class BodyLayer {
  constructor(parent) {
    this.parent = parent;
    this.planets = new Map();            // id -> PlanetView (kept across worlds)
    this.list = [];                      // views for the current world, in w.planets order
    this.wilds = new Map();              // id -> WildView (wildview.js): the empty worlds, kept apart from the planets
    this.wildList = [];                  // the same for the current world, in w.wilds order
    this.sun = null; this.rocks = null; this.belt = null; this.w = null;
    this.glow = new GlowBatch(parent, 1536, 0);
    this.moods = {}; this.ally = null; this.homePort = null; this.crown = false;
    this.rockTints = null;
    this.fp = false;                     // 3D mode (setFp)
    this.onSound = null;                 // (name, x, y) => void: 'firework' and 'glint' moments for router.at (audio)
  }

  build(w) {
    if (this.dead) return;
    this.w = w;
    for (const v of this.list) this.parent.remove(v.root);
    this.list = [];
    for (const p of w.planets) {
      let v = this.planets.get(p.id);
      if (!v || v.p !== p) {
        if (v) v.p = p;
        else { v = new PlanetView(p, this); this.planets.set(p.id, v); }
      }
      if (v.flag == null && p.id === 'scallywag' && typeof document !== 'undefined') this.addFlag(v);
      v.setMood(this.moods[p.id] || 'NEUTRAL');
      this.parent.add(v.root);
      this.list.push(v);
    }
    for (const v of this.wildList) this.parent.remove(v.root);
    this.wildList = [];
    for (const p of w.wilds || []) {
      let v = this.wilds.get(p.id);
      if (!v) { v = new WildView(p, this, WILD_KIT); this.wilds.set(p.id, v); } else if (v.p !== p) { v.p = p; v.seen = false; } // another save: places change without a fanfare
      this.parent.add(v.root); this.wildList.push(v);
    }
    if (!this.sun) { this.sun = new SunView(w.sun ? w.sun.radius : SUN.radius); this.sun.layer = this; }
    if (!this.sun.root.parent) this.parent.add(this.sun.root);
    if (!this.rocks) this.rocks = new Rocks(this.parent, 44 + 72);
    if (this.belt) this.belt.dispose();
    this.belt = new Belt(this.parent, w);
    this.setFp(!!w.fp);
    // per-rock look, worked out once
    this.rockTints = w.asteroids.map((a) => {
      const k = rockKind(a.seed), hex = k === 0 ? ROCK_TINT.stone[a.seed % 3] : ['', ROCK_TINT.rust, ROCK_TINT.ice, ROCK_TINT.gold, ROCK_TINT.crystal][k];
      const r = mulberry(a.seed + 1);
      const ax = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      return { col: new THREE.Color(hex), kind: k, ax, spin: a.seed % 9 === 0 ? 0 : (0.05 + r() * 0.35) * (r() < 0.5 ? -1 : 1), ph: r() * TAU, shape: a.seed % 6 };
    });
    this.setAllegiance(this.ally, this.homePort, this.crown);
  }
  // 3D mode on or off for everything built so far (build and sync call it from w.fp).
  setFp(on) {
    this.fp = on;
    for (const v of this.list) { v.setFp(on); v.faceSet = false; }
    for (const v of this.wildList) { v.setFp(on); v.faceSet = false; }
    if (this.sun) this.sun.setFp(on);
    if (this.belt) this.belt.setFp(on);
  }
  addFlag(v) {
    const fa = v.flagAt, R = v.R, m = pirateFlag(R), holder = new THREE.Group();
    holder.position.set(fa.pos[0], fa.pos[1], fa.pos[2]); holder.rotation.copy(fa.e);
    m.position.set(0.012 * R, 0.6 * R, 0); m.rotation.z = -0.05;
    holder.add(m); v.tiltG.add(holder); v.meshes.push(m); v.flag = m;
  }

  setPlanetMood(planetId, tier) {
    if (!TIERS.includes(tier)) return;
    this.moods[planetId] = tier;
    const v = this.planets.get(planetId);
    if (v) v.setMood(tier);
  }

  setAllegiance(ally, homePort, crown) {
    this.ally = ally || null; this.homePort = homePort || null; this.crown = !!crown;
    for (const v of this.list) {
      const allied = !!this.ally && v.faction === this.ally;
      v.dress(allied, allied && v.id === this.homePort, this.crown, FACTIONS[this.ally]?.color);
      v.setMood(this.moods[v.id] || (allied ? 'ALLIED' : 'NEUTRAL'));
    }
  }

  event(ev) {
    if (!ev || !this.w || this.dead) return;
    if (ev.type === 'dock' && ev.planet) {
      const v = this.planets.get(typeof ev.planet === 'string' ? ev.planet : ev.planet.id);
      if (v) { v.pop(); if (ev.home) v.hearts = 1.6; }
    } else if (ev.type === 'ui' && ev.name === 'hail' && this.w.nearPlanet) {
      const v = this.planets.get(this.w.nearPlanet.id);
      if (v && v.popT <= 0) v.pop();
    } else if (ev.type === 'flareWarn') this.sun && this.sun.flareWarn(ev.secs);
    else if (ev.type === 'flare') this.sun && this.sun.flare();
    else if (ev.type === 'crash' && ev.x != null) {
      for (const v of this.list) if (Math.hypot(ev.x - v.p.x, ev.y - v.p.y) < v.R * 1.6) v.squish = 1;
      for (const v of this.wildList) if (Math.hypot(ev.x - v.p.x, ev.y - v.p.y) < v.R * 1.6) v.squish = 1;
    }
  }

  sync(w, simDt, fxDt, cam) {
    if (this.dead || !w) return;
    if (w !== this.w) this.build(w);
    if (!!w.fp !== this.fp) this.setFp(!!w.fp);
    if (!(fxDt > 0)) fxDt = 0;
    const G = this.glow;
    G.begin();
    let fx = 0, fz = 0, Dv = Infinity;
    if (cam && cam.focus) { fx = cam.focus.x; fz = cam.focus.y; const h = cam.h || 720; Dv = 0.5 * hyp((cam.aspect || 16 / 9) * h, 1.18 * h); }
    // planets
    for (let i = 0; i < this.list.length; i++) {
      const v = this.list[i], gr = (v.home ? 5 : 2.5) * v.R;
      const vis = hyp(v.p.x - fx, v.p.y - fz) < gr + 1.2 * Dv;
      v.root.visible = vis;
      if (vis) v.update(w, fxDt, this);
    }
    // the wild worlds
    for (let i = 0; i < this.wildList.length; i++) {
      const v = this.wildList[i], vis = hyp(v.p.x - fx, v.p.y - fz) < 2 * v.R + 1.2 * Dv;
      v.root.visible = vis;
      if (vis) v.update(w, fxDt, this);
    }
    // the sun
    if (this.sun) {
      const s = w.sun || { x: 0, y: 0 };
      const vis = hyp(s.x - fx, s.y - fz) < 2400 + 1.2 * Dv;
      this.sun.root.visible = vis;
      if (vis) this.sun.update(w, fxDt, G);
    }
    // asteroids (always drawn: 6 calls), then drifting mission rocks in the same meshes
    const R = this.rocks, t = SHARED.uTime.value;
    R.begin(t);
    for (let i = 0; i < w.asteroids.length; i++) {
      const a = w.asteroids[i], L = this.rockTints[i];
      if (!L) continue;
      R.addAsteroid(a, L);
      if (L.kind >= 2 && hyp(a.x - fx, a.y - fz) < 1.2 * Dv + 200) {
        const k = (t * 0.4 + L.ph) % 3.5;
        if (k < 0.15) G.add(SHAPE.star4, a.x + a.radius * 0.3, a.radius * 0.6, a.y - a.radius * 0.2, a.radius * 0.9, a.radius * 0.9, 0, L.kind === 2 ? ICE : L.kind === 3 ? GOLD : CRYSTAL, Math.sin((k / 0.15) * Math.PI), 0);
        if (L.kind >= 3) {
          GQ[0] = a.x; GQ[1] = a.radius * 0.2; GQ[2] = a.y; GQ[3] = GQ[4] = a.radius * 1.6; GQ[5] = GQ[7] = GQ[8] = 0; GQ[6] = 0.12 + 0.06 * Math.sin(t * 2 + L.ph);
          G.put(SHAPE.glow, L.kind === 3 ? GOLD : CRYSTAL);
        }
      }
    }
    if (w.props) for (let i = 0; i < w.props.length; i++) { const pr = w.props[i]; if (pr.kind === 'rock') R.addProp(pr); }
    R.end();
    // belt dressing, only near the belt
    if (this.belt) {
      const d = hyp(fx, fz), m = 1.2 * Dv;
      this.belt.g.visible = !cam || (d > 6300 - m && d < 7700 + m);
      this.belt.update(w, t, G);
    }
    G.end();
  }

  stats() {
    let draws = 0, tris = 0;
    this.parent.traverseVisible((o) => {
      if (!o.isMesh && !o.isPoints) return;
      if (!this.owns(o)) return;
      draws++;
      const g = o.geometry, n = g.index ? g.index.count : g.attributes.position.count;
      tris += (n / 3) * (o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry ? g.instanceCount : 1);
    });
    return { draws, tris: Math.round(tris) };
  }
  owns(o) {
    for (let p = o; p; p = p.parent) {
      if (p === this.glow.mesh || (this.sun && p === this.sun.root) || (this.belt && p === this.belt.g)) return true;
      if (p.name && (p.name.startsWith('planet:') || p.name.startsWith('wild:'))) return true;
      if (this.rocks && this.rocks.shapes.includes(p)) return true;
    }
    return false;
  }

  dispose() {
    this.dead = true;
    for (const v of this.planets.values()) { this.parent.remove(v.root); v.dispose(); }
    this.planets.clear(); this.list = [];
    for (const v of this.wilds.values()) { this.parent.remove(v.root); v.dispose(); }
    this.wilds.clear(); this.wildList = [];
    if (this.sun) { this.parent.remove(this.sun.root); this.sun.dispose(); this.sun = null; }
    if (this.rocks) { this.rocks.dispose(); this.rocks = null; }
    if (this.belt) { this.belt.dispose(); this.belt = null; }
    this.glow.dispose();
  }
}
const ICE = new THREE.Color('#e8fbff'), CRYSTAL = new THREE.Color('#ff6fd8');
