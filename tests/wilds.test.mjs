// The wild worlds (91 §5; src/sim/wilds.js, wilddata.js): the tables and their words, orbits and gravity, a whole
// exploration by hand and by bot (fly low, scan, choose, get paid, save, load), what each station does, guards, ambushes,
// every outcome of every place, every treasure, supplies that grow back, the hint, and damaged saves.
// Run: node tests/wilds.test.mjs
import { test, assert } from './lib/harness.mjs';
import { freshWorld, runSteps, tap, eventsOf, kitShip, missionWorld, QUIET } from './lib/worlds.mjs';
import { newWorld, loadGame, simStep, DT } from '../src/sim/game.js';
import { serialize, deserialize, sanitize } from '../src/sim/save.js';
import { blankControls } from '../src/sim/crew.js';
import { bodyPosAt, bodyVel, gravityAt, predictPath, planetById, worldById } from '../src/sim/world.js';
import { warpTo, launch, dock, priceAt, rationCap, cellCap, tierOf } from '../src/sim/campaign.js';
import { choose } from '../src/sim/dialogs.js';
import { makeBot, botControls } from '../src/sim/bots.js';
import { makeAutopilot, autopilotStep } from '../src/sim/autopilot.js';
import { buildScenario } from '../src/sim/scenarios.js';
import { missionHint } from '../src/sim/missions.js';
import { startEncounter } from '../src/sim/encounters.js';
import { ENC, WHY } from '../src/sim/camptext.js';
import { PLANETS, SOI_MULT, WORLD_R, PLANET_SPEED, FACTIONS } from '../src/sim/data.js';
import { TECH } from '../src/sim/techdata.js';
import { WILD, WILDS, WILD_BY_ID, SITE_BY_ID, SITE_WORLD, RELICS, FINDS, AGAIN, AGAIN_OPTIONS, GOLD, WT, relicNum } from '../src/sim/wilddata.js';
import { wildHint, crewHint, siteWorld, siteNode, giveLoot, exploreView, tryLuck, lootLevel, scanningSite } from '../src/sim/wilds.js';

const SITES = Object.keys(SITE_BY_ID);
const place = (w, id) => { const b = worldById(w, SITE_WORLD[id]); return [b, b.sites.find((s) => s.id === id)]; };
const P = { x: 0, y: 0 }, V = { x: 0, y: 0 };

// The crew's ship, in a level 3 hull, still against the ground at `alt` above a site; it is held there each step.
function hover(w, id, alt = WILD.hover, speed = 0) {
  const [b, s] = place(w, id), p = w.player;
  siteWorld(b, s, P, alt); bodyVel(b, w.t, V);
  p.x = P.x; p.y = P.y; p.vx = V.x - Math.sin(s.ang) * speed; p.vy = V.y + Math.cos(s.ang) * speed;
  return [b, s];
}
function explorer(id, { level = 3, kit = 'men', seed = 3 } = {}) {
  const w = freshWorld(kit === 'pirates' ? 'pirates' : 'adventurers', seed);
  kitShip(w, level, kit);
  w.c.missionsDone = level; w.c.encT = 1e9; w.c.gold = 500;
  if (id) hover(w, id);
  return w;
}
const radar = (w, n) => { const p = w.player; p.power.radar = n; p.power.guns = Math.max(0, p.pips - n - p.power.engines - p.power.shields); };
// Steps with the ship pinned over the site until stop() or secs run out; → the seconds flown.
function pin(w, id, secs, stop = () => false, alt = WILD.hover, speed = 0) {
  let t = 0;
  while (t < secs && !w.dialog && !stop()) { hover(w, id, alt, speed); simStep(w, blankControls(), DT); t += DT; }
  return t;
}
const kill = (w, s) => { s.hp = 0; s.alive = false; w.kills.push({ ship: s, byPlayer: true, byPlayerTeam: true }); };
const wildShips = (w) => w.ships.filter((s) => s.tag === 'wild' && s.alive && !s.gone);
const fixed = (w, yes) => { w.rng.chance = () => yes; };

// ---------------------------------------------------------------- tables and words

test('five worlds with three places each; every world has an upgrade, a treasure and supplies', () => {
  assert.equal(WILDS.length, 5);
  assert.equal(SITES.length, 15);
  assert.equal(new Set(SITES).size, 15);
  const used = new Set(PLANETS.map((p) => p.id));
  for (const b of WILDS) {
    assert.ok(b.name.length <= 14, b.name);
    assert.ok(!used.has(b.id), `${b.id} is not a planet's id`);
    assert.equal(b.sites.length, 3, b.id);
    assert.deepEqual(b.sites.map((s) => s.finds).sort(), ['supplies', 'treasure', 'upgrade'], b.id);
    for (const s of b.sites) {
      const outs = FINDS[s.id].options.flatMap((o) => [o.win, o.lose]).filter(Boolean);
      assert.equal(outs.some((o) => o.mark), s.finds === 'upgrade', s.id);
      assert.equal(outs.some((o) => o.relic), s.finds === 'treasure', s.id);
      assert.ok([null, 'locks', 'cannon', 'squad'].includes(s.guard), s.id);
      for (const q of b.sites) if (q !== s) assert.ok(Math.abs(Math.atan2(Math.sin(q.ang - s.ang), Math.cos(q.ang - s.ang))) > 1.5, `${s.id} and ${q.id} are well apart`);
    }
  }
  const won = SITES.flatMap((id) => FINDS[id].options.map((o) => o.win.relic)).filter(Boolean).sort();
  assert.deepEqual(won, Object.keys(RELICS).filter((r) => r !== 'badge').sort(), 'each treasure waits at one place; the badge is for all of them');
  assert.ok(Object.isFrozen(WILDS[0].sites[0]) && Object.isFrozen(RELICS.twig) && Object.isFrozen(FINDS.snore.options[0].win));
});

test('every risk is said out loud, and every place has a choice that cannot go wrong', () => {
  for (const id of SITES) {
    const O = FINDS[id].options;
    assert.ok(O.length >= 2, id);
    assert.equal(new Set(O.map((o) => o.key)).size, O.length, id);
    assert.ok(O.some((o) => !o.cost && (o.p == null || o.lose.retry)), `${id}: something free where nothing can be lost`);
    for (const o of O) {
      assert.equal(o.p != null, /risky/i.test(o.sub), `${id}.${o.key}: ${o.sub}`);
      assert.equal(o.p != null, !!o.lose, `${id}.${o.key}`);
      if (o.lose && o.lose.fight) assert.ok(o.lose.won, `${id}.${o.key} says what happens once the fight is won`);
      if (o.lose && o.win.mark) assert.ok(o.lose.fight || o.lose.retry, `${id}.${o.key}: bad luck never costs the upgrade`);
      if (o.lose && o.win.relic) assert.ok(o.lose.fight || o.lose.retry, `${id}.${o.key}: bad luck never costs the treasure`);
    }
  }
});

const tokens = (s) => [...s.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]);
const LONG = { site: 'Ship in an Ice Cube', world: 'Mossball', planet: 'Whiskeron Prime', title: 'The Hungry Vacuum Cleaner', name: 'Captain Fluffkins the Fearsome', n: '9999', item: 'Nanobot Stitchers Deluxe', mk: 'III', text: '', list: '' };
const long = (s) => s.replace(/\{([^}]*)\}/g, (m, k) => (k in LONG ? LONG[k] : m));
function* leaves(v, path) {
  if (typeof v === 'string') yield [path, v];
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) yield* leaves(v[k], `${path}.${k}`);
}
const BANNED = /[\u2013\u2014]|Thorin|Oakenshield|Dread Pirate|space monkey|adorable/i;
test('the words fit their places, use British spelling and no long dashes', () => {
  for (const [path, s] of leaves({ WILDS, RELICS, FINDS, AGAIN, AGAIN_OPTIONS, WT }, 'x')) {
    assert.ok(!BANNED.test(s), `${path}: ${s}`);
    assert.ok(!/\b(color|gray|favorite|honor|center|cozy|flavor)\b/i.test(s.replace(/^#.*/, '')), `${path}: ${s}`);
    for (const t of tokens(s)) assert.ok(t in LONG || t === 'brake', `${path}: {${t}}`);
  }
  for (const id of SITES) {
    const F = FINDS[id];
    assert.ok(F.text.length <= 320, `${id} ${F.text.length}`);
    assert.ok(F.who.name.length <= 30 && FACTIONS[F.who.faction], id);
    for (const o of F.options) {
      assert.ok(long(o.label).length <= 60 && long(o.sub).length <= 60, `${id}.${o.key}`);
      for (const q of [o.win, o.lose]) if (q) { assert.ok(q.text.length <= 240, `${id}.${o.key} ${q.text.length}`); assert.ok(!q.won || q.won.length <= 240, `${id}.${o.key}`); }
    }
    for (const [k, t] of [['go', WT.go], ['scan', WT.scan], ['shoot', WT.shoot]]) assert.ok(t.replace('{site}', SITE_BY_ID[id].name).length <= 40, `${k} ${id}`);
  }
  for (const b of WILDS) {
    assert.ok(b.blurb.length <= 120, b.id);
    assert.ok(WT.follow.replace('{world}', b.name).length <= 40);
    assert.ok(WT.title.replace('{world}', b.name).length <= 34);
  }
  for (const k of ['locks', 'cannon', 'squad', 'clear', 'fast', 'weak', 'boost', 'busy', 'ambush', 'ambushEvent', 'fled', 'rumour', 'regrown']) {
    const s = long(WT[k]);
    assert.ok(s.length <= (/^(HELM|WEAPONS|ENGINEER):/.test(s) ? 64 : 120), `${k} ${s.length}`);
  }
  for (const a of [WT.adviceGo, WT.adviceScan, WT.adviceShoot, WT.adviceFar]) for (const r of ['helm', 'weapons', 'eng']) assert.ok(a[r] === null || a[r].length <= 30, a[r]);
  for (const k of ['ringLabel', 'ringWord', 'ringLead', 'ringStop']) assert.ok(WT[k].length <= 10, k);
  for (const R of Object.values(RELICS)) assert.ok(R.name.length <= 30 && R.text.length <= 80, R.id);
});

test('no joke is told twice', () => {
  const seen = new Map();
  for (const [path, s] of leaves({ FINDS, AGAIN }, 'x')) {
    if (!/\.(text|won)$|^x\.AGAIN/.test(path)) continue;
    for (const q of s.split(/(?<=[.!?])\s+/)) if (q.length > 28) { assert.ok(!seen.has(q), `${path} and ${seen.get(q)}: ${q}`); seen.set(q, path); }
  }
});

// ---------------------------------------------------------------- orbits and physics

test('no two worlds pull on the same place in three hours, and all stay inside the map', () => {
  const all = [...PLANETS, ...WILDS], A = { x: 0, y: 0 }, B = { x: 0, y: 0 };
  const body = (p) => ({ orbitR: p.orbitR, ang0: p.ang0, w: PLANET_SPEED / p.orbitR });
  for (const a of WILDS) {
    assert.ok(a.orbitR + a.radius + 800 < WORLD_R, a.id);
    for (const b of all) {
      if (a === b) continue;
      for (let t = 0; t <= 10800; t += 20) {
        bodyPosAt(body(a), t, A); bodyPosAt(body(b), t, B);
        const gap = Math.hypot(A.x - B.x, A.y - B.y) - SOI_MULT * (a.radius + b.radius);
        assert.ok(gap > 50, `${a.id} and ${b.id} at ${t} s: ${Math.round(gap)}`);
      }
    }
    for (let t = 0; t <= 600; t += 20) { bodyPosAt(body(a), t, A); assert.ok(Math.hypot(A.x - QUIET.x, A.y - QUIET.y) > SOI_MULT * a.radius + 1500, `${a.id} leaves the test range alone`); }
  }
});

test('w.planets stays the seven inhabited ones; w.worlds has all twelve; wild worlds pull and can be hit', () => {
  const w = explorer('snore');
  assert.equal(w.planets.length, 7);
  assert.equal(w.wilds.length, 5);
  assert.equal(w.worlds.length, 12);
  assert.equal(w.bodies.length, 13);
  assert.equal(planetById(w, 'mossball'), undefined);
  assert.equal(worldById(w, 'mossball').kind, 'wild');
  const [b, s] = place(w, 'snore'), G = { x: 0, y: 0 }, p = w.player;
  siteWorld(b, s, P);
  assert.ok(Math.abs(Math.hypot(P.x - b.x, P.y - b.y) - b.radius - WILD.alt) < 1e-6);
  gravityAt(w, P.x, P.y, w.t, G);
  assert.ok(G.x * Math.cos(s.ang) + G.y * Math.sin(s.ang) < -10, 'it pulls down');
  // straight at the ground, fast: the path says so, and it hurts
  p.vx = -Math.cos(s.ang) * 300; p.vy = -Math.sin(s.ang) * 300; p.shFore = 0; p.shAft = 0;
  assert.equal(predictPath(w, p, 4, 40, new Float32Array(80)).hit, b);
  const hp = p.hp;
  runSteps(w, 1);
  assert.ok(eventsOf(w, 'crash').some((e) => e.hard), 'a hard landing');
  assert.ok(p.hp < hp);
  // slowly: a soft landing, and the ship may sit there and scan
  const [, plug] = hover(w, 'plug', 60);
  p.hp = p.maxHp; radar(w, 2);
  for (let i = 0; i < 60 * 5; i++) { p.shFore = 0; p.shAft = 0; simStep(w, blankControls(), DT); }
  assert.equal(p.hp, p.maxHp, 'no damage');
  assert.ok(plug.prog > 0.5, `sitting on the ground counts as low and slow (${plug.prog})`);
});

// ---------------------------------------------------------------- a whole exploration

test('by hand: fly low, scan, choose, get paid, saved, loaded, still explored', () => {
  const w = explorer(null), c = w.c, b = worldById(w, 'mossball');
  w.player.warp = 100; c.cells = 2;
  assert.ok(warpTo(w, b), 'the warp drive goes there');
  runSteps(w, 0.1);
  assert.equal(w.nearWild, b);
  assert.equal(c.wild.seen.mossball, 1);
  assert.ok(eventsOf(w, 'msg').some((e) => e.text === WILD_BY_ID.mossball.blurb), 'the world says hello');
  hover(w, 'choir'); radar(w, 2);
  const secs = pin(w, 'choir', 20);
  assert.ok(Math.abs(secs - WILD.secs - 0.7) < 0.4, `a scan with 2 pips took ${secs}`);
  assert.equal(w.events.filter((e) => e.type === 'scanDone').length, 1);
  assert.equal(w.dialog.id, 'site');
  assert.equal(w.dialog.kind, 'enc');
  assert.deepEqual(w.dialog.data, { wild: 'mossball', site: 'choir', again: false });
  assert.equal(w.dialog.options[w.dialog.back].key, 'leave');
  const gold = c.gold;
  w.events.length = 0;
  assert.ok(choose(w, 'hum'));
  assert.equal(c.gold - gold, GOLD.l[0] + GOLD.l[1] * lootLevel(c));
  assert.equal(w.dialog.id, 'found');
  assert.match(w.dialog.text, new RegExp(`You got ${c.gold - gold} gold\\.`));
  assert.ok(w.events.some((e) => e.type === 'save'), 'written down');
  assert.equal(c.wild.done.choir, c.missionsDone + 1);
  assert.ok(choose(w, 'ok'));
  assert.equal(w.dialog, null);
  // load it into a new world
  const w2 = newWorld(9), c2 = loadGame(w2, serialize(c));
  assert.deepEqual(c2.wild, c.wild);
  const [, s2] = place(w2, 'choir');
  assert.ok(s2.done && s2.known && !s2.again);
  c2.encT = 1e9;
  hover(w2, 'choir'); radar(w2, 4);
  pin(w2, 'choir', 12);
  assert.equal(w2.dialog, null, 'nothing more to find there');
  assert.equal(s2.prog, 0);
});

test('a scan needs all three stations: slow, RADAR on, the way clear; and it keeps its progress', () => {
  const w = explorer('choir'), [b, s] = place(w, 'choir'), said = (re) => w.events.some((e) => e.type === 'msg' && re.test(e.text));
  radar(w, 2);
  pin(w, 'choir', 1, undefined, WILD.hover, WILD.speedMax + 40);
  assert.equal(s.prog, 0); assert.ok(said(/^HELM: too fast/)); assert.equal(scanningSite(w), null);
  w.events.length = 0; radar(w, 0);
  pin(w, 'choir', 7);
  assert.equal(s.prog, 0); assert.ok(said(/^ENGINEER: RADAR is asleep/)); assert.equal(scanningSite(w), s);
  w.events.length = 0; radar(w, 1); pin(w, 'choir', 1); const one = s.prog;
  assert.ok(said(/^ENGINEER: more RADAR/));
  assert.ok(w.events.filter((e) => e.type === 'scanTick').length >= 2, 'the ticks the HUD and the sound know');
  radar(w, 4); pin(w, 'choir', 1); const four = s.prog - one;
  assert.ok(four > 3.5 * one && four < 4.5 * one, `${one} ${four}`);
  const kept = s.prog;
  hover(w, 'choir', 900); runSteps(w, 1);
  assert.equal(s.prog, kept, 'progress waits');
  hover(w, 'choir'); pin(w, 'choir', 20);
  assert.equal(w.dialog.id, 'site');
  // turned down: nothing happens, and it does not ask again until the crew has flown off
  assert.ok(choose(w, 'leave'));
  assert.equal(w.dialog, null); assert.equal(s.done, false);
  pin(w, 'choir', 12);
  assert.equal(w.dialog, null);
  hover(w, 'choir', 700); runSteps(w, 0.1);
  hover(w, 'choir'); assert.ok(pin(w, 'choir', 12) < 5, 'the second look is shorter');
  assert.equal(w.dialog.id, 'site');
  assert.equal(b.sites.filter((q) => q.done).length, 0);
});

// ---------------------------------------------------------------- guards and ambushes

test('old locks ride with their world, block the scan until popped, and stay popped', () => {
  const w = explorer('wreck'), [b, s] = place(w, 'wreck'), c = w.c;
  runSteps(w, 0.1);
  const locks = wildShips(w);
  assert.equal(locks.length, 2);
  assert.ok(locks.every((o) => o.type === 'gen' && o.name === WT.names.locks && o.harmless));
  const alt = (o) => Math.hypot(o.x - b.x, o.y - b.y) - b.radius, a0 = alt(locks[0]);
  runSteps(w, 5);
  assert.ok(Math.abs(alt(locks[0]) - a0) < 1, 'they move with the ground');
  assert.equal(w.hostilesNear, false, 'a lock is no threat: the crew may still warp');
  radar(w, 4); pin(w, 'wreck', 6);
  assert.equal(s.prog, 0);
  const h = wildHint(w);
  assert.equal(h.verb, 'DESTROY'); assert.deepEqual([...h.targets].sort(), locks.map((o) => o.id).sort());
  const rep = { ...c.rep };
  kill(w, locks[0]); runSteps(w, 0.1);
  assert.equal(s.left, 1);
  // away and back: one lock is left
  hover(w, 'wreck', WILD.dead + 200); runSteps(w, 0.1);
  assert.equal(wildShips(w).length, 0, 'nothing stands while nobody is near');
  assert.equal(w.props.filter((p) => p.tag === 'wild').length, 0);
  hover(w, 'wreck'); runSteps(w, 0.1);
  assert.equal(wildShips(w).length, 1);
  assert.equal(w.props.filter((p) => p.tag === 'wild').length, 3, 'a beacon at each place');
  kill(w, wildShips(w)[0]); runSteps(w, 0.1);
  assert.ok(eventsOf(w, 'msg').some((e) => e.text === WT.clear.replace('{site}', s.name)));
  assert.deepEqual(c.rep, rep, 'nobody minds');
  pin(w, 'wreck', 12);
  assert.equal(w.dialog.id, 'site');
});

test('a cannon shoots back; a squad comes out when the crew is close; pirates send for the law instead', () => {
  const w = explorer('bakery'); runSteps(w, 0.1);
  const [gun] = wildShips(w);
  assert.equal(gun.type, 'turret'); assert.equal(gun.faction, 'pirates');
  runSteps(w, 12);
  assert.ok(w.player.shFore + w.player.shAft < w.player.capFore + w.player.capAft || w.player.hp < w.player.maxHp, 'it does shoot');
  const w2 = explorer(null, { kit: 'pirates' }); hover(w2, 'picnic', 2000); runSteps(w2, 0.1);
  assert.equal(wildShips(w2).length, 0);
  hover(w2, 'choir', 300); runSteps(w2, 1);
  assert.equal(wildShips(w2).length, 0, 'a crew that makes for another place is left alone');
  hover(w2, 'picnic', 600); runSteps(w2, 0.1);
  assert.ok(wildShips(w2).length >= 1 && wildShips(w2).every((s) => s.faction === 'men' && s.team === 'E'));
  assert.ok(w2.hostilesNear);
});

test('an ambush: the prize is paid once it is won, and nothing is lost by running or being towed', () => {
  for (const end of ['won', 'fled', 'tow']) {
    const w = explorer('snore'), c = w.c, [b, s] = place(w, 'snore');
    fixed(w, false);
    w.dialog = siteNode(w, b, s);
    choose(w, 'tiptoe');
    assert.equal(w.dialog.title, WT.fightTitle);
    assert.equal(s.done, false);
    const marks = () => Object.values(c.ships[c.hull].tech).reduce((n, t) => n + (t ? t.mk : 0), 0), was = marks();
    choose(w, 'ok');
    assert.equal(w.dialog, null);
    const foes = wildShips(w);
    assert.ok(foes.length >= 1 && foes.every((o) => o.team === 'E'));
    assert.equal(wildHint(w).title, WT.titleFight);
    assert.deepEqual([...wildHint(w).targets].sort(), foes.map((o) => o.id).sort());
    runSteps(w, 0.1);
    if (end === 'won') {
      for (const o of foes) kill(w, o);
      let node = null;
      for (let i = 0; i < 120 && !node; i++) { simStep(w, blankControls(), DT); node = w.dialog; }
      assert.equal(node.id, 'found');
      assert.ok(node.text.startsWith(FINDS.snore.options[0].lose.won));
      assert.match(node.text, /UPGRADE: your .* is now Mk II!/);
      assert.equal(marks(), was + 1);
      assert.ok(s.done && c.wild.done.snore);
    } else {
      if (end === 'fled') hover(w, 'picnic', WILD.giveUp + 300); // towards the middle, where no other world is near
      else { w.player.hp = 0; w.player.alive = false; w.kills.push({ ship: w.player, byPlayer: false, byPlayerTeam: false }); }
      runSteps(w, 6);
      assert.equal(s.done, false); assert.equal(marks(), was);
      assert.equal(wildHint(w), null);
      hover(w, 'snore', 700); runSteps(w, 0.1);
      hover(w, 'snore'); radar(w, 4); pin(w, 'snore', 15);
      assert.equal(w.dialog && w.dialog.id, 'site', `${end}: it can be tried again`);
    }
  }
});

// ---------------------------------------------------------------- every outcome

test('every choice at every place, lucky and unlucky, does what it says and never breaks the crew', () => {
  for (const id of SITES) {
    for (const o of FINDS[id].options) {
      for (const lucky of o.p == null ? [true] : [true, false]) {
        const w = explorer(id), c = w.c, [b, s] = place(w, id), p = w.player, out = lucky ? o.win : o.lose, tag = `${id}.${o.key} ${lucky}`;
        c.rations = 6; c.cells = 1; c.ordnance = 0; p.hp = 0.5 * p.maxHp;
        const g0 = c.gold, r0 = c.rations;
        fixed(w, lucky);
        w.dialog = siteNode(w, b, s);
        JSON.stringify(w.dialog.data);
        const row = w.dialog.options.find((q) => q.key === o.key);
        assert.ok(row && !row.disabled, tag);
        assert.ok(!/\{/.test(row.label + row.sub), tag);
        assert.ok(choose(w, o.key), tag);
        assert.equal(w.dialog.id, 'found', tag);
        assert.ok(w.dialog.text.startsWith(out.text), tag);
        assert.ok(w.dialog.text.length <= 460, `${tag}: ${w.dialog.text.length}`);
        assert.equal(s.done, !out.fight && !out.retry, tag);
        if (out.gold) assert.ok(c.gold > g0 - 60, tag);
        if (out.relic) assert.equal(c.wild.relics[out.relic], 1, tag);
        if (out.rations) assert.ok(c.rations > r0, tag);
        if (out.cells) assert.equal(c.cells, 1 + out.cells, tag);
        if (out.hull > 0) assert.ok(p.hp > 0.5 * p.maxHp, tag);
        if (out.hull < 0) assert.ok(p.hp < 0.5 * p.maxHp && p.hp >= WILD.hullFloor * p.maxHp, tag);
        if (out.lead) assert.ok(c.wild.lead && c.wild.known[c.wild.lead] && !c.wild.done[c.wild.lead], tag);
        if (out.fed) assert.equal(c.boost.fed, 1, tag);
        assert.ok(c.gold >= 0 && c.rations >= 0 && c.cells >= 0, tag);
        assert.deepEqual(deserialize(serialize(c)).wild, c.wild, tag);
        assert.ok(choose(w, 'ok'), tag);
        assert.equal(w.dialog, null, tag);
        runSteps(w, 0.2);
      }
    }
  }
});

test('what cannot be afforded says why, and a ship with nothing fitted gets its first gadget', () => {
  const w = explorer('wreck'), c = w.c, [b, s] = place(w, 'wreck');
  c.rations = 1;
  let row = siteNode(w, b, s).options[0];
  assert.ok(row.disabled); assert.equal(row.why, WHY.rations);
  c.rations = 9;
  for (const l of Object.keys(c.ships[c.hull].tech)) c.ships[c.hull].tech[l] = null;
  w.dialog = siteNode(w, b, s);
  assert.ok(choose(w, 'swap'));
  assert.ok(w.dialog.text.includes('your very first gadget'));
  assert.deepEqual(c.ships[c.hull].tech.drive, { id: 'boosters', mk: 1, paid: 0 }, 'from the fish, who are pirates');
  assert.equal(w.player.tech.drive.id, 'boosters');
  w.dialog = null; c.gold = 0;
  const [b2, s2] = place(w, 'bakery');
  assert.equal(siteNode(w, b2, s2).options[0].why, WHY.gold);
});

test('an upgrade lifts the lowest mark, to Mk II, or Mk III on the ally\'s tech; after that it is worth gold', () => {
  const w = explorer('snore'), c = w.c, tech = () => c.ships[c.hull].tech;
  const item = (line, f, mk) => ({ id: Object.values(TECH).find((t) => t.line === line && t.faction === f).id, mk, paid: 100 });
  Object.assign(tech(), { gun: item('gun', 'men', 2), defense: item('defense', 'plush', 1), heavy: null, drive: item('drive', 'men', 2) });
  giveLoot(w, { mark: 1 });
  assert.equal(tech().defense.mk, 2); assert.equal(tech().defense.paid, 100, 'a gift does not raise the refund');
  assert.equal(w.player.tech.defense.mk, 2, 'the ship flies with it');
  const g = c.gold;
  assert.match(giveLoot(w, { mark: 1 }), /sell it for/);
  assert.ok(c.gold > g);
  c.ally = 'men';
  giveLoot(w, { mark: 1 }); giveLoot(w, { mark: 1 });
  assert.deepEqual([tech().gun.mk, tech().drive.mk, tech().defense.mk], [3, 3, 2]);
});

// ---------------------------------------------------------------- treasures

test('each treasure does the one small thing it says', () => {
  const give = (id) => { const w = explorer(null); w.c.wild.relics[id] = 1; return w; };
  const plain = explorer(null);
  // twig: gambles, here and in encounters
  let asked = 0;
  for (const [w, want] of [[plain, 0.5], [give('twig'), 0.6]]) { w.rng.chance = (p) => { asked = p; return true; }; tryLuck(w, 0.5); assert.ok(Math.abs(asked - want) < 1e-9); }
  const e = give('twig');
  e.c.lastEnc = null; e.c.rep = { men: 0, plush: 0, fantasy: 0, pirates: -40 };
  for (let i = 0; i < 40; i++) {
    startEncounter(e);
    if (e.dialog.data.kind === 'shakedown') break;
    e.dialog = null;
  }
  assert.equal(e.dialog.data.kind, 'shakedown');
  e.rng.chance = (p) => { asked = p; return true; };
  choose(e, 'shoe');
  assert.ok(Math.abs(asked - 0.7) < 1e-9, `the shoe trick: ${asked}`);
  // pearl: bounties
  const bounty = (w) => { const g = w.c.gold; w.kills.push({ ship: { team: 'E', faction: 'pirates', bounty: 100, x: 0, y: 0, tag: 'enc' }, byPlayer: true, byPlayerTeam: true }); runSteps(w, DT); return w.c.gold - g; };
  assert.equal(bounty(plain), 100); assert.equal(bounty(give('pearl')), 110);
  // loaf: rations last, and there is room
  const eats = (w) => { w.c.rations = 5; w.c.rationT = 0; let t = 0; while (w.c.rations === 5 && t < 400) { w.c.rationT += 1; t++; runSteps(w, DT); } return t; };
  const a = eats(plain), l = give('loaf'), b = eats(l);
  assert.ok(b / a > 1.2 && b / a < 1.3, `${a} ${b}`);
  assert.equal(rationCap(l.c), rationCap(plain.c) + 2);
  // stamp: prices
  const pl = planetById(plain, 'hopperion');
  assert.equal(priceAt(give('stamp').c, pl, 'tech', 1000), Math.round(priceAt(plain.c, pl, 'tech', 1000) * 0.95));
  // sock: the warp drive, never past full, and ships.js still says when it is ready
  const warp = (w) => { w.player.warp = 0; runSteps(w, 4); return w.player.warp; };
  assert.ok(Math.abs(warp(give('sock')) / warp(plain) - 1.2) < 0.01);
  // badge: one more cell
  assert.equal(cellCap(give('badge').c), cellCap(plain.c) + 1);
  assert.equal(relicNum(plain.c, 'price', 1), 1);
});

test('a treasure the crew has already is sold, and all fifteen places bring the badge, once', () => {
  const w = explorer(null), c = w.c;
  giveLoot(w, { relic: 'pearl' });
  const g = c.gold;
  assert.match(giveLoot(w, { relic: 'pearl' }), /sell this one/);
  assert.ok(c.gold > g);
  fixed(w, true);
  let last = '';
  for (const id of SITES) {
    const [b, s] = place(w, id);
    c.rations = 9; c.gold = 500;
    w.dialog = siteNode(w, b, s);
    choose(w, (FINDS[id].options.find((o) => o.win.relic) || FINDS[id].options[0]).key);
    last = w.dialog.text;
    assert.equal(!!c.wild.relics.badge, id === SITES[SITES.length - 1], id);
    w.dialog = null;
  }
  assert.ok(last.includes(WT.allDone) && last.includes(RELICS.badge.name));
  const v = exploreView(c);
  assert.ok(v.worlds.every((b) => b.done === 3 && b.total === 3));
  assert.equal(v.relics.length, 6);
  assert.equal(JSON.stringify(v), JSON.stringify(JSON.parse(JSON.stringify(v))));
});

test('supplies grow back after a few missions; upgrades and treasures never do', () => {
  const w = explorer('choir'), c = w.c, [b, s] = place(w, 'choir');
  w.dialog = siteNode(w, b, s); choose(w, 'sing'); choose(w, 'ok');
  c.missionsDone += WILD.regrow - 1; runSteps(w, 0.1);
  assert.equal(s.again, false);
  w.events.length = 0;
  c.missionsDone += 1; hover(w, 'choir'); runSteps(w, 0.1);
  assert.ok(s.again && s.done);
  assert.ok(eventsOf(w, 'msg').some((e) => e.text === WT.regrown.replace('{world}', b.name)));
  radar(w, 4); pin(w, 'choir', 12);
  assert.equal(w.dialog.id, 'site'); assert.equal(w.dialog.data.again, true);
  assert.deepEqual(w.dialog.options.map((o) => o.key), ['food', 'coins', 'bangs', 'leave']);
  assert.ok(w.dialog.text.includes(s.name) && /^[A-Z]/.test(w.dialog.text));
  const g = c.gold; choose(w, 'coins'); assert.equal(c.gold - g, GOLD.s[0] + GOLD.s[1] * lootLevel(c));
  assert.equal(s.again, false, 'and it takes another while');
  for (const o of AGAIN_OPTIONS) assert.ok(!o.win.mark && !o.win.relic);
});

// ---------------------------------------------------------------- the hint

test('wildHint has the mission hint\'s shape, points at the place, and keeps quiet when something else is going on', () => {
  const m = missionWorld('c_delivery', { seed: 5 });
  const keys = Object.keys(missionHint(m.w)).sort();
  const w = explorer('choir', {}), c = w.c;
  runSteps(w, 0.1);
  let h = wildHint(w);
  for (const k of keys) assert.ok(k in h, `a wild hint has ${k}`);
  assert.equal(h.wild, 'mossball'); assert.equal(h.site, 'choir'); assert.equal(h.verb, 'SCAN'); assert.equal(h.speedMax, WILD.speedMax);
  const [b, s] = place(w, 'choir');
  siteWorld(b, s, P, WILD.hover);
  assert.ok(Math.hypot(h.point.x - P.x, h.point.y - P.y) < 1);
  assert.equal(h.markers[0].kind, 'ring'); assert.equal(h.markers[0].label, WT.ringLabel);
  assert.equal(wildHint(w), h, 'one object, refilled');
  assert.equal(crewHint(w), h);
  assert.ok(h.power.length && h.advice.helm && h.advice.eng);
  hover(w, 'choir', WILD.near + 200); runSteps(w, 0.1);
  assert.equal(w.nearWild, null); assert.equal(wildHint(w), null);
  assert.equal(wildHint(w, b).site, 'choir', 'a named world, from anywhere');
  // a rumour shows from afar, until its place is explored
  c.wild.lead = 'wreck';
  h = wildHint(w);
  assert.equal(h.warpTo, 'puddle'); assert.equal(h.text, WT.follow.replace('{world}', 'Puddle')); assert.equal(h.markers[0].label, WT.ringLead);
  w.player.alive = false; assert.equal(wildHint(w), null); w.player.alive = true;
  w.c = null; assert.equal(wildHint(w), null); assert.equal(crewHint(w), null);
});

test('with a job in hand the mission keeps the objective line until the crew is right above a wild world', () => {
  const { w } = missionWorld('c_delivery', { seed: 5 });
  w.c.encT = 100;
  hover(w, 'choir', WILD.lineup + 300); runSteps(w, 0.1);
  assert.equal(wildHint(w), null); assert.equal(crewHint(w), missionHint(w));
  hover(w, 'choir', 400); runSteps(w, 0.1);
  if (crewHint(w) !== missionHint(w)) assert.equal(crewHint(w).site, 'choir');
  // and a proof run of a mission is left alone altogether
  w.c.encT = 1e9;
  hover(w, 'wreck'); runSteps(w, 0.2);
  assert.equal(wildShips(w).length, 0);
});

// ---------------------------------------------------------------- bots

test('a bot crew explores a whole world: round the back, past the guards, and hovers', () => {
  for (const [id, kit, skill] of [['puddle', 'men', 'ok'], ['grumble', 'plush', 'kid'], ['crumble', 'pirates', 'ok']]) {
    const w = explorer(null, { kit }), b = worldById(w, id), bot = makeBot(skill, 4);
    w.player.warp = 100; w.c.cells = 3; warpTo(w, b);
    let t = 0;
    for (; t < 260 && b.sites.some((s) => !s.done); t += DT) {
      if (w.dialog) { const o = w.dialog.options.find((q) => !q.disabled); o.act(); continue; }
      bot.hint = wildHint(w, b) || undefined;
      simStep(w, botControls(w, bot, DT), DT);
      w.events.length = 0;
    }
    assert.ok(b.sites.every((s) => s.done), `${id} in ${Math.round(t)} s: ${b.sites.map((s) => s.done)}`);
    assert.equal(w.c.deaths, 0, id);
  }
});

test('the autopilot makes a trip between two jobs, and goes back to work', () => {
  const w = explorer(null, { seed: 8 }), c = w.c, ap = makeAutopilot({ seed: 8, loyal: 'men' });
  c.encT = 5000; c.cells = 3;
  let took = 0;
  for (let t = 0; t < 600 && !took; t += DT) {
    const k = autopilotStep(w, ap, DT);
    if (k) simStep(w, k, DT);
    w.events.length = 0;
    if (c.mission) took = t;
  }
  assert.ok(ap.finds >= 1, 'it looked at a place');
  assert.ok(Object.keys(c.wild.done).length >= 1, 'and explored it');
  assert.ok(took > 0, 'and then took a job');
  assert.equal(ap.forced, 0);
});

// ---------------------------------------------------------------- saves

test('a damaged save keeps only what makes sense, and an old one starts unexplored', () => {
  const c = explorer(null).c;
  c.missionsDone = 6; c.visitsTotal = 9;
  c.wild = {
    done: { choir: 3, snore: 99, nowhere: 2, wreck: -1, plug: 'x' }, known: { bottle: 1, choir: 1, mars: 1, plug: 0 }, seen: { mossball: 1, pluto: 1 },
    relics: { twig: 1, crown: 1, sock: true, pearl: 0 }, lead: 'choir', evAt: 500, evSeen: { queue: 2, party: 1, map: -3 }, deal: { planet: 'moon', pct: 90 },
  };
  const s = sanitize(JSON.parse(JSON.stringify(c)));
  assert.deepEqual(s.wild, {
    done: { choir: 3, snore: 7 }, known: { bottle: 1, choir: 1 }, seen: { mossball: 1 }, relics: { twig: 1 }, lead: null, evAt: 9, evSeen: { queue: 2, map: 0 }, deal: null,
  });
  assert.deepEqual(sanitize(JSON.parse(JSON.stringify(s))).wild, s.wild, 'cleaning twice changes nothing');
  for (const bad of [undefined, null, 7, [], 'x']) assert.deepEqual(sanitize({ ...JSON.parse(JSON.stringify(c)), wild: bad }).wild, { done: {}, known: {}, seen: {}, relics: {}, lead: null, evAt: 0, evSeen: {}, deal: null });
});

test('the wild scenario starts above the place it is asked for', () => {
  const w = newWorld(5), info = buildScenario(w, { kind: 'wild', tpl: 'plug', level: '4', kit: 'plush' });
  assert.deepEqual([info.world, info.site, info.level], ['puddle', 'plug', 4]);
  runSteps(w, 0.1);
  assert.equal(w.nearWild.id, 'puddle');
  assert.equal(wildHint(w).site, 'plug');
  assert.equal(buildScenario(newWorld(5), { kind: 'wild', tpl: 'mars' }), null);
});
