// One-time coaching messages, aimed at whoever holds the relevant station.
import { TIP } from './campdata.js';
import { say } from './core.js';
import { questPoint } from './campaign.js';

// Shows a tip once per save. Returns true if it was shown now.
export function tip(w, key, role, text) {
  const tips = w.c.tips || (w.c.tips = {});
  if (tips[key]) return false;
  tips[key] = 1;
  say(w, text, 'info', role);
  return true;
}

// A tip that waits its turn: never while another tip is fresh, a dialog is open or the ship is wrecked.
export function tipPaced(w, key, role, text) {
  if (w.tipT > 0 || w.dialog || !w.player || !w.player.alive) return false;
  if (!tip(w, key, role, text)) return false;
  w.tipT = TIP.gap;
  return true;
}

export function tipsTick(w, dt) {
  if (w.tipT > 0) w.tipT = Math.max(0, w.tipT - dt); // the paced-tip gap (D10)
  const c = w.c, p = w.player;
  const tips = c.tips || (c.tips = {});
  if (c.quest && !w.nearPlanet) tip(w, 'arrow', 'helm', 'Helm: follow the yellow MISSION arrow.');
  if (w.hostilesNear) {
    if (tip(w, 'lock', 'weapons', 'Weapons: point at an enemy to lock on, then hold fire!')) return;
    if (c.time - (tips.lockT || (tips.lockT = c.time)) > 6) tip(w, 'shield', 'eng', 'Engineer: set shields to the kind of fire hitting you.');
    const lock = w.lock;
    if (lock && lock.shield > 5 && tips.shield) {
      const slot = p.slots[p.ctl.slot];
      if (slot && slot.weapon === 'plasma' && lock.shieldMode === 'E' && p.slots.some((s) => s.weapon === 'missile')) tip(w, 'swap', 'weapons', 'Their ENERGY shield soaks up plasma. Try missiles!');
    }
  }
  if (p.hp < p.maxHp * 0.6) tip(w, 'repair', 'eng', 'Engineer: select HULL and hold repair to patch us up.');
  if (p.warp >= 100 && c.quest && !w.hostilesNear && c.cells > 0) {
    const pt = questPoint(w, c.quest);
    if (c.quest.type !== 'delivery' && Math.hypot(pt.x - p.x, pt.y - p.y) > 4000) tip(w, 'warp', 'helm', 'Helm: warp drive is charged. Open the warp map for a shortcut.');
  }
  if (c.gold >= 120 && c.questsDone >= 1 && w.nearPlanet) tip(w, 'shop', 'all', 'You can afford an upgrade! Hail the planet and visit Upgrades.');
}

// The swap-stations nudge after a mission (40 7.4). Phase 3.
export function nudgeSwap() {}

// UI-only facts reported by main.js (decision D13).
export function tipsNote(w, what) {
  w.notes[what] = true;
}
