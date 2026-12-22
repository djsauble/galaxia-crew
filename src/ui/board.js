// Missions board and briefing (70 6.1, 0.3 to 0.5; 40 5.4; 30 5.6; 90 7.2, 8.6): one master-detail screen for the
// campaign's `board` and `brief` nodes. The offers are 30 5.6's objects, drawn untouched; the screen computes nothing
// about a mission. Every action is one of the node's options (only ever node.options[i].act()).
//
// SCREEN INTERFACE (90 8.6)
//   draw(node, ctx, frame)        once per frame, on top of the HUD. Draws in the 1280u x 720u safe frame.
//   input(node, menuInput, frame) once per frame with the MERGED menu input of 90 5.3 (up down left right ok back;
//                                 Esc already folded into back). Returns true when it called an option's act().
//   Modes, from the node: `board` with data.offers (cards + a preview briefing that follows the cursor), `board` with
//   data.active (one IN PROGRESS card; the options back / abandon as buttons under the briefing; active.stage is
//   1-based, as missionHint gives it, and the plan, bonus text and shine come from frame.w.c.mission when its uid
//   matches, read only), `brief` (the briefing
//   in a gold frame, the brief typing on, accept / back as buttons; the cursor starts on accept; a first ok while the
//   text types finishes it instead of accepting). Board: up/down pick a card, ok calls `offer:<i>` (disabled: deny and
//   a shake), back calls node.back. Buttons: any direction moves, ok picks, back calls node.back; the button under the
//   cursor shows the ok chip.
//   `abandonConfirm` (kind 'confirm', CONFIRMS) is the pop-up of 70 4.7 drawn with the tech bay's drawConfirm /
//   confirmInput (one confirm look and feel for every screen: cursor on node.back, left/right move, ok picks, back takes
//   node.back) over the last board node this module drew, frozen and dimmed.
//   KINDS = ['board', 'brief'], CONFIRMS = ['abandonConfirm']   what the router sends here (techbay.js, shipyard.js and
//   pledge.js export theirs the same way)
//
// API DETAILS THE CONTRACT LEAVES OPEN (chosen here; pledge.js uses the same frame)
//   ctx    the HUD canvas's 2D context, or a HudKit. The kit used is frame.kit (the HUD's HudKit, as the other screens
//          take it), else ctx when it is a HudKit, else one kept per context and sized from frame.W, frame.H, frame.dpr
//          (or from the canvas).
//   frame  plain object, every field optional:
//     t, dt      seconds on a steady clock and this frame's step (cursor breathing, typing, hold rings). Missing: own clock.
//     w          the world: the header reads w.c.gold (or frame.gold) and, without frame.view, w.c.rep / w.c.ally.
//     view       allegianceView(w.c) (40 3.6): the header's tier word comes from its chips.
//     players    the seated players [{ device, seat }] (G.players). The footer prints one chip per device type in the crew.
//     menuOf     (device) -> that device's menu struct (input.menuOf). Used by the oath hold (pledge.js).
//     sfx        (name) -> void: UI sounds 'move', 'ok', 'back', 'deny', 'accept' (main.js routes them to audio).
//     preview    OUT. This screen never sets it (no ship here); pledge.js does.
//   Module state (cursor, typing clock, the last board seen, so the brief keeps its list on the left) lives here, keyed
//   by node id and offer uid; `reset()` clears it.
//
// HELPERS shared with pledge.js: kitFor, clockOf, dtOf, openScreen, closeScreen, linesOf, fitLines, drawLines, bubble,
//   button, footer, devTypes, verbChip, verbChips, okChip, sfx, pick, PNAME. Menu-verb chips come from bindings.js
//   (menuChip); the footer sits at y 640, centred, as on the tech bay and the shipyard.
import { HudKit, COL, ROLE_COLOR, ROLE_NAME, TIER_COLOR } from '../render/hudkit.js';
import { drawPortrait } from '../render/portraits.js';
import { FACTIONS, PLANETS } from '../sim/data.js';
import { REP } from '../sim/campdata.js';
import { menuChip } from '../bindings.js';
import { drawConfirm, confirmInput } from './techbay.js';

// What the router sends here (as techbay.js and shipyard.js export theirs): the board and brief nodes, and the
// abandonConfirm pop-up, drawn over the last board this module drew with the tech bay's confirm (70 4.7).
export const KINDS = ['board', 'brief'];
export const CONFIRMS = ['abandonConfirm'];

const SW = 1280, SH = 720, TAU = Math.PI * 2;
const NO = Object.freeze({});
export const PNAME = Object.freeze(Object.fromEntries(PLANETS.map((p) => [p.id, p.name])));
const PFAC = Object.freeze(Object.fromEntries(PLANETS.map((p) => [p.id, p.faction])));
const INK = '#1b1830', CREAM = '#fdf7ea', GOLD = '#ffd34d';
const HEAT_WORD = ['', 'MILD', 'SPICY', 'EXTRA SPICY'];
const HEAT_COL = ['#667196', '#ffc94d', '#ff8a3d', '#ff5a4a'];
const OBJ_ICON = { goto: 'goto', destroy: 'destroy', scan: 'scan', escort: 'escort', defend: 'defend', collect: 'collect',
  deliver: 'deliver', disable: 'disable', evade: 'evade', stealth: 'stealth', survive: 'survive' };
// Menu-verb chips per device type (70 1.5) from bindings.js; 'move' is its 'nav' chip (Stick, WASD, Arrows).
const MENU_TYPES = ['pad', 'kb1', 'kb2'];
export const verbChip = (type, verb) => menuChip(type, verb === 'move' ? 'nav' : verb) || '?';
const PILL = {
  'AMBUSH LIKELY': ['#ff9a7a', 'warn'], REINFORCEMENTS: ['#ffb02e', 'arrow'], TIMER: ['#ffb02e', 'hourglass'],
};
const TYPE_CPS = 90;   // brief typing speed, characters per second (v1)

// ------------------------------------------------------------------ shared helpers

const kits = new WeakMap();
export function kitFor(ctx, frame = NO) {
  if (frame.kit instanceof HudKit) return frame.kit;
  if (ctx instanceof HudKit || (ctx && typeof ctx.units === 'function' && ctx.ctx && typeof ctx.ctx.fillText === 'function')) return ctx;
  let k = kits.get(ctx);
  if (!k) { k = new HudKit(ctx); kits.set(ctx, k); }
  const cv = ctx.canvas, dpr = frame.dpr || (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
  const W = frame.W || (cv ? cv.width / dpr : SW), H = frame.H || (cv ? cv.height / dpr : SH);
  if (k.W !== W || k.H !== H || k.dpr !== dpr) k.resize(W, H, dpr);
  return k;
}

const CLK = { t: 0, last: -1 };
export function clockOf(frame = NO) {
  if (Number.isFinite(frame.t)) return frame.t;
  const now = performance.now() / 1000;
  if (CLK.last >= 0) CLK.t += Math.min(0.1, now - CLK.last);
  CLK.last = now;
  return CLK.t;
}
export const dtOf = (frame = NO) => (Number.isFinite(frame.dt) ? Math.max(0, Math.min(0.1, frame.dt)) : 1 / 60);
export const sfx = (frame, name) => { if (frame && typeof frame.sfx === 'function') frame.sfx(name); };

// Call option i's act (disabled: deny), with the sound of the verb that picked it. The only way a screen changes anything.
export function pick(node, i, frame, sound = 'ok') {
  const o = node && node.options && node.options[i];
  if (!o || typeof o.act !== 'function') return false;
  if (o.disabled) { sfx(frame, 'deny'); return false; }
  sfx(frame, sound);
  o.act();
  return true;
}

// Units transform, the dim backdrop over the whole window, then the safe frame's origin. closeScreen restores.
const OF = { ox: 0, oy: 0 };
export function openScreen(kit, backdrop) {
  const c = kit.ctx;
  c.save();
  kit.units();
  c.textBaseline = 'middle'; c.globalAlpha = 1; c.setLineDash([]);
  OF.ox = (kit.Wu - SW) / 2; OF.oy = (kit.Hu - SH) / 2;
  kit.ox = OF.ox; kit.oy = OF.oy;   // the safe frame's origin, as techbay.screenBegin leaves it (its drawConfirm reads it)
  if (backdrop) { c.fillStyle = backdrop; c.fillRect(0, 0, kit.Wu, kit.Hu); }
  return OF;
}
export const enterFrame = (kit) => kit.ctx.translate(OF.ox, OF.oy);
export const closeScreen = (kit) => kit.ctx.restore();

// Wrapped lines, cached (a screen redraws the same strings every frame).
const WRAP = new Map();
export function linesOf(kit, str, maxW, size, weight = 600, maxLines = 99) {
  const key = size + '|' + weight + '|' + Math.round(maxW) + '|' + maxLines + '|' + str;
  let L = WRAP.get(key);
  if (!L) { if (WRAP.size > 400) WRAP.clear(); L = kit.lines(String(str ?? ''), maxW, size, weight, maxLines); WRAP.set(key, L); }
  return L;
}
// The biggest size in `sizes` whose wrapped text fits h (else the smallest, cut with '…'). -> { L, size, lh }
const FIT = { L: null, size: 15, lh: 19.5 };
export const SIZES_BIG = Object.freeze([16, 15, 14, 13]), SIZES_BRIEF = Object.freeze([15, 14, 13]);
export function fitLines(kit, str, w, h, sizes = SIZES_BIG, lh = 1.3, weight = 600) {
  for (let i = 0; i < sizes.length; i++) {
    const s = sizes[i], n = Math.max(1, Math.floor(h / (s * lh)));
    const L = linesOf(kit, str, w, s, weight, i === sizes.length - 1 ? n : 99);
    if (L.length <= n || i === sizes.length - 1) { FIT.L = L; FIT.size = s; FIT.lh = s * lh; return FIT; }
  }
  return FIT;
}
// Draws lines top-down from the centre of the first line; `chars` types them on (Infinity: all). -> y after the last.
export function drawLines(kit, L, x, y, size, color, lh, weight = 600, align = 'left', chars = Infinity) {
  const c = kit.ctx;
  kit.font(size, weight); c.textAlign = align; c.fillStyle = color;
  let left = chars, yy = y;
  for (let i = 0; i < L.length && left > 0; i++) {
    const s = L[i];
    c.fillText(left >= s.length ? s : s.slice(0, left), x, yy);
    if (kit.probe) kit.probe(align === 'left' ? x : align === 'right' ? x - kit.measure(s, size, weight) : x - kit.measure(s, size, weight) / 2, yy - size * 0.6, kit.measure(s, size, weight), size * 1.2);
    left -= s.length + 1; yy += lh;
  }
  return yy;
}
export const charCount = (L) => { let n = 0; for (let i = 0; i < L.length; i++) n += L[i].length + 1; return n; };

// A comic speech bubble with a tail toward (tx, ty) from its left edge.
export function bubble(kit, x, y, w, h, tx, ty, o = NO) {
  const c = kit.ctx, by = Math.max(y + 22, Math.min(y + h - 22, ty)), r = o.r || 16;
  const tail = () => { c.beginPath(); c.moveTo(x + 3, by - 12); c.lineTo(tx, ty); c.lineTo(x + 3, by + 12); c.closePath(); };
  c.save();
  c.fillStyle = 'rgba(0,0,0,0.35)'; c.translate(4, 5);
  tail(); c.fill(); c.beginPath(); c.roundRect(x, y, w, h, r); c.fill();
  c.translate(-4, -5);
  c.strokeStyle = o.line || INK; c.lineWidth = 5; c.lineJoin = 'round';
  tail(); c.stroke(); c.beginPath(); c.roundRect(x, y, w, h, r); c.stroke();
  c.fillStyle = o.fill || CREAM;
  tail(); c.fill(); c.beginPath(); c.roundRect(x, y, w, h, r); c.fill();
  if (o.gold) { c.strokeStyle = GOLD; c.lineWidth = 2; c.beginPath(); c.roundRect(x + 5, y + 5, w - 10, h - 10, r - 5); c.stroke(); }
  c.restore();
  if (kit.probe) kit.probe(x, y, w, h);
}

// A button. o: { sel, disabled, gold (filled primary), ghost (no fill, grey), warn, t, size, cost, shake, why, align,
// chip }. chip: the ok key's label, drawn before the label while the button is under the cursor (as the tech bay's
// confirm buttons and the swap screen's do), so every screen says which button presses it.
const CHIP_ON_GOLD = Object.freeze({ fill: 'rgba(27,24,48,0.78)', line: '#8a5a10' });
export function button(kit, x, y, w, h, label, o = NO) {
  const c = kit.ctx, t = o.t || 0, sel = !!o.sel, size = o.size || 16;
  x += o.shake || 0;
  const breathe = 0.7 + 0.3 * (0.5 + 0.5 * Math.sin(t * 5));
  c.save();
  if (o.gold && !o.disabled) {
    const g = c.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#ffe68a'); g.addColorStop(1, '#f0b429');
    c.fillStyle = 'rgba(0,0,0,0.35)'; c.beginPath(); c.roundRect(x + 2, y + 4, w, h, 10); c.fill();
    c.fillStyle = g; c.beginPath(); c.roundRect(x, y, w, h, 10); c.fill();
    c.globalAlpha = 0.35; c.fillStyle = '#ffffff'; c.beginPath(); c.roundRect(x + 4, y + 3, w - 8, h * 0.36, 7); c.fill(); c.globalAlpha = 1;
    c.lineWidth = 2; c.strokeStyle = '#8a5a10'; c.beginPath(); c.roundRect(x, y, w, h, 10); c.stroke();
    if (sel) { c.globalAlpha = breathe; c.lineWidth = 3; c.strokeStyle = '#ffffff'; c.beginPath(); c.roundRect(x - 4, y - 4, w + 8, h + 8, 13); c.stroke(); c.globalAlpha = 1; }
  } else {
    if (!o.ghost || sel) { c.fillStyle = sel ? 'rgba(255,211,77,0.18)' : 'rgba(255,255,255,0.06)'; c.beginPath(); c.roundRect(x, y, w, h, 10); c.fill(); }
    if (sel) { c.globalAlpha = breathe; c.lineWidth = 3; c.strokeStyle = o.disabled ? COL.dim : GOLD; c.beginPath(); c.roundRect(x, y, w, h, 10); c.stroke(); c.globalAlpha = 1; }
    else if (!o.ghost) { c.lineWidth = 1.5; c.strokeStyle = '#39415e'; c.beginPath(); c.roundRect(x, y, w, h, 10); c.stroke(); }
  }
  c.restore();
  const ink = o.gold && !o.disabled ? COL.ink : o.disabled ? COL.disabled : o.ghost ? (sel ? '#ffffff' : COL.dim) : o.warn ? '#ff9a7a' : sel ? '#ffffff' : '#dfe6ff';
  const costW = o.cost != null ? kit.measure(String(o.cost), 15, 700) + 26 : 0;
  const align = o.align || 'center', pad = 16, weight = sel || o.gold ? 700 : 600;
  const chip = sel && o.chip && !o.disabled ? o.chip : null, chipW = chip ? kit.chipWidth(chip) + 8 : 0;
  const str = kit.fit(String(label ?? ''), w - pad * 2 - costW - chipW, size, weight);
  let lx = align === 'left' ? x + pad : x + (w - costW) / 2 - (chipW + kit.measure(str, size, weight)) / 2;
  if (chip) { kit.chip(chip, lx, y + h / 2, o.gold ? CHIP_ON_GOLD : NO); lx += chipW; }
  kit.text(str, lx, y + h / 2 + 0.5, size, ink, 'left', weight);
  if (o.cost != null) {
    kit.text(String(o.cost), x + w - pad, y + h / 2 + 0.5, 15, o.gold ? COL.ink : GOLD, 'right', 700);
    kit.icon('coin', x + w - pad - costW + 9, y + h / 2, 15, o.gold ? COL.ink : GOLD);
  }
}

// Device types in the crew, in seat order (default: a pad).
const TYPES = [];
export function devTypes(frame = NO) {
  TYPES.length = 0;
  const P = frame.players;
  if (P) for (let i = 0; i < P.length; i++) { const d = P[i] && P[i].device, ty = d && d.type; if (MENU_TYPES.includes(ty) && !TYPES.includes(ty)) TYPES.push(ty); }
  if (!TYPES.length) TYPES.push('pad');
  return TYPES;
}
// The ok chip of the first device aboard: the chip a selected button shows (button's `chip`)
export const okChip = (frame) => verbChip(devTypes(frame)[0], 'ok');
// One chip per device type for a menu verb ('ok', 'back', 'move'); -> width
export function verbChips(kit, verb, x, y, frame) {
  const T = devTypes(frame);
  let xx = x;
  for (let i = 0; i < T.length; i++) { if (i) xx += 4; xx += kit.chip(verbChip(T[i], verb), xx, y); }
  return xx - x;
}
// "[chip] words · [chip] words" from x: left-aligned, right-aligned to x, or centred on x (the board and the tech bay
// centre theirs on 640). items: [[verb, words], ...]
export function footer(kit, x, y, items, frame, align = 'left') {
  if (align === 'right' || align === 'center') {
    let w = 0;
    for (let i = 0; i < items.length; i++) w += footW(kit, items[i], frame) + (i ? 26 : 0);
    x -= align === 'center' ? w / 2 : w;
  }
  let xx = x;
  for (let i = 0; i < items.length; i++) {
    if (i) { kit.text('·', xx + 11, y, 14, COL.disabled, 'center', 700); xx += 26; }
    xx += verbChips(kit, items[i][0], xx, y, frame) + 7;
    kit.text(items[i][1], xx, y + 0.5, 14, COL.label, 'left', 600); xx += kit.measure(items[i][1], 14, 600);
  }
  return xx - x;
}
function footW(kit, it, frame) {
  const T = devTypes(frame);
  let w = 0;
  for (let i = 0; i < T.length; i++) w += kit.chipWidth(verbChip(T[i], it[0])) + (i ? 4 : 0);
  return w + 7 + kit.measure(it[1], 14, 600);
}

function tierFor(frame, f) {
  const v = frame.view;
  if (v && v.chips) for (let i = 0; i < v.chips.length; i++) if (v.chips[i].faction === f) return v.chips[i].tier;
  const c = frame.w && frame.w.c;
  if (!c || !c.rep || !(f in c.rep)) return null;
  if (c.ally === f) return 'ALLIED';
  const r = c.rep[f];
  return r < REP.hostile ? 'HOSTILE' : r < REP.neutral ? 'WARY' : r < REP.friendly ? 'NEUTRAL' : 'FRIENDLY';
}
const goldOf = (frame) => (Number.isFinite(frame.gold) ? frame.gold : frame.w && frame.w.c && Number.isFinite(frame.w.c.gold) ? frame.w.c.gold : null);

// "MISSIONS · Hopperion · The Plushies · FRIENDLY" and the gold (70 6.1 header; tech bay style).
export function header(kit, word, planet, faction, frame) {
  const F = FACTIONS[faction];
  kit.text(word, 28, 45, 22, F ? F.color : GOLD, 'left', 700);
  let x = 28 + kit.measure(word, 22, 700) + 10;
  const tier = tierFor(frame, faction);
  for (let i = 0; i < 3; i++) {
    const s = i === 0 ? PNAME[planet] : i === 1 ? F && F.name : tier;
    if (!s) continue;
    kit.text('·', x + 3, 46, 15, '#cfe3ff', 'center', 700); x += 14;
    kit.text(s, x, 46, 15, i === 2 ? TIER_COLOR[s] || '#ffffff' : '#cfe3ff', 'left', i === 2 ? 700 : 600);
    x += kit.measure(s, 15, i === 2 ? 700 : 600) + 10;
  }
  const gold = goldOf(frame);
  if (gold != null) {
    const s = String(gold);
    kit.text(s, 1252, 45, 18, GOLD, 'right', 700);
    kit.icon('coin', 1252 - kit.measure(s, 18, 700) - 14, 45, 18, GOLD);
  }
  // the faction-coloured rule under the header, as on the tech bay and the shipyard
  const c = kit.ctx, ga = c.globalAlpha;
  c.globalAlpha = ga * 0.5; c.fillStyle = F ? F.color : GOLD; c.fillRect(28, 64, 1224, 1.5); c.globalAlpha = ga;
}

// ------------------------------------------------------------------ module state

const S = { key: '', mode: 'board', sel: 0, btn: 0, t0: 0, skip: false, board: null, boardText: null, boardPlanet: null, briefUid: null, briefLen: 0, deny: -9, denyIdx: -1, t: 0, under: null };
export function reset() { S.key = ''; S.sel = 0; S.btn = 0; S.board = null; S.boardText = null; S.briefUid = null; S.deny = -9; S.under = null; }

const uidOf = (o) => (o ? (o.uid ?? o.tpl ?? o.title ?? null) : null);
const modeOf = (node) => (node.kind === 'brief' || node.id === 'brief' ? 'brief' : node.data && node.data.active ? 'active' : 'board');
const indexOfKey = (node, key) => { const O = node.options || []; for (let i = 0; i < O.length; i++) if (O[i] && O[i].key === key) return i; return -1; };

// The cards of a board node: data.offers, else a stand-in built from its offer:<i> options (a plain node).
function offersOf(node) {
  const d = node.data || NO;
  if (Array.isArray(d.offers)) return d.offers.every(Boolean) ? d.offers : d.offers.map((o) => o || NO);   // never a null card
  const O = node.options || [], out = [];
  for (let i = 0; i < O.length; i++) if (O[i] && /^offer:/.test(O[i].key)) out.push({ title: String(O[i].label || '').replace(/^★\s*/, ''), locked: !!O[i].disabled, lockText: O[i].why || null, story: O[i].tone === 'star' ? 1 : 0 });
  return out;
}

function sync(node, t) {
  S.t = t;
  const mode = modeOf(node), d = node.data || NO;
  const key = mode + ':' + (node.planet || '') + ':' + (mode === 'brief' ? uidOf(d.offer) : mode === 'active' ? uidOf(d.active) : '');
  if (key !== S.key) {
    const was = S.key;
    S.key = key; S.mode = mode; S.t0 = t; S.skip = false; S.deny = -9;
    if (mode === 'brief') {
      const a = indexOfKey(node, 'accept'); S.btn = a >= 0 ? a : 0; S.briefUid = uidOf(d.offer);
      S.briefLen = String((d.offer && d.offer.brief) || node.text || '').length + 1;
      if (S.boardPlanet !== node.planet) { S.board = null; S.boardText = null; }
    } else S.btn = 0;
    if (mode === 'board') {
      const L = offersOf(node);
      let i = -1;
      if (S.briefUid != null && was.startsWith('brief:')) for (let j = 0; j < L.length; j++) if (uidOf(L[j]) === S.briefUid) i = j;
      if (i < 0 && !was.startsWith('brief:')) { i = 0; for (let j = 0; j < L.length; j++) if (!L[j].locked) { i = j; break; } }
      S.sel = Math.max(0, Math.min(L.length - 1, i < 0 ? S.sel : i));
    }
  }
  if (mode === 'board') {
    S.board = d.active ? null : d; S.boardText = node.text; S.boardPlanet = node.planet;
    const n = offersOf(node).length;   // a board rebuilt with fewer offers (one was accepted) keeps a valid cursor
    if (S.sel >= n) S.sel = Math.max(0, n - 1);
  }
  return mode;
}

// ------------------------------------------------------------------ input

export function input(node, m, frame = NO) {
  if (!node || !m) return false;
  if (node.kind === 'confirm') return confirmInput(node, m, frame);   // abandonConfirm: the tech bay's pop-up rules
  const t = clockOf(frame), mode = sync(node, t), O = node.options || [];
  if (mode === 'board') {
    const n = offersOf(node).length;
    if (n > 1 && m.up) { S.sel = (S.sel + n - 1) % n; sfx(frame, 'move'); }
    if (n > 1 && m.down) { S.sel = (S.sel + 1) % n; sfx(frame, 'move'); }
    if (m.ok && n) {
      const i = indexOfKey(node, 'offer:' + S.sel), o = O[i];
      if (!o || o.disabled || typeof o.act !== 'function') { S.deny = t; S.denyIdx = S.sel; sfx(frame, 'deny'); return false; }
      return pick(node, i, frame, 'ok');
    }
    if (m.back && node.back != null) return pick(node, node.back, frame, 'back');
    return false;
  }
  // brief and active: the node's options are buttons
  const n = O.length;
  if (n > 1 && (m.left || m.up)) { S.btn = (S.btn + n - 1) % n; sfx(frame, 'move'); }
  if (n > 1 && (m.right || m.down)) { S.btn = (S.btn + 1) % n; sfx(frame, 'move'); }
  if (m.ok && n) {
    if (mode === 'brief' && !S.skip && typedChars(t) < S.briefLen) { S.skip = true; return false; }
    if (O[S.btn] && O[S.btn].disabled) { S.deny = t; S.denyIdx = S.btn; }
    return pick(node, S.btn, frame, S.btn === indexOfKey(node, 'accept') ? 'accept' : 'ok');
  }
  if (m.back && node.back != null) return pick(node, node.back, frame, 'back');
  return false;
}
const typedChars = (t) => (S.skip ? Infinity : Math.max(0, (t - S.t0 - 0.15) * TYPE_CPS));

// ------------------------------------------------------------------ draw

export function draw(node, ctx, frame = NO) {
  if (!node) return;
  const kit = kitFor(ctx, frame);
  openScreen(kit, 'rgba(4,6,18,0.90)');
  enterFrame(kit);
  if (node.kind === 'confirm') {
    // a pop-up (70 4.7) over the frozen board that opened it, in the planet faction's colour
    const base = S.under, F = FACTIONS[PFAC[node.planet || (base && base.planet)]];
    if (base) drawScreen(base, kit, frame);
    else header(kit, 'MISSIONS', node.planet, PFAC[node.planet], frame);
    drawConfirm(node, kit, frame, F ? F.color : null);
  } else { S.under = node; drawScreen(node, kit, frame); }
  closeScreen(kit);
}

function drawScreen(node, kit, frame) {
  const t = clockOf(frame), mode = sync(node, t), d = node.data || NO;
  const planet = node.planet || S.boardPlanet, pf = PFAC[planet] || (node.speaker && node.speaker.faction);
  header(kit, 'MISSIONS', planet, pf, frame);

  // the list: the board's cards, the one IN PROGRESS card, or (brief) the last board with the briefed card picked
  let list, sel, focus;
  if (mode === 'active') { list = null; focus = activeOf(d.active, frame); }
  else if (mode === 'board') { list = offersOf(node); sel = S.sel; focus = list[sel] || null; }
  else {
    focus = d.offer || null;
    const B = S.board, L = B && Array.isArray(B.offers) ? B.offers : null;
    sel = -1;
    if (L) for (let j = 0; j < L.length; j++) if (uidOf(L[j]) === uidOf(focus)) sel = j;
    list = sel >= 0 ? L : focus ? [focus] : [];
    if (sel < 0) sel = 0;
  }
  const greet = mode === 'brief' ? S.boardText : node.text;
  greeting(kit, greet);
  let yEnd;
  if (mode === 'active') { card(kit, 28, 112, focus, true, true, t, node, 0); yEnd = 210; }
  else {
    const n = list.length, first = Math.max(0, Math.min(n - 4, sel - 3));
    for (let i = first; i < Math.min(n, first + 4); i++) {
      const y = 112 + (i - first) * 108;
      const dim = mode === 'brief' && i !== sel ? 0.45 : 1;
      card(kit, 28, y, list[i], i === sel, false, t, node, i, dim);
    }
    if (first > 0) kit.icon('up', 268, 106, 10, COL.dim);
    if (first + 4 < n) kit.icon('down', 268, 112 + 4 * 108 - 4, 10, COL.dim);
    yEnd = 112 + Math.min(4, n) * 108 - 10;
    if (!n) kit.wrap('No jobs on the board right now.', 268, 160, 440, 15, COL.dim, 'center');
  }
  notes(kit, greet, yEnd);
  briefing(kit, node, mode, focus, t, frame);

  // footer (y 640)
  const O = node.options || [];
  const backL = node.back != null && O[node.back] ? String(O[node.back].label || 'back').toLowerCase() : 'back';
  if (mode === 'board') footer(kit, 640, 640, list.length ? [['move', 'choose'], ['ok', 'look closer'], ['back', backL]] : [['back', backL]], frame, 'center');
  else footer(kit, 640, 640, [['move', 'choose'], ['ok', 'pick'], ['back', backL]], frame, 'center');
}

function greeting(kit, text) {
  if (!text) return;
  const first = String(text).split('\n')[0];
  drawLines(kit, linesOf(kit, first, 480, 15, 600, 2), 28, 79, 15, '#dfe6ff', 18);
}
// Lines after the first paragraph of the board text ("Bigger trouble needs a bigger ship...") go under the cards.
function notes(kit, text, yEnd) {
  if (!text) return;
  const parts = String(text).split('\n').slice(1).filter((s) => s.trim());
  let y = yEnd + 26;
  for (let i = 0; i < parts.length && y < 612; i++) {
    const L = linesOf(kit, parts[i], 448, 14, 600, Math.max(1, Math.floor((626 - y) / 18)));
    kit.icon('info', 38, y, 16, '#ffe27a');
    y = drawLines(kit, L, 56, y, 14, '#ffe27a', 18) + 6;
  }
}

// ------------------------------------------------------------------ cards

// The held mission (40 5.4): data.active.stage is 1-based (missionHint's), so the current stage's index is stage - 1.
// data.active has no plan, bonus text or shine; they are read (never written) from the instance itself, w.c.mission
// (90 3.7), when its uid matches. The merged copy is made once per data.active object.
const ACTIVE = new WeakMap();
function activeOf(a, frame) {
  if (!a || (a.plan && a.shine)) return a;
  const m = frame && frame.w && frame.w.c && frame.w.c.mission;
  const live = m && m.uid === a.uid ? m : null;
  let o = ACTIVE.get(a);
  if (!o || o.src !== live) {
    o = { ...a, src: live };
    if (live) for (const k of ['plan', 'bonusText', 'shine']) if (o[k] == null && live[k] != null) o[k] = live[k];
    ACTIVE.set(a, o);
  }
  return o;
}
const stageAt = (o) => Math.max(0, (o.stage | 0) - 1);

function tagOf(o, active) {
  if (active) return ['IN PROGRESS', '#8dffa8', COL.ink, null, null];
  const tag = o.tag || (o.legend ? 'legend' : o.story === 3 ? 'final' : o.story > 0 ? 'story' : 'odd');
  if (tag === 'faction') { const F = FACTIONS[o.giver]; return [F ? F.short.toUpperCase() : 'FACTION', '#0d1330', F ? F.color : '#ffffff', null, F ? F.color : '#ffffff']; }
  if (tag === 'signature') return ['ONLY HERE', '#12404a', '#9ff3ff', 'planet', '#9ff3ff'];
  if (tag === 'story') return [`STORY ${o.story || 1} OF 3`, GOLD, COL.ink, o.locked ? 'lock' : 'star', null];
  if (tag === 'final') return ['FINAL BATTLE', GOLD, COL.ink, o.locked ? 'lock' : 'star', null];
  if (tag === 'legend') return ['LEGEND', GOLD, COL.ink, 'crown', null];
  return ['ODD JOB', '#3a4466', '#dfe6ff', null, null];
}
function pill(kit, x, y, text, fill, ink, icon, line, size = 12) {
  const c = kit.ctx, tw = kit.measure(text, size, 700), iw = icon ? size + 4 : 0, w = tw + iw + 16, h = size + 6;
  c.beginPath(); c.roundRect(x, y - h / 2, w, h, h / 2); c.fillStyle = fill; c.fill();
  if (line) { c.lineWidth = 1.5; c.strokeStyle = line; c.stroke(); }
  if (icon) kit.icon(icon, x + 8 + size / 2, y, size, ink, ICON_FILL);
  kit.text(text, x + 8 + iw, y + 0.5, size, ink, 'left', 700);
  return w;
}
const ICON_FILL = { fill: true };
const HOLLOW = { hollow: true };

// One offer card, 480 x 98 (70 6.1). active: the held mission (data.active).
function card(kit, x, y, o, sel, active, t, node, i, dim = 1) {
  const c = kit.ctx, w = 480, h = 98;
  if (!o) return;
  const locked = !!o.locked, G = FACTIONS[o.giver], T = FACTIONS[o.target];
  const shake = S.denyIdx === i && t - S.deny < 0.4 ? Math.sin((t - S.deny) * 70) * 4 * (1 - (t - S.deny) / 0.4) : 0;
  x += shake;
  const ga = c.globalAlpha;
  c.globalAlpha = ga * dim * (locked ? 0.6 : 1);
  const story = o.story > 0 || o.legend || o.tag === 'legend';
  kit.panel(x, y, w, h, sel ? GOLD : story ? '#c9a23a' : G ? G.color : '#5a6a9a', sel ? 0.95 : 0.84);
  if (sel) {
    c.save(); c.globalAlpha = ga * dim * (0.65 + 0.35 * (0.5 + 0.5 * Math.sin(t * 5)));
    c.lineWidth = 3; c.strokeStyle = GOLD; c.beginPath(); c.roundRect(x - 3, y - 3, w + 6, h + 6, 10); c.stroke(); c.restore();
  }
  // row 1: tag pill and level
  const [tx, tf, ti, tic, tl] = tagOf(o, active);
  let px = x + 14 + pill(kit, x + 14, y + 18, tx, tf, ti, tic, tl) + 10;
  if (Number.isFinite(o.level)) kit.text(`LEVEL ${o.level}`, px, y + 18.5, 12, COL.dim, 'left', 700);
  // reward on the right
  if (Number.isFinite(o.gold)) {
    const s = String(o.gold);
    kit.text(s, x + w - 14, y + 22, 16, GOLD, 'right', 700);
    kit.icon('coin', x + w - 14 - kit.measure(s, 16, 700) - 12, y + 22, 16, GOLD);
    if (o.bonusGold > 0) kit.text(`+${o.bonusGold} bonus`, x + w - 14, y + 42, 12, '#ffe27a', 'right', 700);
  }
  // row 2: title
  kit.text(kit.fit(o.title || '', w - 28 - 96, 18, 700), x + 14, y + 45, 18, locked ? COL.label : '#ffffff', 'left', 700);
  // row 3: the stage kinds joined by arrows, or (held mission) its stages ticked off
  const plan = Array.isArray(o.plan) ? o.plan : null;
  if (active) {
    const n = Math.max(1, o.stages || (plan ? plan.length : 1)), at = stageAt(o);
    for (let k = 0; k < Math.min(n, 12); k++) {
      const cx = x + 23 + k * 26;
      if (k < at) kit.icon('tick', cx, y + 68, 16, COL.good);
      else if (k === at) kit.icon('arrow', cx, y + 68, 14, '#ffe27a', ICON_FILL);
      else { c.beginPath(); c.arc(cx, y + 68, 5, 0, TAU); c.lineWidth = 1.5; c.strokeStyle = COL.disabled; c.stroke(); }
    }
    kit.text(kit.fit(`Stage ${Math.min(n, at + 1)} of ${n}`, 160, 12, 700), x + 23 + Math.min(n, 12) * 26, y + 68.5, 12, COL.label, 'left', 700);
  } else if (plan && plan.length && !locked) {
    let ix = x + 23;
    for (let k = 0; k < plan.length && k < 9; k++) {
      if (k) { kit.icon('arrow', ix - 1, y + 67, 8, COL.dim, ICON_FILL); ix += 12; }
      kit.icon(OBJ_ICON[plan[k].obj] || 'diamond', ix + 9, y + 67, 19, '#dfe6ff');
      ix += 27;
    }
  } else if (o.main && !locked) kit.icon(OBJ_ICON[o.main] || 'diamond', x + 32, y + 67, 19, '#dfe6ff');
  // row 4 (12u): heat, against whom, who shines; or the lock reason; or what to do now
  const ry = y + 86;
  if (locked) {
    kit.icon('lock', x + 21, ry, 13, '#ff9a7a');
    kit.text(kit.fit(o.lockText || 'Not yet', w - 50, 12, 700), x + 34, ry + 0.5, 12, '#ff9a7a', 'left', 700);
  } else if (active) {
    if (o.goal) { kit.text('NOW:', x + 14, ry + 0.5, 12, '#ffe27a', 'left', 700); kit.text(kit.fit(o.goal, w - 70, 12, 600), x + 50, ry + 0.5, 12, '#ffffff'); }
  } else {
    let hx = x + 14;
    if (o.heat > 0) {
      const heat = Math.max(1, Math.min(3, o.heat | 0));
      for (let k = 0; k < 3; k++) kit.icon('chilli', hx + 7 + k * 15, ry, 14, k < heat ? HEAT_COL[heat] : COL.disabled, k < heat ? ICON_FILL : HOLLOW);
      hx += 52;
      kit.text(HEAT_WORD[heat], hx, ry + 0.5, 12, HEAT_COL[heat], 'left', 700); hx += kit.measure(HEAT_WORD[heat], 12, 700) + 12;
    }
    if (T) {
      kit.text('against', hx, ry + 0.5, 12, COL.dim, 'left', 600); hx += kit.measure('against', 12, 600) + 13;
      kit.emblem(o.target, hx, ry, 16); hx += 13;
      kit.text(T.short, hx, ry + 0.5, 12, T.color, 'left', 700);
    }
    const sh = Array.isArray(o.shine) ? o.shine : null;
    if (sh) for (let k = 0; k < sh.length; k++) kit.icon(sh[k], x + w - 22 - (sh.length - 1 - k) * 22, ry, 16, ROLE_COLOR[sh[k]] || '#ffffff');
  }
  c.globalAlpha = ga;
}

// ------------------------------------------------------------------ the briefing panel (528, 76, 724, 540)

function briefing(kit, node, mode, o, t, frame) {
  const c = kit.ctx, X = 528, Y = 76, W = 724, H = 540;
  const G = o && FACTIONS[o.giver];
  kit.panel(X, Y, W, H, mode === 'brief' ? GOLD : G ? G.color : '#5a6a9a', 0.92);
  if (mode === 'brief') {
    c.save(); c.globalAlpha = 0.7 + 0.3 * (0.5 + 0.5 * Math.sin(t * 3));
    c.lineWidth = 3; c.strokeStyle = GOLD; c.beginPath(); c.roundRect(X - 2, Y - 2, W + 4, H + 4, 10); c.stroke(); c.restore();
  }
  // speaker (portrait frame 110 x 120 at (548, 96)) and the bubble
  const sp = node.speaker || (G ? { faction: o.giver, name: G.name, mood: 'neutral' } : null);
  if (sp) {
    drawPortrait(c, 603, 156, 48, sp, t, { slot: 61, key: mode === 'brief' ? 'b' + uidOf(o) : node.id });
    if (sp.name) kit.text(kit.fit(sp.name, 150, 13, 700), 603, 230, 13, '#ffffff', 'center', 700);
    const SF = FACTIONS[sp.faction];
    if (SF) kit.text(SF.short, 603, 247, 12, SF.color, 'center', 700);
  }
  const locked = o && o.locked;
  const say = mode === 'active' ? (o && o.brief) || node.text : locked ? o.lockText : o ? o.brief : node.text;
  bubble(kit, 688, 96, 544, 170, 664, 146, { gold: mode === 'brief' });
  if (say) {
    const F = fitLines(kit, say, 516, 146, SIZES_BRIEF);
    const chars = mode === 'brief' ? typedChars(t) : Infinity, all = charCount(F.L);
    drawLines(kit, F.L, 702, 96 + 12 + F.size * 0.75, F.size, INK, F.lh, 600, 'left', chars);
    if (chars < all && Math.sin(t * 12) > 0) caret(kit, F, chars, 702, 96 + 12 + F.size * 0.75);
  }
  if (!o || locked) { buttons(kit, node, mode, t, frame); return; }

  // THE PLAN
  let y = 284;
  kit.text('THE PLAN', 548, y, 12, COL.dim, 'left', 700);
  if (Number.isFinite(o.level)) kit.text(`LEVEL ${o.level}`, 1232, y, 12, COL.dim, 'right', 700);
  c.fillStyle = 'rgba(142,160,204,0.25)'; c.fillRect(548 + kit.measure('THE PLAN', 12, 700) + 10, y, 1232 - 548 - kit.measure('THE PLAN', 12, 700) - 20 - (Number.isFinite(o.level) ? kit.measure(`LEVEL ${o.level}`, 12, 700) + 10 : 0), 1);
  y += 22;
  const plan = Array.isArray(o.plan) && o.plan.length ? o.plan : null;
  if (mode === 'active') {
    const n = Math.max(1, o.stages || (plan ? plan.length : 1)), at = stageAt(o);
    for (let k = 0; k < n && k < 8; k++, y += 24) {
      if (k < at) kit.icon('tick', 560, y, 16, COL.good);
      else if (k === at) kit.icon('arrow', 560, y, 15, '#ffe27a', ICON_FILL);
      else { c.beginPath(); c.arc(560, y, 6, 0, TAU); c.lineWidth = 1.5; c.strokeStyle = COL.disabled; c.stroke(); }
      const row = plan && plan[k];
      if (row) kit.icon(OBJ_ICON[row.obj] || 'diamond', 586, y, 18, k < at ? COL.dim : '#cfe3ff');
      const txt = row ? row.text : k < at ? 'Done!' : k === at ? o.goal || '' : 'Still to come';
      kit.text(kit.fit(txt || '', 620, 14, k === at ? 700 : 600), row ? 604 : 578, y + 0.5, 14, k === at ? '#ffffff' : k < at ? COL.dim : COL.label, 'left', k === at ? 700 : 600);
    }
  } else if (plan) {
    for (let k = 0; k < plan.length && k < 8; k++, y += 24) {
      const row = plan[k];
      c.beginPath(); c.arc(560, y, 9, 0, TAU); c.fillStyle = '#2a3360'; c.fill();
      kit.text(String(k + 1), 560, y + 0.5, 12, '#ffffff', 'center', 700);
      kit.icon(OBJ_ICON[row.obj] || 'diamond', 586, y, 18, '#cfe3ff');
      let px = 1232;
      const P = Array.isArray(row.pills) ? row.pills : [];
      for (let q = P.length - 1; q >= 0; q--) px -= pillW(kit, P[q]) + 6;
      let qx = px + 6;
      for (let q = 0; q < P.length; q++) qx += planPill(kit, qx, y, P[q]) + 6;
      kit.text(kit.fit(row.text || '', px - 604 - 8, 14, 600), 604, y + 0.5, 14, '#ffffff');
    }
  } else if (o.goal) { kit.icon('diamond', 560, y, 12, '#ffe27a', ICON_FILL); kit.text(kit.fit(o.goal, 640, 14), 578, y + 0.5, 14, '#ffffff'); y += 24; }
  y += 10;

  // BONUS
  if (o.bonusText || o.bonusGold > 0) {
    const st = mode === 'active' ? o.bonus : 'open';
    kit.icon(st === 'won' ? 'tick' : st === 'lost' ? 'cross' : 'star', 560, y, 16, st === 'lost' ? COL.disabled : st === 'won' ? COL.good : '#ffe27a', HOLLOW);
    kit.text('BONUS', 576, y + 0.5, 12, '#ffe27a', 'left', 700);
    const right = o.bonusGold > 0 ? `+${o.bonusGold} gold` : '';
    const rw = right ? kit.measure(right, 14, 700) + 12 : 0;
    const word = st === 'won' ? 'WON!' : st === 'lost' ? 'MISSED' : mode === 'active' && !o.bonusText ? 'still up for grabs!' : '';
    const txt = o.bonusText ? (word ? `${o.bonusText}  ${word}` : o.bonusText) : word;
    if (txt) kit.text(kit.fit(txt, 1232 - 630 - rw, 14, 600), 630, y + 0.5, 14, st === 'lost' ? COL.dim : st === 'won' && !o.bonusText ? COL.good : '#ffffff');
    if (right) kit.text(right, 1232, y + 0.5, 14, st === 'lost' ? COL.dim : '#ffe27a', 'right', 700);
    y += 34;
  }

  // WHO GETS TO SHINE
  const sh = Array.isArray(o.shine) ? o.shine : null;
  if (sh && sh.length) {
    kit.text('WHO GETS TO SHINE', 548, y + 0.5, 12, COL.dim, 'left', 700);
    let sx = 548 + kit.measure('WHO GETS TO SHINE', 12, 700) + 14;
    for (let k = 0; k < sh.length; k++) {
      const r = sh[k], col = ROLE_COLOR[r] || '#ffffff', name = ROLE_NAME[r] || String(r).toUpperCase();
      const cw = kit.measure(name, 13, 700) + 40;
      c.beginPath(); c.roundRect(sx, y - 13, cw, 26, 13);
      c.save(); c.globalAlpha *= 0.16; c.fillStyle = col; c.fill(); c.restore();
      c.lineWidth = 1.5; c.strokeStyle = col; c.stroke();
      kit.icon(r, sx + 15, y, 15, col);
      kit.text(name, sx + 28, y + 0.5, 13, col, 'left', 700);
      sx += cw + 8;
    }
    y += 36;
  }

  // reward line (15u/700): "120 gold · The Plushies will like you more · The Men will not"
  if (Number.isFinite(o.gold)) {
    let rx = 548;
    const seg = (s, col) => { kit.text(s, rx, y + 0.5, 15, col, 'left', 700); rx += kit.measure(s, 15, 700); };
    kit.icon('coin', rx + 8, y, 16, GOLD); rx += 22;
    seg(`${o.gold} gold`, GOLD);
    if (G) { seg('  ·  ', COL.disabled); seg(`${G.name} will like you more`, G.color); }
    const T = FACTIONS[o.target];
    if (T && rx + kit.measure(`  ·  ${T.name} will not`, 15, 700) < 1236) { seg('  ·  ', COL.disabled); seg(`${T.name} will not`, '#ff9a7a'); }
  }
  buttons(kit, node, mode, t, frame);
}

// The typing caret, just after the last typed character.
function caret(kit, F, chars, x, y) {
  let left = chars, i = 0;
  while (i < F.L.length - 1 && left > F.L[i].length) { left -= F.L[i].length + 1; i++; }
  const s = F.L[i].slice(0, Math.max(0, Math.floor(left)));
  kit.ctx.fillStyle = INK;
  kit.ctx.fillRect(x + kit.measure(s, F.size, 600) + 2, y + i * F.lh - F.size * 0.5, 7, F.size);
}

function pillW(kit, s) { const k = /^TIMER/.test(s) ? 'TIMER' : s; return kit.measure(s, 12, 700) + (PILL[k] ? 16 : 0) + 14; }
function planPill(kit, x, y, s) {
  const k = /^TIMER/.test(s) ? 'TIMER' : s, P = PILL[k] || ['#cfe3ff', null];
  const c = kit.ctx, w = pillW(kit, s);
  c.beginPath(); c.roundRect(x, y - 10, w, 20, 10);
  c.save(); c.globalAlpha *= 0.14; c.fillStyle = P[0]; c.fill(); c.restore();
  c.lineWidth = 1.5; c.strokeStyle = P[0]; c.stroke();
  if (P[1]) kit.icon(P[1], x + 14, y, 12, P[0], ICON_FILL);
  kit.text(s, x + 7 + (P[1] ? 16 : 0), y + 0.5, 12, P[0], 'left', 700);
  return w;
}

// The brief's accept / back and the held mission's back / abandon, side by side at y 580. On the board, the prompt that
// the card under the cursor opens (its offer:<i> option) sits where Accept will be.
function buttons(kit, node, mode, t, frame) {
  if (mode === 'board') {
    const o = (node.options || [])[indexOfKey(node, 'offer:' + S.sel)];
    if (!o || o.disabled) return;
    const c = kit.ctx, w = 300, x = 548, y = 556;
    c.save(); c.setLineDash([6, 5]); c.lineWidth = 1.5; c.strokeStyle = 'rgba(255,211,77,0.45)';
    c.beginPath(); c.roundRect(x, y, w, 40, 10); c.stroke(); c.restore();
    const tw = 7 + kit.measure('look closer', 15, 700), cw = devTypes(frame).reduce((a, ty, i) => a + kit.chipWidth(verbChip(ty, 'ok')) + (i ? 4 : 0), 0);
    const x0 = x + (w - cw - tw) / 2;
    verbChips(kit, 'ok', x0, y + 20, frame);
    kit.text('look closer', x0 + cw + 7, y + 20.5, 15, '#ffe27a', 'left', 700);
    return;
  }
  const O = node.options || [], n = O.length;
  if (!n) return;
  const acc = indexOfKey(node, 'accept'), widths = [], chip = okChip(frame), chipW = kit.chipWidth(chip) + 8;
  let total = 0;
  for (let i = 0; i < n; i++) { const w = i === acc ? 300 : Math.max(200, Math.min(320, kit.measure(String(O[i].label || ''), 16, 700) + 48 + chipW)); widths.push(w); total += w + (i ? 16 : 0); }
  let x = 548;
  if (total > 684) x = 548, total = 684;
  for (let i = 0; i < n; i++) {
    const o = O[i], sel = i === S.btn;
    const shake = S.denyIdx === i && t - S.deny < 0.4 ? Math.sin((t - S.deny) * 70) * 4 : 0;
    button(kit, x, 556, widths[i], 40, o.label, { sel, t, gold: i === acc, warn: o.key === 'abandon', disabled: o.disabled, cost: i === acc && Number.isFinite(o.cost) ? o.cost : null, shake, chip });
    x += widths[i] + 16;
  }
  const o = O[S.btn];
  const sub = o && (o.disabled && o.why ? o.why : o.key !== 'accept' ? o.sub : null);
  if (sub) kit.text(kit.fit(sub, 684, 12, 600), 548, 606, 12, o.disabled || o.key === 'abandon' ? '#ff9a7a' : COL.label);
}
