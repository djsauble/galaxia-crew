// Pictures for exploring, canvas 2D: who speaks from a place on a wild world, what an event at a planet is about, and the
// treasures. The people of the seven planets are portraits.js's; the ones here belong to no faction, so none of them wears
// a banner: a crab, a cave, a volcano with the hiccups.
//
// drawWildSpeaker(c, cx, cy, r, who, mood, t, talking, o?)
//   one framed portrait in the same frame as drawPortrait (2.3 r x 2.5 r, centred on cx, cy, in c's units). who: a site id
//   (wilddata.js FINDS) or one of the three event guests of GUESTS. mood: happy, angry or anything else. t: seconds.
//   o: { world: a WILDS row (backdrop and frame colour), color (frame, when there is no world), text (the words being said:
//   a few pictures follow them) }
// speakerOf(node) -> who for drawWildSpeaker, or null: a node of kind 'enc' that portraits.js should draw
// drawEventSticker(c, x, y, r, id, t, done)   a round sticker: a planet event (planetevents.js ids; done: it is over) or a
//                                             treasure just won (RELICS ids); false: no such thing
// drawRelic(c, x, y, s, id, t = 0)            one treasure, s units across (RELICS ids); false: no such treasure
// foundRelic(node) -> relic id a 'found' node has just handed over, or null
// drawGlobe(c, x, y, r, world, known, t)      a wild world as a small disc for the map: its own marks, or a question mark
// Everything is drawn in head units (the head is about 1 across from the middle), dark lines first thought of as ink. The
// moving parts come from t alone, so nothing is kept between frames.
import { RELICS, WILD_BY_ID } from '../sim/wilddata.js';

const TAU = Math.PI * 2, PI = Math.PI;
const INK = '#1b1830', MOUTH = '#6a1838', TONGUE = '#ff7f9e', GOLD = '#ffd34d', CREAM = '#fff6df';
const sin = Math.sin, cos = Math.cos, max = Math.max, min = Math.min, abs = Math.abs;
const NO = Object.freeze({});
const frac = (v) => v - Math.floor(v);

let X = null;                                       // the context being drawn on (head units)
const M = { t: 0, happy: false, angry: false, blink: false, talk: 0, text: '' };   // the speaker's state this frame

// ------------------------------------------------------------------ the pencil case

const bp = () => X.beginPath();
const ink = (w = 0.05, col = INK) => { X.lineWidth = w; X.strokeStyle = col; X.stroke(); };
const fill = (col) => { X.fillStyle = col; X.fill(); };
const fo = (col, w = 0.05) => { fill(col); if (w) ink(w); };
const el = (x, y, rx, ry, col, w = 0.05, rot = 0) => { bp(); X.ellipse(x, y, rx, ry, rot, 0, TAU); fo(col, w); };
const dot = (x, y, r, col) => { bp(); X.arc(x, y, r, 0, TAU); fill(col); };
const box = (x, y, w, h, r, col, lw = 0.05) => { bp(); X.roundRect(x, y, w, h, r); fo(col, lw); };
function poly(col, w, ...p) { bp(); X.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) X.lineTo(p[i], p[i + 1]); X.closePath(); fo(col, w); }
function line(col, w, ...p) { bp(); X.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) X.lineTo(p[i], p[i + 1]); ink(w, col); }
// a thick inked limb along a curve: from, bend, to
function limb(col, w, x0, y0, bx, by, x1, y1) { bp(); X.moveTo(x0, y0); X.quadraticCurveTo(bx, by, x1, y1); ink(w + 0.09); ink(w, col); }
function at(x, y, rot, sx, fn, sy = sx) { X.save(); X.translate(x, y); if (rot) X.rotate(rot); X.scale(sx, sy); fn(); X.restore(); }
function star(x, y, r, col, w = 0.03, n = 5, k = 0.45) { bp(); for (let i = 0; i < n * 2; i++) { const a = (i / (n * 2)) * TAU - PI / 2, q = i & 1 ? r * k : r; X.lineTo(x + cos(a) * q, y + sin(a) * q); } X.closePath(); fo(col, w); }
function word(s, x, y, size, col = INK, rot = 0) { X.save(); X.translate(x, y); if (rot) X.rotate(rot); X.scale(size / 20, size / 20); X.font = '700 20px "Arial Rounded MT Bold","Nunito",ui-rounded,system-ui,sans-serif'; X.textAlign = 'center'; X.textBaseline = 'middle'; X.fillStyle = col; X.fillText(s, 0, 1); X.restore(); }

// One eye: white, a pupil that wanders, lids for blinking and for being cross (side -1 left, 1 right).
function eye(x, y, r, side = 0) {
  if (M.blink) { bp(); X.arc(x, y - r * 0.2, r * 0.9, 0.15 * PI, 0.85 * PI); ink(0.055); return; }
  el(x, y, r, r * 1.08, '#ffffff', 0.045);
  const lx = sin(M.t * 0.9) * r * 0.18, ly = cos(M.t * 0.6) * r * 0.1;
  dot(x + lx, y + ly + r * 0.06, r * 0.52, INK); dot(x + lx - r * 0.18, y + ly - r * 0.16, r * 0.17, '#ffffff');
  if (M.angry) line(INK, 0.09, x - r * 1.15, y - r * (side > 0 ? 0.55 : 1.35), x + r * 1.15, y - r * (side > 0 ? 1.35 : 0.55));
}
const eyes = (x, y, gap, r) => { eye(x - gap, y, r, -1); eye(x + gap, y, r, 1); };
// Closed and content.
const shut = (x, y, r) => { bp(); X.arc(x, y - r * 0.4, r, 0.18 * PI, 0.82 * PI); ink(0.06); };
// A mouth that talks, else smiles or sulks.
function mouth(x, y, w, col = MOUTH) {
  if (M.talk > 0.05) { bp(); X.ellipse(x, y + w * 0.12, w * 0.62, w * (0.18 + 0.42 * M.talk), 0, 0, TAU); fo(col, 0.045); bp(); X.ellipse(x, y + w * (0.2 + 0.3 * M.talk), w * 0.34, w * 0.16 * M.talk + 0.01, 0, 0, TAU); fill(TONGUE); return; }
  bp();
  if (M.angry) X.arc(x, y + w * 0.5, w * 0.55, 1.2 * PI, 1.8 * PI);
  else if (M.happy) { X.moveTo(x - w * 0.62, y - w * 0.06); X.quadraticCurveTo(x, y + w * 0.95, x + w * 0.62, y - w * 0.06); X.closePath(); fo(col, 0.045); return; } else { X.moveTo(x - w * 0.5, y); X.quadraticCurveTo(x, y + w * 0.38, x + w * 0.5, y); }
  ink(0.055);
}
const cheeks = (x, y, gap, r, col = 'rgba(255,110,130,0.45)') => { el(x - gap, y, r, r * 0.66, col, 0); el(x + gap, y, r, r * 0.66, col, 0); };
function zed(x, y, s, a, col = '#ffffff') { X.globalAlpha = a; line(INK, s * 0.62, x - s, y - s, x + s, y - s, x - s, y + s, x + s, y + s); line(col, s * 0.32, x - s, y - s, x + s, y - s, x - s, y + s, x + s, y + s); X.globalAlpha = 1; }
// Three soft arcs: a noise.
function noise(x, y, r, a0, a1, col) { for (let i = 0; i < 3; i++) { const q = frac(M.t * 0.6 + i / 3); X.globalAlpha = 1 - q; bp(); X.arc(x, y, r * (0.4 + q), a0, a1); ink(0.05, col); } X.globalAlpha = 1; }

// ------------------------------------------------------------------ the places on wild worlds

const CAST = {
  // Gerald: asleep, whatever anybody does. When it goes wrong one eye opens.
  snore() {
    const b = sin(M.t * 1.5) * 0.035;
    at(0, 0.55, 0, 1, () => {
      el(0, 0.32, 1.02, 0.86 + b, '#8a6fd0'); el(0, 0.62, 0.66, 0.5, '#b9a4ee', 0);
      for (const s of [-1, 1]) { el(s * 0.62, -0.42 - b, 0.2, 0.24, '#8a6fd0'); el(s * 0.62, -0.4 - b, 0.1, 0.13, '#e7b6d8', 0); }
      el(0, 0.06 - b, 0.72, 0.56, '#9d84de', 0);
      if (M.angry) { shut(-0.3, 0, 0.14); eye(0.3, -0.02, 0.2, 1); } else { shut(-0.3, -0.02, 0.15); shut(0.3, -0.02, 0.15); }
      el(0, 0.2, 0.13, 0.09, '#5b3f9a', 0.04); cheeks(0, 0.2, 0.46, 0.13);
      el(0, 0.42, 0.11 + 0.05 * sin(M.t * 1.5), 0.08 + 0.06 * max(0, sin(M.t * 1.5)), MOUTH, 0.045);
      // the snore bubble
      const q = 0.5 + 0.5 * sin(M.t * 1.5); X.globalAlpha = 0.75; el(0.24 + 0.1 * q, 0.3, 0.06 + 0.15 * q, 0.06 + 0.15 * q, 'rgba(190,235,255,0.7)', 0.03); X.globalAlpha = 1;
    });
    // a nightcap with a bobble
    bp(); X.moveTo(-0.5, 0.06); X.quadraticCurveTo(-0.3, -0.72, 0.36, -0.66); X.quadraticCurveTo(0.9, -0.5, 0.86, -0.02); X.quadraticCurveTo(0.62, -0.36, 0.42, -0.12); X.lineTo(0.5, 0.06); X.closePath(); fo('#ff8f8f');
    line('#ffffff', 0.07, -0.34, -0.28, 0.4, -0.4); line('#ffffff', 0.07, -0.12, -0.55, 0.6, -0.55);
    box(-0.6, -0.02, 1.2, 0.2, 0.1, CREAM); el(0.87, 0.04, 0.14, 0.14, CREAM);
    if (!M.angry) for (let i = 0; i < 3; i++) { const q = frac(M.t * 0.32 + i / 3); zed(-0.62 - q * 0.22 + sin(q * 7) * 0.05, -0.3 - q * 0.75, 0.06 + q * 0.07, sin(q * PI)); }
  },
  // Maestro Toadstool, twig in hand.
  choir() {
    const beat = sin(M.t * 3.4);
    for (const s of [-1, 1]) at(s * 0.86, 0.92, 0, 0.36, () => { el(0, 0.4, 0.34, 0.6, CREAM, 0.09); bp(); X.arc(0, 0.1, 0.72, PI, 0); X.closePath(); fo(s < 0 ? '#ffb347' : '#c99cf0', 0.09); shut(-0.13, 0.42, 0.09); shut(0.13, 0.42, 0.09); el(0, 0.64, 0.09, 0.07 + 0.05 * beat, MOUTH, 0.05); });
    bp(); X.moveTo(-0.38, 0); X.quadraticCurveTo(-0.52, 0.9, -0.6, 1.4); X.lineTo(0.6, 1.4); X.quadraticCurveTo(0.52, 0.9, 0.38, 0); X.closePath(); fo(CREAM);
    limb(CREAM, 0.13, 0.44, 0.76, 0.8, 0.7, 0.74, 0.34 - 0.08 * beat);
    at(0.74, 0.32 - 0.08 * beat, -0.5 + 0.35 * beat, 1, () => { line(INK, 0.11, 0, 0.12, 0, -0.6); line('#a8713d', 0.055, 0, 0.12, 0, -0.6); line('#a8713d', 0.045, 0, -0.3, 0.12, -0.42); el(0.15, -0.46, 0.07, 0.05, '#8ed06a', 0.03, -0.6); });
    at(0, -0.04, 0.04 * beat, 1, () => {
      bp(); X.moveTo(-0.96, 0.08); X.bezierCurveTo(-0.96, -1.15, 0.96, -1.15, 0.96, 0.08); X.quadraticCurveTo(0, 0.34, -0.96, 0.08); X.closePath(); fo('#e8483f');
      el(-0.5, -0.36, 0.17, 0.15, '#ffffff', 0); el(0.12, -0.58, 0.19, 0.14, '#ffffff', 0); el(0.6, -0.22, 0.14, 0.13, '#ffffff', 0); el(-0.1, -0.14, 0.12, 0.09, '#ffffff', 0); el(-0.78, -0.04, 0.08, 0.07, '#ffffff', 0);
    });
    if (M.happy && M.talk < 0.05) { shut(-0.18, 0.42, 0.11); shut(0.18, 0.42, 0.11); } else eyes(0, 0.4, 0.18, 0.12);
    cheeks(0, 0.56, 0.32, 0.09); mouth(0, 0.62, 0.26);
    poly('#2a2550', 0.045, 0, 0.98, -0.26, 0.84, -0.26, 1.12); poly('#2a2550', 0.045, 0, 0.98, 0.26, 0.84, 0.26, 1.12); el(0, 0.98, 0.07, 0.08, '#4b437f', 0.04);
  },
  // Nobody at all, and a warm pot of tea.
  picnic() {
    X.setLineDash([0.09, 0.09]); X.lineDashOffset = -M.t * 0.06;
    X.globalAlpha = 0.8; bp(); X.arc(0, -0.42, 0.42, 0, TAU); ink(0.045, '#ffffff'); bp(); X.moveTo(-0.68, 0.72); X.quadraticCurveTo(-0.62, 0.08, 0, 0.06); X.quadraticCurveTo(0.62, 0.08, 0.68, 0.72); ink(0.045, '#ffffff');
    X.setLineDash([]); X.globalAlpha = 1; word('?', 0, -0.42, 0.56 + 0.04 * sin(M.t * 2), '#ffffff', 0.08 * sin(M.t * 1.3));
    // the blanket
    poly('#ffffff', 0.05, -1.02, 1.3, -0.74, 0.62, 0.74, 0.62, 1.02, 1.3);
    X.save(); X.clip(); for (let i = 0; i < 9; i++) for (let j = 0; j < 4; j++) if ((i + j) & 1) { X.fillStyle = '#ff6f61'; const w = 0.2 + j * 0.022; X.fillRect((i - 4.5) * w, 0.62 + j * 0.17, w, 0.17); } X.restore();
    // the basket
    bp(); X.arc(-0.42, 0.62, 0.3, PI, 0); ink(0.13); ink(0.05, '#a8713d'); box(-0.8, 0.58, 0.76, 0.42, 0.08, '#d59a55');
    for (let i = 0; i < 3; i++) line('#a8713d', 0.03, -0.76, 0.69 + i * 0.1, -0.08, 0.69 + i * 0.1);
    // a cup of tea
    for (let i = 0; i < 2; i++) { const q = frac(M.t * 0.4 + i * 0.5); X.globalAlpha = 0.8 * sin(q * PI); bp(); X.moveTo(0.42 + i * 0.13, 0.62 - q * 0.36); X.quadraticCurveTo(0.5 + i * 0.13, 0.54 - q * 0.36, 0.42 + i * 0.13, 0.44 - q * 0.36); ink(0.045, '#ffffff'); } X.globalAlpha = 1;
    bp(); X.arc(0.72, 0.84, 0.11, 0, TAU); ink(0.12); ink(0.05, '#9fd8ff'); bp(); X.moveTo(0.26, 0.68); X.lineTo(0.72, 0.68); X.quadraticCurveTo(0.7, 1.02, 0.49, 1.02); X.quadraticCurveTo(0.28, 1.02, 0.26, 0.68); X.closePath(); fo('#9fd8ff'); el(0.49, 0.69, 0.22, 0.05, '#b06a34', 0.035); el(0.49, 1.07, 0.34, 0.06, '#ffffff', 0.04);
  },
  // Captain Haddock-Ish and most of his crew.
  wreck() {
    for (let i = 0; i < 4; i++) { const q = frac(M.t * 0.25 + i * 0.27); X.globalAlpha = 0.8 * sin(q * PI); bp(); X.arc(-0.8 + i * 0.52 + sin(q * 9) * 0.05, 1 - q * 2, 0.05 + 0.03 * (i & 1), 0, TAU); ink(0.03, '#e8fbff'); } X.globalAlpha = 1;
    const w = sin(M.t * 5) * 0.12;
    at(-0.82, 0.84, w * 0.6, 0.3, () => { poly('#ffd34d', 0.1, 0.8, 0, 1.4, -0.5, 1.4, 0.5); el(0, 0, 0.95, 0.6, '#ffd34d', 0.1); dot(-0.45, -0.1, 0.13, INK); });
    at(0.84, 0.42, -w * 0.6, 0.24, () => { poly('#9ff3ff', 0.12, -0.8, 0, -1.4, -0.5, -1.4, 0.5); el(0, 0, 0.95, 0.6, '#9ff3ff', 0.12); dot(0.45, -0.1, 0.14, INK); });
    // seen from the front: a round fish with a fin on each side
    for (const s of [-1, 1]) at(s * 0.62, 0.46, s * (0.35 + w * 2.4), 1, () => { bp(); X.moveTo(0, -0.14); X.quadraticCurveTo(s * 0.5, -0.24, s * 0.46, 0.1); X.quadraticCurveTo(s * 0.4, 0.34, 0, 0.18); X.closePath(); fo('#ff9a3d'); });
    el(0, 0.38, 0.74, 0.78, '#ff8a3d'); el(0, 0.66, 0.5, 0.42, '#ffd9a0', 0);
    for (const s of [-1, 1]) { bp(); X.arc(s * 0.46, 0.46, 0.16, s > 0 ? -1.1 : PI - 1.1 + 0.6, s > 0 ? 0.5 : PI + 1.1); ink(0.035, '#d8641e'); }
    eyes(0, 0.18, 0.34, 0.23); bp();
    const o = 0.1 + 0.08 * max(M.talk, 0.35 + 0.35 * sin(M.t * 2.2)); el(0, 0.66, 0.2, o + 0.05, '#ff6f61', 0.05); el(0, 0.66, 0.1, o * 0.7, MOUTH, 0);
    // the captain's hat, a little too big
    at(0, -0.36, 0.07, 1, () => { bp(); X.moveTo(-0.72, 0.08); X.quadraticCurveTo(-0.84, -0.54, -0.3, -0.5); X.quadraticCurveTo(0, -0.7, 0.3, -0.5); X.quadraticCurveTo(0.84, -0.54, 0.72, 0.08); X.closePath(); fo('#ffffff'); box(-0.62, -0.06, 1.24, 0.2, 0.05, '#27407c'); bp(); X.ellipse(0, 0.16, 0.6, 0.13, 0, 0, PI); X.closePath(); fo('#1c2648'); star(0, -0.27, 0.16, GOLD, 0.035); });
  },
  // Small Crab: in the bottle until somebody lets it out.
  bottle() {
    const out = M.happy, wv = sin(M.t * 5) * 0.25;
    const crab = () => {
      for (const s of [-1, 1]) for (let i = 0; i < 3; i++) limb('#e8483f', 0.07, s * 0.3, 0.3 + i * 0.1, s * (0.58 + i * 0.03), 0.22 + i * 0.14, s * 0.62, 0.5 + i * 0.11);
      limb('#e8483f', 0.12, 0.34, 0.12, 0.62, 0.1, 0.62, -0.22);
      at(0.62, -0.3, wv, 1, () => { bp(); X.arc(0, -0.1, 0.24, -PI * 0.42, PI * 1.4); X.lineTo(0.02, -0.12); X.closePath(); fo('#ff6b5a'); });
      limb('#e8483f', 0.12, -0.34, 0.12, -0.6, 0.12, -0.58, 0.02);
      at(-0.58, -0.06, -0.3, 1, () => { bp(); X.arc(0, -0.08, 0.2, -PI * 0.42, PI * 1.4); X.lineTo(0.02, -0.1); X.closePath(); fo('#ff6b5a'); });
      el(0, 0.26, 0.5, 0.36, '#ff6b5a'); el(0, 0.4, 0.3, 0.14, '#ffc2a8', 0);
      for (const s of [-1, 1]) line(INK, 0.13, s * 0.18, 0, s * 0.2, -0.2), line('#ff6b5a', 0.06, s * 0.18, 0, s * 0.2, -0.2);
      eyes(0, -0.27, 0.2, 0.15); mouth(0, 0.24, 0.24); cheeks(0, 0.22, 0.32, 0.07);
    };
    if (out) {
      at(-0.62, 0.86, -1.2, 0.62, () => { bottle(false); X.globalAlpha = 1; });
      at(0.08, 0.36 + abs(sin(M.t * 4)) * -0.06, 0, 1.12, crab);
      if (/pearl/i.test(M.text)) { el(0.76, -0.62, 0.17, 0.17, '#fff4fb', 0.045); el(0.71, -0.68, 0.05, 0.05, '#ffffff', 0); star(0.94, -0.84, 0.1, '#fff6b0', 0, 4, 0.25); }
    } else at(0, sin(M.t * 1.7) * 0.05, sin(M.t * 1.3) * 0.07, 1, () => { bottle(true, () => at(0, 0.38, 0, 0.94, crab)); });
    X.globalAlpha = 0.85; bp(); X.moveTo(-1.3, 1.4); for (let i = 0; i <= 12; i++) X.lineTo(-1.2 + i * 0.2, 1.02 + 0.05 * sin(i * 1.5 + M.t * 2)); X.lineTo(1.3, 1.4); X.closePath(); fo('#3f9fd8', 0.045); X.globalAlpha = 1;
  },
  // A Sensible Octopus: glasses, bow tie, eight hands.
  plug() {
    const w = sin(M.t * 2) * 0.07;
    for (const s of [-1, 1]) { limb('#e8705c', 0.2, s * 0.3, 0.72, s * 0.86, 0.9 + w * s, s * 0.98, 0.42 + w); limb('#e8705c', 0.2, s * 0.22, 0.84, s * 0.56, 1.24, s * 0.96, 1.02 - w); limb('#e8705c', 0.2, s * 0.12, 0.86, s * 0.2, 1.2, s * 0.42, 1.34); for (let i = 0; i < 3; i++) dot(s * (0.7 + i * 0.09), 0.82 - i * 0.12 + w, 0.032, '#ffd8cc'); }
    bp(); X.moveTo(-0.5, 0.76); X.bezierCurveTo(-1.02, -0.2, -0.8, -1.02, 0, -1.02); X.bezierCurveTo(0.8, -1.02, 1.02, -0.2, 0.5, 0.76); X.quadraticCurveTo(0, 0.98, -0.5, 0.76); X.closePath(); fo('#ff8f7a');
    el(-0.34, -0.66, 0.16, 0.1, '#ffc4b4', 0, -0.5); el(0.5, -0.4, 0.07, 0.08, '#e8705c', 0); el(0.38, -0.62, 0.05, 0.05, '#e8705c', 0);
    eyes(0, 0.02, 0.3, 0.2);
    for (const s of [-1, 1]) { bp(); X.arc(s * 0.3, 0.03, 0.29, 0, TAU); ink(0.075); ink(0.035, '#3d4a78'); } line(INK, 0.07, -0.05, 0, 0.05, 0);
    mouth(0, 0.42, 0.26);
    poly('#5ad1ff', 0.045, 0, 0.74, -0.3, 0.58, -0.3, 0.9); poly('#5ad1ff', 0.045, 0, 0.74, 0.3, 0.58, 0.3, 0.9); el(0, 0.74, 0.08, 0.09, '#3fa8e0', 0.04);
    if (M.happy) at(0.9, 0.3 + w, 0, 1, () => { bp(); X.moveTo(-0.02, 0); X.lineTo(-0.02, -0.3); ink(0.12); ink(0.05, '#c9d3e6'); el(-0.02, -0.02, 0.16, 0.08, '#e7ecf6'); });
  },
  // Baker Unit 7: two hundred years of bread.
  bakery() {
    for (const [x, y, k] of [[-0.88, -0.56, 1], [0.9, -0.5, 1.1], [0.92, -0.06, 0.9], [-0.92, -0.1, 0.9]]) { line('#7a4e2c', 0.06, x - 0.26, y + 0.16, x + 0.26, y + 0.16); el(x, y, 0.22 * k, 0.14 * k, '#e2a457', 0.045); line('#b8752f', 0.03, x - 0.07, y - 0.07, x - 0.03, y + 0.05); line('#b8752f', 0.03, x + 0.05, y - 0.08, x + 0.09, y + 0.04); }
    box(-0.56, 0.6, 1.12, 0.9, 0.16, '#c9d3e6'); box(-0.42, 0.7, 0.84, 0.8, 0.1, '#ffffff'); el(0, 1.02, 0.1, 0.1, GOLD, 0.04);
    limb('#9aa8c4', 0.13, -0.56, 0.84, -0.86, 0.94, -0.6, 1.12); limb('#9aa8c4', 0.13, 0.56, 0.84, 0.92, 0.8, 0.7, 0.98);
    at(0, 1.1, 0.02 * sin(M.t * 3), 1, () => { el(0, 0, 0.62, 0.17, '#e9ad5f'); for (let i = -2; i < 3; i++) line('#b8752f', 0.04, i * 0.2 - 0.04, -0.09, i * 0.2 + 0.05, 0.07); });
    box(-0.12, 0.44, 0.24, 0.2, 0.04, '#8794ae'); box(-0.64, -0.36, 1.28, 0.84, 0.2, '#dfe6f3'); box(-0.5, -0.24, 1, 0.6, 0.14, '#16324a', 0.045);
    // the face is a screen
    const g = M.angry ? '#ff7a66' : '#8ff7d2';
    if (M.blink) for (const s of [-1, 1]) line(g, 0.06, s * 0.24 - 0.1, -0.02, s * 0.24 + 0.1, -0.02);
    else for (const s of [-1, 1]) { if (M.happy) { bp(); X.arc(s * 0.24, 0.03, 0.12, PI, 0); ink(0.07, g); } else el(s * 0.24, -0.02, 0.09, 0.12, g, 0); }
    bp(); if (M.talk > 0.05) { for (let i = -3; i <= 3; i++) X.lineTo(i * 0.06, 0.2 + (i & 1 ? 1 : -1) * 0.07 * M.talk); } else { X.moveTo(-0.14, 0.18); X.quadraticCurveTo(0, 0.3, 0.14, 0.18); } ink(0.05, g);
    if (M.happy) { const q = frac(M.t * 0.7); el(0.42, 0.02 + q * 0.3, 0.035, 0.05, '#5b6a86', 0); }
    for (const s of [-1, 1]) { el(s * 0.68, 0.06, 0.08, 0.14, '#9aa8c4', 0.045); dot(s * 0.68, 0.06, 0.035, sin(M.t * 6 + s) > 0 ? '#ff7a66' : '#ffd34d'); }
    at(0.02, -0.38, 0.06, 1, () => { bp(); X.moveTo(-0.38, 0); X.lineTo(-0.42, -0.2); X.bezierCurveTo(-0.84, -0.32, -0.56, -0.78, -0.24, -0.6); X.bezierCurveTo(-0.1, -0.9, 0.24, -0.86, 0.28, -0.6); X.bezierCurveTo(0.66, -0.74, 0.8, -0.28, 0.42, -0.2); X.lineTo(0.38, 0); X.closePath(); fo('#ffffff'); line('#cfd6e6', 0.035, -0.14, -0.2, -0.16, -0.42); line('#cfd6e6', 0.035, 0.14, -0.2, 0.18, -0.42); });
  },
  // A Lizard in a Waistcoat, with the starting bell.
  derby() {
    const roll = M.t * 1.4, G = '#6cc25a', D = '#4a9a3c';
    at(-0.86, 0.96, roll, 0.22, () => weed());
    // a long tail with a curl in it, then the waistcoat
    bp(); X.moveTo(0.3, 1.3); X.bezierCurveTo(1.2, 1.34, 1.16, 0.56, 0.86, 0.6); X.bezierCurveTo(0.66, 0.66, 0.76, 0.9, 0.9, 0.84); ink(0.24); ink(0.14, G);
    bp(); X.moveTo(-0.56, 1.4); X.quadraticCurveTo(-0.54, 0.66, -0.22, 0.58); X.lineTo(0.22, 0.58); X.quadraticCurveTo(0.54, 0.66, 0.56, 1.4); X.closePath(); fo(G);
    poly('#8a4fc0', 0.05, -0.46, 0.7, -0.12, 0.6, 0, 1, 0.12, 0.6, 0.46, 0.7, 0.52, 1.4, -0.52, 1.4); poly('#ffffff', 0.04, -0.13, 0.58, 0.13, 0.58, 0, 0.96); poly('#ff6f61', 0.035, 0, 0.72, -0.15, 0.63, -0.15, 0.81); poly('#ff6f61', 0.035, 0, 0.72, 0.15, 0.63, 0.15, 0.81); for (let i = 0; i < 3; i++) dot(0.05, 1.07 + i * 0.12, 0.03, GOLD);
    bp(); X.arc(-0.22, 1.12, 0.18, 0.2, 2.4); ink(0.03, GOLD);
    limb(G, 0.13, -0.48, 0.9, -0.9, 0.7, -0.8, 0.24);
    at(-0.8, 0.12, 0.4 * sin(M.t * 9) * (M.talk || M.happy ? 1 : 0.2), 1, () => { line(INK, 0.1, 0, 0.1, 0, -0.06); bp(); X.moveTo(-0.18, -0.08); X.quadraticCurveTo(-0.15, -0.42, 0, -0.44); X.quadraticCurveTo(0.15, -0.42, 0.18, -0.08); X.closePath(); fo(GOLD); el(0, -0.06, 0.05, 0.05, '#c99a3e', 0.03); });
    // a row of soft spikes, a narrow head, and a long snout that ends nearer to you than the rest of it
    for (let i = -2; i <= 2; i++) at(i * 0.2, -0.62 + abs(i) * abs(i) * 0.045, i * 0.3, 1, () => poly('#ffb347', 0.045, -0.13, 0.12, 0, -0.32 + abs(i) * 0.05, 0.13, 0.12));
    bp(); X.moveTo(0, -0.7); X.bezierCurveTo(0.5, -0.7, 0.66, -0.4, 0.58, -0.08); X.bezierCurveTo(0.54, 0.2, 0.44, 0.6, 0, 0.62); X.bezierCurveTo(-0.44, 0.6, -0.54, 0.2, -0.58, -0.08); X.bezierCurveTo(-0.66, -0.4, -0.5, -0.7, 0, -0.7); X.closePath(); fo(G);
    for (const [x, y, q] of [[0, -0.52, 0.09], [-0.2, -0.44, 0.06], [0.2, -0.44, 0.06], [-0.46, 0.06, 0.05], [0.47, 0.03, 0.05]]) el(x, y, q, q * 0.75, D, 0);
    for (const q of [-1, 1]) { el(q * 0.42, -0.2, 0.25, 0.25, '#8ad677'); } eyes(0, -0.2, 0.42, 0.17);
    el(0, 0.26, 0.42, 0.3, '#8ad677', 0.045); el(-0.12, 0.12, 0.035, 0.05, INK, 0, 0.3); el(0.12, 0.12, 0.035, 0.05, INK, 0, -0.3);
    if (M.talk > 0.05) { bp(); X.moveTo(-0.34, 0.3); X.quadraticCurveTo(0, 0.4, 0.34, 0.3); X.quadraticCurveTo(0, 0.38 + 0.34 * M.talk, -0.34, 0.3); fo(MOUTH, 0.045); } else { bp(); X.moveTo(-0.38, 0.25); X.quadraticCurveTo(0, 0.5, 0.38, 0.25); ink(0.055); if (frac(M.t / 2.6) < 0.16) { line(INK, 0.09, 0.1, 0.38, 0.2, 0.58); line(TONGUE, 0.05, 0.1, 0.38, 0.2, 0.58, 0.16, 0.68); line(TONGUE, 0.05, 0.2, 0.58, 0.29, 0.65); } }
  },
  // The Echo: a hole that is trying to read.
  echo() {
    noise(0, -0.12, 0.9, -PI * 0.85, -PI * 0.15, '#ffe7b8');
    el(0, 0.3, 1.02, 0.78, '#c98f4e'); el(0, 0.34, 0.86, 0.63, '#8a5a30', 0.04); el(0, 0.4, 0.74, 0.52, '#1d1430', 0);
    el(-0.8, 0.86, 0.2, 0.13, '#b57f43', 0.045); el(0.74, 0.96, 0.26, 0.15, '#b57f43', 0.045);
    const b = M.blink ? 0.02 : 0.13;
    for (const s of [-1, 1]) { el(s * 0.25, 0.2, 0.15, b, '#ffe27a', 0); if (!M.blink) dot(s * 0.25 + sin(M.t * 1.1) * 0.05, 0.24, 0.065, '#1d1430'); bp(); X.arc(s * 0.25, 0.2, 0.21, 0, TAU); ink(0.035, '#fff6df'); } line('#fff6df', 0.035, -0.05, 0.18, 0.05, 0.18);
    if (M.happy || M.talk > 0.05) { bp(); X.moveTo(-0.22, 0.46); X.quadraticCurveTo(0, 0.62 + 0.24 * M.talk, 0.22, 0.46); X.closePath(); fill('#ffe27a'); }
    // two hands of shadow and a book
    at(0, 0.98, 0.03 * sin(M.t * 1.2), 1, () => { poly('#ff6f61', 0.05, -0.56, -0.26, 0, -0.16, 0.56, -0.26, 0.56, 0.2, 0, 0.3, -0.56, 0.2); line(INK, 0.05, 0, -0.16, 0, 0.3); star(-0.28, 0, 0.1, GOLD, 0); word('SHH!', 0.29, 0.02, 0.19, CREAM, -0.16); for (const s of [-1, 1]) el(s * 0.6, 0.02, 0.1, 0.13, '#3a2a5c', 0.045); });
  },
  // Speaker Flipper calls for order.
  penguins() {
    for (const [x, k] of [[-0.86, 0.34], [0.86, 0.34], [-0.52, 0.26], [0.54, 0.26]]) at(x, 0.62 - (k < 0.3 ? 0.18 : 0) - abs(sin(M.t * 4 + x * 5)) * 0.05, 0, k, () => { el(0, 0.6, 0.72, 1, '#3b4a72', 0.1); el(0, 0.76, 0.46, 0.72, '#ffffff', 0); dot(-0.2, 0.06, 0.1, '#ffffff'); dot(0.2, 0.06, 0.1, '#ffffff'); dot(-0.18, 0.08, 0.06, INK); dot(0.18, 0.08, 0.06, INK); poly('#ffb02e', 0.06, -0.14, 0.24, 0.14, 0.24, 0, 0.42); });
    el(0, 0.62, 0.7, 0.92, '#2b3659'); el(0, 0.84, 0.48, 0.72, '#ffffff', 0); el(-0.2, 0.2, 0.3, 0.34, '#ffffff', 0); el(0.2, 0.2, 0.3, 0.34, '#ffffff', 0);
    eyes(0, 0.14, 0.22, 0.15); cheeks(0, 0.4, 0.38, 0.09);
    const o = 0.06 + 0.16 * M.talk; poly('#ff9a2e', 0.045, -0.2, 0.34, 0.2, 0.34, 0, 0.44 + o + 0.04); poly('#ffb84d', 0.045, -0.22, 0.32, 0, 0.24, 0.22, 0.32, 0, 0.42);
    // the wig of office
    for (let j = 0; j < 4; j++) for (const s of [-1, 1]) el(s * (0.6 + 0.02 * j), -0.18 + j * 0.2, 0.16, 0.12, '#f3ecdc', 0.04);
    bp(); X.moveTo(-0.62, -0.1); X.bezierCurveTo(-0.7, -0.86, 0.7, -0.86, 0.62, -0.1); X.quadraticCurveTo(0, -0.36, -0.62, -0.1); X.closePath(); fo('#f3ecdc'); line('#cfc3a6', 0.035, 0, -0.64, 0, -0.26); for (const s of [-1, 1]) { bp(); X.arc(s * 0.3, -0.42, 0.13, 0, TAU); ink(0.03, '#cfc3a6'); }
    // and the hammer
    const h = M.talk > 0.05 || M.happy ? abs(sin(M.t * 6)) : 0.6; limb('#2b3659', 0.2, 0.6, 0.62, 0.9, 0.66, 0.8, 0.98 - 0.3 * h);
    at(0.8, 0.94 - 0.3 * h, -0.9 + 0.9 * (1 - h), 1, () => { line(INK, 0.12, 0, 0.06, 0, -0.34); line('#a8713d', 0.06, 0, 0.06, 0, -0.34); box(-0.2, -0.5, 0.4, 0.2, 0.05, '#c98f4e'); });
  },
  // Captain Icicle, halfway through a word, until he has finished it.
  icecube() {
    const free = /awake|BOTTOMS/.test(M.text), sh = free ? sin(M.t * 60) * 0.02 : 0;
    at(sh, 0.06, 0, 1, () => {
      bp(); X.moveTo(-0.72, 1.4); X.quadraticCurveTo(-0.7, 0.72, 0, 0.7); X.quadraticCurveTo(0.7, 0.72, 0.72, 1.4); X.closePath(); fo('#b23a48'); line(GOLD, 0.05, 0, 0.74, 0, 1.3);
      el(0, 0.2, 0.54, 0.56, '#f0b48c'); bp(); X.moveTo(-0.52, 0.28); X.quadraticCurveTo(-0.5, 1, 0, 1.04); X.quadraticCurveTo(0.5, 1, 0.52, 0.28); X.quadraticCurveTo(0.3, 0.36, 0, 0.36); X.quadraticCurveTo(-0.3, 0.36, -0.52, 0.28); X.closePath(); fo('#dfe8f5');
      el(0, 0.6, 0.23, free ? 0.2 + 0.05 * sin(M.t * 20) : 0.19, MOUTH, 0.05); el(0, 0.7, 0.13, 0.07, TONGUE, 0);
      const k = M.blink; M.blink = false; const a = M.angry; M.angry = true; eye(-0.2, 0.12, 0.14, -1); M.angry = a; M.blink = k; box(0.06, 0, 0.3, 0.24, 0.08, '#1c1a2e', 0.03); line('#1c1a2e', 0.045, -0.5, -0.06, 0.5, 0.06); el(0, 0.3, 0.1, 0.08, '#e88f72', 0.04);
      bp(); X.moveTo(-0.92, -0.18); X.quadraticCurveTo(-0.3, -0.96, 0, -0.86); X.quadraticCurveTo(0.3, -0.96, 0.92, -0.18); X.quadraticCurveTo(0, -0.42, -0.92, -0.18); X.closePath(); fo('#27304f'); el(0, -0.54, 0.13, 0.12, '#ffffff', 0); box(-0.07, -0.46, 0.14, 0.09, 0.02, '#ffffff', 0); dot(-0.05, -0.55, 0.033, INK); dot(0.05, -0.55, 0.033, INK);
      if (!free && /moustache/i.test(M.text) && M.happy) { bp(); X.moveTo(0, 0.36); X.bezierCurveTo(-0.2, 0.26, -0.44, 0.52, -0.62, 0.22); X.bezierCurveTo(-0.6, 0.6, -0.2, 0.6, 0, 0.42); X.bezierCurveTo(0.2, 0.6, 0.6, 0.6, 0.62, 0.22); X.bezierCurveTo(0.44, 0.52, 0.2, 0.26, 0, 0.36); fill('#1c1a2e'); }
    });
    if (free) { for (let i = 0; i < 5; i++) { const q = frac(M.t * 0.9 + i * 0.21), a = -PI + i * 0.78; X.globalAlpha = 1 - q; at(cos(a) * (0.7 + q * 0.5), 0.1 + sin(a) * (0.7 + q * 0.5), q * 5, 0.12, () => poly('#d8f4ff', 0.12, -1, -0.6, 0.4, -1, 1, 0.5, -0.4, 1)); } X.globalAlpha = 1; return; }
    // the cube around him
    bp(); X.roundRect(-0.98, -0.92, 1.96, 2.4, 0.16); X.fillStyle = 'rgba(170,225,255,0.38)'; X.fill(); ink(0.06, '#ffffff'); bp(); X.roundRect(-0.94, -0.88, 1.88, 2.4, 0.14); ink(0.03, 'rgba(120,180,225,0.8)');
    X.globalAlpha = 0.6; line('#ffffff', 0.12, -0.8, -0.3, -0.38, -0.78); line('#ffffff', 0.05, -0.8, -0.04, -0.12, -0.78); line('#ffffff', 0.07, 0.62, 1.1, 0.86, 0.8); X.globalAlpha = 1;
    const q = frac(M.t / 2.2); if (q < 0.4) star(-0.66 + 0.02, -0.56, sin((q / 0.4) * PI) * 0.17, '#ffffff', 0, 4, 0.2);
  },
  // Professor Sprinkle, after the last one went off.
  geyser() {
    // the fountain behind her
    const g = frac(M.t / 3); at(0.72, 0.9, 0, 1, () => { if (g < 0.5) { const h = sin((g / 0.5) * PI); bp(); X.moveTo(-0.12, 0.3); X.quadraticCurveTo(-0.1, -0.6 * h, -0.2, -1.2 * h); X.quadraticCurveTo(0, -1.7 * h - 0.05, 0.2, -1.2 * h); X.quadraticCurveTo(0.1, -0.6 * h, 0.12, 0.3); X.closePath(); fo('#ffb3d1', 0.045); } el(0, 0.34, 0.36, 0.13, '#ffffff', 0.045); });
    bp(); X.moveTo(-0.66, 1.4); X.quadraticCurveTo(-0.62, 0.72, -0.2, 0.66); X.lineTo(0.2, 0.66); X.quadraticCurveTo(0.62, 0.72, 0.66, 1.4); X.closePath(); fo('#ffffff'); line(INK, 0.04, 0, 0.7, 0, 1.4); dot(0.09, 0.98, 0.03, INK); dot(0.09, 1.14, 0.03, INK);
    for (const s of [-1, 1]) at(s * 0.5, -0.4, s * (0.34 + 0.05 * sin(M.t * 1.6)), 1, () => { el(0, -0.34, 0.19, 0.5, '#ffb6d9'); el(0, -0.32, 0.09, 0.36, '#ff8fc0', 0); });
    el(0, 0.08, 0.72, 0.64, '#ffb6d9'); el(0, 0.34, 0.32, 0.24, '#fff0fb', 0);
    // round goggles
    line(INK, 0.17, -0.7, -0.02, 0.7, -0.02); line('#6a3aa8', 0.09, -0.68, -0.02, 0.68, -0.02);
    for (const s of [-1, 1]) { el(s * 0.27, -0.02, 0.26, 0.26, '#c9f4ff'); } eyes(0, -0.01, 0.27, 0.15); for (const s of [-1, 1]) { bp(); X.arc(s * 0.27, -0.02, 0.26, 0, TAU); ink(0.09); ink(0.05, '#8a4fc0'); line('rgba(255,255,255,0.8)', 0.035, s * 0.27 - 0.13, -0.1, s * 0.27 - 0.06, -0.18); }
    el(0, 0.25, 0.08, 0.06, '#d8508f', 0.035); mouth(0, 0.38, 0.22); cheeks(0, 0.26, 0.48, 0.1);
    // ice cream, exactly where it landed
    bp(); X.moveTo(-0.46, -0.4); X.bezierCurveTo(-0.52, -1, 0.5, -1.06, 0.46, -0.42); X.quadraticCurveTo(0.42, -0.2, 0.3, -0.4); X.quadraticCurveTo(0.16, -0.16, 0.02, -0.42); X.quadraticCurveTo(-0.12, -0.26, -0.24, -0.42); X.quadraticCurveTo(-0.4, -0.2, -0.46, -0.4); X.closePath(); fo('#fff0c8');
    for (const [x, y, a, col] of [[-0.24, -0.6, 0.5, '#7fd8ff'], [0.02, -0.72, -0.4, '#fff27a'], [0.24, -0.58, 0.9, '#8dffa8'], [0.04, -0.52, 1.4, '#ffffff']]) at(x, y, a, 1, () => box(-0.06, -0.018, 0.12, 0.036, 0.018, col, 0)); at(0.24, -0.88, 0.5, 1, () => poly('#e2a457', 0.045, -0.15, 0.1, 0.15, 0.1, 0, -0.42));
    // the notebook
    at(-0.66, 0.98, 0.16, 1, () => { box(-0.24, -0.26, 0.48, 0.54, 0.05, '#ffe9a8'); word('PLOP', 0, -0.03, 0.17); line(INK, 0.025, -0.17, 0.09, 0.17, 0.09); line(INK, 0.025, -0.17, 0.14, 0.17, 0.14); el(0.24, 0.12, 0.1, 0.12, '#ffb6d9', 0.045); });
  },
  // The Volcano: HIC. In between it holds its breath.
  volcano() {
    const q = M.happy ? 0 : frac(M.t / 2.4), hic = q > 0.86 ? sin(((q - 0.86) / 0.14) * PI) : 0, u = frac(M.t / 2.4 - 0.9);
    X.save(); X.translate(0, 1.3); X.scale(1 - hic * 0.05, 1 + hic * 0.09); X.translate(0, -1.3);
    // smoke, then the lump of gold that every hiccup throws
    for (let i = 0; i < 3; i++) { const s = frac(M.t * 0.3 + i / 3); X.globalAlpha = (1 - s) * 0.75; dot(0.1 * sin(i * 2 + s * 4), -0.74 - s * 0.5, 0.1 + s * 0.14, '#cbb8c4'); } X.globalAlpha = 1;
    if (!M.happy && u < 0.7) { const v = u / 0.7, y = -0.7 - 4 * 0.42 * v * (1 - v); at(0.34 * v, y, v * 6, 1, () => poly(GOLD, 0.045, -0.13, 0.02, -0.06, -0.12, 0.1, -0.1, 0.14, 0.05, 0.02, 0.13)); }
    bp(); X.moveTo(-1.12, 1.4); X.bezierCurveTo(-0.72, 0.7, -0.56, -0.1, -0.4, -0.6); X.quadraticCurveTo(0, -0.74, 0.4, -0.6); X.bezierCurveTo(0.56, -0.1, 0.72, 0.7, 1.12, 1.4); X.closePath(); fo('#8a4a42');
    bp(); X.moveTo(-0.4, -0.6); X.quadraticCurveTo(0, -0.74, 0.4, -0.6); X.quadraticCurveTo(0.44, -0.36, 0.34, -0.3); X.quadraticCurveTo(0.26, -0.24, 0.24, -0.42); X.quadraticCurveTo(0.12, -0.4, 0.1, -0.12); X.quadraticCurveTo(0.02, -0.02, -0.04, -0.14); X.quadraticCurveTo(-0.08, -0.44, -0.2, -0.4); X.quadraticCurveTo(-0.24, -0.12, -0.36, -0.2); X.quadraticCurveTo(-0.46, -0.3, -0.4, -0.6); X.closePath(); fo('#ff7a2e'); el(0, -0.6, 0.38, 0.08, '#ffd34d', 0.045);
    eyes(0, 0.28, 0.26, 0.2); cheeks(0, 0.52, 0.46, 0.13);
    if (hic > 0.05) el(0, 0.66, 0.12, 0.06 + 0.16 * hic, MOUTH, 0.05); else if (M.talk < 0.05 && !M.happy) { bp(); X.moveTo(-0.16, 0.66); X.quadraticCurveTo(-0.08, 0.58, 0, 0.66); X.quadraticCurveTo(0.08, 0.74, 0.16, 0.66); ink(0.055); } else mouth(0, 0.62, 0.3);
    X.restore();
    if (hic > 0.1) word('HIC!', 0.74, -0.34, 0.34, '#fff27a', 0.2);
  },
  // Mrs. Cinders with a peg in her teeth and thirty-nine socks to go.
  laundry() {
    bp(); X.moveTo(-1.2, -0.72); X.quadraticCurveTo(0, -0.5, 1.2, -0.76); ink(0.045, '#fff0d8');
    for (const [x, y, c1, c2] of [[-0.9, -0.66, '#7fd8ff', '#ffffff'], [0.9, -0.7, '#ffe27a', '#ff6f61']]) at(x, y, 0.09 * sin(M.t * 2 + x), 0.62, () => { sock(c1, c2); box(-0.05, -0.12, 0.1, 0.2, 0.02, '#e2a457', 0.04); });
    // wings that fold away nicely when she is ironing
    for (const q of [-1, 1]) { bp(); X.moveTo(q * 0.4, 0.86); X.quadraticCurveTo(q * 0.62, 0.3, q * 1.1, 0.16); X.quadraticCurveTo(q * 1.02, 0.44, q * 1.12, 0.62); X.quadraticCurveTo(q * 0.9, 0.62, q * 0.9, 0.84); X.quadraticCurveTo(q * 0.7, 0.8, q * 0.56, 1.1); X.closePath(); fo('#ff9a5c'); line('#c9552e', 0.03, q * 0.5, 0.8, q * 1.02, 0.26); line('#c9552e', 0.03, q * 0.52, 0.86, q * 0.98, 0.58); }
    bp(); X.moveTo(-0.6, 1.4); X.quadraticCurveTo(-0.54, 0.72, 0, 0.66); X.quadraticCurveTo(0.54, 0.72, 0.6, 1.4); X.closePath(); fo('#e2553c'); bp(); X.moveTo(-0.42, 1.4); X.quadraticCurveTo(-0.44, 0.92, 0, 0.88); X.quadraticCurveTo(0.44, 0.92, 0.42, 1.4); X.closePath(); fo('#ffffff'); for (let i = 0; i < 3; i++) el(-0.2 + i * 0.2, 1.14, 0.05, 0.05, '#ff9ec4', 0);
    const R = '#e2553c';
    for (const q of [-1, 1]) { el(q * 0.36, -0.02, 0.32, 0.36, R); }
    el(0, 0, 0.56, 0.5, R); el(-0.36, 0.02, 0.26, 0.29, R, 0); el(0.36, 0.02, 0.26, 0.29, R, 0);
    // horns through a spotted headscarf
    for (const q of [-1, 1]) { bp(); X.moveTo(q * 0.2, -0.48); X.quadraticCurveTo(q * 0.34, -0.78, q * 0.6, -0.96); X.quadraticCurveTo(q * 0.66, -0.62, q * 0.44, -0.34); X.closePath(); fo('#ffe2ab'); line('#d9b070', 0.03, q * 0.32, -0.62, q * 0.48, -0.52); line('#d9b070', 0.03, q * 0.42, -0.75, q * 0.55, -0.67); }
    bp(); X.moveTo(-0.62, -0.12); X.bezierCurveTo(-0.6, -0.74, 0.6, -0.74, 0.62, -0.12); X.quadraticCurveTo(0, -0.42, -0.62, -0.12); X.closePath(); fo('#5ac8e8'); for (const [x, y] of [[-0.36, -0.36], [-0.12, -0.44], [0.12, -0.44], [0.36, -0.36]]) dot(x, y, 0.05, '#ffffff'); at(0, -0.6, 0, 1, () => { el(-0.13, -0.05, 0.13, 0.09, '#5ac8e8', 0.045, 0.5); el(0.13, -0.05, 0.13, 0.09, '#5ac8e8', 0.045, -0.5); el(0, -0.02, 0.06, 0.06, '#3fa8c8', 0.04); });
    // little gold glasses
    eyes(0, -0.04, 0.25, 0.15); for (const q of [-1, 1]) { bp(); X.arc(q * 0.25, -0.03, 0.22, 0, TAU); ink(0.075); ink(0.035, GOLD); } line(INK, 0.075, -0.05, -0.05, 0.05, -0.05); line(GOLD, 0.035, -0.05, -0.05, 0.05, -0.05);
    // the snout: two proud nostrils, and a tooth on each side
    bp(); X.moveTo(-0.36, 0.26); X.bezierCurveTo(-0.3, 0.1, 0.3, 0.1, 0.36, 0.26); X.bezierCurveTo(0.62, 0.36, 0.52, 0.72, 0, 0.72); X.bezierCurveTo(-0.52, 0.72, -0.62, 0.36, -0.36, 0.26); X.closePath(); fo('#f07a58');
    for (const q of [-1, 1]) { el(q * 0.2, 0.28, 0.1, 0.08, '#ff9a78', 0.04); el(q * 0.2, 0.29, 0.045, 0.035, '#8a2a18', 0); }
    bp(); if (M.talk > 0.05) { X.ellipse(0, 0.54, 0.26, 0.05 + 0.1 * M.talk, 0, 0, TAU); fo(MOUTH, 0.045); } else { X.moveTo(-0.36, 0.48); X.quadraticCurveTo(0, 0.68, 0.36, 0.48); ink(0.055); at(0.24, 0.6, 0.5, 1, () => box(-0.05, -0.1, 0.1, 0.22, 0.02, '#e2a457', 0.04)); } for (const q of [-1, 1]) poly('#ffffff', 0.03, q * 0.36, 0.48, q * 0.27, 0.52, q * 0.31, 0.62);
    for (let i = 0; i < 2; i++) { const q = frac(M.t * 0.5 + i * 0.5); X.globalAlpha = (1 - q) * 0.6; dot((i ? 0.2 : -0.2) + 0.04 * sin(q * 8), 0.22 - q * 0.34, 0.035 + q * 0.05, '#ffffff'); } X.globalAlpha = 1;
  },
  // Grumble: a whole planet, saying AAAAAH.
  tooth() {
    el(0, 0.12, 1.02, 1.02, '#a8483a'); X.save(); bp(); X.arc(0, 0.12, 1, 0, TAU); X.clip(); el(0.3, -0.1, 1.05, 1.05, 'rgba(255,140,90,0.28)', 0);
    line('#ff9a3d', 0.05, -0.95, -0.1, -0.7, -0.2, -0.62, -0.42, -0.4, -0.6); line('#ff9a3d', 0.05, 0.98, 0.2, 0.8, 0.02, 0.84, -0.24, 0.62, -0.5, 0.68, -0.7); line('#ff9a3d', 0.05, -0.8, 0.7, -0.66, 0.86, -0.4, 0.94); el(-0.6, 0.3, 0.12, 0.09, '#8a382e', 0); el(0.12, -0.62, 0.15, 0.09, '#8a382e', 0); X.restore();
    eyes(0, -0.24, 0.32, 0.2);
    if (!M.angry) for (const s of [-1, 1]) line(INK, 0.08, s * 0.16, -0.56, s * 0.48, -0.5 + 0.02 * sin(M.t * 3)); // worried brows
    const o = 0.3 + 0.05 * sin(M.t * 2.4) + 0.05 * M.talk; bp(); X.ellipse(0, 0.5, 0.52, o, 0, 0, TAU); fo('#4a1024', 0.055); X.save(); X.clip(); el(0, 0.5 + o * 0.9, 0.34, 0.18, TONGUE, 0.035);
    for (let i = -2; i <= 2; i++) { if (i === 1) continue; at(i * 0.2, 0.5 - o + 0.02 + abs(i) * 0.035, 0, 1, () => poly('#f4fbff', 0.035, -0.085, -0.06, 0.085, -0.06, 0.07, 0.12, 0, 0.2, -0.07, 0.12)); }
    for (let i = -1; i <= 1; i++) poly('#f4fbff', 0.035, i * 0.22 - 0.08, 0.56 + o, i * 0.22, 0.36 + o, i * 0.22 + 0.08, 0.56 + o); X.restore();
    // the wobbly one
    if (!M.happy) at(0.2, 0.24, 0.32 * sin(M.t * 5), 1, () => { poly('#9ff3ff', 0.04, -0.1, -0.06, 0.1, -0.06, 0.09, 0.14, 0, 0.27, -0.09, 0.14); line('#ffffff', 0.03, -0.04, 0, -0.04, 0.12); });
    else if (/POP|tooth/i.test(M.text)) at(0.78, -0.72 + 0.04 * sin(M.t * 3), 0.3, 1.3, () => { poly('#9ff3ff', 0.04, -0.1, -0.1, 0.1, -0.1, 0.09, 0.12, 0, 0.25, -0.09, 0.12); star(0.16, -0.16, 0.09, '#ffffff', 0, 4, 0.2); });
  },

  // ---- guests at the planets: not one of the locals
  // The Bridge Troll, on somebody else's bridge.
  troll() {
    bp(); X.moveTo(-0.98, 1.4); X.quadraticCurveTo(-0.96, 0.66, 0, 0.62); X.quadraticCurveTo(0.96, 0.66, 0.98, 1.4); X.closePath(); fo('#6c8f52'); poly('#a8713d', 0.05, -0.5, 0.7, -0.16, 0.66, 0.44, 1.4, 0, 1.4);
    for (const s of [-1, 1]) { bp(); X.moveTo(s * 0.6, 0); X.quadraticCurveTo(s * 1.1, -0.24, s * 1.06, 0.12); X.quadraticCurveTo(s * 0.86, 0.32, s * 0.6, 0.26); X.closePath(); fo('#86ad68'); }
    bp(); X.moveTo(-0.6, -0.3); X.quadraticCurveTo(-0.5, -0.72, 0, -0.72); X.quadraticCurveTo(0.5, -0.72, 0.6, -0.3); X.quadraticCurveTo(0.96, 0.56, 0.42, 0.78); X.quadraticCurveTo(0, 0.92, -0.42, 0.78); X.quadraticCurveTo(-0.96, 0.56, -0.6, -0.3); X.closePath(); fo('#86ad68');
    for (let i = -2; i <= 2; i++) limb('#3f5c34', 0.06, i * 0.14, -0.68, i * 0.2, -0.9, i * 0.26 + 0.05 * sin(M.t * 2 + i), -1.02);
    bp(); X.moveTo(-0.46, -0.24); X.quadraticCurveTo(0, -0.46, 0.46, -0.24); ink(0.13, '#3f5c34'); eyes(0, -0.06, 0.25, 0.14);
    bp(); X.moveTo(-0.1, 0); X.quadraticCurveTo(-0.3, 0.36, 0, 0.4); X.quadraticCurveTo(0.3, 0.36, 0.1, 0); fo('#9cc47c'); el(0.36, 0.3, 0.06, 0.05, '#b8d89a', 0.03);
    bp(); X.moveTo(-0.4, 0.54); if (M.talk > 0.05) { X.quadraticCurveTo(0, 0.44, 0.4, 0.54); X.quadraticCurveTo(0, 0.6 + 0.4 * M.talk, -0.4, 0.54); fo(MOUTH, 0.045); } else { X.quadraticCurveTo(0, M.happy ? 0.76 : 0.58, 0.4, 0.54); ink(0.055); } for (const s of [-1, 1]) poly('#ffffff', 0.035, s * 0.3, 0.56, s * 0.2, 0.58, s * 0.25, 0.36);
    word('?', -0.86, -0.66, 0.5 + 0.05 * sin(M.t * 3), '#fff27a', -0.2); word('?', 0.88, -0.78, 0.36 - 0.04 * sin(M.t * 3), '#fff27a', 0.2);
  },
  // The Lemonade Boss, aged six, who has thought about it.
  lemonade() {
    bp(); X.moveTo(-0.5, 1.4); X.quadraticCurveTo(-0.48, 0.6, 0, 0.58); X.quadraticCurveTo(0.48, 0.6, 0.5, 1.4); X.closePath(); fo('#5ac8ff'); poly('#ff5f4c', 0.04, -0.2, 0.62, 0.2, 0.62, 0.05, 0.86, -0.05, 0.86);
    for (const s of [-1, 1]) { el(s * 0.62, 0, 0.2, 0.26, '#8a4a24'); el(s * 0.56, -0.24, 0.07, 0.07, '#ff7ac8', 0.035); }
    el(0, 0.1, 0.56, 0.54, '#f3c096'); bp(); X.moveTo(-0.58, 0.1); X.bezierCurveTo(-0.66, -0.66, 0.66, -0.66, 0.58, 0.1); X.quadraticCurveTo(0.4, -0.24, 0, -0.18); X.quadraticCurveTo(-0.4, -0.12, -0.58, 0.1); X.closePath(); fo('#8a4a24');
    eyes(0, 0.12, 0.22, 0.15); line(INK, 0.06, -0.34, -0.1, -0.12, -0.04); line(INK, 0.06, 0.34, -0.1, 0.12, -0.04); mouth(0, 0.4, 0.22); cheeks(0, 0.32, 0.38, 0.09); for (const s of [-1, 1]) { dot(s * 0.3, 0.26, 0.018, '#b8713d'); dot(s * 0.36, 0.23, 0.018, '#b8713d'); }
    // a paper crown, because somebody has to be the boss
    at(0, -0.42, -0.08, 1, () => { poly(GOLD, 0.05, -0.34, 0.1, -0.4, -0.32, -0.18, -0.12, 0, -0.42, 0.18, -0.12, 0.4, -0.32, 0.34, 0.1); dot(-0.18, 0, 0.045, '#ff5f4c'); dot(0, 0, 0.045, '#5ac8ff'); dot(0.18, 0, 0.045, '#ff5f4c'); });
    poly('#a8713d', 0.05, -1.3, 1.02, 1.3, 1.02, 1.3, 1.4, -1.3, 1.4); at(-0.74, 0.8, 0, 1, () => { bp(); X.arc(0.22, 0, 0.12, -1.3, 1.3); ink(0.12); ink(0.05, '#d8f4ff'); box(-0.2, -0.26, 0.4, 0.5, 0.06, '#d8f4ff'); box(-0.16, -0.1, 0.32, 0.31, 0.04, '#ffe75a', 0); el(-0.02, 0.02, 0.1, 0.1, '#fff6b0', 0.03); }); at(0.76, 0.82, 0.06, 1, () => { box(-0.26, -0.2, 0.52, 0.4, 0.04, CREAM); word('ALL THE', 0, -0.07, 0.105); word('MONEY', 0, 0.07, 0.13, '#c23a2e'); });
  },
  // Old Hattie, who has seen things.
  explorer() {
    bp(); X.moveTo(-0.74, 1.4); X.quadraticCurveTo(-0.7, 0.72, 0, 0.7); X.quadraticCurveTo(0.7, 0.72, 0.74, 1.4); X.closePath(); fo('#b89a62'); line('#7a5a30', 0.12, -0.5, 0.76, 0.4, 1.4); poly('#e8483f', 0.045, -0.34, 0.68, 0.34, 0.68, 0.06, 0.96, -0.06, 0.96);
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) el(s * (0.54 + 0.05 * (i & 1)), 0.06 + i * 0.17, 0.13, 0.13, '#eef0f6', 0.04);
    el(0, 0.2, 0.52, 0.52, '#c98a64'); eyes(0, 0.14, 0.21, 0.14); line('#8a5638', 0.025, -0.44, 0.3, -0.36, 0.34); line('#8a5638', 0.025, 0.44, 0.3, 0.36, 0.34); el(0, 0.32, 0.09, 0.08, '#b8734c', 0.035); mouth(0, 0.48, 0.24); cheeks(0, 0.38, 0.34, 0.08);
    bp(); X.moveTo(-0.32, -0.04); X.quadraticCurveTo(-0.2, -0.12, -0.1, -0.05); X.moveTo(0.32, -0.04); X.quadraticCurveTo(0.2, -0.12, 0.1, -0.05); ink(0.06, '#eef0f6');
    // the hat, with a feather from somewhere she will tell you about
    limb('#7fe3d4', 0.09, 0.44, -0.42, 0.66, -0.7, 0.62 + 0.03 * sin(M.t * 2), -1); bp(); X.ellipse(0, -0.2, 0.9, 0.17, 0, 0, TAU); fo('#8a6a3c'); bp(); X.moveTo(-0.5, -0.24); X.bezierCurveTo(-0.5, -0.86, -0.12, -0.84, 0, -0.72); X.bezierCurveTo(0.12, -0.84, 0.5, -0.86, 0.5, -0.24); X.quadraticCurveTo(0, -0.12, -0.5, -0.24); X.closePath(); fo('#a8834c'); bp(); X.moveTo(-0.5, -0.34); X.quadraticCurveTo(0, -0.2, 0.5, -0.34); ink(0.09, '#5a3f20');
    at(-0.72, 1, 0.1 * sin(M.t * 1.1), 1, () => { el(0, 0, 0.24, 0.24, GOLD); el(0, 0, 0.17, 0.17, '#ffffff', 0.03); at(0, 0, M.t * 0.7 + sin(M.t * 2) * 0.6, 1, () => { poly('#ff5f4c', 0, -0.035, 0, 0.035, 0, 0, -0.14); poly('#4b437f', 0, -0.035, 0, 0.035, 0, 0, 0.14); }); });
  },
};
export const GUESTS = Object.freeze({ riddle: 'troll', lemonade: 'lemonade', explorer: 'explorer' });

function bottle(corked, inside) {
  bp(); X.moveTo(-0.16, -0.98); X.lineTo(0.16, -0.98); X.lineTo(0.18, -0.66); X.quadraticCurveTo(0.8, -0.5, 0.8, 0.1); X.lineTo(0.8, 0.9); X.quadraticCurveTo(0.8, 1.14, 0.56, 1.14); X.lineTo(-0.56, 1.14); X.quadraticCurveTo(-0.8, 1.14, -0.8, 0.9); X.lineTo(-0.8, 0.1); X.quadraticCurveTo(-0.8, -0.5, -0.18, -0.66); X.closePath();
  X.fillStyle = 'rgba(150,225,190,0.35)'; X.fill(); ink(0.1); ink(0.045, '#c8f7de');
  if (inside) { inside(); }
  line('rgba(255,255,255,0.8)', 0.07, -0.62, 0.02, -0.62, 0.62); line('rgba(255,255,255,0.8)', 0.07, -0.58, -0.16, -0.5, -0.28);
  box(-0.22, -1.02, 0.44, 0.12, 0.05, '#c8f7de'); if (corked) box(-0.14, -1.2, 0.28, 0.22, 0.05, '#c98f4e');
}
function weed() { el(0, 0, 1, 1, '#c99a55', 0.12); for (let i = 0; i < 6; i++) { const a = i * 1.05; bp(); X.arc(cos(a) * 0.42, sin(a) * 0.42, 0.44, a, a + 3.4); ink(0.1, i & 1 ? '#8f6428' : '#e8c07a'); } }
function sock(c1, c2) {
  bp(); X.moveTo(-0.2, 0); X.lineTo(0.2, 0); X.lineTo(0.2, 0.62); X.quadraticCurveTo(0.24, 0.72, 0.44, 0.76); X.quadraticCurveTo(0.66, 0.84, 0.56, 1.02); X.quadraticCurveTo(0.4, 1.12, 0, 1.06); X.quadraticCurveTo(-0.22, 1.02, -0.2, 0.76); X.closePath(); fo(c1, 0.07);
  X.save(); X.clip(); for (let i = 0; i < 3; i++) { X.fillStyle = c2; X.fillRect(-0.3, 0.16 + i * 0.24, 0.6, 0.11); } X.restore();
}

// ------------------------------------------------------------------ behind them

const SKY = {
  moss: ['#2f6a55', '#8fd08a'], ocean: ['#1d5f9e', '#6fd0f0'], desert: ['#c9703f', '#ffd890'], ice: ['#5a7fd0', '#dff4ff'], lava: ['#3a1230', '#d8502e'],
};
function backdrop(look, top, low, t) {
  const g = X.createLinearGradient(0, -1.25, 0, 1.25);
  g.addColorStop(0, top); g.addColorStop(1, low); X.fillStyle = g; X.fillRect(-1.2, -1.3, 2.4, 2.6);
  if (look === 'moss') { for (const [x, h, w] of [[-0.92, 0.5, 0.3], [0.94, 0.3, 0.36], [-0.5, 0.86, 0.2]]) { X.fillStyle = 'rgba(20,60,50,0.4)'; X.fillRect(x - w * 0.22, h, w * 0.44, 1); bp(); X.arc(x, h, w, PI, 0); X.fill(); } hills('#4f9a58', 0.92, 0.1, 2.1); for (let i = 0; i < 5; i++) { const q = frac(t * 0.1 + i * 0.2); X.globalAlpha = sin(q * PI) * 0.8; dot(-1 + frac(i * 0.37 + 0.1) * 2 + sin(q * 6 + i) * 0.1, 0.9 - q * 1.8, 0.03, '#f4ffb0'); } } else if (look === 'ocean') { for (let i = 0; i < 3; i++) { X.globalAlpha = 0.12; poly('#ffffff', 0, -0.9 + i * 0.7, -1.3, -0.6 + i * 0.7, -1.3, -0.9 + i * 0.9, 1.3, -1.4 + i * 0.9, 1.3); } X.globalAlpha = 1; hills('#e9cf8f', 1.12, 0.05, 2.6); } else if (look === 'desert') { dot(0.7, -0.78, 0.26, 'rgba(255,246,200,0.8)'); hills('#d8934c', 0.72, 0.12, 1.5); hills('#c67f3d', 0.98, 0.09, 2.7); } else if (look === 'ice') { hills('#b8daf4', 0.66, 0.16, 1.7); hills('#ffffff', 0.98, 0.09, 2.3); for (let i = 0; i < 9; i++) { const q = frac(t * 0.09 + i * 0.137); dot(-1.1 + frac(i * 0.61) * 2.2 + sin(t + i) * 0.05, -1.3 + q * 2.6, 0.022 + 0.012 * (i % 3), '#ffffff'); } } else if (look === 'lava') { X.fillStyle = 'rgba(30,8,24,0.55)'; for (const [x, w, h] of [[-0.8, 0.7, 0.9], [0.86, 0.6, 1.1]]) { bp(); X.moveTo(x - w, 1.3); X.lineTo(x - 0.12, 1.3 - h); X.lineTo(x + 0.12, 1.3 - h); X.lineTo(x + w, 1.3); X.fill(); } for (let i = 0; i < 7; i++) { const q = frac(t * 0.16 + i * 0.143); X.globalAlpha = 1 - q; dot(-1 + frac(i * 0.53 + 0.2) * 2 + sin(q * 7 + i) * 0.08, 1.1 - q * 2.2, 0.03, '#ffb347'); } } X.globalAlpha = 1;
}
function hills(col, y, h, f) { bp(); X.moveTo(-1.3, 1.4); for (let i = 0; i <= 16; i++) { const x = -1.3 + i * 0.1625; X.lineTo(x, y + sin(x * f * 2 + f) * h); } X.lineTo(1.3, 1.4); X.closePath(); fill(col); }

// ------------------------------------------------------------------ the framed speaker

export function speakerOf(node) {
  if (!node || node.kind !== 'enc' || !node.data) return null;
  if (node.data.wild) return CAST[node.data.site] ? node.data.site : null;
  return GUESTS[node.data.event] || null;
}

export function drawWildSpeaker(c, cx, cy, r, who, mood, t, talking, o = NO) {
  const fn = CAST[who];
  if (!c || !fn || !(r > 2)) return false;
  const world = o.world || null, sky = world ? SKY[world.look] || SKY.moss : null, col = world ? world.color : o.color || '#b9c7ee';
  t = +t || 0;
  M.t = t; M.happy = mood === 'happy' || mood === 'proud'; M.angry = mood === 'angry'; M.blink = frac(t / 3.7) > 0.965; M.talk = talking ? 0.2 + 0.8 * abs(sin(14 * t)) : 0; M.text = o.text || '';
  c.save();
  X = c;
  try {
    c.translate(cx, cy); c.scale(r, r); c.lineJoin = 'round'; c.lineCap = 'round';
    c.save();
    bp(); c.roundRect(-1.15, -1.25, 2.3, 2.5, 0.18); c.clip();
    if (sky) backdrop(world.look, sky[0], sky[1], t); else { backdrop('', '#232b52', col, t); X.globalAlpha = 0.5; hills('#1a2040', 0.86, 0.02, 1.2); X.globalAlpha = 1; }
    c.translate(0, 0.03 + sin(t * 2.6) * 0.018 + (talking ? sin(t * 40) * 0.008 : 0));
    fn();
    c.restore();
    if (M.happy) for (let i = 0; i < 2; i++) { const s = 0.09 + 0.035 * sin(t * 5 + i * 2.2); star(i ? 0.98 : -0.98, i ? -0.86 : -1, s, '#fff6b0', 0, 4, 0.24); }
    bp(); c.roundRect(-1.15, -1.25, 2.3, 2.5, 0.18); ink(max(5 / r, 0.1)); ink(max(2.4 / r, 0.05), col);
  } finally { X = null; c.restore(); }
  return true;
}

// ------------------------------------------------------------------ stickers of the planet events (a disc 1 across from the middle)

const face = (x, y, r, col) => { el(x, y, r, r, col, 0.06); dot(x - r * 0.35, y - r * 0.05, r * 0.14, INK); dot(x + r * 0.35, y - r * 0.05, r * 0.14, INK); };
const EVENT = {
  queue(t) { for (let i = 0; i < 4; i++) at(-0.63 + i * 0.42, 0.1 + 0.05 * abs(sin(t * 2 + i)), 0, 1, () => { box(-0.15, 0.08, 0.3, 0.42, 0.1, ['#5ac8ff', '#ff7ac8', '#8dffa8', '#ffb347'][i], 0.06); face(0, -0.14, 0.19, '#f3c096'); }); },
  vacuum(t) { bp(); X.moveTo(0.3, 0.1); X.bezierCurveTo(0.9, -0.4, 0.1, -1, -0.2, -0.5); ink(0.2); ink(0.1, '#9aa8c4'); el(0, 0.3, 0.62, 0.42, '#ff6f61', 0.06); box(-0.66, 0.36, 0.5, 0.3, 0.06, '#4b437f', 0.06); for (let i = 0; i < 3; i++) poly('#ffffff', 0, -0.6 + i * 0.15, 0.4, -0.48 + i * 0.15, 0.4, -0.54 + i * 0.15, 0.52 + 0.04 * sin(t * 12)); dot(0.02, 0.12, 0.12, '#fff'); dot(0.3, 0.12, 0.12, '#fff'); dot(-0.01, 0.13, 0.06, INK); dot(0.27, 0.13, 0.06, INK); line(INK, 0.06, -0.1, -0.06, 0.1, 0); line(INK, 0.06, 0.4, -0.06, 0.22, 0); el(0.4, 0.66, 0.13, 0.13, '#4b437f', 0.05); },
  smells(t) { at(0, 0, -0.08, 1, () => { box(-0.44, -0.56, 0.88, 1.2, 0.08, '#c98f4e', 0.06); box(-0.36, -0.42, 0.72, 0.98, 0.04, '#ffffff', 0.035); box(-0.16, -0.66, 0.32, 0.2, 0.05, '#9aa8c4', 0.05); for (let i = 0; i < 3; i++) { line('#8794ae', 0.05, -0.04, -0.2 + i * 0.28, 0.26, -0.2 + i * 0.28); if (i < 2) line('#3fae5a', 0.07, -0.28, -0.2 + i * 0.28, -0.22, -0.12 + i * 0.28, -0.12, -0.3 + i * 0.28); } }); for (let i = 0; i < 3; i++) { bp(); for (let k = 0; k <= 6; k++) X.lineTo(0.52 + i * 0.13 + 0.05 * sin(k * 1.5 + t * 4), 0.5 - k * 0.14); ink(0.06, '#a8e06a'); } },
  wobble(t) { for (const s of [-1, 1]) { el(s * 0.36, -0.5, 0.18, 0.18, '#d99a5e', 0.06); el(s * 0.5, 0.3, 0.16, 0.24, '#d99a5e', 0.06, s * -0.5); } el(0, 0.42, 0.42, 0.4, '#d99a5e', 0.06); el(0, -0.22, 0.48, 0.42, '#e8b078', 0.06); dot(-0.18, -0.24, 0.06, INK); dot(0.18, -0.24, 0.06, INK); el(0, -0.08, 0.08, 0.06, INK, 0); at(0.16, -0.5, 0.5, 1, () => { box(-0.22, -0.08, 0.44, 0.16, 0.07, '#ffe0c0', 0.045); dot(0, 0, 0.03, '#c98f4e'); }); poly('#ffffff', 0.05, -0.1, 0.34, 0.12, 0.26, 0.2, 0.44, 0.02, 0.56); for (let i = 0; i < 3; i++) { const q = frac(t * 0.5 + i / 3); X.globalAlpha = 1 - q; dot(0.12 + q * 0.6, 0.36 - q * 0.5 + 0.1 * sin(i * 3 + q * 5), 0.07, '#ffffff'); } X.globalAlpha = 1; },
  pillows(t) { at(0, 0.06, 0.3 * sin(t * 3.4), 1, () => { bp(); X.moveTo(-0.6, -0.36); X.quadraticCurveTo(0, -0.24, 0.6, -0.36); X.quadraticCurveTo(0.48, 0, 0.6, 0.36); X.quadraticCurveTo(0, 0.24, -0.6, 0.36); X.quadraticCurveTo(-0.48, 0, -0.6, -0.36); X.closePath(); fo('#ffb3da', 0.06); for (const [x, y] of [[-0.28, -0.08], [0, 0.1], [0.28, -0.08]]) dot(x, y, 0.06, '#ffffff'); }); for (let i = 0; i < 4; i++) { const q = frac(t * 0.4 + i * 0.25); X.globalAlpha = 1 - q; at(-0.6 + i * 0.4 + 0.1 * sin(q * 6), -0.6 + q * 1.3, q * 4 + i, 1, () => el(0, 0, 0.13, 0.05, '#ffffff', 0.025)); } X.globalAlpha = 1; },
  birthday(t) { box(-0.6, 0.1, 1.2, 0.5, 0.08, '#ffb3da', 0.06); box(-0.42, -0.24, 0.84, 0.36, 0.08, '#fff0fb', 0.06); bp(); X.moveTo(-0.6, 0.2); for (let i = 0; i < 6; i++) X.quadraticCurveTo(-0.5 + i * 0.2, 0.4, -0.4 + i * 0.2, 0.2); X.lineTo(0.6, 0.12); X.lineTo(-0.6, 0.12); X.closePath(); fo('#ffffff', 0.04); for (let i = -1; i < 2; i++) { box(i * 0.24 - 0.04, -0.5, 0.08, 0.26, 0.03, ['#5ac8ff', '#ffd34d', '#8dffa8'][i + 1], 0.04); el(i * 0.24, -0.6, 0.05, 0.09 + 0.02 * sin(t * 14 + i * 2), '#ffb02e', 0.025); } },
  knight(t) { at(0, 0.2, 0, 1, () => { bp(); X.moveTo(0.1, 0.02); X.lineTo(0.78, 0.06); X.lineTo(0.78, 0.4); X.lineTo(0.1, 0.4); X.closePath(); fo('#9aa8c4', 0.06); line(INK, 0.04, 0.44, 0.06, 0.44, 0.38); el(-0.28, 0.16, 0.4, 0.36, '#c9d3e6', 0.06); box(-0.34, -0.12, 0.17, 0.46, 0.05, '#27304f', 0.04); if (frac(t / 3) < 0.94) { dot(-0.25, 0, 0.05, '#ffffff'); dot(-0.25, 0.2, 0.05, '#ffffff'); } bp(); X.moveTo(-0.62, 0.12); X.quadraticCurveTo(-1, -0.1, -0.86, 0.5); X.quadraticCurveTo(-0.74, 0.3, -0.6, 0.34); X.closePath(); fo('#ff5f4c', 0.05); }); for (let i = 0; i < 3; i++) star(-0.24 + cos(t * 2.4 + i * 2.1) * 0.46, -0.32 + sin(t * 2.4 + i * 2.1) * 0.12, 0.1, GOLD, 0.025); },
  potions(t) { for (const s of [-1, 1]) at(s * 0.36, 0.12, s * 0.12 + 0.04 * sin(t * 3 + s), 1, () => { box(-0.1, -0.62, 0.2, 0.3, 0.03, '#d8f4ff', 0.05); box(-0.09, -0.74, 0.18, 0.14, 0.03, '#c98f4e', 0.045); el(0, 0.08, 0.31, 0.34, '#d8f4ff', 0.06); X.save(); bp(); X.ellipse(0, 0.08, 0.27, 0.3, 0, 0, TAU); X.clip(); X.fillStyle = s < 0 ? '#4aa8ff' : '#5fcf5a'; X.fillRect(-0.4, 0, 0.8, 0.6); X.restore(); for (let i = 0; i < 3; i++) { const q = frac(t * 0.7 + i / 3); dot(-0.12 + i * 0.12, 0.3 - q * 0.36, 0.035, '#ffffff'); } if (s > 0) { dot(-0.1, 0.12, 0.045, INK); dot(0.1, 0.12, 0.045, INK); } }); },
  riddle(t) { at(0, 0, 0.12 * sin(t * 2), 1, () => { bp(); X.roundRect(-0.7, -0.62, 1.4, 1, 0.3); X.moveTo(-0.2, 0.36); X.lineTo(-0.34, 0.74); X.lineTo(0.14, 0.38); fo('#ffffff', 0.06); word('?', 0, -0.1, 0.86, '#8a4fd0'); }); },
  map(t) { at(0, 0.02, -0.12 + 0.04 * sin(t * 2), 1, () => { poly('#f2dda4', 0.06, -0.7, -0.42, -0.24, -0.54, 0.24, -0.4, 0.7, -0.52, 0.7, 0.44, 0.24, 0.56, -0.24, 0.42, -0.7, 0.54); line('#c9ac6a', 0.035, -0.24, -0.52, -0.24, 0.4); line('#c9ac6a', 0.035, 0.24, -0.38, 0.24, 0.54); X.setLineDash([0.12, 0.1]); bp(); X.moveTo(-0.52, 0.28); X.bezierCurveTo(-0.3, -0.3, 0, 0.44, 0.3, -0.04); ink(0.06, '#8a5a30'); X.setLineDash([]); line('#e0382c', 0.12, 0.32, -0.26, 0.54, -0.02); line('#e0382c', 0.12, 0.54, -0.26, 0.32, -0.02); }); },
  armwrestle(t) { const a = 0.2 * sin(t * 5); poly('#a8713d', 0.06, -0.86, 0.42, 0.86, 0.42, 0.86, 0.66, -0.86, 0.66); limb('#f3c096', 0.22, -0.56, 0.36, -0.3, 0.2, a - 0.06, -0.3); limb('#7fce58', 0.22, 0.56, 0.36, 0.3, 0.2, a + 0.06, -0.3); el(a, -0.36, 0.25, 0.2, '#f3c096', 0.06); for (let i = 0; i < 3; i++) el(a - 0.12 + i * 0.13, -0.34, 0.075, 0.13, '#7fce58', 0.04); for (const s of [-1, 1]) line('#fff27a', 0.06, a + s * 0.4, -0.5, a + s * 0.54, -0.6); },
  parrot(t) { at(0, 0.06, 0.05 * sin(t * 3), 1, () => { poly('#3f8fe0', 0.05, 0.04, 0.4, 0.4, 0.9, 0.5, 0.42, 0.34, 0.2); el(0, 0.2, 0.42, 0.52, '#e8483f', 0.06); el(0.2, 0.26, 0.24, 0.38, '#3fae5a', 0.05, -0.2); el(-0.02, -0.3, 0.36, 0.34, '#e8483f', 0.06); el(-0.14, -0.3, 0.17, 0.17, '#ffffff', 0.04); dot(-0.15, -0.29, 0.07, INK); bp(); X.moveTo(-0.32, -0.38); X.quadraticCurveTo(-0.74, -0.4, -0.62, 0.04); X.quadraticCurveTo(-0.5, -0.16, -0.3, -0.12); X.closePath(); fo('#ffd34d', 0.05); }); word('!', 0.62, -0.5, 0.5 + 0.06 * sin(t * 6), '#fff27a', 0.2); },
  suitcase(t) { const s = frac(t * 1.2) < 0.3 ? sin(t * 60) * 0.03 : 0; at(s, 0.1, s, 1, () => { bp(); X.arc(0, -0.36, 0.2, PI, 0); ink(0.16); ink(0.07, '#5a3f20'); box(-0.64, -0.34, 1.28, 0.86, 0.12, '#c97a3d', 0.06); X.fillStyle = '#8a4f22'; X.fillRect(-0.4, -0.31, 0.12, 0.8); X.fillRect(0.28, -0.31, 0.12, 0.8); box(-0.1, -0.06, 0.2, 0.16, 0.03, GOLD, 0.04); }); for (const k of [-1, 1]) noiseAt(k * 0.62, -0.5, 0.2, k, t); },
  lemonade(t) { at(-0.16, 0.06, 0, 1, () => { box(-0.36, -0.46, 0.72, 1, 0.08, '#d8f4ff', 0.06); box(-0.3, -0.12, 0.6, 0.6, 0.06, '#ffe75a', 0); for (let i = 0; i < 3; i++) box(-0.2 + i * 0.14, -0.16 + 0.03 * sin(t * 2 + i), 0.14, 0.14, 0.03, 'rgba(255,255,255,0.75)', 0.02); line(INK, 0.12, 0.06, 0.1, 0.22, -0.74); line('#ff6f61', 0.06, 0.06, 0.1, 0.22, -0.74); }); el(0.44, 0.34, 0.3, 0.3, '#ffe75a', 0.06); el(0.44, 0.34, 0.2, 0.2, '#fff6b0', 0.03); for (let i = 0; i < 6; i++) line('#e8c22e', 0.03, 0.44, 0.34, 0.44 + cos(i * 1.047) * 0.19, 0.34 + sin(i * 1.047) * 0.19); },
  explorer(t) { el(0, 0.04, 0.7, 0.7, GOLD, 0.06); el(0, 0.04, 0.54, 0.54, '#ffffff', 0.045); for (let i = 0; i < 4; i++) line('#8794ae', 0.05, cos(i * PI / 2) * 0.42, 0.04 + sin(i * PI / 2) * 0.42, cos(i * PI / 2) * 0.5, 0.04 + sin(i * PI / 2) * 0.5); at(0, 0.04, 0.7 + 0.5 * sin(t * 1.4), 1, () => { poly('#ff5f4c', 0.03, -0.11, 0, 0.11, 0, 0, -0.42); poly('#4b437f', 0.03, -0.11, 0, 0.11, 0, 0, 0.42); }); dot(0, 0.04, 0.06, '#ffffff'); },
  cone(t) { at(0, 0.62, 0.09 * sin(t * 3), 1, () => { box(-0.6, -0.16, 1.2, 0.18, 0.06, '#e8641e', 0.06); poly('#ff8a3d', 0.06, -0.4, -0.16, -0.1, -1.16, 0.1, -1.16, 0.4, -0.16); poly('#ffffff', 0, -0.31, -0.46, -0.24, -0.69, 0.24, -0.69, 0.31, -0.46); poly('#ffffff', 0, -0.18, -0.88, -0.145, -1, 0.145, -1, 0.18, -0.88); }); },
  nothing(t) { at(-0.9 + frac(t / 6) * 1.8, 0.42 - abs(sin(t * 3)) * 0.12, t * 3, 0.22, () => weed()); line('#c9b48a', 0.05, -0.8, 0.66, 0.8, 0.66); for (let i = 0; i < 3; i++) { X.globalAlpha = 0.35 + 0.65 * max(0, sin(t * 2.5 - i * 0.8)); dot(-0.3 + i * 0.3, -0.28, 0.09, '#ffffff'); } X.globalAlpha = 1; },
};
function noiseAt(x, y, r, side, t) { for (let i = 0; i < 2; i++) { const q = frac(t * 0.8 + i / 2); X.globalAlpha = 1 - q; bp(); X.arc(x - side * 0.1, y + 0.1, r * (0.5 + q), side > 0 ? -1.2 : PI + 0.2, side > 0 ? -0.2 : PI + 1.2); ink(0.06, '#fff27a'); } X.globalAlpha = 1; }

export function drawEventSticker(c, x, y, r, id, t = 0, done = false) {
  const fn = EVENT[id] || RELIC[id], prize = !EVENT[id];
  if (!c || !fn) return false;
  c.save(); X = c;
  try {
    c.translate(x, y); c.rotate(-0.07); c.scale(r, r); c.lineJoin = 'round'; c.lineCap = 'round';
    bp(); X.arc(0.03, 0.06, 1.12, 0, TAU); fill('rgba(4,6,18,0.5)'); bp(); X.arc(0, 0, 1.12, 0, TAU); fill('#ffffff'); bp(); X.arc(0, 0, 1, 0, TAU); fill(prize ? '#8a5fd8' : done ? '#3f7a5c' : '#4b4f96');
    c.save(); bp(); X.arc(0, 0, 1, 0, TAU); c.clip(); X.globalAlpha = prize ? 0.3 : 0.14; for (let i = 0; i < 6; i++) { const a = i * TAU / 6 + t * (prize ? 0.6 : 0.1); poly('#ffffff', 0, 0, 0, cos(a) * 1.3, sin(a) * 1.3, cos(a + 0.5) * 1.3, sin(a + 0.5) * 1.3); } X.globalAlpha = 1; c.scale(prize ? 0.72 : 0.94, prize ? 0.72 : 0.94); fn(t); c.restore();
  } finally { X = null; c.restore(); }
  return true;
}

// ------------------------------------------------------------------ the treasures

const RELIC = {
  twig() { at(0, 0.1, 0.6, 1, () => { line(INK, 0.24, 0, 0.8, 0.04, -0.8); line('#b07a44', 0.13, 0, 0.8, 0.04, -0.8); line(INK, 0.2, 0.02, -0.2, 0.34, -0.5); line('#b07a44', 0.1, 0.02, -0.2, 0.34, -0.5); el(0.46, -0.62, 0.22, 0.13, '#8ed06a', 0.07, -0.7); el(-0.2, -0.36, 0.2, 0.12, '#8ed06a', 0.07, 0.7); }); star(-0.6, -0.5, 0.2, '#fff6b0', 0, 4, 0.25); },
  pearl() { bp(); X.moveTo(-0.86, 0.12); X.bezierCurveTo(-0.7, 0.96, 0.7, 0.96, 0.86, 0.12); X.closePath(); fo('#ff9ec4', 0.09); for (let i = -2; i < 3; i++) line('#d8608f', 0.05, i * 0.12, 0.7, i * 0.32, 0.18); el(0, -0.06, 0.46, 0.46, '#fff4fb', 0.09); el(-0.15, -0.22, 0.13, 0.1, '#ffffff', 0, -0.6); bp(); X.arc(0, -0.06, 0.32, 0.4, 1.5); ink(0.06, '#e0c4e8'); },
  loaf() { bp(); X.moveTo(-0.86, 0.5); X.quadraticCurveTo(-1, -0.42, -0.4, -0.42); X.lineTo(0.4, -0.42); X.quadraticCurveTo(1, -0.42, 0.86, 0.5); X.quadraticCurveTo(0, 0.66, -0.86, 0.5); X.closePath(); fo('#e2a457', 0.09); for (let i = -1; i < 2; i++) line('#fff0c8', 0.11, i * 0.42 - 0.1, -0.22, i * 0.42 + 0.1, 0.08); star(0.68, -0.6, 0.22, '#fff6b0', 0, 4, 0.25); },
  stamp() { box(-0.56, 0.5, 1.12, 0.24, 0.06, '#4b437f', 0.08); poly('#c98f4e', 0.08, -0.4, 0.5, -0.22, 0.14, 0.22, 0.14, 0.4, 0.5); el(0, -0.24, 0.42, 0.44, '#2b3659', 0.09); el(0, -0.1, 0.27, 0.3, '#ffffff', 0); dot(-0.14, -0.34, 0.09, '#ffffff'); dot(0.14, -0.34, 0.09, '#ffffff'); dot(-0.13, -0.33, 0.05, INK); dot(0.13, -0.33, 0.05, INK); poly('#ffb02e', 0.04, -0.11, -0.2, 0.11, -0.2, 0, -0.04); },
  sock() { at(-0.12, -0.8, 0.08, 1.45, () => sock('#ff7a45', '#ffd34d')); },
  badge() { poly('#ff6f61', 0.08, -0.34, 0.1, -0.5, 0.92, -0.2, 0.74, 0, 0.92, 0.06, 0.2); poly('#ff6f61', 0.08, 0.34, 0.1, 0.5, 0.92, 0.2, 0.74, 0, 0.92, -0.06, 0.2); star(0, -0.14, 0.78, GOLD, 0.09, 9, 0.8); el(0, -0.14, 0.44, 0.44, '#4b8fe0', 0.06); star(0, -0.14, 0.28, '#ffffff', 0.03); },
};
export function drawRelic(c, x, y, s, id, t = 0) {
  const fn = RELIC[id];
  if (!c || !fn) return false;
  c.save(); X = c;
  try { c.translate(x, y + s * 0.03 * sin(t * 2.4)); c.scale(s / 2, s / 2); c.lineJoin = 'round'; c.lineCap = 'round'; fn(); } finally { X = null; c.restore(); }
  return true;
}
const TREASURES = Object.values(RELICS);
const RELIC_OF = new WeakMap();   // node -> relic id or null: read from the words once
export function foundRelic(node) {
  if (!node || node.id !== 'found') return null;
  let r = RELIC_OF.get(node);
  if (r === undefined) { r = null; for (const q of TREASURES) if (String(node.text).includes(`TREASURE: ${q.name}`)) r = q.id; RELIC_OF.set(node, r); }
  return r;
}

// ------------------------------------------------------------------ a wild world on the map

const GLOBE = {
  moss() { for (const [x, y, r] of [[-0.4, -0.3, 0.3], [0.36, 0.1, 0.36], [-0.24, 0.5, 0.26]]) dot(x, y, r, '#a4dc7e'); dot(0.3, -0.48, 0.24, '#e8483f'); dot(0.24, -0.54, 0.07, '#ffffff'); dot(0.38, -0.44, 0.06, '#ffffff'); },
  ocean() { for (let i = 0; i < 3; i++) { bp(); X.moveTo(-0.7, -0.36 + i * 0.4); X.quadraticCurveTo(-0.35, -0.56 + i * 0.4, 0, -0.36 + i * 0.4); X.quadraticCurveTo(0.35, -0.16 + i * 0.4, 0.7, -0.36 + i * 0.4); ink(0.12, '#c8f0ff'); } },
  desert() { dot(-0.34, -0.3, 0.16, '#b8803f'); dot(0.24, 0.02, 0.2, '#b8803f'); dot(-0.24, 0.42, 0.13, '#b8803f'); dot(0.98, -0.62, 0.44, '#0a0f24'); },
  ice() { for (let i = 0; i < 3; i++) at(0, 0, i * PI / 3, 1, () => line('#5a8fd0', 0.13, 0, -0.62, 0, 0.62)); },
  lava() { line('#5a1a20', 0.16, -0.7, -0.3, -0.2, -0.1, -0.3, 0.3, 0.1, 0.6); line('#5a1a20', 0.16, 0.7, -0.4, 0.3, -0.1, 0.5, 0.3); },
};
export function drawGlobe(c, x, y, r, world, known, t = 0) {
  const W = WILD_BY_ID[world.id] || world;
  c.save(); X = c;
  try {
    c.translate(x, y); c.scale(r, r); c.lineJoin = 'round'; c.lineCap = 'round';
    bp(); X.arc(0, 0, 1, 0, TAU);
    if (known) { fill(W.color); c.save(); X.clip(); (GLOBE[W.look] || GLOBE.moss)(); c.restore(); bp(); X.arc(0, 0, 1, 0, TAU); ink(0.16, W.accent); } else { fill('#1c2348'); X.setLineDash([0.34, 0.28]); X.lineDashOffset = t * 0.2; ink(0.2, '#cdb8ff'); X.setLineDash([]); word('?', 0, 0.02, 1.5 + 0.1 * sin(t * 3), '#ffffff'); }
  } finally { X = null; c.restore(); }
}
