/* Smart Study Reminders sheet — dimensional onboarding, BookNest Signature chime, pause/snooze, Web Push + Google Calendar & .ics. */

import { html, raw, $, setHTML, dayKey } from '../util.js';
import { icon, artIcon } from '../icons.js';
import { getSettings, setSettings } from '../settings.js';
import * as store from '../store.js';
import * as stats from '../stats.js';
import * as reminders from '../reminders.js';
import * as chimes from '../chimes.js';
import { openSheet, toast } from '../ui.js';

function triggerBellRing(root) {
  const el = root?.querySelector?.('[data-bell-art]');
  if (!el) return;
  el.classList.remove('is-ringing');
  void el.offsetWidth;
  el.classList.add('is-ringing');
}

export function openRemindersSheet({ onChange = () => {} } = {}) {
  const sheet = openSheet({
    title: 'Study reminders',
    tall: true,
    body: html`<div id="rem-body" class="stack"></div>`,
    onClose: () => {
      offChime();
      chimes.stopMelody();
    },
  });
  const body = $('#rem-body', sheet.el);
  let pushState = { supported: reminders.pushSupported(), subscribed: false, serverReady: false };
  let testing = false;

  async function refreshPush() {
    pushState = await reminders.getPushState();
    draw();
  }

  function currentStreak() {
    const act = stats.readingActivity(store.list('sessions'), store.list('studySessions'));
    return stats.streaks(act.byDay, dayKey()).current;
  }

  function draw() {
    const s = getSettings();
    const r = s.reminders;
    const perm = reminders.permissionState();
    const onboard = reminders.notificationOnboardingState(perm, pushState);
    const summary = reminders.reminderStatusSummary(r);
    const paused = reminders.isPaused(r);
    const snoozed = reminders.isSnoozed(r);
    const daysSet = new Set(r.days || []);
    const preview = reminders.previewMessage(s.dailyMinutes, currentStreak());
    const soundOn = r.soundEnabled !== false;
    const soundId = r.soundId || 'booknest-signature';
    const playingNow = chimes.isPlaying();
    const playingId = chimes.getPlayingId();
    const tz = r.timezone || reminders.DEFAULT_TIMEZONE;
    const gcal = reminders.buildGoogleCalendarUrl({ time: r.time, days: r.days, dailyMinutes: s.dailyMinutes, timezone: tz });
    const pushActive = Boolean(r.enabled && pushState.subscribed && pushState.serverReady);

    setHTML(body, html`
      <div class="notif-onboard rise">
        <div class="notif-onboard__top">
          <div data-bell-art style="flex:none">${raw(artIcon('bell-3d', 52))}</div>
          <div class="notif-onboard__body">
            <h3>${onboard.title}</h3>
            <p>${onboard.body}</p>
            <p class="small muted mt-2"><strong>Schedule:</strong> ${summary.label}</p>
            <div class="rem-actions mt-3">
              ${onboard.showEnable ? html`<button type="button" class="btn btn--primary btn--sm" data-enable-notif>${raw(icon('bell', 15))}Enable notifications</button>` : ''}
              ${onboard.showCheckAgain ? html`<button type="button" class="btn btn--secondary btn--sm" data-check-perm>${raw(icon('refresh', 15))}Check again</button>` : ''}
              ${perm === 'denied' ? html`<a class="btn btn--secondary btn--sm" href="${gcal.url}" target="_blank" rel="noopener noreferrer">${raw(icon('calendar', 15))}Use Google Calendar</a>` : ''}
            </div>
          </div>
        </div>
      </div>

      <label class="switch-row">
        <span class="switch-row__text">
          <strong>Enable study reminders</strong>
          <small>Gentle nudges at your chosen time.</small>
        </span>
        <span class="switch">
          <input type="checkbox" id="rem-on" ${r.enabled ? 'checked' : ''}>
          <span class="switch__track"></span>
        </span>
      </label>

      <div class="field">
        <label class="field__label" for="rem-time">Preferred time</label>
        <input class="input" type="time" id="rem-time" value="${r.time}">
      </div>

      <div class="field">
        <span class="field__label">Reminder days · <span class="muted" style="font-weight:400">${reminders.formatDaysSummary(r.days)}</span></span>
        <div class="daypicks" role="group" aria-label="Days of the week">
          ${reminders.DAYS.map((d) => html`<button type="button" data-day="${d.n}" aria-pressed="${daysSet.has(d.n)}" aria-label="${d.full}">${d.short}</button>`)}
        </div>
      </div>

      <div class="field">
        <label class="switch-row">
          <span class="switch-row__text">
            <strong>BookNest reminder sound</strong>
            <small>Original signature chime or calm 10s melodies while open.</small>
          </span>
          <span class="switch">
            <input type="checkbox" id="rem-sound" ${soundOn ? 'checked' : ''}>
            <span class="switch__track"></span>
          </span>
        </label>
        <div class="melody-list ${soundOn ? '' : 'is-disabled'}" role="radiogroup" aria-label="Choose reminder sound">
          ${chimes.SOUND_OPTIONS.map((m) => {
            const active = soundId === m.id;
            const isThisPlaying = playingNow && playingId === m.id;
            return html`<div class="melody-row ${active ? 'is-selected' : ''}">
              <button type="button" class="melody-pick" role="radio" aria-checked="${active}" data-melody="${m.id}">
                <span class="melody-radio" aria-hidden="true"></span>
                <span class="grow"><strong>${m.name}${m.id === 'booknest-signature' ? ' · Default' : ''}</strong><small class="muted">${m.desc}</small></span>
              </button>
              <button type="button" class="btn btn--secondary btn--sm" data-preview="${m.id}" aria-label="${isThisPlaying ? 'Stop preview' : 'Preview ' + m.name}">
                ${raw(icon(isThisPlaying ? 'stop' : 'volume-2', 15))}${isThisPlaying ? 'Stop' : 'Preview'}
              </button>
            </div>`;
          })}
        </div>
        <span class="field__hint">Custom audio plays reliably while BookNest is open. When closed, Android Chrome uses your phone’s standard notification sound — for loud OS alarms, save the Google Calendar event below.</span>
      </div>

      <div class="field">
        <span class="field__label">Google Calendar recurring study event</span>
        <div class="gcal-card">
          <div class="row" style="gap:10px;align-items:center">
            ${raw(artIcon('calendar-3d', 36))}
            <div>
              <strong>${gcal.title}</strong>
              <p class="small muted">Opens Google Calendar prefilled — tap Save there to confirm.</p>
            </div>
          </div>
          <dl class="gcal-card__grid">
            <dt>Days</dt><dd>${gcal.daysSummary}</dd>
            <dt>Time</dt><dd>${gcal.timeRange} (${gcal.durationMinutes} min)</dd>
            <dt>Time zone</dt><dd>${gcal.timezone}</dd>
          </dl>
          <label class="field mt-3">
            <span class="field__label">Calendar time zone</span>
            <select class="select" id="rem-tz">
              ${reminders.TIMEZONE_OPTIONS.map((opt) => html`<option value="${opt.id}" ${opt.id === tz ? 'selected' : ''}>${opt.label}</option>`)}
            </select>
          </label>
          ${pushActive ? html`<p class="small muted mt-2">${raw(icon('info', 14))} Web Push is also active. Use either Calendar or Push if you’d prefer not to get duplicate reminders.</p>` : ''}
          <div class="rem-actions mt-3">
            <a class="btn btn--primary btn--sm" href="${gcal.url}" target="_blank" rel="noopener noreferrer">${raw(icon('external-link', 15))}Review in Google Calendar</a>
            <button type="button" class="btn btn--secondary btn--sm" data-ics>${raw(icon('calendar', 15))}Download .ics</button>
          </div>
        </div>
      </div>

      ${r.enabled ? html`
        <div class="field">
          <span class="field__label">Pause or snooze</span>
          ${paused || snoozed ? html`
            <button type="button" class="btn btn--primary btn--sm" data-resume>Resume reminders now</button>
          ` : html`
            <div class="rem-actions">
              <button type="button" class="btn btn--secondary btn--sm" data-snooze="1h">Snooze 1 hour</button>
              <button type="button" class="btn btn--secondary btn--sm" data-snooze="tomorrow">Skip today</button>
              <button type="button" class="btn btn--secondary btn--sm" data-pause="3d">Pause 3 days</button>
              <button type="button" class="btn btn--secondary btn--sm" data-pause="7d">Pause 1 week</button>
              <button type="button" class="btn btn--quiet btn--sm" data-pause="indefinite">Pause until I return</button>
            </div>
          `}
        </div>
      ` : ''}

      <label class="switch-row">
        <span class="switch-row__text">
          <strong>Celebrate milestones</strong>
          <small>Acknowledge streaks, hours read, and finished books calmly.</small>
        </span>
        <span class="switch">
          <input type="checkbox" id="rem-milestones" ${r.celebrateMilestones !== false ? 'checked' : ''}>
          <span class="switch__track"></span>
        </span>
      </label>

      <div class="field">
        <span class="field__label">Encouragement preview</span>
        <div class="rem-preview">
          <p class="small"><strong>${preview.title}</strong></p>
          <p class="small muted mt-1">${preview.body}</p>
        </div>
      </div>

      <div class="field">
        <span class="field__label">Test delivery</span>
        <div class="rem-actions">
          <button type="button" class="btn btn--secondary btn--sm" data-test="0" ${testing || perm === 'unsupported' ? 'disabled' : ''}>${raw(icon('bell', 16))}Send test now</button>
          <button type="button" class="btn btn--secondary btn--sm" data-test="10" ${testing || perm === 'unsupported' ? 'disabled' : ''}>Test in 10s (close app)</button>
        </div>
      </div>
    `);
  }

  const offChime = chimes.chimeBus.on('change', draw);
  draw();
  refreshPush();

  body.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'rem-on') {
      chimes.unlockAudio();
      if (t.checked) {
        const res = await reminders.enableReminders();
        triggerBellRing(body);
        if (res.pushSynced) toast('Reminders enabled with background delivery and sound.');
        else if (res.permission === 'granted') toast('Reminders enabled. Connect online anytime for background push.');
        else toast('In-app reminders saved. Enable browser notifications or use Google Calendar for closed-app alerts.');
        await refreshPush();
      } else {
        chimes.stopMelody();
        await reminders.disableReminders();
        toast('Reminders turned off.');
        await refreshPush();
      }
      onChange();
      return;
    }
    if (t.id === 'rem-time' && t.value) {
      await reminders.updateSchedule({ time: t.value });
      draw();
      onChange();
      toast(`Reminder time set to ${t.value}.`, { duration: 2000 });
      return;
    }
    if (t.id === 'rem-tz' && t.value) {
      setSettings({ reminders: { timezone: t.value } });
      draw();
      onChange();
      toast(`Calendar time zone set to ${t.value}.`, { duration: 2200 });
      return;
    }
    if (t.id === 'rem-sound') {
      chimes.unlockAudio();
      if (!t.checked) chimes.stopMelody();
      setSettings({ reminders: { soundEnabled: t.checked } });
      draw();
      onChange();
      toast(t.checked ? 'Reminder sound enabled.' : 'Reminder sound muted.');
      return;
    }
    if (t.id === 'rem-milestones') {
      setSettings({ reminders: { celebrateMilestones: t.checked } });
      onChange();
    }
  });

  body.addEventListener('click', async (e) => {
    if (e.target.closest('[data-bell-art]')) {
      triggerBellRing(body);
      return;
    }

    if (e.target.closest('[data-enable-notif]')) {
      chimes.unlockAudio();
      const res = await reminders.enableReminders();
      triggerBellRing(body);
      await refreshPush();
      onChange();
      if (res.permission === 'granted') {
        chimes.playSuccessChime();
        toast(res.pushSynced ? 'Notifications enabled and connected.' : 'Browser notifications enabled.');
      } else if (res.permission === 'denied') {
        toast('Notifications were blocked. Follow the quick steps shown or use Google Calendar.', { error: true, duration: 6000 });
      }
      return;
    }

    if (e.target.closest('[data-check-perm]')) {
      await refreshPush();
      onChange();
      const perm = reminders.permissionState();
      if (perm === 'granted') {
        const sync = await reminders.syncPushSubscription({ requestIfMissing: true });
        await refreshPush();
        toast(sync.synced ? 'Notifications are active and ready.' : 'Permission is granted.');
      } else {
        toast(perm === 'denied' ? 'Still blocked in browser settings.' : 'Not enabled yet.');
      }
      return;
    }

    const melBtn = e.target.closest('[data-melody]');
    if (melBtn) {
      chimes.unlockAudio();
      const id = melBtn.dataset.melody;
      setSettings({ reminders: { soundId: id, soundEnabled: true } });
      draw();
      onChange();
      return;
    }

    const prevBtn = e.target.closest('[data-preview]');
    if (prevBtn) {
      const id = prevBtn.dataset.preview;
      if (chimes.isPlaying() && chimes.getPlayingId() === id) {
        chimes.stopMelody();
        return;
      }
      triggerBellRing(body);
      const res = await chimes.playMelody(id, {
        onBlocked: () => toast('Tap Preview once more to allow audio in your browser.', { error: true }),
      });
      if (!res.ok && res.reason === 'unsupported') {
        toast('Audio synthesis isn’t supported in this browser.', { error: true });
      }
      return;
    }

    const dayBtn = e.target.closest('[data-day]');
    if (dayBtn) {
      const n = Number(dayBtn.dataset.day);
      const cur = new Set(getSettings().reminders.days || []);
      if (cur.has(n)) {
        if (cur.size <= 1) { toast('Keep at least one day selected, or pause reminders.'); return; }
        cur.delete(n);
      } else {
        cur.add(n);
      }
      await reminders.updateSchedule({ days: [...cur] });
      draw();
      onChange();
      return;
    }

    const sn = e.target.closest('[data-snooze]');
    if (sn) {
      await reminders.snoozeReminders(sn.dataset.snooze);
      draw();
      onChange();
      toast(sn.dataset.snooze === '1h' ? 'Snoozed for 1 hour.' : 'Skipped for today. See you tomorrow.');
      return;
    }

    const ps = e.target.closest('[data-pause]');
    if (ps) {
      await reminders.pauseReminders(ps.dataset.pause);
      draw();
      onChange();
      toast('Reminders paused. Resume whenever you’re ready.');
      return;
    }

    if (e.target.closest('[data-resume]')) {
      await reminders.pauseReminders(null);
      await reminders.snoozeReminders(null);
      draw();
      onChange();
      toast('Reminders resumed.');
      return;
    }

    const testBtn = e.target.closest('[data-test]');
    if (testBtn) {
      const delay = Number(testBtn.dataset.test) || 0;
      testing = true; draw();
      const res = await reminders.sendTestReminder({ delaySeconds: delay });
      testing = false;
      triggerBellRing(body);
      await refreshPush();
      onChange();
      if (!res.ok) {
        toast(res.reason === 'rate-limited'
          ? (res.message || 'Please wait a moment before sending another test.')
          : 'Could not send notification. Check browser notification permission.', { error: true });
      } else if (delay > 0) {
        toast(res.mode === 'push'
          ? `Test push scheduled in ${delay}s — you can close or minimize BookNest now.`
          : `Local test scheduled in ${delay}s (keep BookNest open without push server).`, { duration: 6000 });
      } else {
        toast('Test notification sent.');
      }
      return;
    }

    if (e.target.closest('[data-ics]')) {
      reminders.downloadCalendarReminder();
      toast('Open the downloaded .ics file to add it to your phone calendar.');
    }
  });

  return sheet;
}

/** Foreground due-reminder sheet with ringing brass bell, Start reading, Snooze 1h, and Stop/Dismiss controls. */
export function openReminderAlert({ reason = 'scheduled' } = {}) {
  const s = getSettings();
  const r = s.reminders;
  const cont = store.continueBook();
  const soundOn = r.soundEnabled !== false;
  const soundId = r.soundId || 'booknest-signature';
  let audioBlocked = false;

  const sheet = openSheet({
    title: reason === 'snooze' ? 'Reminder snooze ended' : 'Time to read',
    body: html`<div id="rem-alert" class="stack"></div>`,
    footer: html`
      <button type="button" class="btn btn--secondary" data-rem-snooze>Snooze 1h</button>
      <button type="button" class="btn btn--primary" data-rem-go>${raw(icon('book-open', 18))}${cont ? 'Start reading' : 'Open timer'}</button>
    `,
    onClose: () => {
      offChime();
      chimes.stopMelody();
    },
  });

  const host = $('#rem-alert', sheet.el);
  const draw = () => {
    const playing = chimes.isPlaying();
    const act = stats.readingActivity(store.list('sessions'), store.list('studySessions'));
    const streak = stats.streaks(act.byDay, dayKey()).current;
    const msg = reminders.previewMessage(s.dailyMinutes, streak);

    setHTML(host, html`
      <div class="row" style="gap:14px;align-items:center">
        <div data-bell-art class="${playing ? 'is-ringing' : ''}" style="flex:none">${raw(artIcon('bell-3d', 56))}</div>
        <div>
          <p class="serif" style="font-size:var(--t-lead)"><strong>${msg.title}</strong></p>
          <p class="small muted mt-1">${msg.body}</p>
        </div>
      </div>
      ${cont ? html`<p class="small">Next up: <strong>${cont.title}</strong></p>` : ''}
      ${soundOn ? html`
        <div class="row row--between" style="gap:10px;flex-wrap:wrap">
          ${playing ? html`
            <span class="small muted">${raw(icon('music', 15))} Playing reminder sound…</span>
            <button type="button" class="btn btn--secondary btn--sm" data-rem-stop>${raw(icon('stop', 14))}Stop sound</button>
          ` : audioBlocked ? html`
            <span class="small muted">Tap to hear your reminder sound.</span>
            <button type="button" class="btn btn--secondary btn--sm" data-rem-play>${raw(icon('volume-2', 15))}Play sound</button>
          ` : html`<span class="small muted">${raw(icon('music', 15))} Sound finished</span>`}
        </div>
      ` : ''}
    `);
  };

  const offChime = chimes.chimeBus.on('change', draw);
  draw();

  if (soundOn) {
    chimes.playMelody(soundId, {
      onBlocked: () => { audioBlocked = true; draw(); },
    });
  }

  sheet.el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-rem-stop]')) {
      chimes.stopMelody();
      return;
    }
    if (e.target.closest('[data-rem-play]')) {
      audioBlocked = false;
      triggerBellRing(host);
      await chimes.playMelody(soundId);
      draw();
      return;
    }
    if (e.target.closest('[data-rem-snooze]')) {
      chimes.stopMelody();
      await reminders.snoozeReminders('1h');
      sheet.close();
      toast('Snoozed for 1 hour.');
      return;
    }
    if (e.target.closest('[data-rem-go]')) {
      chimes.stopMelody();
      sheet.close();
      if (cont && cont.fileId) location.hash = '#/read/' + cont.id;
      else if (cont) location.hash = '#/book/' + cont.id;
      else location.hash = '#/plan';
    }
  });

  return sheet;
}
