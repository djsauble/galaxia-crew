// The oath (70 6.2; 40 3.5; 90 7.2, 8.6): the three `pledge` nodes (pledge1 the offer, pledge2 the promise, pledge3
// the welcome) as one ceremony, with the all-hands hold and the livery reveal in the 3D preview. Every word spoken
// is the node's; this screen only places it. It changes nothing except through node.options[i].act().
//
// SCREEN INTERFACE (90 8.6) and the frame: exactly board.js's (see its header): draw(node, ctx, frame) and
// input(node, menuInput, frame) -> true when an act ran; ctx is the HUD's 2D context (frame.kit = the HUD's HudKit) or a
// HudKit; frame.t / dt / players / menuOf / sfx / kit are read, frame.preview is written.
//
//   pledge1   Bubble with data.speech, YOU GET (from data.perk, mk3, flagship, homePort) and IT COSTS (from
//             data.consequences) columns, the preview wiping between today's paint and the faction's (data.preview,
//             wipeTo). The option flagged `allHands` (swear) is confirmed only by the ALL-HANDS HOLD: one 44u ring per
//             seated player; a seat's ring fills over 1.5 s while THAT seat's device holds ok and drains when it lets
//             go; when every ring is full at once the option's act() runs (once). Per-device input: for each entry of
//             frame.players, (frame.menuOf || (d) => d.menu)(entry.device).okHeld > 0 means "holding" (90 5.3: the
//             oath hold reads each device separately). A seat only starts filling after its ok has been seen up on
//             this screen, so the press that opened the oath never counts. No frame.players: one ring on the merged
//             menuInput.okHeld. Back from anyone (merged input, Esc included) calls node.back (`later`).
//   pledge2   Bubble with the node's text, the answers as buttons (280, 384 + 52 i, 720, 44), `back` under them in grey.
//             Merged input: up/down move, ok picks, back calls node.back. The button under the cursor shows the ok chip
//             and the footer is centred at y 640, as on every other screen.
//   pledge3   Full confetti, the finished livery, the bubble with the node's text, one gold button (the `ok` option).
//   KINDS = ['pledge'], CONFIRMS = []   what the router sends here
//   Preview:  every draw sets frame.preview (null when data.preview has no hull: the window then shows the emblem)
//             = { rect (CSS px of the window (1020, 214, 232, 320)), opts } where opts is
//             data.preview ({ hull, tech, livery, wipeTo }) plus accent (the faction colour) and t (frame.t), i.e.
//             exactly scene.renderPreview's argument. The HUD canvas is cleared inside the rect. The objects are
//             reused from frame to frame (read them before the next draw).
//   reset()   clears the module state (hold rings, cursor).
import { COL, TIER_COLOR, SEAT_COLOR, SEAT_SHAPE, seatShape } from '../render/hudkit.js';
import { drawPortrait } from '../render/portraits.js';
import { FACTIONS, PLANETS } from '../sim/data.js';
import { kitFor, clockOf, dtOf, sfx, pick, openScreen, enterFrame, closeScreen, linesOf, fitLines, drawLines, bubble, button, footer, verbChips, okChip, PNAME, SIZES_BIG } from './board.js';

// What the router sends here (as board.js, techbay.js and shipyard.js export theirs). The oath has no confirm node.
export const KINDS = ['pledge'];
export const CONFIRMS = [];

const NO = Object.freeze({});
const TAU = Math.PI * 2;
const HOLD_SECS = 1.5, DRAIN_SECS = 1.0;
const SIZES_BUBBLE = Object.freeze([16, 15, 14]);
const INK = '#1b1830', GOLD = '#ffd34d';
const PFAC = Object.freeze(Object.fromEntries(PLANETS.map((p) => [p.id, p.faction])));
const FALLBACK = { id: 'men', name: 'Them', short: 'Them', color: '#ffd34d', dark: '#2a2f44' };
// The tech grid's column per faction (00 §8 ids, FIXED): the four Mk III items YOU GET.
const MK3_IDS = { men: ['disint', 'singularity', 'aegis', 'blink'], plush: ['bubble', 'swarm', 'nanostitch', 'springy'],
  fantasy: ['storm', 'dragonfire', 'plate', 'ram'], pirates: ['scrap', 'kegs', 'smoke', 'boosters'] };
const PERK_ICON = { destiny: 'reactor', stuffing: 'pillow', wingman: 'sword', plunder: 'coin' };
const ICON_FILL = { fill: true };
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// ------------------------------------------------------------------ state

const P = { key: '', t0: 0, sel: 0, fill: [0, 0, 0], armed: [false, false, false], full: [false, false, false], fired: false, n: 1, seats: [0, 1, 2], deny: -9 };
const HELD = [false, false, false];
const HOLD_M = { okHeld: 0 };   // the merged okHeld input() last saw, so draw() can show who holds without players
export function reset() { P.key = ''; P.fill.fill(0); P.armed.fill(false); P.full.fill(false); P.fired = false; P.sel = 0; }
// The hold state, for tests and the dev page: { n, seats, fill, armed }
export const holdState = () => P;

const stepOf = (node) => { const s = node.data && node.data.step; return s === 1 || s === 2 || s === 3 ? s : /3$/.test(node.id) ? 3 : /2$/.test(node.id) ? 2 : 1; };
const factionOf = (node) => { const d = node.data || NO; return d.faction || (node.speaker && node.speaker.faction) || PFAC[node.planet] || null; };
const swearIndex = (node) => { const O = node.options || []; for (let i = 0; i < O.length; i++) if (O[i] && O[i].allHands) return i; return -1; };

function sync(node, t) {
  const key = node.id + ':' + factionOf(node) + ':' + (node.planet || '');
  if (key === P.key) return;
  P.key = key; P.t0 = t; P.fired = false; P.deny = -9;
  P.fill.fill(0); P.armed.fill(false); P.full.fill(false);
  P.sel = 0;
}

// Who is seated and who is holding ok right now (per device; the merged input only without frame.players).
function readSeats(frame, m) {
  const pl = frame.players, menuOf = typeof frame.menuOf === 'function' ? frame.menuOf : null;
  let n = 0;
  if (pl && pl.length) for (let i = 0; i < pl.length && n < 3; i++) {
    const p = pl[i];
    if (!p) continue;
    let seat = Number.isInteger(p.seat) && p.seat >= 0 && p.seat < 3 ? p.seat : n;
    for (let j = 0; j < n; j++) if (P.seats[j] === seat) seat = -1;
    if (seat < 0) continue;
    const dm = p.device ? (menuOf ? menuOf(p.device) : p.device.menu) : null;
    P.seats[n] = seat; HELD[n] = !!(dm ? dm.okHeld > 0 : m && m.okHeld > 0); n++;
  }
  if (!n) { P.seats[0] = 0; HELD[0] = !!(m && m.okHeld > 0); n = 1; }
  P.n = n;
}

// ------------------------------------------------------------------ input

export function input(node, m, frame = NO) {
  if (!node || !m) return false;
  const t = clockOf(frame), step = stepOf(node), O = node.options || [];
  sync(node, t);
  const si = step === 1 ? swearIndex(node) : -1;
  if (si >= 0) {
    if (m.back && node.back != null) return pick(node, node.back, frame, 'back');
    const sw = O[si], dt = dtOf(frame);
    readSeats(frame, m);
    HOLD_M.okHeld = m.okHeld || 0;
    let all = !sw.disabled;
    for (let i = 0; i < P.n; i++) {
      const s = P.seats[i], held = HELD[i];
      if (!held) P.armed[s] = true;
      if (held && P.armed[s] && !sw.disabled) P.fill[s] = Math.min(1, P.fill[s] + dt / HOLD_SECS);
      else P.fill[s] = Math.max(0, P.fill[s] - dt / DRAIN_SECS);
      if (P.fill[s] >= 1) { if (!P.full[s]) { P.full[s] = true; if (P.n > 1) sfx(frame, 'pick'); } } else { P.full[s] = false; all = false; }
    }
    if (sw.disabled && m.ok) { P.deny = t; sfx(frame, 'deny'); }
    if (all && !P.fired) { P.fired = true; return pick(node, si, frame, 'accept'); }
    // the act ran but the dialog stayed (the campaign refused): once every ring has drained, the hold works again
    if (P.fired && !all) { let any = false; for (let i = 0; i < P.n; i++) if (P.fill[P.seats[i]] > 0) any = true; if (!any) P.fired = false; }
    return false;
  }
  // buttons: pledge2's answers and back, pledge3's one button (and any pledge node without an all-hands option)
  const n = O.length;
  if (!n) return false;
  if (P.sel >= n) P.sel = 0;
  if (n > 1 && (m.up || m.left)) { P.sel = (P.sel + n - 1) % n; sfx(frame, 'move'); }
  if (n > 1 && (m.down || m.right)) { P.sel = (P.sel + 1) % n; sfx(frame, 'move'); }
  if (m.ok) { if (O[P.sel] && O[P.sel].disabled) P.deny = t; return pick(node, P.sel, frame, step === 2 ? 'accept' : 'ok'); }
  if (m.back && node.back != null) return pick(node, node.back, frame, 'back');
  return false;
}

// ------------------------------------------------------------------ draw

const RECT = { x: 0, y: 0, w: 0, h: 0 };
const OPTS = { hull: null, tech: null, livery: null, wipeTo: null, highlight: null, ghost: null, accent: null, t: undefined, emblem: undefined };
const PREVIEW = { rect: RECT, opts: OPTS };
const RGBA = new Map(), PALETTE = new Map();
const rgba = (hex, a) => {
  let v = RGBA.get(hex);
  if (!v) { const n = parseInt(String(hex).slice(1), 16) || 0; v = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; RGBA.set(hex, v); }
  return `rgba(${v[0]},${v[1]},${v[2]},${a})`;
};

export function draw(node, ctx, frame = NO) {
  if (!node) return;
  if (frame !== NO) frame.preview = null;   // set again below only while there is a ship to show (90 8.6)
  const kit = kitFor(ctx, frame), c = kit.ctx, t = clockOf(frame), d = node.data || NO;
  const step = stepOf(node), f = factionOf(node), F = FACTIONS[f] || FALLBACK;
  sync(node, t);
  readSeats(frame, frame.players ? null : HOLD_M);
  const O = openScreen(kit, null);
  // backdrop: the faction's dark colour at 85%, a glow behind the emblem, a floor shade
  c.globalAlpha = 0.85; c.fillStyle = F.dark; c.fillRect(0, 0, kit.Wu, kit.Hu); c.globalAlpha = 1;
  const g = c.createRadialGradient(O.ox + 640, O.oy + 110, 10, O.ox + 640, O.oy + 110, 420);
  g.addColorStop(0, rgba(F.color, step === 3 ? 0.45 : 0.3)); g.addColorStop(1, rgba(F.color, 0));
  c.fillStyle = g; c.fillRect(0, 0, kit.Wu, kit.Hu);
  const g2 = c.createLinearGradient(0, O.oy + 480, 0, kit.Hu);
  g2.addColorStop(0, 'rgba(4,6,18,0)'); g2.addColorStop(1, 'rgba(4,6,18,0.55)');
  c.fillStyle = g2; c.fillRect(0, O.oy + 480, kit.Wu, kit.Hu);
  // confetti: slow in the faction's colours, full for the welcome
  let pal = PALETTE.get(F.color);
  if (!pal) PALETTE.set(F.color, pal = [[F.color, '#ffffff', F.color, '#ffe27a'], [F.color, '#ffe27a', '#ffffff', '#8dffa8', '#5ad1ff', '#ff7ac8']]);
  if (step === 3) confetti(kit, t, 150, pal[1], 95, 11);
  else confetti(kit, t, 46, pal[0], 26, 9);
  enterFrame(kit);

  // emblem 96u at (640, 96), title 30u at (640, 172)
  const pulse = 0.5 + 0.5 * Math.sin(t * 2.2);
  c.beginPath(); c.arc(640, 96, 58, 0, TAU); c.fillStyle = rgba('#ffffff', 0.07 + 0.05 * pulse); c.fill();
  c.lineWidth = 2; c.strokeStyle = rgba(F.color, 0.45 + 0.3 * pulse); c.stroke();
  for (let i = 0; i < 8; i++) {
    const a = t * 0.4 + (i * TAU) / 8;
    kit.icon('star', 640 + Math.cos(a) * 70, 96 + Math.sin(a) * 70, 9, step === 3 ? '#ffe27a' : rgba(F.color, 0.9), ICON_FILL);
  }
  kit.emblem(f, 640, 96, 96);
  const title = kit.fit(String(node.title || ''), 1180, 30, 700);
  const pop = step === 3 ? 1 + 0.18 * Math.exp(-(t - P.t0) * 5) * Math.cos((t - P.t0) * 16) : 1;
  const probe = kit.probe;
  if (probe) { const tw = kit.measure(title, 30, 700); probe(640 - tw / 2, 172 - 18, tw, 36); kit.probe = null; }
  c.save(); c.translate(640, 172); c.scale(pop, pop);
  kit.outlined(title, 0, 0, 30, step === 3 ? '#ffe27a' : '#ffffff', 'center', 700);
  c.restore();
  kit.probe = probe;

  // the speaker, 150u at (170, 330)
  const sp = node.speaker;
  if (sp) {
    drawPortrait(c, 170, 330, 60, sp, t, { slot: 62, key: node.id, ally: step === 3 });
    if (sp.name) kit.text(kit.fit(sp.name, 200, 15, 700), 170, 424, 15, '#ffffff', 'center', 700);
    if (FACTIONS[sp.faction]) kit.text(FACTIONS[sp.faction].name, 170, 442, 12, F.color, 'center', 700);
  }

  // the bubble and the step's own block
  const bh = step === 1 ? 110 : step === 2 ? 150 : 260;
  bubble(kit, 280, 214, 720, bh, 242, 300, { gold: step === 3 });
  const say = step === 1 ? d.speech || String(node.text || '').split('\n')[0] : node.text;
  if (say) {
    const L = fitLines(kit, say, 692, bh - 24, step === 3 ? SIZES_BIG : SIZES_BUBBLE);
    drawLines(kit, L.L, 294, 214 + 12 + L.size * 0.75, L.size, INK, L.lh, 600);
  }
  if (step === 1 && swearIndex(node) >= 0) oath(kit, node, d, f, F, t, frame);
  else answers(kit, node, step, t, frame);

  previewWindow(kit, O, d, f, F, step, t, frame);
  closeScreen(kit);
}

// ------------------------------------------------------------------ pledge1: YOU GET, IT COSTS, the hold

function oath(kit, node, d, f, F, t, frame) {
  columns(kit, d, f, F);
  const c = kit.ctx, O = node.options, si = swearIndex(node), sw = O[si];
  // the hold box (280, 546, 720, 66)
  let minF = 1, anyHeld = false;
  for (let i = 0; i < P.n; i++) { const s = P.seats[i]; minF = Math.min(minF, P.fill[s]); if (P.fill[s] > 0) anyHeld = true; }
  const x = 280, y = 546, w = 720, h = 66;
  c.save();
  c.beginPath(); c.roundRect(x, y, w, h, 12); c.fillStyle = 'rgba(10,15,36,0.88)'; c.fill();
  c.globalAlpha = sw.disabled ? 0.4 : 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(t * 4));
  c.lineWidth = 2.5; c.strokeStyle = GOLD; c.stroke();
  c.globalAlpha = 1;
  if (minF > 0) { c.beginPath(); c.roundRect(x + 10, y + h - 8, (w - 20) * minF, 4, 2); c.fillStyle = GOLD; c.fill(); }
  c.restore();
  const shake = t - P.deny < 0.4 ? Math.sin((t - P.deny) * 70) * 4 : 0;
  let lx = x + 18 + shake;
  kit.text('ALL HANDS:', lx, 566, 16, '#ffe27a', 'left', 700); lx += kit.measure('ALL HANDS:', 16, 700) + 7;
  kit.text('hold', lx, 566, 16, '#ffffff', 'left', 700); lx += kit.measure('hold', 16, 700) + 7;
  lx += verbChips(kit, 'ok', lx, 566, frame) + 7;
  kit.text('to take the oath', lx, 566, 16, '#ffffff', 'left', 700);
  kit.icon('star', x + 26, 592, 14, sw.disabled ? COL.disabled : '#ffe27a', ICON_FILL);
  const words = sw.disabled && sw.why ? sw.why : `"${sw.label}"`;
  kit.text(kit.fit(words, w - 240, 15, 600), x + 40, 592.5, 15, sw.disabled ? '#ff9a7a' : '#ffe27a', 'left', 600);
  // one 44u ring per seat, right-aligned in the box
  for (let i = 0; i < P.n; i++) {
    const s = P.seats[i], cx = x + w - 40 - (P.n - 1 - i) * 58;
    ring(kit, cx, 579, P.fill[s], s, t, sw.disabled);
  }
  // under the box: who we are waiting for, and the way out
  let waiting = 0;
  for (let i = 0; i < P.n; i++) if (!HELD[i]) waiting++;
  if (P.n > 1 && anyHeld && minF < 1 && waiting) {
    let wx = x + 4;
    kit.text('Waiting for', wx, 634, 14, COL.label, 'left', 600); wx += kit.measure('Waiting for', 14, 600) + 8;
    for (let i = 0; i < P.n; i++) if (!HELD[i]) wx += kit.seatTag(P.seats[i], wx, 634) + 6;
  }
  const back = node.back != null ? O[node.back] : null;
  if (back) footer(kit, x + w, 634, [['back', String(back.label || 'back')]], frame, 'right');
}

function ring(kit, cx, cy, frac, seat, t, off) {
  const c = kit.ctx, col = SEAT_COLOR[seat] || '#ffffff', r = 19;
  c.save();
  if (off) c.globalAlpha *= 0.4;
  if (frac >= 1) { c.beginPath(); c.arc(cx, cy, r + 5 + Math.sin(t * 10) * 1.5, 0, TAU); c.fillStyle = rgba(col, 0.25); c.fill(); }
  c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.fillStyle = 'rgba(4,6,18,0.7)'; c.fill();
  c.lineWidth = 5; c.strokeStyle = 'rgba(255,255,255,0.16)'; c.stroke();
  if (frac > 0) { c.beginPath(); c.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, frac)); c.lineCap = 'round'; c.strokeStyle = col; c.stroke(); }
  c.restore();
  const lab = 'P' + (seat + 1), tw = kit.measure(lab, 13, 700);
  kit.text(lab, cx - 4.5, cy + 0.5, 13, frac >= 1 ? '#ffffff' : col, 'center', 700);
  seatShape(c, SEAT_SHAPE[seat], cx - 4.5 + tw / 2 + 6, cy + 0.5, 3.4, frac >= 1 ? '#ffffff' : col);
  if (kit.probe) kit.probe(cx - 22, cy - 22, 44, 44);
}

// The two columns (70 6.2 says (280, 344, 350, 190) and (650, 344, 350, 190)). YOU GET holds seven lines of the spec's
// own words, which do not fit 350 x 190 at 12u or more, so it is (280, 338, 400, 200) and IT COSTS (690, 338, 310, 200).
// Both auto-size (15u down to 12u) so nothing ever leaves its box.
const GET = [], COST = [];
const SIZES = [15, 14, 13, 12];
function columns(kit, d, f, F) {
  const perk = d.perk || null, short = F.short;
  GET.length = 0; COST.length = 0;
  if (perk) {
    let txt = String(perk.text || '');
    const pre = String(perk.name || '').toUpperCase() + ':';
    if (txt.toUpperCase().startsWith(pre)) txt = txt.slice(pre.length).trim();
    GET.push({ icon: PERK_ICON[perk.id] || 'star', text: perk.name || '', sub: txt, bold: true });
  }
  GET.push({ icon: 'star', text: `Mk III ${short} tech`, techs: MK3_IDS[f] || null });
  if (d.flagship && d.flagship.name) GET.push({ icon: 'ship', text: `The flagship: ${d.flagship.name}` });
  GET.push({ icon: 'emblem', text: 'Your ship in their colours' });
  if (d.homePort) GET.push({ icon: 'house', text: `Home port: ${PNAME[d.homePort] || d.homePort}, with free repairs` });
  GET.push({ icon: 'diamond', text: 'Their story missions, all the way to the final battle' });
  const C = Array.isArray(d.consequences) ? d.consequences : [];
  for (let i = 0; i < C.length; i++) { const x = C[i], G = FACTIONS[x.faction]; COST.push({ tiers: x, text: `${G ? G.name : x.faction}: ` }); }
  COST.push({ text: 'Everyone else: trust is harder to earn' });
  COST.push({ text: 'This oath is forever' });
  column(kit, 280, 338, 400, 200, 'YOU GET', '#8dffa8', 'tick', GET, f);
  column(kit, 690, 338, 310, 200, 'IT COSTS', '#ff9a7a', 'cross', COST, f);
}

const GAP = 3, TECH_W = 4 * 19 + 10;
const lhOf = (s) => s * 1.18, subOf = (s) => Math.max(12, s - 2);
function tierW(kit, r, s) { return kit.measure(r.text, s, 600) + kit.measure(r.tiers.from, s, 700) + kit.measure(' becomes ', s, 600) + kit.measure(r.tiers.to, s, 700); }
// Height of the rows at size s, or Infinity when a one-line row does not fit the width.
function rowsH(kit, rows, tw, s) {
  let h = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.tiers) { if (tierW(kit, r, s) > tw) return Infinity; h += lhOf(s) + GAP; continue; }
    h += linesOf(kit, r.text, r.techs ? tw - TECH_W : tw, s, r.bold ? 700 : 600, 2).length * lhOf(s) + GAP;
    if (r.sub) { const S = subOf(s); h += linesOf(kit, r.sub, tw, S, 600, 2).length * S * 1.18 + 1; }
  }
  return h;
}
function column(kit, x, y, w, h, head, col, mark, rows, f) {
  const c = kit.ctx;
  c.beginPath(); c.roundRect(x, y, w, h, 10); c.fillStyle = 'rgba(8,11,30,0.82)'; c.fill();
  c.lineWidth = 2; c.strokeStyle = rgba(col, 0.6); c.stroke();
  if (kit.probe) kit.probe(x, y, w, h);
  kit.icon(mark, x + 18, y + 16, 15, col);
  kit.text(head, x + 32, y + 16.5, 15, col, 'left', 700);
  const tx = x + 44, tw = w - 44 - 10, top = y + 32, bottom = y + h - 6;
  let size = SIZES[SIZES.length - 1];
  for (let i = 0; i < SIZES.length; i++) if (top + rowsH(kit, rows, tw, SIZES[i]) <= bottom) { size = SIZES[i]; break; }
  const lh = lhOf(size);
  let yy = top + lh / 2;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (yy + lh / 2 > bottom + 2) break;
    kit.icon(mark, x + 13, yy, 11, col);
    if (r.icon === 'emblem') kit.emblem(f, x + 30, yy, 16); else if (r.icon) kit.icon(r.icon, x + 30, yy, 14, '#dfe6ff', ICON_FILL);
    if (r.tiers) {
      let sx = tx;
      const s = Math.min(size, fitTier(kit, r, tw, size));
      for (let k = 0; k < 4; k++) {
        const str = k === 0 ? r.text : k === 1 ? r.tiers.from : k === 2 ? ' becomes ' : r.tiers.to, wt = k & 1 ? 700 : 600;
        kit.text(str, sx, yy + 0.5, s, k & 1 ? TIER_COLOR[str] || '#ffffff' : '#dfe6ff', 'left', wt); sx += kit.measure(str, s, wt);
      }
      yy += lh + GAP;
      continue;
    }
    const wt = r.bold ? 700 : 600, L = linesOf(kit, r.text, r.techs ? tw - TECH_W : tw, size, wt, 2);
    const end = drawLines(kit, L, tx, yy, size, '#ffffff', lh, wt);
    if (r.techs) { let ix = tx + kit.measure(L[0], size, wt) + 18; for (let k = 0; k < r.techs.length; k++, ix += 19) kit.techIcon(r.techs[k], ix, yy, 17); }
    yy = end;
    if (r.sub) {
      const S = subOf(size), sl = S * 1.18, SL = linesOf(kit, r.sub, tw, S, 600, 2);
      drawLines(kit, SL, tx, yy - lh / 2 + sl / 2 + 1, S, COL.label, sl);
      yy += SL.length * sl + 1;
    }
    yy += GAP;
  }
}
// The tier rows are one line: the biggest size (<= size) at which one fits tw.
function fitTier(kit, r, tw, size) { for (let s = size; s > 12; s--) if (tierW(kit, r, s) <= tw) return s; return 12; }

// ------------------------------------------------------------------ pledge2 and pledge3: buttons

function answers(kit, node, step, t, frame) {
  const O = node.options || [], n = O.length;
  if (P.sel >= n) P.sel = 0;
  const shake = t - P.deny < 0.4 ? Math.sin((t - P.deny) * 70) * 4 : 0, chip = okChip(frame);
  if (step === 3) {
    for (let i = 0; i < n; i++) {
      const bw = 360, bx = 640 - (n * bw + (n - 1) * 16) / 2 + i * (bw + 16);
      button(kit, bx, 494, bw, 52, O[i].label, { sel: i === P.sel, t, gold: true, size: 20, disabled: O[i].disabled, shake: i === P.sel ? shake : 0, chip });
    }
    if (O[P.sel]) footer(kit, 640, 640, [['ok', String(O[P.sel].label)]], frame, 'center');
    return;
  }
  let y = step === 2 ? 384 : 340;
  for (let i = 0; i < n; i++) {
    const o = O[i], isBack = i === node.back;
    if (isBack) button(kit, 280, y, 720, 36, o.label, { sel: i === P.sel, t, ghost: true, size: 15, chip });
    else button(kit, 280, y, 720, 44, o.label, { sel: i === P.sel, t, size: 16, align: 'left', disabled: o.disabled, shake: i === P.sel ? shake : 0, chip });
    y += isBack ? 44 : 52;
  }
  const back = node.back != null ? O[node.back] : null;
  const items = back ? [['move', 'choose'], ['ok', 'pick'], ['back', String(back.label || 'back')]] : [['move', 'choose'], ['ok', 'pick']];
  footer(kit, 640, 640, items, frame, 'center');
}

// ------------------------------------------------------------------ the preview window (1020, 214, 232, 320)

function previewWindow(kit, O, d, f, F, step, t, frame) {
  const c = kit.ctx, x = 1020, y = 214, w = 232, h = 320;
  c.clearRect(x, y, w, h);
  const pv = d.preview;
  if (pv && pv.hull) {
    RECT.x = Math.round((O.ox + x) * kit.k); RECT.y = Math.round((O.oy + y) * kit.k);
    RECT.w = Math.round(w * kit.k); RECT.h = Math.round(h * kit.k);
    OPTS.hull = pv.hull; OPTS.tech = pv.tech || null; OPTS.livery = pv.livery || 'adv'; OPTS.wipeTo = pv.wipeTo || null;
    OPTS.highlight = pv.highlight || null; OPTS.ghost = pv.ghost || null; OPTS.accent = pv.accent || F.color;
    OPTS.t = Number.isFinite(frame.t) ? frame.t : undefined; OPTS.emblem = pv.emblem;
    if (frame !== NO) frame.preview = PREVIEW;
  } else {
    c.fillStyle = 'rgba(10,14,36,0.9)'; c.fillRect(x, y, w, h);
    kit.emblem(f, x + w / 2, y + h / 2, 110);
  }
  c.lineWidth = 2; c.strokeStyle = rgba(F.color, 0.85); c.strokeRect(x - 1, y - 1, w + 2, h + 2);
  kit.outlined('YOUR SHIP', x + 10, y + 16, 12, '#ffffff', 'left', 700);
  if (pv && pv.wipeTo && step !== 3) {
    kit.icon('arrow', x + 8, y + h + 16, 9, '#cfe3ff', ICON_FILL);
    kit.text('TODAY', x + 16, y + h + 16.5, 12, '#cfe3ff', 'left', 700);
    kit.text(`${F.short.toUpperCase()} COLOURS`, x + w - 16, y + h + 16.5, 12, F.color, 'right', 700);
    kit.icon('arrow', x + w - 6, y + h + 16, 9, F.color, ICON_FILL);
  } else kit.text(step === 3 ? 'NEW COLOURS!' : `${F.short.toUpperCase()} COLOURS`, x + w / 2, y + h + 16.5, 12, step === 3 ? '#ffe27a' : F.color, 'center', 700);
}
// ------------------------------------------------------------------ confetti (window units, no allocation)

function confetti(kit, t, n, cols, speed, size) {
  const c = kit.ctx, W = kit.Wu, H = kit.Hu + 60, s = kit.dpr * kit.k;
  for (let i = 0; i < n; i++) {
    const h1 = hash(i * 1.7), h2 = hash(i * 3.1 + 1.1), h3 = hash(i * 5.3 + 2.7);
    const sp = speed * (0.6 + 0.8 * h2);
    const y = ((t * sp + h3 * H) % H) - 30;
    const x = h1 * W + Math.sin(t * (0.7 + h2) + i) * 26;
    const rot = t * (1 + 2.5 * h3) + i, flip = Math.cos(t * (2 + 3 * h1) + i);
    const cr = Math.cos(rot), sr = Math.sin(rot), sz = size * (0.7 + 0.6 * h3);
    c.setTransform(s * cr * flip, s * sr * flip, -s * sr, s * cr, s * x, s * y);
    c.fillStyle = cols[i % cols.length];
    c.globalAlpha = 0.85;
    c.fillRect(-sz / 2, -sz * 0.3, sz, sz * 0.6);
  }
  c.globalAlpha = 1;
  kit.units();
}
