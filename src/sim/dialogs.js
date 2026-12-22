// Planet menus (40 §5, 3.5, §11, 10.6; 90 §7): the hub and every node but the shop nodes (shopnodes.js) and the
// encounters (encounters.js), plus choose and walk, which drive any node by option key. Rules every node keeps:
// options are the only way to change anything; keys are unique and stable; a disabled option has a why; data is
// plain JSON; building a node never draws from w.rng (except the first board open after the offers were cleared)
// and never changes state; nodes are rebuilt from state after every act; every node has a no-change exit.
// Every word is camptext.js's (read through the namespace, so a renamed table cannot stop the sim from loading).
import { FACTIONS, FACTION_IDS, WAR_FACTIONS, LINES } from './data.js';
import { PLANET_INFO, REP, STORE } from './campdata.js';
import * as TX from './camptext.js';
import { HULLS, CLASS } from './hulldata.js';
import { TECH, TECH_GRID, ordnanceCap } from './techdata.js';
import { MISSIONS } from './missiondata.js';
import { emit, say } from './core.js';
import { offersFor, acceptMission, abandonMission, missionHint, missionIntel } from './missions.js';
import * as tips from './tips.js';
import {
  tierOf, priceAt, rationCap, cellCap, boardRules, storyNeed, storyReady, pledge, setRep, rivalsOf,
  applyCrewPerks, hail, swapNudgeSeen,
} from './campaign.js';
// Campaign helpers outside the 90 4.14 list (the dock's facts, launch, re-dock, home port): read through the
// namespace so this file still loads if one moves; each has a plain fallback below.
import * as camp from './campaign.js';
import {
  opt, fill, mkNode, pay, deny, linkMenus, planetOf, techOf, preview, PNAME, techNode, yardNode, refitNode,
} from './shopnodes.js';

export { opt };

// ---------------------------------------------------------------- driving nodes by key (40 5.1, 90 7.3)

export function choose(w, key) {
  const node = w.dialog;
  const o = node && node.options && node.options.find((x) => x.key === key);
  if (!o || o.disabled) return false;
  o.act();
  return true;
}

export function walk(w, keys) {
  for (const k of keys) if (!choose(w, k)) return false;
  return true;
}

// ---------------------------------------------------------------- shared pieces

const M = () => TX.MENU;

// A menu tip (40 7.3) by key, with the registry's text.
function menuTip(w, key) {
  const text = typeof tips.tipText === 'function' ? tips.tipText(key) : TX.TIPS && TX.TIPS[key] && TX.TIPS[key].text;
  if (typeof text === 'string') tips.tip(w, key, 'all', text);
}

// The shop nodes live in shopnodes.js, which cannot import this file: hand it the hub, the service node and menuTip.
const link = () => linkMenus(hubNode, serviceNode, menuTip);

const trusts = (c, f) => { const t = tierOf(c, f); return t !== 'WARY' && t !== 'HOSTILE'; };
const oathReady = (c, f) => !c.ally && !!FACTIONS[f] && c.rep[f] >= REP.trusted && c.doneBy[f] >= REP.trustedMissions;
const toHub = (w, pl, label = M().back, key = 'back') => opt(key, label, { act: () => { w.dialog = hubNode(w, pl); } });
const tierOfRep = (r) => (r < REP.hostile ? 'HOSTILE' : r < REP.neutral ? 'WARY' : r < REP.friendly ? 'NEUTRAL' : 'FRIENDLY');
const plain = (o) => JSON.parse(JSON.stringify(o));
const gold = (n) => fill(M().gold, { n });
const dockFacts = (w) => (typeof camp.dockInfo === 'function' ? camp.dockInfo(w) : null);

// The current objective line of the held mission (missionHint's text), or ''.
function goalOf(w) {
  const h = missionHint(w);
  return h && typeof h.text === 'string' ? h.text : '';
}

// Greeting choice, first match wins (40 4.3).
function greetKey(c, pl) {
  const f = pl.faction, t = tierOf(c, f), visits = c.visits[pl.id] || 0;
  if (t === 'HOSTILE' || t === 'WARY') return t;
  if (c.won === f) return 'HERO';
  if (c.homePort === pl.id) return pl.id === 'scallywag' && visits % 2 === 0 ? 'ALLIED' : 'HOME'; // the Rock is always a pirate ally's home
  if (c.ally === f) return 'ALLIED';
  if (c.ally && visits % 2 === 1) return 'OTHER';
  return t;
}
const MOOD = { HOSTILE: 'angry', WARY: 'neutral', OTHER: 'neutral' };
const greeting = (c, pl, key) => fill(TX.GREET[pl.id][key], { ally: c.ally ? FACTIONS[c.ally].short : '' });

// The hub's launch: the campaign's own (the wingman forms up), else the 40 5.3 rule written out.
function launchFrom(w) {
  if (typeof camp.launch === 'function') { camp.launch(w); return; }
  w.dialog = null;
  swapNudgeSeen(w);
  emit(w, { type: 'save' });
}

// ---------------------------------------------------------------- hub (40 5.3)

const NEXT_TIER = { HOSTILE: ['WARY', REP.hostile], WARY: ['NEUTRAL', REP.neutral], NEUTRAL: ['FRIENDLY', REP.friendly] };

export function hubNode(w, planet) {
  link();
  const c = w.c, pl = planetOf(planet), f = pl.faction, F = FACTIONS[f], info = PLANET_INFO[pl.id], tier = tierOf(c, f), H = M().hub;
  const m = c.mission, oath = oathReady(c, f), story = !m && c.ally === f && storyReady(c), startHere = !m && c.missionsDone === 0;
  const open = trusts(c, f);
  const opts = [];
  if (oath) opts.push(opt('oath', H.oath, { sub: fill(H.oathSub, { F: F.name }), tone: 'star', act: () => { w.dialog = pledgeNode(w, pl, 1); } }));
  opts.push(opt('missions', H.missions, {
    sub: m ? H.missionsHeld : story ? H.missionsStory : startHere ? H.missionsStart : H.missionsSub,
    tone: story ? 'star' : startHere ? 'nudge' : undefined,
    act: () => { w.dialog = boardNode(w, pl); },
  }));
  opts.push(opt('stores', H.stores, { sub: H.storesSub, act: () => { w.dialog = storesNode(w, pl); } }));
  opts.push(opt('tech', H.tech, {
    sub: !open ? H.techWary : info.tech === 'full' ? fill(H.techFull, { short: F.short }) : H.techBasic,
    act: () => { w.dialog = techNode(w, pl); },
  }));
  if (info.yard) opts.push(opt('yard', H.yard, { sub: H.yardSub, act: () => { w.dialog = yardNode(w, pl); } }));
  opts.push(opt('service', TX.SERVICE[info.service].name, {
    sub: serviceSub(c, pl), disabled: !open, why: TX.WHY.serviceWary, act: () => { w.dialog = serviceNode(w, pl); },
  }));
  opts.push(opt('crew', H.crew, {
    sub: c.flags.swapNudge ? H.crewNudge : H.crewSub, tone: c.flags.swapNudge ? 'nudge' : undefined,
    act: () => { swapNudgeSeen(w); emit(w, { type: 'openCrew', from: 'planet' }); w.dialog = hubNode(w, pl); },
  }));
  opts.push(opt('allegiance', H.allegiance, {
    sub: !c.ally ? fill(H.allegianceFree, { F: F.name }) : c.ally === f ? H.allegianceAlly : fill(H.allegianceOther, { ally: FACTIONS[c.ally].short }),
    act: () => { w.dialog = allegianceNode(w, pl); },
  }));
  opts.push(opt('chat', fill(H.chat, { leader: info.leader.name }), { act: () => openChat(w, pl) }));
  opts.push(opt('launch', H.launch, { act: () => launchFrom(w) }));

  // notices, in 40 5.3 order, at most three (the dock's one-shot facts come from the campaign)
  const d = dockFacts(w), here = !!d && d.planet === pl.id, N = M().notice, notices = [];
  if (oath) notices.push(fill(N.oath, { F: F.name }));
  if (story) notices.push(N.story);
  if (here && d.repaired) notices.push(N.homeRepair);
  if (here && d.topped) notices.push(fill(N.topUp, { n: d.topped }));
  if (here && d.mk2) notices.push(info.role === 'yard' ? fill(N.mk2Yard, { hull: HULLS[`${f}2`].name }) : N.mk2Lab);
  if (tier === 'WARY') notices.push(N.wary);
  if (here && d.migrated) notices.push(N.migrated);
  notices.length = Math.min(3, notices.length);

  const key = greetKey(c, pl), next = NEXT_TIER[tier];
  return mkNode('hub', 'hub', pl, [greeting(c, pl, key), ...notices].join('\n'), opts, {
    back: 'launch', mood: MOOD[key] || 'happy',
    data: {
      planet: pl.id, faction: f, tier, rep: c.rep[f], next: next ? { tier: next[0], at: next[1] } : null,
      role: info.role, roleName: info.roleName, leader: { name: info.leader.name, title: info.leader.title },
      ally: c.ally, isAllyPlanet: c.ally === f, isHome: c.homePort === pl.id, oathReady: oath,
      facilities: { tech: info.tech, yard: !!info.yard, service: info.service },
      mission: m ? { title: m.title, goal: goalOf(w) } : null,
      startHere, swapNudge: !!c.flags.swapNudge, notices,
    },
  });
}

// ---------------------------------------------------------------- fine (40 5.12, 2.6)

// lead: a line said before the greeting (the tow truck dumped the crew at a hostile planet).
export function fineNode(w, planet, lead = null) {
  const c = w.c, pl = planetOf(planet), f = pl.faction, FN = M().fine;
  const fine = c.ally && rivalsOf(c.ally).includes(f) ? REP.fineRival : REP.fine;
  const broke = c.gold < fine;
  const opts = [
    opt('pay', broke ? FN.broke : f === 'pirates' ? FN.bribe : FN.pay, {
      sub: broke ? fill(FN.brokeSub, { gold: c.gold }) : fill(FN.sub, { fine }), cost: broke ? c.gold : fine,
      act: () => {
        pay(w, Math.min(c.gold, fine)); // never refused: a broke crew turns out its pockets (2.6)
        setRep(w, f, REP.fineSetsTo, 'fine'); // WARY; the boards, patrols and HUD all hear about it
        emit(w, { type: 'ui', name: 'hail' });
        redock(w, pl);
      },
    }),
    opt('leave', FN.leave, { act: () => { w.dialog = null; if (w.player) w.player.invuln = Math.max(w.player.invuln || 0, 3); } }),
  ];
  const text = (lead ? `${lead}\n\n` : '') + TX.GREET[pl.id].HOSTILE;
  return mkNode('fine', 'fine', pl, text, opts, { back: 'leave', mood: 'angry', data: { fine, broke } });
}

// The fine is paid: dock as a normal hail would (the campaign's dock, then a mission node or the hub).
function redock(w, pl) {
  if (typeof camp.dockAndOpen === 'function') { camp.dockAndOpen(w, pl); return; }
  w.dialog = null;
  w.nearPlanet = pl;
  hail(w);
}

// ---------------------------------------------------------------- missions: board, brief, abandon (40 5.4)

export function boardNode(w, planet) {
  const c = w.c, pl = planetOf(planet), f = pl.faction, tier = tierOf(c, f), m = c.mission, B = M().board;
  const rules = boardRules(c, pl), k = HULLS[c.hull].cls, cap = CLASS.levelCap[k - 1];
  const bigger = !m && k < 3 && c.rank > cap ? { cap, need: k === 1 ? 'frigate' : 'flagship' } : null;
  const progress = c.ally ? null : { rep: c.rep[f], repNeed: REP.trusted, missions: c.doneBy[f], missionsNeed: REP.trustedMissions };
  const back = toHub(w, pl);
  if (m) {
    const h = missionHint(w), T0 = MISSIONS[m.tpl], goal = goalOf(w);
    const active = {
      uid: m.uid, tpl: m.tpl, title: m.title, giver: m.giver, giverPlanet: m.giverPlanet, target: m.target,
      gold: m.gold, bonusGold: m.bonusGold || 0, bonus: m.bonus || 'open', level: m.level, story: m.story || 0,
      stage: h ? h.stage : (m.stage | 0) + 1, stages: h ? h.stages : (T0 && T0.stages ? T0.stages.length : 1), goal,
      // the card's plan (ticked off up to stage), bonus line and the stations that shine (70 6.1), from the instance
      plan: Array.isArray(m.plan) ? m.plan : [], bonusText: m.bonusText || null, shine: Array.isArray(m.shine) ? m.shine : [],
      legend: !!m.legend,
    };
    const opts = [back, opt('abandon', B.abandon, { sub: B.abandonSub, act: () => { w.dialog = abandonConfirmNode(w, pl); } })];
    return mkNode('board', 'board', pl, fill(B.held, { title: m.title, goal }), opts, { back: 'back', data: plain({ rules, offers: [], active, progress, bigger }) });
  }
  if (!c.offers) c.offers = {};
  let offers = c.offers[pl.id];
  if (!offers) { offers = offersFor(w, pl) || []; c.offers[pl.id] = offers; } // the one rng draw a menu may make (40 5.1 rule 6)
  const opts = offers.map((o, i) => (o.locked
    ? opt(`offer:${i}`, fill(B.locked, { n: c.story.chapter + 1 }), { tone: 'star', disabled: true, why: fill(B.lockedWhy, { k: storyNeed(c) }) })
    : opt(`offer:${i}`, (o.story > 0 ? B.star : '') + o.title, {
      sub: fill(B.offerSub, { gold: o.gold }) + (o.bonusGold ? fill(B.bonusSub, { bonus: o.bonusGold }) : ''),
      tone: o.story > 0 ? 'star' : undefined,
      act: () => { w.dialog = briefNode(w, pl, o); },
    })));
  opts.push(back);
  let text;
  if (c.won) text = B.won;
  else if (tier === 'WARY') text = B.wary;
  else if (!c.ally && !oathReady(c, f)) text = fill(B.free, { rep: c.rep[f], n: c.doneBy[f] });
  else if (!c.ally) text = B.oath;
  else if (c.ally === f) text = storyReady(c) ? B.storyReady : fill(B.storyLocked, { k: storyNeed(c) });
  else text = fill(B.other, { ally: FACTIONS[c.ally].short });
  if (bigger) text += `\n${fill(B.bigger, { need: bigger.need, lv: cap + 1 })}`;
  return mkNode('board', 'board', pl, text, opts, { back: 'back', data: plain({ rules, offers, active: null, progress, bigger }) });
}

export function briefNode(w, planet, offer) {
  const c = w.c, pl = planetOf(planet), o = offer, BR = M().brief;
  const opts = [
    opt('accept', BR.accept, {
      sub: fill(BR.acceptSub, { gold: o.gold }),
      act: () => {
        if (!c.mission && !o.locked) acceptMission(w, o); // creates c.mission, takes the offer off the board, says the first objective
        if (!c.mission) { deny(w); w.dialog = boardNode(w, pl); return; }
        swapNudgeSeen(w);
        emit(w, { type: 'ui', name: 'accept' });
        emit(w, { type: 'save' });
        w.dialog = hubNode(w, pl);
      },
    }),
    opt('back', BR.back, { act: () => { w.dialog = boardNode(w, pl); } }),
  ];
  return mkNode('brief', 'brief', pl, o.brief || o.title || '', opts, { back: 'back', data: { offer: plain(o) } });
}

export function abandonConfirmNode(w, planet) {
  const c = w.c, pl = planetOf(planet), m = c.mission, A = M().abandonConfirm;
  const opts = [
    opt('no', A.no, { act: () => { w.dialog = boardNode(w, pl); } }),
    opt('yes', A.yes, {
      disabled: !m, why: TX.SERVICE.oracle.noMission,
      act: () => {
        if (c.mission) abandonMission(w); else deny(w); // the framework clears its entities and calls dropMission once
        w.dialog = boardNode(w, pl);
      },
    }),
  ];
  const text = m ? fill(A.text, { title: m.title, F: FACTIONS[m.giver] ? FACTIONS[m.giver].name : '' }) : TX.SERVICE.oracle.noMission;
  return mkNode('abandonConfirm', 'confirm', pl, text, opts, {
    back: 'no', mood: 'neutral', title: m ? m.title : '', data: m ? { uid: m.uid, tpl: m.tpl, title: m.title } : {},
  });
}

// ---------------------------------------------------------------- stores (40 5.5)

const usesOrdnance = (c) => { const h = c.ships[c.hull].tech.heavy; return !!(h && TECH[h.id] && TECH[h.id].usesOrdnance); };

export function storesNode(w, planet) {
  const c = w.c, pl = planetOf(planet), p = w.player, k = HULLS[c.hull].cls, info = PLANET_INFO[pl.id], S = M().stores;
  const re = () => { w.dialog = storesNode(w, pl); };
  const biasOf = (cat) => { const b = info.bias[cat] ?? 1; return b < 1 ? -1 : b > 1 ? 1 : 0; };
  const items = [], opts = [];
  const add = (key, label, o, item) => { const x = opt(key, label, o); opts.push(x); if (item) items.push({ key, ...item, disabled: x.disabled, why: x.why }); };

  const missing = p && p.alive && p.maxHp > 0 ? Math.max(0, 1 - p.hp / p.maxHp) : 0;
  const repairBase = Math.ceil(missing * STORE.repairPerClass * k);
  const rp = missing > 0 ? priceAt(c, pl, 'repair', repairBase) : 0;
  add('repair', fill(S.repair, { pct: Math.round((1 - missing) * 100) }), {
    sub: missing <= 0 ? S.repairDone : gold(rp), cost: rp || undefined,
    disabled: missing <= 0 || c.gold < rp, why: missing <= 0 ? S.repairDone : TX.WHY.gold,
    act: () => {
      const s = w.player; // hull only, on the ship being flown only
      if (s && s.alive && s.hp < s.maxHp && pay(w, rp)) { s.hp = s.maxHp; c.ships[c.hull].hp = 1; }
      re();
    },
  }, { name: S.repairName, have: Math.round((1 - missing) * 100), cap: 100, price: rp, base: repairBase, bias: biasOf('repair') });

  // one item and its optional fill-up row; closed: why the whole category is shut (no heavy needs ordnance)
  const consumable = (key, fillKey, name, label, fillLabel, cap, cat, base, field, fullWhy, closed = null) => {
    const have = c[field], price = priceAt(c, pl, cat, base), full = have >= cap;
    const why = closed || (full ? fullWhy : c.gold < price ? TX.WHY.gold : null);
    add(key, fill(label, { name, have, cap }), {
      sub: closed || (full ? fullWhy : gold(price)), cost: price, disabled: !!why, why,
      act: () => { if (!closed && c[field] < cap && pay(w, price)) c[field]++; re(); },
    }, { name, have, cap, price, base, bias: biasOf(cat) });
    if (!fillKey) return;
    const n = closed ? 0 : Math.max(0, Math.min(cap - have, Math.floor(c.gold / price)));
    const fwhy = n ? null : closed || (full ? fullWhy : TX.WHY.gold);
    add(fillKey, fill(fillLabel, { name }), {
      sub: n ? fill(S.fillSub, { n, total: price * n }) : fwhy, cost: n ? price * n : undefined, disabled: !n, why: fwhy,
      act: () => {
        const now = closed ? 0 : Math.max(0, Math.min(cap - c[field], Math.floor(c.gold / price)));
        if (now && pay(w, price * now)) c[field] += now;
        re();
      },
    });
  };
  consumable('ration', 'rationFill', info.rationName, S.ration, S.rationFill, rationCap(c), 'rations', STORE.ration, 'rations', S.rationFull);
  consumable('cell', null, S.cellName, S.cell, null, cellCap(c), 'cells', STORE.cell, 'cells', S.rackFull);
  consumable('ord', 'ordFill', S.ordName, S.ord, S.ordFill, ordnanceCap(k), 'ordnance', STORE.ordnance, 'ordnance', S.rackFull,
    usesOrdnance(c) ? null : S.ordNone);
  const o = opts.find((x) => x.key === 'ord');
  if (!o.disabled) o.sub = fill(S.ordSub, { p: priceAt(c, pl, 'ordnance', STORE.ordnance) });
  opts.push(toHub(w, pl));
  return mkNode('stores', 'store', pl, `${TX.STORE_LINE[pl.id]}\n${S.note}`, opts, { back: 'back', data: { items } });
}

// ---------------------------------------------------------------- signature services (40 4.3, 5.9)

const boostOn = (c, id) => (id === 'overclock' ? !!c.boost.overclock : id === 'insurance' ? !!c.boost.insured
  : id === 'glitter' ? c.boost.glitter > 0 : id === 'buffet' ? !!c.boost.fed : id === 'oracle' ? !!(c.mission && c.mission.scouted) : false);
const servicePrice = (c, pl) => priceAt(c, pl, 'service', PLANET_INFO[pl.id].servicePrice || 0);

// The hub row's sub line: the price, or what is already running.
function serviceSub(c, pl) {
  const id = PLANET_INFO[pl.id].service, S = TX.SERVICE[id];
  if (id === 'reforge') return S.openSub;
  if (S.active && boostOn(c, id)) return S.active;
  return gold(servicePrice(c, pl));
}

export function serviceNode(w, planet) {
  link();
  const c = w.c, pl = planetOf(planet), id = PLANET_INFO[pl.id].service, S = TX.SERVICE[id];
  const price = id === 'reforge' ? 0 : servicePrice(c, pl), open = trusts(c, pl.faction), closed = TX.WHY.serviceWary, poor = c.gold < price;
  const active = boostOn(c, id), opts = [];
  if (id === 'reforge') {
    opts.push(opt('open', S.open, { sub: S.openSub, disabled: !open, why: closed, act: () => { w.dialog = refitNode(w, pl, 'service'); } }));
  } else if (id === 'oracle') {
    const why = !open ? closed : !c.mission ? S.noMission : c.mission.scouted ? S.spoken : poor ? TX.WHY.gold : null;
    opts.push(opt('ask', S.ask, { sub: gold(price), cost: price, disabled: !!why, why, act: () => askOracle(w, pl) }));
  } else if (id === 'papers') {
    for (const f of WAR_FACTIONS) {
      if (f === c.ally) continue; // never offered for the ally
      const why = !open ? closed : c.rep[f] >= 0 ? S.fine : poor ? TX.WHY.gold : null;
      opts.push(opt(`papers:${f}`, fill(S.label, { F: FACTIONS[f].name }), { sub: gold(price), cost: price, disabled: !!why, why, act: () => buyPapers(w, pl, f) }));
    }
  } else {
    const why = !open ? closed : active ? S.active : poor ? TX.WHY.gold : null;
    opts.push(opt('buy', S.buy, { sub: active ? S.active : gold(price), cost: price, disabled: !!why, why, act: () => buyBoost(w, pl) }));
  }
  opts.push(toHub(w, pl));
  return mkNode('service', 'service', pl, S.text, opts, {
    back: 'back', data: { service: id, name: S.name, price, active, note: active && S.active ? S.active : null },
  });
}

// Overclock, insurance, glitter, buffet: one at a time, applied to the ship at once (40 5.9).
function buyBoost(w, pl) {
  const c = w.c, id = PLANET_INFO[pl.id].service, S = TX.SERVICE[id];
  if (!trusts(c, pl.faction) || boostOn(c, id) || !S.buy) { deny(w); w.dialog = serviceNode(w, pl); return; }
  if (!pay(w, servicePrice(c, pl))) { w.dialog = serviceNode(w, pl); return; }
  if (id === 'overclock') c.boost.overclock = 1;
  else if (id === 'insurance') c.boost.insured = 1;
  else if (id === 'glitter') c.boost.glitter = 3;
  else if (id === 'buffet') { c.rations = Math.max(c.rations, rationCap(c)); c.boost.fed = 1; }
  applyCrewPerks(w);
  say(w, S.after, 'good');
  w.dialog = serviceNode(w, pl);
}

// Honest Mabel: a war faction below 0 goes back to 0, with the usual tier message (40 4.3).
function buyPapers(w, pl, f) {
  const c = w.c;
  if (!trusts(c, pl.faction) || f === c.ally || !WAR_FACTIONS.includes(f) || !(c.rep[f] < 0)) { deny(w); w.dialog = serviceNode(w, pl); return; }
  if (!pay(w, servicePrice(c, pl))) { w.dialog = serviceNode(w, pl); return; }
  say(w, TX.SERVICE.papers.after, 'good');
  setRep(w, f, 0, 'papers');
  w.dialog = serviceNode(w, pl);
}

const ARCH_ORDER = ['flagship', 'outpost', 'gen', 'turret', 'bulwark', 'frigate', 'fighter', 'freighter', 'scout'];
function countWords(type, n) {
  const N = TX.SERVICE.oracle.names[type];
  if (!N) return `${n} ${type}`;
  return type === 'flagship' && n === 1 ? N[0] : `${n} ${N[n === 1 ? 0 : 1]}`;
}

// The Owl Oracle: what the held mission will throw at the crew, from missionIntel (40 4.3). Fog is free.
function askOracle(w, pl) {
  const c = w.c, m = c.mission, S = TX.SERVICE.oracle;
  if (!trusts(c, pl.faction) || !m || m.scouted) { deny(w); w.dialog = serviceNode(w, pl); return; }
  const intel = missionIntel(w, m);
  const counts = intel && intel.counts ? Object.entries(intel.counts).filter(([, n]) => n > 0) : [];
  if (!intel || !FACTIONS[intel.faction] || !counts.length) { w.dialog = oracleNode(w, pl, S.fog, ''); return; }
  if (!pay(w, servicePrice(c, pl))) { w.dialog = serviceNode(w, pl); return; }
  m.scouted = true; // its only job: the crew never pays twice for the same mission
  counts.sort((a, b) => b[1] - a[1] || ARCH_ORDER.indexOf(a[0]) - ARCH_ORDER.indexOf(b[0]));
  const said = fill(S.intel, { F: FACTIONS[intel.faction].name, list: counts.map(([t, n]) => countWords(t, n)).join(', ') });
  // the fleet's counter tip (40 4.4), then one line per listed archetype that has one
  const lines = counts.map(([t]) => TX.COUNTER[t]).filter((x) => typeof x === 'string');
  w.dialog = oracleNode(w, pl, said, TX.COUNTER[intel.faction] || '', lines.join('\n'));
}

// serviceResult: the owl's answer, one option back to the hub.
function oracleNode(w, pl, said, counter, archetypes = '') {
  const c = w.c, S = TX.SERVICE.oracle;
  const text = fill(S.result, { intel: said, counter, archetypes }).replace(/\s+$/, '');
  return mkNode('serviceResult', 'service', pl, text, [toHub(w, pl, S.ok, 'ok')], {
    back: 'ok', data: { service: 'oracle', name: S.name, price: servicePrice(c, pl), active: boostOn(c, 'oracle'), note: said },
  });
}

// ---------------------------------------------------------------- chat (40 5.11, 4.3)

// The counter-play tip to show first, once per held mission whose target is a faction (null otherwise).
function counterFor(c) {
  const m = c.mission, line = m && FACTIONS[m.target] ? TX.COUNTER[m.target] : null;
  return typeof line === 'string' && c.flags.chatTip !== m.uid ? line : null;
}

export function chatNode(w, planet) {
  const c = w.c, pl = planetOf(planet), lines = TX.CHAT[pl.id], CH = M().chat;
  const q = lines[(c.chat[pl.id] || 0) % lines.length], text = counterFor(c) || (w.fp && q.text3) || q.text || q; // text3: 3D mode's wording
  const opts = [opt('more', CH.more, { act: () => openChat(w, pl) }), toHub(w, pl, CH.back)];
  return mkNode('chat', 'talk', pl, text, opts, { back: 'back', data: {} });
}

// Shows the next line in order (no rng in menus) and moves the chat on: the counter tip once, then the planet's
// lines, wrapping round.
function openChat(w, pl) {
  const c = w.c, node = chatNode(w, pl);
  if (counterFor(c)) c.flags.chatTip = c.mission.uid;
  else c.chat[pl.id] = ((c.chat[pl.id] || 0) + 1) % TX.CHAT[pl.id].length;
  w.dialog = node;
}

// ---------------------------------------------------------------- allegiance (40 5.10) and the oath (3.5)

const perkOf = (f) => ({ id: TX.PERK[f].id, name: TX.PERK[f].name, text: TX.PERK[f].text });
const mk3Names = (f) => LINES.map((l) => TECH[TECH_GRID[l][f]].name);
const flagshipOf = (f) => ({ id: `${f}3`, name: HULLS[`${f}3`].name });

// Tiers the oath would change, other than the ally's own (40 3.2 steps 2 and 3).
function consequences(c, f) {
  const out = [], rivals = rivalsOf(f);
  for (const g of FACTION_IDS) {
    if (g === f) continue;
    let r = c.rep[g];
    if (rivals.includes(g)) r += REP.pledgeHit;
    r = Math.max(-100, Math.min(REP.capPledged, r));
    const from = tierOf(c, g), to = tierOfRep(r);
    if (from !== to) out.push({ faction: g, from, to });
  }
  return out;
}

// Why this faction's oath cannot be taken now (null: it can).
function oathWhy(c, f) {
  const A = M().allegiance;
  if (c.ally) return fill(A.flyOther, { ally: FACTIONS[c.ally].short });
  if (c.rep[f] < REP.trusted) return fill(A.needRep, { x: REP.trusted - c.rep[f] });
  if (c.doneBy[f] < REP.trustedMissions) return fill(A.needMissions, { k: REP.trustedMissions - c.doneBy[f] });
  return null;
}

export function allegianceNode(w, planet) {
  const c = w.c, pl = planetOf(planet), f = pl.faction, F = FACTIONS[f], A = M().allegiance, flag = flagshipOf(f);
  let text;
  if (!c.ally) text = fill(A.free, { F: F.name, perk: TX.PERK[f].text, short: F.short, flagship: flag.name, rep: c.rep[f], n: c.doneBy[f] });
  else if (c.ally === f) text = fill(A.ally, { F: F.name, home: PNAME[c.homePort] || pl.name, perk: TX.PERK[f].text, chapter: c.story.chapter });
  else text = fill(A.other, { ally: FACTIONS[c.ally].short });
  const why = oathWhy(c, f), ready = !why;
  const opts = [opt('oath', A.oath, {
    sub: why || fill(M().hub.oathSub, { F: F.name }), tone: ready ? 'star' : undefined, disabled: !ready, why,
    act: () => { w.dialog = oathReady(c, f) ? pledgeNode(w, pl, 1) : allegianceNode(w, pl); },
  })];
  if (c.ally === f && c.homePort !== pl.id) {
    opts.push(opt('sethome', fill(A.sethome, { planet: pl.name }), { act: () => { moveHome(w, pl); w.dialog = allegianceNode(w, pl); } }));
  }
  opts.push(toHub(w, pl));
  return mkNode('allegiance', 'allegiance', pl, text, opts, {
    back: 'back',
    data: {
      faction: f, perk: perkOf(f), flagship: flag, mk3: mk3Names(f),
      progress: { rep: c.rep[f], repNeed: REP.trusted, missions: c.doneBy[f], missionsNeed: REP.trustedMissions, ready },
      consequences: c.ally ? [] : consequences(c, f), ally: c.ally, isHome: c.homePort === pl.id,
    },
  });
}

// The ally's other planet becomes home (40 3.4): the campaign's own, else the rule written out.
function moveHome(w, pl) {
  if (typeof camp.setHomePort === 'function') { camp.setHomePort(w, pl); return; }
  const c = w.c;
  if (c.ally !== pl.faction || c.homePort === pl.id) return;
  c.homePort = pl.id;
  emit(w, { type: 'homePort', planet: pl.id });
  emit(w, { type: 'save' });
  say(w, fill(M().allegiance.homeMoved, { planet: pl.name }), 'good');
}

// The three oath nodes (40 3.5). step 3 takes extra = { reply, changed } from the answer that swore it.
export function pledgeNode(w, planet, step, extra = {}) {
  const c = w.c, pl = planetOf(planet), f = pl.faction, F = FACTIONS[f], P = TX.PLEDGE[f], PT = TX.PLEDGE_TEXT, flag = flagshipOf(f);
  const conseq = step === 3 ? extra.changed || [] : consequences(c, f);
  const tech = techOf(c.ships[c.hull]);
  const data = {
    step, faction: f, speech: step === 1 ? P.speech : null, perk: perkOf(f), flagship: flag, mk3: mk3Names(f),
    homePort: pl.id, labPlanet: F.lab, yardPlanet: F.yard, consequences: conseq,
    // pledge1 and 2: today's livery wiping to the faction's; pledge3: the faction's
    preview: step === 3 ? preview(c, pl, c.hull, tech, { livery: f }) : preview(c, pl, c.hull, tech, { wipeTo: f }),
  };
  const o = { mood: 'happy', data };
  if (step === 1) {
    const why = oathWhy(c, f);
    const lines = conseq.map((x) => fill(PT.conseq, { F: FACTIONS[x.faction].name, from: x.from, to: x.to }));
    lines.push(PT.conseqEnd);
    const opts = [
      opt('swear', P.swear, { allHands: true, tone: 'star', disabled: !!why, why, act: () => { w.dialog = oathReady(c, f) ? pledgeNode(w, pl, 2) : hubNode(w, pl); } }),
      opt('later', PT.later, { act: () => { w.dialog = hubNode(w, pl); } }),
    ];
    return mkNode('pledge1', 'pledge', pl, `${P.speech}\n\n${P.get}\n\n${lines.join('\n')}`, opts, { ...o, back: 'later' });
  }
  if (step === 2) {
    const opts = ['a', 'b', 'c'].map((k, i) => opt(k, P.answers[i][0], { act: () => swear(w, pl, P.answers[i][1]) }));
    opts.push(opt('back', PT.back, { act: () => { w.dialog = hubNode(w, pl); } }));
    return mkNode('pledge2', 'pledge', pl, P.oath, opts, { ...o, back: 'back' });
  }
  const text = [
    fill(PT.reply, { reply: extra.reply || P.answers[0][1] }), '',
    fill(TX.PERK[f].line, { wingName: c.perk.wingName || '' }),
    fill(PT.colours, { short: F.short }),
    fill(PT.home, { planet: PNAME[c.homePort] || pl.name }),
    fill(PT.unlocks, { short: F.short, lab: PNAME[F.lab], flagship: flag.name, yard: PNAME[F.yard] }),
    PT.story,
    ...conseq.map((x) => fill(PT.rival, { F: FACTIONS[x.faction].name, tier: x.to })),
  ].join('\n');
  const opts = [opt('ok', P.ok, { act: () => { w.dialog = hubNode(w, pl); say(w, fill(PT.after, { F: F.name }), 'quest'); } })];
  return mkNode('pledge3', 'pledge', pl, text, opts, { ...o, back: 'ok', big: true, title: P.title });
}

// Any of the three silly answers swears the oath (the campaign's pledge runs 40 3.2).
function swear(w, pl, reply) {
  const c = w.c, f = pl.faction;
  if (!oathReady(c, f)) { deny(w); w.dialog = hubNode(w, pl); return; }
  const before = Object.fromEntries(FACTION_IDS.map((g) => [g, tierOf(c, g)]));
  pledge(w, f, pl);
  if (c.ally !== f) { deny(w); w.dialog = hubNode(w, pl); return; }
  const changed = FACTION_IDS.filter((g) => g !== f && tierOf(c, g) !== before[g]).map((g) => ({ faction: g, from: before[g], to: tierOf(c, g) }));
  w.dialog = pledgeNode(w, pl, 3, { reply, changed });
}

// ---------------------------------------------------------------- victory (40 §11) and welcome (10.6)

function award(c) {
  const A = TX.AWARD;
  if (c.deaths === 0) return A.untowable;
  if (c.time < 1800) return A.speedy;
  if (c.deaths >= 5) return A.frequent;
  if (c.kills >= 80) return fill(A.broom, { kills: c.kills });
  return A.solid;
}

// planet: the home port (its leader speaks).
export function victoryNode(w, planet) {
  const c = w.c, pl = planet ? planetOf(planet) : null, f = c.won || c.ally, V = TX.VICTORY;
  const E = c.story.enemy ? FACTIONS[c.story.enemy].short : '';
  const stats = { missions: c.missionsDone, kills: c.kills, deaths: c.deaths, minutes: Math.round(c.time / 60) };
  const text = [fill(TX.ENDING[f], { E }), '', V.bow, '', fill(V.stats, stats), award(c)].join('\n');
  const opts = [
    opt('keep', V.keep, { act: () => { w.dialog = null; } }),
    opt('new', V.new, { act: () => { w.dialog = null; emit(w, { type: 'newGame' }); } }),
  ];
  return mkNode('victory', 'victory', pl, text, opts, {
    back: 'keep', big: true, title: fill(V.title, { F: FACTIONS[f].name.toUpperCase() }), mood: 'happy',
    data: { ally: f, enemy: c.story.enemy, stats, award: award(c) },
  });
}

// planet: the last planet docked at (its leader speaks).
export function welcomeNode(w, planet) {
  const c = w.c, pl = planet ? planetOf(planet) : null, W = TX.WELCOME;
  let text = fill(W.text, { refund: c.stats.v1Refund, hull: HULLS[c.hull].name });
  if (c.flags.lostPaperwork) text += W.lost;
  const opts = [opt('ok', W.ok, { act: () => { w.dialog = null; } })];
  return mkNode('welcome', 'welcome', pl, text, opts, {
    back: 'ok', title: W.title, mood: 'happy',
    data: { refund: c.stats.v1Refund, hull: c.hull, lostPaperwork: !!c.flags.lostPaperwork },
  });
}

// A mission's own talk node (a delivery handed in, 90 7.2): one option, ok, back to the hub.
export function talkNode(w, planet, mood, text, okLabel = M().missionTalk.ok, tpl = null) {
  const pl = planetOf(planet);
  return mkNode('missionTalk', 'talk', pl, text, [toHub(w, pl, okLabel, 'ok')], { back: 'ok', mood, data: { tpl } });
}
