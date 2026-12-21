/* Journal — one notebook for reflections, lessons, quotations, voice reflections and notes,
   with highlights from EPUBs merged into the feed. Drafts autosave and survive refreshes. */

import { html, raw, $, $$, delegate, setHTML, fmtDate, relDay, excerpt, debounce, dayKey, plural } from '../util.js';
import { icon, artIcon } from '../icons.js';
import * as store from '../store.js';
import { openSheet, toast, undoToast, emptyState, bindAutoGrow } from '../ui.js';
import { bookOptions, voicePlayerHTML } from '../widgets.js';
import { HL_COLORS } from '../reader-epub.js';
import { StudyTracker, pageRanges } from '../study.js';
import { bindAudioPlayer } from '../voice.js';

const KINDS = [['note', 'Note'], ['reflection', 'Reflection'], ['lesson', 'Lesson'], ['quote', 'Quotation']];
const KIND_LABEL = Object.fromEntries(KINDS);
const PROMPTS = {
  reflection: 'What did this change in how you think?',
  lesson: 'What is the one thing worth carrying into your life?',
  quote: 'Why does this passage matter to you?',
  note: 'Write freely.',
};

/* ---------- editor ---------- */
export function openEntryEditor({ bookId = null, kind = 'note', title = '', locator = null, quote = '', entry = null, source = null, focus = 'body' } = {}) {
  const key = entry ? 'note:' + entry.id : 'note:new';
  const draft = !entry ? store.loadDraft(key) : null;
  const restored = !!(draft && ((draft.body || '').trim() || (draft.quote || '').trim() || (draft.title || '').trim()));
  const init = entry ? entry : restored ? { ...draft } : { kind, title, quote, body: '', bookId };
  let cur = init.kind || kind;
  let saved = false;
  const books = store.activeBooks();

  const sheet = openSheet({
    title: entry ? 'Edit entry' : 'New entry', tall: true,
    body: html`<form id="ef" class="stack" novalidate>
      ${restored ? html`<div class="notice notice--info" id="ef-restored">${raw(icon('info', 18))}<span>Restored your unsaved draft.</span></div>` : ''}
      <div class="seg" id="ef-kind" role="group" aria-label="Type of entry">${KINDS.map(([v, l]) => html`<button type="button" data-k="${v}" aria-pressed="${v === cur}">${l}</button>`)}</div>
      <label class="field"><span class="field__label">Title (optional)</span><input class="input" name="title" maxlength="140" autocomplete="off" value="${init.title || ''}"></label>
      <label class="field" id="ef-quote-wrap" ${cur === 'quote' || init.quote ? '' : 'hidden'}><span class="field__label">Passage</span>
        <textarea class="textarea textarea--serif" name="quote" rows="3" placeholder="Type or paste the passage exactly as written" ${focus === 'quote' ? 'autofocus' : ''}>${init.quote || ''}</textarea></label>
      <label class="field"><span class="field__label" id="ef-body-label">${cur === 'quote' ? 'Your note' : 'Entry'}</span>
        <textarea class="textarea textarea--serif" name="body" rows="6" placeholder="${PROMPTS[cur]}" ${focus !== 'quote' ? 'autofocus' : ''}>${init.body || ''}</textarea></label>
      <label class="field"><span class="field__label">Book</span><select class="select" name="book">${bookOptions(books, init.bookId ?? bookId, { none: 'No particular book' })}</select></label>
      ${locator && (locator.label || locator.page) ? html`<p class="small muted">${raw(icon('bookmark', 14))} ${locator.label || 'Page ' + locator.page}</p>` : entry && entry.locator && (entry.locator.label || entry.locator.page) ? html`<p class="small muted">${raw(icon('bookmark', 14))} ${entry.locator.label || 'Page ' + entry.locator.page}</p>` : ''}
      <p class="small muted" id="ef-status" aria-live="polite"></p>
      <div id="ef-err" class="notice notice--error" role="alert" hidden></div>
    </form>`,
    footer: html`${entry ? html`<button type="button" class="btn btn--quiet" data-del style="color:var(--danger)">Delete</button>` : ''}<button type="submit" form="ef" class="btn btn--primary">Save entry</button>`,
    onClose: () => { if (!saved && !entry && hasContent()) toast('Draft kept for next time.', { duration: 2800 }); },
  });
  const form = $('#ef', sheet.el);
  const hasContent = () => !!((form.body.value || '').trim() || (form.quote.value || '').trim() || (form.title.value || '').trim());
  const status = $('#ef-status', sheet.el);
  const writeDraft = debounce(() => {
    if (entry || saved) return;
    store.saveDraft(key, { kind: cur, title: form.title.value, quote: form.quote.value, body: form.body.value, bookId: form.book.value || null });
    status.textContent = 'Draft saved on this device.';
  }, 500);
  form.addEventListener('input', writeDraft);
  form.addEventListener('change', writeDraft);
  ['pagehide'].forEach((ev) => window.addEventListener(ev, () => writeDraft.flush && writeDraft.flush(), { once: true }));
  bindAutoGrow(form.body, 320);

  $('#ef-kind', sheet.el).addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    cur = b.dataset.k;
    $$('#ef-kind button', sheet.el).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    $('#ef-quote-wrap', sheet.el).hidden = !(cur === 'quote' || form.quote.value.trim());
    $('#ef-body-label', sheet.el).textContent = cur === 'quote' ? 'Your note' : 'Entry';
    form.body.placeholder = PROMPTS[cur];
    writeDraft();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#ef-err', sheet.el);
    if (!hasContent()) { err.textContent = 'Write something first.'; err.hidden = false; return; }
    if (cur === 'quote' && !form.quote.value.trim() && !form.body.value.trim()) { err.textContent = 'Add the passage or a note.'; err.hidden = false; return; }
    const rec = await store.upsert('notes', {
      ...(entry || {}), kind: cur, title: form.title.value.trim(), quote: form.quote.value.trim(), body: form.body.value.trim(),
      bookId: form.book.value || null, locator: (locator || (entry && entry.locator) || null), source: source || (entry && entry.source) || 'journal',
    });
    if (!rec) { err.textContent = 'Couldn’t save just now. Your text is kept as a draft. Try again.'; err.hidden = false; return; }
    saved = true; writeDraft.cancel && writeDraft.cancel(); store.clearDraft(key);
    sheet.close(); toast('Saved to your journal.');
  });
  sheet.foot.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-del]')) return;
    const copy = entry; saved = true; sheet.close();
    await store.remove('notes', entry.id);
    undoToast('Entry deleted.', () => store.upsert('notes', copy));
  });
}

/* ---------- screen ---------- */
export async function mount(root, [tab], ctx) {
  let seg = tab === 'recall' ? 'recall' : tab === 'sessions' ? 'sessions' : 'entries';
  const sess = { filter: '', limit: 50 }; // Sessions tab view state
  let q = '', kind = '', bookFilter = '';
  try { bookFilter = sessionStorage.getItem('bn.jfilter') || ''; sessionStorage.removeItem('bn.jfilter'); } catch { /* ignore */ }
  let reviveSeed = 0;
  let playerCleanups = [];
  const clearPlayers = () => { playerCleanups.splice(0).forEach((fn) => { try { fn(); } catch { /* ignore */ } }); };
  ctx.cleanup(clearPlayers);

  function bindPlayersIn(container) {
    for (const wrap of $$('.voice-player[data-vp-id]', container)) {
      const vid = wrap.dataset.vpId;
      const v = store.S.voiceNotes.get(vid);
      if (!v || v.audioMissing) continue;
      playerCleanups.push(bindAudioPlayer(wrap, {
        loadBlob: () => store.getAudioBlob(vid),
        durationSec: v.durationSec || 0,
      }));
    }
  }

  root.innerHTML = `<div class="page" id="jr"><header class="screen-head row row--between"><div><h1 class="display">Journal</h1></div><button type="button" class="btn btn--primary btn--sm" data-new>${icon('plus', 16)}Write</button></header>
    <div class="seg" id="jr-seg" role="tablist"><button type="button" data-seg="entries">Entries</button><button type="button" data-seg="recall">Recall</button><button type="button" data-seg="sessions">Sessions</button></div><div id="jr-body" class="mt-4"></div></div>`;
  const body = $('#jr-body', root);

  function segState() { $$('#jr-seg button', root).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.seg === seg))); }

  function feed() {
    const notes = store.list('notes').map((n) => ({ t: 'note', id: n.id, at: n.updatedAt, n }));
    const hls = store.list('highlights').map((h) => ({ t: 'hl', id: h.id, at: h.createdAt, h }));
    const voices = store.list('voiceNotes').map((v) => ({ t: 'voice', id: v.id, at: v.createdAt || v.updatedAt, v }));
    const ql = q.trim().toLowerCase();
    return [...notes, ...hls, ...voices].filter((x) => {
      const bid = x.n ? x.n.bookId : x.h ? x.h.bookId : x.v.bookId;
      if (bookFilter && bid !== bookFilter) return false;
      if (kind === 'highlight') { if (x.t !== 'hl') return false; }
      else if (kind === 'voice') { if (x.t !== 'voice') return false; }
      else if (kind && (x.t !== 'note' || x.n.kind !== kind)) return false;
      if (!ql) return true;
      const linkedRecall = x.v?.recallId ? store.S.recalls.get(x.v.recallId) : null;
      const text = x.n
        ? `${x.n.title} ${x.n.body} ${x.n.quote} ${store.bookTitle(x.n.bookId)}`
        : x.h
          ? `${x.h.text} ${x.h.note} ${store.bookTitle(x.h.bookId)}`
          : `${x.v.title} ${linkedRecall?.text || ''} ${store.bookTitle(x.v.bookId)}`;
      return text.toLowerCase().includes(ql);
    }).sort((a, b) => b.at - a.at);
  }

  function renderEntries() {
    clearPlayers();
    const all = store.list('notes').length + store.list('highlights').length + store.list('voiceNotes').length;
    if (!all) {
      setHTML(body, emptyState({ art: 'pen', title: 'Your notebook is empty', text: 'Reflections, lessons, voice notes and favourite passages gather here. Start with one sentence about what you’re reading.', cta: 'Write the first entry', ctaAttr: 'data-new' }));
      return;
    }
    const items = feed();
    const books = store.activeBooks();
    const old = store.list('notes').filter((n) => Date.now() - n.createdAt > 7 * 86400000);
    const revive = old.length ? old[(reviveSeed + old.length * 1000) % old.length] : null;

    setHTML(body, html`
      <div class="searchbar">${raw(icon('search', 18))}<input class="input input--bare" id="jr-q" type="search" placeholder="Search your notes" value="${q}" aria-label="Search journal" autocomplete="off">${q ? html`<button type="button" class="iconbtn" data-clear aria-label="Clear search">${raw(icon('x', 18))}</button>` : ''}</div>
      <div class="chips" role="group" aria-label="Filter by type">
        ${[['', 'All'], ...KINDS, ['voice', 'Voice'], ['highlight', 'Highlights']].map(([v, l]) => html`<button type="button" class="chip" data-kind="${v}" aria-pressed="${v === kind}">${l}</button>`)}
      </div>
      ${books.length ? html`<label class="field mt-3"><span class="visually-hidden">Book</span><select class="select" id="jr-book">${bookOptions(books, bookFilter, { none: 'All books' })}</select></label>` : ''}
      ${revive && !q && !kind && !bookFilter ? html`<section class="revisit mt-4" aria-label="Revisit"><div class="row row--between"><span class="kicker">Revisit · ${relDay(revive.createdAt)}</span><button type="button" class="textbtn" data-another>Another</button></div>
        <button type="button" class="revisit__body" data-edit="${revive.id}"><p class="serif clamp-4">${excerpt(revive.quote || revive.body || revive.title, 260)}</p>${revive.bookId && store.bookTitle(revive.bookId) ? html`<p class="small muted mt-2">${store.bookTitle(revive.bookId)}</p>` : ''}</button></section>` : ''}
      ${items.length ? html`<ul class="feed mt-4">${items.map(card)}</ul>` : html`<p class="muted mt-5 center">Nothing matches.</p>`}`);
    bindPlayersIn(body);
  }

  function card(x) {
    if (x.t === 'hl') {
      const h = x.h;
      return html`<li><div class="entry entry--hl"><span class="kicker"><span class="hl-dot" style="--c:${HL_COLORS[h.color] || HL_COLORS.ochre}"></span>Highlight · ${fmtDate(h.createdAt)}</span>
        <p class="serif entry__quote">${h.text}</p>${h.note ? html`<p class="entry__body">${h.note}</p>` : ''}
        <div class="row row--between mt-2"><span class="small muted truncate">${store.bookTitle(h.bookId)}</span><button type="button" class="textbtn" data-open-hl="${h.id}">Open in book</button></div></div></li>`;
    }
    if (x.t === 'voice') {
      const v = x.v;
      const linked = v.recallId ? store.S.recalls.get(v.recallId) : null;
      return html`<li><div class="entry">
        <div class="row row--between" style="gap:8px">
          <span class="kicker">${raw(icon('mic', 13))} Voice · ${fmtDate(v.createdAt)}</span>
          <div class="row" style="gap:12px">
            <button type="button" class="textbtn" data-editvoice="${v.id}">Edit</button>
            <button type="button" class="textbtn textbtn--danger" data-delvoice="${v.id}">Delete</button>
          </div>
        </div>
        ${v.title ? html`<h3 class="entry__title">${v.title}</h3>` : ''}
        ${linked?.text ? html`<p class="entry__body clamp-4">${linked.text}</p>` : ''}
        ${voicePlayerHTML(v)}
        ${v.bookId && store.bookTitle(v.bookId) ? html`<span class="small muted truncate">${store.bookTitle(v.bookId)}</span>` : ''}
      </div></li>`;
    }
    const n = x.n;
    return html`<li><button type="button" class="entry" data-edit="${n.id}">
      <span class="kicker">${KIND_LABEL[n.kind] || 'Note'} · ${fmtDate(n.updatedAt)}</span>
      ${n.title ? html`<h3 class="entry__title">${n.title}</h3>` : ''}
      ${n.quote ? html`<blockquote class="serif entry__quote clamp-4">${n.quote}</blockquote>` : ''}
      ${n.body ? html`<p class="entry__body clamp-4">${n.body}</p>` : ''}
      <span class="small muted truncate">${[store.bookTitle(n.bookId), n.locator && (n.locator.label || (n.locator.page ? 'p. ' + n.locator.page : ''))].filter(Boolean).join(' · ')}</span></button></li>`;
  }

  async function renderRecall() {
    clearPlayers();
    const { dueCards, awaitingRecall } = await import('./recall.js');
    if (seg !== 'recall') return;
    const due = dueCards();
    const awaiting = awaitingRecall();
    const recalls = store.list('recalls');
    const voices = store.list('voiceNotes');
    const cards = store.list('cards').sort((a, b) => b.createdAt - a.createdAt);

    // Build unified recall & voice timeline without duplicating paired recall+voice items
    const pairedVoiceIds = new Set();
    const memoryItems = [];
    for (const r of recalls) {
      const v = r.voiceId ? store.S.voiceNotes.get(r.voiceId) : null;
      if (v) pairedVoiceIds.add(v.id);
      memoryItems.push({ kind: v ? 'both' : 'recall', at: r.createdAt || r.updatedAt || 0, r, v });
    }
    for (const v of voices) {
      if (pairedVoiceIds.has(v.id)) continue;
      const linked = v.recallId ? store.S.recalls.get(v.recallId) : null;
      if (linked) continue;
      memoryItems.push({ kind: 'voice', at: v.createdAt || v.updatedAt || 0, r: null, v });
    }
    memoryItems.sort((a, b) => b.at - a.at);

    setHTML(body, html`
      ${due.length ? html`<section class="reviewcta"><p class="serif" style="font-size:var(--t-lead)">${due.length} ${due.length === 1 ? 'question is' : 'questions are'} ready to review.</p><button type="button" class="btn btn--primary mt-3" data-review>${raw(icon('repeat', 18))}Start review</button></section>` : ''}
      ${awaiting.length ? html`<section><div class="section-head"><span class="kicker">Awaiting recall</span></div><ul class="list">${awaiting.slice(0, 5).map((s) => html`<li><button type="button" class="item" data-recall-session="${s.id}" data-skind="${s.kind}"><div class="grow"><p class="serif" style="font-size:var(--t-lead)">${store.bookTitle(s.bookId) || 'Reading session'}</p><p class="small muted">${relDay(s.endedAt)} · ${Math.max(1, Math.round(s.seconds / 60))} min${s.pages.length ? ` · ${plural(s.pages.length, 'page')} (p. ${pageRanges(s.pages)})` : ''}</p></div>${raw(icon('chevron-right', 18))}</button></li>`)}</ul></section>` : ''}
      <section class="ai-card mb-4">
        <div class="row row--between" style="gap:12px;align-items:center;flex-wrap:wrap">
          <div class="row" style="gap:12px;align-items:center;min-width:200px;flex:1">
            ${raw(artIcon('studio-3d', 42))}
            <div>
              <span class="ai-badge">${raw(icon('sparkles', 11))} Knowledge Studio</span>
              <p class="small muted">Turn your highlights, notes, and recalls into flashcards, summaries, or concept maps.</p>
            </div>
          </div>
          <button type="button" class="btn btn--secondary btn--sm" data-open-kstudio>Open Studio</button>
        </div>
      </section>
      <section><div class="section-head"><span class="kicker">Your questions</span><button type="button" class="textbtn" data-newcard style="order:3">${raw(icon('plus', 14))} New</button></div>
        ${cards.length ? html`<ul class="list">${cards.map((c) => html`<li><button type="button" class="item" data-editcard="${c.id}"><div class="grow"><p class="serif clamp-2" style="font-size:var(--t-lead)">${c.q}</p><p class="small muted">${store.bookTitle(c.bookId) ? store.bookTitle(c.bookId) + ' · ' : ''}${!c.dueOn || c.dueOn <= dayKey() ? 'Due' : 'Next ' + c.dueOn}</p></div></button></li>`)}</ul>`
          : emptyState({ art: 'cards', title: 'No questions yet', text: 'After a session, write a question yourself or generate review cards from your notes in Knowledge Studio.', cta: 'Write a question', ctaAttr: 'data-newcard' })}</section>
      <section><div class="section-head"><span class="kicker">What you remembered</span><button type="button" class="textbtn" data-newrecall style="order:3">${raw(icon('plus', 14))} Add</button></div>
        ${memoryItems.length ? html`<ul class="feed">${memoryItems.slice(0, 30).map((it) => {
          const bid = it.r?.bookId ?? it.v?.bookId ?? null;
          const title = it.v?.title || it.r?.title || '';
          const meta = `${fmtDate(it.at)}${it.r?.understood ? ' · understood' : ''}${it.v ? ' · voice' : ''}`;
          return html`<li><div class="entry">
            <div class="row row--between" style="gap:8px">
              <span class="kicker">${it.v ? raw(icon('mic', 13)) : ''} ${meta}</span>
              <div class="row" style="gap:12px">
                ${it.r ? html`<button type="button" class="textbtn" data-editrecall="${it.r.id}">Edit</button>`
                  : html`<button type="button" class="textbtn" data-editvoice="${it.v.id}">Edit</button>`}
                ${it.v ? html`<button type="button" class="textbtn textbtn--danger" data-delvoice="${it.v.id}">Delete audio</button>` : ''}
              </div>
            </div>
            ${title ? html`<h3 class="entry__title">${title}</h3>` : ''}
            ${it.r?.text ? html`<p class="entry__body clamp-4">${it.r.text}</p>` : ''}
            ${it.v ? voicePlayerHTML(it.v) : ''}
            ${bid && store.bookTitle(bid) ? html`<span class="small muted truncate">${store.bookTitle(bid)}</span>` : ''}
          </div></li>`;
        })}</ul>`
          : html`<p class="muted small">After a reading session you’ll be invited to write or record what stayed with you. Your reflections collect here.</p><button type="button" class="btn btn--secondary btn--sm mt-3" data-newrecall>${raw(icon('lightbulb', 16))}Recall something now</button>`}</section>`);
    bindPlayersIn(body);
  }

  async function renderSessions() {
    clearPlayers();
    const m = await import('./study-history.js');
    if (seg !== 'sessions') return; // the user switched tabs while the module loaded
    setHTML(body, m.renderSessionsTab(sess));
  }

  function render() { segState(); if (seg === 'recall') renderRecall(); else if (seg === 'sessions') renderSessions(); else renderEntries(); }
  render();
  ctx.onData(() => { if (document.activeElement && document.activeElement.id === 'jr-q') return; render(); }, ['notes', 'highlights', 'recalls', 'cards', 'sessions', 'books', 'studySessions', 'voiceNotes']);

  delegate(root, 'click', '[data-seg]', (_e, el) => { seg = el.dataset.seg; history.replaceState(null, '', seg === 'recall' ? '#/journal/recall' : seg === 'sessions' ? '#/journal/sessions' : '#/journal'); render(); });
  delegate(root, 'click', '[data-new]', () => openEntryEditor({ bookId: bookFilter || null }));
  delegate(root, 'click', '[data-open-kstudio]', async () => { const m = await import('./ai-studio.js'); m.openKnowledgeStudio({ bookId: bookFilter || null }); });
  delegate(root, 'click', '[data-edit]', (_e, el) => openEntryEditor({ entry: store.S.notes.get(el.dataset.edit) }));
  delegate(root, 'click', '[data-kind]', (_e, el) => { kind = el.dataset.kind; renderEntries(); });
  delegate(root, 'click', '[data-clear]', () => { q = ''; renderEntries(); });
  delegate(root, 'click', '[data-another]', () => { reviveSeed = Math.floor(Math.random() * 1e6); renderEntries(); });
  delegate(root, 'click', '[data-open-hl]', (_e, el) => {
    const h = store.S.highlights.get(el.dataset.openHl); if (!h) return;
    try { sessionStorage.setItem('bn.jump', JSON.stringify({ bookId: h.bookId, cfi: h.cfiRange })); } catch { /* ignore */ }
    location.hash = '#/read/' + h.bookId;
  });
  root.addEventListener('change', (e) => { if (e.target.id === 'jr-book') { bookFilter = e.target.value; renderEntries(); } });
  const onSearch = debounce(() => { const el = $('#jr-q', body); renderEntries(); const n = $('#jr-q', body); if (n && el) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 180);
  root.addEventListener('input', (e) => { if (e.target.id === 'jr-q') { q = e.target.value; onSearch(); } });

  delegate(root, 'click', '[data-sfilter]', (_e, el) => { sess.filter = el.dataset.sfilter; sess.limit = 50; renderSessions(); });
  delegate(root, 'click', '[data-smore]', () => { sess.limit += 50; renderSessions(); });
  delegate(root, 'click', '[data-session]', async (_e, el) => (await import('./study-history.js')).openSessionDetail(el.dataset.session));

  const R = () => import('./recall.js');
  delegate(root, 'click', '[data-review]', async () => (await R()).openReview());
  delegate(root, 'click', '[data-newcard]', async () => (await R()).openCardForm({ bookId: bookFilter || null }));
  delegate(root, 'click', '[data-editcard]', async (_e, el) => (await R()).openCardForm({ card: store.S.cards.get(el.dataset.editcard) }));
  delegate(root, 'click', '[data-newrecall]', async () => (await R()).openRecallForm({ bookId: bookFilter || null }));
  delegate(root, 'click', '[data-editrecall]', async (_e, el) => {
    const r = store.S.recalls.get(el.dataset.editrecall);
    if (r) (await R()).openRecallForm({ recall: r, bookId: r.bookId });
  });
  delegate(root, 'click', '[data-editvoice]', async (_e, el) => {
    const v = store.S.voiceNotes.get(el.dataset.editvoice);
    if (v) (await R()).openRecallForm({ voiceNote: v, bookId: v.bookId });
  });
  delegate(root, 'click', '[data-delvoice]', async (_e, el) => {
    const id = el.dataset.delvoice;
    const v = store.S.voiceNotes.get(id); if (!v) return;
    const blob = await store.getAudioBlob(id);
    await store.deleteVoiceReflection(id);
    undoToast('Voice reflection deleted.', async () => {
      if (blob) await store.restoreVoiceReflection(v, blob);
      else await store.upsert('voiceNotes', v);
      if (v.recallId && store.S.recalls.has(v.recallId)) {
        const rec = store.S.recalls.get(v.recallId);
        await store.upsert('recalls', { ...rec, voiceId: v.id });
      }
    });
  });
  delegate(root, 'click', '[data-recall-session]', async (_e, el) => {
    const sid = el.dataset.recallSession;
    const kindS = el.dataset.skind;
    if (kindS === 'study') {
      const st = store.S.studySessions.get(sid);
      if (!st) return;
      (await R()).openRecallForm({
        bookId: st.bookId,
        studySessionId: st.id,
        intro: {
          mins: Math.max(1, Math.round((st.activeSeconds || 0) / 60)),
          book: st.bookId ? store.bookById(st.bookId) : null,
          completed: true,
          pages: StudyTracker.countedPages(st),
        },
      });
    } else {
      const s = store.S.sessions.get(sid);
      if (!s) return;
      (await R()).openRecallForm({
        bookId: s.bookId,
        sessionId: s.id,
        intro: {
          mins: Math.max(1, Math.round((s.seconds || 0) / 60)),
          book: s.bookId ? store.bookById(s.bookId) : null,
          completed: s.completed,
        },
      });
    }
  });
}
