/* BookNest — study-session controller (PDF reader).

   Connects the pure StudyTracker (study.js) to the real world: browser events, a 1 s heartbeat, and safe saving.
   One controller lives for as long as a PDF reader screen is open. It can run several sessions in a row
   (after "Finish" the reader may start a new one).

   Saving is crash-safe:
   - every 15 s (and on each page change, debounced) the live session is written to IndexedDB;
   - on every page change, and the moment the app is hidden, it is also mirrored synchronously to localStorage;
   - all database writes go through ONE queue, so a late checkpoint can never overwrite the final record;
   - leaving the reader without pressing Finish saves the session as 'unfinished' (kept), unless it is trivial. */

import * as store from './store.js';
import { StudyTracker, STUDY } from './study.js';
import { uid, debounce } from './util.js';

export function createStudySession({ bookId, getTotalPages = () => null, onState = () => {}, now = Date.now, cfg = {} }) {
  const C = { ...STUDY, ...cfg };
  let tracker = null, beat = 0, lastShown = '', disposed = false;
  let chain = Promise.resolve();                       // serialises every database write
  const enqueue = (fn) => { chain = chain.then(fn, fn); return chain; };

  /* ---- state exposed to the UI ---- */
  const stateName = () => !tracker || tracker.state === 'ended' ? 'stopped' : tracker.state === 'active' ? 'tracking' : tracker.pauseReason === 'idle' ? 'idle' : 'paused';
  const publish = () => { const s = stateName(); if (s !== lastShown) { lastShown = s; try { onState(s); } catch { /* UI errors must not break tracking */ } } };

  /* ---- persistence ---- */
  const checkpointNow = () => {
    if (!tracker || tracker.state === 'ended' || !tracker.dirty) return;
    const rec = tracker.snapshot(); tracker.dirty = false;
    store.mirrorStudy(rec);
    enqueue(() => store.saveStudySession(rec).catch(() => null));
  };
  const checkpointSoon = debounce(checkpointNow, 2500);
  const mirrorNow = () => { if (tracker && tracker.state !== 'ended') store.mirrorStudy(tracker.snapshot()); };

  /* ---- browser events ---- */
  let lastTouch = 0;
  const onInteract = () => { const t = now(); if (t - lastTouch < 250) return; lastTouch = t; if (tracker) { tracker.interaction(); publish(); } };
  const onVisibility = () => {
    if (!tracker || tracker.state === 'ended') return;
    if (document.visibilityState === 'hidden') { tracker.pause('background'); mirrorNow(); checkpointSoon.cancel(); checkpointNow(); }
    else if (tracker.pauseReason === 'background') tracker.resume(); // idle and Finish-sheet pauses are not ended by returning
    publish();
  };
  const onPageHide = () => { if (tracker && tracker.state !== 'ended') { tracker.pause('background'); mirrorNow(); checkpointNow(); } };
  const EVENTS = ['pointerdown', 'touchstart', 'keydown', 'wheel', 'scroll'];
  function listen() {
    EVENTS.forEach((e) => document.addEventListener(e, onInteract, { capture: true, passive: true }));
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    beat = setInterval(heartbeat, C.TICK_SECONDS * 1000);
  }
  function unlisten() {
    EVENTS.forEach((e) => document.removeEventListener(e, onInteract, { capture: true }));
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    clearInterval(beat); beat = 0; checkpointSoon.cancel();
  }
  let sinceCheckpoint = 0;
  function heartbeat() {
    if (!tracker || tracker.state === 'ended') return;
    tracker.tick();
    sinceCheckpoint += C.TICK_SECONDS;
    if (sinceCheckpoint >= C.CHECKPOINT_SECONDS) { sinceCheckpoint = 0; checkpointNow(); }
    publish();
  }

  /* ---- lifecycle ---- */
  const api = {
    get state() { return stateName(); },
    get active() { return !!tracker && tracker.state !== 'ended'; },
    get tracker() { return tracker; },

    /** Begin a new session at `page`. Does nothing if one is already running. */
    start(page) {
      if (disposed || api.active) return false;
      tracker = new StudyTracker({ id: uid(), bookId, totalPages: getTotalPages(), startPage: page || 1, now, cfg });
      store.setLiveStudy(tracker.session.id);
      listen(); sinceCheckpoint = 0;
      const rec = tracker.snapshot(); tracker.dirty = false;
      store.mirrorStudy(rec);
      enqueue(() => store.saveStudySession(rec).catch(() => null));   // the session exists in the database from the first second
      lastShown = ''; publish();
      return true;
    },

    /** The reader moved to a new page. */
    page(p) {
      if (!api.active) return;
      const before = tracker.session.trail.length;
      tracker.pageChanged(p);
      if (tracker.session.trail.length !== before) { mirrorNow(); checkpointSoon(); }
      publish();
    },

    /* The Finish sheet pauses the clock while it is open, then resumes (or ends) afterwards. */
    pauseForSheet() { if (api.active) { tracker.pause('sheet'); publish(); } },
    resumeAfterSheet() { if (api.active && tracker.pauseReason === 'sheet') { tracker.resume(); publish(); } },

    /** Counted / skipped pages for the Finish sheet. */
    view() {
      const snap = tracker.snapshot();
      return { counted: tracker.counted(), skipped: tracker.skipped(), activeSeconds: snap.activeSeconds, startPage: snap.startPage, endPage: snap.endPage };
    },
    removePage(p) { tracker && tracker.removePage(p); },
    addPage(p) { tracker && tracker.addPage(p); },

    /** Save as COMPLETED. Resolves to the saved record, or null if the database write failed (it is retried). */
    async save() {
      if (!api.active) return null;
      const rec = tracker.end('completed', 'finished');
      unlisten(); publish();
      const saved = await enqueue(() => store.saveStudySession(rec, { final: true }).catch(() => null));
      store.setLiveStudy(null);
      return saved;
    },

    /** Throw the session away (user chose Discard). */
    async discard() {
      if (!tracker) return;
      const id = tracker.session.id;
      if (tracker.state !== 'ended') tracker.end('unfinished', 'discarded');
      unlisten(); publish();
      await enqueue(() => store.removeStudySession(id).catch(() => null));
      store.setLiveStudy(null);
    },

    /** The reader screen is closing. Keep what was read as 'unfinished' (unless trivial). */
    dispose() {
      if (disposed) return;
      disposed = true;
      if (tracker && tracker.state !== 'ended') {
        const trivial = tracker.isTrivial();
        const rec = tracker.end('unfinished', 'left');
        unlisten();
        enqueue(() => (trivial ? store.removeStudySession(rec.id) : store.saveStudySession(rec, { final: true })).catch(() => null))
          .then(() => store.setLiveStudy(null));
      } else unlisten();
    },
  };
  return api;
}
