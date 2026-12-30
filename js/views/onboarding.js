/* First-run product introduction and reading setup. All preferences remain local. */
import { html, raw, $ } from '../util.js';
import { icon, logoMark } from '../icons.js';
import { getSettings, setSettings } from '../settings.js';
import { minutesPicker, bindMinutes } from '../widgets.js';

const INTRO = [
  {
    eyebrow: 'A reading space of your own',
    title: 'Make room for the books that move you.',
    body: 'BookNest brings your reading, learning and progress together in one calm place.',
    art: 'book-open',
    points: [
      ['Read your way', 'Bring in PDF and EPUB books and keep your reading shelf organised.'],
      ['Pick up where you left off', 'Your place and progress stay saved on this device.'],
    ],
  },
  {
    eyebrow: 'Build a steady rhythm',
    title: 'Small reading sessions add up.',
    body: 'Turn good intentions into a routine you can actually keep.',
    art: 'plan',
    points: [
      ['Make a reading plan', 'Set a daily goal and plan time for the books that matter.'],
      ['See your progress', 'Use your reading history and insights to stay encouraged.'],
    ],
  },
  {
    eyebrow: 'Learn beyond the page',
    title: 'Keep the ideas that matter.',
    body: 'BookNest gives you tools to reflect on what you read and make it useful.',
    art: 'lightbulb',
    points: [
      ['Write and remember', 'Save notes, journal entries and recall what you have learned.'],
      ['Explore with AI', 'Ask questions about your books and use learning tools when you need help.'],
    ],
  },
];

export function run() {
  return new Promise((resolve) => {
    $('#boot')?.remove();
    let minutes = getSettings().dailyMinutes || 20;
    let step = 0;
    const el = document.createElement('section');
    el.className = 'onboard';
    el.setAttribute('aria-label', 'Welcome to BookNest');
    document.body.appendChild(el);

    const finish = () => {
      const name = el.querySelector('[name="name"]')?.value.trim().slice(0, 40) || '';
      setSettings({ name, dailyMinutes: minutes, lastTimerMinutes: minutes, onboarded: true, welcomeTourVersion: 1 });
      el.remove();
      resolve();
    };

    const render = () => {
      if (step < INTRO.length) {
        const item = INTRO[step];
        el.innerHTML = html`<div class="onboard__inner onboard__inner--tour">
          <div class="onboard__top">
            <div class="onboard__brand">${raw(logoMark(28))}<span class="serif">BookNest</span></div>
            <button class="textbtn" type="button" data-action="skip">Skip intro</button>
          </div>
          <div class="onboard__art" aria-hidden="true">${raw(icon(item.art, 42))}</div>
          <p class="kicker">${item.eyebrow}</p>
          <h1 class="display onboard__title">${item.title}</h1>
          <p class="muted onboard__lead">${item.body}</p>
          <div class="onboard__features">
            ${raw(item.points.map(([title, body], i) => `<div class="onboard__feature"><span class="onboard__feature-num">0${i + 1}</span><div><strong>${title}</strong><p>${body}</p></div></div>`).join(''))}
          </div>
          <div class="onboard__footer">
            <div class="onboard__dots" aria-label="Introduction page ${step + 1} of ${INTRO.length}">
              ${INTRO.map((_, i) => `<span class="onboard__dot ${i === step ? 'is-active' : ''}"></span>`).join('')}
            </div>
            <button class="btn btn--primary btn--lg btn--block" type="button" data-action="next">${step === INTRO.length - 1 ? 'Set up BookNest' : 'Continue'} ${raw(icon('arrow-right', 18))}</button>
          </div>
        </div>`.s;
      } else {
        el.innerHTML = html`<div class="onboard__inner">
          <div class="onboard__top">
            <div class="onboard__brand">${raw(logoMark(28))}<span class="serif">BookNest</span></div>
            <button class="textbtn" type="button" data-action="back">${raw(icon('arrow-left', 16))} Back</button>
          </div>
          <p class="kicker">Make it yours</p>
          <h1 class="display onboard__title">Let's make reading a little easier to keep.</h1>
          <p class="muted onboard__lead">You can change these choices any time in your profile.</p>
          <form class="onboard__form" novalidate>
            <label class="field"><span class="field__label">What should we call you? <span class="faint">(optional)</span></span>
              <input class="input" name="name" autocomplete="given-name" maxlength="40" placeholder="Your first name"></label>
            <div class="field"><span class="field__label">A daily reading goal that feels easy to keep</span>
              ${raw(minutesPicker(minutes))}</div>
            <button class="btn btn--primary btn--lg btn--block" type="submit">Begin reading ${raw(icon('arrow-right', 18))}</button>
          </form>
        </div>`.s;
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
