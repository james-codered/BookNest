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
  let authUser = null;
  let googleClientId = '';
  let googleScriptPromise = null;
  async function loadGoogleIdentity() {
    if (window.google && window.google.accounts && window.google.accounts.id) return;
    if (!googleScriptPromise) googleScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true; script.defer = true;
      script.onload = resolve; script.onerror = reject;
      document.head.appendChild(script);
    });
    await googleScriptPromise;
  }
  async function setupGoogleButton() {
    const host = $('#pr-google-button', page);
    if (!host || !googleClientId || host.dataset.ready === 'true') return;
    try {
      await loadGoogleIdentity();
      const target = $('#pr-google-button', page);
      if (!target || target.dataset.ready === 'true') return;
      window.google.accounts.id.initialize({ client_id: googleClientId, callback: async (response) => {
        try {
          const res = await fetch('/api/auth/google', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ credential: response.credential }), cache: 'no-store' });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Google sign-in failed.');
          authUser = data.user; render(); toast('Google account connected.');
        } catch (err) { toast(err.message || 'Google sign-in failed.', { error: true }); }
      }});
      window.google.accounts.id.renderButton(target, { theme: 'outline', size: 'large', text: 'signin_with', shape: 'rectangular', width: 260 });
      target.dataset.ready = 'true';
    } catch { if (host) host.textContent = 'Google sign-in could not load. Check your connection.'; }
  }
  async function refreshAuth() {
    try {
      const results = await Promise.all([fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' }), fetch('/api/auth/config', { cache: 'no-store' })]);
      const me = await results[0].json(); const config = await results[1].json();
      authUser = me.user || null; googleClientId = String(config.clientId || '');
    } catch { authUser = null; googleClientId = ''; }
    render();
  }
  async function signOut() {
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (!res.ok) throw new Error('Could not sign out.');
      authUser = null; render(); toast('Signed out of BookNest AI.');
    } catch (err) { toast(err.message || 'Sign-out failed.', { error: true }); }
  }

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

      <section class="card stack" aria-label="BookNest AI account">
        <div><span class="kicker">BookNest AI</span><p class="small muted mt-1">Sign in with Google to use BookNest’s AI reading tools.</p></div>
        ${raw(authUser ? '<div class="row row--between" style="gap:12px;align-items:center"><div><strong>' + esc(authUser.name || 'Signed in') + '</strong><p class="small muted">' + esc(authUser.email || '') + '</p></div><button type="button" class="btn btn--secondary btn--sm" data-auth-signout>Sign out</button></div>' : '<div id="pr-google-button"></div>' + (googleClientId ? '' : '<p class="small muted">Sign-in will appear after server configuration.</p>'))}
      </section>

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

      <details class="card stack">
        <summary class="row row--between" style="cursor:pointer;list-style:none;align-items:center">
          <div><strong>Data &amp; Backup</strong><p class="small muted mt-1">${s.lastBackupAt ? 'Last backup: ' + fmtDate(s.lastBackupAt, true) : 'Protect your library and manage saved data.'}</p></div>
          ${raw(icon('chevron-down', 18))}
        </summary>
        <section class="stack">
          <div class="section-head"><span class="kicker">Backup &amp; restore</span></div>
          ${hasData && (since === null || since > 14) ? html`<div class="notice">${raw(icon('shield-check', 18))}<span>${since === null ? 'You haven’t backed up yet.' : `Your last backup was ${since} days ago.`} Your library is stored on this device. A backup helps protect it if you change phones.</span></div>` : ''}
          <div class="stack mt-2">
            <button type="button" class="btn btn--secondary btn--block" data-export-zip ${busy ? 'disabled' : ''}>${raw(icon('download', 18))}${busy === 'zip' ? 'Preparing…' : 'Full backup (books &amp; audio)'}</button>
            <button type="button" class="btn btn--secondary btn--block" data-export-json ${busy ? 'disabled' : ''}>${raw(icon('download', 18))}Notes &amp; progress only (small file)</button>
            <button type="button" class="btn btn--secondary btn--block" data-restore ${busy ? 'disabled' : ''}>${raw(icon('upload', 18))}${busy === 'restore' ? 'Restoring…' : 'Restore from a backup'}</button>
          </div>
          <p class="small muted">Restoring merges your backup with this device. Existing items are not automatically deleted.</p>
        </section>
        <section class="stack">
          <div class="section-head"><span class="kicker">Storage on this device</span></div>
          <dl class="kv"><div><dt>Books</dt><dd>${counts.books}</dd></div><div><dt>Voice reflections</dt><dd>${counts.voices}</dd></div><div><dt>Used</dt><dd>${info.usage != null ? bytes(info.usage) + (info.quota ? ' of ' + bytes(info.quota) : '') : 'unknown'}</dd></div>
            <div><dt>Protected from clean-up</dt><dd>${info.persisted === null ? 'unknown' : info.persisted ? 'Yes' : 'Not guaranteed'}</dd></div>
            ${store.unsavedCount() ? html`<div><dt>Waiting to save</dt><dd>${store.unsavedCount()} item(s) — will retry</dd></div>` : ''}</dl>
          ${info.persisted === false ? html`<button type="button" class="btn btn--secondary btn--sm mt-3" data-persist>Ask the browser to protect my data</button><p class="small muted mt-2">Your browser decides whether it can protect local data from clean-up.</p>` : ''}
        </section>
      </details>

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
        <p class="small mt-3"><strong>Where your data lives.</strong> Books, notes, highlights, positions and reading history stay in this browser’s database on this device; signing in does not upload or sync your library. When you actively use an AI feature, the text and notes submitted for that request are sent to Google’s Gemini service to generate a response. Moving to another phone still requires a backup here and restore there.</p>
        <p class="small mt-3"><strong>Anonymous usage analytics.</strong> BookNest automatically sends limited usage events to PostHog so the developer can understand app opens, feature visits, reading-timer activity and which AI tools are used. A random browser/device identifier is used to recognise repeat activity; it is not your name or email. BookNest does not send book titles, filenames, book text, journal entries, notes, highlights, voice recordings, or AI prompts and responses. Analytics is sent when a connection is available; reading continues to work offline. PostHog may process basic connection data when receiving events. You can learn more in <a href="https://posthog.com/privacy" target="_blank" rel="noopener noreferrer">PostHog’s privacy information</a>.</p>
        <p class="small muted mt-2">Your own files stay yours. BookNest only reads PDFs and EPUBs you add and does not supply books or covers.</p></section>`);
    logoEgg($('#about-logo', page));
    if (!authUser && googleClientId) setupGoogleButton();
    bindMinutes(page, (m) => setSettings({ dailyMinutes: m }), 'goal');
  }
  render(); refreshInfo(); refreshAuth();
  delegate(page, 'click', '[data-auth-signout]', signOut);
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
