/* BookNest — PDF reading engine (PDF.js).

   Memory/performance: only ONE page is ever rendered (a canvas, replaced on each page change).
   The previous page stays visible until the next one is ready, so turning pages never flashes blank.
   Canvas pixel count is capped so zooming can't exhaust memory on a phone. */

import { loadPdf, pdfDocOptions } from './engines.js';
import { clamp, debounce } from './util.js';

const PAD = 8;            // css px around the page at fit width
const MAX_PIXELS = 13e6;  // cap on canvas area
const MIN_ZOOM = 1, MAX_ZOOM = 4;

export class PdfReader {
  constructor(stage, cb = {}) {
    this.stage = stage; this.cb = cb;
    this.zoom = 1; this.page = 1; this.total = 0;
    this.token = 0; this.task = null; this.doc = null; this.destroyed = false;
    stage.innerHTML = '<div class="pdf__scroll" tabindex="-1"><div class="pdf__sizer" aria-live="off"></div></div>';
    this.scroll = stage.querySelector('.pdf__scroll');
    this.sizer = stage.querySelector('.pdf__sizer');
    this._pointers = new Map(); this._start = null; this._pinch = null;
    this._bind();
  }

  async open(buffer, { page = 1, zoom = 1 } = {}) {
    const lib = await loadPdf();
    try {
      this.doc = await lib.getDocument({ data: new Uint8Array(buffer), ...pdfDocOptions() }).promise;
    } catch (e) {
      const err = new Error(e && e.name === 'PasswordException' ? 'This PDF is password-protected.' : 'This PDF could not be opened. It may be damaged.');
      err.cause = e; throw err;
    }
    this.total = this.doc.numPages;
    this.zoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    this.page = clamp(Math.round(page) || 1, 1, this.total);
    this._applyTouchAction();
    await this.render();
    this.cb.onReady && this.cb.onReady({ total: this.total });
  }

  get progress() { return this.total <= 1 ? (this.total === 1 ? 1 : 0) : (this.page - 1) / (this.total - 1); }
  getPosition() { return { position: { type: 'pdf', page: this.page }, progress: this.page / Math.max(1, this.total), label: `Page ${this.page} of ${this.total}`, atEnd: this.page === this.total }; }

  async goTo(n) {
    const p = clamp(Math.round(n) || 1, 1, this.total);
    if (p === this.page && this.sizer.firstChild) return;
    this.page = p;
    this._emit();
    this.scroll.scrollTop = 0;
    await this.render();
  }
  next() { return this.page < this.total ? this.goTo(this.page + 1) : Promise.resolve(); }
  prev() { return this.page > 1 ? this.goTo(this.page - 1) : Promise.resolve(); }
  _emit() { this.cb.onRelocate && this.cb.onRelocate(this.getPosition()); }

  /* ---------- temporary local text-extraction diagnostic ---------- */
  async getPageText(pageNumber = this.page) {
    if (!this.doc || this.destroyed) throw new Error('The PDF is not open.');
    const pageNo = clamp(Math.round(pageNumber) || 1, 1, this.total);
    const pdfPage = await this.doc.getPage(pageNo);
    const content = await pdfPage.getTextContent();
    const text = (content.items || []).map((item) => item.str || '').join(' ').replace(/\s+/g, ' ').trim();
    try { pdfPage.cleanup(); } catch { /* ignore */ }
    return { page: pageNo, text, itemCount: (content.items || []).length };
  }

  /* ---------- rendering ---------- */
  async render() {
    if (!this.doc || this.destroyed) return;
    const token = ++this.token;
    if (this.task) { try { this.task.cancel(); } catch { /* ignore */ } this.task = null; }
    let pdfPage;
    try { pdfPage = await this.doc.getPage(this.page); } catch (e) { if (!this.destroyed) this.cb.onError && this.cb.onError(e); return; }
    if (token !== this.token || this.destroyed) return;

    const availW = Math.max(120, this.scroll.clientWidth - PAD * 2);
    const base = pdfPage.getViewport({ scale: 1 });
    const cssScale = (availW / base.width) * this.zoom;
    const cssVp = pdfPage.getViewport({ scale: cssScale });
    let dpr = Math.min(window.devicePixelRatio || 1, 3);
    const px = cssVp.width * cssVp.height * dpr * dpr;
    if (px > MAX_PIXELS) dpr *= Math.sqrt(MAX_PIXELS / px);
    const vp = pdfPage.getViewport({ scale: cssScale * dpr });

    const canvas = document.createElement('canvas');
    canvas.className = 'pdf__canvas';
    canvas.width = Math.max(1, Math.floor(vp.width)); canvas.height = Math.max(1, Math.floor(vp.height));
    canvas.style.width = Math.round(cssVp.width) + 'px'; canvas.style.height = Math.round(cssVp.height) + 'px';
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);

    try {
      this.task = pdfPage.render({ canvas, canvasContext: ctx, viewport: vp });
      await this.task.promise;
    } catch (e) {
      if (e && e.name === 'RenderingCancelledException') return;
      if (!this.destroyed) this.cb.onError && this.cb.onError(e);
      return;
    }
    if (token !== this.token || this.destroyed) return;
    this.task = null;
    this.sizer.style.width = canvas.style.width; this.sizer.style.height = canvas.style.height;
    this.sizer.replaceChildren(canvas);
    try { pdfPage.cleanup(); } catch { /* ignore */ }
    this.cb.onRendered && this.cb.onRendered({ page: this.page });
  }

  /* ---------- zoom ---------- */
  async setZoom(z, anchor = null) {
    const nz = clamp(z, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(nz - this.zoom) < 0.01) { this._applyTouchAction(); return; }
    const sc = this.scroll;
    const oldZoom = this.zoom;
    const cx = sc.scrollWidth ? (sc.scrollLeft + sc.clientWidth / 2) / sc.scrollWidth : 0.5;
    const cy = sc.scrollHeight ? (sc.scrollTop + sc.clientHeight / 2) / sc.scrollHeight : 0.5;
    this.zoom = nz;
    this._applyTouchAction();
    await this.render();
    if (anchor) {
      const ratio = nz / oldZoom;
      const rect = sc.getBoundingClientRect();
      const localX = anchor.clientX - rect.left;
      const localY = anchor.clientY - rect.top;
      sc.scrollLeft = this.sizer.offsetLeft + anchor.x * ratio - localX;
      sc.scrollTop = this.sizer.offsetTop + anchor.y * ratio - localY;
    } else {
      sc.scrollLeft = cx * sc.scrollWidth - sc.clientWidth / 2;
      sc.scrollTop = cy * sc.scrollHeight - sc.clientHeight / 2;
    }
    this.cb.onZoom && this.cb.onZoom(this.zoom);
  }
  zoomIn() { return this.setZoom(Math.round((this.zoom + 0.25) * 4) / 4); }
  zoomOut() { return this.setZoom(Math.round((this.zoom - 0.25) * 4) / 4); }
  fit() { return this.setZoom(1); }
  _applyTouchAction() { this.scroll.style.touchAction = this.zoom > 1.02 ? 'pan-x pan-y' : 'pan-y'; }

  /* ---------- outline ---------- */
  async getOutline() {
    if (!this.doc) return [];
    let o = null; try { o = await this.doc.getOutline(); } catch { /* none */ }
    const out = [];
    const walk = (items, depth) => (items || []).forEach((it) => { out.push({ title: (it.title || '').trim() || 'Untitled', dest: it.dest, depth }); walk(it.items, depth + 1); });
    walk(o, 0);
    return out;
  }
  async goToDest(dest) {
    try {
      let d = dest;
      if (typeof d === 'string') d = await this.doc.getDestination(d);
      if (!Array.isArray(d)) return false;
      const ref = d[0];
      const idx = typeof ref === 'object' && ref !== null ? await this.doc.getPageIndex(ref) : Number(ref);
      await this.goTo(idx + 1);
      return true;
    } catch { return false; }
  }

  /* ---------- gestures: tap zones, swipe, pinch ---------- */
  _bind() {
    const sc = this.scroll;
    this._onDown = (e) => {
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this._pointers.size === 1) this._start = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false };
      else if (this._pointers.size === 2) this._beginPinch();
    };
    this._onMove = (e) => {
      if (!this._pointers.has(e.pointerId)) return;
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this._pinch) { this._updatePinch(); return; }
      if (this._start && Math.hypot(e.clientX - this._start.x, e.clientY - this._start.y) > 10) this._start.moved = true;
    };
    this._onUp = (e) => {
      const had = this._pointers.has(e.pointerId);
      this._pointers.delete(e.pointerId);
      if (!had) return;
      if (this._pinch) { if (this._pointers.size < 2) this._endPinch(); return; }
      const s = this._start; this._start = null;
      if (!s || e.type === 'pointercancel') return;
      const dx = e.clientX - s.x, dy = e.clientY - s.y, dt = Date.now() - s.t;
      if (!s.moved && dt < 450) {
        const r = this.stage.getBoundingClientRect();
        const rel = (e.clientX - r.left) / r.width;
        this.cb.onTap && this.cb.onTap(rel < 0.28 ? 'prev' : rel > 0.72 ? 'next' : 'center', this.zoom > 1.02);
      } else if (this.zoom <= 1.02 && Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.6 && dt < 800) {
        this.cb.onSwipe && this.cb.onSwipe(dx < 0 ? 'next' : 'prev');
      }
    };
    sc.addEventListener('pointerdown', this._onDown);
    sc.addEventListener('pointermove', this._onMove);
    sc.addEventListener('pointerup', this._onUp);
    sc.addEventListener('pointercancel', this._onUp);
    this._ro = new ResizeObserver(debounce(() => { if (!this.destroyed && this.doc) this.render(); }, 180));
    this._ro.observe(this.stage);
  }
  _dist() { const [a, b] = [...this._pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; }
  _beginPinch() {
    this._start = null;
    const points = [...this._pointers.values()];
    const midX = (points[0].x + points[1].x) / 2;
    const midY = (points[0].y + points[1].y) / 2;
    const rect = this.sizer.getBoundingClientRect();
    this._pinch = {
      d0: this._dist(), z0: this.zoom, ratio: 1,
      startMidX: midX, startMidY: midY, midX, midY,
      anchorX: midX - rect.left, anchorY: midY - rect.top,
    };
  }
  _updatePinch() {
    const p = this._pinch;
    const points = [...this._pointers.values()];
    const midX = (points[0].x + points[1].x) / 2;
    const midY = (points[0].y + points[1].y) / 2;
    p.midX = midX; p.midY = midY;
    p.ratio = clamp(this._dist() / p.d0, MIN_ZOOM / p.z0, MAX_ZOOM / p.z0);
    const dx = midX - p.startMidX, dy = midY - p.startMidY;
    this.sizer.style.transformOrigin = `${p.anchorX}px ${p.anchorY}px`;
    this.sizer.style.transform = `translate(${dx}px, ${dy}px) scale(${p.ratio})`;
  }
  _endPinch() {
    const p = this._pinch; this._pinch = null; this._start = null;
    this.sizer.style.transform = '';
    this.setZoom(p.z0 * p.ratio, {
      x: p.anchorX, y: p.anchorY, clientX: p.midX, clientY: p.midY,
    });
  }

  destroy() {
    this.destroyed = true;
    if (this.task) { try { this.task.cancel(); } catch { /* ignore */ } }
    try { this._ro && this._ro.disconnect(); } catch { /* ignore */ }
    const sc = this.scroll;
    sc.removeEventListener('pointerdown', this._onDown); sc.removeEventListener('pointermove', this._onMove);
    sc.removeEventListener('pointerup', this._onUp); sc.removeEventListener('pointercancel', this._onUp);
    if (this.doc) { try { this.doc.loadingTask.destroy(); } catch { /* ignore */ } this.doc = null; }
    this.stage.innerHTML = '';
  }
}
