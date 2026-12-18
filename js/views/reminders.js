/* Smart Study Reminders sheet — flexible schedules, musical chimes, pause/snooze, Web Push + offline .ics. */

import { html, raw, $, setHTML, dayKey } from '../util.js';
import { icon } from '../icons.js';
import { getSettings, setSettings } from '../settings.js';
import * as store from '../store.js';
import * as stats from '../stats.js';
import * as reminders from '../reminders.js';
import * as chimes from '../chimes.js';
import { openSheet, toast } from '../ui.js';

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
    const summary = reminders.reminderStatusSummary(r);
    const paused = reminders.isPaused(r);
    const snoozed = reminders.isSnoozed(r);
    const daysSet = new Set(r.days || []);
    const preview = reminders.previewMessage(s.dailyMinutes, currentStreak());
    const soundOn = r.soundEnabled !== false;
    const soundId = r.soundId || 'kalimba';
    const playingNow = chimes.isPlaying();
    const playingId = chimes.getPlayingId();

    let deliveryNote;
    if (perm === 'unsupported') {
      deliveryNote = 'This browser doesn’t support web notifications. Musical reminders still play while BookNest is open; use Calendar (.ics) for offline phone alarms.';
    } else if (perm === 'denied') {
      deliveryNote = 'Notifications are blocked in browser settings. Musical reminders still play while BookNest is open, or use the calendar alarm (.ics).';
    } else if (r.enabled && pushState.subscribed && pushState.serverReady) {
      deliveryNote = 'Background Web Push is active for closed-app alerts (uses your device’s default notification sound). Gentle 10-second melodies play when BookNest is open.';
    } else if (r.enabled && !navigator.onLine) {
      deliveryNote = 'You are offline right now. Your schedule and melody work locally, and background push will sync next time you’re online.';
    } else if (r.enabled && pushState.supported && !pushState.serverReady) {
      deliveryNote = 'Open-app musical reminders work offline. Use the calendar alarm (.ics) for guaranteed offline phone alarms when the app is closed.';
    } else {
      deliveryNote = 'Reminders are optional and stay off unless you turn them on. No books, notes, or reading history ever leave your device.';
    }

    setHTML(body, html`
      <div class="notice notice--info">
        ${raw(icon('bell', 18))}
        <div>
          <strong>${summary.label}</strong>
          <div class="small mt-1">${deliveryNote}</div>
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
            <strong>Musical reminder sound (~10s)</strong>
            <small>Plays a calm melody when BookNest is open.</small>
          </span>
          <span class="switch">
            <input type="checkbox" id="rem-sound" ${soundOn ? 'checked' : ''}>
            <span class="switch__track"></span>
          </span>
        </label>
        <div class="melody-list ${soundOn ? '' : 'is-disabled'}" role="radiogroup" aria-label="Choose reminder melody">
          ${chimes.MELODIES.map((m) => {
            const active = soundId === m.id;
            const isThisPlaying = playingNow && playingId === m.id;
            return html`<div class="melody-row ${active ? 'is-selected' : ''}">
              <button type="button" class="melody-pick" role="radio" aria-checked="${active}" data-melody="${m.id}">
                <span class="melody-radio" aria-hidden="true"></span>
                <span class="grow"><strong>${m.name}</strong><small class="muted">${m.desc}</small></span>
              </button>
              <button type="button" class="btn btn--secondary btn--sm" data-preview="${m.id}" aria-label="${isThisPlaying ? 'Stop preview' : 'Preview ' + m.name}">
                ${raw(icon(isThisPlaying ? 'stop' : 'volume-2', 15))}${isThisPlaying ? 'Stop' : 'Preview'}
              </button>
            </div>`;
          })}
        </div>
        <span class="field__hint">Browser rules allow custom 10-second melodies only while BookNest is open. When the app is closed, Android and browser notifications use your phone’s standard sound — or tap Calendar alarm (.ics) below for an offline alarm.</span>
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
        <span class="field__label">Test &amp; offline backup</span>
        <div class="rem-actions">
          <button type="button" class="btn btn--secondary btn--sm" data-test="0" ${testing || perm === 'unsupported' ? 'disabled' : ''}>${raw(icon('bell', 16))}Send test now</button>
          <button type="button" class="btn btn--secondary btn--sm" data-test="10" ${testing || perm === 'unsupported' ? 'disabled' : ''}>Test in 10s (close app)</button>
          <button type="button" class="btn btn--secondary btn--sm" data-ics>${raw(icon('calendar', 16))}Calendar alarm (.ics)</button>
        </div>
        <span class="field__hint">The .ics calendar file runs offline on your phone’s clock for the exact days and time you picked above.</span>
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
        if (res.pushSynced) toast('Reminders enabled with background delivery and sound.');
        else if (res.permission === 'granted') toast('Reminders enabled.');
        else toast('In-app reminders saved. Add Calendar (.ics) or enable browser notifications for closed-app alerts.');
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
    if (t.id === 'rem-sound') {
      chimes.unlockAudio();
      if (!t.checked) chimes.stopMelody();
      setSettings({ reminders: { soundEnabled: t.checked } });
      draw();
      onChange();
      toast(t.checked ? 'Reminder melody enabled.' : 'Reminder melody muted.');
      return;
    }
    if (t.id === 'rem-milestones') {
      setSettings({ reminders: { celebrateMilestones: t.checked } });
      onChange();
    }
  });

  body.addEventListener('click', async (e) => {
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

/** Foreground due-reminder sheet with Start reading, Snooze 1h, and Stop/Dismiss controls. */
export function openReminderAlert({ reason = 'scheduled' } = {}) {
  const s = getSettings();
  const r = s.reminders;
  const cont = store.continueBook();
  const soundOn = r.soundEnabled !== false;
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
      <div class="rem-preview">
        <p class="serif" style="font-size:var(--t-lead)"><strong>${msg.title}</strong></p>
        <p class="small muted mt-1">${msg.body}</p>
      </div>
      ${cont ? html`<p class="small">Next up: <strong>${cont.title}</strong></p>` : ''}
      ${soundOn ? html`
        <div class="row row--between" style="gap:10px;flex-wrap:wrap">
          ${playing ? html`
            <span class="small muted">${raw(icon('music', 15))} Playing melody…</span>
            <button type="button" class="btn btn--secondary btn--sm" data-rem-stop>${raw(icon('stop', 14))}Stop sound</button>
          ` : audioBlocked ? html`
            <span class="small muted">Tap to hear your reminder melody.</span>
            <button type="button" class="btn btn--secondary btn--sm" data-rem-play>${raw(icon('volume-2', 15))}Play melody</button>
          ` : html`<span class="small muted">${raw(icon('music', 15))} Melody finished</span>`}
        </div>
      ` : ''}
    `);
  };

  const offChime = chimes.chimeBus.on('change', draw);
  draw();

  if (soundOn) {
    chimes.playMelody(r.soundId || 'kalimba', {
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
      await chimes.playMelody(r.soundId || 'kalimba');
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
