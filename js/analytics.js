/* BookNest anonymous product analytics.
   Only fixed event names and allow-listed, non-content properties may leave this module.
   Events wait in a small local queue if the analytics SDK has not loaded yet. */
const EVENT_PROPERTIES = {
  app_opened: [],
  feature_viewed: ['feature'],
  reading_timer_started: [],
  reading_timer_completed: ['duration_minutes', 'completed'],
  ai_feature_used: ['feature'],
};
const QUEUE_KEY = 'bn.analytics.queue.v1';

function cleanEvent(eventName, properties = {}) {
  const allowed = EVENT_PROPERTIES[eventName];
  if (!allowed) return null;
  const safe = {};
  for (const key of allowed) {
    const value = properties[key];
    if (key === 'feature' && typeof value === 'string' && /^[a-z_]{1,32}$/.test(value)) safe[key] = value;
    else if (key === 'duration_minutes' && Number.isFinite(value)) safe[key] = Math.max(0, Math.min(1440, Math.round(value)));
    else if (key === 'completed' && typeof value === 'boolean') safe[key] = value;
  }
  return { eventName, properties: safe };
}

function queueEvent(event) {
  try {
    const queue = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    queue.push(event);
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-100)));
  } catch {
    // If storage is unavailable, analytics is simply skipped.
  }
}

let readerLabelAssigned = false;
const READER_LABEL_KEY = 'bn.analytics.reader-label.v1';

function ensureReaderLabel() {
  try {
    const client = typeof window !== 'undefined' ? window.posthog : null;
    if (readerLabelAssigned || !client || !client.__loaded ||
        typeof client.get_distinct_id !== 'function' ||
        typeof client.setPersonProperties !== 'function') return;

    const distinctId = client.get_distinct_id();
    if (typeof distinctId !== 'string' || !distinctId) return;

    // A stable, non-reversible display label derived from PostHog's existing
    // anonymous distinct ID. It does not collect a name, email, or device data.
    let hash = 2166136261;
    for (let i = 0; i < distinctId.length; i++) {
      hash ^= distinctId.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const label = 'Reader-' + (hash >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(-6);
    const savedLabel = localStorage.getItem(READER_LABEL_KEY);

    if (savedLabel !== label) {
      client.setPersonProperties({ $name: label, reader_label: label });
      localStorage.setItem(READER_LABEL_KEY, label);
    }
    readerLabelAssigned = true;
  } catch {
    // A label is optional; analytics and reading must continue normally.
  }
}

export function flushQueuedEvents() {
  try {
    const client = typeof window !== 'undefined' ? window.posthog : null;
    if (!client || !client.__loaded || typeof client.capture !== 'function') return;\n    ensureReaderLabel();
    const queue = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    localStorage.removeItem(QUEUE_KEY);
    for (const event of queue) {
      if (event && EVENT_PROPERTIES[event.eventName]) client.capture(event.eventName, event.properties || {});
    }
  } catch {
    // Analytics must never interrupt reading or app startup.
  }
}

export function track(eventName, properties = {}) {
  try {
    const event = cleanEvent(eventName, properties);
    if (!event) return;
    const client = typeof window !== 'undefined' ? window.posthog : null;
    if (client && client.__loaded && typeof client.capture === 'function') {\n      ensureReaderLabel();\n      client.capture(event.eventName, event.properties);\n    }
    else queueEvent(event);
  } catch {
    // Analytics must never interrupt reading or app startup.
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('bn:analytics-ready', () => { ensureReaderLabel(); flushQueuedEvents(); });
  window.addEventListener('online', flushQueuedEvents);
}
