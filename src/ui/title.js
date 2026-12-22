// The title screen with the station picker and the game selector (70 6.5, 7.2; brief 5.1). The picker is the swap
// screen's (70 2.3, 2.4) made compact, and the bottom of the screen already looks like the dock the crew is about
// to fly with. Drawn with hudkit.js in HUD units over the demo world that main.js renders behind it.
//
// THE SCREEN (90 8.6): a UI node with the 7.1 shape whose options are the only way anything changes; input() maps
// each device's presses to an option and only ever calls node.options[i].act(). Seats go through src/seats.js
// with the lobby flag (join and leave deal v1's line-ups until somebody takes a station by hand).
//   openTitle(env) -> node
//     env.crew, env.players   the seat model and G.players, as for openSwap (swap.js)
//     env.save                the campaign to continue (storage.readSave()) or null; settable later (loadFixture)
//     env.trophies            faction ids won with (the trophies key), for the WON WITH row
//     env.view                '3d' | 'classic' | null: the view the family chose last time (null: never chose)
//     env.solo3               true: one player may fly in 3D too (?view=3d)
//     env.onView(view)        somebody flipped the switch: main.js remembers it
//     env.start(kind, origin, node)   main.js launches: kind 'continue' | 'new', origin 'adventurers' | 'pirates'
//     env.audioHint           bool or () => bool: show "Sound starts after your first key press or click"
//     env.makePlayer, env.onJoin, env.onLeave, env.audio   as for openSwap
//   input(node, menuInput, frame)   per device (menuInput: the Input object, as for swap.js); frame { dt, audio, input }
//   draw(node, ctx, frame)          frame.kit: the HUD's HudKit (else W, H, dpr); call after the demo world
//   Options (keys): take:<seat>:<station>, rotate, leave:<seat>, join:<deviceId> (swap.js's), then ready:<seat>,
//     game:<id> for each game in the selector (continue, new:adventurers, new:pirates), view:classic and view:3d, launch,
//     and while the "Start a new crew?" pop-up is up: keep (node.back) and startNew.
//   node.closed and node.result = { kind, origin, view } once launched; main.js then shows the role cards (launch style).
//
// THE VIEW SWITCH (91 4): CLASSIC or 3D, two little pictures right of the game selector, flipped with alt2 or a click. 3D
// needs two players: with fewer it is greyed and says so, and the choice waits for the second one. The seats are dealt for
// the chosen view (seats.setView), and the words on the cards and the dock shells follow it.
//
// Input (70 6.5 on top of 2.4): a newcomer's cursor starts on READY; ok on READY toggles your tick; back tapped
// un-readies, back held 1 s leaves; left/right on READY steps the game selector; Start also toggles your tick.
// When every taken seat is ready: "Launching in 3… 2… 1…" for 1.5 s (one player launches at once); anyone
// un-readying (or changing the game) cancels. Launching a NEW game over a save asks first (cursor on Keep my save).
// Esc un-readies everybody, or answers the pop-up with Keep. Choices the contract left open: games are listed in
// that order with CONTINUE the default when a save exists; the dock shells' rail teaches the swap buttons; a hint line
// under the origin blurb (one line) says how to reach the station cards from READY, in the crew's own buttons.
import { STATIONS, count, setView } from '../seats.js';
import { COL, ROLE_COLOR, ROLE_NAME, ROLE_ICON, SEAT_COLOR, FONT } from '../render/hudkit.js';
import { dockRects } from '../render/dock.js';
import { ORIGINS } from '../sim/campdata.js';
import { PICK, rich, richWidth, press, kitOf, devType, menuKey, keysOf, seatPlayers, DEV_TYPES } from './swap.js';

const P = PICK;
export { press };
const FACTIONS4 = ['men', 'plush', 'fantasy', 'pirates'];
const HOWTO = {
  helm: 'Steer with the stick; push further to thrust. The dashed line shows where gravity takes you.',
  weapons: 'Point near an enemy to lock on, then hold fire. Pick a part to knock out.',
  eng: 'Share power between guns, engines, shields and radar. Hold repair on broken stations. Point the shields FORE or AFT.',
};
const HOWTO3 = {
  helm: 'You sit in the cockpit. Turn left and right, push up to go, and follow the yellow arrow.',
  weapons: 'Every weapon has its own sight to look through. Shoot the part you want to break: no engines, no escape!',
  eng: HOWTO.eng,
};
const NEEDS2 = '3D needs two players: one in the cockpit, one at the gun sight!';
const COUNT = 1.5;
const NOFR = {};

// The game selector's entries (70 6.5).
function games(env) {
  const out = [], s = env.save;
  if (s) {
    const o = ORIGINS[s.origin] || ORIGINS.adventurers, n = s.missionsDone ?? s.questsDone ?? 0;
    out.push({ id: 'continue', kind: 'continue', origin: o.id, label: 'CONTINUE', sub: `${o.name} · ${n} mission${n === 1 ? '' : 's'} · ${s.gold ?? 0} gold`, color: '#ffffff' });
  }
  for (const id of ['adventurers', 'pirates']) {
    const o = ORIGINS[id];
    out.push({ id: 'new:' + id, kind: 'new', origin: id, label: `NEW GAME · ${o.name.toUpperCase()}`, sub: null, color: o.color });
  }
  return out;
}

export function openTitle(env) {
  env.players = env.players || [];
  env.lobby = true;
  const node = { id: 'title', kind: 'title', planet: null, title: 'GALAXIA CREW', text: '', speaker: null, options: [], back: -1, data: null,
    env, st: P.pickState(), closed: false, result: null, refresh };
  const st = node.st;
  st.games = games(env); st.saveRef = env.save || null;
  st.sel = st.games[0].id; st.countT = null; st.confirm = null; st.confirmSel = 0;
  st.view = env.view === '3d' ? '3d' : 'classic'; st.fresh3 = env.view == null; st.viewT = -9; st.viewBox = { x: 0, y: 0, w: 0, h: 0 };
  setView(env.crew, st.view === '3d', true);
  seatPlayers(env.crew, env.players);
  P.afterOp(node);
  for (let i = 0; i < 3; i++) if (st.cur[i]) st.cur[i].row = 1;
  refresh(node);
  return node;
}

const selected = (st) => st.games.find((g) => g.id === st.sel) || st.games[0];
// The view the crew would launch with now: 3D only with enough people to fill two windows.
const can3 = (env) => count(env.crew) >= 2 || !!env.solo3;
const viewOf = (node) => (node.st.view === '3d' && can3(node.env) ? '3d' : 'classic');
const allReady = (node) => {
  const { crew } = node.env, st = node.st;
  if (!count(crew)) return false;
  for (let i = 0; i < 3; i++) if (crew.on[i] && !st.ready[i]) return false;
  return true;
};

function refresh(node) {
  const st = node.st, env = node.env, O = node.options;
  if (st.saveRef !== (env.save || null)) {   // a save appeared (or went): rebuild the selector, CONTINUE first
    st.saveRef = env.save || null; st.games = games(env); st.sel = st.games[0].id;
  }
  O.length = 0;
  P.seatOptions(node, O);
  for (const p of env.players) {
    const seat = p.seat;
    O.push({ key: `ready:${seat}`, label: st.ready[seat] ? `${P.SEAT_LABEL[seat]} is not ready` : `${P.SEAT_LABEL[seat]} is ready`, kind: 'ready',
      act: () => {
        st.ready[seat] = !st.ready[seat];
        if (!st.ready[seat]) st.countT = null;
        P.sfx(node, st.ready[seat] ? 'ok' : 'back');
        refresh(node);
      } });
  }
  for (const g of st.games) {
    O.push({ key: 'game:' + g.id, label: g.label, sub: g.sub, kind: 'game', act: () => {
      if (st.sel !== g.id) { st.sel = g.id; P.sfx(node, 'move'); }
      st.countT = null;
      refresh(node);
    } });
  }
  for (const v of ['classic', '3d']) {
    const off = v === '3d' && !can3(env);
    O.push({ key: 'view:' + v, label: v === '3d' ? '3D' : 'Classic', kind: 'view', disabled: off, why: off ? NEEDS2 : null, act: () => {
      if (st.view !== v) {
        st.view = v; st.viewT = st.t;
        if (setView(env.crew, v === '3d', true)) P.afterOp(node);
        P.say(node, [v === '3d' ? '3D! The helm looks out of the cockpit, and the gunner looks through the gun sight.' : 'Classic: everybody sees the ship from above.']);
        P.sfx(node, 'swap');
        if (env.onView) env.onView(v);
      }
      st.fresh3 = false; st.countT = null;
      refresh(node);
    } });
  }
  const ready = allReady(node), g = selected(st);
  O.push({ key: 'launch', label: g.label, kind: 'launch', disabled: !ready, why: ready ? null : 'Everybody presses READY first!',
    act: () => {
      if (!allReady(node)) return;
      if (g.kind === 'new' && env.save) { st.confirm = true; st.confirmSel = 0; st.countT = null; P.sfx(node, 'transmission'); refresh(node); return; }
      launch(node, g.kind, g.origin);
    } });
  node.back = -1;
  if (st.confirm) {
    O.push({ key: 'keep', label: 'Keep my save', kind: 'confirm', act: () => {
      st.confirm = null; st.countT = null;
      for (let i = 0; i < 3; i++) st.ready[i] = false;
      P.sfx(node, 'back'); refresh(node);
    } });
    node.back = O.length - 1;
    O.push({ key: 'startNew', label: 'Start new', kind: 'confirm', tone: 'warn', act: () => { st.confirm = null; launch(node, 'new', g.origin); } });
  }
  const { crew, players } = env;
  node.data = { n: count(crew), owner: { ...crew.owner }, ready: st.ready.slice(), game: st.sel, view: viewOf(node), counting: st.countT !== null, confirm: !!st.confirm,
    seats: players.map((p) => ({ seat: p.seat, type: devType(p.device), roles: p.roles.slice() })) };
  node.text = P.plain(P.lineupSegs(node, P.typesOf(players, st.types)));
}

function launch(node, kind, origin) {
  if (node.closed) return;
  node.closed = true;
  node.result = { kind, origin, view: viewOf(node) };
  P.sfx(node, 'accept');
  if (node.env.start) node.env.start(kind, origin, node);
}

export function input(node, menuInput, frame = NOFR) {
  const st = node.st, env = node.env, dt = frame.dt ?? 1 / 60, mi = P.srcOf(menuInput, frame);
  st.t += dt;
  if (frame.audio) st.audio = frame.audio;
  P.landSlides(node);
  if (node.closed) return node;
  if (st.saveRef !== (env.save || null)) refresh(node);
  const devs = P.deviceList(mi, st.devs);
  if (P.syncIdle(node, devs)) refresh(node);
  if (st.fresh) { st.fresh = false; P.primeBacks(st, devs, mi); return node; }
  const g = mi && mi.global;

  // the "Start a new crew?" pop-up: any seated player answers (cursor starts on Keep my save)
  if (st.confirm) {
    for (const p of env.players) {
      const m = P.menuOf(mi, p.device), b = P.backOf(st, p.device, m);
      if (m.left || m.right || m.up || m.down) { st.confirmSel = 1 - st.confirmSel; P.sfx(node, 'move'); }
      if (m.ok) { press(node, st.confirmSel ? 'startNew' : 'keep'); return node; }
      if (b === 'tap') { press(node, 'keep'); return node; }
    }
    if (g && g.esc) press(node, 'keep');
    return node;
  }

  // newcomers join (their cursor starts on READY)
  st.joined.length = 0;
  for (let i = 0; i < st.idle.length; i++) {
    const d = st.idle[i];
    if (P.joinPressed(mi, d, P.menuOf(mi, d))) {
      press(node, 'join:' + d.id);
      const pl = P.playerOf(env, d);
      if (pl && st.cur[pl.seat]) st.cur[pl.seat].row = 1;
      st.countT = null;
    }
  }
  // seated players, in seat order
  const L = env.players.slice();
  for (const p of L) {
    if (node.closed || st.confirm) break;
    if (!env.crew.on[p.seat] || p.device.connected === false) continue;
    const d = p.device, m = P.menuOf(mi, d), cur = st.cur[p.seat];
    if (!cur || st.joined.indexOf(d) >= 0) continue;
    const b = P.backOf(st, d, m);
    if (b === 'hold') { press(node, 'leave:' + p.seat); st.countT = null; continue; }
    if (b === 'tap') { if (st.ready[p.seat]) press(node, 'ready:' + p.seat); continue; }
    if (m.alt) { press(node, 'rotate'); continue; }
    if (m.alt2) { flipView(node); continue; }
    P.navigate(node, cur, m, (dir) => {
      const i = st.games.findIndex((x) => x.id === st.sel), n = st.games.length;
      press(node, 'game:' + st.games[(i + dir + n) % n].id);
    });
    if (m.start) { cur.row = 1; press(node, 'ready:' + p.seat); continue; }
    if (m.ok) {
      if (cur.row === 1) press(node, 'ready:' + p.seat);
      else {
        const s = STATIONS[cur.col];
        if (env.crew.owner[s] === p.seat) st.deny = { role: s, t: st.t };
        press(node, `take:${p.seat}:${s}`);
      }
    }
  }
  if (g && g.esc) for (let i = 0; i < 3; i++) if (st.ready[i]) press(node, 'ready:' + i);   // Esc: everybody un-readies
  // the view switch is a pair of pictures, so a mouse may click it too, whoever holds the mouse
  const ms = mi && mi.mouse, vb = st.viewBox;
  if (!node.closed && ms && mi.kb1 && mi.kb1.p && mi.kb1.p.Mouse0 && ms.x >= vb.x && ms.x <= vb.x + vb.w && ms.y >= vb.y && ms.y <= vb.y + vb.h) flipView(node, ms.x < vb.x + vb.w / 2 ? 'classic' : '3d');
  // the countdown (70 6.5): 1.5 s for a crew, at once for one player
  if (!node.closed && !st.confirm && allReady(node)) {
    if (st.countT === null) { st.countT = count(env.crew) === 1 ? 0 : COUNT; refresh(node); }
    else st.countT -= dt;
    if (st.countT <= 0) press(node, 'launch');
  } else if (st.countT !== null) { st.countT = null; refresh(node); }
  return node;
}

// The other view, or the one clicked. While 3D waits for a second player the switch asks for it (and gets the reason).
function flipView(node, to = viewOf(node) === '3d' ? 'classic' : '3d') { return press(node, 'view:' + to); }

// ------------------------------------------------------------------ drawing (70 6.5)

const _r = { x: 0, y: 0, w: 0, h: 0 }, _types = [], _okc = [], _segs = [null, null];
export function draw(node, ctx, frame = NOFR) {
  const kit = kitOf(ctx, frame), c = kit.ctx, st = node.st, t = st.t, env = node.env;
  const { crew, players } = env;
  c.save();
  kit.units(); c.textBaseline = 'middle'; c.globalAlpha = 1;
  const Wu = kit.Wu, Hu = kit.Hu, g = P.geo(kit, true), cx = g.cx, oy = g.oy, ox = (Wu - 1280) / 2;
  const types = P.typesOf(players, st.types);
  // v1's gradient over the demo world
  const gr = c.createLinearGradient(0, 0, 0, Hu);
  gr.addColorStop(0, 'rgba(6,9,24,0.88)'); gr.addColorStop(0.35, 'rgba(6,9,24,0.42)'); gr.addColorStop(1, 'rgba(6,9,24,0.92)');
  c.fillStyle = gr; c.fillRect(0, 0, Wu, Hu);

  logo(kit, cx, 56 + oy, t);
  kit.outlined('One ship. Three stations. A galaxia full of fluff and fury.', cx, 96 + oy, 15, COL.info, 'center', 600);
  const tro = env.trophies || [];
  if (tro.length) {
    const lw = kit.measure('WON WITH:', 12, 700), x0 = cx - (lw + 8 + 4 * 24) / 2;
    kit.text('WON WITH:', x0, 120.5 + oy, 12, COL.objective, 'left', 700);
    for (let i = 0; i < 4; i++) {
      const f = FACTIONS4[i], on = tro.indexOf(f) >= 0;
      c.globalAlpha = on ? 1 : 0.3;
      kit.emblem(f, x0 + lw + 8 + 12 + i * 24, 120 + oy, 18);
    }
    c.globalAlpha = 1;
  }
  const hint = typeof env.audioHint === 'function' ? env.audioHint() : env.audioHint;
  if (hint) kit.text('Sound starts after your first key press or click', Wu - 14, 16, 12, COL.dim, 'right', 600);

  // station cards, cursors, tokens and the short prompt right of each token
  for (let k = 0; k < 3; k++) {
    const role = STATIONS[k];
    P.cardRect(g, role, _r);
    const shake = st.deny.role === role && t - st.deny.t < 0.3 ? Math.sin((t - st.deny.t) * 70) * 4 * (1 - (t - st.deny.t) / 0.3) : 0;
    P.stationCard(kit, role, _r, true, t, shake, viewOf(node) === '3d');
    P.cardRect(g, role, _r);
    P.cursorFrames(kit, node, _r, 0, k, t, 'top');
    const own = crew.owner[role];
    for (let i = 0; i < 3; i++) {
      const cur = st.cur[i];
      if (!cur || cur.row !== 0 || cur.col !== k) continue;
      const pl = players.find((q) => q.seat === i), key = menuKey(devType(pl && pl.device), 'ok');
      rich(kit, own === i ? ['yours!'] : [{ chip: key }, own < 0 ? ' sit here' : ' take it'], _r.x + 16 + 150 + 12, _r.y + 126, 14, SEAT_COLOR[i], 'left', 700);
      break;
    }
  }
  P.tokens(kit, node, g, true);

  // READY button
  readyButton(kit, node, g, types, t);
  // bench
  for (let i = 0; i < 3; i++) P.benchSlot(kit, node, i, P.benchRect(g, i, _r), t, null);
  // result line
  const fresh = st.msg && t - st.msgT < P.MSG_HOLD;
  rich(kit, fresh ? st.msg : P.lineupSegs(node, types), cx, 448 + oy, 16, COL.objective, 'center', 700);
  // game selector, or the countdown over it
  selector(kit, node, ox + 330, 462 + oy, 620, 52, t);
  viewSwitch(kit, node, ox + 966, 462 + oy, 304, 52, types, t);
  const gsel = selected(st);
  const blurb = gsel.kind === 'continue' ? 'Welcome back, crew!' : ORIGINS[gsel.origin].blurb;
  kit.wrap(blurb, cx, 532 + oy, 1100, 14, gsel.kind === 'continue' ? COL.good : COL.label, 'center', 1.2, 600, 1);
  // what the picker can do, in the crew's own buttons (the swap screen's footer, 70 2.3, made compact)
  const n = count(crew);
  if (n && !st.confirm) rich(kit, hintSegs(n, types), cx, 554 + oy, 13, COL.label, 'center', 600);
  // dock shells: the dock the crew is about to fly with
  dockShells(kit, node, t);
  if (st.confirm) confirmBox(kit, node, cx, Hu / 2, t);
  c.restore();
}

// The hint line under the selector: with a crew, how to reach the station cards (the cursor starts on READY); solo,
// how to fly. One chip per distinct key across the crew's device types.
const _hint = [], _hk = [[], [], [], []];
function hintSegs(n, types) {
  const H = _hint, ch = (i, verb) => ({ chips: keysOf(types, verb, _hk[i]) });
  H.length = 0;
  if (n === 1) H.push(ch(0, 'ok'), ' on READY to fly  ·  hold ', ch(1, 'back'), ' leave');
  else H.push(ch(0, 'stick'), ' up: pick a station  ·  ', ch(1, 'ok'), ' sit there  ·  ', ch(2, 'alt'), ' everybody rotate  ·  hold ', ch(3, 'back'), ' leave');
  return H;
}

function logo(kit, cx, y, t) {
  const c = kit.ctx;
  c.save();
  c.translate(cx, y); c.rotate(Math.sin(t * 0.8) * 0.012);
  c.font = `800 52px ${FONT}`; c.textAlign = 'center'; c.lineJoin = 'round';
  c.lineWidth = 9; c.strokeStyle = '#1b1147'; c.strokeText('GALAXIA CREW', 0, 0);
  const tg = c.createLinearGradient(0, -26, 0, 26);
  tg.addColorStop(0, '#fff7c2'); tg.addColorStop(0.5, '#ffd34d'); tg.addColorStop(1, '#ff8f4a');
  c.fillStyle = tg; c.fillText('GALAXIA CREW', 0, 0);
  c.restore();
}

function readyButton(kit, node, g, types, t) {
  const c = kit.ctx, st = node.st, { crew } = node.env, n = count(crew);
  const x = g.btnX, y = g.btnY, w = g.btnW, h = g.btnH, cy = y + h / 2;
  const all = n > 0 && st.ready.every((r, i) => r || !crew.on[i]);
  const onBtn = st.cur.some((q) => q && q.row === 1);
  c.beginPath(); c.roundRect(x, y, w, h, 10);
  c.fillStyle = all ? 'rgba(141,255,168,0.22)' : onBtn ? 'rgba(255,211,77,0.24)' : 'rgba(255,211,77,0.10)'; c.fill();
  c.lineWidth = 2; c.strokeStyle = all ? COL.good : onBtn ? '#ffd34d' : 'rgba(255,211,77,0.55)'; c.stroke();
  if (!n) {
    rich(kit, ['Press ', { chips: ['A', 'Space', 'R-Shift'] }, ' to join!'], x + w / 2, cy, 16, COL.label, 'center', 700);
  } else {
    // "[A] READY?" (the ok chips of whoever still has to press), then one seat tag per taken seat: ticked when ready
    const want = _types; want.length = 0;
    for (const ty of DEV_TYPES) for (const p of node.env.players) if (!st.ready[p.seat] && devType(p.device) === ty) { want.push(ty); break; }
    let okc = keysOf(want.length ? want : types, 'ok', _okc);
    let tagsW = -8;
    for (let i = 0; i < 3; i++) if (crew.on[i]) tagsW += kit.seatTagWidth(i) + 8;
    const segs = _segs;
    segs[0] = { chips: okc }; segs[1] = ' READY?';
    let lw = richWidth(kit, segs, 16, 700);
    if (lw + 12 + tagsW > w - 16) { okc = okc.slice(0, 1); segs[0] = { chips: okc }; lw = richWidth(kit, segs, 16, 700); }
    let xx = x + w / 2 - (lw + 12 + tagsW) / 2;
    rich(kit, segs, xx, cy, 16, '#ffffff', 'left', 700);
    xx += lw + 12;
    for (let i = 0; i < 3; i++) {
      if (!crew.on[i]) continue;
      const on = st.ready[i];
      c.globalAlpha = on ? 1 : 0.6;
      const tw = kit.seatTag(i, xx, cy);
      c.globalAlpha = 1;
      if (on) {   // a tick badge on the tag's corner
        c.beginPath(); c.arc(xx + tw - 2, cy - 9, 7.5, 0, Math.PI * 2); c.fillStyle = COL.good; c.fill();
        c.lineWidth = 1.5; c.strokeStyle = COL.ink; c.stroke();
        kit.icon('tick', xx + tw - 2, cy - 9, 10, COL.ink, { lw: 2.8 });
      }
      xx += tw + 8;
    }
  }
  _r.x = x; _r.y = y; _r.w = w; _r.h = h;
  P.cursorFrames(kit, node, _r, 1, 0, t, 'left');
}

function selector(kit, node, x, y, w, h, t) {
  const c = kit.ctx, st = node.st, gsel = selected(st), cx = x + w / 2, cy = y + h / 2;
  c.beginPath(); c.roundRect(x, y, w, h, 12);
  c.fillStyle = 'rgba(10,15,36,0.88)'; c.fill();
  if (st.countT !== null) {
    c.lineWidth = 2.5; c.strokeStyle = COL.good; c.stroke();
    const el = COUNT - Math.max(0, st.countT), parts = ['Launching in 3…', ' 2…', ' 1…'];
    let s = parts[0];
    if (el >= 0.5) s += parts[1];
    if (el >= 1.0) s += parts[2];
    const full = parts.join(''), fw = kit.measure(full, 22, 700);
    kit.text(s, cx - fw / 2, cy + 0.5, 22, COL.good, 'left', 700);
    c.fillStyle = 'rgba(141,255,168,0.5)'; c.fillRect(x + 12, y + h - 6, (w - 24) * Math.min(1, el / COUNT), 2.5);
    return;
  }
  const onBtn = st.cur.some((q) => q && q.row === 1);
  c.lineWidth = 2; c.strokeStyle = onBtn ? 'rgba(255,211,77,0.8)' : 'rgba(142,160,204,0.45)'; c.stroke();
  // arrows on both sides, nudging while someone can steer them
  const nudge = onBtn ? Math.sin(t * 5) * 2 : 0;
  for (const s of [-1, 1]) {
    const ax = s < 0 ? x + 22 - nudge : x + w - 22 + nudge;
    c.beginPath(); c.moveTo(ax + s * 7, cy); c.lineTo(ax - s * 6, cy - 9); c.lineTo(ax - s * 6, cy + 9); c.closePath();
    c.fillStyle = onBtn ? '#ffd34d' : 'rgba(142,160,204,0.6)'; c.fill();
  }
  if (gsel.sub) {
    kit.text(gsel.label, cx, cy - 9.5, 18, gsel.color, 'center', 700);
    kit.text(gsel.sub, cx, cy + 12.5, 13, COL.label, 'center', 600);
  } else kit.text(gsel.label, cx, cy + 0.5, 18, gsel.color, 'center', 700);
  // which of how many
  const n = st.games.length, i0 = st.games.indexOf(gsel);
  for (let i = 0; i < n; i++) {
    c.beginPath(); c.arc(x + w - 60 + (i - (n - 1) / 2) * 10, y + h - 8, i === i0 ? 3 : 2, 0, Math.PI * 2);
    c.fillStyle = i === i0 ? '#ffd34d' : 'rgba(142,160,204,0.5)'; c.fill();
  }
}

// CLASSIC | 3D (91 4): two little windows with a picture of what each view looks like, and the button that flips them
// between them. The one in use is lit; 3D is greyed while there is only one player to fill its two windows.
const _vk = [];
function viewSwitch(kit, node, x, y, w, h, types, t) {
  const c = kit.ctx, st = node.st, env = node.env, on3 = viewOf(node) === '3d', ok3 = can3(env), n = count(env.crew);
  const vb = st.viewBox, k = kit.k;
  vb.x = x * k; vb.y = y * k; vb.w = w * k; vb.h = h * k;
  c.beginPath(); c.roundRect(x, y, w, h, 12); c.fillStyle = 'rgba(10,15,36,0.88)'; c.fill();
  c.lineWidth = 2; c.strokeStyle = n ? 'rgba(255,211,77,0.55)' : 'rgba(142,160,204,0.45)'; c.stroke();
  const keys = keysOf(types, 'alt2', _vk);
  let cw = -3;
  for (const s of keys) cw += kit.chipWidth(s) + 3;
  const pw = (w - 12 - cw - 12) / 2, ph = h - 10, pop = Math.max(0, 1 - (t - st.viewT) / 0.35);
  picture(kit, x + 5, y + 5, pw, ph, !on3, true, false, on3 ? 0 : pop, t);
  picture(kit, x + w - 5 - pw, y + 5, pw, ph, on3, ok3, true, on3 ? pop : 0, t);
  let cx = x + w / 2 - cw / 2;
  c.globalAlpha = n ? 1 : 0.5;
  for (const s of keys) cx += kit.chip(s, cx, y + h / 2) + 3;
  c.globalAlpha = 1;
  if (ok3 && st.fresh3 && n) { // nobody has tried it yet
    const s = 1 + 0.06 * Math.sin(t * 5);
    c.save(); c.translate(x + w - 22, y - 1); c.rotate(0.14); c.scale(s, s);
    c.beginPath(); c.roundRect(-22, -9, 44, 18, 9); c.fillStyle = '#ff5fa2'; c.fill(); c.lineWidth = 2; c.strokeStyle = '#ffffff'; c.stroke();
    kit.text('NEW!', 0, 0.5, 12, '#ffffff', 'center', 700);
    c.restore();
  }
}

// One window of the switch. Classic: a ship from above beside its planet. 3D: over the nose of the ship, an enemy in the
// crosshair, stars rushing past.
function picture(kit, x, y, w, h, on, can, three, pop, t) {
  const c = kit.ctx, cx = x + w / 2, cy = y + h / 2, grow = 1.5 * pop;
  c.save();
  c.beginPath(); c.roundRect(x - grow, y - grow, w + 2 * grow, h + 2 * grow, 9); c.clip();
  c.fillStyle = three ? '#0b1a44' : '#101a3e'; c.fillRect(x - 2, y - 2, w + 4, h + 4);
  c.globalAlpha = can ? (on ? 1 : 0.62) : 0.3;
  c.lineCap = 'round';
  if (three) {
    const vx = x + w * 0.66, vy = cy - 4; // where everything rushes out of
    for (let i = 0; i < 14; i++) {
      const a = i * 2.4 + 0.4, f = (i * 0.37 + (on ? t * 0.35 : 0)) % 1, r0 = 8 + f * w * 0.75, r1 = r0 + 3 + f * 9;
      c.beginPath(); c.moveTo(vx + Math.cos(a) * r0, vy + Math.sin(a) * r0 * 0.8); c.lineTo(vx + Math.cos(a) * r1, vy + Math.sin(a) * r1 * 0.8);
      c.lineWidth = 0.8 + f; c.strokeStyle = `rgba(190,215,255,${0.25 + 0.6 * f})`; c.stroke();
    }
    c.beginPath(); c.arc(x + w - 9, y + 5, 11, 0, Math.PI * 2); c.fillStyle = '#ff9fcf'; c.fill(); // a planet up close
    c.beginPath(); c.arc(x + w - 5, y + 9, 11, 0, Math.PI * 2); c.fillStyle = 'rgba(120,40,110,0.35)'; c.fill();
    // an enemy, seen from behind, in the crosshair
    c.beginPath(); c.moveTo(vx - 11, vy + 2); c.lineTo(vx - 3, vy - 3.5); c.lineTo(vx + 3, vy - 3.5); c.lineTo(vx + 11, vy + 2); c.lineTo(vx + 3, vy + 3.5); c.lineTo(vx - 3, vy + 3.5); c.closePath();
    c.fillStyle = '#ff6a5a'; c.fill();
    c.beginPath(); c.arc(vx - 3.2, vy + 1, 1.5, 0, Math.PI * 2); c.arc(vx + 3.2, vy + 1, 1.5, 0, Math.PI * 2); c.fillStyle = '#ffe9a0'; c.fill();
    c.lineWidth = 1.6; c.strokeStyle = '#8dffa8';
    c.beginPath(); c.arc(vx, vy, 13, 0, Math.PI * 2); c.stroke();
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; c.beginPath(); c.moveTo(vx + Math.cos(a) * 10, vy + Math.sin(a) * 10); c.lineTo(vx + Math.cos(a) * 17, vy + Math.sin(a) * 17); c.stroke(); }
    // the ship's own nose, and the canopy bars
    c.beginPath(); c.moveTo(x + w * 0.3, y + h + 2); c.quadraticCurveTo(vx, y + h - 13, x + w * 1.02, y + h + 2); c.closePath(); c.fillStyle = '#ffd34d'; c.fill();
    c.lineWidth = 3; c.strokeStyle = '#33437e'; c.beginPath(); c.moveTo(x + w * 0.36 + 3, y - 2); c.lineTo(x + w * 0.27 + 3, y + h + 2); c.stroke();
    letters3(kit, x + Math.max(w * 0.165, 21), can ? cy : cy - 5, can ? 25 : 19);
  } else {
    const px = x + 23, py = cy;
    for (let i = 0; i < 9; i++) { c.fillStyle = 'rgba(190,210,255,0.6)'; c.fillRect(x + ((i * 47 + 9) % (w - 6)), y + ((i * 23 + 7) % (h - 6)), 1.3, 1.3); }
    c.beginPath(); c.arc(px, py, 14.5, 0, Math.PI * 2); c.setLineDash([2.5, 3.5]); c.lineWidth = 1.2; c.strokeStyle = 'rgba(178,141,255,0.8)'; c.stroke(); c.setLineDash([]);
    c.beginPath(); c.arc(px, py, 7, 0, Math.PI * 2); c.fillStyle = '#7fe0c0'; c.fill();
    c.beginPath(); c.arc(px + 2, py + 2, 6.2, 0, Math.PI * 2); c.fillStyle = 'rgba(20,60,90,0.3)'; c.fill();
    const a = on ? t * 0.7 : 0.5, sx = px + Math.cos(a) * 14.5, sy = py + Math.sin(a) * 14.5;
    c.save(); c.translate(sx, sy); c.rotate(a + Math.PI / 2);
    c.beginPath(); c.moveTo(7, 0); c.lineTo(-5, -5); c.lineTo(-3, 0); c.lineTo(-5, 5); c.closePath(); c.fillStyle = '#ffd34d'; c.fill(); c.lineWidth = 1; c.strokeStyle = '#1b1147'; c.stroke();
    c.restore();
    kit.text('CLASSIC', x + (w + 40) / 2, cy + 0.5, w > 118 ? 14 : 12, on ? '#ffffff' : COL.label, 'center', 700);
  }
  c.globalAlpha = 1;
  if (!can) { // why it is grey
    c.fillStyle = 'rgba(8,12,32,0.72)'; c.fillRect(x, y + h - 16, w, 16);
    kit.text('needs 2 players', cx, y + h - 7.5, 12, COL.label, 'center', 700);
  }
  c.restore();
  c.beginPath(); c.roundRect(x - grow, y - grow, w + 2 * grow, h + 2 * grow, 9);
  c.lineWidth = on ? 2.5 : 1.2; c.strokeStyle = on ? '#ffd34d' : 'rgba(142,160,204,0.5)'; c.stroke();
}
// "3D" with real sides, in the logo's colours.
function letters3(kit, x, y, size) {
  const c = kit.ctx;
  c.save();
  c.font = `800 ${size}px ${FONT}`; c.textAlign = 'center'; c.lineJoin = 'round';
  for (let i = 4; i > 0; i--) { c.fillStyle = i > 3 ? '#1b1147' : '#a8432a'; c.fillText('3D', x + i * 0.8, y + 1 + i * 0.8); }
  c.fillStyle = '#ffd34d'; c.fillText('3D', x, y + 1);
  c.restore();
}

// The dock's own rectangles: header (icon, name, owner tag) and the station's how-to-play text (70 6.5).
function dockShells(kit, node, t) {
  const c = kit.ctx, { crew, players } = node.env, R = dockRects(kit.Wu, kit.Hu, _rc);
  for (const role of STATIONS) {
    const p = R[role], col = ROLE_COLOR[role], own = crew.owner[role];
    kit.panel(p.x, p.y, p.w, p.h, col, 0.86);
    c.globalAlpha = 0.13; c.fillStyle = col;
    c.beginPath(); c.roundRect(p.x + 1, p.y + 1, p.w - 2, 23, [7, 7, 0, 0]); c.fill();
    c.globalAlpha = 1;
    const cy = p.y + 13;
    kit.icon(ROLE_ICON[role], p.x + 16, cy, 16, col);
    kit.text(ROLE_NAME[role], p.x + 30, cy + 0.5, 14, col, 'left', 700);
    let x = p.x + 30 + kit.measure(ROLE_NAME[role], 14, 700) + 8;
    if (own >= 0) x += kit.seatTag(own, x, cy) + 4;
    else {
      c.beginPath(); c.roundRect(x, cy - 10, 56, 20, 10); c.setLineDash([4, 3]); c.lineWidth = 1.5; c.strokeStyle = COL.dim; c.stroke(); c.setLineDash([]);
      kit.text('OPEN', x + 28, cy + 0.5, 12, COL.dim, 'center', 700); x += 60;
    }
    kit.icon('swap', x + 5, cy, 10, COL.dim);
    kit.wrap((viewOf(node) === '3d' ? HOWTO3 : HOWTO)[role], p.x + 10, p.y + 40, p.w - 20, 14, COL.label, 'left', 1.25, 600, 4);
  }
  // the rail: swapping is one button away, all game long
  const rl = R.rail, ry = rl.y + 12;
  c.fillStyle = 'rgba(6,9,24,0.92)'; c.fillRect(rl.x, rl.y, rl.w, rl.h);
  c.fillStyle = 'rgba(120,150,255,0.28)'; c.fillRect(rl.x, rl.y, rl.w, 1);
  rich(kit, [{ icon: 'swap', color: COL.eng, size: 16 }, { color: COL.eng }, 'SWAP STATIONS', { color: COL.label }, ' any time in flight: ', { chip: 'Back', glyph: true }, { chip: 'Tab' }, { chip: '\\' }],
    R.cx, ry, 14, COL.eng, 'center', 700);
}
const _rc = {};

function confirmBox(kit, node, cx, cy, t) {
  const c = kit.ctx, st = node.st, s = node.env.save, o = ORIGINS[s && s.origin] || ORIGINS.adventurers;
  const n = s ? s.missionsDone ?? s.questsDone ?? 0 : 0;
  c.fillStyle = 'rgba(4,6,18,0.6)'; c.fillRect(0, 0, kit.Wu, kit.Hu);
  const w = 600, h = 196, x = cx - w / 2, y = cy - h / 2;
  kit.panel(x, y, w, h, '#ff9a7a', 0.97);
  kit.text('Start a new crew?', cx, y + 36, 22, '#ffffff', 'center', 700);
  kit.wrap(`Your saved crew (${o.name}, ${n} mission${n === 1 ? '' : 's'}) will be replaced.`, cx, y + 72, w - 60, 15, COL.label, 'center', 1.25, 600, 2);
  const bw = 230, by = y + h - 60;
  const btn = (i, label, bx, tone) => {
    const on = st.confirmSel === i;
    c.beginPath(); c.roundRect(bx, by, bw, 40, 10);
    c.fillStyle = on ? (tone ? 'rgba(255,154,122,0.25)' : 'rgba(255,211,77,0.25)') : 'rgba(255,255,255,0.05)'; c.fill();
    c.lineWidth = on ? 2.5 : 1.5; c.strokeStyle = on ? (tone ? '#ff9a7a' : '#ffd34d') : 'rgba(142,160,204,0.5)'; c.stroke();
    kit.text(label, bx + bw / 2, by + 20.5, 16, on ? '#ffffff' : COL.label, 'center', i === 0 ? 700 : 600);
  };
  btn(0, 'Keep my save', cx - bw - 10, false);
  btn(1, 'Start new', cx + 10, true);
}
