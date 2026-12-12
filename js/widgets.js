/* BookNest — small shared widgets. */
import { html, raw, esc } from './util.js';

export const MINUTE_CHOICES = [10, 15, 20, 25, 30];

/** Typographic duration picker: 10 · 15 · 20 · 25 · 30. Selected numeral is underlined. */
export function minutesPicker(selected, { name = 'minutes', label = 'Minutes' } = {}) {
  return html`<div class="minutes" role="radiogroup" aria-label="${label}" data-minutes="${name}">
    ${MINUTE_CHOICES.map((m) => html`<button type="button" role="radio" aria-checked="${m === selected}" data-min="${m}" class="${m === selected ? 'is-on' : ''}"><span class="num">${m}</span><small>min</small></button>`)}
  </div>`;
}
export function bindMinutes(root, onChange, name = 'minutes') {
  const wrap = root.querySelector(`[data-minutes="${name}"]`);
  if (!wrap) return;
  wrap.addEventListener('click', (e) => {
    const b = e.target.closest('[data-min]'); if (!b) return;
    wrap.querySelectorAll('[data-min]').forEach((x) => { const on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-checked', String(on)); });
    onChange(Number(b.dataset.min));
  });
}

export const bookOptions = (books, selectedId, { none = '' } = {}) =>
  raw((none ? `<option value="">${esc(none)}</option>` : '') + books.map((b) => `<option value="${esc(b.id)}"${b.id === selectedId ? ' selected' : ''}>${esc(b.title)}${b.author ? ' — ' + esc(b.author) : ''}</option>`).join(''));
