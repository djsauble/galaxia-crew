// The in-flight HUD frame (70 §3, §8; 90 8.5). This is the Hud class of 90 1.2's hud.js row. It lives in
// hudframe.js only while src/render/hud.js belongs to another team; the wiring phase moves it there.
//
// export class Hud, and FONT, ROLE_COLOR, ROLE_NAME, objectivePoint(w, hint) (hud.js's exports that src/ui/menus.js imports)
//   new Hud(canvas)      one per HUD canvas. Owns this.kit (HudKit), this.overlays (Overlays), this.dockView (dock.js).
//   resize(W, H, dpr)    CSS size. Computes k, Wu, Hu, D (dock top), Hf (free view height) and the 70 3.3 rects:
//                        this.R (u), this.rects (CSS px, the reserved rectangles for the 11.4 overlap check),
//                        this.dock = { helm, weapons, eng } and this.viewPx (CSS px, for screenfx.draw).
//   event(ev)            the HUD's event intake (90 §6). Every event is also handed to the overlays and the dock.
//   draw(fr)             once per rendered frame, after the world (70 3.1): clear; world overlays (clipped to the
//                        free view); fr.screenfx.draw(ctx, dock) in CSS px; shared blocks (status block, radar,
//                        under-bar slot, stack lane, alert lane, prompt lane); the dock; role lanes and coach
//                        cards; the top bar. It ages every HUD timer by fr.dt and leaves the context in CSS px
//                        (transform = dpr) so screens drawn afterwards keep v1's coordinates.
//   v1 facade (kept until phase 5 for src/ui/menus.js): ctx, k, W, H, begin(), text, outlined, panel, bar, wrap,
//                        say(text, tone, role), floatText(x, y, str, color), msgs, update(dt) (a no-op: draw ages).
//
// fr (built by main.js each frame; everything is read-only):
//   w            the world: w.player, w.ships, w.planets, w.sun, w.asteroids, w.lock, w.c, w.nearPlanet,
//                w.hostilesNear, w.kegs, w.rockets, w.byId, w.t
//   dt, time     render seconds (dt 0 freezes every HUD timer)
//   project      (x, y, h, out) => out { x, y, ok }, CSS px (scene.project)
//   hint         missionHint(w) or null        view    allegianceView(w.c) or null
//   predictPath  (w, s, secs, steps, out) => { n, hit } (world.js), optional
//   canHail      canHail(w)                    warpBlocked   warpBlocked(w) (the dock prints it)
//   caps         { rations, cells, ordnance } for the hull being flown (rationCap, cellCap, ordnanceCap)
//   chips(verb)  -> [chip labels] for the device of the seat holding that verb's station, or null (bindings.js);
//                verb 'crew' gives one chip per device type in the crew. Pass a new function after a swap.
//   players      seated players: a count 1 to 3, or G.players      opts    { hints, reminders } (pause menu)
//   screenfx     optional { draw(ctx, dock, view) } (screenfx.js), called in CSS px with hud.dock and the canvas rect
//   for dock.js (fr is handed to Dock.draw whole): owner { helm, weapons, eng } -> seat, devs [device type per
//                seat] (or players as G.players), hold (crewControls().hold), toast, and the readers radarPips,
//                powerDonor, topSpeed, maneuverRate, gadgetRate (each optional; see dock.js).
// Edge arrows step aside for the lanes that were busy at the end of the previous frame (one-frame lag, by design).
// No allocation in the steady state: message layouts are built once per message, strings for numbers are cached.
import { HudKit, FONT, COL, ROLE_COLOR, ROLE_NAME, ROLE_ICON, TONE_COLOR, TIER_COLOR, TIMER_COLOR, STATUS_COLOR, FACTION_COLOR, hullColor } from './hudkit.js';
import { Overlays } from './overlays.js';
import { Dock } from './dock.js';
import { FACTIONS, FACTION_IDS } from '../sim/data.js';
import { FOCUS_SHARE, TECH } from '../sim/techdata.js';
import { radarPips, isThreat } from '../sim/core.js';

export { FONT, ROLE_COLOR, ROLE_NAME };

// The objective point: the mission hint, else the legacy quest (kept while src/ui/menus.js imports it from hud.js).
export function objectivePoint(w, hint) {
  if (hint && hint.point) return hint.point;
  const q = w && w.c && w.c.quest;
  if (!q || !w.planets) return null;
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

const TAU = Math.PI * 2;
const NODASH = [], DASH45 = [4, 5];
const FILL = { fill: true }, HOLLOW = { hollow: true }, LW26 = { lw: 2.6 };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const TONE_ICON = { info: 'info', warn: 'warn', good: 'tick', quest: 'diamond' };
const LANE_OF = { helm: 'helm', weapons: 'weapons', eng: 'eng' };
const TOKEN = /\{(hail|thrust|brake|maneuver|warp|fire|heavy|sub|power|repair|focusFore|focusAft|gadget|cell|crew)\}/g;
const USES_ORD = { singularity: 1, swarm: 1, kegs: 1 };   // fallback while TECH is a stub
const STATUS_WORD = { burn: 'BURNING', bubbled: 'BUBBLED', stun: 'STUNNED', jammed: 'JAMMED' };
const SHIELD_DOWN = { fore: 'FORE SHIELD DOWN!', aft: 'AFT SHIELD DOWN!' };
const BOOST_ICON = { stuffing: 'pillow', wingman: 'sword', overclock: 'ringBolt', fed: 'cookieStar', glitter: 'sparkle', insured: 'umbrella' };
// Top-down silhouettes for the status block's mini ship (100 grid, nose +x, y down = starboard).
const SIL = {
  tri: [48, 0, 12, -9, -2, -40, -20, -42, -16, -12, -40, -10, -40, 10, -16, 12, -20, 42, -2, 40, 12, 9],
  rust: [42, -6, 40, 9, 18, 15, -10, 24, -36, 20, -44, 5, -38, -15, -12, -24, 16, -15],
  men: [52, 0, -6, -12, -30, -44, -40, -40, -28, -10, -44, -6, -44, 6, -28, 10, -40, 40, -30, 44, -6, 12],
  plush: [42, 0, 36, -20, 18, -33, -6, -37, -28, -30, -42, -14, -42, 14, -28, 30, -6, 37, 18, 33, 36, 20],
  fantasy: [52, 0, 38, -10, -26, -17, -46, -12, -40, 0, -46, 12, -26, 17, 38, 10],
  pirates: [46, 0, 28, -14, -4, -18, -20, -32, -42, -27, -36, -8, -46, 0, -36, 8, -42, 27, -20, 32, -4, 18, 28, 14],
};
const SIL_OF = { tricannon: 'tri', rustbucket: 'rust', men2: 'men', men3: 'men', plush2: 'plush', plush3: 'plush', fantasy2: 'fantasy', fantasy3: 'fantasy', pirates2: 'pirates', pirates3: 'pirates' };
const R0 = () => ({ x: 0, y: 0, w: 0, h: 0 });

export class Hud {
  constructor(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.kit = new HudKit(this.ctx);
    this.k = 1; this.W = 1280; this.H = 720; this.dpr = 1; this.Wu = 1280; this.Hu = 720; this.D = 570; this.Hf = 518;
    this.R = {}; this.rects = {}; this.blocks = [];
    for (const n of ['top', 'status', 'radar', 'under', 'stack', 'alert', 'prompt', 'free', 'arrows', 'helm', 'weapons', 'eng', 'rail', 'laneHelm', 'laneWeapons', 'laneEng', 'tabHelm', 'tabWeapons', 'tabEng']) { this.R[n] = R0(); this.rects[n] = R0(); }
    this.dock = { helm: R0(), weapons: R0(), eng: R0() }; this.viewPx = R0();
    this.w = null; this.fr = null;
    this.msgs = [];                       // every crew message and coach card, in arrival order (lanes are derived)
    this.banners = [];                    // queue; the first one shows
    this.repFloats = [];                  // { f, d, t }
    this.chipFlash = { men: 0, plush: 0, fantasy: 0, pirates: 0 };
    this.arcDownT = { fore: 0, aft: 0 };
    this.flare = 0; this.spotted = 0; this.pillowPop = 0;
    this.nudge = null;                    // { t } waiting for a calm moment (70 2.8)
    this.dead = false;
    this.overlays = new Overlays(this);
    this.dockView = new Dock(this.kit);
    this._chips = null; this._str = new Map();
    this.resize(1280, 720, 1);
  }

  // ------------------------------------------------------------ layout (70 0.1, 3.3)

  resize(W, H, dpr = 1) {
    if (this.cv.width !== Math.round(W * dpr) || this.cv.height !== Math.round(H * dpr)) { this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr); }
    this.kit.resize(W, H, dpr);
    this.W = W; this.H = H; this.dpr = dpr; this.k = this.kit.k;
    const Wu = this.Wu = this.kit.Wu, Hu = this.Hu = this.kit.Hu;
    const D = this.D = Hu - 150, Hf = this.Hf = Hu - 202, cx = Wu / 2, x0 = cx - 630;
    const set = (n, x, y, w, h) => { const r = this.R[n]; r.x = x; r.y = y; r.w = w; r.h = h; };
    set('top', 0, 0, Wu, 52);
    set('status', 10, 62, 292, 100);
    set('radar', Wu - 152, 68, 136, 156);
    set('under', cx - 220, 58, 440, 28);
    set('stack', cx - 310, 90, 620, 98);
    set('alert', cx - 310, 192, 620, 40);
    set('prompt', cx - 200, 52 + 0.69 * Hf - 15, 400, 30);
    set('free', 0, 52, Wu, Hf);
    set('arrows', 34, 52 + 34, Wu - 68, Hf - 84);
    set('helm', x0, D + 2, 300, 122);
    set('weapons', x0 + 310, D + 2, 440, 122);
    set('eng', x0 + 760, D + 2, 500, 122);
    set('rail', 0, Hu - 24, Wu, 24);
    set('laneHelm', x0, D - 122, 300, 96); set('laneWeapons', x0 + 310, D - 122, 440, 96); set('laneEng', x0 + 760, D - 122, 500, 96);
    set('tabHelm', x0 + 8, D - 22, 284, 24); set('tabWeapons', x0 + 318, D - 22, 424, 24); set('tabEng', x0 + 768, D - 22, 484, 24);
    const k = this.k;
    for (const n in this.R) { const a = this.R[n], b = this.rects[n]; b.x = a.x * k; b.y = a.y * k; b.w = a.w * k; b.h = a.h * k; }
    for (const n of ['helm', 'weapons', 'eng']) Object.assign(this.dock[n], this.rects[n]);
    this.viewPx.w = W; this.viewPx.h = H;
    this.lanes = { stack: this.R.stack, helm: this.R.laneHelm, weapons: this.R.laneWeapons, eng: this.R.laneEng };
    this.dockView?.resize();
    this._sweep = null;
  }

  // ------------------------------------------------------------ v1 facade (CSS px, sizes in u)

  begin() {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.W, this.H);
    c.textBaseline = 'middle'; c.globalAlpha = 1;
  }
  text(str, x, y, size, color = '#fff', align = 'left', weight = 600) { this.kit.text(str, x, y, size * this.k, color, align, weight); }
  outlined(str, x, y, size, color, align = 'center') { this.kit.outlined(str, x, y, size * this.k, color, align, 700); }
  panel(x, y, w, h, color = '#5ad1ff', alpha = 0.78) { this.kit.panel(x, y, w, h, color, alpha); }
  bar(x, y, w, h, frac, color, bg) { this.kit.bar(x, y, w, h, frac, color, bg); }
  wrap(str, x, y, maxW, size, color, align = 'left', lh = 1.3) { return this.kit.wrap(str, x, y, maxW, size * this.k, color, align, lh); }
  say(text, tone = 'info', role = 'all', verb = null) { this.addMsg(text, tone, role, verb, null); }
  floatText(x, y, str, color) { this.overlays.event({ type: 'text', x, y, str, kind: 'callout', color }); }
  update() {}

  // ------------------------------------------------------------ events (90 §6)

  event(ev) {
    switch (ev.type) {
      case 'msg': this.addMsg(ev.text, ev.tone || 'info', ev.role || 'all', ev.verb || null, null); break;
      case 'tip': this.addMsg(ev.text, 'info', ev.role || 'all', ev.verb || null, ev.key || 'tip'); break;
      case 'tipDone':   // a shown card flashes a tick and Nice! for 0.6 s; one still waiting just goes
        for (let i = this.msgs.length - 1; i >= 0; i--) { const m = this.msgs[i]; if (m.coach && m.key === ev.key && !m.done) { if (m.vis) m.done = 0.6; else this.msgs.splice(i, 1); } }
        break;
      case 'nudge': if (ev.name === 'swap') this.nudge = { t: 0, banner: true }; break;
      case 'rep': { const d = Math.round(ev.delta || 0); if (d) this.repFloats.push({ f: ev.faction, d, s: d > 0 ? `+${d}` : `${d}`, t: 0 }); } if (this.repFloats.length > 8) this.repFloats.shift(); break;
      case 'repTier': this.chipFlash[ev.faction] = 0.4; break;
      case 'missionStage': this.banner({ kind: 'stage', idx: ev.idx, life: 2.2 }); break;
      case 'bonus': this.banner({ kind: 'bonus', won: !!ev.won, text: ev.text || '', gold: ev.gold || 0, life: 1.8 }); break;
      case 'missionDone': this.banner({ kind: 'done', gold: ev.gold || 0, giver: ev.giver, repUp: ev.repUp !== false && (ev.repGiver ?? 1) > 0, bonusWon: !!ev.bonusWon, life: 3.5 }); break;
      case 'missionFail': this.banner({ kind: 'fail', life: 2.2 }); break;
      case 'wave': this.banner({ kind: 'wave', n: ev.n, of: ev.of, life: 1.6 }); break;
      case 'arcDown': if (ev.player) this.arcDownT[ev.arc === 'aft' ? 'aft' : 'fore'] = 2; break;
      case 'arcUp': if (ev.player) this.arcDownT[ev.arc === 'aft' ? 'aft' : 'fore'] = 0; break;
      case 'alarm': this.spotted = 1.5; break;
      case 'flareWarn': this.flare = ev.secs || 5; break;
      case 'flare': this.flare = 0; break;
      case 'lastStand': this.pillowPop = 0.5; break;
      case 'playerDead': this.dead = true; break;
      case 'respawn': this.dead = false; this.arcDownT.fore = this.arcDownT.aft = 0; this.flare = 0; break;
    }
    this.overlays.event(ev);
    this.dockView?.event(ev);
  }

  banner(b) { b.t = 0; if (this.banners.length < 6) this.banners.push(b); }

  // A crew message or coach card (3.11). Lanes: 'stack' for everyone, else the role's lane.
  addMsg(text, tone, role, verb, key) {
    if (!text) return;
    const lane = LANE_OF[role] || 'stack';
    if (!key) for (const m of this.msgs) if (m.text === text && m.lane === lane && (!m.vis || m.t < 2)) return;   // v1 duplicate filter
    let waiting = 0, oldestInfo = -1;
    for (let i = 0; i < this.msgs.length; i++) {
      const m = this.msgs[i];
      if (m.lane !== lane || m.vis) continue;
      waiting++;
      if (oldestInfo < 0 && m.tone === 'info' && !m.coach) oldestInfo = i;
    }
    if (waiting >= 3 && oldestInfo >= 0) this.msgs.splice(oldestInfo, 1);
    const segs = [];
    let last = 0, hasTok = false;
    TOKEN.lastIndex = 0;
    for (let m; (m = TOKEN.exec(text));) { if (m.index > last) segs.push(text.slice(last, m.index)); segs.push({ verb: m[1] }); last = m.index + m[0].length; hasTok = true; }
    if (last < text.length) segs.push(text.slice(last));
    if (verb && !hasTok) segs.push({ verb });
    const life = key ? 12 : Math.max(5.5, 2.5 + 0.06 * text.length);
    this.msgs.push({ text, tone, role, lane, segs, key, coach: !!key, t: 0, life, vis: false, done: 0, lay: null, layW: 0, icon: key === 'swap' ? 'swap' : null });
    if (this.msgs.length > 40) this.msgs.shift();
  }

  // ------------------------------------------------------------ the frame (70 3.1)

  draw(fr) {
    const kit = this.kit, c = this.ctx, w = fr.w;
    this.fr = fr; this.w = w;
    if (fr.chips !== this._chips) { this._chips = fr.chips; for (const m of this.msgs) m.lay = null; }
    const dt = fr.dt || 0;
    this.age(dt, fr);
    kit.begin();
    this.computeBlocks(fr);
    this.overlays.draw(c, fr);
    if (fr.screenfx?.draw) { c.save(); c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); fr.screenfx.draw(c, this.dock, this.viewPx); c.restore(); kit.units(); }
    const s = w.player;
    if (s && (!s.alive || this.dead)) this.destroyed(fr);
    if (s) { this.statusBlock(s, fr); this.radar(s, fr); }
    this.underBar(fr);
    this.stackLane(fr);
    this.alertLane(s, fr);
    this.promptLane(s, fr);
    this.drawDock(fr);
    this.roleLanes(fr);
    this.topBar(fr);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.globalAlpha = 1;
  }

  // Dock: AT6a's dock.js, drawn in u-space with the shared kit.
  drawDock(fr) {
    const d = this.dockView;
    if (!d) return;
    this.kit.units();
    try { d.draw(fr); } finally { this.kit.units(); this.ctx.globalAlpha = 1; }
  }

  age(dt, fr) {
    const b0 = this.banners[0];
    if (b0 && (b0.t += dt) >= b0.life) this.banners.shift();
    for (let i = this.repFloats.length - 1; i >= 0; i--) if ((this.repFloats[i].t += dt) >= 1.5) this.repFloats.splice(i, 1);
    for (const f of FACTION_IDS) this.chipFlash[f] = Math.max(0, this.chipFlash[f] - dt);
    this.arcDownT.fore = Math.max(0, this.arcDownT.fore - dt); this.arcDownT.aft = Math.max(0, this.arcDownT.aft - dt);
    this.flare = Math.max(0, this.flare - dt); this.spotted = Math.max(0, this.spotted - dt); this.pillowPop = Math.max(0, this.pillowPop - dt);
    // the swap nudge's coach card waits for a calm moment, then gives up after 60 s (70 2.8)
    if (this.nudge) {
      const n = this.nudge;
      n.t += dt;
      const on = nPlayers(fr) >= 2 && fr.opts?.reminders !== false;
      if (!on || n.t > 60) this.nudge = null;
      else if (!this.banners.length && this.calm(fr.w)) { this.addMsg('Want a turn at another station? Press {crew}.', 'quest', 'all', null, 'swap'); this.nudge = null; }
    }
    // lanes: the first two messages of a lane are visible (one coach card at most); the stack lane waits while a banner shows
    for (const lane in this.lanes) {
      let slots = lane === 'stack' && this.banners.length ? 0 : 2, coach = false;
      for (const m of this.msgs) {
        if (m.lane !== lane) continue;
        if (slots > 0 && !(m.coach && coach)) { m.vis = true; slots--; if (m.coach) coach = true; } else if (!m.done) m.vis = false;
      }
    }
    for (let i = this.msgs.length - 1; i >= 0; i--) {
      const m = this.msgs[i];
      if (!m.vis) continue;
      m.t += dt;
      if (m.done) { m.done -= dt; if (m.done <= 0) this.msgs.splice(i, 1); } else if (m.t >= m.life) this.msgs.splice(i, 1);
    }
  }

  calm(w) {
    const s = w?.player;
    if (!s) return true;
    for (const sh of w.ships) if (isThreat(sh) && Math.hypot(sh.x - s.x, sh.y - s.y) < 1500) return false;
    return true;
  }

  // Rects (u) the edge arrows step aside for this frame (70 3.6.2).
  computeBlocks(fr) {
    const b = this.blocks, R = this.R;
    b.length = 0;
    b.push(R.status, R.radar);
    if (fr.hint?.timer || fr.hint?.susp > 0) b.push(R.under);
    if (this.banners.length || this.laneBusy('stack')) b.push(R.stack);
    if (this.alertCount > 0) b.push(R.alert);
    if (this.promptOn) b.push(R.prompt);
    if (this.laneBusy('helm')) b.push(R.laneHelm);
    if (this.laneBusy('weapons')) b.push(R.laneWeapons);
    if (this.laneBusy('eng')) b.push(R.laneEng);
  }
  laneBusy(lane) { for (const m of this.msgs) if (m.lane === lane && m.vis) return true; return false; }

  // ------------------------------------------------------------ status block (3.4)

  statusBlock(s, fr) {
    const kit = this.kit, c = this.ctx, view = fr.view, t = fr.time;
    const boosts = view?.boosts?.length ? view.boosts : null;
    const x = 10, y = 62, h = boosts ? 120 : 100;
    this.R.status.h = h; this.rects.status.h = h * this.k;
    kit.panel(x, y, 292, h, COL.dim, 0.86);
    this.miniShip(s, x + 36, y + 36, t);
    // HULL
    const hf = clamp(s.hp / Math.max(1, s.maxHp), 0, 1);
    const hcol = hullColor(hf, t);
    kit.text(hf < 0.3 ? 'LOW' : 'HULL', x + 72, y + 18, 14, hf < 0.3 ? hcol : COL.label, 'left', 700);
    kit.bar(x + 122, y + 12.5, 110, 11, hf, hcol);
    kit.text(this.num('hp', Math.ceil(Math.max(0, s.hp))), x + 284, y + 18, 14, hcol, 'right', 700);
    // FORE and AFT, scaled to the biggest an arc can ever be
    const big = Math.max(1, (s.shCap || 0) * FOCUS_SHARE.fore);
    this.arcRow('FORE', 'nose', x, y + 40, s.shFore || 0, s.capFore || 0, big, s.focus === 'fore', (s.shCap || 0) > 0);
    this.arcRow('AFT', 'tail', x, y + 62, s.shAft || 0, s.capAft || 0, big, s.focus === 'aft', (s.shCap || 0) > 0);
    // ARMOR and status chips
    kit.icon('armor', x + 15, y + 84, 14, COL.armor);
    kit.text(this.num('armor', Math.round((s.armor || 0) * 100), 'ARMOR ', '%'), x + 26, y + 84, 14, COL.armor, 'left', 700);
    this.statusChips(s, x + 122, y + 84, x + 286);
    if (boosts) {
      let bx = x + 16;
      for (const b of boosts) {
        const icon = BOOST_ICON[b.id] || 'star';
        const pop = b.id === 'stuffing' && this.pillowPop > 0 ? 1 + this.pillowPop * 2 : 1;
        c.globalAlpha = b.on && !(b.id === 'stuffing' && this.pillowPop > 0) ? 1 : 0.35;
        kit.icon(icon, bx, y + 106, 16 * pop, b.on ? COL.gold : COL.label);
        c.globalAlpha = 1;
        if (!b.on) { c.beginPath(); c.moveTo(bx - 7, y + 113); c.lineTo(bx + 7, y + 99); c.strokeStyle = COL.warn; c.lineWidth = 1.5; c.stroke(); }
        bx += 24;
      }
    }
  }

  arcRow(label, icon, x, y, charge, cap, big, focused, has) {
    const kit = this.kit, c = this.ctx;
    const empty = has && charge <= 0.5;
    kit.text(label, x + 72, y, 14, COL.label, 'left', 700);
    // the wedge icon sits after the longer label (FORE) on both rows, and the bar starts after it: nothing overlaps
    const ix = x + 72 + kit.measure('FORE', 14, 700) + 8;
    kit.icon(icon, ix, y, 10, COL.shield, focused ? FILL : undefined);
    const bh = focused ? 14 : 11, by = y - bh / 2, bx = Math.max(x + 122, ix + 9), bw = x + 232 - bx;
    if (!has) { kit.bar(bx, y - 5.5, bw, 11, 0, COL.shield); kit.text('NONE', x + 284, y, 14, COL.dim, 'right', 700); return; }
    if (empty) {
      c.beginPath(); c.roundRect(bx, by, bw, bh, bh / 2); c.setLineDash(DASH45); c.strokeStyle = COL.shieldDown; c.lineWidth = 1.5; c.stroke(); c.setLineDash(NODASH);
      kit.text('DOWN', x + 284, y, 14, COL.shieldDown, 'right', 700);
      return;
    }
    kit.bar(bx, by, bw, bh, charge / big, COL.shield);
    const tx = bx + bw * clamp(cap / big, 0, 1);
    c.beginPath(); c.moveTo(tx, by - 2); c.lineTo(tx, by + bh + 2); c.strokeStyle = '#ffffff'; c.lineWidth = 1.5; c.stroke();
    if (focused) kit.text('FOCUS', x + 284, y, 12, COL.shield, 'right', 700);
  }

  statusChips(s, x, y, xMax) {
    const kit = this.kit;
    const on = this._on || (this._on = []);
    on.length = 0;
    if (s.burnT > 0) on.push('burn');
    if ((s.bubStage || 0) > 0 || s.bubT > 0) on.push('bubbled');
    if (s.stunT > 0) on.push('stun');
    if (s.jamT > 0) on.push('jammed');
    let xx = x;
    for (let i = 0; i < on.length; i++) {
      const id = on[i], word = id === 'bubbled' && s.bubStage >= 3 ? 'TRAPPED' : STATUS_WORD[id];
      const rest = (on.length - i - 1) * 18;
      const ww = 16 + kit.measure(word, 14, 700) + 8;
      kit.icon(id, xx + 7, y, 14, STATUS_COLOR[id]);
      if (xx + ww + rest <= xMax) { kit.text(word, xx + 16, y, 14, STATUS_COLOR[id], 'left', 700); xx += ww; } else xx += 18;
    }
  }

  // Mini ship: the hull silhouette with the same FORE / AFT gauge as the world (3.4, 3.6.1), nose right.
  miniShip(s, cx, cy, t) {
    const c = this.ctx, kit = this.kit;
    const pts = SIL[SIL_OF[s.hullId || s.model] || 'tri'], sc = 0.36 * (s.cls === 3 ? 1.08 : 1);
    c.beginPath();
    for (let i = 0; i < pts.length; i += 2) { const px = cx + pts[i] * sc, py = cy + pts[i + 1] * sc; if (i) c.lineTo(px, py); else c.moveTo(px, py); }
    c.closePath();
    c.fillStyle = '#2b3866'; c.fill();
    c.lineJoin = 'round'; c.lineWidth = 1.5; c.strokeStyle = '#cfe3ff'; c.stroke();
    c.beginPath(); c.moveTo(cx - 10, cy); c.lineTo(cx + 12, cy);
    c.strokeStyle = FACTION_COLOR[s.livery] || FACTION_COLOR.adv; c.lineWidth = 2.5; c.stroke();
    c.beginPath(); c.arc(cx + 8, cy, 2.4, 0, TAU); c.fillStyle = '#9ff3ff'; c.fill();
    const cap = s.shCap || 0;
    if (cap <= 0) return;
    const big = Math.max(1, cap * FOCUS_SHARE.fore), f = this.overlays.flash;
    this.flatArc(cx, cy, 24, 0, s.shFore || 0, s.capFore || 0, big, s.focus === 'fore', f.fore > 0);
    this.flatArc(cx, cy, 24, Math.PI, s.shAft || 0, s.capAft || 0, big, s.focus === 'aft', f.aft > 0);
  }
  flatArc(cx, cy, r, a, charge, cap, big, focused, flash) {
    const c = this.ctx, hs = Math.PI * 75 / 180;
    c.lineCap = 'round';
    c.beginPath(); c.arc(cx, cy, r, a - hs, a + hs);
    if (charge <= 0.5) { c.setLineDash(DASH45); c.strokeStyle = COL.shieldDown; } else c.strokeStyle = 'rgba(90,200,255,0.22)';
    c.lineWidth = 2; c.stroke(); c.setLineDash(NODASH);
    const sw = hs * clamp(charge / big, 0, 1);
    if (sw > 0.003) { c.beginPath(); c.arc(cx, cy, r, a - sw, a + sw); c.strokeStyle = flash ? '#ffffff' : COL.shield; c.lineWidth = focused ? 6 : 4; c.stroke(); }
    const cf = hs * clamp(cap / big, 0, 1);
    if (cf > 0.02) for (const e of [a - cf, a + cf]) {
      c.beginPath(); c.moveTo(cx + Math.cos(e) * (r - 4), cy + Math.sin(e) * (r - 4)); c.lineTo(cx + Math.cos(e) * (r + 4), cy + Math.sin(e) * (r + 4));
      c.strokeStyle = '#ffffff'; c.lineWidth = 1.5; c.stroke();
    }
    if (focused) for (let j = -1; j <= 1; j++) {
      const e = a + j * hs * 0.55, ox = Math.cos(e), oy = Math.sin(e), px = cx + ox * (r + 7), py = cy + oy * (r + 7);
      c.beginPath(); c.moveTo(px - ox * 2 - oy * 3, py - oy * 2 + ox * 3); c.lineTo(px + ox * 2, py + oy * 2); c.lineTo(px - ox * 2 + oy * 3, py - oy * 2 - ox * 3);
      c.strokeStyle = COL.shield; c.lineWidth = 1.5; c.stroke();
    }
  }

  // ------------------------------------------------------------ radar (3.5)

  radar(s, fr) {
    const c = this.ctx, kit = this.kit, w = fr.w, hint = fr.hint, t = fr.time;
    const cx = this.Wu - 84, cy = 136, r = 68;
    const pips = radarPips(s), jam = s.jamT > 0;
    const range = 1300 + 600 * pips, sc = r / range;
    c.save();
    c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.fillStyle = 'rgba(8,14,34,0.86)'; c.fill();
    c.clip();
    c.strokeStyle = 'rgba(120,200,255,0.16)'; c.lineWidth = 1;
    c.beginPath(); c.arc(cx, cy, r * 0.5, 0, TAU); c.moveTo(cx - r, cy); c.lineTo(cx + r, cy); c.moveTo(cx, cy - r); c.lineTo(cx, cy + r); c.stroke();
    // sweep: a pre-rendered wedge, rotated
    const sw = this.sweepSprite();
    if (sw) { c.save(); c.translate(cx, cy); c.rotate(t * 2.2); c.drawImage(sw, -r, -r, r * 2, r * 2); c.restore(); }
    // sun, planets (clamped to the rim), asteroids
    this.blipDot(cx + clampR(-s.x * sc, -s.y * sc, r - 5).x, cy + clampR(-s.x * sc, -s.y * sc, r - 5).y, 3.5, '#ffd84a');
    for (const p of w.planets) {
      const v = clampR((p.x - s.x) * sc, (p.y - s.y) * sc, r - 6);
      const col = FACTIONS[p.faction]?.color || COL.neutral;
      const near = v.in ? 4.5 : 3.2;
      c.fillStyle = col;
      c.beginPath(); c.arc(cx + v.x, cy + v.y, near, 0, TAU);
      c.arc(cx + v.x - near * 0.75, cy + v.y - near * 0.85, near * 0.42, 0, TAU);
      c.arc(cx + v.x + near * 0.75, cy + v.y - near * 0.85, near * 0.42, 0, TAU); c.fill();
      const pv = fr.view?.planets?.[p.id];
      if (pv?.role === 'ally') { c.beginPath(); c.arc(cx + v.x, cy + v.y, near + 2.2, 0, TAU); c.strokeStyle = COL.objective; c.lineWidth = 1.2; c.stroke(); }
      if (pv?.home) kit.icon('house', cx + v.x, cy + v.y - near - 5, 8, COL.objective);
    }
    if (w.asteroids) for (const a of w.asteroids) {
      const dx = (a.x - s.x) * sc, dy = (a.y - s.y) * sc;
      if (dx * dx + dy * dy < (r - 3) * (r - 3)) { c.fillStyle = 'rgba(140,132,150,0.55)'; c.fillRect(cx + dx - 0.8, cy + dy - 0.8, 1.6, 1.6); }
    }
    // mission pickups, mines, hostile rockets
    if (hint?.markers) for (const m of hint.markers) if (m.kind === 'pickup') {
      const dx = (m.x - s.x) * sc, dy = (m.y - s.y) * sc;
      if (dx * dx + dy * dy < (r - 3) * (r - 3)) this.plusBlip(cx + dx, cy + dy, 3.5, COL.pickup);
    }
    if (pips >= 2 && w.kegs) for (const k of w.kegs) if (k.mine) {
      const dx = (k.x - s.x) * sc, dy = (k.y - s.y) * sc;
      if (dx * dx + dy * dy < (r * 0.5) * (r * 0.5)) { c.beginPath(); c.moveTo(cx + dx - 2.5, cy + dy - 2.5); c.lineTo(cx + dx + 2.5, cy + dy + 2.5); c.moveTo(cx + dx + 2.5, cy + dy - 2.5); c.lineTo(cx + dx - 2.5, cy + dy + 2.5); c.strokeStyle = '#ffb02e'; c.lineWidth = 1.5; c.stroke(); }
    }
    if (w.rockets) for (const k of w.rockets) if (k.team !== 'P') {
      const dx = (k.x - s.x) * sc, dy = (k.y - s.y) * sc;
      if (dx * dx + dy * dy < (r - 2) * (r - 2)) this.blipDot(cx + dx, cy + dy, 1.6, '#ffb02e');
    }
    // ships
    const objN = hint ? (hint.objN ?? hint.targets?.length ?? 0) : 0;
    for (const sh of w.ships) {
      if (!sh.alive || sh === s || sh.gone) continue;
      const dx = (sh.x - s.x) * sc, dy = (sh.y - s.y) * sc;
      if (dx * dx + dy * dy > (r - 3) * (r - 3)) continue;
      const x = cx + dx, y = cy + dy;
      const ti = idx(hint?.targets, sh.id), prot = idx(hint?.protect, sh.id) >= 0;
      const struct = sh.immovable || sh.type === 'turret' || sh.type === 'outpost' || sh.type === 'gen';
      const col = sh.team === 'E' ? COL.enemy : sh.team === 'P' ? COL.ally : COL.neutral;
      if (struct) { const q = sh.type === 'gen' ? 3 : 5; c.fillStyle = col; c.fillRect(x - q / 2, y - q / 2, q, q); }
      else if (sh.team === 'E') {
        const q = sh.boss ? 8 : 5;
        diamondPath(c, x, y, q / 2 + 0.5); c.fillStyle = COL.enemy; c.fill();
        if (sh.boss) { c.beginPath(); c.arc(x, y, q / 2 + 3, 0, TAU); c.strokeStyle = COL.enemy; c.lineWidth = 1.2; c.stroke(); }
      } else if (sh.team === 'P') {
        c.beginPath(); c.arc(x, y, 2.25, 0, TAU); c.fillStyle = COL.ally; c.fill();
        if (prot) { c.beginPath(); c.arc(x, y, 4.5, 0, TAU); c.strokeStyle = COL.ally; c.lineWidth = 1.2; c.stroke(); }
      } else { c.beginPath(); c.arc(x, y, 2, 0, TAU); c.strokeStyle = COL.neutral; c.lineWidth = 1.2; c.stroke(); }
      if (ti >= 0 && ti < objN) { c.strokeStyle = COL.objective; c.lineWidth = 1.2; c.strokeRect(x - 5, y - 5, 10, 10); }
    }
    // the objective point, clamped to the rim and rotating
    if (hint?.point) {
      const v = clampR((hint.point.x - s.x) * sc, (hint.point.y - s.y) * sc, r - 6);
      c.save(); c.translate(cx + v.x, cy + v.y); c.rotate(t * 2);
      c.fillStyle = COL.objective; c.fillRect(-3.5, -3.5, 7, 7); c.strokeStyle = 'rgba(5,8,22,0.8)'; c.lineWidth = 1; c.strokeRect(-3.5, -3.5, 7, 7); c.restore();
    }
    // us
    c.save(); c.translate(cx, cy); c.rotate(s.a);
    c.beginPath(); c.moveTo(6.5, 0); c.lineTo(-4.5, -4.5); c.lineTo(-2.5, 0); c.lineTo(-4.5, 4.5); c.closePath(); c.fillStyle = '#ffffff'; c.fill(); c.restore();
    // static at zero RADAR or while jammed (no Math.random in the hot path: a cheap time hash)
    if (pips === 0 || jam) {
      c.fillStyle = jam ? 'rgba(199,166,255,0.22)' : 'rgba(160,190,255,0.18)';
      const seed = Math.floor(t * 20);
      for (let i = 0; i < 60; i++) { const h1 = hash(seed * 131 + i * 7), h2 = hash(seed * 17 + i * 13); c.fillRect(cx - r + h1 * r * 2, cy - r + h2 * r * 2, 3, 1.5); }
    }
    c.restore();
    c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.strokeStyle = 'rgba(90,209,255,0.75)'; c.lineWidth = 1.5; c.stroke();
    c.beginPath(); c.arc(cx, cy, r + 3, 0, TAU); c.strokeStyle = 'rgba(90,209,255,0.18)'; c.lineWidth = 1; c.stroke();
    if (this._radarR !== range) { this._radarR = range; this._radarS = `RADAR ${(range / 1000).toFixed(1)}k`; }
    const cap = jam ? 'RADAR JAMMED' : pips === 0 ? 'RADAR LOW' : this._radarS;
    kit.text(cap, cx, 216, 14, jam ? STATUS_COLOR.jammed : pips === 0 ? COL.warn : COL.dim, 'center', 700);
  }
  blipDot(x, y, r, col) { const c = this.ctx; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = col; c.fill(); }
  plusBlip(x, y, s, col) { const c = this.ctx; c.beginPath(); c.moveTo(x - s, y); c.lineTo(x + s, y); c.moveTo(x, y - s); c.lineTo(x, y + s); c.strokeStyle = col; c.lineWidth = 1.6; c.stroke(); }
  sweepSprite() {
    if (this._sweep) return this._sweep;
    const n = Math.max(32, Math.round(136 * this.k * this.dpr));
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(n, n) : typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: n, height: n }) : null;
    if (!cv) return null;
    const g = cv.getContext('2d'), grad = g.createConicGradient(0, n / 2, n / 2);
    grad.addColorStop(0, 'rgba(90,209,255,0)'); grad.addColorStop(0.88, 'rgba(90,209,255,0)'); grad.addColorStop(1, 'rgba(90,209,255,0.32)');
    g.fillStyle = grad; g.fillRect(0, 0, n, n);
    return (this._sweep = cv);
  }

  // ------------------------------------------------------------ under-bar slot (3.14)

  underBar(fr) {
    const hint = fr.hint, kit = this.kit, c = this.ctx, t = fr.time;
    if (!hint) return;
    const cx = this.Wu / 2;
    const susp = hint.susp > 0 || this.spotted > 0;
    const tm = hint.timer;
    if (tm) {
      const x = susp ? cx - 216 : cx - 106, y = 60, w = 212, h = 24;
      const col = TIMER_COLOR[tm.kind] || COL.objective;
      const urgent = tm.kind !== 'bonus' && tm.left <= 10;
      const a = urgent ? 0.6 + 0.4 * (0.5 + 0.5 * Math.cos(t * TAU * 2)) : 1;
      c.globalAlpha = a;
      c.beginPath(); c.roundRect(x, y, w, h, 12); c.fillStyle = 'rgba(8,12,30,0.92)'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = col; c.stroke();
      kit.icon(tm.kind === 'bonus' ? 'star' : tm.kind === 'pressure' ? 'hourglass' : 'clock', x + 15, y + 12, 15, col);
      const label = tm.label || (tm.kind === 'bonus' ? 'BONUS' : tm.kind === 'hard' ? 'TIME LEFT' : '');
      kit.text(kit.fit(label, 120, 12, 700), x + 28, y + 12.5, 12, col, 'left', 700);
      kit.text(this.clock(tm.left), x + w - 10, y + 12.5, 18, '#ffffff', 'right', 700);
      c.globalAlpha = 1;
    }
    if (susp) {
      const x = tm ? cx + 4 : cx - 85, y = 60, w = 170, h = 24, v = clamp(hint.susp || 0, 0, 1);
      c.beginPath(); c.roundRect(x, y, w, h, 12); c.fillStyle = 'rgba(8,12,30,0.92)'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = v > 0.6 || this.spotted > 0 ? COL.enemy : COL.ordnance; c.stroke();
      kit.icon('eye', x + 16, y + 12, 16, this.spotted > 0 ? COL.enemy : COL.ordnance);
      if (this.spotted > 0 || v >= 1) kit.text('SPOTTED!', x + 36, y + 12.5, 14, COL.enemy, 'left', 700);
      else {
        const q = Math.round(v * 16);
        if (this._suspQ !== q) { this._suspQ = q; this._suspC = mixHex(0xffb02e, 0xff5a4a, q / 16); }
        kit.bar(x + 36, y + 7, 120, 10, v, this._suspC);
      }
    }
  }

  // ------------------------------------------------------------ stack lane: banners and shared messages (3.10, 3.11)

  stackLane(fr) {
    const b = this.banners[0];
    if (b) this.drawBanner(b, fr);
    else this.drawLane('stack', fr);
  }

  drawBanner(b, fr) {
    const kit = this.kit, c = this.ctx, R = this.R.stack, cx = R.x + R.w / 2, hint = fr.hint;
    const pop = b.t < 0.15 ? 1.12 - 0.8 * b.t : 1;
    const a = b.t > b.life - 0.3 ? Math.max(0, (b.life - b.t) / 0.3) : Math.min(1, b.t / 0.08 + 0.2);
    c.globalAlpha = a;
    c.beginPath(); c.roundRect(R.x + 40, R.y + 4, R.w - 80, R.h - 8, 16); c.fillStyle = 'rgba(5,8,22,0.5)'; c.fill();
    c.save(); c.translate(cx, R.y + R.h / 2); c.scale(pop, pop); c.translate(-cx, -(R.y + R.h / 2));
    const y0 = R.y;
    if (b.kind === 'stage') {
      if (b.l1 == null) { const n = hint?.stage ?? (b.idx ?? 0) + 1; b.l1 = `STAGE ${n} OF ${hint?.stages ?? n}`; b.l2 = kit.fit(hint?.text || '', R.w - 40, 24, 700); }
      kit.outlined(b.l1, cx, y0 + 30, 14, COL.label);
      kit.outlined(b.l2, cx, y0 + 60, 24, COL.objective);
    } else if (b.kind === 'bonus') {
      if (b.won) kit.outlined(b.l1 || (b.l1 = kit.fit(`BONUS! +${b.gold} gold: ${b.text}`, R.w - 40, 18, 700)), cx, y0 + 49, 18, COL.good);
      else kit.outlined('Bonus missed.', cx, y0 + 49, 16, COL.dim);
    } else if (b.kind === 'done') {
      kit.outlined('MISSION COMPLETE!', cx, y0 + 28, 34, COL.good);
      const who = FACTIONS[b.giver]?.name;
      const line = b.line || (b.line = kit.fit(`+${b.gold} gold` + (who && b.repUp ? ` · ${who} like you more` : ''), R.w - 40, 16, 700));
      kit.outlined(line, cx, y0 + 60, 16, '#ffffff');
      if (nPlayers(fr) >= 2 && fr.opts?.reminders !== false) {
        const txt = 'Want a turn at another station?', chips = fr.opts?.hints === false ? null : fr.chips?.('crew');
        const tw = kit.measure(txt, 14, 700);
        let cw = 0; if (chips) for (const ch of chips) cw += kit.chipWidth(ch, GLYPH) + 4;
        let x = cx - (20 + tw + 6 + cw) / 2;
        kit.icon('swap', x + 8, y0 + 85, 16, COL.objective); x += 20;
        kit.outlined(txt, x, y0 + 85, 14, COL.objective, 'left'); x += tw + 6;
        if (chips) for (const ch of chips) x += kit.chip(ch, x, y0 + 85, GLYPH) + 4;
      } else if (b.bonusWon) kit.outlined('Bonus won too!', cx, y0 + 85, 14, COL.objective);
    } else if (b.kind === 'fail') {
      kit.outlined('MISSION FAILED', cx, y0 + 40, 30, COL.warn);
      kit.outlined('Shake it off, crew. You can try again!', cx, y0 + 70, 15, '#ffd9cf');
    } else if (b.kind === 'wave') {
      kit.outlined(b.l1 || (b.l1 = `WAVE ${b.n} OF ${b.of}`), cx, y0 + 49, 24, COL.ordnance);
    }
    c.restore();
    c.globalAlpha = 1;
  }

  // ------------------------------------------------------------ message pills (3.11)

  drawLane(lane, fr) {
    const R = this.lanes[lane], kit = this.kit, c = this.ctx;
    const stack = lane === 'stack';
    const maxW = R.w;
    // visible messages of this lane, oldest first; stack lane fills downward, role lanes stack up from the bottom
    let n = 0;
    const vis = this._vis || (this._vis = []);
    vis.length = 0;
    for (const m of this.msgs) if (m.lane === lane && m.vis) vis.push(m);
    n = vis.length;
    if (!n) return;
    let y = stack ? R.y : R.y + R.h;
    if (lane === 'weapons' && fr.hint?.holdFire && (fr.hold?.safeFire > 0 || fr.hold?.safeHeavy > 0)) y -= 36;   // the dock's HOLD FIRE pill
    if (!stack) for (let i = 0; i < n; i++) { this.layout(vis[i], maxW, fr); y -= vis[i].lay.h + (i ? 6 : 0); }
    for (let i = 0; i < n; i++) {
      const m = vis[i];
      this.layout(m, maxW, fr);
      const L = m.lay;
      const fade = m.done ? 1 : m.t < 0.2 ? m.t / 0.2 : m.t > m.life - 0.7 ? Math.max(0, (m.life - m.t) / 0.7) : 1;
      const slide = m.t < 0.2 ? (1 - m.t / 0.2) * 8 : 0;
      c.globalAlpha = fade;
      const x = stack ? R.x + (R.w - L.w) / 2 : R.x + (R.w - L.w) / 2;
      this.pill(m, L, x, y + slide, lane, fr);
      c.globalAlpha = 1;
      y += L.h + 6;
    }
  }

  // Wraps a message into at most two lines of words and chips (built once per message and chip set).
  layout(m, maxW, fr) {
    const hints = fr.opts?.hints !== false;
    if (m.lay && m.layW === maxW && m.layH === hints) return m.lay;
    const kit = this.kit;
    const items = [];
    let tight = false;   // the next item touches the previous one (no space between)
    for (const sg of m.segs) {
      if (typeof sg === 'string') {
        const words = sg.split(' ');
        for (let j = 0; j < words.length; j++) {
          if (words[j]) items.push({ s: words[j], w: kit.measure(words[j], 14, 700), g: j === 0 && tight && items.length > 0 });
        }
        tight = !sg.endsWith(' ');
      } else {
        const labels = hints ? fr.chips?.(sg.verb) : null;   // a token without a chip just disappears
        if (labels) for (let j = 0; j < labels.length; j++) items.push({ chip: labels[j], w: kit.chipWidth(labels[j], GLYPH) + 2, g: false });
        tight = true;
      }
    }
    for (let i = 0; i < items.length; i++) if (items[i].chip && i > 0 && !items[i - 1].chip && /[(]$/.test(items[i - 1].s)) items[i].g = true;
    const pad = 12, icon = 20, avail = maxW - pad * 2 - icon - (m.coach ? 6 : 0);
    const space = kit.measure(' ', 14, 700);
    const lines = [[]], widths = [0];
    for (const it of items) {
      let li = lines.length - 1;
      const add = (lines[li].length && !it.g ? space : 0) + it.w;
      if (widths[li] + add > avail && lines[li].length) {
        if (lines.length === 2) { lines[li].push(it); widths[li] += add; continue; }
        lines.push([]); widths.push(0); li++;
        lines[li].push(it); widths[li] = it.w;
      } else { lines[li].push(it); widths[li] += add; }
    }
    // cut the second line with "…"
    if (lines.length === 2 && widths[1] > avail) {
      const l = lines[1];
      while (l.length > 1 && widths[1] > avail - kit.measure('…', 14, 700)) { const it = l.pop(); widths[1] -= it.w + (it.g ? 0 : space); }
      l.push({ s: '…', w: kit.measure('…', 14, 700), g: true }); widths[1] += kit.measure('…', 14, 700);
    }
    const inner = Math.max(...widths);
    m.lay = { lines, widths, w: Math.min(maxW, inner + pad * 2 + icon + (m.coach ? 6 : 0)), h: lines.length > 1 ? 46 : 28 };
    m.layW = maxW; m.layH = hints;
    return m.lay;
  }

  pill(m, L, x, y, lane, fr) {
    const kit = this.kit, c = this.ctx;
    const role = lane === 'stack' ? null : lane;
    const col = role ? ROLE_COLOR[role] : m.coach ? COL.objective : TONE_COLOR[m.tone] || COL.info;
    const tcol = m.coach ? '#eef3ff' : col;
    c.beginPath(); c.roundRect(x, y, L.w, L.h, 12);
    c.fillStyle = 'rgba(8,12,30,0.94)'; c.fill();
    c.lineWidth = 1.5; c.strokeStyle = col; c.stroke();
    let ix = x + 12;
    if (m.coach) { c.save(); c.beginPath(); c.roundRect(x, y, L.w, L.h, 12); c.clip(); c.fillStyle = col; c.fillRect(x, y, 4, L.h); c.restore(); ix += 6; }
    const icon = m.icon || (role ? ROLE_ICON[role] : TONE_ICON[m.tone] || 'info');
    kit.icon(icon, ix + 7, y + L.h / 2, 14, col);
    const tx = ix + 20, sp = kit.measure(' ', 14, 700);
    const lh = 20, y0 = y + L.h / 2 - (L.lines.length - 1) * lh / 2;
    for (let li = 0; li < L.lines.length; li++) {
      let xx = tx;
      const yy = y0 + li * lh;
      const line = L.lines[li];
      for (let j = 0; j < line.length; j++) {
        const it = line[j];
        if (j && !it.g) xx += sp;
        if (it.chip) xx += kit.chip(it.chip, xx + 1, yy, GLYPH) + 2; else { kit.text(it.s, xx, yy + 0.5, 14, tcol, 'left', 700); xx += it.w; }
      }
    }
    if (m.done) {
      const a = clamp(m.done / 0.6, 0, 1);
      c.globalAlpha *= a;
      c.beginPath(); c.roundRect(x, y, L.w, L.h, 12); c.fillStyle = 'rgba(20,60,36,0.85)'; c.fill();
      kit.icon('tick', x + L.w / 2 - 26, y + L.h / 2, 18, COL.good);
      kit.text('Nice!', x + L.w / 2 - 12, y + L.h / 2 + 0.5, 16, COL.good, 'left', 700);
    }
  }

  roleLanes(fr) { this.drawLane('helm', fr); this.drawLane('weapons', fr); this.drawLane('eng', fr); }

  // ------------------------------------------------------------ alert lane (3.11)

  alertLane(s, fr) {
    const kit = this.kit, c = this.ctx, R = this.R.alert, cx = R.x + R.w / 2, t = fr.time, hint = fr.hint;
    const list = this._alerts || (this._alerts = []);
    list.length = 0;
    if (s?.alive) {
      if (this.arcDownT.fore > 0) list.push(SHIELD_DOWN.fore, COL.shieldDown);
      if (this.arcDownT.aft > 0) list.push(SHIELD_DOWN.aft, COL.shieldDown);
      if (this.flare > 0) list.push(this.num('flare', Math.ceil(this.flare), 'FLARE in ', ': strong shield to the sun!'), COL.ordnance);
      const tm = hint?.timer;
      if (tm && tm.kind !== 'bonus' && tm.left <= 10 && tm.left > 0) list.push('#digits', TIMER_COLOR[tm.kind]);
      if (s.sunWarn) list.push('TOO HOT! Fly away from the sun!', COL.caution);
      if (s.edgeWarn) list.push('Edge of the galaxia. Turn back!', COL.info);
      if (this.overlays.outsideZone) list.push('Back in the zone!', COL.objective);
    }
    this.alertCount = list.length / 2;
    if (!list.length) return;
    // at most two text lines; the countdown digits stand beside them (centred when alone)
    const show = this._show || (this._show = []);
    show.length = 0;
    let digits = -1;
    for (let i = 0; i < list.length; i += 2) { if (list[i] === '#digits') digits = i; else if (show.length < 2) show.push(i); }
    const blink = Math.sin(t * 9) > -0.4;
    const both = digits >= 0 && show.length > 0;
    const tw = both ? R.w - 90 : R.w;
    let lw = 0;
    if (both) for (let j = 0; j < show.length; j++) lw = Math.max(lw, Math.min(tw, kit.measure(list[show[j]], 18, 700)));
    const tx = both ? cx + 26 : cx;
    if (digits >= 0) {
      const left = Math.ceil(hint.timer.left);
      c.globalAlpha = 0.7 + 0.3 * Math.cos(t * TAU * 2);
      kit.outlined(this.num('digits', left), both ? tx - lw / 2 - 30 : cx, R.y + R.h / 2, 34, list[digits + 1]);
      c.globalAlpha = 1;
    }
    for (let j = 0; j < show.length; j++) {
      const i = show[j], str = list[i], col = list[i + 1];
      if (!blink && str !== SHIELD_DOWN.fore && str !== SHIELD_DOWN.aft) continue;
      const y = show.length === 1 ? R.y + R.h / 2 : R.y + 10 + j * 20;
      kit.outlined(kit.fit(str, tw, 18, 700), tx, y, 18, col);
    }
  }

  // ------------------------------------------------------------ prompt lane (3.6.3, 3.14)

  promptLane(s, fr) {
    const kit = this.kit, R = this.R.prompt, cx = R.x + R.w / 2, cy = R.y + R.h / 2, w = fr.w;
    this.promptOn = false;
    if (!s?.alive) return;
    const b = this.overlays.board;
    if (b) { this.promptOn = true; kit.outlined(this.num('board', Math.ceil(b.left), 'BOARDING ', 's'), cx, cy, 18, COL.objective); return; }
    const p = w.nearPlanet;
    if (p && fr.canHail) {
      this.promptOn = true;
      const chips = fr.opts?.hints === false ? null : fr.chips?.('hail');
      const ch = chips?.[0];
      let size = 18;
      if (this._hailP !== p || this._hailCh !== ch) { this._hailP = p; this._hailCh = ch; this._hailB = ch ? ` to hail ${p.name}` : p.name; }
      const a = ch ? 'Press ' : 'Ready to hail ', bTxt = this._hailB;
      let tw = 0;
      for (; size > 14; size -= 0.5) { tw = kit.measure(a, size, 700) + kit.measure(bTxt, size, 700) + (ch ? kit.chipWidth(ch) + 8 : 0); if (tw <= R.w) break; }
      tw = kit.measure(a, size, 700) + kit.measure(bTxt, size, 700) + (ch ? kit.chipWidth(ch) + 8 : 0);
      let x = cx - tw / 2;
      kit.outlined(a, x, cy, size, COL.helm, 'left'); x += kit.measure(a, size, 700);
      if (ch) { x += 4; x += kit.chip(ch, x, cy) + 4; }
      kit.outlined(bTxt, x, cy, size, COL.helm, 'left');
    } else if (p && w.hostilesNear) {
      this.promptOn = true;
      kit.outlined("Can't dock: enemies near", cx, cy, 16, COL.warn);
    }
  }

  // ------------------------------------------------------------ ship destroyed (3.10)

  destroyed(fr) {
    const kit = this.kit, c = this.ctx, R = this.R.free;
    c.fillStyle = 'rgba(30,0,0,0.45)'; c.fillRect(R.x, R.y, R.w, R.h);
    const cy = R.y + R.h / 2;
    kit.outlined('SHIP DESTROYED', R.x + R.w / 2, cy - 20, 44, COL.offline);
    kit.outlined('Calling the space tow truck...', R.x + R.w / 2, cy + 26, 20, '#ffd9cf');
  }

  // ------------------------------------------------------------ top bar (3.2)

  topBar(fr) {
    const kit = this.kit, c = this.ctx, w = fr.w, cs = w.c, view = fr.view, Wu = this.Wu, t = fr.time;
    c.fillStyle = 'rgba(6,9,24,0.92)'; c.fillRect(0, 0, Wu, 26);
    c.fillStyle = 'rgba(14,20,46,0.92)'; c.fillRect(0, 26, Wu, 26);
    c.fillStyle = 'rgba(255,255,255,0.05)'; c.fillRect(0, 26, Wu, 1);
    const ally = view?.ally || null;
    c.fillStyle = ally ? FACTIONS[ally]?.color || COL.dim : 'rgba(120,150,255,0.35)'; c.fillRect(0, 51, Wu, 1);
    // Row A, left: gold, rations, cells, ordnance
    let x = 12;
    if (cs) {
      const s = w.player, cls = s?.cls || s?.hull?.cls || 1;
      const caps = fr.caps || { rations: 6 + 4 * cls, cells: 2 + cls, ordnance: [8, 12, 16][cls - 1] || 8 };
      x = this.stat('coin', this.num('gold', cs.gold | 0), x, COL.gold, COL.gold);
      x = this.stat('cookie', this.num2('rat', cs.rations | 0, caps.rations), x, cs.rations > 0 ? '#ffffff' : COL.offline, '#ffd9a8');
      x = this.stat('battery', this.num2('cel', cs.cells | 0, caps.cells), x, COL.cell, COL.cell);
      const hv = s?.tech?.heavy?.id;
      if (hv && (TECH[hv]?.usesOrdnance ?? USES_ORD[hv])) {
        const o = cs.ordnance | 0;
        x = this.stat('rocket', this.num2('ord', o, caps.ordnance), x, o > 0 ? COL.ordnance : COL.offline, COL.ordnance);
        if (!o) { kit.text('EMPTY', x - 8, 13, 12, COL.offline, 'left', 700); x += kit.measure('EMPTY', 12, 700) + 6; }
      }
    }
    // allegiance banner
    if (view?.banner) {
      x += 20 - 14;
      const bw = kit.measure(view.banner, 12, 700);
      if (ally) {
        c.beginPath(); c.roundRect(x - 4, 3, bw + 34, 20, 10); c.fillStyle = 'rgba(255,226,122,0.08)'; c.fill();
        c.lineWidth = 1.5; c.strokeStyle = COL.objective; c.stroke();
        kit.emblem(ally, x + 9, 13, 18);
      } else kit.icon('hand', x + 9, 13, 16, COL.neutral);
      kit.text(view.banner, x + 22, 13.5, 12, ally ? FACTIONS[ally]?.color || '#fff' : COL.neutral, 'left', 700);
    }
    // reputation chips, right
    if (view?.chips) {
      const n = view.chips.length;
      for (let i = 0; i < n; i++) this.repChip(view.chips[i], Wu - 12 - (n - i) * 96 - (n - 1 - i) * 6, 2, t, view.crown);
    }
    this.objectiveStrip(fr);
  }

  stat(icon, str, x, col, icol) {
    const kit = this.kit;
    kit.icon(icon, x + 8, 13, 16, icol);
    kit.text(str, x + 20, 13.5, 14, col, 'left', 700);
    return x + 20 + kit.measure(str, 14, 700) + 14;
  }

  repChip(ch, x, y, t, crown) {
    const kit = this.kit, c = this.ctx, F = FACTIONS[ch.faction];
    const w = 96, h = 22;
    const pulse = ch.pledgeReady ? 1 + 0.04 * (1 - Math.cos(t * TAU)) : 1;
    c.save();
    if (pulse !== 1) { c.translate(x + w / 2, y + h / 2); c.scale(pulse, pulse); c.translate(-(x + w / 2), -(y + h / 2)); }
    c.beginPath(); c.roundRect(x, y, w, h, 11); c.fillStyle = F?.dark || '#1d2540'; c.fill();
    const flash = this.chipFlash[ch.faction] || 0;
    if (flash > 0) { c.globalAlpha = flash / 0.4; c.fillStyle = '#ffffff'; c.fill(); c.globalAlpha = 1; }
    if (ch.role === 'ally') { c.lineWidth = 1.5; c.strokeStyle = COL.objective; c.stroke(); }
    else { c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,0.18)'; c.stroke(); }
    kit.emblem(ch.faction, x + 12, y + 11, 16);
    if (ch.tier === 'HOSTILE') { c.beginPath(); c.moveTo(x + 5, y + 4); c.lineTo(x + 19, y + 18); c.moveTo(x + 19, y + 4); c.lineTo(x + 5, y + 18); c.strokeStyle = COL.enemy; c.lineWidth = 2; c.stroke(); }
    const word = ch.tier || '', ww = kit.measure(word, 12, 700), wx = x + 24;
    kit.text(word, wx, y + 9, 12, TIER_COLOR[word] || COL.label, 'left', 700);
    // the bar under the word: filled to bar, white tick at cap, padlock closing its right end on locked chips
    const by = y + 16, bw = Math.max(30, ww);
    c.fillStyle = 'rgba(255,255,255,0.16)'; c.fillRect(wx, by, bw, 2.5);
    c.fillStyle = TIER_COLOR[word] || COL.label; c.fillRect(wx, by, bw * clamp(ch.bar ?? 0.5, 0, 1), 2.5);
    if (ch.cap != null) { const tx = wx + bw * clamp(ch.cap, 0, 1); c.fillStyle = '#ffffff'; c.fillRect(tx - 0.75, by - 1.5, 1.5, 5.5); }
    if (ch.locked) kit.icon('lock', wx + bw + 5, by, 9, COL.label);
    // stickers on the top-right corner: ally star(s), rival or enemy swords, the oath-ready star
    const sx = x + w - 5, sy = y + 6;
    if (ch.pledgeReady) this.sticker('star', sx, sy, COL.ink, COL.objective);
    else if (ch.role === 'ally') { this.sticker('star', sx, sy, COL.ink, COL.objective); if (crown) this.sticker('star', sx - 14, sy, COL.ink, COL.objective); }
    else if (ch.role === 'rival' || ch.role === 'enemy') this.sticker('swords', sx, sy, ch.role === 'enemy' ? '#ffffff' : COL.ink, ch.role === 'enemy' ? COL.enemy : COL.label);
    c.restore();
    // rep change floats down from the chip
    for (const f of this.repFloats) if (f.f === ch.faction) {
      const a = 1 - f.t / 1.5;
      c.globalAlpha = clamp(a * 1.5, 0, 1);
      kit.outlined(f.s, x + w / 2, y + h + 10 + f.t * 18, 14, f.d > 0 ? COL.good : COL.warn);
      c.globalAlpha = 1;
    }
  }

  sticker(icon, x, y, col, fill) {
    const c = this.ctx;
    c.beginPath(); c.arc(x, y, 6.5, 0, TAU); c.fillStyle = fill; c.fill(); c.lineWidth = 1.2; c.strokeStyle = 'rgba(5,8,22,0.8)'; c.stroke();
    this.kit.icon(icon, x, y, 9.5, col);
  }

  // Row B: the objective strip (3.2, 3.14).
  objectiveStrip(fr) {
    const kit = this.kit, c = this.ctx, hint = fr.hint, Wu = this.Wu, cx = Wu / 2, y = 39, t = fr.time;
    if (!hint) { kit.text('No mission. Hail a planet to find work.', cx, y, 14, COL.dim, 'center', 600); return; }
    // left: title and stage pips
    const st = this._strip || (this._strip = { title: null, stages: -1, T: '', text: null, max: -1, X: '' });
    if (st.title !== hint.title || st.stages !== hint.stages) { st.title = hint.title; st.stages = hint.stages; st.T = kit.fit(String(hint.title || '').toUpperCase(), 334 - 14 * (hint.stages || 1), 12, 700); }
    const title = st.T;
    kit.text(title, 12, y, 12, COL.dim, 'left', 700);
    let px = 12 + kit.measure(title, 12, 700) + 10;
    const n = hint.stages || 0, cur = hint.stage || 1;
    for (let i = 1; i <= n && px < 340; i++, px += 13) {
      c.beginPath(); c.arc(px + 4, y, 4, 0, TAU);
      if (i < cur) { c.fillStyle = COL.good; c.fill(); kit.icon('tick', px + 4, y, 7, COL.ink, LW26); }
      else if (i === cur) { c.lineWidth = 2; c.strokeStyle = COL.objective; c.globalAlpha = 0.6 + 0.4 * Math.sin(t * 5); c.stroke(); c.globalAlpha = 1; }
      else { c.lineWidth = 1.5; c.strokeStyle = '#55607f'; c.stroke(); }
    }
    // centre: stage chip, objective, count, progress line
    const stageStr = this.num2('stg', cur, n || 1);
    const cnt = hint.count ? this.count(hint.count) : null;
    const chipW = kit.measure(stageStr, 14, 700) + 12;
    const maxText = 560 - chipW - 8 - (cnt ? kit.measure(cnt, 14, 700) + 10 : 0);
    if (st.text !== hint.text || st.max !== maxText) { st.text = hint.text; st.max = maxText; st.X = kit.fit(hint.text || '', maxText, 16, 700); }
    const text = st.X;
    const tw = kit.measure(text, 16, 700);
    const total = chipW + 8 + tw + (cnt ? 10 + kit.measure(cnt, 14, 700) : 0);
    let x = cx - total / 2;
    c.beginPath(); c.roundRect(x, y - 9, chipW, 18, 5); c.fillStyle = COL.objective; c.fill();
    kit.text(stageStr, x + chipW / 2, y + 0.5, 14, COL.ink, 'center', 700);
    x += chipW + 8;
    kit.text(text, x, y, 16, COL.objective, 'left', 700);
    c.fillStyle = 'rgba(255,226,122,0.18)'; c.fillRect(x, y + 10, tw, 3);
    c.fillStyle = COL.objective; c.fillRect(x, y + 10, tw * clamp(hint.prog || 0, 0, 1), 3);
    x += tw + 10;
    if (cnt) kit.text(cnt, x, y, 14, '#ffffff', 'left', 700);
    // right: the bonus
    const b = hint.bonus;
    if (b && b.text) {
      const gold = b.gold ? this.num('bgold', b.gold, '+') : '';
      const gw = gold ? kit.measure(gold, 12, 700) + 18 : 0;
      const bt = kit.fit(b.text, 334 - 22 - gw, 12, 700), bw = kit.measure(bt, 12, 700);
      let bx = Wu - 12 - (16 + bw + gw);
      const col = b.state === 'won' ? COL.good : b.state === 'lost' ? COL.dim : COL.objective;
      c.globalAlpha = b.state === 'open' || !b.state ? 0.8 : 1;
      kit.icon(b.state === 'lost' ? 'cross' : 'star', bx + 6, y, 13, col, b.state === 'won' || b.state === 'lost' ? undefined : HOLLOW);
      bx += 16;
      kit.text(bt, bx, y, 12, col, 'left', 700);
      if (b.state === 'lost') { c.fillStyle = col; c.fillRect(bx, y, bw, 1.5); }
      bx += bw + 6;
      if (b.state === 'won') kit.icon('tick', bx + 6, y, 13, COL.good);
      else if (gold) { kit.icon('coin', bx + 6, y, 12, COL.gold); kit.text(gold, bx + 14, y, 12, COL.objective, 'left', 700); }
      c.globalAlpha = 1;
    }
  }

  count(cn) {
    if (cn.need == null) return this.num('cnt', cn.have, '', ' left');
    return this.num3('cnt2', cn.have, cn.need, cn.label);
  }

  // ------------------------------------------------------------ cached strings for numbers

  num(key, v, pre = '', post = '') {
    let e = this._str.get(key);
    if (!e) { e = { v: NaN, pre: '', post: '', s: '' }; this._str.set(key, e); }
    if (e.v !== v || e.pre !== pre || e.post !== post) { e.v = v; e.pre = pre; e.post = post; e.s = pre + v + post; }
    return e.s;
  }
  num2(key, a, b) {
    let e = this._str.get(key);
    if (!e) { e = { a: NaN, b: NaN, s: '' }; this._str.set(key, e); }
    if (e.a !== a || e.b !== b) { e.a = a; e.b = b; e.s = `${a}/${b}`; }
    return e.s;
  }
  num3(key, a, b, l) {
    let e = this._str.get(key);
    if (!e) { e = { a: NaN, b: NaN, l: null, s: '' }; this._str.set(key, e); }
    if (e.a !== a || e.b !== b || e.l !== l) { e.a = a; e.b = b; e.l = l; e.s = `${a}/${b}${l ? ' ' + l : ''}`; }
    return e.s;
  }
  clock(left) {
    const s = Math.max(0, Math.ceil(left));
    let e = this._str.get('clock');
    if (!e) { e = { v: -1, s: '' }; this._str.set('clock', e); }
    if (e.v !== s) { e.v = s; e.s = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
    return e.s;
  }
}

// ------------------------------------------------------------ helpers

const GLYPH = { glyph: true };
const _cr = { x: 0, y: 0, in: true };
function clampR(dx, dy, r) {
  const d = Math.hypot(dx, dy);
  if (d > r) { _cr.x = (dx * r) / d; _cr.y = (dy * r) / d; _cr.in = false; } else { _cr.x = dx; _cr.y = dy; _cr.in = true; }
  return _cr;
}
function idx(list, id) { if (!list) return -1; for (let i = 0; i < list.length; i++) if (list[i] === id) return i; return -1; }
function diamondPath(c, x, y, s) { c.beginPath(); c.moveTo(x, y - s); c.lineTo(x + s, y); c.lineTo(x, y + s); c.lineTo(x - s, y); c.closePath(); }
function hash(n) { n = (n ^ 61) ^ (n >>> 16); n = (n + (n << 3)) | 0; n ^= n >>> 4; n = Math.imul(n, 0x27d4eb2d); n ^= n >>> 15; return (n >>> 0) / 4294967296; }
function mixHex(a, b, f) {
  const r = Math.round(((a >> 16) & 255) * (1 - f) + ((b >> 16) & 255) * f), g = Math.round(((a >> 8) & 255) * (1 - f) + ((b >> 8) & 255) * f), bl = Math.round((a & 255) * (1 - f) + (b & 255) * f);
  return `rgb(${r},${g},${bl})`;
}
// Seated players: fr.players is a count or G.players (an array the dock also reads).
const nPlayers = (fr) => (Array.isArray(fr.players) ? fr.players.length : fr.players || 1);
