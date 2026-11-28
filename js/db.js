// On-device storage. Everything stays in this browser's IndexedDB; nothing is sent online.
const DB_NAME = 'sightword';
const DB_VERSION = 1;
export const STORES = ['settings', 'progress', 'recordings'];

let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function run(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const result = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

export const get = (store, key) => run(store, 'readonly', (s) => s.get(key));
export const set = (store, key, value) => run(store, 'readwrite', (s) => { s.put(value, key); });
export const del = (store, key) => run(store, 'readwrite', (s) => { s.delete(key); });

export function getAll(store) {
  return open().then((db) => new Promise((resolve, reject) => {
    const out = {};
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (cur) { out[cur.key] = cur.value; cur.continue(); }
    };
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
  }));
}

export function replaceAll(store, entries) {
  return run(store, 'readwrite', (s) => {
    s.clear();
    for (const [k, v] of Object.entries(entries)) s.put(v, k);
  });
}

// Ask the browser not to clear our data when space runs low.
export async function askPersistent() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch (e) { /* not supported */ }
  return false;
}
