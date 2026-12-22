// Tech bay, shipyard and refit (40 5.6 to 5.8, 90 7.2): the six nodes, the cells of the 4 × 4 grid, and the small
// node kit dialogs.js shares. dialogs.js imports this file (the hub opens these nodes), so this file never imports
// dialogs.js or tips.js (90 1.3 allows import cycles only through campaign.js): the hub, the service node and the
// menu tip are handed over by linkMenus() whenever dialogs.js builds a hub. Every purchase and every strip goes
// through a confirm node; nothing changes before `yes`. Building a node never draws from w.rng or changes state.
// Every word is camptext.js's (read through the namespace, so a renamed table cannot stop the sim from loading).
import { FACTIONS, FACTION_IDS, LINES, PLANETS } from './data.js';
import { PLANET_INFO } from './campdata.js';
import * as TX from './camptext.js';
import { HULLS } from './hulldata.js';
import { TECH, TECH_GRID, techPrice, techGate, ordnanceCap } from './techdata.js';
import { emit, say } from './core.js';
import { refreshStats } from './ships.js';
import { tierOf, priceAt, refitRate, makePlayerShip, refitPlayerShip, syncHull } from './campaign.js';

// ---------------------------------------------------------------- the node kit (shared with dialogs.js)

export const PNAME = Object.freeze(Object.fromEntries(PLANETS.map((p) => [p.id, p.name])));
const PROW = Object.fromEntries(PLANETS.map((p) => [p.id, p]));
const LINE_ROLE = { gun: 'weapons', heavy: 'weapons', defense: 'eng', drive: 'helm' };
export const roman = (mk) => ['', 'I', 'II', 'III'][mk] || '';

// Fills {name} tokens from v; tokens v does not name (the verb tokens {fire}, {heavy} ...) stay for the HUD.
export const fill = (s, v) => String(s).replace(/\{([A-Za-z][\w ]*)\}/g, (m, k) => (v && v[k] != null ? String(v[k]) : m));

// An option (90 7.1): disabled is a bool; why is set only on a disabled option.
export const opt = (key, label, extra = {}) => ({ key, label, ...extra, disabled: !!extra.disabled, why: extra.disabled ? extra.why || null : null });

export const speakerAt = (pl, mood = 'happy') => {
  const L = PLANET_INFO[pl.id].leader;
  return { faction: pl.faction, name: L.name, v: L.v, mood };
};

// A node in the 90 7.1 shape. o.back is the key of the no-change exit (its index lands in node.back).
export function mkNode(id, kind, pl, text, options, o = {}) {
  const i = o.back != null ? options.findIndex((x) => x.key === o.back) : -1;
  return {
    id, kind, planet: pl ? pl.id : null,
    title: o.title ?? (pl ? fill(TX.MENU.title, { planet: pl.name, roleName: PLANET_INFO[pl.id].roleName }) : ''),
    speaker: o.speaker ?? (pl ? speakerAt(pl, o.mood || 'happy') : null),
    text, options, back: i >= 0 ? i : null, data: o.data ?? {},
    big: !!o.big, incoming: !!o.incoming,
  };
}

// Takes gold for an act (40 5.1 rule 12): coin when gold changes hands, deny when it cannot. false: refused.
export function pay(w, cost) {
  const c = w.c;
  if (!(cost >= 0) || cost > c.gold) { emit(w, { type: 'ui', name: 'deny' }); return false; }
  c.gold -= cost; c.stats.goldSpent += cost;
  if (cost > 0) emit(w, { type: 'ui', name: 'coin' });
  return true;
}
export const deny = (w) => emit(w, { type: 'ui', name: 'deny' });

// dialogs.js hands over what lives in files this one may not import (see the header).
const LINK = { hub: null, service: null, tip: null };
export function linkMenus(hub, service, menuTip) { LINK.hub = hub; LINK.service = service; LINK.tip = menuTip; }
const backToHub = (w, pl) => opt('back', TX.MENU.back, { act: () => { w.dialog = LINK.hub ? LINK.hub(w, pl) : null; } });

// ---------------------------------------------------------------- shared reads

export const planetOf = (p) => (typeof p === 'string' ? PROW[p] : p);
const clsOf = (c) => HULLS[c.hull].cls;
const recOf = (c) => c.ships[c.hull];
const entry = (t) => (t ? { id: t.id, mk: t.mk } : null);
// The ship-shaped tech of a hangar record (the stock Plasma Repeater on an empty gun line).
export const techOf = (r) => ({ gun: entry(r.tech.gun) || { id: 'plasma', mk: 1 }, heavy: entry(r.tech.heavy), defense: entry(r.tech.defense), drive: entry(r.tech.drive) });
// A preview (90 7.2): exactly the argument of scene.renderPreview.
export const preview = (c, pl, hull, tech, extra = null) => ({ hull, tech, livery: c.livery, accent: FACTIONS[pl.faction].color, ...extra });
const trusts = (c, pl) => { const t = tierOf(c, pl.faction); return t !== 'WARY' && t !== 'HOSTILE'; };
const hasYard = (pl) => !!PLANET_INFO[pl.id].yard;
const marksSold = (pl) => (PLANET_INFO[pl.id].tech === 'full' ? [1, 2, 3] : [1]);
const refundOf = (t, rate) => (t ? Math.floor((t.paid || 0) * rate) : 0);
const gold = (n) => fill(TX.MENU.gold, { n });
const takenWhy = (line, t) => fill(TX.WHY.line, { LINE: TX.LINE_LABEL[line], other: TECH[t.id].name });
const soldAtWhy = (f) => {
  const ps = FACTIONS[f].planets;
  return ps.length < 2 ? TX.WHY.soldAtRock : fill(TX.WHY.soldAt, { a: PNAME[ps[0]], b: PNAME[ps[1]] });
};

// ---------------------------------------------------------------- the tech grid (40 5.6)

// One cell of the grid for the ship being flown, as seen from planet (an id or a planet record). Pure; tips and
// the UI may call it too.
export function techCell(c, planet, line, faction) {
  const pl = planetOf(planet), id = TECH_GRID[line][faction], T = TECH[id], have = recOf(c).tech[line], W = TX.WHY;
  const mk = have && have.id === id ? have.mk : 0;
  const cell = {
    faction, id, name: T.name, desc: T.desc, mk, state: 'elsewhere', nextMk: mk < 3 ? mk + 1 : 0, price: null, why: null,
    soldAt: FACTIONS[faction].planets.slice(), optKey: null,
  };
  const lab = PNAME[FACTIONS[faction].lab];
  if (faction === pl.faction) { // this planet's column: the gate table, first failing rule
    const tier = tierOf(c, faction), g = techGate(recOf(c).tech, line, faction, tier, marksSold(pl));
    cell.optKey = `buy:${line}`;
    cell.nextMk = g.mk;
    cell.price = g.mk ? priceAt(c, pl, 'tech', techPrice(line, g.mk, clsOf(c))) : null;
    cell.state = g.state;
    if (g.state === 'locked-rep') cell.why = tier === 'WARY' || tier === 'HOSTILE' ? W.trust : g.mk === 3 ? W.allies : W.friendly;
    else if (g.state === 'locked-line') cell.why = takenWhy(line, have);
    else if (g.state === 'max') cell.why = W.max;
    else if (g.state === 'locked-yard') cell.why = fill(W.yard, { lab });
    else if (c.gold < cell.price) cell.why = W.gold;
  } else if (mk) {
    cell.state = 'installed';
    cell.why = mk < 3 ? fill(W.upgradeAt, { lab }) : W.max;
  } else if (have) {
    cell.state = 'locked-line';
    cell.why = takenWhy(line, have);
  } else cell.why = soldAtWhy(faction);
  return cell;
}

const buyable = (cell) => cell.state === 'buy' && !cell.why;

// Where a confirm or the refit node goes back to: 'tech', 'refit-yard', 'refit-service', 'yard' or 'service'.
function backTo(w, pl, to) {
  if (to === 'tech') return techNode(w, pl);
  if (to === 'refit-service') return refitNode(w, pl, 'service');
  if (to === 'refit-yard') return refitNode(w, pl, 'yard');
  if (to === 'service' && LINK.service) return LINK.service(w, pl);
  return yardNode(w, pl);
}

// strip:<line> (40 5.8): the same option in the tech bay and the refit node; its confirm returns to `to`.
function stripOpt(w, pl, line, to) {
  const c = w.c, t = recOf(c).tech[line], R = TX.MENU.refit, refund = refundOf(t, refitRate(pl));
  const why = !trusts(c, pl) ? TX.WHY.trust : !t ? TX.WHY.nothing : null;
  const label = t ? fill(R.line, { LINE: TX.LINE_LABEL[line], item: TECH[t.id].name, mk: roman(t.mk) })
    : fill(line === 'gun' ? R.stock : R.empty, { LINE: TX.LINE_LABEL[line] });
  return opt(`strip:${line}`, label, {
    sub: why || fill(R.sub, { refund }), disabled: !!why, why,
    act: () => {
      if (recOf(c).tech[line] && trusts(c, pl)) { w.dialog = refitConfirmNode(w, pl, line, to); return; }
      deny(w);
      w.dialog = backTo(w, pl, to);
    },
  });
}

export function techNode(w, planet) {
  const c = w.c, pl = planetOf(planet), f = pl.faction, r = recOf(c), h = HULLS[c.hull], M = TX.MENU.tech;
  const refit = hasYard(pl) && trusts(c, pl), rate = refit ? refitRate(pl) : null;
  const mine = FACTION_IDS.indexOf(f), tech = techOf(r);
  const lines = LINES.map((line) => {
    const t = r.tech[line];
    return {
      line, label: TX.LINE_LABEL[line], role: LINE_ROLE[line],
      installed: t ? { id: t.id, name: TECH[t.id].name, faction: TECH[t.id].faction, mk: t.mk, paid: t.paid || 0, refund: refit ? refundOf(t, rate) : null } : null,
      stripKey: refit && t ? `strip:${line}` : null,
      cells: FACTION_IDS.map((g) => techCell(c, pl, line, g)),
    };
  });
  const opts = lines.map(({ line, cells }) => {
    const cell = cells[mine], T = TECH[cell.id], mk = cell.nextMk || cell.mk || 1, ok = buyable(cell);
    return opt(`buy:${line}`, fill(M.buy, { item: cell.name, mk: roman(mk) }), {
      sub: cell.state === 'buy' ? gold(cell.price) : cell.why,
      hint: [T.desc, T.card[mk - 1]].filter(Boolean).join('\n'), // the shop line and the mark's card line
      cost: cell.state === 'buy' ? cell.price : undefined, // taken by techConfirm's yes, never by this option
      disabled: !ok, why: cell.why,
      preview: preview(c, pl, c.hull, { ...tech, [line]: cell.nextMk ? { id: cell.id, mk: cell.nextMk } : tech[line] }, { highlight: line }),
      act: () => {
        if (buyable(techCell(c, pl, line, f))) { w.dialog = techConfirmNode(w, pl, line); return; }
        deny(w);
        w.dialog = techNode(w, pl);
      },
    });
  });
  if (hasYard(pl)) for (const line of LINES) opts.push(stripOpt(w, pl, line, 'tech'));
  opts.push(backToHub(w, pl));
  return mkNode('tech', 'tech', pl, TX.TECH_LINE[pl.id], opts, {
    back: 'back',
    data: {
      hull: c.hull, hullName: h.name, cls: h.cls, column: f, marksSold: marksSold(pl), canRefit: refit, refundRate: rate,
      labPlanet: FACTIONS[f].lab, lines, preview: preview(c, pl, c.hull, tech),
    },
  });
}

export function techConfirmNode(w, planet, line) {
  const c = w.c, pl = planetOf(planet), cell = techCell(c, pl, line, pl.faction), M = TX.MENU.tech;
  const mk = cell.nextMk || cell.mk || 1, price = cell.price || 0, first = mk === 1, ok = buyable(cell);
  const text = first
    ? fill(M.confirm1, { item: cell.name, LINE: TX.LINE_LABEL[line], line: TX.LINE_WORD[line] }) + (line === 'gun' ? ` ${M.confirmGun}` : '')
    : fill(M.confirmUp, { item: cell.name, mk: roman(mk), price });
  const opts = [
    opt('no', first ? M.no1 : M.noUp, { act: () => { w.dialog = techNode(w, pl); } }),
    opt('yes', first ? M.yes1 : M.yesUp, { cost: price, disabled: !ok, why: cell.why, act: () => buyTech(w, pl, line) }),
  ];
  return mkNode('techConfirm', 'confirm', pl, text, opts, {
    back: 'no', title: fill(M.buy, { item: cell.name, mk: roman(mk) }), data: { cost: price, line, id: cell.id, mk },
  });
}

// Fits an item at a mark on the ship being flown, full and ready, and tells everyone: a purchase, or a part found on a
// wild world (wilds.js). paid: what the line has cost so far (a refit pays a share of it back).
export function grantTech(w, line, id, mk, paid) {
  const c = w.c, F = TX.MENU.fitted, item = TECH[id].name;
  recOf(c).tech[line] = { id, mk, paid };
  if (mk === 1 && TECH[id].usesOrdnance) c.ordnance = Math.max(c.ordnance, ordnanceCap(clsOf(c))); // a free first rack
  refitPlayerShip(w);
  emit(w, { type: 'install', line, id, mk });
  say(w, mk === 1 ? fill(F[line], { item }) : fill(F.up, { item, mk: roman(mk) }), 'good');
}

function buyTech(w, pl, line) {
  const c = w.c, cell = techCell(c, pl, line, pl.faction);
  if (!buyable(cell)) { deny(w); w.dialog = techNode(w, pl); return; }
  if (!pay(w, cell.price)) { w.dialog = techNode(w, pl); return; }
  const old = recOf(c).tech[line];
  grantTech(w, line, cell.id, cell.nextMk, (old && old.id === cell.id ? old.paid || 0 : 0) + cell.price);
  w.dialog = techNode(w, pl);
}

// ---------------------------------------------------------------- shipyard and hangar (40 5.7, 20 §2)

// The hull's numbers as the sim's stat refresh makes them, on a scratch ship that never joins the world.
function statsOf(h, tech, bonusPips) {
  const s = {
    isPlayer: true, type: 'player', hull: h, cls: h.cls, tech, pass: {}, alive: true, hp: 1, maxHp: 1, bonusPips,
    shFore: 0, shAft: 0, foreShare: 0.5, power: { guns: 2, engines: 2, shields: 2, radar: 1 },
    heavy: { cd: 0, cdMax: 0, live: [] }, gadget: { charge: 0, cooldown: 0, charges: 1 }, maneuver: { charge: 0, cooldown: 0, charges: 1 },
  };
  refreshStats(s);
  return { hp: s.maxHp, shield: s.shCapBase, armor: s.armor, accel: s.accel, turn: s.turn, vmax: s.vmax, barrels: h.K, pips: s.pips };
}

// The hull option's hint: the bias line, the description, the stat block and the perk sentence (20 1.4, D19).
const STAT = 'HULL {hp} · SHIELDS {shield} · ARMOR {armor}% · GUNS ×{K} {barrels} · POWER {pips} pips';
const hullHint = (h) => [h.bias, h.desc, fill(STAT, {
  hp: h.hp, shield: h.shield, armor: Math.round(h.armor * 100), K: h.K, barrels: h.K > 1 ? 'barrels' : 'barrel', pips: h.pips,
}), `PERK ${h.perkLine}`].join('\n');

// Why a hull for sale here cannot be bought at this tier (null: it can).
function hullGate(c, pl, h) {
  const t = tierOf(c, pl.faction), W = TX.WHY;
  if (t === 'WARY' || t === 'HOSTILE') return W.trust;
  if (h.cls === 2 && t !== 'FRIENDLY' && t !== 'ALLIED') return W.friendly;
  if (h.cls === 3 && t !== 'ALLIED') return W.allies;
  return null;
}

// The crew's hulls, the one being flown first.
const owned = (c) => Object.keys(c.ships).filter((id) => HULLS[id]).sort((a, b) => (a === c.hull ? -1 : b === c.hull ? 1 : 0));

export function yardNode(w, planet) {
  const c = w.c, pl = planetOf(planet), info = PLANET_INFO[pl.id], p = w.player, Y = TX.MENU.yard;
  const bonus = (p && p.bonusPips) || 0, rate = refitRate(pl);
  const sale = [], hangar = [], compare = {}, opts = [];
  for (const id of info.hulls) {
    if (c.ships[id]) continue;
    const h = HULLS[id], price = priceAt(c, pl, 'hull', h.price), gate = hullGate(c, pl, h);
    const state = gate ? 'gate' : c.gold < price ? 'dear' : 'buy', why = gate || (state === 'dear' ? TX.WHY.gold : null);
    const pv = preview(c, pl, id, {});
    sale.push({ id, name: h.name, cls: h.cls, faction: h.faction, price, state, why, optKey: `hull:${id}`, preview: pv });
    compare[id] = statsOf(h, techOf({ tech: {} }), bonus); // stock
    opts.push(opt(`hull:${id}`, fill(Y.hull, { name: h.name, n: h.cls }), {
      sub: gate || gold(price), hint: hullHint(h), cost: price, disabled: state !== 'buy', why, preview: pv,
      act: () => {
        if (!hullGate(c, pl, h) && c.gold >= priceAt(c, pl, 'hull', h.price)) { w.dialog = yardConfirmNode(w, pl, id); return; }
        deny(w);
        w.dialog = yardNode(w, pl);
      },
    }));
  }
  const ids = owned(c);
  const named = (t) => (t ? { id: t.id, name: TECH[t.id].name, mk: t.mk } : null);
  for (const id of ids) {
    const h = HULLS[id], r = c.ships[id], cur = id === c.hull;
    const hp = cur && p && p.alive && p.maxHp > 0 ? Math.min(1, p.hp / p.maxHp) : r.hp;
    const k = LINES.filter((l) => r.tech[l]).length, tech = techOf(r), pv = preview(c, pl, id, tech);
    hangar.push({
      id, name: h.name, cls: h.cls, faction: h.faction, current: cur, hp, optKey: `fly:${id}`,
      tech: { gun: named(r.tech.gun), heavy: named(r.tech.heavy), defense: named(r.tech.defense), drive: named(r.tech.drive) }, preview: pv,
    });
    compare[id] = statsOf(h, tech, bonus); // as fitted
    opts.push(opt(`fly:${id}`, fill(Y.hull, { name: h.name, n: h.cls }), {
      sub: cur ? TX.WHY.flying : fill(Y.hangarSub, { k, pct: Math.round(hp * 100) }), disabled: cur, why: TX.WHY.flying, preview: pv,
      act: () => flyHull(w, pl, id),
    }));
  }
  opts.push(opt('refit', Y.refit, { sub: fill(Y.refitSub, { pct: Math.round(rate * 100) }), act: () => { w.dialog = refitNode(w, pl, 'yard'); } }));
  opts.push(backToHub(w, pl));
  const text = `${TX.YARD_LINE[pl.id] || ''}\n${fill(Y.fleet, { owned: ids.length })}`;
  return mkNode('yard', 'yard', pl, text, opts, {
    back: 'back', data: { sale, hangar, flying: c.hull, fleet: { owned: ids.length, total: 7 }, refitRate: rate, compare },
  });
}

export function yardConfirmNode(w, planet, hullId) {
  const c = w.c, pl = planetOf(planet), h = HULLS[hullId], price = priceAt(c, pl, 'hull', h.price), Y = TX.MENU.yard;
  const why = hullGate(c, pl, h) || (c.gold < price ? TX.WHY.gold : null);
  const opts = [
    opt('no', Y.no, { act: () => { w.dialog = yardNode(w, pl); } }),
    opt('yes', Y.yes, { cost: price, disabled: !!why, why, act: () => buyHull(w, pl, hullId) }),
  ];
  const text = fill(Y.confirm, { name: h.name, price, old: HULLS[c.hull].name });
  return mkNode('yardConfirm', 'confirm', pl, text, opts, { back: 'no', title: fill(Y.hull, { name: h.name, n: h.cls }), data: { cost: price, hull: hullId } });
}

function buyHull(w, pl, id) {
  const c = w.c, h = HULLS[id], Y = TX.MENU.yard, price = priceAt(c, pl, 'hull', h.price);
  if (c.ships[id] || hullGate(c, pl, h)) { deny(w); w.dialog = yardNode(w, pl); return; }
  if (!pay(w, price)) { w.dialog = yardNode(w, pl); return; }
  syncHull(c, w.player); // the old ship goes to the hangar with its damage
  c.ships[id] = { tech: { gun: null, heavy: null, defense: null, drive: null }, hp: 1, paid: price };
  c.hull = id;
  c.offers = {}; // the level cap may have changed (20 8.1)
  makePlayerShip(w, pl);
  emit(w, { type: 'hullBuy', id });
  say(w, fill(Y.bought, { name: h.name }), 'good');
  if (LINK.tip) LINK.tip(w, 'newhull');
  if (owned(c).length >= 7 && !c.flags.fleetDone) { c.flags.fleetDone = 1; say(w, Y.fleetDone, 'good'); }
  w.dialog = yardNode(w, pl);
}

// Swapping is free and immediate (no confirm): the current ship keeps its damage in the hangar, the other comes out
// at its own hull fraction with full arcs and launch power, and the dock's ordnance top-up applies (40 5.7).
function flyHull(w, pl, id) {
  const c = w.c;
  if (id === c.hull || !c.ships[id]) { deny(w); w.dialog = yardNode(w, pl); return; }
  syncHull(c, w.player);
  c.hull = id;
  c.offers = {};
  makePlayerShip(w, pl);
  const heavy = c.ships[id].tech.heavy;
  if (heavy && TECH[heavy.id] && TECH[heavy.id].usesOrdnance && c.ordnance < 4) c.ordnance = 4;
  say(w, fill(TX.MENU.yard.flown, { name: HULLS[id].name }), 'good');
  w.dialog = yardNode(w, pl);
}

// ---------------------------------------------------------------- refit (40 5.8)

// from: 'yard' (the shipyard's Refit row) or 'service' (Grizzelda's Great Reforge); back returns there.
export function refitNode(w, planet, from = 'yard') {
  const c = w.c, pl = planetOf(planet), r = recOf(c), rate = refitRate(pl);
  const lines = LINES.map((line) => {
    const t = r.tech[line];
    return {
      line, label: TX.LINE_LABEL[line], id: t ? t.id : null, name: t ? TECH[t.id].name : null, mk: t ? t.mk : 0,
      paid: t ? t.paid || 0 : 0, refund: refundOf(t, rate), optKey: `strip:${line}`,
    };
  });
  const svc = from === 'service';
  const opts = LINES.map((line) => stripOpt(w, pl, line, svc ? 'refit-service' : 'refit-yard'));
  opts.push(opt('back', TX.MENU.back, { act: () => { w.dialog = backTo(w, pl, svc ? 'service' : 'yard'); } }));
  // preview: the ship as fitted (the tech bay's own), for the refit screen's 3D window
  return mkNode('refit', 'refit', pl, fill(TX.MENU.refit.text, { pct: Math.round(rate * 100) }), opts, {
    back: 'back', data: { rate, lines, preview: preview(c, pl, c.hull, techOf(r)) },
  });
}

// from: 'tech' when opened from the tech bay's strip options; otherwise the refit node it came from ('yard' or
// 'service', also written 'refit-yard' / 'refit-service'). Both options return there.
export function refitConfirmNode(w, planet, line, from = 'yard') {
  const c = w.c, pl = planetOf(planet), t = recOf(c).tech[line], R = TX.MENU.refit;
  const to = from === 'tech' ? 'tech' : from === 'service' || from === 'refit-service' ? 'refit-service' : 'refit-yard';
  const refund = refundOf(t, refitRate(pl));
  const why = !trusts(c, pl) ? TX.WHY.trust : !t ? TX.WHY.nothing : null;
  const text = t
    ? fill(R.confirm, { item: TECH[t.id].name, mk: roman(t.mk), hull: HULLS[c.hull].name, refund, left: line === 'gun' ? R.leftStock : R.leftEmpty })
    : fill(R.text, { pct: Math.round(refitRate(pl) * 100) });
  const opts = [
    opt('no', R.no, { act: () => { w.dialog = backTo(w, pl, to); } }),
    opt('yes', R.yes, { disabled: !!why, why, act: () => stripLine(w, pl, line, to) }),
  ];
  const title = t ? fill(R.line, { LINE: TX.LINE_LABEL[line], item: TECH[t.id].name, mk: roman(t.mk) }) : TX.LINE_LABEL[line];
  return mkNode('refitConfirm', 'confirm', pl, text, opts, { back: 'no', title, data: { line, id: t ? t.id : null, refund } });
}

function stripLine(w, pl, line, to) {
  const c = w.c, r = recOf(c), t = r.tech[line];
  if (!t || !trusts(c, pl)) { deny(w); w.dialog = backTo(w, pl, to); return; }
  const refund = refundOf(t, refitRate(pl)); // the planet's rate, whichever door the crew came in by (40 4.2)
  c.gold += refund;
  r.tech[line] = null;
  refitPlayerShip(w);
  emit(w, { type: 'refit', line, id: t.id });
  say(w, fill(TX.MENU.refit.stripped, { item: TECH[t.id].name, refund }), 'info');
  w.dialog = backTo(w, pl, to);
}
