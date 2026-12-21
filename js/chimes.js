/* BookNest — gentle Web Audio melodies for reading reminders.
   Zero external audio files or dependencies; runs 100% offline while the app is open. */

import { createBus } from './util.js';

export const SIGNATURE_SOUND = Object.freeze({
  id: 'booknest-signature',
  name: 'BookNest Signature',
  desc: 'Original warm celesta & brass motif (~4s)',
  durationSec: 4.2,
});

export const MELODIES = Object.freeze([
  { id: 'kalimba', name: 'Warm Kalimba', desc: 'Soft wooden pentatonic notes (~10s)', durationSec: 10 },
  { id: 'bell', name: 'Morning Bell', desc: 'Gentle airy acoustic chimes (~10s)', durationSec: 10 },
  { id: 'harp', name: 'Quiet Harp', desc: 'Rolling warm plucked chords (~10s)', durationSec: 10 },
]);

export const SOUND_OPTIONS = Object.freeze([SIGNATURE_SOUND, ...MELODIES]);

export const chimeBus = createBus(); // 'change' -> { playing, id }

let audioCtx = null;
let activePlay = null; // { id, masterGain, nodes, timerId, onEnd }

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!audioCtx || audioCtx.state === 'closed') audioCtx = new AC();
  return audioCtx;
}

/** Pre-unlock AudioContext on a user gesture so scheduled foreground reminders can sound cleanly. */
export async function unlockAudio() {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') await ctx.resume();
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export function isPlaying() {
  return Boolean(activePlay);
}

export function getPlayingId() {
  return activePlay ? activePlay.id : null;
}

function emitState() {
  chimeBus.emit('change', { playing: isPlaying(), id: getPlayingId() });
}

export function stopMelody() {
  if (!activePlay) return;
  const cur = activePlay;
  activePlay = null;
  clearTimeout(cur.timerId);
  try {
    const ctx = audioCtx;
    if (ctx && cur.masterGain) {
      const now = ctx.currentTime;
      cur.masterGain.gain.cancelScheduledValues(now);
      cur.masterGain.gain.setTargetAtTime(0.0001, now, 0.03);
    }
    setTimeout(() => {
      for (const n of cur.nodes) {
        try { n.stop?.(); } catch { /* already stopped */ }
        try { n.disconnect?.(); } catch { /* ignore */ }
      }
      try { cur.masterGain?.disconnect?.(); } catch { /* ignore */ }
    }, 90);
  } catch { /* ignore */ }
  emitState();
  try { cur.onEnd?.(true); } catch { /* ignore */ }
}

function scheduleKalimba(ctx, dest, baseTime, nodes) {
  // Two peaceful ~4.5s phrases in C major 9 / F major 7 spanning ~10s
  const notes = [
    [523.25, 0.00, 1.3], // C5
    [659.25, 0.42, 1.2], // E5
    [783.99, 0.84, 1.4], // G5
    [987.77, 1.28, 1.5], // B5
    [880.00, 1.78, 1.4], // A5
    [659.25, 2.28, 1.6], // E5
    [587.33, 2.82, 1.8], // D5

    [440.00, 4.90, 1.4], // A4
    [523.25, 5.34, 1.3], // C5
    [659.25, 5.78, 1.4], // E5
    [783.99, 6.24, 1.5], // G5
    [659.25, 6.74, 1.4], // E5
    [587.33, 7.22, 1.5], // D5
    [523.25, 7.78, 2.2], // C5 warm resolve
  ];
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(1900, baseTime);
  filter.connect(dest);
  nodes.push(filter);

  for (const [freq, off, dur] of notes) {
    const start = baseTime + off;
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const g = ctx.createGain();
    o1.type = 'sine';
    o1.frequency.setValueAtTime(freq, start);
    o2.type = 'triangle';
    o2.frequency.setValueAtTime(freq * 2, start);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.14, start);

    o1.connect(g);
    o2.connect(g2);
    g2.connect(g);
    g.connect(filter);

    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(0.32, start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    o1.start(start);
    o2.start(start);
    o1.stop(start + dur + 0.05);
    o2.stop(start + dur + 0.05);
    nodes.push(o1, o2, g, g2);
  }
  return 10.1;
}

function scheduleBell(ctx, dest, baseTime, nodes) {
  // Spacious harmonic chimes with gentle shimmer over ~10s
  const chimes = [
    [523.25, 0.00, 2.8], // C5
    [783.99, 1.05, 2.6], // G5
    [659.25, 2.20, 2.8], // E5
    [587.33, 3.55, 2.6], // D5
    [523.25, 5.10, 2.8], // C5
    [659.25, 6.20, 2.6], // E5
    [783.99, 7.35, 2.7], // G5
    [1046.50, 8.20, 2.0], // C6 soft crown
  ];
  for (const [freq, off, dur] of chimes) {
    const start = baseTime + off;
    const partials = [
      [1, 0.30, dur],
      [2, 0.08, dur * 0.65],
      [3, 0.03, dur * 0.4],
    ];
    for (const [mult, amp, pDur] of partials) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(freq * mult, start);
      o.connect(g);
      g.connect(dest);

      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(amp, start + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, start + pDur);

      o.start(start);
      o.stop(start + pDur + 0.05);
      nodes.push(o, g);
    }
  }
  return 10.3;
}

function scheduleHarp(ctx, dest, baseTime, nodes) {
  // Soft rolling harp chords across ~10s (Fmaj7 -> G6 -> Cmaj9)
  const chords = [
    { at: 0.0, freqs: [349.23, 440.00, 523.25, 659.25], step: 0.24, hold: 2.6 },
    { at: 2.5, freqs: [392.00, 493.88, 587.33, 659.25], step: 0.24, hold: 2.6 },
    { at: 5.0, freqs: [261.63, 392.00, 493.88, 587.33, 659.25], step: 0.22, hold: 2.7 },
    { at: 7.4, freqs: [523.25, 659.25, 783.99], step: 0.30, hold: 2.2 },
  ];
  for (const ch of chords) {
    ch.freqs.forEach((freq, idx) => {
      const start = baseTime + ch.at + idx * ch.step;
      const o = ctx.createOscillator();
      const f = ctx.createBiquadFilter();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freq, start);

      f.type = 'lowpass';
      f.frequency.setValueAtTime(2200, start);
      f.frequency.exponentialRampToValueAtTime(650, start + ch.hold);

      o.connect(f);
      f.connect(g);
      g.connect(dest);

      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(0.28, start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, start + ch.hold);

      o.start(start);
      o.stop(start + ch.hold + 0.05);
      nodes.push(o, f, g);
    });
  }
  return 10.2;
}

function scheduleSignature(ctx, dest, baseTime, nodes) {
  /* Original BookNest 2.0 signature sonic logo (~4.2s):
     Clear D-major-9 ascending call (D5 -> A5 -> F#5 -> E6), soft warm brass-pad bed,
     then crisp double-bell confirmation resolve (A5 -> D6). Tuned for clarity on phone speakers. */
  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.setValueAtTime(2100, baseTime);
  presence.Q.setValueAtTime(1.1, baseTime);
  presence.gain.setValueAtTime(3.2, baseTime);

  const highCut = ctx.createBiquadFilter();
  highCut.type = 'lowpass';
  highCut.frequency.setValueAtTime(4800, baseTime);

  presence.connect(highCut);
  highCut.connect(dest);
  nodes.push(presence, highCut);

  // Subtle warm chord pad bed (D4 + A4 + F#5) giving the signature a calm luxury floor
  const padFreqs = [293.66, 440.00, 739.99];
  for (const freq of padFreqs) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, baseTime);
    o.connect(g);
    g.connect(presence);
    g.gain.setValueAtTime(0.0001, baseTime);
    g.gain.linearRampToValueAtTime(0.085, baseTime + 0.22);
    g.gain.exponentialRampToValueAtTime(0.045, baseTime + 2.2);
    g.gain.exponentialRampToValueAtTime(0.0001, baseTime + 3.85);
    o.start(baseTime);
    o.stop(baseTime + 3.95);
    nodes.push(o, g);
  }

  // Distinctive melodic motif (celesta-kalimba attack + crystalline overtone)
  const motif = [
    [587.33, 0.00, 0.95, 0.34], // D5 — warm opening anchor
    [880.00, 0.24, 1.05, 0.36], // A5 — confident fifth leap
    [739.99, 0.56, 0.85, 0.28], // F#5 — luminous major third
    [1174.66, 0.86, 1.45, 0.38], // D6 — signature peak
    [987.77, 1.48, 0.82, 0.25], // B5 — gentle turn
    [1318.51, 1.80, 1.15, 0.26], // E6 — sunlit ninth
    // Second memorable echo bar
    [880.00, 2.48, 0.85, 0.32], // A5
    [1174.66, 2.74, 1.55, 0.40], // D6 — warm resolute chime
  ];

  for (const [freq, off, dur, amp] of motif) {
    const start = baseTime + off;
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const g = ctx.createGain();
    const g2 = ctx.createGain();

    o1.type = 'sine';
    o1.frequency.setValueAtTime(freq, start);
    o2.type = 'triangle';
    o2.frequency.setValueAtTime(freq * 2, start);
    g2.gain.setValueAtTime(0.20, start);

    o1.connect(g);
    o2.connect(g2);
    g2.connect(g);
    g.connect(presence);

    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(amp, start + 0.012);
    g.gain.exponentialRampToValueAtTime(amp * 0.38, start + Math.min(0.18, dur * 0.35));
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    o1.start(start);
    o2.start(start);
    o1.stop(start + dur + 0.06);
    o2.stop(start + dur + 0.06);
    nodes.push(o1, o2, g, g2);
  }
  return 4.25;
}

/** Play the original BookNest Signature reminder sound or one of the ~10s gentle melodies. */
export async function playMelody(id = 'booknest-signature', { onEnd = null, onBlocked = null } = {}) {
  stopMelody();
  const ctx = getAudioContext();
  if (!ctx) return { ok: false, reason: 'unsupported' };

  try {
    if (ctx.state === 'suspended') await ctx.resume();
  } catch { /* ignore */ }

  if (ctx.state !== 'running') {
    try { onBlocked?.(); } catch { /* ignore */ }
    return { ok: false, reason: 'blocked' };
  }

  const chosen = SOUND_OPTIONS.some((m) => m.id === id) ? id : 'booknest-signature';
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(chosen === 'booknest-signature' ? 0.34 : 0.24, ctx.currentTime);
  if (typeof ctx.createDynamicsCompressor === 'function') {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.setValueAtTime(-16, ctx.currentTime);
    comp.ratio.setValueAtTime(4, ctx.currentTime);
    masterGain.connect(comp);
    comp.connect(ctx.destination);
  } else {
    masterGain.connect(ctx.destination);
  }

  const nodes = [];
  const baseTime = ctx.currentTime + 0.04;
  let durSec = 4.25;
  if (chosen === 'booknest-signature') durSec = scheduleSignature(ctx, masterGain, baseTime, nodes);
  else if (chosen === 'bell') durSec = scheduleBell(ctx, masterGain, baseTime, nodes);
  else if (chosen === 'harp') durSec = scheduleHarp(ctx, masterGain, baseTime, nodes);
  else durSec = scheduleKalimba(ctx, masterGain, baseTime, nodes);

  const entry = {
    id: chosen,
    masterGain,
    nodes,
    onEnd,
    timerId: 0,
  };
  entry.timerId = setTimeout(() => {
    if (activePlay !== entry) return;
    activePlay = null;
    for (const n of entry.nodes) {
      try { n.disconnect?.(); } catch { /* ignore */ }
    }
    try { entry.masterGain?.disconnect?.(); } catch { /* ignore */ }
    emitState();
    try { entry.onEnd?.(false); } catch { /* ignore */ }
  }, Math.ceil((durSec + 0.15) * 1000));

  activePlay = entry;
  emitState();
  return { ok: true, id: chosen, durationMs: Math.round(durSec * 1000), stop: stopMelody };
}

/** Play the BookNest Signature sound directly. */
export function playSignature(opts) {
  return playMelody('booknest-signature', opts);
}

/** Short tactile two-note confirmation chime (~0.45s) for saved sessions, reflections, or milestones. */
export async function playSuccessChime() {
  const ctx = getAudioContext();
  if (!ctx) return { ok: false, reason: 'unsupported' };
  try {
    if (ctx.state === 'suspended') await ctx.resume();
  } catch { /* ignore */ }
  if (ctx.state !== 'running') return { ok: false, reason: 'blocked' };

  const base = ctx.currentTime + 0.02;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.18, base);
  master.connect(ctx.destination);

  const notes = [
    [587.33, 0.00, 0.24], // D5
    [880.00, 0.09, 0.36], // A5
  ];
  for (const [freq, off, dur] of notes) {
    const start = base + off;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, start);
    o.connect(g);
    g.connect(master);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(0.32, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.start(start);
    o.stop(start + dur + 0.04);
  }
  return { ok: true };
}
