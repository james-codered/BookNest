/* Profile & settings. Plain about what is stored where, and honest about what a local web app can't do. */

import { html, raw, esc, $, $$, delegate, setHTML, bytes, fmtDate, downloadBlob, pickFile, dayKey } from '../util.js';
import { icon, logoMark, artIcon } from '../icons.js';
import { getSettings, setSettings, resetSettings } from '../settings.js';
import * as store from '../store.js';
import * as backup from '../backup.js';
import { storageInfo, requestPersistence } from '../db.js';
import { engineStatus, prefetchAll, removeEngineCache, VERSIONS } from '../engines.js';
import { toast, confirmDialog, openSheet } from '../ui.js';
import { minutesPicker, bindMinutes } from '../widgets.js';
import { logoEgg } from '../egg.js';
import * as reminders from '../reminders.js';
import { openRemindersSheet } from './reminders.js';

export const APP_VERSION = '1.2.0';

export async function mount(root, _p, ctx) {
  root.innerHTML = '<div class="page" id="pr"></div>';
  const page = $('#pr', root);
  let info = { usage: null, quota: null, persisted: null }, eng = { pdf: false, epub: false, supported: true };
  let busy = '';

  async function refreshInfo() { info = await storageInfo(); eng = await engineStatus(); render(); }

  function render() {
    const s = getSettings(); const r = s.reader;
    const since = backup.daysSinceBackup();
    const counts = {
      books: store.activeBooks().length,
      notes: store.list('notes').length,
      hl: store.list('highlights').length,
      sessions: store.list('sessions').length,
      study: store.list('studySessions').length,
      voices: store.list('voiceNotes').length,
    };
    const hasData = counts.books + counts.notes + counts.hl + counts.sessions + counts.study + counts.voices > 0;
    const seg = (name, opts, cur) => html`<div class="seg" data-g="${name}" role="group">${opts.map(([v, l]) => html`<button type="button" data-v="${v}" aria-pressed="${String(v) === String(cur)}">${l}</button>`)}</div>`;
    const remSummary = reminders.reminderStatusSummary(s.reminders);
    const remPausedOrSnoozed = reminders.isPaused(s.reminders) || reminders.isSnoozed(s.reminders);

    setHTML(page, html`
      <a class="backlink" href="#/home">${raw(icon('chevron-left', 18))}Home</a>
      <header class="screen-head"><div><h1 class="display">Profile</h1></div></header>

      <section class="card stack"><label class="field"><span class="field__label">Your name</span><input class="input" id="pr-name" maxlength="40" value="${s.name}" autocomplete="given-name" placeholder="How should BookNest greet you?"></label>
        <div class="field"><span class="field__label">Daily reading goal</span>${minutesPicker(s.dailyMinutes, { name: 'goal' })}</div></section>

      <section><div class="section-head"><span class="kicker">Appearance</span></div>
        <div class="field"><span class="field__label">App theme</span>${seg('theme', [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']], s.theme)}</div>
        <div class="field mt-4"><span class="field__label">Reader page colour</span>${seg('r.theme', [['paper', 'Paper'], ['sepia', 'Sepia'], ['night', 'Night']], r.theme)}</div>
        <div class="field mt-4"><span class="field__label">EPUB typeface</span>${seg('r.font', [['serif', 'Serif'], ['sans', 'Sans'], ['book', 'Book’s own']], r.font)}</div>
        <p class="small muted mt-2">Text size, spacing and margins are adjusted inside the reader (Aa).</p></section>

      <section><div class="section-head"><span class="kicker">Timer</span></div>
        <label class="switch-row"><span class="switch-row__text"><strong>Pause when I leave the app</strong><small>Time away from the screen is never counted as reading.</small></span><span class="switch"><input type="checkbox" data-sw="pauseAway" ${s.pauseAway ? 'checked' : ''}><span class="switch__track"></span></span></label>
        <label class="switch-row"><span class="switch-row__text"><strong>Vibrate and chime when time is up</strong><small>Works while BookNest is open.</small></span><span class="switch"><input type="checkbox" data-sw="alertOnFinish" ${s.alertOnFinish ? 'checked' : ''}><span class="switch__track"></span></span></label></section>

      <section><div class="section-head"><span class="kicker">Study reminders</span></div>
        <div class="card stack">
          <div class="row row--between" style="gap:12px;align-items:flex-start">
            <div class="row" style="gap:12px;align-items:center">
              ${raw(artIcon('bell-3d', 38))}
              <div>
                <strong>${remSummary.label}</strong>
                <p class="small muted mt-1">${remSummary.detail}</p>
              </div>
            </div>
          </div>
          <div class="rem-actions">
            <button type="button" class="btn btn--primary btn--sm" data-reminders>${s.reminders.enabled ? 'Manage reminders' : 'Set up reminders'}</button>
            ${s.reminders.enabled && remPausedOrSnoozed ? html`<button type="button" class="btn btn--secondary btn--sm" data-reminders-resume>Resume now</button>` : ''}
            <a class="btn btn--secondary btn--sm" href="${reminders.buildGoogleCalendarUrl().url}" target="_blank" rel="noopener noreferrer">${raw(icon('external-link', 15))}Google Calendar</a>
            <button type="button" class="btn btn--secondary btn--sm" data-ics>${raw(icon('calendar', 15))}.ics file</button>
          </div>
        </div></section>

      <section><div class="section-head"><span class="kicker">Backup</span></div>
        ${hasData && (since === null || since > 14) ? html`<div class="notice">${raw(icon('shield-check', 18))}<span>${since === null ? 'You haven’t backed up yet.' : `Your last backup was ${since} days ago.`} Your library lives only on this device, so a backup is your safety net.</span></div>` : ''}
        <p class="small muted mt-2">${s.lastBackupAt ? 'Last backup: ' + fmtDate(s.lastBackupAt, true) : 'No backup made yet.'}</p>
        <div class="stack mt-3">
          <button type="button" class="btn btn--secondary btn--block" data-export-zip ${busy ? 'disabled' : ''}>${raw(icon('download', 18))}${busy === 'zip' ? 'Preparing…' : 'Full backup (.zip, with books & audio)'}</button>
          <button type="button" class="btn btn--secondary btn--block" data-export-json ${busy ? 'disabled' : ''}>${raw(icon('download', 18))}Notes &amp; progress only (.json, small)</button>
          <button type="button" class="btn btn--secondary btn--block" data-restore ${busy ? 'disabled' : ''}>${raw(icon('upload', 18))}${busy === 'restore' ? 'Restoring…' : 'Restore from a backup'}</button></div>
        <p class="small muted mt-3">Restoring merges: nothing here is deleted, and a backed-up item replaces the one on this device only when it’s newer. A .zip backup includes book files and voice recordings; a .json restore keeps the file small and leaves large book files and voice audio out.</p></section>

      <section><div class="section-head"><span class="kicker">Storage on this device</span></div>
        <dl class="kv"><div><dt>Books</dt><dd>${counts.books}</dd></div><div><dt>Voice reflections</dt><dd>${counts.voices}</dd></div><div><dt>Used</dt><dd>${info.usage != null ? bytes(info.usage) + (info.quota ? ' of ' + bytes(info.quota) : '') : 'unknown'}</dd></div>
          <div><dt>Protected from clean-up</dt><dd>${info.persisted === null ? 'unknown' : info.persisted ? 'Yes' : 'Not guaranteed'}</dd></div>
          ${store.unsavedCount() ? html`<div><dt>Waiting to save</dt><dd>${store.unsavedCount()} item(s) — will retry</dd></div>` : ''}</dl>
        ${info.persisted === false ? html`<button type="button" class="btn btn--secondary btn--sm mt-3" data-persist>Ask the browser to protect my data</button><p class="small muted mt-2">Chrome may decide. Installing BookNest to your home screen makes this more likely.</p>` : ''}</section>

      <section><div class="section-head"><span class="kicker">Offline reading</span></div>
        <dl class="kv"><div><dt>PDF reader</dt><dd>${eng.pdf ? 'Saved for offline' : 'Downloads on first use'}</dd></div><div><dt>EPUB reader</dt><dd>${eng.epub ? 'Saved for offline' : 'Downloads on first use'}</dd></div></dl>
        <div class="row mt-3" style="gap:12px;flex-wrap:wrap">${!(eng.pdf && eng.epub) ? html`<button type="button" class="btn btn--secondary btn--sm" data-prefetch ${busy ? 'disabled' : ''}>${busy === 'engines' ? 'Downloading…' : 'Download both now'}</button>` : ''}
          ${eng.pdf || eng.epub ? html`<button type="button" class="btn btn--quiet btn--sm" data-rm-engines>Remove saved copies</button>` : ''}</div></section>

      <section><div class="section-head"><span class="kicker">Your data</span></div>
        <div class="stack"><button type="button" class="btn btn--secondary btn--block" data-clear-history>Clear reading history &amp; streaks</button>
          <button type="button" class="btn btn--danger btn--block" data-erase>${raw(icon('trash', 18))}Erase everything on this device</button></div></section>

      <section class="about"><div class="section-head"><span class="kicker">About BookNest</span></div>
        <button type="button" class="logo logo--about" id="about-logo" aria-label="BookNest">${raw(logoMark(28))}<span>BookNest</span></button>
        <p class="small muted">Version ${APP_VERSION} · PDF.js ${VERSIONS.pdfjs} · EPUB.js ${VERSIONS.epubjs}</p>
        <p class="small mt-3"><strong>Where your data lives.</strong> Books, notes, highlights, positions and history are stored in this browser’s database on this device. Nothing is uploaded; there is no account and no sync. Moving to another phone means making a backup here and restoring it there. If you clear the browser’s site data or uninstall it without a backup, the data is gone.</p>
        <p class="small muted mt-2">Your own files stay yours. BookNest only reads PDFs and EPUBs you add and does not supply books or covers.</p></section>`);
    logoEgg($('#about-logo', page));
    bindMinutes(page, (m) => setSettings({ dailyMinutes: m }), 'goal');
  }
  render(); refreshInfo();
  ctx.onData(render, ['books', 'notes', 'highlights', 'sessions', 'studySessions', 'voiceNotes']);

  delegate(page, 'click', '[data-v]', (_e, b) => {
    const g = b.closest('[data-g]').dataset.g;
    if (g === 'theme') setSettings({ theme: b.dataset.v });
    else if (g.startsWith('r.')) setSettings({ reader: { [g.slice(2)]: b.dataset.v } });
    render();
  });
  page.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.sw) setSettings({ [t.dataset.sw]: t.checked });
    else if (t.id === 'pr-name') setSettings({ name: t.value.trim() });
  });
  page.addEventListener('input', (e) => { if (e.target.id === 'pr-name') setSettings({ name: e.target.value.trim() }); });

  delegate(page, 'click', '[data-reminders]', () => openRemindersSheet({ onChange: render }));
  delegate(page, 'click', '[data-reminders-resume]', async () => {
    await reminders.pauseReminders(null);
    await reminders.snoozeReminders(null);
    render();
    toast('Reminders resumed.');
  });
  delegate(page, 'click', '[data-ics]', () => {
    reminders.downloadCalendarReminder();
    toast('Open the downloaded file to add it to your calendar.');
  });

  const guard = async (kind, fn) => { busy = kind; render(); try { await fn(); } catch (e) { console.error(e); toast(e.message || 'That didn’t work.', { error: true }); } busy = ''; render(); refreshInfo(); };
  delegate(page, 'click', '[data-export-json]', () => guard('json', async () => { const r = await backup.exportJSON(); toast(`Saved a ${bytes(r.bytes)} backup file.`); }));
  delegate(page, 'click', '[data-export-zip]', () => guard('zip', async () => {
    const r = await backup.exportZip();
    const bits = [`${r.files} book file${r.files === 1 ? '' : 's'}`];
    if (r.audio) bits.push(`${r.audio} voice clip${r.audio === 1 ? '' : 's'}`);
    toast(`Saved a ${bytes(r.bytes)} backup with ${bits.join(' and ')}.`);
  }));
  delegate(page, 'click', '[data-restore]', async () => {
    const f = await pickFile({ accept: '.json,.zip,application/json,application/zip' }); if (!f) return;
    await guard('restore', async () => {
      const s = await backup.restore(f);
      const sheet = openSheet({
        title: 'Restore complete',
        body: html`<p>${s.added} added, ${s.updated} updated, ${s.kept} already up to date${s.files ? `, ${s.files} book file${s.files === 1 ? '' : 's'} restored` : ''}${s.audio ? `, ${s.audio} voice recording${s.audio === 1 ? '' : 's'} restored` : ''}${s.relinked ? `, ${s.relinked} book${s.relinked === 1 ? '' : 's'} reconnected to ${s.relinked === 1 ? 'its' : 'their'} file` : ''}${s.relinkedAudio ? `, ${s.relinkedAudio} voice clip${s.relinkedAudio === 1 ? '' : 's'} reconnected` : ''}.</p>
          ${s.missingFiles ? html`<p class="notice mt-3">${raw(icon('info', 18))}<span>${s.missingFiles} book${s.missingFiles === 1 ? '' : 's'} came back without the file. Open ${s.missingFiles === 1 ? 'it' : 'them'} and tap “Attach the file”.</span></p>` : ''}
          ${s.missingAudio ? html`<p class="notice mt-3">${raw(icon('info', 18))}<span>${s.missingAudio} voice reflection${s.missingAudio === 1 ? '' : 's'} came back without audio (from a .json backup). Restore a .zip backup to bring back recordings.</span></p>` : ''}`,
        footer: html`<button type="button" class="btn btn--primary" data-ok>Done</button>`,
        onClose: () => location.reload(),
      });
      sheet.foot.addEventListener('click', () => sheet.close());
    });
  });
  delegate(page, 'click', '[data-persist]', async () => { const ok = await requestPersistence(); toast(ok ? 'Your data is now protected.' : 'The browser didn’t grant that this time.'); refreshInfo(); });
  delegate(page, 'click', '[data-prefetch]', () => guard('engines', async () => { await prefetchAll(); toast('Readers saved for offline use.'); }));
  delegate(page, 'click', '[data-rm-engines]', async () => { await removeEngineCache(); toast('Removed. They’ll download again when needed.'); refreshInfo(); });
  delegate(page, 'click', '[data-clear-history]', async () => {
    if (await confirmDialog({ title: 'Clear reading history?', message: 'Timer sessions, PDF study logs, streaks and reading statistics are deleted. Books, notes, written recalls and voice reflections stay.', confirmLabel: 'Clear history', danger: true })) { await store.clearHistory(); toast('History cleared.'); }
  });
  delegate(page, 'click', '[data-erase]', () => {
    const sheet = openSheet({ title: 'Erase everything?', body: html`<p>This deletes every book, file, note, highlight, bookmark, session and setting on this device. <strong>It can’t be undone.</strong> Make a backup first if you might want anything back.</p>
      <label class="field mt-4"><span class="field__label">Type ERASE to confirm</span><input class="input" id="erase-in" autocomplete="off" autocapitalize="characters"></label>`,
      footer: html`<button type="button" class="btn btn--secondary" data-no>Cancel</button><button type="button" class="btn btn--danger-solid" data-yes disabled>Erase</button>` });
    const input = $('#erase-in', sheet.el), yes = $('[data-yes]', sheet.el);
    input.addEventListener('input', () => { yes.disabled = input.value.trim().toUpperCase() !== 'ERASE'; });
    sheet.foot.addEventListener('click', async (e) => {
      if (e.target.closest('[data-no]')) sheet.close();
      else if (e.target.closest('[data-yes]') && !yes.disabled) { await store.eraseEverything(); resetSettings(); sheet.close(); location.hash = '#/home'; location.reload(); }
    });
  });
}
