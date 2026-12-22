// Music: moods, the step sequencer, stings and the four faction voices (60 8.7, 8.1).
//
// Exports
//   MOODS, MOOD_NAMES   v1's five moods (title, explore, dock, combat, boss) plus the four faction dock motifs
//                       dock_men, dock_plush, dock_fantasy, dock_pirates. A mood may set `steps` (12 for a waltz,
//                       default 16) and `swing` (odd steps late by that fraction of a step).
//   STING_NAMES         'pledge', 'bossPhase', 'homePort', 'allyTier'
//   VOICE_NAMES         'men', 'plush', 'fantasy', 'pirates' (any other faction plays a plain triangle)
//   CH, midi(n)         the v1 chord table and the note helper
//   playVoice(a, faction, freq, t, dur, gain, bus)   one note in a faction's voice at context time t on engine `a`.
//                       The timbres themselves are sfx.js's voice(), so recipes and music sound the same.
//   Music               the sequencer. GameAudio (engine.js) owns one as `audio.seq` and forwards
//                       setMood(mood, faction, home), sting(name, arg) and bossPhase(phase) to it.
//
// Music never builds audio nodes itself: it schedules through the engine's _tone/_noiseHit/_swell/_pad/_kick/
// _snare/_hat. Nobody calls it per frame: the engine runs seq.tick() every 40 ms; an offline render calls
// seq.pump(untilTime) once. Stings play on the effects bus and duck the music bus.
import * as SFX from './sfx.js';

export const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

// Chord table (v1): root midi note + intervals.
export const CH = {
  Am9: [57, [0, 3, 7, 10, 14]], Fmaj7: [53, [0, 4, 7, 11, 16]], Cmaj7: [48, [0, 4, 7, 11, 14]], G6: [55, [0, 4, 7, 9, 14]],
  Am: [57, [0, 3, 7, 12]], F: [53, [0, 4, 7, 12]], C: [48, [0, 4, 7, 12]], G: [55, [0, 4, 7, 12]], Em: [52, [0, 3, 7, 12]],
  Dm: [50, [0, 3, 7, 12]], Bb: [46, [0, 4, 7, 12]], A: [45, [0, 4, 7, 12]], E: [52, [0, 4, 7, 10]],
};

export const MOODS = {
  title: { bpm: 100, chords: ['F', 'G', 'Am', 'Am', 'F', 'G', 'C', 'E'], pad: 0.5, bass: 'pulse', arp: 'eighth', drums: 'soft', lead: 'hero' },
  explore: { bpm: 84, chords: ['Am9', 'Am9', 'Fmaj7', 'Fmaj7', 'Cmaj7', 'Cmaj7', 'G6', 'G6'], pad: 0.7, bass: 'long', arp: 'sparkle', drums: null, lead: 'wander' },
  dock: { bpm: 104, chords: ['C', 'Am', 'F', 'G'], pad: 0.25, bass: 'bounce', arp: 'pizz', drums: 'shaker', lead: 'cute' },
  combat: { bpm: 134, chords: ['Am', 'Am', 'F', 'G', 'Am', 'Am', 'Dm', 'E'], pad: 0.3, bass: 'drive', arp: 'sixteenth', drums: 'full', lead: null },
  // Phase 1/2/3 of a flagship fight: faster and higher each time it reels (bossPhase).
  boss: { bpm: 146, chords: ['Dm', 'Dm', 'Bb', 'A', 'Dm', 'C', 'Bb', 'A'], pad: 0.4, bass: 'drive', arp: 'sixteenth', drums: 'full', lead: 'alarm', phases: { bpm: [146, 152, 160], tr: [0, 2, 3] } },
  // Faction dock motifs (setMood('dock', faction)).
  dock_men: { bpm: 96, chords: ['Cmaj7', 'Cmaj7', 'Am9', 'Am9', 'Fmaj7', 'Fmaj7', 'G6', 'G6'], pad: 0.35, bass: 'pulse', arp: 'blips', drums: 'tidy', lead: 'run' },
  dock_plush: { bpm: 132, steps: 12, chords: ['C', 'F', 'G', 'C', 'Am', 'F', 'G', 'C'], pad: 0.15, bass: 'waltz', arp: 'musicbox', drums: 'waltz', lead: 'cute' },
  dock_fantasy: { bpm: 92, chords: ['Dm', 'C', 'Dm', 'Am', 'Dm', 'C', 'Am', 'Dm'], pad: 0.3, bass: 'drone', arp: 'lute', drums: 'hand', lead: 'flute' },
  dock_pirates: { bpm: 126, swing: 0.2, chords: ['Am', 'G', 'Am', 'E', 'Am', 'G', 'C', 'E'], pad: 0, bass: 'oompah', arp: 'squeeze', drums: 'stomp', lead: 'shanty' },
};
export const MOOD_NAMES = Object.keys(MOODS);
export const STING_NAMES = ['pledge', 'bossPhase', 'homePort', 'allyTier'];
export const VOICE_NAMES = ['men', 'plush', 'fantasy', 'pirates'];

const HERO = [0, null, 2, 3, null, 2, 0, null, 4, null, 3, 2, null, 0, null, null]; // chord-tone indexes
const PENTA = [0, 3, 5, 7, 10, 12, 15, 17];
const DMIN_PENTA = [74, 77, 79, 81, 84, 86]; // D5 F5 G5 A5 C6 D6
const BLIP_STEPS = [0, 3, 6, 8, 11, 14], BLIP_IDX = [0, 2, 4, 1, 3, 2];
const BOX_IDX = [0, 2, 1, 2, 3, 2];
const LUTE_STEPS = [0, 3, 6, 8, 10, 12, 14], LUTE_IDX = [0, 1, 2, 3, 2, 1, 2];
const SHANTY = [
  [0, null, 1, 2, null, 2, 3, null, 2, null, 1, 0, null, 1, null, null],
  [2, null, 3, 2, null, 1, 0, null, 1, null, 2, 1, null, 0, null, null],
];
const NO = {};

// 60 8.1: men blip, plush music box, fantasy flute, pirates squeezebox.
export function playVoice(a, faction, f, t, dur, g, bus) {
  const T = (ff, d, ty, gg, o, dt = 0) => a._tone(ff, t + dt, d, ty, gg, o || NO, bus);
  if (SFX.voice) SFX.voice(T, faction, f, dur, g); else T(f, dur, 'triangle', g, { rev: 0.3 });
}

export class Music {
  constructor(a) {
    this.a = a; this.mood = 'title'; this.cur = MOODS.title; this.home = false; this.phase = 1;
    this.step = 0; this.bar = 0; this.next = 0; this.seed = 7;
  }

  // `mood` is a MOOD_NAMES entry, or 'dock' with a faction id to pick that faction's motif. `home` adds the
  // title tune quietly on top of a dock mood (docked at the crew's home port).
  setMood(mood, faction = null, home = false) {
    let id = mood;
    if (mood === 'dock' && faction && MOODS['dock_' + faction]) id = 'dock_' + faction;
    if (!MOODS[id]) return;
    this.home = !!home && id.startsWith('dock');
    if (id === this.mood) return;
    this.mood = id;
    if (id === 'boss') this.phase = 1; // a new boss fight always starts in phase 1
    if (id === 'combat' || id === 'boss') this.step = 0; // battle music kicks in right away, not at the next bar
  }

  // Flagship phase 1..3 (only moves forward while the boss mood runs).
  bossPhase(p) { this.phase = Math.max(this.phase, Math.min(3, Math.max(1, p | 0))); }

  _rand() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }

  tick() {
    const ctx = this.a.ctx;
    if (!ctx || ctx.state !== 'running') return;
    this.pump(ctx.currentTime + 0.22);
  }

  // Schedule every step that starts before `until` (context time).
  pump(until) {
    const a = this.a, ctx = a.ctx;
    if (this.next < ctx.currentTime - 0.5) this.next = ctx.currentTime + 0.05; // the tab was asleep
    while (this.next < until) {
      if (this.step === 0 && this.cur !== MOODS[this.mood]) { this.cur = MOODS[this.mood]; this.bar = 0; }
      const m = this.cur, steps = m.steps || 16, ph = m.phases;
      const spb = 60 / (ph ? ph.bpm[this.phase - 1] : m.bpm) / 4;
      const t = this.next + (this.step % 2 ? (m.swing || 0) * spb : 0);
      if (a.musicVol > 0.001 && !a.muted) this._stepAt(m, this.step, this.bar, t, spb, ph ? ph.tr[this.phase - 1] : 0);
      this.next += spb;
      this.step = (this.step + 1) % steps;
      if (this.step === 0) this.bar++;
    }
  }

  _stepAt(m, s, bar, t, spb, tr) {
    const a = this.a, bus = a.music;
    const [r0, iv] = CH[m.chords[bar % m.chords.length]];
    const root = r0 + tr, n = iv.length;
    const tone = (i, oct = 0) => midi(root + iv[((i % n) + n) % n] + 12 * oct);
    const T = (f, dur, type, g, o) => a._tone(f, t, dur, type, g, o || NO, bus);
    a.delayM.delayTime.setValueAtTime(spb * 3, t);
    if (s === 0 && m.pad) a._pad(iv.slice(0, 4).map((x) => midi(root + x + 12)), t, spb * (m.steps || 16), m.pad * 0.05);
    // bass
    switch (m.bass) {
      case 'long': if (s === 0) T(midi(root - 12), spb * 14, 'sine', 0.2, { a: 0.2, lp: 400 }); break;
      case 'pulse': if (s % 4 === 0) T(midi(root - 12), spb * 3, 'triangle', 0.2, { lp: 600 }); break;
      case 'bounce': if (s === 0 || s === 6 || s === 10) T(midi(root - 12 + (s === 10 ? 7 : 0)), spb * 2, 'triangle', 0.22, { lp: 700 }); break;
      case 'drive': if (s % 2 === 0) T(midi(root - 12 + (s % 8 === 6 ? 12 : 0)), spb * 1.6, 'sawtooth', 0.13, { lp: 500, sweep: 1400 }); break;
      case 'waltz':
        if (s === 0) T(midi(root - 12), spb * 3, 'triangle', 0.2);
        if (s === 4 || s === 8) { T(tone(1), spb * 2, 'triangle', 0.06); T(tone(2), spb * 2, 'triangle', 0.06); }
        break;
      case 'drone': if (s === 0) { T(midi(root - 12), spb * 15, 'sine', 0.18, { a: 0.15 }); T(midi(root - 5), spb * 15, 'sine', 0.08, { a: 0.15 }); } break;
      case 'oompah': if (s % 4 === 0) T(midi(root - 12 + (s % 8 === 4 ? 7 : 0)), spb * 2, 'square', 0.16, { lp: 500 }); break;
      default: break;
    }
    // arps
    switch (m.arp) {
      case 'eighth': if (s % 2 === 0) T(tone([0, 1, 2, 3, 2, 1, 3, 2][s / 2], 1), spb * 1.5, 'square', 0.035, { lp: 2600, send: 0.5 }); break;
      case 'sixteenth': T(tone([0, 2, 1, 3][s % 4], 1 + (s % 8 > 5 ? 1 : 0)), spb * 0.9, 'square', 0.028, { lp: 3200, send: 0.3 }); break;
      case 'sparkle': if (this._rand() < 0.3) T(tone(Math.floor(this._rand() * 5), 2 + Math.floor(this._rand() * 2)), spb * 2, 'sine', 0.05, { send: 0.8, rev: 0.6 }); break;
      case 'pizz': if (s % 2 === 0 && s !== 14) T(tone([0, 2, 1, 2, 3, 2, 1][s / 2] || 0, 1), spb * 0.8, 'triangle', 0.09, { rev: 0.3 }); break;
      case 'blips': { const k = BLIP_STEPS.indexOf(s); if (k >= 0) playVoice(a, 'men', tone(BLIP_IDX[k], 2), t, spb * 0.6, 0.03, bus); break; }
      case 'musicbox': if (s % 2 === 0) playVoice(a, 'plush', tone(BOX_IDX[s / 2], 2), t, spb * 2.5, 0.07, bus); break;
      case 'lute': { const k = LUTE_STEPS.indexOf(s); if (k >= 0) T(tone(LUTE_IDX[k], 1), spb * 1.4, 'triangle', 0.08, { lp: 2200, rev: 0.35 }); break; }
      case 'squeeze': if (s % 4 === 2) for (let i = 0; i < 3; i++) playVoice(a, 'pirates', tone(i, 1), t, spb * 1.5, 0.03, bus); break;
      default: break;
    }
    // leads
    switch (m.lead) {
      case 'hero': if (bar % 8 >= 4 && HERO[s] != null) T(tone(HERO[s], 2), spb * 2, 'sawtooth', 0.03, { lp: 2200, send: 0.4, rev: 0.4, a: 0.02 }); break;
      case 'wander': if (s % 4 === 0 && this._rand() < 0.45) T(midi(69 + PENTA[Math.floor(this._rand() * PENTA.length)]), spb * 6, 'triangle', 0.04, { a: 0.08, send: 0.6, rev: 0.7 }); break;
      case 'cute': if ((s === 0 || s === 3 || s === 6 || s === 8 || s === 11) && this._rand() < 0.7) T(tone(Math.floor(this._rand() * 4), 2), spb, 'sine', 0.06, { send: 0.3 }); break;
      case 'alarm': if ((bar % 2 === 1 || (m.phases && this.phase === 3)) && (s === 0 || s === 4)) T(tone(2, 2), spb * 3, 'sawtooth', 0.03, { lp: 1800, sweep: 600, send: 0.4 }); break;
      case 'run': // every fourth bar: a rising run of chord tones on steps 8 to 15
        if (bar % 4 === 3 && s >= 8) {
          const up = iv.filter((x) => x < 12), i = s - 8;
          T(midi(root + 12 + up[i % up.length] + 12 * Math.floor(i / up.length)), spb, 'sine', 0.035, { send: 0.3 });
        }
        break;
      case 'flute': if ((s === 0 || s === 8) && this._rand() < 0.6) playVoice(a, 'fantasy', midi(DMIN_PENTA[Math.floor(this._rand() * DMIN_PENTA.length)]), t, spb * 7, 0.05, bus); break;
      case 'shanty': { const i = SHANTY[bar % 2][s]; if (i != null) T(tone(i, 2), spb * 1.8, 'sawtooth', 0.03, { lp: 2000, a: 0.01 }); break; }
      default: break;
    }
    // home port: the title tune, quietly, on top of the faction's dock motif
    if (this.home && bar % 8 >= 4 && HERO[s] != null) T(tone(HERO[s], 2), spb * 2, 'sawtooth', 0.016, { lp: 2000, rev: 0.4, a: 0.02 });
    // drums
    switch (m.drums) {
      case 'full':
        if (s % 4 === 0) a._kick(t, 0.5);
        if (s === 4 || s === 12) a._snare(t, 0.22);
        a._hat(t, s % 2 ? 0.035 : 0.07);
        if (s === 14 && bar % 4 === 3) a._snare(t, 0.16);
        break;
      case 'soft': if (s === 0 || s === 8) a._kick(t, 0.32); if (s % 4 === 2) a._hat(t, 0.04); break;
      case 'shaker': if (s % 2 === 0) a._hat(t, s % 4 === 0 ? 0.05 : 0.03); if (s === 0) a._kick(t, 0.2); break;
      case 'tidy': if (s % 4 === 2) a._hat(t, 0.03); if (s === 0) a._kick(t, 0.18); break;
      case 'waltz': if (s === 4 || s === 8) a._hat(t, 0.025); break;
      case 'hand': if (s === 0) a._kick(t, 0.16); else if (s === 6) a._kick(t, 0.1); else if (s === 10) a._kick(t, 0.12); break;
      case 'stomp':
        if (s === 0 || s === 8) a._kick(t, 0.35);
        if (s === 4 || s === 12) a._snare(t, 0.14);
        if (s % 4 === 2) a._hat(t, 0.03);
        break;
      default: break;
    }
  }

  // One-shot fanfares on the effects bus (60 8.7). `arg`: the faction for pledge, homePort and allyTier;
  // the new phase (2 or 3) for bossPhase. Returns false when the context is not running.
  sting(name, arg) {
    const a = this.a;
    if (!a.ready()) return false;
    const t0 = a.now() + 0.02, fx = a.fx;
    const T = (f, d, ty, g, o, dt = 0) => a._tone(f, t0 + dt, d, ty, g, o || NO, fx);
    const V = (f, d, g, dt = 0) => playVoice(a, arg, f, t0 + dt, d, g, fx);
    a._track = true; a._end = t0;
    switch (name) {
      case 'pledge': {
        a.duck('music', 0.25, 2.8);
        a._kick(t0, 0.4, fx); a._kick(t0 + 0.12, 0.3, fx); a._kick(t0 + 0.24, 0.45, fx);
        const brass = (f, d, dt) => { T(f, d, 'sawtooth', 0.09, { lp: 1200, sweep: 2400 }, dt); T(f / 2, d, 'sawtooth', 0.05, { lp: 1200, sweep: 2400 }, dt); };
        brass(392, 0.18, 0); brass(523.25, 0.18, 0.2); brass(659.25, 0.18, 0.4); brass(783.99, 0.5, 0.6);
        brass(659.25, 0.14, 1.15); brass(783.99, 0.14, 1.3); brass(1046.5, 1.1, 1.45);
        for (const f of [261.63, 329.63, 392, 523.25]) T(f, 1.1, 'triangle', 0.06, { rev: 0.6 }, 1.45);
        a._noiseHit(t0 + 1.45, 1.2, 0.2, 'highpass', 6000, fx); a._kick(t0 + 1.45, 0.5, fx);
        if (arg === 'pirates') { // an A minor stab and a growl
          for (const f of [440, 523.25, 659.25]) V(f, 0.25, 0.05, 2.0);
          T(110, 0.3, 'sawtooth', 0.1, { slide: 80, lp: 500 }, 2.06);
        } else {
          const tag = { men: [1568, 2093], plush: [2093, 2637], fantasy: [1175, 1568] }[arg] || [1047, 1568];
          V(tag[0], 0.16, 0.08, 2.0); V(tag[1], 0.4, 0.08, 2.16);
        }
        break;
      }
      case 'bossPhase':
        a.duck('music', 0.4, 1.0);
        a._swell(t0, 0.5, 0.2, 'highpass', 2000, 9000, fx);
        for (const f of [73.42, 110, 146.83]) T(f, 0.6, 'sawtooth', 0.1, { lp: 700, sweep: 1500 }, 0.5);
        T(880, 0.4, 'sawtooth', 0.05, { slide: 622, lp: 1800 }, 0.5);
        if (arg) this.bossPhase(arg);
        break;
      case 'homePort': {
        a.duck('music', 0.5, 0.8);
        const notes = [523.25, 659.25, 783.99, 659.25, 1046.5];
        notes.forEach((f, i) => V(f, i === 4 ? 0.4 : 0.1, 0.11, i * 0.1));
        break;
      }
      case 'allyTier':
        a.duck('music', 0.5, 1.0);
        a.sfx('repUp');
        [880, 1108.73, 1318.51].forEach((f, i) => V(f, i === 2 ? 0.35 : 0.12, 0.11, 0.35 + i * 0.1));
        break;
      default: a._track = false; return false;
    }
    a._voiceEnd(a._end); a._track = false;
    return true;
  }
}
