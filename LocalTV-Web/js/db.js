// Kleiner IndexedDB-Speicher: „kv“ für Mediathek und Einstellungen, „blobs“ für Bilder.
let pending = null;

function open() {
  pending ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('localtv', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('kv');
      req.result.createObjectStore('blobs');
    };
    req.onsuccess = () => {
      req.result.onclose = () => { pending = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  }).catch(e => { pending = null; throw e; });
  return pending;
}

// iOS kappt die Verbindung manchmal, wenn die App lange im Hintergrund war: einmal neu versuchen.
async function run(store, mode, action, retry = true) {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = action(t.objectStore(store));
      t.oncomplete = () => resolve(req.result);
      t.onerror = t.onabort = () => reject(t.error);
    });
  } catch (e) {
    if (!retry || e?.name === 'QuotaExceededError') throw e;
    pending = null;
    return run(store, mode, action, false);
  }
}

export const dbGet = (store, key) => run(store, 'readonly', s => s.get(key));
export const dbKeys = store => run(store, 'readonly', s => s.getAllKeys());
export const dbSet = (store, key, value) => run(store, 'readwrite', s => s.put(value, key));
export const dbDel = (store, key) => run(store, 'readwrite', s => s.delete(key));
