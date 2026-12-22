// 2D overlay: per-station HUDs, radar, markers, messages, drawn on a canvas above the WebGL view (the v1 layout,
// reading the v2 ship: fore/aft shields, armor, the main gun and heavy boxes, maneuver and gadget readouts, the
// five engineering rows and the station strip, statuses). Keeps v1's primitive facade for menus.js.
import { FACTIONS, POWER, SUN, WORLD_R, STATION_IDS } from '../sim/data.js';
import { radarRange, gunsRegen, gunsDmgMul, thrustMul, topSpeed, shieldRegenRate, warpRate, pathSeconds } from '../sim/ships.js';
import { radarPips, isThreat } from '../sim/core.js';
import { predictPath } from '../sim/world.js';
import { gunReach } from '../sim/weapons.js';
import { engRows, SUB_LABEL, powerDonor } from '../sim/crew.js';
import { tierOf, rationCap, cellCap, canHail, warpBlocked } from '../sim/campaign.js';
import { TECH, ordnanceCap, FOCUS_SHARE } from '../sim/techdata.js';
import { HULLS } from '../sim/hulldata.js';
import { localToWorld } from '../sim/util.js';
import { hintsFor, keyFor, fillVerbs, verbRole } from '../input.js';

export const FONT = '"Arial Rounded MT Bold","Nunito","Varela Round",ui-rounded,"Trebuchet MS",system-ui,sans-serif';
export const ROLE_COLOR = { helm: '#5ad1ff', weapons: '#ff7a66', eng: '#ffd34d' };
export const ROLE_NAME = { helm: 'HELM', weapons: 'WEAPONS', eng: 'ENGINEERING' };
const TONE = { info: '#cfe3ff', warn: '#ff9a7a', good: '#8dffa8', quest: '#ffe27a' };
const TEAM_COL = { E: '#ff5a4a', P: '#7dff8a', N: '#aab3c5' };
const SHIELD = '#5ac8ff';
const STATUS_COL = { burn: '#ff8a3d', bubbled: '#9fe8ff', stun: '#fff27a', jammed: '#c7a6ff' };
const TEXT_KIND = { gold: '#ffd34d', status: '#fff27a', verb: '#ffffff', perk: '#ffb3ec', callout: '#ffffff' };
const ST_SHORT = { helm: 'HELM', engine: 'ENG', reactor: 'REAC', guns: 'GUN', heavy: 'HVY' };
const ST_NAME = { helm: 'HELM', engine: 'ENGINE', reactor: 'REACTOR', guns: 'MAIN GUN', heavy: 'HEAVY' };
const MANEUVER_SHOUT = { blink: 'BLINK!', boing: 'BOING!', ramspeed: 'RAMMING SPEED!', afterburn: 'AFTERBURN!' };
const GADGET_SHOUT = { overcharge: 'OVERCHARGE!', patchup: 'PATCH-UP!', brace: 'BRACE!', smokescreen: 'SMOKESCREEN!' };
const PICK_LABEL = { auto: 'AUTO', hull: 'HULL', helm: 'HELM', engine: 'ENGINE', reactor: 'REACTOR', guns: 'MAIN GUN', heavy: 'HEAVY' };
const ROW_LABEL = { guns: 'GUNS', engines: 'ENGINES', shields: 'SHIELDS', radar: 'RADAR', repair: 'REPAIR', cell: 'CELL' };
const FOCI = ['aft', 'even', 'fore'];
const O1 = { x: 0, y: 0, ok: false }, O2 = { x: 0, y: 0, ok: false }, LW = { x: 0, y: 0 };

const finite = (v, d = 0) => (Number.isFinite(v) ? v : d);
const techOf = (s, line) => (s.tech && s.tech[line]) || null;
const techName = (id) => (TECH[id] && (TECH[id].short || TECH[id].name)) || String(id || '').toUpperCase();
const stId = (st) => st.id;
const stationById = (s, id) => (s.stations || []).find((q) => q.id === id || q.kind === id);
function statusList(s, out) {
  out.length = 0;
  if (s.burnT > 0) out.push(['burn', 'BURNING', s.burnT]);
  if (s.bubN > 0.05) out.push(['bubbled', (s.bubStage ?? Math.floor(Math.min(3, s.bubN))) >= 3 ? 'TRAPPED' : 'BUBBLED', s.bubT || 0]);
  if ((s.stunT ?? s.stun ?? 0) > 0) out.push(['stun', 'STUNNED', s.stunT ?? s.stun]);
  if (s.jamT > 0) out.push(['jammed', 'JAMMED', s.jamT]);
  return out;
}
// The largest an arc can be (the focused share of total capacity), so bar length is real strength (70 3.4).
function arcScale(s) {
  const cap = s.shCap ?? s.maxShield ?? 0;
  return Math.max(1, s.oneArc ? cap : cap * 0.8);
}
function arcs(s) {
  if (s.shFore == null) { const f = s.maxShield ? s.shield : 0; return { fore: f / 2, aft: f / 2, capF: (s.maxShield || 0) / 2, capA: (s.maxShield || 0) / 2 }; }
  return { fore: s.shFore, aft: s.oneArc ? 0 : s.shAft || 0, capF: s.capFore ?? 0, capA: s.oneArc ? 0 : s.capAft ?? 0 };
}
// The objective point: the mission hint (v2) or the legacy quest (phases 1 and 2).
export function objectivePoint(w, hint) {
  if (hint && hint.point) return hint.point;
  const q = w.c && w.c.quest;
  if (!q) return null;
  const planet = (id) => w.planets.find((p) => p.id === id);
  if (q.type === 'delivery') return planet(q.dest) || null;
  const a = planet(q.anchor);
  if (!a) return null;
  if (q.type === 'recon' && q.beacons) {
    const b = q.beacons.find((k) => !k.done);
    return b ? { x: a.x + b.ox, y: a.y + b.oy } : { x: a.x, y: a.y };
  }
  return { x: a.x + (q.ox || 0), y: a.y + (q.oy || 0) };
}

export class Hud {
  constructor(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.msgs = []; this.texts = []; this.alerts = []; this.banners = [];
    this.flashT = { heavy: 0, gadget: 0, maneuver: 0 }; this.shakeT = { heavy: 0, gadget: 0, maneuver: 0, gun: 0 };
    this.pathBuf = new Float32Array(2 * 160); this.pathN = 0; this.pathHit = null; this.pathTick = 0;
    this._st = [];
  }

  resize(w, h, dpr) {
    this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
    this.W = w; this.H = h; this.dpr = dpr;
    this.k = Math.max(0.62, Math.min(2.2, Math.min(w / 1280, h / 720)));
  }

  begin() {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.W, this.H);
    c.textBaseline = 'middle';
    c.globalAlpha = 1;
  }

  // ---- primitives (menus.js draws with these)
  text(str, x, y, size, color = '#fff', align = 'left', weight = 600) {
    const c = this.ctx;
    c.font = `${weight} ${Math.round(size * this.k)}px ${FONT}`;
    c.textAlign = align; c.fillStyle = color;
    c.fillText(str, x, y);
  }
  outlined(str, x, y, size, color, align = 'center') {
    const c = this.ctx;
    c.font = `700 ${Math.round(size * this.k)}px ${FONT}`;
    c.textAlign = align; c.lineWidth = 3 * this.k; c.strokeStyle = 'rgba(5,8,22,0.85)'; c.lineJoin = 'round';
    c.strokeText(str, x, y); c.fillStyle = color; c.fillText(str, x, y);
  }
  panel(x, y, w, h, color = '#5ad1ff', alpha = 0.78) {
    const c = this.ctx;
    c.beginPath(); c.roundRect(x, y, w, h, 8 * this.k);
    c.fillStyle = `rgba(10,15,36,${alpha})`; c.fill();
    c.lineWidth = 1.5 * this.k; c.strokeStyle = color; c.globalAlpha = 0.7; c.stroke(); c.globalAlpha = 1;
  }
  bar(x, y, w, h, frac, color, bg = 'rgba(255,255,255,0.12)') {
    const c = this.ctx;
    c.beginPath(); c.roundRect(x, y, w, h, h / 2); c.fillStyle = bg; c.fill();
    const f = Math.max(0, Math.min(1, finite(frac)));
    if (f > 0.01) { c.beginPath(); c.roundRect(x, y, Math.max(h, w * f), h, h / 2); c.fillStyle = color; c.fill(); }
  }
  // A bar with a word on it (70 0.5 wordBar, simplified).
  wordBar(x, y, w, h, frac, color, word, wordColor = null) {
    this.bar(x, y, w, h, frac, color);
    if (!word) return;
    const tx = x + w / 2, ty = y + h / 2 + 0.5, size = Math.min(10, h / this.k * 0.75);
    if (wordColor) { this.text(word, tx, ty, size, wordColor, 'center', 700); return; }
    // dark where the fill is under the word, light over the empty part (a draining bar crosses the word)
    const f = Math.max(0, Math.min(1, finite(frac))), fx = f > 0.01 ? x + Math.max(h, w * f) : x, c = this.ctx;
    if (fx > x) { c.save(); c.beginPath(); c.rect(x, y - h, fx - x, 3 * h); c.clip(); this.text(word, tx, ty, size, '#0a1024', 'center', 700); c.restore(); }
    if (fx < x + w) { c.save(); c.beginPath(); c.rect(fx, y - h, x + w - fx, 3 * h); c.clip(); this.text(word, tx, ty, size, '#e8f0ff', 'center', 700); c.restore(); }
  }
  wrap(str, x, y, maxW, size, color, align = 'left', lh = 1.3) {
    const c = this.ctx;
    c.font = `600 ${Math.round(size * this.k)}px ${FONT}`;
    c.textAlign = align; c.fillStyle = color;
    let yy = y;
    for (const para of String(str).split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const t = line ? line + ' ' + word : word;
        if (c.measureText(t).width > maxW && line) { c.fillText(line, x, yy); yy += size * this.k * lh; line = word; } else line = t;
      }
      c.fillText(line, x, yy); yy += size * this.k * lh;
    }
    return yy;
  }
  fit(str, maxW, size, weight = 700) {
    const c = this.ctx;
    c.font = `${weight} ${Math.round(size * this.k)}px ${FONT}`;
    if (c.measureText(str).width <= maxW) return str;
    let s = str;
    while (s.length > 3 && c.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    return s + '…';
  }

  say(text, tone = 'info', role = 'all', verb = null) {
    if (!text) return;
    if (this.msgs.some((m) => m.text === text && m.t < 2)) return;
    this.msgs.push({ text: String(text), tone, role, verb, t: 0, life: Math.max(5.5, 2.5 + 0.06 * String(text).length) });
    if (this.msgs.length > 12) this.msgs.shift();
  }
  floatText(x, y, str, color, size = 14, life = 1.6) { this.texts.push({ x, y, str, color: color || '#ffffff', size, life, t: 0 }); }
  alert(text, secs = 2) {
    const a = this.alerts.find((q) => q.text === text);
    if (a) a.t = secs; else this.alerts.push({ text, t: secs });
  }
  banner(lines, secs) { this.banners.push({ lines, t: 0, life: secs }); if (this.banners.length > 4) this.banners.shift(); }

  update(dt) {
    for (const m of this.msgs) m.t += dt;
    this.msgs = this.msgs.filter((m) => m.t < m.life);
    for (const t of this.texts) t.t += dt;
    this.texts = this.texts.filter((t) => t.t < t.life);
    for (const a of this.alerts) a.t -= dt;
    this.alerts = this.alerts.filter((a) => a.t > 0);
    if (this.banners.length) { this.banners[0].t += dt; if (this.banners[0].t > this.banners[0].life) this.banners.shift(); }
    for (const k in this.flashT) this.flashT[k] = Math.max(0, this.flashT[k] - dt);
    for (const k in this.shakeT) this.shakeT[k] = Math.max(0, this.shakeT[k] - dt);
  }

  // ------------------------------------------------------------ event intake (90 §6: the HUD's consumers)

  event(ev, w) {
    const p = w && w.player;
    const mine = ev.player === true || (p && (ev.ship === p || ev.a === p || ev.b === p));
    switch (ev.type) {
      case 'msg': this.say(ev.text, ev.tone, ev.role || 'all', ev.verb || null); break;
      case 'tip': this.say(ev.text, 'quest', ev.role || 'all', ev.verb || null); break;
      case 'text': this.floatText(ev.x, ev.y, ev.str, ev.color || TEXT_KIND[ev.kind] || '#ffffff'); break;
      case 'arcDown': if (mine) this.alert(ev.arc === 'aft' ? 'AFT SHIELD DOWN!' : 'FORE SHIELD DOWN!', 2); break;
      case 'collision':
        if (ev.boing) this.floatText(ev.x, ev.y, 'BOUNCE!', '#9fe8ff', 16, 1.2);
        else if (mine || ev.a === p || ev.b === p) {
          const ours = ev.a === p ? ev.dmgA : ev.dmgB;
          this.floatText(ev.x, ev.y, `COLLISION -${Math.round(finite(ours))}`, '#ffb347', 16, 1.2);
        }
        break;
      case 'crash': // soft contacts carry hard: false and dmg 0; Springy crashes carry boing
        if (!mine) break;
        if (ev.boing) this.floatText(ev.x, ev.y, 'BOUNCE!', '#9fe8ff', 16, 1.2);
        else if (ev.hard && finite(ev.dmg) > 0) this.floatText(ev.x, ev.y, `CRASH -${Math.round(finite(ev.dmg))}`, '#ffb347', 16, 1.2);
        break;
      case 'bonk': this.floatText(ev.x, ev.y, 'BONK!', '#ffffff', 16, 1.2); break;
      case 'ram':
        if (ev.rammer === p || ev.byPlayer) this.floatText(ev.x, ev.y, `RAM! -${Math.round(finite(ev.dmg))}`, '#ffffff', 28, 1.3);
        else if (ev.victim === p) this.floatText(ev.x, ev.y, `RAMMED! -${Math.round(finite(ev.dmg))}`, '#ff5a4a', 22, 1.3);
        break;
      case 'maneuver': if (mine && p) this.floatText(p.x, p.y, MANEUVER_SHOUT[ev.id] || 'WHOOSH!', '#5ad1ff', 22, 1.2); break;
      case 'gadget': if (mine && p) this.floatText(p.x, p.y, GADGET_SHOUT[ev.id] || 'GADGET!', '#ffd34d', 22, 1.2); break;
      case 'ready': if (ev.player !== false && this.flashT[ev.what] != null) this.flashT[ev.what] = 0.5; break;
      case 'denied': if (ev.player !== false) { const k = ev.what === 'gun' || ev.what === 'main' ? 'gun' : ev.what; if (this.shakeT[k] != null) this.shakeT[k] = 0.3; } break;
      case 'missionStage': if (ev.verb || ev.id) this.banner([[`STAGE ${(ev.idx ?? 0) + 1}`, 14, '#b9c7ee'], [String(ev.verb || ev.id).toUpperCase(), 24, '#ffe27a']], 2.2); break;
      case 'bonus': this.banner([[ev.won ? `BONUS! +${ev.gold || 0} gold: ${ev.text || ''}` : 'Bonus missed.', ev.won ? 18 : 16, ev.won ? '#8dffa8' : '#8ea0cc']], 1.8); break;
      case 'missionDone': this.banner([['MISSION COMPLETE!', 34, '#8dffa8'], [`+${ev.gold || 0} gold`, 16, '#ffd34d']], 3.5); break;
      case 'yield': if (ev.ship) this.floatText(ev.ship.x, ev.ship.y, 'WE GIVE UP!', '#ffffff', 16, 1.6); break;
      case 'bossPhase': if (ev.ship) this.floatText(ev.ship.x, ev.ship.y, "IT'S REELING!", '#ffe27a', 22, 1.6); break;
      case 'lastStand': if (p) this.floatText(p.x, p.y, 'EMERGENCY STUFFING!', '#ffb3ec', 20, 1.6); break;
      default: break;
    }
  }

  // ------------------------------------------------------------ frame

  drawGame(fr) {
    const { w, players, scene } = fr;
    this.fr = fr;
    const s = w.player;
    this.pathTick ^= 1;
    if (this.pathTick || !this.pathN) this.computePath(w, s);
    for (const pl of players) this.drawPlayer(pl, w, s, scene, fr, players.length);
    this.topBar(w, fr);
    this.messages(players, fr);
    this.drawAlerts(fr);
    this.drawBanner(fr);
    const c = this.ctx;
    for (const pl of players) {
      if (pl.rect.x > 1) { c.fillStyle = '#060814'; c.fillRect(pl.rect.x - 2, pl.rect.y, 4, pl.rect.h); c.fillStyle = 'rgba(120,150,255,0.35)'; c.fillRect(pl.rect.x - 0.5, pl.rect.y, 1, pl.rect.h); }
    }
    if (!s.alive) {
      c.fillStyle = 'rgba(30,0,0,0.45)'; c.fillRect(0, fr.topH, this.W, this.H - fr.topH);
      this.outlined('SHIP DESTROYED', this.W / 2, this.H / 2 - 20 * this.k, 44, '#ff7a66');
      this.outlined('Calling the space tow truck...', this.W / 2, this.H / 2 + 26 * this.k, 20, '#ffd9cf');
    }
    if (fr.flash > 0) { c.fillStyle = `rgba(200,235,255,${Math.min(1, fr.flash)})`; c.fillRect(0, 0, this.W, this.H); }
  }

  computePath(w, s) {
    this.pathN = 0; this.pathHit = null;
    if (!s || !s.alive) return;
    const steps = Math.min(160, 50 + 20 * radarPips(s));
    const r = predictPath(w, s, finite(pathSeconds(s), 8), steps, this.pathBuf);
    if (!r) return;
    if (r.pts) { // the v1 shape: an array of points
      const n = Math.min(160, r.pts.length);
      for (let i = 0; i < n; i++) { this.pathBuf[i * 2] = r.pts[i].x; this.pathBuf[i * 2 + 1] = r.pts[i].y; }
      this.pathN = n;
    } else this.pathN = Math.min(160, r.n | 0);
    this.pathHit = r.hit || null;
  }

  topBar(w, fr) {
    const c = this.ctx, k = this.k, cs = w.c, H = fr.topH;
    c.fillStyle = 'rgba(6,9,24,0.92)'; c.fillRect(0, 0, this.W, H);
    c.fillStyle = 'rgba(120,150,255,0.35)'; c.fillRect(0, H - 1, this.W, 1);
    if (!cs) return;
    const y = H / 2;
    let x = 14 * k;
    const chip = (label, val, col) => { this.text(label, x, y, 11, '#8ea0cc'); x += c.measureText(label).width + 5 * k; this.text(val, x, y, 14, col, 'left', 700); x += c.measureText(val).width + 16 * k; };
    chip('GOLD', String(cs.gold), '#ffd34d');
    chip('RATIONS', `${cs.rations}/${finite(rationCap(cs), 10)}`, cs.rations ? '#fff' : '#ff7a66');
    chip('CELLS', `${cs.cells}/${finite(cellCap(cs), 3)}`, '#9ff3ff');
    if (fr.bot) chip('', 'AUTOPILOT', '#8dffa8');
    const hv = w.player && techOf(w.player, 'heavy');
    if (cs.ordnance != null && (cs.ordnance > 0 || (hv && TECH[hv.id] && TECH[hv.id].usesOrdnance))) {
      const cls = (HULLS[cs.hull] && HULLS[cs.hull].cls) || 1;
      chip('ORDNANCE', `${cs.ordnance}/${finite(ordnanceCap(cls), 8)}`, cs.ordnance ? '#ffb02e' : '#ff7a66');
    }
    // reputation chips on the right
    let rx = this.W - 12 * k;
    for (const f of ['pirates', 'fantasy', 'plush', 'men']) {
      const r = cs.rep[f], F = FACTIONS[f], tier = tierOf(cs, f);
      const label = `${F.short} ${r > 0 ? '+' : ''}${Math.round(r)}`;
      c.font = `700 ${Math.round(11 * k)}px ${FONT}`;
      const tw = c.measureText(label).width + 16 * k;
      rx -= tw;
      c.beginPath(); c.roundRect(rx, y - 9 * k, tw - 5 * k, 18 * k, 9 * k);
      c.fillStyle = F.dark; c.fill();
      if (tier === 'HOSTILE') { c.strokeStyle = '#ff5a4a'; c.lineWidth = 1.5 * k; c.stroke(); }
      if (tier === 'ALLIED' || cs.ally === f) { c.strokeStyle = '#ffe27a'; c.lineWidth = 1.5 * k; c.stroke(); }
      this.text(label, rx + (tw - 5 * k) / 2, y + 0.5, 11, '#fff', 'center', 700);
    }
    // the objective line in the middle: the mission hint, else the legacy quest
    const hint = fr.hint, q = cs.quest, m = cs.mission;
    let goal = 'No mission. Hail a planet to find work.', on = false;
    if (hint && hint.text) {
      on = true;
      goal = hint.text;
      if (hint.count && hint.count.need) goal += `  (${hint.count.have}/${hint.count.need}${hint.count.label ? ' ' + hint.count.label : ''})`;
      if (hint.timer && Number.isFinite(hint.timer.left)) goal += `  ${hint.timer.label || 'TIME'} ${Math.ceil(hint.timer.left)}s`;
    } else if (q) {
      on = true;
      goal = q.goal || q.title || 'On a mission';
      if (q.type === 'recon' && q.beacons) goal += `  (${q.beacons.filter((b) => b.done).length}/${q.beacons.length})`;
      else if (q.state === 'active' && q.left) goal += `  (${q.left} left)`;
    } else if (m) { on = true; goal = m.title || 'On a mission'; }
    const mid = (x + rx) / 2, maxW = rx - x - 20 * k;
    this.text(this.fit(goal, maxW, 13), mid, y, 13, on ? '#ffe27a' : '#8ea0cc', 'center', 700);
  }

  messages(players, fr) {
    const k = this.k, c = this.ctx;
    const stacks = new Map();
    for (const m of this.msgs) {
      let cx = this.W / 2, top = fr.topH + (players.length > 1 ? 150 : 12) * k, maxW = this.W * 0.8;
      if (m.role !== 'all') {
        const pl = players.find((p) => p.roles.includes(m.role));
        if (pl) { cx = pl.rect.x + pl.rect.w / 2; maxW = pl.rect.w * 0.92; top = pl.rect.y + 12 * k; }
      }
      const key = Math.round(cx);
      const n = stacks.get(key) || 0;
      if (n >= 3) continue;
      stacks.set(key, n + 1);
      const a = m.t < 0.2 ? m.t / 0.2 : m.t > m.life - 0.7 ? Math.max(0, (m.life - m.t) / 0.7) : 1;
      c.globalAlpha = a;
      // {verb} tokens become the owner's key; a verb with no token puts its key at the end (70 3.11)
      let txt = fillVerbs(m.text, players);
      if (m.verb && m.text.indexOf('{') < 0 && verbRole(m.verb) !== undefined) {
        const r = verbRole(m.verb), owner = players.find((p) => !r || p.roles.includes(r));
        const key = owner ? keyFor(owner.device, m.verb, owner.roles) : '';
        if (key) txt += `  [${key}]`;
      }
      const str = this.fit(txt, maxW - 24 * k, 14);
      const tw = c.measureText(str).width + 24 * k;
      const y = top + n * 30 * k + 26 * k * (m.role === 'all' ? 0 : 3.1);
      c.beginPath(); c.roundRect(cx - tw / 2, y, tw, 25 * k, 12 * k); c.fillStyle = 'rgba(8,12,30,0.94)'; c.fill();
      const col = m.role !== 'all' && m.tone === 'info' ? ROLE_COLOR[m.role] || TONE.info : TONE[m.tone] || '#fff';
      c.strokeStyle = col; c.lineWidth = 1.2 * k; c.stroke();
      this.text(str, cx, y + 13 * k, 14, col, 'center', 700);
      c.globalAlpha = 1;
    }
  }

  drawAlerts(fr) {
    const k = this.k, t = fr.time;
    if (!this.alerts.length || Math.sin(t * 9) < -0.4) return;
    this.alerts.slice(-2).forEach((a, i) => this.outlined(a.text, this.W / 2, fr.topH + (64 + i * 26) * k, 18, '#ff9a7a'));
  }

  drawBanner(fr) {
    const b = this.banners[0];
    if (!b) return;
    const k = this.k, c = this.ctx;
    c.globalAlpha = b.t < 0.2 ? b.t / 0.2 : b.t > b.life - 0.4 ? Math.max(0, (b.life - b.t) / 0.4) : 1;
    let y = fr.topH + 110 * k;
    for (const [str, size, col] of b.lines) { this.outlined(str, this.W / 2, y, size, col); y += (size + 10) * k; }
    c.globalAlpha = 1;
  }

  // ------------------------------------------------------------ one player's column

  drawPlayer(pl, w, s, scene, fr, nPlayers) {
    const c = this.ctx, k = this.k, R = pl.rect, V = pl.view;
    const helm = pl.roles.includes('helm'), guns = pl.roles.includes('weapons'), eng = pl.roles.includes('eng');
    const engOnly = eng && !helm && !guns;
    c.save();
    c.beginPath(); c.rect(V.x, V.y, V.w, V.h); c.clip();
    if (!engOnly && V.camera) this.overlays(pl, w, s, scene, fr, helm, guns);
    c.restore();
    c.save();
    c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip();

    this.statusBlock(pl, w, s, fr, R.x + 10 * k, R.y + 10 * k);
    this.radar(R.x + R.w - 74 * k, R.y + 76 * k, 62 * k, w, s, fr);
    if (helm) this.helmPanel(pl, w, s, fr);
    if (guns) this.weaponBar(pl, w, s, fr);
    if (eng) this.engPanel(pl, w, s, fr, engOnly);

    // station offline banners on the stations that own them
    const off = (id) => { const st = stationById(s, id); return !!(st && st.offline); };
    const banners = [];
    if (helm && off('helm')) banners.push("HELM OFFLINE: can't steer!");
    if (helm && off('engine')) banners.push('ENGINE OFFLINE: no thrust!');
    if (guns && off('guns')) banners.push('MAIN GUN OFFLINE!');
    if (guns && off('heavy') && techOf(s, 'heavy')) banners.push('HEAVY OFFLINE!');
    if (eng && off('reactor')) banners.push('REACTOR OFFLINE: power is locked!');
    if ((helm || guns) && (s.stunT ?? s.stun ?? 0) > 0) banners.push('STUNNED!');
    if (guns && s.jamT > 0) banners.push('JAMMED: aim by eye!');
    if (s.alive && banners.length && Math.sin(fr.time * 9) > -0.4) {
      banners.slice(0, 3).forEach((b, i) => this.outlined(b, V.x + V.w / 2, V.y + V.h * 0.3 + i * 26 * k, 17, '#ff7a66'));
    }
    if (helm && s.alive) {
      if (s.sunWarn) this.outlined('TOO HOT! Fly away from the sun!', V.x + V.w / 2, V.y + V.h * 0.22, 18, '#ffb347');
      if (s.edgeWarn) this.outlined('Edge of the galaxia. Turn back!', V.x + V.w / 2, V.y + V.h * 0.22, 18, '#cfe3ff');
    }
    // trigger safety (70 3.8): the warning pill while a held fire or heavy fills its ring
    const hold = fr.hold;
    if (guns && fr.hint && fr.hint.holdFire && hold && (hold.safeFire > 0 || hold.safeHeavy > 0)) {
      this.outlined('HOLD FIRE! Keep holding to shoot anyway.', V.x + V.w / 2, V.y + V.h * 0.62, 15, '#ff9a7a');
      this.bar(V.x + V.w / 2 - 60 * k, V.y + V.h * 0.62 + 14 * k, 120 * k, 6 * k, Math.max(hold.safeFire, hold.safeHeavy), '#ff5a4a');
    }
    if (eng && hold && hold.cell > 0 && hold.cell < 1) {
      this.outlined('Hold for an energy cell...', V.x + V.w / 2, V.y + V.h * 0.68, 14, '#9ff3ff');
      this.bar(V.x + V.w / 2 - 60 * k, V.y + V.h * 0.68 + 13 * k, 120 * k, 6 * k, hold.cell, '#9ff3ff');
    }
    // control hints
    if (fr.showHints) {
      const hints = hintsFor({ ...pl, crewSize: nPlayers }, s.tech || null, (id, kind) => this.verbName(id, kind)).join('   ·   ');
      c.globalAlpha = 0.75;
      c.fillStyle = 'rgba(6,9,24,0.7)'; c.fillRect(R.x, R.y + R.h - 20 * k, R.w, 20 * k);
      this.text(this.fit(hints, R.w - 16 * k, 10.5, 600), R.x + R.w / 2, R.y + R.h - 10 * k, 10.5, '#b9c7ee', 'center');
      c.globalAlpha = 1;
    }
    c.restore();
  }

  // The lower-case verb word for a fitted item (70 1.6): the maneuver, the heavy, or the gadget.
  verbName(id, kind) {
    const T = TECH[id];
    if (!T) return String(id);
    const n = kind === 'maneuver' ? T.maneuver : kind === 'gadget' ? T.gadget : null;
    return String((n && (n.short || n.name)) || T.short || T.name || id).toLowerCase();
  }

  // ------------------------------------------------------------ our ship: hull, fore/aft shields, armor, statuses

  statusBlock(pl, w, s, fr, px, py) {
    const k = this.k, c = this.ctx;
    const pw = 214 * k, ph = 94 * k;
    const col = ROLE_COLOR[pl.roles[0]] || '#8ea0cc';
    this.panel(px, py, pw, ph, col);
    const tag = pl.roles.length === 3 ? 'CAPTAIN (ALL STATIONS)' : pl.roles.map((r) => ROLE_NAME[r]).join(' + ');
    this.text(`P${pl.idx + 1}  ${tag}`, px + 9 * k, py + 12 * k, 10.5, col, 'left', 700);
    const bx = px + 52 * k, bw = 112 * k;
    const hf = s.maxHp ? s.hp / s.maxHp : 0;
    this.text(hf < 0.3 ? 'LOW' : 'HULL', px + 9 * k, py + 28 * k, 10, hf < 0.3 ? '#ff7a66' : '#8ea0cc', 'left', 700);
    this.bar(bx, py + 23 * k, bw, 10 * k, hf, hf < 0.3 ? (Math.sin(fr.time * 10) > 0 ? '#ff5a4a' : '#ff9a7a') : hf < 0.6 ? '#ffb347' : '#7dff8a');
    this.text(String(Math.ceil(finite(s.hp))), px + pw - 9 * k, py + 28 * k, 11, '#fff', 'right', 700);
    const A = arcs(s), big = arcScale(s), focus = s.focus || 'even';
    const arcRow = (label, val, cap, y, on) => {
      const h = (on ? 10 : 7) * k;
      this.text(label, px + 9 * k, y, 10, on ? '#9fdcff' : '#8ea0cc', 'left', 700);
      this.bar(bx, y - h / 2, bw, h, val / big, SHIELD);
      if (cap > 0) { c.fillStyle = '#ffffff'; c.fillRect(bx + bw * Math.min(1, cap / big) - 0.75 * k, y - h / 2 - 1 * k, 1.5 * k, h + 2 * k); }
      if (val <= 0.5 && cap > 0) this.text('DOWN', px + pw - 9 * k, y, 10, '#ff9a7a', 'right', 700);
    };
    if (s.oneArc) arcRow('SHIELD', A.fore, A.capF, py + 44 * k, true);
    else {
      arcRow('FORE', A.fore, A.capF, py + 44 * k, focus === 'fore');
      arcRow('AFT', A.aft, A.capA, py + 60 * k, focus === 'aft');
    }
    // armor and statuses
    this.text(`ARMOR ${Math.round(finite(s.armor) * 100)}%`, px + 9 * k, py + 80 * k, 10, '#c9d3e6', 'left', 700);
    const sts = statusList(s, this._st);
    let x = px + 84 * k;
    for (const [id, word] of sts) {
      if (x > px + pw - 20 * k) break;
      this.text(word, x, py + 80 * k, 9.5, STATUS_COL[id], 'left', 700);
      x += c.measureText(word).width + 6 * k;
    }
    if (s.invuln > 0) this.text('SAFE', px + pw - 9 * k, py + 80 * k, 9.5, '#8dffa8', 'right', 700);
  }

  // ------------------------------------------------------------ world-anchored overlays

  groundArc(scene, V, x, y, r, a0, a1, color, width = 1.5, dash = null, alpha = 1) {
    const c = this.ctx, o = O1;
    c.beginPath();
    const n = Math.max(6, Math.ceil(Math.abs(a1 - a0) / (Math.PI * 2) * 48));
    let started = false;
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      scene.project(V, x + Math.cos(a) * r, y + Math.sin(a) * r, 0, o);
      if (!o.ok) { started = false; continue; }
      if (started) c.lineTo(o.x, o.y); else { c.moveTo(o.x, o.y); started = true; }
    }
    c.globalAlpha = alpha; c.strokeStyle = color; c.lineWidth = width * this.k;
    c.setLineDash(dash ? dash.map((d) => d * this.k) : []);
    c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
  }
  groundCircle(scene, V, x, y, r, color, width = 1.5, dash = null, alpha = 1, frac = 1) {
    this.groundArc(scene, V, x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac, color, width, dash, alpha);
  }

  edgeArrow(V, sx, sy, wx, wy, color, label, size = 1) {
    const c = this.ctx, k = this.k;
    const a = Math.atan2(wy - sy, wx - sx);
    const cx = V.x + V.w / 2, cy = V.y + V.h / 2;
    const m = 34 * k;
    const hw = V.w / 2 - m, hh = V.h / 2 - m * 1.6;
    const t = Math.min(hw / Math.max(1e-3, Math.abs(Math.cos(a))), hh / Math.max(1e-3, Math.abs(Math.sin(a))));
    const x = cx + Math.cos(a) * t, y = cy + Math.sin(a) * t;
    c.save(); c.translate(x, y); c.rotate(a);
    c.beginPath(); c.moveTo(13 * k * size, 0); c.lineTo(-7 * k * size, -8 * k * size); c.lineTo(-3 * k * size, 0); c.lineTo(-7 * k * size, 8 * k * size); c.closePath();
    c.fillStyle = color; c.fill(); c.lineWidth = 2 * k; c.strokeStyle = 'rgba(5,8,22,0.8)'; c.stroke();
    c.restore();
    if (label) this.outlined(label, x - Math.cos(a) * 26 * k, y - Math.sin(a) * 22 * k, 10.5, color);
  }

  // The fore/aft gauge on the flight plane (70 3.6.1, simplified): two 150 degree arcs filling from their centres.
  arcGauge(scene, V, sh, r, alpha = 1, pulseFacing = null, t = 0) {
    if (!(sh.shCap > 0 || sh.maxShield > 0)) return;
    const A = arcs(sh), big = arcScale(sh), half = (75 * Math.PI) / 180;
    const one = (centre, val, cap, focused, arcName) => {
      const span = sh.oneArc ? Math.PI : half;
      const pulse = pulseFacing === arcName ? 0.7 + 0.3 * Math.sin(t * 8) : 1;
      this.groundArc(scene, V, sh.x, sh.y, r, centre - span, centre + span, val > 0.5 ? 'rgba(90,200,255,0.22)' : '#ff9a7a', 2, val > 0.5 ? null : [4, 5], alpha * pulse);
      const f = Math.min(1, val / big) * span;
      if (f > 0.01) this.groundArc(scene, V, sh.x, sh.y, r, centre - f, centre + f, SHIELD, focused ? 6 : 4, null, alpha * pulse);
      if (cap > 0) {
        const cf = Math.min(1, cap / big) * span;
        for (const e of [centre - cf, centre + cf]) this.groundArc(scene, V, sh.x, sh.y, r, e - 0.02, e + 0.02, '#ffffff', 5, null, alpha * 0.8);
      }
    };
    one(sh.a, A.fore, A.capF, sh.focus === 'fore', 'fore');
    if (!sh.oneArc) one(sh.a + Math.PI, A.aft, A.capA, sh.focus === 'aft', 'aft');
  }

  overlays(pl, w, s, scene, fr, helm, guns) {
    const c = this.ctx, k = this.k, V = pl.view;
    const o = O1, o2 = O2;
    const inView = (p) => p.ok && p.x > V.x - 20 && p.x < V.x + V.w + 20 && p.y > V.y - 20 && p.y < V.y + V.h + 20;
    const dfmt = (d) => (d >= 1000 ? (d / 1000).toFixed(1) + 'k' : String(Math.round(d / 10) * 10));
    const dTo = (x, y) => Math.hypot(x - s.x, y - s.y);

    // planets
    for (const p of w.planets) {
      scene.project(V, p.x, p.y + p.radius * 0.95, 0, o);
      const F = FACTIONS[p.faction];
      if (inView(o)) {
        this.outlined(p.name, o.x, o.y + 14 * k, 14, '#fff');
        if (w.c) this.outlined(`${F.short} · ${tierOf(w.c, p.faction)}${w.c.homePort === p.id ? ' · HOME' : ''}`, o.x, o.y + 31 * k, 10, F.color);
      }
      if (w.nearPlanet === p) this.groundCircle(scene, V, p.x, p.y, p.radius + 520, F.color, 1.5, [6, 8], 0.5);
    }
    if (Math.hypot(s.x, s.y) < (SUN.heatR || 760) + 1500) this.groundCircle(scene, V, 0, 0, SUN.heatR || 760, '#ff8a3d', 2, [10, 8], 0.6);
    if (Math.hypot(s.x, s.y) > WORLD_R - 2500) this.groundCircle(scene, V, 0, 0, WORLD_R, '#8ea0ff', 2, [14, 10], 0.5);

    // the objective point (the mission hint, or the legacy quest)
    const pt = objectivePoint(w, fr.hint);
    if (pt) {
      const pulse = 1 + Math.sin(fr.time * 4) * 0.12;
      const rr = (fr.hint && fr.hint.radius) || 150;
      this.groundCircle(scene, V, pt.x, pt.y, rr * pulse, '#ffe27a', 2.5);
      scene.project(V, pt.x, pt.y, 0, o);
      if (inView(o)) this.outlined('MISSION', o.x, o.y, 12, '#ffe27a');
      else this.edgeArrow(V, s.x, s.y, pt.x, pt.y, '#ffe27a', `MISSION ${dfmt(dTo(pt.x, pt.y))}`, 1.25);
    }
    const q = w.c && w.c.quest;
    if (q && q.type === 'recon' && q.beacons) {
      const a = w.planets.find((p) => p.id === q.anchor);
      if (a) q.beacons.forEach((b, i) => {
        const bx = a.x + b.ox, by = a.y + b.oy;
        this.groundCircle(scene, V, bx, by, 330, b.done ? '#7dff8a' : '#9ff3ff', 2, b.done ? null : [8, 6], b.done ? 0.35 : 0.9);
        if (!b.done && b.prog > 0) this.groundCircle(scene, V, bx, by, 300, '#ffe27a', 5, null, 1, b.prog);
        scene.project(V, bx, by, 0, o);
        if (inView(o)) this.outlined(b.done ? 'SCANNED' : `LISTENING POST ${i + 1}`, o.x, o.y, 11, b.done ? '#7dff8a' : '#9ff3ff');
      });
    }
    // nearest planets (helm navigation aid)
    if (helm) {
      const near = w.planets.slice().sort((a, b) => dTo(a.x, a.y) - dTo(b.x, b.y)).slice(0, 3);
      for (const p of near) {
        scene.project(V, p.x, p.y, 0, o);
        if (!inView(o)) this.edgeArrow(V, s.x, s.y, p.x, p.y, FACTIONS[p.faction].color, `${p.name} ${dfmt(dTo(p.x, p.y))}`, 0.85);
      }
    }

    // ships: hull bar, split shield bar (left AFT, right FORE), names, ram warnings
    const rr = radarRange(s);
    const targets = fr.hint && fr.hint.targets;
    for (const sh of w.ships) {
      if (!sh.alive || sh === s) continue;
      scene.project(V, sh.x, sh.y, 0, o);
      const d = dTo(sh.x, sh.y);
      const tagged = (targets && targets.includes(sh.id)) || sh.tag === 'obj';
      if (!inView(o)) {
        if (tagged && d < rr * 1.5) this.edgeArrow(V, s.x, s.y, sh.x, sh.y, '#ff9a7a', 'TARGET', 0.9);
        else if (isThreat(sh) && d < rr) this.edgeArrow(V, s.x, s.y, sh.x, sh.y, '#ff5a4a', sh.boss ? 'BOSS' : sh.tele && sh.tele.kind === 'ram' ? '!!' : null, sh.boss ? 1.1 : sh.tele && sh.tele.kind === 'ram' ? 1.4 : 0.7);
        continue;
      }
      scene.project(V, sh.x, sh.y - sh.radius, 14, o2);
      const bw = Math.max(34, sh.radius * 1.1) * k, by = o2.y - 14 * k;
      const hf = sh.maxHp ? sh.hp / sh.maxHp : 0;
      if (sh.team === 'E') {
        this.bar(o.x - bw / 2, by, bw, 4.5 * k, hf, '#ff5a4a', 'rgba(0,0,0,0.5)');
        if ((sh.shCap || sh.maxShield) > 0 && d < rr) {
          const A = arcs(sh), big = arcScale(sh), hw = bw / 2 - 1 * k;
          if (sh.oneArc) this.bar(o.x - bw / 2, by - 6 * k, bw, 3.5 * k, A.fore / big, SHIELD, 'rgba(0,0,0,0.5)');
          else {
            this.bar(o.x - bw / 2, by - 6 * k, hw, 3.5 * k, A.aft / big, SHIELD, 'rgba(0,0,0,0.5)');
            this.bar(o.x + 1 * k, by - 6 * k, hw, 3.5 * k, A.fore / big, SHIELD, 'rgba(0,0,0,0.5)');
          }
        }
        if (sh.boss || tagged) this.outlined(sh.name || '', o.x, by - 16 * k, 11, '#ffb3a6');
        if ((sh.stunT ?? sh.stun ?? 0) > 0) this.outlined('???', o.x, by - 28 * k, 13, '#fff27a');
        if (sh.tele && sh.tele.kind === 'ram' && Math.sin(fr.time * 12) > -0.2) this.outlined('!! RAMMING', o.x, by - 40 * k, 14, '#ff5a4a');
        if (sh.barrier) this.outlined('SHIELDED', o.x, by + 14 * k, 10, '#ffe9a8');
      } else if (sh.team === 'P') {
        this.outlined('ALLY', o.x, by, 9.5, '#7dff8a');
        this.bar(o.x - bw / 2, by + 7 * k, bw, 3.5 * k, hf, '#7dff8a', 'rgba(0,0,0,0.5)');
      } else if (d < 1400) {
        this.outlined(sh.yielded ? 'GAVE UP' : FACTIONS[sh.faction]?.short || '', o.x, by, 9.5, '#aab3c5');
      }
    }

    if (!s.alive) return;
    this.arcGauge(scene, V, s, s.radius * 1.8, 1);
    scene.project(V, s.x, s.y, 0, o);
    const sx = o.x, sy = o.y;

    // helm: coasting trajectory, commanded heading, hail prompt
    if (helm) {
      const B = this.pathBuf;
      c.beginPath(); c.moveTo(sx, sy);
      let lx = null, ly = 0;
      for (let i = 0; i < this.pathN; i += 2) { scene.project(V, B[i * 2], B[i * 2 + 1], 0, o2); if (o2.ok) { c.lineTo(o2.x, o2.y); lx = o2.x; ly = o2.y; } }
      c.setLineDash([7 * k, 7 * k]); c.lineDashOffset = -fr.time * 30;
      c.strokeStyle = this.pathHit ? '#ff9a7a' : 'rgba(150,225,255,0.85)'; c.lineWidth = 2 * k; c.stroke(); c.setLineDash([]);
      if (lx != null && this.pathHit) this.outlined(this.pathHit.kind === 'sun' ? 'SUN!' : 'IMPACT', lx, ly - 12 * k, 11, '#ff9a7a');
      if (s.ctl && s.ctl.heading != null) {
        const a = s.ctl.heading, r1 = s.radius + 26, r2 = s.radius + 44;
        scene.project(V, s.x + Math.cos(a) * r1, s.y + Math.sin(a) * r1, 0, o); scene.project(V, s.x + Math.cos(a) * r2, s.y + Math.sin(a) * r2, 0, o2);
        c.beginPath(); c.moveTo(o.x, o.y); c.lineTo(o2.x, o2.y); c.strokeStyle = ROLE_COLOR.helm; c.lineWidth = 3 * k; c.stroke();
      }
      if (canHail(w)) this.outlined(`Press ${keyFor(pl.device, 'hail')} to hail ${w.nearPlanet.name}`, V.x + V.w / 2, V.y + V.h * 0.7, 17, '#fff');
      else if (w.nearPlanet && w.hostilesNear) this.outlined("Can't dock: enemies near", V.x + V.w / 2, V.y + V.h * 0.7, 14, '#ff9a7a');
    }

    // weapons: aim line, reticle, lock, part diamonds (RADAR decides how many, 70 3.6.4)
    if (guns) {
      const range = finite(gunReach(s), 0) || 500;
      const a = s.rawAim ?? s.a;
      const lock = w.lock && w.lock.alive ? w.lock : null;
      const safety = fr.hint && fr.hint.holdFire;
      scene.project(V, s.x + Math.cos(a) * (s.radius + 20), s.y + Math.sin(a) * (s.radius + 20), 0, o);
      scene.project(V, s.x + Math.cos(a) * range, s.y + Math.sin(a) * range, 0, o2);
      c.beginPath(); c.moveTo(o.x, o.y); c.lineTo(o2.x, o2.y);
      c.setLineDash([3 * k, 9 * k]); c.strokeStyle = 'rgba(255,140,120,0.55)'; c.lineWidth = 1.5 * k; c.stroke(); c.setLineDash([]);
      if (!lock) {
        c.beginPath(); c.arc(o2.x, o2.y, 10 * k, 0, 7); c.moveTo(o2.x - 15 * k, o2.y); c.lineTo(o2.x + 15 * k, o2.y); c.moveTo(o2.x, o2.y - 15 * k); c.lineTo(o2.x, o2.y + 15 * k);
        if (safety) { c.moveTo(o2.x - 9 * k, o2.y - 9 * k); c.lineTo(o2.x + 9 * k, o2.y + 9 * k); }
        c.strokeStyle = safety ? '#8ea0cc' : ROLE_COLOR.weapons; c.lineWidth = 2 * k; c.stroke();
        if (s.jamT > 0) this.outlined('JAMMED', o2.x, o2.y + 22 * k, 11, STATUS_COL.jammed);
      } else {
        const facing = Math.abs(Math.atan2(Math.sin(Math.atan2(s.y - lock.y, s.x - lock.x) - lock.a), Math.cos(Math.atan2(s.y - lock.y, s.x - lock.x) - lock.a))) <= Math.PI / 2 ? 'fore' : 'aft';
        this.arcGauge(scene, V, lock, lock.radius * 1.45, 0.9, facing, fr.time);
        scene.project(V, lock.x, lock.y, 0, o);
        scene.project(V, lock.x + lock.radius * 1.75, lock.y, 0, o2);
        const r = Math.max(16 * k, Math.abs(o2.x - o.x));
        const inR = Math.hypot(lock.x - s.x, lock.y - s.y) < range;
        const colr = inR ? '#ffe27a' : '#ff9a7a';
        c.strokeStyle = colr; c.lineWidth = 2.5 * k;
        const rot = fr.time * 1.5;
        for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(o.x, o.y, r, rot + i * Math.PI / 2 + 0.25, rot + (i + 1) * Math.PI / 2 - 0.25); c.stroke(); }
        if (!inR) this.outlined('OUT OF RANGE', o.x, o.y + r + 12 * k, 10, '#ff9a7a');
        const sub = s.ctl ? s.ctl.sub : null;
        const showAll = radarPips(s) >= 2;
        for (const st of lock.stations || []) {
          const id = stId(st);
          const sel = !!sub && (id === sub || (sub === 'weapons' && (id === 'guns' || id === 'heavy')) || st.kind === sub);
          if (!sel && !showAll) continue;
          const p = localToWorld(lock, st.lx, st.ly, LW);
          scene.project(V, p.x, p.y, 6, o2);
          c.beginPath(); c.moveTo(o2.x, o2.y - 5 * k); c.lineTo(o2.x + 5 * k, o2.y); c.lineTo(o2.x, o2.y + 5 * k); c.lineTo(o2.x - 5 * k, o2.y); c.closePath();
          if (st.offline) { c.strokeStyle = '#ff5a4a'; c.lineWidth = 1.5 * k; c.stroke(); } else { c.fillStyle = sel ? '#ffe27a' : 'rgba(255,255,255,0.55)'; c.fill(); }
          if (sel) { c.strokeStyle = '#fff'; c.lineWidth = 1.5 * k; c.stroke(); }
        }
        this.outlined(`AIM: ${SUB_LABEL[sub] || (sub ? String(sub).toUpperCase() : 'HULL')}`, o.x, o.y - r - 14 * k, 10.5, '#ffe27a');
      }
    }

    // floating texts
    for (const t of this.texts) {
      scene.project(V, t.x, t.y, 20 + t.t * 40, o);
      if (!inView(o)) continue;
      c.globalAlpha = Math.max(0, Math.min(1, (t.life - t.t) * 2));
      this.outlined(t.str, o.x, o.y, t.size, t.color);
      c.globalAlpha = 1;
    }
  }

  // ------------------------------------------------------------ panels

  radar(cx, cy, r, w, s, fr) {
    const c = this.ctx, k = this.k;
    const range = radarRange(s);
    c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fillStyle = 'rgba(8,14,34,0.82)'; c.fill();
    c.save(); c.clip();
    c.strokeStyle = 'rgba(120,200,255,0.2)'; c.lineWidth = 1;
    c.beginPath(); c.arc(cx, cy, r * 0.5, 0, 7); c.moveTo(cx - r, cy); c.lineTo(cx + r, cy); c.moveTo(cx, cy - r); c.lineTo(cx, cy + r); c.stroke();
    const sw = fr.time * 2.2;
    const g = c.createConicGradient(sw, cx, cy);
    g.addColorStop(0, 'rgba(90,209,255,0)'); g.addColorStop(0.92, 'rgba(90,209,255,0)'); g.addColorStop(1, 'rgba(90,209,255,0.3)');
    c.fillStyle = g; c.fillRect(cx - r, cy - r, r * 2, r * 2);
    const sc = r / range;
    const dot = (x, y, col, size, clampEdge, shape = 'dot') => {
      let dx = (x - s.x) * sc, dy = (y - s.y) * sc;
      const d = Math.hypot(dx, dy);
      if (d > r - 3) { if (!clampEdge) return; dx *= (r - 4) / d; dy *= (r - 4) / d; }
      const X = cx + dx, Y = cy + dy, z = size * k;
      c.beginPath();
      if (shape === 'diamond') { c.moveTo(X, Y - z); c.lineTo(X + z, Y); c.lineTo(X, Y + z); c.lineTo(X - z, Y); c.closePath(); c.fillStyle = col; c.fill(); }
      else if (shape === 'square') { c.fillStyle = col; c.fillRect(X - z, Y - z, z * 2, z * 2); }
      else if (shape === 'ring') { c.arc(X, Y, z, 0, 7); c.strokeStyle = col; c.lineWidth = 1.2 * k; c.stroke(); }
      else { c.arc(X, Y, z, 0, 7); c.fillStyle = col; c.fill(); }
    };
    dot(0, 0, '#ffd84a', 5, true);
    for (const p of w.planets) dot(p.x, p.y, FACTIONS[p.faction].color, Math.hypot(p.x - s.x, p.y - s.y) < range ? 4.5 : 2.5, true);
    for (const a of w.asteroids) dot(a.x, a.y, '#6f6a78', 1.5, false);
    for (const sh of w.ships) {
      if (!sh.alive || sh === s) continue;
      if (sh.team === 'E') dot(sh.x, sh.y, TEAM_COL.E, sh.boss ? 4 : sh.immovable ? 2.8 : 2.6, false, sh.immovable ? 'square' : 'diamond');
      else if (sh.team === 'P') dot(sh.x, sh.y, TEAM_COL.P, 2.6, false);
      else dot(sh.x, sh.y, TEAM_COL.N, 2.4, false, 'ring');
    }
    for (const m of w.rockets || []) if (m.team === 'E') dot(m.x, m.y, '#ffb02e', 1.6, false);
    const pt = objectivePoint(w, fr.hint);
    if (pt) {
      let dx = (pt.x - s.x) * sc, dy = (pt.y - s.y) * sc;
      const d = Math.hypot(dx, dy);
      if (d > r - 6) { dx *= (r - 6) / d; dy *= (r - 6) / d; }
      c.save(); c.translate(cx + dx, cy + dy); c.rotate(fr.time * 2);
      c.fillStyle = '#ffe27a'; c.fillRect(-3.5 * k, -3.5 * k, 7 * k, 7 * k); c.restore();
    }
    c.save(); c.translate(cx, cy); c.rotate(s.a);
    c.beginPath(); c.moveTo(6 * k, 0); c.lineTo(-4 * k, -4 * k); c.lineTo(-4 * k, 4 * k); c.closePath(); c.fillStyle = '#fff'; c.fill(); c.restore();
    const blind = radarPips(s) === 0 || s.jamT > 0;
    if (blind) {
      c.fillStyle = 'rgba(160,190,255,0.16)';
      for (let i = 0; i < 60; i++) c.fillRect(cx - r + Math.random() * r * 2, cy - r + Math.random() * r * 2, 3 * k, 1.5 * k);
    }
    c.restore();
    c.beginPath(); c.arc(cx, cy, r, 0, 7); c.strokeStyle = 'rgba(90,209,255,0.7)'; c.lineWidth = 1.5 * k; c.stroke();
    this.text(blind ? 'RADAR LOW' : `RADAR ${(range / 1000).toFixed(1)}k`, cx, cy + r + 9 * k, 9, blind ? '#ff9a7a' : '#8ea0cc', 'center');
  }

  // HELM: speed, warp, and the maneuver row (only with a drive fitted, 70 3.7)
  helmPanel(pl, w, s, fr) {
    const k = this.k, R = pl.rect, V = pl.view;
    const drive = techOf(s, 'drive');
    const pw = 190 * k, ph = (drive ? 92 : 70) * k;
    const x = R.x + 10 * k, y = V.y + V.h - ph - 28 * k;
    this.panel(x, y, pw, ph, ROLE_COLOR.helm);
    const sp = Math.hypot(s.vx, s.vy);
    this.text('SPEED', x + 9 * k, y + 14 * k, 10, '#8ea0cc', 'left', 700);
    this.text(String(Math.round(sp)), x + pw - 9 * k, y + 14 * k, 15, '#fff', 'right', 700);
    this.bar(x + 58 * k, y + 10 * k, pw - 104 * k, 8 * k, sp / Math.max(1, finite(topSpeed(s), s.vmax || 400)), ROLE_COLOR.helm);
    const blocked = warpBlocked(w);
    const full = (s.warp || 0) >= 100;
    this.text('WARP', x + 9 * k, y + 36 * k, 10, '#8ea0cc', 'left', 700);
    const word = !full ? 'CHARGING' : blocked ? String(blocked).toUpperCase() : `READY (${keyFor(pl.device, 'warp')})`;
    this.wordBar(x + 58 * k, y + 29 * k, pw - 67 * k, 14 * k, (s.warp || 0) / 100, full ? (blocked ? '#55607f' : '#b28dff') : '#6a55b0', this.fit(word, pw - 72 * k, 9), full && !blocked ? '#160c2e' : '#e8e0ff');
    if (drive) {
      const T = TECH[drive.id], name = (T && T.maneuver && (T.maneuver.short || T.maneuver.name)) || techName(drive.id);
      const m = s.maneuver || {}, cd = finite(m.cooldown, 1), ch = finite(m.charge, cd);
      const engineOff = !!(stationById(s, 'engine') || {}).offline;
      const active = m.activeT > 0;
      let frac = cd > 0 ? ch / cd : 1, col = '#3a7fa0', wd;
      if (engineOff) { wd = 'OFFLINE'; col = '#55607f'; } else if (active) { frac = m.activeMax ? m.activeT / m.activeMax : 1; col = '#ffffff'; wd = 'GO!'; } else if (ch >= cd) { const n = cd > 0 ? Math.floor(ch / cd + 1e-6) : 1; frac = 1; col = '#5ad1ff'; wd = n > 1 ? `READY x${n}` : 'READY'; } else wd = `${Math.ceil(cd - ch)}s`;
      const fl = this.flashT.maneuver > 0 ? 1 : 0, shk = this.shakeT.maneuver > 0 ? Math.sin(fr.time * 60) * 3 * k : 0;
      this.text(this.fit(String(name).toUpperCase(), 78 * k, 10), x + 9 * k + shk, y + 60 * k, 10, engineOff ? '#ff7a66' : fl ? '#ffffff' : ROLE_COLOR.helm, 'left', 700);
      this.wordBar(x + 90 * k, y + 53 * k, pw - 99 * k, 14 * k, frac, col, wd, engineOff ? '#ff7a66' : null);
    }
    const by = y + ph - 12 * k;
    this.text(blocked && full ? 'Warp blocked' : 'Fly, brake, warp, hail', x + 9 * k, by, 9, '#6d7aa3');
  }

  // WEAPONS: energy, the main gun box, the heavy box (cooldown and ordnance), the lock readout (70 3.8, 3.9)
  weaponBar(pl, w, s, fr) {
    const c = this.ctx, k = this.k, R = pl.rect, V = pl.view;
    const heavy = techOf(s, 'heavy');
    const bw = 132 * k, bh = 40 * k, gap = 6 * k;
    const total = heavy ? bw * 2 + gap : bw;
    const helm = pl.roles.includes('helm');
    let x0 = R.x + R.w / 2 - total / 2;
    if (helm && x0 < R.x + 210 * k) x0 = Math.min(R.x + 210 * k, R.x + R.w - total - 10 * k);
    const y = V.y + V.h - bh - 28 * k;
    // energy
    const lowE = (s.energy || 0) < 15;
    this.bar(x0, y - 13 * k, total, 7 * k, (s.energy || 0) / 100, lowE && Math.sin(fr.time * 10) > 0 ? '#ff9a7a' : '#ffe27a');
    this.text(`${lowE ? 'LOW ENERGY' : 'GUN ENERGY'}  +${Math.round(finite(gunsRegen(s)))}/s   DMG x${finite(gunsDmgMul(s), 1).toFixed(2)}`, x0, y - 23 * k, 9, lowE ? '#ff9a7a' : '#b9c7ee', 'left', 700);
    // main gun box
    const gun = techOf(s, 'gun') || { id: 'plasma', mk: 1 };
    const gOff = !!(stationById(s, 'guns') || {}).offline;
    const safety = fr.hint && fr.hint.holdFire;
    const firing = !!(s.gun && s.gun.on) || !!(s.ctl && s.ctl.fire);
    const gx = x0 + (this.shakeT.gun > 0 ? Math.sin(fr.time * 60) * 3 * k : 0);
    this.box(gx, y, bw, bh, gOff ? '#666f8c' : gun.id === 'plasma' ? '#ff7a66' : this.factionCol(TECH[gun.id]));
    this.text(this.fit(techName(gun.id).toUpperCase(), bw - 40 * k, 11.5), gx + 8 * k, y + 13 * k, 11.5, gOff ? '#666f8c' : '#fff', 'left', 700);
    if (gun.id !== 'plasma') this.pips(gx + bw - 28 * k, y + 13 * k, gun.mk || 1);
    let gs = 'ready', gc = '#b9c7ee';
    if (gOff) { gs = 'OFFLINE'; gc = Math.sin(fr.time * 10) > 0 ? '#ff7a66' : '#a8443a'; } else if (safety) { gs = 'HOLD FIRE'; gc = '#ff9a7a'; } else if (lowE && firing) { gs = 'no energy'; gc = '#ff9a7a'; } else if (firing) { gs = 'firing'; gc = '#ffe27a'; }
    this.text(gs, gx + 8 * k, y + 29 * k, 10, gc, 'left', 700);
    // heavy box
    if (heavy) {
      const hx = x0 + bw + gap + (this.shakeT.heavy > 0 ? Math.sin(fr.time * 60) * 3 * k : 0);
      const T = TECH[heavy.id] || {};
      const hOff = !!(stationById(s, 'heavy') || {}).offline;
      const H = s.heavy || {}, cdMax = finite(H.cdMax, 1), cd = Math.max(0, finite(H.cd, 0));
      const ords = T.usesOrdnance ? (w.c ? w.c.ordnance : 0) : null;
      this.box(hx, y, bw, bh, hOff ? '#666f8c' : this.flashT.heavy > 0 ? '#ffffff' : this.factionCol(T));
      this.text(this.fit(techName(heavy.id).toUpperCase(), bw - 40 * k, 11.5), hx + 8 * k, y + 13 * k, 11.5, hOff ? '#666f8c' : '#fff', 'left', 700);
      this.pips(hx + bw - 28 * k, y + 13 * k, heavy.mk || 1);
      if (hOff) this.text('OFFLINE', hx + 8 * k, y + 29 * k, 10, Math.sin(fr.time * 10) > 0 ? '#ff7a66' : '#a8443a', 'left', 700);
      else if (ords === 0) this.text('EMPTY', hx + 8 * k, y + 29 * k, 10, '#ff7a66', 'left', 700);
      else if (cd <= 0) this.text('READY', hx + 8 * k, y + 29 * k, 10, '#8dffa8', 'left', 700);
      else { this.bar(hx + 8 * k, y + 26 * k, 44 * k, 6 * k, 1 - cd / Math.max(0.01, cdMax), '#ffb02e'); this.text(`${Math.ceil(cd)}s`, hx + 58 * k, y + 29 * k, 10, '#b9c7ee', 'left', 700); }
      if (ords != null) this.text(`x${ords}`, hx + bw - 8 * k, y + 29 * k, 11, ords ? '#ffb02e' : '#ff7a66', 'right', 700);
      if (cd > 0 && !hOff) { c.fillStyle = 'rgba(0,0,0,0.35)'; c.beginPath(); c.roundRect(hx, y + bh * (1 - cd / Math.max(0.01, cdMax)), bw, bh * (cd / Math.max(0.01, cdMax)), 7 * k); c.fill(); }
    }
    // the lock readout above the boxes
    const L = w.lock && w.lock.alive ? w.lock : null;
    const tw = Math.max(total, 290 * k), tx = Math.max(R.x + 6 * k, Math.min(x0, R.x + R.w - tw - 6 * k)), ty = y - 58 * k;
    c.globalAlpha = L ? 1 : 0.55;
    this.panel(tx, ty, tw, 30 * k, ROLE_COLOR.weapons, 0.7);
    if (!L) this.text('NO TARGET · point at an enemy', tx + tw / 2, ty + 15 * k, 10, '#8ea0cc', 'center', 700);
    else {
      this.text(this.fit(L.name || 'Target', 88 * k, 10), tx + 7 * k, ty + 9 * k, 10, '#ffb3a6', 'left', 700);
      const hf = L.maxHp ? L.hp / L.maxHp : 0;
      this.bar(tx + 7 * k, ty + 18 * k, 84 * k, 5 * k, hf, '#ff5a4a');
      if (L.armor > 0) { c.fillStyle = '#c9d3e6'; c.fillRect(tx + 7 * k, ty + 24.5 * k, 84 * k * Math.min(1, L.armor / 0.6), 2 * k); }
      const A = arcs(L), big = arcScale(L), ax = tx + 104 * k;
      if (L.barrier) this.text('SHIELDED: pop the generators', ax, ty + 15 * k, 9, '#ffe9a8', 'left', 700);
      else if (!(L.shCap > 0 || L.maxShield > 0)) this.text('NO SHIELDS', ax, ty + 15 * k, 9, '#8ea0cc', 'left', 700);
      else if (L.oneArc) { this.text('SHIELD', ax, ty + 9 * k, 8.5, '#9fdcff', 'left', 700); this.bar(ax, ty + 16 * k, 80 * k, 5 * k, A.fore / big, SHIELD); }
      else {
        // a downed arc says DOWN where its (empty) bar would be, so the two columns never run together
        for (const [lab, v, bx] of [['AFT', A.aft, ax], ['FORE', A.fore, ax + 44 * k]]) {
          const down = v <= 0.5;
          this.text(lab, bx, ty + 9 * k, 8.5, down ? '#ff9a7a' : '#9fdcff', 'left', 700);
          if (down) this.text('DOWN', bx, ty + 19 * k, 8, '#ff9a7a', 'left', 800);
          else this.bar(bx, ty + 16 * k, 38 * k, 5 * k, v / big, SHIELD);
        }
      }
      const sts = statusList(L, this._st);
      let sx = tx + tw - 7 * k;
      for (let i = sts.length - 1; i >= 0; i--) {
        const [id, , secs] = sts[i], str = `${id === 'burn' ? 'FIRE' : id === 'bubbled' ? 'BUB' : id === 'stun' ? 'STUN' : 'JAM'} ${Math.ceil(secs)}s`;
        this.text(str, sx, ty + 9 * k, 8.5, STATUS_COL[id], 'right', 700);
        sx -= c.measureText(str).width + 5 * k;
      }
      const sub = s.ctl ? s.ctl.sub : null;
      this.text(`AIM: ${SUB_LABEL[sub] || 'HULL'}`, tx + tw - 7 * k, ty + 21 * k, 9, '#ffe27a', 'right', 700);
      // the target's stations (RADAR 2+ shows all of them, 70 3.9): a dot per station, red when offline
      if (radarPips(s) >= 2) {
        let dx = tx + 194 * k;
        for (const st of L.stations || []) {
          c.beginPath(); c.arc(dx, ty + 9 * k, 3 * k, 0, 7);
          c.fillStyle = st.offline ? '#ff5a4a' : st.integ < 60 ? '#ffb347' : '#8ea0cc'; c.fill();
          dx += 9 * k;
        }
      }
    }
    c.globalAlpha = 1;
  }

  box(x, y, w, h, color) {
    const c = this.ctx, k = this.k;
    c.beginPath(); c.roundRect(x, y, w, h, 7 * k);
    c.fillStyle = 'rgba(10,15,36,0.88)'; c.fill();
    c.lineWidth = 1.5 * k; c.strokeStyle = color; c.stroke();
  }
  pips(x, y, mk) {
    const c = this.ctx, k = this.k;
    for (let i = 0; i < 3; i++) { c.beginPath(); c.arc(x + i * 8 * k, y, 2.6 * k, 0, 7); c.fillStyle = i < mk ? '#ffe27a' : 'rgba(255,255,255,0.18)'; c.fill(); }
  }
  factionCol(T) { return (T && FACTIONS[T.faction] && FACTIONS[T.faction].color) || '#ff7a66'; }

  // ENGINEERING: the five cursor rows (four power rows and REPAIR or CELL), the station strip, the focus switch,
  // the gadget readout (70 3.12, simplified). full = the dedicated engineer's column.
  engPanel(pl, w, s, fr, full) {
    const c = this.ctx, k = this.k, R = pl.rect, V = pl.view;
    const smart = !full; // shared layouts are smart (no repair pick); the dedicated engineer is not
    const rows = (engRows(s, smart) || []).map((r) => (typeof r === 'string' ? r : r.sys || r.id));
    const cursorRow = s.eng ? (typeof s.eng.row === 'string' ? s.eng.row : rows[s.eng.row] ?? rows[0]) : rows[0];
    const kbShared = pl.device.type !== 'pad' && !full; // keyboards in shared layouts have no cursor
    const cs = w.c;
    const def = techOf(s, 'defense');
    const lh = (full ? 21 : 15) * k, fs = full ? 11.5 : 9.5;
    const pw = full ? R.w - 20 * k : 268 * k;
    const headH = (full ? 24 : 18) * k;
    const stripH = (full ? 34 : 26) * k, focusH = (full ? 26 : 20) * k, gadH = def ? (full ? 24 : 18) * k : 0, footH = (full ? 34 : 16) * k;
    const ph = headH + rows.length * lh + stripH + focusH + gadH + footH + 8 * k;
    const x = full ? R.x + 10 * k : R.x + R.w - pw - 10 * k;
    const y = full ? V.y + V.h + 8 * k : V.y + V.h - ph - 28 * k;
    this.panel(x, y, pw, ph, ROLE_COLOR.eng, 0.86);
    const reactorOff = !!(stationById(s, 'reactor') || {}).offline;
    // header: POWER and the reactor strip (filled = routed, hollow = spare)
    const used = POWER.systems.reduce((a, q) => a + (s.power[q] || 0), 0), pips = s.pips || used;
    this.text('POWER', x + 10 * k, y + headH / 2 + 1, fs + 1, ROLE_COLOR.eng, 'left', 700);
    for (let i = 0; i < pips; i++) {
      const dx = x + pw - 10 * k - (pips - i) * 10 * k + 4 * k;
      c.beginPath(); c.arc(dx, y + headH / 2, 3.5 * k, 0, 7);
      if (i < used) { c.fillStyle = ROLE_COLOR.eng; c.fill(); } else { c.strokeStyle = Math.sin(fr.time * 6) > 0 ? '#8dffa8' : ROLE_COLOR.eng; c.lineWidth = 1.5 * k; c.stroke(); }
      if (i >= pips - (s.bonusPips || 0)) { c.beginPath(); c.arc(dx, y + headH / 2, 5 * k, 0, 7); c.strokeStyle = SHIELD; c.lineWidth = 1 * k; c.stroke(); }
    }
    const effect = {
      guns: `+${Math.round(finite(gunsRegen(s)))}/s x${finite(gunsDmgMul(s), 1).toFixed(2)}`,
      engines: `x${finite(thrustMul(s), 1).toFixed(2)} warp +${finite(warpRate(s)).toFixed(1)}`,
      shields: `${Math.round(finite(s.shCap ?? s.maxShield))} +${finite(shieldRegenRate(s)).toFixed(1)}/s`,
      radar: `${(finite(radarRange(s)) / 1000).toFixed(1)}k`,
    };
    const labW = (full ? 82 : 60) * k;
    const spare = used < pips;
    rows.forEach((row, i) => {
      const ry = y + headH + i * lh, mid = ry + lh / 2;
      if (row === cursorRow && !kbShared) {
        c.beginPath(); c.roundRect(x + 4 * k, ry + 1, pw - 8 * k, lh - 2, 5 * k);
        c.fillStyle = 'rgba(255,211,77,0.2)'; c.fill(); c.strokeStyle = ROLE_COLOR.eng; c.lineWidth = 1.5 * k; c.stroke();
      }
      c.globalAlpha = reactorOff && POWER.systems.includes(row) ? 0.4 : 1;
      const label = row === 'repair' && s.burnT > 0 ? 'PUT OUT FIRE' : ROW_LABEL[row] || String(row).toUpperCase();
      this.text(label, x + 12 * k, mid + 0.5, fs - 1, row === 'repair' && s.burnT > 0 ? '#ff8a3d' : '#fff', 'left', 700);
      const bx = x + 12 * k + labW;
      if (POWER.systems.includes(row)) {
        const pipW = (full ? 18 : 13) * k, pipH = lh * 0.5;
        for (let j = 0; j < POWER.maxPer; j++) {
          c.beginPath(); c.roundRect(bx + j * (pipW + 3 * k), mid - pipH / 2, pipW, pipH, 3 * k);
          c.fillStyle = j < (s.power[row] || 0) ? ROLE_COLOR.eng : 'rgba(255,255,255,0.13)'; c.fill();
        }
        if (row === 'radar' && s.radarBonus > 0) { c.beginPath(); c.roundRect(bx - pipW - 4 * k, mid - pipH / 2, pipW, pipH, 3 * k); c.fillStyle = 'rgba(90,200,255,0.6)'; c.fill(); }
        // the donor arrow: the row that gives up the next pip (only when no pip is spare)
        if (!spare && cursorRow) {
          const want = POWER.systems.includes(cursorRow) ? cursorRow : null;
          const donor = want ? powerDonor(s, want) : null;
          if (donor === row) this.text('▼', bx + 4 * (pipW + 3 * k) + 2 * k, mid + 0.5, fs - 1, '#ff9a7a', 'left', 700);
        }
        if (full || pw > 240 * k) this.text(effect[row], bx + 4 * (pipW + 3 * k) + 14 * k, mid + 0.5, full ? 9.5 : 8, '#b9c7ee');
      } else if (row === 'repair') {
        const pick = (s.eng && s.eng.pick) || 'auto';
        const doing = s.ctl && s.ctl.repair;
        this.text(`◄ ${PICK_LABEL[pick] || String(pick).toUpperCase()} ►`, bx, mid + 0.5, fs - 1, '#ffe27a', 'left', 700);
        if (doing) this.text(`fixing ${PICK_LABEL[doing] || doing}`, x + pw - 10 * k, mid + 0.5, fs - 1.5, '#8dffa8', 'right', 700);
        if (cs && cs.rations <= 0) this.text('NO SNACKS', x + pw - 10 * k, mid + 0.5, fs - 1.5, '#ff9a7a', 'right', 700);
      } else if (row === 'cell') {
        const sel = row === cursorRow;
        this.text(`x${cs ? cs.cells : 0}${sel ? '   ► burn' : ''}`, bx, mid + 0.5, fs - 1, '#9ff3ff', 'left', 700);
      }
      c.globalAlpha = 1;
    });
    // station strip: HELM ENGINE REACTOR GUNS HEAVY, integrity, offline, being repaired
    let yy = y + headH + rows.length * lh + 4 * k;
    const ids = STATION_IDS.filter((id) => id !== 'heavy' || techOf(s, 'heavy'));
    const sw = (pw - 20 * k - (ids.length - 1) * 4 * k) / ids.length, sh = stripH - 8 * k;
    ids.forEach((id, i) => {
      const st = stationById(s, id), bx = x + 10 * k + i * (sw + 4 * k);
      if (!st) return;
      const integ = finite(st.integ, 100) / 100, rep = s.ctl && s.ctl.repair === id;
      c.beginPath(); c.roundRect(bx, yy, sw, sh, 4 * k); c.fillStyle = 'rgba(255,255,255,0.08)'; c.fill();
      c.beginPath(); c.roundRect(bx, yy + sh * (1 - integ), sw, sh * integ, 4 * k);
      c.fillStyle = st.offline ? (Math.sin(fr.time * 10) > 0 ? '#ff5a4a' : '#7a1f18') : integ < 0.6 ? '#ffb347' : 'rgba(90,209,255,0.55)'; c.fill();
      if (rep) { c.strokeStyle = '#8dffa8'; c.lineWidth = 2 * k; c.beginPath(); c.roundRect(bx, yy, sw, sh, 4 * k); c.stroke(); }
      this.text(full ? ST_NAME[id] : ST_SHORT[id], bx + sw / 2, yy + sh / 2, full ? 9 : 7.5, st.offline ? '#fff' : '#0a1024', 'center', 700);
    });
    const hf = s.maxHp ? s.hp / s.maxHp : 0;
    yy += stripH - 4 * k;
    // focus switch AFT | EVEN | FORE
    const fw = pw - 20 * k - 70 * k, fh = focusH - 6 * k, segW = fw / 3;
    this.text('FOCUS', x + 10 * k, yy + fh / 2, fs - 1, '#9fdcff', 'left', 700);
    const shareTo = s.shareTarget ?? FOCUS_SHARE[s.focus || 'even'];
    const moving = shareTo != null && s.foreShare != null && !s.oneArc && Math.abs(s.foreShare - shareTo) > 0.02;
    FOCI.forEach((f, i) => {
      const bx = x + 70 * k + i * segW, on = (s.focus || 'even') === f;
      c.beginPath(); c.roundRect(bx + 1 * k, yy, segW - 2 * k, fh, 4 * k);
      if (on) { c.fillStyle = SHIELD; c.fill(); } else { c.strokeStyle = 'rgba(127,139,176,0.8)'; c.lineWidth = 1.2 * k; c.stroke(); }
      this.text(f.toUpperCase(), bx + segW / 2, yy + fh / 2 + 0.5, fs - 1.5, on ? '#0a1024' : '#7f8bb0', 'center', 700);
    });
    if (moving && Math.sin(fr.time * 12) > 0) this.text('»', x + 64 * k, yy + fh / 2, fs, SHIELD, 'right', 700);
    yy += focusH;
    // gadget (only with a defense fitted)
    if (def) {
      const T = TECH[def.id], name = (T && T.gadget && (T.gadget.short || T.gadget.name)) || techName(def.id);
      const g = s.gadget || {}, cd = finite(g.cooldown, 1), ch = finite(g.charge, cd);
      const off = reactorOff && (!T || !T.gadget || T.gadget.id !== 'patchup');
      let frac = cd > 0 ? ch / cd : 1, col = '#a88b2a', wd = `${Math.ceil(Math.max(0, cd - ch))}s`;
      if (off) { wd = 'OFFLINE'; col = '#55607f'; } else if (g.activeT > 0) { frac = g.activeMax ? g.activeT / g.activeMax : 1; col = '#ffffff'; wd = `ACTIVE ${Math.ceil(g.activeT)}s`; } else if (ch >= cd) { frac = 1; col = ROLE_COLOR.eng; wd = 'READY'; }
      const shk = this.shakeT.gadget > 0 ? Math.sin(fr.time * 60) * 3 * k : 0;
      this.text(this.fit(String(name).toUpperCase(), 64 * k, fs - 2), x + 10 * k + shk, yy + gadH / 2 - 2 * k, fs - 2, this.flashT.gadget > 0 ? '#ffffff' : off ? '#ff7a66' : ROLE_COLOR.eng, 'left', 700);
      this.wordBar(x + 76 * k, yy + gadH / 2 - 8 * k, pw - 86 * k, 12 * k, frac, col, wd, off ? '#ff7a66' : null);
      yy += gadH;
    }
    // footer
    this.text(`HULL ${Math.ceil(finite(s.hp))}/${Math.round(finite(s.maxHp))}   CELLS ${cs ? cs.cells : 0}   SNACKS ${cs ? cs.rations : 0}`, x + 10 * k, yy + 6 * k, full ? 10 : 8.5, hf < 0.3 ? '#ff9a7a' : '#b9c7ee', 'left', 600);
    if (full) this.text('Hold repair to fix the pick. Focus: FORE to attack, AFT to flee.', x + 10 * k, yy + 22 * k, 9.5, '#8ea0cc');

    // ship diagram for the dedicated engineer: the stations, the arcs
    if (full) {
      const dy = y + ph + 10 * k, dh = R.y + R.h - dy - 26 * k;
      if (dh > 70 * k) {
        this.panel(x, dy, pw, dh, ROLE_COLOR.eng, 0.6);
        const sc = Math.min((pw - 40 * k) / (s.radius * 2.6), (dh - 26 * k) / (s.radius * 1.7));
        const cx = x + pw / 2, cy = dy + dh / 2 + 4 * k;
        const A = arcs(s), big = arcScale(s);
        for (const [a0, val, on] of [[0, A.fore, s.focus === 'fore'], [Math.PI, A.aft, s.focus === 'aft']]) {
          c.beginPath(); c.ellipse(cx, cy, s.radius * 1.45 * sc, s.radius * 0.95 * sc, 0, a0 - 1.2, a0 + 1.2);
          c.strokeStyle = val > 0.5 ? `rgba(90,200,255,${0.25 + 0.75 * Math.min(1, val / big)})` : '#ff9a7a'; c.lineWidth = (on ? 6 : 3) * k;
          c.setLineDash(val > 0.5 ? [] : [4 * k, 5 * k]); c.stroke(); c.setLineDash([]);
        }
        c.beginPath(); c.ellipse(cx, cy, s.radius * 1.2 * sc, s.radius * 0.7 * sc, 0, 0, 7);
        c.fillStyle = 'rgba(255,211,77,0.07)'; c.fill(); c.strokeStyle = 'rgba(255,211,77,0.5)'; c.lineWidth = 1.5 * k; c.stroke();
        this.text('FRONT', cx + s.radius * 1.2 * sc, cy - 12 * k, 8, '#8ea0cc', 'center');
        const pick = s.eng && s.eng.pick;
        for (const st of s.stations || []) {
          const id = stId(st);
          if (id === 'heavy' && !techOf(s, 'heavy')) continue;
          const px = cx + st.lx * sc, py = cy + st.ly * sc;
          const col = st.offline ? (Math.sin(fr.time * 10) > 0 ? '#ff5a4a' : '#7a1f18') : st.integ < 60 ? '#ffb347' : '#5ad1ff';
          const sel = pick === id || (s.ctl && s.ctl.repair === id);
          c.beginPath(); c.arc(px, py, (sel ? 9 : 6.5) * k, 0, 7); c.fillStyle = col; c.fill();
          if (sel) { c.strokeStyle = '#fff'; c.lineWidth = 2 * k; c.stroke(); this.outlined(ST_NAME[id] || id, px, py - 16 * k, 9.5, '#fff'); }
        }
      }
    }
  }
}
