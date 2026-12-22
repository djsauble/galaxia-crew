// Wild worlds and planet visits (91 §5): every table and every word of exploring. Data file: no imports, plus the few
// pure helpers save.js, campaign.js and the renderer may share. wilds.js runs the worlds, planetevents.js the visits.
//
//   WILD         the exploring numbers: how near, how low, how slow, how long a scan takes, when supplies grow back
//   WILDS        the five uninhabited worlds: { id, name, look, color, accent, orbitR, ang0, radius, blurb, sites }.
//                sites: three each, { id, name, ang, guard, finds }; ang is the bearing of the place from the middle of
//                its world (it does not turn). guard: null, 'locks' (two old door locks to pop), 'cannon' (one old gun)
//                or 'squad' (somebody got here first). finds: what the dialog can pay at best, for maps and menus:
//                'upgrade', 'treasure' or 'supplies'. Every world has one of each.
//   WILD_BY_ID, SITE_BY_ID, SITE_WORLD   lookups by world id and site id
//   RELICS       the six treasures: small, for good, one of each kind. The only numbers the campaign reads for them
//   relicNum(c, key, dflt)   one relic number of this crew, or dflt while it does not own the relic that has it
//   hasRelic(c, id)
//   FINDS        site id → { who, text, options }: what the crew sees when a scan is done
//   AGAIN        world id → text: a place that has grown some supplies back
//   VISIT        when a planet visit may start with an event; EVENTS: the events. faction null fits any planet
//   GOLD         purse sizes s, m and l: [base, per level]
//   WT           every other line: messages, hints, labels, loot words
//
// An option: { key, kind, label, sub, cost, p, win, lose }. kind picks the row's icon and lets bots choose by policy
// (pay, gift, trick, talk, fight). cost: { gold: [base, per level] } | { rations } | { cells }. p: the chance that it
// goes well (none: it always does), and then sub says out loud that it is a risk. win and lose are outcomes:
//   text      what happened, read out before anything else goes on
//   gold      a purse from GOLD; rations, cells, ord: how many; hull: a share of the full hull (below 0: a knock)
//   mark      1: the lowest mark on the ship goes up by one, to Mk II, or Mk III on the ally's tech (else gold). A ship with
//             nothing fitted at all gets its first gadget instead: a Mk I drive from the speaker's people
//   relic     a treasure id
//   rep       standing with the planet's people (events only); repTo: { faction: n } anywhere
//   deal      percent off everything on this planet until the crew launches
//   lead      1: a rumour marks a site on the map
//   glitter, fed, overclock   1: the planet services of the same name, for free
//   retry     1: nothing lost, the place stays unexplored
//   fight     1: somebody turns up for a fight. On a wild world the prize (the option's win) is paid once it is won,
//             with the outcome's `won` line
//
// The words are for reading aloud to a child: short sentences, British spelling, no long dashes. Limits (tests/
// wilds.test.mjs and tests/planetevents.test.mjs): find and event texts 320, outcomes 240, rows 60, sayings 120 (64 for
// one station), objectives 40, advice 30, ring labels 10.

export const WILD = {
  near: 1500, // from the surface: the world is "here" (w.nearWild), its hint shows and its places can be scanned
  live: 2300, dead: 3200, // guards and beacons stand while the crew is this near, and leave when it is this far
  lineup: 700, // with a job in hand, exploring takes over the objective line only this close in
  alt: 60, hover: 135, // the scan ring's middle, and the height a pilot should aim for, above the surface
  ring: 190, speedMax: 110, // fly inside the ring, slower than this against the ground
  secs: 7, // a scan with 2 RADAR pips; more pips are faster, 1 pip takes twice as long
  guardR: 1100, guardHome: 260, // a squad shows itself this close to its place, once the helm makes for it
  ambushD: 820, giveUp: 4000, // an ambush starts this far out and is over when the crew is this far away
  regrow: 4, // missions until an explored place has a few supplies again (upgrades never come back)
  hullFloor: 0.2, // a knock never takes the hull below this share
};

export const GOLD = { s: [15, 8], m: [30, 14], l: [55, 22] };

const site = (id, name, ang, guard, finds) => ({ id, name, ang, guard, finds });

// Orbits: no two worlds' pulls touch in three hours of flight (tests/wilds.test.mjs repeats the check), and each starts
// clear of where the missions of a new crew are flown. Mossball is a short hop from Hopperion, Grumble from Scallywag
// Rock.
export const WILDS = [
  {
    id: 'mossball', name: 'Mossball', look: 'moss', color: '#7cc46a', accent: '#d9f2a8', orbitR: 8600, ang0: 2.2, radius: 130,
    blurb: 'Mossball! Soft, green and a bit ticklish. Nobody lives here except the moss.',
    sites: [site('snore', 'Snoring Cave', 0.4, null, 'upgrade'), site('choir', 'Mushroom Choir', 2.5, null, 'treasure'), site('picnic', 'Lost Picnic', 4.6, 'squad', 'supplies')],
  },
  {
    id: 'puddle', name: 'Puddle', look: 'ocean', color: '#4fb3e8', accent: '#d8f4ff', orbitR: 11600, ang0: 1.0, radius: 150,
    blurb: 'Puddle! One enormous puddle with no edges. Wellies recommended.',
    sites: [site('wreck', 'Bubble Wreck', 0.9, 'locks', 'upgrade'), site('bottle', 'Bobbing Bottle', 3.0, null, 'treasure'), site('plug', 'Giant Plughole', 5.1, null, 'supplies')],
  },
  {
    id: 'crumble', name: 'Crumble', look: 'desert', color: '#e0b070', accent: '#fff0cf', orbitR: 13450, ang0: 4.7, radius: 140,
    blurb: 'Crumble! A desert made of biscuit crumbs. Please do not lick the ground.',
    sites: [site('bakery', 'Robot Bakery', 1.5, 'cannon', 'treasure'), site('derby', 'Tumbleweed Derby', 3.6, null, 'upgrade'), site('echo', 'Echo Crater', 5.7, null, 'supplies')],
  },
  {
    id: 'brrr', name: 'Brrr', look: 'ice', color: '#bfe6ff', accent: '#ffffff', orbitR: 13450, ang0: 2.4, radius: 140,
    blurb: 'Brrr! It is so cold here that the snowmen wear two scarves.',
    sites: [site('penguins', 'Penguin Vote', 0.2, null, 'treasure'), site('icecube', 'Ship in an Ice Cube', 2.3, 'locks', 'upgrade'), site('geyser', 'Ice Cream Geyser', 4.4, null, 'supplies')],
  },
  {
    id: 'grumble', name: 'Grumble', look: 'lava', color: '#ff7a45', accent: '#ffd08a', orbitR: 10100, ang0: 1.6, radius: 140,
    blurb: 'Grumble! A small hot world with a tummy ache. It rumbles at visitors.',
    sites: [site('volcano', 'Hiccup Volcano', 1.1, null, 'supplies'), site('laundry', 'Dragon Laundry', 3.2, 'squad', 'treasure'), site('tooth', 'Wobbly Tooth', 5.3, 'cannon', 'upgrade')],
  },
];

export const WILD_BY_ID = Object.fromEntries(WILDS.map((b) => [b.id, b]));
export const SITE_BY_ID = Object.fromEntries(WILDS.flatMap((b) => b.sites.map((s) => [s.id, s])));
export const SITE_WORLD = Object.fromEntries(WILDS.flatMap((b) => b.sites.map((s) => [s.id, b.id])));

// One number (or two) per treasure. Nothing here multiplies with itself: a crew owns each treasure once.
export const RELICS = {
  twig: { id: 'twig', name: 'Conductor\'s Twig', text: 'Tricks and gambles go well a bit more often.', luck: 0.1 },
  pearl: { id: 'pearl', name: 'Crab\'s Best Pearl', text: 'Every ship you defeat pays 10% more gold.', bounty: 1.1 },
  loaf: { id: 'loaf', name: 'Everlasting Loaf', text: 'Rations last longer, and you can carry 2 more.', rationTime: 1.25, rationRoom: 2 },
  stamp: { id: 'stamp', name: 'Penguin Stamp', text: 'Everything in every shop costs 5% less.', price: 0.95 },
  sock: { id: 'sock', name: 'Dragon\'s Odd Sock', text: 'Your warp drive charges 20% faster.', warp: 0.2 },
  badge: { id: 'badge', name: 'Explorer\'s Badge', text: 'You can carry 1 more energy cell.', cellRoom: 1 },
};
export const hasRelic = (c, id) => !!(c && c.wild && c.wild.relics && c.wild.relics[id]);
export function relicNum(c, key, dflt = 0) {
  const own = c && c.wild && c.wild.relics;
  if (own) for (const id in own) if (own[id] && RELICS[id] && RELICS[id][key] !== undefined) return RELICS[id][key];
  return dflt;
}

// ---------------------------------------------------------------- what waits at each place

export const FINDS = {
  // ---- Mossball
  snore: {
    who: { faction: 'fantasy', name: 'Gerald', v: 1, mood: 'neutral' },
    text: 'Something in this cave snores so loudly that the pebbles jump. Behind it is a shelf of lovely ship parts. A sign says: PLEASE DO NOT WAKE GERALD.',
    options: [
      { key: 'tiptoe', kind: 'trick', label: 'Tiptoe past Gerald', sub: 'A bit risky. Might win an UPGRADE.', p: 0.65,
        win: { mark: 1, text: 'Tiptoe. Tiptoe. Squeak! Everybody freezes. Snore. Tiptoe. You did it! The part clicks into place as if it had been waiting for you.' },
        lose: { fight: 1, text: 'Gerald opens one eye and pulls a string. The string goes to a bell. The bell goes to somebody with lasers.', won: 'Gerald has slept through the whole thing. You help yourselves to the part and leave him a blanket.' } },
      { key: 'lullaby', kind: 'talk', label: 'Sing Gerald a lullaby', sub: 'Safe. A small thank-you.',
        win: { gold: 'm', text: 'Gerald smiles in his sleep and rolls over. He was lying on a heap of old coins. No wonder he was snoring.' } },
    ],
  },
  choir: {
    who: { faction: 'plush', name: 'Maestro Toadstool', v: 0, mood: 'happy' },
    text: 'Forty mushrooms stand in rows and hum one long note. The tall one at the front taps a twig and looks at you. It seems they are one singer short.',
    options: [
      { key: 'sing', kind: 'talk', label: 'Everybody sing, as loudly as you can!', sub: 'Safe. Win a TREASURE.',
        win: { relic: 'twig', text: 'It is the worst singing Mossball has ever heard. The mushrooms ADORE it. The maestro bows and gives you his lucky twig.' } },
      { key: 'hum', kind: 'gift', label: 'Hum quietly and pass a bowl round', sub: 'Safe. Win a good heap of gold.',
        win: { gold: 'l', text: 'Mushrooms have no pockets, so where were they keeping all this money? You decide not to ask.' } },
    ],
  },
  picnic: {
    who: { faction: 'pirates', name: 'Nobody', v: 2, mood: 'neutral' },
    text: 'A blanket, a basket and nine cups of tea. The tea is still warm. There is nobody here. A note says: BACK IN FIVE MINUTES. The note is a hundred years old.',
    options: [
      { key: 'eat', kind: 'trick', label: 'Eat the picnic!', sub: 'Risky. Lots of food, or cross owners.', p: 0.6,
        win: { rations: 5, hull: 0.25, text: 'The best sandwiches in the whole galaxia. You pack the rest, and even the ship seems to feel better.' },
        lose: { rations: 2, hull: -0.1, text: 'The owners are back! They are very small, very cross and very good at throwing scones. You escape with jam on the windows and two sandwiches.' } },
      { key: 'wash', kind: 'talk', label: 'Do the washing up', sub: 'Safe. A small thank-you.',
        win: { gold: 'm', text: 'You wash all nine cups. Under the last saucer is a gold coin, and under the blanket there are lots more. Somebody was hoping for a tidy guest.' } },
    ],
  },
  // ---- Puddle
  wreck: {
    who: { faction: 'pirates', name: 'Captain Haddock-Ish', v: 0, mood: 'happy' },
    text: 'An old ship lies on a sandbank, full of fish. The fish have learned to drive it, badly. They hold up a very good engine part and point at your lunch.',
    options: [
      { key: 'swap', kind: 'pay', label: 'Swap your lunch for the part', sub: '3 rations for an UPGRADE.', cost: { rations: 3 },
        win: { mark: 1, text: 'The fish have never had a cheese sandwich before. They swim in happy circles, and one of them fits the part for you with its nose.' } },
      { key: 'race', kind: 'trick', label: 'Race the fish for it', sub: 'Risky. Lose, and you can try again.', p: 0.5,
        win: { mark: 1, text: 'You win by a splash! The fish shake your hands. It takes a while. It is mostly slipping.' },
        lose: { retry: 1, text: 'The fish win by a whole lagoon. They do a lap of honour, and then another one. Come back when you are ready for a rematch!' } },
    ],
  },
  bottle: {
    who: { faction: 'pirates', name: 'Small Crab', v: 1, mood: 'surprised' },
    text: 'A bottle bobs past with a letter in it. The letter says: HELP, I AM STUCK IN A BOTTLE. It is signed by a very small crab, who waves.',
    options: [
      { key: 'free', kind: 'talk', label: 'Pull out the cork!', sub: 'Safe. Win a TREASURE.',
        win: { relic: 'pearl', text: 'Pop! The crab shakes hands with everybody, one claw at a time. Then it digs up its best pearl and will not hear the word no.' } },
      { key: 'chat', kind: 'gift', label: 'Ask what it saw on its travels', sub: 'Safe. Some gold and a rumour.',
        win: { gold: 'm', lead: 1, text: 'The crab has been round the galaxia twice, in that bottle, backwards. It draws you a map on the back of its letter. Then you pull out the cork, of course.' } },
    ],
  },
  plug: {
    who: { faction: 'men', name: 'A Sensible Octopus', v: 2, mood: 'neutral' },
    text: 'In the very middle of the sea is a giant plug on a chain. Everybody on board knows what that means. Nobody should pull it. Everybody wants to.',
    options: [
      { key: 'pull', kind: 'trick', label: 'PULL THE PLUG!', sub: 'Very risky. Very tempting.', p: 0.5,
        win: { gold: 'l', ord: 4, text: 'GLUG GLUG GLUG! The sea spins, burps, and spits out two hundred years of lost property. Then the plug pops back in all by itself.' },
        lose: { fight: 1, text: 'GLUG GLUG... oh dear. Somebody was having a bath down there. They are wearing towels, and they are NOT happy.', won: 'The bathers go home to dry off. You scoop up everything that was hiding at the bottom of the sea.' } },
      { key: 'polish', kind: 'talk', label: 'Give the plug a polish instead', sub: 'Safe. A small thank-you.',
        win: { cells: 1, gold: 's', text: '"At last," says the octopus, "somebody sensible." It pays you with eight handshakes, a few coins and a battery.' } },
    ],
  },
  // ---- Crumble
  bakery: {
    who: { faction: 'men', name: 'Baker Unit 7', v: 0, mood: 'happy' },
    text: 'A robot has been baking bread here for two hundred years, and nobody has ever come in. It sees you. All its lights come on. It has SO much bread.',
    options: [
      { key: 'buy', kind: 'pay', label: 'Buy a loaf and say it is delicious', sub: 'Pay {n} gold. Win a TREASURE.', cost: { gold: [15, 4] },
        win: { relic: 'loaf', rations: 2, text: 'The robot cries a little oil. It wraps up its masterpiece: a loaf that grows back every time you cut a slice.' } },
      { key: 'sample', kind: 'gift', label: 'Ask for a free sample', sub: 'Safe. Lots of rations.',
        win: { rations: 5, text: 'It turns out that the free sample is everything. Every shelf. You wave until the bakery is a tiny dot, and it is still waving too.' } },
    ],
  },
  derby: {
    who: { faction: 'fantasy', name: 'Lizard in a Waistcoat', v: 2, mood: 'happy' },
    text: 'Six tumbleweeds are lined up at a starting line. A lizard in a waistcoat rings a bell. "First prize is a real racing part," it says. "Can you go as fast as a weed?"',
    options: [
      { key: 'race', kind: 'trick', label: 'Join the race!', sub: 'A bit risky. Might win an UPGRADE.', p: 0.6,
        win: { mark: 1, text: 'Dust everywhere! You win by the tip of your nose cone. The tumbleweeds roll over to say well done, and get stuck to your ship.' },
        lose: { fight: 1, text: 'You win! But you also blew the grandstand over, and the people who were sitting in it have ships of their own.', won: 'The lizard puts the grandstand back up and gives you first prize. "Best race we ever had," it says.' } },
      { key: 'cheer', kind: 'gift', label: 'Sit down and cheer for the round one', sub: 'Safe. A small win.',
        win: { gold: 'm', text: 'They are all round. One of them wins. The lizard counts out your winnings and polishes each coin on its waistcoat.' } },
    ],
  },
  echo: {
    who: { faction: 'fantasy', name: 'The Echo', v: 0, mood: 'neutral' },
    text: 'You shout HELLO into the crater. A voice shouts back: "HELLO YOURSELF. SOME OF US ARE TRYING TO READ." That is not how echoes normally work.',
    options: [
      { key: 'joke', kind: 'trick', label: 'Shout your best joke down the hole', sub: 'Risky. Tell a really good one!', p: 0.6,
        win: { gold: 'l', text: 'There is a long silence. Then a laugh so big that it blows a heap of gold out of the crater. It was the way you told it.' },
        lose: { gold: 's', text: '"I HAVE HEARD THAT ONE," says the echo. "FROM MYSELF." It throws you a few coins anyway, for being brave.' } },
      { key: 'quiet', kind: 'talk', label: 'Whisper sorry and lend it a book', sub: 'Safe. Swaps you some supplies.',
        win: { rations: 2, ord: 3, text: 'The echo reads the first page out loud. Then it reads it again, more quietly. It passes up a box of things it never uses.' } },
    ],
  },
  // ---- Brrr
  penguins: {
    who: { faction: 'men', name: 'Speaker Flipper', v: 1, mood: 'neutral' },
    text: 'Two hundred penguins are voting on whether to slide LEFT or slide RIGHT. It is one hundred votes each. It has been one hundred each since Tuesday. They all turn to look at you.',
    options: [
      { key: 'left', kind: 'talk', label: 'Vote LEFT!', sub: 'Safe. Half of them will love you.',
        win: { gold: 'm', rations: 1, text: 'WHEEEE! One hundred penguins slide left. The other hundred slide left too, because it looks like fun. You are paid in gold and one fish.' } },
      { key: 'right', kind: 'talk', label: 'Vote RIGHT!', sub: 'Safe. The other half will love you.',
        win: { cells: 1, rations: 1, text: 'WHEEEE! One hundred penguins slide right and straight into the snack cupboard. You are paid with a battery and one fish.' } },
      { key: 'both', kind: 'trick', label: 'Say they could take turns', sub: 'A bit risky. Might win a TREASURE.', p: 0.7,
        win: { relic: 'stamp', text: 'Take TURNS! Two hundred beaks fall open. You are made Honorary Penguins, with an official stamp that every shop has to obey.' },
        lose: { retry: 1, text: 'Take turns? Lovely idea. Now they are arguing about who goes first. Come back when they have finished shouting.' } },
    ],
  },
  icecube: {
    who: { faction: 'pirates', name: 'Captain Icicle', v: 0, mood: 'angry' },
    text: 'A whole pirate ship is stuck inside an ice cube. The captain froze halfway through a very rude word. There is a hatch, and next to the hatch there is a hairdryer.',
    options: [
      { key: 'melt', kind: 'trick', label: 'Borrow some parts with the hairdryer', sub: 'Risky. Might win an UPGRADE.', p: 0.55,
        win: { mark: 1, text: 'You melt one neat little hole, borrow the good bits and let it freeze again. The captain does not feel a thing. He is still on the same word.' },
        lose: { fight: 1, text: 'Drip. Drip. "...BOTTOMS!" roars the captain, finishing his word at last. Now he and his friends are wide awake.', won: 'The captain says sorry for the word and gives you the part. He asks to be put back in the ice. It is nice and quiet in there.' } },
      { key: 'draw', kind: 'talk', label: 'Draw a moustache on the ice and go', sub: 'Safe. Also very funny.',
        win: { gold: 's', rations: 3, text: 'It is a magnificent moustache. While you are laughing you find a frozen picnic hamper and a purse in the snow.' } },
    ],
  },
  geyser: {
    who: { faction: 'plush', name: 'Professor Sprinkle', v: 1, mood: 'happy' },
    text: 'Every ten minutes a fountain of ice cream shoots out of the ground. The flavour is always a surprise. The ground is starting to rumble...',
    options: [
      { key: 'fly', kind: 'trick', label: 'Fly through it with the hatch open', sub: 'A bit risky. It depends on the flavour.', p: 0.65,
        win: { rations: 6, fed: 1, text: 'STRAWBERRY! It is in the engines, the beds and the captain\'s ears. The repair crew eats so much that it starts humming.' },
        lose: { rations: 1, hull: -0.1, text: 'Sprout. It was sprout flavour. The crew has agreed never to talk about it again. One tub was plain vanilla, at least.' } },
      { key: 'bucket', kind: 'gift', label: 'Hold out a bucket', sub: 'Safe. A few rations.',
        win: { rations: 3, text: 'Lemon! The bucket fills to the top with one neat plop. The professor writes PLOP in her notebook and underlines it twice.' } },
    ],
  },
  // ---- Grumble
  volcano: {
    who: { faction: 'fantasy', name: 'The Volcano', v: 1, mood: 'surprised' },
    text: 'This volcano has the hiccups. Every HIC throws a lump of gold into the sky, and every lump falls straight back in. The volcano looks fed up.',
    options: [
      { key: 'boo', kind: 'trick', label: 'Shout BOO! to cure the hiccups', sub: 'Risky. All together, on three!', p: 0.6,
        win: { gold: 'l', ord: 3, text: 'BOO! The volcano jumps. Everybody waits. No hiccup! It is so grateful that it gives you the last few lumps, still warm.' },
        lose: { gold: 's', hull: -0.1, text: 'BOO! Now the volcano has the hiccups AND it is cross. You catch one lump of gold with your net, and one with your roof.' } },
      { key: 'net', kind: 'gift', label: 'Hold out a net and wait', sub: 'Safe. A bit of gold.',
        win: { gold: 'm', text: 'HIC! Plonk. HIC! Plonk. You thank the volcano and tell it to drink a glass of lava upside down.' } },
    ],
  },
  laundry: {
    who: { faction: 'fantasy', name: 'Mrs. Cinders', v: 2, mood: 'happy' },
    text: 'A dragon is hanging out her washing: forty socks, all enormous, all a little bit burnt. "Give me a hand, dears," she says. "I only have claws."',
    options: [
      { key: 'peg', kind: 'talk', label: 'Help to peg out the socks', sub: 'Safe. Win a TREASURE.',
        win: { relic: 'sock', text: 'Thirty-nine socks have a partner. One does not. "Keep it, dears," says Mrs. Cinders. You pull it over your warp drive, and it fits!' } },
      { key: 'iron', kind: 'gift', label: 'Ask her to iron out your dents', sub: 'Safe. Full repair and ordnance.',
        win: { hull: 1, ord: 5, text: 'One careful breath, and your hull is as smooth as an egg. She fills your rocket rack too. "You never know, dears," she says.' } },
    ],
  },
  tooth: {
    who: { faction: 'fantasy', name: 'Grumble', v: 0, mood: 'neutral' },
    text: 'These are not crystals. They are teeth. "AAAAAAH," says the cave, very politely. You are fairly sure that a whole planet is asking you to look at a wobbly one.',
    options: [
      { key: 'pull', kind: 'trick', label: 'Pull out the wobbly one', sub: 'A bit risky. Might win an UPGRADE.', p: 0.6,
        win: { mark: 1, text: 'POP! The whole planet sighs. The tooth turns out to be a perfectly good power crystal, and it plugs straight into your ship.' },
        lose: { fight: 1, text: 'Wrong tooth! The planet shouts OW, and somebody far too close by shouts WHAT WAS THAT?', won: 'With the shouting over, you find the right tooth. POP! It makes a very fine upgrade. The planet says thank oo.' } },
      { key: 'brush', kind: 'talk', label: 'Give all of them a good brush', sub: 'Safe. A tidy reward.',
        win: { gold: 'm', cells: 1, text: 'It takes a mop, a ladder and most of the afternoon. The planet has never felt so minty. It rinses, and spits out some gold.' } },
    ],
  },
};

// A place the crew has explored has a few things again after WILD.regrow missions: take one.
export const AGAIN = {
  mossball: 'The moss has grown back over {site}, and it has left a few presents on the doorstep. Moss is shy about these things.',
  puddle: 'The tide has been in and out at {site}. It tidied up a bit and left three piles on the beach.',
  crumble: 'The wind has blown some interesting things into {site}. They are only slightly crunchy.',
  brrr: 'It has snowed at {site}. Three lumps in the snow turn out not to be snow.',
  grumble: '{site} is still warm from last time. Somebody has put a few things out to keep them toasty.',
};
export const AGAIN_OPTIONS = [
  { key: 'food', kind: 'gift', label: 'Take the snacks', sub: '+3 rations', win: { rations: 3, text: 'Crumbs, a bite mark and three good meals. You leave a thank-you note.' } },
  { key: 'coins', kind: 'gift', label: 'Take the coins', sub: '+{n} gold', win: { gold: 's', text: 'Finders keepers! You leave one coin behind so that the place does not feel lonely.' } },
  { key: 'bangs', kind: 'gift', label: 'Take the things that go bang', sub: '+4 ordnance', win: { ord: 4, text: 'You carry them back to the ship very, very slowly.' } },
];

// ---------------------------------------------------------------- visits to the seven planets

// Never on the first `after` visits, never with a job in hand, then at most every `gap` visits and by `chance`.
export const VISIT = { after: 3, gap: 3, chance: 0.4 };

export const EVENTS = [
  // ---- the Men
  {
    id: 'queue', faction: 'men', who: 'npc', mood: 'proud', title: 'A Very Good Queue',
    text: 'There is a queue at the dock. Nobody can say what it is for, but it is long, straight and silent. {name} looks at it with shining eyes. "You may join at the back."',
    options: [
      { key: 'wait', kind: 'talk', label: 'Join the queue and wait nicely', sub: 'Safe. It might be for something good.',
        win: { rep: 4, deal: 15, text: 'It was a queue for a discount! You get 15% off everything today, and a small round of applause for your queueing.' } },
      { key: 'front', kind: 'trick', label: 'Walk to the front as if you belong there', sub: 'Risky. Gold, or a lot of tutting.', p: 0.5,
        win: { gold: 'l', text: 'Nobody dares to say anything. At the front a clerk hands you a purse marked FOR WHOEVER IS FIRST.' },
        lose: { rep: -4, text: 'Two hundred people go "ahem" at the same time. You have never been so sorry in your life.' } },
      { key: 'ask', kind: 'talk', label: 'Ask loudly what the queue is for', sub: 'Safe. Probably.',
        win: { gold: 's', rep: -1, text: 'Nobody has ever asked before. Everybody looks at everybody. Then they all go home, so quickly that they drop their change.' } },
    ],
  },
  {
    id: 'vacuum', faction: 'men', who: 'npc', mood: 'surprised', title: 'The Hungry Vacuum Cleaner',
    text: '"Do not panic," says {name}, panicking. The new robot vacuum cleaner has eaten two chairs, a desk and all of Monday\'s post. Now it is rolling towards your ship.',
    options: [
      { key: 'feed', kind: 'pay', label: 'Feed it two rations', sub: 'Costs 2 rations.', cost: { rations: 2 },
        win: { rep: 4, cells: 2, text: 'It chews. It purrs. It burps up two batteries and goes to sleep on your foot.' } },
      { key: 'spoon', kind: 'trick', label: 'Lead it away with a shiny spoon', sub: 'A bit risky. It likes shiny things.', p: 0.65,
        win: { gold: 'm', rep: 5, text: 'It follows the spoon all the way back into its cupboard. The scientists clap, and then they lock the cupboard. Twice.' },
        lose: { hull: -0.1, rep: 1, text: 'It eats the spoon. Then it eats a small corner of your ship. "It has never done that before," says {name}, writing it down.' } },
      { key: 'name', kind: 'talk', label: 'Give it a name and pat it', sub: 'Safe. Everybody needs a friend.',
        win: { rep: 3, gold: 's', text: 'You call it Dustin. Dustin is so happy that he gives you everything he found under the sofas of an entire planet.' } },
    ],
  },
  {
    id: 'smells', faction: 'men', who: 'npc', mood: 'neutral', title: 'Smell Inspection',
    text: '{name} steps aboard with a clipboard and a peg on the nose. "Ship inspection. I am here to check that you have the correct number of smells."',
    options: [
      { key: 'scrub', kind: 'pay', label: 'Pay for a quick scrub', sub: '{n} gold', cost: { gold: [10, 4] },
        win: { rep: 5, hull: 0.4, text: 'Brushes come out of the walls! Your ship now has exactly one smell. It is lemon. The scratches are gone too.' } },
      { key: 'biscuit', kind: 'trick', label: 'Offer the inspector a biscuit', sub: 'A bit risky. It is a very good biscuit.', p: 0.7,
        win: { rep: 4, deal: 10, text: '"Biscuit," says {name}, taking off the peg. "Now THAT is a correct smell." Everything here is 10% off for you today.' },
        lose: { rep: -2, text: 'The clipboard goes scratch, scratch. You peep at it. It says: BRIBE, CRUNCHY.' } },
      { key: 'secret', kind: 'trick', label: 'Say the smell is a secret', sub: 'Risky. The best secrets are smelly.', p: 0.5,
        win: { gold: 'm', rep: 2, text: 'A SECRET smell! It is locked in a jar at once, and you are paid for finding it. It was somebody\'s socks.' },
        lose: { rep: -3, text: '"It is socks," says {name} at once. "Forty per cent socks." You are given a leaflet about soap.' } },
    ],
  },
  // ---- the Plushies
  {
    id: 'wobble', faction: 'plush', who: 'npc', mood: 'surprised', title: 'Emergency at Teddy Hospital',
    text: '{name} runs up, carrying an even smaller plushie. "Mr. Wobble has sprung a leak! There is fluff EVERYWHERE! Is anybody here a doctor?"',
    options: [
      { key: 'sew', kind: 'trick', label: 'Say yes and pick up a needle', sub: 'A bit risky. Nobody here is a doctor.', p: 0.7,
        win: { rep: 6, gold: 'm', text: 'Nine stitches, one plaster and a lollipop. Mr. Wobble sits up and asks for a second lollipop. He is going to be FINE.' },
        lose: { rep: 3, rations: 1, text: 'Mr. Wobble now has three ears. He looks in the mirror for a long time. "I LOVE it," he says.' } },
      { key: 'fluff', kind: 'pay', label: 'Fill him up with rations', sub: 'Costs 2 rations.', cost: { rations: 2 },
        win: { rep: 6, ord: 3, text: 'He is a bit crunchy now, and he smells of cheese, but he has never been so popular.' } },
      { key: 'hold', kind: 'talk', label: 'Hold his paw while the nurse does it', sub: 'Safe and kind.',
        win: { rep: 4, hull: 0.3, text: 'You are very good at paw holding. The nurse thinks so too, and sticks a plaster on your ship on the way out.' } },
    ],
  },
  {
    id: 'pillows', faction: 'plush', who: 'npc', mood: 'happy', title: 'Pillow Day',
    text: 'WHUMP! {name} hits you with a pillow. Bells ring. Everybody on the whole planet is holding a pillow. It is Pillow Day, and nobody told you!',
    options: [
      { key: 'fight', kind: 'fight', label: 'PILLOW FIGHT!', sub: 'Risky. They have been training all year.', p: 0.55,
        win: { gold: 'l', rep: 3, text: 'When the feathers settle, you are the last crew standing. You are crowned Lords and Ladies of the Pillow. The crown is a pillowcase.' },
        lose: { rep: 3, rations: 3, text: 'WHUMP, WHUMP, WHUMP. They have to dig you out of the feathers with a spoon. Then they feed you soup with the same spoon.' } },
      { key: 'fort', kind: 'talk', label: 'Build a pillow fort and hide', sub: 'Safe and cosy.',
        win: { fed: 1, hull: 0.25, rep: 2, text: 'It has two bedrooms and a tower. The repair crew has the best nap of its life and wakes up full of energy.' } },
      { key: 'judge', kind: 'talk', label: 'Offer to be the judge', sub: 'Safe. Judges get paid.',
        win: { gold: 's', rep: 4, text: 'You give everybody ten out of ten. Nobody has ever been so fair, or so covered in feathers.' } },
    ],
  },
  {
    id: 'birthday', faction: 'plush', who: 'npc', mood: 'happy', title: 'SURPRISE!',
    text: '"SURPRISE! HAPPY BIRTHDAY!" The whole dock is full of balloons. It is not anybody\'s birthday. {name} looks so pleased, and the cake is so very big.',
    options: [
      { key: 'blow', kind: 'talk', label: 'Blow out the candles anyway', sub: 'Safe. Take a big breath!',
        win: { rations: 4, rep: 3, text: 'WHOOOSH! Everybody cheers. You take home four slices, two balloons and a party hat for the engine.' } },
      { key: 'truth', kind: 'trick', label: 'Tell them, very kindly, that it is not', sub: 'Risky. Somebody might cry.', p: 0.55,
        win: { gold: 'm', rep: 5, text: '"Then it is your NOT-birthday!" they shout. "You have hundreds of those!" They run off to get bigger presents.' },
        lose: { rep: -2, rations: 2, text: 'All the ears go droopy at the same time. You eat your cake together, quietly. It is really very good cake.' } },
      { key: 'point', kind: 'talk', label: 'Say it is really {name}\'s birthday', sub: 'Safe. And a bit sneaky.',
        win: { rep: 6, text: 'Everybody turns round. {name} bursts into happy tears. It turns out that it WAS. Everybody had forgotten.' } },
    ],
  },
  // ---- the Fantasy
  {
    id: 'knight', faction: 'fantasy', who: 'npc', mood: 'neutral', title: 'The Knight on the Floor',
    text: 'A knight in very heavy armour lies on the dock and looks at the sky. "I am not stuck," says the knight. "I meant to do this. I have been meaning to do it since breakfast."',
    options: [
      { key: 'lift', kind: 'trick', label: 'All together now: LIFT!', sub: 'A bit risky. That is a lot of armour.', p: 0.65,
        win: { gold: 'm', rep: 5, text: 'One, two, HEAVE! The knight stands up, bows to say thank you, and very nearly goes over again.' },
        lose: { rep: 3, hull: -0.05, text: 'CLANG! Now there are two of you on the floor, and a new dent in the ship. It is quite nice down here, though.' } },
      { key: 'winch', kind: 'pay', label: 'Use the ship\'s winch', sub: 'Costs 1 energy cell.', cost: { cells: 1 },
        win: { rep: 7, gold: 'm', ord: 4, text: 'Up goes the knight! And up, and up. "I can see my castle!" The knight gives you a purse and a box of spare cannonballs.' } },
      { key: 'clouds', kind: 'talk', label: 'Lie down too and look at the clouds', sub: 'Safe. And rather nice.',
        win: { rep: 5, hull: 0.2, text: 'That one looks like a potato. That one looks like a bigger potato. It is the best rest anybody has had for weeks.' } },
    ],
  },
  {
    id: 'potions', faction: 'fantasy', who: 'npc', mood: 'happy', title: 'Blue or Green?',
    text: '{name} holds out two bottles. The blue one is fizzing. The green one is whispering. "One of these is wonderful," says {name}. "I have forgotten which. Care to help?"',
    options: [
      { key: 'blue', kind: 'trick', label: 'Drink the fizzy blue one', sub: 'A bit risky.', p: 0.65,
        win: { overclock: 1, rep: 2, text: 'You can all hear colours! So can the reactor. It is humming in purple, and it has one extra pip of power until your next mission is done.' },
        lose: { rations: 3, text: 'Everybody\'s hair turns into spaghetti. It wears off after a minute. The spaghetti does not, so at least there is supper.' } },
      { key: 'green', kind: 'trick', label: 'Drink the whispering green one', sub: 'A bit risky. It is whispering your name.', p: 0.65,
        win: { hull: 1, rep: 2, text: 'It was whispering "well done". You feel marvellous. A splash falls on the deck, and every dent in the ship pops out flat.' },
        lose: { gold: 's', text: 'You turn into frogs for exactly one minute. {name} pays you a few coins to say no more about it. Ribbit.' } },
      { key: 'plant', kind: 'talk', label: 'Pour both on that sad pot plant', sub: 'Safe. For you, anyway.',
        win: { gold: 'm', rep: 1, text: 'The pot plant sits up, stretches, and buys you all a present. It has a job now. It is doing very well.' } },
    ],
  },
  {
    id: 'riddle', faction: 'fantasy', who: { name: 'Bridge Troll', v: 1 }, mood: 'neutral', title: 'Answer Me This',
    text: 'A troll is sitting on your landing ramp. "Riddle!" it booms. "What has four legs, never walks anywhere, and is covered in soup by the end of the day?"',
    options: [
      { key: 'table', kind: 'trick', label: '"A dinner table!"', sub: 'Is that your answer?',
        win: { gold: 'l', rep: 3, text: '"Oh, WELL DONE!" The troll shakes your hand so hard that your feet leave the floor. "Nobody ever gets that one!"' } },
      { key: 'dog', kind: 'trick', label: '"A very lazy dog!"', sub: 'Is that your answer?',
        win: { rations: 2, rep: 1, text: '"Wrong," says the troll. "It is a table. But I want to meet that dog." It gives you a bowl of soup for trying.' } },
      { key: 'king', kind: 'trick', label: '"Two kings in one pair of trousers!"', sub: 'Is that your answer?',
        win: { rep: 4, gold: 's', text: 'The troll laughs until it falls off the ramp. "Wrong! SO wrong! Take this, and never stop answering riddles."' } },
    ],
  },
  // ---- the Pirates
  {
    id: 'map', faction: 'pirates', who: 'npc', mood: 'happy', title: 'Treasure Map for Sale',
    text: '"Psst!" says {name}. "Want to buy a treasure map? Hardly used. One careful owner. It has an X on it and everything."',
    options: [
      { key: 'buy', kind: 'pay', label: 'Buy the map', sub: '{n} gold', cost: { gold: [12, 4] },
        win: { lead: 1, rep: 2, text: 'You turn it the right way up, and it is REAL! {name} looks at it again and goes a bit pale.' } },
      { key: 'yesterday', kind: 'trick', label: 'Say that you will pay yesterday', sub: 'Risky. Pirates can count. Some of them.', p: 0.5,
        win: { lead: 1, text: '{name} counts on some fingers, gets to yesterday, and says "Deal!" You have a free map, and a head start.' },
        lose: { rep: -2, text: '{name} thinks about it for a very long time. "...Hang on," says {name}. The map goes back in the boot.' } },
      { key: 'sell', kind: 'trick', label: 'Try to sell YOUR map instead', sub: 'Very risky. It is a bus timetable.', p: 0.45,
        win: { gold: 'l', rep: 2, text: 'Sold! {name} runs off to dig for treasure at a quarter past nine, stopping at all stations.' },
        lose: { fight: 1, text: '"This is a BUS TIMETABLE!" There is a nasty silence. Then somebody whistles for the lads.' } },
    ],
  },
  {
    id: 'armwrestle', faction: 'pirates', who: 'npc', mood: 'angry', title: 'Arm Wrestling',
    text: '{name} bangs an elbow on the table. "ARM WRESTLE! Loser does the winner\'s washing up!" A crowd is gathering. Somebody has brought a very small trumpet.',
    options: [
      { key: 'wrestle', kind: 'fight', label: 'Use your strongest arm', sub: 'Risky. Look at the size of that elbow.', p: 0.5,
        win: { gold: 'l', rep: 4, text: 'THUMP! The table breaks. The trumpet plays. You are the champions, and somebody else is doing the dishes!' },
        lose: { gold: 's', rep: 2, text: 'You do the washing up. There are four hundred plates. One of them has a gold coin stuck to it with gravy.' } },
      { key: 'tickle', kind: 'trick', label: 'Tickle', sub: 'A bit risky. Is that allowed?', p: 0.65,
        win: { gold: 'm', rep: 3, text: '"NOT FAIR! HEE HEE! NOT THE ELBOW!" There is nothing in the rules about tickling. There are no rules.' },
        lose: { rep: -3, text: 'Nothing happens. {name} was tickled once as a baby and did not care for it. The trumpet plays a sad note.' } },
      { key: 'sell', kind: 'pay', label: 'Sell sandwiches to the crowd', sub: 'Costs 2 rations.', cost: { rations: 2 },
        win: { gold: 'm', rep: 2, text: 'Sold out in a minute! You leave with a bag of gold and only one person has asked what was in them.' } },
    ],
  },
  {
    id: 'parrot', faction: 'pirates', who: 'npc', mood: 'angry', title: 'The Parrot Knows',
    text: 'A parrot lands on your shoulder. In YOUR voice, it says: "I ate the captain\'s pudding." {name} is standing right behind you, holding an empty bowl.',
    options: [
      { key: 'pudding', kind: 'pay', label: 'Hand over a new pudding', sub: 'Costs 2 rations.', cost: { rations: 2 },
        win: { rep: 5, gold: 's', text: '{name} takes one bite and has to sit down. "That is better than the first one." You are forgiven, and tipped.' } },
      { key: 'teach', kind: 'trick', label: 'Teach the parrot to say sorry', sub: 'Risky. Parrots make their own choices.', p: 0.6,
        win: { rep: 5, gold: 'm', text: '"SORRY! PRETTY SORRY!" says the parrot. {name} has never been said sorry to by a bird before, and buys it on the spot.' },
        lose: { fight: 1, text: '"IT TASTED LIKE FEET," says the parrot. Slowly, {name} puts down the bowl.' } },
      { key: 'blame', kind: 'talk', label: 'Point at the crumbs on its beak', sub: 'Safe. Well spotted!',
        win: { rep: 3, glitter: 1, text: 'Case closed! The parrot gives you a hard stare and a handful of sparkles from its secret nest, so that you will say no more.' } },
    ],
  },
  // ---- anybody
  {
    id: 'suitcase', faction: null, who: 'npc', mood: 'neutral', title: 'Lost Luggage',
    text: 'A suitcase with your ship\'s name on it has turned up at {planet}. None of you has ever seen it before. It is ticking. It is also humming a little tune.',
    options: [
      { key: 'open', kind: 'trick', label: 'Open it', sub: 'A bit risky. Tick, tick, tick...', p: 0.65,
        win: { cells: 2, gold: 's', text: 'It is a singing alarm clock! It wishes you a lovely day and gives you its spare batteries.' },
        lose: { hull: -0.1, glitter: 1, text: 'BANG! It was a giant party popper. Your ship is dented, and it is also covered in sparkles from end to end. It looks fabulous.' } },
      { key: 'hand', kind: 'talk', label: 'Hand it in at the desk', sub: 'Safe. Very honest.',
        win: { rep: 3, gold: 'm', text: 'Its owner is a retired spy, who cries on your shoulder and gives you a reward. You did not hear that from us.' } },
      { key: 'back', kind: 'trick', label: 'Hum the tune back to it', sub: 'Risky. Do you know the words?', p: 0.5,
        win: { ord: 6, gold: 's', text: 'Click! It was a musical lock. The case opens like a flower. It is packed with fireworks, and they fit your rack.' },
        lose: { rations: 1, text: 'You get the second verse wrong. The suitcase sighs, grows four legs and walks away. It drops one sandwich.' } },
    ],
  },
  {
    id: 'lemonade', faction: null, who: { name: 'Lemonade Boss (aged 6)', v: 0 }, mood: 'happy', title: 'Lemonade Stand',
    text: 'Three children have built a lemonade stand on the landing pad. The sign says: LEMONADE. PRICE: ALL THE MONEY. They have thought about it, and they are not going to budge.',
    options: [
      { key: 'buy', kind: 'pay', label: 'Buy one cup each', sub: 'They will take {n} gold. Just this once.', cost: { gold: [6, 3] },
        win: { rep: 4, fed: 1, text: 'It is mostly lemon. Your eyes water and your toes curl. The repair crew asks for more, and then runs up a wall.' } },
      { key: 'sign', kind: 'talk', label: 'Help them to paint a bigger sign', sub: 'Safe. Business advice.',
        win: { gold: 'm', rep: 3, text: 'By teatime the queue goes all the way round {planet}. They pay you a real wage, plus one button. It is a good button.' } },
      { key: 'ride', kind: 'trick', label: 'Swap it for a ride in the ship', sub: 'A bit risky. They will want to drive.', p: 0.7,
        win: { rations: 3, rep: 5, text: '"FASTER! FASTER!" You get a whole crate of lemonade, and three new best friends who want to be pilots.' },
        lose: { hull: -0.1, rep: 3, text: 'They wanted to drive. You let them. You have now met the only lamp post on {planet}. "AGAIN!" they shout.' } },
    ],
  },
  {
    id: 'explorer', faction: null, who: { name: 'Old Hattie', v: 2 }, mood: 'neutral', title: 'The Old Explorer',
    text: 'Old Hattie is telling stories by the fuel pumps. "I have seen things out there, on the wild worlds," she says. "Nobody ever believes me."',
    options: [
      { key: 'believe', kind: 'talk', label: 'Say that you believe her', sub: 'Safe. A rumour for your map.',
        win: { lead: 1, text: 'She looks at you for a long time. Then she draws you a map on a napkin. "Bring a coat," she says. "Or do not. It depends."' } },
      { key: 'lunch', kind: 'pay', label: 'Buy her lunch first', sub: 'Costs 2 rations.', cost: { rations: 2 },
        win: { lead: 1, gold: 'm', text: 'She eats like three people and talks like four. You get a map, and a purse that she found inside a whale. She will not say more.' } },
      { key: 'brag', kind: 'trick', label: 'Tell her an even bigger story', sub: 'Risky. She has heard a lot of stories.', p: 0.5,
        win: { gold: 'l', rep: 2, text: 'Your story has a giant, a storm and a talking boot. Everybody at the pumps throws coins. Old Hattie takes notes.' },
        lose: { rep: 1, rations: 1, text: '"That happened to ME," says Old Hattie. "And the boot was taller." She pats you on the head and gives you half a pie.' } },
    ],
  },
  {
    id: 'cone', faction: null, who: 'npc', mood: 'happy', title: 'The Traffic Cone',
    text: 'While you were parking, somebody put a traffic cone on the very top of your ship. Nobody knows how. Everybody at {planet} agrees that it suits you.',
    options: [
      { key: 'keep', kind: 'talk', label: 'Keep it. It is part of the crew now.', sub: 'Safe. And stylish.',
        win: { glitter: 1, rep: 2, text: 'You name it Sir Pointy. People move out of its way. Sir Pointy is watching over you now.' } },
      { key: 'return', kind: 'talk', label: 'Take it back to the Office of Cones', sub: 'Safe. There is a reward.',
        win: { gold: 'm', rep: 3, text: '"NUMBER FORTY-ONE! YOU CAME HOME!" The Office of Cones has been so worried. The other forty are lined up to say hello.' } },
      { key: 'swap', kind: 'trick', label: 'Quietly put it on the ship next door', sub: 'Risky. Do not giggle.', p: 0.5,
        win: { gold: 'l', text: 'The ship next door belongs to a millionaire who has always wanted one. You are paid a silly amount of money.' },
        lose: { rep: -3, text: 'You giggled. Everybody heard. You have to stand next to the cone for ten minutes and think about what you did.' } },
    ],
  },
  {
    id: 'nothing', faction: null, who: 'npc', mood: 'neutral', title: 'Nothing Is Happening',
    text: 'Nothing is happening at {planet} today. Nothing at all. {name} looks at you with very big, very hopeful eyes. "You could MAKE something happen," says {name}.',
    options: [
      { key: 'parade', kind: 'pay', label: 'Hold a parade', sub: '{n} gold', cost: { gold: [12, 4] },
        win: { rep: 9, text: 'One drum, two flags and a very confused goat. It is the best parade {planet} has had all week, and everybody will remember who paid for it.' } },
      { key: 'song', kind: 'trick', label: 'Start a sing-song', sub: 'A bit risky. Somebody has to start.', p: 0.65,
        win: { gold: 'm', rep: 4, text: 'First one voice, then ten, then the whole dock. Somebody passes a bucket round, and it comes back full.' },
        lose: { rep: 1, gold: 's', text: 'You sing all alone, all the way to the end. One person claps, very slowly. It is your own engineer. The echo tips you.' } },
      { key: 'enjoy', kind: 'talk', label: 'Enjoy the nothing', sub: 'Safe. Ahhh.',
        win: { hull: 0.5, rations: 1, text: 'You sit. You sip. The kettle clicks. The repair crew quietly fixes half the ship, just for something to do.' } },
    ],
  },
];
export const EVENT_BY_ID = Object.fromEntries(EVENTS.map((e) => [e.id, e]));

// ---------------------------------------------------------------- every other line

export const WT = {
  // said in flight; one station's lines start with its name and fit in 64 characters. {site} and {world} are names
  locks: 'WEAPONS: two old locks hold the door shut. Pop them!',
  cannon: 'WEAPONS: an old cannon guards this place. Knock it out!',
  squad: 'WEAPONS: somebody got here first. Chase them off!',
  clear: 'The way to the {site} is clear!',
  fast: 'HELM: too fast to scan! Hold {brake} and hover in the ring.',
  weak: 'ENGINEER: RADAR is asleep. Give it power so we can scan!',
  boost: 'ENGINEER: more RADAR power makes the scan faster!',
  busy: 'WEAPONS: clear the way first, then we can scan!',
  ambush: 'Here they come! Beat them, and the prize is yours.',
  ambushEvent: 'Here they come! Shields up!',
  fled: 'They have gone. The {site} will still be here when you come back.',
  rumour: 'New on the map: the {site} on {world}!',
  regrown: 'Word is that a few supplies have turned up on {world} again.',
  // the objective line (40), with the longest site and world names; advice per station (30)
  title: 'EXPLORE {world}', titleLead: 'A RUMOUR', titleFight: 'AMBUSH!',
  go: 'Fly low over the {site}', scan: 'Scan the {site}', shoot: 'Clear the way to the {site}', follow: 'Follow the rumour to {world}', fight: 'Beat the ambush',
  adviceGo: { helm: 'Fly low to the yellow ring', weapons: 'Look out for guards', eng: 'ENGINES now, RADAR soon' },
  adviceScan: { helm: 'Hover in the ring: BRAKE', weapons: 'Keep a lookout', eng: 'More RADAR = faster scan' },
  adviceShoot: { helm: 'Get us in range', weapons: 'Brackets = targets', eng: 'Power to GUNS' },
  adviceFar: { helm: 'Follow the yellow arrow', weapons: null, eng: 'Power to ENGINES' },
  ringLabel: 'SCAN', ringWord: 'SCANNING', ringLead: 'RUMOUR', ringStop: 'GUARDED', // on the ring itself (10)
  names: { locks: 'OLD DOOR LOCK', cannon: 'GRUMPY OLD CANNON' },
  // dialogs
  siteTitle: '{world} · {site}', foundTitle: 'WELL EXPLORED!', luckTitle: 'OH WELL!', fightTitle: 'UH-OH!', eventTitle: '{planet} · {title}',
  leave: 'Leave it alone for now', leaveSub: 'Nothing happens. You can come back.',
  skip: 'Not now, thank you', skipSub: 'Straight to the docks.',
  ok: 'Hooray!', okPlain: 'Right then!', okFight: 'Battle stations!', okDock: 'On to the docks',
  goldCost: '{n} gold', noCells: 'Not enough energy cells',
  allDone: 'That was the last wild place in the whole galaxia. You have explored them ALL!',
  // what the crew got, joined up as "You got A, B and C."
  got: 'You got {list}.', and: ' and ',
  gold: '{n} gold', rations: ['1 ration', '{n} rations'], cells: ['1 energy cell', '{n} energy cells'], ord: ['1 ordnance', '{n} ordnance'],
  repaired: 'Your hull is patched up.', knocked: 'The hull took a knock.',
  relic: 'TREASURE: {name}! {text}', relicAgain: 'You already have one, so you sell this one for {n} gold.',
  mark: 'UPGRADE: your {item} is now Mk {mk}!', markFirst: 'UPGRADE: you get {item}, your very first gadget!', markNone: 'Then you spot that your own parts are just as good, so you sell it for {n} gold.',
  markSub: 'Risky. Your parts are as good: sell it for gold.', markSubPay: '3 rations for a part to sell. Yours are as good.',
  deal: 'Everything here is {n}% off until you launch.', lead: 'New on your map: the {site} on {world}.', leadNone: 'You have already been there! Old maps still sell for {n} gold.',
  fed: 'Rations full, and repairs are 50% faster until your next mission is done.', overclock: '+1 power pip until your next mission is done.', glitter: 'Your next trick is more likely to work.',
};

// Static tables are frozen, nested rows too (90 §2).
const deepFreeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v); return Object.freeze(o); };
for (const t of [WILD, GOLD, WILDS, WILD_BY_ID, SITE_BY_ID, SITE_WORLD, RELICS, FINDS, AGAIN, AGAIN_OPTIONS, VISIT, EVENTS, EVENT_BY_ID, WT]) deepFreeze(t);
