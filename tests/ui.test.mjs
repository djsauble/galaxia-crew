// The pure UI modules (70 11.1, 11.2, 11.9, 11.11; 90 10.2): the seat model (rules, reachability, the 10,000-op
// fuzz), BINDINGS (the conflict table for all 21 pairs, one meaning per key, the hint lists, the pad's unused
// buttons and the menu-verb table as 70 1.3 to 1.6 print them), crewControls driven by BINDINGS (every binding
// drives exactly its field), the press latch, trigger safety, the device layer (menu verbs, kb1's borrowed keys,
// the release guard, global keys). Imports only src/seats.js, src/loop.js, src/bindings.js and src/input.js (90 10.1:
// no DOM, no render code; storage.js has its own tests/storage.test.mjs). Run: node tests/ui.test.mjs
import { readFileSync } from 'node:fs';
import { test, assert } from './lib/harness.mjs';
import * as S from '../src/seats.js';
import * as B from '../src/bindings.js';
import * as I from '../src/input.js';
import { makeLoop, PRESSES } from '../src/loop.js';

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const lcg = (seed) => { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); };
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');

// ---------------------------------------------------------------- purity (90 1.1 rule 6)

test('seats.js, bindings.js and loop.js are pure: no DOM, clock, randomness or imports', () => {
  for (const f of ['src/seats.js', 'src/bindings.js', 'src/loop.js']) {
    const s = src(f);
    for (const bad of ['window', 'document', 'navigator', 'localStorage', 'performance', 'Math.random', 'Date', 'three']) {
      assert.ok(!new RegExp('\\b' + bad.replace('.', '\\.') + '\\b').test(s), `${f} mentions ${bad}`);
    }
    assert.ok(!/^\s*import\b/m.test(s), `${f} imports nothing`);
  }
});

test('input.js touches the DOM only inside functions (it imports under Node)', () => {
  const s = src('src/input.js');
  const imports = [...s.matchAll(/^import .* from '(.+)';/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['./bindings.js']);
  assert.equal(typeof I.Input, 'function');
  const inp = new I.Input(null); // no window under Node: the constructor binds no listeners
  inp.poll(1 / 60);
  assert.ok(inp.devices.get('kb1') && inp.devices.get('kb2'));
});

// ---------------------------------------------------------------- seats (70 2.2, 2.5, 11.1)

test('seats: the rules table', () => {
  const c = S.makeCrew();
  assert.ok(S.problems(c, true) === null && S.problems(c) !== null, 'empty crew is fine in the lobby only');
  assert.ok(S.join(c) === 0 && eq(c.owner, { helm: 0, weapons: 0, eng: 0 }), 'first join takes all three');
  assert.ok(S.join(c) === 1 && eq(c.owner, { helm: 0, weapons: 0, eng: 1 }), 'second join: the busiest seat gives eng');
  assert.ok(S.join(c) === 2 && eq(c.owner, { helm: 0, weapons: 2, eng: 1 }), 'third join: seat 0 gives weapons');
  assert.equal(S.join(c), -1, 'a fourth join is ignored');
  assert.ok(eq(S.roles(c, 0), ['helm']) && eq(S.roles(c, 2), ['weapons']));
  const r = S.take(c, 0, 'eng');
  assert.ok(r && r.from === 1 && r.gave === 'helm' && eq(c.owner, { helm: 1, weapons: 2, eng: 0 }) && c.manual, 'take with three is a trade');
  assert.equal(S.take(c, 0, 'eng'), null, 'taking your own station is denied');
  assert.ok(S.rotate(c) && eq(c.owner, { helm: 2, weapons: 0, eng: 1 }), 'rotate');
  const l = S.leave(c, 1);
  assert.ok(l && eq(l.moved, [['eng', 0]]) && !c.on[1] && eq(c.owner, { helm: 2, weapons: 0, eng: 0 }), 'leave: to the seat with fewest');
  assert.ok(S.join(c) === 1 && eq(c.owner, { helm: 2, weapons: 0, eng: 1 }), 'rejoin takes the lowest free seat');
  S.leave(c, 0); S.leave(c, 1);
  assert.ok(S.count(c) === 1 && eq(c.owner, { helm: 2, weapons: 2, eng: 2 }), 'P3 keeps their number');
  assert.equal(S.leave(c, 2), null, 'the last player of a running game cannot leave');
  assert.equal(S.rotate(c), false);
  const d = S.makeCrew(); S.join(d); S.join(d);
  assert.ok(S.take(d, 1, 'helm').gave === null && eq(d.owner, { helm: 1, weapons: 0, eng: 1 }), 'two: taking from the player with two moves it');
  S.take(d, 0, 'eng'); S.take(d, 1, 'weapons');
  const t4 = S.take(d, 1, 'eng');
  assert.ok(t4.gave === 'helm' && eq(d.owner, { helm: 0, weapons: 1, eng: 1 }), 'two: taking the only station hands them your first');
});

test('seats: the lobby deals v1 line-ups until a manual choice', () => {
  const c = S.makeCrew();
  S.join(c, true); S.join(c, true);
  assert.deepEqual(c.owner, { helm: 0, weapons: 0, eng: 1 });
  S.join(c, true);
  assert.deepEqual(c.owner, { helm: 0, weapons: 1, eng: 2 });
  S.leave(c, 0, true);
  assert.deepEqual(c.owner, { helm: 1, weapons: 1, eng: 2 });
  S.take(c, 2, 'helm');
  assert.ok(c.manual);
  S.join(c, true);
  assert.deepEqual(c.owner, { helm: 2, weapons: 1, eng: 0 });
  S.leave(c, 0, true); S.leave(c, 1, true);
  assert.ok(S.leave(c, 2, true) && S.count(c) === 0 && !c.manual && S.problems(c, true) === null, 'the last seat may leave the lobby');
});

test('seats: any split for two players and any permutation for three, each within two presses', () => {
  const key = (c) => `${c.owner.helm}${c.owner.weapons}${c.owner.eng}`;
  for (const n of [2, 3]) {
    const all = new Set();
    for (let h = 0; h < n; h++) for (let w = 0; w < n; w++) for (let e = 0; e < n; e++) {
      const c = S.makeCrew(); for (let i = 0; i < n; i++) S.join(c);
      c.owner.helm = h; c.owner.weapons = w; c.owner.eng = e;
      if (S.problems(c) === null) all.add(key(c));
    }
    assert.equal(all.size, 6, `n=${n}: six line-ups`);
    let worst = 0;
    for (const k0 of all) {
      const dist = new Map([[k0, 0]]), q = [k0];
      while (q.length) {
        const k = q.shift();
        for (let i = 0; i < n; i++) for (const s of S.STATIONS) {
          const c = S.makeCrew(); for (let j = 0; j < n; j++) S.join(c);
          c.owner.helm = +k[0]; c.owner.weapons = +k[1]; c.owner.eng = +k[2];
          if (!S.take(c, i, s)) continue;
          assert.equal(S.problems(c), null);
          const k2 = key(c);
          if (!dist.has(k2)) { dist.set(k2, dist.get(k) + 1); q.push(k2); }
        }
      }
      assert.equal(dist.size, 6, `n=${n}: all six reachable from ${k0}`);
      for (const v of dist.values()) worst = Math.max(worst, v);
    }
    assert.ok(worst <= 2, `n=${n}: worst ${worst}`);
  }
});

test('seats: 10,000 random operations keep the invariants, running and in the lobby (70 11.1)', () => {
  for (const lobby of [false, true]) {
    const rnd = lcg(lobby ? 99 : 7), c = S.makeCrew();
    if (!lobby) S.join(c);
    const who = [null, null, null];
    for (let i = 0; i < 3; i++) if (c.on[i]) who[i] = 'p' + i;
    const players = [];
    let next = 10, bad = [];
    for (let step = 0; step < 10000; step++) {
      const before = who.slice(), wasOn = c.on.slice();
      const op = ['join', 'leave', 'take', 'rotate', 'deal'][Math.floor(rnd() * 5)];
      const seat = Math.floor(rnd() * 3), st = S.STATIONS[Math.floor(rnd() * 3)];
      if (op === 'join') { const r = S.join(c, lobby); if (r >= 0) who[r] = 'p' + next++; }
      else if (op === 'leave') { if (S.leave(c, seat, lobby)) who[seat] = null; }
      else if (op === 'take') S.take(c, seat, st);
      else if (op === 'rotate') S.rotate(c);
      else S.deal(c);
      const p = S.problems(c, lobby), n = S.count(c);
      if (p) bad.push(`${step} ${op}: ${p}`);
      if (!lobby && (n < 1 || n > 3)) bad.push(`${step}: n ${n}`);
      for (let i = 0; i < 3; i++) {
        if (wasOn[i] && c.on[i] && before[i] !== who[i]) bad.push(`${step}: seat ${i} renumbered`);
        if (c.on[i] !== (who[i] !== null)) bad.push(`${step}: seat ${i} and players disagree`);
      }
      // players hold seats; their roles are derived (syncPlayers), never written
      players.length = 0;
      for (let i = 0; i < 3; i++) if (c.on[i]) players.push({ seat: i, roles: null });
      S.syncPlayers(c, players);
      for (const pl of players) if (!lobby && !pl.roles.length) bad.push(`${step}: seat ${pl.seat} holds nothing`);
      if (bad.length > 4) break;
    }
    assert.deepEqual(bad, [], lobby ? 'lobby' : 'running');
  }
});

// ---------------------------------------------------------------- BINDINGS (70 1.3, 11.2)

test('BINDINGS: 21 tables, no conflicts, required verbs, disjoint keyboards, chips match inputs (70 11.2)', () => {
  assert.ok(B.DEVICES.length * B.COMBOS.length === 21 && B.DEVICES.every((d) => B.COMBOS.every((c) => B.BINDINGS[d][c])));
  assert.deepEqual(B.bindingProblems(), []);
});

test('BINDINGS: the checker bites on a broken table', () => {
  const t = B.BINDINGS.pad.captain;
  const gadgetOnA = { ...t.verbs.gadget, in: ['a'] };
  const broken = { ...t, all: t.all.map((b) => (b.verb === 'gadget' ? gadgetOnA : b)), verbs: { ...t.verbs, gadget: gadgetOnA } };
  assert.ok(B.tableProblems(broken).some((p) => p.includes('a drives both')), 'a conflict');
  const noHail = { ...t, all: t.all.filter((b) => b.verb !== 'hail'), verbs: { ...t.verbs, hail: undefined } };
  assert.ok(B.tableProblems(noHail).some((p) => p.includes('hail missing')), 'a missing verb');
  const badChip = { ...t.verbs.fire, chips: ['LT'] };
  assert.ok(B.tableProblems({ ...t, all: t.all.map((b) => (b.verb === 'fire' ? badChip : b)) }).some((p) => p.includes('chip LT')), 'a wrong chip');
  const k1 = B.BINDINGS.kb1.helm, escFly = { ...k1.verbs.fly, in: ['Escape'] };
  assert.ok(B.tableProblems({ ...k1, all: k1.all.map((b) => (b.verb === 'fly' ? escFly : b)) }).some((p) => p.includes('global key')), 'a global key on a device');
});

test('BINDINGS: one meaning per key (kb1 Space, kb2 Enter), no switching, Backspace is only back, cells are holds', () => {
  const space = (c) => B.BINDINGS.kb1[c].all.filter((b) => b.in.includes('Space')).map((b) => b.verb).filter((v) => v !== 'aim');
  assert.ok(eq(space('captain'), ['thrust']) && eq(space('weapons'), ['fire']) && eq(space('eng'), ['repair']) && eq(space('weaponsEng'), ['fire']) && eq(space('helmEng'), ['thrust']));
  const enter = (c) => B.BINDINGS.kb2[c].all.filter((b) => b.in.includes('Enter')).map((b) => b.verb);
  assert.ok(eq(enter('captain'), ['fire']) && eq(enter('helm'), ['thrust']) && eq(enter('eng'), ['repair']) && eq(enter('helmEng'), ['thrust']) && eq(enter('weaponsEng'), ['fire']));
  assert.ok(!B.DEVICES.some((d) => B.COMBOS.some((c) => B.BINDINGS[d][c].all.some((b) => /switch|shieldType|weapon(Next|Prev)/.test(b.verb)))));
  assert.ok(B.COMBOS.every((c) => B.BINDINGS.kb2[c].all.every((b) => !b.in.includes('Backspace'))));
  assert.ok(B.DEVICES.every((d) => B.COMBOS.every((c) => B.BINDINGS[d][c].all.filter((b) => b.verb === 'cell').every((b) => b.how === 'row' || b.hold === 0.5))));
});

// The hint lists exactly as 70 1.6 prints them ([ ] items need that tech; tokens unresolved).
const HINTS = {
  pad: {
    captain: '`L-stick` fly · `R-stick` aim · `RT` fire · `LT` brake · [`LB` {maneuver}] · [`RB` {heavy}] · `X` target part · `Y` warp map · `A` hail · `D-pad` power · `B` hold: repair · `R3` shields fore/aft · [`L3` {gadget}] · `D-pad` to CELL, then right: energy cell · `Back` swap stations',
    pilotGunner: '`L-stick` fly · `R-stick` aim · `RT` fire · `LT` brake · [`LB` {maneuver}] · [`RB` {heavy}] · `X` target part · `Y` warp map · `A` hail · `Back` swap stations',
    helm: '`L-stick` steer · `RT` thrust · `LT` brake · [`LB` {maneuver}] · `Y` warp map · `A` hail · `Back` swap stations',
    weapons: '`Stick` aim · `RT` fire · [`RB` {heavy}] · `X` target part · `Back` swap stations',
    eng: '`Stick` pick + power · `A` hold: repair · `LB` `RB` shields aft/fore · [`X` {gadget}] · `Y` hold: energy cell · `Back` swap stations',
    helmEng: '`L-stick` steer · `RT` thrust · `LT` brake · [`LB` {maneuver}] · `Y` warp map · `A` hail · `D-pad` power · `B` hold: repair · `R3` shields fore/aft · [`L3` {gadget}] · `D-pad` to CELL, then right: energy cell · `Back` swap stations',
    weaponsEng: '`Stick` aim · `RT` fire · [`RB` {heavy}] · `X` target part · `D-pad` power · `B` hold: repair · `R3` shields fore/aft · [`L3` {gadget}] · `D-pad` to CELL, then right: energy cell · `Back` swap stations',
  },
  kb1: {
    captain: '`WASD` fly · `Mouse` aim · `Click` fire · `Shift` brake · [`Q` {maneuver}] · [`R-click` {heavy}] · `R` target part · `T` warp map · `F` hail · `1-4` power · `Z` hold: repair · `X` `C` shields aft/fore · [`V` {gadget}] · `G` hold: energy cell · `Tab` swap stations',
    pilotGunner: '`WASD` fly · `Mouse` aim · `Click` fire · `Shift` brake · [`Q` {maneuver}] · [`R-click` {heavy}] · `R` target part · `T` warp map · `F` hail · `Tab` swap stations',
    helm: '`WASD` fly · `Space` thrust · `Shift` brake · [`Q` {maneuver}] · `T` warp map · `F` hail · `Tab` swap stations',
    weapons: '`Mouse` aim · `Click` fire · [`R-click` {heavy}] · `R` target part · `Tab` swap stations',
    eng: '`WASD` pick + power · `Space` hold: repair · `X` `C` shields aft/fore · [`V` {gadget}] · `G` hold: energy cell · `Tab` swap stations',
    helmEng: '`WASD` fly · `Space` thrust · `Shift` brake · [`Q` {maneuver}] · `T` warp map · `F` hail · `1-4` power · `Z` hold: repair · `X` `C` shields aft/fore · [`V` {gadget}] · `G` hold: energy cell · `Tab` swap stations',
    weaponsEng: '`Mouse` aim · `Click` fire · [`R-click` {heavy}] · `R` target part · `1-4` power · `Z` hold: repair · `X` `C` shields aft/fore · [`V` {gadget}] · `G` hold: energy cell · `Tab` swap stations',
  },
  kb2: {
    captain: "`Arrows` fly + aim · `Enter` fire · `/` brake · [`R-Shift` {maneuver}] · [`,` {heavy}] · `.` target part · `M` warp map · `H` hail · `7-0` power · `K` hold: repair · `;` `'` shields aft/fore · [`L` {gadget}] · `O` hold: energy cell · `\\` swap stations",
    pilotGunner: '`Arrows` fly + aim · `Enter` fire · `/` brake · [`R-Shift` {maneuver}] · [`,` {heavy}] · `.` target part · `M` warp map · `H` hail · `\\` swap stations',
    helm: '`Arrows` fly · `Enter` thrust · `/` brake · [`R-Shift` {maneuver}] · `M` warp map · `H` hail · `\\` swap stations',
    weapons: '`Arrows` aim · `Enter` fire · [`,` {heavy}] · `.` target part · `\\` swap stations',
    eng: "`Arrows` pick + power · `Enter` hold: repair · `;` `'` shields aft/fore · [`L` {gadget}] · `O` hold: energy cell · `\\` swap stations",
    helmEng: "`Arrows` fly · `Enter` thrust · `/` brake · [`R-Shift` {maneuver}] · `M` warp map · `H` hail · `7-0` power · `K` hold: repair · `;` `'` shields aft/fore · [`L` {gadget}] · `O` hold: energy cell · `\\` swap stations",
    weaponsEng: "`Arrows` aim · `Enter` fire · [`,` {heavy}] · `.` target part · `7-0` power · `K` hold: repair · `;` `'` shields aft/fore · [`L` {gadget}] · `O` hold: energy cell · `\\` swap stations",
  },
};

test('BINDINGS: the 21 hint lists read exactly as 70 1.6 prints them', () => {
  for (const d of B.DEVICES) for (const c of B.COMBOS) assert.equal(B.templateText(d, c), HINTS[d][c], `${d} ${c}`);
});

test("BINDINGS: the pad's unused buttons per combination (70 1.3.1)", () => {
  const UNUSED = { captain: [], pilotGunner: ['B', 'L3', 'R3', 'D-pad'], helm: ['B', 'X', 'RB', 'L3', 'R3', 'D-pad', 'R-stick'],
    weapons: ['Y', 'LB', 'L3', 'R3', 'D-pad'], eng: ['B', 'LT', 'L3', 'R3', 'R-stick'], helmEng: ['X', 'RB', 'R-stick'], weaponsEng: ['A', 'Y', 'LB', 'LT'] };
  for (const [c, labels] of Object.entries(UNUSED)) {
    const want = labels.flatMap((l) => B.chipInputs('pad', l)).sort();
    assert.deepEqual([...B.BINDINGS.pad[c].unused].sort(), want, c);
  }
});

test('menu verbs: the 70 1.5 table, no device maps two verbs to one input, no global key is a device key', () => {
  const T = {
    pad: { ok: ['a'], back: ['b'], alt: ['y'], alt2: ['x'], prev: ['lb'], next: ['rb'], start: ['start'], crew: ['back'] },
    kb1: { ok: ['Space', 'KeyF'], back: ['KeyC'], alt: ['KeyR'], alt2: ['KeyT'], prev: ['KeyQ'], next: ['KeyE'], start: [], crew: [] },
    kb2: { ok: ['Enter'], back: ['Backspace'], alt: ['Period'], alt2: ['Comma'], prev: ['BracketLeft'], next: ['BracketRight'], start: [], crew: ['Backslash'] },
    global: { back: ['Escape'], start: ['KeyP'], crew: ['Tab'] },
  };
  for (const [d, verbs] of Object.entries(T)) for (const [v, ins] of Object.entries(verbs)) assert.deepEqual([...(B.MENU[d][v] || [])].sort(), [...ins].sort(), `${d} ${v}`);
  const CH = { pad: ['A', 'B', 'Y', 'X', 'LB', 'RB'], kb1: ['Space', 'C', 'R', 'T', 'Q', 'E'], kb2: ['Enter', 'Bksp', '.', ',', '[', ']'] };
  for (const [d, L] of Object.entries(CH)) assert.deepEqual(['ok', 'back', 'alt', 'alt2', 'prev', 'next'].map((v) => B.MENU_CHIPS[d][v]), L, d);
  for (const d of [...B.DEVICES, 'global']) {
    const seen = new Set();
    for (const v of B.MENU_VERBS) for (const i of B.MENU[d][v] || []) { assert.ok(!seen.has(i), `${d}: ${i} twice`); seen.add(i); if (d !== 'global') assert.ok(!B.GLOBAL_KEYS.includes(i)); }
  }
});

test('chips: verb tokens, role cards, solo wording and the crew-wide lookup', () => {
  const T = B.tokenChips;
  assert.ok(eq(T('pad', 'captain', 'focusFore'), ['R3']) && eq(T('pad', 'eng', 'focusFore'), ['RB']) && eq(T('pad', 'eng', 'focusAft'), ['LB']));
  assert.ok(eq(T('kb1', 'eng', 'power'), ['1-4']) && eq(T('kb2', 'helmEng', 'power'), ['7-0']) && eq(T('pad', 'eng', 'power'), ['L-stick']) && eq(T('pad', 'captain', 'power'), ['D-pad']));
  assert.ok(T('pad', 'helm', 'fire') === null && T('kb1', 'weapons', 'hail') === null);
  assert.ok(eq(T('pad', 'helm', 'thrust'), ['RT']) && eq(T('pad', 'captain', 'thrust'), ['L-stick']) && eq(T('kb2', 'pilotGunner', 'thrust'), ['Arrows']));
  const helm3 = B.roleHints('pad', 'captain', 'helm', { tech: { drive: { id: 'ram' } } });
  assert.deepEqual(helm3.map((i) => i.chips[0] + ' ' + i.word), ['L-stick fly', 'LT brake', 'LB ramming speed']);
  const stock = B.hintList('pad', 'captain', { solo: true });
  assert.ok(!stock.some((i) => i.tech) && stock[stock.length - 1].word === 'add a player');
  const c = S.makeCrew(); S.join(c); S.join(c); S.join(c); // helm 0, weapons 2, eng 1
  const look = B.chipLookup(c, ['pad', 'kb2', { type: 'kb1' }]);
  assert.ok(eq(look('hail'), ['A']) && eq(look('fire'), ['Click']) && eq(look('repair'), ['Enter']) && eq(look('crew'), ['Back', '\\', 'Tab']) && eq(look('pause'), ['Start', 'Esc']));
  assert.ok(look('hail') === look('hail') && look('nonsense') === null);
});

// ---------------------------------------------------------------- crewControls from BINDINGS

const OUTS = (r) => {
  const o = new Set(), { helm, weapons, eng } = r.c;
  if (helm.sx || helm.sy) o.add('helm.stick');
  if (helm.boost) o.add('helm.boost');
  if (helm.brake) o.add('helm.brake');
  if (helm.maneuver) o.add('helm.maneuver');
  if (weapons.ax || weapons.ay) o.add('weapons.aim');
  if (weapons.fire) o.add('weapons.fire');
  if (weapons.heavy) o.add('weapons.heavy');
  if (weapons.sub) o.add('weapons.sub');
  if (eng.up || eng.down || eng.left || eng.right) o.add('eng.cursor');
  if (eng.push) o.add('eng.push');
  if (eng.repair) o.add('eng.repair');
  if (eng.focusStep < 0) o.add('eng.focusStep-');
  if (eng.focusStep > 0) o.add('eng.focusStep+');
  if (eng.focusCycle) o.add('eng.focusCycle');
  if (eng.gadget) o.add('eng.gadget');
  if (eng.cell) o.add('eng.cell');
  for (const k of ['warp', 'hail', 'pause', 'crew']) if (r.act[k]) o.add('act.' + k);
  return o;
};
const AXIS = { KeyW: [0, -1], KeyS: [0, 1], KeyA: [-1, 0], KeyD: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const DIR = { KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', up: 'up', down: 'down', left: 'left', right: 'right' };

test('crewControls: every binding of all 21 tables drives its field, and nothing else (70 1.1 rule 5)', () => {
  const problems = [];
  let n = 0;
  for (const d of B.DEVICES) for (const combo of B.COMBOS) {
    const t = B.BINDINGS[d][combo];
    for (const b of t.all) {
      if (b.global) continue; // Esc, P, Tab are Input.global, read by main.js
      for (const inp of b.in) {
        const dev = new I.Device(d, d, d);
        if (d === 'pad') dev.index = 0;
        let mouse = null;
        if (inp === 'lstick') { dev.lx = 1; dev.flick.right = true; } else if (inp === 'rstick') dev.rx = 1;
        else if (inp === 'MouseMove') mouse = { x: 1, y: 0 };
        else {
          if (AXIS[inp] && d !== 'pad') { dev.lx = AXIS[inp][0]; dev.ly = AXIS[inp][1]; }
          if (DIR[inp]) dev.flick[DIR[inp]] = true;
          dev.b[inp] = true; dev.p[inp] = true; dev.hf[inp] = 0.55; dev.hp[inp] = 0.45;
          if (inp === 'rt') dev.rt = 1; if (inp === 'lt') dev.lt = 1;
        }
        const r = I.crewControls([{ device: dev, roles: t.roles.slice() }], () => mouse, false);
        const outs = OUTS(r);
        n++;
        if (!outs.has(b.out)) problems.push(`${d}/${combo} ${inp}: ${b.verb} (${b.out}) not driven; got {${[...outs]}}`);
        const allowed = new Set(t.all.filter((x) => x.in.includes(inp)).map((x) => x.out));
        for (const o of outs) if (!allowed.has(o)) problems.push(`${d}/${combo} ${inp} also drives ${o}`);
        if (b.role === 'eng' || t.roles.includes('eng')) if (r.c.eng.smart !== t.smart) problems.push(`${d}/${combo}: smart ${r.c.eng.smart}`);
      }
    }
  }
  assert.ok(n > 300);
  assert.deepEqual(problems.slice(0, 10), []);
});

test('crewControls: seats split the stations between devices (players hold seats, roles are derived)', () => {
  const crew = S.makeCrew(); S.join(crew); S.join(crew); S.join(crew); // helm P1, weapons P3, eng P2
  const pad = new I.Device('pad0', 'pad', 'pad'), kb1 = new I.Device('kb1', 'kb1', 'kb1'), kb2 = new I.Device('kb2', 'kb2', 'kb2');
  const players = S.syncPlayers(crew, [{ device: pad, seat: 0 }, { device: kb2, seat: 1 }, { device: kb1, seat: 2 }]);
  assert.deepEqual(players.map((p) => p.roles.join('+')), ['helm', 'eng', 'weapons']);
  pad.lx = 1; pad.b.a = pad.p.a = true; // helm flies and hails
  kb2.b.Enter = true; kb2.hf.Enter = 0.2; // the dedicated engineer repairs with Enter
  kb1.b.Mouse0 = true; kb1.hf.Mouse0 = 0.1; // the gunner fires with a click
  const r = I.crewControls(players, () => ({ x: 0, y: -1 }), false);
  assert.ok(r.c.helm.sx === 1 && r.act.hail && r.c.eng.repair && !r.c.eng.smart && r.c.weapons.fire && r.c.weapons.ay === -1);
  S.take(crew, 2, 'helm'); S.syncPlayers(crew, players); // the gunner takes the helm: a straight trade
  assert.deepEqual(players.map((p) => p.roles.join('+')), ['weapons', 'eng', 'helm']);
  pad.b.a = pad.p.a = false;
  const r2 = I.crewControls(players, () => ({ x: 0, y: -1 }), false);
  assert.ok(r2.c.helm.sx === 0 && !r2.act.hail && !r2.c.weapons.fire && r2.c.weapons.ax === 1, 'the pad now aims, the keyboard flies');
});

test('crewControls: the warp map blanks helm, and the D-pad power cursor on the seat that flies; a gunner on the helm arrows keeps the last aim', () => {
  const pad = new I.Device('pad0', 'pad', 'pad');
  pad.lx = 1; pad.rx = 1; pad.b.y = pad.p.y = true; pad.b.rt = true; pad.rt = 1; pad.b.b = true;
  let r = I.crewControls([{ device: pad, roles: ['helm', 'weapons', 'eng'] }], null, false, true);
  assert.ok(r.c.helm.sx === 0 && !r.act.warp && r.c.weapons.fire && r.c.weapons.ax === 1 && r.c.eng.repair);
  // the map's D-pad (70 6.6): no power moves on a captain's or a helm + engineering pad; a dedicated engineer keeps it
  for (const k of ['up', 'right']) { pad.b[k] = pad.p[k] = true; pad.flick[k] = true; }
  for (const roles of [['helm', 'weapons', 'eng'], ['helm', 'eng']]) {
    r = I.crewControls([{ device: pad, roles }], null, false, true);
    assert.ok(!(r.c.eng.up || r.c.eng.down || r.c.eng.left || r.c.eng.right), `${roles}: the map's D-pad moved power`);
    r = I.crewControls([{ device: pad, roles }], null, false, false);
    assert.ok(r.c.eng.up && r.c.eng.right, `${roles}: in flight the D-pad is the power cursor`);
  }
  r = I.crewControls([{ device: pad, roles: ['eng'] }], null, false, true);
  assert.ok(r.c.eng.up && r.c.eng.right, 'a dedicated engineer keeps the cursor while the helm has the map');
  for (const k of ['up', 'right']) { pad.b[k] = pad.p[k] = false; pad.flick[k] = false; }
  const kb2 = new I.Device('kb2', 'kb2', 'kb2');
  kb2.lx = -1; kb2.b.Enter = true;
  r = I.crewControls([{ device: kb2, roles: ['helm', 'weapons'] }], null, false, true);
  assert.ok(r.c.helm.sx === 0 && r.c.weapons.ax === 0 && r.c.weapons.fire, 'aim 0: the sim keeps rawAim');
  r = I.crewControls([{ device: kb2, roles: ['helm', 'weapons'] }], null, false, false);
  assert.ok(r.c.helm.sx === -1 && r.c.weapons.ax === -1);
});

// ---------------------------------------------------------------- the press latch (70 1.4, 11.9)

const NODIR = { up: false, down: false, left: false, right: false };
function latchRun(heldFrames) {
  const DT = 1 / 60, loop = makeLoop(DT), pad = new I.Device('pad0', 'pad', 'pad');
  const players = [{ device: pad, roles: ['helm', 'weapons', 'eng'] }];
  let seen = 0, steps = 0, pressFrame = -1;
  for (let f = 0; f < 240; f++) {
    // press LB on the first frame that would not run a step (acc below DT after adding 1/120)
    const want = pressFrame < 0 && f > 20 && loop.acc + 1 / 120 < DT;
    if (want) pressFrame = f;
    pad._commit({ lb: want }, NODIR, 1 / 120);
    loop.feed(I.crewControls(players, null, false).c);
    const held = heldFrames > 0 && pressFrame >= 0 && f >= pressFrame && f < pressFrame + heldFrames;
    steps += loop.run(1 / 120, (c) => { if (c.helm.maneuver) seen++; }, () => true, held);
  }
  return { seen, steps, pressFrame };
}

test('press latch: a press on a frame with no step reaches the sim exactly once (70 11.9)', () => {
  const a = latchRun(0);
  assert.ok(a.pressFrame > 0 && a.steps >= 115 && a.steps <= 121, JSON.stringify(a));
  assert.equal(a.seen, 1);
  const b = latchRun(5); // hit-stop: held for five frames in a row
  assert.equal(b.seen, 1);
  assert.ok(b.steps < a.steps, 'the hold stopped the clock');
});

test('press latch: held fields overwrite, push keeps the latest non-null, focusStep the latest non-zero', () => {
  const loop = makeLoop(1 / 60), c = I.emptyControls();
  c.eng.push = 'guns'; c.eng.focusStep = 1; c.helm.sx = 0.5; loop.feed(c);
  c.eng.push = null; c.eng.focusStep = 0; c.helm.sx = -0.5; loop.feed(c);
  const p = loop.pending;
  assert.ok(p.eng.push === 'guns' && p.eng.focusStep === 1 && p.helm.sx === -0.5);
  assert.equal(loop.run(1 / 120, () => {}, () => true), 0);
  let got = null;
  assert.equal(loop.run(1 / 120, (x) => { got = JSON.parse(JSON.stringify(x)); }, () => true), 1);
  assert.ok(got.eng.push === 'guns' && loop.pending.eng.push === null && loop.pending.eng.focusStep === 0, 'cleared after the first step');
  for (const role of Object.keys(PRESSES)) for (const k of PRESSES[role]) assert.ok(k in I.emptyControls()[role], `${role}.${k}`);
  loop.feed(c); c.helm.maneuver = true; loop.feed(c); loop.clearPresses();
  assert.equal(loop.pending.helm.maneuver, false, 'clearPresses drops queued presses');
  loop.acc = 0.5;
  assert.ok(loop.run(1 / 60, () => {}, () => false) === 0 && loop.acc === 0, 'a stop that is not a hit-stop banks no time');
});

// ---------------------------------------------------------------- trigger safety (70 1.4, 11.11)

function squeeze(type, fireKey, heavyKey, secs, safety) {
  const DT = 1 / 60, loop = makeLoop(DT), d = new I.Device(type, type, type);
  if (type === 'pad') d.index = 0;
  const players = [{ device: d, roles: ['weapons'] }];
  let fires = 0, heavies = 0, ring = 0;
  for (let f = 0; f < 90; f++) {
    const on = f < Math.round(secs / DT);
    d._commit({ [fireKey]: on, [heavyKey]: on }, NODIR, DT);
    if (type === 'pad') d.rt = on ? 1 : 0;
    const r = I.crewControls(players, null, safety);
    ring = Math.max(ring, r.hold.safeFire, r.hold.safeHeavy);
    loop.feed(r.c);
    loop.run(DT, (c) => { if (c.weapons.fire) fires++; if (c.weapons.heavy) heavies++; }, () => true, false);
  }
  return { fires, heavies, ring };
}

test('trigger safety: a 0.3 s squeeze is nothing, a 0.7 s hold fires and gives exactly one heavy (70 11.11)', () => {
  for (const [type, fk, hk] of [['pad', 'rt', 'rb'], ['kb1', 'Mouse0', 'Mouse2'], ['kb2', 'Enter', 'Comma']]) {
    const short = squeeze(type, fk, hk, 0.3, true);
    assert.ok(short.fires === 0 && short.heavies === 0 && short.ring > 0.4, `${type} short ${JSON.stringify(short)}`);
    const long = squeeze(type, fk, hk, 0.7, true);
    assert.ok(long.fires > 0 && long.heavies === 1 && long.ring === 1, `${type} long ${JSON.stringify(long)}`);
    const off = squeeze(type, fk, hk, 0.3, false);
    assert.ok(off.fires > 0 && off.heavies === 1 && off.ring === 0, `${type} safety off ${JSON.stringify(off)}`);
  }
});

test('energy cell: a one-button cell fires once at 0.5 s of hold and fills the ring', () => {
  const d = new I.Device('kb1', 'kb1', 'kb1');
  const players = [{ device: d, roles: ['eng'] }];
  let cells = 0, ring = 0;
  for (let f = 0; f < 60; f++) {
    d._commit({ KeyG: true }, NODIR, 1 / 60);
    const r = I.crewControls(players, null, false);
    if (r.c.eng.cell) cells++;
    ring = Math.max(ring, r.hold.cell);
  }
  assert.ok(cells === 1 && ring === 1);
});

// ---------------------------------------------------------------- the device layer (70 1.2, 1.5)

function fakeInput() {
  const inp = new I.Input(null);
  const tap = (...codes) => { for (const c of codes) inp.keyHits.add(c); };
  const down = (c) => inp.keys.add(c), up = (c) => inp.keys.delete(c);
  return { inp, tap, down, up, poll: () => inp.poll(1 / 60) };
}

test('device layer: menu verbs per keyboard from the MENU table; kb1 borrows the arrows, Enter and M until kb2 joins', () => {
  const { inp, tap, poll } = fakeInput();
  tap('Space'); poll();
  assert.ok(inp.kb1.menu.ok && !inp.kb2.menu.ok);
  tap('Enter', 'ArrowDown'); poll();
  assert.ok(inp.kb1.menu.ok && inp.kb1.menu.down, 'solo: kb1 borrows Enter and the arrows');
  assert.ok(inp.kb2.menu.ok && !inp.kb2.touched, 'and those keys do not make an idle kb2 look busy');
  tap('KeyM'); poll();
  assert.ok(I.verbPressed(inp.kb1, ['helm'], 'warp'), 'M is a second warp-map key while kb2 is out');
  inp.kb2Active = true;
  tap('Enter', 'ArrowDown'); poll();
  assert.ok(!inp.kb1.menu.ok && !inp.kb1.menu.down && inp.kb2.menu.ok && inp.kb2.menu.down && inp.kb2.touched, 'kb2 joined: the keys are its own');
  tap('KeyM'); poll();
  assert.ok(!I.verbPressed(inp.kb1, ['helm'], 'warp') && I.verbPressed(inp.kb2, ['helm'], 'warp'));
  tap('Backslash'); poll();
  assert.ok(inp.kb2.menu.crew && inp.menu([inp.kb2]).crew);
});

test('device layer: global keys are edges owned by no device, merged into menus only', () => {
  const { inp, down, up, poll } = fakeInput();
  down('Escape'); poll();
  assert.ok(inp.global.esc && inp.menu([]).back && !inp.kb1.menu.back);
  poll();
  assert.ok(!inp.global.esc, 'an edge, not a hold');
  up('Escape'); down('Tab'); poll();
  assert.ok(inp.global.tab && inp.menu([inp.kb1]).crew);
  up('Tab'); down('KeyP'); poll();
  assert.ok(inp.global.p && inp.menu([]).start);
});

test('device layer: the release guard ignores a held button until it has been released once', () => {
  const { inp, down, up, poll } = fakeInput();
  down('Space'); poll();
  assert.ok(inp.kb1.p.Space && inp.kb1.menu.ok);
  inp.guard(); poll();
  assert.ok(!inp.kb1.b.Space && !inp.kb1.p.Space && !inp.kb1.menu.ok, 'still held: ignored');
  up('Space'); poll(); down('Space'); poll();
  assert.ok(inp.kb1.p.Space && inp.kb1.menu.ok, 'released and pressed again: counts');
  down('Escape'); poll(); inp.guard(); up('Escape'); poll(); down('Escape'); poll();
  assert.ok(inp.global.esc, 'global keys re-arm after a release');
  down('KeyD'); poll();
  assert.ok(inp.kb1.menu.right && inp.kb1.flick.right);
  inp.guard(); poll();
  assert.ok(!inp.kb1.menu.right, 'directions are guarded too');
});

test('device layer: menu directions auto-repeat (0.38 s, then every 0.13 s) and okHeld / backHeld count seconds', () => {
  const { inp, down, poll } = fakeInput();
  down('KeyS');
  let n = 0;
  for (let i = 0; i < 60; i++) { poll(); if (inp.kb1.menu.down) n++; }
  assert.ok(n >= 6 && n <= 7, `repeats in 1 s: ${n}`);
  down('KeyC');
  for (let i = 0; i < 30; i++) poll();
  assert.ok(Math.abs(inp.kb1.menu.backHeld - 0.5) < 0.02 && inp.menu([inp.kb1]).backHeld === inp.kb1.menu.backHeld);
});
