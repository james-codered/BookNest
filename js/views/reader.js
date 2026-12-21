/* Reader — a dedicated reading surface for PDF and EPUB.
   Reading is the primary experience here: no tab bar, controls tuck away, position is saved on every turn. */

import { html, raw, esc, $, $$, delegate, setHTML, fmtDate, fmtClock, excerpt, clamp } from '../util.js';
import { icon } from '../icons.js';
import { getSettings, setSettings } from '../settings.js';
import * as store from '../store.js';
import * as timer from '../timer.js';
import { openSheet, confirmDialog, toast, undoToast, hydrateCovers } from '../ui.js';
import { EngineError } from '../engines.js';
import { PdfReader } from '../reader-pdf.js';
import { EpubReader, HL_COLORS } from '../reader-epub.js';
import { createStudySession } from '../study-session.js';

const HINT_KEY = 'bn.hint.reader';

export async function mount(root, [id], ctx) {
  const book0 = store.bookById(id);
  if (!book0 || book0.removedAt) { root.innerHTML = `<div class="page"><a class="backlink" href="#/library">${icon('chevron-left', 18)}Library</a><div class="empty"><h3>This book isn’t available</h3><a class="btn btn--primary" href="#/library">Back to library</a></div></div>`; return; }
  if (!book0.format) { toast('This book has no file to open. Update its progress here instead.'); location.replace('#/book/' + id); return; }
  if (!book0.fileId) return missingFile(root, book0);

  const format = book0.format;
  // No entrance animation here: while .view is transformed, the position:fixed reader sizes itself against
  // that empty wrapper (height 0), and EPUB.js measures the page as 0px tall and draws a blank screen.
  root.style.animation = 'none';
  const bookNow = () => store.bookById(id) || book0;
  let engine = null, destroyed = false;
  let pos = null;                 // last relocation info
  let chromeOn = true, focusMode = false, idleTimer = 0;
  let endPrompted = false, hintTimer = 0;
  let wake = null;
  // Reading-session tracking (PDF only). Separate from the timer chip and from plan/streak sessions.
  const study = format === 'pdf' ? createStudySession({ bookId: id, getTotalPages: () => engine && engine.total, cfg: window.__BN_STUDY_CFG || {}, onState: (s) => renderStudyBtn(s) }) : null;

  root.innerHTML = `<div class="reader" id="rd" data-rtheme="${getSettings().reader.theme}" data-format="${format}">
    <header class="rd-top" id="rd-top">
      <button type="button" class="iconbtn" data-back aria-label="Back">${icon('chevron-left', 24)}</button>
      <div class="rd-title"><strong class="truncate">${esc(book0.title)}</strong><span class="small truncate" id="rd-sub"></span></div>
      <button type="button" class="rd-timer" data-timer aria-label="Reading timer" id="rd-timer"></button>
      <button type="button" class="iconbtn" data-bookmark aria-label="Bookmark this page" aria-pressed="false" id="rd-bm">${icon('bookmark', 22)}</button>
      <button type="button" class="iconbtn" data-appearance aria-label="Appearance">${icon('type', 22)}</button>
    </header>
    <div class="rd-stage" id="rd-stage"></div>
    <div class="rd-run rd-run--top truncate" id="rd-run-top" aria-hidden="true"></div>
    <div class="rd-run rd-run--bottom" id="rd-run-bottom" aria-hidden="true"></div>
    <div class="rd-loading" id="rd-loading" role="status"><div class="spinner"></div><span>Opening ${format.toUpperCase()}…</span></div>
    <div class="rd-error" id="rd-error" hidden></div>
    <footer class="rd-bottom" id="rd-bottom">
      <div class="rd-seek">
        <button type="button" class="iconbtn" data-prev aria-label="Previous page">${icon('chevron-left', 22)}</button>
        <input type="range" id="rd-range" min="0" max="1" step="1" value="0" aria-label="Position in book">
        <button type="button" class="iconbtn" data-next aria-label="Next page">${icon('chevron-right', 22)}</button>
      </div>
      <div class="rd-tools">
        <button type="button" class="rd-tool" data-contents>${icon('list', 22)}<span>Contents</span></button>
        <button type="button" class="rd-tool" data-notes>${icon('note', 22)}<span>Notes</span></button>
        ${format === 'pdf' ? `<button type="button" class="rd-tool" data-passage>${icon('quote', 22)}<span>Passage</span></button>
        <span class="rd-zoom"><button type="button" class="iconbtn" data-zoom-out aria-label="Zoom out">${icon('zoom-out', 22)}</button><button type="button" class="rd-zoomval" data-zoom-fit id="rd-zoomval" aria-label="Fit to width">100%</button><button type="button" class="iconbtn" data-zoom-in aria-label="Zoom in">${icon('zoom-in', 22)}</button></span>` : ''}
        <button type="button" class="rd-tool" data-ask>${icon('sparkles', 22)}<span>Ask</span></button>
        <button type="button" class="rd-tool" data-focus>${icon('maximize', 22)}<span>Focus</span></button>
        ${format === 'pdf' ? `<button type="button" class="rd-tool rd-study" data-finish id="rd-study" aria-label="Finish reading session"></button>` : ''}
      </div>
    </footer>
    <div class="rd-selbar" id="rd-selbar" hidden>
      <div class="swatches" role="group" aria-label="Highlight colour">${Object.entries(HL_COLORS).map(([k, c]) => `<button type="button" class="swatch" style="--c:${c}" data-hl="${k}" aria-label="Highlight ${k}"></button>`).join('')}</div>
      <button type="button" class="btn btn--sm btn--secondary" data-sel-note>${icon('pencil', 16)}Note</button>
      <button type="button" class="iconbtn" data-sel-copy aria-label="Copy text">${icon('copy', 20)}</button>
      <button type="button" class="iconbtn" data-sel-close aria-label="Cancel">${icon('x', 20)}</button>
    </div>
    <div class="rd-hint" id="rd-hint" hidden></div>
  </div>`;

  const rd = $('#rd', root), stage = $('#rd-stage', root), range = $('#rd-range', root);
  const readerSet = () => getSettings().reader;

  /* ---------- chrome ---------- */
  function setChrome(on) { chromeOn = on; rd.classList.toggle('rd--chrome', on); clearTimeout(idleTimer); }
  setChrome(true);
  idleTimer = setTimeout(() => { if (!$('.sheet.is-open')) setChrome(false); }, 4500);
  const hideChromeSoon = () => { if (chromeOn && !focusMode) setChrome(false); };

  function toggleFocus(force) {
    focusMode = force ?? !focusMode;
    rd.classList.toggle('rd--focus', focusMode);
    if (focusMode) { setChrome(false); showHint('Tap the middle of the page to bring controls back.'); }
  }
  function showHint(text, ms = 3200) {
    const el = $('#rd-hint', root); el.textContent = text; el.hidden = false; clearTimeout(hintTimer);
    hintTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  /* ---------- timer chip ---------- */
  function renderTimerChip() {
    const el = $('#rd-timer', root); if (!el) return;
    const s = timer.snapshot();
    el.className = 'rd-timer' + (s.status === 'running' ? ' is-running' : s.status === 'paused' ? ' is-paused' : '');
    el.innerHTML = s.status === 'idle' ? `${icon('timer', 18)}<span>Start</span>` : `${icon(s.status === 'running' ? 'pause' : 'play', 16)}<span class="num">${fmtClock(s.remaining)}</span>`;
  }
  renderTimerChip();
  ctx.cleanup(timer.timerBus.on('tick', (s) => { const n = $('#rd-timer .num', root); if (n) n.textContent = fmtClock(s.remaining); }));
  ctx.cleanup(timer.timerBus.on('change', renderTimerChip));

  /* ---------- reading-session button (PDF) ---------- */
  function renderStudyBtn(state) {
    const el = $('#rd-study', root); if (!el) return;
    const s = state || (study ? study.state : 'stopped');
    const label = s === 'stopped' ? 'Track' : s === 'tracking' ? 'Finish' : 'Paused';
    el.className = 'rd-tool rd-study' + (s === 'tracking' ? ' is-tracking' : s === 'stopped' ? '' : ' is-paused');
    el.setAttribute('aria-label', s === 'stopped' ? 'Start tracking a reading session' : s === 'tracking' ? 'Finish reading session' : 'Reading session paused. Finish reading session');
    el.innerHTML = `${icon(s === 'stopped' ? 'play' : 'check', 22)}<span>${label}</span>`;
  }
  renderStudyBtn('stopped');
  async function onStudyButton() {
    if (!study || !engine) return;
    if (!study.active) { study.start(pos ? pos.position.page : engine.page); toast('Tracking your reading. Tap Finish when you’re done.', { duration: 2600 }); return; }
    const m = await import('./study-finish.js');
    m.openFinishSheet(study, {
      bookTitle: bookNow().title,
      onEnded: async (action, rec) => {
        if (action !== 'saved' || !rec) return;
        try {
          const rem = await import('../reminders.js');
          rem.checkMilestones({ announce: true });
          if (navigator.onLine) rem.syncPushSubscription().catch(() => {});
        } catch { /* ignore */ }
        try {
          const rc = await import('./recall.js');
          rc.openStudySessionEnd(rec);
        } catch { /* ignore */ }
      },
    });
  }

  /* ---------- position, progress, UI ---------- */
  function bookmarkHere() {
    const list = store.list('bookmarks').filter((m) => m.bookId === id);
    if (!pos) return null;
    if (format === 'pdf') return list.find((m) => m.type === 'pdf' && m.page === pos.position.page) || null;
    const bid = engine && engine.bookmarkOnPage ? engine.bookmarkOnPage(list.filter((m) => m.type === 'epub')) : null;
    return bid ? store.S.bookmarks.get(bid) : null;
  }
  function updateUI() {
    if (!pos) return;
    const sub = format === 'pdf' ? pos.label : [pos.chapter, pos.label].filter(Boolean).join(' · ');
    $('#rd-sub', root).textContent = sub;
    $('#rd-run-top', root).textContent = format === 'pdf' ? bookNow().title : (pos.chapter || bookNow().title);
    $('#rd-run-bottom', root).textContent = format === 'pdf' ? `${pos.position.page} / ${engine.total}` : pos.label;
    if (format === 'pdf') { range.max = String(engine.total); range.value = String(pos.position.page); }
    else { range.max = '1000'; range.value = String(Math.round(pos.progress * 1000)); }
    range.style.setProperty('--fill', ((Number(range.value) - Number(range.min)) / Math.max(1, Number(range.max) - Number(range.min)) * 100).toFixed(1) + '%');
    const bm = bookmarkHere();
    const btn = $('#rd-bm', root);
    btn.setAttribute('aria-pressed', String(!!bm)); btn.classList.toggle('is-on', !!bm);
    btn.innerHTML = icon('bookmark', 22); if (bm) btn.querySelector('svg').style.fill = 'currentColor';
  }
  function onRelocate(info) {
    if (destroyed) return;
    pos = info;
    store.savePosition(id, info.position, info.progress);
    if (study && info.position && info.position.page) study.page(info.position.page);
    updateUI();
    if (info.atEnd && !endPrompted && bookNow().status !== 'completed') {
      endPrompted = true;
      toast('You’ve reached the end.', { action: 'Mark finished', duration: 9000, onAction: async () => { await store.setStatus(id, 'completed'); const m = await import('./book.js'); m.finishedPrompt(bookNow()); } });
    }
    if (!info.atEnd) endPrompted = false;
  }

  /* ---------- turning pages ---------- */
  const turn = (dir) => { if (!engine) return; hideChromeSoon(); return dir === 'next' ? engine.next() : engine.prev(); };
  const onTap = (zone, zoomed) => {
    if ($('.sheet.is-open')) return;
    if (zone === 'center' || zoomed) { if (focusMode) toggleFocus(false); setChrome(!chromeOn); return; }
    if (chromeOn) { setChrome(false); return; }
    turn(zone);
  };
  const callbacks = { onRelocate, onTap, onSwipe: (d) => { if (!$('.sheet.is-open')) turn(d); }, onKey: (e) => handleKey(e) };

  function handleKey(e) {
    if ($('.sheet.is-open') || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault && e.preventDefault(); turn('next'); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault && e.preventDefault(); turn('prev'); }
    else if (e.key === 'f' || e.key === 'F') toggleFocus();
    else if (format === 'pdf' && (e.key === '+' || e.key === '=')) engine.zoomIn();
    else if (format === 'pdf' && (e.key === '-' || e.key === '_')) engine.zoomOut();
    else if (e.key === 'Escape' && focusMode) toggleFocus(false);
  }
  document.addEventListener('keydown', handleKey);
  ctx.cleanup(() => document.removeEventListener('keydown', handleKey));

  /* ---------- opening the document ---------- */
  const jump = (() => { try { const j = JSON.parse(sessionStorage.getItem('bn.jump') || 'null'); sessionStorage.removeItem('bn.jump'); return j && j.bookId === id ? j : null; } catch { return null; } })();

  async function openEngine() {
    $('#rd-loading', root).hidden = false; $('#rd-error', root).hidden = true;
    try {
      const blob = await store.getFileBlob(bookNow().fileId);
      if (!blob) { await store.updateBook(id, { fileId: null, needsFile: true }); missingFile(root, bookNow()); return; }
      const buffer = await blob.arrayBuffer();
      if (destroyed) return;
      const b = bookNow();
      if (format === 'pdf') {
        engine = new PdfReader(stage, { ...callbacks, onError: (e) => showError('A page couldn’t be drawn. ' + (e && e.message ? e.message : ''), true), onZoom: (z) => { $('#rd-zoomval', root).textContent = Math.round(z * 100) + '%'; } });
        const startPage = jump && jump.page ? jump.page : jump && jump.restart ? 1 : b.position && b.position.type === 'pdf' ? b.position.page : 1;
        await engine.open(buffer, { page: startPage });
        if (b.totalPages !== engine.total) store.updateBook(id, { totalPages: engine.total });
        engine._emit();
      } else {
        engine = new EpubReader(stage, { ...callbacks, onLocations: (json) => store.kvSet('loc:' + id, json), onSelect: onSelection, onHighlightClick: (hid) => openHighlight(hid) });
        const startCfi = jump && jump.cfi ? jump.cfi : jump && jump.restart ? null : b.position && b.position.type === 'epub' ? b.position.cfi : null;
        const cached = await store.kvGet('loc:' + id);
        const hls = store.list('highlights').filter((h) => h.bookId === id);
        await engine.open(buffer, { cfi: startCfi, prefs: readerSet(), highlights: hls, locations: cached });
      }
      if (destroyed) return;
      $('#rd-loading', root).hidden = true;
      await store.markOpened(id);
      if (study && format === 'pdf' && !destroyed) study.start(engine.page); // automatically track a PDF as soon as it is open
      if (!localStorage.getItem(HINT_KEY)) { localStorage.setItem(HINT_KEY, '1'); showHint('Tap the sides to turn pages. Tap the middle for controls.', 4200); }
    } catch (e) {
      console.error('[reader]', e);
      if (destroyed) return;
      const msg = e instanceof EngineError ? e.message : (e && e.message) || 'This file couldn’t be opened.';
      showError(msg, true);
    }
  }
  function showError(msg, retry) {
    $('#rd-loading', root).hidden = true;
    const el = $('#rd-error', root); el.hidden = false;
    el.innerHTML = `<div class="notice notice--error">${icon('alert', 18)}<div><strong>This book couldn’t be shown.</strong><br>${esc(msg)}<br><span class="small">Your reading position and notes are safe.</span></div></div>
      <div class="row mt-4" style="gap:12px">${retry ? '<button type="button" class="btn btn--primary" data-retry>Try again</button>' : ''}<a class="btn btn--secondary" href="#/book/${esc(id)}">Back to book</a></div>`;
    setChrome(true);
  }

  /* ---------- bookmarks ---------- */
  async function toggleBookmark() {
    if (!pos) return;
    const existing = bookmarkHere();
    navigator.vibrate && navigator.vibrate(8);
    if (existing) { const copy = existing; await store.remove('bookmarks', existing.id); updateUI(); undoToast('Bookmark removed.', async () => { await store.upsert('bookmarks', copy); updateUI(); }); return; }
    const label = format === 'pdf' ? `Page ${pos.position.page}` : `${pos.chapter || 'Bookmark'} · ${Math.round(pos.progress * 100)}%`;
    const m = await store.upsert('bookmarks', format === 'pdf' ? { bookId: id, type: 'pdf', page: pos.position.page, label, progress: pos.progress } : { bookId: id, type: 'epub', cfi: pos.startCfi || pos.position.cfi, label, progress: pos.progress });
    if (m) { updateUI(); toast('Bookmarked.', { duration: 1800 }); }
  }

  /* ---------- EPUB selection → highlight ---------- */
  function onSelection(sel) { $('#rd-selbar', root).hidden = !sel; if (sel) setChrome(false); }
  async function highlightSelection(color, withNote) {
    const sel = engine && engine.selection; if (!sel) return;
    const h = await store.upsert('highlights', { bookId: id, cfiRange: sel.cfiRange, text: sel.text, color, note: '' });
    if (!h) return;
    engine.addHighlight(h); engine.clearSelection();
    if (withNote) openHighlight(h.id, true); else toast('Highlighted.', { duration: 1600 });
  }
  function openHighlight(hid, focusNote) {
    const h0 = store.S.highlights.get(hid); if (!h0) return;
    let color = h0.color;
    const sheet = openSheet({
      title: 'Highlight',
      body: html`<blockquote class="quote">${h0.text}</blockquote>
        <div class="swatches mt-4" id="hl-sw" role="group" aria-label="Colour">${Object.entries(HL_COLORS).map(([k, c]) => html`<button type="button" class="swatch" style="--c:${c}" data-c="${k}" aria-pressed="${k === color}" aria-label="${k}"></button>`)}</div>
        <label class="field mt-5"><span class="field__label">Your note</span><textarea class="textarea textarea--serif" id="hl-note" placeholder="Why does this matter to you?" ${focusNote ? 'autofocus' : ''}>${h0.note || ''}</textarea></label>
        <div class="row mt-5" style="gap:12px;flex-wrap:wrap"><button type="button" class="btn btn--secondary btn--sm" data-journal>${raw(icon('journal', 16))}Save to journal</button><button type="button" class="btn btn--quiet btn--sm" data-del style="color:var(--danger)">${raw(icon('trash', 16))}Delete</button></div>`,
      footer: html`<button type="button" class="btn btn--primary" data-done>Done</button>`,
      onClose: async () => { const cur = store.S.highlights.get(hid); const note = ($('#hl-note', sheet.el) || {}).value; if (cur && typeof note === 'string' && note !== (cur.note || '')) await store.upsert('highlights', { ...cur, note }); },
    });
    sheet.el.addEventListener('click', async (e) => {
      const sw = e.target.closest('[data-c]');
      if (sw) {
        const cur = store.S.highlights.get(hid); color = sw.dataset.c;
        $$('#hl-sw .swatch', sheet.el).forEach((x) => x.setAttribute('aria-pressed', String(x === sw)));
        if (engine) engine.removeHighlight(cur);
        const upd = await store.upsert('highlights', { ...cur, color }); if (engine && upd) engine.addHighlight(upd);
      } else if (e.target.closest('[data-done]')) sheet.close();
      else if (e.target.closest('[data-journal]')) {
        const cur = store.S.highlights.get(hid); const note = $('#hl-note', sheet.el).value;
        const n = await store.upsert('notes', { kind: 'quote', bookId: id, title: '', quote: cur.text, body: note, locator: { cfi: cur.cfiRange, label: pos && pos.chapter ? pos.chapter : '' }, source: 'reader' });
        if (n) toast('Saved to your journal.');
      } else if (e.target.closest('[data-del]')) {
        const cur = store.S.highlights.get(hid); sheet.close();
        if (engine) engine.removeHighlight(cur);
        await store.remove('highlights', hid);
        undoToast('Highlight deleted.', async () => { const r = await store.upsert('highlights', cur); if (r && engine) engine.addHighlight(r); });
      }
    });
  }

  /* ---------- sheets: appearance / contents / notes ---------- */
  function openAppearance() {
    const r = readerSet();
    const seg = (name, opts, cur) => html`<div class="seg" data-g="${name}" role="group">${opts.map(([v, l]) => html`<button type="button" data-v="${v}" aria-pressed="${String(v) === String(cur)}">${l}</button>`)}</div>`;
    const sheet = openSheet({
      title: 'Appearance',
      body: html`<div class="stack">
        <div class="field"><span class="field__label">Page colour</span>${seg('theme', [['paper', 'Paper'], ['sepia', 'Sepia'], ['night', 'Night']], r.theme)}</div>
        ${format === 'epub' ? html`
          <div class="field"><span class="field__label">Text size · <span id="sz-val">${r.size}%</span></span>
            <div class="row" style="gap:8px"><button type="button" class="iconbtn" data-size="-10" aria-label="Smaller text"><span class="serif" style="font-size:15px">A</span></button>
            <input type="range" id="sz" min="80" max="220" step="10" value="${r.size}" aria-label="Text size" style="flex:1">
            <button type="button" class="iconbtn" data-size="10" aria-label="Larger text"><span class="serif" style="font-size:24px">A</span></button></div></div>
          <div class="field"><span class="field__label">Typeface</span>${seg('font', [['serif', 'Serif'], ['sans', 'Sans'], ['book', 'Book’s own']], r.font)}</div>
          <div class="field"><span class="field__label">Line spacing</span>${seg('lineHeight', [[1.4, 'Snug'], [1.6, 'Easy'], [1.85, 'Airy']], r.lineHeight)}</div>
          <div class="field"><span class="field__label">Margins</span>${seg('margin', [['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide']], r.margin)}</div>`
        : html`<div class="notice notice--info">${raw(icon('info', 18))}<span>PDF pages keep their own layout, so text size and typeface can’t change. Use the zoom buttons, or pinch the page, to enlarge. Page colour applies to PDFs too.</span></div>`}
      </div>`,
    });
    const apply = (patch) => { setSettings({ reader: patch }); if (patch.theme) rd.dataset.rtheme = patch.theme; if (engine && engine.applyPrefs) engine.applyPrefs(patch); };
    sheet.body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (b) {
        const g = b.closest('[data-g]').dataset.g; const v = g === 'lineHeight' ? Number(b.dataset.v) : b.dataset.v;
        $$('button', b.parentElement).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        apply({ [g]: v }); return;
      }
      const s = e.target.closest('[data-size]');
      if (s) { const next = clamp(getSettings().reader.size + Number(s.dataset.size), 80, 220); $('#sz', sheet.el).value = next; $('#sz-val', sheet.el).textContent = next + '%'; apply({ size: next }); }
    });
    const sz = $('#sz', sheet.el);
    if (sz) { sz.addEventListener('input', () => { $('#sz-val', sheet.el).textContent = sz.value + '%'; }); sz.addEventListener('change', () => apply({ size: Number(sz.value) })); }
  }

  async function openContents() {
    const sheet = openSheet({ title: 'Contents', tall: true, body: html`<div id="ct-body"><div class="working"><div class="spinner"></div><span class="small muted">Loading…</span></div></div>` });
    const body = $('#ct-body', sheet.el);
    if (format === 'pdf') {
      const outline = await engine.getOutline();
      setHTML(body, html`<form class="goto" id="goto"><label class="field grow"><span class="field__label">Go to page (1–${engine.total})</span><input class="input" name="p" inputmode="numeric" pattern="[0-9]*" placeholder="${pos ? pos.position.page : 1}"></label><button class="btn btn--primary" type="submit">Go</button></form>
        ${outline.length ? html`<div class="section-head"><span class="kicker">Chapters</span></div><ul class="toc">${outline.map((o, i) => html`<li><button type="button" data-o="${i}" style="padding-left:${o.depth * 16}px">${o.title}</button></li>`)}</ul>`
          : html`<p class="muted small mt-5">This PDF doesn’t include a table of contents. Use the slider or “Go to page”.</p>`}`);
      $('#goto', sheet.el).addEventListener('submit', async (e) => { e.preventDefault(); const n = parseInt(e.target.p.value, 10); if (n >= 1 && n <= engine.total) { sheet.close(); await engine.goTo(n); hideChromeSoon(); } else e.target.p.focus(); });
      sheet.el.addEventListener('click', async (e) => { const b = e.target.closest('[data-o]'); if (!b) return; if (await engine.goToDest(outline[Number(b.dataset.o)].dest)) { sheet.close(); hideChromeSoon(); } else toast('That chapter link didn’t work in this PDF.'); });
    } else {
      const toc = engine.toc;
      const curHref = pos && pos.chapter;
      setHTML(body, toc.length ? html`<ul class="toc">${toc.map((t, i) => html`<li><button type="button" data-t="${i}" class="${t.label === curHref ? 'is-current' : ''}" style="padding-left:${t.depth * 16}px">${t.label}</button></li>`)}</ul>`
        : html`<p class="muted">This book has no table of contents. Use the slider to move through it.</p>`);
      sheet.el.addEventListener('click', async (e) => { const b = e.target.closest('[data-t]'); if (!b) return; sheet.close(); await engine.goToHref(toc[Number(b.dataset.t)].href); hideChromeSoon(); });
    }
  }

  function openNotes(tab = 'bookmarks') {
    const sheet = openSheet({ title: 'Notes & places', tall: true, body: html`<div class="seg" id="nt-tabs" role="tablist"></div><div id="nt-body" class="mt-4"></div>` });
    const tabsEl = $('#nt-tabs', sheet.el), bodyEl = $('#nt-body', sheet.el);
    const tabs = [['bookmarks', 'Bookmarks'], ...(format === 'epub' ? [['highlights', 'Highlights']] : []), ['notes', format === 'pdf' ? 'Notes & passages' : 'Notes']];
    function draw() {
      setHTML(tabsEl, html`${tabs.map(([v, l]) => html`<button type="button" data-tab="${v}" aria-pressed="${v === tab}">${l}</button>`)}`);
      if (tab === 'bookmarks') {
        const list = store.list('bookmarks').filter((m) => m.bookId === id).sort((a, c) => (a.progress || 0) - (c.progress || 0));
        setHTML(bodyEl, list.length ? html`<ul class="list">${list.map((m) => html`<li class="rowline"><button type="button" class="item grow" data-go-bm="${m.id}"><div class="grow"><p class="serif" style="font-size:var(--t-lead)">${m.label}</p><p class="small muted">${fmtDate(m.createdAt)}</p></div></button><button type="button" class="iconbtn" data-del-bm="${m.id}" aria-label="Delete bookmark">${raw(icon('trash', 18))}</button></li>`)}</ul>`
          : html`<p class="muted">No bookmarks yet. Tap the bookmark icon at the top while reading.</p>`);
      } else if (tab === 'highlights') {
        const list = store.list('highlights').filter((h) => h.bookId === id).sort((a, c) => a.createdAt - c.createdAt);
        setHTML(bodyEl, list.length ? html`<ul class="list">${list.map((h) => html`<li><button type="button" class="item" data-go-hl="${h.id}"><span class="hl-dot" style="--c:${HL_COLORS[h.color]}"></span><div class="grow"><p class="serif clamp-3" style="font-size:var(--t-lead)">${h.text}</p>${h.note ? html`<p class="small muted mt-1">${h.note}</p>` : ''}</div></button></li>`)}</ul>`
          : html`<p class="muted">Select text while reading, then choose a colour to highlight it.</p>`);
      } else {
        const list = store.list('notes').filter((n) => n.bookId === id).sort((a, c) => c.updatedAt - a.updatedAt);
        setHTML(bodyEl, html`<button type="button" class="btn btn--secondary btn--sm" data-add-note>${raw(icon('plus', 16))}Add a note</button>
          ${list.length ? html`<ul class="list mt-4">${list.map((n) => html`<li><button type="button" class="item" data-edit-note="${n.id}"><div class="grow"><span class="kicker">${n.kind === 'quote' ? 'Passage' : 'Note'}${n.locator && n.locator.page ? ` · p. ${n.locator.page}` : ''}</span><p class="serif clamp-3" style="font-size:var(--t-lead)">${excerpt(n.quote || n.body || n.title, 170)}</p></div></button></li>`)}</ul>` : html`<p class="muted mt-4">Notes you write here also appear in your Journal.</p>`}`);
      }
    }
    draw();
    const off = store.bus.on('data', (d) => { if (['bookmarks', 'highlights', 'notes'].includes(d.store)) draw(); });
    sheet.el.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; draw(); return; }
      const gb = e.target.closest('[data-go-bm]');
      if (gb) { const m = store.S.bookmarks.get(gb.dataset.goBm); sheet.close(); if (m) m.type === 'pdf' ? engine.goTo(m.page) : engine.goToCfi(m.cfi); hideChromeSoon(); return; }
      const db = e.target.closest('[data-del-bm]');
      if (db) { const m = store.S.bookmarks.get(db.dataset.delBm); await store.remove('bookmarks', m.id); updateUI(); undoToast('Bookmark removed.', async () => { await store.upsert('bookmarks', m); updateUI(); }); return; }
      const gh = e.target.closest('[data-go-hl]'); if (gh) { const h = store.S.highlights.get(gh.dataset.goHl); sheet.close(); if (h) engine.goToCfi(h.cfiRange); hideChromeSoon(); return; }
      if (e.target.closest('[data-add-note]')) { openNoteEditor({}); return; }
      const en = e.target.closest('[data-edit-note]'); if (en) { const m = await import('./journal.js'); m.openEntryEditor({ entry: store.S.notes.get(en.dataset.editNote) }); }
    });
    const prevClose = sheet.close; sheet.close = (r) => { off(); prevClose(r); };
  }
  async function openNoteEditor({ kind = 'note', quote = '' }) {
    const m = await import('./journal.js');
    const locator = pos ? (format === 'pdf' ? { page: pos.position.page, label: `Page ${pos.position.page}` } : { cfi: pos.startCfi || pos.position.cfi, label: pos.chapter || '' }) : null;
    m.openEntryEditor({ bookId: id, kind, locator, quote, source: 'reader', focus: kind === 'quote' ? 'quote' : 'body' });
  }

  /* ---------- wiring ---------- */
  delegate(root, 'click', '[data-back]', () => { if (history.length > 1) history.back(); else location.hash = '#/book/' + id; });
  delegate(root, 'click', '[data-prev]', () => turn('prev'));
  delegate(root, 'click', '[data-next]', () => turn('next'));
  delegate(root, 'click', '[data-bookmark]', toggleBookmark);
  delegate(root, 'click', '[data-appearance]', openAppearance);
  delegate(root, 'click', '[data-contents]', () => engine && openContents());
  delegate(root, 'click', '[data-notes]', () => openNotes());
  delegate(root, 'click', '[data-passage]', () => openNoteEditor({ kind: 'quote' }));
  delegate(root, 'click', '[data-ask]', async () => {
    const m = await import('./ai-studio.js');
    const locLabel = format === 'pdf'
      ? `Page ${engine?.page || 1}${engine?.total ? ' of ' + engine.total : ''}`
      : (engine?.locationLabel?.() || 'Current chapter');
    m.openAskBook({
      bookId: id,
      locatorLabel: locLabel,
      getExcerpt: async () => {
        if (!engine) return '';
        if (format === 'pdf' && typeof engine.getPageText === 'function') {
          const r = await engine.getPageText();
          return r?.text || '';
        }
        if (format === 'epub' && typeof engine.getCurrentChapterText === 'function') {
          return engine.getCurrentChapterText(6000);
        }
        return '';
      },
    });
  });
  delegate(root, 'click', '[data-focus]', () => toggleFocus(true));
  delegate(root, 'click', '[data-finish]', onStudyButton);
  delegate(root, 'click', '[data-zoom-in]', () => engine && engine.zoomIn());
  delegate(root, 'click', '[data-zoom-out]', () => engine && engine.zoomOut());
  delegate(root, 'click', '[data-zoom-fit]', () => engine && engine.fit());
  delegate(root, 'click', '[data-retry]', () => { if (engine) { try { engine.destroy(); } catch { /* ignore */ } engine = null; } openEngine(); });
  delegate(root, 'click', '[data-timer]', async () => { const m = await import('./plan.js'); m.openTimerSheet({ bookId: id }); });
  delegate(root, 'click', '[data-hl]', (_e, el) => highlightSelection(el.dataset.hl, false));
  delegate(root, 'click', '[data-sel-note]', () => highlightSelection('ochre', true));
  delegate(root, 'click', '[data-sel-close]', () => engine && engine.clearSelection());
  delegate(root, 'click', '[data-sel-copy]', async () => { const t = engine && engine.selection && engine.selection.text; if (t) { try { await navigator.clipboard.writeText(t); toast('Copied.', { duration: 1500 }); } catch { toast('Couldn’t copy.', { error: true }); } } });

  range.addEventListener('input', () => {
    range.style.setProperty('--fill', ((Number(range.value) - Number(range.min)) / Math.max(1, Number(range.max) - Number(range.min)) * 100).toFixed(1) + '%');
    $('#rd-sub', root).textContent = format === 'pdf' ? `Page ${range.value} of ${engine.total}` : `${Math.round(Number(range.value) / 10)}%`;
  });
  range.addEventListener('change', () => { if (!engine) return; if (format === 'pdf') engine.goTo(Number(range.value)); else engine.goToPercent(Number(range.value) / 1000); });

  /* Keep the screen awake while reading (Android Chrome; silently skipped elsewhere). */
  async function acquireWake() {
    try { if (getSettings().keepAwake !== false && 'wakeLock' in navigator && document.visibilityState === 'visible') wake = await navigator.wakeLock.request('screen'); } catch { wake = null; }
  }
  const onVis = () => { if (document.visibilityState === 'visible') acquireWake(); else store.flushPositions(); };
  document.addEventListener('visibilitychange', onVis);
  acquireWake();

  ctx.cleanup(() => {
    destroyed = true;
    clearTimeout(idleTimer); clearTimeout(hintTimer);
    document.removeEventListener('visibilitychange', onVis);
    try { wake && wake.release(); } catch { /* ignore */ }
    store.flushPositions();
    if (study) study.dispose(); // not finished: saved as an unfinished session (or dropped if trivial)
    if (engine) { try { engine.destroy(); } catch { /* ignore */ } engine = null; }
  });

  openEngine();
  return { unmount() {} };
}

/* ---------- the stored file is gone (restored backup, removed file, or storage cleared) ---------- */
function missingFile(root, b) {
  root.innerHTML = `<div class="page page--bare"><a class="backlink" href="#/book/${esc(b.id)}">${icon('chevron-left', 18)}Back</a>
    <div class="empty"><h3>This book’s file isn’t on this device</h3>
    <p>Your place (${Math.round((b.progress || 0) * 100)}%) and your notes are safe. Attach the ${esc((b.format || '').toUpperCase())} file again to keep reading.</p>
    <button type="button" class="btn btn--primary" id="att">${icon('file-up', 18)}Attach the file</button></div></div>`;
  root.querySelector('#att').addEventListener('click', async () => {
    const m = await import('./book.js');
    if (await m.attachFlow(store.bookById(b.id) || b)) location.replace('#/read/' + b.id);
  });
}
