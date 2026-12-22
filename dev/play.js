// Dev play harness (AW7): the wired game in one page, written the way 90 8.1 says main.js will run a frame, so the
// wiring phase can port it into scene.js and main.js. Not the game: no menus, no input, no saves. The autopilot
// (src/sim/autopilot.js) plays every station of a world made by src/sim/game.js.
//
// One frame (90 8.1, 8.2):
//   1. step the sim with the autopilot (fixed DT steps, as main's bot frame does; no hit-stop for a bot)
//   2. hand every event, in order, to the scene layers, the HUD and the camera (cameraEvent), then main's own handlers
//      (allegiance, planet moods, mission prewarm); clear the list
//   3. updateCamera(cam, w, hint, dt, k, Wu, Hu); screenfx.cameraOffsets(off); applyPose(camera, cam, off, W, H, k)
//   4. light.tick(fxDt); light.setView(camera, renderer, cam.pxPerUnit)
//   5. sync the layers in order Sky, Body, Ship, Prop, Fx (Fx last, so the others' frame quads land this frame);
//      render the world once
//   6. hud.draw(fr): overlays, screenfx, shared blocks, dock, lanes, top bar
//
// URL parameters
//   players=1|2|3   who holds which station (dock owner tags and key chips): 1 a pad captain; 2 pad helm + weapons and
//                   kb1 engineering; 3 pad helm, kb2 weapons, kb1 engineering (default 3)
//   scenario=raid|finale|range|none   a reference fight from scenarios.js (default raid) or a fresh campaign (none)
//   level, kit, cls, fleet, tech, mk  handed to buildScenario; without kit (and level) the rounds rotate kits and levels
//   loop=0          one round only (default: once a fight is over, the next round starts with the next kit)
//   origin=adventurers|pirates, seed=<n>, skill=kid|ok|ace, loyal=<faction>
//   speed=0.25..8   sim speed;  warm=<s>  sim seconds run before the first frame (events dropped)
//   freeze=<s>      the sim stops at that sim time (effects, camera and HUD go on): repeatable screenshots
//   ppu=<n>         pin the zoom (debug; the look-ahead still runs);  fx2=0  skip fx/weapons.js (fx/tech.js is built into
//                   fx/index.js; the page registers it too, which is a no-op, so it works either way)
//   hud=0           no HUD;  stats=1  round, camera, draw calls, fps and ms per stage (sim, layer syncs, render with a
//                   gl.finish so the GPU counts, HUD) in the free view;  cam=1  the camera's boxes
//                   (free-view centre, the middle 45% of the look-ahead clamp, the 60% hard clamp, a ring on our ship)
// Keys: P pause, N next round, S rotate the seats (a swap retags the dock and nothing else moves).
// window.__play: { ready, frame, errors, fxMods, fxMissing, cam, world(), info(), check() } for the smoke driver.
import * as THREE from '../vendor/three.module.min.js';
import { CLEAR, tick, setView } from '../src/render/light.js';
import { SkyLayer } from '../src/render/sky.js';
import { BodyLayer } from '../src/render/bodies.js';
import { ShipLayer } from '../src/render/shipview.js';
import { PropLayer } from '../src/render/propviews.js';
import { FxLayer, registerFx } from '../src/render/fx/index.js';
import { screenfx } from '../src/render/screenfx.js';
import { Hud } from '../src/render/hudframe.js';
import { makeCamera, updateCamera, cameraEvent, applyPose, VIEW_K } from '../src/render/camera.js';
import { makeCrew, join as joinSeat, rotate as rotateSeats } from '../src/seats.js';
import { chipLookup } from '../src/bindings.js';
import { DT, newWorld, newGame, simStep } from '../src/sim/game.js';
import { makeAutopilot, autopilotStep } from '../src/sim/autopilot.js';
import { buildScenario } from '../src/sim/scenarios.js';
import { missionHint, missionIntel } from '../src/sim/missions.js';
import { predictPath } from '../src/sim/world.js';
import { allegianceView, canHail, warpBlocked, rationCap, cellCap, tierOf } from '../src/sim/campaign.js';
import { radarPips, topSpeed, maneuverRate, gadgetRate, isThreat } from '../src/sim/core.js';
import { powerDonor } from '../src/sim/crew.js';
import { ordnanceCap } from '../src/sim/techdata.js';
import { HULLS } from '../src/sim/hulldata.js';

// ---------------------------------------------------------------- parameters
const Q = new URLSearchParams(location.search);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (k, d) => (Q.has(k) && Q.get(k) !== '' && Number.isFinite(Number(Q.get(k))) ? Number(Q.get(k)) : d);
const PLAYERS = clamp(Math.round(num('players', 3)), 1, 3);
const SCEN = ['raid', 'finale', 'range', 'none'].includes(Q.get('scenario')) ? Q.get('scenario') : 'raid';
const LOOP = Q.get('loop') !== '0' && SCEN !== 'none';
const SPEED = clamp(num('speed', 1), 0.25, 8);
const SEED = Math.max(1, Math.round(num('seed', 7)));
const ORIGIN = Q.get('origin') === 'pirates' ? 'pirates' : 'adventurers';
const SKILL = ['kid', 'ok', 'ace'].includes(Q.get('skill')) ? Q.get('skill') : 'ok';
const PIN = Q.has('ppu') ? clamp(num('ppu', 1), 0.5, 1.6) : 0;
const FREEZE = Q.has('freeze') ? num('freeze', 0) : Infinity;
const SHOW_HUD = Q.get('hud') !== '0', STATS = Q.get('stats') === '1', CAMBOX = Q.get('cam') === '1';
const KITS = ['men', 'plush', 'fantasy', 'pirates'], LEVELS = [3, 5, 7, 4];

// Seats through the seat model (seats.js, the lobby deal of 70 2.5) and one device per seat: 1 a pad captain; 2 pad
// helm + weapons, kb1 engineering; 3 pad helm, kb2 weapons, kb1 engineering. The dock draws owner tags and chips from
// crew + devs; message tokens ({fire}, {repair}, ...) get their chips from bindings.js's crew-wide lookup.
const crew = makeCrew();
for (let i = 0; i < PLAYERS; i++) joinSeat(crew, true);
const DEVS = [['pad'], ['pad', 'kb1'], ['pad', 'kb2', 'kb1']][PLAYERS - 1];
const mouseAim = () => DEVS[crew.owner.weapons] === 'kb1';   // mouse aim never leans the camera (70 3.0)

// ---------------------------------------------------------------- renderer, scene, layers, HUD, camera
const glc = document.getElementById('gl'), hudc = document.getElementById('hud');
const renderer = new THREE.WebGLRenderer({ canvas: glc, antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping; renderer.setClearColor(CLEAR);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(46, 16 / 9, 20, 40000);
const sky = new SkyLayer(scene);
const bodies = new BodyLayer(scene);
const ships = new ShipLayer(scene);
const hud = new Hud(hudc);
// FxLayer as the wiring builds it: ship views and their cache (decoy and blueprint geometry), and the comic callouts of
// every effect module (POP!, ZAP!, CLANG!, NOPE!, ...) to the HUD's float texts, one per 0.8 s
const fx = new FxLayer({ renderer, views: (id) => ships.view(id), cache: ships.cache,
  onCallout: (str, x, y, color) => { if (SHOW_HUD) hud.floatText(x, y, str, color); } });
const props = new PropLayer(scene, { fx });
scene.add(fx.root);
const LAYERS = [sky, bodies, ships, props, fx];   // the sync order of 90 8.2
const cam = makeCamera();
const off = { shake: 0, kickX: 0, kickY: 0, punch: 0 };

let W = 1280, H = 720, dpr = 1;
function resize() {
  W = innerWidth; H = innerHeight; dpr = Math.min(2, devicePixelRatio || 1);
  renderer.setPixelRatio(dpr); renderer.setSize(W, H, false);
  hud.resize(W, H, dpr);
  fx.setViewSize(W, H);
}
addEventListener('resize', resize);
resize();

// HUD projection through the same camera (what scene.project will be)
const v3 = new THREE.Vector3();
function project(x, y, h, out) {
  v3.set(x, h, y).project(camera);
  out.x = (v3.x * 0.5 + 0.5) * W; out.y = (-v3.y * 0.5 + 0.5) * H; out.ok = v3.z < 1 && v3.z > -1;
  return out;
}

// ---------------------------------------------------------------- the game (one round = one world)
const G = { w: null, ap: null, info: null, round: 0, lastC: null, acc: 0, spin: 0, calmT: 0, roundT: 0,
  paused: false, view: null, viewDirty: true, frame: 0, errors: [], simBroken: false, hadDialog: false };
const caps = { rations: 0, cells: 0, ordnance: 0 }, hold = { cell: 0, safeFire: 0, safeHeavy: 0 };
const fr = {
  w: null, dt: 0, time: 0, project, hint: null, view: null, predictPath, canHail: false, warpBlocked: (w) => warpBlocked(w),
  caps, chips: chipLookup(crew, DEVS), players: PLAYERS, opts: { hints: true, reminders: true }, screenfx, crew, owner: crew.owner, devs: DEVS,
  hold, toast: null, radarPips, powerDonor, topSpeed, maneuverRate, gadgetRate,
};

function fail(where, e) {
  const msg = `${where}: ${String((e && e.message) || e)}`;
  if (G.errors.length < 20) G.errors.push(msg + (e && e.stack ? `\n${e.stack.split('\n').slice(1, 4).join('\n')}` : ''));
  if (G.errors.length <= 3) console.warn('play:', msg, e);
}

function newRound() {
  const r = G.round++;
  const w = newWorld(SEED + r);
  newGame(w, ORIGIN);
  let info = null;
  if (SCEN !== 'none') {
    const o = { kind: SCEN, seed: SEED + r, kit: Q.get('kit') || KITS[r % KITS.length] };
    for (const k of ['level', 'cls', 'fleet', 'tech', 'mk']) if (Q.has(k)) o[k] = Q.get(k);
    if (!Q.has('level') && SCEN !== 'finale') o.level = LEVELS[r % LEVELS.length];
    try { info = buildScenario(w, o); } catch (e) { fail('buildScenario', e); }
  }
  G.w = w; G.info = info;
  G.ap = makeAutopilot({ skill: SKILL, seed: SEED + r, loyal: Q.get('loyal') || null });
  G.acc = 0; G.spin = 0; G.stuck = null; G.calmT = 0; G.roundT = 0; G.lastC = null; G.viewDirty = true; G.simBroken = false;
  for (const l of LAYERS) l.build(w);
  screenfx.reset();
  hud.msgs.length = 0; hud.banners.length = 0; hud.dead = false;
  refreshAllegiance();
  cam.snap();
  const what = info ? `${info.kind} · level ${info.level} · ${info.kit} crew vs ${info.fleet}` : `${ORIGIN} campaign`;
  hud.say(`Dev play, round ${r + 1}: ${what}. The autopilot has the controls.`, 'quest');
}

// The allegiance view, the planets' dressing and moods (main.js does this on load, pledge, homePort, repTier, trophy).
function refreshAllegiance() {
  const w = G.w, c = w.c;
  G.viewDirty = false;
  G.view = c ? allegianceView(c) : null;
  if (!c) return;
  bodies.setAllegiance(c.ally, c.homePort, !!c.won);
  ships.setAllegiance(c.ally);
  for (const p of w.planets) bodies.setPlanetMood(p.id, tierOf(c, p.faction));
}

// One autopilot step (main's botFrame): dialogs are driven by the autopilot (D27). One it leaves open for 600 steps
// (10 s) is an autopilot bug: it is reported in __play.errors, then left through the node contract (its back option,
// 90 7.1); if that is refused or the same dialog is still up 10 s later, the round pauses. w.dialog is never assigned.
function stepOnce() {
  const w = G.w;
  if (w.t >= FREEZE || G.simBroken) return false;
  try {
    const c = autopilotStep(w, G.ap, DT);
    if (w.dialog) {
      if (++G.spin > 600) {
        const d = w.dialog, o = d.options && d.back != null ? d.options[d.back] : null;
        G.spin = 0;
        fail('autopilot', `stalled for 10 s on the dialog '${d.id || d.kind}'`);
        if (o && !o.disabled && G.stuck !== d) { G.stuck = d; o.act(); } else G.simBroken = true;
      }
      return false;
    }
    G.spin = 0;
    if (!c) return false;
    G.lastC = c;
    simStep(w, c, DT);
    return true;
  } catch (e) { G.simBroken = true; fail('sim', e); return false; }
}
function botSteps(dt) {
  G.acc += dt * SPEED;
  const cap = Math.ceil(9 * SPEED);
  let n = 0, ran = 0;
  while (G.acc >= DT && n < cap) { G.acc -= DT; n++; if (stepOnce()) ran++; }
  if (n >= cap) G.acc = 0;
  return ran * DT;
}

// Main's own event handlers (90 §6 MAIN rows) after the layers, HUD and camera saw the event.
function mainEvent(ev, w) {
  switch (ev.type) {
    case 'rep': case 'repTier': case 'pledge': case 'homePort': case 'trophy': case 'dock': G.viewDirty = true; break;
    case 'missionStage': { const m = w.c && w.c.mission; if (m) ships.prewarmIntel(missionIntel(w, m), m.level || 1); break; }
    default: break;
  }
}
function drainEvents(w) {
  const evs = w.events;
  for (let i = 0; i < evs.length; i++) {
    const ev = evs[i];
    for (let j = 0; j < LAYERS.length; j++) { try { LAYERS[j].event(ev); } catch (e) { fail(`event ${ev.type}`, e); } }
    if (SHOW_HUD) hud.event(ev);
    cameraEvent(cam, ev);
    mainEvent(ev, w);
  }
  evs.length = 0;
}

// The round is over when nothing hostile is within 3000 wu for 6 s of sim time, or after 3 minutes.
function anyThreat(w, r) {
  const s = w.player;
  if (!s) return false;
  for (const o of w.ships) if (isThreat(o) && (o.x - s.x) ** 2 + (o.y - s.y) ** 2 < r * r) return true;
  return false;
}

// ---------------------------------------------------------------- frame
let last = performance.now(), time = 0, fps = 60;
const stats = { calls: 0, tris: 0 };
// stats=1: milliseconds per frame (eased) for the sim, the layer syncs, the render and the HUD
const ms = { sim: 0, sync: 0, render: 0, hud: 0 };
const ease = (k, v) => { ms[k] += (v - ms[k]) * 0.05; };
function frame(now) {
  requestAnimationFrame(frame);
  const rdt = Math.max(0, (now - last) / 1000); last = now;
  const dt = Math.min(0.05, rdt);
  if (rdt > 0) fps += (Math.min(240, 1 / rdt) - fps) * 0.05;
  time += dt; G.frame++;
  let w = G.w;
  // 1. sim
  let t0 = performance.now();
  const simDt = G.paused ? 0 : botSteps(Math.min(0.15, rdt));
  ease('sim', performance.now() - t0);
  // effects and the camera keep pace with the sim (a sped-up bot, or a slow machine where the bot catches up)
  const fxDt = G.paused ? 0 : Math.max(dt, simDt);
  // 2. events (and the launch snap: a planet dialog that was open last frame has closed)
  drainEvents(w);
  if (G.hadDialog && !w.dialog) cam.snap();
  G.hadDialog = !!w.dialog;
  if (G.viewDirty) refreshAllegiance();
  if (LOOP && !G.paused && simDt > 0) {
    G.roundT += simDt;
    G.calmT = anyThreat(w, 3000) ? 0 : G.calmT + simDt;
    if (G.calmT > 6 || G.roundT > 180) { newRound(); w = G.w; }
  }
  // 3. camera
  const hint = missionHint(w);
  const c = G.lastC;
  const lean = c && !mouseAim();
  cam.aimX = lean ? c.weapons.ax : 0; cam.aimY = lean ? c.weapons.ay : 0;
  updateCamera(cam, w, hint, G.paused ? dt : fxDt, hud.k, hud.Wu, hud.Hu);
  if (PIN) { cam.ppu = PIN; cam.h = cam.Hu / (VIEW_K * PIN); cam.pxPerUnit = PIN * hud.k; }
  screenfx.cameraOffsets(off);
  applyPose(camera, cam, off, W, H, hud.k);
  // 4. shared light and view uniforms
  tick(fxDt);
  setView(camera, renderer, cam.pxPerUnit);
  // 5. layers, then one render
  t0 = performance.now();
  for (let j = 0; j < LAYERS.length; j++) { try { LAYERS[j].sync(w, simDt, fxDt, cam); } catch (e) { fail(`sync ${LAYERS[j].constructor.name}`, e); } }
  const t1 = performance.now();
  renderer.render(scene, camera);
  if (STATS) renderer.getContext().finish();   // so the render time counts the GPU (stats only)
  const t2 = performance.now();
  ease('sync', t1 - t0); ease('render', t2 - t1);
  stats.calls = renderer.info.render.calls; stats.tris = renderer.info.render.triangles;
  // 6. HUD
  if (SHOW_HUD) {
    fr.w = w; fr.dt = dt; fr.time = time; fr.hint = hint; fr.view = G.view; fr.canHail = canHail(w);
    const cs = w.c;
    if (cs) { caps.rations = rationCap(cs); caps.cells = cellCap(cs); caps.ordnance = ordnanceCap(HULLS[cs.hull] ? HULLS[cs.hull].cls : 1); }
    try { hud.draw(fr); } catch (e) { fail('hud', e); }
  } else hud.begin();
  ease('hud', performance.now() - t2);
  overlay();
}

// stats=1 lines, and any caught error, in the free view under the status block (CSS px; the HUD leaves transform = dpr)
function overlay() {
  if (!STATS && !CAMBOX && !G.errors.length) return;
  const ctx = hud.ctx, k = hud.k;
  ctx.save(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (CAMBOX) camBoxes(ctx, k);
  ctx.font = `600 ${Math.round(12 * k)}px ui-monospace, Menlo, monospace`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  let y = 236 * k;
  const line = (s, col) => { ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(5,6,20,0.85)'; ctx.strokeText(s, 12 * k, y); ctx.fillStyle = col; ctx.fillText(s, 12 * k, y); y += 16 * k; };
  if (STATS) {
    const w = G.w, s = w.player, i = G.info;
    line(`round ${G.round} · ${i ? `${i.kind} L${i.level} ${i.kit} vs ${i.fleet}` : 'campaign'} · sim ${w.t.toFixed(1)} s · x${SPEED}${G.paused ? ' · PAUSED' : ''}`, '#cfe3ff');
    line(`ppu ${cam.ppu.toFixed(2)} want ${cam.want.toFixed(2)} ${cam.calm ? 'calm' : 'busy'} · ${Math.round(fps)} fps · ${stats.calls} draws · ${Math.round(stats.tris / 1000)}k tris`, '#cfe3ff');
    line(`ships ${w.ships.length} · ${s && s.alive ? 'alive' : 'down'} · fx2 ${fxMods.join('+') || 'none'}${fxMissing.length ? ` (missing ${fxMissing.join(', ')})` : ''}`, '#cfe3ff');
    line(`ms: sim ${ms.sim.toFixed(1)} · sync ${ms.sync.toFixed(1)} · render ${ms.render.toFixed(1)} · hud ${ms.hud.toFixed(1)}`, '#cfe3ff');
  }
  for (const e of G.errors.slice(0, 3)) line(e.split('\n')[0].slice(0, 110), '#ff9a7a');
  ctx.restore();
}

// cam=1: the free view's centre (where the focus is drawn), the middle 45% the look-ahead keeps the ship in, the 60%
// hard clamp, and a ring on the crew's ship
const _o = { x: 0, y: 0, ok: false };
function camBoxes(ctx, k) {
  const cx = W / 2, cy = (52 + (hud.Hu - 150)) * k / 2, fh = hud.Hf * k;
  ctx.lineWidth = 1.5; ctx.setLineDash([6, 6]);
  ctx.strokeStyle = 'rgba(255,226,122,0.7)'; ctx.strokeRect(cx - 0.225 * W, cy - 0.225 * fh, 0.45 * W, 0.45 * fh);
  ctx.strokeStyle = 'rgba(255,154,122,0.6)'; ctx.strokeRect(cx - 0.3 * W, cy - 0.3 * fh, 0.6 * W, 0.6 * fh);
  ctx.setLineDash([]); ctx.strokeStyle = '#ffe27a';
  ctx.beginPath(); ctx.moveTo(cx - 10, cy); ctx.lineTo(cx + 10, cy); ctx.moveTo(cx, cy - 10); ctx.lineTo(cx, cy + 10); ctx.stroke();
  const s = G.w.player;
  if (s) { project(s.x, s.y, 0, _o); ctx.strokeStyle = '#8dffa8'; ctx.beginPath(); ctx.arc(_o.x, _o.y, 6 + s.radius * cam.pxPerUnit, 0, Math.PI * 2); ctx.stroke(); }
}

addEventListener('keydown', (e) => {
  if (e.code === 'KeyP') G.paused = !G.paused;
  else if (e.code === 'KeyN') newRound();
  else if (e.code === 'KeyS' && rotateSeats(crew)) fr.chips = chipLookup(crew, DEVS);   // a swap retags the panels only
});

// ---------------------------------------------------------------- boot: effect modules, the first round, warm-up
const fxMods = [], fxMissing = [];
async function loadFx2() {
  if (Q.get('fx2') === '0') return;
  for (const name of ['weapons', 'tech']) {
    try {
      const m = await import(`../src/render/fx/${name}.js`);
      registerFx(m);   // a no-op for a module fx/index.js already built in; callouts reach the HUD through onCallout
      fxMods.push(name);
    } catch (e) { fxMissing.push(name); }
  }
}

window.__play = {
  ready: false, errors: G.errors, fxMods, fxMissing, cam,
  get frame() { return G.frame; },
  world: () => G.w,
  info() {
    const w = G.w, s = w.player;
    return { round: G.round, info: G.info, simT: +w.t.toFixed(2), alive: !!(s && s.alive), ships: w.ships.length, ppu: +cam.ppu.toFixed(3),
      want: +cam.want.toFixed(3), calm: cam.calm, focus: [Math.round(cam.focus.x), Math.round(cam.focus.y)], ship: s ? [Math.round(s.x), Math.round(s.y)] : null,
      calls: stats.calls, tris: stats.tris, fps: Math.round(fps), errors: G.errors.length, fxMods: fxMods.slice(), fxMissing: fxMissing.slice(),
      ms: { sim: +ms.sim.toFixed(2), sync: +ms.sync.toFixed(2), render: +ms.render.toFixed(2), hud: +ms.hud.toFixed(2) } };
  },
  // the crew's ship on screen inside the middle of the free view, and the HUD's units (for smoke evals)
  check() {
    const s = G.w.player, p = project(s.x, s.y, 0, {}), k = hud.k;
    const fx0 = W / 2, fy0 = (52 * k + (hud.Hu - 150) * k) / 2;
    return { k, Wu: Math.round(hud.Wu), Hu: Math.round(hud.Hu), shipPx: [Math.round(p.x), Math.round(p.y)],
      fromCentre: [+((p.x - fx0) / W).toFixed(3), +((p.y - fy0) / (hud.Hf * k)).toFixed(3)], ppuOk: cam.ppu >= 0.5 && cam.ppu <= 1.6 };
  },
};

await loadFx2();
newRound();
const WARM = num('warm', 0);
if (WARM > 0) {
  const n = Math.round(WARM / DT);
  for (let i = 0; i < n; i++) { stepOnce(); G.w.events.length = 0; }
  G.viewDirty = true; cam.snap();
}
window.__play.ready = true;
requestAnimationFrame((t) => { last = t; frame(t); });
