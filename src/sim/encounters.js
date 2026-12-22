// Random encounters out in open space: who hails you, what they want, and how it can go.
import { FACTIONS, WAR_FACTIONS, TUNE, PIRATE_NAMES, NPC_NAMES } from './data.js';
import { emit, say } from './core.js';
import { spawnGroup } from './enemies.js';
import { addRep, questLevel, squad } from './campaign.js';

function encounterNode(w, f, name, mood, title, text, options) {
  return { id: 'enc', kind: 'talk', incoming: true, title, speaker: { faction: f, name, mood, v: w.rng.int(0, 2) }, text, options };
}

// Which encounters the crew's standing allows (duplicates weight the draw).
export function encounterKinds(c) {
  const kinds = [];
  if (c.rep.pirates < 20) kinds.push('shakedown', 'shakedown');
  if (c.rep.men > TUNE.hostileRep && c.rep.men < TUNE.alliedRep) kinds.push('customs');
  if (c.rep.plush > TUNE.hostileRep) kinds.push('hugtax');
  if (c.rep.fantasy > TUNE.hostileRep) kinds.push('bard');
  if (c.origin === 'pirates') kinds.push('hunters', 'hunters');
  if (!kinds.length) kinds.push('shakedown');
  return kinds;
}

export function startEncounter(w) {
  const c = w.c, p = w.player, rng = w.rng;
  const lvl = Math.max(1, questLevel(c) - 1);
  const dir = Math.atan2(p.vy, p.vx) + rng.range(-0.6, 0.6);
  const sx = p.x + Math.cos(dir) * 800 + p.vx * 1.5, sy = p.y + Math.sin(dir) * 800 + p.vy * 1.5;
  const kind = rng.pick(encounterKinds(c));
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
