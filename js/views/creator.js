/* The hidden page: THE MIND BEHIND BOOKNEST, by James Samuel.
   It deliberately ships with NO biography. The creator writes the story himself (Edit), and it is saved on this device. */

import { html, raw, $, setHTML, delegate, debounce } from '../util.js';
import { icon, logoMark } from '../icons.js';
import * as store from '../store.js';
import { openSheet, toast, confirmDialog, bindAutoGrow } from '../ui.js';

const KEY = 'creator';
const DRAFT = 'creator-story';
const DEFAULT_PARAS = [
  'BookNest was made by James Samuel.',
  'The story behind it hasn’t been written here yet. Tap “Write the story” and tell it in your own words: why you built this, who it’s for, and what you hope readers take from it.',
];

export async function mount(root, _p, ctx) {
  let saved = await store.kvGet(KEY, null);
  const paras = () => (saved && saved.story && saved.story.trim() ? saved.story.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean) : DEFAULT_PARAS);

  root.innerHTML = '<div class="creator" id="cr"></div>';
  const page = $('#cr', root);
  function render() {
    const custom = !!(saved && saved.story && saved.story.trim());
    setHTML(page, html`
      <div class="creator__bar"><a class="backlink" href="#/profile">${raw(icon('chevron-left', 18))}Back</a></div>
      <article class="creator__page">
        <div class="creator__mark">${raw(logoMark(40))}</div>
        <p class="kicker">The mind behind</p>
        <h1 class="display creator__title">BookNest</h1>
        <p class="creator__by">by <strong>James Samuel</strong></p>
        <hr class="rule">
        <div class="creator__story serif">${paras().map((p, i) => html`<p class="${i === 0 && custom ? 'dropcap' : ''}">${p}</p>`)}</div>
        <div class="row mt-6" style="gap:12px;flex-wrap:wrap"><button type="button" class="btn btn--secondary" data-edit>${raw(icon('pencil', 18))}${custom ? 'Edit the story' : 'Write the story'}</button>
          ${custom ? html`<button type="button" class="btn btn--quiet" data-reset>Reset to default</button>` : ''}</div>
        <p class="small muted mt-4">Saved on this device and included in your backups.</p>
      </article>`);
  }
  render();

  delegate(page, 'click', '[data-edit]', () => {
    const d = store.loadDraft(DRAFT);
    const sheet = openSheet({
      title: 'The story', tall: true,
      body: html`<label class="field"><span class="field__label">In your own words</span><textarea class="textarea textarea--serif" id="cr-story" rows="10" placeholder="Separate paragraphs with a blank line." autofocus>${d ? d.text : saved && saved.story ? saved.story : ''}</textarea><span class="field__hint">${d ? 'Restored your unsaved draft.' : 'Nothing is added for you. This is only what you write.'}</span></label>`,
      footer: html`<button type="button" class="btn btn--secondary" data-no>Cancel</button><button type="button" class="btn btn--primary" data-save>Save</button>`,
    });
    const ta = $('#cr-story', sheet.el); bindAutoGrow(ta, 420);
    ta.addEventListener('input', debounce(() => store.saveDraft(DRAFT, { text: ta.value }), 400));
    sheet.foot.addEventListener('click', async (e) => {
      if (e.target.closest('[data-no]')) { sheet.close(); return; }
      if (!e.target.closest('[data-save]')) return;
      const ok = await store.kvSet(KEY, { story: ta.value.trim() });
      if (!ok) { toast('Couldn’t save just now. Your text is kept as a draft.', { error: true }); return; }
      saved = { story: ta.value.trim() }; store.clearDraft(DRAFT); sheet.close(); render(); toast('Story saved.');
    });
  });
  delegate(page, 'click', '[data-reset]', async () => {
    if (!(await confirmDialog({ title: 'Reset the story?', message: 'This removes what you wrote and restores the default page.', confirmLabel: 'Reset', danger: true }))) return;
    await store.kvDel(KEY); saved = null; render();
  });
}
