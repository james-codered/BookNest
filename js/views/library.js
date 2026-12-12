/* Library — a digital bookshelf. Search, filter by status and collection, add / import books. */

import { html, raw, esc, $, delegate, pickFile, setHTML, softBreak } from '../util.js';
import { icon } from '../icons.js';
import * as store from '../store.js';
import { coverHTML, hydrateCovers, bar, statusWord, emptyState, openSheet, toast } from '../ui.js';
import { inspectFile, ImportError } from '../importer.js';
import { EngineError } from '../engines.js';
import { openBookForm } from './book-form.js';

const filters = { q: '', status: 'all', category: '' }; // remembered while the app is open

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function matches(book, q) {
  if (!q) return true;
  const hay = norm(`${book.title} ${book.author} ${book.category}`);
  return norm(q).split(/\s+/).filter(Boolean).every((tok) => hay.includes(tok));
}

export async function mount(root, _p, ctx) {
  root.innerHTML = `<div class="page library">
    <header class="screen-head"><div><h1>Library</h1><p class="sub" id="lib-sub"></p></div>
      <button type="button" class="btn btn--primary btn--sm" data-add aria-label="Add a book">${icon('plus', 18)}Add</button></header>
    <div class="searchbar">${icon('search', 18)}<input class="input" type="search" id="lib-q" placeholder="Search title, author or collection" aria-label="Search library" autocomplete="off" enterkeyhint="search">
      <button type="button" class="iconbtn clear" id="lib-clear" aria-label="Clear search" hidden>${icon('x', 18)}</button></div>
    <div class="tabs mt-4" role="tablist" id="lib-tabs" aria-label="Filter by status"></div>
    <div class="collections" id="lib-cols" role="group" aria-label="Collections" hidden></div>
    <div id="lib-grid" class="mt-5"></div>
  </div>`;
  const q = $('#lib-q', root), clear = $('#lib-clear', root);
  q.value = filters.q; clear.hidden = !filters.q;

  function render() {
    const all = store.activeBooks();
    const counts = { all: all.length, reading: 0, unread: 0, completed: 0 };
    all.forEach((b) => { counts[b.status] = (counts[b.status] || 0) + 1; });
    $('#lib-sub', root).textContent = all.length ? `${all.length} ${all.length === 1 ? 'book' : 'books'}` : 'Your personal shelf';

    setHTML($('#lib-tabs', root), html`${[['all', 'All'], ['reading', 'Reading'], ['unread', 'Unread'], ['completed', 'Finished']].map(([v, l]) =>
      html`<button type="button" role="tab" data-status="${v}" aria-selected="${filters.status === v}">${l}<span class="count">${counts[v] || 0}</span></button>`)}`);

    const cats = Array.from(new Set(all.map((b) => b.category).filter(Boolean))).sort((a, b) => a.localeCompare(b));
    if (filters.category && !cats.includes(filters.category)) filters.category = '';
    const colsEl = $('#lib-cols', root);
    colsEl.hidden = cats.length === 0;
    setHTML(colsEl, html`<button type="button" data-cat="" aria-pressed="${!filters.category}">All collections</button>${cats.map((c) => html`<button type="button" data-cat="${c}" aria-pressed="${filters.category === c}">${c}</button>`)}`);

    let books = all.filter((b) => (filters.status === 'all' || b.status === filters.status) && (!filters.category || b.category === filters.category) && matches(b, filters.q));
    books.sort((a, b) => (b.lastOpenedAt || b.createdAt || 0) - (a.lastOpenedAt || a.createdAt || 0));

    const grid = $('#lib-grid', root);
    if (!all.length) {
      setHTML(grid, emptyState({ art: 'shelf', title: 'Your shelf is empty', text: 'Import a PDF or EPUB you own, or add a book you’re reading on paper.', cta: 'Add your first book', ctaAttr: 'data-add' }));
    } else if (!books.length) {
      setHTML(grid, html`<div class="empty"><h3>No books match</h3><p>${filters.q ? html`Nothing for “${filters.q}”.` : 'Nothing in this view yet.'}</p><button type="button" class="btn btn--secondary" data-reset>Clear filters</button></div>`);
    } else {
      setHTML(grid, html`<ul class="shelf">${books.map((b) => html`<li>
        <a class="shelf-book" href="#/book/${b.id}">
          <div class="shelf-book__cover">${coverHTML(b)}</div>
          <div class="shelf-book__meta">
            <h3 class="clamp-2">${softBreak(b.title)}</h3>
            ${b.author ? html`<p class="small muted truncate">${b.author}</p>` : ''}
            <div class="shelf-book__status">
              ${b.status === 'reading' ? html`<div class="bar" style="--p:${(b.progress || 0).toFixed(3)}"><i></i></div><span class="small muted">${Math.round((b.progress || 0) * 100)}%</span>`
                : b.status === 'completed' ? statusWord('completed') : statusWord('unread')}
              ${b.needsFile ? html`<span class="small faint" title="File not on this device">· no file</span>` : ''}
            </div>
          </div></a></li>`)}</ul>`);
      hydrateCovers(grid);
    }
  }
  render();
  ctx.onData(render, ['books']);

  q.addEventListener('input', () => { filters.q = q.value; clear.hidden = !q.value; render(); });
  clear.addEventListener('click', () => { q.value = ''; filters.q = ''; clear.hidden = true; render(); q.focus(); });
  delegate(root, 'click', '[data-status]', (_e, b) => { filters.status = b.dataset.status; render(); });
  delegate(root, 'click', '[data-cat]', (_e, b) => { filters.category = b.dataset.cat; render(); });
  delegate(root, 'click', '[data-reset]', () => { filters.q = ''; filters.status = 'all'; filters.category = ''; q.value = ''; clear.hidden = true; render(); });
  delegate(root, 'click', '[data-add]', () => openAddBook());
}

/* ---------- add / import ---------- */
export function openAddBook() {
  const sheet = openSheet({
    title: 'Add a book',
    body: html`<ul class="menu">
      <li><button type="button" data-import>${raw(icon('file-up', 22))}<span><strong>Import a PDF or EPUB</strong><small>Read it inside BookNest. Your place is remembered.</small></span></button></li>
      <li><button type="button" data-manual>${raw(icon('pencil', 22))}<span><strong>Add manually</strong><small>Track a paper book or something you read elsewhere.</small></span></button></li>
    </ul><p class="small muted mt-4">Imported files are stored privately in this browser. They are never uploaded anywhere.</p>`,
  });
  sheet.body.addEventListener('click', async (e) => {
    if (e.target.closest('[data-manual]')) { sheet.close(); const b = await openBookForm({}); if (b) location.hash = '#/book/' + b.id; }
    else if (e.target.closest('[data-import]')) {
      const file = await pickFile({ accept: '.pdf,.epub,application/pdf,application/epub+zip' });
      if (!file) return;
      sheet.close();
      const b = await importFile(file);
      if (b) location.hash = '#/book/' + b.id;
    }
  });
}

/** Validate → open the form → store. Shows a progress sheet while the file is checked. */
export async function importFile(file) {
  const working = openSheet({
    title: 'Opening your file',
    body: html`<div class="working"><div class="spinner" aria-hidden="true"></div><div><strong class="truncate" style="display:block;max-width:240px">${file.name}</strong><span class="small muted" id="imp-note">Checking that it can be read…</span></div></div>`,
  });
  let info;
  try { info = await inspectFile(file); }
  catch (err) {
    working.close();
    console.warn('[import]', err);
    showImportError(err, file);
    return null;
  }
  working.close();
  if (info.large) toast('This is a large file. It may open slowly on a phone.', { duration: 6000 });
  return openBookForm({ imported: info });
}

function showImportError(err, file) {
  const offline = err instanceof EngineError && err.offline;
  const msg = err instanceof ImportError || err instanceof EngineError ? err.message : 'Something unexpected went wrong while reading this file. ' + ((err && err.message) || '');
  const s = openSheet({
    title: offline ? 'One-time download needed' : 'This file can’t be added',
    body: html`<div class="notice ${offline ? 'notice--info' : 'notice--error'}">${raw(icon(offline ? 'info' : 'alert', 18))}<div>${msg}</div></div>
      <p class="small muted mt-4">${file.name}</p>`,
    footer: html`<button type="button" class="btn btn--primary" data-ok>OK</button>`,
  });
  s.foot.addEventListener('click', () => s.close());
}
