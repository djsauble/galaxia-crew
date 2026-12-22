// Full-screen UI: crew lobby, dialogs (every node through the plain renderer: label, sub, why, cost), warp map,
// pause. The rich screens of 70 §4 to §6 arrive in phase 5; until then every node is usable here (90 7.1 rule 7).
import { FACTIONS, SUN, WORLD_R } from '../sim/data.js';
import { ORIGINS } from '../sim/campdata.js';
import { warpBlocked, warpTo, tierOf } from '../sim/campaign.js';
import { missionHint } from '../sim/missions.js';
import { drawPortrait } from '../render/portraits.js';
import { FONT, ROLE_COLOR, ROLE_NAME, objectivePoint } from '../render/hud.js';
import { keyFor } from '../input.js';

const NEUTRAL_COL = { color: '#b9c7ee', short: 'Space', dark: '#39415e' };

export class Menus {
  constructor(hud, audio) {
    this.hud = hud; this.audio = audio;
    this.sel = new Map(); this.lastDialog = null; this.dialogT = 0;
    this.lobbySel = 0; this.pauseSel = 0; this.warpSel = 0;
  }

  _nav(m, n, sel) {
    if (n <= 0) return 0;
    if (m.up) { sel = (sel + n - 1) % n; this.audio.sfx('move'); }
    if (m.down) { sel = (sel + 1) % n; this.audio.sfx('move'); }
    return sel;
  }

  // ------------------------------------------------------------ lobby

  // st: { players, origin, save, t }   returns 'new' | 'continue' | 'swap' | null
  lobby(st, input, dt) {
    const h = this.hud, c = h.ctx, k = h.k, W = h.W, H = h.H;
    const joined = st.players.map((p) => p.device);
    let action = null;
    for (const d of input.devices.values()) {
      if (!d.connected) continue;
      const isIn = joined.includes(d);
      if (!isIn && st.players.length < 3) {
        const want = d.type === 'pad' ? d.p.a || d.p.start : d.type === 'kb1' ? d.menu.ok : input.kb2Join;
        if (want) { st.join(d); this.audio.sfx('join'); input.guard(); return null; }
      } else if (isIn && d.menu.back) { st.leave(d); this.audio.sfx('back'); return null; }
    }
    const save = st.save, so = save && ORIGINS[save.origin];
    const items = [];
    if (save) items.push({ id: 'continue', label: 'CONTINUE', sub: `${so ? so.name : 'Crew'} · ${save.missionsDone ?? save.questsDone ?? 0} missions · ${save.gold} gold` });
    items.push({ id: 'new', label: save ? 'NEW GAME' : 'LAUNCH', sub: `as ${ORIGINS[st.origin].name}   ◄ ►` });
    if (st.players.length > 1) items.push({ id: 'swap', label: 'SWAP STATIONS', sub: 'rotate who does what' });
    const m = input.menu(joined);
    if (st.players.length) {
      this.lobbySel = this._nav(m, items.length, Math.min(this.lobbySel, items.length - 1));
      const it = items[this.lobbySel];
      if (it.id === 'new' && (m.left || m.right)) { st.origin = st.origin === 'adventurers' ? 'pirates' : 'adventurers'; this.audio.sfx('swap'); }
      if (m.ok || (m.start && !input.global.p)) { action = it.id; this.audio.sfx(it.id === 'swap' ? 'swap' : 'accept'); }
    }

    // ---- draw
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(6,9,24,0.88)'); g.addColorStop(0.35, 'rgba(6,9,24,0.35)'); g.addColorStop(1, 'rgba(6,9,24,0.9)');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    const cx = W / 2;
    c.save();
    c.translate(cx, 78 * k); c.rotate(Math.sin(st.t * 0.8) * 0.012);
    c.font = `800 ${Math.round(68 * k)}px ${FONT}`; c.textAlign = 'center'; c.lineJoin = 'round';
    c.lineWidth = 12 * k; c.strokeStyle = '#1b1147'; c.strokeText('GALAXIA CREW', 0, 0);
    const tg = c.createLinearGradient(0, -34 * k, 0, 34 * k); tg.addColorStop(0, '#fff7c2'); tg.addColorStop(0.5, '#ffd34d'); tg.addColorStop(1, '#ff8f4a');
    c.fillStyle = tg; c.fillText('GALAXIA CREW', 0, 0);
    c.restore();
    h.outlined('One ship. Three stations. A galaxia full of fluff and fury.', cx, 128 * k, 16, '#cfe3ff');

    // crew cards
    const roles = st.players.length;
    const cw = 250 * k, ch = 118 * k, gap = 16 * k;
    const x0 = cx - (cw * 3 + gap * 2) / 2, y0 = 168 * k;
    for (let i = 0; i < 3; i++) {
      const x = x0 + i * (cw + gap), p = st.players[i];
      const col = p ? ROLE_COLOR[p.roles[0]] : '#55607f';
      h.panel(x, y0, cw, ch, col, 0.86);
      if (p) {
        h.text(`PLAYER ${i + 1}`, x + 14 * k, y0 + 20 * k, 12, col, 'left', 700);
        h.text(p.device.name, x + 14 * k, y0 + 40 * k, 12, '#b9c7ee');
        const rl = p.roles.length === 3 ? ['ALL STATIONS', '(helm, weapons, engineering)'] : [p.roles.map((r) => ROLE_NAME[r]).join(' + ')];
        h.text(rl[0], x + 14 * k, y0 + 68 * k, 17, '#fff', 'left', 700);
        if (rl[1]) h.text(rl[1], x + 14 * k, y0 + 88 * k, 10.5, '#8ea0cc');
        h.text(p.device.type === 'pad' ? 'B: leave' : p.device.type === 'kb1' ? 'C: leave' : 'Backspace: leave', x + 14 * k, y0 + 104 * k, 9.5, '#6d7aa3');
      } else {
        const blink = 0.55 + 0.45 * Math.sin(st.t * 4 + i);
        c.globalAlpha = blink;
        h.text('PRESS TO JOIN', x + cw / 2, y0 + 36 * k, 15, '#fff', 'center', 700);
        c.globalAlpha = 1;
        h.text('Controller: A button', x + cw / 2, y0 + 62 * k, 11.5, '#b9c7ee', 'center');
        h.text('Keyboard (WASD + mouse): SPACE', x + cw / 2, y0 + 80 * k, 11.5, '#b9c7ee', 'center');
        h.text('Keyboard (arrow keys): RIGHT SHIFT', x + cw / 2, y0 + 98 * k, 11.5, '#b9c7ee', 'center');
      }
    }
    const split = ['', 'Solo captain: you run every station.', 'Pilot flies and fights. Engineer runs power, shields and repairs.', 'One station each: helm, weapons, engineering.'][roles] || 'Up to 3 players on one screen.';
    h.outlined(roles ? split : 'Join with up to 3 players. Controllers recommended!', cx, y0 + ch + 22 * k, 13, '#ffe27a');

    const my = y0 + ch + 50 * k, mw = 430 * k, mh = 46 * k;
    if (st.players.length) {
      items.forEach((it, i) => {
        const y = my + i * (mh + 8 * k), sel = i === this.lobbySel;
        c.beginPath(); c.roundRect(cx - mw / 2, y, mw, mh, 10 * k);
        c.fillStyle = sel ? 'rgba(255,211,77,0.22)' : 'rgba(10,15,36,0.8)'; c.fill();
        c.lineWidth = (sel ? 2.5 : 1.2) * k; c.strokeStyle = sel ? '#ffd34d' : '#39415e'; c.stroke();
        h.text(it.label, cx - mw / 2 + 18 * k, y + mh / 2, 17, sel ? '#fff' : '#b9c7ee', 'left', 700);
        h.text(it.sub, cx + mw / 2 - 18 * k, y + mh / 2, 11.5, it.id === 'new' ? ORIGINS[st.origin].color : '#8ea0cc', 'right');
      });
      const oy = my + items.length * (mh + 8 * k) + 6 * k;
      const o = ORIGINS[st.origin];
      h.wrap(`${o.name}: ${o.blurb}`, cx, oy + 8 * k, mw * 1.5, 12, o.color, 'center');
    }
    // how to play
    const by = H - 96 * k;
    h.panel(cx - 520 * k, by, 1040 * k, 84 * k, '#39415e', 0.82);
    const tips = [
      ['HELM', ROLE_COLOR.helm, 'Stick steers, push further to thrust. The dashed line shows where gravity takes you. Y opens the warp map. LB does your fancy maneuver.'],
      ['WEAPONS', ROLE_COLOR.weapons, 'Aim near an enemy to lock on. Hold fire for the main gun, tap RB for the heavy weapon. X picks a part to knock out.'],
      ['ENGINEERING', ROLE_COLOR.eng, 'Move power between guns, engines, shields and radar. Hold repair. Shields FORE to attack, AFT to run away!'],
    ];
    tips.forEach((t, i) => {
      const x = cx - 506 * k + i * 344 * k;
      h.text(t[0], x, by + 16 * k, 12, t[1], 'left', 700);
      h.wrap(t[2], x, by + 34 * k, 325 * k, 10.5, '#b9c7ee');
    });
    if (st.audioHint) h.text('Sound starts after your first key press or click', W - 14 * k, 16 * k, 10.5, '#8ea0cc', 'right');
    return action;
  }

  // ------------------------------------------------------------ dialogs (the plain renderer for every node kind)

  dialog(w, input, players, dt, time) {
    const node = w.dialog;
    const h = this.hud, c = h.ctx, k = h.k, W = h.W, H = h.H;
    if (node !== this.lastDialog) {
      if (!this.lastDialog || this.lastDialog.id !== node.id) this.dialogT = 0;
      this.lastDialog = node;
    }
    this.dialogT += dt;
    const opts = node.options || [];
    const n = opts.length;
    const sid = node.id || node.kind || 'node';
    let sel = Math.max(0, Math.min(this.sel.get(sid) || 0, n - 1));
    const m = input.menu(players.map((p) => p.device));
    // the no-change exit: node.back, else an option keyed back / no / leave / later, else the last option
    let back = Number.isInteger(node.back) && node.back >= 0 && node.back < n ? node.back : -1;
    if (back < 0) back = opts.findIndex((o) => ['back', 'no', 'leave', 'later', 'ok'].includes(o.key));
    if (back < 0 && n) back = n - 1;
    if (this.dialogT > 0.25) {
      sel = this._nav(m, n, sel);
      this.sel.set(sid, sel);
      if (!n && (m.ok || m.back)) { w.dialog = null; return; }
      if (m.ok && n) {
        const o = opts[sel];
        if (o.disabled || typeof o.act !== 'function') { this.audio.sfx('deny'); this.denyT = 0.6; this.denyIdx = sel; } else {
          this.audio.sfx('ok');
          o.act();
          if (w.dialog && w.dialog !== node) {
            const nid = w.dialog.id || w.dialog.kind;
            if (nid !== sid) this.sel.set(nid, 0);
            if (w.dialog.kind === 'confirm' && Number.isInteger(w.dialog.back)) this.sel.set(nid, w.dialog.back); // the pop-up's cursor starts on back
          }
          return;
        }
      } else if (m.back && back >= 0 && opts[back] && typeof opts[back].act === 'function' && !opts[back].disabled) { this.audio.sfx('back'); opts[back].act(); return; }
    }
    if (this.denyT > 0) this.denyT -= dt;

    // ---- draw
    c.fillStyle = 'rgba(4,6,18,0.72)'; c.fillRect(0, 0, W, H);
    if (node.id === 'victory' || node.kind === 'victory') {
      const cols = ['#ffd34d', '#ff7ac8', '#5ad1ff', '#7dff8a', '#ff7a66', '#ffffff'];
      for (let i = 0; i < 120; i++) {
        const sp = 60 + (i * 37) % 120;
        const y = ((time * sp + i * 71) % (H + 40)) - 20;
        c.save(); c.translate((i * 0.6180339 % 1) * W + Math.sin(time * 1.3 + i) * 30 * k, y); c.rotate(time * 3 + i);
        c.fillStyle = cols[i % cols.length]; c.fillRect(-5 * k, -3 * k, 10 * k, 6 * k); c.restore();
      }
    }
    const speaker = node.speaker || {};
    const fc = FACTIONS[speaker.faction] || NEUTRAL_COL;
    const pw = Math.min(W - 40 * k, 900 * k);
    const textW = pw - 230 * k;
    c.font = `600 ${Math.round(15 * k)}px ${FONT}`;
    const text = String(node.text || '');
    const lines = this._countLines(c, text, textW);
    const textH = Math.max(lines * 15 * k * 1.35, 96 * k);
    // option rows: label (+ sub / why on a second line) and the cost on the right
    const rowH = (o) => ((o.sub || (o.disabled && o.why)) ? 44 : 32) * k;
    const maxOptH = H - 40 * k - (76 * k + textH + 46 * k);
    let first = 0, last = n, used = 0;
    for (let i = 0; i < n; i++) used += rowH(opts[i]);
    if (used > maxOptH && n > 1) { // scroll a window around the cursor
      first = sel; last = sel + 1; used = rowH(opts[sel]);
      while (true) {
        const grow = last < n && used + rowH(opts[last]) <= maxOptH, grew = first > 0 && used + rowH(opts[first - 1]) <= maxOptH;
        if (!grow && !grew) break;
        if (grow) { used += rowH(opts[last]); last++; }
        if (first > 0 && used + rowH(opts[first - 1]) <= maxOptH) { first--; used += rowH(opts[first]); }
      }
    }
    const ph = 76 * k + textH + used + 46 * k;
    const x = (W - pw) / 2, y = Math.max(20 * k, (H - ph) / 2);
    h.panel(x, y, pw, ph, fc.color, 0.95);
    const flash = node.incoming && Math.sin(time * 8) > 0;
    h.text(h.fit(String(node.title || ''), pw - 200 * k, node.big ? 20 : 14), x + 22 * k, y + 24 * k, node.big ? 20 : 14, node.incoming ? (flash ? '#ffe27a' : '#ff9a7a') : fc.color, 'left', 700);
    if (w.c) h.text(`GOLD ${w.c.gold}`, x + pw - 22 * k, y + 24 * k, 14, '#ffd34d', 'right', 700);
    drawPortrait(c, x + 100 * k, y + 132 * k, 66 * k, speaker.name ? speaker : { name: 'Mission Control', faction: speaker.faction }, time);
    if (speaker.name) h.text(h.fit(speaker.name, 180 * k, 12), x + 100 * k, y + 228 * k, 12, '#fff', 'center', 700);
    if (speaker.faction && FACTIONS[speaker.faction] && w.c) h.text(`${fc.short} · ${tierOf(w.c, speaker.faction)}`, x + 100 * k, y + 245 * k, 10, fc.color, 'center');
    const tx = x + 200 * k;
    c.beginPath(); c.roundRect(tx - 12 * k, y + 46 * k, textW + 24 * k, textH + 16 * k, 12 * k);
    c.fillStyle = 'rgba(255,255,255,0.07)'; c.fill();
    h.wrap(text.slice(0, Math.floor(this.dialogT * 90)), tx, y + 64 * k, textW, 15, '#fff', 'left', 1.35);
    let oy = y + 76 * k + textH;
    if (first > 0) h.text('▲ more', tx + textW, oy - 8 * k, 10, '#8ea0cc', 'right');
    for (let i = first; i < last; i++) {
      const op = opts[i], s = i === sel, rh = rowH(op);
      const shake = s && this.denyT > 0 && this.denyIdx === i ? Math.sin(time * 70) * 3 * k : 0;
      c.beginPath(); c.roundRect(tx - 12 * k + shake, oy, textW + 24 * k, rh - 5 * k, 8 * k);
      c.fillStyle = s ? 'rgba(255,211,77,0.2)' : 'rgba(255,255,255,0.04)'; c.fill();
      if (s) { c.lineWidth = 2 * k; c.strokeStyle = op.disabled ? '#8ea0cc' : '#ffd34d'; c.stroke(); }
      const ly = oy + (op.sub || (op.disabled && op.why) ? 13 * k : (rh - 5 * k) / 2);
      const costW = op.cost != null ? 90 * k : 0;
      const lcol = op.disabled ? '#667196' : op.tone === 'warn' ? '#ff9a7a' : op.tone === 'good' ? '#8dffa8' : s ? '#fff' : '#cfd9f5';
      h.text(h.fit(String(op.label ?? op.key ?? ''), textW - costW - 8 * k, 14), tx + shake, ly, 14, lcol, 'left', s ? 700 : 600);
      if (op.cost != null) h.text(`${op.cost} gold`, tx + textW + shake, ly, 13, op.disabled ? '#8a7a4a' : (w.c && w.c.gold < op.cost ? '#ff9a7a' : '#ffd34d'), 'right', 700);
      const second = op.disabled && op.why ? op.why : op.sub;
      if (second) h.text(h.fit(String(second), textW, 11, 600), tx + shake, oy + 30 * k, 11, op.disabled && op.why ? '#ff9a7a' : '#b9c7ee', 'left', 600);
      oy += rh;
    }
    if (last < n) h.text('▼ more', tx + textW, oy + 2 * k, 10, '#8ea0cc', 'right');
    const o = opts[sel];
    if (o && o.hint) { // under the portrait, its last line just above the panel's bottom edge
      c.font = `600 ${Math.round(10 * k)}px ${FONT}`;
      const hl = this._countLines(c, String(o.hint), 170 * k);
      h.wrap(String(o.hint), x + 22 * k, Math.max(y + 262 * k, y + ph - 14 * k - (hl - 1) * 13 * k), 170 * k, 10, '#b9c7ee');
    }
    h.text('Stick / arrows: choose    A / Space / Enter: select    B / Esc: back', tx, y + ph - 16 * k, 10, '#6d7aa3');
  }

  _countLines(c, str, maxW) {
    let n = 0;
    for (const para of String(str).split('\n')) {
      let line = '';
      n++;
      for (const word of para.split(' ')) {
        const t = line ? line + ' ' + word : word;
        if (c.measureText(t).width > maxW && line) { n++; line = word; } else line = t;
      }
    }
    return n;
  }

  // ------------------------------------------------------------ warp map

  // returns true when it should close
  warpMap(w, pl, input, time, fresh = false) {
    const h = this.hud, c = h.ctx, k = h.k, R = pl.rect;
    const m = input.menu([pl.device]);
    const planets = w.planets;
    const n = planets.length;
    if (m.left || m.up) { this.warpSel = (this.warpSel + n - 1) % n; this.audio.sfx('move'); }
    if (m.right || m.down) { this.warpSel = (this.warpSel + 1) % n; this.audio.sfx('move'); }
    const target = planets[this.warpSel];
    const blocked = warpBlocked(w);
    if (m.ok && !fresh) {
      if (blocked) this.audio.sfx('deny'); else { warpTo(w, target); return true; }
    }
    // the warp key closes the map again (not on the frame that opened it)
    const d = pl.device, wk = d.type === 'pad' ? 'y' : d.type === 'kb1' ? 'KeyT' : 'KeyM';
    if (!fresh && (m.back || (d.p && d.p[wk]) || (d.type === 'kb1' && d.warpAlt))) { this.audio.sfx('back'); return true; }
    // ---- draw
    const size = Math.min(R.w - 24 * k, R.h - 150 * k);
    const cx = R.x + R.w / 2, cy = R.y + R.h / 2 - 4 * k;
    h.panel(cx - size / 2 - 8 * k, cy - size / 2 - 34 * k, size + 16 * k, size + 112 * k, '#b28dff', 0.97);
    h.text('WARP MAP', cx, cy - size / 2 - 16 * k, 15, '#d8c8ff', 'center', 700);
    const sc = (size / 2 - 14 * k) / WORLD_R * 1.15;
    c.save();
    c.beginPath(); c.rect(cx - size / 2, cy - size / 2, size, size); c.clip();
    for (const p of planets) { c.beginPath(); c.arc(cx, cy, p.orbitR * sc, 0, 7); c.strokeStyle = 'rgba(160,140,255,0.16)'; c.lineWidth = 1; c.setLineDash([4, 6]); c.stroke(); }
    c.setLineDash([]);
    c.fillStyle = '#ffd84a';
    c.beginPath();
    for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2 + time * 0.2, r = (i % 2 ? 0.6 : 1.1) * SUN.radius * sc * 2.2; c.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
    c.fill();
    const s = w.player;
    const px = cx + s.x * sc, py = cy + s.y * sc;
    c.beginPath(); c.moveTo(px, py); c.lineTo(cx + target.x * sc, cy + target.y * sc);
    c.setLineDash([6 * k, 6 * k]); c.lineDashOffset = -time * 24; c.strokeStyle = blocked ? '#8ea0cc' : '#d8c8ff'; c.lineWidth = 2 * k; c.stroke(); c.setLineDash([]);
    const qp = objectivePoint(w, missionHint(w));
    planets.forEach((p, i) => {
      const x = cx + p.x * sc, y = cy + p.y * sc, F = FACTIONS[p.faction];
      const sel = i === this.warpSel;
      const r = (sel ? 11 : 8) * k;
      c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = p.color; c.fill();
      c.lineWidth = (sel ? 3 : 2) * k; c.strokeStyle = sel ? '#fff' : F.color; c.stroke();
      c.fillStyle = p.color;
      for (const sx of [-1, 1]) { c.beginPath(); c.arc(x + sx * r * 0.75, y - r * 0.85, r * 0.38, 0, 7); c.fill(); }
      h.outlined(p.name, x, y + r + 10 * k, sel ? 11.5 : 9.5, sel ? '#fff' : F.color);
    });
    if (qp) { c.save(); c.translate(cx + qp.x * sc, cy + qp.y * sc); c.rotate(time * 2); c.fillStyle = '#ffe27a'; c.fillRect(-5 * k, -5 * k, 10 * k, 10 * k); c.restore(); }
    c.save(); c.translate(px, py); c.rotate(s.a);
    c.beginPath(); c.moveTo(9 * k, 0); c.lineTo(-6 * k, -6 * k); c.lineTo(-6 * k, 6 * k); c.closePath(); c.fillStyle = '#fff'; c.fill(); c.restore();
    c.restore();
    const F = FACTIONS[target.faction];
    const by = cy + size / 2 + 16 * k;
    h.text(`${target.name}  ·  ${F.short}  ·  ${w.c ? tierOf(w.c, target.faction) : ''}`, cx, by, 13, F.color, 'center', 700);
    h.text(blocked ? `Cannot warp: ${blocked}` : 'Select: jump (uses 1 energy cell)', cx, by + 20 * k, 12, blocked ? '#ff9a7a' : '#8dffa8', 'center', 700);
    h.text(`Warp charge ${Math.floor(s.warp || 0)}%   ·   Energy cells ${w.c ? w.c.cells : 0}   ·   ${keyFor(pl.device, 'warp')} or Back: close`, cx, by + 40 * k, 10.5, '#8ea0cc', 'center');
    return false;
  }

  // ------------------------------------------------------------ pause

  // opts: { music, hints }  returns 'resume' | 'swap' | 'music' | 'hints' | 'full' | 'quit' | null
  pause(input, players, opts, fresh, lostName) {
    const h = this.hud, c = h.ctx, k = h.k, W = h.W, H = h.H;
    const items = [
      ['resume', 'Resume'],
      ['swap', players.length > 1 ? 'Swap stations' : 'Swap stations (add a player first!)'],
      ['music', `Music: ${['off', 'quiet', 'normal', 'loud'][opts.music]}`],
      ['hints', `Control hints: ${opts.hints ? 'on' : 'off'}`],
      ['full', `Fullscreen: ${document.fullscreenElement ? 'on' : 'off'}  (or press F11)`],
      ['quit', 'Save and quit to title'],
    ];
    const m = input.menu(players.map((p) => p.device));
    this.pauseSel = this._nav(m, items.length, Math.min(this.pauseSel, items.length - 1));
    let action = null;
    if (m.ok) { action = items[this.pauseSel][0]; this.audio.sfx('ok'); }
    if (!fresh && (m.back || m.start)) action = 'resume';
    c.fillStyle = 'rgba(4,6,18,0.78)'; c.fillRect(0, 0, W, H);
    const pw = 440 * k, ih = 44 * k, ph = 90 * k + items.length * ih + players.length * 22 * k;
    const x = (W - pw) / 2, y = (H - ph) / 2;
    h.panel(x, y, pw, ph, '#ffd34d', 0.95);
    h.text('PAUSED', W / 2, y + 30 * k, 22, '#ffd34d', 'center', 700);
    if (lostName) h.outlined(`${lostName} disconnected. Plug it back in to keep playing.`, W / 2, y - 22 * k, 15, '#ff9a7a');
    items.forEach((it, i) => {
      const yy = y + 58 * k + i * ih, s = i === this.pauseSel;
      c.beginPath(); c.roundRect(x + 18 * k, yy, pw - 36 * k, ih - 6 * k, 8 * k);
      c.fillStyle = s ? 'rgba(255,211,77,0.2)' : 'rgba(255,255,255,0.04)'; c.fill();
      if (s) { c.lineWidth = 2 * k; c.strokeStyle = '#ffd34d'; c.stroke(); }
      h.text(it[1], W / 2, yy + (ih - 6 * k) / 2, 15, s ? '#fff' : '#cfd9f5', 'center', s ? 700 : 600);
    });
    players.forEach((p, i) => {
      h.text(`P${i + 1}  ${p.device.name}:  ${p.roles.map((r) => ROLE_NAME[r]).join(' + ')}`, W / 2, y + 70 * k + items.length * ih + i * 22 * k, 11.5, ROLE_COLOR[p.roles[0]], 'center');
    });
    return action;
  }
}
