// Tech bay screen (70 §4): the campaign's `tech` and `refit` nodes (40 5.6, 5.8) and the confirm pop-ups that open
// from them (`techConfirm`, `refitConfirm`, 70 4.7). Canvas 2D on the HUD canvas in the 1280u x 720u safe frame, plus
// the 3D ship window through frame.preview. Every button calls one of the node's options (node.options[i].act());
// nothing else changes any state. The node's data is read exactly as 40 5.6 / 5.8 and 90 7.2 define it.
//
// Screen interface (90 8.6), the same for shipyard.js:
//   draw(node, ctx, frame)     node.kind 'tech' | 'refit' | 'confirm'. A confirm (CONFIRMS) is drawn as the pop-up
//                              of 70 4.7 over the last tech or refit node this module drew (frozen, dimmed).
//   input(node, m, frame)      m: the merged menu input of 90 5.3 ({ up down left right ok back alt alt2 ... }, presses
//                              with auto-repeat). ok buys (opens techConfirm), alt strips (opens refitConfirm), back
//                              calls node.options[node.back]; alt2 cycles the previewed mark (70 §10 STRETCH).
//                              Returns true when it called an option's act().
//   KINDS = ['tech', 'refit'], CONFIRMS = ['techConfirm', 'refitConfirm']   what the router sends here
// ctx: the HUD canvas's 2D context (or a HudKit, as board.js accepts).
// frame (built by the caller every frame; read-only except frame.preview; every field optional, as board.js's):
//   w           the world: reads w.c.gold, w.c.rep / w.c.ally (tier words), and for the refit window (its data has no
//               preview) w.c.hull, w.c.ships[w.c.hull].tech, w.c.livery
//   t, dt       render seconds (they keep running while the sim is stopped in menus)
//   kit         optional HudKit for ctx (the HUD's, already resized); else the screen keeps one per ctx
//   W, H, dpr   optional CSS size of ctx's canvas (default: the kit's when given, else the canvas's)
//   players     the seated players [{ device }] (G.players), or devs: device types ['pad', 'kb1']; the footer prints one
//               chip per device type aboard (default the pad's). Chip words come from src/bindings.js (MENU_CHIPS)
//   chips(verb) as the HUD's fr.chips (bindings.chipLookup): chip labels for the device holding the station of 'fire',
//               'heavy', 'gadget' or 'maneuver' (the detail card's "Used by" chip); default that station's own layout
//   sfx(name)   UI sound: 'move' (cursor), 'ok' (an option acted), 'back', 'deny' (a disabled or missing button)
//   first       optional: true the first time this crew ever opens the tech bay (the cursor row's chain badges flash
//               once); default: the ship being flown has nothing fitted on any line
//   preview     OUT: { rect: { x, y, w, h } in CSS px of ctx's canvas, opts } = the scene.renderPreview arguments,
//               or null. The screen clears the HUD canvas inside rect so the WebGL canvas shows through.
// The context is left in CSS px (transform = dpr), like Hud.draw leaves it.
// Install pop: a line whose fitted item changed between two tech nodes (same hull) plays the preview's pop (the preview
// spots it on its own) and the caption reads "Fitted!" for 1.5 s; the ghost is held off meanwhile so the pop shows.
//
// Shared pieces for shipyard.js (exported): screenBegin, screenEnd, header, footer, previewWindow, cursorFrame,
// chevrons, drawConfirm, confirmInput, findOpt, act, tierFor, planetName, devsOf, menuChip, okChip, ROMAN, CONF.
// drawConfirm / confirmInput are every screen's confirm pop-up: board.js draws abandonConfirm with them too, so all
// four confirm nodes look and steer alike (kit.ox / kit.oy must hold the safe frame's origin, as screenBegin sets).
import { HudKit, COL, TIER_COLOR, ROLE_COLOR, FACTION_COLOR } from '../render/hudkit.js';
import { FACTIONS, FACTION_IDS, PLANETS } from '../sim/data.js';
import { TECH } from '../sim/techdata.js';
import { HULLS } from '../sim/hulldata.js';
import * as CD from '../sim/campdata.js';
import * as BIND from '../bindings.js';

export const KINDS = ['tech', 'refit'];
export const CONFIRMS = ['techConfirm', 'refitConfirm'];
export const ROMAN = ['', 'I', 'II', 'III'];

const TAU = Math.PI * 2;
const FW = 1280, FH = 720;
const GX = 28, GY = 76, GW = 824, RHW = 96, COLW = 112, WIDE = 360, GAP = 8, HEAD = 36, ROWH = 102;
const EXPL = { x: 28, y: 562, w: 824, h: 54 };
const PREV = { x: 872, y: 76, w: 380, h: 250 };
const CARD = { x: 872, y: 336, w: 380, h: 280 };
export const CONF = { x: 380, y: 230, w: 520, h: 250 };
const FOOT_Y = 640;
const LINE_NAME = { gun: ['MAIN', 'GUN'], heavy: ['HEAVY', 'WEAPON'], defense: ['DEFENSE'], drive: ['DRIVE'] };
const LINE_ICON = { gun: 'guns', heavy: 'heavy', defense: 'armor', drive: 'engine' };
const LINE_VERB = { gun: 'fire', heavy: 'heavy', defense: 'gadget', drive: 'maneuver' };
const ROLE_WORD = { helm: 'Helm', weapons: 'Weapons', eng: 'Engineering' };
const STATE_COL = { buy: '#ffd34d', installed: '#8dffa8', max: '#ffe27a', 'locked-line': '#b9c7ee', 'locked-rep': '#ffb02e',
  'locked-yard': '#9ff3ff', elsewhere: '#8ea0cc' };
const CARD_BG = 'rgba(16,22,50,0.94)', CARD_LINE = '#2c3563', BAD = '#ff9a7a', GOLD = '#ffd34d';
// Fallbacks for src/bindings.js (read through a namespace import, so a change there never breaks this screen): the
// menu-verb chips per device (70 1.5) and the flight chips of each station's dedicated layout (70 1.3).
const MENU_CHIP = {
  pad: { move: 'Stick', ok: 'A', back: 'B', alt: 'Y', alt2: 'X' },
  kb1: { move: 'WASD', ok: 'Space', back: 'C', alt: 'R', alt2: 'T' },
  kb2: { move: 'Arrows', ok: 'Enter', back: 'Bksp', alt: '.', alt2: ',' },
};
const FLIGHT_CHIP = {
  pad: { fire: 'RT', heavy: 'RB', gadget: 'X', maneuver: 'LB' },
  kb1: { fire: 'Click', heavy: 'R-click', gadget: 'V', maneuver: 'Q' },
  kb2: { fire: 'Enter', heavy: ',', gadget: 'L', maneuver: 'R-Shift' },
};
const EXPLAIN = {
  first: 'Fit one item in a row and the other three in that row lock.',
  marks: 'Marks are steps: Mk I, then II, then III. Each one makes the part bigger.',
  line: 'This row already holds the {item}. A shipyard can strip it and give some gold back.',
  rep: 'Mk I: for crews they don\'t mind. Mk II: FRIENDLY crews. Mk III: their sworn ALLY only.',
  yard: 'Shipyards only fit Mk I. {lab} sells Mk II and Mk III.',
  elsewhere: 'This column is sold at {planets}.',
  max: 'Fully kitted. Nothing left to bolt on here!',
};
const PAD = ['pad'], NODASH = [];

// ------------------------------------------------------------------ small shared helpers

const KITS = new WeakMap();
const PLANET_BY = {};
for (const p of PLANETS) PLANET_BY[p.id] = p;
export const planetName = (id) => (PLANET_BY[id] ? PLANET_BY[id].name : id || '');
const factionOf = (planetId) => (PLANET_BY[planetId] ? PLANET_BY[planetId].faction : null);
const fcol = (f) => (FACTIONS[f] ? FACTIONS[f].color : FACTION_COLOR.adv);

// The crew's tier with a faction (40 2.1): the ally is ALLIED, everyone else by reputation.
export function tierFor(c, f) {
  if (!c || !f) return 'NEUTRAL';
  if (c.ally === f) return 'ALLIED';
  const r = c.rep ? c.rep[f] ?? 0 : 0;
  if (CD.tierOfRep) return CD.tierOfRep(r);
  const R = CD.REP || { hostile: -25, neutral: 0, friendly: 30 };
  return r < R.hostile ? 'HOSTILE' : r < R.neutral ? 'WARY' : r < R.friendly ? 'NEUTRAL' : 'FRIENDLY';
}

export function findOpt(node, key) {
  if (!key || !node || !node.options) return null;
  for (let i = 0; i < node.options.length; i++) if (node.options[i].key === key) return node.options[i];
  return null;
}
// Calls an option's act when it is enabled; a disabled or missing one plays the deny sound. → true when it acted.
export function act(o, frame, sound = 'ok') {
  if (!o || o.disabled || typeof o.act !== 'function') { if (frame && frame.sfx) frame.sfx('deny'); return false; }
  if (frame && frame.sfx) frame.sfx(sound);
  o.act();
  return true;
}
const sfx = (frame, name) => { if (frame && frame.sfx) frame.sfx(name); };
const fill = (str, a) => str.replace('{item}', a).replace('{lab}', a).replace('{planets}', a);
const gold = (frame) => (frame && frame.w && frame.w.c ? frame.w.c.gold | 0 : 0);
// Device types aboard: frame.devs, else the seated players' devices, else the pad.
const _devs = [];
export function devsOf(frame) {
  if (frame && frame.devs && frame.devs.length) return frame.devs;
  const P = frame && frame.players;
  if (!P || !P.length) return PAD;
  _devs.length = 0;
  for (const p of P) { const d = p && p.device, t = d ? d.type || d : null; if ((t === 'pad' || t === 'kb1' || t === 'kb2') && !_devs.includes(t)) _devs.push(t); }
  return _devs.length ? _devs : PAD;
}
export function menuChip(dev, verb) {
  const b = BIND.menuChip ? BIND.menuChip(dev, verb === 'move' ? 'nav' : verb) : null;
  return b || (MENU_CHIP[dev] || MENU_CHIP.pad)[verb];
}
function flightChip(frame, role, verb) {
  const ch = frame.chips ? frame.chips(verb) : null;
  if (ch && ch.length) return ch[0];
  const dev = devsOf(frame)[0], b = BIND.tokenChips ? BIND.tokenChips(dev, [role], verb) : null;
  return b && b.length ? b[0] : (FLIGHT_CHIP[dev] || FLIGHT_CHIP.pad)[verb];
}
const joinNames = (ids) => {
  const n = (ids || []).map(planetName);
  return n.length <= 1 ? n[0] || '' : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
};

// ------------------------------------------------------------------ the safe frame

// Sets ctx to safe-frame units (1u = k CSS px, origin at the centred 1280 x 720 frame) and paints the backdrop.
export function screenBegin(ctx, frame, backdrop = 'rgba(4,6,18,0.90)') {
  let kit = frame.kit || (ctx instanceof HudKit ? ctx : null);
  if (kit) ctx = kit.ctx;
  if (!kit) {
    kit = KITS.get(ctx);
    if (!kit) { kit = new HudKit(ctx); KITS.set(ctx, kit); }
    if (frame.W) kit.resize(frame.W, frame.H, frame.dpr || 1);
    else {
      const cv = ctx.canvas, dpr = frame.dpr || (cv.clientWidth ? cv.width / cv.clientWidth : 1);
      kit.resize(cv.width / dpr, cv.height / dpr, dpr);
    }
  } else if (frame.W && (frame.W !== kit.W || frame.H !== kit.H)) kit.resize(frame.W, frame.H, frame.dpr || kit.dpr);
  const s = kit.dpr * kit.k;
  kit.ox = (kit.Wu - FW) / 2; kit.oy = (kit.Hu - FH) / 2;
  ctx.setTransform(s, 0, 0, s, kit.ox * s, kit.oy * s);
  ctx.globalAlpha = 1; ctx.textBaseline = 'middle'; ctx.setLineDash(NODASH);
  if (backdrop) { ctx.fillStyle = backdrop; ctx.fillRect(-kit.ox, -kit.oy, kit.Wu, kit.Hu); }
  return kit;
}
export function screenEnd(kit) {
  const c = kit.ctx;
  c.globalAlpha = 1;
  c.setTransform(kit.dpr, 0, 0, kit.dpr, 0, 0);
}

// Header (70 4.1 / 5.1): title in the planet faction's colour, "· Planet · Faction · TIER", a centre line, gold right.
export function header(kit, title, planetId, tier, centre, goldN) {
  const f = factionOf(planetId), col = fcol(f);
  kit.text(title, 28, 45, 22, col, 'left', 700);
  let x = 28 + kit.measure(title, 22, 700) + 10;
  const bits = ['·', planetName(planetId), '·', FACTIONS[f] ? FACTIONS[f].name : '', '·'];
  const part = bits.join(' ') + ' ';
  kit.text(part, x, 46, 15, '#cfe3ff', 'left', 600);
  x += kit.measure(part, 15, 600);
  kit.text(tier, x, 46, 15, TIER_COLOR[tier] || '#b9c7ee', 'left', 700);
  if (centre) kit.text(kit.fit(centre, 380, 15, 600), 640, 46, 15, '#ffffff', 'center', 600);
  const gs = String(goldN);
  kit.text(gs, 1252, 45, 18, GOLD, 'right', 700);
  kit.icon('coin', 1252 - kit.measure(gs, 18, 700) - 14, 45, 18, GOLD);
  const c = kit.ctx;
  c.globalAlpha = 0.5; c.fillStyle = col; c.fillRect(28, 66, 1224, 1.5); c.globalAlpha = 1;
}

// Footer (y 640, 14u): [[verb, words], ...] with one chip per device type in the crew for each menu verb.
export function footer(kit, items, frame) {
  const devs = devsOf(frame), seen = _seen;
  let total = 0;
  for (let pass = 0; pass < 2; pass++) {
    let x = pass ? 640 - total / 2 : 0;
    for (let i = 0; i < items.length; i++) {
      if (i) { if (pass) kit.text('·', x + 9, FOOT_Y, 14, '#667196', 'center', 700); x += 18; }
      seen.length = 0;
      for (const d of devs) {
        const lab = menuChip(d, items[i][0]);
        if (!lab || seen.includes(lab)) continue;
        seen.push(lab);
        x += (pass ? kit.chip(lab, x, FOOT_Y) : kit.chipWidth(lab)) + 4;
      }
      x += 2;
      if (pass) kit.text(items[i][1], x, FOOT_Y + 0.5, 14, items[i][2] ? '#667196' : '#b9c7ee', 'left', 600);
      x += kit.measure(items[i][1], 14, 600);
    }
    total = x;
  }
}
const _seen = [];

// The 3D window: clears the HUD canvas inside rect (safe-frame u), draws the 2u frame and the caption on top, and
// hands the rect (CSS px) and opts to frame.preview.
const _pv = { rect: { x: 0, y: 0, w: 0, h: 0 }, opts: null };
export function previewWindow(kit, frame, r, opts, caption, capCol = '#ffffff') {
  const c = kit.ctx;
  c.clearRect(r.x, r.y, r.w, r.h);
  c.beginPath(); c.roundRect(r.x - 1, r.y - 1, r.w + 2, r.h + 2, 4); c.lineWidth = 2; c.strokeStyle = '#39415e'; c.stroke();
  if (caption) {
    const w = kit.measure(caption, 12, 700) + 16;
    c.beginPath(); c.roundRect(r.x + 8, r.y + 8, w, 20, 10); c.fillStyle = 'rgba(5,8,22,0.72)'; c.fill();
    kit.text(caption, r.x + 16, r.y + 18.5, 12, capCol, 'left', 700);
  }
  if (!opts || !opts.hull) { frame.preview = null; return; }
  const k = kit.k, pr = _pv.rect;
  pr.x = Math.round((kit.ox + r.x) * k); pr.y = Math.round((kit.oy + r.y) * k);
  pr.w = Math.round(r.w * k); pr.h = Math.round(r.h * k);
  _pv.opts = opts;
  frame.preview = _pv;
}

// The cursor: a 3u #ffd34d rounded frame breathing between 100% and 70% alpha (70 4.2).
export function cursorFrame(kit, x, y, w, h, t) {
  const c = kit.ctx, ga = c.globalAlpha;
  c.globalAlpha = ga * (0.85 + 0.15 * Math.sin(t * 4.2));
  c.beginPath(); c.roundRect(x - 4, y - 4, w + 8, h + 8, 11); c.lineWidth = 3; c.strokeStyle = '#ffd34d'; c.stroke();
  c.globalAlpha = ga * 0.18;
  c.beginPath(); c.roundRect(x - 7, y - 7, w + 14, h + 14, 13); c.lineWidth = 4; c.stroke();
  c.globalAlpha = ga;
}

// Three upward mark chevrons centred on (x, y), filled up to n; s = chevron width.
export function chevrons(kit, x, y, n, col, s = 11, gap = 4) {
  const c = kit.ctx, total = 3 * s + 2 * gap;
  for (let i = 0; i < 3; i++) {
    const cx = x - total / 2 + i * (s + gap) + s / 2, h = s * 0.62;
    c.beginPath();
    c.moveTo(cx - s / 2, y + h / 2); c.lineTo(cx, y - h / 2); c.lineTo(cx + s / 2, y + h / 2);
    c.lineTo(cx + s / 2, y + h / 2 + 3.2); c.lineTo(cx, y - h / 2 + 3.2); c.lineTo(cx - s / 2, y + h / 2 + 3.2); c.closePath();
    if (i < n) { c.fillStyle = col; c.fill(); }
    else { c.lineWidth = 1.2; c.strokeStyle = 'rgba(255,255,255,0.32)'; c.stroke(); }
  }
  return total;
}

// A 16u corner badge: a dark disc with a state icon.
function badge(kit, kind, x, y, alpha = 1) {
  const c = kit.ctx, ga = c.globalAlpha;
  c.globalAlpha = ga * alpha;
  const col = kind === 'tick' ? '#8dffa8' : kind === 'star' ? '#ffe27a' : kind === 'chain' ? '#cfd8f2'
    : kind === 'lock' ? '#ffb02e' : '#9ff3ff';
  c.beginPath(); c.arc(x, y, 9, 0, TAU); c.fillStyle = '#0a1024'; c.fill();
  c.lineWidth = 1.5; c.strokeStyle = col; c.stroke();
  if (kind === 'planetLock') {
    kit.icon('planet', x - 1, y - 1, 12, col);
    c.beginPath(); c.arc(x + 6, y + 6, 5.2, 0, TAU); c.fillStyle = '#0a1024'; c.fill();
    kit.icon('lock', x + 6, y + 6, 8, '#ffb02e');
  } else kit.icon(kind === 'tick' ? 'tick' : kind === 'star' ? 'star' : kind === 'chain' ? 'chain' : kind === 'lock' ? 'lock' : 'planet', x, y, 11, col);
  c.globalAlpha = ga;
}
const BADGE = { installed: 'tick', max: 'star', 'locked-line': 'chain', 'locked-rep': 'lock', 'locked-yard': 'planetLock', elsewhere: 'planet' };

// Diagonal hatch inside a rounded rect.
function hatch(kit, x, y, w, h, col, alpha) {
  const c = kit.ctx, ga = c.globalAlpha;
  c.save(); c.beginPath(); c.roundRect(x, y, w, h, 8); c.clip();
  c.globalAlpha = ga * alpha; c.strokeStyle = col; c.lineWidth = 2;
  c.beginPath();
  for (let d = -h; d < w; d += 11) { c.moveTo(x + d, y + h); c.lineTo(x + d + h, y); }
  c.stroke(); c.restore();
}

// ------------------------------------------------------------------ confirm pop-up (70 4.7), shared with the shipyard

const CF = { node: null, sel: 0, shake: 0 };
// Draws a confirm node (title, text, options as buttons; the cursor starts on node.back). accent: border colour.
export function drawConfirm(node, kit, frame, accent) {
  if (CF.node !== node) { CF.node = node; CF.sel = node.back ?? 0; CF.shake = 0; }
  const c = kit.ctx, t = frame.t || 0, R = CONF;
  c.fillStyle = 'rgba(4,6,18,0.62)'; c.fillRect(-kit.ox, -kit.oy, kit.Wu, kit.Hu);
  const col = accent || fcol(factionOf(node.planet));
  kit.panel(R.x, R.y, R.w, R.h, col, 0.97);
  kit.text(kit.fit(node.title || 'Are you sure?', R.w - 40, 18, 700), R.x + R.w / 2, R.y + 32, 18, '#ffffff', 'center', 700);
  c.globalAlpha = 0.4; c.fillStyle = col; c.fillRect(R.x + 24, R.y + 50, R.w - 48, 1.5); c.globalAlpha = 1;
  kit.wrap(node.text || '', R.x + 24, R.y + 74, R.w - 48, 15, '#dfe6ff', 'left', 1.32, 600, 6);
  const opts = node.options || [], n = opts.length;
  if (!n) return;
  const bw = Math.min(220, (R.w - 48 - (n - 1) * 14) / n), bh = 44, by = R.y + R.h - bh - 22;
  let bx = R.x + R.w / 2 - (n * bw + (n - 1) * 14) / 2;
  CF.shake = Math.max(0, CF.shake - (frame.dt || 0));
  for (let i = 0; i < n; i++, bx += bw + 14) {
    const o = opts[i], sel = i === CF.sel, dx = sel && CF.shake > 0 ? Math.sin(t * 70) * 4 * (CF.shake / 0.3) : 0;
    const x = bx + dx;
    c.globalAlpha = o.disabled ? 0.45 : 1;
    c.beginPath(); c.roundRect(x, by, bw, bh, 10);
    c.fillStyle = sel ? 'rgba(255,211,77,0.22)' : 'rgba(10,15,36,0.85)'; c.fill();
    c.lineWidth = sel ? 2.5 : 1.5; c.strokeStyle = sel ? '#ffd34d' : '#39415e'; c.stroke();
    let lx = x + 14;
    if (sel) lx += kit.chip(menuChip(devsOf(frame)[0], 'ok'), lx, by + bh / 2) + 8;
    const cost = o.cost ? String(o.cost) : '';
    const cw = cost ? kit.measure(cost, 15, 700) + 22 : 0;
    kit.text(kit.fit(o.label || o.key, x + bw - 12 - cw - lx, 16, 700), lx, by + bh / 2 + 0.5, 16, sel ? '#ffffff' : '#b9c7ee', 'left', 700);
    if (cost) {
      kit.text(cost, x + bw - 12, by + bh / 2 + 0.5, 15, GOLD, 'right', 700);
      kit.icon('coin', x + bw - 12 - cw + 10, by + bh / 2, 14, GOLD);
    }
    if (o.disabled && sel && o.why) kit.text(kit.fit(o.why, bw, 12, 600), x + bw / 2, by + bh + 10, 12, BAD, 'center', 600);
  }
  c.globalAlpha = 1;
}
// Menu input for a confirm node: left / right (or up / down) move, ok picks, back takes node.back. → true when it acted.
export function confirmInput(node, m, frame) {
  if (CF.node !== node) { CF.node = node; CF.sel = node.back ?? 0; CF.shake = 0; }
  const opts = node.options || [], n = opts.length;
  if (!n) return false;
  if (m.back && node.back != null) return act(opts[node.back], frame, 'back');
  if (m.left || m.up) { CF.sel = (CF.sel + n - 1) % n; sfx(frame, 'move'); }
  if (m.right || m.down) { CF.sel = (CF.sel + 1) % n; sfx(frame, 'move'); }
  if (m.ok) {
    const o = opts[CF.sel];
    if (act(o, frame)) return true;
    CF.shake = 0.3;
  }
  return false;
}

// ------------------------------------------------------------------ screen state

const S = {
  node: null, under: null, expect: false, seenT: 0,
  row: 0, col: 0, rrow: 0,          // tech cursor (line row, faction column) and refit cursor
  openT: 0, flash: false, shake: 0, shakeKey: '',
  fitT: -9, fitLine: null, mkView: 0,
};
const ghost = { line: '', id: '', mk: 1 };
const popts = { hull: '', tech: null, livery: 'adv', accent: '#ffd34d', highlight: null, ghost: null, t: 0 };

// A new node is a continuation (cursor kept) only when this screen's own act led to it and the screen was up a moment
// ago; anything else is a fresh open.
function sync(node, frame) {
  const t = frame.t || 0, gap = t - S.seenT;
  S.seenT = t;
  if (node === S.node) return;
  S.node = node;
  const cont = S.expect && gap < 1;
  S.expect = false;
  if (node.kind === 'confirm') return;
  const prev = S.under;
  S.under = node;
  if (!cont || !prev || prev.kind !== node.kind) { fresh(node, frame); return; }
  // a continuation (after a confirm or a buy): keep the cursor; spot a fitted part for the caption
  if (node.kind === 'tech' && prev.data && node.data && prev.data.hull === node.data.hull) {
    for (let i = 0; i < node.data.lines.length; i++) {
      const a = prev.data.lines[i] && prev.data.lines[i].installed, b = node.data.lines[i].installed;
      if (b && (!a || a.id !== b.id || a.mk !== b.mk)) {
        S.fitT = frame.t || 0; S.fitLine = node.data.lines[i].line;
      }
    }
  }
}
function fresh(node, frame) {
  S.openT = frame.t || 0; S.fitT = -9; S.mkView = 0; S.shake = 0;
  if (node.kind === 'refit') {
    const L = (node.data && node.data.lines) || [];
    S.rrow = 0;
    for (let i = 0; i < L.length; i++) { const o = findOpt(node, L[i].optKey); if (o && !o.disabled) { S.rrow = i; break; } }
    S.flash = false;
    return;
  }
  const d = node.data || {};
  S.col = Math.max(0, FACTION_IDS.indexOf(d.column));
  S.row = 0;
  const L = d.lines || [];
  for (let i = 0; i < L.length; i++) {
    const cell = L[i].cells && L[i].cells[S.col], o = cell && findOpt(node, cell.optKey);
    if (o && !o.disabled) { S.row = i; break; }
  }
  // first visit: the caller's flag, else "nothing has ever been fitted to this ship" (a fresh starter or a new hull)
  let empty = true;
  for (const l of L) if (l.installed) empty = false;
  S.flash = frame.first ?? empty;
}

// ------------------------------------------------------------------ input

export function input(node, m, frame = {}) {
  if (!node || !m) return false;
  sync(node, frame);
  if (node.kind === 'confirm') { if (confirmInput(node, m, frame)) return (S.expect = true); return false; }
  if (m.back) {
    if (node.back != null && act(node.options[node.back], frame, 'back')) { S.expect = false; return true; }
    return false;
  }
  if (node.kind === 'refit') return refitInput(node, m, frame);
  const d = node.data, L = d && d.lines;
  if (!L || !L.length) return false;
  const nr = L.length, nc = FACTION_IDS.length;
  if (S.row >= nr) S.row = 0;
  let moved = false;
  if (m.up) { S.row = (S.row + nr - 1) % nr; moved = true; }
  if (m.down) { S.row = (S.row + 1) % nr; moved = true; }
  if (m.left) { S.col = (S.col + nc - 1) % nc; moved = true; }
  if (m.right) { S.col = (S.col + 1) % nc; moved = true; }
  if (moved) { sfx(frame, 'move'); S.mkView = 0; S.flash = false; }
  const line = L[S.row], cell = line.cells ? line.cells[S.col] : null;
  if (m.alt2 && cell) { S.mkView = (Math.max(S.mkView, 1) % 3) + 1; sfx(frame, 'move'); }
  const o = m.ok ? findOpt(node, cell && cell.optKey) : m.alt ? findOpt(node, line.stripKey) : null;
  if (!m.ok && !m.alt) return false;
  if (act(o, frame)) return (S.expect = true);
  S.shake = 0.3; S.shakeKey = 'c' + S.row + S.col;
  return false;
}
function refitInput(node, m, frame) {
  const L = (node.data && node.data.lines) || [], n = L.length;
  if (!n) return false;
  if (S.rrow >= n) S.rrow = 0;
  if (m.up || m.left) { S.rrow = (S.rrow + n - 1) % n; sfx(frame, 'move'); }
  if (m.down || m.right) { S.rrow = (S.rrow + 1) % n; sfx(frame, 'move'); }
  if (!m.ok && !m.alt) return false;
  if (act(findOpt(node, L[S.rrow].optKey), frame)) return (S.expect = true);
  S.shake = 0.3; S.shakeKey = 'r' + S.rrow;
  return false;
}

// ------------------------------------------------------------------ draw

export function draw(node, ctx, frame = {}) {
  if (!node || !ctx) return;
  sync(node, frame);
  const kit = screenBegin(ctx, frame);
  S.shake = Math.max(0, S.shake - (frame.dt || 0));
  const base = node.kind === 'confirm' ? S.under : node;
  frame.preview = null;
  if (base && base.kind === 'tech') drawTech(base, kit, frame, node !== base);
  else if (base && base.kind === 'refit') drawRefit(base, kit, frame, node !== base);
  if (node.kind === 'confirm') drawConfirm(node, kit, frame, base ? fcol(factionOf(base.planet)) : null);
  screenEnd(kit);
}

// Columns of the grid for a node: the sold-here column 360u wide, the other three 112u (70 4.1).
const CX = [0, 0, 0, 0], CW = [0, 0, 0, 0];
function columns(wideF) {
  let x = GX + RHW + GAP;
  for (let i = 0; i < 4; i++) { CX[i] = x; CW[i] = FACTION_IDS[i] === wideF ? WIDE : COLW; x += CW[i] + GAP; }
}
const rowY = (r) => GY + HEAD + GAP + r * (ROWH + GAP);

function drawTech(node, kit, frame, frozen) {
  const d = node.data || {}, L = d.lines || [], c = kit.ctx, t = frame.t || 0;
  const w = frame.w, cc = w && w.c, f = d.column || factionOf(node.planet), tier = tierFor(cc, f);
  header(kit, 'TECH BAY', node.planet, tier, `Fitting out: ${d.hullName || ''} (class ${d.cls || 1})`, gold(frame));
  columns(f);
  if (S.row >= L.length) S.row = 0;

  // column headers
  for (let i = 0; i < 4; i++) {
    const fid = FACTION_IDS[i], F = FACTIONS[fid], x = CX[i], cw = CW[i], wide = fid === f, y = GY;
    if (wide) {
      c.beginPath(); c.roundRect(x, y, cw, HEAD, 8); c.fillStyle = F.dark; c.fill();
      c.lineWidth = 1.5; c.strokeStyle = F.color; c.globalAlpha = 0.7; c.stroke(); c.globalAlpha = 1;
      kit.emblem(fid, x + 20, y + HEAD / 2, 18);
      kit.text(F.short, x + 36, y + HEAD / 2, 14, '#ffffff', 'left', 700);
      const tx = x + 36 + kit.measure(F.short, 14, 700) + 10;
      kit.text(tier, tx, y + HEAD / 2 + 0.5, 12, TIER_COLOR[tier] || '#b9c7ee', 'left', 700);
      const tag = d.marksSold && d.marksSold.length === 1 ? 'Mk I ONLY HERE' : 'SOLD HERE';
      const tw = kit.measure(tag, 12, 700) + 16;
      c.beginPath(); c.roundRect(x + cw - tw - 8, y + 8, tw, 20, 10); c.fillStyle = F.color; c.fill();
      kit.text(tag, x + cw - tw / 2 - 8, y + 18.5, 12, COL.ink, 'center', 700);
    } else {
      const lw = 18 + 6 + kit.measure(F.short, 14, 700);
      kit.emblem(fid, x + cw / 2 - lw / 2 + 9, y + HEAD / 2, 18);
      kit.text(F.short, x + cw / 2 - lw / 2 + 24, y + HEAD / 2, 14, F.color, 'left', 700);
    }
  }

  // rows
  for (let r = 0; r < L.length && r < 4; r++) {
    const line = L[r], y = rowY(r);
    // row header
    const rc = ROLE_COLOR[line.role] || '#b9c7ee';
    c.beginPath(); c.roundRect(GX, y, RHW, ROWH, 8); c.fillStyle = 'rgba(16,22,50,0.6)'; c.fill();
    kit.icon(LINE_ICON[line.line] || 'guns', GX + RHW / 2, y + 22, 22, '#dfe6ff');
    const nm = LINE_NAME[line.line] || [line.label];
    if (nm.length === 2) { kit.text(nm[0], GX + RHW / 2, y + 48, 14, '#ffffff', 'center', 700); kit.text(nm[1], GX + RHW / 2, y + 64, 14, '#ffffff', 'center', 700); }
    else kit.text(nm[0], GX + RHW / 2, y + 56, 14, '#ffffff', 'center', 700);
    kit.text(ROLE_WORD[line.role] || '', GX + RHW / 2, y + 86, 12, rc, 'center', 700);
    for (let i = 0; i < 4 && line.cells && i < line.cells.length; i++) {
      const cell = line.cells[i], wide = FACTION_IDS[i] === f;
      const shaking = S.shake > 0 && S.shakeKey === 'c' + r + i ? Math.sin(t * 70) * 4 * (S.shake / 0.3) : 0;
      drawCell(kit, node, line, cell, CX[i] + shaking, y, CW[i], ROWH, wide, frame);
    }
  }
  // first visit: the cursor row's other three cells flash a chain badge once (0.8 s)
  const ft = t - S.openT;
  if (S.flash && ft < 0.8 && L[S.row]) {
    const a = Math.sin((ft / 0.8) * Math.PI);
    for (let i = 0; i < 4; i++) if (i !== S.col) {
      const x = CX[i], y = rowY(S.row);
      c.globalAlpha = 0.35 * a; c.beginPath(); c.roundRect(x, y, CW[i], ROWH, 8); c.fillStyle = '#cfd8f2'; c.fill(); c.globalAlpha = 1;
      badge(kit, 'chain', x + CW[i] / 2, y + ROWH / 2, a);
    }
  }
  const line = L[S.row], cell = line && line.cells ? line.cells[S.col] : null;
  if (cell && !frozen) cursorFrame(kit, CX[S.col], rowY(S.row), CW[S.col], ROWH, t);
  else if (cell) { c.beginPath(); c.roundRect(CX[S.col] - 4, rowY(S.row) - 4, CW[S.col] + 8, ROWH + 8, 11); c.lineWidth = 3; c.strokeStyle = '#ffd34d'; c.stroke(); }

  // explanation bar, preview, detail card, footer
  explain(kit, d, line, cell);
  techPreview(kit, frame, node, d, line, cell);
  if (cell) detail(kit, frame, node, d, line, cell);
  let strip = false;
  for (const o of node.options || []) if (o.key && o.key.startsWith('strip:')) strip = true;
  _foot.length = 0;
  _foot.push(F_MOVE, F_FIT);
  if (strip) _foot.push(F_STRIP);
  _foot.push(F_BACK);
  footer(kit, _foot, frame);
}
const _foot = [];
const F_MOVE = ['move', 'look around'], F_FIT = ['ok', 'fit / upgrade'], F_STRIP = ['alt', 'strip this line'], F_BACK = ['back', 'back'];

// One grid cell: a wide card in the sold-here column, an icon cell elsewhere (70 4.3).
function drawCell(kit, node, line, cell, x, y, w, h, wide, frame) {
  const c = kit.ctx, F = FACTIONS[cell.faction], col = F ? F.color : '#ffd34d', st = cell.state, fitted = cell.mk > 0;
  const o = findOpt(node, cell.optKey), t = frame.t || 0;
  const alpha = st === 'locked-line' ? 0.4 : (st === 'locked-rep' || st === 'elsewhere') && !fitted ? 0.65 : 1;   // a fitted part stays bright
  c.globalAlpha = alpha;
  c.beginPath(); c.roundRect(x, y, w, h, 8); c.fillStyle = CARD_BG; c.fill();
  if (fitted || st === 'installed' || st === 'max') { c.globalAlpha = alpha * 0.22; c.fillStyle = col; c.fill(); c.globalAlpha = alpha; }
  if (line.line === S.fitLine && fitted && t - S.fitT < 1.5) {
    c.globalAlpha = alpha * 0.45 * (1 - (t - S.fitT) / 1.5); c.fillStyle = '#ffffff'; c.fill(); c.globalAlpha = alpha;
  }
  c.beginPath(); c.roundRect(x, y, w, h, 8);
  if (st === 'buy') { c.lineWidth = 2; c.strokeStyle = col; } else if (fitted) { c.lineWidth = 1.5; c.strokeStyle = col; } else { c.lineWidth = 1.5; c.strokeStyle = CARD_LINE; }
  c.stroke();
  if (st === 'locked-line') hatch(kit, x, y, w, h, '#8ea0cc', 0.5);
  const bk = BADGE[st] || (fitted ? 'tick' : null);
  if (!wide) {
    kit.techIcon(cell.id, x + w / 2, y + 34, 44);
    chevrons(kit, x + w / 2, y + 68, cell.mk, col, 10, 4);
    if (bk) badge(kit, fitted && st !== 'max' && st !== 'locked-line' ? 'tick' : bk, x + w - 12, y + 12);
    c.globalAlpha = 1;
    return;
  }
  // the wide card
  kit.techIcon(cell.id, x + 34, y + 34, 48);
  if (bk && !(fitted && (st === 'buy' || st === 'installed' || st === 'max'))) badge(kit, bk, x + 12, y + 12);   // a sticker on the icon
  const T = TECH[cell.id], name = cell.name || (T && T.name) || cell.id;
  kit.text(kit.fit(name, w - 68 - 64, 16, 700), x + 68, y + 24, 16, '#ffffff', 'left', 700);
  chevrons(kit, x + w - 34, y + 27, cell.mk, col, 11, 4);
  if (fitted || st === 'max') {
    const lab = st === 'max' ? 'MAXED' : 'FITTED', tw = kit.measure(lab, 12, 700) + 30, tx = x + w - tw - 8;
    c.beginPath(); c.roundRect(tx, y, tw, 18, [0, 0, 7, 7]); c.fillStyle = st === 'max' ? '#ffe27a' : col; c.fill();
    kit.icon(st === 'max' ? 'star' : 'tick', tx + 11, y + 9, 11, COL.ink);
    kit.text(lab, tx + 20, y + 9.5, 12, COL.ink, 'left', 700);
  }
  const pitch = pitchLines(kit, cell.id, T ? T.desc : cell.desc || '', w - 68 - 12);
  for (let i = 0; i < pitch.length; i++) kit.text(pitch[i], x + 68, y + 44 + i * 14, 12, '#b9c7ee', 'left', 600);
  // status line and the action
  let status = cell.why || '', scol = STATE_COL[st] || '#b9c7ee', need = 0;
  if (st === 'buy' && cell.nextMk) {
    status = `Mk ${ROMAN[cell.nextMk]} · ${cell.price} gold`;
    if (o && o.disabled) { scol = BAD; need = Math.max(0, (cell.price | 0) - gold(frame)); }
    else scol = GOLD;
  } else if (st === 'locked-line') status = `Line taken: ${line.installed ? line.installed.name : '?'}`;
  else if (st === 'max') status = cell.why || 'Fully upgraded';
  let ax = x + w - 12;
  if (need > 0) {   // short of gold: the greyed button carries "need N more" (the status keeps the price)
    const ns = `need ${need} more`;
    kit.text(ns, ax, y + 88.5, 12, BAD, 'right', 600);
    ax -= kit.measure(ns, 12, 600) + 6;
    c.globalAlpha = alpha * 0.45;
    ax -= kit.chip(okChip(frame), ax, y + 88, RIGHT) + 10;
    c.globalAlpha = alpha;
  } else if (o && (st === 'buy' || st === 'installed')) {
    const lab = fitted ? 'Upgrade' : 'Fit it';
    c.globalAlpha = alpha * (o.disabled ? 0.45 : 1);
    kit.text(lab, ax, y + 88.5, 14, '#ffffff', 'right', 700);
    ax -= kit.measure(lab, 14, 700) + 4;
    ax -= kit.chip(okChip(frame), ax, y + 88, RIGHT) + 10;
    c.globalAlpha = alpha;
  } else if (st === 'locked-line' && line.stripKey) {
    const so = findOpt(node, line.stripKey), lab = 'Strip line';
    c.globalAlpha = (so && !so.disabled ? 1 : 0.45);
    kit.text(lab, ax, y + 88.5, 14, '#ffffff', 'right', 700);
    ax -= kit.measure(lab, 14, 700) + 4;
    ax -= kit.chip(altChip(frame), ax, y + 88, RIGHT) + 10;
    c.globalAlpha = alpha;
  }
  if (st === 'max') kit.icon('star', x + 75, y + 88, 13, '#ffe27a');
  const sx = st === 'max' ? x + 86 : x + 68;
  kit.text(kit.fit(status, ax - sx, 14, 700), sx, y + 88.5, 14, scol, 'left', 700);
  c.globalAlpha = 1;
}
const RIGHT = { align: 'right' };
export const okChip = (frame) => menuChip(devsOf(frame)[0], 'ok');
const altChip = (frame) => menuChip(devsOf(frame)[0], 'alt');

// Wrapped pitch lines, cached per id and width (kit.lines allocates).
const _pitch = new Map();
function pitchLines(kit, id, desc, w) {
  const key = id + '|' + w;
  let p = _pitch.get(key);
  if (!p) { p = kit.lines(desc, w, 12, 600, 2); _pitch.set(key, p); }
  return p;
}

// Explanation bar (70 4.6): line 1 always, line 2 by the state under the cursor.
function explain(kit, d, line, cell) {
  const R = EXPL, c = kit.ctx;
  kit.panel(R.x, R.y, R.w, R.h, '#ffe27a', 0.7);
  kit.icon('chain', R.x + 22, R.y + R.h / 2, 18, '#ffe27a');
  kit.text('ONE PICK PER LINE on this ship.', R.x + 42, R.y + 17, 16, '#ffe27a', 'left', 700);
  if (!cell) return;
  const st = cell.state;
  let s;
  if (st === 'max' || (st === 'installed' && cell.mk >= 3)) s = EXPLAIN.max;
  else if (st === 'locked-line') s = fill(EXPLAIN.line, line.installed ? line.installed.name : 'other item');
  else if (st === 'locked-rep') s = EXPLAIN.rep;
  else if (st === 'locked-yard') s = fill(EXPLAIN.yard, planetName(d.labPlanet));
  else if (st === 'elsewhere') s = fill(EXPLAIN.elsewhere, joinNames(cell.soldAt));
  else if (cell.mk > 0) s = EXPLAIN.marks;
  else s = line.installed ? EXPLAIN.marks : EXPLAIN.first;
  kit.text(kit.fit(s, R.w - 56, 14, 600), R.x + 42, R.y + 38, 14, '#dfe6ff', 'left', 600);
  c.globalAlpha = 1;
}

// The preview window of the tech bay (70 4.5): the ship as fitted, the cursor's line highlighted, a pulsing ghost of
// the part [A] would buy.
function techPreview(kit, frame, node, d, line, cell) {
  const p = d.preview || {}, t = frame.t || 0;
  popts.hull = p.hull || d.hull; popts.tech = p.tech || null; popts.livery = p.livery || 'adv';
  popts.accent = p.accent || fcol(d.column); popts.highlight = line ? line.line : null; popts.ghost = null; popts.t = t;
  popts.wipeTo = null;
  let cap = 'YOUR SHIP', capCol = '#ffffff';
  const fitting = t - S.fitT < 1.5;
  if (fitting) { cap = 'Fitted!'; capCol = '#8dffa8'; }
  else if (cell && line) {
    const fitted = cell.mk > 0, st = cell.state;
    let mk = 0;
    if (!fitted) mk = 1;
    else if (st === 'buy' && cell.nextMk > cell.mk) mk = cell.nextMk;
    if (S.mkView && (S.mkView !== cell.mk || !fitted)) mk = S.mkView;
    if (mk) {
      ghost.line = line.line; ghost.id = cell.id; ghost.mk = mk; popts.ghost = ghost;
      const T = TECH[cell.id];
      cap = `PREVIEW: ${T ? T.name : cell.name} Mk ${ROMAN[mk]}`;
      if (line.installed && line.installed.id !== cell.id) cap += ' (needs a refit)';
      capCol = '#ffe27a';
    }
  }
  previewWindow(kit, frame, PREV, popts, cap, capCol);
}

// The detail card (70 4.4), following the cursor.
function detail(kit, frame, node, d, line, cell) {
  const R = CARD, x = R.x, y = R.y, c = kit.ctx, T = TECH[cell.id], col = fcol(cell.faction), st = cell.state;
  const o = findOpt(node, cell.optKey);
  kit.panel(x, y, R.w, R.h, col, 0.9);
  // name and the three labelled marks: filled when owned, gold-ringed for the one [A] would buy
  let mx = x + R.w - 14;
  for (let m = 3; m >= 1; m--) {
    const lab = ROMAN[m], owned = m <= cell.mk, next = m === cell.nextMk && st === 'buy';
    const pw = kit.measure(lab, 12, 700) + 25, px = mx - pw;
    c.beginPath(); c.roundRect(px, y + 15, pw, 19, 9.5);
    if (owned) { c.fillStyle = col; c.fill(); }
    else { c.lineWidth = 1.5; c.strokeStyle = next ? GOLD : 'rgba(255,255,255,0.28)'; c.stroke(); }
    const tc = owned ? COL.ink : next ? GOLD : '#8ea0cc';
    drawChev(kit, px + 10, y + 23.5, true, tc);
    kit.text(lab, px + 17, y + 25, 12, tc, 'left', 700);
    mx = px - 4;
  }
  kit.text('Mk', mx - 2, y + 25, 12, '#8ea0cc', 'right', 700);
  mx -= kit.measure('Mk', 12, 700) + 12;
  kit.text(kit.fit(T ? T.name : cell.name, mx - x - 16, 18, 700), x + 16, y + 24, 18, col, 'left', 700);
  // pitch, up to three lines
  kit.wrap(T ? T.desc : cell.desc || '', x + 16, y + 48, R.w - 32, 14, '#dfe6ff', 'left', 1.25, 600, 3);
  // one row per mark
  for (let m = 1; m <= 3; m++) {
    const ry = y + 112 + (m - 1) * 20, owned = m <= cell.mk, next = m === cell.nextMk && st === 'buy';
    if (next) { c.beginPath(); c.roundRect(x + 10, ry - 10, R.w - 20, 20, 6); c.fillStyle = 'rgba(255,211,77,0.14)'; c.fill(); }
    const lc = owned ? col : next ? GOLD : '#8ea0cc';
    kit.text(`Mk ${ROMAN[m]}`, x + 16, ry + 0.5, 14, lc, 'left', 700);
    let right = x + R.w - 16;
    if (owned) { kit.icon('tick', right - 7, ry, 14, '#8dffa8'); right -= 22; }
    else if (m === cell.nextMk && cell.price != null) {
      const ps = `${cell.price} gold`;
      kit.text(ps, right, ry + 0.5, 14, next && !(o && o.disabled) ? GOLD : BAD, 'right', 700);
      right -= kit.measure(ps, 14, 700) + 10;
    }
    const cl = T && T.card ? T.card[m - 1] || '' : '';
    kit.text(kit.fit(cl, right - x - 64, 14, 600), x + 64, ry + 0.5, 14, owned || next ? '#dfe6ff' : '#8ea0cc', 'left', 600);
  }
  // used by, with the real chip of whoever holds that station
  const verb = LINE_VERB[line.line];
  let ux = x + 16;
  const u1 = `Used by: ${ROLE_WORD[line.role] || ''} · ${line.line === 'gun' ? 'hold' : 'press'}`;
  kit.text(u1, ux, y + 186.5, 14, ROLE_COLOR[line.role] || '#b9c7ee', 'left', 600);
  ux += kit.measure(u1, 14, 600) + 6;
  ux += kit.chip(flightChip(frame, line.role, verb), ux, y + 186) + 6;
  const vt = T && (T.gadget || T.maneuver);
  if (vt) kit.text(vt.name, ux, y + 186.5, 14, '#dfe6ff', 'left', 700);
  // the requirement, in the colour of its state
  if (cell.why) kit.wrap(cell.why, x + 16, y + 208, R.w - 32, 14, st === 'buy' ? BAD : STATE_COL[st] || '#b9c7ee', 'left', 1.25, 600, 2);
  // the actions
  const so = line.stripKey && line.installed && line.installed.id === cell.id ? findOpt(node, line.stripKey) : null;
  const ay = so && o ? y + 240 : y + 254;
  if (o) {
    const up = cell.mk > 0 && cell.nextMk > cell.mk;
    const words = cell.nextMk && cell.price != null ? `${up ? `Upgrade to Mk ${ROMAN[cell.nextMk]}` : 'Fit it'} · ${cell.price} gold` : o.why || cell.why || '';
    actionRow(kit, x + 16, ay, okChip(frame), words, !o.disabled, R.w - 32);
  }
  if (so) actionRow(kit, x + 16, o ? y + 264 : y + 254, altChip(frame), `Strip this line · ${line.installed.refund | 0} gold back`, !so.disabled, R.w - 32);
}
function drawChev(kit, cx, cy, on, col) {
  const c = kit.ctx, s = 9, h = 5.6;
  c.beginPath();
  c.moveTo(cx - s / 2, cy + h / 2); c.lineTo(cx, cy - h / 2); c.lineTo(cx + s / 2, cy + h / 2);
  c.lineTo(cx + s / 2, cy + h / 2 + 3); c.lineTo(cx, cy - h / 2 + 3); c.lineTo(cx - s / 2, cy + h / 2 + 3); c.closePath();
  if (on) { c.fillStyle = col; c.fill(); } else { c.lineWidth = 1.1; c.strokeStyle = 'rgba(255,255,255,0.35)'; c.stroke(); }
}
function actionRow(kit, x, y, chip, words, on, maxW) {
  const c = kit.ctx, ga = c.globalAlpha;
  c.globalAlpha = ga * (on ? 1 : 0.45);
  const cw = kit.chip(chip, x, y);
  kit.text(kit.fit(words, maxW - cw - 8, 16, 700), x + cw + 8, y + 0.5, 16, on ? '#ffffff' : '#b9c7ee', 'left', 700);
  c.globalAlpha = ga;
}

// ------------------------------------------------------------------ refit (70 4.7, strip mode)

function drawRefit(node, kit, frame, frozen) {
  const d = node.data || {}, L = d.lines || [], c = kit.ctx, t = frame.t || 0;
  const w = frame.w, cc = w && w.c, f = factionOf(node.planet), tier = tierFor(cc, f);
  const hullId = cc && cc.hull, H = HULLS[hullId];
  header(kit, 'REFIT', node.planet, tier, H ? `Fitting out: ${H.name} (class ${H.cls})` : '', gold(frame));
  if (S.rrow >= L.length) S.rrow = 0;
  const pct = Math.round((d.rate || 0) * 100);
  kit.text(`STRIP A LINE · ${pct}% OF WHAT YOU PAID COMES BACK`, GX, 94, 12, '#8ea0cc', 'left', 700);
  c.globalAlpha = 0.5; c.fillStyle = '#39415e'; c.fillRect(GX + kit.measure(`STRIP A LINE · ${pct}% OF WHAT YOU PAID COMES BACK`, 12, 700) + 12, 94, 400, 1.5); c.globalAlpha = 1;
  for (let i = 0; i < L.length && i < 4; i++) {
    const ln = L[i], y = 112 + 114 * i, o = findOpt(node, ln.optKey), T = TECH[ln.id], col = T && T.faction ? fcol(T.faction) : '#b9c7ee';
    const x = GX + (S.shake > 0 && S.shakeKey === 'r' + i ? Math.sin(t * 70) * 4 * (S.shake / 0.3) : 0), wdt = GW;
    const empty = !ln.id || !(ln.mk > 0), icon = empty ? (ln.line === 'gun' ? 'plasma' : null) : ln.id;
    c.globalAlpha = empty ? 0.6 : 1;
    c.beginPath(); c.roundRect(x, y, wdt, ROWH, 8); c.fillStyle = CARD_BG; c.fill();
    if (!empty) { c.globalAlpha = 0.18; c.fillStyle = col; c.fill(); c.globalAlpha = 1; }
    c.lineWidth = empty ? 1.5 : 2; c.strokeStyle = empty ? CARD_LINE : col; c.stroke();
    kit.icon(LINE_ICON[ln.line] || 'guns', x + 30, y + ROWH / 2, 24, '#dfe6ff');
    if (icon) kit.techIcon(icon, x + 92, y + ROWH / 2, 58);
    else { c.beginPath(); c.roundRect(x + 63, y + 22, 58, 58, 10); c.setLineDash(DASH); c.lineWidth = 2; c.strokeStyle = '#39415e'; c.stroke(); c.setLineDash(NODASH); }
    const title = (o && o.label) || `${ln.label}: ${ln.name ? `${ln.name} Mk ${ROMAN[ln.mk] || ln.mk}` : 'empty'}`;
    kit.text(kit.fit(title, 460, 16, 700), x + 140, y + 34, 16, '#ffffff', 'left', 700);
    const role = LINE_ROLE[ln.line];
    let sx = x + 140;
    kit.text(ROLE_WORD[role] || '', sx, y + 60, 12, ROLE_COLOR[role] || '#b9c7ee', 'left', 700);
    sx += kit.measure(ROLE_WORD[role] || '', 12, 700) + 10;
    if (!empty) {
      sx += chevrons(kit, sx + 22, y + 60, ln.mk, col, 10, 4) - 2;
      kit.text(ln.paid ? `paid ${ln.paid} gold` : 'came free with the ship', sx + 12, y + 60.5, 12, '#8ea0cc', 'left', 600);
    }
    // the action
    const on = o && !o.disabled, ax = x + wdt - 16;
    c.globalAlpha = on ? 1 : 0.45;
    if (o && !empty) {
      const words = on ? `Strip · +${ln.refund | 0} gold` : o.why || 'Strip';
      kit.text(words, ax, y + ROWH / 2 + 0.5, 16, on ? GOLD : '#b9c7ee', 'right', 700);
      kit.chip(okChip(frame), ax - kit.measure(words, 16, 700) - 8, y + ROWH / 2, RIGHT);
    } else kit.text((o && o.why) || 'nothing to strip', ax, y + ROWH / 2 + 0.5, 14, '#8ea0cc', 'right', 600);
    c.globalAlpha = 1;
  }
  const ln = L[S.rrow];
  if (ln) {
    const y = 112 + 114 * S.rrow;
    if (!frozen) cursorFrame(kit, GX, y, GW, ROWH, t);
    else { c.beginPath(); c.roundRect(GX - 4, y - 4, GW + 8, ROWH + 8, 11); c.lineWidth = 3; c.strokeStyle = '#ffd34d'; c.stroke(); }
  }
  // the node's text takes the explanation bar
  const R = EXPL;
  kit.panel(R.x, R.y, R.w, R.h, '#ffe27a', 0.7);
  kit.icon('wrench', R.x + 22, R.y + R.h / 2, 18, '#ffe27a');
  kit.wrap(node.text || '', R.x + 42, R.y + (kit.lines(node.text || '', R.w - 56, 15, 600, 2).length > 1 ? 18 : 28), R.w - 56, 15, '#ffe27a', 'left', 1.2, 700, 2);
  // preview: the ship as fitted with the cursor's line highlighted (refit data has no preview: built from w.c)
  const p = (d.preview) || refitPreview(cc, f);
  popts.hull = p ? p.hull : null; popts.tech = p ? p.tech : null; popts.livery = (p && p.livery) || 'adv';
  popts.accent = (p && p.accent) || fcol(f); popts.highlight = ln ? ln.line : null; popts.ghost = null; popts.t = t; popts.wipeTo = null;
  previewWindow(kit, frame, PREV, popts, 'YOUR SHIP');
  if (ln) refitDetail(kit, frame, node, ln);
  footer(kit, F_REFIT, frame);
}
const DASH = [5, 5];
const LINE_ROLE = { gun: 'weapons', heavy: 'weapons', defense: 'eng', drive: 'helm' };
const F_REFIT = [['move', 'choose'], ['ok', 'strip this line'], ['back', 'back']];
const _rp = { hull: '', tech: null, livery: 'adv', accent: '' };
function refitPreview(c, f) {
  if (!c || !c.hull) return null;
  const rec = c.ships && c.ships[c.hull];
  _rp.hull = c.hull; _rp.tech = rec ? rec.tech : null; _rp.livery = c.livery || 'adv'; _rp.accent = fcol(f);
  return _rp;
}
function refitDetail(kit, frame, node, ln) {
  const R = CARD, x = R.x, y = R.y, c = kit.ctx, T = TECH[ln.id], col = T && T.faction ? fcol(T.faction) : '#b9c7ee';
  const o = findOpt(node, ln.optKey);
  kit.panel(x, y, R.w, R.h, col, 0.9);
  const empty = !ln.id || !(ln.mk > 0);
  kit.text(kit.fit(T ? T.name : ln.label, R.w - 120, 18, 700), x + 16, y + 24, 18, col, 'left', 700);
  if (!empty) chevrons(kit, x + R.w - 40, y + 25, ln.mk, col, 11, 4);
  if (T) kit.wrap(T.desc, x + 16, y + 48, R.w - 32, 14, '#dfe6ff', 'left', 1.25, 600, 3);
  else kit.text('Nothing fitted on this line.', x + 16, y + 48, 14, '#8ea0cc', 'left', 600);
  if (T && !empty) for (let m = 1; m <= 3 && m <= T.card.length; m++) {
    const ry = y + 112 + (m - 1) * 20, owned = m <= ln.mk;
    kit.text(`Mk ${ROMAN[m]}`, x + 16, ry + 0.5, 14, owned ? col : '#8ea0cc', 'left', 700);
    if (owned) kit.icon('tick', x + R.w - 23, ry, 14, '#8dffa8');
    kit.text(kit.fit(T.card[m - 1], R.w - 64 - 40, 14, 600), x + 64, ry + 0.5, 14, owned ? '#dfe6ff' : '#8ea0cc', 'left', 600);
  }
  const role = LINE_ROLE[ln.line];
  kit.text(`Used by: ${ROLE_WORD[role] || ''}`, x + 16, y + 186.5, 14, ROLE_COLOR[role] || '#b9c7ee', 'left', 600);
  if (o && o.disabled && o.why) kit.wrap(o.why, x + 16, y + 208, R.w - 32, 14, '#8ea0cc', 'left', 1.25, 600, 2);
  else if (!empty) kit.wrap(ln.paid ? `You paid ${ln.paid} gold. ${ln.refund | 0} comes back.` : 'It came free, so nothing comes back.', x + 16, y + 208, R.w - 32, 14, '#b9c7ee', 'left', 1.25, 600, 2);
  if (o) actionRow(kit, x + 16, y + 254, okChip(frame), o.disabled ? o.why || 'nothing to strip' : `Strip this line · +${ln.refund | 0} gold`, !o.disabled, R.w - 32);
  c.globalAlpha = 1;
}
