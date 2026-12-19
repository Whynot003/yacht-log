// Couche de stockage locale (IndexedDB) : fonctionne hors ligne.
const DB_NAME = 'yacht-log';
const DB_VERSION = 1;
const STORE = 'entries';

const JournalDB = (() => {
  let dbPromise = null;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) {
            const store = db.createObjectStore(STORE, { keyPath: 'id' });
            store.createIndex('timestamp', 'timestamp');
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  async function tx(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const store = transaction.objectStore(STORE);
      const result = fn(store);
      transaction.oncomplete = () => resolve(result && result.result !== undefined ? result.result : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  return {
    add(entry) {
      return tx('readwrite', (store) => store.put(entry));
    },
    delete(id) {
      return tx('readwrite', (store) => store.delete(id));
    },
    clear() {
      return tx('readwrite', (store) => store.clear());
    },
    async getAll() {
      const db = await open();
      return new Promise((resolve, reject) => {
        const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
        req.onsuccess = () => {
          const rows = req.result || [];
          rows.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
          resolve(rows);
        };
        req.onerror = () => reject(req.error);
      });
    },
    async importMany(entries) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE, 'readwrite');
        const store = transaction.objectStore(STORE);
        entries.forEach((e) => store.put(e));
        transaction.oncomplete = () => resolve(entries.length);
        transaction.onerror = () => reject(transaction.error);
      });
    }
  };
})();
