// Quick sanity tests for the simulation. Run with: npm test
import assert from 'node:assert/strict';
import { createWorld, stepWorld, DT, damageShip, spawnShip, predictPath } from '../src/sim/world.js';
import { newCampaign, startCampaign, updateCampaign, serialize, deserialize, planetDialog, hail } from '../src/sim/campaign.js';
import { applyCrew, blankControls, adjustPower } from '../src/sim/crew.js';
import { ORIGINS, POWER } from '../src/sim/data.js';
import { runMission } from './balance.mjs';
import { playCampaign } from './campaign.mjs';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const fresh = (origin = 'adventurers', seed = 3) => { const w = createWorld(seed); startCampaign(w, newCampaign(origin)); return w; };
const run = (w, secs, c = blankControls()) => { for (let t = 0; t < secs; t += DT) { applyCrew(w, c, DT); stepWorld(w, DT); updateCampaign(w, DT); w.events.length = 0; w.dialog = null; } };

test('both origins start in a stable parking orbit', () => {
  for (const o of Object.keys(ORIGINS)) {
    const w = fresh(o);
    w.c.encT = 1e9;
    const pl = w.planets.find((p) => p.id === w.c.lastPlanet);
    const d0 = Math.hypot(w.player.x - pl.x, w.player.y - pl.y);
    run(w, 60);
    const d1 = Math.hypot(w.player.x - pl.x, w.player.y - pl.y);
    assert.ok(w.player.hp === w.player.maxHp, 'no damage while idle');
    assert.ok(Math.abs(d1 - d0) < 120, `orbit drifted ${d1 - d0}`);
  }
});

test('helm: stick turns and thrusts the ship; brake stops it', () => {
  const w = fresh();
  const c = blankControls();
  c.helm.sx = 1;
  run(w, 3, c);
  assert.ok(Math.hypot(w.player.vx, w.player.vy) > 200);
  c.helm.sx = 0; c.helm.brake = 1;
  run(w, 4, c);
  assert.ok(Math.hypot(w.player.vx, w.player.vy) < 40);
});

test('power pips never exceed the reactor budget', () => {
  const w = fresh();
  const s = w.player;
  for (let i = 0; i < 40; i++) adjustPower(w, s, POWER.systems[i % 4], i % 3 ? 1 : -1);
  const total = POWER.systems.reduce((a, k) => a + s.power[k], 0);
  assert.ok(total <= s.pips);
  for (const k of POWER.systems) assert.ok(s.power[k] >= 0 && s.power[k] <= POWER.maxPer);
});

test('matched shields absorb everything; mismatched shields leak half', () => {
  const w = fresh();
  const a = spawnShip(w, 'destroyer', 'men', 'E', 9000, 9000, 1); // energy shields
  const hp = a.hp;
  damageShip(w, a, 20, 'E');
  assert.equal(a.hp, hp);
  damageShip(w, a, 20, 'K');
  assert.ok(Math.abs(hp - a.hp - 10) < 0.01);
});

test('focused fire knocks a station offline and it comes back', () => {
  const w = fresh();
  const a = spawnShip(w, 'destroyer', 'men', 'E', 9000, 9000, 1);
  a.shield = 0;
  for (let i = 0; i < 6; i++) damageShip(w, a, 8, 'K', { sub: 'engine' });
  assert.ok(a.stations.find((s) => s.kind === 'engine').offline);
  w.c.encT = 1e9; a.team = 'N';
  run(w, 9);
  assert.ok(!a.stations.find((s) => s.kind === 'engine').offline);
});

test('trajectory prediction matches where the ship actually coasts', () => {
  const w = fresh();
  w.c.encT = 1e9;
  const path = predictPath(w, w.player, 8, 480);
  run(w, 8);
  const end = path.pts[path.pts.length - 1];
  assert.ok(Math.hypot(end.x - w.player.x, end.y - w.player.y) < 25);
});

test('save round-trips', () => {
  const w = fresh('pirates');
  w.c.gold = 321; w.c.up.hull = 2;
  const c2 = deserialize(serialize(w.c));
  assert.equal(c2.gold, 321); assert.equal(c2.up.hull, 2); assert.equal(c2.origin, 'pirates');
  assert.equal(deserialize('{"nope":1}'), null);
});

test('every planet menu and every option can be opened without errors', () => {
  const w = fresh();
  w.c.gold = 5000;
  for (const pl of w.planets) {
    const seen = new Set();
    const walk = (depth) => {
      const node = w.dialog;
      if (!node || depth > 3) return;
      for (let i = 0; i < node.options.length; i++) {
        w.dialog = node;
        const o = node.options[i];
        const key = node.id + '/' + o.label.replace(/\d+/g, '#');
        if (o.disabled || seen.has(key) || o.label === 'Launch') continue;
        seen.add(key);
        o.act();
        if (w.dialog && w.dialog !== node) walk(depth + 1);
      }
    };
    w.c.rep[pl.faction] = 80;
    w.dialog = planetDialog(w, pl);
    walk(0);
    w.dialog = null;
  }
});

test('hailing needs a nearby planet', () => {
  const w = fresh();
  w.player.x = 12000; w.player.y = 3000;
  run(w, 0.1);
  assert.equal(hail(w), false);
});

test('a starter crew wins the first mission of each kind', () => {
  for (const type of ['raid', 'recon', 'battle', 'delivery']) {
    const r = runMission({ type, level: 1, skill: 'ok', seed: 42 });
    assert.ok(r.win, `${type} level 1 failed`);
  }
});

test('a bot crew can finish a whole campaign from each origin', () => {
  for (const origin of Object.keys(ORIGINS)) {
    const r = playCampaign({ skill: 'ok', origin, seed: 5 });
    assert.ok(r.won, `${origin} campaign did not finish: ${JSON.stringify(r)}`);
  }
});

console.log(`\n${n} tests passed`);
