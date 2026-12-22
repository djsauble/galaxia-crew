// Enemy and NPC ships: presets, spawning one ship or a ring of them, squad lists.
import { TAU } from './util.js';
import { FACTIONS, HULLS } from './data.js';
import { THREAT } from './fleetdata.js';
import { SQUADS } from './missiondata.js';
import { makeShip } from './ships.js';

export const PRESETS = {
  scout: { hull: 'scout', weapons: ['plasma'], ai: { style: 'strafe', range: 380, burst: [0.7, 1.4], err: 0.17 }, bounty: 8 },
  tri: { hull: 'tricannon', weapons: ['plasma'], ai: { style: 'strafe', range: 460, burst: [0.8, 1.5], err: 0.14 }, hpMul: 0.8, bounty: 15 },
  destroyer: { hull: 'destroyer', weapons: null, ai: { style: 'broadside', range: 500, burst: [1.1, 1.7], err: 0.13 }, hpMul: 0.8, bounty: 25 },
  freighter: { hull: 'freighter', weapons: ['plasma'], ai: { style: 'haul', range: 500, burst: [0.5, 2.2], err: 0.25 }, bounty: 30 },
  dread: { hull: 'dreadnought', weapons: null, ai: { style: 'broadside', range: 600, burst: [1.6, 1.3], err: 0.1 }, hpMul: 3.0, shieldMul: 1.8, scale: 1.25, bounty: 150, boss: true },
};

const FACTION_LOADOUT = {
  destroyer: { men: ['disint', 'plasma'], plush: ['missile', 'nano'], fantasy: ['plasma', 'ram'], pirates: ['plasma', 'ram'] },
  dread: { men: ['disint', 'plasma', 'missile'], plush: ['missile', 'nano', 'plasma'], fantasy: ['plasma', 'ram', 'missile'], pirates: ['plasma', 'ram', 'missile'] },
};

export function spawnShip(w, type, faction, team, x, y, level = 1, extra = {}) {
  const p = PRESETS[type];
  const weapons = p.weapons || FACTION_LOADOUT[type][faction];
  const lv = Math.max(0, level - 1);
  const s = makeShip(w, {
    hull: p.hull, faction, team, x, y, a: extra.a ?? w.rng.range(0, TAU),
    slots: weapons, scale: p.scale, boss: p.boss,
    hpMul: (p.hpMul || 1) * (1 + 0.08 * lv) * (extra.hpMul || 1),
    shieldMul: (p.shieldMul || 1) * (1 + 0.08 * lv),
    dmgMul: (1 + 0.06 * lv) * (extra.dmgMul || 1),
    bounty: Math.round(p.bounty * (1 + 0.15 * lv)),
    name: extra.name || `${FACTIONS[faction].short} ${HULLS[p.hull].name}`,
    questId: extra.questId, tag: extra.tag,
  });
  s.type = type;
  const style = weapons.includes('ram') && type === 'destroyer' ? 'charge' : p.ai.style;
  s.ai = {
    ...p.ai, style, mode: extra.mode || 'patrol', home: extra.home || null, homeR: extra.homeR || 500,
    dest: extra.dest || null, think: w.rng.range(0, 0.4), target: null, decoy: null,
    burstT: w.rng.range(0, 2), firing: false, aimErr: 0, dir: w.rng.sign(), phase: w.rng.range(0, TAU),
    breakT: 0, leaveT: 0,
  };
  if (style === 'charge') { s.ai.err = 0.22; s.ai.burst = [0.8, 1.9]; } // rammers are brawlers, not marksmen
  return s;
}

// A ring of ships around (cx, cy).
export function spawnGroup(w, types, faction, team, cx, cy, level, extra, spread = 260) {
  const out = [];
  types.forEach((t, i) => {
    const a = (i / Math.max(1, types.length)) * TAU + w.rng.range(0, 0.6);
    const r = types.length > 1 ? spread : 0;
    out.push(spawnShip(w, t, faction, team, cx + Math.cos(a) * r, cy + Math.sin(a) * r, level, { ...extra }));
  });
  return out;
}

// Squad row k of a shape (30 1.12). Phase 1 adds the fleet substitutions of 20 6.2.
export function buildSquad(shape, k) {
  const rows = SQUADS[shape];
  if (!rows || !(k > 0)) return [];
  return [...rows[Math.min(Math.ceil(k), rows.length) - 1]];
}

export function squadThreat(types) {
  let n = 0;
  for (const t of types) n += THREAT[t] || 0;
  return n;
}
