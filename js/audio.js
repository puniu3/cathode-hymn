// OWNER: audio agent. All sound: synthesized SFX + procedural multi-track soundtrack.
// Pure Web Audio (oscillators / noise buffers / biquads / delays). No samples, no network.
//
// Architecture (per CONTRACTS.md):
//   instruments -> per-track gains (+ per-layer gains, pad sidechain duck) -> musicBus
//   sfx voices  -> sfxBus
//   musicBus + sfxBus -> masterGain(0.5) -> brick-wall DynamicsCompressor -> destination
//   AnalyserNode (fftSize 128) taps musicBus -> conductor.wave each updateAudio tick.
// Two-clock lookahead scheduler: updateAudio (60Hz) schedules any 16th-note grid slots that
// fall within ctx.currentTime + 0.12s. Mute = ctx.suspend(). Pause = duck musicBus + gate sfx.

import { G } from './state.js';

export const conductor = {
  bpm: 100, bar: 0, beat: 0, sixteenth: 0, beatPhase: 0, section: 'title',
  wave: new Float32Array(64),
};

// ---------------------------------------------------------------------------
// module state
// ---------------------------------------------------------------------------

let ctx = null;
let unlocked = false;
let audioDead = false;            // AudioContext construction failed; everything no-ops
let muted = false;
let pausedFlag = false;

let masterGain = null, limiter = null, musicBus = null, sfxBus = null, analyser = null;
let delayIn = null, delayNode = null;            // dotted-8th feedback delay send
let revIn = null;                                 // 4-line FDN reverb send
let noiseBuf = null, fanBuf = null, humBuf = null;

let pendingMusic = null;          // last music() request (also pre-unlock memory)
let playing = null;               // current track instance
const dying = [];                 // fading-out track instances awaiting disconnect

let voices = 0;                   // live scheduled sources (rough polyphony budget)
const V_HARD = 90;                // absolute source cap (~24 musical voices of 2-5 osc)
const V_MID = 60;                 // skip prio-1 (pads/lead/stabs) above this
const V_LOW = 36;                 // skip prio-2 (arps/hats/ornaments) above this

let waveZeroed = false;

// sfx throttles / round-robins (timestamps in ctx time)
let lastShotT = -1, lastHitT = -1, hitRR = 0, itemRR = 0;
// graze chain state
let grazeIdx = 0, lastGrazeReal = -10, grazeSlotT = 0;

try { muted = localStorage.getItem('bh.muted') === '1'; } catch (e) { /* private mode */ }

// ---------------------------------------------------------------------------
// small helpers (init-time / note-rate only — never per-frame hot loop work)
// ---------------------------------------------------------------------------

function nf(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }

function voiceDone() { voices--; }

function budget(prio) {
  if (voices >= V_HARD) return false;
  if (prio >= 2 && voices >= V_LOW) return false;
  if (prio >= 1 && voices >= V_MID) return false;
  return true;
}

// oscillator with hard start/stop and voice accounting
function mkOsc(type, freq, t0, t1) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  o.start(t0); o.stop(t1);
  voices++; o.onended = voiceDone;
  return o;
}

// looping noise source slice with hard stop and voice accounting
function mkNoise(buf, t0, t1) {
  const s = ctx.createBufferSource();
  s.buffer = buf; s.loop = true;
  s.start(t0, Math.random() * (buf.duration - 0.05));
  s.stop(t1);
  voices++; s.onended = voiceDone;
  return s;
}

// exponential attack -> exponential decay to silence at tEnd
function decayEnv(dest, t0, atk, peak, tEnd) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, tEnd);
  g.connect(dest);
  return g;
}

// attack -> hold at peak until tHold -> release to silence at tEnd
function susEnv(dest, t0, atk, peak, tHold, tEnd) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + atk);
  g.gain.setValueAtTime(Math.max(peak, 0.0002), tHold);
  g.gain.exponentialRampToValueAtTime(0.0001, tEnd);
  g.connect(dest);
  return g;
}

function sendTo(node, bus, amt) {
  if (!bus || amt <= 0) return;
  const g = ctx.createGain();
  g.gain.value = amt;
  node.connect(g); g.connect(bus);
}

// ---------------------------------------------------------------------------
// noise buffers (built once at unlock)
// ---------------------------------------------------------------------------

function buildBuffers() {
  const sr = ctx.sampleRate;
  // white noise, 1s
  noiseBuf = ctx.createBuffer(1, sr, sr);
  const w = noiseBuf.getChannelData(0);
  for (let i = 0; i < w.length; i++) w[i] = Math.random() * 2 - 1;
  // brown-ish fan rumble, 2s, decorrelated from white
  fanBuf = ctx.createBuffer(1, sr * 2, sr);
  const f = fanBuf.getChannelData(0);
  let acc = 0;
  for (let i = 0; i < f.length; i++) {
    acc += (Math.random() * 2 - 1) * 0.04;
    acc *= 0.985;
    f[i] = acc * 6;
  }
  // 60Hz mains hum + harmonics + grit, exactly 1s so the loop is seamless
  humBuf = ctx.createBuffer(1, sr, sr);
  const h = humBuf.getChannelData(0);
  for (let i = 0; i < h.length; i++) {
    const t = i / sr;
    h[i] = Math.sin(t * 60 * 2 * Math.PI) * 0.55
         + Math.sin(t * 120 * 2 * Math.PI) * 0.28
         + Math.sin(t * 180 * 2 * Math.PI) * 0.12 * (1 + (Math.random() - 0.5) * 0.4);
  }
}

// ---------------------------------------------------------------------------
// audio graph
// ---------------------------------------------------------------------------

function buildGraph() {
  limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.1;
  limiter.connect(ctx.destination);

  masterGain = ctx.createGain();
  masterGain.gain.value = 0.5;
  masterGain.connect(limiter);

  musicBus = ctx.createGain();
  musicBus.gain.value = 1;
  musicBus.connect(masterGain);

  sfxBus = ctx.createGain();
  sfxBus.gain.value = 0.9;
  sfxBus.connect(masterGain);

  analyser = ctx.createAnalyser();
  analyser.fftSize = 128;
  musicBus.connect(analyser);

  // dotted-8th feedback delay: in -> delay -> (wet out) ; delay -> LP -> fb -> delay
  delayIn = ctx.createGain(); delayIn.gain.value = 1;
  delayNode = ctx.createDelay(1.0);
  delayNode.delayTime.value = 0.281;
  const dLP = ctx.createBiquadFilter();
  dLP.type = 'lowpass'; dLP.frequency.value = 3000;
  const dFb = ctx.createGain(); dFb.gain.value = 0.45;
  const dWet = ctx.createGain(); dWet.gain.value = 0.5;
  delayIn.connect(delayNode);
  delayNode.connect(dLP); dLP.connect(dFb); dFb.connect(delayNode);
  delayNode.connect(dWet); dWet.connect(musicBus);

  // cheap FDN reverb: 4 cross-fed delay lines in a ring, lowpassed, tapped to a return
  revIn = ctx.createGain(); revIn.gain.value = 1;
  const times = [0.089, 0.107, 0.127, 0.151];
  const lines = [];
  const revOut = ctx.createGain(); revOut.gain.value = 0.3;
  revOut.connect(musicBus);
  for (let i = 0; i < 4; i++) {
    const d = ctx.createDelay(0.5);
    d.delayTime.value = times[i];
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 3500;
    const fb = ctx.createGain(); fb.gain.value = 0.58;
    d.connect(lp); lp.connect(fb);
    revIn.connect(d);
    d.connect(revOut);
    lines.push({ d, fb });
  }
  for (let i = 0; i < 4; i++) lines[i].fb.connect(lines[(i + 1) % 4].d);

  // ambience bed: 60Hz hum + cabinet fan, looping forever under everything
  const humSrc = ctx.createBufferSource();
  humSrc.buffer = humBuf; humSrc.loop = true; humSrc.start();
  const humG = ctx.createGain(); humG.gain.value = 0.016;
  humSrc.connect(humG); humG.connect(musicBus);

  const fanSrc = ctx.createBufferSource();
  fanSrc.buffer = fanBuf; fanSrc.loop = true; fanSrc.start();
  const fanLP = ctx.createBiquadFilter();
  fanLP.type = 'lowpass'; fanLP.frequency.value = 320;
  const fanG = ctx.createGain(); fanG.gain.value = 0.05;
  fanSrc.connect(fanLP); fanLP.connect(fanG); fanG.connect(musicBus);
}

/**
 * Idempotent. Called by main on every keydown — create/resume the AudioContext on first call,
 * then start whatever music() was last requested.
 */
export function ensureAudio() {
  if (audioDead) return;
  if (!ctx) {
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) { audioDead = true; return; }
    buildBuffers();
    buildGraph();
    unlocked = true;
    if (muted) ctx.suspend();
    if (pendingMusic) startTrack(pendingMusic);
    return;
  }
  if (!muted && ctx.state === 'suspended') ctx.resume();
}

// ---------------------------------------------------------------------------
// instruments (all schedule into `dest` at absolute ctx time t; all hard-stopped)
// ---------------------------------------------------------------------------

const SSAW_DET = [-19, -8, 0, 8, 19];

// 5-saw detuned supersaw through a lowpass; the big synthwave voice
function ssawNote(dest, t, f, dur, vol, cutoff, dlyAmt) {
  const g = decayEnv(dest, t, 0.012, vol, t + dur + 0.18);
  const flt = ctx.createBiquadFilter();
  flt.type = 'lowpass'; flt.frequency.value = cutoff; flt.Q.value = 0.8;
  flt.connect(g);
  for (let i = 0; i < 5; i++) {
    const o = mkOsc('sawtooth', f, t, t + dur + 0.2);
    o.detune.value = SSAW_DET[i];
    o.connect(flt);
  }
  if (dlyAmt) sendTo(g, delayIn, dlyAmt);
}

function ssawChord(dest, t, chord, dur, vol, cutoff, dlyAmt, prio) {
  for (let i = 0; i < chord.length; i++) {
    if (!budget(prio)) return;
    ssawNote(dest, t, nf(chord[i]), dur, vol, cutoff, i === 0 ? dlyAmt : 0);
  }
}

// FM bass: sine carrier + sine modulator into carrier.frequency, decaying index
function fmBass(dest, t, f, dur, vol, index) {
  const car = mkOsc('sine', f, t, t + dur + 0.06);
  const mod = mkOsc('sine', f, t, t + dur + 0.06);
  const mg = ctx.createGain();
  mg.gain.setValueAtTime(f * index, t);
  mg.gain.exponentialRampToValueAtTime(Math.max(f * 0.4, 1), t + dur);
  mod.connect(mg); mg.connect(car.frequency);
  const g = decayEnv(dest, t, 0.004, vol, t + dur + 0.05);
  car.connect(g);
}

// square + triangle sub one octave down, shared 5.5Hz vibrato LFO (±12 cents)
function leadNote(dest, t, f, dur, vol, dlyAmt) {
  const o1 = mkOsc('square', f, t, t + dur + 0.1);
  const o2 = mkOsc('triangle', f / 2, t, t + dur + 0.1);
  const lfo = mkOsc('sine', 5.5, t, t + dur + 0.1);
  const lg = ctx.createGain(); lg.gain.value = 12;
  lfo.connect(lg); lg.connect(o1.detune); lg.connect(o2.detune);
  const g = susEnv(dest, t, 0.015, vol, t + dur * 0.7, t + dur + 0.08);
  const subG = ctx.createGain(); subG.gain.value = 0.55;
  o1.connect(g); o2.connect(subG); subG.connect(g);
  if (dlyAmt) sendTo(g, delayIn, dlyAmt);
}

// detuned-triangle hymn pad (title / breather): slow swell, soft saw sheen
function hymnPad(dest, t, chord, dur, vol) {
  for (let i = 0; i < chord.length; i++) {
    if (!budget(1)) return;
    const f = nf(chord[i]);
    const g = susEnv(dest, t, dur * 0.3, vol, t + dur * 0.7, t + dur + 0.9);
    const a = mkOsc('triangle', f, t, t + dur + 1);
    const b = mkOsc('triangle', f, t, t + dur + 1);
    a.detune.value = -6; b.detune.value = 6;
    a.connect(g); b.connect(g);
    if (i === chord.length - 1) {
      const sheen = mkOsc('sawtooth', f, t, t + dur + 1);
      const sf = ctx.createBiquadFilter();
      sf.type = 'lowpass'; sf.frequency.value = 1400;
      const sg = ctx.createGain(); sg.gain.value = 0.25;
      sheen.connect(sf); sf.connect(sg); sg.connect(g);
    }
    sendTo(g, revIn, 0.35);
  }
}

// 6-saw synth choir, lowpass 1.2kHz with slow cutoff LFO (boss P2)
function choirPad(dest, t, chord, dur, vol) {
  const g = susEnv(dest, t, 0.5, vol, t + dur * 0.8, t + dur + 0.6);
  const flt = ctx.createBiquadFilter();
  flt.type = 'lowpass'; flt.frequency.value = 1200; flt.Q.value = 1.2;
  flt.connect(g);
  const lfo = mkOsc('sine', 0.3, t, t + dur + 0.6);
  const lg = ctx.createGain(); lg.gain.value = 420;
  lfo.connect(lg); lg.connect(flt.frequency);
  let n = 0;
  for (let i = 0; i < chord.length && n < 6; i++) {
    const f = nf(chord[i]);
    for (let k = 0; k < 2 && n < 6; k++, n++) {
      const o = mkOsc('sawtooth', f, t, t + dur + 0.7);
      o.detune.value = k === 0 ? -10 : 10;
      o.connect(flt);
    }
  }
  sendTo(g, revIn, 0.4);
}

// Karplus-Strong-flavored pluck: noise impulse exciting two resonant bandpasses,
// plus a sine body — glassy, used for arps / graze / jingles
function pluck(dest, t, f, dur, vol, dlyAmt) {
  const g = decayEnv(dest, t, 0.003, vol, t + dur);
  const s = mkNoise(noiseBuf, t, t + 0.012);
  const exG = ctx.createGain();
  exG.gain.setValueAtTime(2.2, t);
  exG.gain.exponentialRampToValueAtTime(0.0001, t + 0.01);
  const b1 = ctx.createBiquadFilter();
  b1.type = 'bandpass'; b1.frequency.value = f; b1.Q.value = 22;
  const b2 = ctx.createBiquadFilter();
  b2.type = 'bandpass'; b2.frequency.value = f; b2.Q.value = 22;
  s.connect(exG); exG.connect(b1); b1.connect(b2); b2.connect(g);
  const body = mkOsc('sine', f, t, t + dur);
  const bg = ctx.createGain();
  bg.gain.setValueAtTime(vol * 0.5, t);
  bg.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.5);
  body.connect(bg); bg.connect(dest);
  if (dlyAmt) sendTo(g, delayIn, dlyAmt);
}

// inharmonic bell: partials at 1x / 2.76x / 5.40x (score jingles, extend)
const BELL_P = [1, 2.76, 5.40];
const BELL_G = [1, 0.45, 0.22];
function bell(dest, t, f, dur, vol, dlyAmt, revAmt) {
  const g = ctx.createGain(); g.gain.value = 1; g.connect(dest);
  for (let i = 0; i < 3; i++) {
    const o = mkOsc('sine', f * BELL_P[i], t, t + dur + 0.05);
    const pg = decayEnv(g, t, 0.002, vol * BELL_G[i], t + dur * (1 - i * 0.3));
    o.connect(pg);
  }
  if (dlyAmt) sendTo(g, delayIn, dlyAmt);
  sendTo(g, revIn, revAmt === undefined ? 0.25 : revAmt);
}

// filtered noise hit (snare bodies, crashes, clicks, hats)
function noiseHit(dest, t, dur, vol, ftype, freq, q) {
  const s = mkNoise(noiseBuf, t, t + dur + 0.05);
  const f = ctx.createBiquadFilter();
  f.type = ftype; f.frequency.value = freq; f.Q.value = q;
  const g = decayEnv(dest, t, 0.001, vol, t + dur);
  s.connect(f); f.connect(g);
  return g;
}

// drums
function kick(dest, t, vol) {
  const o = mkOsc('sine', 150, t, t + 0.26);
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.08);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
  o.connect(g); g.connect(dest);
  noiseHit(dest, t, 0.008, vol * 0.5, 'highpass', 4000, 0.7);
}

function snare(dest, t, vol) {
  noiseHit(dest, t, 0.12, vol, 'bandpass', 1800, 2);
  const o = mkOsc('sine', 180, t, t + 0.09);
  const g = decayEnv(dest, t, 0.002, vol * 0.7, t + 0.08);
  o.connect(g);
}

function hat(dest, t, vol, open) {
  noiseHit(dest, t, open ? 0.09 : 0.03, vol, 'highpass', 8000, 0.7);
}

function tom(dest, t, f0, vol) {
  const o = mkOsc('sine', f0, t, t + 0.22);
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f0 * 0.55, t + 0.18);
  const g = decayEnv(dest, t, 0.003, vol, t + 0.2);
  o.connect(g);
  noiseHit(dest, t, 0.02, vol * 0.25, 'bandpass', f0 * 6, 1.5);
}

// fake sidechain pump on a pad-bus gain after each kick
function pump(duckGain, t, eighth) {
  duckGain.gain.setValueAtTime(0.25, t);
  duckGain.gain.linearRampToValueAtTime(1, t + eighth);
}

// ---------------------------------------------------------------------------
// music data (midi note numbers; -1 = rest). Composed per DESIGN.md.
// ---------------------------------------------------------------------------

// TITLE — E minor 100bpm hymn, 16-bar loop, chords 2 bars each: Em C G D (x2)
const T_PADS = [
  [52, 59, 64, 67],   // Em: E3 B3 E4 G4
  [48, 55, 64, 67],   // C
  [55, 62, 67, 71],   // G
  [50, 57, 66, 69],   // D
];
const T_ARPN = [
  [64, 67, 71, 74, 76, 79],
  [60, 64, 67, 72, 76, 79],
  [67, 71, 74, 76, 79, 83],
  [62, 66, 69, 74, 78, 81],
];
const T_ARP_PAT = [0, -1, 2, -1, 4, -1, 2, 5, 4, -1, 2, -1, 1, -1, 0, -1]; // 16 eighths / 2 bars
// melody events (bars 8-15): [slotInLoop, midi, lengthIn16ths]
const T_MEL_EV = [
  [128, 71, 4], [134, 67, 2], [136, 69, 4], [140, 71, 4],
  [144, 76, 8], [156, 74, 4],
  [160, 72, 4], [166, 71, 2], [168, 69, 4], [172, 67, 4],
  [176, 67, 12],
  [192, 67, 4], [198, 71, 2], [200, 74, 4], [204, 76, 4],
  [208, 74, 8], [216, 71, 8],
  [224, 69, 4], [230, 66, 2], [232, 69, 4], [236, 71, 4],
  [240, 74, 8], [248, 71, 8],
];
const T_MEL_N = new Int16Array(256).fill(-1);
const T_MEL_L = new Int16Array(256).fill(0);
for (let i = 0; i < T_MEL_EV.length; i++) {
  T_MEL_N[T_MEL_EV[i][0]] = T_MEL_EV[i][1];
  T_MEL_L[T_MEL_EV[i][0]] = T_MEL_EV[i][2];
}
// extend cue = first 4 hymn-melody notes, per DESIGN.md
const EXTEND_NOTES = [71, 67, 69, 71];

// STAGE — E minor 160bpm, 8-bar loop: Em Em C D Em Em G D
const S_ROOT = [40, 40, 36, 38, 40, 40, 43, 38];
const S_STAB = [
  [64, 67, 71], [64, 67, 71], [60, 64, 67], [62, 66, 69],
  [64, 67, 71], [64, 67, 71], [67, 71, 74], [62, 66, 69],
];
const S_BASS = [0, -1, 0, 0, 12, -1, 0, -1, 0, -1, 0, 7, 12, -1, 10, 12];
const S_ARP = [0, 7, 10, 12]; // 1 - 5 - b7 - 8
const S_LEAD_EV = [
  [0, 76, 4], [4, 79, 2], [6, 81, 2], [8, 83, 4], [12, 81, 2], [14, 79, 2],
  [16, 81, 4], [20, 79, 2], [22, 76, 2], [24, 74, 4], [28, 76, 4],
  [32, 79, 4], [36, 76, 2], [38, 72, 2], [40, 76, 8],
  [48, 78, 4], [52, 81, 4], [56, 74, 4], [60, 78, 4],
  [64, 83, 6], [70, 81, 2], [72, 79, 4], [76, 76, 4],
  [80, 81, 6], [86, 79, 2], [88, 76, 4], [92, 74, 4],
  [96, 79, 4], [100, 83, 4], [104, 86, 8],
  [112, 81, 4], [116, 78, 4], [120, 74, 4], [124, 71, 4],
];
const S_LEAD_N = new Int16Array(128).fill(-1);
const S_LEAD_L = new Int16Array(128).fill(0);
for (let i = 0; i < S_LEAD_EV.length; i++) {
  S_LEAD_N[S_LEAD_EV[i][0]] = S_LEAD_EV[i][1];
  S_LEAD_L[S_LEAD_EV[i][0]] = S_LEAD_EV[i][2];
}
// midboss strip: tritone gallop on B1/F2 + floor toms + alarm
const MB_BASS = [35, 35, -1, 35, 41, -1, 35, -1, 35, 35, -1, 35, 41, 41, -1, 35];
const MB_TOM = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 1];

// BOSS — E Phrygian dominant 172bpm
const PHRYG = [0, 1, 4, 5, 7, 8, 10];
const B_RIFF = [0, 0, 1, 0, 0, 1, 0, 0, 7, 0, 1, 0, 4, -1, 1, 0]; // hammering F->E
const B_P2_ROOT = [40, 43, 46];          // E -> G -> Bb chromatic mediants
const B_P2_CH = [[64, 68, 71, 76], [67, 71, 74, 79], [70, 74, 77, 82]];
const B_P1_E = [64, 68, 71];             // E major stab
const B_P1_F = [65, 69, 72];             // F major stab (the b2 slam)
// P3 lead phrase: [slot, scaleDegreeIdx, lengthIn16ths] over 4 bars; harmonized +2 degrees
const B_LEAD_EV = [
  [0, 4, 2], [2, 5, 2], [4, 4, 4], [8, 3, 2], [10, 2, 2], [12, 1, 4],
  [16, 2, 2], [18, 3, 2], [20, 4, 4], [24, 7, 4], [28, 6, 4],
  [32, 5, 2], [34, 6, 2], [36, 7, 4], [40, 8, 2], [42, 7, 2], [44, 6, 4],
  [48, 5, 4], [52, 4, 2], [54, 2, 2], [56, 1, 4], [60, 0, 4],
];
const B_LEAD_N = new Int16Array(64).fill(-1);
const B_LEAD_L = new Int16Array(64).fill(0);
for (let i = 0; i < B_LEAD_EV.length; i++) {
  B_LEAD_N[B_LEAD_EV[i][0]] = B_LEAD_EV[i][1];
  B_LEAD_L[B_LEAD_EV[i][0]] = B_LEAD_EV[i][2];
}
function phrygF(root, degIdx, harm) {
  const d = degIdx + harm;
  return nf(root + PHRYG[d % 7] + 12 * Math.floor(d / 7));
}

// WIN — E major fanfare I IV V I then gentle loop
const W_CH = [[64, 68, 71], [69, 73, 76], [71, 75, 78], [64, 68, 71]];
const W_ROOT = [40, 45, 47, 40];
const W_PADS = [[52, 59, 64, 68], [57, 64, 69, 73]];
const W_BELLS = [88, 83, 80, 76];

// GAMEOVER — sparse Em lament
const GO_PAD = [40, 52, 59, 64, 67];
const GO_MEL_N = new Int16Array(128).fill(-1);
GO_MEL_N[0] = 76; GO_MEL_N[20] = 74; GO_MEL_N[32] = 71; GO_MEL_N[56] = 72;
GO_MEL_N[64] = 71; GO_MEL_N[96] = 67; GO_MEL_N[112] = 69;

// graze pentatonic runs per track (semitone offsets from the run root)
const PENTA_MIN = [0, 3, 5, 7, 10];
const PENTA_PHR = [0, 1, 4, 7, 10];
const PENTA_MAJ = [0, 2, 4, 7, 9];

// ---------------------------------------------------------------------------
// track lifecycle
// ---------------------------------------------------------------------------

const TRACKS = {
  title:    { bpm: 100, vol: 0.8,  sched: schedTitle,    scale: PENTA_MIN },
  stage:    { bpm: 160, vol: 0.95, sched: schedStage,    scale: PENTA_MIN },
  boss:     { bpm: 172, vol: 0.95, sched: schedBoss,     scale: PENTA_PHR },
  win:      { bpm: 112, vol: 0.85, sched: schedWin,      scale: PENTA_MAJ },
  gameover: { bpm: 66,  vol: 0.75, sched: schedGameover, scale: PENTA_MIN },
};

function makeTrack(name, now) {
  const def = TRACKS[name];
  const out = ctx.createGain();
  out.gain.setValueAtTime(0.0001, now);
  out.gain.exponentialRampToValueAtTime(def.vol, now + 0.6);
  out.connect(musicBus);
  const duck = ctx.createGain(); // sidechain-pumped pad/stab bus
  duck.gain.value = 1;
  duck.connect(out);
  const tr = {
    name, def, out, duck,
    bpm: def.bpm,
    s16: 60 / def.bpm / 4,
    startTime: now + 0.08,
    nextTime: now + 0.08,
    slot: 0,
    ph: 1,               // boss phase cache
    L: null, lt: null,   // stage intensity layers + last targets
  };
  if (name === 'stage') {
    tr.L = [ctx.createGain(), ctx.createGain(), ctx.createGain(), ctx.createGain()];
    tr.lt = [1, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      tr.L[i].gain.value = i === 0 ? 1 : 0;
      tr.L[i].connect(i === 2 ? duck : out); // stabs ride the sidechain duck
    }
  }
  if (name === 'win') {
    // tube-powering-down intro: decaying sine fall + falling noise sweep, then ~2s
    // of near-silence (just the ambience bed) before the fanfare grid starts.
    const o = mkOsc('sine', nf(64), now, now + 2.1);
    o.frequency.setValueAtTime(nf(64), now);
    o.frequency.exponentialRampToValueAtTime(nf(38), now + 1.8);
    const g = decayEnv(out, now, 0.01, 0.5, now + 2.0);
    o.connect(g);
    const ns = mkNoise(noiseBuf, now, now + 1.7);
    const nbp = ctx.createBiquadFilter();
    nbp.type = 'bandpass'; nbp.Q.value = 1.2;
    nbp.frequency.setValueAtTime(5200, now);
    nbp.frequency.exponentialRampToValueAtTime(120, now + 1.5);
    const ng = decayEnv(out, now, 0.02, 0.3, now + 1.6);
    ns.connect(nbp); nbp.connect(ng);
    tr.startTime = now + 3.8;
    tr.nextTime = now + 3.8;
  }
  // dotted-8th delay follows the track tempo
  delayNode.delayTime.setTargetAtTime(0.75 * 60 / def.bpm, now, 0.2);
  return tr;
}

function fadeOut(tr, dur) {
  const now = ctx.currentTime;
  tr.out.gain.cancelScheduledValues(now);
  tr.out.gain.setValueAtTime(Math.max(tr.out.gain.value, 0.0002), now);
  tr.out.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  tr.killAt = now + dur + 0.3;
  dying.push(tr);
}

function startTrack(name) {
  if (playing && playing.name === name) return;
  const now = ctx.currentTime;
  if (playing) { fadeOut(playing, 0.6); playing = null; }
  if (!name || !TRACKS[name]) return;
  playing = makeTrack(name, now);
}

// ---------------------------------------------------------------------------
// per-track slot schedulers (called once per 16th-note grid slot)
// ---------------------------------------------------------------------------

function schedTitle(tr, slot, t) {
  const ls = slot % 256;             // 16-bar loop
  const bar = (ls / 16) | 0;
  const ci = (bar >> 1) & 3;
  const s16 = tr.s16;
  // swelling hymn pad, one chord per 2 bars
  if (ls % 32 === 0 && budget(1)) hymnPad(tr.out, t, T_PADS[ci], s16 * 30, 0.16);
  // lone 1/8 arp drowning in delay
  if (ls % 2 === 0 && budget(2)) {
    const pi = T_ARP_PAT[(ls >> 1) % 16];
    if (pi >= 0) pluck(tr.out, t, nf(T_ARPN[ci][pi]), 0.5, 0.12, 0.85);
  }
  // melody enters bar 9 (second pass through the progression)
  const m = T_MEL_N[ls];
  if (m >= 0 && budget(1)) {
    leadNote(tr.out, t, nf(m), s16 * T_MEL_L[ls], 0.1, 0.3);
    bell(tr.out, t, nf(m + 12), 1.6, 0.05, 0.4);
  }
}

function schedStage(tr, slot, t) {
  const sec = G.section;
  if (sec === 'midboss') { schedMidboss(tr, slot, t); return; }
  if (sec === 'breather') {
    if (slot % 32 === 0 && budget(1)) {
      hymnPad(tr.L[0], t, T_PADS[((slot >> 5) & 3)], tr.s16 * 30, 0.15);
    }
    return;
  }
  const ls = slot % 128;             // 8-bar loop
  const bar = (ls / 16) | 0;
  const st = ls % 16;
  const s16 = tr.s16;
  const root = S_ROOT[bar];
  // L0: kick four-on-floor (+ ghost) and FM bass — the heartbeat, always on
  if (st % 4 === 0 || (st === 14 && (bar & 3) === 3)) {
    kick(tr.L[0], t, 0.95);
    pump(tr.duck, t, s16 * 2);
  }
  const bo = S_BASS[st];
  if (bo >= 0 && budget(0)) fmBass(tr.L[0], t, nf(root + bo - 12), s16 * 1.8, 0.5, 5);
  // L1: snare backbeat, hats, 16th arp 1-5-b7-8
  if (st === 4 || st === 12) snare(tr.L[1], t, 0.5);
  if (st % 4 === 2) hat(tr.L[1], t, 0.22, st === 14);
  if (bar === 7 && st >= 12) hat(tr.L[1], t, 0.18, false);
  if (budget(2)) pluck(tr.L[1], t, nf(root + 24 + S_ARP[st & 3]), 0.22, 0.11, 0.3);
  // L2: supersaw chord stabs, sidechain-pumped
  if (st === 0 || st === 6 || st === 10) {
    const dur = st === 0 ? s16 * 3.5 : s16 * 1.6;
    ssawChord(tr.L[2], t, S_STAB[bar], dur, 0.1, 900 + G.intensity * 3600, 0.15, 1);
  }
  // L3: harmonized set-piece lead
  const ln = S_LEAD_N[ls];
  if (ln >= 0 && budget(1)) {
    leadNote(tr.L[3], t, nf(ln), s16 * S_LEAD_L[ls], 0.14, 0.25);
    if (budget(2)) leadNote(tr.L[3], t, nf(ln - 5), s16 * S_LEAD_L[ls], 0.07, 0);
  }
}

function schedMidboss(tr, slot, t) {
  const st = slot % 16;
  const s16 = tr.s16;
  // stripped: bass + floor toms + tritone alarm (B-F), all on L0 so it always sounds
  const bo = MB_BASS[st];
  if (bo >= 0) fmBass(tr.L[0], t, nf(bo), s16 * 1.7, 0.55, 6);
  if (MB_TOM[st]) tom(tr.L[0], t, st % 8 === 0 ? 95 : 130, 0.5);
  if (st === 0) kick(tr.L[0], t, 0.9);
  if (slot % 32 === 0 && budget(1)) leadNote(tr.L[0], t, nf(71), s16 * 7, 0.09, 0.4);
  if (slot % 32 === 16 && budget(1)) leadNote(tr.L[0], t, nf(77), s16 * 7, 0.09, 0.4);
}

function schedBoss(tr, slot, t) {
  if (G.boss) tr.ph = Math.min(3, Math.max(1, G.boss.phase | 0));
  const ph = tr.ph;
  const st = slot % 16;
  const bar = ((slot / 16) | 0);
  const s16 = tr.s16;

  if (ph === 1) {
    // P1: relentless riff hammering b2 -> 1 (F -> E), full drive
    if (st % 4 === 0) { kick(tr.out, t, 1); pump(tr.duck, t, s16 * 2); }
    if (st === 4 || st === 12) snare(tr.out, t, 0.55);
    if (st % 2 === 0) hat(tr.out, t, 0.2, false);
    const ro = B_RIFF[st];
    if (ro >= 0 && budget(0)) {
      fmBass(tr.out, t, nf(40 + ro - 12), s16 * 1.7, 0.55, 7);
      if (budget(2)) pluck(tr.out, t, nf(40 + ro + 24), 0.18, 0.1, 0.2);
    }
    if (st === 0 || st === 10) {
      ssawChord(tr.duck, t, (bar & 1) === 1 && st === 0 ? B_P1_F : B_P1_E,
        s16 * (st === 0 ? 3 : 1.6), 0.11, 3800, 0.12, 1);
    }
  } else if (ph === 2) {
    // P2: half-time dread — synth choir, chromatic mediant slams E -> G -> Bb
    const ci = ((bar >> 1) % 3);
    if (st === 0) { kick(tr.out, t, 1); pump(tr.duck, t, s16 * 3); }
    if (st === 8) snare(tr.out, t, 0.6);
    if (st % 8 === 4) hat(tr.out, t, 0.16, true);
    if (st === 0 && (bar & 1) === 0) {
      // the slam: choir swell + supersaw hit + crash + drop tom
      if (budget(1)) choirPad(tr.duck, t, B_P2_CH[ci], s16 * 30, 0.14);
      ssawChord(tr.duck, t, B_P2_CH[ci], s16 * 6, 0.12, 2600, 0.2, 1);
      noiseHit(tr.out, t, 0.5, 0.22, 'highpass', 5000, 0.7);
      tom(tr.out, t, 110, 0.5);
    }
    if (st % 2 === 0 && budget(0)) {
      fmBass(tr.out, t, nf(B_P2_ROOT[ci] - 12), s16 * 1.8, 0.5, 4);
    }
  } else {
    // P3: modulated up a minor 3rd, double-time hats, lead harmonized in 3rds
    const R = 43; // G phrygian dominant
    if (st % 4 === 0) { kick(tr.out, t, 1); pump(tr.duck, t, s16 * 2); }
    if (st === 6 && (bar & 1) === 1) kick(tr.out, t, 0.8);
    if (st === 4 || st === 12) snare(tr.out, t, 0.6);
    if (st === 14) snare(tr.out, t, 0.25);
    hat(tr.out, t, st % 4 === 2 ? 0.22 : 0.13, false); // every 16th: overclocking
    const ro = B_RIFF[st];
    if (ro >= 0 && budget(0)) fmBass(tr.out, t, nf(R + ro - 12), s16 * 1.7, 0.55, 8);
    const ls = slot % 64;
    const di = B_LEAD_N[ls];
    if (di >= 0 && budget(1)) {
      const dur = s16 * B_LEAD_L[ls];
      leadNote(tr.duck, t, phrygF(R + 24, di, 0), dur, 0.15, 0.2);
      leadNote(tr.duck, t, phrygF(R + 24, di, 2), dur, 0.1, 0);
    }
    if (st === 0 && (bar & 3) === 0) {
      ssawChord(tr.duck, t, B_P1_E, s16 * 3, 0.09, 4500, 0.15, 2);
    }
  }
}

function schedWin(tr, slot, t) {
  const s16 = tr.s16;
  const bar = (slot / 16) | 0;
  const st = slot % 16;
  if (bar < 4) {
    // fanfare: I-IV-V-I arpeggiated supersaw, half a bar per chord
    const ci = ((slot >> 3) & 3);
    const ch = W_CH[ci];
    const tone = ch[st % 3] + 12 * (((st >> 1) & 1));
    if (budget(1)) ssawNote(tr.out, t, nf(tone), s16 * 1.8, 0.1, 4200, 0.25);
    if (st % 8 === 0) {
      ssawChord(tr.duck, t, ch, s16 * 7, 0.1, 3200, 0.2, 1);
      fmBass(tr.out, t, nf(W_ROOT[ci] - 12), s16 * 7, 0.45, 4);
      bell(tr.out, t, nf(ch[0] + 12), 1.8, 0.1, 0.3);
    }
  } else {
    // gentle afterglow loop: alternating E / A pads, sparse bells
    const lb = (bar - 4) % 8;
    if (st === 0 && (lb & 1) === 0 && budget(1)) {
      hymnPad(tr.out, t, W_PADS[(lb >> 1) & 1], s16 * 30, 0.14);
    }
    if (st === 0 && budget(2)) bell(tr.out, t, nf(W_BELLS[lb & 3]), 2.2, 0.06, 0.5);
    if (st === 8 && (lb & 3) === 2 && budget(2)) pluck(tr.out, t, nf(76), 0.8, 0.07, 0.6);
  }
}

function schedGameover(tr, slot, t) {
  const ls = slot % 128;
  const s16 = tr.s16;
  if (ls % 32 === 0 && budget(1)) hymnPad(tr.out, t, GO_PAD, s16 * 30, 0.13);
  const m = GO_MEL_N[ls];
  if (m >= 0 && budget(1)) bell(tr.out, t, nf(m), 2.5, 0.12, 0.45);
  if (ls % 64 === 0) fmBass(tr.out, t, nf(28), s16 * 14, 0.3, 2);
}

// ---------------------------------------------------------------------------
// SFX — small factory per cue, all on sfxBus, all in-key (E / B / G#)
// ---------------------------------------------------------------------------

const HIT_RR = [76, 79, 83, 88]; // E5 G5 B5 E6 round-robin

function nextGridTime(now) {
  if (playing && now >= playing.startTime - 0.02) {
    const s16 = playing.s16;
    const k = Math.ceil((now - playing.startTime) / s16 + 0.002);
    return playing.startTime + (k > 0 ? k : 0) * s16;
  }
  return now + 0.01;
}

function sfxShot(now) {
  if (now - lastShotT < 0.07) return;          // ~10-14/s max
  lastShotT = now;
  const o = mkOsc('square', nf(88), now, now + 0.012);
  const g = decayEnv(sfxBus, now, 0.001, 0.06, now + 0.01); // ~-24dB: felt, not heard
  o.connect(g);
}

function sfxEnemyHit(now) {
  if (now - lastHitT < 0.066) return;          // ~15/s max
  lastHitT = now;
  hitRR = (hitRR + 1) & 3;
  const f = nf(HIT_RR[hitRR]);
  const o = mkOsc('square', f, now, now + 0.05);
  o.frequency.setValueAtTime(f, now);
  o.frequency.exponentialRampToValueAtTime(f * 0.7, now + 0.04);
  const g = decayEnv(sfxBus, now, 0.001, 0.12, now + 0.045);
  o.connect(g);
  noiseHit(sfxBus, now, 0.025, 0.08, 'bandpass', 2400, 2);
}

function sfxEnemyDie(now) {
  noiseHit(sfxBus, now, 0.06, 0.3, 'bandpass', 1200, 1.5);
  const o = mkOsc('square', nf(76), now, now + 0.09);
  o.frequency.setValueAtTime(nf(76), now);
  o.frequency.exponentialRampToValueAtTime(nf(64), now + 0.08);
  const g = decayEnv(sfxBus, now, 0.001, 0.22, now + 0.08);
  o.connect(g);
}

function sfxBigDie(now) {
  noiseHit(sfxBus, now, 0.35, 0.4, 'bandpass', 900, 1);
  noiseHit(sfxBus, now, 0.2, 0.2, 'highpass', 5000, 0.7);
  const o = mkOsc('square', nf(64), now, now + 0.26);
  o.frequency.setValueAtTime(nf(64), now);
  o.frequency.exponentialRampToValueAtTime(nf(45), now + 0.24);
  const g = decayEnv(sfxBus, now, 0.002, 0.3, now + 0.25);
  o.connect(g);
  const b = mkOsc('sine', 110, now, now + 0.32);
  b.frequency.exponentialRampToValueAtTime(38, now + 0.3);
  const bg = decayEnv(sfxBus, now, 0.003, 0.5, now + 0.3);
  b.connect(bg);
}

function sfxPlayerDie(now) {
  const o = mkOsc('sawtooth', nf(64), now, now + 0.6);
  o.frequency.setValueAtTime(nf(64), now);
  o.frequency.exponentialRampToValueAtTime(nf(40), now + 0.55);
  const g = decayEnv(sfxBus, now, 0.003, 0.4, now + 0.58);
  o.connect(g);
  const o2 = mkOsc('sawtooth', nf(65), now, now + 0.5); // dissonant b2 partner
  o2.frequency.exponentialRampToValueAtTime(nf(41), now + 0.45);
  const g2 = decayEnv(sfxBus, now, 0.003, 0.25, now + 0.48);
  o2.connect(g2);
  noiseHit(sfxBus, now, 0.5, 0.45, 'lowpass', 2500, 0.7);
  const sub = mkOsc('sine', 70, now, now + 0.5);
  sub.frequency.exponentialRampToValueAtTime(28, now + 0.45);
  const sg = decayEnv(sfxBus, now, 0.004, 0.6, now + 0.48);
  sub.connect(sg);
  sendTo(g, revIn, 0.5);
}

function sfxBomb(now) {
  // DEGAUSS: resonant lowpass dive on a saw, 2kHz -> 60Hz, + crash + 50Hz thump
  const o = mkOsc('sawtooth', 400, now, now + 0.85);
  const flt = ctx.createBiquadFilter();
  flt.type = 'lowpass'; flt.Q.value = 12;
  flt.frequency.setValueAtTime(2000, now);
  flt.frequency.exponentialRampToValueAtTime(60, now + 0.7);
  const g = decayEnv(sfxBus, now, 0.005, 0.5, now + 0.8);
  o.connect(flt); flt.connect(g);
  noiseHit(sfxBus, now, 0.4, 0.35, 'lowpass', 3000, 0.7);
  const thump = mkOsc('sine', 50, now, now + 0.45);
  const tg = decayEnv(sfxBus, now, 0.004, 0.7, now + 0.42);
  thump.connect(tg);
  sendTo(g, revIn, 0.4);
}

function sfxGraze(now) {
  // THE signature: glassy pluck snapped to the next 16th, walking up a pentatonic run
  if (now - lastGrazeReal > 1.2) { grazeIdx = 0; grazeSlotT = 0; }
  else if (grazeIdx < 8) grazeIdx++;
  lastGrazeReal = now;
  const s16 = playing ? playing.s16 : 0.1;
  let t = nextGridTime(now);
  if (grazeSlotT >= t) t = grazeSlotT + s16;   // chain grazes arpeggiate up the grid
  if (t > now + 0.65) t = grazeSlotT;          // too far queued: double the last slot
  grazeSlotT = t;
  const scale = playing ? playing.def.scale : PENTA_MIN;
  const midi = 88 + scale[grazeIdx % 5] + 12 * ((grazeIdx / 5) | 0); // E6 upward, ~2.6kHz zone
  pluck(sfxBus, t, nf(midi), 0.4, 0.26, 0.35);
}

function sfxItem(now) {
  itemRR ^= 1;
  bell(sfxBus, now, nf(itemRR ? 88 : 83), 0.5, 0.14, 0.15);
}

function sfxPower(now) {
  pluck(sfxBus, now, nf(76), 0.25, 0.2, 0.2);
  pluck(sfxBus, now + 0.07, nf(83), 0.3, 0.2, 0.2);
  bell(sfxBus, now + 0.14, nf(88), 0.7, 0.12, 0.25);
}

function sfxExtend(now) {
  // the title-hymn motif's first 4 notes — dry, alone, a memory
  for (let i = 0; i < 4; i++) {
    bell(sfxBus, now + i * 0.17, nf(EXTEND_NOTES[i] + 12), 1.4, 0.3, 0, 0);
  }
  if (!pausedFlag) { // briefly part the music so the memory stands alone
    const g = musicBus.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0.35, now + 0.08);
    g.setValueAtTime(0.35, now + 0.9);
    g.linearRampToValueAtTime(1, now + 2.0);
  }
}

function sfxPhaseBreak(now) {
  // degauss thunk on the beat...
  const o = mkOsc('sine', 200, now, now + 0.3);
  o.frequency.exponentialRampToValueAtTime(40, now + 0.25);
  const g = decayEnv(sfxBus, now, 0.002, 0.6, now + 0.28);
  o.connect(g);
  noiseHit(sfxBus, now, 0.15, 0.3, 'lowpass', 1800, 0.7);
  // ...then a 1.2s noise riser through a rising bandpass into the next phase
  const s = mkNoise(noiseBuf, now, now + 1.25);
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass'; f.Q.value = 3;
  f.frequency.setValueAtTime(300, now);
  f.frequency.exponentialRampToValueAtTime(6000, now + 1.2);
  const rg = ctx.createGain();
  rg.gain.setValueAtTime(0.0001, now);
  rg.gain.exponentialRampToValueAtTime(0.35, now + 1.15);
  rg.gain.exponentialRampToValueAtTime(0.0001, now + 1.25);
  s.connect(f); f.connect(rg); rg.connect(sfxBus);
  bell(sfxBus, now, nf(52), 1.5, 0.2, 0.2);
}

function sfxBossWarn(now) {
  for (let i = 0; i < 2; i++) {
    const t = now + i * 0.5;
    const o1 = mkOsc('sawtooth', nf(59), t, t + 0.4);  // B3
    const o2 = mkOsc('sawtooth', nf(65), t, t + 0.4);  // F4 — the tritone
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 1.5;
    const g = susEnv(sfxBus, t, 0.01, 0.3, t + 0.3, t + 0.4);
    o1.connect(f); o2.connect(f); f.connect(g);
    sendTo(g, revIn, 0.35);
  }
  const b = mkOsc('sine', 90, now, now + 0.8);
  b.frequency.exponentialRampToValueAtTime(45, now + 0.7);
  const bg = decayEnv(sfxBus, now, 0.01, 0.4, now + 0.75);
  b.connect(bg);
}

function sfxSelect(now) {
  const o1 = mkOsc('square', nf(76), now, now + 0.05);
  const g1 = decayEnv(sfxBus, now, 0.002, 0.15, now + 0.045);
  o1.connect(g1);
  const o2 = mkOsc('square', nf(83), now + 0.06, now + 0.16);
  const g2 = decayEnv(sfxBus, now + 0.06, 0.002, 0.15, now + 0.15);
  o2.connect(g2);
}

function sfxPause(now) {
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass'; f.frequency.value = 1200;
  f.connect(sfxBus);
  const o1 = mkOsc('square', nf(71), now, now + 0.07);
  const g1 = decayEnv(f, now, 0.002, 0.18, now + 0.065);
  o1.connect(g1);
  const o2 = mkOsc('square', nf(64), now + 0.09, now + 0.2);
  const g2 = decayEnv(f, now + 0.09, 0.002, 0.18, now + 0.19);
  o2.connect(g2);
}

function sfxCancel(now) {
  // rising in-key gliss — bullets converting to gold gems
  const scale = playing ? playing.def.scale : PENTA_MIN;
  for (let i = 0; i < 8; i++) {
    const midi = 76 + scale[i % 5] + 12 * ((i / 5) | 0);
    pluck(sfxBus, now + i * 0.042, nf(midi), 0.3, 0.2 - i * 0.012, 0.4);
  }
}

/**
 * One-shot synthesized cue. Canonical names (CONTRACTS.md):
 * 'shot','enemyHit','enemyDie','bigDie','playerDie','bomb','graze','item','power',
 * 'extend','phaseBreak','bossWarn','select','pause','cancel'
 */
export function sfx(name) {
  if (!unlocked || muted || ctx.state !== 'running') return;
  if (pausedFlag && name !== 'pause' && name !== 'select') return;
  const now = ctx.currentTime;
  switch (name) {
    case 'shot':       sfxShot(now); break;
    case 'enemyHit':   sfxEnemyHit(now); break;
    case 'enemyDie':   sfxEnemyDie(now); break;
    case 'bigDie':     sfxBigDie(now); break;
    case 'playerDie':  sfxPlayerDie(now); break;
    case 'bomb':       sfxBomb(now); break;
    case 'graze':      sfxGraze(now); break;
    case 'item':       sfxItem(now); break;
    case 'power':      sfxPower(now); break;
    case 'extend':     sfxExtend(now); break;
    case 'phaseBreak': sfxPhaseBreak(now); break;
    case 'bossWarn':   sfxBossWarn(now); break;
    case 'select':     sfxSelect(now); break;
    case 'pause':      sfxPause(now); break;
    case 'cancel':     sfxCancel(now); break;
  }
}

/**
 * Switch soundtrack: 'title' | 'stage' | 'boss' | 'win' | 'gameover' | null (stop).
 * Remembered if called before unlock; ~0.6s crossfade between tracks.
 */
export function music(name) {
  pendingMusic = name;
  if (!unlocked) return;
  startTrack(name);
}

/** Pause menu: duck music to ~0.15 over ~80ms and gate new sfx while paused. */
export function setPaused(b) {
  pausedFlag = b;
  if (!unlocked) return;
  const now = ctx.currentTime;
  musicBus.gain.cancelScheduledValues(now);
  musicBus.gain.setValueAtTime(musicBus.gain.value, now);
  musicBus.gain.setTargetAtTime(b ? 0.15 : 1, now, 0.027);
}

/** M key. Mute = ctx.suspend() (kills tails instantly), unmute = resume. Persisted. */
export function toggleMute() {
  muted = !muted;
  try { localStorage.setItem('bh.muted', muted ? '1' : '0'); } catch (e) { /* private mode */ }
  if (!unlocked) return;
  if (muted) ctx.suspend(); else ctx.resume();
}

// ---------------------------------------------------------------------------
// per-tick driver: scheduler + conductor + layer follow + housekeeping
// ---------------------------------------------------------------------------

const LAYER_TH = [0, 0.25, 0.5, 0.75];
const LOOKAHEAD = 0.12;

/** Scheduler tick — called every update step (60Hz), all modes. Reads G.intensity. */
export function updateAudio(dt) {
  conductor.section = G.mode === 'play' ? G.section : G.mode;

  if (!unlocked || ctx.state !== 'running') {
    // locked or muted: synthesize the conductor from G.time so visuals still breathe
    const def = (pendingMusic && TRACKS[pendingMusic]) || TRACKS.title;
    const beats = G.time * def.bpm / 60;
    conductor.bpm = def.bpm;
    conductor.beatPhase = beats % 1;
    conductor.beat = (beats | 0) % 4;
    conductor.sixteenth = ((beats * 4) | 0) % 16;
    conductor.bar = (beats / 4) | 0;
    if (!waveZeroed) { conductor.wave.fill(0); waveZeroed = true; }
    return;
  }
  waveZeroed = false;
  const now = ctx.currentTime;

  const tr = playing;
  if (tr) {
    // if rAF stalled (hidden tab), jump the grid forward instead of bursting notes
    if (now - tr.nextTime > 0.3) {
      const skip = Math.ceil((now - tr.nextTime) / tr.s16);
      tr.slot += skip;
      tr.nextTime += skip * tr.s16;
    }
    let guard = 0;
    while (tr.nextTime < now + LOOKAHEAD && guard < 48) {
      tr.def.sched(tr, tr.slot, tr.nextTime);
      tr.slot++;
      tr.nextTime += tr.s16;
      guard++;
    }
    // stage intensity layers: L1 >0.25, L2 >0.5, L3 >0.75, ramped over ~1 bar
    if (tr.L) {
      for (let i = 1; i < 4; i++) {
        const w = G.intensity > LAYER_TH[i] ? 1 : 0.0001;
        if (w !== tr.lt[i]) {
          tr.lt[i] = w;
          tr.L[i].gain.setTargetAtTime(w, now, 0.45);
        }
      }
    }
    // conductor from the scheduler grid
    conductor.bpm = tr.bpm;
    let el = now - tr.startTime;
    if (el < 0) el = 0;
    const beats = el / (tr.s16 * 4);
    conductor.beatPhase = beats % 1;
    conductor.beat = (beats | 0) % 4;
    conductor.sixteenth = ((beats * 4) | 0) % 16;
    conductor.bar = (beats / 4) | 0;
  } else {
    conductor.beatPhase = (G.time * conductor.bpm / 60) % 1;
  }

  // disconnect fully-faded tracks (swap-pop; no splice allocation)
  for (let i = dying.length - 1; i >= 0; i--) {
    if (now > dying[i].killAt) {
      dying[i].out.disconnect();
      dying[i] = dying[dying.length - 1];
      dying.pop();
    }
  }

  analyser.getFloatTimeDomainData(conductor.wave);
}
