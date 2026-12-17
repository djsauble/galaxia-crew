// Campaign: persistent crew state, quests, faction reputation, shops, encounters, dialogs.
import { TAU, clamp } from './util.js';
import { FACTIONS, WAR_FACTIONS, ORIGINS, HULLS, WEAPONS, AMMO, UPGRADES, TUNE, CARGO, PIRATE_NAMES, NPC_NAMES, WORLD_R } from './data.js';
import { makeShip, spawnShip, refreshStats, planetById, bodyVel, emit, say } from './world.js';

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

export function repTier(r) {
  if (r < TUNE.hostileRep) return 'HOSTILE';
  if (r < 0) return 'WARY';
  if (r < 20) return 'NEUTRAL';
  if (r < TUNE.alliedRep) return 'FRIENDLY';
  return 'ALLIED';
}

export function addRep(w, f, n) {
  const c = w.c;
  c.rep[f] = clamp(c.rep[f] + n, -100, 100);
}

function price(c, f, base) {
  const r = c.rep[f];
  const k = r >= TUNE.alliedRep ? 0.8 : r >= 20 ? 0.9 : r < 0 ? 1.2 : 1;
  return Math.max(1, Math.round(base * k));
}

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

// Put a ship in a neat circular orbit around a planet (so nobody starts by falling into a bunny).
export function parkInOrbit(w, s, pl, dirX, dirY, alt = 330) {
  const d = Math.hypot(dirX, dirY) || 1;
  const R = pl.radius + alt;
  const nx = dirX / d, ny = dirY / d;
  s.x = pl.x + nx * R; s.y = pl.y + ny * R;
  const v = bodyVel(pl, w.t), sp = Math.sqrt(pl.mu / R);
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
    const v = bodyVel(planet, w.t); vx = v.x; vy = v.y; a = Math.atan2(planet.y, planet.x);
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

// ---------------------------------------------------------------- quests

const SQUADS = [
  ['scout'], ['scout', 'scout'], ['tri', 'scout'], ['destroyer', 'scout'],
  ['destroyer', 'tri', 'scout'], ['destroyer', 'destroyer', 'scout'], ['destroyer', 'destroyer', 'tri', 'scout'],
];
export const squad = (lvl) => (lvl < 1 ? [] : SQUADS[Math.min(SQUADS.length, lvl) - 1]);

const REWARD = { raid: 80, recon: 70, battle: 95, delivery: 55, bounty: 90, final: 400 };

// An offset from a planet that is clear of the sun, other planets and the edge of the map.
function safeOffset(w, pl, r, prefer) {
  let best = null, bestScore = -1;
  for (let i = 0; i < 14; i++) {
    const a = (prefer ?? w.rng.range(0, TAU)) + (i === 0 ? 0 : w.rng.range(-1, 1) * (0.4 + i * 0.25));
    const x = pl.x + Math.cos(a) * r, y = pl.y + Math.sin(a) * r;
    const dSun = Math.hypot(x, y);
    let score = Math.min(dSun - 1900, WORLD_R - 900 - dSun);
    for (const o of w.planets) if (o !== pl) score = Math.min(score, Math.hypot(o.x - x, o.y - y) - o.radius - 900);
    if (score > bestScore) { bestScore = score; best = { ox: Math.cos(a) * r, oy: Math.sin(a) * r }; }
    if (score > 0) break;
  }
  return best;
}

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

function genOffers(w, pl) {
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

function spawnGroup(w, types, faction, team, cx, cy, level, extra, spread = 260) {
  const out = [];
  types.forEach((t, i) => {
    const a = (i / Math.max(1, types.length)) * TAU + w.rng.range(0, 0.6);
    const r = types.length > 1 ? spread : 0;
    out.push(spawnShip(w, t, faction, team, cx + Math.cos(a) * r, cy + Math.sin(a) * r, level, { ...extra }));
  });
  return out;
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
  updateTips(w);

  // random encounters out in open space
  const calm = !w.hostilesNear && !near && !(c.quest && c.quest.state === 'active') && !w.pendingDialog && Math.hypot(p.x, p.y) > 1500;
  if (calm) {
    c.encT -= dt;
    if (c.encT <= 0) { c.encT = w.rng.range(80, 130); startEncounter(w); }
  }
}

function respawn(w) {
  const c = w.c;
  const lost = Math.round(c.gold * TUNE.deathGoldLoss);
  c.gold -= lost;
  for (const s of w.ships) if (!s.isPlayer && (s.questId || !(s.tag && s.tag.startsWith('patrol:')))) s.gone = true;
  w.ships = w.ships.filter((s) => !s.gone);
  w.shots.length = 0; w.missiles.length = 0; w.decoys.length = 0;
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

// One-time coaching messages, aimed at whoever holds the relevant station.
function updateTips(w) {
  const c = w.c, p = w.player;
  const tips = c.tips || (c.tips = {});
  const tip = (key, text, role) => { if (tips[key]) return false; tips[key] = 1; say(w, text, 'info', role); return true; };
  if (c.quest && !w.nearPlanet) tip('arrow', 'Helm: follow the yellow MISSION arrow.', 'helm');
  if (w.hostilesNear) {
    if (tip('lock', 'Weapons: point at an enemy to lock on, then hold fire!', 'weapons')) return;
    if (c.time - (tips.lockT || (tips.lockT = c.time)) > 6) tip('shield', 'Engineer: set shields to the kind of fire hitting you.', 'eng');
    const lock = w.lock;
    if (lock && lock.shield > 5 && tips.shield) {
      const slot = p.slots[p.ctl.slot];
      if (slot && slot.weapon === 'plasma' && lock.shieldMode === 'E' && p.slots.some((s) => s.weapon === 'missile')) tip('swap', 'Their ENERGY shield soaks up plasma. Try missiles!', 'weapons');
    }
  }
  if (p.hp < p.maxHp * 0.6) tip('repair', 'Engineer: select HULL and hold repair to patch us up.', 'eng');
  if (p.warp >= 100 && c.quest && !w.hostilesNear && c.cells > 0) {
    const pt = questPoint(w, c.quest);
    if (c.quest.type !== 'delivery' && Math.hypot(pt.x - p.x, pt.y - p.y) > 4000) tip('warp', 'Helm: warp drive is charged. Open the warp map for a shortcut.', 'helm');
  }
  if (c.gold >= 120 && c.questsDone >= 1 && w.nearPlanet) tip('shop', 'You can afford an upgrade! Hail the planet and visit Upgrades.', 'all');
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
  return null;
}

export function warpTo(w, pl) {
  if (warpBlocked(w)) return false;
  const p = w.player, c = w.c;
  c.cells--; p.warp = 0;
  const from = { x: p.x, y: p.y };
  const dx = p.x - pl.x, dy = p.y - pl.y, d = Math.hypot(dx, dy) || 1;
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
  if (c.rep[pl.faction] >= TUNE.hostileRep) {
    c.lastPlanet = pl.id;
    p.shield = p.maxShield;
    // settle into a parking orbit at the current altitude while the crew chats
    const alt = Math.max(260, Math.min(500, Math.hypot(p.x - pl.x, p.y - pl.y) - pl.radius));
    parkInOrbit(w, p, pl, p.x - pl.x, p.y - pl.y, alt);
    emit(w, { type: 'save' });
  }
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

// ---------------------------------------------------------------- dialogs

function speakerFor(w, f, seedKey) {
  const names = NPC_NAMES[f];
  let h = 0;
  for (const ch of String(seedKey)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { faction: f, name: names[h % names.length], v: h % 3 };
}

function talk(w, pl, mood, text, options, extra = {}) {
  return { id: extra.id || 'talk', kind: 'talk', title: `${pl.name}  ·  ${FACTIONS[pl.faction].name}`, speaker: { ...speakerFor(w, pl.faction, pl.id), mood }, text, options, planet: pl.id, ...extra };
}

const GREET = {
  men: {
    HOSTILE: 'Unauthorised vessel. You are 100% not welcome here. It is our destiny to tell you this.',
    WARY: 'State your business. Briefly. We are very busy fulfilling our destiny.',
    NEUTRAL: 'Welcome to {p}. Please keep your ship tidy and your destiny modest.',
    FRIENDLY: 'Ah, the helpful crew! Welcome back to {p}. Discounts are, statistically, likely.',
    ALLIED: 'Heroes of {p}! Together we shall rule the galaxia. It is OUR destiny. Mostly ours. But you can watch.',
  },
  plush: {
    HOSTILE: 'NO HUGS FOR YOU. Go away, meanies!',
    WARY: 'Hmmmm. You look suspicious. Are you here to be cute, or to cause trouble?',
    NEUTRAL: 'Hiiii! Welcome to {p}! Everything here is soft. EVERYTHING.',
    FRIENDLY: 'Yay, our friends are back! Group hug! (The ship counts too.)',
    ALLIED: 'BEST FRIENDS FOREVER! Soon the whole galaxia will be fluffy. Nobody can resist!',
  },
  fantasy: {
    HOSTILE: 'Begone, villains! The Coalition of Elves, Dwarves and Orcs does not trade with tyrants!',
    WARY: 'Halt, traveler. The orcs say you smell of trouble. The dwarves say you smell of engine grease.',
    NEUTRAL: 'Well met! {p} welcomes all free folk. Mind the dragon. (There is no dragon. Probably.)',
    FRIENDLY: 'Friends of the Coalition! The elves have written a song about you. It is nine hours long.',
    ALLIED: 'Champions of the free! Today we feast. Tomorrow we beat up the power hungry. Then we feast again.',
  },
  pirates: {
    HOSTILE: 'Gimme gold. All of it. Or get lost!',
    WARY: 'Gimme gold... or buy something. Buying is also gold.',
    NEUTRAL: "Arr. Scallywag Rock's open. Don't touch the treasure.",
    FRIENDLY: "Arr, it's our favourite scoundrels! First round of grog-flavoured juice is on the house.",
    ALLIED: "Captain on deck! One more big score and you'll be Pirate King, you will.",
  },
};

const CHAT = {
  men: [
    'Our shields are tuned to ENERGY. Plasma just tickles. Not that you would ever shoot at us... right?',
    'Fun fact: the Disintegration Ray was invented by accident while making toast.',
    'The Plushies say they come in peace. They also said that before they covered Vulpina in glitter.',
    'Navigation tip: the dashed line shows where gravity will take you. Give RADAR more power to see further ahead.',
  ],
  plush: [
    'Our shields are KINETIC fluff. Missiles go boing! But zappy energy stuff makes our stuffing itchy.',
    'We may have gone a teeny bit too far when we hugged that moon. It is a different shape now.',
    'Nanotech beams are just very tiny hugs for your hull. They also turn off the other guy\'s engines!',
    'Engineer tip: match your shield colour to what is hitting you. Blue for zaps, orange for booms!',
  ],
  fantasy: [
    'Dwarven shields are KINETIC. Good against a thrown hammer. Bad against wizard zaps. I mean plasma.',
    'The orcs wanted to name the fleet "SMASH". The elves wanted "Whisper of the Evening Star". We are still voting.',
    'A proper ram needs speed, a pointy nose, and a helmsman who is not afraid. Yelling helps.',
    'Hit an engine and a ship cannot fly. Hit the helm and it cannot turn. Gunners can pick a station to target!',
  ],
  pirates: [
    'Gimme gold. ...What? That IS my advice.',
    'Decoys! Toss one out and missiles chase it like seagulls chase chips.',
    'If someone hails ye demanding gold, tell him his shoe is untied. Works more often than ye would think.',
    'The warp drive needs a full charge and one energy cell. More ENGINE power charges it faster.',
  ],
};

export function planetDialog(w, pl) {
  const c = w.c, f = pl.faction;
  const tier = repTier(c.rep[f]);
  const greet = GREET[f][tier].replace('{p}', pl.name);
  if (tier === 'HOSTILE') {
    const fine = 80;
    return talk(w, pl, 'angry', greet, [
      { label: f === 'pirates' ? 'Pay a bribe' : 'Pay a fine and apologise', sub: `${fine} gold`, disabled: c.gold < fine, act: () => { c.gold -= fine; c.rep[f] = TUNE.hostileRep + 8; emit(w, { type: 'ui', name: 'coin' }); hail(w); } },
      { label: 'Leave quickly', act: () => { w.dialog = null; } },
    ]);
  }
  const q = c.quest;
  const opts = [
    { label: q ? 'Missions (one in progress)' : 'Missions', sub: 'earn gold and friends', act: () => { w.dialog = missionsDialog(w, pl); } },
    { label: 'Stores', sub: 'repairs, rations, ammo', act: () => { w.dialog = storesDialog(w, pl); } },
    { label: 'Weapon stations', sub: 'buy and equip weapons', act: () => { w.dialog = slotsDialog(w, pl); } },
    { label: 'Upgrades', sub: 'hull, shields, engines, reactor', act: () => { w.dialog = upgradesDialog(w, pl); } },
    { label: 'Shipyard', sub: 'change ship', act: () => { w.dialog = hullsDialog(w, pl); } },
    { label: 'Chat', act: () => { const line = w.rng.pick(CHAT[f]); w.dialog = talk(w, pl, 'happy', line, [{ label: 'Interesting!', act: () => { w.dialog = planetDialog(w, pl); } }]); } },
    { label: 'Launch', act: () => { w.dialog = null; emit(w, { type: 'save' }); } },
  ];
  return talk(w, pl, tier === 'WARY' ? 'neutral' : 'happy', greet, opts, { id: 'planet', back: opts.length - 1 });
}

function missionsDialog(w, pl) {
  const c = w.c;
  const back = { label: 'Back', act: () => { w.dialog = planetDialog(w, pl); } };
  if (c.quest) {
    const q = c.quest;
    return talk(w, pl, 'neutral', `You are already on a mission: "${q.title}". ${q.brief}`, [
      back,
      { label: 'Abandon that mission', sub: 'no reward', act: () => { abandonQuest(w); w.dialog = missionsDialog(w, pl); } },
    ], { id: 'missions', back: 0 });
  }
  const offers = c.offers[pl.id] || genOffers(w, pl);
  const opts = offers.map((q) => ({
    label: (q.type === 'final' ? '★ ' : '') + q.title, sub: `${q.gold} gold`,
    act: () => {
      w.dialog = talk(w, pl, 'neutral', q.brief, [
        { label: 'Accept mission', sub: `${q.gold} gold`, act: () => { c.quest = q; c.offers[pl.id] = offers.filter((k) => k !== q); emit(w, { type: 'ui', name: 'accept' }); say(w, `New mission: ${q.goal}`, 'quest'); w.dialog = planetDialog(w, pl); } },
        { label: 'Not right now', act: () => { w.dialog = missionsDialog(w, pl); } },
      ], { id: 'brief', back: 1 });
    },
  }));
  opts.push(back);
  const need = TUNE.finalQuests - c.doneBy[pl.faction];
  const hint = c.won ? '' : need > 0 || c.rep[pl.faction] < TUNE.alliedRep
    ? ` (Become ALLIED and finish ${Math.max(need, 1)} more mission${Math.max(need, 1) > 1 ? 's' : ''} for us to unlock the final battle.)`
    : '';
  return talk(w, pl, 'happy', `Here is what needs doing, level ${questLevel(c)} trouble.${hint}`, opts, { id: 'missions', back: opts.length - 1 });
}

function abandonQuest(w) {
  const q = w.c.quest;
  if (!q) return;
  for (const s of w.ships) if (s.questId === q.id) s.gone = true;
  w.c.quest = null;
}

function buy(w, cost, fn) {
  const c = w.c;
  if (c.gold < cost) { emit(w, { type: 'ui', name: 'deny' }); return false; }
  c.gold -= cost; fn();
  emit(w, { type: 'ui', name: 'coin' });
  return true;
}

function storesDialog(w, pl) {
  const c = w.c, p = w.player, f = pl.faction;
  const re = () => { w.dialog = storesDialog(w, pl); };
  const missing = Math.ceil(p.maxHp - p.hp);
  const repairCost = c.rep[f] >= TUNE.alliedRep ? 0 : price(c, f, Math.ceil(missing / 2));
  const rP = price(c, f, 5), cP = price(c, f, 15), mP = price(c, f, AMMO.missile.price), dP = price(c, f, AMMO.decoy.price);
  const hasW = (id) => c.slots.includes(id) || c.locker.includes(id);
  const opts = [
    { label: `Repair hull (${Math.ceil(p.hp)}/${p.maxHp})`, sub: missing <= 0 ? 'all good' : `${repairCost} gold`, disabled: missing <= 0 || c.gold < repairCost, act: () => { buy(w, repairCost, () => { p.hp = p.maxHp; for (const st of p.stations) { st.integ = 100; st.offline = false; } }); re(); } },
    { label: `Rations (${c.rations}/${rationCap(c)})`, sub: `${rP} gold`, disabled: c.rations >= rationCap(c) || c.gold < rP, act: () => { buy(w, rP, () => c.rations++); re(); } },
    { label: `Energy cell (${c.cells}/${cellCap(c)})`, sub: `${cP} gold`, disabled: c.cells >= cellCap(c) || c.gold < cP, act: () => { buy(w, cP, () => c.cells++); re(); } },
    { label: `Missile (${c.ammo.missile}/${AMMO.missile.cap})`, sub: hasW('missile') ? `${mP} gold` : 'needs launcher', disabled: !hasW('missile') || c.ammo.missile >= AMMO.missile.cap || c.gold < mP, act: () => { buy(w, mP, () => c.ammo.missile++); re(); } },
    { label: `Decoy (${c.ammo.decoy}/${AMMO.decoy.cap})`, sub: hasW('decoy') ? `${dP} gold` : 'needs launcher', disabled: !hasW('decoy') || c.ammo.decoy >= AMMO.decoy.cap || c.gold < dP, act: () => { buy(w, dP, () => c.ammo.decoy++); re(); } },
    { label: 'Back', act: () => { w.dialog = planetDialog(w, pl); } },
  ];
  return talk(w, pl, 'happy', 'Rations feed the repair crew. Energy cells power the warp drive and emergency recharges. Stock up!', opts, { id: 'stores', back: opts.length - 1 });
}

function upgradesDialog(w, pl) {
  const c = w.c, f = pl.faction;
  const opts = Object.entries(UPGRADES).map(([k, u]) => {
    const lv = c.up[k];
    const max = lv >= u.prices.length;
    const cost = max ? 0 : price(c, f, u.prices[lv]);
    return {
      label: `${u.name}  ${'●'.repeat(lv)}${'○'.repeat(u.prices.length - lv)}`, sub: max ? 'MAXED' : `${cost} gold`, hint: u.desc,
      disabled: max || c.gold < cost,
      act: () => { buy(w, cost, () => { c.up[k]++; const p = w.player; const hpFrac = p.hp / p.maxHp; refreshStats(p); p.hp = p.maxHp * hpFrac; }); w.dialog = upgradesDialog(w, pl); },
    };
  });
  opts.push({ label: 'Back', act: () => { w.dialog = planetDialog(w, pl); } });
  return talk(w, pl, 'happy', 'Upgrades stay with you even if you change ships.', opts, { id: 'upgrades', back: opts.length - 1 });
}

function syncSlots(w) {
  const c = w.c, p = w.player;
  p.slots.forEach((sl, i) => { sl.weapon = c.slots[i] || null; sl.cd = 0; });
}

function slotsDialog(w, pl) {
  const c = w.c;
  const opts = c.slots.map((id, i) => ({
    label: `Station ${i + 1}: ${id ? WEAPONS[id].name : '(empty)'}`, sub: 'change',
    act: () => { w.dialog = slotPickDialog(w, pl, i); },
  }));
  opts.push({ label: 'Back', act: () => { w.dialog = planetDialog(w, pl); } });
  return talk(w, pl, 'neutral', 'Pick a weapon station to equip. The weapons officer switches between stations with LB and RB.', opts, { id: 'slots', back: opts.length - 1 });
}

function slotPickDialog(w, pl, i) {
  const c = w.c, f = pl.faction;
  const cur = c.slots[i];
  const done = () => { syncSlots(w); w.dialog = slotsDialog(w, pl); };
  const opts = [];
  for (const wd of Object.values(WEAPONS)) {
    if (wd.id === cur) continue;
    if (wd.id === 'ram' && !HULLS[c.hull].ram) continue;
    if (c.slots.includes(wd.id) && wd.id !== cur) continue; // one of each is plenty
    const owned = c.locker.includes(wd.id);
    const cost = owned ? 0 : price(c, f, wd.price);
    opts.push({
      label: wd.name, sub: owned ? 'owned' : `${cost} gold`, hint: wd.desc, disabled: c.gold < cost,
      act: () => {
        if (!buy(w, cost, () => {})) return;
        if (owned) c.locker.splice(c.locker.indexOf(wd.id), 1);
        if (cur) c.locker.push(cur);
        c.slots[i] = wd.id;
        if (wd.ammo && !owned) c.ammo[wd.ammo] = Math.max(c.ammo[wd.ammo], wd.ammo === 'missile' ? 8 : 6);
        done();
      },
    });
  }
  if (cur) opts.push({ label: 'Remove (store in locker)', act: () => { c.locker.push(cur); c.slots[i] = null; done(); } });
  opts.push({ label: 'Back', act: () => { w.dialog = slotsDialog(w, pl); } });
  return talk(w, pl, 'neutral', `Station ${i + 1} currently holds: ${cur ? WEAPONS[cur].name : 'nothing'}.`, opts, { id: 'slotpick', back: opts.length - 1 });
}

function hullsDialog(w, pl) {
  const c = w.c, f = pl.faction;
  const opts = Object.values(HULLS).filter((h) => h.playable).map((h) => {
    const owned = c.hullsOwned.includes(h.id);
    const cost = owned ? 0 : price(c, f, h.price);
    const cur = c.hull === h.id;
    return {
      label: h.name, sub: cur ? 'flying it now' : owned ? 'owned: switch' : `${cost} gold`, hint: `${h.desc}  Hull ${h.hp} · Shields ${h.shield} · ${h.mounts.length} stations`,
      disabled: cur || c.gold < cost,
      act: () => {
        if (!buy(w, cost, () => {})) return;
        if (!owned) c.hullsOwned.push(h.id);
        const all = c.slots.filter(Boolean);
        c.hull = h.id;
        c.slots = h.mounts.map(() => null);
        let k = 0;
        for (const id of all) {
          if (id === 'ram' && !h.ram) { c.locker.push(id); continue; }
          if (k < c.slots.length) c.slots[k++] = id; else c.locker.push(id);
        }
        makePlayerShip(w, pl);
        w.dialog = hullsDialog(w, pl);
      },
    };
  });
  opts.push({ label: 'Back', act: () => { w.dialog = planetDialog(w, pl); } });
  return talk(w, pl, 'happy', 'Each ship is painted in your colours. Your upgrades and weapons move over for free.', opts, { id: 'hulls', back: opts.length - 1 });
}

function victoryDialog(w, q) {
  const f = q.giver;
  const END = {
    men: 'The dreadnought is space dust. The Men now rule the galaxia, exactly as their destiny (and your gunner) foretold. They have already scheduled 400 meetings about it.',
    plush: 'The dreadnought is confetti. The Plushies declare a galaxia-wide Hug Day, forever. Resistance was adorable, but futile.',
    fantasy: 'The dreadnought is firewood. The Coalition declares the galaxia FREE! The feast lasts eleven days. The elvish song about you lasts twelve.',
    pirates: 'The dreadnought is scrap and you are the PIRATE KING. All the gold in the galaxia is now, technically, yours. Gimme gold indeed.',
  };
  const c = w.c;
  const mins = Math.round(c.time / 60);
  return {
    id: 'victory', kind: 'talk', big: true, title: `VICTORY FOR ${FACTIONS[f].name.toUpperCase()}!`,
    speaker: { ...speakerFor(w, f, 'win'), mood: 'happy' },
    text: `${END[f]}\n\nMissions: ${c.questsDone}   Ships defeated: ${c.kills}   Tow trucks: ${c.deaths}   Time: ${mins} min`,
    options: [
      { label: 'Keep flying', act: () => { w.dialog = null; } },
      { label: 'Start a new crew', act: () => { w.dialog = null; emit(w, { type: 'newGame' }); } },
    ],
  };
}

// ---------------------------------------------------------------- encounters

function encounterNode(w, f, name, mood, title, text, options) {
  return { id: 'enc', kind: 'talk', incoming: true, title, speaker: { faction: f, name, mood, v: w.rng.int(0, 2) }, text, options };
}

function startEncounter(w) {
  const c = w.c, p = w.player, rng = w.rng;
  const lvl = Math.max(1, questLevel(c) - 1);
  const dir = Math.atan2(p.vy, p.vx) + rng.range(-0.6, 0.6);
  const sx = p.x + Math.cos(dir) * 800 + p.vx * 1.5, sy = p.y + Math.sin(dir) * 800 + p.vy * 1.5;
  const kinds = [];
  if (c.rep.pirates < 20) kinds.push('shakedown', 'shakedown');
  if (c.rep.men > TUNE.hostileRep && c.rep.men < TUNE.alliedRep) kinds.push('customs');
  if (c.rep.plush > TUNE.hostileRep) kinds.push('hugtax');
  if (c.rep.fantasy > TUNE.hostileRep) kinds.push('bard');
  if (c.origin === 'pirates') kinds.push('hunters', 'hunters');
  if (!kinds.length) kinds.push('shakedown');
  const kind = rng.pick(kinds);
  c.encSeen++;
  const group = (types, f) => spawnGroup(w, types, f, 'N', sx, sy, lvl, { tag: 'enc', mode: 'follow' }, 160);
  const leave = (ships) => { for (const s of ships) { s.ai.mode = 'leave'; } w.dialog = null; };
  const attack = (ships) => { for (const s of ships) { s.team = 'E'; s.provoked = true; s.ai.mode = 'patrol'; s.ai.home = () => w.player; } w.dialog = null; emit(w, { type: 'ui', name: 'alarm' }); };
  emit(w, { type: 'ui', name: 'transmission' });

  if (kind === 'shakedown') {
    const ships = group(squad(lvl), 'pirates');
    const name = rng.pick(PIRATE_NAMES);
    const toll = 20 + 10 * (lvl - 1);
    w.dialog = encounterNode(w, 'pirates', name, 'angry', 'INCOMING TRANSMISSION', 'Gimme gold.', [
      { label: `Give him ${toll} gold`, disabled: c.gold < toll, act: () => { c.gold -= toll; addRep(w, 'pirates', 3); say(w, `${name}: "Pleasure doing business."`, 'info'); leave(ships); } },
      { label: 'Say no', act: () => { say(w, `${name}: "Then we take it!"`, 'warn'); attack(ships); } },
      {
        label: 'Tell him his shoe is untied and run', act: () => {
          if (rng.chance(0.6)) {
            for (const s of ships) { s.stun = 7; }
            say(w, `${name}: "My shoe? Where?!"  ...RUN!`, 'good');
            attack(ships);
          } else { say(w, `${name}: "I am wearing BOOTS. Get them!"`, 'warn'); for (const s of ships) s.dmgMul *= 1.15; attack(ships); }
        },
      },
    ]);
  } else if (kind === 'customs') {
    const ships = group(squad(lvl), 'men');
    const name = rng.pick(NPC_NAMES.men);
    const fee = 15 + 5 * lvl;
    w.dialog = encounterNode(w, 'men', name, 'neutral', 'INCOMING TRANSMISSION', `Routine inspection. You are parked in space without a permit. The space-parking fee is ${fee} gold.`, [
      { label: `Pay the ${fee} gold fee`, disabled: c.gold < fee, act: () => { c.gold -= fee; addRep(w, 'men', 4); say(w, `${name}: "Thank you for your compliance."`, 'info'); leave(ships); } },
      { label: 'Compliment his very official hat', act: () => { if (rng.chance(0.65)) { addRep(w, 'men', 2); say(w, `${name}: "It IS a good hat. Move along."`, 'good'); leave(ships); } else { say(w, `${name}: "Flattery is a Class 2 offence."`, 'warn'); addRep(w, 'men', -4); attack(ships); } } },
      { label: 'Refuse and fly off', act: () => { addRep(w, 'men', -6); if (c.rep.men < 0) { say(w, `${name}: "Then you leave us no choice."`, 'warn'); attack(ships); } else { say(w, `${name}: "This is going in my report."`, 'info'); leave(ships); } } },
    ]);
  } else if (kind === 'hugtax') {
    const ships = group(squad(lvl), 'plush');
    const name = rng.pick(NPC_NAMES.plush);
    w.dialog = encounterNode(w, 'plush', name, 'happy', 'INCOMING TRANSMISSION', 'HUG TAX! You owe us one (1) hug. Or 2 rations. We are VERY hungry and VERY cuddly.', [
      { label: 'Give them 2 rations', disabled: c.rations < 2, act: () => { c.rations -= 2; addRep(w, 'plush', 5); say(w, `${name}: "Snacks! You are our favourite!"`, 'good'); leave(ships); } },
      { label: 'Send a hug over the radio', act: () => { if (rng.chance(0.7)) { addRep(w, 'plush', 2); say(w, `${name}: "Awwww! Hug received."`, 'good'); } else { say(w, `${name}: "That hug was TOO GOOD. We must hug your ship!"`, 'warn'); p.vx += rng.range(-160, 160); p.vy += rng.range(-160, 160); const st = p.stations[0]; st.integ = 0; st.offline = true; } leave(ships); } },
      { label: 'No hugs. We are busy', act: () => { addRep(w, 'plush', -5); say(w, `${name}: "Then have some GLITTER!" (Radar jammed!)`, 'warn'); p.power.radar = 0; leave(ships); } },
    ]);
  } else if (kind === 'bard') {
    const ships = group(squad(lvl), 'fantasy');
    const name = rng.pick(NPC_NAMES.fantasy);
    w.dialog = encounterNode(w, 'fantasy', name, 'happy', 'INCOMING TRANSMISSION', 'Hail, travelers! Wouldst thou hear the Ballad of the Brave Little Asteroid? It has only two hundred verses.', [
      { label: 'Listen politely to all of it', act: () => { addRep(w, 'fantasy', 5); c.gold += 12; say(w, `${name}: "Such a fine audience! Take these 12 gold."`, 'good'); leave(ships); } },
      { label: 'Tip the bard 10 gold and wave', disabled: c.gold < 10, act: () => { c.gold -= 10; addRep(w, 'fantasy', 3); say(w, `${name}: "Generous! Fare thee well."`, 'good'); leave(ships); } },
      { label: 'Shout "LOOK, A DRAGON!" and fly away', act: () => { if (rng.chance(0.5)) { say(w, `${name}: "A dragon?! Where? WHERE?"`, 'good'); } else { addRep(w, 'fantasy', -4); say(w, `${name}: "There is no dragon. The orcs are very disappointed in you."`, 'warn'); } leave(ships); } },
    ]);
  } else {
    const f = rng.pick(WAR_FACTIONS.filter((k) => c.rep[k] < 20).length ? WAR_FACTIONS.filter((k) => c.rep[k] < 20) : WAR_FACTIONS);
    const ships = group(squad(lvl), f);
    const name = rng.pick(NPC_NAMES[f]);
    const fine = 30 + 10 * lvl;
    w.dialog = encounterNode(w, f, name, 'angry', 'INCOMING TRANSMISSION', `Pirates! By order of ${FACTIONS[f].name}, hand over ${fine} gold in fines for being so... piratey.`, [
      { label: `Pay the ${fine} gold fine`, disabled: c.gold < fine, act: () => { c.gold -= fine; addRep(w, f, 5); say(w, `${name}: "Crime does not pay. You do."`, 'info'); leave(ships); } },
      { label: 'Say no', act: () => { addRep(w, f, -3); say(w, `${name}: "Open fire!"`, 'warn'); attack(ships); } },
      { label: 'Point behind them: "Three-headed space monkey!"', act: () => { if (rng.chance(0.55)) { for (const s of ships) s.stun = 7; say(w, `${name}: "Where?! I love those!"  ...RUN!`, 'good'); } else say(w, `${name}: "Nice try. Open fire!"`, 'warn'); attack(ships); } },
    ]);
  }
}

// ---------------------------------------------------------------- save / load

export function serialize(c) {
  const q = c.quest ? { ...c.quest, state: 'travel', wave: 0 } : null;
  return JSON.stringify({ ...c, quest: q, offers: {} });
}

export function deserialize(str) {
  try {
    const c = JSON.parse(str);
    if (!c || c.v !== 1 || !ORIGINS[c.origin] || !HULLS[c.hull]) return null;
    return c;
  } catch { return null; }
}
