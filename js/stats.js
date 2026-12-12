/* BookNest — statistics. Pure functions over real data. No DOM, no storage, no invention:
   when there is not enough data an estimate is `null`, never a made-up number. */

import { dayKey, addDays, daysBetween, parseKey, startOfWeekKey, clamp } from './util.js';

/** A day counts as a "reading day" once at least a minute of reading is recorded. */
export const READING_DAY_SECONDS = 60;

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
export function planTarget(book, plan, sessions, today = dayKey()) {
  const total = book.totalPages > 0 ? book.totalPages : null;
  const todays = sessions.filter((s) => s.bookId === book.id && s.date === today && typeof s.progressStart === 'number').sort((a, b) => a.startedAt - b.startedAt);
  const startToday = todays.length ? Math.min(todays[0].progressStart, book.progress) : book.progress;
  const minutesToday = Math.round(sessions.filter((s) => s.bookId === book.id && s.date === today).reduce((a, s) => a + s.seconds, 0) / 60);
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
