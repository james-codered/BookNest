/* BookNest — application state and persistence.

   Safety design ("never lose progress or notes"):
   1. Everything small (books, notes, sessions…) is loaded into memory at boot; reads are instant.
   2. Writes are optimistic in memory, then written through to IndexedDB. If IndexedDB fails
      the record stays in a retry queue and the user is told (they are never silently dropped).
   3. Reading positions are ALSO mirrored synchronously into localStorage on every page turn.
      On the next boot the newer of {IndexedDB, mirror} wins. So even if the browser is killed
      before an async IndexedDB write lands, the position survives.
   4. Finished timer sessions that could not be written go into a localStorage queue and are
      flushed at the next opportunity.
   5. Book + file + cover are written in ONE transaction: all-or-nothing, no orphans. */

import * as db from './db.js';
import { createBus, uid, clamp, debounce } from './util.js';
import { StudyTracker, STUDY } from './study.js';

export const bus = createBus(); // 'data' {store,id}  ·  'storage-error' Error  ·  'ready'

export const S = {
  books: new Map(), notes: new Map(), highlights: new Map(), bookmarks: new Map(),
  sessions: new Map(), recalls: new Map(), cards: new Map(), plans: new Map(),
  studySessions: new Map(), voiceNotes: new Map(),
};
export const KINDS = Object.keys(S);

const LS_POS = 'bn.pos.';
const LS_PENDING = 'bn.pending.sessions';
const LS_DRAFT = 'bn.draft.';
const failed = new Map(); // `${store}:${id}` -> {store, obj}

export const state = { ready: false };

/* ---------- boot ---------- */
export async function init() {
  const lists = await Promise.all(KINDS.map((k) => db.getAll(k)));
  KINDS.forEach((k, i) => { S[k].clear(); lists[i].forEach((o) => S[k].set(o.id, o)); });
  await reconcilePositions();
  await flushPendingSessions();
  await recoverStudySessions();
  state.ready = true;
  bus.emit('ready');
}

async function reconcilePositions() {
  const toSave = [];
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(LS_POS)) continue;
    const id = k.slice(LS_POS.length);
    const book = S.books.get(id);
    let p = null;
    try { p = JSON.parse(localStorage.getItem(k)); } catch { /* corrupt mirror: ignore */ }
    if (!book || !p) { localStorage.removeItem(k); continue; }
    if (p.at > (book.positionAt || 0)) {
      const nb = { ...book, position: p.position, progress: clamp(p.progress ?? book.progress, 0, 1), positionAt: p.at, updatedAt: Math.max(book.updatedAt || 0, p.at) };
      if (nb.status === 'unread') nb.status = 'reading';
      S.books.set(id, nb); toSave.push(nb);
    }
  }
  for (const b of toSave) await persist('books', b);
}

/* ---------- write-through helpers ---------- */
async function persist(store, obj) {
  const key = store === 'covers' ? obj.bookId : obj.id;
  if (S[store]) S[store].set(key, obj);
  bus.emit('data', { store, id: key });
  try {
    await db.put(store, obj);
    failed.delete(`${store}:${key}`);
    if (failed.size) retryFailed();
    return true;
  } catch (e) {
    failed.set(`${store}:${key}`, { store, obj });
    bus.emit('storage-error', e);
    return false;
  }
}

export async function retryFailed() {
  for (const [k, { store, obj }] of Array.from(failed.entries())) {
    try { await db.put(store, obj); failed.delete(k); } catch { /* still failing */ }
  }
  return failed.size === 0;
}
export const unsavedCount = () => failed.size;

async function removeRec(store, id) {
  const old = S[store]?.get(id);
  S[store]?.delete(id);
  bus.emit('data', { store, id });
  try { await db.del(store, id); failed.delete(`${store}:${id}`); return true; }
  catch (e) { if (old) { S[store].set(id, old); bus.emit('data', { store, id }); } bus.emit('storage-error', e); return false; }
}

/* ---------- generic records (notes, highlights, bookmarks, recalls, cards, plans) ---------- */
export async function upsert(store, obj) {
  const now = Date.now();
  const o = { ...obj, id: obj.id || uid(), createdAt: obj.createdAt || now, updatedAt: now };
  return (await persist(store, o)) ? o : null;
}
export const remove = (store, id) => removeRec(store, id);
export const list = (store) => Array.from(S[store].values());

/* ---------- books ---------- */
export function newBookData(data = {}) {
  return {
    title: '', author: '', category: '',
    format: null, fileId: null, fileName: null, fileSize: null, needsFile: false,
    totalPages: null, status: 'unread', progress: 0, position: null, positionAt: 0,
    coverSeed: Math.floor(Math.random() * 1e6), hasCover: false, coverVer: 0,
    lastOpenedAt: null, startedAt: null, completedAt: null, removedAt: null,
    ...data,
  };
}

export async function addBook(data) {
  const now = Date.now();
  const b = newBookData({ ...data, id: uid(), createdAt: now, updatedAt: now });
  await persist('books', b);
  return S.books.get(b.id);
}

export async function updateBook(id, patch) {
  const b = S.books.get(id);
  if (!b) return null;
  const nb = { ...b, ...patch, updatedAt: Date.now() };
  await persist('books', nb);
  return nb;
}

/** Add a book together with its file (and optional cover) in a single all-or-nothing transaction. */
export async function addBookWithFile(data, blob, meta, coverBlob) {
  const now = Date.now();
  const id = uid(), fileId = uid();
  const book = newBookData({
    ...data, id, createdAt: now, updatedAt: now,
    fileId, fileName: meta.name, fileSize: meta.size, needsFile: false,
    hasCover: !!coverBlob, coverVer: coverBlob ? 1 : 0,
  });
  await db.batch(['books', 'files', 'covers'], (os) => {
    os('files').put({ id: fileId, bookId: id, name: meta.name, type: meta.type, size: meta.size, blob });
    if (coverBlob) os('covers').put({ bookId: id, blob: coverBlob });
    os('books').put(book);
  });
  S.books.set(id, book);
  bus.emit('data', { store: 'books', id });
  return book;
}

export async function attachFile(bookId, blob, meta) {
  const b = S.books.get(bookId);
  const fileId = uid();
  const nb = { ...b, fileId, fileName: meta.name, fileSize: meta.size, needsFile: false, updatedAt: Date.now() };
  await db.batch(['books', 'files'], (os) => {
    if (b.fileId) os('files').delete(b.fileId);
    os('files').put({ id: fileId, bookId, name: meta.name, type: meta.type, size: meta.size, blob });
    os('books').put(nb);
  });
  S.books.set(bookId, nb);
  bus.emit('data', { store: 'books', id: bookId });
  return nb;
}

export async function removeFileOnly(bookId) {
  const b = S.books.get(bookId);
  if (!b?.fileId) return;
  const nb = { ...b, fileId: null, needsFile: !!b.format, updatedAt: Date.now() };
  await db.batch(['books', 'files'], (os) => { os('files').delete(b.fileId); os('books').put(nb); });
  S.books.set(bookId, nb);
  bus.emit('data', { store: 'books', id: bookId });
}

export async function getFileBlob(fileId) {
  if (!fileId) return null;
  const r = await db.get('files', fileId);
  return r?.blob || null;
}

/* Covers */
const coverUrls = new Map(); // `${id}:${ver}` -> object URL
export async function setCover(bookId, blob) {
  const b = S.books.get(bookId);
  const nb = { ...b, hasCover: true, coverVer: (b.coverVer || 0) + 1, updatedAt: Date.now() };
  await db.batch(['books', 'covers'], (os) => { os('covers').put({ bookId, blob }); os('books').put(nb); });
  S.books.set(bookId, nb);
  bus.emit('data', { store: 'books', id: bookId });
}
export async function clearCover(bookId) {
  const b = S.books.get(bookId);
  const nb = { ...b, hasCover: false, coverVer: (b.coverVer || 0) + 1, updatedAt: Date.now() };
  await db.batch(['books', 'covers'], (os) => { os('covers').delete(bookId); os('books').put(nb); });
  S.books.set(bookId, nb);
  bus.emit('data', { store: 'books', id: bookId });
}
export async function coverURL(book) {
  if (!book?.hasCover) return null;
  const key = `${book.id}:${book.coverVer || 0}`;
  if (coverUrls.has(key)) return coverUrls.get(key);
  const rec = await db.get('covers', book.id);
  if (!rec?.blob) return null;
  for (const k of Array.from(coverUrls.keys())) if (k.startsWith(book.id + ':')) { URL.revokeObjectURL(coverUrls.get(k)); coverUrls.delete(k); }
  const url = URL.createObjectURL(rec.blob);
  coverUrls.set(key, url);
  return url;
}

/** Remove a book from the library but keep notes, highlights, recalls and reading history. */
export async function removeBookKeepNotes(id) {
  const b = S.books.get(id);
  if (!b) return;
  const nb = { ...b, removedAt: Date.now(), fileId: null, needsFile: false, hasCover: false, coverVer: (b.coverVer || 0) + 1, updatedAt: Date.now() };
  const planIds = list('plans').filter((p) => p.bookId === id).map((p) => p.id);
  await db.batch(['books', 'files', 'covers', 'plans'], (os) => {
    if (b.fileId) os('files').delete(b.fileId);
    os('covers').delete(id);
    planIds.forEach((pid) => os('plans').delete(pid));
    os('books').put(nb);
  });
  planIds.forEach((pid) => S.plans.delete(pid));
  S.books.set(id, nb);
  localStorage.removeItem(LS_POS + id);
  bus.emit('data', { store: 'books', id });
  bus.emit('data', { store: 'plans' });
}

/** Delete a book and its attached notes/highlights/recalls/voice notes. Reading-time history is kept (detached). */
export async function deleteBookEverywhere(id) {
  const b = S.books.get(id);
  if (!b) return;
  const pick = (store) => list(store).filter((x) => x.bookId === id).map((x) => x.id);
  const ids = {
    notes: pick('notes'), highlights: pick('highlights'), bookmarks: pick('bookmarks'),
    recalls: pick('recalls'), cards: pick('cards'), plans: pick('plans'), voiceNotes: pick('voiceNotes'),
  };
  const now = Date.now();
  const sess = list('sessions')
    .filter((s) => s.bookId === id)
    .map((s) => ({ ...s, bookId: null, recallId: null, voiceId: null, recallSkipped: true, updatedAt: now }));
  const studySess = list('studySessions')
    .filter((s) => s.bookId === id)
    .map((s) => ({ ...s, bookId: null, recallId: null, voiceId: null, recallSkipped: true, updatedAt: now }));

  await db.batch(['books', 'files', 'covers', 'notes', 'highlights', 'bookmarks', 'recalls', 'cards', 'plans', 'voiceNotes', 'audio', 'sessions', 'studySessions', 'kv'], (os) => {
    if (b.fileId) os('files').delete(b.fileId);
    os('covers').delete(id); os('books').delete(id); os('kv').delete('loc:' + id);
    for (const [st, arr] of Object.entries(ids)) arr.forEach((x) => os(st).delete(x));
    ids.voiceNotes.forEach((vid) => os('audio').delete(vid));
    sess.forEach((s) => os('sessions').put(s));
    studySess.forEach((s) => os('studySessions').put(s));
  });
  for (const [st, arr] of Object.entries(ids)) arr.forEach((x) => S[st].delete(x));
  sess.forEach((s) => S.sessions.set(s.id, s));
  studySess.forEach((s) => S.studySessions.set(s.id, s));
  S.books.delete(id);
  localStorage.removeItem(LS_POS + id);
  bus.emit('data', { store: 'books', id });
  KINDS.forEach((k) => bus.emit('data', { store: k }));
}

/* ---------- status & position ---------- */
export async function markOpened(id) {
  const b = S.books.get(id);
  if (!b) return;
  const now = Date.now();
  const patch = { lastOpenedAt: now };
  if (b.status === 'unread') { patch.status = 'reading'; patch.startedAt = now; }
  await updateBook(id, patch);
}

export async function setStatus(id, status) {
  const b = S.books.get(id);
  if (!b || b.status === status) return;
  const now = Date.now();
  if (status === 'completed') return updateBook(id, { status, progress: 1, completedAt: now, startedAt: b.startedAt || now });
  if (status === 'reading') return updateBook(id, { status, completedAt: null, startedAt: b.startedAt || now, progress: b.progress >= 1 ? Math.min(b.progress, 0.999) : b.progress });
  return updateBook(id, { status: 'unread', progress: 0, position: null, positionAt: now, completedAt: null, startedAt: null });
}

const pendingPos = new Set();
const flushPosDebounced = debounce(async () => {
  const ids = Array.from(pendingPos); pendingPos.clear();
  for (const id of ids) { const b = S.books.get(id); if (b) await persist('books', b); }
}, 700);

/** Save a reading position. Synchronous mirror to localStorage + debounced IndexedDB write. */
export function savePosition(bookId, position, progress) {
  const b = S.books.get(bookId);
  if (!b) return;
  const now = Date.now();
  const p = clamp(progress, 0, 1);
  const nb = { ...b, position, progress: b.status === 'completed' ? Math.max(p, 0) : p, positionAt: now, updatedAt: now };
  if (nb.status === 'unread' && p > 0) { nb.status = 'reading'; nb.startedAt = nb.startedAt || now; }
  S.books.set(bookId, nb);
  try { localStorage.setItem(LS_POS + bookId, JSON.stringify({ position, progress: p, at: now })); } catch { /* storage full: IndexedDB path still runs */ }
  pendingPos.add(bookId);
  flushPosDebounced();
}
export function flushPositions() { flushPosDebounced.flush(); }
/** Like flushPositions(), but resolves only once every pending position has been written to IndexedDB.
    Used before a backup, so the file always contains the page the reader is on right now. */
export async function flushPositionsNow() {
  flushPosDebounced.cancel();
  const ids = Array.from(pendingPos); pendingPos.clear();
  for (const id of ids) { const b = S.books.get(id); if (b) await persist('books', b); }
}

/* ---------- sessions (+ crash-safe queue) ---------- */
function sanitizeSpans(spans, maxEnd = Infinity) {
  if (!Array.isArray(spans)) return undefined;
  const out = [];
  for (const item of spans) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const a = Number(item[0]);
    const b = Math.min(Number(item[1]), maxEnd);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) continue;
    const prev = out[out.length - 1];
    if (prev && a <= prev[1]) prev[1] = Math.max(prev[1], b);
    else out.push([a, b]);
  }
  return out;
}
function readPending() { try { return JSON.parse(localStorage.getItem(LS_PENDING) || '[]'); } catch { return []; } }
function writePending(arr) { try { localStorage.setItem(LS_PENDING, JSON.stringify(arr)); } catch { /* ignore */ } }

export async function addSession(s) {
  const now = Date.now();
  const spans = sanitizeSpans(s.spans, s.endedAt || Infinity);
  const rec = { ...s, ...(spans ? { spans } : {}), id: s.id || uid(), createdAt: now, updatedAt: now, recallId: s.recallId || null };
  S.sessions.set(rec.id, rec);
  bus.emit('data', { store: 'sessions', id: rec.id });
  try { await db.put('sessions', rec); }
  catch (e) { writePending([...readPending().filter((x) => x.id !== rec.id), rec]); bus.emit('storage-error', e); }
  return rec;
}
export async function updateSession(id, patch) {
  const s = S.sessions.get(id);
  if (!s) return null;
  const ns = { ...s, ...patch, updatedAt: Date.now() };
  await persist('sessions', ns);
  return ns;
}
export async function flushPendingSessions() {
  const pend = readPending();
  if (!pend.length) return;
  const left = [];
  for (const s of pend) {
    try { await db.put('sessions', s); S.sessions.set(s.id, s); } catch { left.push(s); }
  }
  writePending(left);
  bus.emit('data', { store: 'sessions' });
}
export const pendingSessionCount = () => readPending().length;

/* ---------- study sessions (reading-session tracking) ----------
   An active session is checkpointed to IndexedDB every few seconds AND mirrored synchronously to localStorage
   (like reading positions), so a crash, refresh or browser kill loses at most a few seconds. On the next boot any
   session still marked 'active' that isn't the live one is closed as 'unfinished' (kept, never silently dropped). */
const LS_STUDY = 'bn.study.live';
let liveStudyId = null;
export const setLiveStudy = (id) => { liveStudyId = id; };
export function mirrorStudy(rec) { try { localStorage.setItem(LS_STUDY, JSON.stringify({ ...rec, updatedAt: Date.now() })); } catch { /* storage full: the IndexedDB path still runs */ } }
function clearStudyMirror(id) { try { const m = JSON.parse(localStorage.getItem(LS_STUDY) || 'null'); if (!m || m.id === id) localStorage.removeItem(LS_STUDY); } catch { localStorage.removeItem(LS_STUDY); } }

/** Save (create or update) a study session. `final` records (completed / unfinished) are mirrored first, so a
    failed write is retried and recovered at the next boot. Resolves to the saved record, or null if the write failed. */
export async function saveStudySession(rec, { final = false } = {}) {
  const now = Date.now();
  const spans = sanitizeSpans(rec.spans, rec.endedAt || rec.lastActiveAt || Infinity);
  const o = { ...rec, ...(spans ? { spans } : {}), createdAt: rec.createdAt || now, updatedAt: now };
  if (final) mirrorStudy(o);
  const ok = await persist('studySessions', o);
  if (ok && final) clearStudyMirror(o.id);
  return ok ? o : null;
}
export async function updateStudySession(id, patch) {
  const s = S.studySessions.get(id);
  if (!s) return null;
  const spans = patch && 'spans' in patch ? sanitizeSpans(patch.spans, (patch.endedAt ?? s.endedAt) || (patch.lastActiveAt ?? s.lastActiveAt) || Infinity) : s.spans;
  const ns = { ...s, ...patch, ...(spans ? { spans } : {}), updatedAt: Date.now() };
  return (await persist('studySessions', ns)) ? ns : null;
}
export async function removeStudySession(id) { const ok = await removeRec('studySessions', id); clearStudyMirror(id); return ok; }
export const studySessionsFor = (bookId) => list('studySessions').filter((s) => s.bookId === bookId).sort((a, b) => b.startedAt - a.startedAt);

/* ---------- voice reflections (metadata in `voiceNotes`, binary Blob in `audio`) ---------- */
export async function saveVoiceReflection({ id = uid(), bookId = null, sessionId = null, studySessionId = null, recallId = null, title = '', durationSec = 0, mimeType = 'audio/webm', blob, createdAt = null }) {
  if (!blob) throw new Error('No audio data to save.');
  const now = Date.now();
  const rec = {
    id, bookId: bookId || null, sessionId: sessionId || null, studySessionId: studySessionId || null,
    recallId: recallId || null, title: String(title || '').trim(),
    durationSec: Math.max(0, Math.round(durationSec || 0)),
    mimeType: mimeType || blob.type || 'audio/webm',
    size: blob.size || 0,
    audioMissing: false,
    createdAt: createdAt || now,
    updatedAt: now,
  };
  const audioRec = { id, voiceId: id, bookId: rec.bookId, mimeType: rec.mimeType, size: rec.size, blob };
  await db.batch(['voiceNotes', 'audio'], (os) => {
    os('audio').put(audioRec);
    os('voiceNotes').put(rec);
  });
  S.voiceNotes.set(id, rec);
  bus.emit('data', { store: 'voiceNotes', id });
  return rec;
}
export async function updateVoiceNote(id, patch) {
  const v = S.voiceNotes.get(id);
  if (!v) return null;
  const nv = { ...v, ...patch, updatedAt: Date.now() };
  return (await persist('voiceNotes', nv)) ? nv : null;
}
export async function getAudioBlob(id) {
  if (!id) return null;
  const r = await db.get('audio', id);
  return r?.blob || null;
}
export async function deleteVoiceReflection(id) {
  const old = S.voiceNotes.get(id);
  if (!old) return false;
  const linkedRecall = old.recallId ? S.recalls.get(old.recallId) : null;
  const now = Date.now();
  await db.batch(['voiceNotes', 'audio', 'recalls'], (os) => {
    os('voiceNotes').delete(id);
    os('audio').delete(id);
    if (linkedRecall && linkedRecall.voiceId === id) {
      os('recalls').put({ ...linkedRecall, voiceId: null, updatedAt: now });
    }
  });
  S.voiceNotes.delete(id);
  if (linkedRecall && linkedRecall.voiceId === id) {
    S.recalls.set(linkedRecall.id, { ...linkedRecall, voiceId: null, updatedAt: now });
    bus.emit('data', { store: 'recalls', id: linkedRecall.id });
  }
  bus.emit('data', { store: 'voiceNotes', id });
  return true;
}
export async function restoreVoiceReflection(meta, blob) {
  if (!meta?.id || !blob) return null;
  const rec = { ...meta, audioMissing: false, updatedAt: Date.now() };
  const audioRec = { id: rec.id, voiceId: rec.id, bookId: rec.bookId || null, mimeType: rec.mimeType || blob.type || 'audio/webm', size: blob.size || rec.size || 0, blob };
  await db.batch(['voiceNotes', 'audio'], (os) => {
    os('audio').put(audioRec);
    os('voiceNotes').put(rec);
  });
  S.voiceNotes.set(rec.id, rec);
  bus.emit('data', { store: 'voiceNotes', id: rec.id });
  return rec;
}

const isTrivialStudy = (s) => (s.activeSeconds || 0) < STUDY.TRIVIAL_SECONDS && StudyTracker.countedPages(s).length <= 1;
export async function recoverStudySessions() {
  let mirror = null;
  try { mirror = JSON.parse(localStorage.getItem(LS_STUDY) || 'null'); } catch { /* corrupt mirror: ignore */ }
  if (mirror && mirror.id && mirror.id !== liveStudyId) {
    const cur = S.studySessions.get(mirror.id);
    if (!cur || (mirror.updatedAt || 0) >= (cur.updatedAt || 0)) S.studySessions.set(mirror.id, mirror);
  }
  const fix = [];
  for (const s of S.studySessions.values()) {
    if (s.id === liveStudyId) continue;
    if (s.status === 'active') {
      const endedAt = Math.max(s.lastActiveAt || 0, s.startedAt || 0);
      const spans = sanitizeSpans(s.spans, endedAt);
      fix.push({ ...s, status: 'unfinished', endReason: 'recovered', endedAt, ...(spans ? { spans } : {}) });
    } else if (mirror && s.id === mirror.id) {
      const spans = sanitizeSpans(s.spans, s.endedAt || s.lastActiveAt || Infinity);
      fix.push(spans ? { ...s, spans } : s); // a finished record that only reached the mirror
    }
  }
  for (const s of fix) {
    if (s.status === 'unfinished' && isTrivialStudy(s)) { await removeRec('studySessions', s.id); continue; }
    await persist('studySessions', { ...s, updatedAt: Date.now() });
  }
  if (mirror && mirror.id !== liveStudyId) clearStudyMirror(mirror.id);
}

/* ---------- drafts (localStorage; survive refresh, crash and restart) ---------- */
export function saveDraft(key, obj) { try { localStorage.setItem(LS_DRAFT + key, JSON.stringify({ ...obj, _at: Date.now() })); } catch { /* ignore */ } }
export function loadDraft(key) { try { const r = localStorage.getItem(LS_DRAFT + key); return r ? JSON.parse(r) : null; } catch { return null; } }
export function clearDraft(key) { try { localStorage.removeItem(LS_DRAFT + key); } catch { /* ignore */ } }

/* ---------- kv ---------- */
const kvCache = new Map();
export async function kvGet(key, fallback = null) {
  if (kvCache.has(key)) return kvCache.get(key);
  const r = await db.get('kv', key);
  const v = r ? r.value : fallback;
  if (r) kvCache.set(key, v);
  return v;
}
export async function kvSet(key, value) {
  kvCache.set(key, value);
  try { await db.put('kv', { key, value, updatedAt: Date.now() }); return true; }
  catch (e) { bus.emit('storage-error', e); return false; }
}
export async function kvDel(key) { kvCache.delete(key); try { await db.del('kv', key); } catch { /* ignore */ } }

export async function getIntention(day) { const m = await kvGet('intentions', {}); return m[day] || ''; }
export async function setIntention(day, text) {
  const m = { ...(await kvGet('intentions', {})) };
  if (text.trim()) m[day] = text.trim(); else delete m[day];
  return kvSet('intentions', m);
}

/* ---------- wipe ---------- */
export async function clearHistory() {
  const now = Date.now();
  const detRecalls = list('recalls')
    .filter((r) => r.sessionId || r.studySessionId)
    .map((r) => ({ ...r, sessionId: null, studySessionId: null, updatedAt: now }));
  const detVoices = list('voiceNotes')
    .filter((v) => v.sessionId || v.studySessionId)
    .map((v) => ({ ...v, sessionId: null, studySessionId: null, updatedAt: now }));

  await db.batch(['sessions', 'studySessions', 'recalls', 'voiceNotes'], (os) => {
    os('sessions').clear();
    os('studySessions').clear();
    detRecalls.forEach((r) => os('recalls').put(r));
    detVoices.forEach((v) => os('voiceNotes').put(v));
  });
  S.sessions.clear();
  S.studySessions.clear();
  detRecalls.forEach((r) => S.recalls.set(r.id, r));
  detVoices.forEach((v) => S.voiceNotes.set(v.id, v));
  writePending([]);
  liveStudyId = null;
  try { localStorage.removeItem(LS_STUDY); } catch { /* ignore */ }
  bus.emit('data', { store: 'sessions' });
  bus.emit('data', { store: 'studySessions' });
  if (detRecalls.length) bus.emit('data', { store: 'recalls' });
  if (detVoices.length) bus.emit('data', { store: 'voiceNotes' });
}
export async function eraseEverything() {
  await db.clearStores(Object.keys(db.STORES));
  KINDS.forEach((k) => S[k].clear());
  kvCache.clear();
  for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k && k.startsWith('bn.')) localStorage.removeItem(k); }
  KINDS.forEach((k) => bus.emit('data', { store: k }));
}

/* ---------- selectors used by several views ---------- */
export const activeBooks = () => list('books').filter((b) => !b.removedAt);
export const bookById = (id) => S.books.get(id) || null;
export const bookTitle = (id) => { const b = S.books.get(id); return b ? b.title : ''; };
export function continueBook() {
  const reading = activeBooks().filter((b) => b.status === 'reading');
  reading.sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
  if (reading[0]) return reading[0];
  const unread = activeBooks().filter((b) => b.status === 'unread' && b.fileId);
  unread.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return unread[0] || null;
}
