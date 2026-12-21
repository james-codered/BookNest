/* Plan — the reading timer and the daily plan.
   The timer panel is shared: it lives on this screen and inside a sheet in the reader. */

import { html, raw, esc, $, delegate, setHTML, dayKey, addDays, fmtClock, fmtKey, fmtDur, plural } from '../util.js';
import { icon, artIcon } from '../icons.js';
import { getSettings, setSettings } from '../settings.js';
import * as store from '../store.js';
import * as timer from '../timer.js';
import * as stats from '../stats.js';
import { openSheet, confirmDialog, toast, undoToast, bar, emptyState } from '../ui.js';
import { minutesPicker, bindMinutes, bookOptions } from '../widgets.js';
import * as reminders from '../reminders.js';
import { openRemindersSheet } from './reminders.js';

/* ---------------- timer panel ---------------- */
export function renderTimerPanel(host, { bookId = null } = {}) {
  let minutes = getSettings().lastTimerMinutes;
  let chosenBook = bookId;

  function draw() {
    const s = timer.snapshot();
    const books = store.activeBooks().filter((b) => b.status !== 'completed' || b.id === chosenBook);
    if (s.status === 'idle') {
      setHTML(host, html`<div class="timerpanel">
        <p class="kicker">Reading session</p>
        ${minutesPicker(minutes)}
        <label class="field mt-4"><span class="field__label">Book</span>
          <select class="select" id="tp-book">${bookOptions(books, chosenBook, { none: 'No particular book' })}</select></label>
        <button type="button" class="btn btn--primary btn--lg btn--block mt-4" data-tp-start>${raw(icon('play', 20))}<span data-tp-start-txt>Start ${plural(minutes, 'minute')}</span></button>
        <p class="small muted mt-3">Time spent paused or away from the app is never counted.</p>
      </div>`);
      bindMinutes(host, (m) => { minutes = m; setSettings({ lastTimerMinutes: m }); const lbl = $('[data-tp-start-txt]', host); if (lbl) lbl.textContent = `Start ${plural(m, 'minute')}`; });
      return;
    }
    const running = s.status === 'running';
    const book = s.bookId ? store.bookById(s.bookId) : null;
    const reason = s.pauseReason === 'recovered' ? 'Restored after the app closed. Paused where you left off.' : s.pauseReason === 'away' ? 'Paused while you were away.' : running ? '' : 'Paused.';
    const frac = Math.min(1, s.elapsed / s.planned);
    setHTML(host, html`<div class="timerpanel is-active">
      <p class="kicker">${running ? 'Reading' : 'Paused'}${book ? ' · ' + book.title : ''}</p>
      <div class="ring" style="--p:${frac.toFixed(4)}" role="timer" aria-label="Time remaining">
        <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="54" class="ring__bg"/><circle cx="60" cy="60" r="54" class="ring__fg" id="tp-arc" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${(1 - frac).toFixed(4)}"/></svg>
        <div class="ring__time"><span class="num" id="tp-clock">${fmtClock(s.remaining)}</span><small>of ${Math.round(s.planned / 60)} min</small></div>
      </div>
      ${reason ? html`<p class="small muted center">${reason}</p>` : ''}
      <div class="row row--center mt-4" style="gap:12px">
        <button type="button" class="btn ${running ? 'btn--secondary' : 'btn--primary'} btn--lg" data-tp-toggle>${raw(icon(running ? 'pause' : 'play', 20))}${running ? 'Pause' : 'Resume'}</button>
        <button type="button" class="btn btn--secondary btn--lg" data-tp-finish>${raw(icon('check', 20))}Finish</button>
      </div>
      <label class="field mt-4"><span class="field__label">Book</span>
        <select class="select" id="tp-book">${bookOptions(store.activeBooks(), s.bookId, { none: 'No particular book' })}</select></label>
      <button type="button" class="textbtn textbtn--danger mt-3" data-tp-discard>Discard this session</button>
    </div>`);
  }
  draw();

  const offs = [];
  offs.push(timer.timerBus.on('change', draw));
  offs.push(timer.timerBus.on('tick', (s) => {
    const c = $('#tp-clock', host); if (c) c.textContent = fmtClock(s.remaining);
    const a = $('#tp-arc', host); if (a) a.setAttribute('stroke-dashoffset', (1 - Math.min(1, s.elapsed / s.planned)).toFixed(4));
  }));

  host.addEventListener('change', (e) => {
    if (e.target.id !== 'tp-book') return;
    chosenBook = e.target.value || null;
    if (timer.isActive()) timer.setBook(chosenBook);
  });
  host.addEventListener('click', async (e) => {
    if (e.target.closest('[data-tp-start]')) { timer.start({ minutes, bookId: chosenBook }); return; }
    if (e.target.closest('[data-tp-toggle]')) { timer.snapshot().status === 'running' ? timer.pause('user') : timer.resume(); return; }
    if (e.target.closest('[data-tp-finish]')) {
      const r = await timer.finish();
      if (r && r.tooShort) {
        const ok = await confirmDialog({ title: 'Very short session', message: 'Less than 20 seconds has been recorded. Save it anyway?', confirmLabel: 'Save anyway', cancelLabel: 'Keep going' });
        if (ok) await timer.finish({ force: true });
      }
      return;
    }
    if (e.target.closest('[data-tp-discard]')) {
      const ok = await confirmDialog({ title: 'Discard this session?', message: 'The time recorded so far will not be saved.', confirmLabel: 'Discard', danger: true });
      if (ok) timer.discard();
    }
  });
  return () => offs.forEach((f) => f());
}

export function openTimerSheet({ bookId = null } = {}) {
  const sheet = openSheet({ title: 'Timer', body: html`<div id="tp"></div>` });
  const off = renderTimerPanel($('#tp', sheet.el), { bookId });
  const c = sheet.close; sheet.close = (r) => { off(); c(r); };
  return sheet;
}

/* ---------------- plan form ---------------- */
export function openPlanForm({ bookId = null, plan = null } = {}) {
  const editing = !!plan;
  const books = store.activeBooks().filter((b) => b.status !== 'completed' || (plan && plan.bookId === b.id));
  if (!books.length) { toast('Add a book first, then plan your reading.'); return; }
  const existingFor = (id) => store.list('plans').find((p) => p.bookId === id && p.status === 'active');
  let minutes = plan ? plan.dailyMinutes : getSettings().dailyMinutes;
  let selected = plan ? plan.bookId : (bookId && books.find((b) => b.id === bookId) ? bookId : books[0].id);
  const tomorrow = addDays(dayKey(), 1);

  const sheet = openSheet({
    title: editing ? 'Edit plan' : 'New reading plan', tall: true,
    body: html`<form id="pf" class="stack" novalidate>
      <label class="field"><span class="field__label">Book</span><select class="select" name="book" ${editing ? 'disabled' : ''}>${bookOptions(books, selected)}</select></label>
      <div class="field"><span class="field__label">Minutes a day</span>${minutesPicker(minutes)}</div>
      <label class="field"><span class="field__label">Finish by (optional)</span><input class="input" type="date" name="finishBy" min="${tomorrow}" value="${plan && plan.finishBy ? plan.finishBy : ''}">
        <span class="field__hint">With a date, BookNest divides what’s left into daily targets. Without one, you get a finish estimate from your real pace once you’ve read a few sessions.</span></label>
      <div id="pf-err" class="notice notice--error" role="alert" hidden></div>
    </form>`,
    footer: html`${editing ? html`<button type="button" class="btn btn--quiet" data-del style="color:var(--danger)">Delete plan</button>` : ''}<button type="submit" form="pf" class="btn btn--primary">Save plan</button>`,
  });
  bindMinutes(sheet.el, (m) => { minutes = m; });
  const form = $('#pf', sheet.el);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fb = form.finishBy.value || null;
    const err = $('#pf-err', sheet.el);
    if (fb && fb < dayKey()) { err.textContent = 'The finish date can’t be in the past.'; err.hidden = false; return; }
    const bid = editing ? plan.bookId : form.book.value;
    const prev = plan || existingFor(bid);
    const rec = await store.upsert('plans', { ...(prev || {}), bookId: bid, dailyMinutes: minutes, finishBy: fb, status: 'active' });
    if (!rec) { err.textContent = 'Couldn’t save the plan. Try again.'; err.hidden = false; return; }
    sheet.close(); toast('Plan saved.');
  });
  sheet.foot.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-del]')) return;
    const copy = plan; sheet.close(); await store.remove('plans', plan.id);
    undoToast('Plan deleted.', () => store.upsert('plans', copy));
  });
}

/* ---------------- screen ---------------- */
export async function mount(root, _p, ctx) {
  root.innerHTML = '<div class="page" id="pl"><header class="screen-head"><div><h1 class="display">Plan</h1><p class="muted">A steady daily habit beats a heroic weekend.</p></div></header><div id="pl-timer" class="card"></div><div id="pl-body"></div></div>';
  const off = renderTimerPanel($('#pl-timer', root), { bookId: (store.continueBook() || {}).id || null });
  ctx.cleanup(off);
  const body = $('#pl-body', root);

  function render() {
    const s = getSettings();
    const sessions = store.list('sessions');
    const studySessions = store.list('studySessions');
    const act = stats.readingActivity(sessions, studySessions);
    const byDay = act.byDay;
    const todaySec = byDay.get(dayKey()) || 0;
    const plans = store.list('plans').filter((p) => p.status === 'active' && store.bookById(p.bookId) && !store.bookById(p.bookId).removedAt);
    const goal = s.dailyMinutes;
    const remSummary = reminders.reminderStatusSummary(s.reminders);
    const remPausedOrSnoozed = reminders.isPaused(s.reminders) || reminders.isSnoozed(s.reminders);

    setHTML(body, html`
      <section aria-label="Daily goal"><div class="section-head"><span class="kicker">Daily goal</span><button type="button" class="textbtn" data-goal style="order:3">Change</button></div>
        <p class="serif" style="font-size:var(--t-lead)"><span class="num">${Math.round(todaySec / 60)}</span> of ${goal} minutes today</p>
        <div class="bar bar--thick mt-2" style="--p:${Math.min(1, todaySec / (goal * 60)).toFixed(3)}"><i></i></div></section>

      <section aria-label="Study reminders"><div class="section-head"><span class="kicker">Study reminders</span><button type="button" class="textbtn" data-reminders style="order:3">${s.reminders.enabled ? 'Manage' : 'Set up'}</button></div>
        <div class="card stack">
          <div class="row row--between" style="gap:12px;align-items:center">
            <div class="row" style="gap:12px;align-items:center">
              ${raw(artIcon('bell-3d', 36))}
              <div>
                <strong>${remSummary.label}</strong>
                <p class="small muted mt-1">${remSummary.detail}</p>
              </div>
            </div>
            ${s.reminders.enabled && remPausedOrSnoozed
              ? html`<button type="button" class="btn btn--secondary btn--sm" data-reminders-resume>Resume</button>`
              : ''}
          </div>
          ${s.reminders.enabled && reminders.permissionState() === 'default' && !s.reminders.notifPromptDismissedAt ? html`
            <div class="rem-actions" style="border-top:1px solid var(--line);padding-top:10px">
              <button type="button" class="btn btn--primary btn--sm" data-plan-enable-notif>${raw(icon('bell', 14))}Enable notifications</button>
              <button type="button" class="btn btn--quiet btn--sm" data-plan-dismiss-notif>Not now</button>
            </div>
          ` : ''}
        </div>
      </section>

      <section aria-label="Reading plans"><div class="section-head"><span class="kicker">Reading plans</span><button type="button" class="textbtn" data-newplan style="order:3">${raw(icon('plus', 14))} New</button></div>
        ${plans.length ? html`<ul class="plans">${plans.map((p) => planCard(p, sessions, act.entries))}</ul>`
          : emptyState({ art: 'cards', title: 'No plans yet', text: 'Choose a book, a daily time and (if you like) a finish date.', cta: 'Create a plan', ctaAttr: 'data-newplan' })}
      </section>`);
  }
  function planCard(p, sessions, activityEntries) {
    const b = store.bookById(p.bookId);
    const t = stats.planTarget(b, p, sessions, dayKey(), activityEntries);
    const days = stats.planDays(activityEntries, b.id, p.dailyMinutes);
    const est = !p.finishBy ? stats.estimateFinish(b, p.dailyMinutes, sessions) : null;
    const pace = stats.paceFor(sessions, b.id);
    return html`<li class="plan">
      <div class="row row--between"><a class="plan__title serif" href="#/book/${b.id}">${b.title}</a>
        <button type="button" class="iconbtn" data-editplan="${p.id}" aria-label="Edit plan for ${b.title}">${raw(icon('pencil', 18))}</button></div>
      <p class="small muted">${p.dailyMinutes} min a day${p.finishBy ? ` · finish by ${fmtKey(p.finishBy, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}</p>
      ${p.finishBy ? (t.overdue ? html`<p class="notice mt-3">${raw(icon('calendar', 18))}<span>The finish date has passed. Edit the plan to choose a new one.</span></p>` : html`
        <div class="plan__target mt-3"><span class="kicker">Today’s target</span>
          <p class="serif" style="font-size:var(--t-lead)">${t.hitToday ? 'Done for today — you’re on track.' : t.todayTargetPage ? `Read up to page ${t.todayTargetPage}` : `Reach ${Math.round(t.todayTarget * 100)}%`}</p>
          <p class="small muted">${t.perDayPages ? `About ${plural(t.perDayPages, 'page')} a day` : `About ${Math.max(1, Math.round(t.perDay * 100))}% a day`} · ${plural(t.daysLeft, 'day')} left</p></div>
        ${t.schedule.length > 1 ? html`<details class="mt-3"><summary class="small">Next ${t.schedule.length} days</summary><ul class="sched">${t.schedule.map((d) => html`<li><span>${fmtKey(d.key, { weekday: 'short', day: 'numeric', month: 'short' })}</span><span class="num">${d.page ? 'p. ' + d.page : Math.round(d.target * 100) + '%'}</span></li>`)}</ul></details>` : ''}`)
        : est ? html`<p class="mt-3 serif" style="font-size:var(--t-lead)">At your pace, finish around <strong>${fmtKey(est.date, { day: 'numeric', month: 'short', year: 'numeric' })}</strong></p>
            <p class="small muted">Based on ${plural(est.basedOnSessions, 'recorded session')} (~${est.minutesLeft} min left).</p>`
        : html`<p class="small muted mt-3">${pace ? '' : 'A finish estimate appears after a few timed sessions with progress recorded. Nothing is guessed before then.'}</p>`}
      <div class="plandays mt-3" role="img" aria-label="Last seven days">${days.map((d) => html`<span class="plandays__d ${d.met ? 'is-met' : d.some ? 'is-some' : ''} ${d.isToday ? 'is-today' : ''}" title="${fmtKey(d.key)} · ${fmtDur(d.seconds)}"></span>`)}</div>
    </li>`;
  }
  render();
  ctx.onData(render, ['plans', 'sessions', 'studySessions', 'books']);

  delegate(body, 'click', '[data-reminders]', () => openRemindersSheet({ onChange: render }));
  delegate(body, 'click', '[data-reminders-resume]', async () => {
    await reminders.pauseReminders(null);
    await reminders.snoozeReminders(null);
    render();
    toast('Reminders resumed.');
  });
  delegate(body, 'click', '[data-plan-enable-notif]', async () => {
    const res = await reminders.enableReminders();
    render();
    if (res.permission === 'granted') toast(res.pushSynced ? 'Notifications enabled and connected.' : 'Browser notifications enabled.');
    else if (res.permission === 'denied') toast('Notifications were blocked. Open Manage reminders for help.', { error: true });
  });
  delegate(body, 'click', '[data-plan-dismiss-notif]', () => {
    setSettings({ reminders: { notifPromptDismissedAt: Date.now() } });
    render();
  });
  delegate(body, 'click', '[data-newplan]', () => openPlanForm({}));
  delegate(body, 'click', '[data-editplan]', (_e, el) => openPlanForm({ plan: store.S.plans.get(el.dataset.editplan) }));
  delegate(body, 'click', '[data-goal]', () => {
    let m = getSettings().dailyMinutes;
    const sheet = openSheet({ title: 'Daily goal', body: html`<div class="stack"><p class="muted">How long do you want to read each day?</p>${minutesPicker(m)}</div>`, footer: html`<button type="button" class="btn btn--primary" data-ok>Save</button>` });
    bindMinutes(sheet.el, (v) => { m = v; });
    sheet.foot.addEventListener('click', () => { setSettings({ dailyMinutes: m }); sheet.close(); render(); toast('Daily goal updated.'); });
  });
}
