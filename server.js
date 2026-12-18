import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as webpush from 'web-push';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT) || 3000;

const DATA_DIR = path.join(__dirname, '.data');
const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');
const SUBS_FILE = path.join(DATA_DIR, 'push-subscriptions.json');

const MAX_SUBSCRIPTIONS = 10_000;
const PUSH_TIMEOUT_MS = 10_000;
const MAX_PERMANENT_FAILURES = 3;
const VALID_ID = /^[a-zA-Z0-9_-]{22,64}$/;
const VALID_TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const VALID_DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
]);
const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
  '.push.samsung.com',
  '.push.opera.com',
];

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadOrCreateVapid() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
    };
  }
  ensureDataDir();
  try {
    const raw = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
    if (raw?.publicKey && raw?.privateKey) return raw;
  } catch { /* generate fresh keys */ }
  const keys = webpush.generateVAPIDKeys();
  fs.writeFileSync(VAPID_FILE, JSON.stringify(keys, null, 2), { mode: 0o600 });
  return keys;
}

const vapid = loadOrCreateVapid();
webpush.setVapidDetails(
  process.env.VAPID_SUBJECT || 'mailto:reminders@booknest.local',
  vapid.publicKey,
  vapid.privateKey
);

/* Separate domain-separated HMAC key derived from the server key for short-lived SW snooze actions. */
const SNOOZE_HMAC_KEY = crypto
  .createHmac('sha256', vapid.privateKey)
  .update('booknest-snooze-hmac-v1')
  .digest();

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest();
}

function verifyDeviceToken(req, rec) {
  const token = req.get('x-booknest-device-token');
  if (!token || !VALID_TOKEN.test(token)) return { ok: false, malformed: true };
  if (!rec?.tokenHash) return { ok: false, malformed: false };
  const expected = Buffer.from(rec.tokenHash, 'hex');
  const actual = hashToken(token);
  if (expected.length !== 32 || actual.length !== expected.length) return { ok: false, malformed: false };
  return { ok: crypto.timingSafeEqual(actual, expected), malformed: false };
}

function signSnoozeToken(deviceId, expMs = Date.now() + 24 * 60 * 60_000) {
  const body = Buffer.from(JSON.stringify({ d: deviceId, a: 'snooze', e: expMs })).toString('base64url');
  const sig = crypto.createHmac('sha256', SNOOZE_HMAC_KEY).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifySnoozeToken(token, expectedDeviceId) {
  if (typeof token !== 'string' || token.length > 512) return false;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SNOOZE_HMAC_KEY).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return Boolean(
      payload &&
      payload.d === expectedDeviceId &&
      payload.a === 'snooze' &&
      Number.isFinite(payload.e) &&
      Date.now() <= payload.e
    );
  } catch {
    return false;
  }
}

/* ---------- Persistent subscription store (serialized atomic writes) ---------- */
const subscriptions = new Map();
function loadSubscriptions() {
  try {
    const arr = JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8'));
    if (Array.isArray(arr)) {
      for (const rec of arr) {
        if (rec?.deviceId && rec?.subscription?.endpoint && typeof rec?.tokenHash === 'string') {
          subscriptions.set(rec.deviceId, rec);
        }
      }
    }
  } catch { /* no existing file */ }
}

let writeQueue = Promise.resolve();
let savePending = false;
function saveSubscriptions() {
  if (savePending) return writeQueue;
  savePending = true;
  writeQueue = writeQueue
    .then(async () => {
      savePending = false;
      ensureDataDir();
      const tmp = `${SUBS_FILE}.tmp-${process.pid}`;
      const snapshot = JSON.stringify([...subscriptions.values()], null, 2);
      await fs.promises.writeFile(tmp, snapshot, { mode: 0o600 });
      await fs.promises.rename(tmp, SUBS_FILE);
    })
    .catch((err) => {
      savePending = false;
      console.warn('[push] could not persist subscriptions:', err.message);
    });
  return writeQueue;
}
loadSubscriptions();

/* ---------- Rate limiting ---------- */
const rateBuckets = new Map();
function consumeRateLimit(namespace, key, max, windowMs) {
  const now = Date.now();
  if (rateBuckets.size > 10_000) {
    for (const [k, v] of rateBuckets) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }
  const bucketKey = `${namespace}:${key}`;
  let entry = rateBuckets.get(bucketKey);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(bucketKey, entry);
  }
  entry.count += 1;
  if (entry.count > max) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfter: 0 };
}

function enforceRateLimit(res, checks) {
  for (const [ns, key, max, windowMs] of checks) {
    const r = consumeRateLimit(ns, key, max, windowMs);
    if (!r.allowed) {
      res.setHeader('Retry-After', String(r.retryAfter));
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return false;
    }
  }
  return true;
}

/* ---------- Subscription & schedule validation ---------- */
function decodeBase64Flexible(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(str)) return null;
  const norm = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (norm.length % 4)) % 4;
  try {
    const buf = Buffer.from(norm + '='.repeat(padLen), 'base64');
    return buf.length ? buf : null;
  } catch {
    return null;
  }
}

function isAllowedPushHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host || net.isIP(host) !== 0) return false;
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
    return false;
  }
  if (ALLOWED_PUSH_EXACT_HOSTS.has(host)) return true;
  return ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

function validateSubscription(sub) {
  if (!sub || typeof sub !== 'object') return null;
  if (typeof sub.endpoint !== 'string' || sub.endpoint.length === 0 || sub.endpoint.length > 2048) return null;

  let parsed;
  try {
    parsed = new URL(sub.endpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;
  if (!isAllowedPushHost(parsed.hostname)) return null;

  const p256dhRaw = sub.keys?.p256dh;
  const authRaw = sub.keys?.auth;
  const p256dhBuf = decodeBase64Flexible(p256dhRaw);
  const authBuf = decodeBase64Flexible(authRaw);
  if (!p256dhBuf || p256dhBuf.length !== 65 || p256dhBuf[0] !== 0x04) return null;
  if (!authBuf || authBuf.length !== 16) return null;

  const expTime = typeof sub.expirationTime === 'number' && Number.isFinite(sub.expirationTime)
    ? sub.expirationTime
    : null;

  return {
    endpoint: parsed.toString(),
    expirationTime: expTime,
    keys: {
      p256dh: p256dhRaw,
      auth: authRaw,
    },
  };
}

function sanitizePausedUntil(val) {
  if (val === null || val === undefined || val === '') return null;
  if (val === 'indefinite') return 'indefinite';
  if (typeof val === 'string' && VALID_DAY_KEY.test(val)) {
    const [y, m, d] = val.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return val;
    }
  }
  return null;
}

function sanitizeSnooze(snoozedUntil, snoozeKind, nowMs = Date.now()) {
  if (snoozedUntil == null) return { snoozedUntil: null, snoozeKind: null };
  const ts = Number(snoozedUntil);
  if (!Number.isFinite(ts) || ts <= nowMs || ts > nowMs + 30 * 24 * 60 * 60_000) {
    return { snoozedUntil: null, snoozeKind: null };
  }
  const kind = snoozeKind === 'alert' ? 'alert' : 'skip';
  return { snoozedUntil: ts, snoozeKind: kind };
}

/* ---------- Clock & friendly copy ---------- */
const pad = (n) => String(n).padStart(2, '0');
function localClock(nowMs, tzOffsetMinutes) {
  const raw = Number.isFinite(tzOffsetMinutes) ? tzOffsetMinutes : 0;
  const offset = Math.max(-840, Math.min(840, raw));
  const d = new Date(nowMs - offset * 60_000);
  return {
    day: d.getUTCDay(),
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    minutesOfDay: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

function parseTimeMinutes(hhmm) {
  const m = String(hhmm || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function pickFriendlyMessage(schedule = {}, isTest = false) {
  const mins = Math.max(1, Math.min(180, Number(schedule.dailyMinutes) || 15));
  const streak = Math.max(0, Number(schedule.streak) || 0);
  if (isTest) {
    return {
      title: 'BookNest reminder check',
      body: `Reminders are ready. Even ${mins} calm minutes helps build your habit.`,
    };
  }
  const pool = [
    {
      title: 'Time for a quiet chapter',
      body: `Whenever you’re ready — even ${mins} minutes today keeps your reading habit alive.`,
    },
    {
      title: 'Your reading nook is waiting',
      body: `Pick up right where you left off. ${mins} calm minutes is plenty for today.`,
    },
    {
      title: 'A gentle study nudge',
      body: streak > 1
        ? `You’ve read ${streak} days in a row. A quick ${mins}-minute session today keeps your rhythm steady.`
        : `Small steps add up. Open BookNest for ${mins} focused minutes when you have a moment.`,
    },
  ];
  const idx = new Date().getUTCDate() % pool.length;
  return pool[idx];
}

/* ---------- Push delivery & failure handling ---------- */
const pendingTestTimers = new Map();

function cancelPendingTest(deviceId) {
  const t = pendingTestTimers.get(deviceId);
  if (t) {
    clearTimeout(t);
    pendingTestTimers.delete(deviceId);
  }
}

async function deliverPush(rec, payload) {
  const payloadWithSnooze = {
    ...payload,
    data: {
      ...(payload.data || {}),
      snoozeToken: signSnoozeToken(rec.deviceId),
    },
  };
  try {
    await webpush.sendNotification(rec.subscription, JSON.stringify(payloadWithSnooze), {
      TTL: 7200,
      timeout: PUSH_TIMEOUT_MS,
    });
    rec.failureCount = 0;
    rec.lastFailureAt = null;
    rec.retryAfter = null;
    return { ok: true, transient: false };
  } catch (err) {
    const code = Number(err?.statusCode) || 0;
    if (code === 404 || code === 410) {
      cancelPendingTest(rec.deviceId);
      subscriptions.delete(rec.deviceId);
      saveSubscriptions();
      return { ok: false, expired: true, transient: false, statusCode: code };
    }
    if (code === 400 || code === 401 || code === 403 || code === 413) {
      rec.failureCount = (rec.failureCount || 0) + 1;
      rec.lastFailureAt = Date.now();
      if (rec.failureCount >= MAX_PERMANENT_FAILURES) {
        cancelPendingTest(rec.deviceId);
        subscriptions.delete(rec.deviceId);
      }
      saveSubscriptions();
      console.warn('[push] permanent client failure:', code);
      return { ok: false, permanent: true, transient: false, statusCode: code };
    }
    // 429, 5xx, socket timeouts, or network errors: mark backoff and allow retry
    const retrySec = Number.parseInt(err?.headers?.['retry-after'], 10);
    const backoffMs = Number.isFinite(retrySec) && retrySec > 0 ? Math.min(retrySec, 600) * 1000 : 60_000;
    rec.lastFailureAt = Date.now();
    rec.retryAfter = Date.now() + backoffMs;
    console.warn('[push] transient send failure:', code || err.message);
    return { ok: false, transient: true, statusCode: code || 502 };
  }
}

/* ---------- Express API routes ---------- */
app.use(express.json({ limit: '16kb' }));

app.get('/api/push/status', (req, res) => {
  if (!enforceRateLimit(res, [['status-ip', req.ip || 'unknown', 60, 60_000]])) return;
  res.setHeader('Cache-Control', 'no-store');
  res.json({ supported: true, publicKey: vapid.publicKey });
});

app.post('/api/push/subscribe', (req, res) => {
  const { deviceId, subscription, schedule } = req.body || {};
  if (!VALID_ID.test(String(deviceId || ''))) {
    return res.status(400).json({ error: 'Invalid device identifier.' });
  }
  if (!enforceRateLimit(res, [
    ['sub-ip', req.ip || 'unknown', 20, 60_000],
    ['sub-dev', deviceId, 15, 60_000],
  ])) return;

  const token = req.get('x-booknest-device-token');
  if (!token || !VALID_TOKEN.test(token)) {
    return res.status(401).json({ error: 'Missing or invalid device token.' });
  }

  const prev = subscriptions.get(deviceId);
  if (prev) {
    const auth = verifyDeviceToken(req, prev);
    if (!auth.ok) {
      return res.status(401).json({ error: 'Unauthorized device credentials.' });
    }
  } else if (subscriptions.size >= MAX_SUBSCRIPTIONS) {
    return res.status(503).json({ error: 'Push capacity reached. Please try again later.' });
  }

  const validSub = validateSubscription(subscription);
  if (!validSub) {
    return res.status(400).json({ error: 'Invalid push subscription.' });
  }

  const time = parseTimeMinutes(schedule?.time) !== null ? schedule.time : '20:00';
  const days = Array.isArray(schedule?.days)
    ? schedule.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    : [0, 1, 2, 3, 4, 5, 6];
  const tzRaw = Number(schedule?.tzOffsetMinutes);
  const tzOffsetMinutes = Number.isFinite(tzRaw) ? Math.max(-840, Math.min(840, Math.round(tzRaw))) : 0;
  const snooze = sanitizeSnooze(schedule?.snoozedUntil, schedule?.snoozeKind);

  const rec = {
    deviceId,
    tokenHash: prev?.tokenHash || hashToken(token).toString('hex'),
    subscription: validSub,
    schedule: {
      enabled: schedule?.enabled !== false,
      time,
      days: [...new Set(days)],
      tzOffsetMinutes,
      pausedUntil: sanitizePausedUntil(schedule?.pausedUntil),
      snoozedUntil: snooze.snoozedUntil,
      snoozeKind: snooze.snoozeKind,
      dailyMinutes: Math.max(1, Math.min(180, Number(schedule?.dailyMinutes) || 15)),
      streak: Math.max(0, Math.min(36500, Number(schedule?.streak) || 0)),
    },
    lastSentSlot: prev?.lastSentSlot || null,
    failureCount: 0,
    lastFailureAt: null,
    retryAfter: null,
    updatedAt: Date.now(),
  };
  subscriptions.set(deviceId, rec);
  saveSubscriptions();
  res.json({ ok: true });
});

app.post('/api/push/unsubscribe', (req, res) => {
  const { deviceId } = req.body || {};
  if (!VALID_ID.test(String(deviceId || ''))) {
    return res.status(400).json({ error: 'Invalid device identifier.' });
  }
  if (!enforceRateLimit(res, [
    ['unsub-ip', req.ip || 'unknown', 20, 60_000],
    ['unsub-dev', deviceId, 15, 60_000],
  ])) return;

  const token = req.get('x-booknest-device-token');
  if (!token || !VALID_TOKEN.test(token)) {
    return res.status(401).json({ error: 'Missing or invalid device token.' });
  }

  const rec = subscriptions.get(deviceId);
  if (rec) {
    const auth = verifyDeviceToken(req, rec);
    if (!auth.ok) {
      return res.status(401).json({ error: 'Unauthorized device credentials.' });
    }
    cancelPendingTest(deviceId);
    subscriptions.delete(deviceId);
    saveSubscriptions();
  }
  res.json({ ok: true });
});

app.post('/api/push/snooze', (req, res) => {
  const { deviceId, minutes = 60, until = null, snoozeToken = null } = req.body || {};
  if (!VALID_ID.test(String(deviceId || ''))) {
    return res.status(400).json({ error: 'Invalid device identifier.' });
  }
  if (!enforceRateLimit(res, [
    ['snooze-ip', req.ip || 'unknown', 20, 60_000],
    ['snooze-dev', deviceId, 15, 60_000],
  ])) return;

  const rec = subscriptions.get(deviceId);
  if (!rec) {
    return res.status(404).json({ error: 'Subscription not found.' });
  }

  const devAuth = verifyDeviceToken(req, rec);
  const swAuth = snoozeToken ? verifySnoozeToken(snoozeToken, deviceId) : false;
  if (!devAuth.ok && !swAuth) {
    return res.status(401).json({ error: 'Unauthorized snooze request.' });
  }

  const now = Date.now();
  const targetUntil = until != null && Number.isFinite(Number(until)) && Number(until) > now && Number(until) <= now + 30 * 24 * 60 * 60_000
    ? Number(until)
    : now + Math.max(5, Math.min(1440, Number(minutes) || 60)) * 60_000;
  rec.schedule.snoozedUntil = targetUntil;
  rec.schedule.snoozeKind = 'alert';
  rec.updatedAt = now;
  saveSubscriptions();
  res.json({ ok: true, snoozedUntil: targetUntil });
});

app.post('/api/push/test', async (req, res) => {
  const { deviceId, delaySeconds = 0 } = req.body || {};
  if (!VALID_ID.test(String(deviceId || ''))) {
    return res.status(400).json({ error: 'Invalid device identifier.' });
  }
  if (!enforceRateLimit(res, [
    ['test-ip', req.ip || 'unknown', 6, 60_000],
    ['test-dev', deviceId, 3, 60_000],
  ])) return;

  const rec = subscriptions.get(deviceId);
  if (!rec) {
    return res.status(404).json({ error: 'Push subscription not found. Enable reminders first.' });
  }
  const auth = verifyDeviceToken(req, rec);
  if (!auth.ok) {
    return res.status(401).json({ error: 'Unauthorized device credentials.' });
  }

  const delay = Math.max(0, Math.min(30, Number(delaySeconds) || 0));
  if (delay > 0 && pendingTestTimers.has(deviceId)) {
    res.setHeader('Retry-After', '10');
    return res.status(429).json({ error: 'A test notification is already scheduled for this device.' });
  }

  const msg = pickFriendlyMessage(rec.schedule, true);
  const payload = {
    ...msg,
    tag: 'booknest-test-reminder',
    url: './index.html#/plan',
    data: { deviceId, type: 'test' },
  };
  if (delay > 0) {
    const timerId = setTimeout(() => {
      pendingTestTimers.delete(deviceId);
      const latest = subscriptions.get(deviceId);
      if (latest) deliverPush(latest, payload);
    }, delay * 1000);
    pendingTestTimers.set(deviceId, timerId);
    return res.json({ ok: true, scheduledInSeconds: delay });
  }

  const result = await deliverPush(rec, payload);
  if (!result.ok) {
    return res.status(result.expired ? 410 : 502).json({ error: 'Could not deliver push notification.' });
  }
  res.json({ ok: true });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

/* ---------- Explicit public assets only (never serve project root) ---------- */
const staticOpts = {
  dotfiles: 'deny',
  setHeaders(res) {
    res.setHeader('Cache-Control', 'no-cache');
  },
};

app.use('/css', express.static(path.join(__dirname, 'css'), staticOpts));
app.use('/js', express.static(path.join(__dirname, 'js'), staticOpts));
app.use('/icons', express.static(path.join(__dirname, 'icons'), staticOpts));

app.get(['/', '/index.html'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/manifest.json', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'manifest.json'));
});

app.get('/sw.js', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'sw.js'));
});

app.use((req, res) => {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    return res.status(400).end();
  }
  const hasDotSegment = decodedPath.split('/').some((seg) => seg.startsWith('.'));
  if (hasDotSegment) return res.status(404).end();
  if (req.method === 'GET' && !path.extname(decodedPath)) {
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(path.join(__dirname, 'index.html'));
  }
  res.status(404).end();
});

/* ---------- Background scheduler (overlap-guarded, bounded concurrency) ---------- */
let schedulerRunning = false;
setInterval(async () => {
  if (schedulerRunning || !subscriptions.size) return;
  schedulerRunning = true;
  try {
    const nowMs = Date.now();
    let dirty = false;
    const dueJobs = [];

    for (const rec of subscriptions.values()) {
      const s = rec.schedule;
      if (!s?.enabled) continue;
      if (s.pausedUntil === 'indefinite') continue;
      const clock = localClock(nowMs, s.tzOffsetMinutes);
      if (s.pausedUntil && clock.date <= s.pausedUntil) continue;
      if (s.snoozedUntil && nowMs < s.snoozedUntil) continue;
      if (rec.retryAfter && nowMs < rec.retryAfter) continue;

      let due = false;
      let slot = null;

      if (s.snoozedUntil && nowMs >= s.snoozedUntil) {
        const wasAlertSnooze = s.snoozeKind === 'alert';
        const expiredMs = s.snoozedUntil;
        s.snoozedUntil = null;
        s.snoozeKind = null;
        dirty = true;
        if (wasAlertSnooze && nowMs - expiredMs < 15 * 60_000) {
          slot = `snooze:${expiredMs}`;
          due = rec.lastSentSlot !== slot;
        }
      }

      if (!due && Array.isArray(s.days) && s.days.includes(clock.day)) {
        const targetMin = parseTimeMinutes(s.time);
        if (targetMin !== null && clock.minutesOfDay >= targetMin && clock.minutesOfDay <= targetMin + 2) {
          slot = `${clock.date}@${s.time}`;
          due = rec.lastSentSlot !== slot;
        }
      }

      if (due) dueJobs.push({ rec, slot });
    }

    const BATCH_SIZE = 10;
    for (let i = 0; i < dueJobs.length; i += BATCH_SIZE) {
      const batch = dueJobs.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(
        batch.map(async ({ rec, slot }) => {
          const msg = pickFriendlyMessage(rec.schedule, false);
          const result = await deliverPush(rec, {
            ...msg,
            tag: 'booknest-daily-reminder',
            url: './index.html#/plan',
            data: { deviceId: rec.deviceId, type: 'scheduled' },
          });
          if (result.ok) {
            rec.lastSentSlot = slot;
            dirty = true;
          }
        })
      );
    }

    if (dirty) saveSubscriptions();
  } finally {
    schedulerRunning = false;
  }
}, 30_000);

app.listen(PORT, '0.0.0.0', () => {
  console.log(`BookNest listening on http://0.0.0.0:${PORT}`);
});
