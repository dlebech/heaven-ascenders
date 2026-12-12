// All sound is synthesized with the Web Audio API — no audio files.
//
// Graph:  sfxBus ─┐
//                 ├─ master ─ compressor ─ destination
//      musicGain ─┘
//      musicGain ← padBus (level 0+), driveBus (level 1+), intenseBus (level 2)
let ctx = null;
let master = null;
let sfxBus = null;
let musicGain = null;
let padBus = null, driveBus = null, intenseBus = null;
let noiseBuf = null;
let muted = false;
let musicLevel = 0;
let musicTimer = 0;

const MASTER_VOL = 0.55;
const SFX_VOL = 1.25;
const MUSIC_VOL = 0.11;
const MAX_VOICES = 24;          // simultaneous effect sources (oscillators + noise)
let voices = 0;

const fin = (x, d = 0) => (Number.isFinite(x) ? x : d);
const clamp01 = (x) => Math.min(1, Math.max(0, fin(x)));

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : MASTER_VOL;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 6; comp.knee.value = 6;
  comp.attack.value = 0.003; comp.release.value = 0.2;
  master.connect(comp).connect(ctx.destination);
  sfxBus = ctx.createGain();
  sfxBus.gain.value = SFX_VOL;
  sfxBus.connect(master);
  musicGain = ctx.createGain();
  musicGain.gain.value = MUSIC_VOL;
  musicGain.connect(master);
  padBus = ctx.createGain(); driveBus = ctx.createGain(); intenseBus = ctx.createGain();
  for (const b of [padBus, driveBus, intenseBus]) { b.gain.value = 0; b.connect(musicGain); }
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  applyLevel(0.05);
  startMusic();
}

export function setMuted(m) {
  muted = m;
  if (master) master.gain.setTargetAtTime(m ? 0 : MASTER_VOL, ctx.currentTime, 0.05);
}
export function isMuted() { return muted; }

/** 0 = lobby (pad + harp), 1 = mission (march layer), 2 = extraction (intense layer). Safe before initAudio(). */
export function setMusicLevel(level) {
  const l = Math.max(0, Math.min(2, Math.round(fin(level))));
  if (l === musicLevel && ctx) return;
  musicLevel = l;
  if (ctx) applyLevel(0.3);
}

// per-level target gains for [pad, drive, intense]
const LEVEL_MIX = [[1, 0, 0], [0.75, 1, 0], [0.6, 1, 1]];
let fadeUntil = 0;
function applyLevel(tc) {
  const t = ctx.currentTime;
  const mix = LEVEL_MIX[musicLevel];
  [padBus, driveBus, intenseBus].forEach((b, i) => {
    b.gain.cancelScheduledValues(t);
    b.gain.setValueAtTime(b.gain.value, t);
    b.gain.setTargetAtTime(mix[i], t, tc); // tc 0.3 → ~1s crossfade
  });
  fadeUntil = t + 1.6;
}

// ------------------------------------------------------------------ primitives
function env(g, t, a, peak, dur) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + 0.005, dur));
}

function track(src) {
  voices++;
  src.onended = () => { voices = Math.max(0, voices - 1); src.disconnect(); };
}

/** Oscillator voice. dest omitted → sfx bus (counted against the voice cap). */
function tone(type, f0, f1, dur, vol, delay = 0, dest = null, t0 = 0) {
  if (!ctx) return;
  vol = fin(vol); dur = fin(dur); f0 = fin(f0); f1 = fin(f1, f0);
  if (vol <= 0.003 || dur <= 0 || f0 <= 0) return;
  const sfxVoice = !dest;
  if (sfxVoice && voices >= MAX_VOICES) return;
  const t = (t0 || ctx.currentTime) + Math.max(0, fin(delay));
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  env(g, t, Math.min(0.005, dur / 2), vol, dur);
  o.connect(g).connect(dest || sfxBus);
  if (sfxVoice) track(o);
  o.start(t); o.stop(t + dur + 0.02);
  return o;
}

function noise(dur, vol, f0, f1, q = 1, type = 'lowpass', delay = 0, dest = null, t0 = 0, attack = 0.004) {
  if (!ctx) return;
  vol = fin(vol); dur = fin(dur); f0 = fin(f0, 1000); f1 = fin(f1, f0);
  if (vol <= 0.003 || dur <= 0) return;
  const sfxVoice = !dest;
  if (sfxVoice && voices >= MAX_VOICES) return;
  const t = (t0 || ctx.currentTime) + Math.max(0, fin(delay));
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = Math.max(0.0001, fin(q, 1));
  f.frequency.setValueAtTime(Math.max(30, f0), t);
  f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
  const g = ctx.createGain();
  env(g, t, Math.min(attack, dur / 2), vol, dur);
  s.connect(f).connect(g).connect(dest || sfxBus);
  if (sfxVoice) track(s);
  s.start(t, Math.random() * 0.9); s.stop(t + dur + 0.02);
}

/** Multi-point pitch contour voice with optional vibrato/tremolo. pts = [[time, freq], ...] (time from start). */
function vox(type, pts, vol, delay = 0, { vib = 0, vibRate = 0, trem = 0, tremRate = 0, filter = 0, q = 1 } = {}) {
  if (!ctx) return;
  vol = fin(vol);
  if (vol <= 0.003 || pts.length < 2 || voices >= MAX_VOICES) return;
  const t = ctx.currentTime + Math.max(0, fin(delay));
  const dur = pts[pts.length - 1][0];
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(Math.max(20, pts[0][1]), t);
  for (let i = 1; i < pts.length; i++) o.frequency.exponentialRampToValueAtTime(Math.max(20, pts[i][1]), t + pts[i][0]);
  env(g, t, Math.min(0.012, dur / 3), vol, dur);
  const extra = [];
  if (vib > 0 && vibRate > 0) {
    const l = ctx.createOscillator(), lg = ctx.createGain();
    l.frequency.value = vibRate; lg.gain.value = vib; // cents
    l.connect(lg).connect(o.detune); extra.push(l);
  }
  let out = g;
  if (trem > 0 && tremRate > 0) {
    const tg = ctx.createGain(); tg.gain.value = 1 - trem;
    const l = ctx.createOscillator(), lg = ctx.createGain();
    l.frequency.value = tremRate; lg.gain.value = trem;
    l.connect(lg).connect(tg.gain); extra.push(l);
    g.connect(tg); out = tg;
  }
  if (filter > 0) {
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = filter; f.Q.value = q;
    o.connect(f).connect(g);
  } else o.connect(g);
  out.connect(sfxBus);
  track(o);
  o.start(t); o.stop(t + dur + 0.03);
  for (const l of extra) { l.start(t); l.stop(t + dur + 0.03); }
}

// ------------------------------------------------------------------ effects
// Minimum gap (ms) between two plays of the same effect; default applies to all spatial effects.
const RATE_MS = { giggle: 80, squeal: 60, hiss: 50, step: 70, hum: 150, hit: 25, pop: 35, squeak: 60, crumble: 60, drink: 900, roar: 250, shot: 30, orb: 30 };
const DEFAULT_RATE_MS = 20;
const lastPlay = Object.create(null);
// Non-spatial cues that should never be dropped by the voice cap.
const PRIORITY = new Set(['horn', 'win', 'lose', 'beacon', 'wave', 'ui', 'deny', 'comboKey']);

const effects = {
  shot(v = 1) {
    // sharp crack + saw body + low thump
    noise(0.018, 0.34 * v, 9000, 4000, 0.7, 'highpass');
    tone('square', 3200, 1400, 0.025, 0.07 * v);
    tone('sawtooth', 1500 + Math.random() * 200, 380, 0.09, 0.15 * v);
    tone('sine', 170, 52, 0.11, 0.42 * v);
    noise(0.07, 0.12 * v, 2200, 500, 0.8, 'lowpass', 0.005);
  },
  orb(v = 1) { tone('triangle', 300, 620, 0.22, 0.14 * v); tone('sine', 610, 300, 0.25, 0.08 * v); },
  hit(v = 1) {
    noise(0.012, 0.22 * v, 6000, 3000, 0.8, 'highpass');
    noise(0.07, 0.18 * v, 3200, 700, 2, 'bandpass');
    tone('sine', 320, 110, 0.07, 0.22 * v);
  },
  shield(v = 1) { tone('sine', 1900, 2500, 0.12, 0.09 * v); },
  hurt(v = 1) { tone('square', 220, 90, 0.18, 0.2 * v); noise(0.1, 0.15 * v, 1200, 300); },
  boom(v = 1, big = false) {
    const d = big ? 1.4 : 0.7;
    noise(0.03, 0.6 * v, 7000, 2500, 0.6, 'highpass');                 // crack
    noise(d, 0.95 * v, big ? 2200 : 3000, 50, 0.6);                    // body
    tone('sine', big ? 120 : 160, 26, d * 0.9, 1.0 * v);               // sub drop
    tone('triangle', big ? 70 : 90, 30, d * 0.6, 0.4 * v);
    noise(d * 0.8, 0.25 * v, 1200, 200, 3, 'bandpass', 0.06);          // rumble crackle
    if (big) { tone('sawtooth', 60, 28, 1.3, 0.3 * v); noise(1.7, 0.25 * v, 8000, 400, 0.5, 'highpass', 0.05); }
  },
  beamCharge(v = 1, dur = 2) {
    dur = Math.max(0.1, fin(dur, 2));
    tone('sawtooth', 180, 1400, dur, 0.1 * v);
    tone('sine', 360, 2800, dur, 0.08 * v);
  },
  chime(v = 1) {
    [1047, 1319, 1568, 2093].forEach((f, i) => { tone('sine', f, f, 0.7, 0.12 * v, i * 0.06); tone('triangle', f * 2, f * 2, 0.3, 0.03 * v, i * 0.06); });
  },
  comboKey(i = 0) { const f = 660 * Math.pow(1.122, fin(i) * 2); tone('sine', f, f, 0.12, 0.14); },
  deny() { tone('square', 160, 110, 0.18, 0.1); },
  throw_(v = 1) { noise(0.18, 0.12 * v, 500, 2500, 1.5, 'bandpass'); },
  impact(v = 1) {
    noise(0.015, 0.3 * v, 5000, 2000, 0.7, 'highpass');
    tone('sine', 140, 40, 0.2, 0.7 * v);
    tone('square', 90, 45, 0.08, 0.12 * v);
    noise(0.12, 0.35 * v, 1100, 180);
  },
  thud(v = 1) {
    tone('sine', 80, 26, 0.55, 1.0 * v);
    tone('triangle', 120, 40, 0.18, 0.35 * v);
    noise(0.4, 0.5 * v, 600, 70);
    noise(0.02, 0.2 * v, 3000, 1200, 0.7, 'highpass');
  },
  crumble(v = 1) { for (let i = 0; i < 4; i++) noise(0.12, 0.2 * v, 1500 - i * 200, 300, 1.2, 'bandpass', i * 0.05); tone('sine', 90, 50, 0.25, 0.3 * v); },
  pop(v = 1) {
    tone('sine', 700 + Math.random() * 300, 1700, 0.07, 0.2 * v);
    tone('triangle', 260, 90, 0.06, 0.2 * v);
    noise(0.09, 0.14 * v, 3500, 700, 1, 'bandpass');
  },
  squeak(v = 1) { tone('triangle', 900, 1700, 0.09, 0.08 * v); tone('triangle', 1700, 700, 0.12, 0.07 * v, 0.09); },
  charge(v = 1) {
    tone('sawtooth', 65, 200, 0.95, 0.34 * v);
    tone('square', 33, 100, 0.95, 0.12 * v);
    noise(1.05, 0.28 * v, 200, 1800, 0.8);
    noise(0.3, 0.15 * v, 3000, 800, 1.5, 'bandpass');
  },
  weave(v = 1) { [523, 622, 784].forEach((f, i) => tone('sine', f, f * 1.5, 0.4, 0.08 * v, i * 0.08)); },
  dive(v = 1) { noise(0.2, 0.14 * v, 2500, 500, 0.8, 'bandpass'); },
  reload(v = 1) { tone('square', 500, 500, 0.03, 0.06 * v); tone('square', 760, 760, 0.04, 0.06 * v, 0.9); noise(0.04, 0.08 * v, 4000, 2000, 2, 'bandpass', 0.9); },
  bell(v = 1) {
    [196, 392, 588, 786, 1180].forEach((f, i) => tone('sine', f, f * 0.995, 2.4 - i * 0.3, (0.35 - i * 0.05) * v));
    noise(0.05, 0.3 * v, 4000, 1000);
  },
  dome(v = 1) { tone('sine', 260, 520, 0.6, 0.18 * v); tone('sine', 390, 780, 0.6, 0.12 * v, 0.05); },
  beacon() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone('triangle', f, f, 0.5, 0.16, i * 0.09)); },
  wave() { tone('sawtooth', 220, 220, 0.25, 0.07); tone('sawtooth', 165, 165, 0.4, 0.07, 0.22); },
  horn() {
    // extraction horn: big brassy fifths
    [[110, 0], [165, 0], [220, 0.02], [277, 0.04]].forEach(([f, d]) => {
      tone('sawtooth', f, f * 1.01, 2.2, 0.12, d); tone('square', f / 2, f / 2, 2.2, 0.05, d);
    });
  },
  win() { [523, 659, 784, 1047, 784, 1047, 1319, 1568].forEach((f, i) => { tone('triangle', f, f, 0.45, 0.16, i * 0.13); tone('sine', f / 2, f / 2, 0.45, 0.1, i * 0.13); }); },
  lose() { [392, 349, 311, 262, 196].forEach((f, i) => tone('sawtooth', f, f * 0.97, 0.6, 0.1, i * 0.22)); },
  fall(v = 1) { tone('sine', 900, 120, 1.0, 0.16 * v); },
  die(v = 1) { tone('square', 330, 60, 0.6, 0.18 * v); noise(0.3, 0.2 * v, 1500, 200); },
  revive(v = 1) { [392, 523, 659, 784, 1047].forEach((f, i) => tone('sine', f, f, 0.5, 0.14 * v, i * 0.07)); },
  ui() { tone('sine', 880, 1100, 0.07, 0.1); },

  // ---- enemy voices
  /** cherub idle/attack: high mischievous "hee-hee-hee" */
  giggle(v = 1) {
    const base = 1250 + Math.random() * 450;
    const n = 3 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++) {
      const f = base * (1 - i * 0.06);
      vox('triangle', [[0, f * 0.92], [0.025, f * 1.12], [0.065, f * 0.85]], 0.1 * v, i * 0.085, { vib: 60, vibRate: 28, filter: 2200, q: 0.8 });
    }
  },
  /** cherub death / punted: rising-then-falling squeal */
  squeal(v = 1) {
    const b = 1300 + Math.random() * 300;
    vox('sawtooth', [[0, b], [0.08, b * 1.9], [0.22, b * 1.6], [0.4, b * 0.45]], 0.09 * v, 0, { vib: 80, vibRate: 18, filter: 2400, q: 1.2 });
    vox('square', [[0, b * 2], [0.1, b * 3.2], [0.32, b * 0.9]], 0.03 * v, 0.01);
  },
  /** seraphim spitter firing: snake hiss + wet spit */
  hiss(v = 1) {
    noise(0.32, 0.2 * v, 3500, 6500, 1.5, 'highpass', 0, null, 0, 0.03);
    noise(0.22, 0.12 * v, 5000, 2600, 4, 'bandpass', 0.04);
    tone('sine', 380, 950, 0.06, 0.14 * v);
  },
  /** golem charge start: big low growl */
  roar(v = 1) {
    vox('sawtooth', [[0, 62], [0.25, 82], [0.9, 58], [1.3, 44]], 0.32 * v, 0, { vib: 35, vibRate: 7, trem: 0.55, tremRate: 27, filter: 420, q: 0.9 });
    vox('square', [[0, 92], [0.3, 120], [1.1, 70]], 0.1 * v, 0.02, { trem: 0.6, tremRate: 31, filter: 700, q: 1.4 });
    noise(1.2, 0.3 * v, 500, 140, 0.8, 'lowpass', 0, null, 0, 0.12);
    tone('sine', 50, 30, 1.0, 0.45 * v);
  },
  /** golem footfall */
  step(v = 1) {
    tone('sine', 62, 32, 0.24, 0.6 * v);
    noise(0.2, 0.32 * v, 380, 60);
    noise(0.05, 0.08 * v, 1800, 600, 1.5, 'bandpass', 0.01);
  },
  /** weaver casting: eerie shimmering chord */
  hum(v = 1) {
    [[523, 0], [740, 0.03], [988, 0.06], [1397, 0.09]].forEach(([f, d], i) => {
      vox(i % 2 ? 'triangle' : 'sine', [[0, f * 0.985], [0.5, f], [1.1, f * 1.015]], (0.075 - i * 0.012) * v, d, { vib: 18, vibRate: 5.5 + i * 0.7, trem: 0.45, tremRate: 9 + i * 2 });
    });
  },
  /** healing flask: ~1.2s of gulps */
  drink(v = 1) {
    for (let i = 0; i < 4; i++) {
      const d = i * 0.28 + Math.random() * 0.03;
      vox('sine', [[0, 420 - i * 25], [0.05, 190], [0.12, 140]], 0.28 * v, d, { filter: 600, q: 1.5 });
      noise(0.09, 0.08 * v, 900, 300, 3, 'bandpass', d + 0.02);
      const b = 900 + Math.random() * 700;
      tone('sine', b, b * 1.6, 0.04, 0.05 * v, d + 0.15);
    }
  },
  /** flask finished: bright refreshing chime */
  flaskDone(v = 1) {
    [1319, 1568, 1976, 2637].forEach((f, i) => { tone('sine', f, f, 0.6, 0.12 * v, i * 0.05); tone('triangle', f * 1.5, f * 1.5, 0.25, 0.03 * v, i * 0.05); });
    noise(0.4, 0.06 * v, 9000, 6000, 0.7, 'highpass', 0.05);
  },
};

/** v = 0..1 loudness (distance attenuation is done by the caller). */
export const sfx = {};
for (const [name, fn] of Object.entries(effects)) {
  sfx[name] = (...args) => {
    if (!ctx) return;
    if (!PRIORITY.has(name)) {
      if (name !== 'comboKey' && args.length && (!Number.isFinite(args[0]) || args[0] <= 0.003)) return;
      if (voices >= MAX_VOICES) return;
      const now = performance.now();
      if (now - (lastPlay[name] ?? -1e9) < (RATE_MS[name] ?? DEFAULT_RATE_MS)) return;
      lastPlay[name] = now;
    }
    if (args.length) args[0] = name === 'comboKey' ? args[0] : clamp01(args[0]);
    fn(...args);
  };
}

// ------------------------------------------------------------------ music
// One look-ahead step sequencer at 120 bpm (16th notes). Every layer is scheduled from it;
// the level only changes the layer bus gains (and which layers get notes).
const CHORDS = [[196, 247, 294, 370], [220, 277, 330, 415], [165, 208, 247, 311], [147, 185, 220, 277]];
const STEP = 60 / 120 / 4;          // 16th note = 0.125s
const STEPS_PER_CHORD = 32;         // 4s per chord, matching the original pad
const LOOKAHEAD = 0.25;
let nextStep = 0, nextTime = 0;

function startMusic() {
  clearInterval(musicTimer);
  nextStep = 0; nextTime = ctx.currentTime + 0.1;
  musicTimer = setInterval(scheduler, 40);
  scheduler();
}

function scheduler() {
  if (!ctx) return;
  const now = ctx.currentTime;
  // after a throttled tab / suspended context, skip ahead rather than burst-scheduling stale notes
  if (nextTime < now - 0.05) {
    const skip = Math.ceil((now - nextTime) / STEP);
    nextStep += skip; nextTime += skip * STEP;
  }
  while (nextTime < now + LOOKAHEAD) {
    playStep(nextStep, nextTime);
    nextStep++;
    nextTime += STEP;
  }
}

function playStep(s, t) {
  const ci = Math.floor(s / STEPS_PER_CHORD);
  const ch = CHORDS[ci % CHORDS.length];
  const inChord = s % STEPS_PER_CHORD;
  const fading = ctx.currentTime < fadeUntil;
  const drive = musicLevel >= 1 || (fading && driveBus.gain.value > 0.01);
  const intense = musicLevel >= 2 || (fading && intenseBus.gain.value > 0.01);

  // ---- level 0: pad + harp (always on, original character)
  if (inChord === 0) padChord(ch, t);
  if (inChord % 8 === 0 && Math.random() >= 0.3) {
    const f = ch[Math.floor(Math.random() * ch.length)] * (Math.random() < 0.5 ? 2 : 4);
    tone('triangle', f, f, 0.9, 0.09, Math.random() * 0.2, padBus, t);
  }

  // ---- level 1: heavenly march
  if (drive) {
    const beat = s % 4 === 0, off8 = s % 4 === 2;
    if (beat) kick(t, s % 16 === 0 ? 0.9 : 0.7);
    if (off8) hat(t, 0.16);
    if (s % 2 === 0) {                                  // bass pulse, 8ths, root with octave pop
      const root = ch[0] / 2;
      const f = (s % 8 === 6) ? root * 2 : root;
      tone('triangle', f, f, STEP * 1.7, 0.34, 0, driveBus, t);
      tone('sawtooth', f, f, STEP * 1.2, 0.07, 0, driveBus, t);
    }
    if (s % 2 === 0) {                                  // heroic arpeggio, 8ths
      const pat = [0, 1, 2, 3, 2, 1, 2, 3];
      const f = ch[pat[(s / 2) % 8]] * 2;
      tone('triangle', f, f, STEP * 1.8, 0.11, 0, driveBus, t);
      tone('square', f, f, STEP * 0.8, 0.025, 0, driveBus, t);
    }
    if (inChord === 0) {                                // brassy swell on chord change
      for (const f of [ch[0], ch[2]]) tone('sawtooth', f, f * 1.003, 1.4, 0.05, 0, driveBus, t);
    }
  }

  // ---- level 2: extraction intensity
  if (intense) {
    if (s % 4 !== 2) hat(t, s % 2 ? 0.07 : 0.11, intenseBus);   // 16th hats (offbeats already on drive)
    if (s % 16 === 4 || s % 16 === 12) { snare(t, 0.45); clap(t, 0.3); }
    if (s % 16 === 14 && Math.random() < 0.5) snare(t, 0.2);   // ghost
    const pat = [0, 1, 2, 3, 2, 3, 1, 2];                // high 16th arp
    const f = ch[pat[s % 8]] * 4;
    tone('triangle', f, f, STEP * 0.9, 0.06, 0, intenseBus, t);
    if (inChord === 0) {                                 // tension riser over each chord
      noise(STEPS_PER_CHORD * STEP, 0.12, 400, 7000, 2.5, 'bandpass', 0, intenseBus, t, STEPS_PER_CHORD * STEP * 0.9);
      const r = ch[3];
      tone('sawtooth', r, r * 1.5, STEPS_PER_CHORD * STEP, 0.035, 0, intenseBus, t);
    }
  }
}

function padChord(ch, t) {
  for (const f of ch) {
    for (const det of [-3, 3]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f; o.detune.value = det;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.11, t + 1.6);
      g.gain.linearRampToValueAtTime(0.0001, t + 4.6);
      o.connect(g).connect(padBus); o.start(t); o.stop(t + 4.7);
    }
  }
}

function kick(t, v) {
  tone('sine', 150, 42, 0.18, 0.9 * v, 0, driveBus, t);
  noise(0.012, 0.25 * v, 4000, 1500, 0.7, 'lowpass', 0, driveBus, t);
}
function hat(t, v, dest = driveBus) { noise(0.035, v, 9000, 7000, 0.7, 'highpass', 0, dest, t, 0.002); }
function snare(t, v) {
  noise(0.14, v, 3500, 1200, 0.9, 'bandpass', 0, intenseBus, t, 0.002);
  tone('triangle', 210, 150, 0.08, v * 0.6, 0, intenseBus, t);
}
function clap(t, v) {
  for (let i = 0; i < 3; i++) noise(0.03 + i * 0.03, v, 1600, 1100, 1.8, 'bandpass', i * 0.011, intenseBus, t, 0.001);
}
