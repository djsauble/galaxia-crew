// localStorage wrapper (40 10.1, 90 D33): the save keys, the v1 migration write-back, the trophies key and the view key.
// DOM-free at import time; every call takes an optional store (anything with getItem/setItem/removeItem) so the
// Node tests can pass a fake, and every touch of storage is wrapped in try/catch (private mode, quota).
import { serialize, deserialize } from './sim/save.js';

export const SAVE_KEY = 'galaxia-crew-save-v2';
export const V1_KEY = 'galaxia-crew-save-v1';
export const BACKUP_KEY = 'galaxia-crew-save-v1-backup';
export const TROPHY_KEY = 'galaxia-crew-trophies';
export const VIEW_KEY = 'galaxia-crew-view';

const host = () => { try { return globalThis.localStorage || null; } catch { return null; } };
function get(st, k) { try { return st ? st.getItem(k) : null; } catch { return null; } }
function set(st, k, v) { try { if (st) { st.setItem(k, v); return true; } } catch { /* quota, private mode */ } return false; }
function del(st, k) { try { if (st) st.removeItem(k); } catch { /* ignore */ } }

// The campaign to continue, or null. Load order: v2; if absent or unreadable, v1 through the migration
// (deserialize migrates a v1 string). After a successful migration: write v2 at once, keep the raw v1 string
// under the backup key, then remove the v1 key, so a save is never migrated twice.
export function readSave(st = host()) {
  const v2 = get(st, SAVE_KEY);
  if (v2) {
    const c = deserialize(v2);
    if (c) return c;
  }
  const v1 = get(st, V1_KEY);
  if (!v1) return null;
  const c = deserialize(v1);
  if (!c) return null;
  let str = null;
  try { str = serialize(c); } catch { str = null; }
  if (str && set(st, SAVE_KEY, str)) {
    set(st, BACKUP_KEY, v1);
    if (get(st, BACKUP_KEY) === v1) del(st, V1_KEY);
  }
  return c;
}

// Write the campaign under the v2 key (the only key the game writes saves to). → true on success.
export function writeSave(c, st = host()) {
  if (!c) return false;
  let str;
  try { str = serialize(c); } catch { return false; }
  return set(st, SAVE_KEY, str);
}

// "Start a new crew": the v2 save goes; the trophies and the v1 backup stay.
export function wipeSave(st = host()) { del(st, SAVE_KEY); }

// Smoke and debug: drop a raw save string where the game would find it (a v1 string goes under the v1 key).
export function plantSave(str, st = host()) {
  let v = null;
  try { v = JSON.parse(str).v; } catch { return false; }
  if (Number(v) === 2) return set(st, SAVE_KEY, str);
  del(st, SAVE_KEY);
  return set(st, V1_KEY, str);
}

// Trophies: { [factionId]: true } for each faction the crew has won with (40 11).
export function readTrophies(st = host()) {
  try {
    const o = JSON.parse(get(st, TROPHY_KEY) || '{}');
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch { return {}; }
}

export function addTrophy(faction, st = host()) {
  if (!faction) return readTrophies(st);
  const t = readTrophies(st);
  t[faction] = true;
  set(st, TROPHY_KEY, JSON.stringify(t));
  return t;
}

// The view the family likes: '3d' | 'classic', or null while nobody has chosen yet (the title then points 3D out).
export function readView(st = host()) { const v = get(st, VIEW_KEY); return v === '3d' || v === 'classic' ? v : null; }
export const writeView = (v, st = host()) => set(st, VIEW_KEY, v === '3d' ? '3d' : 'classic');
