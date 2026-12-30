/* BookNest — boot, router, tab bar, mini timer, global handlers. */

import { $, html, fmtClock, delegate } from './util.js';
import { icon, tabIcon } from './icons.js';
import { applyTheme, getSettings } from './settings.js';
import * as store from './store.js';
import * as timer from './timer.js';
import * as chimes from './chimes.js';
import * as voice from './voice.js';
import { requestPersistence } from './db.js';
import { toast, closeAllSheets } from './ui.js';
import { track } from './analytics.js';

const TABS = [
  { id: 'home', label: 'Home', icon: 'home', href: '#/home' },
  { id: 'library', label: 'Library', icon: 'library', href: '#/library' },
  { id: 'plan', label: 'Plan', icon: 'plan', href: '#/plan' },
  { id: 'journal', label: 'Journal', icon: 'journal', href: '#/journal' },
  { id: 'insights', label: 'Insights', icon: 'insights', href: '#/insights' },
];

/* Routes. `full` hides the tab bar. Views are loaded lazily; each exports mount(host, params, ctx). */
const ROUTES = [
  { re: /^#\/home$/, view: () => import('./views/home.js'), tab: 'home', key: 'home' },
  { re: /^#\/library$/, view: () => import('./views/library.js'), tab: 'library', key: 'library' },
  { re: /^#\/book\/([^/?]+)$/, view: () => import('./views/book.js'), tab: 'library', key: 'book' },
  { re: /^#\/read\/([^/?]+)$/, view: () => import('./views/reader.js'), full: true, key: 'read' },
  { re: /^#\/plan$/, view: () => import('./views/plan.js'), tab: 'plan', key: 'plan' },
  { re: /^#\/journal(?:\/([a-z]+))?$/, view: () => import('./views/journal.js'), tab: 'journal', key: 'journal' },
  { re: /^#\/insights$/, view: () => import('./views/insights.js'), tab: 'insights', key: 'insights' },
  { re: /^#\/profile$/, view: () => import('./views/profile.js'), tab: null, key: 'profile' },
  { re: /^#\/mind$/, view: () => import('./views/creator.js'), full: true, key: 'mind' },
];
const ROOT_KEYS = new Set(['home', 'library', 'plan', 'journal', 'insights']);

const viewEl = $('#view');
let current = null;      // {route, api, ctx, hash}
let navToken = 0;
const scrollMemory = new Map();

function makeCtx() {
  const cleanups = [];
  return {
    cleanup: (fn) => { cleanups.push(fn); },
    onData(fn, stores) {
      let raf = 0;
      const off = store.bus.on('data', (d) => {
        if (stores && d && d.store && !stores.includes(d.store)) return;
        cancelAnimationFrame(raf); raf = requestAnimationFrame(fn);
      });
      cleanups.push(off, () => cancelAnimationFrame(raf));
    },
    run() { cleanups.splice(0).forEach((f) => { try { f(); } catch (e) { console.error('[cleanup]', e); } }); },
  };
}

export function go(hash) { if (location.hash === hash) renderRoute(); else location.hash = hash; }

async function renderRoute() {
  const token = ++navToken;
  const hash = location.hash || '#/home';
  let route = null, params = [];
  for (const r of ROUTES) { const m = hash.match(r.re); if (m) { route = r; params = m.slice(1); break; } }
  if (!route) { location.replace('#/home'); return; }

  if (current) {
    if (ROOT_KEYS.has(current.route.key)) scrollMemory.set(current.hash, window.scrollY);
    try { current.api && current.api.unmount && current.api.unmount(); } catch (e) { console.error('[unmount]', e); }
    current.ctx.run();
    current = null;
  }
  voice.stopAllVoicePlayback();
  closeAllSheets();
  store.flushPositions();

  let mod;
  try { mod = await route.view(); }
  catch (e) {
    console.error('[route]', e);
    viewEl.innerHTML = `<div class="page"><div class="notice notice--error">${icon('alert', 18)}<div><strong>This screen couldn’t load.</strong><br>${String(e.message || e).replace(/</g, '&lt;')}<br>If you are offline and this is the first time opening it, connect once and try again.</div></div></div>`;
    return;
  }
  if (token !== navToken) return; // a newer navigation superseded this one

  document.body.classList.toggle('hide-tabs', !!route.full);
  updateTabs(route.tab);
  viewEl.textContent = '';
  const host = document.createElement('div');
  host.className = 'view';
  viewEl.appendChild(host);
  const ctx = makeCtx();
  current = { route, ctx, hash, api: null };
  try { current.api = (await mod.mount(host, params, ctx)) || null; }
  catch (e) {
    console.error('[mount]', e);
    host.innerHTML = `<div class="page"><div class="notice notice--error">${icon('alert', 18)}<div><strong>Something went wrong showing this screen.</strong><br>${String(e.message || e).replace(/</g, '&lt;')}<br>Your data is safe.</div></div></div>`;
  }
  window.scrollTo(0, ROOT_KEYS.has(route.key) ? scrollMemory.get(hash) || 0 : 0);
  viewEl.focus({ preventScroll: true });
  renderMiniTimer();
  const analyticsFeature = route.key === 'read' ? 'reader' : route.key === 'book' ? 'library' : route.key === 'mind' ? null : route.key;
  if (analyticsFeature) track('feature_viewed', { feature: analyticsFeature });
}

/* ---------- tab bar ---------- */
function buildTabs() {
  $('#tabbar').innerHTML = TABS.map((t) => `<a class="tab" href="${t.href}" data-tab="${t.id}">${tabIcon(t.icon, 22)}<span>${t.label}</span></a>`).join('');
}
function updateTabs(active) {
  document.querySelectorAll('#tabbar .tab').forEach((a) => { if (a.dataset.tab === active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
}

/* ---------- mini timer ---------- */
const mini = $('#minitimer');
function renderMiniTimer() {
  const snap = timer.snapshot();
  const hide = snap.status === 'idle' || !current || ['plan', 'read', 'mind'].includes(current.route.key);
  if (hide) { mini.innerHTML = ''; return; }
  const book = snap.bookId ? store.bookById(snap.bookId) : null;
  const running = snap.status === 'running';
  const label = running ? (book ? book.title : 'Reading session') : snap.pauseReason === 'recovered' ? 'Session restored — paused' : snap.pauseReason === 'away' ? 'Paused while you were away' : 'Paused';
  mini.innerHTML = `<div class="minitimer" role="group" aria-label="Reading session">
    <a href="#/plan" class="minitimer__time" data-mini-time style="color:inherit;text-decoration:none">${fmtClock(snap.remaining)}</a>
    <span class="minitimer__label truncate">${label.replace(/</g, '&lt;')}</span>
    <button type="button" class="iconbtn" data-mini-toggle aria-label="${running ? 'Pause timer' : 'Resume timer'}">${icon(running ? 'pause' : 'play', 20)}</button>
  </div>`;
}
delegate(mini, 'click', '[data-mini-toggle]', () => { const s = timer.snapshot(); if (s.status === 'running') timer.pause('user'); else timer.resume(); });
timer.timerBus.on('change', renderMiniTimer);
timer.timerBus.on('tick', (s) => { const el = mini.querySelector('[data-mini-time]'); if (el) el.textContent = fmtClock(s.remaining); });

/* A finished session opens the “what do you remember?” sheet, wherever the reader is. */
timer.timerBus.on('ended', async ({ session, completed }) => {
  track('reading_timer_completed', { duration_minutes: (session?.seconds || 0) / 60, completed: !!completed });
  try { const m = await import('./views/recall.js'); m.openSessionEnd(session); } catch (e) { console.error(e); toast('Session saved.'); }
});

/* ---------- storage problems are never silent ---------- */
let lastStorageToast = 0;
store.bus.on('storage-error', (e) => {
  console.error('[storage]', e);
  const now = Date.now(); if (now - lastStorageToast < 8000) return; lastStorageToast = now;
  const quota = e && e.code === 'quota';
  toast(quota ? 'Your device is out of storage. Latest changes are not saved yet. Free some space or back up.' : 'BookNest couldn’t save your latest change. It will retry.', { error: true, duration: 9000, action: 'Open settings', onAction: () => go('#/profile') });
});
window.addEventListener('bn:db-versionchange', () => toast('BookNest was updated in another tab. Reload to continue.', { error: true, duration: 0, action: 'Reload', onAction: () => location.reload() }));

/* ---------- lifecycle: flush everything when the page may disappear ---------- */
function flushAll() { try { store.flushPositions(); store.retryFailed(); } catch { /* ignore */ } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushAll(); });
window.addEventListener('pagehide', flushAll);
window.addEventListener('online', () => {
  store.retryFailed();
  if (getSettings().reminders?.enabled) import('./reminders.js').then((m) => m.syncPushSubscription()).catch(() => {});
});

/* ---------- boot ---------- */
async function boot() {
  applyTheme(getSettings().theme);
  try { await store.init(); }
  catch (e) {
    console.error('[boot]', e);
    window.__bnBootFail((e && e.message) || 'Storage could not be opened.');
    return;
  }
  timer.recover();
  let analyticsTimerWasActive = timer.snapshot().status !== 'idle';
  timer.timerBus.on('change', (snap) => {
    if (snap.status === 'running' && !analyticsTimerWasActive) track('reading_timer_started');
    analyticsTimerWasActive = snap.status !== 'idle';
  });
  buildTabs();

  if (!getSettings().onboarded || (getSettings().welcomeTourVersion || 0) < 1) {
    const m = await import('./views/onboarding.js');
    await m.run();
  }

  window.addEventListener('hashchange', renderRoute);
  await renderRoute();
  track('app_opened');
  $('#boot')?.remove();

  requestPersistence(); // ask the browser not to evict our data under storage pressure

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    let updatePromptShown = false;
    let reloadAfterUpdate = false;
    let swRegistration = null;

    const offerAppUpdate = () => {
      if (!swRegistration?.waiting || !navigator.serviceWorker.controller || updatePromptShown) return;
      updatePromptShown = true;
      toast('A new version of BookNest is ready. Reload when you are ready.', {
        duration: 0,
        action: 'Reload',
        onAction: () => {
          reloadAfterUpdate = true;
          swRegistration.waiting?.postMessage({ type: 'bn:activate-update' });
        },
      });
    };

    const checkForAppUpdate = () => {
      if (navigator.onLine && swRegistration) swRegistration.update().catch(() => {});
    };

    navigator.serviceWorker.register('sw.js').then((registration) => {
      swRegistration = registration;
      offerAppUpdate();

      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed') offerAppUpdate();
        });
      });

      // Check in the background; never delay opening the app for an update check.
      checkForAppUpdate();

      if (getSettings().reminders?.enabled && navigator.onLine) {
        import('./reminders.js').then((m) => m.syncPushSubscription()).catch(() => {});
      }
    }).catch((e) => console.warn('[sw]', e));

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadAfterUpdate) location.reload();
    });
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'bn:navigate' && e.data.hash) go(e.data.hash);
      else if (e.data?.type === 'bn:snoozed' && e.data.until) {
        import('./settings.js').then((m) => m.setSettings({ reminders: { snoozedUntil: e.data.until } })).catch(() => {});
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkForAppUpdate();
    });
    window.addEventListener('online', checkForAppUpdate);
  }

  const unlockOnce = () => { chimes.unlockAudio(); };
  document.addEventListener('pointerdown', unlockOnce, { passive: true, once: true });
  document.addEventListener('keydown', unlockOnce, { passive: true, once: true });

  import('./reminders.js').then((rem) => {
    rem.startForegroundScheduler({
      onDue: (hit) => {
        import('./views/reminders.js').then((v) => v.openReminderAlert(hit)).catch(() => {});
      },
    });
  }).catch(() => {});

  // Tell the user if a previous session was interrupted and restored.
  const snap = timer.snapshot();
  if (snap.status === 'paused' && snap.pauseReason === 'recovered') toast('Your reading session was restored. It’s paused where you left off.', { duration: 6000 });
}
boot();
