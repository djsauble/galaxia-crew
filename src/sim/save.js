// Saves: campaign state <-> string. Pure; main.js does the storage.
import { ORIGINS, HULLS } from './data.js';

export function serialize(c) {
  const q = c.quest ? { ...c.quest, state: 'travel', wave: 0 } : null;
  return JSON.stringify({ ...c, quest: q, offers: {} });
}

export function deserialize(str) {
  try {
    const c = JSON.parse(str);
    if (!c || c.v !== 1 || !ORIGINS[c.origin] || !HULLS[c.hull]) return null;
    return c;
  } catch { return null; }
}

// v2 save cleaning and the v1 migration (40 10.5, 10.6) arrive in phase 1.
export const sanitize = (o) => o;
export const migrateV1 = () => null;
