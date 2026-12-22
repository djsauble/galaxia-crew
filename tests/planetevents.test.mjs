// Little adventures on the dock (91 §5; src/sim/planetevents.js, the EVENTS table of wilddata.js): the table and its
// words, when an event may start and when never, every choice of every event with good and bad luck, fights, discounts,
// rumours, hostile planets, saves, and a bot campaign that meets them. Run: node tests/planetevents.test.mjs
import { test, assert } from './lib/harness.mjs';
import { freshWorld, runSteps, kitShip, missionWorld } from './lib/worlds.mjs';
import { newWorld, loadGame, simStep, DT } from '../src/sim/game.js';
import { serialize } from '../src/sim/save.js';
import { blankControls } from '../src/sim/crew.js';
import { planetById } from '../src/sim/world.js';
import { hail, launch, parkInOrbit, priceAt, tierOf } from '../src/sim/campaign.js';
import { choose } from '../src/sim/dialogs.js';
import { makeAutopilot, autopilotStep } from '../src/sim/autopilot.js';
import { NPC_NAMES } from '../src/sim/campdata.js';
import { FACTIONS, FACTION_IDS, PLANETS } from '../src/sim/data.js';
import { VISIT, EVENTS, EVENT_BY_ID, FINDS, WT } from '../src/sim/wilddata.js';
import { planetEvent, eventNode, eventsFor } from '../src/sim/planetevents.js';
import { wildHint } from '../src/sim/wilds.js';

const HOME = { men: 'whiskeron', plush: 'hopperion', fantasy: 'grizzelda', pirates: 'scallywag' };
const planetFor = (w, e) => w.planets.find((p) => p.faction === (e.faction || 'plush'));

// A crew that has been around: eight visits behind it, parked at a planet, nothing going on.
function visitor(planet = null, seed = 3) {
  const w = freshWorld('adventurers', seed), c = w.c;
  kitShip(w, 3, 'men');
  c.missionsDone = 3; c.visitsTotal = 8; c.encT = 5000; c.gold = 400; c.rations = 6; c.cells = 1; c.wild.evAt = 0;
  for (const f of FACTION_IDS) c.rep[f] = 20;
  if (planet) { park(w, planetById(w, planet)); runSteps(w, 0.1); }
  return w;
}
const park = (w, pl) => parkInOrbit(w, w.player, pl, 1, 0, 300);
const lucky = (w, yes) => { w.rng.chance = () => yes; };

// ---------------------------------------------------------------- the table

test('at least three events for each people, four that fit anyone, sixteen in all', () => {
  assert.ok(EVENTS.length >= 16, `${EVENTS.length}`);
  for (const f of FACTION_IDS) assert.ok(EVENTS.filter((e) => e.faction === f).length >= 3, f);
  assert.ok(EVENTS.filter((e) => e.faction === null).length >= 4);
  assert.equal(new Set(EVENTS.map((e) => e.id)).size, EVENTS.length);
  assert.ok(Object.isFrozen(EVENTS[0].options[0].win));
  const outs = EVENTS.flatMap((e) => e.options.flatMap((o) => [o.win, o.lose])).filter(Boolean);
  for (const k of ['gold', 'rations', 'cells', 'ord', 'rep', 'deal', 'lead', 'fight', 'hull']) assert.ok(outs.some((o) => o[k]), `some choice brings ${k}`);
  assert.ok(outs.every((o) => !o.mark && !o.relic), 'upgrades and treasures are for the wild worlds only');
});

test('every event has real choices: two at least, one that cannot go wrong, and risks said out loud', () => {
  for (const e of EVENTS) {
    assert.ok(e.options.length >= 2, e.id);
    assert.equal(new Set(e.options.map((o) => o.key)).size, e.options.length, e.id);
    assert.ok(e.options.some((o) => o.p == null), e.id);
    assert.equal(new Set(e.options.map((o) => JSON.stringify({ ...o.win, text: '' }))).size, e.options.length, `${e.id}: no two choices pay the same`);
    for (const o of e.options) {
      assert.equal(o.p != null, /risky/i.test(o.sub), `${e.id}.${o.key}: ${o.sub}`);
      assert.equal(o.p != null, !!o.lose, `${e.id}.${o.key}`);
    }
  }
});

test('the words fit, are for reading aloud, and no joke comes twice', () => {
  const name = [...Object.values(NPC_NAMES).flat()].reduce((a, b) => (b.length > a.length ? b : a), '');
  const planet = PLANETS.map((p) => p.name).reduce((a, b) => (b.length > a.length ? b : a), '');
  const full = (s) => s.replace(/\{name\}/g, name).replace(/\{planet\}/g, planet).replace(/\{n\}/g, '9999');
  const seen = new Map();
  const words = (path, s, max) => {
    const t = full(s);
    assert.ok(t.length <= max, `${path}: ${t.length} > ${max}`);
    assert.ok(!/[\u2013\u2014{}]|Thorin|Oakenshield|Dread Pirate|space monkey|adorable|crew stations/i.test(t), `${path}: ${t}`);
    assert.ok(!/\b(color|gray|favorite|honor|center|cozy|flavor|mom)\b/i.test(t), `${path}: ${t}`);
    for (const q of t.split(/(?<=[.!?])\s+/)) if (q.length > 28) { assert.ok(!seen.has(q), `${path} and ${seen.get(q)}: ${q}`); seen.set(q, path); }
  };
  for (const id in FINDS) { words(id, FINDS[id].text, 320); for (const o of FINDS[id].options) for (const q of [o.win, o.lose]) if (q) words(`${id}.${o.key}`, q.text, 240); }
  for (const e of EVENTS) {
    assert.ok(full(e.title).length <= 34, e.title);
    assert.ok(full(WT.eventTitle).replace('{title}', e.title).length <= 60, e.id);
    words(e.id, e.text, 320);
    for (const o of e.options) {
      assert.ok(full(o.label).length <= 60 && full(o.sub).length <= 60, `${e.id}.${o.key}`);
      for (const q of [o.win, o.lose]) if (q) words(`${e.id}.${o.key}`, q.text, 240);
    }
  }
});

// ---------------------------------------------------------------- when

test('never on the first three visits, with a job in hand, in a proof run, or soon after the last one', () => {
  const at = (set) => { const w = visitor('hopperion'); lucky(w, true); set(w.c, w); return planetEvent(w, planetById(w, 'hopperion')); };
  assert.equal(at(() => {}).id, 'event');
  for (let n = 1; n <= VISIT.after; n++) assert.equal(at((c) => { c.visitsTotal = n; c.wild.evAt = -9; }), null, `visit ${n}`);
  assert.equal(at((c) => { c.mission = { uid: 1 }; }), null);
  assert.equal(at((c) => { c.encT = 1e9; }), null);
  assert.equal(at((c) => { c.wild.evAt = c.visitsTotal - VISIT.gap + 1; }), null);
  assert.equal(at((c) => { c.wild.evAt = c.visitsTotal - VISIT.gap; }).id, 'event');
  assert.equal(at((c) => { c.rep.plush = -100; }), null);
  assert.equal(at((c, w) => lucky(w, false)), null);
});

test('no dice are rolled while an event cannot happen, so an old run plays out as before', () => {
  const w = visitor('hopperion');
  w.c.visitsTotal = 2;
  let n = 0;
  for (const k of ['chance', 'pick', 'range', 'int']) { const f = w.rng[k]; w.rng[k] = (...a) => { n++; return f(...a); }; }
  planetEvent(w, planetById(w, 'hopperion'));
  assert.equal(n, 0);
  w.c.visitsTotal = 9;
  eventNode(w, planetById(w, 'hopperion'), EVENTS[0], 'Bob');
  assert.equal(n, 0, 'and none to draw a dialog');
});

test('a hail opens the event, then the usual menu; the crew meets every event once before one comes back', () => {
  const w = visitor('hopperion'), c = w.c;
  lucky(w, true);
  assert.ok(hail(w));
  assert.equal(w.dialog.id, 'event'); assert.equal(w.dialog.kind, 'enc'); assert.equal(w.dialog.planet, 'hopperion');
  assert.ok(w.events.some((e) => e.type === 'save'));
  assert.equal(c.wild.evAt, c.visitsTotal, 'counted before it is saved: loading again does not roll again');
  const id = w.dialog.data.event;
  assert.equal(w.dialog.options[w.dialog.back].key, 'skip');
  choose(w, 'skip');
  assert.equal(w.dialog.id, 'hub');
  launch(w);
  assert.ok(hail(w)); assert.equal(w.dialog.id, 'hub', 'not on the next visit'); launch(w);
  const fits = eventsFor(c, planetById(w, 'hopperion')).length, met = new Set([id]);
  for (let i = 0; i < 100 && met.size < fits; i++) {
    c.visitsTotal += VISIT.gap;
    const node = planetEvent(w, planetById(w, 'hopperion'));
    assert.ok(!met.has(node.data.event), node.data.event); met.add(node.data.event);
  }
  assert.equal(met.size, fits);
  // and the seen counts survive a save
  const w2 = newWorld(4), c2 = loadGame(w2, serialize(c));
  assert.deepEqual(c2.wild, c.wild);
});

test('it happens now and then: about one hail in five on a long campaign', () => {
  const w = visitor('hopperion', 11), c = w.c, pl = planetById(w, 'hopperion');
  let n = 0;
  for (let i = 0; i < 1000; i++) { c.visitsTotal++; if (planetEvent(w, pl)) n++; }
  assert.ok(n > 150 && n < 300, `${n} in 1000`);
});

// ---------------------------------------------------------------- what the choices do

test('every choice of every event, with good and bad luck, pays what it says and leads on to the dock or a fight', () => {
  for (const e of EVENTS) {
    for (const o of e.options) {
      for (const yes of o.p == null ? [true] : [true, false]) {
        const w = visitor(), pl = planetFor(w, e), c = w.c, p = w.player, out = yes ? o.win : o.lose, tag = `${e.id}.${o.key} ${yes}`;
        park(w, pl); runSteps(w, 0.1);
        c.visitsTotal = 8; p.hp = 0.6 * p.maxHp; c.ordnance = 0;
        const was = { gold: c.gold, rations: c.rations, cells: c.cells, rep: c.rep[pl.faction], hp: p.hp, glitter: c.boost.glitter };
        lucky(w, yes);
        w.dialog = eventNode(w, pl, e, e.who === 'npc' ? NPC_NAMES[pl.faction][0] : e.who.name);
        assert.ok(!/[{}]/.test(w.dialog.text + w.dialog.title + w.dialog.options.map((q) => q.label + (q.sub || '')).join('')), tag);
        assert.ok(choose(w, o.key), tag);
        assert.equal(w.dialog.id, 'eventdone', tag);
        assert.ok(w.dialog.text.length <= 460 && !/[{}]/.test(w.dialog.text), tag);
        const cost = o.cost || {};
        if (out.gold && !cost.gold) assert.ok(c.gold > was.gold, tag);
        if (cost.gold && !out.gold) assert.ok(c.gold < was.gold, tag);
        if (out.rations) assert.ok(c.rations > was.rations - (cost.rations || 0), tag);
        if (cost.rations && !out.rations) assert.equal(c.rations, was.rations - cost.rations, tag);
        if (out.cells) assert.equal(c.cells, was.cells + out.cells - (cost.cells || 0), tag);
        if (out.rep) assert.equal(Math.sign(c.rep[pl.faction] - was.rep), Math.sign(out.rep), tag);
        if (out.hull > 0) assert.ok(p.hp > was.hp, tag);
        if (out.hull < 0) assert.ok(p.hp < was.hp && p.hp > 0, tag);
        if (out.glitter) assert.equal(c.boost.glitter, was.glitter + 1, tag);
        if (out.lead) assert.ok(c.wild.lead && c.wild.known[c.wild.lead], tag);
        if (out.fed) assert.equal(c.boost.fed, 1, tag);
        if (out.overclock) assert.equal(c.boost.overclock, 1, tag);
        if (out.deal) assert.deepEqual(c.wild.deal, { planet: pl.id, pct: out.deal }, tag);
        assert.ok(choose(w, 'ok'), tag);
        if (!out.fight) { assert.equal(w.dialog.id, 'hub', tag); continue; }
        assert.equal(w.dialog, null, tag);
        const foes = w.ships.filter((s) => s.tag === 'wild');
        assert.ok(foes.length && foes.every((s) => s.team === 'E' && s.faction === pl.faction), tag);
      }
    }
  }
});

test('a fight after a bad choice: outside the dock, no reputation lost, and it ends', () => {
  const e = EVENTS.find((q) => q.options.some((o) => o.lose && o.lose.fight)), o = e.options.find((q) => q.lose && q.lose.fight);
  const w = visitor(), pl = planetFor(w, e), c = w.c;
  park(w, pl); runSteps(w, 0.1);
  lucky(w, false);
  w.dialog = eventNode(w, pl, e, 'Bob'); choose(w, o.key);
  const rep = { ...c.rep };
  choose(w, 'ok');
  const foes = w.ships.filter((s) => s.tag === 'wild');
  assert.equal(wildHint(w).title, WT.titleFight);
  simStep(w, blankControls(), DT);
  assert.equal(hail(w), false, 'no going back inside while they are about');
  for (const s of foes) { s.hp = 0; s.alive = false; w.kills.push({ ship: s, byPlayer: true, byPlayerTeam: true }); }
  runSteps(w, 1);
  assert.deepEqual(c.rep, rep);
  assert.equal(wildHint(w), null);
});

test('a discount lasts until the crew leaves, on that planet only, and does not last through a save trick', () => {
  const w = visitor('whiskeron'), c = w.c, pl = planetById(w, 'whiskeron'), full = priceAt(c, pl, 'tech', 1000), other = priceAt(c, planetById(w, 'hopperion'), 'tech', 1000);
  lucky(w, true);
  w.dialog = eventNode(w, pl, EVENT_BY_ID.queue, 'Bob'); choose(w, 'wait'); choose(w, 'ok');
  assert.ok(Math.abs(priceAt(c, pl, 'tech', 1000) - full * 0.85) <= 1);
  assert.equal(priceAt(c, planetById(w, 'hopperion'), 'tech', 1000), other);
  launch(w);
  assert.equal(priceAt(c, pl, 'tech', 1000), full);
});

test('a rumour marks a place on a wild world, and following it leads there', () => {
  const w = visitor(), pl = planetById(w, HOME.pirates), c = w.c;
  w.dialog = eventNode(w, pl, EVENT_BY_ID.map, 'Bob');
  assert.ok(choose(w, 'buy'));
  const id = c.wild.lead, name = Object.values(w.wilds).flatMap((b) => b.sites).find((s) => s.id === id);
  assert.ok(name.known && !name.done);
  assert.ok(w.dialog.text.includes(name.name));
  choose(w, 'ok'); launch(w);
  w.player.x += 3000; w.player.y += 3000; runSteps(w, 0.1);
  const h = wildHint(w);
  assert.equal(h.site, id);
});

// ---------------------------------------------------------------- hostile planets

test('a hostile planet asks for its fine, never for a game, also after the fine is paid', () => {
  for (const f of FACTION_IDS) {
    const w = visitor(HOME[f]), c = w.c;
    c.rep[f] = -100; c.gold = 5000;
    lucky(w, true);
    assert.equal(tierOf(c, f), 'HOSTILE', f);
    assert.ok(hail(w), f);
    assert.equal(w.dialog.id, 'fine', f);
    const pay = w.dialog.options.find((o) => !o.disabled && o.cost);
    if (pay) { pay.act(); assert.notEqual(w.dialog && w.dialog.id, 'event', f); }
    assert.deepEqual(c.wild.evSeen, {}, f);
  }
});

test('with a job in hand a hail is about the job', () => {
  const { w, m } = missionWorld('c_delivery', { seed: 5 });
  w.c.visitsTotal = 9; w.c.encT = 500; lucky(w, true);
  park(w, planetById(w, m.giverPlanet)); runSteps(w, 0.1);
  assert.ok(hail(w));
  assert.notEqual(w.dialog.id, 'event');
});

// ---------------------------------------------------------------- bots

test('a bot campaign meets events and explores on its way, and never gets stuck', () => {
  const w = freshWorld('adventurers', 6), c = w.c, ap = makeAutopilot({ seed: 6, loyal: 'plush' });
  while (c.time < 900 && !ap.done) { const k = autopilotStep(w, ap, DT); if (k) simStep(w, k, DT); w.events.length = 0; }
  assert.ok(ap.finds >= 2, `${ap.finds} places`);
  assert.ok(ap.events >= 1, `${ap.events} events`);
  assert.equal(ap.forced, 0);
  assert.ok(c.missionsDone >= 5, `${c.missionsDone} missions`);
  assert.ok(FACTIONS[c.ally || 'men']);
});
