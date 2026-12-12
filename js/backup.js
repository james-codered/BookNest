/* BookNest — backup & restore.
   Two formats, both restorable on any device:
   - .json  — everything except the book files (small; notes, highlights, positions, history, settings, covers)
   - .zip   — the same plus every book file
   Restore MERGES: nothing on this device is deleted; a record from the backup replaces the local one only when it is newer. */

import { dayKey, blobToDataURL, dataURLToBlob, downloadBlob } from './util.js';
import { getSettings, replaceSettings, setSettings } from './settings.js';
import * as db from './db.js';
import * as store from './store.js';
import { loadJszip } from './engines.js';

const FORMAT = 'booknest-backup';
const VERSION = 1;
const DATA_STORES = ['books', 'sessions', 'notes', 'highlights', 'bookmarks', 'recalls', 'cards', 'plans', 'studySessions'];

export class BackupError extends Error {}

async function collect() {
  // Make sure the very latest reading positions and any queued sessions are in the database before we copy it.
  await store.flushPositionsNow();
  await store.flushPendingSessions();
  const stores = {};
  for (const k of DATA_STORES) stores[k] = await db.getAll(k);
  const kv = (await db.getAll('kv')).filter((r) => !String(r.key).startsWith('loc:'));
  const covers = [];
  for (const c of await db.getAll('covers')) { try { covers.push({ bookId: c.bookId, dataUrl: await blobToDataURL(c.blob) }); } catch { /* skip unreadable cover */ } }
  const s = { ...getSettings() }; delete s.lastBackupAt;
  return { format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(), settings: s, stores, kv, covers };
}
const stamp = () => dayKey();

export async function exportJSON() {
  const data = await collect();
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  downloadBlob(blob, `booknest-backup-${stamp()}.json`);
  setSettings({ lastBackupAt: Date.now() });
  return { bytes: blob.size, books: data.stores.books.length };
}

export async function exportZip(onProgress = () => {}) {
  const JSZip = await loadJszip();
  const data = await collect();
  const zip = new JSZip();
  zip.file('data.json', JSON.stringify(data));
  const files = await db.getAll('files');
  const meta = [];
  let i = 0;
  for (const f of files) {
    zip.file('files/' + f.id, f.blob, { binary: true, compression: 'STORE' }); // PDFs/EPUBs are already compressed
    meta.push({ id: f.id, bookId: f.bookId, name: f.name, type: f.type, size: f.size });
    onProgress(++i / Math.max(1, files.length));
  }
  zip.file('files.json', JSON.stringify(meta));
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  downloadBlob(blob, `booknest-full-backup-${stamp()}.zip`);
  setSettings({ lastBackupAt: Date.now() });
  return { bytes: blob.size, books: data.stores.books.length, files: files.length };
}

/** Restore from a File. Returns a summary. Throws BackupError with a human message. */
export async function restore(file) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  let data, zip = null, fileMeta = [];
  try {
    if (isZip) {
      const JSZip = await loadJszip();
      zip = await JSZip.loadAsync(file);
      const d = zip.file('data.json'); if (!d) throw new BackupError('This zip isn’t a BookNest backup (data.json is missing).');
      data = JSON.parse(await d.async('string'));
      const fm = zip.file('files.json'); fileMeta = fm ? JSON.parse(await fm.async('string')) : [];
    } else data = JSON.parse(await file.text());
  } catch (e) {
    if (e instanceof BackupError) throw e;
    if (e && e.name === 'EngineError') throw new BackupError(e.message);
    throw new BackupError('That file couldn’t be read as a BookNest backup. It may be damaged or a different kind of file.');
  }
  if (!data || data.format !== FORMAT || !data.stores) throw new BackupError('That file isn’t a BookNest backup.');
  if (data.version > VERSION) throw new BackupError('This backup comes from a newer version of BookNest. Update the app and try again.');

  const sum = { added: 0, updated: 0, kept: 0, files: 0, covers: 0, missingFiles: 0, relinked: 0, skippedFiles: 0 };
  for (const k of DATA_STORES) {
    const incoming = Array.isArray(data.stores[k]) ? data.stores[k] : [];
    for (const rec of incoming) {
      if (!rec || !rec.id) continue;
      const local = await db.get(k, rec.id);
      if (!local) { await db.put(k, rec); sum.added++; }
      else if ((rec.updatedAt || 0) > (local.updatedAt || 0)) { await db.put(k, rec); sum.updated++; }
      else sum.kept++;
    }
  }
  for (const r of Array.isArray(data.kv) ? data.kv : []) {
    if (!r || !r.key) continue;
    const local = await db.get('kv', r.key);
    if (!local || (r.updatedAt || 0) > (local.updatedAt || 0)) await db.put('kv', r);
  }
  for (const c of Array.isArray(data.covers) ? data.covers : []) {
    try { if (!(await db.get('covers', c.bookId))) { await db.put('covers', { bookId: c.bookId, blob: await dataURLToBlob(c.dataUrl) }); sum.covers++; } } catch { /* skip */ }
  }
  // Book files (zip only). A file is stored only if its book exists here, was not removed on purpose, and
  // doesn't already have a working file of its own; nothing already on this device is overwritten.
  const fileIds = new Set(await db.keys('files'));
  if (zip) {
    for (const m of fileMeta) {
      if (!m || !m.id) continue;
      const entry = zip.file('files/' + m.id); if (!entry) continue;
      if (fileIds.has(m.id)) continue;
      const b = m.bookId ? await db.get('books', m.bookId) : null;
      if (!b || b.removedAt) { sum.skippedFiles++; continue; }
      if (b.fileId && fileIds.has(b.fileId)) continue; // the book already has a readable file
      const raw = await entry.async('blob');
      const blob = new Blob([raw], { type: m.type || '' }); // JSZip returns an untyped blob; put the type back
      await db.put('files', { id: m.id, bookId: m.bookId, name: m.name, type: m.type, size: m.size ?? blob.size, blob });
      fileIds.add(m.id); sum.files++;
    }
  }
  // Re-link every book to its file. A book can end up pointing at nothing (restored from a .json first, or its
  // pointer was cleared) while the file itself is in the database, so match them up by the file's bookId.
  const fileRows = (await db.getAll('files')).map((f) => ({ id: f.id, bookId: f.bookId, name: f.name, size: f.size, type: f.type }));
  const fits = (b, f) => !f.type || (b.format === 'pdf' ? f.type === 'application/pdf' : b.format === 'epub' ? f.type === 'application/epub+zip' : true);
  for (const b of await db.getAll('books')) {
    if (b.removedAt || !b.format) continue;
    if (b.fileId && fileIds.has(b.fileId)) { if (b.needsFile) await db.put('books', { ...b, needsFile: false, updatedAt: Date.now() }); continue; }
    const cands = fileRows.filter((f) => f.bookId === b.id && fits(b, f));
    const f = cands.find((c) => c.name === b.fileName) || cands[0];
    if (f) { await db.put('books', { ...b, fileId: f.id, fileName: f.name, fileSize: f.size, needsFile: false, updatedAt: Date.now() }); sum.relinked++; }
    else if (b.fileId || !b.needsFile) { await db.put('books', { ...b, fileId: null, needsFile: true }); sum.missingFiles++; } // no file anywhere: the reader offers "attach the file"
  }
  if (data.settings && typeof data.settings === 'object') {
    const cur = getSettings();
    replaceSettings({ ...data.settings, lastBackupAt: cur.lastBackupAt, onboarded: true });
  }
  await store.init(); // reload memory from the merged database
  return sum;
}

export const daysSinceBackup = () => { const t = getSettings().lastBackupAt; return t ? Math.floor((Date.now() - t) / 86400000) : null; };
