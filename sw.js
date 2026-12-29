/* BookNest service worker.
   - Precaches the app shell so BookNest opens offline (even with the local server stopped).
   - Same-origin: network first (so updates show up), falling back to the cache.
   - Fonts: cache first, refreshed in the background.
   - Handles optional Web Push notifications and notification clicks.
   - PDF.js / EPUB.js are NOT handled here: engines.js keeps them in their own cache (booknest-engines-v1),
     which this worker never deletes.
   Bump VERSION whenever any file in PRECACHE changes. */

const VERSION = 'v2.2.5-friendly-reader-labels';
const SHELL = 'booknest-shell-' + VERSION;
const FONTS = 'booknest-fonts-v1';

const PRECACHE = [
  './',
  'css/base.css',
  'css/components.css',
  'css/reader.css',
  'css/screens.css',
  'css/tokens.css',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/icon-maskable.svg',
  'icons/icon.svg',
  'index.html',
  'js/ai.js',
  'js/analytics.js',
  'js/backup.js',
  'js/chimes.js',
  'js/db.js',
  'js/egg.js',
  'js/engines.js',
  'js/icons.js',
  'js/importer.js',
  'js/main.js',
  'js/reader-epub.js',
  'js/reader-pdf.js',
  'js/reminders.js',
  'js/settings.js',
  'js/stats.js',
  'js/study-session.js',
  'js/study.js',
  'js/store.js',
  'js/timer.js',
  'js/ui.js',
  'js/util.js',
  'js/voice.js',
  'js/views/ai-studio.js',
  'js/views/book-form.js',
  'js/views/book.js',
  'js/views/creator.js',
  'js/views/home.js',
  'js/views/insights.js',
  'js/views/journal.js',
  'js/views/library.js',
  'js/views/onboarding.js',
  'js/views/plan.js',
  'js/views/profile.js',
  'js/views/reader.js',
  'js/views/recall.js',
  'js/views/reminders.js',
  'js/views/study-finish.js',
  'js/views/study-history.js',
  'js/widgets.js',
  'manifest.json',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // Individually, so one missing file can't stop the worker from installing.
    await Promise.all(PRECACHE.map(async (u) => { try { await cache.add(new Request(u, { cache: 'reload' })); } catch (err) { console.warn('[sw] precache miss', u); } }));
    // Keep an updated worker waiting until the user chooses to reload.
  })());
});

self.addEventListener('message', (e) => {
  if (e.data?.type === 'bn:activate-update') self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('booknest-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

const withTimeout = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith('/api/')) return;
    e.respondWith((async () => {
      const cache = await caches.open(SHELL);
      try {
        const res = await withTimeout(fetch(req.url, { cache: 'no-cache' }), 4000);
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      } catch {
        const hit = await cache.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === 'navigate') { const idx = await cache.match('index.html') || await cache.match('./'); if (idx) return idx; }
        return new Response('Offline and not cached yet.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      }
    })());
    return;
  }

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith((async () => {
      const cache = await caches.open(FONTS);
      const hit = await cache.match(req);
      const refresh = fetch(req).then((res) => { if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()); return res; }).catch(() => null);
      return hit || (await refresh) || new Response('', { status: 504 });
    })());
  }
  // everything else (the CDN readers) goes straight to the network / engines.js cache
});

/* ---------- Optional Web Push reminders ---------- */
self.addEventListener('push', (e) => {
  let payload = {};
  try { payload = e.data ? e.data.json() : {}; } catch { payload = { body: e.data ? e.data.text() : '' }; }
  const title = payload.title || 'BookNest';
  const options = {
    body: payload.body || 'Whenever you’re ready for a few quiet minutes with your book.',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: payload.tag || 'booknest-reminder',
    renotify: true,
    data: { url: payload.url || './index.html#/plan', ...(payload.data || {}) },
    actions: payload.actions || [
      { action: 'open', title: 'Read now' },
      { action: 'snooze', title: 'Snooze 1h' },
    ],
  };
  e.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (e) => {
  const notif = e.notification;
  const data = notif.data || {};
  notif.close();

  if (e.action === 'snooze' && data.deviceId) {
    e.waitUntil((async () => {
      try {
        await fetch('./api/push/snooze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId: data.deviceId, snoozeToken: data.snoozeToken || null, minutes: 60 }),
        });
      } catch { /* ignore when offline */ }
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of clients) c.postMessage({ type: 'bn:snoozed', until: Date.now() + 3600_000 });
    })());
    return;
  }

  const targetUrl = new URL(data.url || './index.html#/plan', self.location.origin).href;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of list) {
      if (client.url.startsWith(self.location.origin) && 'focus' in client) {
        await client.focus();
        const hash = new URL(targetUrl).hash;
        if (hash) client.postMessage({ type: 'bn:navigate', hash });
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(targetUrl);
  })());
});
