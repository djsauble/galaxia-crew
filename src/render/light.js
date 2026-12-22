// The one shared light and view uniform object, the ToonLit material, and the palette (60 3.1 to 3.4).
//
// Exports
//   SHARED            uniform objects every custom shader reads, by reference (the ship kit imports them):
//                     uKeyDir, uSunPos, uSunCol, uTime, uPxWorld, uBufH, uInkPx. Never replace an entry, set .value.
//   tick(fxDt)        advance SHARED.uTime on the effects clock and flicker uSunCol (+-5%). Call once per rendered frame,
//                     before the layers sync (scene.sync does it; fxDt = 0 only in the pause menu).
//   setView(camera, renderer, pxPerUnit)   write uPxWorld, uBufH, uInkPx from the camera and renderer (never from
//                     devicePixelRatio). Call once per frame after the camera pose is set and before the world is drawn.
//   pushView(over) / popView()   save the light and view values, apply `over` (any of keyDir [x,y,z], sunPos, sunCol
//                     scale, pxWorld, inkPx, bufH), and restore them after. The preview pass uses this (50 §10).
//   setPane(camera, renderer, cssH, inkPx, rim)   the same for one pane of 3D mode (scene.renderViews), cssH CSS px tall. It
//                     also hangs the key light over the viewer's left shoulder and the rim light (rim: the ship kit's
//                     uRimDir value) on the far side: the world's fixed light comes from above and one side, which leaves
//                     everything seen from the other side in the dark. keepLight(rim) / backLight(rim): save and restore
//                     both around the panes
//   ToonLit           ShaderMaterial for faces, moons, rocks, debris, props and stations. Reads the kit's baked vertex
//                     format (position, normal, aColor sRGB bytes + emissive, aData node/ch/gloss/sway, aInk) and
//                     supports InstancedMesh (instanceMatrix, instanceColor as a tint). Options: { flat, inkMax, sway,
//                     emit, side, rim }. Builds no per-frame state; its uniforms are SHARED's plus its own.
//   GLSL              shared shader chunks: s2l, ramp3, ramp3soft, hash/value noise (noise3, fbm3).
//   PAL, INK, CLEAR   palette constants (60 3.4). Hex strings; colours reach shaders through THREE.Color (3.2).
//   lin(hex, out)     hex -> linear THREE.Color (out reused when given).
//   markRange(attr, count)   flag the first count elements of an attribute for upload, allocation-free (per-frame batches).
//
// Renderer rules (3.1): outputColorSpace SRGBColorSpace, NoToneMapping, clear colour CLEAR. Every fragment shader
// here ends with #include <colorspace_fragment>.
import * as THREE from '../../vendor/three.module.min.js';

export const INK = '#141228';
export const CLEAR = '#060818';

// 60 3.4 colour language (and the role colours the HUD owns, listed so nobody re-types them).
export const PAL = {
  ink: INK, clear: CLEAR,
  shield: '#6fd3ff', overcharge: '#fff1b8', barrier: '#ffe9a8', arcDown: '#ff9a7a',
  hostile: '#ff3b2e', danger: '#ff8a3d', heal: '#7dff8a', gold: '#ffd34d', plasma: '#59f0ff',
  status: { burn: '#ff8a3d', bubbled: '#9fe8ff', stun: '#fff27a', jammed: '#c7a6ff' },
  tech: {
    men: ['#ff4df0', '#b56bff', '#7fb8ff'],
    plush: ['#ff9fe0', '#9ff3ff', '#fff3a0', '#8dffc8'],
    fantasy: ['#cfe8ff', '#ffb02e', '#5dff7a', '#ffcf6b'],
    pirates: ['#ffb347', '#ff5a2a', '#3a3c48', '#8a5a2b'],
  },
  role: { helm: '#5ad1ff', weapons: '#ff7a66', eng: '#ffd34d' },
  sun: { core: '#ffd84a', hot: '#fff6c8', flame: '#ff9d2e', deep: '#ff5a1f', halo: '#ffcf5a', haloOut: '#ff8a3d' },
};

export function lin(hex, out = new THREE.Color()) { return out.set(hex); }

// Upload the first `count` elements of a BufferAttribute or InterleavedBuffer this frame, without allocating: one range
// object per attribute, reused (three's addUpdateRange makes an object per call and its post-upload clear empties the
// list, so the list's storage is rebuilt every frame). count 0 uploads nothing. Per-frame batches call this in end().
const KEEP_RANGE = function keepRange() {};
export function markRange(a, count) {
  let r = a._range;
  if (!r) { r = a._range = { start: 0, count: 0 }; a.updateRanges.length = 0; a.updateRanges.push(r); a.clearUpdateRanges = KEEP_RANGE; }
  if (!(count > 0)) return;
  r.count = count; a.needsUpdate = true;
}

const SUN_COL = new THREE.Color('#ffcf8a').multiplyScalar(0.25);

export const SHARED = {
  uKeyDir: { value: new THREE.Vector3(-0.4, 1, 0.7).normalize() }, // toward the key light (v1's DirectionalLight)
  uSunPos: { value: new THREE.Vector3(0, 0, 0) },                   // the sun's centre on the flight plane
  uSunCol: { value: SUN_COL.clone() },                              // linear; flickers +-5% in tick()
  uTime: { value: 0 },                                              // effects clock (60 6.8)
  uPxWorld: { value: 2 * Math.tan((23 * Math.PI) / 180) / 720 },    // world units per CSS px at view depth 1
  uBufH: { value: 720 },                                            // drawing-buffer height in device px
  uInkPx: { value: 1.45 },                                          // outline width in CSS px
};

export function tick(fxDt) {
  const t = (SHARED.uTime.value += fxDt > 0 ? fxDt : 0);
  const f = 1 + 0.035 * Math.sin(t * 2.3) + 0.015 * Math.sin(t * 7.1 + 1.3);
  SHARED.uSunCol.value.copy(SUN_COL).multiplyScalar(f);
}

const _v2 = new THREE.Vector2();
export function setView(camera, renderer, pxPerUnit) {
  renderer.getSize(_v2);
  const cssH = _v2.y || 720;
  // A sub-view (setViewOffset with a smaller window) narrows the vertical extent; the game's offset keeps it full size.
  const view = camera.view && camera.view.enabled ? camera.view.height / camera.view.fullHeight : 1;
  SHARED.uPxWorld.value = (2 * Math.tan((camera.fov * Math.PI) / 360) * view) / (cssH * (camera.zoom || 1));
  renderer.getDrawingBufferSize(_v2);
  SHARED.uBufH.value = _v2.y || cssH;
  SHARED.uInkPx.value = Math.min(1.9, Math.max(0.9, 0.75 + 0.7 * pxPerUnit));
}

const _saved = { key: new THREE.Vector3(), sun: new THREE.Vector3(), col: new THREE.Color(), px: 0, ink: 0, buf: 0, on: false };
export function pushView(over = {}) {
  _saved.key.copy(SHARED.uKeyDir.value); _saved.sun.copy(SHARED.uSunPos.value); _saved.col.copy(SHARED.uSunCol.value);
  _saved.px = SHARED.uPxWorld.value; _saved.ink = SHARED.uInkPx.value; _saved.buf = SHARED.uBufH.value; _saved.on = true;
  if (over.keyDir) SHARED.uKeyDir.value.set(over.keyDir[0], over.keyDir[1], over.keyDir[2]).normalize();
  if (over.sunPos) SHARED.uSunPos.value.set(over.sunPos[0], over.sunPos[1], over.sunPos[2]);
  if (over.sunCol != null) SHARED.uSunCol.value.copy(SUN_COL).multiplyScalar(over.sunCol);
  if (over.pxWorld != null) SHARED.uPxWorld.value = over.pxWorld;
  if (over.inkPx != null) SHARED.uInkPx.value = over.inkPx;
  if (over.bufH != null) SHARED.uBufH.value = over.bufH;
}
export function popView() {
  if (!_saved.on) return;
  SHARED.uKeyDir.value.copy(_saved.key); SHARED.uSunPos.value.copy(_saved.sun); SHARED.uSunCol.value.copy(_saved.col);
  SHARED.uPxWorld.value = _saved.px; SHARED.uInkPx.value = _saved.ink; SHARED.uBufH.value = _saved.buf; _saved.on = false;
}

// One pane of 3D mode (scene.renderViews): the same three uniforms for a view cssH px tall, and the light of that view.
const _key0 = new THREE.Vector3(), _rim0 = new THREE.Vector3();
export function keepLight(rim) { _key0.copy(SHARED.uKeyDir.value); _rim0.copy(rim); }
export function backLight(rim) { SHARED.uKeyDir.value.copy(_key0); rim.copy(_rim0); }
export function setPane(camera, renderer, cssH, inkPx, rim) {
  SHARED.uPxWorld.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, cssH);
  SHARED.uBufH.value = cssH * renderer.getPixelRatio();
  SHARED.uInkPx.value = inkPx;
  // e: the camera's axes as columns: right (0..2), up (4..6), back toward the viewer (8..10). Level parts only, so a look
  // up or down or a rolling ship does not swing the light
  const e = camera.matrixWorld.elements, l = Math.sqrt(e[8] * e[8] + e[10] * e[10]) || 1, bx = e[8] / l, bz = e[10] / l;
  SHARED.uKeyDir.value.set(0.55 * bx - 0.45 * bz, 0.78, 0.55 * bz + 0.45 * bx).normalize(); // right = (bz, -bx): left is minus that
  if (rim) rim.set(-0.75 * bx + 0.6 * bz, 0.3, -0.75 * bz - 0.6 * bx).normalize();
}

// ---------------------------------------------------------------- shader chunks
export const GLSL = {
  s2l: 'vec3 s2l(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }\n',
  // the ship kit's three-band ramp: violet shadow, cool mid, true colour
  ramp3: `vec3 ramp3(float ndl){
  float lit = smoothstep(0.30, 0.34, ndl), mid = smoothstep(-0.22, -0.18, ndl);
  return mix(vec3(0.20, 0.22, 0.36), mix(vec3(0.52, 0.55, 0.68), vec3(1.0), lit), mid);
}\n`,
  // FluffMat's version: band edges 0.12 wide (fur has soft shadows)
  ramp3soft: `vec3 ramp3soft(float ndl){
  float lit = smoothstep(0.26, 0.38, ndl), mid = smoothstep(-0.26, -0.14, ndl);
  return mix(vec3(0.20, 0.22, 0.36), mix(vec3(0.52, 0.55, 0.68), vec3(1.0), lit), mid);
}\n`,
  noise: `float h13(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h13(i), h13(i + vec3(1,0,0)), f.x), mix(h13(i + vec3(0,1,0)), h13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h13(i + vec3(0,0,1)), h13(i + vec3(1,0,1)), f.x), mix(h13(i + vec3(0,1,1)), h13(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm3(vec3 p){ return 0.55 * noise3(p) + 0.3 * noise3(p * 2.03 + 7.1) + 0.15 * noise3(p * 4.11 + 3.7); }\n`,
};

// ---------------------------------------------------------------- ToonLit
const TOON_VS = `
attribute vec4 aColor; attribute vec4 aData; attribute float aInk;
uniform float uPxWorld, uInkPx, uInkMax, uTime, uSwayAmp, uSwayFreq; uniform vec3 uSwayAxis;
varying vec3 vCol, vW, vN; varying float vInk, vEmit;
${GLSL.s2l}
void main(){
  vec4 lp = vec4(position, 1.0);
  vec3 ln = normal;
  float sc = 1.0;
  lp.xyz += uSwayAxis * sin(uTime * uSwayFreq + position.x * 0.09 + position.y * 0.05) * (aData.w / 255.0) * uSwayAmp;
#ifdef USE_INSTANCING
  lp = instanceMatrix * lp; ln = mat3(instanceMatrix) * ln; sc = length(instanceMatrix[0].xyz);
#endif
  vec4 wp = modelMatrix * lp;
  vec4 mv = viewMatrix * wp;
  vec3 nW = normalize(mat3(modelMatrix) * ln);
  if (aInk > 0.5) {
    float w = min(uInkPx * uPxWorld * -mv.z, uInkMax * sc * length(modelMatrix[0].xyz));
    mv.xyz += normalize(mat3(viewMatrix) * nW) * length(normal) * w;
  }
  gl_Position = projectionMatrix * mv;
  vCol = s2l(aColor.rgb);
#ifdef USE_INSTANCING_COLOR
  vCol *= instanceColor;
#endif
  vEmit = aColor.a; vInk = aInk; vW = wp.xyz; vN = nW;
}`;
const TOON_FS = `
uniform vec3 uKeyDir, uSunPos, uSunCol, uInkColor, uRimCol;
uniform float uEmit, uRim;
varying vec3 vCol, vW, vN; varying float vInk, vEmit;
${GLSL.ramp3}
void main(){
  vec3 c;
  if (vInk > 0.5) c = uInkColor;
  else {
#ifdef FLAT
    vec3 N = normalize(cross(dFdx(vW), dFdy(vW)));
#else
    vec3 N = normalize(vN);
#endif
    c = vCol * ramp3(dot(N, uKeyDir));
    float sunSide = smoothstep(0.10, 0.20, dot(N, normalize(uSunPos - vW)));
    c *= 1.0 + uSunCol * sunSide;
    if (uRim > 0.0) { float nv = max(dot(N, normalize(cameraPosition - vW)), 0.0); c += uRimCol * pow(1.0 - nv, 3.0) * uRim; }
    c = mix(c, vCol * uEmit, vEmit);
  }
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

export class ToonLit extends THREE.ShaderMaterial {
  // inkMax: cap on the outline width in world units (0.07 x the object's radius; per instance it is also x scale)
  // sway: amplitude for parts baked with a sway byte (flags, pennants), along swayAxis [x, y, z] (default z) at
  // swayFreq rad/s (default 1.7). emit: brightness of emissive parts. rim: optional soft fresnel lift in rimColor.
  constructor(o = {}) {
    const ax = o.swayAxis || [0, 0, 1];
    super({
      vertexShader: TOON_VS, fragmentShader: TOON_FS,
      defines: o.flat ? { FLAT: 1 } : {},
      side: o.side ?? THREE.FrontSide,
      uniforms: {
        uKeyDir: SHARED.uKeyDir, uSunPos: SHARED.uSunPos, uSunCol: SHARED.uSunCol, uTime: SHARED.uTime,
        uPxWorld: SHARED.uPxWorld, uInkPx: SHARED.uInkPx,
        uInkMax: { value: o.inkMax ?? 3 }, uSwayAmp: { value: o.sway ?? 0 }, uEmit: { value: o.emit ?? 1.25 },
        uSwayAxis: { value: new THREE.Vector3(ax[0], ax[1], ax[2]) }, uSwayFreq: { value: o.swayFreq ?? 1.7 },
        uInkColor: { value: new THREE.Color(INK) }, uRim: { value: o.rim ?? 0 }, uRimCol: { value: new THREE.Color(o.rimColor || '#bfe6ff') },
      },
    });
    this.isToonLit = true;
  }
}
