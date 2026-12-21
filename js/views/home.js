/* Home — a personal, editorial front page. Warm return context, honest progress, and one clear step back in. */

import { html, raw, esc, $, delegate, dayKey, greeting, fmtDur, relDay, excerpt, setHTML, softBreak, plural } from '../util.js';
import { icon, logoMark, artIcon } from '../icons.js';
import { getSettings } from '../settings.js';
import * as store from '../store.js';
import * as stats from '../stats.js';
import { coverHTML, hydrateCovers, bar, locationText, toast } from '../ui.js';
import { voicePlayerHTML } from '../widgets.js';
import { bindAudioPlayer } from '../voice.js';
import { logoEgg } from '../egg.js';
import * as reminders from '../reminders.js';
import { openRemindersSheet } from './reminders.js';

const KIND_LABEL = { reflection: 'Reflection', lesson: 'Lesson', quote: 'Quotation', note: 'Note' };

export async function mount(root, _params, ctx) {
  root.innerHTML = '<div class="page home" id="home"></div>';
  const page = $('#home', root);
  const today = () => dayKey();
  const intentionDay = today();
  let intention = await store.getIntention(intentionDay);
  if (!getSettings().reminders.lastCelebrated?.length) {
    reminders.checkMilestones({ announce: false });
  }
  let playerCleanup = null;
  const clearPlayer = () => { if (playerCleanup) { try { playerCleanup(); } catch { /* ignore */ } playerCleanup = null; } };
  ctx.cleanup(clearPlayer);

  function render() {
    clearPlayer();
    const s = getSettings();
    const sessions = store.list('sessions');
    const studySessions = store.list('studySessions');
    const recalls = store.list('recalls');
    const notes = store.list('notes');
    const voiceNotes = store.list('voiceNotes');
    const cards = store.list('cards');
    const cont = store.continueBook();
    const ret = stats.returnContext({
      book: cont, sessions, studySessions, recalls, notes, voiceNotes, cards, today: today(),
    });
    const act = ret.activity;
    const byDay = act.byDay;
    const todaySec = byDay.get(today()) || 0;
    const goalSec = s.dailyMinutes * 60;
    const streak = stats.streaks(byDay, today());
    const week = stats.currentWeek(byDay, today());
    const weekMax = Math.max(goalSec, ...week.map((d) => d.seconds), 1);
    const daysThisWeek = week.filter((d) => d.seconds >= stats.READING_DAY_SECONDS).length;
    const recent = store.activeBooks().filter((b) => b.lastOpenedAt).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, 8);

    const recentNotes = notes.map((n) => ({ t: 'note', at: n.updatedAt || n.createdAt || 0, n }));
    const recentVoices = voiceNotes.map((v) => ({ t: 'voice', at: v.createdAt || v.updatedAt || 0, v }));
    const entries = [...recentNotes, ...recentVoices].sort((a, b) => b.at - a.at).slice(0, 3);

    const hasBooks = store.activeBooks().length > 0;
    const dateLabel = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    const goalMin = Math.round(todaySec / 60);
    const habitCue = reminders.getHabitEncouragement({ sessions, activityCount: act.sessionCount, todaySec, goalSec, streak });
    const remSummary = reminders.reminderStatusSummary(s.reminders);
    const ref = ret.lastReflection;
    const dueCard = ret.dueCard;

    setHTML(page, html`
      <header class="masthead">
        <button type="button" class="logo" id="logo" aria-label="BookNest">${raw(logoMark(24))}<span>BookNest</span></button>
        <a class="avatar" href="#/profile" aria-label="Profile and settings">${s.name ? html`<span class="serif">${s.name.trim()[0].toUpperCase()}</span>` : raw(icon('user', 20))}</a>
      </header>

      <section class="greet">
        <p class="kicker">${dateLabel}</p>
        <h1 class="display">${greeting()}${s.name ? html`, <span class="italic">${s.name}</span>` : ''}.</h1>
        ${ret.isReturning ? html`<p class="return-banner mt-3">${raw(icon('leaf', 16))}<span>Welcome back${s.name ? `, ${s.name}` : ''}. It’s been ${plural(ret.inactivityDays, 'day')} — pick up gently for just five minutes if you like.</span></p>` : ''}
      </section>

      <section class="hero" aria-labelledby="hero-h">
        ${cont ? html`
          <div class="hero__cover">${coverHTML(cont)}</div>
          <div class="hero__text">
            <p class="kicker" id="hero-h">${cont.status === 'reading' ? 'Continue reading' : 'Up next'}</p>
            <h2 class="clamp-3">${softBreak(cont.title)}</h2>
            ${cont.author ? html`<p class="muted small">${cont.author}</p>` : ''}
            <div class="hero__progress">${bar(cont.progress)}<span class="small muted">${locationText(cont)}${ret.lastStudyPages ? ` · last session p. ${ret.lastStudyPages.range}` : ''}</span></div>
          </div>
          ${ref || dueCard ? html`
            <div class="hero__context">
              ${ref ? html`<div class="hero__ctx-item">
                <span class="kicker">Last reflection${!ref.forCurrentBook && ref.bookId && store.bookTitle(ref.bookId) ? ' · ' + store.bookTitle(ref.bookId) : ''}</span>
                ${ref.type === 'voice' ? html`
                  ${ref.title ? html`<p class="small" style="font-weight:600;margin-top:4px">${ref.title}</p>` : ''}
                  ${voicePlayerHTML({ id: ref.voiceId, durationSec: ref.durationSec, audioMissing: ref.audioMissing, compact: true })}
                ` : html`<p class="serif small clamp-2 mt-1">“${excerpt(ref.text, 140)}”</p>`}
              </div>` : ''}
              ${dueCard ? html`<div class="hero__cardrow">
                <div class="grow">
                  <span class="kicker">Due question${!dueCard.forCurrentBook && dueCard.card.bookId && store.bookTitle(dueCard.card.bookId) ? ' · ' + store.bookTitle(dueCard.card.bookId) : ''}</span>
                  <p class="serif small clamp-2 mt-1">${dueCard.card.q}</p>
                </div>
                <button type="button" class="btn btn--secondary btn--sm" data-test-card="${dueCard.card.id}">Test yourself</button>
              </div>` : ''}
            </div>` : ''}
          <div class="hero__actions">
            <a class="btn btn--primary btn--lg btn--block" href="${cont.fileId ? '#/read/' + cont.id : '#/book/' + cont.id}">${raw(icon('book-open', 20))}${cont.status === 'reading' ? 'Continue reading' : 'Start reading'}</a>
            <div class="hero__subactions">
              <button type="button" class="textbtn" data-quick-start="${esc(cont.id)}">${raw(icon('timer', 15))}5-min quick start</button>
              <button type="button" class="textbtn" data-start-session="${esc(cont.id)}">Start ${s.lastTimerMinutes}-min session</button>
            </div>
          </div>` : hasBooks ? html`
          <div class="hero__empty">
            <p class="kicker" id="hero-h">Your shelf</p>
            <h2>Choose what to read next</h2>
            <p class="muted">Add a PDF or EPUB, or open a book from your library to begin.</p>
            <a class="btn btn--primary" href="#/library">Open library</a>
          </div>` : html`
          <div class="hero__empty">
            <div class="mb-2">${raw(artIcon('book-3d', 62))}</div>
            <p class="kicker" id="hero-h">Begin</p>
            <h2>Your shelf is empty</h2>
            <p class="muted">Import a PDF or EPUB you already own. BookNest will remember exactly where you stopped.</p>
            <button type="button" class="btn btn--primary" data-add-book>${raw(icon('plus', 18))}Add your first book</button>
          </div>`}
      </section>

      <section class="today" aria-label="Today">
        <div class="section-head"><span class="kicker">Today</span><button type="button" class="textbtn" data-reminders style="order:3">${raw(icon('bell', 14))}${s.reminders.enabled ? remSummary.label : 'Set reminder'}</button></div>
        <div class="today__row">
          <div>
            <div class="today__big"><span class="num">${goalMin}</span><span class="today__of"> of ${s.dailyMinutes} min</span></div>
            <div class="bar bar--thick mt-3" role="progressbar" aria-valuemin="0" aria-valuemax="${s.dailyMinutes}" aria-valuenow="${goalMin}" style="--p:${Math.min(1, todaySec / goalSec).toFixed(3)}"><i></i></div>
          </div>
          <div class="today__streak">
            <span class="flame ${streak.current > 0 ? 'is-on' : ''}" style="${streak.current > 0 ? '' : 'opacity:.38;filter:grayscale(.8)'}">${raw(artIcon('flame-3d', 30))}</span>
            <div><span class="num today__streak-n">${streak.current}</span><span class="small muted"> ${streak.current === 1 ? 'day' : 'days'}</span>
              <div class="small muted">${streak.current === 0 ? 'Read today to begin' : streak.doneToday ? 'streak' : 'Read today to keep it'}</div></div>
          </div>
        </div>
        ${todaySec >= goalSec ? html`<p class="small today__done">${raw(icon('check', 14))} Today’s goal is done.</p>` : ''}
        ${habitCue ? html`<p class="habit-cue">${raw(icon(habitCue.icon, 16))}<span>${habitCue.text}</span></p>` : ''}
        <label class="intention">
          <span class="kicker">Today’s intention</span>
          <input class="input input--bare serif" id="intention" maxlength="120" value="${intention}" placeholder="One small thing to read or notice today" aria-label="Today’s reading intention">
        </label>
      </section>

      <section aria-label="This week">
        <div class="section-head"><span class="kicker">This week</span><span class="small muted" style="order:3">${daysThisWeek} of 7 days</span></div>
        <div class="week" role="img" aria-label="Minutes read each day this week">
          ${week.map((d) => html`<div class="week__day ${d.isToday ? 'is-today' : ''} ${d.isFuture ? 'is-future' : ''}">
            <div class="week__col"><i style="height:${d.seconds > 0 ? Math.max(6, Math.round((d.seconds / weekMax) * 100)) : 0}%" class="${d.seconds >= goalSec ? 'is-goal' : ''}"></i></div>
            <span class="week__label">${d.label}</span><span class="week__min">${d.seconds >= 60 ? Math.round(d.seconds / 60) : ''}</span></div>`)}
        </div>
      </section>

      ${recent.length > 1 ? html`<section aria-label="Recently opened">
        <div class="section-head"><span class="kicker">Recently opened</span><a class="textbtn" href="#/library" style="order:3">Library</a></div>
        <ul class="shelf-row">
          ${recent.map((b) => html`<li><a href="${b.fileId ? '#/read/' + b.id : '#/book/' + b.id}" class="shelf-item" aria-label="Open ${b.title}">${coverHTML(b)}<div class="bar mt-2" style="--p:${(b.progress || 0).toFixed(3)}"><i></i></div></a></li>`)}
        </ul></section>` : ''}

      <section aria-label="Recent journal activity">
        <div class="section-head"><span class="kicker">From your journal</span><a class="textbtn" href="#/journal" style="order:3">Open</a></div>
        ${entries.length ? html`<ul class="list">${entries.map((it) => it.t === 'voice'
          ? html`<li><a class="item" href="#/journal"><div class="grow">
              <span class="kicker">${raw(icon('mic', 12))} Voice · ${relDay(it.at)}</span>
              <p class="serif jr-excerpt clamp-2">${it.v.title || 'Voice reflection'} (${fmtDur(it.v.durationSec || 0)})</p>
              ${it.v.bookId && store.bookTitle(it.v.bookId) ? html`<p class="small muted truncate">${store.bookTitle(it.v.bookId)}</p>` : ''}</div></a></li>`
          : html`<li><a class="item" href="#/journal"><div class="grow">
              <span class="kicker">${KIND_LABEL[it.n.kind] || 'Note'} · ${relDay(it.at)}</span>
              <p class="serif jr-excerpt clamp-2">${excerpt(it.n.quote || it.n.body || it.n.title, 160)}</p>
              ${it.n.bookId && store.bookTitle(it.n.bookId) ? html`<p class="small muted truncate">${store.bookTitle(it.n.bookId)}</p>` : ''}</div></a></li>`)}</ul>`
          : html`<p class="muted small">Nothing here yet. After you read, write or speak one thing you remember. It’s the habit that makes reading stay.</p>
                 <a class="btn btn--secondary btn--sm mt-3" href="#/journal">${raw(icon('pencil', 16))}Open journal</a>`}
      </section>`);

    if (ref?.type === 'voice' && !ref.audioMissing) {
      const wrap = $('.hero__context .voice-player', page);
      if (wrap) {
        playerCleanup = bindAudioPlayer(wrap, {
          loadBlob: () => store.getAudioBlob(ref.voiceId),
          durationSec: ref.durationSec || 0,
        });
      }
    }
    logoEgg($('#logo', page));
    hydrateCovers(page);
  }

  render();
  ctx.onData(() => { if (!document.activeElement || document.activeElement.id !== 'intention') render(); }, ['books', 'sessions', 'studySessions', 'notes', 'recalls', 'voiceNotes', 'cards']);

  delegate(page, 'click', '[data-reminders]', () => openRemindersSheet({ onChange: render }));
  delegate(page, 'click', '[data-add-book]', async () => { const m = await import('./library.js'); m.openAddBook(); });
  delegate(page, 'click', '[data-test-card]', async (_e, el) => {
    const m = await import('./recall.js');
    m.openReview({ focusCardId: el.dataset.testCard });
  });

  async function launchTimedBook(bookId, minutes) {
    const timer = await import('../timer.js');
    const b = store.bookById(bookId);
    if (timer.isActive()) {
      toast('A timer is already running.');
      location.hash = b && b.fileId ? '#/read/' + bookId : '#/plan';
      return;
    }
    timer.start({ minutes, bookId });
    location.hash = b && b.fileId ? '#/read/' + bookId : '#/book/' + bookId;
  }

  delegate(page, 'click', '[data-quick-start]', (_e, el) => launchTimedBook(el.dataset.quickStart, 5));
  delegate(page, 'click', '[data-start-session]', (_e, el) => launchTimedBook(el.dataset.startSession, getSettings().lastTimerMinutes));

  page.addEventListener('change', async (e) => {
    if (e.target.id !== 'intention') return;
    const ok = await store.setIntention(intentionDay, e.target.value);
    if (!ok) return;
    intention = e.target.value.trim();
  });
  page.addEventListener('keydown', (e) => { if (e.target.id === 'intention' && e.key === 'Enter') e.target.blur(); });
}
