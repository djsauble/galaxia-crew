// Defense and drive items, collisions and the ram (10 §5, §6; 10 11.3 item 9; the defense and drive part of item 7).
// Unit tests: they build ships with makeShip / spawnShip and call the parts directly. Run: node tests/gadgets.test.mjs
import { test, assert } from './lib/harness.mjs';
import { createWorld, stepWorld } from '../src/sim/world.js';
import { makeShip } from '../src/sim/ships.js';
import { spawnShip } from '../src/sim/enemies.js';
import { damageShip, applyStatus } from '../src/sim/damage.js';
import { addMine } from '../src/sim/heavies.js';
import { techPassives, useGadget, useManeuver, gadgetTick, blinkDest, updatePuffs, updateClouds, updateDecoys, hiddenInSmoke } from '../src/sim/gadgets.js';
import { collideShips, collideBodies, pushOutOfBodies } from '../src/sim/collide.js';
import { HULLS } from '../src/sim/hulldata.js';
import { TECH, techMk, COMBAT_LINES } from '../src/sim/techdata.js';
import { TUNE, SUN, WORLD_R } from '../src/sim/data.js';
import { bodyVel, stationOf } from '../src/sim/core.js';

const DT = 1 / 60;
const X = 8160, Y = 4460; // open space: 2000 u from every body for the first minute (seed 7)
const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} vs ${b}`);
const evs = (w, type) => w.events.filter((e) => e.type === type);

function world(seed = 7) { return createWorld(seed); }
// The crew's ship (type 'player'), heading +x at the open spot.
function crew(w, tech = {}, o = {}) {
  const s = makeShip(w, { hull: HULLS[o.hull || 'tricannon'], isPlayer: true, team: 'P', x: X, y: Y, a: 0, tech, ...o });
  w.player = s;
  return s;
}
// A plain AI-side ship with no AI brain (so stepping never steers it): a class 1 hull unless told otherwise.
function foe(w, x, y, o = {}) {
  return makeShip(w, { hull: HULLS.tricannon, type: 'fighter', team: 'E', faction: 'men', x, y, a: Math.PI, ...o });
}
const bare = (s) => { s.shFore = s.shAft = 0; s.noRegenT = 1e9; return s; }; // no shields to soak anything
function ticks(w, s, secs) { for (let i = 0, n = Math.round(secs / DT); i < n; i++) gadgetTick(w, s, DT); }
function rocket(w, x, y, o = {}) {
  const r = { id: w.nextId++, x, y, a: 0, speed: 300, vmax: 370, turn: 2.1, life: 5, dmg: 10, mk: 1, target: null, sub: null,
    decoy: null, blind: 0, think: 0, idx: 0, volley: 0, src: Object.freeze({ srcTeam: 'E', fromPlayer: false, spar: false }), team: 'E', player: false, ...o };
  w.rockets.push(r);
  return r;
}
const shot = (w, x, y, vx, vy) => {
  const p = { x, y, vx, vy, life: 1, dmg: 5, wid: 'plasma', mk: 1, kind: 'bolt', flown: 0, mx: x, my: y, hot: 0, sub: 'engine',
    src: Object.freeze({ srcTeam: 'E', fromPlayer: false, spar: false }), team: 'E', player: false, faction: 'men', barrel: 0 };
  w.shots.push(p);
  return p;
};
const bubble = (w, x, y) => {
  const b = { id: w.nextId++, x, y, vx: -200, vy: 0, life: 2, soak: 18, soakMax: 18, dmg: 8, mk: 1, lockId: null,
    src: Object.freeze({ srcTeam: 'E', fromPlayer: false, spar: false }), team: 'E', player: false };
  w.bubbles.push(b);
  return b;
};

// ---------------------------------------------------------------- data the module reads

test('TECH carries every field gadgets.js and collide.js read, finite, at every mark and for the AI', () => {
  const need = {
    aegis: 'cd shieldMul dur surge', nanostitch: 'cd regenPause patchDur reviveInteg regenPct heal',
    plate: 'cd hullMul armor dur spiked', smoke: 'cd cloudDur cloudDrift decoySpeed decoyLife jamR jamAfter aimErrMul rocketTurnMul cloudR jam suckerPunch',
    blink: 'cd minDist step invuln blindRockets jam warpMul dist charges', springy: 'cd stun flung kegPush rocketBlind assist bounce turnMul r kick returnToSender',
    ram: 'cd window cone base perSpeed relCap pierce stationMul keep knockBase knockMin knockMax flung thrustMul dmgMul burst stun bullRush',
    boosters: 'cd puffEvery puffR puffLife puffDps trailBurnDur vmaxMul dur trailBurn kickR kickCone kick',
  };
  for (const [id, fields] of Object.entries(need)) {
    for (const mk of [1, 2, 3]) for (const f of fields.split(' ')) assert.ok(Number.isFinite(techMk(id, mk)[f]), `${id} mk${mk} ${f}`);
    assert.ok(Number.isFinite({ ...techMk(id, 1), ...TECH[id].ai }.cd), `${id} ai cd`);
  }
  for (const k of ['gadget.overcharge', 'gadget.patchup', 'gadget.brace', 'gadget.smokescreen', 'neutralBump', 'denied.gadget.cooldown',
    'denied.maneuver.blocked', 'shout.boing', 'shout.ramspeed']) assert.ok(COMBAT_LINES[k]?.text, k);
});

// ---------------------------------------------------------------- passives (10 5.1)

test('passives fold into pass and the hull stats; AI ships get none', () => {
  const w = world();
  const base = crew(w);
  const mk = (tech) => crew(w, tech);
  for (const m of [1, 2, 3]) {
    const a = mk({ defense: { id: 'aegis', mk: m } });
    assert.equal(a.shCapBase, Math.round(HULLS.tricannon.shield * techMk('aegis', m).shieldMul));
    const p = mk({ defense: { id: 'plate', mk: m } });
    assert.equal(p.maxHp, Math.round(HULLS.tricannon.hp * techMk('plate', m).hullMul));
    close(p.armor, Math.min(0.6, HULLS.tricannon.armor + techMk('plate', m).armor), 1e-9);
    const n = mk({ defense: { id: 'nanostitch', mk: m } });
    assert.equal(n.pass.regenPct, techMk('nanostitch', m).regenPct);
    const sm = mk({ defense: { id: 'smoke', mk: m } });
    assert.equal(sm.pass.aimErrMul, techMk('smoke', m).aimErrMul);
    assert.equal(sm.pass.rocketTurnMul, techMk('smoke', m).rocketTurnMul);
    assert.equal(mk({ drive: { id: 'blink', mk: m } }).pass.warpMul, techMk('blink', m).warpMul);
    const sp = mk({ drive: { id: 'springy', mk: m } });
    close(sp.turn, base.turn * techMk('springy', m).turnMul, 1e-9);
    assert.equal(sp.pass.harmlessBumps, 1);
    assert.equal(sp.pass.bounce, TECH.springy.bounce);
    close(mk({ drive: { id: 'ram', mk: m } }).accel, base.accel * techMk('ram', m).thrustMul, 1e-9);
    close(mk({ drive: { id: 'boosters', mk: m } }).vmax, base.vmax * techMk('boosters', m).vmaxMul, 1e-9);
  }
  const ai = foe(w, X, Y + 900, { tech: { defense: { id: 'plate', mk: 3 }, drive: { id: 'springy', mk: 3 } } });
  const out = techPassives(ai, {});
  assert.deepEqual([out.hullMul, out.armorAdd, out.turnMul, out.harmlessBumps], [1, 0, 1, 0]);
});

test('Nano-Stitch mends the hull by itself, but not within 3 s of a hit', () => {
  const w = world();
  const s = crew(w, { defense: { id: 'nanostitch', mk: 1 } });
  s.hp = s.maxHp * 0.5; s.lastHitT = w.t;
  ticks(w, s, 2);
  close(s.hp, s.maxHp * 0.5, 1e-9, 'paused after a hit');
  w.t += 3;
  const hp = s.hp;
  ticks(w, s, 2);
  close(s.hp - hp, s.maxHp * 0.005 * 2, 0.01, '0.5% per second');
});

// ---------------------------------------------------------------- gadgets

test('OVERCHARGE: no weak side while it runs, Surge tops both arcs up by focus, ends with gadgetEnd', () => {
  const w = world();
  const s = crew(w, { defense: { id: 'aegis', mk: 1 } });
  const hit = (t) => damageShip(w, t, t.shCap * 1.05, { x: t.x + 100, y: t.y, why: 'plasma' }); // both arcs' worth
  const plain = crew(w, { defense: { id: 'aegis', mk: 1 } });
  const aft0 = plain.shAft;
  hit(plain);
  assert.ok(plain.shFore === 0 && plain.shAft === aft0, 'without it the aft arc is untouched');
  assert.ok(useGadget(w, s));
  assert.equal(s.overT, techMk('aegis', 1).dur);
  hit(s);
  assert.ok(s.shFore === 0 && s.shAft === 0, 'the hit drained through into the aft arc');
  assert.equal(evs(w, 'gadget').at(-1).id, 'overcharge');
  assert.ok(evs(w, 'msg').some((m) => m.text === COMBAT_LINES['gadget.overcharge'].text && m.role === 'eng'));
  ticks(w, s, techMk('aegis', 1).dur + 0.05);
  assert.equal(s.overT, 0);
  assert.equal(evs(w, 'gadgetEnd').filter((e) => e.id === 'overcharge').length, 1);
  // Surge (Mk III): +30% of capacity split by focus, instantly
  const m3 = crew(w, { defense: { id: 'aegis', mk: 3 } });
  bare(m3);
  assert.ok(useGadget(w, m3));
  close(m3.shFore, 0.3 * m3.shCap * m3.foreShare, 1e-6);
  close(m3.shAft, 0.3 * m3.shCap * (1 - m3.foreShare), 1e-6);
  const m1 = crew(w, { defense: { id: 'aegis', mk: 1 } });
  bare(m1);
  useGadget(w, m1);
  assert.equal(m1.shFore + m1.shAft, 0, 'no Surge below Mk III');
});

test('gadget recharge: cooldown spent on use, refilled at the SHIELDS rate, ready announced; denials cost nothing', () => {
  const w = world();
  const s = crew(w, { defense: { id: 'plate', mk: 1 } });
  assert.ok(useGadget(w, s));
  assert.equal(s.gadget.charge, 0);
  w.events.length = 0;
  assert.equal(useGadget(w, s), false);
  assert.deepEqual(evs(w, 'denied').map((e) => [e.what, e.reason]), [['gadget', 'cooldown']]);
  assert.equal(evs(w, 'msg').length, 1);
  useGadget(w, s);
  assert.equal(evs(w, 'msg').length, 1, 'the line waits 4 s; the event does not');
  assert.equal(evs(w, 'denied').length, 2);
  s.power.shields = 4; // rate 1.5: a 24 s cooldown takes 16 s
  ticks(w, s, 15.9);
  assert.equal(evs(w, 'ready').length, 0);
  ticks(w, s, 0.2);
  assert.deepEqual(evs(w, 'ready').map((e) => [e.what, e.id]), [['gadget', 'brace']]);
  // reactor offline: no gadget (PATCH-UP excepted) and no recharge
  s.gadget.charge = 0;
  stationOf(s, 'reactor').offline = true;
  ticks(w, s, 5);
  assert.equal(s.gadget.charge, 0);
  s.gadget.charge = s.gadget.cooldown;
  w.events.length = 0;
  assert.equal(useGadget(w, s), false);
  assert.equal(evs(w, 'denied')[0].reason, 'offline');
  const none = crew(w);
  w.events.length = 0;
  assert.equal(useGadget(w, none), false);
  assert.equal(evs(w, 'denied')[0].reason, 'none');
  assert.equal(evs(w, 'msg').length, 0, 'nothing fitted is silent');
});

test('PATCH-UP: every offline station back at 60, burn and bubbles cleared, the heal runs over 6 s, reactor not needed', () => {
  const w = world();
  const s = crew(w, { defense: { id: 'nanostitch', mk: 1 } });
  for (const id of ['reactor', 'engine', 'guns']) { const st = stationOf(s, id); st.integ = 0; st.offline = true; }
  applyStatus(w, s, 'burn', 6, { dps: 5 });
  applyStatus(w, s, 'bubbled', 3, {});
  s.hp = s.maxHp * 0.4; s.lastHitT = w.t + 100; // no passive regen in the way
  assert.ok(useGadget(w, s), 'works with the reactor offline');
  for (const id of ['reactor', 'engine', 'guns']) {
    const st = stationOf(s, id);
    assert.ok(!st.offline && st.integ >= 60 && st.safeUntil > w.t, id);
  }
  assert.equal(s.burnT, 0);
  assert.equal(s.bubN, 0);
  assert.ok(evs(w, 'status').some((e) => e.id === 'burn' && !e.on));
  ticks(w, s, 6.2);
  close(s.hp, s.maxHp * (0.4 + techMk('nanostitch', 1).heal / 100), 0.01, 'heal');
  assert.equal(evs(w, 'gadgetEnd').length, 1);
});

test('Double Stitch: no station can be knocked out while a Mk III PATCH-UP runs', () => {
  const w = world();
  for (const [mk, survives] of [[1, false], [3, true]]) {
    const s = bare(crew(w, { defense: { id: 'nanostitch', mk } }));
    useGadget(w, s);
    for (let i = 0; i < 12; i++) damageShip(w, s, 6, { x: s.x + 50, y: s.y, sub: 'engine', why: 'plasma' });
    assert.equal(!stationOf(s, 'engine').offline, survives, `mk ${mk}`);
  }
});

test('BRACE: quarter damage, no stun and no kicks while braced; Spiked turns a bump back on the bumper', () => {
  const w = world();
  const s = bare(crew(w, { defense: { id: 'plate', mk: 1 } }));
  const ref = bare(crew(w, { defense: { id: 'plate', mk: 1 } }));
  useGadget(w, s);
  assert.equal(s.braceT, techMk('plate', 1).dur);
  const a = damageShip(w, s, 20, { x: s.x + 50, y: s.y, why: 'plasma' }), b = damageShip(w, ref, 20, { x: ref.x + 50, y: ref.y, why: 'plasma' });
  close(a, b * 0.25, 1e-9);
  assert.equal(applyStatus(w, s, 'stun', 1, {}), false);
  const vx = s.vx;
  const e = foe(w, s.x + 150, s.y, { tech: { drive: { id: 'springy', mk: 1 } } });
  useManeuver(w, e); // an enemy BOING
  assert.equal(s.vx, vx, 'braced ships are not kicked');
  // Spiked (Mk III): the other ship takes 3x its share and the braced ship none
  const sp = bare(crew(w, { defense: { id: 'plate', mk: 3 } }, { x: X, y: Y + 2000 }));
  useGadget(w, sp);
  const f = bare(foe(w, sp.x + 40, sp.y));
  sp.vx = 300; f.vx = 0;
  const hp = sp.hp, fhp = f.hp;
  collideShips(w, DT);
  const c = evs(w, 'collision').at(-1);
  assert.equal(c.dmgA, 0);
  close(c.dmgB, 3 * 12, 1e-9, 'three times the full share (equal sizes)');
  assert.equal(sp.hp, hp);
  close(fhp - f.hp, 36, 1e-6);
});

test('SMOKESCREEN: cloud, decoy astern, hostiles within 1400 jammed, their rockets fooled; hidden inside; Sucker Punch', () => {
  const w = world();
  const s = crew(w, { defense: { id: 'smoke', mk: 1 } });
  const nearF = foe(w, X + 1000, Y), farF = foe(w, X + 1500, Y);
  const r = rocket(w, X + 900, Y, { target: s.id });
  assert.ok(useGadget(w, s));
  const n = techMk('smoke', 1);
  assert.equal(w.clouds.length, 1);
  assert.equal(w.clouds[0].r, n.cloudR);
  assert.equal(w.decoys.length, 1);
  const d = w.decoys[0];
  assert.ok(d.x < s.x, 'decoy leaves from the stern');
  close(Math.hypot(d.vx, d.vy), n.decoySpeed, 1e-6);
  assert.ok(d.vx < 0, 'opposite the heading');
  assert.equal(nearF.jamT, n.jam);
  assert.equal(farF.jamT, 0);
  assert.equal(r.decoy, d.id);
  assert.ok(hiddenInSmoke(w, s));
  assert.ok(!hiddenInSmoke(w, nearF));
  assert.equal(evs(w, 'smoke').length, 1);
  // a hostile ship inside is jammed while inside and for 1 s after
  const inside = foe(w, X + 30, Y + 60);
  updateClouds(w, DT);
  assert.ok(inside.jamT > 0 && inside.jamT <= n.jamAfter);
  // the cloud and decoy run out
  for (let i = 0; i < 6.1 / DT; i++) { updateClouds(w, DT); updateDecoys(w, DT); }
  assert.equal(w.clouds.length, 0);
  assert.equal(w.decoys.length, 0);
  assert.ok(!hiddenInSmoke(w, s));
  // Sucker Punch (Mk III) only
  for (const [mk, on] of [[1, false], [3, true]]) {
    const q = crew(w, { defense: { id: 'smoke', mk } }, { y: Y + 2000 * mk });
    useGadget(w, q);
    updateClouds(w, DT);
    assert.equal(q.smokeFreshT > 0, on, `mk ${mk}`);
  }
});

// ---------------------------------------------------------------- maneuvers

test('BLINK: jumps its distance along the stick, keeps velocity, invulnerable, rockets blinded, aimers jammed', () => {
  const w = world();
  for (const mk of [1, 2, 3]) {
    const s = crew(w, { drive: { id: 'blink', mk } }, { y: Y + 1500 * (mk - 1) });
    s.vx = 50; s.vy = 20; s.ctl.heading = Math.PI / 2;
    const x0 = s.x, y0 = s.y;
    assert.ok(useManeuver(w, s));
    close(s.x, x0, 1e-6); close(s.y - y0, techMk('blink', mk).dist, 1e-6);
    assert.deepEqual([s.vx, s.vy, s.a], [50, 20, 0]);
    assert.equal(s.invuln, techMk('blink', mk).invuln);
    const ev = evs(w, 'maneuver').at(-1);
    assert.deepEqual([ev.id, ev.fromX, ev.fromY, ev.toX, ev.toY], ['blink', x0, y0, s.x, s.y]);
  }
  const s = crew(w, { drive: { id: 'blink', mk: 1 } }, { x: X - 3000 });
  const r = rocket(w, s.x + 500, s.y, { target: s.id });
  const aimer = foe(w, s.x + 700, s.y, { ai: { target: s.id, mode: 'hunt' } });
  useManeuver(w, s);
  assert.equal(r.blind, techMk('blink', 1).blindRockets);
  assert.equal(aimer.jamT, techMk('blink', 1).jam);
});

test('blinkDest steps back from what is in the way and refuses when nothing is clear; Double Blink holds two', () => {
  const w = world();
  const s = crew(w, { drive: { id: 'blink', mk: 1 } });
  foe(w, X + 420, Y); // a ship where the full jump would land
  const out = { x: 0, y: 0 };
  assert.ok(blinkDest(w, s, 0, 420, out));
  assert.ok(out.x - X < 420 - 26 - 26 + 1 && out.x - X >= 120);
  // boxed in by the sun's heat: nothing clear
  s.x = SUN.heatR + 60; s.y = 0;
  assert.equal(blinkDest(w, s, Math.PI, 420, out), false);
  w.events.length = 0;
  const charge = s.maneuver.charge;
  s.ctl.heading = Math.PI;
  assert.equal(useManeuver(w, s), false);
  assert.equal(evs(w, 'denied')[0].reason, 'blocked');
  assert.equal(evs(w, 'msg')[0].text, COMBAT_LINES['denied.maneuver.blocked'].text);
  assert.equal(s.maneuver.charge, charge, 'no cooldown spent');
  // never into a planet, the edge or an armed mine's trigger ring
  const p = w.planets[0];
  const q = crew(w, { drive: { id: 'blink', mk: 1 } }, { x: p.x - p.radius - 200, y: p.y });
  assert.ok(blinkDest(w, q, 0, 420, out));
  assert.ok(Math.hypot(out.x - p.x, out.y - p.y) > p.radius + q.radius + 20);
  const m = addMine(w, { x: X + 300, y: Y + 3000 });
  m.armed = true;
  const k = crew(w, { drive: { id: 'blink', mk: 1 } }, { x: X, y: Y + 3000 });
  assert.ok(blinkDest(w, k, 0, 420, out));
  assert.ok(Math.hypot(out.x - m.x, out.y - m.y) >= m.trig || out.x > m.x + m.trig);
  const e = crew(w, {}, { x: WORLD_R - 50, y: 0 });
  assert.equal(blinkDest(w, e, 0, 420, out), false);
  e.x = WORLD_R - 125; // an AI's 380 u blink: 380, 350 ... 140 are past the edge, the 120 u floor is still tried
  assert.ok(blinkDest(w, e, 0, 380, out));
  close(out.x - e.x, techMk('blink', 1).minDist, 1e-9);
  // Double Blink: two in a row at Mk III, the third waits
  const d = crew(w, { drive: { id: 'blink', mk: 3 } }, { y: Y - 2000 });
  assert.equal(d.maneuver.charge, 2 * d.maneuver.cooldown);
  assert.ok(useManeuver(w, d));
  assert.ok(useManeuver(w, d));
  w.events.length = 0;
  assert.equal(useManeuver(w, d), false);
  assert.equal(evs(w, 'denied')[0].reason, 'cooldown');
});

test('BOING: shoves and stuns ships in range, blinds and turns rockets, pushes kegs, pops bubbles; turrets stay put', () => {
  const w = world();
  const s = crew(w, { drive: { id: 'springy', mk: 1 } });
  const n = techMk('springy', 1);
  const f = foe(w, X + 150, Y), out = foe(w, X + 500, Y);
  const t = spawnShip(w, 'turret', 'men', 'E', X, Y - 200, 3);
  const tx = t.x, ty = t.y;
  const r = rocket(w, X + 100, Y + 100, { target: s.id });
  const m = addMine(w, { x: X - 120, y: Y });
  const b = bubble(w, X + 80, Y - 40);
  assert.ok(useManeuver(w, s));
  const sd = 150 - f.radius;
  close(f.vx, n.kick * (1 - 0.5 * sd / n.r), 1e-6, 'kick (heft 1)');
  assert.equal(f.stunT, n.stun);
  assert.equal(f.flungT, n.flung);
  assert.equal(out.vx, 0);
  assert.equal(out.stunT, 0);
  assert.deepEqual([t.x, t.y], [tx, ty]);
  assert.ok(t.stunT > 0, 'a turret in range is stunned');
  close(r.a, Math.atan2(100, 100), 1e-9);
  assert.equal(r.blind, n.rocketBlind);
  close(m.vx, -n.kegPush, 1e-9);
  assert.equal(m.blowT, null, 'shoved, not set off');
  assert.ok(!w.bubbles.includes(b));
  assert.deepEqual(evs(w, 'bubblePop').map((e) => e.why), ['burst']);
  assert.equal(evs(w, 'maneuver').at(-1).r, n.r);
  assert.ok(evs(w, 'fling').some((e) => e.ship === f));
});

test('BOING shoves neutrals harmlessly; Return to Sender (Mk III) flips enemy shots and bubbles to our side', () => {
  const w = world();
  const s = crew(w, { drive: { id: 'springy', mk: 3 } });
  const nb = foe(w, X + 200, Y, { team: 'N' });
  const hp = nb.hp, grudge = nb.grudge;
  const p = shot(w, X + 100, Y, -500, 0), b = bubble(w, X - 60, Y);
  useManeuver(w, s);
  assert.ok(nb.vx > 0, 'shoved');
  assert.deepEqual([nb.hp, nb.grudge, nb.stunT], [hp, grudge, 0]);
  assert.deepEqual([p.vx, p.team, p.player, p.sub], [500, 'P', true, null]);
  assert.equal(p.src.fromPlayer, true);
  assert.ok(w.bubbles.includes(b), 'flipped, not popped');
  assert.deepEqual([b.vx, b.team], [200, 'P']);
});

test('every maneuver pops its own ship free of bubbles; engine offline or stunned denies it', () => {
  const w = world();
  const s = crew(w, { drive: { id: 'springy', mk: 1 } });
  applyStatus(w, s, 'bubbled', 3, {});
  assert.ok(s.bubN > 0);
  useManeuver(w, s);
  assert.equal(s.bubN, 0);
  s.maneuver.charge = s.maneuver.cooldown;
  stationOf(s, 'engine').offline = true;
  w.events.length = 0;
  assert.equal(useManeuver(w, s), false);
  assert.equal(evs(w, 'denied')[0].reason, 'offline');
  stationOf(s, 'engine').offline = false;
  s.stunT = 0.5;
  w.events.length = 0;
  assert.equal(useManeuver(w, s), false);
  assert.equal(evs(w, 'denied')[0].reason, 'stunned');
  assert.equal(evs(w, 'msg').length, 0, 'stunned is silent');
});

test('AFTERBURN: a puff every 0.12 s for the burn, trail burns enemies (never its owner), pops rockets, sets off kegs', () => {
  const w = world();
  const s = crew(w, { drive: { id: 'boosters', mk: 1 } });
  const n = techMk('boosters', 1);
  assert.ok(useManeuver(w, s));
  assert.equal(s.afterT, n.dur);
  ticks(w, s, n.dur + 0.1);
  close(w.puffs.length, Math.ceil(n.dur / n.puffEvery), 1, 'puff count');
  assert.equal(evs(w, 'trailLit').length, 1);
  assert.ok(evs(w, 'maneuverEnd').some((e) => e.id === 'afterburn' && !e.hit));
  assert.equal(s.afterT, 0);
  const p = w.puffs[0];
  assert.deepEqual([p.r, p.dur, p.dps, p.burnDps], [n.puffR, n.puffLife, n.puffDps, n.trailBurn]);
  const f = bare(foe(w, p.x, p.y));
  const hp = f.hp, mine = s.hp;
  updatePuffs(w, DT);
  close(hp - f.hp, n.puffDps * DT, 1e-9, 'one dose per burn per tick, however many puffs overlap');
  assert.equal(f.burnT, n.trailBurnDur);
  assert.equal(f.burnDps, n.trailBurn);
  assert.equal(s.hp, mine);
  const r = rocket(w, p.x, p.y);
  const k = addMine(w, { x: p.x + 20, y: p.y });
  updatePuffs(w, DT);
  assert.ok(!w.rockets.includes(r));
  assert.ok(k.blowT != null);
  for (let i = 0; i < n.puffLife / DT + 5; i++) updatePuffs(w, DT);
  assert.equal(w.puffs.length, 0);
});

test('Kick-Start (Mk III): ignition kicks and burns enemies close behind, not those ahead; AI trails use the AI factors', () => {
  const w = world();
  const s = crew(w, { drive: { id: 'boosters', mk: 3 } });
  const back = foe(w, X - 100, Y), ahead = foe(w, X + 100, Y);
  useManeuver(w, s);
  assert.ok(back.vx < 0 && back.burnT > 0);
  assert.ok(ahead.vx === 0 && ahead.burnT === 0);
  const ai = foe(w, X, Y + 2000, { type: 'frigate', K: 2, dmgMul: 1.2, heavyMul: 0.6, tech: { drive: { id: 'boosters', mk: 3 } } });
  useManeuver(w, ai);
  ticks(w, ai, 0.2);
  const q = w.puffs.find((e) => e.owner === ai.id);
  close(q.dps, techMk('boosters', 1).puffDps * 2 * TUNE.aiHeavyMul * 1.2 * 0.6, 1e-9);
  close(ai.afterT + 0.2, techMk('boosters', 1).dur, 1e-6, 'Mk I duration');
});

test('RAMMING SPEED: big speed-scaled armor-piercing hit, knockback and stun; the rammer is unhurt and slows', () => {
  const w = world();
  const s = crew(w, { drive: { id: 'ram', mk: 1 } });
  const v = bare(foe(w, X + 40, Y));
  assert.ok(useManeuver(w, s));
  assert.equal(s.ramT, techMk('ram', 1).burst);
  s.vx = 500; s.vy = 0;
  const hp = s.hp, sh = s.shFore + s.shAft, vhp = v.hp;
  w.events.length = 0;
  collideShips(w, DT);
  const ev = evs(w, 'ram')[0];
  assert.ok(ev, 'rammed');
  const n = techMk('ram', 1);
  close(ev.dmg, (n.base + n.perSpeed * 500) * 1 * n.dmgMul, 1e-6, 'ram damage');
  close(vhp - v.hp, ev.dmg, 1e-6);
  assert.deepEqual([ev.rammer, ev.victim, ev.byPlayer, ev.rel], [s, v, true, 500]);
  assert.equal(v.stunT, n.stun);
  assert.equal(v.flungT, n.flung);
  close(v.vx, n.knockBase, 1e-6, 'knockback along the heading');
  assert.deepEqual([s.hp, s.shFore + s.shAft], [hp, sh]);
  close(s.vx, 500 * n.keep, 1e-6);
  assert.deepEqual([s.ramT, s.ramWinT], [0, n.window]);
  assert.ok(evs(w, 'maneuverEnd').some((e) => e.id === 'ramspeed' && e.hit));
  assert.equal(w.counters.rams, 1);
  assert.equal(evs(w, 'collision').length, 0, 'the bounce is skipped for the ram');
});

test('the ram scales with speed (capped), class and mark; the AI version with aiRamMul x ramMul; Bull Rush refills', () => {
  const w = world();
  const ramAt = (s, v, rel) => {
    s.ramT = 1; s.vx = rel; s.vy = 0; v.x = s.x + 0.8 * (s.radius + v.radius); v.y = s.y; v.vx = v.vy = 0;
    w.events.length = 0;
    collideShips(w, DT);
    return evs(w, 'ram')[0].dmg;
  };
  const n = techMk('ram', 1);
  const c1 = crew(w, { drive: { id: 'ram', mk: 1 } });
  close(ramAt(c1, bare(foe(w, 0, 0, { maxHp: 1e6 })), 900), (n.base + n.perSpeed * n.relCap), 1e-6, 'rel capped at 700');
  const c3 = crew(w, { drive: { id: 'ram', mk: 3 } }, { y: Y + 500 });
  close(ramAt(c3, bare(foe(w, 0, 0, { maxHp: 1e6 })), 300), (n.base + n.perSpeed * 300) * techMk('ram', 3).dmgMul, 1e-6, 'Mk III x1.4');
  const big = crew(w, { drive: { id: 'ram', mk: 1 } }, { hull: 'men2', y: Y + 1000 });
  close(ramAt(big, bare(foe(w, 0, 0, { maxHp: 1e6 })), 300), (n.base + n.perSpeed * 300) * 2, 1e-6, 'class 2: K = 2');
  const ai = foe(w, X, Y + 1500, { a: 0, ramMul: 0.7, tech: { drive: { id: 'ram', mk: 3 } } });
  const crewV = bare(crew(w, {}, { y: Y + 1500, maxHp: 1e6 }));
  crewV.maxHp = 1e6; crewV.hp = 1e6;
  close(ramAt(ai, crewV, 300), (n.base + n.perSpeed * 300) * TUNE.aiRamMul * 0.7, 1e-6, 'AI: Mk I x aiRamMul x ramMul');
  assert.ok(crewV.stunT <= TUNE.stunCapPlayer, 'the crew is stunned at most 1 s');
  // Bull Rush: popping the target refills the maneuver
  for (const [mk, refill] of [[1, false], [3, true]]) {
    const r = crew(w, { drive: { id: 'ram', mk } }, { y: Y - 1000 * mk });
    assert.ok(useManeuver(w, r));
    const vic = bare(foe(w, 0, 0));
    vic.hp = 5;
    ramAt(r, vic, 400);
    assert.equal(vic.alive, false);
    assert.equal(r.maneuver.charge >= r.maneuver.cooldown, refill, `mk ${mk}`);
  }
});

test('a ram outside the front cone is a harmless side-swipe and the charge carries on; the burst ends with the engine', () => {
  const w = world();
  const s = crew(w, { drive: { id: 'ram', mk: 1 } });
  const v = bare(foe(w, X, Y + 40));
  useManeuver(w, s);
  s.vx = 0; s.vy = 400;
  const hp = v.hp;
  collideShips(w, DT);
  assert.equal(evs(w, 'ram').length, 0);
  assert.equal(v.hp, hp);
  assert.ok(s.ramT > 0, 'the charge continues');
  const c = evs(w, 'collision').at(-1);
  assert.ok(c && c.dmgA === 0 && c.dmgB === 0);
  stationOf(s, 'engine').offline = true;
  gadgetTick(w, s, DT);
  assert.equal(s.ramT, 0);
  assert.ok(evs(w, 'maneuverEnd').some((e) => e.id === 'ramspeed' && !e.hit));
});

test('ramming a structure: the rammer bounces clear and the structure does not move', () => {
  const w = world();
  const s = crew(w, { drive: { id: 'ram', mk: 1 } });
  const t = spawnShip(w, 'turret', 'men', 'E', X + 40, Y, 3);
  const tx = t.x, ty = t.y;
  useManeuver(w, s);
  s.vx = 400;
  collideShips(w, DT);
  assert.ok(evs(w, 'ram').length === 1);
  assert.deepEqual([t.x, t.y, t.vx || 0], [tx, ty, 0]);
  assert.ok(s.vx < 0, 'bounced back off it');
});

// ---------------------------------------------------------------- plain collisions (10 6.1)

test('plain collision: both hostile ships hurt, the smaller more; allies and bystanders are not hurt', () => {
  const w = world();
  const s = bare(crew(w));
  const f = bare(foe(w, X + 30, Y, { radius: 20 }));
  s.vx = 300;
  const hp = s.hp, fhp = f.hp;
  collideShips(w, DT);
  const c = evs(w, 'collision')[0];
  const E = Math.min(TUNE.collideCap, TUNE.collideK * (300 - TUNE.collideMinRel));
  close(c.dmgA, E * (2 * 400 / (676 + 400)), 1e-9); // the size rule: 26 vs 20
  close(c.dmgB, E * (2 * 676 / (676 + 400)), 1e-9);
  assert.ok(Math.round(c.dmgA) === 9 && Math.round(c.dmgB) === 15, 'the 10 6.1 table');
  close(hp - s.hp, c.dmgA, 1e-9);
  close(fhp - f.hp, c.dmgB, 1e-9);
  assert.ok(s.vx < 300 && f.vx > 0, 'bounced');
  assert.ok(Math.hypot(f.x - s.x, f.y - s.y) >= 0.85 * 46 - 1e-6, 'separated');
  // the cooldown: no second damaging bump at once
  s.vx = 300; f.vx = 0; f.x = s.x + 30; f.y = s.y;
  collideShips(w, DT);
  assert.equal(evs(w, 'collision').length, 1);
  // allies: a bounce and nothing else
  const a = bare(crew(w, {}, { y: Y + 600 })), b = bare(makeShip(w, { hull: HULLS.tricannon, team: 'P', x: X + 30, y: Y + 600 }));
  a.vx = 300;
  collideShips(w, DT);
  assert.equal(evs(w, 'collision').length, 1);
  assert.equal(a.hp, a.maxHp);
  assert.equal(b.hp, b.maxHp);
  assert.ok(b.vx > 0);
});

test('bumping a bystander hurts only the crew, and it says so once', () => {
  const w = world();
  const s = bare(crew(w));
  const nb = bare(foe(w, X + 40, Y, { team: 'N', name: 'Sir Buttons' }));
  s.vx = 300;
  collideShips(w, DT);
  const c = evs(w, 'collision')[0];
  assert.ok(c.dmgA > 0 && c.dmgB === 0);
  assert.equal(nb.hp, nb.maxHp);
  assert.equal(nb.grudge, 0, 'no grudge from a bump');
  assert.deepEqual(evs(w, 'msg').map((m) => m.text), ['Sir Buttons: "Hey! Watch it!"']);
  s.bumpCd = nb.bumpCd = 0; s.vx = 300; s.x = nb.x - 40; s.y = nb.y;
  collideShips(w, DT);
  assert.equal(evs(w, 'msg').length, 1);
});

test('Springy Thrusters: bumps are harmless either way (BOUNCE), crashes too, and the bounce off bodies is livelier', () => {
  const w = world();
  const s = bare(crew(w, { drive: { id: 'springy', mk: 1 } }));
  const f = bare(foe(w, X + 40, Y));
  s.vx = 400;
  collideShips(w, DT);
  const c = evs(w, 'collision')[0];
  assert.deepEqual([c.dmgA, c.dmgB, c.boing], [0, 0, true]);
  assert.deepEqual([s.hp, f.hp], [s.maxHp, f.maxHp]);
  // a ship bumping a Springy ship takes nothing either
  const g = bare(foe(w, X, Y + 800)), t = bare(crew(w, { drive: { id: 'springy', mk: 1 } }, { x: X + 40, y: Y + 800 }));
  g.vx = 400; g.a = 0;
  collideShips(w, DT);
  assert.deepEqual([g.hp, t.hp], [g.maxHp, t.maxHp]);
  // crash into a planet: no damage, bounce 1.8 instead of 1.45
  for (const [tech, e] of [[{}, 1.45], [{ drive: { id: 'springy', mk: 1 } }, TECH.springy.bounce]]) {
    const pl = w.planets[1], v = bodyVel(pl, w.t, {});
    const q = crew(w, tech, { x: pl.x - pl.radius - 20, y: pl.y });
    q.vx = v.x + 400; q.vy = v.y;
    const hp = q.hp, sh = q.shFore + q.shAft;
    w.events.length = 0;
    collideBodies(w, q, DT);
    const cr = evs(w, 'crash')[0];
    close(q.vx - v.x, 400 - e * 400, 1e-6, 'restitution');
    if (e > 1.5) { assert.deepEqual([cr.dmg, cr.boing, q.hp, q.shFore + q.shAft], [0, true, hp, sh]); }
    else { close(cr.dmg, Math.min(TUNE.crashCap, (400 - 110) * 0.1), 1e-9); assert.ok(cr.hard && q.shFore + q.shAft + q.hp < sh + hp); }
  }
});

test('ships bounce off structures, which never move; structures take the small share', () => {
  const w = world();
  const s = bare(crew(w));
  const types = ['turret', 'outpost', 'gen'];
  types.forEach((type, i) => {
    const st = spawnShip(w, type, 'men', 'E', X + 1000 * i, Y + 1500, 3);
    const x0 = st.x, y0 = st.y;
    s.x = st.x - 0.8 * (s.radius + st.radius); s.y = st.y; s.vx = 300; s.vy = 0; s.bumpCd = 0;
    w.events.length = 0;
    collideShips(w, DT);
    const c = evs(w, 'collision')[0];
    assert.ok(c, type);
    const E = Math.min(TUNE.collideCap, TUNE.collideK * (300 - TUNE.collideMinRel));
    close(c.dmgA, E * 1.75, 1e-9, type);
    close(c.dmgB, E * 0.25, 1e-9, type);
    assert.deepEqual([st.x, st.y], [x0, y0], type);
    assert.ok(s.vx < 0, `${type}: reflected`);
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y));
  });
  // two structures never collide
  const a = spawnShip(w, 'turret', 'men', 'E', X, Y - 1500, 3), b = spawnShip(w, 'turret', 'men', 'E', X + 10, Y - 1500, 3);
  collideShips(w, DT);
  assert.deepEqual([a.x, b.x], [X, X + 10]);
});

// ---------------------------------------------------------------- bodies

test('the crew crashes into planets, asteroids and rocks (capped), feels the sun, and is pushed back from the edge', () => {
  const w = world();
  const pl = w.planets[2], v = bodyVel(pl, w.t, {});
  const s = crew(w, {}, { x: pl.x + pl.radius + 15, y: pl.y });
  s.vx = v.x - 1200; s.vy = v.y;
  collideBodies(w, s, DT);
  assert.equal(evs(w, 'crash')[0].dmg, TUNE.crashCap);
  assert.ok(s.vx - v.x > 0, 'bounced off');
  const a = w.asteroids[0];
  const q = crew(w, {}, { x: a.x - a.radius - 10, y: a.y });
  const av = bodyVel(a, w.t, {});
  q.vx = av.x + 300; q.vy = av.y;
  w.events.length = 0;
  collideBodies(w, q, DT);
  close(evs(w, 'crash')[0].dmg, 19, 1e-9);
  w.props.push({ id: w.nextId++, kind: 'rock', x: X, y: Y + 3000, vx: 30, vy: 0, r: 60 });
  const k = crew(w, {}, { x: X - 70, y: Y + 3000 });
  k.vx = 30 + 250;
  w.events.length = 0;
  collideBodies(w, k, DT);
  close(evs(w, 'crash')[0].dmg, (250 - 110) * 0.1, 1e-9, 'the rock\'s drift is the reference');
  const hot = crew(w, {}, { x: SUN.radius + 100, y: 0 });
  const total = hot.hp + hot.shFore + hot.shAft;
  collideBodies(w, hot, DT);
  assert.ok(hot.sunWarn && hot.hp + hot.shFore + hot.shAft < total);
  const edge = crew(w, {}, { x: WORLD_R + 100, y: 0 });
  collideBodies(w, edge, DT);
  assert.ok(edge.edgeWarn && edge.vx < 0);
  // squishy hulls take half
  const sq = crew(w, {}, { hull: 'plush2', x: pl.x + pl.radius + 25, y: pl.y });
  bare(sq);
  sq.vx = v.x - 400; sq.vy = v.y;
  const hp = sq.hp;
  w.events.length = 0;
  collideBodies(w, sq, DT);
  close(hp - sq.hp, Math.min(TUNE.crashCap, (400 - 110) * 0.1) * 0.5 * (1 - sq.armor), 1e-6);
});

test('AI ships are pushed out of planets; a flung AI ship bounces off asteroids; structures never move', () => {
  const w = world();
  const pl = w.planets[0];
  const f = foe(w, pl.x + 10, pl.y);
  pushOutOfBodies(w, f);
  assert.ok(Math.hypot(f.x - pl.x, f.y - pl.y) >= pl.radius + f.radius - 1e-6);
  const t = spawnShip(w, 'turret', 'men', 'E', pl.x + 5, pl.y, 3);
  const tx = t.x;
  pushOutOfBodies(w, t);
  collideBodies(w, t, DT);
  assert.equal(t.x, tx);
  const a = w.asteroids[3], av = bodyVel(a, w.t, {});
  const g = foe(w, a.x - a.radius - 10, a.y);
  g.flungT = 2; g.vx = av.x + 300; g.vy = av.y;
  const hp = g.hp;
  collideBodies(w, g, DT);
  assert.ok(g.vx - av.x < 0, 'bounced');
  assert.equal(g.hp, hp, 'no bonk damage (90 11.1)');
});

// ---------------------------------------------------------------- every mark's headline numbers

test('headline numbers at every mark: durations, radius, kick, burst, stun, heal, trail burn', () => {
  for (const mk of [1, 2, 3]) {
    const w = world();
    const at = (tech, o = {}) => crew(w, tech, o);
    const a = at({ defense: { id: 'aegis', mk } });
    useGadget(w, a);
    assert.equal(a.overT, techMk('aegis', mk).dur);
    const p = at({ defense: { id: 'plate', mk } });
    useGadget(w, p);
    assert.equal(p.braceT, techMk('plate', mk).dur);
    const sm = at({ defense: { id: 'smoke', mk } }, { y: Y + 4000 });
    const f = foe(w, sm.x + 900, sm.y);
    useGadget(w, sm);
    assert.equal(w.clouds.at(-1).r, techMk('smoke', mk).cloudR);
    assert.equal(f.jamT, techMk('smoke', mk).jam);
    const n = bare(at({ defense: { id: 'nanostitch', mk } }, { y: Y - 4000 }));
    n.hp = n.maxHp * 0.2; n.lastHitT = w.t + 100;
    useGadget(w, n);
    ticks(w, n, 6.1);
    close(n.hp, n.maxHp * (0.2 + techMk('nanostitch', mk).heal / 100), 0.01, `patch-up mk${mk}`);
    const b = at({ drive: { id: 'springy', mk } }, { x: X - 3000 });
    const g = foe(w, b.x + 26 + 100, b.y);
    useManeuver(w, b);
    const S = techMk('springy', mk);
    assert.equal(evs(w, 'maneuver').at(-1).r, S.r);
    close(g.vx, S.kick * (1 - 0.5 * 100 / S.r), 1e-6, `kick mk${mk}`);
    const r = at({ drive: { id: 'ram', mk } }, { x: X + 3000 });
    useManeuver(w, r);
    assert.equal(r.ramT, techMk('ram', mk).burst);
    const v = bare(foe(w, r.x + 40, r.y, { maxHp: 1e6 }));
    r.vx = 300;
    collideShips(w, DT);
    assert.equal(v.stunT, techMk('ram', mk).stun);
    const ab = at({ drive: { id: 'boosters', mk } }, { x: X + 3000, y: Y + 3000 });
    useManeuver(w, ab);
    assert.equal(ab.afterT, techMk('boosters', mk).dur);
    gadgetTick(w, ab, DT);
    assert.equal(w.puffs.at(-1).burnDps, techMk('boosters', mk).trailBurn);
  }
});

// ---------------------------------------------------------------- the AI side and the whole loop

test('AI gadgets use Mk I with the ai numbers and no perks; a stunned AI ship cannot use either', () => {
  const w = world();
  const a = foe(w, X, Y, { tech: { defense: { id: 'nanostitch', mk: 3 } } });
  assert.equal(a.gadget.cooldown, TECH.nanostitch.ai.cd);
  a.hp = a.maxHp * 0.5; a.lastHitT = w.t + 100;
  assert.ok(useGadget(w, a));
  ticks(w, a, 6.2);
  close(a.hp, a.maxHp * (0.5 + TECH.nanostitch.ai.heal / 100), 0.01);
  const b = foe(w, X, Y + 600, { tech: { defense: { id: 'aegis', mk: 3 }, drive: { id: 'blink', mk: 3 } } });
  bare(b);
  assert.ok(useGadget(w, b));
  assert.equal(b.overT, TECH.aegis.ai.dur);
  assert.equal(b.shFore + b.shAft, 0, 'no Surge');
  assert.equal(b.maneuver.charges, 1, 'no Double Blink');
  const c = foe(w, X, Y + 1200, { tech: { defense: { id: 'plate', mk: 1 }, drive: { id: 'springy', mk: 1 } } });
  c.stunT = 1;
  w.events.length = 0;
  assert.equal(useGadget(w, c), false);
  assert.equal(useManeuver(w, c), false);
  assert.equal(evs(w, 'denied').length, 0, 'AI refusals are silent');
});

test('every defense and drive item on every player hull runs 10 s of world steps with presses: no throw, finite, in caps', () => {
  const items = ['aegis', 'nanostitch', 'plate', 'smoke', 'blink', 'springy', 'ram', 'boosters'];
  Object.keys(HULLS).forEach((hull, h) => items.forEach((id, k) => {
    const mk = 1 + ((h + k) % 3); // every mark of every item, spread over the hulls
    const w = world(11);
    const line = TECH[id].line;
    const s = crew(w, { [line]: { id, mk } }, { hull });
    const foes = [foe(w, X + 160, Y), foe(w, X - 200, Y + 60), spawnShip(w, 'turret', 'men', 'E', X + 260, Y - 160, 3)];
    for (let i = 0; i < 600; i++) {
      s.ctl.thrust = 1; s.ctl.heading = (i / 60) % 6.28;
      if (i % 20 === 0) { s.ctl.gadget = true; s.ctl.maneuver = true; }
      for (const f of foes) if (f.alive && f.tech) { f.ctl.thrust = 1; f.ctl.heading = Math.atan2(s.y - f.y, s.x - f.x); }
      stepWorld(w, DT);
      w.events.length = 0;
    }
    for (const o of w.ships) for (const f of ['x', 'y', 'vx', 'vy', 'hp', 'shFore', 'shAft']) assert.ok(Number.isFinite(o[f]), `${hull} ${id} mk${mk} ${f}`);
    assert.ok(w.puffs.length <= 96 && w.clouds.length <= 6 && w.decoys.length <= 6, `${hull} ${id} caps`);
    assert.ok(w.counters[line === 'defense' ? 'gadgetUses' : 'maneuverUses'] > 0, `${hull} ${id} mk${mk} used`);
  }));
});

test('list caps: a full list skips the new cloud, decoy or puff and nothing is evicted', () => {
  const w = world();
  const s = crew(w, { defense: { id: 'smoke', mk: 1 }, drive: { id: 'boosters', mk: 1 } });
  for (let i = 0; i < 8; i++) { s.gadget.charge = s.gadget.cooldown; useGadget(w, s); }
  assert.equal(w.clouds.length, 6);
  assert.equal(w.decoys.length, 6);
  for (let i = 0; i < 6; i++) { s.maneuver.charge = s.maneuver.cooldown; useManeuver(w, s); ticks(w, s, 2.6); }
  assert.equal(w.puffs.length, 96);
  assert.ok(new Set(w.puffs.map((p) => p.burnId)).size >= 4, 'the oldest burns stay');
});
