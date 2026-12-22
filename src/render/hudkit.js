// HUD kit: the drawing pieces every HUD module shares (70-ux 0.3 to 0.5). Pure canvas 2D, no three.js.
//
// UNITS. Everything is drawn in HUD units (u, 70 0.1). kit.resize(W, H, dpr) computes k, Wu, Hu, and
// kit.begin() sets the context transform to dpr * k, so 1u = k CSS px and every number in 70 is used as
// written. y is always a centre line for text, chips and tags (textBaseline 'middle').
//
// EXPORTS
//   Constants: FONT, COL (70 0.4), ROLE_COLOR, ROLE_NAME, ROLE_ICON, ROLES, SEAT_COLOR, SEAT_SHAPE, STATUS_COLOR,
//     STATUS_ICON, TONE_COLOR, TIER_COLOR, TIMER_COLOR, FACTION_COLOR, ICON_NAMES; hullColor(frac, t), kFor(W, H)
//   class HudKit(ctx): one per HUD canvas, shared by the HUD frame, the dock and the overlays.
//     resize(W, H, dpr)                CSS size and pixel ratio -> this.k, W, H, Wu, Hu, dpr
//     begin()                          once per frame: units transform, clearRect, textBaseline 'middle'
//     units()                          re-apply the units transform (after other code changed it)
//     font(size, weight) / measure(str, size, weight) / fit(str, maxW, size, weight)   (cached, no allocation)
//     text(str, x, y, size, color = '#fff', align = 'left', weight = 600)       v1 signature, in u
//     outlined(str, x, y, size, color, align = 'center', weight = 700)          dark 3u stroke, then fill
//     panel(x, y, w, h, color, alpha = 0.86)       body rgba(10,15,36,.86), 2u border at 70%, radius 8u
//     bar(x, y, w, h, frac, color, bg)             v1 rounded bar (with a soft gloss)
//     wordBar(x, y, w, h, frac, color, word, bg, wordColor)   bar with a 12u/700 word: dark on the fill,
//                                                  light off it (or all in wordColor when given)
//     wrap(str, x, y, maxW, size, color, align, lh, weight, maxLines) -> y below the last line
//     chip(label, x, y, o) -> width                key chip, 20u tall. o: { align: 'left'|'right'|'center',
//                                                  alpha, glyph (Back as a pad outline), ring, ringFrac }
//     holdChip(label, x, y, frac, o) -> width      chip with a ring filling clockwise to frac (o.ring colour)
//     chipWidth(label, o), chipRow(items, x, y, o) -> width  ([[chip, verb], ...], 12u #b9c7ee verbs)
//     seatTag(seat, x, y, o) -> width              'P1●' pill in the seat colour (seat 0..2). o: { align, flash }
//     icon(name, x, y, size, color, o)             centred icon on a 16u grid. o: { fill, lw, hollow, alpha }
//     emblem(factionId, x, y, size), techIcon(id, x, y, size)   centred wrappers of drawEmblem / drawTechIcon
//     groundCircle(scene, x, y, r, color, width = 1.5, dash = null, alpha = 1, frac = 1)
//     groundArc(scene, x, y, r, a0, a1, color, width = 1.5, alpha = 1, dash = null)
//         Flight-plane circles and arcs: points go through scene.project(x, y, 0, out) (CSS px, out.ok) and
//         are drawn in u. Angles are sim angles (radians, like ship.a). No view argument, no allocation.
//     probe: null | (x, y, w, h) => void           debug hook: every piece reports its box in u (layout checks)
//   drawEmblem(ctx, factionId, x, y, size), drawTechIcon(ctx, id, x, y, size)
//         50 4.3 shapes from shipdata.js (EMBLEMS, TECH_ICONS), centred on (x, y); size = the 100-grid's width
//   drawIcon(ctx, name, x, y, size, color, o)   the icon set (70 0.5), centred, 1.5u stroke at 16u
//
// PER FRAME: hud calls kit.begin() once, then the pieces. Pieces leave globalAlpha, dash and transform as they
// found them; callers may set ctx.globalAlpha around a group to dim it (pieces multiply into it).
import * as SD from './shipdata.js';

export const FONT = '"Arial Rounded MT Bold","Nunito","Varela Round",ui-rounded,"Trebuchet MS",system-ui,sans-serif';
export const ROLES = ['helm', 'weapons', 'eng'];
export const ROLE_COLOR = { helm: '#5ad1ff', weapons: '#ff7a66', eng: '#ffd34d' };
export const ROLE_NAME = { helm: 'HELM', weapons: 'WEAPONS', eng: 'ENGINEERING' };
export const ROLE_ICON = { helm: 'helm', weapons: 'weapons', eng: 'eng' };
export const SEAT_COLOR = ['#ffffff', '#b8ff5a', '#e08cff'];
export const SEAT_SHAPE = ['circle', 'triangle', 'square'];
export const STATUS_COLOR = { burn: '#ff8a3d', bubbled: '#9fe8ff', stun: '#fff27a', jammed: '#c7a6ff' };
export const STATUS_ICON = { burn: 'burn', bubbled: 'bubbled', stun: 'stun', jammed: 'jammed' };
export const TONE_COLOR = { info: '#cfe3ff', warn: '#ff9a7a', good: '#8dffa8', quest: '#ffe27a' };
export const TIER_COLOR = { HOSTILE: '#ff5a4a', WARY: '#ffb02e', NEUTRAL: '#b9c7ee', FRIENDLY: '#8dffa8', ALLIED: '#ffe27a' };
export const TIMER_COLOR = { bonus: '#ffe27a', pressure: '#ffb02e', hard: '#ff5a4a' };
export const FACTION_COLOR = { men: '#4aa8ff', plush: '#ff7ac8', fantasy: '#6fe36a', pirates: '#ff5a4a', adv: '#ffd34d' };
export const COL = {
  ...ROLE_COLOR,
  hullGood: '#7dff8a', hullMid: '#ffc94d', hullLow: '#ff5a4a', armor: '#c9d3e6',
  shield: '#5ac8ff', shieldDown: '#ff9a7a', energy: '#ffe27a', ordnance: '#ffb02e', warp: '#b28dff', cell: '#9ff3ff',
  objective: '#ffe27a', pickup: '#9ff3ff', enemy: '#ff5a4a', ally: '#7dff8a', neutral: '#aab3c5',
  good: '#8dffa8', warn: '#ff9a7a', info: '#cfe3ff', gold: '#ffd34d',
  dim: '#8ea0cc', label: '#b9c7ee', disabled: '#667196', white: '#ffffff', ink: '#0a1024',
  alert: '#c23a2e', offline: '#ff7a66', caution: '#ffb347', sensorCalm: '#aab3c5',
  panel: '#0a0f24', chipFill: 'rgba(255,255,255,0.14)', chipLine: '#8ea0cc', pipOff: 'rgba(255,255,255,0.12)',
};
export const kFor = (W, H) => Math.max(0.45, Math.min(2.2, Math.min(W / 1280, H / 720)));
// Hull colour rule (70 0.4); t (seconds) drives the 5 Hz blink under 30%.
export const hullColor = (f, t = 0) => (f < 0.3 ? ((t * 10) % 2 < 1 ? COL.hullLow : '#ff9a7a') : f < 0.6 ? COL.hullMid : COL.hullGood);

const TAU = Math.PI * 2;
const NODASH = [];
const R_TOP = [7, 7, 0, 0];
const _o = { x: 0, y: 0, ok: false };
const NO = {};

// ------------------------------------------------------------------ the kit

export class HudKit {
  constructor(ctx) {
    this.ctx = ctx;
    this.k = 1; this.W = 1280; this.H = 720; this.Wu = 1280; this.Hu = 720; this.dpr = 1;
    this.probe = null;
    this._fonts = new Map();
    this._widths = new Map();
    this._fits = new Map();
    this._nW = 0;
  }

  resize(W, H, dpr = 1) {
    this.W = W; this.H = H; this.dpr = dpr;
    this.k = kFor(W, H);
    this.Wu = W / this.k; this.Hu = H / this.k;
  }

  units() { const s = this.dpr * this.k; this.ctx.setTransform(s, 0, 0, s, 0, 0); }

  begin() {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.W, this.H);
    this.units();
    c.textBaseline = 'middle'; c.globalAlpha = 1; c.setLineDash(NODASH);
  }

  // ---- type
  _fkey(size, weight) { return Math.round(size * 8) * 10 + ((weight / 100) | 0); }
  font(size, weight = 600) {
    const key = this._fkey(size, weight);
    let f = this._fonts.get(key);
    if (!f) { f = `${weight} ${Math.round(size * 8) / 8}px ${FONT}`; this._fonts.set(key, f); }
    this.ctx.font = f;
    return key;
  }
  measure(str, size, weight = 600) {
    const key = this.font(size, weight);
    let m = this._widths.get(key);
    if (!m) { m = new Map(); this._widths.set(key, m); }
    let w = m.get(str);
    if (w === undefined) {
      if (++this._nW > 4000) { for (const v of this._widths.values()) v.clear(); this._nW = 0; }
      w = this.ctx.measureText(str).width; m.set(str, w);
    }
    return w;
  }
  fit(str, maxW, size, weight = 600) {
    str = String(str);
    if (this.measure(str, size, weight) <= maxW) return str;
    const key = this._fkey(size, weight) * 4096 + Math.round(maxW);
    let m = this._fits.get(key);
    if (!m) { m = new Map(); this._fits.set(key, m); }
    let r = m.get(str);
    if (r !== undefined) return r;
    const c = this.ctx;
    let lo = 0, hi = str.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (c.measureText(str.slice(0, mid) + '…').width <= maxW) lo = mid; else hi = mid - 1; }
    r = lo > 0 ? str.slice(0, lo).trimEnd() + '…' : '…';
    if (m.size > 500) m.clear();
    m.set(str, r);
    return r;
  }
  // Word-wrapped lines; past maxLines the rest is cut with '…' on the last line.
  lines(str, maxW, size, weight = 600, maxLines = 99) {
    const c = this.ctx, out = [];
    this.font(size, weight);
    for (const para of String(str).split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const t = line ? line + ' ' + word : word;
        if (line && c.measureText(t).width > maxW) { out.push(line); line = word; } else line = t;
      }
      out.push(line);
    }
    if (out.length > maxLines) { const rest = out.slice(maxLines - 1).join(' '); out.length = maxLines - 1; out.push(rest); }
    const last = out.length - 1;
    if (last >= 0 && c.measureText(out[last]).width > maxW) out[last] = this.fit(out[last], maxW, size, weight);
    return out;
  }
  _box(str, x, y, size, align, weight) {
    const w = this.measure(str, size, weight);
    const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    this.probe(x0, y - size * 0.6, w, size * 1.2);
  }

  text(str, x, y, size, color = '#fff', align = 'left', weight = 600) {
    const c = this.ctx;
    this.font(size, weight);
    c.textAlign = align; c.fillStyle = color;
    c.fillText(str, x, y);
    if (this.probe) this._box(str, x, y, size, align, weight);
  }
  outlined(str, x, y, size, color, align = 'center', weight = 700) {
    const c = this.ctx;
    this.font(size, weight);
    c.textAlign = align; c.lineWidth = 3; c.strokeStyle = 'rgba(5,8,22,0.85)'; c.lineJoin = 'round';
    c.strokeText(str, x, y); c.fillStyle = color; c.fillText(str, x, y);
    if (this.probe) this._box(str, x, y, size, align, weight);
  }
  wrap(str, x, y, maxW, size, color, align = 'left', lh = 1.3, weight = 600, maxLines = 99) {
    const c = this.ctx, L = this.lines(str, maxW, size, weight, maxLines);
    this.font(size, weight);
    c.textAlign = align; c.fillStyle = color;
    let yy = y;
    for (let i = 0; i < L.length; i++) {
      c.fillText(L[i], x, yy);
      if (this.probe) this._box(L[i], x, yy, size, align, weight);
      yy += size * lh;
    }
    return yy;
  }

  // ---- blocks
  panel(x, y, w, h, color = '#5ad1ff', alpha = 0.86) {
    const c = this.ctx, ga = c.globalAlpha;
    c.beginPath(); c.roundRect(x, y, w, h, 8);
    c.fillStyle = COL.panel; c.globalAlpha = ga * alpha; c.fill();
    c.globalAlpha = ga * 0.06; c.fillStyle = '#ffffff';
    c.beginPath(); c.roundRect(x + 2, y + 2, w - 4, Math.min(24, h * 0.35), R_TOP); c.fill();
    c.globalAlpha = ga * 0.7; c.lineWidth = 2; c.strokeStyle = color;
    c.beginPath(); c.roundRect(x, y, w, h, 8); c.stroke();
    c.globalAlpha = ga * 0.08; c.lineWidth = 1; c.strokeStyle = '#ffffff';
    c.beginPath(); c.roundRect(x + 2.5, y + 2.5, w - 5, h - 5, 6); c.stroke();
    c.globalAlpha = ga;
    if (this.probe) this.probe(x, y, w, h);
  }
  bar(x, y, w, h, frac, color, bg = 'rgba(255,255,255,0.12)') {
    const c = this.ctx, r = Math.min(h / 2, 6);
    c.beginPath(); c.roundRect(x, y, w, h, r); c.fillStyle = bg; c.fill();
    const f = frac > 1 ? 1 : frac > 0 ? frac : 0;
    if (f > 0.005) {
      const fw = Math.max(Math.min(h, w), w * f);
      c.beginPath(); c.roundRect(x, y, fw, h, r); c.fillStyle = color; c.fill();
      if (h >= 6 && fw > 4) {
        const ga = c.globalAlpha; c.globalAlpha = ga * 0.28; c.fillStyle = '#ffffff';
        c.beginPath(); c.roundRect(x + 1.5, y + 1, fw - 3, h * 0.38, r * 0.5); c.fill(); c.globalAlpha = ga;
      }
    }
    if (this.probe) this.probe(x, y, w, h);
  }
  wordBar(x, y, w, h, frac, color, word, bg, wordColor) {
    this.bar(x, y, w, h, frac, color, bg);
    if (!word) return;
    const c = this.ctx, f = frac > 1 ? 1 : frac > 0 ? frac : 0;
    const cx = x + w / 2, cy = y + h / 2 + 0.5;
    word = this.fit(word, w - 6, 12, 700);
    this.font(12, 700); c.textAlign = 'center';
    c.fillStyle = wordColor || '#e9efff'; c.fillText(word, cx, cy);
    if (wordColor) return;
    if (f > 0.005) {
      c.save(); c.beginPath(); c.rect(x, y, Math.max(Math.min(h, w), w * f), h); c.clip();
      c.fillStyle = COL.ink; c.fillText(word, cx, cy); c.restore();
    }
  }

  // ---- chips and tags
  chipWidth(label, o = NO) {
    if (label == null || label === '') return 0;   // an unbound verb draws no chip
    if (o.glyph && label === 'Back') return 30;
    if (label === '►') return 22;
    return Math.max(20, this.measure(label, 13, 700) + 10);
  }
  chip(label, x, y, o = NO) {
    if (label == null || label === '') return 0;
    const c = this.ctx, w = this.chipWidth(label, o), h = 20;
    const x0 = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x, y0 = y - h / 2;
    const ga = c.globalAlpha;
    if (o.alpha !== undefined) c.globalAlpha = ga * o.alpha;
    c.beginPath(); c.roundRect(x0, y0, w, h, 5);
    c.fillStyle = o.fill || COL.chipFill; c.fill();
    c.lineWidth = 1.5; c.strokeStyle = o.line || COL.chipLine; c.stroke();
    c.beginPath(); c.moveTo(x0 + 4, y0 + 2.2); c.lineTo(x0 + w - 4, y0 + 2.2);
    c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,0.22)'; c.stroke();
    if (o.glyph && label === 'Back') padGlyph(c, x0 + w / 2, y, '#ffffff');
    else if (label === '►') {
      c.beginPath(); c.moveTo(x0 + 8, y - 5); c.lineTo(x0 + 15.5, y); c.lineTo(x0 + 8, y + 5); c.closePath();
      c.fillStyle = '#ffffff'; c.fill();
    } else {
      this.font(13, 700); c.textAlign = 'center'; c.fillStyle = o.color || '#ffffff';
      c.fillText(label, x0 + w / 2, y + 0.5);
    }
    if (o.ringFrac !== undefined) this._ring(x0, y0, w, h, o.ringFrac, o.ring || '#ffffff');
    c.globalAlpha = ga;
    if (this.probe) this.probe(x0 - 2.5, y0 - 2.5, w + 5, h + 5);
    return w;
  }
  holdChip(label, x, y, frac, o = NO) {
    const h = _hold;
    h.align = o.align; h.alpha = o.alpha; h.glyph = o.glyph; h.ring = o.ring || '#8dffa8'; h.ringFrac = frac || 0;
    return this.chip(label, x, y, h);
  }
  // A clockwise ring round a chip, from the top centre. The dash period is the path length, so it wraps.
  _ring(x0, y0, w, h, frac, color) {
    const c = this.ctx, g = 2.5, rx = x0 - g, ry = y0 - g, rw = w + g * 2, rh = h + g * 2, r = 7.5;
    const P = 2 * (rw + rh) - 8 * r + TAU * r;
    c.beginPath(); c.roundRect(rx, ry, rw, rh, r);
    c.lineWidth = 2; c.strokeStyle = 'rgba(255,255,255,0.16)'; c.setLineDash(NODASH); c.stroke();
    const f = frac > 1 ? 1 : frac > 0 ? frac : 0;
    if (f <= 0) return;
    const L = f * P;
    _dash[0] = L; _dash[1] = Math.max(0.001, P - L);
    c.setLineDash(f >= 1 ? NODASH : _dash); c.lineDashOffset = -(rw / 2 - r);
    c.lineWidth = 2.5; c.strokeStyle = color; c.stroke();
    c.setLineDash(NODASH); c.lineDashOffset = 0;
  }
  chipRow(items, x, y, o = NO) {
    let xx = x;
    for (let i = 0; i < items.length; i++) {
      if (i) xx += 12;
      xx += this.chip(items[i][0], xx, y, o) + 5;
      if (items[i][1]) { this.text(items[i][1], xx, y + 0.5, 12, COL.label, 'left', 600); xx += this.measure(items[i][1], 12, 600); }
    }
    return xx - x;
  }
  seatTagWidth(seat) { return this.measure(SEAT_LABEL[seat] || 'P?', 14, 700) + 25; }
  seatTag(seat, x, y, o = NO) {
    const c = this.ctx, w = this.seatTagWidth(seat), h = o.h || 20, lab = SEAT_LABEL[seat] || 'P?';
    const x0 = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x, y0 = y - h / 2;
    c.beginPath(); c.roundRect(x0, y0, w, h, h / 2);
    c.fillStyle = o.flash ? '#ffffff' : SEAT_COLOR[seat] || '#ffffff'; c.fill();
    c.lineWidth = 1.5; c.strokeStyle = 'rgba(5,8,22,0.55)'; c.stroke();
    const tw = this.measure(lab, 14, 700);
    c.textAlign = 'left'; c.fillStyle = COL.ink;
    c.fillText(lab, x0 + 7, y + 0.5);
    seatShape(c, SEAT_SHAPE[seat], x0 + 7 + tw + 7, y + 0.5, 4.2, COL.ink);
    if (this.probe) this.probe(x0, y0, w, h);
    return w;
  }

  // ---- icons
  icon(name, x, y, size, color, o) {
    drawIcon(this.ctx, name, x, y, size, color, o);
    if (this.probe) this.probe(x - size / 2, y - size / 2, size, size);
  }
  emblem(id, x, y, size) { drawEmblem(this.ctx, id, x, y, size); if (this.probe) this.probe(x - size / 2, y - size / 2, size, size); }
  techIcon(id, x, y, size) { drawTechIcon(this.ctx, id, x, y, size); if (this.probe) this.probe(x - size / 2, y - size / 2, size, size); }

  // ---- the flight plane
  groundArc(scene, x, y, r, a0, a1, color, width = 1.5, alpha = 1, dash = null) {
    const c = this.ctx, k = this.k;
    const n = Math.max(6, Math.ceil((Math.abs(a1 - a0) / TAU) * 64));
    let started = false;
    c.beginPath();
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      scene.project(x + Math.cos(a) * r, y + Math.sin(a) * r, 0, _o);
      if (!_o.ok) { started = false; continue; }
      if (started) c.lineTo(_o.x / k, _o.y / k); else { c.moveTo(_o.x / k, _o.y / k); started = true; }
    }
    const ga = c.globalAlpha;
    c.globalAlpha = ga * alpha; c.strokeStyle = color; c.lineWidth = width; c.lineCap = 'round';
    c.setLineDash(dash || NODASH); c.stroke(); c.setLineDash(NODASH); c.globalAlpha = ga;
  }
  groundCircle(scene, x, y, r, color, width = 1.5, dash = null, alpha = 1, frac = 1) {
    this.groundArc(scene, x, y, r, -Math.PI / 2, -Math.PI / 2 + TAU * frac, color, width, alpha, dash);
  }
}
const _dash = [0, 0];
const _hold = { align: undefined, alpha: undefined, glyph: undefined, ring: '', ringFrac: 0 };
const SEAT_LABEL = ['P1', 'P2', 'P3'];

// ------------------------------------------------------------------ emblems and tech icons (50 4.3)

function layerPts(c, p) {
  if (!p || !p.length) return;
  if (typeof p[0] === 'number') { c.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); }
  else { c.moveTo(p[0][0] ?? p[0].x, p[0][1] ?? p[0].y); for (let i = 1; i < p.length; i++) c.lineTo(p[i][0] ?? p[i].x, p[i][1] ?? p[i].y); }
}
function drawLayers(c, L) {
  for (let i = 0; i < L.length; i++) {
    const l = L[i], col = l.colour || l.color || '#ffffff';
    const ax = l.at ? (l.at[0] ?? l.at.x ?? 0) : 0, ay = l.at ? (l.at[1] ?? l.at.y ?? 0) : 0;
    c.beginPath();
    if (l.kind === 'poly') { layerPts(c, l.pts); c.closePath(); c.fillStyle = col; c.fill(); }
    else if (l.kind === 'disc') { c.arc(ax, ay, l.r, 0, TAU); c.fillStyle = col; c.fill(); }
    else if (l.kind === 'ring') { c.arc(ax, ay, l.r, 0, TAU); c.lineWidth = l.w || 4; c.strokeStyle = col; c.stroke(); }
    else if (l.kind === 'line') { layerPts(c, l.pts); c.lineWidth = l.w || 4; c.strokeStyle = col; c.lineCap = 'round'; c.lineJoin = 'round'; c.stroke(); }
  }
}
// Grid: 100 x 100, origin at the centre, +y up (flipped here).
export function drawEmblem(ctx, factionId, x, y, size) {
  const L = SD.EMBLEMS && SD.EMBLEMS[factionId];
  if (!L || !L.length) return;
  const s = size / 100;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, -s);
  drawLayers(ctx, L);
  ctx.restore();
}
export function drawTechIcon(ctx, id, x, y, size) {
  const T = SD.TECH_ICONS && SD.TECH_ICONS[id];
  if (!T) return;
  const s = size / 100;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, -s);
  ctx.beginPath(); ctx.roundRect(-50, -50, 100, 100, 18); ctx.fillStyle = T.plate || '#2a2f44'; ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.stroke();
  drawLayers(ctx, T.layers || T);
  ctx.restore();
}

// ------------------------------------------------------------------ the icon set (16u grid, centred, y down)

function seatShape(c, shape, x, y, r, col) {
  c.beginPath();
  if (shape === 'triangle') { c.moveTo(x, y - r * 1.15); c.lineTo(x + r * 1.1, y + r * 0.85); c.lineTo(x - r * 1.1, y + r * 0.85); c.closePath(); }
  else if (shape === 'square') c.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
  else c.arc(x, y, r, 0, TAU);
  c.fillStyle = col; c.fill();
}
export { seatShape };

// Back button as a tiny pad outline with the left-of-centre dot filled (70 0.5).
function padGlyph(c, x, y, col) {
  c.save(); c.translate(x, y);
  c.beginPath();
  c.moveTo(-8, -4); c.lineTo(8, -4); c.quadraticCurveTo(12, -4, 12, 1); c.quadraticCurveTo(12, 6, 9, 6);
  c.quadraticCurveTo(6, 6, 4, 3); c.lineTo(-4, 3); c.quadraticCurveTo(-6, 6, -9, 6); c.quadraticCurveTo(-12, 6, -12, 1);
  c.quadraticCurveTo(-12, -4, -8, -4); c.closePath();
  c.lineWidth = 1.4; c.strokeStyle = col; c.stroke();
  c.beginPath(); c.arc(-2.3, -0.6, 1.6, 0, TAU); c.fillStyle = col; c.fill();
  c.beginPath(); c.arc(2.3, -0.6, 1.4, 0, TAU); c.lineWidth = 1; c.stroke();
  c.restore();
}

const pts = (c, p, close) => { c.beginPath(); c.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); if (close) c.closePath(); };
const fillP = (c, p) => { pts(c, p, true); c.fill(); };
const strokeP = (c, p, close) => { pts(c, p, close); c.stroke(); };
const ln = (c, a, b, d, e) => { c.beginPath(); c.moveTo(a, b); c.lineTo(d, e); c.stroke(); };
const disc = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
const ring = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke(); };
const arcS = (c, x, y, r, a0, a1) => { c.beginPath(); c.arc(x, y, r, a0, a1); c.stroke(); };
// Translucent fills under an outline (no closures: icons are drawn every frame).
const softFill = (c) => { const ga = c.globalAlpha; c.globalAlpha = ga * 0.28; c.fill(); c.globalAlpha = ga; };
const softDisc = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); softFill(c); };
const softPoly = (c, p) => { pts(c, p, true); softFill(c); };
const starPts = (n, r1, r2, x = 0, y = 0, rot = -Math.PI / 2) => {
  const p = [];
  for (let i = 0; i < n * 2; i++) { const a = rot + (i * Math.PI) / n, r = i % 2 ? r2 : r1; p.push(x + Math.cos(a) * r, y + Math.sin(a) * r); }
  return p;
};
const shieldPath = (c, s = 1, x = 0, y = 0) => {
  c.beginPath(); c.moveTo(x, y - 7 * s); c.lineTo(x + 6 * s, y - 4.8 * s); c.lineTo(x + 6 * s, y);
  c.quadraticCurveTo(x + 6 * s, y + 5 * s, x, y + 7.5 * s); c.quadraticCurveTo(x - 6 * s, y + 5 * s, x - 6 * s, y);
  c.lineTo(x - 6 * s, y - 4.8 * s); c.closePath();
};
const heartPath = (c, s = 1, x = 0, y = 0) => {
  c.beginPath(); c.moveTo(x, y + 6.5 * s);
  c.bezierCurveTo(x - 9 * s, y + 0.5 * s, x - 6 * s, y - 7.5 * s, x, y - 3 * s);
  c.bezierCurveTo(x + 6 * s, y - 7.5 * s, x + 9 * s, y + 0.5 * s, x, y + 6.5 * s); c.closePath();
};
const eyePath = (c) => { c.beginPath(); c.moveTo(-7.5, 0); c.quadraticCurveTo(0, -7.5, 7.5, 0); c.quadraticCurveTo(0, 7.5, -7.5, 0); c.closePath(); };
const clockHands = (c, x, y, r) => { c.beginPath(); c.moveTo(x, y - r); c.lineTo(x, y); c.lineTo(x + r * 0.75, y); c.stroke(); };
const cookie = (c, o, x = 0, y = 0, r = 6.5) => {
  softDisc(c, x, y, r); ring(c, x, y, r);
  disc(c, x - 2.4, y - 1.6, 1.2); disc(c, x + 2.2, y - 2.6, 1); disc(c, x + 1.6, y + 2.4, 1.2); disc(c, x - 2, y + 2.8, 0.9);
};
const P = {
  bolt: [1.5, -7.5, -4.8, 1, -0.6, 1, -1.8, 7.5, 4.8, -1.2, 0.6, -1.2],
  rocket: [0, -8, 2.7, -4.2, 2.7, 2.8, -2.7, 2.8, -2.7, -4.2], finL: [-2.7, -0.5, -5.4, 4.6, -2.7, 3.6], finR: [2.7, -0.5, 5.4, 4.6, 2.7, 3.6],
  rFlame: [-1.7, 3.6, 0, 7.6, 1.7, 3.6],
  burst: starPts(8, 7.6, 3.4), star5: starPts(5, 7.6, 3.1, 0, 0.6), star4: starPts(4, 7.4, 2, 0, 0, -Math.PI / 2),
  spark4: starPts(4, 3.2, 0.9, 4.6, -4.6, -Math.PI / 2), mini4a: starPts(4, 4.6, 1.3, -2.2, -1.2), mini4b: starPts(4, 3, 0.9, 4, 3.6),
  diamond: [0, -6.5, 6.5, 0, 0, 6.5, -6.5, 0], crown: [-7, 5, -7.4, -3.4, -3.6, 0.2, 0, -5.6, 3.6, 0.2, 7.4, -3.4, 7, 5],
  roof: [-7.6, 0.2, 0, -7, 7.6, 0.2], ship: [7.6, 0, -1.6, -5.6, -6.8, -5.6, -4.2, 0, -6.8, 5.6, -1.6, 5.6],
  zig: [-7.4, 2.6, -4.4, -3.2, -1.4, 3.2, 1.6, -3.2, 4.6, 3.2, 7.4, -1.6], tick: [-5.8, 0.4, -1.8, 4.6, 6.2, -5.2],
  arrow: [-5.5, -5.5, 5.5, 0, -5.5, 5.5, -2.2, 0], nose: [-6.4, -5.2, 3.6, 0, -6.4, 5.2], tail: [6.4, -5.2, -3.6, 0, 6.4, 5.2],
  chevA: [-6.5, -5, -1.5, 0, -6.5, 5], chevB: [0.5, -5, 5.5, 0, 0.5, 5], hgTop: [-5, -7, 5, -7, 0, 0], hgBot: [0, 0, 5, 7, -5, 7],
  nozzle: [1, -3.2, -3, -5.4, -3, 5.4, 1, 3.2], nzFlame: [-3.4, -3, -8, 0, -3.4, 3],
  hull: [-7.2, -4, 2.4, -6.4, 7.6, 0, 2.4, 6.4, -7.2, 4],
  gotoHead: [-3.4, -3, -0.4, 0, -3.4, 3], escHead: [0.2, -2, 2.6, 0.4, 0.2, 2.8], dlvHead: [-1.6, 0.6, 0.6, 1.8, -0.2, 4],
  swapA: [3, -5.4, 6, -2.6, 3, 0.2], swapB: [-3, -0.2, -6, 2.6, -3, 5.4], warn: [0, -7.2, 7.4, 6.2, -7.4, 6.2],
  speaker: [-7, -2.4, -4, -2.4, 0, -6, 0, 6, -4, 2.4, -7, 2.4],
  down: [-1.9, -7, 1.9, -7, 1.9, -1, 5.4, -1, 0, 6.6, -5.4, -1, -1.9, -1], up: [-1.9, 7, 1.9, 7, 1.9, 1, 5.4, 1, 0, -6.6, -5.4, 1, -1.9, 1],
};
const ICONS = {
  helm: (c) => {
    ring(c, 0, 0, 4.8); disc(c, 0, 0, 1.7);
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, s = Math.cos(a), n = Math.sin(a); ln(c, s * 1.7, n * 1.7, s * 7.4, n * 7.4); }
  },
  weapons: (c) => { ring(c, 0, 0, 5); ln(c, 0, -7.6, 0, -2.4); ln(c, 0, 2.4, 0, 7.6); ln(c, -7.6, 0, -2.4, 0); ln(c, 2.4, 0, 7.6, 0); disc(c, 0, 0, 1.1); },
  eng: (c) => {
    c.lineWidth = 3.2; ln(c, -5.2, 5.2, 1.4, -1.4);
    c.lineWidth = 2.6; arcS(c, 3.4, -3.4, 3, -Math.PI / 4 + 0.95, -Math.PI / 4 - 0.95 + TAU);
  },
  hull: (c) => {
    pts(c, P.hull, true); softFill(c); c.stroke();
    c.lineWidth = 1.2; ln(c, -2.6, -4.6, -2.6, 4.6); ln(c, 2.2, -3.6, 2.2, 3.6);
  },
  armor: (c) => {
    c.beginPath(); c.roundRect(-6.5, -6.5, 13, 13, 2.5); softFill(c); c.stroke();
    disc(c, -3.6, -3.6, 1.1); disc(c, 3.6, -3.6, 1.1); disc(c, -3.6, 3.6, 1.1); disc(c, 3.6, 3.6, 1.1);
  },
  nose: (c, o) => { pts(c, P.nose, true); if (o.fill) c.fill(); else { softFill(c); c.stroke(); } c.lineWidth = 2.2; arcS(c, -4, 0, 10.4, -0.72, 0.72); },
  tail: (c, o) => { pts(c, P.tail, true); if (o.fill) c.fill(); else { softFill(c); c.stroke(); } c.lineWidth = 2.2; arcS(c, 4, 0, 10.4, Math.PI - 0.72, Math.PI + 0.72); },
  bolt: (c) => fillP(c, P.bolt),
  rocket: (c) => { fillP(c, P.rocket); fillP(c, P.finL); fillP(c, P.finR); softPoly(c, P.rFlame); },
  cookie: (c, o) => cookie(c, o),
  battery: (c) => {
    c.beginPath(); c.roundRect(-7, -4.2, 12, 8.4, 1.6); c.stroke(); c.beginPath(); c.rect(5.6, -2, 2, 4); c.fill();
    c.beginPath(); c.rect(-4.8, -2, 3, 4); c.fill(); c.beginPath(); c.rect(-1, -2, 3, 4); c.fill();
  },
  coin: (c) => { softDisc(c, 0, 0, 6.8); ring(c, 0, 0, 6.8); c.lineWidth = 1; ring(c, 0, 0, 4.4); c.lineWidth = 1.8; ln(c, 0, -2.4, 0, 2.4); },
  engine: (c) => { c.beginPath(); c.rect(1, -3.2, 6, 6.4); c.stroke(); strokeP(c, P.nozzle, true); fillP(c, P.nzFlame); },
  reactor: (c) => {
    c.lineWidth = 1.2;
    for (let i = 0; i < 3; i++) { c.beginPath(); c.ellipse(0, 0, 7.2, 2.7, (i * Math.PI) / 3, 0, TAU); c.stroke(); }
    disc(c, 0, 0, 1.9);
  },
  guns: (c) => {
    c.beginPath(); c.roundRect(-7.4, 3, 12, 4, 1.2); c.fill();
    c.beginPath(); c.arc(-1.4, 3, 4.6, Math.PI, 0); c.closePath(); c.fill();
    c.lineWidth = 2.8; ln(c, -0.6, -0.4, 7, -4.6); c.lineWidth = 1.6; ln(c, 5.8, -6.4, 7.8, -2.8);
  },
  heavy: (c) => { c.save(); c.rotate(Math.PI / 4); ICONS.rocket(c); c.restore(); },
  burn: (c) => {
    c.beginPath(); c.moveTo(0, 7.4);
    c.bezierCurveTo(-6.2, 7.4, -6.6, 1.2, -3.2, -2.4); c.bezierCurveTo(-3, 0.6, -1.4, 1.4, -0.8, -0.4);
    c.bezierCurveTo(-1.2, -3.8, 1, -6, 0.4, -8); c.bezierCurveTo(4.4, -5.2, 6.6, -0.4, 5.6, 3);
    c.bezierCurveTo(5, 5.8, 2.8, 7.4, 0, 7.4); c.closePath(); c.fill();
  },
  bubbled: (c) => {
    softDisc(c, -1.4, 1.4, 5.8); ring(c, -1.4, 1.4, 5.8); c.lineWidth = 1.4; arcS(c, -1.4, 1.4, 3.6, -2.7, -1.5);
    c.lineWidth = 1.2; ring(c, 5.4, -5, 2); ring(c, 1.6, -7, 0.9);
  },
  stun: (c) => { fillP(c, P.mini4a); fillP(c, P.mini4b); },
  jammed: (c) => { c.lineWidth = 1.9; strokeP(c, P.zig); },
  goto: (c) => { ln(c, -7.4, 0, -0.4, 0); strokeP(c, P.gotoHead); disc(c, 4.6, 0, 2.8); },
  destroy: (c) => fillP(c, P.burst),
  scan: (c) => { disc(c, -5, 5, 1.8); arcS(c, -5, 5, 5, -Math.PI / 2, 0); arcS(c, -5, 5, 9, -Math.PI / 2, 0); arcS(c, -5, 5, 13, -Math.PI / 2 + 0.1, -0.1); },
  escort: (c) => { shieldPath(c); softFill(c); c.stroke(); c.lineWidth = 1.6; ln(c, -2.8, 0.4, 2.2, 0.4); strokeP(c, P.escHead); },
  defend: (c) => { shieldPath(c); softFill(c); c.stroke(); c.lineWidth = 1.2; ring(c, 0, 0.4, 3); clockHands(c, 0, 0.4, 2.1); },
  collect: (c) => { c.beginPath(); c.rect(-7, -3, 10, 10); softFill(c); c.stroke(); ln(c, -7, 2, 3, 2); c.lineWidth = 1.8; ln(c, 5, -7.5, 5, -1.5); ln(c, 2, -4.5, 8, -4.5); },
  deliver: (c) => { c.beginPath(); c.rect(-7.5, -7, 7, 7); c.stroke(); softDisc(c, 4.5, 4, 3.6); ring(c, 4.5, 4, 3.6); strokeP(c, P.dlvHead); },
  disable: (c) => { ICONS.engine(c); c.strokeStyle = '#ff5a4a'; c.lineWidth = 1.8; ln(c, -6, -6, 6, 6); ln(c, 6, -6, -6, 6); },
  evade: (c) => { c.lineWidth = 2; strokeP(c, P.chevA); strokeP(c, P.chevB); },
  stealth: (c) => { eyePath(c); c.stroke(); disc(c, 0, 0, 2.2); c.lineWidth = 1.8; ln(c, -6.5, 6.5, 6.5, -6.5); },
  survive: (c) => { heartPath(c); softFill(c); c.stroke(); c.lineWidth = 1.2; ring(c, 0, 0, 2.6); clockHands(c, 0, 0, 1.8); },
  chilli: (c, o) => {
    c.beginPath(); c.moveTo(-7, 6.4); c.bezierCurveTo(1, 7.4, 6.4, 1.8, 5.4, -3.4); c.quadraticCurveTo(4.6, -5.6, 2.2, -4.6);
    c.bezierCurveTo(1.6, 0.6, -2, 3.4, -7, 6.4); c.closePath();
    if (o.hollow) c.stroke(); else c.fill();
    c.lineWidth = 1.5; c.beginPath(); c.moveTo(3.6, -4.2); c.quadraticCurveTo(4.6, -7, 6.8, -7.2); c.stroke();
  },
  swap: (c) => { ln(c, -6.4, -2.6, 5.6, -2.6); strokeP(c, P.swapA); ln(c, 6.4, 2.6, -5.6, 2.6); strokeP(c, P.swapB); },
  wand: (c) => { c.lineWidth = 2.2; ln(c, -6.6, 6.6, 1.8, -1.8); fillP(c, P.spark4); disc(c, -0.5, -6, 0.9); disc(c, 6, 0.6, 0.9); },
  lock: (c) => {
    c.lineWidth = 1.8; arcS(c, 0, -1.2, 3.6, Math.PI, 0); ln(c, -3.6, -1.2, -3.6, 0); ln(c, 3.6, -1.2, 3.6, 0);
    c.beginPath(); c.roundRect(-5.6, -0.4, 11.2, 7.8, 1.6); c.fill();
    c.fillStyle = COL.ink; disc(c, 0, 2.8, 1.3); c.beginPath(); c.rect(-0.6, 3, 1.2, 2.6); c.fill();
  },
  chain: (c) => {
    c.lineWidth = 1.8; c.save(); c.rotate(-Math.PI / 4);
    c.beginPath(); c.roundRect(-8, -2.6, 9, 5.2, 2.6); c.stroke(); c.beginPath(); c.roundRect(-1, -2.6, 9, 5.2, 2.6); c.stroke(); c.restore();
  },
  planet: (c) => { softDisc(c, 0, 0, 4.8); ring(c, 0, 0, 4.8); c.lineWidth = 1.3; c.beginPath(); c.ellipse(0, 0, 8, 2.4, -0.35, 0.35, Math.PI - 0.1); c.stroke(); },
  house: (c) => { fillP(c, P.roof); c.beginPath(); c.rect(-5.2, -0.4, 10.4, 7.2); c.fill(); c.fillStyle = COL.ink; c.beginPath(); c.rect(-1.4, 2.4, 2.8, 4.4); c.fill(); },
  star: (c, o) => { pts(c, P.star5, true); if (o.hollow) c.stroke(); else c.fill(); },
  swords: (c) => {
    c.lineWidth = 1.8; ln(c, -6.4, -6.4, 5, 5); ln(c, 6.4, -6.4, -5, 5);
    c.lineWidth = 1.6; ln(c, 2.4, 6.6, 6.6, 2.4); ln(c, -2.4, 6.6, -6.6, 2.4);
  },
  eye: (c) => { eyePath(c); c.stroke(); disc(c, 0, 0, 2.6); },
  ear: (c) => {
    c.lineWidth = 1.8; c.beginPath(); c.moveTo(-3.6, -1.6); c.bezierCurveTo(-3.6, -8.4, 6, -8.4, 5.4, -1.6);
    c.bezierCurveTo(5, 1.8, 1.2, 2.4, 1.4, 5.2); c.bezierCurveTo(1.6, 8, -3.2, 8.2, -3.4, 5); c.stroke();
    c.lineWidth = 1.3; arcS(c, 1, -2.2, 2.2, Math.PI, 0.4);
  },
  hourglass: (c) => { c.lineWidth = 1.8; ln(c, -6, -7.4, 6, -7.4); ln(c, -6, 7.4, 6, 7.4); strokeP(c, P.hgTop, true); strokeP(c, P.hgBot, true); softPoly(c, P.hgBot); },
  clock: (c) => {
    ring(c, 0, 1, 5.6); clockHands(c, 0, 1, 3.6);
    c.lineWidth = 2; arcS(c, -5, -5, 2.4, Math.PI + 0.2, TAU - 0.6); arcS(c, 5, -5, 2.4, Math.PI + 0.6, -0.2);
    c.lineWidth = 1.5; ln(c, -3.8, 5.4, -5.4, 7.6); ln(c, 3.8, 5.4, 5.4, 7.6);
  },
  tick: (c) => { c.lineWidth = 2.3; strokeP(c, P.tick); },
  cross: (c) => { c.lineWidth = 2.3; ln(c, -5, -5, 5, 5); ln(c, 5, -5, -5, 5); },
  plus: (c) => { c.lineWidth = 2.3; ln(c, 0, -6, 0, 6); ln(c, -6, 0, 6, 0); },
  pillow: (c) => {
    c.beginPath(); c.moveTo(-7, -5); c.quadraticCurveTo(0, -3, 7, -5); c.quadraticCurveTo(5, 0, 7, 5);
    c.quadraticCurveTo(0, 3, -7, 5); c.quadraticCurveTo(-5, 0, -7, -5); c.closePath(); softFill(c); c.stroke();
  },
  sword: (c) => { c.lineWidth = 2; ln(c, -5.4, 5.4, 6.6, -6.6); c.lineWidth = 1.8; ln(c, -5.6, 1.4, -1.4, 5.6); ln(c, -7, 7, -5.6, 5.6); },
  ringBolt: (c) => { ring(c, 0, 0, 7); c.save(); c.scale(0.72, 0.72); fillP(c, P.bolt); c.restore(); },
  cookieStar: (c, o) => { cookie(c, o, -1.2, 1.2, 5.8); c.save(); c.translate(4.6, -4.6); c.scale(0.42, 0.42); fillP(c, P.star5); c.restore(); },
  sparkle: (c) => { fillP(c, P.star4); c.save(); c.translate(5, -5); c.scale(0.35, 0.35); fillP(c, P.star4); c.restore(); },
  umbrella: (c) => {
    c.beginPath(); c.moveTo(-7.4, 0); c.quadraticCurveTo(-7, -7, 0, -7.2); c.quadraticCurveTo(7, -7, 7.4, 0); c.closePath(); c.fill();
    c.lineWidth = 1.6; c.beginPath(); c.moveTo(0, 0); c.lineTo(0, 5.4); c.quadraticCurveTo(0, 7.4, -2.2, 6.6); c.stroke();
  },
  hand: (c) => {
    c.beginPath(); c.roundRect(-4.6, -0.6, 9.6, 7.6, 3); c.fill(); c.lineWidth = 2.3;
    ln(c, -3.2, 0, -3.2, -5); ln(c, -0.6, 0, -0.6, -6.6); ln(c, 2, 0, 2, -6); ln(c, 4.4, 0.8, 4.4, -3.8); ln(c, -4.2, 3.6, -7, 0.6);
  },
  crown: (c) => fillP(c, P.crown),
  diamond: (c, o) => { pts(c, P.diamond, true); if (o.hollow) c.stroke(); else c.fill(); },
  info: (c) => { ring(c, 0, 0, 7); disc(c, 0, -3.4, 1.2); c.lineWidth = 2; ln(c, 0, -0.8, 0, 4); },
  warn: (c) => { c.lineWidth = 1.6; strokeP(c, P.warn, true); c.lineWidth = 2; ln(c, 0, -2.6, 0, 1.8); disc(c, 0, 4, 1.1); },
  speaker: (c) => {
    fillP(c, P.speaker);
    c.lineWidth = 1.4; arcS(c, 0, 0, 3.4, -0.9, 0.9); arcS(c, 0, 0, 6.4, -0.9, 0.9);
  },
  arrow: (c) => fillP(c, P.arrow),
  down: (c) => fillP(c, P.down),
  up: (c) => fillP(c, P.up),
  crate: (c) => { c.beginPath(); c.rect(-6.5, -6.5, 13, 13); softFill(c); c.stroke(); c.lineWidth = 1.2; ln(c, -6.5, -6.5, 6.5, 6.5); ln(c, 6.5, -6.5, -6.5, 6.5); },
  dent: (c) => { c.beginPath(); c.arc(0, 0, 6.6, -0.5, TAU - 1.1); c.lineTo(2.6, -1.8); c.closePath(); softFill(c); c.stroke(); },
  heart: (c, o) => { heartPath(c); if (o.hollow) c.stroke(); else c.fill(); },
  ship: (c, o) => { pts(c, P.ship, true); if (o.hollow) c.stroke(); else { c.fill(); } },
  pad: (c, o, col) => padGlyph(c, 0, 0, col),
};
ICONS.wheel = ICONS.helm; ICONS.crosshair = ICONS.weapons; ICONS.wrench = ICONS.eng; ICONS.stars = ICONS.stun;
ICONS.flame = ICONS.burn; ICONS.bubble = ICONS.bubbled; ICONS.zigzag = ICONS.jammed; ICONS.plate = ICONS.armor;
ICONS.alarm = ICONS.clock; ICONS.padlock = ICONS.lock; ICONS.nozzle = ICONS.engine; ICONS.atom = ICONS.reactor;
ICONS.barrel = ICONS.guns; ICONS.cell = ICONS.battery; ICONS.ration = ICONS.cookie; ICONS.ordnance = ICONS.rocket;
ICONS.stuffing = ICONS.pillow; ICONS.wingman = ICONS.sword; ICONS.overclock = ICONS.ringBolt; ICONS.fed = ICONS.cookieStar;
ICONS.glitter = ICONS.sparkle; ICONS.insured = ICONS.umbrella;
export const ICON_NAMES = Object.keys(ICONS);

export function drawIcon(ctx, name, x, y, size, color = '#ffffff', o = NO) {
  const f = ICONS[name];
  if (!f) return;
  const s = size / 16, ga = ctx.globalAlpha;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  if (o.alpha !== undefined) ctx.globalAlpha = ga * o.alpha;
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = o.lw || 1.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.setLineDash(NODASH);
  f(ctx, o, color);
  ctx.restore();
}
