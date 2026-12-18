/* BookNest — statistics. Pure functions over real data. No DOM, no storage, no invention:
   when there is not enough data an estimate is `null`, never a made-up number. */

import { dayKey, addDays, daysBetween, parseKey, startOfWeekKey, clamp } from './util.js';
import { StudyTracker, pageRanges } from './study.js';

/** A day counts as a "reading day" once at least a minute of reading is recorded. */
export const READING_DAY_SECONDS = 60;
/** Unfinished or completed PDF study sessions must reach at least 20s active time to count in statistics. */
export const STUDY_MIN_SECONDS = 20;

const LEGACY_CONTINUOUS_TOLERANCE_SEC = 15;

export function mergeIntervals(intervals) {
  if (!Array.isArray(intervals) || !intervals.length) return [];
  const clean = [];
  for (const it of intervals) {
    if (!Array.isArray(it) || it.length < 2) continue;
    const a = Number(it[0]), b = Number(it[1]);
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) clean.push([a, b]);
  }
  if (!clean.length) return [];
  clean.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [clean[0]];
  for (let i = 1; i < clean.length; i++) {
    const cur = clean[i];
    const prev = out[out.length - 1];
    if (cur[0] <= prev[1]) prev[1] = Math.max(prev[1], cur[1]);
    else out.push(cur);
  }
  return out;
}

export function subtractIntervals(subject, mask) {
  const sub = mergeIntervals(subject);
  const m = mergeIntervals(mask);
  if (!sub.length || !m.length) return sub;
  const out = [];
  let j = 0;
  for (const [s0, s1] of sub) {
    let cur = s0;
    while (j < m.length && m[j][1] <= cur) j++;
    let k = j;
    while (k < m.length && m[k][0] < s1) {
      if (m[k][0] > cur) out.push([cur, Math.min(s1, m[k][0])]);
      cur = Math.max(cur, m[k][1]);
      if (cur >= s1) break;
      k++;
    }
    if (cur < s1) out.push([cur, s1]);
  }
  return out;
}

export function intersectIntervals(a, b) {
  const A = mergeIntervals(a);
  const B = mergeIntervals(b);
  const out = [];
  let i = 0, j = 0;
  while (i < A.length && j < B.length) {
    const lo = Math.max(A[i][0], B[j][0]);
    const hi = Math.min(A[i][1], B[j][1]);
    if (lo < hi) out.push([lo, hi]);
    if (A[i][1] < B[j][1]) i++; else j++;
  }
  return out;
}

export function splitIntervalsByDay(intervals) {
  const merged = mergeIntervals(intervals);
  const out = [];
  for (const [s0, s1] of merged) {
    let cur = s0;
    while (cur < s1) {
      const d = new Date(cur);
      const nextMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      const end = nextMidnight > cur ? Math.min(s1, nextMidnight) : s1;
      out.push({ date: dayKey(d), start: cur, end, ms: end - cur });
      cur = end;
    }
  }
  return out;
}

const sumIntervalMs = (intervals) => intervals.reduce((acc, [a, b]) => acc + (b - a), 0);

function clampIntervalsDuration(intervals, maxMs) {
  if (maxMs <= 0) return [];
  const merged = mergeIntervals(intervals);
  const total = sumIntervalMs(merged);
  if (total <= maxMs) return merged;
  const out = [];
  let left = maxMs;
  for (const [a, b] of merged) {
    if (left <= 0) break;
    const len = b - a;
    if (len <= left) { out.push([a, b]); left -= len; }
    else { out.push([a, a + left]); left = 0; }
  }
  return out;
}

function emitDaySlices(target, { id, source, bookId, intervals }) {
  const segs = splitIntervalsByDay(intervals);
  const byDate = new Map();
  let totalMs = 0;
  for (const seg of segs) {
    totalMs += seg.ms;
    const prev = byDate.get(seg.date);
    if (prev) {
      prev.ms += seg.ms;
      prev.startedAt = Math.min(prev.startedAt, seg.start);
      prev.endedAt = Math.max(prev.endedAt, seg.end);
    } else {
      byDate.set(seg.date, { date: seg.date, ms: seg.ms, startedAt: seg.start, endedAt: seg.end });
    }
  }
  const totalSec = Math.round(totalMs / 1000);
  if (totalSec <= 0) return;

  const groups = Array.from(byDate.values()).map((g) => {
    const exact = g.ms / 1000;
    const sec = Math.floor(exact);
    return { ...g, sec, rem: exact - sec };
  });
  let left = totalSec - groups.reduce((acc, g) => acc + g.sec, 0);
  if (left > 0) {
    const ranked = [...groups].sort((a, b) => (b.rem - a.rem) || (b.ms - a.ms) || (b.endedAt - a.endedAt));
    for (let i = 0; i < ranked.length && left > 0; i++, left--) ranked[i].sec += 1;
  }

  for (const g of groups) {
    if (g.sec > 0) {
      target.push({
        id: `${id}:${g.date}`, originId: id, source, bookId: bookId ?? null,
        date: g.date, startedAt: g.startedAt, endedAt: g.endedAt, seconds: g.sec,
      });
    }
  }
}

/** Combine timer `sessions` and PDF `studySessions` without double-counting overlapping time.
    Pass `{ bookId }` to compute deduplicated reading time attributed to a single book. */
export function readingActivity(sessions = [], studySessions = [], { bookId = undefined } = {}) {
  const hasBookFilter = bookId !== undefined;
  const filt = (arr) => (hasBookFilter ? arr.filter((x) => (x?.bookId ?? null) === (bookId ?? null)) : arr);

  const entries = [];
  const exactTimerSpans = [];
  const ambTimers = [];

  for (const s of filt(sessions)) {
    if (!s || (s.seconds || 0) <= 0) continue;
    const recMs = Math.max(0, Math.round((s.seconds || 0) * 1000));
    const hasSpans = Array.isArray(s.spans) && s.spans.length > 0;
    const hasWindow = Number.isFinite(s.startedAt) && Number.isFinite(s.endedAt) && s.endedAt > s.startedAt;
    const isContinuousLegacy = !hasSpans && hasWindow
      && Math.round((s.endedAt - s.startedAt) / 1000) <= Math.round(s.seconds || 0) + LEGACY_CONTINUOUS_TOLERANCE_SEC;

    if (hasSpans || isContinuousLegacy) {
      const spans = clampIntervalsDuration(hasSpans ? s.spans : [[s.startedAt, s.endedAt]], hasSpans ? recMs + 500 : recMs);
      if (spans.length) {
        exactTimerSpans.push(...spans);
        emitDaySlices(entries, { id: s.id, source: 'timer', bookId: s.bookId ?? null, intervals: spans });
        continue;
      }
    }
    const end = s.endedAt || s.startedAt || 0;
    const start = s.startedAt || end;
    const date = s.date || dayKey(end);
    ambTimers.push({
      id: s.id, bookId: s.bookId ?? null, date, start, end, endedAt: end,
      creditMs: recMs, seconds: Math.round(recMs / 1000),
    });
    entries.push({
      id: `${s.id}:${date}`, originId: s.id, source: 'timer', bookId: s.bookId ?? null,
      date, startedAt: start, endedAt: end, seconds: Math.round(recMs / 1000),
    });
  }

  let exactMask = mergeIntervals(exactTimerSpans);

  const validStudy = filt(studySessions)
    .filter((st) => st && (st.status === 'completed' || st.status === 'unfinished') && Math.round(st.activeSeconds || 0) >= STUDY_MIN_SECONDS)
    .sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));

  const studyItems = [];
  for (const st of validStudy) {
    const stEnd = Math.max(st.startedAt || 0, st.endedAt || st.lastActiveAt || st.startedAt || 0);
    const stStart = Math.min(st.startedAt || stEnd, stEnd);
    const recMs = Math.max(0, Math.round((st.activeSeconds || 0) * 1000));
    const hasSpans = Array.isArray(st.spans) && st.spans.length > 0;
    const hasWindow = stEnd > stStart;
    const isContinuousLegacy = !hasSpans && hasWindow
      && Math.round((stEnd - stStart) / 1000) <= Math.round(st.activeSeconds || 0) + LEGACY_CONTINUOUS_TOLERANCE_SEC;

    if (hasSpans || isContinuousLegacy) {
      const spans = clampIntervalsDuration(hasSpans ? st.spans : [[stStart, stEnd]], hasSpans ? recMs + 100 : recMs);
      const remaining = subtractIntervals(spans, exactMask);
      exactMask = mergeIntervals([...exactMask, ...remaining]);
      studyItems.push({
        kind: 'exact', id: st.id, bookId: st.bookId ?? null,
        remainingSpans: remaining, start: stStart, end: stEnd,
      });
    } else {
      const overlapExactMs = stEnd > stStart ? sumIntervalMs(intersectIntervals([[stStart, stEnd]], exactMask)) : 0;
      studyItems.push({
        kind: 'ambiguous', id: st.id, bookId: st.bookId ?? null,
        date: dayKey(stEnd), start: stStart, end: stEnd,
        needMs: Math.max(0, recMs - overlapExactMs),
      });
    }
  }

  for (const t of ambTimers) {
    if (t.creditMs <= 0 || t.end <= t.start) continue;
    const passes = [
      studyItems.filter((st) => st.bookId === t.bookId),
      studyItems.filter((st) => st.bookId !== t.bookId),
    ];
    for (const list of passes) {
      for (const st of list) {
        if (t.creditMs <= 0) break;
        if (st.kind === 'exact') {
          if (!st.remainingSpans.length) continue;
          const overlap = intersectIntervals(st.remainingSpans, [[t.start, t.end]]);
          if (!overlap.length) continue;
          const segs = splitIntervalsByDay(overlap);
          segs.sort((a, b) => (a.date === t.date ? -1 : b.date === t.date ? 1 : a.start - b.start));
          const toRemove = [];
          for (const seg of segs) {
            if (t.creditMs <= 0) break;
            const take = Math.min(seg.ms, t.creditMs);
            if (take > 0) {
              toRemove.push([seg.start, seg.start + take]);
              t.creditMs -= take;
            }
          }
          if (toRemove.length) st.remainingSpans = subtractIntervals(st.remainingSpans, toRemove);
        } else if (st.needMs > 0 && st.end > st.start) {
          const wallOverlap = Math.max(0, Math.min(st.end, t.end) - Math.max(st.start, t.start));
          const deduct = Math.min(st.needMs, wallOverlap, t.creditMs);
          if (deduct > 0) {
            st.needMs -= deduct;
            t.creditMs -= deduct;
          }
        }
      }
    }
  }

  for (const st of studyItems) {
    if (st.kind === 'exact') {
      if (st.remainingSpans.length) {
        emitDaySlices(entries, { id: st.id, source: 'study', bookId: st.bookId, intervals: st.remainingSpans });
      }
    } else {
      const sec = Math.round(st.needMs / 1000);
      if (sec > 0) {
        entries.push({
          id: `${st.id}:${st.date}`, originId: st.id, source: 'study', bookId: st.bookId,
          date: st.date, startedAt: st.start, endedAt: st.end, seconds: sec,
        });
      }
    }
  }

  const byDay = secondsByDay(entries);
  const total = totalSeconds(entries);
  const byOrigin = new Map();
  for (const e of entries) {
    const key = `${e.source}:${e.originId}`;
    byOrigin.set(key, (byOrigin.get(key) || 0) + e.seconds);
  }
  let sessionCount = 0, longestSeconds = 0;
  for (const sec of byOrigin.values()) {
    if (sec > 0) { sessionCount++; if (sec > longestSeconds) longestSeconds = sec; }
  }
  return { entries, byDay, totalSeconds: total, sessionCount, longestSeconds };
}

export function secondsByDay(sessions) {
  const m = new Map();
  for (const s of sessions) m.set(s.date, (m.get(s.date) || 0) + (s.seconds || 0));
  return m;
}
export const totalSeconds = (sessions) => sessions.reduce((a, s) => a + (s.seconds || 0), 0);
const isReadingDay = (byDay, key) => (byDay.get(key) || 0) >= READING_DAY_SECONDS;

/** Current and longest streak. The current streak stays alive until the end of today. */
export function streaks(byDay, today = dayKey()) {
  const days = Array.from(byDay.keys()).filter((k) => isReadingDay(byDay, k)).sort();
  let longest = 0, run = 0, prev = null;
  for (const k of days) {
    run = prev && daysBetween(prev, k) === 1 ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = k;
  }
  const doneToday = isReadingDay(byDay, today);
  let cursor = doneToday ? today : addDays(today, -1);
  let current = 0;
  while (isReadingDay(byDay, cursor)) { current++; cursor = addDays(cursor, -1); }
  return { current, longest, doneToday };
}

/** Monday–Sunday week containing `today`. */
export function currentWeek(byDay, today = dayKey()) {
  const start = startOfWeekKey(today, 1);
  return Array.from({ length: 7 }, (_, i) => {
    const key = addDays(start, i);
    return { key, seconds: byDay.get(key) || 0, isToday: key === today, isFuture: key > today, label: parseKey(key).toLocaleDateString(undefined, { weekday: 'narrow' }) };
  });
}

/** Days read in the last 7 and last 28 days (including today). */
export function consistency(byDay, today = dayKey()) {
  const count = (n) => { let c = 0; for (let i = 0; i < n; i++) if (isReadingDay(byDay, addDays(today, -i))) c++; return c; };
  return { last7: count(7), last28: count(28) };
}

/** Minutes per week for the last `weeks` weeks, oldest first. */
export function weeklySeries(byDay, today = dayKey(), weeks = 12) {
  const thisWeek = startOfWeekKey(today, 1);
  const out = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const start = addDays(thisWeek, -7 * w);
    let sec = 0;
    for (let i = 0; i < 7; i++) sec += byDay.get(addDays(start, i)) || 0;
    out.push({ start, seconds: sec });
  }
  return out;
}

/** Month grid (Monday-first). Each cell: {key, inMonth, seconds, isToday, isFuture}. */
export function monthGrid(byDay, year, month, today = dayKey()) {
  const first = new Date(year, month, 1);
  const firstKey = dayKey(first);
  const gridStart = startOfWeekKey(firstKey, 1);
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const key = addDays(gridStart, i);
    const d = parseKey(key);
    cells.push({ key, day: d.getDate(), inMonth: d.getMonth() === month, seconds: byDay.get(key) || 0, isToday: key === today, isFuture: key > today });
  }
  // Drop a trailing week that is entirely outside the month.
  while (cells.length > 35 && cells.slice(-7).every((c) => !c.inMonth)) cells.length -= 7;
  return cells;
}

export const booksCompleted = (books) => books.filter((b) => b.status === 'completed').length;

/** Pace for one book from real sessions that moved the progress marker forward. */
export function paceFor(sessions, bookId) {
  let dp = 0, secs = 0, n = 0;
  for (const s of sessions) {
    if (s.bookId !== bookId) continue;
    if (typeof s.progressStart !== 'number' || typeof s.progressEnd !== 'number') continue;
    const d = s.progressEnd - s.progressStart;
    if (d > 0 && d < 0.5 && s.seconds >= 60) { dp += d; secs += s.seconds; n++; }
  }
  if (n < 2 || secs < 300 || dp <= 0) return null;
  return { perMinute: dp / (secs / 60), sessions: n, seconds: secs };
}

/** Estimated finish date from real pace and a daily minutes budget; null when unknowable. */
export function estimateFinish(book, dailyMinutes, sessions, today = dayKey()) {
  if (!book || book.status === 'completed') return null;
  const pace = paceFor(sessions, book.id);
  if (!pace || !dailyMinutes) return null;
  const remaining = clamp(1 - (book.progress || 0), 0, 1);
  const minutesLeft = remaining / pace.perMinute;
  const days = Math.max(1, Math.ceil(minutesLeft / dailyMinutes));
  return { days, date: addDays(today, days - 1), minutesLeft: Math.round(minutesLeft), basedOnSessions: pace.sessions };
}

/** Where today's reading should reach, and a day-by-day schedule, for a plan with a finish-by date. */
export function planTarget(book, plan, sessions, today = dayKey(), activityEntries = null) {
  const total = book.totalPages > 0 ? book.totalPages : null;
  const todays = sessions.filter((s) => s.bookId === book.id && s.date === today && typeof s.progressStart === 'number').sort((a, b) => a.startedAt - b.startedAt);
  const startToday = todays.length ? Math.min(todays[0].progressStart, book.progress) : book.progress;
  const minutesSource = activityEntries || sessions;
  const minutesToday = Math.round(minutesSource.filter((s) => s.bookId === book.id && s.date === today).reduce((a, s) => a + s.seconds, 0) / 60);
  const out = { unit: total ? 'pages' : 'percent', total, minutesToday, dailyMinutes: plan.dailyMinutes, finishBy: plan.finishBy || null };
  if (!plan.finishBy) return out;
  const daysLeft = daysBetween(today, plan.finishBy) + 1;
  out.overdue = daysLeft < 1;
  const dl = Math.max(1, daysLeft);
  out.daysLeft = Math.max(0, daysLeft);
  const perDay = clamp(1 - startToday, 0, 1) / dl;
  out.perDay = perDay;
  out.perDayPages = total ? Math.max(1, Math.ceil(perDay * total)) : null;
  out.todayTarget = clamp(startToday + perDay, 0, 1);
  out.todayTargetPage = total ? Math.min(total, Math.max(1, Math.ceil(out.todayTarget * total))) : null;
  out.schedule = Array.from({ length: Math.min(7, dl) }, (_, i) => {
    const p = clamp(startToday + perDay * (i + 1), 0, 1);
    return { key: addDays(today, i), target: p, page: total ? Math.min(total, Math.max(1, Math.ceil(p * total))) : null };
  });
  out.hitToday = book.progress >= out.todayTarget - 1e-6;
  return out;
}

/** Seven most recent days for a plan: did the reader meet the minutes goal on each? */
export function planDays(sessions, bookId, dailyMinutes, today = dayKey()) {
  return Array.from({ length: 7 }, (_, i) => {
    const key = addDays(today, i - 6);
    const secs = sessions.filter((s) => s.bookId === bookId && s.date === key).reduce((a, s) => a + s.seconds, 0);
    return { key, seconds: secs, met: secs >= dailyMinutes * 60, some: secs > 0, isToday: key === today };
  });
}

/** Milestones are derived only from recorded data. */
export function milestones(sessions, books, today = dayKey()) {
  const done = [];
  const next = [];
  const sorted = [...sessions].sort((a, b) => a.endedAt - b.endedAt);
  if (sorted.length) done.push({ id: 'first', title: 'First reading session', at: sorted[0].endedAt });

  const hours = [1, 5, 10, 25, 50, 100];
  let acc = 0; const hitHours = new Map();
  for (const s of sorted) { acc += s.seconds || 0; for (const h of hours) if (!hitHours.has(h) && acc >= h * 3600) hitHours.set(h, s.endedAt); }
  for (const h of hours) if (hitHours.has(h)) done.push({ id: 'h' + h, title: `${h} ${h === 1 ? 'hour' : 'hours'} of reading`, at: hitHours.get(h) });
  const nextH = hours.find((h) => !hitHours.has(h));
  if (nextH) next.push({ id: 'h' + nextH, title: `${nextH} ${nextH === 1 ? 'hour' : 'hours'} of reading`, detail: `${Math.max(1, Math.ceil((nextH * 3600 - acc) / 60))} min to go` });

  const byDay = secondsByDay(sessions);
  const days = Array.from(byDay.keys()).filter((k) => isReadingDay(byDay, k)).sort();
  const targets = [3, 7, 14, 30, 60, 100];
  const hitStreak = new Map(); let run = 0, prev = null;
  for (const k of days) {
    run = prev && daysBetween(prev, k) === 1 ? run + 1 : 1; prev = k;
    for (const t of targets) if (run >= t && !hitStreak.has(t)) hitStreak.set(t, parseKey(k).getTime());
  }
  for (const t of targets) if (hitStreak.has(t)) done.push({ id: 's' + t, title: `${t}-day reading streak`, at: hitStreak.get(t) });
  const cur = streaks(byDay, today).current;
  const nextS = targets.find((t) => !hitStreak.has(t));
  if (nextS) next.push({ id: 's' + nextS, title: `${nextS}-day reading streak`, detail: cur > 0 ? `${nextS - cur} more ${nextS - cur === 1 ? 'day' : 'days'}` : 'Read today to begin' });

  const finished = books.filter((b) => b.status === 'completed' && b.completedAt).sort((a, b) => a.completedAt - b.completedAt);
  const counts = [1, 3, 5, 10, 25];
  for (const c of counts) if (finished.length >= c) done.push({ id: 'b' + c, title: c === 1 ? 'First book finished' : `${c} books finished`, at: finished[c - 1].completedAt });
  const nextB = counts.find((c) => finished.length < c);
  if (nextB) next.push({ id: 'b' + nextB, title: nextB === 1 ? 'Finish your first book' : `${nextB} books finished`, detail: `${nextB - finished.length} to go` });

  done.sort((a, b) => b.at - a.at);
  return { done, next };
}

function studyPagesOf(st) {
  if (!st) return [];
  const raw = Array.isArray(st.countedPages) ? st.countedPages : StudyTracker.countedPages(st);
  return raw.map(Number).filter((p) => Number.isFinite(p) && p > 0);
}

/** Pages read across sessions and unique pages covered (deduplicated per book). */
export function pagesStats(studySessions = [], books = []) {
  let sessionPages = 0;
  const uniqueByBook = new Map();
  for (const st of studySessions) {
    if (!st) continue;
    const valid = st.status === 'completed' || (st.status === 'unfinished' && Math.round(st.activeSeconds || 0) >= STUDY_MIN_SECONDS);
    if (!valid) continue;
    const pages = studyPagesOf(st);
    if (!pages.length) continue;
    sessionPages += pages.length;
    const key = st.bookId || '_none';
    let set = uniqueByBook.get(key);
    if (!set) { set = new Set(); uniqueByBook.set(key, set); }
    for (const p of pages) set.add(p);
  }
  let uniqueStudyPages = 0;
  for (const set of uniqueByBook.values()) uniqueStudyPages += set.size;

  let manualPages = 0;
  for (const b of books) {
    if (!b || b.removedAt || b.format || !b.position?.page) continue;
    const p = Math.max(0, Math.round(Number(b.position.page) || 0));
    if (p > 0) manualPages += b.totalPages > 0 ? Math.min(b.totalPages, p) : p;
  }
  return {
    sessionPages,
    uniqueStudyPages,
    manualPages,
    pagesRead: sessionPages + manualPages,
    uniquePages: uniqueStudyPages + manualPages,
  };
}

/** Complete learning summary for Insights, strictly derived from real saved records. */
export function learningSummary({
  sessions = [], studySessions = [], books = [], recalls = [], notes = [], highlights = [], cards = [], voiceNotes = [], today = dayKey(),
} = {}) {
  const activity = readingActivity(sessions, studySessions);
  const pages = pagesStats(studySessions, books);
  const st = streaks(activity.byDay, today);
  const cons = consistency(activity.byDay, today);

  const completedTimerSessions = sessions.filter((s) => s && s.completed).length;
  const completedStudySessions = studySessions.filter((s) => s && s.status === 'completed').length;
  const completedSessions = completedTimerSessions + completedStudySessions;
  const unfinishedStudySessions = studySessions.filter((s) => s && s.status === 'unfinished' && Math.round(s.activeSeconds || 0) >= STUDY_MIN_SECONDS).length;

  const writtenRecalls = recalls.filter((r) => r && typeof r.text === 'string' && r.text.trim().length > 0).length;
  const understoodCount = recalls.filter((r) => r && r.understood).length;
  const understoodPct = recalls.length ? Math.round((understoodCount / recalls.length) * 100) : null;

  const voiceCount = voiceNotes.length;
  const voiceSeconds = voiceNotes.reduce((a, v) => a + Math.max(0, Number(v?.durationSec) || 0), 0);

  const reflectionsCount = notes.filter((n) => n && (n.kind === 'reflection' || n.kind === 'lesson')).length;
  const notesCount = notes.length;
  const highlightsCount = highlights.length;

  const cardsTotal = cards.length;
  const cardsDue = cards.filter((c) => c && (!c.dueOn || c.dueOn <= today)).length;
  const cardsReviewed = cards.reduce((a, c) => a + Math.max(0, Number(c?.reviews) || 0), 0);
  const cardsMastered = cards.filter((c) => c && (c.box || 1) >= 3).length;

  const finishedBooks = booksCompleted(books);
  const hasAnyActivity = activity.sessionCount > 0 || finishedBooks > 0 || writtenRecalls > 0 || voiceCount > 0 || notesCount > 0 || highlightsCount > 0 || cardsTotal > 0;

  return {
    activity,
    pages,
    totalSeconds: activity.totalSeconds,
    sessionCount: activity.sessionCount,
    longestSeconds: activity.longestSeconds,
    completedTimerSessions,
    completedStudySessions,
    completedSessions,
    unfinishedStudySessions,
    streaks: st,
    consistency: cons,
    finishedBooks,
    writtenRecalls,
    understoodCount,
    understoodPct,
    voiceCount,
    voiceSeconds,
    reflectionsCount,
    notesCount,
    highlightsCount,
    cardsTotal,
    cardsDue,
    cardsReviewed,
    cardsMastered,
    hasAnyActivity,
  };
}

/** Welcoming return context for Home: inactivity detection, last position, latest reflection, and a due question. */
export function returnContext({
  book = null, sessions = [], studySessions = [], recalls = [], notes = [], voiceNotes = [], cards = [], today = dayKey(),
} = {}) {
  const activity = readingActivity(sessions, studySessions);
  const activeDates = Array.from(activity.byDay.entries())
    .filter(([, sec]) => sec > 0)
    .map(([d]) => d)
    .sort();
  let lastActiveDate = activeDates.length ? activeDates[activeDates.length - 1] : null;
  if (!lastActiveDate && book?.lastOpenedAt) lastActiveDate = dayKey(book.lastOpenedAt);
  const inactivityDays = lastActiveDate ? Math.max(0, daysBetween(lastActiveDate, today)) : 0;
  const isReturning = inactivityDays >= 3 && (activity.sessionCount > 0 || Boolean(book?.lastOpenedAt));

  let lastStudyPages = null;
  if (book?.id) {
    const recentStudy = studySessions
      .filter((st) => st && st.bookId === book.id && (st.status === 'completed' || st.status === 'unfinished') && studyPagesOf(st).length > 0)
      .sort((a, b) => (b.endedAt || b.startedAt || 0) - (a.endedAt || a.startedAt || 0))[0];
    if (recentStudy) {
      const pages = studyPagesOf(recentStudy);
      lastStudyPages = { pages, range: pageRanges(pages), at: recentStudy.endedAt || recentStudy.startedAt };
    }
  }

  const buildReflectionCandidates = (filterBookId) => {
    const out = [];
    for (const r of recalls) {
      if (!r || (filterBookId && r.bookId !== filterBookId)) continue;
      if (r.text && r.text.trim()) {
        out.push({ type: 'recall', id: r.id, bookId: r.bookId || null, text: r.text.trim(), understood: !!r.understood, at: r.updatedAt || r.createdAt || 0 });
      }
    }
    for (const n of notes) {
      if (!n || (filterBookId && n.bookId !== filterBookId)) continue;
      const body = (n.quote || n.body || n.title || '').trim();
      if (body) out.push({ type: 'note', kind: n.kind, id: n.id, bookId: n.bookId || null, text: body, at: n.updatedAt || n.createdAt || 0 });
    }
    for (const v of voiceNotes) {
      if (!v || (filterBookId && v.bookId !== filterBookId)) continue;
      out.push({ type: 'voice', id: v.id, voiceId: v.id, bookId: v.bookId || null, title: v.title || '', durationSec: v.durationSec || 0, audioMissing: !!v.audioMissing, at: v.updatedAt || v.createdAt || 0 });
    }
    out.sort((a, b) => b.at - a.at);
    return out;
  };

  let lastReflection = null;
  let reflectionForBook = false;
  if (book?.id) {
    const bookCands = buildReflectionCandidates(book.id);
    if (bookCands.length) { lastReflection = bookCands[0]; reflectionForBook = true; }
  }
  if (!lastReflection) {
    const anyCands = buildReflectionCandidates(null);
    if (anyCands.length) lastReflection = anyCands[0];
  }

  const due = cards
    .filter((c) => c && (!c.dueOn || c.dueOn <= today))
    .sort((a, b) => (a.dueOn || '').localeCompare(b.dueOn || '') || (a.createdAt || 0) - (b.createdAt || 0));
  const bookDue = book?.id ? due.find((c) => c.bookId === book.id) : null;
  const pickedCard = bookDue || due[0] || null;
  const dueCard = pickedCard ? { card: pickedCard, forCurrentBook: !!(book?.id && pickedCard.bookId === book.id), totalDue: due.length } : null;

  return {
    activity,
    lastActiveDate,
    inactivityDays,
    isReturning,
    lastStudyPages,
    lastReflection: lastReflection ? { ...lastReflection, forCurrentBook: reflectionForBook } : null,
    dueCard,
  };
}

