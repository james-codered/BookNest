/* Book detail — status, progress, and everything attached to one book. */

import { html, raw, esc, $, $$, delegate, setHTML, bytes, fmtDate, fmtKey, excerpt, pickFile, clamp, softBreak } from '../util.js';
import { icon } from '../icons.js';
import * as store from '../store.js';
import * as timer from '../timer.js';
import * as stats from '../stats.js';
import { getSettings } from '../settings.js';
import { coverHTML, hydrateCovers, bar, locationText, statusWord, openSheet, confirmDialog, toast, undoToast } from '../ui.js';
import { voicePlayerHTML } from '../widgets.js';
import { bindAudioPlayer } from '../voice.js';
import { inspectFile, ImportError } from '../importer.js';
import { EngineError } from '../engines.js';
import { openBookForm } from './book-form.js';

const KIND = { reflection: 'Reflection', lesson: 'Lesson', quote: 'Quotation', note: 'Note' };

export function mount(root, [id], ctx) {
  if (!store.bookById(id) || store.bookById(id).removedAt) {
    root.innerHTML = `<div class="page"><a class="backlink" href="#/library">${icon('chevron-left', 18)}Library</a><div class="empty"><h3>This book isn’t in your library</h3><p>It may have been removed.</p><a class="btn btn--primary" href="#/library">Back to library</a></div></div>`;
    return;
  }
  root.innerHTML = '<div class="page book" id="bk"></div>';
  const page = $('#bk', root);
  let playerCleanups = [];
  const clearPlayers = () => { playerCleanups.splice(0).forEach((fn) => { try { fn(); } catch { /* ignore */ } }); };
  ctx.cleanup(clearPlayers);

  function render() {
    clearPlayers();
    const b = store.bookById(id);
    if (!b || b.removedAt) { location.hash = '#/library'; return; }
    const bookmarks = store.list('bookmarks').filter((x) => x.bookId === id).sort((a, c) => (a.progress || 0) - (c.progress || 0));
    const highlights = store.list('highlights').filter((x) => x.bookId === id).sort((a, c) => a.createdAt - c.createdAt);
    const notes = store.list('notes').filter((x) => x.bookId === id).sort((a, c) => c.updatedAt - a.updatedAt);
    const recalls = store.list('recalls').filter((x) => x.bookId === id).sort((a, c) => c.createdAt - a.createdAt);
    const voiceNotes = store.list('voiceNotes').filter((x) => x.bookId === id).sort((a, c) => c.createdAt - a.createdAt);
    const plan = store.list('plans').find((p) => p.bookId === id && p.status === 'active');
    const secs = stats.readingActivity(store.list('sessions'), store.list('studySessions'), { bookId: id }).totalSeconds;
    const readable = !!b.fileId;
    const canTrack = !b.format; // manual book

    setHTML(page, html`
      <div class="row row--between"><a class="backlink" href="#/library">${raw(icon('chevron-left', 18))}Library</a>
        <button type="button" class="iconbtn" data-more aria-label="More actions">${raw(icon('more', 22))}</button></div>

      <section class="book__head">
        <div class="book__cover">${coverHTML(b)}</div>
        <div class="book__info">
          ${statusWord(b.status)}
          <h1 class="book__title">${softBreak(b.title)}</h1>
          ${b.author ? html`<p class="muted">${b.author}</p>` : ''}
          <p class="small muted mt-2">${[b.category, b.format ? b.format.toUpperCase() : 'Paper / external'].filter(Boolean).join(' · ')}</p>
        </div>
      </section>

      <section class="book__progress">
        ${bar(b.progress)}
        <div class="row row--between small muted mt-2"><span>${locationText(b)}</span><span>${secs ? `${Math.round(secs / 60)} min read` : ''}</span></div>
      </section>

      <div class="book__actions">
        ${readable ? html`<a class="btn btn--primary btn--lg btn--block" href="#/read/${b.id}">${raw(icon('book-open', 20))}${b.progress > 0 && b.status !== 'completed' ? 'Continue reading' : b.status === 'completed' ? 'Read again' : 'Start reading'}</a>`
          : b.needsFile ? html`<button type="button" class="btn btn--primary btn--lg btn--block" data-attach>${raw(icon('file-up', 20))}Attach the ${b.format.toUpperCase()} file</button>`
          : canTrack ? html`<button type="button" class="btn btn--primary btn--lg btn--block" data-progress>${raw(icon('pencil', 20))}Update progress</button>` : ''}
        <div class="row" style="gap:var(--s3)">
          <button type="button" class="btn btn--secondary grow" data-session>${raw(icon('timer', 18))}Start a session</button>
          <button type="button" class="btn btn--secondary grow" data-note>${raw(icon('pencil', 18))}Write a note</button>
        </div>
        ${b.needsFile ? html`<p class="notice notice--info">${raw(icon('info', 18))}<span>The file isn’t stored on this device (for example after restoring a backup). Attach it again and BookNest picks up exactly where you were.</span></p>` : ''}
      </div>

      <section aria-label="Reading plan">
        <div class="section-head"><span class="kicker">Plan</span></div>
        ${plan ? html`<a class="item" href="#/plan"><div class="grow"><p class="serif" style="font-size:var(--t-lead)">${plan.dailyMinutes} minutes a day${plan.finishBy ? ` · finish by ${fmtKey(plan.finishBy)}` : ''}</p><p class="small muted">See today’s target</p></div>${raw(icon('chevron-right', 18))}</a>`
          : b.status === 'completed' ? html`<p class="muted small">This book is finished.</p>`
          : html`<p class="muted small">Pick a finish date and BookNest splits the book into daily targets.</p><button type="button" class="btn btn--secondary btn--sm mt-3" data-plan>${raw(icon('plus', 16))}Create a plan</button>`}
      </section>

      <section aria-label="Bookmarks">
        <div class="section-head"><span class="kicker">Bookmarks</span><span class="small muted" style="order:3">${bookmarks.length || ''}</span></div>
        ${bookmarks.length ? html`<ul class="list">${bookmarks.map((m) => html`<li><button type="button" class="item" data-jump-bm="${m.id}"><div class="grow"><p class="serif" style="font-size:var(--t-lead)">${m.label}</p><p class="small muted">${fmtDate(m.createdAt)}</p></div>${raw(icon('chevron-right', 18))}</button></li>`)}</ul>`
          : html`<p class="muted small">${readable ? 'Tap the bookmark icon while reading to keep a place.' : 'Bookmarks appear here once you read an imported book.'}</p>`}
      </section>

      ${b.format === 'epub' ? html`<section aria-label="Highlights">
        <div class="section-head"><span class="kicker">Highlights</span><span class="small muted" style="order:3">${highlights.length || ''}</span></div>
        ${highlights.length ? html`<ul class="list">${highlights.slice(0, 6).map((h) => html`<li><button type="button" class="item" data-jump-hl="${h.id}"><span class="hl-dot" style="--c:var(--hl-${h.color})"></span><div class="grow"><p class="serif clamp-3" style="font-size:var(--t-lead)">${h.text}</p>${h.note ? html`<p class="small muted mt-1">${h.note}</p>` : ''}</div></button></li>`)}</ul>${highlights.length > 6 ? html`<p class="small muted mt-3">…and ${highlights.length - 6} more in the reader.</p>` : ''}`
          : html`<p class="muted small">Select text while reading to highlight it.</p>`}
      </section>` : ''}

      <section aria-label="Notes">
        <div class="section-head"><span class="kicker">Notes</span><span class="small muted" style="order:3">${notes.length || ''}</span></div>
        ${notes.length ? html`<ul class="list">${notes.slice(0, 5).map((n) => html`<li><a class="item" href="#/journal" data-open-journal><div class="grow"><span class="kicker">${KIND[n.kind] || 'Note'}${n.locator && n.locator.page ? ` · p. ${n.locator.page}` : ''}</span><p class="serif clamp-2" style="font-size:var(--t-lead)">${excerpt(n.quote || n.body || n.title, 150)}</p></div></a></li>`)}</ul>${notes.length > 5 ? html`<a class="textbtn" href="#/journal" data-open-journal>All ${notes.length} notes in Journal</a>` : ''}`
          : html`<p class="muted small">Reflections, lessons and quotations for this book will gather here.</p>`}
      </section>

      <section aria-label="Recall">
        <div class="section-head"><span class="kicker">What you remember</span><span class="small muted" style="order:3">${recalls.length + voiceNotes.length || ''}</span></div>
        ${(() => {
          const pairedV = new Set();
          const items = [];
          for (const r of recalls) {
            const v = r.voiceId ? store.S.voiceNotes.get(r.voiceId) : null;
            if (v) pairedV.add(v.id);
            items.push({ at: r.createdAt || 0, r, v });
          }
          for (const v of voiceNotes) {
            if (pairedV.has(v.id) || (v.recallId && store.S.recalls.get(v.recallId))) continue;
            items.push({ at: v.createdAt || 0, r: null, v });
          }
          items.sort((a, c) => c.at - a.at);
          return items.length
            ? html`<ul class="list">${items.slice(0, 5).map((it) => html`<li><div class="item"><div class="grow">
                <div class="row row--between" style="gap:8px">
                  <span class="kicker">${it.v ? raw(icon('mic', 12)) : ''} ${fmtDate(it.at)}${it.r?.understood ? ' · understood' : ''}${it.v ? ' · voice' : ''}</span>
                  <div class="row" style="gap:10px">
                    ${it.r ? html`<button type="button" class="textbtn" data-editrecall="${it.r.id}">Edit</button>`
                      : html`<button type="button" class="textbtn" data-editvoice="${it.v.id}">Edit</button>`}
                    ${it.v ? html`<button type="button" class="textbtn textbtn--danger" data-delvoice="${it.v.id}">Delete</button>` : ''}
                  </div>
                </div>
                ${it.v?.title || it.r?.title ? html`<p class="small" style="font-weight:600;margin-top:4px">${it.v?.title || it.r?.title}</p>` : ''}
                ${it.r?.text ? html`<p class="serif clamp-3" style="font-size:var(--t-lead)">${excerpt(it.r.text || it.r.keyIdea || it.r.remembered, 140)}</p>` : ''}
                ${it.v ? voicePlayerHTML(it.v) : ''}
              </div></div></li>`)}</ul>`
            : html`<p class="muted small">After a reading session, write or speak what stayed with you. It’s the best way to keep it.</p>`;
        })()}
        <div class="row mt-3" style="gap:10px;flex-wrap:wrap">
          <button type="button" class="btn btn--secondary btn--sm" data-recall>${raw(icon('lightbulb', 16))}Recall something now</button>
          <button type="button" class="btn btn--secondary btn--sm" data-ask-book>${raw(icon('sparkles', 16))}Ask your book</button>
          <button type="button" class="btn btn--secondary btn--sm" data-kstudio>${raw(icon('layers', 16))}Knowledge Studio</button>
        </div>
      </section>

      ${b.fileId ? html`<section aria-label="Stored file"><div class="section-head"><span class="kicker">File</span></div>
        <p class="small muted">${b.fileName} · ${bytes(b.fileSize)}. Stored privately in this browser.</p>
        <button type="button" class="textbtn textbtn--danger" data-remove-file>Remove stored file…</button></section>` : ''}
    `);
    for (const wrap of $$('.voice-player[data-vp-id]', page)) {
      const vid = wrap.dataset.vpId;
      const v = store.S.voiceNotes.get(vid);
      if (!v || v.audioMissing) continue;
      playerCleanups.push(bindAudioPlayer(wrap, {
        loadBlob: () => store.getAudioBlob(vid),
        durationSec: v.durationSec || 0,
      }));
    }
    hydrateCovers(page);
  }
  render();
  ctx.onData(render, ['books', 'notes', 'bookmarks', 'highlights', 'recalls', 'voiceNotes', 'plans', 'sessions', 'studySessions']);

  const book = () => store.bookById(id);
  const jumpTo = (obj) => { try { sessionStorage.setItem('bn.jump', JSON.stringify({ bookId: id, ...obj })); } catch { /* ignore */ } location.hash = '#/read/' + id; };

  delegate(page, 'click', '[data-more]', () => openMore(book()));
  delegate(page, 'click', '[data-attach]', () => attachFlow(book()));
  delegate(page, 'click', '[data-progress]', () => openProgressSheet(book()));
  delegate(page, 'click', '[data-plan]', async () => { const m = await import('./plan.js'); m.openPlanForm({ bookId: id }); });
  delegate(page, 'click', '[data-recall]', async () => { const m = await import('./recall.js'); m.openRecallForm({ bookId: id }); });
  delegate(page, 'click', '[data-ask-book]', async () => { const m = await import('./ai-studio.js'); m.openAskBook({ bookId: id }); });
  delegate(page, 'click', '[data-kstudio]', async () => { const m = await import('./ai-studio.js'); m.openKnowledgeStudio({ bookId: id }); });
  delegate(page, 'click', '[data-editrecall]', async (_e, el) => { const r = store.S.recalls.get(el.dataset.editrecall); if (r) (await import('./recall.js')).openRecallForm({ recall: r, bookId: id }); });
  delegate(page, 'click', '[data-editvoice]', async (_e, el) => { const v = store.S.voiceNotes.get(el.dataset.editvoice); if (v) (await import('./recall.js')).openRecallForm({ voiceNote: v, bookId: id }); });
  delegate(page, 'click', '[data-delvoice]', async (_e, el) => {
    const vid = el.dataset.delvoice;
    const v = store.S.voiceNotes.get(vid); if (!v) return;
    const blob = await store.getAudioBlob(vid);
    await store.deleteVoiceReflection(vid);
    undoToast('Voice reflection deleted.', async () => {
      if (blob) await store.restoreVoiceReflection(v, blob);
      else await store.upsert('voiceNotes', v);
      if (v.recallId && store.S.recalls.has(v.recallId)) {
        const rec = store.S.recalls.get(v.recallId);
        await store.upsert('recalls', { ...rec, voiceId: v.id });
      }
    });
  });
  delegate(page, 'click', '[data-note]', async () => { const m = await import('./journal.js'); m.openEntryEditor({ bookId: id }); });
  delegate(page, 'click', '[data-open-journal]', () => { try { sessionStorage.setItem('bn.jfilter', id); } catch { /* ignore */ } });
  delegate(page, 'click', '[data-session]', () => {
    const b = book();
    if (timer.isActive()) { toast('A session is already running.'); location.hash = b.fileId ? '#/read/' + id : '#/plan'; return; }
    timer.start({ minutes: getSettings().lastTimerMinutes, bookId: id });
    if (b.fileId) location.hash = '#/read/' + id; else toast('Session started. Find it in Plan.', { action: 'Open', onAction: () => { location.hash = '#/plan'; } });
  });
  delegate(page, 'click', '[data-jump-bm]', (_e, el) => { const m = store.S.bookmarks.get(el.dataset.jumpBm); if (m) jumpTo(m.type === 'pdf' ? { page: m.page } : { cfi: m.cfi }); });
  delegate(page, 'click', '[data-jump-hl]', (_e, el) => { const h = store.S.highlights.get(el.dataset.jumpHl); if (h) jumpTo({ cfi: h.cfiRange }); });
  delegate(page, 'click', '[data-remove-file]', async () => {
    const b = book();
    const ok = await confirmDialog({ title: 'Remove the stored file?', message: `This frees ${bytes(b.fileSize)} on this device. The book stays in your library with your progress, notes and highlights, and you can attach the file again any time.`, confirmLabel: 'Remove file', danger: true });
    if (ok) { await store.removeFileOnly(id); toast('File removed. Your place is kept.'); }
  });
}

/* ---------- more menu ---------- */
function openMore(b) {
  const done = b.status === 'completed';
  const sheet = openSheet({
    title: b.title,
    body: html`<ul class="menu">
      <li><button type="button" data-a="edit">${raw(icon('pencil', 20))}Edit details</button></li>
      ${!b.format ? html`<li><button type="button" data-a="progress">${raw(icon('target', 20))}Update progress</button></li>` : ''}
      ${done ? html`<li><button type="button" data-a="reopen">${raw(icon('refresh', 20))}Mark as not finished</button></li>`
        : html`<li><button type="button" data-a="finish">${raw(icon('circle-check', 20))}Mark as finished</button></li>`}
      ${b.fileId ? html`<li><button type="button" data-a="replace">${raw(icon('file-up', 20))}Replace the stored file</button></li>` : ''}
      <li><button type="button" class="danger" data-a="delete">${raw(icon('trash', 20))}Remove or delete…</button></li>
    </ul>`,
  });
  sheet.body.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    sheet.close();
    if (a === 'edit') openBookForm({ book: b });
    else if (a === 'progress') openProgressSheet(b);
    else if (a === 'replace') attachFlow(b);
    else if (a === 'finish') { await store.setStatus(b.id, 'completed'); finishedPrompt(b); }
    else if (a === 'reopen') { await store.setStatus(b.id, 'reading'); toast('Moved back to Reading.'); }
    else if (a === 'delete') openDelete(b);
  });
}

export function finishedPrompt(b) {
  toast('Marked as finished. Well done.', { action: 'Reflect', duration: 8000, onAction: async () => { const m = await import('./journal.js'); m.openEntryEditor({ bookId: b.id, kind: 'reflection', title: `What I take from ${b.title}` }); } });
}

function openDelete(b) {
  const sheet = openSheet({
    title: 'Remove this book?',
    body: html`<p class="dialog-text">Choose how much to remove. Your reading time history is always kept.</p>
      <ul class="menu mt-4">
        <li><button type="button" data-a="soft">${raw(icon('layers', 20))}<span><strong>Remove from library</strong><small>Deletes the book file and cover. Keeps your notes, highlights and recalled lessons.</small></span></button></li>
        <li><button type="button" class="danger" data-a="hard">${raw(icon('trash', 20))}<span><strong>Delete everything about it</strong><small>Also deletes its notes, highlights, bookmarks, recall and plans. Can’t be undone.</small></span></button></li>
      </ul>`,
  });
  sheet.body.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    if (a === 'soft') { sheet.close(); await store.removeBookKeepNotes(b.id); toast('Removed from your library. Notes kept.'); location.hash = '#/library'; }
    else if (a === 'hard') {
      sheet.close();
      const n = ['notes', 'highlights', 'bookmarks', 'recalls', 'cards', 'voiceNotes'].reduce((s, k) => s + store.list(k).filter((x) => x.bookId === b.id).length, 0);
      const ok = await confirmDialog({ title: 'Delete permanently?', message: `“${b.title}” and ${n} ${n === 1 ? 'note, reflection, highlight or bookmark' : 'notes, reflections, highlights and bookmarks'} attached to it will be deleted from this device. Reading time history stays. This can’t be undone.`, confirmLabel: 'Delete everything', danger: true });
      if (ok) { await store.deleteBookEverywhere(b.id); toast('Book deleted.'); location.hash = '#/library'; }
    }
  });
}

/* ---------- manual progress ---------- */
export function openProgressSheet(b) {
  const total = b.totalPages || '';
  const cur = b.position && b.position.page ? b.position.page : '';
  const sheet = openSheet({
    title: 'Update progress',
    body: html`<form id="pf" class="stack" novalidate>
      <div class="field-row">
        <label class="field"><span class="field__label">Current page</span><input class="input" name="cur" inputmode="numeric" pattern="[0-9]*" value="${cur}" autofocus></label>
        <label class="field"><span class="field__label">Total pages</span><input class="input" name="tot" inputmode="numeric" pattern="[0-9]*" value="${total}"></label>
      </div><p class="field__hint" id="pf-err" role="alert" style="color:var(--danger)" hidden></p></form>`,
    footer: html`<button type="button" class="btn btn--secondary" data-cancel>Cancel</button><button type="submit" form="pf" class="btn btn--primary">Save</button>`,
  });
  sheet.foot.querySelector('[data-cancel]').addEventListener('click', () => sheet.close());
  const f = $('#pf', sheet.el);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#pf-err', sheet.el); err.hidden = true;
    const cur = f.cur.value.trim(), tot = f.tot.value.trim();
    if (!/^\d{1,6}$/.test(cur) || (tot && !/^[1-9]\d{0,5}$/.test(tot))) { err.textContent = 'Please use whole numbers (page numbers above zero).'; err.hidden = false; return; }
    const total = tot ? Number(tot) : null;
    const page = total ? Math.min(Number(cur), total) : Number(cur);
    const progress = total ? clamp(page / total, 0, 1) : b.progress;
    store.savePosition(b.id, { type: 'manual', page }, progress);
    await store.updateBook(b.id, { totalPages: total });
    store.flushPositions();
    sheet.close();
    if (total && page >= total && b.status !== 'completed') toast('You’ve reached the last page.', { action: 'Mark finished', duration: 8000, onAction: async () => { await store.setStatus(b.id, 'completed'); finishedPrompt(b); } });
    else toast('Progress saved.');
  });
}

/* ---------- re-attach / replace a file ---------- */
export async function attachFlow(b) {
  const accept = b.format === 'epub' ? '.epub,application/epub+zip' : '.pdf,application/pdf';
  const file = await pickFile({ accept });
  if (!file) return false;
  const working = openSheet({ title: 'Checking your file', body: html`<div class="working"><div class="spinner"></div><span class="small muted">Making sure it can be read…</span></div>` });
  try {
    const info = await inspectFile(file);
    if (info.format !== b.format) throw new ImportError(`This book was added as ${b.format.toUpperCase()}, but you chose a ${info.format.toUpperCase()} file. Please choose the ${b.format.toUpperCase()} version.`, { code: 'type' });
    await store.attachFile(b.id, new Blob([info.buffer], { type: info.type }), { name: info.name, size: info.size, type: info.type });
    if (info.format === 'pdf' && info.pages && info.pages !== b.totalPages) {
      const page = b.position && b.position.page ? Math.min(b.position.page, info.pages) : 0;
      await store.updateBook(b.id, { totalPages: info.pages, ...(page ? { position: { type: 'pdf', page }, progress: clamp(page / info.pages, 0, 1) } : {}) });
    }
    working.close();
    toast('File attached. Your place is saved.');
    return true;
  } catch (err) {
    working.close();
    const msg = err instanceof ImportError || err instanceof EngineError ? err.message : 'That file couldn’t be attached. ' + ((err && err.message) || '');
    const s = openSheet({ title: 'Couldn’t attach the file', body: html`<div class="notice notice--error">${raw(icon('alert', 18))}<div>${msg}</div></div>`, footer: html`<button type="button" class="btn btn--primary" data-ok>OK</button>` });
    s.foot.addEventListener('click', () => s.close());
    return false;
  }
}
