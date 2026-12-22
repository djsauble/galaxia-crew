// Shipyard and hangar screen (70 §5): the campaign's `yard` node (40 5.7) and its `yardConfirm` pop-up (70 4.7).
// One list holds the hulls for sale here and the crew's own ships; the highlighted one turns in the 3D window, a
// comparison table sets it against the ship being flown (as fitted), and the notes column gives its perk, its tech,
// and the 'a new ship starts with empty tech' warning. Every button calls one of the node's options
// (node.options[i].act()); nothing else changes any state. data is read exactly as 40 5.7 and 90 7.2 define it.
//
// Screen interface (90 8.6), the same as techbay.js (see its header for the frame fields: w, t, dt, kit, W, H, dpr,
// devs, sfx, and the OUT field frame.preview = { rect (CSS px), opts }):
//   draw(node, ctx, frame)     node.kind 'yard' | 'confirm' (yardConfirm, drawn over the last yard node, dimmed)
//   input(node, m, frame)      m: merged menu input (90 5.3). up / down move through both sections, ok buys
//                              (`hull:<id>`, opens yardConfirm) or flies (`fly:<id>`, no confirm), alt calls `refit`,
//                              back calls node.options[node.back]. Returns true when it called an option's act().
//   KINDS = ['yard'], CONFIRMS = ['yardConfirm']
// The cursor starts on the ship being flown and follows a hull through a purchase or a swap (by hull id).
// Perk sentences are HULLS[id].perkLine and bias lines HULLS[id].bias (D19): no hull text lives here.
// Comparison bars are scaled to the best value among the ten player hulls (or a fitted value above it).
import { hullColor } from '../render/hudkit.js';
import { FACTIONS } from '../sim/data.js';
import { HULLS } from '../sim/hulldata.js';
import { TECH } from '../sim/techdata.js';
import {
  screenBegin, screenEnd, header, footer, previewWindow, cursorFrame, chevrons, drawConfirm, confirmInput, findOpt,
  act, tierFor, okChip, ROMAN,
} from './techbay.js';

export const KINDS = ['yard'];
export const CONFIRMS = ['yardConfirm'];

const LIST = { x: 28, y: 76, w: 400, h: 540 };
const PREV = { x: 448, y: 76, w: 804, h: 290 };
const COMP = { x: 448, y: 378, w: 520, h: 238 };
const NOTES = { x: 980, y: 378, w: 272, h: 238 };
const CARD_H = 78, CARD_GAP = 8, HEAD_H = 26;
const LINES = ['gun', 'heavy', 'defense', 'drive'];
const LINE_LABEL = { gun: 'MAIN GUN', heavy: 'HEAVY', defense: 'DEFENSE', drive: 'DRIVE' };
const GOLD = '#ffd34d', BAD = '#ff9a7a', GOOD = '#8dffa8';
const STATS = [
  ['HULL', 'hp'], ['ARMOR', 'armor'], ['SHIELDS', 'shield'], ['THRUST', 'accel'],
  ['TURNING', 'turn'], ['TOP SPEED', 'vmax'], ['MAIN GUN', 'barrels'], ['POWER', 'pips'],
];
const F_ITEMS = [['move', 'choose'], ['ok', 'buy / fly it'], ['alt', 'refit tech on the ship you are flying'], ['back', 'back']];
const F_NOREFIT = [['move', 'choose'], ['ok', 'buy / fly it'], ['back', 'back']];

// The best stock value among the ten player hulls, per stat (bars are scaled to it).
const BEST = { hp: 1, armor: 0.01, shield: 1, accel: 1, turn: 0.1, vmax: 1, barrels: 1, pips: 1 };
for (const h of Object.values(HULLS)) {
  const v = { hp: h.hp, armor: h.armor, shield: h.shield, accel: h.accel, turn: h.turn, vmax: h.vmax, barrels: h.K, pips: h.pips };
  for (const k in BEST) if (v[k] > BEST[k]) BEST[k] = v[k];
}
const _best = { ...BEST };

const fcol = (f) => (FACTIONS[f] ? FACTIONS[f].color : '#ffd34d');
const fdark = (f) => (FACTIONS[f] ? FACTIONS[f].dark : '#5a4a1c');
const sfx = (frame, n) => { if (frame && frame.sfx) frame.sfx(n); };
const hpFrac = (hp) => (hp == null ? 1 : hp > 1.001 ? hp / 100 : hp);
const fmt = (k, v) => (k === 'armor' ? `${Math.round(v * 100)}%` : k === 'turn' ? (Math.round(v * 10) / 10).toFixed(1)
  : k === 'barrels' ? `x${Math.round(v)} barrel${Math.round(v) === 1 ? '' : 's'}` : String(Math.round(v)));
const fmtDiff = (k, d) => (k === 'armor' ? `${Math.round(Math.abs(d) * 100)}%` : k === 'turn' ? (Math.round(Math.abs(d) * 10) / 10).toFixed(1)
  : String(Math.round(Math.abs(d))));

// ------------------------------------------------------------------ state

const S = { node: null, under: null, expect: false, seenT: 0, sel: 0, selKey: '', selId: '', scroll: 0, shake: 0, rowsOf: null, rows: [], picks: [], height: 0 };

// List rows for a node: section heads and cards with their y offsets inside the list (cached per node).
function rowsFor(node) {
  if (S.rowsOf === node) return;
  S.rowsOf = node;
  const d = node.data || {}, rows = S.rows, picks = S.picks;
  rows.length = 0; picks.length = 0;
  let y = 0;
  const add = (kind, list, label) => {
    rows.push({ kind: 'head', label, y }); y += HEAD_H;
    if (!list.length) { rows.push({ kind: 'none', y }); y += 30; }
    for (const e of list) { picks.push(rows.length); rows.push({ kind, e, y, key: `${kind}:${e.id}` }); y += CARD_H + CARD_GAP; }
  };
  add('sale', d.sale || [], 'FOR SALE HERE');
  y += 4;
  add('own', d.hangar || [], 'YOUR HANGAR');
  S.height = y - CARD_GAP;
}

function sync(node, frame) {   // as techbay.js: a continuation only right after this screen's own act
  const t = frame.t || 0, gap = t - S.seenT;
  S.seenT = t;
  if (node === S.node) return;
  S.node = node;
  const cont = S.expect && gap < 1;
  S.expect = false;
  if (node.kind === 'confirm') return;
  const prev = S.under;
  S.under = node;
  rowsFor(node);
  const d = node.data || {};
  let at = -1;
  if (cont && prev) {
    for (let i = 0; i < S.picks.length && at < 0; i++) if (S.rows[S.picks[i]].key === S.selKey) at = i;
    for (let i = 0; i < S.picks.length && at < 0; i++) if (S.rows[S.picks[i]].e.id === S.selId) at = i;
  }
  if (at < 0) {   // a fresh open: the ship being flown
    for (let i = 0; i < S.picks.length && at < 0; i++) { const r = S.rows[S.picks[i]]; if (r.kind === 'own' && (r.e.current || r.e.id === d.flying)) at = i; }
    if (!cont) S.scroll = -1;
  }
  setSel(at < 0 ? Math.min(S.sel, S.picks.length - 1) : at);
}
function setSel(i) {
  S.sel = Math.max(0, i);
  const r = S.rows[S.picks[S.sel]];
  S.selKey = r ? r.key : ''; S.selId = r ? r.e.id : '';
}
const selRow = () => S.rows[S.picks[S.sel]] || null;

// ------------------------------------------------------------------ input

export function input(node, m, frame = {}) {
  if (!node || !m) return false;
  sync(node, frame);
  if (node.kind === 'confirm') { if (confirmInput(node, m, frame)) return (S.expect = true); return false; }
  if (m.back) return node.back != null && act(node.options[node.back], frame, 'back');
  const n = S.picks.length;
  if (n && (m.up || m.left)) { setSel((S.sel + n - 1) % n); sfx(frame, 'move'); }
  if (n && (m.down || m.right)) { setSel((S.sel + 1) % n); sfx(frame, 'move'); }
  const r = selRow();
  if (m.ok && r) {
    if (act(findOpt(node, r.e.optKey), frame)) return (S.expect = true);
    S.shake = 0.3;
  } else if (m.alt) return act(findOpt(node, 'refit'), frame);   // leaves for the refit node (techbay.js)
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
  if (base && base.kind === 'yard') drawYard(base, kit, frame, node !== base);
  if (node.kind === 'confirm') drawConfirm(node, kit, frame, base ? fcol(planetFaction(base)) : null);
  screenEnd(kit);
}
const planetFaction = (node) => {
  const d = node.data || {};
  for (const e of d.sale || []) if (e.faction) return e.faction;
  return node.speaker && node.speaker.faction ? node.speaker.faction : FACTION_OF[node.planet] || null;
};
const FACTION_OF = {};
for (const f of Object.keys(FACTIONS)) for (const p of FACTIONS[f].planets) FACTION_OF[p] = f;

function drawYard(node, kit, frame, frozen) {
  rowsFor(node);
  const d = node.data || {}, c = kit.ctx, t = frame.t || 0, dt = frame.dt || 0, cc = frame.w && frame.w.c;
  const f = FACTION_OF[node.planet] || planetFaction(node), tier = tierFor(cc, f);
  const fleet = d.fleet || { owned: (d.hangar || []).length, total: 7 };
  header(kit, 'SHIPYARD', node.planet, tier, `Your fleet: ${fleet.owned} of ${fleet.total}`, cc ? cc.gold | 0 : 0);

  // ---- the ship list, scrolled so the cursor's card shows
  const L = LIST, r = selRow();
  const maxScroll = Math.max(0, S.height - L.h);
  let want = S.scroll < 0 ? 0 : S.scroll;
  if (r) {
    const top = r.y - (S.picks[0] === S.picks[S.sel] || S.rows[S.picks[S.sel] - 1].kind === 'head' ? HEAD_H : 0) - 4;
    if (top < want) want = top;
    if (r.y + CARD_H + 8 > want + L.h) want = r.y + CARD_H + 8 - L.h;
  }
  want = Math.max(0, Math.min(maxScroll, want));
  S.scroll = S.scroll < 0 || dt <= 0 ? want : S.scroll + (want - S.scroll) * Math.min(1, dt * 14);   // a frozen frame snaps
  c.save(); c.beginPath(); c.rect(L.x - 8, L.y - 8, L.w + 16, L.h + 16); c.clip();
  for (let i = 0; i < S.rows.length; i++) {
    const row = S.rows[i], y = L.y + row.y - S.scroll;
    if (y > L.y + L.h || y + CARD_H < L.y) continue;
    if (row.kind === 'head') {
      kit.text(row.label, L.x, y + 11, 12, '#8ea0cc', 'left', 700);
      c.globalAlpha = 0.6; c.fillStyle = '#39415e'; c.fillRect(L.x + kit.measure(row.label, 12, 700) + 10, y + 11, L.w - kit.measure(row.label, 12, 700) - 10, 1.5); c.globalAlpha = 1;
    } else if (row.kind === 'none') kit.text('Nothing else for sale here.', L.x + 12, y + 12, 14, '#667196', 'left', 600);
    else {
      const sh = row === r && S.shake > 0 ? Math.sin(t * 70) * 4 * (S.shake / 0.3) : 0;
      drawCard(kit, node, row, L.x + sh, y, frame);
    }
  }
  if (r) {
    const y = L.y + r.y - S.scroll;
    if (!frozen) cursorFrame(kit, L.x, y, L.w, CARD_H, t);
    else { c.beginPath(); c.roundRect(L.x - 4, y - 4, L.w + 8, CARD_H + 8, 11); c.lineWidth = 3; c.strokeStyle = '#ffd34d'; c.stroke(); }
  }
  // more above or below: the list fades out at that edge and an arrow says so
  if (S.scroll > 2) edgeFade(kit, L.y - 8, 30, true);
  if (S.scroll < maxScroll - 2) edgeFade(kit, L.y + L.h - 22, 30, false);
  c.restore();
  if (S.scroll > 2) kit.icon('up', L.x + L.w / 2, L.y + 6, 12, '#b9c7ee');
  if (S.scroll < maxScroll - 2) kit.icon('down', L.x + L.w / 2, L.y + L.h - 6, 12, '#b9c7ee');

  // ---- preview, comparison, notes
  const e = r ? r.e : null, H = e ? HULLS[e.id] : null;
  const p = e && e.preview;   // copied, never written: node data is read-only
  if (e) {   // a missing preview falls back to the entry itself (stock for sale, as fitted for an owned ship)
    _po.hull = (p && p.hull) || e.id; _po.tech = p ? p.tech || null : r.kind === 'own' ? e.tech : null;
    _po.livery = (p && p.livery) || (cc && cc.livery) || 'adv'; _po.accent = (p && p.accent) || fcol(f);
    _po.highlight = (p && p.highlight) || null; _po.t = t;
  }
  previewWindow(kit, frame, PREV, e ? _po : null, e ? `${e.name} (class ${e.cls})` : '');
  if (e) {
    compare(kit, d, e, H);
    notes(kit, d, r, e, H);
  }
  const hasRefit = !!findOpt(node, 'refit');
  footer(kit, hasRefit ? F_ITEMS : F_NOREFIT, frame);
}
const _po = { hull: '', tech: null, livery: 'adv', accent: '', highlight: null, t: 0 };
const FADES = new WeakMap();
function edgeFade(kit, y, h, top) {
  const c = kit.ctx;
  let g = FADES.get(c);
  if (!g) { g = {}; FADES.set(c, g); }
  const key = (top ? 't' : 'b') + y;
  if (!g[key]) {
    const gr = c.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(top ? 1 : 0, 'rgba(4,6,18,0)'); gr.addColorStop(top ? 0 : 1, 'rgba(4,6,18,0.96)');
    g[key] = gr;
  }
  c.fillStyle = g[key]; c.fillRect(LIST.x - 8, y, LIST.w + 16, h);
}

// One ship card (70 5.1): class pill, name, emblem and the state; then the bias line or the fitted tech.
function drawCard(kit, node, row, x, y, frame) {
  const c = kit.ctx, e = row.e, o = findOpt(node, e.optKey), own = row.kind === 'own', w = LIST.w;
  const col = fcol(e.faction);
  c.beginPath(); c.roundRect(x, y, w, CARD_H, 9); c.fillStyle = 'rgba(16,22,50,0.94)'; c.fill();
  if (own && e.current) { c.globalAlpha = 0.16; c.fillStyle = col; c.fill(); c.globalAlpha = 1; }
  if (own && e.current) { c.lineWidth = 2; c.strokeStyle = '#ffffff'; c.stroke(); }
  else { c.lineWidth = 1.5; c.strokeStyle = col; c.globalAlpha = 0.55; c.stroke(); c.globalAlpha = 1; }
  // line 1
  const pill = `CLASS ${e.cls}`, pw = kit.measure(pill, 12, 700) + 14;
  c.beginPath(); c.roundRect(x + 12, y + 14, pw, 20, 10); c.fillStyle = e.faction ? fdark(e.faction) : '#5a4a1c'; c.fill();
  c.lineWidth = 1.2; c.strokeStyle = col; c.stroke();
  kit.text(pill, x + 12 + pw / 2, y + 24.5, 12, '#ffffff', 'center', 700);
  // the state, right-aligned
  let sx = x + w - 12, sw = 0, longWhy = '';
  const st = own ? (e.current ? 'flying' : 'owned') : e.state;
  if (st === 'flying') {
    sw = kit.measure('FLYING IT NOW', 13, 700);
    kit.text('FLYING IT NOW', sx, y + 24.5, 13, GOOD, 'right', 700);
    kit.icon('tick', sx - sw - 10, y + 24, 13, GOOD); sw += 20;
  } else if (st === 'owned') {
    sw = kit.measure('IN THE HANGAR', 13, 700);
    kit.text('IN THE HANGAR', sx, y + 24.5, 13, '#b9c7ee', 'right', 700);
  } else if (st === 'gate') {   // a short reason sits on line 1; a long one moves to line 2 (LOCKED stays here)
    const why = (o && o.why) || e.why || '', short = kit.measure(why, 13, 700) <= 112, w1 = short ? why : 'LOCKED';
    sw = kit.measure(w1, 13, 700);
    kit.text(w1, sx, y + 24.5, 13, '#ffb02e', 'right', 700);
    kit.icon('lock', sx - sw - 10, y + 24, 13, '#ffb02e'); sw += 20;
    if (!short) longWhy = why;
  } else {
    const ps = `${e.price} gold`;
    sw = kit.measure(ps, 14, 700);
    kit.text(ps, sx, y + 24.5, 14, st === 'dear' ? BAD : GOLD, 'right', 700);
    kit.icon('coin', sx - sw - 10, y + 24, 14, st === 'dear' ? BAD : GOLD); sw += 20;
  }
  const nx = x + 12 + pw + 10, nmax = sx - sw - 14 - nx - (e.faction ? 24 : 0);
  const nm = kit.fit(e.name, nmax, 18, 700);
  kit.text(nm, nx, y + 24, 18, '#ffffff', 'left', 700);
  if (e.faction) kit.emblem(e.faction, nx + kit.measure(nm, 18, 700) + 14, y + 24, 18);
  // line 2
  const y2 = y + 55;
  if (!own) {
    const H = HULLS[e.id], bias = H ? H.bias : '';
    let right = x + w - 12;
    if (longWhy) {
      kit.text(kit.fit(longWhy, w - 24, 12, 700), right, y2 + 0.5, 12, '#ffb02e', 'right', 700);
      right -= Math.min(w - 24, kit.measure(longWhy, 12, 700)) + 10;
    }
    if (st === 'dear' && e.price) {
      const have = frame.w && frame.w.c ? frame.w.c.gold | 0 : 0, need = `need ${Math.max(0, e.price - have)} more`;
      kit.text(need, right, y2 + 0.5, 12, BAD, 'right', 600);
      right -= kit.measure(need, 12, 600) + 10;
    }
    if (right - x - 12 > 40) kit.text(kit.fit(`${bias} · empty tech`, right - x - 12, 12, 600), x + 12, y2 + 0.5, 12, '#b9c7ee', 'left', 600);
    return;
  }
  let lx = x + 12;
  for (const ln of LINES) {
    const it = e.tech ? e.tech[ln] : null;
    c.beginPath(); c.roundRect(lx, y2 - 11, 44, 22, 6); c.fillStyle = 'rgba(255,255,255,0.06)'; c.fill();
    if (it && it.id) {
      kit.techIcon(it.id, lx + 11, y2, 18);
      const T = TECH[it.id];
      chevrons(kit, lx + 32, y2 + 1, it.mk | 0, T && T.faction ? fcol(T.faction) : '#ffd34d', 5, 1.5);
    } else { c.fillStyle = '#667196'; c.fillRect(lx + 15, y2 - 1, 14, 2.5); }
    lx += 48;
  }
  const hf = hpFrac(e.hp), hs = `hull ${Math.round(hf * 100)}%`;
  kit.text(hs, lx + 6, y2 + 0.5, 12, hullColor(hf), 'left', 700);
  if (!e.current) {
    const cw = kit.measure('fly it', 13, 700);
    kit.text('fly it', x + w - 12, y2 + 0.5, 13, '#ffffff', 'right', 700);
    kit.chip(okChip(frame), x + w - 12 - cw - 6, y2, RIGHT);
  }
}
const RIGHT = { align: 'right' };

// The comparison table (70 5.3): the ship being flown (with its tech) against the highlighted hull. Rows 21u apart and
// 170u bars (not 24u and 220u) so "x2 barrels" fits its column and the bigger-class line stays inside the panel.
const ROW0 = 36, ROW_H = 21, BAR_X = 108, BAR_W = 170, V_FLY = 360, V_SEL = 440, V_DIFF = 454;
function compare(kit, d, e, H) {
  const R = COMP, x = R.x, y = R.y, c = kit.ctx, cmp = d.compare || {};
  const flying = d.flying, F = cmp[flying], E = cmp[e.id], fh = HULLS[flying];
  kit.panel(x, y, R.w, R.h, '#39415e', 0.88);
  const same = e.id === flying, col = fcol(e.faction), fname = fh ? fh.name : flying || '';
  const en = String(e.name || (HULLS[e.id] && HULLS[e.id].name) || e.id || 'this ship').toUpperCase();
  const title = same ? `YOUR ${en} as fitted` : `${en} compared with your ${fname} as fitted`;
  kit.text(kit.fit(title, R.w - 28, 14, 700), x + 14, y + 17, 14, '#ffffff', 'left', 700);
  if (!E) { kit.text('No numbers for this ship yet.', x + 14, y + 48, 14, '#8ea0cc', 'left', 600); return; }
  for (const k in BEST) {
    let b = BEST[k];
    for (const id in cmp) if (cmp[id] && cmp[id][k] > b) b = cmp[id][k];
    _best[k] = b;
  }
  const bigger = !same && fh && e.cls > fh.cls;
  for (let i = 0; i < STATS.length; i++) {
    const [label, k] = STATS[i], ry = y + ROW0 + i * ROW_H, ev = E[k] ?? 0, fv = F ? F[k] ?? 0 : ev;
    kit.text(label, x + 14, ry + 0.5, 14, '#b9c7ee', 'left', 600);
    const bx = x + BAR_X, bw = BAR_W;
    if (same) kit.bar(bx, ry - 4, bw, 8, ev / _best[k], col);
    else { kit.bar(bx, ry - 9, bw, 8, fv / _best[k], '#8ea0cc'); kit.bar(bx, ry + 1, bw, 8, ev / _best[k], col); }
    if (same) { kit.text(fmt(k, ev), x + V_SEL, ry + 0.5, 14, col, 'right', 700); continue; }
    kit.text(fmt(k, fv), x + V_FLY, ry + 0.5, 14, '#8ea0cc', 'right', 700);
    kit.text(fmt(k, ev), x + V_SEL, ry + 0.5, 14, col, 'right', 700);
    const diff = ev - fv, eps = k === 'armor' ? 0.005 : k === 'turn' ? 0.05 : 0.5;
    if (Math.abs(diff) < eps) kit.text('=', x + V_DIFF + 2, ry + 0.5, 14, '#b9c7ee', 'center', 700);
    else {
      const up = diff > 0, dc = up ? GOOD : BAD;
      kit.icon(up ? 'up' : 'down', x + V_DIFF, ry, 12, dc);
      kit.text(fmtDiff(k, diff), x + V_DIFF + 10, ry + 0.5, 14, dc, 'left', 700);
    }
  }
  // two lines at most, ending well inside the panel (70 8 rules 5 and 7)
  if (bigger) kit.wrap(`Bigger class, big jump: even with no tech it out-muscles your ${fname} with everything bolted on.`,
    x + 14, y + ROW0 + STATS.length * ROW_H - 2, R.w - 28, 14, '#ffe27a', 'left', 1.2, 700, 2);
}

// The notes column (70 5.4): perk, the tech list of an owned hull, the empty-tech warning for any hull not owned.
function notes(kit, d, row, e, H) {
  const R = NOTES, x = R.x, y = R.y, c = kit.ctx;
  kit.panel(x, y, R.w, R.h, '#39415e', 0.88);
  kit.text('PERK', x + 12, y + 17, 12, '#8ea0cc', 'left', 700);
  let yy = kit.wrap(H ? H.perkLine : '', x + 12, y + 37, R.w - 24, 15, '#ffffff', 'left', 1.22, 600, 3);
  yy += 4;
  if (row.kind === 'own') {
    kit.text('TECH', x + 12, yy, 12, '#8ea0cc', 'left', 700);
    yy += 20;
    for (const ln of LINES) {
      const it = e.tech ? e.tech[ln] : null;
      const s = it && it.id ? `${LINE_LABEL[ln]}: ${it.name || (TECH[it.id] ? TECH[it.id].name : it.id)} Mk ${ROMAN[it.mk] || it.mk}`
        : `${LINE_LABEL[ln]}: ${ln === 'gun' ? 'stock plasma' : 'empty'}`;
      kit.text(kit.fit(s, R.w - 24, 14, 600), x + 12, yy, 14, it && it.id ? '#dfe6ff' : '#8ea0cc', 'left', 600);
      yy += 19;
    }
    return;
  }
  const fl = HULLS[d.flying], fname = fl ? fl.name : 'old ship';
  const msg = `A new ship starts with EMPTY tech. Tech stays bolted to the ship it was bought for. Your ${fname} keeps all of its tech in the hangar.`;
  const by = Math.max(yy + 2, y + 96), bh = y + R.h - 10 - by;
  c.beginPath(); c.roundRect(x + 10, by, R.w - 20, bh, 8); c.fillStyle = 'rgba(255,211,77,0.08)'; c.fill();
  c.lineWidth = 1.5; c.strokeStyle = '#ffd34d'; c.stroke();
  kit.icon('warn', x + 26, by + 18, 16, '#ffd34d');
  kit.wrap(msg, x + 42, by + 17, R.w - 60, 15, '#ffe9a8', 'left', 1.2, 600, Math.max(1, Math.floor((bh - 8) / 18)));
}
