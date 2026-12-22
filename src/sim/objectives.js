// The eleven objective primitives and the eleven bonus kinds (30 1.6, 1.8).
//
// OBJECTIVES[obj] (90 4.13), with st the template stage and o = m.rt.obj, this primitive's state:
//   start(w, m, st, o)        at every activation, after the stage's spawns: resets o
//   tick(w, m, st, o, dt)     every active tick → { prog, done, fail, popped } (one reused object: read it at
//                             once; popped: a disable mark with onKill 'advance' died, the framework says `popped`)
//   count(w, m, st, o, out)   fills out { have, need, label } → out, or null when the stage shows no count
//   hint(w, m, st, o, h)      writes the primitive's part of the hint (point, ids, markers, clock); hint.js does the
//                             rest (defaults table, overrides, stealth, avoid)
// tick starts o itself when the machine did not (a new stage, or time in state went backwards), and runs the
// mission upkeep of complications.js first.
// Read by complication triggers: o.prog, o.have (the count), o.g (gates passed), o.killed, o.wave, o.boardStart.
// Events (90 6.6): gate { n, of, x, y }, scanTick { x, y, prog } (every 0.5 s while a scan rises), scanDone { x, y },
// pickup { skin, x, y }, wave { n, of }, convoySafe { ship }, disabled { ship }, boardTick { prog, left, ship } (every
// 0.5 s while boarding; ship, the mark, is extra to 90 6.6 so the boarding tube finds it), boarded { ship }, bonus.
// pickupSeen is props.js's (a hidden pickup spotted).
// A comp that fails the stage (a hard timer) sets o.compFail; tick returns it. missionOnHail finishes a hail
// delivery itself (o.hailed = true also does). The disable primitive keeps w.partRequest (m.rt.partReq) while it
// waits on a mark's part; the upkeep releases it.
// Sticky progress (m.keep[st.id]): passed gates { g } (not under a hard timer), finished scan points { d },
// collected pickups { n }, a fast bonus's stage clock { fastT }; m.keep.popped when a mark with onKill 'advance'
// was destroyed.
//
// Radio beats said here (stage.say[beat]; milestones at most once per activation): `gate<n>` (gate n passed),
// `half` (a scan reaches half), `point<n>` (scan point n finished), `scanned` (a point or ship finished and the
// stage goes on), `honest` / `found` and `reveal` (a reveal scan: an honest ship, then the mark), `kill<n>` (the
// n-th target down), `wave<n>` (defend wave n arrives), `got<n>` (the n-th pickup), `disabled` (a mark latched
// DISABLED), `boarding` (boarding starts), `limping` (a mark below 40% hull; default line to weapons), `wait` (the convoy waits for the
// crew; default line), the antics wave's own `say`, and `weak` (scan power too low; default line to the
// engineer). Everything else is a `say` complication on a trigger (missions.js / complications.js).
// Template parameters read here beyond 30 1.6: goto/scan p.skin (beacons), stealth p.to (a goal that is not the
// stage anchor) and p.alt (the goal: the `at` planet's surface + alt on the crew's bearing at activation),
// defend p.from / p.aimFirst / p.dist and p.count.flares (a timed stage counts flare burns), collect p.popped
// (need when m.keep.popped), escort p.antics.wave { every, secs, say }.
//
// BONUSES[kind] (b = the template's bonus, t = m.rt.bonusT): track(w, m, b, t, dt) every active tick, and the
// moment the bonus becomes impossible it sets m.bonus = 'lost' and emits bonus { won: false }; won(w, m, b, t)
// → bool at completion.
import { TAU, clamp } from './util.js';
import { emit, isThreat, stationOf, stationOff, radarPips } from './core.js';
import { TUNE } from './data.js';
import { setMode } from './ai.js';
import { MT, MISSIONS } from './missiondata.js';
import { addProp } from './props.js';
import {
  stageOf, pOf, hasTag, scopeFrom, inScope, tagged, countTagged, firstTagged, planetOf, planetIdOf, stageAt, refPos,
  stagePos, anchorAt, livePoint, sayBeat, sayOnce, wavePending, spawnAt, rngOf, missionUpkeep, clearClouds, bodyOf,
} from './complications.js';

const EMPTY = Object.freeze({});
const NO_LIST = Object.freeze([]);
const RES = { prog: 0, done: false, fail: null, popped: false };
const A = { x: 0, y: 0, vx: 0, vy: 0 }, B = { x: 0, y: 0, vx: 0, vy: 0 };
const SCR = [];

const keepOf = (m, st) => { const k = m.keep || (m.keep = {}); return k[st.id] || (k[st.id] = {}); };
const relSpeed = (s, q) => Math.hypot(s.vx - (q.vx || 0), s.vy - (q.vy || 0));
const easeMul = (m, k) => Math.max(0.4, 1 - k * (m.ease || 0)); // -15% per notch on scan, board and survive seconds
const hasHard = (st) => !!(st.comps && st.comps.some((c) => c.type === 'timer' && c.kind === 'hard'));
export const partLabel = (id) => (id === 'guns' || id === 'heavy' ? 'weapons' : id); // the gunner's cycle (30 1.6)
const PART_TEXT = { engine: 'ENGINE', weapons: 'WEAPONS', helm: 'HELM', reactor: 'REACTOR' };
export const partText = (p) => PART_TEXT[p] || (p ? String(p).toUpperCase() : 'HULL');

// ---------------------------------------------------------------- hint pools (hint.js resets them per build)

// One marker pool per hint (the markers live in h.markers until its next build, so two worlds never share them).
const MKP = new WeakMap();
const poolOf = (h) => { let p = MKP.get(h); if (!p) MKP.set(h, (p = { list: [], i: 0 })); return p; };
// A pooled marker pushed onto h.markers: { kind, x, y, r, label, prog, state, n, secs, marked, route }, plus a scan ring's
// `word` (SCANNING, LIGHTING, CHARGING: shown while its progress rises; null otherwise).
export function marker(h, kind, x, y, r = 0, label = null) {
  const p = poolOf(h);
  let k = p.list[p.i];
  if (!k) p.list[p.i] = k = { kind, x, y, r, label, prog: null, state: null, n: 0, secs: 0, marked: false, route: null, word: null };
  p.i++;
  k.kind = kind; k.x = x; k.y = y; k.r = r; k.label = label; k.prog = null; k.state = null; k.n = 0; k.secs = 0; k.marked = false; k.route = null; k.word = null;
  h.markers.push(k);
  return k;
}
export function resetPools(h) { if (h) poolOf(h).i = 0; }

// Hostiles (isThreat, not behind a barrier, not spared) within maxD of (cx, cy), nearest to it first, appended to
// h.targets until it holds 6 ids.
const CID = [], CD = [];
export function addHostiles(w, h, cx, cy, maxD, first = null) {
  CID.length = 0; CD.length = 0;
  for (const s of w.ships) {
    if (!isThreat(s) || s.barrier || h.targets.includes(s.id) || h.spare.includes(s.id)) continue;
    const d = Math.hypot(s.x - cx, s.y - cy);
    if (d > maxD) continue;
    const pri = first && first(s) ? d - 1e6 : d;
    let i = CD.length;
    CD.push(pri); CID.push(s.id);
    while (i > 0 && CD[i - 1] > pri) { CD[i] = CD[i - 1]; CID[i] = CID[i - 1]; i--; }
    CD[i] = pri; CID[i] = s.id;
  }
  for (let i = 0; i < CID.length && h.targets.length < 6; i++) h.targets.push(CID[i]);
}
// Tagged ships (live, in scope) as the objective's own targets, nearest the player first → how many were added.
export function addTagged(w, m, h, tag, keep = null) {
  const p = w.player;
  tagged(w, m, tag, SCR);
  CID.length = 0; CD.length = 0;
  for (const s of SCR) {
    if (s.yielded || s.disabled || s.barrier || s.team !== 'E' || (keep && !keep(s))) continue;
    const d = p ? Math.hypot(s.x - p.x, s.y - p.y) : 0;
    let i = CD.length;
    CD.push(d); CID.push(s.id);
    while (i > 0 && CD[i - 1] > d) { CD[i] = CD[i - 1]; CID[i] = CID[i - 1]; i--; }
    CD[i] = d; CID[i] = s.id;
  }
  let n = 0;
  for (let i = 0; i < CID.length && h.targets.length < 6; i++) { h.targets.push(CID[i]); n++; }
  return n;
}

// ---------------------------------------------------------------- beacons (2.2)

// Beacons for gates, scan points, jump points and exits, unless the stage spawns its own.
function beacons(w, m, st, refs, skin, r, label) {
  if (st.spawn && st.spawn.some((sp) => sp.prop === 'beacon')) return null;
  const ids = [];
  for (let i = 0; i < refs.length; i++) {
    if (refs[i][0] === '@') continue;
    refPos(w, m, refs[i], A);
    const b = addProp(w, { kind: 'beacon', skin, r, state: i === 0 ? 'next' : 'idle', n: i + 1, label: label || null,
      anchor: anchorAt(w, m, refs[i], A.x, A.y), ox: 0, oy: 0, x: A.x, y: A.y, vx: A.vx, vy: A.vy,
      missionId: m.uid, stage: m.stage, tag: 'beacon', tags: ['beacon'] });
    ids.push(b.id);
  }
  return ids;
}
function beaconStates(w, ids, next) {
  if (!ids) return;
  for (const p of w.props) {
    const i = ids.indexOf(p.id);
    if (i >= 0) p.state = i < next ? 'done' : i === next ? 'next' : 'idle';
  }
}

// ---------------------------------------------------------------- shared tick wrapper

function needsStart(m, st, o) {
  return !o.started || o.stage !== m.stage || o.obj !== st.obj || (m.rt.t || 0) < (o.lastT ?? 0) - 1e-6;
}
function reset(o) { for (const k of Object.keys(o)) delete o[k]; }
function begin(w, m, st, o, fn) {
  reset(o);
  o.started = true; o.stage = m.stage; o.obj = st.obj; o.lastT = m.rt.t || 0; o.prog = 0; o.have = 0;
  if (fn) fn(w, m, st, o);
}

function prim(def) {
  const start = (w, m, st, o) => begin(w, m, st, o, def.start);
  const tick = (w, m, st, o, dt) => {
    if (needsStart(m, st, o)) start(w, m, st, o);
    missionUpkeep(w, m, dt);
    RES.done = false; RES.fail = null; RES.popped = false; RES.prog = o.prog || 0;
    if (o.compFail) { RES.fail = o.compFail; o.compFail = null; return RES; }
    def.tick(w, m, st, o, dt, RES);
    o.prog = clamp(RES.prog || 0, 0, 1); RES.prog = o.prog;
    o.lastT = m.rt.t || 0;
    if (RES.done && m.stage >= MISSIONS[m.tpl].stages.length - 1) clearClouds(w);
    return RES;
  };
  const count = (w, m, st, o, out) => (def.count ? def.count(w, m, st, o, out) : null);
  const hint = (w, m, st, o, h) => { if (def.hint) def.hint(w, m, st, o, h); };
  return { start, tick, count, hint };
}

const setCount = (out, have, need, label) => { out.have = have; out.need = need; out.label = label; return out; };

// ---------------------------------------------------------------- the primitives

const goto = prim({
  start(w, m, st, o) {
    const p = pOf(st);
    o.gates = p.gates || null;
    o.hard = hasHard(st);
    o.g = o.gates && !o.hard ? clamp(keepOf(m, st).g | 0, 0, o.gates.length) : 0;
    o.have = o.g; o.passed = o.g; o.dw = 0; o.d0 = 0;
    if (o.gates) { o.bIds = beacons(w, m, st, o.gates, p.skin || 'gate', p.gateR ?? 170); beaconStates(w, o.bIds, o.g); }
  },
  tick(w, m, st, o, dt, R) {
    const p = pOf(st), pl = w.player;
    if (o.gates) {
      const n = o.gates.length;
      if (pl && pl.alive && o.g < n) {
        refPos(w, m, o.gates[o.g], A);
        if (Math.hypot(pl.x - A.x, pl.y - A.y) < (p.gateR ?? 170)) {
          o.g++; o.have = o.g; o.passed = o.g;
          if (!o.hard) keepOf(m, st).g = o.g;
          emit(w, { type: 'gate', n: o.g, of: n, x: A.x, y: A.y });
          emit(w, { type: 'ui', name: 'scan' });
          sayOnce(w, m, st, `gate${o.g}`);
          beaconStates(w, o.bIds, o.g);
        }
      }
      R.prog = o.g / n; R.done = o.g >= n;
      return;
    }
    if (!pl || !pl.alive) return;
    stagePos(w, m, A);
    const d = Math.hypot(pl.x - A.x, pl.y - A.y), r = p.r ?? 250, dwell = p.dwell || 0;
    if (!o.d0) o.d0 = Math.max(d, r + 1);
    const inside = d < r && (p.speedMax == null || relSpeed(pl, A) <= p.speedMax);
    o.dw = inside ? o.dw + dt : 0;
    R.prog = dwell > 0 ? (inside ? 0.5 + 0.5 * Math.min(1, o.dw / dwell) : 0.5 * clamp(1 - (d - r) / (o.d0 - r), 0, 1)) : clamp(1 - (d - r) / (o.d0 - r), 0, 1);
    R.done = inside && o.dw >= dwell;
  },
  count(w, m, st, o, out) { return o.gates ? setCount(out, o.g | 0, o.gates.length, st.countLabel || 'rings') : null; },
  hint(w, m, st, o, h) {
    const p = pOf(st);
    if (o.gates) {
      const n = o.gates.length, gr = p.gateR ?? 170;
      for (let i = 0; i < n; i++) {
        refPos(w, m, o.gates[i], A);
        const k = marker(h, 'gate', A.x, A.y, gr, null);
        k.n = i + 1; k.state = i < o.g ? 'done' : i === o.g ? 'next' : 'todo';
        if (i === Math.min(o.g, n - 1)) { setPoint(h, A, gr, false); }
      }
      return;
    }
    stagePos(w, m, A);
    const r = p.r ?? 250;
    setPoint(h, A, r, !!(p.dwell || p.speedMax != null));
    h.speedMax = p.speedMax ?? null;
    const k = marker(h, 'ring', A.x, A.y, r, st.label || 'HERE');
    k.prog = p.dwell ? Math.min(1, (o.dw || 0) / p.dwell) : null;
  },
});

// Live in-scope ships with the tag that o has not seen yet go into o.seen (refs: the dead stay counted). Run at
// start too, so a carried ship lost before the first tick is still known. floorTo: a destroy-to-fraction target
// cannot die below it (30 1.6); o.sp: a ship scan's progress map.
function see(w, m, o, tag, floorTo = 0) {
  const k0 = scopeFrom(m);
  for (const s of w.ships) {
    if (!s.alive || s.gone || !inScope(m, s, k0) || !hasTag(s, tag) || o.seenIds.has(s.id)) continue;
    o.seenIds.add(s.id); o.seen.push(s);
    if (floorTo > 0 && !(s.floor >= floorTo)) s.floor = floorTo;
    if (o.sp) o.sp.set(s.id, 0);
  }
}

const destroy = prim({
  start(w, m, st, o) { o.seen = []; o.seenIds = new Set(); o.killed = 0; o.escaped = 0; o.live = 0; destroySee(w, m, st, o); },
  tick(w, m, st, o, dt, R) {
    const p = pOf(st), tag = p.tag || 'obj', toFrac = p.toFrac || 0;
    destroySee(w, m, st, o);
    let killed = 0, live = 0, esc = 0;
    for (const s of o.seen) {
      if (!s.alive || s.yielded || (toFrac > 0 && s.hp <= toFrac * s.maxHp + 0.5)) killed++;
      else if (s.ai && s.ai.escaped) esc++;
      else if (!s.gone) live++;
    }
    while ((o.killed | 0) < killed) { o.killed = (o.killed | 0) + 1; sayOnce(w, m, st, `kill${o.killed}`); }
    o.live = live; o.escaped = esc;
    const need = typeof p.count === 'number' ? p.count : null;
    o.have = need != null || st.countLabel ? killed : live;
    if (esc > 0 && (need != null ? killed + live < need : true)) { R.fail = 'escaped'; return; }
    if (need != null) {
      R.prog = killed / need;
      R.done = killed >= need;
    } else {
      R.prog = o.seen.length ? killed / o.seen.length : 0;
      R.done = live === 0 && (m.rt.t || 0) >= 0.5 && !wavePending(w, m, tag);
    }
  },
  count(w, m, st, o, out) {
    const p = pOf(st);
    if (typeof p.count === 'number') return setCount(out, o.killed | 0, p.count, st.countLabel || 'down');
    if (st.countLabel) return setCount(out, o.killed | 0, (o.seen ? o.seen.length : 0) - (o.escaped | 0), st.countLabel);
    return setCount(out, o.live | 0, null, 'left');
  },
  hint(w, m, st, o, h) {
    const p = pOf(st), tag = p.tag || 'obj', pl = w.player;
    h.objN = addTagged(w, m, h, tag);
    const first = h.objN ? w.byId.get(h.targets[0]) : null;
    if (first) { A.x = first.x; A.y = first.y; A.vx = first.vx; A.vy = first.vy; } else if (pl && countTagged(w, m, tag)) {
      const s = firstTagged(w, m, tag); A.x = s.x; A.y = s.y; A.vx = s.vx; A.vy = s.vy;
    } else stagePos(w, m, A);
    setPoint(h, A, 400, false);
    if (pl) addHostiles(w, h, pl.x, pl.y, 2600);
  },
});

const destroySee = (w, m, st, o) => see(w, m, o, pOf(st).tag || 'obj', pOf(st).toFrac || 0);

const scan = prim({
  start(w, m, st, o) {
    const p = pOf(st);
    o.pts = p.pts || (p.tag ? null : [stageAt(m)]);
    o.tickT = 0; o.warnT = -99; o.scanning = false; o.half = false;
    if (o.pts) {
      const k = keepOf(m, st);
      if (!Array.isArray(k.d) || k.d.length !== o.pts.length) k.d = o.pts.map(() => 0);
      o.pp = k.d.map((v) => (v ? 1 : 0));
      o.have = o.pp.filter((v) => v >= 1).length;
      o.half = o.have * 2 >= o.pts.length; // a restart past half way does not say `half` again
      o.bIds = beacons(w, m, st, o.pts, p.skin || (p.sys === 'guns' ? 'bonfire' : p.sys === 'shields' ? 'lamp' : 'buoy'), p.r ?? 330, p.label || null);
      beaconStates(w, o.bIds, o.pp.indexOf(0) < 0 ? o.pts.length : o.pp.indexOf(0));
    } else {
      o.sp = new Map(); o.fin = 0; o.seen = []; o.seenIds = new Set();
      o.revealK = p.reveal ? p.reveal[Math.floor(rngOf(w, m)() * p.reveal.length)] : 0;
      o.revealed = false;
      see(w, m, o, p.tag);
    }
  },
  tick(w, m, st, o, dt, R) {
    const p = pOf(st), pl = w.player;
    const sys = p.sys || 'radar', min = p.min ?? 2, secs = (p.secs ?? 6) * easeMul(m, 0.15), r = p.r ?? (o.pts ? 330 : 420);
    let inside = false, gain = false, gx = 0, gy = 0, gp = 0;
    const pips = pl && pl.alive ? (sys === 'radar' ? radarPips(pl) : pl.power[sys] | 0) : 0;
    const rate = pips >= min ? pips / min / secs : 0;
    if (o.pts) {
      const n = o.pts.length;
      let first = -1;
      for (let i = 0; i < n; i++) if (o.pp[i] < 1) { first = i; break; }
      for (let i = 0; i < n && pl && pl.alive; i++) {
        if (o.pp[i] >= 1 || (p.order && i !== first)) continue;
        refPos(w, m, o.pts[i], A);
        if (Math.hypot(pl.x - A.x, pl.y - A.y) >= r) continue;
        inside = true;
        if (rate <= 0) continue;
        o.pp[i] = Math.min(1, o.pp[i] + rate * dt);
        gain = true; gx = A.x; gy = A.y; gp = o.pp[i];
        if (o.pp[i] >= 1) {
          keepOf(m, st).d[i] = 1;
          emit(w, { type: 'scanDone', x: A.x, y: A.y });
          emit(w, { type: 'ui', name: 'scan' });
          let next = n;
          for (let j = 0; j < n; j++) if (o.pp[j] < 1) { next = j; break; }
          sayOnce(w, m, st, `point${i + 1}`);
          if (next < n) sayBeat(w, m, st, 'scanned');
          beaconStates(w, o.bIds, next);
        }
      }
      let sum = 0, fin = 0;
      for (const v of o.pp) { sum += v; if (v >= 1) fin++; }
      o.have = fin;
      R.prog = sum / n;
      R.done = fin >= n;
    } else {
      see(w, m, o, p.tag);
      let sum = 0, fin = 0, unscanned = 0;
      for (const s of o.seen) {
        let v = o.sp.get(s.id);
        if (v < 1 && !s.alive) { v = 1; o.sp.set(s.id, 1); } // a tagged ship that dies counts as scanned
        if (v < 1) unscanned++;
      }
      for (const s of o.seen) {
        let v = o.sp.get(s.id);
        if (v < 1 && s.alive && pl && pl.alive && Math.hypot(pl.x - s.x, pl.y - s.y) < r) {
          inside = true;
          if (rate > 0) {
            v = Math.min(1, v + rate * dt); o.sp.set(s.id, v);
            gain = true; gx = s.x; gy = s.y; gp = v;
            if (v >= 1) {
              o.fin++; unscanned--;
              emit(w, { type: 'scanDone', x: s.x, y: s.y });
              emit(w, { type: 'ui', name: 'scan' });
              if (o.revealK && !o.revealed && (o.fin >= o.revealK || unscanned <= 0)) {
                o.revealed = true;
                s.tags = s.tags ? [...s.tags] : [];
                if (!s.tags.includes('mark')) s.tags.push('mark');
                if (!s.tag) s.tag = 'mark';
                sayOnce(w, m, st, 'found'); sayOnce(w, m, st, 'reveal');
              } else { sayBeat(w, m, st, 'honest'); if (unscanned > 0) sayBeat(w, m, st, 'scanned'); }
            }
          }
        }
        sum += v; if (v >= 1) fin++;
      }
      o.have = fin;
      const n = o.seen.length;
      R.prog = n ? sum / n : 0;
      R.done = o.revealed || (n > 0 && fin >= n);
    }
    o.scanning = gain;
    if (gain) {
      o.tickT -= dt;
      if (o.tickT <= 0) { o.tickT = 0.5; emit(w, { type: 'scanTick', x: gx, y: gy, prog: gp }); }
    }
    if (!o.half && R.prog >= 0.5) { o.half = true; sayOnce(w, m, st, 'half'); }
    if (inside && rate <= 0 && w.t - o.warnT >= 6) {
      o.warnT = w.t;
      const SYS = sys.toUpperCase();
      sayBeat(w, m, st, 'weak', { SYS, min }, 'ENGINEER: {SYS} is too weak. Give it {min} or more power!', 'eng', 'warn');
    }
  },
  count(w, m, st, o, out) {
    const n = o.pts ? o.pts.length : o.seen ? o.seen.length : 0;
    return n > 1 ? setCount(out, o.have | 0, n, st.countLabel || 'scanned') : null;
  },
  hint(w, m, st, o, h) {
    const p = pOf(st), pl = w.player, r = p.r ?? (o.pts ? 330 : 420);
    // the ring's own label is a noun; while progress rises the HUD shows the stage's word (70 3.14), so a ring that is
    // not filling (too little power) never reads SCANNING. A template's own label is used for both.
    const label = p.label || (p.sys === 'guns' ? 'LIGHT' : p.sys === 'shields' ? 'CHARGE' : 'SCAN');
    const word = p.label ? null : p.sys === 'guns' ? 'LIGHTING' : p.sys === 'shields' ? 'CHARGING' : 'SCANNING';
    let best = Infinity;
    if (o.pts) {
      let first = -1;
      if (o.pp) for (let i = 0; i < o.pp.length; i++) if (o.pp[i] < 1) { first = i; break; }
      for (let i = 0; i < o.pts.length; i++) {
        refPos(w, m, o.pts[i], A);
        const k = marker(h, 'ring', A.x, A.y, r, label);
        k.word = word; k.prog = o.pp ? o.pp[i] : 0; k.state = o.pp && o.pp[i] >= 1 ? 'done' : 'todo'; k.n = i + 1;
        if (o.pp && o.pp[i] >= 1) continue;
        if (p.order && i !== first) continue;
        const d = pl ? Math.hypot(pl.x - A.x, pl.y - A.y) : 0;
        if (d < best) { best = d; setPoint(h, A, r * 0.7, true); }
      }
    } else if (o.seen) {
      for (const s of o.seen) {
        if (!s.alive || (o.sp.get(s.id) || 0) >= 1) continue;
        const k = marker(h, 'ring', s.x, s.y, r, label);
        k.word = word; k.prog = o.sp.get(s.id) || 0; k.state = 'todo';
        const d = pl ? Math.hypot(pl.x - s.x, pl.y - s.y) : 0;
        if (d < best) { best = d; A.x = s.x; A.y = s.y; A.vx = s.vx; A.vy = s.vy; setPoint(h, A, r * 0.7, true); }
      }
      if (best === Infinity) { stagePos(w, m, A); setPoint(h, A, r * 0.7, true); }
    }
    if (pl) addHostiles(w, h, pl.x, pl.y, 900);
  },
});

// ---------------------------------------------------------------- escort (2.6 convoys)

const escort = prim({
  start(w, m, st, o) {
    const p = pOf(st);
    o.route = (p.route || NO_LIST).map((ref) => livePoint(w, m, ref));
    o.seen = []; o.seenIds = new Set(); o.arr = new Set(); o.safe = 0; o.total = 0; o.sx = null; o.sy = 0;
    o.waitT = -99; o.waveT = 0; o.stopT = 0; o.surv = 0; o.cx = 0; o.cy = 0; o.idx = 0;
    see(w, m, o, p.tag || 'convoy');
    o.total = o.seen.length;
    const last = p.route && p.route[p.route.length - 1];
    if (last) o.bIds = beacons(w, m, st, [last], 'jump', 200, 'JUMP');
  },
  tick(w, m, st, o, dt, R) {
    const p = pOf(st), pl = w.player, n = o.route.length;
    see(w, m, o, p.tag || 'convoy');
    o.total = o.seen.length;
    let cx = 0, cy = 0, live = 0, surv = o.safe, idx = 0, moving = 0;
    for (const s of o.seen) {
      if (!s.alive || s.gone) continue;
      surv++; live++; cx += s.x; cy += s.y;
      if (!o.arr.has(s.id)) { moving++; if (s.ai) idx = Math.max(idx, s.ai.routeIdx | 0); }
    }
    o.surv = surv;
    if (live) { cx /= live; cy /= live; o.cx = cx; o.cy = cy; }
    if (o.sx == null && live) { o.sx = cx; o.sy = cy; }
    const need = p.need ?? 1;
    if (o.total > 0 && surv < need) { R.fail = 'convoy'; return; }
    // speed: cruise, slow with hostiles near any convoy ship, a quarter when the crew wanders off, stop to wave
    let v = p.speed ?? 90;
    let threat = false;
    for (const s of o.seen) {
      if (!s.alive || s.gone || o.arr.has(s.id)) continue;
      for (const e of w.ships) if (isThreat(e) && Math.abs(e.x - s.x) < 900 && Math.abs(e.y - s.y) < 900 && Math.hypot(e.x - s.x, e.y - s.y) < 900) { threat = true; break; }
      if (threat) break;
    }
    if (threat) v = p.slow ?? 35;
    if (pl && pl.alive && live && Math.hypot(pl.x - cx, pl.y - cy) > (p.leash ?? 1100)) {
      v *= 0.25;
      if (w.t - o.waitT >= 20) {
        o.waitT = w.t;
        const cs = m.vars && m.vars.callsign ? m.vars.callsign : (o.seen[0] && o.seen[0].name) || 'Convoy';
        sayBeat(w, m, st, 'wait', { callsign: cs }, '{callsign}: "Wait for us!"', 'all', 'quest');
      }
    }
    const wave = p.antics && p.antics.wave;
    if (wave) {
      if (o.stopT > 0) { o.stopT -= dt; v = 0; } else {
        o.waveT += dt;
        if (o.waveT >= (wave.every ?? 20)) { o.waveT = 0; o.stopT = wave.secs ?? 4; sayBeat(w, m, st, wave.say || 'antics'); }
      }
    }
    // each ship flies the route in line astern; the end parks (stay) or warps out
    const lastPt = n ? o.route[n - 1] : null;
    let prev = null;
    for (const s of o.seen) {
      if (!s.alive || s.gone || o.arr.has(s.id)) continue;
      const ai = s.ai;
      if (ai && n && (ai.route !== o.route || (ai.mode !== 'haul' && !s.disabled))) { setMode(w, s, 'haul', { route: o.route, speed: v }); ai.routeIdx = 0; }
      if (ai) ai.speed = prev && Math.hypot(prev.x - s.x, prev.y - s.y) < 120 ? v * 0.5 : v;
      prev = s;
      if (lastPt && Math.hypot(s.x - lastPt.x, s.y - lastPt.y) < 200) {
        o.arr.add(s.id);
        if (p.stay) { if (ai) setMode(w, s, 'park', { home: lastPt }); } else {
          emit(w, { type: 'convoySafe', ship: s });
          s.gone = true; o.safe++;
        }
      }
    }
    // progress: the convoy's centroid along start → route points
    let total = 0, along = 0, px = o.sx ?? cx, py = o.sy;
    for (let i = 0; i < n; i++) {
      const q = o.route[i], seg = Math.hypot(q.x - px, q.y - py);
      if (i < idx) along += seg;
      else if (i === idx && live) along += Math.max(0, seg - Math.hypot(q.x - cx, q.y - cy));
      total += seg; px = q.x; py = q.y;
    }
    o.idx = idx;
    const allIn = o.total > 0 && moving === 0;
    R.prog = allIn ? 1 : total > 0 ? clamp(along / total, 0, 0.99) : 0;
    o.have = surv;
    R.done = allIn && surv >= need && (m.rt.t || 0) >= 0.5;
  },
  count(w, m, st, o, out) { return o.total ? setCount(out, o.surv | 0, o.total, st.countLabel || 'safe') : null; },
  hint(w, m, st, o, h) {
    const n = o.route ? o.route.length : 0;
    for (const s of o.seen || NO_LIST) if (s.alive && !s.gone) h.protect.push(s.id);
    if (n) { const q = o.route[n - 1]; marker(h, 'jump', q.x, q.y, 200, 'JUMP'); }
    if (h.protect.length && n) {
      const q = o.route[Math.min(o.idx | 0, n - 1)], dx = q.x - o.cx, dy = q.y - o.cy, d = Math.hypot(dx, dy) || 1;
      A.x = o.cx + (dx / d) * Math.min(200, d); A.y = o.cy + (dy / d) * Math.min(200, d); A.vx = 0; A.vy = 0;
      setPoint(h, A, 350, false);
      addHostiles(w, h, o.cx, o.cy, 1200);
    } else { stagePos(w, m, A); setPoint(h, A, 350, false); }
  },
});

// ---------------------------------------------------------------- defend

function wardOf(w, m, st) { return firstTagged(w, m, pOf(st).tag || 'ward'); }

function spawnWave(w, m, st, o) {
  const p = pOf(st), k = o.wave, spec0 = p.waves[k];
  const spec = Array.isArray(spec0) ? { squad: spec0 } : { ...spec0 };
  const ward = wardOf(w, m, st);
  if (ward) { A.x = ward.x; A.y = ward.y; } else stagePos(w, m, A);
  const rng = rngOf(w, m), from = spec.from || p.from;
  let a;
  if (from === 'out') { bodyOf(w, m, stageAt(m, m.stage, true), B); a = Math.atan2(A.y - B.y, A.x - B.x); }
  else if (from && from !== 'random') { refPos(w, m, from, B); a = Math.atan2(B.y - A.y, B.x - A.x); }
  else a = rng.range(0, TAU);
  a += rng.range(-0.4, 0.4);
  const d = spec.dist ?? p.dist ?? 1500;
  const ships = spawnAt(w, m, { faction: 'target', team: 'E', tag: spec.tag || 'wave', ...spec }, A.x + Math.cos(a) * d, A.y + Math.sin(a) * d,
    { mode: 'guard', home: ward || livePoint(w, m, stageAt(m)), homeR: 500 });
  const first = spec.aimFirst ?? p.aimFirst;
  if (ships.length && first) ships[0].aim = first;
  o.waves.push(ships);
  o.wave++; o.spawnT = m.rt.t || 0;
  emit(w, { type: 'wave', n: o.wave, of: p.waves.length });
  if (ships.length) emit(w, { type: 'ui', name: 'alarm' });
  sayOnce(w, m, st, `wave${o.wave}`);
}

// Flares a timed defend stage counts (p.count.flares; else what its flare comp will burn in p.secs).
function flaresOf(st) {
  const p = pOf(st), f = st.comps && st.comps.find((c) => c.type === 'flare');
  if (p.count && p.count.flares != null) return p.count.flares;
  if (!f || !p.secs) return 0;
  const first = f.first ?? 12, every = f.every, secs = f.secs ?? 5;
  if (!every) return first + secs <= p.secs ? 1 : 0;
  return Math.max(0, Math.floor((p.secs - first - secs) / every) + 1);
}

const defend = prim({
  start(w, m, st, o) {
    const p = pOf(st);
    o.waves = []; o.wave = 0; o.cleared = 0; o.spawnT = 0; o.clearT = 0;
    o.secs = p.secs || 0; o.left = o.secs; o.flares = flaresOf(st);
  },
  tick(w, m, st, o, dt, R) {
    const p = pOf(st), need = p.need ?? 1, t = m.rt.t || 0;
    if (t >= 0.5 && countTagged(w, m, p.tag || 'ward') < need) { R.fail = 'ward'; return; }
    if (p.waves && p.waves.length) {
      const of = p.waves.length;
      let cleared = 0;
      for (const ws of o.waves) {
        let alive = false;
        for (const s of ws) if (s.alive && !s.gone && !s.yielded && s.team === 'E') { alive = true; break; }
        if (!alive) cleared++;
      }
      if (cleared > o.cleared) { o.cleared = cleared; o.clearT = t; }
      if (o.wave < of) {
        const go = o.wave === 0 ? t >= 1 : (o.cleared >= o.wave && t - o.clearT >= (p.gap ?? 8)) || t - o.spawnT >= (p.maxWave ?? 45);
        if (go) spawnWave(w, m, st, o);
      }
      o.have = o.cleared;
      R.prog = o.cleared / of;
      R.done = o.wave >= of && o.cleared >= of;
      return;
    }
    o.left -= dt;
    let fl = 0;
    if (o.flares) { const cs = flareState(m, st); fl = cs ? cs.done | 0 : 0; }
    o.have = o.flares ? fl : 0;
    R.prog = o.secs ? 1 - Math.max(0, o.left) / o.secs : 1;
    R.done = o.left <= 0;
  },
  count(w, m, st, o, out) {
    const p = pOf(st);
    if (p.waves && p.waves.length) return setCount(out, o.cleared | 0, p.waves.length, st.countLabel || 'waves');
    return o.flares ? setCount(out, o.have | 0, o.flares, st.countLabel || 'flares') : null;
  },
  hint(w, m, st, o, h) {
    const p = pOf(st), tag = p.tag || 'ward';
    tagged(w, m, tag, SCR);
    for (const s of SCR) if (!s.yielded) h.protect.push(s.id);
    const ward = SCR[0];
    if (ward) { A.x = ward.x; A.y = ward.y; A.vx = ward.vx; A.vy = ward.vy; } else stagePos(w, m, A);
    setPoint(h, A, 600, false);
    addHostiles(w, h, A.x, A.y, 2600);
    if (!(p.waves && p.waves.length) && o.secs) setTimer(h, Math.max(0, o.left), 'pressure', 'HOLD ON');
  },
});
function flareState(m, st) {
  const comps = st.comps, rt = m.rt;
  if (!comps || !rt.comps) return null;
  for (let i = 0; i < comps.length; i++) if (comps[i].type === 'flare') return rt.comps[i] || null;
  return null;
}

// ---------------------------------------------------------------- collect

const pickupTag = (q, tag) => q.kind === 'pickup' && hasTag(q, tag);
export const pickupSeen = (w, q) => {
  if (!q.hidden || q.seen) return true;
  const p = w.player;
  return !!p && (radarPips(p) >= 3 || Math.hypot(p.x - q.x, p.y - q.y) < 500);
};
const needOf = (m, p) => (m.keep && m.keep.popped && (p.needPopped ?? p.popped) != null ? p.needPopped ?? p.popped : p.need ?? 1);

const collect = prim({
  start(w, m, st, o) {
    const k = keepOf(m, st);
    k.n = k.n | 0; o.have = k.n; o.lost0 = m.rt.lostPickups | 0; o.hidden = false; o.got = 0;
  },
  tick(w, m, st, o, dt, R) {
    const p = pOf(st), tag = p.tag || 'pod', r = p.r ?? MT.pickupR, pl = w.player, k = keepOf(m, st), need = needOf(m, p);
    let left = 0;
    for (let i = w.props.length - 1; i >= 0; i--) {
      const q = w.props[i];
      if (q.missionId !== m.uid || !pickupTag(q, tag)) continue;
      if (q.carriedBy == null && pl && pl.alive && Math.hypot(pl.x - q.x, pl.y - q.y) < pl.radius + r
        && (p.speedMax == null || relSpeed(pl, q) <= p.speedMax)) {
        w.props.splice(i, 1);
        k.n++; o.got++;
        const bt = m.rt.bonusT || (m.rt.bonusT = {});
        const got = bt.got || (bt.got = {});
        got[tag] = (got[tag] || 0) + 1;
        emit(w, { type: 'pickup', skin: q.skin, x: q.x, y: q.y });
        emit(w, { type: 'ui', name: 'coin' });
        sayOnce(w, m, st, `got${k.n}`);
        continue;
      }
      left++;
    }
    o.have = k.n;
    const lost = (m.rt.lostPickups | 0) - o.lost0;
    if (lost > 0 && k.n + left < need) { R.fail = 'short'; return; }
    R.prog = need > 0 ? k.n / need : 1;
    R.done = k.n >= need;
  },
  count(w, m, st, o, out) { return setCount(out, o.have | 0, needOf(m, pOf(st)), st.countLabel || 'pods'); },
  hint(w, m, st, o, h) {
    const p = pOf(st), tag = p.tag || 'pod', pl = w.player, r = p.r ?? MT.pickupR;
    let best = Infinity, hidden = 0;
    for (const q of w.props) {
      if (q.missionId !== m.uid || !pickupTag(q, tag)) continue;
      if (q.carriedBy != null) continue;
      if (!pickupSeen(w, q)) { hidden++; continue; }
      marker(h, 'pickup', q.x, q.y, q.r || 18, PICK_LABEL[q.skin] || 'POD');
      const d = pl ? Math.hypot(pl.x - q.x, pl.y - q.y) : 0;
      if (d < best) { best = d; A.x = q.x; A.y = q.y; A.vx = q.vx || 0; A.vy = q.vy || 0; }
    }
    o.hidden = best === Infinity && hidden > 0;
    if (best < Infinity) setPoint(h, A, (pl ? pl.radius : 30) + r, false);
    else { stagePos(w, m, A); setPoint(h, A, 400, false); }
    // ships carrying a pickup first, then hostiles near us
    if (pl) addHostiles(w, h, pl.x, pl.y, 900, carrying);
    for (const s of w.ships) if (s.carry != null && isThreat(s) && !h.targets.includes(s.id) && h.targets.length < 6) h.targets.unshift(s.id);
    if (h.targets.length > 6) h.targets.length = 6;
  },
});
const carrying = (s) => s.carry != null;
const PICK_LABEL = { crate: 'CRATE', egg: 'EGG', barrel: 'BARREL', gold: 'GOLD', fluff: 'FLUFF', pod: 'POD' };

// ---------------------------------------------------------------- deliver

// The planet a hail delivery is handed in at: p.to (a var holding a planet id, a planet id, 'giverPlanet'), else
// the stage's anchor when that names a planet.
export function deliverPlanet(w, m, st) {
  const p = pOf(st);
  return planetIdOf(m, p.to || stageAt(m)) || m.giverPlanet;
}

const deliver = prim({
  start(w, m, st, o) { o.dw = 0; o.d0 = 0; o.hailed = false; },
  tick(w, m, st, o, dt, R) {
    const p = pOf(st), pl = w.player;
    if ((p.how || 'hail') === 'hail') {
      const pid = deliverPlanet(w, m, st), pt = planetOf(w, pid);
      if (pt && pl && pl.alive) { const d = Math.hypot(pl.x - pt.x, pl.y - pt.y); if (!o.d0) o.d0 = Math.max(1, d); R.prog = clamp(1 - d / o.d0, 0, 0.95); }
      R.done = !!(o.hailed || o.done);
      if (R.done) R.prog = 1;
      return;
    }
    if (!pl || !pl.alive) return;
    refPos(w, m, p.to || stageAt(m), A);
    const d = Math.hypot(pl.x - A.x, pl.y - A.y), r = p.r ?? 200, dwell = p.dwell || 0;
    if (!o.d0) o.d0 = Math.max(d, r + 1);
    const inside = d < r && relSpeed(pl, A) <= (p.speedMax ?? 160);
    o.dw = inside ? o.dw + dt : 0;
    R.prog = inside ? (dwell ? 0.5 + 0.5 * Math.min(1, o.dw / dwell) : 1) : 0.5 * clamp(1 - (d - r) / (o.d0 - r), 0, 1);
    R.done = inside && o.dw >= dwell;
  },
  hint(w, m, st, o, h) {
    const p = pOf(st);
    if ((p.how || 'hail') === 'hail') {
      const pid = deliverPlanet(w, m, st), pt = planetOf(w, pid);
      h.hail = pid;
      if (pt) { A.x = pt.x; A.y = pt.y; A.vx = 0; A.vy = 0; setPoint(h, A, pt.radius + 400, true); }
      const pl = w.player;
      if (pl) addHostiles(w, h, pl.x, pl.y, 1500);
      return;
    }
    refPos(w, m, p.to || stageAt(m), A);
    const r = p.r ?? 200;
    setPoint(h, A, r, true);
    h.speedMax = p.speedMax ?? 160;
    const k = marker(h, 'drop', A.x, A.y, r, 'DROP');
    k.prog = p.dwell ? Math.min(1, (o.dw || 0) / p.dwell) : null;
    const pl = w.player;
    if (pl) addHostiles(w, h, pl.x, pl.y, 1500);
  },
});

// ---------------------------------------------------------------- disable

function disableShip(w, m, st, s, parts) {
  s.disabled = true; s.team = 'N';
  for (const id of parts) { const sta = stationOf(s, id); if (sta) { sta.offline = true; sta.integ = 0; sta.latched = true; } }
  if (s.ai) setMode(w, s, 'disabled');
  s.tele = null;
  emit(w, { type: 'disabled', ship: s });
  sayBeat(w, m, st, 'disabled');
}

const disable = prim({
  start(w, m, st, o) { o.board = 0; o.boardStart = false; o.mark = firstTagged(w, m, pOf(st).tag || 'mark'); o.limp = false; o.boardT = 0; o.part = null; },
  tick(w, m, st, o, dt, R) {
    const p = pOf(st), tag = p.tag || 'mark', parts = p.parts || ['engine'], rt = m.rt, pl = w.player;
    const live = firstTagged(w, m, tag);
    if (live) o.mark = live;
    const s = o.mark;
    if (!s) return;
    if (!s.alive) { // only a mark with floor 0 can die (pir_heist); the framework says `popped` for `done`
      o.part = null;
      if ((p.onKill || 'fail') === 'advance') { (m.keep || (m.keep = {})).popped = true; R.done = true; R.popped = true; R.prog = 1; } else R.fail = 'popped';
      return;
    }
    if (!s.disabled && s.ai && s.ai.escaped) { R.fail = 'escaped'; return; }
    if (!s.disabled) {
      let off = 0;
      o.part = null;
      for (const id of parts) { if (!stationOf(s, id) || stationOff(s, id)) off++; else if (!o.part) o.part = partLabel(id); }
      if (off === parts.length) disableShip(w, m, st, s, parts);
      else {
        // the gunner's lock lands on the part this stage wants (30 2.1; released by the upkeep)
        const req = rt.partReq || (rt.partReq = { id: 0, part: null });
        req.id = s.id; req.part = o.part;
        w.partRequest = req;
        if (!o.limp && s.capture && s.hp < TUNE.captureBelow * s.maxHp) {
          o.limp = true;
          sayBeat(w, m, st, 'limping', null, 'It is limping! Easy on the trigger.', 'weapons', 'warn');
        }
        R.prog = (p.board ? 0.5 : 1) * (off / parts.length);
        return;
      }
    }
    o.part = null;
    const b = p.board;
    if (!b) { R.prog = 1; R.done = true; recordClean(m, s); return; }
    const secs = (b.secs ?? 5) * easeMul(m, 0.15);
    if (pl && pl.alive && Math.hypot(pl.x - s.x, pl.y - s.y) < (b.r ?? MT.boardR) && relSpeed(pl, s) <= (b.relMax ?? MT.boardRel)) {
      if (!o.boardStart) { o.boardStart = true; sayOnce(w, m, st, 'boarding'); }
      o.board += dt;
      o.boardT -= dt;
      if (o.boardT <= 0) { o.boardT = 0.5; emit(w, { type: 'boardTick', prog: Math.min(1, o.board / secs), left: Math.max(0, secs - o.board), ship: s }); }
    }
    R.prog = 0.5 + 0.5 * Math.min(1, o.board / secs);
    if (o.board >= secs) { R.done = true; recordClean(m, s); emit(w, { type: 'boarded', ship: s }); }
  },
  hint(w, m, st, o, h) {
    const p = pOf(st), s = o.mark, pl = w.player;
    if (!s || !s.alive) { stagePos(w, m, A); setPoint(h, A, 400, false); if (pl) addHostiles(w, h, pl.x, pl.y, 2600); return; }
    A.x = s.x; A.y = s.y; A.vx = s.vx; A.vy = s.vy;
    h.marks.push(s.id);
    if (!s.disabled) {
      h.targets.push(s.id); h.objN = 1;
      h.part = o.part;
      setPoint(h, A, ((p.board && p.board.r) || MT.boardR) * 0.8, false);
    } else {
      h.spare.push(s.id);
      const b = p.board;
      setPoint(h, A, (b ? b.r ?? MT.boardR : MT.boardR) * 0.8, !!b);
      if (b) h.speedMax = b.relMax ?? MT.boardRel;
    }
    if (pl) addHostiles(w, h, pl.x, pl.y, 2600);
  },
});
function recordClean(m, s) {
  const bt = m.rt.bonusT || (m.rt.bonusT = {});
  bt.clean = s.maxHp > 0 ? s.hp / s.maxHp : 1;
}

// ---------------------------------------------------------------- evade, stealth, survive

const hunterOf = (s, tag) => s.team === 'E' && (hasTag(s, tag) || s.hunter || (s.ai && s.ai.mode === 'hunt'));

const evade = prim({
  start(w, m, st, o) { o.clear = 0; o.d0 = 0; o.mode = 'reach'; o.hx = 0; o.hy = 0; o.hn = 0; },
  tick(w, m, st, o, dt, R) {
    const p = pOf(st), pl = w.player;
    o.mode = p.mode === 'auto' ? (m.alarm ? 'lose' : 'reach') : p.mode || 'reach';
    if (!pl || !pl.alive) return;
    if (o.mode === 'reach') {
      stagePos(w, m, A);
      const d = Math.hypot(pl.x - A.x, pl.y - A.y), r = p.r ?? 400;
      if (!o.d0) o.d0 = Math.max(d, r + 1);
      R.prog = clamp(1 - (d - r) / (o.d0 - r), 0, 1);
      R.done = d < r;
      return;
    }
    const tag = p.tag || 'hunter', ld = p.loseDist ?? 2200, k0 = scopeFrom(m);
    let near = false, hx = 0, hy = 0, hn = 0;
    for (const s of w.ships) {
      if (!s.alive || s.gone || !inScope(m, s, k0) || !hunterOf(s, tag)) continue;
      hx += s.x; hy += s.y; hn++;
      if (Math.abs(s.x - pl.x) < ld && Math.abs(s.y - pl.y) < ld && Math.hypot(s.x - pl.x, s.y - pl.y) < ld) near = true;
    }
    o.hn = hn; if (hn) { o.hx = hx / hn; o.hy = hy / hn; }
    o.clear = near || wavePending(w, m, tag) ? 0 : o.clear + dt;
    const secs = p.loseSecs ?? 8;
    R.prog = Math.min(1, o.clear / secs);
    R.done = o.clear >= secs;
  },
  hint(w, m, st, o, h) {
    const p = pOf(st), pl = w.player;
    if (o.mode === 'lose' && pl) {
      let dx, dy;
      if (o.hn) { dx = pl.x - o.hx; dy = pl.y - o.hy; } else { dx = Math.cos(pl.a); dy = Math.sin(pl.a); }
      const d = Math.hypot(dx, dy) || 1;
      A.x = pl.x + (dx / d) * 3000; A.y = pl.y + (dy / d) * 3000; A.vx = 0; A.vy = 0;
      // keep the run inside the map and clear of the sun
      const R = Math.hypot(A.x, A.y);
      if (R > 13000) { A.x *= 13000 / R; A.y *= 13000 / R; }
      if (R < 1500) { A.x *= 1500 / Math.max(1, R); A.y *= 1500 / Math.max(1, R); }
      setPoint(h, A, p.r ?? 400, false);
      return;
    }
    stagePos(w, m, A);
    setPoint(h, A, p.r ?? 400, false);
    marker(h, 'exit', A.x, A.y, p.r ?? 400, 'EXIT');
  },
});

// The sneak's goal (30 1.6): p.alt (the `at` planet's surface + alt on the crew's bearing, fixed at activation),
// else p.to, else the stage anchor ('@tag' rides on a moving ship).
const goalOf = (m, st, o) => o.goal || pOf(st).to || stageAt(m);

const stealth = prim({
  start(w, m, st, o) {
    const p = pOf(st);
    o.dw = 0; o.d0 = 0; o.goal = null;
    if (p.alt != null) {
      const pl = planetOf(w, planetIdOf(m, stageAt(m, m.stage, true))), pp = w.player;
      if (pl) {
        const a = pp ? Math.atan2(pp.y - pl.y, pp.x - pl.x) : Math.atan2(pl.y, pl.x), r = pl.radius + p.alt;
        o.goal = { a: pl.id, ox: Math.cos(a) * r, oy: Math.sin(a) * r };
      }
    }
  },
  tick(w, m, st, o, dt, R) {
    const p = pOf(st), pl = w.player;
    if (!pl || !pl.alive) return;
    refPos(w, m, goalOf(m, st, o), A);
    const d = Math.hypot(pl.x - A.x, pl.y - A.y), r = p.r ?? 250, dwell = p.dwell || 0;
    if (!o.d0) o.d0 = Math.max(d, r + 1);
    const inside = d < r;
    o.dw = inside ? o.dw + dt : 0;
    R.prog = inside ? (dwell ? 0.8 + 0.2 * Math.min(1, o.dw / dwell) : 1) : 0.8 * clamp(1 - (d - r) / (o.d0 - r), 0, 1);
    R.done = inside && o.dw >= dwell;
  },
  hint(w, m, st, o, h) {
    const p = pOf(st), r = p.r ?? 250;
    refPos(w, m, goalOf(m, st, o), A);
    setPoint(h, A, r, !!p.dwell);
    const k = marker(h, 'ring', A.x, A.y, r, st.label || 'HERE');
    k.prog = p.dwell ? Math.min(1, (o.dw || 0) / p.dwell) : null;
  },
});

const survive = prim({
  start(w, m, st, o) { const p = pOf(st); o.secs = (p.secs ?? 30) * easeMul(m, 0.15); o.left = o.secs; o.inside = true; },
  tick(w, m, st, o, dt, R) {
    const p = pOf(st), pl = w.player;
    let inside = true;
    if (p.zone && pl) { stagePos(w, m, A); inside = Math.hypot(pl.x - A.x, pl.y - A.y) < p.zone.r; }
    o.inside = inside;
    if (inside && pl && pl.alive) o.left -= dt;
    R.prog = 1 - Math.max(0, o.left) / o.secs;
    R.done = o.left <= 0;
  },
  hint(w, m, st, o, h) {
    const p = pOf(st), pl = w.player;
    stagePos(w, m, A);
    if (p.zone) { setPoint(h, A, p.zone.r * 0.6, false); marker(h, 'zone', A.x, A.y, p.zone.r, 'ZONE'); } else if (pl) {
      A.x = pl.x; A.y = pl.y; A.vx = pl.vx; A.vy = pl.vy; setPoint(h, A, 300, false);
    }
    if (pl) addHostiles(w, h, pl.x, pl.y, 2600);
    setTimer(h, Math.max(0, o.left ?? 0), 'pressure', 'HOLD ON');
  },
});

export const OBJECTIVES = Object.freeze({ goto, destroy, scan, escort, defend, collect, deliver, disable, evade, stealth, survive });

// ---------------------------------------------------------------- hint bits the primitives share

const PT = new WeakMap(); // one point object per hint, refilled in place
export function setPoint(h, q, radius, hold) {
  let pt = PT.get(h);
  if (!pt) PT.set(h, (pt = { x: 0, y: 0, vx: 0, vy: 0 }));
  pt.x = q.x; pt.y = q.y; pt.vx = q.vx || 0; pt.vy = q.vy || 0;
  h.point = pt; h.radius = radius; h.hold = !!hold;
}
const TM = new WeakMap();
// Offer a clock to the hint: hard beats pressure beats bonus; among pressures, the soonest (30 1.11).
export function setTimer(h, left, kind, label) {
  const RANK = kind === 'hard' ? 3 : kind === 'pressure' ? 2 : 1;
  const cur = h.timer, rank = cur ? (cur.kind === 'hard' ? 3 : cur.kind === 'pressure' ? 2 : 1) : 0;
  if (cur && (rank > RANK || (rank === RANK && cur.left <= left))) return;
  let t = TM.get(h);
  if (!t) TM.set(h, (t = { left: 0, kind: 'bonus', label: null }));
  t.left = left; t.kind = kind; t.label = label;
  h.timer = t;
}

// ---------------------------------------------------------------- bonuses (1.8)

function lose(w, m) {
  if (m.bonus !== 'open') return false;
  m.bonus = 'lost';
  emit(w, { type: 'bonus', won: false, text: m.bonusText || null, gold: m.bonusGold || 0 });
  return false;
}
const secsOf = (m, v) => (typeof v === 'string' ? Number(m.vars && m.vars[v]) || 0 : v || 0);
// A fast bonus's clock, from saved state so a reload does not restart it: the whole mission's active time
// (m.time), or that stage's (m.keep[stage].fastT, sticky like its gates).
export const fastTime = (m, b) => (b.stage ? (m.keep && m.keep[b.stage] && m.keep[b.stage].fastT) || 0 : m.time || 0);
const stageIdx = (m, id) => MISSIONS[m.tpl].stages.findIndex((s) => s.id === id);
// Every mission ship with the tag this mission ever had (refs, so a dead one is still seen as dead).
function refsOf(w, m, t, tag) {
  const set = t.refs || (t.refs = new Set()), ids = t.refIds || (t.refIds = new Set());
  for (const s of w.ships) if (s.missionId === m.uid && s.stage !== -1 && !ids.has(s.id) && hasTag(s, tag)) { ids.add(s.id); set.add(s); }
  return set;
}

export const BONUSES = Object.freeze({
  fast: {
    track(w, m, b, t, dt) {
      const st = stageOf(m);
      if (b.stage && st && st.id === b.stage) { const k = keepOf(m, st); k.fastT = (k.fastT || 0) + dt; }
      if (m.bonus === 'open' && fastTime(m, b) > secsOf(m, b.secs)) lose(w, m);
    },
    won: (w, m, b) => m.bonus !== 'lost' && fastTime(m, b) <= secsOf(m, b.secs),
  },
  hull: {
    track(w, m, b, t) { const p = w.player; if (p && p.alive && p.hp < (b.frac ?? 0.5) * p.maxHp) lose(w, m); },
    won: (w, m) => m.bonus !== 'lost',
  },
  allAlive: {
    track(w, m, b, t) { for (const s of refsOf(w, m, t, b.tag || 'convoy')) if (!s.alive) { lose(w, m); return; } },
    won(w, m, b, t) { if (m.bonus === 'lost') return false; for (const s of refsOf(w, m, t, b.tag || 'convoy')) if (!s.alive) return false; return true; },
  },
  wardHull: {
    track(w, m, b, t) { for (const s of refsOf(w, m, t, b.tag || 'ward')) if (!s.alive || s.hp < (b.frac ?? 0.5) * s.maxHp) { lose(w, m); return; } },
    won: (w, m) => m.bonus !== 'lost',
  },
  allyAlive: {
    track(w, m, b, t) {
      const set = allyRefs(w, m, t);
      if (!set.size) return;
      for (const s of set) if (s.alive) return;
      if (!alliesComing(m)) lose(w, m);
    },
    won(w, m, b, t) { if (m.bonus === 'lost') return false; for (const s of allyRefs(w, m, t)) if (s.alive) return true; return false; },
  },
  unseen: {
    track(w, m, b) { if (m.alarm && (b.until == null || m.stage < stageIdx(m, b.until))) lose(w, m); },
    won: (w, m) => m.bonus !== 'lost',
  },
  count: {
    track(w, m, b, t) {
      if (m.bonus !== 'open' || b.n === 'all') return;
      const tag = b.tag || 'pod', got = (t.got && t.got[tag]) || 0;
      let left = 0, pickups = false;
      for (const q of w.props) if (q.missionId === m.uid && q.kind === 'pickup' && hasTag(q, tag)) { left++; pickups = true; }
      if ((pickups || got > 0) && got + left + downs(w, m, t, tag) < b.n && (m.rt.lostPickups | 0) > 0) lose(w, m);
    },
    won(w, m, b, t) {
      if (m.bonus === 'lost') return false;
      const tag = b.tag || 'pod', got = (t.got && t.got[tag]) || 0, d = downs(w, m, t, tag);
      if (b.n === 'all') { const set = refsOf(w, m, t, tag); if (!set.size) return false; for (const s of set) if (s.alive && !s.yielded) return false; return true; }
      return got + d >= b.n;
    },
  },
  clean: {
    track(w, m, b, t) {
      const s = firstTagged(w, m, b.tag || 'mark');
      if (s && s.capture && s.hp < (b.frac ?? 0.5) * s.maxHp - 0.5) lose(w, m);
    },
    won(w, m, b, t) {
      if (m.bonus === 'lost') return false;
      if (t.clean != null) return t.clean >= (b.frac ?? 0.5) - 1e-6;
      const s = firstTagged(w, m, b.tag || 'mark');
      return !!s && s.hp >= (b.frac ?? 0.5) * s.maxHp - 0.5;
    },
  },
  noHit: {
    track(w, m, b, t) { for (const s of refsOf(w, m, t, b.tag || 'second')) if (s.provoked) { lose(w, m); return; } },
    won: (w, m) => m.bonus !== 'lost',
  },
  part: {
    track(w, m, b, t) {
      if (t.partHit) return;
      for (const s of refsOf(w, m, t, b.tag || 'obj')) if (s.alive && stationOff(s, b.part || 'engine')) { t.partHit = true; return; }
    },
    won: (w, m, b, t) => m.bonus !== 'lost' && !!t.partHit,
  },
  noHazard: {
    track(w, m, b, t) {
      const why = b.why || 'flare';
      if (!w.tally) w.tally = {};
      const cur = w.tally[why] || 0;
      if (t.base == null || cur < t.base) t.base = cur;
      if (cur > t.base + 0.01) lose(w, m);
    },
    won: (w, m) => m.bonus !== 'lost',
  },
});

// Tagged ships of the mission that went down (destroyed or yielded): the count bonus's "destroyed" half.
function downs(w, m, t, tag) {
  let n = 0;
  for (const s of refsOf(w, m, t, tag)) if (!s.alive || s.yielded) n++;
  return n;
}
// Ships an allies complication brought (its cs.ids), as refs.
function allyRefs(w, m, t) {
  const set = t.allies || (t.allies = new Set()), ids = t.allyIds || (t.allyIds = new Set());
  const st = stageOf(m), comps = st && st.comps, rt = m.rt;
  if (comps && rt.comps) {
    for (let i = 0; i < comps.length; i++) {
      const cs = rt.comps[i];
      if (comps[i].type !== 'allies' || !cs || !cs.ids) continue;
      for (const id of cs.ids) if (!ids.has(id)) { ids.add(id); const s = w.byId.get(id); if (s) set.add(s); }
    }
  }
  return set;
}
function alliesComing(m) {
  const sts = MISSIONS[m.tpl].stages, st = stageOf(m), rt = m.rt;
  if (st && st.comps && rt.comps) for (let i = 0; i < st.comps.length; i++) if (st.comps[i].type === 'allies' && rt.comps[i] && !rt.comps[i].fired) return true;
  for (let k = m.stage + 1; k < sts.length; k++) if (sts[k].comps && sts[k].comps.some((c) => c.type === 'allies')) return true;
  return false;
}
