// Procedural sci-fi soundtrack + sound effects, all synthesised with WebAudio (no audio files).

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

// Each mood: tempo, a chord loop (root midi note + intervals), and which layers play.
const CH = {
  Am9: [57, [0, 3, 7, 10, 14]], Fmaj7: [53, [0, 4, 7, 11, 16]], Cmaj7: [48, [0, 4, 7, 11, 14]], G6: [55, [0, 4, 7, 9, 14]],
  Am: [57, [0, 3, 7, 12]], F: [53, [0, 4, 7, 12]], C: [48, [0, 4, 7, 12]], G: [55, [0, 4, 7, 12]], Em: [52, [0, 3, 7, 12]],
  Dm: [50, [0, 3, 7, 12]], Bb: [46, [0, 4, 7, 12]], A: [45, [0, 4, 7, 12]], E: [52, [0, 4, 7, 10]],
};
const MOODS = {
  title: { bpm: 100, chords: ['F', 'G', 'Am', 'Am', 'F', 'G', 'C', 'E'], pad: 0.5, bass: 'pulse', arp: 'eighth', drums: 'soft', lead: 'hero' },
  explore: { bpm: 84, chords: ['Am9', 'Am9', 'Fmaj7', 'Fmaj7', 'Cmaj7', 'Cmaj7', 'G6', 'G6'], pad: 0.7, bass: 'long', arp: 'sparkle', drums: null, lead: 'wander' },
  dock: { bpm: 104, chords: ['C', 'Am', 'F', 'G'], pad: 0.25, bass: 'bounce', arp: 'pizz', drums: 'shaker', lead: 'cute' },
  combat: { bpm: 134, chords: ['Am', 'Am', 'F', 'G', 'Am', 'Am', 'Dm', 'E'], pad: 0.3, bass: 'drive', arp: 'sixteenth', drums: 'full', lead: null },
  boss: { bpm: 146, chords: ['Dm', 'Dm', 'Bb', 'A', 'Dm', 'C', 'Bb', 'A'], pad: 0.4, bass: 'drive', arp: 'sixteenth', drums: 'full', lead: 'alarm' },
};
const HERO = [0, null, 2, 3, null, 2, 0, null, 4, null, 3, 2, null, 0, null, null]; // chord-tone indexes
const PENTA = [0, 3, 5, 7, 10, 12, 15, 17];

export class GameAudio {
  constructor() {
    this.ctx = null; this.mood = 'title'; this.vol = 1.15; this.musicVol = 0.6; this.muted = false;
    this.last = {}; this.step = 0; this.bar = 0; this.seed = 7;
  }

  // Must be called from a user gesture (browsers block audio until then).
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain(); this.master.gain.value = this.vol;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp); comp.connect(ctx.destination);
    this.music = ctx.createGain(); this.music.gain.value = this.musicVol; this.music.connect(this.master);
    this.fx = ctx.createGain(); this.fx.gain.value = 0.9; this.fx.connect(this.master);
    // reverb
    const len = ctx.sampleRate * 2.6;
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    this.rev = ctx.createConvolver(); this.rev.buffer = ir;
    const rg = ctx.createGain(); rg.gain.value = 0.45; this.rev.connect(rg); rg.connect(this.music);
    // tempo delay
    this.delay = ctx.createDelay(1.5); this.delay.delayTime.value = 0.36;
    const fb = ctx.createGain(); fb.gain.value = 0.38;
    const dl = ctx.createBiquadFilter(); dl.type = 'lowpass'; dl.frequency.value = 2400;
    this.delay.connect(dl); dl.connect(fb); fb.connect(this.delay); dl.connect(this.music);
    // noise
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.noise = nb;
    // continuous layers: engine rumble + beam hum
    this.thrust = this._loopNoise(180, 0.9);
    this.beam = ctx.createGain(); this.beam.gain.value = 0; this.beam.connect(this.fx);
    // The wobble gets its own gain stage ahead of the on/off gain. An LFO wired straight into
    // beam.gain adds to its resting 0, so the hum would leak through even with the beam off.
    const trem = ctx.createGain(); trem.connect(this.beam);
    for (const f of [220, 223.5, 441]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(trem); o.start(); }
    const lfo = ctx.createOscillator(); lfo.frequency.value = 17; const lg = ctx.createGain(); lg.gain.value = 0.8; lfo.connect(lg); lg.connect(trem.gain); lfo.start();
    this.next = ctx.currentTime + 0.1;
    this.timer = setInterval(() => this._schedule(), 40);
  }

  _loopNoise(freq, q) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(f); f.connect(g); g.connect(this.fx); src.start();
    return { g, f };
  }

  setMood(m) {
    if (!MOODS[m] || m === this.mood) return;
    this.mood = m;
    if (m === 'combat' || m === 'boss') this.step = 0; // battle music kicks in right away, not at the next bar
  }
  setMuted(v) { this.muted = v; if (this.master) this.master.gain.setTargetAtTime(v ? 0 : this.vol, this.ctx.currentTime, 0.05); }
  setMusicVol(v) { this.musicVol = v; if (this.music) this.music.gain.setTargetAtTime(v, this.ctx.currentTime, 0.1); }
  setThrust(v) { if (this.ctx) { this.thrust.g.gain.setTargetAtTime(v * 0.16, this.ctx.currentTime, 0.08); this.thrust.f.frequency.setTargetAtTime(140 + v * 260, this.ctx.currentTime, 0.1); } }
  setBeam(on) { if (this.ctx) this.beam.gain.setTargetAtTime(on ? 0.05 : 0, this.ctx.currentTime, 0.03); }

  _rand() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }

  // ------------------------------------------------------------ music

  _schedule() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (this.next < ctx.currentTime - 0.5) this.next = ctx.currentTime + 0.05; // tab was asleep
    while (this.next < ctx.currentTime + 0.22) {
      if (this.step === 0) this.cur = MOODS[this.mood];
      const m = this.cur;
      const spb = 60 / m.bpm / 4;
      this._stepAt(m, this.step, this.bar, this.next, spb);
      this.next += spb;
      this.step = (this.step + 1) % 16;
      if (this.step === 0) this.bar++;
    }
  }

  _stepAt(m, s, bar, t, spb) {
    const [root, iv] = CH[m.chords[bar % m.chords.length]];
    const tone = (i, oct = 0) => midi(root + iv[((i % iv.length) + iv.length) % iv.length] + 12 * oct);
    this.delay.delayTime.setValueAtTime(spb * 3, t);
    if (s === 0 && m.pad) this._pad(iv.slice(0, 4).map((x) => midi(root + x + 12)), t, spb * 16, m.pad * 0.05);
    // bass
    if (m.bass === 'long' && s === 0) this._tone(midi(root - 12), t, spb * 14, 'sine', 0.2, { a: 0.2, lp: 400 });
    if (m.bass === 'pulse' && s % 4 === 0) this._tone(midi(root - 12), t, spb * 3, 'triangle', 0.2, { lp: 600 });
    if (m.bass === 'bounce' && (s === 0 || s === 6 || s === 10)) this._tone(midi(root - 12 + (s === 10 ? 7 : 0)), t, spb * 2, 'triangle', 0.22, { lp: 700 });
    if (m.bass === 'drive' && s % 2 === 0) this._tone(midi(root - 12 + (s % 8 === 6 ? 12 : 0)), t, spb * 1.6, 'sawtooth', 0.13, { lp: 500, sweep: 1400 });
    // arps
    if (m.arp === 'eighth' && s % 2 === 0) this._tone(tone([0, 1, 2, 3, 2, 1, 3, 2][s / 2], 1), t, spb * 1.5, 'square', 0.035, { lp: 2600, send: 0.5 });
    if (m.arp === 'sixteenth') this._tone(tone([0, 2, 1, 3][s % 4], 1 + (s % 8 > 5 ? 1 : 0)), t, spb * 0.9, 'square', 0.028, { lp: 3200, send: 0.3 });
    if (m.arp === 'sparkle' && this._rand() < 0.3) this._tone(tone(Math.floor(this._rand() * 5), 2 + Math.floor(this._rand() * 2)), t, spb * 2, 'sine', 0.05, { send: 0.8, rev: 0.6 });
    if (m.arp === 'pizz' && s % 2 === 0 && s !== 14) this._tone(tone([0, 2, 1, 2, 3, 2, 1][s / 2] || 0, 1), t, spb * 0.8, 'triangle', 0.09, { rev: 0.3 });
    // leads
    if (m.lead === 'hero' && bar % 8 >= 4 && HERO[s] != null) this._tone(tone(HERO[s], 2), t, spb * 2, 'sawtooth', 0.03, { lp: 2200, send: 0.4, rev: 0.4, a: 0.02 });
    if (m.lead === 'wander' && s % 4 === 0 && this._rand() < 0.45) this._tone(midi(69 + PENTA[Math.floor(this._rand() * PENTA.length)]), t, spb * 6, 'triangle', 0.04, { a: 0.08, send: 0.6, rev: 0.7 });
    if (m.lead === 'cute' && [0, 3, 6, 8, 11].includes(s) && this._rand() < 0.7) this._tone(tone(Math.floor(this._rand() * 4), 2), t, spb, 'sine', 0.06, { send: 0.3 });
    if (m.lead === 'alarm' && bar % 2 === 1 && (s === 0 || s === 4)) this._tone(tone(2, 2), t, spb * 3, 'sawtooth', 0.03, { lp: 1800, sweep: 600, send: 0.4 });
    // drums
    if (m.drums === 'full') {
      if (s % 4 === 0) this._kick(t, 0.5);
      if (s === 4 || s === 12) this._snare(t, 0.22);
      this._hat(t, s % 2 ? 0.035 : 0.07);
      if (s === 14 && bar % 4 === 3) this._snare(t, 0.16);
    } else if (m.drums === 'soft') {
      if (s === 0 || s === 8) this._kick(t, 0.32);
      if (s % 4 === 2) this._hat(t, 0.04);
    } else if (m.drums === 'shaker') {
      if (s % 2 === 0) this._hat(t, s % 4 === 0 ? 0.05 : 0.03);
      if (s === 0) this._kick(t, 0.2);
    }
  }

  _tone(freq, t, dur, type, gain, o = {}, bus = this.music) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator(); osc.type = type; osc.frequency.setValueAtTime(freq, t);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.slide), t + dur);
    const g = ctx.createGain();
    const a = o.a ?? 0.005;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = osc;
    if (o.lp) {
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 3;
      f.frequency.setValueAtTime(o.sweep ? o.lp + o.sweep : o.lp, t);
      if (o.sweep) f.frequency.exponentialRampToValueAtTime(o.lp, t + dur * 0.8);
      node.connect(f); node = f;
    }
    node.connect(g); g.connect(bus);
    if (o.send) { const sg = ctx.createGain(); sg.gain.value = o.send; g.connect(sg); sg.connect(this.delay); }
    if (o.rev) { const sg = ctx.createGain(); sg.gain.value = o.rev; g.connect(sg); sg.connect(this.rev); }
    osc.start(t); osc.stop(t + dur + 0.05);
  }

  _pad(freqs, t, dur, gain) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + dur * 0.3); g.gain.linearRampToValueAtTime(gain * 0.8, t + dur * 0.8); g.gain.linearRampToValueAtTime(0, t + dur * 1.25);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900; f.Q.value = 0.7;
    f.connect(g); g.connect(this.music); g.connect(this.rev);
    for (const fr of freqs) for (const det of [-6, 6]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur * 1.3);
    }
  }

  _noiseHit(t, dur, gain, type, freq, bus = this.music, q = 1, sweepTo) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(bus);
    src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.02);
  }

  _kick(t, gain) { this._tone(150, t, 0.22, 'sine', gain, { slide: 40 }); }
  _snare(t, gain) { this._noiseHit(t, 0.16, gain, 'bandpass', 1800); this._tone(190, t, 0.08, 'triangle', gain * 0.5, { slide: 120 }); }
  _hat(t, gain) { this._noiseHit(t, 0.04, gain, 'highpass', 7000); }

  // ------------------------------------------------------------ sfx

  sfx(name, vol = 1) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || vol <= 0.02) return;
    const now = ctx.currentTime;
    const gap = GAPS[name] ?? 0.05;
    if (now - (this.last[name] || 0) < gap) return;
    this.last[name] = now;
    const T = (f, dur, type, g, o, dt = 0) => this._tone(f, now + dt, dur, type, g * vol, o, this.fx);
    const N = (dur, g, type, f, q, sw, dt = 0) => this._noiseHit(now + dt, dur, g * vol, type, f, this.fx, q, sw);
    switch (name) {
      case 'plasma': T(880 + Math.random() * 80, 0.12, 'sawtooth', 0.14, { slide: 220, lp: 3000 }); break;
      case 'eplasma': T(520, 0.12, 'square', 0.04, { slide: 160, lp: 1800 }); break;
      case 'missile': N(0.5, 0.25, 'bandpass', 500, 1.5, 2500); T(140, 0.4, 'sawtooth', 0.06, { slide: 420, lp: 900 }); break;
      case 'decoy': T(1200, 0.08, 'sine', 0.1); T(1600, 0.1, 'sine', 0.1, {}, 0.09); break;
      case 'boom': N(0.7, 0.6, 'lowpass', 1400, 0.7, 90); T(90, 0.5, 'sine', 0.5, { slide: 32 }); break;
      case 'boomS': N(0.3, 0.3, 'lowpass', 1800, 0.7, 200); T(140, 0.2, 'sine', 0.2, { slide: 50 }); break;
      case 'hit': N(0.12, 0.35, 'bandpass', 900, 1); T(120, 0.12, 'square', 0.12, { slide: 60, lp: 600 }); break;
      case 'ehit': N(0.06, 0.1, 'bandpass', 2200, 2); break;
      case 'shield': T(1400, 0.18, 'sine', 0.1, { slide: 700 }); T(2100, 0.1, 'sine', 0.04); break;
      case 'ram': N(0.5, 0.7, 'lowpass', 900, 0.8, 120); T(70, 0.4, 'sawtooth', 0.3, { slide: 35, lp: 400 }); break;
      case 'ramStart': T(110, 0.7, 'sawtooth', 0.18, { slide: 700, lp: 1800 }); N(0.7, 0.2, 'bandpass', 400, 1, 3000); break;
      case 'bump': T(90, 0.15, 'sine', 0.3, { slide: 45 }); N(0.1, 0.15, 'lowpass', 500); break;
      case 'move': T(660, 0.04, 'square', 0.04, { lp: 2000 }); break;
      case 'pipUp': T(520, 0.07, 'triangle', 0.12, { slide: 780 }); break;
      case 'pipDown': T(520, 0.07, 'triangle', 0.12, { slide: 340 }); break;
      case 'swap': T(440, 0.05, 'square', 0.06, { lp: 2400 }); T(660, 0.07, 'square', 0.06, { lp: 2400 }, 0.05); break;
      case 'ok': T(660, 0.06, 'triangle', 0.14); T(990, 0.1, 'triangle', 0.14, {}, 0.06); break;
      case 'back': T(500, 0.06, 'triangle', 0.1); T(380, 0.09, 'triangle', 0.1, {}, 0.06); break;
      case 'deny': T(160, 0.18, 'square', 0.1, { lp: 700 }); break;
      case 'noammo': T(220, 0.05, 'square', 0.08, { lp: 900 }); T(180, 0.08, 'square', 0.08, { lp: 900 }, 0.07); break;
      case 'coin': T(1320, 0.07, 'square', 0.07, { lp: 5000 }); T(1760, 0.22, 'square', 0.07, { lp: 5000 }, 0.07); break;
      case 'accept': [523, 659, 784].forEach((f, i) => T(f, 0.14, 'triangle', 0.14, {}, i * 0.08)); break;
      case 'questDone': [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => T(f, i === 6 ? 0.6 : 0.16, 'square', 0.08, { lp: 4000, send: 0.3 }, i * 0.11)); break;
      case 'hail': T(700, 0.1, 'sine', 0.14); T(930, 0.1, 'sine', 0.14, {}, 0.12); T(700, 0.16, 'sine', 0.14, {}, 0.24); break;
      case 'transmission': for (let i = 0; i < 6; i++) T(900 + ((i * 370) % 800), 0.05, 'square', 0.07, { lp: 3500 }, i * 0.06); break;
      case 'alarm': for (let i = 0; i < 3; i++) T(620, 0.2, 'sawtooth', 0.1, { slide: 900, lp: 2500 }, i * 0.26); break;
      case 'lowHull': T(480, 0.12, 'square', 0.09, { lp: 1500 }); T(480, 0.12, 'square', 0.09, { lp: 1500 }, 0.2); break;
      case 'scan': T(600, 0.5, 'sine', 0.14, { slide: 1800 }); break;
      case 'cell': T(200, 0.5, 'sawtooth', 0.14, { slide: 1600, lp: 3000 }); break;
      case 'shieldMode': T(900, 0.1, 'sine', 0.12, { slide: 500 }); T(500, 0.14, 'sine', 0.12, { slide: 900 }, 0.1); break;
      case 'warp': T(80, 1.1, 'sawtooth', 0.2, { slide: 2400, lp: 5000 }); N(1.2, 0.3, 'bandpass', 300, 1, 6000); T(60, 0.8, 'sine', 0.5, { slide: 30 }, 1.05); break;
      case 'stationOff': T(300, 0.3, 'sawtooth', 0.12, { slide: 60, lp: 1200 }); N(0.25, 0.2, 'highpass', 3000); break;
      case 'stationOn': T(300, 0.1, 'triangle', 0.1); T(450, 0.1, 'triangle', 0.1, {}, 0.09); T(600, 0.16, 'triangle', 0.1, {}, 0.18); break;
      case 'dead': N(1.6, 0.8, 'lowpass', 2000, 0.7, 60); T(200, 1.4, 'sawtooth', 0.3, { slide: 30, lp: 800 }); break;
      case 'join': T(440, 0.08, 'triangle', 0.16); T(660, 0.08, 'triangle', 0.16, {}, 0.08); T(880, 0.2, 'triangle', 0.16, {}, 0.16); break;
      default: break;
    }
  }
}

const GAPS = { plasma: 0.06, eplasma: 0.09, ehit: 0.07, hit: 0.09, shield: 0.1, boom: 0.08, boomS: 0.08, move: 0.02, lowHull: 1.2, bump: 0.2 };
