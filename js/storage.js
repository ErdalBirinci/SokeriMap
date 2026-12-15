// On-device storage: IndexedDB first, localStorage fallback, then memory only.
// All browser APIs are wrapped. Nothing leaves the device.

const DB_NAME = 'sitemap-db';
const DB_VERSION = 1;
const STORE_NAME = 'kv';
const STATE_KEY = 'state';
const LS_KEY = 'sitemap.state.v1';
const LS_CORRUPT_KEY = 'sitemap.corrupt.v1';

let db = null;
let mode = 'memory';
let initialized = false;

function localStorageWorks() {
  try {
    if (typeof localStorage === 'undefined') return false;
    const probe = 'sitemap.probe';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    let settled = false;
    let request;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error('IndexedDB open timed out')), 3000);
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      finish(error);
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => finish(null, request.result);
    request.onerror = () => finish(request.error || new Error('IndexedDB open failed'));
    request.onblocked = () => finish(new Error('IndexedDB blocked'));
  });
}

function idbGet(key) {
  return new Promise((resolve, reject) => {
    if (!db) {
      reject(new Error('No database'));
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('IndexedDB read timed out'));
      }
    }, 2500);
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const request = tx.objectStore(STORE_NAME).get(key);
      request.onsuccess = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(request.result);
      };
      request.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(request.error || new Error('IndexedDB read failed'));
      };
    } catch (error) {
      settled = true;
      clearTimeout(timer);
      reject(error);
    }
  });
}

function idbWrite(method, key, value) {
  return new Promise((resolve, reject) => {
    if (!db) {
      reject(new Error('No database'));
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('IndexedDB write timed out'));
      }
    }, 2500);
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (method === 'delete') store.delete(key);
      else store.put(value, key);
      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(true);
      };
      tx.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(tx.error || new Error('IndexedDB write failed'));
      };
      tx.onabort = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(tx.error || new Error('IndexedDB write aborted'));
      };
    } catch (error) {
      settled = true;
      clearTimeout(timer);
      reject(error);
    }
  });
}

function degradeFromIndexedDb() {
  try {
    if (db) db.close();
  } catch {
    // Ignore close errors.
  }
  db = null;
  mode = localStorageWorks() ? 'localStorage' : 'memory';
}

function localGet(key) {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function localSet(key, value) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function localRemove(key) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  } catch {
    // Ignore storage access errors.
  }
}

/** Select the best storage backend available. Safe to call more than once. */
export async function initStorage() {
  if (initialized) return mode;
  initialized = true;
  try {
    db = await openDatabase();
    mode = 'indexeddb';
  } catch {
    db = null;
    mode = localStorageWorks() ? 'localStorage' : 'memory';
  }
  return mode;
}

export function getStorageMode() {
  return mode;
}

/**
 * Read the stored state. Returns { raw, source, recovered } or null.
 * If IndexedDB is empty or unreadable, the localStorage backup is tried.
 */
export async function readStoredState() {
  if (!initialized) await initStorage();

  if (mode === 'indexeddb' && db) {
    try {
      const value = await idbGet(STATE_KEY);
      if (value !== undefined && value !== null) return { raw: value, source: 'indexeddb', recovered: false };
      const backup = localGet(LS_KEY);
      if (backup !== null) return { raw: backup, source: 'localStorage', recovered: true };
      return null;
    } catch {
      degradeFromIndexedDb();
    }
  }

  if (mode === 'localStorage' || mode === 'memory') {
    const raw = localGet(LS_KEY);
    if (raw !== null) return { raw, source: 'localStorage', recovered: false };
  }
  return null;
}

/**
 * Save the state. Tries IndexedDB, falls back to localStorage, then memory.
 * Returns { ok, mode }. `ok: false` means the data is only in memory for this tab.
 */
export async function writeStoredState(state) {
  if (!initialized) await initStorage();
  let serialized;
  try {
    serialized = JSON.stringify(state);
  } catch {
    return { ok: false, mode };
  }

  let idbSaved = false;
  if (mode === 'indexeddb' && db) {
    try {
      await idbWrite('put', STATE_KEY, serialized);
      idbSaved = true;
    } catch {
      degradeFromIndexedDb();
    }
  }

  if (mode === 'memory') return { ok: false, mode };

  if (idbSaved) {
    // Keep a best-effort localStorage backup for recovery if IndexedDB is emptied later.
    localSet(LS_KEY, serialized);
    return { ok: true, mode: 'indexeddb' };
  }

  const localSaved = localSet(LS_KEY, serialized);
  if (localSaved) {
    mode = 'localStorage';
    return { ok: true, mode };
  }
  mode = 'memory';
  return { ok: false, mode };
}

/** Remove the saved state and any archived unreadable copy. */
export async function clearStoredState() {
  if (!initialized) await initStorage();
  if (mode === 'indexeddb' && db) {
    try {
      await idbWrite('delete', STATE_KEY);
    } catch {
      degradeFromIndexedDb();
    }
  }
  localRemove(LS_KEY);
  localRemove(LS_CORRUPT_KEY);
  return true;
}

/** Keep a copy of an unreadable state so a newer app version or a person can inspect it. */
export function archiveCorruptState(raw) {
  try {
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
    if (typeof text === 'string' && text.length > 0 && text.length <= 2_000_000) {
      localSet(LS_CORRUPT_KEY, text);
    }
  } catch {
    // Archiving is best-effort only.
  }
}

/** Parse serialized state. Returns { ok, value } and never throws. */
export function parseStoredRaw(raw) {
  try {
    if (typeof raw === 'string') return { ok: true, value: JSON.parse(raw) };
    if (raw && typeof raw === 'object') return { ok: true, value: raw };
    return { ok: false, value: null };
  } catch {
    return { ok: false, value: null };
  }
}
