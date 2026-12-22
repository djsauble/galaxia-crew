// NPC portraits for transmissions (60 §9), drawn with canvas 2D. No three.js, no DOM access at import time.
//
// Exports: drawPortrait, MOODS, LEADER_NAMES, STORY_NAMES, leaderPlanet, setPortraitEmblem (each described below).
// drawPortrait(ctx, cx, cy, r, speaker, t, opts?)
//   v1's signature (opts is new and optional). Draws one framed portrait centred on (cx, cy) in ctx's current
//   units; r is the head radius and the frame is 2.3 r × 2.5 r (dialog 66, briefing 120, pledge 150).
//   speaker = { faction, name, v, mood } (40 4.1) plus the optional fields { talk, hostile, planet, ally }.
//   opts may override those four and adds: sel (selected option index: the eyes glance at the list when it
//   changes), key (anything that changes when the text advances; default: the speaker object itself, unless the
//   caller hands over a fresh object every frame, which then counts only name or faction changes) and slot
//   (acting-state id when several portraits share the screen; default 0). t = seconds on a steady clock.
//   Without a talk flag the mouth moves for the first 1.2 s after the text changes (60 10.3 fallback).
// Leaders are found by name (PLANET_INFO[*].leader.name, with the 40 4.1 names built in) and story characters
// by their exact name (STORY_NAMES); everyone else is the supporting cast by faction and v (v missing: hashed
// from the name) with small extras hashed from the name, so a named extra always looks the same.
// MOODS lists the moods; an unknown mood draws as neutral. leaderPlanet(name) -> planet id | null.
// The allied frame's corner emblem is hudkit's drawEmblem (the shapes the ships wear). setPortraitEmblem(fn) swaps in
// another fn(ctx, factionId, x, y, size); setPortraitEmblem(null) draws a small built-in badge instead.
// Per frame the caller only calls drawPortrait. Acting state (blink, mood pop, glance, nap, talk window) lives
// here per slot; backdrops are cached per faction and pixel size; each slot keeps two scratch canvases.
import { FACTIONS } from '../sim/data.js';
import { PLANET_INFO } from '../sim/campdata.js';
import { drawEmblem } from './hudkit.js';

const TAU = Math.PI * 2, PI = Math.PI, DEG = PI / 180;
const INK = '#1b1830', SHADE = 'rgba(40,20,80,0.22)', GOLD = '#ffd34d', MOUTH = '#6a1838', TONGUE = '#ff7f9e';
const sin = Math.sin, cos = Math.cos, min = Math.min, max = Math.max, abs = Math.abs;

export const MOODS = ['neutral', 'happy', 'angry', 'smug', 'worried', 'surprised', 'sad', 'proud'];
// Brows: bt = inner-end tilt in degrees (+ = inner end down), bh = lift. Lids: up / lo = fraction closed,
// lt = upper-lid tilt (+ = inner end lower). pup = pupil scale. m = rest mouth, mh = mouth height while talking.
const MOOD = {
  neutral: { bt: 0, bh: 0, up: 0.08, lo: 0, lt: 0, pup: 1, m: 'line', mh: 0.13 },
  happy: { bt: -6, bh: 0.05, up: 0, lo: 0.22, lt: 0, pup: 1, m: 'smile', mh: 0.2 },
  angry: { bt: 25, bh: -0.03, up: 0.28, lo: 0.05, lt: 0.4, pup: 0.85, m: 'teeth', mh: 0.17 },
  smug: { bt: 0, bh: 0, up: 0.42, lo: 0.05, lt: -0.1, pup: 1, m: 'smirk', mh: 0.11 },
  worried: { bt: -20, bh: 0.03, up: 0, lo: 0, lt: -0.15, pup: 0.66, m: 'wobble', mh: 0.11 },
  surprised: { bt: -4, bh: 0.13, up: 0, lo: 0, lt: 0, pup: 0.45, m: 'o', mh: 0.2 },
  sad: { bt: -30, bh: 0.02, up: 0.3, lo: 0, lt: -0.4, pup: 1, m: 'frown', mh: 0.11 },
  proud: { bt: -5, bh: 0.07, up: 0, lo: 0, lt: 0, pup: 1, m: 'grin', mh: 0.2, closed: true },
};

// ---------------------------------------------------------------- who is who
const LEADERS = Object.freeze({
  whiskeron: 'Dr. Vex', vulpina: 'Admiral Poise', hopperion: 'Princess Snugglepuff', bambu: 'General Boop',
  grizzelda: 'Brunna Ironbelly', quillhaven: 'Elowen Starleaf', scallywag: 'One-Sock Sally',
});
export const LEADER_NAMES = LEADERS;
// Story characters (60 9.4 STRETCH): name -> [faction, cast variant, look]
const STORY = {
  'Grukk the Polite': ['fantasy', 2, 'grukk'], 'Dolga Copperkettle': ['fantasy', 1, 'dolga'],
  'Nimble Nell': ['pirates', 2, 'nell'], 'Big Brain': ['men', 0, 'brain'], 'Grandma Marmalade': ['pirates', 0, 'gran'],
};
export const STORY_NAMES = Object.freeze(Object.keys(STORY));
const LEADER_FACTION = { whiskeron: 'men', vulpina: 'men', hopperion: 'plush', bambu: 'plush', grizzelda: 'fantasy', quillhaven: 'fantasy', scallywag: 'pirates' };
let byName = null, infoN = -1;
export function leaderPlanet(name) {
  if (!name) return null;
  let n = 0;
  for (const k in PLANET_INFO) n++;
  if (!byName || n !== infoN) {
    byName = new Map();
    for (const p in LEADERS) byName.set(LEADERS[p], p);
    for (const p in PLANET_INFO) { const l = PLANET_INFO[p] && PLANET_INFO[p].leader; if (l && l.name && LEADERS[p]) byName.set(l.name, p); }
    infoN = n;
  }
  return byName.get(name) || null;
}
function hash(s) { let h = 2166136261; s = String(s || ''); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
const fract = (x) => x - Math.floor(x);
const rnd = (i) => fract(sin(i * 127.1 + 311.7) * 43758.5453);

let emblemFn = drawEmblem;
export function setPortraitEmblem(fn) { emblemFn = typeof fn === 'function' ? fn : null; }

// ---------------------------------------------------------------- drawing helpers (X = the context in use, units of r)
let X = null;
const bp = () => X.beginPath();
const fill = (c) => { X.fillStyle = c; X.fill(); };
const line = (w = 0.045, c = INK) => { X.lineWidth = w; X.strokeStyle = c; X.stroke(); };
const fo = (c, w = 0.045) => { fill(c); line(w); };
const circ = (x, y, r) => { X.moveTo(x + r, y); X.arc(x, y, r, 0, TAU); };
const el = (x, y, rx, ry, rot = 0) => { X.moveTo(x + rx * cos(rot), y + rx * sin(rot)); X.ellipse(x, y, rx, ry, rot, 0, TAU); };
function poly(p) { X.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) X.lineTo(p[i], p[i + 1]); X.closePath(); }
// Cel shadow (60 9.2 step 4): fill the current path minus a lit disc pulled toward the upper-left light.
function cel(cx, cy, rr, dx = -0.18, dy = -0.22, k = 1.06) {
  X.save(); X.clip(); bp(); X.rect(cx - 4, cy - 4, 8, 8); X.arc(cx + dx * rr, cy + dy * rr, rr * k, 0, TAU, true); fill(SHADE); X.restore();
}
function heart(x, y, s) {
  X.moveTo(x, y + s * 0.42);
  X.bezierCurveTo(x - s * 1.05, y - s * 0.3, x - s * 0.5, y - s * 1.0, x, y - s * 0.45);
  X.bezierCurveTo(x + s * 0.5, y - s * 1.0, x + s * 1.05, y - s * 0.3, x, y + s * 0.42);
}
function star4(x, y, s, w = 0.2) {
  X.moveTo(x, y - s);
  X.quadraticCurveTo(x + s * w, y - s * w, x + s, y); X.quadraticCurveTo(x + s * w, y + s * w, x, y + s);
  X.quadraticCurveTo(x - s * w, y + s * w, x - s, y); X.quadraticCurveTo(x - s * w, y - s * w, x, y - s);
}
function star5(x, y, s) {
  for (let i = 0; i < 10; i++) { const a = -PI / 2 + i * PI / 5, rr = i % 2 ? s * 0.45 : s; X[i ? 'lineTo' : 'moveTo'](x + cos(a) * rr, y + sin(a) * rr); }
  X.closePath();
}
function glint(x, y, s, a = 1) { if (s <= 0.005) return; X.globalAlpha = a; bp(); star4(x, y, s, 0.16); fill('#fffbe0'); X.globalAlpha = 1; }
// Rounded shoulders filling the bottom of the frame.
function torso(col, w = 0.6, y = 0.74, shade = true) {
  bp(); X.moveTo(-w - 0.45, 1.45); X.lineTo(-w - 0.1, y + 0.24); X.quadraticCurveTo(-w, y, -w + 0.3, y); X.lineTo(w - 0.3, y);
  X.quadraticCurveTo(w, y, w + 0.1, y + 0.24); X.lineTo(w + 0.45, 1.45); X.closePath(); fo(col, 0.07);
  if (shade) { X.save(); X.clip(); bp(); X.rect(w * 0.4, y - 0.1, 2, 1); fill(SHADE); X.restore(); }
}

// ---------------------------------------------------------------- the face (eyes, lids, brows, cheeks, mouth)
const F = {};
function F0(x, ey, ex, es, iris, lid) {
  F.x = x; F.ey = ey; F.ex = ex; F.es = es; F.iris = iris; F.lid = lid; F.button = false; F.bcol = '#2a2233';
  F.szL = 1; F.szR = 1; F.half = 0; F.patch = false; F.bc = INK; F.bw = 0.065; F.bl = es * 2.1; F.by = 0.45; F.rest = 0;
  F.my = ey + 0.3; F.mw = 0.18; F.ms = null; F.cheek = 'rgba(255,110,140,0.32)'; F.ckx = 0.12; F.cky = ey + 0.2;
  F.noBrows = false; F.noMouth = false; F.goldTooth = false; F.lidLine = INK; F.lookMul = 1;
  return F;
}
function face(A) {
  if (F.cheek) for (let s = -1; s <= 1; s += 2) { bp(); el(F.x + s * (F.ex + F.ckx), F.cky, F.es * 0.8, F.es * 0.5); fill(F.cheek); }
  eye(-1, A); eye(1, A);
  if (!F.noBrows) { brow(-1, A); brow(1, A); }
  if (!F.noMouth) mouth(F.x, F.my, F.mw, A);
}
function eye(s, A) {
  if (F.patch && s > 0) return;
  const M = A.M, sz = s < 0 ? F.szL : F.szR, wide = A.mood === 'surprised' ? 1.16 : 1;
  const x = F.x + s * F.ex, y = F.ey;
  const rx = F.es * sz * wide * (F.button ? 0.8 : 1), ry = F.button ? rx : rx * 1.12;
  if (A.closed || A.sleep) { // happy arcs (proud) or sleepy lids
    bp(); if (A.sleep) X.arc(x, y - ry * 0.15, rx * 0.8, PI * 0.15, PI * 0.85); else X.arc(x, y + ry * 0.35, rx * 0.85, PI * 1.12, PI * 1.88);
    X.lineCap = 'round'; line(0.055, F.button ? F.bcol : INK); return;
  }
  const lx = A.lx * F.lookMul, ly = A.ly * F.lookMul;
  bp(); el(x, y, rx, ry);
  if (F.button) {
    fo(F.bcol, 0.035);
    bp(); circ(x, y, rx * 0.72); line(0.02, 'rgba(255,255,255,0.25)');
    bp(); for (let i = 0; i < 4; i++) { const a = PI / 4 + i * PI / 2; circ(x + cos(a) * rx * 0.3, y + sin(a) * rx * 0.3, rx * 0.09); }
    fill('rgba(255,255,255,0.3)');
    bp(); circ(x - rx * 0.4 + lx * 0.5, y - rx * 0.42 + ly * 0.5, rx * 0.2); fill('#fff');
  } else {
    fill('#fff');
    X.save(); bp(); el(x, y, rx, ry); X.clip();
    const ir = rx * 0.62 * M.pup, ix = x + lx, iy = y + ly + ry * 0.06;
    bp(); circ(ix, iy, ir); fill(F.iris);
    bp(); circ(ix, iy, ir * 0.52); fill('#100c1c');
    bp(); circ(ix - ir * 0.42, iy - ir * 0.42, max(0.018, ir * 0.3)); circ(ix + ir * 0.38, iy + ir * 0.36, max(0.01, ir * 0.13)); fill('#fff');
    X.restore();
  }
  // lids
  const up = A.blink ? 1 : max(M.up, F.half), lo = A.blink ? 0 : M.lo;
  if (up > 0.01 || lo > 0.01) {
    X.save(); bp(); el(x, y, rx * 1.02, ry * 1.02); X.clip();
    const xi = x - s * rx * 1.25, xo = x + s * rx * 1.25;   // inner and outer ends
    if (up > 0.01) {
      const ye = y - ry + 2 * ry * up, tl = A.blink ? 0 : M.lt * ry;
      bp(); X.moveTo(xo, y - ry * 1.4); X.lineTo(xi, y - ry * 1.4); X.lineTo(xi, ye + tl); X.quadraticCurveTo(x, ye + ry * 0.3 * (1 - up), xo, ye - tl); X.closePath(); fill(F.lid);
      bp(); X.moveTo(xi, ye + tl); X.quadraticCurveTo(x, ye + ry * 0.3 * (1 - up), xo, ye - tl); line(0.045, F.lidLine);
    }
    if (lo > 0.01) {
      const ye = y + ry - 2 * ry * lo;
      bp(); X.moveTo(xo, y + ry * 1.4); X.lineTo(xi, y + ry * 1.4); X.lineTo(xi, ye); X.quadraticCurveTo(x, ye - ry * 0.35, xo, ye); X.closePath(); fill(F.lid);
      bp(); X.moveTo(xi, ye); X.quadraticCurveTo(x, ye - ry * 0.35, xo, ye); line(0.035, F.lidLine);
    }
    X.restore();
  }
  bp(); el(x, y, rx, ry); line(F.button ? 0.035 : 0.045);
}
function brow(s, A) {
  const M = A.M, sz = s < 0 ? F.szL : F.szR;
  let th = (M.bt + F.rest) * DEG, lift = M.bh;
  if (A.mood === 'smug' || A.oneBrow) { if (s < 0) { th = (-14 + F.rest * 0.3) * DEG; lift = 0.11; } else { th = F.rest * DEG; lift = -0.01; } }
  if (A.browUp && s > 0) { lift += 0.09; th -= 8 * DEG; }
  const L = F.bl * 0.5, cx = F.x + s * F.ex, cy = F.ey - F.es * sz * 1.12 * (1 + F.by) - lift;
  const din = -s, ix = cx + din * L * cos(th), iy = cy + L * sin(th), ox = cx - din * L * cos(th), oy = cy - L * sin(th);
  bp(); X.moveTo(ox, oy); X.quadraticCurveTo(cx, cy - 0.035, ix, iy); X.lineCap = 'round'; line(F.bw, F.bc);
}
function mouth(x, y, w, A) {
  const rest = A.M.m, plushy = F.ms && (rest === 'line' || rest === 'smile' || rest === 'grin');
  const st = plushy ? F.ms : rest;
  X.lineCap = 'round'; X.lineJoin = 'round';
  if (A.talk > 0) {
    const h = A.M.mh * A.talk;
    if (st === 'teeth') {
      bp(); X.rect(x - w, y - 0.02, 2 * w, 0.16 + h * 0.6); fill(MOUTH);
      bp(); X.rect(x - w, y - 0.02, 2 * w, 0.07); X.rect(x - w, y + 0.07 + h * 0.6, 2 * w, 0.07); fill('#fff');
      bp(); X.rect(x - w, y - 0.02, 2 * w, 0.16 + h * 0.6); line(0.045);
    } else if (st === 'smile' || st === 'grin' || st === 'stitch' || st === 'w') {
      const ww = w * (st === 'grin' ? 1.0 : 0.8);
      bp(); X.moveTo(x - ww, y - 0.01); X.quadraticCurveTo(x, y + 0.04 + h * 1.9, x + ww, y - 0.01); X.closePath(); fill(MOUTH);
      X.save(); X.clip(); bp(); el(x, y + h * 0.95, ww * 0.5, h * 0.4 + 0.02); fill(TONGUE); X.restore();
      bp(); X.moveTo(x - ww, y - 0.01); X.quadraticCurveTo(x, y + 0.04 + h * 1.9, x + ww, y - 0.01); X.closePath(); line(0.045);
    } else {
      bp(); el(x + (st === 'smirk' ? w * 0.15 : 0), y + h * 0.35, w * (st === 'o' ? 0.36 : 0.5), max(0.02, h * 0.55)); fill(MOUTH);
      X.save(); X.clip(); bp(); el(x, y + h * 0.75, w * 0.36, h * 0.3 + 0.01); fill(TONGUE); X.restore();
      bp(); el(x + (st === 'smirk' ? w * 0.15 : 0), y + h * 0.35, w * (st === 'o' ? 0.36 : 0.5), max(0.02, h * 0.55)); line(0.045);
    }
    if (F.goldTooth && st !== 'o') { bp(); X.rect(x + w * 0.12, y - 0.015, w * 0.24, 0.06 + h * 0.15); fo(GOLD, 0.025); }
    return;
  }
  switch (st) {
    case 'smile': case 'grin': {
      const ww = st === 'grin' ? w * 1.2 : w, d = st === 'grin' ? ww * 1.05 : ww * 0.95;
      bp(); X.moveTo(x - ww, y - 0.03); X.quadraticCurveTo(x, y + d, x + ww, y - 0.03); X.closePath(); fill(MOUTH);
      X.save(); X.clip();
      bp(); el(x, y + d * 0.48, ww * 0.5, d * 0.2); fill(TONGUE);
      if (st === 'grin') { bp(); X.rect(x - ww, y - 0.05, 2 * ww, d * 0.2); fill('#fff'); }
      X.restore();
      bp(); X.moveTo(x - ww, y - 0.03); X.quadraticCurveTo(x, y + d, x + ww, y - 0.03); X.closePath(); line(0.045);
      if (F.goldTooth) { bp(); X.rect(x + ww * 0.18, y - 0.02, ww * 0.24, 0.07); fo(GOLD, 0.025); }
      break;
    }
    case 'teeth': {
      bp(); X.rect(x - w, y - 0.02, 2 * w, 0.15); fill('#fff');
      if (F.goldTooth) { bp(); X.rect(x + w * 0.2, y - 0.02, w * 0.4, 0.15); fill(GOLD); }
      bp(); X.moveTo(x - w, y + 0.055); X.lineTo(x + w, y + 0.055);
      for (let i = -2; i <= 2; i++) { X.moveTo(x + i * w * 0.4, y - 0.02); X.lineTo(x + i * w * 0.4, y + 0.13); }
      line(0.03); bp(); X.rect(x - w, y - 0.02, 2 * w, 0.15); line(0.05);
      break;
    }
    case 'smirk':
      bp(); X.moveTo(x - w * 0.6, y + 0.02); X.quadraticCurveTo(x + w * 0.1, y + 0.07, x + w * 0.62, y - 0.07); line(0.05);
      bp(); X.arc(x + w * 0.66, y - 0.03, 0.04, -PI * 0.6, PI * 0.3); line(0.035);
      if (F.goldTooth) { bp(); X.rect(x + w * 0.22, y + 0.03, w * 0.2, 0.055); fo(GOLD, 0.022); }
      break;
    case 'wobble':
      bp(); X.moveTo(x - w * 0.6, y + 0.02);
      for (let i = 1; i <= 6; i++) X.lineTo(x - w * 0.6 + i * w * 0.2, y + 0.02 + (i % 2 ? -0.025 : 0.02));
      line(0.045); break;
    case 'o':
      bp(); el(x, y + 0.03, w * 0.3, w * 0.4); fo(MOUTH, 0.045); break;
    case 'frown':
      bp(); X.moveTo(x - w * 0.55, y + 0.07); X.quadraticCurveTo(x, y - 0.06, x + w * 0.55, y + 0.07); line(0.05); break;
    case 'w':
      bp(); X.arc(x - w * 0.42, y, w * 0.42, 0.1, PI - 0.1); X.moveTo(x + w * 0.84 - 0.01, y); X.arc(x + w * 0.42, y, w * 0.42, 0.1, PI - 0.1); line(0.045);
      if (A.mood === 'happy' || A.mood === 'proud') { bp(); X.moveTo(x - w * 0.5, y + w * 0.38); X.quadraticCurveTo(x, y + w * 1.2, x + w * 0.5, y + w * 0.38); X.closePath(); fo(MOUTH, 0.04); }
      break;
    case 'stitch': {
      const d = A.mood === 'neutral' ? 0.45 : 0.75;
      bp(); X.moveTo(x - w, y - 0.03); X.quadraticCurveTo(x, y + w * d * 1.6, x + w, y - 0.03); line(0.045);
      bp(); for (let i = 1; i < 5; i++) {
        const u = i / 5, px = x - w + 2 * w * u, py = (1 - u) * (1 - u) * (y - 0.03) + 2 * u * (1 - u) * (y + w * d * 1.6) + u * u * (y - 0.03);
        X.moveTo(px - 0.022, py - 0.022); X.lineTo(px + 0.022, py + 0.022); X.moveTo(px + 0.022, py - 0.022); X.lineTo(px - 0.022, py + 0.022);
      }
      line(0.022); break;
    }
    default:
      bp(); X.moveTo(x - w * 0.55, y); X.quadraticCurveTo(x, y + 0.03, x + w * 0.55, y); line(0.05);
  }
}
// v1's eyepatch over the right eye, with its strap.
function patch(cx = 0, cy = 0, hr = 0.66) {
  bp(); X.moveTo(cx - hr * 0.92, cy - hr * 0.55); X.lineTo(cx + hr * 0.95, cy + hr * 0.05); line(0.05);
  bp(); el(F.x + F.ex, F.ey, F.es * 1.15, F.es * 1.05); fo('#1c1a22', 0.045);
  bp(); X.arc(F.x + F.ex - F.es * 0.3, F.ey - F.es * 0.3, F.es * 0.45, PI * 1.1, PI * 1.45); line(0.03, 'rgba(255,255,255,0.35)');
}
function scar(x, y) {
  bp(); X.moveTo(x - 0.1, y - 0.14); X.lineTo(x + 0.08, y + 0.12); X.lineCap = 'round'; line(0.05, '#d9687a');
  bp(); for (let i = -1; i <= 1; i++) { const px = x - 0.01 + i * 0.06, py = y + i * 0.087; X.moveTo(px - 0.05, py + 0.03); X.lineTo(px + 0.05, py - 0.03); }
  line(0.025, '#8a2a3a');
}
// A dented tin pot for hostile extras without a helmet (60 9.4).
function tinPot(x, y, w) {
  bp(); X.moveTo(x - w, y + 0.12); X.lineTo(x - w * 0.86, y - 0.2); X.quadraticCurveTo(x - w * 0.3, y - 0.36, x - w * 0.05, y - 0.26);
  X.lineTo(x + w * 0.12, y - 0.16); X.lineTo(x + w * 0.3, y - 0.3); X.quadraticCurveTo(x + w * 0.8, y - 0.3, x + w * 0.86, y - 0.2); X.lineTo(x + w, y + 0.12); X.closePath();
  fo('#9aa2b4', 0.06); cel(x, y - 0.1, w);
  bp(); X.moveTo(x - w * 1.08, y + 0.12); X.lineTo(x + w * 1.08, y + 0.12); X.lineCap = 'round'; line(0.09, '#6a7286');
  bp(); X.moveTo(x - w * 0.05, y - 0.26); X.lineTo(x + 0.05, y - 0.05); X.moveTo(x + w * 0.5, y - 0.28); X.lineTo(x + w * 0.42, y - 0.12); line(0.025);
}

// ---------------------------------------------------------------- supporting cast (60 9.4)
function castMen(A) {
  const v = A.v, fc = FACTIONS.men, skin = ['#f2c9a0', '#c98f62', '#8a5a3c'][v], hc = '#e6edf7';
  const fox = A.planet === 'vulpina', hair = ['#4a2e1c', '#c9853a', '#1e1a26'][A.hash % 3], brain = A.look === 'brain';
  torso(fc.color);
  bp(); X.moveTo(-0.3, 0.74); X.lineTo(0, 0.98); X.lineTo(0.3, 0.74); X.closePath(); fo('#f4f7fc', 0.045);
  bp(); for (let i = 0; i <= A.hash % 3; i++) circ(-0.5 + i * 0.13, 1.0, 0.04); fo(GOLD, 0.025);
  A.glint = [-0.5, 1.0];
  if (brain) { castBrain(A, skin, hair); return; }
  // regulation ears: cat at Whiskeron and elsewhere, fox at Vulpina
  for (let s = -1; s <= 1; s += 2) {
    if (fox) { bp(); poly([s * 0.52, -0.42, s * 0.64, -1.2, s * 0.16, -0.66]); fo(fc.color, 0.07); bp(); poly([s * 0.6, -0.98, s * 0.64, -1.2, s * 0.5, -1.02]); fill('#fff'); }
    else { bp(); poly([s * 0.58, -0.5, s * 0.5, -1.05, s * 0.2, -0.72]); fo(hc, 0.07); bp(); poly([s * 0.5, -0.6, s * 0.48, -0.9, s * 0.3, -0.72]); fill(fc.color); }
  }
  bp(); circ(0, -0.05, 0.72); fo(hc, 0.07); cel(0, -0.05, 0.72);
  bp(); X.arc(0, -0.05, 0.72, PI * 1.12, PI * 1.88); line(0.12, fc.color);
  if (A.mark === 2) { bp(); X.moveTo(0.3, -0.73); X.quadraticCurveTo(0.42, -0.56, 0.56, -0.62); line(0.05); bp(); X.moveTo(0.4, -0.64); X.lineTo(0.5, -0.48); X.lineTo(0.46, -0.4); line(0.025); }
  bp(); circ(0, 0.05, 0.56); fo('#9fb0c8', 0.045);
  bp(); circ(0, 0.07, 0.51); fill(skin); cel(0, 0.07, 0.51);
  bp(); X.moveTo(-0.46, -0.08); X.quadraticCurveTo(-0.3, -0.48, 0.05, -0.44); X.quadraticCurveTo(0.42, -0.42, 0.47, -0.06); X.quadraticCurveTo(0.3, -0.22, 0.12, -0.2);
  X.quadraticCurveTo(0, -0.12, -0.12, -0.22); X.quadraticCurveTo(-0.3, -0.2, -0.46, -0.08); fill(hair);
  F0(0, 0.05, 0.2, 0.115, '#3b2a1a', skin); F.my = 0.33; F.mw = 0.16; F.bc = hair; F.patch = A.mark === 1; F.cky = 0.24;
  face(A);
  bp(); X.moveTo(-0.03, 0.16); X.quadraticCurveTo(0.01, 0.22, 0.05, 0.17); line(0.035);
  if (A.mark === 0) scar(0.3, 0.2);
  if (A.mark === 1) patch(0, 0.05, 0.56);
  bp(); X.arc(0, 0.07, 0.45, PI * 1.12, PI * 1.42); X.lineCap = 'round'; line(0.045, 'rgba(255,255,255,0.6)');
  bp(); X.moveTo(0.56, 0.12); X.quadraticCurveTo(0.52, 0.44, 0.24, 0.42); line(0.04, '#2a3a5a'); bp(); circ(0.22, 0.42, 0.045); fo('#2a3a5a', 0.02);
}
function castBrain(A, skin, hair) {
  // Big Brain: a tiny officer inside an enormous glass dome with three sticky notes on it
  bp(); X.moveTo(-0.62, 0.78); X.lineTo(0.62, 0.78); X.lineTo(0.66, 0.6); X.lineTo(-0.66, 0.6); X.closePath(); fo('#9fb0c8', 0.06);
  bp(); X.arc(0, -0.05, 0.98, PI * 0.88, PI * 2.12); X.closePath(); fill('rgba(180,225,255,0.22)');
  bp(); circ(0, 0.2, 0.42); fo(skin, 0.05); cel(0, 0.2, 0.42);
  bp(); X.moveTo(-0.4, 0.12); X.quadraticCurveTo(-0.24, -0.24, 0.1, -0.22); X.quadraticCurveTo(0.42, -0.16, 0.4, 0.12); X.quadraticCurveTo(0.2, -0.02, 0.04, 0.0); X.quadraticCurveTo(-0.2, -0.04, -0.4, 0.12); fo(hair, 0.035);
  F0(0, 0.19, 0.15, 0.085, '#3b2a1a', skin); F.my = 0.4; F.mw = 0.1; F.bw = 0.05; F.bc = hair; F.cheek = 'rgba(255,110,140,0.3)'; F.cky = 0.33; F.ckx = 0.06;
  face(A);
  bp(); X.arc(0, -0.05, 0.98, PI * 0.88, PI * 2.12); line(0.07);
  bp(); X.arc(0, -0.05, 0.84, PI * 1.15, PI * 1.45); X.lineCap = 'round'; line(0.07, 'rgba(255,255,255,0.7)');
  const notes = [[-0.55, -0.45, -0.3, '#fff27a'], [0.45, -0.6, 0.25, '#ff9fd0'], [0.62, -0.05, 0.1, '#9fffc0']];
  for (const [x, y, a, c] of notes) {
    X.save(); X.translate(x, y); X.rotate(a); bp(); X.rect(-0.13, -0.12, 0.26, 0.24); fo(c, 0.035);
    bp(); X.moveTo(-0.08, -0.03); X.lineTo(0.08, -0.04); X.moveTo(-0.08, 0.04); X.lineTo(0.05, 0.04); line(0.02, 'rgba(27,24,48,0.6)'); X.restore();
  }
}
function castPlush(A) {
  const v = A.v, pl = A.planet;
  let kind = v === 1 ? 'bear' : 'bunny', col = ['#ffc4e6', '#c9a27a', '#bfe3ff'][v];
  if (v === 1 && pl === 'hopperion') { kind = 'bunny'; col = '#f6e3c4'; }
  if (v === 1 && pl === 'bambu') { kind = 'panda'; col = '#f7f4ee'; }
  const dark = '#2a2630', inner = '#ff9db5', pan = kind === 'panda';
  bp(); el(0, 1.14, 0.62, 0.46); fo(pan ? dark : col, 0.07); cel(0, 1.14, 0.62);
  bp(); el(0, 1.2, 0.34, 0.26); fill(pan ? col : 'rgba(255,255,255,0.45)');
  if (kind === 'bunny') for (let s = -1; s <= 1; s += 2) { bp(); el(s * 0.3, -0.98, 0.16, 0.48, s * 0.15); fo(col, 0.07); bp(); el(s * 0.3, -0.98, 0.07, 0.34, s * 0.15); fill(inner); }
  else for (let s = -1; s <= 1; s += 2) { bp(); circ(s * 0.52, -0.58, 0.24); fo(pan ? dark : col, 0.07); bp(); circ(s * 0.52, -0.58, 0.12); fill(pan ? '#4a4452' : inner); }
  bp(); circ(0, 0, 0.68); fo(col, 0.07); cel(0, 0, 0.68);
  if (pan) for (let s = -1; s <= 1; s += 2) { bp(); el(s * 0.27, -0.06, 0.17, 0.23, -s * 0.55); fill(dark); }
  X.setLineDash([0.06, 0.06]); bp(); X.moveTo(0, -0.66); X.lineTo(0, -0.32); line(0.035, 'rgba(27,24,48,0.7)'); X.setLineDash([]);
  bp(); el(0, 0.22, 0.3, 0.22); fill('#fffaf4');
  bp(); X.moveTo(-0.07, 0.1); X.quadraticCurveTo(0, 0.08, 0.07, 0.1); X.quadraticCurveTo(0.04, 0.17, 0, 0.18); X.quadraticCurveTo(-0.04, 0.17, -0.07, 0.1); fo(pan ? dark : '#ff6f9c', 0.03);
  F0(0, -0.08, 0.27, 0.16, '#000', pan ? dark : col); F.button = true; F.ms = 'w'; F.my = 0.27; F.mw = 0.15;
  F.bc = pan ? dark : 'rgba(60,30,70,0.6)'; F.cheek = 'rgba(255,110,160,0.5)'; F.ckx = 0.17; F.cky = 0.16;
  if (pan) { F.bcol = '#5a5478'; F.lidLine = '#8a84a8'; }
  F.patch = A.mark === 1;
  face(A);
  if (A.mark === 0) scar(0.34, 0.18);
  if (A.mark === 1) patch(0, 0, 0.68);
  const acc = A.hash % 3;
  if (acc === 0) bow(0.36, -0.55, 0.16, ['#ff7ac8', '#7fd4ff', '#ffd34d'][(A.hash >> 3) % 3]);
  else if (acc === 1) { bp(); X.rect(-0.46, -0.44, 0.2, 0.18); fo(['#9ff3ff', '#fff3a0', '#c9b8ff'][(A.hash >> 3) % 3], 0.03); bp(); X.moveTo(-0.44, -0.42); X.lineTo(-0.28, -0.28); X.moveTo(-0.28, -0.42); X.lineTo(-0.44, -0.28); line(0.02); }
  if (A.mark === 2) tinPot(0, -0.62, 0.42);
  A.glint = [0.36, -0.55];
}
function bow(x, y, s, c) {
  for (let k = -1; k <= 1; k += 2) { bp(); X.moveTo(x, y); X.quadraticCurveTo(x + k * s * 1.4, y - s * 1.1, x + k * s * 1.5, y + s * 0.1); X.quadraticCurveTo(x + k * s * 1.2, y + s * 0.9, x, y); fo(c, 0.035); }
  bp(); circ(x, y, s * 0.35); fo(c, 0.035);
}
function castFantasy(A) {
  const v = A.v, look = A.look, skin = ['#f3d6b3', '#e9b48f', '#7fbf6a'][v], fc = FACTIONS.fantasy;
  const hair = ['#f6e27a', '#c9682e', '#2a2630'][v];
  torso('#2c5a34');
  bp(); X.moveTo(-0.32, 0.74); X.quadraticCurveTo(0, 0.9, 0.32, 0.74); line(0.06, '#e8b84a');
  if (v === 2) { const c = look === 'grukk' ? '#d23a3a' : ['#d23a3a', '#7a3ad2', '#3a7ad2'][A.hash % 3]; bow(0, 0.8, look === 'grukk' ? 0.13 : 0.1, c); A.glint = [0, 0.8]; }
  else A.glint = [0, 0.84];
  if (v === 0) { bp(); el(0, 0.12, 0.7, 0.78); fill(hair); }   // long hair behind
  if (v === 0) for (let s = -1; s <= 1; s += 2) { bp(); poly([s * 0.58, -0.1, s * 1.05, -0.48, s * 0.55, 0.16]); fo(skin, 0.07); bp(); X.moveTo(s * 0.62, -0.05); X.lineTo(s * 0.92, -0.38); line(0.03); }
  if (v === 2) for (let s = -1; s <= 1; s += 2) { bp(); poly([s * 0.6, -0.16, s * 0.92, -0.32, s * 0.58, 0.1]); fo(skin, 0.07); }
  bp(); circ(0, 0, 0.64); fo(skin, 0.07); cel(0, 0, 0.64);
  if (v === 0) {
    bp(); X.moveTo(-0.64, 0.05); X.quadraticCurveTo(-0.6, -0.66, 0, -0.66); X.quadraticCurveTo(0.6, -0.66, 0.64, 0.05);
    X.quadraticCurveTo(0.42, -0.4, 0.1, -0.38); X.quadraticCurveTo(-0.1, -0.3, -0.26, -0.4); X.quadraticCurveTo(-0.5, -0.36, -0.64, 0.05); fo(hair, 0.045);
    bp(); X.arc(0, -0.1, 0.6, PI * 1.18, PI * 1.82); line(0.05, '#e8b84a'); bp(); circ(0, -0.68, 0.075); fo('#6fe36a', 0.03);
  }
  if (v === 2) { bp(); X.moveTo(-0.14, -0.6); X.quadraticCurveTo(0, -0.95, 0.14, -0.6); fo(hair, 0.045); bp(); circ(0, -0.88, 0.08); fo(hair, 0.03); }
  if (v === 1 && look !== 'dolga') {
    bp(); poly([-0.7, -0.25, -0.6, -0.8, 0, -0.98, 0.6, -0.8, 0.7, -0.25]); fo('#aab3c5', 0.07); cel(0, -0.5, 0.7);
    bp(); X.rect(-0.06, -0.3, 0.12, 0.32); fo('#aab3c5', 0.04);
    if (A.mark === 2) { bp(); X.moveTo(-0.3, -0.88); X.quadraticCurveTo(-0.18, -0.72, -0.05, -0.92); line(0.05); }
  }
  if (look === 'dolga') kettle(A);
  F0(0, -0.1, 0.24, 0.14, v === 2 ? '#c8202a' : '#2b7a4b', skin); F.my = v === 1 ? 0.4 : 0.28; F.mw = 0.2; F.bc = v === 1 ? '#c9682e' : v === 2 ? '#2a3a22' : '#b89a40';
  if (v === 1) { F.bw = 0.085; F.noMouth = true; F.cheek = 'rgba(255,90,90,0.35)'; }
  if (v === 2) { F.bw = 0.09; F.rest = 8; }
  F.patch = A.mark === 1 && look !== 'grukk';
  face(A);
  if (v === 1) {
    const sw = sin(A.t * 1.3) * 0.03;
    bp(); X.moveTo(-0.62, 0.1); X.quadraticCurveTo(-0.66, 0.7, -0.3 + sw, 1.05); X.lineTo(sw, 1.18); X.lineTo(0.3 + sw, 1.05);
    X.quadraticCurveTo(0.66, 0.7, 0.62, 0.1); X.quadraticCurveTo(0.3, 0.42, 0, 0.3); X.quadraticCurveTo(-0.3, 0.42, -0.62, 0.1); fo('#c9682e', 0.06);
    bp(); circ(0, 0.18, 0.1); fo('#e8907a', 0.04);
    mouth(0, 0.42, 0.16, A);
  } else { bp(); X.moveTo(-0.04, 0.08); X.quadraticCurveTo(0.02, 0.16, 0.06, 0.1); line(0.035); }
  if (v === 2) { bp(); poly([-0.22, 0.36, -0.16, 0.1, -0.08, 0.36]); poly([0.22, 0.36, 0.16, 0.1, 0.08, 0.36]); fo('#fffbe8', 0.035); }
  if (A.mark === 0) scar(0.32, 0.12);
  if (F.patch) patch(0, -0.05, 0.64);
  if (A.mark === 2 && v !== 1) tinPot(0, -0.6, 0.42);
  if (look === 'grukk') {   // monocle, and a tiny teacup with one finger out
    const mx = F.x + F.ex, my = F.ey;
    bp(); circ(mx, my, F.es * 1.35); fill('rgba(200,240,255,0.25)'); bp(); circ(mx, my, F.es * 1.35); line(0.045, '#e8b84a');
    bp(); X.moveTo(mx + F.es * 1.2, my + F.es * 0.7); X.quadraticCurveTo(0.6, 0.5, 0.5, 0.9); line(0.02, '#e8b84a');
    X.save(); X.translate(0.62, 0.72 + sin(A.t * 1.1) * 0.015);
    bp(); circ(-0.1, 0.12, 0.09); fo(skin, 0.04); bp(); X.moveTo(-0.02, 0.06); X.lineTo(0.1, -0.02); X.lineCap = 'round'; line(0.06, skin); line(0.012);
    bp(); X.moveTo(-0.16, -0.02); X.lineTo(0.06, -0.02); X.quadraticCurveTo(0.04, 0.14, -0.05, 0.14); X.quadraticCurveTo(-0.14, 0.14, -0.16, -0.02); fo('#fff6f0', 0.035);
    bp(); X.arc(0.07, 0.04, 0.04, -PI / 2, PI / 2); line(0.025); bp(); X.moveTo(-0.13, 0.04); X.lineTo(0.03, 0.04); line(0.025, '#ff9fd0');
    X.restore(); A.glint = [mx - F.es * 0.6, my - F.es * 0.8];
  }
}
function kettle(A) {
  // Dolga Copperkettle: a dented copper kettle worn as a helmet, spout to one side
  const cu = '#d07a3a', cuD = '#a85a28';
  bp(); X.arc(0, -0.8, 0.46, PI * 1.08, PI * 1.92); X.lineCap = 'round'; line(0.13, INK); line(0.07, '#6a3a1a');   // handle
  bp(); X.moveTo(-0.62, -0.42); X.quadraticCurveTo(-0.86, -0.5, -1.0, -0.86); X.lineTo(-0.9, -0.92); X.quadraticCurveTo(-0.8, -0.66, -0.56, -0.62); X.closePath(); fo(cu, 0.05);   // spout
  bp(); X.moveTo(-0.74, -0.2); X.quadraticCurveTo(-0.8, -0.8, 0, -0.82); X.quadraticCurveTo(0.8, -0.8, 0.74, -0.2); X.closePath(); fo(cu, 0.07); cel(0, -0.5, 0.75);
  bp(); el(0, -0.82, 0.3, 0.09); fo(cuD, 0.04); bp(); circ(0, -0.93, 0.07); fo('#2a2233', 0.035);   // lid and knob
  bp(); X.moveTo(-0.76, -0.22); X.lineTo(0.76, -0.22); X.lineCap = 'round'; line(0.1, cuD);
  bp(); X.moveTo(0.3, -0.72); X.quadraticCurveTo(0.42, -0.56, 0.58, -0.62); X.lineTo(0.52, -0.5); line(0.035);   // the dent
  bp(); X.arc(-0.22, -0.5, 0.24, PI * 1.15, PI * 1.45); X.lineCap = 'round'; line(0.05, 'rgba(255,240,200,0.6)');
  A.spout = [-0.97, -0.92];
}
function castPirates(A) {
  const v = A.v, look = A.look, col = ['#ff8f6b', '#c9a0ff', '#8fd18a'][v];
  legs(A, false);
  const hat = look === 'gran' ? 3 : look === 'nell' ? 2 : A.hash % 3;
  if (hat === 0) crown();
  bp(); circ(0, 0, 0.66); fo(col, 0.07); cel(0, 0, 0.66);
  if (hat === 1) tricorn(); else if (hat === 2) bandana(look === 'nell' ? '#3a7ad2' : '#e8453a'); else if (hat === 3) granBun(A);
  F0(0, -0.08, 0.26, 0.2, look === 'gran' ? '#7a5a2a' : '#3a6cff', col); F.rest = look === 'gran' ? 0 : 10; F.my = 0.27; F.mw = 0.28; F.cheek = null;
  F.patch = v === 1 || A.mark === 1;
  if (look === 'nell') { F.noMouth = true; A.lx = sin(A.t * 2.1) > 0 ? 0.06 : -0.06; }   // eyes that dart left and right
  face(A);
  if (look === 'nell') { A.lx = 0; scarf(); }
  if (F.patch) patch(0, 0, 0.66);
  if (A.mark === 0) scar(-0.34, 0.16);
  if (A.mark === 2 && hat !== 1) tinPot(0, -0.62, 0.44);
  if (look === 'gran') granExtras(A);
  if (look === 'nell') hook();
  A.glint = A.glint || [0, -0.9];
}
function legs(A, sock) {
  X.lineCap = 'round'; X.lineJoin = 'round';
  for (let s = -1; s <= 1; s += 2) {
    const stamp = sock && s > 0 && A.mood === 'angry' ? -max(0, sin(A.t * 11)) * 0.12 : 0;
    bp(); X.moveTo(s * 0.25, 0.55); X.lineTo(s * 0.3, 1.0 + stamp); X.lineTo(s * 0.45, 1.0 + stamp); line(0.08);
    if (sock && s > 0) {
      X.save(); X.translate(0, stamp);
      bp(); X.moveTo(0.2, 0.76); X.lineTo(0.38, 0.76); X.lineTo(0.38, 0.93); X.lineTo(0.52, 0.93); X.quadraticCurveTo(0.6, 1.0, 0.52, 1.07); X.lineTo(0.22, 1.07); X.closePath();
      fill('#fff8f0'); X.save(); X.clip(); bp(); for (let i = 0; i < 4; i++) X.rect(0.1, 0.78 + i * 0.08, 0.6, 0.04); fill('#e8453a'); X.restore();
      bp(); X.moveTo(0.2, 0.76); X.lineTo(0.38, 0.76); X.lineTo(0.38, 0.93); X.lineTo(0.52, 0.93); X.quadraticCurveTo(0.6, 1.0, 0.52, 1.07); X.lineTo(0.22, 1.07); X.closePath(); line(0.045);
      X.restore();
    }
  }
}
function crown() {
  bp(); poly([-0.5, -0.55, -0.42, -1.0, -0.22, -0.7, 0, -1.08, 0.22, -0.7, 0.42, -1.0, 0.5, -0.55]); fo(GOLD, 0.06); cel(0, -0.8, 0.5);
  bp(); circ(0, -0.66, 0.06); fill('#ff4d6a'); bp(); circ(-0.3, -0.64, 0.045); circ(0.3, -0.64, 0.045); fill('#7fd4ff');
}
function tricorn() {
  bp(); X.moveTo(-0.85, -0.42); X.quadraticCurveTo(-0.6, -1.05, 0, -1.02); X.quadraticCurveTo(0.6, -1.05, 0.85, -0.42); X.quadraticCurveTo(0, -0.62, -0.85, -0.42); fo('#2a2233', 0.06);
  bp(); X.moveTo(-0.8, -0.45); X.quadraticCurveTo(0, -0.64, 0.8, -0.45); line(0.04, GOLD);
  bp(); circ(0, -0.76, 0.09); fo(GOLD, 0.03);
}
function bandana(c) {
  bp(); X.moveTo(-0.64, -0.18); X.quadraticCurveTo(-0.62, -0.72, 0, -0.74); X.quadraticCurveTo(0.62, -0.72, 0.64, -0.18); X.quadraticCurveTo(0, -0.4, -0.64, -0.18); fo(c, 0.06);
  bp(); for (const [x, y] of [[-0.3, -0.5], [0.05, -0.6], [0.35, -0.45], [-0.05, -0.42]]) circ(x, y, 0.035); fill('#fff');
  bp(); el(0.7, -0.24, 0.12, 0.07, 0.6); el(0.78, -0.08, 0.13, 0.06, 1.2); fo(c, 0.04);
}
function granBun(A) {
  bp(); circ(0, -0.72, 0.26); fo('#d8d4e2', 0.06); bp(); X.arc(0, -0.72, 0.16, PI * 0.2, PI * 1.6); line(0.025, '#9a96a8');
  bp(); X.moveTo(-0.38, -1.0); X.lineTo(0.3, -0.52); X.moveTo(0.4, -1.02); X.lineTo(-0.2, -0.5); X.lineCap = 'round'; line(0.04, '#ff9fd0');
  bp(); circ(-0.38, -1.0, 0.045); circ(0.4, -1.02, 0.045); fill('#ff4d8a');
  bp(); X.moveTo(-0.62, -0.1); X.quadraticCurveTo(-0.55, -0.55, 0, -0.56); X.quadraticCurveTo(0.55, -0.55, 0.62, -0.1); X.quadraticCurveTo(0.3, -0.42, 0, -0.38); X.quadraticCurveTo(-0.3, -0.42, -0.62, -0.1); fo('#d8d4e2', 0.045);
}
function granExtras(A) {
  for (let s = -1; s <= 1; s += 2) { bp(); circ(F.x + s * F.ex, F.ey, F.es * 1.15); line(0.035, '#b08a3a'); }
  bp(); X.moveTo(F.ex * 0.4 - 0.12, F.ey - 0.02); X.quadraticCurveTo(0, F.ey - 0.07, -F.ex * 0.4 + 0.12, F.ey - 0.02); line(0.03, '#b08a3a');
  bp(); X.moveTo(-F.ex - F.es * 1.1, F.ey + 0.05); X.quadraticCurveTo(-0.6, 0.6, -0.3, 0.75); line(0.018, '#b08a3a');
  X.save(); X.translate(-0.62, 0.68 + sin(A.t * 1.4) * 0.015);
  bp(); X.roundRect(-0.16, -0.12, 0.32, 0.36, 0.06); fo('rgba(255,170,60,0.92)', 0.045);
  bp(); X.rect(-0.12, 0.0, 0.24, 0.12); fo('#fff6dc', 0.025); bp(); X.moveTo(-0.07, 0.06); X.lineTo(0.07, 0.06); line(0.02, '#e86a2a');
  bp(); X.moveTo(-0.19, -0.12); X.lineTo(0.19, -0.12); X.lineTo(0.15, -0.2); X.lineTo(-0.15, -0.2); X.closePath(); fo('#e8453a', 0.035);
  bp(); for (let i = -1; i <= 1; i++) circ(i * 0.09, -0.16, 0.02); fill('#fff');
  X.restore(); A.glint = [-0.66, 0.62];
}
function scarf() {
  bp(); X.moveTo(-0.62, 0.05); X.quadraticCurveTo(0, 0.12, 0.62, 0.05); X.lineTo(0.6, 0.5); X.quadraticCurveTo(0, 0.7, -0.6, 0.5); X.closePath();
  fill('#fff4e8'); X.save(); X.clip(); bp(); for (let i = 0; i < 6; i++) X.rect(-0.7, 0.06 + i * 0.12, 1.4, 0.06); fill('#3a7ad2'); X.restore();
  bp(); X.moveTo(-0.62, 0.05); X.quadraticCurveTo(0, 0.12, 0.62, 0.05); X.lineTo(0.6, 0.5); X.quadraticCurveTo(0, 0.7, -0.6, 0.5); X.closePath(); line(0.05);
  bp(); X.moveTo(0.5, 0.45); X.quadraticCurveTo(0.75, 0.75, 0.7, 1.1); X.lineTo(0.88, 1.05); X.quadraticCurveTo(0.85, 0.7, 0.62, 0.42); fo('#3a7ad2', 0.045);
}
function hook() {
  bp(); X.moveTo(-0.95, 1.2); X.quadraticCurveTo(-0.7, 0.5, -0.62, -0.1); line(0.05, '#c9a26a'); line(0.015);
  X.save(); X.translate(-0.62, -0.18); X.rotate(-0.2);
  bp(); X.moveTo(0, 0.1); X.lineTo(0, -0.2); line(0.06, '#8a90a0');
  for (let s = -1; s <= 1; s += 2) { bp(); X.moveTo(0, -0.12); X.quadraticCurveTo(s * 0.2, -0.12, s * 0.17, -0.3); line(0.05, '#8a90a0'); }
  bp(); X.moveTo(0, 0.1); X.lineTo(0, -0.2); X.moveTo(0, -0.12); X.quadraticCurveTo(0.2, -0.12, 0.17, -0.3); X.moveTo(0, -0.12); X.quadraticCurveTo(-0.2, -0.12, -0.17, -0.3); line(0.015);
  X.restore();
  for (let i = 0; i < 3; i++) { bp(); el(-0.82, 0.75 + i * 0.05, 0.2, 0.08, -0.2); line(0.04, '#c9a26a'); }
}

// ---------------------------------------------------------------- the seven leaders (60 9.3)
function vex(A) {
  const skin = '#f2c9a0', coat = '#f4f6fb', hair = '#ece6f8', blue = FACTIONS.men.color, set = '#2a3a5a';
  torso(coat);
  bp(); poly([-0.24, 0.76, 0, 1.24, 0.24, 0.76]); fo(blue, 0.045);
  bp(); poly([-0.05, 0.8, 0.05, 0.8, 0.07, 1.1, 0, 1.2, -0.07, 1.1]); fo('#ff4df0', 0.03);
  bp(); X.moveTo(-0.24, 0.76); X.lineTo(-0.14, 1.04); X.lineTo(-0.36, 0.98); X.moveTo(0.24, 0.76); X.lineTo(0.14, 1.04); X.lineTo(0.36, 0.98); line(0.045);
  bp(); X.rect(0.3, 0.98, 0.24, 0.22); line(0.035);
  bp(); X.moveTo(0.36, 0.98); X.lineTo(0.36, 0.86); line(0.05, '#e8453a'); bp(); X.moveTo(0.46, 0.98); X.lineTo(0.47, 0.88); line(0.05, '#3a6cff');
  bp(); X.rect(-0.13, 0.48, 0.26, 0.3); fo(skin, 0.045);
  // the wild tuft
  bp(); poly([-0.62, -0.08, -0.82, -0.42, -0.62, -0.5, -0.74, -0.86, -0.42, -0.74, -0.36, -1.1, -0.12, -0.84, 0.06, -1.24, 0.2, -0.86, 0.44, -1.06, 0.46, -0.74, 0.76, -0.82, 0.62, -0.5, 0.84, -0.4, 0.62, -0.08]);
  fo(hair, 0.07); cel(0, -0.5, 0.8);
  bp(); circ(0, 0, 0.6); fo(skin, 0.07); cel(0, 0, 0.6);
  // headset with two regulation cat-ear fins
  bp(); X.arc(0, -0.02, 0.69, PI * 1.04, PI * 1.96); X.lineCap = 'round'; line(0.08, set);
  for (let s = -1; s <= 1; s += 2) {
    bp(); poly([s * 0.3, -0.64, s * 0.5, -1.04, s * 0.54, -0.56]); fo(blue, 0.05); bp(); poly([s * 0.38, -0.66, s * 0.48, -0.9, s * 0.49, -0.64]); fill('#dff1ff');
    bp(); X.roundRect(s * 0.64 - 0.09, -0.15, 0.18, 0.32, 0.07); fo(set, 0.05);
    bp(); circ(s * 0.64, 0.01, 0.035); fill(sin(A.t * 3 + s) > 0 ? '#7dff8a' : '#2a6a3a');
  }
  const down = A.mood === 'surprised';
  bp(); X.moveTo(-0.6, down ? -0.02 : -0.34); X.quadraticCurveTo(0, down ? -0.14 : -0.52, 0.6, down ? -0.02 : -0.34); line(0.08, '#6a4a2a');
  if (!down) goggles(-0.42, 0.14, 0);
  F0(0, 0.0, 0.21, 0.12, '#3d8a5a', skin); F.my = 0.31; F.mw = 0.16; F.bc = '#9a90b0'; F.bw = 0.07; F.cky = 0.18;
  face(A);
  bp(); X.moveTo(-0.03, 0.12); X.quadraticCurveTo(0.02, 0.2, 0.05, 0.14); line(0.035);
  if (down) goggles(0.0, 0.17, 0.45);
  bp(); X.moveTo(-0.62, 0.12); X.quadraticCurveTo(-0.6, 0.42, -0.24, 0.4); line(0.04, set); bp(); circ(-0.22, 0.4, 0.045); fo(set, 0.02);
  // the bubbling test tube in the corner
  X.save(); X.translate(0.86, 0.74); X.rotate(0.28);
  bp(); X.roundRect(-0.075, -0.32, 0.15, 0.54, 0.075); fill('rgba(220,240,255,0.35)');
  X.save(); X.clip(); bp(); X.rect(-0.1, -0.08, 0.2, 0.32); fill('#7dff8a');
  bp(); for (let i = 0; i < 3; i++) { const q = fract(A.t * 0.7 + i / 3); circ(-0.03 + i * 0.03, 0.16 - q * 0.26, 0.02 + q * 0.012); } fill('#e8ffe8'); X.restore();
  bp(); X.roundRect(-0.075, -0.32, 0.15, 0.54, 0.075); line(0.04);
  bp(); X.rect(-0.1, -0.36, 0.2, 0.06); fo('#c9d4e6', 0.03);
  bp(); for (let i = 0; i < 2; i++) { const q = fract(A.t * 0.9 + i * 0.5); circ(sin(q * 9 + i) * 0.05, -0.4 - q * 0.3, 0.025 * (1 - q) + 0.008); } fill('rgba(170,255,180,0.8)');
  X.restore();
  A.glint = down ? [-0.15, -0.08] : [-0.22, -0.5];
}
function goggles(y, rr, tint) {
  for (let s = -1; s <= 1; s += 2) {
    bp(); circ(s * 0.2, y, rr); fo('#c99a3e', 0.05);
    bp(); circ(s * 0.2, y, rr * 0.66); fill(tint ? `rgba(127,212,255,${tint})` : '#7fd4ff');
    bp(); X.arc(s * 0.2, y, rr * 0.5, PI * 1.1, PI * 1.45); X.lineCap = 'round'; line(0.03, '#fff');
  }
  bp(); X.moveTo(-0.2 + rr, y); X.lineTo(0.2 - rr, y); line(0.05, '#c99a3e');
}
function poise(A) {
  const skin = '#8a5a3c', blue = FACTIONS.men.color, navy = FACTIONS.men.dark, stache = '#e4e0ea', glove = '#f8f8fc';
  torso(blue);
  bp(); X.roundRect(-0.25, 0.52, 0.5, 0.32, 0.06); fo(navy, 0.05); bp(); X.moveTo(-0.25, 0.8); X.lineTo(0.25, 0.8); line(0.035, GOLD);
  for (let s = -1; s <= 1; s += 2) { bp(); el(s * 0.68, 0.84, 0.22, 0.08, s * 0.22); fo(GOLD, 0.04); bp(); for (let i = 0; i < 4; i++) { X.moveTo(s * (0.54 + i * 0.08), 0.9); X.lineTo(s * (0.54 + i * 0.08), 1.0); } line(0.025, '#c99a3e'); }
  bp(); X.moveTo(0.56, 0.88); X.quadraticCurveTo(0.5, 1.2, 0.2, 1.02); X.moveTo(0.58, 0.9); X.quadraticCurveTo(0.6, 1.32, 0.16, 1.16); X.lineCap = 'round'; line(0.04, GOLD);
  bp(); circ(0, 1.0, 0.035); circ(0, 1.14, 0.035); fo(GOLD, 0.02);
  // the clock medal
  bp(); X.rect(-0.46, 0.86, 0.14, 0.12); fo('#ffffff', 0.025); bp(); X.rect(-0.42, 0.86, 0.06, 0.12); fill('#e8453a');
  bp(); circ(-0.39, 1.06, 0.1); fo(GOLD, 0.035); bp(); circ(-0.39, 1.06, 0.065); fill('#fffbe8');
  bp(); X.moveTo(-0.39, 1.06); X.lineTo(-0.39, 1.015); X.moveTo(-0.39, 1.06); X.lineTo(-0.355, 1.07); line(0.018);
  A.glint = [-0.42, 1.02];
  for (let s = -1; s <= 1; s += 2) { bp(); el(s * 0.57, 0.06, 0.08, 0.12); fo(skin, 0.045); }
  bp(); circ(0, 0.02, 0.58); fo(skin, 0.07); cel(0, 0.02, 0.58);
  // the peaked cap, with two regulation fox-ear flaps poking through
  for (let s = -1; s <= 1; s += 2) { bp(); poly([s * 0.26, -0.84, s * 0.56, -1.26, s * 0.62, -0.78]); fo(navy, 0.05); bp(); poly([s * 0.5, -1.1, s * 0.56, -1.26, s * 0.6, -1.06]); fill('#fff'); }
  bp(); X.moveTo(-0.6, -0.42); X.lineTo(-0.72, -1.0); X.quadraticCurveTo(0, -1.2, 0.72, -1.0); X.lineTo(0.6, -0.42); X.closePath(); fo('#f4f6fb', 0.07); cel(0, -0.8, 0.7);
  bp(); X.moveTo(-0.62, -0.46); X.lineTo(-0.65, -0.62); X.quadraticCurveTo(0, -0.72, 0.65, -0.62); X.lineTo(0.62, -0.46); X.quadraticCurveTo(0, -0.56, -0.62, -0.46); fo(navy, 0.045);
  bp(); circ(0, -0.72, 0.12); fo(GOLD, 0.04); bp(); circ(0, -0.72, 0.08); fill('#fffbe8');
  bp(); X.moveTo(0, -0.72); X.lineTo(0, -0.78); X.moveTo(0, -0.72); X.lineTo(0.04, -0.7); line(0.018);
  bp(); X.moveTo(-0.66, -0.44); X.quadraticCurveTo(0, -0.32, 0.66, -0.44); X.quadraticCurveTo(0.3, -0.18, 0, -0.18); X.quadraticCurveTo(-0.3, -0.18, -0.66, -0.44); fo('#1c1a22', 0.05);
  bp(); X.moveTo(-0.45, -0.34); X.quadraticCurveTo(-0.1, -0.27, 0.15, -0.28); X.lineCap = 'round'; line(0.03, 'rgba(255,255,255,0.4)');
  F0(0, 0.02, 0.2, 0.11, '#3a2a1a', skin); F.rest = 10; F.bc = stache; F.bw = 0.085; F.my = 0.38; F.mw = 0.14; F.cheek = null; F.by = 0.35;
  face(A);
  bp(); X.moveTo(-0.07, 0.1); X.quadraticCurveTo(0, 0.24, 0.08, 0.13); line(0.04);
  for (let s = -1; s <= 1; s += 2) {   // the moustache, waxed into points
    bp(); X.moveTo(0, 0.25); X.bezierCurveTo(s * 0.12, 0.17, s * 0.3, 0.2, s * 0.38, 0.27); X.bezierCurveTo(s * 0.46, 0.31, s * 0.54, 0.24, s * 0.52, 0.12);
    X.bezierCurveTo(s * 0.5, 0.3, s * 0.3, 0.35, 0, 0.31); X.closePath(); fo(stache, 0.04);
  }
  if (A.watch) {   // the pocket watch: glanced at, or tapped when angry
    const tap = A.mood === 'angry' ? max(0, sin(A.t * 14)) * 0.05 : 0;
    X.save(); X.translate(-0.62, 0.82);
    bp(); X.moveTo(0.3, 0.2); X.quadraticCurveTo(0.2, 0.45, 0.5, 0.3); line(0.02, GOLD);
    bp(); circ(0, 0, 0.16); fo(GOLD, 0.045); bp(); circ(0, 0, 0.115); fill('#fffbe8');
    bp(); X.moveTo(0, 0); X.lineTo(0, -0.08); X.moveTo(0, 0); X.lineTo(0.06, 0.02); line(0.02);
    bp(); circ(-0.05, 0.18, 0.12); fo(glove, 0.045);
    bp(); X.moveTo(0.18, -0.2 - tap); X.lineTo(0.1, -0.08 - tap); X.lineCap = 'round'; line(0.07, glove); line(0.015);
    X.restore();
  }
  if (A.mood === 'proud') {   // the salute
    X.save(); X.translate(0.58, -0.44); X.rotate(-0.45);
    bp(); X.moveTo(0.1, 0.05); X.lineTo(0.9, 0.9); X.lineTo(1.2, 0.6); X.lineTo(0.25, -0.08); X.closePath(); fo(blue, 0.06);
    bp(); X.roundRect(-0.2, -0.1, 0.42, 0.18, 0.06); fo(glove, 0.045);
    bp(); X.moveTo(-0.1, -0.1); X.lineTo(-0.1, 0.08); X.moveTo(0.02, -0.1); X.lineTo(0.02, 0.08); line(0.015);
    X.restore();
  }
}
function snugglepuff(A) {
  const col = '#ffc4e6', inner = '#ff9db5';
  bp(); el(0, 1.14, 0.6, 0.46); fo(col, 0.07); cel(0, 1.14, 0.6);
  // the flopped ear perks up when happy and droops further when sad
  bp(); el(-0.3, -0.98, 0.16, 0.48, -0.15); fo(col, 0.07); bp(); el(-0.3, -0.98, 0.07, 0.34, -0.15); fill(inner);
  const d = A.mood === 'happy' || A.mood === 'proud' ? 0.05 + sin(A.t * 7) * 0.05 : A.mood === 'sad' ? 1.15 : 0.62;
  bp(); el(0.3, -0.82, 0.15, 0.26, 0.15); fo(col, 0.07);
  X.save(); X.translate(0.36, -1.0); X.rotate(0.15 + d * 1.9);
  bp(); el(0, -0.22, 0.15, 0.27); fo(col, 0.07); bp(); el(0, -0.22, 0.065, 0.18); fill(inner);
  X.restore();
  bp(); el(0.3, -0.82, 0.065, 0.16, 0.15); fill(inner);
  bp(); circ(0, 0, 0.68); fo(col, 0.07); cel(0, 0, 0.68);
  // the tiara
  bp(); X.moveTo(-0.34, -0.6); X.lineTo(-0.32, -0.84); X.lineTo(-0.16, -0.7); X.lineTo(0, -0.96); X.lineTo(0.16, -0.7); X.lineTo(0.32, -0.84); X.lineTo(0.34, -0.6); X.quadraticCurveTo(0, -0.68, -0.34, -0.6); fo(GOLD, 0.045);
  bp(); circ(0, -0.74, 0.06); fill('#ff4d8a'); bp(); circ(-0.26, -0.7, 0.04); circ(0.26, -0.7, 0.04); fill('#7fd4ff');
  A.glint = [0, -0.96];
  X.setLineDash([0.06, 0.06]); bp(); X.moveTo(0, -0.6); X.lineTo(0, -0.3); line(0.035, 'rgba(27,24,48,0.6)'); X.setLineDash([]);
  bp(); el(0, 0.22, 0.32, 0.22); fill('#fffaf4');
  bp(); X.moveTo(-0.07, 0.1); X.quadraticCurveTo(0, 0.08, 0.07, 0.1); X.quadraticCurveTo(0.04, 0.17, 0, 0.18); X.quadraticCurveTo(-0.04, 0.17, -0.07, 0.1); fo('#ff6f9c', 0.03);
  F0(0, -0.08, 0.27, 0.16, '#000', col); F.button = true; F.szL = 1.14; F.szR = 0.86; F.ms = 'stitch'; F.my = 0.27; F.mw = 0.19;
  F.bc = 'rgba(120,40,90,0.75)'; F.cheek = 'rgba(255,100,150,0.5)'; F.ckx = 0.17; F.cky = 0.16;
  face(A);
  // the patchwork bow
  const c = ['#ff7ac8', '#9ff3ff', '#fff3a0'];
  for (let s = -1; s <= 1; s += 2) {
    bp(); X.moveTo(0, 0.74); X.quadraticCurveTo(s * 0.3, 0.5, s * 0.42, 0.68); X.quadraticCurveTo(s * 0.34, 0.96, 0, 0.74); fill(c[0]);
    X.save(); X.clip(); bp(); X.rect(s > 0 ? 0.1 : -0.3, 0.56, 0.2, 0.14); fill(c[1]); bp(); X.rect(s > 0 ? 0.2 : -0.4, 0.72, 0.2, 0.16); fill(c[2]); X.restore();
    bp(); X.moveTo(0, 0.74); X.quadraticCurveTo(s * 0.3, 0.5, s * 0.42, 0.68); X.quadraticCurveTo(s * 0.34, 0.96, 0, 0.74); line(0.045);
  }
  bp(); circ(0, 0.74, 0.08); fo('#ffd34d', 0.04);
}
function boop(A) {
  const fur = '#f7f4ee', dark = '#2a2630';
  bp(); el(0, 1.16, 0.66, 0.48); fo(dark, 0.07);
  bp(); el(0, 1.26, 0.38, 0.34); fill(fur);
  for (const [x, c] of [[-0.34, '#e8453a'], [-0.14, '#3a7ad2']]) { bp(); X.rect(x - 0.05, 0.84, 0.1, 0.1); fo(c, 0.02); bp(); circ(x, 1.0, 0.065); fo(GOLD, 0.03); }
  A.glint = [-0.34, 1.0];
  const nod = A.sleep ? 0.08 + sin(A.t * 1.2) * 0.02 : 0;
  X.save(); X.translate(0, nod);
  for (let s = -1; s <= 1; s += 2) { bp(); circ(s * 0.5, -0.56, 0.22); fo(dark, 0.07); }
  bp(); circ(0, 0, 0.68); fo(fur, 0.07); cel(0, 0, 0.68);
  for (let s = -1; s <= 1; s += 2) { bp(); el(s * 0.27, -0.05, 0.17, 0.23, -s * 0.55); fill(dark); }
  // the tiny general's cap, worn askew
  X.save(); X.translate(0.2, -0.62); X.rotate(0.32);
  bp(); X.moveTo(-0.3, 0.06); X.lineTo(-0.34, -0.2); X.quadraticCurveTo(0, -0.34, 0.34, -0.2); X.lineTo(0.3, 0.06); X.closePath(); fo('#6b7f3a', 0.05); cel(0, -0.1, 0.34);
  bp(); X.rect(-0.31, -0.04, 0.62, 0.09); fo('#c8453a', 0.03); bp(); star5(0, -0.16, 0.07); fo(GOLD, 0.02);
  bp(); X.moveTo(-0.34, 0.06); X.quadraticCurveTo(0.05, 0.18, 0.42, 0.04); X.lineTo(0.3, 0.03); X.quadraticCurveTo(0, 0.08, -0.34, 0.06); fo(dark, 0.04);
  X.restore();
  bp(); el(0, 0.22, 0.3, 0.22); fill('#fffaf4');
  bp(); X.moveTo(-0.08, 0.1); X.quadraticCurveTo(0, 0.08, 0.08, 0.1); X.quadraticCurveTo(0.04, 0.18, 0, 0.19); X.quadraticCurveTo(-0.04, 0.18, -0.08, 0.1); fo(dark, 0.03);
  F0(0, -0.05, 0.27, 0.15, '#000', dark); F.button = true; F.bcol = '#5a5478'; F.lidLine = '#a8a2c8'; F.half = 0.5; F.ms = 'w'; F.my = 0.29; F.mw = 0.14; F.bc = dark;
  F.cheek = 'rgba(255,120,160,0.45)'; F.ckx = 0.18; F.cky = 0.18;
  face(A);
  // the bamboo stalk in the corner of the mouth, chewed at 1.5 Hz
  const chew = sin(A.t * 1.5 * TAU) * 0.07;
  X.save(); X.translate(0.12, 0.31 + chew * 0.2); X.rotate(0.38 + chew);
  bp(); X.roundRect(0, -0.04, 0.66, 0.08, 0.03); fo('#8ccf4a', 0.04);
  bp(); X.moveTo(0.22, -0.04); X.lineTo(0.22, 0.04); X.moveTo(0.46, -0.04); X.lineTo(0.46, 0.04); line(0.025);
  bp(); el(0.62, -0.12, 0.14, 0.045, -0.7); fo('#5aa83a', 0.03);
  X.restore();
  X.restore();
}
function brunna(A) {
  const skin = '#e9b48f', fur = '#8a5a34', furD = '#5e3a20', beard = '#c9682e', beardD = '#9a4a1e';
  torso('#3d6b3a');
  bp(); X.moveTo(-0.38, 0.82); X.lineTo(0.38, 0.82); X.lineTo(0.5, 1.45); X.lineTo(-0.5, 1.45); X.closePath(); fo('#7a4a2a', 0.05);
  bp(); X.moveTo(-0.38, 0.84); X.lineTo(-0.55, 0.76); X.moveTo(0.38, 0.84); X.lineTo(0.55, 0.76); line(0.05, '#5a3418');
  // the bear-pelt hood
  bp(); el(0, -0.02, 0.84, 0.88); fo(fur, 0.07); cel(0, -0.02, 0.86);
  for (let s = -1; s <= 1; s += 2) { bp(); circ(s * 0.56, -0.74, 0.2); fo(fur, 0.06); bp(); circ(s * 0.56, -0.74, 0.1); fill(furD); }
  bp(); el(0, -0.66, 0.2, 0.12); fill('#a8784a'); bp(); circ(0, -0.72, 0.05); fill(furD);
  bp(); circ(-0.1, -0.8, 0.028); circ(0.1, -0.8, 0.028); fill(INK);
  bp(); el(0, 0.1, 0.62, 0.66); fill(furD);
  bp(); circ(0, 0.12, 0.54); fo(skin, 0.06); cel(0, 0.12, 0.54);
  bp(); for (let i = 0; i <= 8; i++) { const a = PI * (1.02 + i * 0.12); circ(cos(a) * 0.6, 0.1 + sin(a) * 0.62, 0.085); } fo('#9a6a40', 0.035);
  // forge goggles on the brow
  bp(); X.moveTo(-0.56, -0.2); X.quadraticCurveTo(0, -0.34, 0.56, -0.2); line(0.07, '#4a3a2a');
  for (let s = -1; s <= 1; s += 2) { bp(); circ(s * 0.18, -0.26, 0.12); fo('#3a3a44', 0.045); bp(); circ(s * 0.18, -0.26, 0.075); fill('#ffb02e'); bp(); X.arc(s * 0.18, -0.26, 0.05, PI * 1.1, PI * 1.5); line(0.025, '#fff'); }
  bp(); el(-0.3, 0.32, 0.13, 0.07, 0.3); el(-0.2, 0.4, 0.06, 0.035, 0.2); fill('rgba(40,30,44,0.38)');
  F0(0, 0.07, 0.2, 0.11, '#2b5a8a', skin); F.bc = beard; F.bw = 0.095; F.my = 0.46; F.mw = 0.15; F.noMouth = true; F.cheek = 'rgba(255,80,80,0.32)'; F.cky = 0.27; F.by = 0.35;
  face(A);
  // the copper beard, braided, with three gold rings; it sways
  const sw = sin(A.t * 1.3) * 0.04;
  for (const bx of [-0.3, 0, 0.3]) {   // three braids, each held with a gold ring
    const x0 = bx * 0.9 + sw, y0 = bx ? 0.8 : 0.86;
    for (let i = 0; i < 3; i++) { bp(); el(x0 + sw * i * 0.4, y0 + i * 0.09, 0.075, 0.06); fo(i % 2 ? beardD : beard, 0.03); }
    bp(); X.roundRect(x0 + sw * 0.6 - 0.08, y0 + 0.07, 0.16, 0.055, 0.02); fo(GOLD, 0.025);
  }
  bp(); X.moveTo(-0.54, 0.2); X.quadraticCurveTo(-0.6, 0.66, -0.32 + sw, 0.86); X.lineTo(sw, 0.94); X.lineTo(0.32 + sw, 0.86);
  X.quadraticCurveTo(0.6, 0.66, 0.54, 0.2); X.quadraticCurveTo(0.3, 0.5, 0, 0.36); X.quadraticCurveTo(-0.3, 0.5, -0.54, 0.2); fo(beard, 0.06); cel(0, 0.55, 0.55);
  bp(); for (const bx of [-0.2, 0.08, 0.3]) { X.moveTo(bx + sw * 0.5, 0.56); X.quadraticCurveTo(bx + 0.04 + sw, 0.68, bx + sw, 0.8); } line(0.02, beardD);
  bp(); X.moveTo(0, 0.36); X.bezierCurveTo(-0.2, 0.26, -0.36, 0.36, -0.36, 0.48); X.bezierCurveTo(-0.22, 0.4, -0.1, 0.44, 0, 0.42); X.bezierCurveTo(0.1, 0.44, 0.22, 0.4, 0.36, 0.48); X.bezierCurveTo(0.36, 0.36, 0.2, 0.26, 0, 0.36); fo(beardD, 0.035);
  mouth(0, 0.54, 0.14, A);
  bp(); circ(0, 0.26, 0.11); fo('#e07a6a', 0.045); bp(); circ(-0.03, 0.22, 0.035); fill('rgba(255,255,255,0.6)');
  // the hammer over one shoulder: raised when happy, brought down on the frame edge when angry
  let ang = -1.22, px = 0.52, py = 0.96;
  if (A.mood === 'happy') { ang = -1.5 + sin(A.t * 4) * 0.05; px = 0.62; py = 0.62; }
  if (A.mood === 'angry') {   // up, then down on the frame edge (the frame shakes in drawPortrait)
    const q = fract(A.t / 1.4);
    ang = q < 0.55 ? -1.22 - 0.3 * sin(q / 0.55 * PI * 0.5) : q < 0.63 ? -1.52 + 0.74 * ((q - 0.55) / 0.08) : -0.78 - 0.44 * min(1, (q - 0.63) / 0.37);
  }
  X.save(); X.translate(px, py); X.rotate(ang);
  bp(); X.roundRect(-0.05, -0.045, 1.2, 0.09, 0.04); fo('#8a5a2a', 0.04);
  bp(); X.roundRect(1.05, -0.2, 0.26, 0.4, 0.05); fo('#9aa2b4', 0.05); cel(1.18, 0, 0.25);
  bp(); X.rect(1.04, -0.08, 0.28, 0.06); fill('#e8b84a');
  X.restore();
  bp(); circ(px, py, 0.11); fo(skin, 0.045);
  A.hammer = [px + cos(ang) * 1.18, py + sin(ang) * 1.18];
  A.glint = [-0.3, 1.15];
}
function elowen(A) {
  const skin = '#f3d6b3', hood = '#2a3a7a', hair = '#cfc8ec';
  torso('#6a4a32');
  // the owl-feather mantle: overlapping rows, the lowest first so the upper rows lie over it
  const fc = ['#c9a77a', '#a8845a', '#ead6b2'];
  for (let row = 2; row >= 0; row--) {
    const y = 0.76 + row * 0.15, half = 0.5 + row * 0.26;
    for (let i = -7; i <= 7; i++) {
      const x = i * 0.15 + (row % 2) * 0.075;
      if (abs(x) > half) continue;
      bp(); X.moveTo(x - 0.1, y - 0.08); X.quadraticCurveTo(x - 0.12, y + 0.15, x, y + 0.25); X.quadraticCurveTo(x + 0.12, y + 0.15, x + 0.1, y - 0.08); X.closePath(); fo(fc[(i + row + 9) % 3], 0.03);
      bp(); X.moveTo(x, y - 0.02); X.lineTo(x, y + 0.2); X.moveTo(x - 0.05, y + 0.12); X.lineTo(x, y + 0.19); X.lineTo(x + 0.05, y + 0.12); line(0.016, 'rgba(70,40,30,0.55)');
    }
  }
  bp(); star5(0, 0.8, 0.09); fo(GOLD, 0.03);
  A.glint = [0, 0.8];
  // the head tilts owl-fashion every 8 s
  const q = fract(A.t / 8), tilt = q < 0.25 ? sin(q / 0.25 * PI) * 12 * DEG : 0;
  X.save(); X.translate(0, 0.5); X.rotate(tilt); X.translate(0, -0.5);
  bp(); X.moveTo(-0.8, 0.55); X.quadraticCurveTo(-0.92, -0.5, 0, -1.12); X.quadraticCurveTo(0.92, -0.5, 0.8, 0.55); X.closePath(); fo(hood, 0.07);
  X.save(); X.clip(); bp(); for (const [x, y] of [[-0.6, -0.3], [-0.35, -0.75], [0.15, -0.9], [0.5, -0.55], [0.7, 0.05], [-0.72, 0.25]]) star4(x, y, 0.06, 0.25); fill('#ffe27a'); X.restore();
  cel(0, -0.2, 0.9);
  bp(); el(0, 0.2, 0.62, 0.72); fill(hair);
  for (let s = -1; s <= 1; s += 2) { bp(); poly([s * 0.52, -0.06, s * 1.1, -0.44, s * 0.54, 0.16]); fo(skin, 0.06); bp(); X.moveTo(s * 0.58, -0.02); X.lineTo(s * 0.98, -0.38); line(0.025); }
  bp(); circ(0, 0.04, 0.55); fo(skin, 0.07); cel(0, 0.04, 0.55);
  bp(); X.moveTo(-0.56, 0.0); X.quadraticCurveTo(-0.52, -0.56, 0, -0.56); X.quadraticCurveTo(0.52, -0.56, 0.56, 0.0); X.quadraticCurveTo(0.34, -0.32, 0.08, -0.3); X.quadraticCurveTo(-0.2, -0.36, -0.56, 0.0); fo(hair, 0.04);
  bp(); X.arc(0, 0.02, 0.66, PI * 1.08, PI * 1.92); line(0.1, '#3a4c9a');
  F0(0, 0.04, 0.23, 0.11, '#7a4ad8', skin); F.my = 0.33; F.mw = 0.13; F.bc = '#b8aee0'; F.bw = 0.05; F.cky = 0.22; F.by = 0.9;
  face(A);
  bp(); X.moveTo(-0.02, 0.17); X.quadraticCurveTo(0.02, 0.22, 0.05, 0.18); line(0.03);
  // huge round spectacles that glint
  for (let s = -1; s <= 1; s += 2) { bp(); circ(s * 0.23, 0.04, 0.2); fill('rgba(210,235,255,0.18)'); bp(); circ(s * 0.23, 0.04, 0.2); line(0.045, '#b08a3a'); }
  bp(); X.moveTo(-0.05, 0.0); X.quadraticCurveTo(0, -0.04, 0.05, 0.0); line(0.04, '#b08a3a');
  const g = fract(A.t / 3.3);
  if (g < 0.18) { const u = g / 0.18; X.save(); bp(); circ(-0.23, 0.04, 0.19); circ(0.23, 0.04, 0.19); X.clip(); bp(); X.moveTo(-0.6 + u * 1.2, -0.25); X.lineTo(-0.48 + u * 1.2, -0.25); X.lineTo(-0.78 + u * 1.2, 0.35); X.lineTo(-0.9 + u * 1.2, 0.35); fill('rgba(255,255,255,0.7)'); X.restore(); }
  X.restore();
  // the Great Book floats open beside her and turns its own pages; a quill scribbles in it
  const by = sin(A.t * 1.4) * 0.03;
  X.save(); X.translate(-0.78, 0.48 + by); X.rotate(-0.12);
  bp(); X.moveTo(-0.34, -0.12); X.lineTo(0.34, -0.12); X.lineTo(0.36, 0.14); X.lineTo(-0.36, 0.14); X.closePath(); fo('#6a2a4a', 0.04);
  for (let s = -1; s <= 1; s += 2) { bp(); X.moveTo(0, 0.1); X.quadraticCurveTo(s * 0.15, 0.02, s * 0.32, 0.08); X.lineTo(s * 0.3, -0.16); X.quadraticCurveTo(s * 0.15, -0.22, 0, -0.12); X.closePath(); fo('#fbf3dc', 0.03); }
  bp(); for (let i = 0; i < 3; i++) { X.moveTo(-0.26, -0.1 + i * 0.06); X.lineTo(-0.06, -0.08 + i * 0.06); X.moveTo(0.06, -0.08 + i * 0.06); X.lineTo(0.24, -0.1 + i * 0.06); } line(0.015, 'rgba(60,40,80,0.5)');
  const pt = fract(A.t / 3.5);
  if (pt < 0.3) { const k = cos(pt / 0.3 * PI); bp(); X.moveTo(0, 0.1); X.quadraticCurveTo(k * 0.15, 0.0, k * 0.3, 0.04); X.lineTo(k * 0.28, -0.2); X.quadraticCurveTo(k * 0.15, -0.24, 0, -0.12); X.closePath(); fo('#fffaf0', 0.025); }
  X.translate(0.14 + sin(A.t * 7) * 0.03, -0.16); X.rotate(-0.7 + sin(A.t * 11) * 0.12);
  bp(); X.moveTo(0, 0); X.quadraticCurveTo(0.06, -0.2, 0.02, -0.42); X.quadraticCurveTo(-0.08, -0.22, 0, 0); fo('#ffffff', 0.025);
  bp(); X.moveTo(0, 0); X.lineTo(0.02, -0.4); line(0.015);
  X.restore();
}
function sally(A) {
  const col = '#c9a0ff';
  // the striped tail, curling up behind her
  for (let i = 18; i >= 0; i--) {
    const u = i / 18, bx = (1 - u) ** 2 * 0.3 + 2 * u * (1 - u) * 1.25 + u * u * 0.78, by = (1 - u) ** 2 * 0.62 + 2 * u * (1 - u) * 0.55 + u * u * -0.38;
    bp(); circ(bx, by, 0.15 - u * 0.04); fo(i % 4 < 2 ? '#8a8298' : '#3a3448', 0.04);
  }
  legs(A, true);
  bp(); circ(0.62, 0.52, 0.1); fo(col, 0.045);
  crown();
  bp(); circ(0, 0, 0.66); fo(col, 0.07); cel(0, 0, 0.66);
  X.save(); bp(); circ(0, 0, 0.66); X.clip();
  bp(); X.moveTo(-0.7, -0.26); X.quadraticCurveTo(0, -0.38, 0.7, -0.26); X.lineTo(0.7, 0.06); X.quadraticCurveTo(0, -0.04, -0.7, 0.06); X.closePath(); fill('#5a4a6e');
  X.restore();
  bp(); X.arc(-0.66, 0.16, 0.07, 0, TAU); line(0.035, GOLD);
  F0(0, -0.08, 0.26, 0.2, '#3a6cff', col); F.rest = 10; F.patch = true; F.my = 0.27; F.mw = 0.28; F.goldTooth = true; F.cheek = null;
  face(A);
  patch(0, 0, 0.66);
  A.glint = A.mood === 'smug' || A.mood === 'happy' ? (A.mood === 'smug' ? [0.12, 0.31] : [0.1, 0.26]) : [0, -0.9];
  A.coin = true;
}

const LEADER_FN = { whiskeron: vex, vulpina: poise, hopperion: snugglepuff, bambu: boop, grizzelda: brunna, quillhaven: elowen, scallywag: sally };
const CAST_FN = { men: castMen, plush: castPlush, fantasy: castFantasy, pirates: castPirates };

// ---------------------------------------------------------------- backdrops (cached per faction and pixel size)
const bdCache = new Map();
function backdrop(f, pw, ph) {
  const key = f + '|' + pw + 'x' + ph;
  let cv = bdCache.get(key);
  if (cv) return cv;
  if (bdCache.size > 16) bdCache.clear();
  cv = makeCanvas(pw, ph);
  const c = cv.getContext('2d'), prev = X;
  X = c; c.setTransform(pw / 2.3, 0, 0, ph / 2.5, pw / 2, ph / 2); c.lineJoin = 'round'; c.lineCap = 'round';
  BD[f](FACTIONS[f]);
  X = prev; bdCache.set(key, cv);
  return cv;
}
function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}
function grad(top, bot) { const g = X.createLinearGradient(0, -1.25, 0, 1.25); g.addColorStop(0, top); g.addColorStop(1, bot); X.fillStyle = g; X.fillRect(-1.2, -1.3, 2.4, 2.6); }
const BD = {
  men(fc) {   // a tidy bridge: wall panels, a star window, a console with three lights
    grad('#22406e', '#0b1430');
    bp(); for (let i = 0; i < 4; i++) X.roundRect(-1.1 + i * 0.56, -1.2, 0.5, 2.4, 0.06); fill('rgba(255,255,255,0.035)'); line(0.012, 'rgba(140,190,255,0.16)');
    bp(); X.roundRect(-0.9, -1.12, 1.8, 0.82, 0.14); fill('#040a1e');
    X.save(); X.clip();
    for (let i = 0; i < 40; i++) { bp(); circ(-0.9 + rnd(i) * 1.8, -1.12 + rnd(i + 99) * 0.82, 0.006 + rnd(i + 7) * 0.012); fill(`rgba(255,255,255,${0.4 + rnd(i + 3) * 0.6})`); }
    bp(); circ(0.55, -0.62, 0.16); fill('#ffb6e6'); bp(); X.arc(0.55, -0.62, 0.16, PI * 0.5, PI * 1.5); fill('rgba(30,20,60,0.4)');
    bp(); el(0.55, -0.62, 0.27, 0.06, -0.3); line(0.025, '#ffe2a8');
    X.restore();
    bp(); X.roundRect(-0.9, -1.12, 1.8, 0.82, 0.14); line(0.05, '#8fb8e8'); bp(); X.moveTo(0, -1.12); X.lineTo(0, -0.3); line(0.04, '#8fb8e8');
    bp(); X.moveTo(-1.2, 0.86); X.lineTo(1.2, 0.86); X.lineTo(1.2, 1.3); X.lineTo(-1.2, 1.3); fill('#13203d');
    bp(); X.moveTo(-1.2, 0.86); X.lineTo(1.2, 0.86); line(0.025, 'rgba(140,190,255,0.5)');
    for (const x of [-0.95, 0.62]) { bp(); X.roundRect(x, 0.93, 0.3, 0.16, 0.03); fo('#0a2a3a', 0.015); bp(); X.moveTo(x + 0.04, 1.02); X.lineTo(x + 0.12, 0.97); X.lineTo(x + 0.18, 1.04); X.lineTo(x + 0.26, 0.98); line(0.012, '#5ad1ff'); }
    void fc;
  },
  plush(fc) {   // a blanket fort with bunting
    grad('#5a2a5e', '#24143a');
    const pc = ['#ff9fd0', '#ffd6a0', '#b8e6ff', '#c9b8ff', '#a8f0c8'];
    for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) { bp(); X.rect(-1.2 + i * 0.4, -1.25 + j * 0.42, 0.4, 0.42); X.globalAlpha = 0.22; fill(pc[(i + j * 2) % 5]); X.globalAlpha = 1; }
    X.setLineDash([0.04, 0.04]); bp(); for (let i = 1; i < 6; i++) { X.moveTo(-1.2 + i * 0.4, -1.3); X.lineTo(-1.2 + i * 0.4, 1.3); } for (let j = 1; j < 6; j++) { X.moveTo(-1.2, -1.25 + j * 0.42); X.lineTo(1.2, -1.25 + j * 0.42); }
    line(0.012, 'rgba(255,240,250,0.35)'); X.setLineDash([]);
    bp(); X.moveTo(-1.2, 1.3); X.quadraticCurveTo(-1.0, -0.6, 0, -0.95); X.quadraticCurveTo(1.0, -0.6, 1.2, 1.3); X.closePath(); fill('rgba(30,14,44,0.45)');
    bp(); X.moveTo(-1.2, -0.98); X.quadraticCurveTo(0, -0.7, 1.2, -0.98); line(0.02, '#fff3e0');
    for (let i = 0; i < 9; i++) {
      const u = (i + 0.5) / 9, x = -1.2 + u * 2.4, y = (1 - u) ** 2 * -0.98 + 2 * u * (1 - u) * -0.7 + u * u * -0.98;
      bp(); poly([x - 0.1, y, x + 0.1, y, x, y + 0.2]); fo(pc[i % 5], 0.015);
    }
    void fc;
  },
  fantasy(fc) {   // a stone hall with two banners and torches
    grad('#2a3a36', '#10181a');
    for (let j = 0; j < 9; j++) for (let i = 0; i < 6; i++) { bp(); X.rect(-1.2 + i * 0.42 + (j % 2) * 0.21, -1.25 + j * 0.28, 0.4, 0.26); fill(`rgba(160,190,170,${0.05 + rnd(i * 9 + j) * 0.06})`); }
    bp(); X.moveTo(-0.42, -0.2); X.lineTo(-0.42, -0.8); X.quadraticCurveTo(-0.42, -1.18, 0, -1.18); X.quadraticCurveTo(0.42, -1.18, 0.42, -0.8); X.lineTo(0.42, -0.2); X.closePath(); fill('#14204a');
    bp(); circ(0.16, -0.86, 0.1); fill('#f6f1d0'); bp(); circ(0.2, -0.88, 0.09); fill('#14204a');
    bp(); X.moveTo(-0.42, -0.2); X.lineTo(-0.42, -0.8); X.quadraticCurveTo(-0.42, -1.18, 0, -1.18); X.quadraticCurveTo(0.42, -1.18, 0.42, -0.8); X.lineTo(0.42, -0.2); line(0.05, '#5a6a64');
    for (let s = -1; s <= 1; s += 2) {
      bp(); X.moveTo(s * 0.98 - 0.17, -1.25); X.lineTo(s * 0.98 + 0.17, -1.25); X.lineTo(s * 0.98 + 0.17, 0.2); X.lineTo(s * 0.98, 0.06); X.lineTo(s * 0.98 - 0.17, 0.2); X.closePath(); fo(fc.dark, 0.02);
      bp(); X.moveTo(s * 0.98 - 0.13, -1.25); X.lineTo(s * 0.98 - 0.13, 0.12); X.moveTo(s * 0.98 + 0.13, -1.25); X.lineTo(s * 0.98 + 0.13, 0.12); line(0.02, '#e8b84a');
      bp(); el(s * 0.98, -0.5, 0.06, 0.12); fill(fc.color);
      bp(); X.moveTo(s * 1.02, 0.62); X.lineTo(s * 0.95, 0.42); line(0.05, '#3a2a1a'); bp(); X.rect(s * 0.98 - 0.05, 0.62, 0.1, 0.05); fill('#3a3a44');
    }
  },
  pirates(fc) {   // a cluttered cabin: planks, a porthole, a shelf and a heap of gold
    grad('#4a2f1e', '#1e120c');
    for (let i = 0; i < 8; i++) { bp(); X.rect(-1.2 + i * 0.3, -1.3, 0.29, 2.6); fill(i % 2 ? 'rgba(255,200,150,0.05)' : 'rgba(0,0,0,0.08)'); }
    bp(); for (let i = 0; i < 8; i++) { X.moveTo(-1.2 + i * 0.3, -1.3); X.lineTo(-1.2 + i * 0.3, 1.3); } line(0.012, 'rgba(20,10,6,0.6)');
    bp(); for (let i = 0; i < 8; i++) { circ(-1.05 + i * 0.3, -0.95, 0.012); circ(-1.05 + i * 0.3, 0.75, 0.012); } fill('rgba(255,220,160,0.35)');
    bp(); X.rect(-1.2, -1.3, 2.4, 0.16); fo('#2a1a10', 0.02);
    bp(); circ(-0.72, -0.72, 0.27); fill('#0a1230');
    X.save(); X.clip(); for (let i = 0; i < 12; i++) { bp(); circ(-0.95 + rnd(i) * 0.46, -0.95 + rnd(i + 40) * 0.46, 0.008); fill('#fff'); } X.restore();
    bp(); circ(-0.72, -0.72, 0.27); line(0.07, '#c9a23a'); bp(); for (let i = 0; i < 8; i++) { const a = i * TAU / 8; circ(-0.72 + cos(a) * 0.27, -0.72 + sin(a) * 0.27, 0.018); } fill('#7a5a1a');
    bp(); X.rect(0.5, -0.3, 0.7, 0.05); fo('#3a2414', 0.015);
    for (const [x, h, c] of [[0.6, 0.24, '#3a8a4a'], [0.76, 0.18, '#8a4a2a'], [0.9, 0.28, '#4a6a9a']]) { bp(); X.roundRect(x - 0.05, -0.3 - h, 0.1, h, 0.03); X.rect(x - 0.02, -0.34 - h, 0.04, 0.06); fo(c, 0.015); }
    bp(); X.roundRect(1.0, -0.46, 0.2, 0.16, 0.06); fo('#e6d3a8', 0.015);
    for (let i = 0; i < 26; i++) { const a = rnd(i) * PI, rr = rnd(i + 5) * 0.5; bp(); el(-0.85 + cos(a) * rr * 0.9, 1.25 - sin(a) * rr * 0.55, 0.07, 0.035); fo(i % 3 ? GOLD : '#e8b84a', 0.012); }
    bp(); poly([-0.7, 0.9, -0.62, 0.84, -0.56, 0.9, -0.63, 0.98]); fo('#ff4d8a', 0.015);
    void fc;
  },
};
// the live part of each backdrop, drawn over the cached base
function liveBackdrop(f, t) {
  if (f === 'men') {
    const cols = ['#7dff8a', '#ff7a66', '#5ad1ff'], xs = [-0.5, -0.32, 0.38];
    for (let i = 0; i < 3; i++) {
      const on = sin(t * (1.7 + i * 0.9) + i * 2) > -0.2;
      bp(); circ(xs[i], 1.0, 0.07); fill(on ? cols[i] + '40' : 'rgba(0,0,0,0)'); bp(); circ(xs[i], 1.0, 0.032); fill(on ? cols[i] : '#203048');
    }
  } else if (f === 'plush') {
    for (let i = 0; i < 2; i++) {
      const q = fract(t * 0.09 + i * 0.5), x = (i ? 0.82 : -0.84) + sin(t * 0.8 + i * 3) * 0.08, y = 1.25 - q * 2.5;
      X.globalAlpha = sin(q * PI) * 0.75; bp(); heart(x, y, 0.1 + i * 0.03); fill('#ff7ac8'); X.globalAlpha = 1;
    }
  } else if (f === 'fantasy') {
    for (let s = -1; s <= 1; s += 2) {
      const k = 0.85 + 0.15 * sin(t * 13 + s) + 0.1 * sin(t * 7.3 - s), x = s * 0.95, y = 0.38;
      bp(); circ(x, y - 0.06, 0.3 * k); fill('rgba(255,176,46,0.10)');
      bp(); X.moveTo(x - 0.07, y); X.quadraticCurveTo(x - 0.08, y - 0.14 * k, x + sin(t * 9) * 0.03, y - 0.26 * k); X.quadraticCurveTo(x + 0.08, y - 0.14 * k, x + 0.07, y); X.closePath(); fill('#5dff7a');
      bp(); X.moveTo(x - 0.05, y); X.quadraticCurveTo(x - 0.05, y - 0.1 * k, x + sin(t * 9) * 0.02, y - 0.2 * k); X.quadraticCurveTo(x + 0.05, y - 0.1 * k, x + 0.05, y); X.closePath(); fill('#ffb02e');
      bp(); el(x, y - 0.04, 0.025, 0.05 * k); fill('#fff6c0');
    }
  } else {
    const a = sin(t * 1.6) * 10 * DEG;
    X.save(); X.translate(0.78, -1.14); X.rotate(a);
    bp(); X.moveTo(0, 0); X.lineTo(0, 0.22); line(0.02, '#2a2a30');
    bp(); circ(0, 0.36, 0.26); fill('rgba(255,190,90,0.12)');
    bp(); X.roundRect(-0.08, 0.24, 0.16, 0.22, 0.03); fo('#ffcf6b', 0.02);
    bp(); X.moveTo(-0.1, 0.24); X.lineTo(0.1, 0.24); X.lineTo(0.06, 0.2); X.lineTo(-0.06, 0.2); X.closePath(); X.rect(-0.1, 0.46, 0.2, 0.03); fill('#2a2a30');
    bp(); el(0, 0.36, 0.03, 0.05); fill('#fff8d0');
    X.restore();
    const g = fract(t / 2.2); if (g < 0.2) glint(-0.78, 1.02, sin(g / 0.2 * PI) * 0.09);
  }
}
// built-in stand-in for drawEmblem (after setPortraitEmblem(null))
function badge(f, x, y, s) {
  const fc = FACTIONS[f];
  bp(); circ(x, y, s * 0.5); fo(fc.dark, 0.03); bp(); circ(x, y, s * 0.42); fill(fc.color);
  bp();
  if (f === 'men') star4(x, y, s * 0.36, 0.2); else if (f === 'plush') heart(x, y + s * 0.05, s * 0.3);
  else if (f === 'fantasy') { X.moveTo(x, y - s * 0.32); X.quadraticCurveTo(x + s * 0.24, y, x, y + s * 0.3); X.quadraticCurveTo(x - s * 0.24, y, x, y - s * 0.32); }
  else { circ(x - s * 0.13, y - s * 0.08, s * 0.06); circ(x + s * 0.13, y - s * 0.08, s * 0.09); }
  fill(f === 'pirates' ? '#1c1a22' : '#fff');
}

// ---------------------------------------------------------------- acting state per slot
const slots = new Map();
function slotOf(id) {
  let S = slots.get(id);
  if (!S) slots.set(id, S = { key: undefined, name: undefined, fac: undefined, calls: 0, keyCall: -9, churn: false, mood: null, moodT: -99, newT: 0, sel: undefined, selT: -99, blinkAt: 0, wakeT: -99, lastT: 0, cv: null, sv: null });
  return S;
}
const NO = {};
const A = { t: 0, mood: 'neutral', M: MOOD.neutral, v: 0, hash: 0, planet: null, look: null, mark: -1, talk: 0, blink: false, closed: false, sleep: false, lx: 0, ly: 0, browUp: false, oneBrow: false, watch: false, glint: null, hammer: null, coin: false, spout: null };

export function drawPortrait(ctx, cx, cy, r, sp, t, opts) {
  if (!ctx || !sp || !(r > 2)) return;
  t = +t || 0;
  const o = opts || NO, S = slotOf(o.slot ?? 0);
  const lead = leaderPlanet(sp.name), story = !lead && STORY[sp.name];
  const f = lead ? LEADER_FACTION[lead] : story ? story[0] : FACTIONS[sp.faction] ? sp.faction : 'men';
  const fc = FACTIONS[f], planet = o.planet ?? sp.planet ?? null;
  const hostile = !!(o.hostile ?? sp.hostile), ally = !!(o.ally ?? sp.ally);
  const tf = o.talk ?? sp.talk;
  // acting clocks
  if (t < S.lastT - 0.5) { S.moodT = -99; S.selT = -99; S.newT = t; S.blinkAt = t + 1; S.wakeT = -99; }
  S.lastT = t;
  // A new line restarts the talk window: a new opts.key, a new speaker (name or faction), or a new speaker object. A caller
  // that builds a fresh speaker object every frame (v1 menus for 'Mission Control') would restart it forever, so two
  // identity changes in a row with the same name and faction mark the slot as churning: identity is ignored there.
  const key = o.key !== undefined ? o.key : sp, same = sp.name === S.name && sp.faction === S.fac;
  if (key !== S.key && o.key === undefined && same && S.keyCall === S.calls - 1) S.churn = true;
  if (key !== S.key) S.keyCall = S.calls; else S.churn = false;   // one steady frame: identity means a new line again
  S.calls++;
  if (!same || (key !== S.key && !(S.churn && o.key === undefined))) {
    if (lead === 'bambu' && S.name !== undefined && t - S.newT > 6) S.wakeT = t;
    if (!same) S.churn = false;
    S.newT = t;
  }
  S.key = key; S.name = sp.name; S.fac = sp.faction;
  let mood = MOOD[sp.mood] ? sp.mood : 'neutral';
  if (lead === 'whiskeron' && mood === 'neutral') mood = 'smug';
  const talking = tf === undefined ? t - S.newT < 1.2 : !!tf;
  const nap = lead === 'bambu' && !talking && t - S.newT > 6 && mood !== 'angry';
  if (lead === 'bambu' && t - S.wakeT < 0.4) mood = 'surprised';
  if (mood !== S.mood) { if (S.mood !== null) S.moodT = t; S.mood = mood; }
  if (o.sel !== undefined && o.sel !== S.sel) { if (S.sel !== undefined) S.selT = t; S.sel = o.sel; }
  if (t > S.blinkAt + 0.12 || S.blinkAt - t > 6) S.blinkAt = t + 3 + 2 * rnd(Math.floor(t * 7.3) + (o.slot | 0));
  A.t = t; A.mood = mood; A.M = MOOD[mood];
  A.hash = hash(sp.name);
  A.v = story ? story[1] : Number.isInteger(sp.v) ? ((sp.v % 3) + 3) % 3 : A.hash % 3;
  A.look = story ? story[2] : null; A.planet = planet; A.mark = hostile ? A.v : -1;
  A.talk = talking ? 0.25 + 0.75 * abs(sin(14 * t)) : 0;
  A.blink = t >= S.blinkAt && t < S.blinkAt + 0.12 && mood !== 'surprised';
  A.closed = mood === 'proud'; A.sleep = nap;
  const gl = t - S.selT < 0.5 ? 0.04 : 0;
  A.lx = sin(t * 0.9) * 0.02 + gl; A.ly = sin(t * 1.8) * 0.012 + gl;
  A.watch = lead === 'vulpina' && (mood === 'angry' || ((mood === 'neutral' || mood === 'worried' || mood === 'smug') && fract(t / 6) < 0.2));
  A.browUp = A.watch && mood !== 'angry'; if (A.browUp) A.ly += 0.05;
  A.oneBrow = false; A.glint = null; A.hammer = null; A.coin = false; A.spout = null;
  // pixel scale of the target, so the scratch canvases stay sharp
  const m = ctx.getTransform(), ps = min(4, max(0.25, Math.hypot(m.a, m.b)));
  const pw = Math.max(8, Math.min(1400, Math.ceil(2.3 * r * ps))), ph = Math.max(8, Math.min(1500, Math.ceil(2.5 * r * ps)));
  if (!S.cv || S.cv.width !== pw || S.cv.height !== ph) { S.cv = makeCanvas(pw, ph); S.sv = makeCanvas(pw, ph); }
  // 1. the character, into its own canvas
  const c = S.cv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, pw, ph);
  c.setTransform(pw / 2.3, 0, 0, ph / 2.5, pw / 2, ph / 2);
  const pop = 1 + 0.08 * max(0, 1 - (t - S.moodT) / 0.2);
  const bob = sin(t * 3) * 0.03 + (talking ? sin(t * 7 * TAU) * 0.02 : 0) - (mood === 'proud' ? 0.05 : 0);
  c.translate(0, 0.1 + bob); c.translate(0, 0.35); c.scale(pop, pop); c.translate(0, -0.35);
  c.lineJoin = 'round'; c.lineCap = 'round';
  X = c;
  (lead ? LEADER_FN[lead] : CAST_FN[f])(A);
  // 2. its rim-light silhouette
  const s2 = S.sv.getContext('2d');
  s2.setTransform(1, 0, 0, 1, 0, 0); s2.globalCompositeOperation = 'copy'; s2.drawImage(S.cv, 0, 0);
  s2.globalCompositeOperation = 'source-in'; s2.fillStyle = hostile ? '#ff5a4a' : fc.color; s2.fillRect(0, 0, pw, ph); s2.globalCompositeOperation = 'source-over';
  // 3. compose: backdrop, rim, character, mood extras, frame
  let shx = 0, shy = 0;
  if (lead === 'grizzelda' && mood === 'angry') { const q = fract(t / 1.4); if (q > 0.63 && q < 0.75) { shx = sin(t * 90) * 0.02; shy = cos(t * 77) * 0.02; } }
  ctx.save();
  ctx.translate(cx + shx * r, cy + shy * r); ctx.scale(r, r);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(-1.15, -1.25, 2.3, 2.5, 0.18); ctx.clip();
  ctx.drawImage(backdrop(f, pw, ph), -1.15, -1.25, 2.3, 2.5);
  X = ctx; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  liveBackdrop(f, t);
  if (hostile) {
    ctx.fillStyle = 'rgba(255,40,30,0.2)'; ctx.fillRect(-1.2, -1.3, 2.4, 2.6);
    const k = Math.floor(t / 0.08);
    for (let i = 0; i < 3; i++) { ctx.fillStyle = 'rgba(255,190,190,0.28)'; ctx.fillRect(-1.2, -1.2 + rnd(k * 3 + i) * 2.4, 2.4, 0.02 + rnd(k + i * 7) * 0.03); }
  }
  ctx.save(); ctx.translate(0, 0.45); ctx.scale(1.04, 1.04); ctx.translate(0, -0.45); ctx.globalAlpha = 0.85;
  ctx.drawImage(S.sv, -1.15, -1.25, 2.3, 2.5); ctx.restore();
  ctx.drawImage(S.cv, -1.15, -1.25, 2.3, 2.5);
  extras(A, t, S, 0.1 + bob, nap);
  ctx.restore();
  if (A.coin) coin(t, 0.1 + bob);
  ctx.lineWidth = max(2 / r, 0.05); ctx.strokeStyle = ally ? GOLD : hostile ? '#ff5a4a' : fc.color;
  ctx.beginPath(); ctx.roundRect(-1.15, -1.25, 2.3, 2.5, 0.18); ctx.stroke();
  if (ally) { X = ctx; if (emblemFn) emblemFn(ctx, f, -0.86, -0.96, 0.42); else badge(f, -0.86, -0.96, 0.42); }
  ctx.restore();
  X = null;
}
// mood extras (60 9.2 table), drawn on the target in frame units; oy = the character's vertical offset
function extras(A, t, S, oy, nap) {
  const m = A.mood, hy = oy - 0.05;
  if (m === 'happy') for (let i = 0; i < 2; i++) { const s = 0.08 + 0.035 * sin(t * 5 + i * 2.2); bp(); star4(i ? 0.9 : -0.9, hy - 0.42 + i * 0.12, s, 0.18); fill('#fff6b0'); }
  if (m === 'angry') {
    const q = fract(t), x = 0.42 + q * 0.12, y = hy - 0.86 - q * 0.32, rr = 0.07 + q * 0.1;
    X.globalAlpha = (1 - q) * 0.85; bp(); circ(x, y, rr); circ(x + rr * 0.9, y + rr * 0.3, rr * 0.75); circ(x - rr * 0.8, y + rr * 0.35, rr * 0.7); fill('#f4f0ff'); X.globalAlpha = 1;
  }
  if (A.spout && m === 'angry') { const q = fract(t * 1.3); X.globalAlpha = (1 - q) * 0.8; bp(); circ(A.spout[0] - q * 0.1, A.spout[1] + oy - q * 0.3, 0.05 + q * 0.07); fill('#f4f0ff'); X.globalAlpha = 1; }
  if (m === 'worried') {
    const q = fract(t / 1.6), x = 0.6, y = hy - 0.32 + q * 0.42;
    X.globalAlpha = q < 0.8 ? 1 : (1 - q) * 5; bp(); X.moveTo(x, y - 0.11); X.quadraticCurveTo(x + 0.07, y, x, y + 0.05); X.quadraticCurveTo(x - 0.07, y, x, y - 0.11); fill('#9fe0ff'); line(0.025); X.globalAlpha = 1;
  }
  if (m === 'surprised') {
    const u = (t - S.moodT) / 1.1;
    if (u >= 0 && u < 1) {
      const k = u < 0.15 ? u / 0.15 * 1.25 : u < 0.25 ? 1.25 - (u - 0.15) * 2.5 : 1;
      X.save(); X.translate(0.82, hy - 0.5); X.scale(k, k); X.rotate(0.15);
      bp(); X.moveTo(-0.06, -0.24); X.lineTo(0.06, -0.24); X.lineTo(0.035, 0.05); X.lineTo(-0.035, 0.05); X.closePath(); circ(0, 0.13, 0.045); fo('#ffe27a', 0.03);
      X.restore();
    }
  }
  if (m === 'proud' && A.glint) { const q = fract(t / 1.5); if (q < 0.35) glint(A.glint[0], A.glint[1] + oy, sin(q / 0.35 * PI) * 0.13); }
  if ((m === 'smug' || m === 'happy') && A.coin && A.glint) { const q = fract(t / 1.7); if (q < 0.3) glint(A.glint[0], A.glint[1] + oy, sin(q / 0.3 * PI) * 0.08); }
  if (A.hammer && m === 'happy') for (let i = 0; i < 2; i++) {
    const q = fract(t * 1.2 + i * 0.5); X.globalAlpha = 1 - q;
    bp(); star4(A.hammer[0] + (i ? 0.15 : -0.1) * q * 2, A.hammer[1] + oy - q * 0.3 + q * q * 0.3, 0.06, 0.2); fill('#ffd34d'); X.globalAlpha = 1;
  }
  if (nap) for (let i = 0; i < 2; i++) {
    const q = fract(t * 0.4 + i * 0.5), s = 0.07 + q * 0.06, x = 0.5 + q * 0.2 + sin(q * 6) * 0.04, y = hy - 0.6 - q * 0.6;
    X.globalAlpha = sin(q * PI); bp(); X.moveTo(x - s, y - s); X.lineTo(x + s, y - s); X.lineTo(x - s, y + s); X.lineTo(x + s, y + s); X.lineCap = 'round'; line(0.07); line(0.035, '#cfe4ff'); X.globalAlpha = 1;
  }
}
// One-Sock Sally's coin: flipped every 2 s, it arcs above the frame edge
function coin(t, oy) {
  const q = fract(t / 2);
  let x = 0.62, y = 0.4 + oy, sx = 1;
  if (q < 0.72) { const u = q / 0.72; y = 0.4 + oy - 4 * 1.98 * u * (1 - u); x = 0.62 - sin(u * PI) * 0.16; sx = cos(t * 22); }
  bp(); el(x, y, 0.09 * max(0.12, abs(sx)), 0.09); fo(GOLD, 0.03);
  if (abs(sx) > 0.4) { bp(); el(x, y, 0.05 * abs(sx), 0.05); line(0.015, '#c99a3e'); }
}
