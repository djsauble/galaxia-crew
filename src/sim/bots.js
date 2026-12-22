// Bot crew: plays all three stations through the section 5 control struct (smart: true). Used by the
// headless sweeps and tests, the autopilot and ?auto=. Precedence (D2, 30 §6): a mission hint's targets,
// spare, part, holdFire, power, focus and point come first; no heavy, gadget or maneuver while sneaking;
// no heavy while holding fire; otherwise the 10 11.2 triggers, gated by the skill's tricks and react (20 9.1).
import { angDiff, clamp, makeRng } from './util.js';
import { SUN } from './data.js';
import { hostile, isThreat, stationOff } from './core.js';
import { shieldDelayFor } from './ships.js';
import { THREAT } from './fleetdata.js';
import { blankControls, powerDonor } from './crew.js';
import { gunReach } from './weapons.js';
import { missionHint } from './missions.js';
import { missionBehaviour } from './botmission.js';
import { wildHint, scanningSite } from './wilds.js';

export const SKILLS = Object.freeze({
  //    v1 fields                                                                     20 9.1
  kid: Object.freeze({ aimLag: 0.45, aimErr: 0.22, duty: 0.6, strafe: 0.5, eng: 0.4, range: 330, tricks: 0.35, react: 1.2, flank: false }),
  ok: Object.freeze({ aimLag: 0.2, aimErr: 0.1, duty: 0.85, strafe: 0.85, eng: 0.8, range: 380, tricks: 0.8, react: 0.5, flank: true }),
  ace: Object.freeze({ aimLag: 0.05, aimErr: 0.03, duty: 1, strafe: 1, eng: 1, range: 400, tricks: 1, react: 0.2, flank: true }),
});

// Fighting distance by gun (10 11.2), scaled by the skill's range / 380. Reach falls back to the spec numbers.
const FIGHT = { plasma: 380, disint: 420, bubble: 400, storm: 360, scrap: 190 };
const REACH = { plasma: 950, disint: 620, bubble: 700, storm: 520, scrap: 380 };
const GADGET = { aegis: 'overcharge', nanostitch: 'patchup', plate: 'brace', smoke: 'smokescreen' };
const MANEUVER = { blink: 'blink', springy: 'boing', ram: 'ramspeed', boosters: 'afterburn' };
const ORDNANCE = { singularity: 1, swarm: 1, kegs: 1 };
const POWER_SYS = ['guns', 'engines', 'shields', 'radar'];
const ROWS = ['guns', 'engines', 'shields', 'radar', 'cell']; // the smart cursor rows (10 §9)
const FOCI = ['aft', 'even', 'fore'];
const WINDOW = { ram: 2.2, singularity: 2.5, dragonfire: 2, boing: 1.5, swarm: 3 }; // telegraph response length

const trig = () => ({ on: false, go: false, rollT: 0, pressT: 0 });
const tele = () => ({ id: 0, kind: null, t0: 0, x: 0, y: 0, cont: false, now: false });

export function makeBot(skill = 'ok', seed = 1) {
  const k = SKILLS[skill] || SKILLS.ok;
  const n = (seed >>> 0) * 4;
  const out = blankControls();
  Object.assign(out.helm, { sx: 0, sy: 0, boost: 0, brake: 0, maneuver: false });
  Object.assign(out.weapons, { ax: 0, ay: 0, fire: false, heavy: false, sub: false });
  Object.assign(out.eng, { up: false, down: false, left: false, right: false, push: null, repair: false, smart: true, focusStep: 0, focusCycle: false, gadget: false, cell: false });
  return {
    skill: SKILLS[skill] ? skill : 'ok', k, seed, out,
    // one stream per station, so a change in one decision does not reshuffle the others
    rHelm: makeRng(n + 1), rAim: makeRng(n + 2), rEng: makeRng(n + 3), rTrick: makeRng(n + 4),
    t: 0, aim: 0, aimSet: false, dir: 1, noise: 0, noiseT: 0, fireOn: true, fireT: 0, subT: 0,
    engT: 0, focusT: 0, pwrT: 0, cellT: 0, want: { guns: 0, engines: 0, shields: 0, radar: 0 }, planned: false,
    heavy: trig(), gadget: trig(), maneuver: trig(),
    hist: new Float32Array(7), histI: 0, histT: 0, histN: 0,
    pend: [tele(), tele(), tele(), tele()],
    tgtId: null, beh: null,
    fp: { turn: null, yaw: NaN, pitch: 0, sight: 'gun', part: null }, // 3D mode's controls (fp.js): a flat aim, and the part it is after
    goal: null, goalR: 0, // set by the autopilot: a point (or planet) to fly to when nothing needs shooting
    hint: undefined, // undefined: read missionHint(w), else wildHint(w), each step; a hint object (or null) pins it
    uses: { heavy: 0, gadget: 0, maneuver: 0 }, // presses that went through (the item was ready)
  };
}

// → the controls for one sim step. The struct is the bot's own and is rewritten on every call.
export function botControls(w, bot, dt) {
  const c = clear(bot.out);
  const s = w.player;
  if (w.fp) { bot.fp.part = null; c.fp = bot.fp; } else if (c.fp) c.fp = undefined;
  if (!s || !s.alive) return c;
  bot.t += dt;
  const hint = bot.hint !== undefined ? bot.hint : missionHint(w) || wildHint(w); // a harness may pin a hint (tests, 30 §6 proofs)
  const m = w.c && w.c.mission;
  const quiet = !!(hint && hint.noise) && !(m && m.alarm);
  const holdFire = !!(hint && hint.holdFire);
  if (!bot.aimSet) { bot.aim = s.rawAim ?? s.a; bot.aimSet = true; }
  trackHull(bot, s, dt);
  survey(w, s);
  scanTele(w, bot, s);
  const tgt = pickTarget(w, bot, s, hint);
  bot.tgtId = tgt ? tgt.id : null;
  if (tgt) fightHelm(w, bot, s, tgt, c, dt); else travelHelm(w, bot, s, hint, c);
  gunner(w, bot, s, tgt, hint, holdFire, c, dt);
  engineer(w, bot, s, tgt, !tgt && scanningSite(w) ? wildHint(w) || hint : hint, c, dt); // a pilot hovering over a wild place wants RADAR
  if (!quiet) tricks(w, bot, s, holdFire, c, dt);
  bot.beh = tgt ? 'fight' : 'travel';
  if (hint) bot.beh = missionBehaviour(w, bot, hint, c, dt) || bot.beh; // phase 3: travel, hold, sweep, quiet, ...
  if (w.fp) c.weapons.sub = false; // no part to press for in 3D mode: that button changes the sight
  return c;
}

function clear(c) {
  const h = c.helm, g = c.weapons, e = c.eng;
  h.sx = 0; h.sy = 0; h.boost = 0; h.brake = 0; h.maneuver = false;
  g.ax = 0; g.ay = 0; g.fire = false; g.heavy = false; g.sub = false;
  e.up = false; e.down = false; e.left = false; e.right = false; e.push = null; e.repair = false; e.smart = true;
  e.focusStep = 0; e.focusCycle = false; e.gadget = false; e.cell = false;
  return c;
}

// ---------------------------------------------------------------- what is around us (one pass per tick)

const SV = { near: null, nearD: 0, n500: 0, n700: 0, n900: 0, close220: false, rear350: false, threat: 0, stagger: false, rocketD: 0, rocket: null, inWell: false };
const threatOf = (o) => (o.type === 'frigate' && o.boss ? THREAT.captain : THREAT[o.type] || 1);

function survey(w, s) {
  SV.near = null; SV.nearD = Infinity; SV.n500 = 0; SV.n700 = 0; SV.n900 = 0; SV.threat = 0;
  SV.close220 = false; SV.rear350 = false; SV.stagger = false;
  for (const o of w.ships) {
    if (!isThreat(o)) continue;
    const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy);
    if (d < SV.nearD) { SV.nearD = d; SV.near = o; }
    if (d < 500) SV.n500++;
    if (d < 700) SV.n700++;
    if (d < 900) SV.n900++;
    if (d < 1500) SV.threat += threatOf(o);
    if (d - o.radius - s.radius < 220) SV.close220 = true;
    if (d < 350 && Math.abs(angDiff(s.a + Math.PI, Math.atan2(dy, dx))) <= Math.PI / 3) SV.rear350 = true;
    if (o.type === 'flagship' && o.ai && o.ai.staggerT > 0 && d < 1400) SV.stagger = true;
  }
  SV.rocket = null; SV.rocketD = Infinity;
  for (const r of w.rockets) {
    if (!hostile(s.team, r.team)) continue;
    const d = Math.hypot(r.x - s.x, r.y - s.y);
    if (d < SV.rocketD) { SV.rocketD = d; SV.rocket = r; }
  }
  SV.inWell = false;
  for (const wl of w.wells) if (hostile(s.team, wl.team) && Math.hypot(wl.x - s.x, wl.y - s.y) < wl.r) SV.inWell = true;
}

// Hull fraction sampled every 0.25 s; "hull fell 12% in 1.5 s" compares now with the best of the last seven.
function trackHull(bot, s, dt) {
  bot.histT -= dt;
  if (bot.histT > 0) return;
  bot.histT = 0.25;
  bot.hist[bot.histI] = s.hp / s.maxHp;
  bot.histI = (bot.histI + 1) % bot.hist.length;
  if (bot.histN < bot.hist.length) bot.histN++;
}
function hullFell(bot, s) {
  let top = 0;
  for (let i = 0; i < bot.histN; i++) if (bot.hist[i] > top) top = bot.hist[i];
  return top - s.hp / s.maxHp >= 0.12;
}

// Telegraphs seen within 700 u. A record lives while its ship keeps the same telegraph up, and its response
// window runs from first sight + react (so a kid answers late, sometimes after the wind-up is over).
function scanTele(w, bot, s) {
  for (const r of bot.pend) r.now = false;
  for (const o of w.ships) {
    const te = o.tele;
    if (!te || !o.alive || !hostile(s.team, o.team)) continue;
    const dx = o.x - s.x, dy = o.y - s.y;
    if (dx * dx + dy * dy > 700 * 700) continue;
    let free = null, seen = false;
    for (const r of bot.pend) {
      if (r.id === o.id && r.kind === te.kind && r.cont) { r.now = true; seen = true; break; }
      if (!free && (r.id === 0 || w.t - r.t0 > bot.k.react + 4)) free = r;
    }
    if (!seen && free) { free.id = o.id; free.kind = te.kind; free.t0 = w.t; free.x = s.x; free.y = s.y; free.now = true; }
  }
  for (const r of bot.pend) r.cont = r.now;
}

// ---------------------------------------------------------------- target (20 9.2)

const inSpare = (hint, id) => !!(hint && hint.spare && hint.spare.includes(id));

function pickTarget(w, bot, s, hint) {
  if (hint && hint.targets) {
    for (const id of hint.targets) { const o = w.byId.get(id); if (o && o.alive && !o.gone) return o; }
  }
  const reach = reachOf(s);
  let best = null, bestRank = 9, bestD = 2600;
  for (const o of w.ships) {
    if (!isThreat(o) || o.barrier || inSpare(hint, o.id)) continue;
    let d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d > 2600) continue;
    if (o.id === bot.tgtId) d *= 0.85; // a little loyalty, so two close foes do not make the gunner flicker
    const rank = d - o.radius > reach ? 4 : o.type === 'gen' ? 0 : (o.bubStage >= 3 || o.stunT > 0) ? 1 : o.type !== 'bulwark' ? 2 : 3;
    if (rank < bestRank || (rank === bestRank && d < bestD)) { best = o; bestRank = rank; bestD = d; }
  }
  // v1 legacy quests: their objective ships (tag 'obj') come first once close, unless a scout is in our face
  if (!hint && best && best.type !== 'scout' && w.c && w.c.quest) {
    for (const o of w.ships) {
      if (o.alive && o.team === 'E' && o.tag === 'obj' && !o.barrier && Math.hypot(o.x - s.x, o.y - s.y) < 900) return o;
    }
  }
  return best;
}

const gunId = (s) => (s.tech && s.tech.gun && s.tech.gun.id) || 'plasma';
function reachOf(s) {
  const r = gunReach(s);
  return r > 0 && r < 5000 ? r : REACH[gunId(s)] || 600;
}
const shareOf = (o) => (o.shareTarget != null ? o.shareTarget : o.foreShare != null ? o.foreShare : 0.5);

// ---------------------------------------------------------------- helm

function fightHelm(w, bot, s, tgt, c, dt) {
  const k = bot.k;
  const dx = tgt.x - s.x, dy = tgt.y - s.y, d = Math.hypot(dx, dy) || 1, to = Math.atan2(dy, dx);
  if (bot.rHelm() < dt * (1.2 - k.strafe)) bot.dir = -bot.dir;
  let R = (FIGHT[gunId(s)] || 380) * k.range / 380;
  if (tgt.immovable && tgt.range > 0) { // a turret: sit just outside its reach when we outrange it, else get close
    const reach = reachOf(s);
    R = reach > tgt.range + 60 ? Math.min(reach * 0.9, tgt.range + 70) : 200;
  }
  let h, mag = 1;
  if (d > R * 1.3) h = to;
  else if (d < R * 0.6) h = to + Math.PI + bot.dir * 0.6;
  else h = to + bot.dir * (Math.PI / 2) * k.strafe;
  const from = Math.atan2(s.y - tgt.y, s.x - tgt.x); // our bearing seen from the target
  const off = angDiff(tgt.a, from), side = off >= 0 ? 1 : -1;
  if (k.flank && !tgt.immovable && shareOf(tgt) >= 0.75 && Math.abs(off) < (55 * Math.PI) / 180) {
    // a wall of shield ahead: go round the side we are already on to 0.9 x fighting distance astern
    h = toward(s, tgt.x, tgt.y, tgt.a + side * (Math.PI / 2 + 0.5), Math.max(R * 0.9, tgt.radius + s.radius + 80));
  } else if (tgt.immovable && tgt.tag === 'wild' && w.nearWild) {
    // it stands on the ground of a wild world: fight it from straight above, never in a dive
    const g = w.nearWild, up = Math.atan2(tgt.y - g.y, tgt.x - g.x) + bot.dir * 0.3 * k.strafe, r = Math.max(R, 230);
    h = toward(s, tgt.x, tgt.y, up, r);
    if (Math.hypot(tgt.x + Math.cos(up) * r - s.x, tgt.y + Math.sin(up) * r - s.y) < 110) { mag = 0.3; c.helm.brake = 0.6; }
  } else if (tgt.type === 'frigate' && tgt.faction === 'pirates' && d < 520 && Math.abs(angDiff(tgt.a + Math.PI, from)) < Math.PI / 3) {
    h = toward(s, tgt.x, tgt.y, tgt.a + side * (Math.PI / 4), R); // never tail a keg-dropper: take its bow quarter
  }
  const dodge = teleDodge(w, bot, s);
  if (dodge != null) h = dodge;
  h = avoid(w, s, h, null);
  c.helm.sx = Math.cos(h) * mag; c.helm.sy = Math.sin(h) * mag;
}

// Heading to the point at distance r from (x, y) in direction a.
function toward(s, x, y, a, r) {
  return Math.atan2(y + Math.sin(a) * r - s.y, x + Math.cos(a) * r - s.x);
}

// Telegraph answers (20 9.2) once react seconds have passed: dodge a ram sideways until it has gone by, run
// from a torpedo's aim point, slide out of a flame cone or open past it, back off from a swelling BOING.
function teleDodge(w, bot, s) {
  let h = null, pri = 9;
  for (const r of bot.pend) {
    if (r.id === 0) continue;
    const age = w.t - r.t0, win = WINDOW[r.kind];
    if (age < bot.k.react) continue;
    const o = w.byId.get(r.id);
    if (!win || age > bot.k.react + win || !o || !o.alive) { if (!r.cont && age > bot.k.react + 1) r.id = 0; continue; }
    const dx = s.x - o.x, dy = s.y - o.y, d = Math.hypot(dx, dy) || 1, from = Math.atan2(dy, dx);
    const ca = Math.cos(o.a), sa = Math.sin(o.a);
    if (r.kind === 'ram' && pri > 0) {
      if (dx * ca + dy * sa < 0) { r.id = 0; continue; } // it has passed us
      h = o.a + ((ca * dy - sa * dx) >= 0 ? 1 : -1) * (Math.PI / 2); pri = 0;
    } else if (r.kind === 'singularity' && pri > 1) {
      const ex = s.x - r.x, ey = s.y - r.y;
      h = ex * ex + ey * ey > 900 ? Math.atan2(ey, ex) : from; pri = 1;
    } else if (r.kind === 'dragonfire' && pri > 2 && d < 380) {
      const th = angDiff(o.a, from), half = flameHalf(w, o);
      if (Math.abs(th) > half + 0.15) continue;
      const lat = d * (Math.sin(half) - Math.sin(Math.abs(th)));
      h = lat < 380 - d ? o.a + (th >= 0 ? 1 : -1) * (Math.PI / 2) : from; pri = 2;
    } else if (r.kind === 'boing' && pri > 3 && d - o.radius - s.radius < 340) {
      h = from; pri = 3;
    }
  }
  return h;
}
function flameHalf(w, o) {
  for (const f of w.flames) if (f.owner === o.id) return f.half;
  return 0.5;
}

const PT = { x: 0, y: 0 };

function travelHelm(w, bot, s, hint, c) {
  let pt = null, stop = 250;
  if (bot.goal) { pt = bot.goal; stop = bot.goalR || 420; } else if (hint && hint.point) {
    pt = hint.point; stop = hint.hold ? Math.max(60, (hint.radius || 200) * 0.5) : hint.radius || 250;
  } else pt = legacyPoint(w);
  if (!pt) return;
  const body = pt.kind === 'planet' || pt.kind === 'wild' ? pt : null;
  if (body && !bot.goal) stop = body.radius + 380;
  const dx = pt.x - s.x, dy = pt.y - s.y, d = Math.hypot(dx, dy) || 1;
  const sp = Math.hypot(s.vx, s.vy);
  let mag = 1, h = Math.atan2(dy, dx);
  if (d < stop) { mag = 0; c.helm.brake = 1; } else if (d - stop < sp * 1.6) { mag = 0.3; c.helm.brake = 0.8; }
  if (mag > 0) h = avoid(w, s, h, body);
  c.helm.sx = Math.cos(h) * mag; c.helm.sy = Math.sin(h) * mag;
}

// v1 quests (legacy, phases 1 and 2) when the autopilot has not set a goal: the point the quest is about.
function legacyPoint(w) {
  const q = w.c && w.c.quest;
  if (!q) return null;
  if (q.dest) return planetOf(w, q.dest);
  const a = planetOf(w, q.anchor);
  if (!a) return null;
  if (q.beacons) {
    for (const b of q.beacons) if (!b.done) { PT.x = a.x + b.ox; PT.y = a.y + b.oy; return PT; }
    PT.x = a.x; PT.y = a.y; return PT;
  }
  if (q.ox == null) return null;
  PT.x = a.x + q.ox; PT.y = a.y + q.oy;
  return PT;
}
function planetOf(w, id) {
  for (const p of w.planets) if (p.id === id) return p;
  return null;
}

// Keep-out circles: the sun's heat, planets, asteroids, structures (radius + 160), armed hostile kegs and every
// mine (200 u), hostile smoke. If the line ahead crosses one, steer to the tangent on the nearer side; from
// inside one, head straight out. `skip` is the body we are flying to.
const AV = { set: false, gap: 0, h: 0 };
function avoid(w, s, h, skip) {
  const look = Math.max(350, Math.hypot(s.vx, s.vy) * 1.6);
  const ux = Math.cos(h), uy = Math.sin(h);
  AV.set = false; AV.gap = Infinity;
  circle(s, ux, uy, look, h, 0, 0, SUN.heatR + s.radius + 80);
  for (const p of w.worlds) if (p !== skip) circle(s, ux, uy, look, h, p.x, p.y, p.radius + s.radius + 120);
  for (const a of w.asteroids) circle(s, ux, uy, look, h, a.x, a.y, a.radius + s.radius + 25);
  for (const o of w.ships) if (o.immovable && o.alive && o !== skip) circle(s, ux, uy, look, h, o.x, o.y, o.radius + 160);
  for (const kg of w.kegs) if ((kg.armed || kg.mine) && hostile(s.team, kg.team)) circle(s, ux, uy, look, h, kg.x, kg.y, 200);
  for (const cl of w.clouds) if (hostile(s.team, cl.team)) circle(s, ux, uy, look, h, cl.x, cl.y, cl.r + 40);
  return AV.set ? AV.h : h;
}
function circle(s, ux, uy, look, h, cx, cy, r) {
  const dx = cx - s.x, dy = cy - s.y;
  if (Math.abs(dx) > look + r || Math.abs(dy) > look + r) return;
  const d = Math.hypot(dx, dy);
  if (d >= r) {
    const along = dx * ux + dy * uy;
    if (along <= 0 || along > look + r || Math.abs(dx * uy - dy * ux) >= r) return;
  }
  const gap = d - r;
  if (gap >= AV.gap) return;
  AV.gap = gap; AV.set = true;
  const to = Math.atan2(dy, dx);
  AV.h = d < r ? to + Math.PI : to + (angDiff(to, h) >= 0 ? 1 : -1) * (Math.asin(Math.min(1, r / d)) + 0.05);
}

// ---------------------------------------------------------------- weapons

function gunner(w, bot, s, tgt, hint, holdFire, c, dt) {
  const k = bot.k, g = c.weapons;
  const gid = gunId(s), reach = reachOf(s);
  let tx = 0, ty = 0, tr = 0, have = false;
  // inbound rockets first (lightning cannot shoot them), then a keg or mine when nothing else is in reach
  const rk = gid !== 'storm' && SV.rocket && SV.rocketD < 600 ? SV.rocket : null;
  if (rk) { tx = rk.x; ty = rk.y; have = true; } else if (tgt) { tx = tgt.x; ty = tgt.y; tr = tgt.radius; have = true; }
  if (!rk && (!tgt || Math.hypot(tgt.x - s.x, tgt.y - s.y) - tgt.radius > reach)) {
    const kg = kegToShoot(w, s, reach);
    if (kg) { tx = kg.x; ty = kg.y; tr = 0; have = true; }
  }
  bot.noiseT -= dt;
  if (bot.noiseT <= 0) { bot.noiseT = 0.5; bot.noise = (bot.rAim() * 2 - 1) * k.aimErr; }
  if (have) {
    const want = Math.atan2(ty - s.y, tx - s.x) + bot.noise;
    bot.aim += angDiff(bot.aim, want) * Math.min(1, dt / Math.max(0.02, k.aimLag));
  }
  g.ax = Math.cos(bot.aim); g.ay = Math.sin(bot.aim);
  bot.fireT -= dt;
  if (bot.fireT <= 0) { bot.fireT = 0.8; bot.fireOn = bot.rAim() < k.duty; }
  let fire = have && bot.fireOn && Math.hypot(tx - s.x, ty - s.y) - 0.9 * tr <= reach * 0.95;
  if (holdFire || (w.lock && inSpare(hint, w.lock.id))) fire = false;
  if (fire && s.jamT > 0 && !w.lock && !hostileNear(w, s, s.rawAim ?? bot.aim, 0.15)) fire = false;
  g.fire = fire;
  // the hint's target part: one press per 0.4 s while the locked mark shows another part
  bot.subT -= dt;
  if (hint && hint.part !== undefined && w.lock && hint.targets && hint.targets.includes(w.lock.id)) {
    if ((s.ctl.sub || null) !== (hint.part || null) && bot.subT <= 0) { g.sub = true; bot.subT = 0.4; }
  }
}

// The nearest armed hostile keg or mine inside reach (and outside its own blast), with no ship near the line.
function kegToShoot(w, s, reach) {
  let best = null, bestD = reach * 0.95;
  for (const kg of w.kegs) {
    if (!(kg.armed || kg.mine) || !hostile(s.team, kg.team)) continue;
    const d = Math.hypot(kg.x - s.x, kg.y - s.y);
    if (d < 230 || d >= bestD) continue;
    if (shipInLine(w, s, Math.atan2(kg.y - s.y, kg.x - s.x), d + 120)) continue;
    best = kg; bestD = d;
  }
  return best;
}
function shipInLine(w, s, a, maxD) {
  for (const o of w.ships) {
    if (o === s || !o.alive) continue;
    const d = Math.hypot(o.x - s.x, o.y - s.y);
    if (d < maxD && Math.abs(angDiff(a, Math.atan2(o.y - s.y, o.x - s.x))) < 0.3) return true;
  }
  return false;
}
function hostileNear(w, s, a, cone) {
  for (const o of w.ships) {
    if (!isThreat(o)) continue;
    if (Math.abs(angDiff(a, Math.atan2(o.y - s.y, o.x - s.x))) < cone) return true;
  }
  return false;
}

// ---------------------------------------------------------------- engineering

function engineer(w, bot, s, tgt, hint, c, dt) {
  const k = bot.k, e = c.eng;
  e.repair = s.burnT > 0 || (needsRepair(s) && bot.rEng() < k.eng);
  bot.engT -= dt;
  if (bot.engT <= 0) {
    bot.engT = 1.5;
    if (bot.rEng() < k.eng || hint) { planPower(w, bot, s, tgt, hint); bot.planned = true; }
    // energy cell, v1 rule per arc: both arcs under 10%, hull under 45%, more than one cell (eng above 0.7)
    if (k.eng > 0.7 && w.c && w.c.cells > 1 && s.hp < 0.45 * s.maxHp && arcFrac(s.shFore, s.capFore) < 0.1 && arcFrac(s.shAft, s.capAft) < 0.1) e.cell = true;
  }
  bot.focusT -= dt;
  if (bot.focusT <= 0) {
    bot.focusT = 1.5;
    if ((bot.rEng() < k.eng || (hint && hint.focus)) && !stationOff(s, 'reactor')) {
      const want = FOCI.indexOf(focusWanted(w, s, hint)), cur = FOCI.indexOf(s.focus || 'even');
      if (want >= 0 && cur >= 0 && want !== cur) e.focusStep = want > cur ? 1 : -1;
    }
  }
  stepPower(bot, s, e, dt);
}

const arcFrac = (sh, cap) => (cap > 0 ? sh / cap : 0);
// An arc was hit in the last second: every hit on it restarts its regen delay at shieldDelayFor (10 1.2).
const arcHit = (s, delay) => delay > shieldDelayFor(s) - 1;
function anyOffline(s) {
  for (const st of s.stations) if (st.offline) return true;
  return false;
}
function needsRepair(s) {
  if (s.hp < s.maxHp) return true;
  for (const st of s.stations) if (st.integ < 100) return true;
  return false;
}

// FORE when the nearest enemy is within ±70° of the nose, AFT beyond ±110°, else EVEN (10 11.2).
function focusWanted(w, s, hint) {
  const f = hint && hint.focus;
  if (f === 'sun') return Math.abs(angDiff(s.a, Math.atan2(-s.y, -s.x))) <= Math.PI / 2 ? 'fore' : 'aft';
  if (f) return f;
  const o = SV.near;
  if (!o || SV.nearD > 2000) return 'even';
  const off = Math.abs(angDiff(s.a, Math.atan2(o.y - s.y, o.x - s.x)));
  return off <= (70 * Math.PI) / 180 ? 'fore' : off >= (110 * Math.PI) / 180 ? 'aft' : 'even';
}

// Power presets by pips (20 9.2): the hint's pips first, then fight (6: G3 S2 E1; 7: G3 S3 E1; 8: G3 S3 E2;
// more to guns, then engines) or cruise (E4, then R2, then shields). v1 recon quests want RADAR 2.
let LEFT = 0;
function give(want, sys, n) {
  const add = clamp(Math.min(n, 4) - want[sys], 0, LEFT);
  want[sys] += add; LEFT -= add;
}
function planPower(w, bot, s, tgt, hint) {
  const want = bot.want, pips = s.pips || 6;
  want.guns = 0; want.engines = 0; want.shields = 0; want.radar = 0;
  LEFT = pips;
  const rb = s.radarBonus || 0; // RADAR is read through radarPips: Clever Computer's free pip counts
  if (hint && hint.power) for (const [sys, n] of hint.power) if (sys in want) give(want, sys, sys === 'radar' ? n - rb : n);
  const q = w.c && w.c.quest;
  if (q && q.type === 'recon') give(want, 'radar', 2 - rb);
  if (tgt) {
    give(want, 'guns', 3);
    give(want, 'shields', pips >= 7 ? 3 : 2);
    give(want, 'engines', pips >= 8 ? 2 : 1);
    give(want, 'guns', 4); give(want, 'engines', 4); give(want, 'shields', 4); give(want, 'radar', 4);
  } else {
    give(want, 'engines', 4); give(want, 'radar', 2); give(want, 'shields', 4); give(want, 'guns', 4); give(want, 'radar', 4);
  }
}

// One control a tenth of a second: push a system that is short when the pip would come from a spare pip or
// from a system that is over; otherwise walk the cursor to a system that is over and take a pip off it.
function stepPower(bot, s, e, dt) {
  bot.pwrT -= dt;
  if (!bot.planned || bot.pwrT > 0 || stationOff(s, 'reactor')) return;
  const p = s.power, want = bot.want;
  for (const sys of POWER_SYS) {
    if (p[sys] >= want[sys] || p[sys] >= 4) continue;
    const d = powerDonor(s, sys);
    if (d === 'spare' || (d && p[d] > want[d])) { e.push = sys; bot.pwrT = 0.1; return; }
  }
  for (const sys of POWER_SYS) {
    if (p[sys] <= want[sys]) continue;
    const row = s.eng && ROWS.includes(s.eng.row) ? s.eng.row : 'guns';
    if (row === sys) e.left = true;
    else if ((ROWS.indexOf(sys) - ROWS.indexOf(row) + ROWS.length) % ROWS.length <= ROWS.length >> 1) e.down = true;
    else e.up = true;
    bot.pwrT = 0.1;
    return;
  }
}

// ---------------------------------------------------------------- heavy, gadget, maneuver (10 11.2)

// A trigger acts with the skill's tricks chance, re-rolled every 2 s while it stays true.
function decide(bot, tr, cond, dt) {
  tr.rollT -= dt; tr.pressT -= dt;
  if (!cond) { tr.on = false; tr.go = false; return false; }
  if (!tr.on || tr.rollT <= 0) { tr.on = true; tr.rollT = 2; tr.go = bot.rTrick() < bot.k.tricks; }
  return tr.go;
}
// Press at most every 0.25 s and only when the item is ready, so a press dropped by the frame loop is retried.
function press(bot, tr, ready, what) {
  if (!ready || tr.pressT > 0) return false;
  tr.pressT = 0.25; bot.uses[what]++;
  return true;
}

function tricks(w, bot, s, holdFire, c, dt) {
  const t = s.tech || {}, lock = w.lock && w.lock.alive ? w.lock : null;
  const respond = teleNear(w, bot, s, 500), ramming = teleKind(w, bot, 'ram');
  // heavy
  const hv = t.heavy && t.heavy.id;
  if (hv) {
    let cond = false;
    if (hv === 'singularity') cond = !!lock && (lock.type === 'frigate' || lock.type === 'flagship' || lock.radius >= 36 || countNear(w, lock, 300) >= 2);
    else if (hv === 'swarm') cond = SV.n900 > 0;
    else if (hv === 'dragonfire') cond = !!lock && Math.hypot(lock.x - s.x, lock.y - s.y) - lock.radius <= 300 && Math.abs(angDiff(s.ctl.aim ?? bot.aim, Math.atan2(lock.y - s.y, lock.x - s.x))) <= 0.3 && s.energy > 45;
    else if (hv === 'kegs') cond = SV.rear350;
    const ord = ORDNANCE[hv] && w.c ? w.c.ordnance : Infinity;
    if (ord <= 2 && SV.threat <= 2) cond = false; // save the last rounds for a real fight (20 9.2)
    // the boss reels (bossPhase stagger): fire whatever its normal trigger says (20 9.2)
    const go = (decide(bot, bot.heavy, cond && !holdFire, dt) || (SV.stagger && !holdFire)) && ord > 0;
    const ready = !!s.heavy && s.heavy.cd <= 0 && !stationOff(s, 'heavy') && !(s.stunT > 0) && s.energy >= 12;
    if (go && press(bot, bot.heavy, ready, 'heavy')) c.weapons.heavy = true;
  }
  // gadget
  const gd = t.defense && GADGET[t.defense.id];
  if (gd) {
    let cond = false;
    if (gd === 'overcharge') cond = (arcFrac(s.shFore, s.capFore) < 0.2 && arcHit(s, s.delayFore)) || (arcFrac(s.shAft, s.capAft) < 0.2 && arcHit(s, s.delayAft));
    else if (gd === 'patchup') cond = s.hp < 0.55 * s.maxHp || anyOffline(s);
    else if (gd === 'brace') cond = hullFell(bot, s) || respond;
    else if (gd === 'smokescreen') cond = SV.rocketD < 600 || SV.n700 >= 3;
    const ready = !!s.gadget && s.gadget.charge >= s.gadget.cooldown && (gd === 'patchup' || !stationOff(s, 'reactor'));
    if (decide(bot, bot.gadget, cond, dt) && press(bot, bot.gadget, ready, 'gadget')) c.eng.gadget = true;
  }
  // maneuver
  const mv = t.drive && MANEUVER[t.drive.id];
  if (mv) {
    let cond = ramming;
    if (mv === 'blink') cond = cond || SV.rocketD < 300 || s.bubN > 0 || s.bubT > 0 || SV.inWell;
    else if (mv === 'boing') cond = cond || SV.close220 || SV.rocketD < 200;
    else if (mv === 'ramspeed') cond = cond || (!!lock && ramLine(s, lock));
    else if (mv === 'afterburn') cond = cond || (s.hp < 0.4 * s.maxHp && SV.n500 > 0);
    const ready = !!s.maneuver && s.maneuver.charge >= s.maneuver.cooldown && !stationOff(s, 'engine') && !(s.stunT > 0);
    if (decide(bot, bot.maneuver, cond, dt) && press(bot, bot.maneuver, ready, 'maneuver')) c.helm.maneuver = true;
  }
}

// RAMMING SPEED: the lock within 380 u, within ±0.3 rad of the nose, and we are closing on it.
function ramLine(s, o) {
  const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy);
  if (d - o.radius - s.radius > 380 || Math.abs(angDiff(s.a, Math.atan2(dy, dx))) > 0.3) return false;
  return dx * (s.vx - (o.vx || 0)) + dy * (s.vy - (o.vy || 0)) > 0;
}
function countNear(w, o, r) {
  let n = 0;
  for (const q of w.ships) if (isThreat(q) && Math.hypot(q.x - o.x, q.y - o.y) <= r) n++;
  return n;
}
// A hostile telegraph within r that we have had react seconds to notice (BRACE's trigger).
function teleNear(w, bot, s, r) {
  for (const p of bot.pend) {
    if (p.id === 0 || w.t - p.t0 < bot.k.react || w.t - p.t0 > bot.k.react + 1.5) continue;
    const o = w.byId.get(p.id);
    if (o && o.alive && Math.hypot(o.x - s.x, o.y - s.y) < r) return true;
  }
  return false;
}
function teleKind(w, bot, kind) {
  for (const p of bot.pend) if (p.id !== 0 && p.kind === kind && w.t - p.t0 >= bot.k.react && w.t - p.t0 < bot.k.react + 1.5) return true;
  return false;
}
