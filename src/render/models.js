// Low-poly cartoon models built from primitives. Ships point along +X; sim (x, y) maps to three (x, 0, y).
import * as THREE from '../../vendor/three.module.min.js';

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
export function glow(color, opacity = 1) {
  return new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, blending: opacity < 1 ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: opacity >= 1 });
}

export const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  sph: new THREE.SphereGeometry(1, 18, 14),
  lowSph: new THREE.SphereGeometry(1, 8, 6),
  cylX: new THREE.CylinderGeometry(1, 1, 1, 12).rotateZ(-Math.PI / 2),
  coneX: new THREE.ConeGeometry(1, 1, 12).rotateZ(-Math.PI / 2),
  pyrX: new THREE.ConeGeometry(1, 1, 4).rotateY(Math.PI / 4).rotateZ(-Math.PI / 2),
  cone: new THREE.ConeGeometry(1, 1, 10),
  rock: new THREE.DodecahedronGeometry(1, 0),
  torus: new THREE.TorusGeometry(1, 0.12, 6, 20),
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
  men: '#4aa8ff', plush: '#ff7ac8', fantasy: '#6fe36a', pirates: '#ff5a4a', adv: '#ffd34d',
};

// Returns { group, engines: [[x, z, size]...] } in hull-local units.
export function buildShip(hullId, faction, scale = 1) {
  const g = new THREE.Group();
  const col = SHIP_COLORS[faction] || '#cccccc';
  const main = toon(col), dark = toon(shade(col, 0.45)), light = toon(shade(col, 1.25));
  const metal = toon('#c9d2e3'), gun = toon('#3a4156'), glass = toon('#9ff3ff', 0.5);
  const engines = [];
  const eng = (x, z, r, len = 8) => {
    add(g, GEO.cylX, gun, x, 0, z, len, r, r);
    const fl = add(g, GEO.coneX, glow('#ffc76b'), x - len / 2 - r, 0, z, -r * 2.6, r * 0.75, r * 0.75);
    fl.userData.flame = r;
    engines.push([x - len / 2, z, r]);
  };
  const pod = (x, z, len = 12, r = 2.4) => { add(g, GEO.cylX, gun, x, 2, z, len, r, r); add(g, GEO.sph, metal, x - len * 0.35, 2, z, r * 1.5, r * 1.5, r * 1.5); };

  if (hullId === 'destroyer') {
    add(g, GEO.box, main, -4, 0, 0, 36, 9, 17);
    add(g, GEO.pyrX, main, 25, 0, 0, 24, 9, 12);
    add(g, GEO.coneX, metal, 41, 0, 0, 16, 2.8, 2.8); // ram
    add(g, GEO.box, dark, 5, -1, 0, 12, 5, 40); // front wings
    add(g, GEO.box, dark, -12, -1, 0, 10, 5, 46); // rear wings
    pod(8, -17); pod(8, 17); pod(-9, -21); pod(-9, 21);
    add(g, GEO.sph, glass, 14, 5, 0, 7, 4, 5); // helm
    add(g, GEO.sph, light, -10, 6, -4.5, 5, 5, 5); add(g, GEO.sph, light, -10, 6, 4.5, 5, 5, 5); // fuel + storage
    eng(-25, -6, 3.6); eng(-25, 0, 3.6); eng(-25, 6, 3.6);
  } else if (hullId === 'dreadnought') {
    add(g, GEO.box, main, -10, 0, 0, 80, 14, 30);
    add(g, GEO.pyrX, main, 48, 0, 0, 38, 14, 21);
    add(g, GEO.pyrX, metal, 58, -2, 0, 24, 6, 26); // ram chevron
    add(g, GEO.box, dark, -14, 9, 0, 26, 8, 18); // stores / engineering castle
    add(g, GEO.box, light, -14, 15, 0, 14, 5, 10);
    for (const z of [-10, 0, 10]) add(g, GEO.box, dark, -24 + z * 0, 14, z * 0.8, 3, 4, 3);
    add(g, GEO.sph, glass, 36, 8, 0, 9, 5, 7); // helm
    add(g, GEO.box, dark, 6, -2, 0, 14, 6, 56); add(g, GEO.box, dark, -24, -2, 0, 14, 6, 56);
    pod(8, -26, 16, 3.2); pod(8, 26, 16, 3.2); pod(-22, -26, 16, 3.2); pod(-22, 26, 16, 3.2); pod(28, 0, 16, 3.2);
    eng(-54, -10, 5.5, 12); eng(-54, 0, 5.5, 12); eng(-54, 10, 5.5, 12);
  } else if (hullId === 'tricannon') {
    add(g, GEO.sph, main, -2, 0, 0, 20, 9, 19);
    add(g, GEO.sph, dark, -2, -3, 0, 23, 5, 22);
    add(g, GEO.sph, glass, 3, 7, 0, 8, 6, 8); // command center
    add(g, GEO.cylX, gun, 20, 1, 0, 16, 2.6, 2.6); add(g, GEO.cylX, gun, 15, 1, -11, 14, 2.4, 2.4); add(g, GEO.cylX, gun, 15, 1, 11, 14, 2.4, 2.4);
    add(g, GEO.sph, light, -12, 5, 0, 5, 4, 5); // stores / energy
    eng(-20, 0, 5.5, 8);
  } else if (hullId === 'scout') {
    add(g, GEO.pyrX, main, 2, 0, 0, 26, 5, 7);
    add(g, GEO.box, dark, -5, -1, 0, 7, 2.5, 22);
    add(g, GEO.sph, glass, 2, 3, 0, 4, 2.5, 3);
    eng(-9, 0, 2.6, 5);
  } else if (hullId === 'freighter') {
    add(g, GEO.box, main, 26, 1, 0, 14, 12, 16);
    add(g, GEO.sph, glass, 30, 6, 0, 6, 4, 6);
    const crates = ['#e8c170', '#7fb7be', '#d98880'];
    for (let i = 0; i < 3; i++) add(g, GEO.box, toon(crates[i]), 10 - i * 14, 0, 0, 12, 13, 22);
    add(g, GEO.box, dark, -4, -6, 0, 50, 3, 10);
    eng(-32, -7, 4, 8); eng(-32, 7, 4, 8);
  }
  g.scale.setScalar(scale);
  return { group: g, engines };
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
