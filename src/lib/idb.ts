/** The one place the app stores anything: a single record in IndexedDB holding the SQLite file. */
const DB_NAME = 'paybill-reconcile';
const STORE = 'snapshot';
const KEY = 'db';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB unavailable'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
    });
  } finally {
    db.close();
  }
}

export async function loadSnapshot(): Promise<Uint8Array | null> {
  try {
    const found = await withStore<Uint8Array | undefined>('readonly', (s) => s.get(KEY));
    return found ?? null;
  } catch {
    return null;
  }
}

/** False when the browser refuses (private window, storage full or blocked): the app then lives in memory only. */
export async function saveSnapshot(bytes: Uint8Array): Promise<boolean> {
  try {
    await withStore('readwrite', (s) => s.put(bytes, KEY));
    return true;
  } catch {
    return false;
  }
}

export async function clearSnapshot(): Promise<void> {
  try {
    await withStore('readwrite', (s) => s.delete(KEY));
  } catch {
    /* nothing stored */
  }
}

/** True when a saved database exists. Cheap enough to ask before the database engine is loaded. */
export async function hasSnapshot(): Promise<boolean> {
  try {
    return (await withStore<number>('readonly', (s) => s.count(KEY))) > 0;
  } catch {
    return false;
  }
}
