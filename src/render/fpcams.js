// 3D mode's viewports: one pane per view, each with its own three.js camera standing at the sim's own eye point (sim/fp.js
// eyeOf), so what is under a crosshair on screen is what the shot is tested against.
//
//   new FpRig()
//     layout(rect)          rect: the free view in CSS px (hud.rects.free). Splits it into the panes
//     frame(w, V)           pose every camera, once per frame after scene.sync; V = the view state of src/fpview.js
//                           ({ yaw, pitch, sight, cf } and, when the mouse aims, camYaw / camPitch). → this.views
//     views                 [{ id: 'pilot' | 'gun', role: 'helm' | 'weapons', kind: 'cockpit' | 'gun' | 'heavy' | 'stern',
//                           weapon: 'cockpit' or the id of the weapon looked through, rect: { x, y, w, h }, camera,
//                           fov (vertical, degrees, as drawn this frame), yaw, pitch, roll, eye: { x, y, z },
//                           inkPx, cross: { x, y } the aim direction in CSS px of the canvas (the middle for the pilot),
//                           swapT 0 → 1 over the change of a sight (1 at rest), dead: true while the ship is lost,
//                           project(x, y, h, out) → out { x, y, ok } in CSS px of the whole canvas, ok false behind the eye }]
//                           scene.renderViews(views) draws them; the HUD reads the same objects (FR.views)
//     cull                  the stand-in for camera.js's state that the layers cull and scale with (scene.sync's cam)
//     snap()                forget every easing: the next frame() puts the cameras straight on their places
//   FOV                     { id: degrees } the vertical field of view of a pane of the usual shape, by weapon id
//
// What moves a camera. The eye and the direction are the sim's. On top, for the eye only and never for the aim (pane.cross
// is the aim line put through the moved camera, so the crosshair stays honest while the picture shakes):
//   - the pilot: the heading eased over 30 ms (the sim turns in steps), a roll into the turn, a nod forward and a wider view
//     with thrust, speed and AFTERBURN
//   - both: screenfx's shake as a small wobble of the head, its kick as a shove, its punch as a change of the field of view
//   - a change of sight: the eye slides from mount to mount and the field of view zooms, in a quarter of a second. A
//     stern window is a cut (nobody wants to be swung round), with the zoom to soften it
//   - the crew's ship destroyed: both panes leave it and look back at the wreck from two sides, drifting away until the
//     tow. No ship at all (nothing to look from): the cameras stay where they were
// Everything runs on the effects clock (SHARED.uTime), so the pause menu freezes it. Nothing here allocates per frame.
import * as THREE from '../../vendor/three.module.min.js';
import { eyeOf, sightOf } from '../sim/fp.js';
import { SHARED } from './light.js';
import { screenfx } from './screenfx.js';

export const GAP = 4;
export const FOV = Object.freeze({
  cockpit: 60,
  plasma: 38, disint: 34, bubble: 46, storm: 52, scrap: 52,
  singularity: 28, swarm: 50, dragonfire: 62, kegs: 64,
});
const PANE_ASPECT = 638 / 518; // the shape FOV is written for: half of the free view at 1280 x 720, and at 1920 x 1080
const NEAR = 2, FAR = 40000, FOV_MAX = 100;
const RAD = Math.PI / 180;
const _v = new THREE.Vector3(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const SFX = { shake: 0, kickX: 0, kickY: 0, punch: 0 }, E = { x: 0, y: 0, z: 0 };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);
// smooth noise in -1..1: three sines that never line up
const wob = (t, p) => (Math.sin(t * 61 + p) + Math.sin(t * 43 + p * 2.3) + Math.sin(t * 89 + p * 3.1)) / 3;

function makePane(id, role) {
  const camera = new THREE.PerspectiveCamera(50, 1, NEAR, FAR);
  const p = {
    id, role, kind: 'cockpit', weapon: 'cockpit', rect: { x: 0, y: 0, w: 1, h: 1 }, camera, fov: 50, yaw: 0, pitch: 0, roll: 0,
    eye: { x: 0, y: 0, z: 0 }, inkPx: 1.6, cross: { x: 0, y: 0 }, swapT: 1, dead: false, project: null,
    f: 0, ox: 0, oy: 0, oz: 0, px: 0, py: 0, pz: 0, // the field of view being eased, and how far the eye still is from its place
  };
  p.project = (x, y, h = 0, out = {}) => {
    _v.set(x, h, y).applyMatrix4(camera.matrixWorldInverse);
    const ahead = _v.z < -camera.near;
    _v.applyMatrix4(camera.projectionMatrix);
    out.x = p.rect.x + (_v.x * 0.5 + 0.5) * p.rect.w; out.y = p.rect.y + (0.5 - _v.y * 0.5) * p.rect.h; out.ok = ahead && _v.z < 1;
    return out;
  };
  return p;
}

// The field of view for a pane of another shape: a tall one keeps what it sees from side to side, a very wide one gives
// up some height, so neither a narrow window nor a letterbox turns a scope into a keyhole or a fish-eye.
function fitFov(fov, aspect) {
  let t = Math.tan(fov * RAD / 2);
  if (aspect < PANE_ASPECT) t *= PANE_ASPECT / Math.max(0.3, aspect);
  else if (aspect > 2) t *= Math.sqrt(2 / aspect);
  return Math.min(FOV_MAX, 2 * Math.atan(t) / RAD);
}

export class FpRig {
  constructor() {
    this.pilot = makePane('pilot', 'helm'); this.gun = makePane('gun', 'weapons');
    this.views = [this.pilot, this.gun];
    // h is large on purpose: in 3D every world can be on screen from anywhere, so the bodies are never switched off (they
    // would pop); three.js culls what is outside each pane. focus, pxPerUnit: what the effects cull and size with
    this.cull = { fp: true, focus: { x: 0, y: 0 }, h: 30000, aspect: 16 / 9, pxPerUnit: 1, ppu: 1, k: 1, snap() {} };
    this.head = 0; this.roll = 0; this.nod = 0; this.rush = 0; this.last = 0; this.set = false; this.deadT = 0; this.deadA = 0;
    this.wreck = { x: 0, y: 0, z: 0, r: 30 };
    this.sight = '';
  }
  snap() { this.set = false; }
  layout(r) {
    const w = Math.max(1, (r.w - GAP) / 2), h = Math.max(1, r.h), a = this.pilot.rect, b = this.gun.rect;
    a.x = r.x; a.y = b.y = r.y; a.w = b.w = w; a.h = b.h = h; b.x = r.x + w + GAP;
    this.pilot.inkPx = this.gun.inkPx = clamp((1.6 * h) / 518, 1.2, 2.6);
  }
  frame(w, V) {
    const s = w.player, now = SHARED.uTime.value, dt = clamp(now - this.last, 0, 0.1), P = this.pilot, G = this.gun, F = w.fp;
    this.last = now;
    screenfx.cameraOffsets(SFX);
    if (!s) { for (let i = 0; i < 2; i++) this.lens(this.views[i], this.views[i].f || FOV.cockpit); return this.views; }
    this.cull.focus.x = s.x; this.cull.focus.y = s.y;
    if (s.alive === false) { this.lost(s, now, dt); return this.views; }
    const fresh = !this.set || P.dead || Math.abs(wrap(s.a - this.head)) > 1.2;
    P.dead = G.dead = false;
    // the pilot: along the nose
    const sp = Math.sqrt((s.vx || 0) ** 2 + (s.vy || 0) ** 2), hot = s.afterT > 0 || s.ramT > 0 ? 1 : 0;
    const roll = clamp((F ? F.turnV || 0 : 0) * 0.07, -0.085, 0.085), thr = s.thrusting || 0;
    if (fresh) { this.head = s.a; this.roll = roll; this.nod = 0; this.rush = 0; } else {
      this.head = wrap(this.head + wrap(s.a - this.head) * ease(dt, 0.03));
      this.roll += (roll - this.roll) * ease(dt, 0.18);
      this.nod += (thr - this.nod) * ease(dt, 0.22);
      this.rush += (clamp(sp / 420, 0, 1) * 0.055 + hot * 0.13 - this.rush) * ease(dt, 0.25);
    }
    eyeOf(s, 'cockpit', P.eye);
    P.kind = P.weapon = 'cockpit'; P.swapT = 1; P.f = FOV.cockpit * (1 + this.rush);
    this.pose(P, this.head, -0.014 * this.nod, this.roll, now, 0, 1.6 * this.nod);
    P.cross.x = P.rect.x + P.rect.w / 2; P.cross.y = P.rect.y + P.rect.h / 2;
    // the gunner: along the sight of the weapon in use
    const kind = sightOf(s, V.sight), T = s.tech, slot = T && (V.sight === 'heavy' ? T.heavy : T.gun), id = (slot && slot.id) || 'plasma';
    const want = FOV[id] || FOV.plasma, cut = kind === 'stern' || G.kind === 'stern';
    eyeOf(s, kind, E);
    if (fresh) { G.f = want; G.swapT = 1; G.ox = G.oy = G.oz = 0; }
    else if (kind !== G.kind || id !== G.weapon) { // the eye slides from the old mount; px.. = where it was, from the ship
      const moved = kind !== G.kind && !cut;
      G.swapT = 0; G.f = cut ? want * 1.3 : G.f;
      G.ox = moved ? G.px - (E.x - s.x) : 0; G.oy = moved ? G.py - (E.y - s.y) : 0; G.oz = moved ? G.pz - (E.z - (s.z || 0)) : 0;
    }
    G.kind = kind; G.weapon = id;
    G.swapT = Math.min(1, G.swapT + dt / 0.25);
    const kf = ease(dt, 0.07);
    G.f += (want - G.f) * kf; G.ox -= G.ox * kf; G.oy -= G.oy * kf; G.oz -= G.oz * kf;
    G.px = E.x - s.x + G.ox; G.py = E.y - s.y + G.oy; G.pz = E.z - (s.z || 0) + G.oz;
    G.eye.x = s.x + G.px; G.eye.y = s.y + G.py; G.eye.z = (s.z || 0) + G.pz;
    // the sim aims by itself (bots, one keyboard): the cross is its line. Nothing is aimed out of the stern window
    const flat = F && kind !== 'stern' && (!V.cf || !Number.isFinite(V.cf.yaw)), ay = flat ? F.yaw : V.yaw, ap = flat ? F.pitch : V.pitch;
    let cy = V.camYaw ?? V.yaw;
    const cp = V.camPitch ?? V.pitch;
    if (kind === 'stern') cy += wrap(this.head - s.a); // bolted to the hull, and as smooth as the pilot's heading
    this.pose(G, cy, cp, 0, now, 5.3, 0);
    this.crossAt(G, ay, ap);
    this.set = true;
    return this.views;
  }
  // Where the aim line meets the screen, through the camera as it stands (the eye of the aim is E, before any wobble).
  crossAt(p, yaw, pitch) {
    const d = 3000, c = Math.cos(pitch) * d;
    p.project(E.x + Math.cos(yaw) * c, E.y + Math.sin(yaw) * c, E.z + Math.sin(pitch) * d, p.cross);
    const r = p.rect;
    p.cross.x = clamp(p.cross.x, r.x, r.x + r.w); p.cross.y = clamp(p.cross.y, r.y, r.y + r.h);
  }
  lens(p, fov) {
    const c = p.camera, a = p.rect.w / Math.max(1, p.rect.h);
    p.fov = fitFov(fov, a);
    if (c.fov !== p.fov || c.aspect !== a) { c.fov = p.fov; c.aspect = a; c.updateProjectionMatrix(); }
  }
  // Put a camera at the pane's eye, looking along yaw (sim) and pitch, with the screen's shake, kick and punch on top.
  // seed keeps the two panes from shaking as one; lean is how far the head goes forward (units).
  pose(p, yaw, pitch, roll, t, seed, lean) {
    const c = p.camera, e = p.eye, z = p.f / FOV.cockpit; // a long lens magnifies a wobble: less of it
    const k = Math.min(1, SFX.shake / 40), a = 0.05 * k * (0.35 + 0.65 * z);
    const cx = Math.cos(yaw), sx = Math.sin(yaw), fwd = clamp(SFX.kickX * cx + SFX.kickY * sx, -14, 14), side = clamp(-SFX.kickX * sx + SFX.kickY * cx, -14, 14);
    p.yaw = wrap(yaw); p.pitch = pitch; p.roll = roll;
    const y = yaw + a * wob(t, seed), v = pitch + a * wob(t, seed + 1.7) + 0.0028 * fwd * z, r = roll + 0.6 * a * wob(t, seed + 4.1) + 0.004 * side * z;
    this.lens(p, p.f * (1 + 0.9 * SFX.punch));
    c.position.set(e.x + cx * lean + SFX.kickX * 0.12, e.z + 0.5 * k * wob(t, seed + 8), e.y + sx * lean + SFX.kickY * 0.12);
    // three.js looks down -z: yaw turns it to (cos y, 0, sin y), then pitch up, then roll (positive leans to starboard)
    c.quaternion.setFromEuler(_e.set(v, -y - Math.PI / 2, -r, 'YXZ'));
    c.updateMatrixWorld();
  }
  // The ship is gone: both panes float away from the wreck, from two sides, slowly turning, and keep it in the middle.
  lost(s, now, dt) {
    const W = this.wreck, P = this.pilot, G = this.gun;
    if (!P.dead) { this.deadT = 0; this.deadA = s.a; W.x = s.x; W.y = s.y; W.z = s.z || 0; W.r = s.radius || 30; }
    this.deadT += dt; P.dead = G.dead = true; this.set = false;
    const t = this.deadT, k = 1 - Math.exp(-t / 0.9);
    for (let i = 0; i < 2; i++) {
      const p = this.views[i], side = i ? -1 : 1, a = this.deadA + Math.PI + side * (0.6 + 0.16 * t), d = W.r * (2.2 + (i ? 3.4 : 5.2) * k) + 14 * t;
      const h = W.r * (0.5 + (i ? 0.7 : 1.5) * k);
      p.eye.x = W.x + Math.cos(a) * d; p.eye.y = W.y + Math.sin(a) * d; p.eye.z = W.z + h;
      p.f = 50; p.swapT = 1;
      this.pose(p, a + Math.PI, -Math.atan2(h, d), side * (0.05 + 0.05 * t), now, i * 5.3, 0);
      p.cross.x = p.rect.x + p.rect.w / 2; p.cross.y = p.rect.y + p.rect.h / 2;
    }
  }
}
