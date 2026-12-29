/* BookNest 2.0 — Client wrapper for server-side Gemini AI endpoints.
   Never holds API keys in the browser; never fabricates mock responses when offline or unconfigured. */
import { track } from './analytics.js';

const DEFAULT_TIMEOUT_MS = 65_000;

async function aiRequest(path, { method = 'GET', body = null, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const err = new Error('You’re offline. Your books, notes, and reading still work — reconnect to use AI features.');
    err.code = 'offline';
    throw err;
  }

  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;

  try {
    const opts = {
      method,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: ctrl?.signal,
    };
    if (body !== null) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(path, opts);
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok) {
      const err = new Error(data?.error || `AI request failed (${res.status}).`);
      err.status = res.status;
      err.code = data?.code || (res.status === 503 ? 'ai_not_configured' : res.status === 429 ? 'rate_limited' : 'ai_error');
      throw err;
    }
    const aiFeature = {
      '/api/ai/understand-check': 'understand_check',
      '/api/ai/ask-book': 'ask_book',
      '/api/ai/knowledge-studio': 'knowledge_studio',
      '/api/ai/reading-intelligence': 'reading_intelligence',
    }[path];
    if (aiFeature) track('ai_feature_used', { feature: aiFeature });
    return data;
  } catch (e) {
    if (e?.name === 'AbortError') {
      const err = new Error('The request took too long. Please try again.');
      err.code = 'timeout';
      throw err;
    }
    if (e?.code) throw e;
    const err = new Error('Could not reach the BookNest AI service right now. Check your connection and try again.');
    err.code = 'network';
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function getStatus() {
  try {
    return await aiRequest('/api/ai/status', { timeoutMs: 6000 });
  } catch (e) {
    return { configured: false, offline: e.code === 'offline', error: e.message };
  }
}

export async function understandCheck({ bookTitle, author, pages, userSummary, passage = '' }) {
  return aiRequest('/api/ai/understand-check', {
    method: 'POST',
    body: { bookTitle, author, pages, userSummary, passage },
  });
}

export async function askBook({ bookTitle, author, locator, excerpt, question, notes = [] }) {
  return aiRequest('/api/ai/ask-book', {
    method: 'POST',
    body: { bookTitle, author, locator, excerpt, question, notes },
  });
}

export async function knowledgeStudio({ mode, bookTitle, author, sourceText = '', notes = [], recalls = [] }) {
  return aiRequest('/api/ai/knowledge-studio', {
    method: 'POST',
    body: { mode, bookTitle, author, sourceText, notes, recalls },
  });
}

export async function readingIntelligence({ summary, books = [], recentEntries = [] }) {
  return aiRequest('/api/ai/reading-intelligence', {
    method: 'POST',
    body: { summary, books, recentEntries },
  });
}

export function isConfigError(err) {
  return err?.code === 'ai_not_configured' || err?.status === 503;
}
