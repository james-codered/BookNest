/* BookNest — reading engines (PDF.js, EPUB.js + JSZip), loaded on demand.

   Policy (decided with the user): load from a CDN the first time a PDF/EPUB is imported or opened,
   keep the files in the browser Cache API, and use that cached copy from then on, including offline.
   Nothing here runs on ordinary app launches. */

export const VERSIONS = { pdfjs: '6.2.108', jszip: '3.10.1', epubjs: '0.3.93' };
const CDN = 'https://cdn.jsdelivr.net/npm/';
const PDF_BASE = `${CDN}pdfjs-dist@${VERSIONS.pdfjs}/`;

export const URLS = {
  // Legacy build on purpose: it ships polyfills (e.g. Map.getOrInsertComputed) that many phones' browsers lack.
  // The library and the worker must come from the same build and version.
  pdf: PDF_BASE + 'legacy/build/pdf.min.mjs',
  pdfWorker: PDF_BASE + 'legacy/build/pdf.worker.min.mjs',
  cmaps: PDF_BASE + 'cmaps/',
  fonts: PDF_BASE + 'standard_fonts/',
  wasm: PDF_BASE + 'wasm/',
  jszip: `${CDN}jszip@${VERSIONS.jszip}/dist/jszip.min.js`,
  epub: `${CDN}epubjs@${VERSIONS.epubjs}/dist/epub.min.js`,
};
const CACHE = 'booknest-engines-v1';

export class EngineError extends Error {
  constructor(message, { offline = false, cause } = {}) { super(message); this.name = 'EngineError'; this.offline = offline; this.cause = cause; }
}

async function openCache() { try { return 'caches' in globalThis ? await caches.open(CACHE) : null; } catch { return null; } }

async function fetchText(url, what) {
  const cache = await openCache();
  if (cache) { const hit = await cache.match(url); if (hit) return hit.text(); }
  let res;
  try { res = await fetch(url, { mode: 'cors', credentials: 'omit' }); }
  catch (e) {
    throw new EngineError(`BookNest needs to download the ${what} once. Connect to the internet and try again. After that it works offline.`, { offline: true, cause: e });
  }
  if (!res.ok) throw new EngineError(`The ${what} could not be downloaded (server said ${res.status}). Try again in a moment.`, { cause: res.status });
  if (cache) { try { await cache.put(url, res.clone()); } catch { /* storage full: still usable this session */ } }
  return res.text();
}

const blobUrl = (text) => URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));

/* ---------- PDF.js ---------- */
let pdfPromise = null;
export function loadPdf() {
  if (pdfPromise) return pdfPromise;
  pdfPromise = (async () => {
    const [main, worker] = await Promise.all([fetchText(URLS.pdf, 'PDF reader'), fetchText(URLS.pdfWorker, 'PDF reader')]);
    try {
      const mod = await import(/* @vite-ignore */ blobUrl(main));
      const lib = mod && mod.getDocument ? mod : mod.default;
      if (!lib || typeof lib.getDocument !== 'function') throw new Error('PDF library did not initialise');
      lib.GlobalWorkerOptions.workerSrc = blobUrl(worker);
      return lib;
    } catch (e) { throw new EngineError('This browser could not start the PDF reader. Updating Chrome usually fixes it.', { cause: e }); }
  })();
  pdfPromise.catch(() => { pdfPromise = null; });
  return pdfPromise;
}

export function pdfDocOptions() {
  return { cMapUrl: URLS.cmaps, cMapPacked: true, standardFontDataUrl: URLS.fonts, wasmUrl: URLS.wasm, isEvalSupported: false };
}

/* ---------- EPUB.js (needs JSZip as a global) ---------- */
function runScript(text) {
  const s = document.createElement('script');
  s.text = text; document.head.appendChild(s); s.remove();
}
let epubPromise = null;
export function loadEpub() {
  if (epubPromise) return epubPromise;
  epubPromise = (async () => {
    if (!window.JSZip) runScript(await fetchText(URLS.jszip, 'EPUB reader'));
    if (!window.ePub) runScript(await fetchText(URLS.epub, 'EPUB reader'));
    if (typeof window.ePub !== 'function') throw new EngineError('The EPUB reader downloaded but did not start. Try reloading BookNest.');
    return window.ePub;
  })();
  epubPromise.catch(() => { epubPromise = null; });
  return epubPromise;
}

/* JSZip alone (used for full backups and restores). */
export async function loadJszip() {
  if (!window.JSZip) runScript(await fetchText(URLS.jszip, 'backup tool'));
  if (typeof window.JSZip !== 'function') throw new EngineError('The backup tool did not start. Try reloading BookNest.');
  return window.JSZip;
}

/* ---------- status / prefetch (Settings screen) ---------- */
export async function engineStatus() {
  const cache = await openCache();
  if (!cache) return { pdf: false, epub: false, supported: false };
  const has = async (u) => !!(await cache.match(u));
  const pdf = (await has(URLS.pdf)) && (await has(URLS.pdfWorker));
  const epub = (await has(URLS.epub)) && (await has(URLS.jszip));
  return { pdf, epub, supported: true };
}
export async function prefetchAll() {
  await loadPdf();
  await loadEpub();
}
export async function removeEngineCache() { try { await caches.delete(CACHE); } catch { /* ignore */ } }
