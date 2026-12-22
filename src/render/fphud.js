// The 3D mode's own HUD layer: what the crew looks THROUGH and WITH. The pilot sits under a toy canopy, the gunner looks
// through the viewport of the weapon in use, and the reticle says honestly what a shot would land on.
// Everything here is canvas 2D in HUD units (hudkit.js). World labels, bars and arrows are overlays.js's.
//
// export class FpHud (one per Hud, hud.fp; idle while FR.views is null, so the classic game never runs a line of it)
//   new FpHud(hud)          reads hud.kit, hud.R, hud.blocks, hud.dockView (the owner flash of the seat tags)
//   layout(set, Wu, Hu)     called by hud.resize in 3D only: moves the lanes off both crosshairs (set(name, x, y, w, h))
//   begin(F, s)             once per frame, first: matches the two panes of F.views to this.vps and ages every timer
//   vps                     the two viewports [{ pane, cockpit, stern, item, x, y, w, h, cx, cy, hw, hh, X, Y, f, yaw, pitch,
//                           half, project, free, arrows, blocks, first, dead }], reused every frame. item: 'cockpit' or a
//                           weapon id; x..h: the pane (u); cx, cy, hw, hh: the glass; X, Y: the crosshair; f: u per unit of
//                           tangent (a radius r at depth d is r * f / d u on screen); half: half the view's angle, across;
//                           free, arrows: the rects overlays.js draws and points in; blocks: the rects arrows step aside for
//   clip(c, v)              clip to the glass of a viewport
//   parts(c, v, F, s)       under the frame, clipped: brackets round the parts of the looked-at ship, and the jam static
//   frame(c, v, F, s)       the painted frame, the seat tag, and in the cockpit the compass, the yoke and the lucky charm
//   sight(c, v, F, s)       on top: the reticle, what is under it, the hit marks, the damage direction flashes
//   event(ev, w)            hit, shield, station: flashes from the side a blow came from, hit marks, "ENGINES BROKEN!"
//   wedge(i)                { a, half, color } of pane i for the radar
//   reset()                 forget every timer (new world)
// export broad(ship, yaw)   half of a hull's width as seen along yaw, in world units
// export LOOKS              the frame painters by item id (the dev contact sheet draws them all)
// export paintFrame(item, w, h, scale, accent) -> { cv, G }   one frame on its own canvas; G: its glass (see SHAPES)
//
// The frames are painted once per size, weapon and livery on offscreen canvases (at most FRAME_MAX are kept) and drawn as
// one picture each frame: gradients, rivets and wood grain cost nothing in flight. Nothing here allocates per frame.
import { angDiff, clamp } from '../sim/util.js';
import { zonesOf, partHit, hullOf, FP } from '../sim/fp.js';
import { TECH, techMk } from '../sim/techdata.js';
import { arcOf, isThreat, lockRange, radarRange, stationOf } from '../sim/core.js';
import { FACTIONS } from '../sim/data.js';
import { COL, FACTION_COLOR, ROLE_COLOR, ROLE_ICON, ROLE_NAME, STATUS_COLOR, drawIcon, hullColor } from './hudkit.js';

const TAU = Math.PI * 2, RAD = Math.PI / 180;
const NODASH = [], DASH = [7, 6], DASH2 = [3, 5];
const INK = 'rgba(5,8,22,0.72)', PALE = '#dff0ff', HOT = '#ff5f4c', OBJ = COL.objective, JAM = STATUS_COLOR.jammed;
const FRAME_MAX = 5, FLASHES = 10, BOXES = 16;
const PLATE = 'rgba(10,15,36,0.8)', FLASH_O = { flash: true }, DARK = { fill: 'rgba(10,15,36,0.88)' };
// What the crew calls a part. The ids are the sim's stations.
export const PART_WORD = Object.freeze({ engine: 'ENGINES', guns: 'GUNS', heavy: 'HEAVY', helm: 'COCKPIT', reactor: 'REACTOR', hull: 'HULL' });
const BROKE = Object.freeze({ engine: 'ENGINES BROKEN!', guns: 'GUNS BROKEN!', heavy: 'HEAVY BROKEN!', helm: 'COCKPIT BROKEN!', reactor: 'REACTOR BROKEN!' });
const PARTS_OF = Object.freeze({ engine: 'engine', helm: 'helm', reactor: 'reactor', guns: 'weapons', heavy: 'weapons' }); // hint.part names both guns 'weapons'
const COMPASS = 80 * RAD; // how far to each side the strip shows
const LETTER = ['E', 'S', 'W', 'N'], BETWEEN = ['SE', 'SW', 'NW', 'NE']; // the radar's north is up, so east is angle 0 and south is a quarter turn on

const hash = (n) => { n = (n ^ 61) ^ (n >>> 16); n = (n + (n << 3)) | 0; n ^= n >>> 4; n = Math.imul(n, 0x27d4eb2d); n ^= n >>> 15; return (n >>> 0) / 4294967296; };
const turn = (a, from) => angDiff(from, a); // how far to the right of `from` the angle a lies (left: minus)
const lerp = (a, b, t) => a + (b - a) * t;
const makeCanvas = (w, h) => (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : null);
// The current path, dark underneath and coloured on top: readable over a white blast and over black space.
function ink(c, col, lw, under = 2.5) { c.strokeStyle = INK; c.lineWidth = lw + under; c.stroke(); c.strokeStyle = col; c.lineWidth = lw; c.stroke(); }

// ================================================================ glass shapes
// SHAPES[item](w, h) → { x, y, hw, hh, round, path(g, e) }: the hole in a frame of w x h, centred on (x, y), hw and hh half
// its size; path(g, e) adds its outline to the path of g, e units bigger all round (the rims are drawn with it).
// round: labels and arrows treat the glass as an ellipse, else as its box.

const poly = (g, n, at) => { for (let i = 0; i < n; i++) { const a = (i / n) * TAU, p = at(a); if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); } g.closePath(); };
const spow = (v, p) => Math.sign(v) * Math.pow(Math.abs(v), p);
const circle = (inset, side) => (w, h) => {
  const x = w / 2, y = h / 2, r = Math.min(h / 2 - inset, w / 2 - side);
  return { x, y, hw: r, hh: r, round: true, path: (g, e = 0) => { g.moveTo(x + r + e, y); g.arc(x, y, r + e, 0, TAU); g.closePath(); } };
};
const roundBox = (dx, dy, rad) => (w, h) => {
  const x = w / 2, y = h / 2, hw = w / 2 - dx, hh = h / 2 - dy, r = Math.min(rad, hh, hw);
  return { x, y, hw, hh, round: r > hh * 0.7, path: (g, e = 0) => g.roundRect(x - hw - e, y - hh - e, 2 * (hw + e), 2 * (hh + e), Math.max(2, r + e)) };
};
const superEllipse = (dx, dy, n, lobes = 0, amp = 0) => (w, h) => {
  const x = w / 2, y = h / 2, hw = w / 2 - dx, hh = h / 2 - dy, p = 2 / n;
  return { x, y, hw, hh, round: true, path: (g, e = 0) => poly(g, 240, (a) => {
    const c = Math.cos(a), s = Math.sin(a), k = 1 + (lobes ? amp * Math.abs(Math.sin(a * lobes / 2)) : 0);
    return [x + spow(c, p) * (hw * k + e), y + spow(s, p) * (hh * k + e)];
  }) };
};
const octagon = (dx, dy, cut) => (w, h) => {
  const x = w / 2, y = h / 2, hw = w / 2 - dx, hh = h / 2 - dy, q = cut * hh;
  return { x, y, hw, hh, round: false, path: (g, e = 0) => {
    const W = hw + e, H = hh + e, c = q + 0.6 * e;
    g.moveTo(x - W + c, y - H); g.lineTo(x + W - c, y - H); g.lineTo(x + W, y - H + c); g.lineTo(x + W, y + H - c);
    g.lineTo(x + W - c, y + H); g.lineTo(x - W + c, y + H); g.lineTo(x - W, y + H - c); g.lineTo(x - W, y - H + c); g.closePath();
  } };
};
const mouth = (dx, dy) => (w, h) => {
  const x = w / 2, y = h / 2, hw = w / 2 - dx, hh = h / 2 - dy;
  return { x, y, hw, hh, round: true, path: (g, e = 0) => {
    const W = hw + e, H = hh + e;
    g.moveTo(x - W, y); g.bezierCurveTo(x - W * 0.98, y - H * 0.74, x - W * 0.6, y - H, x, y - H); g.bezierCurveTo(x + W * 0.6, y - H, x + W * 0.98, y - H * 0.74, x + W, y);
    g.bezierCurveTo(x + W * 0.98, y + H * 0.74, x + W * 0.6, y + H, x, y + H); g.bezierCurveTo(x - W * 0.6, y + H, x - W * 0.98, y + H * 0.74, x - W, y); g.closePath();
  } };
};
const archWindow = (dx, dy) => (w, h) => {
  const x = w / 2, y = h / 2, hw = w / 2 - dx, hh = h / 2 - dy, arch = hh * 0.62;
  return { x, y, hw, hh, round: false, path: (g, e = 0) => {
    const W = hw + e, T = y - hh - e, B = y + hh + e, r = 16 + e;
    g.moveTo(x - W, B - r); g.lineTo(x - W, T + arch); g.bezierCurveTo(x - W, T + arch * 0.35, x - W * 0.6, T, x, T); g.bezierCurveTo(x + W * 0.6, T, x + W, T + arch * 0.35, x + W, T + arch);
    g.lineTo(x + W, B - r); g.quadraticCurveTo(x + W, B, x + W - r, B); g.lineTo(x - W + r, B); g.quadraticCurveTo(x - W, B, x - W, B - r); g.closePath();
  } };
};
// The canopy: a bubble of glass over a padded dashboard whose middle rises to hold the compass.
const DASH_H = 88, HUMP_H = 34, HUMP_W = 184;
const canopy = (w, h) => {
  const side = 20, top = 14, B0 = h - DASH_H, mx = w / 2;
  return { x: mx, y: (top + B0 - HUMP_H) / 2, hw: mx - side, hh: (B0 - HUMP_H - top) / 2, round: false, path: (g, e = 0) => {
    const L = side - e, R = w - side + e, T = top - e, B = B0 + e, rx = Math.min(170, w * 0.27), ry = Math.min(150, h * 0.29), H = B - HUMP_H;
    g.moveTo(L - 8, B + 4); g.lineTo(L + 6, T + ry); g.bezierCurveTo(L + 8, T + ry * 0.36, L + rx * 0.4, T, L + rx, T); g.lineTo(R - rx, T);
    g.bezierCurveTo(R - rx * 0.4, T, R - 8, T + ry * 0.36, R - 6, T + ry); g.lineTo(R + 8, B + 4);
    g.quadraticCurveTo(mx + HUMP_W + 90, B - 6, mx + HUMP_W + 34 - e, B - 2); g.bezierCurveTo(mx + HUMP_W + 10 - e, B - 2, mx + HUMP_W + 14 - e, H, mx + HUMP_W - 12 - e, H);
    g.lineTo(mx - HUMP_W + 12 + e, H); g.bezierCurveTo(mx - HUMP_W - 14 + e, H, mx - HUMP_W - 10 + e, B - 2, mx - HUMP_W - 34 + e, B - 2); g.quadraticCurveTo(mx - HUMP_W - 90, B - 6, L - 8, B + 4); g.closePath();
  } };
};
const SHAPES = {
  cockpit: canopy, plasma: circle(29, 64), disint: octagon(34, 32, 0.42), bubble: superEllipse(50, 38, 2.6, 18, 0.035), storm: superEllipse(36, 26, 1.72),
  scrap: circle(38, 80), singularity: roundBox(58, 44, 999), swarm: roundBox(48, 38, 74), dragonfire: mouth(26, 22), kegs: archWindow(48, 40),
};

// ================================================================ the painters
// Each paints the body of its frame (already clipped to the outside of the glass), then its rim over the edge, then
// whatever pokes into the glass. g is in HUD units, (0, 0) the pane's top left corner; A is the ship's livery colour.

const grad = (g, x0, y0, x1, y1, ...stops) => { const q = g.createLinearGradient(x0, y0, x1, y1); for (let i = 0; i < stops.length; i += 2) q.addColorStop(stops[i], stops[i + 1]); return q; };
const radial = (g, x, y, r0, r1, ...stops) => { const q = g.createRadialGradient(x, y, r0, x, y, r1); for (let i = 0; i < stops.length; i += 2) q.addColorStop(stops[i], stops[i + 1]); return q; };
function rim(g, G, e, lw, style) { g.beginPath(); G.path(g, e); g.lineWidth = lw; g.strokeStyle = style; g.stroke(); }
function screw(g, x, y, r, light, dark, a = 0.6) {
  g.beginPath(); g.arc(x, y + 1.2, r + 1.4, 0, TAU); g.fillStyle = 'rgba(0,0,0,0.45)'; g.fill();
  g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = radial(g, x - r * 0.35, y - r * 0.4, 0, r * 1.7, 0, light, 1, dark); g.fill();
  g.beginPath(); g.moveTo(x - Math.cos(a) * r * 0.62, y - Math.sin(a) * r * 0.62); g.lineTo(x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62);
  g.lineWidth = r * 0.3; g.lineCap = 'round'; g.strokeStyle = 'rgba(0,0,0,0.55)'; g.stroke();
}
// A soft edge of shade inside the glass, so the hole has depth, and a faint tint.
function glassOf(g, G, tint, shade = 'rgba(2,4,14,1)', width = 26) {
  g.save(); g.beginPath(); G.path(g); g.clip();
  if (tint) { g.beginPath(); G.path(g); g.fillStyle = tint; g.fill(); }
  g.strokeStyle = shade; g.globalAlpha = 0.085;
  for (let i = 1; i <= 9; i++) { g.beginPath(); G.path(g); g.lineWidth = (width * 2 * i) / 9; g.stroke(); }
  g.restore();
}
// Light on the glass: a crescent at the top left and two slanted streaks at the bottom right.
function shine(g, G, a = 1) {
  g.save(); g.beginPath(); G.path(g, -5); g.clip();
  g.beginPath(); G.path(g, -5); g.ellipse(G.x + G.hw * 0.14, G.y + G.hh * 0.19, G.hw * 1.04, G.hh * 1.08, 0, 0, TAU);
  g.fillStyle = grad(g, G.x - G.hw, G.y - G.hh, G.x + G.hw * 0.35, G.y + G.hh * 0.35, 0, `rgba(255,255,255,${0.17 * a})`, 0.45, `rgba(255,255,255,${0.07 * a})`, 0.85, 'rgba(255,255,255,0)'); g.fill('evenodd');
  g.fillStyle = '#ffffff'; g.globalAlpha = 0.045 * a; const x = G.x + G.hw * 0.62, y = G.y + G.hh;
  for (const [o, w] of [[0, 34], [48, 12]]) { g.beginPath(); g.moveTo(x + o, y); g.lineTo(x + o + w, y); g.lineTo(x + o + w + G.hh * 0.9, y - G.hh * 1.5); g.lineTo(x + o + G.hh * 0.9, y - G.hh * 1.5); g.closePath(); g.fill(); }
  g.restore();
}
function seam(g, x0, y0, x1, y1) {
  g.lineCap = 'round'; g.lineWidth = 2.4; g.strokeStyle = 'rgba(0,0,0,0.42)'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,0.14)'; g.beginPath(); g.moveTo(x0 + 1.2, y0 + 1.2); g.lineTo(x1 + 1.2, y1 + 1.2); g.stroke();
}
const corners = (w, h, d, f) => { f(d, d, 0); f(w - d, d, 1); f(w - d, h - d, 2); f(d, h - d, 3); };
const BRASS = [0, '#fff3bd', 0.22, '#e2b04a', 0.5, '#a8702a', 0.74, '#d8a040', 1, '#5b3a12'];

export const LOOKS = {
  // A toy spaceship: chunky painted struts, a padded dash, buttons nobody has labelled.
  cockpit: {
    body(g, w, h, G, A) {
      g.fillStyle = grad(g, 0, 0, 0, h, 0, '#46589c', 0.35, '#2f3e78', 1, '#1a2450'); g.fillRect(0, 0, w, h);
      g.fillStyle = grad(g, 0, 0, w, 0, 0, 'rgba(255,255,255,0.10)', 0.5, 'rgba(255,255,255,0)', 1, 'rgba(0,0,0,0.18)'); g.fillRect(0, 0, w, h);
    },
    top(g, w, h, G, A) {
      const B = h - DASH_H, mx = w / 2;
      rim(g, G, 7, 20, 'rgba(4,7,20,0.55)');
      rim(g, G, 6, 13, grad(g, 0, 0, w, h, 0, '#8fa3e6', 0.4, '#5468b4', 1, '#25315f'));
      rim(g, G, 10.5, 3.2, A);
      rim(g, G, 2.6, 2.4, '#dfe8ff');
      rim(g, G, 0.4, 2.6, '#0a1024');
      // the dashboard over the lower edge: padded top, then the panel
      g.save(); g.beginPath(); g.rect(0, B - HUMP_H - 12, w, h); g.clip(); g.beginPath(); g.rect(0, 0, w, h); G.path(g, 2); g.clip('evenodd');
      g.fillStyle = grad(g, 0, B - HUMP_H, 0, h, 0, '#39457c', 0.3, '#232d5a', 1, '#121836'); g.fillRect(0, B - HUMP_H - 12, w, DASH_H + HUMP_H + 12);
      g.restore();
      g.save(); g.beginPath(); g.rect(0, B - HUMP_H - 14, w, HUMP_H + 24); g.clip();
      rim(g, G, 7, 13, grad(g, 0, B - HUMP_H, 0, B + 14, 0, '#5b6cb2', 0.5, '#36447e', 1, '#1c2550')); rim(g, G, 3.4, 2, 'rgba(210,222,255,0.75)'); rim(g, G, 0.4, 2.4, '#0a1024'); g.restore();
      // the panel's face
      const py = B + 16; g.beginPath(); g.roundRect(10, py, w - 20, h - py + 20, 14); g.fillStyle = grad(g, 0, py, 0, h, 0, '#1b2349', 1, '#10152f'); g.fill();
      g.lineWidth = 2; g.strokeStyle = 'rgba(140,160,230,0.35)'; g.stroke();
      // left: three fat buttons and two switches; right: a dial, a doodle and one more button
      const button = (x, y, r, col) => {
        g.beginPath(); g.arc(x, y + 2, r + 3.5, 0, TAU); g.fillStyle = '#070a1c'; g.fill(); g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = col; g.fill();
        g.globalAlpha = 0.5; g.beginPath(); g.ellipse(x - r * 0.2, y - r * 0.42, r * 0.55, r * 0.28, -0.3, 0, TAU); g.fillStyle = '#ffffff'; g.fill(); g.globalAlpha = 1;
      };
      const flick = (x, y, up) => { g.beginPath(); g.roundRect(x - 7, y - 11, 14, 22, 7); g.fillStyle = '#070a1c'; g.fill(); g.lineWidth = 1.4; g.strokeStyle = '#6f80c4'; g.stroke(); g.beginPath(); g.arc(x, y + (up ? -4.5 : 4.5), 5, 0, TAU); g.fillStyle = up ? '#cfe3ff' : '#8d9cd2'; g.fill(); };
      button(42, B + 42, 10, '#ff6b5c'); button(74, B + 42, 10, '#ffd34d'); button(106, B + 42, 10, '#6fe36a'); flick(140, B + 42, true); flick(162, B + 42, false);
      const dx = w - 58, dy = B + 45;
      g.beginPath(); g.arc(dx, dy, 23, 0, TAU); g.fillStyle = '#070a1c'; g.fill(); g.lineWidth = 3; g.strokeStyle = grad(g, dx, dy - 23, dx, dy + 23, 0, '#e8f0ff', 1, '#5a6896'); g.stroke();
      for (let i = 0; i <= 8; i++) { const a = Math.PI * (0.8 + (1.4 * i) / 8); g.beginPath(); g.moveTo(dx + Math.cos(a) * 14, dy + Math.sin(a) * 14); g.lineTo(dx + Math.cos(a) * 18, dy + Math.sin(a) * 18); g.lineWidth = 1.6; g.strokeStyle = i > 6 ? '#ff6b5c' : '#9fb4ea'; g.stroke(); }
      g.beginPath(); g.moveTo(dx, dy); g.lineTo(dx + 9, dy - 11); g.lineWidth = 2.4; g.strokeStyle = '#ffd34d'; g.lineCap = 'round'; g.stroke(); g.beginPath(); g.arc(dx, dy, 3, 0, TAU); g.fillStyle = '#ffd34d'; g.fill();
      button(w - 108, B + 42, 10, '#5ad1ff');
      // the sticky note: a sun, crossed out. Somebody learned that the hard way
      g.save(); g.translate(w - 152, B + 43); g.rotate(-0.09); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(-15, -15, 33, 33); g.fillStyle = '#ffe98a'; g.fillRect(-17, -17, 33, 33);
      g.strokeStyle = '#e07a1f'; g.lineWidth = 2; g.beginPath(); g.arc(-0.5, -0.5, 5.5, 0, TAU); g.stroke();
      for (let i = 0; i < 8; i++) { const a = i * TAU / 8; g.beginPath(); g.moveTo(-0.5 + Math.cos(a) * 8, -0.5 + Math.sin(a) * 8); g.lineTo(-0.5 + Math.cos(a) * 11, -0.5 + Math.sin(a) * 11); g.stroke(); }
      g.strokeStyle = '#d8281c'; g.lineWidth = 3; g.beginPath(); g.moveTo(-12, 12); g.lineTo(11, -12); g.stroke(); g.restore();
      // the compass's well in the hump
      g.beginPath(); g.roundRect(mx - HUMP_W + 22, B - HUMP_H + 9, 2 * HUMP_W - 44, 28, 9); g.fillStyle = '#050818'; g.fill(); g.lineWidth = 2.4; g.strokeStyle = grad(g, 0, B - HUMP_H + 9, 0, B + 4, 0, '#11183a', 1, '#8ea2e2'); g.stroke();
      // canopy bolts
      for (const [x, y] of [[13, h * 0.5], [w - 13, h * 0.5], [w * 0.5, 6.5], [w * 0.31, 6.5], [w * 0.69, 6.5]]) screw(g, x, y, 3.6, '#e8f0ff', '#4a5894', 0.8);
    },
    glass(g, G) { glassOf(g, G, 'rgba(120,190,255,0.025)', 'rgba(2,4,14,1)', 16); shine(g, G, 0.7); },
  },
  // Plasma: a round brass scope on navy enamel. The trusty one.
  plasma: {
    body(g, w, h, G) {
      g.fillStyle = grad(g, 0, 0, w * 0.4, h, 0, '#33437f', 0.5, '#222e60', 1, '#131a3e'); g.fillRect(0, 0, w, h);
      seam(g, G.x, 0, G.x, h); seam(g, 0, G.y, w, G.y);
      corners(w, h, 0, (x, y, i) => { const sx = i === 1 || i === 2 ? -1 : 1, sy = i > 1 ? -1 : 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + sx * 112, y); g.lineTo(x, y + sy * 112); g.closePath(); g.fillStyle = 'rgba(255,255,255,0.055)'; g.fill(); seam(g, x + sx * 112, y, x, y + sy * 112); });
      corners(w, h, 26, (x, y, i) => screw(g, x, y, 9, '#ffe9a8', '#7a4f1a', 0.5 + i));
    },
    top(g, w, h, G) {
      const m = grad(g, G.x - G.hw, G.y - G.hh, G.x + G.hw, G.y + G.hh, ...BRASS);
      rim(g, G, 13, 34, 'rgba(2,4,14,0.6)'); rim(g, G, 12, 24, m);
      for (let i = 0; i < 72; i++) { const a = (i / 72) * TAU, c = Math.cos(a), s = Math.sin(a), r0 = G.hw + 17, r1 = G.hw + 23; g.beginPath(); g.moveTo(G.x + c * r0, G.y + s * r0); g.lineTo(G.x + c * r1, G.y + s * r1); g.lineWidth = 2; g.strokeStyle = 'rgba(60,34,8,0.6)'; g.stroke(); }
      rim(g, G, 15, 1.4, 'rgba(60,34,8,0.7)'); rim(g, G, 11, 1.2, 'rgba(255,250,215,0.75)'); rim(g, G, 2.2, 4.6, '#241505'); rim(g, G, 4.8, 1.2, 'rgba(255,238,180,0.8)');
      for (let i = 0; i < 8; i++) { const a = (i + 0.5) * TAU / 8, r = G.hw + 10.5; screw(g, G.x + Math.cos(a) * r, G.y + Math.sin(a) * r, 4, '#fff3bd', '#6b4413', a); }
    },
    glass(g, G) {
      glassOf(g, G, 'rgba(255,214,130,0.03)', 'rgba(8,4,2,1)', 24); shine(g, G);
      for (let i = 0; i < 36; i++) { const a = i * TAU / 36, l = i % 3 ? 6 : 12, r = G.hw - 5; g.beginPath(); g.moveTo(G.x + Math.cos(a) * r, G.y + Math.sin(a) * r); g.lineTo(G.x + Math.cos(a) * (r - l), G.y + Math.sin(a) * (r - l)); g.lineWidth = i % 3 ? 1.2 : 2; g.strokeStyle = 'rgba(255,226,150,0.5)'; g.stroke(); }
    },
  },
  // The ray: a sleek visor of dark metal with a line of light round the glass.
  disint: {
    body(g, w, h, G) {
      g.fillStyle = grad(g, 0, 0, 0, h, 0, '#2a3246', 0.5, '#171c2a', 1, '#0b0e17'); g.fillRect(0, 0, w, h);
      g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,0.035)'; for (let i = -h; i < w; i += 7) { g.beginPath(); g.moveTo(i, h); g.lineTo(i + h, 0); g.stroke(); }
      corners(w, h, 0, (x, y, i) => { const sx = i === 1 || i === 2 ? -1 : 1, sy = i > 1 ? -1 : 1; for (let j = 0; j < 4; j++) { const d = 26 + j * 13; g.beginPath(); g.moveTo(x + sx * d, y + sy * 8); g.lineTo(x + sx * 8, y + sy * d); g.lineWidth = 5; g.lineCap = 'round'; g.strokeStyle = '#05070d'; g.stroke(); g.lineWidth = 1.2; g.strokeStyle = 'rgba(120,190,255,0.35)'; g.stroke(); } });
    },
    top(g, w, h, G) {
      rim(g, G, 13, 28, 'rgba(2,4,12,0.6)'); rim(g, G, 11, 20, grad(g, 0, 0, w, h, 0, '#dbe6f7', 0.2, '#8493ad', 0.55, '#48546c', 0.8, '#76859f', 1, '#1f2635'));
      rim(g, G, 17.5, 1.5, 'rgba(255,255,255,0.35)'); rim(g, G, 4, 9, '#0a1020');
      g.save(); g.shadowColor = '#4aa8ff'; g.shadowBlur = 16; rim(g, G, 4.4, 3, '#4aa8ff'); g.restore(); rim(g, G, 4.4, 1.3, '#e2f4ff');
      for (const s of [-1, 1]) for (let i = -2; i <= 2; i++) { g.beginPath(); g.roundRect(G.x + s * (G.hw + 17) - 5, G.y + i * 21 - 7, 10, 14, 3); g.fillStyle = '#0a1020'; g.fill(); g.fillStyle = i ? 'rgba(74,168,255,0.55)' : '#e2f4ff'; g.fillRect(G.x + s * (G.hw + 17) - 2.5, G.y + i * 21 - 4, 5, 8); }
    },
    glass(g, G) { glassOf(g, G, 'rgba(74,168,255,0.045)', 'rgba(0,10,34,1)', 20); shine(g, G, 0.9); },
  },
  // Bubbles: pink candy plastic, and a ring of soap film.
  bubble: {
    body(g, w, h, G) {
      g.fillStyle = grad(g, 0, 0, w * 0.3, h, 0, '#ffb8e2', 0.5, '#f084c4', 1, '#b94a92'); g.fillRect(0, 0, w, h);
      for (let i = 0; i < 46; i++) {
        const x = hash(i * 7 + 3) * w, y = hash(i * 13 + 5) * h, r = 7 + hash(i * 5 + 1) * 25;
        g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = 'rgba(255,255,255,0.10)'; g.fill(); g.lineWidth = 1.6; g.strokeStyle = 'rgba(255,255,255,0.35)'; g.stroke();
        g.beginPath(); g.arc(x, y, r * 0.7, -2.7, -1.7); g.lineWidth = Math.max(1.5, r * 0.13); g.lineCap = 'round'; g.strokeStyle = 'rgba(255,255,255,0.75)'; g.stroke();
      }
    },
    top(g, w, h, G) {
      rim(g, G, 12, 34, 'rgba(90,16,66,0.35)'); rim(g, G, 11, 26, grad(g, 0, G.y - G.hh, 0, G.y + G.hh, 0, '#ffffff', 0.4, '#ffd9ee', 1, '#d883b8'));
      rim(g, G, 18, 2, 'rgba(255,255,255,0.85)'); rim(g, G, 23.5, 1.4, 'rgba(140,40,104,0.5)');
      const q = g.createConicGradient(0.4, G.x, G.y); ['#8ff0ff', '#fff3a0', '#ff9fe0', '#a8b4ff', '#9fffd0', '#ffd0a0', '#8ff0ff'].forEach((v, i, a) => q.addColorStop(i / (a.length - 1), v));
      rim(g, G, 2.6, 8, '#8d2f6c'); rim(g, G, 2.6, 5, q); rim(g, G, 3.8, 1, 'rgba(255,255,255,0.9)');
    },
    glass(g, G) { glassOf(g, G, 'rgba(255,170,226,0.04)', 'rgba(80,10,60,1)', 20); shine(g, G, 1.5); },
  },
  // The storm: violet stone, a thin gold band of runes, four crystals that hold the lightning.
  storm: {
    body(g, w, h, G) {
      g.fillStyle = grad(g, 0, 0, w * 0.3, h, 0, '#57439a', 0.5, '#392a70', 1, '#1b1240'); g.fillRect(0, 0, w, h);
      for (let i = 0; i < 60; i++) { const x = hash(i * 11 + 2) * w, y = hash(i * 17 + 9) * h, r = 18 + hash(i * 3 + 4) * 40; g.beginPath(); for (let j = 0; j < 5; j++) { const a = j * TAU / 5 + hash(i * 31 + j) * 0.9; const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r; if (j) g.lineTo(px, py); else g.moveTo(px, py); } g.closePath(); g.fillStyle = i % 2 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.12)'; g.fill(); g.lineWidth = 1; g.strokeStyle = 'rgba(190,160,255,0.10)'; g.stroke(); }
    },
    top(g, w, h, G) {
      rim(g, G, 11, 28, 'rgba(6,2,20,0.6)'); rim(g, G, 10, 18, grad(g, 0, 0, w, h, 0, '#fff0b0', 0.3, '#d9a53a', 0.6, '#8a5f1c', 0.85, '#e6bb55', 1, '#59390f'));
      rim(g, G, 17.6, 1.4, 'rgba(255,248,205,0.7)'); rim(g, G, 2, 4, '#160a30'); rim(g, G, 3.6, 1.2, '#c9b0ff');
      g.lineCap = 'round'; g.lineWidth = 1.8; g.strokeStyle = 'rgba(66,38,6,0.85)';
      for (let i = 0; i < 52; i++) { // runes: little strokes, never quite the same
        const a = ((i + 0.5) / 52) * TAU, x = G.x + spow(Math.cos(a), 2 / 1.72) * (G.hw + 10), y = G.y + spow(Math.sin(a), 2 / 1.72) * (G.hh + 10), k = Math.floor(hash(i * 77) * 4);
        g.save(); g.translate(x, y); g.rotate(Math.atan2(y - G.y, x - G.x) + Math.PI / 2); g.beginPath();
        if (k === 0) { g.moveTo(0, -4); g.lineTo(0, 4); g.moveTo(0, -4); g.lineTo(3.4, -0.6); } else if (k === 1) { g.moveTo(-3, 4); g.lineTo(0, -4); g.lineTo(3, 4); } else if (k === 2) { g.moveTo(-2.6, -4); g.lineTo(2.6, 0); g.lineTo(-2.6, 4); } else { g.moveTo(-2.6, -4); g.lineTo(-2.6, 4); g.moveTo(2.6, -4); g.lineTo(2.6, 4); g.moveTo(-2.6, 0); g.lineTo(2.6, 0); }
        g.stroke(); g.restore();
      }
      for (let i = 0; i < 4; i++) {
        const sx = i & 1 ? 1 : -1, sy = i & 2 ? 1 : -1, x = G.x + sx * G.hw * 0.665, y = G.y + sy * (G.hh * 0.665 + 6), a = Math.atan2(-sy, -sx);
        g.save(); g.translate(x, y); g.rotate(a); g.shadowColor = '#9fe8ff'; g.shadowBlur = 18;
        g.beginPath(); g.moveTo(34, 0); g.lineTo(6, -13); g.lineTo(-26, -9); g.lineTo(-34, 0); g.lineTo(-26, 9); g.lineTo(6, 13); g.closePath(); g.fillStyle = grad(g, -34, 0, 34, 0, 0, '#4a86c8', 0.6, '#9fe8ff', 1, '#ffffff'); g.fill(); g.shadowBlur = 0;
        g.beginPath(); g.moveTo(34, 0); g.lineTo(6, -13); g.lineTo(-26, -9); g.lineTo(-34, 0); g.closePath(); g.fillStyle = 'rgba(255,255,255,0.38)'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#1a1040';
        g.beginPath(); g.moveTo(34, 0); g.lineTo(6, -13); g.lineTo(-26, -9); g.lineTo(-34, 0); g.lineTo(-26, 9); g.lineTo(6, 13); g.closePath(); g.stroke(); g.restore();
      }
    },
    glass(g, G) { glassOf(g, G, 'rgba(178,141,255,0.045)', 'rgba(20,6,50,1)', 24); shine(g, G, 0.9); },
  },
  // Scrap: down the bell of a blunderbuss, all rust, patches and rivets.
  scrap: {
    body(g, w, h, G) {
      g.fillStyle = grad(g, 0, 0, w * 0.4, h, 0, '#8a5238', 0.5, '#5f3626', 1, '#341b14'); g.fillRect(0, 0, w, h);
      for (let i = 0; i < 130; i++) { const x = hash(i * 7 + 11) * w, y = hash(i * 19 + 3) * h, r = 3 + hash(i * 23) * 20; g.beginPath(); g.ellipse(x, y, r, r * 0.6, hash(i) * 3, 0, TAU); g.fillStyle = i % 3 ? 'rgba(210,110,50,0.10)' : 'rgba(20,8,4,0.15)'; g.fill(); }
      const patch = (x, y, pw, ph, a, col) => { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(-pw / 2 + 2, -ph / 2 + 3, pw, ph); g.fillStyle = col; g.fillRect(-pw / 2, -ph / 2, pw, ph); g.lineWidth = 1.5; g.strokeStyle = 'rgba(255,220,180,0.3)'; g.strokeRect(-pw / 2 + 1, -ph / 2 + 1, pw - 2, ph - 2); for (const sx of [-1, 1]) for (const sy of [-1, 1]) screw(g, sx * (pw / 2 - 9), sy * (ph / 2 - 9), 3.6, '#e8d0b0', '#5a3a22', x); g.restore(); };
      patch(46, h - 62, 96, 78, 0.12, '#7b7f86'); patch(w - 50, h - 58, 104, 82, -0.1, '#a14a34'); patch(44, 60, 92, 74, -0.08, '#a14a34'); patch(w - 46, 66, 90, 84, 0.07, '#6d7178');
    },
    top(g, w, h, G) {
      rim(g, G, 20, 50, 'rgba(8,3,2,0.6)');
      const m = grad(g, G.x - G.hw, G.y - G.hh, G.x + G.hw, G.y + G.hh, 0, '#d9c3a8', 0.18, '#8d7764', 0.42, '#54443a', 0.62, '#8e6d52', 0.8, '#5a4436', 1, '#20160f');
      rim(g, G, 26, 18, m); rim(g, G, 34, 1.5, 'rgba(255,236,205,0.5)'); rim(g, G, 11, 15, grad(g, G.x + G.hw, G.y + G.hh, G.x - G.hw, G.y - G.hh, 0, '#c9a583', 0.4, '#5a4334', 1, '#1d120b')); rim(g, G, 18, 2, '#140b06');
      rim(g, G, 2, 5, '#120905'); rim(g, G, 5, 1.3, 'rgba(255,196,140,0.6)');
      for (let i = 0; i < 14; i++) { const a = (i + 0.5) * TAU / 14, r = G.hw + 26; screw(g, G.x + Math.cos(a) * r, G.y + Math.sin(a) * r, 5.4, '#f3dfc4', '#4a3322', a * 2); }
      for (let i = 0; i < 40; i++) { const a = hash(i * 9 + 1) * TAU, r = G.hw + 5 + hash(i * 3) * 28; g.beginPath(); g.ellipse(G.x + Math.cos(a) * r, G.y + Math.sin(a) * r, 3 + hash(i) * 9, 2 + hash(i + 50) * 4, a + 1.57, 0, TAU); g.fillStyle = 'rgba(200,92,34,0.28)'; g.fill(); }
    },
    glass(g, G) { glassOf(g, G, 'rgba(255,150,80,0.035)', 'rgba(24,8,2,1)', 34); shine(g, G, 0.45); },
  },
  // The torpedo: a submarine's periscope, handles and all.
  singularity: {
    body(g, w, h, G) {
      g.fillStyle = grad(g, 0, 0, 0, h, 0, '#3f5c60', 0.45, '#263c41', 1, '#101c21'); g.fillRect(0, 0, w, h);
      seam(g, 0, 26, w, 26); seam(g, 0, h - 26, w, h - 26); for (let x = 22; x < w; x += 46) { screw(g, x, 13, 3.4, '#cfe0dc', '#3a4e50', x); screw(g, x, h - 13, 3.4, '#cfe0dc', '#3a4e50', x); }
    },
    top(g, w, h, G) {
      rim(g, G, 14, 36, 'rgba(1,6,8,0.6)'); rim(g, G, 13, 26, grad(g, 0, G.y - G.hh, 0, G.y + G.hh, 0, '#dbe8e4', 0.2, '#87a09f', 0.5, '#4b6163', 0.8, '#6f8987', 1, '#1b292c'));
      rim(g, G, 21, 1.6, 'rgba(255,255,255,0.4)'); rim(g, G, 13, 1.4, 'rgba(0,0,0,0.45)'); rim(g, G, 2.6, 6, '#050b0d'); rim(g, G, 5.6, 1.4, 'rgba(178,226,216,0.75)');
      for (const s of [-1, 1]) { // the two grips
        const x = s < 0 ? 21 : w - 21, y = G.y; g.fillStyle = 'rgba(0,0,0,0.45)'; g.beginPath(); g.roundRect(x - 14, y - 72, 30, 150, 14); g.fill();
        g.beginPath(); g.roundRect(x - 15, y - 76, 30, 150, 14); g.fillStyle = grad(g, x - 15, 0, x + 15, 0, 0, '#ffe07a', 0.4, '#f2b52c', 1, '#9c6410'); g.fill(); g.save(); g.clip(); g.fillStyle = '#1a1d22'; for (let i = -4; i < 6; i++) { g.beginPath(); g.moveTo(x - 16, y + i * 30); g.lineTo(x + 16, y + i * 30 - 16); g.lineTo(x + 16, y + i * 30 - 2); g.lineTo(x - 16, y + i * 30 + 14); g.closePath(); g.fill(); } g.restore();
        g.beginPath(); g.roundRect(x - 15, y - 76, 30, 150, 14); g.lineWidth = 2.4; g.strokeStyle = '#0a0d10'; g.stroke(); g.globalAlpha = 0.35; g.beginPath(); g.roundRect(x - 9, y - 68, 5, 134, 3); g.fillStyle = '#ffffff'; g.fill(); g.globalAlpha = 1;
      }
    },
    glass(g, G) { glassOf(g, G, 'rgba(110,255,214,0.045)', 'rgba(0,16,14,1)', 34); shine(g, G, 0.7); },
  },
  // The swarm: a pink and cream toy console. Every rocket wants a cuddle.
  swarm: {
    body(g, w, h, G) {
      g.fillStyle = grad(g, 0, 0, w * 0.2, h, 0, '#fff7fb', 0.5, '#f7d6e8', 1, '#d99fc2'); g.fillRect(0, 0, w, h);
      const heart = (x, y, s, a, col) => { g.save(); g.translate(x, y); g.rotate(a); drawIcon(g, 'heart', 0, 1.5, s, 'rgba(120,20,80,0.35)'); drawIcon(g, 'heart', 0, 0, s, col); g.restore(); };
      heart(30, 34, 34, -0.2, '#ff6fb8'); heart(64, 20, 18, 0.2, '#ff9fd0'); heart(w - 30, h - 32, 34, 0.2, '#ff6fb8'); heart(w - 64, h - 18, 18, -0.2, '#ff9fd0'); heart(w - 28, 32, 24, 0.15, '#ff9fd0'); heart(26, h - 28, 24, -0.15, '#ff9fd0');
      for (const [x, y, c] of [[13.5, G.y - 28, '#5ad1ff'], [13.5, G.y, '#ffd34d'], [13.5, G.y + 28, '#6fe36a'], [w - 13.5, G.y - 28, '#ff6b5c'], [w - 13.5, G.y, '#b28dff'], [w - 13.5, G.y + 28, '#ff9f40']]) { g.beginPath(); g.arc(x, y + 2, 9.5, 0, TAU); g.fillStyle = 'rgba(120,40,90,0.4)'; g.fill(); g.beginPath(); g.arc(x, y, 9, 0, TAU); g.fillStyle = c; g.fill(); g.beginPath(); g.ellipse(x - 2.5, y - 4, 5, 2.6, -0.4, 0, TAU); g.fillStyle = 'rgba(255,255,255,0.6)'; g.fill(); }
    },
    top(g, w, h, G) {
      rim(g, G, 11, 28, 'rgba(130,40,90,0.28)'); rim(g, G, 10, 20, grad(g, 0, G.y - G.hh, 0, G.y + G.hh, 0, '#ffa6d6', 0.5, '#ff6fb8', 1, '#c23f86')); rim(g, G, 16, 1.8, 'rgba(255,255,255,0.75)');
      rim(g, G, 2, 5, '#4a1236'); rim(g, G, 4.6, 1.3, 'rgba(255,226,242,0.9)');
      for (let i = 0; i < 44; i++) { const a = (i / 44) * TAU, x = G.x + spow(Math.cos(a), 0.5) * (G.hw + 10), y = G.y + spow(Math.sin(a), 0.5) * (G.hh + 10); g.beginPath(); g.arc(x, y, 1.7, 0, TAU); g.fillStyle = 'rgba(255,255,255,0.65)'; g.fill(); } // stitches
    },
    glass(g, G) { glassOf(g, G, 'rgba(255,122,200,0.03)', 'rgba(50,6,34,1)', 18); shine(g, G, 0.9); },
  },
  // Dragonfire: looking out of the dragon's mouth.
  dragonfire: {
    body(g, w, h, G) {
      g.fillStyle = grad(g, 0, 0, 0, h, 0, '#3c8a4e', 0.5, '#27643c', 1, '#123822'); g.fillRect(0, 0, w, h);
      for (let y = -10, r = 0; y < h + 24; y += 17, r++) for (let x = r % 2 ? 0 : -15; x < w + 20; x += 30) { g.beginPath(); g.arc(x, y, 17, 0.15, Math.PI - 0.15); g.lineWidth = 2.4; g.strokeStyle = 'rgba(6,28,14,0.5)'; g.stroke(); g.beginPath(); g.arc(x, y - 2, 15, 0.5, Math.PI - 0.5); g.lineWidth = 1.3; g.strokeStyle = 'rgba(180,255,170,0.22)'; g.stroke(); }
      for (let i = 0; i < 10; i++) { g.globalAlpha = 0.13; rim(g, G, 14 + i, 10 + i * 9, '#090503'); } g.globalAlpha = 1; // scorched
    },
    top(g, w, h, G) {
      rim(g, G, 9, 24, '#2a0d0a'); rim(g, G, 8, 15, grad(g, 0, G.y - G.hh, 0, G.y + G.hh, 0, '#c4473a', 0.5, '#8d2a24', 1, '#d2553f')); rim(g, G, 12.5, 2, 'rgba(255,190,170,0.4)');
      g.save(); g.shadowColor = '#ff8a3d'; g.shadowBlur = 20; rim(g, G, 1, 3, '#ff8a3d'); g.restore(); rim(g, G, 0.6, 1.2, '#ffe0a0');
      const tooth = (x, len, tw, dir) => {
        const t = (x - G.x) / G.hw, y = G.y - dir * G.hh * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t), 2.5)), 0.5) * 1.0, y0 = y - dir * 7, y1 = y + dir * len, bend = -t * 9;
        g.beginPath(); g.moveTo(x - tw / 2, y0); g.quadraticCurveTo(x - tw * 0.28 + bend * 0.4, y + dir * len * 0.5, x + bend, y1); g.quadraticCurveTo(x + tw * 0.34 + bend * 0.4, y + dir * len * 0.5, x + tw / 2, y0); g.closePath();
        g.fillStyle = grad(g, 0, y0, 0, y1, 0, '#c9ab78', 0.35, '#f7ebcd', 1, '#fffdf2'); g.fill(); g.lineWidth = 2.4; g.lineJoin = 'round'; g.strokeStyle = '#2a0d0a'; g.stroke();
        g.beginPath(); g.moveTo(x - tw * 0.2, y0 + dir * 7); g.quadraticCurveTo(x - tw * 0.12 + bend * 0.3, y + dir * len * 0.4, x + bend * 0.7 - 1, y + dir * len * 0.72); g.lineWidth = 2; g.strokeStyle = 'rgba(255,255,255,0.8)'; g.stroke();
      };
      for (const [t, l, tw] of [[-0.86, 22, 26], [-0.72, 34, 32], [-0.54, 62, 40], [-0.36, 32, 32], [-0.19, 26, 30], [0, 24, 30], [0.19, 26, 30], [0.36, 32, 32], [0.54, 62, 40], [0.72, 34, 32], [0.86, 22, 26]]) tooth(G.x + t * G.hw, l, tw, 1);
      for (const [t, l, tw] of [[-0.8, 24, 28], [-0.63, 46, 36], [-0.44, 28, 30], [-0.26, 22, 28], [-0.09, 20, 28], [0.09, 20, 28], [0.26, 22, 28], [0.44, 28, 30], [0.63, 46, 36], [0.8, 24, 28]]) tooth(G.x + t * G.hw, l, tw, -1);
    },
    glass(g, G) { glassOf(g, G, 'rgba(255,120,40,0.04)', 'rgba(60,14,0,1)', 30); },
  },
  // Kegs: the great window in the stern of a pirate ship.
  kegs: {
    body(g, w, h, G) {
      const ph = h / 9;
      for (let i = 0; i < 9; i++) { const y = i * ph, v = hash(i * 41 + 7); g.fillStyle = grad(g, 0, y, 0, y + ph, 0, v > 0.5 ? '#9a6638' : '#8a5930', 0.8, v > 0.5 ? '#7c4e28' : '#6e4322', 1, '#4a2b14'); g.fillRect(0, y, w, ph); g.fillStyle = 'rgba(20,9,2,0.75)'; g.fillRect(0, y + ph - 2, w, 2); g.fillStyle = 'rgba(255,220,170,0.16)'; g.fillRect(0, y, w, 1.4);
        for (let j = 0; j < 9; j++) { const x = hash(i * 13 + j * 5) * w, l = 24 + hash(i + j * 9) * 70, yy = y + 6 + hash(i * 3 + j) * (ph - 14); g.beginPath(); g.moveTo(x, yy); g.quadraticCurveTo(x + l / 2, yy + 3 - hash(j) * 6, x + l, yy); g.lineWidth = 1.3; g.strokeStyle = 'rgba(40,18,4,0.35)'; g.stroke(); }
        for (const x of [12, w - 12]) screw(g, x, y + ph / 2, 3.2, '#d8c6a8', '#4a3a28', i); }
    },
    top(g, w, h, G) {
      rim(g, G, 14, 36, 'rgba(14,6,1,0.5)'); rim(g, G, 13, 26, grad(g, 0, G.y - G.hh, 0, G.y + G.hh, 0, '#7a4a22', 0.5, '#5b3415', 1, '#371c08')); rim(g, G, 24, 2.4, '#e2b04a'); rim(g, G, 20.5, 1, 'rgba(20,9,2,0.8)'); rim(g, G, 3, 6, '#1d0e04'); rim(g, G, 6, 1.6, '#c9923a');
      g.save(); g.beginPath(); G.path(g); g.clip(); // two slim bars, as every proper stern window has
      for (const x of [G.x - G.hw * 0.52, G.x + G.hw * 0.52]) { g.fillStyle = '#1d0e04'; g.fillRect(x - 4.5, 0, 9, h); g.fillStyle = grad(g, x - 3, 0, x + 3, 0, 0, '#8a5a2c', 1, '#4a2b12'); g.fillRect(x - 3, 0, 6, h); }
      g.restore();
      const sy = h - 46, sw = 150; // clear of ENGINEERING's tab, which stands on the dock's edge
       g.beginPath(); g.roundRect(G.x - sw / 2 + 2, sy - 15, sw, 34, 7); g.fillStyle = 'rgba(0,0,0,0.5)'; g.fill(); g.beginPath(); g.roundRect(G.x - sw / 2, sy - 18, sw, 34, 7); g.fillStyle = grad(g, 0, sy - 18, 0, sy + 16, 0, '#c08a48', 1, '#7d4f22'); g.fill(); g.lineWidth = 2.4; g.strokeStyle = '#2a1406'; g.stroke();
      g.font = '800 21px "Arial Rounded MT Bold","Trebuchet MS",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(255,226,160,0.6)'; g.fillText('ASTERN', G.x + 1, sy + 1.2); g.fillStyle = '#2a1406'; g.fillText('ASTERN', G.x, sy); screw(g, G.x - sw / 2 + 11, sy - 1, 3.6, '#ffe9a8', '#7a4f1a', 0.4); screw(g, G.x + sw / 2 - 11, sy - 1, 3.6, '#ffe9a8', '#7a4f1a', 1.4);
    },
    glass(g, G) { glassOf(g, G, 'rgba(255,214,120,0.035)', 'rgba(24,10,0,1)', 26); shine(g, G, 0.8); },
  },
};

// One frame on its own canvas. scale: device pixels per HUD unit.
export function paintFrame(item, w, h, scale, accent = '#ffd34d') {
  const id = LOOKS[item] ? item : 'plasma', G = SHAPES[id](w, h), L = LOOKS[id], cv = makeCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  const g = cv && cv.getContext('2d');
  if (!g) return { cv: null, G };
  g.scale(cv.width / w, cv.height / h); g.lineJoin = 'round';
  L.glass(g, G);
  g.save(); g.beginPath(); g.rect(0, 0, w, h); G.path(g, 1); g.clip('evenodd'); L.body(g, w, h, G, accent); g.restore();
  L.top(g, w, h, G, accent);
  return { cv, G };
}

// ================================================================ small pictures, painted once

function yokePic(scale, A) { // the pilot's wheel, seen from the seat; its middle is the picture's middle
  const n = 150, cv = makeCanvas(Math.round(n * scale), Math.round(n * scale)), g = cv && cv.getContext('2d');
  if (!g) return null;
  g.scale(cv.width / n, cv.height / n); g.translate(n / 2, n / 2); g.lineCap = 'round'; g.lineJoin = 'round';
  const arms = () => { g.beginPath(); g.moveTo(-52, -26); g.bezierCurveTo(-58, 6, -40, 20, 0, 20); g.bezierCurveTo(40, 20, 58, 6, 52, -26); };
  arms(); g.lineWidth = 19; g.strokeStyle = '#080b1d'; g.stroke(); arms(); g.lineWidth = 13; g.strokeStyle = grad(g, 0, -26, 0, 30, 0, '#8494c4', 1, '#3c4878'); g.stroke(); arms(); g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,0.28)'; g.stroke();
  for (const s of [-1, 1]) { g.beginPath(); g.moveTo(s * 53, -34); g.lineTo(s * 55, -8); g.lineWidth = 23; g.strokeStyle = '#080b1d'; g.stroke(); g.lineWidth = 17; g.strokeStyle = A; g.stroke(); g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,0.45)'; g.beginPath(); g.moveTo(s * 53 - 4, -33); g.lineTo(s * 55 - 4, -10); g.stroke(); g.beginPath(); g.arc(s * 52, -41, 5.5, 0, TAU); g.fillStyle = '#ff5a4a'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#080b1d'; g.stroke(); }
  g.beginPath(); g.arc(0, 20, 17, 0, TAU); g.fillStyle = '#080b1d'; g.fill(); g.beginPath(); g.arc(0, 20, 13.5, 0, TAU); g.fillStyle = radial(g, -4, 15, 0, 22, 0, '#ffffff', 0.3, A, 1, '#3a2a10'); g.fill();
  drawIcon(g, 'star', 0, 20, 16, 'rgba(10,16,36,0.75)');
  return cv;
}
const CHARM = { men: 'planet', plush: 'heart', fantasy: 'crown', pirates: 'cookie', adv: 'star' };
function charmPic(scale, livery, A) { // the lucky charm on its string; the string's top is the picture's top middle
  const w = 48, h = 78, cv = makeCanvas(Math.round(w * scale), Math.round(h * scale)), g = cv && cv.getContext('2d');
  if (!g) return null;
  g.scale(cv.width / w, cv.height / h); g.beginPath(); g.moveTo(24, 0); g.lineTo(24, 36); g.lineWidth = 3.4; g.strokeStyle = '#0a1024'; g.stroke(); g.lineWidth = 1.6; g.strokeStyle = '#f0f4ff'; g.stroke();
  g.beginPath(); g.arc(24, 54, 18, 0, TAU); g.fillStyle = '#0a1024'; g.fill(); g.beginPath(); g.arc(24, 54, 15.5, 0, TAU); g.fillStyle = radial(g, 18, 47, 0, 26, 0, '#ffffff', 0.35, A, 1, '#5a3f1a'); g.fill();
  drawIcon(g, CHARM[livery] || 'star', 24, 54, 19, '#ffffff', { lw: 2.2 }); g.beginPath(); g.ellipse(19, 46, 6, 3, -0.6, 0, TAU); g.fillStyle = 'rgba(255,255,255,0.55)'; g.fill();
  return cv;
}
// A soft arc of light at the top of a circle of 100: turned to the side a blow came from and stretched to the glass.
function flashPic(rgb) {
  const n = 320, cv = makeCanvas(n, n), g = cv && cv.getContext('2d');
  if (!g) return null;
  g.translate(n / 2, n / 2);
  for (let i = -44; i <= 44; i++) {
    const a = -Math.PI / 2 + (i / 44) * 0.72, k = Math.pow(Math.cos((i / 44) * Math.PI / 2), 1.3), r = n / 2;
    g.beginPath(); g.moveTo(Math.cos(a - 0.011) * r * 0.62, Math.sin(a - 0.011) * r * 0.62); g.arc(0, 0, r, a - 0.0105, a + 0.0105); g.lineTo(Math.cos(a + 0.011) * r * 0.62, Math.sin(a + 0.011) * r * 0.62); g.closePath();
    g.fillStyle = radial(g, 0, 0, r * 0.62, r, 0, `rgba(${rgb},0)`, 0.55, `rgba(${rgb},${(0.28 * k).toFixed(3)})`, 0.88, `rgba(${rgb},${(0.95 * k).toFixed(3)})`, 1, `rgba(255,255,255,${(0.9 * k).toFixed(3)})`); g.fill();
  }
  return cv;
}
function noisePic(seed) {
  const w = 160, h = 130, cv = makeCanvas(w, h), g = cv && cv.getContext('2d');
  if (!g) return null;
  const d = g.createImageData(w, h);
  for (let y = 0, i = 0; y < h; y++) { const band = 0.55 + 0.45 * hash(y * 31 + seed); for (let x = 0; x < w; x++, i += 4) { const v = hash(i * 7 + seed * 999), q = v > 0.52 ? 255 : 60; d.data[i] = q * 0.92; d.data[i + 1] = q * 0.82; d.data[i + 2] = q; d.data[i + 3] = v * 190 * band; } }
  g.putImageData(d, 0, 0);
  return cv;
}

// ================================================================ the layer

const rect = () => ({ x: 0, y: 0, w: 0, h: 0 });
function makeVp(first) {
  return {
    fp: true, first, pane: null, cockpit: first, stern: false, item: 'cockpit', dead: false, x: 0, y: 0, w: 1, h: 1, cx: 0, cy: 0, hw: 1, hh: 1, X: 0, Y: 0, round: false,
    f: 400, yaw: 0, pitch: 0, cosY: 1, sinY: 0, cosP: 1, sinP: 0, half: 0.4, project: null, free: rect(), arrows: rect(), blocks: [], frame: null, accent: '', scale: 0, tag: rect(),
  };
}
const P = { x: 0, y: 0, ok: false }, H = { a: 1, b: 1, c: 1 }, WEDGE = { a: 0, half: 0.4, color: '#fff' };

export class FpHud {
  constructor(hud) {
    this.hud = hud; this.K = hud.kit;
    this.vps = [makeVp(true), makeVp(false)];
    this.frames = []; // { item, w, h, scale, accent, cv, G }, the last used at the end
    this.pics = { scale: 0, accent: '', livery: '', yoke: null, charm: null, red: null, blue: null, noise: [null, null] };
    this.flashes = []; for (let i = 0; i < FLASHES; i++) this.flashes.push({ t: 0, a: 0, k: 0, hull: false });
    this.boxes = []; for (let i = 0; i < BOXES; i++) this.boxes.push({ x: 0, y: 0, id: null, set: false });
    this.group = []; for (let i = 0; i < 14; i++) this.group.push({ id: '', x0: 0, y0: 0, x1: 0, y1: 0, seen: false, st: null }); // part brackets
    this.count = { x: 0, y: 0, w: 120, h: 24 }; // the swarm's line of text: arrows step aside
    this.reset();
  }
  reset() {
    this.t = 0; this.close = 0; this.mark = 0; this.markCol = '#fff'; this.broke = null; this.brokeT = 0; this.swing = 0; this.swingV = 0; this.yoke = 0; this.lastV = 0;
    for (const f of this.flashes) f.t = 0;
    for (const b of this.boxes) b.set = false;
  }

  // The lanes' places in 3D: the shared ones hug the seam between the panes, the pilot's prompt stands on his compass, and
  // the stations' lanes lie flat on the dash and the lower frame. A crosshair (a quarter and three quarters across, level
  // with the middle of the view) keeps at least 75 u clear on every side.
  layout(set, Wu, Hu) {
    const cx = Wu / 2, D = Hu - 150, x0 = cx - 630;
    set('stack', cx - 270, 90, 540, 98);
    set('alert', cx - 240, 192, 480, 40);
    set('prompt', Wu / 4 - 201, D - DASH_H - HUMP_H - 38, 400, 30);
    set('laneHelm', x0, D - 88, 300, 62); set('laneWeapons', x0 + 310, D - 88, 440, 62); set('laneEng', x0 + 760, D - 88, 500, 62);
  }

  // ------------------------------------------------------------ the frame's viewports

  begin(F, s) {
    const K = this.K, k = K.k, w = F.w, dt = F.dt, scale = k * K.dpr, livery = (s && s.livery) || 'adv', accent = FACTION_COLOR[livery] || FACTION_COLOR.adv;
    this.t = F.time;
    for (let i = 0; i < 2; i++) {
      const v = this.vps[i], p = F.views[i], r = p.rect;
      v.pane = p; v.cockpit = p.kind === 'cockpit'; v.stern = p.kind === 'stern'; v.dead = !!p.dead || !s || s.alive === false;
      v.item = v.cockpit ? 'cockpit' : p.weapon || itemOf(s, p.kind);
      v.x = r.x / k; v.y = r.y / k; v.w = r.w / k; v.h = r.h / k; v.X = p.cross.x / k; v.Y = p.cross.y / k;
      v.f = v.h / 2 / Math.tan((p.fov * RAD) / 2); v.yaw = p.yaw; v.pitch = p.pitch; v.project = p.project;
      v.cosY = Math.cos(p.yaw); v.sinY = Math.sin(p.yaw); v.cosP = Math.cos(p.pitch); v.sinP = Math.sin(p.pitch);
      const q = v.frame;
      if (!q || q.item !== v.item || q.w !== v.w || q.h !== v.h || q.scale !== scale || q.accent !== accent) v.frame = this.frameOf(v.item, v.w, v.h, scale, accent);
      const G = v.frame.G;
      v.cx = v.x + G.x; v.cy = v.y + G.y; v.hw = G.hw; v.hh = G.hh; v.round = G.round; v.half = Math.atan(G.hw / v.f);
      const f = v.free, a = v.arrows, in_ = v.cockpit ? 26 : 30;
      if (v.dead) { f.x = v.x; f.y = v.y; f.w = v.w; f.h = v.h; } else { f.x = v.cx - v.hw; f.y = v.cy - v.hh; f.w = 2 * v.hw; f.h = 2 * v.hh; }
      a.x = f.x + in_; a.y = f.y + in_; a.w = f.w - 2 * in_; a.h = f.h - 2 * in_;
      v.blocks.length = 0;
      for (const b of this.hud.blocks) v.blocks.push(b);
      if (v.tag.w > 0) v.blocks.push(v.tag);
    }
    // The other weapon's frame is painted before anyone asks for it, and drawn once as a dot under the top bar: a graphics
    // chip needs up to a fifth of a second for the first one of its kind, too long for the moment of a change of sight
    const T = s && s.tech, v1 = this.vps[1], next = T && T.heavy ? (v1.item === T.heavy.id ? (T.gun && T.gun.id) || 'plasma' : T.heavy.id) : null;
    if (next && !v1.dead) { const e = this.frameOf(next, v1.w, v1.h, scale, accent); if (!e.warm && e.cv) { e.warm = true; K.ctx.drawImage(e.cv, 4, 4, 1, 1); } }
    if (dt > 0) this.age(F, s, w, dt);
    const Q = this.pics;
    if (Q.scale !== scale || Q.accent !== accent || Q.livery !== livery) {
      Q.scale = scale; Q.accent = accent; Q.livery = livery; Q.yoke = yokePic(scale, accent); Q.charm = charmPic(scale, livery, accent);
      if (!Q.red) { Q.red = flashPic('255,70,44'); Q.blue = flashPic('90,200,255'); Q.noise[0] = noisePic(3); Q.noise[1] = noisePic(71); }
    }
  }
  frameOf(item, w, h, scale, accent) {
    const L = this.frames;
    for (let i = 0; i < L.length; i++) { const e = L[i]; if (e.item === item && e.w === w && e.h === h && e.scale === scale && e.accent === accent) { L.splice(i, 1); L.push(e); return e; } }
    if (L.length >= FRAME_MAX) L.shift();
    const e = { item, w, h, scale, accent, warm: false, ...paintFrame(item, w, h, scale, accent) };
    L.push(e);
    return e;
  }

  age(F, s, w, dt) {
    const fp = w.fp, on = fp && fp.hit.ship && !fp.jam && !this.vps[1].stern ? 1 : 0;
    this.close += (on - this.close) * Math.min(1, 16 * dt);
    this.mark = Math.max(0, this.mark - dt); this.brokeT = Math.max(0, this.brokeT - dt);
    for (const f of this.flashes) f.t = Math.max(0, f.t - dt);
    // the yoke follows the turn; the charm swings against it, and on every push of the engines
    const top = s ? Math.max(0.1, FP.turn * (s.turn || 1)) : 1, wheel = fp ? clamp((fp.turnV || 0) / top, -1, 1) : 0;
    this.yoke += (wheel - this.yoke) * Math.min(1, 10 * dt);
    const sp = s ? Math.hypot(s.vx || 0, s.vy || 0) : 0, push = clamp((sp - this.lastV) / Math.max(dt, 0.004), -300, 300); this.lastV = sp;
    const g = -this.swing * 46 - this.swingV * 2.1 + wheel * 26 + push * 0.012 * (this.swing >= 0 ? 1 : -1);
    this.swingV += g * Math.min(dt, 0.05); this.swing = clamp(this.swing + this.swingV * Math.min(dt, 0.05), -0.9, 0.9);
  }

  clip(c, v) {
    c.beginPath();
    if (v.dead) { c.rect(v.x, v.y, v.w, v.h); c.clip(); return; }
    c.translate(v.x, v.y); v.frame.G.path(c, 1); c.translate(-v.x, -v.y); c.clip();
  }
  // CSS px of a world point to HUD units.
  pr(v, x, y, h) { v.project(x, y, h, P); const k = this.K.k; P.x /= k; P.y /= k; return P; }
  depth(v, x, y, h) { const e = v.pane.eye; return ((x - e.x) * v.cosY + (y - e.y) * v.sinY) * v.cosP + (h - e.z) * v.sinP; }
  wedge(i) { const v = this.vps[i]; WEDGE.a = v.yaw; WEDGE.half = v.half; WEDGE.color = v.cockpit ? ROLE_COLOR.helm : ROLE_COLOR.weapons; return WEDGE; }

  // ------------------------------------------------------------ events

  event(ev, w) {
    const s = w && w.player, fp = w && w.fp;
    if (!s || !fp) return;
    if (ev.type === 'hit' || ev.type === 'shield') {
      if (ev.player) {
        const dx = ev.x - s.x, dy = ev.y - s.y;
        if (dx * dx + dy * dy < 9) return; // a burn has no side
        const a = Math.atan2(dy, dx), hull = ev.type === 'hit', k = clamp((hull ? ev.dmg : ev.amount) / 14, 0.35, 1);
        let q = null;
        for (const f of this.flashes) if (f.t > 0 && f.hull === hull && Math.abs(turn(f.a, a)) < 0.5) { q = f; break; }
        if (!q) { q = this.flashes[0]; for (const f of this.flashes) if (f.t < q.t) q = f; }
        q.a = a; q.hull = hull; q.k = Math.max(k, q.t > 0 ? q.k * (q.t / 0.7) : 0); q.t = 0.7;
      } else if (ev.ship === w.lock || ev.ship === fp.hit.ship) {
        const T = s.tech || {}, id = ev.wid;
        if (id === ((T.gun && T.gun.id) || 'plasma') || (T.heavy && id === T.heavy.id)) { this.mark = 0.16; this.markCol = ev.type === 'hit' ? '#ffffff' : COL.shield; }
      }
    } else if (ev.type === 'station' && ev.off && !ev.player && ev.ship === w.lock && ev.st) { this.broke = BROKE[ev.st.id] || null; this.brokeT = this.broke ? 1.6 : 0; }
  }

  // ------------------------------------------------------------ parts of the looked-at ship, and the static (clipped)

  parts(c, v, F, s) {
    const w = F.w, fp = w.fp, L = w.lock;
    if (v.cockpit || !fp) return;
    if (fp.jam && !v.stern) { this.jam(c, v); return; }
    if (v.stern || !L || L.alive === false || L === s) return;
    const Z = zonesOf(L.model, L.radius), n = Z.length;
    if (!n) return;
    const hot = fp.hit.ship === L ? fp.hit.part : null, want = wanted(F.hint, L), ca = Math.cos(L.a), sa = Math.sin(L.a), e = v.pane.eye, B = this.group;
    let m = 0;
    for (let i = 0; i < n; i++) {
      const z = Z[i], st = stationOf(L, z.id);
      if (!st) continue;
      const x = L.x + z.x * ca - z.y * sa, y = L.y + z.x * sa + z.y * ca, h = (L.z || 0) + z.z, d = this.depth(v, x, y, h);
      if (d < 4) continue;
      this.pr(v, x, y, h);
      const r = Math.max(8, (z.r * v.f) / d), dx = x - e.x, dy = y - e.y, dz = h - e.z, q = Math.hypot(dx, dy, dz) || 1;
      const seen = partHit(L, e.x, e.y, e.z, dx / q, dy / q, dz / q) === z.id;
      // zones of one part that touch on screen share a bracket (three nozzles are "the engines")
      let g = null;
      for (let j = 0; j < m; j++) { const b = B[j]; if (b.id === z.id && b.seen === seen && P.x - r < b.x1 + 4 && P.x + r > b.x0 - 4 && P.y - r < b.y1 + 4 && P.y + r > b.y0 - 4) { g = b; break; } }
      if (g) { g.x0 = Math.min(g.x0, P.x - r); g.x1 = Math.max(g.x1, P.x + r); g.y0 = Math.min(g.y0, P.y - r); g.y1 = Math.max(g.y1, P.y + r); continue; }
      if (m >= B.length) break;
      g = B[m++]; g.id = z.id; g.st = st; g.seen = seen; g.x0 = P.x - r; g.x1 = P.x + r; g.y0 = P.y - r; g.y1 = P.y + r;
    }
    let wantSeen = false;
    for (let pass = 0; pass < 2; pass++) for (let j = 0; j < m; j++) { // the part under the crosshair last, on top
      const b = B[j], on = b.id === hot, wish = want !== null && PARTS_OF[b.id] === want && !b.st.offline;
      if (wish && b.seen) wantSeen = true;
      if (on === (pass === 0) || !b.seen) continue;
      this.bracket(c, b, on, wish);
    }
    if (want !== null && !wantSeen && !partGone(L, want)) { // the part the mission asks for is on the far side
      this.pr(v, L.x, L.y, L.z || 0); hullOf(L, H);
      const d = Math.max(4, this.depth(v, L.x, L.y, L.z || 0)), y = P.y + (H.c * v.f) / d + 20;
      if (P.ok) this.K.outlined(FAR_SIDE[want] || 'OTHER SIDE!', P.x, clamp(y, v.free.y + 14, v.free.y + v.free.h - 16), 16, OBJ);
    }
  }
  bracket(c, b, on, wish) {
    const K = this.K, off = b.st.offline, t = this.t, x = (b.x0 + b.x1) / 2, y = (b.y0 + b.y1) / 2, pad = on ? 3 : 1, hw = (b.x1 - b.x0) / 2 + pad, hh = (b.y1 - b.y0) / 2 + pad;
    const col = off ? '#ff6a5a' : on ? '#ffffff' : wish ? OBJ : '#cfe3ff', l = Math.max(4, Math.min(hw, hh) * 0.5);
    c.globalAlpha = off ? 0.65 : on ? 1 : wish ? 0.8 + 0.2 * Math.sin(t * 7) : 0.8;
    c.beginPath();
    for (let i = 0; i < 4; i++) { const sx = i & 1 ? 1 : -1, sy = i & 2 ? 1 : -1; c.moveTo(x + sx * hw, y + sy * (hh - l)); c.lineTo(x + sx * hw, y + sy * hh); c.lineTo(x + sx * (hw - l), y + sy * hh); }
    c.lineCap = 'round'; c.lineJoin = 'round'; ink(c, col, on ? 3.2 : wish ? 2.6 : 2);
    // the icon on a dark coin: over a small part, on the rim of a big one (the crosshair's part has its icon beside its name)
    const s = 16, big = on || Math.min(hw, hh) > 19, iy = big ? y - hh : y, f = clamp((b.st.integ ?? 100) / 100, 0, 1);
    if (!on) {
    c.beginPath(); c.arc(x, iy, s * 0.74, 0, TAU); c.fillStyle = 'rgba(8,12,30,0.88)'; c.fill();
    if (!off && f < 0.995) { c.beginPath(); c.arc(x, iy, s * 0.74 + 1.5, -Math.PI / 2, -Math.PI / 2 + TAU * f); c.lineWidth = 2.6; c.strokeStyle = hullColor(f, t); c.stroke(); }
    K.icon(b.id, x, iy, s, off ? '#a8b0c8' : col);
    if (off) K.icon('cross', x, iy, s, '#ff5a4a');
    }
    c.globalAlpha = 1;
    if (wish) { const by = y - hh - (big ? s : 6) - 8 - 4 * Math.abs(Math.sin(t * 5)); c.beginPath(); c.moveTo(x - 8, by - 9); c.lineTo(x + 8, by - 9); c.lineTo(x, by + 1); c.closePath(); c.lineWidth = 3; c.strokeStyle = INK; c.stroke(); c.fillStyle = OBJ; c.fill(); }
  }
  jam(c, v) { // static on the glass: two sheets of noise that jump about, and a few torn lines
    const q = this.pics.noise, n = Math.floor(this.t * 14), x = v.cx - v.hw, y = v.cy - v.hh, w = 2 * v.hw, h = 2 * v.hh;
    c.imageSmoothingEnabled = false;
    for (let i = 0; i < 2; i++) if (q[i]) { c.globalAlpha = i ? 0.2 : 0.3; const ox = hash(n * 3 + i) * 60, oy = hash(n * 5 + i * 7) * 60; c.drawImage(q[i], x - ox, y - oy, w + 70, h + 70); }
    c.imageSmoothingEnabled = true; c.fillStyle = JAM;
    for (let i = 0; i < 5; i++) { c.globalAlpha = 0.14 + 0.16 * hash(n * 11 + i); c.fillRect(x, y + hash(n * 13 + i * 3) * h, w, 2 + 7 * hash(n * 17 + i)); }
    c.globalAlpha = 1;
  }

  // ------------------------------------------------------------ the painted frame and the instruments

  frame(c, v, F, s) {
    const e = v.frame, sw = v.pane.swapT ?? 1;
    if (v.dead) { c.lineWidth = 3; c.strokeStyle = '#0a1024'; c.strokeRect(v.x + 1.5, v.y + 1.5, v.w - 3, v.h - 3); v.tag.w = 0; return; }
    if (e.cv) {
      c.save(); c.beginPath(); c.rect(v.x, v.y, v.w, v.h); c.clip();
      if (sw < 1 && !v.cockpit) { const k = 1 + 0.22 * (1 - sw) * (1 - sw), x = v.x + v.w / 2, y = v.y + v.h / 2; c.drawImage(e.cv, x - (v.w * k) / 2, y - (v.h * k) / 2, v.w * k, v.h * k); } // a new sight swings in
      else c.drawImage(e.cv, v.x, v.y, v.w, v.h);
      if (v.cockpit) this.cockpit(c, v, F, s);
      c.restore();
    }
    if (v.cockpit) this.tagHelm(c, v, F, s); else this.tagGun(c, v, F, s);
  }
  seam(c) { // the post between the panes
    const a = this.vps[0], b = this.vps[1], x = a.x + a.w, w = b.x - x;
    c.fillStyle = '#04060f'; c.fillRect(x - 0.5, a.y, w + 1, a.h); c.fillStyle = 'rgba(150,170,235,0.35)'; c.fillRect(x + w / 2 - 0.5, a.y, 1, a.h);
  }

  cockpit(c, v, F, s) {
    const Q = this.pics, B = v.y + v.h - DASH_H, mx = v.x + v.w / 2;
    this.compass(c, v, F, s, mx, B - HUMP_H + 23);
    if (Q.yoke) { c.save(); c.translate(mx, v.y + v.h - 20 + 3 * Math.abs(this.yoke)); c.rotate(this.yoke * 0.6); c.drawImage(Q.yoke, -75, -75, 150, 150); c.restore(); }
    if (Q.charm) { c.save(); c.translate(mx + 24, v.y + 8); c.rotate(this.swing); c.drawImage(Q.charm, -20, 0, 40, 65); c.restore(); }
  }

  // The heading strip: letters as on the radar (north is up there), enemies, the mission, planets, where the ship is really
  // drifting and where the gunner is looking. What lies further round waits at the strip's end.
  compass(c, v, F, s, x, y) {
    const K = this.K, w = F.w, W = 2 * HUMP_W - 52, hw = W / 2, a = v.yaw, px = hw / COMPASS;
    c.save(); c.beginPath(); c.rect(x - hw, y - 14, W, 28); c.clip();
    const step = 15 * RAD, i0 = Math.ceil((a - COMPASS) / step), i1 = Math.floor((a + COMPASS) / step);
    c.lineCap = 'butt';
    for (let i = i0; i <= i1; i++) {
      const dx = (i * step - a) * px, q = ((i % 24) + 24) % 24, big = q % 6 === 0;
      c.globalAlpha = 1 - 0.55 * Math.abs(dx) / hw;
      if (big) K.text(LETTER[q / 6], x + dx, y + 0.5, 16, q === 18 ? '#ffd9a8' : '#ffffff', 'center', 700);
      else if (q % 3 === 0) K.text(BETWEEN[(q - 3) / 6], x + dx, y + 0.5, 12, '#a9bdf0', 'center', 700);
      else { c.beginPath(); c.moveTo(x + dx, y + (q % 3 ? 3 : -2)); c.lineTo(x + dx, y + 8); c.lineWidth = q % 3 ? 1.4 : 2; c.strokeStyle = '#8ea6e8'; c.stroke(); }
    }
    c.globalAlpha = 1;
    // where the gunner looks: a soft band
    const g = this.vps[1], gr = turn(g.yaw, a);
    if (Math.abs(gr) < COMPASS + g.half) { const gx = x + gr * px, gw = g.half * px; c.fillStyle = 'rgba(255,122,102,0.2)'; c.fillRect(gx - gw, y - 13, 2 * gw, 26); c.fillStyle = ROLE_COLOR.weapons; c.fillRect(gx - gw, y - 13, 1.5, 26); c.fillRect(gx + gw - 1.5, y - 13, 1.5, 26); }
    c.restore();
    const near = w.nearPlanet, rr = s ? radarRange(s) : 0;
    if (near && s) this.pip(c, x, y, hw, px, turn(Math.atan2(near.y - s.y, near.x - s.x), a), FACTIONS[near.faction]?.color || COL.neutral, 'dot');
    if (s) for (const sh of w.ships) if (sh !== s && isThreat(sh) && Math.hypot(sh.x - s.x, sh.y - s.y) < rr) this.pip(c, x, y, hw, px, turn(Math.atan2(sh.y - s.y, sh.x - s.x), a), COL.enemy, sh.boss ? 'boss' : 'foe');
    const pt = F.hint && F.hint.point;
    if (s && pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) this.pip(c, x, y, hw, px, turn(Math.atan2(pt.y - s.y, pt.x - s.x), a), OBJ, 'goal');
    if (s && Math.hypot(s.vx || 0, s.vy || 0) > 25) this.pip(c, x, y, hw, px, turn(Math.atan2(s.vy, s.vx), a), COL.helm, 'drift');
    c.beginPath(); c.moveTo(x - 6, y - 17); c.lineTo(x + 6, y - 17); c.lineTo(x, y - 8); c.closePath(); c.fillStyle = '#ffffff'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = INK; c.stroke();
  }
  pip(c, x, y, hw, px, rel, col, kind) {
    const far = Math.abs(rel) > COMPASS, X = x + clamp(rel * px, -hw + 5, hw - 5), s = kind === 'boss' ? 7 : kind === 'goal' ? 6.5 : 4.8;
    c.globalAlpha = far ? 0.55 : 1; c.beginPath();
    if (kind === 'drift') { c.arc(X, y + 9, 3.6, 0, TAU); c.lineWidth = 3.4; c.strokeStyle = INK; c.stroke(); c.lineWidth = 2; c.strokeStyle = col; c.stroke(); c.globalAlpha = 1; return; }
    const Y = kind === 'foe' || kind === 'boss' ? y - 8 : y + (kind === 'dot' ? 9 : -6);
    if (kind === 'dot') c.arc(X, Y, 3.6, 0, TAU); else { c.moveTo(X, Y - s); c.lineTo(X + s * 0.85, Y); c.lineTo(X, Y + s); c.lineTo(X - s * 0.85, Y); c.closePath(); }
    c.lineWidth = 2.4; c.strokeStyle = INK; c.stroke(); c.fillStyle = col; c.fill(); c.globalAlpha = 1;
  }

  // ------------------------------------------------------------ seat tags

  flash(role) { const d = this.hud.dockView; return !!d && d.t - d.tagT[role] < 0.6 && (d.t * 10) % 2 < 1; }
  plate(c, x, y, w, h, col) { c.beginPath(); c.roundRect(x, y, w, h, h / 2); c.fillStyle = 'rgba(8,12,30,0.92)'; c.fill(); c.lineWidth = 1.8; c.strokeStyle = col; c.stroke(); }
  tagHelm(c, v, F) {
    const K = this.K, R = this.hud.R.status, col = ROLE_COLOR.helm, seat = F.owner.helm, tw = K.seatTagWidth(seat), nw = K.measure(ROLE_NAME.helm, 14, 700), w = tw + nw + 42, x = R.x, y = R.y + R.h + 8, q = v.tag;
    q.x = x; q.y = y; q.w = w; q.h = 28;
    this.plate(c, x, y, w, 28, col);
    K.seatTag(seat, x + 5, y + 14, this.flash('helm') ? FLASH_O : undefined); K.icon(ROLE_ICON.helm, x + tw + 19, y + 14, 16, col); K.text(ROLE_NAME.helm, x + tw + 31, y + 14.5, 14, col, 'left', 700);
  }
  // The gunner's: who, which weapon, and (with a heavy fitted) the button that changes the sight and what it changes to.
  tagGun(c, v, F, s) {
    const K = this.K, T = (s && s.tech) || {}, seat = F.owner.weapons, id = v.item, name = (TECH[id] && TECH[id].short) || 'PLASMA', col = FACTION_COLOR[TECH[id] && TECH[id].faction] || ROLE_COLOR.weapons, q = v.tag;
    const other = T.heavy ? (id === T.heavy.id ? (T.gun && T.gun.id) || 'plasma' : T.heavy.id) : null, chips = other && F.opts.hints !== false ? (F.panes ? F.panes.gun.sight : F.chips && F.chips('sub')) : null, ch = chips && chips[0];
    const tw = K.seatTagWidth(seat), nw = K.measure(name, 15, 700), cw = ch ? K.chipWidth(ch) + 5 : 0, w = 5 + tw + 6 + 22 + 6 + nw + 12 + (other ? 12 + cw + 20 : 0), h = 30;
    const x = Math.max(this.hud.R.under.x + this.hud.R.under.w + 6, v.x + v.w / 2 - w / 2), y = v.y + 3, my = y + h / 2;
    q.x = x; q.y = y; q.w = w; q.h = h;
    this.plate(c, x, y, w, h, col);
    let X = x + 5; X += K.seatTag(seat, X, my, this.flash('weapons') ? FLASH_O : undefined) + 6;
    K.techIcon(id, X + 11, my, 22); X += 28; K.text(name, X, my + 0.5, 15, '#ffffff', 'left', 700); X += nw + 12;
    if (!other) return;
    c.fillStyle = 'rgba(255,255,255,0.2)'; c.fillRect(X - 6, y + 6, 1.5, h - 12); X += 2;
    if (ch) X += K.chip(ch, X, my, DARK) + 5;
    c.globalAlpha = 0.75; K.techIcon(other, X + 9, my, 18); c.globalAlpha = 1;
  }

  // ------------------------------------------------------------ the reticle

  sight(c, v, F, s) {
    if (v.dead || !s) return;
    this.blows(c, v);
    if (v.cockpit) this.nose(c, v, F, s); else if (v.stern) this.astern(c, v, F, s); else this.reticle(c, v, F, s);
  }

  // Where a blow came from: ahead is up, behind is down, as on every map of the ship.
  blows(c, v) {
    const Q = this.pics;
    for (const f of this.flashes) {
      if (f.t <= 0) continue;
      const pic = f.hull ? Q.red : Q.blue;
      if (!pic) continue;
      c.save(); c.globalAlpha = f.k * Math.min(1, f.t / 0.45) * (f.hull ? 1 : 0.8); c.translate(v.cx, v.cy); c.scale(v.hw / 100, v.hh / 100); c.rotate(turn(f.a, v.yaw)); c.drawImage(pic, -100, -100, 200, 200); c.restore();
    }
  }

  // The cockpit: the nose mark, and the ring that shows where the ship is really going.
  nose(c, v, F, s) {
    const K = this.K, x = v.X, y = v.Y, o = this.hud.overlays, hit = o.pathN > 0 && o.pathT < (hovering(F.hint, s) ? 1.6 : 5) ? o.pathHit : null, blink = Math.sin(this.t * 12) > -0.3;
    c.lineCap = 'round'; c.lineJoin = 'round'; c.globalAlpha = 0.9;
    c.beginPath(); c.moveTo(x - 26, y); c.lineTo(x - 11, y); c.lineTo(x - 5, y + 8); c.lineTo(x, y); c.lineTo(x + 5, y + 8); c.lineTo(x + 11, y); c.lineTo(x + 26, y); ink(c, PALE, 3); c.globalAlpha = 1;
    const sp = Math.hypot(s.vx || 0, s.vy || 0);
    if (sp > 25) {
      this.pr(v, s.x + (s.vx / sp) * 6000, s.y + (s.vy / sp) * 6000, 0);
      const f = v.free;
      if (P.ok && P.x > f.x + 16 && P.x < f.x + f.w - 16 && P.y > f.y + 16 && P.y < f.y + f.h - 16) {
        const X = P.x, Y = P.y, col = hit ? COL.warn : COL.helm, r = 9;
        c.beginPath(); c.moveTo(X + r, Y); c.arc(X, Y, r, 0, TAU); c.moveTo(X - r, Y); c.lineTo(X - r - 9, Y); c.moveTo(X + r, Y); c.lineTo(X + r + 9, Y); c.moveTo(X, Y - r); c.lineTo(X, Y - r - 7); ink(c, col, 2.2);
      }
    }
    if (hit) { // on a plate: the sun is brighter than any outline. The plate stays while the words blink
      const str = hit === 'sun' ? 'SUN AHEAD! TURN!' : 'CRASH AHEAD! TURN!', W = K.measure(str, 18, 700) + 24;
      c.fillStyle = PLATE; c.beginPath(); c.roundRect(x - W / 2, y + 47, W, 30, 8); c.fill();
      if (blink) K.outlined(str, x, y + 62, 18, COL.warn);
    }
  }

  // The gun's or the heavy's own mark, then the truth about what is under it.
  reticle(c, v, F, s) {
    const w = F.w, fp = w.fp, K = this.K, t = this.t;
    if (!fp) return;
    const id = v.item, T = s.tech || {}, heavy = v.pane.kind === 'heavy', fit = heavy ? T.heavy : T.gun, M = techMk(id, (fit && fit.mk) || 1) || TECH.plasma;
    const L = fp.jam ? null : fp.hit.ship, d = fp.hit.d, reach = reachOf(id, M, s), far = !!L && d > reach, safe = !!(F.hint && F.hint.holdFire), down = stationOf(s, heavy ? 'heavy' : 'guns')?.offline;
    const foe = L && L.team === 'E', col = fp.jam ? JAM : safe || down ? '#9aa3b8' : L ? (far ? COL.caution : foe ? HOT : COL.neutral) : PALE, q = this.close;
    let x = v.X, y = v.Y;
    if (fp.jam) { const n = Math.floor(t * 14); x += (hash(n * 3) - 0.5) * 12; y += (hash(n * 7) - 0.5) * 9; }
    c.lineCap = 'round'; c.lineJoin = 'round'; c.globalAlpha = L || fp.jam ? 1 : 0.85;
    const side = (MARK[id] || MARK.plasma)(this, c, v, x, y, q, col, M, F, s, L, d) || 26; // how far out its own mark reaches
    c.globalAlpha = 1;
    // reload of a heavy: a ring round the bead that fills
    if (heavy) {
      const hs = s.heavy, cd = hs && hs.cd > 0 ? clamp(hs.cd / (hs.cdMax || 1), 0, 1) : 0;
      if (cd > 0) { c.beginPath(); c.arc(x, y, 20, 0, TAU); c.lineWidth = 6; c.strokeStyle = 'rgba(5,8,22,0.55)'; c.stroke(); c.beginPath(); c.arc(x, y, 20, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - cd)); c.lineWidth = 3.5; c.strokeStyle = COL.ordnance; c.stroke(); K.outlined('LOADING', x, y + 38, 14, COL.ordnance); }
    }
    if (this.mark > 0) { // it landed
      const a = this.mark / 0.16, r = 13 + 7 * (1 - a);
      c.globalAlpha = a; c.beginPath(); for (let i = 0; i < 4; i++) { const sx = i & 1 ? 1 : -1, sy = i & 2 ? 1 : -1; c.moveTo(x + sx * r, y + sy * r); c.lineTo(x + sx * (r + 9), y + sy * (r + 9)); } ink(c, this.markCol, 3.4); c.globalAlpha = 1;
    }
    if (safe) { c.beginPath(); c.moveTo(x - 17, y - 17); c.lineTo(x + 17, y + 17); ink(c, COL.warn, 3.4); K.outlined('HOLD FIRE', x, y + side + 18, 16, COL.warn); }
    if (fp.jam) K.outlined('JAMMED', v.X, v.Y + side + 20, 18, JAM);
    else if (down) K.outlined(heavy ? 'HEAVY IS BROKEN' : 'GUN IS BROKEN', x, y + side + 18, 16, Math.sin(t * 8) > -0.4 ? COL.offline : '#ffc9c0');
    else if (heavy && M.usesOrdnance && w.c && !(w.c.ordnance > 0)) K.outlined('EMPTY', x, y + side + 18, 16, COL.offline);
    else if (far && !safe) K.outlined('TOO FAR', x, y + side + 18, 16, COL.caution);
    if (L) this.readout(c, v, F, s, L, fp.hit.part, x, y, Math.min(side, 40) + 14, far);
    if (this.brokeT > 0) { const a = 1.6 - this.brokeT, k = a < 0.12 ? 1.5 - 4 * a : 1; c.save(); c.translate(x, y - 84 - 14 * a); c.scale(k, k); c.globalAlpha = Math.min(1, this.brokeT * 2.5); K.outlined(this.broke, 0, 0, 24, OBJ); c.restore(); c.globalAlpha = 1; }
  }

  // What is under the crosshair, in words: the part, its health, and the shield that has to go first.
  readout(c, v, F, s, L, part, x, y, off, far) {
    const K = this.K, st = part ? stationOf(L, part) : null, name = PART_WORD[part] || PART_WORD.hull, t = this.t, dead = !!(st && st.offline), want = wanted(F.hint, L);
    const f = st ? clamp((st.integ ?? 100) / 100, 0, 1) : clamp(L.hp / Math.max(1, L.maxHp), 0, 1), nw = K.measure(name, 18, 700), W = 84, wide = Math.max(W, nw + 26);
    // beside the crosshair; a ship small enough to stand next to keeps its other parts in sight
    this.pr(v, L.x, L.y, L.z || 0);
    const half = (broad(L, v.yaw) * v.f) / Math.max(8, this.depth(v, L.x, L.y, L.z || 0)), sx = P.x, room = v.free.x + v.free.w - 8;
    let sgn = 1, X = x + off;
    if (half < 130) X = Math.max(X, sx + half + 14);
    if (X + wide > room) { sgn = -1; X = x - off - wide; if (half < 130) X = Math.min(X, sx - half - 14 - wide); }
    const col = dead ? '#b9c0d4' : far ? COL.caution : L.team === 'E' ? '#ffffff' : COL.neutral, icon = part || 'hull', c1 = L.barrier || arcOf(L, s.x, s.y) === 'fore', cap = (c1 ? L.capFore : L.capAft) || L.shCap || 0, sh = (c1 ? L.shFore : L.shAft) || 0, shield = !dead && (L.barrier || (cap > 0 && sh > 0.5));
    c.beginPath(); c.roundRect(X - 7, y - 21, wide + 14, dead || shield ? 43 : 37, 9); c.fillStyle = 'rgba(8,12,30,0.66)'; c.fill();
    K.icon(icon, X + 9, y - 9, 18, INK, LW4); K.icon(icon, X + 9, y - 9, 18, dead ? '#ff5a4a' : OBJ);
    K.outlined(name, X + 23, y - 9, 18, col, 'left');
    if (want !== null && part && PARTS_OF[part] === want && !dead) K.icon('tick', X + 23 + nw + 13, y - 10, 17, COL.good);
    if (dead) { c.beginPath(); c.moveTo(X + 22, y - 9); c.lineTo(X + 24 + nw, y - 9); c.lineWidth = 2.6; c.strokeStyle = '#ff5a4a'; c.stroke(); K.outlined('BROKEN', X, y + 11, 14, COL.offline, 'left'); return sgn; }
    let by = y + 4;
    if (shield) { this.meter(c, X, by, W, 7, L.barrier ? 1 : sh / cap, L.barrier ? '#ffe9a8' : COL.shield); by += 11; }
    this.meter(c, X, by, W, 8, f, st ? hullColor(f, t) : COL.enemy);
    return sgn;
  }
  meter(c, x, y, w, h, f, col) {
    c.beginPath(); c.roundRect(x - 1.5, y - 1.5, w + 3, h + 3, (h + 3) / 2); c.fillStyle = 'rgba(5,8,22,0.8)'; c.fill();
    f = clamp(f, 0, 1); if (f > 0.01) { c.beginPath(); c.roundRect(x, y, Math.max(h, w * f), h, h / 2); c.fillStyle = col; c.fill(); }
  }

  // The stern window: lines on the deck of space, as on a car's reversing camera, and the place where a keg will land.
  astern(c, v, F, s) {
    const K = this.K, w = F.w, T = s.tech || {}, M = techMk('kegs', (T.heavy && T.heavy.mk) || 1), t = this.t, ca = -Math.cos(s.a), sa = -Math.sin(s.a), hs = s.heavy;
    const cd = hs && hs.cd > 0 ? clamp(hs.cd / (hs.cdMax || 1), 0, 1) : 0, empty = !!w.c && !(w.c.ordnance > 0), down = stationOf(s, 'heavy')?.offline, ready = !cd && !empty && !down;
    let foe = 1e9;
    for (const o of w.ships) if (isThreat(o)) { const dx = o.x - s.x, dy = o.y - s.y, a = dx * ca + dy * sa; if (a > 0 && Math.abs(-dx * sa + dy * ca) < 0.6 * a + o.radius) foe = Math.min(foe, a - s.radius - o.radius); }
    c.save(); this.clip(c, v); c.lineCap = 'round';
    for (let i = 0; i < 3; i++) { // three bars: in the blast, close, coming
      const d = s.radius + STERN[i], half = M.trig * (0.7 + 0.12 * i), col = STERN_COL[i], lit = foe < STERN[i] + 30;
      this.pr(v, s.x + ca * d - sa * half, s.y + sa * d + ca * half, -16); const x0 = P.x, y0 = P.y, ok = P.ok;
      this.pr(v, s.x + ca * d + sa * half, s.y + sa * d - ca * half, -16);
      if (!ok || !P.ok) continue;
      c.globalAlpha = lit ? 1 : 0.65; c.beginPath(); c.moveTo(x0, y0); c.lineTo(P.x, P.y); c.moveTo(x0, y0 - 7); c.lineTo(x0, y0 + 7); c.moveTo(P.x, P.y - 7); c.lineTo(P.x, P.y + 7); ink(c, col, lit ? 5 : 3);
      if (i < 2) { this.pr(v, s.x + ca * (s.radius + STERN[i + 1]) - sa * half * 1.1, s.y + sa * (s.radius + STERN[i + 1]) + ca * half * 1.1, -16); const x1 = P.x, y1 = P.y; this.pr(v, s.x + ca * (s.radius + STERN[i + 1]) + sa * half * 1.1, s.y + sa * (s.radius + STERN[i + 1]) - ca * half * 1.1, -16); c.globalAlpha = 0.45; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.moveTo(2 * v.X - x0, y0); c.lineTo(2 * v.X - x1, y1); c.setLineDash(DASH); ink(c, col, 2); c.setLineDash(NODASH); }
    }
    c.globalAlpha = 1;
    let own = 0;
    for (const k of w.kegs) { // our kegs astern, and the ring that sets one off
      if (k.mine || !k.player) continue;
      own++;
      const d = this.depth(v, k.x, k.y, 0); if (d < 8) continue;
      this.pr(v, k.x, k.y, 0); const r = Math.max(9, (k.trig * v.f) / d);
      c.beginPath(); c.arc(P.x, P.y, Math.min(r, 160), 0, TAU); c.setLineDash(k.armed ? NODASH : DASH2); ink(c, k.armed ? COL.ordnance : COL.neutral, 2); c.setLineDash(NODASH);
    }
    c.restore();
    const x = v.X, y = v.cy + v.hh * 0.46 + 5 * Math.sin(t * 5) * (ready ? 1 : 0), col = !ready ? '#9aa3b8' : foe < 190 ? HOT : COL.ordnance;
    c.beginPath(); c.moveTo(x - 15, y - 8); c.lineTo(x, y + 6); c.lineTo(x + 15, y - 8); c.moveTo(x - 15, y + 5); c.lineTo(x, y + 19); c.lineTo(x + 15, y + 5); ink(c, col, 4.5);
    K.outlined(down ? 'RACK IS BROKEN' : empty ? 'NO KEGS LEFT' : cd ? 'LOADING' : foe < 190 ? 'DROP IT NOW!' : 'DROP A KEG', x, y - 28, 18, col);
    if (own) K.outlined(this.hud.num('kegsOut', own, '', own > 1 ? ' KEGS OUT THERE' : ' KEG OUT THERE'), x, y - 51, 14, COL.label);
  }
}

// Half of a hull's width as seen along yaw (its ellipsoid's shadow).
export function broad(s, yaw) { hullOf(s, H); const d = s.a - yaw, a = H.a * Math.sin(d), b = H.b * Math.cos(d); return Math.sqrt(a * a + b * b); }
// In the scan ring of a wild world and slow enough: falling a little is part of the job, so the crash alarm waits longer.
function hovering(h, s) {
  const m = h && h.body && h.speedMax > 0 && h.point ? h.markers[0] : null;
  return !!m && Math.hypot(m.x - s.x, m.y - s.y) < m.r && Math.hypot(s.vx - (h.point.vx || 0), s.vy - (h.point.vy || 0)) <= h.speedMax;
}
const LW4 = { lw: 5 }, STERN = [70, 160, 300], STERN_COL = ['#ff5a4a', '#ffd34d', '#7dff8a'];
const FAR_SIDE = { engine: 'ENGINES: OTHER SIDE!', weapons: 'GUNS: OTHER SIDE!', helm: 'COCKPIT: OTHER SIDE!', reactor: 'REACTOR: OTHER SIDE!' };
const itemOf = (s, kind) => { const T = (s && s.tech) || {}; return kind === 'stern' ? 'kegs' : kind === 'heavy' ? (T.heavy && T.heavy.id) || 'singularity' : (T.gun && T.gun.id) || 'plasma'; };
// The part this mission wants out of this ship ('engine', 'weapons', 'helm', 'reactor'), or null.
function wanted(h, L) {
  if (!h || typeof h.part !== 'string' || !Array.isArray(h.targets) || !h.targets.includes(L.id)) return null;
  return h.part === 'guns' || h.part === 'heavy' || h.part === 'weapon' ? 'weapons' : h.part;
}
function partGone(L, want) { for (const st of L.stations) if (PARTS_OF[st.id] === want && !st.offline) return false; return true; }
function reachOf(id, M, s) {
  if (id === 'bubble') return M.speed * M.life;
  if (id === 'singularity') return M.fuseMax;
  if (id === 'swarm') return Math.min(M.reach, lockRange(s));
  return M.range || M.len || 950;
}

// ================================================================ the nine marks
// MARK[id](hud, c, v, x, y, q, col, M, F, s, L, d) draws the weapon's own mark at the crosshair and returns how far out it
// reaches (u). q: 0 open .. 1 closed on a ship; M: the weapon's numbers; L: the ship under the crosshair or null, at d.

const bead = (c, x, y, r, col) => { c.beginPath(); c.arc(x, y, r + 1.4, 0, TAU); c.fillStyle = INK; c.fill(); c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = col; c.fill(); };
const arms = (c, x, y, g, l) => { c.beginPath(); c.moveTo(x - g - l, y); c.lineTo(x - g, y); c.moveTo(x + g, y); c.lineTo(x + g + l, y); c.moveTo(x, y - g - l); c.lineTo(x, y - g); c.moveTo(x, y + g); c.lineTo(x, y + g + l); };
const MARK = {
  plasma(o, c, v, x, y, q, col) {
    const g = lerp(17, 8, q), a = c.globalAlpha, hx = Math.sqrt(Math.max(0, v.hw ** 2 - (y - v.cy) ** 2)) - 22, hy = Math.sqrt(Math.max(0, v.hh ** 2 - (x - v.cx) ** 2)) - 22;
    c.globalAlpha = 0.3; c.beginPath(); c.moveTo(v.cx - hx, y); c.lineTo(x - g - 24, y); c.moveTo(x + g + 24, y); c.lineTo(v.cx + hx, y); c.moveTo(x, v.cy - hy); c.lineTo(x, y - g - 24); c.moveTo(x, y + g + 24); c.lineTo(x, v.cy + hy); c.lineWidth = 1.3; c.strokeStyle = '#ffe9b0'; c.stroke();
    c.globalAlpha = a; arms(c, x, y, g, 15); ink(c, col, 3); bead(c, x, y, 3.4, col);
    return g + 15;
  },
  disint(o, c, v, x, y, q, col, M, F, s) {
    const heat = clamp((s.gun && s.gun.heat) || 0, 0, 1), r = lerp(30, 23, q), full = heat > 0.97;
    c.beginPath(); for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; c.moveTo(x + Math.cos(a + 0.3) * r, y + Math.sin(a + 0.3) * r); c.arc(x, y, r, a + 0.3, a + Math.PI / 2 - 0.3); } ink(c, col, 2.4);
    c.beginPath(); c.arc(x, y, r + 8, Math.PI * 0.75, Math.PI * 2.25); c.lineWidth = 6.5; c.strokeStyle = 'rgba(5,8,22,0.55)'; c.stroke();
    if (heat > 0.01) { c.beginPath(); c.arc(x, y, r + 8, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * heat)); c.lineWidth = 4.5; c.strokeStyle = full ? (Math.sin(o.t * 16) > 0 ? '#ffffff' : '#ff5a4a') : heat > 0.6 ? '#ff8a3d' : COL.energy; c.stroke(); }
    arms(c, x, y, r - 7 - 3 * q, 10 + 3 * q); ink(c, col, 2.4);
    bead(c, x, y, 2.8, col);
    if (full) o.K.outlined('HOT!', x, y - r - 22, 16, '#ffb347');
    return r + 13;
  },
  bubble(o, c, v, x, y, q, col, M, F, s, L, d) { // as wide as the bubble will be when it gets there
    const r = clamp((M.r * v.f) / Math.max(60, L ? d : 330), 13, 130), t = o.t;
    c.globalAlpha *= 0.14; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = '#ffd0f0'; c.fill(); c.globalAlpha = 1;
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.lineWidth = 6; c.strokeStyle = INK; c.stroke();
    for (let i = 0; i < 6; i++) { const a = i * TAU / 6 + t * 0.7; c.beginPath(); c.arc(x, y, r + Math.sin(t * 5 + i) * 0.7, a, a + TAU / 6 + 0.04); c.lineWidth = 3.4; c.strokeStyle = L ? (i & 1 ? col : '#ffd0e0') : SOAP[i]; c.stroke(); }
    c.beginPath(); c.arc(x, y, r * 0.76, -2.6, -1.8); c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,0.85)'; c.stroke();
    bead(c, x, y, 3, col);
    return r + 4;
  },
  storm(o, c, v, x, y, q, col, M, F, s, L) { // the circle is the cone: anything that touches it can be zapped
    const cone = F.w.fp.jam ? M.jamCone : M.cone, r = Math.min(Math.tan(cone) * v.f, v.hh * 0.94), n = 64, f = Math.floor(o.t * 11);
    for (let k = 0; k < 3; k++) { // a glow, the arc, and a second arc that never quite follows the first
      c.beginPath(); for (let i = 0; i <= n; i++) { const m = i % n, a = (m / n) * TAU, j = k === 0 ? 0 : (hash(f * 97 + m * 13 + k * 500) - 0.5) * (k > 1 ? 15 : 7), rr = r + j; if (i) c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else c.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
      if (k === 0) { c.globalAlpha = 0.22; c.lineWidth = 11; c.strokeStyle = '#5ab4ff'; c.stroke(); } else if (k > 1) { c.globalAlpha = 0.6; c.lineWidth = 1.3; c.strokeStyle = '#ffffff'; c.stroke(); } else ink(c, '#a9ddff', 2.4);
      c.globalAlpha = 1;
    }
    for (let i = 0; i < 4; i++) { // forks reach in for the bead; on a ship they touch it
      const a = i * TAU / 4 + Math.floor(o.t * 3 + i) * 1.7, r1 = lerp(r * 0.76, 13, q); c.beginPath(); c.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      for (let j = 1; j <= 6; j++) { const rr = lerp(r, r1, j / 6), b = a + ((hash(f * 31 + i * 7 + j) - 0.5) * 17) / Math.max(14, rr); c.lineTo(x + Math.cos(b) * rr, y + Math.sin(b) * rr); } c.lineWidth = 5; c.strokeStyle = 'rgba(90,160,255,0.3)'; c.stroke(); c.lineWidth = 1.8; c.strokeStyle = '#e8f6ff'; c.stroke();
    }
    arms(c, x, y, lerp(9, 6, q), 7); ink(c, col, 2.4); bead(c, x, y, 3, col);
    return r;
  },
  scrap(o, c, v, x, y, q, col, M) { // the spread of the pellets, wide and not so tall
    const rx = Math.tan(M.cone) * v.f, ry = Math.tan(M.cone * 0.6) * v.f, k = lerp(1.06, 1, q);
    c.beginPath(); c.ellipse(x, y, rx * k, ry * k, 0, 0, TAU); c.setLineDash(q > 0.5 ? NODASH : DASH); ink(c, col, 3.4); c.setLineDash(NODASH);
    for (let i = 0; i < M.pellets; i++) { const u = (i + 0.5) / M.pellets * 2 - 1; bead(c, x + u * rx * 0.9, y + (i & 1 ? 1 : -1) * ry * 0.34 * (1 - Math.abs(u) * 0.4), 3.6, col); }
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; c.beginPath(); c.moveTo(x + Math.cos(a) * (rx * k - 9), y + Math.sin(a) * (ry * k - 9)); c.lineTo(x + Math.cos(a) * (rx * k + 9), y + Math.sin(a) * (ry * k + 9)); ink(c, col, 3.4); }
    return ry + 6;
  },
  singularity(o, c, v, x, y, q, col, M, F, s, L, d) { // a ladder of ranges, and how far the hole will open
    const g = lerp(24, 14, q), X = Math.min(v.hw - 60, 210), Y = v.hh - 46, fuse = L ? clamp(d, M.fuseMin, M.fuseMax) : M.fuseDefault;
    c.beginPath(); c.moveTo(x - X, y); c.lineTo(x - g, y); c.moveTo(x + g, y); c.lineTo(x + X, y); c.moveTo(x, y + g); c.lineTo(x, y + Y); c.moveTo(x, y - g); c.lineTo(x, y - g - 34); ink(c, col, 1.8);
    c.beginPath(); for (let i = 1; i <= 5; i++) { const p = g + (X - g) * i / 5, l = i % 5 ? 6 : 11; c.moveTo(x - p, y - l); c.lineTo(x - p, y + l); c.moveTo(x + p, y - l); c.lineTo(x + p, y + l); } for (let i = 1; i <= 6; i++) { const p = g + (Y - g) * i / 6, l = 15 - i * 1.6; c.moveTo(x - l, y + p); c.lineTo(x + l, y + p); } ink(c, col, 1.8);
    c.beginPath(); c.arc(x, y, g, 0, TAU); ink(c, col, 2.4); bead(c, x, y, 2.8, col);
    const lx = x - 48; o.K.outlined('RANGE', lx, y - 51, 14, COL.label, 'right'); o.K.outlined(L ? o.hud.num('range', Math.round(d / 10) * 10) : '?', lx, y - 31, 20, L ? '#ffffff' : COL.label, 'right');
    o.K.outlined('BOOM AT', lx, y + 32, 14, COL.label, 'right'); o.K.outlined(o.hud.num('fuse', Math.round(fuse / 10) * 10), lx, y + 53, 20, L ? '#ffffff' : COL.label, 'right');
    return g + 36;
  },
  swarm(o, c, v, x, y, q, col, M, F, s) { // one small box per rocket; each hops onto the ship it will chase
    const w = F.w, n = Math.min(BOXES, M.n), T = swarmPick(w, s, M), m = T.n, t = o.t, dt = F.dt;
    for (let i = 0; i < n; i++) {
      const b = o.boxes[i], tg = m ? T.list[i % m] : null, slot = m ? Math.floor(i / m) : i;
      let tx, ty, r = 8;
      if (tg) {
        const dd = Math.max(20, o.depth(v, tg.x, tg.y, tg.z || 0)); o.pr(v, tg.x, tg.y, tg.z || 0);
        const R = clamp((tg.radius * 0.62 * v.f) / dd, 15, 120), per = Math.ceil(n / m), a = slot * TAU / per + t * 1.2 + (i % m); tx = P.x + Math.cos(a) * R; ty = P.y + Math.sin(a) * R; r = 10;
        if (!P.ok) { tx = x; ty = y; }
        tx = clamp(tx, v.cx - v.hw + 16, v.cx + v.hw - 16); ty = clamp(ty, v.cy - v.hh + 16, v.cy + v.hh - 16);
      } else { const a = i * TAU / n - Math.PI / 2 + t * 0.35; tx = x + Math.cos(a) * 46; ty = y + Math.sin(a) * 46; }
      if (!b.set) { b.x = tx; b.y = ty; b.set = true; }
      const k = Math.min(1, (b.id === (tg ? tg.id : null) ? 22 : 9) * dt); b.x += (tx - b.x) * k; b.y += (ty - b.y) * k; if (Math.hypot(tx - b.x, ty - b.y) < 6) b.id = tg ? tg.id : null;
      c.save(); c.translate(b.x, b.y); if (tg) c.rotate(Math.PI / 4); c.beginPath(); c.roundRect(-r, -r, 2 * r, 2 * r, 3); ink(c, tg ? HOT : '#ffc4e4', 2.6); c.restore();
      if (tg) o.K.icon('heart', b.x, b.y, 10, '#ff9fd0');
    }
    arms(c, x, y, lerp(14, 8, q), 12); ink(c, col, 2.6); bead(c, x, y, 3, col);
    if (m) { const b = o.count; b.x = v.cx - 60; b.y = v.cy + v.hh - 38; v.blocks.push(b); o.K.outlined(m === 1 ? 'ALL ON ONE!' : HUGS[m], v.cx, v.cy + v.hh - 26, 16, '#ffc4e4'); }
    return m ? 40 : 58;
  },
  dragonfire(o, c, v, x, y, q, col, M, F, s, L, d) { // everything inside the ring of flames cooks, if it is close enough
    const r = Math.min(Math.tan(M.half) * v.f, v.hh * 0.9), n = 22, t = o.t, near = L && d <= M.len, da = TAU / n;
    for (let k = 0; k < 2; k++) { // a ring of tongues, licking round: orange outside, yellow at the root
      c.beginPath();
      for (let i = 0; i < n; i++) {
        const a = i * da + t * 0.25, h = (k ? 10 : 24) * (0.7 + 0.45 * Math.sin(t * 8 + i * 2.3)), a1 = a + da * 1.02, m = a + da * 0.85;
        c.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r); c.quadraticCurveTo(x + Math.cos(a + da * 0.1) * (r + h * 0.7), y + Math.sin(a + da * 0.1) * (r + h * 0.7), x + Math.cos(m) * (r + h), y + Math.sin(m) * (r + h));
        c.quadraticCurveTo(x + Math.cos(m) * (r + h * 0.3), y + Math.sin(m) * (r + h * 0.3), x + Math.cos(a1) * r, y + Math.sin(a1) * r); c.closePath();
      }
      c.globalAlpha = near ? 0.95 : 0.6; c.fillStyle = k ? '#ffd34d' : near ? '#ff6a24' : '#ff9a55'; c.fill();
    }
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.globalAlpha = near ? 1 : 0.7; ink(c, near ? '#fff0b8' : '#ffd9b0', 2); c.globalAlpha = 1;
    o.K.icon('burn', x, y - 1, lerp(26, 32, q), INK, LW4); o.K.icon('burn', x, y, lerp(22, 28, q), near ? '#ff8a3d' : L ? COL.caution : '#ffe0b8');
    if (near) o.K.outlined('TOASTY!', x, y + 34, 16, '#ffb347');
    return 32;
  },
};
const SOAP = ['#8ff0ff', '#fff3a0', '#ff9fe0', '#b4bcff', '#9fffd0', '#ffd0a0'], HUGS = [null, null, '2 TARGETS', '3 TARGETS', '4 TARGETS'];
// The ships a volley would pick right now, the way heavies.js picks them: the looked-at one first, then the nearest to it.
const PICK = { n: 0, list: [null, null, null, null], d: [0, 0, 0, 0] };
function swarmPick(w, s, M) {
  const L = w.fp.jam ? null : w.lock, reach = Math.min(M.reach, lockRange(s)), max = Math.min(4, M.maxTargets);
  PICK.n = 0;
  if (w.fp.jam) return PICK;
  const has = L && L.alive && Math.hypot(L.x - s.x, L.y - s.y) <= reach, ox = has ? L.x : s.x, oy = has ? L.y : s.y, cone = FP.swarmCone || 0.5;
  if (has) { PICK.list[0] = L; PICK.d[0] = -1; PICK.n = 1; }
  for (const o of w.ships) {
    if (o === L || !isThreat(o)) continue;
    const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy);
    if (d > reach || Math.abs(turn(s.rawAim, Math.atan2(dy, dx))) > cone + Math.atan(o.radius / Math.max(1, d))) continue;
    const k = Math.hypot(o.x - ox, o.y - oy);
    let j = PICK.n < max ? PICK.n++ : max;
    if (j === max) { if (k >= PICK.d[max - 1]) continue; j = max - 1; }
    while (j > 0 && PICK.d[j - 1] > k) { PICK.d[j] = PICK.d[j - 1]; PICK.list[j] = PICK.list[j - 1]; j--; }
    PICK.d[j] = k; PICK.list[j] = o;
  }
  return PICK;
}
