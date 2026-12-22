// Headless campaign runs: the autopilot crew takes missions, shops, warps and fights.
// Phases 1 and 2 (90 9.3, 9.4): --quick asserts that a 20-minute autopilot run per origin throws nothing and never
// sticks in a dialog, and that the ok bot wins the legacy raid, recon, battle and delivery quests at levels 1 to 3.
// --full adds hour-long runs of the five-campaign matrix (90 10.5). Victory of a whole campaign returns as the
// quick-tier assert in phase 3, with the mission framework.
// Usage: node tests/campaign.mjs [skill] [origin] [minutes] [runs]   (one JSON line per run, the first one verbose)
//        node tests/campaign.mjs --quick | --full                      (test tiers, used by tests/run.mjs)
import { newWorld, newGame, simStep, DT } from '../src/sim/game.js';
import { newCampaign, startCampaign } from '../src/sim/campaign.js';
import { mkQuest, questPoint } from '../src/sim/legacyquests.js';
import { planetById } from '../src/sim/world.js';
import { makeAutopilot, autopilotStep } from '../src/sim/autopilot.js';
import { isMain } from './lib/cli.mjs';

// ---------------------------------------------------------------- a whole campaign (as far as it goes in maxT)

// stopAtWin false keeps flying after the victory node ('keep'), so a timed run exercises the post-war game too.
export function playCampaign({ skill = 'ok', origin = 'adventurers', seed = 1, maxT = 5400, verbose = false, loyal = null, stopAtWin = true }) {
  const w = newWorld(seed);
  const c = newGame(w, origin);
  const ap = makeAutopilot({ skill, seed, loyal });
  let lastDone = 0, spins = 0, lastT = -1, events = 0;
  let wonAt = null;
  while (c.time < maxT && !(stopAtWin && (c.won || ap.done))) {
    if (c.won && wonAt === null) { wonAt = Math.round(c.time); ap.log.push(`  t=${wonAt}s  WON for ${c.won}`); }
    if (c.time === lastT) {
      if (++spins > 500) {
        const d = w.dialog;
        throw new Error(`stuck at t=${Math.round(c.time)} dialog=${d ? `${d.id}:${d.options.map((o) => o.key + (o.disabled ? '(x)' : '')).join('|')}` : 'none'} quest=${c.quest ? c.quest.title : 'none'} gold=${c.gold} rep=${JSON.stringify(c.rep)}`);
      }
    } else { spins = 0; lastT = c.time; }
    const controls = autopilotStep(w, ap, DT);
    if (!controls) continue;
    simStep(w, controls, DT);
    events += w.events.length;
    w.events.length = 0;
    if (c.missionsDone !== lastDone) {
      lastDone = c.missionsDone;
      ap.log.push(`  t=${Math.round(c.time)}s  DONE #${c.missionsDone}  rank=${c.rank} gold=${c.gold} deaths=${c.deaths} hull=${c.hull} rep=${JSON.stringify(c.rep)}${c.ally ? ` ally=${c.ally}` : ''}`);
    }
  }
  if (verbose) console.log(ap.log.join('\n'));
  return {
    won: c.won, wonAt, time: Math.round(c.time), missions: c.missionsDone, rank: c.rank, deaths: c.deaths, gold: c.gold, kills: c.kills,
    enc: ap.enc, hull: c.hull, ships: Object.keys(c.ships), ally: c.ally, events,
  };
}

// ---------------------------------------------------------------- one legacy quest, start to finish

// The crew of an origin at a given level, flown by the autopilot from a short hop away (a long haul for the
// delivery) until the quest is settled, the crew is wiped out, or maxT passes.
export function runQuest({ type, level = 1, skill = 'ok', seed = 1, origin = 'adventurers', maxT = 300 }) {
  const w = newWorld(seed);
  const c = newCampaign(origin);
  c.rank = level;
  c.encT = 1e9;
  startCampaign(w, c);
  const home = planetById(w, c.lastPlanet);
  const q = mkQuest(w, type, home, level);
  c.quest = q;
  const pt = questPoint(w, q, {});
  const p = w.player, a = Math.atan2(pt.y, pt.x), r = type === 'delivery' ? 5000 : 1900;
  p.x = pt.x + Math.cos(a) * r; p.y = pt.y + Math.sin(a) * r; p.vx = 0; p.vy = 0;
  const ap = makeAutopilot({ skill, seed, shop: false });
  let minHp = 1, done = false, dead = false, spins = 0;
  while (w.t < maxT) {
    if (c.deaths > 0) { dead = true; break; }
    if (!c.quest) { done = true; break; }
    if (w.dialog) { // no shopping in this run: close whatever opened (an encounter cannot: encT is huge)
      w.dialog = null;
      if (++spins > 50) break;
      continue;
    }
    const controls = autopilotStep(w, ap, DT);
    if (!controls) continue;
    simStep(w, controls, DT);
    w.events.length = 0;
    if (w.player.alive) minHp = Math.min(minHp, w.player.hp / w.player.maxHp);
  }
  return { win: done && !dead, dead, t: Math.round(w.t), minHp };
}

// ---------------------------------------------------------------- tiers

const ORIGIN_RUNS = [
  { origin: 'adventurers', loyal: 'plush', seed: 5 },
  { origin: 'pirates', loyal: 'pirates', seed: 5 },
];
const MATRIX = [
  ...ORIGIN_RUNS,
  { origin: 'adventurers', loyal: 'men', seed: 5 },
  { origin: 'adventurers', loyal: 'fantasy', seed: 5 },
  { origin: 'pirates', loyal: 'fantasy', seed: 5 },
];
const QUESTS = ['raid', 'recon', 'battle', 'delivery'];

function runTier(full) {
  let passed = 0, failed = 0;
  const report = (ok, line) => { if (ok) passed++; else failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
  // 1. the autopilot plays the campaign without throwing or sticking (20 minutes per origin; an hour in --full)
  for (const run of full ? MATRIX : ORIGIN_RUNS) {
    const t0 = Date.now(), maxT = full ? 3600 : 1200;
    let r = null, err = null;
    try { r = playCampaign({ skill: 'ok', maxT, stopAtWin: false, ...run }); } catch (e) { err = e; }
    const ok = !err && r.time >= maxT - 1;
    report(ok, `autopilot ${run.origin} loyal to ${run.loyal} seed ${run.seed}, ${maxT / 60} min (${Date.now() - t0} ms) ${err ? err.stack : JSON.stringify(r)}`);
  }
  // 2. the ok bot wins each legacy quest kind at levels 1 to 3
  for (const type of QUESTS) {
    for (const level of [1, 2, 3]) {
      const t0 = Date.now();
      let r = null, err = null;
      try { r = runQuest({ type, level, skill: 'ok', seed: 40 + level }); } catch (e) { err = e; }
      report(!err && r.win, `legacy ${type} level ${level} (${Date.now() - t0} ms) ${err ? err.stack : JSON.stringify(r)}`);
    }
  }
  console.log(`\ncampaign: ${passed} won, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--quick') || args.includes('--full')) runTier(args.includes('--full'));
  else {
    const [skill = 'ok', origin = 'adventurers', minutes = '30', runs = '1'] = args;
    for (let i = 0; i < Number(runs); i++) {
      const r = playCampaign({ skill, origin, seed: 100 + i * 13, maxT: Number(minutes) * 60, verbose: i === 0 });
      console.log(JSON.stringify(r));
    }
  }
}

