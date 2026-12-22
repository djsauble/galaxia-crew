// Saves: round trips and the v1 saves captured from real play. Run: node tests/save.test.mjs [--full]
import { readFileSync } from 'node:fs';
import { test, assert, FULL } from './lib/harness.mjs';
import { freshWorld as fresh, runSteps } from './lib/worlds.mjs';
import { newWorld, loadGame } from '../src/sim/game.js';
import { serialize, deserialize } from '../src/sim/save.js';

const FIXTURES = JSON.parse(readFileSync(new URL('./fixtures/v1-saves.json', import.meta.url), 'utf8'));

// ---------------------------------------------------------------- v1 (assertions unchanged)

test('save round-trips', () => {
  const w = fresh('pirates');
  w.c.gold = 321; w.c.up.hull = 2;
  const c2 = deserialize(serialize(w.c));
  assert.equal(c2.gold, 321); assert.equal(c2.up.hull, 2); assert.equal(c2.origin, 'pirates');
  assert.equal(deserialize('{"nope":1}'), null);
});

// ---------------------------------------------------------------- fixtures

test('the 28 v1 fixtures are all here', () => {
  assert.equal(Object.keys(FIXTURES).length, 28);
});

test(`every v1 fixture loads and flies for ${FULL ? 60 : 10} s`, () => {
  for (const [name, str] of Object.entries(FIXTURES)) {
    const w = newWorld(7);
    const c = loadGame(w, str);
    assert.ok(c, `${name} did not load`);
    assert.ok(w.player && w.player.alive, `${name} has no ship`);
    runSteps(w, FULL ? 60 : 10);
  }
});

test('garbage never loads', () => {
  for (const s of ['', 'null', '[]', '{', '{"v":1}', '{"v":3,"origin":"pirates","hull":"destroyer"}']) assert.equal(deserialize(s), null, s);
});
