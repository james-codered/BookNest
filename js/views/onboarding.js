/* First-run welcome. Two questions, both optional. Nothing is pre-filled with invented data. */
import { html, raw, $ } from '../util.js';
import { logoMark } from '../icons.js';
import { getSettings, setSettings } from '../settings.js';
import { minutesPicker, bindMinutes } from '../widgets.js';

export function run() {
  return new Promise((resolve) => {
    $('#boot')?.remove();
    let minutes = getSettings().dailyMinutes || 20;
    const el = document.createElement('section');
    el.className = 'onboard';
    el.setAttribute('aria-label', 'Welcome to BookNest');
    el.innerHTML = html`<div class="onboard__inner">
      <div class="onboard__brand">${raw(logoMark(28))}<span class="serif">BookNest</span></div>
      <p class="kicker">Welcome</p>
      <h1 class="display onboard__title">Every page brings you closer to who you want to become.</h1>
      <p class="muted onboard__lead">A quiet place to keep your books, your place in them, and what you learn from them. Everything stays on this device. There is no account.</p>
      <form class="onboard__form" novalidate>
        <label class="field"><span class="field__label">What should we call you? <span class="faint">(optional)</span></span>
          <input class="input" name="name" autocomplete="given-name" maxlength="40" placeholder="Your first name"></label>
        <div class="field"><span class="field__label">A daily reading goal that feels easy to keep</span>
          ${minutesPicker(minutes)}</div>
        <button class="btn btn--primary btn--lg btn--block" type="submit">Begin</button>
      </form></div>`.s;
    document.body.appendChild(el);
    bindMinutes(el, (m) => { minutes = m; });
    el.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = el.querySelector('[name="name"]').value.trim().slice(0, 40);
      setSettings({ name, dailyMinutes: minutes, lastTimerMinutes: minutes, onboarded: true });
      el.remove();
      resolve();
    });
  });
}
