/* Insights — only what the recorded data supports. No placeholders, no invented numbers. */

import { html, raw, $, setHTML, delegate, dayKey, fmtDur, fmtDate, fmtKey, fmtMonth, plural } from '../util.js';
import { icon, artIcon } from '../icons.js';
import * as store from '../store.js';
import * as stats from '../stats.js';
import * as ai from '../ai.js';
import { getSettings } from '../settings.js';
import { emptyState } from '../ui.js';
import { aiErrorHTML } from './ai-studio.js';

export function mount(root, _p, ctx) {
  root.innerHTML = '<div class="page" id="in"></div>';
  const page = $('#in', root);
  let monthOffset = 0;
  let aiBusy = false;
  let aiBrief = null;
  let aiErr = null;
  let lastSummary = null;
  let lastBooks = [];
  let lastRecent = [];

  function render() {
    const sessions = store.list('sessions');
    const studySessions = store.list('studySessions');
    const books = store.activeBooks();
    const recalls = store.list('recalls');
    const notes = store.list('notes');
    const highlights = store.list('highlights');
    const cards = store.list('cards');
    const voiceNotes = store.list('voiceNotes');
    const today = dayKey();

    const summary = stats.learningSummary({
      sessions, studySessions, books, recalls, notes, highlights, cards, voiceNotes, today,
    });

    if (!summary.hasAnyActivity) {
      setHTML(page, html`<header class="screen-head"><div><h1 class="display">Insights</h1></div></header>
        ${emptyState({ art: 'chart', title: 'Nothing to show yet', text: 'Insights are built only from reading and reflections you actually save. Finish a session or write a note and this page fills in.', cta: 'Start a session', ctaAttr: 'data-go-plan' })}`);
      return;
    }

    const act = summary.activity;
    const byDay = act.byDay;
    const total = summary.totalSeconds;
    const st = summary.streaks;
    const cons = summary.consistency;
    const weeks = stats.weeklySeries(byDay, today, 12);
    const wmax = Math.max(1, ...weeks.map((w) => w.seconds));
    const ref = new Date(); ref.setMonth(ref.getMonth() + monthOffset, 1);
    const grid = stats.monthGrid(byDay, ref.getFullYear(), ref.getMonth(), today);
    const goalSec = getSettings().dailyMinutes * 60;
    const ms = stats.milestones(act.entries, books, today);
    const readDays = Array.from(byDay.values()).filter((s) => s >= stats.READING_DAY_SECONDS).length;

    const per = books
      .map((b) => ({ b, s: stats.readingActivity(sessions, studySessions, { bookId: b.id }).totalSeconds }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 5);
    const pmax = Math.max(1, ...per.map((x) => x.s));

    const reflectionTotal = summary.writtenRecalls + summary.voiceCount;
    const honestBits = [];
    if (summary.sessionCount) honestBits.push(plural(summary.sessionCount, 'reading session'));
    if (summary.pages.pagesRead) honestBits.push(plural(summary.pages.pagesRead, 'page'));
    if (reflectionTotal) honestBits.push(plural(reflectionTotal, 'reflection'));
    const subtitle = honestBits.length ? `From ${honestBits.join(' · ')}.` : 'From your saved reading records.';
    lastSummary = {
      totalMinutes: Math.round(total / 60),
      weekMinutes: Math.round((weeks[weeks.length - 1]?.seconds || 0) / 60),
      pagesRead: summary.pages.pagesRead,
      uniquePages: summary.pages.uniquePages,
      streak: st.current,
      sessionsCompleted: summary.completedSessions,
      reflections: reflectionTotal,
      notes: summary.notesCount + summary.highlightsCount,
      cards: summary.cardsTotal,
      dueCards: summary.cardsDue,
      dailyGoalMinutes: getSettings().dailyMinutes,
    };
    lastBooks = books.slice(0, 8).map((b) => ({ title: b.title, progress: Math.round((b.progress || 0) * 100), status: b.status }));
    lastRecent = recalls.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 4).map((r) => (r.title || r.text || '').slice(0, 200)).filter(Boolean);

    setHTML(page, html`
      <header class="screen-head"><div><h1 class="display">Insights</h1><p class="muted">${subtitle}</p></div></header>

      <section class="ai-card" aria-label="Reading Intelligence">
        <div class="row row--between" style="gap:12px;align-items:center;flex-wrap:wrap">
          <div class="row" style="gap:12px;align-items:center;min-width:200px;flex:1">
            ${raw(artIcon('insight-3d', 44))}
            <div>
              <span class="ai-badge">${raw(icon('sparkles', 11))} Reading Intelligence</span>
              <h2 class="ai-card__title">${aiBrief ? aiBrief.headline : 'Your reading brief'}</h2>
              ${!aiBrief && !aiBusy ? html`<p class="ai-card__sub">An honest synthesis of your actual reading time, pages, reflections, and next step.</p>` : ''}
            </div>
          </div>
          <button type="button" class="btn btn--secondary btn--sm" data-ai-brief ${aiBusy ? 'disabled' : ''}>${aiBusy ? 'Reading…' : aiBrief ? 'Refresh' : 'Generate brief'}</button>
        </div>
        ${aiBusy ? html`<div class="working mt-3"><div class="spinner"></div><span class="small muted">Reading your stats calmly…</span></div>` : ''}
        ${aiErr ? html`<div class="mt-3">${aiErrorHTML(aiErr)}</div>` : ''}
        ${aiBrief ? html`
          <p class="mt-3" style="line-height:1.58">${aiBrief.brief}</p>
          ${aiBrief.observations?.length ? html`<ul class="ai-list">${aiBrief.observations.map((o) => html`<li>${o}</li>`)}</ul>` : ''}
          ${aiBrief.nextStep ? html`<p class="ai-quote">Next step: ${aiBrief.nextStep}</p>` : ''}
        ` : ''}
      </section>

      <section class="stats" aria-label="Totals">
        <div class="stat"><span class="num stat__n">${fmtDur(total)}</span><span class="kicker">Total reading</span></div>
        <div class="stat"><span class="num stat__n">${summary.pages.pagesRead}</span><span class="kicker">Pages read</span>${summary.pages.pagesRead ? html`<span class="small muted">${plural(summary.pages.uniquePages, 'unique page')}</span>` : ''}</div>
        <div class="stat"><span class="num stat__n">${summary.completedSessions}</span><span class="kicker">Completed sessions</span>${summary.unfinishedStudySessions ? html`<span class="small muted">+ ${summary.unfinishedStudySessions} unfinished</span>` : ''}</div>
        <div class="stat"><span class="num stat__n">${st.current}</span><span class="kicker">Current streak (days)</span><span class="small muted">Longest ${st.longest} · ${plural(summary.finishedBooks, 'book')} done</span></div>
      </section>

      <section aria-label="Thinking and growth">
        <div class="section-head"><span class="kicker">Your thinking &amp; growth</span></div>
        <div class="growth-grid">
          <div class="growth-card">
            <span class="kicker">Reflections</span>
            <p class="num growth-card__n">${reflectionTotal}</p>
            <p class="small muted">${summary.writtenRecalls} written · ${summary.voiceCount} voice${summary.voiceSeconds ? ` (${fmtDur(summary.voiceSeconds)})` : ''}</p>
            ${summary.understoodPct !== null ? html`<p class="small muted">${summary.understoodPct}% marked understood</p>` : ''}
          </div>
          <div class="growth-card">
            <span class="kicker">Notes &amp; highlights</span>
            <p class="num growth-card__n">${summary.notesCount + summary.highlightsCount}</p>
            <p class="small muted">${summary.notesCount} journal · ${summary.highlightsCount} highlights</p>
          </div>
          <div class="growth-card">
            <span class="kicker">Questions &amp; recall</span>
            <p class="num growth-card__n">${summary.cardsTotal}</p>
            <p class="small muted">${summary.cardsMastered} mastered · ${summary.cardsReviewed} reviews</p>
            ${summary.cardsDue ? html`<p class="small muted">${summary.cardsDue} due now</p>` : ''}
          </div>
          <div class="growth-card">
            <span class="kicker">Books finished</span>
            <p class="num growth-card__n">${summary.finishedBooks}</p>
            <p class="small muted">${plural(books.filter((b) => b.status === 'reading').length, 'book')} in progress</p>
          </div>
        </div>
      </section>

      ${summary.sessionCount ? html`
        <section aria-label="Consistency"><div class="section-head"><span class="kicker">Consistency</span></div>
          <p class="serif" style="font-size:var(--t-lead)">You read on <strong>${cons.last7} of the last 7 days</strong> and ${cons.last28} of the last 28.</p>
          <p class="small muted mt-1">${readDays} reading ${readDays === 1 ? 'day' : 'days'} in total · longest session ${fmtDur(summary.longestSeconds)}. A day counts at one minute or more.</p></section>

        <section aria-label="Weekly minutes"><div class="section-head"><span class="kicker">Minutes per week</span><span class="small muted" style="order:3">last 12 weeks</span></div>
          <div class="wchart" role="img" aria-label="Minutes read per week, last twelve weeks">${weeks.map((w, i) => html`<div class="wchart__col ${i === weeks.length - 1 ? 'is-now' : ''}"><i style="height:${w.seconds ? Math.max(4, Math.round(w.seconds / wmax * 100)) : 0}%"></i><span class="wchart__v">${w.seconds ? Math.round(w.seconds / 60) : ''}</span></div>`)}</div>
          <div class="row row--between small muted mt-1"><span>${fmtKey(weeks[0].start)}</span><span>This week</span></div></section>

        <section aria-label="Calendar"><div class="section-head"><span class="kicker">${fmtMonth(ref.getTime())}</span>
          <span style="order:3"><button type="button" class="iconbtn" data-month="-1" aria-label="Previous month">${raw(icon('chevron-left', 18))}</button><button type="button" class="iconbtn" data-month="1" aria-label="Next month" ${monthOffset >= 0 ? 'disabled' : ''}>${raw(icon('chevron-right', 18))}</button></span></div>
          <div class="cal" role="grid" aria-label="Reading days">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => html`<span class="cal__h" aria-hidden="true">${d}</span>`)}
            ${grid.map((c) => html`<span class="cal__d ${c.inMonth ? '' : 'is-out'} ${c.isToday ? 'is-today' : ''} ${c.seconds >= goalSec ? 'is-goal' : c.seconds >= stats.READING_DAY_SECONDS ? 'is-read' : ''}" title="${fmtKey(c.key)}${c.seconds ? ' · ' + fmtDur(c.seconds) : ''}">${c.day}</span>`)}</div>
          <p class="small muted mt-2"><span class="legend is-read"></span> read <span class="legend is-goal"></span> daily goal met</p></section>
      ` : ''}

      ${per.length ? html`<section aria-label="By book"><div class="section-head"><span class="kicker">Time by book</span></div>
        <ul class="hbars">${per.map((x) => html`<li><a href="#/book/${x.b.id}" class="truncate">${x.b.title}</a><div class="bar" style="--p:${(x.s / pmax).toFixed(3)}"><i></i></div><span class="num small">${fmtDur(x.s)}</span></li>`)}</ul></section>` : ''}

      <section aria-label="Milestones"><div class="section-head"><span class="kicker">Milestones</span></div>
        ${ms.done.length ? html`<ul class="list">${ms.done.slice(0, 6).map((m) => html`<li><div class="item medal-pop">${raw(artIcon('trophy-3d', 36))}<div class="grow"><p class="serif" style="font-size:var(--t-lead)">${m.title}</p><p class="small muted">${fmtDate(m.at)}</p></div></div></li>`)}</ul>` : ''}
        ${ms.next.length ? html`<p class="kicker mt-4">Next</p><ul class="list">${ms.next.map((m) => html`<li><div class="item item--dim">${raw(icon('target', 20))}<div class="grow"><p>${m.title}</p><p class="small muted">${m.detail}</p></div></div></li>`)}</ul>` : ''}</section>`);
  }
  render();
  ctx.onData(render, ['sessions', 'studySessions', 'books', 'recalls', 'notes', 'highlights', 'cards', 'voiceNotes']);
  delegate(page, 'click', '[data-month]', (_e, el) => { monthOffset = Math.min(0, monthOffset + Number(el.dataset.month)); render(); });
  delegate(page, 'click', '[data-go-plan]', () => { location.hash = '#/plan'; });
  delegate(page, 'click', '[data-ai-brief]', async () => {
    if (!lastSummary || aiBusy) return;
    aiBusy = true; aiErr = null; render();
    try {
      aiBrief = await ai.readingIntelligence({ summary: lastSummary, books: lastBooks, recentEntries: lastRecent });
    } catch (e) {
      aiErr = e;
    } finally {
      aiBusy = false;
      render();
    }
  });
}
