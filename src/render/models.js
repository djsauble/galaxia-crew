// Low-poly cartoon models built from primitives (the v1 look until the ship kit lands). Ships point along +X;
// sim (x, y) maps to three (x, 0, y), so hull-local (lx, ly) is model (x, z). Ships are built in their model's
// design units (ANCHORS: guns, engines, sockets, dome) and scaled by radius / R0, so every part sits where the
// sim says it is. Shape by class and archetype; tech is visible as simple parts on the sockets.
import * as THREE from '../../vendor/three.module.min.js';
import { ANCHORS } from '../sim/anchors.js';

const grad = new THREE.DataTexture(new Uint8Array([70, 140, 205, 255]), 4, 1, THREE.RedFormat);
grad.minFilter = grad.magFilter = THREE.NearestFilter;
grad.needsUpdate = true;

const mats = new Map();
export function toon(color, emissive = 0) {
  const key = color + ':' + emissive;
  let m = mats.get(key);
  if (!m) {
    m = new THREE.MeshToonMaterial({ color, gradientMap: grad });
    if (emissive) { m.emissive = new THREE.Color(color); m.emissiveIntensity = emissive; }
    mats.set(key, m);
  }
  return m;
}
const glows = new Map();
export function glow(color, opacity = 1, shared = false) {
  const key = color + ':' + opacity;
  if (shared && glows.has(key)) return glows.get(key);
  const m = new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, blending: opacity < 1 ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: opacity >= 1 });
  if (shared) glows.set(key, m);
  return m;
}

export const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  sph: new THREE.SphereGeometry(1, 18, 14),
  lowSph: new THREE.SphereGeometry(1, 8, 6),
  cylX: new THREE.CylinderGeometry(1, 1, 1, 12).rotateZ(-Math.PI / 2),
  coneX: new THREE.ConeGeometry(1, 1, 12).rotateZ(-Math.PI / 2),
  pyrX: new THREE.ConeGeometry(1, 1, 4).rotateY(Math.PI / 4).rotateZ(-Math.PI / 2),
  cone: new THREE.ConeGeometry(1, 1, 10),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 14),
  rock: new THREE.DodecahedronGeometry(1, 0),
  torus: new THREE.TorusGeometry(1, 0.12, 6, 20),
  ring: new THREE.TorusGeometry(1, 0.018, 4, 64).rotateX(Math.PI / 2), // flat on the flight plane
  disc: new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2),
  // shield half-domes: fore covers +X, aft covers -X (phi runs round +Y)
  domeFore: new THREE.SphereGeometry(1, 18, 10, Math.PI / 2, Math.PI),
  domeAft: new THREE.SphereGeometry(1, 18, 10, -Math.PI / 2, Math.PI),
  // a flame cone: apex at the origin, opening along +X, unit length and unit half-width
  fan: new THREE.ConeGeometry(1, 1, 16, 1, true).rotateZ(Math.PI / 2).translate(0.5, 0, 0),
};

function add(g, geo, mat, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.rotation.set(rx, ry, rz);
  g.add(m);
  return m;
}

function shade(hex, k) {
  const c = new THREE.Color(hex);
  c.multiplyScalar(k);
  return '#' + c.getHexString();
}

export const SHIP_COLORS = {
  men: '#4aa8ff', plush: '#ff7ac8', fantasy: '#6fe36a', pirates: '#ff5a4a', adv: '#ffd34d', neutral: '#aab3c5',
};
// Tech colours by the item's faction (stock plasma is warm white).
const TECH_FACTION = {
  plasma: null, disint: 'men', bubble: 'plush', storm: 'fantasy', scrap: 'pirates',
  singularity: 'men', swarm: 'plush', dragonfire: 'fantasy', kegs: 'pirates',
  aegis: 'men', nanostitch: 'plush', plate: 'fantasy', smoke: 'pirates',
  blink: 'men', springy: 'plush', ram: 'fantasy', boosters: 'pirates',
};
const techCol = (id) => SHIP_COLORS[TECH_FACTION[id]] || '#fff2c2';

// The anchor record a ship is drawn with (v1 hull ids map onto the nearest v2 model while the sim moves over).
const V1_MODEL = { tri: 'fighter', destroyer: '2', dreadnought: '3' };
export function modelOf(s) {
  const f = s.faction && SHIP_COLORS[s.faction] && s.faction !== 'adv' ? s.faction : 'men';
  let id = s.model || s.hullId || 'scout';
  if (!ANCHORS[id]) {
    const v = V1_MODEL[id];
    if (v === '2' || v === '3') id = `${f}${v}`;
    else if (v) id = `${v}_${f}`;
    else if (ANCHORS[`${id}_${f}`]) id = `${id}_${f}`;
    else if (s.cls >= 2 && ANCHORS[`${f}${s.cls}`]) id = `${f}${s.cls}`;
    else id = 'scout_men';
  }
  return id;
}

// desc: { model, faction (paint colour key), tech: { gun, heavy, defense, drive } as { id, mk } | null }
// → { group, engines: [[x, z, r]] in design units, scale (radius / R0 is applied by the caller), A }
export function buildShip(desc) {
  const id = desc.model, A = ANCHORS[id] || ANCHORS.scout_men;
  const g = new THREE.Group();
  const col = SHIP_COLORS[desc.faction] || SHIP_COLORS.neutral;
  const main = toon(col), dark = toon(shade(col, 0.45)), light = toon(shade(col, 1.25));
  const metal = toon('#c9d2e3'), gunM = toon('#3a4156'), glass = toon('#9ff3ff', 0.5);
  const [dx, dy, dz] = A.dome || [A.R0, A.R0 * 0.4, A.R0];
  const L = dx * 0.85, Wd = dz * 0.85, Ht = Math.max(4, dy * 0.55);
  const engines = [];
  const kind = id.split('_')[0];
  const fac = id.includes('_') ? id.split('_')[1] : (id.match(/^(men|plush|fantasy|pirates)/) || [])[1] || desc.faction;

  if (id === 'tricannon') {
    add(g, GEO.sph, main, -2, 0, 0, 20, 9, 19);
    add(g, GEO.sph, dark, -2, -3, 0, 23, 5, 22);
    add(g, GEO.sph, glass, 3, 7, 0, 8, 6, 8);
    add(g, GEO.box, dark, 8, 0.5, 0, 10, 3, 32); // the wing that carries the fan cannons
    add(g, GEO.sph, light, -12, 5, 0, 5, 4, 5);
  } else if (id === 'rustbucket') {
    add(g, GEO.box, main, -2, 0, 0, 40, 10, 22);
    add(g, GEO.pyrX, main, 20, 0, 0, 12, 9, 14);
    add(g, GEO.box, dark, -6, 5, -6, 14, 4, 8); add(g, GEO.box, light, 6, 4, 6, 8, 3, 7); // patches
    add(g, GEO.box, dark, -10, -2, 0, 12, 4, 40);
    add(g, GEO.sph, glass, 6, 6, 0, 5, 3.5, 4);
  } else if (kind === 'scout') {
    add(g, GEO.pyrX, main, 2, 0, 0, L * 1.6, Ht * 1.2, Wd * 0.5);
    add(g, GEO.box, dark, -L * 0.3, -1, 0, L * 0.4, 2.5, Wd * 1.6);
    add(g, GEO.sph, glass, L * 0.15, Ht * 0.6, 0, L * 0.2, Ht * 0.5, Wd * 0.2);
  } else if (kind === 'fighter') {
    add(g, GEO.pyrX, main, 0, 0, 0, L * 1.7, Ht * 1.1, Wd * 0.45);
    add(g, GEO.pyrX, dark, -L * 0.25, -1, 0, L * 0.8, 3, Wd * 1.9);
    add(g, GEO.sph, glass, L * 0.2, Ht * 0.6, 0, L * 0.22, Ht * 0.45, Wd * 0.18);
    if (fac === 'fantasy') add(g, GEO.coneX, metal, L * 0.95, 0, 0, L * 0.4, 3, 3); // the rammer's horn
  } else if (kind === 'bulwark') {
    add(g, GEO.box, main, -L * 0.25, 0, 0, L * 1.1, Ht * 1.2, Wd * 0.7);
    add(g, GEO.box, light, L * 0.55, Ht * 0.2, 0, L * 0.18, Ht * 2.2, Wd * 1.9); // the big front plate it hides behind
    add(g, GEO.sph, glass, -L * 0.1, Ht * 0.9, 0, L * 0.2, Ht * 0.5, Wd * 0.2);
  } else if (kind === 'freighter') {
    add(g, GEO.box, main, 26, 1, 0, 14, 12, 16);
    add(g, GEO.sph, glass, 30, 6, 0, 6, 4, 6);
    const crates = ['#e8c170', '#7fb7be', '#d98880'];
    for (let i = 0; i < 3; i++) add(g, GEO.box, toon(crates[i]), 10 - i * 14, 0, 0, 12, 13, 22);
    add(g, GEO.box, dark, -4, -6, 0, 50, 3, 10);
  } else if (id === 'turret') {
    add(g, GEO.cyl, dark, 0, -2, 0, 14, 4, 14);
    add(g, GEO.sph, main, 0, 2, 0, 10, 6, 10);
  } else if (id === 'outpost') {
    add(g, GEO.torus, main, 0, 0, 0, 52, 52, 40, Math.PI / 2, 0, 0);
    add(g, GEO.cyl, dark, 0, 0, 0, 26, 12, 26);
    add(g, GEO.sph, light, 0, 8, 0, 18, 12, 18);
    for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2; add(g, GEO.box, metal, Math.cos(a) * 26, 0, Math.sin(a) * 26, 30, 3, 4, 0, -a, 0); }
  } else if (id === 'shieldgen') {
    add(g, GEO.cone, dark, 0, 0, 0, 8, 14, 8);
    add(g, GEO.sph, glow('#9ff3ff', 0.9, true), 0, 9, 0, 5, 5, 5);
  } else {
    // class 2 and 3 hulls: a body, a nose, wings and a bridge, flavoured by faction
    const big = (A.cls || 2) >= 3;
    if (fac === 'plush') {
      add(g, GEO.sph, main, -L * 0.1, 0, 0, L * 0.75, Ht * 1.3, Wd * 0.55);
      for (const s of [-1, 1]) add(g, GEO.sph, light, -L * 0.05, Ht * 0.6, s * Wd * 0.62, L * 0.3, Ht * 0.8, Wd * 0.3); // round side pods
    } else if (fac === 'fantasy') {
      add(g, GEO.box, main, -L * 0.1, 0, 0, L * 1.5, Ht * 1.1, Wd * 0.45);
      add(g, GEO.pyrX, main, L * 0.75, 0, 0, L * 0.4, Ht * 1.1, Wd * 0.4);
      for (const s of [-1, 1]) add(g, GEO.cone, metal, L * 0.55, Ht * 1.2, s * Wd * 0.18, 3, 10 * (big ? 1.6 : 1), 3, 0, 0, -0.5); // horns
    } else if (fac === 'pirates') {
      add(g, GEO.box, main, -L * 0.1, 0, 0, L * 1.45, Ht * 1.2, Wd * 0.55);
      add(g, GEO.pyrX, dark, L * 0.75, -1, 0, L * 0.45, Ht, Wd * 0.6);
      for (const s of [-1, 1]) add(g, GEO.pyrX, dark, -L * 0.5, 0, s * Wd * 0.55, L * 0.5, 3, Wd * 0.25); // jagged fins
    } else {
      add(g, GEO.box, main, -L * 0.15, 0, 0, L * 1.3, Ht, Wd * 0.32);
      add(g, GEO.pyrX, main, L * 0.7, 0, 0, L * 0.6, Ht, Wd * 0.3);
    }
    add(g, GEO.box, dark, -L * 0.25, -1, 0, L * 0.4, 3, Wd * 1.95); // wings
    add(g, GEO.sph, glass, L * 0.3, Ht * 0.8, 0, L * 0.16, Ht * 0.6, Wd * 0.12); // bridge
    if (big) add(g, GEO.box, light, -L * 0.35, Ht * 0.9, 0, L * 0.4, Ht * 0.8, Wd * 0.3);
  }

  // guns on their mounts (the tricannon's fan cannons too); the main gun's faction tints the muzzles
  const gun = desc.tech && desc.tech.gun, gmk = gun ? gun.mk || 1 : 1;
  const tip = glow(techCol(gun ? gun.id : 'plasma'), 1, true);
  const barrel = (p, len) => {
    const s = 1 + (gmk - 1) * 0.15;
    add(g, GEO.sph, gunM, p[0], p[1], p[2], 2.6 * s, 2.2 * s, 2.6 * s);
    add(g, GEO.cylX, gunM, p[0] + len / 2, p[1], p[2], len, 1.3 * s, 1.3 * s);
    add(g, GEO.sph, tip, p[0] + len, p[1], p[2], 1.4 * s, 1.4 * s, 1.4 * s);
  };
  for (const p of A.guns || []) barrel(p, id === 'outpost' ? 14 : Math.max(6, A.R0 * 0.35));
  if (A.fan) for (const p of A.fan) barrel([p[0] - 8, p[1], p[2]], 8);

  // engines: a nozzle and a flame cone (scaled by thrust each frame)
  const flameMat = glow('#ffc76b', 1, true);
  for (const e of A.engines || []) {
    const [x, y, z, r] = e;
    add(g, GEO.cylX, gunM, x + 2, y, z, 5, r, r);
    const fl = add(g, GEO.coneX, flameMat, x - r, y, z, -r * 2.6, r * 0.75, r * 0.75);
    fl.userData.flame = r;
    engines.push([x, z, r]);
  }

  // visible tech: a launcher on the heavy socket, a module on the defense socket, pods on the drive sockets, a prow
  const T = desc.tech || {};
  const mkS = (t) => 1 + ((t && t.mk) || 1) * 0.18;
  if (T.heavy && A.heavy) {
    const s = mkS(T.heavy), p = A.heavy;
    add(g, GEO.box, toon(techCol(T.heavy.id)), p[0], p[1] + 1.5 * s, p[2], 7 * s, 3 * s, 5 * s);
    add(g, GEO.cylX, gunM, p[0] + 4 * s, p[1] + 2 * s, p[2], 4 * s, 1.6 * s, 1.6 * s);
  }
  if (T.defense && A.defense) {
    const s = mkS(T.defense), p = A.defense;
    add(g, GEO.sph, toon(techCol(T.defense.id), 0.35), p[0], p[1] + 1, p[2], 4 * s, 2.6 * s, 4 * s);
  }
  if (T.drive && A.drive) {
    const s = mkS(T.drive);
    for (const p of A.drive) add(g, GEO.cylX, toon(techCol(T.drive.id), 0.3), p[0], p[1], p[2], 7 * s, 2.2 * s, 2.2 * s);
  }
  if (T.drive && T.drive.id === 'ram' && A.prow) {
    const p = A.prow, s = mkS(T.drive);
    add(g, GEO.pyrX, metal, p[0] + 3 * s, p[1], p[2], 8 * s, Math.max(3, p[4] * 2) * s, Math.max(4, p[3] * 2.4) * s);
  }
  mergeByMaterial(g);
  return { group: g, engines, A };
}

// Bake a model's static meshes into one mesh per material (a ship costs a handful of draw calls, not dozens).
// Flames stay separate (their scale follows thrust). Merged geometry belongs to the ship: userData.own.
export function mergeByMaterial(g) {
  g.updateMatrix();
  const byMat = new Map();
  for (const m of g.children) {
    if (!m.isMesh || m.userData.flame) continue;
    let list = byMat.get(m.material);
    if (!list) byMat.set(m.material, (list = []));
    list.push(m);
  }
  for (const [mat, list] of byMat) {
    if (list.length < 2) continue;
    const parts = [];
    let n = 0;
    for (const m of list) {
      m.updateMatrix();
      const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      geo.applyMatrix4(m.matrix);
      parts.push(geo);
      n += geo.attributes.position.count;
      g.remove(m);
    }
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
    let o = 0;
    for (const geo of parts) {
      pos.set(geo.attributes.position.array, o * 3);
      if (geo.attributes.normal) nor.set(geo.attributes.normal.array, o * 3);
      o += geo.attributes.position.count;
      geo.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.computeBoundingSphere();
    const mesh = new THREE.Mesh(out, mat);
    mesh.userData.own = true;
    g.add(mesh);
  }
}

// ---------------------------------------------------------------- planets

const FACE_TILT = -1.02; // tip the face up toward the camera

export function buildPlanet(p) {
  const outer = new THREE.Group();
  const g = new THREE.Group();
  outer.add(g);
  g.rotation.x = FACE_TILT;
  const R = p.radius;
  const body = toon(p.color), acc = toon(p.accent), black = toon('#22202a'), white = toon('#ffffff'), pink = toon('#ff9db5');
  add(g, GEO.sph, body, 0, 0, 0, R, R, R);
  // fluff: lumpy tufts all over
  let seed = p.radius * 13 + p.orbitR;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 46; i++) {
    const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const x = s * Math.cos(th), y = u, z = s * Math.sin(th);
    if (z > 0.55 && Math.abs(x) < 0.6 && y > -0.5 && y < 0.6) continue; // keep the face clear
    const r = R * (0.13 + rnd() * 0.1);
    add(g, GEO.lowSph, rnd() < 0.3 ? acc : body, x * R * 0.95, y * R * 0.95, z * R * 0.95, r, r, r);
  }
  const eye = (x, y, r, patch) => {
    if (patch) add(g, GEO.sph, patch, x * R * 1.02, y * R, R * 0.8, R * 0.26, R * 0.3, R * 0.2);
    add(g, GEO.sph, white, x * R, y * R, R * 0.86, r * R, r * R * 1.1, r * R * 0.6);
    add(g, GEO.sph, black, x * R, y * R, R * 0.93, r * R * 0.55, r * R * 0.65, r * R * 0.4);
    add(g, GEO.sph, white, x * R + r * R * 0.2, y * R + r * R * 0.25, R * 0.97, r * R * 0.18, r * R * 0.18, r * R * 0.14);
  };
  const cheeks = () => { add(g, GEO.sph, pink, -0.5 * R, -0.12 * R, 0.8 * R, 0.12 * R, 0.08 * R, 0.06 * R); add(g, GEO.sph, pink, 0.5 * R, -0.12 * R, 0.8 * R, 0.12 * R, 0.08 * R, 0.06 * R); };
  const smile = () => add(g, GEO.torus, black, 0, -0.2 * R, 0.93 * R, 0.13 * R, 0.1 * R, 0.1 * R, 0.2, 0, 0).scale.set(0.13 * R, 0.07 * R, 0.1 * R);
  const a = p.animal;
  if (a === 'cat') {
    add(g, GEO.cone, body, -0.55 * R, 0.85 * R, 0, 0.3 * R, 0.6 * R, 0.22 * R, 0, 0, 0.35);
    add(g, GEO.cone, body, 0.55 * R, 0.85 * R, 0, 0.3 * R, 0.6 * R, 0.22 * R, 0, 0, -0.35);
    add(g, GEO.cone, pink, -0.55 * R, 0.83 * R, 0.06 * R, 0.18 * R, 0.4 * R, 0.16 * R, 0, 0, 0.35);
    add(g, GEO.cone, pink, 0.55 * R, 0.83 * R, 0.06 * R, 0.18 * R, 0.4 * R, 0.16 * R, 0, 0, -0.35);
    eye(-0.3, 0.18, 0.15); eye(0.3, 0.18, 0.15);
    add(g, GEO.sph, pink, 0, -0.02 * R, R, 0.07 * R, 0.05 * R, 0.05 * R);
    for (const s of [-1, 1]) for (const k of [-0.1, 0.05]) add(g, GEO.box, white, s * 0.55 * R, (k - 0.1) * R, 0.82 * R, 0.42 * R, 0.012 * R, 0.012 * R, 0, 0, s * k * 2);
    smile();
  } else if (a === 'bunny') {
    for (const s of [-1, 1]) {
      add(g, GEO.sph, body, s * 0.32 * R, 1.35 * R, 0, 0.17 * R, 0.62 * R, 0.12 * R, 0, 0, -s * 0.16);
      add(g, GEO.sph, pink, s * 0.32 * R, 1.35 * R, 0.07 * R, 0.09 * R, 0.48 * R, 0.08 * R, 0, 0, -s * 0.16);
    }
    eye(-0.28, 0.2, 0.13); eye(0.28, 0.2, 0.13);
    add(g, GEO.sph, pink, 0, 0.0, R, 0.06 * R, 0.05 * R, 0.05 * R);
    add(g, GEO.box, white, 0, -0.2 * R, 0.96 * R, 0.12 * R, 0.14 * R, 0.04 * R);
    cheeks();
  } else if (a === 'bear' || a === 'panda') {
    const earM = a === 'panda' ? black : body;
    for (const s of [-1, 1]) add(g, GEO.sph, earM, s * 0.68 * R, 0.78 * R, 0, 0.28 * R, 0.28 * R, 0.18 * R);
    if (a === 'bear') for (const s of [-1, 1]) add(g, GEO.sph, acc, s * 0.68 * R, 0.78 * R, 0.08 * R, 0.16 * R, 0.16 * R, 0.12 * R);
    eye(-0.3, 0.2, 0.11, a === 'panda' ? black : null); eye(0.3, 0.2, 0.11, a === 'panda' ? black : null);
    add(g, GEO.sph, a === 'panda' ? white : acc, 0, -0.1 * R, 0.86 * R, 0.3 * R, 0.24 * R, 0.22 * R);
    add(g, GEO.sph, black, 0, -0.02 * R, 1.05 * R, 0.09 * R, 0.07 * R, 0.06 * R);
    cheeks();
  } else if (a === 'fox') {
    for (const s of [-1, 1]) {
      add(g, GEO.cone, body, s * 0.6 * R, 0.95 * R, 0, 0.3 * R, 0.8 * R, 0.2 * R, 0, 0, -s * 0.3);
      add(g, GEO.cone, black, s * 0.67 * R, 1.22 * R, 0, 0.14 * R, 0.3 * R, 0.1 * R, 0, 0, -s * 0.3);
    }
    add(g, GEO.sph, acc, 0, -0.25 * R, 0.72 * R, 0.55 * R, 0.4 * R, 0.4 * R);
    eye(-0.3, 0.2, 0.12); eye(0.3, 0.2, 0.12);
    add(g, GEO.sph, black, 0, -0.08 * R, 1.08 * R, 0.08 * R, 0.06 * R, 0.06 * R);
  } else if (a === 'raccoon') {
    for (const s of [-1, 1]) {
      add(g, GEO.sph, body, s * 0.62 * R, 0.82 * R, 0, 0.24 * R, 0.26 * R, 0.16 * R);
      add(g, GEO.sph, acc, s * 0.62 * R, 0.86 * R, 0.07 * R, 0.13 * R, 0.14 * R, 0.1 * R);
    }
    for (const s of [-1, 1]) add(g, GEO.sph, acc, s * 0.34 * R, 0.2 * R, 0.78 * R, 0.3 * R, 0.24 * R, 0.2 * R, 0, 0, s * 0.3); // bandit mask
    eye(-0.3, 0.2, 0.12);
    add(g, GEO.sph, black, 0.3 * R, 0.2 * R, 0.95 * R, 0.16 * R, 0.16 * R, 0.07 * R); // eyepatch, arr
    add(g, GEO.box, black, 0.36 * R, 0.4 * R, 0.86 * R, 0.8 * R, 0.035 * R, 0.035 * R, 0, 0, 0.55);
    add(g, GEO.sph, white, 0, -0.14 * R, 0.86 * R, 0.26 * R, 0.2 * R, 0.2 * R);
    add(g, GEO.sph, black, 0, -0.06 * R, 1.03 * R, 0.08 * R, 0.06 * R, 0.06 * R);
  } else if (a === 'owl') {
    for (const s of [-1, 1]) add(g, GEO.cone, body, s * 0.55 * R, 0.92 * R, 0, 0.2 * R, 0.5 * R, 0.16 * R, 0, 0, -s * 0.55);
    for (const s of [-1, 1]) add(g, GEO.sph, acc, s * 0.32 * R, 0.18 * R, 0.8 * R, 0.3 * R, 0.3 * R, 0.16 * R);
    eye(-0.32, 0.18, 0.19); eye(0.32, 0.18, 0.19);
    add(g, GEO.cone, toon('#ffb02e'), 0, -0.08 * R, 1.0 * R, 0.09 * R, 0.2 * R, 0.09 * R, Math.PI * 0.6, 0, 0);
  }
  return outer;
}

export function buildSun(R) {
  const outer = new THREE.Group();
  const g = new THREE.Group();
  outer.add(g);
  g.rotation.x = FACE_TILT;
  add(g, GEO.sph, new THREE.MeshBasicMaterial({ color: '#ffd84a' }), 0, 0, 0, R, R, R);
  const spikes = new THREE.Group();
  g.add(spikes);
  const sm = new THREE.MeshBasicMaterial({ color: '#ffae2b' });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const len = i % 2 ? R * 0.55 : R * 0.8;
    const m = add(spikes, GEO.cone, sm, Math.cos(a) * (R + len * 0.4), Math.sin(a) * (R + len * 0.4), 0, R * 0.2, len, R * 0.14);
    m.rotation.z = a - Math.PI / 2;
  }
  const black = new THREE.MeshBasicMaterial({ color: '#2a2233' });
  // cool sunglasses + grin
  add(g, GEO.box, black, -0.33 * R, 0.18 * R, 0.9 * R, 0.4 * R, 0.24 * R, 0.1 * R);
  add(g, GEO.box, black, 0.33 * R, 0.18 * R, 0.9 * R, 0.4 * R, 0.24 * R, 0.1 * R);
  add(g, GEO.box, black, 0, 0.24 * R, 0.93 * R, 0.4 * R, 0.05 * R, 0.06 * R);
  const sm2 = add(g, GEO.torus, black, 0, -0.18 * R, 0.9 * R, 1, 1, 1, 0, 0, 0);
  sm2.scale.set(0.28 * R, 0.16 * R, 0.2 * R);
  add(g, GEO.box, new THREE.MeshBasicMaterial({ color: '#ffd84a' }), 0, -0.05 * R, 0.95 * R, 0.8 * R, 0.24 * R, 0.2 * R);
  outer.userData.spikes = spikes;
  return outer;
}
