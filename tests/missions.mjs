// Every mission template completed by the bot crew (30 §7, 90 10.3).
//   node tests/missions.mjs --quick     npm test tier: checks 1 to 9 of 30 7.1, one seed each
//   node tests/missions.mjs --full      test:full tier: adds highest levels, the kid bot, every finale per hull
//                                       class, save/load and retry at every stage of every template, the
//                                       forced-alarm and popped-hauler seeds
//   node tests/missions.mjs sweep [--seeds 12] [--skills kid,ok,ace] [--tpl a,b] [--levels all|spread|low]
//                                       the balance sweep (30 7.2, D42 bands): prints, never fails
//   node tests/missions.mjs <tpl> [level] [skill] [seed] [kit]   one verbose run
//   node tests/missions.mjs --fp            npm test too: --quick once more in 3D mode (sim/fp.js). Every mission has to be
//                                       won there as well (the boards are left out: they know nothing of the view)
//   Any of the others takes --fp to fly in 3D; sweep --fp --hands flies with a family's thumbs (lib/hands.mjs)
// runTemplate({ tpl, level, skill, seed, kit }) flies one mission headless (30 7.1): the crew of that level's
// reference loadout, the template's offer drawn from a real board, accepted, the crew parked 1900 short of the
// first stage, then botControls → simStep with the harness doing hail and warp, until missionDone or maxT.
// Mission runs go through a pool of worker threads; every run is deterministic on its own.
import { isMainThread, parentPort, workerData, Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { newWorld, simStep, DT } from '../src/sim/game.js';
import { buildScenario, tplKit } from '../src/sim/scenarios.js';
import { makeBot, botControls } from '../src/sim/bots.js';
import { MISSIONS, MT, HELLO, FAIL_LINES, EASE_LINES, OBJ_TIPS } from '../src/sim/missiondata.js';
import { offersFor, missionHint, stripMission } from '../src/sim/missions.js';
import { raiseAlarm } from '../src/sim/complications.js';
import { missionAnchor } from '../src/sim/spawns.js';
import { hail, canHail, warpTo, warpBlocked, tierOf, pledge, setRep, newCampaign, startCampaign, missionLevel, storyOpen } from '../src/sim/campaign.js';
import { choose } from '../src/sim/dialogs.js';
import { planetById } from '../src/sim/world.js';
import { killShip } from '../src/sim/damage.js';
import { spawnShip } from '../src/sim/enemies.js';
import { setFp } from '../src/sim/fp.js';
import { NPC_NAMES, CARGO, REP, rivalsOf } from '../src/sim/campdata.js';
import { FACTIONS, FACTION_IDS, WAR_FACTIONS, PLANETS } from '../src/sim/data.js';
import { HULLS } from '../src/sim/hulldata.js';
import { makeRng } from '../src/sim/util.js';
import { isMain } from './lib/cli.mjs';
import { makeHands, handsControls } from './lib/hands.mjs';

const KITS = ['men', 'plush', 'fantasy', 'pirates'];
const ALL = Object.values(MISSIONS);
const NONSTORY = ALL.filter((T) => !T.story);
const STORY = ALL.filter((T) => T.story);
const isFinale = (T) => T.story === 3 || !!T.finale;
const lowest = (T) => (T.story ? undefined : (T.lv && T.lv[0]) || 1);
const highest = (T) => (T.story ? 8 : (T.lv && T.lv[1]) || 8);
// one fixed seed per template, so templates do not all share one world
const seedOf = (id, k = 0) => { let h = 17 + k * 101; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return 1 + (h % 9973); };
// common templates take turns with the kits; the others fly their giver's
const kitOf = (T) => (T.pool === 'common' || (!T.faction && !T.planet) ? KITS[NONSTORY.indexOf(T) % 4] : tplKit(T));

// ---------------------------------------------------------------- one run

// opts: tpl, level, skill, seed, kit, cls (finale hull class), stock (tricannon, no tech), fleet, legend, revive, fp (3D mode), hands
// (3D: a family's hands on two pads, lib/hands.mjs, instead of the bots' own),
// maxT (sim seconds, 600 by default: 30 7.1), hook(w, m, r, ctl) → 'stop' ends the run early.
// → { tpl, level, kit, cls, win, firstTry, tries, fails, deaths, time, t, minHp, bonus, stageTimes, partPresses,
//     uses, tally, err }
export function runTemplate(opts) {
  const w = worldFor(opts);
  const info = setup(w, opts);
  if (!info) return blank(opts, 'no offer: the template never showed up on a board');
  return fly(w, info, opts);
}

function worldFor(o) {
  const w = newWorld(o.seed ?? 1);
  if (o.fp) setFp(w, true);
  return w;
}
function setup(w, o) {
  return buildScenario(w, {
    kind: 'tpl', tpl: o.tpl, level: o.level, kit: o.kit, cls: o.cls, fleet: o.fleet, legend: o.legend, revive: o.revive,
    tech: o.stock ? 'none' : o.tech || 'ref', hull: o.stock ? 'tricannon' : o.hull,
  });
}

const blank = (o, err) => ({ tpl: o.tpl, level: o.level ?? null, kit: o.kit ?? null, cls: null, win: false, firstTry: false, tries: 0, fails: 0, deaths: 0, time: 0, t: 0, minHp: 0, bonus: null, stageTimes: [], partPresses: 0, uses: { heavy: 0, gadget: 0, maneuver: 0 }, tally: {}, err });

function fly(w, info, o) {
  const c = w.c, m = info.mission;
  const H = o.hands && w.fp ? makeHands(o.skill || 'ok', o.seed ?? 1) : null, bot = H ? H.bot : makeBot(o.skill || 'ok', o.seed ?? 1);
  const r = { ...blank(o, null), level: info.level, kit: info.kit, cls: info.cls, minHp: 1 };
  const maxT = o.maxT ?? 600, t0 = w.t, deaths0 = c.deaths;
  w.tally = {};
  let lastT = -1, spins = 0;
  try {
    while (w.t - t0 < maxT) {
      if (w.t === lastT) { if (++spins > 400) throw new Error(`stuck at t=${w.t.toFixed(1)}: dialog ${w.dialog ? `${w.dialog.id}:${w.dialog.options.map((x) => x.key).join('|')}` : 'none'}`); } else { spins = 0; lastT = w.t; }
      if (w.dialog) { closeDialog(w); if (drain(w, m, r, o)) break; continue; }
      // hooks look before the harness acts too (a hail can hand a stage in the moment it goes active); ctl is null
      if (o.hook && o.hook(w, m, r, null) === 'stop') { r.stopped = true; break; }
      const s = w.player, hint = missionHint(w);
      if (s && s.alive && hint) {
        if (hint.hail && w.nearPlanet && w.nearPlanet.id === hint.hail && canHail(w) && Math.hypot(s.vx, s.vy) < 260 && hail(w)) {
          if (drain(w, m, r, o)) break;
          continue;
        }
        if (hint.warpTo && !warpBlocked(w)) { const pl = planetById(w, hint.warpTo); if (pl) warpTo(w, pl); }
      }
      const ctl = H ? handsControls(w, H, DT) : botControls(w, bot, DT);
      if (o.hook && o.hook(w, m, r, ctl) === 'stop') { r.stopped = true; break; }
      if (ctl.weapons.sub) r.partPresses++;
      simStep(w, ctl, DT);
      if (m.rt && m.rt.state === 'active') r.stageTimes[m.stage] = (r.stageTimes[m.stage] || 0) + DT;
      const p = w.player;
      if (p) r.minHp = Math.min(r.minHp, p.alive ? p.hp / p.maxHp : 0);
      if (drain(w, m, r, o)) break;
    }
  } catch (e) {
    r.err = String((e && e.stack) || e).split('\n').slice(0, 4).join(' | ');
  }
  r.fails = m.fails | 0;
  r.deaths = c.deaths - deaths0;
  r.tries = 1 + r.fails;
  r.time = Math.round((m.time || 0) * 10) / 10;
  r.t = Math.round((w.t - t0) * 10) / 10;
  r.bonus = m.bonus ?? null;
  r.firstTry = r.win && r.fails === 0 && r.deaths === 0;
  r.tally = w.tally || {};
  r.stageTimes = r.stageTimes.map((x) => Math.round((x || 0) * 10) / 10);
  return r;
}

// Events since the last step: missionDone ends the run; button uses are counted.
function drain(w, m, r, o) {
  let done = false;
  for (const ev of w.events) {
    if (ev.type === 'missionDone' && ev.tpl === m.tpl) { r.win = true; done = true; }
    else if (ev.player && (ev.type === 'heavy' || ev.type === 'gadget' || ev.type === 'maneuver')) r.uses[ev.type]++;
    if (o.onEvent) o.onEvent(w, m, r, ev);
  }
  w.events.length = 0;
  return done;
}

// The harness answers every dialog the way a crew in a hurry would: hand in, launch, pay the fine.
const DIALOG_KEYS = ['ok', 'launch', 'pay', 'keep', 'leave', 'later', 'no', 'back'];
function closeDialog(w) {
  const d = w.dialog;
  for (const k of DIALOG_KEYS) if (d.options && d.options.some((x) => x.key === k && !x.disabled) && choose(w, k)) return;
  const x = d.options && (d.back != null ? d.options[d.back] : d.options.find((q) => !q.disabled));
  if (x && !x.disabled && x.act) x.act();
  if (w.dialog === d) w.dialog = null;
}

// ---------------------------------------------------------------- the mission's entities

const liveIds = (w, m) => ({
  ships: w.ships.filter((s) => s.missionId === m.uid && s.alive && !s.gone).map((s) => s.id),
  props: w.props.filter((p) => p.missionId === m.uid).map((p) => p.id),
  kegs: w.kegs.filter((k) => k.missionId === m.uid).map((k) => k.id),
});
function leftovers(w, ids) {
  const out = [];
  for (const s of w.ships) if (ids.ships.includes(s.id) && s.alive && !s.gone) out.push(`ship ${s.id} ${s.type}`);
  for (const p of w.props) if (ids.props.includes(p.id)) out.push(`prop ${p.id} ${p.kind}`);
  for (const k of w.kegs) if (ids.kegs.includes(k.id)) out.push(`keg ${k.id}`);
  return out;
}
const tagsOf = (x) => (x.tags && x.tags.length ? x.tags : x.tag ? [x.tag] : []);
const tagged = (w, m, tag) => w.ships.filter((s) => s.missionId === m.uid && s.alive && !s.gone && tagsOf(s).includes(tag));

// How a stage's objective can be made to fail on purpose (30 7.1 check 5), or null.
const DEF_TAG = { destroy: 'obj', escort: 'convoy', defend: 'ward', disable: 'mark' };
function failMode(st) {
  const p = st.p || {}, comps = st.comps || [];
  if (comps.some((cp) => cp.type === 'timer' && cp.kind === 'hard')) return 'late';
  if (st.obj === 'escort' && p.need !== 0) return 'convoy';
  if (st.obj === 'defend' && p.need !== 0) return 'ward';
  if ((st.obj === 'destroy' || st.obj === 'disable') && comps.some((cp) => cp.type === 'flee')) return 'escaped';
  return null;
}

// Push a stage over the edge: kill what must be guarded, run the clock out, or let the runner reach its exit.
const XP = { x: 0, y: 0, vx: 0, vy: 0 };
function forceFail(w, m, st, mode, ctx) {
  const p = st.p || {};
  if (mode === 'convoy' || mode === 'ward') {
    for (const s of tagged(w, m, p.tag || DEF_TAG[st.obj])) killShip(w, s, { why: 'test' });
    return true;
  }
  if (mode === 'late') {
    // the clock's state: the stage's complication states (m.rt.comps, one per stage.comps entry), or the timers list
    let hit = false;
    (st.comps || []).forEach((cp, i) => {
      const cs = m.rt && m.rt.comps && m.rt.comps[i];
      if (cp.type === 'timer' && cp.kind === 'hard' && cs && typeof cs.left === 'number' && cs.left > 0) { cs.left = Math.min(cs.left, DT / 2); hit = true; }
    });
    for (const t of (m.rt && m.rt.timers) || []) if (t.kind === 'hard' && typeof t.left === 'number' && !hit) { t.left = Math.min(t.left, DT / 2); hit = true; }
    return hit;
  }
  if (mode === 'escaped') {
    const fc = (st.comps || []).find((cp) => cp.type === 'flee');
    const runners = tagged(w, m, fc.tag || p.tag || DEF_TAG[st.obj]);
    if (!runners.length) return false;
    const when = fc.when || { on: 'start' };
    for (const s of runners) {
      if (when.hull != null && s.hp > s.maxHp * when.hull) { s.hp = Math.max(1, s.maxHp * (when.hull - 0.02)); ctx.wait = (ctx.wait || 0) + 1; }
    }
    if (ctx.wait && ctx.wait < 120 && !runners.some((s) => s.ai && s.ai.mode === 'flee')) { ctx.wait++; return false; }
    missionAnchor(w, m, fc.to, XP);
    for (const s of runners) { s.x = XP.x; s.y = XP.y; s.vx = 0; s.vy = 0; }
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- tasks (run in the worker pool)

export const TASKS = {
  run: (o) => runTemplate(o),

  // 30 7.1 check 4: play to stage i, save (strip, JSON), load into a fresh world, resume at the checkpoint, win.
  saveload(o) {
    const w = worldFor(o);
    const info = setup(w, o);
    if (!info) return { ok: false, why: 'no offer' };
    let snap = null;
    const r1 = fly(w, info, { ...o, hook: (w2, m) => (m.stage === o.stage && m.rt && m.rt.state === 'active' && (snap = JSON.parse(JSON.stringify(stripMission(m))), 'stop')) || null });
    if (!snap) return { ok: false, why: `never reached stage ${o.stage}${r1.err ? `: ${r1.err}` : r1.win ? ' (finished first)' : ''}` };
    if (snap.rt !== undefined || snap.stage !== snap.cp || snap.cp > o.stage) return { ok: false, why: `stripMission: stage ${snap.stage} cp ${snap.cp} rt ${snap.rt !== undefined}` };
    const w2 = worldFor(o);
    const info2 = setup(w2, { ...o, revive: snap });
    if (!info2) return { ok: false, why: 'reviveMission refused the save' };
    const m2 = info2.mission;
    if (m2.stage !== snap.cp || !m2.rt || m2.rt.state !== 'pending') return { ok: false, why: `revived at stage ${m2.stage} (${m2.rt && m2.rt.state}), checkpoint ${snap.cp}` };
    const r2 = fly(w2, info2, { ...o, maxT: o.maxT ?? 600 });
    return { ok: r2.win, why: r2.win ? `resumed at stage ${snap.cp}, won in ${r2.t} s` : `resumed at ${snap.cp}, not completed (${r2.err || `t ${r2.t}`})`, r: r2 };
  },

  // 30 7.1 check 5: at stage i, a wipe-out ('wipe') or a failed objective ('fail'): the stage rewinds (to the
  // checkpoint, or the same stage after the 4 s beat), ease rises, the bonus is lost, nothing that lived before is
  // left, and the mission is still completed.
  retry(o) {
    const w = worldFor(o);
    const info = setup(w, o);
    if (!info) return { ok: false, why: 'no offer' };
    const st = MISSIONS[o.tpl].stages[o.stage];
    const mode = o.mode === 'fail' ? failMode(st) : 'wipe';
    if (!mode) return { ok: true, skip: true, why: 'objective cannot fail' };
    const ctx = { phase: 0, at: 0, forceT: 0, ease: 0, fails: 0, bonus: null, ids: null, idsF: null, problems: [] };
    const stop = (why) => { ctx.problems.push(why); ctx.phase = 9; };
    const r = fly(w, info, {
      ...o, maxT: o.maxT ?? 900,
      hook(w2, m) {
        const state = m.rt && m.rt.state;
        if (ctx.phase === 0) {
          if (m.stage !== o.stage || state !== 'active') return null;
          if (!ctx.at) ctx.at = w2.t;
          if (st.obj !== 'deliver' && w2.t - ctx.at < 0.5) return null; // let the stage settle in (a hail hands it in at once)
          if (!ctx.ids) { ctx.ease = m.ease; ctx.fails = m.fails; ctx.bonus = m.bonus; }
          ctx.ids = liveIds(w2, m);
          if (mode === 'wipe') { killShip(w2, w2.player, { why: 'test' }); ctx.phase = 1; } else if (forceFail(w2, m, st, mode, ctx)) { ctx.phase = 1; ctx.forceT = w2.t; } else if (w2.t - ctx.at > 40) stop(`could not force '${mode}'`);
        } else if (ctx.phase === 1 && mode !== 'wipe') {
          if (state === 'failed') { ctx.phase = 2; ctx.idsF = liveIds(w2, m); ctx.failT = w2.t; } else if (m.stage !== o.stage || state === 'done' || w2.t - ctx.forceT > 10) stop(`forced '${mode}' but the stage did not fail (state ${state}, stage ${m.stage})`);
        } else if (ctx.phase === 2) {
          if (state !== 'failed') { ctx.phase = 3; check(w2, m, ctx, o.stage, false); } else if (w2.t - ctx.failT > 10) stop('stuck in failed');
        }
        return null;
      },
      onEvent(w2, m, r2, ev) {
        if (mode === 'wipe' && ctx.phase === 1 && ev.type === 'respawn') { ctx.phase = 3; check(w2, m, ctx, o.stage, true); }
      },
    });
    if (ctx.phase === 0) return { ok: false, why: `never reached stage ${o.stage}${r.err ? `: ${r.err}` : r.win ? ' (finished first)' : ''}`, r };
    if (ctx.phase < 3 && ctx.phase !== 9) ctx.problems.push(mode === 'wipe' ? 'no respawn' : 'never rewound');
    const ok = !ctx.problems.length && r.win;
    return { ok, why: ok ? `${mode}: rewound and won in ${r.t} s` : `${mode}: ${[...ctx.problems, r.win ? null : `not completed (${r.err || `t ${r.t}`})`].filter(Boolean).join('; ')}`, r };
  },

  // 30 7.1 check 7: every stage of a template spawned at level 8 (or its legend variant): finite numbers.
  level8(o) {
    const w = worldFor(o);
    const info = setup(w, { ...o, level: 8, cls: 3 });
    if (!info) return { ok: false, why: 'no offer' };
    const base = JSON.parse(JSON.stringify(stripMission(info.mission)));
    const problems = [];
    let ships = 0;
    for (let i = 0; i < MISSIONS[o.tpl].stages.length; i++) {
      const w2 = worldFor(o);
      let info2 = null, m = null;
      try {
        info2 = setup(w2, { ...o, level: 8, cls: 3, revive: { ...base, stage: i, cp: i } });
        if (!info2) { problems.push(`stage ${i}: revive refused`); continue; }
        m = info2.mission;
        const s = w2.player;
        if (info2.point) { s.x = info2.point.x + 60; s.y = info2.point.y + 60; s.vx = 0; s.vy = 0; }
        for (let k = 0; k < 120; k++) { simStep(w2, null, DT); w2.events.length = 0; w2.dialog = null; }
      } catch (e) { problems.push(`stage ${i}: threw ${String(e.message || e)}`); continue; }
      for (const sh of w2.ships) {
        if (sh.missionId !== m.uid) continue;
        ships++;
        for (const f of ['maxHp', 'dmgMul', 'shCap', 'hp', 'x', 'y', 'armor']) if (!Number.isFinite(sh[f])) problems.push(`stage ${i}: ${sh.type}.${f} = ${sh[f]}`);
        if (sh.level != null && !(sh.level >= 1 && sh.level <= 8)) problems.push(`stage ${i}: ${sh.type} level ${sh.level}`);
      }
    }
    return { ok: problems.length === 0, why: problems.length ? problems.slice(0, 6).join('; ') : `${ships} ships finite`, ships };
  },

  // 30 7.1 check 8: random campaign states, every planet's board against 5.1 to 5.4.
  boards(o) {
    const problems = [];
    let boards = 0;
    for (let k = o.from; k < o.to; k++) {
      const { w, desc } = randomCampaign(k);
      for (const pl of w.planets) {
        w.c.offers = {};
        let board;
        try { board = offersFor(w, pl) || []; } catch (e) { problems.push(`${desc} @${pl.id}: threw ${e.message}`); continue; }
        boards++;
        for (const p of boardProblems(w, pl, board)) problems.push(`${desc} @${pl.id}: ${p}`);
      }
    }
    return { ok: problems.length === 0, why: problems.length ? `${problems.length} problems; ${problems.slice(0, 4).join(' || ')}` : `${boards} boards`, boards, problems: problems.length };
  },

  // 30 7.1 check 9, second half: a 0.3 s fire press during a stealth stage, fed through crewControls with the
  // safety on (70 1.4), makes no shot and no noise.
  async quietPress(o) {
    let input;
    try { input = await import('../src/input.js'); } catch (e) { return { ok: false, why: `src/input.js: ${e.message}` }; }
    const { crewControls, Device } = input;
    if (typeof crewControls !== 'function' || typeof Device !== 'function') return { ok: false, why: 'crewControls or Device missing from src/input.js' };
    const pad = new Device('pad0', 'pad', 'Test pad');
    const players = [{ device: pad, roles: ['weapons'] }];
    const NODIR = { up: false, down: false, left: false, right: false };
    const ctx = { n: -1, shots: 0, loud0: null, fired: 0, safety: null };
    const r = runTemplate({
      ...o,
      hook(w, m, r2, ctl) {
        if (!ctl) return null;
        const hint = missionHint(w), s = w.player;
        if (ctx.n < 0) {
          if (!(hint && hint.noise && hint.holdFire && m.rt.state === 'active' && s.power.guns + s.power.engines <= MT.quietNoise)) return null;
          ctx.n = 0; ctx.loud0 = s.lastLoudT; ctx.safety = !!hint.holdFire;
        }
        if (ctx.n < 18) {
          pad.rt = 1;
          pad._commit({ rt: true }, NODIR, DT);
          const out = crewControls(players, () => null, !!hint.holdFire);
          if (out.c.weapons.fire) ctx.fired++;
          ctl.weapons.fire = out.c.weapons.fire;
          ctl.weapons.heavy = out.c.weapons.heavy;
          ctx.n++;
          return null;
        }
        return 'stop';
      },
      onEvent(w, m, r2, ev) { if (ctx.n >= 0 && ctx.n <= 18 && ev.type === 'shot' && ev.player) ctx.shots++; },
    });
    if (ctx.n < 18) return { ok: false, why: `never sneaking quietly (${r.err || `t ${r.t}`})` };
    return { ok: ctx.fired === 0 && ctx.shots === 0, why: `fire reached the sim ${ctx.fired}×, ${ctx.shots} shots, safety ${ctx.safety}` };
  },
};

// The checks after a rewind: same stage (objective failure) or the checkpoint (wipe-out), pending or re-armed,
// one more notch of ease, one more fail, the bonus lost, and nothing left that lived before.
function check(w, m, ctx, stage, wipe) {
  const want = wipe ? m.cp : stage;
  if (m.stage !== want) ctx.problems.push(`stage ${m.stage}, want ${want}`);
  if (m.ease !== Math.min(3, ctx.ease + 1) && !(ctx.ease >= 3 && m.ease === ctx.ease)) ctx.problems.push(`ease ${ctx.ease} -> ${m.ease}`);
  if (m.fails !== ctx.fails + 1) ctx.problems.push(`fails ${ctx.fails} -> ${m.fails}`);
  if (ctx.bonus === 'open' && m.bonus === 'open') ctx.problems.push('bonus still open');
  const left = leftovers(w, wipe ? ctx.ids : ctx.idsF || ctx.ids);
  if (left.length) ctx.problems.push(`left behind: ${left.slice(0, 4).join(', ')}`);
}

// ---------------------------------------------------------------- random campaign states and the board rules

function randomCampaign(k) {
  const rng = makeRng(9000 + k * 7919);
  const w = newWorld(500 + k);
  const origin = rng() < 0.5 ? 'adventurers' : 'pirates';
  const c = newCampaign(origin);
  c.encT = 1e9;
  startCampaign(w, c);
  const rank = 1 + Math.floor(rng() * 8);
  for (const f of FACTION_IDS) setRep(w, f, Math.round(-45 + rng() * 105), 'test', true);
  const pledged = rng() < 0.55, won = pledged && rng() < 0.35;
  if (pledged) {
    const f = FACTION_IDS[Math.floor(rng() * 4)];
    pledge(w, f, planetById(w, FACTIONS[f].planets[0]));
    c.story.chapter = won ? 3 : Math.floor(rng() * 3);
    c.story.sideSince = Math.floor(rng() * 3);
    if (won) c.won = f;
  }
  // the hull class: class 1 to level 5, class 2 or 3 above (class 3 only when pledged)
  const cls = rank <= 5 ? (rng() < 0.75 ? 1 : 2) : pledged && rng() < 0.5 ? 3 : 2;
  const pool = Object.values(HULLS).filter((h) => h.cls === cls && (cls < 3 || h.faction === c.ally));
  const h = pool.length ? pool[Math.floor(rng() * pool.length)] : HULLS.tricannon;
  c.hull = h.id; c.ships = { [h.id]: { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: h.price } };
  c.rank = rank;
  // a rank is earned one mission at a time (and a v1 migration keeps rank <= missions + 1), so done >= rank - 1
  c.missionsDone = rank === 1 && !pledged && rng() < 0.4 ? 0 : Math.max(rank - 1, pledged ? 4 : 1) + Math.floor(rng() * 10);
  c.missionBag = { mlog: [], mdone: {} };
  for (let i = 0; i < 4; i++) if (rng() < 0.6) c.missionBag.mlog.push(ALL[Math.floor(rng() * ALL.length)].id);
  for (const T of NONSTORY) if (rng() < 0.3) c.missionBag.mdone[T.id] = 1;
  const desc = `state ${k} (${origin}, L${missionLevel(c)}, cls ${cls}${c.ally ? `, ally ${c.ally} ch${c.story.chapter}` : ''}${c.won ? ' WON' : ''}, done ${c.missionsDone})`;
  return { w, desc };
}

const TIER_IX = { HOSTILE: 0, WARY: 1, NEUTRAL: 2, FRIENDLY: 3, ALLIED: 4 };
const keyword = (T) => T.target;

function boardProblems(w, pl, board) {
  const c = w.c, out = [];
  const tier = tierOf(c, pl.faction), L = missionLevel(c);
  const story = board.filter((o) => o.story && !o.legend);
  const legend = board.filter((o) => o.legend);
  const regular = board.filter((o) => !o.story && !o.legend && !o.locked);
  if (tier === 'HOSTILE') { if (board.length) out.push(`HOSTILE but ${board.length} entries`); return out; }
  if (!board.length) out.push(`${tier}: empty board`);
  if (board.length > 4) out.push(`${board.length} entries`);
  for (const o of board) {
    if (o.locked) continue;
    if (!MISSIONS[o.tpl]) { out.push(`unknown template ${o.tpl}`); continue; }
    if (c.ally && o.target === c.ally) out.push(`${o.tpl} targets the ally`);
    if (!o.legend && !o.story && !(o.level >= 1 && o.level <= 8)) out.push(`${o.tpl} level ${o.level}`);
  }
  const ids = board.filter((o) => !o.locked).map((o) => o.tpl);
  if (new Set(ids).size !== ids.length) out.push(`duplicate template: ${ids.join(',')}`);
  // two offers with one main primitive only when the slot's own pool had nothing else (30 5.2 relaxes the main
  // clause first, inside the slot's pool, so a thin faction pool may repeat a main): two common offers repeating a
  // main while another eligible common template with a new main was free is a fault
  const mains = regular.map((o) => o.main || (MISSIONS[o.tpl] && MISSIONS[o.tpl].main));
  const commonMains = regular.filter((o) => o.pool === 'common').map((o) => o.main || MISSIONS[o.tpl].main);
  if (new Set(commonMains).size !== commonMains.length) {
    const mlog = (c.missionBag && c.missionBag.mlog) || [];
    const enemyPl = c.ally && !c.won && c.story.enemy === pl.faction;
    const alt = NONSTORY.find((T) => T.pool === 'common' && (T.weight ?? 2) > 0 && !ids.includes(T.id) && !mlog.includes(T.id) && !mains.includes(T.main) &&
      T.lv[0] <= L && L <= T.lv[1] && TIER_IX[tier] >= TIER_IX[T.minTier || 'WARY'] && (!T.givers || [].concat(T.givers === 'war' ? WAR_FACTIONS : T.givers).includes(pl.faction)) &&
      (!enemyPl || T.target === 'pirates') && T.target !== c.ally);
    if (alt) out.push(`duplicate main ${mains.join(',')} although ${alt.id} (${alt.main}) was free`);
  }
  // slot 1 (30 5.3): the signature only while it is eligible as it stands, so one in the log never comes back
  // (only the ally's flavour slot may relax the log for it)
  const mlog0 = (c.missionBag && c.missionBag.mlog) || [];
  if (pl.faction !== c.ally) for (const o of regular) if (o.pool === 'planet' && mlog0.includes(o.tpl)) out.push(`${o.tpl} re-offered from the log`);
  const heat = (n) => regular.filter((o) => o.heat === n).length;
  if (heat(3) > 1) out.push(`${heat(3)} heat-3 offers`);
  if (regular.length > 1 && L <= 2 && heat(1) < 1) out.push(`L${L} with no heat-1 offer`);
  if (regular.length > 1 && L >= 3 && heat(2) + heat(3) < 1) out.push(`L${L} with no heat-2+ offer`);
  if (L >= 5 && heat(1) > 1) out.push(`L${L} with ${heat(1)} heat-1 offers`);
  if (c.missionsDone === 0 && !c.won) {
    if (!ids.includes('c_delivery')) out.push('first board without c_delivery');
    if (heat(3)) out.push('first board with a heat-3 offer');
  }
  // legend offers exactly when the war is won
  if (c.won && legend.length !== 1) out.push(`won, ${legend.length} legend offers`);
  if (!c.won && legend.length) out.push('legend offer before the war is won');
  for (const o of legend) if (o.level !== 8) out.push(`legend ${o.tpl} level ${o.level}`);
  // the story line only at the ally's planets while the story is open
  const open = c.ally && pl.faction === c.ally && storyOpen(c);
  if (story.length > 1) out.push(`${story.length} story rows`);
  if (story.length && !open) out.push('story row where none belongs');
  if (open && !story.length) out.push('no story row at the ally');
  // WARY: two common offers; the story enemy's planets: two odd jobs aimed at the pirates
  if (tier === 'WARY' && regular.length > 2) out.push(`WARY with ${regular.length} offers`);
  if (tier === 'WARY') for (const o of regular) if (o.pool !== 'common') out.push(`WARY offers ${o.tpl} (${o.pool})`);
  const enemyPlanet = c.ally && !c.won && c.story.enemy === pl.faction;
  if (enemyPlanet) {
    if (regular.length > 2) out.push(`story enemy's planet with ${regular.length} offers`);
    for (const o of regular) if (keyword(MISSIONS[o.tpl]) !== 'pirates') out.push(`story enemy's planet offers ${o.tpl}`);
  }
  for (const o of regular) {
    const T = MISSIONS[o.tpl];
    if (T && TIER_IX[tier] < TIER_IX[T.minTier || 'WARY']) out.push(`${o.tpl} needs ${T.minTier}, tier ${tier}`);
    if (T && T.lv && (L < T.lv[0] || L > T.lv[1])) out.push(`${o.tpl} outside its levels at L${L}`);
  }
  return out;
}

// ---------------------------------------------------------------- static checks on MISSIONS (check 6)

const PRIMS = ['goto', 'destroy', 'scan', 'escort', 'defend', 'collect', 'deliver', 'disable', 'evade', 'stealth', 'survive'];
const VERB_TOKENS = ['hail', 'thrust', 'brake', 'maneuver', 'warp', 'fire', 'heavy', 'sub', 'power', 'repair', 'focusFore', 'focusAft', 'gadget', 'cell', 'crew'];
const longest = (list) => list.reduce((a, b) => (String(b).length > String(a).length ? String(b) : a), '');
function captainShort(name) {
  let s = name.split(' the ')[0];
  const words = s.split(' ');
  if (words.length > 1) s = words.slice(1).join(' ');
  return s.replace(/^von /, '');
}
function tokenTable() {
  const names = Object.values(NPC_NAMES).flat();
  const picks = [];
  for (const T of ALL) for (const v of Object.values(T.vars || {})) if (v && Array.isArray(v.pick)) picks.push(...v.pick);
  const planetNames = PLANETS.map((p) => p.name), shorts = FACTION_IDS.map((f) => FACTIONS[f].short);
  return {
    hello: longest(Object.values(HELLO)), giver: longest(shorts), F: longest(shorts), E: longest(shorts),
    planet: longest(planetNames), tp: longest(planetNames), dest: longest(planetNames), Es: longest(planetNames),
    cargo: longest(CARGO), callsign: longest(picks.length ? picks : ['Callsign']), captain: longest(names),
    captainShort: longest(names.map(captainShort)), gold: '9999', par: '999',
    ward: longest([...names, ...picks, 'Owl Lighthouse', 'Big Brain']), PART: 'REACTOR', SYS: 'SHIELDS', min: '4', STATION: 'MAIN GUN',
    ...Object.fromEntries(VERB_TOKENS.map((v) => [v, '[LB]'])),
  };
}
const fillLongest = (s, tok) => s.replace(/\{([A-Za-z]\w*)\}/g, (m, k) => (k in tok ? tok[k] : m));

// Every string of a template with its limit: [where, text, limit].
function stringsOf(T) {
  const out = [];
  const story = !!T.story;
  out.push(['title', T.title, story ? 34 : 26], ['brief', T.brief, 320]);
  if (T.war && T.war.title) out.push(['war title', T.war.title, story ? 34 : 26]);
  if (T.war && T.war.brief) out.push(['war brief', T.war.brief, 320]);
  if (T.bonus && T.bonus.text) out.push(['bonus', T.bonus.text, 40]);
  const sayLines = (at, say, planetDone) => {
    for (const [beat, v] of Object.entries(say || {})) {
      for (const line of [].concat(v)) {
        if (!line) continue;
        const text = typeof line === 'string' ? line : line.text, role = typeof line === 'string' ? 'all' : line.role || 'all';
        out.push([`${at} say.${beat}`, typeof text === 'string' ? text : String(text), beat === 'done' && planetDone ? 200 : role === 'all' ? 120 : 64]);
      }
    }
  };
  T.stages.forEach((st, i) => {
    const at = `stage ${i} ${st.id}`;
    if (st.hud) out.push([`${at} hud`, st.hud, 40]);
    for (const [role, txt] of Object.entries(st.advice || {})) out.push([`${at} advice.${role}`, txt, 30]);
    if (st.p && st.p.label) out.push([`${at} label`, st.p.label, 10]);
    for (const cp of st.comps || []) {
      if (cp.label) out.push([`${at} ${cp.type} label`, cp.label, 18]);
      if (cp.downLabel) out.push([`${at} ${cp.type} downLabel`, cp.downLabel, 18]);
      if (cp.then && cp.then.label) out.push([`${at} ${cp.type} then label`, cp.then.label, 18]);
    }
    const planetDone = st.obj === 'deliver' && (!st.p || (st.p.how || 'hail') === 'hail');
    sayLines(at, st.say, planetDone);
    if (T.war && T.war.say && T.war.say[st.id]) sayLines(`${at} war`, T.war.say[st.id], planetDone);
  });
  return out;
}

// Tags a spawn spec list creates (generators of an outpost are tagged gen).
function specTags(specs) {
  const tags = new Set();
  for (const sp of specs || []) {
    for (const t of [].concat(sp.tag || [])) tags.add(t);
    if (sp.struct === 'outpost' && (sp.gens > 0 || sp.garrison === 'default')) tags.add('gen');
    if (sp.struct) tags.add(sp.struct);
  }
  return tags;
}
// The tag a stage's primitive is about (30 1.5), or null.
function primTag(st) {
  const p = st.p || {};
  if (DEF_TAG[st.obj]) return p.tag || DEF_TAG[st.obj];
  if (st.obj === 'scan' && p.tag) return p.tag;
  if (st.obj === 'stealth' || st.obj === 'scan') for (const ref of [p.to, p.at, st.at]) if (typeof ref === 'string' && ref[0] === '@') return ref.slice(1);
  return null;
}
const canFail = (st) => !!failMode(st) || (st.obj === 'collect' && (st.comps || []).some((cp) => cp.type === 'thieves')) ||
  (st.obj === 'disable' && st.p && st.p.onKill === 'fail' && (st.spawn || []).some((sp) => sp.floor === 0));

function staticChecks() {
  const problems = [];
  const tok = tokenTable();
  const allowed = new Set(Object.keys(tok));
  const uses = Object.fromEntries(PRIMS.map((p) => [p, new Set()]));
  for (const T of ALL) {
    if (!T.stages || !T.stages.length) { problems.push(`${T.id}: no stages`); continue; }
    T.stages.forEach((st, i) => {
      if (!PRIMS.includes(st.obj)) problems.push(`${T.id} stage ${i}: unknown primitive ${st.obj}`);
      else uses[st.obj].add(T.id);
      // respawn: carried, can start cold, and about a tag its own spawn does not make
      const tag = primTag(st);
      if (i > 0 && st.carry && tag && (st.checkpoint || canFail(st)) && !specTags(st.spawn).has(tag)) {
        if (!st.respawn || !st.respawn.length) problems.push(`${T.id} stage ${i} ${st.id}: needs a respawn list for '${tag}'`);
        else if (!specTags(st.respawn).has(tag)) problems.push(`${T.id} stage ${i} ${st.id}: respawn does not bring back '${tag}'`);
      }
    });
    for (const [where, text, limit] of stringsOf(T)) {
      if (typeof text !== 'string' || !text) { problems.push(`${T.id} ${where}: missing text`); continue; }
      for (const m of text.matchAll(/\{([^}]*)\}/g)) if (!allowed.has(m[1])) problems.push(`${T.id} ${where}: unknown token {${m[1]}}`);
      const filled = fillLongest(text, tok);
      if (filled.length > limit) problems.push(`${T.id} ${where}: ${filled.length} > ${limit} "${filled.slice(0, 60)}…"`);
    }
  }
  for (const [k, txt] of Object.entries(FAIL_LINES)) if (fillLongest(txt, tok).length > 120) problems.push(`FAIL_LINES.${k} over 120`);
  for (const txt of EASE_LINES) if (fillLongest(txt, tok).length > 120) problems.push('an EASE_LINES line over 120');
  for (const [k, v] of Object.entries(OBJ_TIPS)) if (fillLongest(v.text, tok).length > (v.role === 'all' ? 120 : 64)) problems.push(`OBJ_TIPS.${k} over its limit`);
  for (const p of PRIMS) if (uses[p].size < 2) problems.push(`primitive ${p} used by ${uses[p].size} template(s)`);
  if (NONSTORY.length !== 23) problems.push(`${NONSTORY.length} non-story templates (want 23)`);
  if (STORY.length !== 12) problems.push(`${STORY.length} story chapters (want 12)`);
  for (const f of FACTION_IDS) for (const n of [1, 2, 3]) if (!STORY.some((T) => T.faction === f && T.story === n)) problems.push(`no ${f} chapter ${n}`);
  return problems;
}

// ---------------------------------------------------------------- the worker pool

async function runPool(tasks, onDone) {
  const n = Math.max(1, Math.min(tasks.length, (availableParallelism ? availableParallelism() : 4) - 1, 8));
  const results = new Array(tasks.length);
  if (n <= 1 || process.env.MISSIONS_SERIAL) {
    for (let i = 0; i < tasks.length; i++) { results[i] = await runTask(tasks[i]); onDone && onDone(i, results[i]); }
    return results;
  }
  let next = 0;
  await Promise.all(Array.from({ length: n }, () => new Promise((resolve) => {
    const wk = new Worker(new URL(import.meta.url), { workerData: { worker: true } });
    let cur = -1;
    const feed = () => {
      if (next >= tasks.length) { wk.terminate(); resolve(); return; }
      cur = next++;
      wk.postMessage(tasks[cur]);
    };
    wk.on('message', (res) => { results[cur] = res; onDone && onDone(cur, res); feed(); });
    // a crashed worker fails its task and stops its lane; the other lanes take the rest of the queue
    wk.on('error', (e) => { results[cur] = { ok: false, why: `worker crashed: ${e.message}` }; onDone && onDone(cur, results[cur]); resolve(); });
    feed();
  })));
  return results;
}

async function runTask(t) {
  try { return await TASKS[t.task](t.args); } catch (e) { return { ok: false, why: `threw: ${String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ')}` }; }
}

if (!isMainThread && workerData && workerData.worker) {
  parentPort.on('message', async (t) => parentPort.postMessage(await runTask(t)));
}

// ---------------------------------------------------------------- the behaviours on their own (pinned hints)

// Check 0: each mission behaviour of 30 §6 in a staged scene with a hand-made hint, so a regression shows up as
// "the bot cannot hold station" rather than as a template that stopped completing.
function sceneHint(over) {
  return {
    title: 'scene', stage: 1, stages: 1, state: 'active', verb: 'GO', text: '', bonus: null, count: null, timer: null, prog: 0,
    point: { x: 0, y: 0 }, radius: 250, hold: false, speedMax: null, hail: null, warpTo: null, noWarp: null,
    targets: [], objN: 0, marks: [], spare: [], look: [], part: null, holdFire: false, protect: [], avoid: [],
    power: [['engines', 3], ['shields', 2]], focus: null, noise: null, susp: 0, advice: { helm: '', weapons: '', eng: '' }, markers: [], shine: [],
    ...over,
  };
}
let sceneFp = false;
function sceneWorld(seed, level = 1, kit = 'men') {
  const w = worldFor({ seed, fp: sceneFp });
  const c = newCampaign('adventurers');
  startCampaign(w, c);
  c.encT = 1e9;
  for (const f of FACTION_IDS) setRep(w, f, Math.max(c.rep[f], REP.neutral), 'scene', true);
  return w;
}
function sceneRun(w, bot, secs, each) {
  for (let i = 0, n = Math.round(secs / DT); i < n; i++) {
    if (each && each(i * DT) === true) return i * DT;
    simStep(w, botControls(w, bot, DT), DT);
    w.events.length = 0; w.dialog = null;
    if (!w.player.alive) return -1;
  }
  return null;
}
const SCENES = {
  // hold: a scan ring 1600 from the sun, 9.8 u/s² of pull, with the strong arc on the sun
  hold() {
    const w = sceneWorld(3), s = w.player, bot = makeBot('ok', 1);
    bot.hint = sceneHint({ verb: 'SCAN', hold: true, radius: 231, point: { x: 1600, y: 0 }, power: [['radar', 3], ['shields', 2], ['engines', 1]], focus: 'sun' });
    s.x = 3500; s.y = 300; s.vx = 0; s.vy = 0;
    let n = 0, inside = 0;
    sceneRun(w, bot, 45, (t) => { if (t > 15) { n++; if (Math.hypot(s.x - 1600, s.y) < 330) inside++; } });
    const focusOk = s.focus === (Math.abs(Math.atan2(Math.sin(Math.atan2(-s.y, -s.x) - s.a), Math.cos(Math.atan2(-s.y, -s.x) - s.a))) <= Math.PI / 2 ? 'fore' : 'aft');
    return { ok: inside / n > 0.97 && focusOk && bot.mb.beh === 'hold', why: `inside the 330 ring ${Math.round((100 * inside) / n)}% of 30 s, focus ${s.focus}` };
  },
  // sweep: four gates in orbit around a planet, at altitudes 350 and 800
  sweep() {
    const w = sceneWorld(3), s = w.player, bot = makeBot('ok', 1);
    const pl = planetById(w, w.c.lastPlanet);
    const gp = (k) => ({ x: pl.x + Math.cos(1 + (k * Math.PI) / 2) * (pl.radius + (k % 2 ? 800 : 350)), y: pl.y + Math.sin(1 + (k * Math.PI) / 2) * (pl.radius + (k % 2 ? 800 : 350)) });
    const h = sceneHint({ verb: 'GO', radius: 170 });
    bot.hint = h;
    let k = 0;
    const t = sceneRun(w, bot, 90, () => {
      if (k >= 4) return true;
      const p = gp(k);
      h.point.x = p.x; h.point.y = p.y; h.markers.length = 0;
      for (let j = 0; j < 4; j++) { const q = gp(j); h.markers.push({ kind: 'gate', x: q.x, y: q.y, r: 170, n: j + 1, state: j < k ? 'done' : j === k ? 'next' : 'todo' }); }
      if (Math.hypot(s.x - p.x, s.y - p.y) < 170) k++;
      return false;
    });
    return { ok: k === 4 && t !== null && t > 0 && t < 40, why: `${k} of 4 gates in ${t === null ? '>90' : t.toFixed(1)} s` };
  },
  // flee: three hunters on our tail; full thrust for the exit, ENGINES 4, focus AFT
  flee() {
    const w = sceneWorld(5), s = w.player, bot = makeBot('ok', 1);
    s.x = 9000; s.y = 9000; s.vx = 0; s.vy = 0;
    for (let i = 0; i < 3; i++) spawnHunter(w, 9000 - 600 + i * 100, 9000 - 400, s);
    bot.hint = sceneHint({ verb: 'EVADE', point: { x: 11600, y: 10000 }, radius: 400, power: [['engines', 4], ['shields', 2]], focus: 'aft' });
    const t = sceneRun(w, bot, 40, () => Math.hypot(s.x - 11600, s.y - 10000) < 400);
    return { ok: t !== null && t > 0 && s.power.engines === 4 && s.focus === 'aft', why: `reached in ${t} s, engines ${s.power.engines}, focus ${s.focus}` };
  },
  // quiet + mark: three sensor rings across the path; noise 2 or less, never inside a ring, a guard locked
  quiet() {
    const w = sceneWorld(5), s = w.player, bot = makeBot('ok', 1);
    s.x = 9000; s.y = 9000; s.vx = 0; s.vy = 0;
    const guard = spawnHunter(w, 9800, 9500, null);
    guard.team = 'N'; guard.ai = null;
    const rings = [{ x: 9800, y: 9000, r: 600 }, { x: 10400, y: 9300, r: 650 }, { x: 10400, y: 8650, r: 650 }];
    const h = sceneHint({ verb: 'SNEAK', point: { x: 11200, y: 9000 }, radius: 200, power: [['radar', 3], ['shields', 2], ['engines', 1], ['guns', 0]], noise: { now: 0, max: 2 }, holdFire: true, look: [guard.id] });
    bot.hint = h;
    w.lookable = [guard.id];
    let inRing = 0, loud = 0, locked = false;
    const t = sceneRun(w, bot, 90, (tt) => {
      const noise = s.power.guns + s.power.engines;
      h.noise.now = noise; h.avoid.length = 0;
      if (tt > 1.5 && noise > 2) loud++;
      for (const q of rings) { const r = noise <= 2 ? q.r * 0.35 : q.r; h.avoid.push({ x: q.x, y: q.y, r, kind: 'sensor' }); if (Math.hypot(s.x - q.x, s.y - q.y) < r) inRing++; }
      if (w.lock === guard) locked = true;
      return Math.hypot(s.x - 11200, s.y - 9000) < 200;
    });
    return { ok: t !== null && t > 0 && inRing === 0 && loud === 0 && locked, why: `reached in ${t} s, ${inRing} ticks in a ring, ${loud} loud ticks, guard locked ${locked}` };
  },
};
const spawnHunter = (w, x, y, prey) => spawnShip(w, 'scout', 'pirates', prey ? 'E' : 'N', x, y, 3, prey ? { mode: 'hunt', home: prey, hunter: true } : { mode: 'park' });

// ---------------------------------------------------------------- tiers

const fmt = (r) => r ? `win ${r.win} tries ${r.tries} t ${r.t}s active ${r.time}s hull ${(r.minHp ?? 0).toFixed(2)} bonus ${r.bonus} parts ${r.partPresses}${r.err ? ` ERR ${r.err}` : ''}` : 'no result';

function tierTasks(full) {
  const list = []; // { name, task, args, pass(res) }
  const run = (name, args, pass) => list.push({ name, task: 'run', args, pass });
  // 1. every non-story template at its lowest level, ok, first try (full: also the highest level, and kid)
  for (const T of NONSTORY) {
    const base = { tpl: T.id, level: lowest(T), kit: kitOf(T), seed: seedOf(T.id), skill: 'ok' };
    run(`1 ${T.id} L${base.level} ${base.kit} ok first try`, base, (r) => r.win && r.firstTry);
    if (full) {
      run(`1 ${T.id} L${highest(T)} ok first try`, { ...base, level: highest(T), seed: seedOf(T.id, 1) }, (r) => r.win && r.firstTry);
      run(`1 ${T.id} L${base.level} kid within two retries`, { ...base, skill: 'kid', maxT: 1200 }, (r) => r.win && r.tries <= 3);
    }
    // 2. stock class 1 hull, no tech, within three tries
    run(`2 ${T.id} L${base.level} stock hull`, { ...base, stock: true, seed: seedOf(T.id, 2), maxT: 1200 }, (r) => r.win && r.tries <= 3);
  }
  // 3. story chapters 1 and 2 with the class 1 reference loadout, first try; finales within three tries
  for (const T of STORY) {
    const base = { tpl: T.id, kit: T.faction, seed: seedOf(T.id), skill: 'ok', cls: 1 };
    if (!isFinale(T)) run(`3 ${T.id} class 1 first try`, base, (r) => r.win && r.firstTry);
    for (const cls of full && isFinale(T) ? [1, 2, 3] : isFinale(T) ? [1] : []) {
      run(`3 ${T.id} finale class ${cls} within three tries`, { ...base, cls, seed: seedOf(T.id, cls), maxT: 1500 }, (r) => r.win && r.tries <= 3);
    }
    if (full && !isFinale(T)) run(`3 ${T.id} L8 class 3 first try`, { ...base, level: 8, cls: 3, seed: seedOf(T.id, 5) }, (r) => r.win && r.firstTry);
  }
  // 4. determinism
  for (const id of ['c_convoy', 'men_quiet']) {
    const T = MISSIONS[id];
    if (!T) continue;
    const args = { tpl: id, level: lowest(T), kit: kitOf(T), seed: 4242, skill: 'ok' };
    list.push({ name: `4 ${id} determinism A`, task: 'run', args, pass: () => true, group: `det:${id}` });
    list.push({ name: `4 ${id} determinism B`, task: 'run', args, pass: () => true, group: `det:${id}` });
  }
  // 5. save/load and retry at every stage
  const deep = full ? NONSTORY.concat(STORY) : ['c_distress', 'men_inspect', 'men_quiet', 'scal_beltrun'].map((id) => MISSIONS[id]).filter(Boolean);
  for (const T of deep) {
    // a finale's save and retry paths are flown in the flagship (check 3 is where class 1 meets the boss)
    const base = { tpl: T.id, level: lowest(T), kit: T.story ? T.faction : kitOf(T), seed: seedOf(T.id, 7), skill: 'ok', cls: isFinale(T) ? 3 : 1 };
    T.stages.forEach((st, i) => {
      list.push({ name: `5 ${T.id} stage ${i} ${st.id} save/load`, task: 'saveload', args: { ...base, stage: i, maxT: isFinale(T) ? 1500 : 900 }, pass: (r) => r.ok });
      list.push({ name: `5 ${T.id} stage ${i} ${st.id} wipe-out`, task: 'retry', args: { ...base, stage: i, mode: 'wipe', maxT: isFinale(T) ? 1500 : 900 }, pass: (r) => r.ok });
      if (failMode(st)) list.push({ name: `5 ${T.id} stage ${i} ${st.id} fails`, task: 'retry', args: { ...base, stage: i, mode: 'fail', maxT: isFinale(T) ? 1500 : 900 }, pass: (r) => r.ok });
    });
  }
  // 7. level 8 is finite (every template; the legend variant of every non-story template)
  for (const T of ALL) {
    if (!T.story && (T.lv ? T.lv[1] : 8) >= 8) list.push({ name: `7 ${T.id} level 8 finite`, task: 'level8', args: { tpl: T.id, kit: T.story ? T.faction : kitOf(T), seed: seedOf(T.id, 8) }, pass: (r) => r.ok });
    if (T.story) list.push({ name: `7 ${T.id} level 8 finite`, task: 'level8', args: { tpl: T.id, kit: T.faction, seed: seedOf(T.id, 8) }, pass: (r) => r.ok });
    if (!T.story) list.push({ name: `7 ${T.id} legend finite`, task: 'level8', args: { tpl: T.id, kit: kitOf(T), seed: seedOf(T.id, 9), legend: true }, pass: (r) => r.ok });
  }
  // 8. 500 boards, in chunks
  for (let k = 0; k < 500; k += 50) list.push({ name: `8 boards ${k}-${k + 49}`, task: 'boards', args: { from: k, to: k + 50 }, pass: (r) => r.ok });
  // 9. the trigger safety during a stealth stage
  if (MISSIONS.men_quiet) list.push({ name: '9 a 0.3 s fire press while sneaking makes no shot and no noise', task: 'quietPress', args: { tpl: 'men_quiet', level: lowest(MISSIONS.men_quiet), kit: 'men', seed: 77 }, pass: (r) => r.ok });
  // full: the forced alarm and the popped hauler
  if (full) {
    for (const id of ['men_quiet', 'pir_smuggle', 'plush_surprise']) if (MISSIONS[id]) list.push({ name: `full ${id} alarm forced at once`, task: 'run', args: { tpl: id, level: lowest(MISSIONS[id]), kit: kitOf(MISSIONS[id]), seed: seedOf(id, 11), forceAlarm: true }, pass: (r) => r.win && r.alarmForced });
    if (MISSIONS.pir_heist) list.push({ name: 'full pir_heist hauler popped', task: 'run', args: { tpl: 'pir_heist', level: lowest(MISSIONS.pir_heist), kit: 'pirates', seed: 31, popHauler: true }, pass: (r) => r.win && r.popped });
  }
  return list;
}

// The forced-alarm and popped-hauler runs are plain runs with a hook, chosen by flag so they cross the pool.
const runPlain = TASKS.run;
TASKS.run = function run(o) {
  if (!o.forceAlarm && !o.popHauler) return runPlain(o);
  let forced = false, popped = false;
  const r = runPlain({
    ...o,
    hook(w, m) {
      if (o.forceAlarm && !forced && m.rt && m.rt.state === 'active' && m.rt.stealth && m.rt.stealth.sentryIds && m.rt.stealth.sentryIds.length) { raiseAlarm(w, m); forced = true; }
      if (o.popHauler && !popped && m.stage === 0 && m.rt && m.rt.state === 'active' && w.t > 5) {
        for (const s of tagged(w, m, 'mark')) { s.floor = 0; killShip(w, s, { why: 'test', srcTeam: 'P', fromPlayer: true }); popped = true; }
      }
      return null;
    },
  });
  return { ...r, alarmForced: forced, popped };
};

async function runTier(full, fp) {
  const t0 = Date.now();
  let passed = 0, failed = 0;
  const report = (ok, line) => { if (ok) passed++; else failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
  // 0. the behaviours in staged scenes (no worker needed)
  sceneFp = !!fp;
  for (const [name, fn] of Object.entries(SCENES)) {
    let r;
    try { r = fn(); } catch (e) { r = { ok: false, why: `threw ${String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ')}` }; }
    report(r.ok, `0 bot behaviour '${name}': ${r.why}`);
  }
  // 6. static checks (no worker needed)
  const sp = staticChecks();
  report(!sp.length, `6 static checks on MISSIONS (${ALL.length} templates)${sp.length ? `\n      ${sp.slice(0, 30).join('\n      ')}${sp.length > 30 ? `\n      … ${sp.length - 30} more` : ''}` : ''}`);
  let tasks = tierTasks(full);
  if (fp) { // the boards and the static checks know nothing of the view
    tasks = tasks.filter((t) => t.task !== 'boards');
    for (const t of tasks) t.args.fp = true;
  }
  const det = {};
  const disablers = new Set(ALL.filter((T) => T.stages.some((st) => st.obj === 'disable')).map((T) => T.id));
  const presses = [];
  // results are printed in task order as soon as every earlier task is in (the pool finishes them in any order)
  const results = new Array(tasks.length);
  let shown = 0;
  const show = (i) => {
    const t = tasks[i], r = results[i];
    if (t.group) { (det[t.group] = det[t.group] || []).push(r); return; }
    if (r && r.skip) { console.log(`skip ${t.name}: ${r.why}`); return; }
    const ok = !!r && !!t.pass(r);
    report(ok, `${t.name}: ${t.task === 'run' ? fmt(r) : r ? r.why : 'no result'}`);
    if (t.task === 'run' && r && disablers.has(r.tpl) && r.win) presses.push(r);
  };
  await runPool(tasks.map((t) => ({ task: t.task, args: t.args })), (i, r) => {
    results[i] = r;
    while (shown < tasks.length && results[shown] !== undefined) show(shown++);
  });
  while (shown < tasks.length) show(shown++);
  for (const [g, rs] of Object.entries(det)) {
    const [a, b] = rs;
    const same = a && b && a.win === b.win && a.time === b.time && a.t === b.t && a.fails === b.fails && a.minHp === b.minHp;
    report(!!same && !a.err, `4 ${g.slice(4)} deterministic: ${fmt(a)} / ${b ? `t ${b.t}s active ${b.time}s` : '-'}`);
  }
  // 9. the helping hand: every mission with a disable stage needs fewer than 10 target-part presses
  const many = presses.filter((r) => r.partPresses >= 10);
  report(presses.length > 0 && !many.length, `9 target-part presses under 10 in ${presses.length} disable runs${many.length ? `: ${many.map((r) => `${r.tpl} ${r.partPresses}`).join(', ')}` : ` (max ${Math.max(0, ...presses.map((r) => r.partPresses))})`}`);
  console.log(`\nmissions ${full ? '--full' : '--quick'}${fp ? ' --fp' : ''}: ${passed} passed, ${failed} failed (${Math.round((Date.now() - t0) / 1000)} s)`);
  if (failed) process.exitCode = 1;
}

// ---------------------------------------------------------------- the balance sweep (30 7.2, D42)

// D42's targets (12 seeds), the measured sweep being the authority. Regular missions use the kid bot as the family
// proxy: its first-try rate inside the band, done by the third try 95%+, and the ok bot's first try 90%+; ok's lowest
// hull and the active time are reported, not banded. Finales, in every hull class: ok first try 55-75% at a lowest
// hull of 0.20-0.45, kid first try under 55% and by the third try 70%+ (v1's final: ok 67% at hull 0.28).
// A band: [lo, hi] (null: not banded) for ok first try, ok lowest hull, kid first try; kid3 a floor.
const REGULAR = (kid) => ({ ok: [0.9, 1], hull: null, kid, kid3: 0.95 });
const FINALE = { ok: [0.55, 0.75], hull: [0.2, 0.45], kid: [0, 0.55], kid3: 0.7 };
const BANDS = [
  { name: 'L1-2', test: (T, L) => !T.story && L <= 2, ...REGULAR([0.9, 1]) },
  { name: 'L3-5', test: (T, L) => !T.story && L >= 3 && L <= 5, ...REGULAR([0.75, 0.9]) },
  { name: 'L6-8', test: (T, L) => !T.story && L >= 6, ...REGULAR([0.65, 0.85]) },
  { name: 'story 1-2', test: (T) => T.story && !isFinale(T), ...REGULAR([0.65, 0.85]) },
  { name: 'finales', test: (T) => isFinale(T), ...FINALE },
  ...[1, 2, 3].map((c) => ({ name: `finale c${c}`, test: (T, L, row) => isFinale(T) && row.cls === c, ...FINALE })),
];
// The old tolerance of 90 10.6 (±8 points of win rate, ±7 of hull): a miss inside it is reported as such.
const TOL_WIN = 0.08, TOL_HULL = 0.07;
const outside = (x, [lo, hi], tol) => x < lo - tol - 1e-9 || x > hi + tol + 1e-9;
// One row (12 seeds) against a rate band: 'ok' inside it, 'tol' outside it but no surprise for its seed count (the
// binomial chance of a count this far out at the band's edge is 5% or more), 'OUT' otherwise.
function binom(n, k, p) { let c = 1; for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1); return c * p ** k * (1 - p) ** (n - k); }
function rowRate(k, n, [lo, hi]) {
  const x = k / n;
  if (x >= lo - 1e-9 && x <= hi + 1e-9) return 'ok';
  let tail = 0;
  if (x < lo) for (let i = 0; i <= k; i++) tail += binom(n, i, lo);
  else for (let i = k; i <= n; i++) tail += binom(n, i, hi);
  return tail >= 0.05 ? 'tol' : 'OUT';
}

// The rows the sweep flies (default 'all': every level a knob can change). Non-story templates: every level of
// their range ('spread': lowest, middle, highest; 'low': lowest). Story chapters 1 and 2: their level in use in a
// class 1 hull, then 6 and 7 (a frigate crew's levels) and 8 (a flagship's). Finales: once per hull class.
function sweepLevels(T, mode) {
  if (isFinale(T)) return [{ cls: 1 }, { cls: 2 }, { cls: 3 }];
  if (T.story) return mode === 'low' || mode === 'spread' ? [{ level: undefined, cls: 1 }] : [{ level: undefined, cls: 1 }, { level: 6, cls: 2 }, { level: 7, cls: 2 }, { level: 8, cls: 3 }];
  const [lo, hi] = T.lv || [1, 8];
  if (mode === 'low') return [{ level: lo }];
  if (mode === 'spread') return [...new Set([lo, Math.round((lo + hi) / 2), hi])].map((level) => ({ level }));
  return Array.from({ length: hi - lo + 1 }, (_, i) => ({ level: lo + i }));
}

async function sweep(args, fp) {
  const hands = fp && args.includes('--hands');
  const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const seeds = Number(arg('--seeds', 12));
  const skills = arg('--skills', 'kid,ok,ace').split(',');
  const only = arg('--tpl', null);
  const mode = arg('--levels', 'all');
  const tpls = only ? only.split(',').map((id) => MISSIONS[id]).filter(Boolean) : ALL;
  const tasks = [], rows = [];
  for (const T of tpls) {
    for (const lv of sweepLevels(T, mode)) {
      for (const skill of skills) {
        const row = { T, ...lv, skill, idx: [] };
        for (let i = 0; i < seeds; i++) {
          const kit = T.story ? T.faction : T.pool === 'common' ? KITS[i % 4] : tplKit(T);
          // a story chapter's enemy is whichever rival the crew annoyed most (40 3.2): it turns over with the seed
          const fleet = T.story ? rivalsOf(T.faction)[i % rivalsOf(T.faction).length] : undefined;
          row.idx.push(tasks.length);
          tasks.push({ task: 'run', args: { tpl: T.id, level: lv.level, cls: lv.cls, kit, fleet, skill, fp, hands, seed: 2000 + i * 13 + (lv.level || 0) * 101 + (lv.cls || 0) * 7, maxT: skill === 'kid' ? 1500 : 900 } });
        }
        rows.push(row);
      }
    }
  }
  console.log(`missions sweep${fp ? ` in 3D${hands ? " with a family's hands" : ''}` : ''}: ${tasks.length} runs (${tpls.length} templates, ${seeds} seeds, ${skills.join('/')})`);
  const res = await runPool(tasks);
  const bandAcc = BANDS.map(() => ({ ok: [], kid: [] }));
  const pct = (x) => `${Math.round(x * 100)}%`;
  // D42 row by row as well as by band: regular rows ok first try 90%+ and kid by the third try 95%+, each finale in
  // each hull class inside the finale band (a crew only ever flies its own ally's finale)
  const rowMiss = [];
  const rowCheck = (row, L, rs, win, by3, hull) => {
    const n = rs.length, fin = isFinale(row.T), B = fin ? FINALE : REGULAR(null), out = [];
    const rate = (what, k, band) => { const r = rowRate(k, n, band); if (r !== 'ok') out.push({ what: `${what} ${pct(k / n)}`, r }); };
    if (row.skill === 'ok') {
      rate('ok first try', rs.filter((r) => r.firstTry).length, B.ok);
      if (B.hull && outside(hull, B.hull, 0)) out.push({ what: `ok hull ${hull.toFixed(2)}`, r: outside(hull, B.hull, TOL_HULL) ? 'OUT' : 'tol' });
    } else if (row.skill === 'kid') {
      if (fin) rate('kid first try', rs.filter((r) => r.firstTry).length, B.kid);
      rate('kid by 3rd', rs.filter((r) => r.win && r.tries <= 3).length, [B.kid3, 1]);
    }
    for (const o of out) rowMiss.push({ id: `${row.T.id} ${row.cls ? `cls ${row.cls} ` : ''}L${L}`, ...o });
    return out.map((o) => `${o.r === 'OUT' ? 'OUT OF BAND' : 'tol'}: ${o.what}`);
  };
  let lastT = null;
  for (const row of rows) {
    const rs = row.idx.map((i) => res[i]).filter(Boolean);
    const n = rs.length || 1, mins = rs.reduce((a, r) => a + (r.t || 0), 0) / 60 || 1;
    const win = rs.filter((r) => r.firstTry).length / n, by3 = rs.filter((r) => r.win && r.tries <= 3).length / n;
    const hull = rs.reduce((a, r) => a + (r.minHp || 0), 0) / n;
    const time = rs.filter((r) => r.win).reduce((a, r) => a + r.time, 0) / Math.max(1, rs.filter((r) => r.win).length);
    const uses = { heavy: 0, gadget: 0, maneuver: 0 }, tally = {};
    for (const r of rs) { for (const k in uses) uses[k] += r.uses ? r.uses[k] : 0; for (const k in r.tally || {}) tally[k] = (tally[k] || 0) + r.tally[k]; }
    const total = Object.values(tally).reduce((a, b) => a + b, 0);
    const whys = Object.entries(tally).sort((a, b) => b[1] - a[1]);
    const flags = [];
    if (total > 0 && whys[0][1] / total > 0.5) flags.push(`${whys[0][0]} ${pct(whys[0][1] / total)} of damage`);
    const errs = rs.filter((r) => r.err).length;
    if (errs) flags.push(`${errs} errors`);
    const L = rs[0] ? rs[0].level : row.level;
    if (rs.length) flags.push(...rowCheck(row, L, rs, win, by3, hull));
    BANDS.forEach((b, bi) => { if (b.test(row.T, L, row)) (row.skill === 'kid' ? bandAcc[bi].kid : row.skill === 'ok' ? bandAcc[bi].ok : []).push({ win, by3, hull, time }); });
    if (lastT !== row.T.id) { console.log(`\n${row.T.id} (${row.T.title})`); lastT = row.T.id; }
    console.log(`  ${row.cls ? `cls ${row.cls} ` : ''}L${L} ${row.skill.padEnd(3)}  first-try ${pct(win).padStart(4)}  by 3rd ${pct(by3).padStart(4)}  hull ${hull.toFixed(2)}  active ${Math.round(time)}s  ` +
      `heavy/gadget/maneuver per min ${(uses.heavy / mins).toFixed(1)}/${(uses.gadget / mins).toFixed(1)}/${(uses.maneuver / mins).toFixed(1)}  ` +
      `${total > 0 ? whys.slice(0, 3).map(([k, v]) => `${k} ${pct(v / total)}`).join(' ') : '-'}${flags.length ? `  [${flags.join('; ')}]` : ''}`);
  }
  console.log('\nbands (D42; a miss inside the old ±8 / ±7 tolerance of 90 10.6 is marked "tol"):');
  const bandOut = [];
  BANDS.forEach((b, i) => {
    const ok = bandAcc[i].ok, kid = bandAcc[i].kid;
    if (!ok.length && !kid.length) return;
    const avg = (xs, k) => xs.reduce((a, x) => a + x[k], 0) / Math.max(1, xs.length);
    const w = avg(ok, 'win'), h = avg(ok, 'hull'), kw = avg(kid, 'win'), k3 = avg(kid, 'by3'), tm = avg(ok, 'time');
    const out = [];
    const miss = (what, x, band, tol, show) => { if (outside(x, band, 0)) out.push(`${what} ${show(x)}${outside(x, band, tol) ? '' : ' (tol)'}`); };
    if (ok.length) miss('ok win', w, b.ok, TOL_WIN, pct);
    if (ok.length && b.hull) miss('ok hull', h, b.hull, TOL_HULL, (x) => x.toFixed(2));
    if (kid.length) miss('kid win', kw, b.kid, TOL_WIN, pct);
    if (kid.length) miss('kid by 3rd', k3, [b.kid3, 1], TOL_WIN, pct);
    console.log(`  ${b.name.padEnd(10)} ok ${pct(w)} hull ${h.toFixed(2)} | kid ${pct(kw)} by 3rd ${pct(k3)} | ${Math.round(tm)}s  ${out.length ? `OUT OF BAND: ${out.join(', ')}` : 'in band'}`);
    bandOut.push({ band: b.name, ok: w, hull: h, kid: kw, kid3: k3, time: tm, out });
  });
  const outRows = rowMiss.filter((x) => x.r === 'OUT'), tolRows = rowMiss.filter((x) => x.r === 'tol');
  console.log(`\nrows (D42 per row; "tol": under the target but within the binomial 5% for ${seeds} seeds):`);
  console.log(`  out of band: ${outRows.length ? outRows.map((x) => `${x.id} ${x.what}`).join('; ') : 'none'}`);
  console.log(`  tol: ${tolRows.length ? tolRows.map((x) => `${x.id} ${x.what}`).join('; ') : 'none'}`);
  const misses = bandOut.filter((b) => b.out.length);
  console.log(`\nmissions sweep: done (${res.length} runs); ${misses.length ? `out of band: ${misses.map((b) => `${b.band} (${b.out.join(', ')})`).join('; ')}` : 'every band in band'}; ` +
    `${outRows.length} row${outRows.length === 1 ? '' : 's'} out of band, ${tolRows.length} within tolerance`);
}

// ---------------------------------------------------------------- CLI

if (isMainThread && isMain(import.meta.url)) {
  const fp = process.argv.includes('--fp');
  const args = process.argv.slice(2).filter((a, i) => a !== '--fp' || (i === 0 && process.argv.length === 3));
  const cmd = args[0] || '--quick';
  if (cmd === '--fp') await runTier(false, true);
  else if (cmd === '--quick' || cmd === '--full') await runTier(cmd === '--full', fp);
  else if (cmd === 'sweep') await sweep(args.slice(1), fp);
  else if (MISSIONS[cmd]) {
    const [, level, skill = 'ok', seed = '1', kit] = args;
    const r = runTemplate({ tpl: cmd, level: level && level !== '-' ? Number(level) : undefined, skill, seed: Number(seed), kit, maxT: 1500, verbose: true, fp });
    console.log(JSON.stringify(r, null, 1));
    console.log(`missions ${cmd}: ${r.win ? 'won' : 'not won'}`);
  } else {
    console.log(`missions: unknown command ${cmd} (templates: ${Object.keys(MISSIONS).length})`);
    process.exitCode = 1;
  }
}
