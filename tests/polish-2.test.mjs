import test from 'node:test';
import assert from 'node:assert/strict';

/* Minimal browser shims for headless Node module imports */
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
if (!globalThis.window) globalThis.window = { matchMedia: () => ({ matches: false, addEventListener() {} }) };
if (!globalThis.document) globalThis.document = { documentElement: { setAttribute() {} }, querySelector: () => null, addEventListener() {} };
if (!globalThis.matchMedia) globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
if (!globalThis.navigator) globalThis.navigator = { onLine: true };

const chimes = await import('../js/chimes.js');
const reminders = await import('../js/reminders.js');
const icons = await import('../js/icons.js');

test('chimes exposes BookNest Signature alongside the three 10s melodies and handles headless AudioContext', async () => {
  assert.equal(chimes.SIGNATURE_SOUND.id, 'booknest-signature');
  assert.ok(chimes.SIGNATURE_SOUND.durationSec >= 3.5 && chimes.SIGNATURE_SOUND.durationSec <= 5.5);
  assert.equal(chimes.MELODIES.length, 3);
  assert.equal(chimes.SOUND_OPTIONS.length, 4);
  assert.equal(chimes.SOUND_OPTIONS[0].id, 'booknest-signature');
  const sigRes = await chimes.playSignature();
  assert.equal(sigRes.ok, false);
  assert.equal(sigRes.reason, 'unsupported');
  const okRes = await chimes.playSuccessChime();
  assert.equal(okRes.ok, false);
  assert.equal(okRes.reason, 'unsupported');
});

test('reminders.buildGoogleCalendarUrl builds Africa/Lagos recurring template URL without saving automatically', () => {
  const ref = new Date(2026, 11, 14, 6, 0, 0); // Monday Dec 14, 2026 06:00
  const gcal = reminders.buildGoogleCalendarUrl({
    time: '07:30',
    days: [1, 3, 5],
    dailyMinutes: 25,
    timezone: 'Africa/Lagos',
    bookTitle: 'Deep Work',
    refDate: ref,
  });
  const parsed = new URL(gcal.url);
  assert.equal(parsed.origin + parsed.pathname, 'https://calendar.google.com/calendar/render');
  assert.equal(parsed.searchParams.get('action'), 'TEMPLATE');
  assert.equal(parsed.searchParams.get('ctz'), 'Africa/Lagos');
  assert.equal(parsed.searchParams.get('recur'), 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR');
  assert.equal(parsed.searchParams.get('dates'), '20261214T073000/20261214T075500');
  assert.match(parsed.searchParams.get('text'), /Deep Work/);
  assert.equal(gcal.timeRange, '07:30–07:55');
  assert.equal(gcal.durationMinutes, 25);
});

test('reminders.buildGoogleCalendarUrl emits FREQ=DAILY when all 7 days are selected', () => {
  const gcal = reminders.buildGoogleCalendarUrl({
    time: '20:00',
    days: [0, 1, 2, 3, 4, 5, 6],
    dailyMinutes: 20,
    refDate: new Date(2026, 11, 14, 18, 0, 0),
  });
  const parsed = new URL(gcal.url);
  assert.equal(parsed.searchParams.get('recur'), 'RRULE:FREQ=DAILY');
  assert.equal(parsed.searchParams.get('ctz'), 'Africa/Lagos');
});

test('reminders.notificationOnboardingState never falsely claims background push is active without subscription', () => {
  const def = reminders.notificationOnboardingState('default', null);
  assert.equal(def.kind, 'default');
  assert.equal(def.showEnable, true);

  const grantedLocal = reminders.notificationOnboardingState('granted', { subscribed: false, serverReady: true });
  assert.equal(grantedLocal.kind, 'granted-local');
  assert.match(grantedLocal.body, /isn’t connected/i);

  const grantedPush = reminders.notificationOnboardingState('granted', { subscribed: true, serverReady: true });
  assert.equal(grantedPush.kind, 'granted-push');

  const denied = reminders.notificationOnboardingState('denied', null);
  assert.equal(denied.kind, 'denied');
  assert.equal(denied.showCheckAgain, true);
  assert.equal(denied.showEnable, false);

  const unsup = reminders.notificationOnboardingState('unsupported', null);
  assert.equal(unsup.kind, 'unsupported');
});

test('icons renders dimensional SVG logoMark, artIcon assets with unique IDs, and duotone tabIcon', () => {
  const a = icons.artIcon('bell-3d', 48);
  const b = icons.artIcon('bell-3d', 48);
  assert.match(a, /art-icon--bell-3d/);
  assert.notEqual(a, b); // unique gradient IDs prevent SVG <defs> collisions

  for (const name of ['book-3d', 'flame-3d', 'trophy-3d', 'calendar-3d', 'studio-3d', 'ask-3d', 'insight-3d', 'check-3d', 'shelf-3d', 'pen-3d', 'cards-3d', 'mic-3d']) {
    const svg = icons.artIcon(name, 40);
    assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), name);
  }
  assert.match(icons.logoMark(24), /bn-page-l/);
  assert.match(icons.tabIcon('home', 22), /tab-fill/);
});
