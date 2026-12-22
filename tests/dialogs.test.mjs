// Planet menus (40 12.3 items 7 and 8, 90 7.1): the menu walker over every planet × tier × allegiance state,
// the node contract, rng neutrality, and the key-driven helpers. Run: node tests/dialogs.test.mjs
import { test, assert } from './lib/harness.mjs';
import { freshWorld as fresh, runSteps } from './lib/worlds.mjs';
import { planetById } from '../src/sim/world.js';
import { hail, parkInOrbit, pledge, win } from '../src/sim/campaign.js';
import { choose, walk, hubNode, opt } from '../src/sim/dialogs.js';
import { mkQuest } from '../src/sim/legacyquests.js';
import { FACTION_IDS } from '../src/sim/data.js';

const REPS = { HOSTILE: -60, WARY: -10, NEUTRAL: 10, FRIENDLY: 40 };
const STATES = ['unpledged', 'ally', 'elsewhere', 'won'];

// A crew in a given allegiance state toward planet pl's faction, with rep r toward it, parked and hailing.
function setup(planetId, tier, state, seed = 3) {
  const w = fresh('adventurers', seed);
  const c = w.c;
  c.encT = 1e9; c.gold = 5000; c.missionsDone = 2;
  const pl = planetById(w, planetId), f = pl.faction;
  const other = FACTION_IDS.find((g) => g !== f);
  if (state === 'ally' || state === 'won') { c.rep[f] = 50; c.doneBy[f] = 4; pledge(w, f, pl); if (state === 'won') win(w); w.pendingDialog = null; }
  if (state === 'elsewhere') { c.rep[other] = 50; c.doneBy[other] = 4; pledge(w, other, w.planets.find((p) => p.faction === other)); }
  if (state === 'unpledged' || state === 'elsewhere') c.rep[f] = REPS[tier];
  c.ships.tricannon.tech.gun = tier === 'FRIENDLY' ? { id: 'disint', mk: 1, paid: 140 } : null;
  c.ships.tricannon.tech.heavy = { id: 'kegs', mk: 1, paid: 130 };
  parkInOrbit(w, w.player, pl, 1, 0, 300);
  w.nearPlanet = pl; w.hostilesNear = false; w.dialog = null;
  assert.ok(hail(w), `${planetId} ${tier} ${state}: hail`);
  return w;
}

// The 7.1 contract for one node. CHECKED collects every node id that passed.
const CHECKED = new Set();
function checkNode(node, where) {
  const at = `${where} > ${node.id}`;
  CHECKED.add(node.id);
  assert.equal(typeof node.id, 'string', at); assert.equal(typeof node.kind, 'string', at);
  assert.equal(typeof node.text, 'string', at);
  assert.ok(Array.isArray(node.options) && node.options.length, `${at}: options`);
  const keys = node.options.map((o) => o.key);
  assert.equal(new Set(keys).size, keys.length, `${at}: unique keys ${keys}`);
  for (const o of node.options) {
    assert.equal(typeof o.key, 'string', `${at}: key`); assert.equal(typeof o.label, 'string', `${at}: label`);
    assert.equal(typeof o.act, 'function', `${at}: ${o.key} act`);
    if (o.disabled) assert.ok(o.why, `${at}: ${o.key} disabled without why`);
  }
  if (node.id !== 'enc') assert.ok(Number.isInteger(node.back) && node.options[node.back], `${at}: back points at an exit`);
  const json = JSON.stringify(node.data);
  assert.ok(json !== undefined, `${at}: data`);
  assert.deepEqual(JSON.parse(json), JSON.parse(JSON.stringify(node.data)), `${at}: data is plain JSON`);
}

// Opens every enabled option to depth 4 (the state carries on between branches, as v1's walker did).
function walkAll(w, depth, where, seen) {
  const node = w.dialog;
  if (!node) return;
  checkNode(node, where);
  if (depth >= 4) return;
  for (const o of node.options) {
    if (o.disabled || o.key === 'launch' || o.key === 'leave' || o.key === 'new') continue;
    const sig = `${node.id}/${o.key}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    w.dialog = node;
    o.act();
    if (w.dialog && w.dialog !== node) walkAll(w, depth + 1, `${where} > ${o.key}`, seen);
  }
}

// ---------------------------------------------------------------- the walker (12.3 item 7)

test('12.3 item 7: every planet × tier × allegiance state opens to depth 4 and every node keeps the contract', () => {
  const ids = new Set();
  for (const pl of ['whiskeron', 'vulpina', 'hopperion', 'bambu', 'grizzelda', 'quillhaven', 'scallywag']) {
    for (const state of STATES) {
      for (const tier of state === 'unpledged' || state === 'elsewhere' ? Object.keys(REPS) : ['ALLIED']) {
        const w = setup(pl, tier, state);
        const where = `${pl}/${tier}/${state}`;
        if (tier === 'HOSTILE') assert.equal(w.dialog.id, 'fine', where); else assert.equal(w.dialog.id, 'hub', where);
        const seen = new Set();
        const root = w.dialog;
        walkAll(w, 0, where, seen);
        for (const s of seen) ids.add(s.split('/')[0]);
        ids.add(w.dialog ? w.dialog.id : root.id);
        // with a quest held: the board, the abandon confirm
        if (root.id === 'hub') {
          w.c.quest = mkQuest(w, 'raid', planetById(w, pl), 2);
          w.dialog = hubNode(w, planetById(w, pl));
          const seenQ = new Set();
          walkAll(w, 0, `${where}/quest`, seenQ);
          for (const x of seenQ) ids.add(x.split('/')[0]);
        }
        runSteps(w, 0.5);
      }
    }
  }
  for (const id of ['hub', 'fine', 'board', 'brief', 'abandonConfirm', 'stores', 'tech', 'yard', 'allegiance', 'chat']) {
    assert.ok(ids.has(id) || CHECKED.has(id), `never opened ${id}`);
  }
});

test('the ready-to-pledge hub leads through the oath; every pledge node keeps the contract', () => {
  for (const f of FACTION_IDS) {
    const pl = f === 'pirates' ? 'scallywag' : FACTION_IDS.includes(f) && { men: 'vulpina', plush: 'bambu', fantasy: 'grizzelda' }[f];
    const w = setup(pl, 'NEUTRAL', 'unpledged');
    w.c.rep[f] = 50; w.c.doneBy[f] = 4;
    w.dialog = hubNode(w, planetById(w, pl));
    assert.equal(w.dialog.options[0].key, 'oath', f);
    for (const k of ['oath', 'swear', 'c']) { assert.ok(choose(w, k), `${f}: ${k}`); checkNode(w.dialog, f); }
    assert.equal(w.dialog.id, 'pledge3');
    assert.ok(w.dialog.big);
    assert.ok(choose(w, 'ok'));
    assert.equal(w.c.ally, f);
    assert.equal(w.dialog.id, 'hub');
  }
});

// ---------------------------------------------------------------- rng neutrality (12.3 item 8)

const NAV = new Set(['missions', 'stores', 'tech', 'yard', 'allegiance', 'chat', 'more', 'back', 'abandon', 'no', 'oath', 'later', 'crew']);

function browse(w, depth = 0) {
  const node = w.dialog;
  if (!node || depth > 3) return;
  for (const o of node.options) {
    if (o.disabled || !(NAV.has(o.key) || o.key.startsWith('offer:'))) continue;
    w.dialog = node;
    o.act();
    if (w.dialog && w.dialog !== node && o.key !== 'back' && o.key !== 'no' && o.key !== 'later') browse(w, depth + 1);
  }
  w.dialog = node;
}

test('12.3 item 8: browsing every node leaves w.rng where it was (after the first board open)', () => {
  for (const pl of ['hopperion', 'bambu', 'scallywag', 'whiskeron']) {
    for (const quest of [false, true]) {
      const a = setup(pl, 'FRIENDLY', 'unpledged', 9), b = setup(pl, 'FRIENDLY', 'unpledged', 9);
      for (const w of [a, b]) {
        w.c.rep[w.dialog.data.faction] = 50; w.c.doneBy[w.dialog.data.faction] = 4; // the oath row too
        if (quest) w.c.quest = mkQuest(w, 'raid', planetById(w, pl), 2);
        w.dialog = hubNode(w, planetById(w, pl));
        choose(w, 'missions'); choose(w, 'back'); // the first board open may fill the offer cache
      }
      browse(a);
      assert.equal(a.rng(), b.rng(), `${pl}${quest ? ' with a quest' : ''}`);
    }
  }
});

// ---------------------------------------------------------------- driving nodes by key

test('choose and walk pick options by key; missing or disabled keys are refused', () => {
  const w = setup('hopperion', 'NEUTRAL', 'unpledged');
  assert.equal(w.dialog.id, 'hub');
  assert.equal(choose(w, 'nothing like this'), false);
  assert.equal(choose(w, 'Stores'), false, 'labels are not keys');
  assert.ok(choose(w, 'stores'));
  assert.equal(w.dialog.id, 'stores');
  assert.ok(walk(w, ['back', 'missions', 'back']));
  assert.equal(w.dialog.id, 'hub');
  assert.equal(walk(w, ['stores', 'nope', 'back']), false);
  assert.equal(w.dialog.id, 'stores');
  w.dialog = null;
  assert.equal(choose(w, 'stores'), false);
  let hit = '';
  w.dialog = { id: 't', options: [opt('a', 'A', { act: () => { hit = 'a'; } }), opt('off', 'Off', { disabled: true, why: 'no', act: () => { hit = 'off'; } })] };
  assert.equal(choose(w, 'off'), false);
  assert.ok(choose(w, 'a'));
  assert.equal(hit, 'a');
});

test('the hub has the 40 5.3 rows in order, and the crew row nudges after a mission', () => {
  const w = setup('bambu', 'FRIENDLY', 'unpledged');
  assert.deepEqual(w.dialog.options.map((o) => o.key), ['missions', 'stores', 'tech', 'yard', 'crew', 'allegiance', 'chat', 'launch']);
  assert.equal(w.dialog.options[w.dialog.back].key, 'launch');
  w.c.flags.swapNudge = true;
  w.dialog = hubNode(w, planetById(w, 'bambu'));
  const crew = w.dialog.options.find((o) => o.key === 'crew');
  assert.equal(crew.sub, 'Want a turn at another station?');
  assert.equal(crew.tone, 'nudge');
  w.events.length = 0;
  choose(w, 'crew');
  assert.ok(w.events.some((e) => e.type === 'openCrew' && e.from === 'planet'));
  assert.ok(!w.c.flags.swapNudge);
  assert.equal(w.dialog.id, 'hub', 'the dialog stays on the hub');
  assert.ok(choose(w, 'launch'));
  assert.equal(w.dialog, null);
});

test('chat shows lines in order, wrapping, with no rng', () => {
  const w = setup('hopperion', 'NEUTRAL', 'unpledged');
  const texts = [];
  choose(w, 'chat');
  for (let i = 0; i < 8; i++) { texts.push(w.dialog.text); choose(w, 'more'); }
  assert.equal(texts[0], texts[6], 'six lines, then round again');
  assert.equal(new Set(texts.slice(0, 6)).size, 6);
});
