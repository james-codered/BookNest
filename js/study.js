/* BookNest — study-session tracking (PDF), pure logic.

   A "study session" records WHAT was read (which pages, for how long) so a later feature can ask questions
   about exactly that reading. It is deliberately separate from the timer/plan sessions in the `sessions` store:
   those drive streaks and the daily plan; these never touch them.

   This file has no DOM and no storage. It is driven by a controller (study-session.js) and takes the clock as
   a parameter, so it can be tested with a fake clock.

   Time rules
   - Time only accrues while the tracker is `active`: the page is visible AND the reader touched, turned a page,
     scrolled or pressed a key within the last IDLE_SECONDS.
   - Reading a page without touching the screen is normal, so the idle limit is generous. When it is reached the
     tracker pauses and the idle window itself (up to IDLE_SECONDS after the last touch) is still credited, never more.
   - Backgrounding the app (tab hidden, screen locked, app switched) pauses at once. Nothing accrues while paused.
   - Time is attributed to the page that was on screen. A page "counts" once it has MIN_PAGE_SECONDS of active
     time, so flicking through 40 pages to reach page 150 doesn't claim those 40 pages as read.
   - The user can remove counted pages and add back skimmed ones before saving; those choices are kept in
     `removed` / `added`, and the raw per-page seconds are never altered. */

export const STUDY = Object.freeze({
  MIN_PAGE_SECONDS: 4,       // active seconds on a page before it counts as read
  IDLE_SECONDS: 180,         // no interaction for this long → paused ("idle")
  TICK_SECONDS: 1,           // controller heartbeat
  CHECKPOINT_SECONDS: 15,    // how often an active session is written to the database
  TRIVIAL_SECONDS: 5,        // an unfinished session with less active time than this (and ≤1 page) is discarded
  MAX_TRAIL: 1000,           // cap on the page-visit trail
  SCHEMA: 1,
});

const round1 = (n) => Math.round(n * 10) / 10;

function pushSpan(spans, start, end) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
  const prev = spans[spans.length - 1];
  if (prev && start <= prev[1]) prev[1] = Math.max(prev[1], end);
  else spans.push([start, end]);
}

export class StudyTracker {
  /**
   * @param {{bookId:string, totalPages:number|null, startPage:number, now?:()=>number, id:string, cfg?:object}} o
   */
  constructor({ id, bookId, totalPages = null, startPage = 1, now = Date.now, cfg = {} }) {
    this.cfg = { ...STUDY, ...cfg };
    this.now = now;
    const t = now();
    this.session = {
      id, bookId, format: 'pdf', schema: this.cfg.SCHEMA,
      status: 'active', endReason: null,
      startedAt: t, endedAt: null, lastActiveAt: t,
      activeSeconds: 0, totalPages: totalPages || null, startPage, endPage: startPage,
      pages: {}, trail: [[startPage, t]], spans: [], removed: [], added: [],
      pauses: { idle: 0, background: 0 },
    };
    this.cur = startPage;
    this.state = 'active';          // 'active' | 'paused' | 'ended'
    this.pauseReason = null;        // 'idle' | 'background' | 'sheet'
    this.lastInteractionAt = t;
    this.mark = t;                  // time up to which active time has been accounted
    this._spanStart = t;
    this.dirty = true;
  }

  _closeSpan(endTs = this.session.lastActiveAt) {
    if (this._spanStart == null) return;
    const start = this._spanStart;
    this._spanStart = null;
    pushSpan(this.session.spans, start, endTs);
  }

  /* ---- time accounting ---- */
  _account(t = this.now()) {
    if (this.state !== 'active') return;
    const limit = this.lastInteractionAt + this.cfg.IDLE_SECONDS * 1000;
    const end = Math.min(t, limit);
    if (end > this.mark) {                       // negative or zero deltas (clock changes) are ignored
      const sec = (end - this.mark) / 1000;
      const k = String(this.cur);
      this.session.pages[k] = (this.session.pages[k] || 0) + sec;
      this.session.activeSeconds += sec;
      this.session.lastActiveAt = end;
      this.dirty = true;
    }
    this.mark = Math.max(this.mark, t);
    if (t >= limit) {
      this._closeSpan(this.session.lastActiveAt);
      this.state = 'paused'; this.pauseReason = 'idle'; this.session.pauses.idle++; this.dirty = true;
    }
  }

  /** Heartbeat. Applies the idle rule even if no other event arrives. */
  tick() { this._account(); return this.state; }

  /** The reader touched, scrolled, pressed a key or turned a page. */
  interaction() {
    if (this.state === 'ended') return;
    const t = this.now();
    this._account(t);
    if (this.state === 'paused' && this.pauseReason === 'idle') {
      this.state = 'active'; this.pauseReason = null; this.mark = t; this._spanStart = t; this.dirty = true;
    }
    if (this.state === 'active') this.lastInteractionAt = t;
  }

  /** A different page is now on screen. */
  pageChanged(page) {
    if (this.state === 'ended' || !Number.isFinite(page) || page === this.cur) return;
    this.interaction();                          // time so far belongs to the page being left
    this._account();
    this.cur = page; this.session.endPage = page;
    const tr = this.session.trail; tr.push([page, this.now()]);
    if (tr.length > this.cfg.MAX_TRAIL) tr.splice(0, tr.length - this.cfg.MAX_TRAIL);
    this.dirty = true;
  }

  pause(reason) {
    if (this.state !== 'active') { if (this.state === 'paused' && reason === 'background') this.pauseReason = 'background'; return; }
    this._account();
    if (this.state !== 'active') return;         // the idle rule just paused it
    this._closeSpan(this.session.lastActiveAt);
    this.state = 'paused'; this.pauseReason = reason;
    if (reason === 'background') this.session.pauses.background++;
    this.dirty = true;
  }

  /** Resume after backgrounding or a sheet. Idle pauses resume only on interaction. */
  resume() {
    if (this.state !== 'paused') return;
    const t = this.now();
    this.state = 'active'; this.pauseReason = null; this.mark = t; this.lastInteractionAt = t; this._spanStart = t; this.dirty = true;
  }

  /* ---- what counts ---- */
  isCounted(page) {
    const s = this.session; if (s.removed.includes(page)) return false;
    return (s.pages[String(page)] || 0) >= this.cfg.MIN_PAGE_SECONDS || s.added.includes(page);
  }
  /** Counted pages, ascending, with seconds. */
  counted() {
    const s = this.session;
    return Object.keys(s.pages).map(Number).concat(s.added.filter((p) => !(String(p) in s.pages)))
      .filter((p, i, a) => a.indexOf(p) === i).filter((p) => this.isCounted(p)).sort((a, b) => a - b)
      .map((p) => ({ page: p, seconds: round1(s.pages[String(p)] || 0) }));
  }
  /** Visited but below the dwell threshold (or removed by the user), ascending. */
  skipped() {
    const s = this.session;
    return Object.keys(s.pages).map(Number).filter((p) => !this.isCounted(p)).sort((a, b) => a - b)
      .map((p) => ({ page: p, seconds: round1(s.pages[String(p)] || 0), removed: s.removed.includes(p) }));
  }
  removePage(p) { const s = this.session; s.added = s.added.filter((x) => x !== p); if (!s.removed.includes(p)) s.removed.push(p); this.dirty = true; }
  addPage(p) { const s = this.session; s.removed = s.removed.filter((x) => x !== p); if (!(this.cfg.MIN_PAGE_SECONDS <= (s.pages[String(p)] || 0)) && !s.added.includes(p)) s.added.push(p); this.dirty = true; }

  /* ---- records ---- */
  /** A plain, serialisable copy with time accounted up to now. Safe to store. */
  snapshot() {
    this._account();
    const s = this.session;
    const pages = {}; for (const [k, v] of Object.entries(s.pages)) pages[k] = round1(v);
    const spans = s.spans.map((x) => [x[0], x[1]]);
    if (this.state === 'active' && this._spanStart != null && s.lastActiveAt > this._spanStart) {
      pushSpan(spans, this._spanStart, s.lastActiveAt);
    }
    return { ...s, pages, spans, activeSeconds: round1(s.activeSeconds),
      // The result of the rules above, stored with the record so later features never have to re-derive it:
      countedPages: this.counted().map((c) => c.page), minPageSeconds: this.cfg.MIN_PAGE_SECONDS,
      trail: s.trail.map((x) => [...x]), removed: [...s.removed], added: [...s.added], pauses: { ...s.pauses } };
  }
  /** True when ending now would leave nothing worth keeping. */
  isTrivial() {
    this._account();
    return this.session.activeSeconds < this.cfg.TRIVIAL_SECONDS && this.counted().length <= 1;
  }
  /** Stop for good. status: 'completed' (user finished) | 'unfinished' (left without finishing). */
  end(status, endReason) {
    this._account();
    this._closeSpan(this.session.lastActiveAt);
    this.state = 'ended'; this.pauseReason = null;
    const t = this.now();
    this.session.status = status; this.session.endReason = endReason;
    this.session.endedAt = status === 'completed' ? t : Math.max(this.session.lastActiveAt, this.session.startedAt);
    this.dirty = true;
    return this.snapshot();
  }
  /** Counted page numbers for a saved record (what later features read). Same answer as record.countedPages. */
  static countedPages(rec, minSeconds = rec.minPageSeconds ?? STUDY.MIN_PAGE_SECONDS) {
    const pages = rec.pages || {}, removed = new Set(rec.removed || []), added = new Set(rec.added || []);
    const all = new Set([...Object.keys(pages).map(Number), ...added]);
    return [...all].filter((p) => !removed.has(p) && ((pages[String(p)] || 0) >= minSeconds || added.has(p))).sort((a, b) => a - b);
  }
}

/** "5–9, 12, 20–21" from [5,6,7,8,9,12,20,21] */
export function pageRanges(pages) {
  const out = []; let i = 0;
  while (i < pages.length) { let j = i; while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++; out.push(j > i ? `${pages[i]}–${pages[j]}` : String(pages[i])); i = j + 1; }
  return out.join(', ');
}
