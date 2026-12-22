// storage.js (40 10.1, 90 10.4 write-back, D33) with a fake localStorage: the v1 migration writes v2 once and keeps the
// raw v1 as the backup, trophies, and every call surviving a broken store. Run: node tests/storage.test.mjs
import { readFileSync } from 'node:fs';
import { test, assert } from './lib/harness.mjs';
import * as ST from '../src/storage.js';

test('storage: DOM-free at import time; no store reads as no save', () => {
  assert.equal(ST.readSave(null), null);
  assert.equal(ST.writeSave({ v: 2 }, null), false);
});

const fakeStore = () => {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
};

test('storage: a v1 save migrates once: v2 written, the raw v1 kept as the backup, the v1 key removed', () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/v1-saves.json', import.meta.url), 'utf8'));
  const raw = Object.values(fx)[0];
  const v1 = typeof raw === 'string' ? raw : JSON.stringify(raw);
  const st = fakeStore();
  st.setItem(ST.V1_KEY, v1);
  const c = ST.readSave(st);
  assert.ok(c && c.v === 2);
  assert.ok(st.m.has(ST.SAVE_KEY) && JSON.parse(st.m.get(ST.SAVE_KEY)).v === 2);
  assert.equal(st.m.get(ST.BACKUP_KEY), v1);
  assert.ok(!st.m.has(ST.V1_KEY));
  const again = ST.readSave(st);
  assert.ok(again && again.v === 2 && st.m.get(ST.BACKUP_KEY) === v1, 'the next read is the v2 save');
  assert.ok(ST.writeSave(again, st));
  ST.wipeSave(st);
  assert.ok(!st.m.has(ST.SAVE_KEY) && st.m.has(ST.BACKUP_KEY));
  assert.ok(ST.plantSave(v1, st) && st.m.has(ST.V1_KEY));
  assert.deepEqual(ST.addTrophy('plush', st), { plush: true });
  assert.deepEqual(ST.readTrophies(st), { plush: true });
});

test('storage: every call survives a broken store (private mode, quota)', () => {
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('denied'); } };
  assert.equal(ST.readSave(bad), null);
  assert.equal(ST.writeSave({ v: 2 }, bad), false);
  ST.wipeSave(bad);
  assert.deepEqual(ST.readTrophies(bad), {});
  assert.deepEqual(ST.addTrophy('men', bad), { men: true });
  const junk = fakeStore(); junk.setItem(ST.SAVE_KEY, '{not json'); junk.setItem(ST.TROPHY_KEY, '[1,2]');
  assert.equal(ST.readSave(junk), null);
  assert.deepEqual(ST.readTrophies(junk), {});
});
