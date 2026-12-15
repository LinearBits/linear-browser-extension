// A minimal IndexedDB for Node tests: the service worker's token key survives
// a simulated worker restart, and tests can read the sealed token back.
import { createTokenVault } from '../background-token-vault.js';

const databases = new Map();

function later(fn) {
  queueMicrotask(fn);
}

class FakeDatabase {
  constructor() {
    this.stores = new Map();
  }

  createObjectStore(name) {
    this.stores.set(name, new Map());
  }

  transaction(name) {
    const store = this.stores.get(name);
    const transaction = { oncomplete: null, onerror: null, onabort: null };
    transaction.objectStore = () => ({
      get(key) {
        const request = { onsuccess: null, onerror: null };
        later(() => {
          request.result = store.get(key);
          request.onsuccess?.();
        });
        return request;
      },
      add(value, key) {
        const request = { onsuccess: null, onerror: null };
        later(() => {
          if (store.has(key)) {
            request.error = transaction.error = new Error('ConstraintError');
            request.onerror?.();
            transaction.onerror?.();
            return;
          }
          store.set(key, value);
          request.result = key;
          request.onsuccess?.();
          later(() => transaction.oncomplete?.());
        });
        return request;
      },
    });
    return transaction;
  }

  close() {}
}

export const fakeIndexedDb = {
  open(name) {
    const request = { onsuccess: null, onerror: null, onupgradeneeded: null };
    later(() => {
      let db = databases.get(name);
      const fresh = !db;
      if (fresh) {
        db = new FakeDatabase();
        databases.set(name, db);
      }
      request.result = db;
      if (fresh) request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  },
};

/** Drops every stored key, as if the profile's IndexedDB was cleared. */
export function clearFakeIndexedDb() {
  databases.clear();
}

if (!globalThis.indexedDB) globalThis.indexedDB = fakeIndexedDb;

/** The connection token as the extension would read it from chrome.storage.local. */
export async function storedToken(storage) {
  const settings = storage?.linearJobSettings;
  if (!settings) return undefined;
  if (settings.tokenCipher) {
    return (await createTokenVault({ indexedDb: fakeIndexedDb }).open(settings.tokenCipher)) ?? undefined;
  }
  return settings.connectionToken;
}
