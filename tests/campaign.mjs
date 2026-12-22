// Full bot campaigns (90 10.5, 20 9.4, 40 12.3 item 19): the autopilot crew plays from a new game to victory
// through the mission framework. It takes jobs from the boards, shops by the policy of 20 9.3 through the
// 40 5.13 keys, pledges, flies the three story chapters and wins.
//   --quick (npm test): adventurers loyal to the Plushies and pirates loyal to the Pirates both win.
//   --full: the five-campaign matrix, each also held to the milestones of 20 9.4 (a frigate and the oath by
//   mission 8, a flagship by mission 13, victory by mission 16), gold never below zero, every hull bought fitted
//   with at least one item before the next one is bought, and no dialog the autopilot had to close by force.
// Every run must win within 6 hours of sim time and never stick (v1's 500-spin detector).
// Usage: node tests/campaign.mjs --quick | --full
//        node tests/campaign.mjs [origin] [loyal] [seed] [skill]   (one run with the per-mission log)
import { newWorld, newGame, simStep, DT } from '../src/sim/game.js';
import { LINES } from '../src/sim/data.js';
import { HULLS } from '../src/sim/hulldata.js';
import { makeAutopilot, autopilotStep } from '../src/sim/autopilot.js';
import { isMain } from './lib/cli.mjs';

export const MAX_T = 6 * 3600;
export const MILESTONES = { frigate: 8, pledge: 8, flagship: 13, win: 16 }; // by mission n (20 9.4)

const techLine = (c, id = c.hull) => LINES.map((l) => { const t = c.ships[id].tech[l]; return t ? `${t.id}${t.mk}` : '-'; }).join(',');

// One campaign from a new game. → { won, final, missions, time, at: { frigate, pledge, flagship, win } (missions
// done when each happened), minGold, problems, log, ... }. stopAtWin false keeps flying after the victory node.
export function playCampaign({ origin = 'adventurers', loyal = null, seed = 5, skill = 'ok', maxT = MAX_T, stopAtWin = true, encounter = 'random', verbose = false } = {}) {
  const w = newWorld(seed);
  const c = newGame(w, origin);
  const ap = makeAutopilot({ skill, seed, loyal, encounter });
  const at = { frigate: null, pledge: null, flagship: null, win: null };
  const log = [], problems = [];
  let minGold = c.gold, spins = 0, lastT = -1, bought = null, held = null, wonT = null, final = false;
  const t = () => `t=${Math.round(c.time)}s`;
  const note = (ev) => {
    if (ev.type === 'hullBuy') {
      const h = HULLS[ev.id];
      if (bought && c.ships[bought] && !LINES.some((l) => c.ships[bought].tech[l])) problems.push(`bought the ${h.name} before fitting anything to the ${HULLS[bought].name}`);
      bought = ev.id;
      if (h.cls >= 2 && at.frigate === null) at.frigate = c.missionsDone;
      if (h.cls === 3 && at.flagship === null) at.flagship = c.missionsDone;
      log.push(`  ${t()}  bought the ${h.name} (class ${h.cls}) after ${c.missionsDone} missions, gold=${c.gold}`);
    } else if (ev.type === 'pledge') {
      at.pledge = c.missionsDone;
      log.push(`  ${t()}  PLEDGED to ${ev.faction} after ${c.missionsDone} missions`);
    } else if (ev.type === 'missionDone') {
      if (ev.story === 3) final = true;
      const m = held && held.tpl === ev.tpl ? held : { level: '?', fails: '?' };
      log.push(`  ${t()}  #${c.missionsDone} ${ev.tpl}${ev.story ? ` (chapter ${ev.story})` : ''} L${m.level} for ${ev.giver}, tries ${m.fails + 1}`
        + `  hull=${c.hull} tech=${techLine(c)} gold=${c.gold} deaths=${c.deaths}${ev.bonusWon ? ' +bonus' : ''}`);
    } else if (ev.type === 'respawn') log.push(`  ${t()}  towed to ${c.lastPlanet}${c.mission ? ` (holding ${c.mission.tpl}, try ${(c.mission.fails || 0) + 1})` : ''}`);
  };
  try {
    while (c.time < maxT && !(stopAtWin && (ap.done || (wonT !== null && c.time - wonT > 30)))) {
      if (c.time === lastT) {
        if (++spins > 500) {
          const d = w.dialog;
          throw new Error(`stuck at ${t()} dialog=${d ? `${d.id}:${d.options.map((o) => o.key + (o.disabled ? '(x)' : '')).join('|')}` : 'none'} mission=${c.mission ? c.mission.tpl : 'none'} gold=${c.gold}`);
        }
      } else { spins = 0; lastT = c.time; }
      const controls = autopilotStep(w, ap, DT);
      if (controls) simStep(w, controls, DT);
      for (const ev of w.events) note(ev);
      w.events.length = 0;
      if (c.gold < minGold) minGold = c.gold;
      if (c.mission) held = { tpl: c.mission.tpl, level: c.mission.level, fails: c.mission.fails || 0 };
      if (c.won && wonT === null) { wonT = c.time; at.win = c.missionsDone; log.push(`  ${t()}  WON for ${c.won} after ${c.missionsDone} missions`); }
    }
  } catch (e) {
    e.log = [...log, `  ${t()}  holding ${c.mission ? `${c.mission.tpl} stage ${c.mission.stage}` : 'nothing'}`];
    throw e;
  }
  if (ap.forced) problems.push(`${ap.forced} dialog(s) closed by force`);
  if (verbose) console.log([...log, '  autopilot:', ...ap.log].join('\n'));
  return {
    won: c.won, final, missions: c.missionsDone, time: Math.round(c.time), at, minGold, rank: c.rank, deaths: c.deaths,
    gold: c.gold, kills: c.kills, hull: c.hull, tech: techLine(c), ships: Object.keys(c.ships), ally: c.ally, enc: ap.enc,
    forced: ap.forced, problems, log,
  };
}

// The full tier's extra checks on a finished run (20 9.4, 90 10.5). "A flagship by mission 13" holds for a crew
// that won before its 13th mission without one: the campaign never reached the point where it was due.
export function milestoneProblems(r) {
  const out = [...r.problems];
  if (r.minGold < 0) out.push(`gold went down to ${r.minGold}`);
  const flown = r.at.win ?? r.missions;
  for (const [k, n] of Object.entries(MILESTONES)) {
    const late = r.at[k] === null ? k === 'win' || flown > n : r.at[k] > n;
    if (late) out.push(`${k} at mission ${r.at[k] ?? 'never'} (wanted by ${n})`);
  }
  return out;
}

// ---------------------------------------------------------------- tiers (90 10.5)

const QUICK = [
  { origin: 'adventurers', loyal: 'plush', seed: 5 },
  { origin: 'pirates', loyal: 'pirates', seed: 5 },
];
const MATRIX = [
  ...QUICK,
  { origin: 'adventurers', loyal: 'men', seed: 5 },
  { origin: 'adventurers', loyal: 'fantasy', seed: 5 },
  { origin: 'pirates', loyal: 'fantasy', seed: 5 },
];

function runTier(full) {
  let passed = 0, failed = 0;
  for (const run of full ? MATRIX : QUICK) {
    const t0 = Date.now();
    let r = null, err = null;
    try { r = playCampaign({ skill: 'ok', ...run }); } catch (e) { err = e; }
    const bad = err ? [String(err.stack || err)] : [];
    if (r && !(r.won && r.final)) bad.push(r.won ? 'won without settling story chapter 3' : `no victory within ${MAX_T / 3600} h of sim time`);
    if (r && full) bad.push(...milestoneProblems(r));
    const ok = !bad.length;
    if (ok) passed++; else failed++;
    const head = `${run.origin} loyal to ${run.loyal}, seed ${run.seed} (${Math.round((Date.now() - t0) / 1000)} s)`;
    const summary = r ? JSON.stringify({ won: r.won, missions: r.missions, time: r.time, at: r.at, minGold: r.minGold, deaths: r.deaths, hull: r.hull, tech: r.tech, ships: r.ships, enc: r.enc, forced: r.forced }) : '';
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${head} ${summary}`);
    if (ok && full) console.log(r.log.join('\n')); // the per-mission lines of 20 9.4
    if (!ok) {
      for (const b of bad) console.log(`       ${b}`);
      const tail = r ? r.log : err && err.log;
      if (tail) console.log(tail.slice(-40).join('\n'));
    }
  }
  console.log(`\ncampaign: ${passed} won, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--quick') || args.includes('--full')) runTier(args.includes('--full'));
  else {
    const [origin = 'adventurers', loyal = null, seed = '5', skill = 'ok'] = args;
    const t0 = Date.now();
    let r;
    try { r = playCampaign({ origin, loyal: loyal === 'null' ? null : loyal, seed: Number(seed), skill, verbose: true }); } catch (e) {
      if (e.log) console.log(e.log.join('\n'));
      throw e;
    }
    const { log, ...rest } = r;
    console.log(JSON.stringify(rest), `(${Math.round((Date.now() - t0) / 1000)} s)`);
    const bad = milestoneProblems(r);
    if (bad.length) console.log(`milestones: ${bad.join('; ')}`);
  }
}
