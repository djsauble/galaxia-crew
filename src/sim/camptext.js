// Every campaign string (40): tier messages, greetings and chat per planet, counter-play tips, the menu rows
// and lines of every planet node, services, the oath, perks, banners, encounters, the tow, endings, awards,
// the welcome text and the one tip registry (40 §7 plus the hull-perk rows of D4). Pure data and one pure
// helper; no imports. tests/strings.test.mjs walks every table here against its length limit.
//
// Tokens in braces are filled by the code that says the line, with fill(): names ({F} = FACTIONS[f].name,
// {short} / {ally} / {E} = FACTIONS[f].short, {planet}, {name}, {item}, {hull}, ...) and numbers ({gold},
// {toll}, {pct}, ...). Verb tokens ({hail}, {fire}, {focusAft}, {crew}, ...) are left in for the HUD, which
// swaps each one for the key chip of the seat that holds that verb (70 3.11).

// Fills {token}s from vars; tokens vars does not name (the verb tokens) are left as written.
export const fill = (s, vars) => s.replace(/\{([A-Za-z][\w ]*)\}/g, (m, k) => (vars && vars[k] != null ? String(vars[k]) : m));

// ---------------------------------------------------------------- reputation tiers (40 2.3)

// Said (tone good rising, warn falling) when a faction's tier changes, keyed `${from}>${to}`. {F} = FACTIONS[f].name.
// The six of 40 2.3, plus the jumps over a tier that a fine, forged papers or the oath can cause.
const UP_N = '{F} have stopped glaring at you. Their Mk I tech is for sale.';
const UP_F = '{F} now call you FRIENDS! Mk II tech and their frigate are for sale.';
const DOWN_W = '{F} are getting WARY of you. Their tech bays are closed until you make it up to them.';
const DOWN_H = '{F} are now HOSTILE! Their patrols will shoot on sight.';
export const TIER_MSG = {
  'WARY>NEUTRAL': UP_N,
  'NEUTRAL>FRIENDLY': UP_F,
  'FRIENDLY>NEUTRAL': '{F} have cooled off. No more Mk II or frigates from them for now.',
  'NEUTRAL>WARY': DOWN_W,
  'WARY>HOSTILE': DOWN_H,
  'HOSTILE>WARY': '{F} have agreed to stop shooting at you. Mostly.',
  'HOSTILE>NEUTRAL': '{F} have forgiven you. Mostly. Their Mk I tech is for sale.',
  'HOSTILE>FRIENDLY': UP_F,
  'WARY>FRIENDLY': UP_F,
  'FRIENDLY>WARY': DOWN_W,
  'NEUTRAL>HOSTILE': DOWN_H,
  'FRIENDLY>HOSTILE': DOWN_H,
};

// Tier badge colours (40 3.6), for screens that print a tier word.
export const TIER_COLOR = { HOSTILE: '#ff5a4a', WARY: '#ffb02e', NEUTRAL: '#b9c7ee', FRIENDLY: '#8dffa8', ALLIED: '#ffe27a' };

// ---------------------------------------------------------------- what each planet says (40 4.3)

// Greeting keys, first match wins (40 4.3): HOSTILE, WARY, HERO, HOME, ALLIED, OTHER ({ally} = the ally's
// short name), then the tier line. Leader mood: angry for HOSTILE, neutral for WARY and OTHER, else happy.
export const GREET = {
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
  // Scallywag Rock is always a pirate ally's home port: HOME on odd visits, ALLIED on even ones (40 4.3).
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

// Chat lines, shown in order one per press and wrapping (c.chat[planet] is the next index). The tips are
// for v2: shield focus, flanking, the tech grid, armor, ramming, power, and how each fleet fights.
export const CHAT = {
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
    { text: 'Navigation tip: the dashed line shows where gravity will take you. Give RADAR more power to see further ahead.',
      text3: 'Navigation tip: gravity pulls you toward every planet. Point the nose well clear of it and keep some speed.' },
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
    { text: 'Hit an engine and a ship cannot fly. Hit the helm and it cannot turn. Gunners can pick a part to target!',
      text3: 'Hit an engine and a ship cannot fly. Hit the helm and it cannot turn. Gunners, shoot at the part you want to break!' },
    'Stormcaller lightning leaps from ship to ship. Lovely against a crowd. Remember that when YOU fly in a crowd.',
    { text: 'Lock a target and look at its two shield bars, FORE and AFT. Shoot the side that is empty. The owls call this "being clever".',
      text3: 'Look at a ship, then at its two shield bars, FORE and AFT. Shoot the side that is empty. The owls call this "being clever".' },
    'Pirates fight up close with scrap and leave powder kegs behind them. Keep your distance, and never chase a pirate in a straight line.',
    { text: 'More RADAR power shows more: a longer lock range, a longer path line, and the weak points of your target. Knowledge is power. Power is also power.',
      text3: 'More RADAR power shows more: the scope sees further, and so do your gun sights. Knowledge is power. Power is also power.' },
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

// ---------------------------------------------------------------- counter-play (40 4.4, D3)

// The first CHAT line while a mission against a faction is held (once per mission), and the Owl Oracle's
// answer: one line per fleet, then one per archetype the mission spawns. The single copy (20 4.3).
export const COUNTER = {
  men: 'Fighting the Men? They hang back and ray you: keep your shields up and pointed at them, then get in close. Under those shields they are made of biscuit. Purple swirl? Fly out of it!',
  plush: 'Fighting the Plushies? They pile on and blow bubbles. Keep moving, pop free with your maneuver, shoot the little rockets, and finish one ship before you start the next.',
  fantasy: 'Fighting the Fantasy? All their shields are up front. Sidestep the glowing prow, then shoot them in the tail as they turn. Stay 600 away and the lightning cannot reach.',
  pirates: 'Fighting pirates? They dash in, blast you and run, dropping kegs. Never chase one in a straight line, pop the kegs from far away, and meet them nose to nose: that is their soft side.',
  bulwark: 'One of them is a bulwark: all shield in front, none behind, and it turns like a fridge. Go around.',
  outpost: 'The outpost hides behind shield generators. Break the generators first.',
  turret: 'Turrets turn slowly and cannot chase. Sit just outside their range, or zip past so close they cannot keep up.',
  flagship: 'A flagship. Bring snacks. It gets angrier as it breaks, and it reels for a moment each time: that is when you hit it hardest.',
  freighter: 'Freighters are slow and soft. Their escorts are neither.',
};

// ---------------------------------------------------------------- planet menus (40 §5)

// The planet's line at the top of Stores, the tech bay and the shipyard (40 5.5 to 5.7).
export const STORE_LINE = {
  whiskeron: 'Energy cells are cheap here. We make them by the bucket. Lunch is nutrient paste. It is beige.',
  vulpina: 'Everything is inventoried, labelled and fairly priced. Please queue.',
  hopperion: 'Cupcakes! Cheap! Things that go boom cost extra, because boom is not cute.',
  bambu: 'Snacks are cheap. Take lots. I counted them, so I will know.',
  grizzelda: 'Dents hammered out at half price. Ordnance is cheap too. We make it loud here.',
  quillhaven: 'The owls price everything fairly. The owls also watch you count your change.',
  scallywag: 'Everything\'s for sale and nothin\'s cheap. Except things that go boom. Got a lot of those.',
};
export const TECH_LINE = {
  whiskeron: 'Welcome to the tech bay. Every item was tested in the lab. Most of the lab is still there.',
  vulpina: 'Dockside fittings: Mk I only. For the fancy marks, see the Institute on Whiskeron.',
  hopperion: 'The Toy Workshop! Everything is hand-stitched and only a LITTLE bit dangerous.',
  bambu: 'We do Mk I fittings here. For Mk II and III, hop over to Hopperion. I would go myself but, you know. Naps.',
  grizzelda: 'The forge fits Mk I. The clever marks come from the Owlery on Quillhaven. Clever is not my department. Hammers are.',
  quillhaven: 'The Arcanum is open. Please do not read the spellbooks aloud. Especially not the red one.',
  scallywag: 'Step right up! All genuine pirate tech. Fell off the back of a starship. Several starships.',
};
export const YARD_LINE = {
  vulpina: 'Vulpina Fleet Yards. Every ship comes with a manual. Please read the manual.',
  bambu: 'The Stuffing Yards. We build them big, soft and surprisingly tough.',
  grizzelda: 'Ships forged here are built to last a thousand years. Or until an orc borrows one.',
  scallywag: 'Fine ships, barely stolen. Kick the hull plates if ye like.',
};

// Names the menus print for tech lines and marks.
export const LINE_LABEL = { gun: 'MAIN GUN', heavy: 'HEAVY WEAPON', defense: 'DEFENSE', drive: 'DRIVE' };
export const LINE_WORD = { gun: 'main gun', heavy: 'heavy weapon', defense: 'defense', drive: 'drive' };
export const MARK = ['', 'I', 'II', 'III'];

// Shared option words and disabled reasons (40 5.1 rule 3, 5.6, 5.7, 5.8).
export const WHY = {
  gold: 'Not enough gold',
  trust: 'They do not trust you yet',
  serviceWary: 'Come back when we like you',
  neutral: 'Needs NEUTRAL',
  friendly: 'Needs FRIENDLY',
  allies: 'Allies only',
  line: '{LINE} holds the {other}. Refit at a shipyard first.',
  max: 'Fully upgraded',
  yard: 'Mk I only here. See {lab}.',
  upgradeAt: 'Upgrade at {lab}',
  soldAt: 'Sold at {a} and {b}',
  soldAtRock: 'Sold at Scallywag Rock',
  nothing: 'nothing to strip',
  flying: 'flying it now',
  rations: 'Not enough rations',
};

// Each node's rows and lines, keyed by node id (40 5.3 to 5.12). {F} = FACTIONS[f].name, {short} its short name.
export const MENU = {
  title: '{planet} · {roleName}', // every planet dialog's title bar (40 3.6)
  back: 'Back',
  gold: '{n} gold',
  hub: {
    oath: '★ Take the oath', oathSub: 'become allies of {F}',
    missions: 'Missions', missionsSub: 'earn gold and friends', missionsHeld: 'one in progress',
    missionsStory: '★ story mission waiting', missionsStart: 'START HERE: earn gold and friends',
    stores: 'Stores', storesSub: 'repairs, snacks, cells, ordnance',
    tech: 'Tech bay', techFull: '{short} tech, Mk I to III', techBasic: 'Mk I fittings only', techWary: 'closed to you (look only)',
    yard: 'Shipyard', yardSub: 'new ships, your hangar, refits',
    crew: 'Swap stations', crewSub: 'take turns', crewNudge: 'Want a turn at another station?',
    allegiance: 'Allegiance', allegianceFree: 'what {F} offer their allies', allegianceAlly: 'you are their ALLY',
    allegianceOther: 'you fly for the {ally}',
    chat: 'Chat with {leader}',
    launch: 'Launch',
  },
  // Hub notices, in this order, at most three per dock (40 5.3).
  notice: {
    oath: '{F} are ready to offer you the oath.',
    story: 'A story mission is waiting on the board.',
    homeRepair: 'Home port patched you up for free.',
    topUp: 'Topped up: {n} ordnance on the house.',
    mk2Lab: 'New: Mk II tech is for sale here.',
    mk2Yard: 'New: the {hull} is for sale here.',
    wary: 'Their tech bay is closed to you. A mission for them would help.',
    migrated: 'Welcome back! Your old gear was traded in for gold.',
  },
  board: {
    held: 'You are already on a mission: "{title}". Next: {goal}.',
    won: 'The war is over. These jobs are just for fun. And gold.',
    wary: 'We have a couple of odd jobs. Do not touch anything.',
    free: 'Here is what needs doing. (Earn our trust and we will offer you the oath: reputation {rep}/50, missions {n}/4.)',
    oath: 'Here is what needs doing. And we have something bigger to ask you: see ALLEGIANCE.',
    storyReady: 'Here is what needs doing. The starred one matters most.',
    storyLocked: 'Here is what needs doing. {k} more job(s) and the next story mission will be ready.',
    other: 'You fly for the {ally}. We pay in gold, not trust.',
    bigger: 'Bigger trouble needs a bigger ship. A {need} opens level {lv} jobs (and level {lv} pay).',
    star: '★ ', offerSub: '{gold} gold', bonusSub: ' +{bonus} bonus',
    locked: '★ Chapter {n}', lockedWhy: 'Finish {k} more mission(s) first',
    abandon: 'Abandon this mission', abandonSub: 'no reward, and they will trust you a little less',
  },
  brief: { accept: 'Accept mission', acceptSub: '{gold} gold', back: 'Not right now', accepted: 'New mission: {goal}' },
  abandonConfirm: {
    text: 'Abandon "{title}"? No reward, and {F} will trust you a little less.',
    no: 'Keep going', yes: 'Abandon it',
  },
  stores: {
    note: 'Rations feed the repair crew. Energy cells power the warp drive and emergency recharges. Ordnance feeds heavy weapons.',
    repair: 'Repair hull ({pct}%)', repairDone: 'all good',
    ration: '{name} ({have}/{cap})', rationFull: 'pantry full', rationFill: 'Fill up on {name}',
    cell: 'Energy cell ({have}/{cap})', cellName: 'Energy cell', rackFull: 'rack full',
    ord: 'Ordnance ({have}/{cap})', ordName: 'Ordnance', ordSub: '{p} gold · 4 free with every docking', ordNone: 'no heavy weapon needs it',
    ordFill: 'Fill ordnance', fillSub: '{n} for {total} gold', repairName: 'Repair',
  },
  tech: {
    buy: '{item} Mk {mk}',
    confirm1: 'Fit the {item}? It becomes this ship\'s {LINE}, and the other three {line} choices lock for this ship. A shipyard can strip it later for a partial refund.',
    confirmGun: 'Your Plasma Repeater goes in a box. The box goes in the bin.',
    yes1: 'Fit it!', no1: 'Let me think',
    confirmUp: 'Upgrade the {item} to Mk {mk} for {price} gold?',
    yesUp: 'Upgrade!', noUp: 'Not yet',
    stock: 'Plasma Repeater (stock)',
  },
  // Said (tone good) after a purchase; the verb tokens become key chips (40 5.6).
  fitted: {
    gun: 'Fitted: {item}! WEAPONS: hold {fire} to try it.',
    heavy: 'Fitted: {item}! WEAPONS: press {heavy} to try it.',
    defense: 'Fitted: {item}! ENGINEER: press {gadget} to try it.',
    drive: 'Fitted: {item}! HELM: press {maneuver} to try it.',
    up: 'Upgraded: {item} Mk {mk}.',
  },
  yard: {
    fleet: 'Your fleet: {owned} of 7. Swapping is free. The yard crew keeps them dusted.',
    hull: '{name} (class {n})',
    hangarSub: 'in your hangar · {k} tech fitted · hull {pct}%',
    refit: 'Refit', refitSub: 'strip a tech line, {pct}% back',
    confirm: 'Buy the {name} for {price} gold? It arrives with an EMPTY tech grid. Your {old} flies to the hangar with all its tech, and you can swap back at any shipyard.',
    yes: 'Buy it!', no: 'Let me think',
    bought: 'New ship! The {name} is yours. Find a tech bay and fit it out.',
    flown: 'Now flying the {name}. All its tech is right where you left it.',
    fleetDone: 'Fleet complete! General Boop woke up specially to be impressed.',
  },
  refit: {
    text: 'Pick a line to strip. You get {pct}% of what you paid back, and the line is free again.',
    line: '{LINE}: {item} Mk {mk}', stock: '{LINE}: Plasma Repeater (stock)', empty: '{LINE}: empty', sub: '+{refund} gold',
    confirm: 'Strip the {item} Mk {mk} off your {hull}? You get {refund} gold back and the line returns to {left}.',
    leftStock: 'the stock Plasma Repeater', leftEmpty: 'empty',
    yes: 'Strip it', no: 'Keep it',
    stripped: 'Stripped the {item}. +{refund} gold.',
  },
  allegiance: {
    free: 'Allies of {F} get:\n• {perk}\n• Mk III {short} tech\n• The flagship {flagship}\n• Our colours, a home port with free repairs, and patrols that fight for you\n• The story missions that decide the war\n\nThe oath is forever, and the other sides will cool toward you.\n\nTrust: {rep}/50     Missions for us: {n}/4',
    ally: 'You are sworn allies of {F}.\nHome port: {home}.\n{perk}\nStory: chapter {chapter} of 3.',
    other: 'You fly for the {ally}. We will trade with you, but our best is for our own.',
    oath: '★ Take the oath',
    needRep: 'Needs {x} more reputation', needMissions: 'Needs {k} more mission(s) for us', flyOther: 'You already fly for the {ally}',
    sethome: 'Make {planet} our home port',
    homeMoved: 'Home port moved to {planet}. The pantry and the free repairs come with it.',
  },
  chat: { more: 'Tell me more', back: 'Interesting!' },
  fine: {
    pay: 'Pay a fine and apologise', bribe: 'Pay a bribe', broke: 'Turn out your pockets and apologise',
    sub: '{fine} gold', brokeSub: 'all {gold} gold',
    leave: 'Leave quickly',
    dumped: 'The tow truck dumps you here and leaves, quickly.',
  },
  missionTalk: { ok: 'Happy to help' },
};

// ---------------------------------------------------------------- signature services (40 4.3, 5.9)

// name: the hub row and the node title. text: the node text. buy: the purchase option; active: its sub while
// the boost is on. after: said (tone good) after buying. Prices are PLANET_INFO[id].servicePrice.
export const SERVICE = {
  overclock: {
    name: 'Reactor Overclock',
    text: 'We can overclock your reactor. One extra power pip until your next mission is done. Side effects include humming, glowing and feeling extremely clever.',
    buy: 'Overclock the reactor', active: 'already humming',
    after: 'Reactor overclocked: +1 power pip until the next mission ends.',
  },
  insurance: {
    name: 'Destiny Insurance',
    text: 'Destiny Insurance. Pay now, explode later, and the tow truck is on us. Please complete Form 88-Q. In triplicate.',
    buy: 'Buy tow insurance', active: 'already insured',
    after: 'Insured! Your next tow truck is free.',
  },
  glitter: {
    name: 'Glitter Wash',
    text: 'The Glitter Wash! Your ship will SPARKLE. Bullies get so distracted that your tricks work better. Also it is just really pretty.',
    buy: 'Glitter Wash', active: 'already sparkly',
    after: 'So sparkly! Encounter tricks are more likely to work.',
  },
  buffet: {
    name: 'Bamboo Buffet',
    text: 'All-you-can-eat bamboo buffet. One price. It fills your pantry AND your repair crew. A full crew fixes things faster. This is science. I think.',
    buy: 'Buffet for the whole crew', active: 'still full',
    after: 'Burp. Rations full. Repairs are 50% faster until the next mission ends.',
  },
  reforge: {
    name: 'The Great Reforge',
    text: 'The Great Forge wastes nothing. Strip a line here and get most of your gold back. Eighty percent, and a free biscuit.',
    open: 'Strip a tech line', openSub: '80% back',
  },
  oracle: {
    name: 'The Owl Oracle',
    text: 'The Owl Oracle sees much. Mostly mice. But also your enemies. Fifteen gold, please. The owl does not work for free.',
    ask: 'Ask about our mission', noMission: 'Take a mission first', spoken: 'The owl has already spoken',
    result: 'The owl blinks slowly. It says:\n\n"{intel}"\n\n{counter}\n{archetypes}',
    intel: 'You will face {F}: {list}',
    fog: 'The owl sees only fog. And a mouse. No charge.',
    ok: 'Thank you, owl',
    // {intel} counts, largest first, with these plain names (one, many); a flagship is always "a flagship".
    names: {
      scout: ['scout', 'scouts'], fighter: ['fighter', 'fighters'], frigate: ['frigate', 'frigates'],
      bulwark: ['bulwark', 'bulwarks'], freighter: ['freighter', 'freighters'], turret: ['turret', 'turrets'],
      outpost: ['outpost', 'outposts'], gen: ['shield generator', 'shield generators'], flagship: ['a flagship', 'flagships'],
    },
  },
  papers: {
    name: 'Honest Mabel\'s Slightly Forged Papers',
    text: 'Honest Mabel\'s Slightly Forged Papers. One stamp and a grumpy faction forgets everything. Well. Forgets most things.',
    label: 'Clean record with {F}', fine: 'they like you fine',
    after: 'Honest Mabel: "There. You are now a retired florist. Do not get it wet."',
  },
};

// ---------------------------------------------------------------- ally perks (40 3.3, 3.5, 5.10)

// text: the {PERK} line of the ALLEGIANCE node; line: the pledge3 line ({wingName} for the Fantasy).
export const PERK = {
  men: { id: 'destiny', name: 'Destiny Core', text: 'DESTINY CORE: +1 reactor power pip, for good.', line: 'DESTINY CORE installed: +1 power pip.' },
  plush: { id: 'stuffing', name: 'Emergency Stuffing', text: 'EMERGENCY STUFFING: once per trip, a blow that would destroy your ship leaves you at 30% hull instead.', line: 'EMERGENCY STUFFING packed: one free "nope" per trip.' },
  fantasy: { id: 'wingman', name: 'Fellowship Wingman', text: 'FELLOWSHIP WINGMAN: a brave Fantasy fighter flies beside you everywhere.', line: '{wingName}, your wingman, is waiting in orbit.' },
  pirates: { id: 'plunder', name: 'Plunder', text: 'PLUNDER: double gold from every ship you defeat.', line: 'PLUNDER: double gold from every ship you defeat.' },
};

// What the perks and the hull perks say in flight (40 3.3, 20 1.3). {name} = the wingman's name.
export const PERK_SAY = {
  stuffing: 'POOF! Emergency stuffing! We are still here. Dock anywhere to re-stuff.',
  wingHello: '{name}: "Wingman reporting! I brought snacks and a sword."',
  wingLaunch: ['{name}: "Onward!"', '{name}: "For the snack table!"', '{name}: "I shall guard your left. Or right. One of them."'],
  wingDown: '{name}: "A mere dent! I shall meet you at the next port!"',
  plunder: 'PLUNDER +{n}',
  keepersOrd: 'FINDERS KEEPERS! +1 ordnance',
  keepersRation: 'FINDERS KEEPERS! +1 ration',
  keepersGold: 'FINDERS KEEPERS! +5 gold',
};

// ---------------------------------------------------------------- the oath (40 3.5)

// pledge1 text: `${speech}\n\n${get}\n\n${conseq lines}`; pledge2: oath, then the three answers (a, b, c) and
// their replies; pledge3: title, ok and the lines of PLEDGE_TEXT.
export const PLEDGE = {
  men: {
    speech: 'Crew. We have reviewed your file. It is forty pages long and mostly positive. The Men invite you to swear the Oath of Destiny and fly as one of us.',
    get: 'You get: the DESTINY CORE (+1 reactor power pip, for good), Mk III Men tech, the flagship Destiny, our colours on your hull, and a home port with free repairs.',
    swear: 'We are ready to swear',
    oath: 'Raise your right hand. No. Your OTHER right hand. Repeat after me: "I solemnly swear to..."',
    answers: [
      ['...fulfil our destiny, on time and under budget.', 'Textbook. Welcome aboard.'],
      ['...fill in every form. Even Form 88-Q.', 'You read the forms? Nobody reads the forms. I am moved.'],
      ['...rule the galaxia, but tidily.', 'Tidily! Yes! They understand!'],
    ],
    title: 'ALLIED WITH THE MEN!', ok: 'For destiny!',
  },
  plush: {
    speech: 'Okay okay okay. We had a meeting. A CUDDLE meeting. And everybody agrees: you should be a Plushie! An honorary one. With a certificate!',
    get: 'You get: EMERGENCY STUFFING (once per trip, a blow that would pop your ship just... does not), Mk III Plushie tech, the flagship Big Hug, our colours on your hull, and a home port with free repairs and snacks.',
    swear: 'We want the certificate',
    oath: 'Put your paw on this very soft pillow and repeat after me: "I pinky-promise to..."',
    answers: [
      ['...hug first and ask questions later.', 'PERFECT. That is the whole plan, actually.'],
      ['...never pop a bubble on purpose. Unless it is funny.', 'It is ALWAYS funny. You pass!'],
      ['...be cute. Menacingly cute.', 'Ooooh. Menacing. We like you.'],
    ],
    title: 'ALLIED WITH THE PLUSHIES!', ok: 'Group hug!',
  },
  fantasy: {
    speech: 'The Coalition has voted. The elves voted yes in a poem. The dwarves voted yes with a hammer. The orcs voted yes very loudly. We ask you to swear the Oath of the Free Folk.',
    get: 'You get: a FELLOWSHIP WINGMAN (a brave knight who flies beside you everywhere), Mk III Fantasy tech, the flagship Mountain King, our colours on your hull, and a home port with free repairs.',
    swear: 'We will swear it',
    oath: 'Place your hand upon this ancient and slightly sticky tome and repeat after me: "By star and stone, I swear to..."',
    answers: [
      ['...defend the free, the small and the snack table.', 'The snack table! A true hero\'s priority.'],
      ['...beat up the power hungry. Politely at first.', 'Politely AT FIRST. The orcs are taking notes.'],
      ['...sit through the whole nine-hour song.', 'Nobody has ever sworn that. The elves are weeping with joy.'],
    ],
    title: 'ALLIED WITH THE FANTASY!', ok: 'To the feast!',
  },
  pirates: {
    speech: 'Right. Ye have robbed with us, run with us, and only overcharged us twice. Time to make it proper. Swear the Pirate\'s Oath and ye are crew of the Rock for life.',
    get: 'Ye get: PLUNDER (double gold from every ship ye sink), Mk III pirate tech, the flagship Kraken, our colours on yer hull, and a home port with free repairs.',
    swear: 'Aye, we will swear',
    oath: 'Hand on this treasure map. No peeking. Repeat after me: "I swear on me own gold to..."',
    answers: [
      ['...share the loot fair and square. Squarish.', 'Squarish! Most honest thing ever said on this Rock.'],
      ['...never leave a crewmate behind. Or a coin.', 'ESPECIALLY not a coin. Welcome aboard!'],
      ['...say "Gimme gold" and mean it.', 'Arr. Brings a tear to me eye. The one without the patch.'],
    ],
    title: 'ALLIED WITH THE PIRATES!', ok: 'Gimme gold!',
  },
};

// The generated parts of the oath nodes (40 3.5). {F} = FACTIONS[f].name, {short} its short name.
export const PLEDGE_TEXT = {
  later: 'Not yet',
  back: 'Actually, hang on',
  conseq: '{F}: {from} will become {to}.',
  conseqEnd: 'Everyone else: reputation is harder to earn from now on. This oath is forever.',
  reply: '"{reply}"',
  colours: 'Your ship now flies {short} colours.',
  home: 'Home port: {planet}. Repairs here are free.',
  unlocks: 'Mk III {short} tech is unlocked at {lab}. The flagship {flagship} is for sale at {yard}.',
  story: 'A story mission is waiting on the board.',
  rival: '{F}: now {tier}.',
  // said (tone quest) when pledge3 closes
  after: 'You are now ALLIES of {F}. Check the mission board for your first story mission!',
};

// ---------------------------------------------------------------- how allegiance is shown (40 3.6)

// allegianceView(c).banner: unpledged by origin, pledged by ally, won by the faction won for. At most 30 (70 3.2).
export const BANNER = {
  free: { adventurers: 'FREE AGENTS', pirates: 'FREELANCE SCOUNDRELS' },
  ally: { men: 'CREW OF DESTINY', plush: 'HONORARY PLUSHIES', fantasy: 'CHAMPIONS OF THE FREE', pirates: 'CREW OF THE ROCK' },
  won: { men: 'RULERS OF THE GALAXIA (TIDILY)', plush: 'HUGGERS OF THE GALAXIA', fantasy: 'HEROES OF THE FREE GALAXIA', pirates: 'PIRATE KINGS' },
};

// Planet labels: `{short} · {tier}` plus these (40 3.6); patrol name plates on the crew's team.
export const LABEL = { sep: ' · ', home: 'HOME', rival: 'RIVAL', allyPatrol: 'ALLY PATROL', backup: 'BACKUP' };

// ---------------------------------------------------------------- what the campaign says in flight (40 §2, §3, §8, 10.3)

// {F} = FACTIONS[f].name (patrol lines use the short name, {short}).
export const MSG = {
  provoked: 'You attacked {F}! They will remember that.',
  patrolWary: '{short} patrol: "We are watching you. Keep your hands where our scanners can see them."',
  patrolBackup: '{short} patrol: "Friends in trouble! Moving to assist."',
  patrolAllied: '{short} patrol: "Welcome back, allies. The lane is clear."',
  cantDock: 'Can\'t dock while enemies are near!',
  homeRepair: 'Home port patched you up for free.',
  rationsOut: 'ENGINEER: out of rations! Repairs are slow until we restock.',
  warped: 'Warped to {planet}!',
  complete: 'MISSION COMPLETE! +{gold} gold.',
  completeRep: 'MISSION COMPLETE! +{gold} gold. {short} like you more.',
  abandoned: 'Mission abandoned. {F} trust you a little less.',
  abandonedAlly: 'Mission abandoned.',
  lostPaperwork: 'Mission control lost your paperwork. Pick a fresh mission at any planet.',
};

// The tow truck (40 §8): the bill line by case (tone warn), then the finale hint (tone info).
export const TOW_MSG = {
  first: 'Rescued and patched up at {planet}. First tow is free! (The driver is a fan.)',
  insured: 'Rescued at {planet}. Destiny Insurance paid the tow truck. Form 88-Q: approved.',
  family: 'Your {ally} friends towed you home to {planet}. No charge for family.',
  fee: 'Rescued and patched up at {planet}. The tow truck cost {n} gold.',
  finale: 'That flagship is a monster. Your allies\' shipyard has one of your own...',
};

// ---------------------------------------------------------------- victory (40 §11)

// {E} = the story enemy's short name. Each matches how its finale ends (the Plushies hug the flagship).
export const ENDING = {
  men: 'The {E} flagship is space dust. The Men now run the galaxia, exactly as their destiny (and your gunner) foretold. They have already scheduled 400 meetings about it. You are invited to all of them.',
  plush: 'The {E} flagship has been hugged into submission. It is pink now. The Plushies declare a galaxia-wide Hug Day, forever. Nobody could resist. Nobody really tried.',
  fantasy: 'The {E} flagship is firewood. The Coalition declares the galaxia FREE! The feast lasts eleven days. The elvish song about you lasts twelve.',
  pirates: 'The {E} flagship is scrap and you are the PIRATE KINGS. All the gold in the galaxia is now, technically, yours. Gimme gold indeed.',
};

// The crew award, first match: no tows, under 30 minutes, 5+ tows, 80+ kills, otherwise.
export const AWARD = {
  untowable: 'Crew award: UNTOWABLE. The tow truck driver has never met you.',
  speedy: 'Crew award: SPEEDY. Done before bedtime.',
  frequent: 'Crew award: FREQUENT FLYERS. The tow truck driver sends a birthday card.',
  broom: 'Crew award: SPACE BROOM. You swept up {kills} ships.',
  solid: 'Crew award: SOLID CREW. Nobody fell out of the airlock.',
};

// victory node: `${ENDING}\n\n${bow}\n\n${stats}\n${AWARD}`; title with {F} = FACTIONS[ally].name upper case.
export const VICTORY = {
  title: 'VICTORY FOR {F}!',
  bow: 'Helm, Weapons, Engineering: take a bow.',
  stats: 'Missions: {missions}   Ships defeated: {kills}   Tow trucks: {deaths}   Time: {minutes} min',
  keep: 'Keep flying', new: 'Start a new crew',
};

// ---------------------------------------------------------------- the welcome back (40 10.6)

export const WELCOME = {
  title: 'WELCOME BACK, CREW!',
  text: 'The galaxia had a refit while you were away.\n\n'
    + '• Your old upgrades and weapons were traded in for {refund} gold.\n'
    + '• You are flying the {hull}. Ships carry their own tech now: visit a TECH BAY to fit it out.\n'
    + '• Shields have a FORE side and an AFT side. The engineer points them.\n'
    + '• When a faction trusts you it will offer an OATH. Allies get the best toys.\n\n'
    + 'Spend that gold before you pick a fight!',
  lost: '\n\nMission control lost your old paperwork, so your last mission was cancelled. No hard feelings.',
  ok: 'Let\'s fly!',
};

// ---------------------------------------------------------------- random encounters (40 §6)

// Per kind: text (the hail), then one entry per option key: label, say (the reply when it goes well, or the
// only reply) and fail (when a trick or a gamble goes badly). {name} = the speaker, {nameA} / {nameB} the two
// recruiters. Encounter replies are said to the whole crew.
export const ENC = {
  title: 'INCOMING TRANSMISSION',
  cost: '{n} gold',
  shakedown: {
    text: 'Gimme gold.',
    pay: { label: 'Give him {toll} gold', say: '{name}: "Pleasure doing business."' },
    no: { label: 'Say no', say: '{name}: "Then we take it!"' },
    shoe: { label: 'Tell him his shoe is untied and run', say: '{name}: "My shoe? Where?!"  ...RUN!', fail: '{name}: "I am wearing BOOTS. Get them!"' },
  },
  customs: {
    text: 'Routine inspection. You are parked in space without a permit. The space-parking fee is {fee} gold.',
    textTech: 'Routine inspection. Our scanner shows {n} piece(s) of non-regulation tech and no space-parking permit. The fee is {fee} gold.',
    pay: { label: 'Pay the {fee} gold fee', say: '{name}: "Thank you for your compliance."' },
    hat: { label: 'Compliment his very official hat', say: '{name}: "It IS a good hat. Move along."', fail: '{name}: "Flattery is a Class 2 offence."' },
    refuse: { label: 'Refuse and fly off', say: '{name}: "This is going in my report."', fail: '{name}: "Then you leave us no choice."' },
  },
  hugtax: {
    text: 'HUG TAX! You owe us one (1) hug. Or 2 rations. We are VERY hungry and VERY cuddly.',
    snacks: { label: 'Give them 2 rations', sub: '2 rations', say: '{name}: "Snacks! You are our favourite!"' },
    hug: { label: 'Send a hug over the radio', say: '{name}: "Awwww! Hug received."', fail: '{name}: "That hug was TOO GOOD. We must hug your ship!"' },
    no: { label: 'No hugs. We are busy', say: '{name}: "Then have some GLITTER!" (Sensors jammed!)' },
  },
  bard: {
    text: 'Hail, travelers! Wouldst thou hear the Ballad of the Brave Little Asteroid? It has only two hundred verses.',
    listen: { label: 'Listen politely to all of it', say: '{name}: "Such a fine audience! Take these 12 gold."' },
    tip: { label: 'Tip the bard 10 gold and wave', say: '{name}: "Generous! Fare thee well."' },
    dragon: { label: 'Shout "LOOK, A DRAGON!" and fly away', say: '{name}: "A dragon?! Where? WHERE?"', fail: '{name}: "There is no dragon. The orcs are very disappointed in you."' },
  },
  hunters: {
    text: 'Halt! By order of {F}, you owe {fine} gold in fines for being such a nuisance.',
    textPirate: 'Pirates! By order of {F}, hand over {fine} gold in fines for being so... piratey.',
    pay: { label: 'Pay the {fine} gold fine', say: '{name}: "Crime does not pay. You do."' },
    no: { label: 'Say no', say: '{name}: "Open fire!"' },
    whale: { label: 'Point behind them: "Is that a space whale in a top hat?"', say: '{name}: "Where?! I love those!"  ...RUN!', fail: '{name}: "Nice try. Open fire!"' },
  },
  recruiters: {
    text: '{nameA}: "Join {A}! We have {pitchA}!"\n{nameB}: "Do NOT listen! Join {B}! We have {pitchB}!"',
    pitch: { men: 'a pension plan and matching hats', plush: 'hugs and a certificate', fantasy: 'feasts and a nine-hour theme song', pirates: 'gold. Mostly yours. Partly' },
    a: { label: 'Tell {shortA} their offer is lovely', say: '{nameB}: "Hmph. Their hats are not even that good."' },
    b: { label: 'Tell {shortB} their offer is lovely', say: '{nameA}: "We will remember this. Fondly, but still."' },
    both: { label: 'Say you are still shopping around', say: 'Both: "Playing hard to get. We respect that."', fail: 'They leave in a huff. Two huffs, in formation.' },
    after: 'A faction offers its oath once it trusts you: reputation 50 and 4 missions for them.',
  },
  carepackage: {
    snacksSub: '+4 rations', cellSub: '+1 energy cell', hullSub: '+30% hull', lootSub: '+{loot} gold',
    men: { courier: 'Lt. Ledger', text: 'Scheduled resupply for allied vessel. Please select ONE item. Sign here, here, and here.', snacks: 'Regulation lunches', cell: 'One energy cell, inspected', third: 'Field repair drone', bye: 'Delivery complete. Four seconds early.' },
    plush: { courier: 'Sir Buttons', text: 'SURPRISE! We packed you a care package! Pick ONE. We hugged all three, so they are a bit squashed.', snacks: 'Cupcakes', cell: 'A very fizzy energy cell', third: 'Emergency stitches', bye: 'Byeee! Do not forget to hug your engineer!' },
    fantasy: { courier: 'Hilda Hammertoe', text: 'Hail, champions! The Coalition sends gifts. Hilda carried them all the way. Hilda only dropped one. On her toe. Please choose.', snacks: 'Travel stew', cell: 'Bottled lightning', third: 'Dwarven patch plates', bye: 'Fare well, champions! Mind your toes.' },
    pirates: { courier: 'Mad Maggie Marmalade', text: 'Oi! Sally sent yer share. Pick one, the rest is mine. Them\'s the rules I just made up.', snacks: 'Mystery jerky', cell: 'A "found" energy cell', third: 'Yer cut of the loot', bye: 'Pleasure not robbin\' ye!' },
    say: '{name}: "{bye}"',
  },
  loyalty: {
    text: {
      men: 'Vessel in {ally} colours: you are flying an unapproved paint scheme in a Men shipping lane. The wrong-colours toll is {toll} gold.',
      plush: 'Hey! Those are {ally} colours! You were supposed to be OUR friends! We are very hurt. {toll} gold might make us less hurt.',
      fantasy: 'Hold! You bear the banner of the {ally}. The Coalition demands a toll of {toll} gold, or a very good explanation.',
    },
    pay: { label: 'Pay the {toll} gold toll', say: '{name}: "Fine. Fly along. We are still cross."' },
    flag: { label: 'Wave your {ally} flag at them', say: '{name}: "That does it. Get them!"' },
    phase: { label: 'Say the paint is just a phase', say: '{name}: "A phase? ...My cousin had one of those. Move along."', fail: '{name}: "Paint does not HAVE phases. Get them!"' },
  },
  gimme: {
    text: 'Oh! Hello. We are a perfectly ordinary freighter carrying {cargo}. Can we help you?',
    gimme: { label: 'Gimme gold.', say: '{name}: "Eek! Take it! Take it all! (It is {n} gold.)"', fail: '{name}: "No. ESCORTS!"' },
    protect: { label: 'Offer to "protect" them for a small fee', say: '{name}: "Oh, how kind! Such nice pirates."' },
    pass: { label: 'Wave them through', say: '{name}: "Lovely day for it!"' },
  },
  fanclub: {
    text: 'Excuse us! Are you THE crew? The one that won the whole galaxia? Could you sign our hull?',
    sign: { label: 'Sign their hull', say: 'They tipped you 10 gold. Fame is weird.' },
    spin: { label: 'Do a victory spin', say: 'The fans go wild. One of them faints, adorably.' },
    no: { label: 'No autographs today', say: 'They leave, sniffling. You monsters.' },
  },
};

// ---------------------------------------------------------------- the one tip registry (40 §7, D4)

// TIPS[key] = { role, text }. text is a string, or variants by the case named in the comment. Role lines
// start with the station and fit in 64 characters, lines for all in 120, names at their longest (40 7.1).
// {planet} = a planet name; {STATION} = HELM, ENGINE, REACTOR, MAIN GUN or HEAVY; {heavy name} = the fitted
// heavy's name; {F} = FACTIONS[f].name; {planetA} / {planetB} = that faction's two planets.
// text3: what a tip says in 3D mode instead, where the classic words would name a control that works differently there.
export const TIPS = {
  // flight tips (40 7.2), in table order
  welcome: { role: 'all', text: 'Welcome aboard! HELM: press {hail} to hail {planet} and find a mission.' },
  fly: { role: 'helm', text: 'HELM: follow the yellow arrow! {thrust} makes us go faster.', text3: 'HELM: turn to the yellow arrow, then {thrust} to go!' },
  practice: { role: 'weapons', text: 'WEAPONS: try the guns on that space junk! Hold {fire}.', text3: 'WEAPONS: put the cross on that space junk and hold {fire}!' },
  cruise: { role: 'eng', text: 'ENGINEER: we are cruising. Use {power} to boost ENGINES.' },
  brake: { role: 'helm', text: 'HELM: whoa! Hold {brake} to slow down.' },
  lock: { role: 'weapons', text: 'WEAPONS: point at an enemy to lock on, then hold {fire}!', text3: 'WEAPONS: put the cross on an enemy, then hold {fire}!' },
  battle: { role: 'eng', text: 'ENGINEER: it\'s a fight! Power to GUNS and SHIELDS.' },
  // by the weak arc
  focus: { role: 'eng', text: { aft: 'ENGINEER: back shield is low! Press {focusAft} for AFT.', fore: 'ENGINEER: front shield is low! Press {focusFore} for FORE.' } },
  // by the current focus
  focusEven: { role: 'eng', text: { fore: 'ENGINEER: they hit our weak side! Press {focusAft} for EVEN.', aft: 'ENGINEER: they hit our weak side! Press {focusFore} for EVEN.' } },
  // by the target's empty arc
  arcs: { role: 'weapons', text: { fore: 'WEAPONS: their front shield is down. Hit that side!', aft: 'WEAPONS: their back shield is down. Hit that side!' } },
  flank: { role: 'helm', text: 'HELM: its front shield is thick. Swing round behind it!' },
  part: { role: 'weapons', text: 'WEAPONS: press {sub} to aim at a part. No engine, no escape!', text3: 'WEAPONS: shoot the part you want to break. Try the ENGINES!' },
  // 3D mode's own two: looking through a sight, and changing it (once a heavy weapon is fitted)
  look: { role: 'weapons', text: 'WEAPONS: the right window is your gun sight. Look around!' },
  sight: { role: 'weapons', text: 'WEAPONS: press {sub} to look through the {heavy name}!' },
  heavy: { role: 'weapons', text: 'WEAPONS: the {heavy name} is ready. Press {heavy}!' },
  // by gadget id
  gadget: {
    role: 'eng',
    text: {
      overcharge: 'ENGINEER: press {gadget} to OVERCHARGE. Shields refill fast!',
      patchup: 'ENGINEER: press {gadget} to PATCH-UP stations and hull.',
      brace: 'ENGINEER: press {gadget} to BRACE just before a big hit!',
      smokescreen: 'ENGINEER: press {gadget} for SMOKESCREEN. They lose us!',
    },
  },
  // by maneuver id
  maneuver: {
    role: 'helm',
    text: {
      blink: 'HELM: press {maneuver} to BLINK. A short hop loses rockets!',
      boing: 'HELM: press {maneuver} to BOING ships and rockets away!',
      ramspeed: 'HELM: aim the prow at an enemy, then press {maneuver} to RAM!',
      afterburn: 'HELM: press {maneuver} to AFTERBURN. Speed and a fiery trail!',
    },
  },
  collision: { role: 'helm', text: 'HELM: bumps hurt us too! Only a Ram Prow makes a ram a weapon.' },
  ramWarn: { role: 'helm', text: 'HELM: that ship is about to RAM! Turn aside and let it pass.' },
  well: { role: 'helm', text: 'HELM: gravity well! Fly AWAY from the purple swirl!' },
  kegs: { role: 'helm', text: 'HELM: powder kegs! Fly around them, never through.' },
  kegShot: { role: 'weapons', text: 'WEAPONS: shoot one keg and the whole chain goes up!' },
  rockets: { role: 'weapons', text: 'WEAPONS: rockets incoming! Shoot them down!' },
  repair: { role: 'eng', text: 'ENGINEER: hull is hurting! Hold {repair} to patch us up.' },
  offline: { role: 'eng', text: 'ENGINEER: {STATION} is OFFLINE! Hold {repair} to fix it.' },
  cell: { role: 'eng', text: 'ENGINEER: emergency! Press {cell} to refill shields and guns.' },
  donor: { role: 'eng', text: 'ENGINEER: power is shared. The arrow row gives the next pip.' },
  warp: { role: 'helm', text: 'HELM: warp drive is charged. Press {warp} for a shortcut.' },
  wild: { role: 'all', text: 'Little wild planets hide treasure! HELM: fly low and slow over one to see what is there.' },
  tech: { role: 'all', text: 'You can afford new tech here! Hail the planet and open the TECH BAY. One item per line, so choose together.' },
  // the hull-perk rows (D4, 20 1.3)
  'perk:computer': { role: 'eng', text: 'ENGINEER: Clever Computer! RADAR works one pip stronger.' },
  'perk:squishy': { role: 'helm', text: 'HELM: Squishy hull! Bumps and crashes only hurt half as much.' },
  'perk:feast': { role: 'eng', text: 'ENGINEER: Feast Hall! Our rations go twice as far.' },
  // menu and progress tips (40 7.3); the key of this first one is `pledge:<f>`
  pledge: {
    role: 'all',
    text: {
      war: '{F} want you as their ALLY! Visit {planetA} or {planetB} to take the oath.',
      pirates: 'The Pirates want you as their ALLY! Visit Scallywag Rock to take the oath.',
    },
  },
  mk2: { role: 'all', text: 'FRIENDLY factions sell Mk II tech at their lab world and a frigate at their shipyard world.' },
  newhull: { role: 'all', text: 'New ship, empty tech grid! Your old ship waits in the hangar. Bigger jobs will start turning up now.' },
  bigger1: { role: 'all', text: 'The jobs have stopped getting bigger. Ask a shipyard about a frigate!' },
  // by whether the crew is pledged
  bigger2: {
    role: 'all',
    text: {
      pledged: 'The jobs have stopped getting bigger. Ask your allies about their flagship!',
      free: 'The jobs have stopped getting bigger. Flagships are for sworn allies: take an oath!',
    },
  },
  rival: { role: 'all', text: 'Rivals still trade with you, but reputation with them is slow to earn and tops out early.' },
};

// The swap nudge card (40 7.4, 70 2.8): not a tip, shown after every mission.
export const NUDGE = { swap: 'Want a turn at another station? Press {crew}.' };

// Every table is frozen, nested rows too (90 §2).
const deepFreeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v); return Object.freeze(o); };
for (const t of [TIER_MSG, TIER_COLOR, GREET, CHAT, COUNTER, STORE_LINE, TECH_LINE, YARD_LINE, LINE_LABEL, LINE_WORD, MARK, WHY, MENU,
  SERVICE, PERK, PERK_SAY, PLEDGE, PLEDGE_TEXT, BANNER, LABEL, MSG, TOW_MSG, ENDING, AWARD, VICTORY, WELCOME, ENC, TIPS, NUDGE]) deepFreeze(t);
