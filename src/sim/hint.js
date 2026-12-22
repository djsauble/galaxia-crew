// The mission hint (30 1.11, 90 3.8): one object per mission, refilled in place every tick, the only thing the
// HUD and the bot read about a mission. buildHint(w, m, h) refills h from, in order: the stage (pending: GO to
// its anchor; active: the primitive's defaults row and its own hint: point, ids, markers, count, clock), the
// complications (clocks, incoming arrows, exits, flares), the stealth state (noise, suspicion, look, hold fire,
// the quiet power list; after an alarm the destroy row), the stage's overrides (stage.hint: power, focus, point
// with pointUntil, radius, hold, speedMax; stage.advice), then hazards (avoid, mine and sensor markers), warp.
// stage is 1-based (the HUD's "2/4" chip); stages is the template's stage count. Strings are cached per stage.
import { clamp } from './util.js';
import { radarPips } from './core.js';
import { MT, MISSIONS } from './missiondata.js';
import { OBJECTIVES, marker, resetPools, addHostiles, setPoint, setTimer, partText, fastTime } from './objectives.js';
import { stageOf, pOf, stagePos, fillText, scopeFrom, inScope, refPos } from './complications.js';

const EMPTY = Object.freeze({});
const NO_LIST = Object.freeze([]);
const P = (...pairs) => Object.freeze(pairs.map((p) => Object.freeze(p)));

const VERB = { goto: 'GO', destroy: 'DESTROY', scan: 'SCAN', escort: 'ESCORT', defend: 'DEFEND', collect: 'COLLECT', deliver: 'DELIVER',
  disable: 'DISABLE', evade: 'EVADE', stealth: 'SNEAK', survive: 'SURVIVE' };

// The defaults table of 30 1.11 (power lists assume the stock 6-pip reactor; advice helm / weapons / eng).
const ROW = {
  pending: { power: P(['engines', 4], ['shields', 1], ['radar', 1]), focus: 'even', advice: ['Follow the yellow arrow', null, 'Power to ENGINES'] },
  goto: { power: P(['engines', 3], ['shields', 2]), focus: 'even', advice: ['Through the next ring', null, null] },
  destroy: { power: P(['guns', 3], ['shields', 2], ['engines', 1]), focus: 'fore', advice: ['Get us in range', 'Brackets = targets', 'Power to GUNS'] },
  scan: { power: null, focus: 'even', advice: ['Park inside the ring', 'Keep them off us', '{SYS} {min}+ to scan'] },
  escort: { power: P(['guns', 3], ['shields', 2], ['engines', 1]), focus: 'fore', advice: ['Stay by the convoy', 'Shoot what chases them', 'Power to GUNS'] },
  defend: { power: P(['guns', 3], ['shields', 2], ['engines', 1]), focus: 'fore', advice: ['Circle the {ward}', 'Shoot what shoots it', 'Repair between waves'] },
  collect: { power: P(['engines', 3], ['radar', 2], ['shields', 1]), focus: 'even', advice: ['Fly over the pickups', 'Stop the thieves', 'RADAR 3 shows hidden ones'] },
  deliver: { power: P(['engines', 4], ['shields', 1], ['radar', 1]), focus: 'even', advice: ['Fly there and press hail', null, null] },
  disable: { power: P(['guns', 2], ['shields', 2], ['engines', 2]), focus: 'fore', advice: ['Pull alongside, match speed', 'Target {PART}, then STOP', 'Shields up while we board'] },
  evade: { power: P(['engines', 4], ['shields', 2]), focus: 'aft', advice: ['RUN for the marker', 'Only shoot what is in the way', 'Focus AFT, power to ENGINES'] },
  stealth: { power: P(['radar', 3], ['shields', 2], ['engines', 1], ['guns', 0]), focus: 'even', advice: ['Slip between the rings', 'Mark the guards', 'Run quiet: noise 2 or less'] },
  survive: { power: P(['shields', 3], ['guns', 2], ['engines', 1]), focus: 'even', advice: ['Stay in the zone', 'Keep shooting', 'Repair what sparks'] },
};
// Variants the table implies: a hand-in by touch, a stopped mark, hidden pickups (RADAR 3 first, 30 1.11).
const TOUCH_HELM = 'Stop inside the drop ring';
const STOPPED_WEAPONS = 'Hold fire: it is stopped';
const FLARE_ENG = 'Flare! Shield toward the sun';
const HIDDEN_POWER = P(['radar', 3], ['engines', 3], ['shields', 1]);
const SCAN_POWER = {}; // [sys][min] → frozen list
function scanPower(sys, min) {
  const t = SCAN_POWER[sys] || (SCAN_POWER[sys] = {});
  return t[min] || (t[min] = sys === 'shields' ? P(['shields', Math.min(4, min + 1)], ['engines', 1], ['guns', 1])
    : P([sys, Math.min(4, min + 1)], ['shields', 2], ['engines', 1]));
}
// A scan after a stealth alarm: the scan's system first (or it never fills), then the destroy row.
const SCAN_ALARM = {};
function scanAlarmPower(sys, min) {
  const t = SCAN_ALARM[sys] || (SCAN_ALARM[sys] = {});
  return t[min] || (t[min] = P([sys, Math.min(4, min + 1)], ...ROW.destroy.power.filter((q) => q[0] !== sys)));
}

// Every default word the hint can show, for the string-limit test (70 11.8): verbs, the defaults table's advice,
// its variants, timer and marker labels. Template text is checked from MISSIONS.
export const HINT_TEXT = Object.freeze({
  verbs: Object.freeze(Object.values(VERB)),
  advice: Object.freeze([...Object.values(ROW).flatMap((r) => r.advice.filter(Boolean)), TOUCH_HELM, STOPPED_WEAPONS, FLARE_ENG]),
  timers: Object.freeze(['TIME LEFT', 'BONUS', 'HURRY', 'SUN SNEEZE', 'HOLD ON']),
  markers: Object.freeze(['MISSION', 'EXIT', 'INCOMING', 'HERE', 'JUMP', 'DROP', 'ZONE', 'RING 9999', 'SCANNING', 'LIGHTING', 'CHARGING', 'CRATE', 'EGG', 'BARREL', 'GOLD', 'FLUFF', 'POD']),
});

// ---------------------------------------------------------------- per-hint scratch (no allocation per tick)

const SCR = new WeakMap();
function scratchOf(h) {
  let x = SCR.get(h);
  if (!x) {
    SCR.set(h, (x = {
      count: { have: 0, need: null, label: null }, bonus: { text: '', gold: 0, state: 'open' }, noise: { now: 0, max: MT.quietNoise },
      advice: { helm: null, weapons: null, eng: null }, avoid: [], key: null, text: '', lastText: null, adv: [null, null, null], power: [], pairs: [],
    }));
  }
  return x;
}
function init(h) {
  for (const k of ['targets', 'marks', 'spare', 'look', 'protect', 'avoid', 'markers', 'shine']) if (!Array.isArray(h[k])) h[k] = [];
  if (!h.advice) h.advice = scratchOf(h).advice;
}

const A = { x: 0, y: 0, vx: 0, vy: 0 };

export function buildHint(w, m, h = {}) {
  init(h);
  resetPools(h);
  const tpl = m && MISSIONS[m.tpl];
  if (!tpl) return h;
  const rt = m.rt || EMPTY, st = stageOf(m) || tpl.stages[0], o = rt.obj || EMPTY, x = scratchOf(h), p = w.player;
  const state = rt.state || 'pending';
  const active = state === 'active' || ((state === 'done' || state === 'failed') && o.started && o.stage === m.stage && o.obj === st.obj);
  h.title = m.title || tpl.title; h.stage = m.stage + 1; h.stages = tpl.stages.length; h.state = state;
  h.point = null; h.radius = 0; h.hold = false; h.speedMax = null; h.hail = null; h.warpTo = null;
  h.noWarp = st.noWarp || tpl.noWarp ? fillText(w, m, st.noWarp || tpl.noWarp) : null;
  h.targets.length = 0; h.marks.length = 0; h.spare.length = 0; h.look.length = 0; h.protect.length = 0; h.markers.length = 0;
  h.objN = 0; h.part = null; h.holdFire = false; h.noise = null; h.susp = 0; h.count = null; h.timer = null; h.prog = 0;
  h.shine = m.shine || tpl.shine || NO_LIST; // read-only (it may be the template's own list)
  if (m.bonusText || tpl.bonus) {
    const b = x.bonus;
    b.text = m.bonusText || (tpl.bonus && fillText(w, m, tpl.bonus.text)) || ''; b.gold = m.bonusGold || 0; b.state = m.bonus || 'open';
    h.bonus = b;
  } else h.bonus = null;

  // bystanders first, so no target list ever holds one: in-scope mission ships on team N that are not guards
  const k0 = scopeFrom(m), S = rt.stealth || null;
  for (const s of w.ships) if (s.alive && !s.gone && s.team === 'N' && inScope(m, s, k0) && !s.sentry) h.spare.push(s.id);

  let row;
  if (!active) {
    row = ROW.pending;
    h.verb = 'GO';
    stagePos(w, m, A);
    setPoint(h, A, 250, false);
    marker(h, 'site', A.x, A.y, MT.siteRing, 'MISSION');
    if (p) addHostiles(w, h, p.x, p.y, 1500);
  } else {
    const OB = OBJECTIVES[st.obj];
    row = ROW[st.obj] || ROW.goto;
    h.verb = VERB[st.obj] || 'GO';
    if (OB) {
      OB.hint(w, m, st, o, h);
      h.count = OB.count(w, m, st, o, x.count);
      h.prog = clamp(o.prog || 0, 0, 1);
    }
  }
  h.power = row.power || scanPower(pOf(st).sys || 'radar', pOf(st).min ?? 2);
  h.focus = row.focus;
  if (active && st.obj === 'collect' && o.hidden) h.power = HIDDEN_POWER;

  text(w, m, st, h, x, active);

  if (active) comps(w, m, st, h);
  fastClock(w, m, tpl, h);

  // stealth: un-alarmed guards keep the quiet rules in every stage (2.4); after the alarm, the destroy row
  if (S && !m.alarm && S.sentryIds.length) {
    const n = x.noise;
    n.now = S.noise; n.max = MT.quietNoise;
    h.noise = n; h.susp = S.susp; h.holdFire = true;
    for (const id of S.sentryIds) { const s = w.byId.get(id); if (s && s.sentry && s.sentry.sensorR > 0) h.look.push(id); }
    h.targets.length = 0; h.objN = 0;
    h.power = ROW.stealth.power; // a getaway before any alarm (st_pir_1) stays quiet too
    if (h.focus !== 'sun' && !(active && st.obj === 'evade')) h.focus = ROW.stealth.focus;
  } else if (S && m.alarm && active && !(st.obj === 'evade' || st.obj === 'destroy' || st.obj === 'defend' || st.obj === 'escort')) {
    if (p) { h.targets.length = 0; h.objN = 0; addHostiles(w, h, p.x, p.y, 2600); }
    h.power = st.obj === 'scan' ? scanAlarmPower(pOf(st).sys || 'radar', pOf(st).min ?? 2) : ROW.destroy.power;
    if (h.focus !== 'sun') h.focus = ROW.destroy.focus;
  }
  if (S) h.susp = S.susp;

  overrides(w, m, st, h, active);
  hazards(w, m, h, x, S);
  copyPower(h, x);

  // warp: a far point near a planet is worth warping to (the harness and the warp map read it)
  if (h.point && p && !h.noWarp) {
    const d = Math.hypot(h.point.x - p.x, h.point.y - p.y);
    if (d > 3500) {
      let best = 2600;
      for (const pl of w.planets) { const e = Math.hypot(pl.x - h.point.x, pl.y - h.point.y); if (e < best) { best = e; h.warpTo = pl.id; } }
    }
  }
  return h;
}

// h.power is refilled in place with pairs this hint owns (the lists above and the templates' are frozen; the
// framework clears h.power in place before every build).
function copyPower(h, x) {
  const src = h.power || NO_LIST, out = x.power, pairs = x.pairs;
  if (src === out) return;
  out.length = 0;
  for (let i = 0; i < src.length; i++) {
    const p = pairs[i] || (pairs[i] = ['', 0]);
    p[0] = src[i][0]; p[1] = src[i][1];
    out.push(p);
  }
  h.power = out;
}

// ---------------------------------------------------------------- text and advice (cached per stage)

function text(w, m, st, h, x, active) {
  const ward = h.protect.length ? w.byId.get(h.protect[0]) : null;
  const p = pOf(st), o = (m.rt && m.rt.obj) || EMPTY;
  const touch = st.obj === 'deliver' && p.how === 'touch';
  const stopped = st.obj === 'disable' && o.mark && o.mark.disabled;
  const wardName = ward ? ward.name : '';
  const key = x.key;
  if (!key || key.stage !== m.stage || key.active !== active || key.ward !== wardName || key.part !== h.part || key.stopped !== stopped || key.tpl !== m.tpl || key.uid !== m.uid || key.fp !== !!w.fp) {
    const live = { ward: wardName || 'convoy', PART: partText(h.part), SYS: String(p.sys || 'radar').toUpperCase(), min: p.min ?? 2 };
    const in3 = w.fp && st.in3 ? st.in3 : EMPTY; // the stage's own words for 3D mode
    x.text = fillText(w, m, in3.hud || st.hud || '', live);
    const row = active ? ROW[st.obj] || ROW.goto : ROW.pending, adv = (active && st.advice) || EMPTY;
    const def = row.advice;
    x.adv[0] = (active && in3.advice && in3.advice.helm) || (adv.helm ?? (touch ? TOUCH_HELM : def[0]));
    x.adv[1] = adv.weapons ?? (stopped ? STOPPED_WEAPONS : def[1]);
    x.adv[2] = adv.eng ?? def[2];
    for (let i = 0; i < 3; i++) if (x.adv[i]) x.adv[i] = fillText(w, m, x.adv[i], live);
    x.key = { stage: m.stage, active, ward: wardName, part: h.part, stopped, tpl: m.tpl, uid: m.uid, fp: !!w.fp };
  }
  // missions.js may have filled the sentence already (with a template's war variant): that one stands
  if (!h.text || h.text === x.lastText) h.text = x.text;
  x.lastText = h.text;
  h.advice.helm = x.adv[0]; h.advice.weapons = x.adv[1]; h.advice.eng = x.adv[2];
}

// ---------------------------------------------------------------- complications: clocks, arrows, exits, flares

function comps(w, m, st, h) {
  const list = st.comps, rt = m.rt;
  if (!list || !rt.comps) return;
  let flareNext = null;
  for (let i = 0; i < list.length; i++) {
    const c = list[i], cs = rt.comps[i];
    if (!cs) continue;
    switch (c.type) {
      case 'timer':
        if (cs.state === 'run' && cs.left > 0) setTimer(h, cs.left, c.kind || 'pressure', c.label || (c.kind === 'hard' ? 'TIME LEFT' : c.kind === 'bonus' ? 'BONUS' : 'HURRY'));
        if (cs.subs) for (const s of cs.subs) incomingOf(h, s.c, s.cs);
        break;
      case 'reinforce': incomingOf(h, c, cs); break;
      case 'flee':
        if (cs.dest && cs.ids && cs.ids.length) {
          for (const id of cs.ids) {
            const s = w.byId.get(id);
            if (s && s.alive && !s.disabled) { marker(h, 'exit', cs.dest.x, cs.dest.y, 300, 'EXIT'); break; }
          }
        }
        break;
      case 'flare':
        if (cs.phase === 'warn' || cs.phase === 'burn') { h.focus = 'sun'; h.advice.eng = FLARE_ENG; }
        if (cs.phase === 'idle' || cs.phase === 'warn') flareNext = Math.max(0, cs.nextT);
        break;
      case 'shieldDrop':
        if (c.label && cs.phase === 'wait') setTimer(h, Math.max(0, cs.nextT), 'pressure', c.label);
        else if (c.downLabel && cs.phase === 'down') setTimer(h, Math.max(0, cs.left), 'pressure', c.downLabel);
        break;
      default:
    }
  }
  if (rt.stealth && rt.stealth.alarmSubs) for (const s of rt.stealth.alarmSubs) incomingOf(h, s.c, s.cs);
  if (flareNext != null && !h.timer) setTimer(h, flareNext, 'pressure', 'SUN SNEEZE');
}
function incomingOf(h, c, cs) {
  if (c.type === 'reinforce' && cs.state === 'warn' && cs.warnT > 0) { const k = marker(h, 'incoming', cs.x, cs.y, 0, 'INCOMING'); k.secs = cs.warnT; }
}

// A fast bonus still in play shows its clock (the lowest priority of the three kinds).
function fastClock(w, m, tpl, h) {
  const b = tpl.bonus;
  if (!b || b.kind !== 'fast' || m.bonus !== 'open') return;
  const st = stageOf(m);
  if (b.stage && (!st || st.id !== b.stage || (m.rt && m.rt.state) !== 'active')) return;
  const secs = typeof b.secs === 'string' ? Number(m.vars && m.vars[b.secs]) || 0 : b.secs || 0;
  const left = secs - fastTime(m, b);
  if (left > 0) setTimer(h, left, 'bonus', 'BONUS');
}

// ---------------------------------------------------------------- the stage's own overrides

function overrides(w, m, st, h, active) {
  const o = active ? st.hint : null;
  if (!o) return;
  if (o.power) h.power = o.power;
  if (o.focus && h.focus !== 'sun') h.focus = o.focus;
  if (o.point) {
    refPos(w, m, o.point, A);
    // with pointR, the point shows until the crew first comes within pointR (latched for this activation, so the
    // primitive's own point is not swapped back and forth at the edge)
    const p = w.player, until = o.pointR ?? o.pointUntil, ob = m.rt && m.rt.obj;
    if (until && p && ob && !ob.hintPointIn && Math.hypot(p.x - A.x, p.y - A.y) <= until) ob.hintPointIn = true;
    if (!until || !p || !(ob && ob.hintPointIn)) setPoint(h, A, o.radius ?? h.radius ?? 300, o.hold ?? false);
  } else {
    if (o.radius != null) h.radius = o.radius;
    if (o.hold != null) h.hold = o.hold;
  }
  if (o.speedMax !== undefined) h.speedMax = o.speedMax;
  if (o.holdFire) h.holdFire = true;
}

// ---------------------------------------------------------------- hazards: avoid, mine and sensor markers

function avoidPush(x, list, k, px, py, ox, oy, r, kind) {
  let a = list[k.n];
  if (!a) list[k.n] = a = { x: 0, y: 0, r: 0, kind: 'mine', d: 0 };
  a.x = ox; a.y = oy; a.r = r; a.kind = kind; a.d = Math.hypot(ox - px, oy - py) - r;
  k.n++;
}
const CNT = { n: 0 };

function hazards(w, m, h, x, S) {
  const p = w.player, pool = x.avoid;
  CNT.n = 0;
  if (!p) return;
  const pips = radarPips(p);
  // mines: always avoided within 1500; drawn as trigger rings with RADAR 2+
  for (const e of w.kegs) {
    if (!e.mine) continue;
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < 1500) avoidPush(x, pool, CNT, p.x, p.y, e.x, e.y, e.trig ?? MT.mineTrig, 'mine');
    if (pips >= 2 && e.missionId === m.uid && d < 4000) marker(h, 'mine', e.x, e.y, e.trig ?? MT.mineTrig, null);
  }
  const mines = CNT.n;
  // sentries: rings at their live radius; marked ones carry their route and seconds left
  if (S) {
    for (const s of w.ships) {
      if (s.missionId !== m.uid || !s.sentry || !s.alive || !(s.sentry.sensorR > 0)) continue;
      const sn = s.sentry, alarmed = s.team !== 'N';
      if (alarmed && !(m.alarm && w.t - (S.alarmT ?? -99) < 3)) continue;
      const r = sn.rNow ?? sn.sensorR;
      const k = marker(h, 'sensor', s.x, s.y, r, null);
      k.state = alarmed ? 'alarm' : sn.looking ? 'looking' : 'calm';
      const until = S.marks.get(s.id);
      if (!alarmed && until != null && until > w.t) {
        k.marked = true; k.secs = until - w.t; k.label = `RING ${Math.round(r)}`;
        const rt = sn.route || NO_LIST, flat = sn.flat || (sn.flat = []);
        flat.length = 0;
        for (const q of rt) flat.push(q.x, q.y);
        k.route = flat;
      }
      if (!alarmed && Math.hypot(s.x - p.x, s.y - p.y) < 4000) avoidPush(x, pool, CNT, p.x, p.y, s.x, s.y, r, 'sensor');
    }
  }
  // rocks: keep the ship's centre a rock's radius plus our own away
  for (const q of w.props) {
    if (q.kind !== 'rock' || q.missionId !== m.uid) continue;
    if (Math.abs(q.x - p.x) > 2500 || Math.abs(q.y - p.y) > 2500) continue;
    avoidPush(x, pool, CNT, p.x, p.y, q.x, q.y, (q.r || 30) + p.radius, 'rock');
  }
  // nearest first, mines always in; at most 12
  sortAvoid(pool, 0, mines); sortAvoid(pool, mines, CNT.n);
  const out = h.avoid;
  out.length = 0;
  for (let i = 0; i < CNT.n && out.length < 12; i++) out.push(pool[i]);
  if (out.length > 1) sortAvoid(out, 0, out.length);
}
function sortAvoid(a, lo, hi) {
  for (let i = lo + 1; i < hi; i++) {
    const v = a[i];
    let j = i - 1;
    while (j >= lo && a[j].d > v.d) { a[j + 1] = a[j]; j--; }
    a[j + 1] = v;
  }
}
