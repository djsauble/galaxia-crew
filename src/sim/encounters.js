// Random encounters out in calm open space (40 §6): who hails you, what they want, and how it can go.
// Every option has a key and a kind (pay, gift, trick, talk, fight) so bots choose by policy.
import { clamp } from './util.js';
import { FACTIONS, FACTION_IDS, WAR_FACTIONS } from './data.js';
import { NPC_NAMES, CARGO, ENC_SQUADS } from './campdata.js';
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
  const hostileWar = WAR_FACTIONS.find((f) => tierOf(c, f) === 'HOSTILE') || null;
  const lawBelow = WAR_FACTIONS.some((f) => below(c, f, 'FRIENDLY'));
  if (pirateCrew(c) && lawBelow && hostileWar) add('hunters', 2, { faction: hostileWar });
  else if (pirateCrew(c) && lawBelow) add('hunters', 2);
  else if (hostileWar) add('hunters', 1, { faction: hostileWar });
  if (!c.ally && c.missionsDone >= 2 && FACTION_IDS.filter((f) => RANK[tierOf(c, f)] >= RANK.NEUTRAL).length >= 2 && (c.encCount.recruiters || 0) < 2) add('recruiters', 2);
  if (c.ally) add('carepackage', 2);
  if (c.ally && rivalsOf(c.ally).some((f) => c.rep[f] < 30)) add('loyalty', 2);
  if (c.ally === 'pirates' || (!c.ally && tierOf(c, 'pirates') === 'FRIENDLY')) add('gimme', 2);
  if (c.won) add('fanclub', 1);
  if (!list.length) add(c.ally === 'pirates' ? 'gimme' : 'shakedown', 1);
  return list;
}

function pickKind(w, list) {
  const c = w.c;
  const pool = list.length > 1 ? list.filter((e) => e.kind !== c.lastEnc) : list;
  let total = 0;
  for (const e of pool) total += e.weight;
  let r = w.rng() * total;
  for (const e of pool) { r -= e.weight; if (r < 0) return e; }
  return pool[pool.length - 1];
}

export function startEncounter(w) {
  const c = w.c, p = w.player, rng = w.rng;
  const L = clamp(missionLevel(c) - 1, 1, 6);
  const dir = Math.atan2(p.vy, p.vx) + rng.range(-0.6, 0.6);
  const sx = p.x + Math.cos(dir) * 800 + p.vx * 1.5, sy = p.y + Math.sin(dir) * 800 + p.vy * 1.5;
  const pick = pickKind(w, encounterKinds(c));
  const kind = pick.kind;
  c.encSeen++;
  c.lastEnc = kind;
  c.encCount[kind] = (c.encCount[kind] || 0) + 1;
  const glitter = c.boost.glitter > 0;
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
  const trick = (chance) => rng.chance(Math.min(0.95, chance + (glitter ? 0.2 : 0)));
  const opt = (key, kindOf, label, act, extra = {}) => ({ key, kind: kindOf, label, act, ...extra });
  const payOpt = (key, kindOf, label, cost, act) => opt(key, kindOf, label, () => { if (c.gold < cost) return; c.gold -= cost; c.stats.goldSpent += cost; emit(w, { type: 'ui', name: 'coin' }); act(); }, { cost, sub: `${cost} gold`, disabled: c.gold < cost, why: c.gold < cost ? 'Not enough gold' : null });
  const gain = (n) => { c.gold += n; c.stats.goldEarned += n; emit(w, { type: 'ui', name: 'coin' }); };
  emit(w, { type: 'ui', name: 'transmission' });

  let f, name, mood, text, ships = [], options;
  if (kind === 'shakedown') {
    f = 'pirates'; ships = group(squad(), f); name = rng.pick(NPC_NAMES.pirates); mood = 'angry';
    const toll = 20 + 10 * (L - 1);
    text = 'Gimme gold.';
    options = [
      payOpt('pay', 'pay', `Give him ${toll} gold`, toll, () => { addRep(w, f, 3, 'enc'); say(w, `${name}: "Pleasure doing business."`, 'info'); leave(ships); }),
      opt('no', 'fight', 'Say no', () => { say(w, `${name}: "Then we take it!"`, 'warn'); attack(ships); }),
      opt('shoe', 'trick', 'Tell him his shoe is untied and run', () => {
        if (trick(0.6)) { say(w, `${name}: "My shoe? Where?!"  ...RUN!`, 'good'); attack(ships); stun(ships); } else { say(w, `${name}: "I am wearing BOOTS. Get them!"`, 'warn'); for (const s of ships) s.dmgMul *= 1.15; attack(ships); }
      }),
    ];
  } else if (kind === 'customs') {
    f = 'men'; ships = group(squad(), f); name = rng.pick(NPC_NAMES.men); mood = 'neutral';
    const tech = c.ships[c.hull].tech;
    let n = 0;
    for (const l of Object.keys(tech)) if (tech[l] && TECH[tech[l].id] && TECH[tech[l].id].faction !== 'men') n++;
    const fee = 15 + 5 * L + 5 * n;
    text = n ? `Routine inspection. Our scanner shows ${n} piece(s) of non-regulation tech and no space-parking permit. The fee is ${fee} gold.`
      : `Routine inspection. You are parked in space without a permit. The space-parking fee is ${fee} gold.`;
    options = [
      payOpt('pay', 'pay', `Pay the ${fee} gold fee`, fee, () => { addRep(w, f, 4, 'enc'); say(w, `${name}: "Thank you for your compliance."`, 'info'); leave(ships); }),
      opt('hat', 'trick', 'Compliment his very official hat', () => {
        if (trick(0.65)) { addRep(w, f, 2, 'enc'); say(w, `${name}: "It IS a good hat. Move along."`, 'good'); leave(ships); } else { addRep(w, f, -4, 'enc'); say(w, `${name}: "Flattery is a Class 2 offence."`, 'warn'); attack(ships); }
      }),
      opt('refuse', 'talk', 'Refuse and fly off', () => {
        addRep(w, f, -6, 'enc');
        if (c.rep.men < 0) { say(w, `${name}: "Then you leave us no choice."`, 'warn'); attack(ships); } else { say(w, `${name}: "This is going in my report."`, 'info'); leave(ships); }
      }),
    ];
  } else if (kind === 'hugtax') {
    f = 'plush'; ships = group(squad(), f); name = rng.pick(NPC_NAMES.plush); mood = 'happy';
    text = 'HUG TAX! You owe us one (1) hug. Or 2 rations. We are VERY hungry and VERY cuddly.';
    options = [
      opt('snacks', 'pay', 'Give them 2 rations', () => { if (c.rations < 2) return; c.rations -= 2; addRep(w, f, 5, 'enc'); say(w, `${name}: "Snacks! You are our favourite!"`, 'good'); leave(ships); },
        { sub: '2 rations', disabled: c.rations < 2, why: c.rations < 2 ? 'Not enough rations' : null }),
      opt('hug', 'trick', 'Send a hug over the radio', () => {
        if (trick(0.7)) { addRep(w, f, 2, 'enc'); say(w, `${name}: "Awwww! Hug received."`, 'good'); } else {
          say(w, `${name}: "That hug was TOO GOOD. We must hug your ship!"`, 'warn');
          p.vx += rng.range(-160, 160); p.vy += rng.range(-160, 160);
          applyStatus(w, p, 'bubbled', 3); applyStatus(w, p, 'bubbled', 3);
        }
        leave(ships);
      }),
      opt('no', 'talk', 'No hugs. We are busy', () => { addRep(w, f, -5, 'enc'); say(w, `${name}: "Then have some GLITTER!" (Sensors jammed!)`, 'warn'); applyStatus(w, p, 'jammed', 4); leave(ships); }),
    ];
  } else if (kind === 'bard') {
    f = 'fantasy'; ships = group(squad(), f); name = rng.pick(NPC_NAMES.fantasy); mood = 'happy';
    text = 'Hail, travelers! Wouldst thou hear the Ballad of the Brave Little Asteroid? It has only two hundred verses.';
    options = [
      opt('listen', 'gift', 'Listen politely to all of it', () => { addRep(w, f, 5, 'enc'); gain(12); say(w, `${name}: "Such a fine audience! Take these 12 gold."`, 'good'); leave(ships); }),
      payOpt('tip', 'pay', 'Tip the bard 10 gold and wave', 10, () => { addRep(w, f, 3, 'enc'); say(w, `${name}: "Generous! Fare thee well."`, 'good'); leave(ships); }),
      opt('dragon', 'trick', 'Shout "LOOK, A DRAGON!" and fly away', () => {
        if (trick(0.5)) say(w, `${name}: "A dragon?! Where? WHERE?"`, 'good'); else { addRep(w, f, -4, 'enc'); say(w, `${name}: "There is no dragon. The orcs are very disappointed in you."`, 'warn'); }
        leave(ships);
      }),
    ];
  } else if (kind === 'hunters') {
    f = pick.faction || rng.pick(WAR_FACTIONS.filter((x) => below(c, x, 'FRIENDLY')).length ? WAR_FACTIONS.filter((x) => below(c, x, 'FRIENDLY')) : WAR_FACTIONS);
    ships = group(squad(), f); name = rng.pick(NPC_NAMES[f]); mood = 'angry';
    const fine = 30 + 10 * L;
    text = pirateCrew(c) ? `Pirates! By order of ${FACTIONS[f].name}, hand over ${fine} gold in fines for being so... piratey.`
      : `Halt! By order of ${FACTIONS[f].name}, you owe ${fine} gold in fines for being such a nuisance.`;
    options = [
      payOpt('pay', 'pay', `Pay the ${fine} gold fine`, fine, () => { addRep(w, f, 5, 'enc'); say(w, `${name}: "Crime does not pay. You do."`, 'info'); leave(ships); }),
      opt('no', 'fight', 'Say no', () => { addRep(w, f, -3, 'enc'); say(w, `${name}: "Open fire!"`, 'warn'); attack(ships); }),
      opt('whale', 'trick', 'Point behind them: "Is that a space whale in a top hat?"', () => {
        const ok = trick(0.55);
        say(w, ok ? `${name}: "Where?! I love those!"  ...RUN!` : `${name}: "Nice try. Open fire!"`, ok ? 'good' : 'warn');
        attack(ships);
        if (ok) stun(ships);
      }),
    ];
  } else if (kind === 'recruiters') {
    const order = FACTION_IDS.slice().sort((a, b) => c.rep[b] - c.rep[a] || FACTION_IDS.indexOf(a) - FACTION_IDS.indexOf(b));
    const A = order[0], B = order[1];
    const sa = group(['scout'], A), sb = group(['scout'], B);
    ships = [...sa, ...sb]; f = A; name = rng.pick(NPC_NAMES[A]); mood = 'happy';
    const nameB = rng.pick(NPC_NAMES[B]);
    text = `${name}: "Join ${FACTIONS[A].name}! We have ${PITCH[A]}!"\n${nameB}: "Do NOT listen! Join ${FACTIONS[B].name}! We have ${PITCH[B]}!"`;
    const after = () => { if (!c.flags.recruitTip) { c.flags.recruitTip = 1; say(w, 'A faction offers its oath once it trusts you: reputation 50 and 4 missions for them.', 'info'); } };
    options = [
      opt('a', 'talk', `Tell ${FACTIONS[A].short} their offer is lovely`, () => { addRep(w, A, 4, 'enc'); addRep(w, B, -2, 'enc'); say(w, `${nameB}: "Hmph. Their hats are not even that good."`, 'info'); leave(ships); after(); }),
      opt('b', 'talk', `Tell ${FACTIONS[B].short} their offer is lovely`, () => { addRep(w, B, 4, 'enc'); addRep(w, A, -2, 'enc'); say(w, `${name}: "We will remember this. Fondly, but still."`, 'info'); leave(ships); after(); }),
      opt('both', 'trick', 'Say you are still shopping around', () => {
        if (trick(0.6)) { addRep(w, A, 1, 'enc'); addRep(w, B, 1, 'enc'); say(w, 'Both: "Playing hard to get. We respect that."', 'good'); } else { addRep(w, A, -2, 'enc'); addRep(w, B, -2, 'enc'); say(w, 'They leave in a huff. Two huffs, in formation.', 'info'); }
        leave(ships); after();
      }),
    ];
  } else if (kind === 'carepackage') {
    f = c.ally; ships = group(['scout'], f, 'P'); const K = CARE[f]; name = K.courier; mood = 'happy';
    const loot = 25 + 10 * L;
    text = K.text;
    const done = () => { say(w, `${name}: "${K.bye}"`, 'good'); leave(ships); };
    options = [
      opt('snacks', 'gift', K.snacks, () => { c.rations = Math.min(rationCap(c) + 4, c.rations + 4); done(); }),
      opt('cell', 'gift', K.cell, () => { c.cells++; done(); }),
      opt('third', 'gift', f === 'pirates' ? `${K.third} (+${loot} gold)` : `${K.third} (+30% hull)`, () => {
        if (f === 'pirates') gain(loot); else if (p.alive) p.hp = Math.min(p.maxHp, p.hp + 0.3 * p.maxHp);
        done();
      }),
    ];
  } else if (kind === 'loyalty') {
    const rivals = rivalsOf(c.ally).filter((x) => c.rep[x] < 30);
    f = rivals.reduce((a, b) => (c.rep[b] < c.rep[a] ? b : a), rivals[0]);
    ships = group(squad(), f); name = rng.pick(NPC_NAMES[f]); mood = 'angry';
    const toll = 25 + 10 * L, ally = FACTIONS[c.ally].short;
    text = LOYALTY[f].replace('{ally}', ally).replace('{toll}', toll);
    options = [
      payOpt('pay', 'pay', `Pay the ${toll} gold toll`, toll, () => { addRep(w, f, 3, 'enc'); say(w, `${name}: "Fine. Fly along. We are still cross."`, 'info'); leave(ships); }),
      opt('flag', 'fight', `Wave your ${ally} flag at them`, () => { addRep(w, f, -2, 'enc'); say(w, `${name}: "That does it. Get them!"`, 'warn'); attack(ships); }),
      opt('phase', 'trick', 'Say the paint is just a phase', () => {
        if (trick(0.5)) { say(w, `${name}: "A phase? ...My cousin had one of those. Move along."`, 'good'); leave(ships); } else { say(w, `${name}: "Paint does not HAVE phases. Get them!"`, 'warn'); for (const s of ships) s.dmgMul *= 1.1; attack(ships); }
      }),
    ];
  } else if (kind === 'gimme') {
    const pool = WAR_FACTIONS.filter((x) => x !== c.ally);
    f = rng.pick(pool);
    const hauler = group(['freighter'], f), escort = group(squad(), f);
    ships = [...hauler, ...escort]; name = rng.pick(NPC_NAMES[f]); mood = 'neutral';
    text = `Oh! Hello. We are a perfectly ordinary freighter carrying ${rng.pick(CARGO)}. Can we help you?`;
    const cls = HULLS[c.hull].cls;
    options = [
      opt('gimme', 'fight', 'Gimme gold.', () => {
        if (rng.chance(0.45 + 0.15 * (cls - 1))) {
          const g = 40 + 15 * L;
          gain(g); addRep(w, f, -5, 'enc');
          say(w, `${name}: "Eek! Take it! Take it all! (It is ${g} gold.)"`, 'good'); leave(ships);
        } else { addRep(w, f, -3, 'enc'); say(w, `${name}: "No. ESCORTS!"`, 'warn'); leave(hauler); attack(escort); }
      }),
      opt('protect', 'talk', 'Offer to "protect" them for a small fee', () => { gain(15 + 5 * L); addRep(w, f, 2, 'enc'); say(w, `${name}: "Oh, how kind! Such nice pirates."`, 'good'); leave(ships); }),
      opt('pass', 'talk', 'Wave them through', () => { say(w, `${name}: "Lovely day for it!"`, 'info'); leave(ships); }),
    ];
  } else {
    f = c.ally || c.won; ships = group(['scout'], f, 'P'); name = rng.pick(NPC_NAMES[f]); mood = 'happy';
    text = 'Excuse us! Are you THE crew? The one that won the whole galaxia? Could you sign our hull?';
    options = [
      opt('sign', 'gift', 'Sign their hull', () => { gain(10); say(w, 'They tipped you 10 gold. Fame is weird.', 'good'); leave(ships); }),
      opt('spin', 'talk', 'Do a victory spin', () => { emit(w, { type: 'fx', name: 'confetti' }); say(w, 'The fans go wild. One of them faints, adorably.', 'good'); leave(ships); }),
      opt('no', 'talk', 'No autographs today', () => { say(w, 'They leave, sniffling. You monsters.', 'info'); leave(ships); }),
    ];
  }
  if (options.some((o) => o.kind === 'trick') && c.boost.glitter > 0) c.boost.glitter--;
  w.dialog = {
    id: 'enc', kind: 'enc', planet: null, incoming: true, big: false, title: 'INCOMING TRANSMISSION',
    speaker: { faction: f, name, mood, v: rng.int(0, 2) }, text, options, back: null,
    data: { kind, faction: f, squad: ships.map((s) => s.id) },
  };
}

const PITCH = { men: 'a pension plan and matching hats', plush: 'hugs and a certificate', fantasy: 'feasts and a nine-hour theme song', pirates: 'gold. Mostly yours. Partly' };

const CARE = {
  men: { courier: 'Lt. Ledger', text: 'Scheduled resupply for allied vessel. Please select ONE item. Sign here, here, and here.', snacks: 'Regulation lunches', cell: 'One energy cell, inspected', third: 'Field repair drone', bye: 'Delivery complete. Four seconds early.' },
  plush: { courier: 'Sir Buttons', text: 'SURPRISE! We packed you a care package! Pick ONE. We hugged all three, so they are a bit squashed.', snacks: 'Cupcakes', cell: 'A very fizzy energy cell', third: 'Emergency stitches', bye: 'Byeee! Do not forget to hug your engineer!' },
  fantasy: { courier: 'Hilda Hammertoe', text: 'Hail, champions! The Coalition sends gifts. Hilda carried them all the way. Hilda only dropped one. On her toe. Please choose.', snacks: 'Travel stew', cell: 'Bottled lightning', third: 'Dwarven patch plates', bye: 'Fare well, champions! Mind your toes.' },
  pirates: { courier: 'Mad Maggie Marmalade', text: 'Oi! Sally sent yer share. Pick one, the rest is mine. Them\'s the rules I just made up.', snacks: 'Mystery jerky', cell: 'A "found" energy cell', third: 'Yer cut of the loot', bye: 'Pleasure not robbin\' ye!' },
};

const LOYALTY = {
  men: 'Vessel in {ally} colours: you are flying an unapproved paint scheme in a Men shipping lane. The wrong-colours toll is {toll} gold.',
  plush: 'Hey! Those are {ally} colours! You were supposed to be OUR friends! We are very hurt. {toll} gold might make us less hurt.',
  fantasy: 'Hold! You bear the banner of the {ally}. The Coalition demands a toll of {toll} gold, or a very good explanation.',
};

