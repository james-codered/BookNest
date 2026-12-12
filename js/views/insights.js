/* Insights — only what the recorded data supports. No placeholders, no invented numbers. */

import { html, raw, $, setHTML, delegate, dayKey, fmtDur, fmtDate, fmtKey, fmtMonth, plural } from '../util.js';
import { icon } from '../icons.js';
import * as store from '../store.js';
import * as stats from '../stats.js';
import { getSettings } from '../settings.js';
import { emptyState } from '../ui.js';

export function mount(root, _p, ctx) {
  root.innerHTML = '<div class="page" id="in"></div>';
  const page = $('#in', root);
  let monthOffset = 0;

  function render() {
    const sessions = store.list('sessions');
    const books = store.activeBooks();
    const today = dayKey();
    if (!sessions.length) {
      setHTML(page, html`<header class="screen-head"><div><h1 class="display">Insights</h1></div></header>
        ${emptyState({ art: 'chart', title: 'Nothing to show yet', text: 'Insights are built only from reading you actually do. Finish a timed session and this page begins to fill in.', cta: 'Start a session', ctaAttr: 'data-go-plan' })}
        ${books.some((b) => b.status === 'completed') ? html`<p class="center muted">${plural(stats.booksCompleted(books), 'book')} marked finished.</p>` : ''}`);
      return;
    }
    const byDay = stats.secondsByDay(sessions);
    const total = stats.totalSeconds(sessions);
    const st = stats.streaks(byDay, today);
    const cons = stats.consistency(byDay, today);
    const weeks = stats.weeklySeries(byDay, today, 12);
    const wmax = Math.max(1, ...weeks.map((w) => w.seconds));
    const ref = new Date(); ref.setMonth(ref.getMonth() + monthOffset, 1);
    const grid = stats.monthGrid(byDay, ref.getFullYear(), ref.getMonth(), today);
    const goalSec = getSettings().dailyMinutes * 60;
    const ms = stats.milestones(sessions, books, today);
    const readDays = Array.from(byDay.values()).filter((s) => s >= stats.READING_DAY_SECONDS).length;
    const longest = sessions.reduce((a, s) => Math.max(a, s.seconds || 0), 0);
    const per = books.map((b) => ({ b, s: sessions.filter((x) => x.bookId === b.id).reduce((a, x) => a + x.seconds, 0) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 5);
    const pmax = Math.max(1, ...per.map((x) => x.s));

    setHTML(page, html`
      <header class="screen-head"><div><h1 class="display">Insights</h1><p class="muted">From ${plural(sessions.length, 'recorded session')}.</p></div></header>

      <section class="stats" aria-label="Totals">
        <div class="stat"><span class="num stat__n">${fmtDur(total)}</span><span class="kicker">Total reading</span></div>
        <div class="stat"><span class="num stat__n">${st.current}</span><span class="kicker">Current streak (days)</span></div>
        <div class="stat"><span class="num stat__n">${st.longest}</span><span class="kicker">Longest streak</span></div>
        <div class="stat"><span class="num stat__n">${stats.booksCompleted(books)}</span><span class="kicker">Books finished</span></div>
      </section>

      <section aria-label="Consistency"><div class="section-head"><span class="kicker">Consistency</span></div>
        <p class="serif" style="font-size:var(--t-lead)">You read on <strong>${cons.last7} of the last 7 days</strong> and ${cons.last28} of the last 28.</p>
        <p class="small muted mt-1">${readDays} reading ${readDays === 1 ? 'day' : 'days'} in total · longest session ${fmtDur(longest)}. A day counts at one minute or more.</p></section>

      <section aria-label="Weekly minutes"><div class="section-head"><span class="kicker">Minutes per week</span><span class="small muted" style="order:3">last 12 weeks</span></div>
        <div class="wchart" role="img" aria-label="Minutes read per week, last twelve weeks">${weeks.map((w, i) => html`<div class="wchart__col ${i === weeks.length - 1 ? 'is-now' : ''}"><i style="height:${w.seconds ? Math.max(4, Math.round(w.seconds / wmax * 100)) : 0}%"></i><span class="wchart__v">${w.seconds ? Math.round(w.seconds / 60) : ''}</span></div>`)}</div>
        <div class="row row--between small muted mt-1"><span>${fmtKey(weeks[0].start)}</span><span>This week</span></div></section>

      <section aria-label="Calendar"><div class="section-head"><span class="kicker">${fmtMonth(ref.getTime())}</span>
        <span style="order:3"><button type="button" class="iconbtn" data-month="-1" aria-label="Previous month">${raw(icon('chevron-left', 18))}</button><button type="button" class="iconbtn" data-month="1" aria-label="Next month" ${monthOffset >= 0 ? 'disabled' : ''}>${raw(icon('chevron-right', 18))}</button></span></div>
        <div class="cal" role="grid" aria-label="Reading days">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => html`<span class="cal__h" aria-hidden="true">${d}</span>`)}
          ${grid.map((c) => html`<span class="cal__d ${c.inMonth ? '' : 'is-out'} ${c.isToday ? 'is-today' : ''} ${c.seconds >= goalSec ? 'is-goal' : c.seconds >= stats.READING_DAY_SECONDS ? 'is-read' : ''}" title="${fmtKey(c.key)}${c.seconds ? ' · ' + fmtDur(c.seconds) : ''}">${c.day}</span>`)}</div>
        <p class="small muted mt-2"><span class="legend is-read"></span> read <span class="legend is-goal"></span> daily goal met</p></section>

      ${per.length ? html`<section aria-label="By book"><div class="section-head"><span class="kicker">Time by book</span></div>
        <ul class="hbars">${per.map((x) => html`<li><a href="#/book/${x.b.id}" class="truncate">${x.b.title}</a><div class="bar" style="--p:${(x.s / pmax).toFixed(3)}"><i></i></div><span class="num small">${fmtDur(x.s)}</span></li>`)}</ul></section>` : ''}

      <section aria-label="Milestones"><div class="section-head"><span class="kicker">Milestones</span></div>
        ${ms.done.length ? html`<ul class="list">${ms.done.slice(0, 6).map((m) => html`<li><div class="item">${raw(icon('circle-check', 20))}<div class="grow"><p class="serif" style="font-size:var(--t-lead)">${m.title}</p><p class="small muted">${fmtDate(m.at)}</p></div></div></li>`)}</ul>` : ''}
        ${ms.next.length ? html`<p class="kicker mt-4">Next</p><ul class="list">${ms.next.map((m) => html`<li><div class="item item--dim">${raw(icon('target', 20))}<div class="grow"><p>${m.title}</p><p class="small muted">${m.detail}</p></div></div></li>`)}</ul>` : ''}</section>`);
  }
  render();
  ctx.onData(render, ['sessions', 'books']);
  delegate(page, 'click', '[data-month]', (_e, el) => { monthOffset = Math.min(0, monthOffset + Number(el.dataset.month)); render(); });
  delegate(page, 'click', '[data-go-plan]', () => { location.hash = '#/plan'; });
}
