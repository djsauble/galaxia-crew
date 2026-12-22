// The fight sweep (20 9.4): for each level, kit, skill and seed, the reference raid (levels 1 to 8) and the finale
// core (once per hull class) around a crew with the 20 8.2 loadout, flown by the bot crew until one side is gone or
// 300 s pass. Prints first-try win, lowest hull, time, heavy / gadget / maneuver uses per minute and the main
// source of hull damage, and flags a fitted button never pressed or one source over half the damage (90 10.6).
// The finale rows fight scenarios.js's finale core, without any chapter's twist: a reference, not a band. D42 makes
// the missions sweep (tests/missions.mjs sweep, the second half of `npm run balance`) the authority on every band.
// Also exports dangerIndex (20 8.4's P; tests/ladder.test.mjs holds rule 1 on it), dangerIndexV1 (its one-off
// calibration, D34) and dangerModel (the reach- and regen-aware model rule 2 is checked on, D42). Fights run in a
// pool of worker threads.
// Usage: node tests/balance.mjs [--seeds N] [--skills kid,ok,ace] [--kits men,plush,fantasy,pirates]
//                               [--levels 1,2,...] [--no-raid] [--no-finale] [--index] [--fp | --both]
// --fp flies every fight in 3D mode (sim/fp.js), --both flies each fight in the classic view, in 3D
// and in 3D with a family's hands on two pads (tests/lib/hands.mjs), and prints them side by side.
import { isMainThread, parentPort, workerData, Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { newWorld, simStep, DT } from '../src/sim/game.js';
import { buildScenario, LOADOUT } from '../src/sim/scenarios.js';
import { makeBot, botControls } from '../src/sim/bots.js';
import { setFp } from '../src/sim/fp.js';
import { buildSquad } from '../src/sim/enemies.js';
import { ARCH, FLEET, LEVEL, fleetTech } from '../src/sim/fleetdata.js';
import { HULLS } from '../src/sim/hulldata.js';
import { TECH, techMk } from '../src/sim/techdata.js';
import { gunReach } from '../src/sim/weapons.js';
import { MT } from '../src/sim/missiondata.js';
import { GUN_ERR } from '../src/sim/ai.js';
import { TUNE, FACTION_IDS, WAR_FACTIONS } from '../src/sim/data.js';
import { lvl, clamp } from '../src/sim/util.js';
import { isMain } from './lib/cli.mjs';
import { makeHands, handsControls } from './lib/hands.mjs';

export const KITS = ['men', 'plush', 'fantasy', 'pirates'];
export const SKILL_IDS = ['kid', 'ok', 'ace'];
export const FINALE_LEVEL = [5, 7, 8]; // by hull class (20 8.2)
// The fleets a kit can meet: any other faction in a raid, a war faction in a finale (the story enemy).
export const raidFleets = (kit) => FACTION_IDS.filter((f) => f !== kit);
export const finaleFleets = (kit) => WAR_FACTIONS.filter((f) => f !== kit);

// ---------------------------------------------------------------- the fight sweep

// 3D mode: seconds with the bot's target in reach, and with a hull under the crosshair.
function aimTime(w, s, bot, aim) {
  const o = bot.tgtId != null ? w.byId.get(bot.tgtId) : null;
  if (!o || !o.alive || !s.alive || Math.hypot(o.x - s.x, o.y - s.y) - o.radius > gunReach(s)) return;
  aim.near += DT;
  if (w.fp.hit.ship) aim.on += DT;
}
// One reference fight. fp: in 3D mode; hands: with a family's hands on two pads (lib/hands.mjs) instead of the bots' perfect ones. → { win, dead, t, minHp (0 when destroyed), took (all the damage that
// landed on shields and hull, in full ships' worth), onHull (3D: share of the time with a target in reach that the
// crosshair is on a ship), uses: { heavy, gadget, maneuver }, tally }
export function runFight({ kind = 'raid', level = 1, cls = 3, kit = 'men', fleet, skill = 'ok', seed = 1, maxT = 300, tech = 'ref', fp = false, hands = false }) {
  const w = newWorld(seed);
  if (fp) setFp(w, true);
  const info = buildScenario(w, { kind, level, cls, kit, fleet, tech });
  const H = hands ? makeHands(skill, seed) : null, bot = H ? H.bot : makeBot(skill, seed);
  const s = w.player;
  w.tally = {};
  const uses = { heavy: 0, gadget: 0, maneuver: 0 };
  const aim = { on: 0, near: 0 };
  let minHp = 1, win = false, dead = false, took = 0;
  while (w.t < maxT) {
    simStep(w, H ? handsControls(w, H, DT) : botControls(w, bot, DT), DT);
    if (!H && w.fp) aimTime(w, s, bot, aim); else if (H) { aim.on = H.on; aim.near = H.near; }
    for (const ev of w.events) {
      if (!ev.player || ev.ship !== s) continue;
      if (ev.type in uses) uses[ev.type]++;
      else if (ev.type === 'shield') took += ev.amount; else if (ev.type === 'hit') took += ev.dmg;
    }
    w.events.length = 0;
    w.dialog = null;
    if (!s.alive || w.player !== s) { dead = true; break; }
    minHp = Math.min(minHp, s.hp / s.maxHp);
    let left = 0;
    for (const id of info.foes) { const o = w.byId.get(id); if (o && o.alive) left++; }
    if (!left) { win = true; break; }
  }
  return { win, dead, t: w.t, minHp: dead ? 0 : minHp, took: took / (s.maxHp + s.capFore + s.capAft), onHull: aim.on / Math.max(1, aim.near), uses, tally: w.tally, info, tech: s.tech };
}

// Every seed of one row (level or finale class × kit × skill), the fleet turning over with the seed.
export function rowFights({ kind, level, cls, kit, skill, seeds, fp = false, hands = false }) {
  const fleets = kind === 'finale' ? finaleFleets(kit) : raidFleets(kit);
  const out = [];
  for (let i = 0; i < seeds; i++) out.push({ kind, level, cls, kit, fleet: fleets[i % fleets.length], skill, fp, hands, seed: 1000 + i * 7 + (kind === 'finale' ? 20 + cls : level) });
  return out;
}
export const sweepRow = (row) => rowFights(row).map((f) => runFight(f));

// Fights in a pool of worker threads (each fight is deterministic on its own); results in task order.
async function runPool(tasks) {
  const n = Math.max(1, Math.min(tasks.length, (availableParallelism ? availableParallelism() : 4) - 1, 8));
  const results = new Array(tasks.length);
  const one = (f) => { const r = runFight(f); return { win: r.win, dead: r.dead, t: r.t, minHp: r.minHp, took: r.took, onHull: r.onHull, uses: r.uses, tally: r.tally, tech: r.tech }; };
  if (n <= 1 || process.env.BALANCE_SERIAL) { tasks.forEach((f, i) => { results[i] = one(f); }); return results; }
  let next = 0;
  await Promise.all(Array.from({ length: n }, () => new Promise((resolve, reject) => {
    const wk = new Worker(new URL(import.meta.url), { workerData: { fightWorker: true } });
    let cur = -1;
    const feed = () => { if (next >= tasks.length) { wk.terminate(); resolve(); return; } cur = next++; wk.postMessage(tasks[cur]); };
    wk.on('message', (r) => { results[cur] = r; feed(); });
    wk.on('error', reject);
    feed();
  })));
  return results;
}
if (!isMainThread && workerData && workerData.fightWorker) {
  parentPort.on('message', (f) => { const r = runFight(f); parentPort.postMessage({ win: r.win, dead: r.dead, t: r.t, minHp: r.minHp, took: r.took, onHull: r.onHull, uses: r.uses, tally: r.tally, tech: r.tech }); });
}

function summary(rows) {
  const n = rows.length, mins = rows.reduce((a, r) => a + r.t, 0) / 60;
  const tally = {};
  for (const r of rows) for (const k in r.tally) tally[k] = (tally[k] || 0) + r.tally[k];
  const total = Object.values(tally).reduce((a, b) => a + b, 0);
  const whys = Object.entries(tally).sort((a, b) => b[1] - a[1]), top = whys[0];
  const uses = { heavy: 0, gadget: 0, maneuver: 0 };
  for (const r of rows) for (const k in uses) uses[k] += r.uses[k];
  const fitted = rows[0].tech, flags = [];
  for (const [k, line] of [['heavy', 'heavy'], ['gadget', 'defense'], ['maneuver', 'drive']]) if (fitted[line] && !uses[k]) flags.push(`unused ${k}`);
  if (top && total > 0 && top[1] / total > 0.5) flags.push(`${top[0]} ${Math.round((100 * top[1]) / total)}% of damage`);
  return {
    win: rows.filter((r) => r.win).length / n,
    minHp: rows.reduce((a, r) => a + r.minHp, 0) / n,
    t: rows.reduce((a, r) => a + r.t, 0) / n,
    took: rows.reduce((a, r) => a + r.took, 0) / mins, // full ships' worth of damage a minute
    perMin: { heavy: uses.heavy / mins, gadget: uses.gadget / mins, maneuver: uses.maneuver / mins },
    top: total > 0 ? whys.slice(0, 3).map(([k, v]) => `${k} ${Math.round((100 * v) / total)}%`).join(' ') : '-',
    flags,
  };
}

// ---------------------------------------------------------------- the danger index (20 8.4)

// P = D × E × h / (Dc × Ec). Enemy side: average gun output, the largest single heavy, absorb (EHP). Crew side:
// the chance a burst lands (by radius; Smoke & Mirrors widens their aim error), gun and heavy output, absorb
// with the Aegis and Plate passives. Finale allies add 0.3 of their gun output and absorb to the crew's side.
export const AIGUN = Object.freeze({ plasma: 24, disint: 26, bubble: 12.5, storm: 11, scrap: 26 });
export const CREWGUN = Object.freeze({ plasma: 24, disint: 26, bubble: 25, storm: 22, scrap: 39 });
const HEAVY = 4.25, HEAVY_CD = { frigate: 1.6, flagship: 1.25 };
// The two blind spots of the crew's gun the balance pass corrects (90 9.6), and nothing else: a gun that cannot
// reach the fleet's fighting distance only bites (reach / distance)² of the time (the Men kite at 520 and the
// Scrap Cannon reaches 380), and the ray heats up as it holds on (× 1.3, 10 4.2). ai.js RANGE; crew Mk I reach.
const STYLE_R = Object.freeze({ kite: 520, mob: 320, hitrun: 300, strafe: 380, screen: 380 });
const REACH = Object.freeze({ plasma: 950, disint: 620, bubble: 700, storm: 520, scrap: 380 });
const HEAT = 1.3;

// One enemy (or allied) ship as spawnShip builds it (20 3.1): { type, faction, level, captain, hpMul, shieldMul, dmgMul }.
export function shipOdds(f) {
  const A = ARCH[f.type], F = FLEET[f.faction], L = clamp((f.level | 0) || 1, 1, 8);
  const hp = lvl(LEVEL.hp, L), dm = lvl(LEVEL.dmg, L);
  const maxHp = Math.round(A.hp * F.hp * hp * (f.captain ? 1.3 : 1) * (f.hpMul || 1));
  const shCapBase = Math.round(A.shield * F.shield * hp * (f.shieldMul || 1));
  const armor = Math.min(0.6, A.armor + F.armor);
  const dmgMul = A.dmgMul * F.dmg * dm * (f.dmgMul || 1);
  const tech = fleetTech(f.type, f.faction, L, !!f.captain);
  const duty = A.ai ? A.ai.burst[0] / (A.ai.burst[0] + A.ai.burst[1]) : 0;
  const gid = tech.gun && A.gun !== 'none' ? tech.gun.id : null;
  const gun = gid ? AIGUN[gid] * A.K * TUNE.aiDmgMul * dmgMul * duty : 0;
  const heavy = tech.heavy ? (HEAVY * A.K * TUNE.aiHeavyMul * (A.heavyMul || 1) * dmgMul) / (HEAVY_CD[f.type] || 1.6) : 0;
  const style = A.ai ? (A.ai.style === 'faction' ? F.style : A.ai.style) : null;
  return { E: shCapBase + maxHp / (1 - armor), gun, heavy, gid, maxHp, sh: shCapBase, armor, err: A.ai ? A.ai.err * F.err : 0, style };
}

function p84(fight, loadout, fixed) {
  let D = 0, E = 0, big = 0, far = 0;
  for (const f of fight.foes) { const o = shipOdds(f); D += o.gun; E += o.E; big = Math.max(big, o.heavy); far = Math.max(far, STYLE_R[o.style] || 0); }
  D += big;
  const h = HULLS[loadout.hull], t = loadout.tech;
  const def = t.defense ? techMk(t.defense.id, t.defense.mk || 1) : null;
  const hit = Math.min(1, (0.9 * h.radius) / 58.8) / (def && def.id === 'smoke' ? def.aimErrMul : 1);
  const gid = t.gun ? t.gun.id : 'plasma';
  let gun = Math.max(h.fan ? 36 : 24, t.gun ? CREWGUN[gid] * (fixed && gid === 'disint' ? HEAT : 1) : 0);
  if (fixed && REACH[gid] < far) gun *= (REACH[gid] / far) ** 2;
  let Dc = gun * h.K * h.gunMul + (t.heavy ? HEAVY * h.K : 0);
  const aegis = def && def.id === 'aegis' ? def.shieldMul : 1, plate = def && def.id === 'plate' ? def : null;
  let Ec = h.shield * aegis + (h.hp * (plate ? plate.hullMul : 1)) / (1 - h.armor - (plate ? plate.armor : 0));
  for (const f of fight.allies || []) { const o = shipOdds(f); Dc += 0.3 * o.gun; Ec += 0.3 * o.E; }
  return (D * E * hit) / (Dc * Ec);
}
// fight = { foes: [ship], allies: [ship] }, loadout = { hull, tech } (a LOADOUT row). dangerIndex is what rules 1
// to 3 check; dangerIndexV1 is the formula exactly as 20 8.4 wrote it, for its one-off calibration (D34).
export const dangerIndex = (fight, loadout) => p84(fight, loadout, true);
export const dangerIndexV1 = (fight, loadout) => p84(fight, loadout, false);

// D42's model for rules 2 and 3 (tests/ladder.test.mjs): the same ratio with each side measured more the way v2 plays it
// (shields first then hull at each gun's vsShield / vsHull and armor, the crew's shield regen off the enemy's
// shield damage, half each enemy's regen off the crew's, each enemy gun's chance to land from its aim error).
// Round II reads the finales (ok 55-75% first try in the missions sweep) at about 2 to 3.6 and every raid as flown
// at 1.3 or less.
const AIM = GUN_ERR; // ai.js GUN errMul
const BIG = Object.freeze({ bubble: 20 }); // a bubble's radius widens the target
const vs = (id) => TECH[id] || TECH.plasma;
export function dangerModel(fight, loadout) {
  const h = HULLS[loadout.hull], t = loadout.tech;
  const def = t.defense ? techMk(t.defense.id, t.defense.mk || 1) : null;
  const smoke = def && def.id === 'smoke' ? def.aimErrMul : 1;
  const aegis = def && def.id === 'aegis' ? def.shieldMul : 1, plate = def && def.id === 'plate' ? def : null;
  const sp = h.pips >= 7 ? 3 : 2; // the bot's fight preset (20 9.2)
  const crewSh = h.shield * aegis * (0.6 + 0.2 * sp), crewRegen = h.shield * aegis * (0.035 + 0.065 * sp);
  const crewHull = h.hp * (plate ? plate.hullMul : 1), crewArmor = Math.min(0.6, h.armor + (plate ? plate.armor : 0));
  const foes = fight.foes.map(shipOdds);
  let Dsh = 0, Dh = 0, big = 0, far = 0;
  for (const o of foes) {
    if (o.gid) {
      const G = vs(o.gid);
      const hit = o.gid === 'storm' ? 1 : Math.min(1, (0.9 * (h.radius + (BIG[o.gid] || 0))) / 420 / Math.max(0.01, o.err * AIM[o.gid] * smoke));
      Dsh += o.gun * hit * G.vsShield; Dh += o.gun * hit * G.vsHull * (1 - crewArmor * (1 - G.pierce));
    }
    big = Math.max(big, o.heavy);
    far = Math.max(far, STYLE_R[o.style] || 0);
  }
  Dsh += big; Dh += big;
  const gid = (t.gun && t.gun.id) || 'plasma', C = vs(gid);
  let dc = (gid === 'plasma' ? (h.fan ? 36 : 24) : Math.max(h.fan ? 36 : 24, CREWGUN[gid])) * h.K * h.gunMul;
  if (gid === 'disint') dc *= HEAT;
  if (REACH[gid] < far) dc *= (REACH[gid] / far) ** 2;
  const dHeavy = t.heavy ? HEAVY * h.K : 0;
  let aD = 0, aE = 0;
  for (const f of fight.allies || []) { const o = shipOdds(f); aD += 0.3 * o.gun; aE += 0.3 * o.E; }
  let Tkill = 0;
  for (const o of foes) {
    const onSh = dc * C.vsShield + dHeavy + aD, onHull = dc * C.vsHull * (1 - o.armor * (1 - C.pierce)) + dHeavy + aD;
    Tkill += o.sh / Math.max(0.2 * onSh, onSh - 0.5 * (3 + 0.02 * o.sh)) + o.maxHp / onHull;
  }
  const onSh = Dsh - crewRegen;
  const Tdie = crewSh / Math.max(0.05 * Dsh, onSh) + crewHull / Math.max(1e-3, Dh) + aE / Math.max(1e-3, 0.5 * (Dsh + Dh));
  return (0.5 * Tkill) / Tdie;
}

// The raid: std(L) with the fleet's substitutions plus two freighters, all at level L; flown: with MT.scrap on
// their damage, as missions spawn them.
export function raidFight(L, fleet, flown = false) {
  const scrap = flown ? MT.scrap[L - 1] : 1;
  const foes = [...buildSquad('std', L, fleet), 'freighter', 'freighter'].map((type) => ({ type, faction: fleet, level: L, dmgMul: scrap }));
  return { foes, allies: [] };
}

// The finale core for a hull class as missions spawn it (30 4.1, D42): the flagship at the class factor and its own
// ladder at that level (MT.finaleBoss: damage, hull, shields), the escorts std(L) at the class factor, every foe's
// damage times its fleet's MT.finaleFleet; the kit's frigate, fighter, fighter, scout one level up with hull x 1.5 and
// damage x 1.3. Each finale's twist is the missions sweep's to measure.
export function finaleFight(cls, fleet, kit) {
  const L = FINALE_LEVEL[cls - 1], f = MT.finaleClass[cls - 1], fd = f * ((MT.finaleFleet && MT.finaleFleet[fleet]) || 1);
  const lad = (MT.finaleBoss || []).find((r) => r[0] === L) || [L, 1, 1, 1];
  const foes = [{ type: 'flagship', faction: fleet, level: L, hpMul: f * lad[2], shieldMul: f * lad[3], dmgMul: fd * lad[1] }];
  for (const type of buildSquad('std', L, fleet)) foes.push({ type, faction: fleet, level: L, hpMul: f, shieldMul: f, dmgMul: fd });
  const allies = ['frigate', 'fighter', 'fighter', 'scout'].map((type) => ({ type, faction: kit, level: Math.min(8, L + 1), hpMul: 1.5, dmgMul: 1.3 }));
  return { foes, allies };
}

// Means over the four kits and the fleets each can meet (20 8.4). index: dangerIndex or dangerIndexV1.
export function raidIndex(L, flown = false, index = dangerIndex) {
  const ps = [];
  for (const kit of KITS) for (const fleet of raidFleets(kit)) ps.push(index(raidFight(L, fleet, flown), LOADOUT[L][kit]));
  return { mean: ps.reduce((a, b) => a + b, 0) / ps.length, min: Math.min(...ps), max: Math.max(...ps) };
}
export function finaleIndex(cls, index = dangerIndex) {
  const all = [], by = { men: [], plush: [], fantasy: [] };
  for (const kit of KITS) {
    for (const fleet of finaleFleets(kit)) {
      const p = index(finaleFight(cls, fleet, kit), LOADOUT[FINALE_LEVEL[cls - 1]][kit]);
      all.push(p); by[fleet].push(p);
    }
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  return { mean: mean(all), byFleet: { men: mean(by.men), plush: mean(by.plush), fantasy: mean(by.fantasy) } };
}

// ---------------------------------------------------------------- CLI

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

function printIndex() {
  console.log('danger index (20 8.4 with the reach and heat corrections; [the formula as written]; {dangerModel, D42}):');
  for (let L = 1; L <= 8; L++) {
    const r = raidIndex(L), f = raidIndex(L, true), v = raidIndex(L, false, dangerIndexV1), d = raidIndex(L, true, dangerModel);
    console.log(`  raid L${L}  P ${r.mean.toFixed(2)}  (${r.min.toFixed(2)}–${r.max.toFixed(2)})  as flown (MT.scrap ${MT.scrap[L - 1]}) ${f.mean.toFixed(2)}  [${v.mean.toFixed(2)}]  {${d.mean.toFixed(2)}}`);
  }
  for (const cls of [3, 2, 1]) {
    const f = finaleIndex(cls), b = f.byFleet, v = finaleIndex(cls, dangerIndexV1), d = finaleIndex(cls, dangerModel);
    console.log(`  finale class ${cls} (L${FINALE_LEVEL[cls - 1]})  P ${f.mean.toFixed(2)}  men ${b.men.toFixed(2)} plush ${b.plush.toFixed(2)} fantasy ${b.fantasy.toFixed(2)}  [${v.mean.toFixed(2)}]  {${d.mean.toFixed(2)}}`);
  }
}

// Every fight in the classic view, in 3D with the bots' hands and in 3D with a family's (lib/hands.mjs), one line per
// fight and skill (mean over the kits). hit: full ships' worth of damage taken a minute; time: the fights won; aim: the
// share of the time with a target in reach that the crosshair is on a ship.
async function both({ seeds, skills, kits, levels }, t0) {
  const rows = [], kinds = [], VIEWS = [{ fp: false }, { fp: true }, { fp: true, hands: true }];
  if (!process.argv.includes('--no-raid')) for (const level of levels) kinds.push({ kind: 'raid', level, name: `raid L${level}` });
  if (!process.argv.includes('--no-finale')) for (const cls of [1, 2, 3]) kinds.push({ kind: 'finale', cls, level: FINALE_LEVEL[cls - 1], name: `finale c${cls}` });
  for (const k of kinds) for (const skill of skills) for (const v of VIEWS) rows.push({ ...k, skill, ...v });
  const per = kits.length * seeds;
  const res = await runPool(rows.flatMap((r) => kits.flatMap((kit) => rowFights({ ...r, kit, seeds }))));
  console.log(`classic | 3D, bots | 3D, hands: ${per} fights a cell (${kits.join(', ')})`);
  console.log('fight      skill   win                 lowest hull         time won            hit a minute        aim');
  const pc = (x) => `${Math.round(x * 100)}%`, n = (d) => (x) => x.toFixed(d), cell = (xs, f) => xs.map((x) => f(x).padStart(4)).join(' ').padEnd(20);
  for (let i = 0; i < rows.length; i += VIEWS.length) {
    const c = VIEWS.map((_, j) => {
      const rs = res.slice((i + j) * per, (i + j + 1) * per), won = rs.filter((r) => r.win);
      return { ...summary(rs), t: won.reduce((q, r) => q + r.t, 0) / Math.max(1, won.length), aim: rs.reduce((q, r) => q + r.onHull, 0) / rs.length };
    });
    const g = (k) => c.map((x) => x[k]);
    console.log(`${rows[i].name.padEnd(10)} ${rows[i].skill.padEnd(5)} ${cell(g('win'), pc)}${cell(g('minHp'), n(2))}${cell(g('t'), (x) => `${n(0)(x)}s`)}${cell(g('took'), n(2))}${g('aim').slice(1).map(pc).join(' ')}`);
  }
  console.log(`\nbalance: ${res.length} fights in ${Math.round((Date.now() - t0) / 1000)} s`);
}

if (isMainThread && isMain(import.meta.url)) {
  const seeds = Number(arg('--seeds', 12));
  const skills = arg('--skills', SKILL_IDS.join(',')).split(',');
  const kits = arg('--kits', KITS.join(',')).split(',');
  const levels = arg('--levels', '1,2,3,4,5,6,7,8').split(',').map(Number);
  const t0 = Date.now(), fp = process.argv.includes('--fp');
  if (process.argv.includes('--both')) await both({ seeds, skills, kits, levels }, t0);
  else printIndex();
  if (!process.argv.includes('--index') && !process.argv.includes('--both')) {
    console.log(`\nfight sweep, ${seeds} seed(s) per row (win = first try; hull = average lowest hull, 0 when destroyed)`);
    console.log('fight       kit      skill   win  hull   time  heavy/m gadget/m maneuver/m  hull damage by why          flags');
    const rowsOf = [];
    if (!process.argv.includes('--no-raid')) for (const level of levels) rowsOf.push({ kind: 'raid', level, name: `raid L${level}` });
    if (!process.argv.includes('--no-finale')) for (const cls of [1, 2, 3]) rowsOf.push({ kind: 'finale', cls, level: FINALE_LEVEL[cls - 1], name: `finale c${cls}` });
    const rows = [];
    for (const row of rowsOf) for (const kit of kits) for (const skill of skills) rows.push({ ...row, kit, skill, seeds, fp });
    const tasks = rows.flatMap((r) => rowFights(r));
    const res = await runPool(tasks);
    const fights = res.length;
    rows.forEach((row, i) => {
      const s = summary(res.slice(i * seeds, (i + 1) * seeds));
      const pm = s.perMin;
      console.log(`${row.name.padEnd(11)} ${row.kit.padEnd(8)} ${row.skill.padEnd(5)} ${String(Math.round(s.win * 100)).padStart(4)}%  ${s.minHp.toFixed(2)}  ${String(Math.round(s.t)).padStart(4)}s  ${pm.heavy.toFixed(1).padStart(6)}  ${pm.gadget.toFixed(1).padStart(7)}  ${pm.maneuver.toFixed(1).padStart(9)}   ${s.top.padEnd(27)} ${s.flags.join(', ')}`);
    });
    // 20 8.2: each level's mean over the kits, and its worst kit
    console.log('\nper fight and skill, mean over the kits (worst kit):');
    const by = new Map();
    rows.forEach((row, i) => {
      const s = summary(res.slice(i * seeds, (i + 1) * seeds)), key = `${row.name} ${row.skill}`;
      if (!by.has(key)) by.set(key, []);
      by.get(key).push({ kit: row.kit, win: s.win, hull: s.minHp });
    });
    for (const [key, ks] of by) {
      const m = (k) => ks.reduce((a, x) => a + x[k], 0) / ks.length, lo = (k) => ks.reduce((a, x) => (x[k] < a[k] ? x : a));
      console.log(`  ${key.padEnd(18)} win ${String(Math.round(m('win') * 100)).padStart(3)}% (${lo('win').kit} ${Math.round(lo('win').win * 100)}%)  hull ${m('hull').toFixed(2)} (${lo('hull').kit} ${lo('hull').hull.toFixed(2)})`);
    }
    console.log(`\nbalance: ${fights} fights in ${Math.round((Date.now() - t0) / 1000)} s`);
  }
}
