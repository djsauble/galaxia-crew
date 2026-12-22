// Campaign: persistent crew state, reputation, patrols, quests, the per-tick upkeep, tow, warp and hail.
// Planet menus live in dialogs.js, encounters in encounters.js, coaching in tips.js, saves in save.js.
import { TAU, clamp } from './util.js';
import { FACTIONS, WAR_FACTIONS, ORIGINS, TUNE, CARGO, PIRATE_NAMES, NPC_NAMES } from './data.js';
import { REFIT } from './campdata.js';
import { emit, say, bodyVel } from './core.js';
import { planetById, pruneShips, clearTransients } from './world.js';
import { makeShip, refreshStats } from './ships.js';
import { spawnShip, spawnGroup } from './enemies.js';
import { safeOffset } from './spawns.js';
import { updateMission, missionOnHail, missionOnRespawn, missionWarpBlock, missionBusy } from './missions.js';
import { planetDialog, talk, victoryDialog } from './dialogs.js';
import { startEncounter } from './encounters.js';
import { tipsTick } from './tips.js';

export { serialize, deserialize } from './save.js';

// ---------------------------------------------------------------- state

export function newCampaign(originId) {
  const o = ORIGINS[originId];
  return {
    v: 1, origin: o.id, gold: o.gold, rep: { ...o.rep },
    hull: o.hull, hullsOwned: [o.hull], slots: [...o.slots], locker: [],
    up: { hull: 0, shield: 0, engine: 0, reactor: 0, cargo: 0 },
    ammo: { missile: 0, decoy: 6 }, rations: 8, cells: 2, rationT: 0,
    questsDone: 0, doneBy: { men: 0, plush: 0, fantasy: 0, pirates: 0 },
    quest: null, offers: {}, lastPlanet: o.start, won: null, time: 0,
    encT: 45, kills: 0, deaths: 0, encSeen: 0, qid: 1,
  };
}

export const rationCap = (c) => 10 + 5 * c.up.cargo;
export const cellCap = (c) => 3 + 2 * c.up.cargo;
export const questLevel = (c) => Math.min(7, c.questsDone + 1);
export const missionLevel = (c) => questLevel(c); // v1 stand-in; phase 1: min(rank, hull class cap)

export function repTier(r) {
  if (r < TUNE.hostileRep) return 'HOSTILE';
  if (r < 0) return 'WARY';
  if (r < 20) return 'NEUTRAL';
  if (r < TUNE.alliedRep) return 'FRIENDLY';
  return 'ALLIED';
}
export const tierOf = (c, f) => repTier(c.rep[f]);

export function addRep(w, f, n) {
  const c = w.c;
  c.rep[f] = clamp(c.rep[f] + n, -100, 100);
}
export function setRep(w, f, v) {
  w.c.rep[f] = clamp(v, -100, 100);
}
export const rivalsOf = (f) => (f === 'pirates' ? WAR_FACTIONS : WAR_FACTIONS.filter((k) => k !== f));

export function price(c, f, base) {
  const r = c.rep[f];
  const k = r >= TUNE.alliedRep ? 0.8 : r >= 20 ? 0.9 : r < 0 ? 1.2 : 1;
  return Math.max(1, Math.round(base * k));
}
export const priceAt = (c, planet, cat, base) => price(c, planet.faction, base);
export const refitRate = () => REFIT.refund;

// ---------------------------------------------------------------- v2 contract (40), filled in phases 1 and 3

export const storyEnemy = (c) => (c.story && c.story.enemy) || null;
export const storyOpen = () => false;
export const storyNeed = () => null;
export const storyReady = () => false;
export const boardRules = () => null;
export function settleMission() {}
export function dropMission() {}
export function pledge() { return false; }
export function win() {}
export function applyCrewPerks() {}
export const allegianceView = (c) => ({ ally: c.ally || null, homePort: c.homePort || null, won: c.won || null });
export const towDestination = (c) => c.lastPlanet;
export function swapNudgeSeen() {}

// ---------------------------------------------------------------- setup

export function startCampaign(w, c) {
  w.c = c;
  if (c.quest) { c.quest.state = 'travel'; c.quest.ids = null; c.quest.wave = 0; if (c.quest.beacons) for (const b of c.quest.beacons) b.prog = b.done ? 1 : 0; }
  const p = planetById(w, c.lastPlanet) || w.planets[0];
  makePlayerShip(w, p);
  for (const pl of w.planets) fillPatrols(w, pl, true);
  w.patrolT = 5;
  w.questT = 0;
}

const PV = { x: 0, y: 0 }; // scratch for planet velocities (D31)

// Put a ship in a neat circular orbit around a planet (so nobody starts by falling into a bunny).
export function parkInOrbit(w, s, pl, dirX, dirY, alt = 330) {
  const d = Math.hypot(dirX, dirY) || 1;
  const R = pl.radius + alt;
  const nx = dirX / d, ny = dirY / d;
  s.x = pl.x + nx * R; s.y = pl.y + ny * R;
  const v = bodyVel(pl, w.t, PV), sp = Math.sqrt(pl.mu / R);
  s.vx = v.x - ny * sp; s.vy = v.y + nx * sp;
  s.a = Math.atan2(nx, -ny);
}

export function makePlayerShip(w, planet, keep) {
  const c = w.c;
  const old = w.player;
  let x, y, vx, vy, a;
  if (planet) {
    const d = Math.hypot(planet.x, planet.y) || 1;
    x = planet.x + (planet.x / d) * (planet.radius + 330);
    y = planet.y + (planet.y / d) * (planet.radius + 330);
    const v = bodyVel(planet, w.t, PV); vx = v.x; vy = v.y; a = Math.atan2(planet.y, planet.x);
  } else { x = old.x; y = old.y; vx = old.vx; vy = old.vy; a = old.a; }
  if (old) old.gone = true;
  const s = makeShip(w, {
    hull: c.hull, faction: c.origin === 'pirates' ? 'pirates' : 'adv', team: 'P', isPlayer: true,
    x, y, vx, vy, a, slots: c.slots, up: c.up, ammo: c.ammo, name: 'Your ship',
  });
  s.shieldMode = 'E';
  if (keep && old) { s.hp = Math.min(s.maxHp, old.hp); s.power = old.power; s.eng = { row: 0 }; refreshStats(s); }
  if (planet) parkInOrbit(w, s, planet, planet.x, planet.y);
  w.player = s;
  w.lock = null;
  return s;
}

function patrolTeam(c, f) {
  return c.rep[f] < TUNE.hostileRep ? 'E' : 'N';
}

function fillPatrols(w, pl, initial) {
  const c = w.c;
  const tag = 'patrol:' + pl.id;
  const alive = w.ships.filter((s) => s.tag === tag).length;
  const p = w.player;
  if (!initial && p && Math.hypot(p.x - pl.x, p.y - pl.y) < 3200) return;
  for (let i = alive; i < 2; i++) {
    const ang = w.rng.range(0, TAU);
    const R = pl.radius + 420 + i * 140;
    const lvl = 1 + Math.floor(c.questsDone / 2);
    const type = i === 0 && c.questsDone >= 3 ? 'tri' : 'scout';
    spawnShip(w, type, pl.faction, patrolTeam(c, pl.faction), pl.x + Math.cos(ang) * R, pl.y + Math.sin(ang) * R, lvl, {
      tag, mode: 'patrol', home: () => pl, homeR: R,
    });
  }
}

// ---------------------------------------------------------------- quests (v1; phase 1 moves them to legacyquests.js)

const SQUADS = [
  ['scout'], ['scout', 'scout'], ['tri', 'scout'], ['destroyer', 'scout'],
  ['destroyer', 'tri', 'scout'], ['destroyer', 'destroyer', 'scout'], ['destroyer', 'destroyer', 'tri', 'scout'],
];
export const squad = (lvl) => (lvl < 1 ? [] : SQUADS[Math.min(SQUADS.length, lvl) - 1]);

const REWARD = { raid: 80, recon: 70, battle: 95, delivery: 55, bounty: 90, final: 400 };

function mkQuest(w, type, pl, o = {}) {
  const c = w.c;
  const lvl = questLevel(c);
  const rng = w.rng;
  const giver = pl.faction;
  let target = o.target;
  if (!target) {
    const pool = (giver === 'pirates' ? WAR_FACTIONS : WAR_FACTIONS.filter((f) => f !== giver));
    target = type === 'bounty' || type === 'delivery' ? 'pirates' : rng.pick(pool);
  }
  if (giver === 'pirates' && target === 'pirates') target = rng.pick(WAR_FACTIONS);
  const tPlanets = w.planets.filter((p) => p.faction === target);
  const tp = rng.pick(tPlanets);
  const ang = rng.range(0, TAU);
  const q = {
    id: c.qid++, type, giver, giverPlanet: pl.id, target, level: lvl, state: 'travel',
    gold: Math.round(REWARD[type] * (1 + 0.2 * (lvl - 1))), wave: 0,
  };
  const F = FACTIONS[target].short, G = FACTIONS[giver].short;
  if (type === 'raid') {
    Object.assign(q, { anchor: tp.id, ...safeOffset(w, tp, 1500) });
    q.title = `Raid: ${F} supply convoy`;
    q.brief = `A ${F} convoy is hauling supplies near ${tp.name}. Destroy both freighters. The escorts are optional (and grumpy).`;
    q.goal = 'Destroy the 2 freighters';
  } else if (type === 'recon') {
    q.anchor = tp.id;
    q.beacons = [0, 1, 2].map((i) => ({ ...safeOffset(w, tp, 1000 + i * 250, ang + i * 2.1), prog: 0, done: false }));
    q.title = `Recon: scan ${tp.name}`;
    q.brief = `Sneak up on ${tp.name} and scan 3 listening posts. Park inside each ring with RADAR power at 2 or more. More radar scans faster!`;
    q.goal = 'Scan the 3 listening posts';
  } else if (type === 'battle') {
    Object.assign(q, { anchor: pl.id, ...safeOffset(w, pl, 2300) });
    q.title = `Battle: stop the ${F} fleet`;
    q.brief = `A ${F} attack fleet is closing on ${pl.name}. Join the ${G} defenders and destroy every enemy ship.`;
    q.goal = `Destroy the ${F} fleet`;
  } else if (type === 'delivery') {
    const dests = w.planets.filter((p) => p.id !== pl.id && p.faction !== 'pirates' && w.c.rep[p.faction] >= TUNE.hostileRep);
    const dp = rng.pick(dests.length ? dests : w.planets.filter((p) => p.id !== pl.id));
    q.dest = dp.id; q.cargo = rng.pick(CARGO);
    q.title = `Delivery: ${dp.name}`;
    q.brief = `Carry ${q.cargo} to ${dp.name} and hail the planet when you arrive. The cargo is too fragile for warp, so you will have to fly it there. Pirates have been sniffing around the cargo lanes.`;
    q.goal = `Deliver ${q.cargo} to ${dp.name}`;
  } else if (type === 'bounty') {
    const hp = planetById(w, 'scallywag');
    q.captain = rng.pick(PIRATE_NAMES);
    if (target !== 'pirates') {
      Object.assign(q, { anchor: tp.id, ...safeOffset(w, tp, 1700) });
      q.captain = rng.pick(NPC_NAMES[target]);
      q.title = `Grudge match: ${q.captain}`;
      q.brief = `${q.captain} of the ${F} called our captain a "space potato". Find them near ${tp.name} and settle it.`;
    } else {
      Object.assign(q, { anchor: hp.id, ...safeOffset(w, hp, 1700) });
      q.title = `Bounty: ${q.captain}`;
      q.brief = `The pirate ${q.captain} has been stealing desserts across the galaxia. Hunt them down near ${hp.name}.`;
    }
    q.goal = `Defeat ${q.captain}`;
  } else if (type === 'final') {
    Object.assign(q, { anchor: tp.id, ...safeOffset(w, tp, 1900) });
    q.title = `FINAL BATTLE: the ${F} dreadnought`;
    q.brief = `This is it. The ${F} flagship is at ${tp.name}. Destroy the dreadnought and the galaxia belongs to ${FACTIONS[giver].name}. Bring snacks.`;
    q.goal = `Destroy the ${F} dreadnought`;
    q.level = Math.max(lvl, 5);
  }
  return q;
}

// Quest offers at a planet (cached in c.offers until a quest completes).
export function genOffers(w, pl) {
  const c = w.c;
  const rng = w.rng;
  // pirates mostly raid; everyone else has the full range. Captains are too tough for a fresh crew.
  let pool = pl.faction === 'pirates' ? ['raid', 'raid', 'bounty', 'delivery'] : ['raid', 'recon', 'battle', 'delivery', 'bounty'];
  if (c.questsDone < 2) pool = pool.filter((t) => t !== 'bounty');
  const picks = [];
  // early on, always offer something gentle
  if (c.questsDone === 0 && pool.includes('delivery')) { picks.push('delivery'); pool.splice(pool.indexOf('delivery'), 1); }
  while (picks.length < 3 && pool.length) picks.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  const offers = picks.map((t) => mkQuest(w, t, pl, t === 'bounty' && pl.faction === 'pirates' ? { target: rng.pick(WAR_FACTIONS) } : {}));
  if (c.rep[pl.faction] >= TUNE.alliedRep && c.doneBy[pl.faction] >= TUNE.finalQuests && !c.won) {
    const rivals = pl.faction === 'pirates' ? WAR_FACTIONS : WAR_FACTIONS.filter((f) => f !== pl.faction);
    let worst = rivals[0];
    for (const f of rivals) if (c.rep[f] < c.rep[worst]) worst = f;
    offers.unshift(mkQuest(w, 'final', pl, { target: worst }));
  }
  c.offers[pl.id] = offers;
  return offers;
}

export function questPoint(w, q) {
  if (!q) return null;
  if (q.type === 'delivery') return planetById(w, q.dest);
  const a = planetById(w, q.anchor);
  if (q.type === 'recon') {
    const b = q.beacons.find((k) => !k.done);
    return b ? { x: a.x + b.ox, y: a.y + b.oy } : { x: a.x, y: a.y };
  }
  return { x: a.x + q.ox, y: a.y + q.oy };
}

function startQuestFight(w, q) {
  const p = w.player;
  const pt = questPoint(w, q);
  const lvl = q.level;
  const ex = { questId: q.id, mode: 'patrol', home: () => questPoint(w, q), homeR: 420 };
  q.state = 'active';
  if (q.type === 'raid') {
    spawnGroup(w, ['freighter', 'freighter'], q.target, 'E', pt.x, pt.y, lvl, { ...ex, tag: 'obj', homeR: 300 }, 200);
    spawnGroup(w, squad(lvl), q.target, 'E', pt.x, pt.y, lvl, ex, 380);
    say(w, 'Convoy sighted! Take out the freighters.', 'quest');
  } else if (q.type === 'battle') {
    const dx = pt.x - p.x, dy = pt.y - p.y, d = Math.hypot(dx, dy) || 1;
    spawnGroup(w, [...squad(lvl + 1), 'scout'], q.target, 'E', pt.x + (dx / d) * 500, pt.y + (dy / d) * 500, lvl, ex, 300);
    spawnGroup(w, lvl > 1 ? squad(lvl - 1) : ['scout'], q.giver, 'P', pt.x - (dx / d) * 300, pt.y - (dy / d) * 300, lvl + 1, { ...ex, dmgMul: 1.3 }, 220);
    say(w, 'The fleets are engaging! Destroy every enemy ship.', 'quest');
  } else if (q.type === 'bounty') {
    const cap = spawnShip(w, 'destroyer', q.target, 'E', pt.x, pt.y, lvl, { ...ex, hpMul: 1.3, name: q.captain });
    cap.boss = true; cap.bounty *= 2;
    spawnGroup(w, squad(lvl - 2), q.target, 'E', pt.x, pt.y, lvl, ex, 320);
    say(w, `${q.captain}: "You'll never take my desserts!"`, 'quest');
  } else if (q.type === 'final') {
    const dx = pt.x - p.x, dy = pt.y - p.y, d = Math.hypot(dx, dy) || 1;
    const boss = spawnShip(w, 'dread', q.target, 'E', pt.x + (dx / d) * 500, pt.y + (dy / d) * 500, lvl, { ...ex, name: `${FACTIONS[q.target].short} Flagship` });
    boss.tag = 'obj';
    spawnGroup(w, ['destroyer', 'tri', 'scout'], q.target, 'E', pt.x + (dx / d) * 500, pt.y + (dy / d) * 500, lvl, ex, 420);
    spawnGroup(w, ['destroyer', 'tri', 'tri', 'scout'], q.giver, 'P', pt.x - (dx / d) * 300, pt.y - (dy / d) * 300, lvl + 1, { ...ex, dmgMul: 1.3, hpMul: 1.5 }, 260);
    say(w, 'DREADNOUGHT AHEAD! All hands to stations!', 'quest');
  }
  emit(w, { type: 'ui', name: 'alarm' });
}

function questShips(w, q, pred) {
  return w.ships.filter((s) => s.alive && s.questId === q.id && pred(s));
}

function updateQuest(w, dt) {
  const c = w.c, q = c.quest, p = w.player;
  if (!q || !p.alive) return;
  const pt = questPoint(w, q);
  const d = Math.hypot(pt.x - p.x, pt.y - p.y);
  if (q.type === 'recon') {
    const b = q.beacons.find((k) => !k.done);
    if (!b) return completeQuest(w);
    q.scanning = false;
    if (d < 330) {
      if (p.power.radar >= 2) {
        q.scanning = true;
        b.prog += (dt * p.power.radar) / 8;
        if (b.prog >= 1) {
          b.done = true; q.wave++;
          emit(w, { type: 'ui', name: 'scan' });
          const left = q.beacons.filter((k) => !k.done).length;
          if (left) {
            say(w, `Post scanned! ${left} to go. Uh oh, they noticed...`, 'quest');
            const a = w.rng.range(0, TAU);
            spawnGroup(w, squad(Math.max(1, q.level - 1)), q.target, 'E', p.x + Math.cos(a) * 1100, p.y + Math.sin(a) * 1100, q.level, { questId: q.id, mode: 'patrol', home: () => w.player, homeR: 400 });
          }
        }
      } else if (!q.warnT || w.t - q.warnT > 6) {
        q.warnT = w.t;
        say(w, 'Radar too weak to scan. Engineer: give RADAR 2 or more power!', 'warn');
      }
    }
    return;
  }
  if (q.type === 'delivery') {
    // one ambush on the way
    if (!q.wave && d < 5200 && d > 2200 && !w.ships.some((s) => s.team === 'E' && Math.hypot(s.x - p.x, s.y - p.y) < 2500)) {
      q.wave = 1;
      const a = Math.atan2(pt.y - p.y, pt.x - p.x) + w.rng.range(-0.5, 0.5);
      spawnGroup(w, squad(q.level), 'pirates', 'E', p.x + Math.cos(a) * 1300, p.y + Math.sin(a) * 1300, q.level, { tag: 'ambush', mode: 'patrol', home: () => w.player, homeR: 400 });
      say(w, `Pirates! They want the ${q.cargo}!`, 'warn');
      emit(w, { type: 'ui', name: 'alarm' });
    }
    return;
  }
  if (q.state === 'travel') {
    if (d < 1300) startQuestFight(w, q);
    return;
  }
  w.questT -= dt;
  if (w.questT > 0) return;
  w.questT = 0.25;
  const left = q.type === 'raid' || q.type === 'final'
    ? questShips(w, q, (s) => s.tag === 'obj').length
    : questShips(w, q, (s) => s.team === 'E').length;
  q.left = left;
  if (left === 0) completeQuest(w);
}

export function completeQuest(w) {
  const c = w.c, q = c.quest;
  if (!q) return;
  c.gold += q.gold;
  addRep(w, q.giver, TUNE.questRep);
  if (q.target !== q.giver && q.type !== 'delivery') addRep(w, q.target, q.target === 'pirates' ? -4 : -TUNE.questRepPenalty);
  c.questsDone++; c.doneBy[q.giver]++;
  c.quest = null; c.offers = {};
  for (const s of w.ships) {
    if (s.questId !== q.id || !s.alive) continue;
    s.ai.mode = 'leave'; s.team = s.team === 'E' ? 'N' : s.team; s.questId = null;
  }
  emit(w, { type: 'questDone', quest: q });
  say(w, `MISSION COMPLETE! +${q.gold} gold, ${FACTIONS[q.giver].short} like you more.`, 'good');
  emit(w, { type: 'save' });
  if (q.type === 'final') {
    c.won = q.giver;
    w.pendingDialog = { t: 2.5, make: () => victoryDialog(w, q) };
  } else if (c.rep[q.giver] >= TUNE.alliedRep && c.doneBy[q.giver] >= TUNE.finalQuests && !c.won && !c.finalHint) {
    c.finalHint = true;
    say(w, `${FACTIONS[q.giver].name} trust you with something BIG. Visit one of their planets!`, 'quest');
  }
}

export function abandonQuest(w) {
  const q = w.c.quest;
  if (!q) return;
  for (const s of w.ships) if (s.questId === q.id) s.gone = true;
  w.c.quest = null;
}

// ---------------------------------------------------------------- per-step update

export function updateCampaign(w, dt) {
  const c = w.c, p = w.player;
  if (!c) return;
  c.time += dt;

  // provoked neutrals turn on you (and bring friends)
  if (w.provoked.length) {
    for (const s of w.provoked) {
      if (s.team !== 'N' || !s.alive) continue;
      for (const o of w.ships) {
        if (o.team === 'N' && o.faction === s.faction && Math.hypot(o.x - s.x, o.y - s.y) < 1600) { o.team = 'E'; o.provoked = true; if (o.ai.mode === 'leave') o.ai.mode = 'patrol'; }
      }
      if (FACTIONS[s.faction]) { addRep(w, s.faction, -6); say(w, `You attacked ${FACTIONS[s.faction].name}! They will remember that.`, 'warn'); }
    }
    w.provoked.length = 0;
  }
  // kills -> bounty gold
  if (w.kills.length) {
    for (const k of w.kills) {
      const s = k.ship;
      if (s.isPlayer) { w.deadT = 3.2; c.deaths++; emit(w, { type: 'playerDead' }); continue; }
      if (s.team === 'E' && k.byPlayerTeam && s.bounty) {
        const g = k.byPlayer ? s.bounty : Math.round(s.bounty / 2);
        c.gold += g; c.kills++;
        emit(w, { type: 'text', x: s.x, y: s.y, str: `+${g} gold`, color: '#ffd34d' });
        emit(w, { type: 'ui', name: 'coin' });
      }
    }
    w.kills.length = 0;
  }
  if (!p.alive) {
    w.deadT -= dt;
    if (w.deadT <= 0) respawn(w);
    return;
  }
  if (w.pendingDialog) {
    w.pendingDialog.t -= dt;
    if (w.pendingDialog.t <= 0) { const m = w.pendingDialog.make; w.pendingDialog = null; w.dialog = m(); return; }
  }

  // rations
  c.rationT += dt;
  if (c.rationT >= TUNE.rationSeconds) {
    c.rationT = 0;
    if (c.rations > 0) { c.rations--; if (c.rations === 0) say(w, 'Out of rations! The crew is hungry: repairs are slow.', 'warn', 'eng'); }
  }

  // nearest planet for hailing
  let near = null;
  for (const pl of w.planets) {
    if (Math.hypot(pl.x - p.x, pl.y - p.y) < pl.radius + 520) near = pl;
  }
  w.nearPlanet = near;
  w.hostilesNear = w.ships.some((s) => s.team === 'E' && Math.hypot(s.x - p.x, s.y - p.y) < 1500);

  // patrol upkeep
  w.patrolT -= dt;
  if (w.patrolT <= 0) {
    w.patrolT = 6;
    for (const pl of w.planets) fillPatrols(w, pl, false);
    for (const s of w.ships) {
      if (s.tag && s.tag.startsWith('patrol:') && !s.provoked) s.team = patrolTeam(c, s.faction);
      // strays (old ambushers etc.) wander off
      if (!s.isPlayer && !s.questId && !(s.tag && s.tag.startsWith('patrol:')) && s.ai.mode !== 'leave' && Math.hypot(s.x - p.x, s.y - p.y) > 4200) s.gone = true;
    }
  }

  updateQuest(w, dt);
  updateMission(w, dt);
  tipsTick(w, dt);

  // random encounters out in open space
  const calm = !w.hostilesNear && !near && !(c.quest && c.quest.state === 'active') && !w.pendingDialog && Math.hypot(p.x, p.y) > 1500 && !missionBusy(w);
  if (calm) {
    c.encT -= dt;
    if (c.encT <= 0) { c.encT = w.rng.range(80, 130); startEncounter(w); }
  }
}

function respawn(w) {
  const c = w.c;
  const lost = Math.round(c.gold * TUNE.deathGoldLoss);
  c.gold -= lost;
  // the sweep (40 §8 step 8): non-patrol ships, every transient list, then the mission's own rewind
  for (const s of w.ships) if (!s.isPlayer && (s.questId || !(s.tag && s.tag.startsWith('patrol:')))) s.gone = true;
  pruneShips(w, (s) => !s.gone);
  clearTransients(w);
  missionOnRespawn(w);
  let eased = false;
  if (c.quest) {
    const q = c.quest;
    q.state = 'travel'; q.wave = 0;
    if (q.beacons) for (const b of q.beacons) { b.prog = 0; }
    // rubber band: every wipe-out makes the same mission a notch easier
    const floor = q.type === 'final' ? 3 : 1;
    if (q.level > floor) { q.level--; eased = true; }
  }
  const pl = planetById(w, c.lastPlanet);
  makePlayerShip(w, pl);
  w.player.invuln = 3;
  c.rations = Math.max(c.rations, 3);
  say(w, lost ? `Rescued and patched up at ${pl.name}. The tow truck cost ${lost} gold.` : `Rescued and patched up at ${pl.name}.`, 'warn');
  if (eased) say(w, 'Word is the enemy got cocky and sent a ship home. Try that mission again!', 'quest');
  emit(w, { type: 'respawn' });
  emit(w, { type: 'save' });
}

// ---------------------------------------------------------------- warp + hail

export function warpBlocked(w) {
  const p = w.player, c = w.c;
  if (!p.alive) return 'Ship destroyed';
  if (p.warp < 100) return 'Warp drive charging';
  if (c.cells <= 0) return 'No energy cells';
  if (w.hostilesNear) return 'Enemies too close';
  if (c.quest && c.quest.type === 'delivery') return 'Cargo too fragile to warp';
  if (p.stations.find((s) => s.kind === 'engine').offline) return 'Engine offline';
  return missionWarpBlock(w);
}

export function warpTo(w, pl) {
  if (warpBlocked(w)) return false;
  const p = w.player, c = w.c;
  c.cells--; p.warp = 0;
  const from = { x: p.x, y: p.y };
  const dx = p.x - pl.x, dy = p.y - pl.y;
  parkInOrbit(w, p, pl, dx, dy, 400);
  emit(w, { type: 'warp', from, to: { x: p.x, y: p.y } });
  say(w, `Warped to ${pl.name}!`, 'good');
  return true;
}

export function canHail(w) {
  return w.nearPlanet && !w.hostilesNear && w.player.alive && !w.dialog;
}

export function hail(w) {
  if (!w.nearPlanet || !w.player.alive) return false;
  if (w.hostilesNear) { say(w, "Can't dock while enemies are near!", 'warn'); return false; }
  const pl = w.nearPlanet, c = w.c, p = w.player;
  emit(w, { type: 'ui', name: 'hail' });
  let node = null;
  if (c.rep[pl.faction] >= TUNE.hostileRep) {
    c.lastPlanet = pl.id;
    p.shield = p.maxShield;
    // settle into a parking orbit at the current altitude while the crew chats
    const alt = Math.max(260, Math.min(500, Math.hypot(p.x - pl.x, p.y - pl.y) - pl.radius));
    parkInOrbit(w, p, pl, p.x - pl.x, p.y - pl.y, alt);
    node = missionOnHail(w, pl); // only here: past the HOSTILE check, after the dock bookkeeping (40 5.2)
    emit(w, { type: 'save' });
  }
  if (node) { w.dialog = node; return true; }
  const q = c.quest;
  if (q && q.type === 'delivery' && q.dest === pl.id) {
    const cargo = q.cargo, gold = q.gold;
    completeQuest(w);
    w.dialog = talk(w, pl, 'happy', `The ${cargo}! Finally! Here is ${gold} gold. You have no idea how long we have waited for this.`, [
      { label: 'Happy to help', act: () => { w.dialog = planetDialog(w, pl); } },
    ]);
    return true;
  }
  w.dialog = planetDialog(w, pl);
  return true;
}
