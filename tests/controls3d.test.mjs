// 3D mode's controls (91 4): the second set of button tables (every device with every combination of stations has every
// verb exactly once, nothing clashes, two keyboards share a desk), crewControls driven by it, the seats of a 3D crew, the
// remembered view, and the coaching tips in their 3D words. The sight itself: tests/fpview.test.mjs. The classic tables:
// tests/ui.test.mjs. Run: node tests/controls3d.test.mjs
import { test, assert } from './lib/harness.mjs';
import { freshWorld, runSteps, dummy, crewShip } from './lib/worlds.mjs';
import * as B from '../src/bindings.js';
import * as I from '../src/input.js';
import * as S from '../src/seats.js';
import * as ST from '../src/storage.js';
import { makeLoop } from '../src/loop.js';
import { setFp } from '../src/sim/fp.js';
import { TIPS, tip, tipKey, OBJ_TIPS_3D, tipsTick } from '../src/sim/tips.js';

const each = (f) => { for (const d of B.DEVICES) for (const c of B.COMBOS) f(d, c, B.BINDINGS_3D[d][c]); };
const in3d = (f) => { B.setControlView('3d'); try { return f(); } finally { B.setControlView('classic'); } };
const HELM = ['fly', 'thrust', 'brake', 'maneuver', 'warp', 'hail'], WEAPONS = ['aim', 'fire', 'heavy', 'sub'];

// ---------------------------------------------------------------- the tables

test('every device with every combination of stations has every verb of its stations exactly once', () => {
  each((d, c, t) => {
    const at = `${d}/${c}`, n = {};
    for (const b of t.all) n[b.verb] = (n[b.verb] || 0) + 1;
    const want = [...(t.roles.includes('helm') ? HELM : []), ...(t.roles.includes('weapons') ? WEAPONS : []), 'pause', 'crew'];
    if (t.roles.includes('eng')) want.push('repair', 'gadget', 'cell', n.focusCycle ? 'focusCycle' : 'focusAft', n.power ? 'power' : 'push');
    for (const v of want) assert.equal(n[v], 1, `${at}: ${v} is there ${n[v] || 0} times`);
    if (!n.focusCycle && t.roles.includes('eng')) assert.equal(n.focusFore, 1, `${at}: focusFore`);
    for (const v of [...HELM, ...WEAPONS]) if (n[v]) assert.ok(want.includes(v), `${at}: ${v} belongs to nobody here`);
    assert.equal(t.view, '3d'); assert.equal(t.free, d === 'kb2' && t.roles.includes('helm') && t.roles.includes('weapons'));
  });
  assert.deepEqual(B.bindingProblems(), []);
});

test('no button does two things, except the arrow keys of a seat that steers and aims with them', () => {
  each((d, c, t) => {
    const use = new Map();
    for (const b of t.all) for (const i of b.in) use.set(i, [...(use.get(i) || []), b.verb]);
    for (const [i, verbs] of use) {
      if (verbs.length < 2) continue;
      const pair = [...new Set(verbs)].sort().join('+');
      assert.ok(pair === 'aim+fly' && t.free || pair === 'pick+power' || pair === 'cell+power', `${d}/${c}: ${i} is ${pair}`);
    }
    // a stick either moves as a whole or is split into axes, never both
    for (const st of ['lstick', 'rstick']) assert.ok(!(use.has(st) && [...use.keys()].some((k) => k.startsWith(st + '.'))), `${d}/${c}: ${st}`);
  });
});

test('two keyboards on one desk never fight over a key, whatever each of them does', () => {
  const keys = (t) => new Set(t.all.filter((b) => !b.global).flatMap((b) => b.in));
  for (const a of B.COMBOS) for (const b of B.COMBOS) {
    const k1 = keys(B.BINDINGS_3D.kb1[a]), k2 = keys(B.BINDINGS_3D.kb2[b]);
    for (const k of k1) assert.ok(!k2.has(k), `kb1/${a} and kb2/${b} both use ${k}`);
  }
});

test('the hints name real 3D controls: turn, not fly; change sight only with a heavy weapon; no locking or parts', () => in3d(() => {
  each((d, c, t) => {
    const tech = { gun: { id: 'plasma', mk: 1 }, heavy: null }, bare = B.hintList(d, t.roles, { tech }).map((i) => i.word);
    const full = B.hintList(d, t.roles, { tech: { ...tech, heavy: { id: 'swarm', mk: 1 } } }).map((i) => i.word);
    if (t.roles.includes('helm')) assert.ok(bare[0].startsWith('turn'), `${d}/${c}: ${bare[0]}`);
    assert.equal(full.includes('change sight'), t.roles.includes('weapons'), `${d}/${c}`); assert.ok(!bare.includes('change sight'), `${d}/${c}`);
    assert.ok(![...bare, ...full].some((x) => /lock|part|target/i.test(x)), `${d}/${c}: ${full}`);
    if (t.roles.includes('weapons')) assert.ok(B.tokenChips(d, t.roles, 'sub').length === 1);
  });
  // a role card shows three: with a heavy fitted the third idea of the mode is among them
  const card = B.roleHints('pad', ['weapons'], 'weapons', { tech: { gun: { id: 'plasma', mk: 1 }, heavy: { id: 'swarm', mk: 1 } } });
  assert.deepEqual(card.map((i) => i.word), ['aim', 'fire', 'change sight']);
}));

test('one switch moves every lookup, and back', () => {
  const crew = S.makeCrew(); S.join(crew); S.join(crew);
  const probe = () => JSON.stringify([B.panelChips('pad', ['helm']), B.hintList('kb1', ['helm']), B.tokenChips('kb1', ['helm'], 'thrust'), B.templateText('kb2', 'captain'), B.chipLookup(crew, ['pad', 'kb1'])('thrust')]);
  const classic = probe(), three = in3d(probe);
  assert.notEqual(classic, three); assert.equal(probe(), classic); assert.equal(B.controlView(), 'classic');
  assert.equal(B.bindingsFor('pad', ['helm'], '3d'), B.BINDINGS_3D.pad.helm, 'a set can be asked for by name');
  assert.equal(B.setControlView('nonsense'), 'classic');
});

// ---------------------------------------------------------------- crewControls

function device(d) { const v = new I.Device(d, d, d); if (d === 'pad') v.index = 0; return v; }
// Push one input of a binding the way a hand would.
function push(dev, inp) {
  const [st, ax] = inp.split('.');
  if (st === 'lstick' || st === 'rstick') {
    const p = st[0] + (ax === 'up' || ax === 'down' ? 'y' : 'x');
    dev[p] = ax === 'up' ? -1 : 1; return;
  }
  const AX = { KeyW: ['ly', -1], KeyS: ['ly', 1], KeyA: ['lx', -1], KeyD: ['lx', 1], ArrowUp: ['ly', -1], ArrowDown: ['ly', 1], ArrowLeft: ['lx', -1], ArrowRight: ['lx', 1] };
  if (AX[inp] && dev.type !== 'pad') dev[AX[inp][0]] = AX[inp][1];
  dev.b[inp] = dev.p[inp] = true; dev.hf[inp] = 0.55; dev.hp[inp] = 0.45;
  if (inp === 'rt') dev.rt = 1; if (inp === 'lt') dev.lt = 1;
}
const did = (r) => {
  const o = new Set(), { helm, weapons, eng } = r.c, k = r.look;
  if (k.turn) o.add('helm.turn'); if (k.x || k.y) o.add('weapons.look'); if (helm.boost) o.add('helm.boost'); if (helm.brake) o.add('helm.brake');
  if (helm.sx || helm.sy) o.add('CLASSIC stick'); if (weapons.ax || weapons.ay) o.add('CLASSIC aim');
  if (helm.maneuver) o.add('helm.maneuver'); if (weapons.fire) o.add('weapons.fire'); if (weapons.heavy) o.add('weapons.heavy'); if (weapons.sub) o.add('weapons.sub');
  return o;
};

test('crewControls in 3D: every button of the cockpit and the gun sight does its own thing and nothing else', () => in3d(() => {
  each((d, c, t) => {
    for (const b of t.all) {
      if (b.global || b.role === 'eng' || !/^(helm|weapons)\./.test(b.out)) continue;
      for (const inp of b.in) {
        if (inp === 'MouseMove') continue;
        const dev = device(d); push(dev, inp);
        const r = I.crewControls([{ device: dev, roles: t.roles.slice() }], () => ({ x: 1, y: 0 }), false), got = did(r);
        const may = new Set(t.all.filter((x) => x.in.includes(inp)).map((x) => x.out));
        if (!(b.verb === 'aim' && t.free)) assert.ok(got.has(b.out), `${d}/${c} ${inp}: ${b.verb} not driven, got {${[...got]}}`);
        for (const o of got) assert.ok(may.has(o), `${d}/${c} ${inp} also drives ${o}`);
        assert.equal(r.look.sight, b.verb === 'sub');
      }
    }
    const idle = I.crewControls([{ device: device(d), roles: t.roles.slice() }], () => ({ x: 1, y: 0 }), false);
    assert.deepEqual([...did(idle)], [], `${d}/${c}: hands off`);
    assert.equal(idle.look.pilot, t.roles.includes('helm')); assert.equal(idle.look.gunner, t.roles.includes('weapons'));
    assert.equal(idle.look.mouse, d === 'kb1' && t.roles.includes('weapons')); assert.equal(idle.look.free, t.free);
  });
}));

test('directions: right is right, up is up, on every device', () => in3d(() => {
  const read = (d, roles, inp) => { const dev = device(d); inp(dev); const k = I.crewControls([{ device: dev, roles }], () => null, false).look; return { turn: k.turn, x: k.x, y: k.y }; };
  for (const [d, R, L, U] of [['kb1', 'KeyD', 'KeyA', 'KeyW'], ['kb2', 'ArrowRight', 'ArrowLeft', 'ArrowUp']]) {
    assert.equal(read(d, ['helm'], (v) => push(v, R)).turn, 1); assert.equal(read(d, ['helm'], (v) => push(v, L)).turn, -1);
    assert.equal(read(d, ['weapons'], (v) => push(v, R)).x, 1); assert.equal(read(d, ['weapons'], (v) => push(v, U)).y, 1);
    assert.equal(read(d, ['helm'], (v) => { push(v, L); push(v, R); }).turn, 0, 'both at once cancel');
  }
  assert.ok(read('pad', ['helm'], (v) => { v.lx = 1; }).turn > 0.99); assert.ok(read('pad', ['helm'], (v) => { v.lx = -1; }).turn < -0.99);
  const g = read('pad', ['weapons'], (v) => { v.ry = -1; }); assert.ok(g.y === 1 && g.x === 0);
  assert.equal(read('pad', ['weapons'], (v) => { v.lx = 0.9; v.rx = 0.2; }).x, 0.9, 'either stick, the one pushed further');
}));

test('one stick for turning and going: a thumb that drifts does not brake or thrust, a clear push does both', () => in3d(() => {
  const read = (lx, ly) => { const v = device('pad'); v.lx = lx; v.ly = ly; const r = I.crewControls([{ device: v, roles: ['helm', 'weapons'] }], null, false); return { turn: r.look.turn, go: r.c.helm.boost, stop: r.c.helm.brake }; };
  const side = read(0.95, 0.25); assert.ok(side.turn > 0.9 && !side.stop && !side.go, 'hard right, a little down');
  const side2 = read(0.95, -0.25); assert.ok(!side2.go, 'hard right, a little up');
  const up = read(0.15, -0.95); assert.ok(up.go > 0.9 && Math.abs(up.turn) < 0.05, 'ahead, a little right');
  const both = read(0.7, -0.7); assert.ok(both.turn > 0.3 && both.go > 0.3, 'a corner is a turn under thrust');
  assert.ok(read(0, 0.95).stop, 'down is brake');
}));

test('the warp map takes the wheel, not the gun sight; the release guard holds for the 3D keys', () => in3d(() => {
  const v = device('pad'); v.lx = 1; v.rx = 1;
  const r = I.crewControls([{ device: v, roles: ['helm', 'weapons'] }], null, false, true);
  assert.ok(r.look.turn === 0 && r.look.x === 1);
  const k = new I.Device('kb1', 'kb1', 'kb1'); k.guarded.add('KeyD'); k._commit({ KeyD: true });
  assert.equal(I.crewControls([{ device: k, roles: ['helm'] }], null, false).look.turn, 0, 'the D that closed a menu does not turn the ship');
}));

test('the classic view never fills the 3D rates, and controls.fp passes the press latch as it is', () => {
  const v = device('pad'); v.lx = 1; v.rx = 1; v.b.x = v.p.x = true;
  const r = I.crewControls([{ device: v, roles: ['helm', 'weapons', 'eng'] }], null, false);
  assert.ok(r.c.helm.sx === 1 && r.c.weapons.ax === 1 && r.c.weapons.sub);
  assert.deepEqual([r.look.turn, r.look.x, r.look.y, r.look.sight, r.look.pilot, r.look.gunner], [0, 0, 0, false, false, false]);
  const loop = makeLoop(1 / 60), seen = [];
  r.c.fp = { turn: 1, yaw: 0.5, pitch: 0.1, sight: 'gun' };
  loop.feed(r.c); loop.run(3.2 / 60, (c) => { seen.push(c.fp && c.fp.yaw); }, () => true, false);
  assert.ok(seen.length >= 3 && seen.every((y) => y === 0.5), `every step of the frame sees the same angles: ${seen}`);
  r.c.fp = undefined;
});

// ---------------------------------------------------------------- seats

const crewOf = (n, fp = false) => { const c = S.makeCrew(); if (fp) S.setView(c, true, true); for (let i = 0; i < n; i++) S.join(c, true); return c; };
const own = (c) => `${c.owner.helm}${c.owner.weapons}${c.owner.eng}`;

test('seats: two in 3D sit in the cockpit (with engineering) and at the gun; three have one each; classic is untouched', () => {
  assert.equal(own(crewOf(2)), '001'); assert.equal(own(crewOf(2, true)), '010');
  assert.equal(own(crewOf(3)), own(crewOf(3, true))); assert.equal(own(crewOf(1, true)), '000');
});

test('seats: switching the view moves the deal along and puts it back, but never a line-up the crew chose for both', () => {
  const c = crewOf(2);
  assert.ok(S.setView(c, true)); assert.equal(own(c), '010'); assert.equal(S.setView(c, true), false, 'twice is once');
  assert.ok(S.setView(c, false)); assert.equal(own(c), '001');
  S.take(c, 1, 'helm'); const mine = own(c);              // picked by hand
  S.setView(c, true); assert.notEqual(c.owner.helm, c.owner.weapons, 'two people, two windows');
  assert.equal(c.owner.helm, Number(mine[0]), 'whoever flew still flies');
  const after = own(c); S.setView(c, false); assert.equal(own(c), after, 'a hand-picked line-up stays');
  const three = crewOf(3); S.rotate(three); const r = own(three); assert.equal(S.setView(three, true), false); assert.equal(own(three), r);
});

test('seats: whoever joins or leaves a 3D crew, the cockpit and the gun go to two people while there are two', () => {
  let seed = 7; const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let run = 0; run < 300; run++) {
    const c = crewOf(1 + Math.floor(rnd() * 3), true);
    for (let i = 0; i < 12; i++) {
      if (rnd() < 0.5) S.join(c); else { const on = S.seats(c); if (on.length > 1) S.leave(c, on[Math.floor(rnd() * on.length)]); }
      assert.equal(S.problems(c), null);
      if (S.count(c) >= 2) assert.notEqual(c.owner.helm, c.owner.weapons, `run ${run}, step ${i}: ${JSON.stringify(c)}`);
    }
  }
});

// ---------------------------------------------------------------- the remembered view

test('storage: the view is remembered; nothing chosen, nonsense and no storage all read as "never chose"', () => {
  const m = new Map(), st = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
  assert.equal(ST.readView(st), null);
  ST.writeView('3d', st); assert.equal(ST.readView(st), '3d'); ST.writeView('classic', st); assert.equal(ST.readView(st), 'classic');
  m.set(ST.VIEW_KEY, 'sideways'); assert.equal(ST.readView(st), null);
  assert.equal(ST.readView(null), null);
  const broken = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } };
  assert.equal(ST.readView(broken), null); ST.writeView('3d', broken);
});

// ---------------------------------------------------------------- tips

const said = (w) => w.events.filter((e) => e.type === 'tip');
// secs of the tip pass; the tips it gave, in order
function coach(w, secs, each = () => {}) { const out = []; for (let i = 0; i < secs * 60; i++) { w.c.time += 1 / 60; w.t += 1 / 60; each(i); tipsTick(w, 1 / 60); out.push(...said(w)); w.events.length = 0; } return out; }

test('tips: no 3D wording names a lock, a pointer or a part button, and all of them fit', () => {
  for (const k in TIPS) {
    const t = TIPS[k].text3; if (!t) continue;
    assert.ok(!/lock|point at|\{sub\}/i.test(t), `${k}: ${t}`); assert.ok(TIPS[k].text !== t);
  }
  for (const k in OBJ_TIPS_3D) assert.ok(OBJ_TIPS_3D[k].length <= 64 && !/point at/i.test(OBJ_TIPS_3D[k]));
});

test('tips: the first 3D flight teaches the sight, then the parts, then changing it; the classic lessons stay classic', () => {
  const w = freshWorld(); setFp(w, true);
  const quiet = coach(w, 40);
  assert.ok(quiet.some((e) => e.key === 'look' && /gun sight/.test(e.text)), `calm flight: ${quiet.map((e) => e.key)}`);
  const foe = dummy(w, 'fighter', 'pirates', w.player.x + 300, w.player.y);
  w.hostilesNear = true;
  const fight = coach(w, 60, () => { w.hostilesNear = foe.alive; }).map((e) => e.key);
  assert.ok(fight.includes('lock:3d') && fight.includes('part:3d'), `in a fight: ${fight}`);
  assert.ok(fight.indexOf('lock:3d') < fight.indexOf('part:3d')); assert.ok(!fight.includes('sight') && !fight.includes('lock') && !fight.includes('part'));
  crewShip(w, 'tricannon', { heavy: { id: 'swarm', mk: 1 } }); // a heavy weapon is bought
  const later = coach(w, 40);
  assert.ok(later.some((e) => e.key === 'sight' && /\{sub\}/.test(e.text) && !/heavy name/.test(e.text)), `with a heavy: ${later.map((e) => e.key)}`);
});

test('tips: a crew that knows the classic controls gets the 3D lesson once, and classic never gets one', () => {
  const w = freshWorld();
  assert.equal(tipKey(w, 'lock'), 'lock');
  const classic = coach(w, 40, () => { w.hostilesNear = true; }).map((e) => e.key);
  assert.ok(classic.includes('lock') && !classic.some((k) => k.endsWith(':3d') || k === 'look' || k === 'sight'), `${classic}`);
  setFp(w, true);
  assert.equal(tipKey(w, 'lock'), 'lock:3d'); assert.equal(tipKey(w, 'brake'), 'brake', 'the same words for both: one lesson');
  const three = coach(w, 40, () => { w.hostilesNear = true; });
  const l = three.filter((e) => e.key === 'lock:3d'); assert.equal(l.length, 1); assert.equal(l[0].text, TIPS.lock.text3);
  w.events.length = 0; tip(w, 'obj:stealth:w', 'weapons', 'WEAPONS: hold fire! Point at a guard to mark it for Helm.');
  assert.equal(said(w)[0].text, OBJ_TIPS_3D['obj:stealth:w']);
  runSteps(w, 0.1);
});
