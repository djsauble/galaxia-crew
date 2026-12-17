// Galaxia Crew: boot, game loop, split-screen layout, event routing.
import { Input, crewControls } from './input.js';
import { GameAudio } from './audio.js';
import { Scene3D } from './render/scene.js';
import { Hud } from './render/hud.js';
import { Menus } from './ui/menus.js';
import { createWorld, stepWorld, DT } from './sim/world.js';
import { newCampaign, startCampaign, updateCampaign, hail, serialize, deserialize } from './sim/campaign.js';
import { applyCrew, blankControls } from './sim/crew.js';
import { makeBot, botControls } from './sim/bots.js';

const SAVE_KEY = 'galaxia-crew-save-v1';
const ROLE_SPLIT = { 1: [['helm', 'weapons', 'eng']], 2: [['helm', 'weapons'], ['eng']], 3: [['helm'], ['weapons'], ['eng']] };
const TAN = Math.tan((46 / 2) * Math.PI / 180);

const glCv = document.getElementById('gl'), hudCv = document.getElementById('hud');
const params = new URLSearchParams(location.search);

let scene;
try { scene = new Scene3D(glCv); } catch (e) { document.getElementById('fail').style.display = 'flex'; throw e; }
const hud = new Hud(hudCv);
const audio = new GameAudio();
const menus = new Menus(hud, audio);
const input = new Input(hudCv);

const G = {
  mode: 'lobby', players: [], world: null, paused: false, warpOpen: false,
  time: 0, acc: 0, shake: 0, flash: 0, combatT: 0, mood: 'title',
  opts: { music: 2, hints: true }, bot: null,
  lobby: { players: [], origin: 'adventurers', save: null, t: 0, audioHint: true, join: joinDevice, leave: leaveDevice },
};
G.lobby.players = G.players;
window.__game = G; // handy for debugging and automated tests
G.api = { hail, startGame: (k) => startGame(k), joinDevice };

function loadSave() {
  try { return deserialize(localStorage.getItem(SAVE_KEY) || ''); } catch { return null; }
}
function save() {
  if (!G.world || !G.world.c || G.bot) return;
  try { localStorage.setItem(SAVE_KEY, serialize(G.world.c)); } catch { /* private mode etc */ }
}

function assignRoles() {
  const split = ROLE_SPLIT[G.players.length] || [];
  G.players.forEach((p, i) => { p.roles = split[i]; p.idx = i; });
  input.kb2Active = G.players.some((p) => p.device.type === 'kb2');
}
function joinDevice(d) {
  if (G.players.length >= 3 || G.players.some((p) => p.device === d)) return;
  G.players.push({ device: d, roles: [], idx: 0, rect: { x: 0, y: 0, w: 1, h: 1 }, view: { x: 0, y: 0, w: 1, h: 1, cam: { tx: 0, ty: 0, height: 1200 } }, cx: null, cy: null });
  assignRoles();
}
function leaveDevice(d) {
  const i = G.players.findIndex((p) => p.device === d);
  if (i >= 0) G.players.splice(i, 1);
  assignRoles();
}
function swapStations() {
  if (G.players.length > 1) { G.players.push(G.players.shift()); assignRoles(); }
}

// ---------------------------------------------------------------- worlds

function demoWorld() {
  const w = createWorld(7);
  startCampaign(w, newCampaign('adventurers'));
  w.c.encT = 1e9;
  w.player.power = { guns: 2, engines: 2, shields: 1, radar: 1 };
  return w;
}
let demo = demoWorld();
const demoView = { x: 0, y: 0, w: 1, h: 1, cam: { tx: 0, ty: 0, height: 700, orbit: 0 } };

function startGame(kind) {
  const seed = Number(params.get('seed')) || (Date.now() % 100000);
  const w = createWorld(seed);
  const c = kind === 'continue' && G.lobby.save ? G.lobby.save : newCampaign(G.lobby.origin);
  startCampaign(w, c);
  G.world = w; G.mode = 'play'; G.paused = false; G.warpOpen = false; G.acc = 0;
  for (const p of G.players) { p.cx = null; }
  hud.msgs.length = 0;
  hud.say(c.questsDone === 0 && !c.quest ? 'Welcome aboard! Fly to the planet and hail it to find a mission.' : 'Welcome back, crew!', 'quest');
  save();
}

function quitToTitle(wipe) {
  if (wipe) { try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ } } else save();
  G.mode = 'lobby'; G.world = null; G.paused = false; G.bot = null;
  G.lobby.save = loadSave();
  demo = demoWorld();
}

// ---------------------------------------------------------------- layout + cameras

function layout() {
  const W = hud.W, H = hud.H, k = hud.k;
  const top = Math.round(30 * k);
  G.topH = top;
  const n = G.players.length;
  const widths = n === 1 ? [1] : n === 2 ? [0.64, 0.36] : [0.345, 0.345, 0.31];
  let x = 0;
  G.players.forEach((p, i) => {
    const w = Math.round(W * widths[i]);
    p.rect = { x, y: top, w: i === n - 1 ? W - x : w, h: H - top };
    const engOnly = p.roles.length === 1 && p.roles[0] === 'eng';
    Object.assign(p.view, { x: p.rect.x, y: top, w: p.rect.w, h: engOnly ? Math.round(p.rect.h * 0.25) : p.rect.h });
    x += w;
  });
}

function updateCameras(dt) {
  const w = G.world, s = w.player;
  for (const p of G.players) {
    const V = p.view, cam = V.cam;
    const helm = p.roles.includes('helm'), guns = p.roles.includes('weapons');
    const aspect = V.w / V.h;
    if (!helm && !guns) {
      cam.orbit = G.time * 0.22; cam.tx = s.x; cam.ty = s.y; cam.height = 70 + s.radius * 2.6; cam.shake = 0;
      continue;
    }
    cam.orbit = null;
    let tx = s.x, ty = s.y;
    let half = helm && guns ? 640 : helm ? 720 : 520;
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
    // keep the ship itself on screen even when the camera looks ahead
    cam.tx = p.cx; cam.ty = p.cy;
    const height = Math.max(850, Math.min(2500, half / (TAN * aspect)));
    cam.height = cam.height ? cam.height + (height - cam.height) * Math.min(1, dt * 3) : height;
    cam.shake = G.shake;
  }
}

function mouseAim(pl) {
  const s = G.world.player;
  if (!pl.view.camera) return null;
  const p = scene.unproject(pl.view, input.mouse.x, input.mouse.y);
  if (!p) return null;
  const dx = p.x - s.x, dy = p.y - s.y, d = Math.hypot(dx, dy);
  return d > 10 ? { x: dx / d, y: dy / d } : null;
}

// ---------------------------------------------------------------- events

const UI_SFX = { move: 'move', pipUp: 'pipUp', pipDown: 'pipDown', swap: 'swap', shieldMode: 'shieldMode', cell: 'cell', coin: 'coin', deny: 'deny', accept: 'accept', hail: 'hail', transmission: 'transmission', alarm: 'alarm', scan: 'scan' };

function handleEvents(w) {
  const s = w.player;
  const vol = (x, y) => Math.max(0, 1 - Math.hypot(x - s.x, y - s.y) / 1900);
  for (const ev of w.events) {
    scene.event(ev);
    switch (ev.type) {
      case 'msg': hud.say(ev.text, ev.tone, ev.role); break;
      case 'text': hud.floatText(ev.x, ev.y, ev.str, ev.color); break;
      case 'shot':
        if (ev.wid === 'missile') audio.sfx('missile', ev.player ? 1 : vol(ev.x, ev.y) * 0.7);
        else if (ev.wid === 'decoy') audio.sfx('decoy', ev.player ? 1 : 0.4);
        else audio.sfx(ev.player ? 'plasma' : 'eplasma', ev.player ? 1 : vol(ev.x, ev.y));
        break;
      case 'hit':
        if (ev.player) { audio.sfx('hit'); G.shake = Math.min(26, G.shake + 4 + ev.dmg * 0.6); rumbleAll(0.5, 120); } else audio.sfx('ehit', vol(ev.x, ev.y));
        break;
      case 'shield': if (ev.player) audio.sfx('shield', 0.8); break;
      case 'boom':
        audio.sfx(ev.size > 20 && !ev.small ? 'boom' : 'boomS', Math.max(0.15, vol(ev.x, ev.y)));
        if (ev.size > 20) G.shake = Math.min(30, G.shake + vol(ev.x, ev.y) * ev.size * 0.4);
        if (ev.player) { audio.sfx('dead'); G.shake = 40; rumbleAll(1, 600); }
        break;
      case 'ram': audio.sfx('ram', ev.player ? 1 : vol(ev.x, ev.y)); if (ev.player) { G.shake = 26; rumbleAll(1, 300); } break;
      case 'ramStart': audio.sfx('ramStart', ev.player ? 1 : vol(ev.x, ev.y) * 0.6); if (!ev.player && vol(ev.x, ev.y) > 0.5) hud.say('Enemy is RAMMING! Dodge!', 'warn', 'helm'); break;
      case 'bump': if (ev.player) { audio.sfx('bump'); G.shake = Math.min(20, G.shake + (ev.hard ? 14 : 5)); } break;
      case 'station':
        if (ev.player) {
          const nm = ev.st.kind === 'weapon' ? `WEAPON STATION ${ev.st.slot + 1}` : ev.st.kind.toUpperCase();
          audio.sfx(ev.off ? 'stationOff' : 'stationOn');
          hud.say(ev.off ? `${nm} OFFLINE! Engineer, repair it!` : `${nm} back online.`, ev.off ? 'warn' : 'good');
        }
        break;
      case 'ui': if (UI_SFX[ev.name]) audio.sfx(UI_SFX[ev.name]); break;
      case 'noammo': if (ev.player) { audio.sfx('noammo'); hud.say(`Out of ${ev.kind}s! Buy more at a planet's Stores.`, 'warn', 'weapons'); } break;
      case 'questDone': audio.sfx('questDone'); break;
      case 'warp': audio.sfx('warp'); G.flash = 0.9; for (const p of G.players) p.cx = null; break;
      case 'respawn': for (const p of G.players) p.cx = null; G.flash = 0.6; break;
      case 'save': save(); break;
      case 'newGame': G.quit = true; break;
      default: break;
    }
  }
  w.events.length = 0;
}

function rumbleAll(strength, ms) {
  for (const p of G.players) input.rumble(p.device, strength, ms);
}

function pickMood(w) {
  const s = w.player;
  if (w.dialog) return w.dialog.incoming ? 'combat' : w.dialog.id === 'victory' ? 'title' : 'dock';
  let near = false, boss = false;
  for (const o of w.ships) {
    if (o.team !== 'E' || !o.alive) continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d < 1900) near = true;
    if (o.boss && d < 2800) boss = true;
  }
  if (near || boss) G.combatT = 5;
  if (boss) return 'boss';
  return G.combatT > 0 ? 'combat' : 'explore';
}

// ---------------------------------------------------------------- main loop

function resize() {
  const w = window.innerWidth, h = window.innerHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  scene.resize(w, h, dpr); hud.resize(w, h, dpr);
}
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => { if (document.hidden && G.mode === 'play' && !G.bot) { G.paused = true; G.pauseFresh = true; } });
resize();
G.lobby.save = loadSave();

// automated testing / demo: ?auto=N starts an N-player game flown by the bot crew
if (params.get('auto')) {
  const n = Math.max(1, Math.min(3, Number(params.get('auto'))));
  for (let i = 0; i < n; i++) joinDevice({ id: 'bot' + i, type: 'pad', name: 'Bot ' + (i + 1), connected: true, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, b: {}, p: {}, flick: {}, menu: {} });
  G.lobby.origin = params.get('origin') || 'adventurers';
  G.bot = makeBot(params.get('skill') || 'ok', 3);
  startGame('new');
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  G.time += dt;
  input.poll(dt);
  if (input.anyKey) { audio.start(); input.anyKey = false; G.lobby.audioHint = !(audio.ctx && audio.ctx.state === 'running'); }
  hud.update(dt);
  hud.begin();
  scene.beginFrame();

  if (G.mode === 'lobby') {
    stepWorld(demo, dt); updateCampaign(demo, dt); demo.events.length = 0; demo.dialog = null;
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
    return;
  }

  const w = G.world;
  layout();
  // a controller dropped out: pause so nobody flies into the sun
  const lost = G.players.find((p) => !p.device.connected);
  if (lost && !G.paused && !G.bot) { G.paused = true; G.pauseFresh = true; }
  G.lostName = lost ? lost.device.name : null;
  if (w.dialog) {
    G.warpOpen = false;
  } else if (G.paused) {
    // menu drawn below
  } else {
    let controls, act;
    if (G.bot) { controls = botControls(w, G.bot, dt); act = { pause: false, warp: false, hail: false }; } else ({ c: controls, act } = crewControls(G.players, mouseAim));
    if (act.pause) { G.paused = true; G.pauseFresh = true; menus.pauseSel = 0; audio.sfx('ok'); }
    if (act.warp && w.player.alive) { G.warpOpen = !G.warpOpen; audio.sfx('swap'); }
    if (G.warpOpen) { controls.helm = blankControls().helm; } else if (act.hail) hail(w);
    G.acc += dt;
    let first = true;
    while (G.acc >= DT && !w.dialog) {
      G.acc -= DT;
      applyCrew(w, controls, DT);
      if (first) { // button edges only count once per frame
        first = false;
        Object.assign(controls.weapons, { next: false, prev: false, sub: false });
        Object.assign(controls.eng, { up: false, down: false, left: false, right: false, shield: false, cell: false });
      }
      stepWorld(w, DT);
      updateCampaign(w, DT);
    }
    if (w.dialog) G.acc = 0;
    G.combatT -= dt;
  }
  handleEvents(w);
  if (G.quit) { G.quit = false; quitToTitle(true); return; }
  G.shake = Math.max(0, G.shake - dt * 60);
  G.flash = Math.max(0, G.flash - dt * 1.6);
  const s = w.player;
  const frozen = !!w.dialog || G.paused;
  audio.setMood(pickMood(w));
  audio.setThrust(frozen || !s.alive ? 0 : s.thrusting);
  audio.setBeam(!frozen && w.beams.some((b) => b.player));
  if (!frozen && s.alive && s.hp < s.maxHp * 0.3) audio.sfx('lowHull', 0.7);

  updateCameras(dt);
  scene.sync(w, frozen ? 0 : dt);
  for (const p of G.players) scene.renderView(p.view);
  hud.drawGame({ w, players: G.players, scene, topH: G.topH, time: G.time, flash: G.flash, showHints: G.opts.hints });

  if (w.dialog) menus.dialog(w, input, G.players, dt, G.time);
  else if (G.paused) {
    const a = menus.pause(input, G.players, G.opts, G.pauseFresh, G.lostName);
    G.pauseFresh = false;
    if (a === 'resume') G.paused = false;
    else if (a === 'swap') swapStations();
    else if (a === 'music') { G.opts.music = (G.opts.music + 1) % 4; audio.setMusicVol([0, 0.3, 0.6, 0.95][G.opts.music]); } else if (a === 'hints') G.opts.hints = !G.opts.hints;
    else if (a === 'full') { try { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); } catch { /* not allowed */ } } else if (a === 'quit') quitToTitle();
  } else if (G.warpOpen) {
    const helm = G.players.find((p) => p.roles.includes('helm'));
    if (!helm || !s.alive || menus.warpMap(w, helm, input, G.time)) G.warpOpen = false;
  }
}
requestAnimationFrame(frame);
