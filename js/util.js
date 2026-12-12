/* BookNest — small utilities. No DOM state, safe to import anywhere (including tests). */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* ---------- Safe HTML templating ----------
   html`...${value}...` escapes every interpolated value unless it is wrapped by raw()
   or is itself the result of html``. User-supplied text can therefore never inject markup. */
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));
const part = (v) => {
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(part).join('');
  if (v === null || v === undefined || v === false) return '';
  return esc(v);
};
export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += part(vals[i]) + strings[i + 1];
  return new Raw(out);
}
/* Display only: lets “Long_File_Name” wrap after underscores. The stored title is never changed. */
export const softBreak = (s) => String(s ?? '').replace(/_/g, '_\u200B');
export function setHTML(el, r) { el.innerHTML = r instanceof Raw ? r.s : esc(r); return el; }

export function delegate(root, type, selector, handler, opts) {
  const fn = (e) => {
    const t = e.target instanceof Element ? e.target.closest(selector) : null;
    if (t && root.contains(t)) handler(e, t);
  };
  root.addEventListener(type, fn, opts);
  return () => root.removeEventListener(type, fn, opts);
}

/* ---------- ids, hashing, misc ---------- */
export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
export function hash(str) { // FNV-1a, 32-bit
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;

export function debounce(fn, ms) {
  let t = null, lastArgs = null;
  const d = (...args) => { lastArgs = args; clearTimeout(t); t = setTimeout(() => { t = null; const a = lastArgs; lastArgs = null; fn(...a); }, ms); };
  d.flush = () => { if (t) { clearTimeout(t); t = null; const a = lastArgs; lastArgs = null; fn(...a); } };
  d.cancel = () => { clearTimeout(t); t = null; lastArgs = null; };
  d.pending = () => t !== null;
  return d;
}

export function bytes(n) {
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}

/* ---------- dates (all local time, day keys are 'YYYY-MM-DD') ---------- */
const pad = (n) => String(n).padStart(2, '0');
export function dayKey(d = new Date()) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}
export function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(key, n) { const d = parseKey(key); d.setDate(d.getDate() + n); return dayKey(d); }
export function daysBetween(a, b) { return Math.round((parseKey(b) - parseKey(a)) / 86400000); }
export function startOfWeekKey(key, weekStartsOn = 1) { // Monday by default
  const d = parseKey(key); const diff = (d.getDay() - weekStartsOn + 7) % 7; d.setDate(d.getDate() - diff); return dayKey(d);
}

export function fmtClock(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}
export function fmtDur(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return s === 0 ? '0 min' : `${s} sec`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r === 0 ? `${h} h` : `${h} h ${pad(r)} min`;
}
export function fmtDate(ts, withYear) {
  const d = new Date(ts);
  const same = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(withYear ?? !same ? { year: 'numeric' } : {}) });
}
export function fmtKey(key, opts) { return parseKey(key).toLocaleDateString(undefined, opts || { day: 'numeric', month: 'short' }); }
export function fmtMonth(ts) { return new Date(ts).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); }
export function relDay(ts) {
  const diff = daysBetween(dayKey(ts), dayKey());
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff > 1 && diff < 7) return `${diff} days ago`;
  return fmtDate(ts);
}
export function greeting(date = new Date()) {
  const h = date.getHours();
  return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/* ---------- text helpers ---------- */
export function initialOf(title) {
  const m = String(title || '').match(/[\p{L}\p{N}]/u);
  return m ? m[0].toUpperCase() : '·';
}
export function cleanFileName(name) {
  return String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').replace(/\s+-\s+/g, ' — ').replace(/\s+/g, ' ').trim();
}
export function excerpt(text, n = 140) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
}

/* ---------- files ---------- */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function pickFile({ accept = '', multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.multiple = multiple;
    input.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    let done = false;
    const finish = (v) => { if (done) return; done = true; input.remove(); resolve(v); };
    input.addEventListener('change', () => finish(multiple ? Array.from(input.files || []) : (input.files && input.files[0]) || null));
    input.addEventListener('cancel', () => finish(multiple ? [] : null));
    document.body.appendChild(input);
    input.click();
  });
}

export function blobToDataURL(blob) {
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
}
export async function dataURLToBlob(url) { const res = await fetch(url); return res.blob(); }

/** Downscale an image Blob to a JPEG no wider than maxW (covers stay small in storage). */
export async function resizeImage(blob, maxW = 520, quality = 0.84) {
  const bmp = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, maxW / bmp.width);
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(bmp, 0, 0, w, h);
    return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode image'))), 'image/jpeg', quality));
  } finally { bmp.close?.(); }
}

/* Event bus (tiny) */
export function createBus() {
  const m = new Map();
  return {
    on(evt, fn) { if (!m.has(evt)) m.set(evt, new Set()); m.get(evt).add(fn); return () => m.get(evt)?.delete(fn); },
    emit(evt, detail) { m.get(evt)?.forEach((fn) => { try { fn(detail); } catch (e) { console.error('[bus]', evt, e); } }); },
  };
}
