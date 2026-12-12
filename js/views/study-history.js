/* Reading Sessions — the history of PDF study sessions, shown in the Journal ("Sessions" tab).
   Read-only: it reads the `studySessions` store and never writes to it. Active (in-progress) records are hidden;
   they only exist while the reader is open and are closed as "unfinished" at the next launch if the app was killed. */

import { html, raw, esc, $, setHTML, fmtDur, plural, dayKey, relDay } from '../util.js';
import { icon } from '../icons.js';
import * as store from '../store.js';
import { openSheet, emptyState } from '../ui.js';
import { StudyTracker, pageRanges } from '../study.js';

export const PAGE_SIZE = 50;

const num = (n) => (Number.isFinite(+n) ? +n : 0);
const timeOf = (ts) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dateTimeOf = (ts) => `${relDay(ts)}, ${timeOf(ts)}`;
const titleOf = (s) => store.bookTitle(s.bookId) || 'Unknown book';
const REASON = {
  left: 'You left the reader without pressing Finish, so the session was kept as it stood.',
  recovered: 'BookNest was closed before this session was finished (for example the browser was killed), so it was kept as it stood.',
};

/** Pages counted for a record. Newer records store the list; this also copes with a record that doesn't. */
export function countedOf(s) {
  const list = Array.isArray(s.countedPages) ? s.countedPages : StudyTracker.countedPages(s);
  return list.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
}

/** Finished and unfinished sessions, newest first. */
export function visibleSessions() {
  return store.list('studySessions')
    .filter((s) => s.status === 'completed' || s.status === 'unfinished')
    .sort((a, b) => num(b.startedAt) - num(a.startedAt));
}

const pagesText = (pages) => (pages.length ? `p. ${pageRanges(pages)} · ${plural(pages.length, 'page')}` : 'No pages counted');
const badge = (s) => (s.status === 'unfinished' ? html`<span class="sess__badge">Unfinished</span>` : '');

function row(s) {
  const pages = countedOf(s);
  return html`<li><button type="button" class="item sess" data-session="${s.id}" aria-label="${titleOf(s)}, ${s.status === 'unfinished' ? 'unfinished, ' : ''}${fmtDur(num(s.activeSeconds))}, ${pagesText(pages)}. Open details">
    <div class="grow"><p class="serif sess__title">${titleOf(s)}</p>
      <p class="small muted">${timeOf(s.startedAt)} · ${fmtDur(num(s.activeSeconds))}</p>
      <p class="small muted">${pagesText(pages)}</p></div>
    ${badge(s)}${raw(icon('chevron-right', 18))}</button></li>`;
}

/** The whole tab body. `state` = { filter: ''|'completed'|'unfinished', limit } */
export function renderSessionsTab(state) {
  const all = visibleSessions();
  if (!all.length) {
    return emptyState({ art: 'book', title: 'No reading sessions yet', text: 'Open a PDF and read. BookNest tracks the pages you visit. Tap Finish when you’re done and the session appears here.' });
  }
  const nDone = all.filter((s) => s.status === 'completed').length, nOpen = all.length - nDone;
  const list = state.filter ? all.filter((s) => s.status === state.filter) : all;
  const shown = list.slice(0, state.limit || PAGE_SIZE);
  const chips = [['', `All (${all.length})`], ['completed', `Finished (${nDone})`], ['unfinished', `Unfinished (${nOpen})`]];

  let lastDay = '', out = '';
  for (const s of shown) {
    const d = dayKey(new Date(s.startedAt));
    if (d !== lastDay) { out += (lastDay ? '</ul>' : '') + html`<div class="section-head sess__day"><span class="kicker">${relDay(s.startedAt)}</span></div><ul class="list">`.s; lastDay = d; }
    out += row(s).s;
  }
  if (out) out += '</ul>';

  return html`
    <div class="chips" role="group" aria-label="Filter sessions">${chips.map(([v, l]) => html`<button type="button" class="chip" data-sfilter="${v}" aria-pressed="${v === (state.filter || '')}">${l}</button>`)}</div>
    ${shown.length ? raw(out) : html`<p class="muted mt-5 center">${state.filter === 'unfinished' ? 'No unfinished sessions.' : 'No finished sessions yet.'}</p>`}
    ${list.length > shown.length ? html`<button type="button" class="btn btn--secondary btn--block mt-4" data-smore>Show ${Math.min(PAGE_SIZE, list.length - shown.length)} more</button>` : ''}`;
}

/* ---------- detail ---------- */
export function openSessionDetail(id) {
  const s = store.S.studySessions.get(id);
  if (!s) return null;
  const pages = countedOf(s);
  const raw_ = s.pages && typeof s.pages === 'object' ? s.pages : {};
  const sec = (p) => num(raw_[String(p)]);
  const removed = (s.removed || []).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const added = (s.added || []).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const set = new Set(pages), rem = new Set(removed);
  const quick = Object.keys(raw_).map(Number).filter((p) => !set.has(p) && !rem.has(p)).sort((a, b) => a - b);
  const book = store.bookById(s.bookId);
  const canOpen = !!(book && !book.removedAt && book.fileId);
  const elapsed = Math.max(0, num(s.endedAt) - num(s.startedAt));
  const p = s.pauses || {};

  const sheet = openSheet({
    title: 'Reading session', tall: true,
    body: html`<div class="sessd">
      <h3 class="serif sessd__book">${titleOf(s)}</h3>
      <p class="small muted">${dateTimeOf(s.startedAt)}${s.endedAt ? ` – ${timeOf(s.endedAt)}` : ''}</p>
      ${s.status === 'unfinished' ? html`<div class="notice notice--info mt-3">${raw(icon('info', 18))}<span><strong>Unfinished.</strong> ${REASON[s.endReason] || REASON.left}</span></div>` : ''}
      <div class="fin__stats mt-4">
        <div><span class="kicker">Active reading</span><strong class="num">${fmtDur(num(s.activeSeconds))}</strong></div>
        <div><span class="kicker">Pages counted</span><strong class="num">${pages.length}</strong>${pages.length ? html`<span class="small muted">p. ${pageRanges(pages)}</span>` : ''}</div>
      </div>
      <p class="small muted">Started on page ${num(s.startPage) || '–'} · ended on page ${num(s.endPage) || '–'}${s.totalPages ? ` of ${s.totalPages}` : ''}${elapsed > num(s.activeSeconds) + 30 ? ` · ${fmtDur(elapsed)} from start to finish` : ''}</p>

      <div class="section-head"><span class="kicker">Pages counted</span></div>
      ${pages.length ? html`<ul class="list">${pages.map((pg) => html`<li class="rowline sessd__row"><span class="serif">Page ${pg}</span><span class="small muted">${added.includes(pg) && sec(pg) < num(s.minPageSeconds ?? 4) ? 'added by you' : fmtDur(sec(pg))}</span></li>`)}</ul>`
        : html`<p class="muted small">No pages were counted in this session.</p>`}
      ${removed.length ? html`<div class="section-head"><span class="kicker">Removed by you</span></div><p class="small">${pageRanges(removed)}</p>` : ''}
      ${quick.length ? html`<div class="section-head"><span class="kicker">Passed over quickly</span></div><p class="small">${pageRanges(quick)}</p>` : ''}
      ${num(p.idle) || num(p.background) ? html`<div class="section-head"><span class="kicker">Pauses</span></div><p class="small muted">${plural(num(p.idle), 'pause')} for inactivity · ${plural(num(p.background), 'time')} you left the app</p>` : ''}
    </div>`,
    footer: html`<button type="button" class="btn btn--secondary" data-sheet-close>Close</button>${canOpen ? html`<a class="btn btn--primary" href="#/read/${s.bookId}">${raw(icon('book-open', 18))}Open book</a>` : ''}`,
  });
  return sheet;
}
