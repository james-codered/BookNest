/* Home — a personal, editorial front page. The one obvious action is: continue reading. */

import { html, raw, esc, $, delegate, dayKey, greeting, fmtDur, relDay, excerpt, setHTML, softBreak } from '../util.js';
import { icon, logoMark } from '../icons.js';
import { getSettings } from '../settings.js';
import * as store from '../store.js';
import * as stats from '../stats.js';
import { coverHTML, hydrateCovers, bar, locationText, emptyState } from '../ui.js';
import { logoEgg } from '../egg.js';

const KIND_LABEL = { reflection: 'Reflection', lesson: 'Lesson', quote: 'Quotation', note: 'Note' };

export async function mount(root, _params, ctx) {
  root.innerHTML = '<div class="page home" id="home"></div>';
  const page = $('#home', root);
  const today = () => dayKey();
  let intentionDay = today();
  let intention = await store.getIntention(intentionDay);

  function render() {
    const s = getSettings();
    const sessions = store.list('sessions');
    const byDay = stats.secondsByDay(sessions);
    const todaySec = byDay.get(today()) || 0;
    const goalSec = s.dailyMinutes * 60;
    const streak = stats.streaks(byDay, today());
    const week = stats.currentWeek(byDay, today());
    const weekMax = Math.max(goalSec, ...week.map((d) => d.seconds), 1);
    const daysThisWeek = week.filter((d) => d.seconds >= stats.READING_DAY_SECONDS).length;
    const cont = store.continueBook();
    const recent = store.activeBooks().filter((b) => b.lastOpenedAt).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, 8);
    const entries = store.list('notes').sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3);
    const hasBooks = store.activeBooks().length > 0;
    const dateLabel = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    const goalMin = Math.round(todaySec / 60);

    setHTML(page, html`
      <header class="masthead">
        <button type="button" class="logo" id="logo" aria-label="BookNest">${raw(logoMark(24))}<span>BookNest</span></button>
        <a class="avatar" href="#/profile" aria-label="Profile and settings">${s.name ? html`<span class="serif">${s.name.trim()[0].toUpperCase()}</span>` : raw(icon('user', 20))}</a>
      </header>

      <section class="greet">
        <p class="kicker">${dateLabel}</p>
        <h1 class="display">${greeting()}${s.name ? html`, <span class="italic">${s.name}</span>` : ''}.</h1>
      </section>

      <section class="hero" aria-labelledby="hero-h">
        ${cont ? html`
          <div class="hero__cover">${coverHTML(cont)}</div>
          <div class="hero__text">
            <p class="kicker" id="hero-h">${cont.status === 'reading' ? 'Continue reading' : 'Up next'}</p>
            <h2 class="clamp-3">${softBreak(cont.title)}</h2>
            ${cont.author ? html`<p class="muted small">${cont.author}</p>` : ''}
            <div class="hero__progress">${bar(cont.progress)}<span class="small muted">${locationText(cont)}</span></div>
          </div>
          <div class="hero__actions">
            <a class="btn btn--primary btn--lg btn--block" href="${cont.fileId ? '#/read/' + cont.id : '#/book/' + cont.id}">${raw(icon('book-open', 20))}${cont.status === 'reading' ? 'Continue reading' : 'Start reading'}</a>
            <button type="button" class="textbtn" data-start-session="${esc(cont.id)}">Start a ${s.lastTimerMinutes}-minute session</button>
          </div>` : hasBooks ? html`
          <div class="hero__empty">
            <p class="kicker" id="hero-h">Your shelf</p>
            <h2>Choose what to read next</h2>
            <p class="muted">Add a PDF or EPUB, or open a book from your library to begin.</p>
            <a class="btn btn--primary" href="#/library">Open library</a>
          </div>` : html`
          <div class="hero__empty">
            <p class="kicker" id="hero-h">Begin</p>
            <h2>Your shelf is empty</h2>
            <p class="muted">Import a PDF or EPUB you already own. BookNest will remember exactly where you stopped.</p>
            <button type="button" class="btn btn--primary" data-add-book>${raw(icon('plus', 18))}Add your first book</button>
          </div>`}
      </section>

      <section class="today" aria-label="Today">
        <div class="section-head"><span class="kicker">Today</span></div>
        <div class="today__row">
          <div>
            <div class="today__big"><span class="num">${goalMin}</span><span class="today__of"> of ${s.dailyMinutes} min</span></div>
            <div class="bar bar--thick mt-3" role="progressbar" aria-valuemin="0" aria-valuemax="${s.dailyMinutes}" aria-valuenow="${goalMin}" style="--p:${Math.min(1, todaySec / goalSec).toFixed(3)}"><i></i></div>
          </div>
          <div class="today__streak">
            <span class="flame ${streak.current > 0 ? 'is-on' : ''}">${raw(icon('flame', 22))}</span>
            <div><span class="num today__streak-n">${streak.current}</span><span class="small muted"> ${streak.current === 1 ? 'day' : 'days'}</span>
              <div class="small muted">${streak.current === 0 ? 'Read today to begin' : streak.doneToday ? 'streak' : 'Read today to keep it'}</div></div>
          </div>
        </div>
        ${todaySec >= goalSec ? html`<p class="small today__done">${raw(icon('check', 14))} Today’s goal is done.</p>` : ''}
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
        ${entries.length ? html`<ul class="list">${entries.map((n) => html`<li><a class="item" href="#/journal"><div class="grow">
            <span class="kicker">${KIND_LABEL[n.kind] || 'Note'} · ${relDay(n.updatedAt)}</span>
            <p class="serif jr-excerpt clamp-2">${excerpt(n.quote || n.body || n.title, 160)}</p>
            ${n.bookId && store.bookTitle(n.bookId) ? html`<p class="small muted truncate">${store.bookTitle(n.bookId)}</p>` : ''}</div></a></li>`)}</ul>`
          : html`<p class="muted small">Nothing here yet. After you read, write down one thing you remember. It’s the habit that makes reading stay.</p>
                 <a class="btn btn--secondary btn--sm mt-3" href="#/journal">${raw(icon('pencil', 16))}Open journal</a>`}
      </section>`);

    logoEgg($('#logo', page));
    hydrateCovers(page);
  }

  render();
  ctx.onData(() => { if (!document.activeElement || document.activeElement.id !== 'intention') render(); }, ['books', 'sessions', 'notes']);

  delegate(page, 'click', '[data-add-book]', async () => { const m = await import('./library.js'); m.openAddBook(); });
  delegate(page, 'click', '[data-start-session]', async (_e, el) => {
    const { start } = await import('../timer.js'); const { setSettings } = await import('../settings.js');
    start({ minutes: getSettings().lastTimerMinutes, bookId: el.dataset.startSession });
    location.hash = '#/read/' + el.dataset.startSession;
  });
  page.addEventListener('change', async (e) => {
    if (e.target.id !== 'intention') return;
    const ok = await store.setIntention(intentionDay, e.target.value);
    if (!ok) return;
    intention = e.target.value.trim();
  });
  page.addEventListener('keydown', (e) => { if (e.target.id === 'intention' && e.key === 'Enter') e.target.blur(); });
}
