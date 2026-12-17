// 2D overlay: per-station HUDs, radar, markers, messages. Drawn on a canvas above the WebGL view.
import { FACTIONS, WEAPONS, POWER, SUN, WORLD_R } from '../sim/data.js';
import { radarRange, gunsRegen, gunsDmgMul, engineMul, shieldRegen, warpRate, predictPath } from '../sim/world.js';
import { engRows, SUB_LABEL } from '../sim/crew.js';
import { questPoint, repTier, rationCap, cellCap, canHail, warpBlocked } from '../sim/campaign.js';
import { localToWorld } from '../sim/util.js';
import { hintsFor } from '../input.js';

export const FONT = '"Arial Rounded MT Bold","Nunito","Varela Round",ui-rounded,"Trebuchet MS",system-ui,sans-serif';
export const ROLE_COLOR = { helm: '#5ad1ff', weapons: '#ff7a66', eng: '#ffd34d' };
export const ROLE_NAME = { helm: 'HELM', weapons: 'WEAPONS', eng: 'ENGINEERING' };
const TONE = { info: '#cfe3ff', warn: '#ff9a7a', good: '#8dffa8', quest: '#ffe27a' };
const SHIELD_COL = { E: '#5ac8ff', K: '#ffa94d' };
const TEAM_COL = { E: '#ff5a4a', P: '#7dff8a', N: '#aab3c5' };

export class Hud {
  constructor(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.msgs = []; this.texts = [];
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
  }

  // ---- primitives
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
    const f = Math.max(0, Math.min(1, frac));
    if (f > 0.01) { c.beginPath(); c.roundRect(x, y, Math.max(h, w * f), h, h / 2); c.fillStyle = color; c.fill(); }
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

  say(text, tone = 'info', role = 'all') {
    if (this.msgs.some((m) => m.text === text && m.t < 2)) return;
    this.msgs.push({ text, tone, role, t: 0 });
    if (this.msgs.length > 12) this.msgs.shift();
  }
  floatText(x, y, str, color) { this.texts.push({ x, y, str, color, t: 0 }); }

  update(dt) {
    for (const m of this.msgs) m.t += dt;
    this.msgs = this.msgs.filter((m) => m.t < 5.5);
    for (const t of this.texts) t.t += dt;
    this.texts = this.texts.filter((t) => t.t < 1.6);
  }

  // ------------------------------------------------------------ frame

  drawGame(fr) {
    const { w, players, scene } = fr;
    this.fr = fr;
    const s = w.player;
    this.path = null;
    for (const pl of players) this.drawPlayer(pl, w, s, scene, fr);
    this.topBar(w, fr);
    this.messages(players, fr);
    // dividers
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

  topBar(w, fr) {
    const c = this.ctx, k = this.k, cs = w.c, H = fr.topH;
    c.fillStyle = 'rgba(6,9,24,0.92)'; c.fillRect(0, 0, this.W, H);
    c.fillStyle = 'rgba(120,150,255,0.35)'; c.fillRect(0, H - 1, this.W, 1);
    const y = H / 2;
    let x = 14 * k;
    const chip = (label, val, col) => { this.text(label, x, y, 11, '#8ea0cc'); x += c.measureText(label).width + 5 * k; this.text(val, x, y, 14, col, 'left', 700); x += c.measureText(val).width + 16 * k; };
    chip('GOLD', String(cs.gold), '#ffd34d');
    chip('RATIONS', `${cs.rations}/${rationCap(cs)}`, cs.rations ? '#fff' : '#ff7a66');
    chip('CELLS', `${cs.cells}/${cellCap(cs)}`, '#9ff3ff');
    // reputation chips on the right
    let rx = this.W - 12 * k;
    for (const f of ['pirates', 'fantasy', 'plush', 'men']) {
      const r = cs.rep[f], F = FACTIONS[f];
      const label = `${F.short} ${r > 0 ? '+' : ''}${Math.round(r)}`;
      c.font = `700 ${Math.round(11 * k)}px ${FONT}`;
      const tw = c.measureText(label).width + 16 * k;
      rx -= tw;
      c.beginPath(); c.roundRect(rx, y - 9 * k, tw - 5 * k, 18 * k, 9 * k);
      c.fillStyle = F.dark; c.fill();
      if (repTier(r) === 'HOSTILE') { c.strokeStyle = '#ff5a4a'; c.lineWidth = 1.5 * k; c.stroke(); }
      if (repTier(r) === 'ALLIED') { c.strokeStyle = '#ffe27a'; c.lineWidth = 1.5 * k; c.stroke(); }
      this.text(label, rx + (tw - 5 * k) / 2, y + 0.5, 11, '#fff', 'center', 700);
    }
    // mission line in the middle
    const q = cs.quest;
    let goal = 'No mission. Hail a planet to find work.';
    if (q) {
      goal = q.goal;
      if (q.type === 'recon') goal += `  (${q.beacons.filter((b) => b.done).length}/3)`;
      else if (q.state === 'active' && q.left) goal += `  (${q.left} left)`;
    }
    const mid = (x + rx) / 2, maxW = rx - x - 20 * k;
    c.font = `700 ${Math.round(13 * k)}px ${FONT}`;
    let g = goal;
    while (c.measureText(g).width > maxW && g.length > 8) g = g.slice(0, -2);
    if (g !== goal) g += '…';
    this.text(g, mid, y, 13, q ? '#ffe27a' : '#8ea0cc', 'center', 700);
  }

  messages(players, fr) {
    const k = this.k, c = this.ctx;
    const stacks = new Map();
    for (const m of this.msgs) {
      let cx = this.W / 2, top = fr.topH + (players.length > 1 ? 150 : 12) * k, maxW = this.W * 0.8;
      if (m.role !== 'all') {
        const pl = players.find((p) => p.roles.includes(m.role));
        if (pl) { cx = pl.rect.x + pl.rect.w / 2; maxW = pl.rect.w * 0.92; top = pl.rect.y + 12 * k + (players.length > 1 ? 0 : 0); }
      }
      const key = Math.round(cx);
      const n = stacks.get(key) || 0;
      if (n >= 3) continue;
      stacks.set(key, n + 1);
      const a = m.t < 0.2 ? m.t / 0.2 : m.t > 4.8 ? Math.max(0, (5.5 - m.t) / 0.7) : 1;
      c.globalAlpha = a;
      c.font = `700 ${Math.round(14 * k)}px ${FONT}`;
      let str = m.text;
      while (c.measureText(str).width > maxW - 24 * k && str.length > 10) str = str.slice(0, -2);
      if (str !== m.text) str += '…';
      const tw = c.measureText(str).width + 24 * k;
      const y = top + n * 30 * k + 26 * k * (m.role === 'all' ? 0 : 3.1);
      c.beginPath(); c.roundRect(cx - tw / 2, y, tw, 25 * k, 12 * k); c.fillStyle = 'rgba(8,12,30,0.94)'; c.fill();
      c.strokeStyle = TONE[m.tone] || '#fff'; c.lineWidth = 1.2 * k; c.stroke();
      this.text(str, cx, y + 13 * k, 14, TONE[m.tone] || '#fff', 'center', 700);
      c.globalAlpha = 1;
    }
  }

  // ------------------------------------------------------------ one player's column

  drawPlayer(pl, w, s, scene, fr) {
    const c = this.ctx, k = this.k, R = pl.rect, V = pl.view;
    const helm = pl.roles.includes('helm'), guns = pl.roles.includes('weapons'), eng = pl.roles.includes('eng');
    const engOnly = eng && !helm && !guns;
    c.save();
    c.beginPath(); c.rect(V.x, V.y, V.w, V.h); c.clip();
    if (!engOnly) this.overlays(pl, w, s, scene, fr, helm, guns);
    c.restore();
    c.save();
    c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip();

    // role tag + status (top-left)
    const px = R.x + 10 * k, py = R.y + 10 * k;
    const tag = pl.roles.map((r) => ROLE_NAME[r]).join(' + ');
    const col = ROLE_COLOR[pl.roles[0]];
    this.panel(px, py, 190 * k, 62 * k, col);
    this.text(`P${pl.idx + 1}  ${pl.roles.length === 3 ? 'CAPTAIN (ALL STATIONS)' : tag}`, px + 9 * k, py + 12 * k, 10.5, col, 'left', 700);
    this.text('HULL', px + 9 * k, py + 30 * k, 10, '#8ea0cc');
    const hf = s.hp / s.maxHp;
    this.bar(px + 52 * k, py + 25 * k, 128 * k, 10 * k, hf, hf < 0.3 ? (Math.sin(fr.time * 10) > 0 ? '#ff5a4a' : '#ff9a7a') : '#7dff8a');
    this.text('SHIELD', px + 9 * k, py + 47 * k, 10, '#8ea0cc');
    this.bar(px + 52 * k, py + 42 * k, 128 * k, 10 * k, s.shield / Math.max(1, s.maxShield), SHIELD_COL[s.shieldMode]);
    this.text(s.shieldMode === 'E' ? 'ENERGY' : 'KINETIC', px + 116 * k, py + 47.5 * k, 8.5, '#0a1024', 'center', 700);

    this.radar(R.x + R.w - 74 * k, R.y + 76 * k, 62 * k, w, s, fr);

    if (helm) this.helmPanel(pl, w, s, fr, guns);
    if (guns) this.weaponBar(pl, w, s, fr);
    if (eng) this.engPanel(pl, w, s, fr, engOnly);

    // station offline banners
    const off = (kind) => s.stations.find((q) => q.kind === kind).offline;
    const banners = [];
    if (helm && off('helm')) banners.push('HELM OFFLINE: cannot steer!');
    if (helm && off('engine')) banners.push('ENGINE OFFLINE: no thrust!');
    if (guns && s.stations[3 + s.ctl.slot]?.offline) banners.push('WEAPON STATION OFFLINE: switch weapons!');
    if (eng && off('reactor')) banners.push('REACTOR OFFLINE: power locked!');
    if (s.alive && banners.length && Math.sin(fr.time * 9) > -0.4) {
      banners.forEach((b, i) => this.outlined(b, V.x + V.w / 2, V.y + V.h * 0.3 + i * 26 * k, 17, '#ff7a66'));
    }
    if (helm && s.alive) {
      if (s.sunWarn) this.outlined('TOO HOT! Fly away from the sun!', V.x + V.w / 2, V.y + V.h * 0.22, 18, '#ffb347');
      if (s.edgeWarn) this.outlined('Edge of the galaxia. Turn back!', V.x + V.w / 2, V.y + V.h * 0.22, 18, '#cfe3ff');
    }
    // control hints
    if (fr.showHints) {
      const hints = hintsFor(pl).join('   ·   ');
      c.globalAlpha = 0.75;
      c.fillStyle = 'rgba(6,9,24,0.7)'; c.fillRect(R.x, R.y + R.h - 20 * k, R.w, 20 * k);
      c.font = `600 ${Math.round(10.5 * k)}px ${FONT}`;
      let h = hints;
      while (c.measureText(h).width > R.w - 16 * k && h.length > 10) h = h.slice(0, -2);
      this.text(h, R.x + R.w / 2, R.y + R.h - 10 * k, 10.5, '#b9c7ee', 'center');
      c.globalAlpha = 1;
    }
    c.restore();
  }

  // ------------------------------------------------------------ world-anchored overlays

  groundCircle(scene, V, x, y, r, color, width = 1.5, dash = null, alpha = 1, frac = 1) {
    const c = this.ctx, o = {};
    c.beginPath();
    const n = 48;
    let started = false;
    for (let i = 0; i <= n * frac; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      scene.project(V, x + Math.cos(a) * r, y + Math.sin(a) * r, 0, o);
      if (!o.ok) { started = false; continue; }
      if (started) c.lineTo(o.x, o.y); else { c.moveTo(o.x, o.y); started = true; }
    }
    c.globalAlpha = alpha; c.strokeStyle = color; c.lineWidth = width * this.k;
    c.setLineDash(dash ? dash.map((d) => d * this.k) : []);
    c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
  }

  edgeArrow(V, sx, sy, wx, wy, color, label, size = 1) {
    // points from the ship toward a world position that is off-screen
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

  overlays(pl, w, s, scene, fr, helm, guns) {
    const c = this.ctx, k = this.k, V = pl.view;
    const o = {}, o2 = {};
    const inView = (p) => p.ok && p.x > V.x - 20 && p.x < V.x + V.w + 20 && p.y > V.y - 20 && p.y < V.y + V.h + 20;
    const dfmt = (d) => (d >= 1000 ? (d / 1000).toFixed(1) + 'k' : String(Math.round(d / 10) * 10));
    const dTo = (x, y) => Math.hypot(x - s.x, y - s.y);

    // planets
    for (const p of w.planets) {
      scene.project(V, p.x, p.y + p.radius * 0.95, 0, o);
      const F = FACTIONS[p.faction];
      if (inView(o)) {
        this.outlined(p.name, o.x, o.y + 14 * k, 14, '#fff');
        this.outlined(`${F.short} · ${repTier(w.c.rep[p.faction])}`, o.x, o.y + 31 * k, 10, F.color);
      }
      if (w.nearPlanet === p) this.groundCircle(scene, V, p.x, p.y, p.radius + 520, F.color, 1.5, [6, 8], 0.5);
    }
    // sun danger ring + world edge
    if (Math.hypot(s.x, s.y) < SUN.heatR + 1500) this.groundCircle(scene, V, 0, 0, SUN.heatR, '#ff8a3d', 2, [10, 8], 0.6);
    if (Math.hypot(s.x, s.y) > WORLD_R - 2500) this.groundCircle(scene, V, 0, 0, WORLD_R, '#8ea0ff', 2, [14, 10], 0.5);

    // quest markers
    const q = w.c.quest;
    if (q) {
      const pt = questPoint(w, q);
      if (q.type === 'recon') {
        const a = w.planets.find((p) => p.id === q.anchor);
        q.beacons.forEach((b, i) => {
          const bx = a.x + b.ox, by = a.y + b.oy;
          this.groundCircle(scene, V, bx, by, 330, b.done ? '#7dff8a' : '#9ff3ff', 2, b.done ? null : [8, 6], b.done ? 0.35 : 0.9);
          if (!b.done && b.prog > 0) this.groundCircle(scene, V, bx, by, 300, '#ffe27a', 5, null, 1, b.prog);
          scene.project(V, bx, by, 0, o);
          if (inView(o)) this.outlined(b.done ? 'SCANNED' : `LISTENING POST ${i + 1}`, o.x, o.y, 11, b.done ? '#7dff8a' : '#9ff3ff');
        });
        if (q.scanning) this.outlined('SCANNING...', V.x + V.w / 2, V.y + V.h * 0.36, 16, '#ffe27a');
      } else if (q.state === 'travel' && q.type !== 'delivery') {
        const pulse = 1 + Math.sin(fr.time * 4) * 0.12;
        this.groundCircle(scene, V, pt.x, pt.y, 150 * pulse, '#ffe27a', 2.5);
        scene.project(V, pt.x, pt.y, 0, o);
        if (inView(o)) this.outlined('MISSION', o.x, o.y, 12, '#ffe27a');
      } else if (q.type === 'delivery') {
        this.groundCircle(scene, V, pt.x, pt.y, pt.radius + 300, '#ffe27a', 2.5, [10, 8]);
      }
      scene.project(V, pt.x, pt.y, 0, o);
      const d = dTo(pt.x, pt.y);
      if (!inView(o) || d > 2500) { if (!inView(o)) this.edgeArrow(V, s.x, s.y, pt.x, pt.y, '#ffe27a', `MISSION ${dfmt(d)}`, 1.25); }
    }
    // nearest planets (helm navigation aid)
    if (helm) {
      const near = [...w.planets].sort((a, b) => dTo(a.x, a.y) - dTo(b.x, b.y)).slice(0, 3);
      for (const p of near) {
        scene.project(V, p.x, p.y, 0, o);
        if (!inView(o)) this.edgeArrow(V, s.x, s.y, p.x, p.y, FACTIONS[p.faction].color, `${p.name} ${dfmt(dTo(p.x, p.y))}`, 0.85);
      }
    }

    // ships
    const rr = radarRange(s);
    for (const sh of w.ships) {
      if (!sh.alive || sh === s) continue;
      scene.project(V, sh.x, sh.y, 0, o);
      const d = dTo(sh.x, sh.y);
      if (!inView(o)) {
        if (sh.team === 'E' && d < rr) this.edgeArrow(V, s.x, s.y, sh.x, sh.y, '#ff5a4a', sh.boss ? 'BOSS' : null, sh.boss ? 1.1 : 0.7);
        else if (sh.tag === 'obj' && d < rr * 1.5) this.edgeArrow(V, s.x, s.y, sh.x, sh.y, '#ff9a7a', 'TARGET', 0.9);
        continue;
      }
      scene.project(V, sh.x, sh.y - sh.radius, 14, o2);
      const bw = Math.max(34, sh.radius * 1.1) * k, by = o2.y - 14 * k;
      if (sh.team === 'E') {
        this.bar(o.x - bw / 2, by, bw, 4.5 * k, sh.hp / sh.maxHp, '#ff5a4a', 'rgba(0,0,0,0.5)');
        if (sh.maxShield > 0) this.bar(o.x - bw / 2, by - 6 * k, bw, 3.5 * k, sh.shield / sh.maxShield, SHIELD_COL[sh.shieldMode], 'rgba(0,0,0,0.5)');
        if (sh.boss || sh.tag === 'obj') this.outlined(sh.name, o.x, by - 16 * k, 11, '#ffb3a6');
        if (sh.stun > 0) this.outlined('???', o.x, by - 16 * k, 13, '#fff27a');
      } else if (sh.team === 'P') {
        this.outlined('ALLY', o.x, by, 9.5, '#7dff8a');
        this.bar(o.x - bw / 2, by + 7 * k, bw, 3.5 * k, sh.hp / sh.maxHp, '#7dff8a', 'rgba(0,0,0,0.5)');
      } else if (d < 1400) {
        this.outlined(FACTIONS[sh.faction]?.short || '', o.x, by, 9.5, '#aab3c5');
      }
    }

    if (!s.alive) return;
    this.groundCircle(scene, V, s.x, s.y, s.radius * 1.7, '#ffffff', 1.5, [4, 6], 0.4); // "you are here"
    scene.project(V, s.x, s.y, 0, o);
    const sx = o.x, sy = o.y;

    // helm: coasting trajectory ("direction determined")
    if (helm) {
      if (!this.path) {
        const secs = 6 + 5 * s.power.radar;
        this.path = predictPath(w, s, secs, 50 + 20 * s.power.radar);
      }
      const pts = this.path.pts;
      c.beginPath(); c.moveTo(sx, sy);
      let last = null;
      for (let i = 0; i < pts.length; i += 2) { scene.project(V, pts[i].x, pts[i].y, 0, o2); if (o2.ok) { c.lineTo(o2.x, o2.y); last = { x: o2.x, y: o2.y }; } }
      c.setLineDash([7 * k, 7 * k]); c.lineDashOffset = -fr.time * 30;
      c.strokeStyle = this.path.hit ? '#ff9a7a' : 'rgba(150,225,255,0.85)'; c.lineWidth = 2 * k; c.stroke(); c.setLineDash([]);
      if (last && this.path.hit) this.outlined(this.path.hit.kind === 'sun' ? 'SUN!' : 'IMPACT', last.x, last.y - 12 * k, 11, '#ff9a7a');
      // commanded heading
      if (s.ctl.heading != null) {
        const a = s.ctl.heading, r1 = (s.radius + 26), r2 = (s.radius + 44);
        scene.project(V, s.x + Math.cos(a) * r1, s.y + Math.sin(a) * r1, 0, o); scene.project(V, s.x + Math.cos(a) * r2, s.y + Math.sin(a) * r2, 0, o2);
        c.beginPath(); c.moveTo(o.x, o.y); c.lineTo(o2.x, o2.y); c.strokeStyle = ROLE_COLOR.helm; c.lineWidth = 3 * k; c.stroke();
      }
      if (canHail(w)) {
        const p = w.nearPlanet;
        const key = pl.device.type === 'pad' ? 'A' : pl.device.type === 'kb1' ? 'F' : 'Enter';
        const yy = V.y + V.h * 0.7;
        this.outlined(`Press ${key} to hail ${p.name}`, V.x + V.w / 2, yy, 17, '#fff');
      } else if (w.nearPlanet && w.hostilesNear) this.outlined("Can't dock: enemies near", V.x + V.w / 2, V.y + V.h * 0.7, 14, '#ff9a7a');
    }

    // weapons: aim line, reticle, lock
    if (guns) {
      const slot = s.slots[s.ctl.slot];
      const wd = slot && WEAPONS[slot.weapon];
      const range = wd ? wd.range || (wd.kind === 'ram' ? 260 : 300) : 300;
      const a = s.rawAim ?? s.a;
      const lock = w.lock;
      scene.project(V, s.x + Math.cos(a) * (s.radius + 20), s.y + Math.sin(a) * (s.radius + 20), 0, o);
      scene.project(V, s.x + Math.cos(a) * range, s.y + Math.sin(a) * range, 0, o2);
      c.beginPath(); c.moveTo(o.x, o.y); c.lineTo(o2.x, o2.y);
      c.setLineDash([3 * k, 9 * k]); c.strokeStyle = 'rgba(255,140,120,0.55)'; c.lineWidth = 1.5 * k; c.stroke(); c.setLineDash([]);
      if (!lock) {
        c.beginPath(); c.arc(o2.x, o2.y, 10 * k, 0, 7); c.moveTo(o2.x - 15 * k, o2.y); c.lineTo(o2.x + 15 * k, o2.y); c.moveTo(o2.x, o2.y - 15 * k); c.lineTo(o2.x, o2.y + 15 * k);
        c.strokeStyle = ROLE_COLOR.weapons; c.lineWidth = 2 * k; c.stroke();
      } else {
        scene.project(V, lock.x, lock.y, 0, o);
        scene.project(V, lock.x + lock.radius, lock.y, 0, o2);
        const r = Math.max(16 * k, Math.abs(o2.x - o.x) * 1.25);
        const inR = Math.hypot(lock.x - s.x, lock.y - s.y) < range;
        const colr = inR ? '#ffe27a' : '#ff9a7a';
        c.strokeStyle = colr; c.lineWidth = 2.5 * k;
        const rot = fr.time * 1.5;
        for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(o.x, o.y, r, rot + i * Math.PI / 2 + 0.25, rot + (i + 1) * Math.PI / 2 - 0.25); c.stroke(); }
        if (!inR) this.outlined('OUT OF RANGE', o.x, o.y + r + 12 * k, 10, '#ff9a7a');
        // weak points (stations)
        const showAll = s.power.radar >= 2;
        for (const st of lock.stations) {
          const sel = s.ctl.sub === st.kind;
          if (!sel && !showAll) continue;
          const p = localToWorld(lock, st.lx, st.ly);
          scene.project(V, p.x, p.y, 6, o2);
          c.beginPath(); c.moveTo(o2.x, o2.y - 5 * k); c.lineTo(o2.x + 5 * k, o2.y); c.lineTo(o2.x, o2.y + 5 * k); c.lineTo(o2.x - 5 * k, o2.y); c.closePath();
          c.fillStyle = st.offline ? '#555e7a' : sel ? '#ffe27a' : 'rgba(255,255,255,0.55)'; c.fill();
          if (sel) { c.strokeStyle = '#fff'; c.lineWidth = 1.5 * k; c.stroke(); }
        }
        const offl = lock.stations.filter((q) => q.offline).map((q) => q.kind.toUpperCase());
        this.outlined(`AIM: ${SUB_LABEL[s.ctl.sub]}`, o.x, o.y - r - 26 * k, 10.5, '#ffe27a');
        if (offl.length) this.outlined(`${[...new Set(offl)].join(' + ')} DOWN`, o.x, o.y + r + 24 * k, 10, '#9ff3ff');
      }
    }

    // floating texts
    for (const t of this.texts) {
      scene.project(V, t.x, t.y, 20 + t.t * 40, o);
      if (!inView(o)) continue;
      c.globalAlpha = Math.min(1, (1.6 - t.t) * 2);
      this.outlined(t.str, o.x, o.y, 14, t.color);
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
    // sweep
    const sw = fr.time * 2.2;
    const g = c.createConicGradient(sw, cx, cy);
    g.addColorStop(0, 'rgba(90,209,255,0)'); g.addColorStop(0.92, 'rgba(90,209,255,0)'); g.addColorStop(1, 'rgba(90,209,255,0.3)');
    c.fillStyle = g; c.fillRect(cx - r, cy - r, r * 2, r * 2);
    const sc = r / range;
    const dot = (x, y, col, size, clampEdge) => {
      let dx = (x - s.x) * sc, dy = (y - s.y) * sc;
      const d = Math.hypot(dx, dy);
      if (d > r - 3) { if (!clampEdge) return; dx *= (r - 4) / d; dy *= (r - 4) / d; }
      c.beginPath(); c.arc(cx + dx, cy + dy, size * k, 0, 7); c.fillStyle = col; c.fill();
    };
    dot(0, 0, '#ffd84a', 5, true);
    for (const p of w.planets) dot(p.x, p.y, FACTIONS[p.faction].color, Math.hypot(p.x - s.x, p.y - s.y) < range ? 4.5 : 2.5, true);
    for (const a of w.asteroids) dot(a.x, a.y, '#6f6a78', 1.5, false);
    for (const sh of w.ships) if (sh.alive && sh !== s) dot(sh.x, sh.y, TEAM_COL[sh.team], sh.boss ? 4 : 2.6, false);
    for (const m of w.missiles) if (m.team === 'E') dot(m.x, m.y, '#ffb02e', 1.6, false);
    const q = w.c.quest;
    if (q) {
      const pt = questPoint(w, q);
      let dx = (pt.x - s.x) * sc, dy = (pt.y - s.y) * sc;
      const d = Math.hypot(dx, dy);
      if (d > r - 6) { dx *= (r - 6) / d; dy *= (r - 6) / d; }
      c.save(); c.translate(cx + dx, cy + dy); c.rotate(fr.time * 2);
      c.fillStyle = '#ffe27a'; c.fillRect(-3.5 * k, -3.5 * k, 7 * k, 7 * k); c.restore();
    }
    // you
    c.save(); c.translate(cx, cy); c.rotate(s.a);
    c.beginPath(); c.moveTo(6 * k, 0); c.lineTo(-4 * k, -4 * k); c.lineTo(-4 * k, 4 * k); c.closePath(); c.fillStyle = '#fff'; c.fill(); c.restore();
    if (s.power.radar === 0) {
      c.fillStyle = 'rgba(160,190,255,0.16)';
      for (let i = 0; i < 60; i++) c.fillRect(cx - r + Math.random() * r * 2, cy - r + Math.random() * r * 2, 3 * k, 1.5 * k);
    }
    c.restore();
    c.beginPath(); c.arc(cx, cy, r, 0, 7); c.strokeStyle = 'rgba(90,209,255,0.7)'; c.lineWidth = 1.5 * k; c.stroke();
    this.text(s.power.radar === 0 ? 'RADAR LOW' : `RADAR ${(range / 1000).toFixed(1)}k`, cx, cy + r + 9 * k, 9, s.power.radar === 0 ? '#ff9a7a' : '#8ea0cc', 'center');
  }

  helmPanel(pl, w, s, fr, combined) {
    const k = this.k, R = pl.rect, V = pl.view;
    const pw = 168 * k, ph = 70 * k;
    const x = R.x + 10 * k, y = V.y + V.h - ph - 28 * k;
    this.panel(x, y, pw, ph, ROLE_COLOR.helm);
    const sp = Math.hypot(s.vx, s.vy);
    this.text('SPEED', x + 9 * k, y + 14 * k, 10, '#8ea0cc');
    this.text(String(Math.round(sp)), x + pw - 9 * k, y + 14 * k, 15, '#fff', 'right', 700);
    this.bar(x + 9 * k, y + 25 * k, pw - 18 * k, 7 * k, sp / (s.vmax * (0.7 + 0.3 * engineMul(s))), ROLE_COLOR.helm);
    const blocked = warpBlocked(w);
    this.text('WARP', x + 9 * k, y + 45 * k, 10, '#8ea0cc');
    this.bar(x + 48 * k, y + 40.5 * k, pw - 57 * k, 9 * k, s.warp / 100, s.warp >= 100 ? '#b28dff' : '#6a55b0');
    const key = pl.device.type === 'pad' ? 'Y' : pl.device.type === 'kb1' ? 'M' : ',';
    this.text(blocked ? blocked : `READY: press ${key} for warp map`, x + 9 * k, y + 60 * k, 9.5, blocked ? '#8ea0cc' : '#d8c8ff');
  }

  weaponBar(pl, w, s, fr) {
    const c = this.ctx, k = this.k, R = pl.rect, V = pl.view;
    const n = s.slots.length;
    const bw = Math.min(74 * k, (R.w - 20 * k) / n - 4 * k), bh = 44 * k;
    const total = n * (bw + 4 * k) - 4 * k;
    const helm = pl.roles.includes('helm');
    let x0 = R.x + R.w / 2 - total / 2;
    if (helm && x0 < R.x + 186 * k) x0 = Math.min(R.x + 186 * k, R.x + R.w - total - 10 * k);
    const y = V.y + V.h - bh - 28 * k;
    // energy
    this.bar(x0, y - 13 * k, total, 7 * k, s.energy / 100, '#ffe27a');
    this.text(`GUN ENERGY  +${gunsRegen(s)}/s   DMG x${gunsDmgMul(s).toFixed(2)}`, x0, y - 23 * k, 9, '#b9c7ee');
    s.slots.forEach((sl, i) => {
      const x = x0 + i * (bw + 4 * k);
      const wd = WEAPONS[sl.weapon];
      const sel = i === s.ctl.slot;
      const off = s.stations[3 + i].offline;
      c.beginPath(); c.roundRect(x, y - (sel ? 4 * k : 0), bw, bh, 7 * k);
      c.fillStyle = sel ? 'rgba(90,30,24,0.92)' : 'rgba(10,15,36,0.8)'; c.fill();
      c.lineWidth = (sel ? 2.5 : 1.2) * k; c.strokeStyle = off ? '#666f8c' : sel ? '#ffe27a' : wd ? wd.color : '#39415e'; c.stroke();
      const yy = y - (sel ? 4 * k : 0);
      this.text(String(i + 1), x + 6 * k, yy + 10 * k, 9, '#8ea0cc');
      if (!wd) { this.text('empty', x + bw / 2, yy + bh / 2 + 3 * k, 10, '#55607f', 'center'); return; }
      this.text(wd.short, x + bw / 2, yy + 20 * k, Math.min(11.5, (bw / k) / 6.3), off ? '#666f8c' : '#fff', 'center', 700);
      let sub = '';
      if (wd.ammo) sub = `x${s.ammo[wd.ammo]}`;
      else if (wd.kind === 'beam') sub = 'beam';
      else if (wd.kind === 'ram') sub = 'boost';
      else sub = wd.type === 'E' ? 'energy' : 'kinetic';
      this.text(off ? 'OFFLINE' : sub, x + bw / 2, yy + 34 * k, 9, off ? '#ff7a66' : wd.ammo && s.ammo[wd.ammo] === 0 ? '#ff7a66' : '#b9c7ee', 'center');
      if (sl.cd > 0.05 && (wd.cooldown || wd.kind === 'missile')) {
        const f = Math.min(1, sl.cd / (wd.cooldown || 1 / wd.rate));
        c.fillStyle = 'rgba(0,0,0,0.55)'; c.beginPath(); c.roundRect(x, yy + bh * (1 - f), bw, bh * f, 7 * k); c.fill();
      }
    });
    if (w.lock) {
      const L = w.lock;
      const tx = x0 + total / 2, ty = y - 36 * k;
      this.outlined(`${L.name}   shield: ${L.shieldMode === 'E' ? 'ENERGY' : 'KINETIC'}`, tx, ty, 10.5, SHIELD_COL[L.shieldMode]);
    }
  }

  engPanel(pl, w, s, fr, full) {
    const c = this.ctx, k = this.k, R = pl.rect, V = pl.view;
    const rows = engRows(s);
    const sel = s.eng ? s.eng.row : 0;
    const cs = w.c;
    const lh = (full ? 22 : 17) * k;
    const pw = full ? R.w - 20 * k : 236 * k;
    const headH = (full ? 28 : 22) * k, footH = (full ? 62 : 40) * k;
    const ph = headH + rows.length * lh + footH;
    const x = full ? R.x + 10 * k : R.x + R.w - pw - 10 * k;
    const y = full ? V.y + V.h + 8 * k : V.y + V.h - ph - 28 * k;
    this.panel(x, y, pw, ph, ROLE_COLOR.eng, 0.86);
    const used = POWER.systems.reduce((a, q) => a + s.power[q], 0);
    const fs = full ? 12.5 : 10;
    this.text('POWER', x + 10 * k, y + headH / 2 + 1, fs, ROLE_COLOR.eng, 'left', 700);
    this.text(`spare ${s.pips - used} / ${s.pips}`, x + pw - 10 * k, y + headH / 2 + 1, fs - 1.5, s.pips - used > 0 ? '#8dffa8' : '#8ea0cc', 'right');
    const effect = {
      guns: `+${gunsRegen(s)}/s  x${gunsDmgMul(s).toFixed(2)} dmg`,
      engines: `x${engineMul(s).toFixed(2)} thrust  warp +${warpRate(s)}`,
      shields: `${Math.round(s.maxShield)} max  +${shieldRegen(s)}/s`,
      radar: `${(radarRange(s) / 1000).toFixed(1)}k range`,
    };
    const labW = (full ? 78 : 62) * k;
    rows.forEach((row, i) => {
      const ry = y + headH + i * lh;
      const mid = ry + lh / 2;
      if (i === sel) {
        c.beginPath(); c.roundRect(x + 4 * k, ry + 1, pw - 8 * k, lh - 2, 5 * k);
        c.fillStyle = 'rgba(255,211,77,0.2)'; c.fill(); c.strokeStyle = ROLE_COLOR.eng; c.lineWidth = 1.5 * k; c.stroke();
      }
      if (i === 4) { c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(x + 8 * k, ry - 0.5, pw - 16 * k, 1); }
      this.text(row.label, x + 12 * k, mid + 0.5, fs - 1, '#fff', 'left', 700);
      const bx = x + 12 * k + labW;
      if (row.type === 'power') {
        const pipW = (full ? 20 : 15) * k, pipH = lh * 0.52;
        for (let j = 0; j < POWER.maxPer; j++) {
          c.beginPath(); c.roundRect(bx + j * (pipW + 3 * k), mid - pipH / 2, pipW, pipH, 3 * k);
          c.fillStyle = j < s.power[row.sys] ? ROLE_COLOR.eng : 'rgba(255,255,255,0.13)'; c.fill();
        }
        if (full || pw > 220 * k) this.text(effect[row.sys], bx + 4 * (pipW + 3 * k) + 6 * k, mid + 0.5, full ? 9.5 : 8, '#b9c7ee');
      } else {
        const bwid = pw - labW - (full ? 110 : 84) * k;
        let frac, col, note = '';
        if (row.type === 'hull') { frac = s.hp / s.maxHp; col = frac < 0.3 ? '#ff5a4a' : '#7dff8a'; note = `${Math.ceil(s.hp)}/${s.maxHp}`; } else {
          frac = row.st.integ / 100; col = row.st.offline ? '#ff5a4a' : frac < 0.6 ? '#ffb347' : '#5ad1ff';
          note = row.st.offline ? 'OFFLINE' : frac < 1 ? `${Math.round(frac * 100)}%` : 'OK';
          if (row.st.kind === 'weapon') { const wd = WEAPONS[s.slots[row.st.slot].weapon]; if (wd && !row.st.offline && frac >= 1) note = wd.short; }
        }
        this.bar(bx, mid - 3 * k, bwid, 6 * k, frac, col);
        const rep = s.ctl.repair === (row.type === 'hull' ? 'hull' : row.id);
        const blink = row.type === 'station' && row.st.offline && Math.sin(fr.time * 10) > 0;
        this.text(rep ? 'REPAIRING' : note, bx + bwid + 6 * k, mid + 0.5, full ? 9.5 : 8.5, rep ? '#8dffa8' : blink ? '#fff' : row.type === 'station' && row.st.offline ? '#ff7a66' : '#b9c7ee');
      }
    });
    // footer: shield type + last hit + stores
    const fy = y + headH + rows.length * lh + 4 * k;
    const half = (pw - 24 * k) / 2;
    const sw = full ? 26 * k : 18 * k;
    for (const [i, m] of ['E', 'K'].entries()) {
      const bx = x + 10 * k + i * (half + 4 * k);
      c.beginPath(); c.roundRect(bx, fy, half, sw, 6 * k);
      const on = s.shieldMode === m;
      c.fillStyle = on ? SHIELD_COL[m] : 'rgba(255,255,255,0.08)'; c.fill();
      this.text(m === 'E' ? 'ENERGY SHIELD' : 'KINETIC SHIELD', bx + half / 2, fy + sw / 2 + 0.5, full ? 10 : 8.5, on ? '#0a1024' : '#7f8bb0', 'center', 700);
    }
    const recent = w.t - s.lastHitT < 4 && s.lastHitType && s.lastHitType !== 'N';
    const ly = fy + sw + (full ? 14 : 9) * k;
    if (recent) {
      const good = s.lastHitType === s.shieldMode;
      this.text(`Incoming: ${s.lastHitType === 'E' ? 'ENERGY' : 'KINETIC'} ${good ? '(blocked well)' : '(switch shields!)'}`, x + 10 * k, ly, full ? 10.5 : 8.5, good ? '#8dffa8' : '#ff9a7a', 'left', 700);
    } else this.text(`Repair crew snacks: ${cs.rations} rations`, x + 10 * k, ly, full ? 10.5 : 8.5, cs.rations ? '#b9c7ee' : '#ff9a7a');
    if (full) this.text(`Energy cells: ${cs.cells}   (shields + guns to full)`, x + 10 * k, ly + 15 * k, 10.5, '#9ff3ff');

    // ship diagram for the dedicated engineer
    if (full) {
      const dy = y + ph + 10 * k, dh = R.y + R.h - dy - 26 * k;
      if (dh > 70 * k) {
        this.panel(x, dy, pw, dh, ROLE_COLOR.eng, 0.6);
        const sc = Math.min((pw - 40 * k) / (s.radius * 2.6), (dh - 26 * k) / (s.radius * 1.7));
        const cx = x + pw / 2, cy = dy + dh / 2 + 4 * k;
        c.beginPath(); c.ellipse(cx, cy, s.radius * 1.2 * sc, s.radius * 0.7 * sc, 0, 0, 7);
        c.fillStyle = 'rgba(255,211,77,0.07)'; c.fill(); c.strokeStyle = 'rgba(255,211,77,0.5)'; c.lineWidth = 1.5 * k; c.stroke();
        c.beginPath(); c.moveTo(cx + s.radius * 1.2 * sc, cy); c.lineTo(cx + s.radius * 1.45 * sc, cy); c.stroke();
        this.text('FRONT', cx + s.radius * 1.2 * sc, cy - 12 * k, 8, '#8ea0cc', 'center');
        rows.forEach((row, i) => {
          if (row.type !== 'station') return;
          const st = row.st;
          const px = cx + st.lx * sc, py = cy + st.ly * sc;
          const col = st.offline ? (Math.sin(fr.time * 10) > 0 ? '#ff5a4a' : '#7a1f18') : st.integ < 60 ? '#ffb347' : '#5ad1ff';
          c.beginPath(); c.arc(px, py, (i === sel ? 9 : 6.5) * k, 0, 7); c.fillStyle = col; c.fill();
          if (i === sel) { c.strokeStyle = '#fff'; c.lineWidth = 2 * k; c.stroke(); }
          if (i === sel) this.outlined(row.label, px, py - 16 * k, 9.5, '#fff');
        });
      }
    }
  }
}
