/* BookNest — validating and reading metadata from PDF / EPUB files before they are stored. */

import { cleanFileName, resizeImage } from './util.js';
import { loadPdf, loadEpub, pdfDocOptions, EngineError } from './engines.js';

export class ImportError extends Error {
  constructor(message, { code = 'invalid', cause } = {}) { super(message); this.name = 'ImportError'; this.code = code; this.cause = cause; }
}

const MAX_RECOMMENDED = 250 * 1024 * 1024;

export function detectFormat(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return 'pdf';
  if (name.endsWith('.epub') || file.type === 'application/epub+zip') return 'epub';
  return null;
}

function sniff(buffer, format) {
  const head = new Uint8Array(buffer, 0, Math.min(1024, buffer.byteLength));
  if (format === 'pdf') {
    const text = new TextDecoder('latin1').decode(head);
    return text.includes('%PDF-');
  }
  return head[0] === 0x50 && head[1] === 0x4b && (head[2] === 3 || head[2] === 5); // "PK" zip signature
}

const withTimeout = (p, ms, message) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new ImportError(message, { code: 'timeout' })), ms);
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

function usefulTitle(t, fileName) {
  const s = String(t || '').trim();
  if (s.length < 2 || /^(untitled|microsoft word|document\d*|slide \d+)/i.test(s) || /\.(docx?|pdf|indd|tex)$/i.test(s)) return cleanFileName(fileName);
  return s;
}

/** Validate a user-selected file and extract what we can. Throws ImportError / EngineError with friendly text. */
export async function inspectFile(file) {
  const format = detectFormat(file);
  if (!format) {
    const ext = (file.name.match(/\.([a-z0-9]+)$/i) || [])[1];
    throw new ImportError(`BookNest reads PDF and EPUB files${ext ? `, and “.${ext}” isn’t one of them` : ''}. If you have a Word document, save or export it as a PDF first.`, { code: 'type' });
  }
  if (!file.size) throw new ImportError('That file is empty (0 bytes). It may not have finished downloading.', { code: 'empty' });

  let buffer;
  try { buffer = await file.arrayBuffer(); }
  catch (e) { throw new ImportError('BookNest couldn’t read that file from your device. Try copying it to your Downloads folder and choosing it again.', { code: 'read', cause: e }); }

  if (!sniff(buffer, format)) {
    throw new ImportError(format === 'pdf'
      ? 'This file has a .pdf name but isn’t a real PDF. It may be a web page or a damaged download. Try downloading it again.'
      : 'This file has an .epub name but isn’t a valid EPUB package. It may be damaged or still downloading.', { code: 'signature' });
  }

  const info = { format, buffer, size: file.size, name: file.name, type: format === 'pdf' ? 'application/pdf' : 'application/epub+zip', title: cleanFileName(file.name), author: '', pages: null, cover: null, large: file.size > MAX_RECOMMENDED };

  if (format === 'pdf') {
    const lib = await loadPdf();
    let pdf;
    try { pdf = await withTimeout(lib.getDocument({ data: new Uint8Array(buffer.slice(0)), ...pdfDocOptions() }).promise, 40000, 'This PDF took too long to open. It may be damaged or very large.'); }
    catch (e) {
      if (e instanceof ImportError) throw e;
      const n = e && e.name;
      if (n === 'PasswordException') throw new ImportError('This PDF is password-protected. BookNest can’t open protected PDFs yet. Remove the password in another app and import it again.', { code: 'password', cause: e });
      if (n === 'InvalidPDFException' || n === 'FormatError') throw new ImportError('This PDF looks damaged and couldn’t be opened. Try downloading or exporting it again.', { code: 'damaged', cause: e });
      throw new ImportError('BookNest couldn’t open this PDF. ' + ((e && e.message) || ''), { code: 'failed', cause: e });
    }
    try {
      info.pages = pdf.numPages;
      const md = await pdf.getMetadata().catch(() => null);
      info.title = usefulTitle(md && md.info && md.info.Title, file.name);
      info.author = String((md && md.info && md.info.Author) || '').trim();
    } finally { try { await pdf.loadingTask.destroy(); } catch { /* ignore */ } }
    if (!info.pages) throw new ImportError('This PDF has no pages to read.', { code: 'empty' });
    return info;
  }

  // EPUB
  const ePub = await loadEpub();
  let book;
  try {
    book = ePub(buffer.slice(0));
    await withTimeout(book.ready, 30000, 'This EPUB took too long to open. It may be damaged.');
    const md = await withTimeout(book.loaded.metadata, 15000, 'This EPUB’s details could not be read.');
    info.title = usefulTitle(md && md.title, file.name);
    info.author = String((md && md.creator) || '').trim();
    try {
      const url = await withTimeout(Promise.resolve(book.coverUrl()), 8000, 'cover');
      if (url) { const blob = await (await fetch(url)).blob(); info.cover = await resizeImage(blob); }
    } catch { /* many EPUBs have no cover: fine */ }
  } catch (e) {
    if (e instanceof ImportError || e instanceof EngineError) throw e;
    throw new ImportError('BookNest couldn’t open this EPUB. It may be damaged, or protected by DRM (copy protection), which BookNest can’t read.', { code: 'damaged', cause: e });
  } finally { try { book && book.destroy(); } catch { /* ignore */ } }
  return info;
}

/** Render page 1 of a PDF to a JPEG blob (used only when the user asks for it as the cover). */
export async function pdfFirstPageCover(buffer) {
  const lib = await loadPdf();
  const pdf = await lib.getDocument({ data: new Uint8Array(buffer.slice(0)), ...pdfDocOptions() }).promise;
  try {
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 520 / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
    return await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.85));
  } finally { try { await pdf.loadingTask.destroy(); } catch { /* ignore */ } }
}
