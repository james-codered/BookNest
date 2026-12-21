/* BookNest — Optional Smart Study Reminder core.
   - Works offline-first (settings, schedules, milestone celebrations, .ics calendar fallback).
   - Uses Web Push (VAPID via server.js) when online and explicitly permitted by the learner.
   - Never forces notifications, never scolds for missed days, and never uploads books or notes. */

import { uid, dayKey, addDays, fmtKey, downloadBlob } from './util.js';
import { getSettings, setSettings } from './settings.js';
import * as store from './store.js';
import * as stats from './stats.js';
import { toast } from './ui.js';

export const DAYS = [
  { n: 1, short: 'M', name: 'Mon', full: 'Monday', ics: 'MO' },
  { n: 2, short: 'T', name: 'Tue', full: 'Tuesday', ics: 'TU' },
  { n: 3, short: 'W', name: 'Wed', full: 'Wednesday', ics: 'WE' },
  { n: 4, short: 'T', name: 'Thu', full: 'Thursday', ics: 'TH' },
  { n: 5, short: 'F', name: 'Fri', full: 'Friday', ics: 'FR' },
  { n: 6, short: 'S', name: 'Sat', full: 'Saturday', ics: 'SA' },
  { n: 0, short: 'S', name: 'Sun', full: 'Sunday', ics: 'SU' },
];

export const DEFAULT_TIMEZONE = 'Africa/Lagos';
export const TIMEZONE_OPTIONS = Object.freeze([
  { id: 'Africa/Lagos', label: 'Africa/Lagos (WAT, UTC+1)' },
  { id: 'Africa/Accra', label: 'Africa/Accra (GMT, UTC+0)' },
  { id: 'Africa/Nairobi', label: 'Africa/Nairobi (EAT, UTC+3)' },
  { id: 'Africa/Johannesburg', label: 'Africa/Johannesburg (SAST, UTC+2)' },
  { id: 'Europe/London', label: 'Europe/London (GMT/BST)' },
  { id: 'America/New_York', label: 'America/New_York (ET)' },
]);

const AUTH_TOKEN_KEY = 'bn.push.auth.v1';

function generateSecretToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function getDeviceToken() {
  try {
    const existing = localStorage.getItem(AUTH_TOKEN_KEY);
    if (existing && /^[A-Za-z0-9_-]{32,128}$/.test(existing)) return existing;
    const fresh = generateSecretToken();
    localStorage.setItem(AUTH_TOKEN_KEY, fresh);
    return fresh;
  } catch {
    return generateSecretToken();
  }
}

export function getDeviceId() {
  const cur = getSettings().reminders.deviceId;
  if (typeof cur === 'string' && /^[a-zA-Z0-9_-]{22,64}$/.test(cur)) return cur;
  const id = globalThis.crypto?.randomUUID ? crypto.randomUUID() : generateSecretToken().slice(0, 36);
  setSettings({ reminders: { deviceId: id } });
  return id;
}

export function permissionState() {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

export function pushSupported() {
  return Boolean(
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  );
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) output[i] = rawData.charCodeAt(i);
  return output;
}

export function formatDaysSummary(days) {
  const set = new Set(Array.isArray(days) ? days : []);
  if (set.size === 7) return 'Every day';
  if (set.size === 0) return 'No days selected';
  const wk = [1, 2, 3, 4, 5];
  if (set.size === 5 && wk.every((d) => set.has(d))) return 'Weekdays';
  if (set.size === 2 && set.has(6) && set.has(0)) return 'Weekends';
  return DAYS.filter((d) => set.has(d.n)).map((d) => d.name).join(', ');
}

export function isPaused(r = getSettings().reminders, today = dayKey()) {
  if (!r.pausedUntil) return false;
  if (r.pausedUntil === 'indefinite') return true;
  return today <= r.pausedUntil;
}

export function isSnoozed(r = getSettings().reminders, now = Date.now()) {
  return Boolean(r.snoozedUntil && now < r.snoozedUntil);
}

export function reminderStatusSummary(r = getSettings().reminders) {
  const perm = permissionState();
  if (!r.enabled) {
    return { state: 'off', label: 'Off', detail: 'Turn on for gentle study nudges at your chosen time.' };
  }
  if (isPaused(r)) {
    const until = r.pausedUntil === 'indefinite' ? 'until you resume' : `until after ${fmtKey(r.pausedUntil)}`;
    return { state: 'paused', label: `Paused ${until}`, detail: 'Take the break you need — your books will wait.' };
  }
  if (isSnoozed(r)) {
    const t = new Date(r.snoozedUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return { state: 'snoozed', label: `Snoozed until ${t}`, detail: `${formatDaysSummary(r.days)} at ${r.time}` };
  }
  if (perm === 'denied') {
    return {
      state: 'inapp',
      label: `${formatDaysSummary(r.days)} · ${r.time}`,
      detail: 'Browser notifications are blocked, so melodies play only while BookNest is open. Unblock notifications or use Calendar (.ics) for closed-app alerts.',
    };
  }
  if (perm === 'unsupported') {
    return {
      state: 'inapp',
      label: `${formatDaysSummary(r.days)} · ${r.time}`,
      detail: 'Web notifications aren’t supported in this browser. Melodies play while BookNest is open; use Calendar (.ics) for offline phone alarms.',
    };
  }
  return {
    state: 'active',
    label: `${formatDaysSummary(r.days)} · ${r.time}`,
    detail: perm === 'granted' ? 'Notifications allowed. Background alerts require an active online push subscription.' : 'Enable notifications for closed-app alerts, or keep melodies active while BookNest is open.',
  };
}

/** Honest UI state copy for the in-app notification permission onboarding card. */
export function notificationOnboardingState(perm = permissionState(), pushState = null) {
  if (perm === 'unsupported') {
    return {
      kind: 'unsupported',
      title: 'Browser alerts aren’t available here',
      body: 'This browser doesn’t support Web Notifications. Melodies still play while BookNest is open, and Google Calendar or .ics gives you reliable phone alarms.',
      showEnable: false,
      showCheckAgain: false,
      showSettingsHelp: false,
    };
  }
  if (perm === 'denied') {
    return {
      kind: 'denied',
      title: 'Notifications are currently blocked',
      body: 'Android Chrome: tap the lock/tune icon in the address bar → Permissions → Notifications → Allow. Then tap Check again below, or save a recurring Google Calendar alarm instead.',
      showEnable: false,
      showCheckAgain: true,
      showSettingsHelp: true,
    };
  }
  if (perm === 'granted') {
    const pushActive = Boolean(pushState?.subscribed && pushState?.serverReady);
    if (pushActive) {
      return {
        kind: 'granted-push',
        title: 'Reading reminders are ready',
        body: 'Browser permission is granted and background push is connected. Closed-app alerts use your phone’s notification sound; melodies play when BookNest is open.',
        showEnable: false,
        showCheckAgain: false,
        showSettingsHelp: false,
      };
    }
    return {
      kind: 'granted-local',
      title: 'Browser permission is granted',
      body: 'Background push isn’t connected yet (connect online and enable Push to receive closed-app alerts). In-app signature melodies work anytime BookNest is open.',
      showEnable: false,
      showCheckAgain: true,
      showSettingsHelp: false,
    };
  }
  return {
    kind: 'default',
    title: 'Never miss your quiet reading window',
    body: 'Allow gentle BookNest reminders so your study time finds you calmly — no guilt, easy snooze, and full control over days and sound.',
    showEnable: true,
    showCheckAgain: false,
    showSettingsHelp: false,
  };
}

export function previewMessage(dailyMinutes = getSettings().dailyMinutes, streakDays = 0) {
  const m = Math.max(1, Number(dailyMinutes) || 15);
  if (streakDays > 1) {
    return {
      title: 'A gentle study nudge',
      body: `You’ve read ${streakDays} days in a row. A calm ${m}-minute session today keeps your rhythm steady.`,
    };
  }
  return {
    title: 'Time for a quiet chapter',
    body: `Whenever you’re ready — even ${m} minutes today keeps your reading habit alive.`,
  };
}

/** Display a local notification via the active Service Worker (required on Android Chrome). */
export async function showLocalNotification(title, options = {}) {
  if (permissionState() !== 'granted') return false;
  const opts = {
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: 'booknest-reminder',
    renotify: true,
    data: { url: './index.html#/plan' },
    ...options,
  };
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.showNotification) {
        await reg.showNotification(title, opts);
        return true;
      }
    }
  } catch { /* fall back below */ }
  try {
    new Notification(title, opts);
    return true;
  } catch {
    return false;
  }
}

export async function getPushState() {
  if (!pushSupported()) return { supported: false, subscribed: false, serverReady: false };
  let subscribed = false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    subscribed = !!sub;
  } catch { /* ignore */ }
  let serverReady = false;
  if (navigator.onLine) {
    try {
      const res = await fetch('/api/push/status', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        serverReady = Boolean(data?.supported && data?.publicKey);
      }
    } catch { /* offline or static host */ }
  }
  return { supported: true, subscribed, serverReady };
}

function currentStreak() {
  try {
    const act = stats.readingActivity(store.list('sessions'), store.list('studySessions'));
    return stats.streaks(act.byDay, dayKey()).current;
  } catch { return 0; }
}

function bytesEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Best-effort sync of the anonymous reminder schedule with the server's Web Push scheduler. */
export async function syncPushSubscription({ requestIfMissing = false } = {}) {
  const s = getSettings();
  const r = s.reminders;
  if (!r.enabled || permissionState() !== 'granted' || !pushSupported() || !navigator.onLine) {
    return { synced: false, reason: !navigator.onLine ? 'offline' : 'unavailable' };
  }
  try {
    const statusRes = await fetch('/api/push/status', { cache: 'no-store' });
    if (!statusRes.ok) return { synced: false, reason: 'server-unavailable' };
    const { publicKey } = await statusRes.json();
    if (!publicKey) return { synced: false, reason: 'no-key' };

    const expectedKey = urlBase64ToUint8Array(publicKey);
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options?.applicationServerKey) {
      const currentKey = new Uint8Array(sub.options.applicationServerKey);
      if (!bytesEqual(currentKey, expectedKey)) {
        try { await sub.unsubscribe(); } catch { /* ignore */ }
        sub = null;
      }
    }
    if (!sub && (requestIfMissing || r.enabled)) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey,
      });
    }
    if (!sub) return { synced: false, reason: 'no-subscription' };

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BookNest-Device-Token': getDeviceToken(),
      },
      body: JSON.stringify({
        deviceId: getDeviceId(),
        subscription: sub.toJSON(),
        schedule: {
          enabled: r.enabled,
          time: r.time,
          days: r.days,
          tzOffsetMinutes: new Date().getTimezoneOffset(),
          pausedUntil: r.pausedUntil,
          snoozedUntil: r.snoozedUntil,
          snoozeKind: r.snoozeKind || null,
          dailyMinutes: s.dailyMinutes,
          streak: currentStreak(),
        },
      }),
    });
    return { synced: res.ok };
  } catch (err) {
    return { synced: false, reason: err?.message || 'network' };
  }
}

export async function enableReminders() {
  let perm = permissionState();
  if (perm === 'default' && 'Notification' in window) {
    try { perm = await Notification.requestPermission(); } catch { perm = 'denied'; }
  }
  setSettings({ reminders: { enabled: true, pausedUntil: null, snoozedUntil: null, snoozeKind: null } });
  const push = perm === 'granted'
    ? await syncPushSubscription({ requestIfMissing: true })
    : { synced: false, reason: perm };
  return { ok: true, permission: perm, pushSynced: push.synced };
}

export async function disableReminders() {
  const deviceId = getSettings().reminders.deviceId;
  setSettings({ reminders: { enabled: false, pausedUntil: null, snoozedUntil: null, snoozeKind: null } });
  if (navigator.onLine && deviceId) {
    try {
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-BookNest-Device-Token': getDeviceToken(),
        },
        body: JSON.stringify({ deviceId }),
      });
    } catch { /* ignore */ }
  }
}

export async function updateSchedule(patch) {
  setSettings({ reminders: patch });
  if (getSettings().reminders.enabled) {
    await syncPushSubscription({ requestIfMissing: false });
  }
}

export async function pauseReminders(mode) {
  let pausedUntil = null;
  if (mode === '3d') pausedUntil = addDays(dayKey(), 3);
  else if (mode === '7d') pausedUntil = addDays(dayKey(), 7);
  else if (mode === 'indefinite') pausedUntil = 'indefinite';
  setSettings({ reminders: { pausedUntil, snoozedUntil: null, snoozeKind: null } });
  if (getSettings().reminders.enabled) await syncPushSubscription();
}

export async function snoozeReminders(mode) {
  let snoozedUntil = null;
  let snoozeKind = null;
  if (mode === '1h') {
    snoozedUntil = Date.now() + 60 * 60_000;
    snoozeKind = 'alert';
  } else if (mode === 'tomorrow') {
    const d = new Date();
    d.setHours(23, 59, 59, 999);
    snoozedUntil = d.getTime();
    snoozeKind = 'skip';
  }
  setSettings({ reminders: { snoozedUntil, snoozeKind } });
  if (getSettings().reminders.enabled) await syncPushSubscription();
}

export async function sendTestReminder({ delaySeconds = 0 } = {}) {
  const s = getSettings();
  if (permissionState() !== 'granted') {
    const res = await enableReminders();
    if (!res.ok) return { ok: false, reason: res.reason };
  }
  const msg = previewMessage(s.dailyMinutes, currentStreak());

  // Prefer server Web Push when subscribed and online (demonstrates closed-app delivery).
  if (navigator.onLine) {
    const sync = await syncPushSubscription({ requestIfMissing: true });
    if (sync.synced) {
      try {
        const res = await fetch('/api/push/test', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-BookNest-Device-Token': getDeviceToken(),
          },
          body: JSON.stringify({ deviceId: getDeviceId(), delaySeconds }),
        });
        if (res.ok) return { ok: true, mode: 'push', delaySeconds };
        if (res.status === 429) {
          const data = await res.json().catch(() => ({}));
          return { ok: false, reason: 'rate-limited', message: data?.error };
        }
      } catch { /* fall back to local SW notification */ }
    }
  }

  // Offline / no-push fallback: Service Worker local notification.
  if (delaySeconds > 0) {
    setTimeout(() => {
      showLocalNotification(msg.title, { body: msg.body, tag: 'booknest-test-reminder' });
    }, delaySeconds * 1000);
    return { ok: true, mode: 'local', delaySeconds };
  }
  const shown = await showLocalNotification(msg.title, { body: msg.body, tag: 'booknest-test-reminder' });
  return { ok: shown, mode: 'local', delaySeconds: 0 };
}

function pad2(n) { return String(n).padStart(2, '0'); }

function computeNextStartDate(days, timeHHMM, refDate = new Date()) {
  const [hhRaw, mmRaw] = String(timeHHMM || '20:00').split(':');
  const hh = Math.max(0, Math.min(23, Number(hhRaw) || 20));
  const mm = Math.max(0, Math.min(59, Number(mmRaw) || 0));
  const allowed = new Set(Array.isArray(days) && days.length ? days : [0, 1, 2, 3, 4, 5, 6]);
  for (let offset = 0; offset < 8; offset++) {
    const d = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate() + offset, hh, mm, 0, 0);
    if (!allowed.has(d.getDay())) continue;
    if (offset === 0 && d.getTime() <= refDate.getTime()) continue;
    return d;
  }
  return new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate() + 1, hh, mm, 0, 0);
}

/** Build a prefilled recurring Google Calendar event URL (safe fixed origin, never saves automatically). */
export function buildGoogleCalendarUrl({
  time = null,
  days = null,
  dailyMinutes = null,
  timezone = null,
  title = null,
  bookTitle = null,
  refDate = new Date(),
} = {}) {
  const s = getSettings();
  const r = s.reminders || {};
  const chosenTime = /^\d{2}:\d{2}$/.test(time || '') ? time : (r.time || '20:00');
  const chosenDays = Array.isArray(days) && days.length ? days : (Array.isArray(r.days) && r.days.length ? r.days : [0, 1, 2, 3, 4, 5, 6]);
  const mins = Math.max(5, Math.min(180, Number(dailyMinutes ?? s.dailyMinutes) || 20));
  const tz = String(timezone || r.timezone || DEFAULT_TIMEZONE).trim() || DEFAULT_TIMEZONE;

  const start = computeNextStartDate(chosenDays, chosenTime, refDate);
  const end = new Date(start.getTime() + mins * 60_000);
  const fmtLocal = (dt) => `${dt.getFullYear()}${pad2(dt.getMonth() + 1)}${pad2(dt.getDate())}T${pad2(dt.getHours())}${pad2(dt.getMinutes())}00`;

  const byDay = DAYS.filter((x) => chosenDays.includes(x.n)).map((x) => x.ics);
  const rrule = byDay.length === 7 ? 'RRULE:FREQ=DAILY' : `RRULE:FREQ=WEEKLY;BYDAY=${byDay.join(',')}`;
  const eventTitle = title || (bookTitle ? `Read ${bookTitle} — BookNest` : `BookNest reading session (${mins} min)`);
  const details = `Scheduled study session from BookNest (${mins} minutes).\nOpen BookNest on your phone to continue right where you left off.`;

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: eventTitle,
    dates: `${fmtLocal(start)}/${fmtLocal(end)}`,
    ctz: tz,
    recur: rrule,
    details,
  });

  const startLabel = `${pad2(start.getHours())}:${pad2(start.getMinutes())}`;
  const endLabel = `${pad2(end.getHours())}:${pad2(end.getMinutes())}`;
  return {
    url: `https://calendar.google.com/calendar/render?${params.toString()}`,
    title: eventTitle,
    timeRange: `${startLabel}–${endLabel}`,
    daysSummary: formatDaysSummary(chosenDays),
    durationMinutes: mins,
    timezone: tz,
    rrule,
  };
}

/** Generate a day-aware .ics file with Africa/Lagos VTIMEZONE support for offline calendar alarms. */
export function downloadCalendarReminder() {
  const s = getSettings();
  const r = s.reminders;
  const tz = String(r.timezone || DEFAULT_TIMEZONE).trim() || DEFAULT_TIMEZONE;
  const [hhRaw, mmRaw] = (r.time || '20:00').split(':');
  const hh = (hhRaw || '20').padStart(2, '0');
  const mm = (mmRaw || '00').padStart(2, '0');
  const d = dayKey().replace(/-/g, '');
  const selectedDays = Array.isArray(r.days) && r.days.length ? r.days : [0, 1, 2, 3, 4, 5, 6];
  const byDay = DAYS.filter((x) => selectedDays.includes(x.n)).map((x) => x.ics);
  const rrule = byDay.length === 7 ? 'RRULE:FREQ=DAILY' : `RRULE:FREQ=WEEKLY;BYDAY=${byDay.join(',')}`;
  const mins = Math.max(5, Math.min(180, Number(s.dailyMinutes) || 15));
  const useLagosVtz = tz === 'Africa/Lagos';

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//BookNest//SmartStudyReminder//EN',
    `X-WR-TIMEZONE:${tz}`,
  ];
  if (useLagosVtz) {
    lines.push(
      'BEGIN:VTIMEZONE',
      'TZID:Africa/Lagos',
      'BEGIN:STANDARD',
      'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0100',
      'TZOFFSETTO:+0100',
      'TZNAME:WAT',
      'END:STANDARD',
      'END:VTIMEZONE'
    );
  }
  lines.push(
    'BEGIN:VEVENT',
    `UID:booknest-study-${d}@local`,
    `DTSTAMP:${d}T000000Z`,
    useLagosVtz ? `DTSTART;TZID=Africa/Lagos:${d}T${hh}${mm}00` : `DTSTART:${d}T${hh}${mm}00`,
    `DURATION:PT${mins}M`,
    rrule,
    `SUMMARY:Quiet reading (${mins} min) — BookNest`,
    'DESCRIPTION:Open BookNest for a few focused minutes. Small steps keep the habit alive.',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Time for a few minutes with your book',
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  );

  downloadBlob(new Blob([lines.join('\r\n')], { type: 'text/calendar' }), 'booknest-study-reminder.ics');
}

/* ---------- Gentle habit cues & milestone celebrations ---------- */
export function checkMilestones({ announce = true } = {}) {
  const s = getSettings();
  const act = stats.readingActivity(store.list('sessions'), store.list('studySessions'));
  const books = store.activeBooks();
  const ms = stats.milestones(act.entries, books, dayKey());
  if (!ms.done.length) return [];

  const seen = new Set(s.reminders.lastCelebrated || []);
  const unseen = ms.done.filter((m) => !seen.has(m.id));
  if (!unseen.length) return [];

  // Mark all achieved milestones so we never repeat old ones.
  setSettings({ reminders: { lastCelebrated: ms.done.map((m) => m.id) } });
  const latest = unseen[0];
  if (announce && s.reminders.celebrateMilestones !== false) {
    if (s.reminders.soundEnabled !== false) {
      import('./chimes.js').then((c) => c.playSuccessChime()).catch(() => {});
    }
    toast(`Milestone reached: ${latest.title}`, {
      duration: 6000,
      action: 'Insights',
      onAction: () => { location.hash = '#/insights'; },
    });
  }
  return unseen;
}

export function getHabitEncouragement({ sessions, activityCount = null, todaySec, goalSec, streak }) {
  if (todaySec >= goalSec && goalSec > 0) return null;
  if (todaySec > 0 && todaySec < goalSec) {
    const leftMin = Math.max(1, Math.ceil((goalSec - todaySec) / 60));
    return {
      icon: 'book-open',
      text: `${leftMin} more ${leftMin === 1 ? 'minute' : 'minutes'} reaches today’s goal — or stop whenever you feel done.`,
    };
  }
  const hasPrior = (activityCount ?? sessions.length) > 0;
  if (hasPrior && streak.current === 0) {
    return {
      icon: 'leaf',
      text: 'Missed a day? No pressure. Even 5 quiet minutes today picks up the thread cleanly.',
    };
  }
  return null;
}

/* ---------- Foreground scheduler (musical reminders while BookNest is open) ---------- */
const FIRED_KEY = 'bn.rem.fired.v1';

function parseHHMM(hhmm) {
  const m = String(hhmm || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Pure schedule evaluator. Returns `{ due: true, reason, slot, clearSnooze }` or `null`. */
export function evaluateDueReminder(r, now = new Date(), lastFiredSlot = '') {
  if (!r || !r.enabled) return null;
  const d = now instanceof Date ? now : new Date(now);
  const nowMs = d.getTime();
  const today = dayKey(d);
  if (isPaused(r, today)) return null;
  if (isSnoozed(r, nowMs)) return null;

  if (r.snoozedUntil && nowMs >= r.snoozedUntil) {
    if (r.snoozeKind === 'alert' && nowMs - r.snoozedUntil < 15 * 60_000) {
      const slot = `snooze:${r.snoozedUntil}`;
      if (lastFiredSlot !== slot) {
        return { due: true, reason: 'snooze', slot, clearSnooze: true };
      }
      return null;
    }
  }

  const targetMin = parseHHMM(r.time);
  if (targetMin === null) return null;
  const days = Array.isArray(r.days) ? r.days : [];
  if (!days.includes(d.getDay())) return null;

  const curMin = d.getHours() * 60 + d.getMinutes();
  if (curMin >= targetMin && curMin <= targetMin + 1) {
    const slot = `sched:${today}@${r.time}`;
    if (lastFiredSlot !== slot) {
      return { due: true, reason: 'scheduled', slot, clearSnooze: Boolean(r.snoozedUntil) };
    }
  }
  return null;
}

function readFiredSlot() {
  try { return localStorage.getItem(FIRED_KEY) || ''; } catch { return ''; }
}
function writeFiredSlot(slot) {
  try { localStorage.setItem(FIRED_KEY, slot); } catch { /* ignore */ }
}

/** Start the foreground reminder watcher. Fires `onDue(hit)` once per scheduled slot while visible. */
export function startForegroundScheduler({ onDue = () => {}, intervalMs = 15_000 } = {}) {
  const check = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const s = getSettings();
    const hit = evaluateDueReminder(s.reminders, new Date(), readFiredSlot());
    if (!hit) return;
    writeFiredSlot(hit.slot);
    if (hit.clearSnooze) setSettings({ reminders: { snoozedUntil: null, snoozeKind: null } });
    try { onDue(hit); } catch (e) { console.error('[reminders]', e); }
  };

  const timer = setInterval(check, intervalMs);
  const onVis = () => { if (document.visibilityState === 'visible') check(); };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
  const bootCheck = setTimeout(check, 1200);

  return () => {
    clearInterval(timer);
    clearTimeout(bootCheck);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
  };
}

