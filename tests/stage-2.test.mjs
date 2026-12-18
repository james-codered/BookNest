import test from 'node:test';
import assert from 'node:assert/strict';

/* Minimal browser shims for Node test execution */
function makeLocalStorage() {
  const m = new Map();
  return {
    get length() { return m.size; },
    key(i) { return Array.from(m.keys())[i] ?? null; },
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(String(k), String(v)); },
    removeItem(k) { m.delete(String(k)); },
    clear() { m.clear(); },
  };
}
globalThis.localStorage = makeLocalStorage();
if (!globalThis.window) globalThis.window = { location: { protocol: 'http:', hostname: 'localhost' }, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
if (!globalThis.document) globalThis.document = { addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
if (!globalThis.matchMedia) globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.location) globalThis.location = globalThis.window.location;
if (!globalThis.navigator) globalThis.navigator = { onLine: false };

function makeIndexedDB() {
  const stores = new Map();
  const keyPaths = new Map();
  const makeReq = (fn) => {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      try { req.result = fn(); req.onsuccess?.({ target: req }); }
      catch (e) { req.error = e; req.onerror?.({ target: req }); }
    });
    return req;
  };
  const api = {
    _stores: stores,
    open() {
      const db = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore(n, { keyPath } = {}) {
          if (!stores.has(n)) stores.set(n, new Map());
          keyPaths.set(n, keyPath || 'id');
        },
        transaction(names) {
          const list = Array.isArray(names) ? names : [names];
          const tx = { oncomplete: null, onerror: null, onabort: null, abort() {} };
          let pending = 0;
          const finishSoon = () => {
            queueMicrotask(() => { if (pending === 0) tx.oncomplete?.(); });
          };
          tx.objectStore = (name) => {
            if (!stores.has(name)) stores.set(name, new Map());
            const map = stores.get(name);
            const kp = keyPaths.get(name) || 'id';
            return {
              getAll: () => { pending++; return makeReq(() => { pending--; finishSoon(); return Array.from(map.values()); }); },
              getAllKeys: () => { pending++; return makeReq(() => { pending--; finishSoon(); return Array.from(map.keys()); }); },
              get: (k) => { pending++; return makeReq(() => { pending--; finishSoon(); return map.get(k); }); },
              put: (v) => { pending++; return makeReq(() => { pending--; map.set(v[kp], v); finishSoon(); return v[kp]; }); },
              delete: (k) => { pending++; return makeReq(() => { pending--; map.delete(k); finishSoon(); return undefined; }); },
              clear: () => { pending++; return makeReq(() => { pending--; map.clear(); finishSoon(); return undefined; }); },
            };
          };
          queueMicrotask(() => { if (pending === 0) tx.oncomplete?.(); });
          return tx;
        },
        close() {},
      };
      const req = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
  return api;
}
globalThis.indexedDB = makeIndexedDB();

const db = await import('../js/db.js');
const store = await import('../js/store.js');
const stats = await import('../js/stats.js');
const reminders = await import('../js/reminders.js');
const chimes = await import('../js/chimes.js');
const voice = await import('../js/voice.js');
const backup = await import('../js/backup.js');

const ts = (year, month, day, h, m = 0, s = 0) => new Date(year, month - 1, day, h, m, s, 0).getTime();

test('db STORES includes voiceNotes and audio at DB_VERSION 3', () => {
  assert.equal(db.STORES.voiceNotes, 'id');
  assert.equal(db.STORES.audio, 'id');
});

test('stats.pagesStats counts total session pages and deduplicates unique pages per book', () => {
  const studySessions = [
    { id: 's1', bookId: 'b1', status: 'completed', activeSeconds: 300, countedPages: [1, 2, 3, 4] },
    { id: 's2', bookId: 'b1', status: 'completed', activeSeconds: 200, countedPages: [3, 4, 5] },
    { id: 's3', bookId: 'b1', status: 'unfinished', activeSeconds: 15, countedPages: [6, 7] }, // < 20s excluded
    { id: 's4', bookId: 'b2', status: 'unfinished', activeSeconds: 45, countedPages: [10, 11] }, // >= 20s included
  ];
  const books = [
    { id: 'b1', format: 'pdf', position: { page: 5 } },
    { id: 'b3', format: null, totalPages: 200, position: { page: 42 } }, // manual paper book
  ];
  const p = stats.pagesStats(studySessions, books);
  assert.equal(p.sessionPages, 9); // 4 + 3 + 2
  assert.equal(p.uniqueStudyPages, 7); // b1: {1,2,3,4,5}=5 + b2:{10,11}=2
  assert.equal(p.manualPages, 42);
  assert.equal(p.pagesRead, 51);
  assert.equal(p.uniquePages, 49);
});

test('stats.learningSummary aggregates sessions, pages, recalls, voice, notes, highlights, and cards accurately', () => {
  const sessions = [
    { id: 't1', bookId: 'b1', date: '2026-12-12', startedAt: ts(2026, 12, 12, 9, 0), endedAt: ts(2026, 12, 12, 9, 20), seconds: 1200, completed: true, spans: [[ts(2026, 12, 12, 9, 0), ts(2026, 12, 12, 9, 20)]] },
  ];
  const studySessions = [
    { id: 'st1', bookId: 'b1', status: 'completed', startedAt: ts(2026, 12, 12, 9, 0), endedAt: ts(2026, 12, 12, 9, 30), activeSeconds: 1800, countedPages: [1, 2, 3], spans: [[ts(2026, 12, 12, 9, 0), ts(2026, 12, 12, 9, 30)]] },
    { id: 'st2', bookId: 'b1', status: 'unfinished', startedAt: ts(2026, 12, 13, 10, 0), endedAt: ts(2026, 12, 13, 10, 5), activeSeconds: 300, countedPages: [3, 4], spans: [[ts(2026, 12, 13, 10, 0), ts(2026, 12, 13, 10, 5)]] },
  ];
  const books = [{ id: 'b1', format: 'pdf', status: 'completed', completedAt: ts(2026, 12, 13, 10, 10) }];
  const recalls = [{ id: 'r1', bookId: 'b1', text: 'Core argument', understood: true }];
  const voiceNotes = [{ id: 'v1', bookId: 'b1', durationSec: 45 }];
  const notes = [{ id: 'n1', kind: 'reflection', body: 'Thoughtful note' }];
  const highlights = [{ id: 'h1', text: 'Highlighted phrase' }];
  const cards = [
    { id: 'c1', box: 4, reviews: 3, dueOn: '2026-12-20' },
    { id: 'c2', box: 1, reviews: 1, dueOn: '2026-12-13' },
  ];

  const sum = stats.learningSummary({
    sessions, studySessions, books, recalls, notes, highlights, cards, voiceNotes, today: '2026-12-13',
  });
  assert.equal(sum.totalSeconds, 2100); // 1800 (deduped 1200 timer + 600 study) + 300
  assert.equal(sum.completedSessions, 2);
  assert.equal(sum.unfinishedStudySessions, 1);
  assert.equal(sum.pages.pagesRead, 5);
  assert.equal(sum.pages.uniquePages, 4);
  assert.equal(sum.writtenRecalls, 1);
  assert.equal(sum.understoodPct, 100);
  assert.equal(sum.voiceCount, 1);
  assert.equal(sum.voiceSeconds, 45);
  assert.equal(sum.notesCount, 1);
  assert.equal(sum.highlightsCount, 1);
  assert.equal(sum.cardsTotal, 2);
  assert.equal(sum.cardsReviewed, 4);
  assert.equal(sum.cardsMastered, 1);
  assert.equal(sum.cardsDue, 1);
  assert.equal(sum.finishedBooks, 1);
  assert.equal(sum.hasAnyActivity, true);
});

test('stats.returnContext detects 3+ day inactivity and surfaces current book reflection and due card', () => {
  const book = { id: 'b1', title: 'Deep Work', lastOpenedAt: ts(2026, 12, 8, 20, 0) };
  const sessions = [
    { id: 's1', bookId: 'b1', date: '2026-12-08', startedAt: ts(2026, 12, 8, 20, 0), endedAt: ts(2026, 12, 8, 20, 15), seconds: 900, spans: [[ts(2026, 12, 8, 20, 0), ts(2026, 12, 8, 20, 15)]] },
  ];
  const studySessions = [
    { id: 'st1', bookId: 'b1', status: 'completed', startedAt: ts(2026, 12, 8, 20, 0), endedAt: ts(2026, 12, 8, 20, 20), activeSeconds: 1200, countedPages: [14, 15, 16], spans: [[ts(2026, 12, 8, 20, 0), ts(2026, 12, 8, 20, 20)]] },
  ];
  const voiceNotes = [
    { id: 'v1', bookId: 'b1', title: 'Focus summary', durationSec: 38, createdAt: ts(2026, 12, 8, 20, 21), updatedAt: ts(2026, 12, 8, 20, 21) },
  ];
  const cards = [
    { id: 'c_other', bookId: 'b2', q: 'Other question', dueOn: '2026-12-10' },
    { id: 'c_b1', bookId: 'b1', q: 'What are the four rules?', dueOn: '2026-12-11' },
  ];

  const ret = stats.returnContext({ book, sessions, studySessions, voiceNotes, cards, today: '2026-12-12' });
  assert.equal(ret.inactivityDays, 4);
  assert.equal(ret.isReturning, true);
  assert.equal(ret.lastStudyPages.range, '14–16');
  assert.equal(ret.lastReflection.type, 'voice');
  assert.equal(ret.lastReflection.forCurrentBook, true);
  assert.equal(ret.dueCard.card.id, 'c_b1');
  assert.equal(ret.dueCard.forCurrentBook, true);

  const recentRet = stats.returnContext({ book, sessions, studySessions, voiceNotes, cards, today: '2026-12-10' });
  assert.equal(recentRet.inactivityDays, 2);
  assert.equal(recentRet.isReturning, false);
});

test('reminders.evaluateDueReminder matches scheduled slot once, honors pause/skip, and fires snooze expiration', () => {
  const base = {
    enabled: true,
    time: '07:00',
    days: [1, 2, 3, 4, 5], // Mon–Fri
    pausedUntil: null,
    snoozedUntil: null,
    snoozeKind: null,
  };
  // Monday Dec 14, 2026 at 07:00
  const mon700 = new Date(2026, 11, 14, 7, 0, 10);
  const hit1 = reminders.evaluateDueReminder(base, mon700, '');
  assert.ok(hit1?.due);
  assert.equal(hit1.reason, 'scheduled');
  assert.equal(hit1.slot, 'sched:2026-12-14@07:00');

  // Same slot must not fire twice
  assert.equal(reminders.evaluateDueReminder(base, new Date(2026, 11, 14, 7, 0, 45), hit1.slot), null);

  // Sunday (day 0) excluded
  const sun700 = new Date(2026, 11, 13, 7, 0, 10);
  assert.equal(reminders.evaluateDueReminder(base, sun700, ''), null);

  // Paused
  assert.equal(reminders.evaluateDueReminder({ ...base, pausedUntil: '2026-12-16' }, mon700, ''), null);

  // Active 1h snooze not expired yet
  const snoozeTarget = ts(2026, 12, 14, 8, 5, 0);
  assert.equal(reminders.evaluateDueReminder({ ...base, snoozedUntil: snoozeTarget, snoozeKind: 'alert' }, ts(2026, 12, 14, 7, 50, 0), ''), null);

  // Active 1h snooze expires
  const snHit = reminders.evaluateDueReminder({ ...base, snoozedUntil: snoozeTarget, snoozeKind: 'alert' }, ts(2026, 12, 14, 8, 5, 20), '');
  assert.ok(snHit?.due);
  assert.equal(snHit.reason, 'snooze');
  assert.equal(snHit.clearSnooze, true);
});

test('chimes.MELODIES defines three gentle melodies around 10 seconds and handles headless unsupported AudioContext safely', async () => {
  assert.equal(chimes.MELODIES.length, 3);
  for (const m of chimes.MELODIES) {
    assert.ok(m.id && m.name && m.desc);
    assert.ok(m.durationSec >= 9 && m.durationSec <= 11);
  }
  const res = await chimes.playMelody('kalimba');
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'unsupported');
});

test('voice.js pure helpers report extensions and cap cleanly', () => {
  assert.equal(voice.MAX_VOICE_SECONDS, 180);
  assert.equal(voice.audioExtForMime('audio/mp4;codecs=mp4a.40.2'), 'm4a');
  assert.equal(voice.audioExtForMime('audio/ogg;codecs=opus'), 'ogg');
  assert.equal(voice.audioExtForMime('audio/webm;codecs=opus'), 'webm');
});

test('store.clearHistory clears sessions & studySessions while preserving recalls & voiceNotes and detaching obsolete IDs', async () => {
  await store.init();
  await store.eraseEverything();

  await store.addSession({ id: 's1', bookId: 'b1', date: '2026-12-12', startedAt: 1000, endedAt: 2000, seconds: 600 });
  await store.saveStudySession({ id: 'st1', bookId: 'b1', status: 'completed', startedAt: 1000, endedAt: 2000, activeSeconds: 600, countedPages: [1] }, { final: true });
  await store.upsert('recalls', { id: 'r1', bookId: 'b1', sessionId: 's1', studySessionId: 'st1', text: 'Important takeaway', understood: true });
  const fakeBlob = new Blob(['audio-bytes'], { type: 'audio/webm' });
  await store.saveVoiceReflection({ id: 'v1', bookId: 'b1', sessionId: 's1', studySessionId: 'st1', recallId: 'r1', title: 'Audio takeaway', durationSec: 12, mimeType: 'audio/webm', blob: fakeBlob });

  await store.clearHistory();

  assert.equal(store.list('sessions').length, 0);
  assert.equal(store.list('studySessions').length, 0);
  const recall = store.S.recalls.get('r1');
  const voiceRec = store.S.voiceNotes.get('v1');
  assert.equal(recall?.text, 'Important takeaway');
  assert.equal(recall?.sessionId, null);
  assert.equal(recall?.studySessionId, null);
  assert.equal(voiceRec?.title, 'Audio takeaway');
  assert.equal(voiceRec?.sessionId, null);
  assert.equal(voiceRec?.studySessionId, null);
  assert.ok(await store.getAudioBlob('v1'));
});

test('store.deleteBookEverywhere removes book voice reflections + audio and detaches sessions & studySessions', async () => {
  await store.init();
  await store.eraseEverything();

  const b = await store.addBook({ title: 'To Delete' });
  await store.addSession({ id: 's2', bookId: b.id, date: '2026-12-12', startedAt: 1000, endedAt: 2000, seconds: 300 });
  await store.saveStudySession({ id: 'st2', bookId: b.id, status: 'completed', startedAt: 1000, endedAt: 2000, activeSeconds: 400, countedPages: [1, 2] }, { final: true });
  await store.upsert('recalls', { id: 'r2', bookId: b.id, sessionId: 's2', text: 'Note' });
  await store.saveVoiceReflection({ id: 'v2', bookId: b.id, recallId: 'r2', durationSec: 9, mimeType: 'audio/webm', blob: new Blob(['abc'], { type: 'audio/webm' }) });

  await store.deleteBookEverywhere(b.id);

  assert.equal(store.bookById(b.id), null);
  assert.equal(store.list('recalls').length, 0);
  assert.equal(store.list('voiceNotes').length, 0);
  assert.equal(await store.getAudioBlob('v2'), null);

  const s = store.S.sessions.get('s2');
  const st = store.S.studySessions.get('st2');
  assert.equal(s?.bookId, null);
  assert.equal(s?.seconds, 300);
  assert.equal(st?.bookId, null);
  assert.equal(st?.activeSeconds, 400);
});

test('backup.js v2 includes voiceNotes store and syncVoiceAudioMeta marks missing vs restored audio cleanly', () => {
  assert.equal(backup.VERSION, 2);
  assert.ok(backup.DATA_STORES.includes('voiceNotes'));
  const vn = { id: 'v1', audioMissing: false };
  const afterJsonRestore = backup.syncVoiceAudioMeta(vn, false);
  assert.equal(afterJsonRestore.audioMissing, true);
  const afterZipRestore = backup.syncVoiceAudioMeta(afterJsonRestore, true);
  assert.equal(afterZipRestore.audioMissing, false);
});
