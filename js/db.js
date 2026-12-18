/* BookNest — IndexedDB layer.
   - One database, one object store per kind of record.
   - Large files live in their own `files` store so listing books never loads them.
   - Every write resolves only when its transaction has COMPLETED (not merely queued).
   - Upgrades only ever ADD stores. They never delete or rewrite user data. */

const DB_NAME = 'booknest';
const DB_VERSION = 3; // v3 adds `voiceNotes` and `audio` stores (additive only; existing data untouched).

export const STORES = {
  books: 'id',         // metadata + reading position
  files: 'id',         // { id, bookId, name, type, size, blob }
  covers: 'bookId',    // { bookId, blob }
  sessions: 'id',      // completed timer sessions (streak + plan)
  studySessions: 'id', // reading-session tracking (which pages were read)
  notes: 'id',         // journal entries, reader notes, quoted passages
  highlights: 'id',    // EPUB highlights
  bookmarks: 'id',
  recalls: 'id',
  cards: 'id',         // revision questions
  plans: 'id',
  voiceNotes: 'id',    // voice reflection metadata (audio blob lives separately in `audio`)
  audio: 'id',         // { id, voiceId, bookId, mimeType, size, blob }
  kv: 'key',           // small misc values: creator story, intentions, EPUB locations cache
};

export class StorageError extends Error {
  constructor(code, message, cause) { super(message); this.name = 'StorageError'; this.code = code; this.cause = cause; }
}
function wrap(err) {
  if (err instanceof StorageError) return err;
  const name = err && err.name;
  if (name === 'QuotaExceededError') return new StorageError('quota', 'This device is out of storage space for BookNest.', err);
  if (name === 'InvalidStateError' || name === 'SecurityError') return new StorageError('unavailable', 'Browser storage is unavailable (private browsing or blocked).', err);
  return new StorageError('failed', (err && err.message) || 'Storage operation failed.', err);
}

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new StorageError('unsupported', 'This browser does not support IndexedDB.')); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { reject(wrap(e)); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; window.dispatchEvent(new Event('bn:db-versionchange')); };
      db.onclose = () => { dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => reject(wrap(req.error));
    req.onblocked = () => reject(new StorageError('blocked', 'Another BookNest tab is blocking an update. Close other tabs and reload.'));
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

/** Run `work(tx, setResult)` in a transaction; resolves with the result once the tx has completed. */
export async function run(storeNames, mode, work) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    let tx, result;
    try { tx = db.transaction(storeNames, mode); } catch (e) { reject(wrap(e)); return; }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(wrap(tx.error));
    tx.onabort = () => reject(wrap(tx.error || new Error('Transaction aborted')));
    try { work(tx, (v) => { result = v; }); } catch (e) { try { tx.abort(); } catch { /* already finished */ } reject(wrap(e)); }
  });
}

export const getAll = (store) => run(store, 'readonly', (tx, set) => { const r = tx.objectStore(store).getAll(); r.onsuccess = () => set(r.result); });
export const get = (store, key) => run(store, 'readonly', (tx, set) => { const r = tx.objectStore(store).get(key); r.onsuccess = () => set(r.result); });
export const put = (store, value) => run(store, 'readwrite', (tx) => { tx.objectStore(store).put(value); });
export const putMany = (store, values) => run(store, 'readwrite', (tx) => { const os = tx.objectStore(store); values.forEach((v) => os.put(v)); });
export const del = (store, key) => run(store, 'readwrite', (tx) => { tx.objectStore(store).delete(key); });
export const clearStores = (names) => run(names, 'readwrite', (tx) => { names.forEach((n) => tx.objectStore(n).clear()); });
export const keys = (store) => run(store, 'readonly', (tx, set) => { const r = tx.objectStore(store).getAllKeys(); r.onsuccess = () => set(r.result); });

/** Several puts/deletes across stores in ONE transaction (all-or-nothing). */
export const batch = (names, work) => run(names, 'readwrite', (tx) => work((n) => tx.objectStore(n)));

/* ---------- Storage health ---------- */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch { /* ignore */ }
  return false;
}
export async function storageInfo() {
  const out = { usage: null, quota: null, persisted: null };
  try {
    if (navigator.storage?.estimate) { const e = await navigator.storage.estimate(); out.usage = e.usage ?? null; out.quota = e.quota ?? null; }
    if (navigator.storage?.persisted) out.persisted = await navigator.storage.persisted();
  } catch { /* ignore */ }
  return out;
}

export async function deleteWholeDatabase() {
  try { const db = await openDB(); db.close(); } catch { /* ignore */ }
  dbPromise = null;
  return new Promise((resolve, reject) => {
    const r = indexedDB.deleteDatabase(DB_NAME);
    r.onsuccess = () => resolve(); r.onerror = () => reject(wrap(r.error)); r.onblocked = () => resolve();
  });
}
