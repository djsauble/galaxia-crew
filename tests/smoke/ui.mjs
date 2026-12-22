// The wiring phase's gate in one self-contained runner (90 9.7 / 9.8 presentation rows, 70 §11): the real game
// (index.html) on the new presentation. Usage:
//   node tests/smoke/ui.mjs [name-filter] [--logic] [--browser]   (no filter: everything, about 25 minutes)
// Two stages:
//   logic    Node only: the swap screen and the title picker driven headless with fake devices (seat fuzz through the
//            screens' options, joins, takes, rotate, leave by hold, the ready countdown), and the Menus router's table.
//   browser  serves the repo on a private free port (serve.mjs), runs each scenario through shot.mjs (headless Chrome,
//            fake pads), and fails on any page exception, console error or check that is not true (console warnings
//            are listed, not failed: the main, HUD, scene and screen error arrays are the checks). Screenshots go to
//            tests/smoke/out/ui/. Scenarios: title-Np-{720,1080} (pads join and claim stations, launch, one shared view),
//            autoN (60 s of the autopilot: ppu, ship size, draw calls, overlaps, every layer drew, dock containment),
//            hud-WxH (70 8.10's ultrawide and 4:3 sizes), ship-size, finale-cls3 (draw calls), hub-screens[-1080]
//            (every planet node on its screen, Back returns), swap-routes[-1080] (flight, pause and planet routes, a
//            take retags the dock, a hidden window over the hub), pause-warp[-1080] (How to play, warp map, Tab, rail
//            clicks), warp-threat (the map over close hostiles), flows (idle controller
//            toast and join, a lost controller, warp jump, losing the ship, save and quit, Continue), gallery-*,
//            v1-migrate.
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
  }
  say(problems.length === 0, 'logic: swap screen, title picker, menus router', problems.length ? '\n      ' + problems.slice(0, 10).join('\n      ') : '');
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
const SAMPLER = `(window.__smp = window.__smp || [], window.__smpT || (window.__smpT = setInterval(() => { try { const g = ${G}; if (g.mode !== 'play' || !g.world) return; const s = g.world.player, c = g.cam, f = g.scene.poolStats(), sc = g.scene; window.__smp.push({ ppu: c.ppu, px: s ? 2 * s.radius * c.pxPerUnit / (g.hud.k || 1) : 0, calls: g.stats.drawCalls, ov: g.hud.overlaps().length, alive: !!(s && s.alive), dialog: !!g.world.dialog, views: sc.ships.views.size, ships: g.world.ships.reduce((n, x) => n + (x.alive !== false && !x.gone ? 1 : 0), 0), why: c.why, domes: f.domes[0], parts: f['P+'][0] + f['P~'][0] + f['Q+ over'][0] + f['Q~'][0], bolts: f.bolts[0], arrows: g.hud.overlays.nArrows }); } catch (e) {} }, 250)), true)`;
// The layers all drew over the run: every sim ship has a view, the planets, sun, belt and sky are built, shield domes and
// particles were seen, the dock has its three panels and the overlays queued edge arrows.
const DRAWN = { check: `(() => { const S = window.__smp, sc = ${G}.scene, w = ${W}, d = ${G}.hud.dock; const max = (k) => Math.max(...S.map((s) => s[k])); return S.length > 20 && S.every((s) => s.views >= s.ships) && sc.bodies.planets.size === w.planets.length && !!sc.bodies.sun && (!w.asteroids || !w.asteroids.length || !!sc.bodies.rocks) && !!sc.sky && max('domes') > 0 && max('parts') > 0 && max('arrows') > 0 && d.helm.w > 0 && d.weapons.w > 0 && d.eng.w > 0; })()`, label: 'ships, planets, sun, sky, shield domes, particles, the dock and edge arrows all drew' };
const DRAWN_EVAL = { eval: `(() => { const S = window.__smp, max = (k) => Math.max(...S.map((s) => s[k])); return { views: max('views'), ships: max('ships'), domes: max('domes'), particles: max('parts'), bolts: max('bolts'), arrows: max('arrows'), planets: ${G}.scene.bodies.planets.size }; })()` };
const NO_ERRORS = { check: `${G}.errors.length === 0 && ${G}.hud.errors.length === 0 && ${G}.scene.errors.length === 0 && ${G}.menus.warned.size === 0`, label: 'no main, HUD, scene or screen errors' };
// 70 11.4 plus dock containment: for 3 s every piece the dock draws must stay inside its own panel (hudkit's probe).
const DOCK_PROBE = { check: `new Promise((res) => { const hud = ${G}.hud, d = hud.dockView, bad = []; let seen = 0; hud.kit.probe = (x, y, w, h) => { const z = d.zone; if (!z) return; seen++; if (x < z.x - 1 || y < z.y - 1 || x + w > z.x + z.w + 1 || y + h > z.y + z.h + 1) bad.push(1); }; setTimeout(() => { hud.kit.probe = null; res(seen > 50 && bad.length === 0); }, 3000); })`, label: 'every dock piece stays inside its panel (3 s)' };
const errorsEval = { eval: `({ main: ${G}.errors, hud: ${G}.hud.errors, scene: ${G}.scene.errors })` };
const inPlay = (n) => ({ until: `${G}.mode === 'play' && ${G}.roleCardsT <= 0 && ${G}.players.length === ${n}`, timeout: 40000, label: `in flight with ${n} player${n > 1 ? 's' : ''}` });

// --- title: pads join; each claims a station with its own controller; launch into one shared view
function titlePads(n, size) {
  const tag = size === '1920x1080' ? '1080' : '720';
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
    { eval: SAMPLER },
    { stick: [0, 'l', 0, -1] }, { padDown: [0, 'rt'] }, { wait: 1500 }, { padUp: [0, 'rt'] }, { stick: [0, 'l', 0, 0] },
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
  const tag = size === '1920x1080' ? '-1080' : '';
  return {
    name: `auto${n}${tag}`, url: `?auto=${n}&seed=5`, size,
    steps: [
      inPlay(n),
      { eval: SAMPLER },
      { wait: secs * 500 },
      { shot: `auto${n}${tag}-mid.png` },
      { wait: secs * 500 },
      { eval: `(() => { const S = window.__smp, p = S.map((s) => s.ppu).sort((a, b) => a - b), px = S.filter((s) => !s.dialog).map((s) => s.px).sort((a, b) => a - b); return { t: Math.round(${W}.c.time), samples: S.length, ppuMin: p[0], ppuMed: p[p.length >> 1], ppuMax: p[p.length - 1], shipPxMed: px[px.length >> 1], callsMax: Math.max(...S.map((s) => s.calls)), overlaps: S.filter((s) => s.ov).length, fps: Math.round(${G}.stats.fps) }; })()` },
      { check: `${W}.c.time > ${secs / 3}`, label: `the sim ran (over ${secs / 3} s of game time; the bot docks and shops too)` },
      { check: `window.__smp.length > 20 && window.__smp.every((s) => s.ppu >= 0.5 - 1e-6 && s.ppu <= 1.6 + 1e-6)`, label: 'ppu stayed within 0.5 to 1.6' },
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
// under a planet menu) at the camera's resting zoom (cruise or calm: cam.why '', nothing framed), over at least 40
// samples (10 s) of the autopilot's play. Fights and objective framing zoom out by design (70 3.0: a point or an escort
// holds 0.7 to 0.8), so the whole-run median depends on the mission the bot flies: it is reported, not checked.
const SHIP_PX = (rest) => `window.__smp.filter((s) => s.alive && !s.dialog${rest ? " && s.why === ''" : ''}).map((s) => s.px).sort((a, b) => a - b)`;
const SHIP_SIZE = {
  name: 'ship-size', url: '?auto=1&seed=7', size: '1280x720',
  steps: [
    inPlay(1), { eval: SAMPLER }, { wait: 30000 },
    { until: `${SHIP_PX(true)}.length >= 40`, timeout: 150000, label: '40 in-flight samples at the resting zoom' },
    { eval: `(() => { const px = ${SHIP_PX(false)}, rp = ${SHIP_PX(true)}, why = {}; for (const s of window.__smp) why[s.why || 'rest'] = (why[s.why || 'rest'] || 0) + 1; return { n: px.length, p25: px[px.length >> 2], med: px[px.length >> 1], p75: px[(px.length * 3) >> 2], restN: rp.length, restMed: rp[rp.length >> 1], why, r: ${W}.player.radius }; })()` },
    { check: `(() => { const px = ${SHIP_PX(true)}; return px.length >= 40 && px[px.length >> 1] >= 45; })()`, label: 'median ship size at the resting zoom at least 45 px (v1: 30 to 40)' },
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
    { shot },
  ];
}
const kbCaptain = [
  { until: `${G} && ${G}.mode === 'title' && !!${G}.titleNode`, label: 'the title is up' },
  { keyTap: 'Space' }, { until: `${G}.players.length === 1`, label: 'kb1 joins' },
  { keyTap: 'Space' }, inPlay(1),
];
const hubScreens = (size = '1280x720') => { const sfx = size === '1280x720' ? '' : '-1080', sh = (f) => f.replace('.png', `${sfx}.png`); return {
  name: `hub-screens${sfx}`, url: '?seed=5', size,
  steps: [
    ...kbCaptain,
    { until: `!!${W}.nearPlanet && !${W}.hostilesNear`, timeout: 20000, label: 'parked in hail range' },
    { keyTap: 'KeyF' }, { until: `${W}.dialog && ${W}.dialog.id === 'hub'`, timeout: 8000, label: 'F hails: the hub opens' },
    { wait: 900 }, { shot: sh('hub.png') },
    { eval: `(${W}.c.gold = 3000, ${W}.dialog.options.map((o) => o.key))` }, // enough gold that every buy opens its confirm
    ...openNode('missions', 'board', 'board', sh('board.png')),
    act('offer:0'), { until: `${W}.dialog && ${W}.dialog.id === 'brief'`, timeout: 6000, label: 'an offer opens the brief' },
    { wait: 900 }, { eval: ROUTE }, { shot: sh('brief.png') },
    ...backTo('board'), ...backTo('hub'),
    ...openNode('stores', 'stores', 'talk', sh('stores.png')), ...backTo('hub'),
    ...openNode('tech', 'tech', 'techbay', sh('tech.png')),
    { check: `!!${G}.preview && !!${G}.preview.opts && ${G}.preview.opts.hull`, label: 'the tech bay shows the 3D preview' },
    act('buy:gun'), { until: `${W}.dialog && ${W}.dialog.id === 'techConfirm'`, timeout: 6000, label: 'a buy opens its confirm' },
    { wait: 900 }, { eval: ROUTE }, { shot: sh('tech-confirm.png') },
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
const swapRoutes = (size = '1280x720') => { const sfx = size === '1280x720' ? '' : '-1080', sh = (f) => f.replace('.png', `${sfx}.png`); return {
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
const pauseWarp = (size = '1280x720') => { const sfx = size === '1280x720' ? '' : '-1080', sh = (f) => f.replace('.png', `${sfx}.png`); return {
  name: `pause-warp${sfx}`, url: '?seed=5', size,
  steps: [
    ...kbCaptain,
    { keyTap: 'Escape' }, { until: `${G}.paused`, label: 'Esc pauses' },
    { wait: 500 }, { shot: sh('pause.png') },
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
    { check: keyTo('KeyS', `${G}.menus.pauseSel === 7`, 12, 150), label: 'down to "Save and quit"' },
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
    { keyTap: 'Space' }, { until: `${G}.players.length === 1`, label: 'kb1 joins' },
    { shot: 'v1-title.png' },
    { keyTap: 'Space' },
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

export const SCENARIOS = [
  titlePads(1, '1280x720'), titlePads(2, '1280x720'), titlePads(3, '1280x720'),
  titlePads(1, '1920x1080'), titlePads(2, '1920x1080'), titlePads(3, '1920x1080'),
  autoRun(1), autoRun(2), autoRun(3), autoRun(3, '1920x1080'),
  hudSize('2560x1080', 3), hudSize('1024x768', 2),
  SHIP_SIZE, FINALE,
  hubScreens(), hubScreens('1920x1080'), swapRoutes(), swapRoutes('1920x1080'), pauseWarp(), pauseWarp('1920x1080'),
  WARP_THREAT, FLOWS, gallery('hulls', '&stats=1'), gallery('range'),
  MIGRATE,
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
    if (st.check != null) out.push({ eval: `(async () => (window.__ok = !!(await (${st.check}))))()` }, { check: 'window.__ok === true', label: st.label || st.check });
    else if (st.until != null) out.push({ eval: `(async () => (window.__ok = await ${until(st.until, st.timeout || 15000)}))()` }, { check: 'window.__ok === true', label: `${st.label || st.until} (within ${(st.timeout || 15000) / 1000} s)` });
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
        if (st.check) { const label = labels[k++]; if (line !== 'EVAL: true') problems.push(`check failed: ${label}`); }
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
