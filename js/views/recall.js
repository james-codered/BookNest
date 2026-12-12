/* Recall & learning — no AI. Your own words after reading, and your own questions to test yourself later.
   Review uses a simple, transparent spaced schedule (boxes 1–5: 1, 3, 7, 14, 30 days). */

import { html, raw, esc, $, setHTML, dayKey, addDays, fmtDur, fmtDate, bytes, plural, delegate } from '../util.js';
import { icon } from '../icons.js';
import * as store from '../store.js';
import { openSheet, toast, undoToast, bindAutoGrow, confirmDialog, bar } from '../ui.js';
import { bookOptions } from '../widgets.js';

export const INTERVALS = [0, 1, 3, 7, 14, 30];
export const MIN_RECALL_SECONDS = 60;

export const dueCards = (today = dayKey()) => store.list('cards').filter((c) => !c.dueOn || c.dueOn <= today).sort((a, b) => (a.dueOn || '').localeCompare(b.dueOn || ''));
export function awaitingRecall(now = Date.now()) {
  return store.list('sessions')
    .filter((s) => s.seconds >= MIN_RECALL_SECONDS && !s.recallId && !s.recallSkipped && now - s.endedAt < 14 * 86400000)
    .sort((a, b) => b.endedAt - a.endedAt);
}

/* ---------- after a timed session ---------- */
export function openSessionEnd(session) {
  if (!session) return;
  const book = session.bookId ? store.bookById(session.bookId) : null;
  const mins = Math.max(1, Math.round(session.seconds / 60));
  if (session.seconds < MIN_RECALL_SECONDS) { toast(`Session saved · ${fmtDur(session.seconds)}`); return; }
  openRecallForm({ bookId: session.bookId, sessionId: session.id, intro: { mins, book, completed: session.completed } });
}

/* ---------- recall form (also used from a book page and the journal) ---------- */
export function openRecallForm({ bookId = null, sessionId = null, recall = null, intro = null } = {}) {
  const draftKey = recall ? 'recall:' + recall.id : 'recall:' + (sessionId || 'new:' + (bookId || ''));
  const draft = !recall ? store.loadDraft(draftKey) : null;
  const books = store.activeBooks();
  let understood = recall ? !!recall.understood : draft ? !!draft.understood : false;
  let saved = false;

  const sheet = openSheet({
    title: intro ? 'Session complete' : recall ? 'Edit recall' : 'What do you remember?', tall: true,
    body: html`<form id="rf" class="stack" novalidate>
      ${intro ? html`<div class="recall-intro"><p class="serif" style="font-size:var(--t-lead)">${intro.completed ? 'You read for' : 'Session saved:'} <strong>${plural(intro.mins, 'minute')}</strong>${intro.book ? html` in <em>${intro.book.title}</em>` : ''}.</p>
        <p class="muted small mt-1">Before the details fade, say it in your own words. A few lines is plenty.</p></div>` : ''}
      ${!bookId && !sessionId ? html`<label class="field"><span class="field__label">Book</span><select class="select" name="book">${bookOptions(books, null, { none: 'No particular book' })}</select></label>` : ''}
      <label class="field"><span class="field__label">What stayed with you?</span>
        <textarea class="textarea textarea--serif" name="text" rows="4" placeholder="The main idea, a detail that surprised you, how it connects to something you know…" autofocus>${recall ? recall.text : draft ? draft.text : ''}</textarea></label>
      <label class="switch-row"><span class="switch-row__text"><strong>I understood this section</strong><small>Be honest with yourself. It helps you decide what to revisit.</small></span>
        <span class="switch"><input type="checkbox" name="understood" ${understood ? 'checked' : ''}><span class="switch__track"></span></span></label>
      ${!recall ? html`<details ${draft && (draft.q || draft.a) ? 'open' : ''}><summary class="small">Add a question to test yourself later</summary>
        <div class="stack mt-3"><label class="field"><span class="field__label">Question</span><input class="input" name="q" maxlength="300" value="${draft ? draft.q || '' : ''}" placeholder="e.g. What are the three parts of…?"></label>
        <label class="field"><span class="field__label">Answer</span><textarea class="textarea" name="a" rows="2" placeholder="Your answer, in your words">${draft ? draft.a || '' : ''}</textarea></label></div></details>` : ''}
      <div id="rf-err" class="notice notice--error" role="alert" hidden></div>
    </form>`,
    footer: html`<button type="button" class="btn btn--secondary" data-skip>${intro ? 'Skip for now' : 'Cancel'}</button><button type="submit" form="rf" class="btn btn--primary">Save</button>`,
    onClose: () => {
      if (saved) return;
      const f = $('#rf', sheet.el); if (!f) return;
      const has = (f.text.value || '').trim() || (f.q && f.q.value.trim());
      if (has && !recall) toast('Draft kept. It’ll be here when you come back.', { duration: 3000 });
    },
  });
  const form = $('#rf', sheet.el);
  const persist = () => { if (recall) return; store.saveDraft(draftKey, { text: form.text.value, understood: form.understood.checked, q: form.q ? form.q.value : '', a: form.a ? form.a.value : '' }); };
  form.addEventListener('input', persist);
  form.addEventListener('change', persist);
  bindAutoGrow(form.text);

  sheet.foot.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-skip]')) return;
    if (sessionId && intro) await store.updateSession(sessionId, { recallSkipped: true });
    sheet.close();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = form.text.value.trim(); const q = form.q ? form.q.value.trim() : ''; const a = form.a ? form.a.value.trim() : '';
    const err = $('#rf-err', sheet.el);
    if (!text && !q) { err.textContent = 'Write at least a line, or skip for now.'; err.hidden = false; form.text.focus(); return; }
    const bid = bookId || (form.book ? form.book.value || null : null);
    let ok = true;
    if (text) {
      const r = await store.upsert('recalls', { ...(recall || {}), bookId: bid, sessionId: sessionId || (recall && recall.sessionId) || null, text, understood: form.understood.checked });
      ok = !!r;
      if (r && sessionId) await store.updateSession(sessionId, { recallId: r.id });
    }
    if (ok && q) {
      if (!a) { err.textContent = 'A question needs an answer, so you can check yourself later.'; err.hidden = false; form.a.focus(); return; }
      ok = !!(await store.upsert('cards', { bookId: bid, q, a, box: 1, dueOn: addDays(dayKey(), 1), lastReviewedAt: null, reviews: 0 }));
    }
    if (!ok) { err.textContent = 'Couldn’t save just now. Your text is kept as a draft. Try again.'; err.hidden = false; return; }
    saved = true; store.clearDraft(draftKey); sheet.close(); toast('Saved.');
  });
}

/* ---------- card editor ---------- */
export function openCardForm({ bookId = null, card = null } = {}) {
  const books = store.activeBooks();
  const sheet = openSheet({
    title: card ? 'Edit question' : 'New question', tall: true,
    body: html`<form id="cf" class="stack" novalidate>
      <label class="field"><span class="field__label">Book</span><select class="select" name="book">${bookOptions(books, card ? card.bookId : bookId, { none: 'No particular book' })}</select></label>
      <label class="field"><span class="field__label">Question</span><textarea class="textarea" name="q" rows="2" maxlength="400" autofocus>${card ? card.q : ''}</textarea></label>
      <label class="field"><span class="field__label">Answer</span><textarea class="textarea textarea--serif" name="a" rows="3">${card ? card.a : ''}</textarea></label>
      <div id="cf-err" class="notice notice--error" role="alert" hidden>Both a question and an answer are needed.</div>
    </form>`,
    footer: html`${card ? html`<button type="button" class="btn btn--quiet" data-del style="color:var(--danger)">Delete</button>` : ''}<button type="submit" form="cf" class="btn btn--primary">Save</button>`,
  });
  const f = $('#cf', sheet.el);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!f.q.value.trim() || !f.a.value.trim()) { $('#cf-err', sheet.el).hidden = false; return; }
    const r = await store.upsert('cards', { box: 1, dueOn: addDays(dayKey(), 1), reviews: 0, ...(card || {}), bookId: f.book.value || null, q: f.q.value.trim(), a: f.a.value.trim() });
    if (r) { sheet.close(); toast('Saved.'); }
  });
  sheet.foot.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-del]')) return;
    const copy = card; sheet.close(); await store.remove('cards', card.id); undoToast('Question deleted.', () => store.upsert('cards', copy));
  });
}

/* ---------- review ---------- */
export function openReview() {
  const queue = dueCards();
  if (!queue.length) { toast('Nothing is due. Check back tomorrow.'); return; }
  let i = 0, shown = false, right = 0;
  const sheet = openSheet({ title: 'Review', tall: true, body: html`<div id="rv"></div>` });
  const host = $('#rv', sheet.el);

  function draw() {
    if (i >= queue.length) {
      setHTML(host, html`<div class="empty"><h3>Review complete</h3><p>${right} of ${queue.length} remembered. Cards you missed come back tomorrow.</p><button type="button" class="btn btn--primary" data-close>Done</button></div>`);
      return;
    }
    const c = queue[i]; const b = c.bookId ? store.bookById(c.bookId) : null;
    setHTML(host, html`<p class="kicker">${i + 1} of ${queue.length}${b ? ' · ' + b.title : ''}</p>
      <div class="flash"><p class="serif flash__q">${c.q}</p>
      ${shown ? html`<hr class="rule"><p class="serif flash__a">${c.a}</p>` : ''}</div>
      ${shown ? html`<div class="row mt-5" style="gap:12px"><button type="button" class="btn btn--secondary grow" data-grade="0">Not yet</button><button type="button" class="btn btn--primary grow" data-grade="1">I remembered</button></div>`
        : html`<button type="button" class="btn btn--primary btn--block mt-5" data-show>Show answer</button>`}`);
  }
  draw();
  sheet.el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-close]')) { sheet.close(); return; }
    if (e.target.closest('[data-show]')) { shown = true; draw(); return; }
    const g = e.target.closest('[data-grade]'); if (!g) return;
    const c = queue[i]; const ok = g.dataset.grade === '1';
    const box = ok ? Math.min(5, (c.box || 1) + 1) : 1;
    await store.upsert('cards', { ...c, box, dueOn: addDays(dayKey(), ok ? INTERVALS[box] : 1), lastReviewedAt: Date.now(), reviews: (c.reviews || 0) + 1 });
    if (ok) right++;
    i++; shown = false; draw();
  });
}
