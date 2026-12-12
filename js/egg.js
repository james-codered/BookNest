/* The hidden door: tap the BookNest logo seven times (each tap within 1.2 s of the last). */
export function logoEgg(el, { onOpen } = {}) {
  let n = 0, last = 0;
  el.addEventListener('click', () => {
    const now = Date.now();
    n = now - last < 1200 ? n + 1 : 1;
    last = now;
    if (n >= 4 && n < 7) { el.classList.remove('egg-pulse'); void el.offsetWidth; el.classList.add('egg-pulse'); }
    if (n >= 7) { n = 0; (onOpen || (() => { location.hash = '#/mind'; }))(); }
  });
}
