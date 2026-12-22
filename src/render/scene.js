// Scene3D (90 8.2): the renderer, the one THREE.Scene, the one PerspectiveCamera, and the fixed list of layers that
// draw the world (sky, bodies, ships, props, effects). One shared view for every player count (00-brief 5.1).
//
// Exports
//   Scene3D(canvas, opts)   opts (all optional): { onCallout(str, x, y, colour) }: the comic callouts of the effect
//                           modules (60 5.1), sim-plane x, y; main points it at hud.floatText(x, y, str, colour). It can
//                           also be set later: scene.onCallout = fn. The WebGL renderer is made here (throws without
//                           WebGL: main shows #fail).
//     .renderer, .scene, .camera   three.js objects (fov 46, near 20, far 40000)
//     .cam                  a camera.js state made with makeCamera() for main to drive (cam.update(...) or
//                           updateCamera(cam, ...)); applyCamera(cam) accepts any camera.js state and keeps it
//     .sky .bodies .ships .props .fx    the five layers (SkyLayer, BodyLayer, ShipLayer, PropLayer, FxLayer), synced in
//                           that order (ships before effects, so effects read this frame's poses). Wiring hooks main may
//                           set: scene.bodies.onSound = (name, x, y) => router.at(...) (fireworks, glints)
//     .errors               the last few layer errors (a layer that throws is logged once and skipped for that call)
//   Per frame (90 8.1), in this order:
//     event(ev)             every sim event, in order: each layer, the BLINK / warp / respawn camera hooks
//                           (cameraEvent: harmless if main also calls it), the preview's install pop, the allegiance
//                           and planet moods (pledge, homePort, repTier, trophy, dock: re-read from w.c on the next sync)
//                           and the mission prewarm (missionStage: ShipLayer.prewarmIntel(missionIntel(w, m), level))
//     applyCamera(cam, offsets)   pose the one camera from a camera.js state (camera.applyPose: focus, height, the
//                           49 k view offset, shake / kick / punch from screenfx.cameraOffsets) and write the shared
//                           view uniforms (light.setView with cam.pxPerUnit). Title: set cam.orbit, focus and h yourself
//     sync(w, simDt, fxDt[, cam])  light.tick(fxDt), then every layer's sync. simDt = 0 while the sim is held (pause,
//                           dialog, swap, hit-stop); fxDt = 0 only in the pause menu. A new world (new game, load, title)
//                           rebuilds the layers, resets screenfx, snaps the camera and re-reads the allegiance by itself;
//                           a planet menu closing (launch) snaps the camera too. In 3D mode (w.fp) cam is the rig's
//                           stand-in (fpcams.js cull): the layers cull with it, .cam stays main's. A world whose mode was
//                           switched (setFp) is rebuilt by itself as well, so a caller that forgets build(w) is safe
//     render()              draws the world once (full canvas); the auto quality controller samples here
//     renderViews(views)    3D mode instead of render(): draws the world once per pane (fpcams.js) with that pane's own
//                           pixel sizes and light. The crew's own ship and whatever hangs on it (fx.setOwnHidden) are
//                           hidden, since the eye is inside it, unless the pane looks back at the wreck (view.dead).
//                           Everything is put back afterwards; stats() sums the panes; the quality controller samples once
//     renderPreview(rect, opts)   the screens' 3D ship window (ShipPreview, preview.js), after the world; rect in CSS px
//                           of the canvas, opts = the dialog node's preview object (50 §10). nudgePreview(dx) hand-spins it
//   project(x, y, h, out) -> out { x, y, ok }   sim-plane point at height h -> CSS px of the canvas, through the camera
//                           the world was drawn with (HUD overlays, labels). out defaults to a scratch object
//   unproject(px, py, out) -> out { x, y } | null   CSS px -> the point on the flight plane under it (mouse aim)
//   setAllegiance(ally, homePort, crown), setPlanetMood(planetId, tier)   dressing and moods (bodies, ships, preview);
//                           the scene also does this itself from w.c on build and after the campaign events above
//   build(w)                rebuild every layer for w (sync does it when the world object changes)
//   stats() -> { drawCalls, tris, quality, ratio, particles, frameMs }   the world pass of the last render (preview
//                           excluded); one object, refilled each call. poolStats() -> FxLayer.stats() (allocates: ?stats=1)
//   resize(W, H, dpr)       CSS size and the device pixel ratio (capped at 2); the auto quality may draw at less
//   setQuality(step) / autoQuality   pin a quality step (0 = full) and switch the controller off, or leave it on
//   galleryMode()           hand the renderer to the gallery (full viewport, no scissor)
//   dispose()
// Auto quality (60 3.7): samples the frame time on frames where the sim stepped, skips frames over 100 ms and the first
// 5 s after a world is built, keeps the last 180 samples; median over 22 ms steps down, under 15 ms for 20 s steps back
// up, at most one change per 5 s. Steps: the renderer's pixel ratio 2 -> 1.5 -> 1.25 (only those below the screen's),
// then particle spawns x 0.6. The HUD canvas keeps its own ratio (every pixel-sized shader constant reads the renderer).
// One addition: 20 frames in a row over 100 ms are a slow machine, not spikes, and count (as 100 ms), so a machine that
// never makes 10 fps still steps down.
// Per frame nothing here allocates (scratch vectors; the quality median sorts a preallocated typed array).
import * as THREE from '../../vendor/three.module.min.js';
import { CLEAR, SHARED, tick, setView, setPane, keepLight, backLight } from './light.js';
import { SHARED as KIT } from './shipkit.js';
import { SkyLayer } from './sky.js';
import { BodyLayer } from './bodies.js';
import { ShipLayer } from './shipview.js';
import { PropLayer } from './propviews.js';
import { FxLayer, registerFx } from './fx/index.js';
import * as weaponsFx from './fx/weapons.js';
import * as techFx from './fx/tech.js';
import { ShipPreview } from './preview.js';
import { screenfx } from './screenfx.js';
import { makeCamera, cameraEvent, applyPose } from './camera.js';
import { tierOf } from '../sim/campaign.js';
import { missionIntel } from '../sim/missions.js';

const RATIOS = [2, 1.5, 1.25];
const Q_N = 180, Q_DOWN = 22, Q_UP = 15, Q_UP_HOLD = 20000, Q_GAP = 5000, Q_WARM = 5000, Q_MAX_MS = 100, Q_LONG_RUN = 20;
const PARTICLES_LOW = 0.6;
const ALLEGIANCE_EVENTS = { pledge: 1, homePort: 1, repTier: 1, trophy: 1, dock: 1 };
const _v = new THREE.Vector3();
const PROJ = { x: 0, y: 0, ok: false }, UNPROJ = { x: 0, y: 0 };
const now = () => performance.now();

export class Scene3D {
  constructor(canvas, opts = {}) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.NoToneMapping; r.setClearColor(CLEAR);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(46, 16 / 9, 20, 40000);
    this.cam = makeCamera();
    this.onCallout = opts.onCallout || null;
    // the item effects (fx/index.js installs world.js and tech.js first whatever the order; registerFx is idempotent)
    registerFx(weaponsFx);
    registerFx(techFx);
    this.sky = new SkyLayer(this.scene);
    this.bodies = new BodyLayer(this.scene);
    this.ships = new ShipLayer(this.scene);
    this.fx = new FxLayer({ renderer: r, views: (id) => this.ships.view(id), cache: this.ships.cache,
      onCallout: (str, x, y, colour) => { if (this.onCallout) this.onCallout(str, x, y, colour); } });
    this.props = new PropLayer(this.scene, { fx: this.fx });
    this.scene.add(this.fx.root);
    this.layers = [this.sky, this.bodies, this.ships, this.props, this.fx];
    this.preview = null;
    this.w = null; this.fp = false; this.ally = null; this.allegianceDirty = false; this.hadDialog = false; this.docked = false;
    this.W = 1280; this.H = 720; this.dpr = 1;
    this.errors = []; this.errorN = 0;
    this.last = { drawCalls: 0, tris: 0, quality: 0, ratio: 1, particles: 1, frameMs: 0 };   // stats(), reused
    this.alg = null;
    // auto quality (60 3.7)
    this.autoQuality = true;
    this.q = { step: 0, ratios: [1], samples: new Float32Array(Q_N), sorted: new Float32Array(Q_N), n: 0, i: 0,
      lastChange: -1e9, goodSince: -1, builtAt: now(), lastRender: 0, stepped: false, median: 0, seen: 0, long: 0 };
    this.q.median = 0.5; this.q.median = 0;   // a double from the start (V8 keeps it unboxed in place)
  }

  // ---------------------------------------------------------------- size and quality
  resize(W, H, dpr = 1) {
    this.W = W; this.H = H; this.dpr = Math.max(0.5, Math.min(2, dpr || 1));
    const q = this.q;
    q.ratios = [this.dpr];
    for (const r of RATIOS) if (r < this.dpr - 1e-6) q.ratios.push(r);
    if (q.step > q.ratios.length) q.step = q.ratios.length;
    this._applyQuality();
    this.renderer.setSize(W, H, false);
    this.fx.setViewSize(W, H);
  }
  _applyQuality() {
    const q = this.q, R = q.ratios, ratio = R[Math.min(q.step, R.length - 1)];
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    this.fx.setQuality(q.step >= R.length ? PARTICLES_LOW : 1);
  }
  setQuality(step) {
    const q = this.q;
    this.autoQuality = step == null;
    if (step != null) { q.step = Math.max(0, Math.min(q.ratios.length, step | 0)); this._applyQuality(); this.renderer.setSize(this.W, this.H, false); }
  }
  _qualitySample() {
    const q = this.q, t = now();
    let dt = t - q.lastRender;
    q.lastRender = t;
    if (!this.autoQuality || !q.stepped || dt <= 0 || t - q.builtAt < Q_WARM) return;
    // a frame over 100 ms is a spike (a hidden tab, a bake) and is skipped, unless 20 in a row say the machine is slow
    if (dt > Q_MAX_MS) { if (++q.long < Q_LONG_RUN || dt > 1000) return; dt = Q_MAX_MS; } else q.long = 0;
    q.samples[q.i] = dt; q.i = (q.i + 1) % Q_N; if (q.n < Q_N) q.n++;
    if (++q.seen < 30 || q.n < 60) return;   // look again every 30 samples, once there are enough
    q.seen = 0;
    const s = q.sorted;   // unfilled slots hold +Infinity, so the first n sorted values are the samples
    s.fill(Infinity); for (let i = 0; i < q.n; i++) s[i] = q.samples[i];
    s.sort();
    const med = (q.median = s[q.n >> 1]);
    const max = q.ratios.length;   // the last step is the particle cut
    if (med > Q_DOWN) {
      q.goodSince = -1;
      if (q.step < max && t - q.lastChange >= Q_GAP) this._stepQuality(1, t);
    } else if (med < Q_UP) {
      if (q.goodSince < 0) q.goodSince = t;
      if (q.step > 0 && t - q.goodSince >= Q_UP_HOLD && t - q.lastChange >= Q_GAP) this._stepQuality(-1, t);
    } else q.goodSince = -1;
  }
  _stepQuality(d, t) {
    const q = this.q;
    q.step += d; q.lastChange = t; q.n = 0; q.i = 0; q.seen = 0; q.goodSince = d < 0 ? t : -1;
    this._applyQuality();
    this.renderer.setSize(this.W, this.H, false);
  }

  // ---------------------------------------------------------------- world
  build(w) {
    this.w = w || null; this.fp = !!(w && w.fp);
    if (!w) return;
    for (let i = 0; i < this.layers.length; i++) this._call(i, 'build', w);
    screenfx.reset();
    if (w.sun) SHARED.uSunPos.value.set(w.sun.x || 0, 0, w.sun.y || 0);
    this.cam.snap();
    this.hadDialog = !!w.dialog; this.docked = false;
    this.q.builtAt = now(); this.q.n = 0; this.q.i = 0; this.q.seen = 0;
    this.allegianceDirty = true;
  }
  // The planets' dressing, the ships' emblems and the moods from the campaign (40 2.2, 60 2.2).
  // The dressing is re-baked only when the ally, home port or crown changed; moods are cheap and always re-read.
  refreshAllegiance(w = this.w) {
    this.allegianceDirty = false;
    const c = w && w.c;
    if (!c) return;
    const ally = c.ally || null, home = c.homePort || null, crown = !!c.won, a = this.alg;
    if (!a || a.ally !== ally || a.home !== home || a.crown !== crown) this.setAllegiance(ally, home, crown);
    if (c.rep) for (const p of w.planets) { try { this.bodies.setPlanetMood(p.id, tierOf(c, p.faction)); } catch { /* a planet with no faction */ } }
  }
  setAllegiance(ally, homePort, crown) {
    this.ally = ally || null;
    this.alg = { ally: ally || null, home: homePort || null, crown: !!crown };
    this.bodies.setAllegiance(ally, homePort, crown);
    this.ships.setAllegiance(ally);
    if (this.preview) this.preview.setAllegiance(ally);
  }
  setPlanetMood(planetId, tier) { this.bodies.setPlanetMood(planetId, tier); }
  // The ships a mission is about to spawn, baked ahead (90 8.2, 6.6 missionStage).
  prewarmMission(w = this.w) {
    const m = w && w.c && w.c.mission;
    if (!m) return;
    try { this.ships.prewarmIntel(missionIntel(w, m), m.level || 1); } catch (e) { this._fail('prewarm', e); }
  }

  // ---------------------------------------------------------------- per frame
  event(ev) {
    for (let i = 0; i < this.layers.length; i++) this._call(i, 'event', ev);
    cameraEvent(this.cam, ev);
    const t = ev.type;
    if (t === 'install' && this.preview) this.preview.event(ev);
    else if (t === 'missionStage') this.prewarmMission();
    else if (t === 'dock') this.docked = true;
    if (ALLEGIANCE_EVENTS[t]) this.allegianceDirty = true;
  }

  applyCamera(cam, offsets) {
    if (cam) this.cam = cam;
    const c = this.cam;
    applyPose(this.camera, c, offsets || null, this.W, this.H, c.k || 1);
    setView(this.camera, this.renderer, c.pxPerUnit || 1);
  }

  sync(w, simDt, fxDt, cam) {
    const fp = !!(w && w.fp);
    if (cam && !fp) this.cam = cam;
    if (w !== this.w || fp !== this.fp) this.build(w);
    if (!(simDt > 0)) simDt = 0;
    if (!(fxDt > 0)) fxDt = 0;
    this.q.stepped = simDt > 0;
    tick(fxDt);
    if (!w) return;
    const d = !!w.dialog;
    if (this.docked && this.hadDialog && !d) { this.docked = false; this.cam.snap(); }   // launch: the planet menu closed
    this.hadDialog = d;
    if (this.allegianceDirty) this.refreshAllegiance(w);
    for (let i = 0; i < this.layers.length; i++) this._sync(i, w, simDt, fxDt, cam || this.cam);
  }

  render() {
    const r = this.renderer;
    r.setScissorTest(false);
    if (!this.w) { r.clear(); this.last.drawCalls = 0; this.last.tris = 0; return; }   // no world yet: the clear colour
    r.render(this.scene, this.camera);
    const info = r.info.render;
    this.last.drawCalls = info.calls; this.last.tris = info.triangles;
    this._qualitySample();
  }

  renderViews(views) {
    const r = this.renderer, info = r.info, sc = this.scene, rim = KIT.uRimDir.value;
    if (!this.w) { this.render(); return; }
    r.setScissorTest(false); r.setViewport(0, 0, this.W, this.H); r.clear();
    const own = this.w.player ? this.ships.view(this.w.player.id) : null, seen = !!own && own.root.visible;
    const hook = typeof this.fx.setOwnHidden === 'function';
    sc.updateMatrixWorld();
    const auto = sc.matrixWorldAutoUpdate;
    sc.matrixWorldAutoUpdate = false; info.autoReset = false; info.reset();
    keepLight(rim);
    r.setScissorTest(true);
    try {
      for (let i = 0; i < views.length; i++) {
        const v = views[i], b = v.rect, y = this.H - b.y - b.h, hide = !v.dead;
        if (own) own.root.visible = seen && !hide;
        if (hook) this.fx.setOwnHidden(hide);
        r.setViewport(b.x, y, b.w, b.h); r.setScissor(b.x, y, b.w, b.h);
        setPane(v.camera, r, b.h, v.inkPx, rim);
        r.render(sc, v.camera);
      }
    } finally {
      this.last.drawCalls = info.render.calls; this.last.tris = info.render.triangles;
      info.autoReset = true; sc.matrixWorldAutoUpdate = auto;
      if (own) own.root.visible = seen;
      if (hook) this.fx.setOwnHidden(false);
      backLight(rim);
      setView(this.camera, r, this.cam.pxPerUnit || 1);   // the preview window and the dev pages read the one camera's numbers
      r.setScissorTest(false); r.setViewport(0, 0, this.W, this.H);
    }
    this._qualitySample();
  }

  renderPreview(rect, opts) {
    if (!rect || !opts || !opts.hull) return;
    if (!this.preview) { this.preview = new ShipPreview(this.renderer, this.ships.cache); this.preview.setAllegiance(this.ally); }
    try { this.preview.render(rect, opts); } catch (e) { this._fail('preview', e); }
  }
  nudgePreview(dx) { if (this.preview) this.preview.nudge(dx); }

  // ---------------------------------------------------------------- projection (the one camera)
  project(x, y, h = 0, out = PROJ) {
    _v.set(x, h, y).project(this.camera);
    out.x = (_v.x * 0.5 + 0.5) * this.W; out.y = (-_v.y * 0.5 + 0.5) * this.H; out.ok = _v.z < 1 && _v.z > -1;
    return out;
  }
  unproject(px, py, out = UNPROJ) {
    const cam = this.camera, p = cam.position;
    _v.set((px / this.W) * 2 - 1, 1 - (py / this.H) * 2, 0.5).unproject(cam).sub(p).normalize();
    if (_v.y > -1e-4) return null;   // a ray that never comes down to the flight plane
    const t = -p.y / _v.y;
    out.x = p.x + _v.x * t; out.y = p.z + _v.z * t;
    return out;
  }

  // ---------------------------------------------------------------- stats and misc
  stats() {
    const q = this.q, o = this.last;
    o.quality = q.step; o.ratio = this.renderer.getPixelRatio(); o.particles = q.step >= q.ratios.length ? PARTICLES_LOW : 1;
    o.frameMs = Math.round(q.median * 10) / 10;
    return o;
  }
  poolStats() { return this.fx.stats(); }
  galleryMode() {
    const r = this.renderer;
    r.setScissorTest(false);
    r.setViewport(0, 0, this.W, this.H);
  }
  dispose() {
    for (let i = this.layers.length - 1; i >= 0; i--) this._call(i, 'dispose');
    if (this.preview) this.preview.dispose();
    this.renderer.dispose();
  }

  // A layer that throws is reported (first few to the console) and the frame goes on.
  _call(i, fn, a) {
    try { this.layers[i][fn](a); } catch (e) { this._fail(`${this.layers[i].constructor.name}.${fn}`, e); }
  }
  _sync(i, w, simDt, fxDt, cam) {
    try { this.layers[i].sync(w, simDt, fxDt, cam); } catch (e) { this._fail(`${this.layers[i].constructor.name}.sync`, e); }
  }
  _fail(where, e) {
    const msg = `${where}: ${String((e && e.message) || e)}`;
    if (this.errors.length >= 8) this.errors.shift();
    this.errors.push(msg);
    if (this.errorN++ < 3) console.warn('scene:', msg, e);
  }
}
