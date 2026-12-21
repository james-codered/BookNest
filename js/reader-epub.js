/* BookNest — EPUB reading engine (EPUB.js 0.3.x).

   Written against the documented EPUB.js API. Anything that could differ between versions is wrapped
   so a failure degrades (e.g. chapter-based progress instead of exact %) instead of breaking reading.
   Position is the EPUB CFI of the first visible text, which survives font-size changes. */

import { loadEpub } from './engines.js';
import { clamp } from './util.js';

export const HL_COLORS = { ochre: '#D8B261', sage: '#8CA691', clay: '#C27B62', slate: '#7E96AC' };
const THEMES = {
  paper: { bg: '#F8F5EE', fg: '#1D1B18', link: '#8B6C37' },
  sepia: { bg: '#EFE5CF', fg: '#362C20', link: '#825E2E' },
  night: { bg: '#0E0E10', fg: '#D8D3C8', link: '#C9A96E' },
};
const FONTS = {
  serif: '"Newsreader","Iowan Old Style","Charter","Noto Serif",Georgia,serif',
  sans: '"Instrument Sans",system-ui,-apple-system,"Roboto","Segoe UI",sans-serif',
};
const MARGINS = { narrow: 6, normal: 22, wide: 44 };
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400..700&family=Newsreader:ital,opsz,wght@0,6..72,300..700;1,6..72,300..700&display=swap';

export class EpubReader {
  constructor(stage, cb = {}) {
    this.stage = stage; this.cb = cb;
    this.prefs = { theme: 'paper', font: 'serif', size: 100, lineHeight: 1.6, margin: 'normal' };
    this.locationsReady = false; this.destroyed = false;
    this.toc = []; this.selection = null; this.current = null; this._contents = null;
    stage.innerHTML = '<div class="epub__host"></div>';
    this.host = stage.firstElementChild;
  }

  async open(buffer, { cfi = null, prefs = {}, highlights = [], locations = null } = {}) {
    const ePub = await loadEpub();
    this.ePub = ePub;
    this.prefs = { ...this.prefs, ...prefs };
    this._applyHostPadding();
    this.book = ePub(buffer);
    await this.book.ready;
    try { this.toc = this._flattenToc((await this.book.loaded.navigation).toc || []); } catch { this.toc = []; }

    this.rendition = this.book.renderTo(this.host, { width: '100%', height: '100%', flow: 'paginated', spread: 'none', allowScriptedContent: false });
    this.rendition.hooks.content.register((contents) => this._onContent(contents));
    this.rendition.on('relocated', (loc) => this._onRelocated(loc));
    this.rendition.on('selected', (cfiRange, contents) => this._onSelected(cfiRange, contents));
    highlights.forEach((h) => this.addHighlight(h));

    try { await this.rendition.display(cfi || undefined); }
    catch (e) {
      // A saved location that no longer resolves must never lock the reader out: fall back to the start.
      if (cfi) { await this.rendition.display(); } else throw e;
    }
    this._prepareLocations(locations);
  }

  _flattenToc(items, depth = 0, out = []) {
    for (const it of items) { out.push({ label: String(it.label || '').trim() || 'Untitled', href: it.href, depth }); if (it.subitems && it.subitems.length) this._flattenToc(it.subitems, depth + 1, out); }
    return out;
  }

  /* ---------- location → progress ---------- */
  async _prepareLocations(cached) {
    try {
      if (cached) this.book.locations.load(cached);
      else {
        await this.book.locations.generate(1200);
        if (this.destroyed) return;
        try { this.cb.onLocations && this.cb.onLocations(this.book.locations.save()); } catch { /* ignore */ }
      }
      this.locationsReady = true;
      if (this.current) this._onRelocated(this.current); // refresh % now that it's exact
    } catch (e) { console.warn('[epub] locations unavailable, using chapter-based progress', e); }
  }

  _percent(loc) {
    if (loc.atEnd) return 1;
    try {
      if (this.locationsReady) {
        const p = this.book.locations.percentageFromCfi(loc.start.cfi);
        if (typeof p === 'number' && !Number.isNaN(p)) return clamp(p, 0, 1);
      }
    } catch { /* fall through */ }
    const len = (this.book.spine && (this.book.spine.length || (this.book.spine.items && this.book.spine.items.length))) || 1;
    const d = loc.start.displayed;
    const intra = d && d.total ? (d.page - 1) / d.total : 0;
    return clamp(((loc.start.index || 0) + intra) / len, 0, 1);
  }

  _chapterLabel(href) {
    try {
      const item = this.book.navigation && this.book.navigation.get(href);
      if (item && item.label) return String(item.label).trim();
    } catch { /* ignore */ }
    const clean = String(href || '').split('#')[0];
    const hit = this.toc.find((t) => String(t.href || '').split('#')[0] === clean);
    return hit ? hit.label : '';
  }

  _onRelocated(loc) {
    if (this.destroyed || !loc || !loc.start) return;
    this.current = loc;
    const progress = this._percent(loc);
    const chapter = this._chapterLabel(loc.start.href);
    this.cb.onRelocate && this.cb.onRelocate({
      position: { type: 'epub', cfi: loc.start.cfi }, progress, label: `${Math.round(progress * 100)}%`, chapter,
      atEnd: !!loc.atEnd, endCfi: loc.end && loc.end.cfi, startCfi: loc.start.cfi, exact: this.locationsReady,
    });
  }
  getPosition() { return this.current ? { position: { type: 'epub', cfi: this.current.start.cfi }, progress: this._percent(this.current) } : null; }

  /* ---------- navigation ---------- */
  next() { return this.rendition ? this.rendition.next() : Promise.resolve(); }
  prev() { return this.rendition ? this.rendition.prev() : Promise.resolve(); }
  async goToCfi(cfi) { try { await this.rendition.display(cfi); return true; } catch { return false; } }
  async goToHref(href) { try { await this.rendition.display(href); return true; } catch { return false; } }
  async goToPercent(p) {
    p = clamp(p, 0, 1);
    try {
      if (this.locationsReady) { const cfi = this.book.locations.cfiFromPercentage(p); if (cfi) { await this.rendition.display(cfi); return; } }
      const items = (this.book.spine && (this.book.spine.spineItems || this.book.spine.items)) || [];
      if (items.length) { const it = items[Math.min(items.length - 1, Math.floor(p * items.length))]; await this.rendition.display(it.href || it.index); }
    } catch (e) { console.warn('[epub] seek failed', e); }
  }

  /* ---------- appearance ---------- */
  _css() {
    const p = this.prefs, t = THEMES[p.theme] || THEMES.paper;
    const fam = p.font === 'book' ? '' : `font-family:${FONTS[p.font] || FONTS.serif} !important;`;
    return `html,body{background:${t.bg} !important;color:${t.fg} !important;}
body{${fam}font-size:${p.size}% !important;line-height:${p.lineHeight} !important;-webkit-text-size-adjust:none;text-rendering:optimizeLegibility;hyphens:auto;-webkit-hyphens:auto;overflow-wrap:break-word;}
p,li,dd,dt,blockquote,td,th,div,span{color:${t.fg} !important;}
p,li,dd,dt,blockquote,td,th,div{font-size:1em !important;line-height:${p.lineHeight} !important;${fam}}
a,a *{color:${t.link} !important;}
img,svg,video{max-width:100% !important;height:auto !important;object-fit:contain;}
::selection{background:rgba(166,180,157,.55) !important;}`;
  }
  _inject(contents) {
    try {
      const doc = contents.document; if (!doc) return;
      let el = doc.getElementById('bn-style');
      if (!el) { el = doc.createElement('style'); el.id = 'bn-style'; (doc.head || doc.documentElement).appendChild(el); }
      el.textContent = this._css();
    } catch (e) { console.warn('[epub] style injection failed', e); }
  }
  _applyHostPadding() { this.stage.style.setProperty('--epub-pad', (MARGINS[this.prefs.margin] ?? MARGINS.normal) + 'px'); }

  async applyPrefs(next) {
    const marginChanged = next.margin && next.margin !== this.prefs.margin;
    this.prefs = { ...this.prefs, ...next };
    this._applyHostPadding();
    if (!this.rendition) return;
    try { this.rendition.getContents().forEach((c) => this._inject(c)); } catch { /* ignore */ }
    const cfi = this.current && this.current.start.cfi;
    try {
      if (marginChanged) this.rendition.resize(this.host.clientWidth, this.host.clientHeight);
      if (cfi) setTimeout(() => { if (!this.destroyed) this.rendition.display(cfi).catch(() => {}); }, 150); // re-anchor after reflow
    } catch { /* ignore */ }
  }

  /* ---------- per-chapter content hook: styling, taps, swipes, selection ---------- */
  _onContent(contents) {
    this._inject(contents);
    try { const doc = contents.document; const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = FONT_CSS; doc.head && doc.head.appendChild(link); } catch { /* fonts are optional */ }
    const doc = contents.document, win = contents.window;
    if (!doc || !win) return;
    let sx = 0, sy = 0, st = 0;
    doc.addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); }, { passive: true });
    doc.addEventListener('touchend', (e) => {
      const sel = win.getSelection && win.getSelection();
      if (sel && !sel.isCollapsed) return;
      const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.6 && Date.now() - st < 800) { this.cb.onSwipe && this.cb.onSwipe(dx < 0 ? 'next' : 'prev'); this._swiped = Date.now(); }
    }, { passive: true });
    doc.addEventListener('click', (e) => {
      if (this._swiped && Date.now() - this._swiped < 400) return;
      if (e.target && e.target.closest && e.target.closest('a[href]')) return;
      const sel = win.getSelection && win.getSelection();
      if (sel && !sel.isCollapsed) return;
      const rel = e.clientX / (win.innerWidth || 1);
      this.cb.onTap && this.cb.onTap(rel < 0.28 ? 'prev' : rel > 0.72 ? 'next' : 'center');
    });
    doc.addEventListener('keydown', (e) => { if (this.cb.onKey) this.cb.onKey(e); });
    doc.addEventListener('selectionchange', () => {
      const sel = win.getSelection && win.getSelection();
      if (!sel || sel.isCollapsed) { if (this.selection) { this.selection = null; this.cb.onSelect && this.cb.onSelect(null); } }
    });
    this._contents = contents;
  }

  /* ---------- selection & highlights ---------- */
  _onSelected(cfiRange, contents) {
    let text = '';
    try { const r = this.rendition.getRange ? this.rendition.getRange(cfiRange) : contents.range(cfiRange); text = r ? r.toString() : ''; } catch { /* ignore */ }
    if (!text) { try { text = contents.window.getSelection().toString(); } catch { /* ignore */ } }
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) return;
    this._contents = contents;
    this.selection = { cfiRange, text };
    this.cb.onSelect && this.cb.onSelect(this.selection);
  }
  clearSelection() {
    this.selection = null;
    try { this._contents && this._contents.window.getSelection().removeAllRanges(); } catch { /* ignore */ }
    this.cb.onSelect && this.cb.onSelect(null);
  }
  addHighlight(h) {
    try {
      this.rendition.annotations.highlight(h.cfiRange, { id: h.id }, () => this.cb.onHighlightClick && this.cb.onHighlightClick(h.id), 'bn-hl', { fill: HL_COLORS[h.color] || HL_COLORS.ochre, 'fill-opacity': '0.38' });
    } catch (e) { console.warn('[epub] could not draw highlight', e); }
  }
  removeHighlight(h) { try { this.rendition.annotations.remove(h.cfiRange, 'highlight'); } catch { /* ignore */ } }

  /* ---------- bookmarks ---------- */
  /** Returns the id of a bookmark that sits on the currently visible page(s), or null. */
  bookmarkOnPage(bookmarks) {
    if (!this.current) return null;
    const a = this.current.start.cfi, b = (this.current.end && this.current.end.cfi) || a;
    try {
      const cmp = new this.ePub.CFI();
      const hit = bookmarks.find((m) => m.cfi && cmp.compare(a, m.cfi) <= 0 && cmp.compare(m.cfi, b) <= 0);
      return hit ? hit.id : null;
    } catch { const hit = bookmarks.find((m) => m.cfi === a); return hit ? hit.id : null; }
  }

  /** Extract visible chapter text cleanly for Ask Your Book (never mutates the DOM). */
  getCurrentChapterText(maxChars = 6000) {
    try {
      const doc = this._contents?.document;
      const body = doc?.body;
      if (!body) return '';
      const raw = (body.innerText || body.textContent || '').replace(/\s+/g, ' ').trim();
      return raw.slice(0, maxChars);
    } catch {
      return '';
    }
  }

  destroy() {
    this.destroyed = true;
    try { this.rendition && this.rendition.destroy(); } catch { /* ignore */ }
    try { this.book && this.book.destroy(); } catch { /* ignore */ }
    this.stage.innerHTML = '';
  }
}
