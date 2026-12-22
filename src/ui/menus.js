// Menus (70 §2, 6.3, 6.4, 6.6; 90 7, 8.6): the dialog router, the v2 `talk` renderer, confirm pop-ups, the pause menu
// (with How to play) and the warp map, all drawn with hudkit on the HUD canvas after the HUD. The rich screens live in
// their own modules; this file sends each node to the one that draws it and keeps every node usable when it cannot.
//
// ROUTING (90 8.6). A node goes to the screen module whose CONFIRMS holds node.id, else whose KINDS holds node.kind:
//   techbay.js (tech, refit; techConfirm, refitConfirm)   shipyard.js (yard; yardConfirm)
//   board.js (board, brief; abandonConfirm)                pledge.js (pledge)
// Any other confirm gets the shared confirm pop-up (techbay's drawConfirm) over the last talk node. Every other kind
// (hub, talk, store, service, allegiance, fine, enc, victory, welcome, and anything new) is drawn by the talk renderer,
// and so is a routed node whose rich data has not landed yet (richReady) or whose screen threw (warned once per id):
// no node is ever unreachable. Screens get input(node, input.menu(joinedDevices), frame) then draw(node, hud.ctx, frame).
// Option acts are wrapped once per node so a throwing sim act warns instead of breaking the frame.
//
// API (main.js)
//   new Menus(hud, audio)          hud: the Hud (its kit, ctx, W, H, dpr, k); audio: GameAudio (sfx) or null
//   dialog(w, input, players, dt, time, o?) -> null | 'crew'
//                    Once per frame while w.dialog is set, after hud.draw. players: G.players [{ device, seat, roles }].
//                    o (optional): { frozen (the swap screen is open over the dialog: nothing is drawn and no input is
//                    read; the dialog's cursors wait for it), first (the tech bay's first-visit flag), chips
//                    (bindings.chipLookup for the crew), reminders (G.opts.reminders: false stops the hub's swap row
//                    from pulsing, 70 2.8) }.
//                    Returns 'crew' when a seated player pressed the swap button (pad Back, Tab, kb2 \) on a planet
//                    dialog: open the swap screen over it (70 2.1; not over confirms, the oath or incoming calls).
//                    After the call, menus.preview is null or { rect (CSS px), opts }: main.js renders it with
//                    scene.renderPreview(rect, opts) (the screen cleared the HUD canvas inside rect).
//   pause(input, players, opts, fresh, lostName, w, dt, view) -> null | 'resume' | 'swap' | 'view' | 'music' | 'hints' |
//                    'reminders' | 'full' | 'quit' | 'drop'
//                    view = { on, can, offer }: the View row (91 4). on: 3D now; can: two players or more, else the row
//                    says what is missing; offer: 3D is ready again, so the menu opens with the cursor there.
//                    opts = G.opts { music 0..3, hints, reminders }; fresh: the frame it opened (back/start ignored);
//                    lostName: a disconnected device's name ('drop' = "Carry on without it": main.js runs seats.leave).
//                    How to play is handled here (B returns to the list).
//   warpMap(w, pl, input, time, fresh) -> true when it should close (a jump, the warp button, a hostile coming within
//                    1500 wu after it opened, hull damage, the ship lost). pl: the helm owner { device, roles }. Only that device steers it, with
//                    helm verbs: the fly stick picks by direction, hail jumps, the warp-map button closes.
//   picker(node, input, dt) -> node.closed   the swap screen (swap.openSwap) or the title (title.openTitle): input with
//                    the Input object itself (per device), then draw on the HUD canvas
//   roleCards(rc)    swap.drawRoleCards on the HUD canvas (keep G.roleCardsT from swap.tickRoleCards)
//   reset()          forget cursors and screen state (quit to title, new world)
// Exports for tests: screenFor(node), richReady(node), SCREENS, pickToward(planets, from, dx, dy), warpStart(w, hint),
//   pauseRows(players, opts, lostName, fs, view).
import { FACTIONS, PLANETS, BELT } from '../sim/data.js';
import { PLANET_INFO } from '../sim/campdata.js';
import { HULLS } from '../sim/hulldata.js';
import * as TD from '../sim/techdata.js';
import * as CA from '../sim/campaign.js';
import * as WI from '../sim/wilds.js';
import { WILD_BY_ID, RELICS } from '../sim/wilddata.js';
import * as CORE from '../sim/core.js';
import * as TX from '../sim/camptext.js';
import { HudKit, COL, ROLE_COLOR, ROLE_NAME, TIER_COLOR, drawIcon } from '../render/hudkit.js';
import { drawPortrait } from '../render/portraits.js';
import { drawWildSpeaker, speakerOf, drawEventSticker, drawRelic, foundRelic, drawGlobe } from './wildart.js';
import * as BIND from '../bindings.js';
import * as IN from '../input.js';
import * as Techbay from './techbay.js';
import * as Shipyard from './shipyard.js';
import * as Board from './board.js';
import * as Pledge from './pledge.js';
import * as Swap from './swap.js';
import * as Title from './title.js';

const TAU = Math.PI * 2;
const NO = Object.freeze({});
const NODASH = [], DASH_ORBIT = [3, 6], DASH_BELT = [1.5, 6], DASH_JUMP = [6, 6], DASH_RING = [3, 3];
const GOLD = '#ffd34d', BAD = '#ff9a7a', GOOD = '#8dffa8', NUDGE = '#ffe27a', PURPLE = '#b28dff';
const MUSIC = ['off', 'quiet', 'normal', 'loud'];
const PANEL_BOTTOM = 584;   // the pause panel's right column ends above its footer (y 594)
const NEUTRAL = { color: '#b9c7ee', short: 'Space', name: 'Space', dark: '#39415e' };
const MISSION_CONTROL = Object.freeze({ name: 'Mission Control', faction: null, mood: 'neutral' });
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const fac = (f) => FACTIONS[f] || NEUTRAL;
const PBY = Object.fromEntries(PLANETS.map((p) => [p.id, p]));

// ------------------------------------------------------------------ routing (90 8.6)

export const SCREENS = Object.freeze([Techbay, Shipyard, Board, Pledge]);

export function screenFor(node) {
  if (!node) return null;
  for (const S of SCREENS) if (S.CONFIRMS && S.CONFIRMS.includes(node.id)) return S;
  if (node.kind === 'confirm') return null;
  for (const S of SCREENS) if (S.KINDS && S.KINDS.includes(node.kind)) return S;
  return null;
}

// Does the node carry the data its rich screen draws? (A kind whose data has not landed falls back to talk.)
export function richReady(node) {
  const d = (node && node.data) || NO, arr = Array.isArray;
  switch (node && node.kind) {
    case 'tech': return arr(d.lines) && d.lines.length > 0 && d.lines.every((l) => l && arr(l.cells));
    case 'refit': return arr(d.lines);
    case 'yard': return arr(d.sale) || arr(d.hangar);
    case 'board': return arr(d.offers) || !!(d.active && typeof d.active === 'object');
    case 'brief': return !!(d.offer && typeof d.offer === 'object');
    default: return true;
  }
}

// A sim act that throws must not take the frame down: each option's act is wrapped once per node.
const GUARDED = new WeakSet();
function guardActs(node) {
  if (!node || GUARDED.has(node) || !Array.isArray(node.options)) return;
  GUARDED.add(node);
  for (const o of node.options) {
    const f = o && o.act;
    if (typeof f !== 'function') continue;
    o.act = function guarded() {
      try { return f.apply(this, arguments); } catch (e) { console.warn(`menus: option "${o.key}" of ${node.id} failed:`, e); return undefined; }
    };
  }
}

// The no-change exit: node.back, else an option keyed back / no / leave / later / keep / ok, else the last option.
// An incoming call with no back (an encounter) has no no-change exit: B does nothing there.
function backIndex(node) {
  const O = node.options || [], n = O.length;
  if (Number.isInteger(node.back) && node.back >= 0 && node.back < n) return node.back;
  if (node.back === null && (node.incoming || node.kind === 'enc')) return -1;
  for (const k of ['back', 'no', 'leave', 'later', 'keep', 'ok']) { const i = O.findIndex((o) => o && o.key === k); if (i >= 0) return i; }
  return n - 1;
}

// The swap button works over planet dialogs, never over a confirm, the oath or an incoming call (70 2.1).
const swappable = (node) => !!node.planet && !node.incoming && node.kind !== 'confirm' && node.kind !== 'pledge' && node.kind !== 'enc';

// ------------------------------------------------------------------ small icons the kit does not have (16u grid)

function miniIcon(c, name, x, y, size, col) {
  if (name !== 'scroll' && name !== 'flask' && name !== 'bell' && name !== 'speech') { drawIcon(c, name, x, y, size, col); return; }
  const s = size / 16;
  c.save(); c.translate(x, y); c.scale(s, s);
  c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 1.5; c.lineCap = 'round'; c.lineJoin = 'round'; c.setLineDash(NODASH);
  c.beginPath();
  if (name === 'scroll') {
    c.roundRect(-5, -6.5, 10, 13, 2); c.stroke();
    c.beginPath(); c.moveTo(-7, -6.5); c.lineTo(7, -6.5); c.moveTo(-7, 6.5); c.lineTo(7, 6.5); c.stroke();
    c.lineWidth = 1.1; c.beginPath(); c.moveTo(-2.5, -2.5); c.lineTo(2.5, -2.5); c.moveTo(-2.5, 0.5); c.lineTo(2.5, 0.5); c.moveTo(-2.5, 3.5); c.lineTo(1, 3.5); c.stroke();
  } else if (name === 'flask') {
    c.moveTo(-2.5, -7); c.lineTo(-2.5, -2); c.lineTo(-6.5, 5.5); c.quadraticCurveTo(-7, 7, -5, 7); c.lineTo(5, 7); c.quadraticCurveTo(7, 7, 6.5, 5.5);
    c.lineTo(2.5, -2); c.lineTo(2.5, -7); c.stroke();
    c.beginPath(); c.moveTo(-4.2, 2); c.lineTo(4.2, 2); c.lineTo(6, 6); c.lineTo(-6, 6); c.closePath(); c.globalAlpha *= 0.5; c.fill();
  } else if (name === 'bell') {
    c.moveTo(-6, 4.5); c.quadraticCurveTo(-4.5, 3, -4.5, -1); c.quadraticCurveTo(-4.5, -6, 0, -6); c.quadraticCurveTo(4.5, -6, 4.5, -1);
    c.quadraticCurveTo(4.5, 3, 6, 4.5); c.closePath(); c.stroke();
    c.beginPath(); c.arc(0, 6.2, 1.6, 0, TAU); c.fill(); c.beginPath(); c.arc(0, -7, 1, 0, TAU); c.fill();
  } else {
    c.roundRect(-7, -6, 14, 10, 4); c.stroke();
    c.beginPath(); c.moveTo(-3, 4); c.lineTo(-4.5, 7.5); c.lineTo(1, 4); c.stroke();
    for (let i = -1; i <= 1; i++) { c.beginPath(); c.arc(i * 3.2, -1, 1.1, 0, TAU); c.fill(); }
  }
  c.restore();
}
// Hub rows by key (70 6.4), store and encounter rows by key or kind.
const ROW_ICON = {
  oath: 'star', missions: 'scroll', stores: 'crate', tech: 'flask', yard: 'wrench', service: 'bell', crew: 'swap',
  allegiance: 'hand', chat: 'speech', launch: 'rocket', more: 'speech',
  repair: 'wrench', ration: 'cookie', rationFill: 'cookie', cell: 'battery', ord: 'rocket', ordFill: 'rocket',
};
const KIND_ICON = { pay: 'coin', gift: 'crate', trick: 'sparkle', talk: 'speech', fight: 'swords' };
const rowIcon = (node, o) => (node.kind === 'enc' ? KIND_ICON[o.kind] : (node.kind === 'hub' || node.kind === 'store' || node.id === 'chat') ? ROW_ICON[o.key] : null) || null;

// ------------------------------------------------------------------ the warp map's pure parts (70 6.6)

// The nearest planet within 60 degrees of (dx, dy) from planets[from] (screen y down = sim +y), 70 6.6; planets up to
// 30% farther than that one count as near too, and the straightest of them wins (a child aims the stick at a planet:
// one a little nearer but far off to the side does not steal the pick). -1: none.
export function pickToward(planets, from, dx, dy) {
  const p0 = planets[from];
  if (!p0 || !(dx || dy)) return -1;
  const a = Math.atan2(dy, dx);
  let near = Infinity;
  const off = (p) => {
    const ex = p.x - p0.x, ey = p.y - p0.y, d = Math.hypot(ex, ey);
    if (!(d > 0)) return null;
    let da = Math.abs(Math.atan2(ey, ex) - a);
    if (da > Math.PI) da = TAU - da;
    return da > Math.PI / 3 ? null : { d, da };
  };
  for (let i = 0; i < planets.length; i++) { const o = i === from ? null : off(planets[i]); if (o && o.d < near) near = o.d; }
  let best = -1, ba = Infinity, bd = Infinity;
  for (let i = 0; i < planets.length; i++) {
    const o = i === from ? null : off(planets[i]);
    if (!o || o.d > near * 1.3) continue;
    if (o.da < ba || (o.da === ba && o.d < bd)) { ba = o.da; bd = o.d; best = i; }
  }
  return best;
}

// The world the map opens on (an index into w.worlds): hint.warpTo, else the one nearest the objective, else the home port,
// else the nearest planet other than the one we are at.
export function warpStart(w, hint) {
  const P = w.worlds || w.planets || [], s = w.player;
  if (!P.length) return 0;
  const wt = hint && hint.warpTo, wid = wt && typeof wt === 'object' ? wt.id : wt;
  let i = wid ? P.findIndex((p) => p.id === wid) : -1;
  if (i >= 0) return i;
  const pt = hint && hint.point;
  if (pt && Number.isFinite(pt.x)) return nearest(P, pt.x, pt.y, -1);
  const home = w.c && w.c.homePort;
  i = home ? P.findIndex((p) => p.id === home) : -1;
  const here = s ? nearest(P, s.x, s.y, -1) : -1, nearHere = here >= 0 && Math.hypot(P[here].x - s.x, P[here].y - s.y) < P[here].radius * 6;
  if (i >= 0 && !(nearHere && i === here)) return i;
  if (!s) return 0;
  return nearest(w.planets || P, s.x, s.y, nearHere ? here : -1);   // with nothing to go by, somewhere with a dock (planets come first in w.worlds)
}
// The sim's shared threat test for warping (90 D14): campaign.js keeps w.hostilesNear (an isThreat ship within 1500 that
// is not the near planet's own patrol). A world without a campaign (the firing range) never updates it: the plain scan.
function threatNear(w, s) {
  if (w.c) return !!w.hostilesNear;
  for (const o of w.ships || []) if (o !== s && o.alive !== false && !o.gone && CORE.isThreat && CORE.isThreat(o) && Math.hypot(o.x - s.x, o.y - s.y) < 1500) return true;
  return false;
}
function nearest(P, x, y, skip) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < P.length; i++) { if (i === skip) continue; const d = Math.hypot(P[i].x - x, P[i].y - y); if (d < bd) { bd = d; best = i; } }
  return best;
}

// ------------------------------------------------------------------ pause rows (70 6.3)

export function pauseRows(players, opts, lostName, fs, view = NO) {
  const solo = (players ? players.length : 0) <= 1, o = opts || NO, R = [];
  if (lostName) R.push({ id: 'drop', label: `Carry on without ${lostName}`, sub: 'they can join again later' });
  R.push({ id: 'resume', label: 'Resume', sub: '' });
  R.push(solo ? { id: 'swap', label: 'Add a player', sub: 'hand someone a controller' } : { id: 'swap', label: 'Swap stations', sub: 'take turns' });
  R.push({ id: 'howto', label: 'How to play', sub: 'controls for every station' });
  R.push({ id: 'view', label: `View: ${view.on ? '3D' : 'classic'}`, off: !view.on && !view.can, hot: !!view.offer,
    sub: view.on ? 'or go back to the view from above' : view.can ? 'try 3D: fly from the cockpit!' : '3D needs 2 players: add a player first' });
  R.push({ id: 'music', label: `Music: ${MUSIC[clamp(o.music ?? 2, 0, 3)]}`, sub: '' });
  R.push({ id: 'hints', label: `Control hints: ${o.hints === false ? 'off' : 'on'}`, sub: '' });
  R.push({ id: 'reminders', label: `Swap reminders: ${o.reminders === false ? 'off' : 'on'}`, sub: '' });
  R.push({ id: 'full', label: `Fullscreen: ${fs ? 'on' : 'off'}`, sub: '' });
  R.push({ id: 'quit', label: 'Save and quit to title', sub: '' });
  return R;
}

// ------------------------------------------------------------------ the class

export class Menus {
  constructor(hud, audio) {
    this.hud = hud; this.audio = audio || null;
    this._ownKit = null;
    this.preview = null;
    this.sel = new Map(); this.lastDialog = null; this.dialogT = 0; this.openT = 0; this.denyT = 0; this.denyIdx = -1; this.lastCallT = -9;
    this.lastTalk = null; this.failed = new WeakSet(); this.warned = new Set();
    this.pauseSel = 0; this.pauseT = 0; this.howto = false; this.reminders = true;
    this.warpSel = 0; this.warpHp = 0; this.warpNear = false; this.warpDir = { on: false, t: 0 }; this.warpDeny = 0; this.lastWarpT = -9; this.warpView = null; this.warpWild = null; this.warpViewT = 0;
    this._devs = []; this._types = [];
    this._chipSig = ''; this._chips = null;
    this.fr = { w: null, t: 0, dt: 0, kit: null, W: 0, H: 0, dpr: 1, players: null, devs: null, chips: null, view: null,
      menuOf: null, input: null, audio: null, first: undefined, sfx: (n) => this._sfx(n), preview: null };
    this.pfr = { dt: 0, audio: null, input: null, kit: null };
    this.viewNode = null; this.viewT = -9; this.pauseView = null; this.pauseWild = null; this.pauseViewT = 0;
    this._wo = { world: null, color: '', text: '' };
    this._popts = { sel: 0, talk: false, hostile: false, ally: false, planet: null };
  }

  reset() {
    this.sel.clear(); this.lastDialog = null; this.lastTalk = null; this.dialogT = 0; this.openT = 0; this.preview = null;
    this.pauseSel = 0; this.howto = false; this.lastWarpT = -9;
    this.fr.view = null; this.viewNode = null; this.pauseView = null; this.pauseWild = null; this.warpView = null; this.warpWild = null;   // nothing of an old world survives
    if (typeof Board.reset === 'function') Board.reset();
    if (typeof Pledge.reset === 'function') Pledge.reset();
  }

  get kit() {
    const h = this.hud;
    if (h.kit) return h.kit;
    if (!this._ownKit) this._ownKit = new HudKit(h.ctx);
    const k = this._ownKit;
    if (k.W !== h.W || k.H !== h.H || k.dpr !== (h.dpr || 1)) k.resize(h.W, h.H, h.dpr || 1);
    return k;
  }

  _sfx(name) { const a = this.audio; if (a && typeof a.sfx === 'function') a.sfx(name); }

  // Safe-frame units: 1u = k CSS px, origin at the centred 1280 x 720 frame (kit.ox, kit.oy).
  _begin(backdrop) {
    const kit = this.kit, c = kit.ctx, s = kit.dpr * kit.k;
    kit.ox = (kit.Wu - 1280) / 2; kit.oy = (kit.Hu - 720) / 2;
    c.setTransform(s, 0, 0, s, kit.ox * s, kit.oy * s);
    c.globalAlpha = 1; c.textBaseline = 'middle'; c.setLineDash(NODASH);
    if (backdrop) { c.fillStyle = backdrop; c.fillRect(-kit.ox, -kit.oy, kit.Wu, kit.Hu); }
    return kit;
  }
  _end() { const kit = this.kit, c = kit.ctx; c.globalAlpha = 1; c.setLineDash(NODASH); c.setTransform(kit.dpr, 0, 0, kit.dpr, 0, 0); }

  _joined(players) {
    const D = this._devs;
    D.length = 0;
    for (const p of players || []) if (p && p.device) D.push(p.device);
    return D;
  }
  _typesOf(players) {
    const T = this._types;
    T.length = 0;
    for (const t of ['pad', 'kb1', 'kb2']) for (const p of players || []) if (p && p.device && BIND.devType(p.device) === t) { T.push(t); break; }
    if (!T.length) T.push('pad');
    return T;
  }
  // bindings.chipLookup for the crew, rebuilt only when the line-up changes.
  _chipsFor(players) {
    let sig = typeof BIND.controlView === 'function' ? BIND.controlView() : '';
    for (const p of players || []) sig += `${p.seat ?? '?'}:${BIND.devType(p.device)}:${(p.roles || []).join('+')};`;
    if (sig === this._chipSig && this._chips) return this._chips;
    this._chipSig = sig;
    const crew = { on: [false, false, false], owner: { helm: -1, weapons: -1, eng: -1 } }, devs = [null, null, null];
    (players || []).forEach((p, i) => {
      const seat = Number.isInteger(p.seat) ? p.seat : i;
      crew.on[seat] = true; devs[seat] = p.device;
      for (const r of p.roles || []) crew.owner[r] = seat;
    });
    try { this._chips = typeof BIND.chipLookup === 'function' ? BIND.chipLookup(crew, devs) : null; } catch { this._chips = null; }
    return this._chips;
  }

  _frame(w, players, input, dt, time, o) {
    const fr = this.fr, kit = this.kit;
    fr.w = w; fr.t = time; fr.dt = dt; fr.kit = kit; fr.W = kit.W; fr.H = kit.H; fr.dpr = kit.dpr;
    fr.players = players; fr.devs = this._typesOf(players);
    fr.chips = o.chips || this._chipsFor(players);
    // allegianceView allocates: rebuilt when the node changes and twice a second, not every frame (and after any input)
    if (this.viewNode !== w.dialog || time - this.viewT > 0.5 || time < this.viewT) {
      fr.view = w && w.c && typeof CA.allegianceView === 'function' ? CA.allegianceView(w.c) : null;
      this.viewNode = w.dialog; this.viewT = time;
    }
    if (this._menuIn !== input) {   // one closure per Input, not per frame
      this._menuIn = input;
      this._menuOf = input && typeof input.menuOf === 'function' ? (d) => input.menuOf(d) : (d) => d.menu || NO;
    }
    fr.menuOf = this._menuOf;
    fr.input = input; fr.audio = this.audio; fr.first = o.first;
    return fr;
  }

  // ---------------------------------------------------------------- dialogs

  dialog(w, input, players, dt, time, o = NO) {
    let node = w && w.dialog;
    dt = dt > 0 ? dt : 0;
    this.preview = null;
    const gap = time - this.lastCallT;
    this.lastCallT = time;
    if (!node) { this.lastDialog = null; return null; }
    if (!this.lastDialog || !(gap >= 0 && gap < 0.25)) {   // a dialog session starts (main.js skipped frames): forget the last one
      this.openT = 0; this.lastDialog = null; this.sel.clear(); this.lastTalk = null;
      if (typeof Board.reset === 'function') Board.reset();
      if (typeof Pledge.reset === 'function') Pledge.reset();
    }
    this._track(node);
    if (o.frozen) return null;   // under the swap screen: it covers everything above the dock, and the dock stays live
    this.dialogT += dt; this.openT += dt;
    guardActs(node);
    const fr = this._frame(w, players, input, dt, time, o);
    this.reminders = o.reminders !== false;
    let ret = null;
    if (input && this.openT > 0.15) {
      const m = input.menu(this._joined(players));
      if (m.crew && swappable(node)) { ret = 'crew'; this._sfx('swap'); } else {
        this._input(node, m, fr, w);
        if (m.ok || m.back || m.alt || m.alt2) this.viewNode = null;   // an act may have moved the reputation: fresh next frame
      }
      node = w.dialog;
      if (!node) return ret;
      guardActs(node);
      this._track(node);
    }
    this._draw(node, fr, w, players, time, dt);
    this.preview = fr.preview && fr.preview.opts ? fr.preview : null;
    return ret;
  }

  _track(node) {
    const prev = this.lastDialog;
    if (node === prev) return;
    if (!prev || prev.id !== node.id) this.dialogT = 0;
    this.lastDialog = node;
    // the pop-up's cursor starts on back; every other node keeps its cursor for the session (back to the hub lands
    // on the row that left it)
    if ((!prev || prev.id !== node.id) && node.kind === 'confirm') this.sel.set(node.id || 'confirm', backIndex(node));
  }

  _route(node) {
    const S = screenFor(node);
    if (!S || this.failed.has(node) || !richReady(node)) return null;
    return S;
  }
  _fail(node, S, e, where) {
    this.failed.add(node);
    const key = `${node.kind}:${node.id}:${where}`;
    if (!this.warned.has(key)) { this.warned.add(key); console.warn(`menus: the ${node.kind} screen failed (${where}) on ${node.id}; using the plain renderer.`, e); }
  }

  _input(node, m, fr, w) {
    const S = this._route(node);
    if (S) {
      try { S.input(node, m, fr); } catch (e) { this._fail(node, S, e, 'input'); }
      return;
    }
    if (node.kind === 'confirm') { this._confirmInput(node, m, fr); return; }
    this._talkInput(node, m, w);
  }

  _draw(node, fr, w, players, time, dt) {
    const S = this._route(node);
    fr.preview = null;
    if (S) {
      try { S.draw(node, this.kit.ctx, fr); this._end(); return; } catch (e) { this._fail(node, S, e, 'draw'); this._end(); }
    }
    if (node.kind === 'confirm') {
      const under = this.lastTalk;
      if (under && under !== node) this._talkDraw(under, w, players, time, dt, true);
      else { this._begin('rgba(4,6,18,0.72)'); this._end(); }
      const kit = Techbay.screenBegin(this.kit.ctx, fr, null);
      Techbay.drawConfirm(node, kit, fr, fac(PBY[node.planet] && PBY[node.planet].faction).color);
      Techbay.screenEnd(kit);
      return;
    }
    this._talkDraw(node, w, players, time, dt, false);
  }

  _confirmInput(node, m, fr) { Techbay.confirmInput(node, m, fr); }

  // ---------------------------------------------------------------- the talk renderer (70 6.4)

  // The cursor of a node: remembered per id for the session, else the first enabled option.
  _selOf(node) {
    const O = node.options || [], n = O.length, sid = node.id || node.kind || 'node';
    let sel = this.sel.get(sid);
    if (sel === undefined) { sel = Math.max(0, O.findIndex((o) => o && !o.disabled)); this.sel.set(sid, sel); }
    return clamp(sel, 0, Math.max(0, n - 1));
  }

  _talkInput(node, m, w) {
    const opts = node.options || [], n = opts.length, sid = node.id || node.kind || 'node';
    let sel = this._selOf(node);
    if (this.dialogT <= 0.25) return;
    if (m.up && n) { sel = (sel + n - 1) % n; this._sfx('move'); }
    if (m.down && n) { sel = (sel + 1) % n; this._sfx('move'); }
    this.sel.set(sid, sel);
    if (!n) { if (m.ok || m.back) w.dialog = null; return; }
    if (m.ok) {
      const o = opts[sel];
      if (!o || o.disabled || typeof o.act !== 'function') { this._sfx('deny'); this.denyT = 0.35; this.denyIdx = sel; return; }
      this._sfx('ok');
      o.act();
      return;
    }
    if (m.back) {
      const bi = backIndex(node), o = bi >= 0 ? opts[bi] : null;
      if (o && !o.disabled && typeof o.act === 'function') { this._sfx('back'); o.act(); }
    }
  }

  _talkDraw(node, w, players, time, dt, frozen) {
    if (!frozen) this.lastTalk = node;
    const kit = this._begin(frozen ? 'rgba(4,6,18,0.55)' : 'rgba(4,6,18,0.72)'), c = kit.ctx;
    const opts = node.options || [], n = opts.length;
    const sel = this._selOf(node);
    // Out on a wild world nobody belongs to a faction: no emblem, no tier, and the panel wears that world's colour. The
    // guests of a planet's event (the Bridge Troll) are drawn by wildart.js too; the panel stays the planet's.
    const cc = w && w.c, d = node.data || NO, hub = node.kind === 'hub', who = speakerOf(node), wild = (d.wild && WILD_BY_ID[d.wild]) || null;
    const sp = node.speaker || MISSION_CONTROL, f = wild ? null : sp.faction || (PBY[node.planet] && PBY[node.planet].faction) || null, F = wild || fac(f);
    if (!frozen && this.denyT > 0) this.denyT -= dt;
    if (node.kind === 'victory') confetti(c, kit, time);

    // geometry: the panel's height follows the text and the rows (scrolling past 640u)
    const PW = 1000, x = 140, tx = x + 252, tw = PW - 252 - 26, HEAD = 58, ROW = 40, FOOT = 40;
    const text = String(node.text ?? '');
    const lines = kit.lines(text, tw - 28, 16, 600, 9);
    const textH = Math.max(3, lines.length) * 16 * 1.32 + 22;
    const maxRows = Math.max(2, Math.floor((660 - HEAD - textH - 16 - FOOT) / ROW));
    let first = 0, last = n;
    if (n > maxRows) { first = clamp(sel - Math.floor(maxRows / 2), 0, n - maxRows); last = first + maxRows; }
    const rowsH = (last - first) * ROW;
    const ph = Math.max(HEAD + 300 + FOOT, HEAD + textH + 16 + rowsH + FOOT);
    const y = Math.max(16, (720 - ph) / 2);
    kit.panel(x, y, PW, ph, F.color, 0.96);

    // title bar: emblem, title (an incoming call flashes it), gold
    const flash = node.incoming && Math.sin(time * 8) > 0;
    const tcol = node.incoming ? (flash ? NUDGE : BAD) : F.color;
    let lx = x + 24;
    if (FACTIONS[f]) { kit.emblem(f, x + 40, y + 29, 30); lx = x + 64; } else if (wild) { drawGlobe(c, x + 40, y + 29, 13, wild, true, time); lx = x + 64; }
    const gs = cc ? String(cc.gold | 0) : '';
    const gw = gs ? kit.measure(gs, 18, 700) + 26 : 0;
    const tsize = node.big ? 22 : 19;
    kit.text(kit.fit(String(node.title || ''), PW - (lx - x) - gw - 40, tsize, 700), lx, y + 29, tsize, tcol, 'left', 700);
    if (gs) { kit.text(gs, x + PW - 22, y + 29, 18, GOLD, 'right', 700); kit.icon('coin', x + PW - 22 - gw + 10, y + 29, 18, GOLD); }
    c.globalAlpha = 0.45; c.fillStyle = F.color; c.fillRect(x + 20, y + HEAD - 2, PW - 40, 1.5); c.globalAlpha = 1;

    // portrait column: the speaker, the leader's title and the tier badge (hub dressing)
    const pcx = x + 122, pcy = y + HEAD + 96, typing = !frozen && this.dialogT * 90 < text.length;
    const tier = who ? null : hub && d.tier ? d.tier : cc && FACTIONS[f] && typeof CA.tierOf === 'function' ? CA.tierOf(cc, f) : null;
    const po = this._popts;
    po.sel = sel; po.talk = typing; po.hostile = tier === 'HOSTILE'; po.ally = !!(cc && f && cc.ally === f); po.planet = node.planet || null;
    if (who) { const wo = this._wo; wo.world = wild; wo.color = F.color; wo.text = text; drawWildSpeaker(c, pcx, pcy, 66, who, sp.mood, time, typing, wo); } else drawPortrait(c, pcx, pcy, 66, sp, time, po);
    const prize = wild ? foundRelic(node) : null;
    if (prize) drawEventSticker(c, pcx + 64, pcy + 48, 31 * pop(this.dialogT), prize, time, true);   // the treasure itself, shown off
    else if (d.event && node.kind === 'enc') drawEventSticker(c, pcx + 64, pcy + 48, 31, d.event, time, node.id === 'eventdone');
    let py = pcy + 96;
    if (sp.name) { kit.text(kit.fit(sp.name, 210, 15, 700), pcx, py, 15, '#ffffff', 'center', 700); py += 18; }
    const ltitle = hub && d.leader && d.leader.title;
    if (ltitle) py = kit.wrap(ltitle, pcx, py, 210, 12, COL.label, 'center', 1.25, 600, 2) + 2;
    if (tier) {
      const tc = TIER_COLOR[tier] || COL.label, label = FACTIONS[f] ? `${F.short} · ${tier}` : tier, bw = kit.measure(label, 12, 700) + 20;
      c.beginPath(); c.roundRect(pcx - bw / 2, py, bw, 20, 10); c.fillStyle = 'rgba(10,15,36,0.9)'; c.fill();
      c.lineWidth = 1.5; c.strokeStyle = tc; c.stroke();
      kit.text(label, pcx, py + 10.5, 12, tc, 'center', 700);
      py += 28;
    }
    if (wild) {   // how much of this world is explored, as three lamps
      const W = (w && w.wilds) || NOWILDS;
      for (const b of W) if (b.id === wild.id) for (let i = 0; i < b.sites.length; i++) {
        const q = b.sites[i], lx2 = pcx + (i - 1) * 24, me = q.id === d.site;
        c.beginPath(); c.arc(lx2, py + 9, 8, 0, TAU); c.fillStyle = q.done ? wild.color : 'rgba(10,15,36,0.9)'; c.fill(); c.lineWidth = me ? 2.5 : 1.5; c.strokeStyle = me ? '#ffffff' : wild.accent; c.stroke();
        if (q.done) kit.icon('tick', lx2, py + 9, 10, '#0a1024');
      }
      py += 28;
    }
    // the selected option's hint, at the bottom of the portrait column
    const so = opts[sel];
    if (so && so.hint) {
      const hl = kit.lines(String(so.hint), 210, 12, 600, 4);
      let hy = Math.max(py + 8, y + ph - FOOT - hl.length * 15);
      for (const l of hl) { kit.text(l, x + 22, hy, 12, COL.label, 'left', 600); hy += 15; }
    }

    // text bubble, typed on
    c.beginPath(); c.roundRect(tx - 12, y + HEAD + 8, tw + 24, textH, 12);
    c.fillStyle = 'rgba(255,255,255,0.07)'; c.fill();
    let chars = frozen ? Infinity : Math.floor(this.dialogT * 90);
    let ly = y + HEAD + 8 + 11 + 8;
    for (let i = 0; i < lines.length && chars > 0; i++) {
      const L = lines[i], s = chars >= L.length ? L : L.slice(0, chars);
      kit.text(s, tx + 2, ly, 16, '#ffffff', 'left', 600);
      chars -= L.length + 1; ly += 16 * 1.32;
    }

    // option rows
    const items = node.kind === 'store' && Array.isArray(d.items) ? d.items : null;
    let oy = y + HEAD + 8 + textH + 10;
    if (first > 0) kit.text('▲ more', tx + tw, oy - 5, 11, COL.dim, 'right', 600);
    for (let i = first; i < last; i++) {
      this._row(kit, node, opts[i], i === sel && !frozen, tx, oy, tw, ROW - 4, time, players, items, i);
      oy += ROW;
    }
    if (last < n) kit.text('▼ more', tx + tw, oy + 3, 11, COL.dim, 'right', 600);

    // footer: the menu verbs in the crew's own buttons
    if (!frozen) footerChips(kit, this._typesOf(players), tx + tw / 2, y + ph - 20, backIndex(node) >= 0 ? FOOT_TALK : FOOT_NOBACK);
    this._end();
  }

  _row(kit, node, o, on, x, y, w, h, time, players, items, i) {
    if (!o) return;
    const c = kit.ctx, cc = this.fr.w && this.fr.w.c;
    let label = String(o.label ?? o.key ?? ''), sub = o.sub ? String(o.sub) : '', tone = o.tone;
    if (sub && o.cost != null && sub === `${o.cost} gold`) sub = '';   // the coin and amount already say it
    // the crew row: with one player it reads "Add a player" (70 6.4)
    if (node.kind === 'hub' && o.key === 'crew') {
      if ((players ? players.length : 0) <= 1) { label = 'Add a player'; sub = 'hand someone a controller'; tone = undefined; }
      else if (tone === 'nudge' && !this.reminders) tone = undefined;   // swap reminders off (pause menu)
    }
    const shake = on && this.denyT > 0 && this.denyIdx === i ? Math.sin(time * 70) * 4 * (this.denyT / 0.35) : 0;
    const rx = x - 10 + shake;
    c.beginPath(); c.roundRect(rx, y, w + 20, h, 8);
    c.fillStyle = on ? 'rgba(255,211,77,0.2)' : 'rgba(255,255,255,0.04)'; c.fill();
    if (on) { c.lineWidth = 2; c.strokeStyle = o.disabled ? COL.dim : GOLD; c.stroke(); }
    else if (tone === 'nudge' && !o.disabled) {
      c.globalAlpha = 0.35 + 0.3 * Math.sin(time * 3.2); c.lineWidth = 1.5; c.strokeStyle = NUDGE; c.stroke(); c.globalAlpha = 1;
    }
    const cy = y + h / 2;
    const lcol = o.disabled ? COL.disabled : tone === 'star' ? GOLD : tone === 'nudge' ? NUDGE : tone === 'warn' ? BAD : tone === 'good' ? GOOD : on ? '#ffffff' : '#cfd9f5';
    let lx = x + 4 + shake;
    const ic = rowIcon(node, o);
    if (ic) { c.globalAlpha = o.disabled ? 0.45 : 1; miniIcon(c, ic, lx + 8, cy, 16, tone === 'star' ? GOLD : on ? '#ffffff' : COL.label); c.globalAlpha = 1; lx += 24; }
    if (tone === 'nudge' && !o.disabled) {   // the pulsing dot
      c.beginPath(); c.arc(lx + 4, cy, 3.5 + Math.sin(time * 5) * 1.2, 0, TAU); c.fillStyle = NUDGE; c.fill(); lx += 14;
    }
    // right side: cost (coin and amount), then the sub line or the why
    let rx2 = x + w - 4 + shake;
    if (o.cost != null && o.cost !== '' && Number.isFinite(+o.cost)) {
      const cs = String(o.cost), poor = cc && cc.gold < +o.cost;
      kit.text(cs, rx2, cy + 0.5, 15, o.disabled ? '#8a7a4a' : poor ? BAD : GOLD, 'right', 700);
      rx2 -= kit.measure(cs, 15, 700) + 4;
      kit.icon('coin', rx2 - 7, cy, 14, o.disabled ? '#8a7a4a' : GOLD);
      rx2 -= 22;
    }
    const why = o.disabled && o.why ? String(o.why) : '';
    const right = why || sub;
    // a store row's price tag: cheap here / pricey (70 6.4)
    let tag = null;
    if (items) { const it = items.find((q) => q && q.key === o.key); if (it && it.bias === -1) tag = ['cheap here', GOOD]; else if (it && it.bias === 1) tag = ['pricey', BAD]; }
    const lsize = 16, lw = kit.measure(label, lsize, on ? 700 : 600);
    const tagW = tag ? kit.measure(tag[0], 11, 700) + 16 : 0;
    const roomRight = rx2 - lx - Math.min(lw, (rx2 - lx) * 0.55) - tagW - 14;
    const rs = right ? kit.fit(right, Math.max(60, roomRight), 12, 600) : '';
    const rw = rs ? kit.measure(rs, 12, 600) : 0;
    const lab = kit.fit(label, rx2 - lx - rw - tagW - (rs ? 14 : 0), lsize, on ? 700 : 600);
    kit.text(lab, lx, cy + 0.5, lsize, lcol, 'left', on ? 700 : 600);
    if (tag) {
      const tx = lx + kit.measure(lab, lsize, on ? 700 : 600) + 8, tw = tagW - 4;
      c.beginPath(); c.roundRect(tx, cy - 8, tw, 16, 8); c.lineWidth = 1.2; c.strokeStyle = tag[1]; c.stroke();
      kit.text(tag[0], tx + tw / 2, cy + 0.5, 11, tag[1], 'center', 700);
    }
    if (rs) kit.text(rs, rx2, cy + 0.5, 12, why ? BAD : tone === 'nudge' ? NUDGE : GOLD, 'right', 600);
  }

  // ---------------------------------------------------------------- pause (70 6.3)

  pause(input, players, opts, fresh, lostName, w = null, dt = 1 / 60, view = NO) {
    const kit = this._begin('rgba(4,6,18,0.78)'), c = kit.ctx;
    const fs = typeof document !== 'undefined' && !!document.fullscreenElement;
    const rows = pauseRows(players, opts, lostName, fs, view), n = rows.length;
    // while a controller is lost, any device may answer (a lone captain's pad died: the keyboard carries on)
    const m = input ? input.menu(lostName ? null : this._joined(players)) : NO;
    let action = null;
    if (fresh) { this.howto = false; this.pauseSel = rows.findIndex((r) => r.id === (view.offer && !lostName ? 'view' : 'resume')); this.pauseT = 0; }   // never on "carry on without"
    // FRIENDS AND FOES from the live campaign (70 6.3): built when the menu opens, then twice a second (it allocates)
    if (fresh || !this.pauseView || (this.pauseViewT -= dt) <= 0) {
      this.pauseView = w && w.c && typeof CA.allegianceView === 'function' ? CA.allegianceView(w.c) : null; this.pauseWild = wildView(w && w.c); this.pauseViewT = 0.5;
    }
    this.pauseSel = clamp(this.pauseSel, 0, n - 1);
    if (this.howto) {
      if (!fresh && (m.back || m.ok || m.start)) { this.howto = false; this._sfx('back'); }
    } else {
      if (m.up) { this.pauseSel = (this.pauseSel + n - 1) % n; this._sfx('move'); }
      if (m.down) { this.pauseSel = (this.pauseSel + 1) % n; this._sfx('move'); }
      if (m.ok) {
        const row = rows[this.pauseSel], id = row.id;
        this._sfx(row.off ? 'deny' : 'ok');
        if (id === 'howto') this.howto = true; else if (!row.off) action = id;
      } else if (!fresh && (m.back || m.start)) action = 'resume';
    }
    if (action === 'resume' || action === 'quit') this.howto = false;

    // panel (260, 110, 760, 500)
    const PX = 260, PY = 110, PW = 760, PH = 500;
    if (lostName) kit.outlined(`${lostName} disconnected. Plug it back in, or carry on without it.`, 640, PY - 22, 16, BAD, 'center', 700);
    kit.panel(PX, PY, PW, PH, GOLD, 0.96);
    kit.text(this.howto ? 'HOW TO PLAY' : 'PAUSED', 640, PY + 32, 22, GOLD, 'center', 700);
    if (this.howto) this._howto(kit, w, players);
    else {
      const step = n > 9 ? 41 : 44, rh = step - 4; // ten rows (a lost controller) still end above the footer
      this.pauseT += dt;
      for (let i = 0; i < n; i++) {
        const r = rows[i], yy = 170 + i * step, s = i === this.pauseSel;
        c.beginPath(); c.roundRect(280, yy, 320, rh, 8);
        c.fillStyle = r.hot ? `rgba(255,95,162,${0.3 + 0.14 * Math.sin(this.pauseT * 5)})` : s ? 'rgba(255,211,77,0.2)' : 'rgba(255,255,255,0.04)'; c.fill();
        if (s) { c.lineWidth = 2; c.strokeStyle = GOLD; c.stroke(); }
        const col = r.id === 'drop' ? BAD : r.off ? COL.disabled : s ? '#ffffff' : '#cfd9f5';
        if (r.sub) {
          kit.text(kit.fit(r.label, 296, 16, 700), 294, yy + rh / 2 - 6, 16, col, 'left', s ? 700 : 600);
          kit.text(kit.fit(r.sub, 296, 12, 600), 294, yy + rh / 2 + 10, 12, s ? GOLD : COL.dim, 'left', 600);
        } else kit.text(kit.fit(r.label, 296, 16, 700), 294, yy + rh / 2 + 0.5, 16, col, 'left', s ? 700 : 600);
      }
      this._pauseInfo(kit, w, players);
      if (this.pauseWild) this._pauseWild(kit, this.pauseWild, PX, PY + PH + 8, PW);
    }
    const types = this._typesOf(players);
    if (this.howto) footerChips(kit, types, 640, PY + PH - 16, [['back', 'back to the menu']]);
    else footerChips(kit, types, 640, PY + PH - 16, [['nav', 'choose'], ['ok', 'select'], ['back', 'resume']]);
    this._end();
    return action;
  }

  // The right column: CREW, SHIP, SUPPLIES, MISSION, FRIENDS AND FOES.
  _pauseInfo(kit, w, players) {
    const c = kit.ctx, X = 620, W = 380;
    let y = 178;
    const head = (s) => { kit.text(s, X, y, 12, COL.dim, 'left', 700); y += 19; };
    head('CREW');
    (players || []).forEach((p, i) => {
      const seat = Number.isInteger(p.seat) ? p.seat : i;
      let xx = X + kit.seatTag(seat, X, y) + 8, rw = -4;
      for (const r of p.roles || []) rw += kit.measure(r === 'eng' ? 'ENG' : ROLE_NAME[r], 11, 700) + 16;
      // the device name gets whatever the role chips leave, stepping down to 12u before it is cut (a captain's three
      // chips beside "Keyboard: WASD + mouse")
      const dn = Swap.devName(p.device), room = Math.max(60, X + W - xx - Math.max(0, rw) - 8), ns = kit.measure(dn, 13, 600) <= room ? 13 : 12;
      const nm = kit.fit(dn, room, ns, 600);
      kit.text(nm, xx, y + 0.5, ns, COL.label, 'left', 600); xx += kit.measure(nm, ns, 600) + 8;
      for (const r of p.roles || []) {
        const word = r === 'eng' ? 'ENG' : ROLE_NAME[r], ww = kit.measure(word, 11, 700) + 12;
        if (xx + ww > X + W) break;
        c.beginPath(); c.roundRect(xx, y - 9, ww, 18, 9); c.fillStyle = 'rgba(10,15,36,0.9)'; c.fill(); c.lineWidth = 1.3; c.strokeStyle = ROLE_COLOR[r]; c.stroke();
        kit.text(word, xx + ww / 2, y + 0.5, 11, ROLE_COLOR[r], 'center', 700); xx += ww + 4;
      }
      y += 22;
    });
    if (!players || !players.length) { kit.text('Nobody yet!', X, y, 13, COL.dim, 'left', 600); y += 22; }
    const cc = w && w.c;
    if (!cc) return;
    y += 4;
    head('SHIP');
    const H = HULLS[cc.hull];
    if (H) y = kit.wrap(`${H.name} · ${H.perkLine || H.perkName || ''}`, X, y, W, 13, '#ffffff', 'left', 1.3, 600, 2) + 1;   // the perk sentence wraps, never cut
    const view = this.pauseView;   // the live campaign's (pause() refreshes it), never a dialog's copy
    const perk = cc.ally && TX.PERK && TX.PERK[cc.ally];
    if (perk && perk.name) {
      const b = view && view.boosts ? view.boosts.find((q) => q.id === perk.id) : null;
      const label = b ? `${perk.name.toUpperCase()}: ${b.on ? 'ready' : 'resting'}` : perk.name.toUpperCase();
      kit.text(kit.fit(label, W, 12, 700), X, y, 12, b && !b.on ? COL.dim : GOOD, 'left', 700); y += 18;
    }
    y += 4;
    head('SUPPLIES');
    const k = H ? H.cls : 1;
    const rc = typeof CA.rationCap === 'function' ? CA.rationCap(cc) : '?', ec = typeof CA.cellCap === 'function' ? CA.cellCap(cc) : '?';
    const oc = typeof TD.ordnanceCap === 'function' ? TD.ordnanceCap(k) : '?';
    // ordnance only once a heavy that uses it is fitted, as on the top bar (70 7.1, 11 item 6)
    const hv = w && w.player && w.player.tech && w.player.tech.heavy && w.player.tech.heavy.id;
    const ord = !!(hv && TD.TECH && TD.TECH[hv] && TD.TECH[hv].usesOrdnance);
    kit.text(kit.fit(`Rations ${cc.rations ?? 0}/${rc} · Energy cells ${cc.cells ?? 0}/${ec}${ord ? ` · Ordnance ${cc.ordnance ?? 0}/${oc}` : ''}`, W, 13, 600), X, y, 13, '#ffffff', 'left', 600);
    y += 22;
    head('MISSION');
    const m = cc.mission, hint = hintOf(w);
    if (!m) { kit.text('None right now. Hail a planet to find one!', X, y, 13, COL.label, 'left', 600); y += 18; } else {
      kit.text(kit.fit(m.title || 'A mission', W, 14, 700), X, y, 14, NUDGE, 'left', 700); y += 18;
      const plan = Array.isArray(m.plan) ? m.plan : [], now = hint && hint.stage ? hint.stage - 1 : (m.stage | 0);
      // FRIENDS AND FOES (97u) must end above the footer: the plan shows as many rows as are left, at most 4
      const extra = (m.bonusText || (hint && hint.bonus) ? 16 : 0) + (hint && hint.timer ? 16 : 0);
      const fit = clamp(Math.floor((PANEL_BOTTOM - 97 - y - extra) / 16), 1, 4);
      const from = clamp(now - 1, 0, Math.max(0, plan.length - fit));
      for (let i = from; i < plan.length && i < from + fit; i++) {
        const st = i < now ? 'done' : i === now ? 'now' : 'later';
        if (st === 'done') kit.icon('tick', X + 7, y, 12, GOOD);
        else if (st === 'now') { c.beginPath(); c.moveTo(X + 2, y - 5); c.lineTo(X + 11, y); c.lineTo(X + 2, y + 5); c.closePath(); c.fillStyle = NUDGE; c.fill(); }
        else { c.beginPath(); c.arc(X + 7, y, 4, 0, TAU); c.lineWidth = 1.3; c.strokeStyle = COL.dim; c.stroke(); }
        kit.text(kit.fit(String(plan[i].text || ''), W - 20, 12, 600), X + 18, y + 0.5, 12, st === 'later' ? COL.dim : st === 'now' ? '#ffffff' : COL.label, 'left', 600);
        y += 16;
      }
      const b = hint && hint.bonus, btxt = (b && b.text) || m.bonusText;
      if (btxt) {
        const bs = (b && b.state) || m.bonus || 'open';
        kit.icon('star', X + 7, y, 12, bs === 'won' ? GOLD : bs === 'lost' ? COL.disabled : NUDGE, bs === 'open' ? { hollow: true } : undefined);
        kit.text(kit.fit(`${btxt}${m.bonusGold ? ` · +${m.bonusGold} gold` : ''}${bs === 'won' ? ' · got it!' : bs === 'lost' ? ' · missed' : ''}`, W - 20, 12, 600), X + 18, y + 0.5, 12, bs === 'lost' ? COL.disabled : COL.label, 'left', 600);
        y += 16;
      }
      const tm = hint && hint.timer;
      if (tm && Number.isFinite(tm.left)) { kit.icon('hourglass', X + 7, y, 12, BAD); kit.text(`${tm.label || 'Time'} ${clock(tm.left)}`, X + 18, y + 0.5, 12, BAD, 'left', 700); y += 16; }
    }
    y += 6;
    head('FRIENDS AND FOES');
    if (view && Array.isArray(view.chips)) {
      for (const ch of view.chips) {
        const F = fac(ch.faction);
        kit.emblem(ch.faction, X + 9, y, 16);
        kit.text(F.name, X + 24, y + 0.5, 13, F.color, 'left', 700);
        const word = ch.faction === cc.ally ? `ALLY · home port ${PBY[cc.homePort] ? PBY[cc.homePort].name : '?'}` : ch.tier;
        kit.text(kit.fit(word, W - 150, 12, 700), X + W, y + 0.5, 12, ch.faction === cc.ally ? TIER_COLOR.ALLIED : TIER_COLOR[ch.tier] || COL.label, 'right', 700);
        y += 18;
      }
    }
  }

  // Under the panel: the explorer's shelf. Five wild worlds and how far we are with each, and a place for every treasure.
  _pauseWild(kit, v, X, Y, W) {
    const c = kit.ctx, t = this.pauseT, H = 84, TX0 = X + 360;
    kit.panel(X, Y, W, H, PURPLE, 0.96);
    kit.text(`WILD WORLDS · ${v.done} of ${v.total} places explored`, X + 20, Y + 17, 12, COL.dim, 'left', 700);
    for (let i = 0; i < v.worlds.length; i++) {
      const q = v.worlds[i], x = X + 34 + i * 66, known = q.seen || !!q.lead;
      drawGlobe(c, x, Y + 44, 12, q, known, t);
      if (known) kit.text(q.count, x + 17, Y + 44.5, 14, q.done === q.total ? GOOD : '#ffffff', 'left', 700);
      kit.text(known ? q.name : '???', x - 12, Y + 68, 12, COL.label, 'left', 600);
    }
    kit.text('TREASURES', TX0, Y + 17, 12, COL.dim, 'left', 700);
    const own = v.relics, show = own.length ? own[Math.floor(t / 3.2) % own.length] : null;
    for (let i = 0; i < RELIC_IDS.length; i++) {
      const id = RELIC_IDS[i], x = TX0 + 15 + i * 40;
      let got = false; for (const q of own) if (q.id === id) got = true;
      if (got) { if (show && show.id === id) { c.beginPath(); c.arc(x, Y + 43, 17, 0, TAU); c.fillStyle = 'rgba(255,211,77,0.22)'; c.fill(); } drawRelic(c, x, Y + 43, 28, id, t); } else { c.beginPath(); c.arc(x, Y + 43, 11, 0, TAU); c.setLineDash(DASH_RING); c.lineWidth = 1.5; c.strokeStyle = COL.disabled; c.stroke(); c.setLineDash(NODASH); }
    }
    kit.text(kit.fit(show ? `${show.name}: ${show.text}` : 'Scan the places on a wild world to find some!', W - 380, 12, 600), TX0, Y + 69, 12, show ? GOLD : COL.label, 'left', 600);
  }

  // How to play: one card per taken seat (its bindings as chip + verb pairs) and WHAT POWER DOES (live numbers).
  _howto(kit, w, players) {
    const c = kit.ctx, P = players || [], s = w && w.player, solo = P.length <= 1;
    const cards = Math.min(3, P.length) + 1, cols = cards <= 2 || (w && w.fp && cards === 3) ? cards : 2, rowsN = Math.ceil(cards / cols); // 3D: helm + engineering has 12 rows
    const X0 = 280, Y0 = 160, GW = 720, GH = 420, gap = 12;
    const cw = (GW - gap * (cols - 1)) / cols, ch = (GH - gap * (rowsN - 1)) / rowsN;
    for (let i = 0; i < cards; i++) {
      const cx = X0 + (i % cols) * (cw + gap), cy = Y0 + Math.floor(i / cols) * (ch + gap);
      c.beginPath(); c.roundRect(cx, cy, cw, ch, 10); c.fillStyle = 'rgba(16,22,50,0.9)'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = '#39415e'; c.stroke();
      if (i < cards - 1) {
        const p = P[i], seat = Number.isInteger(p.seat) ? p.seat : i, type = BIND.devType(p.device), roles = p.roles || [];
        let xx = cx + 12 + kit.seatTag(seat, cx + 12, cy + 18) + 8;
        const combo = BIND.COMBO_NAME && BIND.comboOf ? BIND.COMBO_NAME[BIND.comboOf(roles)] || '' : '';
        kit.text(kit.fit(combo, cw - (xx - cx) - 12, 14, 700), xx, cy + 18.5, 14, roles.length === 1 ? ROLE_COLOR[roles[0]] : '#ffffff', 'left', 700);
        kit.text(kit.fit(Swap.devName(p.device), cw - 24, 12, 600), cx + 12, cy + 38, 12, COL.dim, 'left', 600);
        const items = safe(() => BIND.hintList(type, roles, { tech: s ? s.tech : null, solo })) || [];
        const colN = cw > 400 ? 2 : 1, iw = (cw - 24) / colN, per = Math.ceil(items.length / colN);
        const lh = Math.min(20, (ch - 56) / Math.max(1, per));
        for (let j = 0; j < items.length; j++) {
          const it = items[j], ix = cx + 12 + Math.floor(j / per) * iw, iy = cy + 58 + (j % per) * lh;
          let ax = ix;
          for (let q = 0; q < it.chips.length; q++) { if (q) ax += 3; ax += it.ring ? kit.holdChip(it.chips[q], ax + 2.5, iy, 0) + 5 : kit.chip(it.chips[q], ax, iy); }
          kit.text(kit.fit(it.word, ix + iw - ax - 10, 12, 600), ax + 5, iy + 0.5, 12, it.role ? ROLE_COLOR[it.role] : COL.label, 'left', 600);
        }
      } else this._powerCard(kit, s, cx, cy, cw, ch);
    }
  }

  _powerCard(kit, s, x, y, w, h) {
    kit.text('WHAT POWER DOES', x + 12, y + 18, 14, COL.eng, 'left', 700);
    const pw = s && s.power ? s.power : null, f1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '?'), f2 = (v) => (Number.isFinite(v) ? v.toFixed(2) : '?');
    const call = (fn) => (s && typeof CORE[fn] === 'function' ? safe(() => CORE[fn](s)) : NaN);
    const range = call('radarRange');
    const R = [
      ['GUNS', 'guns', COL.weapons, `gun energy +${Math.round(call('gunsRegen'))}/s · damage x${f2(call('gunsDmgMul'))}`],
      ['ENGINES', 'engines', COL.helm, `thrust x${f2(call('thrustMul'))} · warp +${f1(call('warpRate'))} · maneuver recharge`],
      ['SHIELDS', 'shields', COL.shield, `${Math.round(s && s.shCap ? s.shCap : 0)} max · +${Math.round(call('shieldRegenRate'))}/s · gadget recharge`],
      ['RADAR', 'radar', COL.dim, `${Number.isFinite(range) ? (range / 1000).toFixed(1) : '?'}k range · 2 pips show every enemy part · 3 and 4 wear stations faster`],
    ];
    const rh = (h - 36) / 4;
    for (let i = 0; i < 4; i++) {
      const yy = y + 40 + i * rh, r = R[i], pips = pw ? pw[r[1]] | 0 : 0;
      kit.text(r[0], x + 12, yy, 13, r[2], 'left', 700);
      for (let q = 0; q < 4; q++) { const c = kit.ctx; c.beginPath(); c.roundRect(x + 86 + q * 12, yy - 5, 9, 10, 2); c.fillStyle = q < pips ? r[2] : COL.pipOff; c.fill(); }
      kit.wrap(r[3], x + 12, yy + 17, w - 24, 12, COL.label, 'left', 1.2, 600, rh > 60 ? 3 : 2);
    }
  }

  // ---------------------------------------------------------------- warp map (70 6.6)

  warpMap(w, pl, input, time, fresh = false) {
    const s = w && w.player;
    if (!s || !s.alive || !pl || !pl.device) return true;
    const P = w.worlds || w.planets || [], n = P.length, hint = hintOf(w);
    const dt = this.lastWarpT > 0 ? clamp(time - this.lastWarpT, 0, 0.1) : 1 / 60;
    if (fresh || time - this.lastWarpT > 0.25) {
      this.warpSel = warpStart(w, hint); this.warpHp = s.hp; this.warpDir.on = true; this.warpDir.t = 0; this.warpDeny = 0; this.warpView = null;
      this.warpNear = threatNear(w, s);
    }
    // the allegiance view is rebuilt twice a second, not every frame (the sim keeps running under the map)
    if (!this.warpView || time - this.warpViewT > 0.5) { this.warpView = w.c && typeof CA.allegianceView === 'function' ? CA.allegianceView(w.c) : null; this.warpWild = wildView(w.c); this.warpViewT = time; }
    this.lastWarpT = time;
    // closes by itself: hull damage, or a hostile coming within 1500 wu after it opened (one already there when it
    // opened keeps it open with "Can't warp: Enemies too close"; the near planet's own patrol never counts)
    if (s.hp < this.warpHp - 0.01) return true;
    this.warpHp = s.hp;
    const near = threatNear(w, s);
    if (near && !this.warpNear) return true;
    this.warpNear = near;
    const d = pl.device, roles = pl.roles || ['helm'], blocked = typeof CA.warpBlocked === 'function' ? CA.warpBlocked(w) : null;
    if (!fresh && n) {
      // pick by direction with the fly stick, or a pad's D-pad (edge, then repeat while held)
      const B = d.b || {}, sx = d.lx || 0, sy = d.ly || 0, stick = Math.hypot(sx, sy) > 0.55;
      const vx = stick ? sx : (B.right ? 1 : 0) - (B.left ? 1 : 0), vy = stick ? sy : (B.down ? 1 : 0) - (B.up ? 1 : 0);
      const on = Math.hypot(vx, vy) > 0.55;
      let step = false;
      if (on && !this.warpDir.on) { step = true; this.warpDir.t = 0.38; } else if (on) { this.warpDir.t -= dt; if (this.warpDir.t <= 0) { step = true; this.warpDir.t = 0.22; } }
      this.warpDir.on = on;
      if (step) { const j = pickToward(P, this.warpSel, vx, vy); if (j >= 0) { this.warpSel = j; this._sfx('move'); } }
      if (verbPressed(d, roles, 'hail')) {
        if (blocked) { this._sfx('deny'); this.warpDeny = 0.35; } else if (typeof CA.warpTo === 'function' && CA.warpTo(w, P[this.warpSel])) return true;
      }
      if (verbPressed(d, roles, 'warp') || (d.type === 'kb1' && d.warpAlt)) { this._sfx('back'); return true; }
      if (d.menu && d.menu.back && !boundBack(d, roles)) { this._sfx('back'); return true; }
    }
    this.warpDeny = Math.max(0, this.warpDeny - dt);
    this._drawWarp(w, pl, hint, blocked, time);
    return false;
  }

  _drawWarp(w, pl, hint, blocked, time) {
    const kit = this.kit, c = kit.ctx, s = w.player, P = w.worlds || w.planets || [], cc = w.c, wv = this.warpWild;
    kit.units(); c.textBaseline = 'middle'; c.globalAlpha = 1; c.setLineDash(NODASH);
    const Wu = kit.Wu, Hf = (kit.Hu || 720) - 202, cx = Wu / 2;
    const X = cx - 350, Y = 52 + Math.max(0, (Hf - 456) / 2), PW = 700, PH = 456;
    c.globalAlpha = 0.94; kit.panel(X, Y, PW, PH, PURPLE, 1); c.globalAlpha = 1;
    kit.text('WARP MAP', X + 16, Y + 15, 16, '#d8c8ff', 'left', 700);
    if (wv) kit.text(`Wild places explored: ${wv.done} of ${wv.total}`, X + PW - 16, Y + 15.5, 13, COL.label, 'right', 600);
    // the map square
    const MX = X + 8, MY = Y + 28, MS = 420, mcx = MX + MS / 2, mcy = MY + MS / 2;
    let far = 1;
    for (const p of P) far = Math.max(far, Math.hypot(p.x, p.y) + (p.radius || 200));
    const sc = (MS / 2 - 24) / far;
    c.save();
    c.beginPath(); c.roundRect(MX, MY, MS, MS, 8); c.fillStyle = 'rgba(6,9,24,0.9)'; c.fill(); c.clip();
    // orbits, the belt (dotted band), the sun
    c.setLineDash(DASH_ORBIT); c.lineWidth = 1; c.strokeStyle = 'rgba(160,140,255,0.18)';
    for (const p of P) { c.beginPath(); c.arc(mcx, mcy, Math.hypot(p.x, p.y) * sc, 0, TAU); c.stroke(); }
    c.setLineDash(NODASH);
    const br = ((BELT.inner + BELT.outer) / 2) * sc;
    c.globalAlpha = 0.1; c.lineWidth = (BELT.outer - BELT.inner) * sc; c.strokeStyle = '#c9b48a'; c.beginPath(); c.arc(mcx, mcy, br, 0, TAU); c.stroke();
    c.globalAlpha = 0.55; c.lineWidth = 2; c.setLineDash(DASH_BELT); c.lineCap = 'round'; c.beginPath(); c.arc(mcx, mcy, br, 0, TAU); c.stroke();
    c.setLineDash(NODASH); c.globalAlpha = 1; c.lineCap = 'butt';
    c.fillStyle = '#ffd84a'; c.beginPath();
    for (let i = 0; i < 20; i++) { const a = (i / 20) * TAU + time * 0.2, r = (i % 2 ? 5 : 9); c.lineTo(mcx + Math.cos(a) * r, mcy + Math.sin(a) * r); }
    c.closePath(); c.fill();
    // the jump line
    const tgt = P[this.warpSel], sx = mcx + s.x * sc, sy = mcy + s.y * sc;
    if (tgt) {
      c.beginPath(); c.moveTo(sx, sy); c.lineTo(mcx + tgt.x * sc, mcy + tgt.y * sc);
      c.setLineDash(DASH_JUMP); c.lineDashOffset = -time * 24; c.strokeStyle = blocked ? COL.dim : '#d8c8ff'; c.lineWidth = 2; c.stroke();
      c.setLineDash(NODASH); c.lineDashOffset = 0;
    }
    // planets: eared disc, emblem, rings for ally / hostile, the home house, service icons
    const view = this.warpView;
    for (let i = 0; i < P.length; i++) {
      const p = P[i], px = mcx + p.x * sc, py = mcy + p.y * sc, F = fac(p.faction), on = i === this.warpSel;
      if (p.kind === 'wild') { this._warpWildSpot(kit, p, wv && wv.byId[p.id], px, py, on, time, MX, MS); continue; }
      const pv = view && view.planets ? view.planets[p.id] : null, tier = pv ? pv.tier : cc && typeof CA.tierOf === 'function' ? CA.tierOf(cc, p.faction) : 'NEUTRAL';
      const r = on ? 10 : 7.5;
      if (on) { c.beginPath(); c.arc(px, py, r + 7 + Math.sin(time * 5) * 1.5, 0, TAU); c.lineWidth = 2; c.strokeStyle = '#ffffff'; c.stroke(); }
      c.fillStyle = p.color || F.color;
      c.beginPath(); c.arc(px - r * 0.75, py - r * 0.85, r * 0.38, 0, TAU); c.fill();
      c.beginPath(); c.arc(px + r * 0.75, py - r * 0.85, r * 0.38, 0, TAU); c.fill();
      c.beginPath(); c.arc(px, py, r, 0, TAU); c.fill();
      c.lineWidth = 2; c.strokeStyle = F.color; c.stroke();
      if (cc && cc.ally === p.faction) { c.beginPath(); c.arc(px, py, r + 3.5, 0, TAU); c.lineWidth = 1.8; c.strokeStyle = GOLD; c.stroke(); }
      if (tier === 'HOSTILE') {
        c.beginPath(); c.arc(px, py, r + 3.5, 0, TAU); c.lineWidth = 1.8; c.strokeStyle = '#ff5a4a'; c.stroke();
        kit.icon('cross', px + r + 6, py - r - 2, 10, '#ff5a4a');
      }
      kit.emblem(p.faction, px - r - 9, py, 11);
      if (cc && cc.homePort === p.id) kit.icon('house', px + r + 8, py + 1, 11, GOLD);
      const info = PLANET_INFO[p.id] || NO;
      let ix = px - 13;
      for (const ic of SERVICE_ICONS) {
        const has = ic === 'wrench' ? !!info.yard : ic === 'flask' ? info.tech === 'full' : true;
        if (!has) continue;
        miniIcon(c, ic, ix, py + r + 9, 10, on ? '#ffffff' : COL.dim); ix += 13;
      }
      const ls = on ? 12 : 10, lw = kit.measure(p.name, ls, 700) / 2 + 4;   // a name near the edge stays inside the square
      kit.outlined(p.name, clamp(px, MX + lw, MX + MS - lw), py + r + 22, ls, on ? '#ffffff' : F.color, 'center', 700);
    }
    // the objective: rotating diamond, its verb and a dashed ring
    const pt = hint && hint.point;
    if (pt && Number.isFinite(pt.x)) {
      const ox = mcx + pt.x * sc, oy = mcy + pt.y * sc;
      c.beginPath(); c.arc(ox, oy, Math.max(6, (hint.radius || 250) * sc), 0, TAU); c.setLineDash(DASH_RING); c.lineWidth = 1.2; c.strokeStyle = COL.objective; c.stroke(); c.setLineDash(NODASH);
      const onGlobe = !!hint.body;   // a place on a wild world: its globe stays in sight, the word stands clear of the ring round it
      if (!onGlobe) { c.save(); c.translate(ox, oy); c.rotate(time * 2); c.fillStyle = COL.objective; c.fillRect(-4.5, -4.5, 9, 9); c.restore(); }
      if (hint.verb) kit.outlined(String(hint.verb), ox, oy - (onGlobe ? 24 : 14), 10, COL.objective, 'center', 700);
    }
    // our ship
    c.save(); c.translate(sx, sy); c.rotate(s.a || 0);
    c.beginPath(); c.moveTo(8, 0); c.lineTo(-5, -5); c.lineTo(-5, 5); c.closePath(); c.fillStyle = '#ffffff'; c.fill(); c.restore();
    c.restore();
    // info column
    const IX = X + 440, IW = 244, d = pl.device, roles = pl.roles || ['helm'];
    let y = Y + 52;
    if (tgt && tgt.kind === 'wild') y = this._warpWildInfo(kit, tgt, wv && wv.byId[tgt.id], IX, y, IW, time) + 8;
    else if (tgt) {
      const F = fac(tgt.faction), pv = view && view.planets ? view.planets[tgt.id] : null, tier = pv ? pv.tier : 'NEUTRAL';
      kit.text(kit.fit(tgt.name, IW, 18, 700), IX, y, 18, '#ffffff', 'left', 700); y += 26;
      y = kit.wrap(pv ? pv.label : `${F.short} · ${tier}`, IX, y, IW, 15, TIER_COLOR[tier] || F.color, 'left', 1.25, 700, 2) + 4;
      y = kit.wrap(SERVICE_WORDS[tgt.id] || 'Stores', IX, y, IW, 15, COL.label, 'left', 1.25, 600, 2) + 4;
      if (tier === 'HOSTILE') { kit.text('They shoot on sight here!', IX, y, 15, BAD, 'left', 700); y += 22; }
      y += 8;
    }
    const shake = this.warpDeny > 0 ? Math.sin(time * 70) * 4 * (this.warpDeny / 0.35) : 0;
    const hc = chipOf(d, roles, 'hail', 'A'), wc = chipOf(d, roles, 'warp', 'Y');
    if (blocked) y = kit.wrap(`Can't warp: ${blocked}`, IX + shake, y, IW, 15, BAD, 'left', 1.25, 700, 3) + 6;
    else {
      const cw = kit.chip(hc, IX, y);
      kit.text(kit.fit('Jump (uses 1 energy cell)', IW - cw - 8, 15, 700), IX + cw + 7, y + 0.5, 15, GOOD, 'left', 700); y += 26;
    }
    kit.text(`Warp charge ${Math.floor(s.warp || 0)}% · Energy cells ${cc ? cc.cells | 0 : 0}`, IX, y, 13, COL.label, 'left', 600); y += 26;
    const nav = BIND.devType(d) === 'pad' ? 'L-stick' : BIND.devType(d) === 'kb1' ? 'WASD' : 'Arrows';
    let xx = IX + kit.chip(nav, IX, y) + 6;
    kit.text('pick a world', xx, y + 0.5, 13, COL.label, 'left', 600); y += 26;
    xx = IX + kit.chip(wc, IX, y) + 6;
    kit.text('close', xx, y + 0.5, 13, COL.label, 'left', 600);
    c.setTransform(kit.dpr, 0, 0, kit.dpr, 0, 0); c.globalAlpha = 1;
  }

  // A wild world on the map: its own small globe with how much of it is explored; a question mark until somebody has been.
  _warpWildSpot(kit, p, v, px, py, on, time, MX, MS) {
    const c = kit.ctx, r = on ? 9.5 : 7, known = !!v && (v.seen || !!v.lead);
    if (on) { c.beginPath(); c.arc(px, py, r + 7 + Math.sin(time * 5) * 1.5, 0, TAU); c.lineWidth = 2; c.strokeStyle = '#ffffff'; c.stroke(); }
    drawGlobe(c, px, py, r, p, known, time);
    if (v && v.lead) { const q = 1 + 0.2 * Math.sin(time * 6); kit.icon('star', px + r + 6, py - r - 1, 11 * q, COL.objective); } // a rumour points here
    else if (v && v.again) kit.icon('crate', px + r + 6, py - r - 1, 11, GOOD);
    else if (v && v.done === v.total) kit.icon('tick', px + r + 6, py - r - 1, 11, GOOD);
    const ls = on ? 12 : 10, str = !known ? '???' : on ? p.name : v.label, lw = kit.measure(str, ls, 700) / 2 + 4;
    kit.outlined(str, clamp(px, MX + lw, MX + MS - lw), py + r + 10, ls, on ? '#ffffff' : p.accent || COL.label, 'center', 700);
  }
  // Its page beside the map: the three places on it, by name once the crew has seen it from near by.
  _warpWildInfo(kit, p, v, x, y, w, time) {
    const c = kit.ctx, known = !!v && (v.seen || !!v.lead);
    drawGlobe(c, x + 13, y, 12, p, known, time);
    kit.text(kit.fit(known ? p.name : '???', w - 34, 18, 700), x + 33, y, 18, '#ffffff', 'left', 700); y += 27;
    if (!known) return kit.wrap('A wild world. Nobody has been there yet!', x, y, w, 15, COL.label, 'left', 1.3, 600, 3) + 4;
    kit.text(v.done === v.total ? 'Wild world · all explored!' : `Wild world · explored ${v.done} of ${v.total}`, x, y, 15, p.accent || COL.label, 'left', 700); y += 24;
    for (const q of p.sites) {
      const lead = v.lead === q.name;
      if (q.again) kit.icon('crate', x + 7, y, 13, GOOD); else if (q.done) kit.icon('tick', x + 7, y, 13, GOOD); else if (lead) kit.icon('star', x + 7, y, 13, COL.objective);
      else { c.beginPath(); c.arc(x + 7, y, 4.5, 0, TAU); c.lineWidth = 1.5; c.strokeStyle = COL.label; c.stroke(); }
      kit.text(kit.fit(v.seen || lead ? q.name : '???', w - 22, 14, 600), x + 20, y + 0.5, 14, q.done && !q.again ? COL.label : '#ffffff', 'left', 600); y += 20;
    }
    if (v.lead) { y += 2; kit.text('You heard a rumour about this!', x, y, 13, COL.objective, 'left', 700); y += 20; } else if (v.again) { y += 2; kit.text('New supplies have turned up!', x, y, 13, GOOD, 'left', 700); y += 20; }
    return y;
  }

  // ---------------------------------------------------------------- the picker screens and role cards

  picker(node, input, dt) {
    if (!node) return true;
    const mod = node.kind === 'title' ? Title : Swap, fr = this.pfr;
    fr.dt = dt; fr.audio = this.audio; fr.input = input; fr.kit = this.kit;
    mod.input(node, input, fr);
    mod.draw(node, this.kit.ctx, fr);
    this._end();
    return !!node.closed;
  }

  roleCards(rc) {
    if (!rc) return false;
    const fr = this.pfr;
    fr.kit = this.kit; fr.audio = this.audio;
    const on = Swap.drawRoleCards(rc, this.kit.ctx, fr);
    this._end();
    return on;
  }
}

// ------------------------------------------------------------------ helpers

const NOWILDS = [], RELIC_IDS = Object.keys(RELICS);
const pop = (t) => (t < 0.35 ? 0.4 + 0.9 * (t / 0.35) : t < 0.5 ? 1.3 - 2 * (t - 0.35) : 1);   // a prize jumps up at you
// exploreView with what the map and the pause page ask it: rows by world id, the counts, their words. It allocates: twice a second.
function wildView(cc) {
  if (!cc || !cc.wild) return null;
  const v = safe(() => WI.exploreView(cc));
  if (!v) return null;
  v.byId = {}; v.done = v.total = 0;
  for (const q of v.worlds) { v.byId[q.id] = q; q.count = `${q.done}/${q.total}`; q.label = `${q.name} ${q.count}`; v.done += q.done; v.total += q.total; }
  return v;
}
function safe(fn) { try { return fn(); } catch { return null; } }
function hintOf(w) { try { return WI.crewHint(w); } catch { return null; } }   // the mission's, or how to explore a wild world
const SERVICE_ICONS = ['wrench', 'flask', 'crate'];
// "Shipyard · Tech lab · Stores" per planet (70 6.6 line 3), built once
const SERVICE_WORDS = {};
for (const p of PLANETS) { const i = PLANET_INFO[p.id] || NO, sv = []; if (i.yard) sv.push('Shipyard'); if (i.tech === 'full') sv.push('Tech lab'); sv.push('Stores'); SERVICE_WORDS[p.id] = sv.join(' · '); }
const clock = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// One flight verb of the helm owner's seat, pressed this frame (input.js's verbPressed: BINDINGS, kb1's borrowed M).
function verbPressed(d, roles, verb) {
  if (typeof IN.verbPressed === 'function') return IN.verbPressed(d, roles, verb);
  const list = (typeof BIND.inputsFor === 'function' ? BIND.inputsFor(BIND.devType(d), roles, verb) : null) || [];
  if (d.p) for (const k of list) if (d.p[k]) return true;
  return false;
}
function chipOf(d, roles, verb, dflt) {
  const b = typeof BIND.bindingOf === 'function' ? BIND.bindingOf(BIND.devType(d), roles, verb) : null;
  return (b && b.chips && b.chips[0]) || dflt;
}
// Is the device's menu back key also a flight binding for this seat? (then it cannot close the warp map)
const BACK_IN = { pad: 'b', kb1: 'KeyC', kb2: 'Backspace' };
function boundBack(d, roles) {
  const t = BIND.devType(d), B = typeof BIND.bindingsFor === 'function' ? BIND.bindingsFor(t, roles) : null;
  if (!B || !B.all) return true;
  for (const b of B.all) if (b.in && b.in.includes(BACK_IN[t])) return true;
  return false;
}

// A footer line of menu verbs, one chip per device type aboard: [[verb, words], ...] centred on (cx, y).
const FOOT_TALK = [['nav', 'choose'], ['ok', 'select'], ['back', 'back']], FOOT_NOBACK = [['nav', 'choose'], ['ok', 'select']];
const _seen = [];
function footerChips(kit, types, cx, y, items = FOOT_TALK) {
  let total = 0;
  for (let pass = 0; pass < 2; pass++) {
    let x = pass ? cx - total / 2 : 0;
    for (let i = 0; i < items.length; i++) {
      if (i) { if (pass) kit.text('·', x + 9, y, 13, COL.disabled, 'center', 700); x += 18; }
      _seen.length = 0;
      for (const t of types) {
        const lab = BIND.menuChip(t, items[i][0]);
        if (!lab || _seen.includes(lab)) continue;
        _seen.push(lab);
        x += (pass ? kit.chip(lab, x, y) : kit.chipWidth(lab)) + 4;
      }
      x += 2;
      if (pass) kit.text(items[i][1], x, y + 0.5, 13, COL.label, 'left', 600);
      x += kit.measure(items[i][1], 13, 600);
    }
    total = x;
  }
}

// v1's victory confetti, across the whole canvas (u, safe-frame origin).
const CONF_COL = ['#ffd34d', '#ff7ac8', '#5ad1ff', '#7dff8a', '#ff7a66', '#ffffff'];
function confetti(c, kit, time) {
  const W = kit.Wu, H = kit.Hu;
  for (let i = 0; i < 120; i++) {
    const sp = 60 + ((i * 37) % 120), yy = ((time * sp + i * 71) % (H + 40)) - 20 - kit.oy;
    c.save(); c.translate(((i * 0.6180339) % 1) * W - kit.ox + Math.sin(time * 1.3 + i) * 30, yy); c.rotate(time * 3 + i);
    c.fillStyle = CONF_COL[i % CONF_COL.length]; c.fillRect(-5, -3, 10, 6); c.restore();
  }
}
