// One-time coaching tips (40 §7): tip, tipPaced, the flight-tip pass, the swap nudge. The v1 shield-type tips
// (shield, swap) are gone; v1's shop is now tech and arrow is now fly. Phase 3 (3E) completes the registry and
// its "done when" watching; for now a live tip simply times out.
import { LINES } from './data.js';
import { TIP } from './campdata.js';
import { TECH } from './techdata.js';
import { emit } from './core.js';
import { missionHint } from './missions.js';
import { questPoint } from './legacyquests.js';
import { tierOf, techOffer, warpBlocked } from './campaign.js';

// Shows a tip once per save (40 7.1). Returns true if it was shown now. The HUD draws the tip event.
export function tip(w, key, role, text) {
  const c = w.c;
  if (!c || c.tips[key]) return false;
  c.tips[key] = Math.max(1, Math.floor(c.time));
  emit(w, { type: 'tip', key, role, text });
  w.tipLive = { key, t: TIP.live };
  return true;
}

// A tip that waits its turn: never while another tip is fresh, a dialog is open or the ship is wrecked (D10).
export function tipPaced(w, key, role, text) {
  if (w.tipT > 0 || w.dialog || !w.player || !w.player.alive) return false;
  if (!tip(w, key, role, text)) return false;
  w.tipT = TIP.gap;
  return true;
}

const PT = { x: 0, y: 0 };
// Where the crew is headed: the mission hint's point, or the v1 quest's.
function goal(w) {
  const h = missionHint(w);
  if (h && h.point) return h.point;
  return w.c.quest ? questPoint(w, w.c.quest, PT) : null;
}

const GADGET = {
  overcharge: 'ENGINEER: press {gadget} to OVERCHARGE. Shields refill fast!',
  patchup: 'ENGINEER: press {gadget} to PATCH-UP stations and hull.',
  brace: 'ENGINEER: press {gadget} to BRACE just before a big hit!',
  smokescreen: 'ENGINEER: press {gadget} for SMOKESCREEN. They lose us!',
};
const MANEUVER = {
  blink: 'HELM: press {maneuver} to BLINK. A short hop loses rockets!',
  boing: 'HELM: press {maneuver} to BOING ships and rockets away!',
  ramspeed: 'HELM: aim the prow at an enemy, then press {maneuver} to RAM!',
  afterburn: 'HELM: press {maneuver} to AFTERBURN. Speed and a fiery trail!',
};
const ready = (r) => !!r && r.charge >= r.cooldown;
const since = (c, k, s) => c.tips[k] && c.time - c.tips[k] >= s;
const paced = (w, key, role, text) => !w.c.tips[key] && tipPaced(w, key, role, text);
const NO_TECH = Object.freeze({});

// Something on this planet's tech list the crew could buy right now (checked at most once a second).
const TECH_CHECK = new WeakMap();
function techBuyable(w, c, pl) {
  if (w.t < (TECH_CHECK.get(w) || 0)) return false;
  TECH_CHECK.set(w, w.t + 1);
  for (const line of LINES) if (!techOffer(c, pl, line).why) return true;
  return false;
}

// The flight tips of 40 7.2 that phases 1 and 2 can watch, in table order; at most one per TIP.gap.
export function tipsTick(w, dt) {
  if (w.tipT > 0) w.tipT = Math.max(0, w.tipT - dt);
  if (w.tipLive && (w.tipLive.t -= dt) <= 0) w.tipLive = null;
  const c = w.c, p = w.player;
  if (!c || !p || !p.alive || w.tipT > 0 || w.dialog) return;
  const T = c.tips, held = c.quest || c.mission, near = w.nearPlanet, tech = p.tech || NO_TECH;

  if (!held && c.missionsDone === 0 && c.time >= 2 && near && tierOf(c, near.faction) !== 'HOSTILE'
    && paced(w, 'welcome', 'all', `Welcome aboard! HELM: press {hail} to hail ${near.name} and find a mission.`)) return;
  if (held && !near && paced(w, 'fly', 'helm', 'HELM: follow the yellow arrow! {thrust} makes us go faster.')) return;
  if (since(c, 'fly', 15) && !w.hostilesNear && p.power && p.power.engines < 3
    && paced(w, 'cruise', 'eng', 'ENGINEER: we are cruising. Use {power} to boost ENGINES.')) return;
  if (w.hostilesNear && paced(w, 'lock', 'weapons', 'WEAPONS: point at an enemy to lock on, then hold {fire}!')) return;
  if (since(c, 'lock', 5) && w.hostilesNear && paced(w, 'battle', 'eng', 'ENGINEER: it\'s a fight! Power to GUNS and SHIELDS.')) return;
  if (tech.heavy && TECH[tech.heavy.id] && p.heavy && p.heavy.cd <= 0 && w.lock
    && paced(w, 'heavy', 'weapons', `WEAPONS: the ${TECH[tech.heavy.id].name} is ready. Press {heavy}!`)) return;
  const gid = tech.defense && TECH[tech.defense.id] && TECH[tech.defense.id].gadget && TECH[tech.defense.id].gadget.id;
  if (gid && GADGET[gid] && ready(p.gadget) && w.hostilesNear && paced(w, 'gadget', 'eng', GADGET[gid])) return;
  const mid = tech.drive && TECH[tech.drive.id] && TECH[tech.drive.id].maneuver && TECH[tech.drive.id].maneuver.id;
  if (mid && MANEUVER[mid] && ready(p.maneuver) && (w.hostilesNear || since(c, 'fly', 30)) && paced(w, 'maneuver', 'helm', MANEUVER[mid])) return;
  if (p.hp < p.maxHp * 0.6 && paced(w, 'repair', 'eng', 'ENGINEER: hull is hurting! Hold {repair} to patch us up.')) return;
  if (p.hp < p.maxHp * 0.35 && c.cells > 0 && (p.shFore || 0) <= 0 && (p.shAft || 0) <= 0
    && paced(w, 'cell', 'eng', 'ENGINEER: emergency! Press {cell} to refill shields and guns.')) return;
  if (!T.warp && p.warp >= 100 && held && !w.hostilesNear && c.cells > 0 && !warpBlocked(w)) {
    const g = goal(w);
    if (g && Math.hypot(g.x - p.x, g.y - p.y) > 4000 && paced(w, 'warp', 'helm', 'HELM: warp drive is charged. Press {warp} for a shortcut.')) return;
  }
  if (!T.tech && c.missionsDone >= 1 && near && techBuyable(w, c, near)
    && paced(w, 'tech', 'all', 'You can afford new tech here! Hail the planet and open the TECH BAY. One item per line, so choose together.')) return;
  // the hull-perk lines (D4)
  if (p.perk === 'computer' && paced(w, 'perk:computer', 'eng', 'ENGINEER: Clever Computer! RADAR works one pip stronger.')) return;
  if (w.counters && w.counters.squishyBumps > 0 && paced(w, 'perk:squishy', 'helm', 'HELM: Squishy hull! Bumps and crashes only hurt half as much.')) return;
  if (w.counters && w.counters.feastRepairs > 0 && paced(w, 'perk:feast', 'eng', 'ENGINEER: Feast Hall! Our rations go twice as far.')) return;
}

// The swap-stations nudge after every settled mission (40 7.4).
export function nudgeSwap(w, shine) {
  w.c.flags.swapNudge = true;
  emit(w, { type: 'nudge', name: 'swap', shine: shine || [] });
}

// UI-only facts reported by main.js (decision D13).
export function tipsNote(w, what) {
  w.notes[what] = true;
}
