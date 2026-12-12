/* BookNest — settings (localStorage). Small values only. Never documents. */
import { createBus } from './util.js';

const KEY = 'bn.settings.v1';
export const settingsBus = createBus();

export const DEFAULTS = Object.freeze({
  name: '',
  dailyMinutes: 20,
  theme: 'system',          // system | light | dark
  onboarded: false,
  pauseAway: true,          // pause the timer when the page is hidden
  alertOnFinish: true,      // vibrate + soft chime when a timer ends
  lastTimerMinutes: 20,
  lastBackupAt: null,
  reminderTime: '20:00',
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
  return { ...DEFAULTS, ...s, reader: { ...DEFAULTS.reader, ...(s.reader || {}) } };
}

export function getSettings() { if (!cache) cache = merged(); return cache; }

export function setSettings(patch) {
  const cur = getSettings();
  const next = { ...cur, ...patch, reader: { ...cur.reader, ...(patch.reader || {}) } };
  cache = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch (e) { console.warn('[settings] could not persist', e); }
  if ('theme' in patch) applyTheme(next.theme);
  settingsBus.emit('change', next);
  return next;
}

export function replaceSettings(obj) { // used by restore
  cache = null;
  try { localStorage.setItem(KEY, JSON.stringify(obj)); } catch { /* ignore */ }
  const s = getSettings(); applyTheme(s.theme); settingsBus.emit('change', s); return s;
}

export function resetSettings() { cache = null; try { localStorage.removeItem(KEY); } catch { /* ignore */ } applyTheme(getSettings().theme); settingsBus.emit('change', getSettings()); }

export function applyTheme(theme) {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme === 'light' || theme === 'dark' ? theme : 'system');
  // Browser chrome colour follows the resolved theme.
  const dark = theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0F1613' : '#F7F5EF');
}

if (typeof matchMedia === 'function') {
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme(getSettings().theme));
}
