/* BookNest — premium first-run introduction. Keeps all reader data untouched. */
import { html, raw, esc, $ } from '../util.js';
import { icon, logoMark } from '../icons.js';
import { getSettings, setSettings } from '../settings.js';
import { minutesPicker, bindMinutes } from '../widgets.js';

const TOUR_VERSION = 2;
const INTRO = [
  { eyebrow: 'A reading space of your own', title: 'Your books. Your space. Your pace.', body: 'Bring your reading together in one calm, organised place.', visual: 'library', visualLabel: 'A library that feels like yours' },
  { eyebrow: 'Make time for what matters', title: 'Small sessions. Real progress.', body: 'Set a reading goal, build a steady rhythm and pick up right where you stopped.', visual: 'progress', visualLabel: 'Make every reading session count' },
  { eyebrow: 'Take more from every page', title: 'Read it. Understand it. Remember it.', body: 'Reflect with notes and journal, revisit what you learn, and explore your books with AI.', visual: 'learn', visualLabel: 'Turn reading into understanding' },
];

function titleMarkup(value) {
  return value.split(/\s+/).map((word, i) => \`<span class="onboard__word" style="--word-index:\${i}">\${esc(word)}</span>\`).join(' ');
}

function visualMarkup(kind) {
  if (kind === 'library') return \`
    <div class="onboard__visual onboard__visual--library" aria-hidden="true">
      <div class="onboard__visual-head"><span>YOUR LIBRARY</span><span class="onboard__visual-mark">✳</span></div>
      <div class="onboard__shelf">
        <div class="onboard__book onboard__book--one"><span>PDF</span><b>Your next<br>great read</b></div>
        <div class="onboard__book onboard__book--two"><span>EPUB</span><b>Ideas worth<br>keeping</b></div>
        <div class="onboard__book onboard__book--three"><span>BOOK</span><b>One page<br>at a time</b></div>
      </div>
      <div class="onboard__visual-foot"><span>READ AT YOUR OWN PACE</span><span>01 / 03</span></div>
    </div>\`;
  if (kind === 'progress') return \`
    <div class="onboard__visual onboard__visual--progress" aria-hidden="true">
      <div class="onboard__visual-head"><span>YOUR READING RHYTHM</span><span class="onboard__visual-mark">↗</span></div>
      <div class="onboard__progress-number"><strong>20</strong><span>MINUTES<br>A DAY</span></div>
      <div class="onboard__progress-line"><i></i></div>
      <div class="onboard__week"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div>
      <div class="onboard__visual-foot"><span>CONSISTENCY OVER PERFECTION</span><span>02 / 03</span></div>
    </div>\`;
  return \`
    <div class="onboard__visual onboard__visual--learn" aria-hidden="true">
      <div class="onboard__visual-head"><span>YOUR LEARNING SPACE</span><span class="onboard__visual-mark">✧</span></div>
      <div class="onboard__learn-quote">“The more you <em>understand,</em><br>the more you remember.”</div>
      <div class="onboard__tools"><span>\${icon('lightbulb',18)} Understand</span><span>\${icon('journal',18)} Journal</span><span>\${icon('refresh-cw',18)} Recall</span></div>
      <div class="onboard__visual-foot"><span>LEARN BEYOND THE PAGE</span><span>03 / 03</span></div>
    </div>\`;
}

export function run() {
  return new Promise((resolve) => {
    $('#boot')?.remove();
    let minutes = getSettings().dailyMinutes || 20;
    let step = 0;
    const el = document.createElement('section');
    el.className = 'onboard onboard--premium';
    el.setAttribute('aria-label', 'Welcome to BookNest');
    document.body.appendChild(el);

    const finish = () => {
      const name = el.querySelector('[name="name"]')?.value.trim().slice(0, 40) || '';
      setSettings({ name, dailyMinutes: minutes, lastTimerMinutes: minutes, onboarded: true, welcomeTourVersion: TOUR_VERSION });
      el.remove();
      resolve();
    };

    const render = () => {
      if (step < INTRO.length) {
        const item = INTRO[step];
        el.innerHTML = html\`<div class="onboard__inner onboard__inner--tour">
          <header class="onboard__top">
            <div class="onboard__brand">\${raw(logoMark(25))}<span class="serif">BookNest</span></div>
            <button class="onboard__skip" type="button" data-action="skip">Skip intro</button>
          </header>
          <div class="onboard__copy" aria-live="polite">
            <p class="onboard__eyebrow"><span></span>\${item.eyebrow}</p>
            <h1 class="onboard__title">\${raw(titleMarkup(item.title))}</h1>
            <p class="onboard__lead">\${item.body}</p>
          </div>
          \${raw(visualMarkup(item.visual))}
          <p class="onboard__visual-caption">\${item.visualLabel}</p>
          <footer class="onboard__footer">
            <div class="onboard__progress" aria-label="Introduction page \${step + 1} of \${INTRO.length}">
              <span class="onboard__progress-count">0\${step + 1}</span>
              <div class="onboard__dots">\${raw(INTRO.map((_, i) => \`<span class="onboard__dot \${i === step ? 'is-active' : ''}"></span>\`).join(''))}</div>
              <span class="onboard__progress-count">03</span>
            </div>
            <div class="onboard__actions">
              \${raw(step > 0 ? '<button class="onboard__back" type="button" data-action="back">Back</button>' : '<span class="onboard__back-spacer"></span>')}
              <button class="onboard__next" type="button" data-action="next">\${step === INTRO.length - 1 ? 'Get started' : 'Continue'} \${raw(icon('arrow-right',18))}</button>
            </div>
          </footer>
        </div>\`.s;
      } else {
        el.innerHTML = html\`<div class="onboard__inner onboard__inner--setup">
          <header class="onboard__top">
            <div class="onboard__brand">\${raw(logoMark(25))}<span class="serif">BookNest</span></div>
            <button class="onboard__skip" type="button" data-action="back">\${raw(icon('arrow-left',15))} Back</button>
          </header>
          <div class="onboard__setup-mark">\${raw(logoMark(38))}</div>
          <p class="onboard__eyebrow"><span></span> MAKE IT YOURS</p>
          <h1 class="onboard__title"><span class="onboard__word">Your</span> <span class="onboard__word">next</span> <span class="onboard__word">chapter</span> <span class="onboard__word">starts</span> <span class="onboard__word">here.</span></h1>
          <p class="onboard__lead">A couple of small choices will help BookNest feel more like your space.</p>
          <form class="onboard__form" novalidate>
            <label class="field"><span class="field__label">What should we call you? <span class="faint">(optional)</span></span>
              <input class="input" name="name" autocomplete="given-name" maxlength="40" placeholder="Your first name"></label>
            <div class="field"><span class="field__label">A daily reading goal that feels easy to keep</span>
              \${raw(minutesPicker(minutes))}</div>
            <button class="onboard__next onboard__next--wide" type="submit">Enter BookNest \${raw(icon('arrow-right',18))}</button>
          </form>
        </div>\`.s;
        bindMinutes(el, (m) => { minutes = m; });
      }
    };

    el.addEventListener('click', (e) => {
      const action = e.target.closest('[data-action]')?.dataset.action;
      if (action === 'skip') { step = INTRO.length; render(); }
      if (action === 'next') { step = Math.min(step + 1, INTRO.length); render(); }
      if (action === 'back') { step = Math.max(step - 1, 0); render(); }
    });
    el.addEventListener('submit', (e) => {
      if (!e.target.matches('.onboard__form')) return;
      e.preventDefault();
      finish();
    });
    render();
  });
}
