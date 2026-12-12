/* Add / edit a book. Used for imported files, manual books and editing. Resolves with the saved book or null. */

import { html, raw, esc, $, pickFile, resizeImage, bytes, clamp } from '../util.js';
import { icon } from '../icons.js';
import * as store from '../store.js';
import { openSheet, coverHTML, hydrateCovers, toast, confirmDialog } from '../ui.js';
import { pdfFirstPageCover } from '../importer.js';

const STATUSES = [['unread', 'Unread'], ['reading', 'Reading'], ['completed', 'Finished']];

export function openBookForm({ book = null, imported = null } = {}) {
  return new Promise((resolve) => {
    const editing = !!book;
    const isManual = editing ? !book.format : !imported;
    const format = editing ? book.format : imported ? imported.format : null;
    const cats = Array.from(new Set(store.activeBooks().map((b) => b.category).filter(Boolean))).sort((a, b) => a.localeCompare(b));
    const dup = imported && store.activeBooks().find((b) => b.fileName === imported.name && b.fileSize === imported.size);

    let status = editing ? book.status : 'unread';
    let coverAction = 'keep';      // keep | set | remove
    let coverBlob = null, coverUrl = null;
    let saved = null;

    const fileLine = imported
      ? `${imported.name} · ${bytes(imported.size)}${imported.pages ? ` · ${imported.pages} pages` : ''}`
      : editing && book.fileName ? `${book.fileName} · ${bytes(book.fileSize)}${book.format === 'pdf' && book.totalPages ? ` · ${book.totalPages} pages` : ''}` : '';

    const body = html`<form id="bf" class="stack" novalidate>
      ${fileLine ? html`<div class="fileline">${raw(icon('file-text', 18))}<span class="small">${fileLine}</span></div>` : ''}
      ${dup ? html`<div class="notice">${raw(icon('alert', 18))}<div>This looks like “${dup.title}”, which is already in your library. You can still add it.</div></div>` : ''}
      <label class="field"><span class="field__label">Title</span>
        <input class="input" name="title" maxlength="200" autocomplete="off" required value="${editing ? book.title : imported ? imported.title : ''}" aria-describedby="bf-title-err">
        <span class="field__hint" id="bf-title-err" role="alert" style="color:var(--danger)" hidden>Please give this book a title.</span></label>
      <label class="field"><span class="field__label">Author</span>
        <input class="input" name="author" maxlength="120" autocomplete="off" value="${editing ? book.author : imported ? imported.author : ''}"></label>
      <label class="field"><span class="field__label">Collection</span>
        <input class="input" name="category" list="bf-cats" maxlength="60" autocomplete="off" placeholder="e.g. Self-development, Semester 2" value="${editing ? book.category : ''}">
        <datalist id="bf-cats">${cats.map((c) => html`<option value="${c}"></option>`)}</datalist>
        <span class="field__hint">Group related books. Your library can be filtered by collection.</span></label>
      <div class="field"><span class="field__label">Status</span>
        <div class="seg" role="group" aria-label="Reading status" id="bf-status">
          ${STATUSES.map(([v, l]) => html`<button type="button" data-status="${v}" aria-pressed="${v === status}">${l}</button>`)}
        </div></div>
      ${isManual ? html`
        <div class="field-row">
          <label class="field"><span class="field__label">Total pages</span>
            <input class="input" name="totalPages" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="Optional" value="${editing && book.totalPages ? book.totalPages : ''}"></label>
          <label class="field"><span class="field__label">Current page</span>
            <input class="input" name="currentPage" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="0" value="${editing && book.position && book.position.page ? book.position.page : ''}"></label>
        </div><span class="field__hint" id="bf-pages-err" role="alert" style="color:var(--danger)" hidden></span>` : ''}
      <div class="field"><span class="field__label">Cover</span>
        <div class="coveredit">
          <div class="coveredit__preview" id="bf-preview"></div>
          <div class="coveredit__actions">
            <button type="button" class="btn btn--secondary btn--sm" data-cover-pick>${raw(icon('image', 16))}Choose image</button>
            ${format === 'pdf' && (imported || (editing && book.fileId)) ? html`<button type="button" class="btn btn--secondary btn--sm" data-cover-first>${raw(icon('file-text', 16))}Use first page</button>` : ''}
            <button type="button" class="btn btn--quiet btn--sm" data-cover-remove hidden>Remove</button>
          </div>
        </div>
        <span class="field__hint">Without a cover, BookNest designs a typographic one. It never invents artwork.</span></div>
      <div id="bf-error" class="notice notice--error" role="alert" hidden></div>
    </form>`;

    const sheet = openSheet({
      title: editing ? 'Edit book' : imported ? 'Add to library' : 'Add a book',
      tall: true, body,
      footer: html`<button type="button" class="btn btn--secondary" data-cancel>Cancel</button><button type="submit" form="bf" class="btn btn--primary" data-save>${editing ? 'Save changes' : 'Add to library'}</button>`,
      onClose: () => { if (coverUrl) URL.revokeObjectURL(coverUrl); resolve(saved); },
    });
    const el = sheet.el;
    const form = $('#bf', el);
    const preview = $('#bf-preview', el);

    function currentTitleForPreview() { return form.title.value.trim() || 'Untitled'; }
    function renderPreview() {
      const removeBtn = $('[data-cover-remove]', el);
      if (coverAction === 'set' && coverUrl) {
        preview.innerHTML = `<span class="cover pal-0"><img alt="" class="is-loaded" src="${coverUrl}"></span>`;
        removeBtn.hidden = false;
      } else if (editing && book.hasCover && coverAction === 'keep') {
        preview.innerHTML = coverHTML(book).s; hydrateCovers(preview); removeBtn.hidden = false;
      } else {
        const seed = editing ? book.coverSeed : (sheet._seed ??= Math.floor(Math.random() * 1e6));
        preview.innerHTML = coverHTML({ id: 'preview', title: currentTitleForPreview(), author: form.author.value.trim(), coverSeed: seed, hasCover: false }).s;
        removeBtn.hidden = true;
      }
    }
    renderPreview();
    form.title.addEventListener('input', () => { if (coverAction !== 'set' && !(editing && book.hasCover && coverAction === 'keep')) renderPreview(); $('#bf-title-err', el).hidden = true; });
    form.author.addEventListener('input', () => { if (coverAction !== 'set' && !(editing && book.hasCover && coverAction === 'keep')) renderPreview(); });

    $('#bf-status', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-status]'); if (!b) return;
      status = b.dataset.status;
      el.querySelectorAll('#bf-status button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    });

    const setCover = (blob) => { if (coverUrl) URL.revokeObjectURL(coverUrl); coverBlob = blob; coverUrl = URL.createObjectURL(blob); coverAction = 'set'; renderPreview(); };
    el.addEventListener('click', async (e) => {
      if (e.target.closest('[data-cancel]')) { sheet.close(); return; }
      if (e.target.closest('[data-cover-remove]')) { coverAction = 'remove'; coverBlob = null; if (coverUrl) { URL.revokeObjectURL(coverUrl); coverUrl = null; } renderPreview(); return; }
      if (e.target.closest('[data-cover-pick]')) {
        const f = await pickFile({ accept: 'image/*' }); if (!f) return;
        try { setCover(await resizeImage(f)); } catch { toast('That image couldn’t be used. Try a JPG or PNG.', { error: true }); }
        return;
      }
      if (e.target.closest('[data-cover-first]')) {
        const btn = e.target.closest('[data-cover-first]'); btn.disabled = true;
        try {
          const buf = imported ? imported.buffer : await (await store.getFileBlob(book.fileId)).arrayBuffer();
          setCover(await pdfFirstPageCover(buf));
        } catch (err) { toast(err && err.offline ? err.message : 'Couldn’t read the first page of this PDF.', { error: true }); }
        finally { btn.disabled = false; }
      }
    });

    const showError = (msg) => { const n = $('#bf-error', el); n.innerHTML = `${icon('alert', 18)}<div>${esc(msg)}</div>`; n.hidden = false; n.scrollIntoView({ block: 'nearest' }); };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = form.title.value.trim();
      if (!title) { $('#bf-title-err', el).hidden = false; form.title.focus(); return; }
      let totalPages = editing ? book.totalPages : imported ? imported.pages : null;
      let currentPage = 0;
      if (isManual) {
        const tp = form.totalPages.value.trim(), cp = form.currentPage.value.trim();
        const err = $('#bf-pages-err', el); err.hidden = true;
        if (tp && !/^[1-9]\d{0,5}$/.test(tp)) { err.textContent = 'Total pages should be a whole number above zero.'; err.hidden = false; form.totalPages.focus(); return; }
        if (cp && !/^\d{1,6}$/.test(cp)) { err.textContent = 'Current page should be a whole number.'; err.hidden = false; form.currentPage.focus(); return; }
        totalPages = tp ? Number(tp) : null;
        currentPage = cp ? Number(cp) : 0;
        if (totalPages && currentPage > totalPages) currentPage = totalPages;
      }
      if (editing && book.status !== 'unread' && status === 'unread' && (book.progress > 0 || book.position)) {
        const ok = await confirmDialog({ title: 'Mark as unread?', message: 'Your saved reading position and progress for this book will be cleared. Notes and highlights stay.', confirmLabel: 'Mark as unread', danger: true });
        if (!ok) return;
      }
      const saveBtn = $('[data-save]', el); saveBtn.disabled = true;
      $('#bf-error', el).hidden = true;
      try {
        const fields = { title, author: form.author.value.trim(), category: form.category.value.trim(), totalPages };
        if (editing) {
          let b = await store.updateBook(book.id, { ...fields, ...(isManual ? { position: currentPage ? { type: 'manual', page: currentPage } : null, positionAt: Date.now(), progress: totalPages && currentPage ? clamp(currentPage / totalPages, 0, 1) : book.progress } : {}) });
          if (status !== book.status) b = await store.setStatus(book.id, status) || b;
          if (coverAction === 'set') await store.setCover(book.id, coverBlob);
          else if (coverAction === 'remove' && book.hasCover) await store.clearCover(book.id);
          saved = store.bookById(book.id);
        } else if (imported) {
          const data = { ...fields, format: imported.format };
          if (status === 'completed') Object.assign(data, { status, progress: 1, completedAt: Date.now(), startedAt: Date.now() });
          else if (status === 'reading') Object.assign(data, { status, startedAt: Date.now() });
          saved = await store.addBookWithFile(data, new Blob([imported.buffer], { type: imported.type }), { name: imported.name, size: imported.size, type: imported.type }, coverAction === 'set' ? coverBlob : imported.cover);
        } else {
          const data = { ...fields, format: null, status };
          if (currentPage > 0) { data.position = { type: 'manual', page: currentPage }; data.positionAt = Date.now(); data.progress = totalPages ? clamp(currentPage / totalPages, 0, 1) : 0; if (status === 'unread') data.status = 'reading'; }
          if (status === 'completed') Object.assign(data, { progress: 1, completedAt: Date.now() });
          if (data.status !== 'unread') data.startedAt = Date.now();
          const b = await store.addBook(data);
          if (coverAction === 'set') await store.setCover(b.id, coverBlob);
          saved = store.bookById(b.id);
        }
        toast(editing ? 'Saved.' : 'Added to your library.');
        sheet.close();
      } catch (err) {
        console.error('[book-form]', err);
        showError(err && err.code === 'quota' ? 'There isn’t enough free storage on this device to save this book. Free some space, or remove a stored book file, then try again.' : 'Couldn’t save this book: ' + ((err && err.message) || 'unknown error') + ' Nothing was changed.');
        saveBtn.disabled = false;
      }
    });
    setTimeout(() => form.title.focus({ preventScroll: true }), 350);
  });
}
