// The fight sweep (20 9.4): for each level, kit, skill and seed, the reference raid (levels 1 to 8) and the finale
// core (once per hull class) around a crew with the 20 8.2 loadout, flown by the bot crew until one side is gone or
// 300 s pass. Prints first-try win, lowest hull, time, heavy / gadget / maneuver uses per minute and the main
// source of hull damage, and flags a fitted button never pressed or one source over half the damage (90 10.6).
// Also exports dangerIndex, the design check of 20 8.4, for tests/ladder.test.mjs.
// Usage: node tests/balance.mjs [--seeds N] [--skills kid,ok,ace] [--kits men,plush,fantasy,pirates]
//                               [--levels 1,2,...] [--no-raid] [--no-finale] [--index]
import { newWorld, simStep, DT } from '../src/sim/game.js';
import { buildScenario, LOADOUT } from '../src/sim/scenarios.js';
import { makeBot, botControls } from '../src/sim/bots.js';
import { buildSquad } from '../src/sim/enemies.js';
import { ARCH, FLEET, LEVEL, fleetTech } from '../src/sim/fleetdata.js';
import { HULLS } from '../src/sim/hulldata.js';
import { techMk } from '../src/sim/techdata.js';
import { MT } from '../src/sim/missiondata.js';
import { TUNE, FACTION_IDS, WAR_FACTIONS } from '../src/sim/data.js';
import { lvl, clamp } from '../src/sim/util.js';
import { isMain } from './lib/cli.mjs';

export const KITS = ['men', 'plush', 'fantasy', 'pirates'];
export const SKILL_IDS = ['kid', 'ok', 'ace'];
export const FINALE_LEVEL = [5, 7, 8]; // by hull class (20 8.2)
// The fleets a kit can meet: any other faction in a raid, a war faction in a finale (the story enemy).
export const raidFleets = (kit) => FACTION_IDS.filter((f) => f !== kit);
export const finaleFleets = (kit) => WAR_FACTIONS.filter((f) => f !== kit);

// ---------------------------------------------------------------- the fight sweep

// One reference fight. → { win, dead, t, minHp (0 when destroyed), uses: { heavy, gadget, maneuver }, tally }
export function runFight({ kind = 'raid', level = 1, cls = 3, kit = 'men', fleet, skill = 'ok', seed = 1, maxT = 300, tech = 'ref' }) {
  const w = newWorld(seed);
  const info = buildScenario(w, { kind, level, cls, kit, fleet, tech });
  const bot = makeBot(skill, seed);
  const s = w.player;
  w.tally = {};
  const uses = { heavy: 0, gadget: 0, maneuver: 0 };
  let minHp = 1, win = false, dead = false;
  while (w.t < maxT) {
    simStep(w, botControls(w, bot, DT), DT);
    for (const ev of w.events) if (ev.player && ev.type in uses && ev.ship === s) uses[ev.type]++;
    w.events.length = 0;
    w.dialog = null;
    if (!s.alive || w.player !== s) { dead = true; break; }
    minHp = Math.min(minHp, s.hp / s.maxHp);
    let left = 0;
    for (const id of info.foes) { const o = w.byId.get(id); if (o && o.alive) left++; }
    if (!left) { win = true; break; }
  }
  return { win, dead, t: w.t, minHp: dead ? 0 : minHp, uses, tally: w.tally, info, tech: s.tech };
}

// Every seed of one row (level or finale class × kit × skill), the fleet turning over with the seed.
export function sweepRow({ kind, level, cls, kit, skill, seeds }) {
  const fleets = kind === 'finale' ? finaleFleets(kit) : raidFleets(kit);
  const rows = [];
  for (let i = 0; i < seeds; i++) {
    const seed = 1000 + i * 7 + (kind === 'finale' ? 20 + cls : level);
    rows.push(runFight({ kind, level, cls, kit, fleet: fleets[i % fleets.length], skill, seed }));
  }
  return rows;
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
  const gun = tech.gun && A.gun !== 'none' ? AIGUN[tech.gun.id] * A.K * TUNE.aiDmgMul * dmgMul * duty : 0;
  const heavy = tech.heavy ? (HEAVY * A.K * TUNE.aiHeavyMul * (A.heavyMul || 1) * dmgMul) / (HEAVY_CD[f.type] || 1.6) : 0;
  return { E: shCapBase + maxHp / (1 - armor), gun, heavy };
}

// fight = { foes: [ship], allies: [ship] }, loadout = { hull, tech } (a LOADOUT row).
export function dangerIndex(fight, loadout) {
  let D = 0, E = 0, big = 0;
  for (const f of fight.foes) { const o = shipOdds(f); D += o.gun; E += o.E; big = Math.max(big, o.heavy); }
  D += big;
  const h = HULLS[loadout.hull], t = loadout.tech;
  const def = t.defense ? techMk(t.defense.id, t.defense.mk || 1) : null;
  const hit = Math.min(1, (0.9 * h.radius) / 58.8) / (def && def.id === 'smoke' ? def.aimErrMul : 1);
  const gun = t.gun ? CREWGUN[t.gun.id] : 0;
  let Dc = Math.max(h.fan ? 36 : 24, gun) * h.K * h.gunMul + (t.heavy ? HEAVY * h.K : 0);
  const aegis = def && def.id === 'aegis' ? def.shieldMul : 1, plate = def && def.id === 'plate' ? def : null;
  let Ec = h.shield * aegis + (h.hp * (plate ? plate.hullMul : 1)) / (1 - h.armor - (plate ? plate.armor : 0));
  for (const f of fight.allies || []) { const o = shipOdds(f); Dc += 0.3 * o.gun; Ec += 0.3 * o.E; }
  return (D * E * hit) / (Dc * Ec);
}

// The raid: std(L) with the fleet's substitutions plus two freighters, all at level L (MT.scrap not applied).
export function raidFight(L, fleet) {
  const foes = [...buildSquad('std', L, fleet), 'freighter', 'freighter'].map((type) => ({ type, faction: fleet, level: L }));
  return { foes, allies: [] };
}

// The finale core for a hull class (30 4.1): the flagship and frigate, fighter, scout at the class factor; the
// kit's frigate, fighter, fighter, scout one level up with hull × 1.5 and damage × 1.3.
export function finaleFight(cls, fleet, kit) {
  const L = FINALE_LEVEL[cls - 1], f = MT.finaleClass[cls - 1];
  const foes = ['flagship', 'frigate', 'fighter', 'scout'].map((type) => ({ type, faction: fleet, level: L, hpMul: f, shieldMul: f, dmgMul: f }));
  const allies = ['frigate', 'fighter', 'fighter', 'scout'].map((type) => ({ type, faction: kit, level: Math.min(8, L + 1), hpMul: 1.5, dmgMul: 1.3 }));
  return { foes, allies };
}

// Means over the four kits and the fleets each can meet (20 8.4).
export function raidIndex(L) {
  const ps = [];
  for (const kit of KITS) for (const fleet of raidFleets(kit)) ps.push(dangerIndex(raidFight(L, fleet), LOADOUT[L][kit]));
  return { mean: ps.reduce((a, b) => a + b, 0) / ps.length, min: Math.min(...ps), max: Math.max(...ps) };
}
export function finaleIndex(cls) {
  const all = [], by = { men: [], plush: [], fantasy: [] };
  for (const kit of KITS) {
    for (const fleet of finaleFleets(kit)) {
      const p = dangerIndex(finaleFight(cls, fleet, kit), LOADOUT[FINALE_LEVEL[cls - 1]][kit]);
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
  console.log('danger index (20 8.4), MT.scrap applied to the raid:');
  for (let L = 1; L <= 8; L++) {
    const r = raidIndex(L);
    console.log(`  raid L${L}  P ${r.mean.toFixed(2)}  (${r.min.toFixed(2)}–${r.max.toFixed(2)})  as flown ${(r.mean * MT.scrap[L - 1]).toFixed(2)}`);
  }
  for (const cls of [3, 2, 1]) {
    const f = finaleIndex(cls), b = f.byFleet;
    console.log(`  finale class ${cls} (L${FINALE_LEVEL[cls - 1]})  P ${f.mean.toFixed(2)}  men ${b.men.toFixed(2)} plush ${b.plush.toFixed(2)} fantasy ${b.fantasy.toFixed(2)}`);
  }
}

if (isMain(import.meta.url)) {
  const seeds = Number(arg('--seeds', 12));
  const skills = arg('--skills', SKILL_IDS.join(',')).split(',');
  const kits = arg('--kits', KITS.join(',')).split(',');
  const levels = arg('--levels', '1,2,3,4,5,6,7,8').split(',').map(Number);
  const t0 = Date.now();
  printIndex();
  if (!process.argv.includes('--index')) {
    console.log(`\nfight sweep, ${seeds} seed(s) per row (win = first try; hull = average lowest hull, 0 when destroyed)`);
    console.log('fight       kit      skill   win  hull   time  heavy/m gadget/m maneuver/m  hull damage by why          flags');
    const rowsOf = [];
    if (!process.argv.includes('--no-raid')) for (const level of levels) rowsOf.push({ kind: 'raid', level, name: `raid L${level}` });
    if (!process.argv.includes('--no-finale')) for (const cls of [1, 2, 3]) rowsOf.push({ kind: 'finale', cls, level: FINALE_LEVEL[cls - 1], name: `finale c${cls}` });
    let fights = 0;
    for (const row of rowsOf) {
      for (const kit of kits) {
        for (const skill of skills) {
          const s = summary(sweepRow({ ...row, kit, skill, seeds }));
          fights += seeds;
          const pm = s.perMin;
          console.log(`${row.name.padEnd(11)} ${kit.padEnd(8)} ${skill.padEnd(5)} ${String(Math.round(s.win * 100)).padStart(4)}%  ${s.minHp.toFixed(2)}  ${String(Math.round(s.t)).padStart(4)}s  ${pm.heavy.toFixed(1).padStart(6)}  ${pm.gadget.toFixed(1).padStart(7)}  ${pm.maneuver.toFixed(1).padStart(9)}   ${s.top.padEnd(27)} ${s.flags.join(', ')}`);
        }
      }
    }
    console.log(`\nbalance: ${fights} fights in ${Math.round((Date.now() - t0) / 1000)} s`);
  }
}
