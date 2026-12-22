// ANCHORS: pure data, no imports. Hull-local design units: x forward, y up, z starboard (sim y).
// R0 = design radius (the hit radius the hull was drawn for); m = module scale; cls = hull class (0 = small craft / structure).
// guns[i] = [x, y, z] turret mounts: exactly K of them (K = 1, 2, 4 barrels for class 1, 2, 3; small craft 1).  heavy / stern / defense = [x, y, z].  flank[i] = [x, y, z, nx, nz] pad centre + outward normal
// (order: front-starboard, front-port, rear-starboard, rear-port).  drive = [starboard, port] as [x, y, z].  prow = [x, y, z, halfWidth, halfHeight].
// engines[i] = [x, y, z, r].  stations = sim station points as [x, z].  dome = shield ellipsoid semi-axes [x, y, z].  smoke = damage smoke points.
const st = (helm, engine, reactor, guns, heavy) => ({ helm, engine, reactor, guns, heavy });
export const ANCHORS = {
  tricannon: { R0: 26, cls: 1, m: 1, guns: [[21, 4.6, 0]], fan: [[25.8, 0.6, -15.5], [25.8, 0.6, 15.5]], // fan = muzzles of the two fixed wing cannons [port, starboard]; the sim's fanMounts are [fan[0], guns[0], fan[1]]
    heavy: [-6, 7.3, 0], stern: [-23, 6.0, 0], defense: [-15.5, 7.8, 0],
    flank: [[-2, 0.1, 25.5, 0, 1], [-2, 0.1, -25.5, 0, -1], [-14, 0.1, 21.4, -0.55, 0.84], [-14, 0.1, -21.4, -0.55, -0.84]],
    drive: [[-22, 0.2, 9.5], [-22, 0.2, -9.5]], prow: [25.6, 0, 0, 4.5, 2.2], engines: [[-27.5, 0.2, 0, 5.6]],
    stations: st([5, 0], [-24, 0], [-12, 0], [21, 0], [-6, 0]), dome: [32, 14, 28], smoke: [[-10, 5, 6], [8, 3, -14], [-20, 4, -4]] },
  rustbucket: { R0: 28, cls: 1, m: 1, guns: [[14, 5.6, 2]],
    heavy: [-9, 7.0, 1], stern: [-19, 5.6, 1], defense: [3, 6.0, -7.5],
    flank: [[12, 0.2, 11.8, 0, 1], [14, 0.2, -11.2, 0, -1], [-12, 0, 13.0, 0, 1], [-18, 0, -11.4, 0, -1]],
    drive: [[-22, 0.5, 12], [-22, 0.5, -12.5]], prow: [27, -0.5, 0, 4.5, 2.6], engines: [[-26, 0.5, 3, 5.4], [-24.5, -0.5, -7.5, 3.0], [-15.5, 0, -19, 2.1]],
    stations: st([4, 3], [-24, 2], [-14, -4], [14, 2], [-9, 1]), dome: [34, 16, 26], smoke: [[-6, 6, -6], [16, 5, 0], [-18, 5, 4]] },
  men2: { R0: 36, cls: 2, m: 1.25, guns: [[-4, 2.6, -14], [-4, 2.6, 14]],
    heavy: [-7, 6.9, 0], stern: [-32, 5.4, 0], defense: [-19, 6.9, 0],
    flank: [[14, 0.3, 6.4, 0, 1], [14, 0.3, -6.4, 0, -1], [-12, 0.8, 34.2, 0, 1], [-12, 0.8, -34.2, 0, -1]],
    drive: [[-31, 0, 9.5], [-31, 0, -9.5]], prow: [44, 0, 0, 1.6, 1.4], engines: [[-38, 0, 3.7, 3.3], [-38, 0, -3.7, 3.3], [-27.5, 0.8, 31, 1.9], [-27.5, 0.8, -31, 1.9]],
    stations: st([15, 0], [-34, 0], [-19, 0], [-4, 14], [-7, 0]), dome: [54, 16, 36], smoke: [[-12, 5, 0], [4, 4, -3], [-10, 3, 20]] },
  plush2: { R0: 36, cls: 2, m: 1.25, guns: [[4, 6.2, -27.5], [4, 6.2, 27.5]],
    heavy: [0, 13.8, 0], stern: [-26, 8.4, 0], defense: [-18, 11.4, 0],
    flank: [[9, -1, 34.3, 0, 1], [9, -1, -34.3, 0, -1], [-5, -1, 34.3, 0, 1], [-5, -1, -34.3, 0, -1]],
    drive: [[-22, -1, 21.5], [-22, -1, -21.5]], prow: [34.9, 1.2, 0, 3.4, 2.6], engines: [[-38.5, 0, 0, 4.2], [-32.5, 0, 12.5, 3.4], [-32.5, 0, -12.5, 3.4]],
    stations: st([26, 0], [-33, 0], [-13, 0], [4, 27.5], [0, 0]), dome: [41, 17, 37], smoke: [[-8, 12, 8], [14, 10, -10], [-22, 9, -4]] },
  fantasy2: { R0: 36, cls: 2, m: 1.25, guns: [[-3, 9.6, -17], [-3, 9.6, 17]],
    heavy: [13, 6.95, 0], stern: [-33, 5.6, 0], defense: [-11, 6.4, 0],
    flank: [[20, 2.4, 9.2, 0, 1], [20, 2.4, -9.2, 0, -1], [-24, 2.4, 10, 0, 1], [-24, 2.4, -10, 0, -1]],
    drive: [[-31, -0.4, 10.5], [-31, -0.4, -10.5]], prow: [38, 1.5, 0, 2.4, 2.6], engines: [[-36, -0.4, 5, 3.6], [-36, -0.4, -5, 3.6]],
    stations: st([31, 0], [-35, 0], [2, 0], [-3, 17], [13, 0]), dome: [43, 18, 47], smoke: [[6, 6, 4], [-16, 6, -4], [20, 6, 0]] },
  pirates2: { R0: 36, cls: 2, m: 1.25, guns: [[27, 6.9, 5], [-14, 7.6, 21]],
    heavy: [8, 7.85, 1], stern: [-31, 6.0, -3], defense: [-6, 7.2, 8],
    flank: [[22, 0.3, 16.8, 0, 1], [22, 0.3, -16.8, 0, -1], [-16, 0, 28.5, 0, 1], [-18, 0, -22.4, 0, -1]],
    drive: [[-28, 7.6, 21], [-27, 5.0, -17.5]], prow: [38, -0.6, 0, 9, 3.6], engines: [[-36, 0, 21, 5.6], [-33.5, 0, -17.5, 3.6], [-36.5, 0, 0, 4.6]],
    stations: st([-6, -5], [-34, 0], [-18, 0], [27, 5], [8, 1]), dome: [44, 18, 30], smoke: [[-14, 7, 2], [20, 7, 8], [-10, 7, 20]] },
  men3: { R0: 58, cls: 3, m: 1.7, guns: [[20.3, 4.6, -33.7], [20.3, 4.6, 33.7], [-36.3, 4.6, -33.7], [-36.3, 4.6, 33.7]],
    heavy: [12, 12.5, 0], stern: [-60, 8.6, 0], defense: [-48, 10.4, 0],
    flank: [[4.4, 0, 46.2, 0.26, 0.97], [4.4, 0, -46.2, 0.26, -0.97], [-20.4, 0, 46.2, -0.26, 0.97], [-20.4, 0, -46.2, -0.26, -0.97]],
    drive: [[-48, 3.9, 18.6], [-48, 3.9, -18.6]], prow: [78, 0, 0, 2.0, 1.8], engines: [[-69, 0, 0, 6.6], [-66, 0, 9.5, 5], [-66, 0, -9.5, 5]],
    stations: st([44, 0], [-62, 0], [-10, 0], [20.3, 33.7], [12, 0]), dome: [94, 24, 50], smoke: [[-24, 11, 0], [24, 8, 4], [-8, 3, -30]] },
  plush3: { R0: 58, cls: 3, m: 1.7, guns: [[22, 9.6, -50], [22, 9.6, 50], [44, 9.4, -50], [44, 9.4, 50]],
    heavy: [6, 20, 0], stern: [-50, 11.5, 0], defense: [-36, 14.6, 0],
    flank: [[20, 0, 59.5, 0, 1], [20, 0, -59.5, 0, -1], [42, 0, 59.5, 0, 1], [42, 0, -59.5, 0, -1]],
    drive: [[-44, 0, 32], [-44, 0, -32]], prow: [54.7, 2.6, 0, 3.2, 2.6], engines: [[-63, 0, 0, 6.4], [-52.5, 0, 21, 5.2], [-52.5, 0, -21, 5.2]],
    stations: st([42, 0], [-56, 0], [-18, 0], [22, 50], [6, 0]), dome: [78, 26, 63], smoke: [[-4, 18, 14], [-26, 16, -12], [30, 10, 44]] },
  fantasy3: { R0: 58, cls: 3, m: 1.7, guns: [[28, 10.4, -12], [28, 10.4, 12], [-14, 11.8, -25.5], [-14, 11.8, 25.5]],
    heavy: [44, 9.5, 0], stern: [-58, 9.8, 0], defense: [-32, 12, -15],
    flank: [[4, 1, 29.8, 0, 1], [4, 1, -29.8, 0, -1], [-10, 1, 30.3, 0, 1], [-10, 1, -30.3, 0, -1]],
    drive: [[-60, 6, 23.5], [-60, 6, -23.5]], prow: [68, 0.5, 0, 4, 4.5], engines: [[-66, 0, 8, 7], [-66, 0, -8, 7], [-64, 0, 22, 5], [-64, 0, -22, 5]],
    stations: st([17, 0], [-62, 0], [-8, 0], [28, 12], [44, 0]), dome: [72, 30, 68], smoke: [[34, 11, 6], [-40, 12, 14], [0, 12, -27]] },
  pirates3: { R0: 58, cls: 3, m: 1.7, guns: [[36, 5.4, -45], [36, 5.4, 45], [42, 5.0, -28], [42, 5.0, 28]],
    heavy: [4, 13.25, 0], stern: [-52, 12.4, 0], defense: [-36, 16.2, 0],
    flank: [[-2, 0.5, 26.6, 0, 1], [-2, 0.5, -26.6, 0, -1], [-24, 1.5, 25.8, 0, 1], [-24, 1.5, -25.8, 0, -1]],
    drive: [[-48, 4.4, 30], [-48, 4.4, -30]], prow: [31, 0, 0, 5, 5], engines: [[-62, 1.5, 0, 6.2], [-54.5, -1, 13, 5], [-54.5, -1, -13, 5]],
    stations: st([-22, 0], [-58, 0], [-8, 0], [42, 28], [4, 0]), dome: [76, 26, 55], smoke: [[-14, 15, 8], [-40, 14, -8], [30, 5, 30]] },
  // ---- small craft and structures: gun mounts only (no heavy / defense / drive sockets). fighter_fantasy rams, so it has a prow.
  // Scouts and fighters take their stations from the fractions in stationsOf(); structures list only the stations they have.
  scout_men: { R0: 15, cls: 0, m: 0.6, guns: [[-3.5, 2.7, 0]], engines: [[-14, 0, 0, 2.0]], dome: [19, 7, 13] },
  scout_plush: { R0: 15, cls: 0, m: 0.6, guns: [[-1, 7.2, 0]], engines: [[-15.5, 0, 0, 2.2]], dome: [18, 10, 16] },
  scout_fantasy: { R0: 15, cls: 0, m: 0.6, guns: [[-3, 2.6, 0]], engines: [[-13, 0, 0, 1.9]], dome: [18, 7, 19] },
  scout_pirates: { R0: 15, cls: 0, m: 0.6, guns: [[5, 3.6, -1.5]], engines: [[-15.5, 1.6, 3, 3.3]], dome: [18, 9, 13] },
  fighter_men: { R0: 20, cls: 0, m: 0.8, guns: [[-3, 3.4, 0]], engines: [[-11.5, 0, 0, 2.4], [-18, 0, 9, 1.7], [-18, 0, -9, 1.7]], dome: [22, 8, 21] },
  fighter_plush: { R0: 20, cls: 0, m: 0.8, guns: [[-3, 7.8, 0]], engines: [[-19, 0, 0, 2.6]], dome: [22, 11, 22] },
  fighter_fantasy: { R0: 20, cls: 0, m: 0.8, guns: [[3, 5.0, 0]], prow: [22, 1, 0, 3, 2.5], engines: [[-17.5, 0, 4, 2.6], [-17.5, 0, -4, 2.6]], dome: [24, 10, 14] },
  fighter_pirates: { R0: 20, cls: 0, m: 0.8, guns: [[7, 4.4, -0.5]], engines: [[-16, 0, 2.6, 3.2], [-14.5, 0, -4, 2.0]], dome: [22, 10, 22] },
  bulwark_men: { R0: 30, cls: 0, m: 1, guns: [[2, 6.6, 0]], engines: [[-25, 0, 3.6, 2.8], [-25, 0, -3.6, 2.8]], stations: st([8, 0], [-24, 0], [-15, 0], [2, 0], [-6, 0]), dome: [28, 14, 30] },
  bulwark_plush: { R0: 30, cls: 0, m: 1, guns: [[-8, 9.4, 0]], engines: [[-22, 0, 8, 2.8], [-22, 0, -8, 2.8]], stations: st([5, 0], [-24, 0], [-19, 0], [-8, 0], [-1, 0]), dome: [26, 15, 27] },
  bulwark_fantasy: { R0: 30, cls: 0, m: 1, guns: [[-4, 6.0, 0]], engines: [[-22.5, 0, 4.4, 3], [-22.5, 0, -4.4, 3]], stations: st([4, 0], [-22, 0], [-16, -2.5], [-4, 0], [-10, 4]), dome: [28, 22, 24] },
  bulwark_pirates: { R0: 30, cls: 0, m: 1, guns: [[-2, 6.4, 0]], engines: [[-25.5, 0, 3.4, 3.3], [-24, 0, -4.6, 2.2]], stations: st([6, 0], [-24, 0], [-14, 1], [-2, 0], [-8, -4]), dome: [28, 16, 26] },
  freighter_men: { R0: 38, cls: 0, m: 1, guns: [[27, 7.8, 0]], engines: [[-35, -2.4, 7, 4], [-35, -2.4, -7, 4]], stations: st([30, 0], [-32, 0], [-4, 0], [27, 0], [11, 0]), dome: [44, 14, 16] },
  freighter_plush: { R0: 38, cls: 0, m: 1, guns: [[25, 9.6, 0]], engines: [[-35, -2.4, 7, 4], [-35, -2.4, -7, 4]], stations: st([30, 0], [-32, 0], [-4, 0], [25, 0], [11, 0]), dome: [44, 14, 16] },
  freighter_fantasy: { R0: 38, cls: 0, m: 1, guns: [[30, 3.6, 0]], engines: [[-35, -2.4, 7, 4], [-35, -2.4, -7, 4]], stations: st([25, 0], [-32, 0], [-4, 0], [30, 0], [11, 0]), dome: [44, 16, 16] },
  freighter_pirates: { R0: 38, cls: 0, m: 1, guns: [[26, 7.6, 0]], engines: [[-35, -2.4, 7, 4], [-35, -2.4, -7, 4]], stations: st([28, 0], [-32, 0], [-4, 0], [26, 0], [11, 0]), dome: [44, 16, 16] },
  turret: { R0: 18, cls: 0, m: 1.6, guns: [[0, 3.4, 0]], engines: [], stations: { reactor: [-8.5, 0], guns: [0, 0] }, dome: [20, 12, 20] },
  shieldgen: { R0: 12, cls: 0, m: 1, guns: [], engines: [], stations: {}, dome: [12, 14, 12] },
  // outpost: its two built-in guns sit on pads 0 and 3 of the ring; shield generators and extra turrets are separate entities
  outpost: { R0: 70, cls: 0, m: 1.6, guns: [[47, 4.3, 0], [-47, 4.3, 0]], engines: [], stations: { reactor: [0, 0], guns: [47, 0] }, dome: [64, 30, 64] },
};
// Frozen all the way down (90 §2): render code reads these too, and nothing may move a station by accident.
const freeze = (v) => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { for (const k of Object.keys(v)) freeze(v[k]); Object.freeze(v); } return v; };
freeze(ANCHORS);

// stationsOf(id): the station points the sim, the HUD and the effects all use, as [x, z] in design units (scale by radius / R0).
// A model without a stations entry gets the fractions of R0 below. Any point farther than 0.8 * R0 from the centre is then
// pulled in along its own direction to 0.8 * R0. It allocates: call it once per model and keep the result.
const FRAC = { helm: [0.45, 0], engine: [-0.75, 0], reactor: [-0.25, 0], guns: [0.1, 0.35], heavy: [0.1, -0.35] };
export function stationsOf(id) {
  const A = ANCHORS[id], R = A.R0, lim = 0.8 * R, out = {};
  for (const k of Object.keys(A.stations || FRAC)) {
    const p = A.stations ? A.stations[k] : [FRAC[k][0] * R, FRAC[k][1] * R];
    const d = Math.hypot(p[0], p[1]), f = d > lim ? lim / d : 1;
    out[k] = [p[0] * f, p[1] * f];
  }
  return out;
}
