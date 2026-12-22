// Shield domes (60 §4): every ship's fore and aft half-domes in ONE instanced draw (ShieldBatch, capacity 48).
//
// Exports
//   ShieldBatch(cap = 48)          .mesh (add to the scene; renderOrder 30, additive)
//     .begin()                     start a frame (no instances yet)
//     .add(st, s, dt, gens)        write the dome instance(s) of sim ship `s` for this frame; `st` is that ship's
//                                  shield state, made once with newShieldState() and kept by the caller (FxLayer
//                                  keeps it on its ship record). Ships with shCap 0 and no barrier add nothing.
//                                  gens = live generators feeding an outpost's barrier (charge 0.4 + 0.6 x gens / gens0)
//     .end()                       upload the live range (hidden when empty)
//     .ripple(st, s, arc, x, y, amount, barrier)   a `shield` event: travelling ripple, cell flash, 0.1 s brighten (in 3D
//                                  mode at the height in FPX[0], where FxLayer.event puts ev.z)
//     .arcDown(st, arc) / .arcUp(st, arc)          collapse (0.06 s white, cells dissolve 0.35 s) / boot sweep (0.4 s)
//     .focus(st, toFore)           the 0.35 s energy band sloshing from the losing dome to the gaining one
//     .clear(), .dispose()
//   newShieldState()               per-ship state (hit slots, timers); allocate once per ship, not per frame
//   domeAxes(s, out)               dome semi-axes in world units: ANCHORS[model].dome x radius / R0, else (1.32, 0.9, 1.32) r
//
// 3D mode (91): domes sit at the ship's height, a blow lands at its own, and the bright equator band fades away side on (it is
// there because a dome seen from above shows its equator as its edge; from inside the plane it would be a bar across the
// ship). The crew's own dome is seen from inside: nothing while it is quiet, and a curved film of cells round the place a
// blow landed. That film is the shield feedback of 3D mode, so the HUD draws none (FxLayer.setOwnHidden).
//
// Reads from the ship (10 0.4): x, y, a, radius, model, type, shCap, shFore, shAft, capFore, capAft, foreShare,
// oneArc, overT, burnT, barrier, stations (reactor offline -> flicker), tech.defense (Aegis lattice), gadget.activeMax,
// ai.staggerT (a reeling flagship's domes sit even and still). Writes nothing to the sim.
// Per instance: instanceMatrix + aS0 (span, charge, fill, flash), aS1 (focusK, collapse, boot, overcharge),
// aS2 (lattice, burnTint, barrier, alphaMul), aS3 (sweep, gleam, sputter, the crew's own ship 0/1), aH0..aH2 (hit dir * strength, age).
// aS3 is one slot more than 60 4.1 lists (12 of 16 attribute slots used): the focus sweep, the full-arc gleam and the
// down-arc sputter need their own channels.
import * as THREE from '../../../vendor/three.module.min.js';
import { SHARED, markRange } from '../light.js';
import { ANCHORS } from '../../sim/anchors.js';
import { fxRange, FP3, FPX } from './pools.js';

const VS = `
uniform float uPxWorld;
attribute vec4 aS0, aS1, aS2, aS3, aH0, aH1, aH2;
varying vec4 vS0, vS1, vS2, vS3, vH0, vH1, vH2, vP;
varying vec3 vN, vW;
void main() {
  mat3 m = mat3(instanceMatrix);
  vec3 sc = vec3(length(m[0]), length(m[1]), length(m[2]));
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * (m * (position / (sc * sc))));
  vW = wp.xyz;
  vec4 mv = viewMatrix * wp;
  float px = max(sc.x, sc.z) / (uPxWorld * max(1.0, -mv.z));
  vP = vec4(position, mix(1.2, 2.2, smoothstep(15.0, 90.0, px)));
  vS0 = aS0; vS1 = aS1; vS2 = aS2; vS3 = aS3; vH0 = aH0; vH1 = aH1; vH2 = aH2;
  gl_Position = projectionMatrix * mv;
}`;

const FS = `
uniform float uTime, uFp; uniform vec4 uOwn;
uniform vec3 uCol, uOver, uBurn, uBar, uDown, uGold;
varying vec4 vS0, vS1, vS2, vS3, vH0, vH1, vH2, vP;
varying vec3 vN, vW;
float sq(float x) { return x * x; }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hexDist(vec2 p) { p = abs(p); return max(dot(p, vec2(0.5, 0.8660254)), p.x); }
vec4 hexCell(vec2 uv) {
  const vec2 R = vec2(1.0, 1.7320508), H = vec2(0.5, 0.8660254);
  vec2 a = mod(uv, R) - H, b = mod(uv - H, R) - H;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  return vec4(gv, uv - gv);
}
void hit(vec4 H, vec3 p, inout float rip, inout float cf) {
  if (H.w < 0.0) return;
  float str = length(H.xyz);
  if (str < 0.01) return;
  float d = acos(clamp(dot(p, H.xyz / str), -1.0, 1.0));
  float k = H.w / 0.45;
  if (k < 1.0) rip += exp(-sq((d - 0.9 * k) / 0.05)) * (1.0 - k) * str;
  if (H.w < 0.12 && d < 0.35) cf = max(cf, (1.0 - H.w / 0.12) * str * (1.0 - d / 0.35));
}
// for the film: how near this point is to a blow (1 at it), and how fresh the blow is
float own(vec4 H, vec3 p) { float s = length(H.xyz); return H.w < 0.0 || s < 0.01 ? -1.0 : dot(p, H.xyz / s); }
float age(vec4 H) { return H.w < 0.0 ? 0.0 : length(H.xyz) * (1.0 - smoothstep(0.05, 0.45, H.w)); }
void main() {
  vec3 p = normalize(vP.xyz);
  float inside = 0.0;                              // 1: the crew's own dome, looked at from its middle
  if (uFp > 0.5) {
    inside = vS3.w * step(0.001, uOwn.w);
    if (gl_FrontFacing == (inside > 0.5)) discard;
  }
  float az = atan(p.z, p.x);
  if (abs(az) > vS0.x) discard;
  float charge = vS0.y, fill = vS0.z, flash = vS0.w;
  float focusK = vS1.x, collapse = vS1.y, boot = vS1.z, over = vS1.w;
  float lattice = vS2.x, burn = vS2.y, bar = vS2.z, amul = vS2.w;
  float sweep = vS3.x, gleam = vS3.y, sput = vS3.z;
  // azimuthal-equidistant map from the dome's pole (+X, the way this arc faces)
  float th = acos(clamp(p.x, -1.0, 1.0));
  float ly = length(p.yz);
  vec2 q = th * (ly > 0.0001 ? p.yz / ly : vec2(0.0, 1.0));
  float dens = 2.9 * (focusK < 0.0 ? 1.0 + 0.5 * focusK : 1.0);
  vec4 hc = hexCell(q * dens);
  float edgeD = 0.5 - hexDist(hc.xy);
  float hId = hash2(hc.zw);
  float ew = fwidth(edgeD) * 1.3 + 0.018;
  float edge = 1.0 - smoothstep(0.0, ew, edgeD);
  float glowE = exp(-edgeD * 9.0);                 // soft light bleeding off each cell edge
  if (sput > 0.0) {
    float on = step(abs(hId - sput), 0.04);
    float a = 0.10 * on * (0.5 + edge) * amul;
    if (a < 0.003) discard;
    gl_FragColor = vec4(uDown, a);
    #include <colorspace_fragment>
    return;
  }
  vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
  float nv = abs(dot(N, V));
  // outline: the fresnel rim plus the dome's equator band (a flattened dome seen from above shows its equator as the edge)
  float band = (1.0 - smoothstep(0.0, 0.42, abs(p.y))) * 0.75;
  if (uFp > 0.5) band *= smoothstep(0.3, 0.8, abs(V.y));
  float rim = max(pow(max(1.0 - nv, 0.0), vP.w), band);
  vec3 col = mix(uCol, uOver, over);
  col = mix(col, uBurn, burn * 0.3);
  col = mix(col, uBar, bar);
  float alive = (hId < fill + 0.001 && hId >= collapse) || over > 0.5 ? 1.0 : 0.0;
  float bootLine = 0.0;
  if (boot > 0.0) { float tl = (1.0 - boot) * 1.5708; alive *= step(tl, th); bootLine = exp(-sq((th - tl) / 0.07)); }
  float still = step(0.5, burn);
  float regen = step(fill, 0.995) * (1.0 - still);
  float flow = regen * (0.5 + 0.5 * sin(th * 9.0 + uTime * 4.0));
  // cells are strongest toward the silhouette and nearly clear over the hull, so the ship stays readable
  float shell = 0.18 + 0.82 * smoothstep(0.04, 0.45, 1.0 - nv);
  float a = ((0.05 + 0.30 * charge) * edge + (0.03 + 0.08 * charge) * glowE) * alive * shell;
  a += (0.008 + 0.02 * charge + 0.05 * flow * charge) * alive * shell;
  a += rim * (0.2 + 0.95 * charge) * (1.0 - collapse);
  // focus: a second rim line and chevrons flowing toward the pole
  float fk = max(focusK, 0.0) * (1.0 - still);
  if (fk > 0.0) {
    float rim2 = exp(-sq((nv - 0.34) / 0.05));
    float f = fract(th * 3.2 + abs(q.x) * 1.4 + uTime * 1.1);
    float chev = 1.0 - smoothstep(0.0, 0.12, abs(f - 0.5));
    a += 0.12 * fk * (rim2 * 1.6 + chev * (1.0 - smoothstep(1.2, 1.57, th)));
  }
  // lattice (Aegis): a fine gold triangular mesh over the hexes
  float latA = 0.0;
  if (lattice > 0.0) {
    vec2 lq = q * dens * 2.0;
    float l1 = abs(fract(lq.x) - 0.5), l2 = abs(fract(0.5 * lq.x + 0.8660254 * lq.y) - 0.5), l3 = abs(fract(-0.5 * lq.x + 0.8660254 * lq.y) - 0.5);
    latA = lattice * (1.0 - smoothstep(0.0, fwidth(lq.x) * 1.5 + 0.04, 0.5 - max(max(l1, l2), l3))) * (over > 0.5 ? 1.0 : shell);
  }
  float rip = 0.0, cf = 0.0;
  hit(vH0, p, rip, cf); hit(vH1, p, rip, cf); hit(vH2, p, rip, cf);
  float gl = gleam > 0.0 ? exp(-sq((th - (1.0 - gleam) * 1.5708) / 0.16)) * 0.35 : 0.0;
  float sw = 0.0;
  if (sweep != 0.0) { float ts = sweep > 0.0 ? (1.0 - sweep) * 1.5708 : -sweep * 1.5708; sw = exp(-sq((th - ts) / 0.14)) * 0.6; }
  if (inside > 0.5) {                              // the film: rings and lit cells round the blow, over a faint honeycomb
    float near = exp(-3.0 * sq(1.0 - max(max(own(vH0, p), own(vH1, p)), own(vH2, p))));
    float w = max(max(age(vH0), age(vH1)), age(vH2));
    a = w * near * (0.10 + 0.34 * edge + 0.12 * glowE) + rip * 0.34 + cf * (0.12 + 0.22 * edge) + (bootLine * 0.3 + sw * 0.35) + collapse * (1.0 - collapse) * edge * 0.8;
    a = min(a, 0.55);
    gl_FragColor = vec4(mix(col, vec3(1.0), clamp(rip * 0.25 + cf * 0.2, 0.0, 0.6)), a * amul);
    if (a < 0.003) discard;
    #include <colorspace_fragment>
    return;
  }
  a += rip * 0.9 + cf * (0.25 + 0.45 * alive) * (0.4 + edge) + bootLine * 0.8 + gl + sw;
  a *= 1.0 + flash;
  float white = clamp(cf * 0.35 + rip * 0.3 + bootLine + max(flash - 0.3, 0.0) * 1.4 + sw + gl + rim * charge * 0.05, 0.0, 1.0);
  vec3 c = mix(col, vec3(1.0), white);
  c = mix(c, uGold, clamp(latA * 1.5, 0.0, 1.0));
  a = (a + latA) * amul;
  if (a < 0.003) discard;
  gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

const C = (h) => new THREE.Color(h);
const HALF = Math.PI / 2, HIT_N = 3;

function arcState() {
  return { hits: new Float32Array([0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0, -1]), hitN: 0, flashT: 0, white: 0, collapseT: -1, bootT: -1,
    down: false, sputT: 0.7, sputOn: 0, sputSeed: 0, gleamT: -1, wasFull: true, last: 0.5 };
}
export function newShieldState() {
  return { fore: arcState(), aft: arcState(), sweepT: -1, sweepFore: true, ov: 0, burn: 0, flickT: 0, flick: 1, axes: [0, 0, 0] };
}

export function domeAxes(s, out) {
  const A = ANCHORS[s.model];
  const r = s.radius || 20;
  if (A && A.dome) { const k = r / A.R0; out[0] = A.dome[0] * k; out[1] = A.dome[1] * k; out[2] = A.dome[2] * k; }
  else { out[0] = 1.32 * r; out[1] = 0.9 * r; out[2] = 1.32 * r; }
  return out;
}

function reactorOff(s) {
  const st = s.stations;
  if (!st) return false;
  for (let i = 0; i < st.length; i++) if (st[i].id === 'reactor' && st[i].offline) return true;
  return false;
}

// ShieldBatch._inst's numbers travel in SI, not as arguments: a double passed to a call V8 does not inline is boxed, and
// this runs per ship per frame. The caller sets SI[TH], SI[PUSH], SI[SPAN] and the scale k in SI[AX], then siPose(ax)
// scales the dome axes and zeroes every shader input, and the caller sets the non-zero ones.
const SI = new Float64Array(20);
const TH = 0, PUSH = 1, AX = 2, AY = 3, AZ = 4, SPAN = 5, CHARGE = 6, FILL = 7, FLASH = 8, FOCUS = 9, COLLAPSE = 10, BOOT = 11,
  OVER = 12, LATT = 13, BURN = 14, BAR = 15, AMUL = 16, SWEEP = 17, GLEAM = 18, SPUT = 19;
function siPose(ax) {
  const k = SI[AX];
  SI[AX] = ax[0] * k; SI[AY] = ax[1] * k; SI[AZ] = ax[2] * k;
  for (let i = CHARGE; i < 20; i++) SI[i] = 0;
}

export class ShieldBatch {
  constructor(cap = 48) {
    this.cap = cap; this.n = 0; this.skipped = 0;
    const g = new THREE.SphereGeometry(1, 20, 12);
    this.geo = g;
    this.attrs = {}; this.attrList = [];
    for (const k of ['aS0', 'aS1', 'aS2', 'aS3', 'aH0', 'aH1', 'aH2']) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(k, a); this.attrs[k] = a; this.attrList.push(a);
    }
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uPxWorld: SHARED.uPxWorld, uTime: SHARED.uTime, uFp: FP3.uFp, uOwn: FP3.uOwn,
        uCol: { value: C('#6fd3ff') }, uOver: { value: C('#fff1b8') }, uBurn: { value: C('#ff8a3d') },
        uBar: { value: C('#ffe9a8') }, uDown: { value: C('#ff9a7a') }, uGold: { value: C('#ffe9a8') },
      },
      vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending,
    });
    const m = (this.mesh = new THREE.InstancedMesh(g, this.mat, cap));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.count = 0; m.frustumCulled = false; m.renderOrder = 30; m.visible = false;
  }
  begin() {
    this.n = 0;
    // 3D mode draws both faces (the shader keeps the outer one, or the inner one of the crew's own dome), in one pass
    const side = FPX[2] > 0 ? THREE.DoubleSide : THREE.FrontSide;
    if (this.mat.side !== side) { this.mat.side = side; this.mat.forceSinglePass = true; this.mat.needsUpdate = true; }
  }
  // One instance from the numbers in SI (see SI): th = facing angle (sim radians), push = offset along it, axes scaled by k.
  _inst(s, hits) {
    if (this.n >= this.cap) { this.skipped++; return; }
    const i = this.n++, M = this.mesh.instanceMatrix.array, o = i * 16, th = SI[TH], c = Math.cos(th), sn = Math.sin(th);
    const ax = SI[AX], az = SI[AZ], push = SI[PUSH];
    M[o] = c * ax; M[o + 1] = 0; M[o + 2] = sn * ax; M[o + 3] = 0;
    M[o + 4] = 0; M[o + 5] = SI[AY]; M[o + 6] = 0; M[o + 7] = 0;
    M[o + 8] = -sn * az; M[o + 9] = 0; M[o + 10] = c * az; M[o + 11] = 0;
    M[o + 12] = s.x + c * push; M[o + 13] = FPX[2] > 0 ? s.z || 0 : 0; M[o + 14] = s.y + sn * push; M[o + 15] = 1;
    const A = this.attrs, j = i * 4;
    let a = A.aS0.array; a[j] = SI[SPAN]; a[j + 1] = SI[CHARGE]; a[j + 2] = SI[FILL]; a[j + 3] = SI[FLASH];
    a = A.aS1.array; a[j] = SI[FOCUS]; a[j + 1] = SI[COLLAPSE]; a[j + 2] = SI[BOOT]; a[j + 3] = SI[OVER];
    a = A.aS2.array; a[j] = SI[LATT]; a[j + 1] = SI[BURN]; a[j + 2] = SI[BAR]; a[j + 3] = SI[AMUL];
    a = A.aS3.array; a[j] = SI[SWEEP]; a[j + 1] = SI[GLEAM]; a[j + 2] = SI[SPUT]; a[j + 3] = s.isPlayer ? 1 : 0;
    const H0 = A.aH0.array, H1 = A.aH1.array, H2 = A.aH2.array;
    for (let k = 0; k < 4; k++) { H0[j + k] = hits ? hits[k] : (k === 3 ? -1 : 0); H1[j + k] = hits ? hits[4 + k] : (k === 3 ? -1 : 0); H2[j + k] = hits ? hits[8 + k] : (k === 3 ? -1 : 0); }
  }
  add(st, s, dt, gens = -1) {
    const cap = s.shCap || 0;
    if (!(cap > 0) && !s.barrier) return;
    const ax = domeAxes(s, st.axes), r = s.radius || 20;
    // reactor offline: both domes flicker (alpha x random 0.5..1, eight times a second)
    if (reactorOff(s)) { if ((st.flickT -= dt) <= 0) { st.flickT = 0.125; st.flick = fxRange(0.5, 1); } } else st.flick = 1;
    st.burn += ((s.burnT > 0 ? 1 : 0) - st.burn) * Math.min(1, dt * 6);
    if (st.sweepT >= 0) { st.sweepT += dt; if (st.sweepT > 0.35) st.sweepT = -1; }
    if (!(cap > 0)) { // an outpost's barrier (60 7.6): one full dome, lattice on, 30% toward the barrier gold
      const charge = gens >= 0 && s.gens0 > 0 ? 0.4 + 0.6 * Math.min(1, gens / s.gens0) : 0.7;
      SI[TH] = s.a || 0; SI[PUSH] = 0; SI[SPAN] = Math.PI; SI[AX] = 1.05; siPose(ax); SI[CHARGE] = charge; SI[FILL] = 1; SI[FLASH] = st.fore.flashT > 0 ? 0.6 : 0;
      SI[LATT] = 0.3; SI[BAR] = 0.3; SI[AMUL] = st.flick;
      this._inst(s, null);
      st.fore.flashT -= dt;
      return;
    }
    const one = !!s.oneArc, reel = s.ai && s.ai.staggerT > 0;
    const share = one ? 1 : reel ? 0.5 : (s.foreShare ?? 0.5);
    const over = s.overT > 0;
    st.ov += ((over ? 1 : 0) - st.ov) * Math.min(1, dt / 0.15);
    let ov = st.ov;
    if (over && s.overT < 0.5) ov *= Math.sin(s.overT * Math.PI * 4) > 0 ? 1 : 0.35; // two warning blinks
    const aegis = s.tech && s.tech.defense && s.tech.defense.id === 'aegis';
    const bulwark = s.type === 'bulwark';
    let lattice = aegis ? 0.15 : bulwark ? 0.3 : 0;
    if (over) { const left = s.gadget && s.gadget.activeMax ? s.overT / s.gadget.activeMax : 1, hz = 1 + 3 * left; lattice = 0.55 + 0.35 * Math.sin(s.overT * hz * Math.PI * 2); }
    const sweepK = st.sweepT >= 0 ? st.sweepT / 0.35 : -1;
    for (let arc = 0; arc < (one ? 1 : 2); arc++) {
      const fore = arc === 0, as = fore ? st.fore : st.aft;
      const sh = Math.max(0, fore ? s.shFore || 0 : s.shAft || 0), cp = fore ? s.capFore || 0 : s.capAft || 0;
      const charge = Math.min(1, one ? sh / cap : sh / (0.8 * cap)), fill = cp > 0 ? Math.min(1, sh / cp) : 0;
      // timers
      for (let h = 0; h < HIT_N; h++) if (as.hits[h * 4 + 3] >= 0) { as.hits[h * 4 + 3] += dt; if (as.hits[h * 4 + 3] > 0.5) as.hits[h * 4 + 3] = -1; }
      as.flashT = Math.max(0, as.flashT - dt);
      if (as.collapseT >= 0) { as.collapseT += dt; if (as.collapseT > 0.41) as.collapseT = -1; }
      if (as.bootT >= 0) { as.bootT += dt; if (as.bootT > 0.4) as.bootT = -1; }
      if (as.gleamT >= 0) { as.gleamT += dt; if (as.gleamT > 0.3) as.gleamT = -1; }
      if (fill >= 0.999 && !as.wasFull && sh > 0) as.gleamT = 0;
      as.wasFull = fill >= 0.999;
      if (sh > 0.01) { as.down = false; as.last = charge; }
      else if (as.collapseT < 0) as.down = true;
      const s0 = fore ? share : 1 - share;
      const fk = one ? 0 : Math.max(-1, Math.min(1, (s0 - 0.5) / 0.3));
      let k = fk > 0 ? 1 + 0.12 * fk : 1 + 0.06 * fk;
      if (bulwark && fore) k *= 1.25;
      k += (1.06 - k) * ov;
      const push = one || FPX[2] > 0 ? 0 : 0.04 * r * (1 - ov);   // from the side (3D mode) the parted halves show as a black slit
      const th = (s.a || 0) + (fore ? 0 : Math.PI);
      const span = one ? Math.PI : HALF;
      const sweep = sweepK < 0 ? 0 : (fore === st.sweepFore ? Math.max(0.001, sweepK) : -Math.max(0.001, sweepK));
      const flash = as.white > 0 && as.collapseT >= 0 && as.collapseT < 0.06 ? 1 : (as.flashT > 0 ? 0.25 * (as.flashT / 0.1) : 0) + (over && st.ov < 0.98 ? 0.4 : 0);
      const latt = bulwark && fore ? Math.max(lattice, 0.3) : lattice;
      if (as.down && !over) {
        // no dome: a few orange cells sputter every 0.6 to 0.9 s
        if (as.sputOn > 0) as.sputOn -= dt;
        else if ((as.sputT -= dt) <= 0) { as.sputT = fxRange(0.6, 0.9); as.sputOn = 0.1; as.sputSeed = fxRange(0.05, 0.95); }
        if (as.sputOn > 0) { SI[TH] = th; SI[PUSH] = push; SI[SPAN] = span; SI[AX] = k; siPose(ax); SI[AMUL] = st.flick; SI[SPUT] = as.sputSeed; this._inst(s, null); }
        continue;
      }
      const collapse = as.collapseT >= 0.06 ? Math.min(1, (as.collapseT - 0.06) / 0.35) : 0;
      const ch = as.collapseT >= 0 ? as.last : over ? Math.max(charge, 0.8) : charge;
      const boot = as.bootT >= 0 ? Math.max(0.001, as.bootT / 0.4) : 0;
      SI[TH] = th; SI[PUSH] = push; SI[SPAN] = span; SI[AX] = k; siPose(ax); SI[CHARGE] = ch; SI[FILL] = as.collapseT >= 0 ? 1 : fill; SI[FLASH] = flash; SI[FOCUS] = fk;
      SI[COLLAPSE] = collapse; SI[BOOT] = boot; SI[OVER] = ov; SI[LATT] = latt; SI[BURN] = st.burn; SI[AMUL] = st.flick; SI[SWEEP] = sweep;
      SI[GLEAM] = as.gleamT >= 0 ? Math.max(0.001, as.gleamT / 0.3) : 0;
      this._inst(s, as.hits);
    }
  }
  end() {
    const n = this.n, m = this.mesh;
    m.count = n; m.visible = n > 0;
    if (!n) return;
    markRange(m.instanceMatrix, n * 16);
    const L = this.attrList;
    for (let i = 0; i < L.length; i++) markRange(L[i], n * 4);
  }
  // A hit on an arc (`shield` event). (x, y) is the impact point in sim coordinates.
  ripple(st, s, arc, x, y, amount = 10, barrier = false) {
    if (barrier && !(s.shCap > 0)) { st.fore.flashT = 0.15; return; }
    const fore = arc !== 'aft' || s.oneArc, as = fore ? st.fore : st.aft;
    const ax = domeAxes(s, st.axes), th = (s.a || 0) + (fore ? 0 : Math.PI), c = Math.cos(th), sn = Math.sin(th);
    const dx = x - s.x, dy = y - s.y;
    let ux = (c * dx + sn * dy) / ax[0], uz = (-sn * dx + c * dy) / ax[2];
    if (ux < 0.08) ux = 0.08;
    const uy = FPX[2] > 0 ? Math.max(-0.7, Math.min(0.9, (FPX[0] - (s.z || 0)) / ax[1] + (s.isPlayer ? 0.3 : 0))) : 0.45, l = Math.hypot(ux, uy, uz) || 1, str = Math.max(0.45, Math.min(1, 0.45 + amount / 40));
    const h = as.hitN % HIT_N; as.hitN++;
    as.hits[h * 4] = (ux / l) * str; as.hits[h * 4 + 1] = (uy / l) * str; as.hits[h * 4 + 2] = (uz / l) * str; as.hits[h * 4 + 3] = 0;
    as.flashT = 0.1;
  }
  arcDown(st, arc) { const as = arc === 'aft' ? st.aft : st.fore; as.collapseT = 0; as.white = 1; as.down = false; as.sputT = fxRange(0.5, 0.8); }
  arcUp(st, arc) { const as = arc === 'aft' ? st.aft : st.fore; as.bootT = 0; as.down = false; as.collapseT = -1; }
  focus(st, toFore) { st.sweepT = 0; st.sweepFore = !!toFore; }
  clear() { this.n = 0; this.mesh.count = 0; this.mesh.visible = false; }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.mesh.dispose(); }
}
