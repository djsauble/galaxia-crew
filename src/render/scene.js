// three.js scene: keeps meshes in sync with the sim world and renders one camera per split-screen view.
import * as THREE from '../../vendor/three.module.min.js';
import { GEO, toon, glow, buildShip, buildPlanet, buildSun } from './models.js';
import { localToWorld } from '../sim/util.js';
import { SUN } from '../sim/data.js';

const MAX_P = 2600, MAX_SHOTS = 512, MAX_MISS = 64, MAX_DECOY = 16, MAX_BEAM = 12, MAX_FLASH = 14;
const _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _c = new THREE.Color();
const _e = new THREE.Euler();

export class Scene3D {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor('#070a1a');
    this.renderer.autoClear = false;
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.AmbientLight('#8fa0d8', 1.25));
    const sunL = new THREE.DirectionalLight('#fff2d8', 2.2);
    sunL.position.set(-0.4, 1, 0.7);
    this.scene.add(sunL);
    this.ships = new Map();
    this.time = 0;
    this.worldRef = null;
    this._stars();
    this._particles();
    this._pools();
  }

  resize(w, h, dpr) {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.w = w; this.h = h;
  }

  // ------------------------------------------------------------ static scenery

  _stars() {
    const g = (this.starGroup = new THREE.Group());
    const n = 2000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() * 2 - 1) * 7000; pos[i * 3 + 1] = -1200 - Math.random() * 3800; pos[i * 3 + 2] = (Math.random() * 2 - 1) * 7000;
      const t = Math.random();
      _c.setHSL(t < 0.2 ? 0.08 : t < 0.5 ? 0.6 : 0.75, 0.6, 0.6 + Math.random() * 0.35);
      col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 2.1, sizeAttenuation: false, vertexColors: true, depthWrite: false }));
    pts.frustumCulled = false;
    g.add(pts);
    // soft nebula blobs
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const cx = cv.getContext('2d');
    const gr = cx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.25)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    cx.fillStyle = gr; cx.fillRect(0, 0, 128, 128);
    this.blobTex = new THREE.CanvasTexture(cv);
    const cols = ['#5b2a9d', '#1f6f8f', '#a02c6e', '#2a3fa8', '#156b5a'];
    for (let i = 0; i < 16; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.blobTex, color: cols[i % cols.length], transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false }));
      sp.position.set((Math.random() * 2 - 1) * 6000, -5200, (Math.random() * 2 - 1) * 6000);
      sp.scale.setScalar(3500 + Math.random() * 3500);
      g.add(sp);
    }
    this.scene.add(g);
  }

  buildWorld(w) {
    if (this.worldGroup) this.scene.remove(this.worldGroup);
    for (const o of this.ships.values()) this.scene.remove(o.root);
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
    const inst = (geo, mat, n) => { const m = new THREE.InstancedMesh(geo, mat, n); m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); s.add(m); return m; };
    this.shotMesh = inst(GEO.box, new THREE.MeshBasicMaterial({ color: '#ffffff' }), MAX_SHOTS);
    this.shotMesh.setColorAt(0, _c.set('#fff'));
    this.missMesh = inst(GEO.coneX, new THREE.MeshBasicMaterial({ color: '#ffffff' }), MAX_MISS);
    this.missMesh.setColorAt(0, _c.set('#fff'));
    this.decoyMesh = inst(GEO.lowSph, new THREE.MeshBasicMaterial({ color: '#fff27a' }), MAX_DECOY);
    this.beams = [];
    for (let i = 0; i < MAX_BEAM; i++) {
      const core = new THREE.Mesh(GEO.cylX, glow('#ffffff', 0.95));
      const halo = new THREE.Mesh(GEO.cylX, glow('#ffffff', 0.35));
      core.visible = halo.visible = false; core.frustumCulled = halo.frustumCulled = false;
      s.add(core, halo);
      this.beams.push({ core, halo });
    }
    this.flashes = [];
    for (let i = 0; i < MAX_FLASH; i++) {
      const m = new THREE.Mesh(GEO.lowSph, glow('#ffd9a0', 0.6));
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
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.3) * 1.2, sp = speed * (0.25 + Math.random());
      this.puff(x, y, z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp * 0.6, Math.sin(a) * Math.cos(e) * sp, life * (0.5 + Math.random() * 0.8), size * (0.5 + Math.random()), colors[i % colors.length], 1.4);
    }
  }

  flash(x, z, size, color = '#ffd9a0', life = 0.35) {
    const f = this.flashes.find((k) => k.t <= 0) || this.flashes[0];
    f.t = f.life = life; f.size = size; f.m.position.set(x, 4, z); f.m.material.color.set(color); f.m.visible = true;
  }

  // ------------------------------------------------------------ events from the sim

  event(ev) {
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
        const o = this.ships.get(ev.ship.id);
        if (o) o.shieldFlash = 1;
        this.burst(ev.x, ev.y, 2, 50, 0.25, 8, [ev.ship.shieldMode === 'E' ? '#6fd3ff' : '#ffb347']);
        break;
      }
      case 'spark': this.burst(ev.x, ev.y, 5, 60, 0.3, 8, ['#fff27a']); break;
      case 'ram': this.burst(ev.x, ev.y, 30, 260, 0.6, 16, ['#ffffff', '#ffe08a', '#ff9d5c']); this.flash(ev.x, ev.y, 70, '#ffffff', 0.25); break;
      case 'bump': this.burst(ev.x, ev.y, 8, 90, 0.35, 9, ['#cfd6e6', '#ffffff']); break;
      case 'warp':
        for (const p of [ev.from, ev.to]) { this.burst(p.x, p.y, 70, 500, 0.8, 16, ['#9ff3ff', '#ffffff', '#b28dff']); this.flash(p.x, p.y, 220, '#bfe9ff', 0.5); }
        break;
      case 'station': if (ev.off) { const p = localToWorld(ev.ship, ev.st.lx, ev.st.ly); this.burst(p.x, p.y, 10, 60, 0.6, 10, ['#9ff3ff', '#ffffff']); } break;
      case 'respawn': { const p = this.worldRef.player; this.flash(p.x, p.y, 120, '#9ff3ff', 0.6); break; }
      default: break;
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
      m.rotation.z = Math.sin(t * 0.5 + p.orbitR) * 0.05; // gentle wobble
      m.rotation.y = Math.sin(t * 0.31 + p.orbitR) * 0.08;
    }
    for (const { a, m } of this.rocks) { m.position.set(a.x, -a.radius * 0.2, a.y); m.rotation.y += dt * 0.1; }

    // ships
    const seen = new Set();
    for (const s of w.ships) {
      if (!s.alive) continue;
      seen.add(s.id);
      let o = this.ships.get(s.id);
      if (!o || o.hullId !== s.hullId) {
        if (o) this.scene.remove(o.root);
        const built = buildShip(s.hullId, s.faction, s.scale);
        const root = new THREE.Group();
        built.group.scale.multiplyScalar(1.25); // drawn a little larger than the hit circle so ships read well
        root.add(built.group);
        const shield = new THREE.Mesh(GEO.sph, new THREE.MeshBasicMaterial({ color: '#6fd3ff', transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false }));
        shield.scale.set(s.radius * 1.25, s.radius * 0.8, s.radius * 1.25);
        root.add(shield);
        const flames = [];
        built.group.traverse((c) => { if (c.userData.flame) flames.push(c); });
        o = { root, model: built.group, engines: built.engines, shield, flames, hullId: s.hullId, shieldFlash: 0, bank: 0, lastA: s.a };
        this.ships.set(s.id, o);
        this.scene.add(root);
      }
      o.root.position.set(s.x, 0, s.y);
      let da = s.a - o.lastA; if (da > Math.PI) da -= Math.PI * 2; if (da < -Math.PI) da += Math.PI * 2;
      o.lastA = s.a;
      o.bank += (THREE.MathUtils.clamp((da / Math.max(dt, 0.001)) * 0.25, -0.6, 0.6) - o.bank) * Math.min(1, dt * 6);
      o.model.rotation.set(o.bank, -s.a, 0, 'YXZ');
      o.model.position.y = Math.sin(t * 2 + s.id) * 1.2;
      const flick = 0.75 + Math.random() * 0.5;
      const th = Math.max(s.thrusting, s.ramT > 0 ? 1.6 : 0);
      for (const f of o.flames) { const r = f.userData.flame; f.scale.x = -r * (0.4 + th * 3.2) * flick; f.visible = th > 0.03; }
      // shield bubble
      const sh = s.maxShield > 0 ? s.shield / s.maxShield : 0;
      o.shieldFlash = Math.max(0, o.shieldFlash - dt * 3);
      o.shield.visible = sh > 0.02 || o.shieldFlash > 0;
      o.shield.material.opacity = 0.05 + sh * 0.09 + o.shieldFlash * 0.4;
      o.shield.material.color.set(s.shieldMode === 'E' ? '#6fd3ff' : '#ffa94d');
      // engine exhaust + damage smoke
      if (th > 0.05 && Math.random() < th * 0.9) {
        const e = o.engines[(Math.random() * o.engines.length) | 0];
        const p = localToWorld(s, e[0] * s.scale, e[1] * s.scale);
        const ca = Math.cos(s.a), sa = Math.sin(s.a);
        this.puff(p.x, 0, p.y, s.vx - ca * 160 + (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 20, s.vy - sa * 160 + (Math.random() - 0.5) * 30, 0.35, e[2] * 3.2, s.ramT > 0 ? '#ffffff' : s.isPlayer ? '#8fe3ff' : '#ffb86b');
      }
      if (s.hp < s.maxHp * 0.4 && Math.random() < 0.25) this.puff(s.x + (Math.random() - 0.5) * s.radius, 6, s.y + (Math.random() - 0.5) * s.radius, s.vx * 0.5, 30, s.vy * 0.5, 0.9, 16, '#4a4f63', 0.5);
      if (s.stun > 0 && Math.random() < 0.3) this.puff(s.x, 20, s.y, (Math.random() - 0.5) * 60, 40, (Math.random() - 0.5) * 60, 0.6, 12, '#fff27a');
      for (const st of s.stations) {
        if (st.offline && Math.random() < 0.2) { const p = localToWorld(s, st.lx, st.ly); this.puff(p.x, 8, p.y, (Math.random() - 0.5) * 50, 50, (Math.random() - 0.5) * 50, 0.4, 7, '#9ff3ff'); }
      }
    }
    for (const [id, o] of this.ships) if (!seen.has(id)) { this.scene.remove(o.root); this.ships.delete(id); }

    // bolts
    let n = 0;
    for (const b of w.shots) {
      if (n >= MAX_SHOTS) break;
      _e.set(0, -Math.atan2(b.vy, b.vx), 0);
      _m.compose(_v.set(b.x, 3, b.y), _q.setFromEuler(_e), _s.set(26, 3.2, 3.2));
      this.shotMesh.setMatrixAt(n, _m); this.shotMesh.setColorAt(n, _c.set(b.color)); n++;
    }
    this.shotMesh.count = n; this.shotMesh.instanceMatrix.needsUpdate = true; if (this.shotMesh.instanceColor) this.shotMesh.instanceColor.needsUpdate = true;
    n = 0;
    for (const m of w.missiles) {
      if (n >= MAX_MISS) break;
      _e.set(0, -m.a, 0);
      _m.compose(_v.set(m.x, 3, m.y), _q.setFromEuler(_e), _s.set(18, 4.5, 4.5));
      this.missMesh.setMatrixAt(n, _m); this.missMesh.setColorAt(n, _c.set(m.color)); n++;
      this.puff(m.x - Math.cos(m.a) * 10, 3, m.y - Math.sin(m.a) * 10, 0, 0, 0, 0.45, 9, '#ffd9a0');
    }
    this.missMesh.count = n; this.missMesh.instanceMatrix.needsUpdate = true; if (this.missMesh.instanceColor) this.missMesh.instanceColor.needsUpdate = true;
    n = 0;
    for (const d of w.decoys) {
      if (n >= MAX_DECOY) break;
      const k = 5 + Math.sin(t * 18) * 2.5;
      _m.compose(_v.set(d.x, 3, d.y), _q.identity(), _s.set(k, k, k));
      this.decoyMesh.setMatrixAt(n++, _m);
      if (Math.random() < 0.4) this.puff(d.x, 3, d.y, (Math.random() - 0.5) * 80, (Math.random() - 0.5) * 80, (Math.random() - 0.5) * 80, 0.4, 8, '#fff27a');
    }
    this.decoyMesh.count = n; this.decoyMesh.instanceMatrix.needsUpdate = true;
    // beams
    for (let i = 0; i < MAX_BEAM; i++) {
      const bm = this.beams[i], b = w.beams[i];
      bm.core.visible = bm.halo.visible = !!b;
      if (!b) continue;
      const dx = b.x2 - b.x1, dy = b.y2 - b.y1, len = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
      const wob = 1 + Math.sin(t * 60 + i) * 0.25;
      for (const [mesh, r] of [[bm.core, 1.4], [bm.halo, 4.5 * wob]]) {
        mesh.position.set((b.x1 + b.x2) / 2, 3, (b.y1 + b.y2) / 2); mesh.rotation.y = -a; mesh.scale.set(len, r, r);
      }
      bm.core.material.color.set('#ffffff'); bm.halo.material.color.set(b.color);
      if (b.hit && Math.random() < 0.7) this.puff(b.x2, 3, b.y2, (Math.random() - 0.5) * 120, Math.random() * 60, (Math.random() - 0.5) * 120, 0.3, 10, b.color);
    }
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

  // ------------------------------------------------------------ views

  beginFrame() {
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
    const jx = (Math.random() - 0.5) * sh, jz = (Math.random() - 0.5) * sh;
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
