/* BookNest anonymous product analytics.
   Only fixed event names and allow-listed, non-content properties may leave this module. */
const EVENT_PROPERTIES = {
  app_opened: [],
  feature_viewed: ['feature'],
  reading_timer_started: [],
  reading_timer_completed: ['duration_minutes', 'completed'],
  ai_feature_used: ['feature'],
};

export function track(eventName, properties = {}) {
  try {
    const allowed = EVENT_PROPERTIES[eventName];
    const client = typeof window !== 'undefined' ? window.posthog : null;
    if (!allowed || !client || typeof client.capture !== 'function') return;
    const safe = {};
    for (const key of allowed) {
      const value = properties[key];
      if (key === 'feature' && typeof value === 'string' && /^[a-z_]{1,32}$/.test(value)) safe[key] = value;
      else if (key === 'duration_minutes' && Number.isFinite(value)) safe[key] = Math.max(0, Math.min(1440, Math.round(value)));
      else if (key === 'completed' && typeof value === 'boolean') safe[key] = value;
    }
    client.capture(eventName, safe);
  } catch {
    // Analytics must never interrupt reading or app startup.
  }
}
