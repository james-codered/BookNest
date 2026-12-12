/* Finish reading — the sheet that closes a PDF study session.
   Shows exactly which pages will be counted, lets the user remove any (and add back pages that were only skimmed),
   then saves the session as completed. While it is open the session clock is paused. */

import { html, raw, esc, $, setHTML, fmtDur, plural } from '../util.js';
import { icon } from '../icons.js';
import { openSheet, confirmDialog, toast } from '../ui.js';
import { pageRanges } from '../study.js';

const rowTime = (s) => (s < 1 ? '< 1 sec' : fmtDur(s));

export function openFinishSheet(study, { bookTitle = '', onEnded = () => {} } = {}) {
  if (!study.active) return null;
  study.pauseForSheet();
  let result = null; // 'saved' | 'discarded' | null (keep reading)

  const sheet = openSheet({
    title: 'Finish reading',
    tall: true,
    body: html`<div id="fin-body"></div>`,
    footer: html`<button type="button" class="btn btn--secondary" data-keep>Keep reading</button><button type="button" class="btn btn--primary" data-save>${raw(icon('check', 18))}Save session</button>`,
    onClose: () => { if (!result) study.resumeAfterSheet(); },
  });
  const body = $('#fin-body', sheet.el);
  const saveBtn = $('[data-save]', sheet.el);

  function draw() {
    const v = study.view();
    const pages = v.counted.map((c) => c.page);
    saveBtn.disabled = !pages.length;
    setHTML(body, html`
      <div class="fin__stats">
        <div><span class="kicker">Active reading</span><strong class="num">${fmtDur(v.activeSeconds)}</strong></div>
        <div><span class="kicker">Pages counted</span><strong class="num">${pages.length}</strong>${pages.length ? html`<span class="small muted">p. ${pageRanges(pages)}</span>` : ''}</div>
      </div>
      <p class="small muted">${esc(bookTitle)}${bookTitle ? ' · ' : ''}Only the pages listed here will be used for your revision questions. Remove any you didn’t really read.</p>
      ${pages.length
        ? html`<ul class="list fin__list" aria-label="Pages counted">${v.counted.map((c) => html`<li class="rowline fin__row"><div class="grow"><p class="serif" style="font-size:var(--t-lead)">Page ${c.page}</p><p class="small muted">${rowTime(c.seconds)} on this page</p></div><button type="button" class="iconbtn" data-rm="${c.page}" aria-label="Remove page ${c.page} from this session">${raw(icon('x', 20))}</button></li>`)}</ul>`
        : html`<div class="notice">${raw(icon('info', 18))}<span>No pages are counted yet. A page counts after a few seconds of reading it. Keep reading, or add a page back below.</span></div>`}
      ${v.skipped.length ? html`<details class="fin__skipped"><summary>${v.skipped.some((s) => s.removed) ? 'Removed or passed over quickly' : 'Passed over quickly'} (${v.skipped.length})</summary>
        <ul class="list">${v.skipped.map((c) => html`<li class="rowline fin__row"><div class="grow"><p class="serif">Page ${c.page}</p><p class="small muted">${c.removed ? 'Removed by you' : rowTime(c.seconds)}</p></div><button type="button" class="btn btn--quiet btn--sm" data-add="${c.page}" aria-label="Count page ${c.page}">Count it</button></li>`)}</ul></details>` : ''}
      <button type="button" class="btn btn--quiet btn--sm fin__discard" data-discard style="color:var(--danger)">${raw(icon('trash', 16))}Discard this session</button>`);
  }
  draw();

  sheet.el.addEventListener('click', async (e) => {
    const rm = e.target.closest('[data-rm]'); if (rm) { study.removePage(Number(rm.dataset.rm)); draw(); return; }
    const add = e.target.closest('[data-add]'); if (add) { study.addPage(Number(add.dataset.add)); draw(); return; }
    if (e.target.closest('[data-keep]')) { sheet.close(); return; }
    if (e.target.closest('[data-discard]')) {
      if (await confirmDialog({ title: 'Discard this session?', message: 'The pages and time from this session won’t be saved. Your reading position and notes aren’t affected.', confirmLabel: 'Discard', danger: true })) {
        result = 'discarded'; await study.discard(); sheet.close('discarded'); toast('Session discarded.'); onEnded('discarded');
      }
      return;
    }
    if (e.target.closest('[data-save]')) {
      saveBtn.disabled = true;
      const n = study.view().counted.length;
      result = 'saved';
      const rec = await study.save();
      sheet.close('saved');
      if (rec) toast(`Reading session saved: ${plural(n, 'page')}, ${fmtDur(rec.activeSeconds)}.`);
      else toast('Couldn’t save the session right now. It is kept on this device and will be saved automatically.', { error: true, duration: 7000 });
      onEnded('saved', rec);
    }
  });
  return sheet;
}
