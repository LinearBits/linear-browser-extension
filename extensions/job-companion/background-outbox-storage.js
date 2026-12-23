// Storage access, cross-worker locking, and dead-letter persistence for background-outbox.js.
// Concatenated into background.bundle.js before background-outbox.js.

import { isRecord, uniqueId } from './background-helpers.js';
import {
  checkOutboxCapacity,
  coalesceOperation,
  operationKey,
} from './background-outbox-ops.js';

export function createOutboxStorage(deps) {
  const {
    extensionApi,
    OUTBOX_KEY,
    OUTBOX_LOCK_KEY,
    DEAD_LETTER_KEY,
    SYNC_KEY,
    MAX_DEAD_LETTER_ITEMS,
    OUTBOX_LOCK_TTL_MS,
    OUTBOX_LOCK_WAIT_MS,
    ExtensionStateError,
  } = deps;

  /** In-memory serialization for a single service-worker lifetime; paired with a storage lock across SW restarts. */
  let outboxLock = Promise.resolve();
  let pendingSubmissionLock = Promise.resolve();

  function appendDeadLetter(deadLetters, operation) {
    const index = deadLetters.findIndex((item) => operationKey(item) === operationKey(operation));
    if (index >= 0) {
      const existing = deadLetters[index];
      const merged = coalesceOperation(existing, operation);
      deadLetters[index] = {
        ...merged,
        attempts: Math.max(Number(existing.attempts || 0), Number(operation.attempts || 0)),
        terminal: true,
        paused: false,
        pauseReason: '',
        terminalAt: operation.terminalAt || existing.terminalAt,
        terminalStatus: Number(operation.terminalStatus || existing.terminalStatus || 0),
        terminalReason: operation.terminalReason || existing.terminalReason,
        nextAttemptAt: null,
        lastBackoffMs: 0,
        lastError: operation.lastError || existing.lastError,
        lastErrorCode: operation.lastErrorCode || existing.lastErrorCode,
        ...(operation.conflict ? { conflict: operation.conflict } : {}),
      };
      if (!operation.conflict && deadLetters[index].terminalReason !== 'conflict') {
        delete deadLetters[index].conflict;
      }
      return true;
    }
    if (deadLetters.length >= MAX_DEAD_LETTER_ITEMS) return false;
    deadLetters.push(operation);
    return true;
  }

  async function acquireStorageOutboxLock() {
    const lockId = uniqueId();
    const deadline = Date.now() + OUTBOX_LOCK_WAIT_MS;
    while (Date.now() < deadline) {
      const stored = await extensionApi.storage.local.get(OUTBOX_LOCK_KEY);
      const existing = isRecord(stored[OUTBOX_LOCK_KEY]) ? stored[OUTBOX_LOCK_KEY] : null;
      if (!existing || !Number(existing.expiresAt) || Number(existing.expiresAt) < Date.now()) {
        await extensionApi.storage.local.set({
          [OUTBOX_LOCK_KEY]: { id: lockId, expiresAt: Date.now() + OUTBOX_LOCK_TTL_MS },
        });
        const verify = await extensionApi.storage.local.get(OUTBOX_LOCK_KEY);
        if (verify[OUTBOX_LOCK_KEY]?.id === lockId) return lockId;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    throw new ExtensionStateError(
      'Could not acquire the offline queue lock. Try again shortly.',
      'outbox_lock',
      503,
    );
  }

  async function releaseStorageOutboxLock(lockId) {
    const stored = await extensionApi.storage.local.get(OUTBOX_LOCK_KEY);
    if (stored[OUTBOX_LOCK_KEY]?.id === lockId) {
      await extensionApi.storage.local.remove?.(OUTBOX_LOCK_KEY);
      if (!extensionApi.storage.local.remove) {
        await extensionApi.storage.local.set({ [OUTBOX_LOCK_KEY]: null });
      }
    }
  }

  function withOutboxLock(task) {
    const runWithStorageLock = async () => {
      const lockId = await acquireStorageOutboxLock();
      try {
        return await task(lockId);
      } finally {
        await releaseStorageOutboxLock(lockId).catch(() => {});
      }
    };
    if (typeof globalThis.navigator?.locks?.request === 'function') {
      return globalThis.navigator.locks.request(OUTBOX_LOCK_KEY, () =>
        task(`weblock-${Date.now()}-${Math.random().toString(36).slice(2)}`),
      );
    }
    const run = outboxLock.then(runWithStorageLock, runWithStorageLock);
    outboxLock = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function withPendingSubmissionLock(task) {
    const run = pendingSubmissionLock.then(task, task);
    pendingSubmissionLock = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function readOutbox() {
    const stored = await extensionApi.storage.local.get(OUTBOX_KEY);
    return Array.isArray(stored[OUTBOX_KEY]) ? stored[OUTBOX_KEY] : [];
  }

  async function writeOutbox(outbox) {
    checkOutboxCapacity(Array.isArray(outbox) ? outbox.length : Infinity, deps);
    await extensionApi.storage.local.set({ [OUTBOX_KEY]: outbox });
  }

  async function readDeadLetters() {
    const stored = await extensionApi.storage.local.get(DEAD_LETTER_KEY);
    return Array.isArray(stored[DEAD_LETTER_KEY]) ? stored[DEAD_LETTER_KEY] : [];
  }

  async function writeDeadLetters(deadLetters) {
    if (!Array.isArray(deadLetters) || deadLetters.length > MAX_DEAD_LETTER_ITEMS) {
      throw new ExtensionStateError(
        'Dead-letter storage is full. No failed update was discarded.',
        'dead_letter_full',
        507,
      );
    }
    await extensionApi.storage.local.set({ [DEAD_LETTER_KEY]: deadLetters });
  }

  async function updateLastSync(next) {
    const stored = await extensionApi.storage.local.get(SYNC_KEY);
    const current = isRecord(stored[SYNC_KEY]) ? stored[SYNC_KEY] : {};
    const value = { ...current, ...next };
    await extensionApi.storage.local.set({ [SYNC_KEY]: value });
    return value;
  }

  return {
    appendDeadLetter,
    withOutboxLock,
    withPendingSubmissionLock,
    readOutbox,
    writeOutbox,
    readDeadLetters,
    writeDeadLetters,
    updateLastSync,
  };
}
