/* BookNest — gentle Web Audio melodies for reading reminders.
   Zero external audio files or dependencies; runs 100% offline while the app is open. */

import { createBus } from './util.js';

export const MELODIES = Object.freeze([
  { id: 'kalimba', name: 'Warm Kalimba', desc: 'Soft wooden pentatonic notes (~10s)', durationSec: 10 },
  { id: 'bell', name: 'Morning Bell', desc: 'Gentle airy acoustic chimes (~10s)', durationSec: 10 },
  { id: 'harp', name: 'Quiet Harp', desc: 'Rolling warm plucked chords (~10s)', durationSec: 10 },
]);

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

/** Play one of the 3 built-in ~10s reminder melodies. */
export async function playMelody(id = 'kalimba', { onEnd = null, onBlocked = null } = {}) {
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

  const chosen = MELODIES.some((m) => m.id === id) ? id : 'kalimba';
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.24, ctx.currentTime);
  masterGain.connect(ctx.destination);

  const nodes = [];
  const baseTime = ctx.currentTime + 0.04;
  let durSec = 10.0;
  if (chosen === 'bell') durSec = scheduleBell(ctx, masterGain, baseTime, nodes);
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
