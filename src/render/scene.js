// three.js scene: keeps meshes in sync with the sim world and renders one camera per view (v1 look until the
// layered scene of phase 4). Draws ships by class shape with fore/aft shield half-domes, and every world list of
// 90 3.4 simply: shots, bubbles, rockets, torpedoes, wells, kegs and mines, flames, clouds, decoys, puffs, beams.
import * as THREE from '../../vendor/three.module.min.js';
import { GEO, toon, glow, buildShip, buildPlanet, buildSun, modelOf, SHIP_COLORS } from './models.js';
import { localToWorld } from '../sim/util.js';
import { SUN } from '../sim/data.js';

const MAX_P = 3000, MAX_FLASH = 18;
const CAP = { shots: 420, bubbles: 48, rockets: 80, torps: 8, wells: 8, kegs: 96, flames: 8, clouds: 8, decoys: 16, puffs: 112, beams: 24 };
const _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _c = new THREE.Color();
const _e = new THREE.Euler();
const LW = { x: 0, y: 0 }; // scratch for localToWorld
const SIG = {}, NO_TECH = {}; // scratch for the per-frame model check
const rnd = Math.random; // render-only randomness (the sim never sees it)

const COL = {
  boltP: '#7df9ff', boltE: '#ff8a5c', pellet: '#ffd27a', hot: '#ff6a3d', bubble: '#ffb3ec', rocketP: '#ffd0f0', rocketE: '#ffb02e',
  torp: '#c9a6ff', well: '#7a4dff', keg: '#c07a3a', kegArmed: '#ff5a4a', mine: '#ff3b3b', flame: '#ff8a3d', cloud: '#8f93a8',
  decoy: '#fff27a', puff: '#ff9d3c', beamP: '#ff9ef1', beamE: '#ff6a6a', shield: '#6fd3ff',
};
const GADGET_COL = { overcharge: '#5ac8ff', patchup: '#8dffa8', brace: '#ffd34d', smokescreen: '#c7ccdc' };
const MANEUVER_COL = { blink: '#9ff3ff', boing: '#ffb3ec', ramspeed: '#ffffff', afterburn: '#ff9d3c' };

export class Scene3D {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor('#070a1a');
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false; // several views per frame: stats() sums them
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.AmbientLight('#8fa0d8', 1.25));
    const sunL = new THREE.DirectionalLight('#fff2d8', 2.2);
    sunL.position.set(-0.4, 1, 0.7);
    this.scene.add(sunL);
    this.ships = new Map();
    this.time = 0;
    this.worldRef = null;
    this.flashArc = new Map(); // ship id -> { fore, aft } flash timers
    this._stars();
    this._particles();
    this._pools();
  }

  resize(w, h, dpr) {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.w = w; this.h = h;
  }

  // Hand the renderer to the gallery: full-canvas viewport, no scissor, three's own per-render stats.
  galleryMode() {
    const r = this.renderer;
    r.setScissorTest(false);
    r.setViewport(0, 0, this.w || 1, this.h || 1);
    r.info.autoReset = true;
  }

  stats() {
    const r = this.renderer.info.render;
    return { drawCalls: r.calls, tris: r.triangles };
  }

  // ------------------------------------------------------------ static scenery

  _stars() {
    const g = (this.starGroup = new THREE.Group());
    const n = 2000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (rnd() * 2 - 1) * 7000; pos[i * 3 + 1] = -1200 - rnd() * 3800; pos[i * 3 + 2] = (rnd() * 2 - 1) * 7000;
      const t = rnd();
      _c.setHSL(t < 0.2 ? 0.08 : t < 0.5 ? 0.6 : 0.75, 0.6, 0.6 + rnd() * 0.35);
      col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 2.1, sizeAttenuation: false, vertexColors: true, depthWrite: false }));
    pts.frustumCulled = false;
    g.add(pts);
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const cx = cv.getContext('2d');
    const gr = cx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.25)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    cx.fillStyle = gr; cx.fillRect(0, 0, 128, 128);
    this.blobTex = new THREE.CanvasTexture(cv);
    const cols = ['#5b2a9d', '#1f6f8f', '#a02c6e', '#2a3fa8', '#156b5a'];
    for (let i = 0; i < 16; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.blobTex, color: cols[i % cols.length], transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false }));
      sp.position.set((rnd() * 2 - 1) * 6000, -5200, (rnd() * 2 - 1) * 6000);
      sp.scale.setScalar(3500 + rnd() * 3500);
      g.add(sp);
    }
    this.scene.add(g);
  }

  buildWorld(w) {
    if (this.worldGroup) this.scene.remove(this.worldGroup);
    for (const o of this.ships.values()) this._dropShip(o);
    this.ships.clear();
    const g = (this.worldGroup = new THREE.Group());
    this.worldRef = w;
    this.sun = buildSun(SUN.radius);
    this.sun.position.y = -SUN.radius * 0.3;
    g.add(this.sun);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.blobTex, color: '#ffb347', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.scale.setScalar(SUN.radius * 6.5); halo.position.y = -SUN.radius;
    g.add(halo);
    this.planets = w.planets.map((p) => {
      const m = buildPlanet(p);
      g.add(m);
      return { p, m };
    });
    const rockM = [toon('#8d8577'), toon('#6f6a78'), toon('#9a8468')];
    this.rocks = w.asteroids.map((a, i) => {
      const m = new THREE.Mesh(GEO.rock, rockM[i % 3]);
      m.scale.set(a.radius * 1.05, a.radius * (0.7 + (a.seed % 5) * 0.08), a.radius * (0.85 + (a.seed % 3) * 0.1));
      m.rotation.set(a.seed, a.seed * 2, a.seed * 3);
      g.add(m);
      return { a, m };
    });
    this.scene.add(g);
  }

  // ------------------------------------------------------------ pools

  _pools() {
    const s = this.scene;
    const inst = (geo, mat, n) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, _c.set('#ffffff'));
      s.add(m);
      return m;
    };
    const basic = (opacity = 1) => new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: opacity < 1, opacity, depthWrite: opacity >= 1, blending: opacity < 1 ? THREE.AdditiveBlending : THREE.NormalBlending });
    this.I = {
      shots: inst(GEO.box, basic(), CAP.shots),
      bubbles: inst(GEO.lowSph, basic(0.45), CAP.bubbles),
      rockets: inst(GEO.coneX, basic(), CAP.rockets),
      torps: inst(GEO.lowSph, basic(), CAP.torps),
      wellRing: inst(GEO.ring, basic(0.5), CAP.wells),
      wellCore: inst(GEO.lowSph, new THREE.MeshBasicMaterial({ color: '#ffffff' }), CAP.wells),
      kegs: inst(GEO.cyl, new THREE.MeshToonMaterial({ color: '#ffffff' }), CAP.kegs),
      flames: inst(GEO.fan, basic(0.3), CAP.flames), // faint enough to see the ships inside the cone
      clouds: inst(GEO.sph, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.26, depthWrite: false }), CAP.clouds),
      decoys: inst(GEO.lowSph, basic(), CAP.decoys),
      puffs: inst(GEO.lowSph, basic(0.55), CAP.puffs),
    };
    this.I.flames.material.side = THREE.DoubleSide;
    this.beams = [];
    for (let i = 0; i < CAP.beams; i++) {
      const core = new THREE.Mesh(GEO.cylX, glow('#ffffff', 0.95));
      const halo = new THREE.Mesh(GEO.cylX, glow('#ffffff', 0.35));
      core.visible = halo.visible = false; core.frustumCulled = halo.frustumCulled = false;
      s.add(core, halo);
      this.beams.push({ core, halo });
    }
    this.flashes = [];
    for (let i = 0; i < MAX_FLASH; i++) {
      const m = new THREE.Mesh(GEO.sph, glow('#ffd9a0', 0.6));
      m.visible = false; s.add(m);
      this.flashes.push({ m, t: 0, life: 1, size: 1 });
    }
  }

  _particles() {
    const geo = new THREE.BufferGeometry();
    this.pPos = new Float32Array(MAX_P * 3); this.pCol = new Float32Array(MAX_P * 4); this.pSize = new Float32Array(MAX_P);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.pCol, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: 600 } },
      vertexShader: 'attribute vec4 aColor; attribute float aSize; varying vec4 vC; uniform float uScale; void main(){ vC=aColor; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=aSize*uScale/max(1.0,-mv.z); gl_Position=projectionMatrix*mv; }',
      fragmentShader: 'varying vec4 vC; void main(){ float d=length(gl_PointCoord-0.5); float a=smoothstep(0.5,0.1,d); gl_FragColor=vec4(vC.rgb, vC.a*a); }',
    });
    this.pMat = mat;
    this.pMesh = new THREE.Points(geo, mat);
    this.pMesh.frustumCulled = false;
    this.scene.add(this.pMesh);
    this.parts = [];
    for (let i = 0; i < MAX_P; i++) this.parts.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 1, g: 1, b: 1, size: 1, drag: 0 });
    this.pNext = 0;
  }

  puff(x, y, z, vx, vy, vz, life, size, color, drag = 0.6) {
    const p = this.parts[this.pNext];
    this.pNext = (this.pNext + 1) % MAX_P;
    _c.set(color);
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.life = p.max = life; p.size = size; p.r = _c.r; p.g = _c.g; p.b = _c.b; p.drag = drag;
  }

  burst(x, z, n, speed, life, size, colors, y = 4) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, e = (rnd() - 0.3) * 1.2, sp = speed * (0.25 + rnd());
      this.puff(x, y, z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp * 0.6, Math.sin(a) * Math.cos(e) * sp, life * (0.5 + rnd() * 0.8), size * (0.5 + rnd()), colors[i % colors.length], 1.4);
    }
  }

  ring(x, z, r, n, color, life = 0.5, size = 10) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.puff(x + Math.cos(a) * r * 0.3, 4, z + Math.sin(a) * r * 0.3, Math.cos(a) * r * 1.6, 0, Math.sin(a) * r * 1.6, life, size, color, 2.5);
    }
  }

  flash(x, z, size, color = '#ffd9a0', life = 0.35) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    let f = this.flashes[0];
    for (const k of this.flashes) if (k.t <= 0) { f = k; break; }
    f.t = f.life = life; f.size = size; f.m.position.set(x, 4, z); f.m.material.color.set(color); f.m.visible = true;
  }

  // ------------------------------------------------------------ events from the sim (90 §6)

  event(ev) {
    const shipOf = (s) => (s && typeof s === 'object' ? s : null);
    switch (ev.type) {
      case 'boom': {
        const big = ev.size > 20 && !ev.small;
        this.burst(ev.x, ev.y, big ? 30 + ev.size : 10, 90 + ev.size * 4, big ? 0.9 : 0.4, 14 + ev.size * 0.5, ['#fff4c2', '#ffb347', '#ff6a3d', '#ffffff']);
        if (big) this.burst(ev.x, ev.y, 14, 40, 1.6, 26, ['#555a6e', '#3b3f52']);
        this.flash(ev.x, ev.y, ev.size * (big ? 3.2 : 1.6));
        break;
      }
      case 'hit': this.burst(ev.x, ev.y, 4, 80, 0.3, 9, ['#ffd27a', '#ffffff']); break;
      case 'shield': {
        const s = shipOf(ev.ship);
        if (s) { const f = this._arcFlash(s.id); if (ev.arc === 'aft') f.aft = 1; else f.fore = 1; }
        this.burst(ev.x, ev.y, 3, 50, 0.25, 8, [ev.barrier ? '#ffe9a8' : COL.shield]);
        break;
      }
      case 'arcDown': { const s = shipOf(ev.ship); if (s) this.burst(s.x, s.y, 16, 160, 0.4, 9, [COL.shield, '#ffffff']); break; }
      case 'spark': this.burst(ev.x, ev.y, 5, 60, 0.3, 8, ['#fff27a']); break;
      case 'ram': this.burst(ev.x, ev.y, 34, 280, 0.6, 16, ['#ffffff', '#ffe08a', '#ff9d5c']); this.flash(ev.x, ev.y, 80, '#ffffff', 0.25); break;
      case 'collision': case 'crash': case 'bonk': case 'bump':
        this.burst(ev.x, ev.y, ev.boing ? 12 : 8, 90, 0.35, 9, ev.boing ? ['#9fe8ff', '#ffffff'] : ['#cfd6e6', '#ffffff']);
        break;
      case 'warp':
        for (const p of [ev.from, ev.to]) if (p) { this.burst(p.x, p.y, 70, 500, 0.8, 16, ['#9ff3ff', '#ffffff', '#b28dff']); this.flash(p.x, p.y, 220, '#bfe9ff', 0.5); }
        break;
      case 'station': {
        const s = shipOf(ev.ship);
        if (ev.off && s && ev.st) { const p = localToWorld(s, ev.st.lx || 0, ev.st.ly || 0, LW); this.burst(p.x, p.y, 10, 60, 0.6, 10, ['#9ff3ff', '#ffffff']); }
        break;
      }
      case 'respawn': { const p = this.worldRef && this.worldRef.player; if (p) this.flash(p.x, p.y, 120, '#9ff3ff', 0.6); break; }
      case 'implode': this.burst(ev.x, ev.y, 50, 50 + (ev.r || 100) * 2, 0.7, 18, ['#c9a6ff', '#ffffff', '#7a4dff']); this.flash(ev.x, ev.y, (ev.r || 100) * 1.4, '#c9a6ff', 0.4); break;
      case 'wellOpen': this.ring(ev.x, ev.y, ev.r || 150, 24, '#a98bff', 0.6, 12); break;
      case 'kegBoom': case 'mineBoom':
        this.burst(ev.x, ev.y, 34, 60 + (ev.r || 90) * 2.2, 0.6, 16, ['#fff4c2', '#ffb347', '#ff6a3d']);
        this.flash(ev.x, ev.y, (ev.r || 90) * 1.6, '#ffb347', 0.35);
        break;
      case 'kegDrop': case 'kegArm': case 'mineBeep': this.burst(ev.x, ev.y, 3, 30, 0.3, 7, ['#ff5a4a']); break;
      case 'bubblePop': this.burst(ev.x, ev.y, 10, 90, 0.35, 9, [COL.bubble, '#ffffff']); break;
      case 'bubbleSoak': this.burst(ev.x, ev.y, 4, 40, 0.25, 7, [COL.bubble]); break;
      case 'rocketPop': this.burst(ev.x, ev.y, ev.hit ? 14 : 6, 100, 0.35, 10, ['#ffd0f0', '#ffb347', '#ffffff']); break;
      case 'decoyHit': this.burst(ev.x, ev.y, 12, 100, 0.4, 10, ['#fff27a', '#ffffff']); break;
      case 'chain': this._chain(ev.pts); break;
      case 'smoke': this.burst(ev.x, ev.y, 26, 120, 1.2, 30, ['#8f93a8', '#c7ccdc']); break;
      case 'trailLit': this.burst(ev.x, ev.y, 10, 60, 0.5, 12, ['#ff9d3c', '#ffe08a']); break;
      case 'maneuver': {
        const c = MANEUVER_COL[ev.id] || '#ffffff';
        if (ev.id === 'blink' && Number.isFinite(ev.fromX)) {
          this.burst(ev.fromX, ev.fromY, 30, 220, 0.5, 12, [c, '#ffffff']); this.flash(ev.fromX, ev.fromY, 90, c, 0.3);
          this.burst(ev.toX, ev.toY, 30, 220, 0.5, 12, [c, '#ffffff']); this.flash(ev.toX, ev.toY, 90, c, 0.3);
        } else if (ev.id === 'boing') this.ring(ev.x, ev.y, ev.r || 200, 28, c, 0.5, 12);
        else this.burst(ev.x, ev.y, 20, 180, 0.4, 12, [c, '#ffffff']);
        break;
      }
      case 'gadget': {
        const s = shipOf(ev.ship), c = GADGET_COL[ev.id] || '#ffffff';
        if (s) { this.burst(s.x, s.y, 24, 140, 0.5, 12, [c, '#ffffff']); this.flash(s.x, s.y, s.radius * 2.4, c, 0.35); }
        break;
      }
      case 'lastStand': { const s = shipOf(ev.ship); if (s) this.burst(s.x, s.y, 40, 200, 0.8, 14, ['#ffffff', '#ffe9f6']); break; }
      case 'yield': { const s = shipOf(ev.ship); if (s) this.burst(s.x, s.y, 12, 60, 0.8, 10, ['#ffffff']); break; }
      case 'telegraph': { const s = shipOf(ev.ship); if (s) this.burst(s.x, s.y, 8, 60, 0.4, 10, [ev.kind === 'ram' ? '#ff5a4a' : '#ffe27a']); break; }
      case 'install': { const p = this.worldRef && this.worldRef.player; if (p) this.burst(p.x, p.y, 30, 140, 0.6, 12, ['#ffe27a', '#ffffff']); break; }
      default: break;
    }
  }

  _arcFlash(id) {
    let f = this.flashArc.get(id);
    if (!f) { f = { fore: 0, aft: 0 }; this.flashArc.set(id, f); }
    return f;
  }

  _chain(pts) {
    if (!pts || pts.length < 4) return;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const x0 = pts[i], y0 = pts[i + 1], x1 = pts[i + 2], y1 = pts[i + 3];
      const n = Math.min(14, 3 + Math.round(Math.hypot(x1 - x0, y1 - y0) / 30));
      for (let k = 0; k <= n; k++) {
        const t = k / n, j = (rnd() - 0.5) * 18;
        this.puff(x0 + (x1 - x0) * t + j, 6, y0 + (y1 - y0) * t - j, 0, 0, 0, 0.18, 9, k % 3 ? '#b8f0ff' : '#ffffff', 0);
      }
    }
  }

  // ------------------------------------------------------------ ships

  _dropShip(o) {
    this.scene.remove(o.root);
    o.model.traverse((m) => { if (m.userData.own) m.geometry.dispose(); });
    o.fore.material.dispose(); o.aft.material.dispose(); o.bub.material.dispose();
  }

  // What a ship's model depends on, compared field by field each frame (no allocation): model, paint, tech.
  _sig(s, model, out) {
    const t = s.tech || NO_TECH;
    out.model = model; out.paint = this._paint(s);
    out.g = t.gun ? t.gun.id : ''; out.gm = t.gun ? t.gun.mk || 1 : 0;
    out.h = t.heavy ? t.heavy.id : ''; out.hm = t.heavy ? t.heavy.mk || 1 : 0;
    out.d = t.defense ? t.defense.id : ''; out.dm = t.defense ? t.defense.mk || 1 : 0;
    out.v = t.drive ? t.drive.id : ''; out.vm = t.drive ? t.drive.mk || 1 : 0;
    return out;
  }
  _sameSig(a, b) {
    return a.model === b.model && a.paint === b.paint && a.g === b.g && a.gm === b.gm && a.h === b.h && a.hm === b.hm
      && a.d === b.d && a.dm === b.dm && a.v === b.v && a.vm === b.vm;
  }

  _paint(s) {
    if (s.isPlayer) return s.livery && SHIP_COLORS[s.livery] ? s.livery : s.faction && SHIP_COLORS[s.faction] ? s.faction : 'adv';
    if (s.team === 'N' && !s.faction) return 'neutral';
    return SHIP_COLORS[s.faction] ? s.faction : 'neutral';
  }

  _makeShip(s) {
    const model = modelOf(s);
    const built = buildShip({ model, faction: this._paint(s), tech: s.tech });
    const A = built.A;
    const k = (s.radius || A.R0) / A.R0;
    const root = new THREE.Group();
    built.group.scale.setScalar(k * 1.15); // a little larger than the hit circle so ships read well
    root.add(built.group);
    const [dx, dy, dz] = A.dome || [A.R0, A.R0 * 0.4, A.R0];
    const domeMat = () => new THREE.MeshBasicMaterial({ color: COL.shield, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const fore = new THREE.Mesh(GEO.domeFore, domeMat()), aft = new THREE.Mesh(GEO.domeAft, domeMat());
    for (const d of [fore, aft]) { d.scale.set(dx * k * 1.15, Math.max(dy, A.R0 * 0.45) * k, dz * k * 1.15); root.add(d); }
    const bub = new THREE.Mesh(GEO.sph, new THREE.MeshBasicMaterial({ color: COL.bubble, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    bub.scale.setScalar((s.radius || A.R0) * 1.4); bub.visible = false; root.add(bub);
    const flames = [];
    built.group.traverse((c) => { if (c.userData.flame) flames.push(c); });
    const o = { root, model: built.group, engines: built.engines, k, fore, aft, bub, flames, sig: this._sig(s, model, {}), bank: 0, lastA: s.a };
    this.scene.add(root);
    return o;
  }

  _syncShip(s, o, dt, t) {
    o.root.position.set(s.x, 0, s.y);
    let da = s.a - o.lastA; if (da > Math.PI) da -= Math.PI * 2; if (da < -Math.PI) da += Math.PI * 2;
    o.lastA = s.a;
    if (dt > 0) o.bank += (THREE.MathUtils.clamp((da / dt) * 0.25, -0.6, 0.6) - o.bank) * Math.min(1, dt * 6);
    o.model.rotation.set(o.bank, -s.a, 0, 'YXZ');
    o.model.position.y = Math.sin(t * 2 + s.id) * 1.2;
    o.fore.rotation.y = o.aft.rotation.y = -s.a;
    const burst = (s.ramT > 0 ? 1.6 : 0) || (s.afterT > 0 ? 1.4 : 0);
    const th = Math.max(s.thrusting || 0, burst);
    const flick = 0.75 + rnd() * 0.5;
    for (const f of o.flames) { const r = f.userData.flame; f.scale.x = -r * (0.4 + th * 3.2) * flick; f.visible = th > 0.03; }

    // shield half-domes: brightness by charge against the largest an arc can be (80% of capacity)
    const fl = this.flashArc.get(s.id);
    if (fl) { fl.fore = Math.max(0, fl.fore - dt * 4); fl.aft = Math.max(0, fl.aft - dt * 4); }
    let ff, fa;
    if (s.shFore != null) {
      const big = Math.max(1, (s.shCap || s.shCapBase || 1) * (s.oneArc ? 1 : 0.8));
      ff = s.shFore / big; fa = s.oneArc ? ff : (s.shAft || 0) / big;
    } else { ff = fa = s.maxShield > 0 ? s.shield / s.maxShield : 0; } // v1 ships: one pool
    const boost = s.overT > 0 ? 0.12 : 0;
    const op = (f, fx) => (f > 0.01 || fx > 0 ? 0.03 + f * 0.13 + fx * 0.35 + boost : 0);
    o.fore.material.opacity = op(ff, fl ? fl.fore : 0); o.fore.visible = o.fore.material.opacity > 0;
    o.aft.material.opacity = op(fa, fl ? fl.aft : 0); o.aft.visible = o.aft.material.opacity > 0;
    o.fore.material.color.set(s.braceT > 0 ? '#ffd34d' : s.barrier ? '#ffe9a8' : COL.shield);
    o.aft.material.color.copy(o.fore.material.color);

    // statuses on the model
    const bubN = s.bubN || 0;
    o.bub.visible = bubN > 0.05;
    if (o.bub.visible) { o.bub.material.opacity = 0.08 + Math.min(3, bubN) * 0.07; o.bub.scale.setScalar(s.radius * (1.25 + Math.sin(t * 6) * 0.04)); }
    if (s.burnT > 0 && rnd() < 0.6) this.puff(s.x + (rnd() - 0.5) * s.radius, 8, s.y + (rnd() - 0.5) * s.radius, s.vx * 0.5, 40, s.vy * 0.5, 0.5, 14, rnd() < 0.5 ? '#ff8a3d' : '#ffd27a', 0.8);
    if ((s.stunT ?? s.stun) > 0 && rnd() < 0.3) this.puff(s.x, 20, s.y, (rnd() - 0.5) * 60, 40, (rnd() - 0.5) * 60, 0.6, 12, '#fff27a');
    if (s.jamT > 0 && rnd() < 0.3) this.puff(s.x + (rnd() - 0.5) * s.radius * 2, 14, s.y + (rnd() - 0.5) * s.radius * 2, 0, 0, 0, 0.25, 8, '#c7a6ff', 0);
    if (s.patchT > 0 && rnd() < 0.4) this.puff(s.x + (rnd() - 0.5) * s.radius, 10, s.y + (rnd() - 0.5) * s.radius, 0, 30, 0, 0.5, 9, '#8dffa8');
    if (s.tele && rnd() < 0.5) {
      const p = localToWorld(s, s.radius * 1.1, 0, LW);
      this.puff(p.x, 6, p.y, (rnd() - 0.5) * 40, 10, (rnd() - 0.5) * 40, 0.3, 12, s.tele.kind === 'ram' ? '#ff5a4a' : '#ffe27a');
    }
    // engine exhaust and damage smoke
    if (th > 0.05 && o.engines.length && rnd() < th * 0.9) {
      const e = o.engines[(rnd() * o.engines.length) | 0];
      const p = localToWorld(s, e[0] * o.k, e[1] * o.k, LW);
      const ca = Math.cos(s.a), sa = Math.sin(s.a);
      const col = s.ramT > 0 ? '#ffffff' : s.afterT > 0 ? '#ff9d3c' : s.isPlayer ? '#8fe3ff' : '#ffb86b';
      this.puff(p.x, 0, p.y, s.vx - ca * 160 + (rnd() - 0.5) * 30, (rnd() - 0.5) * 20, s.vy - sa * 160 + (rnd() - 0.5) * 30, 0.35, e[2] * o.k * 3.2, col);
    }
    if (s.maxHp && s.hp < s.maxHp * 0.4 && rnd() < 0.25) this.puff(s.x + (rnd() - 0.5) * s.radius, 6, s.y + (rnd() - 0.5) * s.radius, s.vx * 0.5, 30, s.vy * 0.5, 0.9, 16, '#4a4f63', 0.5);
    for (const st of s.stations || []) {
      if (st.offline && rnd() < 0.2) { const p = localToWorld(s, st.lx, st.ly, LW); this.puff(p.x, 8, p.y, (rnd() - 0.5) * 50, 50, (rnd() - 0.5) * 50, 0.4, 7, '#9ff3ff'); }
    }
  }

  // ------------------------------------------------------------ per-frame sync

  sync(w, dt) {
    this.time += dt;
    const t = this.time;
    if (this.worldRef !== w) this.buildWorld(w);
    this.sun.userData.spikes.rotation.z = t * 0.12;
    for (const { p, m } of this.planets) {
      m.position.set(p.x, -p.radius * 0.3, p.y);
      m.rotation.z = Math.sin(t * 0.5 + p.orbitR) * 0.05;
      m.rotation.y = Math.sin(t * 0.31 + p.orbitR) * 0.08;
    }
    for (const { a, m } of this.rocks) { m.position.set(a.x, -a.radius * 0.2, a.y); m.rotation.y += dt * 0.1; }

    // ships (a ship is rebuilt when its model, paint or tech changes)
    const seen = this._seen || (this._seen = new Set());
    seen.clear();
    for (const s of w.ships) {
      if (!s.alive || s.gone) continue;
      seen.add(s.id);
      let o = this.ships.get(s.id);
      const model = modelOf(s);
      if (o && !this._sameSig(o.sig, this._sig(s, model, SIG))) { this._dropShip(o); o = null; }
      if (!o) { o = this._makeShip(s); this.ships.set(s.id, o); }
      this._syncShip(s, o, dt, t);
    }
    for (const [id, o] of this.ships) if (!seen.has(id)) { this._dropShip(o); this.ships.delete(id); this.flashArc.delete(id); }

    this._lists(w, t);
    this._beams(w, t);
    // flashes
    for (const f of this.flashes) {
      if (f.t <= 0) continue;
      f.t -= dt;
      const k = 1 - f.t / f.life;
      f.m.scale.setScalar(f.size * (0.3 + k * 0.9));
      f.m.material.opacity = 0.7 * (1 - k);
      if (f.t <= 0) f.m.visible = false;
    }
    // particles
    const P = this.pPos, C = this.pCol, S = this.pSize;
    for (let i = 0; i < MAX_P; i++) {
      const p = this.parts[i];
      if (p.life <= 0) { C[i * 4 + 3] = 0; S[i] = 0; continue; }
      p.life -= dt;
      const d = Math.max(0, 1 - p.drag * dt);
      p.vx *= d; p.vy *= d; p.vz *= d;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const k = Math.max(0, p.life / p.max);
      P[i * 3] = p.x; P[i * 3 + 1] = p.y; P[i * 3 + 2] = p.z;
      C[i * 4] = p.r; C[i * 4 + 1] = p.g; C[i * 4 + 2] = p.b; C[i * 4 + 3] = k;
      S[i] = p.size * (0.5 + 0.5 * k);
    }
    const g = this.pMesh.geometry;
    g.attributes.position.needsUpdate = true; g.attributes.aColor.needsUpdate = true; g.attributes.aSize.needsUpdate = true;
  }

  // One instance: position on the plane, heading a, scale, colour.
  _put(mesh, i, x, y, h, a, sx, sy, sz, col) {
    _e.set(0, -a, 0);
    _m.compose(_v.set(x, h, y), _q.setFromEuler(_e), _s.set(sx, sy, sz));
    mesh.setMatrixAt(i, _m);
    mesh.setColorAt(i, _c.set(col));
  }
  _done(mesh, n) {
    mesh.count = n;
    mesh.visible = n > 0; // an empty list costs no draw call
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  _lists(w, t) {
    const I = this.I;
    let n = 0;
    for (const b of w.shots || []) {
      if (n >= CAP.shots) break;
      const pellet = b.kind === 'pellet';
      const col = b.color || (pellet ? (b.hot ? COL.hot : COL.pellet) : b.player || b.team === 'P' ? COL.boltP : COL.boltE);
      const sz = pellet ? 7 : 26 * Math.min(1.6, 0.8 + (b.mk || 1) * 0.15);
      this._put(I.shots, n++, b.x, b.y, 3, Math.atan2(b.vy, b.vx), sz, pellet ? 4 : 3.2, pellet ? 4 : 3.2, col);
    }
    this._done(I.shots, n);
    n = 0;
    for (const b of w.bubbles || []) {
      if (n >= CAP.bubbles) break;
      const r = 20 * (0.6 + 0.4 * (b.soakMax ? Math.max(0, b.soak) / b.soakMax : 1)) * (1 + Math.sin(t * 9 + b.id) * 0.06);
      this._put(I.bubbles, n++, b.x, b.y, 6, 0, r, r * 0.9, r, b.player || b.team === 'P' ? COL.bubble : '#ff9ec8');
    }
    this._done(I.bubbles, n);
    n = 0;
    for (const r of w.rockets || []) {
      if (n >= CAP.rockets) break;
      const col = r.color || (r.player || r.team === 'P' ? COL.rocketP : COL.rocketE);
      this._put(I.rockets, n++, r.x, r.y, 4, r.a, 14, 4, 4, col);
      if (rnd() < 0.6) this.puff(r.x - Math.cos(r.a) * 9, 3, r.y - Math.sin(r.a) * 9, 0, 0, 0, 0.4, 8, '#ffd9a0');
    }
    this._done(I.rockets, n);
    n = 0;
    for (const tp of w.torps || []) {
      if (n >= CAP.torps) break;
      const k = 9 + Math.sin(t * 14) * 2;
      this._put(I.torps, n++, tp.x, tp.y, 5, 0, k, k, k, COL.torp);
      if (rnd() < 0.7) this.puff(tp.x, 4, tp.y, 0, 0, 0, 0.5, 12, '#a98bff');
    }
    this._done(I.torps, n);
    n = 0;
    for (const wl of w.wells || []) {
      if (n >= CAP.wells) break;
      const left = wl.dur ? Math.max(0, 1 - wl.t / wl.dur) : 1;
      const r = wl.r || 150;
      this._put(I.wellRing, n, wl.x, wl.y, 2, t * 2, r * (0.92 + Math.sin(t * 8) * 0.04), 1, r * (0.92 + Math.sin(t * 8) * 0.04), COL.well);
      const core = 14 + 18 * left;
      this._put(I.wellCore, n, wl.x, wl.y, 3, 0, core, core * 0.5, core, '#0b0618');
      n++;
      if (rnd() < 0.8) { const a = rnd() * Math.PI * 2; this.puff(wl.x + Math.cos(a) * r, 4, wl.y + Math.sin(a) * r, -Math.cos(a) * r * 1.6, 0, -Math.sin(a) * r * 1.6, 0.55, 8, '#a98bff', 0); }
    }
    this._done(I.wellRing, n); this._done(I.wellCore, n);
    n = 0;
    for (const kg of w.kegs || []) {
      if (n >= CAP.kegs) break;
      const blink = (kg.blowT != null && kg.blowT > 0) || (kg.armed && Math.sin(t * 8 + kg.id) > 0.6);
      const col = kg.mine ? (blink ? '#ffffff' : COL.mine) : blink ? '#ffe27a' : kg.armed ? COL.kegArmed : COL.keg;
      const r = kg.mine ? 9 : 7;
      this._put(I.kegs, n++, kg.x, kg.y, 4, kg.mine ? t : 0, r, kg.mine ? r * 1.6 : r * 1.5, r, col);
    }
    this._done(I.kegs, n);
    n = 0;
    for (const f of w.flames || []) {
      if (n >= CAP.flames) break;
      const len = f.len || 200, wid = Math.tan(f.half || 0.3) * len * (0.9 + Math.sin(t * 30) * 0.08);
      this._put(I.flames, n++, f.x, f.y, 5, f.a, len, wid * 0.35, wid, f.wild ? '#ffd27a' : COL.flame);
      if (rnd() < 0.9) {
        const d = len * rnd(), sp = (rnd() - 0.5) * 2 * (f.half || 0.3), a = f.a + sp;
        this.puff(f.x + Math.cos(a) * d, 8, f.y + Math.sin(a) * d, Math.cos(a) * 120, 20, Math.sin(a) * 120, 0.35, 18, rnd() < 0.5 ? '#ff8a3d' : '#ffd27a', 1);
      }
    }
    this._done(I.flames, n);
    n = 0;
    for (const cl of w.clouds || []) {
      if (n >= CAP.clouds) break;
      const fade = cl.dur ? Math.min(1, (cl.dur - cl.t) / 1.5, cl.t / 0.4 + 0.2) : 1;
      const r = (cl.r || 200) * (0.9 + fade * 0.1);
      this._put(I.clouds, n++, cl.x, cl.y, 10, 0, r, r * 0.35, r, COL.cloud);
    }
    this._done(I.clouds, n);
    n = 0;
    for (const d of w.decoys || []) {
      if (n >= CAP.decoys) break;
      const k = 6 + Math.sin(t * 18) * 2.5;
      this._put(I.decoys, n++, d.x, d.y, 3, 0, k, k, k, COL.decoy);
      if (rnd() < 0.4) this.puff(d.x, 3, d.y, (rnd() - 0.5) * 80, (rnd() - 0.5) * 80, (rnd() - 0.5) * 80, 0.4, 8, COL.decoy);
    }
    this._done(I.decoys, n);
    n = 0;
    for (const p of w.puffs || []) {
      if (n >= CAP.puffs) break;
      const left = p.dur ? Math.max(0, 1 - p.t / p.dur) : 1;
      const r = (p.r || 30) * (0.6 + 0.4 * left);
      this._put(I.puffs, n++, p.x, p.y, 4, 0, r, r * 0.5, r, left > 0.5 ? COL.puff : '#ff5a2a');
    }
    this._done(I.puffs, n);
  }

  _beams(w, t) {
    const B = w.beams || [], live = B.n ?? B.length;
    for (let i = 0; i < CAP.beams; i++) {
      const bm = this.beams[i], b = i < live ? B[i] : null;
      bm.core.visible = bm.halo.visible = !!b;
      if (!b) continue;
      const dx = b.x2 - b.x1, dy = b.y2 - b.y1, len = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
      const heat = b.heat || 0, wob = 1 + Math.sin(t * 60 + i) * 0.25;
      const col = b.color || (b.player || b.team === 'P' ? COL.beamP : COL.beamE);
      const thick = (b.seg ? 0.7 : 1) * (1 + heat * 0.6);
      bm.core.position.set((b.x1 + b.x2) / 2, 3, (b.y1 + b.y2) / 2); bm.core.rotation.set(0, -a, 0); bm.core.scale.set(len, 1.4 * thick, 1.4 * thick);
      bm.halo.position.copy(bm.core.position); bm.halo.rotation.copy(bm.core.rotation); bm.halo.scale.set(len, 4.5 * wob * thick, 4.5 * wob * thick);
      bm.halo.material.color.set(col);
      if (b.hit && rnd() < 0.7) this.puff(b.x2, 3, b.y2, (rnd() - 0.5) * 120, rnd() * 60, (rnd() - 0.5) * 120, 0.3, 10, col);
    }
  }

  // ------------------------------------------------------------ views

  beginFrame() {
    this.renderer.info.reset();
    this.renderer.setScissorTest(false);
    this.renderer.clear();
    this.renderer.setScissorTest(true);
  }

  // view: { x, y, w, h } in CSS px (top-left origin) and cam { tx, ty, height, orbit?, shake? }
  renderView(view) {
    const cam = view.camera || (view.camera = new THREE.PerspectiveCamera(46, 1, 20, 40000));
    const c = view.cam;
    cam.aspect = view.w / view.h;
    cam.updateProjectionMatrix();
    const sh = c.shake || 0;
    const jx = (rnd() - 0.5) * sh, jz = (rnd() - 0.5) * sh;
    if (c.orbit != null) {
      const d = c.height;
      cam.position.set(c.tx + Math.cos(c.orbit) * d, d * 0.62, c.ty + Math.sin(c.orbit) * d);
      cam.up.set(0, 1, 0);
      cam.lookAt(c.tx, 0, c.ty);
    } else {
      cam.position.set(c.tx + jx, c.height, c.ty + c.height * 0.62 + jz);
      cam.up.set(0, 1, 0);
      cam.lookAt(c.tx + jx, 0, c.ty + jz);
    }
    cam.updateMatrixWorld();
    this.starGroup.position.set(c.tx * 0.9, 0, c.ty * 0.9);
    this.pMat.uniforms.uScale.value = view.h * 1.1;
    const y = this.h - view.y - view.h;
    this.renderer.setViewport(view.x, y, view.w, view.h);
    this.renderer.setScissor(view.x, y, view.w, view.h);
    this.renderer.render(this.scene, cam);
  }

  // world (x, y[, height]) -> CSS px inside the whole canvas
  project(view, x, y, h = 0, out = {}) {
    _v.set(x, h, y).project(view.camera);
    out.x = view.x + (_v.x * 0.5 + 0.5) * view.w;
    out.y = view.y + (-_v.y * 0.5 + 0.5) * view.h;
    out.ok = _v.z < 1 && _v.z > -1;
    return out;
  }

  // CSS px -> world point on the flight plane
  unproject(view, px, py) {
    const nx = ((px - view.x) / view.w) * 2 - 1, ny = -(((py - view.y) / view.h) * 2 - 1);
    const cam = view.camera;
    if (!cam) return null;
    _v.set(nx, ny, 0.5).unproject(cam).sub(cam.position).normalize();
    if (Math.abs(_v.y) < 1e-4) return null;
    const t = -cam.position.y / _v.y;
    return { x: cam.position.x + _v.x * t, y: cam.position.z + _v.z * t };
  }
}
