// Galaxia Crew: boot, the mode router (title, play, gallery), the frame of 90 8.1, the event fan-out (scene, HUD,
// audio, main), saves and trophies through storage.js, seats (seats.js) with the swap screen and role cards, the
// pause menu and warp map, debug URL parameters (90 8.9) and window.__game.
//
// One frame in play (90 8.1): input.poll; the crew's controls (crewControls over the seats) or the autopilot; the
// action flags of 90 5.2; loop.feed / loop.run with the hit-stop hold; every event to scene.event, hud.event,
// router.event and main's own handlers; the camera (scene.cam) and its pose with screenfx's offsets; scene.sync and
// one render; router.frame (loops, mood); hud.draw; then the screens on top (planet dialogs through Menus, the swap
// screen, role cards, pause, warp map) and the screens' 3D preview window last.
//
// THE VIEW (91 4): G.view is 'classic' or '3d', what the crew flies with now. G.wish is what the family chose on the title
// or in the pause menu (storage.js remembers it; null: never chose). 3D needs two players: fitView() goes back to classic
// when one is left and offers 3D again when a second joins. setView() is the one place that switches (sim, scene, seats,
// controls, sights), from the title or a screen, never inside a sim step. ?view=3d forces it, also for one player or bots;
// ?view=classic forces classic. In 3D a frame turns the controls into angles (fpview.js) before loop.feed, the rig
// (fpcams.js) poses one camera per window, and the HUD gets:
//   FR.views   the rig's windows (null in classic);  FR.panes   null in classic, else who sits at each window:
//              { pilot: { seat, dev }, gun: { seat, dev, mouse, free, sight, fire, heavy, aim } }. seat -1: nobody.
//              dev: 'pad' | 'kb1' | 'kb2' | null (bots: null, so no chips). mouse: the pointer is the crosshair and the
//              system's own arrow is hidden. free: this seat steers and aims with the same keys. sight (change sight; null
//              until a heavy weapon is fitted), fire, heavy, aim: that seat's button labels as arrays (fr.chips tokens)
// window.__game = G (90 3.10) with G.api = { simStep, hail, startGame(kind, origin, view), joinDevice, openSwap,
// setView(view), loadFixture(str) } for the smoke scripts (tests/smoke/ui.mjs).
import { Input, Device, crewControls } from './input.js';
import { makeLoop } from './loop.js';
import { readSave, writeSave, wipeSave, plantSave, readTrophies, addTrophy, readView, writeView } from './storage.js';
import { makeCrew, join as seatJoin, leave as seatLeave, setView as seatView } from './seats.js';
import { chipLookup, devType, setControlView, SWAP_CHIP, PAUSE_CHIP } from './bindings.js';
import { GameAudio } from './audio/engine.js';
import { AudioRouter } from './audio/router.js';
import { Scene3D } from './render/scene.js';
import { Hud } from './render/hud.js';
import { screenfx } from './render/screenfx.js';
import { VIEW_K } from './render/camera.js';
import { FpRig } from './render/fpcams.js';
import { makeView3, recentre, stepView3 } from './fpview.js';
import { Menus } from './ui/menus.js';
import * as SWAP from './ui/swap.js';
import * as TITLE from './ui/title.js';
import { DT, newWorld, newGame, simStep } from './sim/game.js';
import { startCampaign, hail, canHail, swapNudgeSeen } from './sim/campaign.js';
import { crewHint } from './sim/wilds.js';
import { tipsNote } from './sim/tips.js';
import { makeAutopilot, autopilotStep } from './sim/autopilot.js';
import { buildScenario } from './sim/scenarios.js';
import { setFp } from './sim/fp.js';

const MUSIC_VOL = [0, 0.3, 0.6, 0.95];
const glCv = document.getElementById('gl'), hudCv = document.getElementById('hud');
const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) && params.get(k) !== '' && Number.isFinite(Number(params.get(k))) ? Number(params.get(k)) : d);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------------------------------------------------------------- the pieces

const hud = new Hud(hudCv);
let scene;
try {
  scene = new Scene3D(glCv, { onCallout: (str, x, y, colour) => hud.floatText(x, y, str, colour) });
} catch (e) { document.getElementById('fail').style.display = 'flex'; throw e; }
const audio = new GameAudio();
const router = new AudioRouter(audio);
const menus = new Menus(hud, audio);
const input = new Input(hudCv);
const loop = makeLoop(DT);
const cam = scene.cam;
const rig = new FpRig(), view3 = makeView3(); // 3D mode: the panes and where their crew is looking
scene.bodies.onSound = (name, x, y) => router.at(name, x, y);
screenfx.onRumble = (role, strength, ms) => rumble(role, strength, ms);

const G = {
  mode: 'title', world: null, crew: makeCrew(), players: [],
  paused: false, pauseFresh: false, crewOpen: false, warpOpen: false, warpFresh: false, roleCardsT: 0,
  opts: { music: 2, hints: true, reminders: true }, bot: null, loop, cam, lostName: null, quit: null,
  stats: { fps: 60, drawCalls: 0, tris: 0, steps: 0, events: {}, mine: {}, quality: 0 },
  time: 0, frame: 0, speed: 1, acc: 0, spin: 0, noSave: false, origin: 'adventurers', save: null, trophies: [],
  modal: 0, swapNode: null, titleNode: null, roleCards: null, cardsDue: false, hold: null, lastControls: null, preview: null,
  toast: null, toastT: 0, toastSeen: new Map(), nudgeT: 0, chips: null, devs: [null, null, null], errors: [],
  view: 'classic', wish: null, force3: params.get('view') === '3d', offer3: false, rig, view3,
  demo: null, demoBot: null, demoAcc: 0, demoSpin: 0, launch: null, gallery: null, galleryError: null,
  scene, hud, menus, input, audio, router,
};
G.lobby = { save: null }; // v1 name kept for older smoke checks
window.__game = G;
G.api = {
  simStep, hail,
  startGame: (kind = 'new', origin, view) => {
    if (typeof kind === 'string' && kind.startsWith('new:')) { origin = kind.slice(4); kind = 'new'; }
    startGame(kind, origin, view); return G.mode === 'play';
  },
  joinDevice: (d) => joinDevice(d),
  setView: (v) => { setView(v === '3d' ? '3d' : 'classic'); return G.view; },
  openSwap: () => { if (G.mode === 'play') openSwap(G.paused ? 'pause' : G.world && G.world.dialog ? 'planet' : 'flight'); return G.crewOpen; },
  loadFixture: (str) => { plantSave(str); setSave(readSave()); return !!G.save; },
};

function report(where, e) {
  const msg = `${where}: ${String((e && e.message) || e)}`;
  if (G.errors.includes(msg)) return;
  if (G.errors.length >= 12) G.errors.shift();
  G.errors.push(msg);
  console.error(`main: ${where}`, e);
}

// ---------------------------------------------------------------- saves and trophies (storage.js, 40 10.1)

function save() {
  const w = G.world;
  if (!w || !w.c || G.bot || G.noSave) return;
  writeSave(w.c);
}
function setSave(c) {
  G.save = c || null; G.lobby.save = G.save;
  if (G.titleNode) G.titleNode.env.save = G.save;   // title.js rebuilds its game selector when the save changes
}
function trophyList() { const t = readTrophies(); return Object.keys(t).filter((k) => t[k]); }

// ---------------------------------------------------------------- seats (70 2.2): players hold seats, roles are derived

const makePlayer = (device, seat) => ({ device, seat, roles: [], crewSize: 1 });

// After any join, leave, take or rotate: roles from the seat model, kb2's borrowed keys, the crew's chips.
function seatsChanged() {
  SWAP.seatPlayers(G.crew, G.players);
  input.kb2Active = G.players.some((p) => p.device && p.device.type === 'kb2');
  chipsFor();
}
// The crew-wide chip lookup (bindings.chipLookup), rebuilt only when the line-up or a seat's device type changes.
let chipSig = -1;
function chipsFor() {
  const D = G.devs, o = G.crew.owner;
  D[0] = D[1] = D[2] = null;
  for (const p of G.players) if (p.seat >= 0 && p.seat < 3) D[p.seat] = devType(p.device);
  let sig = (G.view === '3d' ? 1 : 0); // each view has its own buttons
  sig = sig * 4 + (o.helm + 1) + 8 * (o.weapons + 1) + 32 * (o.eng + 1);
  for (let i = 0; i < 3; i++) sig = sig * 4 + (D[i] === 'pad' ? 1 : D[i] === 'kb1' ? 2 : D[i] === 'kb2' ? 3 : 0);
  if (sig !== chipSig || !G.chips) { chipSig = sig; G.chips = chipLookup(G.crew, D.slice()); }
  return G.chips;
}

function joinDevice(d, lobby = G.mode === 'title') {
  if (typeof d === 'string') d = input.devices.get(d);
  if (!d || G.players.some((p) => p.device === d)) return false;
  const seat = seatJoin(G.crew, lobby);
  if (seat < 0) return false;
  G.players.push(makePlayer(d, seat));
  seatsChanged();
  return true;
}
const botDevice = (i) => { const d = new Device('bot' + i, 'pad', 'Bot ' + (i + 1)); d.bot = true; return d; };
const playerOf = (seat) => { for (const p of G.players) if (p.seat === seat) return p; return null; };
const helmPlayer = () => playerOf(G.crew.owner.helm);
const isSeated = (d) => { for (const p of G.players) if (p.device === d) return true; return false; };

// Rumble by station (70 9.6): the pad of the seat holding that station; role null rumbles every pad.
function rumble(role, strength, ms) {
  if (G.bot || G.mode !== 'play') return;
  if (!role || role === 'all') { for (const p of G.players) input.rumble(p.device, strength, ms); return; }
  const p = playerOf(G.crew.owner[role]);
  if (p) input.rumble(p.device, strength, ms);
}

// ---------------------------------------------------------------- the view: classic or 3D (91 4)

// Everything that depends on the view, in one go: the buttons, the seats, the sim, the scene, the sights. Called from the
// title, a screen or the start of a world, so never while the sim is in the middle of a step.
function setView(v) {
  const on = v === '3d', w = G.world;
  setControlView(v);
  const moved = seatView(G.crew, on, G.mode === 'title');
  if (v === G.view) return moved;
  G.view = v; G.offer3 = false;
  view3.set = false; rig.snap();
  if (w && G.mode === 'play') {
    setFp(w, on); scene.build(w);
    loop.reset(); input.guard(); // a half-pressed button of the old view does nothing in the new one
  }
  seatsChanged();
  return moved;
}
// The right view for the number of players. Runs whenever a line-up is settled: a world starts, the swap screen closes,
// a lost controller's seat goes. joined: somebody may just have come in, so a crew that likes 3D hears that it is back.
function fitView(joined = false) {
  if (G.force3) return; // begin() started it in 3D, and only the pause menu may change that
  const n = G.players.length;
  if (G.view === '3d' && n < 2) {
    setView('classic');
    showToast({ text: '3D needs two players. Here is the view from above!' }, 6);
  } else if (joined && G.view === 'classic' && G.wish === '3d' && n >= 2) {
    G.offer3 = true;
    const p = G.players[G.players.length - 1];
    showToast({ text: 'Two players: 3D is ready again! Press', chip: PAUSE_CHIP[devType(p.device)], post: 'and pick View.' }, 10);
  }
}
function chooseView(v) { G.wish = v; writeView(v); }
function showToast(t, secs) { G.toast = t; G.toastT = secs; }

// Mouse aim through the one camera (70 1.4): the unit vector from the crew's ship to the point under the cursor.
const MOUSE = { x: 0, y: 0 }, AIM = { x: 0, y: 0 };
function mouseAim() {
  const s = G.world && G.world.player;
  if (!s || !input.mouse.moved) return null;
  const p = scene.unproject(input.mouse.x, input.mouse.y, MOUSE);
  if (!p) return null;
  const dx = p.x - s.x, dy = p.y - s.y, d = Math.hypot(dx, dy);
  if (d < 10) return null;
  AIM.x = dx / d; AIM.y = dy / d;
  return AIM;
}
// Does the gunner aim with the mouse this frame? (then the camera does not lean toward the aim: 70 3.0). A keyboard-1
// gunner without helm aims with W A S D while held (input.js aim), and that leans like a stick.
function mouseGunner() {
  const p = playerOf(G.crew.owner.weapons), d = p && p.device;
  if (!d || d.type !== 'kb1') return false;
  return G.crew.owner.helm === p.seat || !(d.lx || d.ly);
}

// ---------------------------------------------------------------- worlds: title, new game, scenario

function seedOf() { return num('seed', 0) || (Date.now() % 100000) || 1; }

function resetScreens() {
  G.paused = G.pauseFresh = G.crewOpen = G.warpOpen = G.warpFresh = false;
  G.roleCardsT = 0; G.roleCards = null; G.cardsDue = false; G.swapNode = null; G.preview = null;
  G.acc = 0; G.spin = 0; G.lastControls = null; G.hold = null; G.toast = null; G.toastT = 0; G.nudgeT = 0;
  menus.reset(); hud.reset(); router.reset(); loop.reset(); input.guard();
}

function begin(w, view = G.force3 ? '3d' : 'classic') {
  if (view === '3d' && !G.force3 && G.players.length < 2) view = 'classic';
  G.world = null; G.view = null; setView(view); // while the title still counts: the seats are dealt for the view (seats.setView)
  G.world = w; G.mode = 'play'; G.titleNode = null; G.demo = null; G.demoBot = null; G.offer3 = false;
  resetScreens();
  cam.orbit = null; cam.snap();
  setFp(w, view === '3d'); view3.set = false; rig.snap();
  scene.build(w);
  seatsChanged();
}

function startGame(kind = 'new', origin = G.origin, view) {
  if (!G.players.length) joinDevice(input.kb1, true);
  origin = origin === 'pirates' ? 'pirates' : 'adventurers';
  G.origin = origin;
  let w = newWorld(seedOf()), note = null;
  if (kind === 'continue' && G.save) {
    try { startCampaign(w, G.save); } catch (e) {
      report('continue', e);
      w = newWorld(seedOf()); newGame(w, origin);
      note = 'That saved crew would not load, so here is a brand new one!';
    }
  } else newGame(w, origin);
  begin(w, view);
  if (note) hud.say(note, 'warn');
  else if (kind === 'continue') hud.say('Welcome back, crew!', 'quest'); // a new crew gets the campaign's own welcome tip
  save();
  showCards(true);
}

// ?scenario=raid|finale|range|tpl with level, kit, cls, tpl (90 8.9). Never saves.
const SCENARIO_KEYS = ['level', 'kit', 'cls', 'tpl', 'fleet', 'tech', 'mk', 'item', 'hull'];
function startScenario(kind) {
  const seed = seedOf(), w = newWorld(seed), opts = { kind, seed };
  for (const k of SCENARIO_KEYS) if (params.has(k)) opts[k] = params.get(k); // scenarios.js reads strings and owns the defaults
  const origin = params.get('origin'); // an unknown origin would throw before the frame loop starts
  newGame(w, origin === 'pirates' || origin === 'adventurers' ? origin : opts.kit === 'pirates' ? 'pirates' : 'adventurers');
  let info = null;
  try { info = buildScenario(w, opts); } catch (e) { console.warn('scenario:', e); }
  G.noSave = true;
  begin(w);
  const lv = info && (info.kind === 'finale' ? `class ${info.cls}` : `level ${info.level}`);
  hud.say(info ? `Scenario: ${kind}${lv ? ` (${lv})` : ''}. Good luck, crew!` : `Scenario "${kind}" is not ready yet. Here is a normal game instead.`, info ? 'quest' : 'warn');
}

function quitToTitle(wipe) {
  if (wipe) wipeSave(); else save();
  G.world = null; G.bot = null; G.noSave = false; G.speed = 1;
  resetScreens();
  setSave(readSave());
  openTitle();
}

// The title (70 6.5): the demo world flies itself behind the station picker; nothing is saved.
function openTitle() {
  G.mode = 'title';
  G.view = 'classic'; setControlView('classic'); // the demo is seen from above; title.js deals the seats for the view picked there
  G.trophies = trophyList();
  const w = newWorld(7);
  newGame(w, 'adventurers');
  if (w.c) w.c.encT = 1e9;
  G.demo = w; G.demoBot = makeAutopilot({ skill: 'ok', seed: 7 }); G.demoAcc = 0; G.demoSpin = 0;
  cam.orbit = 1.2; cam.focus.x = w.player ? w.player.x : 0; cam.focus.y = w.player ? w.player.y : 0;
  scene.build(w);
  G.titleNode = TITLE.openTitle({
    crew: G.crew, players: G.players, save: G.save, trophies: G.trophies, audio,
    view: G.force3 ? '3d' : G.wish, solo3: G.force3, onView: chooseView,
    audioHint: () => !audio.ready(), makePlayer, onJoin: seatsChanged, onLeave: seatsChanged,
    start: (kind, origin, node) => { G.launch = { kind, origin, view: node && node.result ? node.result.view : undefined }; },
  });
  seatsChanged();
}

// ---------------------------------------------------------------- the action flags (90 5.2) and screens

const canStepNow = () => !!G.world && !G.world.dialog && !G.paused && !G.crewOpen && G.roleCardsT <= 0;
const stepCrew = (c) => simStep(G.world, c, DT);

function openPause() {
  if (G.paused) return;
  G.paused = true; G.pauseFresh = true; G.warpOpen = false;
  loop.clearPresses();
}

const NUDGE_DONE = Object.freeze({ type: 'tipDone', key: 'swap' });
function openSwap(from, joiner = null, viaRow = false) {
  const w = G.world;
  if (G.crewOpen || !w || G.roleCardsT > 0) return;
  if (!viaRow) { try { swapNudgeSeen(w); } catch (e) { report('swapNudgeSeen', e); } } // the planet row clears it in the sim
  G.warpOpen = false;
  G.swapNode = SWAP.openSwap({ crew: G.crew, players: G.players, from, joiner, nudged: G.nudgeT > 0, audio,
    makePlayer, onJoin: seatsChanged, onLeave: seatsChanged });
  G.swapNode.crewWas = G.players.length;
  G.nudgeT = 0;
  hud.event(NUDGE_DONE); // the nudge's coach card lasts 12 s or until the swap screen opens (70 7.2)
  G.crewOpen = true;
  loop.clearPresses();
  input.guard();
}
function closeSwap() {
  const node = G.swapNode;
  G.swapNode = null; G.crewOpen = false; G.warpOpen = false;
  SWAP.afterSwap(G.world, input); // the engineering cursor back to GUNS / AUTO, the release guard (70 2.6)
  seatsChanged();
  fitView(!!node && G.players.length > node.crewWas);
  if (node && node.changed) { if (node.env.from === 'flight') showCards(false); else G.cardsDue = true; }
}

// Role cards (70 2.7): at every launch and after a swap that changed the line-up. The sim waits while they show.
function showCards(launch) {
  if (G.bot || !G.world || !G.players.length) return;
  const s = G.world.player;
  G.roleCards = SWAP.roleCards(G.crew, G.players, { launch, tech: s ? s.tech : null });
  G.roleCardsT = G.roleCards.dur;
  G.cardsDue = false;
  loop.clearPresses();
}

function openWarp(w) {
  G.warpOpen = true; G.warpFresh = true;
  try { tipsNote(w, 'warpMap'); } catch (e) { report('tipsNote', e); }
}
function closeWarp() {
  G.warpOpen = false;
  const p = helmPlayer();
  if (p && p.device) p.device.guard(); // the map's last press does not also fly the ship
}

// "Carry on without Controller 2" (70 2.5): that seat leaves; its stations go to whoever has fewest.
// The last seat cannot leave (somebody has to fly), so a lone captain's lost controller hands its seat to a keyboard.
function dropLost() {
  const p = G.players.find((q) => q.device && q.device.connected === false);
  if (!p) return;
  if (seatLeave(G.crew, p.seat, false)) G.players.splice(G.players.indexOf(p), 1);
  else {
    const kb = [input.kb1, input.kb2].find((d) => !isSeated(d));
    if (!kb) return;
    p.device = kb;
    hud.say(kb.type === 'kb1' ? 'The keyboard has the ship now! WASD to fly.' : 'The keyboard has the ship now! Arrow keys to fly.', 'info');
  }
  seatsChanged();
  G.paused = false;
  fitView();
  showCards(false);
}

function toggleFullscreen() {
  try { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); } catch { /* not allowed */ }
}
function applyMusic() { audio.setMusicVol(MUSIC_VOL[G.opts.music] ?? 0.6); }

// ---------------------------------------------------------------- stepping

// 3D mode's rates for this frame (input.js look) with the right window's glass: how tall its view is, where on it the
// pointer is, and how far the painted frame (fphud.js) leaves room for the crosshair. Over the pilot's window, the dock, the top
// bar or outside the page the pointer still marks the nearest edge but no longer pans.
const PTR = { x: 0, y: 0, pan: false, gx: 0, gy: 0, rx: 1, ry: 1, p: 0 };
const RIM = 0.9; // the middle of the crosshair stops this far out, so it never crawls over the frame
function lookInput(look) {
  const g = rig.gun, r = g.rect, m = input.mouse;
  look.fov = g.fov; look.aspect = r.w / Math.max(1, r.h); look.ptr = null;
  if (look.mouse && m.moved && r.w > 1) {
    const v = hud.fp && hud.fp.vps ? hud.fp.vps[1] : null, glass = !!v && v.hw > 0 && v.w > 0;
    PTR.x = (2 * (m.x - r.x)) / r.w - 1; PTR.y = 1 - (2 * (m.y - r.y)) / r.h;
    PTR.pan = m.over && m.x >= r.x && m.y >= r.y && m.y <= r.y + r.h;
    PTR.gx = glass ? (2 * (v.cx - v.x)) / v.w - 1 : 0; PTR.gy = glass ? 1 - (2 * (v.cy - v.y)) / v.h : 0;
    PTR.rx = glass ? (2 * v.hw * RIM) / v.w : 1; PTR.ry = glass ? (2 * v.hh * RIM) / v.h : 1; PTR.p = !glass ? 0 : v.round ? 2 : 5;
    look.ptr = PTR;
  }
  return look;
}
// The gunner asked for another sight: a click of the machinery, or a kind word when there is nothing else to look through.
function sightTold() {
  if (view3.told === 'sight') audio.sfx('swap');
  else if (view3.told === 'none') {
    audio.sfx('deny');
    if (G.time - sightTold.t > 6) { sightTold.t = G.time; hud.say('WEAPONS: no heavy weapon yet. Buy one, then change sight!', 'info'); }
  }
}
sightTold.t = -9;

// The crew's frame: controls through the press latch, the action flags, then fixed steps with the hit-stop hold.
function crewFrame(w, dt, hint) {
  const s = w.player;
  G.hold = null;
  if (canStepNow()) {
    const r = crewControls(G.players, mouseAim, !!(hint && hint.holdFire), G.warpOpen);
    G.hold = r.hold; G.lastControls = r.c;
    const a = r.act;
    const rail = input.kb1.p.Mouse0 && typeof hud.hit === 'function' ? hud.hit(input.mouse.x, input.mouse.y) : null;
    if (a.pause || input.global.esc || input.global.p || rail === 'pause') openPause();
    else if (a.crew || input.global.tab || rail === 'swap') {
      const k1 = input.global.tab && !a.crew && !isSeated(input.kb1) && G.players.length < 3 ? input.kb1 : null;
      openSwap('flight', k1); // an idle keyboard 1's Tab is its swap button: its bench slot pulses (70 2.5)
    }
    else {
      if (a.warp && !G.warpOpen && s && s.alive && helmPlayer()) openWarp(w);
      else if (a.hail && !G.warpOpen && canHail(w)) { hail(w); loop.clearPresses(); }
      if (w.fp) { // absolute angles, once a frame, before the fixed steps (fpview.js)
        r.c.fp = stepView3(view3, w, lookInput(r.look), dt);
        if (r.look.free) { r.c.weapons.ax = view3.flat.x; r.c.weapons.ay = view3.flat.y; }
        if (view3.told) sightTold();
      } else r.c.fp = undefined;
      loop.feed(r.c);
    }
  }
  const n = loop.run(dt, stepCrew, canStepNow, screenfx.holdLeft() > 0);
  if (!canStepNow()) loop.clearPresses();
  G.stats.steps += n;
  return n * DT;
}

// ?auto: the autopilot drives every seat (dialogs, shopping, missions; 90 D27). No latch, no hit-stop, no saves.
function botFrame(w, rdt) {
  if ((input.global.esc || input.global.p) && !G.crewOpen) { if (G.paused) G.paused = false; else openPause(); }
  if (G.paused || G.crewOpen || G.roleCardsT > 0) { G.acc = 0; return 0; }
  G.acc += Math.min(0.15, rdt) * G.speed; // the real frame time, so a slow machine still sees the bot in real time
  const cap = Math.ceil(9 * G.speed);
  let n = 0, ran = 0;
  while (G.acc >= DT && n < cap) {
    G.acc -= DT; n++;
    const c = autopilotStep(w, G.bot, DT);
    if (w.dialog) { // the autopilot could not close it this step; never stall forever
      if (++G.spin > 600) {
        console.warn(`autopilot: closing a stuck dialog (${w.dialog.id})`);
        const d = w.dialog, o = d.options && Number.isInteger(d.back) ? d.options[d.back] : null;
        if (o && !o.disabled && typeof o.act === 'function') o.act();
        if (w.dialog === d) w.dialog = null;
        G.bot.forced = (G.bot.forced || 0) + 1; G.spin = 0;
      }
      continue;
    }
    G.spin = 0;
    if (c) { G.lastControls = c; simStep(w, c, DT); ran++; }
  }
  if (n >= cap) G.acc = 0;
  G.stats.steps += ran;
  return ran * DT;
}

// ---------------------------------------------------------------- events (90 §6)

function drain(w) {
  const evs = w.events, E = G.stats.events, mine = G.stats.mine;
  for (let i = 0; i < evs.length; i++) {
    const ev = evs[i];
    E[ev.type] = (E[ev.type] || 0) + 1;
    if (ev.player) mine[ev.type] = (mine[ev.type] || 0) + 1;
    try {
      scene.event(ev);
      hud.event(ev, w);
      if (ev.type !== 'nudge' || nudgeOn()) router.event(ev, w);
      mainEvent(ev, w);
    } catch (e) { report(`event ${ev.type}`, e); }
  }
  evs.length = 0;
}

// The after-mission nudge runs only with two or more players and with Swap reminders on (70 2.8).
const nudgeOn = () => G.players.length >= 2 && G.opts.reminders !== false;

// Main's own handlers (the MAIN rows of 90 §6). The camera snaps, the allegiance dressing, the planet moods and the
// mission prewarm are the scene's (scene.event).
function mainEvent(ev, w) {
  switch (ev.type) {
    case 'save': save(); break;
    case 'newGame': G.quit = 'wipe'; break;
    case 'warp': case 'playerDead': G.warpOpen = false; break;
    case 'openCrew': openSwap(w.dialog ? 'planet' : 'flight', null, true); break;
    case 'trophy': if (!G.bot && !G.noSave) { addTrophy(ev.faction); G.trophies = trophyList(); } break; // ?auto and ?scenario never save
    case 'nudge': if (nudgeOn()) G.nudgeT = 60; break;
    default: break;
  }
}

// ---------------------------------------------------------------- the frames

const OFF = { shake: 0, kickX: 0, kickY: 0, punch: 0 };
const JOINED = [], DLG = { frozen: false, chips: null, reminders: true };
const VIEW = { x: 0, y: 0, halfW: 900 };
const FR = { // the HUD's frame (hud.js header); 'view' stays unset so the HUD keeps its own allegiance view
  w: null, dt: 0, time: 0, project: (x, y, h, out) => scene.project(x, y, h, out), hint: null, canHail: false,
  crew: G.crew, players: G.players, chips: null, opts: G.opts, screenfx, hold: null, toast: null,
  views: null, panes: null, // 3D mode (the header)
};

// Who sits at the two windows, and with which buttons (the header has the shape). One reused object.
const PANES = { pilot: { seat: -1, dev: null }, gun: { seat: -1, dev: null, mouse: false, free: false, sight: null, fire: null, heavy: null, aim: null } };
const AIM_CHIPS = Object.freeze({ pad: ['R-stick'], pad1: ['Stick'], kb1: ['Mouse'], kb2: ['Arrows'], kb2f: ['\u2190 \u2192'] });
function panes() {
  const o = G.crew.owner, P = PANES.pilot, U = PANES.gun, ch = chipsFor(), s = G.world.player, heavy = !!(s && s.tech && s.tech.heavy);
  P.seat = o.helm; U.seat = o.weapons;
  P.dev = G.bot || o.helm < 0 ? null : G.devs[o.helm]; U.dev = G.bot || o.weapons < 0 ? null : G.devs[o.weapons];
  const both = o.helm === o.weapons;
  U.free = U.dev === 'kb2' && both; U.mouse = view3.mouse && !!U.dev;
  U.sight = U.dev && heavy ? ch('sub') : null; U.fire = U.dev ? ch('fire') : null; U.heavy = U.dev && heavy ? ch('heavy') : null;
  U.aim = !U.dev ? null : AIM_CHIPS[U.dev === 'pad' && !both ? 'pad1' : U.free ? 'kb2f' : U.dev];
  return PANES;
}
// The system's arrow would sit on top of the crosshair, so it hides while it is the crosshair.
let arrow = '';
function pointer(w) {
  const m = input.mouse, r = rig.gun.rect;
  const hide = !!w.fp && view3.mouse && !G.bot && !G.warpOpen && canStepNow() && m.x >= r.x && m.x <= r.x + r.w && m.y >= r.y && m.y <= r.y + r.h;
  const c = hide ? 'none' : '';
  if (c !== arrow) { arrow = c; hudCv.style.cursor = c; }
}

function safeHint(w) { try { return crewHint(w); } catch (e) { report('crewHint', e); return null; } } // the mission's, or how to explore a wild world

function playFrame(dt, rdt) {
  const w = G.world;
  // a controller dropped out: pause so nobody flies into the sun (v1), and offer to carry on without it
  let lost = null;
  for (const p of G.players) if (p.device && p.device.connected === false) { lost = p.device; break; }
  if (lost && !G.paused && !G.bot && !G.crewOpen) openPause();
  G.lostName = lost ? SWAP.devName(lost) : null;
  if (w.dialog && G.warpOpen) G.warpOpen = false;

  let hint = safeHint(w);
  const simDt = G.bot ? botFrame(w, rdt) : crewFrame(w, dt, hint);
  drain(w);
  if (G.quit) { const q = G.quit; G.quit = null; quitToTitle(q === 'wipe'); return; }
  if (G.mode !== 'play' || G.world !== w) return;
  if (!G.bot) idleDevices(dt);
  if (G.cardsDue && !w.dialog && !G.paused && !G.crewOpen && G.roleCardsT <= 0) showCards(false);
  guardOnChange(w);
  if (G.nudgeT > 0) G.nudgeT -= dt;

  // the one camera (70 3.0): look-ahead from the gunner's stick (never the mouse), zoom from the fight
  hint = safeHint(w);
  const fxDt = G.paused ? 0 : Math.max(dt, simDt);
  const c = G.lastControls, lean = c && (G.bot || !mouseGunner());
  cam.aimX = lean ? c.weapons.ax || 0 : 0; cam.aimY = lean ? c.weapons.ay || 0 : 0;
  cam.update(w, hint, fxDt, hud.k, hud.Wu, hud.Hu);
  screenfx.cameraOffsets(OFF);
  scene.applyCamera(cam, OFF);
  if (w.fp) { // 3D mode: one pane per viewport (fpcams.js) instead of the shared view
    if (G.bot) stepView3(view3, w, null, dt);
    else if (!view3.set && w.player) { recentre(view3, w.player); view3.sight = 'gun'; view3.cf.yaw = view3.yaw; view3.cf.pitch = 0; } // the role cards hold the first step back
    scene.sync(w, simDt, fxDt, rig.cull);
    scene.cam = cam;
    rig.layout(hud.rects.free);
    scene.renderViews(rig.frame(w, view3));
    FR.views = rig.views; FR.panes = panes();
  } else {
    scene.sync(w, simDt, fxDt);
    scene.render();
    FR.views = FR.panes = null;
  }
  pointer(w);

  VIEW.x = cam.focus.x; VIEW.y = cam.focus.y; VIEW.halfW = hud.Wu / Math.max(0.1, cam.ppu) / 2;
  router.frame(w, dt, VIEW, G.paused || G.crewOpen || G.roleCardsT > 0 ? 'paused' : 'play');

  FR.w = w; FR.dt = G.paused ? 0 : dt; FR.time = G.time; // dt 0 freezes every HUD timer under the pause menu
  FR.hint = hint; FR.canHail = safeBool(canHail, w);
  FR.chips = chipsFor(); FR.hold = G.bot ? null : G.hold; FR.toast = G.toastT > 0 ? G.toast : null;
  hud.draw(FR);
  screens(w, Math.min(0.25, rdt)); // the screens run on real time: role cards and countdowns last what they say
}
const safeBool = (f, w) => { try { return !!f(w); } catch { return false; } };
// The release guard (70 1.2): whenever a dialog, the pause menu, the swap screen or the role cards open or close,
// every button still down is ignored until it has been released once (the A that closed a menu never fires or hails).
const modalBits = (w) => (w.dialog ? 1 : 0) | (G.paused ? 2 : 0) | (G.crewOpen ? 4 : 0) | (G.roleCardsT > 0 ? 8 : 0);
function guardOnChange(w) {
  const b = modalBits(w);
  if (b !== G.modal) { G.modal = b; input.guard(); }
}

const PV = { on: false, can: false, offer: false }; // the pause menu's View row
// The screens over the HUD (70 3.1 "then any full-screen screen"), and the preview window they ask for.
function screens(w, dt) {
  G.preview = null;
  if (w.dialog) {
    // under the swap screen or the pause menu (a lost controller, the window hidden) the dialog reads no input
    DLG.frozen = G.crewOpen || G.paused; DLG.chips = G.chips; DLG.reminders = G.opts.reminders !== false;
    const r = menus.dialog(w, input, G.players, dt, G.time, DLG);
    G.preview = menus.preview;
    if (r === 'crew' && !G.crewOpen && !G.paused) openSwap('planet');
  }
  if (G.crewOpen && G.swapNode) {
    if (menus.picker(G.swapNode, input, dt)) closeSwap();
  } else if (G.paused && !G.pauseFresh && input.menu(input.joined(G.players, JOINED)).crew) {
    openSwap('pause'); // the swap button works in the pause menu too (70 2.1)
  } else if (G.paused) {
    PV.on = G.view === '3d'; PV.can = G.players.length >= 2 || G.force3; PV.offer = G.offer3;
    const a = menus.pause(input, G.players, G.opts, G.pauseFresh, G.lostName, w, dt, PV);
    G.pauseFresh = false;
    switch (a) {
      case 'resume': G.paused = false; G.offer3 = false; break; // offered once: the next pause opens on Resume again
      case 'swap': openSwap('pause'); break;
      case 'view': { // then the cards say who sits where: the windows, and maybe the stations, have changed hands
        const v = G.view === '3d' ? 'classic' : '3d';
        chooseView(v); setView(v); G.toastT = 0;
        G.paused = false;
        if (w.dialog) G.cardsDue = true; else showCards(false);
        break;
      }
      case 'music': G.opts.music = (G.opts.music + 1) % 4; applyMusic(); break;
      case 'hints': G.opts.hints = !G.opts.hints; break;
      case 'reminders': G.opts.reminders = !G.opts.reminders; break;
      case 'full': toggleFullscreen(); break;
      case 'quit': quitToTitle(false); return;
      case 'drop': dropLost(); break;
      default: break;
    }
  } else if (G.warpOpen && !w.dialog) {
    const p = helmPlayer();
    if (!p || menus.warpMap(w, p, input, G.time, G.warpFresh)) closeWarp();
    G.warpFresh = false;
  }
  if (G.roleCardsT > 0 && G.roleCards && !G.paused) { // under the pause menu they wait, unseen
    G.roleCardsT = SWAP.tickRoleCards(G.roleCards, dt);
    menus.roleCards(G.roleCards);
    if (G.roleCardsT <= 0) G.roleCards = null;
  }
  if (G.mode === 'play' && G.world === w) guardOnChange(w);
  if (G.preview && G.preview.opts) { spinPreview(G.preview.rect, dt); scene.renderPreview(G.preview.rect, G.preview.opts); } else DRAG.on = false;
}

// The preview's hand spin (50 §10): a seated pad's right stick turns it, or a mouse drag across the window.
const DRAG = { on: false, x: 0 };
function spinPreview(r, dt) {
  if (G.crewOpen) return;
  let dx = 0;
  for (const p of G.players) { const d = p.device; if (d && d.type === 'pad' && d.connected !== false) dx += d.rx || 0; }
  if (dx) scene.nudgePreview(clamp(dx, -1, 1) * dt * 3);
  const m = input.mouse;
  if (!m.down) { DRAG.on = false; return; }
  if (!DRAG.on) { DRAG.on = !!r && m.x >= r.x && m.x <= r.x + r.w && m.y >= r.y && m.y <= r.y + r.h; DRAG.x = m.x; return; }
  if (m.x !== DRAG.x) { scene.nudgePreview((m.x - DRAG.x) * 0.012); DRAG.x = m.x; }
}

// An idle controller (70 2.5): any button shows the rail toast (4 s, at most once every 20 s per device), and its
// swap button opens the swap screen with the first free bench slot pulsing.
function idleDevices(dt) {
  if (G.toastT > 0) G.toastT -= dt;
  if (!canStepNow()) return;
  const L = input.list;
  for (let i = 0; i < L.length; i++) {
    const d = L[i];
    if (d.connected === false || !d.touched || isSeated(d)) continue;
    if (d.menu.crew && G.players.length < 3) { openSwap('flight', d); return; }
    const t = G.toastSeen.get(d.id);
    if (t !== undefined && G.time - t < 20) continue;
    G.toastSeen.set(d.id, G.time);
    showToast({ text: 'New controller! Press', chip: SWAP_CHIP[devType(d)], post: 'to join the crew.' }, 4);
  }
}

// The title: the demo world (autopilot, no saves) under an orbiting camera, the station picker on top.
function titleFrame(dt, rdt) {
  const w = G.demo;
  let simDt = 0;
  if (w) {
    G.demoAcc += dt;
    let n = 0;
    while (G.demoAcc >= DT && n < 2) {
      G.demoAcc -= DT; n++;
      try {
        const c = autopilotStep(w, G.demoBot, DT);
        if (w.dialog) { if (++G.demoSpin > 300) { w.dialog = null; G.demoSpin = 0; } continue; }
        G.demoSpin = 0;
        simStep(w, c, DT); simDt += DT;
      } catch (e) { report('demo', e); simStep(w, null, DT); simDt += DT; }
    }
    if (n >= 2) G.demoAcc = 0;
    for (let i = 0; i < w.events.length; i++) scene.event(w.events[i]);
    w.events.length = 0;
    const s = w.player;
    if (s) { const k = 1 - Math.exp(-2 * dt); cam.focus.x += (s.x - cam.focus.x) * k; cam.focus.y += (s.y - cam.focus.y) * k; }
  }
  cam.orbit = G.time * 0.07 + 1.2;
  cam.h = 760; cam.k = hud.k; cam.ppu = hud.Hu / (VIEW_K * cam.h); cam.pxPerUnit = cam.ppu * hud.k;
  scene.applyCamera(cam, null);
  scene.sync(w, simDt, dt);
  scene.render();
  router.frame(null, dt, null, 'title');
  hud.begin();
  if (arrow) { arrow = ''; hudCv.style.cursor = ''; }
  if (!G.titleNode) openTitle();
  menus.picker(G.titleNode, input, Math.min(0.25, rdt));
  if (G.launch) { const L = G.launch; G.launch = null; startGame(L.kind, L.origin, L.view); }
}

// ?gallery=<mode> (gallery.js owns the modes)
function startGallery() {
  G.mode = 'gallery';
  scene.galleryMode();
  import('./render/gallery.js').then((m) => {
    if (typeof m.runGallery !== 'function') throw new Error('gallery.js has no runGallery');
    G.gallery = m.runGallery(scene, hud, audio, params);
  }).catch((e) => { G.galleryError = String((e && e.message) || e).slice(0, 160); console.warn('gallery:', e); });
}
function galleryFrame(dt) {
  if (G.gallery) {
    try { G.gallery.frame(dt); return; } catch (e) {
      G.galleryError = String((e && e.message) || e).slice(0, 160);
      console.warn('gallery:', e);
      try { G.gallery.dispose(); } catch { /* already broken */ }
      G.gallery = null;
    }
  }
  hud.begin();
  scene.renderer.clear();
  hud.outlined(G.galleryError ? 'The gallery is not ready yet.' : 'Loading the gallery...', hud.W / 2, hud.H / 2 - 12 * hud.k, 24, '#ffd34d');
  if (G.galleryError) hud.outlined(G.galleryError, hud.W / 2, hud.H / 2 + 22 * hud.k, 13, '#b9c7ee');
}

// ?stats=1: frames, draw calls, triangles, zoom and quality in a corner (also on the title), and the effect pools' fill
// (scene.poolStats allocates, so it is read once a second and the line cached).
const STATS = params.get('stats') === '1', POOL = { t: -9, line: '' };
const POOL_KEYS = [['P+', 'P+'], ['P~', 'P~'], ['Q+ over', 'Q+'], ['Q+ under', 'Qu'], ['Q~', 'Q~'], ['ribbons', 'rib'], ['debris', 'deb'], ['domes', 'dome'], ['bolts', 'bolt']];
function poolLine() {
  if (G.time - POOL.t < 1) return POOL.line;
  POOL.t = G.time;
  try {
    const f = scene.poolStats();
    let line = 'pools', skip = 0;
    for (const [k, nm] of POOL_KEYS) { const v = f[k]; if (v) { line += ` · ${nm} ${v[0] | 0}/${v[1]}`; skip += v[2] | 0; } }
    POOL.line = skip ? `${line} · skipped ${skip}` : line;
  } catch (e) { POOL.line = ''; }
  return POOL.line;
}
function statsFrame() {
  const st = scene.stats();
  G.stats.drawCalls = st.drawCalls; G.stats.tris = st.tris; G.stats.quality = st.quality || 0;
  if (!STATS || G.mode === 'gallery') return;
  const c = hud.ctx;
  c.setTransform(hud.dpr || 1, 0, 0, hud.dpr || 1, 0, 0);
  hud.text(`${Math.round(G.stats.fps)} fps · ${st.drawCalls} draws · ${Math.round(st.tris / 1000)}k tris · ppu ${cam.ppu.toFixed(2)} · q${st.quality || 0}`,
    hud.W - 10 * hud.k, hud.H - 48 * hud.k, 11, '#8dffa8', 'right', 700);
  const pl = poolLine();
  if (pl) hud.text(pl, hud.W - 10 * hud.k, hud.H - 34 * hud.k, 11, '#8dffa8', 'right', 700);
}

// ---------------------------------------------------------------- boot and the loop

function resize() {
  const w = window.innerWidth, h = window.innerHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  scene.resize(w, h, dpr); hud.resize(w, h, dpr);
}
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => { if (document.hidden && G.mode === 'play' && !G.bot && G.world) openPause(); });
resize();

function startAudio() {
  const was = audio.ctx;
  try { audio.start(); } catch (e) { report('audio', e); return; }
  if (!was && audio.ctx) applyMusic();
}

if (params.get('gallery')) startGallery();
else {
  setSave(readSave());
  G.wish = params.get('view') === 'classic' ? 'classic' : readView();
  const auto = params.get('auto'), scen = params.get('scenario');
  if (auto || scen) {
    const n = auto ? clamp(Math.round(Number(auto)) || 1, 1, 3) : 0;
    for (let i = 0; i < n; i++) joinDevice(botDevice(i), true); // the lobby deal: one each with three
    if (!n) joinDevice(input.kb1, true); // a scenario without the bot: one keyboard captain
    G.origin = params.get('origin') === 'pirates' ? 'pirates' : 'adventurers';
    if (n) {
      G.bot = makeAutopilot({ skill: params.get('skill') || 'ok', seed: num('seed', 3) || 3, loyal: params.get('loyal') || null });
      G.speed = clamp(num('speed', 1), 0.25, 8);
    }
    if (scen) startScenario(scen); else startGame('new', G.origin);
  } else openTitle();
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const rdt = Math.max(0, (now - last) / 1000);
  const dt = Math.min(0.05, rdt);
  last = now;
  G.time += dt; G.frame++;
  if (rdt > 0) G.stats.fps += (Math.min(240, 1 / rdt) - G.stats.fps) * 0.05;
  input.poll(dt);
  if (input.anyKey) { input.anyKey = false; startAudio(); }
  try {
    if (G.mode === 'gallery') { galleryFrame(dt); return; }
    if (G.mode === 'title') titleFrame(dt, rdt);
    else if (G.world) playFrame(dt, rdt);
  } catch (e) { report(G.mode, e); }
  statsFrame();
}
requestAnimationFrame(frame);
