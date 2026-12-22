// Browser smoke scenarios per phase (90 10.7), updated to the v2 title and screens. `npm run smoke -- <phase>` runs one
// list; `npm run smoke -- all` runs every list once (deduplicated by name) and then tests/smoke/ui.mjs's Node stage (its
// browser scenarios are the p4 and p5 lists; p6 adds ui.mjs's P6: the other sizes of 70 8.10 and the range sweep).
// A scenario: { name, url (query string, '' = the title screen), size ('WxH'), pads (fake gamepads), steps }.
// Steps are shot.mjs steps, plus { check: 'js expression', label } which must evaluate to true,
// and { shot: 'file.png' } which is saved under tests/smoke/out/<phase>/.
// Waits are page-side polls ({ until } through ui.mjs's portable(): software-rendered frames are slow, so a fixed wait
// can miss a press or a launch); p4 and p5 are the wiring phase's runs from tests/smoke/ui.mjs.
// What is DRAWN is checked, not only the state behind it (ui.mjs hudCheck / screenCheck): the objective strip shows the
// hint's text and stage count, the objective has its marker in view or its edge arrow, the hail prompt shows exactly when
// a hail works, each dock panel carries its owner's seat tag, and every planet screen draws its header and content.
import { SCENARIOS as UI, P6 as UI6, portable, portableScenario, hudCheck } from './ui.mjs';

const G = 'window.__game';
const UIS = (name) => { const sc = UI.find((x) => x.name === name); if (!sc) throw new Error(`no ui.mjs scenario ${name}`); return portableScenario(sc); };
const HUD = (label, opts) => portable([hudCheck(label, opts)]);

const P0 = [
  {
    name: 'title',
    url: '',
    steps: portable([
      { until: `${G} && ${G}.mode === 'title' && !!${G}.titleNode`, timeout: 20000, label: 'the title screen and its station picker are up' },
      { wait: 1000 },
      { shot: 'title.png' },
    ]),
  },
  {
    name: 'auto3-60s',
    url: '?auto=3&seed=5',
    steps: [
      { wait: 60000 },
      { eval: 'Math.round(window.__game.world.c.time)' },
      // 60 s of wall time is 40+ s of sim on an idle machine; a loaded one (software WebGL) gets more time, not a fail
      ...portable([{ until: 'window.__game.world.c.time > 40', timeout: 120000, label: 'sim ran for over 40 s' }]),
      ...HUD('drawn: the objective strip, the way there, the hail rule and the three owner tags'),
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
    ...portable([{ until: `${G}.world.c.time > 40`, timeout: 120000, label: 'sim ran for over 40 s' }]),
    { check: `!!${G}.world.player.tech && !!${G}.world.player.tech.gun`, label: 'player ship has tech' },
    { check: `${G}.world.player.shFore + ${G}.world.player.shAft > 0`, label: 'shields are up (shFore + shAft > 0)' },
    ...HUD('drawn: the objective strip, the way there, the hail rule and the owner tags'),
    { shot: `${name}.png` },
  ],
});

const P1 = [
  ...P0,
  autoRun('auto1-pirates', '?auto=1&origin=pirates&seed=5'),
  autoRun('auto2-adventurers', '?auto=2&origin=adventurers&seed=7'),
  // A v1 save planted under the v1 key: the reload migrates it, writes v2, keeps the backup; CONTINUE starts it and the
  // welcome node opens (the same run as ui.mjs's).
  UIS('v1-migrate'),
  // Three pads join on the title, claim stations with their own controllers (P3 takes HELM, then P2 takes it), ready
  // up and launch into one shared view; the dock draws each panel's claimed owner (ui.mjs's title-3p-720).
  UIS('title-3p-720'),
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
    ...HUD('drawn: the objective strip or the no-mission line, the hail rule and the owner tag'),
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
      // sim time, not wall time: a loaded machine's software WebGL runs the bot slower
      ...portable([
        { until: `${G}.world.c === null && ${G}.world.t > 30`, timeout: 150000, label: 'the range ran for over 30 s with no campaign' },
        { until: `${G}.world.player.warp >= 100`, timeout: 60000, label: 'warp is full (the HUD asks warpBlocked every frame)' },
      ]),
      { check: `${G}.errors.length === 0 && ${G}.hud.errors.length === 0`, label: 'no main or HUD errors with no campaign' },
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

// A mission template flown by the bot (?scenario=tpl): the mission is held, and the HUD draws its objective, stage
// count and the way there at three moments (a quick bot finishes the template and takes the next job from a board, so
// the later looks may be of that one); at the end the template was finished or is still held. extra: more checks after
// the first look.
const tplRun = (tpl, extra = [], secs = 60) => ({
  name: `tpl-${tpl.replace(/_/g, '-')}`,
  url: `?scenario=tpl&tpl=${tpl}&auto=1&seed=5`,
  steps: [
    ...portable([{ until: `${G}.mode === 'play' && !!(${G}.world.c && ${G}.world.c.mission && ${G}.world.c.mission.tpl === '${tpl}')`, timeout: 30000, label: `${tpl} is held` }]),
    ...HUD(`drawn (${tpl}, first look): the strip shows the hint and its stage count, the objective has its marker or edge arrow`, { mission: true }),
    ...extra,
    { wait: secs * 500 },
    ...HUD(`drawn (${tpl} or the next job, half way): the strip, the stage count and the way there`),
    { wait: secs * 500 },
    { eval: `(() => { const m = ${G}.world.c.mission, h = m && m.rt && m.rt.hint; return { tpl: m && m.tpl, stage: m && m.stage, state: m && m.rt.state, verb: h && h.verb, text: h && h.text, done: ${G}.world.c.missionsDone, missionDone: ${G}.stats.events.missionDone || 0 }; })()` },
    { check: `(${G}.stats.events.missionDone || 0) >= 1 || (${G}.world.c.mission && ${G}.world.c.mission.tpl === '${tpl}')`, label: `${tpl} was finished by the bot or is still held` },
    ...HUD(`drawn (${tpl} or the next job, at the end): the strip, the stage count and the way there`),
    { shot: `tpl-${tpl}.png` },
  ],
});

const P3 = [
  {
    name: 'auto3-campaign',
    url: '?auto=3&speed=4&seed=5',
    steps: [
      { wait: 300000 },
      { eval: CAMP },
      ...HUD('drawn (5 minutes in): the strip, the way there, the hail rule and the three owner tags'),
      { shot: 'auto3-campaign-5min.png' },
      { wait: 300000 },
      { eval: CAMP },
      ...HUD('drawn (10 minutes in): the strip, the way there, the hail rule and the three owner tags'),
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
      ...HUD('drawn: the stealth stage on the strip with its stage count and the way there'),
      { shot: 'tpl-men-quiet.png' },
    ],
  },
  // gates (markers and a count), an escort (protected ships and their arrows), a scan with points
  tplRun('c_patrol'),
  tplRun('c_convoy'),
  tplRun('men_survey'),
];

// p4 (90 10.7): the title with 1 to 3 pads at both sizes (claims, launch, drawn owner tags), the autopilot runs (ppu
// 0.5 to 1.6, D44 ship size, draw calls, overlaps, drawn HUD), the other HUD sizes, ship size, the finale's draw calls,
// and the galleries (hulls under their caps, grey reads 128 +- 2). p5: p4 plus the scripted walks (the three-pad walk
// from the title to the oath, every planet screen with its content, swap routes, pause and warp map, the warp map over
// hostiles, the flows) and the v1 save.
const P4_RUN = /^(title-|auto|hud-|ship-size|finale-|cam-pump|gallery-)/;
const P4 = UI.filter((sc) => P4_RUN.test(sc.name)).map(portableScenario);
const P5 = [...P4, ...UI.filter((sc) => !P4_RUN.test(sc.name)).map(portableScenario)];
// p6 (90 10.7: p5 at every size of 70 8.10): p5 (1280 x 720 and 1920 x 1080), then the three-pad title, the autopilot,
// every planet screen, the swap routes, pause and warp map and the three-pad walk at 2560 x 1080 and 1024 x 768, and the
// firing range with all 17 tech items (each one's event and sound) (ui.mjs P6).
const P6 = [...P5, ...UI6.map(portableScenario)];

// 3d (91): only 3D mode's runs, which p5 has too.
const P3D = P5.filter((sc) => sc.name.startsWith('3d-'));

export const SCENARIOS = { p0: P0, p1: P1, p2: P2, p3: P3, p4: P4, p5: P5, p6: P6, '3d': P3D };

// `all`: every list, each scenario once (the lists include the earlier phases'; the first copy of a name wins).
export function allScenarios() {
  const seen = new Set(), out = [];
  for (const list of Object.values(SCENARIOS)) for (const sc of list) if (!seen.has(sc.name)) { seen.add(sc.name); out.push(sc); }
  return out;
}
