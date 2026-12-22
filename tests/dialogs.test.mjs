// Planet menus and the key-driven dialog helpers. Run: node tests/dialogs.test.mjs
import { test, assert } from './lib/harness.mjs';
import { freshWorld as fresh } from './lib/worlds.mjs';
import { planetDialog, choose, walk, hubNode, opt } from '../src/sim/dialogs.js';

// ---------------------------------------------------------------- v1 (assertions unchanged)

test('every planet menu and every option can be opened without errors', () => {
  const w = fresh();
  w.c.gold = 5000;
  for (const pl of w.planets) {
    const seen = new Set();
    const walkAll = (depth) => {
      const node = w.dialog;
      if (!node || depth > 3) return;
      for (let i = 0; i < node.options.length; i++) {
        w.dialog = node;
        const o = node.options[i];
        const key = node.id + '/' + o.label.replace(/\d+/g, '#');
        if (o.disabled || seen.has(key) || o.label === 'Launch') continue;
        seen.add(key);
        o.act();
        if (w.dialog && w.dialog !== node) walkAll(depth + 1);
      }
    };
    w.c.rep[pl.faction] = 80;
    w.dialog = planetDialog(w, pl);
    walkAll(0);
    w.dialog = null;
  }
});

test('every planet menu opens at every standing, two levels deep', () => {
  const ids = new Set();
  for (const rep of [-60, -10, 5, 40, 80]) {
    const w = fresh();
    w.c.gold = 5000;
    for (const pl of w.planets) {
      w.c.rep[pl.faction] = rep;
      const n = planetDialog(w, pl).options.length;
      for (let i = 0; i < n; i++) {
        w.dialog = planetDialog(w, pl);
        ids.add(w.dialog.id);
        const o = w.dialog.options[i];
        if (!o || o.disabled || o.label === 'Launch') continue;
        o.act();
        const node = w.dialog;
        if (!node) continue;
        ids.add(node.id);
        assert.ok(Array.isArray(node.options) && node.options.length, `${node.id} has options`);
        for (const p of node.options) { w.dialog = node; if (!p.disabled) p.act(); }
      }
      w.dialog = null;
    }
  }
  for (const id of ['planet', 'talk', 'missions', 'stores', 'upgrades', 'slots', 'hulls']) assert.ok(ids.has(id), `never opened ${id}`);
});

// ---------------------------------------------------------------- driving nodes by key

test('choose and walk pick options by key (v1 nodes: by label prefix)', () => {
  const w = fresh();
  const pl = w.planets.find((p) => p.id === w.c.lastPlanet);
  w.dialog = hubNode(w, pl);
  assert.equal(w.dialog.id, 'planet');
  assert.equal(choose(w, 'nothing like this'), false);
  assert.equal(w.dialog.id, 'planet');
  assert.ok(choose(w, 'Stores'));
  assert.equal(w.dialog.id, 'stores');
  assert.ok(walk(w, ['Back', 'Missions', 'Back']));
  assert.equal(w.dialog.id, 'planet');
  assert.equal(walk(w, ['Stores', 'nope', 'Back']), false);
  assert.equal(w.dialog.id, 'stores');
  w.dialog = null;
  assert.equal(choose(w, 'Stores'), false);
});

test('a key match wins over a label match, and disabled options are refused', () => {
  const w = fresh();
  let hit = '';
  w.dialog = { id: 't', options: [
    opt(null, 'Buy it', { act: () => { hit = 'label'; } }),
    opt('Buy', 'Something else', { act: () => { hit = 'key'; } }),
    opt('off', 'Off', { disabled: true, why: 'no', act: () => { hit = 'off'; } }),
  ] };
  assert.ok(choose(w, 'Buy'));
  assert.equal(hit, 'key');
  assert.equal(choose(w, 'off'), false);
  assert.equal(hit, 'key');
});
