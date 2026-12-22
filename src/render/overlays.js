// World-anchored overlays, drawn once in the one shared view (70 3.6, 3.14).
//
// export class Overlays
//   new Overlays(hud)   hud is the Hud (hud.js): reads hud.kit, hud.w, hud.R (layout rects in u), hud.blocks (rects
//                       in u that edge arrows must step aside for, refreshed by the Hud each frame before draw).
//   call(str, str2, x, y, color, size, life, kind)   a pooled callout (hud.floatText uses it).
//   event(ev)           intake (the Hud forwards every event): collision crash ram bonk text maneuver gadget
//                       shield incoming boardTick boarded disabled yield respawn warp. Callouts, floats and
//                       shouts live in a pool of 40; ram callouts and shouts follow their ship.
//   draw(ctx, fr)       once per frame, first in the HUD's draw order. ctx must already be in u-space
//                       (HudKit.begin sets scale dpr * k); clips itself to the free view; edge arrows are placed
//                       last on the arrow frame (priority, caps, slide 28u, step aside for hud.blocks, else 50%).
//   board               { prog, left, t } while boardTick events arrive (the Hud prints the prompt lane).
//   outsideZone         true while a `zone` marker exists and our ship is outside it (the alert lane).
// Reads from fr (the Hud's normalised frame): w, dt, time, project(x, y, h, out) -> out { x, y, ok } in CSS px
//   (scene.project: the one camera, so overlays sit on the picture), hint (missionHint or null; any field may be
//   missing), view (allegianceView or null), predictPath (optional), and w.player, w.ships, w.planets, w.sun,
//   w.lock, w.nearPlanet, w.kegs, w.c.
// Per frame: no allocation in the steady state (scratch points, pooled arrows and callouts); the helm
// path is recomputed every second frame into a Float32Array(2 x 160) owned here.
import { FACTIONS, SUN, WORLD_R } from '../sim/data.js';
import { FOCUS_SHARE, TECH } from '../sim/techdata.js';
import { radarPips, radarRange, isThreat, arcOf } from '../sim/core.js';
import { COL, ROLE_COLOR } from './hudkit.js';

let K = null;   // the HudKit of the Hud being drawn (set at the top of draw)

const TAU = Math.PI * 2;
const HELM = ROLE_COLOR.helm, WEAP = ROLE_COLOR.weapons, ENGC = ROLE_COLOR.eng, OBJ = COL.objective, SHC = COL.shield;
const GOOD = COL.good, WARN = COL.warn, ENEMY = COL.enemy, ALLY = COL.ally, NEUT = COL.neutral, PICK = COL.pickup;
const FLOAT_COL = { 'ON FIRE!': '#ff8a3d', 'TRAPPED!': '#9fe8ff', '???': '#fff27a', "WHERE'D THEY GO?": '#c7a6ff' };
const MANEUVER = { blink: 'BLINK!', boing: 'BOING!', ramspeed: 'RAMMING SPEED!', afterburn: 'AFTERBURN!' };
const GADGET = { overcharge: 'OVERCHARGE!', patchup: 'PATCH-UP!', brace: 'BRACE!', smokescreen: 'SMOKESCREEN!' };
const AIM = { hull: 'AIM: HULL', engine: 'AIM: ENGINE', weapons: 'AIM: WEAPONS', helm: 'AIM: HELM', reactor: 'AIM: REACTOR' };
const PART_OF = { helm: 'helm', engine: 'engine', reactor: 'reactor', guns: 'weapons', heavy: 'weapons' };
const RANGE = { plasma: 950, disint: 620, bubble: 700, storm: 520, scrap: 380 };   // fallbacks while TECH is a stub
// Arrow priorities (3.6.2) and per-kind caps for the whole view.
const PRI = { obj: 0, inc: 1, prot: 2, tgt: 3, boss: 4, pick: 5, planet: 6, threat: 7 };
const CAP = { obj: 1, inc: 2, prot: 2, tgt: 3, boss: 2, pick: 3, planet: 3, threat: 5 };
const KINDS = Object.keys(PRI);
const GATE_N = 7, GATE_STEP = 28, NEAR = 26;
const NODASH = [], DASH26 = [2, 6], DASH77 = [7, 7], DASH39 = [3, 9], DASH45 = [4, 5], DASH108 = [10, 8], DASH68 = [6, 8], DASH1412 = [14, 10], DASH34 = [3, 4], DASH65 = [6, 5], DASH129 = [12, 9], DASH46 = [4, 6];

const dfmt = (d) => (d >= 1000 ? (d / 1000).toFixed(1) + 'k' : String(Math.round(d / 10) * 10));
const dkey = (d) => (d >= 1000 ? 100000 + Math.round(d / 100) : Math.round(d / 10));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sel = (s) => (s?.ctl?.sub ?? null);
const idOf = (s) => (s && typeof s === 'object' ? s.id : s);
const arr = (v) => (Array.isArray(v) ? v : null);
function inList(list, id) { if (!Array.isArray(list)) return -1; for (let i = 0; i < list.length; i++) if (list[i] === id) return i; return -1; }
const STOCK_GUN = { id: 'plasma', mk: 1 };
function gunRange(s) {
  const g = s.tech?.gun || STOCK_GUN, t = TECH[g.id];
  return t?.mk?.[g.mk - 1]?.range || t?.range || RANGE[g.id] || 950;
}

export class Overlays {
  constructor(hud) {
    this.hud = hud;
    this.P = { x: 0, y: 0, ok: false }; this.Q = { x: 0, y: 0, ok: false }; this.S = { x: 0, y: 0, ok: false };
    this.T = { x: 0, y: 0, ok: false };
    this.path = new Float32Array(2 * 160); this.pathN = 0; this.pathHit = null; this.frame = 0;
    this.calls = [];                                 // pooled callouts, float texts and shouts
    this.arrows = []; this.nArrows = 0;              // pooled edge arrows
    this.order = [];                                 // arrow draw order (indices), reused
    this.count = {}; for (const k of KINDS) this.count[k] = 0;
    this.flash = { fore: 0, aft: 0, lockFore: 0, lockAft: 0, lockId: null };
    this.incoming = [];                              // { x, y, left } from `incoming` events
    this.board = null;                               // { prog, left, t }
    this.outsideZone = false;
    this.prog = new Float32Array(32); this.rising = new Uint8Array(32);
    this.pickI = new Int16Array(3); this.pickD = new Float64Array(3);
    this.fr = null; this.K = null; this.lbls = new Map();
    this.pbox = [0, 1, 2].map(() => ({ on: false, x: 0, y: 0, w: 0, h: 0 }));   // planet labels drawn this frame (u)
    this.scene = { project: (x, y, h, out) => this.fr.project(x, y, h, out) };   // for HudKit.groundArc (CSS px)
  }

  // ------------------------------------------------------------ events

  event(ev) {
    const w = this.hud.w, me = w?.player;
    switch (ev.type) {
      case 'collision': {
        if (!ev.player) break;   // only the crew's bumps get callouts (AI-vs-AI bumps happen all over the view)
        if (ev.boing) { this.call('BOUNCE!', null, ev.x, ev.y, '#9fe8ff', 16, 1.2, 'bump'); break; }
        const meA = idOf(ev.a) === me?.id;
        const ours = meA ? ev.dmgA : idOf(ev.b) === me?.id ? ev.dmgB : ev.dmgA;
        const theirs = meA ? ev.dmgB : idOf(ev.b) === me?.id ? ev.dmgA : ev.dmgB;
        this.call(`COLLISION -${Math.round(ours || 0)}`, theirs > 0.5 ? `-${Math.round(theirs)}` : null, ev.x, ev.y, '#ffb347', 16, 1.2, 'dent');
        break;
      }
      case 'crash': this.call(`CRASH -${Math.round(ev.dmg || 0)}`, null, ev.x, ev.y, '#ffb347', 16, 1.2, 'dent'); break;
      case 'bonk': this.call('BONK!', null, ev.x, ev.y, '#ffffff', 16, 1.2, 'plain'); break;
      case 'ram': {
        const victim = typeof ev.victim === 'object' ? ev.victim : w?.byId?.get(ev.victim);
        if (ev.byPlayer) {
          const c = this.call(`RAM! -${Math.round(ev.dmg || 0)}`, 'STUNNED', ev.x, ev.y, '#ffffff', 28, 1.25, 'ram');
          c.ship = victim || null;
        } else if (victim && victim === me) {
          const c = this.call(`RAMMED! -${Math.round(ev.dmg || 0)}`, null, ev.x, ev.y, ENEMY, 22, 1.4, 'plain');
          c.ship = me;
        }
        break;
      }
      case 'text': {
        if (ev.kind === 'verb' && this.recentShout(ev.str)) break;
        const kind = ev.kind || 'callout';
        const size = kind === 'verb' ? 22 : kind === 'callout' || kind === 'perk' ? 16 : 14;
        const col = ev.color || FLOAT_COL[ev.str] || (kind === 'gold' ? '#ffd34d' : kind === 'perk' ? OBJ : '#ffffff');
        this.call(ev.str, null, ev.x, ev.y, col, size, 1.6, kind === 'gold' ? 'gold' : 'float');
        break;
      }
      case 'maneuver': case 'gadget': {
        const sh = typeof ev.ship === 'object' && ev.ship ? ev.ship : me;
        const str = ev.type === 'maneuver' ? MANEUVER[ev.id] : GADGET[ev.id];
        if (!ev.player || !sh || !str) break;
        const c = this.call(str, null, sh.x, sh.y, ev.type === 'maneuver' ? HELM : ENGC, 22, 1.2, 'shout');
        c.ship = sh;
        break;
      }
      case 'shield': {
        const s = typeof ev.ship === 'object' ? ev.ship : w?.byId?.get(ev.ship);
        if (!s) break;
        if (s === me) this.flash[ev.arc === 'aft' ? 'aft' : 'fore'] = 0.15;
        else if (w?.lock && s === w.lock) { this.flash.lockId = s.id; this.flash[ev.arc === 'aft' ? 'lockAft' : 'lockFore'] = 0.15; }
        break;
      }
      case 'incoming': {
        if (this.incoming.length < 6) this.incoming.push({ x: ev.x, y: ev.y, left: ev.secs || 5 });
        break;
      }
      case 'yield': {
        const sh = typeof ev.ship === 'object' ? ev.ship : w?.byId?.get(ev.ship);
        if (sh) { const c = this.call('WE GIVE UP!', null, sh.x, sh.y, '#ffffff', 16, 1.8, 'float'); c.ship = sh; }
        break;
      }
      case 'boardTick': this.board = { prog: ev.prog || 0, left: ev.left || 0, t: 0.6 }; break;
      case 'boarded': case 'disabled': this.board = null; break;
      case 'respawn': case 'warp': for (const c of this.calls) c.on = false; this.incoming.length = 0; this.board = null; break;
    }
  }

  // A pooled callout / float text / shout. kind: dent (COLLISION, CRASH) | bump | ram | plain | float | gold | shout.
  call(str, str2, x, y, color, size, life, kind) {
    let c = null;
    for (let i = 0; i < this.calls.length; i++) if (!this.calls[i].on) { c = this.calls[i]; break; }
    if (!c) {
      if (this.calls.length < 40) { c = {}; this.calls.push(c); } else {
        c = this.calls[0];
        for (let i = 1; i < this.calls.length; i++) if (this.calls[i].t > c.t) c = this.calls[i];
      }
    }
    c.on = true; c.str = str; c.str2 = str2; c.x = x; c.y = y; c.color = color; c.size = size;
    c.life = life; c.kind = kind; c.t = 0; c.ship = null;
    return c;
  }
  recentShout(str) {
    for (const c of this.calls) if (c.on && c.kind === 'shout' && c.str === str && c.t < 0.4) return true;
    return false;
  }

  // "{pre} 2.4k": rebuilt only when the shown distance changes (no per-frame strings). Keys: planet ids,
  // 'obj', 'inc', or numbers (1000 + marker index for sites, 2000 rings, 3000 sentry rings).
  dlabel(key, pre, d) {
    let e = this.lbls.get(key);
    if (!e) { e = { k: -1, pre: null, s: '' }; this.lbls.set(key, e); }
    const k = dkey(d);
    if (e.k !== k || e.pre !== pre) { e.k = k; e.pre = pre; e.s = `${pre} ${dfmt(d)}`; }
    return e.s;
  }

  dlabelPct(i, pre, f) {
    let e = this.lbls.get(2000 + (i & 63));
    if (!e) { e = { k: -1, pre: null, s: '' }; this.lbls.set(2000 + (i & 63), e); }
    const k = Math.round(f * 100);
    if (e.k !== k || e.pre !== pre) { e.k = k; e.pre = pre; e.s = `${pre} ${k}%`; }
    return e.s;
  }

  dlabelN(key, pre, n) {
    let e = this.lbls.get(key);
    if (!e) { e = { k: -1, pre: null, s: '' }; this.lbls.set(key, e); }
    if (e.k !== n || e.pre !== pre) { e.k = n; e.pre = pre; e.s = `${pre} ${n}`; }
    return e.s;
  }
  // "RING 180 · 5s" for a marked sentry (3.14 lookout marks).
  ringLabel(m, r, i) {
    const key = 3000 + (i & 63), rr = Math.round(r), sec = m.secs > 0 ? Math.ceil(m.secs) : 0;
    let e = this.lbls.get(key);
    if (!e) { e = { k: -1, pre: null, s: '' }; this.lbls.set(key, e); }
    if (e.k !== rr * 1000 + sec) { e.k = rr * 1000 + sec; e.s = `RING ${rr}` + (sec ? ` · ${sec}s` : ''); }
    return e.s;
  }

  // ------------------------------------------------------------ projection (CSS px -> u)

  pr(x, y, h, out) {
    this.fr.project(x, y, h, out);
    const k = this.K.k;
    out.x /= k; out.y /= k;
    return out;
  }
  inView(p, m = 20) {
    const R = this.hud.R.free;
    return p.ok && p.x > R.x - m && p.x < R.x + R.w + m && p.y > R.y - m && p.y < R.y + R.h + m;
  }
  // Screen radius (u) of a world radius r around (x, y).
  rad(x, y, r) {
    this.pr(x, y, 0, this.S); const sx = this.S.x, sy = this.S.y;
    this.pr(x + r, y, 0, this.S);
    return Math.hypot(this.S.x - sx, this.S.y - sy);
  }

  // A circle or arc on the flight plane (hudkit's groundArc does the projection loop).
  ring(ctx, x, y, r, color, width = 1.5, dash = null, alpha = 1, a0 = 0, a1 = TAU) {
    this.K.groundArc(this.scene, x, y, r, a0, a1, color, width, alpha, dash);
  }

  // ------------------------------------------------------------ draw

  draw(ctx, fr) {
    this.fr = fr; this.ctx = ctx; this.frame++;
    K = this.K = this.hud.kit;
    const w = fr.w, s = w.player, R = this.hud.R.free, dt = fr.dt || 0;
    this.age(dt);
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip();
    this.nArrows = 0; for (const k of KINDS) this.count[k] = 0;
    if (s) {
      this.bodies(ctx, w, s);
      this.markers(ctx, w, s, fr.hint);
      this.protectRings(ctx, w, fr.hint);
      if (s.alive) { this.helm(ctx, w, s, fr); this.gauge(ctx, s, 1.8, false, fr.time); this.heading(ctx, s); }
      this.ships(ctx, w, s, fr);
      if (s.alive) this.weapons(ctx, w, s, fr);
      this.planets(ctx, w, s, fr.view);
      this.objectiveArrow(w, s, fr.hint);
      this.incomingMarks(ctx, w, s, fr.hint, fr.time);
      this.boarding(ctx, w, fr.hint);
    }
    this.callouts(ctx, fr.time);
    ctx.restore();
    if (s) this.drawArrows(ctx, fr.time);
  }

  age(dt) {
    for (const c of this.calls) if (c.on && (c.t += dt) >= c.life) c.on = false;
    const f = this.flash;
    f.fore = Math.max(0, f.fore - dt); f.aft = Math.max(0, f.aft - dt);
    f.lockFore = Math.max(0, f.lockFore - dt); f.lockAft = Math.max(0, f.lockAft - dt);
    for (let i = this.incoming.length - 1; i >= 0; i--) if ((this.incoming[i].left -= dt) <= 0) this.incoming.splice(i, 1);
    if (this.board && (this.board.t -= dt) <= 0) this.board = null;
  }

  // Sun heat ring, world edge, the hail ring of the near planet.
  bodies(ctx, w, s) {
    const dSun = Math.hypot(s.x, s.y);
    if (dSun < SUN.heatR + 1500) this.ring(ctx, 0, 0, SUN.heatR, '#ff8a3d', 2, DASH108, 0.6);
    if (dSun > WORLD_R - 2500) this.ring(ctx, 0, 0, WORLD_R, '#8ea0ff', 2, DASH1412, 0.5);
    const p = w.nearPlanet;
    if (p) this.ring(ctx, p.x, p.y, p.radius + 520, FACTIONS[p.faction]?.color || NEUT, 1.5, DASH68, 0.5);
  }

  // ------------------------------------------------------------ mission markers (3.14)

  markers(ctx, w, s, hint) {
    this.outsideZone = false;
    if (!hint || !Array.isArray(hint.markers)) return;
    const t = this.fr.time, P = this.P, pi = this.pickI, pd = this.pickD;
    pi[0] = pi[1] = pi[2] = -1; pd[0] = pd[1] = pd[2] = Infinity;
    for (let i = 0; i < hint.markers.length; i++) {
      const m = hint.markers[i];
      if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;   // a marker still being filled in
      const r = m.r || 120;
      if (i < 32) { const p = m.prog || 0; this.rising[i] = p > this.prog[i] + 1e-4 ? 1 : p < this.prog[i] ? 0 : this.rising[i]; this.prog[i] = p; }
      this.pr(m.x, m.y, 0, P);
      const seen = this.inView(P, r ? this.rad(m.x, m.y, r) : 20);
      const d = Math.hypot(m.x - s.x, m.y - s.y);
      switch (m.kind) {
        case 'site': {
          const pulse = 1 + Math.sin(t * 4) * 0.06;
          this.ring(ctx, m.x, m.y, r * pulse, OBJ, 2.5, null, 0.95);
          this.ring(ctx, m.x, m.y, r * 0.7, OBJ, 1.5, DASH68, 0.45);
          if (seen) this.label(ctx, m.x, m.y, r, this.dlabel(1000 + (i & 63), m.label || 'MISSION', d), OBJ);
          break;
        }
        case 'ring': {
          this.ring(ctx, m.x, m.y, r, OBJ, 2.5, null, 0.95);
          const pr = clamp(m.prog || 0, 0, 1);
          if (pr > 0) this.ring(ctx, m.x, m.y, r * 0.9, OBJ, 5, null, 1, -Math.PI / 2, -Math.PI / 2 + TAU * pr);
          if (seen) {
            const up = i < 32 && this.rising[i];
            const lbl = up ? this.dlabelPct(i, m.word || m.label || 'SCANNING', pr) : m.label || 'SCAN';
            ctx.globalAlpha = up ? 0.75 + 0.25 * Math.sin(t * 8) : 1;
            this.label(ctx, m.x, m.y, r, lbl, OBJ);
            ctx.globalAlpha = 1;
          }
          break;
        }
        case 'gate': {
          const st = m.state || 'todo';
          const col = st === 'done' ? GOOD : OBJ;
          const a = st === 'todo' ? 0.4 : 1;
          const wd = st === 'next' ? 3 + Math.sin(t * 6) * 0.8 : 2;
          this.ring(ctx, m.x, m.y, r, col, wd, null, a);
          if (seen) {
            ctx.globalAlpha = a;
            K.outlined(String(m.n ?? ''), P.x, P.y, 16, col);
            if (st === 'done') K.icon('tick', P.x + 12, P.y - 10, 14, GOOD);
            ctx.globalAlpha = 1;
          }
          break;
        }
        case 'zone': {
          this.ring(ctx, m.x, m.y, r, OBJ, 2.5, DASH129, 0.9);
          if (d > r) this.outsideZone = true;
          if (seen && m.label) this.label(ctx, m.x, m.y, r, m.label, OBJ);
          break;
        }
        case 'exit': case 'jump': {
          this.ring(ctx, m.x, m.y, r, OBJ, 2.5, null, 0.95);
          this.ring(ctx, m.x, m.y, r * 0.84, OBJ, 1.5, null, 0.6);
          if (seen) {
            const rr = this.rad(m.x, m.y, r);
            for (let j = 0; j < 4; j++) this.chevron(ctx, P.x + Math.cos(j * Math.PI / 2 + t) * rr * 0.6, P.y + Math.sin(j * Math.PI / 2 + t) * rr * 0.6 * 0.85, j * Math.PI / 2 + t, 7, OBJ);
            this.label(ctx, m.x, m.y, r, m.kind === 'exit' ? 'EXIT' : 'JUMP', OBJ);
          }
          break;
        }
        case 'drop': {
          this.ring(ctx, m.x, m.y, r, OBJ, 2.5, DASH46, 0.95);
          if (seen) { K.icon('crate', P.x, P.y, 18, OBJ); this.label(ctx, m.x, m.y, r, 'DROP', OBJ); }
          break;
        }
        case 'pickup': {
          const bob = Math.sin(t * 3 + i) * 0.12;
          if (seen) {
            this.ring(ctx, m.x, m.y, Math.max(30, r) * (1 + bob), PICK, 2, null, 0.85);
            this.plus(ctx, P.x, P.y, 7, PICK);
            if (m.label) this.label(ctx, m.x, m.y, Math.max(30, r), m.label, PICK);
          } else if (d < pd[2]) {   // keep the nearest three off-view pickups for arrows
            let j = 2;
            while (j > 0 && d < pd[j - 1]) { pd[j] = pd[j - 1]; pi[j] = pi[j - 1]; j--; }
            pd[j] = d; pi[j] = i;
          }
          break;
        }
        case 'sensor': this.sensor(ctx, m, P, seen, t, i); break;
        case 'mine': this.ring(ctx, m.x, m.y, r, '#ffb02e', 2, DASH65, 0.85); break;
        case 'incoming': break;   // incomingMarks
      }
    }
    for (let j = 0; j < 3; j++) if (pi[j] >= 0) { const m = hint.markers[pi[j]]; this.arrow('pick', m.x, m.y, PICK, 0.7, m.label || null, 'plus'); }
  }

  sensor(ctx, m, P, seen, t, i) {
    const st = m.state || 'calm', r = m.r || 200;
    if (m.marked && m.route && m.route.length >= 4) {
      const S = this.S;
      ctx.beginPath();
      for (let j = 0; j < m.route.length; j += 2) {
        this.pr(m.route[j], m.route[j + 1], 0, S);
        if (j) ctx.lineTo(S.x, S.y); else ctx.moveTo(S.x, S.y);
      }
      ctx.setLineDash(DASH26); ctx.strokeStyle = NEUT; ctx.lineWidth = 2; ctx.globalAlpha = 0.8; ctx.stroke();
      ctx.setLineDash(NODASH); ctx.globalAlpha = 1;
    }
    if (st === 'calm') this.ring(ctx, m.x, m.y, r, NEUT, 2, DASH108, 0.35);
    else if (st === 'looking') this.ring(ctx, m.x, m.y, r, '#ffb02e', 3, null, 0.6 + 0.4 * Math.abs(Math.sin(t * Math.PI * 4)));
    else this.ring(ctx, m.x, m.y, r, ENEMY, 3, DASH34, 1);
    if (!seen) return;
    // the icon sits on the rim nearest the bottom of the view
    this.pr(m.x, m.y + r, 0, this.Q);
    if (st === 'looking') K.icon('eye', this.Q.x, this.Q.y, 16, '#ffb02e');
    else if (st === 'alarm') K.outlined('!', this.Q.x, this.Q.y, 18, ENEMY);
    if (m.marked) {
      const lbl = this.ringLabel(m, r, i);
      K.outlined(lbl, this.Q.x, this.Q.y + 16, 14, NEUT);
    }
  }

  label(ctx, x, y, r, str, color) {
    this.pr(x, y + r, 0, this.Q);
    this.tag(str.length > 20 ? str.slice(0, 19) + '…' : str, this.Q.x, this.Q.y + 14, 14, color);
  }
  // An outlined world label kept inside the free view horizontally.
  tag(str, x, y, size, color) {
    const R = this.hud.R.free, hw = K.measure(str, size, 700) / 2 + 4;
    K.outlined(str, clamp(x, R.x + hw, R.x + R.w - hw), y, size, color);
  }

  objectiveArrow(w, s, hint) {
    const p = hint && hint.point;
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
    this.pr(p.x, p.y, 0, this.P);
    if (this.inView(this.P, -10)) return;
    const d = Math.hypot(p.x - s.x, p.y - s.y);
    this.arrow('obj', p.x, p.y, OBJ, 1.25, this.dlabel('obj', typeof hint.verb === 'string' && hint.verb ? hint.verb : 'GO', d), 'diamond');
  }

  incomingMarks(ctx, w, s, hint, t) {
    let any = false;
    if (hint && Array.isArray(hint.markers)) {
      for (const m of hint.markers) if (m && m.kind === 'incoming' && Number.isFinite(m.x)) { any = true; this.incomingOne(ctx, s, m.x, m.y, m.secs, t); }
    }
    if (!any) for (const m of this.incoming) this.incomingOne(ctx, s, m.x, m.y, m.left, t);
  }
  incomingOne(ctx, s, x, y, secs, t) {
    this.pr(x, y, 0, this.P);
    const lbl = secs > 0 ? this.dlabelN('inc', 'INCOMING', Math.ceil(secs)) : 'INCOMING';
    if (this.inView(this.P, -10)) {
      const a = 0.65 + 0.35 * Math.sin(t * 10);
      ctx.globalAlpha = a;
      this.chevron(ctx, this.P.x, this.P.y - 6, Math.PI / 2, 12, ENEMY);
      this.chevron(ctx, this.P.x, this.P.y + 6, Math.PI / 2, 12, ENEMY);
      ctx.globalAlpha = 1;
      K.outlined(lbl, this.P.x, this.P.y + 26, 14, ENEMY);
    } else this.arrow('inc', x, y, ENEMY, 1.1, lbl, null);
  }

  boarding(ctx, w, hint) {
    const b = this.board;
    if (!b) return;
    let mark = null;
    const ids = arr(hint?.marks)?.length ? hint.marks : arr(hint?.spare);
    if (ids) for (const id of ids) { const sh = w.byId?.get(id); if (sh?.alive) { mark = sh; break; } }
    const x = mark ? mark.x : hint?.point?.x, y = mark ? mark.y : hint?.point?.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const r = mark ? mark.radius * 2.1 : 120;
    this.ring(ctx, x, y, r, OBJ, 2, null, 0.35);
    this.ring(ctx, x, y, r, OBJ, 5, null, 1, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(b.prog, 0, 1));
  }

  protectRings(ctx, w, hint) {
    if (!arr(hint?.protect)?.length) return;
    for (const id of hint.protect) {
      const sh = w.byId?.get(id);
      if (sh?.alive) this.ring(ctx, sh.x, sh.y, sh.radius * 1.6, ALLY, 2.5, null, 0.75);
    }
  }

  // ------------------------------------------------------------ shield arc gauge (3.6.1)

  // r = radius multiple of the ship radius; lock = the locked target (pulses the arc facing us).
  gauge(ctx, sh, mul, lock, time) {
    const cap = sh.shCap || 0;
    if (!(sh.shCapBase > 0 || cap > 0) && !sh.barrier) return;
    const r = sh.radius * mul;
    if (sh.barrier) {
      this.ring(ctx, sh.x, sh.y, r, '#ffe9a8', 3, null, 0.95);
      this.pr(sh.x, sh.y - r, 0, this.Q);
      K.icon('padlock', this.Q.x, this.Q.y, 14, '#ffe9a8');
      return;
    }
    const f = this.flash;
    const me = this.fr.w.player;
    const facing = lock && me ? arcOf(sh, me.x, me.y) : null;
    const pulse = 0.85 + 0.15 * Math.sin(time * TAU * 1.5);
    if (sh.oneArc) {
      const fl = lock ? (f.lockId === sh.id ? f.lockFore : 0) : f.fore;
      this.arcPiece(ctx, sh, r, 0, Math.PI, sh.shFore || 0, sh.capFore || cap, cap, false, fl, lock ? pulse : 1, true);
      return;
    }
    const big = Math.max(1, cap * FOCUS_SHARE.fore);
    const foreFl = lock ? (f.lockId === sh.id ? f.lockFore : 0) : f.fore;
    const aftFl = lock ? (f.lockId === sh.id ? f.lockAft : 0) : f.aft;
    this.arcPiece(ctx, sh, r, 0, Math.PI * 75 / 180, sh.shFore || 0, sh.capFore || 0, big, sh.focus === 'fore', foreFl, facing === 'fore' ? pulse : facing ? 0.85 : 1, false);
    this.arcPiece(ctx, sh, r, Math.PI, Math.PI * 75 / 180, sh.shAft || 0, sh.capAft || 0, big, sh.focus === 'aft', aftFl, facing === 'aft' ? pulse : facing ? 0.85 : 1, false);
  }

  // One arc centred at heading-relative angle c with half-span hs. Charge fills outward from the centre.
  arcPiece(ctx, sh, r, c, hs, charge, capArc, big, focused, flash, alpha, full) {
    const a = sh.a + c;
    const empty = charge <= 0.5;
    if (empty) this.ring(ctx, sh.x, sh.y, r, WARN, 2, DASH45, alpha, full ? 0 : a - hs, full ? TAU : a + hs);
    else this.ring(ctx, sh.x, sh.y, r, 'rgba(90,200,255,0.22)', 2, null, alpha, full ? 0 : a - hs, full ? TAU : a + hs);
    const fr = full ? clamp(charge / Math.max(1, capArc), 0, 1) : clamp(charge / big, 0, 1);
    const capFr = full ? 1 : clamp(capArc / big, 0, 1);
    const sw = hs * fr;
    if (sw > 0.003) this.ring(ctx, sh.x, sh.y, r, flash > 0 ? '#ffffff' : SHC, focused ? 6 : 4, null, alpha, a - sw, a + sw);
    if (!full && capFr > 0.02) { this.tick(ctx, sh, r, a - hs * capFr, alpha); this.tick(ctx, sh, r, a + hs * capFr, alpha); }
    if (focused) for (let j = -1; j <= 1; j++) this.outChevron(ctx, sh, r, a + j * hs * 0.55, SHC, alpha);
    ctx.globalAlpha = 1;
  }

  // A short radial tick at world angle a on the ring (1.5u white).
  tick(ctx, sh, r, a, alpha) {
    const P = this.pr(sh.x + Math.cos(a) * r, sh.y + Math.sin(a) * r, 0, this.P);
    const Q = this.pr(sh.x + Math.cos(a) * r * 1.1, sh.y + Math.sin(a) * r * 1.1, 0, this.Q);
    let dx = Q.x - P.x, dy = Q.y - P.y; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    ctx.beginPath(); ctx.moveTo(P.x - dx * 5, P.y - dy * 5); ctx.lineTo(P.x + dx * 5, P.y + dy * 5);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.globalAlpha = alpha; ctx.stroke();
  }
  outChevron(ctx, sh, r, a, color, alpha) {
    const P = this.pr(sh.x + Math.cos(a) * r, sh.y + Math.sin(a) * r, 0, this.P);
    const Q = this.pr(sh.x + Math.cos(a) * r * 1.1, sh.y + Math.sin(a) * r * 1.1, 0, this.Q);
    const ang = Math.atan2(Q.y - P.y, Q.x - P.x);
    ctx.globalAlpha = alpha;
    this.chevron(ctx, P.x + Math.cos(ang) * 9, P.y + Math.sin(ang) * 9, ang, 5, color, 2);
  }
  chevron(ctx, x, y, a, s, color, lw = 3) {
    const c = Math.cos(a), si = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(x - c * s - si * s, y - si * s + c * s);
    ctx.lineTo(x + c * s * 0.6, y + si * s * 0.6);
    ctx.lineTo(x - c * s + si * s, y - si * s - c * s);
    ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
  }
  plus(ctx, x, y, s, color) {
    ctx.beginPath(); ctx.moveTo(x - s, y); ctx.lineTo(x + s, y); ctx.moveTo(x, y - s); ctx.lineTo(x, y + s);
    ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(5,8,22,0.85)'; ctx.lineWidth = 6; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke();
  }

  // ------------------------------------------------------------ helm (3.6.3)

  helm(ctx, w, s, fr) {
    const P = this.P, Q = this.Q;
    const pips = radarPips(s);
    if (fr.predictPath && (this.frame & 1 || this.pathN === 0)) {
      const res = fr.predictPath(w, s, 6 + 5 * pips, Math.min(160, 50 + 20 * pips), this.path);
      this.pathN = res ? Math.min(160, res.n | 0) : 0;
      const hit = res?.hit;
      this.pathHit = hit ? (hit === 'sun' || hit.kind === 'sun' || hit.id === 'sun' ? 'sun' : 'impact') : null;
    }
    if (this.pathN > 1) {
      this.pr(s.x, s.y, 0, P);
      ctx.beginPath(); ctx.moveTo(P.x, P.y);
      let lx = P.x, ly = P.y;
      for (let i = 0; i < this.pathN; i++) {
        this.pr(this.path[2 * i], this.path[2 * i + 1], 0, Q);
        if (Q.ok) { ctx.lineTo(Q.x, Q.y); lx = Q.x; ly = Q.y; }
      }
      ctx.setLineDash(DASH77); ctx.lineDashOffset = -fr.time * 30;
      ctx.strokeStyle = this.pathHit ? WARN : 'rgba(150,225,255,0.85)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.setLineDash(NODASH); ctx.lineDashOffset = 0;
      if (this.pathHit) K.outlined(this.pathHit === 'sun' ? 'SUN!' : 'IMPACT', lx, ly - 14, 14, WARN);
    }
  }

  // The commanded-heading tick, just outside the shield gauge.
  heading(ctx, s) {
    const P = this.P, Q = this.Q;
    const hd = s.ctl?.heading;
    if (hd != null && !s.stunT) {
      const r1 = Math.max(s.radius + 26, s.radius * 1.8 + 12), r2 = r1 + 18;
      this.pr(s.x + Math.cos(hd) * r1, s.y + Math.sin(hd) * r1, 0, P);
      this.pr(s.x + Math.cos(hd) * r2, s.y + Math.sin(hd) * r2, 0, Q);
      ctx.beginPath(); ctx.moveTo(P.x, P.y); ctx.lineTo(Q.x, Q.y);
      ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(5,8,22,0.7)'; ctx.lineWidth = 6; ctx.stroke();
      ctx.strokeStyle = HELM; ctx.lineWidth = 3; ctx.stroke();
    }
  }

  // ------------------------------------------------------------ weapons (3.6.4)

  weapons(ctx, w, s, fr) {
    const P = this.P, Q = this.Q, hint = fr.hint, t = fr.time;
    const range = gunRange(s);
    const a = s.rawAim ?? s.a;
    const lock = w.lock && w.lock.alive ? w.lock : null;
    const jam = s.jamT > 0;
    const safety = !!hint?.holdFire;
    this.pr(s.x + Math.cos(a) * (s.radius + 20), s.y + Math.sin(a) * (s.radius + 20), 0, P);
    this.pr(s.x + Math.cos(a) * range, s.y + Math.sin(a) * range, 0, Q);
    ctx.beginPath(); ctx.moveTo(P.x, P.y); ctx.lineTo(Q.x, Q.y);
    ctx.setLineDash(DASH39); ctx.strokeStyle = safety ? 'rgba(170,179,197,0.55)' : 'rgba(255,122,102,0.6)'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash(NODASH);
    if (!lock) {
      const col = safety || jam ? '#9aa3b8' : WEAP;
      ctx.beginPath(); ctx.arc(Q.x, Q.y, 10, 0, TAU);
      ctx.moveTo(Q.x - 15, Q.y); ctx.lineTo(Q.x - 6, Q.y); ctx.moveTo(Q.x + 6, Q.y); ctx.lineTo(Q.x + 15, Q.y);
      ctx.moveTo(Q.x, Q.y - 15); ctx.lineTo(Q.x, Q.y - 6); ctx.moveTo(Q.x, Q.y + 6); ctx.lineTo(Q.x, Q.y + 15);
      ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(5,8,22,0.6)'; ctx.lineWidth = 4; ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
      if (safety) { ctx.beginPath(); ctx.moveTo(Q.x - 8, Q.y - 8); ctx.lineTo(Q.x + 8, Q.y + 8); ctx.strokeStyle = WARN; ctx.lineWidth = 2.5; ctx.stroke(); }
      if (jam) { this.zigzag(ctx, Q.x, Q.y - 22, 26, '#c7a6ff'); K.outlined('JAMMED', Q.x, Q.y + 24, 14, '#c7a6ff'); }
      return;
    }
    this.gauge(ctx, lock, 1.45, true, t);
    this.pr(lock.x, lock.y, 0, P);
    const rr = Math.max(16, this.rad(lock.x, lock.y, lock.radius * 1.75));
    const inR = Math.hypot(lock.x - s.x, lock.y - s.y) <= range + lock.radius;
    const col = inR ? OBJ : WARN;
    const rot = t * 1.5;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      ctx.beginPath(); ctx.arc(P.x, P.y, rr, rot + i * Math.PI / 2 + 0.3, rot + (i + 1) * Math.PI / 2 - 0.3);
      ctx.strokeStyle = 'rgba(5,8,22,0.6)'; ctx.lineWidth = 5; ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.stroke();
    }
    // part markers: RADAR decides how many (10 §3)
    const sub = sel(s), showAll = radarPips(s) >= 2;
    const st = lock.stations || [];
    const ca = Math.cos(lock.a), sa = Math.sin(lock.a);
    for (let i = 0; i < st.length; i++) {
      const q = st[i], part = PART_OF[q.id || q.kind];
      const on = sub !== null && part === sub;
      if (!on && !showAll) continue;
      this.pr(lock.x + ca * q.lx - sa * q.ly, lock.y + sa * q.lx + ca * q.ly, 6, Q);
      this.diamond(ctx, Q.x, Q.y, on ? 6.5 : 5, q.offline ? null : on ? OBJ : 'rgba(255,255,255,0.75)', q.offline ? '#ff5a4a' : on ? '#ffffff' : 'rgba(5,8,22,0.8)');
      if (q.offline) { ctx.beginPath(); ctx.moveTo(Q.x - 4, Q.y - 4); ctx.lineTo(Q.x + 4, Q.y + 4); ctx.moveTo(Q.x + 4, Q.y - 4); ctx.lineTo(Q.x - 4, Q.y + 4); ctx.strokeStyle = '#ff5a4a'; ctx.lineWidth = 1.5; ctx.stroke(); }
    }
    const want = typeof hint?.part === 'string' && inList(hint.targets, lock.id) >= 0 ? hint.part : null;
    const lbl = AIM[sub] || AIM.hull;
    K.outlined(lbl, P.x, P.y - rr - 14, 14, OBJ);
    if (want && want === sub) {
      const tw = K.measure(lbl, 14, 700);
      K.icon('tick', P.x + tw / 2 + 10, P.y - rr - 14, 14, GOOD);
    }
    if (!inR) K.outlined('OUT OF RANGE', P.x, P.y + rr + 14, 14, WARN);
  }

  diamond(ctx, x, y, s, fill, stroke) {
    ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y); ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke();
  }
  zigzag(ctx, x, y, w, color) {
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) { const xx = x - w / 2 + (w * i) / 6, yy = y + (i & 1 ? 4 : -4); if (i) ctx.lineTo(xx, yy); else ctx.moveTo(xx, yy); }
    ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke();
  }

  // ------------------------------------------------------------ ships (3.6.1 bars, 3.6.2)

  ships(ctx, w, s, fr) {
    const hint = fr.hint, t = fr.time, P = this.P, Q = this.Q;
    const rr = radarRange(s);   // the sim's scope, halved in a mission cloud
    const objN = hint ? (Number.isFinite(hint.objN) ? hint.objN : arr(hint.targets)?.length ?? 0) : 0;
    const wing = w.c?.perk?.wingName;
    for (let i = 0; i < w.ships.length; i++) {
      const sh = w.ships[i];
      if (!sh.alive || sh === s || sh.gone) continue;
      const d = Math.hypot(sh.x - s.x, sh.y - s.y);
      const ti = inList(hint?.targets, sh.id);
      const tagged = ti >= 0 && ti < objN;
      const mark = inList(hint?.marks, sh.id) >= 0;
      const prot = inList(hint?.protect, sh.id) >= 0;
      const threat = isThreat(sh) && d < rr;
      const ram = sh.tele?.kind === 'ram';
      this.pr(sh.x, sh.y, 0, P);
      if (!this.inView(P, 10)) {
        if (prot) this.arrow('prot', sh.x, sh.y, ALLY, 0.9, hint.verb === 'DEFEND' ? 'DEFEND' : 'ESCORT', 'circle', w.t - (sh.lastHitT ?? -9) < 0.6 ? 4 : 0);
        else if (tagged || mark) this.arrow('tgt', sh.x, sh.y, WARN, 0.9, 'TARGET', null);
        else if (threat && sh.boss) this.arrow('boss', sh.x, sh.y, ENEMY, ram ? 2.2 : 1.1, 'BOSS', null, ram ? 6 : 0);
        else if (threat) this.arrow('threat', sh.x, sh.y, ENEMY, ram ? 1.4 : 0.7, null, null, ram ? 6 : 0);
        continue;
      }
      const sr = this.rad(sh.x, sh.y, sh.radius);
      this.pr(sh.x, sh.y - sh.radius, 14, Q);
      let top = Math.min(Q.y, P.y - sr * 0.85) - 10;
      if (sh === w.lock) top = Math.min(top, P.y - Math.max(16, sr * 1.75) - 26);   // above the lock's AIM label
      const bw = clamp(sr * 1.9, 36, 130);
      let y = top;
      const hostile = sh.team === 'E';
      const showBar = tagged || mark || prot || threat || sh.team === 'P' || (sh.boss && hostile) || (sh.immovable && hostile);
      if (showBar) {
        const hf = clamp(sh.hp / Math.max(1, sh.maxHp), 0, 1);
        this.miniBar(ctx, P.x - bw / 2, y, bw, 4.5, hf, prot || sh.team === 'P' ? ALLY : ENEMY);
        y -= 6;
      }
      // every shielded ship inside radar range (and every objective ship): the split FORE / AFT bar
      if ((sh.shCap || 0) > 0 && !sh.barrier && sh !== w.lock && (d < rr || tagged || mark || prot)) {
        if (sh.oneArc) this.miniBar(ctx, P.x - bw / 2, y - 3.5, bw, 3.5, (sh.shFore || 0) / Math.max(1, sh.capFore || sh.shCap), SHC);
        else {
          const big = Math.max(1, sh.shCap * FOCUS_SHARE.fore), hw = (bw - 2) / 2;
          this.miniBar(ctx, P.x - bw / 2, y - 3.5, hw, 3.5, (sh.shAft || 0) / big, SHC);
          this.miniBar(ctx, P.x + 1, y - 3.5, hw, 3.5, (sh.shFore || 0) / big, SHC);
        }
        y -= 6;
      }
      y -= 4;
      // brackets and tags
      if (tagged || mark) {
        this.brackets(ctx, P.x, P.y, Math.max(14, sr * 1.35), OBJ);
        const done = mark && (sh.disabled || (typeof hint?.part === 'string' && partDown(sh, hint.part)));
        if (mark) {
          let tag = 'DISABLE', col = OBJ;
          if (done) { tag = 'DONE! HOLD FIRE'; col = GOOD; } else if (sh.hp / Math.max(1, sh.maxHp) < 0.4 && Math.sin(t * 8) > -0.3) { tag = 'LIMPING: EASY!'; col = '#ffb347'; }
          K.outlined(tag, P.x, P.y + Math.max(14, sr * 1.35) + 14, 14, col);
          if (!done) K.icon('disable', P.x - K.measure(tag, 14, 700) / 2 - 12, P.y + Math.max(14, sr * 1.35) + 14, 14, col);
        }
        if (sh.name) { this.tag(cut(sh.name, 22), P.x, y - 4, 14, '#ffb3a6'); y -= 18; }
      } else if (prot) {
        this.tag(hint.verb === 'DEFEND' ? 'DEFEND' : 'ESCORT', P.x, y - 4, 14, ALLY); y -= 18;
      } else if (sh.team === 'P') {
        // a planet patrol on our side is the ally's own (ALLIED) or a FRIENDLY planet's backup (40 2.5)
        const backup = typeof sh.tag === 'string' && sh.tag.startsWith('patrol:') && !(w.c && w.c.ally === sh.faction);
        const nm = wing && sh.name === wing ? sh.name : backup ? 'BACKUP' : 'ALLY PATROL';
        K.outlined(nm, P.x + 9, y - 4, 14, ALLY);
        if (sh.faction && FACTIONS[sh.faction]) K.emblem(sh.faction, P.x - K.measure(nm, 14, 700) / 2 - 3, y - 4, 14);
        y -= 18;
      } else if (hostile && (sh.boss || sh.immovable) && sh.name) {
        this.tag(cut(sh.name, 22), P.x, y - 4, 14, '#ffb3a6'); y -= 18;
      } else if (sh.team === 'N' && d < 1400) {
        this.tag(sh.name && sh.immovable ? cut(sh.name, 22) : FACTIONS[sh.faction]?.short || '', P.x, y - 4, 14, NEUT); y -= 18;
      }
      if (ram && sh.team === 'E' && Math.sin(t * TAU * 6) > -0.2) this.tag('!! RAMMING', P.x, y - 6, 14, ENEMY);
    }
  }

  miniBar(ctx, x, y, w, h, frac, color) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    const f = clamp(frac, 0, 1);
    if (f > 0) { ctx.fillStyle = color; ctx.fillRect(x, y, w * f, h); }
  }
  brackets(ctx, x, y, r, color) {
    const l = Math.max(6, r * 0.45);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const sx = i & 1 ? 1 : -1, sy = i & 2 ? 1 : -1;
      ctx.moveTo(x + sx * r, y + sy * (r - l)); ctx.lineTo(x + sx * r, y + sy * r); ctx.lineTo(x + sx * (r - l), y + sy * r);
    }
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(5,8,22,0.7)'; ctx.lineWidth = 5; ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.stroke();
  }

  // ------------------------------------------------------------ planets (3.6.2)

  planets(ctx, w, s, view) {
    // nearest three, insertion into three slots (no sort, no allocation)
    let a = null, b = null, c = null, da = 1e12, db = 1e12, dc = 1e12;
    for (const p of w.planets) {
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      if (d < da) { c = b; dc = db; b = a; db = da; a = p; da = d; } else if (d < db) { c = b; dc = db; b = p; db = d; } else if (d < dc) { c = p; dc = d; }
    }
    this.planet(ctx, s, a, da, view, 0); this.planet(ctx, s, b, db, view, 1); this.planet(ctx, s, c, dc, view, 2);
  }
  // A planet in view gets its name and allegiance under the disc; when that spot is off the view (a big planet at the
  // edge), on the rim facing our ship instead. Either way the two lines stay inside the free view, clear of the
  // status block and radar, and edge arrows step aside for them (this.pbox).
  planet(ctx, s, p, d, view, slot) {
    const box = this.pbox[slot];
    box.on = false;
    if (!p) return;
    const F = FACTIONS[p.faction], P = this.P;
    this.pr(p.x, p.y, 0, P);
    const pv = view?.planets?.[p.id];
    const rp = this.rad(p.x, p.y, p.radius);
    if (this.inView(P, rp)) {
      const R = this.hud.R.free, cx = P.x, cy = P.y;
      this.pr(p.x, p.y + p.radius * 0.95, 0, P);
      let ax = P.x, ay = P.y + 16;
      if (!P.ok || ay + 26 > R.y + R.h - 8 || ax < R.x + 40 || ax > R.x + R.w - 40) {
        this.pr(s.x, s.y, 0, this.Q);
        const dx = this.Q.x - cx, dy = this.Q.y - cy, l = Math.hypot(dx, dy) || 1, o = Math.min(rp + 26, l * 0.75);
        ax = cx + (dx / l) * o; ay = cy + (dy / l) * o - 9;
      }
      const lbl = pv?.label || F?.short || '';
      const icons = (pv?.role === 'ally' ? 18 : 0) + (pv?.home ? 18 : 0), lw = K.measure(lbl, 14, 700);
      const nw = K.measure(p.name, 16, 700), half = Math.max(nw, lw + icons) / 2 + 4;
      ax = clamp(ax, R.x + half, R.x + R.w - half); ay = clamp(ay, R.y + 12, R.y + R.h - 32);
      // step out of the status block and radar (and any lane that is busy this frame)
      const bl = this.hud.blocks;
      if (bl) for (let k = 0; k < bl.length; k++) {
        const r = bl[k];
        if (ax + half > r.x && ax - half < r.x + r.w && ay + 28 > r.y && ay - 10 < r.y + r.h) {
          const below = r.y + r.h + 14, above = r.y - 32;
          ay = below <= R.y + R.h - 32 && (Math.abs(below - ay) <= Math.abs(above - ay) || above < R.y + 12) ? below : above;
        }
      }
      box.on = true; box.x = ax - half; box.y = ay - 10; box.w = 2 * half; box.h = 38;
      K.outlined(p.name, ax, ay, 16, '#ffffff');
      const gx = ax - icons / 2;
      K.outlined(lbl, gx, ay + 18, 14, F?.color || NEUT);
      let ix = gx + lw / 2 + 11;
      if (pv?.role === 'ally') { K.icon('star', ix, ay + 18, 14, OBJ); ix += 18; }
      if (pv?.home) K.icon('house', ix, ay + 18, 14, OBJ);
    } else this.arrow('planet', p.x, p.y, F?.color || NEUT, 0.85, this.dlabel(p.id, p.name, d), null);
  }

  // ------------------------------------------------------------ callouts, floats, shouts (3.6.5)

  callouts(ctx, time) {
    const P = this.P;
    for (const c of this.calls) {
      if (!c.on) continue;
      const sh = c.ship && c.ship.alive !== false ? c.ship : null;
      const x = sh ? sh.x : c.x, y = sh ? sh.y : c.y;
      if (c.kind === 'ram') {
        this.pr(x, y, 30, P);
        if (!P.ok) continue;
        const sc = c.t < 0.15 ? 1.6 - 0.6 * (c.t / 0.15) : 1;
        const a = c.t > c.life - 0.25 ? (c.life - c.t) / 0.25 : 1;
        ctx.globalAlpha = a;
        ctx.save(); ctx.translate(P.x, P.y - 34); ctx.scale(sc, sc);
        this.burst(ctx, 0, 0, 58, 30, OBJ);
        K.font(28, 700); ctx.textAlign = 'center'; ctx.lineJoin = 'round';
        ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(5,8,22,0.92)'; ctx.strokeText(c.str, 0, 0);
        ctx.fillStyle = '#ffffff'; ctx.fillText(c.str, 0, 0);
        ctx.restore();
        if (c.str2) K.outlined(c.str2, P.x, P.y + 26, 14, '#fff27a');
        ctx.globalAlpha = 1;
        continue;
      }
      const rise = c.kind === 'shout' ? 40 + c.t * 14 : 20 + c.t * 40;
      this.pr(x, y, rise, P);
      if (!P.ok) continue;
      let yy = P.y;
      if (c.kind === 'shout') yy -= this.rad(x, y, sh ? sh.radius : 30) + 26;
      const a = Math.min(1, (c.life - c.t) * 2.5, c.t * 12 + 0.3);
      ctx.globalAlpha = clamp(a, 0, 1);
      const sc = c.kind === 'shout' && c.t < 0.12 ? 1.3 - 2.5 * c.t : 1;
      if (sc !== 1) { ctx.save(); ctx.translate(P.x, yy); ctx.scale(sc, sc); K.outlined(c.str, 0, 0, c.size, c.color, 'center', 700); ctx.restore(); } else {
        K.outlined(c.str, P.x, yy, c.size, c.color, 'center', 700);
      }
      if (c.kind === 'dent') {
        const tw = K.measure(c.str, c.size, 700);
        K.icon('dent', P.x - tw / 2 - 12, yy, 16, c.color);
        if (c.str2) K.outlined(c.str2, P.x + tw / 2 + 22, yy + 2, 14, '#ffd0a0', 'center', 700);
      }
      ctx.globalAlpha = 1;
    }
  }

  // 12-point starburst (the RAM! callout).
  burst(ctx, x, y, R, r, color) {
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU - Math.PI / 2, rad = i & 1 ? r : R;
      const px = x + Math.cos(a) * rad, py = y + Math.sin(a) * rad * 0.62;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color; ctx.fill();
    ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(5,8,22,0.9)'; ctx.lineWidth = 3; ctx.stroke();
  }

  // ------------------------------------------------------------ the arrow frame (3.3, 3.6.2)

  // Queue an edge arrow pointing from our ship toward world point (x, y). tail: diamond | circle | plus | null.
  arrow(kind, x, y, color, size, label, tail, blink = 0) {
    if (this.count[kind] >= CAP[kind]) return;
    this.count[kind]++;
    let a = this.arrows[this.nArrows];
    if (!a) { a = {}; this.arrows[this.nArrows] = a; }
    this.nArrows++;
    const s = this.fr.w.player, R = this.hud.R.arrows, P = this.P;
    // origin: our ship on screen, kept inside the frame
    this.pr(s.x, s.y, 0, P);
    const ox = clamp(P.x, R.x + 1, R.x + R.w - 1), oy = clamp(P.y, R.y + 1, R.y + R.h - 1);
    this.pr(x, y, 0, P);
    let dx = P.x - ox, dy = P.y - oy;
    if (!P.ok) { dx = x - s.x; dy = (y - s.y) * 0.85; }
    const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    // ray from the origin to the frame edge
    const tx = dx > 0 ? (R.x + R.w - ox) / dx : dx < 0 ? (R.x - ox) / dx : 1e9;
    const ty = dy > 0 ? (R.y + R.h - oy) / dy : dy < 0 ? (R.y - oy) / dy : 1e9;
    const tt = Math.min(tx, ty);
    a.x = ox + dx * tt; a.y = oy + dy * tt; a.dx = dx; a.dy = dy;
    a.kind = kind; a.pri = PRI[kind]; a.color = color; a.size = size; a.label = label; a.tail = tail; a.blink = blink; a.alpha = 1;
  }

  drawArrows(ctx, time) {
    const n = this.nArrows;
    if (!n) return;
    const R = this.hud.R.arrows, per = 2 * (R.w + R.h);
    const ord = this.order; ord.length = n;
    for (let i = 0; i < n; i++) ord[i] = i;
    // stable insertion sort by priority
    for (let i = 1; i < n; i++) { const v = ord[i]; let j = i - 1; while (j >= 0 && this.arrows[ord[j]].pri > this.arrows[v].pri) { ord[j + 1] = ord[j]; j--; } ord[j + 1] = v; }
    for (let i = 0; i < n; i++) {
      const a = this.arrows[ord[i]];
      const t0 = this.perim(a.x, a.y);
      a.tw = a.label ? K.measure(a.label, 14, 700) : 0;
      let placed = false;
      for (let j = 0; j <= GATE_N * 2 && !placed; j++) {
        const off = j === 0 ? 0 : (j & 1 ? 1 : -1) * GATE_STEP * Math.ceil(j / 2);
        if (Math.abs(off) > 200) break;
        this.fromPerim(((t0 + off) % per + per) % per, this.T);
        this.labelAt(a, this.T.x, this.T.y);
        if (this.free(a, this.T.x, this.T.y, ord, i)) { a.x = this.T.x; a.y = this.T.y; placed = true; }
      }
      // no free spot along the edge: step inward a little (keeps the objective clear of a 28u slot); the objective
      // steps on past a busy lane (a top-edge arrow clears the stack lane at about 130u, D44 puts more objectives off
      // view), so its "VERB 2.4k" never draws over a banner or a crew message; else dim it underneath (70 3.6.2)
      const far = a.kind === 'obj' ? 160 : 40;
      for (let d = 10; d <= far && !placed; d += 10) {
        const x = a.x + this.inX(a.x) * d, y = a.y + this.inY(a.y) * d;
        this.labelAt(a, x, y);
        if (this.free(a, x, y, ord, i)) { a.x = x; a.y = y; placed = true; }
      }
      if (!placed) { a.alpha = 0.5; a.label = null; }
    }
    // 50% ones underneath, then the rest
    for (let pass = 0; pass < 2; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const a = this.arrows[ord[i]];
        if ((a.alpha < 1) !== (pass === 0)) continue;
        if (a.blink && Math.sin(time * TAU * a.blink) < -0.2) continue;
        this.drawArrow(ctx, a);
      }
    }
  }
  // Unit step into the frame from a point on its edge.
  inX(x) { const R = this.hud.R.arrows; return x <= R.x + 0.5 ? 1 : x >= R.x + R.w - 0.5 ? -1 : 0; }
  inY(y) { const R = this.hud.R.arrows; return y <= R.y + 0.5 ? 1 : y >= R.y + R.h - 0.5 ? -1 : 0; }
  // Where an arrow's label sits for an arrow at (x, y): inward from the edge, kept inside the frame.
  labelAt(a, x, y) {
    if (!a.label) return;
    const R = this.hud.R.arrows, s = a.size;
    a.lx = clamp(x - a.dx * (30 * s + 14), R.x + a.tw / 2 + 2, R.x + R.w - a.tw / 2 - 2);
    a.ly = clamp(y - a.dy * (24 * s + 6), R.y + 9, R.y + R.h - 9);
  }
  // Free spot: no placed (higher-priority) arrow within NEAR u, labels apart, and the 40u box clear of every block.
  free(a, x, y, ord, upto) {
    for (let k = 0; k < upto; k++) {
      const b = this.arrows[ord[k]];
      if (b.alpha !== 1) continue;
      if (Math.abs(b.x - x) < NEAR && Math.abs(b.y - y) < NEAR) return false;
      if (a.label && b.label && Math.abs(a.lx - b.lx) < (a.tw + b.tw) / 2 + 6 && Math.abs(a.ly - b.ly) < 18) return false;
      if (a.label && Math.abs(a.lx - b.x) < a.tw / 2 + 12 && Math.abs(a.ly - b.y) < 18) return false;
      if (b.label && Math.abs(b.lx - x) < b.tw / 2 + 12 && Math.abs(b.ly - y) < 18) return false;
    }
    const bl = this.hud.blocks;
    if (bl) for (let k = 0; k < bl.length; k++) if (this.hits(a, x, y, bl[k])) return false;
    for (let k = 0; k < 3; k++) if (this.pbox[k].on && this.hits(a, x, y, this.pbox[k])) return false;
    return true;
  }
  hits(a, x, y, r) {
    if (x + 20 > r.x && x - 20 < r.x + r.w && y + 20 > r.y && y - 20 < r.y + r.h) return true;
    return !!a.label && a.lx + a.tw / 2 > r.x && a.lx - a.tw / 2 < r.x + r.w && a.ly + 9 > r.y && a.ly - 9 < r.y + r.h;
  }
  perim(x, y) {
    const R = this.hud.R.arrows;
    const dl = Math.abs(x - R.x), dr = Math.abs(x - R.x - R.w), dt = Math.abs(y - R.y), db = Math.abs(y - R.y - R.h);
    const m = Math.min(dl, dr, dt, db);
    if (m === dt) return clamp(x - R.x, 0, R.w);
    if (m === dr) return R.w + clamp(y - R.y, 0, R.h);
    if (m === db) return R.w + R.h + clamp(R.x + R.w - x, 0, R.w);
    return 2 * R.w + R.h + clamp(R.y + R.h - y, 0, R.h);
  }
  fromPerim(t, out) {
    const R = this.hud.R.arrows;
    if (t < R.w) { out.x = R.x + t; out.y = R.y; } else if (t < R.w + R.h) { out.x = R.x + R.w; out.y = R.y + t - R.w; } else if (t < 2 * R.w + R.h) { out.x = R.x + R.w - (t - R.w - R.h); out.y = R.y + R.h; } else { out.x = R.x; out.y = R.y + R.h - (t - 2 * R.w - R.h); }
    return out;
  }

  drawArrow(ctx, a) {
    const s = a.size, ang = Math.atan2(a.dy, a.dx);
    ctx.globalAlpha = a.alpha;
    ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(ang);
    ctx.beginPath(); ctx.moveTo(14 * s, 0); ctx.lineTo(-8 * s, -10 * s); ctx.lineTo(-3 * s, 0); ctx.lineTo(-8 * s, 10 * s); ctx.closePath();
    ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(5,8,22,0.85)'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = a.color; ctx.fill();
    if (a.tail) {
      const tx = -15 * s;
      ctx.beginPath();
      if (a.tail === 'diamond') { ctx.moveTo(tx - 5, 0); ctx.lineTo(tx, -5); ctx.lineTo(tx + 5, 0); ctx.lineTo(tx, 5); ctx.closePath(); } else if (a.tail === 'circle') ctx.arc(tx, 0, 4.5, 0, TAU);
      else { ctx.moveTo(tx - 5, 0); ctx.lineTo(tx + 5, 0); ctx.moveTo(tx, -5); ctx.lineTo(tx, 5); }
      ctx.strokeStyle = 'rgba(5,8,22,0.85)'; ctx.lineWidth = 4; ctx.stroke();
      if (a.tail === 'plus') { ctx.strokeStyle = a.color; ctx.lineWidth = 2; ctx.stroke(); } else { ctx.fillStyle = a.color; ctx.fill(); }
    }
    ctx.restore();
    if (a.label) K.outlined(a.label, a.lx, a.ly, 14, a.color);
    ctx.globalAlpha = 1;
  }
}

function cut(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function partDown(sh, part) {
  if (!sh.stations) return false;
  for (const q of sh.stations) if (PART_OF[q.id || q.kind] === part && q.offline) return true;
  return false;
}
