// Browser smoke scenarios per phase (90 10.7). Each phase's lead adds that phase's list.
// A scenario: { name, url (query string, '' = the title screen), size ('WxH'), pads (fake gamepads), steps }.
// Steps are shot.mjs steps, plus { check: 'js expression', label } which must evaluate to true,
// and { shot: 'file.png' } which is saved under tests/smoke/out/<phase>/.
import { readFileSync } from 'node:fs';

const FIXTURES = JSON.parse(readFileSync(new URL('../fixtures/v1-saves.json', import.meta.url), 'utf8'));
const V1 = FIXTURES['adventurers-s5-q6']; // a mid-campaign v1 save with upgrades to refund
const G = 'window.__game';

const P0 = [
  {
    name: 'title',
    url: '',
    steps: [
      { wait: 2500 },
      { check: "window.__game && window.__game.mode === 'lobby'", label: 'title screen is up' },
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
    steps: [
      { wait: 2000 },
      { eval: `(localStorage.setItem('galaxia-crew-save-v1', ${JSON.stringify(V1)}), setTimeout(() => location.reload(), 50), true)` },
      { wait: 3500 },
      { check: "!!localStorage.getItem('galaxia-crew-save-v2')", label: 'v2 key written' },
      { check: "JSON.parse(localStorage.getItem('galaxia-crew-save-v2')).v === 2", label: 'v2 save has v: 2' },
      { check: "localStorage.getItem('galaxia-crew-save-v1') === null", label: 'v1 key removed' },
      { check: "!!localStorage.getItem('galaxia-crew-save-v1-backup')", label: 'v1 backup kept' },
      { check: `!!${G}.lobby.save`, label: 'CONTINUE is offered' },
      { key: 'Space' }, // kb1 joins
      { wait: 400 },
      { shot: 'v1-title.png' },
      { key: 'Space' }, // CONTINUE (the first row)
      { wait: 2500 },
      { check: `${G}.mode === 'play' && ${G}.world.c.flags.migrated >= 1`, label: 'the migrated game starts' },
      { eval: `(() => { const w = ${G}.world; return { gold: w.c.gold, hull: w.c.hull, dialog: w.dialog && w.dialog.id, migrated: w.c.flags.migrated }; })()` },
      { check: `${G}.world.dialog && ${G}.world.dialog.id === 'welcome'`, label: 'the welcome node opens' },
      { shot: 'v1-welcome.png' },
    ],
  },
  {
    // Three fake pads press A on the title, then pad 0 launches.
    name: 'three-pads',
    url: '',
    pads: 3,
    steps: [
      { wait: 2000 },
      { pad: [0, 'a'] }, { wait: 300 },
      { pad: [1, 'a'] }, { wait: 300 },
      { pad: [2, 'a'] }, { wait: 400 },
      { check: `${G}.players.length === 3`, label: 'three pads joined' },
      { shot: 'three-pads-title.png' },
      { pad: [0, 'a'] }, { wait: 2500 },
      { check: `${G}.mode === 'play' && ${G}.players.length === 3`, label: 'launched with a crew of three' },
      { check: `${G}.players.map((p) => p.roles.join('+')).join(',') === 'helm,weapons,eng'`, label: 'one station each' },
      { check: "!!localStorage.getItem('galaxia-crew-save-v2')", label: 'the launch saved under the v2 key' },
      { stick: [0, 'l', 0, -1] }, { padDown: [0, 'rt'] }, { wait: 1500 }, { padUp: [0, 'rt'] }, { stick: [0, 'l', 0, 0] },
      { check: `Math.hypot(${G}.world.player.vx, ${G}.world.player.vy) > 5`, label: 'the helm flies the ship' },
      { shot: 'three-pads-play.png' },
    ],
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
    steps: [
      { wait: 4000 },
      { eval: `(${G}.world.player.warp = 100, true)` }, // what 33 s of charging would give
      { wait: 1500 },
      { check: `${G}.world.player.warp >= 100 && ${G}.world.t > 3`, label: 'warp is full' },
      { key: 'KeyT' }, { wait: 600 },
      { check: `${G}.warpOpen === true`, label: 'the warp map opens' },
      { shot: 'range-warpmap.png' },
      { key: 'KeyT' }, { wait: 400 },
      { check: `${G}.warpOpen === false && ${G}.mode === 'play'`, label: 'and closes' },
    ],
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

export const SCENARIOS = { p0: P0, p1: P1, p2: P2 };
