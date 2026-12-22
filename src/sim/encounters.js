// Random encounters out in calm open space (40 §6): who hails you, what they want, and how it can go.
// Ten kinds (the eleventh, distress, is skipped: 90 11.1). Every option has a key and a kind (pay, gift,
// trick, talk, fight) so bots choose by policy; every word is in camptext.js (ENC).
import { clamp } from './util.js';
import { FACTIONS, FACTION_IDS, WAR_FACTIONS } from './data.js';
import { NPC_NAMES, CARGO, ENC_SQUADS } from './campdata.js';
import { ENC, WHY, fill } from './camptext.js';
import { relicNum } from './wilddata.js';
import { HULLS } from './hulldata.js';
import { TECH } from './techdata.js';
import { emit, say } from './core.js';
import { applyStatus } from './damage.js';
import { spawnGroup } from './enemies.js';
import { setMode } from './ai.js';
import { addRep, tierOf, missionLevel, rivalsOf, rationCap } from './campaign.js';

const RANK = { HOSTILE: 0, WARY: 1, NEUTRAL: 2, FRIENDLY: 3, ALLIED: 4 };
const below = (c, f, t) => RANK[tierOf(c, f)] < RANK[t];
const pirateCrew = (c) => c.ally === 'pirates' || (!c.ally && c.origin === 'pirates');

// The weighted list of kinds the crew's standing allows (40 §6), each kind at most once.
export function encounterKinds(c) {
  const list = [];
  const add = (kind, weight, extra = null) => list.push({ kind, weight, ...extra });
  if (c.ally !== 'pirates' && below(c, 'pirates', 'FRIENDLY')) add('shakedown', 2);
  if (c.ally !== 'men' && ['WARY', 'NEUTRAL', 'FRIENDLY'].includes(tierOf(c, 'men'))) add('customs', 1);
  if (c.ally !== 'plush' && tierOf(c, 'plush') !== 'HOSTILE') add('hugtax', 1);
  if (c.ally !== 'fantasy' && tierOf(c, 'fantasy') !== 'HOSTILE') add('bard', 1);
  // the law: a pirate crew that some war faction dislikes (weight 2), or anyone a war faction is HOSTILE to
  // (weight 1, that faction sends them); when both apply, weight 2 and the HOSTILE faction
  const hostileWar = WAR_FACTIONS.find((f) => tierOf(c, f) === 'HOSTILE') || null;
  const lawBelow = WAR_FACTIONS.some((f) => below(c, f, 'FRIENDLY'));
  if (pirateCrew(c) && lawBelow && hostileWar) add('hunters', 2, { faction: hostileWar });
  else if (pirateCrew(c) && lawBelow) add('hunters', 2);
  else if (hostileWar) add('hunters', 1, { faction: hostileWar });
  if (!c.ally && c.missionsDone >= 2 && FACTION_IDS.filter((f) => RANK[tierOf(c, f)] >= RANK.NEUTRAL).length >= 2
    && (c.encCount.recruiters || 0) < 2) add('recruiters', 2);
  if (c.ally) add('carepackage', 2);
  if (c.ally && rivalsOf(c.ally).some((f) => c.rep[f] < 30)) add('loyalty', 2);
  if (c.ally === 'pirates' || (!c.ally && tierOf(c, 'pirates') === 'FRIENDLY')) add('gimme', 2);
  if (c.won) add('fanclub', 1);
  if (!list.length) add(c.ally === 'pirates' ? 'gimme' : 'shakedown', 1);
  return list;
}

// Weighted pick with w.rng, never the kind seen last time if anything else is allowed.
function pickKind(w, list) {
  const c = w.c;
  const pool = list.length > 1 ? list.filter((e) => e.kind !== c.lastEnc) : list;
  let total = 0;
  for (const e of pool) total += e.weight;
  let r = w.rng() * total;
  for (const e of pool) { r -= e.weight; if (r < 0) return e; }
  return pool[pool.length - 1];
}

// Number of tech lines on the ship being flown that hold another faction's item (the customs joke).
function foreignTech(c, f) {
  const tech = c.ships[c.hull].tech;
  let n = 0;
  for (const l of Object.keys(tech)) if (tech[l] && TECH[tech[l].id] && TECH[tech[l].id].faction !== f) n++;
  return n;
}

export function startEncounter(w) {
  const c = w.c, p = w.player, rng = w.rng;
  const L = clamp(missionLevel(c) - 1, 1, 6);
  const dir = Math.atan2(p.vy, p.vx) + rng.range(-0.6, 0.6);
  const sx = p.x + Math.cos(dir) * 800 + p.vx * 1.5, sy = p.y + Math.sin(dir) * 800 + p.vy * 1.5;
  const pick = pickKind(w, encounterKinds(c));
  const kind = pick.kind, T = ENC[kind];
  c.encSeen++;
  c.lastEnc = kind;
  c.encCount[kind] = (c.encCount[kind] || 0) + 1;
  const glitter = c.boost.glitter > 0;

  // ---- helpers (40 §6): spawn ahead of the player, send away, turn hostile, stun, trick rolls, gold
  const group = (types, f, team = 'N') => spawnGroup(w, types, f, team, sx, sy, L, { tag: 'enc', group: `enc:${c.encSeen}`, mode: 'follow', home: p }, 160);
  const squad = () => ENC_SQUADS[L - 1];
  const leave = (ships) => { for (const s of ships) if (s.alive && s.ai) setMode(w, s, 'leave'); w.dialog = null; };
  const attack = (ships) => {
    for (const s of ships) {
      if (!s.alive) continue;
      s.team = 'E'; s.provoked = true;
      if (s.ai) { setMode(w, s, 'patrol'); s.ai.home = w.player; s.ai.homeR = 400; }
    }
    w.dialog = null;
    emit(w, { type: 'ui', name: 'alarm' });
  };
  const stun = (ships) => { for (const s of ships) if (s.alive) applyStatus(w, s, 'stun', 7); };
  const trick = (chance) => rng.chance(Math.min(0.95, chance + (glitter ? 0.2 : 0) + relicNum(c, 'luck')));
  const gain = (n) => { c.gold += n; c.stats.goldEarned += n; emit(w, { type: 'ui', name: 'coin' }); };

  let f, name, mood, text, ships = [], vars;
  const line = (s, tone = 'info') => say(w, fill(s, vars), tone);
  // An option of node kind 7.2: key, kind, label (tokens filled), act, plus extras.
  const opt = (key, kindOf, label, act, extra = {}) => ({ key, kind: kindOf, label: fill(label, vars), act, ...extra });
  // A paid option: disabled with a reason when unaffordable; act re-checks, takes the gold, then acts.
  const payOpt = (key, label, cost, act) => opt(key, 'pay', label, () => {
    if (c.gold < cost) { emit(w, { type: 'ui', name: 'deny' }); return; }
    c.gold -= cost; c.stats.goldSpent += cost;
    emit(w, { type: 'ui', name: 'coin' });
    act();
  }, { cost, sub: fill(ENC.cost, { n: cost }), disabled: c.gold < cost, why: c.gold < cost ? WHY.gold : null });
  emit(w, { type: 'ui', name: 'transmission' });

  let options;
  if (kind === 'shakedown') {
    f = 'pirates'; ships = group(squad(), f); name = rng.pick(NPC_NAMES.pirates); mood = 'angry';
    const toll = 20 + 10 * (L - 1);
    vars = { name, toll };
    text = T.text;
    options = [
      payOpt('pay', T.pay.label, toll, () => { addRep(w, f, 3, 'enc'); line(T.pay.say); leave(ships); }),
      opt('no', 'fight', T.no.label, () => { line(T.no.say, 'warn'); attack(ships); }),
      opt('shoe', 'trick', T.shoe.label, () => {
        if (trick(0.6)) { line(T.shoe.say, 'good'); attack(ships); stun(ships); }
        else { line(T.shoe.fail, 'warn'); for (const s of ships) s.dmgMul *= 1.15; attack(ships); }
      }),
    ];
  } else if (kind === 'customs') {
    f = 'men'; ships = group(squad(), f); name = rng.pick(NPC_NAMES.men); mood = 'neutral';
    const n = foreignTech(c, f), fee = 15 + 5 * L + 5 * n;
    vars = { name, fee, n };
    text = fill(n ? T.textTech : T.text, vars);
    options = [
      payOpt('pay', T.pay.label, fee, () => { addRep(w, f, 4, 'enc'); line(T.pay.say); leave(ships); }),
      opt('hat', 'trick', T.hat.label, () => {
        if (trick(0.65)) { addRep(w, f, 2, 'enc'); line(T.hat.say, 'good'); leave(ships); }
        else { addRep(w, f, -4, 'enc'); line(T.hat.fail, 'warn'); attack(ships); }
      }),
      opt('refuse', 'talk', T.refuse.label, () => {
        addRep(w, f, -6, 'enc');
        if (c.rep.men < 0) { line(T.refuse.fail, 'warn'); attack(ships); } else { line(T.refuse.say); leave(ships); }
      }),
    ];
  } else if (kind === 'hugtax') {
    f = 'plush'; ships = group(squad(), f); name = rng.pick(NPC_NAMES.plush); mood = 'happy';
    vars = { name };
    text = T.text;
    const hungry = c.rations < 2;
    options = [
      opt('snacks', 'pay', T.snacks.label, () => {
        if (c.rations < 2) { emit(w, { type: 'ui', name: 'deny' }); return; }
        c.rations -= 2; addRep(w, f, 5, 'enc'); line(T.snacks.say, 'good'); leave(ships);
      }, { sub: T.snacks.sub, disabled: hungry, why: hungry ? WHY.rations : null }),
      opt('hug', 'trick', T.hug.label, () => {
        if (trick(0.7)) { addRep(w, f, 2, 'enc'); line(T.hug.say, 'good'); } else {
          // a hug too good: shoved about and two bubbles' worth of slow (v1 knocked the helm out)
          line(T.hug.fail, 'warn');
          p.vx += rng.range(-160, 160); p.vy += rng.range(-160, 160);
          applyStatus(w, p, 'bubbled', 3); applyStatus(w, p, 'bubbled', 3);
        }
        leave(ships);
      }),
      opt('no', 'talk', T.no.label, () => { addRep(w, f, -5, 'enc'); line(T.no.say, 'warn'); applyStatus(w, p, 'jammed', 4); leave(ships); }),
    ];
  } else if (kind === 'bard') {
    f = 'fantasy'; ships = group(squad(), f); name = rng.pick(NPC_NAMES.fantasy); mood = 'happy';
    vars = { name };
    text = T.text;
    options = [
      opt('listen', 'gift', T.listen.label, () => { addRep(w, f, 5, 'enc'); gain(12); line(T.listen.say, 'good'); leave(ships); }),
      payOpt('tip', T.tip.label, 10, () => { addRep(w, f, 3, 'enc'); line(T.tip.say, 'good'); leave(ships); }),
      opt('dragon', 'trick', T.dragon.label, () => {
        if (trick(0.5)) line(T.dragon.say, 'good'); else { addRep(w, f, -4, 'enc'); line(T.dragon.fail, 'warn'); }
        leave(ships);
      }),
    ];
  } else if (kind === 'hunters') {
    const law = WAR_FACTIONS.filter((x) => below(c, x, 'FRIENDLY'));
    f = pick.faction || rng.pick(law.length ? law : WAR_FACTIONS);
    ships = group(squad(), f); name = rng.pick(NPC_NAMES[f]); mood = 'angry';
    const fine = 30 + 10 * L;
    vars = { name, fine, F: FACTIONS[f].name };
    text = fill(pirateCrew(c) ? T.textPirate : T.text, vars);
    options = [
      payOpt('pay', T.pay.label, fine, () => { addRep(w, f, 5, 'enc'); line(T.pay.say); leave(ships); }),
      opt('no', 'fight', T.no.label, () => { addRep(w, f, -3, 'enc'); line(T.no.say, 'warn'); attack(ships); }),
      opt('whale', 'trick', T.whale.label, () => {
        const ok = trick(0.55);
        line(ok ? T.whale.say : T.whale.fail, ok ? 'good' : 'warn');
        attack(ships);
        if (ok) stun(ships);
      }),
    ];
  } else if (kind === 'recruiters') {
    // the two factions the crew likes best (ties in display order), one scout each
    const order = FACTION_IDS.slice().sort((a, b) => c.rep[b] - c.rep[a] || FACTION_IDS.indexOf(a) - FACTION_IDS.indexOf(b));
    const A = order[0], B = order[1];
    const sa = group(['scout'], A), sb = group(['scout'], B);
    ships = [...sa, ...sb]; f = A; name = rng.pick(NPC_NAMES[A]); mood = 'happy';
    const nameB = rng.pick(NPC_NAMES[B]);
    vars = {
      name, nameA: name, nameB, A: FACTIONS[A].name, B: FACTIONS[B].name, shortA: FACTIONS[A].short, shortB: FACTIONS[B].short,
      pitchA: T.pitch[A], pitchB: T.pitch[B],
    };
    text = fill(T.text, vars);
    const after = () => { if (!c.flags.recruitTip) { c.flags.recruitTip = 1; line(T.after); } };
    options = [
      opt('a', 'talk', T.a.label, () => { addRep(w, A, 4, 'enc'); addRep(w, B, -2, 'enc'); line(T.a.say); leave(ships); after(); }),
      opt('b', 'talk', T.b.label, () => { addRep(w, B, 4, 'enc'); addRep(w, A, -2, 'enc'); line(T.b.say); leave(ships); after(); }),
      opt('both', 'trick', T.both.label, () => {
        if (trick(0.6)) { addRep(w, A, 1, 'enc'); addRep(w, B, 1, 'enc'); line(T.both.say, 'good'); }
        else { addRep(w, A, -2, 'enc'); addRep(w, B, -2, 'enc'); line(T.both.fail); }
        leave(ships); after();
      }),
    ];
  } else if (kind === 'carepackage') {
    // one ally scout, already on the crew's team; pick one gift, never a fight
    f = c.ally; ships = group(['scout'], f, 'P');
    const K = T[f], loot = 25 + 10 * L;
    name = K.courier; mood = 'happy';
    vars = { name, bye: K.bye, loot };
    text = K.text;
    const done = () => { line(T.say, 'good'); leave(ships); };
    options = [
      // gift rations may go up to 4 over the cap, and never take any away
      opt('snacks', 'gift', K.snacks, () => { c.rations = Math.max(c.rations, Math.min(rationCap(c) + 4, c.rations + 4)); done(); }, { sub: T.snacksSub }),
      opt('cell', 'gift', K.cell, () => { c.cells++; done(); }, { sub: T.cellSub }),
      opt('third', 'gift', K.third, () => {
        if (f === 'pirates') gain(loot); else if (p.alive) p.hp = Math.min(p.maxHp, p.hp + 0.3 * p.maxHp);
        done();
      }, { sub: fill(f === 'pirates' ? T.lootSub : T.hullSub, vars) }),
    ];
  } else if (kind === 'loyalty') {
    // the rival that likes the crew least (below 30) charges for flying the wrong colours
    const rivals = rivalsOf(c.ally).filter((x) => c.rep[x] < 30);
    f = rivals.reduce((a, b) => (c.rep[b] < c.rep[a] ? b : a), rivals[0]);
    ships = group(squad(), f); name = rng.pick(NPC_NAMES[f]); mood = 'angry';
    const toll = 25 + 10 * L;
    vars = { name, toll, ally: FACTIONS[c.ally].short };
    text = fill(T.text[f], vars);
    options = [
      payOpt('pay', T.pay.label, toll, () => { addRep(w, f, 3, 'enc'); line(T.pay.say); leave(ships); }),
      opt('flag', 'fight', T.flag.label, () => { addRep(w, f, -2, 'enc'); line(T.flag.say, 'warn'); attack(ships); }),
      opt('phase', 'trick', T.phase.label, () => {
        if (trick(0.5)) { line(T.phase.say, 'good'); leave(ships); }
        else { line(T.phase.fail, 'warn'); for (const s of ships) s.dmgMul *= 1.1; attack(ships); }
      }),
    ];
  } else if (kind === 'gimme') {
    // the crew's turn to say it: a freighter of a war faction that is not the ally, with its escort
    f = rng.pick(WAR_FACTIONS.filter((x) => x !== c.ally));
    const hauler = group(['freighter'], f), escort = group(squad(), f);
    ships = [...hauler, ...escort]; name = rng.pick(NPC_NAMES[f]); mood = 'neutral';
    vars = { name, cargo: rng.pick(CARGO) };
    text = fill(T.text, vars);
    const cls = HULLS[c.hull].cls;
    options = [
      opt('gimme', 'fight', T.gimme.label, () => {
        // a bigger ship is scarier; glitter does not help
        if (rng.chance(0.45 + 0.15 * (cls - 1))) {
          const g = 40 + 15 * L;
          gain(g); addRep(w, f, -5, 'enc');
          vars.n = g;
          line(T.gimme.say, 'good'); leave(ships);
        } else { addRep(w, f, -3, 'enc'); line(T.gimme.fail, 'warn'); leave(hauler); attack(escort); }
      }),
      opt('protect', 'talk', T.protect.label, () => { gain(15 + 5 * L); addRep(w, f, 2, 'enc'); line(T.protect.say, 'good'); leave(ships); }),
      opt('pass', 'talk', T.pass.label, () => { line(T.pass.say); leave(ships); }),
    ];
  } else {
    // fanclub: after the win, one scout of the ally on the crew's team
    f = c.ally || c.won; ships = group(['scout'], f, 'P'); name = rng.pick(NPC_NAMES[f]); mood = 'happy';
    vars = { name };
    text = T.text;
    options = [
      opt('sign', 'gift', T.sign.label, () => { gain(10); line(T.sign.say, 'good'); leave(ships); }),
      opt('spin', 'talk', T.spin.label, () => { emit(w, { type: 'fx', name: 'confetti' }); line(T.spin.say, 'good'); leave(ships); }),
      opt('no', 'talk', T.no.label, () => { line(T.no.say); leave(ships); }),
    ];
  }
  // each encounter that shows a trick uses up one glitter charge (the ship stops sparkling with the last)
  if (glitter && options.some((o) => o.kind === 'trick')) {
    c.boost.glitter--;
    if (p) p.glitter = c.boost.glitter > 0;
  }
  w.dialog = {
    id: 'enc', kind: 'enc', planet: null, incoming: true, big: false, title: ENC.title,
    speaker: { faction: f, name, mood, v: rng.int(0, 2) }, text, options, back: null,
    data: { kind, faction: f, squad: ships.map((s) => s.id) },
  };
}
