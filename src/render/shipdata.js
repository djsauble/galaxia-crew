// Ship art data (50 §4): builder and livery palettes, accents, faction emblems, tech icons, and the two model helpers.
// Pure data and pure functions, no three.js, so the HUD can import it too.
//
// Exports
//   BUILDER[builderId]   { hullA, hullB, trim, metal, dark, glass }: what a hull is made of (adv men plush fantasy pirates)
//   LIVERY[liveryId]     { paint, paint2, stripe, glow }: whose side it is on (adv men plush fantasy pirates)
//   ACCENT, PATCH        fixed accent colours (bone, gold, iron, warm window light, socket yellow, stone, rock, snow)
//   EMBLEMS[id]          layer list on a 100 x 100 grid (+x starboard/right, +y nose/up); adv is an empty list
//   TECH_ICONS[techId]   { plate, layers } for the 17 tech ids. Layers: { kind: 'poly', pts } | { kind: 'disc', at, r } |
//                        { kind: 'ring', at, r, w } | { kind: 'line', pts, w }, each with `colour` (and the alias `color`).
//                        Points are [x, y] pairs. drawEmblem / drawTechIcon scale by size / 100, flip y, fill in order.
//   modelIdFor(ship)     render model id of a sim ship (D37: ship.model when set, else from type/hullId/faction)
//   builderFor(modelId, livery)   builder palette id of a model (structures follow the livery's faction)
//   shipColors(modelId, livery)   { main, trim } hex, for debris and flecks
//   liveryFaction(livery)          the faction a livery dresses as ('adv' borrows the pirates' models)
// Nothing here is per frame; modelIdFor and shipColors allocate a little, so call them when a view is made, not each frame.
import { ANCHORS } from '../sim/anchors.js';

const FACTIONS4 = ['men', 'plush', 'fantasy', 'pirates'];
const frz = (o) => Object.freeze(o);

export const BUILDER = frz({
  adv: frz({ hullA: '#f4f1e6', hullB: '#cfc8b4', trim: '#3ec6c0', metal: '#4a5270', dark: '#2a2f44', glass: '#7fe9ff' }),
  men: frz({ hullA: '#eef3fb', hullB: '#bcc9e0', trim: '#8fa6cc', metal: '#4a546e', dark: '#262c40', glass: '#59e0ff' }),
  plush: frz({ hullA: '#fff0d9', hullB: '#ffc9e3', trim: '#b58cff', metal: '#8d7aa8', dark: '#4a3b63', glass: '#1b2340' }),
  fantasy: frz({ hullA: '#9a6a3e', hullB: '#6b4226', trim: '#e8b84a', metal: '#5b616e', dark: '#30281f', glass: '#9dffb0' }),
  pirates: frz({ hullA: '#8a4d3c', hullB: '#4f5a63', trim: '#d9d2c0', metal: '#33363f', dark: '#1e1f26', glass: '#ffb347' }),
});
export const LIVERY = frz({
  adv: frz({ paint: '#ffd34d', paint2: '#e89a1c', stripe: '#ffffff', glow: '#8fe3ff' }),
  men: frz({ paint: '#4aa8ff', paint2: '#1d4f8a', stripe: '#ffffff', glow: '#7fd4ff' }),
  plush: frz({ paint: '#ff7ac8', paint2: '#99306f', stripe: '#fff3a8', glow: '#ffb3ec' }),
  fantasy: frz({ paint: '#6fe36a', paint2: '#2c7a32', stripe: '#e8b84a', glow: '#b6ff8a' }),
  pirates: frz({ paint: '#ff5a4a', paint2: '#7a1f18', stripe: '#1c1a22', glow: '#ffb86b' }),
});
export const PATCH = frz(['#3f8f8a', '#c9a23a', '#8b8f98']); // pirate patch plates: teal, mustard, bare steel
export const ACCENT = frz({ bone: '#efe6cf', gold: '#e8b84a', iron: '#5b616e', warm: '#ffe9a8', socket: '#ffcf3a',
  stone: '#a39a8c', rock: '#8d8577', rock2: '#746d61', snow: '#f4f6fb', wood: '#8a5a34', cell: '#6fd3ff' });

// ---------------------------------------------------------------- emblems and tech icons (50 4.3)
const poly = (pts, c) => frz({ kind: 'poly', pts, colour: c, color: c });
const disc = (at, r, c) => frz({ kind: 'disc', at, r, colour: c, color: c });
const ring = (at, r, w, c) => frz({ kind: 'ring', at, r, w, colour: c, color: c });
const line = (pts, w, c) => frz({ kind: 'line', pts, w, colour: c, color: c });
const ngon = (n, r, a0) => Array.from({ length: n }, (_, i) => { const a = a0 + (i * 2 * Math.PI) / n; return [+(r * Math.cos(a)).toFixed(3), +(r * Math.sin(a)).toFixed(3)]; });
const scale = (pts, k) => pts.map(([x, y]) => [x * k, y * k]);
const around = (cx, cy, R, n, a0, fn) => Array.from({ length: n }, (_, i) => { const a = (a0 + i * 360 / n) * Math.PI / 180; return fn([+(cx + R * Math.cos(a)).toFixed(3), +(cy + R * Math.sin(a)).toFixed(3)]); });

const HEART = (k, c) => [disc([-22 * k, 14 * k], 27 * k, c), disc([22 * k, 14 * k], 27 * k, c), poly(scale([[-47, 4], [47, 4], [0, -50]], k), c)];
const SHIELD = [[-40, 44], [40, 44], [40, -6], [0, -50], [-40, -6]];
export const EMBLEMS = frz({
  men: frz([poly(ngon(6, 50, Math.PI / 2), '#1d4f8a'), poly(ngon(6, 43, Math.PI / 2), '#4aa8ff'),
    poly([[0, 40], [8, 8], [40, 0], [8, -8], [0, -40], [-8, -8], [-40, 0], [-8, 8]], '#ffffff')]),
  plush: frz([...HEART(1, '#99306f'), ...HEART(0.86, '#ff7ac8'),
    ...[18, 5, -8, -21, -34].map((y) => line([[0, y + 4.5], [0, y - 4.5]], 4, '#fff3a8'))]),
  fantasy: frz([poly(SHIELD, '#2c7a32'), poly(scale(SHIELD, 0.84), '#6fe36a'),
    poly([[0, 30], [11, 14], [13, -4], [0, -24], [-13, -4], [-11, 14]], '#ffffff'), line([[0, 27], [0, -21]], 3, '#2c7a32')]),
  pirates: frz([disc([0, 0], 50, '#7a1f18'), disc([0, 0], 43, '#ff5a4a'), disc([-15, 12], 6, '#1c1a22'), disc([15, 12], 10, '#1c1a22'),
    line([[-30, 36], [34, 2]], 4, '#1c1a22'), line([[-22, -12], [-11, -20], [0, -13], [11, -20], [22, -12]], 5, '#1c1a22')]),
  adv: frz([]),
});

const icon = (plate, layers) => frz({ plate, layers: frz(layers) });
export const TECH_ICONS = frz({
  plasma: icon('#2a2f44', [line([[-4, 10], [38, 10]], 9, '#aab3c5'), line([[-4, -10], [38, -10]], 9, '#aab3c5'), disc([-14, 0], 22, '#f4f1e6'),
    disc([40, 10], 6, '#59f0ff'), disc([40, -10], 6, '#59f0ff')]),
  disint: icon('#1d4f8a', [line([[-12, 15], [40, 15]], 8, '#eef3fb'), line([[-12, -15], [40, -15]], 8, '#eef3fb'),
    poly([[-42, -20], [-10, -20], [-10, 20], [-42, 20]], '#eef3fb'), line([[-8, 0], [30, 0]], 6, '#ff4df0'), disc([38, 0], 7, '#ff4df0')]),
  bubble: icon('#99306f', [disc([-30, 0], 13, '#8ff3ff'), poly([[-34, -6], [-34, 6], [0, 9], [18, 26], [18, -26], [0, -9]], '#b8f0d8'),
    line([[22, -30], [22, 30]], 6, '#ff7ac8'), ring([38, 16], 9, 4, '#e8fbff')]),
  storm: icon('#2c7a32', [poly([[-44, -44], [-16, -44], [-22, -30], [-38, -30]], '#aab0bc'), line([[-30, -32], [-8, -6]], 10, '#e8b84a'),
    line([[-8, -6], [-14, 16], [2, 32]], 6, '#e8b84a'), line([[-8, -6], [16, -12], [32, 4]], 6, '#e8b84a'),
    disc([10, 10], 14, '#8fd0ff'), disc([5, 15], 4, '#ffffff')]),
  scrap: icon('#7a1f18', [poly([[-12, -9], [26, -17], [26, 17], [-12, 9]], '#aab0bc'), poly([[-40, -16], [-10, -16], [-10, 16], [-40, 16]], '#c9a23a'),
    line([[28, -21], [28, 21]], 6, '#efe6cf'), disc([-25, 30], 9, '#8b8f98'), ...around(-25, 30, 11, 6, 0, (at) => disc(at, 4, '#8b8f98')),
    disc([-25, 30], 4, '#7a1f18')]),
  singularity: icon('#1d4f8a', [ring([0, 0], 34, 5, '#b28dff'), line([[-40, -14], [40, 14]], 5, '#d8c8ff'), disc([0, 0], 20, '#120a24'),
    ring([0, 0], 20, 4, '#b28dff'), disc([-7, 8], 4, '#d8c8ff')]), // edge ring w 4 (not 3): no icon layer under 4 units
  swarm: icon('#99306f', [...[[-22, '#ff9db5'], [0, '#8ff3ff'], [22, '#fff3a8']].flatMap(([x, c]) => [
    poly([[x - 6, 0], [x + 6, 0], [x + 6, 22], [x - 6, 22]], c), poly([[x - 7, 22], [x + 7, 22], [x, 40]], '#ffffff')]),
  poly([[-36, -40], [36, -40], [36, 2], [-36, 2]], '#ffc9e3'), poly([[-4, -40], [4, -40], [4, 2], [-4, 2]], '#fff3a8'),
  poly([[-36, -23], [36, -23], [36, -15], [-36, -15]], '#fff3a8')]),
  dragonfire: icon('#2c7a32', [poly([[30, -4], [48, -12], [30, -18]], '#ff8a3d'), poly([[-30, 18], [-46, 40], [-16, 22]], '#efe6cf'),
    poly([[-40, 20], [-6, 24], [20, 14], [38, 4], [38, -2], [4, -4], [-40, -4]], '#7fd08a'),
    poly([[-40, -10], [2, -10], [34, -20], [32, -27], [-40, -26]], '#4fae5c'), disc([4, 12], 5, '#ffcf3a')]),
  kegs: icon('#7a1f18', [poly([[-22, -36], [22, -36], [32, -14], [32, 14], [22, 36], [-22, 36], [-32, 14], [-32, -14]], '#b5823a'),
    line([[-25, -19], [25, -19]], 6, '#8b8f98'), line([[-25, 19], [25, 19]], 6, '#8b8f98'),
    line([[-11, -9], [11, 9]], 6, '#ff5a4a'), line([[-11, 9], [11, -9]], 6, '#ff5a4a'), line([[0, 36], [10, 43]], 4, '#efe6cf'), disc([12, 44], 5, '#ffcf3a')]),
  aegis: icon('#1d4f8a', [ring([0, 0], 30, 5, '#7fd4ff'), ...around(0, 0, 30, 6, 30, (at) => disc(at, 8, '#eef3fb')),
    disc([0, 0], 11, '#7fd4ff'), disc([-3, 4], 4, '#ffffff')]),
  nanostitch: icon('#99306f', [poly([[-20, -22], [20, -22], [20, 22], [-20, 22]], '#ff7ac8'),
    line([[-16, -8], [16, -8]], 4, '#ffc9e3'), line([[-16, 8], [16, 8]], 4, '#ffc9e3'),
    poly([[-30, -30], [-20, -30], [-20, 30], [-30, 30]], '#fff0d9'), poly([[20, -30], [30, -30], [30, 30], [20, 30]], '#fff0d9'),
    line([[-42, -40], [40, 42]], 5, '#dfe7f5')]),
  plate: icon('#2c7a32', [poly([[-42, 26], [42, 26], [42, 10], [14, 4], [14, -14], [30, -24], [30, -34], [-30, -34], [-30, -24], [-14, -14], [-14, 4], [-42, 10]], '#aab0bc'),
    line([[-14, 18], [14, 18]], 5, '#ffb347'), disc([0, -5], 6, '#e8b84a')]),
  smoke: icon('#7a1f18', [poly([[-36, -40], [-18, -40], [-14, 4], [-30, 6]], '#8b8f98'), poly([[-9, -40], [9, -40], [12, 22], [-5, 24]], '#8b8f98'),
    poly([[18, -40], [34, -40], [40, -4], [25, -2]], '#8b8f98'),
    line([[-31, -16], [-18, -16]], 6, '#8a4d3c'), line([[-6, -8], [9, -8]], 6, '#8a4d3c'), line([[22, -20], [35, -20]], 6, '#8a4d3c'),
    disc([-24, 22], 9, '#d9d2c0'), disc([6, 38], 10, '#d9d2c0'), disc([34, 12], 8, '#d9d2c0')]),
  blink: icon('#1d4f8a', [line([[-32, 0], [32, 0]], 9, '#d8c8ff'), disc([-36, 0], 9, '#eef3fb'), disc([36, 0], 9, '#eef3fb'),
    line([[-22, -20], [-14, 20]], 6, '#b28dff'), line([[-4, -20], [4, 20]], 6, '#b28dff'), line([[14, -20], [22, 20]], 6, '#b28dff')]),
  springy: icon('#99306f', [poly([[-44, -14], [-36, -14], [-36, 14], [-44, 14]], '#ffc9e3'),
    line([[-36, -12], [-27, 12], [-18, -12], [-9, 12], [0, -12], [9, 12]], 5, '#dfe7f5'), disc([27, 0], 18, '#ff7ac8'), disc([21, 7], 5, '#ffc9e3')]),
  ram: icon('#2c7a32', [poly([[-24, -26], [44, 0], [-24, 26]], '#aab0bc'), poly([[-42, -30], [-24, -30], [-24, 30], [-42, 30]], '#8b8f98'),
    line([[-33, -27], [-33, 27]], 6, '#e8b84a'), line([[-22, 0], [36, 0]], 5, '#e8b84a')]),
  boosters: icon('#7a1f18', [poly([[-30, -8], [-48, 0], [-30, 8]], '#ffb86b'), poly([[-12, 10], [-28, 30], [-28, 10]], '#d9d2c0'),
    poly([[-18, -8], [-30, -13], [-30, 13], [-18, 8]], '#8b8f98'), poly([[-18, -12], [22, -12], [22, 12], [-18, 12]], '#3f8f8a'),
    poly([[22, -12], [44, 0], [22, 12]], '#efe6cf'), line([[-6, -12], [-6, 12]], 4, '#d9d2c0'), line([[10, -12], [10, 12]], 4, '#d9d2c0')]),
});

// ---------------------------------------------------------------- model helpers
export const liveryFaction = (livery) => (FACTIONS4.includes(livery) ? livery : 'pirates');
const STRUCT = { turret: 1, outpost: 1, shieldgen: 1 };
// D37: ship.model when the sim set it (every v2 ship does); otherwise derived. A faction without a variant borrows the pirates'.
export function modelIdFor(ship) {
  const m = ship.model;
  if (m && ANCHORS[m]) return m;
  const f = FACTIONS4.includes(ship.faction) ? ship.faction : 'pirates', t = ship.type;
  if (m === 'class2' || t === 'frigate') return f + '2';
  if (m === 'class3' || t === 'flagship') return f + '3';
  if (ship.hullId && ANCHORS[ship.hullId]) return ship.hullId;
  if (t === 'gen') return 'shieldgen';
  if (STRUCT[t] || ANCHORS[t]) return t;
  if (m && m !== 'small') { const tail = m.lastIndexOf('_'); return tail > 0 && ANCHORS[m.slice(0, tail) + '_pirates'] ? m.slice(0, tail) + '_pirates' : m; }
  return `${t}_${f}`;
}
export function builderFor(modelId, livery) {
  if (modelId === 'tricannon') return 'adv';
  if (modelId === 'rustbucket') return 'pirates';
  if (STRUCT[modelId]) return liveryFaction(livery);
  const m = /^(men|plush|fantasy|pirates)[23]$/.exec(modelId) || /_(men|plush|fantasy|pirates)$/.exec(modelId);
  return m ? m[1] : liveryFaction(livery);
}
export function shipColors(modelId, livery) {
  return { main: BUILDER[builderFor(modelId, livery)].hullA, trim: (LIVERY[livery] || LIVERY.adv).paint };
}
