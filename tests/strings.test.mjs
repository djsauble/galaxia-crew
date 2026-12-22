// Every string table in the sim against its length limit (70 3.11, 9.3, 11.8; 40 7.1, 12.3 item 17; 30 §0),
// with every name token filled at its longest and every verb token counted as written. Tables: camptext.js
// (every leaf must match a rule below), the tip registry, COMBAT_LINES, TECH texts, the mission templates and
// the shared mission lines. Run: node tests/strings.test.mjs
import { test, assert } from './lib/harness.mjs';
import * as CT from '../src/sim/camptext.js';
import * as TIPS_MOD from '../src/sim/tips.js';
import { FACTIONS, FACTION_IDS, WAR_FACTIONS, PLANETS } from '../src/sim/data.js';
import { NPC_NAMES, CARGO, PLANET_INFO, TIERS, ORIGINS, PATROL_ROWS, ENC_SQUADS, patrolRow } from '../src/sim/campdata.js';
import { ARCH, AI_LINES } from '../src/sim/fleetdata.js';
import { HULLS } from '../src/sim/hulldata.js';
import { TECH, TECH_GRID, COMBAT_LINES } from '../src/sim/techdata.js';
import { MISSIONS, HELLO, FAIL_LINES, EASE_LINES, OBJ_TIPS, BOSS_HELLO, DONE_LINE } from '../src/sim/missiondata.js';
import { HINT_TEXT } from '../src/sim/hint.js';
import { encounterKinds, startEncounter } from '../src/sim/encounters.js';
import { hail, parkInOrbit, pledge, win } from '../src/sim/campaign.js';
import { freshWorld } from './lib/worlds.mjs';

// ---------------------------------------------------------------- names at their longest (40 12.3 item 17)

const longest = (xs) => xs.map(String).reduce((a, b) => (b.length > a.length ? b : a), '');
const ALL_NAMES = Object.values(NPC_NAMES).flat();
const NAME = longest([...ALL_NAMES, ...FACTION_IDS.map((f) => CT.ENC.carepackage[f].courier)]);
const FNAME = longest(FACTION_IDS.map((f) => FACTIONS[f].name));
const FSHORT = longest(FACTION_IDS.map((f) => FACTIONS[f].short));
const PLANET = longest(PLANETS.map((p) => p.name));
const ITEM = longest(Object.values(TECH).map((t) => t.name));
const HULL = longest(Object.values(HULLS).map((h) => h.name));
const TIER = longest(TIERS);
const NUM = '999999'; // any amount of gold or count, wider than the game ever pays
const VERBS = ['hail', 'thrust', 'brake', 'maneuver', 'warp', 'fire', 'heavy', 'sub', 'power', 'repair', 'focusFore', 'focusAft', 'gadget', 'cell', 'crew'];

// The value each content token of camptext.js takes at its longest. A token not here (and not a verb) fails.
const FILL = {
  F: FNAME, A: FNAME, B: FNAME,
  short: FSHORT, ally: FSHORT, E: FSHORT, shortA: FSHORT, shortB: FSHORT,
  planet: PLANET, planetA: PLANET, planetB: PLANET, home: PLANET, lab: PLANET, yard: PLANET, a: PLANET, b: PLANET,
  name: NAME, nameA: NAME, nameB: NAME, wingName: longest(NPC_NAMES.fantasy),
  leader: longest(Object.values(PLANET_INFO).map((i) => i.leader.name)), roleName: longest(Object.values(PLANET_INFO).map((i) => i.roleName)),
  item: ITEM, other: ITEM, 'heavy name': longest(Object.values(TECH).filter((t) => t.line === 'heavy').map((t) => t.name)),
  hull: HULL, old: HULL, flagship: longest(Object.values(HULLS).filter((h) => h.cls === 3).map((h) => h.name)),
  LINE: longest(Object.values(CT.LINE_LABEL)), line: longest(Object.values(CT.LINE_WORD)),
  STATION: 'MAIN GUN', tier: TIER, from: TIER, to: TIER,
  cargo: longest(CARGO), pitchA: longest(Object.values(CT.ENC.recruiters.pitch)), pitchB: longest(Object.values(CT.ENC.recruiters.pitch)),
  bye: longest(FACTION_IDS.map((f) => CT.ENC.carepackage[f].bye)),
  perk: longest(FACTION_IDS.map((f) => CT.PERK[f].text)),
  reply: longest(FACTION_IDS.flatMap((f) => CT.PLEDGE[f].answers.map((a) => a[1]))),
  left: longest([CT.MENU.refit.leftStock, CT.MENU.refit.leftEmpty]),
  need: 'flagship', mk: 'III', rep: '-100', pct: '100', have: '99', cap: '99', chapter: '3', lv: '8', x: '150', k: '9',
  title: 'W'.repeat(34), goal: 'W'.repeat(40), // a mission title and an objective at their limits (30 §0)
  gold: NUM, n: NUM, toll: NUM, fee: NUM, fine: NUM, loot: NUM, price: NUM, refund: NUM, total: NUM, p: NUM, bonus: NUM,
  owned: '7', missions: NUM, kills: NUM, deaths: NUM, minutes: NUM,
  // the Owl Oracle's answer is a page; its parts are measured on their own
  intel: '', list: '', counter: '', archetypes: '',
};

const tokens = (s) => [...s.matchAll(/\{([A-Za-z][\w ]*)\}/g)].map((m) => m[1]);
const unknown = (s, fill) => tokens(s).filter((t) => !(t in fill) && !VERBS.includes(t));
const fillIn = (s, fill) => s.replace(/\{([A-Za-z][\w ]*)\}/g, (m, k) => (k in fill ? fill[k] : m));
const ROLE_PREFIX = { helm: 'HELM:', weapons: 'WEAPONS:', eng: 'ENGINEER:' };
const prefixRole = (s) => Object.keys(ROLE_PREFIX).find((r) => s.startsWith(ROLE_PREFIX[r])) || 'all';

// Every string leaf of a table, as [path, string].
function* leaves(v, path) {
  if (typeof v === 'string') yield [path, v];
  else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) yield* leaves(v[i], `${path}.${i}`);
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) yield* leaves(v[k], `${path}.${k}`);
}

// ---------------------------------------------------------------- camptext.js: one rule per leaf

// First match wins. A number is a plain limit; 'say' is a message to the crew (64 for one station, told by its
// HELM: / WEAPONS: / ENGINEER: prefix, else 120; 70 3.11); 'tip' uses the entry's role; 'page' is a whole
// dialog page (tokens only); 'skip' is not text. Planet dialog lines are at most 200 (30 §0) and speeches and
// confirms at most 320 (the speech bubble of 70 6.1). Menu rows have no spec limit; 60 for a row and 80 for a
// disabled reason keep each on one line of a 40u row.
const ROW = 60, WHY_MAX = 80, LINE = 120, DIALOG = 200, SPEECH = 320;
const RULES = [
  [/^fill$/, 'skip'],
  [/^TIER_COLOR\./, 'skip'],
  [/^TIPS\.[^.]+\.role$/, 'skip'],
  [/^PERK\.[^.]+\.id$/, 'skip'],
  [/^TIPS\./, 'tip'],
  [/^NUDGE\./, 'say'],
  [/^(TIER_MSG|MSG|TOW_MSG)\./, 'say'],
  [/^PERK_SAY\.(plunder|keepers\w*)$/, 30], // float texts at the wreck
  [/^PERK_SAY\./, 'say'],
  [/^(GREET|CHAT|COUNTER|STORE_LINE|TECH_LINE|YARD_LINE)\./, DIALOG],
  [/^(MARK|LINE_LABEL|LINE_WORD|LABEL)\./, 14],
  [/^BANNER\./, 30], // 70 3.2
  [/^WHY\./, WHY_MAX],
  [/^MENU\.notice\./, LINE],
  [/^MENU\.fitted\./, 'say'],
  [/^MENU\.(yard\.(bought|flown|fleetDone)|refit\.stripped|allegiance\.homeMoved|brief\.accepted)$/, 'say'],
  [/^MENU\.fine\.dumped$/, LINE],
  [/^MENU\.allegiance\.free$/, 'page'],
  [/^MENU\.stores\.note$/, LINE],
  [/^MENU\.(board\.(held|won|wary|free|oath|storyReady|storyLocked|other|bigger)|abandonConfirm\.text|tech\.(confirm1|confirmGun|confirmUp)|yard\.(confirm|fleet)|refit\.(text|confirm)|allegiance\.(ally|other))$/, SPEECH],
  [/^MENU\./, ROW],
  [/^SERVICE\.[^.]+\.text$/, DIALOG],
  [/^SERVICE\.[^.]+\.after$/, 'say'],
  [/^SERVICE\.oracle\.result$/, 'page'],
  [/^SERVICE\.oracle\.(intel|fog)$/, DIALOG],
  [/^SERVICE\.[^.]+\.name$/, 40],
  [/^SERVICE\./, ROW],
  [/^PERK\.[^.]+\.name$/, 20],
  [/^PERK\.[^.]+\.(text|line)$/, LINE],
  [/^PLEDGE\.[^.]+\.(speech|get)$/, SPEECH],
  [/^PLEDGE\.[^.]+\.oath$/, DIALOG],
  [/^PLEDGE\.[^.]+\.answers\.\d\.0$/, ROW],
  [/^PLEDGE\.[^.]+\.answers\.\d\.1$/, LINE],
  [/^PLEDGE\.[^.]+\.(swear|ok|title)$/, ROW],
  [/^PLEDGE_TEXT\.(later|back)$/, ROW],
  [/^PLEDGE_TEXT\.after$/, 'say'],
  [/^PLEDGE_TEXT\./, LINE],
  [/^ENDING\./, SPEECH],
  [/^AWARD\./, LINE],
  [/^VICTORY\.(title|keep|new)$/, ROW],
  [/^VICTORY\./, LINE],
  [/^WELCOME\.(title|ok)$/, ROW],
  [/^WELCOME\.(text|lost)$/, 'page'],
  [/^ENC\.title$/, 30],
  [/^ENC\.cost$/, ROW],
  [/^ENC\.[^.]+\.(text|textTech|textPirate)$/, SPEECH], // a hail is drawn in the speech bubble
  [/^ENC\.loyalty\.text\./, SPEECH],
  [/^ENC\.recruiters\.pitch\./, ROW],
  [/^ENC\.recruiters\.after$/, 'say'],
  [/^ENC\.carepackage\.[^.]+\.text$/, SPEECH],
  [/^ENC\.carepackage\.[^.]+\.courier$/, 30],
  [/^ENC\.carepackage\.[^.]+\.(snacks|cell|third)$/, ROW],
  [/^ENC\.carepackage\.[^.]+\.bye$/, LINE],
  [/^ENC\.carepackage\.\w+Sub$/, ROW],
  [/^ENC\.carepackage\.say$/, 'say'],
  [/^ENC\.[^.]+\.[^.]+\.(label|sub)$/, ROW],
  [/^ENC\.[^.]+\.[^.]+\.(say|fail)$/, 'say'],
];
const ruleFor = (path) => (RULES.find(([re]) => re.test(path)) || [null, null])[1];

// Measures one camptext leaf; returns a problem string or null.
function measure(path, s, rule, role = null) {
  const bad = unknown(s, FILL);
  if (bad.length) return `${path}: unknown token(s) ${bad.join(', ')}`;
  const t = fillIn(s, FILL);
  let max = rule;
  if (rule === 'page') return null;
  if (rule === 'say') max = prefixRole(s) === 'all' ? 120 : 64;
  if (rule === 'tip') {
    if (role !== 'all' && !s.startsWith(ROLE_PREFIX[role])) return `${path}: a ${role} tip starts with ${ROLE_PREFIX[role]}`;
    max = role === 'all' ? 120 : 64;
  }
  return t.length > max ? `${path}: ${t.length} > ${max}: "${t}"` : null;
}

test('camptext: every string has a limit rule and keeps it, names at their longest', () => {
  const problems = [], unruled = [];
  let n = 0;
  for (const [k, v] of Object.entries(CT)) {
    if (typeof v === 'function') continue;
    for (const [path, s] of leaves(v, k)) {
      const rule = ruleFor(path);
      if (rule === null) { unruled.push(path); continue; }
      if (rule === 'skip') continue;
      const role = rule === 'tip' ? v[path.split('.')[1]].role : null;
      const p = measure(path, s, rule, role);
      if (p) problems.push(p);
      n++;
    }
  }
  assert.deepEqual(unruled, [], 'every camptext string needs a limit rule in this test');
  assert.deepEqual(problems, []);
  assert.ok(n > 400, `walked ${n} strings`);
});

test('the longest names are the ones 40 12.3 item 17 names', () => {
  assert.equal(NAME, 'Captain Fluffkins the Fearsome');
  assert.equal(FILL['heavy name'], 'Singularity Torpedo');
  assert.equal(PLANET, 'Scallywag Rock');
  assert.equal(FNAME, 'The Plushies');
  // the hardest real lines, spelled out
  assert.ok(fillIn(CT.TIPS.heavy.text, FILL).length <= 64);
  assert.ok(fillIn(CT.TIPS.welcome.text, FILL).length <= 120);
  assert.ok(fillIn(CT.MSG.rationsOut, FILL).length <= 64);
});

test('fill() fills content tokens and leaves verb tokens for the HUD', () => {
  assert.equal(CT.fill('Fitted: {item}! WEAPONS: hold {fire} to try it.', { item: 'Stormcaller' }), 'Fitted: Stormcaller! WEAPONS: hold {fire} to try it.');
  assert.equal(CT.fill(CT.TIPS.heavy.text, { 'heavy name': 'Cuddle Swarm' }), 'WEAPONS: the Cuddle Swarm is ready. Press {heavy}!');
  assert.equal(CT.fill('{F} and {F}', { F: 'The Men' }), 'The Men and The Men');
  assert.equal(CT.fill('{n} gold', { n: 0 }), '0 gold');
});

// ---------------------------------------------------------------- camptext: complete tables (40 §2 to §11)

test('camptext covers every planet, faction, tier change, service and encounter kind', () => {
  const planets = PLANETS.map((p) => p.id);
  for (const id of planets) {
    assert.deepEqual(Object.keys(CT.GREET[id]).sort(), ['ALLIED', 'FRIENDLY', 'HERO', 'HOME', 'HOSTILE', 'NEUTRAL', 'OTHER', 'WARY'], id);
    assert.ok(CT.GREET[id].OTHER.includes('{ally}'), `${id}: OTHER names the ally`);
    assert.ok(CT.CHAT[id].length >= 6, `${id}: chat`);
    assert.ok(CT.STORE_LINE[id] && CT.TECH_LINE[id], id);
    assert.equal(!!CT.YARD_LINE[id], PLANET_INFO[id].yard, `${id}: a yard line exactly at shipyards`);
    const svc = CT.SERVICE[PLANET_INFO[id].service];
    assert.ok(svc && svc.name && svc.text, `${id}: service ${PLANET_INFO[id].service}`);
  }
  for (const f of FACTION_IDS) {
    for (const t of [CT.COUNTER[f], CT.PERK[f], CT.PLEDGE[f], CT.ENDING[f], CT.BANNER.ally[f], CT.BANNER.won[f], CT.ENC.carepackage[f], CT.ENC.recruiters.pitch[f]]) assert.ok(t, f);
    assert.equal(CT.PLEDGE[f].answers.length, 3, f);
  }
  for (const o of Object.keys(ORIGINS)) assert.ok(CT.BANNER.free[o], o);
  for (const f of WAR_FACTIONS) assert.ok(CT.ENC.loyalty.text[f], f);
  for (const a of ['bulwark', 'outpost', 'turret', 'flagship', 'freighter']) assert.ok(CT.COUNTER[a], a);
  const tiers = TIERS.filter((t) => t !== 'ALLIED');
  for (const a of tiers) for (const b of tiers) if (a !== b) assert.ok(CT.TIER_MSG[`${a}>${b}`], `${a}>${b}`);
  for (const k of ['shakedown', 'customs', 'hugtax', 'bard', 'hunters', 'recruiters', 'carepackage', 'loyalty', 'gimme', 'fanclub']) assert.ok(CT.ENC[k], k);
  // 40 2.3, word for word: the six tier messages of the table
  assert.equal(CT.TIER_MSG['NEUTRAL>FRIENDLY'], '{F} now call you FRIENDS! Mk II tech and their frigate are for sale.');
  assert.equal(CT.TIER_MSG['HOSTILE>WARY'], '{F} have agreed to stop shooting at you. Mostly.');
});

test('D3: the Fantasy counter line says 600, and 600 is out of Stormcaller reach for every hull', () => {
  assert.ok(CT.COUNTER.fantasy.endsWith('Stay 600 away and the lightning cannot reach.'));
  const biggest = Math.max(...Object.values(HULLS).map((h) => h.radius));
  assert.ok(TECH.storm.range + biggest < 600, `reach ${TECH.storm.range} to the hull + radius ${biggest}`);
});

test('the swap row is called Swap stations everywhere, never Crew stations (70 0.2, 11.12)', () => {
  assert.equal(CT.MENU.hub.crew, 'Swap stations');
  for (const [k, v] of Object.entries(CT)) {
    if (typeof v === 'function') continue;
    for (const [path, s] of leaves(v, k)) assert.ok(!/crew stations/i.test(s), path);
  }
});

// ---------------------------------------------------------------- the tip registry (40 §7, D4)

const TIP_KEYS = ['welcome', 'fly', 'practice', 'cruise', 'brake', 'lock', 'battle', 'focus', 'focusEven', 'arcs', 'flank', 'part', 'heavy',
  'gadget', 'maneuver', 'collision', 'ramWarn', 'well', 'kegs', 'kegShot', 'rockets', 'repair', 'offline', 'cell', 'donor', 'warp', 'tech',
  'perk:computer', 'perk:squishy', 'perk:feast', 'pledge', 'mk2', 'newhull', 'bigger1', 'bigger2', 'rival'];

function checkRegistry(reg, where) {
  const problems = [];
  assert.deepEqual(TIP_KEYS.filter((k) => !reg[k]), [], `${where}: every key of 40 7.2, 7.3 and D4`);
  for (const [key, e] of Object.entries(reg)) {
    assert.ok(['helm', 'weapons', 'eng', 'all'].includes(e.role), `${where} ${key}: role`);
    for (const [path, s] of leaves(e.text, `${where}.${key}`)) {
      const p = measure(path, s, 'tip', e.role);
      if (p) problems.push(p);
    }
  }
  const ids = (kind) => Object.values(TECH).map((t) => t[kind] && t[kind].id).filter(Boolean);
  assert.deepEqual(ids('gadget').filter((id) => !reg.gadget.text[id]), [], `${where}: a gadget line for every gadget`);
  assert.deepEqual(ids('maneuver').filter((id) => !reg.maneuver.text[id]), [], `${where}: a maneuver line for every maneuver`);
  assert.deepEqual(problems, []);
}

test('tip registry: every key, role lines start with the station, 64 per station and 120 for all', () => {
  checkRegistry(CT.TIPS, 'camptext.TIPS');
  if (TIPS_MOD.TIPS) checkRegistry(TIPS_MOD.TIPS, 'tips.TIPS');
});

test('there is one tip registry: the one tips.js fires agrees with camptext', () => {
  if (!TIPS_MOD.TIPS) return; // tips.js reads camptext's directly
  assert.deepEqual(JSON.parse(JSON.stringify(TIPS_MOD.TIPS)), JSON.parse(JSON.stringify(CT.TIPS)));
});

// ---------------------------------------------------------------- encounters: options as the crew sees them

test('encounter replies and labels stay in bounds with every name at its longest', () => {
  for (const kind of Object.keys(CT.ENC).filter((k) => CT.ENC[k] && typeof CT.ENC[k] === 'object')) {
    const T = CT.ENC[kind];
    for (const [key, o] of Object.entries(T)) {
      if (!o || typeof o !== 'object' || !o.label) continue;
      assert.ok(fillIn(o.label, FILL).length <= ROW, `${kind}.${key} label`);
      for (const s of [o.say, o.fail].filter(Boolean)) assert.ok(fillIn(s, FILL).length <= 120, `${kind}.${key}: ${fillIn(s, FILL)}`);
    }
  }
  // the kinds eligibility can produce are the kinds with text (distress is skipped, 90 11.1)
  const c = { ally: null, won: null, origin: 'adventurers', rep: { men: 10, plush: 10, fantasy: 10, pirates: -40 }, missionsDone: 0, encCount: {} };
  for (const e of encounterKinds(c)) assert.ok(CT.ENC[e.kind], e.kind);
});

// ---------------------------------------------------------------- what the sim actually says (40 12.3 item 17)

// Every msg and tip event, wherever its text lives: 64 for one station, 120 for all (verb tokens as written).
const HEARD = { lines: 0, acts: 0 };
function heard(w, where, out) {
  for (const ev of w.events) {
    if (ev.type !== 'msg' && ev.type !== 'tip') continue;
    HEARD.lines++;
    const max = ev.role && ev.role !== 'all' ? 64 : 120;
    if (typeof ev.text !== 'string' || ev.text.length > max) out.push(`${where}: ${ev.type} to ${ev.role}: ${ev.text && ev.text.length} > ${max}: "${ev.text}"`);
    if (typeof ev.text === 'string' && unknown(ev.text, {}).length) out.push(`${where}: unfilled token in "${ev.text}"`);
  }
  w.events.length = 0;
}

// Opens every enabled option to depth 3 (state carries on, as the menu walker does). A throw is the dialogs
// test's business, so it ends that branch quietly here.
function sayWalk(w, depth, where, seen, out) {
  const node = w.dialog;
  if (!node || depth > 3) return;
  for (const o of node.options) {
    if (o.disabled || ['launch', 'leave', 'new', 'keep'].includes(o.key) || seen.has(`${node.id}/${o.key}`)) continue;
    seen.add(`${node.id}/${o.key}`);
    w.dialog = node;
    try { o.act(); HEARD.acts++; } catch { continue; }
    heard(w, `${where} > ${node.id}/${o.key}`, out);
    if (w.dialog && w.dialog !== node) sayWalk(w, depth + 1, `${where} > ${o.key}`, seen, out);
  }
}

test('every message the planet menus and encounters say fits 64 per station and 120 for all', () => {
  const out = [];
  for (const { id } of PLANETS) {
    for (const state of ['free', 'ally', 'won']) {
      const w = freshWorld(id === 'scallywag' ? 'pirates' : 'adventurers', 5);
      const pl = w.planets.find((p) => p.id === id), c = w.c, f = pl.faction;
      c.encT = 1e9; c.gold = 9000; c.missionsDone = 3; c.rep[f] = 50; c.doneBy[f] = state === 'free' ? 3 : 4;
      try {
        if (state !== 'free') { pledge(w, f, pl); if (state === 'won') win(w); w.pendingDialog = null; }
        parkInOrbit(w, w.player, pl, 1, 0, 300);
        w.nearPlanet = pl; w.hostilesNear = false; w.dialog = null; w.events.length = 0;
        if (!hail(w)) continue;
      } catch { continue; }
      heard(w, `${id}/${state} hail`, out);
      sayWalk(w, 0, `${id}/${state}`, new Set(), out);
    }
  }
  for (let seed = 1; seed <= 24; seed++) {
    const w = freshWorld(seed % 2 ? 'pirates' : 'adventurers', seed), c = w.c;
    c.encT = 1e9; c.missionsDone = 3; c.gold = 9999;
    if (seed % 3 === 0) { const f = FACTION_IDS[seed % 4]; c.rep[f] = 50; c.doneBy[f] = 4; pledge(w, f, w.planets.find((p) => p.faction === f)); }
    if (seed % 6 === 0) c.won = c.ally;
    for (let i = 0; i < 3; i++) {
      w.player.x = 9000; w.player.y = 9000; w.events.length = 0; w.dialog = null;
      startEncounter(w);
      const d = w.dialog, live = d.options.filter((x) => !x.disabled), o = live[i % live.length];
      heard(w, `enc ${d.data.kind}`, out);
      o.act();
      heard(w, `enc ${d.data.kind}/${o.key}`, out);
    }
  }
  assert.deepEqual(out, []);
  assert.ok(HEARD.acts > 300 && HEARD.lines > 60, `walked ${HEARD.acts} options and heard ${HEARD.lines} lines`);
});

// ---------------------------------------------------------------- the name pools (40 0.1, 12.3 item 18)

test('no planet leader, story character or franchise name is in any text table (40 0.1)', () => {
  const leaders = Object.values(PLANET_INFO).map((i) => i.leader.name);
  const story = ['Grukk the Polite', 'Dolga Copperkettle', 'Nimble Nell', 'Big Brain', 'Grandma Marmalade'];
  for (const n of [...leaders, ...story]) assert.ok(!ALL_NAMES.includes(n), `${n} is not a random extra`);
  const BANNED = /Thorin|Oakenshield|Dread Pirate|space monkey|Resistance was adorable/i;
  const tables = { ...CT, COMBAT_LINES, TECH, MISSIONS, HELLO, FAIL_LINES, EASE_LINES, DONE_LINE, OBJ_TIPS, NPC_NAMES, CARGO, PLANET_INFO, ORIGINS };
  for (const [k, v] of Object.entries(tables)) {
    if (typeof v === 'function') continue;
    for (const [path, s] of leaves(v, k)) assert.ok(!BANNED.test(s), `${path}: "${s}"`);
  }
});

// ---------------------------------------------------------------- the campaign tables the text leans on (40 2.5, 4.1, 4.2, §6, §9)

test('campdata: planets, hulls sold, services, patrols, encounter squads and origins agree with each other', () => {
  const SERVICE_PRICE = { overclock: 60, insurance: 40, glitter: 10, buffet: 20, reforge: 0, oracle: 15, papers: 120 };
  for (const pl of PLANETS) {
    const info = PLANET_INFO[pl.id], F = FACTIONS[pl.faction];
    assert.ok(info, pl.id);
    assert.equal(info.role, F.war ? (F.lab === pl.id ? 'lab' : 'yard') : 'port', `${pl.id} role`);
    assert.equal(info.tech, info.role === 'yard' ? 'basic' : 'full', `${pl.id} tech bay`);
    assert.equal(info.yard, info.role !== 'lab', `${pl.id} shipyard`);
    assert.equal(info.servicePrice, SERVICE_PRICE[info.service], `${pl.id} service price`);
    assert.ok(info.rationName && info.leader.name && info.leader.title && [0, 1, 2].includes(info.leader.v), pl.id);
    for (const [cat, b] of Object.entries(info.bias)) assert.ok(b > 0 && b <= 2, `${pl.id} bias ${cat}`);
    // a hull is sold exactly where HULLS says it is
    const sold = Object.values(HULLS).filter((h) => h.soldAt.includes(pl.id)).map((h) => h.id).sort();
    assert.deepEqual([...info.hulls].sort(), sold, `${pl.id} hulls`);
    for (const id of info.hulls) assert.ok(HULLS[id].cls === 1 || HULLS[id].faction === pl.faction, `${pl.id} sells ${id}`);
  }
  for (const role of ['lab', 'yard', 'port']) {
    assert.equal(PATROL_ROWS[role].length, 3, role);
    for (const L of [1, 3, 4, 6, 7, 8]) for (const t of patrolRow(role, L)) assert.ok(ARCH[t], `${role} L${L} ${t}`);
  }
  assert.deepEqual(patrolRow('yard', 8), ['frigate', 'bulwark']);
  assert.equal(ENC_SQUADS.length, 6);
  for (const row of ENC_SQUADS) for (const t of row) assert.ok(ARCH[t], t);
  for (const o of Object.values(ORIGINS)) {
    assert.ok(HULLS[o.hull] && HULLS[o.hull].cls === 1 && PLANET_INFO[o.start], o.id);
    for (const [line, t] of Object.entries(o.tech)) assert.equal(TECH[t.id].line, line, `${o.id} ${line}`);
    assert.ok(o.blurb.length <= 160 && o.name.length <= 20, o.id);
  }
  for (const f of FACTION_IDS) assert.ok(NPC_NAMES[f].length >= 4 && NPC_NAMES[f].every((n) => n.length <= 30), f);
});

// ---------------------------------------------------------------- combat lines and tech texts (10 11.3 item 15, 70 9.1)

// COMBAT_LINES' {name} is a ship's name plate (the stray-shot line names a neutral ship). Default plates are at
// most 22 ('Plushies Mountain King'); named neutral ships (duel champions) come from the war factions' pools.
const PLATE = longest(['W'.repeat(24), ...WAR_FACTIONS.flatMap((f) => NPC_NAMES[f])]);

test('COMBAT_LINES: 64 for one station, 120 for all, a name plate at its longest', () => {
  const problems = [];
  for (const [key, l] of Object.entries(COMBAT_LINES)) {
    const t = l.text.replace(/\{name\}/g, PLATE);
    const max = l.role === 'all' ? 120 : 64;
    if (t.length > max) problems.push(`${key}: ${t.length} > ${max}`);
    const bad = tokens(l.text).filter((x) => x !== 'name' && !VERBS.includes(x));
    if (bad.length) problems.push(`${key}: token(s) ${bad}`);
  }
  assert.deepEqual(problems, []);
});

// AI_LINES (2C): captain tempers and flagship barks print as `{name}: "{line}"` to everyone (120); the reel line is
// said to everyone and its float is a world label (a banner, 30).
test('AI_LINES: captain lines and barks within 120 with a name plate at its longest; the reel float within 30', () => {
  const said = (l) => `${PLATE}: "${l}"`;
  const lines = [...Object.values(AI_LINES.captain), ...Object.values(AI_LINES.bark).flat()];
  assert.ok(lines.length >= 10);
  for (const l of lines) assert.ok(said(l).length <= 120 && !tokens(l).length, `${said(l).length}: ${l}`);
  assert.ok(AI_LINES.reeling.length <= 120 && AI_LINES.reelFloat.length <= 30);
  for (const f of WAR_FACTIONS) assert.equal(AI_LINES.bark[f].length, 2, f);
});

test('TECH texts: names 20, shorts 12, shop lines 125, card lines 40, gadget and maneuver names', () => {
  for (const [id, e] of Object.entries(TECH)) {
    assert.ok(e.name.length <= 20 && e.short.length <= 12, id);
    assert.ok(e.desc.length <= 125, `${id} desc ${e.desc.length}`);
    for (const c of e.card) assert.ok(c.length <= 40, `${id} card "${c}"`);
    if (e.perk) assert.ok(e.perk.name.length <= 20 && e.perk.desc.length <= 125, `${id} perk`);
    for (const v of [e.gadget, e.maneuver]) if (v) assert.ok(v.name.length <= 14 && v.short.length <= 12, id);
  }
  // every grid cell has a name the tech bay can print
  for (const line of Object.keys(TECH_GRID)) for (const f of FACTION_IDS) assert.ok(TECH[TECH_GRID[line][f]].name, `${line}/${f}`);
});

// ---------------------------------------------------------------- missions (30 §0, 1.3; 70 9.3)

const HELLO_MAX = longest(Object.values(HELLO));
const SHOW = { PART: 'REACTOR', SYS: 'SHIELDS', min: '4', STATION: 'MAIN GUN' }; // filled when a line is shown (30 1.3)

// `{captain}` cut down for titles and the HUD (30 1.3).
function captainShort(name) {
  let s = name.replace(/ the .*$/, '');
  const words = s.split(' ');
  if (words.length > 1) s = words.slice(1).join(' ');
  return s.replace(/^von /, '');
}

// The longest value a template var can take when the offer is made (30 1.4).
function varLongest(spec) {
  if (!spec || typeof spec !== 'object') return null;
  if (Array.isArray(spec.pick)) return longest(spec.pick);
  if (spec.cargo) return longest(CARGO);
  if (spec.name) return longest(spec.name === 'pirate' ? NPC_NAMES.pirates : ALL_NAMES);
  if (spec.planet) return PLANET;
  if (spec.dist) return '999';
  return null;
}

// Every token a template's strings may use, at its longest.
function missionFill(tpl) {
  const fill = {
    hello: HELLO_MAX, giver: FSHORT, F: FSHORT, E: FSHORT, planet: PLANET, tp: PLANET, dest: PLANET, Es: PLANET,
    cargo: longest(CARGO), gold: String(Math.round((tpl.gold || 0) * 2.4 * 1.5)), par: '999', ...SHOW,
  };
  for (const [k, spec] of Object.entries(tpl.vars || {})) { const v = varLongest(spec); if (v != null) fill[k] = v; }
  const cap = tpl.vars && tpl.vars.captain;
  const capNames = cap ? (Array.isArray(cap.pick) ? cap.pick : cap.name === 'pirate' ? NPC_NAMES.pirates : cap.name ? ALL_NAMES : []) : [];
  fill.captainShort = capNames.length ? longest(capNames.map(captainShort)) : longest(ALL_NAMES.map(captainShort));
  // {ward}: the name plate of a protected ship, at most the longest plate this template spawns
  const plates = [];
  for (const [path, s] of leaves(tpl.stages || [], 'stages')) if (isPlate(path.split('.'))) plates.push(fillIn(s, fill));
  fill.ward = plates.length ? longest(plates) : NAME;
  return fill;
}

const at = (o, parts) => parts.reduce((v, k) => (v == null ? v : v[k]), o);
const isPlate = (parts) => parts.includes('name') && !parts.includes('vars') && ['spawn', 'respawn', 'comps'].some((k) => parts.includes(k));

// The limit for one template string by where it sits (30 §0, 1.5, 1.7, 1.8). A `war` block holds the
// variant title, brief and lines used against a pirate target; a radio line may be `{ role, text }`.
function missionLimit(tpl, path, s) {
  const parts = path.split('.'), key = parts[parts.length - 1];
  const top = parts[0] === 'war' ? parts.slice(1) : parts;
  const story = !!tpl.story || tpl.pool === 'story';
  if (top.length === 1 && key === 'title') return story ? 34 : 26;
  if (top.length === 1 && (key === 'brief' || key === 'brief3')) return 320;
  if (path === 'bonus.text') return 40;
  if (key === 'hud') return 40;
  if (parts.includes('advice')) return 30;
  if (parts.includes('say')) {
    const owner = at(tpl, parts.slice(0, -1));
    if (key === 'role' && owner && owner.text) return 8; // a role id, not a line
    if (key === 'text' && owner && owner.role) return owner.role === 'all' ? 120 : 64; // a line to one station
    const st = parts[0] === 'stages' ? tpl.stages[+parts[1]] : null;
    if (key === 'done' && st && st.obj === 'deliver' && !(st.p && st.p.how === 'touch')) return 200; // a planet speaks it in a dialog
    return prefixRole(s) === 'all' ? 120 : 64;
  }
  if (key === 'downLabel' || (key === 'label' && parts.includes('comps'))) return 18; // timers
  if (key === 'label') return 10; // markers (the scan ring)
  if (key === 'countLabel') return 14;
  if (key === 'noWarp') return 120;
  if (isPlate(parts)) return 30;
  return 320;
}

// Every problem with one template's strings (an empty list when it is fine).
function checkTemplate(id, tpl) {
  const problems = [], fill = missionFill(tpl);
  if (typeof tpl.title !== 'string' || !tpl.title.length) problems.push(`${id}: no title`);
  for (const [path, s] of leaves(tpl, '')) {
    const p = path.slice(1);
    const bad = unknown(s, fill);
    if (bad.length) { problems.push(`${id}.${p}: unknown token(s) ${bad.join(', ')}`); continue; }
    const max = missionLimit(tpl, p, s), t = fillIn(s, fill);
    if (t.length > max) problems.push(`${id}.${p}: ${t.length} > ${max}: "${t}"`);
  }
  return problems;
}

test('mission templates: every string within the 30 §0 limits with its tokens at their longest', () => {
  const problems = [];
  for (const [id, tpl] of Object.entries(MISSIONS)) problems.push(...checkTemplate(id, tpl));
  assert.deepEqual(problems, []);
});

test('the template walker passes 90 2.6\'s c_convoy and catches long, unknown and misplaced text', () => {
  const convoy = {
    id: 'c_convoy', pool: 'common', title: 'Convoy Duty', gold: 85, bonusGold: 30,
    brief: '{hello} Convoy {callsign} is hauling {cargo} to the jump point. They are slow, nervous, and delicious to raiders. Stay close and get at least one freighter there in one piece.',
    vars: { R1: { orbit: 'giverPlanet', alt: 500 }, callsign: { pick: ['Buttercup', 'Wobble', 'Biscuit', 'Noodle', 'Pudding'] }, cargo: { cargo: true } },
    stages: [{
      id: 'walk', obj: 'escort', at: 'R1', p: { tag: 'convoy', route: ['R2', 'R3'] },
      spawn: [{ ship: 'freighter', n: 2, faction: 'giver', team: 'P', tag: 'convoy', at: 'R1', name: '{callsign}' }],
      comps: [{ type: 'ambush', when: { prog: 0.3 }, squad: ['std', -1], say: 'ambush1' }, { type: 'timer', secs: 40, kind: 'bonus', label: 'BONUS' }],
      hud: 'Walk the convoy to the jump point', countLabel: 'safe',
      say: {
        start: 'This is convoy {callsign}. We are slow, we are nervous, and we are full of {cargo}.',
        ambush1: 'Raiders ahead! {callsign} is hiding behind you.',
        done: 'Jump point reached. {callsign} out. You were very brave. We were very loud.',
      },
    }],
    bonus: { kind: 'allAlive', tag: 'convoy', text: 'Both freighters make the jump' },
  };
  assert.deepEqual(checkTemplate('c_convoy', convoy), []);
  const bad = JSON.parse(JSON.stringify(convoy));
  bad.title = 'A Title Far Too Long For The Board';            // 34 > 26 for a non-story template
  bad.stages[0].hud = 'Walk the convoy all the way to the jump point'; // 45 > 40
  bad.stages[0].say.start = 'HELM: {callsign} needs you to fly very, very close to {cargo} now!'; // a helm line over 64
  bad.stages[0].comps[1].label = 'TIME UNTIL THE LAW ARRIVES';  // a timer label over 18
  bad.stages[0].advice = { helm: '{mystery} stay close to the freighters' };
  bad.stages[0].say.ambush1 = { role: 'weapons', text: 'Raiders ahead! Shoot the little ones first, then all the big ones!' }; // 66 > 64
  bad.war = { title: 'Grudge Match: {captainShort} Again', say: { walk: { start: 'Fine.' } } };
  const found = checkTemplate('bad', bad).join('\n');
  for (const what of ['bad.title: 34 > 26', 'bad.stages.0.hud: 45 > 40', 'bad.stages.0.say.start', 'comps.1.label', 'unknown token(s) mystery', 'say.ambush1.text: 66 > 64', 'bad.war.title']) {
    assert.ok(found.includes(what), `caught ${what}:\n${found}`);
  }
  assert.equal(checkTemplate('story', { ...convoy, story: 2, pool: 'story', title: 'A Story Title That Is Thirty-Four' }).length, 0, 'story titles may run to 34');
});

// The hint's own words (hint.js HINT_TEXT): HUD verbs, default advice per station (30), timer labels (18) and
// marker labels (10), with the live tokens a hint fills at their longest.
test('hint defaults: verbs, advice 30, timer labels 18, marker labels 10 (30 §0, 1.11)', () => {
  const fill = { ...SHOW, ward: longest(['W'.repeat(30), NAME]).slice(0, 30) };
  for (const v of HINT_TEXT.verbs) assert.ok(/^[A-Z]{2,8}$/.test(v), v);
  assert.ok(HINT_TEXT.advice.length >= 20);
  for (const a of HINT_TEXT.advice) {
    assert.deepEqual(unknown(a, fill), [], a);
    // {ward} is the protected ship's plate: the advice stays inside 30 for plates up to 18
    const t = fillIn(a, { ...fill, ward: 'W'.repeat(18) });
    assert.ok(t.length <= 30, `${t.length}: ${t}`);
  }
  for (const l of HINT_TEXT.timers) assert.ok(l.length <= 18, l);
  for (const l of HINT_TEXT.markers) assert.ok(l.length <= 10, l);
  for (const [f, l] of Object.entries(BOSS_HELLO)) assert.ok(l.length <= 120 && !unknown(l, missionFill({ vars: {}, stages: [] })).length, f);
});

test('shared mission lines: HELLO, fail and ease lines, objective coaching (30 1.3, 1.6, 1.9)', () => {
  for (const f of FACTION_IDS) assert.ok(HELLO[f] && HELLO[f].length <= 30, f);
  for (const [k, s] of Object.entries(FAIL_LINES)) assert.ok(s.length <= 120 && !unknown(s, {}).length, k);
  for (const s of EASE_LINES) assert.ok(s.length <= 120, s);
  assert.ok(DONE_LINE.length <= 120 && !unknown(DONE_LINE, {}).length, DONE_LINE);
  for (const [k, e] of Object.entries(OBJ_TIPS)) {
    assert.ok(['helm', 'weapons', 'eng', 'all'].includes(e.role), k);
    assert.equal(measure(`OBJ_TIPS.${k}`, e.text, 'tip', e.role), null);
  }
  assert.equal(captainShort('Captain Fluffkins the Fearsome'), 'Fluffkins');
  assert.equal(captainShort('Baron von Crumbs'), 'Crumbs');
  assert.equal(captainShort('Mad Maggie Marmalade'), 'Maggie Marmalade');
});
