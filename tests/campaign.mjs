// Headless full-campaign playthrough: the autopilot crew takes missions, shops, warps and fights until victory.
// Usage: node tests/campaign.mjs [skill] [origin] [runs]     (prints one JSON line per run)
//        node tests/campaign.mjs --quick | --full            (test tiers, used by tests/run.mjs)
import { newWorld, newGame, simStep, DT } from '../src/sim/game.js';
import { makeAutopilot, autopilotStep } from '../src/sim/autopilot.js';
import { isMain } from './lib/cli.mjs';

export function playCampaign({ skill = 'ok', origin = 'adventurers', seed = 1, maxT = 5400, verbose = false, loyal = null }) {
  const w = newWorld(seed);
  const c = newGame(w, origin);
  const ap = makeAutopilot({ skill, seed, loyal });
  let lastDone = 0;
  let spins = 0, lastT = -1;
  while (c.time < maxT && !c.won) {
    if (c.time === lastT) { if (++spins > 500) throw new Error('stuck at t=' + c.time + ' dialog=' + (w.dialog ? w.dialog.id + ':' + w.dialog.options.map((o) => o.label + (o.disabled ? '(x)' : '')).join('|') : 'none') + ' quest=' + (c.quest ? c.quest.title : 'none') + ' gold=' + c.gold + ' rep=' + JSON.stringify(c.rep)); } else { spins = 0; lastT = c.time; }
    const controls = autopilotStep(w, ap, DT);
    if (ap.done) break;
    if (!controls) continue;
    simStep(w, controls, DT);
    w.events.length = 0;
    if (c.questsDone !== lastDone) { lastDone = c.questsDone; ap.log.push(`  t=${Math.round(c.time)}s  DONE #${c.questsDone}  gold=${c.gold} deaths=${c.deaths} rep=${JSON.stringify(c.rep)}`); }
  }
  if (verbose) console.log(ap.log.join('\n'));
  return { won: c.won, time: Math.round(c.time), quests: c.questsDone, deaths: c.deaths, gold: c.gold, kills: c.kills, enc: ap.enc, up: c.up, hull: c.hull };
}

// Test tiers: the five-campaign matrix of 90 10.5 (quick = runs 1 and 2, full adds runs 3 to 5). Each run must
// win for the faction it stayed loyal to. The quick runs are v1's "a bot crew can finish a whole campaign from
// each origin" (seed 5): loyal to the start planet's faction is what the autopilot picks when loyal is unset.
const RUNS = {
  quick: [{ origin: 'adventurers', loyal: 'plush', seed: 5 }, { origin: 'pirates', loyal: 'pirates', seed: 5 }],
  full: [
    { origin: 'adventurers', loyal: 'men', seed: 5 },
    { origin: 'adventurers', loyal: 'fantasy', seed: 5 },
    { origin: 'pirates', loyal: 'fantasy', seed: 5 },
  ],
};

function runTier(full) {
  const runs = full ? [...RUNS.quick, ...RUNS.full] : RUNS.quick;
  let failed = 0;
  for (const run of runs) {
    const t0 = Date.now();
    let r, err = null;
    try { r = playCampaign({ skill: 'ok', ...run }); } catch (e) { err = e; }
    const ok = !err && r.won === run.loyal;
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} campaign ${run.origin} loyal to ${run.loyal} seed ${run.seed} (${Date.now() - t0} ms) ${err ? err.message : JSON.stringify(r)}`);
  }
  console.log(`\ncampaign: ${runs.length - failed} won, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--quick') || args.includes('--full')) runTier(args.includes('--full'));
  else {
    const [skill = 'ok', origin = 'adventurers', runs = '3'] = args;
    for (let i = 0; i < Number(runs); i++) {
      const r = playCampaign({ skill, origin, seed: 100 + i * 13, verbose: i === 0 });
      console.log(JSON.stringify(r));
    }
  }
}
