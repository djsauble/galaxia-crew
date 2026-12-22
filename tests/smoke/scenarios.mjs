// Browser smoke scenarios per phase (90 10.7). Each phase's lead adds that phase's list.
// A scenario: { name, url (query string, '' = the title screen), size ('WxH'), pads (fake gamepads), steps }.
// Steps are shot.mjs steps, plus { check: 'js expression', label } which must evaluate to true,
// and { shot: 'file.png' } which is saved under tests/smoke/out/<phase>/.
// Waits are page-side polls ({ until } through ui.mjs's portable(): software-rendered frames are slow, so a fixed wait
// can miss a press or a launch); p4 and p5 are the wiring phase's runs from tests/smoke/ui.mjs.
import { readFileSync } from 'node:fs';
import { SCENARIOS as UI, portable, portableScenario } from './ui.mjs';

const FIXTURES = JSON.parse(readFileSync(new URL('../fixtures/v1-saves.json', import.meta.url), 'utf8'));
const V1 = FIXTURES['adventurers-s5-q6']; // a mid-campaign v1 save with upgrades to refund
const G = 'window.__game';

const P0 = [
  {
    name: 'title',
    url: '',
    steps: [
      { wait: 2500 },
      { check: "window.__game && window.__game.mode === 'title'", label: 'title screen is up' },
      { shot: 'title.png' },
    ],
  },
  {
    name: 'auto3',
    url: '?auto=3&seed=5',
    steps: [
      { wait: 60000 },
      { eval: 'Math.round(window.__game.world.c.time)' },
      { check: 'window.__game.world.c.time > 40', label: 'sim ran for over 40 s' },
      { shot: 'auto3.png' },
    ],
  },
];

// An ?auto run for 60 s: the crew's ship carries v2 tech and has shields up (90 10.7 p1).
const autoRun = (name, url) => ({
  name,
  url,
  steps: [
    { wait: 60000 },
    { eval: `(() => { const s = ${G}.world.player; return { t: Math.round(${G}.world.c.time), hull: s.hullId, tech: s.tech, fore: Math.round(s.shFore), aft: Math.round(s.shAft), events: ${G}.stats.events.shot || 0 }; })()` },
    { check: `${G}.world.c.time > 40`, label: 'sim ran for over 40 s' },
    { check: `!!${G}.world.player.tech && !!${G}.world.player.tech.gun`, label: 'player ship has tech' },
    { check: `${G}.world.player.shFore + ${G}.world.player.shAft > 0`, label: 'shields are up (shFore + shAft > 0)' },
    { shot: `${name}.png` },
  ],
});

const P1 = [
  ...P0,
  autoRun('auto1-pirates', '?auto=1&origin=pirates&seed=5'),
  autoRun('auto2-adventurers', '?auto=2&origin=adventurers&seed=7'),
  {
    // A v1 save planted under the v1 key; the reload's readSave migrates it, writes v2 and keeps the backup.
    name: 'v1-migrate',
    url: '',
    steps: portable([
      { until: `${G} && ${G}.mode === 'title'`, label: 'the title is up' },
      { eval: `(localStorage.setItem('galaxia-crew-save-v1', ${JSON.stringify(V1)}), setTimeout(() => location.reload(), 50), true)` },
      { wait: 1500 },
      { until: `window.__game && ${G}.mode === 'title' && !!${G}.titleNode`, timeout: 20000, label: 'the title after the reload' },
      { check: "!!localStorage.getItem('galaxia-crew-save-v2')", label: 'v2 key written' },
      { check: "JSON.parse(localStorage.getItem('galaxia-crew-save-v2')).v === 2", label: 'v2 save has v: 2' },
      { check: "localStorage.getItem('galaxia-crew-save-v1') === null", label: 'v1 key removed' },
      { check: "!!localStorage.getItem('galaxia-crew-save-v1-backup')", label: 'v1 backup kept' },
      { check: `!!${G}.lobby.save`, label: 'CONTINUE is offered' },
      { keyTap: 'Space' }, { until: `${G}.players.length === 1`, label: 'kb1 joins' },
      { shot: 'v1-title.png' },
      { keyTap: 'Space' }, // ready: the crew of one launches on CONTINUE (the first row)
      { until: `${G}.mode === 'play' && ${G}.world.c.flags.migrated >= 1`, timeout: 20000, label: 'the migrated game starts' },
      { eval: `(() => { const w = ${G}.world; return { gold: w.c.gold, hull: w.c.hull, dialog: w.dialog && w.dialog.id, migrated: w.c.flags.migrated }; })()` },
      { until: `${G}.world.dialog && ${G}.world.dialog.id === 'welcome'`, timeout: 20000, label: 'the welcome node opens' },
      { shot: 'v1-welcome.png' },
    ]),
  },
  {
    // Three fake pads press A on the title to join, then A again to ready; everyone ready launches.
    name: 'three-pads',
    url: '',
    pads: 3,
    steps: portable([
      { until: `${G} && ${G}.mode === 'title' && !!${G}.titleNode`, label: 'the title is up' },
      { padTap: [0, 'a'] }, { until: `${G}.players.length === 1`, label: 'pad 0 joins' },
      { padTap: [1, 'a'] }, { until: `${G}.players.length === 2`, label: 'pad 1 joins' },
      { padTap: [2, 'a'] }, { until: `${G}.players.length === 3`, label: 'three pads joined' },
      { shot: 'three-pads-title.png' },
      { padTap: [0, 'a'] }, { padTap: [1, 'a'] }, { padTap: [2, 'a'] },
      { until: `${G}.mode === 'play' && ${G}.players.length === 3`, timeout: 20000, label: 'launched with a crew of three' },
      { check: `${G}.players.map((p) => p.roles.join('+')).join(',') === 'helm,weapons,eng'`, label: 'one station each' },
      { check: "!!localStorage.getItem('galaxia-crew-save-v2')", label: 'the launch saved under the v2 key' },
      { until: `${G}.roleCardsT <= 0`, timeout: 20000, label: 'the role cards end' },
      { stick: [0, 'l', 0, -1] }, { padDown: [0, 'rt'] },
      { until: `Math.hypot(${G}.world.player.vx, ${G}.world.player.vy) > 5`, timeout: 10000, label: 'the helm flies the ship' },
      { padUp: [0, 'rt'] }, { stick: [0, 'l', 0, 0] },
      { shot: 'three-pads-play.png' },
    ]),
  },
];

// A scenario fight for 90 s with the bot crew (90 10.7 p2). Each fight must see the crew's heavy; the gadget and
// the maneuver are counted over both fights. The bot presses them on the 10 11.2 triggers only (an arc under 20%
// while hit, a rocket, a bubble or a well close by), and the level 6 men raid is over before any of those happens
// until enemy tech (2C) and the balance pass (3b) land. The finale reliably shows all three.
const MINE = `(() => { const m = ${G}.stats.mine; return { t: Math.round(${G}.world.t), heavy: m.heavy || 0, gadget: m.gadget || 0, maneuver: m.maneuver || 0, shot: m.shot || 0, hit: m.hit || 0, alive: ${G}.world.player.alive }; })()`;
const fight = (name, url, last) => ({
  name,
  url,
  steps: [
    { wait: 45000 },
    { shot: `${name}-45s.png` },
    { wait: 45000 },
    { keep: name, eval: MINE },
    { check: `(${G}.stats.mine.heavy || 0) > 0`, label: 'the crew fired its heavy' },
    { shot: `${name}.png` },
    ...(last ? [
      { after: (k) => k['raid-men-l6'].gadget + k['finale-cls1'].gadget > 0, label: 'the crew used its gadget (both fights)' },
      { after: (k) => k['raid-men-l6'].maneuver + k['finale-cls1'].maneuver > 0, label: 'the crew used its maneuver (both fights)' },
    ] : []),
  ],
});

const P2 = [
  ...P1,
  fight('raid-men-l6', '?scenario=raid&level=6&kit=men&auto=1&seed=5'),
  fight('finale-cls1', '?scenario=finale&cls=1&auto=1&seed=5', true),
  {
    // The firing range has no campaign (w.c null): the bot flies it, and the HUD and warp map cope once warp is full.
    name: 'range-auto',
    url: '?scenario=range&item=swarm&mk=3&auto=1&seed=5',
    steps: [
      { wait: 40000 },
      { eval: `(() => { const w = ${G}.world; return { t: Math.round(w.t), warp: Math.round(w.player.warp), heavy: ${G}.stats.mine.heavy || 0, c: w.c }; })()` },
      { check: `${G}.world.c === null && ${G}.world.t > 30`, label: 'the range ran for over 30 s with no campaign' },
      { check: `${G}.world.player.warp >= 100`, label: 'warp is full (the HUD asks warpBlocked every frame)' },
      { shot: 'range-auto.png' },
    ],
  },
  {
    // The same range with a keyboard captain: the warp map opens on T and refuses with a reason.
    name: 'range-warpmap',
    url: '?scenario=range&item=storm&mk=1&seed=5',
    steps: portable([
      { until: `${G}.mode === 'play' && ${G}.world.t > 3`, timeout: 30000, label: 'the range runs' },
      { eval: `(${G}.world.player.warp = 100, true)` }, // what 33 s of charging would give
      { until: `${G}.world.player.warp >= 100`, label: 'warp is full' },
      { keyTap: 'KeyT' }, { until: `${G}.warpOpen === true`, label: 'the warp map opens' },
      { wait: 600 }, { check: `${G}.warpOpen === true`, label: 'and stays open with hostiles close (70 6.6)' },
      { shot: 'range-warpmap.png' },
      { keyTap: 'KeyT' }, { until: `${G}.warpOpen === false && ${G}.mode === 'play'`, label: 'and closes' },
    ]),
  },
  {
    // An origin the game does not know falls back instead of stopping the page before it starts.
    name: 'scenario-bad-origin',
    url: '?scenario=raid&origin=Pirates&seed=5',
    steps: [
      { wait: 3000 },
      { check: `${G}.mode === 'play' && ${G}.world.c.origin === 'adventurers'`, label: 'the scenario starts' },
    ],
  },
];

// Phase 3 (90 10.7): the autopilot plays the campaign through the mission framework and the planet menus, and a
// stealth template's hint reaches SNEAK. Page-side watchers record what happens between the coarse waits.
const WATCH_SNEAK = `(window.__smk = { verbs: {} }, setInterval(() => { const m = ${G}.world.c && ${G}.world.c.mission, h = m && m.rt && m.rt.hint; if (h && h.verb) window.__smk.verbs[h.verb] = (window.__smk.verbs[h.verb] || 0) + 1; }, 100), true)`;
const CAMP = `(() => { const w = ${G}.world, c = w.c, e = ${G}.stats.events; return { t: Math.round(c.time), done: c.missionsDone, won: c.won, ally: c.ally, chapter: c.story && c.story.chapter, missionDone: e.missionDone || 0, dock: e.dock || 0, gold: c.gold, hull: c.hull, mission: c.mission && c.mission.tpl, dialog: w.dialog && w.dialog.id, forced: ${G}.bot && ${G}.bot.forced }; })()`;

const P3 = [
  {
    name: 'auto3-campaign',
    url: '?auto=3&speed=4&seed=5',
    steps: [
      { wait: 300000 },
      { eval: CAMP },
      { shot: 'auto3-campaign-5min.png' },
      { wait: 300000 },
      { eval: CAMP },
      { check: `${G}.mode === 'play' && ${G}.world.c.time > 600`, label: 'the campaign ran for over 10 sim minutes' },
      { check: `${G}.world.c.missionsDone >= 2 && (${G}.stats.events.missionDone || 0) >= 2`, label: 'at least two missions completed' },
      { check: `(${G}.stats.events.dock || 0) >= 2 && ${G}.world.c.visitsTotal >= 2`, label: 'the autopilot reached a planet menu and left it again' },
      { check: `${G}.bot && ${G}.bot.forced === 0`, label: 'no dialog had to be forced shut' },
      { shot: 'auto3-campaign.png' },
    ],
  },
  {
    name: 'tpl-men-quiet',
    url: '?scenario=tpl&tpl=men_quiet&auto=1&seed=5',
    steps: [
      { wait: 1500 },
      { eval: WATCH_SNEAK },
      { check: `!!(${G}.world.c && ${G}.world.c.mission && ${G}.world.c.mission.tpl === 'men_quiet')`, label: 'men_quiet is held' },
      { wait: 60000 },
      { eval: `(() => { const m = ${G}.world.c.mission; return { verbs: window.__smk.verbs, stage: m && m.stage, state: m && m.rt && m.rt.state, alarm: m && m.alarm }; })()` },
      { check: '(window.__smk.verbs.SNEAK || 0) > 0', label: 'the hint shows SNEAK' },
      { shot: 'tpl-men-quiet.png' },
    ],
  },
];

// p4 (90 10.7): the title with 1 to 3 pads at both sizes, the autopilot runs, the other HUD sizes, ship size, the
// finale's draw calls and the galleries. p5: p4 plus the scripted walks (planet screens, swap routes, pause and warp
// map, the warp map over hostiles, the flows) and the v1 save.
const P4_RUN = /^(title-|auto|hud-|ship-size|finale-|gallery-)/;
const P4 = UI.filter((sc) => P4_RUN.test(sc.name)).map(portableScenario);
const P5 = [...P4, ...UI.filter((sc) => !P4_RUN.test(sc.name)).map(portableScenario)];

export const SCENARIOS = { p0: P0, p1: P1, p2: P2, p3: P3, p4: P4, p5: P5 };
