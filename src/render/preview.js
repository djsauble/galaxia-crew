// The 3D ship preview of the tech bay, the shipyard and the pledge (50 §10, 70 4.5): its own small scene with a stage
// and one ShipView in preview mode, drawn into a scissored rectangle of the main canvas after the world.
//
// Exports
//   ShipPreview(renderer, cache)   cache: the scene's ShipCache, so the crew's ship shares its baked geometry.
//     render(rect, opts)           rect = { x, y, w, h } in CSS px of the canvas (top-left origin). opts is the dialog
//                                  node's preview object: { hull, tech, livery, highlight, ghost, wipeTo, accent, t, emblem }.
//                                  hull = player hull id; tech = { gun, heavy, defense, drive }, each null | { id, mk };
//                                  highlight = 'gun'|'heavy'|'defense'|'drive'|null (the camera leans toward that
//                                  line and closes in a little, never cropping the hull); ghost = { line, id, mk } | null;
//                                  wipeTo = a second livery (the oath's half-and-half); accent = hex for the stage ring;
//                                  t = seconds (pass it for repeatable frames, else the preview keeps its own clock);
//                                  emblem = force the emblem on or off (default: livery === the allegiance set below).
//     nudge(dx)                    Hand spin in radians (the tech bay's right stick); auto-rotation resumes 2 s later.
//     setAllegiance(ally)          The crew's ally: a ship in that livery wears the emblem.
//     event(ev)                    Optional: scene.event may forward `install` (the line's install pop).
//                                  A purchase seen between two render() calls pops on its own (no ghost shown).
//     dispose()
//   Per frame: scene.renderPreview(rect, opts) calls render() once, after the world, whenever a screen wants a preview.
//   It saves and restores the renderer's viewport, scissor, clear colour and autoClear, and the shared light and ink
//   uniforms it overrides for its pass (uKeyDir, uSunAmt, uInkPx, uPxWorld, and uTime when opts.t is given).
//   Draw calls: 2 for the ship, 2 for the stage (backdrop, turntable), 2 more while wiping. three's renderer.info resets on
//   every render(), so read the world's draw-call stats before this pass (preview.calls holds this pass's count).
import * as THREE from '../../vendor/three.module.min.js';
import { SHARED } from './shipkit.js';
import { LIVERY } from './shipdata.js';
import { ANCHORS } from '../sim/anchors.js';
import { ShipView, makeParams } from './shipview.js';

const TAN15 = Math.tan((15 * Math.PI) / 180);
const KEY = new THREE.Vector3(-0.45, 0.8, 0.5).normalize();
const LINES = ['gun', 'heavy', 'defense', 'drive'];
const S2L = 'vec3 s2l(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(0.04045, c)); }\n';
const wrap = (a) => { a %= Math.PI * 2; return a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a; };
const _key = new THREE.Vector3(), _clear = new THREE.Color(), _size = new THREE.Vector2(), _vp = new THREE.Vector4(), _sc = new THREE.Vector4();
const _look = new THREE.Vector3(), _pos = new THREE.Vector3(), STAGE_CLEAR = new THREE.Color('#0a0e24');

// Backdrop: a full-viewport quad with a vertical gradient, drawn first.
function makeBackdrop() {
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTop: { value: new THREE.Color('#1b2452') }, uBot: { value: new THREE.Color('#0a0e24') } },
    vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = vec4(position.xy, 0.9999, 1.0); }',
    fragmentShader: `uniform vec3 uTop, uBot; varying float vY;
      void main(){ gl_FragColor = vec4(mix(uBot, uTop, smoothstep(0.0, 1.0, vY)), 1.0);
      #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false,
  });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false; m.renderOrder = -10;
  return m;
}

// Turntable: unit disc, two inner rings, the accent rim with notches (so the turn shows), and a blob shadow. One mesh;
// each vertex carries its colour slot (0 disc, 1 ring, 2 accent, 3 shadow) and an alpha, coloured by uniforms.
function makeTurntable() {
  const P = [], K = [], I = [];
  const n = 72, v = (x, y, z, k, a) => { P.push(x, y, z); K.push(k, a); return P.length / 3 - 1; };
  const annulus = (r0, r1, y, k, a0 = 1, a1 = 1, from = 0, to = Math.PI * 2, seg = n) => {
    const b = P.length / 3;
    for (let i = 0; i <= seg; i++) {
      const t = from + ((to - from) * i) / seg, c = Math.cos(t), s = Math.sin(t);
      v(c * r0, y, s * r0, k, a0); v(c * r1, y, s * r1, k, a1);
    }
    for (let i = 0; i < seg; i++) { const a = b + i * 2; I.push(a, a + 1, a + 3, a, a + 3, a + 2); }
  };
  annulus(0, 1.35, 0, 0);                                                         // the disc
  annulus(0.66, 0.69, 0.004, 1); annulus(1.02, 1.05, 0.004, 1);                    // two rings
  annulus(1.27, 1.35, 0.006, 2);                                                  // accent rim
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; annulus(1.13, 1.22, 0.006, 2, 1, 1, a - 0.05, a + 0.05, 2); }
  annulus(0, 0.9, 0.008, 3, 0.45, 0);                                             // blob shadow, 0.45 at the centre
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('aK', new THREE.Float32BufferAttribute(K, 2));
  geo.setIndex(I);
  // r170's ShaderMaterial flips CCW faces from below; the disc faces up (+y) so draw both sides to be safe.
  const mat = new THREE.ShaderMaterial({
    uniforms: { uDisc: { value: new THREE.Color('#131a3c') }, uRing: { value: new THREE.Color('#2a3570') },
      uAccent: { value: new THREE.Color('#ffd34d') }, uShadow: { value: new THREE.Color('#04050d') } },
    vertexShader: 'attribute vec2 aK; varying vec2 vK; void main(){ vK = aK; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uDisc, uRing, uAccent, uShadow; varying vec2 vK;
      void main(){ float k = floor(vK.x + 0.5);
        vec3 c = k < 0.5 ? uDisc : k < 1.5 ? uRing : k < 2.5 ? uAccent : uShadow;
        gl_FragColor = vec4(c, k > 2.5 ? vK.y : 1.0);
        #include <colorspace_fragment>
      }`,
    transparent: true, side: THREE.DoubleSide,
  });
  return new THREE.Mesh(geo, mat);
}

// Hull-local centroid of a line's anchors, in design units (the highlight camera looks at it).
function lineCentroid(A, line, heavyId, out) {
  const pts = line === 'gun' ? A.guns : line === 'heavy' ? [heavyId === 'kegs' ? A.stern : A.heavy]
    : line === 'defense' ? [A.defense, ...(A.flank || [])] : [...(A.drive || []), A.prow];
  let n = 0; out.set(0, 0, 0);
  for (const p of pts || []) if (p) { out.x += p[0]; out.y += p[1]; out.z += p[2]; n++; }
  return n ? out.multiplyScalar(1 / n) : out;
}

export class ShipPreview {
  constructor(renderer, cache) {
    this.renderer = renderer; this.cache = cache;
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(30, 1, 1, 6000);
    this.backdrop = makeBackdrop(); this.table = makeTurntable();
    this.scene.add(this.backdrop, this.table);
    this.view = null; this.wipe = null; this.sig = ''; this.wipeSig = '';
    this.prev = { gun: '', heavy: '', defense: '', drive: '' }; this.prevHull = '';
    this.params = makeParams(); this.params.preview = true; this.params.lod = 'close'; this.params.isPlayer = true;
    this.autoYaw = 0; this.manual = 0; this.nudgeT = 99; this.clock = 0; this.lastNow = 0; this.lastT = null;
    this.focusK = 0; this.focusC = new THREE.Vector3(); this.focusS = new THREE.Vector3(); this.focusSig = ''; this.allegiance = null; this.started = false;
  }
  setAllegiance(ally) { this.allegiance = ally || null; }
  nudge(dx) { this.manual += dx; this.nudgeT = 0; }
  // Sim events the scene forwards while a preview is up: `install` plays that line's pop (render() also spots purchases).
  event(ev) { if (ev && ev.type === 'install' && this.view) this.view.popLine(ev.line); }

  // (Re)build the ShipView(s) when the hull, livery, emblem or fitted tech (with the ghost in place) changes.
  _sync(opts) {
    const p = this.params, tech = opts.tech || {}, ghost = opts.ghost && opts.ghost.line ? opts.ghost : null;
    const A = ANCHORS[opts.hull];
    p.modelId = opts.hull; p.livery = opts.livery || 'adv'; p.radius = A ? A.R0 : 30;
    for (const l of LINES) {
      const x = ghost && ghost.line === l ? ghost : tech[l];
      const id = x && x.id ? x.id : l === 'gun' ? 'plasma' : '', mk = x && x.id ? x.mk || 1 : l === 'gun' ? 1 : 0;
      p[l] = id; p[l + 'Mk'] = mk;
    }
    const emblem = opts.emblem ?? (!!this.allegiance && p.livery === this.allegiance && p.livery !== 'adv');
    const sig = `${p.modelId}|${p.livery}|${emblem ? 1 : 0}|${p.gun}${p.gunMk}|${p.heavy}${p.heavyMk}|${p.defense}${p.defenseMk}|${p.drive}${p.driveMk}`;
    const hullChanged = opts.hull !== this.prevHull;
    if (sig !== this.sig) {
      if (this.view) this.view.dispose();
      this.view = new ShipView(this.cache, null, { params: p, preview: true, lod: 'close', emblem, crown: false, bakeNow: true });
      this.scene.add(this.view.root);
      this.sig = sig;
      this.prevHull = opts.hull;
      const d = A ? A.dome : [30, 12, 30];
      this.rho = Math.max(d[0], d[2]); this.domeY = d[1];
    }
    // a purchase: the fitted tech differs from the last call on a line and no ghost is shown (50 10). Checked on every
    // call, because buying the item the ghost showed leaves the model (and sig) unchanged.
    if (!ghost) for (const l of LINES) {
      const now = tech[l] ? tech[l].id + (tech[l].mk || 1) : '';
      if (now && now !== this.prev[l] && !hullChanged) this.view.popLine(l);
      this.prev[l] = now;
    }
    // the oath's wipe: a second pair in the new livery, with its emblem
    const wipeSig = opts.wipeTo ? sig + '>' + opts.wipeTo : '';
    if (wipeSig !== this.wipeSig) {
      if (this.wipe) { this.wipe.dispose(); this.wipe = null; }
      if (opts.wipeTo) {
        const q = { ...p, livery: opts.wipeTo };
        this.wipe = new ShipView(this.cache, null, { params: q, preview: true, lod: 'close', emblem: opts.wipeTo !== 'adv', crown: false, bakeNow: true });
        this.wipe.q = q;
        this.scene.add(this.wipe.root);
      }
      this.wipeSig = wipeSig;
    }
    this.view.setFocus(opts.highlight || (ghost ? ghost.line : null));
    if (this.wipe) this.wipe.setFocus(opts.highlight || null);
    return ghost;
  }

  render(rect, opts) {
    if (!opts || !opts.hull || !rect || rect.w < 2 || rect.h < 2) return;
    const r = this.renderer;
    // clocks: the caller's t when given (repeatable frames), else our own
    const now = performance.now() / 1000;
    let dt;
    if (opts.t != null) { dt = this.lastT == null ? 0 : Math.min(0.1, Math.max(0, opts.t - this.lastT)); this.clock = opts.t; this.lastT = opts.t; }
    else { dt = this.started ? Math.min(0.1, now - this.lastNow) : 0; this.clock += dt; }
    if (!this.started && opts.t != null) this.autoYaw = 0.5 * opts.t;
    this.started = true; this.lastNow = now;
    const t = this.clock;
    const ghost = this._sync(opts);
    const A = ANCHORS[opts.hull] || { guns: [], R0: 30 };
    const v = this.view, p = this.params;

    // turntable yaw: 0.5 rad/s, hand spin pauses it for 2 s; a highlight narrows it to a sway facing the line
    this.nudgeT += dt;
    if (this.nudgeT > 2) this.autoYaw += 0.5 * dt;
    const line = opts.highlight || (ghost && ghost.line) || null;
    this.focusK = Math.max(0, Math.min(1, this.focusK + (line ? dt : -dt) / 0.4));
    if (dt === 0 && line && opts.t != null) this.focusK = 1;   // a frozen frame shows the settled pose
    let yaw = this.autoYaw + this.manual;
    if (line || this.focusK > 0) {
      const fsig = line ? this.sig + line : this.focusSig;
      if (fsig !== this.focusSig) { if (!this.focusK) this.focusS.copy(lineCentroid(A, line, p.heavy, this.focusC)); else lineCentroid(A, line, p.heavy, this.focusC); this.focusSig = fsig; }
      if (dt === 0) this.focusS.copy(this.focusC); else this.focusS.lerp(this.focusC, 1 - Math.exp(-dt / 0.12));   // line to line: glide
      const c = this.focusS;
      const target = -Math.atan2(c.x, c.z) + 0.5 * Math.sin(0.8 * t);
      yaw += wrap(target - yaw) * this.focusK * this.focusK * (3 - 2 * this.focusK);
    }
    p.a = -yaw; p.aim = -yaw; p.x = 0; p.y = 0; p.thrust = 0; p.hp = p.maxHp = 1;
    v.updateFrom(p, dt, dt, t);
    if (this.wipe) { const q = Object.assign(this.wipe.q, p); q.livery = opts.wipeTo; this.wipe.updateFrom(q, dt, dt, t); }
    const U = v.mats.body.uniforms;
    if (U.uDither) U.uDither.value = ghost ? 0.75 + 0.25 * Math.sin(4 * t) : 0;

    // stage
    const rho = this.rho, dy = this.domeY;
    this.table.scale.setScalar(rho);
    this.table.position.y = -0.55 * dy;
    this.table.rotation.y = yaw;
    const TU = this.table.material.uniforms;
    TU.uAccent.value.set(opts.accent || (LIVERY[p.livery] && LIVERY[p.livery].paint) || '#ffd34d');

    // camera: fov 30, pitched 30 degrees down; the hull fills 70% of the height and never touches the sides
    const aspect = rect.w / rect.h, cam = this.cam;
    cam.aspect = aspect; cam.updateProjectionMatrix();
    const hv = 0.5 * rho + 0.87 * dy;   // the hull's half-height on screen (its half-width is rho)
    let d = Math.max(hv / (0.7 * TAN15), rho / (0.92 * TAN15 * aspect));
    _look.set(0, 0.1 * dy, 0);
    if (this.focusK > 0) {
      // A highlight leans toward the line's centroid and closes in, but never crops the hull (the art lead's finding 11:
      // 50 §10's "look at the centroid from 0.6 d" pushed most of the ship out of the tech bay's window). The zoom stops
      // at 0.85 d or where the hull's half-width still fits, and the look point slides only as far toward the centroid
      // as keeps the whole hull inside 94% of the window. Camera right is +x, camera up is (0, 0.866, -0.5).
      const c = this.focusS, cy = Math.cos(yaw), sy = Math.sin(yaw), k = this.focusK * this.focusK * (3 - 2 * this.focusK);
      _pos.set(c.x * cy + c.z * sy, c.y, -c.x * sy + c.z * cy);   // the centroid turned with the ship
      const d1 = Math.max(0.85 * d, rho / (0.94 * TAN15 * aspect));
      const halfH = 0.94 * d1 * TAN15, halfW = halfH * aspect;
      const ux0 = _look.x, uy0 = 0.866 * _look.y - 0.5 * _look.z;                  // the base look point, in view axes
      const ux1 = _pos.x - ux0, uy1 = 0.866 * _pos.y - 0.5 * _pos.z - uy0;          // the pan toward the centroid
      let f = 1;
      if (Math.abs(ux1) > 1e-6) f = Math.min(f, Math.max(0, halfW - rho - Math.abs(ux0)) / Math.abs(ux1));
      if (Math.abs(uy1) > 1e-6) f = Math.min(f, Math.max(0, halfH - hv - Math.abs(uy0)) / Math.abs(uy1));
      _look.lerp(_pos, k * f);
      d += (d1 - d) * k;
    }
    cam.position.set(_look.x, _look.y + d * 0.5, _look.z + d * 0.8660254);
    cam.lookAt(_look);
    cam.updateMatrixWorld();

    // renderer state: save, draw into the rectangle, restore
    r.getSize(_size);
    const pr = r.getPixelRatio();
    const gy = _size.y - rect.y - rect.h;
    r.getViewport(_vp); r.getScissor(_sc);
    const scissorOn = r.getScissorTest(), autoClear = r.autoClear;
    r.getClearColor(_clear); const clearA = r.getClearAlpha();
    const S = SHARED;
    _key.copy(S.uKeyDir.value);
    const sunAmt = S.uSunAmt.value, inkPx = S.uInkPx.value, pxWorld = S.uPxWorld.value, time = S.uTime.value;
    S.uKeyDir.value.copy(KEY); S.uSunAmt.value = 0; S.uInkPx.value = 2.0; S.uPxWorld.value = (2 * TAN15) / rect.h;
    if (opts.t != null) S.uTime.value = t;
    if (this.wipe) {
      const xb = (rect.x + rect.w * (0.5 + 0.35 * Math.sin(0.8 * t))) * pr;
      U.uWipe.value.set(xb, -1);                                 // today's paint on the left
      this.wipe.mats.body.uniforms.uWipe.value.set(xb, 1);      // the new livery on the right
    } else U.uWipe.value.set(0, 0);
    r.autoClear = false;
    r.setScissorTest(true);
    r.setViewport(rect.x, gy, rect.w, rect.h); r.setScissor(rect.x, gy, rect.w, rect.h);
    r.setClearColor(STAGE_CLEAR, 1);
    r.clear(true, true, false);
    r.render(this.scene, cam);
    this.calls = r.info.render.calls;
    S.uKeyDir.value.copy(_key); S.uSunAmt.value = sunAmt; S.uInkPx.value = inkPx; S.uPxWorld.value = pxWorld; S.uTime.value = time;
    r.setClearColor(_clear, clearA);
    r.setViewport(_vp); r.setScissor(_sc); r.setScissorTest(scissorOn); r.autoClear = autoClear;
  }

  dispose() {
    if (this.view) this.view.dispose();
    if (this.wipe) this.wipe.dispose();
    this.view = this.wipe = null; this.sig = this.wipeSig = '';
    for (const m of [this.backdrop, this.table]) { m.geometry.dispose(); m.material.dispose(); }
  }
}
