/* BookNest — settings (localStorage). Small values only. Never documents. */
import { createBus } from './util.js';

const KEY = 'bn.settings.v1';
export const settingsBus = createBus();

export const DEFAULTS = Object.freeze({
  name: '',
  dailyMinutes: 20,
  theme: 'dark',            // dark | light | system
  onboarded: false,
  welcomeTourVersion: 0,          // first-run product introduction version
  pauseAway: true,          // pause the timer when the page is hidden
  alertOnFinish: true,      // vibrate + soft chime when a timer ends
  lastTimerMinutes: 20,
  lastBackupAt: null,
  reminderTime: '20:00',
  reminders: {
    enabled: false,
    time: '20:00',
    days: [1, 2, 3, 4, 5, 6, 0], // 0=Sun..6=Sat
    soundEnabled: true,
    soundId: 'booknest-signature', // booknest-signature | kalimba | bell | harp
    timezone: 'Africa/Lagos',
    notifPromptDismissedAt: null,
    pausedUntil: null,            // null | 'indefinite' | 'YYYY-MM-DD'
    snoozedUntil: null,           // timestamp ms | null
    snoozeKind: null,             // 'alert' | 'skip' | null
    celebrateMilestones: true,
    deviceId: null,
    lastCelebrated: [],
    lastEncouragedDay: null,
  },
  reader: {
    theme: 'paper',         // paper | sepia | night
    font: 'serif',          // serif | sans | book  (EPUB only)
    size: 100,              // percent (EPUB only)
    lineHeight: 1.6,        // EPUB only
    margin: 'normal',       // narrow | normal | wide (EPUB only)
  },
});

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

let cache = null;
function merged() {
  const s = read();
  const rem = {
    ...DEFAULTS.reminders,
    ...(s.reminders || {}),
  };
  if (!s.reminders?.time && s.reminderTime) rem.time = s.reminderTime;
  if (!Array.isArray(rem.days)) rem.days = [...DEFAULTS.reminders.days];
  if (!Array.isArray(rem.lastCelebrated)) rem.lastCelebrated = [];
  return {
    ...DEFAULTS,
    ...s,
    reminders: rem,
    reader: { ...DEFAULTS.reader, ...(s.reader || {}) },
  };
}

export function getSettings() { if (!cache) cache = merged(); return cache; }

export function setSettings(patch) {
  const cur = getSettings();
  const nextRem = { ...cur.reminders, ...(patch.reminders || {}) };
  if ('reminderTime' in patch && !patch.reminders?.time) nextRem.time = patch.reminderTime;
  const next = {
    ...cur,
    ...patch,
    reminderTime: nextRem.time || cur.reminderTime,
    reminders: nextRem,
    reader: { ...cur.reader, ...(patch.reader || {}) },
  };
  cache = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch (e) { console.warn('[settings] could not persist', e); }
  if ('theme' in patch) applyTheme(next.theme);
  settingsBus.emit('change', next);
  return next;
}

export function replaceSettings(obj) { // used by restore
  cache = null;
  const clean = obj && typeof obj === 'object' ? { ...obj } : {};
  if (clean.reminders && typeof clean.reminders === 'object') {
    clean.reminders = { ...clean.reminders, deviceId: null };
  }
  try { localStorage.setItem(KEY, JSON.stringify(clean)); } catch { /* ignore */ }
  const s = getSettings(); applyTheme(s.theme); settingsBus.emit('change', s); return s;
}

export function resetSettings() { cache = null; try { localStorage.removeItem(KEY); localStorage.removeItem('bn.push.auth.v1'); } catch { /* ignore */ } applyTheme(getSettings().theme); settingsBus.emit('change', getSettings()); }

export function applyTheme(theme) {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme === 'light' || theme === 'dark' ? theme : 'system');
  // Browser chrome colour follows the resolved theme.
  const dark = theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0D0D0F' : '#F7F4EE');
}

if (typeof matchMedia === 'function') {
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme(getSettings().theme));
}
