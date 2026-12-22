// The v1 quests (raid, recon, battle, delivery, bounty, final) on the v2 archetypes, so the game stays playable
// until the mission framework lands in phase 3, which deletes this file. campaign.js owns settlement and the
// save; this file builds offers, spawns the fights and reports when a quest is done. It never imports campaign.js.
import { TAU } from './util.js';
import { FACTIONS, WAR_FACTIONS } from './data.js';
import { CARGO, PIRATE_NAMES, NPC_NAMES, tierOfRep } from './campdata.js';
import { HULLS, CLASS } from './hulldata.js';
import { MT } from './missiondata.js';
import { emit, say, radarPips } from './core.js';
import { planetById } from './world.js';
import { spawnShip, spawnGroup, buildSquad } from './enemies.js';
import { setMode } from './ai.js';
import { safeOffset } from './spawns.js';

export const QUEST_TYPES = ['raid', 'recon', 'battle', 'delivery', 'bounty', 'final'];
const REWARD = { raid: 80, recon: 70, battle: 95, delivery: 55, bounty: 90, final: 400 };
const SHINE = { raid: ['weapons', 'helm'], recon: ['eng', 'helm'], battle: ['weapons', 'eng'], delivery: ['helm'], bounty: ['weapons'], final: ['helm', 'weapons', 'eng'] };

// The v1 squad rows on v2 archetypes (the std shape of 30 1.12, with fleet substitutions).
export const squad = (L, faction) => (L < 1 ? [] : buildSquad('std', L, faction));

// What settlement needs to know about a quest type (stands in for a mission template).
export const questTemplate = (q) => ({ repGiver: 1, repTarget: q.type === 'delivery' ? 0 : 1, shine: SHINE[q.type], deliver: q.type === 'delivery' });

const qid = (q) => `quest:${q.id}`;

// ---------------------------------------------------------------- offers

// Never against the giver, and never against the crew's ally.
function pickTarget(w, type, giver, ally) {
  if ((type === 'bounty' || type === 'delivery') && giver !== 'pirates' && ally !== 'pirates') return 'pirates';
  const pool = WAR_FACTIONS.filter((f) => f !== giver && f !== ally);
  return w.rng.pick(pool.length ? pool : WAR_FACTIONS.filter((f) => f !== giver));
}

export function mkQuest(w, type, pl, level, o = {}) {
  const c = w.c, rng = w.rng, giver = pl.faction;
  const target = o.target || pickTarget(w, type, giver, c ? c.ally : null);
  const tp = rng.pick(w.planets.filter((p) => p.faction === target));
  const ang = rng.range(0, TAU);
  const q = {
    id: o.id ?? (c ? c.qid++ : 1), type, giver, giverPlanet: pl.id, target, level, state: 'travel', wave: 0,
    gold: Math.round(REWARD[type] * (1 + 0.2 * (level - 1))), bonusGold: 0, story: type === 'final' ? 3 : 0, locked: false,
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
    const ok = w.planets.filter((p) => p.id !== pl.id && p.faction !== 'pirates' && (!c || p.faction === c.ally || tierOfRep(c.rep[p.faction]) !== 'HOSTILE'));
    const dp = rng.pick(ok.length ? ok : w.planets.filter((p) => p.id !== pl.id));
    q.dest = dp.id; q.cargo = rng.pick(CARGO);
    q.title = `Delivery: ${dp.name}`;
    q.brief = `Carry ${q.cargo} to ${dp.name} and hail the planet when you arrive. The cargo is too fragile for warp, so you will have to fly it there. Raiders have been sniffing around the cargo lanes.`;
    q.goal = `Deliver ${q.cargo} to ${dp.name}`;
  } else if (type === 'bounty') {
    if (target !== 'pirates') {
      Object.assign(q, { anchor: tp.id, ...safeOffset(w, tp, 1700) });
      q.captain = rng.pick(NPC_NAMES[target]);
      q.title = `Grudge match: ${q.captain}`;
      q.brief = `${q.captain} of the ${F} called our captain a "space potato". Find them near ${tp.name} and settle it.`;
    } else {
      const rock = planetById(w, 'scallywag');
      Object.assign(q, { anchor: rock.id, ...safeOffset(w, rock, 1700) });
      q.captain = rng.pick(PIRATE_NAMES);
      q.title = `Bounty: ${q.captain}`;
      q.brief = `The pirate ${q.captain} has been stealing desserts across the galaxia. Hunt them down near ${rock.name}.`;
    }
    q.goal = `Defeat ${q.captain}`;
  } else if (type === 'final') {
    Object.assign(q, { anchor: tp.id, ...safeOffset(w, tp, 1900) });
    q.title = `FINAL BATTLE: the ${F} flagship`;
    q.brief = `This is it. The ${F} flagship is at ${tp.name}. Destroy it and the galaxia belongs to ${FACTIONS[giver].name}. Bring snacks.`;
    q.goal = `Destroy the ${F} flagship`;
  }
  return q;
}

// Three offers (a gentle delivery first for a brand new crew), plus the final battle when the campaign says so.
export function genOffers(w, pl, level, finalTarget = null) {
  const c = w.c, rng = w.rng;
  let pool = pl.faction === 'pirates' ? ['raid', 'raid', 'bounty', 'delivery'] : ['raid', 'recon', 'battle', 'delivery', 'bounty'];
  if (c.missionsDone < 2) pool = pool.filter((t) => t !== 'bounty');
  const picks = [];
  if (c.missionsDone === 0 && pool.includes('delivery')) { picks.push('delivery'); pool.splice(pool.indexOf('delivery'), 1); }
  while (picks.length < 3 && pool.length) picks.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
  const offers = picks.map((t) => mkQuest(w, t, pl, level));
  if (finalTarget) offers.unshift(mkQuest(w, 'final', pl, Math.max(level, 5), { target: finalTarget }));
  return offers;
}

// ---------------------------------------------------------------- where it is

// The quest's current point (the planet for a delivery, the next post for a recon). out is optional for the
// v1 HUD; sim code passes one.
export function questPoint(w, q, out = {}) {
  if (!q) return null;
  if (q.type === 'delivery') {
    const d = planetById(w, q.dest);
    out.x = d.x; out.y = d.y;
    return out;
  }
  const a = planetById(w, q.anchor);
  if (q.type === 'recon') {
    let b = null;
    for (const k of q.beacons) if (!k.done) { b = k; break; }
    out.x = a.x + (b ? b.ox : 0); out.y = a.y + (b ? b.oy : 0);
    return out;
  }
  out.x = a.x + q.ox; out.y = a.y + q.oy;
  return out;
}

// A live point per quest object, kept current by updateQuest: quest ships circle it (D16, ai.home).
const LIVE = new WeakMap();
export function livePoint(w, q) {
  let p = LIVE.get(q);
  if (!p) LIVE.set(q, (p = { x: 0, y: 0 }));
  return questPoint(w, q, p);
}

// ---------------------------------------------------------------- the fights

// The level a quest spawns at: frozen in the offer, capped by the hull being flown (missions 1.1, hangar rule).
function spawnLevel(w, q) {
  const cap = CLASS.levelCap[HULLS[w.c.hull].cls - 1];
  return q.type === 'final' ? q.level : Math.min(q.level, cap);
}

function startQuestFight(w, q) {
  const p = w.player, pt = livePoint(w, q), L = spawnLevel(w, q);
  const ex = { missionId: qid(q), group: qid(q), mode: 'patrol', home: pt, homeR: 420 };
  q.state = 'active';
  const dx = pt.x - p.x, dy = pt.y - p.y, d = Math.hypot(dx, dy) || 1;
  if (q.type === 'raid') {
    spawnGroup(w, ['freighter', 'freighter'], q.target, 'E', pt.x, pt.y, L, { ...ex, tag: 'obj', homeR: 300 }, 200);
    spawnGroup(w, squad(L, q.target), q.target, 'E', pt.x, pt.y, L, ex, 380);
    say(w, 'Convoy sighted! Take out the freighters.', 'quest');
  } else if (q.type === 'battle') {
    spawnGroup(w, [...squad(L + 1, q.target), 'scout'], q.target, 'E', pt.x + (dx / d) * 500, pt.y + (dy / d) * 500, L, ex, 300);
    spawnGroup(w, L > 1 ? squad(L - 1, q.giver) : ['scout'], q.giver, 'P', pt.x - (dx / d) * 300, pt.y - (dy / d) * 300, L + 1, { ...ex, dmgMul: 1.3 }, 220);
    say(w, 'The fleets are engaging! Destroy every enemy ship.', 'quest');
  } else if (q.type === 'bounty') {
    spawnShip(w, 'frigate', q.target, 'E', pt.x, pt.y, L, { ...ex, boss: true, name: q.captain });
    spawnGroup(w, squad(L - 2, q.target), q.target, 'E', pt.x, pt.y, L, ex, 320);
    say(w, `${q.captain}: "You'll never take my desserts!"`, 'quest');
  } else if (q.type === 'final') {
    const k = MT.finaleClass[HULLS[w.c.hull].cls - 1];
    const fx = pt.x + (dx / d) * 500, fy = pt.y + (dy / d) * 500, scale = { hpMul: k, shieldMul: k, dmgMul: k };
    spawnShip(w, 'flagship', q.target, 'E', fx, fy, L, { ...ex, ...scale, tag: 'obj', name: `${FACTIONS[q.target].short} Flagship` });
    spawnGroup(w, ['frigate', 'fighter', 'scout'], q.target, 'E', fx, fy, L, { ...ex, ...scale }, 420);
    spawnGroup(w, ['frigate', 'fighter', 'fighter', 'scout'], q.giver, 'P', pt.x - (dx / d) * 300, pt.y - (dy / d) * 300, Math.min(8, L + 1), { ...ex, dmgMul: 1.3, hpMul: 1.5 }, 260);
    say(w, 'FLAGSHIP AHEAD! All hands to stations!', 'quest');
  }
  emit(w, { type: 'ui', name: 'alarm' });
}

// Alive ships of this quest that still have to go: the freighters / flagship, or every hostile.
function questLeft(w, q) {
  const id = qid(q), objOnly = q.type === 'raid' || q.type === 'final';
  let n = 0;
  for (const s of w.ships) if (s.alive && s.missionId === id && (objOnly ? s.tag === 'obj' : s.team === 'E')) n++;
  return n;
}

const CHECK = new WeakMap(); // quest -> seconds until the next "anyone left?" count

// One tick of the held quest. Returns true the tick it is complete (campaign settles it).
export function updateQuest(w, dt) {
  const c = w.c, q = c.quest, p = w.player;
  if (!q || !p || !p.alive) return false;
  const pt = livePoint(w, q);
  const d = Math.hypot(pt.x - p.x, pt.y - p.y);
  if (q.type === 'recon') {
    let b = null, left = 0;
    for (const k of q.beacons) if (!k.done) { left++; if (!b) b = k; }
    if (!b) return true;
    q.scanning = false;
    if (d < 330) {
      const radar = radarPips(p);
      if (radar >= 2) {
        q.scanning = true;
        b.prog = (b.prog || 0) + (dt * radar) / 8;
        if (b.prog >= 1) {
          b.done = true; q.wave++; left--;
          emit(w, { type: 'ui', name: 'scan' });
          if (left) {
            say(w, `Post scanned! ${left} to go. Uh oh, they noticed...`, 'quest');
            const a = w.rng.range(0, TAU), L = Math.max(1, spawnLevel(w, q) - 1);
            spawnGroup(w, squad(L, q.target), q.target, 'E', p.x + Math.cos(a) * 1100, p.y + Math.sin(a) * 1100, spawnLevel(w, q),
              { missionId: qid(q), group: qid(q), mode: 'patrol', home: p, homeR: 400 });
          } else return true;
        }
      } else if (!q.warnT || w.t - q.warnT > 6) {
        q.warnT = w.t;
        say(w, 'Radar too weak to scan. ENGINEER: give RADAR 2 or more!', 'warn', 'eng');
      }
    }
    return false;
  }
  if (q.type === 'delivery') {
    // one ambush on the way
    if (!q.wave && d < 5200 && d > 2200) {
      for (const s of w.ships) if (s.alive && s.team === 'E' && Math.hypot(s.x - p.x, s.y - p.y) < 2500) return false;
      q.wave = 1;
      const a = Math.atan2(pt.y - p.y, pt.x - p.x) + w.rng.range(-0.5, 0.5), L = spawnLevel(w, q);
      spawnGroup(w, squad(L, q.target), q.target, 'E', p.x + Math.cos(a) * 1300, p.y + Math.sin(a) * 1300, L,
        { missionId: qid(q), group: qid(q), tag: 'ambush', mode: 'patrol', home: p, homeR: 400 });
      say(w, `Raiders! They want ${q.cargo}!`, 'warn');
      emit(w, { type: 'ui', name: 'alarm' });
    }
    return false;
  }
  if (q.state === 'travel') {
    if (d < 1300) startQuestFight(w, q);
    return false;
  }
  const t = (CHECK.get(q) || 0) - dt;
  if (t > 0) { CHECK.set(q, t); return false; }
  CHECK.set(q, 0.25);
  q.left = questLeft(w, q);
  return q.left === 0;
}

// The quest's ships give up and fly home (completion).
export function releaseQuestShips(w, q) {
  const id = qid(q);
  for (const s of w.ships) {
    if (s.missionId !== id || !s.alive) continue;
    if (s.team === 'E') s.team = 'N';
    s.missionId = null;
    if (s.ai) setMode(w, s, 'leave');
  }
}

// Abandoned: its ships vanish.
export function dropQuestShips(w, q) {
  const id = qid(q);
  for (const s of w.ships) if (s.missionId === id) s.gone = true;
}

// After a wipe-out (the tow): back to travelling, and one notch easier (v1 rubber band). Returns true if eased.
export function questRespawn(q) {
  q.state = 'travel'; q.wave = 0;
  if (q.beacons) for (const b of q.beacons) b.prog = 0;
  const floor = q.type === 'final' ? 3 : 1;
  if (q.level > floor) { q.level--; return true; }
  return false;
}

// A loaded quest starts over from travelling.
export function reviveQuest(q) {
  q.state = 'travel'; q.wave = 0;
  if (q.beacons) for (const b of q.beacons) b.prog = b.done ? 1 : 0;
  return q;
}

export const questWarpBlock = (q) => (q && q.type === 'delivery' ? 'Cargo too fragile to warp' : null);
export const questBusy = (q) => !!q && q.state === 'active';
