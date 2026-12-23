import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as webpush from 'web-push';
import { GoogleGenAI } from '@google/genai';
import { OAuth2Client } from 'google-auth-library';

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

/* ---------- Gemini AI proxy helpers (strictly server-side) ---------- */
const AI_MODEL = 'gemini-helium';
let cachedAiClient = null;
let cachedAiKey = null;

function readGeminiApiKey() {
  const raw = (process.env.GEMINI_API_KEY || '').trim();
  if (!raw) return '';
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

function getAiClient() {
  const key = readGeminiApiKey();
  if (!key) return null;
  if (cachedAiClient && cachedAiKey === key) return cachedAiClient;
  cachedAiKey = key;
  cachedAiClient = new GoogleGenAI({
    apiKey: key,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return cachedAiClient;
}

function clampStr(val, max = 1000) {
  if (typeof val !== 'string') return '';
  return val.replace(/\0/g, '').trim().slice(0, max);
}

function clampArray(arr, maxItems = 20, mapper = (x) => x) {
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, maxItems).map(mapper).filter(Boolean);
}

function parseJsonResponse(text) {
  const cleaned = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  return JSON.parse(cleaned);
}

function sanitizeAiLogText(val, max = 260) {
  return String(val || '')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]')
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|token|secret|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function parseUpstreamError(err) {
  let parsed = null;
  if (err?.body && typeof err.body === 'object') parsed = err.body;
  else if (typeof err?.body === 'string') {
    try { parsed = JSON.parse(err.body); } catch { parsed = null; }
  }
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  const eObj = first?.error || (first && (first.message || first.status || first.code) ? first : null) || null;
  const details = Array.isArray(eObj?.details) ? eObj.details : [];
  const reasons = details.map((d) => d?.reason).filter((r) => typeof r === 'string' && r.trim());
  const httpStatus = Number(err?.status || err?.statusCode || eObj?.code) || 0;
  const googleStatus = typeof eObj?.status === 'string' ? eObj.status : '';
  const message = sanitizeAiLogText(eObj?.message || err?.message || err);
  return { httpStatus, googleStatus, reasons, message };
}

function mapAiError(err) {
  const info = parseUpstreamError(err);
  const combined = `${info.googleStatus} ${info.reasons.join(' ')} ${info.message}`;
  if (info.httpStatus === 429 || /rate|quota|exhausted|RESOURCE_EXHAUSTED/i.test(combined)) {
    return { status: 429, code: 'rate_limited', error: 'AI usage limit reached for now. Please try again shortly.' };
  }
  if (/API_KEY_INVALID|api[_ ]?key not valid/i.test(combined) || info.httpStatus === 401) {
    return { status: 502, code: 'upstream_auth', error: 'The AI service rejected the configured server credentials. Check that a valid server-side GEMINI_API_KEY is set and active.' };
  }
  if (info.httpStatus === 403 || /PERMISSION_DENIED|API_KEY_[A-Z_]*BLOCKED|unauth|permission/i.test(combined)) {
    return { status: 502, code: 'upstream_auth', error: 'The AI service denied access for the configured server key. Check API restrictions and project permissions for the Gemini API.' };
  }
  if (info.httpStatus === 404 || /NOT_FOUND/i.test(combined)) {
    return { status: 502, code: 'upstream_error', error: 'The requested AI model or endpoint is unavailable for this server key.' };
  }
  if (info.httpStatus === 400 || /safety|blocked|INVALID_ARGUMENT/i.test(combined)) {
    return { status: 400, code: 'invalid_request', error: 'That prompt could not be processed. Try shortening or rephrasing it.' };
  }
  return { status: 502, code: 'upstream_error', error: 'The AI service is temporarily unavailable. Please try again.' };
}

async function runAiJson({ systemInstruction, prompt, schema }) {
  const ai = getAiClient();
  if (!ai) {
    const err = new Error('AI features are not configured on this server yet.');
    err.localStatus = 503;
    err.localCode = 'ai_not_configured';
    throw err;
  }
  const interaction = await ai.interactions.create({
    model: AI_MODEL,
    input: prompt,
    system_instruction: systemInstruction,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema,
    },
    generation_config: {
      thinking_level: 'low',
    },
    store: false,
  });
  const raw = interaction?.output_text || '';
  if (!raw) throw new Error('Empty AI response');
  return parseJsonResponse(raw);
}

function sendAiError(res, err) {
  if (err?.localStatus === 503) {
    return res.status(503).json({
      code: 'ai_not_configured',
      error: 'AI features require a server-side GEMINI_API_KEY configured in your environment.',
    });
  }
  const info = parseUpstreamError(err);
  const tag = [info.httpStatus || err?.code || '', info.googleStatus, info.reasons.join(',')].filter(Boolean).join(' ');
  console.warn('[ai] request failed:', tag, info.message);
  const mapped = mapAiError(err);
  return res.status(mapped.status).json({ code: mapped.code, error: mapped.error });
}

/* ---------- Google sign-in and signed BookNest sessions ---------- */
const googleOAuthClient = new OAuth2Client();
const SESSION_COOKIE = 'booknest_session';
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

function sessionSecret() {
  const secret = String(process.env.BOOKNEST_SESSION_SECRET || '');
  return secret.length >= 32 ? secret : '';
}

function signSession(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret()).update(body).digest('base64url');
  return body + '.' + sig;
}

function readSession(req) {
  const rawCookie = String(req.headers.cookie || '');
  const match = rawCookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(SESSION_COOKIE + '='));
  if (!match || !sessionSecret()) return null;
  const token = match.slice(SESSION_COOKIE.length + 1);
  if (token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  const expected = crypto.createHmac('sha256', sessionSecret()).update(body).digest();
  let actual;
  try { actual = Buffer.from(signature, 'base64url'); } catch { return null; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload?.sub || !payload?.email || !Number.isFinite(payload.exp) || Date.now() >= payload.exp) return null;
    return { sub: payload.sub, email: payload.email, name: payload.name || '' };
  } catch { return null; }
}

function sameOriginRequest(req) {
  const origin = req.get('origin');
  if (!origin) return false;
  try { return new URL(origin).host === req.get('host'); } catch { return false; }
}

function requireBookNestSession(req, res, next) {
  const user = readSession(req);
  if (!user) return res.status(401).json({ code: 'sign_in_required', error: 'Sign in with Google to use BookNest AI.' });
  req.bookNestUser = user;
  next();
}

app.get('/api/auth/config', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ clientId: process.env.GOOGLE_CLIENT_ID || '' });
});

app.get('/api/auth/me', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ user: readSession(req) });
});

app.post('/api/auth/google', express.json({ limit: '16kb' }), async (req, res) => {
  if (!sameOriginRequest(req)) return res.status(403).json({ error: 'Invalid sign-in request origin.' });
  if (!enforceRateLimit(res, [['google-auth-ip', req.ip || 'unknown', 12, 60_000]])) return;
  const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
  if (!clientId || !sessionSecret()) {
    return res.status(503).json({ error: 'Google sign-in is not configured on this server yet.' });
  }
  const credential = typeof req.body?.credential === 'string' ? req.body.credential : '';
  if (!credential || credential.length > 12_000) {
    return res.status(400).json({ error: 'Google did not provide a valid sign-in credential.' });
  }
  try {
    const ticket = await googleOAuthClient.verifyIdToken({ idToken: credential, audience: clientId });
    const claims = ticket.getPayload();
    if (!claims?.sub || !claims?.email || claims.email_verified !== true) {
      return res.status(401).json({ error: 'Use a Google account with a verified email address.' });
    }
    const user = {
      sub: String(claims.sub),
      email: String(claims.email).slice(0, 254),
      name: String(claims.name || '').slice(0, 100),
    };
    const cookie = signSession({ ...user, exp: Date.now() + SESSION_MAX_AGE_MS });
    res.cookie(SESSION_COOKIE, cookie, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_MAX_AGE_MS,
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ user: { email: user.email, name: user.name } });
  } catch (err) {
    console.warn('[auth] Google token verification failed:', String(err?.message || 'verification error').slice(0, 180));
    return res.status(401).json({ error: 'Google sign-in could not be verified. Please try again.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  if (!sameOriginRequest(req)) return res.status(403).json({ error: 'Invalid sign-out request origin.' });
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
  res.json({ ok: true });
});

/* ---------- Express API routes ---------- */
app.use('/api/ai', express.json({ limit: '96kb' }));
app.use(express.json({ limit: '16kb' }));
app.use('/api/ai', requireBookNestSession);

app.get('/api/ai/status', (req, res) => {
  if (!enforceRateLimit(res, [['ai-status-ip', req.ip || 'unknown', 60, 60_000]])) return;
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    configured: Boolean(readGeminiApiKey()),
    model: AI_MODEL,
  });
});

app.post('/api/ai/understand-check', async (req, res) => {
  if (!enforceRateLimit(res, [['ai-uc-ip', req.ip || 'unknown', 18, 60_000]])) return;
  const bookTitle = clampStr(req.body?.bookTitle, 180) || 'this book';
  const author = clampStr(req.body?.author, 140);
  const pages = clampStr(req.body?.pages, 80);
  const userSummary = clampStr(req.body?.userSummary, 3500);
  const passage = clampStr(req.body?.passage, 6000);
  if (userSummary.length < 10) {
    return res.status(400).json({ error: 'Write at least a sentence or two before checking understanding.' });
  }
  const hasPassage = passage.length >= 25;
  const systemInstruction = [
    'You are BookNest’s calm, thoughtful reading mentor helping a student check their own recall.',
    'Evaluate honestly without fluff, guilt, or exaggerated praise.',
    hasPassage
      ? 'Ground your assessment tightly in the provided excerpt. Note where the reader is accurate and any key idea from the excerpt they missed or distorted.'
      : 'No verbatim excerpt was provided. Evaluate the clarity, coherence, and depth of the reader’s summary without inventing exact quotes from the book. Explicitly note in groundNote that this review reflects the reader’s own summary alone.',
    'Keep every field concise, concrete, and genuinely helpful for learning.',
  ].join(' ');

  const prompt = [
    `Book: ${bookTitle}${author ? ` by ${author}` : ''}${pages ? ` (${pages})` : ''}`,
    hasPassage ? `Reference excerpt:\n"""\n${passage}\n"""` : 'Reference excerpt: (none provided)',
    `Reader’s recall summary:\n"""\n${userSummary}\n"""`,
  ].join('\n\n');

  const schema = {
    type: 'object',
    properties: {
      verdict: { type: 'string', description: 'One short label: Clear grasp, Mostly clear, Partial recall, or Needs a reread' },
      score: { type: 'integer', minimum: 1, maximum: 10, description: 'Honest integer from 1 to 10' },
      groundNote: { type: 'string', description: 'One sentence noting whether this check used the excerpt or only the summary' },
      strengths: { type: 'array', items: { type: 'string' }, description: '1 to 3 specific things the reader explained well' },
      gaps: { type: 'array', items: { type: 'string' }, description: '1 to 3 specific ideas to clarify or revisit' },
      refinement: { type: 'string', description: 'One crisp improved 1-2 sentence takeaway' },
      suggestedCard: {
        type: 'object',
        properties: {
          q: { type: 'string', description: 'A sharp recall question to review later' },
          a: { type: 'string', description: 'Concise answer (1-2 sentences)' },
        },
        required: ['q', 'a'],
      },
    },
    required: ['verdict', 'score', 'groundNote', 'strengths', 'gaps', 'refinement', 'suggestedCard'],
  };

  try {
    const data = await runAiJson({ systemInstruction, prompt, schema });
    res.json({
      verdict: clampStr(data?.verdict, 60) || 'Partial recall',
      score: Math.max(1, Math.min(10, Math.round(Number(data?.score) || 5))),
      groundNote: clampStr(data?.groundNote, 240),
      strengths: clampArray(data?.strengths, 4, (s) => clampStr(s, 220)),
      gaps: clampArray(data?.gaps, 4, (s) => clampStr(s, 220)),
      refinement: clampStr(data?.refinement, 420),
      suggestedCard: data?.suggestedCard?.q && data?.suggestedCard?.a
        ? { q: clampStr(data.suggestedCard.q, 240), a: clampStr(data.suggestedCard.a, 420) }
        : null,
    });
  } catch (err) {
    sendAiError(res, err);
  }
});

app.post('/api/ai/ask-book', async (req, res) => {
  if (!enforceRateLimit(res, [['ai-ask-ip', req.ip || 'unknown', 20, 60_000]])) return;
  const bookTitle = clampStr(req.body?.bookTitle, 180) || 'this book';
  const author = clampStr(req.body?.author, 140);
  const locator = clampStr(req.body?.locator, 120);
  const excerpt = clampStr(req.body?.excerpt, 8000);
  const question = clampStr(req.body?.question, 800);
  const notes = clampArray(req.body?.notes, 10, (n) => clampStr(n, 400));

  if (question.length < 3) {
    return res.status(400).json({ error: 'Ask a short question about this page or book.' });
  }
  const hasExcerpt = excerpt.length >= 20;
  const systemInstruction = [
    'You are BookNest’s grounded reading companion.',
    'Answer the reader’s question clearly, warmly, and concisely (no markdown clutter, plain paragraphs or short bullet lines).',
    'Prioritize the provided excerpt and reader notes above everything else.',
    'If the excerpt does not contain the answer, say so plainly first in `sourceStatus`, then offer careful general context in `answer` without pretending it came from this exact page.',
    'Never invent page numbers or fabricated quotations.',
  ].join(' ');

  const prompt = [
    `Book: ${bookTitle}${author ? ` by ${author}` : ''}${locator ? ` · ${locator}` : ''}`,
    hasExcerpt ? `Current page/chapter excerpt:\n"""\n${excerpt}\n"""` : 'Current page/chapter excerpt: (not available)',
    notes.length ? `Reader’s saved highlights/notes:\n${notes.map((n, i) => `${i + 1}. ${n}`).join('\n')}` : '',
    `Question: ${question}`,
  ].filter(Boolean).join('\n\n');

  const schema = {
    type: 'object',
    properties: {
      sourceStatus: { type: 'string', description: 'Short label: Grounded in excerpt, Grounded in your notes, or Partial / broader context' },
      answer: { type: 'string', description: 'Clear, direct answer in 2-5 short sentences' },
      evidenceQuote: { type: 'string', description: 'Short exact phrase from the provided excerpt if clearly relevant, else empty string' },
      followUps: { type: 'array', items: { type: 'string' }, description: '2 short natural follow-up questions' },
    },
    required: ['sourceStatus', 'answer', 'evidenceQuote', 'followUps'],
  };

  try {
    const data = await runAiJson({ systemInstruction, prompt, schema });
    res.json({
      sourceStatus: clampStr(data?.sourceStatus, 80) || 'Grounded in excerpt',
      answer: clampStr(data?.answer, 2000),
      evidenceQuote: clampStr(data?.evidenceQuote, 360),
      followUps: clampArray(data?.followUps, 3, (s) => clampStr(s, 140)),
    });
  } catch (err) {
    sendAiError(res, err);
  }
});

app.post('/api/ai/knowledge-studio', async (req, res) => {
  if (!enforceRateLimit(res, [['ai-ks-ip', req.ip || 'unknown', 15, 60_000]])) return;
  const allowedModes = new Set(['flashcards', 'summary', 'takeaways', 'concept_map']);
  const mode = allowedModes.has(req.body?.mode) ? req.body.mode : 'flashcards';
  const bookTitle = clampStr(req.body?.bookTitle, 180) || 'this book';
  const author = clampStr(req.body?.author, 140);
  const sourceText = clampStr(req.body?.sourceText, 8000);
  const notes = clampArray(req.body?.notes, 20, (n) => clampStr(n, 500));
  const recalls = clampArray(req.body?.recalls, 12, (r) => clampStr(r, 600));

  const combinedLen = sourceText.length + notes.join(' ').length + recalls.join(' ').length;
  if (combinedLen < 30) {
    return res.status(400).json({ error: 'Add a short excerpt, highlight, note, or recall entry first so Knowledge Studio has real material to work with.' });
  }

  const material = [
    sourceText ? `Excerpt / text:\n"""\n${sourceText}\n"""` : '',
    notes.length ? `Saved highlights & notes:\n${notes.map((n, i) => `${i + 1}. ${n}`).join('\n')}` : '',
    recalls.length ? `Reader’s recall reflections:\n${recalls.map((r, i) => `${i + 1}. ${r}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');

  const modePrompt = {
    flashcards: 'Create 4 to 6 high-utility active-recall flashcards grounded strictly in the provided material. Avoid trivia; focus on concepts, mechanisms, and cause-and-effect.',
    summary: 'Write a crisp, refined executive summary (3-5 sentences) plus 3 key themes strictly reflecting the provided material.',
    takeaways: 'Distill 4 to 6 concrete, memorable takeaways that the student can actually apply or remember, strictly grounded in the provided material.',
    concept_map: 'Organize the core concepts into 3 to 5 clear concept clusters, each with a core concept name, a brief explanation, and 2-3 connected sub-ideas or links strictly derived from the material.',
  }[mode];

  const systemInstruction = `You are BookNest’s Knowledge Studio editor. Transform the student’s real highlights, notes, recalls, and excerpt from "${bookTitle}"${author ? ` by ${author}` : ''} into crisp, dignified study artifacts. Stay strictly grounded in the supplied material and never invent unsupported details.`;

  const schemas = {
    flashcards: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        cards: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              q: { type: 'string' },
              a: { type: 'string' },
            },
            required: ['q', 'a'],
          },
        },
      },
      required: ['title', 'cards'],
    },
    summary: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        summary: { type: 'string' },
        themes: { type: 'array', items: { type: 'string' } },
      },
      required: ['title', 'summary', 'themes'],
    },
    takeaways: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        items: { type: 'array', items: { type: 'string' } },
      },
      required: ['title', 'items'],
    },
    concept_map: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        nodes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              concept: { type: 'string' },
              note: { type: 'string' },
              links: { type: 'array', items: { type: 'string' } },
            },
            required: ['concept', 'note', 'links'],
          },
        },
      },
      required: ['title', 'nodes'],
    },
  };

  try {
    const data = await runAiJson({
      systemInstruction,
      prompt: `${modePrompt}\n\n${material}`,
      schema: schemas[mode],
    });
    if (mode === 'flashcards') {
      return res.json({
        mode,
        title: clampStr(data?.title, 120) || 'Study flashcards',
        cards: clampArray(data?.cards, 8, (c) => (c?.q && c?.a ? { q: clampStr(c.q, 240), a: clampStr(c.a, 420) } : null)),
      });
    }
    if (mode === 'summary') {
      return res.json({
        mode,
        title: clampStr(data?.title, 120) || 'Reading summary',
        summary: clampStr(data?.summary, 1800),
        themes: clampArray(data?.themes, 6, (t) => clampStr(t, 120)),
      });
    }
    if (mode === 'takeaways') {
      return res.json({
        mode,
        title: clampStr(data?.title, 120) || 'Key takeaways',
        items: clampArray(data?.items, 8, (t) => clampStr(t, 280)),
      });
    }
    return res.json({
      mode,
      title: clampStr(data?.title, 120) || 'Concept map',
      nodes: clampArray(data?.nodes, 6, (n) => (n?.concept ? {
        concept: clampStr(n.concept, 90),
        note: clampStr(n.note, 240),
        links: clampArray(n.links, 4, (l) => clampStr(l, 90)),
      } : null)),
    });
  } catch (err) {
    sendAiError(res, err);
  }
});

app.post('/api/ai/reading-intelligence', async (req, res) => {
  if (!enforceRateLimit(res, [['ai-ri-ip', req.ip || 'unknown', 12, 60_000]])) return;
  const summary = req.body?.summary && typeof req.body.summary === 'object' ? req.body.summary : {};
  const books = clampArray(req.body?.books, 10, (b) => b && ({
    title: clampStr(b.title, 100),
    progress: Math.max(0, Math.min(100, Math.round(Number(b.progress) || 0))),
    status: clampStr(b.status, 30),
  }));
  const recentEntries = clampArray(req.body?.recentEntries, 10, (e) => clampStr(e, 240));

  const systemInstruction = [
    'You are BookNest’s Reading Intelligence editor.',
    'Write a brief, dignified, honest reading synthesis grounded strictly in the numbers provided.',
    'Never invent achievements, streaks, or books. Never shame or guilt the reader for missed days.',
    'Give calm, practical next steps tailored to the reader’s actual pattern.',
  ].join(' ');

  const prompt = JSON.stringify({
    stats: {
      totalMinutes: Math.max(0, Math.round(Number(summary.totalMinutes) || 0)),
      weekMinutes: Math.max(0, Math.round(Number(summary.weekMinutes) || 0)),
      pagesRead: Math.max(0, Math.round(Number(summary.pagesRead) || 0)),
      uniquePages: Math.max(0, Math.round(Number(summary.uniquePages) || 0)),
      streak: Math.max(0, Math.round(Number(summary.streak) || 0)),
      sessionsCompleted: Math.max(0, Math.round(Number(summary.sessionsCompleted) || 0)),
      reflections: Math.max(0, Math.round(Number(summary.reflections) || 0)),
      notes: Math.max(0, Math.round(Number(summary.notes) || 0)),
      cards: Math.max(0, Math.round(Number(summary.cards) || 0)),
      dueCards: Math.max(0, Math.round(Number(summary.dueCards) || 0)),
      dailyGoalMinutes: Math.max(1, Math.min(240, Math.round(Number(summary.dailyGoalMinutes) || 15))),
    },
    books,
    recentEntries,
  }, null, 2);

  const schema = {
    type: 'object',
    properties: {
      headline: { type: 'string', description: 'Crisp editorial headline (6-10 words)' },
      brief: { type: 'string', description: '2-3 sentence honest synthesis of actual reading habits' },
      observations: { type: 'array', items: { type: 'string' }, description: '2-3 specific pattern observations from the numbers' },
      nextStep: { type: 'string', description: 'One gentle, concrete suggestion for the next session' },
    },
    required: ['headline', 'brief', 'observations', 'nextStep'],
  };

  try {
    const data = await runAiJson({ systemInstruction, prompt, schema });
    res.json({
      headline: clampStr(data?.headline, 120) || 'Your reading rhythm',
      brief: clampStr(data?.brief, 700),
      observations: clampArray(data?.observations, 4, (o) => clampStr(o, 220)),
      nextStep: clampStr(data?.nextStep, 260),
    });
  } catch (err) {
    sendAiError(res, err);
  }
});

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

/* Android Trusted Web Activity domain verification. This one public file is
   explicitly allowed; other dotfiles remain blocked below. */
app.get('/.well-known/assetlinks.json', (_req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, '.well-known', 'assetlinks.json'), { dotfiles: 'allow' });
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
