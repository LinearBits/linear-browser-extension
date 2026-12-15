// The connection token is kept encrypted at rest: AES-GCM under a
// non-extractable WebCrypto key that only this service worker's IndexedDB
// holds. chrome.storage.local, which content scripts can read, only ever sees
// the ciphertext.

const TOKEN_VAULT_DB = 'linear-job-companion-vault';
const TOKEN_VAULT_STORE = 'keys';
const TOKEN_VAULT_KEY_ID = 'connection-token-v1';

function tokenVaultBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function tokenVaultBytes(base64) {
  return Uint8Array.from(atob(String(base64 || '')), (char) => char.charCodeAt(0));
}

function tokenVaultRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function tokenVaultTransaction(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed.'));
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted.'));
  });
}

/** The key could not be loaded (IndexedDB failed): the token may be fine, so keep its ciphertext. */
export class TokenVaultUnavailableError extends Error {
  constructor(cause) {
    super('The connection key is unavailable right now.');
    this.name = 'TokenVaultUnavailableError';
    this.cause = cause;
  }
}

export function isSealedToken(value) {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    value.v === 1 &&
    typeof value.iv === 'string' &&
    typeof value.data === 'string'
  );
}

export function createTokenVault({
  indexedDb = globalThis.indexedDB,
  subtle = globalThis.crypto?.subtle,
} = {}) {
  let keyPromise = null;
  let memo = { iv: '', data: '', token: '' };

  async function openDatabase() {
    const request = indexedDb.open(TOKEN_VAULT_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(TOKEN_VAULT_STORE);
    return tokenVaultRequest(request);
  }

  async function readStoredKey(db) {
    const transaction = db.transaction(TOKEN_VAULT_STORE, 'readonly');
    return tokenVaultRequest(transaction.objectStore(TOKEN_VAULT_STORE).get(TOKEN_VAULT_KEY_ID));
  }

  function generateKey() {
    return subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function loadKey() {
    // Without IndexedDB the key lives only as long as this worker: the token
    // then has to be paired again after a restart, but never sits in plain text.
    if (!indexedDb?.open) return generateKey();
    const db = await openDatabase();
    try {
      const existing = await readStoredKey(db);
      if (existing) return existing;
      const key = await generateKey();
      try {
        const transaction = db.transaction(TOKEN_VAULT_STORE, 'readwrite');
        const done = tokenVaultTransaction(transaction);
        transaction.objectStore(TOKEN_VAULT_STORE).add(key, TOKEN_VAULT_KEY_ID);
        await done;
        return key;
      } catch {
        // Another context created the key first: use that one.
        const winner = await readStoredKey(db);
        if (winner) return winner;
        throw new Error('Could not store the connection key.');
      }
    } finally {
      db.close?.();
    }
  }

  function key() {
    if (!keyPromise) {
      keyPromise = loadKey().catch((error) => {
        keyPromise = null;
        throw error;
      });
    }
    return keyPromise;
  }

  async function seal(token) {
    const text = String(token || '');
    if (!text) return null;
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const cipher = await subtle.encrypt(
      { name: 'AES-GCM', iv },
      await key(),
      new TextEncoder().encode(text),
    );
    const sealed = { v: 1, iv: tokenVaultBase64(iv), data: tokenVaultBase64(new Uint8Array(cipher)) };
    memo = { iv: sealed.iv, data: sealed.data, token: text };
    return sealed;
  }

  /**
   * The token, or null when it cannot be decrypted (the key that sealed it is
   * gone: the user pairs again). Throws TokenVaultUnavailableError when the
   * key itself cannot be loaded right now.
   */
  async function open(sealed) {
    if (!isSealedToken(sealed)) return null;
    if (sealed.iv === memo.iv && sealed.data === memo.data) return memo.token;
    let cryptoKey;
    try {
      cryptoKey = await key();
    } catch (error) {
      throw new TokenVaultUnavailableError(error);
    }
    try {
      const plain = await subtle.decrypt(
        { name: 'AES-GCM', iv: tokenVaultBytes(sealed.iv) },
        cryptoKey,
        tokenVaultBytes(sealed.data),
      );
      const token = new TextDecoder().decode(plain);
      memo = { iv: sealed.iv, data: sealed.data, token };
      return token;
    } catch {
      return null;
    }
  }

  return { available: Boolean(subtle), seal, open };
}
