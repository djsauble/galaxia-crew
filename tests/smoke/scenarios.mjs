// Browser smoke scenarios per phase (90 10.7). Each phase's lead adds that phase's list.
// A scenario: { name, url (query string, '' = the title screen), size ('WxH'), pads (fake gamepads), steps }.
// Steps are shot.mjs steps, plus { check: 'js expression', label } which must evaluate to true,
// and { shot: 'file.png' } which is saved under tests/smoke/out/<phase>/.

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

export const SCENARIOS = { p0: P0 };
