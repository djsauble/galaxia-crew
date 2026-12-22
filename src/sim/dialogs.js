// Planet menus (dialog nodes) and the helpers that drive them by option key.
import { FACTIONS, HULLS, WEAPONS, AMMO, UPGRADES, TUNE, NPC_NAMES } from './data.js';
import { emit, say } from './core.js';
import { refreshStats } from './ships.js';
import { repTier, price, rationCap, cellCap, questLevel, genOffers, abandonQuest, hail, makePlayerShip } from './campaign.js';

// ---------------------------------------------------------------- driving nodes by key

// The option with this key. v1 nodes have no keys yet, so a key also matches the start of a label.
function findOpt(node, key) {
  if (!node) return null;
  return node.options.find((o) => o.key === key) || node.options.find((o) => o.key == null && o.label.startsWith(key));
}

export function choose(w, key) {
  const o = findOpt(w.dialog, key);
  if (!o || o.disabled) return false;
  o.act();
  return true;
}

export function walk(w, keys) {
  for (const k of keys) if (!choose(w, k)) return false;
  return true;
}

export const opt = (key, label, extra) => ({ key, label, ...extra });

// ---------------------------------------------------------------- nodes

function speakerFor(w, f, seedKey) {
  const names = NPC_NAMES[f];
  let h = 0;
  for (const ch of String(seedKey)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { faction: f, name: names[h % names.length], v: h % 3 };
}

export function talk(w, pl, mood, text, options, extra = {}) {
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

export function victoryDialog(w, q) {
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

// ---------------------------------------------------------------- v2 node names (40 §5). v1 equivalents where v1 has one;
// the rest return null until phases 1 and 3 build them.

export const hubNode = (w, planet) => planetDialog(w, planet);
export const boardNode = (w, planet) => missionsDialog(w, planet);
export const storesNode = (w, planet) => storesDialog(w, planet);
export const victoryNode = (w, planet, q) => victoryDialog(w, q);
export const briefNode = () => null;
export const abandonConfirmNode = () => null;
export const serviceNode = () => null;
export const allegianceNode = () => null;
export const chatNode = () => null;
export const fineNode = () => null;
export const pledgeNode = () => null;
export const welcomeNode = () => null;
