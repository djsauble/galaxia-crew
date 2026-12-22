// Sound recipes: every one-shot sound and loop of 60 8.2 to 8.6, plus every v1 sound, all synthesised.
// Pure data and pure functions: no WebAudio, no DOM. engine.js (GameAudio) plays them.
//
// Exports
//   RECIPES[name](T, N, S, a)   One function per one-shot. It only calls the three helpers the engine binds
//                               for this call (60 8.1), all on the effects bus, times in seconds after now:
//       T(freq, dur, wave, gain, opts, delay)            -> engine._tone   opts: { slide, lp, hp, sweep, a, send, rev, vib: [Hz, cents] }
//       N(dur, gain, filter, freq, q, sweepTo, delay)    -> engine._noiseHit
//       S(dur, gain, filter, f0, f1, delay)              -> engine._swell (noise that swells 0 -> gain, filter f0 -> f1)
//     The engine scales every gain by `vol` and every frequency (freq, slide, lp, hp, sweep, filter Hz) by
//     `pitch`, and routes through the pan node. `a` is an optional plain object with the event's numbers
//     (`n`, `prog`, `secs`, `dur`, `what`, `st`, `mk`, `faction`, `planet`, `skin`, `i`); every recipe has
//     defaults, so `a` may be undefined or null. The caller (router) passes it as sfx(name, vol, pitch, pan, a).
//   GAPS[name]        Minimum seconds between two plays of one name (engine default 0.05, as v1).
//   LOW_PRIORITY      Set of names the voice cap may skip above 28 live voices (impacts, pings, tinkles).
//   LOOPS[name]       Plain data for the loops the engine builds (once, on first use), resting at gain 0.
//                     A loop is a list of layers summed into its on/off gain (setLoop level 0 to 1):
//                     { wave: 'sine'|'square'|'sawtooth'|'triangle'|'noise', f: Hz (oscillators), g: gain at level 1,
//                       filter?: [type, Hz, Q], trem?: [Hz, depth] (own gain stage ahead of the on/off gain),
//                       vib?: [Hz, cents] }. setLoop's pitch multiplies every f and filter Hz.
//   LOOP_NAMES        The seven loops: beam, flame, well, burner, aegis, sizzle, buzz.
//   SFX_GROUPS        { title: [names] } in spec order, for the sound test page (dev/audio.html).
//   SFX_NAMES         Every recipe name (the groups flattened).
//   SFX_ARGS          { name: [a, ...] } sample `a` objects for sounds that change with their event (the sound test plays each).
//   voice(T, faction, freq, dur, gain, delay)   One note in a faction's voice (60 8.1).
//   playRecipe(name, T, N, S, a, vol, pitch, delay)   Run a recipe through rescaled helpers (recipes made of recipes).
// Per frame: nothing. Recipes keep no state except plasma's shot counter (the three-note tune when `a.n` is absent).
//
// Notes for the router (60 8): `detected` already includes v1 `alarm`; `pickup` with `skin: 'gold'` adds v1
// `coin`; `incoming` and `convoySafe` end with v1 `warp`; `gate` adds `stageDone` when `n >= of`; `swarm`,
// `swarmLock` and `stormJump` play their whole run from one call (`a.n` = rockets, targets or links).
// Additions beyond the tables, for events 90 §6 routes to audio: `sub`, `pick` (ui), `lockWarnOff`,
// `garnish` ({faction}), `hailVoice` ({planet}), `notReady`, `tipDone`, `yield`, `confetti`, `respawn`.

const SI = 'sine', SQ = 'square', SW = 'sawtooth', TR = 'triangle';
const LP = 'lowpass', HP = 'highpass', BP = 'bandpass';
const rr = (lo, hi) => lo + Math.random() * (hi - lo); // audio is not sim: a little variety per play
const cl = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const ci = (v, lo, hi) => cl(Math.round(v) || 0, lo, hi); // an integer in [lo, hi]
const C8 = 2 ** (8 / 1200); // 8 cents

const SWARM = [700, 790, 940, 1050, 1250, 1400, 1570, 1760];
const READY = { maneuver: [523, 784], heavy: [659, 988], gadget: [784, 1175] };
const CLAIM = { helm: 523, weapons: 659, eng: 784 };
let shotN = 0;

// One note in a faction's voice (60 8.1): men blip, plush music box, fantasy flute, pirates squeezebox.
export function voice(T, faction, f, dur, g, dt = 0) {
  switch (faction) {
    case 'men': T(f, dur, SQ, g, { lp: 3800, send: 0.5 }, dt); break;
    case 'plush': T(f, dur, SI, g, { rev: 0.5 }, dt); T(f * 4, dur, SI, g * 0.15, { rev: 0.5 }, dt); break;
    case 'fantasy': T(f, Math.max(dur, 0.12), SI, g, { a: 0.06, vib: [5, 25], rev: 0.6 }, dt); break;
    case 'pirates': T(f * C8, dur, SQ, g * 0.6, { lp: 1500 }, dt); T(f / C8, dur, SQ, g * 0.6, { lp: 1500 }, dt); break;
    default: T(f, dur, TR, g, { rev: 0.3 }, dt);
  }
}

const scaleOpts = (o, p) => {
  if (!o || p === 1) return o;
  const r = { ...o };
  if (o.slide) r.slide = o.slide * p;
  if (o.lp) r.lp = o.lp * p;
  if (o.hp) r.hp = o.hp * p;
  if (o.sweep) r.sweep = o.sweep * p;
  return r;
};

// Runs RECIPES[name] with its gains × vol, frequencies × pitch and everything `delay` seconds later.
export function playRecipe(name, T, N, S, a, vol = 1, pitch = 1, delay = 0) {
  const r = RECIPES[name];
  if (!r) return false;
  if (vol === 1 && pitch === 1 && !delay) { r(T, N, S, a); return true; }
  r((f, dur, w, g, o, dt = 0) => T(f * pitch, dur, w, g * vol, scaleOpts(o, pitch), dt + delay),
    (dur, g, ty, f, q, sw, dt = 0) => N(dur, g * vol, ty, f * pitch, q, sw && sw * pitch, dt + delay),
    (dur, g, ty, f0, f1, dt = 0) => S(dur, g * vol, ty, f0 * pitch, f1 * pitch, dt + delay), a);
  return true;
}

const kick = (T, g, dt) => T(150, 0.22, SI, g, { slide: 40 }, dt); // v1 _kick

const HAIL = {
  whiskeron: (T) => { T(700, 0.12, SI, 0.12, { slide: 1000, vib: [9, 40] }); T(1000, 0.18, SI, 0.12, { slide: 600, vib: [9, 40] }, 0.12); },
  vulpina: (T) => { T(900, 0.06, SW, 0.07, { slide: 1400, lp: 3000 }); T(900, 0.06, SW, 0.07, { slide: 1400, lp: 3000 }, 0.11); },
  hopperion: (T) => { T(1500, 0.05, SI, 0.10, { slide: 1900 }); T(100, 0.08, SI, 0.25, { slide: 60 }, 0.08); },
  bambu: (T) => { T(180, 0.16, TR, 0.14, { lp: 600 }); T(200, 0.22, TR, 0.14, { lp: 600 }, 0.2); },
  grizzelda: (T) => T(90, 0.35, SW, 0.14, { slide: 70, lp: 400, vib: [18, 80] }),
  quillhaven: (T) => { T(420, 0.18, SI, 0.12, { a: 0.04 }); T(420, 0.18, SI, 0.12, { a: 0.04 }, 0.26); },
  scallywag: (T) => { for (let k = 0; k < 5; k++) T(rr(1200, 1600), 0.03, SQ, 0.05, { lp: 3500 }, 0.045 * k); },
};

const GARNISH = {
  men: (T) => { T(2400, 0.08, SW, 0.05, { slide: 600, lp: 5000 }); T(2400, 0.08, SW, 0.05, { slide: 600, lp: 5000 }, 0.06); },
  plush: (T, N) => { T(1300, 0.09, SI, 0.10, { slide: 2000 }); N(0.2, 0.12, LP, 900); },
  fantasy: (T, N) => { N(0.06, 0.2, BP, 1400, 2); T(1568, 0.3, SI, 0.05, { rev: 0.6 }); },
  pirates: (T) => { for (let k = 0; k < 5; k++) T(rr(2600, 3800), 0.05, SQ, 0.03, { lp: 6000 }, 0.05 * k); },
};

export const RECIPES = {
  // ---------------------------------------------------------------- 8.2 main guns and heavy weapons
  plasma: (T, N, S, a) => { const n = ci(a?.n ?? (shotN = (shotN + 1) % 3), 0, 1e9); T(880 + 55 * (n % 3), 0.12, SW, 0.14, { slide: 220, lp: 3000 }); N(0.02, 0.08, HP, 5000); },
  eplasma: (T) => T(520, 0.12, SQ, 0.04, { slide: 160, lp: 1800 }),
  disintOn: (T) => T(1800, 0.09, SI, 0.10, { slide: 440 }),
  disintHit: (T, N) => N(0.08, 0.06, BP, 4200, 3),
  disintOff: (T) => T(440, 0.06, TR, 0.06, { slide: 180 }),
  bubble: (T) => { T(260, 0.14, SI, 0.20, { slide: 620 }); T(520, 0.08, SI, 0.08, { slide: 900 }, 0.03); },
  bubbleSoak: (T) => T(700, 0.05, TR, 0.08, { slide: 500 }),
  bubblePop: (T, N) => { T(900, 0.05, SI, 0.16, { slide: 300 }); N(0.03, 0.12, HP, 3000); },
  bubbleTrap: (T) => { T(180, 0.25, SI, 0.25, { slide: 90, vib: [14, 60] }); T(360, 0.20, SI, 0.08, { slide: 240 }); },
  storm: (T, N) => { N(0.09, 0.30, HP, 2600, 0.7); T(1900, 0.10, SW, 0.07, { slide: 300, lp: 5000 }); T(95, 0.18, SQ, 0.10, { slide: 50, lp: 500 }); },
  stormJump: (T, N, S, a) => { // one hop (`a.i`) or every hop of an `a.n`-link chain, 0.05 s apart, each a little lower
    const hop = (i, dt) => { T(1400 - 180 * i, 0.05, SQ, 0.05, { lp: 4000 }, dt); N(0.04, 0.12, HP, 4000, 1, undefined, dt); };
    if (a?.i) hop(ci(a.i, 1, 5), 0);
    else for (let i = 1; i < ci(a?.n ?? 4, 2, 6); i++) hop(i, 0.05 * i);
  },
  thunder: (T, N) => N(0.5, 0.12, LP, 300, 0.7, 80),
  stormFizz: (T, N) => N(0.12, 0.12, HP, 3000),
  scrap: (T, N) => { // Ka-CHUNK
    N(0.22, 0.6, LP, 2400, 0.8, 200); T(120, 0.16, SQ, 0.22, { slide: 45, lp: 700 });
    for (let k = 0; k < 3; k++) T(rr(2200, 3700), 0.05, TR, 0.04, {}, 0.03 + 0.03 * k);
    T(240, 0.03, SQ, 0.06, { lp: 1200 }, 0.20); T(180, 0.04, SQ, 0.06, { lp: 1000 }, 0.27);
  },
  scrapHit: (T) => T(rr(1500, 2400), 0.06, TR, 0.05, { slide: 900 }),
  torpedo: (T, N, S) => { T(70, 0.5, SI, 0.40, { slide: 38 }); S(0.4, 0.12, BP, 300, 1800); },
  wellGulp: (T) => T(300, 0.08, SI, 0.08, { slide: 90 }),
  implode: (T, N) => { // a deep FWOOMP (the router ducks fx 0.25 s before)
    T(2400, 0.25, SI, 0.18, { slide: 60 }); N(0.5, 0.7, LP, 3000, 0.7, 60, 0.02); T(45, 0.7, SI, 0.6, { slide: 28 }, 0.02);
    for (let k = 0; k < 4; k++) T(rr(1800, 3200), 0.3, SI, 0.03, { rev: 0.8 }, 0.2 + 0.07 * k);
  },
  swarm: (T, N, S, a) => { // a giggly rising run, one kazoo note per rocket
    const n = ci(a?.n ?? 6, 1, 8);
    for (let k = 0; k < n; k++) {
      const f = SWARM[k];
      N(0.12, 0.14, BP, 1200, 2, 3600, 0.05 * k);
      T(f, 0.10, SW, 0.05, { slide: 1.8 * f, lp: 2200, vib: [30, 40] }, 0.05 * k);
    }
  },
  swarmLock: (T, N, S, a) => { const n = ci(a?.n ?? 3, 1, 8); for (let k = 0; k < n; k++) T(1568, 0.05, SI, 0.06, {}, 0.06 * k); },
  swarmHit: (T, N) => { N(0.14, 0.25, LP, 1800, 0.7, 300); T(1100, 0.07, SI, 0.10, { slide: 1700 }); T(1700, 0.05, SI, 0.06, { slide: 1200 }, 0.07); },
  swarmMiss: (T) => T(900, 0.12, SI, 0.05, { slide: 500 }),
  lockWarn: (T) => { T(1245, 0.05, SQ, 0.07, { lp: 3000 }); T(1245, 0.05, SQ, 0.07, { lp: 3000 }, 0.09); },
  lockWarnOff: (T) => T(660, 0.08, TR, 0.06),
  dragonOn: (T, N) => { N(0.25, 0.3, BP, 500, 0.8, 1800); T(62, 0.3, SW, 0.12, { lp: 300 }); },
  ignite: (T, N) => N(0.2, 0.2, BP, 900, 1, 2400),
  kegDrop: (T) => { T(180, 0.07, SQ, 0.12, { slide: 90, lp: 800 }); T(1300, 0.04, TR, 0.05, {}, 0.06); },
  kegArm: (T, N) => { T(1000, 0.04, SQ, 0.05, { lp: 3000 }); N(0.4, 0.05, HP, 5000); },
  kegBoom: (T, N) => { N(0.6, 0.7, LP, 1100, 0.8, 70); T(75, 0.5, SI, 0.55, { slide: 30 }); N(0.25, 0.2, BP, 2600, 1); },
  kegFizzle: (T, N) => { N(0.25, 0.08, HP, 2500, 1, 600); T(300, 0.15, SI, 0.05, { slide: 150 }); },

  // ---------------------------------------------------------------- 8.3 gadgets, maneuvers and telegraphs
  overcharge: (T) => { T(220, 0.5, SW, 0.12, { slide: 1760, lp: 4000, sweep: 2000 }); T(1320, 0.35, SI, 0.10, { rev: 0.5 }, 0.30); T(1980, 0.5, SI, 0.08, { rev: 0.6 }, 0.38); },
  overchargeEnd: (T) => T(990, 0.2, SI, 0.07, { slide: 440 }),
  patchup: (T) => { // a zipper, then a music-box chime
    for (let k = 0; k < 10; k++) T(600 + 70 * k, 0.025, SQ, 0.04, { lp: 3000 }, 0.025 * k);
    [1568, 2093, 2637].forEach((f, i) => voice(T, 'plush', f, 0.12, 0.07, 0.28 + 0.09 * i));
  },
  stitch: (T) => { T(1175, 0.04, TR, 0.06); T(1568, 0.05, TR, 0.06, {}, 0.05); },
  healTick: (T) => T(1319, 0.08, SI, 0.04, { rev: 0.3 }),
  patchupEnd: (T) => { T(1568, 0.10, TR, 0.08); T(2093, 0.25, TR, 0.08, { rev: 0.4 }, 0.09); },
  brace: (T, N) => { // an anvil
    N(0.08, 0.5, BP, 1800, 1.2); T(196, 0.5, TR, 0.25, { slide: 185 });
    T(1245, 0.6, SI, 0.07, { rev: 0.5 }); T(1870, 0.5, SI, 0.04, { rev: 0.5 }); T(65, 0.3, SI, 0.40, { slide: 40 });
  },
  clang: (T, N) => { T(392, 0.25, TR, 0.16, { slide: 370 }); T(2217, 0.2, SI, 0.05); N(0.04, 0.2, BP, 2500, 2); },
  braceEnd: (T, N) => { T(300, 0.2, SQ, 0.08, { slide: 110, lp: 900 }); N(0.2, 0.10, HP, 3000); },
  smokescreen: (T, N) => { // slide whistle, thump, hiss, glints
    T(500, 0.18, SI, 0.12, { slide: 1800 }); T(110, 0.2, SI, 0.30, { slide: 50 }, 0.1); N(1.2, 0.22, BP, 2500, 0.6, 700, 0.1);
    for (let k = 0; k < 3; k++) T(rr(2600, 3600), 0.12, SI, 0.03, { rev: 0.7 }, 0.3 + 0.15 * k);
  },
  decoyHit: (T, N) => { N(0.1, 0.15, LP, 900); T(500, 0.1, SI, 0.08, { slide: 250 }); },
  blink: (T, N) => { // vwip-POP
    T(900, 0.09, SQ, 0.10, { slide: 3600, lp: 6000 }); N(0.06, 0.2, HP, 5000);
    T(3200, 0.12, SQ, 0.10, { slide: 700, lp: 6000 }, 0.07); N(0.04, 0.25, LP, 1500, 1, undefined, 0.07);
    T(110, 0.12, SI, 0.20, { slide: 60 }, 0.07); T(1318, 0.25, SI, 0.08, { rev: 0.5 }, 0.17);
  },
  blinkNo: (T) => { T(900, 0.08, SQ, 0.06, { slide: 1400, lp: 4000 }); T(700, 0.10, SQ, 0.06, { slide: 400 }, 0.08); },
  boing: (T, N) => { // BOI-OI-OING
    T(160, 0.09, SI, 0.30, { slide: 640 });
    T(640, 0.5, SI, 0.22, { slide: 220, vib: [11, 300] }, 0.09); T(320, 0.4, TR, 0.10, { slide: 110, vib: [11, 300] }, 0.09);
    N(0.2, 0.15, LP, 600, 0.8, 150, 0.09);
  },
  ramStart: (T, N) => { T(110, 0.7, SW, 0.18, { slide: 700, lp: 1800 }); N(0.7, 0.2, BP, 400, 1, 3000); T(2400, 0.3, TR, 0.06, { slide: 3600, rev: 0.3 }); },
  ram: (T, N) => {
    N(0.5, 0.7, LP, 900, 0.8, 120); T(70, 0.4, SW, 0.3, { slide: 35, lp: 400 });
    N(0.05, 0.5, BP, 2200, 1.5); T(55, 0.6, SI, 0.5, { slide: 28 });
    for (let k = 0; k < 4; k++) T(rr(1800, 3000), 0.05, TR, 0.03, {}, 0.1 + 0.05 * k);
  },
  ramFizzle: (T) => T(500, 0.2, SW, 0.05, { slide: 120, lp: 900 }),
  afterburn: (T, N) => { // backfire, then a rising jet scream
    N(0.1, 0.5, LP, 900, 1); T(80, 0.15, SQ, 0.20, { slide: 40, lp: 400 });
    T(300, 0.9, SW, 0.07, { slide: 1500, lp: 3500 }, 0.1); N(0.6, 0.35, BP, 500, 0.8, 3200, 0.1);
  },
  afterburnEnd: (T) => T(400, 0.4, SW, 0.06, { slide: 90, lp: 800 }),
  ready: (T, N, S, a) => { const [f0, f1] = READY[a?.what] || READY.maneuver; T(f0, 0.05, SI, 0.07); T(f1, 0.08, SI, 0.07, {}, 0.05); },
  notReady: (T) => T(160, 0.18, SQ, 0.05, { lp: 700 }), // v1 deny at half volume
  ramWarn: (T) => { for (const dt of [0, 0.3, 0.52]) T(90, 0.18, SW, 0.12, { slide: 160, lp: 700 }, dt); },
  teleFire: (T, N, S) => S(0.7, 0.18, BP, 400, 1600), // an inhale
  teleTorp: (T, N, S) => { S(0.9, 0.12, BP, 200, 900); T(55, 0.9, SI, 0.15, { slide: 110 }); },
  teleBeam: (T) => T(1200, 0.35, SI, 0.04, { slide: 2400 }),
  teleZap: (T, N) => { N(0.3, 0.08, HP, 4000); T(2000, 0.02, SQ, 0.04); T(2000, 0.02, SQ, 0.04, {}, 0.1); },
  teleWhirr: (T, N, S, a) => T(200, cl(a?.dur ?? 0.5, 0.1, 2), SW, 0.04, { slide: 600, lp: 1200 }),

  // ---------------------------------------------------------------- 8.4 shields, hull and status
  shield: (T) => { T(1400, 0.18, SI, 0.1, { slide: 700 }); T(2100, 0.1, SI, 0.04); },
  barrier: (T) => { T(180, 0.2, TR, 0.14, { slide: 160 }); T(1320, 0.3, SI, 0.04, { rev: 0.5 }); },
  arcDown: (T, N) => { // glass breaks
    N(0.25, 0.4, HP, 3500, 0.7);
    for (let k = 0; k < 5; k++) { const f = rr(2500, 4500); T(f, 0.06, SI, 0.04, { slide: 0.7 * f }, 0.02 * k); }
    T(600, 0.3, SW, 0.10, { slide: 120, lp: 2000 });
  },
  arcUp: (T) => { T(440, 0.25, SI, 0.08, { slide: 880 }); T(1320, 0.2, SI, 0.06, { rev: 0.4 }, 0.2); },
  focusFore: (T, N) => { T(500, 0.14, SI, 0.12, { slide: 1000 }); N(0.14, 0.08, BP, 1200, 2, 3000); },
  focusAft: (T, N) => { T(1000, 0.14, SI, 0.12, { slide: 500 }); N(0.14, 0.08, BP, 3000, 2, 1200); },
  focusEven: (T) => { T(750, 0.06, SI, 0.10); T(750, 0.06, SI, 0.10, {}, 0.08); },
  hit: (T, N) => { N(0.12, 0.35, BP, 900, 1); T(120, 0.12, SQ, 0.12, { slide: 60, lp: 600 }); },
  ehit: (T, N) => N(0.06, 0.1, BP, 2200, 2),
  armor: (T) => T(1700, 0.05, TR, 0.05),
  stationOff: (T, N) => { T(300, 0.3, SW, 0.12, { slide: 60, lp: 1200 }); N(0.25, 0.2, HP, 3000); },
  stationOn: (T) => { T(300, 0.1, TR, 0.1); T(450, 0.1, TR, 0.1, {}, 0.09); T(600, 0.16, TR, 0.1, {}, 0.18); },
  burnOn: (T, N) => N(0.25, 0.2, BP, 1200, 1, 3000),
  stun: (T) => { // a bonk and four birdies
    T(140, 0.3, TR, 0.15, { slide: 70 });
    for (let k = 0; k < 4; k++) { const f = k % 2 ? 2093 : 1760; T(f, 0.07, SI, 0.07, { slide: 1.1 * f }, 0.1 * (k + 1)); }
  },
  unstun: (T) => { T(660, 0.06, TR, 0.08); T(880, 0.08, TR, 0.08, {}, 0.06); },
  jam: (T, N) => { for (let k = 0; k < 5; k++) T(1500 - 220 * k, 0.04, SQ, 0.06, { lp: 3000 }, 0.045 * k); N(0.3, 0.08, BP, 3000, 0.5); },
  jamEnemy: (T) => T(300, 0.12, SQ, 0.05, { slide: 500, lp: 1500 }),
  lastStand: (T, N) => { T(700, 0.25, SI, 0.20, { slide: 2200, vib: [20, 80] }); N(0.4, 0.3, LP, 900, 0.7, 200); },

  // ---------------------------------------------------------------- 8.5 explosions, collisions, world
  pop: (T, N) => { N(0.12, 0.2, LP, 2200, 0.7, 400); T(200, 0.08, SI, 0.12, { slide: 80 }); },
  boomS: (T, N) => { N(0.3, 0.3, LP, 1800, 0.7, 200); T(140, 0.2, SI, 0.2, { slide: 50 }); },
  boom: (T, N) => { N(0.7, 0.6, LP, 1400, 0.7, 90); T(90, 0.5, SI, 0.5, { slide: 32 }); },
  boomL: (T, N) => { N(1.4, 0.8, LP, 1800, 0.7, 50); T(70, 1.0, SI, 0.6, { slide: 24 }); N(0.3, 0.3, BP, 2800, 1); N(1.8, 0.25, LP, 200, 0.7, 60, 0.3); },
  garnish: (T, N, S, a) => (GARNISH[a?.faction] || GARNISH.men)(T, N), // played with any explosion of that faction
  dead: (T, N) => { // v1, plus three escape pods
    N(1.6, 0.8, LP, 2000, 0.7, 60); T(200, 1.4, SW, 0.3, { slide: 30, lp: 800 });
    for (let k = 1; k <= 3; k++) T(900, 0.15, SI, 0.06, { slide: 1400 }, 0.3 * k);
  },
  collision: (T, N) => { T(90, 0.15, SI, 0.3, { slide: 45 }); N(0.1, 0.15, LP, 500); N(0.2, 0.15, BP, 1400, 3, 600); },
  springBump: (T) => T(300, 0.2, SI, 0.15, { slide: 190, vib: [13, 250] }),
  rockBump: (T, N) => { N(0.15, 0.3, LP, 700); T(70, 0.15, SI, 0.25, { slide: 40 }); },
  fluffBump: (T, N) => { N(0.2, 0.15, LP, 500); T(900, 0.08, SI, 0.08, { slide: 1400 }); },
  bonk: (T) => { T(220, 0.12, TR, 0.20, { slide: 110 }); T(880, 0.10, SI, 0.06, { slide: 1300 }, 0.02); }, // a coconut
  warp: (T, N) => { T(80, 1.1, SW, 0.2, { slide: 2400, lp: 5000 }); N(1.2, 0.3, BP, 300, 1, 6000); T(60, 0.8, SI, 0.5, { slide: 30 }, 1.05); },
  incoming: (T, N, S, a) => { const secs = cl(a?.secs ?? 3, 0.3, 20); S(secs, 0.15, BP, 300, 3000); playRecipe('warp', T, N, S, null, 0.5, 1, secs); },
  flareWarn: (T, N, S, a) => { // v1 alarm, then a swell that ends as the flare starts
    const secs = cl(a?.secs ?? 3, 0.3, 20), d = Math.min(secs, 3);
    playRecipe('alarm', T, N, S); S(d, 0.2, BP, 300, 2400, secs - d);
  },
  flare: (T, N) => { N(1.5, 0.5, LP, 2500, 0.7, 120); T(110, 1.2, SW, 0.15, { slide: 55, lp: 700 }); },
  shieldPop: (T, N, S) => { playRecipe('arcDown', T, N, S, null, 1.3, 0.6); T(60, 0.5, SI, 0.4, { slide: 30 }); },
  firework: (T, N) => { T(500, 0.25, SI, 0.04, { slide: 1500 }); N(0.15, 0.10, BP, 2500, 1, undefined, 0.25); },
  glint: (T) => T(3136, 0.12, SI, 0.03, { rev: 0.7 }), // ting
  yield: (T) => { T(700, 0.35, SI, 0.08, { slide: 350, vib: [6, 30] }); T(1050, 0.3, SI, 0.03, { slide: 525 }, 0.05); }, // a white-flag "aww"
  confetti: (T, N) => { // a party popper
    N(0.06, 0.4, HP, 2000); T(300, 0.05, SI, 0.15, { slide: 120 });
    for (let k = 0; k < 6; k++) T(rr(2000, 4000), 0.05, TR, 0.025, {}, 0.05 + 0.04 * k);
  },
  respawn: (T, N, S) => { // towed home, ta-da
    S(0.35, 0.08, BP, 400, 2000);
    T(392, 0.12, TR, 0.10, {}, 0.35); T(523, 0.12, TR, 0.10, {}, 0.45); T(784, 0.3, TR, 0.10, { rev: 0.4 }, 0.55);
  },

  // ---------------------------------------------------------------- 8.6 missions, pickups, shops and crew screens
  pickup: (T, N, S, a) => {
    T(988, 0.05, TR, 0.10); T(1319, 0.05, TR, 0.10, {}, 0.05); T(1976, 0.14, TR, 0.10, { rev: 0.3 }, 0.10);
    if (a?.skin === 'gold') playRecipe('coin', T, N, S, null, 1, 1, 0.12);
  },
  reveal: (T) => T(1568, 0.2, SI, 0.05, { rev: 0.6 }),
  beaconPing: (T) => T(1568, 0.3, SI, 0.05, { rev: 0.6 }),
  scanTick: (T, N, S, a) => T(1200 + 400 * cl(a?.prog ?? 0.5, 0, 1), 0.03, SI, 0.04),
  scan: (T) => { T(600, 0.5, SI, 0.14, { slide: 1800 }); T(1568, 0.25, TR, 0.10, { rev: 0.4 }, 0.45); },
  gate: (T, N, S, a) => { // each gate a semitone higher; the last adds stageDone
    const n = ci(a?.n ?? 1, 0, 24);
    T(523 * 2 ** (n / 12), 0.12, TR, 0.12, { rev: 0.3 });
    if (a?.of && n >= a?.of) playRecipe('stageDone', T, N, S, null, 1, 1, 0.15);
  },
  boardTick: (T, N, S, a) => T(300 + 300 * cl(a?.prog ?? 0.5, 0, 1), 0.04, SQ, 0.04, { lp: 1500 }),
  boarded: (T, N, S) => { playRecipe('cargoLatch', T, N, S); playRecipe('stageDone', T, N, S, null, 1, 1, 0.14); },
  cargoLatch: (T) => { T(200, 0.06, SQ, 0.12, { lp: 900 }); T(1200, 0.04, TR, 0.05, {}, 0.05); },
  mineBeep: (T) => { for (const dt of [0, 0.25, 0.45, 0.6]) T(1400, 0.03, SQ, 0.07, {}, dt); },
  mineBoom: (T, N, S) => playRecipe('kegBoom', T, N, S, null, 1, 0.9),
  stageDone: (T) => { T(784, 0.08, TR, 0.12); T(1047, 0.16, TR, 0.12, {}, 0.08); },
  wave: (T, N, S) => { for (let k = 0; k < 3; k++) kick(T, 0.3, 0.1 * k); playRecipe('alarm', T, N, S, null, 1, 1, 0.3); },
  bonusDone: (T) => { [1047, 1319, 1568, 2093].forEach((f, i) => T(f, 0.12, SI, 0.07, { rev: 0.5 }, 0.06 * i)); },
  stageFail: (T) => { T(392, 0.15, TR, 0.12); T(330, 0.15, TR, 0.12, {}, 0.15); T(262, 0.4, TR, 0.12, {}, 0.30); },
  missionDone: (T) => { [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => T(f, i === 6 ? 0.6 : 0.16, SQ, 0.08, { lp: 4000, send: 0.3 }, i * 0.11)); },
  horn: (T, N, S, a) => { // the three horns of the Fantasy finale, each deeper and louder
    const n = ci(a?.n ?? 1, 1, 3), f = [392, 294, 196][n - 1], g = 0.10 + 0.03 * n;
    const o = { a: 0.08, lp: 900, sweep: 1600, vib: [5, 15], rev: 0.6 };
    T(f, 1.1, SW, g, o); T(f * 1.5, 1.1, SW, g / 2, o, 0.15);
  },
  timerTick: (T, N, S, a) => T((a?.secs ?? 10) <= 3 ? 1175 : 880, 0.03, SQ, 0.05, { lp: 2500 }),
  suspicion: (T) => { T(90, 0.08, SI, 0.12, { slide: 60 }); T(90, 0.06, SI, 0.08, { slide: 60 }, 0.14); }, // a heartbeat
  detected: (T, N, S) => { T(659, 0.08, SQ, 0.10, { lp: 3000 }); T(988, 0.25, SQ, 0.10, { lp: 3000, slide: 1040 }, 0.08); playRecipe('alarm', T, N, S, null, 1, 1, 0.33); },
  disabled: (T) => { T(600, 0.3, SW, 0.08, { slide: 150, lp: 1500 }); T(1175, 0.06, TR, 0.08, {}, 0.3); },
  convoySafe: (T, N, S, a) => { voice(T, a?.faction, 784, 0.12, 0.08); voice(T, a?.faction, 988, 0.2, 0.08, 0.12); playRecipe('warp', T, N, S, null, 0.4, 1, 0.35); },
  techBuy: (T, N, S, a) => { // ratchet, power-up, ding, then the item's faction says hi
    for (let k = 0; k < 4; k++) N(0.03, 0.12, BP, 2500, 4, undefined, 0.05 * k);
    T(220, 0.35, SW, 0.10, { slide: 880, lp: 3000 }, 0.22);
    T([1319, 1568, 2093][ci(a?.mk ?? 1, 1, 3) - 1], 0.3, TR, 0.14, { rev: 0.4 }, 0.55);
    voice(T, a?.faction, 1047, 0.12, 0.07, 0.85); voice(T, a?.faction, 1568, 0.25, 0.07, 0.97);
  },
  techLock: (T, N) => { T(300, 0.08, SQ, 0.05, { lp: 800 }); N(0.1, 0.06, BP, 1800, 3); },
  refit: (T, N) => {
    for (let k = 0; k < 4; k++) N(0.03, 0.12, BP, 2600 - 300 * k, 4, undefined, 0.05 * k);
    T(440, 0.2, SW, 0.08, { slide: 150, lp: 1500 }); T(110, 0.08, SQ, 0.12, { lp: 500 }, 0.25);
  },
  hullBuy: (T, N, S, a) => {
    [523, 659, 784, 1047].forEach((f, i) => T(f, 0.12, SQ, 0.08, { lp: 4000, send: 0.3 }, 0.09 * i));
    N(0.5, 0.15, BP, 600, 1, 3000);
    voice(T, a?.faction, 1047, 0.12, 0.08, 0.5); voice(T, a?.faction, 1568, 0.3, 0.08, 0.62);
  },
  repUp: (T) => { T(659, 0.08, TR, 0.10); T(880, 0.2, TR, 0.10, { rev: 0.3 }, 0.08); },
  repDown: (T) => { T(440, 0.10, TR, 0.10); T(330, 0.25, TR, 0.10, {}, 0.10); },
  stationClaim: (T, N, S, a) => T(CLAIM[a?.st] || CLAIM.helm, 0.12, TR, 0.14),
  crewReady: (T) => { [523, 659, 784, 1047].forEach((f, i) => T(f, i === 3 ? 0.4 : 0.12, TR, 0.12, i === 3 ? { rev: 0.4 } : {}, 0.04 * i)); },
  swapNudge: (T) => { T(784, 0.10, SI, 0.08); T(659, 0.10, SI, 0.08, {}, 0.12); T(784, 0.18, SI, 0.08, {}, 0.24); }, // a friendly doorbell
  holdTick: (T) => T(440, 0.05, SI, 0.05), // pitch 1 + progress
  hailVoice: (T, N, S, a) => (HAIL[a?.planet] || HAIL.whiskeron)(T), // after v1 hail, the planet answers

  // ---------------------------------------------------------------- menus and the rest of v1
  move: (T) => T(660, 0.04, SQ, 0.04, { lp: 2000 }),
  pipUp: (T) => T(520, 0.07, TR, 0.12, { slide: 780 }),
  pipDown: (T) => T(520, 0.07, TR, 0.12, { slide: 340 }),
  sub: (T) => { T(988, 0.03, SQ, 0.05, { lp: 3000 }); T(1319, 0.04, SQ, 0.045, { lp: 3000 }, 0.035); }, // gunner steps the target part
  pick: (T, N) => { N(0.03, 0.08, BP, 3000, 3); T(587, 0.05, TR, 0.10); T(880, 0.07, TR, 0.08, {}, 0.05); }, // engineer picks a repair target
  cell: (T) => T(200, 0.5, SW, 0.14, { slide: 1600, lp: 3000 }),
  swap: (T) => { T(440, 0.05, SQ, 0.06, { lp: 2400 }); T(660, 0.07, SQ, 0.06, { lp: 2400 }, 0.05); },
  ok: (T) => { T(660, 0.06, TR, 0.14); T(990, 0.1, TR, 0.14, {}, 0.06); },
  back: (T) => { T(500, 0.06, TR, 0.1); T(380, 0.09, TR, 0.1, {}, 0.06); },
  deny: (T) => T(160, 0.18, SQ, 0.1, { lp: 700 }),
  noammo: (T) => { T(220, 0.05, SQ, 0.08, { lp: 900 }); T(180, 0.08, SQ, 0.08, { lp: 900 }, 0.07); },
  coin: (T) => { T(1320, 0.07, SQ, 0.07, { lp: 5000 }); T(1760, 0.22, SQ, 0.07, { lp: 5000 }, 0.07); },
  accept: (T) => { [523, 659, 784].forEach((f, i) => T(f, 0.14, TR, 0.14, {}, i * 0.08)); },
  hail: (T) => { T(700, 0.1, SI, 0.14); T(930, 0.1, SI, 0.14, {}, 0.12); T(700, 0.16, SI, 0.14, {}, 0.24); },
  transmission: (T) => { for (let i = 0; i < 6; i++) T(900 + ((i * 370) % 800), 0.05, SQ, 0.07, { lp: 3500 }, i * 0.06); },
  alarm: (T) => { for (let i = 0; i < 3; i++) T(620, 0.2, SW, 0.1, { slide: 900, lp: 2500 }, i * 0.26); },
  lowHull: (T) => { T(480, 0.12, SQ, 0.09, { lp: 1500 }); T(480, 0.12, SQ, 0.09, { lp: 1500 }, 0.2); },
  join: (T) => { T(440, 0.08, TR, 0.16); T(660, 0.08, TR, 0.16, {}, 0.08); T(880, 0.2, TR, 0.16, {}, 0.16); },
  tipDone: (T) => { T(1047, 0.06, TR, 0.08); T(1568, 0.12, TR, 0.08, { rev: 0.3 }, 0.06); }, // a coach card ticked off
  // v1 names the v2 sim no longer emits, kept so the v1 game sounds the same until the router lands
  shieldMode: (T) => { T(900, 0.1, SI, 0.12, { slide: 500 }); T(500, 0.14, SI, 0.12, { slide: 900 }, 0.1); },
  missile: (T, N) => { N(0.5, 0.25, BP, 500, 1.5, 2500); T(140, 0.4, SW, 0.06, { slide: 420, lp: 900 }); },
  decoy: (T) => { T(1200, 0.08, SI, 0.1); T(1600, 0.1, SI, 0.1, {}, 0.09); },
  bump: (T, N) => { T(90, 0.15, SI, 0.3, { slide: 45 }); N(0.1, 0.15, LP, 500); },
  questDone: (T, N, S) => playRecipe('missionDone', T, N, S),
};

export const GAPS = {
  // v1
  plasma: 0.06, eplasma: 0.09, ehit: 0.07, hit: 0.09, shield: 0.1, boom: 0.08, boomS: 0.08, move: 0.02, lowHull: 1.2, bump: 0.2,
  // 8.2
  disintOn: 0.2, disintHit: 0.1, disintOff: 0.2, bubble: 0.12, bubbleSoak: 0.05, bubblePop: 0.05, bubbleTrap: 0.2,
  storm: 0.1, stormJump: 0.03, thunder: 0.4, stormFizz: 0.1, scrap: 0.25, scrapHit: 0.04, torpedo: 0.3, wellGulp: 0.06,
  implode: 0.3, swarm: 0.25, swarmLock: 0.04, swarmHit: 0.05, swarmMiss: 0.1, lockWarn: 0.5, lockWarnOff: 0.2,
  dragonOn: 0.3, ignite: 0.15, kegDrop: 0.1, kegArm: 0.1, kegBoom: 0.08, kegFizzle: 0.1,
  // 8.3 to 8.6, and the additions list after 8.7
  armor: 0.08, stitch: 0.05, healTick: 0.9, collision: 0.2, fluffBump: 0.3, rockBump: 0.2, bonk: 0.2, beaconPing: 1.2,
  scanTick: 0.2, mineBeep: 0.5, ready: 0.15, notReady: 0.3, glint: 4, firework: 0.4, clang: 0.08, barrier: 0.1,
  boardTick: 0.25, decoyHit: 0.1, holdTick: 0.08, horn: 1.5,
  // ours: long sounds that must not stack, and the chord that must
  boomL: 0.3, dead: 1, warp: 0.5, incoming: 1, flareWarn: 1, flare: 1, shieldPop: 0.5, alarm: 0.5, detected: 0.5,
  missionDone: 1, questDone: 1, stageDone: 0.3, stageFail: 0.5, bonusDone: 0.5, wave: 0.5, timerTick: 0.5, suspicion: 0.25,
  techBuy: 0.5, hullBuy: 0.5, refit: 0.3, convoySafe: 0.5, hailVoice: 0.5, ramWarn: 0.5, teleTorp: 0.5, teleFire: 0.4,
  confetti: 0.3, respawn: 1, yield: 0.3, stationClaim: 0, garnish: 0.05,
};

export const LOW_PRIORITY = new Set([
  'eplasma', 'ehit', 'disintHit', 'bubbleSoak', 'scrapHit', 'wellGulp', 'swarmLock', 'swarmMiss', 'stormFizz', 'armor',
  'stitch', 'healTick', 'beaconPing', 'scanTick', 'glint', 'firework', 'decoyHit', 'kegArm', 'garnish', 'pop', 'reveal',
]);

const tremSaw = (f) => ({ wave: SW, f, g: 0.05, trem: [23, 0.8] });
export const LOOPS = {
  // the ray's hum (v1's three saws, faster wobble) plus a sizzle; router: pitch = 1 + 0.25 × heat
  beam: [tremSaw(220), tremSaw(223.5), tremSaw(441), { wave: 'noise', g: 0.03, filter: [BP, 3200, 2] }],
  // a roar
  flame: [
    { wave: 'noise', g: 0.22, filter: [BP, 520, 0.9], trem: [9, 0.35] },
    { wave: 'noise', g: 0.20, filter: [LP, 140, 0.7], trem: [9, 0.35] },
    { wave: SW, f: 62, g: 0.10, filter: [LP, 300, 0.7] },
  ],
  // two beating sines and a sucking whoosh; router: pitch glides 1.0 -> 1.5 over the well's life
  well: [
    { wave: SI, f: 55, g: 0.12 }, { wave: SI, f: 58.3, g: 0.12 },
    { wave: 'noise', g: 0.08, filter: [BP, 180, 4], trem: [0.7, 0.6] },
  ],
  burner: [{ wave: 'noise', g: 0.20, filter: [BP, 900, 0.7] }, { wave: SW, f: 82, g: 0.08, filter: [LP, 600, 0.7] }],
  aegis: [{ wave: SI, f: 660, g: 0.03, trem: [6, 0.5] }, { wave: SI, f: 990, g: 0.03, trem: [6, 0.5] }],
  sizzle: [{ wave: 'noise', g: 0.05, filter: [BP, 4500, 1.5], trem: [13, 0.5] }],
  buzz: [{ wave: SW, f: 180, g: 0.04, vib: [35, 120], filter: [LP, 900, 0.7] }], // a bee skin nearby (STRETCH)
};
export const LOOP_NAMES = Object.keys(LOOPS);

export const SFX_GROUPS = {
  'Main guns and heavy weapons': ['plasma', 'eplasma', 'disintOn', 'disintHit', 'disintOff', 'bubble', 'bubbleSoak', 'bubblePop',
    'bubbleTrap', 'storm', 'stormJump', 'thunder', 'stormFizz', 'scrap', 'scrapHit', 'torpedo', 'wellGulp', 'implode', 'swarm',
    'swarmLock', 'swarmHit', 'swarmMiss', 'lockWarn', 'lockWarnOff', 'dragonOn', 'ignite', 'kegDrop', 'kegArm', 'kegBoom', 'kegFizzle'],
  'Gadgets, maneuvers and telegraphs': ['overcharge', 'overchargeEnd', 'patchup', 'stitch', 'healTick', 'patchupEnd', 'brace', 'clang',
    'braceEnd', 'smokescreen', 'decoyHit', 'blink', 'blinkNo', 'boing', 'ramStart', 'ram', 'ramFizzle', 'afterburn', 'afterburnEnd',
    'ready', 'notReady', 'ramWarn', 'teleFire', 'teleTorp', 'teleBeam', 'teleZap', 'teleWhirr'],
  'Shields, hull and status': ['shield', 'barrier', 'arcDown', 'arcUp', 'focusFore', 'focusAft', 'focusEven', 'hit', 'ehit', 'armor',
    'stationOff', 'stationOn', 'burnOn', 'stun', 'unstun', 'jam', 'jamEnemy', 'lastStand'],
  'Explosions, collisions and the world': ['pop', 'boomS', 'boom', 'boomL', 'garnish', 'dead', 'collision', 'springBump', 'rockBump',
    'fluffBump', 'bonk', 'warp', 'incoming', 'flareWarn', 'flare', 'shieldPop', 'firework', 'glint', 'yield', 'confetti', 'respawn'],
  'Missions, pickups, shops and crew screens': ['pickup', 'reveal', 'beaconPing', 'scanTick', 'scan', 'gate', 'boardTick', 'boarded',
    'cargoLatch', 'mineBeep', 'mineBoom', 'stageDone', 'wave', 'bonusDone', 'stageFail', 'missionDone', 'horn', 'timerTick', 'suspicion',
    'detected', 'disabled', 'convoySafe', 'techBuy', 'techLock', 'refit', 'hullBuy', 'repUp', 'repDown', 'stationClaim', 'crewReady',
    'swapNudge', 'holdTick', 'hailVoice'],
  'Menus and buttons': ['move', 'pipUp', 'pipDown', 'sub', 'pick', 'cell', 'swap', 'ok', 'back', 'deny', 'noammo', 'coin', 'accept',
    'hail', 'transmission', 'alarm', 'lowHull', 'join', 'tipDone'],
  'Old v1 sounds': ['shieldMode', 'missile', 'decoy', 'bump', 'questDone'],
};
export const SFX_NAMES = Object.values(SFX_GROUPS).flat();

const FACS = ['men', 'plush', 'fantasy', 'pirates'];
export const SFX_ARGS = {
  plasma: [{ n: 0 }, { n: 1 }, { n: 2 }],
  stormJump: [{ n: 2 }, { n: 3 }, { n: 4 }],
  swarm: [{ n: 6 }, { n: 7 }, { n: 8 }],
  swarmLock: [{ n: 1 }, { n: 3 }, { n: 5 }],
  ready: [{ what: 'maneuver' }, { what: 'heavy' }, { what: 'gadget' }],
  teleWhirr: [{ dur: 0.5 }, { dur: 0.3 }, { dur: 0.4 }],
  garnish: FACS.map((faction) => ({ faction })),
  incoming: [{ secs: 2 }, { secs: 4 }],
  flareWarn: [{ secs: 2 }, { secs: 4 }],
  pickup: [{ skin: 'pod' }, { skin: 'gold' }],
  scanTick: [{ prog: 0 }, { prog: 0.5 }, { prog: 1 }],
  gate: [{ n: 1, of: 4 }, { n: 2, of: 4 }, { n: 3, of: 4 }, { n: 4, of: 4 }],
  boardTick: [{ prog: 0 }, { prog: 0.5 }, { prog: 1 }],
  horn: [{ n: 1 }, { n: 2 }, { n: 3 }],
  timerTick: [{ secs: 8 }, { secs: 2 }],
  convoySafe: FACS.map((faction) => ({ faction })),
  techBuy: [{ mk: 1, faction: 'men' }, { mk: 2, faction: 'plush' }, { mk: 3, faction: 'fantasy' }, { mk: 3, faction: 'pirates' }],
  hullBuy: FACS.map((faction) => ({ faction })),
  stationClaim: [{ st: 'helm' }, { st: 'weapons' }, { st: 'eng' }],
  hailVoice: Object.keys(HAIL).map((planet) => ({ planet })),
};
