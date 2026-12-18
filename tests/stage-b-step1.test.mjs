import test from 'node:test';
import assert from 'node:assert/strict';

/* Minimal browser storage shim so store.js, settings.js, and timer.js run natively in Node. */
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

const { StudyTracker } = await import('../js/study.js');
const stats = await import('../js/stats.js');
const store = await import('../js/store.js');
const timer = await import('../js/timer.js');

const sumSpans = (spans) => (spans || []).reduce((a, [s, e]) => a + (e - s), 0);
const ts = (year, month, day, h, m = 0, s = 0, ms = 0) => new Date(year, month - 1, day, h, m, s, ms).getTime();

test('timer.js records exact active spans across pause/resume and stays within 0.5s of seconds', async () => {
  localStorage.clear();
  store.S.sessions.clear();
  const realNow = Date.now;
  let now = ts(2026, 12, 10, 10, 0, 0);
  Date.now = () => now;
  try {
    timer.start({ minutes: 30, bookId: 'b1' });
    now += 5 * 60_000; // 10:05
    timer.pause('user');

    now += 3 * 60 * 60_000; // paused 3 hours (10:05 -> 13:05)
    timer.resume();
    now += 10 * 60_000 + 400; // 13:15:00.400
    const res = await timer.finish();
    assert.ok(res?.session);
    const s = res.session;
    assert.equal(s.seconds, 900);
    assert.deepEqual(s.spans, [
      [ts(2026, 12, 10, 10, 0, 0), ts(2026, 12, 10, 10, 5, 0)],
      [ts(2026, 12, 10, 13, 5, 0), ts(2026, 12, 10, 13, 15, 0, 400)],
    ]);
    assert.ok(Math.abs(sumSpans(s.spans) / 1000 - s.seconds) <= 0.5);
  } finally {
    timer.discard();
    Date.now = realNow;
  }
});

test('timer.js crash recovery preserves spans and handles pre-Stage B in-flight records', async () => {
  localStorage.clear();
  store.S.sessions.clear();
  const realNow = Date.now;
  let now = ts(2026, 12, 10, 14, 0, 0);
  Date.now = () => now;
  try {
    timer.start({ minutes: 20, bookId: 'b1' });
    now += 4 * 60_000;
    timer.pause('user');
    now += 2 * 60_000;
    timer.resume();
    now += 3 * 60_000;
    // Simulate a heartbeat saved 2s ago before an abrupt crash.
    const raw = JSON.parse(localStorage.getItem('bn.timer.v1'));
    raw.lastBeat = now - 2000;
    localStorage.setItem('bn.timer.v1', JSON.stringify(raw));

    timer.discard();
    localStorage.setItem('bn.timer.v1', JSON.stringify(raw));
    const snap = timer.recover();
    assert.equal(snap.status, 'paused');
    assert.equal(snap.pauseReason, 'recovered');

    now += 5 * 60_000;
    timer.resume();
    now += 60_000;
    const { session } = await timer.finish();
    assert.equal(session.spans.length, 3);
    assert.ok(Math.abs(sumSpans(session.spans) / 1000 - session.seconds) <= 0.5);

    // Pre-Stage B in-flight record without spans (clock is after crash at 16:05)
    now = ts(2026, 12, 10, 16, 5, 0);
    localStorage.setItem('bn.timer.v1', JSON.stringify({
      id: 'legacy-live', bookId: 'b1', planned: 600, accMs: 120_000,
      runningSince: ts(2026, 12, 10, 16, 0, 0),
      lastBeat: ts(2026, 12, 10, 16, 3, 0),
      startedAt: ts(2026, 12, 10, 15, 58, 0),
    }));
    const legSnap = timer.recover();
    assert.equal(legSnap.pauseReason, 'recovered');
    const legDone = await timer.finish();
    assert.deepEqual(legDone.session.spans, [[ts(2026, 12, 10, 16, 0, 0), ts(2026, 12, 10, 16, 3, 0)]]);
  } finally {
    timer.discard();
    Date.now = realNow;
  }
});

test('timer.js completion cap clamps final span to plannedSeconds', async () => {
  localStorage.clear();
  store.S.sessions.clear();
  const realNow = Date.now;
  let now = ts(2026, 12, 10, 17, 0, 0);
  Date.now = () => now;
  let off = () => {};
  try {
    const endedPromise = new Promise((resolve) => {
      off = timer.timerBus.on('ended', ({ session }) => resolve(session));
    });
    timer.start({ minutes: 1, bookId: 'b1' }); // 60s planned
    now += 45_000;
    timer.pause('user');
    now += 10_000;
    timer.resume();
    now += 20_000; // overshoot by 5s -> rawMs = 65s, planned = 60s (tick fires within 250ms)
    const ended = await endedPromise;
    assert.equal(ended.seconds, 60);
    assert.equal(ended.completed, true);
    assert.equal(sumSpans(ended.spans), 60_000);
  } finally {
    off();
    timer.discard();
    Date.now = realNow;
  }
});

test('study.js StudyTracker tracks exact active spans across idle, background, resume, and snapshot', () => {
  let now = ts(2026, 12, 10, 9, 0, 0);
  const st = new StudyTracker({ id: 'st-1', bookId: 'b1', totalPages: 50, startPage: 1, now: () => now, cfg: { IDLE_SECONDS: 180 } });

  // Active 120s on page 1, then page turn at +120s, then no interaction for 300s (hits idle at +300s total)
  now += 120_000;
  st.pageChanged(2);
  const midSnap = st.snapshot();
  assert.ok(Math.abs(sumSpans(midSnap.spans) / 1000 - midSnap.activeSeconds) <= 0.1);

  now += 250_000; // 180s idle window from last interaction (at +120s -> idle pause at +300s)
  assert.equal(st.tick(), 'paused');
  assert.equal(st.pauseReason, 'idle');

  // Interaction resumes at +370s, read 60s, background pause at +430s
  st.interaction();
  now += 60_000;
  st.pause('background');
  now += 600_000; // 10 min backgrounded (ignored)
  st.resume();
  // Immediate snapshot right after resume() before any tick must not emit empty/negative span
  const afterResume = st.snapshot();
  assert.ok(Math.abs(sumSpans(afterResume.spans) / 1000 - afterResume.activeSeconds) <= 0.1);

  now += 90_000;
  const rec = st.end('completed', 'finished');
  assert.equal(rec.activeSeconds, 450); // 120 + 180 + 60 + 90
  assert.deepEqual(rec.spans, [
    [ts(2026, 12, 10, 9, 0, 0), ts(2026, 12, 10, 9, 5, 0)],
    [ts(2026, 12, 10, 9, 6, 10), ts(2026, 12, 10, 9, 7, 10)],
    [ts(2026, 12, 10, 9, 17, 10), ts(2026, 12, 10, 9, 18, 40)],
  ]);
  assert.ok(Math.abs(sumSpans(rec.spans) / 1000 - rec.activeSeconds) <= 0.1);
});

test('store.js recoverStudySessions closes active crashed sessions and clamps spans cleanly', async () => {
  localStorage.clear();
  store.S.studySessions.clear();
  store.setLiveStudy(null);

  const startedAt = ts(2026, 12, 10, 11, 0, 0);
  const lastActiveAt = ts(2026, 12, 10, 11, 10, 0);
  store.mirrorStudy({
    id: 'crash-study',
    bookId: 'b1',
    status: 'active',
    startedAt,
    lastActiveAt,
    activeSeconds: 600,
    pages: { '1': 600 },
    countedPages: [1],
    spans: [[startedAt, lastActiveAt + 5000]], // slightly past lastActiveAt should clamp
    updatedAt: lastActiveAt,
  });

  await store.recoverStudySessions();
  const rec = store.S.studySessions.get('crash-study');
  assert.equal(rec.status, 'unfinished');
  assert.equal(rec.endReason, 'recovered');
  assert.equal(rec.endedAt, lastActiveAt);
  assert.deepEqual(rec.spans, [[startedAt, lastActiveAt]]);
});

test('stats.js readingActivity handles paused timer + PDF without undercounting', () => {
  const timerSess = {
    id: 't1', bookId: 'b1', date: '2026-12-10',
    startedAt: ts(2026, 12, 10, 10, 0), endedAt: ts(2026, 12, 10, 16, 10),
    seconds: 900,
    spans: [
      [ts(2026, 12, 10, 10, 0), ts(2026, 12, 10, 10, 5)],
      [ts(2026, 12, 10, 16, 0), ts(2026, 12, 10, 16, 10)],
    ],
  };
  const pdfSess = {
    id: 'st1', bookId: 'b1', status: 'completed',
    startedAt: ts(2026, 12, 10, 14, 0), endedAt: ts(2026, 12, 10, 14, 20),
    activeSeconds: 1200,
    spans: [[ts(2026, 12, 10, 14, 0), ts(2026, 12, 10, 14, 20)]],
  };
  const act = stats.readingActivity([timerSess], [pdfSess]);
  assert.equal(act.totalSeconds, 2100);
  assert.equal(act.byDay.get('2026-12-10'), 2100);
  assert.equal(act.sessionCount, 2);
});

test('stats.js readingActivity prevents double-deduction across multiple PDFs and overlapping PDF tabs', () => {
  const timerSess = {
    id: 't1', bookId: 'b1', date: '2026-12-10',
    startedAt: ts(2026, 12, 10, 14, 0), endedAt: ts(2026, 12, 10, 14, 30),
    seconds: 1800,
    spans: [[ts(2026, 12, 10, 14, 0), ts(2026, 12, 10, 14, 30)]],
  };
  const st1 = {
    id: 'st1', bookId: 'b1', status: 'completed',
    startedAt: ts(2026, 12, 10, 14, 0), endedAt: ts(2026, 12, 10, 14, 10),
    activeSeconds: 600,
    spans: [[ts(2026, 12, 10, 14, 0), ts(2026, 12, 10, 14, 10)]],
  };
  const st2 = {
    id: 'st2', bookId: 'b1', status: 'completed',
    startedAt: ts(2026, 12, 10, 14, 15), endedAt: ts(2026, 12, 10, 14, 40),
    activeSeconds: 1500,
    spans: [[ts(2026, 12, 10, 14, 15), ts(2026, 12, 10, 14, 40)]],
  };
  // Extra simultaneous PDF tab overlapping st2 [14:30, 14:40]
  const st3 = {
    id: 'st3', bookId: 'b2', status: 'unfinished',
    startedAt: ts(2026, 12, 10, 14, 30), endedAt: ts(2026, 12, 10, 14, 40),
    activeSeconds: 600,
    spans: [[ts(2026, 12, 10, 14, 30), ts(2026, 12, 10, 14, 40)]],
  };
  const act = stats.readingActivity([timerSess], [st1, st2, st3]);
  assert.equal(act.totalSeconds, 2400); // 30m timer + 10m extra (counted once)
});

test('stats.js separates user-level deduplication from per-book attribution across different books', () => {
  const timerNull = {
    id: 't1', bookId: null, date: '2026-12-10',
    startedAt: ts(2026, 12, 10, 14, 0), endedAt: ts(2026, 12, 10, 14, 20),
    seconds: 1200,
    spans: [[ts(2026, 12, 10, 14, 0), ts(2026, 12, 10, 14, 20)]],
  };
  const pdfBookB = {
    id: 'st1', bookId: 'bookB', status: 'completed',
    startedAt: ts(2026, 12, 10, 14, 0), endedAt: ts(2026, 12, 10, 14, 20),
    activeSeconds: 1200,
    spans: [[ts(2026, 12, 10, 14, 0), ts(2026, 12, 10, 14, 20)]],
  };

  const userLevel = stats.readingActivity([timerNull], [pdfBookB]);
  const bookBLevel = stats.readingActivity([timerNull], [pdfBookB], { bookId: 'bookB' });
  assert.equal(userLevel.totalSeconds, 1200);
  assert.equal(bookBLevel.totalSeconds, 1200);
});

test('stats.js splits midnight-crossing sessions accurately and preserves Day 1 streak', () => {
  const timerNight = {
    id: 't1', bookId: 'b1', date: '2026-12-11',
    startedAt: ts(2026, 12, 10, 23, 45), endedAt: ts(2026, 12, 11, 0, 15),
    seconds: 1800,
    spans: [[ts(2026, 12, 10, 23, 45), ts(2026, 12, 11, 0, 15)]],
  };
  const pdfBeforeMidnight = {
    id: 'st1', bookId: 'b1', status: 'completed',
    startedAt: ts(2026, 12, 10, 23, 45), endedAt: ts(2026, 12, 10, 23, 58),
    activeSeconds: 780,
    spans: [[ts(2026, 12, 10, 23, 45), ts(2026, 12, 10, 23, 58)]],
  };

  const act = stats.readingActivity([timerNight], [pdfBeforeMidnight]);
  assert.equal(act.byDay.get('2026-12-10'), 900);
  assert.equal(act.byDay.get('2026-12-11'), 900);
  assert.equal(act.totalSeconds, 1800);
  assert.equal(act.sessionCount, 1);
  assert.equal(act.longestSeconds, 1800);
  assert.equal(stats.streaks(act.byDay, '2026-12-11').current, 2);
});

test('stats.js handles ambiguous legacy timer overlapping exact study spans without double-counting or double-deduction', () => {
  // Pre-Stage B paused timer: 15m (900s) active inside a 6h10m window
  const legacyPausedTimer = {
    id: 'leg-t', bookId: 'bookA', date: '2026-12-10',
    startedAt: ts(2026, 12, 10, 10, 0), endedAt: ts(2026, 12, 10, 16, 10),
    seconds: 900, // no spans -> ambiguous legacy timer
  };
  // Exact Stage B PDF on matching bookA (with idle gap ignored in spans)
  const exactBookA = {
    id: 'stA', bookId: 'bookA', status: 'completed',
    startedAt: ts(2026, 12, 10, 11, 0), endedAt: ts(2026, 12, 10, 12, 0),
    activeSeconds: 900,
    spans: [[ts(2026, 12, 10, 11, 0), ts(2026, 12, 10, 11, 15)]],
  };
  // Exact Stage B PDF on different bookB
  const exactBookB = {
    id: 'stB', bookId: 'bookB', status: 'completed',
    startedAt: ts(2026, 12, 10, 14, 0), endedAt: ts(2026, 12, 10, 14, 20),
    activeSeconds: 1200,
    spans: [[ts(2026, 12, 10, 14, 0), ts(2026, 12, 10, 14, 20)]],
  };

  const act = stats.readingActivity([legacyPausedTimer], [exactBookA, exactBookB]);
  // 900s credit matches bookA first and is exhausted, leaving bookB intact (1200s) -> total 2100s
  assert.equal(act.totalSeconds, 2100);
  assert.equal(act.entries.find((e) => e.originId === 'stA'), undefined);
  assert.equal(act.entries.find((e) => e.originId === 'stB')?.seconds, 1200);
});

test('stats.js respects 20s threshold and active/unfinished status rules', () => {
  const act = stats.readingActivity([], [
    { id: 'short-unfin', bookId: 'b1', status: 'unfinished', startedAt: ts(2026, 12, 10, 10, 0), endedAt: ts(2026, 12, 10, 10, 0, 19), activeSeconds: 19, spans: [[ts(2026, 12, 10, 10, 0), ts(2026, 12, 10, 10, 0, 19)]] },
    { id: 'live-active', bookId: 'b1', status: 'active', startedAt: ts(2026, 12, 10, 10, 1), endedAt: null, lastActiveAt: ts(2026, 12, 10, 10, 5), activeSeconds: 240, spans: [[ts(2026, 12, 10, 10, 1), ts(2026, 12, 10, 10, 5)]] },
    { id: 'valid-unfin', bookId: 'b1', status: 'unfinished', startedAt: ts(2026, 12, 10, 10, 10), endedAt: ts(2026, 12, 10, 10, 10, 20), activeSeconds: 20, spans: [[ts(2026, 12, 10, 10, 10), ts(2026, 12, 10, 10, 10, 20)]] },
  ]);
  assert.equal(act.totalSeconds, 20);
  assert.equal(act.sessionCount, 1);
});

test('stats.js keeps legacy backup records without spans working cleanly', () => {
  const continuousLegacyTimer = {
    id: 'ct1', bookId: 'b1', date: '2026-12-09',
    startedAt: ts(2026, 12, 9, 18, 0), endedAt: ts(2026, 12, 9, 18, 10),
    seconds: 600,
  };
  const continuousLegacyStudy = {
    id: 'cs1', bookId: 'b1', status: 'completed',
    startedAt: ts(2026, 12, 9, 18, 0), endedAt: ts(2026, 12, 9, 18, 15),
    activeSeconds: 900,
  };
  const act = stats.readingActivity([continuousLegacyTimer], [continuousLegacyStudy]);
  assert.equal(act.totalSeconds, 900); // 600s timer + 300s extra PDF
  assert.equal(act.byDay.get('2026-12-09'), 900);
});

test('stats.js ambiguous legacy timer crossing midnight prioritizes its own date on exact spans', () => {
  const legacyNightTimer = {
    id: 'leg-night', bookId: 'b1', date: '2026-12-11',
    startedAt: ts(2026, 12, 10, 23, 30), endedAt: ts(2026, 12, 11, 0, 30),
    seconds: 600, // 10m inside 1h window -> ambiguous legacy timer on 2026-12-11
  };
  const exactCrossMidnightPdf = {
    id: 'st-night', bookId: 'b1', status: 'completed',
    startedAt: ts(2026, 12, 10, 23, 50), endedAt: ts(2026, 12, 11, 0, 10),
    activeSeconds: 1200,
    spans: [[ts(2026, 12, 10, 23, 50), ts(2026, 12, 11, 0, 10)]], // 600s on Dec 10, 600s on Dec 11
  };
  const act = stats.readingActivity([legacyNightTimer], [exactCrossMidnightPdf]);
  // Deducts 600s from 2026-12-11 first, leaving 600s on 2026-12-10 and total 1200s
  assert.equal(act.byDay.get('2026-12-10'), 600);
  assert.equal(act.byDay.get('2026-12-11'), 600);
  assert.equal(act.totalSeconds, 1200);
});

test('stats.js emitDaySlices preserves rounded total for 1,200ms span crossing midnight (600ms each day)', () => {
  const s = {
    id: 'midnight-1200ms', bookId: 'b1', date: '2026-12-11',
    startedAt: ts(2026, 12, 10, 23, 59, 59, 400),
    endedAt: ts(2026, 12, 11, 0, 0, 0, 600),
    seconds: 1,
    spans: [[ts(2026, 12, 10, 23, 59, 59, 400), ts(2026, 12, 11, 0, 0, 0, 600)]],
  };
  const act = stats.readingActivity([s], []);
  assert.equal(act.totalSeconds, 1);
  const sumByDay = (act.byDay.get('2026-12-10') || 0) + (act.byDay.get('2026-12-11') || 0);
  assert.equal(sumByDay, 1);
  assert.ok(act.entries.every((e) => e.date === '2026-12-10' || e.date === '2026-12-11'));
});
