// Planet menus (40 §5): the dialog nodes phases 1 and 2 need, and the helpers that drive them by option key.
// Every change goes through an option's act; every node is rebuilt from state after an act; building a node
// never draws from w.rng (except the first board open after the offers were cleared). The tech list and the
// shipyard here are the temporary plain versions of D41; shopnodes.js replaces them in phase 3.
import { FACTIONS, FACTION_IDS, LINES, PLANETS } from './data.js';
import { PLANET_INFO, STORE, REP, rivalsOf, tierOfRep } from './campdata.js';
import { COUNTER } from './camptext.js';
import { HULLS, CLASS } from './hulldata.js';
import { TECH, TECH_GRID, ordnanceCap } from './techdata.js';
import { emit, say } from './core.js';
import {
  tierOf, priceAt, refitRate, rationCap, cellCap, missionLevel, pledgeReady, boardRules, legacyFinalTarget,
  LEGACY_FINAL_GAP, heavyUsesOrdnance, makePlayerShip, refitPlayerShip, syncHull, topUpOrdnance, dockAndOpen,
  launch, pledge, abandonQuest, dockInfo, setHomePort, shipTech, setRep, techOffer,
} from './campaign.js';
import { tip } from './tips.js';
import { genOffers } from './legacyquests.js';

// ---------------------------------------------------------------- driving nodes by key (40 5.1)

export function choose(w, key) {
  const node = w.dialog;
  const o = node && node.options.find((x) => x.key === key);
  if (!o || o.disabled) return false;
  o.act();
  return true;
}

export function walk(w, keys) {
  for (const k of keys) if (!choose(w, k)) return false;
  return true;
}

export const opt = (key, label, extra) => ({ key, label, ...extra });

// ---------------------------------------------------------------- shared pieces

const PNAME = Object.fromEntries(PLANETS.map((p) => [p.id, p.name]));
const cls = (c) => HULLS[c.hull].cls;
const roman = (mk) => ['', 'I', 'II', 'III'][mk];
const LINE_LABEL = { gun: 'MAIN GUN', heavy: 'HEAVY WEAPON', defense: 'DEFENSE', drive: 'DRIVE' };

const speakerAt = (pl, mood) => ({ faction: pl.faction, name: PLANET_INFO[pl.id].leader.name, v: PLANET_INFO[pl.id].leader.v, mood });

// A node in the 7.1 shape; back is the key of its no-change exit.
function node(id, kind, pl, text, options, o = {}) {
  const back = o.back != null ? options.findIndex((x) => x.key === o.back) : -1;
  return {
    id, kind, planet: pl ? pl.id : null,
    title: o.title ?? (pl ? `${pl.name}  ·  ${PLANET_INFO[pl.id].roleName}` : ''),
    speaker: o.speaker ?? (pl ? speakerAt(pl, o.mood || 'happy') : null),
    text, options, back: back >= 0 ? back : null, data: o.data ?? {},
    big: !!o.big, incoming: !!o.incoming,
  };
}

// Takes gold for an act, with the coin or deny sound (40 5.1 rule 12). false when unaffordable.
function pay(w, cost) {
  const c = w.c;
  if (cost > c.gold) { emit(w, { type: 'ui', name: 'deny' }); return false; }
  c.gold -= cost; c.stats.goldSpent += cost;
  if (cost > 0) emit(w, { type: 'ui', name: 'coin' });
  return true;
}

const toHub = (w, pl, label = 'Back', key = 'back') => opt(key, label, { act: () => { w.dialog = hubNode(w, pl); } });

// ---------------------------------------------------------------- what each planet says (40 4.3, 5.5 to 5.7)

const GREET = {
  whiskeron: {
    HOSTILE: 'Unauthorised vessel. You are 100% not welcome here. I ran the numbers twice.',
    WARY: 'State your business. Briefly. I have nine experiments running and one of them is smoking.',
    NEUTRAL: 'Welcome to the Whiskeron Institute. Please do not touch anything that hums, glows or says DO NOT TOUCH.',
    FRIENDLY: 'Ah, my favourite test subj... visitors! Welcome back. The lab coats voted and you may use the good equipment.',
    ALLIED: 'Colleagues! The Institute is yours. Together we shall fulfil our destiny, on schedule and under budget.',
    HOME: 'Welcome home, crew of destiny. Your parking space is labelled. Your mug is labelled. Everything is labelled.',
    OTHER: 'Oh. It is the {ally} crew. I shall sell you things, but I shall be sighing the whole time.',
    HERO: 'The heroes of the Great Tidying! I named a very small moon after you. It is mostly round.',
  },
  vulpina: {
    HOSTILE: 'You are on the List. Not the good list. Leave Vulpina space within one (1) minute.',
    WARY: 'Dock in bay nine. Stay inside the yellow lines. We are watching. Politely.',
    NEUTRAL: 'Welcome to Vulpina Fleet Yards. Four hundred ships launched, zero scratched. Keep it that way.',
    FRIENDLY: 'Welcome back, crew. I have moved you up the queue. That is the nicest thing I do.',
    ALLIED: 'Attention on deck! The fleet salutes you. Briefly, because saluting is not on the schedule.',
    HOME: 'Home port Vulpina reporting: your berth is polished, your hull is booked for a wash, and nobody touched your snacks.',
    OTHER: 'The {ally} crew. I see. You may dock. You may not have the good biscuits.',
    HERO: 'Crew of destiny, welcome. The fleet now runs four seconds ahead of schedule. That is your doing.',
  },
  hopperion: {
    HOSTILE: 'NO HUGS FOR YOU. Go away, meanies!',
    WARY: 'Hmmmm. You look suspicious. Are you here to be cute, or to cause trouble?',
    NEUTRAL: 'Hiiii! Welcome to Hopperion! Everything here is soft. EVERYTHING.',
    FRIENDLY: 'Yay, our friends are back! Group hug! (The ship counts too.)',
    ALLIED: 'BEST FRIENDS FOREVER! Soon the whole galaxia will be fluffy. Nobody can resist!',
    HOME: 'Welcome HOME! We fluffed your pillows AND your engines. You are welcome!',
    OTHER: 'Oh. You picked the {ally}. That is fine. We are FINE. (We are a little bit not fine.)',
    HERO: 'It is the Huggers of the Galaxia! Every day is Hug Day now, and it is ALL YOUR FAULT. Thank you!',
  },
  bambu: {
    HOSTILE: 'Zzz... huh? YOU. No. Bad crew. Shoo. I am going back to sleep and you are going AWAY.',
    WARY: 'Mmm. You can park. Do not wake the yard crew. Do not eat the yard crew\'s snacks.',
    NEUTRAL: 'Welcome to Bambu. We build ships between naps. There are a lot of naps.',
    FRIENDLY: 'Oh good, it is you. Pull up a cushion. The ships can wait, the snacks cannot.',
    ALLIED: 'Friends! Allies! Fellow snackers! Bambu builds its biggest, squishiest ships for you.',
    HOME: 'Home again. Your nap pod is warm and your ship is stuffed. I checked both myself.',
    OTHER: 'You went with the {ally}? Hm. Their snacks are worse. You will see.',
    HERO: 'The heroes are here. I stayed awake for this. Look. Both eyes.',
  },
  grizzelda: {
    HOSTILE: 'Begone, villains! The Coalition does not trade with tyrants, and my hammer agrees!',
    WARY: 'Halt. The orcs say you smell of trouble. I say you smell of engine grease. Both are bad.',
    NEUTRAL: 'Well met! Welcome to the Great Forge of Grizzelda. Mind the sparks. And the bears.',
    FRIENDLY: 'Friends of the Coalition! Come in, come in. I will put the kettle on the anvil.',
    ALLIED: 'Champions of the free! Today we feast. Tomorrow we beat up the power hungry. Then we feast again.',
    HOME: 'Welcome home, champions! The forge is hot, the stew is hotter, and your dents are on the house.',
    OTHER: 'Sworn to the {ally}, eh? The forge serves all free folk. But I am charging you for the kettle.',
    HERO: 'The liberators of the galaxia! Your statue is nearly done. We made the helm\'s nose a bit big. Sorry.',
  },
  quillhaven: {
    HOSTILE: 'The owls have read your record. All of it. Kindly leave before they start hooting.',
    WARY: 'You may enter the Owlery. Speak softly. The books are sleeping and the owls are judging.',
    NEUTRAL: 'Welcome to Quillhaven, traveler. Mind the dragon. (There is no dragon. Probably.)',
    FRIENDLY: 'Friends! The elves have written a song about you. It is nine hours long. Shall I begin?',
    ALLIED: 'Champions! Your names are in the Great Book now. In glitter ink. The dwarves objected.',
    HOME: 'Welcome home. The owls saved your seat by the fire. One of them is sitting in it, but still.',
    OTHER: 'You wear the colours of the {ally}. The owls noticed. The owls notice everything.',
    HERO: 'The song about you is finished at last. It is nineteen hours long. Sit down, sit down.',
  },
  scallywag: {
    HOSTILE: 'Gimme gold. All of it. Or get lost!',
    WARY: 'Gimme gold... or buy something. Buying is also gold.',
    NEUTRAL: 'Arr. Scallywag Rock\'s open. Don\'t touch the treasure.',
    FRIENDLY: 'Arr, it\'s our favourite scoundrels! First round of grog-flavoured juice is on the house.',
    ALLIED: 'Captain on deck! One more big score and ye\'ll be Pirate King, ye will.',
    HOME: 'Welcome home, ye beautiful scoundrels! Yer hammock\'s free and nobody stole yer ship. Much.',
    OTHER: 'Flyin\' {ally} colours, are ye? Fancy. Yer gold\'s still gold-coloured, so come in.',
    HERO: 'All hail the Pirate Kings! Yer portrait\'s on every coin now. We made the coins bigger to fit yer heads.',
  },
};

const CHAT = {
  whiskeron: [
    'Fun fact: the Disintegration Ray was invented by accident while making toast. The toast was never found.',
    'The tech grid has four lines: gun, heavy, defense, drive. Each line on a ship holds ONE item. Choose like a scientist: argue for an hour, then pick the shiny one.',
    'If you ever fight our fleet (please do not), know this: our ray melts bare hull but only tickles shields. Keep your shields up and pointed at us.',
    'Shield focus is simple physics. FORE when you charge, AFT when you run, EVEN when you have no idea what is happening.',
    'The Plushies say they come in peace. They also said that before they covered Vulpina in glitter.',
    'Our Singularity Torpedo opens a gravity well. If you see a purple swirl, fly AWAY from it. Do not poke it. Dr. Fizz poked it.',
  ],
  vulpina: [
    'A new ship comes with an empty tech grid. Do not panic. A bare frigate still out-muscles your fully fitted runabout.',
    'Your old ships wait in the hangar with all their tech. Swap back at any shipyard. We even dust them.',
    'Changed your mind about a tech line? A shipyard can strip it and refund half. The Great Forge on Grizzelda refunds more, but do not tell them I said so.',
    'The Lancer has never been late. It has been early twice. We do not talk about that.',
    'Navigation tip: the dashed line shows where gravity will take you. Give RADAR more power to see further ahead.',
    'Bumping into another ship is a COLLISION and it hurts both of you. The smaller ship gets the worst of it. We have a form for that.',
  ],
  hopperion: [
    'We may have gone a teeny bit too far when we hugged that moon. It is a different shape now.',
    'Bubbles! Our Bubble Blaster is slow and big, so anybody can hit with it. A bubbled ship goes all slooow. Then you pop them. Gently!',
    'If a Plushie fleet is cross with you, shoot the little rockets before they reach you, and do NOT let the fight drag on. We stitch ourselves back up!',
    'Engineer tip: when the baddies are in front, push shields FORE. When you are running away, push them AFT. Shields are just very big hugs.',
    'Everybody should get a turn! Pick SWAP STATIONS and trade seats. The best crews can all do everything. Like us!',
    'The Glitter Wash is NOT a weapon. It is a lifestyle.',
  ],
  bambu: [
    'The Big Hug is the largest ship we ever stuffed. It took nine thousand pillows. We are out of pillows.',
    'Mk I tech is for anybody we do not dislike. Mk II is for friends. Mk III is for our sworn ally only. That is how you know it is special.',
    'Rations feed the repair crew. No snacks, slow repairs. This is the most important fact in the galaxia.',
    'Some escorts put ALL their shields up front. We call them bulwarks. Helm should sneak around the back. Everybody is soft in the back.',
    'Springy Thrusters make bumps harmless. BOING shoves everything away from you, rockets too. It is my second favourite thing after lunch.',
    'I am not sleeping on duty. I am guarding my eyes. From the inside.',
  ],
  grizzelda: [
    'The orcs wanted to name the fleet SMASH. The elves wanted Whisper of the Evening Star. We are still voting.',
    'A bump is an accident. A RAM is a plan. Fit a Ram Prow, hit RAMMING SPEED, and the other ship takes the dent while you take none.',
    'If our longships ever chase you: when the prow glows, they are about to ram. Turn sideways and let them thunder past. Then stay out of the dragon\'s breath up front.',
    'Armor is the hull\'s own thick skin. It is always on, no switch needed. Dwarven Plate makes it thicker. Thicker is better. Ask any dwarf.',
    'Fire is rude. A burning ship cannot recharge its shields until the fire is out. If it happens to you, the engineer holds REPAIR and the fire is gone three times faster.',
    'A proper feast has seven courses. A proper battle has one: THEM.',
  ],
  quillhaven: [
    'The song about you has a new verse. It rhymes "engineer" with "pioneer". The orcs wept.',
    'Hit an engine and a ship cannot fly. Hit the helm and it cannot turn. Gunners can pick a part to target!',
    'Stormcaller lightning leaps from ship to ship. Lovely against a crowd. Remember that when YOU fly in a crowd.',
    'Lock a target and look at its two shield bars, FORE and AFT. Shoot the side that is empty. The owls call this "being clever".',
    'Pirates fight up close with scrap and leave powder kegs behind them. Keep your distance, and never chase a pirate in a straight line.',
    'More RADAR power shows more: a longer lock range, a longer path line, and the weak points of your target. Knowledge is power. Power is also power.',
  ],
  scallywag: [
    'Gimme gold. ...What? That IS my advice.',
    'If someone hails ye demanding gold, tell him his shoe is untied. Works more often than ye would think.',
    'The warp drive needs a full charge and one energy cell. More ENGINE power charges it faster.',
    'Smoke & Mirrors, that\'s proper pirate tech. Pop the SMOKESCREEN and their rockets chase a decoy while ye tiptoe off with the loot.',
    'Scrap Cannon\'s a short-range beauty. Get close, pull the trigger, apologise later. It swats rockets out of the sky too.',
    'Powder Kegs drop BEHIND ye. So get chased on purpose. Best trick in the book. I wrote the book. Then I stole it.',
    'Folks say once ye swear to one side, the others go all sniffy. True! Sniffy folk still take gold, mind. Just more of it.',
  ],
};

const STORES_LINE = {
  whiskeron: 'Energy cells are cheap here. We make them by the bucket. Lunch is nutrient paste. It is beige.',
  vulpina: 'Everything is inventoried, labelled and fairly priced. Please queue.',
  hopperion: 'Cupcakes! Cheap! Things that go boom cost extra, because boom is not cute.',
  bambu: 'Snacks are cheap. Take lots. I counted them, so I will know.',
  grizzelda: 'Dents hammered out at half price. Ordnance is cheap too. We make it loud here.',
  quillhaven: 'The owls price everything fairly. The owls also watch you count your change.',
  scallywag: 'Everything\'s for sale and nothin\'s cheap. Except things that go boom. Got a lot of those.',
};

const TECH_LINE = {
  whiskeron: 'Welcome to the tech bay. Every item was tested in the lab. Most of the lab is still there.',
  vulpina: 'Dockside fittings: Mk I only. For the fancy marks, see the Institute on Whiskeron.',
  hopperion: 'The Toy Workshop! Everything is hand-stitched and only a LITTLE bit dangerous.',
  bambu: 'We do Mk I fittings here. For Mk II and III, hop over to Hopperion. I would go myself but, you know. Naps.',
  grizzelda: 'The forge fits Mk I. The clever marks come from the Owlery on Quillhaven. Clever is not my department. Hammers are.',
  quillhaven: 'The Arcanum is open. Please do not read the spellbooks aloud. Especially not the red one.',
  scallywag: 'Step right up! All genuine pirate tech. Fell off the back of a starship. Several starships.',
};

const YARD_LINE = {
  vulpina: 'Vulpina Fleet Yards. Every ship comes with a manual. Please read the manual.',
  bambu: 'The Stuffing Yards. We build them big, soft and surprisingly tough.',
  grizzelda: 'Ships forged here are built to last a thousand years. Or until an orc borrows one.',
  scallywag: 'Fine ships, barely stolen. Kick the hull plates if ye like.',
};

// Greeting choice, first match wins (40 4.3).
function greetKey(c, pl) {
  const f = pl.faction, t = tierOf(c, f), visits = c.visits[pl.id] || 0;
  if (t === 'HOSTILE' || t === 'WARY') return t;
  if (c.won === f) return 'HERO';
  if (c.homePort === pl.id) return pl.id === 'scallywag' && visits % 2 === 0 ? 'ALLIED' : 'HOME';
  if (c.ally === f) return 'ALLIED';
  if (c.ally && visits % 2 === 1) return 'OTHER';
  return t;
}
const MOOD = { HOSTILE: 'angry', WARY: 'neutral', OTHER: 'neutral' };
const greeting = (c, pl, key) => GREET[pl.id][key].replace('{ally}', c.ally ? FACTIONS[c.ally].short : '');

// ---------------------------------------------------------------- hub (40 5.3)

const NEXT_TIER = { HOSTILE: ['WARY', REP.hostile], WARY: ['NEUTRAL', REP.neutral], NEUTRAL: ['FRIENDLY', REP.friendly] };

export function hubNode(w, pl) {
  const c = w.c, f = pl.faction, F = FACTIONS[f], info = PLANET_INFO[pl.id], tier = tierOf(c, f);
  const held = c.quest || c.mission;
  const oath = pledgeReady(c, f);
  const story = !!legacyFinalTarget(c, pl);
  const startHere = !held && c.missionsDone === 0;
  const opts = [];
  if (oath) opts.push(opt('oath', '★ Take the oath', { sub: `become allies of ${F.name}`, tone: 'star', act: () => { w.dialog = pledgeNode(w, pl, 1); } }));
  opts.push(opt('missions', 'Missions', {
    sub: held ? 'one in progress' : story ? '★ story mission waiting' : startHere ? 'START HERE: earn gold and friends' : 'earn gold and friends',
    tone: startHere ? 'nudge' : story ? 'star' : undefined,
    act: () => { w.dialog = boardNode(w, pl); },
  }));
  opts.push(opt('stores', 'Stores', { sub: 'repairs, snacks, cells, ordnance', act: () => { w.dialog = storesNode(w, pl); } }));
  opts.push(opt('tech', 'Tech bay', {
    sub: tier === 'WARY' ? 'closed to you (look only)' : info.tech === 'full' ? `${F.short} tech, Mk I to III` : 'Mk I fittings only',
    act: () => { w.dialog = techListNode(w, pl); },
  }));
  if (info.yard) opts.push(opt('yard', 'Shipyard', { sub: 'new ships, your hangar, refits', act: () => { w.dialog = yardListNode(w, pl); } }));
  opts.push(opt('crew', 'Swap stations', {
    sub: c.flags.swapNudge ? 'Want a turn at another station?' : 'take turns', tone: c.flags.swapNudge ? 'nudge' : undefined,
    act: () => { c.flags.swapNudge = 0; emit(w, { type: 'openCrew', from: 'planet' }); w.dialog = hubNode(w, pl); },
  }));
  opts.push(opt('allegiance', 'Allegiance', {
    sub: !c.ally ? `what ${F.name} offer their allies` : c.ally === f ? 'you are their ALLY' : `you fly for the ${FACTIONS[c.ally].short}`,
    act: () => { w.dialog = allegianceNode(w, pl); },
  }));
  opts.push(opt('chat', `Chat with ${info.leader.name}`, { act: () => openChat(w, pl) }));
  opts.push(opt('launch', 'Launch', { act: () => launch(w) }));

  const d = dockInfo(w), here = d && d.planet === pl.id, notices = [];
  if (oath) notices.push(`${F.name} are ready to offer you the oath.`);
  if (story) notices.push('A story mission is waiting on the board.');
  if (here && d.repaired) notices.push('Home port patched you up for free.');
  if (here && d.topped) notices.push(`Topped up: ${d.topped} ordnance on the house.`);
  if (here && d.mk2) notices.push(info.role === 'yard' ? `New: the ${HULLS[`${f}2`].name} is for sale here.` : 'New: Mk II tech is for sale here.');
  if (tier === 'WARY') notices.push('Their tech bay is closed to you. A mission for them would help.');
  if (here && d.migrated) notices.push('Welcome back! Your old gear was traded in for gold.');
  notices.length = Math.min(3, notices.length);

  const key = greetKey(c, pl), next = NEXT_TIER[tier];
  return node('hub', 'hub', pl, [greeting(c, pl, key), ...notices].join('\n'), opts, {
    back: 'launch', mood: MOOD[key] || 'happy',
    data: {
      planet: pl.id, faction: f, tier, rep: c.rep[f], next: next ? { tier: next[0], at: next[1] } : null,
      role: info.role, roleName: info.roleName, leader: { name: info.leader.name, title: info.leader.title },
      ally: c.ally, isAllyPlanet: c.ally === f, isHome: c.homePort === pl.id, oathReady: oath,
      facilities: { tech: info.tech, yard: info.yard, service: info.service },
      mission: held ? { title: held.title, goal: held.goal || '' } : null,
      startHere, swapNudge: !!c.flags.swapNudge, notices,
    },
  });
}

// ---------------------------------------------------------------- fine (40 5.12)

export function fineNode(w, pl, lead = null) {
  const c = w.c, f = pl.faction;
  const fine = c.ally && rivalsOf(c.ally).includes(f) ? REP.fineRival : REP.fine;
  const broke = c.gold < fine;
  const opts = [
    opt('pay', broke ? 'Turn out your pockets and apologise' : f === 'pirates' ? 'Pay a bribe' : 'Pay a fine and apologise', {
      sub: broke ? `all ${c.gold} gold` : `${fine} gold`, cost: broke ? c.gold : fine,
      act: () => {
        pay(w, Math.min(c.gold, fine));
        setRep(w, f, REP.fineSetsTo, 'fine'); // WARY: the boards, patrols and HUD all hear about it
        emit(w, { type: 'ui', name: 'hail' });
        dockAndOpen(w, pl);
      },
    }),
    opt('leave', 'Leave quickly', { act: () => { w.dialog = null; if (w.player) w.player.invuln = 3; } }),
  ];
  const text = (lead ? `${lead}\n\n` : '') + GREET[pl.id].HOSTILE;
  return node('fine', 'fine', pl, text, opts, { back: 'leave', mood: 'angry', data: { fine, broke } });
}

// ---------------------------------------------------------------- missions: board, brief, abandon (40 5.4)

export function boardNode(w, pl) {
  const c = w.c, f = pl.faction, F = FACTIONS[f], tier = tierOf(c, f), q = c.quest;
  const rules = boardRules(c, pl), k = cls(c), cap = CLASS.levelCap[k - 1];
  const bigger = !q && c.rank > cap && k < 3 ? { cap, need: k === 1 ? 'frigate' : 'flagship' } : null;
  const progress = c.ally ? null : { rep: c.rep[f], repNeed: REP.trusted, missions: c.doneBy[f], missionsNeed: REP.trustedMissions };
  const back = toHub(w, pl);
  if (q) {
    const opts = [back, opt('abandon', 'Abandon this mission', { sub: 'no reward, and they will trust you a little less', act: () => { w.dialog = abandonConfirmNode(w, pl); } })];
    const active = { uid: q.id, tpl: `legacy:${q.type}`, title: q.title, giver: q.giver, giverPlanet: q.giverPlanet, target: q.target, gold: q.gold, bonusGold: 0, bonus: 'open', level: q.level, story: q.story || 0, stage: 0, stages: 1, goal: q.goal };
    return node('board', 'board', pl, `You are already on a mission: "${q.title}". Next: ${q.goal}.`, opts, { back: 'back', data: { rules, offers: [], active, progress, bigger } });
  }
  const offers = c.offers[pl.id] || (c.offers[pl.id] = genOffers(w, pl, missionLevel(c), legacyFinalTarget(c, pl)));
  const opts = offers.map((o, i) => opt(`offer:${i}`, (o.story ? '★ ' : '') + o.title, {
    sub: `${o.gold} gold`, tone: o.story ? 'star' : undefined, act: () => { w.dialog = briefNode(w, pl, o); },
  }));
  opts.push(back);
  let text;
  if (c.won) text = 'The war is over. These jobs are just for fun. And gold.';
  else if (tier === 'WARY') text = 'We have a couple of odd jobs. Do not touch anything.';
  else if (!c.ally && !pledgeReady(c, f)) text = `Here is what needs doing. (Earn our trust and we will offer you the oath: reputation ${c.rep[f]}/${REP.trusted}, missions ${c.doneBy[f]}/${REP.trustedMissions}.)`;
  else if (!c.ally) text = 'Here is what needs doing. And we have something bigger to ask you: see ALLEGIANCE.';
  else if (c.ally === f) {
    const left = Math.max(0, LEGACY_FINAL_GAP - c.story.sideSince);
    text = left ? `Here is what needs doing. ${left} more job(s) and the final battle will be ready.` : 'Here is what needs doing. The starred one matters most.';
  } else text = `You fly for the ${FACTIONS[c.ally].short}. We pay in gold, not trust.`;
  if (bigger) text += `\nBigger trouble needs a bigger ship. A ${bigger.need} opens level ${cap + 1} jobs (and level ${cap + 1} pay).`;
  return node('board', 'board', pl, text, opts, { back: 'back', data: { rules, offers: JSON.parse(JSON.stringify(offers)), active: null, progress, bigger } });
}

export function briefNode(w, pl, o) {
  const c = w.c;
  const opts = [
    opt('accept', 'Accept mission', {
      sub: `${o.gold} gold`,
      act: () => {
        c.quest = o;
        const list = c.offers[pl.id];
        if (list) c.offers[pl.id] = list.filter((x) => x !== o);
        c.flags.swapNudge = 0;
        emit(w, { type: 'ui', name: 'accept' });
        say(w, `New mission: ${o.goal}`, 'quest');
        emit(w, { type: 'save' });
        w.dialog = hubNode(w, pl);
      },
    }),
    opt('back', 'Not right now', { act: () => { w.dialog = boardNode(w, pl); } }),
  ];
  return node('brief', 'brief', pl, o.brief, opts, { back: 'back', mood: 'neutral', data: { offer: JSON.parse(JSON.stringify(o)) } });
}

export function abandonConfirmNode(w, pl) {
  const q = w.c.quest;
  const opts = [
    opt('no', 'Keep going', { act: () => { w.dialog = boardNode(w, pl); } }),
    opt('yes', 'Abandon it', { act: () => { abandonQuest(w); w.dialog = boardNode(w, pl); } }),
  ];
  const text = q ? `Abandon "${q.title}"? No reward, and ${FACTIONS[q.giver].name} will trust you a little less.` : 'Nothing to abandon.';
  return node('abandonConfirm', 'confirm', pl, text, opts, { back: 'no', mood: 'neutral', data: {} });
}

// ---------------------------------------------------------------- stores (40 5.5)

export function storesNode(w, pl) {
  const c = w.c, p = w.player, k = cls(c), info = PLANET_INFO[pl.id];
  const re = () => { w.dialog = storesNode(w, pl); };
  const biasOf = (cat) => { const b = info.bias[cat] ?? 1; return b < 1 ? -1 : b > 1 ? 1 : 0; };
  const items = [], opts = [];
  const add = (key, label, o, item) => { opts.push(opt(key, label, o)); if (item) items.push({ key, ...item, disabled: !!o.disabled, why: o.why || null }); };

  const missing = p && p.alive ? Math.max(0, 1 - p.hp / p.maxHp) : 0;
  const repairBase = Math.ceil(missing * STORE.repairPerClass * k);
  const rp = missing > 0 ? priceAt(c, pl, 'repair', repairBase) : 0;
  add('repair', `Repair hull (${Math.round((1 - missing) * 100)}%)`, {
    sub: missing <= 0 ? 'all good' : `${rp} gold`, cost: rp || undefined,
    disabled: missing <= 0 || c.gold < rp, why: missing <= 0 ? 'all good' : c.gold < rp ? 'Not enough gold' : null,
    act: () => { if (pay(w, rp)) { p.hp = p.maxHp; syncHull(c, p); } re(); },
  }, { name: 'Repair', have: Math.round((1 - missing) * 100), cap: 100, price: rp, base: repairBase, bias: biasOf('repair') });

  const consumable = (key, fillKey, name, have, cap, cat, base, field, extra = null) => {
    const price = priceAt(c, pl, cat, base);
    const full = have >= cap;
    const why1 = extra || (full ? (cat === 'rations' ? 'pantry full' : 'rack full') : c.gold < price ? 'Not enough gold' : null);
    add(key, `${name} (${have}/${cap})`, {
      sub: extra || (full ? why1 : `${price} gold`), cost: price, disabled: !!why1, why: why1,
      act: () => { if (have < cap && !extra && pay(w, price)) c[field]++; re(); },
    }, { name, have, cap, price, base, bias: biasOf(cat) });
    if (!fillKey) return;
    const n = extra ? 0 : Math.max(0, Math.min(cap - have, Math.floor(c.gold / price)));
    add(fillKey, fillKey === 'rationFill' ? `Fill up on ${name}` : 'Fill ordnance', {
      sub: n ? `${n} for ${price * n} gold` : extra || (full ? why1 : 'Not enough gold'), cost: n ? price * n : undefined,
      disabled: !n, why: n ? null : extra || (full ? why1 : 'Not enough gold'),
      act: () => { if (n && pay(w, price * n)) c[field] += n; re(); },
    });
  };
  consumable('ration', 'rationFill', info.rationName, c.rations, rationCap(c), 'rations', STORE.ration, 'rations');
  consumable('cell', null, 'Energy cell', c.cells, cellCap(c), 'cells', STORE.cell, 'cells');
  consumable('ord', 'ordFill', 'Ordnance', c.ordnance, ordnanceCap(k), 'ordnance', STORE.ordnance, 'ordnance', heavyUsesOrdnance(c) ? null : 'no heavy weapon needs it');
  const o = opts.find((x) => x.key === 'ord');
  if (!o.disabled) o.sub = `${o.sub} · 4 free with every docking`;
  opts.push(toHub(w, pl));
  const text = `${STORES_LINE[pl.id]}\nRations feed the repair crew. Energy cells power the warp drive and emergency recharges. Ordnance feeds heavy weapons.`;
  return node('stores', 'store', pl, text, opts, { back: 'back', data: { items } });
}

// ---------------------------------------------------------------- the temporary tech list (D41, 10 8.3)

// A refund for stripping a line here (null when there is nothing to strip or no shipyard here).
const stripRefund = (c, pl, line) => {
  const cur = c.ships[c.hull].tech[line];
  return cur ? Math.floor(cur.paid * refitRate(pl)) : null;
};

const FITTED = {
  gun: 'Fitted: {item}! WEAPONS: hold {fire} to try it.',
  heavy: 'Fitted: {item}! WEAPONS: press {heavy} to try it.',
  defense: 'Fitted: {item}! ENGINEER: press {gadget} to try it.',
  drive: 'Fitted: {item}! HELM: press {maneuver} to try it.',
};

export function techListNode(w, pl) {
  const c = w.c, info = PLANET_INFO[pl.id], tier = tierOf(c, pl.faction), rec = c.ships[c.hull];
  const re = () => { w.dialog = techListNode(w, pl); };
  const opts = LINES.map((line) => {
    const o = techOffer(c, pl, line), item = TECH[o.id];
    return opt(`buy:${line}`, `${item.name} Mk ${roman(Math.min(3, o.mk))}`, {
      // the second line says what this mark does (its card line); the price is already on the right
      sub: o.why || (item.card && item.card[Math.min(3, o.mk) - 1]) || `${o.price} gold`, hint: item.desc || '', disabled: !!o.why, why: o.why, cost: o.why ? undefined : o.price,
      act: () => {
        const now = techOffer(c, pl, line);
        if (now.why || !pay(w, now.price)) { emit(w, { type: 'ui', name: 'deny' }); re(); return; }
        const old = rec.tech[line];
        rec.tech[line] = { id: now.id, mk: now.mk, paid: (old ? old.paid : 0) + now.price };
        if (now.mk === 1 && TECH[now.id].usesOrdnance) c.ordnance = Math.max(c.ordnance, ordnanceCap(cls(c)));
        refitPlayerShip(w);
        emit(w, { type: 'install', line, id: now.id, mk: now.mk });
        say(w, now.mk === 1 ? FITTED[line].replace('{item}', TECH[now.id].name) : `Upgraded: ${TECH[now.id].name} Mk ${roman(now.mk)}.`, 'good');
        re();
      },
    });
  });
  if (info.yard) {
    for (const line of LINES) {
      const cur = rec.tech[line], refund = stripRefund(c, pl, line);
      const why = !cur ? 'nothing to strip' : tier === 'WARY' ? 'They do not trust you yet' : null;
      opts.push(opt(`strip:${line}`, cur ? `${LINE_LABEL[line]}: ${TECH[cur.id].name} Mk ${roman(cur.mk)}` : `${LINE_LABEL[line]}: ${line === 'gun' ? 'Plasma Repeater (stock)' : 'empty'}`, {
        sub: why || `+${refund} gold`, disabled: !!why, why,
        act: () => {
          const t = rec.tech[line];
          if (!t) { re(); return; }
          const back = Math.floor(t.paid * refitRate(pl));
          c.gold += back;
          rec.tech[line] = null;
          refitPlayerShip(w);
          emit(w, { type: 'refit', line, id: t.id });
          say(w, `Stripped the ${TECH[t.id].name}. +${back} gold.`, 'info');
          re();
        },
      }));
    }
  }
  opts.push(toHub(w, pl));
  return node('tech', 'talk', pl, TECH_LINE[pl.id], opts, { back: 'back', data: {} });
}

// ---------------------------------------------------------------- the temporary shipyard and hangar (20 §2)

const GATE_WHY = ['Needs NEUTRAL', 'Needs FRIENDLY', 'Allies only'];
function hullGate(c, pl, h) {
  const tier = tierOf(c, pl.faction);
  if (tier === 'WARY' || tier === 'HOSTILE') return 'They do not trust you yet';
  if (h.cls === 2 && tier !== 'FRIENDLY' && tier !== 'ALLIED') return GATE_WHY[1];
  if (h.cls === 3 && tier !== 'ALLIED') return GATE_WHY[2];
  return null;
}

export function yardListNode(w, pl) {
  const c = w.c, info = PLANET_INFO[pl.id];
  const re = () => { w.dialog = yardListNode(w, pl); };
  const opts = [];
  for (const id of info.hulls) {
    if (c.ships[id]) continue;
    const h = HULLS[id], price = priceAt(c, pl, 'hull', h.price);
    const why = hullGate(c, pl, h) || (c.gold < price ? 'Not enough gold' : null);
    opts.push(opt(`hull:${id}`, `${h.name} (class ${h.cls})`, {
      sub: why && why !== 'Not enough gold' ? why : `${price} gold`, hint: `${h.bias}. ${h.desc} ${h.perkLine}`,
      disabled: !!why, why, cost: price,
      act: () => {
        if (hullGate(c, pl, h) || !pay(w, price)) { re(); return; }
        syncHull(c, w.player);
        c.ships[id] = { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: price };
        c.hull = id; c.offers = {};
        makePlayerShip(w, pl);
        emit(w, { type: 'hullBuy', id });
        say(w, `New ship! The ${h.name} is yours. Find a tech bay and fit it out.`, 'good');
        tip(w, 'newhull', 'all', 'New ship, empty tech grid! Your old ship waits in the hangar. Bigger jobs will start turning up now.');
        if (Object.keys(c.ships).length >= 7 && !c.flags.fleetDone) { c.flags.fleetDone = 1; say(w, 'Fleet complete! General Boop woke up specially to be impressed.', 'good'); }
        re();
      },
    }));
  }
  const owned = Object.keys(c.ships).sort((a, b) => (a === c.hull ? -1 : b === c.hull ? 1 : 0));
  for (const id of owned) {
    const h = HULLS[id], s = c.ships[id], n = LINES.filter((l) => s.tech[l]).length;
    const flying = id === c.hull;
    opts.push(opt(`fly:${id}`, `${h.name} (class ${h.cls})`, {
      sub: flying ? 'flying it now' : `in your hangar · ${n} tech fitted · hull ${Math.round(s.hp * 100)}%`,
      disabled: flying, why: flying ? 'flying it now' : null,
      act: () => {
        if (c.hull === id) { re(); return; }
        syncHull(c, w.player);
        c.hull = id; c.offers = {};
        makePlayerShip(w, pl);
        topUpOrdnance(c);
        say(w, `Now flying the ${h.name}. All its tech is right where you left it.`, 'good');
        re();
      },
    }));
  }
  opts.push(toHub(w, pl));
  const text = `${YARD_LINE[pl.id]}\nYour fleet: ${owned.length} of 7. Swapping is free. The yard crew keeps them dusted.`;
  return node('yard', 'talk', pl, text, opts, { back: 'back', data: { flying: c.hull, fleet: { owned: owned.length, total: 7 }, refitRate: refitRate(pl) } });
}

// ---------------------------------------------------------------- chat (40 5.11)

export function chatNode(w, pl) {
  const c = w.c, lines = CHAT[pl.id], q = c.quest || c.mission;
  const uid = q ? (q.uid ?? q.id) : null;
  const counter = q && FACTIONS[q.target] && COUNTER[q.target] && c.flags.chatTip !== uid ? COUNTER[q.target] : null;
  const text = counter || lines[(c.chat[pl.id] || 0) % lines.length];
  const opts = [opt('more', 'Tell me more', { act: () => openChat(w, pl) }), toHub(w, pl, 'Interesting!')];
  return node('chat', 'talk', pl, text, opts, { back: 'back', data: {} });
}

// Shows the next chat line in order (no rng in menus), wrapping around; a mission's counter tip comes first, once.
function openChat(w, pl) {
  const c = w.c, q = c.quest || c.mission, n = chatNode(w, pl);
  const uid = q ? (q.uid ?? q.id) : null;
  if (q && FACTIONS[q.target] && COUNTER[q.target] && c.flags.chatTip !== uid) c.flags.chatTip = uid;
  else c.chat[pl.id] = ((c.chat[pl.id] || 0) + 1) % CHAT[pl.id].length;
  w.dialog = n;
}

// ---------------------------------------------------------------- allegiance (40 5.10) and the oath (3.5)

const PERK = {
  men: { id: 'destiny', name: 'Destiny Core', text: 'DESTINY CORE: +1 reactor power pip, for good.', line: 'DESTINY CORE installed: +1 power pip.' },
  plush: { id: 'stuffing', name: 'Emergency Stuffing', text: 'EMERGENCY STUFFING: once per trip, a blow that would destroy your ship leaves you at 30% hull instead.', line: 'EMERGENCY STUFFING packed: one free "nope" per trip.' },
  fantasy: { id: 'wingman', name: 'Fellowship Wingman', text: 'FELLOWSHIP WINGMAN: a brave Fantasy fighter flies beside you everywhere.', line: '{wing}, your wingman, is waiting in orbit.' },
  pirates: { id: 'plunder', name: 'Plunder', text: 'PLUNDER: double gold from every ship you defeat.', line: 'PLUNDER: double gold from every ship you defeat.' },
};
const perkOf = (f) => ({ id: PERK[f].id, name: PERK[f].name, text: PERK[f].text });
const mk3Names = (f) => LINES.map((l) => TECH[TECH_GRID[l][f]].name);

// Tiers the oath would change (or did change), other than the ally's own.
function consequences(c, f) {
  const out = [];
  for (const g of FACTION_IDS) {
    if (g === f) continue;
    let r = c.rep[g];
    if (rivalsOf(f).includes(g)) r += REP.pledgeHit;
    r = Math.max(-100, Math.min(REP.capPledged, r));
    const from = tierOf(c, g), to = tierOfRep(r);
    if (from !== to) out.push({ faction: g, from, to });
  }
  return out;
}

export function allegianceNode(w, pl) {
  const c = w.c, f = pl.faction, F = FACTIONS[f];
  const flag = HULLS[`${f}3`];
  let text;
  if (!c.ally) text = `Allies of ${F.name} get:\n• ${PERK[f].text}\n• Mk III ${F.short} tech\n• The flagship ${flag.name}\n• Our colours, a home port with free repairs, and patrols that fight for you\n• The story missions that decide the war\n\nThe oath is forever, and the other sides will cool toward you.\n\nTrust: ${c.rep[f]}/${REP.trusted}     Missions for us: ${c.doneBy[f]}/${REP.trustedMissions}`;
  else if (c.ally === f) text = `You are sworn allies of ${F.name}.\nHome port: ${PNAME[c.homePort]}.\n${PERK[f].text}\nStory: chapter ${c.story.chapter} of 3.`;
  else text = `You fly for the ${FACTIONS[c.ally].short}. We will trade with you, but our best is for our own.`;
  const ready = pledgeReady(c, f);
  const why = ready ? null : c.ally ? `You already fly for the ${FACTIONS[c.ally].short}`
    : c.rep[f] < REP.trusted ? `Needs ${REP.trusted - c.rep[f]} more reputation` : `Needs ${REP.trustedMissions - c.doneBy[f]} more mission(s) for us`;
  const opts = [opt('oath', '★ Take the oath', { tone: ready ? 'star' : undefined, disabled: !ready, why, sub: why || `become allies of ${F.name}`, act: () => { w.dialog = pledgeNode(w, pl, 1); } })];
  if (c.ally === f && c.homePort !== pl.id) opts.push(opt('sethome', `Make ${pl.name} our home port`, { act: () => { setHomePort(w, pl); w.dialog = allegianceNode(w, pl); } }));
  opts.push(toHub(w, pl));
  return node('allegiance', 'allegiance', pl, text, opts, {
    back: 'back',
    data: {
      faction: f, perk: perkOf(f), flagship: { id: flag.id, name: flag.name }, mk3: mk3Names(f),
      progress: { rep: c.rep[f], repNeed: REP.trusted, missions: c.doneBy[f], missionsNeed: REP.trustedMissions, ready },
      consequences: c.ally ? [] : consequences(c, f), ally: c.ally, isHome: c.homePort === pl.id,
    },
  });
}

const PLEDGE = {
  men: {
    speech: 'Crew. We have reviewed your file. It is forty pages long and mostly positive. The Men invite you to swear the Oath of Destiny and fly as one of us.',
    get: 'You get: the DESTINY CORE (+1 reactor power pip, for good), Mk III Men tech, the flagship Destiny, our colours on your hull, and a home port with free repairs.',
    swear: 'We are ready to swear',
    oath: 'Raise your right hand. No. Your OTHER right hand. Repeat after me: "I solemnly swear to..."',
    answers: [['...fulfil our destiny, on time and under budget.', 'Textbook. Welcome aboard.'],
      ['...fill in every form. Even Form 88-Q.', 'You read the forms? Nobody reads the forms. I am moved.'],
      ['...rule the galaxia, but tidily.', 'Tidily! Yes! They understand!']],
    title: 'ALLIED WITH THE MEN!', ok: 'For destiny!',
  },
  plush: {
    speech: 'Okay okay okay. We had a meeting. A CUDDLE meeting. And everybody agrees: you should be a Plushie! An honorary one. With a certificate!',
    get: 'You get: EMERGENCY STUFFING (once per trip, a blow that would pop your ship just... does not), Mk III Plushie tech, the flagship Big Hug, our colours on your hull, and a home port with free repairs and snacks.',
    swear: 'We want the certificate',
    oath: 'Put your paw on this very soft pillow and repeat after me: "I pinky-promise to..."',
    answers: [['...hug first and ask questions later.', 'PERFECT. That is the whole plan, actually.'],
      ['...never pop a bubble on purpose. Unless it is funny.', 'It is ALWAYS funny. You pass!'],
      ['...be cute. Menacingly cute.', 'Ooooh. Menacing. We like you.']],
    title: 'ALLIED WITH THE PLUSHIES!', ok: 'Group hug!',
  },
  fantasy: {
    speech: 'The Coalition has voted. The elves voted yes in a poem. The dwarves voted yes with a hammer. The orcs voted yes very loudly. We ask you to swear the Oath of the Free Folk.',
    get: 'You get: a FELLOWSHIP WINGMAN (a brave knight who flies beside you everywhere), Mk III Fantasy tech, the flagship Mountain King, our colours on your hull, and a home port with free repairs.',
    swear: 'We will swear it',
    oath: 'Place your hand upon this ancient and slightly sticky tome and repeat after me: "By star and stone, I swear to..."',
    answers: [['...defend the free, the small and the snack table.', 'The snack table! A true hero\'s priority.'],
      ['...beat up the power hungry. Politely at first.', 'Politely AT FIRST. The orcs are taking notes.'],
      ['...sit through the whole nine-hour song.', 'Nobody has ever sworn that. The elves are weeping with joy.']],
    title: 'ALLIED WITH THE FANTASY!', ok: 'To the feast!',
  },
  pirates: {
    speech: 'Right. Ye have robbed with us, run with us, and only overcharged us twice. Time to make it proper. Swear the Pirate\'s Oath and ye are crew of the Rock for life.',
    get: 'Ye get: PLUNDER (double gold from every ship ye sink), Mk III pirate tech, the flagship Kraken, our colours on yer hull, and a home port with free repairs.',
    swear: 'Aye, we will swear',
    oath: 'Hand on this treasure map. No peeking. Repeat after me: "I swear on me own gold to..."',
    answers: [['...share the loot fair and square. Squarish.', 'Squarish! Most honest thing ever said on this Rock.'],
      ['...never leave a crewmate behind. Or a coin.', 'ESPECIALLY not a coin. Welcome aboard!'],
      ['...say "Gimme gold" and mean it.', 'Arr. Brings a tear to me eye. The one without the patch.']],
    title: 'ALLIED WITH THE PIRATES!', ok: 'Gimme gold!',
  },
};

// The three oath nodes (40 3.5). step 3 takes extra = { reply, changed } from the answer that swore it.
export function pledgeNode(w, pl, step, extra = {}) {
  const c = w.c, f = pl.faction, F = FACTIONS[f], P = PLEDGE[f], flag = HULLS[`${f}3`];
  const conseq = step === 3 ? extra.changed || [] : consequences(c, f);
  const data = {
    step, faction: f, speech: step === 1 ? P.speech : null, perk: perkOf(f), flagship: { id: flag.id, name: flag.name }, mk3: mk3Names(f),
    homePort: pl.id, labPlanet: F.lab, yardPlanet: F.yard, consequences: conseq,
    preview: step === 3 ? { hull: c.hull, tech: shipTech(c.ships[c.hull]), livery: f } : { hull: c.hull, tech: shipTech(c.ships[c.hull]), livery: c.livery, wipeTo: f },
  };
  const o = { mood: 'happy', data };
  if (step === 1) {
    const lines = conseq.map((x) => `${FACTIONS[x.faction].name}: ${x.from} will become ${x.to}.`);
    lines.push('Everyone else: reputation is harder to earn from now on. This oath is forever.');
    const opts = [
      opt('swear', P.swear, { allHands: true, tone: 'star', act: () => { w.dialog = pledgeNode(w, pl, 2); } }),
      opt('later', 'Not yet', { act: () => { w.dialog = hubNode(w, pl); } }),
    ];
    return node('pledge1', 'pledge', pl, `${P.speech}\n\n${P.get}\n\n${lines.join('\n')}`, opts, { ...o, back: 'later' });
  }
  if (step === 2) {
    const opts = ['a', 'b', 'c'].map((k, i) => opt(k, P.answers[i][0], {
      act: () => {
        const changed = consequences(c, f);
        if (!pledge(w, f, pl)) { w.dialog = hubNode(w, pl); return; }
        w.dialog = pledgeNode(w, pl, 3, { reply: P.answers[i][1], changed });
      },
    }));
    opts.push(opt('back', 'Actually, hang on', { act: () => { w.dialog = hubNode(w, pl); } }));
    return node('pledge2', 'pledge', pl, P.oath, opts, { ...o, back: 'back' });
  }
  const perkLine = PERK[f].line.replace('{wing}', c.perk.wingName || 'Your wingman');
  const left = Math.max(0, LEGACY_FINAL_GAP - c.story.sideSince); // the v1 final stands in for the story until phase 3
  const text = [
    `"${extra.reply || P.answers[0][1]}"`, '', perkLine, `Your ship now flies ${F.short} colours.`,
    `Home port: ${PNAME[c.homePort] || pl.name}. Repairs here are free.`,
    `Mk III ${F.short} tech is unlocked at ${PNAME[F.lab]}. The flagship ${flag.name} is for sale at ${PNAME[F.yard]}.`,
    `Fly ${left} more mission(s) for anyone and the final battle will be on our board.`,
    ...conseq.map((x) => `${FACTIONS[x.faction].name}: now ${x.to}.`),
  ].join('\n');
  const opts = [opt('ok', P.ok, { act: () => { w.dialog = hubNode(w, pl); say(w, `You are now ALLIES of ${F.name}. Fly a few missions and the final battle will open up!`, 'quest'); } })];
  return node('pledge3', 'pledge', pl, text, opts, { ...o, back: 'ok', big: true, title: P.title });
}

// ---------------------------------------------------------------- victory (40 §11) and welcome (10.6)

const ENDING = {
  men: 'The {E} flagship is space dust. The Men now run the galaxia, exactly as their destiny (and your gunner) foretold. They have already scheduled 400 meetings about it. You are invited to all of them.',
  plush: 'The {E} flagship has been hugged into submission. It is pink now. The Plushies declare a galaxia-wide Hug Day, forever. Nobody could resist. Nobody really tried.',
  fantasy: 'The {E} flagship is firewood. The Coalition declares the galaxia FREE! The feast lasts eleven days. The elvish song about you lasts twelve.',
  pirates: 'The {E} flagship is scrap and you are the PIRATE KINGS. All the gold in the galaxia is now, technically, yours. Gimme gold indeed.',
};

function award(c) {
  if (c.deaths === 0) return 'Crew award: UNTOWABLE. The tow truck driver has never met you.';
  if (c.time < 1800) return 'Crew award: SPEEDY. Done before bedtime.';
  if (c.deaths >= 5) return 'Crew award: FREQUENT FLYERS. The tow truck driver sends a birthday card.';
  if (c.kills >= 80) return `Crew award: SPACE BROOM. You swept up ${c.kills} ships.`;
  return 'Crew award: SOLID CREW. Nobody fell out of the airlock.';
}

export function victoryNode(w, planet) {
  const c = w.c, f = c.won || c.ally, pl = planet || null;
  const E = c.story.enemy ? FACTIONS[c.story.enemy].short : 'enemy';
  const stats = { missions: c.missionsDone, kills: c.kills, deaths: c.deaths, minutes: Math.round(c.time / 60) };
  const text = `${ENDING[f].replace('{E}', E)}\n\nHelm, Weapons, Engineering: take a bow.\n\nMissions: ${stats.missions}   Ships defeated: ${stats.kills}   Tow trucks: ${stats.deaths}   Time: ${stats.minutes} min\n${award(c)}`;
  const opts = [
    opt('keep', 'Keep flying', { act: () => { w.dialog = null; } }),
    opt('new', 'Start a new crew', { act: () => { w.dialog = null; emit(w, { type: 'newGame' }); } }),
  ];
  return node('victory', 'victory', pl, text, opts, {
    back: 'keep', big: true, title: `VICTORY FOR ${FACTIONS[f].name.toUpperCase()}!`, mood: 'happy',
    data: { ally: f, enemy: c.story.enemy, stats, award: award(c) },
  });
}

export function welcomeNode(w, planet) {
  const c = w.c, pl = planet || null;
  let text = 'The galaxia had a refit while you were away.\n\n'
    + `• Your old upgrades and weapons were traded in for ${c.stats.v1Refund} gold.\n`
    + `• You are flying the ${HULLS[c.hull].name}. Ships carry their own tech now: visit a TECH BAY to fit it out.\n`
    + '• Shields have a FORE side and an AFT side. The engineer points them.\n'
    + '• When a faction trusts you it will offer an OATH. Allies get the best toys.\n\n'
    + 'Spend that gold before you pick a fight!';
  if (c.flags.lostPaperwork) text += '\n\nMission control lost your old paperwork, so your last mission was cancelled. No hard feelings.';
  const opts = [opt('ok', 'Let\'s fly!', { act: () => { w.dialog = null; } })];
  return node('welcome', 'welcome', pl, text, opts, {
    back: 'ok', title: 'WELCOME BACK, CREW!', mood: 'happy',
    data: { refund: c.stats.v1Refund, hull: c.hull, lostPaperwork: !!c.flags.lostPaperwork },
  });
}

// A one-line talk node that returns to the hub (a delivery handed in).
export function talkNode(w, pl, mood, text, okLabel = 'OK') {
  return node('missionTalk', 'talk', pl, text, [opt('ok', okLabel, { act: () => { w.dialog = hubNode(w, pl); } })], { back: 'ok', mood, data: {} });
}

// ---------------------------------------------------------------- v1 names and later nodes

export const planetDialog = (w, planet) => hubNode(w, planet); // v1 name (phase-1 harnesses)
export const serviceNode = () => null; // phase 3 (40 5.9)
