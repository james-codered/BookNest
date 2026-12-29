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

export function flushQueuedEvents() {
  try {
    const client = typeof window !== 'undefined' ? window.posthog : null;
    if (!client || !client.__loaded || typeof client.capture !== 'function') return;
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
    if (client && client.__loaded && typeof client.capture === 'function') client.capture(event.eventName, event.properties);
    else queueEvent(event);
  } catch {
    // Analytics must never interrupt reading or app startup.
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('bn:analytics-ready', flushQueuedEvents);
  window.addEventListener('online', flushQueuedEvents);
}
