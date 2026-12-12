/* BookNest — shared UI primitives: toasts, sheets, confirm dialogs, covers, empty states. */

import { html, raw, esc, hash, initialOf, $, softBreak } from './util.js';
import { icon } from './icons.js';
import { coverURL, bookById } from './store.js';

/* ---------- Toasts ---------- */
let toastRoot = null;
export function toast(message, { action, onAction, error = false, duration = 4500 } = {}) {
  toastRoot = toastRoot || $('#layer-toasts');
  if (!toastRoot) return () => {};
  // De-duplicate identical messages already on screen.
  for (const t of toastRoot.children) if (t.dataset.msg === message) { t.remove(); }
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' toast--error' : '');
  el.dataset.msg = message;
  el.setAttribute('role', error ? 'alert' : 'status');
  el.innerHTML = `<span>${esc(message)}</span>`;
  const dismiss = () => { el.classList.add('is-out'); setTimeout(() => el.remove(), 220); };
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = action;
    b.addEventListener('click', () => { try { onAction && onAction(); } finally { dismiss(); } });
    el.appendChild(b);
  }
  toastRoot.appendChild(el);
  if (duration > 0) setTimeout(dismiss, duration);
  return dismiss;
}

/** Delete-with-undo helper: perform `doIt()` now, offer `undo()` for a few seconds. */
export function undoToast(message, undo) { toast(message, { action: 'Undo', onAction: undo, duration: 6500 }); }

/* ---------- Sheets ---------- */
const stack = [];
let sheetRoot = null;

export function openSheet({ title = '', body = '', footer = '', tall = false, onClose, label } = {}) {
  sheetRoot = sheetRoot || $('#layer-sheets');
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  const el = document.createElement('div');
  el.className = 'sheet' + (tall ? ' sheet--tall' : '');
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', label || title || 'Dialog');
  el.tabIndex = -1;
  el.innerHTML = `<div class="sheet__grab" aria-hidden="true"></div>
    <div class="sheet__head"><h2>${esc(title)}</h2><button type="button" class="iconbtn" data-sheet-close aria-label="Close">${icon('x', 22)}</button></div>
    <div class="sheet__body"></div>${footer ? '<div class="sheet__foot"></div>' : ''}`;
  const bodyEl = $('.sheet__body', el);
  const footEl = $('.sheet__foot', el);
  const put = (node, content) => { if (!node) return; if (content instanceof Node) node.appendChild(content); else node.innerHTML = content && content.s !== undefined ? content.s : esc(content); };
  put(bodyEl, body); put(footEl, footer);

  const prevFocus = document.activeElement;
  let closed = false;
  const api = {
    el, body: bodyEl, foot: footEl,
    setTitle(t) { $('.sheet__head h2', el).textContent = t; },
    close(result) {
      if (closed) return; closed = true;
      const i = stack.indexOf(api); if (i >= 0) stack.splice(i, 1);
      el.classList.remove('is-open'); backdrop.classList.remove('is-open');
      setTimeout(() => { el.remove(); backdrop.remove(); }, 260);
      try { prevFocus && prevFocus.focus && prevFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
      if (onClose) onClose(result);
    },
  };
  backdrop.addEventListener('click', () => api.close());
  el.addEventListener('click', (e) => { if (e.target.closest('[data-sheet-close]')) api.close(); });
  sheetRoot.append(backdrop, el);
  stack.push(api);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    el.classList.add('is-open'); backdrop.classList.add('is-open');
    const first = $('[autofocus]', el); (first || el).focus({ preventScroll: true });
  }));
  return api;
}
export const closeAllSheets = () => { while (stack.length) stack[stack.length - 1].close(); };
export const topSheet = () => stack[stack.length - 1] || null;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && stack.length) { e.stopPropagation(); stack[stack.length - 1].close(); } });

export function confirmDialog({ title, message = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, extra = null } = {}) {
  return new Promise((resolve) => {
    let decided = false;
    const sheet = openSheet({
      title,
      body: html`<p class="dialog-text">${message}</p>${extra ? raw(extra) : ''}`,
      footer: html`<button type="button" class="btn btn--secondary" data-no>${cancelLabel}</button>
                   <button type="button" class="btn ${danger ? 'btn--danger-solid' : 'btn--primary'}" data-yes>${confirmLabel}</button>`,
      onClose: () => { if (!decided) resolve(false); },
    });
    sheet.foot.addEventListener('click', (e) => {
      if (e.target.closest('[data-yes]')) { decided = true; sheet.close(); resolve(true); }
      else if (e.target.closest('[data-no]')) { decided = true; sheet.close(); resolve(false); }
    });
  });
}

/* ---------- Covers ---------- */
function typoInner(book) {
  const seed = Number.isFinite(book.coverSeed) ? book.coverSeed : hash(book.title || '');
  const pal = seed % 6, v = Math.floor(seed / 6) % 4;
  const len = (book.title || '').length;
  const t = len <= 16 ? 't-s' : len <= 36 ? 't-m' : 't-l';
  const title = esc(softBreak(book.title || 'Untitled'));
  const author = book.author ? `<span class="cover__author">${esc(book.author)}</span>` : '';
  let inner;
  if (v === 0) inner = `<div class="cover__typo">${author || '<span class="cover__author">&nbsp;</span>'}<span class="cover__title">${title}</span></div>`;
  else if (v === 1) inner = `<div class="cover__typo"><span class="cover__initial" aria-hidden="true">${esc(initialOf(book.title))}</span><span class="cover__title">${title}</span>${author}</div>`;
  else if (v === 2) inner = `<div class="cover__band"></div><div class="cover__typo">${author || '<span class="cover__author">&nbsp;</span>'}<span class="cover__title">${title}</span></div>`;
  else inner = `<div class="cover__frame"></div><div class="cover__typo"><span class="cover__title">${title}</span><span class="cover__rule"></span>${author}</div>`;
  return { cls: `cover--typo cover--v${v} pal-${pal} ${t}`, inner };
}

/** Cover markup for a book: the user's own image when present, otherwise a typographic cover. */
export function coverHTML(book) {
  const label = `${book.title || 'Untitled'}${book.author ? ' by ' + book.author : ''}`;
  if (book.hasCover) {
    return raw(`<span class="cover pal-0" role="img" aria-label="${esc(label)}" data-cover="${esc(book.id)}"><img alt="" decoding="async"></span>`);
  }
  const { cls, inner } = typoInner(book);
  return raw(`<span class="cover ${cls}" role="img" aria-label="${esc(label)}">${inner}</span>`);
}

/** Fill in <img> for user-supplied covers (loaded lazily from IndexedDB). */
export function hydrateCovers(root = document) {
  root.querySelectorAll('[data-cover]').forEach(async (el) => {
    if (el.dataset.hydrated) return;
    el.dataset.hydrated = '1';
    const book = bookById(el.dataset.cover);
    const img = el.querySelector('img');
    try {
      const url = book && (await coverURL(book));
      if (!url) throw new Error('no cover');
      img.onload = () => img.classList.add('is-loaded');
      img.onerror = () => fallback();
      img.src = url;
    } catch { fallback(); }
    function fallback() {
      if (!book) return;
      const { cls, inner } = typoInner({ ...book, hasCover: false });
      el.className = 'cover ' + cls; el.innerHTML = inner;
    }
  });
}

/* ---------- Small shared fragments ---------- */
export const bar = (p, cls = '') => raw(`<div class="bar ${cls}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round((p || 0) * 100)}" style="--p:${Math.max(0, Math.min(1, p || 0)).toFixed(4)}"><i></i></div>`);

export function locationText(book) {
  const pct = Math.round((book.progress || 0) * 100);
  if (book.status === 'completed') return 'Finished';
  const pos = book.position;
  if (pos && (pos.type === 'pdf' || pos.type === 'manual') && book.totalPages) return `Page ${pos.page} of ${book.totalPages}`;
  if (book.progress > 0) return `${pct}% read`;
  return book.status === 'reading' ? 'Just started' : 'Not started';
}
export function statusLabel(s) { return s === 'reading' ? 'Reading' : s === 'completed' ? 'Finished' : 'Unread'; }
export const statusWord = (s) => raw(`<span class="status status--${s}">${esc(statusLabel(s))}</span>`);

const ART = {
  book: '<path d="M48 62C38 54 22 52 8 54V12c14-2 30 0 40 8z"/><path d="M48 62c10-8 26-10 40-8V12c-14-2-30 0-40 8z"/><path d="M48 20v42"/><path d="M40 3h16v21l-8-6-8 6z" fill="currentColor" fill-opacity=".22"/>',
  shelf: '<path d="M6 64h84"/><rect x="12" y="22" width="12" height="42" rx="1.5"/><rect x="27" y="12" width="14" height="52" rx="1.5"/><rect x="44" y="26" width="11" height="38" rx="1.5"/><path d="m60 64 8-42 11 2-8 42z"/><path d="M16 32h4M32 24h4M32 30h4"/>',
  pen: '<rect x="14" y="8" width="52" height="58" rx="3"/><path d="M24 24h32M24 34h32M24 44h20"/><path d="m58 60 24-26 6 6-24 26-9 3z" fill="currentColor" fill-opacity=".18"/>',
  chart: '<path d="M8 64h80"/><path d="M18 64V44M34 64V32M50 64V50M66 64V22M82 64V38"/><path d="M14 24l20-8 16 10 20-14 16 6" opacity=".6"/>',
  cards: '<rect x="12" y="18" width="52" height="38" rx="3" transform="rotate(-6 38 37)"/><rect x="30" y="16" width="52" height="38" rx="3" fill="var(--bg)"/><path d="M40 30h32M40 40h20"/>',
};
export function emptyState({ art = 'book', title, text = '', cta = '', ctaAttr = '' } = {}) {
  return html`<div class="empty">
    <svg class="art" width="96" height="72" viewBox="0 0 96 72" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${raw(ART[art] || ART.book)}</svg>
    <h3>${title}</h3>${text ? html`<p>${text}</p>` : ''}
    ${cta ? html`<button type="button" class="btn btn--primary" ${raw(ctaAttr)}>${cta}</button>` : ''}
  </div>`;
}

/* ---------- On-screen keyboard: hide the tab bar so inputs aren't squeezed ---------- */
if (matchMedia('(pointer: coarse)').matches) {
  const isField = (t) => t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && t.type !== 'range' && t.type !== 'checkbox' && t.type !== 'radio';
  document.addEventListener('focusin', (e) => { if (isField(e.target)) document.body.classList.add('kb'); });
  document.addEventListener('focusout', () => setTimeout(() => { if (!isField(document.activeElement)) document.body.classList.remove('kb'); }, 80));
}

/* Input helpers */
export function bindAutoGrow(textarea, max = 360) {
  const fit = () => { textarea.style.height = 'auto'; textarea.style.height = Math.min(max, textarea.scrollHeight + 2) + 'px'; };
  textarea.addEventListener('input', fit); requestAnimationFrame(fit); return fit;
}
