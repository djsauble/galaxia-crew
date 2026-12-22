// Ship kit (50 §3, appendix A): the baker, primitives, ink shell, detail helpers and the two ship shaders.
// A ship bakes into TWO meshes: "body" (opaque, vertex-coloured, toon-lit, ink outline in the same buffer) and "glow"
// (additive flames, halos, status overlays). Moving parts animate in the vertex shader through uNode[20], so any ship
// is two draw calls whatever is bolted to it.
//
// Exports
//   Bake                     new Bake(lod = 'close', palette = null). Primitives (box ell cyl torus lathe loft plate fin helix),
//                            glow shapes (flame halo shell3), frames (push pop mirror node), detail helpers that read the
//                            palette (engine cap plinth strip windows rivets stitch emblem), finish() -> { body, glow, tris, verts, glowTris }.
//                            Bakes are not a hot path: call them from a queue or behind a menu, never per frame.
//   BAKE                     { solid }: true while a bake for 3D mode runs (ShipCache.bakeNow sets it). Lofts then get their end
//                            caps facing outward. They have always been wound inward, which the camera overhead never sees and
//                            the classic picture is drawn with, so classic bakes keep them; from behind, a hull was a hole.
//   makeShipMaterials(R, seed, eye = false)  -> { body, glow, nodes: Matrix4[20], fx: Float32Array(14), zones }. One pair per
//                            ship view; the two materials share nodes and fx. R = the ship's radius in world units; seed = soot
//                            pattern. eye: the program of 3D mode, where every part shows its own damage: zones = { at:
//                            Vector4[ZONE_MAX] (centre in the hull's design units, 1 / radius), hurt: Float32Array (0 sound,
//                            1 knocked out), n: { value } }; null without eye.
//   setTint(mats, hex, amount)  flat recolour (decoy, blueprint, silhouette). hex goes through THREE.Color (linear).
//   disposeShipMaterials(mats), disposeBaked(baked)   free GPU resources the caller created.
//   SHARED                   uniforms every ship material reads by reference: uTime uPxWorld uInkPx uBufH uKeyDir uSunPos
//                            uSunCol are light.js's own objects (60 3.1); uSunAmt (0 on the preview stage) and uRimDir are
//                            the kit's.
//   adoptShared(src)         swap in another uniform set before the first makeShipMaterials (a no-op for light.SHARED).
//   setKitView(camera, renderer, pxPerUnit, inkPx)   light.setView's formula with an optional ink override. No allocation.
//   NODE, FX, NODE_MAX, FX_MAX, INK, tint(hex, k), mix(a, b, t), hexToBytes, hashSeed(str), chamferBox, GLSL_S2L
// Per frame (caller): light.tick(fxDt) and light.setView(...) once for the view (or setKitView); ShipView writes each ship's
// nodes, fx and body uniforms. Colour rules (60 3.2): baked colours are sRGB bytes decoded in the shader with s2l(); every other colour
// is a THREE.Color (linear); both fragment shaders end with <colorspace_fragment>, so hex values look as written.
import * as THREE from '../../vendor/three.module.min.js';
import * as LIGHT from './light.js';

export const INK = '#141228';
export const NODE_MAX = 20, FX_MAX = 14, ZONE_MAX = 12;
export const BAKE = { solid: false };
export const NODE = { root: 0, gun0: 1, heavy: 7, heavyAnim: 8, defense: 9, defenseAnim: 10, drive: 11, driveS: 12, driveP: 13, prow: 14, hullA: 15, hullB: 16, hullC: 17, hullD: 18, spin: 19 };
export const FX = { on: 0, lights: 1, canopy: 2, engine: 3, gun: 4, heavy: 5, defense: 6, drive: 7, wedge: 8, burn: 9, bubbled: 10, stun: 11, jam: 12, pulse: 13 };
const WARM = '#ffe9a8', SOCKET = '#ffcf3a';

const V3 = THREE.Vector3;
export const hexToBytes = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const toHex = (a) => '#' + a.map((v) => v.toString(16).padStart(2, '0')).join('');
// k <= 1 darkens (multiply), k > 1 lightens (mix toward white by k - 1). Works on sRGB bytes.
export function tint(hex, k) {
  return toHex(hexToBytes(hex).map((v) => Math.max(0, Math.min(255, Math.round(k <= 1 ? v * k : v + (255 - v) * (k - 1))))));
}
export function mix(a, b, t) {
  const B = hexToBytes(b);
  return toHex(hexToBytes(a).map((v, i) => Math.round(v + (B[i] - v) * t)));
}
// Repeatable soot seed for the preview and gallery (the game uses fract(ship.id * 0.6180339) * 50).
export function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return ((h >>> 0) % 50000) / 1000;
}

// ---------------------------------------------------------------- unit geometry (cached: bakes reuse the same sources)
const GEO = new Map();
function cached(key, make) {
  let g = GEO.get(key);
  if (!g) { if (GEO.size > 800) { for (const v of GEO.values()) v.dispose(); GEO.clear(); } g = make(); GEO.set(key, g); }
  return g;
}
// Convex faces (arrays of Vector3) around the origin -> flat-shaded geometry. Winding is fixed automatically.
function facesToGeo(faces) {
  const pos = [];
  const n = new V3(), c = new V3(), e1 = new V3(), e2 = new V3();
  for (const f of faces) {
    n.crossVectors(e1.subVectors(f[1], f[0]), e2.subVectors(f[2], f[0]));
    c.set(0, 0, 0); for (const v of f) c.add(v);
    const ff = n.dot(c) < 0 ? [...f].reverse() : f;
    for (let i = 1; i < ff.length - 1; i++) pos.push(ff[0].x, ff[0].y, ff[0].z, ff[i].x, ff[i].y, ff[i].z, ff[i + 1].x, ff[i + 1].y, ff[i + 1].z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return g;
}
// Box with every edge and corner chamfered by b: 6 faces + 12 edge strips + 8 corner triangles = 44 triangles.
export function chamferBox(lx, ly, lz, b) {
  const hx = lx / 2, hy = ly / 2, hz = lz / 2;
  b = Math.min(b, hx * 0.95, hy * 0.95, hz * 0.95);
  const S = [-1, 1];
  const Vx = (sx, sy, sz) => new V3(sx * hx, sy * (hy - b), sz * (hz - b));
  const Vy = (sx, sy, sz) => new V3(sx * (hx - b), sy * hy, sz * (hz - b));
  const Vz = (sx, sy, sz) => new V3(sx * (hx - b), sy * (hy - b), sz * hz);
  const F = [];
  for (const s of S) {
    F.push([Vx(s, -1, -1), Vx(s, 1, -1), Vx(s, 1, 1), Vx(s, -1, 1)]);
    F.push([Vy(-1, s, -1), Vy(1, s, -1), Vy(1, s, 1), Vy(-1, s, 1)]);
    F.push([Vz(-1, -1, s), Vz(1, -1, s), Vz(1, 1, s), Vz(-1, 1, s)]);
  }
  for (const p of S) for (const q of S) {
    F.push([Vy(-1, p, q), Vy(1, p, q), Vz(1, p, q), Vz(-1, p, q)]); // edges parallel to X
    F.push([Vx(p, -1, q), Vx(p, 1, q), Vz(p, 1, q), Vz(p, -1, q)]); // parallel to Y
    F.push([Vx(p, q, -1), Vx(p, q, 1), Vy(p, q, 1), Vy(p, q, -1)]); // parallel to Z
  }
  for (const sx of S) for (const sy of S) for (const sz of S) F.push([Vx(sx, sy, sz), Vy(sx, sy, sz), Vz(sx, sy, sz)]);
  return facesToGeo(F);
}
// Loft: superellipse cross-sections along X. Each section is [x, yCentre, halfWidth(z), halfHeight(y), zCentre = 0].
// n is the superellipse exponent: 2 = ellipse, 4.5 = rounded box.
function loftGeo(sections, seg, n) {
  const pos = [], idx = [];
  const R = sections.length, e = 2 / n;
  for (const s of sections) {
    for (let k = 0; k < seg; k++) {
      const th = (k / seg) * Math.PI * 2, c = Math.cos(th), si = Math.sin(th);
      pos.push(s[0], s[1] + s[3] * Math.sign(si) * Math.abs(si) ** e, (s[4] || 0) + s[2] * Math.sign(c) * Math.abs(c) ** e);
    }
  }
  for (let r = 0; r < R - 1; r++) for (let k = 0; k < seg; k++) {
    const a = r * seg + k, b = r * seg + (k + 1) % seg, c = (r + 1) * seg + k, d = (r + 1) * seg + (k + 1) % seg;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals(); // smooth skin
  // flat end caps with their own vertices (skipped where the section closes to a point)
  const gp = [...pos], gn = [...g.attributes.normal.array], gi = [...idx];
  for (const [r, dir] of [[0, -1], [R - 1, 1]]) {
    const s = sections[r];
    if (s[2] < 0.05 && s[3] < 0.05) continue;
    const base = gp.length / 3;
    gp.push(s[0], s[1], s[4] || 0); gn.push(dir, 0, 0);
    for (let k = 0; k < seg; k++) { gp.push(pos[(r * seg + k) * 3], pos[(r * seg + k) * 3 + 1], pos[(r * seg + k) * 3 + 2]); gn.push(dir, 0, 0); }
    for (let k = 0; k < seg; k++) { const a = base + 1 + k, b = base + 1 + (k + 1) % seg; if ((dir > 0) !== BAKE.solid) gi.push(base, a, b); else gi.push(base, b, a); }
  }
  g.dispose();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(new Float32Array(gp), 3));
  out.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(gn), 3));
  out.setIndex(gi);
  return out;
}
// Catmull-Rom resample of loft sections: k sub-sections between each authored pair.
function smoothSections(S, k) {
  const out = [];
  const cr = (a, b, c, d, t) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  for (let i = 0; i < S.length - 1; i++) {
    const A = S[Math.max(0, i - 1)], B = S[i], C = S[i + 1], D = S[Math.min(S.length - 1, i + 2)];
    for (let j = 0; j < k; j++) { const t = j / k; out.push([0, 1, 2, 3, 4].map((q) => { const v = cr(A[q] || 0, B[q] || 0, C[q] || 0, D[q] || 0, t); return q === 2 || q === 3 ? Math.max(0, v) : v; })); }
  }
  out.push(S[S.length - 1]);
  return out;
}

const AX = { x: new THREE.Matrix4().makeRotationZ(-Math.PI / 2), y: new THREE.Matrix4(), z: new THREE.Matrix4().makeRotationX(Math.PI / 2) };
const TAX = { x: new THREE.Matrix4().makeRotationY(Math.PI / 2), y: new THREE.Matrix4().makeRotationX(Math.PI / 2), z: new THREE.Matrix4() };
const FLIPZ = new THREE.Matrix4().makeScale(1, 1, -1);
// bake scratch (bakes run one at a time on the main thread)
const _m = new THREE.Matrix4(), _l = new THREE.Matrix4(), _r = new THREE.Matrix4(), _nm = new THREE.Matrix3();
const _v = new V3(), _n = new V3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new V3(), _p = new V3();

// ---------------------------------------------------------------- the baker
export class Bake {
  constructor(lod = 'close', palette = null) {
    this.lod = lod; this.hi = lod === 'close'; this.p = palette;
    this.P = []; this.N = []; this.C = []; this.D = []; this.K = []; this.I = []; // body: position, normal, colour, data, ink, index
    this.gP = []; this.gS = []; this.gC = []; this.gD = []; this.gI = []; // glow: position, stretch, colour, data, index
    this.M = new THREE.Matrix4(); this.stack = []; this.nodeId = 0; this.tris = 0;
  }
  palette(p) { this.p = p; return this; }
  // transform stack (translate, rotate XYZ, uniform scale)
  push(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) {
    this.stack.push(this.M.clone());
    this.M.multiply(_l.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(s, s, s)));
    return this;
  }
  pop() { this.M.copy(this.stack.pop()); return this; }
  node(i) { this.nodeId = i; return this; }
  // run fn twice: as written (starboard, side +1) and mirrored across the centreline (port, side -1)
  mirror(fn) { fn(1); this.stack.push(this.M.clone()); this.M.multiply(FLIPZ); fn(-1); this.pop(); return this; }

  // Append one part. geo: any BufferGeometry with position + normal; local: its placement in the current frame.
  // o: { ink: 0|1|2, emit: 0..1, ch: fx channel, gloss: 0..1, sway: 0..1, ao: 0..1, colorFn(x, y, z) }
  part(geo, local, color, o = {}) {
    const m = _m.multiplyMatrices(this.M, local);
    _nm.getNormalMatrix(m);
    const flip = m.determinant() < 0; // mirrored: reverse the winding
    const pos = geo.attributes.position, nor = geo.attributes.normal, idx = geo.index;
    const base = this.P.length / 3;
    const rgb = hexToBytes(color);
    const tp = new Float32Array(pos.count * 3);
    let y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < pos.count; i++) { _v.fromBufferAttribute(pos, i).applyMatrix4(m); tp[i * 3] = _v.x; tp[i * 3 + 1] = _v.y; tp[i * 3 + 2] = _v.z; if (_v.y < y0) y0 = _v.y; if (_v.y > y1) y1 = _v.y; }
    const ao = o.ao ?? 0.2, emit = Math.round((o.emit || 0) * 255), ch = o.ch || 0, gloss = Math.round((o.gloss || 0) * 255), sway = Math.round((o.sway || 0) * 255);
    for (let i = 0; i < pos.count; i++) {
      _n.fromBufferAttribute(nor, i).applyMatrix3(_nm).normalize();
      this.P.push(tp[i * 3], tp[i * 3 + 1], tp[i * 3 + 2]); this.N.push(_n.x, _n.y, _n.z);
      let c = rgb;
      if (o.colorFn) { const h = o.colorFn(pos.getX(i), pos.getY(i), pos.getZ(i)); if (h) c = hexToBytes(h); }
      // baked "grounding" gradient: the bottom of every part is darker than its top
      const k = o.emit ? 1 : 1 - ao * (1 - (y1 > y0 ? (tp[i * 3 + 1] - y0) / (y1 - y0) : 1));
      this.C.push(Math.round(c[0] * k), Math.round(c[1] * k), Math.round(c[2] * k), emit);
      this.D.push(this.nodeId, ch, gloss, sway);
      this.K.push(0);
    }
    const count = idx ? idx.count : pos.count;
    const at = idx ? (k) => idx.getX(k) : (k) => k;
    for (let k = 0; k < count; k += 3) { const a = at(k), b = at(k + 1), c = at(k + 2); if (flip) this.I.push(base + a, base + c, base + b); else this.I.push(base + a, base + b, base + c); }
    this.tris += count / 3;
    const ink = o.ink ?? 2;
    if (ink === 2 || (ink === 1 && this.hi)) this.shell(tp, at, count, flip, o.sway || 0);
    return this;
  }
  // Ink shell: weld the part's vertices by position, give each an angle-weighted smooth normal with a miter length,
  // and emit the triangles with REVERSED winding. The vertex shader pushes them out along that normal.
  shell(tp, at, count, flip, sway) {
    const map = new Map(), sp = [], sn = [], md = [], tris = [];
    const vid = (i) => {
      const k = Math.round(tp[i * 3] * 40) + ',' + Math.round(tp[i * 3 + 1] * 40) + ',' + Math.round(tp[i * 3 + 2] * 40);
      let j = map.get(k);
      if (j === undefined) { j = sp.length / 3; map.set(k, j); sp.push(tp[i * 3], tp[i * 3 + 1], tp[i * 3 + 2]); sn.push(0, 0, 0); md.push(1); }
      return j;
    };
    const a = new V3(), b = new V3(), c = new V3(), e1 = new V3(), e2 = new V3(), fn = new V3();
    const ang = (p, q, r) => e1.subVectors(q, p).angleTo(e2.subVectors(r, p));
    for (let k = 0; k < count; k += 3) {
      const ia = at(k), ib = at(k + 1), ic = at(k + 2);
      a.fromArray(tp, ia * 3); b.fromArray(tp, ib * 3); c.fromArray(tp, ic * 3);
      fn.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a)); if (flip) fn.negate();
      const area = fn.length(); if (area < 1e-7) continue; fn.divideScalar(area);
      const ja = vid(ia), jb = vid(ib), jc = vid(ic); if (ja === jb || jb === jc || ja === jc) continue;
      const w0 = ang(a, b, c), w1 = ang(b, c, a), w2 = ang(c, a, b);
      sn[ja * 3] += fn.x * w0; sn[ja * 3 + 1] += fn.y * w0; sn[ja * 3 + 2] += fn.z * w0;
      sn[jb * 3] += fn.x * w1; sn[jb * 3 + 1] += fn.y * w1; sn[jb * 3 + 2] += fn.z * w1;
      sn[jc * 3] += fn.x * w2; sn[jc * 3 + 1] += fn.y * w2; sn[jc * 3 + 2] += fn.z * w2;
      tris.push(ja, jb, jc, fn.x, fn.y, fn.z);
    }
    for (let j = 0; j < sp.length / 3; j++) { const l = Math.hypot(sn[j * 3], sn[j * 3 + 1], sn[j * 3 + 2]) || 1; sn[j * 3] /= l; sn[j * 3 + 1] /= l; sn[j * 3 + 2] /= l; }
    // miter: lengthen the normal so every adjacent face moves out by the full line width (capped at 1 / 0.55)
    for (let t = 0; t < tris.length; t += 6) for (let q = 0; q < 3; q++) { const j = tris[t + q]; const d = sn[j * 3] * tris[t + 3] + sn[j * 3 + 1] * tris[t + 4] + sn[j * 3 + 2] * tris[t + 5]; if (d < md[j]) md[j] = d; }
    const base = this.P.length / 3;
    const ink = hexToBytes(INK), sw = Math.round(sway * 255);
    for (let j = 0; j < sp.length / 3; j++) {
      const l = 1 / Math.max(0.55, md[j]);
      this.P.push(sp[j * 3], sp[j * 3 + 1], sp[j * 3 + 2]); this.N.push(sn[j * 3] * l, sn[j * 3 + 1] * l, sn[j * 3 + 2] * l);
      this.C.push(ink[0], ink[1], ink[2], 0); this.D.push(this.nodeId, 0, 0, sw); this.K.push(255);
    }
    for (let t = 0; t < tris.length; t += 6) { if (flip) this.I.push(base + tris[t], base + tris[t + 1], base + tris[t + 2]); else this.I.push(base + tris[t], base + tris[t + 2], base + tris[t + 1]); }
    this.tris += tris.length / 6;
  }

  // ---- primitives. Common opts: rot: [rx, ry, rz] about the part centre, plus everything part() takes.
  box(x, y, z, lx, ly, lz, color, o = {}) {
    const g = o.bevel ? cached(`b${lx},${ly},${lz},${o.bevel}`, () => chamferBox(lx, ly, lz, o.bevel)) : cached(`B${lx},${ly},${lz}`, () => new THREE.BoxGeometry(lx, ly, lz));
    return this.part(g, this._t(x, y, z, o.rot), color, o);
  }
  ell(x, y, z, rx, ry, rz, color, o = {}) { // ellipsoid, semi-axes
    const w = this.hi ? 18 : 12, h = this.hi ? 12 : 8;
    const g = cached(`s${w},${h}`, () => new THREE.SphereGeometry(1, w, h));
    return this.part(g, this._t(x, y, z, o.rot).multiply(_r.makeScale(rx, ry, rz)), color, o);
  }
  cyl(axis, x, y, z, len, r0, r1, color, o = {}) { // r0 at the minus end of the axis, r1 at the plus end; o.seg for faceted cones
    const seg = o.seg || (this.hi ? 14 : 9);
    const g = cached(`c${r0},${r1},${len},${seg}`, () => new THREE.CylinderGeometry(r1, r0, len, seg, 1, false));
    return this.part(g, this._t(x, y, z, o.rot).multiply(AX[axis]), color, o);
  }
  torus(axis, x, y, z, R, tube, color, o = {}) { // ring around the given axis; o.arc for partial rings
    const rs = this.hi ? 8 : 5, ts = o.seg || (this.hi ? 28 : 16), arc = o.arc || Math.PI * 2;
    const g = cached(`t${R},${tube},${rs},${ts},${arc}`, () => new THREE.TorusGeometry(R, tube, rs, ts, arc));
    return this.part(g, this._t(x, y, z, o.rot).multiply(TAX[axis]), color, o);
  }
  lathe(axis, x, y, z, profile, color, o = {}) { // profile: [radius, distance along the axis] pairs, revolved
    const g = new THREE.LatheGeometry(profile.map((q) => new THREE.Vector2(q[0], q[1])), o.seg || (this.hi ? 24 : 14));
    this.part(g, this._t(x, y, z, o.rot).multiply(AX[axis]), color, o); g.dispose();
    return this;
  }
  loft(sections, color, o = {}) { // o.n exponent, o.smooth sub-sections, o.seg
    const S = o.smooth ? smoothSections(sections, o.smooth) : sections;
    const g = loftGeo(S, o.seg || (this.hi ? 16 : 10), o.n || 2);
    this.part(g, _r.identity(), color, o); g.dispose();
    return this;
  }
  helix(x, y, z, R, tube, turns, len, color, o = {}) { // coil spring along +X starting at x
    class H extends THREE.Curve { getPoint(t, out = new V3()) { const a = t * turns * Math.PI * 2; return out.set(t * len, Math.cos(a) * R, Math.sin(a) * R); } }
    const g = new THREE.TubeGeometry(new H(), Math.round(turns * (this.hi ? 12 : 8)), tube, this.hi ? 6 : 4, false);
    this.part(g, this._t(x, y, z, o.rot), color, o); g.dispose();
    return this;
  }
  plate(pts, yTop, h, color, o = {}) { // horizontal slab: [x, z] outline, top face at yTop, thickness h, chamfered edges
    const sh = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
    if (o.holes) for (const hp of o.holes) sh.holes.push(new THREE.Path(hp.map((p) => new THREE.Vector2(p[0], p[1]))));
    const bv = Math.min(o.bevel ?? 0.35, h * 0.45);
    const g = new THREE.ExtrudeGeometry(sh, { depth: h - bv * 2, bevelEnabled: bv > 0, bevelThickness: bv, bevelSize: bv, bevelOffset: -bv, bevelSegments: 1, steps: 1, curveSegments: 6 });
    const m = new THREE.Matrix4().makeTranslation(0, yTop - bv, 0).multiply(_r.makeRotationX(Math.PI / 2));
    this.part(g, this._t(0, 0, 0, o.rot).multiply(m), color, o); g.dispose();
    return this;
  }
  fin(pts, z, t, color, o = {}) { // vertical slab: [x, y] outline, thickness t centred on z
    const sh = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
    const bv = Math.min(o.bevel ?? 0.3, t * 0.45);
    const g = new THREE.ExtrudeGeometry(sh, { depth: t - bv * 2, bevelEnabled: bv > 0, bevelThickness: bv, bevelSize: bv, bevelOffset: -bv, bevelSegments: 1, steps: 1 });
    this.part(g, this._t(0, 0, z - t / 2 + bv, o.rot), color, o); g.dispose();
    return this;
  }
  _t(x, y, z, rot) {
    const m = new THREE.Matrix4().makeTranslation(x, y, z);
    if (rot) m.multiply(_r.makeRotationFromEuler(_e.set(rot[0], rot[1], rot[2])));
    return m;
  }

  // ---- detail helpers (50 3.9). They paint with this.p, the recipe palette.
  // Engine: nozzle, trim ring, emissive disc on the engine channel, a stretching flame (5.2 r) and a halo (2.6 r) in the
  // livery's glow colour. (x, y, z, r) must match ANCHORS[id].engines. trim = false skips the ring (small craft).
  engine(x, y, z, r, len = 6, trim = true) {
    const p = this.p;
    this.cyl('x', x + len / 2, y, z, len, r, r * 0.8, p.metal, { ink: 2 });
    if (trim) this.cyl('x', x + 0.4, y, z, 1.2, r * 1.12, r * 1.12, p.trim, { ink: 1 });
    this.cyl('x', x + 0.2, y, z, 0.6, r * 0.78, r * 0.78, p.glow, { emit: 1, ch: FX.engine, ink: 0 });
    this.flame(x, y, z, r * 0.8, r * 5.2, p.glow, FX.engine);
    return this.halo(x - r * 0.4, y, z, r * 2.6, p.glow, FX.engine, 0.7);
  }
  // Empty socket: metal ring with a hazard-yellow lid; (x, y, z) is the top centre. (close) four dark hazard wedges.
  cap(x, y, z, r) {
    const h = r > 5 ? 2 : 1.4;
    this.cyl('y', x, y - h / 2, z, h, r, r * 0.95, this.p.metal, { ink: 1 });
    this.cyl('y', x, y + 0.05, z, 0.3, r * 0.77, r * 0.77, SOCKET, { ink: 0 });
    if (this.hi) for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4, c = Math.cos(a), s = Math.sin(a), w = r * 0.2;
      this.plate([[x + c * r * 0.2 - s * w, z + s * r * 0.2 + c * w], [x + c * r * 0.2 + s * w, z + s * r * 0.2 - c * w], [x + c * r * 0.66, z + s * r * 0.66]], y + 0.28, 0.12, '#2a2433', { ink: 0, ao: 0, bevel: 0 });
    }
    return this;
  }
  plinth(x, y, z, r) { return this.cyl('y', x, y - 1.2, z, 2.4, r * 1.15, r, this.p.metal, { ink: 1 }); }
  // Painted stripe or panel line hugging a top surface (skipped at play when narrower than 0.6).
  strip(x0, z0, x1, z1, y, w, color) {
    if (!this.hi && w < 0.6) return this;
    const len = Math.hypot(x1 - x0, z1 - z0);
    return this.box((x0 + x1) / 2, y + 0.1, (z0 + z1) / 2, len, 0.2, w, color, { ink: 0, ao: 0, rot: [0, -Math.atan2(z1 - z0, x1 - x0), 0] });
  }
  // A row of lit windows: pts [[x, y, z]], each a box (lx, ly, lz). Portholes on lights (warm), bridge glass on canopy.
  windows(pts, lx, ly, lz, color = WARM, ch = FX.lights, rot) {
    for (const q of pts) this.box(q[0], q[1], q[2], lx, ly, lz, color, { emit: 1, ch, ink: 0, rot });
    return this;
  }
  // (close) 4-triangle studs, at most 60 per call.
  rivets(points, r, color) {
    if (!this.hi) return this;
    for (const q of points.slice(0, 60)) this.cyl('y', q[0], q[1] + r * 0.25, q[2], r * 0.5, r, r * 0.25, color, { seg: 4, ink: 0, ao: 0 });
    return this;
  }
  // Dashes along a polyline [[x, y, z]] lying on a surface; half density at play.
  stitch(path, dash, gap, color, w = 0.6) {
    let carry = 0, n = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const [x0, y0, z0] = path[i], [x1, y1, z1] = path[i + 1], L = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
      for (let d = carry; d + dash <= L; d += dash + gap, n++) {
        if (!this.hi && n % 2) continue;
        const t = (d + dash / 2) / L;
        this.box(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + 0.12, z0 + (z1 - z0) * t, dash, 0.3, w, color, { ink: 0, ao: 0, rot: [0, -Math.atan2(z1 - z0, x1 - x0), Math.atan2(y1 - y0, Math.hypot(x1 - x0, z1 - z0))] });
        carry = d + dash + gap - L;
      }
    }
    return this;
  }
  // Emblem decal: layers on the 100 x 100 grid of shipdata.js (+x starboard, +y toward the nose), size in design units,
  // laid flat in the current frame and turned by rotY. (x, y, z) is 0.15 above the surface (50 §6 slots): the 0.2-thick
  // layers sit on the surface and step up 0.06 each. Skipped at play below size 6, and when layers is null or empty.
  // A mirrored frame is un-mirrored, so lopsided emblems still read the right way round on the port side.
  emblem(layers, x, y, z, size, rotY = 0) {
    if (!layers || !layers.length || (!this.hi && size < 6)) return this;
    const s = size / 100, P = (g) => [g[1] * s, g[0] * s], o = { ink: 0, ao: 0, bevel: 0 };
    this.push(x, y, z, 0, rotY, 0);
    if (this.M.determinant() < 0) this.M.multiply(FLIPZ);
    layers.forEach((L, i) => {
      const top = 0.05 + i * 0.06, col = L.colour || L.color;
      if (L.kind === 'poly') this.plate(L.pts.map(P), top, 0.2, col, o);
      else if (L.kind === 'disc') { const c = P(L.at); this.cyl('y', c[0], top - 0.1, c[1], 0.2, L.r * s, L.r * s, col, { ink: 0, ao: 0, seg: this.hi ? 20 : 12 }); }
      else if (L.kind === 'ring') {
        const c = P(L.at), n = this.hi ? 24 : 14, ro = (L.r + L.w / 2) * s, ri = Math.max(0.01, (L.r - L.w / 2) * s);
        const circ = (r) => Array.from({ length: n }, (_, k) => { const a = k / n * Math.PI * 2; return [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]; });
        this.plate(circ(ro), top, 0.2, col, { ...o, holes: [circ(ri)] });
      } else if (L.kind === 'line') {
        const w = L.w * s, pts = L.pts.map(P);
        for (let k = 0; k < pts.length - 1; k++) {
          const [ax, az] = pts[k], [bx, bz] = pts[k + 1];
          this.box((ax + bx) / 2, top - 0.1, (az + bz) / 2, Math.hypot(bx - ax, bz - az), 0.2, w, col, { ink: 0, ao: 0, rot: [0, -Math.atan2(bz - az, bx - ax), 0] });
        }
        for (const q of pts) this.cyl('y', q[0], top - 0.1, q[1], 0.2, w / 2, w / 2, col, { ink: 0, ao: 0, seg: 8 });
      }
    });
    return this.pop();
  }

  // ---- glow mesh. aData = (node, channel, mode, phase). Modes: 1 billboard, 2 stretch, 3 fresnel shell.
  _g(p, s, rgb, a, ch, mode, phase = 0) { this.gP.push(p.x, p.y, p.z); this.gS.push(s.x, s.y, s.z); this.gC.push(rgb[0], rgb[1], rgb[2], a); this.gD.push(this.nodeId, ch, mode, phase); }
  // Flame: two nested cones collapsed onto the nozzle ring; the tips stretch along dir by len * channel level.
  flame(x, y, z, r, len, color, ch = FX.engine, dir = [-1, 0, 0]) {
    const d = new V3(dir[0], dir[1], dir[2]).normalize();
    const u = new V3(0, 1, 0); if (Math.abs(d.y) > 0.9) u.set(1, 0, 0);
    const e1 = new V3().crossVectors(d, u).normalize(), e2 = new V3().crossVectors(d, e1);
    const sc = new V3().setFromMatrixScale(this.M).x;
    const tipDir = d.clone().transformDirection(this.M).multiplyScalar(len * sc);
    const rgb = hexToBytes(color), n = 8, zero = new V3();
    for (const [k, col, al] of [[1, rgb, 200], [0.5, [255, 255, 255], 255]]) {
      const base = this.gP.length / 3, ph = (base * 37) % 255;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const q = new V3(x, y, z).addScaledVector(e1, Math.cos(a) * r * k).addScaledVector(e2, Math.sin(a) * r * k).applyMatrix4(this.M);
        this._g(q, zero, col, al, ch, 2, ph);
      }
      this._g(new V3(x, y, z).applyMatrix4(this.M), tipDir.clone().multiplyScalar(k * 1.05), col, 0, ch, 2, ph);
      for (let i = 0; i < n; i++) this.gI.push(base + i, base + (i + 1) % n, base + n);
    }
    return this;
  }
  // Halo: camera-facing soft disc (centre alpha -> 0 at the rim). points > 0 makes a star.
  halo(x, y, z, size, color, ch = FX.on, alpha = 0.8, points = 0) {
    const p = new V3(x, y, z).applyMatrix4(this.M), sc = new V3().setFromMatrixScale(this.M).x;
    const rgb = hexToBytes(color), n = points ? points * 2 : 10, base = this.gP.length / 3;
    this._g(p, new V3(), rgb, Math.round(alpha * 255), ch, 1);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, rr = points && i % 2 ? 0.45 : 1;
      this._g(p, new V3(Math.cos(a) * size * sc * rr, Math.sin(a) * size * sc * rr, 0), rgb, points ? Math.round(alpha * 200) : 0, ch, 1);
    }
    for (let i = 0; i < n; i++) this.gI.push(base, base + 1 + i, base + 1 + (i + 1) % n);
    return this;
  }
  // Fresnel shell: an ellipsoid that is bright at its silhouette and clear in the middle (bubbles, force fields).
  shell3(x, y, z, rx, ry, rz, color, ch, alpha = 0.6) {
    const g = cached('s16,10', () => new THREE.SphereGeometry(1, 16, 10)), pos = g.attributes.position, base = this.gP.length / 3, rgb = hexToBytes(color);
    const nm = new THREE.Matrix3().getNormalMatrix(this.M);
    for (let i = 0; i < pos.count; i++) {
      const ux = pos.getX(i), uy = pos.getY(i), uz = pos.getZ(i);
      const n = new V3(ux / rx, uy / ry, uz / rz).applyMatrix3(nm).normalize();
      this._g(new V3(x + ux * rx, y + uy * ry, z + uz * rz).applyMatrix4(this.M), n, rgb, Math.round(alpha * 255), ch, 3, (i * 53) % 255);
    }
    for (let k = 0; k < g.index.count; k++) this.gI.push(base + g.index.getX(k));
    return this;
  }

  finish() {
    const body = new THREE.BufferGeometry();
    body.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.P), 3));
    body.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.N), 3));
    body.setAttribute('aColor', new THREE.BufferAttribute(new Uint8Array(this.C), 4, true)); // sRGB bytes + emissive, normalised
    body.setAttribute('aData', new THREE.BufferAttribute(new Uint8Array(this.D), 4, false)); // node, channel, gloss, sway as raw 0..255
    body.setAttribute('aInk', new THREE.BufferAttribute(new Uint8Array(this.K), 1, true));
    body.setIndex(this.P.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.I), 1) : new THREE.BufferAttribute(new Uint16Array(this.I), 1));
    body.computeBoundingSphere(); body.boundingSphere.radius *= 1.6; // room for flames, sway and node motion
    const glow = new THREE.BufferGeometry();
    glow.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.gP), 3));
    glow.setAttribute('aStretch', new THREE.BufferAttribute(new Float32Array(this.gS), 3));
    glow.setAttribute('aColor', new THREE.BufferAttribute(new Uint8Array(this.gC), 4, true));
    glow.setAttribute('aData', new THREE.BufferAttribute(new Uint8Array(this.gD), 4, false));
    glow.setIndex(this.gP.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.gI), 1) : new THREE.BufferAttribute(new Uint16Array(this.gI), 1));
    glow.boundingSphere = body.boundingSphere.clone();
    return { body, glow, tris: this.tris, verts: this.P.length / 3, glowTris: this.gI.length / 3 };
  }
}
export function disposeBaked(baked) { if (baked) { baked.body?.dispose(); baked.glow?.dispose(); } }

// ---------------------------------------------------------------- materials
// Uniforms every ship material reads by reference. The light and view entries ARE light.js's objects (60 3.1: the kit keeps
// no copy of its own), so light.tick / light.setView / pushView reach every ship; uSunAmt and uRimDir are the kit's own.
// The fallbacks only matter if light.js ever lacks an entry. adoptShared(src) swaps in another set (call it before the
// first makeShipMaterials; a no-op for light.js's own SHARED).
const L = LIGHT.SHARED || {};
const own = (k, v) => (L[k] && 'value' in L[k] ? L[k] : { value: v });
export const SHARED = {
  uTime: own('uTime', 0),
  uPxWorld: own('uPxWorld', 0.001), // world units per CSS pixel at view depth 1: 2 * tan(fov / 2) / viewHeightCssPx
  uInkPx: own('uInkPx', 1.45), // outline width in CSS px: clamp(0.75 + 0.7 * pxPerUnit, 0.9, 1.9)
  uKeyDir: own('uKeyDir', new V3(-0.4, 1, 0.7).normalize()), // toward the key light (v1's light direction)
  uSunPos: own('uSunPos', new V3(0, 0, 0)), // the sun, for the warm side term
  uSunCol: own('uSunCol', new THREE.Color('#ffcf8a').multiplyScalar(0.25)), // linear; light.js flickers it
  uBufH: own('uBufH', 720), // the drawing buffer's height in device pixels
  uSunAmt: { value: 1 }, // 0 on the preview stage
  uRimDir: { value: new V3(0.55, 0.25, -0.8).normalize() },
};
export function adoptShared(src) { for (const k of Object.keys(SHARED)) if (src && src[k] && 'value' in src[k]) SHARED[k] = src[k]; }
// light.setView's formula (camera view offset included), plus an optional ink width override for close-ups. No allocation.
const _buf = new THREE.Vector2();
export function setKitView(camera, renderer, pxPerUnit = 1, inkPx) {
  const cssH = renderer.getSize(_buf).y || 720;
  const view = camera.view && camera.view.enabled ? camera.view.height / camera.view.fullHeight : 1;
  SHARED.uPxWorld.value = (2 * Math.tan((camera.fov * Math.PI) / 360) * view) / (cssH * (camera.zoom || 1));
  SHARED.uBufH.value = renderer.getDrawingBufferSize(_buf).y || cssH;
  SHARED.uInkPx.value = inkPx ?? Math.min(1.9, Math.max(0.9, 0.75 + 0.7 * pxPerUnit));
}

export const GLSL_S2L = 'vec3 s2l(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(0.04045, c)); }\n';
const BODY_VS = `
attribute vec4 aColor; attribute vec4 aData; attribute float aInk;
uniform mat4 uNode[${NODE_MAX}]; uniform float uFx[${FX_MAX}];
uniform float uPxWorld, uInkPx, uInkMax, uTime, uSwayAmp, uWobble, uJam; uniform vec2 uFocus;
varying vec3 vCol, vN, vV, vL; varying float vEmit, vGloss, vInk, vLv, vFocus;
${GLSL_S2L}
void main(){
  float node = floor(aData.x + 0.5);
  mat4 nm = uNode[int(node)];
  vec4 lp = nm * vec4(position, 1.0);
  vec3 ln = mat3(nm) * normal;
  lp.z += sin(uTime * 1.7 + position.x * 0.09) * (aData.w / 255.0) * uSwayAmp;                 // flags, tentacle tips, ears
  lp.xyz *= 1.0 + 0.03 * uWobble * sin(uTime * 5.0 + position.x * 0.2);                         // bubbled: jelly wobble
  lp.x += uJam * 0.8 * step(0.82, fract(position.y * 0.37 + floor(uTime * 20.0) * 0.61));       // jammed: glitch slices
  vec4 wp = modelMatrix * lp;
  vec4 mv = viewMatrix * wp;
  vec3 nW = normalize(mat3(modelMatrix) * ln);
  if (aInk > 0.5) {
    float w = min(uInkPx * uPxWorld * -mv.z, uInkMax);                                          // constant pixel width, capped
    mv.xyz += normalize(mat3(viewMatrix) * nW) * length(normal) * w;
  }
  gl_Position = projectionMatrix * mv;
  vCol = s2l(aColor.rgb); vEmit = aColor.a; vGloss = aData.z / 255.0; vInk = aInk;
  vLv = uFx[int(aData.y + 0.5)];
  vFocus = step(uFocus.x - 0.5, node) * step(node, uFocus.y + 0.5);
  vN = nW; vV = cameraPosition - wp.xyz; vL = position;
}`;
const BODY_FS = `
uniform vec3 uKeyDir, uRimDir, uInkColor, uRimColor, uSunPos, uSunCol; uniform vec4 uTint; uniform vec2 uWipe;
uniform float uSunAmt, uBufH, uFlash, uDamage, uBurn, uStun, uJam, uWobble, uGhost, uSeed, uTime, uDither;
varying vec3 vCol, vN, vV, vL; varying float vEmit, vGloss, vInk, vLv, vFocus;
#ifdef EYE
uniform vec4 uZone[${ZONE_MAX}]; uniform float uHurt[${ZONE_MAX}]; uniform int uZones;       // the parts a shot can break (sim/fp.js zonesOf)
#endif
float bayer2(vec2 a){ a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
float bayer4(vec2 a){ return bayer2(0.5 * a) * 0.25 + bayer2(a); }                        // 0..15/16 on a 4 x 4 tile
float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(h3(i), h3(i+vec3(1,0,0)), f.x), mix(h3(i+vec3(0,1,0)), h3(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i+vec3(0,0,1)), h3(i+vec3(1,0,1)), f.x), mix(h3(i+vec3(0,1,1)), h3(i+vec3(1,1,1)), f.x), f.y), f.z); }
void main(){
  if (uWipe.y != 0.0 && (gl_FragCoord.x - uWipe.x) * uWipe.y < 0.0) discard;                 // livery wipe in the pledge preview
  if (uDither > 0.0 && vFocus > 0.5 && bayer4(gl_FragCoord.xy) >= uDither) discard;          // ghost line: screen-door fade (50 §10)
  vec3 c;
  float pulse = 0.5 + 0.5 * sin(uTime * 6.0);
  if (vInk > 0.5) { c = mix(uInkColor, vec3(1.0, 0.72, 0.16), vFocus); }
  else {
    vec3 N = normalize(vN), V = normalize(vV);
    // three-band toon ramp (linear-space multipliers)
    float ndl = dot(N, uKeyDir);
    float lit = smoothstep(0.30, 0.34, ndl), mid = smoothstep(-0.22, -0.18, ndl);
    vec3 ramp = mix(vec3(0.20, 0.22, 0.36), mix(vec3(0.52, 0.55, 0.68), vec3(1.0), lit), mid);
    c = vCol * ramp;
    // the sun side is warmer and brighter, wherever the ship is (the same term rocks and planets use)
    float sunSide = smoothstep(0.10, 0.20, dot(N, normalize(uSunPos - (cameraPosition - vV)))) * uSunAmt;
    c *= 1.0 + uSunCol * sunSide;
    // rim light from behind
    float fres = 1.0 - max(dot(N, V), 0.0);
    float rim = smoothstep(0.60, 0.68, fres) * smoothstep(-0.15, 0.35, dot(N, uRimDir));
    c += uRimColor * rim * 0.45;
    // hard specular glint on glossy parts (glass, chrome, mirrors)
    float spec = smoothstep(0.93, 0.95, dot(N, normalize(uKeyDir + V))) * vGloss;
    c = mix(c, vec3(1.0), spec * 0.85);
    // damage: soot patches that grow with uDamage, with glowing ember edges once things get bad
    float n = vn(vL * 0.16 + uSeed) * 0.65 + vn(vL * 0.47 + uSeed) * 0.35;
    float th = 1.0 - uDamage * 0.72;
    float soot = smoothstep(th, th + 0.02, n);
    float ember = smoothstep(th - 0.035, th, n) * (1.0 - soot) * smoothstep(0.45, 0.7, uDamage + uBurn);
    c = mix(c, vec3(0.012, 0.010, 0.016) + c * 0.12, soot * 0.9);
    c += vec3(1.0, 0.32, 0.05) * ember * (0.7 + 0.3 * sin(uTime * 9.0 + vL.x));
#ifdef EYE
    // each hurt part chars on its own: patches first, then all of it, with cracks that glow for as long as it is out
    float hurt = 0.0;
    for (int i = 0; i < ${ZONE_MAX}; i++) {
      if (i >= uZones) break;
      if (uHurt[i] > 0.0) hurt = max(hurt, uHurt[i] * (1.0 - smoothstep(0.85, 1.35, length(vL - uZone[i].xyz) * uZone[i].w + (n - 0.5) * 0.7)));
    }
    if (hurt > 0.0) {
      float hz = 1.0 - hurt * 0.86, char = smoothstep(hz, hz + 0.03, n), crack = smoothstep(hz - 0.05, hz, n) * (1.0 - char) + char * smoothstep(0.045, 0.0, abs(vn(vL * 0.55 + uSeed) - 0.5));
      c = mix(c, vec3(0.014, 0.012, 0.018) + c * 0.10, char * 0.94);
      c += vec3(1.0, 0.30, 0.04) * crack * smoothstep(0.55, 1.0, hurt) * (0.75 + 0.35 * sin(uTime * 5.0 + vL.x * 0.6));
      soot = max(soot, char);
    }
#endif
    // emissive parts ignore lighting and follow their fx channel
    c = mix(c, vCol * (0.25 + 1.35 * vLv), vEmit * (1.0 - soot * 0.8));
    // status tints
    c = mix(c, c * vec3(1.15, 0.8, 0.6) + vec3(0.10, 0.03, 0.0), uBurn * (0.20 + 0.08 * sin(uTime * 8.0)));
    float l = dot(c, vec3(0.3, 0.59, 0.11));
    c = mix(c, vec3(l) * vec3(0.9, 0.95, 1.1), uStun * 0.6);
    c = mix(c, c * vec3(1.0, 0.86, 1.05) + vec3(0.07, 0.02, 0.08), uWobble * 0.5);
    c = mix(c, vec3(l) + vec3(0.05, 0.22, 0.12), uJam * 0.45 * step(0.5, fract(gl_FragCoord.y / uBufH * 180.0 + uTime * 7.0)));
    c += vec3(1.0, 0.8, 0.3) * 0.22 * vFocus * pulse;
    c = mix(c, vec3(0.75, 0.95, 1.0), uGhost * 0.5 * (0.5 + 0.5 * sin(uTime * 18.0)));
    c = mix(c, uTint.rgb * (0.45 + 0.55 * ramp.g), uTint.a);                                 // flat recolour (cardboard decoy, blueprint)
    c = mix(c, vec3(1.0), uFlash * 0.75);
  }
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
const GLOW_VS = `
attribute vec3 aStretch; attribute vec4 aColor; attribute vec4 aData;
uniform mat4 uNode[${NODE_MAX}]; uniform float uFx[${FX_MAX}]; uniform float uTime, uGlowAmt;
varying vec4 vC;
${GLSL_S2L}
void main(){
  float lv = uFx[int(aData.y + 0.5)] * uGlowAmt; float mode = aData.z;
  mat4 nm = uNode[int(aData.x + 0.5)];
  vec4 lp = nm * vec4(position, 1.0);
  float a = aColor.a * min(lv, 1.0);
  if (mode > 1.5 && mode < 2.5) lp.xyz += mat3(nm) * aStretch * lv * (1.0 + 0.14 * sin(uTime * 43.0 + aData.w * 0.7));   // stretch (flames)
  if (mode > 2.5) lp.xyz += mat3(nm) * aStretch * 0.6 * sin(uTime * 4.0 + aData.w * 0.1);                                // shell wobble
  vec4 mv = modelViewMatrix * lp;
  if (mode > 0.5 && mode < 1.5) mv.xy += aStretch.xy * length(modelMatrix[0].xyz) * (0.6 + 0.4 * min(lv, 1.5));          // billboard
  if (mode > 2.5) { vec3 nv = normalize(normalMatrix * (mat3(nm) * aStretch)); float f = 1.0 - abs(dot(nv, normalize(-mv.xyz))); a *= 0.12 + 0.88 * f * f; }
  gl_Position = lv < 0.004 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;                                           // channel off: cull
  vC = vec4(s2l(aColor.rgb), a);
}`;
const GLOW_FS = `
uniform vec2 uWipe;
varying vec4 vC;
void main(){
  if (uWipe.y != 0.0 && (gl_FragCoord.x - uWipe.x) * uWipe.y < 0.0) discard;                 // the wipe splits the glows too
  gl_FragColor = vec4(vC.rgb, vC.a * vC.a * 1.2);
  #include <colorspace_fragment>
}`;

// One material pair per ship instance. Identical shader source means three.js compiles the two programs once.
// R = the ship's hit radius in world units. seed = the soot pattern: fract(ship.id * 0.6180339) * 50 in the game,
// hashSeed(modelId) in the preview and gallery (never Math.random(), so screenshots repeat).
// mats.glow.uniforms.uGlowAmt (1) dims the whole glow mesh at once (0 for the silhouette test).
// Preview-only body uniforms (50 §10): uWipe = (x buffer px, side) discards one side of the pledge wipe, on the body and
// the glow alike (one shared uniform); uDither (0 = off) screen-door fades the uFocus parts with a 4 x 4 Bayer threshold.
export function makeShipMaterials(R, seed = 0, eye = false) {
  const nodes = []; for (let i = 0; i < NODE_MAX; i++) nodes.push(new THREE.Matrix4());
  const fx = new Float32Array(FX_MAX); fx[FX.on] = 1; fx[FX.lights] = 1; fx[FX.canopy] = 1; fx[FX.pulse] = 1;
  const uNode = { value: nodes }, uFx = { value: fx }, uWipe = { value: new THREE.Vector2(0, 0) };   // uWipe: body and glow share it
  const body = new THREE.ShaderMaterial({
    vertexShader: BODY_VS, fragmentShader: BODY_FS,
    uniforms: {
      uNode, uFx, uTime: SHARED.uTime, uPxWorld: SHARED.uPxWorld, uInkPx: SHARED.uInkPx, uKeyDir: SHARED.uKeyDir, uRimDir: SHARED.uRimDir, uSunPos: SHARED.uSunPos, uSunCol: SHARED.uSunCol, uSunAmt: SHARED.uSunAmt, uBufH: SHARED.uBufH,
      uInkMax: { value: R * 0.07 }, uSwayAmp: { value: R * 0.045 }, uInkColor: { value: new THREE.Color(INK) }, uRimColor: { value: new THREE.Color('#bfe6ff') },
      uFlash: { value: 0 }, uDamage: { value: 0 }, uBurn: { value: 0 }, uStun: { value: 0 }, uJam: { value: 0 }, uWobble: { value: 0 }, uGhost: { value: 0 },
      uFocus: { value: new THREE.Vector2(-9, -9) }, uTint: { value: new THREE.Vector4(0, 0, 0, 0) }, uWipe, uSeed: { value: seed }, uDither: { value: 0 },
    },
  });
  let zones = null;
  if (eye) {
    zones = { at: [], hurt: new Float32Array(ZONE_MAX), n: { value: 0 } };
    for (let i = 0; i < ZONE_MAX; i++) zones.at.push(new THREE.Vector4(0, 0, 0, 1));
    body.defines = { EYE: 1 };
    body.uniforms.uZone = { value: zones.at }; body.uniforms.uHurt = { value: zones.hurt }; body.uniforms.uZones = zones.n;
  }
  const glow = new THREE.ShaderMaterial({
    vertexShader: GLOW_VS, fragmentShader: GLOW_FS, uniforms: { uNode, uFx, uTime: SHARED.uTime, uGlowAmt: { value: 1 }, uWipe },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  return { body, glow, nodes, fx, zones };
}
export function disposeShipMaterials(mats) { if (mats) { mats.body.dispose(); mats.glow.dispose(); } }
// Flat recolour for props built from ship geometry (cardboard decoy, blueprint, silhouette); the toon bands and the ink
// outline stay. The hex goes through THREE.Color, so it is linear.
const _tint = new THREE.Color();
export function setTint(mats, hex, amount) { _tint.set(hex); mats.body.uniforms.uTint.value.set(_tint.r, _tint.g, _tint.b, amount); }
