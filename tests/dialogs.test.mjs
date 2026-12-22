// Planet menus (40 12.3 items 7 and 8; 90 7.1, 7.2): the menu walker over every planet × tier × allegiance state
// (with and without a mission held), the node contract on every node it reaches, rng neutrality, choose and walk,
// and the rules of each node: hub, board, stores, the tech grid and its confirm, the shipyard and hangar, refit,
// the seven signature services, allegiance, the oath, the fine, victory and welcome. Run: node tests/dialogs.test.mjs
import { test, assert } from './lib/harness.mjs';
import { freshWorld as fresh } from './lib/worlds.mjs';
import { planetById } from '../src/sim/world.js';
import { hail, parkInOrbit, pledge, win, tierOf, priceAt, refitRate, setRep, missionLevel } from '../src/sim/campaign.js';
import {
  choose, walk, hubNode, opt, victoryNode, welcomeNode, boardNode, fineNode, storesNode, chatNode, pledgeNode, talkNode,
} from '../src/sim/dialogs.js';
import { techNode, techConfirmNode, yardNode, refitNode, refitConfirmNode, techCell } from '../src/sim/shopnodes.js';
import { FACTIONS, FACTION_IDS, LINES, PLANETS } from '../src/sim/data.js';
import { TECH, TECH_GRID, techPrice, ordnanceCap } from '../src/sim/techdata.js';
import { HULLS } from '../src/sim/hulldata.js';
import { PLANET_INFO, REP } from '../src/sim/campdata.js';
import { COUNTER } from '../src/sim/camptext.js';
import { MISSIONS } from '../src/sim/missiondata.js';
import { resetEngCursor, engRows, repairPicks } from '../src/sim/crew.js';

const PIDS = PLANETS.map((p) => p.id);
const MISSIONS_LEN = (tpl) => MISSIONS[tpl].stages.length;
const REPS = { HOSTILE: -60, WARY: -10, NEUTRAL: 10, FRIENDLY: 40, TRUSTED: 50 };
// won: the war won for this planet's faction; wonElsewhere: won for another one (40 11.2 keep flying).
const STATES = ['unpledged', 'ally', 'elsewhere', 'won', 'wonElsewhere'];
const tiersFor = (state) => (state === 'ally' || state === 'won' ? ['ALLIED'] : state === 'unpledged' ? Object.keys(REPS) : ['HOSTILE', 'WARY', 'NEUTRAL', 'FRIENDLY']);
const option = (w, key) => w.dialog && w.dialog.options.find((o) => o.key === key);
const keys = (w) => w.dialog.options.map((o) => o.key);
const msgs = (w) => w.events.filter((e) => e.type === 'msg').map((e) => e.text);

// Park the crew at a planet and hail it.
function dock(w, id) {
  const pl = planetById(w, id);
  parkInOrbit(w, w.player, pl, 1, 0, 300);
  w.nearPlanet = pl; w.hostilesNear = false; w.dialog = null;
  assert.ok(hail(w), `hail ${id}`);
  return pl;
}

// A crew in an allegiance state toward planet id's faction (tier: its standing there), docked and hailing.
// held: also holding a mission accepted here (null when the board had nothing to accept).
function setup(id, tier, state, { held = false, seed = 3, gold = 5000 } = {}) {
  const w = fresh('adventurers', seed), c = w.c;
  c.encT = 1e9; c.gold = gold; c.missionsDone = 2; c.rank = 3;
  const pl = planetById(w, id), f = pl.faction, other = FACTION_IDS.find((g) => g !== f);
  if (state === 'ally' || state === 'won') {
    c.rep[f] = 50; c.doneBy[f] = 4; pledge(w, f, pl);
    if (state === 'won') { win(w); w.pendingDialog = null; }
  }
  if (state === 'elsewhere' || state === 'wonElsewhere') {
    c.rep[other] = 50; c.doneBy[other] = 4; pledge(w, other, planetById(w, FACTIONS[other].planets[0]));
    if (state === 'wonElsewhere') { win(w); w.pendingDialog = null; }
  }
  if (state === 'unpledged' || state === 'elsewhere' || state === 'wonElsewhere') c.rep[f] = REPS[tier];
  if (tier === 'TRUSTED') c.doneBy[f] = 4;
  c.ships.tricannon.tech.gun = tier === 'FRIENDLY' ? { id: 'disint', mk: 1, paid: 140 } : null;
  c.ships.tricannon.tech.heavy = { id: 'kegs', mk: 1, paid: 130 };
  w.events.length = 0;
  dock(w, id);
  if (held) {
    if (w.dialog.id !== 'hub' || !choose(w, 'missions')) return null;
    const o = w.dialog.options.find((x) => x.key.startsWith('offer:') && !x.disabled);
    if (!o || !walk(w, [o.key, 'accept']) || !c.mission) return null;
  }
  return w;
}

// ---------------------------------------------------------------- the node contract (90 7.1, 7.2)

const IDS = ['hub', 'fine', 'board', 'brief', 'abandonConfirm', 'stores', 'tech', 'techConfirm', 'yard', 'yardConfirm', 'refit',
  'refitConfirm', 'service', 'serviceResult', 'allegiance', 'pledge1', 'pledge2', 'pledge3', 'chat', 'victory', 'welcome', 'missionTalk'];
const KIND = {
  hub: 'hub', fine: 'fine', board: 'board', brief: 'brief', abandonConfirm: 'confirm', techConfirm: 'confirm', yardConfirm: 'confirm',
  refitConfirm: 'confirm', stores: 'store', tech: 'tech', yard: 'yard', refit: 'refit', service: 'service', serviceResult: 'service',
  allegiance: 'allegiance', pledge1: 'pledge', pledge2: 'pledge', pledge3: 'pledge', chat: 'talk', victory: 'victory', welcome: 'welcome',
  missionTalk: 'talk',
};
// The data keys of 90 7.2 (and 40 5.3 to 5.12, 3.5).
const DATA = {
  hub: 'planet faction tier rep next role roleName leader ally isAllyPlanet isHome oathReady facilities mission startHere swapNudge notices',
  fine: 'fine broke', board: 'rules offers active progress bigger', brief: 'offer', stores: 'items',
  tech: 'hull hullName cls column marksSold canRefit refundRate labPlanet lines preview',
  yard: 'sale hangar flying fleet refitRate compare', refit: 'rate lines',
  service: 'service name price active note', serviceResult: 'service name price active note',
  allegiance: 'faction perk flagship mk3 progress consequences ally isHome',
  pledge1: 'step faction speech perk flagship mk3 homePort labPlanet yardPlanet consequences preview',
  victory: 'ally enemy stats award', welcome: 'refund hull lostPaperwork', missionTalk: 'tpl',
};
DATA.pledge2 = DATA.pledge1; DATA.pledge3 = DATA.pledge1;
// The option keys of 90 7.2, as a pattern over the keys in order.
const KEYS = {
  hub: /^(oath )?missions stores tech (yard )?service crew allegiance chat launch$/,
  fine: /^pay leave$/, brief: /^accept back$/, chat: /^more back$/,
  board: /^((offer:\d+ )*back|back abandon)$/,
  abandonConfirm: /^no yes$/, techConfirm: /^no yes$/, yardConfirm: /^no yes$/, refitConfirm: /^no yes$/,
  stores: /^repair ration rationFill cell ord ordFill back$/,
  tech: /^buy:gun buy:heavy buy:defense buy:drive (strip:gun strip:heavy strip:defense strip:drive )?back$/,
  yard: /^(hull:\w+ )*(fly:\w+ )+refit back$/,
  refit: /^strip:gun strip:heavy strip:defense strip:drive back$/,
  service: /^(buy|ask|open|(papers:\w+ ?)+) ?back$/, serviceResult: /^ok$/,
  allegiance: /^oath (sethome )?back$/,
  pledge1: /^swear later$/, pledge2: /^a b c back$/, pledge3: /^ok$/,
  victory: /^keep new$/, welcome: /^ok$/, missionTalk: /^ok$/,
};
const SEEN = new Set();

function checkNode(node, where) {
  const at = `${where} > ${node.id}`;
  SEEN.add(node.id);
  assert.ok(IDS.includes(node.id), `${at}: id`);
  assert.equal(node.kind, KIND[node.id], `${at}: kind`);
  assert.ok(node.planet === null || PIDS.includes(node.planet), `${at}: planet`);
  assert.equal(typeof node.title, 'string', `${at}: title`);
  assert.ok(typeof node.text === 'string' && node.text.length > 0, `${at}: text`);
  assert.ok(!/\{(F|item|LINE|name|planet|gold|n|k|rep|ally|short|hull|title|goal|pct|refund|price|mk|lab|wingName)\}/.test(node.text), `${at}: unfilled token in "${node.text}"`);
  assert.equal(typeof node.big, 'boolean', at); assert.equal(typeof node.incoming, 'boolean', at);
  if (node.speaker) for (const k of ['faction', 'name', 'v', 'mood']) assert.ok(k in node.speaker, `${at}: speaker.${k}`);
  assert.ok(Array.isArray(node.options) && node.options.length, `${at}: options`);
  const ks = node.options.map((o) => o.key);
  assert.equal(new Set(ks).size, ks.length, `${at}: unique keys ${ks}`);
  assert.match(ks.join(' '), KEYS[node.id], `${at}: keys`);
  for (const o of node.options) {
    assert.equal(typeof o.key, 'string', `${at}: key`);
    assert.ok(typeof o.label === 'string' && o.label.length, `${at}: ${o.key} label`);
    assert.equal(typeof o.act, 'function', `${at}: ${o.key} act`);
    assert.equal(typeof o.disabled, 'boolean', `${at}: ${o.key} disabled`);
    if (o.disabled) assert.ok(typeof o.why === 'string' && o.why.length, `${at}: ${o.key} disabled without why`);
    else assert.equal(o.why, null, `${at}: ${o.key} why on an enabled option`);
    if (o.cost != null) assert.ok(Number.isInteger(o.cost) && o.cost >= 0, `${at}: ${o.key} cost ${o.cost}`);
    if (o.sub != null) assert.equal(typeof o.sub, 'string', `${at}: ${o.key} sub`);
    if (o.tone != null) assert.ok(o.tone === 'star' || o.tone === 'nudge', `${at}: ${o.key} tone`);
    assert.ok(!o.allHands || o.key === 'swear', `${at}: ${o.key} allHands`);
    if (o.preview) { assert.ok(HULLS[o.preview.hull], `${at}: ${o.key} preview.hull`); assert.equal(typeof o.preview.tech, 'object'); }
  }
  assert.ok(Number.isInteger(node.back) && node.options[node.back], `${at}: back points at an option`);
  assert.ok(!node.options[node.back].disabled, `${at}: the exit is usable`);
  assert.ok(node.data && typeof node.data === 'object', `${at}: data`);
  assert.deepEqual(JSON.parse(JSON.stringify(node.data)), node.data, `${at}: data is plain JSON`);
  for (const k of (DATA[node.id] || '').split(' ').filter(Boolean)) assert.ok(k in node.data, `${at}: data.${k}`);
  if (node.id === 'tech') {
    assert.deepEqual(node.data.lines.map((l) => l.line), LINES);
    for (const l of node.data.lines) assert.deepEqual(l.cells.map((x) => x.faction), FACTION_IDS, `${at}: cells`);
  }
  if (node.data.preview) assert.ok(HULLS[node.data.preview.hull], `${at}: data.preview`);
}

// Opens every enabled option below the current node to depth 4; the state carries on within one branch.
function explore(w, depth, where, seen) {
  const node = w.dialog;
  if (!node) return;
  checkNode(node, where);
  if (depth >= 4) return;
  for (const key of node.options.map((o) => o.key)) {
    const o = node.options.find((x) => x.key === key);
    const sig = `${node.id}/${key}`;
    if (o.disabled || seen.has(sig)) continue;
    seen.add(sig);
    w.dialog = node;
    o.act();
    if (w.dialog && w.dialog !== node) explore(w, depth + 1, `${where} > ${key}`, seen);
  }
}

// ---------------------------------------------------------------- the walker (40 12.3 item 7)

test('40 12.3 item 7: every planet × tier × allegiance state, with and without a mission, opens to depth 4 and every node keeps 90 7.1', () => {
  let roots = 0, branches = 0;
  for (const id of PIDS) {
    for (const state of STATES) {
      for (const tier of tiersFor(state)) {
        for (const held of tier === 'HOSTILE' ? [false] : [false, true]) {
          const opts = { held };
          const probe = setup(id, tier, state, opts);
          if (!probe) continue;
          const where = `${id}/${tier}/${state}${held ? '/held' : ''}`;
          assert.equal(probe.dialog.id, tier === 'HOSTILE' ? 'fine' : 'hub', where);
          if (tier !== 'HOSTILE') assert.equal(probe.dialog.data.tier, tierOf(probe.c, probe.dialog.data.faction), where);
          checkNode(probe.dialog, where);
          roots++;
          // one fresh crew per row of the root, so every row is explored from the docked state
          for (const key of keys(probe)) {
            const w = setup(id, tier, state, opts), root = w.dialog, o = option(w, key);
            if (o.disabled) continue;
            branches++;
            o.act();
            if (w.dialog && w.dialog !== root) explore(w, 1, `${where} > ${key}`, new Set([`${root.id}/${key}`]));
          }
        }
      }
    }
  }
  assert.ok(roots >= 140 && branches >= 1100, `${roots} roots, ${branches} branches`);
  for (const id of IDS.filter((x) => !['victory', 'welcome', 'missionTalk'].includes(x))) assert.ok(SEEN.has(id), `the walker never opened ${id}`);
});

test('victory, welcome and a mission talk node keep 90 7.1', () => {
  const w = setup('bambu', 'ALLIED', 'won');
  w.c.deaths = 2; w.c.time = 4000; w.c.kills = 90;
  w.dialog = victoryNode(w, planetById(w, w.c.homePort));
  checkNode(w.dialog, 'victory');
  assert.ok(w.dialog.big);
  assert.equal(w.dialog.title, 'VICTORY FOR THE PLUSHIES!');
  assert.match(w.dialog.text, /hugged into submission/);
  assert.match(w.dialog.text, /Helm, Weapons, Engineering: take a bow\.\n\nMissions: 2 {3}Ships defeated: 90 {3}Tow trucks: 2 {3}Time: 67 min\nCrew award: SPACE BROOM/);
  w.events.length = 0;
  assert.ok(choose(w, 'new'));
  assert.equal(w.dialog, null);
  assert.ok(w.events.some((e) => e.type === 'newGame'));
  w.c.flags.lostPaperwork = 1; w.c.stats.v1Refund = 1234;
  w.dialog = welcomeNode(w, planetById(w, w.c.lastPlanet));
  checkNode(w.dialog, 'welcome');
  assert.match(w.dialog.text, /traded in for 1234 gold/);
  assert.match(w.dialog.text, /lost your old paperwork/);
  assert.deepEqual(w.dialog.data, { refund: 1234, hull: 'tricannon', lostPaperwork: true });
  assert.ok(choose(w, 'ok'));
  assert.equal(w.dialog, null);
  w.dialog = talkNode(w, planetById(w, 'bambu'), 'happy', 'Seven loud ducks! Thank you!', 'Happy to help', 'c_delivery');
  checkNode(w.dialog, 'missionTalk');
  assert.deepEqual(w.dialog.data, { tpl: 'c_delivery' });
  assert.ok(choose(w, 'ok'));
  assert.equal(w.dialog.id, 'hub', 'a mission talk node closes into the hub');
});

// ---------------------------------------------------------------- rng neutrality (40 12.3 item 8)

// Navigation only: every key that opens or closes a node without buying, swearing or accepting anything.
const NAV = /^(missions|stores|tech|yard|service|crew|allegiance|chat|more|back|abandon|no|oath|later|refit|open|swear|offer:\d+|buy:\w+|strip:\w+|hull:\w+)$/;

function browse(w, depth, seen) {
  const node = w.dialog;
  if (!node || depth > 4) return;
  for (const o of node.options) {
    const sig = `${node.id}/${o.key}`;
    if (o.disabled || !NAV.test(o.key) || seen.has(sig)) continue;
    seen.add(sig);
    w.dialog = node;
    o.act();
    if (w.dialog && w.dialog !== node) browse(w, depth + 1, seen);
  }
  w.dialog = node;
}

test('40 12.3 item 8: opening and closing every node leaves w.rng where it was (after the first board open)', () => {
  for (const id of PIDS) {
    for (const [tier, state, held] of [['TRUSTED', 'unpledged', false], ['FRIENDLY', 'unpledged', true], ['ALLIED', 'ally', false], ['ALLIED', 'won', true]]) {
      const a = setup(id, tier, state, { held, seed: 9 }), b = setup(id, tier, state, { held, seed: 9 });
      if (!a || !b) continue;
      for (const w of [a, b]) { choose(w, 'missions'); choose(w, 'back'); } // the first board open may fill the offer cache
      const g0 = a.c.gold, rep0 = JSON.stringify(a.c.rep), tech0 = JSON.stringify(a.c.ships);
      browse(a, 0, new Set());
      assert.equal(a.rng(), b.rng(), `${id}/${tier}/${state}${held ? '/held' : ''}`);
      assert.equal(a.c.gold, g0, 'browsing is free');
      assert.equal(JSON.stringify(a.c.rep), rep0); assert.equal(JSON.stringify(a.c.ships), tech0);
      assert.equal(a.c.ally, b.c.ally, 'browsing never swears');
    }
  }
});

// ---------------------------------------------------------------- driving nodes by key (90 7.3)

test('choose and walk pick options by key; missing or disabled keys are refused', () => {
  const w = setup('hopperion', 'NEUTRAL', 'unpledged');
  assert.equal(w.dialog.id, 'hub');
  assert.equal(choose(w, 'nothing like this'), false);
  assert.equal(choose(w, 'Stores'), false, 'labels are not keys');
  assert.ok(choose(w, 'stores'));
  assert.equal(w.dialog.id, 'stores');
  assert.ok(walk(w, ['back', 'missions', 'back']));
  assert.equal(w.dialog.id, 'hub');
  assert.equal(walk(w, ['stores', 'nope', 'back']), false, 'walk stops at the first failure');
  assert.equal(w.dialog.id, 'stores');
  w.dialog = null;
  assert.equal(choose(w, 'stores'), false);
  let hit = '';
  w.dialog = { id: 't', options: [opt('a', 'A', { act: () => { hit = 'a'; } }), opt('off', 'Off', { disabled: true, why: 'no', act: () => { hit = 'off'; } })] };
  assert.equal(choose(w, 'off'), false);
  assert.ok(choose(w, 'a'));
  assert.equal(hit, 'a');
  assert.deepEqual([opt('x', 'X').disabled, opt('x', 'X', { why: 'stale' }).why], [false, null], 'an enabled option carries no why');
});

// ---------------------------------------------------------------- hub (40 5.3)

test('the hub: the 40 5.3 rows in order, START HERE, the swap nudge, the notices and data', () => {
  const w = setup('bambu', 'FRIENDLY', 'unpledged');
  const c = w.c;
  assert.deepEqual(keys(w), ['missions', 'stores', 'tech', 'yard', 'service', 'crew', 'allegiance', 'chat', 'launch']);
  assert.equal(option(w, 'launch'), w.dialog.options[w.dialog.back]);
  assert.equal(option(w, 'tech').sub, 'Mk I fittings only');
  assert.equal(option(w, 'service').label, 'Bamboo Buffet');
  assert.equal(option(w, 'chat').label, 'Chat with General Boop');
  assert.equal(w.dialog.title, 'Bambu · The Bambu Stuffing Yards');
  assert.deepEqual(w.dialog.speaker, { faction: 'plush', name: 'General Boop', v: 1, mood: 'happy' });
  assert.match(w.dialog.text, /^Oh good, it is you\./);
  assert.ok(w.dialog.data.notices.includes('New: the Snugglecraft is for sale here.'), 'the first FRIENDLY dock at a yard');
  assert.deepEqual(w.dialog.data.next, null);
  c.missionsDone = 0;
  w.dialog = hubNode(w, planetById(w, 'bambu'));
  assert.equal(option(w, 'missions').sub, 'START HERE: earn gold and friends');
  assert.equal(option(w, 'missions').tone, 'nudge');
  assert.ok(w.dialog.data.startHere);
  c.flags.swapNudge = true;
  w.dialog = hubNode(w, planetById(w, 'bambu'));
  assert.equal(option(w, 'crew').sub, 'Want a turn at another station?');
  assert.equal(option(w, 'crew').tone, 'nudge');
  w.events.length = 0;
  assert.ok(choose(w, 'crew'));
  assert.ok(w.events.some((e) => e.type === 'openCrew' && e.from === 'planet'));
  assert.ok(!c.flags.swapNudge);
  assert.equal(w.dialog.id, 'hub', 'the dialog stays on the hub');
  assert.ok(choose(w, 'launch'));
  assert.equal(w.dialog, null);
  assert.ok(w.events.some((e) => e.type === 'save'));
  // WARY: tech look only, the service closed, the notice
  const v = setup('whiskeron', 'WARY', 'unpledged');
  assert.equal(option(v, 'tech').sub, 'closed to you (look only)');
  assert.equal(option(v, 'service').why, 'Come back when we like you');
  assert.ok(v.dialog.data.notices.includes('Their tech bay is closed to you. A mission for them would help.'));
  assert.deepEqual(v.dialog.data.next, { tier: 'NEUTRAL', at: 0 });
  assert.equal(v.dialog.speaker.mood, 'neutral');
  // the oath on top, with its notice; the OTHER line on an odd visit when pledged elsewhere
  const t = setup('quillhaven', 'TRUSTED', 'unpledged');
  assert.equal(keys(t)[0], 'oath');
  assert.equal(option(t, 'oath').tone, 'star');
  assert.equal(t.dialog.data.notices[0], 'The Fantasy are ready to offer you the oath.');
  const e = setup('quillhaven', 'NEUTRAL', 'elsewhere');
  assert.ok(!keys(e).includes('oath'));
  assert.equal(option(e, 'allegiance').sub, 'you fly for the Men');
  e.c.visits.quillhaven = 1;
  e.dialog = hubNode(e, planetById(e, 'quillhaven'));
  assert.match(e.dialog.text, /colours of the Men/);
  assert.equal(e.dialog.speaker.mood, 'neutral');
});

test('the hub at home: the HOME and HERO lines, the story star', () => {
  const w = setup('hopperion', 'ALLIED', 'ally');
  assert.ok(w.dialog.data.isHome && w.dialog.data.isAllyPlanet);
  assert.match(w.dialog.text, /^Welcome HOME!/);
  assert.equal(option(w, 'allegiance').sub, 'you are their ALLY');
  assert.equal(option(w, 'missions').sub, '★ story mission waiting');
  assert.equal(option(w, 'missions').tone, 'star');
  assert.ok(w.dialog.data.notices.includes('A story mission is waiting on the board.'));
  const h = setup('hopperion', 'ALLIED', 'won');
  assert.match(h.dialog.text, /Huggers of the Galaxia/);
  const s = setup('scallywag', 'ALLIED', 'ally');
  const lines = new Set();
  for (let i = 0; i < 2; i++) { dock(s, 'scallywag'); lines.add(s.dialog.text.split('\n')[0]); }
  assert.equal(lines.size, 2, 'the Rock alternates its HOME and ALLIED lines');
});

// ---------------------------------------------------------------- the tech grid (40 5.6)

test('techCell: the seven states and their whys, the price from techPrice through priceAt', () => {
  const w = setup('whiskeron', 'NEUTRAL', 'unpledged', { gold: 9999 });
  const c = w.c, wh = planetById(w, 'whiskeron');
  const cell = (planet, line, f) => techCell(c, planet, line, f);
  c.ships.tricannon.tech = { gun: null, heavy: null, defense: null, drive: null };
  let x = cell(wh, 'gun', 'men');
  assert.deepEqual([x.state, x.why, x.mk, x.nextMk, x.optKey, x.id], ['buy', null, 0, 1, 'buy:gun', 'disint']);
  assert.equal(x.price, priceAt(c, wh, 'tech', techPrice('gun', 1, 1)));
  assert.equal(cell('whiskeron', 'gun', 'men').price, x.price, 'a planet id works too');
  c.gold = 0;
  assert.deepEqual([cell(wh, 'gun', 'men').state, cell(wh, 'gun', 'men').why], ['buy', 'Not enough gold']);
  c.gold = 9999;
  x = cell(wh, 'gun', 'plush');
  assert.deepEqual([x.state, x.why, x.optKey, x.price], ['elsewhere', 'Sold at Hopperion and Bambu', null, null]);
  assert.equal(cell(wh, 'gun', 'pirates').why, 'Sold at Scallywag Rock');
  c.rep.men = -5;
  assert.deepEqual([cell(wh, 'gun', 'men').state, cell(wh, 'gun', 'men').why], ['locked-rep', 'They do not trust you yet']);
  c.rep.men = 10;
  c.ships.tricannon.tech.gun = { id: 'disint', mk: 1, paid: 126 };
  assert.deepEqual([cell(wh, 'gun', 'men').state, cell(wh, 'gun', 'men').why, cell(wh, 'gun', 'men').nextMk], ['locked-rep', 'Needs FRIENDLY', 2]);
  c.rep.men = 40;
  assert.deepEqual([cell(wh, 'gun', 'men').state, cell(wh, 'gun', 'men').mk], ['buy', 1]);
  assert.deepEqual([cell('vulpina', 'gun', 'men').state, cell('vulpina', 'gun', 'men').why], ['locked-yard', 'Mk I only here. See Whiskeron.']);
  c.ships.tricannon.tech.gun.mk = 2;
  assert.deepEqual([cell(wh, 'gun', 'men').state, cell(wh, 'gun', 'men').why], ['locked-rep', 'Allies only']);
  c.ships.tricannon.tech.gun.mk = 3;
  assert.deepEqual([cell(wh, 'gun', 'men').state, cell(wh, 'gun', 'men').why, cell(wh, 'gun', 'men').nextMk], ['max', 'Fully upgraded', 0]);
  // the line taken by another faction's item: locked here and in the other columns; installed in its own column
  c.ships.tricannon.tech.gun = { id: 'bubble', mk: 2, paid: 300 };
  assert.deepEqual([cell(wh, 'gun', 'men').state, cell(wh, 'gun', 'men').why], ['locked-line', 'MAIN GUN holds the Bubble Blaster. Refit at a shipyard first.']);
  assert.deepEqual([cell(wh, 'gun', 'plush').state, cell(wh, 'gun', 'plush').why, cell(wh, 'gun', 'plush').mk], ['installed', 'Upgrade at Hopperion', 2]);
  assert.equal(cell(wh, 'gun', 'fantasy').state, 'locked-line');
  c.ships.tricannon.tech.gun.mk = 3;
  assert.equal(cell(wh, 'gun', 'plush').why, 'Fully upgraded');
  // 12.3 item 5: a class 2 hull pays the class 1 price × 1.5 before priceAt
  c.ships.men2 = { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: 0 };
  c.hull = 'men2';
  assert.equal(cell(wh, 'defense', 'men').price, priceAt(c, wh, 'tech', techPrice('defense', 1, 2)));
  assert.equal(techPrice('defense', 1, 2), Math.round((techPrice('defense', 1, 1) * 1.5) / 5) * 5);
});

test('the tech bay: whole grid, this column only, no gold or tech changes before yes, the install', () => {
  const w = setup('hopperion', 'FRIENDLY', 'unpledged', { gold: 2000 });
  const c = w.c, pl = planetById(w, 'hopperion');
  c.ships.tricannon.tech = { gun: null, heavy: null, defense: null, drive: null };
  w.player.hp = w.player.maxHp * 0.6;
  w.dialog = hubNode(w, pl);
  assert.ok(choose(w, 'tech'));
  const d = w.dialog.data;
  assert.deepEqual([d.column, d.marksSold, d.canRefit, d.refundRate, d.labPlanet, d.hull, d.cls], ['plush', [1, 2, 3], false, null, 'hopperion', 'tricannon', 1]);
  assert.deepEqual(keys(w), ['buy:gun', 'buy:heavy', 'buy:defense', 'buy:drive', 'back'], 'a lab world strips nothing');
  const buy = option(w, 'buy:heavy');
  assert.equal(buy.label, 'Cuddle Swarm Mk I');
  assert.equal(buy.cost, priceAt(c, pl, 'tech', techPrice('heavy', 1, 1)));
  assert.match(buy.hint, /little homing|rocket/i);
  assert.deepEqual([buy.preview.highlight, buy.preview.tech.heavy], ['heavy', { id: 'swarm', mk: 1 }]);
  const g0 = c.gold;
  assert.ok(choose(w, 'buy:heavy'));
  assert.equal(w.dialog.id, 'techConfirm');
  assert.equal(c.gold, g0, 'no gold before yes'); assert.equal(c.ships.tricannon.tech.heavy, null, 'no tech before yes');
  assert.match(w.dialog.text, /^Fit the Cuddle Swarm\? It becomes this ship's HEAVY WEAPON, and the other three heavy weapon choices lock/);
  assert.equal(w.dialog.options[w.dialog.back].key, 'no');
  assert.ok(choose(w, 'no'));
  assert.equal(w.dialog.id, 'tech'); assert.equal(c.gold, g0);
  w.events.length = 0;
  c.ordnance = 1;
  const frac = w.player.hp / w.player.maxHp;
  assert.ok(walk(w, ['buy:heavy', 'yes']));
  assert.equal(w.dialog.id, 'tech');
  assert.equal(c.gold, g0 - buy.cost);
  assert.deepEqual(c.ships.tricannon.tech.heavy, { id: 'swarm', mk: 1, paid: buy.cost });
  assert.deepEqual(w.player.tech.heavy, { id: 'swarm', mk: 1 });
  assert.equal(c.ordnance, ordnanceCap(1), 'a free first rack');
  assert.ok(Math.abs(w.player.hp / w.player.maxHp - frac) < 1e-9, 'the hull fraction is kept');
  assert.ok(Math.abs(w.player.shFore + w.player.shAft - w.player.shCap) < 1e-6, 'both arcs full');
  assert.ok(w.events.some((e) => e.type === 'install' && e.line === 'heavy' && e.id === 'swarm' && e.mk === 1));
  assert.ok(w.events.some((e) => e.type === 'ui' && e.name === 'coin'));
  assert.ok(msgs(w).includes('Fitted: Cuddle Swarm! WEAPONS: press {heavy} to try it.'));
  // the upgrade: its own confirm words, paid adds up
  const up = option(w, 'buy:heavy');
  assert.equal(up.label, 'Cuddle Swarm Mk II');
  assert.ok(choose(w, 'buy:heavy'));
  assert.equal(w.dialog.text, `Upgrade the Cuddle Swarm to Mk II for ${up.cost} gold?`);
  assert.deepEqual(w.dialog.options.map((o) => o.label), ['Not yet', 'Upgrade!']);
  assert.ok(choose(w, 'yes'));
  assert.deepEqual(c.ships.tricannon.tech.heavy, { id: 'swarm', mk: 2, paid: buy.cost + up.cost });
  assert.ok(msgs(w).includes('Upgraded: Cuddle Swarm Mk II.'));
  assert.equal(option(w, 'buy:heavy').why, 'Allies only');
  // the gun's confirm mentions the box
  assert.ok(choose(w, 'buy:gun'));
  assert.match(w.dialog.text, /Your Plasma Repeater goes in a box\. The box goes in the bin\.$/);
  // no gold: the confirm's yes is disabled, and a stale confirm re-checks (no gold, no fit)
  c.gold = 0;
  w.dialog = techConfirmNode(w, pl, 'gun');
  assert.deepEqual([option(w, 'yes').disabled, option(w, 'yes').why], [true, 'Not enough gold']);
  const stale = techConfirmNode(w, pl, 'drive');
  w.dialog = { ...stale, options: stale.options.map((o) => ({ ...o, disabled: false, why: null })) };
  w.events.length = 0;
  assert.ok(choose(w, 'yes'));
  assert.equal(c.ships.tricannon.tech.drive, null);
  assert.ok(w.events.some((e) => e.type === 'ui' && e.name === 'deny'));
});

test('40 12.3 item 5: the line lock, and stripping by every route (50%, 80% at Grizzelda)', () => {
  const w = setup('hopperion', 'FRIENDLY', 'unpledged', { gold: 2000 });
  const c = w.c;
  c.rep.fantasy = 40;
  c.ships.tricannon.tech = { gun: null, heavy: null, defense: null, drive: null };
  dock(w, 'hopperion');
  assert.ok(walk(w, ['tech', 'buy:gun', 'yes']));
  dock(w, 'quillhaven');
  choose(w, 'tech');
  assert.equal(option(w, 'buy:gun').why, 'MAIN GUN holds the Bubble Blaster. Refit at a shipyard first.');
  assert.equal(w.dialog.data.lines[0].cells[1].state, 'installed');
  const routes = [
    ['bambu', ['tech'], 'tech', 0.5], ['bambu', ['yard', 'refit'], 'refit', 0.5],
    ['grizzelda', ['tech'], 'tech', 0.8], ['grizzelda', ['yard', 'refit'], 'refit', 0.8], ['grizzelda', ['service', 'open'], 'refit', 0.8],
  ];
  for (const [planet, path, back, rate] of routes) {
    c.ships.tricannon.tech.gun = { id: 'bubble', mk: 1, paid: 126 };
    dock(w, planet);
    assert.ok(walk(w, path), `${planet} ${path}`);
    if (w.dialog.id === 'tech') assert.equal(w.dialog.data.refundRate, rate);
    else assert.equal(w.dialog.data.rate, rate);
    const g0 = c.gold;
    assert.ok(choose(w, 'strip:gun'));
    assert.equal(w.dialog.id, 'refitConfirm');
    assert.equal(c.gold, g0, 'no gold before yes');
    assert.equal(w.dialog.text, `Strip the Bubble Blaster Mk I off your Tri-Cannon? You get ${Math.floor(126 * rate)} gold back and the line returns to the stock Plasma Repeater.`);
    w.events.length = 0;
    assert.ok(choose(w, 'yes'));
    assert.equal(w.dialog.id, back, 'the confirm returns where it was opened');
    assert.equal(c.gold - g0, Math.floor(126 * rate), `${planet} via ${path.join('>')}: ${rate * 100}%`);
    assert.equal(c.ships.tricannon.tech.gun, null);
    assert.equal(w.player.tech.gun.id, 'plasma', 'back to stock');
    assert.ok(w.events.some((e) => e.type === 'refit' && e.line === 'gun' && e.id === 'bubble'));
    assert.ok(msgs(w).includes(`Stripped the Bubble Blaster. +${Math.floor(126 * rate)} gold.`));
    assert.equal(option(w, 'strip:gun').why, 'nothing to strip');
    assert.equal(option(w, 'strip:gun').label, 'MAIN GUN: Plasma Repeater (stock)');
  }
  // free starter tech refunds nothing; no keeps it; a refit at WARY is look only
  c.ships.tricannon.tech.heavy = { id: 'kegs', mk: 1, paid: 0 };
  dock(w, 'grizzelda');
  assert.ok(walk(w, ['tech', 'strip:heavy', 'no']));
  assert.ok(c.ships.tricannon.tech.heavy);
  const g0 = c.gold;
  assert.ok(walk(w, ['strip:heavy', 'yes']));
  assert.equal(c.gold, g0, 'free items refund nothing');
  c.ships.tricannon.tech.heavy = { id: 'kegs', mk: 1, paid: 130 };
  c.rep.fantasy = -10;
  dock(w, 'grizzelda');
  w.dialog = refitNode(w, planetById(w, 'grizzelda'), 'yard');
  assert.equal(option(w, 'strip:heavy').why, 'They do not trust you yet');
  assert.equal(refitConfirmNode(w, planetById(w, 'grizzelda'), 'heavy', 'yard').options[1].disabled, true);
  w.dialog = techNode(w, planetById(w, 'grizzelda'));
  assert.equal(w.dialog.data.canRefit, false);
  assert.ok(w.dialog.data.lines.every((l) => l.stripKey === null));
});

// ---------------------------------------------------------------- shipyard and hangar (40 5.7, 20 §2)

test('the shipyard: gates, prices, the confirm, the hangar swap, compare, and the boards cleared', () => {
  const w = setup('bambu', 'NEUTRAL', 'unpledged', { gold: 9999 });
  const c = w.c, pl = planetById(w, 'bambu');
  c.rank = 6;
  c.ships.tricannon.tech = { gun: null, heavy: null, defense: { id: 'plate', mk: 1, paid: 120 }, drive: null };
  w.player.hp = w.player.maxHp * 0.6;
  assert.ok(choose(w, 'yard'));
  assert.deepEqual(keys(w), ['hull:plush2', 'hull:plush3', 'fly:tricannon', 'refit', 'back']);
  assert.equal(option(w, 'hull:plush2').why, 'Needs FRIENDLY');
  assert.equal(option(w, 'hull:plush3').why, 'Allies only');
  assert.match(w.dialog.text, /Your fleet: 1 of 7\./);
  const d = w.dialog.data;
  assert.deepEqual(d.sale.map((s) => [s.id, s.state]), [['plush2', 'gate'], ['plush3', 'gate']]);
  assert.deepEqual(d.hangar.map((h) => [h.id, h.current]), [['tricannon', true]]);
  assert.deepEqual(d.hangar[0].tech.defense, { id: 'plate', name: 'Dwarven Plate', mk: 1 });
  assert.ok(Math.abs(d.hangar[0].hp - 0.6) < 0.01);
  assert.equal(d.compare.plush2.hp, HULLS.plush2.hp, 'stock for a hull on sale');
  assert.ok(d.compare.tricannon.hp > HULLS.tricannon.hp, 'as fitted for an owned hull (Dwarven Plate)');
  assert.equal(d.compare.plush3.barrels, 4);
  assert.equal(option(w, 'fly:tricannon').sub, 'flying it now');
  // FRIENDLY: the frigate; nothing happens before yes; the purchase
  c.rep.plush = 40;
  w.dialog = yardNode(w, pl);
  const hull = option(w, 'hull:plush2'), price = priceAt(c, pl, 'hull', HULLS.plush2.price);
  assert.deepEqual([hull.disabled, hull.cost, hull.sub, hull.label], [false, price, `${price} gold`, 'Snugglecraft (class 2)']);
  assert.match(hull.hint, /Big, soft, twirly\n.*\nHULL 300 · SHIELDS 120 · ARMOR 5% · GUNS ×2 barrels · POWER 7 pips\nPERK Squishy:/);
  assert.deepEqual(hull.preview.tech, {});
  const g0 = c.gold;
  c.offers = { bambu: [] };
  assert.ok(choose(w, 'hull:plush2'));
  assert.equal(w.dialog.id, 'yardConfirm');
  assert.equal(w.dialog.text, `Buy the Snugglecraft for ${price} gold? It arrives with an EMPTY tech grid. Your Tri-Cannon flies to the hangar with all its tech, and you can swap back at any shipyard.`);
  assert.equal(c.gold, g0); assert.equal(c.hull, 'tricannon');
  w.events.length = 0;
  assert.ok(choose(w, 'yes'));
  assert.equal(w.dialog.id, 'yard');
  assert.equal(c.gold, g0 - price);
  assert.equal(c.hull, 'plush2'); assert.deepEqual(c.offers, {});
  assert.deepEqual(c.ships.plush2, { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: price });
  assert.equal(w.player.hullId, 'plush2'); assert.equal(w.player.hp, w.player.maxHp);
  assert.ok(Math.abs(c.ships.tricannon.hp - 0.6) < 0.01, 'the old ship keeps its damage in the hangar');
  assert.equal(missionLevel(c), 6, 'the first mission in the frigate is one level up');
  assert.ok(w.events.some((e) => e.type === 'hullBuy' && e.id === 'plush2'));
  assert.ok(w.events.some((e) => e.type === 'tip' && e.key === 'newhull'), 'the newhull tip');
  assert.ok(msgs(w).includes('New ship! The Snugglecraft is yours. Find a tech bay and fit it out.'));
  assert.deepEqual(keys(w), ['hull:plush3', 'fly:plush2', 'fly:tricannon', 'refit', 'back']);
  assert.match(option(w, 'fly:tricannon').sub, /^in your hangar · 1 tech fitted · hull 60%$/);
  // swap back: free, no confirm, its tech and damage come with it, the boards cleared, the dock top-up
  c.ships.tricannon.tech.heavy = { id: 'kegs', mk: 1, paid: 130 };
  c.ordnance = 0; c.offers = { bambu: [] };
  const g1 = c.gold;
  assert.ok(choose(w, 'fly:tricannon'));
  assert.equal(w.dialog.id, 'yard');
  assert.deepEqual([c.hull, c.gold, c.ordnance], ['tricannon', g1, 4]);
  assert.deepEqual(c.offers, {});
  assert.equal(w.player.tech.defense.id, 'plate');
  assert.ok(Math.abs(w.player.hp / w.player.maxHp - 0.6) < 0.01, 'swapping is never a free repair');
  assert.equal(missionLevel(c), 5); assert.equal(c.rank, 6);
  assert.ok(msgs(w).includes('Now flying the Tri-Cannon. All its tech is right where you left it.'));
  // WARY: look only, but the crew can still fly its own ships
  c.rep.plush = -10;
  w.dialog = yardNode(w, pl);
  assert.equal(option(w, 'hull:plush3').why, 'They do not trust you yet');
  assert.ok(choose(w, 'fly:plush2'));
  assert.equal(c.hull, 'plush2');
});

// ---------------------------------------------------------------- stores (40 5.5)

test('stores: prices through priceAt, caps, fill-ups, the ordnance rule, the cheap-here tag', () => {
  const w = setup('grizzelda', 'NEUTRAL', 'unpledged', { gold: 200 });
  const c = w.c, pl = planetById(w, 'grizzelda');
  c.ships.tricannon.tech.heavy = null;
  w.player.hp = w.player.maxHp * 0.5;
  c.rations = 3; c.cells = 3;
  w.dialog = storesNode(w, pl);
  assert.equal(option(w, 'repair').label, 'Repair hull (50%)');
  assert.equal(option(w, 'repair').cost, priceAt(c, pl, 'repair', 25));
  assert.equal(option(w, 'ration').label, 'Stew (3/10)');
  assert.equal(option(w, 'cell').why, 'rack full');
  assert.equal(option(w, 'ord').why, 'no heavy weapon needs it');
  assert.equal(option(w, 'ordFill').why, 'no heavy weapon needs it');
  assert.equal(w.dialog.data.items.find((x) => x.key === 'repair').bias, -1, 'dents at half price');
  assert.match(w.dialog.text, /^Dents hammered out at half price\./);
  assert.ok(walk(w, ['repair', 'rationFill']));
  assert.equal(w.player.hp, w.player.maxHp); assert.equal(c.ships.tricannon.hp, 1);
  assert.equal(c.rations, 10);
  assert.equal(option(w, 'ration').why, 'pantry full');
  c.ships.tricannon.tech.heavy = { id: 'kegs', mk: 1, paid: 130 };
  c.ordnance = 2;
  w.dialog = storesNode(w, pl);
  const ord = option(w, 'ord');
  assert.equal(ord.sub, `${priceAt(c, pl, 'ordnance', 6)} gold · 4 free with every docking`);
  assert.ok(choose(w, 'ordFill'));
  assert.ok(c.ordnance > 2 && c.ordnance <= ordnanceCap(1));
});

// ---------------------------------------------------------------- the seven services (40 4.3, 5.9)

test('services: overclock, insurance, glitter and buffet buy once and apply at once', () => {
  const cases = [
    ['whiskeron', 'Reactor Overclock', (w) => w.c.boost.overclock === 1 && w.player.bonusPips === 1, 'already humming'],
    ['vulpina', 'Destiny Insurance', (w) => w.c.boost.insured === 1, 'already insured'],
    ['hopperion', 'Glitter Wash', (w) => w.c.boost.glitter === 3 && w.player.glitter === true, 'already sparkly'],
    ['bambu', 'Bamboo Buffet', (w) => w.c.boost.fed === 1 && w.c.rations === 10 && w.player.repairMul === 1.5, 'still full'],
  ];
  for (const [id, name, on, busy] of cases) {
    const w = setup(id, 'NEUTRAL', 'unpledged');
    const c = w.c, pl = planetById(w, id), price = priceAt(c, pl, 'service', PLANET_INFO[id].servicePrice);
    assert.equal(option(w, 'service').label, name);
    assert.equal(option(w, 'service').sub, `${price} gold`);
    assert.ok(choose(w, 'service'));
    assert.deepEqual(keys(w), ['buy', 'back']);
    assert.deepEqual([w.dialog.data.service, w.dialog.data.name, w.dialog.data.price, w.dialog.data.active], [PLANET_INFO[id].service, name, price, false]);
    const g0 = c.gold;
    w.events.length = 0;
    assert.ok(choose(w, 'buy'));
    assert.equal(c.gold, g0 - price, id);
    assert.ok(on(w), `${id} applied`);
    assert.equal(msgs(w).length, 1, 'the after line');
    assert.deepEqual([option(w, 'buy').disabled, option(w, 'buy').why, w.dialog.data.active], [true, busy, true]);
    w.dialog = hubNode(w, pl);
    assert.equal(option(w, 'service').sub, busy);
  }
});

test('services: the Great Reforge opens the refit; the Owl Oracle reads missionIntel; Mabel cleans a record', () => {
  const g = setup('grizzelda', 'NEUTRAL', 'unpledged');
  assert.ok(walk(g, ['service']));
  assert.deepEqual(keys(g), ['open', 'back']);
  assert.ok(choose(g, 'open'));
  assert.equal(g.dialog.id, 'refit'); assert.equal(g.dialog.data.rate, 0.8);
  assert.ok(choose(g, 'back'));
  assert.equal(g.dialog.id, 'service', 'the refit returns to the forge');
  // the oracle: no mission, fog (free), intel (paid once)
  const q = setup('quillhaven', 'NEUTRAL', 'unpledged');
  assert.ok(choose(q, 'service'));
  assert.equal(option(q, 'ask').why, 'Take a mission first');
  const w = setup('quillhaven', 'NEUTRAL', 'unpledged');
  const c = w.c, price = priceAt(c, planetById(w, 'quillhaven'), 'service', 15);
  assert.ok(choose(w, 'missions'));
  const i = w.dialog.data.offers.findIndex((o) => !o.locked && FACTIONS[o.target]);
  assert.ok(i >= 0, 'an offer against a faction');
  assert.ok(walk(w, [`offer:${i}`, 'accept']));
  const m = c.mission, target = m.target;
  m.target = 'none'; // missionIntel answers null: the owl sees fog, for free
  assert.ok(walk(w, ['service', 'ask']));
  assert.equal(w.dialog.id, 'serviceResult');
  assert.equal(w.dialog.text, 'The owl blinks slowly. It says:\n\n"The owl sees only fog. And a mouse. No charge."');
  assert.equal(c.gold, 5000, 'fog is free'); assert.equal(m.scouted, false);
  m.target = target;
  assert.ok(walk(w, ['ok', 'service', 'ask']));
  assert.equal(c.gold, 5000 - price);
  assert.equal(m.scouted, true);
  assert.match(w.dialog.text, new RegExp(`^The owl blinks slowly\\. It says:\n\n"You will face ${FACTIONS[target].name}: \\d+ \\w+`));
  assert.ok(w.dialog.text.includes(`\n\n${COUNTER[target]}`), 'the fleet\'s counter tip');
  assert.equal(w.dialog.data.note, w.dialog.text.split('"')[1]);
  assert.ok(walk(w, ['ok', 'service']));
  assert.equal(option(w, 'ask').why, 'The owl has already spoken');
  // Mabel: only war factions below 0, never the ally
  const s = setup('scallywag', 'NEUTRAL', 'unpledged'), sc = s.c;
  sc.rep.men = -60; sc.rep.plush = 5;
  dock(s, 'scallywag');
  assert.ok(choose(s, 'service'));
  assert.deepEqual(keys(s), ['papers:men', 'papers:plush', 'papers:fantasy', 'back']);
  assert.equal(option(s, 'papers:plush').why, 'they like you fine');
  assert.equal(option(s, 'papers:men').label, 'Clean record with The Men');
  s.events.length = 0;
  assert.ok(choose(s, 'papers:men'));
  assert.equal(sc.rep.men, 0);
  assert.equal(tierOf(sc, 'men'), 'NEUTRAL');
  assert.ok(s.events.some((e) => e.type === 'repTier' && e.faction === 'men'));
  assert.ok(msgs(s)[0].startsWith('Honest Mabel:'), 'Mabel speaks, then the tier message');
  const p = setup('scallywag', 'NEUTRAL', 'elsewhere');
  assert.ok(choose(p, 'service'));
  assert.ok(!keys(p).includes('papers:men'), 'never offered for the ally');
});

// ---------------------------------------------------------------- the board, the brief, abandoning (40 5.4)

const FAKE = (o) => ({
  uid: 900, tpl: 'c_delivery', seed: 1, title: 'Special Delivery', brief: 'Take this to that.', tag: 'odd', pool: 'common', level: 1,
  heat: 1, shine: ['helm'], main: 'deliver', giver: 'plush', giverPlanet: 'hopperion', target: 'pirates', vars: {}, gold: 60,
  bonusGold: 20, bonusText: 'Fast', plan: [], pills: [], story: 0, legend: false, locked: false, lockText: null, ...o,
});

test('the board: offers, the story star and the locked chapter, its texts and data', () => {
  const w = setup('hopperion', 'ALLIED', 'ally');
  const c = w.c;
  c.story.chapter = 1; c.story.sideSince = 1;
  c.offers.hopperion = [FAKE({ locked: true, story: 2, title: 'Chapter 2' }), FAKE({ uid: 901 }), FAKE({ uid: 902, bonusGold: 0 })];
  assert.ok(choose(w, 'missions'));
  assert.deepEqual(keys(w), ['offer:0', 'offer:1', 'offer:2', 'back']);
  assert.deepEqual([option(w, 'offer:0').label, option(w, 'offer:0').why, option(w, 'offer:0').tone], ['★ Chapter 2', 'Finish 1 more mission(s) first', 'star']);
  assert.deepEqual([option(w, 'offer:1').sub, option(w, 'offer:2').sub], ['60 gold +20 bonus', '60 gold']);
  assert.equal(w.dialog.text, 'Here is what needs doing. 1 more job(s) and the next story mission will be ready.');
  assert.deepEqual(w.dialog.data.rules, { story: 'locked', storyNeed: 1, legend: false });
  assert.equal(w.dialog.data.progress, null);
  assert.equal(w.dialog.data.offers.length, 3);
  c.story.sideSince = 2;
  c.offers.hopperion = [FAKE({ story: 2, title: 'The Hug Machine' })];
  w.dialog = boardNode(w, planetById(w, 'hopperion'));
  assert.deepEqual([option(w, 'offer:0').label, option(w, 'offer:0').tone], ['★ The Hug Machine', 'star']);
  assert.equal(w.dialog.text, 'Here is what needs doing. The starred one matters most.');
  assert.ok(choose(w, 'offer:0'));
  assert.deepEqual([w.dialog.id, w.dialog.text, keys(w).join()], ['brief', 'Take this to that.', 'accept,back']);
  assert.ok(choose(w, 'back'));
  assert.equal(w.dialog.id, 'board');
  // the texts by state, and the bigger-ship line
  const texts = [
    [setup('hopperion', 'WARY', 'unpledged'), /^We have a couple of odd jobs/],
    [setup('hopperion', 'NEUTRAL', 'unpledged'), /^Here is what needs doing\. \(Earn our trust and we will offer you the oath: reputation 10\/50, missions 0\/4\.\)$/],
    [setup('hopperion', 'TRUSTED', 'unpledged'), /see ALLEGIANCE\.$/],
    [setup('hopperion', 'NEUTRAL', 'elsewhere'), /^You fly for the Men\. We pay in gold, not trust\.$/],
    [setup('hopperion', 'ALLIED', 'won'), /^The war is over\./],
  ];
  for (const [x, re] of texts) { x.c.offers.hopperion = [FAKE()]; assert.ok(choose(x, 'missions')); assert.match(x.dialog.text, re); }
  const b = setup('bambu', 'NEUTRAL', 'unpledged');
  b.c.rank = 6; b.c.offers.bambu = [FAKE()];
  assert.ok(choose(b, 'missions'));
  assert.match(b.dialog.text, /\nBigger trouble needs a bigger ship\. A frigate opens level 6 jobs \(and level 6 pay\)\.$/);
  assert.deepEqual(b.dialog.data.bigger, { cap: 5, need: 'frigate' });
  assert.deepEqual(b.dialog.data.progress, { rep: 10, repNeed: 50, missions: 0, missionsNeed: 4 });
});

test('accepting through the brief, the held mission, and abandoning (3 with the giver)', () => {
  const w = setup('hopperion', 'NEUTRAL', 'unpledged');
  const c = w.c;
  assert.ok(choose(w, 'missions'));
  const first = w.dialog.options.find((o) => o.key.startsWith('offer:') && !o.disabled);
  assert.ok(first, 'no board is ever empty (30 5.2)');
  c.flags.swapNudge = true;
  w.events.length = 0;
  const offer = w.dialog.data.offers[Number(first.key.slice(6))];
  assert.ok(walk(w, [first.key, 'accept']));
  assert.equal(w.dialog.id, 'hub');
  assert.equal(c.mission.tpl, offer.tpl);
  assert.ok(!c.flags.swapNudge, 'accepting clears the nudge');
  assert.ok(w.events.some((e) => e.type === 'ui' && e.name === 'accept'));
  assert.ok(w.events.some((e) => e.type === 'save'));
  assert.ok(!c.offers.hopperion.some((o) => o.uid === offer.uid), 'the offer left the board');
  assert.equal(option(w, 'missions').sub, 'one in progress');
  assert.deepEqual(w.dialog.data.mission, { title: c.mission.title, goal: w.dialog.data.mission.goal });
  assert.ok(choose(w, 'missions'));
  assert.deepEqual(keys(w), ['back', 'abandon']);
  assert.equal(w.dialog.text, `You are already on a mission: "${c.mission.title}". Next: ${w.dialog.data.active.goal}.`);
  assert.equal(w.dialog.data.active.tpl, offer.tpl);
  assert.ok(choose(w, 'abandon'));
  assert.equal(w.dialog.text, `Abandon "${c.mission.title}"? No reward, and The Plushies will trust you a little less.`);
  assert.ok(choose(w, 'no'));
  assert.ok(c.mission);
  const rep0 = c.rep.plush;
  assert.ok(walk(w, ['abandon', 'yes']));
  assert.equal(c.mission, null);
  assert.equal(c.rep.plush, rep0 + REP.abandon);
  assert.equal(w.dialog.id, 'board');
});

// ---------------------------------------------------------------- allegiance and the oath (40 5.10, 3.5)

test('allegiance: the path to the oath, its consequences, the home port', () => {
  const w = setup('whiskeron', 'NEUTRAL', 'unpledged');
  assert.ok(choose(w, 'allegiance'));
  assert.match(w.dialog.text, /^Allies of The Men get:\n• DESTINY CORE: \+1 reactor power pip, for good\.\n• Mk III Men tech\n• The flagship Destiny\n/);
  assert.match(w.dialog.text, /Trust: 10\/50 {5}Missions for us: 0\/4$/);
  assert.equal(option(w, 'oath').why, 'Needs 40 more reputation');
  w.c.rep.men = 55;
  assert.ok(walk(w, ['back', 'allegiance']));
  assert.equal(option(w, 'oath').why, 'Needs 4 more mission(s) for us');
  const d = w.dialog.data;
  assert.deepEqual([d.perk, d.flagship, d.mk3], [{ id: 'destiny', name: 'Destiny Core', text: 'DESTINY CORE: +1 reactor power pip, for good.' },
    { id: 'men3', name: 'Destiny' }, ['Disintegration Ray', 'Singularity Torpedo', 'Aegis Lattice', 'Blink Drive']]);
  assert.deepEqual(d.consequences, [{ faction: 'plush', from: 'NEUTRAL', to: 'WARY' }, { faction: 'fantasy', from: 'NEUTRAL', to: 'WARY' }]);
  const e = setup('whiskeron', 'NEUTRAL', 'elsewhere');
  assert.ok(choose(e, 'allegiance'));
  assert.equal(e.dialog.text, 'You fly for the Plushies. We will trade with you, but our best is for our own.');
  assert.equal(option(e, 'oath').why, 'You already fly for the Plushies');
  // the ally's other planet offers to become home
  const a = setup('bambu', 'ALLIED', 'ally');
  assert.equal(a.c.homePort, 'bambu');
  dock(a, 'hopperion');
  assert.ok(choose(a, 'allegiance'));
  assert.match(a.dialog.text, /^You are sworn allies of The Plushies\.\nHome port: Bambu\.\nEMERGENCY STUFFING/);
  assert.ok(choose(a, 'sethome'));
  assert.equal(a.c.homePort, 'hopperion');
  assert.ok(!keys(a).includes('sethome'));
  assert.ok(a.events.some((e2) => e2.type === 'homePort' && e2.planet === 'hopperion'));
});

test('the oath for every faction: three nodes, all-hands swear, any answer, the real consequences', () => {
  for (const [f, id] of [['men', 'vulpina'], ['plush', 'bambu'], ['fantasy', 'grizzelda'], ['pirates', 'scallywag']]) {
    const w = setup(id, 'TRUSTED', 'unpledged');
    const c = w.c;
    c.rep.men = f === 'men' ? 50 : 20;
    if (f !== 'pirates') c.rep.pirates = 55;
    w.dialog = hubNode(w, planetById(w, id));
    assert.ok(choose(w, 'allegiance'));
    const predicted = w.dialog.data.consequences;
    assert.ok(walk(w, ['back', 'oath']));
    assert.equal(w.dialog.id, 'pledge1');
    assert.equal(option(w, 'swear').allHands, true);
    assert.match(w.dialog.text, /Everyone else: reputation is harder to earn from now on\. This oath is forever\.$/);
    assert.deepEqual(w.dialog.data.preview.wipeTo, f);
    assert.ok(choose(w, 'swear'));
    assert.equal(w.dialog.id, 'pledge2');
    assert.ok(choose(w, 'b'));
    assert.equal(c.ally, f);
    assert.equal(w.dialog.id, 'pledge3');
    assert.ok(w.dialog.big);
    assert.deepEqual(w.dialog.data.consequences, predicted, `${f}: pledge1 predicted what happened`);
    assert.equal(w.dialog.data.preview.livery, f);
    assert.match(w.dialog.text, new RegExp(`^"${TXREPLY[f]}"\n\n`));
    assert.ok(w.dialog.text.includes('A story mission is waiting on the board.'));
    for (const x of predicted) assert.ok(w.dialog.text.includes(`${FACTIONS[x.faction].name}: now ${x.to}.`));
    if (f === 'fantasy') assert.ok(w.dialog.text.includes(`${c.perk.wingName}, your wingman, is waiting in orbit.`));
    w.events.length = 0;
    assert.ok(choose(w, 'ok'));
    assert.equal(w.dialog.id, 'hub');
    assert.ok(msgs(w).includes(`You are now ALLIES of ${FACTIONS[f].name}. Check the mission board for your first story mission!`));
  }
  // later and the change of heart leave everything as it was
  const w = setup('hopperion', 'TRUSTED', 'unpledged');
  assert.ok(walk(w, ['oath', 'later']));
  assert.ok(walk(w, ['oath', 'swear', 'back']));
  assert.equal(w.c.ally, null);
  assert.equal(w.dialog.id, 'hub');
  w.c.rep.plush = 49;
  w.dialog = pledgeNode(w, planetById(w, 'hopperion'), 1);
  assert.equal(option(w, 'swear').why, 'Needs 1 more reputation', 'a stale oath cannot be sworn');
});
const TXREPLY = { men: 'You read the forms\\? Nobody reads the forms\\. I am moved\\.', plush: 'It is ALWAYS funny\\. You pass!', fantasy: 'Politely AT FIRST\\. The orcs are taking notes\\.', pirates: 'ESPECIALLY not a coin\\. Welcome aboard!' };

// ---------------------------------------------------------------- the fine (40 5.12, 2.6) and chat (5.11)

test('the fine: 100 or 150 for a rival, empty pockets, a bribe at the Rock, leave quickly', () => {
  const w = setup('whiskeron', 'HOSTILE', 'unpledged', { gold: 300 });
  const c = w.c;
  assert.deepEqual([w.dialog.id, keys(w).join(), option(w, 'pay').sub, w.dialog.data.fine], ['fine', 'pay,leave', '100 gold', 100]);
  assert.equal(w.dialog.speaker.mood, 'angry');
  assert.ok(choose(w, 'pay'));
  assert.deepEqual([c.gold, c.rep.men, tierOf(c, 'men'), w.dialog.id], [200, REP.fineSetsTo, 'WARY', 'hub']);
  const b = setup('whiskeron', 'HOSTILE', 'unpledged', { gold: 37 });
  assert.equal(option(b, 'pay').label, 'Turn out your pockets and apologise');
  assert.equal(option(b, 'pay').sub, 'all 37 gold');
  assert.ok(choose(b, 'pay'));
  assert.deepEqual([b.c.gold, b.c.rep.men], [0, -17]);
  const r = setup('vulpina', 'HOSTILE', 'elsewhere');
  assert.equal(r.dialog.data.fine, REP.fineRival, 'pledged to the Plushies: the Men are a rival');
  const p = setup('scallywag', 'HOSTILE', 'unpledged');
  assert.equal(option(p, 'pay').label, 'Pay a bribe');
  assert.ok(choose(p, 'leave'));
  assert.equal(p.dialog, null);
  assert.equal(p.player.invuln, 3);
  const lead = fineNode(p, planetById(p, 'scallywag'), 'The tow truck dumps you here and leaves, quickly.');
  assert.match(lead.text, /^The tow truck dumps you here and leaves, quickly\.\n\nGimme gold\./);
});

test('chat: lines in order, wrapping, no rng; the counter tip first, once per mission', () => {
  const w = setup('hopperion', 'NEUTRAL', 'unpledged'), twin = setup('hopperion', 'NEUTRAL', 'unpledged');
  const texts = [];
  assert.ok(choose(w, 'chat'));
  for (let i = 0; i < 8; i++) { texts.push(w.dialog.text); assert.ok(choose(w, 'more')); }
  assert.equal(texts[0], texts[6], 'six lines, then round again');
  assert.equal(new Set(texts.slice(0, 6)).size, 6);
  assert.equal(w.rng(), twin.rng());
  w.c.mission = { uid: 41, target: 'fantasy' }; // a stand-in: chat reads only uid and target
  w.dialog = chatNode(w, planetById(w, 'hopperion'));
  assert.ok(choose(w, 'back'));
  assert.ok(choose(w, 'chat'));
  assert.match(w.dialog.text, /^Fighting the Fantasy\?/);
  assert.ok(choose(w, 'more'));
  assert.doesNotMatch(w.dialog.text, /^Fighting/);
  assert.equal(w.c.flags.chatTip, 41);
  w.c.mission = null;
});

// ---------------------------------------------------------------- what the screens draw comes from the nodes (I2 requests)

test('the held mission card: data.active carries the plan, bonus text and shine of the instance (70 6.1)', () => {
  const w = setup('hopperion', 'NEUTRAL', 'unpledged', { held: true });
  assert.ok(w, 'a mission was accepted');
  const m = w.c.mission;
  assert.ok(choose(w, 'missions'));
  const a = w.dialog.data.active;
  assert.equal(a.uid, m.uid);
  assert.ok(Array.isArray(a.plan) && a.plan.length === MISSIONS_LEN(m.tpl), 'one plan row per stage');
  assert.deepEqual(a.plan, m.plan);
  assert.deepEqual(a.shine, m.shine);
  assert.equal(a.bonusText, m.bonusText);
  assert.ok(a.plan.every((r) => typeof r.obj === 'string' && typeof r.text === 'string' && Array.isArray(r.pills)));
  assert.ok(a.stage >= 1 && a.stage <= a.stages && typeof a.goal === 'string');
  assert.deepEqual(JSON.parse(JSON.stringify(w.dialog.data)), w.dialog.data, 'plain JSON');
  a.plan[0].text = 'changed'; // a copy: the screen can never write into the instance
  assert.notEqual(m.plan[0].text, 'changed');
});

test('the refit node carries its 3D preview: the ship as fitted, stock gun on an empty line (90 7.2)', () => {
  const w = setup('bambu', 'NEUTRAL', 'unpledged');
  const c = w.c;
  c.ships.tricannon.tech = { gun: null, heavy: { id: 'kegs', mk: 2, paid: 300 }, defense: null, drive: null };
  for (const [planet, path] of [['bambu', ['yard', 'refit']], ['grizzelda', ['service', 'open']]]) {
    dock(w, planet);
    assert.ok(walk(w, path), `${planet}: ${path}`);
    assert.equal(w.dialog.id, 'refit');
    const pv = w.dialog.data.preview;
    assert.ok(pv, 'data.preview');
    assert.equal(pv.hull, c.hull);
    assert.deepEqual(pv.tech, { gun: { id: 'plasma', mk: 1 }, heavy: { id: 'kegs', mk: 2 }, defense: null, drive: null });
    assert.equal(pv.livery, c.livery);
    assert.equal(pv.accent, FACTIONS[planetById(w, planet).faction].color);
  }
  // it follows a strip
  c.gold = 9999;
  assert.ok(walk(w, ['strip:heavy', 'yes']));
  assert.equal(w.dialog.id, 'refit');
  assert.equal(w.dialog.data.preview.tech.heavy, null);
});

test('a board opened through hubNode without a hail (an id or the static PLANETS row): offers with finite anchors that accept', () => {
  for (const id of PIDS) {
    const live = setup(id, 'NEUTRAL', 'unpledged');
    if (!live || live.dialog.id !== 'hub') continue; // HOSTILE is the fine
    for (const how of ['id', 'row']) {
      const w = fresh('adventurers', 3), c = w.c;
      c.encT = 1e9; c.gold = 5000; c.missionsDone = 2; c.rank = 3;
      c.rep[planetById(w, id).faction] = REPS.NEUTRAL;
      c.ships.tricannon.tech.heavy = { id: 'kegs', mk: 1, paid: 130 };
      w.dialog = hubNode(w, how === 'id' ? id : PLANETS.find((p) => p.id === id));
      assert.ok(choose(w, 'missions'), `${id} ${how}: missions`);
      const offers = w.dialog.data.offers;
      assert.ok(offers.length > 0, `${id} ${how}: offers`);
      for (const o of offers) for (const v of Object.values(o.vars || {})) if (v && typeof v === 'object' && 'ox' in v) assert.ok(Number.isFinite(v.ox) && Number.isFinite(v.oy), `${id} ${how}: ${o.tpl} anchor`);
      const key = w.dialog.options.find((x) => x.key.startsWith('offer:') && !x.disabled);
      if (key) assert.ok(walk(w, [key.key, 'accept']) && c.mission, `${id} ${how}: accept`);
    }
  }
});

test('resetEngCursor: after a swap the engineering cursor is back on GUNS and the repair pick on AUTO (70 2.6)', () => {
  const w = fresh('adventurers', 3), s = w.player;
  s.eng.row = 'repair'; s.eng.pick = repairPicks(s)[2];
  resetEngCursor(s);
  assert.deepEqual([s.eng.row, s.eng.pick], ['guns', 'auto']);
  assert.ok(engRows(s, false).includes(s.eng.row) && engRows(s, true).includes(s.eng.row));
  resetEngCursor(null); resetEngCursor({}); // nothing to reset: no throw
});
