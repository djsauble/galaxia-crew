// The wiring phase's gate in one self-contained runner (90 9.7 / 9.8 presentation rows, 70 §11): the real game
// (index.html) on the new presentation. Usage:
//   node tests/smoke/ui.mjs [name-filter] [--logic] [--browser]   (no filter: everything, about 25 minutes)
// Two stages:
//   logic    Node only: the swap screen and the title picker driven headless with fake devices (seat fuzz through the
//            screens' options, joins, takes, rotate, leave by hold, the ready countdown), and the Menus router's table.
//   browser  serves the repo on a private free port (serve.mjs), runs each scenario through shot.mjs (headless Chrome,
//            fake pads), and fails on any page exception, console error or check that is not true (console warnings
//            are listed, not failed: the main, HUD, scene and screen error arrays are the checks). Screenshots go to
//            tests/smoke/out/ui/. Scenarios: title-Np-{720,1080} (pads join and claim stations, launch, one shared view,
//            the drawn owner tags), autoN (60 s of the autopilot: ppu, D44 ship size, draw calls, overlaps, every layer
//            drew, dock containment, the drawn HUD three times), hud-WxH (70 8.10's ultrawide and 4:3 sizes), ship-size,
//            finale-cls3 (draw calls), hub-screens[-1080] (the hail prompt, every planet node on its screen with its
//            content, Back returns), swap-routes[-1080] (flight, pause and planet routes, a take retags the drawn dock,
//            a hidden window over the hub), pause-warp[-1080] (How to play, warp map, Tab, rail clicks), warp-threat
//            (the map over close hostiles), flows (idle controller toast and join, a lost controller, warp jump, losing
//            the ship, save and quit, Continue), walk-3p (90 10.7 p5's walk with three pads: hail, tech bay buy and
//            confirm, the board and brief, accept, launch, the shipyard, the oath held by all three), gallery-* (hulls
//            under their caps, grey 128 +- 2), v1-migrate, 3d-crew[-1080] and 3d-raid[-1080] (3D mode: the switch on the title, the
//            cockpit, aiming a stick at an engine until it is offline, the heavy sight, the view in the pause menu, a player
//            leaving; draw calls). Exported for `npm run smoke -- p6` (not run here): P6, the
//            title, autopilot, screens, swap, pause and walk runs at 2560 x 1080 and 1024 x 768, and range-items (each of
//            the 17 tech items at Mk III on the firing range: its button, its event and its sound).
//            Drawn checks (hudCheck, screenCheck below) read the text the HUD canvas actually drew against the world's
//            own state: the objective strip, the stage count, the marker or edge arrow, the hail prompt, the owner tags
//            and each screen's header and content.
// Scenario steps are shot.mjs steps plus: { check: 'expr', label } (must be true), { until: 'expr', timeout: ms, label }
// (polls in the page until true; fails on timeout), { padTap: [i, 'a'] } (held until the game has seen it, so a slow
// headless frame never drops a press), { keyTap: 'KeyF' } (waits until a poll has read it), { shot: 'name.png' }. The
// SAMPLER eval records ppu, the ship's size in u, draw calls and HUD overlaps every 250 ms into window.__smp for the
// checks. The headless GPU is software: frames are slow (4 to 10 fps), so every wait on the game is an `until`.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { isMain } from '../lib/cli.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SHOT = fileURLToPath(new URL('./shot.mjs', import.meta.url));
const OUT = join(ROOT, 'tests/smoke/out/ui');
const argv = process.argv.slice(2);
const filter = argv.find((a) => !a.startsWith('--'));
const onlyLogic = argv.includes('--logic'), onlyBrowser = argv.includes('--browser');
const G = 'window.__game';
const W = `${G}.world`;

let failed = 0;
const say = (ok, name, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' ' + extra : ''}`); };

// ======================================================================= stage 1: logic (Node)

// The times ppu turned round (70 11.10), counting a turn once it has moved back more than eps from the extreme (a hold
// at the extreme counts as still there, so the turn is when it starts back). ts and ps: times (s) and ppu.
export function zoomTurns(ts, ps, eps = 0.02) {
  const turns = [];
  let dir = 0, ext = ps[0], extT = ts[0];
  for (let i = 1; i < ps.length; i++) {
    const p = ps[i];
    if (dir >= 0 && p >= ext) { ext = p; extT = ts[i]; if (dir === 0 && p - ps[0] > eps) dir = 1; }
    else if (dir <= 0 && p <= ext) { ext = p; extT = ts[i]; if (dir === 0 && ps[0] - p > eps) dir = -1; }
    if (dir === 1 && ext - p > eps) { turns.push(extT); dir = -1; ext = p; extT = ts[i]; }
    else if (dir === -1 && p - ext > eps) { turns.push(extT); dir = 1; ext = p; extT = ts[i]; }
  }
  return turns;
}

async function logic() {
  const S = await import('../../src/seats.js');
  const SW = await import('../../src/ui/swap.js');
  const TI = await import('../../src/ui/title.js');
  const MN = await import('../../src/ui/menus.js');
  const M = () => ({ up: false, down: false, left: false, right: false, ok: false, back: false, alt: false, alt2: false, prev: false, next: false, start: false, crew: false, okHeld: 0, backHeld: 0 });
  const problems = [];
  const ok = (c, m) => { if (!c) problems.push(m); };

  // --- the swap screen (70 2.3 to 2.6), per device, never merged
  {
    const dev = (id, type) => ({ id, type, name: type === 'pad' ? 'Controller ' + id.slice(3) : type, connected: true, menu: M(), p: {} });
    const devs = [dev('pad0', 'pad'), dev('pad1', 'pad'), dev('kb1', 'kb1'), dev('kb2', 'kb2')];
    const mi = { devices: devs, menuOf: (d) => d.menu, global: { esc: false, p: false, tab: false }, kb2Join: false };
    let node = null;
    const clear = () => { for (const d of devs) { const b = d.menu.backHeld; d.menu = M(); d.menu.backHeld = b; d.p = {}; } mi.global.esc = mi.global.p = mi.global.tab = false; };
    const step = (f) => { clear(); if (f) f(); for (const d of devs) if (d.menu.ok) d.p[d.type === 'pad' ? 'a' : d.type === 'kb1' ? 'Space' : 'Enter'] = true; SW.input(node, mi, { dt: 1 / 60 }); };
    const crew = S.makeCrew(), players = [];
    S.join(crew, false); players.push({ device: devs[0], seat: 0, roles: [] });
    let closes = 0;
    node = SW.openSwap({ crew, players, from: 'flight', onClose: () => closes++ });
    step();
    step(() => { devs[1].menu.ok = true; });
    ok(players.length === 2 && crew.owner.eng === 1, 'swap: pad1 joins and gets ENGINEERING from the busiest seat');
    step();
    step(() => { devs[1].menu.left = true; });
    step(() => { devs[1].menu.ok = true; });
    ok(crew.owner.weapons === 1, 'swap: pad1 takes WEAPONS with its own controller');
    step(() => { devs[0].menu.ok = true; });
    ok(crew.owner.helm === 0, 'swap: taking your own station is a deny');
    step(() => { devs[3].p.ShiftRight = true; });
    ok(players.length === 3, 'swap: kb2 joins with Right Shift');
    const before = JSON.stringify(crew.owner);
    step(() => { devs[0].menu.alt = true; });
    ok(JSON.stringify(crew.owner) !== before && S.problems(crew) === null, 'swap: rotate');
    for (let i = 0; i < 70; i++) step(() => { devs[1].menu.backHeld += 1 / 60; });
    devs[1].menu.backHeld = 0; step();
    ok(players.length === 2 && !node.closed, 'swap: holding back 1 s leaves the crew');
    devs[0].menu.backHeld = 0.1; step(() => { devs[0].menu.back = true; });
    devs[0].menu.backHeld = 0; step();
    ok(node.closed && node.changed && closes === 1, 'swap: a back tap closes, the line-up changed');
    // the fuzz through the screen's options only (70 11.1 on the screen)
    node = SW.openSwap({ crew, players, from: 'pause' });
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 20000 && problems.length < 5; i++) {
      if (i % 7 === 0) step();
      const avail = node.options.filter((o) => o.key !== 'done');
      SW.press(node, avail[Math.floor(rnd() * avail.length)].key);
      const pr = S.problems(crew);
      if (pr) problems.push(`swap fuzz ${i}: ${pr}`);
      for (const p of players) if (p.roles.join() !== S.STATIONS.filter((x) => crew.owner[x] === p.seat).join()) problems.push(`swap fuzz ${i}: roles out of step`);
      if (new Set(players.map((p) => p.seat)).size !== players.length) problems.push(`swap fuzz ${i}: a seat twice`);
    }
    // role cards: one per station, the owner's device's verbs
    const rc = SW.roleCards(crew, players, { launch: true });
    ok(rc.cards.length === 3 && rc.cards.every((c) => c.verbs.length > 0) && SW.tickRoleCards(rc, 1) > 0 && SW.tickRoleCards(rc, 2) === 0, 'role cards: three, with verbs, 2.5 s');
  }

  // --- the title picker (70 6.5): two pads join, ready up, the countdown launches
  {
    const devs = ['pad0', 'pad1'].map((id) => ({ id, type: 'pad', name: id, connected: true, menu: M(), p: {} }));
    const mi = { devices: devs, menuOf: (d) => d.menu, global: {} };
    const crew = S.makeCrew(), players = [];
    let started = null;
    const node = TI.openTitle({ crew, players, save: null, start: (k, o) => { started = `${k}:${o}`; } });
    const step = (f) => { for (const d of devs) { d.menu = M(); d.p = {}; } if (f) f(); for (const d of devs) if (d.menu.ok) d.p.a = true; TI.input(node, mi, { dt: 1 / 60 }); };
    step();
    step(() => { devs[0].menu.ok = true; });
    step(() => { devs[1].menu.ok = true; });
    ok(players.length === 2 && crew.owner.helm === 0 && crew.owner.eng === 1, 'title: two pads join (the lobby deal)');
    step(() => { devs[0].menu.ok = true; });
    ok(node.st.ready[0] && !node.st.ready[1] && !started, 'title: one ready is not a launch');
    step(() => { devs[1].menu.ok = true; });
    for (let i = 0; i < 120 && !started; i++) step();
    ok(started === 'new:adventurers' && node.closed, `title: everyone ready launches after the countdown (${started})`);
  }

  // --- the Menus router (90 8.6): every rich kind to its screen, everything else to the talk renderer
  {
    const want = { tech: 'Techbay', refit: 'Techbay', yard: 'Shipyard', board: 'Board', brief: 'Board', pledge: 'Pledge' };
    const names = ['Techbay', 'Shipyard', 'Board', 'Pledge'];
    for (const [kind, nm] of Object.entries(want)) ok(MN.screenFor({ kind }) === MN.SCREENS[names.indexOf(nm)], `router: ${kind} -> ${nm}`);
    const conf = { techConfirm: 'Techbay', refitConfirm: 'Techbay', yardConfirm: 'Shipyard', abandonConfirm: 'Board' };
    for (const [id, nm] of Object.entries(conf)) ok(MN.screenFor({ id, kind: 'confirm' }) === MN.SCREENS[names.indexOf(nm)], `router: ${id} -> ${nm}`);
    for (const kind of ['hub', 'talk', 'store', 'service', 'allegiance', 'fine', 'enc', 'victory', 'welcome', 'somethingNew']) ok(MN.screenFor({ kind }) === null, `router: ${kind} -> talk`);
  }

  // --- the warp map (70 6.6): pick by direction is the nearest planet within 60 degrees; it closes when a hostile
  // comes within 1500 wu after it opened (one already there keeps it open, "Can't warp: Enemies too close")
  {
    const P = [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 2000 * Math.cos(0.96), y: 2000 * Math.sin(0.96) }, { x: -500, y: 0 }, { x: 0, y: -4000 }];
    ok(MN.pickToward(P, 0, 1, 0) === 2, 'warp map: the nearer planet at 55 degrees beats a farther one dead ahead');
    ok(MN.pickToward(P, 0, -1, 0) === 3 && MN.pickToward(P, 0, 0, -1) === 4 && MN.pickToward(P, 0, Math.cos(2.04), Math.sin(2.04)) === -1, 'warp map: nothing outside 60 degrees');
    // about as near (up to 30% farther): the straighter wins (pushing at a planet 16 degrees off never lands 43 degrees off)
    const Q = [{ x: 0, y: 0 }, { x: 146 * Math.cos(-0.75), y: 146 * Math.sin(-0.75) }, { x: 157 * Math.cos(-0.28), y: 157 * Math.sin(-0.28) }];
    ok(MN.pickToward(Q, 0, 1, 0) === 2, 'warp map: of two planets about as near, the one nearer the push wins');
    const GM = await import('../../src/sim/game.js'), IN = await import('../../src/input.js'), CORE = await import('../../src/sim/core.js');
    const ANY = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : ANY), apply: () => ANY, set: () => true });
    const w = GM.newWorld(5); GM.newGame(w, 'adventurers');
    const mn = new MN.Menus({ kit: ANY, ctx: ANY, W: 1280, H: 720, dpr: 1, k: 1 }, null);
    const pl = { device: new IN.Device('pad0', 'pad', 'Controller 1'), roles: ['helm', 'weapons', 'eng'] }, s = w.player;
    const foe = w.ships.find((o) => o !== s && CORE.isThreat(o));
    ok(!!foe, 'warp map: the test world has a threat to move');
    if (foe) {
      const put = (d) => { foe.x = s.x + d; foe.y = s.y; w.hostilesNear = d < 1500; };
      put(800);
      ok(mn.warpMap(w, pl, null, 1, true) === false && mn.warpMap(w, pl, null, 1.05) === false, 'warp map: a hostile already near when it opens keeps it open');
      put(5000); ok(mn.warpMap(w, pl, null, 1.1) === false, 'warp map: open with the hostile gone');
      put(900); ok(mn.warpMap(w, pl, null, 1.15) === true, 'warp map: a hostile coming within 1500 wu closes it');
    }
    // a pad's D-pad picks a planet too (a solo captain's D-pad is engineering's power cursor in flight; crewControls
    // drops it while the map is open)
    const w2 = GM.newWorld(11); GM.newGame(w2, 'adventurers');
    const pad = new IN.Device('pad0', 'pad', 'Controller 1'), pl2 = { device: pad, roles: ['helm', 'weapons', 'eng'] };
    let moved = 0;
    for (const k of ['up', 'down', 'left', 'right']) {
      const mn2 = new MN.Menus({ kit: ANY, ctx: ANY, W: 1280, H: 720, dpr: 1, k: 1 }, null);
      mn2.warpMap(w2, pl2, null, 1, true);
      const s0 = mn2.warpSel;
      pad.b[k] = true; mn2.warpMap(w2, pl2, null, 1.05); pad.b[k] = false;
      if (mn2.warpSel !== s0) moved++;
    }
    ok(moved >= 2, `warp map: the D-pad picks planets (${moved} of 4 directions moved the pick)`);
  }
  // --- the camera over bot fights (70 3.0, 11.10): ppu stays within 0.5 to 1.6 and never reverses direction (by more
  // than 0.02) more than once in any 2 s (five raids flown by the ok bot, the camera at 60 fps at 1280 x 720)
  {
    const GM = await import('../../src/sim/game.js'), SC = await import('../../src/sim/scenarios.js'), BO = await import('../../src/sim/bots.js');
    const MS = await import('../../src/sim/missions.js'), CM = await import('../../src/render/camera.js');
    for (const [level, seed, cls] of [[3, 5, 1], [5, 7, 1], [2, 11, 1], [4, 3, 1], [6, 25, 2]]) {
      const w = GM.newWorld(seed);
      SC.buildScenario(w, { kind: 'raid', level, cls, kit: 'men', tech: 'ref' });
      const bot = BO.makeBot('ok', seed), cam = CM.makeCamera(), ts = [], ps = [];
      for (let i = 0; i < 45 / GM.DT && w.player.alive; i++) {
        GM.simStep(w, BO.botControls(w, bot, GM.DT), GM.DT); w.events.length = 0;
        if (i % 2) continue;
        CM.updateCamera(cam, w, MS.missionHint(w), 2 * GM.DT, 1, 1280, 720);
        ts.push(w.t); ps.push(cam.ppu);
      }
      const turns = zoomTurns(ts, ps), close = turns.filter((t, i) => i > 0 && t - turns[i - 1] < 2).length;
      ok(turns.length > 0 && !close, `camera: raid L${level} seed ${seed}: ${turns.length} zoom reversals, ${close} within 2 s of the last`);
      ok(Math.min(...ps) >= 0.5 - 1e-6 && Math.max(...ps) <= 1.6 + 1e-6, `camera: raid L${level} seed ${seed}: ppu ${Math.min(...ps).toFixed(2)} to ${Math.max(...ps).toFixed(2)}`);
    }
  }
  say(problems.length === 0, 'logic: swap screen, title picker, menus router, warp map, camera', problems.length ? '\n      ' + problems.slice(0, 10).join('\n      ') : '');
}

// ======================================================================= stage 2: the browser

// A page-side poll: resolves true as soon as expr is truthy, false after timeout ms.
const until = (expr, timeout = 15000) => `new Promise((res) => { const t0 = performance.now(); const f = () => { let v = false; try { v = !!(${expr}); } catch (e) { v = false; } if (v) res(true); else if (performance.now() - t0 > ${timeout}) res(false); else setTimeout(f, 80); }; f(); })`;
const PAD = (i) => `${G}.input.devices.get('pad${i}')`;
const PADBTN = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, back: 8, start: 9, ls: 10, rs: 11, up: 12, down: 13, left: 14, right: 15 };
// Taps a pad button in the page (held until the game saw it, then released) until cond holds, at most max taps.
const padTo = (i, btn, cond, max = 3) => `(async () => { const b = window.__pads[${i}].buttons[${PADBTN[btn]}], d = () => ${PAD(i)};
  const wait = (f) => new Promise((r) => { const t0 = performance.now(); const g = () => (f() || performance.now() - t0 > 4000 ? r() : setTimeout(g, 50)); g(); });
  for (let n = 0; n < ${max}; n++) { if (${cond}) return true; b.pressed = true; b.value = 1; await wait(() => d() && (d().b['${btn}'] || d().guarded.has('${btn}'))); b.pressed = false; b.value = 0; await wait(() => d() && !d().b['${btn}']); }
  return !!(${cond}); })()`;
const CUR = (node, seat) => `${G}.${node}.st.cur[${seat}]`;
// Taps a key in the page (window key events, held two frames) until cond holds: at most max taps, gap ms apart.
const keyTo = (code, cond, max = 3, gap = 400) => `(async () => { const q = ${JSON.stringify(code)};
  const frames = (n) => new Promise((r) => { const f = ${G}.frame; const g = () => (${G}.frame > f + n ? r() : setTimeout(g, 30)); g(); });
  for (let n = 0; n < ${max}; n++) { if (${cond}) return true; window.dispatchEvent(new KeyboardEvent('keydown', { code: q })); await frames(1); window.dispatchEvent(new KeyboardEvent('keyup', { code: q }));
    const t0 = performance.now(); while (performance.now() - t0 < ${gap}) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 60)); } }
  return !!(${cond}); })()`;
const SAMPLER = `(window.__smp = window.__smp || [], window.__smpT || (window.__smpT = setInterval(() => { try { const g = ${G}; if (g.mode !== 'play' || !g.world) return; const s = g.world.player, c = g.cam, f = g.scene.poolStats(), sc = g.scene; window.__smp.push({ ppu: c.ppu, want: c.want, px: s ? 2 * s.radius * c.pxPerUnit / (g.hud.k || 1) : 0, calls: g.stats.drawCalls, ov: g.hud.overlaps().length, alive: !!(s && s.alive), dialog: !!g.world.dialog, views: sc.ships.views.size, ships: g.world.ships.reduce((n, x) => n + (x.alive !== false && !x.gone ? 1 : 0), 0), why: c.why, domes: f.domes[0], parts: f['P+'][0] + f['P~'][0] + f['Q+ over'][0] + f['Q~'][0], bolts: f.bolts[0], arrows: g.hud.overlays.nArrows }); } catch (e) {} }, 250)), true)`;
// The layers all drew over the run: every sim ship has a view, the planets, sun, belt and sky are built, shield domes and
// particles were seen, the dock has its three panels and the overlays queued edge arrows.
const DRAWN = { check: `(() => { const S = window.__smp, sc = ${G}.scene, w = ${W}, d = ${G}.hud.dock; const max = (k) => Math.max(...S.map((s) => s[k])); return S.length > 20 && S.every((s) => s.views >= s.ships) && sc.bodies.planets.size === w.planets.length && !!sc.bodies.sun && (!w.asteroids || !w.asteroids.length || !!sc.bodies.rocks) && !!sc.sky && max('domes') > 0 && max('parts') > 0 && max('arrows') > 0 && d.helm.w > 0 && d.weapons.w > 0 && d.eng.w > 0; })()`, label: 'ships, planets, sun, sky, shield domes, particles, the dock and edge arrows all drew' };
const DRAWN_EVAL = { eval: `(() => { const S = window.__smp, max = (k) => Math.max(...S.map((s) => s[k])); return { views: max('views'), ships: max('ships'), domes: max('domes'), particles: max('parts'), bolts: max('bolts'), arrows: max('arrows'), planets: ${G}.scene.bodies.planets.size }; })()` };
const NO_ERRORS = { check: `${G}.errors.length === 0 && ${G}.hud.errors.length === 0 && ${G}.scene.errors.length === 0 && ${G}.menus.warned.size === 0`, label: 'no main, HUD, scene or screen errors' };
// 70 11.4 plus dock containment: for 3 s every piece the dock draws must stay inside its own panel (hudkit's probe).
const DOCK_PROBE = { check: `new Promise((res) => { const hud = ${G}.hud, d = hud.dockView, bad = []; let seen = 0; hud.kit.probe = (x, y, w, h) => { const z = d.zone; if (!z) return; seen++; if (x < z.x - 1 || y < z.y - 1 || x + w > z.x + z.w + 1 || y + h > z.y + z.h + 1) bad.push(1); }; setTimeout(() => { hud.kit.probe = null; res(seen > 50 && bad.length === 0); }, 3000); })`, label: 'every dock piece stays inside its panel (3 s)' };
const errorsEval = { eval: `({ main: ${G}.errors, hud: ${G}.hud.errors, scene: ${G}.scene.errors })` };
// A scenario name's size suffix: none at 1280 x 720, '-1080' at 1920 x 1080, else '-WxH' (70 8.10's other sizes).
const sfxOf = (size) => (size === '1280x720' ? '' : size === '1920x1080' ? '-1080' : `-${size}`);
const inPlay = (n) => ({ until: `${G}.mode === 'play' && ${G}.roleCardsT <= 0 && ${G}.players.length === ${n}`, timeout: 40000, label: `in flight with ${n} player${n > 1 ? 's' : ''}` });

// ======================================================================= what the player SEES
// The checks below read what was drawn, not only the state behind it (the lesson of the HUD that said "No mission"
// during missions while every state check passed). installSee() runs in the page once: it records every fillText on
// the HUD canvas (text and CSS-px position) and a snapshot of what that frame was drawn from. Then:
//   __see.hud()    the next hud.draw: { txt, hint, canHail, near, alive, owner, objArrow, pointInView, board, rects, dock }
//   __see.frame()  one whole frame from that hud.draw to the next (the HUD, then the planet screens on top): { txt, node, sel }
// hudSeen(opts) and screenSeen(opts) check a record in the page and return true, or throw with every reason (the runners
// print the reason with the check's label).
function installSee() {
  if (window.__see) return true;
  const G = window.__game;
  if (!G || !G.hud || !G.hud.ctx) return false;
  const hud = G.hud, ctx = hud.ctx, fill = ctx.fillText, draw = hud.draw;
  let hudRec = null, frameRec = null, hudWant = null, frameWant = null;
  ctx.fillText = function (s, x, y, mw) {
    if (hudRec || frameRec) {
      const m = this.getTransform(), d = hud.dpr || 1, t = { s: String(s), x: (m.a * x + m.c * y + m.e) / d, y: (m.b * x + m.d * y + m.f) / d };
      if (hudRec) hudRec.txt.push(t);
      if (frameRec) frameRec.txt.push(t);
    }
    return mw === undefined ? fill.call(this, s, x, y) : fill.call(this, s, x, y, mw);
  };
  const box = (r) => ({ x: r.x, y: r.y, w: r.w, h: r.h });
  // what the overlays drew for the objective this frame (u): rings of the markers pass and the protect rings, and the
  // target brackets; markersOk: the markers pass ran to its end
  const o = hud.overlays, ring = o.ring, brackets = o.brackets, markers = o.markers, protect = o.protectRings;
  const Pm = { x: 0, y: 0, ok: false }, Pr = { x: 0, y: 0, ok: false };
  let marks = null, inMark = false, markersOk = false;
  o.markers = function (...a) { inMark = true; try { const v = markers.apply(this, a); markersOk = true; return v; } finally { inMark = false; } };
  o.protectRings = function (...a) { inMark = true; try { return protect.apply(this, a); } finally { inMark = false; } };
  o.ring = function (cx, x, y, rr, ...rest) {
    if (marks && inMark) { this.pr(x, y, 0, Pm); this.pr(x + rr, y, 0, Pr); if (Pm.ok) marks.push({ k: 'ring', x: Pm.x, y: Pm.y, r: Math.hypot(Pr.x - Pm.x, Pr.y - Pm.y) }); }
    return ring.call(this, cx, x, y, rr, ...rest);
  };
  o.brackets = function (cx, x, y, rr, col) { if (marks) marks.push({ k: 'brackets', x, y, r: rr }); return brackets.call(this, cx, x, y, rr, col); };
  const nodeOf = (n) => (n ? { id: n.id, kind: n.kind, title: n.title, options: (n.options || []).map((o) => ({ key: o.key, label: o.label, disabled: !!o.disabled })), data: JSON.parse(JSON.stringify(n.data || {})) } : null);
  hud.draw = function (fr) {
    const w = fr && fr.w;
    if (frameRec) { const r = frameRec; frameRec = null; r.done(r); }
    if (frameWant) {
      const n = w && w.dialog;
      frameRec = { txt: [], frame: G.frame, node: nodeOf(n), sel: n && G.menus.sel ? G.menus.sel.get(n.id || n.kind) : null, done: frameWant };
      frameWant = null;
    }
    let r = null, h = null;
    if (hudWant) {
      // the truth comes from the world, not from the frame main.js handed the HUD (a frame field that never got set
      // once showed "No mission" during missions and no hail prompt, and every state check still passed)
      const m = w && w.c && w.c.mission, s = w && w.player;
      h = m && m.rt ? m.rt.hint : null;
      r = hudRec = { txt: [], frame: G.frame, done: hudWant, alive: !!(s && s.alive), owner: { ...G.crew.owner },
        hint: h ? { text: h.text, stage: h.stage, stages: h.stages, verb: h.verb, point: h.point ? { x: h.point.x, y: h.point.y } : null } : null,
        canHail: !!(w && w.nearPlanet && !w.hostilesNear && s && s.alive && !w.dialog), near: w && w.nearPlanet ? w.nearPlanet.name : null,
        dialog: w && w.dialog ? w.dialog.id : null };
      hudWant = null;
    }
    const e0 = hud._errN | 0;
    if (r) { marks = []; markersOk = false; }
    try { return draw.call(this, fr); } finally {
      if (r) {
        hudRec = null;
        r.objArrow = (o.count && o.count.obj) | 0; r.board = !!o.board; r.pointInView = false;
        r.arrows = []; r.obj = null;
        for (let i = 0; i < o.nArrows; i++) {
          const a = o.arrows[i];
          r.arrows.push(`${a.kind}:${a.label}:${a.alpha}`);
          if (a.kind === 'obj') r.obj = { label: a.label, alpha: a.alpha, lx: a.lx, ly: a.ly, tw: a.tw };
        }
        r.blocks = (hud.blocks || []).map(box);
        r.errors = hud.errors.slice(-3); r.errNew = (hud._errN | 0) - e0;
        r.marks = marks; r.markersOk = markersOk; marks = null;
        if (r.hint && r.hint.point && r.alive) {
          const P = { x: 0, y: 0, ok: false }; o.pr(r.hint.point.x, r.hint.point.y, 0, P); r.pointInView = o.inView(P, -10); r.P = { x: Math.round(P.x), y: Math.round(P.y), ok: P.ok };
          // what the sim puts at the objective point (in view): its markers, its tagged targets and marks, its protected ships
          const Q = { x: 0, y: 0, ok: false }, near = (x, y) => Math.hypot(x - P.x, y - P.y) <= 60;
          r.want = [];
          if (r.pointInView) {
            for (const mk of h.markers || []) {
              if (!mk || !Number.isFinite(mk.x) || !Number.isFinite(mk.y) || mk.kind === 'incoming' || mk.kind === 'mine') continue;
              o.pr(mk.x, mk.y, 0, Q); if (Q.ok && near(Q.x, Q.y)) r.want.push(mk.kind);
            }
            const objN = Number.isFinite(h.objN) ? h.objN : (h.targets || []).length;
            for (const id of [...(h.targets || []).slice(0, objN), ...(h.marks || []), ...(h.protect || [])]) {
              const sh = w.byId && w.byId.get(id);
              if (sh && sh.alive && !sh.gone) { o.pr(sh.x, sh.y, 0, Q); if (Q.ok && near(Q.x, Q.y)) r.want.push('ship'); }
            }
          }
        }
        r.rects = { top: box(hud.rects.top), prompt: box(hud.rects.prompt) };
        r.dock = { helm: box(hud.dock.helm), weapons: box(hud.dock.weapons), eng: box(hud.dock.eng) };
        r.done(r);
      }
    }
  };
  const wait = (set, ms) => new Promise((res) => { const t = setTimeout(() => res(null), ms); set((r) => { clearTimeout(t); res(r); }); });
  window.__see = { hud: (ms = 10000) => wait((f) => { hudWant = f; }, ms), frame: (ms = 10000) => wait((f) => { frameWant = f; }, ms) };
  return true;
}

// One HUD frame against 70 3.2, 3.14 and 3.3: the objective strip shows the hint's text (or its fitted prefix) and the
// stage count, or the no-mission line; the objective is in view (its marker or brackets) or has its edge arrow with the
// verb; the prompt lane shows "hail <planet>" exactly when a hail would work (BOARDING wins while boarding); each dock
// panel carries its owner's seat tag. opts: { mission: a mission must be held, hail: the hail prompt must show }.
async function hudSeen(opts) {
  const r = await window.__see.hud();
  if (!r) throw new Error('no HUD frame was drawn');
  const T = r.txt, bad = [];
  const inR = (t, R, pad) => t.x >= R.x - pad && t.x <= R.x + R.w + pad && t.y >= R.y - pad && t.y <= R.y + R.h + pad;
  const shows = (L, want) => L.some((t) => t.s === want || (t.s.length > 1 && t.s.endsWith('…') && want.startsWith(t.s.slice(0, -1))));
  const top = T.filter((t) => inR(t, r.rects.top, 2));
  if (r.hint) {
    if (r.hint.text && !shows(top, r.hint.text)) bad.push(`the strip does not show the hint "${r.hint.text}"`);
    if (r.hint.stages > 0 && !top.some((t) => t.s === `${r.hint.stage}/${r.hint.stages}`)) bad.push(`no stage count ${r.hint.stage}/${r.hint.stages}`);
    // in view: whatever the sim puts at the point (a marker, a tagged ship, a protected one) was drawn there (a ring or
    // brackets within 60u), and the markers pass ran to its end. Off view: the objective edge arrow, with its "VERB 2.4k"
    // label clear of every busy block and lane (70 3.6.2, 8 rule 4), or with no free spot on the frame dimmed underneath
    // without a label
    if (r.alive && r.hint.point && r.pointInView) {
      if (!r.markersOk) bad.push(`the markers pass did not finish (errors ${JSON.stringify(r.errors)})`);
      else if (r.want.length && !r.marks.some((q) => Math.hypot(q.x - r.P.x, q.y - r.P.y) <= 60 + q.r)) bad.push(`the objective is in view at ${JSON.stringify(r.P)} (${r.want.join(', ')}) with nothing drawn on it (${JSON.stringify(r.marks.slice(0, 6).map((q) => [q.k, Math.round(q.x), Math.round(q.y)]))})`);
    }
    if (r.alive && r.hint.point && !r.pointInView && !(r.objArrow > 0 && r.obj)) bad.push(`the objective is off view with no edge arrow (at ${JSON.stringify(r.P)}; arrows ${r.arrows.join(' ')}; errors ${JSON.stringify(r.errors)})`);
    if (r.obj && r.obj.alpha === 1 && !r.obj.label) bad.push(`the objective arrow lost its label (${JSON.stringify(r.obj)})`);
    if (r.obj && r.obj.alpha !== 1 && (r.obj.label || r.obj.alpha < 0.5 - 1e-6)) bad.push(`a dimmed objective arrow is not the 50% one underneath (${JSON.stringify(r.obj)})`);
    if (r.obj && r.obj.label) {
      const L = { x: r.obj.lx - r.obj.tw / 2, y: r.obj.ly - 9, w: r.obj.tw, h: 18 };
      const hit = r.blocks.find((b) => L.x < b.x + b.w && L.x + L.w > b.x && L.y < b.y + b.h && L.y + L.h > b.y);
      if (hit) bad.push(`the objective arrow's label "${r.obj.label}" at ${Math.round(r.obj.lx)},${Math.round(r.obj.ly)} sits in a busy block ${JSON.stringify(hit)}`);
    }
    if (r.obj && r.obj.label && !T.some((t) => t.s === r.obj.label)) bad.push(`the objective arrow's label "${r.obj.label}" was not drawn`);
    if (r.obj && r.obj.label && !r.obj.label.startsWith(`${r.hint.verb || 'GO'} `)) bad.push(`the objective arrow reads "${r.obj.label}", not the verb ${r.hint.verb}`);
  } else if (!top.some((t) => t.s.startsWith('No mission'))) bad.push('no mission held and no "No mission" line');
  if (r.errNew > 0) bad.push(`the HUD logged ${r.errNew} draw error${r.errNew > 1 ? 's' : ''} in this frame (${JSON.stringify(r.errors)})`);
  if (opts.mission && !r.hint) bad.push('no mission is held');
  const pl = T.filter((t) => inR(t, r.rects.prompt, 40)).map((t) => t.s).join('');
  const hailShown = /hail/.test(pl) && !!r.near && pl.includes(r.near.split(' ')[0]);
  if (r.alive && r.board) { if (!pl.startsWith('BOARDING')) bad.push(`boarding without its prompt (${JSON.stringify(pl)})`); }
  else if (r.alive && r.canHail && !hailShown) bad.push(`no hail prompt near ${r.near} (${JSON.stringify(pl)})`);
  else if (!r.canHail && /to hail|Ready to hail/.test(pl)) bad.push(`a hail prompt while a hail would not work (${JSON.stringify(pl)})`);
  if (opts.hail && !(r.canHail && hailShown)) bad.push(`expected the hail prompt (canHail ${r.canHail}, near ${r.near}, dialog ${r.dialog})`);
  for (const role of ['helm', 'weapons', 'eng']) {
    const tag = `P${r.owner[role] + 1}`;
    if (!T.some((t) => t.s === tag && inR(t, r.dock[role], 2))) bad.push(`the ${role} panel does not show its owner ${tag}`);
  }
  if (bad.length) throw new Error(bad.join('; '));
  return true;
}

// One whole frame with a planet screen open: the screen drew its header and the node's content (90 7.2, 70 §4 to §6).
// opts: { id: the node that must be open }.
async function screenSeen(opts) {
  const r = await window.__see.frame();
  if (!r) throw new Error('no frame was drawn');
  const n = r.node;
  if (!n) throw new Error('no planet screen is open');
  if (opts.id && n.id !== opts.id) throw new Error(`the open node is ${n.id}, not ${opts.id}`);
  const T = r.txt, d = n.data || {}, bad = [];
  const shows = (want) => T.some((t) => t.s === want || (t.s.length > 1 && t.s.endsWith('…') && want.startsWith(t.s.slice(0, -1))));
  const need = (s, what) => { if (s && !shows(String(s))) bad.push(`${what} "${s}"`); };
  const labels = (skip) => { for (const o of n.options) if (!skip.includes(o.key)) need(o.label, `the ${o.key} button`); };
  switch (n.kind) {
    case 'tech': need('TECH BAY', 'header'); for (const l of d.lines || []) if (!(l.cells || []).some((c) => shows(c.name))) bad.push(`no item of the ${l.line} line`); break;
    case 'refit': need('REFIT', 'header'); labels(['back']); break;
    case 'yard': need('SHIPYARD', 'header'); for (const e of [...(d.sale || []), ...(d.hangar || [])].slice(0, 3)) need(e.name, 'hull'); break;
    case 'board': need('MISSIONS', 'header'); if (d.active) need('IN PROGRESS', 'the held mission card'); else for (const o of (d.offers || []).slice(0, 4)) need(o.title, 'offer'); break;
    case 'brief': need('MISSIONS', 'header'); need('THE PLAN', 'the plan'); need(d.offer && d.offer.title, 'offer'); labels([]); break;
    case 'confirm': need(n.title, 'title'); labels([]); break;
    case 'pledge': if (n.id === 'pledge1') need('ALL HANDS:', 'the all-hands hold'); else labels(['back']); break;
    default: { // the talk renderer shows a window of rows around the cursor: the cursor's row and at least four rows
      const sel = n.options[Math.max(0, Math.min(n.options.length - 1, r.sel | 0))];
      if (sel && sel.key !== 'crew') need(sel.label, 'the row under the cursor');
      const seen = n.options.filter((o) => o.key === 'crew' || shows(o.label)).length;
      if (seen < Math.min(4, n.options.length)) bad.push(`only ${seen} of ${n.options.length} rows drawn`);
    }
  }
  if (bad.length) throw new Error(`${n.id}: ${bad.join('; ')}`);
  return true;
}

export const SEE = { eval: `(${installSee.toString()})()` };
// A check step that the HUD drew what the hint, the hail rule and the seats say (installs the recorder first).
export const hudCheck = (label = 'the HUD shows the objective, the stage count, the way there, the hail rule and the owner tags', opts = {}) =>
  ({ check: `(async () => { (${installSee.toString()})(); return await (${hudSeen.toString()})(${JSON.stringify(opts)}); })()`, label });
export const screenCheck = (id, label = `the ${id} screen drew its header and content`) =>
  ({ check: `(async () => { (${installSee.toString()})(); return await (${screenSeen.toString()})(${JSON.stringify({ id })}); })()`, label });

// --- title: pads join; each claims a station with its own controller; launch into one shared view
function titlePads(n, size) {
  const tag = size === '1920x1080' ? '1080' : size === '1280x720' ? '720' : size, helm = n === 3 ? 1 : 0;
  const steps = [
    { until: `${G} && ${G}.mode === 'title' && !!${G}.titleNode`, label: 'the title is up' },
  ];
  for (let i = 0; i < n; i++) steps.push({ padTap: [i, 'a'] }, { until: `${G}.players.length === ${i + 1}`, label: `pad ${i} joins` });
  steps.push({ check: `${G}.players.every((p, i) => p.seat === i)`, label: 'seats P1..Pn in join order' });
  const claim = [];
  if (n === 3) { // P3 (engineering) moves up to the cards, left twice to HELM and takes it: a straight trade with P1
    claim.push({ padTap: [2, 'up'] }, { check: padTo(2, 'left', `${CUR('titleNode', 2)}.col === 0`), label: 'P3 moves its cursor to HELM' }, { padTap: [2, 'a'] },
      { until: `${G}.crew.owner.helm === 2 && ${G}.crew.owner.eng === 0`, label: 'P3 takes HELM with its own pad; P1 gets ENGINEERING' },
      { padTap: [1, 'up'] }, { check: padTo(1, 'left', `${CUR('titleNode', 1)}.col === 0`), label: 'P2 moves its cursor to HELM' }, { padTap: [1, 'a'] },
      { until: `${G}.crew.owner.helm === 1 && ${G}.crew.owner.weapons === 2`, label: 'P2 takes HELM from P3, who gets WEAPONS' },
      { padTap: [1, 'down'] }, { padTap: [2, 'down'] });
  } else if (n === 2) { // P2 (engineering) takes WEAPONS from P1 (helm + weapons), who keeps HELM
    claim.push({ padTap: [1, 'up'] }, { check: padTo(1, 'left', `${CUR('titleNode', 1)}.col === 1`), label: 'P2 moves its cursor to WEAPONS' }, { padTap: [1, 'a'] },
      { until: `${G}.crew.owner.helm === 0 && ${G}.crew.owner.weapons === 1 && ${G}.crew.owner.eng === 1`, label: 'P2 takes WEAPONS from P1, who keeps HELM' },
      { padTap: [1, 'down'] });
  }
  steps.push(...claim, { shot: `title-${n}p-${tag}.png` });
  for (let i = 0; i < n; i++) steps.push({ padTap: [i, 'a'] });
  steps.push(
    { until: `${G}.mode === 'play'`, timeout: 20000, label: 'everyone ready: launched' },
    { until: `${G}.roleCardsT > 0`, timeout: 5000, label: 'role cards at launch' },
    { shot: `cards-${n}p-${tag}.png` },
    inPlay(n),
    { check: `JSON.stringify(${G}.crew.owner) === ${JSON.stringify(JSON.stringify(n === 1 ? { helm: 0, weapons: 0, eng: 0 } : n === 2 ? { helm: 0, weapons: 1, eng: 1 } : { helm: 1, weapons: 2, eng: 0 }))}`, label: 'the claimed line-up launched' },
    { check: `${G}.players.every((p) => p.roles.join() === ['helm', 'weapons', 'eng'].filter((r) => ${G}.crew.owner[r] === p.seat).join())`, label: 'roles derived from the seats' },
    hudCheck('drawn: each dock panel shows its claimed owner, the no-mission line, the hail prompt at the home planet'),
    { until: `!!localStorage.getItem('galaxia-crew-save-v2')`, timeout: 5000, label: 'the launch saved under the v2 key' },
    { eval: SAMPLER },
    // the helm's own pad flies (P2 in the three-pad line-up, P1 otherwise)
    { stick: [helm, 'l', 0, -1] }, { padDown: [helm, 'rt'] },
    { until: `Math.hypot(${W}.player.vx, ${W}.player.vy) > 5`, timeout: 5000, label: `the helm's pad (P${helm + 1}) flies the ship` },
    { wait: 1000 }, { padUp: [helm, 'rt'] }, { stick: [helm, 'l', 0, 0] },
    { wait: 1000 },
    { check: `${G}.hud.overlaps().length === 0`, label: 'no reserved HUD rectangles overlap (70 11.4)' },
    { check: `${G}.cam.ppu >= 0.5 && ${G}.cam.ppu <= 1.6`, label: 'camera ppu within 0.5 to 1.6' },
    { check: `${G}.scene.camera.view && ${G}.scene.camera.view.enabled && ${G}.scene.camera.view.width === innerWidth`, label: 'one full-width shared view' },
    NO_ERRORS,
    { shot: `play-${n}p-${tag}.png` },
  );
  return { name: `title-${n}p-${tag}`, url: '?seed=5', size, pads: n, steps };
}

// --- ?auto=N for 60 s: the autopilot flies; ships, world, effects, HUD, dock, overlays all draw
function autoRun(n, size = '1280x720', secs = 60) {
  const tag = sfxOf(size);
  return {
    name: `auto${n}${tag}`, url: `?auto=${n}&seed=5`, size,
    steps: [
      inPlay(n),
      { eval: SAMPLER },
      hudCheck('drawn (first look): the strip, the way there, the hail rule and the owner tags'),
      { wait: secs * 500 },
      hudCheck('drawn (half way): the strip, the way there, the hail rule and the owner tags'),
      { shot: `auto${n}${tag}-mid.png` },
      { wait: secs * 500 },
      hudCheck('drawn (at the end): the strip, the way there, the hail rule and the owner tags'),
      { eval: `(() => { const S = window.__smp, p = S.map((s) => s.ppu).sort((a, b) => a - b), px = S.filter((s) => !s.dialog).map((s) => s.px).sort((a, b) => a - b); return { t: Math.round(${W}.c.time), samples: S.length, ppuMin: p[0], ppuMed: p[p.length >> 1], ppuMax: p[p.length - 1], shipPxMed: px[px.length >> 1], callsMax: Math.max(...S.map((s) => s.calls)), overlaps: S.filter((s) => s.ov).length, fps: Math.round(${G}.stats.fps) }; })()` },
      { check: `${W}.c.time > ${secs / 3}`, label: `the sim ran (over ${secs / 3} s of game time; the bot docks and shops too)` },
      { check: `window.__smp.length > 20 && window.__smp.every((s) => s.ppu >= 0.5 - 1e-6 && s.ppu <= 1.6 + 1e-6)`, label: 'ppu stayed within 0.5 to 1.6' },
      ...shipLarge(50),
      { check: `window.__smp.every((s) => s.ov === 0)`, label: 'no reserved HUD rectangles overlapped' },
      { check: `window.__smp.every((s) => s.calls < 100)`, label: 'under 100 draw calls' },
      { check: `${W}.ships.length > 0 && ${G}.scene.ships && ${G}.scene.fx && ${G}.stats.drawCalls > 6`, label: 'ships, world and effects are drawn' },
      { eval: `(${W}.events.push({ type: 'trophy', faction: 'men' }), window.__tf = ${G}.frame, true)` },
      { until: `${G}.frame > window.__tf + 2`, label: 'a frame passed' },
      { check: `localStorage.getItem('galaxia-crew-trophies') === null`, label: '?auto never writes a trophy' },
      DRAWN_EVAL, DRAWN, DOCK_PROBE,
      NO_ERRORS,
      { shot: `auto${n}${tag}.png` },
    ],
  };
}

// --- the HUD at the other sizes of 70 8.10 (ultrawide, 4:3): no reserved rectangle overlaps, the dock keeps its pieces
// inside its panels, nothing throws
const hudSize = (size, n) => ({
  name: `hud-${size}`, url: `?auto=${n}&seed=9`, size,
  steps: [
    inPlay(n), { eval: SAMPLER }, { wait: 15000 },
    { check: `${G}.hud.overlaps().length === 0 && window.__smp.every((s) => s.ov === 0)`, label: 'no reserved HUD rectangles overlap (70 11.4)' },
    { check: `${G}.scene.camera.view && ${G}.scene.camera.view.width === innerWidth`, label: 'one full-width shared view' },
    DOCK_PROBE, NO_ERRORS,
    { shot: `hud-${size}.png` },
  ],
});

// --- the crew's ship is clearly larger than v1 (v1: about 30 to 40 px across at 1280 x 720), measured in flight (not
// under a planet menu) over the autopilot's play (D44): the whole run's median, and at the camera's resting zoom (cruise
// or calm: cam.why '', nothing framed). Only a fight zooms out past cruise; objective and escort framing never does.
const SHIP_PX = (rest) => `window.__smp.filter((s) => s.alive && !s.dialog${rest ? " && s.why === ''" : ''}).map((s) => s.px).sort((a, b) => a - b)`;
// D44 over a sampled run: the median ship size in flight (HUD units = CSS px at 1280 x 720) and objective framing at cruise
const shipLarge = (minPx) => [
  { check: `(() => { const px = ${SHIP_PX(false)}; return px.length >= 20 && px[px.length >> 1] >= ${minPx}; })()`, label: `D44: the median ship size in flight is at least ${minPx} px (v1: about 35)` },
  { check: `(async () => { const { CAM } = await import(location.origin + '/src/render/camera.js'); return window.__smp.every((s) => !['point', 'protect', 'avoid'].includes(s.why) || s.want >= CAM.OBJ_MIN - 1e-6) && CAM.OBJ_MIN >= CAM.CRUISE - 1e-9 && CAM.PROTECT_MIN >= CAM.CRUISE - 1e-9; })()`, label: 'D44: objective and escort framing never zoom out past cruise' },
];
const SHIP_SIZE = {
  name: 'ship-size', url: '?auto=1&seed=7', size: '1280x720',
  steps: [
    inPlay(1), { eval: SAMPLER }, { wait: 30000 },
    { until: `${SHIP_PX(true)}.length >= 40`, timeout: 150000, label: '40 in-flight samples at the resting zoom' },
    { eval: `(() => { const px = ${SHIP_PX(false)}, rp = ${SHIP_PX(true)}, why = {}; for (const s of window.__smp) why[s.why || 'rest'] = (why[s.why || 'rest'] || 0) + 1; return { n: px.length, p25: px[px.length >> 2], med: px[px.length >> 1], p75: px[(px.length * 3) >> 2], restN: rp.length, restMed: rp[rp.length >> 1], why, r: ${W}.player.radius }; })()` },
    { check: `(() => { const px = ${SHIP_PX(true)}; return px.length >= 40 && px[px.length >> 1] >= 60; })()`, label: 'median ship size at the resting zoom at least 60 px (v1: 30 to 40)' },
    ...shipLarge(50),
  ],
};

// --- 70 11.10 in the browser: over a bot fight ppu stays within 0.5 to 1.6 and never reverses direction (by more than
// 0.02) more than once in any 2 s, on the camera's own clock (the dt main.js hands cam.update). A snap (a warp, the tow,
// a new ship or world, a jump past CAM.JUMP) is a cut, not a zoom: the record starts a new stretch there.
const CAM_REC = `(window.__ppu = [], (() => { const c = ${G}.cam, u = c.update; let t = 0; c.update = function (w, h, dt, ...r) {
  const s = w && w.player, snap = !!(this.snapNext || w !== this.world || s !== this.ship || (s && Math.hypot(s.x - this.lastX, s.y - this.lastY) > 1500));
  const v = u.call(this, w, h, dt, ...r); t += dt || 0; if (s && s.alive !== false) window.__ppu.push([t, this.ppu, snap ? 1 : 0]); return v; }; })(), true)`;
const CAM_TURNS = `(() => { const zoomTurns = ${zoomTurns.toString()}; const P = window.__ppu, parts = [[]];
  for (const x of P) { if (x[2] && parts.at(-1).length) parts.push([]); parts.at(-1).push(x); }
  let turns = 0, close = 0;
  for (const S of parts) { if (S.length < 2) continue; const T = zoomTurns(S.map((x) => x[0]), S.map((x) => x[1])); turns += T.length; close += T.filter((t, i) => i > 0 && t - T[i - 1] < 2).length; }
  return { frames: P.length, secs: Math.round(P.at(-1)[0]), cuts: parts.length - 1, turns, close, lo: Math.min(...P.map((x) => x[1])), hi: Math.max(...P.map((x) => x[1])) }; })()`;
const CAM_PUMP = {
  name: 'cam-pump', url: '?scenario=raid&level=3&auto=1&seed=5', size: '1280x720',
  steps: [
    inPlay(1), { eval: CAM_REC }, { wait: 30000 },
    { eval: CAM_TURNS },
    { check: `(() => { const r = ${CAM_TURNS}; return r.frames > 200 && r.turns > 0 && r.close === 0; })()`, label: '70 11.10: ppu never reverses direction more than once in any 2 s of a bot fight' },
    { check: `(() => { const r = ${CAM_TURNS}; return r.lo >= 0.5 - 1e-6 && r.hi <= 1.6 + 1e-6; })()`, label: 'ppu stayed within 0.5 to 1.6 through the fight' },
    NO_ERRORS,
    { shot: 'cam-pump.png' },
  ],
};

// --- the biggest fight: draw calls under 100 (90 9.7)
const FINALE = {
  name: 'finale-cls3', url: '?scenario=finale&cls=3&auto=1&seed=5', size: '1280x720',
  steps: [
    inPlay(1), { eval: SAMPLER }, { wait: 40000 },
    { eval: `(() => { const S = window.__smp; return { n: S.length, callsMax: Math.max(...S.map((s) => s.calls)), ships: ${W}.ships.length, q: ${G}.stats.quality, tris: ${G}.stats.tris }; })()` },
    { check: `window.__smp.length > 10 && window.__smp.every((s) => s.calls < 100)`, label: 'the finale stays under 100 draw calls' },
    NO_ERRORS,
    { shot: 'finale-cls3.png' },
  ],
};

// --- the planet menus: hail opens the hub; every node the sim provides opens on its screen; Back returns
const ROUTE = `(async () => { const M = await import(location.origin + '/src/ui/menus.js'); const n = ${W}.dialog; if (!n) return null; const S = M.screenFor(n); return { id: n.id, kind: n.kind, screen: S ? ['techbay', 'shipyard', 'board', 'pledge'][M.SCREENS.indexOf(S)] : 'talk', rich: M.richReady(n), warned: ${G}.menus.warned.size }; })()`;
const act = (key) => ({ eval: `(() => { const o = ${W}.dialog && ${W}.dialog.options.find((x) => x.key === ${JSON.stringify(key)}); if (!o || o.disabled) return 'no ' + ${JSON.stringify(key)}; o.act(); return ${W}.dialog && ${W}.dialog.id; })()` });
const backTo = (id) => [{ keyTap: 'Escape' }, { until: `${W}.dialog && ${W}.dialog.id === ${JSON.stringify(id)}`, timeout: 8000, label: `Back returns to ${id}` }];
function openNode(key, id, screen, shot) {
  return [
    act(key),
    { until: `${W}.dialog && ${W}.dialog.id === ${JSON.stringify(id)}`, timeout: 6000, label: `${key} opens ${id}` },
    { wait: 900 },
    { eval: ROUTE },
    { check: `(async () => { const M = await import(location.origin + '/src/ui/menus.js'); const n = ${W}.dialog, S = M.screenFor(n); return ${screen === 'talk' ? '!S' : `S === M.SCREENS[${['techbay', 'shipyard', 'board', 'pledge'].indexOf(screen)}] && M.richReady(n)`}; })()`, label: `${id} is drawn by ${screen}` },
    screenCheck(id),
    { shot },
  ];
}
// Space joins the keyboard, Space again readies it and the crew of one launches. Each press repeats until the game has
// acted on it (a loaded machine's slow frames can let one tap fall into the join's release guard).
const kbCaptain = [
  { until: `${G} && ${G}.mode === 'title' && !!${G}.titleNode`, label: 'the title is up' },
  { check: keyTo('Space', `${G}.players.length === 1`, 3, 1500), label: 'kb1 joins with Space' },
  { check: keyTo('Space', `${G}.mode === 'play'`, 4, 2500), label: 'Space readies the keyboard and the crew launches' }, inPlay(1),
];
const hubScreens = (size = '1280x720') => { const sfx = sfxOf(size), sh = (f) => f.replace('.png', `${sfx}.png`); return {
  name: `hub-screens${sfx}`, url: '?seed=5', size,
  steps: [
    ...kbCaptain,
    { until: `!!${W}.nearPlanet && !${W}.hostilesNear`, timeout: 20000, label: 'parked in hail range' },
    hudCheck('drawn: the hail prompt names the planet in range (and the strip, the owner tags)', { hail: true }),
    { keyTap: 'KeyF' }, { until: `${W}.dialog && ${W}.dialog.id === 'hub'`, timeout: 8000, label: 'F hails: the hub opens' },
    { wait: 900 }, screenCheck('hub'), { shot: sh('hub.png') },
    { eval: `(${W}.c.gold = 3000, ${W}.dialog.options.map((o) => o.key))` }, // enough gold that every buy opens its confirm
    ...openNode('missions', 'board', 'board', sh('board.png')),
    act('offer:0'), { until: `${W}.dialog && ${W}.dialog.id === 'brief'`, timeout: 6000, label: 'an offer opens the brief' },
    { wait: 900 }, { eval: ROUTE }, screenCheck('brief'), { shot: sh('brief.png') },
    ...backTo('board'), ...backTo('hub'),
    ...openNode('stores', 'stores', 'talk', sh('stores.png')), ...backTo('hub'),
    ...openNode('tech', 'tech', 'techbay', sh('tech.png')),
    { check: `!!${G}.preview && !!${G}.preview.opts && ${G}.preview.opts.hull`, label: 'the tech bay shows the 3D preview' },
    act('buy:gun'), { until: `${W}.dialog && ${W}.dialog.id === 'techConfirm'`, timeout: 6000, label: 'a buy opens its confirm' },
    { wait: 900 }, { eval: ROUTE }, screenCheck('techConfirm'), { shot: sh('tech-confirm.png') },
    ...backTo('tech'), ...backTo('hub'),
    ...openNode('service', 'service', 'talk', sh('service.png')), ...backTo('hub'),
    ...openNode('allegiance', 'allegiance', 'talk', sh('allegiance.png')), ...backTo('hub'),
    ...openNode('chat', 'chat', 'talk', sh('chat.png')), ...backTo('hub'),
    // the shipyard: dock at a yard world (Bambu)
    { eval: `(() => { const w = ${W}; w.dialog = null; const pl = w.planets.find((p) => p.id === 'bambu'); const s = w.player; s.x = pl.x + pl.radius + 330; s.y = pl.y; s.vx = pl.vx || 0; s.vy = pl.vy || 0; return true; })()` },
    { until: `${W}.nearPlanet && ${W}.nearPlanet.id === 'bambu' && !${W}.hostilesNear`, timeout: 10000, label: 'near Bambu' },
    { eval: `${G}.api.hail(${W})` }, { until: `${W}.dialog && ${W}.dialog.id === 'hub'`, timeout: 6000, label: 'Bambu hub' },
    ...openNode('yard', 'yard', 'shipyard', sh('yard.png')), ...backTo('hub'),
    // the oath: trusted by the Plushies with four missions done
    { eval: `(() => { const c = ${W}.c; c.rep.plush = 60; c.doneBy.plush = 4; ${W}.dialog = null; return true; })()` },
    { eval: `${G}.api.hail(${W})` }, { until: `${W}.dialog && ${W}.dialog.id === 'hub'`, timeout: 6000, label: 'hub again' },
    { eval: `${W}.dialog.options.map((o) => o.key)` },
    ...openNode('oath', 'pledge1', 'pledge', sh('pledge.png')), ...backTo('hub'),
    act('launch'), { until: `!${W}.dialog`, timeout: 6000, label: 'launch leaves the hub' },
    NO_ERRORS, errorsEval,
    { check: `${G}.menus.warned.size === 0`, label: 'no screen fell back after throwing' },
  ],
}; };

// --- the swap screen from the dock button, the pause menu and the planet menu; a take swaps two tags
const swapRoutes = (size = '1280x720') => { const sfx = sfxOf(size), sh = (f) => f.replace('.png', `${sfx}.png`); return {
  name: `swap-routes${sfx}`, url: '?seed=5', size, pads: 2,
  steps: [
    { until: `${G} && ${G}.mode === 'title' && !!${G}.titleNode`, label: 'the title is up' },
    { padTap: [0, 'a'] }, { padTap: [1, 'a'] }, { until: `${G}.players.length === 2`, label: 'two pads' },
    { padTap: [0, 'a'] }, { padTap: [1, 'a'] }, inPlay(2),
    // flight: pad Back opens it; P2 (ENGINEERING) takes HELM; the dock's owner tags follow
    { padTap: [1, 'back'] }, { until: `${G}.crewOpen && ${G}.swapNode && ${G}.swapNode.env.from === 'flight'`, label: 'the swap button opens the swap screen from flight' },
    { wait: 600 }, { shot: sh('swap-flight.png') },
    { check: padTo(1, 'left', `${CUR('swapNode', 1)}.row === 0 && ${CUR('swapNode', 1)}.col === 0`), label: 'P2 moves its cursor to HELM' }, { padTap: [1, 'a'] },
    { until: `${G}.crew.owner.helm === 1`, label: 'P2 takes HELM' },
    { until: `${G}.hud.dockView.own.helm === 1 && ${G}.hud.dockView.tagT.helm > 0`, timeout: 4000, label: "the dock retags: its HELM tag shows P2 and flashes" },
    hudCheck('drawn: the dock panels show the new owners (P2 on HELM)'),
    { shot: sh('swap-take.png') },
    { padTap: [1, 'start'] }, { until: `!${G}.crewOpen`, label: 'Start closes it' },
    { until: `${G}.roleCardsT > 0`, timeout: 4000, label: 'role cards after a changed line-up' },
    { shot: sh('swap-cards.png') },
    { until: `${G}.roleCardsT <= 0`, timeout: 20000, label: 'the role cards end' },
    { check: `${G}.players.find((p) => p.seat === 1).roles.includes('helm')`, label: 'P2 flies now' },
    // pause: Start, then the Swap stations row
    { padTap: [0, 'start'] }, { until: `${G}.paused`, label: 'Start pauses' },
    { padTap: [0, 'down'] }, { padTap: [0, 'a'] },
    { until: `${G}.crewOpen && ${G}.swapNode.env.from === 'pause'`, label: 'the pause menu opens the swap screen' },
    { padTap: [0, 'start'] }, { until: `!${G}.crewOpen && ${G}.paused`, label: 'closing returns to the pause menu' },
    { padTap: [0, 'b'] }, { until: `!${G}.paused`, label: 'B resumes' },
    // the planet menu: hail, then the swap button over the hub, and the hub's own row
    { until: `!!${W}.nearPlanet && !${W}.hostilesNear`, timeout: 20000, label: 'in hail range' },
    { eval: `${G}.api.hail(${W})` }, { until: `${W}.dialog && ${W}.dialog.id === 'hub'`, timeout: 6000, label: 'the hub' },
    { wait: 600 },
    { padTap: [0, 'back'] }, { until: `${G}.crewOpen && ${G}.swapNode.env.from === 'planet'`, label: 'the swap button over the planet menu' },
    { shot: sh('swap-planet.png') },
    { padTap: [0, 'start'] }, { until: `!${G}.crewOpen && ${W}.dialog && ${W}.dialog.id === 'hub'`, label: 'back to the planet menu' },
    act('crew'), { until: `${G}.crewOpen && ${G}.swapNode.env.from === 'planet'`, label: "the hub's Swap stations row" },
    { padTap: [0, 'start'] }, { until: `!${G}.crewOpen && ${W}.dialog && ${W}.dialog.id === 'hub'`, label: 'back to the hub' },
    // the window hidden over the planet menu pauses; one A on Resume resumes and does not also pick a hub row
    { eval: `(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; return ${G}.paused; })()` },
    { until: `${G}.paused && !${G}.pauseFresh`, label: 'hiding the window pauses over the hub' },
    { padTap: [0, 'a'] }, { until: `!${G}.paused`, label: 'A on Resume resumes' },
    { wait: 400 },
    { check: `!${G}.crewOpen && ${W}.dialog && ${W}.dialog.id === 'hub'`, label: 'the same press did not also act on the hub' },
    // FRIENDS AND FOES in the pause menu reads the live campaign, not the last dialog's copy
    act('launch'), { until: `!${W}.dialog`, timeout: 6000, label: 'launch leaves the hub' },
    { eval: `(${W}.c.rep.men = -100, true)` },
    { keyTap: 'Escape' }, { until: `${G}.paused`, label: 'Esc pauses' },
    { until: `(${G}.menus.pauseView.chips.find((c) => c.faction === 'men') || {}).tier === 'HOSTILE'`, timeout: 4000, label: 'the pause menu shows the Men as HOSTILE now' },
    { keyTap: 'Escape' }, { until: `!${G}.paused`, label: 'Esc resumes' },
    NO_ERRORS,
  ],
}; };

// A left click on a rail item (dock.hot, u -> CSS px), through the HUD canvas's own mouse listeners.
const railClick = (name) => `(async () => { const hud = ${G}.hud, r = hud.dockView.hot[${JSON.stringify(name)}], k = hud.k; if (!r || !(r.w > 0)) return false; const x = (r.x + r.w / 2) * k, y = (r.y + r.h / 2) * k, cv = document.getElementById('hud'); const f0 = ${G}.frame; cv.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: x, clientY: y, bubbles: true })); await new Promise((res) => { const g = () => (${G}.frame > f0 + 1 ? res() : setTimeout(g, 30)); g(); }); window.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: x, clientY: y })); return hud.hit(x, y) === ${JSON.stringify(name)}; })()`;

// --- pause menu with How to play; the warp map opens and closes
// The pause screen's SUPPLIES row: ordnance only with a heavy that uses it fitted, as on the top bar (70 7.1, 11 item 6).
const PAUSE_SUPPLIES = { check: `(async () => { ${SEE.eval}; const r = await window.__see.frame(); if (!r) throw new Error('no frame was drawn');
  const M = await import(location.origin + '/src/sim/techdata.js'), p = ${W}.player, hv = p && p.tech && p.tech.heavy && p.tech.heavy.id;
  const ord = !!(hv && M.TECH[hv] && M.TECH[hv].usesOrdnance), row = r.txt.map((t) => t.s).find((x) => x.startsWith('Rations '));
  if (!row) throw new Error('no SUPPLIES row was drawn');
  if (/Ordnance/.test(row) !== ord) throw new Error((ord ? 'no ordnance with ' + hv : 'ordnance shown with no heavy that uses it') + ': ' + row);
  return true; })()`, label: 'the pause SUPPLIES row shows ordnance only with a heavy that uses it (70 7.1)' };
const pauseWarp = (size = '1280x720') => { const sfx = sfxOf(size), sh = (f) => f.replace('.png', `${sfx}.png`); return {
  name: `pause-warp${sfx}`, url: '?seed=5', size,
  steps: [
    ...kbCaptain,
    { keyTap: 'Escape' }, { until: `${G}.paused`, label: 'Esc pauses' },
    { wait: 500 }, { shot: sh('pause.png') },
    PAUSE_SUPPLIES,
    { keyTap: 'KeyS' }, { keyTap: 'KeyS' }, { keyTap: 'Space' },
    { until: `${G}.menus.howto === true`, label: 'How to play' },
    { wait: 500 }, { shot: sh('howto.png') },
    { keyTap: 'Escape' }, { until: `${G}.menus.howto === false && ${G}.paused`, label: 'Back returns to the menu' },
    { keyTap: 'Escape' }, { until: `!${G}.paused`, label: 'Esc resumes' },
    { eval: `(${W}.player.warp = 100, true)` },
    { keyTap: 'KeyT' }, { until: `${G}.warpOpen`, label: 'T opens the warp map' },
    { wait: 600 }, { shot: sh('warp.png') },
    { keyTap: 'KeyT' }, { until: `!${G}.warpOpen`, label: 'T closes it' },
    { keyTap: 'Tab' }, { until: `${G}.crewOpen && ${G}.swapNode.env.from === 'flight'`, label: 'Tab opens the swap screen' },
    { keyTap: 'Tab' }, { until: `!${G}.crewOpen`, label: 'Tab closes it' },
    // the after-mission nudge stays quiet for a solo captain (70 2.8)
    { eval: `(${W}.events.push({ type: 'nudge', name: 'swap' }), window.__nf = ${G}.frame, true)` },
    { until: `${G}.frame > window.__nf + 2`, label: 'a frame passed' },
    { check: `${G}.nudgeT === 0 && !${G}.hud.nudge`, label: 'no swap nudge for a solo captain' },
    // the dock rail with the mouse: SWAP STATIONS / ADD A PLAYER opens the swap screen, PAUSE pauses
    { eval: railClick('swap') }, { until: `${G}.crewOpen && ${G}.swapNode.env.from === 'flight'`, label: "a click on the rail's swap item opens the swap screen" },
    { keyTap: 'Tab' }, { until: `!${G}.crewOpen`, label: 'Tab closes it again' },
    { eval: railClick('pause') }, { until: `${G}.paused`, label: "a click on the rail's PAUSE pauses" },
    { keyTap: 'Escape' }, { until: `!${G}.paused`, label: 'Esc resumes' },
    NO_ERRORS,
  ],
}; };

// --- the flows a family hits on day one: an idle controller's toast and join, a controller dropping out (pause, carry
// on without it, and a lone captain's pad handing over to the keyboard), a warp jump through the map, losing the ship
// and the tow, save and quit to the title, and Continue
const FLOWS = {
  name: 'flows', url: '?seed=5', size: '1280x720', pads: 2,
  steps: [
    { until: `${G} && ${G}.mode === 'title' && !!${G}.titleNode`, label: 'the title is up' },
    { padTap: [0, 'a'] }, { until: `${G}.players.length === 1`, label: 'pad 0 joins' },
    { padTap: [0, 'a'] }, inPlay(1),
    { padTap: [1, 'x'] }, { until: `${G}.toastT > 0 && !!${G}.toast`, label: 'an idle controller gets the rail toast' },
    { check: `${G}.toast.text === 'New controller! Press' && ${G}.toast.chip === 'Back' && ${G}.toast.post === 'to join the crew.'`, label: 'the toast reads "New controller! Press [Back] to join the crew."' },
    { wait: 300 }, { shot: 'flow-toast.png' },
    { padTap: [1, 'back'] }, { until: `${G}.crewOpen`, label: "the idle controller's swap button opens the swap screen" },
    { check: padTo(1, 'a', `${G}.players.length === 2`), label: 'it joins with A' },
    { padTap: [1, 'start'] }, { until: `!${G}.crewOpen`, label: 'Start closes it' }, inPlay(2),
    // a controller drops out
    { eval: `(window.__pads[1].connected = false, true)` },
    { until: `${G}.paused && !!${G}.lostName`, label: 'a lost controller pauses the game' },
    { wait: 400 }, { shot: 'flow-lost.png' },
    { check: padTo(0, 'up', `${G}.menus.pauseSel === 0`), label: 'up to "Carry on without"' }, { padTap: [0, 'a'] },
    { until: `!${G}.paused && ${G}.players.length === 1`, label: 'carry on without it: one player again' },
    { eval: `(window.__pads[1].connected = true, true)` }, inPlay(1),
    // an idle keyboard's Tab is its swap button: the screen opens with its bench slot pulsing (70 2.5)
    { keyTap: 'Tab' }, { until: `${G}.crewOpen && ${G}.swapNode.env.joiner === ${G}.input.kb1`, label: "an idle keyboard's Tab opens the swap screen for it" },
    { keyTap: 'Tab' }, { until: `!${G}.crewOpen`, label: 'Tab closes it' }, inPlay(1),
    // the lone captain's pad drops out: the keyboard takes the ship
    { eval: `(window.__pads[0].connected = false, true)` }, { until: `${G}.paused && !!${G}.lostName`, label: 'the captain\'s pad is lost: paused' },
    { keyTap: 'KeyW' }, { keyTap: 'Space' }, { until: `!${G}.paused && ${G}.players[0].device.type === 'kb1'`, label: 'carry on: the keyboard has the ship' },
    { eval: `(window.__pads[0].connected = true, true)` }, inPlay(1),
    // a warp jump through the map (keyboard captain: T opens it, F jumps)
    { eval: `(${W}.player.warp = 100, ${W}.c.cells = Math.max(${W}.c.cells, 2), true)` },
    { keyTap: 'KeyT' }, { until: `${G}.warpOpen`, label: 'T opens the warp map' },
    { keyTap: 'KeyF' }, { until: `!${G}.warpOpen && (${G}.stats.events.warp || 0) > 0`, label: 'F jumps' },
    { wait: 1500 }, { shot: 'flow-warped.png' },
    // the ship is lost: the tow and the respawn
    { eval: `(async () => { const D = await import(location.origin + '/src/sim/damage.js'); D.killShip(${W}, ${W}.player); return true; })()` },
    { until: `(${G}.stats.events.playerDead || 0) > 0`, label: 'the ship is lost' },
    { wait: 1200 }, { shot: 'flow-dead.png' },
    { until: `(${G}.stats.events.respawn || 0) > 0 && ${W}.player.alive`, timeout: 30000, label: 'towed home and back in the fight' },
    { wait: 1000 }, { shot: 'flow-respawn.png' },
    // save and quit to the title, then Continue
    { keyTap: 'Escape' }, { until: `${G}.paused`, label: 'Esc pauses' },
    { check: keyTo('KeyS', `${G}.menus.pauseSel === 8`, 24, 500), label: 'down to "Save and quit"' },
    { keyTap: 'Space' }, { until: `${G}.mode === 'title' && !!${G}.titleNode`, label: 'back on the title' },
    { check: `!!${G}.save && ${G}.titleNode.st.sel === 'continue'`, label: 'CONTINUE is offered first' },
    { wait: 500 }, { shot: 'flow-title-again.png' },
    { check: keyTo('Space', `${G}.mode === 'play'`, 4, 2500), label: 'Space readies the seated keyboard and the crew launches' }, inPlay(1),
    { check: `${W}.c.time > 0`, label: 'the saved crew continues' },
    NO_ERRORS,
  ],
};

// --- the gallery through main.js
const gallery = (mode, extra = '') => ({
  name: `gallery-${mode}`, url: `?gallery=${mode}${extra}`, size: '1280x720',
  steps: [
    { until: `${G} && ${G}.mode === 'gallery' && (!!${G}.gallery || !!${G}.galleryError)`, timeout: 30000, label: 'the gallery loads' },
    { wait: 6000 },
    { eval: `(() => { const g = ${G}.gallery; const r = g && g.report ? g.report() : null; return { error: ${G}.galleryError, mode: g && g.mode, calls: r && r.calls, missing: r && r.missing, notice: r && r.notice }; })()` },
    { check: `!!${G}.gallery && !${G}.galleryError`, label: 'the gallery runs without an error' },
    ...(mode === 'hulls' ? [{ check: `(() => { const r = ${G}.gallery.report(); return r.ships > 0 && r.over.length === 0 && r.missing.length === 0; })()`, label: 'every hull is built and no model is over its triangle cap (90 10.7 p4)' }] : []),
    ...(mode === 'grey' ? [{ until: `(() => { const r = ${G}.gallery.report(); return Object.keys(r.grey).length > 0 && r.greyOk; })()`, timeout: 10000, label: 'every grey part reads 128 +- 2 (90 10.7 p4)' }] : []),
    { shot: `gallery-${mode}.png` },
  ],
});

// --- a v1 save planted in localStorage still migrates and starts
const FIX = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/v1-saves.json'), 'utf8'));
const V1 = FIX['adventurers-s5-q6'] || Object.values(FIX)[0];
const V1STR = typeof V1 === 'string' ? V1 : JSON.stringify(V1);
const MIGRATE = {
  name: 'v1-migrate', url: '?seed=5', size: '1280x720',
  steps: [
    { until: `${G} && ${G}.mode === 'title'`, label: 'the title is up' },
    { eval: `(localStorage.removeItem('galaxia-crew-save-v2'), localStorage.setItem('galaxia-crew-save-v1', ${JSON.stringify(V1STR)}), setTimeout(() => location.reload(), 50), true)` },
    { wait: 1500 },
    { until: `window.__game && ${G}.mode === 'title' && !!${G}.titleNode`, timeout: 20000, label: 'the title after the reload' },
    { check: "!!localStorage.getItem('galaxia-crew-save-v2') && JSON.parse(localStorage.getItem('galaxia-crew-save-v2')).v === 2", label: 'v2 key written' },
    { check: "localStorage.getItem('galaxia-crew-save-v1') === null && !!localStorage.getItem('galaxia-crew-save-v1-backup')", label: 'v1 removed, backup kept' },
    { check: `!!${G}.save && ${G}.titleNode.st.sel === 'continue'`, label: 'CONTINUE is offered first' },
    { check: keyTo('Space', `${G}.players.length === 1`, 3, 1500), label: 'kb1 joins with Space' },
    { shot: 'v1-title.png' },
    { check: keyTo('Space', `${G}.mode === 'play'`, 4, 2500), label: 'Space readies the keyboard: CONTINUE launches' },
    { until: `${G}.mode === 'play' && ${W}.c.flags.migrated >= 1`, timeout: 20000, label: 'the migrated crew starts' },
    { until: `${W}.dialog && ${W}.dialog.id === 'welcome'`, timeout: 20000, label: 'the welcome node opens' },
    { wait: 800 }, { shot: 'v1-welcome.png' },
    NO_ERRORS,
  ],
};

// --- the warp map with hostiles already close (the firing range): it opens and stays open, and T closes it (70 6.6)
const WARP_THREAT = {
  name: 'warp-threat', url: '?scenario=range&item=storm&mk=1&seed=5', size: '1280x720',
  steps: [
    inPlay(1),
    { check: `(() => { const s = ${W}.player; return ${W}.ships.some((o) => o !== s && o.alive !== false && o.team === 'E' && !o.harmless && Math.hypot(o.x - s.x, o.y - s.y) < 1500); })()`, label: 'hostiles within 1500 wu' },
    { eval: `(${W}.player.warp = 100, true)` },
    { keyTap: 'KeyT' }, { until: `${G}.warpOpen`, label: 'T opens the warp map' },
    { wait: 1500 }, { check: `${G}.warpOpen`, label: 'it stays open (it closes only when a hostile comes close after it opened)' },
    { shot: 'warp-threat.png' },
    { keyTap: 'KeyT' }, { until: `!${G}.warpOpen`, label: 'T closes it' },
    NO_ERRORS,
  ],
};

// --- the walk of 90 10.7 p5 with three real pads: join and launch, hail with the helm's A, the hub, the tech bay (buy,
// confirm, installed), back, the board (offer, brief, accept), launch with the mission on the strip, the shipyard at a
// yard world, and the oath sworn by all three pads holding A together. Every screen is checked for what it drew.
const isDlg = (id) => `!!${W}.dialog && ${W}.dialog.id === ${JSON.stringify(id)}`;
const rowIs = (id, key) => `${isDlg(id)} && ${G}.menus.sel.get(${JSON.stringify(id)}) === ${W}.dialog.options.findIndex((o) => o.key === ${JSON.stringify(key)})`;
const pickRow = (pad, id, key, next, what) => [
  { check: padTo(pad, 'down', rowIs(id, key), 14), label: `the cursor reaches ${key.toUpperCase()} on the ${id}` },
  { check: padTo(pad, 'a', next, 3), label: what || `A on ${key.toUpperCase()}` },
];
const atRest = `!!${W}.nearPlanet && !${W}.hostilesNear && !${W}.dialog && ${W}.player.alive`;
const walk3p = (size = '1280x720') => { const sfx = sfxOf(size), sh = (f) => f.replace('.png', `${sfx}.png`); return {
  name: `walk-3p${sfx}`, url: '?seed=5', size, pads: 3,
  steps: [
    { until: `${G} && ${G}.mode === 'title' && !!${G}.titleNode`, label: 'the title is up' },
    { padTap: [0, 'a'] }, { padTap: [1, 'a'] }, { padTap: [2, 'a'] }, { until: `${G}.players.length === 3`, label: 'three pads join' },
    { shot: sh('walk-title.png') },
    { padTap: [0, 'a'] }, { padTap: [1, 'a'] }, { padTap: [2, 'a'] },
    { until: `${G}.mode === 'play'`, timeout: 20000, label: 'everyone ready: launched' }, inPlay(3),
    { eval: `(${W}.c.encT = 1e9, true)` }, // no random encounter may cut into the walk
    { until: atRest, timeout: 20000, label: 'parked at the home planet' },
    hudCheck('drawn: P1, P2 and P3 on their panels and the hail prompt at the home planet', { hail: true }),
    { shot: sh('walk-flight.png') },
    { check: padTo(0, 'a', isDlg('hub')), label: "the helm's A hails: the hub opens" },
    { wait: 600 }, screenCheck('hub'), { shot: sh('walk-hub.png') },
    { eval: `(${W}.c.gold = 3000, true)` }, // enough gold for a Mk I
    ...pickRow(0, 'hub', 'tech', isDlg('tech')),
    { wait: 600 }, screenCheck('tech'), { shot: sh('walk-tech.png') },
    { check: padTo(0, 'a', isDlg('techConfirm')), label: 'A on the cell under the cursor opens its confirm' },
    { wait: 600 }, screenCheck('techConfirm'), { shot: sh('walk-tech-confirm.png') },
    { eval: `(window.__g0 = ${W}.c.gold, window.__f0 = JSON.stringify(${W}.c.ships[${W}.c.hull].tech), true)` },
    { padTap: [0, 'right'] }, // the cursor starts on the no-change button (70 4.7)
    { check: padTo(0, 'a', `${isDlg('tech')} && ${W}.c.gold < window.__g0`), label: 'yes: paid, and back in the tech bay' },
    { check: `JSON.stringify(${W}.c.ships[${W}.c.hull].tech) !== window.__f0`, label: 'the item is fitted' },
    { check: padTo(0, 'b', isDlg('hub')), label: 'B goes back to the hub' },
    ...pickRow(0, 'hub', 'missions', isDlg('board')),
    { wait: 600 }, screenCheck('board'), { shot: sh('walk-board.png') },
    { check: padTo(0, 'a', isDlg('brief')), label: 'A on an offer opens its brief' },
    { wait: 600 }, screenCheck('brief'), { shot: sh('walk-brief.png') },
    { check: padTo(0, 'a', `!!${W}.c.mission && ${isDlg('hub')}`, 4), label: 'A accepts the mission (the first A finishes the typing)' },
    ...pickRow(0, 'hub', 'launch', `!${W}.dialog`, 'A on LAUNCH leaves the planet'),
    { wait: 1500 },
    hudCheck('drawn: the new mission on the strip with its stage count and the way there', { mission: true }),
    { shot: sh('walk-mission.png') },
    // the shipyard at a yard world (Bambu)
    { eval: `(() => { const w = ${W}, pl = w.planets.find((p) => p.id === 'bambu'), s = w.player; s.x = pl.x + pl.radius + 330; s.y = pl.y; s.vx = pl.vx || 0; s.vy = pl.vy || 0; return true; })()` },
    { until: `${atRest} && ${W}.nearPlanet.id === 'bambu'`, timeout: 10000, label: 'at Bambu' },
    { check: padTo(0, 'a', isDlg('hub'), 4), label: 'A hails Bambu (a mission line first, if any)' },
    ...pickRow(0, 'hub', 'yard', isDlg('yard')),
    { wait: 600 }, screenCheck('yard'), { shot: sh('walk-yard.png') },
    { check: padTo(0, 'b', isDlg('hub')), label: 'B goes back to the hub' },
    // the oath: trusted by the Plushies with four jobs done (set here), hail again, three pads hold A together
    { eval: `(() => { const c = ${W}.c; c.rep.plush = 60; c.doneBy.plush = 4; return true; })()` },
    { check: padTo(0, 'b', `!${W}.dialog`), label: "B on the hub launches (its no-change exit)" },
    { until: atRest, timeout: 10000, label: 'in hail range again' },
    { check: padTo(0, 'a', `${isDlg('hub')} && ${W}.dialog.options[0].key === 'oath'`, 4), label: 'A hails: the hub offers the oath first' },
    ...pickRow(0, 'hub', 'oath', isDlg('pledge1')),
    { wait: 900 }, screenCheck('pledge1'), { shot: sh('walk-oath.png') },
    { padDown: [0, 'a'] }, { padDown: [1, 'a'] }, { padDown: [2, 'a'] },
    { until: isDlg('pledge2'), timeout: 15000, label: 'three pads holding A together swear the oath' },
    { padUp: [0, 'a'] }, { padUp: [1, 'a'] }, { padUp: [2, 'a'] },
    { until: `[0, 1, 2].every((i) => !${G}.input.devices.get('pad' + i).b.a)`, timeout: 4000, label: 'everyone lets go' },
    { wait: 600 }, screenCheck('pledge2'), { shot: sh('walk-promise.png') },
    { check: padTo(0, 'a', isDlg('pledge3')), label: 'A picks an answer' },
    { wait: 900 }, screenCheck('pledge3'), { shot: sh('walk-welcome.png') },
    { check: `${W}.c.ally === 'plush'`, label: 'the crew is sworn to the Plushies' },
    { check: padTo(0, 'a', `!${W}.dialog || ${isDlg('hub')}`), label: 'A on the welcome' },
    { check: padTo(0, 'b', `!${W}.dialog`), label: 'and away' },
    NO_ERRORS,
  ],
}; };

// --- the firing range with a pad captain: each of the 17 tech items at Mk III, one after another on one page (the range
// rebuilt per item), is used with its own button (RT, RB, L3, LB); its moment reaches the sim (the crew's event in
// stats.mine) and its sound reaches the audio router (router.log, tagged by event), with a screenshot of the effect.
const RANGE_LINE = { plasma: 'gun', disint: 'gun', bubble: 'gun', storm: 'gun', scrap: 'gun', singularity: 'heavy', swarm: 'heavy', dragonfire: 'heavy', kegs: 'heavy', aegis: 'defense', nanostitch: 'defense', plate: 'defense', smoke: 'defense', blink: 'drive', springy: 'drive', ram: 'drive', boosters: 'drive' };
const RANGE_USE = { gun: ['rt', 'shot', ['shot', 'chain']], heavy: ['rb', 'heavy', ['heavy', 'flameOn', 'kegDrop']], defense: ['ls', 'gadget', ['gadget', 'smoke']], drive: ['lb', 'maneuver', ['maneuver']] };
const rangeSetup = (id, line) => `(async () => { const S = await import(location.origin + '/src/sim/scenarios.js'), g = ${G}, w = ${W};
  S.buildScenario(w, { kind: 'range', item: '${id}', mk: 3, level: 6, kit: 'men' }); // a stock gun beside a non-gun item
  g.cam.snap(); g.router.log = []; const m = g.stats.mine; for (const k in m) delete m[k]; window.__rf = g.frame;
  return w.player.tech.${line} && w.player.tech.${line}.id === '${id}'; })()`;
const rangeSeen = (ev, tags) => `(${G}.stats.mine.${ev} || 0) > 0 && (${G}.router.log || []).some((l) => ${JSON.stringify(tags)}.some((t) => l.startsWith(t + ' ')))`;
function rangeItems() {
  const steps = [
    inPlay(1),
    { padTap: [0, 'x'] }, // the pad's first input (audio starts on the first input)
    { eval: `(() => { const g = ${G}; g.players[0].device = g.input.devices.get('pad0'); g.input.kb2Active = false; return true; })()` },
    { check: `${G}.players[0].device.id === 'pad0' && !!${G}.audio.ctx`, label: 'pad 0 is the captain and the audio is running' },
  ];
  for (const [id, line] of Object.entries(RANGE_LINE)) {
    const [btn, ev, tags] = RANGE_USE[line], seen = rangeSeen(ev, tags);
    steps.push({ check: rangeSetup(id, line), label: `${id} Mk III fitted on the range` }, { until: `${G}.frame > window.__rf + 3`, label: 'a few frames passed' });
    if (line === 'gun') steps.push({ padDown: [0, 'rt'] }, { until: seen, timeout: 10000, label: `${id}: RT fires (${ev} event and its sound)` }, { wait: 600 }, { shot: `range-${id}.png` }, { padUp: [0, 'rt'] });
    else steps.push({ check: padTo(0, btn, seen, 4), label: `${id}: ${btn.toUpperCase()} uses it (${ev} event and its sound)` }, { wait: 500 }, { shot: `range-${id}.png` });
  }
  steps.push({ eval: `(${G}.router.log || []).slice(-6)` }, NO_ERRORS);
  return { name: 'range-items', url: '?scenario=range&item=plasma&seed=5', size: '1280x720', pads: 1, steps };
}

// --- 3D mode (91): two pads flip the switch on the title and launch into it, the helm flies from the cockpit, the gunner's
// stick is worked the way a thumb would (a hand in the page that sees where the sight is and pushes toward the part) until
// the ENGINE is under the crosshair and then offline, the heavy weapon is fired through its own sight, the pause menu goes
// to the classic view and back, and when a player's pad drops out the crew carries on in the classic view.
// Steers pad i's right stick so that the sight finds a part of ship window.__foe, holding RT when fire is set, until cond.
const hand = (i, part, cond, fire, timeout) => `(async () => { const F = await import(location.origin + '/src/sim/fp.js'), g = ${G}, p = window.__pads[${i}], E = {}, P = {}, t0 = performance.now(); let ok = false;
  const rt = (on) => { p.buttons[7].pressed = on; p.buttons[7].value = on ? 1 : 0; }, push = (v) => (Math.abs(v) < 0.004 ? 0 : Math.sign(v) * Math.min(1, 0.22 + Math.abs(v) * 2.2));
  while (!(ok = !!(${cond})) && performance.now() - t0 < ${timeout}) { const w = g.world, o = window.__foe, V = g.view3; F.eyeOf(w.player, w.fp.sight === 'heavy' ? 'heavy' : 'gun', E);
    const at = F.partPoint(o, ${JSON.stringify(part)}, E.x, E.y, E.z, P) ? P : { x: o.x, y: o.y, z: o.z || 0 }, dx = at.x - E.x, dy = at.y - E.y, ex = Math.atan2(dy, dx) - V.yaw;
    p.axes[2] = push(Math.atan2(Math.sin(ex), Math.cos(ex))); p.axes[3] = -push(Math.atan2(at.z - E.z, Math.hypot(dx, dy)) - V.pitch); rt(${fire}); await new Promise((r) => setTimeout(r, 30)); }
  p.axes[2] = p.axes[3] = 0; rt(false); return ok; })()`;
const RANGE3 = `(async () => { const S = await import(location.origin + '/src/sim/scenarios.js'), w = ${W}, info = S.buildScenario(w, { kind: 'range', level: 4, kit: 'men', fleet: 'plush' }), s = w.player;
  const o = w.byId.get(info.foes[1]), a = Math.atan2(o.y - s.y, o.x - s.x); o.a = a + 0.35; o.shCapBase = 0; o.shFore = o.shAft = 0; // its back half turned to the crew, shields down
  s.tech.heavy = { id: 'singularity', mk: 1 }; w.nearPlanet = null; window.__foe = o; window.__r3 = o.radius; const m = ${G}.stats.mine; for (const k in m) delete m[k]; ${G}.rig.snap(); return !!w.fp && o.type === 'frigate'; })()`;
const VIEW_ROW = `${G}.menus.pauseSel === 3`; // Resume, Swap stations, How to play, View
const viaPause = (view, shot) => [
  { padTap: [0, 'start'] }, { until: `${G}.paused`, label: 'Start pauses' },
  { check: padTo(0, 'down', VIEW_ROW, 5), label: 'down to View' }, ...(shot ? [{ wait: 300 }, { shot }] : []),
  { check: padTo(0, 'a', `!${G}.paused`, 2), label: 'A changes the view and closes the menu' },
  { until: `${G}.view === '${view}' && !!${W}.fp === ${view === '3d'}`, label: `the crew flies in the ${view} view` }, inPlay(2),
];
const CREW_3D = (size = '1280x720') => { const sh = (n) => n.replace('.png', `${sfxOf(size)}.png`); return {
  name: `3d-crew${sfxOf(size)}`, url: '?seed=5', size, pads: 2,
  steps: [
    { until: `${G} && ${G}.mode === 'title' && !!${G}.titleNode`, label: 'the title is up' },
    { padTap: [0, 'a'] }, { until: `${G}.players.length === 1`, label: 'pad 0 joins' },
    { padTap: [0, 'x'] }, { wait: 300 }, { check: `${G}.titleNode.data.view === 'classic'`, label: 'one player alone cannot launch in 3D' },
    { padTap: [1, 'a'] }, { until: `${G}.players.length === 2`, label: 'pad 1 joins' },
    { check: padTo(1, 'x', `${G}.titleNode.data.view === '3d'`), label: 'X flips the switch to 3D' },
    { wait: 500 }, { shot: sh('3d-title.png') },
    { padTap: [0, 'x'] }, { until: `${G}.titleNode.data.view === 'classic'`, label: 'and back' },
    { check: padTo(0, 'x', `${G}.titleNode.data.view === '3d'`), label: 'and to 3D again' },
    { padTap: [0, 'start'] }, { padTap: [1, 'start'] },
    { until: `${G}.mode === 'play' && ${G}.view === '3d' && !!${W}.fp`, label: 'both ready: the crew launches in 3D' }, inPlay(2),
    { check: `${G}.crew.owner.helm !== ${G}.crew.owner.weapons`, label: 'one flies and the other shoots: each has a window' },
    // the helm: the stick turns the ship to the side it is pushed, and up is go
    { eval: `(window.__h = ${G}.crew.owner.helm, window.__g = ${G}.crew.owner.weapons, window.__a = ${W}.player.a, window.__h === 0 && window.__g === 1)` },
    { stick: [0, 'l', 1, 0] }, { until: `${W}.player.a - window.__a > 0.25`, label: 'the stick pushed right turns the ship right' },
    { stick: [0, 'l', 0, -1] }, { until: `Math.hypot(${W}.player.vx - (${W}.nearPlanet ? ${W}.nearPlanet.vx || 0 : 0), ${W}.player.vy) > 25`, timeout: 20000, label: 'pushed up, it flies' },
    { shot: sh('3d-fly.png') }, { stick: [0, 'l', 0, 0] },
    NO_ERRORS,
    // the gunner, on the firing range
    { check: RANGE3, label: 'on the range: a frigate with its engines half turned to the crew' }, { wait: 800 },
    { check: hand(1, 'engine', `${W}.fp.hit.ship === window.__foe && ${W}.fp.hit.part === 'engine'`, false, 40000), label: 'the stick brings the ENGINE under the crosshair' },
    { shot: sh('3d-engine.png') },
    { check: hand(1, 'engine', `window.__foe.stations.find((q) => q.id === 'engine').offline`, true, 60000), label: 'firing at it puts the engine offline' },
    { wait: 200 }, { shot: sh('3d-offline.png') },
    { check: padTo(1, 'x', `${W}.fp.sight === 'heavy'`), label: 'X changes to the heavy sight' },
    { wait: 700 }, { shot: sh('3d-heavy-sight.png') },
    { check: hand(1, 'none', `(${G}.stats.mine.heavy || 0) > 0`, true, 20000), label: 'the trigger fires the heavy weapon through its sight' },
    { wait: 900 }, { shot: sh('3d-heavy.png') },
    { check: `(${G}.stats.mine.heavy || 0) === 1`, label: 'once' },
    { check: padTo(1, 'x', `${W}.fp.sight === 'gun'`), label: 'X changes back to the main gun' },
    // the pause menu: to the classic view and back
    ...viaPause('classic', sh('3d-pause.png')),
    { check: `window.__foe.radius < window.__r3 && ${G}.scene.camera.view.width === innerWidth`, label: 'one shared view, ships at their classic size' },
    { wait: 500 }, { shot: sh('3d-classic.png') }, NO_ERRORS,
    ...viaPause('3d'),
    { check: `Math.abs(window.__foe.radius - window.__r3) < 1e-6`, label: 'ships at their 3D size again' },
    { wait: 500 }, { shot: sh('3d-back.png') },
    // a player leaves
    { eval: `(window.__pads[1].connected = false, true)` }, { until: `${G}.paused && !!${G}.lostName`, label: 'a lost controller pauses the game' },
    { check: padTo(0, 'up', `${G}.menus.pauseSel === 0`), label: 'up to "Carry on without"' }, { padTap: [0, 'a'] },
    { until: `!${G}.paused && ${G}.players.length === 1 && ${G}.view === 'classic' && !${W}.fp`, label: 'one player left: the view from above' },
    { check: `!!${G}.toast && ${G}.toast.text.startsWith('3D needs two players')`, label: 'and the crew is told why' },
    { wait: 500 }, { shot: sh('3d-alone.png') },
    NO_ERRORS,
  ],
}; };
// A 3D raid flown by the bots: both windows drawn within the budget: under 260 draw calls for the whole page. Measured peaks are
// 215 to 240 at a steady 60 frames a second, more than half of them the faraway planets, each 10 to 13 parts with its face.
const RAID_3D = (size = '1280x720') => ({
  name: `3d-raid${sfxOf(size)}`, url: '?scenario=raid&level=6&view=3d&auto=2&seed=5', size,
  steps: [
    inPlay(2), { check: `!!${W}.fp`, label: 'the raid is in 3D' },
    { eval: `(window.__dc = [], setInterval(() => { if (${G}.mode === 'play' && ${W} && ${W}.fp) window.__dc.push(${G}.stats.drawCalls); }, 200), true)` },
    { wait: 12000 }, { shot: `3d-raid-a${sfxOf(size)}.png` }, { wait: 12000 }, { shot: `3d-raid-b${sfxOf(size)}.png` }, { wait: 6000 },
    { eval: `(() => { const d = window.__dc.slice().sort((a, b) => a - b); return { samples: d.length, median: d[d.length >> 1], max: d[d.length - 1], fps: Math.round(${G}.stats.fps) }; })()` },
    { check: `window.__dc.length > 20 && Math.max(...window.__dc) < 260`, label: 'under 260 draw calls for both windows' },
    NO_ERRORS,
  ],
});

export const SCENARIOS = [
  titlePads(1, '1280x720'), titlePads(2, '1280x720'), titlePads(3, '1280x720'),
  titlePads(1, '1920x1080'), titlePads(2, '1920x1080'), titlePads(3, '1920x1080'),
  autoRun(1), autoRun(2), autoRun(3), autoRun(3, '1920x1080'),
  hudSize('2560x1080', 3), hudSize('1024x768', 2),
  SHIP_SIZE, FINALE, CAM_PUMP,
  hubScreens(), hubScreens('1920x1080'), swapRoutes(), swapRoutes('1920x1080'), pauseWarp(), pauseWarp('1920x1080'),
  WARP_THREAT, FLOWS, CREW_3D(), RAID_3D(), CREW_3D('1920x1080'), RAID_3D('1920x1080'), walk3p(), gallery('hulls', '&stats=1'), gallery('grey'), gallery('range'),
  MIGRATE,
];

// p6 (90 10.7: p5 at every size of 70 8.10): the walks and screens again at the ultrawide and 4:3 sizes (1280 x 720 and
// 1920 x 1080 are in the list above), plus every tech item on the firing range. Run by `npm run smoke -- p6 | all`
// (tests/smoke/scenarios.mjs), not by this file's own browser stage.
export const P6 = [
  ...['2560x1080', '1024x768'].flatMap((size) => [titlePads(3, size), autoRun(3, size), hubScreens(size), swapRoutes(size), pauseWarp(size), walk3p(size)]),
  rangeItems(),
];

// Expand the runner's own steps into shot.mjs steps; checks become evals that print true / false.
function expand(steps) {
  const out = [], labels = [];
  for (const st of steps) {
    if (st.check != null) { out.push({ eval: `(async () => !!(await (${st.check})))()`, check: true }); labels.push(st.label || st.check); }
    else if (st.until != null) { out.push({ eval: until(st.until, st.timeout || 15000), check: true }); labels.push(`${st.label || st.until} (within ${(st.timeout || 15000) / 1000} s)`); }
    else if (st.padTap) {
      const [i, b] = st.padTap, d = PAD(i);
      // seen: held, or swallowed by the release guard (a press that opens a screen is down for one frame only)
      const q = JSON.stringify(b);
      out.push({ padDown: [i, b] }, { eval: until(`${d} && (${d}.b[${q}] || ${d}.guarded.has(${q}))`, 4000) }, { padUp: [i, b] }, { eval: until(`${d} && !${d}.b[${q}]`, 4000) });
    } else if (st.keyTap) { // a key tap is queued by the page's keydown; wait two frames so a poll has read it
      out.push({ eval: `(window.__kf = ${G}.frame, true)` }, { key: st.keyTap }, { eval: until(`${G}.frame > window.__kf + 1`, 4000) });
    } else if (st.shot) out.push({ shot: join(OUT, st.shot) });
    else out.push(st);
  }
  return { out, labels };
}

// The same steps for tests/smoke/run.mjs (`npm run smoke -- p4 | p5`, scenarios.mjs), which knows only shot.mjs steps,
// { check: 'sync expr', label } and { shot: 'file.png' }: a check or until is awaited in the page into window.__ok,
// then checked; press steps are expanded as above.
export function portable(steps) {
  const out = [];
  for (const st of steps) {
    // __ok is reset first, so a check that throws (its reason prints as an EVAL ERROR) fails instead of reading the last one
    if (st.check != null) out.push({ eval: `(async () => { window.__ok = false; window.__ok = !!(await (${st.check})); return window.__ok; })()` }, { check: 'window.__ok === true', label: st.label || st.check });
    else if (st.until != null) out.push({ eval: `(async () => { window.__ok = false; window.__ok = await ${until(st.until, st.timeout || 15000)}; return window.__ok; })()` }, { check: 'window.__ok === true', label: `${st.label || st.until} (within ${(st.timeout || 15000) / 1000} s)` });
    else if (st.padTap || st.keyTap) { const e = expand([st]).out; for (const x of e) out.push(x); }
    else out.push(st);
  }
  return out;
}
export const portableScenario = (sc) => ({ ...sc, steps: portable(sc.steps) });

function runShot(url, steps, size, pads) {
  const args = [SHOT, url, JSON.stringify(steps), '--size', size];
  if (pads) args.push('--pads', String(pads));
  return new Promise((ok) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => ok({ code, out }));
  });
}

async function browser() {
  mkdirSync(OUT, { recursive: true });
  const server = await serve(ROOT, 0);
  console.log(`ui smoke: serving the repo at ${server.url} (private port)`);
  try {
    for (const sc of SCENARIOS) {
      if (filter && !sc.name.includes(filter)) continue;
      const t0 = Date.now();
      const { out: steps, labels } = expand(sc.steps);
      const { code, out } = await runShot(server.url + sc.url, steps, sc.size || '1280x720', sc.pads || 0);
      const lines = out.split('\n');
      const evals = lines.filter((l) => l.startsWith('EVAL:') || l.startsWith('EVAL ERROR:'));
      const problems = [], shown = [];
      let k = 0;
      for (const st of steps) {
        if (st.eval == null) continue;
        const line = evals.shift() || 'EVAL ERROR: no result';
        if (st.check) { const label = labels[k++]; if (line !== 'EVAL: true') problems.push(`check failed: ${label}${line.startsWith('EVAL ERROR') ? ` (${line.slice(12).trim()})` : ''}`); }
        else if (line.startsWith('EVAL ERROR')) problems.push(line);
        else if (line !== 'EVAL: true' && line !== 'EVAL: false') shown.push(line);
        if (!st.check && line === 'EVAL: false') problems.push('a press or key never reached the game');
      }
      for (const l of lines) if (/^\[(exception|console\.error|log\.error)\]/.test(l)) problems.push(l);
      if (code !== 0 && !problems.length) problems.push(`shot.mjs exited with ${code}`);
      say(!problems.length, sc.name, `${sc.url || '(title)'} ${sc.size || '1280x720'}${sc.pads ? ` pads ${sc.pads}` : ''} (${Math.round((Date.now() - t0) / 1000)} s)`);
      for (const l of shown) console.log(`      ${l.slice(0, 400)}`);
      for (const p of problems.slice(0, 12)) console.log(`      ${p.slice(0, 400)}`);
      const warns = lines.filter((l) => l.startsWith('[console.warning]')); // shown, not failed: the error arrays are the checks
      for (const l of warns.slice(0, 4)) console.log(`      warn ${l.slice(18, 300)}`);
      if (warns.length > 4) console.log(`      warn (${warns.length - 4} more)`);
    }
  } finally { await server.close(); }
}

// Run only when started directly (scenarios.mjs imports the list for run.mjs).
if (isMain(import.meta.url)) {
  if (!onlyBrowser && (!filter || 'logic'.includes(filter))) await logic();
  if (!onlyLogic) await browser();
  console.log(`\nui smoke: ${failed ? `${failed} failed` : 'all passed'}; screenshots in ${OUT}`);
  process.exit(failed ? 1 : 0);
}
