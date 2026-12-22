// GameAudio: the WebAudio engine (60 8.1). Context, buses, compressor, reverb and delay, the three voice helpers,
// one-shot recipes from sfx.js, the loops, ducking, the bubble muffle and the voice cap. No audio files.
//
// Exports
//   GameAudio
//     start(ctx?)                     Call from a user gesture (browsers block audio until then). Pass an
//                                     OfflineAudioContext (or any context) to render headless: then nothing runs on
//                                     a timer and the caller pumps music with seq.pump(untilTime).
//     sfx(name, vol = 1, pitch = 1, pan = 0, a)   Plays RECIPES[name](T, N, S, a) on the effects bus: every gain
//                                     × vol, every frequency × pitch, one StereoPannerNode when |pan| >= 0.05. `a` is
//                                     the recipe's event numbers (sfx.js). Min gaps from GAPS (default 0.05 s); above
//                                     28 live voices LOW_PRIORITY names are skipped. Returns true if it played.
//     sfxIn(delay, name, vol, pitch, pan, a)      The same, `delay` seconds from now (sample-accurate).
//     setLoop(name, level, pitch = 1) LOOPS[name] from sfx.js, built on first use, resting at 0. level 0..1 glides
//                                     over 0.05 s; pitch multiplies every oscillator and filter frequency. Cheap to
//                                     call every frame: nothing is scheduled unless the value moved. 'thrust' is v1's
//                                     engine rumble (level 0..1.6).
//     setThrust(v), setBeam(on)       v1 calls: setLoop('thrust', v), setLoop('beam', on ? 1 : 0).
//     duck(bus, to, seconds, delay = 0)   bus 'music' | 'fx': dip to `to`, hold `seconds`, restore over 0.6 s.
//     setMuffle(stage)                0 open; 1: fx lowpass 1,800 Hz and music 1,400 Hz; 2+: fx 900 Hz (bubbled).
//     setMood(mood, faction, home), sting(name, arg), bossPhase(p)   forwarded to the sequencer `seq` (music.js).
//     setMuted(v), setMusicVol(v), setFxVol(v), stop(), mood (getter), names, voices(t)
//     _tone, _noiseHit, _swell, _pad, _kick, _snare, _hat   v1's helpers (music.js schedules through them).
//   ENGINE_LOOPS                      Every name setLoop accepts (sfx.js LOOP_NAMES plus 'thrust').
//
// Per frame: nothing is required. Whoever owns the loops (router.js) sets them every frame. The sequencer runs on
// a 40 ms timer. Graph: voices → bus in → duck gain → muffle lowpass → bus volume → master → compressor → out,
// for the music bus and the effects bus; each bus has its own reverb and echo returns (so muting the music never
// cuts an effect's tail, and the muffle reaches the effects' reverb too).
import * as SFX from './sfx.js';
import { Music, MOOD_NAMES, STING_NAMES } from './music.js';

const RECIPES = SFX.RECIPES || {}, GAPS = SFX.GAPS || {}, LOOPS = SFX.LOOPS || {};
const LOW = SFX.LOW_PRIORITY || new Set();
const WAVE = { saw: 'sawtooth', tri: 'triangle', sq: 'square', sin: 'sine' };
const NO = {};
const CAP = 28; // live one-shot voices above which LOW_PRIORITY sounds are skipped (60 8.1)
const RING = 96;

export const ENGINE_LOOPS = [...Object.keys(LOOPS), 'thrust'];

export class GameAudio {
  constructor() {
    this.ctx = null; this.offline = false; this.timer = null;
    this.vol = 1.15; this.musicVol = 0.6; this.fxVol = 0.9; this.muted = false;
    this.last = Object.create(null); this.loops = Object.create(null); this.muffle = 0; this.thrustV = 0;
    this.duckEnd = { music: 0, fx: 0 }; this.duckTo = { music: 1, fx: 1 };
    this.ends = new Float64Array(RING); this.endI = 0; this.warned = Object.create(null);
    // state of the recipe being run (recipes may start other recipes through playRecipe, never through sfx)
    this._t0 = 0; this._v = 1; this._pm = 1; this._out = null; this._track = false; this._end = 0;
    this.seq = new Music(this);
    // The three helpers of 60 8.1, bound once. Times are seconds after the recipe's start.
    this.T = (f, dur, type, g, o, dt = 0) => this._tone(f, this._t0 + dt, dur, type, g * this._v, o || NO, this._out);
    this.N = (dur, g, type, f, q = 1, sw, dt = 0) => this._noiseHit(this._t0 + dt, dur, g * this._v, type, f, this._out, q, sw);
    this.S = (dur, g, type, f0, f1, dt = 0) => this._swell(this._t0 + dt, dur, g * this._v, type, f0, f1, this._out);
  }

  get mood() { return this.seq.mood; }
  get names() { return { sfx: SFX.SFX_NAMES || Object.keys(RECIPES), loops: ENGINE_LOOPS, moods: MOOD_NAMES, stings: STING_NAMES }; }
  ready() { return !!this.ctx && (this.offline || this.ctx.state === 'running'); }
  now() { return this.ctx.currentTime; }

  // Must be called from a user gesture (browsers block audio until then).
  start(ctx) {
    if (this.ctx) { if (!this.offline && this.ctx.state === 'suspended') this.ctx.resume(); return; }
    if (!ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    }
    this.ctx = ctx;
    this.offline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
    const gain = (v, to) => { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
    const filt = (type, hz, q) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = hz; f.Q.value = q; return f; };
    this.master = gain(this.muted ? 0 : this.vol);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp); comp.connect(ctx.destination);
    this.analyser = null; // created on demand by tap()
    // buses: in → duck → muffle → volume → master
    const bus = (vol) => {
      const inp = gain(1), duck = gain(1, null), lp = filt('lowpass', 20000, 0.7), out = gain(vol, this.master);
      inp.connect(duck); duck.connect(lp); lp.connect(out);
      return { inp, duck, lp, out };
    };
    const M = bus(this.musicVol), F = bus(this.fxVol);
    this.music = M.inp; this.fx = F.inp; this.musicOut = M.out; this.fxOut = F.out;
    this.duckG = { music: M.duck, fx: F.duck }; this.muffLP = { music: M.lp, fx: F.lp };
    // reverb: one impulse, a convolver per bus
    const len = Math.floor(ctx.sampleRate * 2.6);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    const reverb = (to) => { const c = ctx.createConvolver(); c.buffer = ir; c.connect(gain(0.45, to)); return c; };
    this.rev = reverb(this.music); this.revF = reverb(this.fx);
    // echo: the music's follows the tempo (music.js sets it every step), the effects' is fixed
    const echo = (time, fbv, to) => {
      const d = ctx.createDelay(1.5); d.delayTime.value = time;
      const lp = filt('lowpass', 2400, 0.7), fb = gain(fbv);
      d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(to);
      return d;
    };
    this.delay = this.delayM = echo(0.36, 0.38, this.music); this.delayF = echo(0.3, 0.3, this.fx);
    // noise
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.noise = nb;
    // v1's engine rumble (setThrust), always there
    {
      const src = ctx.createBufferSource(); src.buffer = nb; src.loop = true;
      const f = filt('lowpass', 180, 0.9), g = gain(0, this.fx);
      src.connect(f); f.connect(g); src.start();
      this.thrust = { g, f };
    }
    if (!this.offline) {
      this.seq.next = ctx.currentTime + 0.1;
      this.timer = setInterval(() => this.seq.tick(), 40);
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.ctx && !this.offline && this.ctx.state !== 'closed') this.ctx.close();
    this.ctx = null; this.timer = null; this.loops = Object.create(null); this.last = Object.create(null);
  }

  // An AnalyserNode on the master output (dev pages and meters). Created once.
  tap() {
    if (!this.ctx) return null;
    if (!this.analyser) { this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 2048; this.master.connect(this.analyser); }
    return this.analyser;
  }

  setMuted(v) { this.muted = v; if (this.master) this.master.gain.setTargetAtTime(v ? 0 : this.vol, this.ctx.currentTime, 0.05); }
  setMusicVol(v) { this.musicVol = v; if (this.musicOut) this.musicOut.gain.setTargetAtTime(v, this.ctx.currentTime, 0.1); }
  setFxVol(v) { this.fxVol = v; if (this.fxOut) this.fxOut.gain.setTargetAtTime(v, this.ctx.currentTime, 0.1); }
  setMood(m, faction, home) { this.seq.setMood(m, faction, home); }
  sting(name, arg) { return this.seq.sting(name, arg); }
  bossPhase(p) { this.seq.bossPhase(p); }

  // ------------------------------------------------------------ loops

  setThrust(v) {
    if (!this.ctx || Math.abs(v - this.thrustV) < 0.005) return;
    this.thrustV = v;
    const now = this.ctx.currentTime;
    this.thrust.g.gain.setTargetAtTime(v * 0.16, now, 0.08);
    this.thrust.f.frequency.setTargetAtTime(140 + v * 260, now, 0.1);
  }
  setBeam(on) { this.setLoop('beam', on ? 1 : 0); }

  setLoop(name, level, pitch = 1) {
    if (!this.ctx) return;
    if (name === 'thrust') { this.setThrust(level); return; }
    let L = this.loops[name];
    if (!L) {
      if (!(level > 0.003) || !LOOPS[name]) return;
      L = this.loops[name] = this._buildLoop(LOOPS[name]);
    }
    const now = this.ctx.currentTime;
    level = level > 1 ? 1 : level > 0 ? level : 0;
    if (Math.abs(level - L.level) > 0.003 || (level === 0 && L.level !== 0)) {
      L.level = level; L.out.gain.setTargetAtTime(level, now, 0.017);
    }
    if (Math.abs(pitch - L.pitch) > 0.002 * L.pitch) {
      L.pitch = pitch;
      for (let i = 0; i < L.tune.length; i++) L.tune[i].setTargetAtTime(L.base[i] * pitch, now, 0.05);
    }
  }

  // Layers → (filter) → layer gain → (shared tremolo stage) → the loop's on/off gain → fx. The tremolo LFO sits on
  // its own gain stage ahead of the on/off gain; wired into the on/off gain it would leak sound when "off" (v1).
  _buildLoop(spec) {
    const ctx = this.ctx;
    const out = ctx.createGain(); out.gain.value = 0; out.connect(this.fx);
    const trems = new Map(), tune = [], base = [];
    const lfo = (hz, depth, param) => {
      const o = ctx.createOscillator(); o.frequency.value = hz;
      const g = ctx.createGain(); g.gain.value = depth;
      o.connect(g); g.connect(param); o.start();
    };
    for (const ly of spec) {
      let node;
      if (ly.wave === 'noise') {
        node = ctx.createBufferSource(); node.buffer = this.noise; node.loop = true; node.start(0, Math.random() * 1.9);
      } else {
        node = ctx.createOscillator(); node.type = WAVE[ly.wave] || ly.wave; node.frequency.value = ly.f;
        tune.push(node.frequency); base.push(ly.f);
        if (ly.vib) lfo(ly.vib[0], ly.vib[1], node.detune);
        node.start();
      }
      if (ly.filter) {
        const f = ctx.createBiquadFilter(); f.type = ly.filter[0]; f.frequency.value = ly.filter[1]; f.Q.value = ly.filter[2] ?? 1;
        tune.push(f.frequency); base.push(ly.filter[1]);
        node.connect(f); node = f;
      }
      const g = ctx.createGain(); g.gain.value = ly.g; node.connect(g);
      if (ly.trem) {
        const key = ly.trem[0] + ':' + ly.trem[1];
        let tg = trems.get(key);
        if (!tg) { tg = ctx.createGain(); tg.connect(out); lfo(ly.trem[0], ly.trem[1], tg.gain); trems.set(key, tg); }
        g.connect(tg);
      } else g.connect(out);
    }
    return { out, tune, base, level: 0, pitch: 1 };
  }

  // ------------------------------------------------------------ ducking and muffle

  duck(bus, to, seconds, delay = 0) {
    const g = this.duckG && this.duckG[bus];
    if (!g) return;
    const t = this.ctx.currentTime + delay, p = g.gain;
    const live = this.duckEnd[bus] > t;
    if (live && this.duckTo[bus] < to) to = this.duckTo[bus]; // the deeper dip wins
    const end = Math.max(t + seconds, live ? this.duckEnd[bus] : 0);
    if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t); else p.cancelScheduledValues(t);
    p.setTargetAtTime(to, t, 0.012);
    p.setValueAtTime(to, end);
    p.linearRampToValueAtTime(1, end + 0.6);
    this.duckEnd[bus] = end; this.duckTo[bus] = to;
  }

  setMuffle(stage) {
    stage = stage > 2 ? 2 : stage | 0;
    if (!this.ctx || stage === this.muffle) return;
    this.muffle = stage;
    const now = this.ctx.currentTime;
    this.muffLP.fx.frequency.setTargetAtTime(stage >= 2 ? 900 : stage === 1 ? 1800 : 20000, now, 0.08);
    this.muffLP.music.frequency.setTargetAtTime(stage >= 1 ? 1400 : 20000, now, 0.08);
  }

  // ------------------------------------------------------------ one-shots

  sfx(name, vol = 1, pitch = 1, pan = 0, a) { return this.sfxIn(0, name, vol, pitch, pan, a); }

  sfxIn(delay, name, vol = 1, pitch = 1, pan = 0, a) {
    if (!this.ready() || !(vol > 0.02)) return false;
    const fn = RECIPES[name];
    if (!fn) return false;
    const t = this.ctx.currentTime + (delay > 0 ? delay : 0);
    const gap = GAPS[name] ?? 0.05, last = this.last[name];
    if (last !== undefined && t - last < gap && last - t < gap) return false;
    if (LOW.has(name) && this.voices(t) > CAP) return false;
    this.last[name] = t;
    let out = this.fx;
    if (pan >= 0.05 || pan <= -0.05) {
      out = this.ctx.createStereoPanner(); out.pan.value = pan > 1 ? 1 : pan < -1 ? -1 : pan; out.connect(this.fx);
    }
    const s0 = this._t0, s1 = this._v, s2 = this._pm, s3 = this._out, s4 = this._track, s5 = this._end;
    this._t0 = t; this._v = vol; this._pm = pitch; this._out = out; this._track = true; this._end = t;
    try {
      fn(this.T, this.N, this.S, a);
    } catch (e) {
      if (!this.warned[name]) { this.warned[name] = true; console.error(`sound '${name}' failed:`, e); }
    }
    this._voiceEnd(this._end);
    this._t0 = s0; this._v = s1; this._pm = s2; this._out = s3; this._track = s4; this._end = s5;
    return true;
  }

  // Live one-shot voices at time t (sfx and stings; music notes are not counted).
  voices(t = this.ctx ? this.ctx.currentTime : 0) {
    let n = 0;
    for (let i = 0; i < RING; i++) if (this.ends[i] > t) n++;
    return n;
  }
  _voiceEnd(e) { this.ends[this.endI] = e; this.endI = (this.endI + 1) % RING; }

  // ------------------------------------------------------------ voice helpers (v1 signatures, plus pitch and vib)

  // opts: { slide, lp, hp, sweep, a, send, rev, vib: [rateHz, depthCents] }. Frequencies × the running recipe's pitch.
  _tone(freq, t, dur, type, gain, o = NO, bus = this.music) {
    const ctx = this.ctx, pm = this._pm;
    const osc = ctx.createOscillator(); osc.type = WAVE[type] || type; osc.frequency.setValueAtTime(freq * pm, t);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.slide * pm), t + dur);
    const g = ctx.createGain(); g.gain.value = 0;   // resting value 0: no full-scale sample before the first event
    const a = Math.min(o.a ?? 0.005, dur * 0.9);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = osc;
    if (o.hp) {
      const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = o.hp * pm; f.Q.value = 0.7;
      node.connect(f); node = f;
    }
    if (o.lp) {
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 3;
      f.frequency.setValueAtTime((o.sweep ? o.lp + o.sweep : o.lp) * pm, t);
      if (o.sweep) f.frequency.exponentialRampToValueAtTime(o.lp * pm, t + dur * 0.8);
      node.connect(f); node = f;
    }
    node.connect(g); g.connect(bus);
    if (o.send || o.rev) {
      const m = bus === this.music;
      if (o.send) { const sg = ctx.createGain(); sg.gain.value = o.send; g.connect(sg); sg.connect(m ? this.delayM : this.delayF); }
      if (o.rev) { const sg = ctx.createGain(); sg.gain.value = o.rev; g.connect(sg); sg.connect(m ? this.rev : this.revF); }
    }
    const end = t + dur + 0.05;
    if (o.vib) {
      const l = ctx.createOscillator(); l.frequency.value = o.vib[0];
      const lg = ctx.createGain(); lg.gain.value = o.vib[1];
      l.connect(lg); lg.connect(osc.detune); l.start(t); l.stop(end);
    }
    osc.start(t); osc.stop(end);
    if (this._track && t + dur > this._end) this._end = t + dur;
  }

  _pad(freqs, t, dur, gain) {
    const ctx = this.ctx;
    const g = ctx.createGain(); g.gain.value = 0;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + dur * 0.3); g.gain.linearRampToValueAtTime(gain * 0.8, t + dur * 0.8); g.gain.linearRampToValueAtTime(0, t + dur * 1.25);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900; f.Q.value = 0.7;
    f.connect(g); g.connect(this.music); g.connect(this.rev);
    for (const fr of freqs) for (const det of [-6, 6]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur * 1.3);
    }
  }

  _noiseHit(t, dur, gain, type, freq, bus = this.music, q = 1, sweepTo) {
    const ctx = this.ctx, pm = this._pm;
    const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq * pm, t); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo * pm, t + dur);
    // gain.value = 0 first: a GainNode rests at 1, and a hit starting between sample frames could let one full-scale
    // sample through before setValueAtTime takes hold (a random click on noise hits)
    const g = ctx.createGain(); g.gain.value = 0; g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(bus);
    src.start(t, Math.random() * 1.9); src.stop(t + dur + 0.02);
    if (this._track && t + dur > this._end) this._end = t + dur;
  }

  // Noise whose gain rises linearly 0 → gain over dur, then cuts in 0.03 s, while the filter sweeps f0 → f1.
  _swell(t, dur, gain, type, f0, f1, bus = this.music) {
    const ctx = this.ctx, pm = this._pm;
    const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = 1;
    f.frequency.setValueAtTime(f0 * pm, t); f.frequency.exponentialRampToValueAtTime(f1 * pm, t + dur);
    const g = ctx.createGain(); g.gain.value = 0;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + dur); g.gain.linearRampToValueAtTime(0, t + dur + 0.03);
    src.connect(f); f.connect(g); g.connect(bus);
    src.start(t, Math.random() * 1.9); src.stop(t + dur + 0.05);
    if (this._track && t + dur > this._end) this._end = t + dur;
  }

  _kick(t, gain, bus = this.music) { this._tone(150, t, 0.22, 'sine', gain, { slide: 40 }, bus); }
  _snare(t, gain, bus = this.music) { this._noiseHit(t, 0.16, gain, 'bandpass', 1800, bus); this._tone(190, t, 0.08, 'triangle', gain * 0.5, { slide: 120 }, bus); }
  _hat(t, gain, bus = this.music) { this._noiseHit(t, 0.04, gain, 'highpass', 7000, bus); }
}
