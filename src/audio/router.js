// AudioRouter: sim events → sounds, and once per frame the loops, the muffle, the repeating cues and the music mood
// from world state (60 8, 90 §6 and 8.7). v1's pickMood grown up.
//
// Exports
//   AudioRouter   new AudioRouter(audio)   `audio` is a GameAudio (engine.js), or anything with its methods.
//     event(ev, w?)               Every event of 90 §6, in order, once per rendered frame (main.js fans them out to
//                                 scene, HUD and audio). `w` defaults to the world of the last frame() call. v1
//                                 events the sim still emits (bump, ramStart, questDone, noammo, shot missile/decoy)
//                                 keep their v1 sounds until the sim stops emitting them.
//     frame(w, dt, view, mode)    Once per rendered frame, after the events. `view` = { x, y, halfW }: the point the
//                                 shared camera looks at and half the view's width in world units (stereo pan of
//                                 world sounds); null centres on the crew's ship. `mode`: 'play' (default), 'paused'
//                                 (loops off, cues hold) or 'title' (title mood, loops off; `w` may be null).
//     at(name, x, y, vol = 1, a)  A world sound the renderer times itself (home-port fireworks, the sun's glint).
//     reset()                     New game, load or quit: loops off, cues and timers cleared.
//     log                         Set it to an array to collect 'event → sound' strings for every cue (dev pages).
//
// Reads (never writes): w.player, w.ships (core.isThreat, boss, ai.phaseIdx, faction, skin, tech), w.beams (i < n),
// w.flames, w.wells, w.props (next beacons), w.dialog, w.c (homePort, mission giver, hint timer and suspicion),
// w.planets, PLANETS/SUN (data.js), TECH (techdata.js), HULLS (hulldata.js), TIERS (campdata.js).
// World sounds: vol = nearness to the crew's ship (1 − d / 1900), pan = 0.7 × clamp((x − view.x) / halfW, −1, 1);
// an enemy's version of a crew sound plays at vol × 0.6 × nearness and pitch 0.85 (60 8.1).
import { PLANETS, SUN } from '../sim/data.js';
import { TECH } from '../sim/techdata.js';
import { HULLS } from '../sim/hulldata.js';
import { TIERS } from '../sim/campdata.js';
import { isThreat } from '../sim/core.js';

const HEAR = 1900;
const GADGET = { overcharge: 'overcharge', aegis: 'overcharge', patchup: 'patchup', nanostitch: 'patchup', brace: 'brace', plate: 'brace' };
const GADGET_END = { overcharge: 'overchargeEnd', aegis: 'overchargeEnd', patchup: 'patchupEnd', nanostitch: 'patchupEnd', brace: 'braceEnd', plate: 'braceEnd' };
const MANEUVER = { blink: 'blink', boing: 'boing', springy: 'boing', ramspeed: 'ramStart', ram: 'ramStart', afterburn: 'afterburn', boosters: 'afterburn' };
const TELE = { ram: 'ramWarn', dragonfire: 'teleFire', singularity: 'teleTorp', beam: 'teleBeam', storm: 'teleZap', boing: 'teleWhirr', blink: 'teleWhirr', afterburn: 'teleWhirr', swarm: 'lockWarn' };
const DENIED = { cooldown: 'notReady', energy: 'notReady', offline: 'notReady', ordnance: 'noammo', blocked: 'blinkNo' };
const FOCUS = { fore: 'focusFore', aft: 'focusAft', even: 'focusEven' };
const TYPE_S = new Set(['scout', 'fighter', 'turret', 'gen']), TYPE_M = new Set(['frigate', 'bulwark', 'freighter']);
const TYPE_L = new Set(['flagship', 'outpost']);
const LOOP_SET = ['beam', 'flame', 'well', 'burner', 'aegis', 'sizzle', 'buzz'];
const FRIENDLY = TIERS.indexOf('FRIENDLY');

const planetFaction = (id) => { for (const p of PLANETS) if (p.id === id) return p.faction; return null; };
const tierRank = (t) => (typeof t === 'number' ? t : TIERS.indexOf(t));

export class AudioRouter {
  constructor(audio) {
    this.audio = audio; this.w = null; this.log = null;
    this.vx = 0; this.vy = 0; this.hw = 900;
    this.combatT = 0; this.space = 'explore'; this.mf = null; this.mh = false; this.bossIdx = 0;
    this.friendly = new Set(); this.later = [];
    this.reset();
  }

  reset() {
    this.lockOn = false; this.lockT = 0; this.healT = 0; this.beatT = 0; this.susp = 0; this.suspT = 0;
    this.timerSec = -1; this.offline = new Set(); this.ducked = new Set(); this.later.length = 0;
    this.combatT = 0;
    if (this.audio.ctx) this._loopsOff();
  }

  // ------------------------------------------------------------ helpers

  near(x, y) {
    const s = this.w && this.w.player;
    if (!s || x == null) return 0.5;
    const d = Math.hypot(x - s.x, y - s.y);
    return d >= HEAR ? 0 : 1 - d / HEAR;
  }
  pan(x) {
    if (x == null) return 0;
    const p = (x - this.vx) / this.hw;
    return 0.7 * (p > 1 ? 1 : p < -1 ? -1 : p);
  }
  ship(s) { return s && typeof s === 'object' ? s : (this.w && this.w.byId && this.w.byId.get(s)) || null; }

  _out(tag, name, vol = 1, pitch = 1, pan = 0, a, delay = 0) {
    const ok = this.audio.sfxIn(delay, name, vol, pitch, pan, a);
    if (ok && this.log) this.log.push(tag + ' → ' + name);
    return ok;
  }
  // A sound at (x, y). own: the crew's ship is the subject (full volume). enemy: someone else's version of a crew
  // sound (60 8.1). Otherwise the volume falls off with distance.
  _at(tag, name, x, y, own, vol = 1, pitch = 1, a, enemy = false, delay = 0) {
    if (!own) { const n = this.near(x, y); vol *= enemy ? 0.6 * n : n; if (enemy) pitch *= 0.85; }
    return this._out(tag, name, vol, pitch, this.pan(x), a, delay);
  }
  at(name, x, y, vol = 1, a) { return this._at('at', name, x, y, false, vol, 1, a); }

  _sting(delay, name, arg) {
    if (delay <= 0) { if (this.audio.sting(name, arg) && this.log) this.log.push('sting → ' + name); return; }
    this.later.push({ t: delay, name, arg });
  }

  // Explosion tier (60 5.6): XS small pops, S small craft and class 1, M class 2, L flagships, outposts, class 3.
  tier(ev, s) {
    if (ev.small || ev.missile) return 'XS';
    if (s) {
      if (TYPE_L.has(s.type) || s.cls === 3) return 'L';
      if (TYPE_M.has(s.type) || s.cls === 2) return 'M';
      if (TYPE_S.has(s.type) || s.cls === 1) return 'S';
    }
    const r = ev.size || (s && s.radius) || 0;
    return r < 12 ? 'XS' : r < 34 ? 'S' : r < 52 ? 'M' : 'L';
  }

  // ------------------------------------------------------------ events

  event(ev, w) {
    if (w) this.w = w;
    const t = ev.type, own = !!ev.player, en = !own;
    const s = ev.ship != null ? this.ship(ev.ship) : null;
    const x = ev.x ?? (s ? s.x : null), y = ev.y ?? (s ? s.y : null);
    switch (t) {
      // ---- general (90 6.1)
      case 'ui': this._out(t, ev.name); break;
      case 'warp': this._out(t, 'warp'); break;
      case 'respawn': this.reset(); this._out(t, 'respawn'); break;

      // ---- shots and impacts (6.2)
      case 'shot':
        switch (ev.wid) {
          case 'disint': this._at(t, ev.on === false ? 'disintOff' : 'disintOn', x, y, own, 1, 1, null, en); break;
          case 'bubble': this._at(t, 'bubble', x, y, own, 1, 1, null, en); break;
          case 'scrap': this._at(t, 'scrap', x, y, own, 1, 1, null, en); break;
          case 'storm': break; // the `chain` event carries the sound
          case 'missile': this._at(t, 'missile', x, y, own, own ? 1 : 0.7); break; // v1
          case 'decoy': this._out(t, 'decoy', own ? 1 : 0.4); break; // v1
          default: { // stock plasma: three notes, by barrel on a multi-barrel hull, else the recipe's shot counter
            if (en) { this._at(t, 'eplasma', x, y, false); break; }
            const multi = s && (s.K || 1) > 1 && !(s.hull && s.hull.fan);
            this._at(t, 'plasma', x, y, true, 1, 1, multi ? { n: ev.barrel | 0 } : undefined);
          }
        }
        break;
      case 'heavy':
        if (ev.wid === 'singularity') this._at(t, 'torpedo', x, y, own, 1, 1, null, en);
        else if (ev.wid === 'swarm') {
          const n = own ? 5 + (ev.mk || 1) : s && s.type === 'flagship' ? 8 : 4;
          this._at(t, 'swarm', x, y, own, 1, 1, { n }, en);
          const k = ev.targets ? ev.targets.length : 0;
          if (k) this._at(t, 'swarmLock', x, y, own, 1, 1, { n: k }, en, 0.15);
        }
        break; // dragonfire: flameOn; kegs: kegDrop
      case 'shield':
        if (ev.barrier) this._at(t, 'barrier', x, y, own);
        else if (own) {
          if (ev.braced) this._at(t, 'clang', x, y, true);
          else this._at(t, 'shield', x, y, true, 0.8, 0.65 + 0.5 * (ev.left ?? 1));
        }
        break;
      case 'arcDown': if (own) this._at(t, 'arcDown', x, y, true); break;
      case 'arcUp': if (own) this._at(t, 'arcUp', x, y, true); break;
      case 'hit':
        if (own) this._at(t, ev.braced ? 'clang' : 'hit', x, y, true);
        else this._at(t, 'ehit', x, y, false);
        if (ev.wid === 'scrap') this._at(t, 'scrapHit', x, y, own);
        if (s && s.tech && s.tech.defense && s.tech.defense.id === 'plate') this._at(t, 'armor', x, y, own);
        break;
      case 'station':
        if (own) {
          const id = ev.st && (ev.st.id ?? ev.st.kind);
          if (ev.off) this.offline.add(id); else this.offline.delete(id);
          this._out(t, ev.off ? 'stationOff' : 'stationOn');
        }
        break;
      case 'boom': this._boom(ev, s, x, y, own); break;
      case 'yield': this._at(t, 'yield', x, y, false); break;
      case 'lastStand': this._at(t, 'lastStand', x, y, true); break;
      case 'focus': if (own && FOCUS[ev.focus]) this._out(t, FOCUS[ev.focus]); break;
      case 'lockWarn':
        if (ev.on) { if (!this.lockOn) { this.lockOn = true; this.lockT = 0; } } else if (this.lockOn) { this.lockOn = false; this._out(t, 'lockWarnOff'); }
        break;

      // ---- item moments (6.3)
      case 'chain': {
        const px = ev.pts ? ev.pts[0] : x, py = ev.pts ? ev.pts[1] : y, n = ev.n | 0;
        if (n >= 1) {
          this._at(t, 'storm', px, py, own, 1, 1, null, en);
          if (n >= 2) this._at(t, 'stormJump', px, py, own, 1, 1, { n }, en);
          if (n >= 3) this._at(t, 'thunder', px, py, own, 1, 1, null, en);
        } else this._at(t, 'stormFizz', px, py, own, 1, 1, null, en);
        break;
      }
      case 'bubblePop': this._at(t, 'bubblePop', x, y, own, ev.why === 'expire' ? 0.4 : 1); break;
      case 'bubbleSoak': this._at(t, 'bubbleSoak', x, y, false); break;
      case 'rocketPop': this._at(t, ev.hit ? 'swarmHit' : 'swarmMiss', x, y, false); break;
      case 'decoyHit': this._at(t, 'decoyHit', x, y, false); break;
      case 'wellSwallow': this._at(t, 'wellGulp', x, y, false); break;
      case 'implode': this._at(t, 'implode', x, y, own); break;
      case 'flameOn': this._at(t, 'dragonOn', x, y, own, 1, 1, null, en); break;
      case 'kegDrop': case 'kegArm': case 'kegFizzle': this._at(t, t, x, y, own, 1, 1, null, en); break;
      case 'kegBoom': this._at(t, ev.mine ? 'mineBoom' : 'kegBoom', x, y, own, 1, Math.pow(1.12, Math.max(0, (ev.chain || 1) - 1))); break;
      case 'mineBeep': this._at(t, 'mineBeep', x, y, false); break;
      case 'mineBoom': this._at(t, 'mineBoom', x, y, false, 1, Math.pow(1.12, Math.max(0, (ev.chain || 1) - 1))); break;
      case 'smoke': this._at(t, 'smokescreen', x, y, own, 1, 1, null, en); break;

      // ---- statuses, gadgets, maneuvers, contacts (6.4)
      case 'status':
        if (ev.id === 'bubbled') { if (ev.on !== false && ev.stage >= 3) this._at(t, 'bubbleTrap', x, y, own); } else if (ev.id === 'burn') { if (ev.on) this._at(t, own ? 'burnOn' : 'ignite', x, y, own); } else if (ev.id === 'stun') { if (own) this._out(t, ev.on ? 'stun' : 'unstun'); } else if (ev.id === 'jammed' && ev.on) {
          if (own) this._out(t, 'jam'); else if (ev.byPlayer) this._at(t, 'jamEnemy', x, y, false);
        }
        break;
      case 'gadget': {
        const nm = GADGET[ev.id];
        if (!nm) break;
        this._at(t, nm, x, y, own, 1, 1, null, en);
        if (own && nm === 'patchup' && this.offline.size) { // stitch marks pop on the stations it fixes
          for (let k = 0; k < 3; k++) this._out(t, 'stitch', 1, 1, 0, undefined, 0.15 + 0.1 * k);
          this.offline.clear();
        }
        break;
      }
      case 'gadgetEnd': if (GADGET_END[ev.id]) this._at(t, GADGET_END[ev.id], x, y, own, 1, 1, null, en); break;
      case 'maneuver': if (MANEUVER[ev.id]) this._at(t, MANEUVER[ev.id], x, y, own, 1, 1, null, en); break;
      case 'maneuverEnd':
        if ((ev.id === 'ramspeed' || ev.id === 'ram') && !ev.hit) this._at(t, 'ramFizzle', x, y, own, 1, 1, null, en);
        else if (ev.id === 'afterburn' || ev.id === 'boosters') this._at(t, 'afterburnEnd', x, y, own, 1, 1, null, en);
        break;
      case 'ready': if (own) this._out(t, 'ready', 1, 1, 0, { what: ev.what }); break;
      case 'denied': if (own && DENIED[ev.reason]) this._out(t, DENIED[ev.reason]); break;
      case 'telegraph': {
        const nm = TELE[ev.kind];
        if (nm) this._at(t, nm, x, y, false, 1, 1, nm === 'teleWhirr' ? { dur: ev.dur } : undefined);
        break;
      }
      case 'collision': this._at(t, ev.boing ? 'springBump' : 'collision', x, y, own, own ? 1 : 0.5); break;
      case 'crash': this._at(t, this._fluffy(x, y) ? 'fluffBump' : 'rockBump', x, y, own); break;
      case 'ram': this._at(t, 'ram', x, y, own || !!ev.byPlayer); break;
      case 'bonk': this._at(t, 'bonk', x, y, !!(s && s.isPlayer)); break;
      // v1 events the sim still emits
      case 'bump': if (own) this._out(t, 'bump'); break;
      case 'ramStart': this._at(t, 'ramStart', x, y, own, own ? 1 : 0.6); break;
      case 'noammo': if (own) this._out(t, 'noammo'); break;
      case 'questDone': this._out(t, 'missionDone'); break;

      // ---- ships (6.5)
      case 'bossPhase': this._sting(0, 'bossPhase', ev.phase); break;

      // ---- missions (6.6)
      case 'missionStage': if (ev.idx > 0) this._out(t, 'stageDone'); break;
      case 'missionFail': this._out(t, 'stageFail'); break;
      case 'scanTick': this._out(t, 'scanTick', 1, 1, this.pan(x), { prog: ev.prog }); break;
      case 'scanDone': this._out(t, 'scan', 1, 1, this.pan(x)); break;
      case 'pickup': this._out(t, 'pickup', 1, 1, this.pan(x), { skin: ev.skin }); break;
      case 'pickupSeen': this._out(t, 'reveal', 1, 1, this.pan(x)); break;
      case 'gate': this._out(t, 'gate', 1, 1, this.pan(x), { n: ev.n, of: ev.of }); break;
      case 'boardTick': this._out(t, 'boardTick', 1, 1, 0, { prog: ev.prog }); break;
      case 'boarded': this._out(t, 'boarded'); break;
      case 'disabled': this._at(t, 'disabled', x, y, false, 1.4); break;
      case 'alarm': this._out(t, 'detected'); break;
      case 'suspicion': this.susp = ev.v || 0; this.suspT = 2.5; break;
      case 'flareWarn': this._out(t, 'flareWarn', 1, 1, 0, { secs: ev.secs }); break;
      case 'flare': this._out(t, 'flare'); break;
      case 'convoySafe': this._out(t, 'convoySafe', 1, 1, this.pan(x), { faction: this._giver() }); break;
      case 'wave': this._out(t, 'wave'); break;
      case 'incoming': this._out(t, 'incoming', 1, 1, this.pan(x), { secs: ev.secs }); break;
      case 'shieldPop': this._at(t, 'shieldPop', x, y, false, 1.4); break;
      case 'bonus': this._out(t, ev.won ? 'bonusDone' : 'stageFail', ev.won ? 1 : 0.5); break;
      case 'horn': this._out(t, 'horn', 1, 1, 0, { n: ev.n }); break;

      // ---- campaign (6.7)
      case 'repTier': {
        const from = tierRank(ev.from), to = tierRank(ev.to);
        if (to > from && to === FRIENDLY && from < FRIENDLY && !this.friendly.has(ev.faction)) {
          this.friendly.add(ev.faction); this._sting(0, 'allyTier', ev.faction);
        } else this._out(t, to > from ? 'repUp' : 'repDown');
        break;
      }
      case 'pledge': this._sting(0, 'pledge', ev.faction); break;
      case 'homePort': this._sting(0, 'homePort', planetFaction(this._pid(ev.planet))); break;
      case 'dock': {
        const pid = this._pid(ev.planet);
        this._out(t, 'hailVoice', 1, 1, 0, { planet: pid }, 0.42); // the planet answers v1's hail tones
        if (ev.home) this._sting(1.0, 'homePort', planetFaction(pid));
        break;
      }
      case 'nudge': if (ev.name === 'swap') this._out(t, 'swapNudge'); break;
      case 'tipDone': this._out(t, 'tipDone'); break;
      case 'missionDone': this._out(t, 'missionDone'); break;
      case 'install': this._out(t, 'techBuy', 1, 1, 0, { mk: ev.mk, faction: TECH[ev.id] ? TECH[ev.id].faction : null }); break;
      case 'refit': this._out(t, 'refit'); break;
      case 'hullBuy': this._out(t, 'hullBuy', 1, 1, 0, { faction: HULLS[ev.id] ? HULLS[ev.id].faction : null }); break;
      case 'fx': if (ev.name === 'confetti') this._out(t, 'confetti'); break;
      default: break; // msg, text, save, newGame, playerDead, spark, fling, trailLit, wellOpen, flameOff, rep, tip, ...
    }
  }

  _pid(p) { return p && typeof p === 'object' ? p.id : p; }
  _giver() { const m = this.w && this.w.c && this.w.c.mission; return m ? m.giver : null; }
  // A crash near a planet is a fluffy bump; anything else (rocks, the sun, the world edge) is a rock bump.
  _fluffy(x, y) {
    const ps = this.w && (this.w.worlds || this.w.planets);
    if (!ps || x == null) return false;
    for (const p of ps) if (Math.hypot(x - p.x, y - p.y) < (p.radius || 200) + 160) return true;
    return false;
  }

  _boom(ev, s, x, y, own) {
    const tier = this.tier(ev, s), v = own ? 1 : Math.max(0.15, this.near(x, y)), p = this.pan(x);
    let blast = 0;
    if (tier === 'L') { // 2.2 s death scene: seven pops walking along the hull, an inhale, the blast
      for (let k = 0; k < 7; k++) this._out('boom', 'boomS', v * 0.7, 1 + 0.4 * k / 6, p, undefined, k * 1.4 / 6);
      this.audio.duck('fx', 0.2, 0.15, 2.05);
      blast = 2.2;
      this._out('boom', 'boomL', v, 1, p, undefined, blast);
    } else if (tier === 'M') { // three small pops over 0.3 s, then the blast
      for (let k = 0; k < 3; k++) this._out('boom', 'pop', v * 0.5, 1 + 0.15 * k, p, undefined, 0.1 * k);
      blast = 0.3;
      this._out('boom', 'boom', v, 1, p, undefined, blast);
    } else this._out('boom', tier === 'XS' ? 'pop' : 'boomS', v, 1, p);
    const f = s && s.faction;
    if (f && tier !== 'XS') this._out('boom', 'garnish', v, 1, p, { faction: f }, blast + 0.05);
    if (own) this._out('boom', 'dead', 1, 1, 0, undefined, blast);
  }

  // ------------------------------------------------------------ per frame

  frame(w, dt, view = null, mode = 'play') {
    const a = this.audio;
    this.w = w;
    for (let i = this.later.length - 1; i >= 0; i--) { // delayed stings
      const q = this.later[i];
      if ((q.t -= dt) <= 0) { this.later.splice(i, 1); this._sting(0, q.name, q.arg); }
    }
    if (!a.ctx) return;
    if (mode === 'title' || !w) { this._loopsOff(); a.setMuffle(0); a.setMood('title'); return; }
    const s = w.player, alive = !!(s && s.alive), frozen = mode === 'paused' || !!w.dialog;
    if (view) { this.vx = view.x; this.vy = view.y; this.hw = view.halfW || 900; } else if (s) { this.vx = s.x; this.vy = s.y; this.hw = 900; }
    if (frozen || !alive) { this._loopsOff(); a.setMuffle(0); } else { this._loops(w, s); this._cues(w, s, dt); }
    a.setMood(this.pickMood(w, dt, frozen), this.mf, this.mh);
    if (this.bossIdx > 1) a.bossPhase(this.bossIdx);
  }

  _loopsOff() {
    const a = this.audio;
    a.setThrust(0);
    for (const n of LOOP_SET) a.setLoop(n, 0);
  }

  _loops(w, s) {
    const a = this.audio;
    a.setThrust(s.thrusting || 0);
    // the crew's ray: hum climbs as it heats; a hiss every 0.1 s it is on a hull
    let beam = 0, heat = 0, hitOn = false;
    const bn = w.beams ? (w.beams.n ?? w.beams.length) : 0;
    for (let i = 0; i < bn; i++) {
      const b = w.beams[i];
      if (!b.player) continue;
      beam = 1; if ((b.heat || 0) > heat) heat = b.heat; if (b.hit) hitOn = true;
    }
    a.setLoop('beam', beam, 1 + 0.25 * heat);
    if (hitOn) this._out('beam', 'disintHit');
    // flames and wells nearby
    let fl = 0;
    if (w.flames) for (const f of w.flames) { const n = f.player ? 1 : this.near(f.x, f.y); if (n > fl) fl = n; }
    a.setLoop('flame', fl);
    let wl = 0, wp = 1;
    if (w.wells) {
      for (const e of w.wells) {
        const n = e.player ? 1 : this.near(e.x, e.y), dur = e.dur || 1, age = e.t || 0;
        if (n > wl) { wl = n; wp = 1 + 0.5 * Math.min(1, age / dur); }
        if (dur - age <= 0.25 && n > 0.2 && e.id != null && !this.ducked.has(e.id)) { // the silence comes first
          this.ducked.add(e.id); a.duck('fx', 0.2, Math.max(0.05, dur - age));
        }
      }
      if (!w.wells.length && this.ducked.size) this.ducked.clear();
    }
    a.setLoop('well', wl, wp);
    a.setLoop('burner', s.afterT > 0 ? 1 : 0);
    a.setLoop('aegis', s.overT > 0 ? 1 : 0);
    // burning, or the sun's heat (by intensity)
    let sz = s.burnT > 0 ? 1 : 0;
    const ds = Math.hypot(s.x - (w.sun ? w.sun.x : 0), s.y - (w.sun ? w.sun.y : 0));
    if (ds < SUN.heatR) { const k = 1 - (ds - SUN.radius) / (SUN.heatR - SUN.radius); if (k > sz) sz = k > 1 ? 1 : k; }
    a.setLoop('sizzle', sz);
    let bz = 0;
    for (const o of w.ships) if (o.skin === 'bee' && o.alive) { const n = this.near(o.x, o.y); if (n > bz) bz = n; }
    a.setLoop('buzz', bz);
    a.setMuffle(s.bubStage > 0 ? s.bubStage : 0);
  }

  _cues(w, s, dt) {
    const a = this.audio;
    if (s.hp < s.maxHp * 0.3) this._out('hull', 'lowHull', 0.7);
    if (this.lockOn && (this.lockT -= dt) <= 0) { this.lockT = 0.6; this._out('lockWarn', 'lockWarn'); }
    if (s.patchT > 0) { if ((this.healT -= dt) <= 0) { this.healT = 1; this._out('patch', 'healTick'); } } else this.healT = 0.5;
    const m = w.c && w.c.mission, hint = m && m.rt && m.rt.hint;
    // stealth heartbeat
    if (this.suspT > 0) this.suspT -= dt; else this.susp = 0;
    const v = hint && typeof hint.susp === 'number' ? hint.susp : this.susp;
    if (v > 0.2) { if ((this.beatT -= dt) <= 0) { this.beatT = 1.2 - 0.9 * Math.min(1, v); this._out('suspicion', 'suspicion'); } } else this.beatT = 0;
    // the last ten seconds of the hint's timer
    const tm = hint && hint.timer;
    if (tm && tm.left > 0 && tm.left <= 10) {
      const sec = Math.ceil(tm.left);
      if (sec !== this.timerSec) { this.timerSec = sec; this._out('timer', 'timerTick', 1, 1, 0, { secs: sec }); }
    } else this.timerSec = -1;
    // the next beacon pings (GAPS paces it)
    if (w.props) {
      let best = 0, bx = 0;
      for (const p of w.props) if (p.kind === 'beacon' && p.state === 'next') { const n = this.near(p.x, p.y); if (n > best) { best = n; bx = p.x; } }
      if (best > 0.05) this._out('beacon', 'beaconPing', best, 1, this.pan(bx));
    }
  }

  // v1's pickMood grown up: dock motifs by the planet's faction, the home-port tune, boss phases (D14: core.isThreat).
  pickMood(w, dt, frozen) {
    this.mf = null; this.mh = false; this.bossIdx = 0;
    const d = w.dialog;
    if (d) {
      if (d.incoming) return 'combat';
      if (d.id === 'victory') return 'title';
      const pid = d.planet || (d.data && d.data.planet) || null;
      if (pid) { this.mf = planetFaction(this._pid(pid)); this.mh = !!(w.c && w.c.homePort === this._pid(pid)); return 'dock'; }
      if (d.kind === 'enc') return this.space; // a random encounter out in space keeps the space music
      return 'dock';
    }
    const s = w.player;
    let near = false, boss = null, bd = 2800;
    if (s) {
      for (const o of w.ships) {
        if (o === s || !isThreat(o)) continue;
        const dd = Math.hypot(o.x - s.x, o.y - s.y);
        if (dd < HEAR) near = true;
        if (o.boss && dd < bd) { boss = o; bd = dd; }
      }
    }
    if (near || boss) this.combatT = 5;
    else if (!frozen) this.combatT -= dt;
    if (boss) { this.bossIdx = (boss.ai && boss.ai.phaseIdx) || 1; return (this.space = 'boss'); }
    return (this.space = this.combatT > 0 ? 'combat' : 'explore');
  }
}
