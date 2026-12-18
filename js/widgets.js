/* BookNest — small shared widgets. */
import { html, raw, esc, clamp, fmtClock } from './util.js';
import { icon } from './icons.js';

export const MINUTE_CHOICES = [5, 10, 15, 20, 30, 45, 60];

/** Typographic duration picker: 5 · 10 · 15 · 20 · 30 · 45 · 60 · Custom (1–180 min). */
export function minutesPicker(selected, { name = 'minutes', label = 'Minutes' } = {}) {
  const val = clamp(Math.round(Number(selected) || 20), 1, 180);
  const isCustom = !MINUTE_CHOICES.includes(val);
  return html`<div class="minutes-wrap" data-minutes="${name}">
    <div class="minutes" role="radiogroup" aria-label="${label}">
      ${MINUTE_CHOICES.map((m) => html`<button type="button" role="radio" aria-checked="${!isCustom && m === val}" data-min="${m}" class="${!isCustom && m === val ? 'is-on' : ''}"><span class="num">${m}</span><small>min</small></button>`)}
      <button type="button" role="radio" aria-checked="${isCustom}" data-min-custom class="${isCustom ? 'is-on' : ''}"><span class="num" data-custom-val>${isCustom ? val : '···'}</span><small>custom</small></button>
    </div>
    <div class="minutes-custom" data-custom-row ${isCustom ? '' : 'hidden'}>
      <label class="field__label" for="min-c-${name}">Custom minutes (1–180)</label>
      <input class="input" id="min-c-${name}" type="number" inputmode="numeric" min="1" max="180" step="1" value="${val}" placeholder="e.g. 25" data-custom-input>
    </div>
  </div>`;
}

export function bindMinutes(root, onChange, name = 'minutes') {
  const wrap = root.querySelector(`[data-minutes="${name}"]`);
  if (!wrap) return;
  const row = wrap.querySelector('[data-custom-row]');
  const input = wrap.querySelector('[data-custom-input]');
  const customBtn = wrap.querySelector('[data-min-custom]');
  const customVal = wrap.querySelector('[data-custom-val]');
  const setActive = (btn) => {
    wrap.querySelectorAll('[role="radio"]').forEach((x) => {
      const on = x === btn;
      x.classList.toggle('is-on', on);
      x.setAttribute('aria-checked', String(on));
    });
  };

  wrap.addEventListener('click', (e) => {
    const b = e.target.closest('[data-min]');
    if (b) {
      setActive(b);
      if (row) row.hidden = true;
      if (customVal) customVal.textContent = '···';
      onChange(Number(b.dataset.min));
      return;
    }
    const c = e.target.closest('[data-min-custom]');
    if (c) {
      setActive(c);
      if (row) row.hidden = false;
      const n = clamp(Math.round(Number(input?.value) || 25), 1, 180);
      if (input) { input.value = String(n); input.focus(); input.select?.(); }
      if (customVal) customVal.textContent = String(n);
      onChange(n);
    }
  });

  if (input) {
    input.addEventListener('input', () => {
      const rawVal = input.value.trim();
      if (!rawVal) return;
      const parsed = Math.round(Number(rawVal));
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 180) return;
      if (customBtn) setActive(customBtn);
      if (customVal) customVal.textContent = String(parsed);
      onChange(parsed);
    });
    input.addEventListener('change', () => {
      const n = clamp(Math.round(Number(input.value) || 25), 1, 180);
      input.value = String(n);
      if (customBtn) setActive(customBtn);
      if (customVal) customVal.textContent = String(n);
      onChange(n);
    });
  }
}

export const bookOptions = (books, selectedId, { none = '' } = {}) =>
  raw((none ? `<option value="">${esc(none)}</option>` : '') + books.map((b) => `<option value="${esc(b.id)}"${b.id === selectedId ? ' selected' : ''}>${esc(b.title)}${b.author ? ' — ' + esc(b.author) : ''}</option>`).join(''));

export function voicePlayerHTML({ id = '', durationSec = 0, audioMissing = false, compact = false } = {}) {
  if (audioMissing) {
    return html`<div class="notice mt-2">${raw(icon('info', 16))}<span>Audio recording isn’t on this device (restored from a .json backup).</span></div>`;
  }
  return html`<div class="voice-player${compact ? ' voice-player--compact' : ''}" data-vp-id="${id}">
    <button type="button" class="iconbtn voice-player__btn" data-vp-toggle aria-label="Play voice reflection" aria-pressed="false">
      ${raw(icon('play', 16))}${raw(icon('pause', 16))}
    </button>
    <input type="range" class="voice-player__seek" data-vp-seek min="0" max="1000" value="0" aria-label="Seek voice recording">
    <span class="num small muted voice-player__time" data-vp-time>0:00 / ${fmtClock(durationSec || 0)}</span>
  </div>`;
}
