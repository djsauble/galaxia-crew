// Galaxia Crew: boot, mode router (title, play, gallery), the frame loop, event fan-out, saves, debug parameters.
import { Input, crewControls } from './input.js';
import { makeLoop } from './loop.js';
import { readSave, writeSave, wipeSave, plantSave, addTrophy } from './storage.js';
import { GameAudio } from './audio.js';
import { Scene3D } from './render/scene.js';
import { Hud } from './render/hud.js';
import { Menus } from './ui/menus.js';
import { DT, newWorld, newGame, simStep } from './sim/game.js';
import { startCampaign, hail, canHail } from './sim/campaign.js';
import { isThreat } from './sim/core.js';
import { missionHint } from './sim/missions.js';
import { tipsNote } from './sim/tips.js';
import { makeAutopilot, autopilotStep } from './sim/autopilot.js';
import { buildScenario } from './sim/scenarios.js';

const ROLE_SPLIT = { 1: [['helm', 'weapons', 'eng']], 2: [['helm', 'weapons'], ['eng']], 3: [['helm'], ['weapons'], ['eng']] };
const glCv = document.getElementById('gl'), hudCv = document.getElementById('hud');
const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) && Number.isFinite(Number(params.get(k))) ? Number(params.get(k)) : d);

let scene;
try { scene = new Scene3D(glCv); } catch (e) { document.getElementById('fail').style.display = 'flex'; throw e; }
const hud = new Hud(hudCv);
const audio = new GameAudio();
const menus = new Menus(hud, audio);
const input = new Input(hudCv);
const loop = makeLoop(DT);

const G = {
  mode: 'lobby', players: [], world: null, paused: false, pauseFresh: false, warpOpen: false, crewOpen: false, roleCardsT: 0,
  time: 0, acc: 0, shake: 0, flash: 0, combatT: 0,
  opts: { music: 2, hints: true, reminders: true }, bot: null, speed: 1, spin: 0, noSave: false, quit: false, lostName: null,
  loop, cam: null, gallery: null, galleryError: null,
  stats: { fps: 60, drawCalls: 0, tris: 0, steps: 0, events: {}, mine: {} },
  lobby: { players: [], origin: 'adventurers', save: null, t: 0, audioHint: true, join: joinDevice, leave: leaveDevice },
};
G.lobby.players = G.players;
window.__game = G; // handy for debugging and the smoke scripts
G.api = {
  simStep, hail, startGame: (k) => startGame(k), joinDevice, openSwap: () => swapStations(),
  loadFixture: (str) => { plantSave(str); G.lobby.save = readSave(); return !!G.lobby.save; },
};

// ---------------------------------------------------------------- saves

function save() {
  const w = G.world;
  if (!w || !w.c || G.bot || G.noSave) return;
  writeSave(w.c);
}

// ---------------------------------------------------------------- seats (v1 rotate until the swap screen lands)

function assignRoles() {
  const split = ROLE_SPLIT[G.players.length] || [];
  G.players.forEach((p, i) => { p.roles = split[i]; p.idx = i; p.crewSize = G.players.length; });
  input.kb2Active = G.players.some((p) => p.device.type === 'kb2');
}
function joinDevice(d) {
  if (typeof d === 'string') d = input.devices.get(d);
  if (!d || G.players.length >= 3 || G.players.some((p) => p.device === d)) return false;
  G.players.push({ device: d, roles: [], idx: 0, crewSize: 1, rect: { x: 0, y: 0, w: 1, h: 1 }, view: { x: 0, y: 0, w: 1, h: 1, cam: { tx: 0, ty: 0, height: 1200 } }, cx: null, cy: null });
  assignRoles();
  return true;
}
function leaveDevice(d) {
  const i = G.players.findIndex((p) => p.device === d);
  if (i >= 0) G.players.splice(i, 1);
  assignRoles();
}
function swapStations() {
  if (G.players.length > 1) { G.players.push(G.players.shift()); assignRoles(); for (const p of G.players) p.cx = null; hud.say('Stations swapped! Check your new controls.', 'good'); }
  else hud.say('Plug in a controller or grab the other keyboard to add a player!', 'info');
}
const fakePad = (i) => ({ id: 'bot' + i, type: 'pad', name: 'Bot ' + (i + 1), connected: true, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0,
  b: {}, p: {}, hf: {}, hp: {}, flick: {}, menu: {}, guard() {} });

// ---------------------------------------------------------------- worlds

let demo = null;
function demoWorld() {
  const w = newWorld(7);
  newGame(w, 'adventurers');
  w.c.encT = 1e9;
  return w;
}
const demoView = { x: 0, y: 0, w: 1, h: 1, cam: { tx: 0, ty: 0, height: 700, orbit: 0 } };

function seedOf() { return num('seed', 0) || (Date.now() % 100000); }

function begin(w) {
  G.world = w; G.mode = 'play'; G.paused = false; G.warpOpen = false; G.acc = 0; G.spin = 0;
  for (const p of G.players) p.cx = null;
  hud.msgs.length = 0;
  loop.reset();
  input.guard();
}

function startGame(kind) {
  const w = newWorld(seedOf());
  if (kind === 'continue' && G.lobby.save) startCampaign(w, G.lobby.save); else newGame(w, G.lobby.origin);
  begin(w);
  const c = w.c, done = c.missionsDone ?? c.questsDone ?? 0;
  hud.say(done === 0 && !c.mission && !c.quest ? 'Welcome aboard! Fly to the planet and hail it to find a mission.' : 'Welcome back, crew!', 'quest');
  save();
}

// ?scenario=raid|finale|range|tpl with level, kit, cls, tpl (90 8.9). Never saves.
const SCENARIO_KEYS = ['level', 'kit', 'cls', 'tpl', 'fleet', 'tech', 'mk', 'item', 'hull'];
function startScenario(kind) {
  const seed = seedOf();
  const w = newWorld(seed);
  const opts = { kind, seed };
  for (const k of SCENARIO_KEYS) if (params.has(k)) opts[k] = params.get(k); // scenarios.js reads strings and owns the defaults
  const origin = params.get('origin'); // an unknown origin would throw before the frame loop starts
  newGame(w, origin === 'pirates' || origin === 'adventurers' ? origin : opts.kit === 'pirates' ? 'pirates' : 'adventurers');
  let info = null, note = null;
  try { info = buildScenario(w, opts); } catch (e) { console.warn('scenario:', e); }
  if (!info) note = `Scenario "${kind}" is not ready yet. Here is a normal game instead.`;
  G.noSave = true;
  begin(w);
  const lv = info && (info.kind === 'finale' ? `class ${info.cls}` : `level ${info.level}`);
  hud.say(note || `Scenario: ${kind}${lv ? ` (${lv})` : ''}. Good luck, crew!`, note ? 'warn' : 'quest');
}

function quitToTitle(wipe) {
  if (wipe) wipeSave(); else save();
  G.mode = 'lobby'; G.world = null; G.paused = false; G.bot = null; G.noSave = false; G.warpOpen = false;
  G.lobby.save = readSave();
  demo = demoWorld();
  loop.reset();
  input.guard();
}

// ---------------------------------------------------------------- layout + cameras (v1 views until the one camera lands)

function layout() {
  const W = hud.W, H = hud.H, k = hud.k;
  const top = Math.round(30 * k);
  G.topH = top;
  const n = G.players.length || 1;
  const widths = n === 1 ? [1] : n === 2 ? [0.64, 0.36] : [0.345, 0.345, 0.31];
  let x = 0;
  const list = G.players.length ? G.players : [G.ghost || (G.ghost = { device: { type: 'pad', connected: true }, roles: ['helm', 'weapons', 'eng'], idx: 0, crewSize: 1, rect: {}, view: { cam: { tx: 0, ty: 0, height: 1200 } }, cx: null })];
  list.forEach((p, i) => {
    const w = Math.round(W * widths[i]);
    p.rect = { x, y: top, w: i === n - 1 ? W - x : w, h: H - top };
    const engOnly = p.roles.length === 1 && p.roles[0] === 'eng';
    Object.assign(p.view, { x: p.rect.x, y: top, w: p.rect.w, h: engOnly ? Math.round(p.rect.h * 0.25) : p.rect.h });
    x += w;
  });
  return list;
}

const TAN = Math.tan((46 / 2) * Math.PI / 180);
function updateCameras(w, views, dt) {
  const s = w.player;
  for (const p of views) {
    const V = p.view, cam = V.cam;
    const helm = p.roles.includes('helm'), guns = p.roles.includes('weapons');
    const aspect = V.w / V.h;
    if (!helm && !guns) {
      cam.orbit = G.time * 0.22; cam.tx = s.x; cam.ty = s.y; cam.height = 70 + s.radius * 2.6; cam.shake = 0;
      continue;
    }
    cam.orbit = null;
    let tx = s.x, ty = s.y;
    const half = helm && guns ? 640 : helm ? 720 : 520;
    if (helm) { tx += Math.max(-420, Math.min(420, s.vx * 0.6)); ty += Math.max(-300, Math.min(300, s.vy * 0.5)); }
    if (guns) {
      const a = s.rawAim ?? s.a;
      const lead = helm ? 90 : 230;
      tx += Math.cos(a) * lead; ty += Math.sin(a) * lead;
      if (w.lock) { tx += (w.lock.x - s.x) * 0.22; ty += (w.lock.y - s.y) * 0.22; }
    }
    if (p.cx == null) { p.cx = tx; p.cy = ty; }
    const sm = Math.min(1, dt * 4);
    p.cx += (tx - p.cx) * sm; p.cy += (ty - p.cy) * sm;
    cam.tx = p.cx; cam.ty = p.cy;
    const height = Math.max(850, Math.min(2500, half / (TAN * aspect))) * (1 + Math.max(0, (s.radius - 26) / 26) * 0.35);
    cam.height = cam.height ? cam.height + (height - cam.height) * Math.min(1, dt * 3) : height;
    cam.shake = G.shake;
  }
}

function mouseAim(pl) {
  const s = G.world && G.world.player;
  if (!s || !pl.view || !pl.view.camera) return null;
  const p = scene.unproject(pl.view, input.mouse.x, input.mouse.y);
  if (!p) return null;
  const dx = p.x - s.x, dy = p.y - s.y, d = Math.hypot(dx, dy);
  return d > 10 ? { x: dx / d, y: dy / d } : null;
}

// ---------------------------------------------------------------- events

const UI_SFX = { move: 'move', pipUp: 'pipUp', pipDown: 'pipDown', cell: 'cell', sub: 'swap', pick: 'move', coin: 'coin', deny: 'deny',
  accept: 'accept', hail: 'hail', transmission: 'transmission', alarm: 'alarm', scan: 'scan', swap: 'swap' };
const SHOT_SFX = { plasma: 'plasma', bubble: 'decoy', storm: 'shieldMode', scrap: 'bump' };
const MANEUVER_SFX = { blink: 'scan', boing: 'bump', ramspeed: 'ramStart', afterburn: 'ramStart' };

function handleEvents(w) {
  const s = w.player;
  const vol = (x, y) => (s && Number.isFinite(x) ? Math.max(0, 1 - Math.hypot(x - s.x, y - s.y) / 1900) : 0.5);
  const ev0 = G.stats.events, mine = G.stats.mine;
  for (const ev of w.events) {
    ev0[ev.type] = (ev0[ev.type] || 0) + 1;
    if (ev.player) mine[ev.type] = (mine[ev.type] || 0) + 1;
    scene.event(ev);
    hud.event(ev, w);
    switch (ev.type) {
      case 'shot':
        if (ev.on === false || ev.wid === 'disint') break; // the beam hum is a loop (setBeam)
        audio.sfx(ev.player ? SHOT_SFX[ev.wid] || 'plasma' : 'eplasma', ev.player ? (ev.wid === 'scrap' ? 0.6 : 1) : vol(ev.x, ev.y));
        break;
      case 'heavy': audio.sfx('missile', ev.player ? 1 : vol(ev.x, ev.y) * 0.7); break;
      case 'hit':
        if (ev.player) { audio.sfx('hit'); G.shake = Math.min(26, G.shake + 4 + (ev.dmg || 0) * 0.6); rumbleAll(0.5, 120); } else audio.sfx('ehit', vol(ev.x, ev.y));
        break;
      case 'shield': if (ev.player) audio.sfx('shield', 0.8); break;
      case 'arcDown': if (ev.player) audio.sfx('shieldMode', 0.8); break;
      case 'boom':
        audio.sfx(ev.size > 20 && !ev.small ? 'boom' : 'boomS', Math.max(0.15, vol(ev.x, ev.y)));
        if (ev.size > 20) G.shake = Math.min(30, G.shake + vol(ev.x, ev.y) * ev.size * 0.4);
        if (ev.player) { audio.sfx('dead'); G.shake = 40; rumbleAll(1, 600); }
        break;
      case 'kegBoom': case 'mineBoom': case 'implode':
        audio.sfx(ev.type === 'implode' ? 'boom' : 'boomS', Math.max(0.2, vol(ev.x, ev.y)));
        G.shake = Math.min(24, G.shake + vol(ev.x, ev.y) * 10);
        break;
      case 'rocketPop': if (ev.hit) audio.sfx('ehit', vol(ev.x, ev.y)); break;
      case 'bubblePop': audio.sfx('decoy', vol(ev.x, ev.y) * 0.5); break;
      case 'wellOpen': audio.sfx('scan', vol(ev.x, ev.y)); break;
      case 'chain': audio.sfx('shieldMode', ev.player ? 0.8 : 0.4); break;
      case 'ram': audio.sfx('ram', ev.player || ev.byPlayer ? 1 : vol(ev.x, ev.y)); if (ev.player || ev.byPlayer) { G.shake = 26; rumbleAll(1, 300); } break;
      case 'collision': case 'crash': case 'bonk':
        if (ev.player || ev.ship === s || ev.a === s || ev.b === s) { audio.sfx('bump'); G.shake = Math.min(20, G.shake + (ev.hard ? 14 : 5)); }
        break;
      case 'telegraph': if (ev.kind === 'ram') audio.sfx('ramStart', vol(ev.x, ev.y) * 0.6); break;
      case 'maneuver': audio.sfx(MANEUVER_SFX[ev.id] || 'ramStart', ev.player ? 1 : vol(ev.x, ev.y) * 0.6); break;
      case 'gadget': audio.sfx('cell', ev.player ? 0.8 : vol(ev.x ?? s.x, ev.y ?? s.y) * 0.5); break;
      case 'focus': if (ev.player) audio.sfx('shieldMode', 0.6); break;
      case 'ready': if (ev.player !== false) audio.sfx('pipUp', 0.5); break;
      case 'denied': if (ev.player !== false) audio.sfx('deny', 0.7); break;
      case 'station': if (ev.player) audio.sfx(ev.off ? 'stationOff' : 'stationOn'); break;
      case 'ui': if (UI_SFX[ev.name]) audio.sfx(UI_SFX[ev.name]); break;
      case 'questDone': case 'missionDone': audio.sfx('questDone'); break;
      case 'warp': audio.sfx('warp'); G.flash = 0.9; for (const p of G.players) p.cx = null; break;
      case 'respawn': for (const p of G.players) p.cx = null; G.flash = 0.6; break;
      case 'save': save(); break;
      case 'newGame': G.quit = true; break;
      case 'trophy': addTrophy(ev.faction); break;
      case 'openCrew': swapStations(); break;
      default: break;
    }
  }
  w.events.length = 0;
}

function rumbleAll(strength, ms) {
  if (G.bot) return;
  for (const p of G.players) input.rumble(p.device, strength, ms);
}

function pickMood(w) {
  const s = w.player;
  if (w.dialog) return w.dialog.incoming ? 'combat' : w.dialog.id === 'victory' ? 'title' : 'dock';
  let near = false, boss = false;
  for (const o of w.ships) {
    if (!isThreat(o)) continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d < 1900) near = true;
    if (o.boss && d < 2800) boss = true;
  }
  if (near || boss) G.combatT = 5;
  if (boss) return 'boss';
  return G.combatT > 0 ? 'combat' : 'explore';
}

function beamOn(w) {
  const B = w.beams, n = B ? (B.n ?? B.length) : 0;
  for (let i = 0; i < n; i++) if (B[i] && B[i].player) return true;
  return false;
}

// ---------------------------------------------------------------- stepping

// The crew's frame: controls through the press latch, action flags (90 5.2), then fixed steps.
function crewFrame(w, dt, hint) {
  const s = w.player;
  const modal = !!w.dialog || G.paused;
  if (!modal) {
    const helmOwner = G.players.find((p) => p.roles.includes('helm'));
    const pl = G.warpOpen && helmOwner ? G.players.filter((p) => p !== helmOwner) : G.players; // the map owns the helm's device
    const { c, act, hold } = crewControls(pl, mouseAim, !!(hint && hint.holdFire));
    G.hold = hold; // hold rings for the HUD (the object is reused by crewControls)
    if (input.global.esc || input.global.p) act.pause = true;
    if (input.global.tab) act.crew = true;
    if (helmOwner && G.warpOpen && helmOwner.device.p && helmOwner.device.p.start) act.pause = true;
    if (act.pause) { G.paused = true; G.pauseFresh = true; menus.pauseSel = 0; audio.sfx('ok'); loop.clearPresses(); }
    else if (act.crew) swapStations();
    if (!G.paused) {
      if (act.warp && s.alive && helmOwner) {
        G.warpOpen = !G.warpOpen; audio.sfx('swap');
        if (G.warpOpen) { tipsNote(w, 'warpMap'); G.warpFresh = true; } else input.guard();
      } else if (act.hail && !G.warpOpen && canHail(w)) { hail(w); loop.clearPresses(); }
      loop.feed(c);
    }
  }
  loop.run(dt, (c) => simStep(w, c, DT), () => !w.dialog && !G.paused, false);
  if (w.dialog) loop.clearPresses();
}

// ?auto: the autopilot drives every seat (dialogs, shopping, missions; 90 D27). No latch, no hit-stop, no saves.
function botFrame(w, dt) {
  if (G.paused) { G.acc = 0; return; }
  if (input.global.esc || input.global.p) { G.paused = true; G.pauseFresh = true; menus.pauseSel = 0; return; }
  G.acc += dt * G.speed; // dt is the real frame time (to 0.15 s), so a slow machine still sees the bot in real time
  const cap = Math.ceil(9 * G.speed);
  let n = 0;
  while (G.acc >= DT && n < cap) {
    G.acc -= DT; n++;
    const c = autopilotStep(w, G.bot, DT);
    if (w.dialog) { // the autopilot could not close it this step; never stall forever
      if (++G.spin > 600) { console.warn(`autopilot: closing a stuck dialog (${w.dialog.id})`); w.dialog = null; G.spin = 0; }
      continue;
    }
    G.spin = 0;
    if (c) simStep(w, c, DT);
  }
  if (n >= cap) G.acc = 0;
  G.stats.steps += n;
}

// ---------------------------------------------------------------- gallery (?gallery=<mode>, gallery.js owns the modes)

function startGallery() {
  G.mode = 'gallery';
  scene.galleryMode(); // the gallery draws with the renderer on its own: full canvas, no scissor, per-render stats
  import('./render/gallery.js').then((m) => {
    if (typeof m.runGallery !== 'function') throw new Error('gallery.js has no runGallery yet');
    G.gallery = m.runGallery(scene, hud, audio, params);
  }).catch((e) => {
    G.galleryError = String((e && e.message) || e).slice(0, 160);
    console.warn('gallery:', e);
  });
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
  const k = hud.k;
  hud.outlined(G.galleryError ? 'The gallery is not ready yet.' : 'Loading the gallery...', hud.W / 2, hud.H / 2 - 12 * k, 24, '#ffd34d');
  if (G.galleryError) hud.outlined(G.galleryError, hud.W / 2, hud.H / 2 + 22 * k, 13, '#b9c7ee');
}

// ---------------------------------------------------------------- main loop

function resize() {
  const w = window.innerWidth, h = window.innerHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  scene.resize(w, h, dpr); hud.resize(w, h, dpr);
}
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => { if (document.hidden && G.mode === 'play' && !G.bot) { G.paused = true; G.pauseFresh = true; } });
resize();

if (params.get('gallery')) startGallery();
else {
  G.lobby.save = readSave();
  demo = demoWorld();
  const auto = params.get('auto'), scen = params.get('scenario');
  if (auto || scen) {
    const n = auto ? Math.max(1, Math.min(3, Number(auto) || 1)) : 0;
    for (let i = 0; i < n; i++) joinDevice(fakePad(i));
    if (!n) joinDevice(input.kb1); // a scenario without the bot: one keyboard captain
    G.lobby.origin = params.get('origin') === 'pirates' ? 'pirates' : 'adventurers';
    if (n) {
      G.bot = makeAutopilot({ skill: params.get('skill') || 'ok', seed: num('seed', 3) || 3, loyal: params.get('loyal') || null });
      G.speed = Math.max(0.25, Math.min(8, num('speed', 1)));
    }
    if (scen) startScenario(scen); else startGame('new');
  }
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const rdt = Math.max(0, (now - last) / 1000);
  const dt = Math.min(0.05, rdt);
  last = now;
  G.time += dt;
  if (rdt > 0) G.stats.fps += (Math.min(240, 1 / rdt) - G.stats.fps) * 0.05;
  input.poll(dt);
  if (input.anyKey) { audio.start(); input.anyKey = false; G.lobby.audioHint = !(audio.ctx && audio.ctx.state === 'running'); }
  if (G.mode === 'gallery') { galleryFrame(dt); return; }
  hud.update(dt);
  hud.begin();
  scene.beginFrame();

  if (G.mode === 'lobby') {
    simStep(demo, null, dt); demo.events.length = 0; demo.dialog = null;
    const pl = demo.planets[1];
    Object.assign(demoView, { w: hud.W, h: hud.H });
    Object.assign(demoView.cam, { tx: pl.x + 160, ty: pl.y - 120, orbit: G.time * 0.07 + 1.2, height: 760 });
    scene.sync(demo, dt);
    scene.renderView(demoView);
    G.lobby.t = G.time;
    audio.setMood('title'); audio.setThrust(0); audio.setBeam(false);
    const act = menus.lobby(G.lobby, input, dt);
    if (act === 'swap') swapStations();
    else if (act) startGame(act);
    statsFrame();
    return;
  }

  const w = G.world;
  const views = layout();
  // a controller dropped out: pause so nobody flies into the sun
  const lost = G.players.find((p) => !p.device.connected);
  if (lost && !G.paused && !G.bot) { G.paused = true; G.pauseFresh = true; }
  G.lostName = lost ? lost.device.name : null;
  if (w.dialog) G.warpOpen = false;
  const hint = missionHint(w);
  const wasModal = !!w.dialog || G.paused;
  if (G.bot) botFrame(w, Math.min(0.15, rdt)); else crewFrame(w, dt, hint);
  if (!wasModal && (w.dialog || G.paused)) input.guard(); // a hail, transmission or pause opening mid-flight ignores what is still held
  if (!w.dialog && !G.paused) G.combatT -= dt;
  handleEvents(w);
  if (G.quit) { G.quit = false; quitToTitle(true); return; }
  G.shake = Math.max(0, G.shake - dt * 60);
  G.flash = Math.max(0, G.flash - dt * 1.6);
  const s = w.player;
  const frozen = !!w.dialog || G.paused;
  audio.setMood(pickMood(w));
  audio.setThrust(frozen || !s.alive ? 0 : Math.min(1, s.thrusting || 0));
  audio.setBeam(!frozen && beamOn(w));
  if (!frozen && s.alive && s.hp < s.maxHp * 0.3) audio.sfx('lowHull', 0.7);

  updateCameras(w, views, dt);
  scene.sync(w, frozen ? 0 : dt);
  for (const p of views) scene.renderView(p.view);
  const hold = G.bot ? null : G.hold;
  hud.drawGame({ w, players: views, scene, topH: G.topH, time: G.time, flash: G.flash, showHints: G.opts.hints, hint, hold, bot: !!G.bot });

  if (w.dialog) menus.dialog(w, input, G.players, dt, G.time);
  else if (G.paused) {
    const a = menus.pause(input, G.players, G.opts, G.pauseFresh, G.lostName);
    G.pauseFresh = false;
    if (a === 'resume') { G.paused = false; input.guard(); }
    else if (a === 'swap') swapStations();
    else if (a === 'music') { G.opts.music = (G.opts.music + 1) % 4; audio.setMusicVol([0, 0.3, 0.6, 0.95][G.opts.music]); } else if (a === 'hints') G.opts.hints = !G.opts.hints;
    else if (a === 'full') { try { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); } catch { /* not allowed */ } } else if (a === 'quit') quitToTitle();
  } else if (G.warpOpen) {
    const helm = views.find((p) => p.roles.includes('helm'));
    if (!helm || !s.alive || menus.warpMap(w, helm, input, G.time, G.warpFresh)) { G.warpOpen = false; input.guard(); }
    G.warpFresh = false;
  }
  if (wasModal && !w.dialog && !G.paused) input.guard(); // release guard when a dialog or the pause menu closes
  statsFrame();
}

function statsFrame() {
  const st = scene.stats();
  G.stats.drawCalls = st.drawCalls; G.stats.tris = st.tris;
  if (params.get('stats') === '1') {
    const k = hud.k;
    hud.text(`${Math.round(G.stats.fps)} fps · ${st.drawCalls} draws · ${Math.round(st.tris / 1000)}k tris`, hud.W - 10 * k, hud.H - 12 * k, 11, '#8dffa8', 'right', 700);
  }
}
requestAnimationFrame(frame);
