/* BookNest 2.0 — Integrated AI learning workflows (Ask Your Book, Knowledge Studio, Understand Check, Reading Intelligence).
   Calls server-side Gemini proxy routes via js/ai.js. Never fakes answers when offline or unconfigured. */

import { html, raw, $, setHTML, dayKey, addDays, excerpt } from '../util.js';
import { icon, artIcon } from '../icons.js';
import * as store from '../store.js';
import * as ai from '../ai.js';
import * as chimes from '../chimes.js';
import { openSheet, toast, bindAutoGrow } from '../ui.js';
import { bookOptions } from '../widgets.js';

function aiErrorHTML(err) {
  const isCfg = ai.isConfigError(err);
  const isOff = err?.code === 'offline';
  return html`
    <div class="notice ${isCfg || isOff ? 'notice--info' : 'notice--error'}">
      ${raw(icon(isOff ? 'wifi-off' : isCfg ? 'info' : 'alert', 18))}
      <div>
        <strong>${isOff ? 'Offline right now' : isCfg ? 'AI not configured on server' : 'Couldn’t complete that request'}</strong>
        <div class="small mt-1">${err?.message || 'Please try again in a moment.'}</div>
      </div>
    </div>
  `;
}

function gatherBookNotes(bookId, max = 10) {
  if (!bookId) return [];
  const hls = store.list('highlights').filter((h) => h.bookId === bookId).slice(0, 6).map((h) => h.note ? `${h.text} — ${h.note}` : h.text);
  const nts = store.list('notes').filter((n) => n.bookId === bookId).slice(0, 6).map((n) => [n.title, n.quote, n.body].filter(Boolean).join(': '));
  return [...hls, ...nts].map((s) => String(s || '').trim()).filter(Boolean).slice(0, max);
}

function gatherBookRecalls(bookId, max = 10) {
  if (!bookId) return [];
  return store.list('recalls')
    .filter((r) => r.bookId === bookId && r.text)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, max)
    .map((r) => (r.title ? `${r.title}: ${r.text}` : r.text).slice(0, 600));
}

/* ---------- 1. Ask Your Book (grounded Q&A sheet) ---------- */
export function openAskBook({ bookId = null, getExcerpt = null, locatorLabel = '' } = {}) {
  const b = bookId ? store.bookById(bookId) : null;
  let busy = false;
  let answer = null;
  let lastError = null;
  let lastQuestion = '';
  let excerptText = '';
  let excerptLoaded = false;

  const sheet = openSheet({
    title: 'Ask your book',
    tall: true,
    body: html`<div id="ask-root" class="stack"></div>`,
  });
  const host = $('#ask-root', sheet.el);

  async function ensureExcerpt() {
    if (excerptLoaded) return excerptText;
    excerptLoaded = true;
    if (typeof getExcerpt === 'function') {
      try {
        const res = await getExcerpt();
        excerptText = typeof res === 'string' ? res : (res?.text || '');
      } catch { excerptText = ''; }
    }
    return excerptText;
  }

  function draw() {
    const notesCount = bookId ? gatherBookNotes(bookId, 20).length : 0;
    const contextDesc = excerptText
      ? `Grounded in ${locatorLabel || 'current page'}${notesCount ? ` + ${notesCount} saved note${notesCount === 1 ? '' : 's'}` : ''}.`
      : notesCount
        ? `Using your ${notesCount} saved highlight${notesCount === 1 ? '' : 's'}/note${notesCount === 1 ? '' : 's'} for this book.`
        : b ? 'No page text extracted yet — answers will distinguish clearly what is broader context.' : 'Choose a question about this book.';

    setHTML(host, html`
      <div class="ai-card">
        <div class="ai-card__head">
          ${raw(artIcon('ask-3d', 44))}
          <div>
            <span class="ai-badge">${raw(icon('sparkles', 12))} Grounded companion</span>
            <h3 class="ai-card__title">${b ? b.title : 'Your book'}</h3>
            <p class="ai-card__sub">${contextDesc}</p>
          </div>
        </div>
        <form id="ask-form" class="stack mt-3" novalidate>
          <textarea class="textarea" name="q" rows="2" maxlength="700" placeholder="Ask about a paragraph, term, argument, or idea…" autofocus>${lastQuestion}</textarea>
          <div class="row row--between" style="gap:10px;flex-wrap:wrap">
            <button type="submit" class="btn btn--primary btn--sm" ${busy ? 'disabled' : ''}>${raw(icon('send', 15))}${busy ? 'Thinking…' : 'Ask question'}</button>
            ${answer ? html`<button type="button" class="btn btn--secondary btn--sm" data-save-note>${raw(icon('journal', 15))}Save to journal</button>` : ''}
          </div>
        </form>
        ${!answer && !busy ? html`
          <div class="ai-chips">
            <button type="button" class="ai-chip" data-chip="Explain the main idea on this page simply.">Explain main idea</button>
            <button type="button" class="ai-chip" data-chip="What key term or concept should I remember here?">Key term to remember</button>
            <button type="button" class="ai-chip" data-chip="Give one real-life example of this idea.">Real-life example</button>
          </div>
        ` : ''}
      </div>

      ${busy ? html`<div class="working"><div class="spinner"></div><span class="small muted">Reading context and preparing an answer…</span></div>` : ''}
      ${lastError ? aiErrorHTML(lastError) : ''}

      ${answer ? html`
        <div class="ai-card rise">
          <div class="row row--between" style="gap:8px;align-items:center">
            <span class="ai-badge">${answer.sourceStatus}</span>
          </div>
          <p class="mt-2" style="white-space:pre-line;line-height:1.58">${answer.answer}</p>
          ${answer.evidenceQuote ? html`<blockquote class="ai-quote">“${answer.evidenceQuote}”</blockquote>` : ''}
          ${answer.followUps?.length ? html`
            <div class="ai-chips">
              ${answer.followUps.map((fq) => html`<button type="button" class="ai-chip" data-chip="${fq}">${fq}</button>`)}
            </div>
          ` : ''}
        </div>
      ` : ''}
    `);

    const ta = $('textarea[name="q"]', host);
    if (ta) bindAutoGrow(ta, 180);
  }

  async function submitQuestion(qText) {
    const clean = String(qText || '').trim();
    if (clean.length < 3) { toast('Write a short question first.'); return; }
    lastQuestion = clean;
    busy = true;
    lastError = null;
    draw();
    await ensureExcerpt();
    try {
      answer = await ai.askBook({
        bookTitle: b?.title || '',
        author: b?.author || '',
        locator: locatorLabel,
        excerpt: excerptText.slice(0, 8000),
        question: clean,
        notes: gatherBookNotes(bookId, 10),
      });
    } catch (e) {
      lastError = e;
    } finally {
      busy = false;
      draw();
    }
  }

  ensureExcerpt().then(() => { if (!busy && !answer) draw(); });
  draw();

  host.addEventListener('submit', (e) => {
    if (e.target.id !== 'ask-form') return;
    e.preventDefault();
    submitQuestion(e.target.q.value);
  });

  host.addEventListener('click', async (e) => {
    const chip = e.target.closest('[data-chip]');
    if (chip) {
      submitQuestion(chip.dataset.chip);
      return;
    }
    if (e.target.closest('[data-save-note]') && answer) {
      const ok = await store.upsert('notes', {
        bookId,
        kind: 'note',
        title: lastQuestion.slice(0, 90),
        quote: answer.evidenceQuote || '',
        body: answer.answer,
      });
      if (ok) {
        chimes.playSuccessChime();
        toast('Saved answer to your Journal.');
      }
    }
  });

  return sheet;
}

/* ---------- 2. Knowledge Studio (Flashcards, Summary, Takeaways, Concept Map) ---------- */
export function openKnowledgeStudio({ bookId = null, initialMode = 'flashcards', initialText = '' } = {}) {
  const books = store.activeBooks();
  let selectedBookId = bookId || books[0]?.id || null;
  let mode = initialMode;
  let customText = initialText;
  let busy = false;
  let result = null;
  let lastError = null;
  let savedSet = new Set();

  const MODES = [
    ['flashcards', 'Flashcards'],
    ['summary', 'Summary'],
    ['takeaways', 'Takeaways'],
    ['concept_map', 'Concept map'],
  ];

  const sheet = openSheet({
    title: 'Knowledge Studio',
    tall: true,
    body: html`<div id="ks-root" class="stack"></div>`,
  });
  const host = $('#ks-root', sheet.el);

  function draw() {
    const b = selectedBookId ? store.bookById(selectedBookId) : null;
    const notes = gatherBookNotes(selectedBookId, 20);
    const recalls = gatherBookRecalls(selectedBookId, 12);

    setHTML(host, html`
      <div class="ai-card">
        <div class="ai-card__head">
          ${raw(artIcon('studio-3d', 46))}
          <div>
            <span class="ai-badge">${raw(icon('sparkles', 12))} Knowledge Studio</span>
            <h3 class="ai-card__title">Turn reading into lasting knowledge</h3>
            <p class="ai-card__sub">Works from your real highlights, notes, recall reflections, or a pasted excerpt.</p>
          </div>
        </div>

        ${books.length ? html`
          <label class="field mt-3">
            <span class="field__label">Book</span>
            <select class="select" id="ks-book">${bookOptions(books, selectedBookId, { none: 'No particular book' })}</select>
          </label>
        ` : ''}

        <p class="small muted mt-2">Found: <strong>${notes.length}</strong> note${notes.length === 1 ? '' : 's'}/highlight${notes.length === 1 ? '' : 's'} · <strong>${recalls.length}</strong> recall${recalls.length === 1 ? '' : 's'}.</p>

        <div class="seg mt-3" role="group" aria-label="Output format">
          ${MODES.map(([id, label]) => html`<button type="button" data-mode="${id}" aria-pressed="${id === mode}">${label}</button>`)}
        </div>

        <label class="field mt-3">
          <span class="field__label">Additional excerpt (optional)</span>
          <textarea class="textarea" id="ks-text" rows="3" maxlength="8000" placeholder="Paste a paragraph or chapter notes to include…">${customText}</textarea>
        </label>

        <button type="button" class="btn btn--primary btn--block mt-3" data-generate ${busy ? 'disabled' : ''}>
          ${raw(icon('sparkles', 17))}${busy ? 'Generating…' : `Create ${MODES.find((m) => m[0] === mode)?.[1] || 'study aid'}`}
        </button>
      </div>

      ${busy ? html`<div class="working"><div class="spinner"></div><span class="small muted">Shaping your notes into study material…</span></div>` : ''}
      ${lastError ? aiErrorHTML(lastError) : ''}

      ${result ? renderResult(result, b) : ''}
    `);
  }

  function renderResult(res) {
    if (res.mode === 'flashcards') {
      const cards = res.cards || [];
      return html`
        <div class="ai-card stack rise">
          <div class="row row--between" style="gap:8px;align-items:center">
            <h3 class="ai-card__title">${res.title}</h3>
            <button type="button" class="btn btn--primary btn--sm" data-save-all-cards>${raw(icon('plus', 15))}Save all (${cards.length})</button>
          </div>
          ${cards.map((c, idx) => html`
            <div class="ai-concept">
              <p class="serif" style="font-size:1rem"><strong>Q:</strong> ${c.q}</p>
              <p class="mt-1"><strong>A:</strong> ${c.a}</p>
              <div class="mt-2">
                <button type="button" class="btn btn--secondary btn--sm" data-save-card="${idx}" ${savedSet.has(idx) ? 'disabled' : ''}>
                  ${savedSet.has(idx) ? raw(icon('check', 14)) : raw(icon('plus', 14))}${savedSet.has(idx) ? 'Saved to review' : 'Add to review'}
                </button>
              </div>
            </div>
          `)}
        </div>
      `;
    }
    if (res.mode === 'summary') {
      return html`
        <div class="ai-card stack rise">
          <div class="row row--between" style="gap:8px;align-items:center">
            <h3 class="ai-card__title">${res.title}</h3>
            <button type="button" class="btn btn--secondary btn--sm" data-save-summary>${raw(icon('journal', 15))}Save note</button>
          </div>
          <p style="line-height:1.6">${res.summary}</p>
          ${res.themes?.length ? html`<ul class="ai-list">${res.themes.map((t) => html`<li>${t}</li>`)}</ul>` : ''}
        </div>
      `;
    }
    if (res.mode === 'takeaways') {
      return html`
        <div class="ai-card stack rise">
          <div class="row row--between" style="gap:8px;align-items:center">
            <h3 class="ai-card__title">${res.title}</h3>
            <button type="button" class="btn btn--secondary btn--sm" data-save-summary>${raw(icon('journal', 15))}Save note</button>
          </div>
          <ul class="ai-list">${(res.items || []).map((t) => html`<li>${t}</li>`)}</ul>
        </div>
      `;
    }
    return html`
      <div class="ai-card stack rise">
        <div class="row row--between" style="gap:8px;align-items:center">
          <h3 class="ai-card__title">${res.title}</h3>
          <button type="button" class="btn btn--secondary btn--sm" data-save-summary>${raw(icon('journal', 15))}Save note</button>
        </div>
        ${(res.nodes || []).map((n) => html`
          <div class="ai-concept">
            <h4>${n.concept}</h4>
            <p>${n.note}</p>
            ${n.links?.length ? html`<div class="ai-concept__links">${n.links.map((l) => html`<span>${l}</span>`)}</div>` : ''}
          </div>
        `)}
      </div>
    `;
  }

  draw();

  host.addEventListener('change', (e) => {
    if (e.target.id === 'ks-book') {
      selectedBookId = e.target.value || null;
      result = null;
      savedSet.clear();
      draw();
    }
  });
  host.addEventListener('input', (e) => {
    if (e.target.id === 'ks-text') customText = e.target.value;
  });

  host.addEventListener('click', async (e) => {
    const modeBtn = e.target.closest('[data-mode]');
    if (modeBtn) {
      mode = modeBtn.dataset.mode;
      result = null;
      lastError = null;
      savedSet.clear();
      draw();
      return;
    }

    if (e.target.closest('[data-generate]')) {
      const b = selectedBookId ? store.bookById(selectedBookId) : null;
      busy = true;
      lastError = null;
      savedSet.clear();
      draw();
      try {
        result = await ai.knowledgeStudio({
          mode,
          bookTitle: b?.title || '',
          author: b?.author || '',
          sourceText: customText.slice(0, 8000),
          notes: gatherBookNotes(selectedBookId, 20),
          recalls: gatherBookRecalls(selectedBookId, 12),
        });
      } catch (err) {
        lastError = err;
      } finally {
        busy = false;
        draw();
      }
      return;
    }

    const saveOne = e.target.closest('[data-save-card]');
    if (saveOne && result?.cards) {
      const idx = Number(saveOne.dataset.saveCard);
      const c = result.cards[idx];
      if (!c) return;
      const ok = await store.upsert('cards', {
        bookId: selectedBookId,
        q: c.q,
        a: c.a,
        box: 1,
        dueOn: addDays(dayKey(), 1),
        lastReviewedAt: null,
        reviews: 0,
      });
      if (ok) {
        savedSet.add(idx);
        chimes.playSuccessChime();
        toast('Question added to your review deck.');
        draw();
      }
      return;
    }

    if (e.target.closest('[data-save-all-cards]') && result?.cards) {
      let count = 0;
      for (let i = 0; i < result.cards.length; i++) {
        if (savedSet.has(i)) continue;
        const c = result.cards[i];
        const ok = await store.upsert('cards', {
          bookId: selectedBookId,
          q: c.q,
          a: c.a,
          box: 1,
          dueOn: addDays(dayKey(), 1),
          lastReviewedAt: null,
          reviews: 0,
        });
        if (ok) { savedSet.add(i); count++; }
      }
      if (count) {
        chimes.playSuccessChime();
        toast(`Saved ${count} flashcard${count === 1 ? '' : 's'} to Review.`);
        draw();
      }
      return;
    }

    if (e.target.closest('[data-save-summary]') && result) {
      let bodyText = '';
      if (result.mode === 'summary') {
        bodyText = [result.summary, result.themes?.length ? '\nThemes:\n• ' + result.themes.join('\n• ') : ''].filter(Boolean).join('\n');
      } else if (result.mode === 'takeaways') {
        bodyText = (result.items || []).map((t) => `• ${t}`).join('\n');
      } else if (result.mode === 'concept_map') {
        bodyText = (result.nodes || []).map((n) => `${n.concept}: ${n.note}${n.links?.length ? ` [${n.links.join(', ')}]` : ''}`).join('\n\n');
      }
      const ok = await store.upsert('notes', {
        bookId: selectedBookId,
        kind: 'lesson',
        title: result.title || 'Knowledge Studio note',
        body: bodyText,
      });
      if (ok) {
        chimes.playSuccessChime();
        toast('Saved to your Journal.');
      }
    }
  });

  return sheet;
}

/* ---------- 3. Understand Check renderer for Recall sheet ---------- */
export function renderUnderstandResultHTML(res, { cardSaved = false } = {}) {
  return html`
    <div class="ai-card stack rise mt-3">
      <div class="row row--between" style="gap:10px;align-items:center">
        <div class="row" style="gap:10px;align-items:center">
          ${raw(artIcon('check-3d', 36))}
          <div>
            <span class="ai-badge">Understand Check</span>
            <h4 class="ai-card__title">${res.verdict}</h4>
          </div>
        </div>
        <div class="ai-score">${res.score}<small>/10</small></div>
      </div>
      ${res.groundNote ? html`<p class="small muted">${res.groundNote}</p>` : ''}
      ${res.strengths?.length ? html`<div><span class="kicker">What came through</span><ul class="ai-list">${res.strengths.map((s) => html`<li>${s}</li>`)}</ul></div>` : ''}
      ${res.gaps?.length ? html`<div><span class="kicker">Worth revisiting</span><ul class="ai-list">${res.gaps.map((g) => html`<li>${g}</li>`)}</ul></div>` : ''}
      ${res.refinement ? html`<div class="ai-quote">${res.refinement}</div>` : ''}
      ${res.suggestedCard ? html`
        <div class="ai-concept">
          <span class="kicker">Suggested review question</span>
          <p class="serif mt-1"><strong>${res.suggestedCard.q}</strong></p>
          <p class="small muted mt-1">${res.suggestedCard.a}</p>
          <button type="button" class="btn btn--secondary btn--sm mt-2" data-uc-save-card ${cardSaved ? 'disabled' : ''}>
            ${cardSaved ? raw(icon('check', 14)) : raw(icon('plus', 14))}${cardSaved ? 'Added to review' : 'Add to review deck'}
          </button>
        </div>
      ` : ''}
    </div>
  `;
}

export { aiErrorHTML };
