// SWAP STATIONS: the crew stations screen and the role cards (70 §2; brief 5.1; 90 8.6). Drawn with hudkit.js in
// HUD units (u) on the HUD canvas, standing on the real dock: the HUD draws the dock first and this screen covers
// only what is above it, so a swap visibly retags the dock panels underneath and nothing else moves (70 2.3).
//
// THE SCREEN (90 8.6). There is no sim node for swapping (90 7.2), so openSwap builds a UI node with the 7.1 shape.
// Its options are the only way anything changes; input() maps each device's presses to an option and only ever
// calls node.options[i].act(). The seat model is src/seats.js; nothing here writes crew or roles directly.
//   openSwap(env) -> node
//     env.crew      the seat model (seats.makeCrew(), 70 2.2)
//     env.players   G.players: [{ device, seat, roles }]. Joins push { device, seat } (or env.makePlayer(device, seat)),
//                   leaves splice; roles are re-derived with seats.syncPlayers after every operation
//     env.from      'flight' | 'pause' | 'planet' (the route; main.js decides where a close goes, 70 2.1)
//     env.joiner    the idle device whose swap button opened the screen: the first free bench slot pulses double
//     env.nudged    opened while the after-mission nudge is live (70 2.8): the result line greets with its question
//     env.lobby     seats.join/leave lobby flag (false here; title.js uses its own node)
//     env.onJoin(player), env.onLeave(player), env.onClose(node)   optional hooks for main.js (kb2Active, guards)
//   input(node, menuInput, frame)   per device, NEVER merged (70 2.4, 90 5.3). menuInput: the Input object, or anything
//                   with devices (Map or array of Device), menuOf(d), global { esc, p, tab } and kb2Join. If main.js
//                   hands over a merged input.menu(...) instead, frame.input (the Input) is used for the devices.
//                   frame: { dt, audio, input } (audio: GameAudio, optional). Call it before draw, once per frame.
//   draw(node, ctx, frame)          ctx: the HUD canvas context; frame.kit: the HUD's HudKit (else W, H, dpr from
//                   frame or the canvas). Leaves the context's transform as it found it.
//   press(node, key) -> bool        run the option with that key (deny line when disabled): headless tests, smoke
//   Options (keys, in order): take:<seat>:<station> for every seat and station, rotate, leave:<seat>, join:<deviceId>
//                   for each connected device that has not joined, done (node.back). Rebuilt after every act.
//   node.closed, node.changed (line-up differs from when it opened) are set by `done`; env.onClose(node) runs once.
//   What main.js does on close (70 2.6): shut the warp map, afterSwap(world, input), show role cards if changed.
//   The after-mission nudge (70 2.8) is drawn where it happens: the MISSION COMPLETE line and the shared-lane coach
//   card by hud.js, the rail pulse by dock.js, the planet-menu row by the talk renderer; this screen only adds
//   env.nudged's greeting on the result line.
//
// ROLE CARDS (70 2.7)
//   roleCards(crew, players, { launch, tech, dur }) -> cards   one card per station over its dock panel, 2.5 s
//   tickRoleCards(cards, dt) -> seconds left (main.js keeps G.roleCardsT from it; the sim waits while > 0)
//   drawRoleCards(cards, ctx, frame)   after the HUD; frame as for draw()
//
// HELPERS (shared with title.js): seatPlayers, devType, devName, menuKey(type, verb), keysOf(types, verb, out),
//   stationVerbs(type, roles, role, tech), afterSwap(world, input), rich(kit, segs, x, y, size, color, align, weight),
//   and the picker pieces exported under PICK (per-device reading, cursor navigation, cards, tokens, cursors, bench).
// Every chip and verb comes from src/bindings.js: menu chips (menuChip, 70 1.5), the join buttons (JOIN), the hold
// times (HOLD) and the role cards' verbs (roleHints: the first three hint-list items of that station, 70 1.6).
//
// Choices the contract left open: the screen's own state (cursors, slides, result line) lives on node.st; acts
// rebuild node.options in place (node.refresh), so main.js can keep one node for the life of the screen. A solo
// captain's refused takes say how to get a crewmate, and the footer offers only what works (joining, done).
import { STATIONS, join, leave, take, rotate, count, snapshot, changed, syncPlayers } from '../seats.js';
import { menuChip, JOIN, HOLD, roleHints, deviceLabel } from '../bindings.js';
import { HudKit, COL, ROLE_COLOR, ROLE_NAME, ROLE_ICON, SEAT_COLOR } from '../render/hudkit.js';
import { dockRects } from '../render/dock.js';
import * as crewSim from '../sim/crew.js';

// ------------------------------------------------------------------ words (70 2.3 to 2.7)

export const JOB = {
  helm: 'Fly the ship. Steer, brake, warp and hail planets.',
  weapons: 'Aim and fire. Pick which enemy part to hit.',
  eng: 'Move power, fix things, point the shields.',
};
const YOU = { helm: 'You fly the ship.', weapons: 'You aim and fire.', eng: 'You run power, shields and repairs.' };
// The same in 3D mode (crew.fp), where the pilot sits in the cockpit and the gunner has the other window.
const JOB3 = { ...JOB, helm: 'Fly from the cockpit. Turn, thrust, brake, warp and hail planets.', weapons: 'Look through the gun sight. Shoot the part you want to break.' };
const YOU3 = { ...YOU, helm: 'You sit in the cockpit: left window.', weapons: 'You look through the gun sight: right window.' };
const TXT = {
  yours: 'That one is already yours. Pick a different station to trade for it.',
  last: 'Somebody has to fly this thing!',
  rotate: 'Everybody shuffles along one seat!',
  full: 'The crew is full! Three is the most this ship can hold.',
  alone: 'Nobody to swap with yet. Hand someone a controller!',
  tidy: 'One station each. Nice and tidy.',
};
const SEAT_LABEL = ['P1', 'P2', 'P3'];

export const DEV_TYPES = ['pad', 'kb1', 'kb2'];
export const devType = (d) => { const t = typeof d === 'string' ? d : d && d.type; return t === 'kb1' || t === 'kb2' ? t : 'pad'; };
// "Controller 2", "Keyboard: WASD + mouse", "Keyboard: arrow keys" (bindings.deviceLabel; a pad without an index keeps its name)
export const devName = (d) => (devType(d) === 'pad' && d && !Number.isInteger(d.index) && d.name ? d.name : deviceLabel(d));
// The chip for a screen verb on one device type (70 1.5, 2.3): stick (move the cursor), ok, back, alt (rotate),
// done (pad Start, keyboards the global P), join (2.4), crew (the swap button).
export function menuKey(type, verb) {
  const t = devType(type);
  if (verb === 'join') return JOIN[t].chip;
  return menuChip(t, verb === 'stick' ? 'nav' : verb === 'done' ? 'start' : verb) || '?';
}

const TAP = HOLD.backTap, HOLD_LEAVE = HOLD.leave, SLIDE = 0.25, MSG_HOLD = 2;
const NOMENU = { up: false, down: false, left: false, right: false, ok: false, back: false, alt: false, alt2: false, prev: false, next: false, start: false, crew: false, okHeld: 0, backHeld: 0 };
const NOFR = {};
const ROLE_RGB = { helm: [90, 209, 255], weapons: [255, 122, 102], eng: [255, 211, 77] };
const SEAT_RGB = [[255, 255, 255], [184, 255, 90], [224, 140, 255]];
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - (1 - x) * (1 - x) * (1 - x));
const clamp01 = (v) => (v > 1 ? 1 : v > 0 ? v : 0);

// ------------------------------------------------------------------ players and devices

// Keep players in seat order with roles derived from the crew (70 2.2): drop players whose seat was freed.
export function seatPlayers(crew, players) {
  for (let i = players.length - 1; i >= 0; i--) if (!crew.on[players[i].seat]) players.splice(i, 1);
  players.sort((a, b) => a.seat - b.seat);
  return syncPlayers(crew, players);
}

// The per-device source: menuInput when it is the Input object, else frame.input (a merged menu has no devices).
const srcOf = (mi, fr) => (mi && mi.devices ? mi : fr && fr.input && fr.input.devices ? fr.input : mi);
// The connected devices of the menu-input source (an Input, or { devices }).
function deviceList(mi, out) {
  out.length = 0;
  const D = mi && mi.devices;
  if (!D) return out;
  for (const d of typeof D.values === 'function' ? D.values() : D) if (d && d.connected !== false) out.push(d);
  return out;
}
const menuOf = (mi, d) => (mi && typeof mi.menuOf === 'function' ? mi.menuOf(d) : d.menu) || NOMENU;
// The join buttons of 70 2.4 (bindings JOIN): pad A or Start, kb1 Space, kb2 Right Shift. Devices without raw
// press maps (headless fakes) fall back to their menu ok / start.
function joinPressed(mi, d, m) {
  const t = devType(d), J = JOIN[t].in, p = d.p;
  if (p) for (let i = 0; i < J.length; i++) if (p[J[i]]) return true;
  if (t === 'kb2') return !!(mi && mi.kb2Join);
  return !p && !!(m.ok || (t === 'pad' && m.start));
}
const playerOf = (env, d) => { for (const p of env.players) if (p.device === d) return p; return null; };
function typesOf(players, out) {
  out.length = 0;
  for (const t of DEV_TYPES) for (const p of players) if (devType(p.device) === t) { out.push(t); break; }
  if (!out.length) out.push('pad');
  return out;
}

// 2.6: what changes on the ship when the screen closes; main.js also shuts the warp map. main.js calls this once, on
// close (never draw or input). The engineering cursor is crew.js state, so its reset goes through crew.js.
export function afterSwap(world, input) {
  if (world && world.player) crewSim.resetEngCursor(world.player);
  if (input && typeof input.guard === 'function') input.guard();
}

// ------------------------------------------------------------------ verbs for the role cards (70 2.7, 1.6)

// The first three items of one station's verbs for the owner's device and combination, from the hint list
// (bindings.roleHints): [{ chips, word, ring }]. Tech items show only when fitted (tech = ship.tech).
export const stationVerbs = (type, roles, role, tech = null) => roleHints(devType(type), roles, role, { tech }, 3);

// ------------------------------------------------------------------ rich lines: text with seat tags, chips, icons

// segs: strings and { seat }, { chip }, { chips: [..] }, { hold, frac }, { icon, color, size }, { color } (colour change)
function segW(kit, s, size, weight) {
  if (typeof s === 'string') return kit.measure(s, size, weight);
  if (s.seat !== undefined) return kit.seatTagWidth(s.seat) + 6;
  if (s.chip) return kit.chipWidth(s.chip, s) + 6;
  if (s.hold) return kit.chipWidth(s.hold) + 10;
  if (s.chips) { let w = 6; for (let i = 0; i < s.chips.length; i++) w += kit.chipWidth(s.chips[i]) + (i ? 3 : 0); return w; }
  if (s.icon) return (s.size || size + 2) + 6;
  return 0;
}
export function richWidth(kit, segs, size, weight = 700) {
  let w = 0;
  for (const s of segs) w += segW(kit, s, size, weight) - (typeof s === 'string' && PUNCT.test(s) ? 3 : 0);
  return w;
}
const PUNCT = /^[:.,!?]/;
export function rich(kit, segs, x, y, size, color, align = 'left', weight = 700) {
  const tw = richWidth(kit, segs, size, weight);
  let xx = align === 'center' ? x - tw / 2 : align === 'right' ? x - tw : x, col = color;
  for (const s of segs) {
    if (typeof s === 'string') {
      const tight = PUNCT.test(s) ? 3 : 0;   // no gap between a pill and the punctuation after it
      kit.text(s, xx - tight, y + 0.5, size, col, 'left', weight); xx += kit.measure(s, size, weight) - tight; continue;
    }
    if (s.color && s.seat === undefined && !s.icon) { col = s.color; continue; }
    if (s.seat !== undefined) xx += kit.seatTag(s.seat, xx + 3, y) + 6;
    else if (s.chip) xx += kit.chip(s.chip, xx + 3, y, s) + 6;
    else if (s.hold) xx += kit.holdChip(s.hold, xx + 5, y, s.frac || 0) + 10;
    else if (s.chips) { xx += 3; for (let i = 0; i < s.chips.length; i++) { if (i) xx += 3; xx += kit.chip(s.chips[i], xx, y); } xx += 3; }
    else if (s.icon) { const z = s.size || size + 2; kit.icon(s.icon, xx + 3 + z / 2, y, z, s.color || col); xx += z + 6; }
  }
  return tw;
}

// ------------------------------------------------------------------ the shared picker (swap screen and title)

// Screen state: cursors per seat ({ col 0..2, row 0 cards | 1 button }), back-hold tracking per device, the result
// line, token slides and deny shakes. Lives on node.st.
function pickState() {
  return { t: 0, fresh: true, cur: [null, null, null], bh: new Map(), latch: new Set(), msg: null, msgT: -99,
    slide: { helm: null, weapons: null, eng: null }, last: { helm: -1, weapons: -1, eng: -1 }, deny: { role: null, t: -9 },
    idleSig: '', idle: [], devs: [], types: [], joined: [], ready: [false, false, false] };
}

function sfx(node, name, a) {
  const au = node.st.audio || node.env.audio;
  if (au && typeof au.sfx === 'function') au.sfx(name, 1, 1, 0, a);
}

export function press(node, key) {
  const O = node.options;
  for (let i = 0; i < O.length; i++) {
    const o = O[i];
    if (o.key !== key) continue;
    if (o.disabled) { say(node, [o.why || 'Not right now!']); sfx(node, 'deny'); return false; }
    o.act();
    return true;
  }
  return false;
}
function say(node, segs) { node.st.msg = segs; node.st.msgT = node.st.t; }

// The line-up line (70 2.3 result line, 2.5 one/two/three players).
function lineupSegs(node, types) {
  const { crew, players } = node.env, n = count(crew);
  if (n === 0) return ['Join with up to 3 players. Controllers recommended!'];
  if (n === 1) {
    return ['Solo captain: you run every station. Anyone can jump in: press ', { chip: 'A' }, ' on another controller.'];
  }
  if (n === 3) return [TXT.tidy];
  const out = [];
  for (const p of players) {
    if (out.length) out.push('   ·   ');
    out.push({ seat: p.seat }, ': ' + p.roles.map((r) => ROLE_NAME[r]).join(' + '));
  }
  return out;
}

// What changed between two owner snapshots, as a result line: "P1● takes WEAPONS. P2▲ gets HELM."
function diffSegs(before, crew, actor) {
  const gained = [[], [], []];
  for (const s of STATIONS) { const o = crew.owner[s]; if (o >= 0 && before[s] !== o) gained[o].push(ROLE_NAME[s]); }
  const out = [];
  const order = actor >= 0 ? [actor, 0, 1, 2] : [0, 1, 2];
  const seen = [false, false, false];
  for (const i of order) {
    if (seen[i] || !gained[i].length) continue;
    seen[i] = true;
    if (out.length) out.push(' ');
    out.push({ seat: i }, (i === actor ? ' takes ' : ' gets ') + gained[i].join(' + ') + '.');
  }
  return out;
}

// After any seat operation: re-derive roles, start token slides for stations that changed hands.
function afterOp(node) {
  const { crew, players } = node.env, st = node.st;
  seatPlayers(crew, players);
  for (const s of STATIONS) {
    const now = crew.owner[s], was = st.last[s];
    if (now !== was) {
      if (now >= 0) {
        // the new owner's token flies in from a card it just gave up, else one it still holds, else its bench slot
        let from = null;
        for (const r of STATIONS) if (st.last[r] === now && crew.owner[r] !== now) { from = r; break; }
        if (!from) for (const r of STATIONS) if (r !== s && crew.owner[r] === now) { from = r; break; }
        st.slide[s] = { from, seat: now, t0: st.t, landed: false };
      } else st.slide[s] = null;
      st.last[s] = now;
    }
  }
  // cursors: drop the ones of freed seats; a new seat starts on a card it holds (swap) or the button (title)
  for (let i = 0; i < 3; i++) {
    if (!crew.on[i]) { st.cur[i] = null; st.ready[i] = false; continue; }
    if (!st.cur[i]) {
      let col = 0;
      for (let k = 0; k < 3; k++) if (crew.owner[STATIONS[k]] === i) { col = k; break; }
      st.cur[i] = { col, row: node.kind === 'title' ? 1 : 0 };
    }
  }
}

// Options shared by both screens: take, rotate, leave, join (90 7.1 shape: key, label, disabled, why, act). Each act
// ends with node.refresh(node), the owning screen's rebuild, so the title keeps its own options.
function seatOptions(node, O) {
  const { crew, players } = node.env, lobby = !!node.env.lobby, n = count(crew);
  for (const p of players) {
    const seat = p.seat;
    for (const s of STATIONS) {
      const mine = crew.owner[s] === seat;
      // a solo captain owns all three: there is nobody to trade with, so say how to get somebody
      O.push({ key: `take:${seat}:${s}`, label: `${SEAT_LABEL[seat]} takes ${ROLE_NAME[s]}`, kind: 'take', disabled: mine, why: mine ? (n === 1 ? TXT.alone : TXT.yours) : null,
        act: () => {
          const before = snapshot(crew, {});
          const r = take(crew, seat, s);
          if (!r) { say(node, [count(crew) === 1 ? TXT.alone : TXT.yours]); sfx(node, 'deny'); node.st.deny = { role: s, t: node.st.t }; return; }
          afterOp(node); say(node, diffSegs(before, crew, seat)); sfx(node, 'swap'); node.refresh(node);
        } });
    }
  }
  O.push({ key: 'rotate', label: 'Everybody rotate', kind: 'rotate', disabled: n < 2, why: n < 2 ? TXT.alone : null,
    act: () => {
      if (!rotate(crew)) { say(node, [TXT.alone]); sfx(node, 'deny'); return; }
      afterOp(node); say(node, [TXT.rotate]); sfx(node, 'swap'); node.refresh(node);
    } });
  for (const p of players) {
    const seat = p.seat, refused = !lobby && n <= 1;
    O.push({ key: `leave:${seat}`, label: `${SEAT_LABEL[seat]} leaves the crew`, kind: 'leave', disabled: refused, why: refused ? TXT.last : null,
      act: () => {
        const pl = players.find((q) => q.seat === seat);
        const before = snapshot(crew, {});
        const r = leave(crew, seat, lobby);
        if (!r) { say(node, [TXT.last]); sfx(node, 'deny'); return; }
        if (pl) { node.st.bh.delete(pl.device); node.st.latch.delete(pl.device); }
        afterOp(node);
        const segs = [{ seat }, ' left.'];
        const d = diffSegs(before, crew, -1);
        if (d.length && count(crew) > 0) segs.push(' ', ...d.map((x) => (typeof x === 'string' ? x.replace(' gets ', ' takes ') : x)));
        say(node, segs); sfx(node, 'back');
        if (pl && node.env.onLeave) node.env.onLeave(pl);
        node.refresh(node);
      } });
  }
  for (const d of node.st.idle) {
    if (playerOf(node.env, d)) continue;
    const full = n >= 3;
    O.push({ key: `join:${d.id}`, label: `${devName(d)} joins the crew`, kind: 'join', disabled: full, why: full ? TXT.full : null,
      act: () => {
        if (playerOf(node.env, d)) return;
        const before = snapshot(crew, {});
        const seat = join(crew, lobby);
        if (seat < 0) { say(node, [TXT.full]); sfx(node, 'deny'); return; }
        const pl = node.env.makePlayer ? node.env.makePlayer(d, seat) : { device: d, seat, roles: [] };
        pl.device = d; pl.seat = seat;
        node.env.players.push(pl);
        node.st.cur[seat] = null;
        node.st.joined.push(d);
        node.st.bh.delete(d); node.st.latch.delete(d);
        afterOp(node);
        const got = STATIONS.filter((s) => crew.owner[s] === seat && before[s] !== seat).map((s) => ROLE_NAME[s]);
        say(node, count(crew) === 1 ? [{ seat }, ' joins! Solo captain: you run every station.']
          : [{ seat }, ` joins the crew${got.length ? ' on ' + got.join(' + ') : ''}!`]);
        sfx(node, 'join');
        if (node.env.onJoin) node.env.onJoin(pl);
        node.refresh(node);
      } });
  }
}

// Idle devices (connected, not seated); a change of the set rebuilds the options. Returns true when it changed.
function syncIdle(node, devs) {
  const st = node.st;
  let sig = '';
  st.idle.length = 0;
  for (const d of devs) if (!playerOf(node.env, d)) { st.idle.push(d); sig += d.id + ','; }
  if (sig === st.idleSig) return false;
  st.idleSig = sig;
  return true;
}

// Back on one device (70 2.4): a tap (released inside 0.35 s) is 'tap'; held 1.0 s is 'hold' (once per press).
function backOf(st, d, m) {
  const bh = m.backHeld || 0, prev = st.bh.get(d) || 0;
  st.bh.set(d, bh);
  if (bh >= HOLD_LEAVE) { if (st.latch.has(d)) return null; st.latch.add(d); return 'hold'; }
  if (bh > 0) return null;
  const was = st.latch.has(d);
  st.latch.delete(d);
  if (prev > 0 && prev < TAP && !was) return 'tap';
  if (m.back && prev === 0) return 'tap';   // a back key without hold tracking (kb1 Backspace)
  return null;
}
function primeBacks(st, devs, mi) {
  for (const d of devs) { const m = menuOf(mi, d); st.bh.set(d, m.backHeld || 0); if ((m.backHeld || 0) > 0) st.latch.add(d); }
}

// Cursor moves shared by both screens. Returns true if it moved. onButtonLR(dir) handles left/right on the button row.
function navigate(node, cur, m, onButtonLR) {
  let moved = false;
  if (cur.row === 0 && (m.left || m.right)) { cur.col = (cur.col + (m.right ? 1 : 2)) % 3; moved = true; }
  else if (cur.row === 1 && (m.left || m.right) && onButtonLR) onButtonLR(m.right ? 1 : -1);
  if (m.down && cur.row === 0) { cur.row = 1; moved = true; }
  if (m.up && cur.row === 1) { cur.row = 0; moved = true; }
  if (moved) sfx(node, 'move');
  return moved;
}

// Token slides land: the stationClaim note (60 8.x) as each token arrives.
function landSlides(node) {
  const st = node.st;
  for (const s of STATIONS) {
    const sl = st.slide[s];
    if (sl && !sl.landed && st.t - sl.t0 >= SLIDE) { sl.landed = true; sfx(node, 'stationClaim', { st: s }); }
  }
}

// ------------------------------------------------------------------ the swap node

export function openSwap(env) {
  env.players = env.players || [];
  const node = { id: 'swap', kind: 'swap', planet: null, title: 'SWAP STATIONS', text: '', speaker: null, options: [], back: -1, data: null,
    env, st: pickState(), closed: false, changed: false, refresh };
  node.st.open = snapshot(env.crew, {});
  snapshot(env.crew, node.st.last);
  seatPlayers(env.crew, env.players);
  afterOp(node);
  if (env.nudged) say(node, ['Want a turn at another station? Move to one and press ', { chips: okChips(env.players) }, '!']);
  refresh(node);
  return node;
}
function okChips(players) { return keysOf(typesOf(players, []), 'ok', []); }
// One chip per distinct key for a menu verb across the crew's device types (kb1 and kb2 share P for done).
export function keysOf(types, verb, out) {
  out.length = 0;
  for (const t of types) { const k = menuKey(t, verb); if (out.indexOf(k) < 0) out.push(k); }
  return out;
}

function refresh(node) {
  const O = node.options;
  O.length = 0;
  seatOptions(node, O);
  O.push({ key: 'done', label: 'BACK TO THE SHIP', kind: 'done', act: () => closeSwap(node) });
  node.back = O.length - 1;
  const { crew, players } = node.env;
  node.data = { from: node.env.from || 'flight', n: count(crew), owner: snapshot(crew, {}),
    seats: players.map((p) => ({ seat: p.seat, device: devName(p.device), type: devType(p.device), roles: p.roles.slice() })) };
  node.text = plain(lineupSegs(node, typesOf(players, node.st.types)));
}
const plain = (segs) => segs.map((s) => (typeof s === 'string' ? s : s.seat !== undefined ? SEAT_LABEL[s.seat] : s.chip ? `[${s.chip}]` : s.chips ? s.chips.map((c) => `[${c}]`).join('') : '')).join('');

function closeSwap(node) {
  if (node.closed) return;
  node.closed = true;
  node.changed = changed(node.st.open, node.env.crew);
  sfx(node, node.changed ? 'crewReady' : 'back');
  if (node.env.onClose) node.env.onClose(node);
}

export function input(node, menuInput, frame = NOFR) {
  const st = node.st, env = node.env, mi = srcOf(menuInput, frame);
  st.t += frame.dt ?? 1 / 60;
  if (frame.audio) st.audio = frame.audio;
  landSlides(node);
  if (node.closed) return node;
  const devs = deviceList(mi, st.devs);
  if (syncIdle(node, devs)) refresh(node);
  if (st.fresh) { st.fresh = false; primeBacks(st, devs, mi); return node; }   // the press that opened us is not ours
  // newcomers: their join button (70 2.4); the lowest free seat goes to whoever is first in device order.
  // A device that joined this frame does nothing else this frame (its A or Start is spent).
  st.joined.length = 0;
  for (let i = 0; i < st.idle.length; i++) {
    const d = st.idle[i];
    if (joinPressed(mi, d, menuOf(mi, d))) press(node, 'join:' + d.id);
  }
  // seated players, in seat order (two presses in one frame apply in seat order)
  const P = env.players.slice();
  for (const p of P) {
    if (node.closed) break;
    if (!env.crew.on[p.seat] || p.device.connected === false) continue;
    const d = p.device, m = menuOf(mi, d), cur = st.cur[p.seat];
    if (!cur || st.joined.indexOf(d) >= 0) continue;
    const b = backOf(st, d, m);
    if (b === 'hold') { press(node, 'leave:' + p.seat); continue; }
    if (b === 'tap' || m.start || m.crew) { press(node, 'done'); break; }
    if (m.alt) { press(node, 'rotate'); continue; }
    navigate(node, cur, m, null);
    if (m.ok) {
      if (cur.row === 1) { press(node, 'done'); break; }
      const s = STATIONS[cur.col];
      if (env.crew.owner[s] === p.seat) { st.deny = { role: s, t: st.t }; }
      press(node, `take:${p.seat}:${s}`);
    }
  }
  const g = mi && mi.global;
  if (!node.closed && g && (g.esc || g.p || g.tab)) press(node, 'done');
  // a merged menu with no devices behind it can still close the screen
  if (!node.closed && !(mi && mi.devices) && mi && (mi.back || mi.start || mi.crew)) press(node, 'done');
  return node;
}

// ------------------------------------------------------------------ drawing: shared pieces

const KITS = new WeakMap();
export function kitOf(ctx, fr = NOFR) {
  if (fr.kit) return fr.kit;
  let k = KITS.get(ctx);
  if (!k) { k = new HudKit(ctx); KITS.set(ctx, k); }
  const cv = ctx.canvas, dpr = fr.dpr || (cv && cv.clientWidth ? cv.width / cv.clientWidth : 1) || 1;
  const W = fr.W || (cv ? cv.width / dpr : 1280), H = fr.H || (cv ? cv.height / dpr : 720);
  if (k.W !== W || k.H !== H || k.dpr !== dpr) k.resize(W, H, dpr);
  return k;
}

const _rc = {};
// Card geometry: swap (70 2.3) or compact (title, 70 6.5).
function geo(kit, compact) {
  const Wu = kit.Wu, Hu = kit.Hu, rc = dockRects(Wu, Hu, _rc), oy = Math.max(0, (Hu - 720) / 2);
  const g = _geo;
  g.rc = rc; g.cx = Wu / 2; g.oy = oy; g.D = rc.D;
  g.cardY = (compact ? 140 : 158) + oy; g.cardH = compact ? 160 : 248;
  g.btnX = Wu / 2 - 190; g.btnY = (compact ? 308 : 416) + oy; g.btnW = 380; g.btnH = 40;
  g.benchY = (compact ? 356 : 464) + oy;
  return g;
}
const _geo = {};
function cardRect(g, role, out) { const P = g.rc[role]; out.x = P.x; out.y = g.cardY; out.w = P.w; out.h = g.cardH; return out; }
function tokenRect(g, role, compact, out) {
  cardRect(g, role, out);
  out.x += 16; out.y += compact ? 106 : 128; out.w = compact ? 150 : 200; out.h = compact ? 40 : 48;
  return out;
}
function benchRect(g, i, out) { out.x = g.cx - 470 + i * 320; out.y = g.benchY; out.w = 300; out.h = 76; return out; }
const _r = { x: 0, y: 0, w: 0, h: 0 }, _r2 = { x: 0, y: 0, w: 0, h: 0 };

function stationCard(kit, role, R, compact, t, shake, fp = false) {
  const c = kit.ctx, col = ROLE_COLOR[role], rgb = ROLE_RGB[role];
  const x = R.x + shake, y = R.y, w = R.w, h = R.h;
  c.save();
  c.beginPath(); c.roundRect(x, y, w, h, 12);
  c.fillStyle = 'rgba(10,15,36,0.92)'; c.fill();
  const gr = c.createLinearGradient(0, y, 0, y + h);
  gr.addColorStop(0, rgba(rgb, 0.2)); gr.addColorStop(0.55, rgba(rgb, 0.04)); gr.addColorStop(1, rgba(rgb, 0.1));
  c.fillStyle = gr; c.fill();
  c.clip();
  kit.icon(ROLE_ICON[role], x + w - (compact ? 56 : 78), y + h * (compact ? 0.5 : 0.42), compact ? 96 : 140, col, { alpha: 0.07 });
  c.restore();
  c.beginPath(); c.roundRect(x, y, w, h, 12);
  c.lineWidth = 2.5; c.strokeStyle = col; c.stroke();
  c.beginPath(); c.roundRect(x + 3, y + 3, w - 6, h - 6, 9.5);
  c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,0.07)'; c.stroke();
  const is = compact ? 40 : 48;
  c.beginPath(); c.arc(x + 16 + is / 2, y + 16 + is / 2, is * 0.62, 0, Math.PI * 2); c.fillStyle = rgba(rgb, 0.14); c.fill();
  kit.icon(ROLE_ICON[role], x + 16 + is / 2, y + 16 + is / 2, is, col, { lw: 1.7 });
  kit.text(ROLE_NAME[role], x + (compact ? 68 : 76), y + (compact ? 36 : 40) + 0.5, compact ? 20 : 24, col, 'left', 700);
  kit.wrap((fp ? JOB3 : JOB)[role], x + 16, y + (compact ? 72 : 84), w - 32, compact ? 14 : 15, COL.label, 'left', 1.2, 600, 2);
}

// The owner token: a pill in the seat colour with the seat tag and HAS IT (an empty seat: a dashed OPEN token).
function token(kit, seat, R, alpha = 1) {
  const c = kit.ctx, ga = c.globalAlpha, h = R.h;
  c.globalAlpha = ga * alpha;
  c.beginPath(); c.roundRect(R.x, R.y, R.w, h, h / 2);
  if (seat < 0) {
    c.setLineDash([5, 4]); c.lineWidth = 2; c.strokeStyle = 'rgba(142,160,204,0.6)'; c.stroke(); c.setLineDash([]);
    kit.text('OPEN', R.x + R.w / 2, R.y + h / 2 + 0.5, 14, COL.dim, 'center', 700);
    c.globalAlpha = ga;
    return;
  }
  c.fillStyle = rgba(SEAT_RGB[seat], 0.25); c.fill();
  c.lineWidth = 2.5; c.strokeStyle = SEAT_COLOR[seat]; c.stroke();
  const tw = kit.seatTag(seat, R.x + 12, R.y + h / 2);
  kit.text('HAS IT', R.x + 12 + tw + 10, R.y + h / 2 + 0.5, 14, '#ffffff', 'left', 700);
  c.globalAlpha = ga;
}

// Tokens of all three cards, with the 0.25 s slide (70 2.3) drawn on top.
function tokens(kit, node, g, compact) {
  const { crew } = node.env, st = node.st;
  for (const s of STATIONS) {
    const sl = st.slide[s], seat = crew.owner[s];
    tokenRect(g, s, compact, _r);
    if (sl && st.t - sl.t0 < SLIDE) {
      const f = ease((st.t - sl.t0) / SLIDE);
      if (sl.from) tokenRect(g, sl.from, compact, _r2);
      else { benchRect(g, seat, _r2); _r2.x += 12; _r2.y += 14; _r2.w = _r.w; _r2.h = _r.h; }
      const x = _r2.x + (_r.x - _r2.x) * f, y = _r2.y + (_r.y - _r2.y) * f - Math.sin(f * Math.PI) * 26;
      _r2.x = x; _r2.y = y; _r2.w = _r.w; _r2.h = _r.h;
      token(kit, seat, _r2, 1);
    } else {
      token(kit, seat, _r, 1);
      if (sl && st.t - sl.t0 < SLIDE + 0.35) {   // a little landing ring
        const a = 1 - (st.t - sl.t0 - SLIDE) / 0.35, c = kit.ctx;
        c.beginPath(); c.roundRect(_r.x - 6 * (1 - a), _r.y - 6 * (1 - a), _r.w + 12 * (1 - a), _r.h + 12 * (1 - a), _r.h / 2 + 6);
        c.lineWidth = 2; c.strokeStyle = SEAT_COLOR[seat] || '#fff'; c.globalAlpha = a; c.stroke(); c.globalAlpha = 1;
      }
    }
  }
}

// Cursor frames in the seat colours, nested 5u per seat index (70 2.3), and their seat-tag tabs.
function cursorFrames(kit, node, R, row, col, t, tabSide) {
  const c = kit.ctx, st = node.st;
  let any = false;
  for (let i = 0; i < 3; i++) {
    const cur = st.cur[i];
    if (!cur || cur.row !== row || (row === 0 && cur.col !== col)) continue;
    any = true;
    const ins = (row === 0 ? CUR_INSET : BTN_INSET)[i], pulse = 0.75 + 0.25 * Math.sin(t * 5 + i);
    c.beginPath(); c.roundRect(R.x + ins, R.y + ins, R.w - 2 * ins, R.h - 2 * ins, Math.max(4, (row === 0 ? 12 : 10) - ins));
    c.lineWidth = row === 0 ? 7 : 5; c.strokeStyle = rgba(SEAT_RGB[i], 0.16 * pulse); c.stroke();
    c.lineWidth = row === 0 ? 3 : 2.2; c.strokeStyle = SEAT_COLOR[i]; c.globalAlpha = 0.65 + 0.35 * pulse; c.stroke(); c.globalAlpha = 1;
  }
  if (!any) return 0;
  // tabs: hanging inside the top edge, right-aligned (cards), or left of the button (button row)
  let x = tabSide === 'left' ? R.x - 8 : R.x + R.w - 12;
  let n = 0;
  for (let i = 2; i >= 0; i--) {
    const cur = st.cur[i];
    if (!cur || cur.row !== row || (row === 0 && cur.col !== col)) continue;
    const w = kit.seatTagWidth(i);
    const y = tabSide === 'left' ? R.y + R.h / 2 : R.y + 14;
    if (tabSide !== 'left') {
      c.beginPath(); c.roundRect(x - w - 3, R.y - 1, w + 6, 27, [0, 0, 8, 8]); c.fillStyle = SEAT_COLOR[i]; c.fill();
    }
    kit.seatTag(i, x - w, y);
    x -= w + 8; n++;
  }
  return n;
}

// P1 just outside the card, P2 and P3 inside its role border, 5u apart (70 2.3), so three cursors nest.
// On the 40u button they nest outward instead, so the label stays clear.
const CUR_INSET = [-3, 4.5, 9.5], BTN_INSET = [-2.5, -5.5, -8.5];

// A small chip for the bench's join lines (15u tall, 12u label).
function miniChip(kit, label, x, y) {
  const c = kit.ctx, w = Math.max(18, kit.measure(label, 12, 700) + 10);
  c.beginPath(); c.roundRect(x, y - 7.5, w, 15, 4); c.fillStyle = COL.chipFill; c.fill();
  c.lineWidth = 1.2; c.strokeStyle = COL.chipLine; c.stroke();
  kit.text(label, x + w / 2, y + 0.5, 12, '#ffffff', 'center', 700);
  return w;
}

// One bench slot (70 2.3): a taken seat (tag, device, its stations, hold-to-leave) or a free one (PRESS TO JOIN).
function benchSlot(kit, node, i, R, t, extra) {
  const c = kit.ctx, { crew, players } = node.env, st = node.st;
  const p = players.find((q) => q.seat === i);
  if (crew.on[i] && p) {
    c.beginPath(); c.roundRect(R.x, R.y, R.w, R.h, 10);
    c.fillStyle = 'rgba(10,15,36,0.9)'; c.fill();
    c.fillStyle = rgba(SEAT_RGB[i], 0.08); c.fill();
    c.lineWidth = 2; c.strokeStyle = SEAT_COLOR[i]; c.stroke();
    const tw = kit.seatTag(i, R.x + 12, R.y + 20);
    const type = devType(p.device);
    kit.text(kit.fit(devName(p.device), R.w - 24 - tw - 10, 14, 600), R.x + 12 + tw + 10, R.y + 20.5, 14, COL.label, 'left', 600);
    let ix = R.x + R.w - 12;   // the stations this seat holds, bottom right
    for (let k = 2; k >= 0; k--) { const s = STATIONS[k]; if (crew.owner[s] !== i) continue; kit.icon(ROLE_ICON[s], ix - 10, R.y + 54, 20, ROLE_COLOR[s]); ix -= 25; }
    if (extra) extra(R);
    else {
      const bh = clamp01((st.bh.get(p.device) || 0) / HOLD_LEAVE), key = menuKey(type, 'back');
      let x = R.x + 12;
      kit.text('hold', x, R.y + 54.5, 12, COL.dim, 'left', 600); x += kit.measure('hold', 12, 600) + 6;
      x += kit.holdChip(key, x, R.y + 54, bh, { ring: bh > 0.02 ? '#ff9a7a' : '#8dffa8' }) + 6;
      kit.text('to leave', x, R.y + 54.5, 12, COL.dim, 'left', 600);
    }
    return;
  }
  // free seat
  const first = i === firstFree(crew), fast = first && node.env.joiner ? 2 : 1;
  const pulse = 0.55 + 0.45 * Math.sin(t * 4 * fast + i);
  c.beginPath(); c.roundRect(R.x, R.y, R.w, R.h, 10);
  c.fillStyle = rgba(SEAT_RGB[i], 0.035 + 0.035 * pulse * (fast > 1 ? 1.6 : 1)); c.fill();
  c.setLineDash([6, 5]); c.lineWidth = 2; c.strokeStyle = rgba(SEAT_RGB[i], 0.45 + 0.35 * pulse); c.stroke(); c.setLineDash([]);
  c.globalAlpha = pulse;
  kit.text('PRESS TO JOIN', R.x + R.w / 2, R.y + 15.5, 16, SEAT_COLOR[i], 'center', 700);
  c.globalAlpha = 1;
  const L = JOIN_LINES;
  for (let k = 0; k < 3; k++) {
    const y = R.y + 34 + k * 16, lw = kit.measure(L[k][0], 12, 600), cw = Math.max(18, kit.measure(L[k][1], 12, 700) + 10);
    const x0 = R.x + R.w / 2 - (lw + 5 + cw) / 2;
    kit.text(L[k][0], x0, y + 0.5, 12, COL.label, 'left', 600);
    miniChip(kit, L[k][1], x0 + lw + 5, y);
  }
}
const JOIN_LINES = [['Controller:', 'A'], ['Keyboard (WASD + mouse):', 'Space'], ['Keyboard (arrow keys):', 'R-Shift']];
const JOIN_CHIPS = [JOIN.pad.chip, JOIN.kb1.chip, JOIN.kb2.chip];
const firstFree = (crew) => { for (let i = 0; i < 3; i++) if (!crew.on[i]) return i; return -1; };

// The picker pieces title.js reuses.
export const PICK = { pickState, afterOp, seatOptions, syncIdle, srcOf, deviceList, menuOf, joinPressed, backOf, primeBacks, navigate,
  landSlides, say, sfx, lineupSegs, typesOf, geo, cardRect, tokenRect, benchRect, stationCard, tokens, cursorFrames, benchSlot,
  playerOf, rgba, ROLE_RGB, SEAT_RGB, TXT, SEAT_LABEL, MSG_HOLD, plain };

// ------------------------------------------------------------------ drawing the swap screen (70 2.3)

export function draw(node, ctx, frame = NOFR) {
  const kit = kitOf(ctx, frame), c = kit.ctx, st = node.st, t = st.t;
  const { crew, players } = node.env;
  c.save();
  kit.units(); c.textBaseline = 'middle'; c.globalAlpha = 1;
  const g = geo(kit, false), cx = g.cx, oy = g.oy;
  const types = typesOf(players, st.types);
  // backdrop over everything above the dock (the top bar included)
  c.fillStyle = 'rgba(4,6,18,0.86)'; c.fillRect(0, 0, kit.Wu, g.D);
  const vg = c.createLinearGradient(0, g.D - 40, 0, g.D);
  vg.addColorStop(0, 'rgba(4,6,18,0)'); vg.addColorStop(1, 'rgba(255,211,77,0.10)');
  c.fillStyle = vg; c.fillRect(0, g.D - 40, kit.Wu, 40);
  c.fillStyle = 'rgba(255,211,77,0.55)'; c.fillRect(0, g.D - 1, kit.Wu, 1.5);

  // title, sub-title, result line
  const tw = kit.measure('SWAP STATIONS', 28, 700);
  kit.icon('swap', cx - tw / 2 - 5, 84 + oy, 30, COL.eng, { lw: 2 });
  kit.outlined('SWAP STATIONS', cx + 20, 84 + oy, 28, COL.eng, 'center', 700);
  const okc = keysOf(types, 'ok', []);
  rich(kit, ['Take turns! Move to a station and press ', { chips: okc }, ' to sit there. Only the name tags move. The game is paused.'],
    cx, 112 + oy, 15, COL.info, 'center', 600);
  const fresh = st.msg && t - st.msgT < MSG_HOLD;
  const segs = fresh ? st.msg : lineupSegs(node, types);
  if (fresh) {   // a new result line glows for a moment
    const a = Math.max(0, 1 - (t - st.msgT) / 0.6), rw = richWidth(kit, segs, 16, 700) + 28;
    if (a > 0) { c.beginPath(); c.roundRect(cx - rw / 2, 128 + oy, rw, 24, 12); c.fillStyle = `rgba(255,226,122,${0.2 * a})`; c.fill(); }
  }
  rich(kit, segs, cx, 140 + oy, 16, COL.objective, 'center', 700);

  // the three station cards, cursors and prompt lines
  for (let k = 0; k < 3; k++) {
    const role = STATIONS[k];
    cardRect(g, role, _r);
    const shake = st.deny.role === role && t - st.deny.t < 0.3 ? Math.sin((t - st.deny.t) * 70) * 4 * (1 - (t - st.deny.t) / 0.3) : 0;
    stationCard(kit, role, _r, false, t, shake, crew.fp);
    cardRect(g, role, _r);
    cursorFrames(kit, node, _r, 0, k, t, 'top');
    // prompt lines from y 188, one per cursor on this card
    let py = _r.y + 188;
    for (let i = 0; i < 3; i++) {
      const cur = st.cur[i];
      if (!cur || cur.row !== 0 || cur.col !== k) continue;
      const pl = players.find((q) => q.seat === i), own = crew.owner[role];
      const ps = own === i ? [{ seat: i }, ' this one is yours'] : [{ seat: i }, ' ', { chip: menuKey(devType(pl && pl.device), 'ok') }, ' take it from ', { seat: own }];
      rich(kit, ps, _r.x + 16, py, 14, SEAT_COLOR[i], 'left', 700);
      py += 24;
    }
  }
  tokens(kit, node, g, false);

  // the Done button
  const bx = g.btnX, by = g.btnY;
  const onBtn = st.cur.some((q) => q && q.row === 1);
  c.beginPath(); c.roundRect(bx, by, g.btnW, g.btnH, 10);
  c.fillStyle = onBtn ? 'rgba(255,211,77,0.24)' : 'rgba(255,211,77,0.10)'; c.fill();
  c.lineWidth = 2; c.strokeStyle = onBtn ? '#ffd34d' : 'rgba(255,211,77,0.55)'; c.stroke();
  rich(kit, [{ chips: okc }, ' BACK TO THE SHIP'], cx, by + 20, 16, '#ffffff', 'center', 700);
  _r.x = bx; _r.y = by; _r.w = g.btnW; _r.h = g.btnH;
  cursorFrames(kit, node, _r, 1, 0, t, 'left');

  // the bench
  for (let i = 0; i < 3; i++) benchSlot(kit, node, i, benchRect(g, i, _r), t, null);

  // footer (a solo captain gets only what works: somebody joining, and done)
  const ch = (verb) => ({ chips: keysOf(types, verb, []) });
  const foot = count(crew) === 1 ? ['Another player? Press ', { chips: JOIN_CHIPS }, ' on their controller or keyboard to join  ·  ', ch('done'), ' done']
    : [ch('stick'), ' pick a station  ·  ', ch('ok'), ' sit there  ·  ', ch('alt'), ' everybody rotate  ·  ', ch('done'), ' done  ·  hold ', ch('back'), ' leave the crew'];
  rich(kit, foot, cx, 554 + oy, 14, COL.label, 'center', 600);
  c.restore();
}

// ------------------------------------------------------------------ role cards (70 2.7)

export function roleCards(crew, players, o = {}) {
  const cards = [];
  for (const role of STATIONS) {
    const seat = crew.owner[role], p = players.find((q) => q.seat === seat);
    const type = devType(p && p.device), roles = p ? p.roles : STATIONS.slice();
    cards.push({ role, seat, type, verbs: stationVerbs(type, roles, role, o.tech || null) });
  }
  return { t: 0, dur: o.dur ?? 2.5, launch: !!o.launch, fp: !!crew.fp, cards };
}
export function tickRoleCards(rc, dt) {
  if (!rc) return 0;
  rc.t += dt;
  return Math.max(0, rc.dur - rc.t);
}

export function drawRoleCards(rc, ctx, frame = NOFR) {
  if (!rc || rc.t >= rc.dur) return false;
  const kit = kitOf(ctx, frame), c = kit.ctx;
  c.save();
  kit.units(); c.textBaseline = 'middle';
  const R = dockRects(kit.Wu, kit.Hu, _rc), D = R.D;
  const left = rc.dur - rc.t;
  for (let k = 0; k < rc.cards.length; k++) {
    const cd = rc.cards[k], P = R[cd.role], col = ROLE_COLOR[cd.role], rgb = ROLE_RGB[cd.role];
    const a0 = clamp01((rc.t - k * 0.06) / 0.18), a1 = clamp01(left / 0.3), a = Math.min(a0, a1);
    if (a <= 0) continue;
    const x = P.x, y = D - 132, w = P.w, h = 126;
    const sc = 0.92 + 0.08 * ease(a0);
    c.save();
    c.globalAlpha = a;
    c.translate(x + w / 2, y + h); c.scale(sc, sc); c.translate(-(x + w / 2), -(y + h));
    c.beginPath(); c.roundRect(x, y, w, h, 10);
    c.fillStyle = 'rgba(10,15,36,0.95)'; c.fill();
    const gr = c.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, rgba(rgb, 0.22)); gr.addColorStop(1, rgba(rgb, 0.03));
    c.fillStyle = gr; c.fill();
    c.lineWidth = 2.5; c.strokeStyle = col; c.stroke();
    // a little pointer down to the panel it labels
    c.beginPath(); c.moveTo(x + w / 2 - 9, y + h); c.lineTo(x + w / 2, y + h + 7); c.lineTo(x + w / 2 + 9, y + h); c.closePath();
    c.fillStyle = col; c.fill();
    // line 1: owner tag and YOU ARE NOW / YOUR STATION
    let lx = x + 14;
    if (cd.seat >= 0) lx += kit.seatTag(cd.seat, lx, y + 18) + 8;
    kit.text(rc.launch ? 'YOUR STATION' : 'YOU ARE NOW', lx, y + 18.5, 14, COL.label, 'left', 700);
    // line 2: the role
    kit.icon(ROLE_ICON[cd.role], x + 26, y + 46, 24, col, { lw: 1.7 });
    kit.text(ROLE_NAME[cd.role], x + 46, y + 46.5, 24, col, 'left', 700);
    // line 3
    kit.text(kit.fit((rc.fp ? YOU3 : YOU)[cd.role], w - 28, 15, 600), x + 14, y + 74.5, 15, '#ffffff', 'left', 600);
    // line 4: the first three verbs, as many as fit
    let vx = x + 14;
    const right = x + w - 12;
    for (const it of cd.verbs) {
      const chips = it.chips, verb = it.word, pad = it.ring ? 5 : 0;
      let iw = 0;
      for (let j = 0; j < chips.length; j++) iw += kit.chipWidth(chips[j]) + (j ? 3 : 0) + pad;
      iw += 5 + kit.measure(verb, 12, 600);
      if (vx + iw > right) break;
      for (let j = 0; j < chips.length; j++) {
        if (j) vx += 3;
        vx += it.ring ? kit.holdChip(chips[j], vx + 2.5, y + 102, 0) + 5 : kit.chip(chips[j], vx, y + 102);
      }
      kit.text(verb, vx + 5, y + 102.5, 12, COL.label, 'left', 600);
      vx += 5 + kit.measure(verb, 12, 600) + 12;
    }
    // time left
    c.fillStyle = rgba(rgb, 0.5);
    c.fillRect(x + 10, y + h - 4, (w - 20) * clamp01(left / rc.dur), 2);
    c.restore();
  }
  c.restore();
  return true;
}
