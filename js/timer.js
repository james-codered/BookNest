/* BookNest — reading timer.

   Accuracy rules:
   - Time is derived from timestamps (accumulated + now - runningSince), never from counting ticks,
     so throttled timers or a slow phone can't drift it.
   - Paused time is never counted. Leaving the app auto-pauses (setting, on by default).
   - State is persisted to localStorage on every change plus a 5 s heartbeat. After a refresh, crash
     or browser restart the session comes back PAUSED with exactly the time recorded up to the last
     heartbeat. Time while the page was gone is never invented.
   - The session id is fixed at start, so saving the same session twice is harmless. */

import { createBus, uid, dayKey, clamp } from './util.js';
import { getSettings } from './settings.js';
import * as store from './store.js';

export const timerBus = createBus(); // 'change' (snapshot) · 'tick' (snapshot) · 'ended' ({session, completed})

const KEY = 'bn.timer.v1';
const MIN_SAVE_SECONDS = 20;
let t = null;
let tickId = null, beatId = null;
let audio = null;

function save() { try { if (t) localStorage.setItem(KEY, JSON.stringify(t)); else localStorage.removeItem(KEY); } catch { /* ignore */ } }
const elapsedMs = (now = Date.now()) => (t ? t.accMs + (t.runningSince ? now - t.runningSince : 0) : 0);

export function snapshot(now = Date.now()) {
  if (!t) return { status: 'idle' };
  const el = elapsedMs(now) / 1000;
  return {
    status: t.runningSince ? 'running' : 'paused', id: t.id, bookId: t.bookId, planned: t.planned,
    elapsed: el, remaining: Math.max(0, t.planned - el), pauseReason: t.pauseReason || null, startedAt: t.startedAt,
  };
}
export const isActive = () => !!t;

function emitChange() { timerBus.emit('change', snapshot()); }

function startTicking() {
  stopTicking();
  tickId = setInterval(() => {
    if (!t || !t.runningSince) return;
    if (elapsedMs() >= t.planned * 1000) { endSession(true); return; }
    timerBus.emit('tick', snapshot());
  }, 250);
  beatId = setInterval(() => { if (t && t.runningSince) { t.lastBeat = Date.now(); save(); } }, 5000);
}
function stopTicking() { clearInterval(tickId); clearInterval(beatId); tickId = beatId = null; }

export function start({ minutes, bookId = null }) {
  if (t) return snapshot();
  const now = Date.now();
  const book = bookId ? store.bookById(bookId) : null;
  t = {
    id: uid(), bookId, planned: Math.round(minutes * 60), accMs: 0, runningSince: now, lastBeat: now, startedAt: now,
    progressStart: book ? book.progress || 0 : null, pauseReason: null,
  };
  save(); startTicking(); primeAudio(); emitChange();
  return snapshot();
}

export function pause(reason = 'user') {
  if (!t || !t.runningSince) return;
  const now = Date.now();
  t.accMs += now - t.runningSince; t.runningSince = null; t.lastBeat = now; t.pauseReason = reason;
  save(); stopTicking(); emitChange();
}
export function resume() {
  if (!t || t.runningSince) return;
  const now = Date.now();
  t.runningSince = now; t.lastBeat = now; t.pauseReason = null;
  if (elapsedMs(now) >= t.planned * 1000) { endSession(true); return; }
  save(); startTicking(); primeAudio(); emitChange();
}
export function setBook(bookId) {
  if (!t) return;
  const book = bookId ? store.bookById(bookId) : null;
  t.bookId = bookId; if (t.progressStart === null || book) t.progressStart = book ? book.progress || 0 : null;
  save(); emitChange();
}

/** End the session. Returns {session} or {tooShort:true} (caller may confirm then call with force). */
export async function finish({ force = false } = {}) {
  if (!t) return null;
  if (!force && elapsedMs() / 1000 < MIN_SAVE_SECONDS) return { tooShort: true };
  return endSession(false);
}
export function discard() { if (!t) return; t = null; save(); stopTicking(); emitChange(); }

async function endSession(completed) {
  if (!t) return null;
  const cur = t;
  const now = Date.now();
  const rawMs = elapsedMs(now);
  const seconds = Math.round(Math.min(rawMs, completed ? cur.planned * 1000 : rawMs) / 1000);
  // Stop first so a second tick can't end the same session twice.
  t = null; stopTicking();
  const book = cur.bookId ? store.bookById(cur.bookId) : null;
  const session = await store.addSession({
    id: cur.id, bookId: cur.bookId, date: dayKey(now), startedAt: cur.startedAt, endedAt: now,
    seconds, plannedSeconds: cur.planned, completed: completed || seconds >= cur.planned - 1,
    progressStart: cur.progressStart, progressEnd: book ? book.progress || 0 : null,
  });
  save(); // clears persisted timer only after the session is safely stored (or queued)
  emitChange();
  if (completed) alertFinished();
  timerBus.emit('ended', { session, completed });
  return { session };
}

/* ---------- recovery (call once at boot, after store.init) ---------- */
export function recover() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { raw = null; }
  if (!raw || !raw.id) { try { localStorage.removeItem(KEY); } catch { /* ignore */ } return null; }
  if (store.S.sessions.has(raw.id)) { try { localStorage.removeItem(KEY); } catch { /* ignore */ } return null; } // already saved
  t = raw;
  if (t.runningSince) {
    const upTo = Math.min(t.lastBeat || t.runningSince, Date.now());
    t.accMs += Math.max(0, upTo - t.runningSince);
    t.runningSince = null; t.pauseReason = 'recovered';
  } else if (!t.pauseReason) t.pauseReason = 'user';
  save(); emitChange();
  return snapshot();
}

/* ---------- leaving the app ---------- */
document.addEventListener('visibilitychange', () => {
  if (!t) return;
  if (document.visibilityState === 'hidden') {
    if (t.runningSince && getSettings().pauseAway) pause('away');
    else if (t.runningSince) { t.lastBeat = Date.now(); save(); }
  } else emitChange();
});
window.addEventListener('pagehide', () => { if (t && t.runningSince) { t.lastBeat = Date.now(); save(); } });

/* ---------- finish alert: vibration + soft chime (+ notification if allowed and page hidden) ---------- */
function primeAudio() {
  try {
    if (!getSettings().alertOnFinish) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audio = audio || new AC();
    if (audio.state === 'suspended') audio.resume();
  } catch { /* ignore */ }
}
function alertFinished() {
  const s = getSettings();
  if (!s.alertOnFinish) return;
  try { navigator.vibrate && navigator.vibrate([180, 90, 180]); } catch { /* ignore */ }
  try {
    if (audio && audio.state === 'running') {
      const now = audio.currentTime;
      [523.25, 783.99].forEach((f, i) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(0.0001, now + i * 0.22); g.gain.exponentialRampToValueAtTime(0.18, now + i * 0.22 + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.22 + 1.1);
        o.start(now + i * 0.22); o.stop(now + i * 0.22 + 1.2);
      });
    }
  } catch { /* ignore */ }
  try {
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification('Reading session complete', { body: 'Nicely done. Open BookNest to note what you remember.', icon: 'icons/icon-192.png' });
  } catch { /* ignore */ }
}
