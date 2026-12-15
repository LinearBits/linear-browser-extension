import {
  STATUS_RANK,
  boundedText,
  fitDetectionBudget,
  isRecord,
  matchFields,
  normalizeStatus,
  uniqueId,
  validLifecycleStatus,
} from './background-helpers.js';

export function operationKey(operation) {
  return boundedText(operation?.payload?.canonicalUrl || operation?.payload?.url, 2048);
}

export function coalesceOperation(existing, incoming) {
  const existingPayload = isRecord(existing.payload) ? existing.payload : {};
  const incomingPayload = isRecord(incoming.payload) ? incoming.payload : {};
  const existingDetection = isRecord(existingPayload.detection) ? existingPayload.detection : {};
  const incomingDetection = isRecord(incomingPayload.detection) ? incomingPayload.detection : {};
  const existingStatus = validLifecycleStatus(existingPayload.status) || 'saved';
  const incomingStatus = validLifecycleStatus(incomingPayload.status) || 'saved';
  const status =
    incomingDetection.evidence === 'status-override'
      ? incomingStatus
      : (STATUS_RANK[incomingStatus] ?? 0) >= (STATUS_RANK[existingStatus] ?? 0)
        ? incomingStatus
        : existingStatus;
  const existingInsights = isRecord(existingDetection.insights) ? existingDetection.insights : {};
  const incomingInsights = isRecord(incomingDetection.insights) ? incomingDetection.insights : {};
  const payload = {
    ...existingPayload,
    ...incomingPayload,
    clientEventId: existing.id,
    status,
    detection: {
      ...existingDetection,
      ...incomingDetection,
      ...((Object.keys(existingInsights).length || Object.keys(incomingInsights).length) && {
        insights: { ...existingInsights, ...incomingInsights },
      }),
    },
  };
  if (existingPayload.refreshOnly !== true || incomingPayload.refreshOnly !== true) {
    delete payload.refreshOnly;
  }
  for (const key of ['title', 'company', 'location', 'description']) {
    if (!incomingPayload[key] && existingPayload[key]) payload[key] = existingPayload[key];
  }
  if (status === 'applied') {
    payload.appliedAt =
      existingPayload.appliedAt || incomingPayload.appliedAt || new Date().toISOString();
  } else if (status === 'saved') {
    delete payload.appliedAt;
  } else if (incomingPayload.appliedAt || existingPayload.appliedAt) {
    payload.appliedAt = incomingPayload.appliedAt || existingPayload.appliedAt;
  }
  fitDetectionBudget(payload.detection);
  // A write may have landed even if its acknowledgment was lost. Reusing its
  // ID for changed data would return the prior result without applying the edit.
  if (JSON.stringify(payload) !== JSON.stringify(existingPayload)) {
    payload.clientEventId = uniqueId();
  }
  const authenticationPaused = existing?.paused && existing.pauseReason === 'authentication';
  const terminal = Boolean(existing?.terminal);
  return {
    ...existing,
    id: payload.clientEventId,
    payload,
    terminal,
    paused: authenticationPaused,
    pauseReason: authenticationPaused ? 'authentication' : '',
    nextAttemptAt: authenticationPaused || terminal ? null : 0,
    lastBackoffMs: authenticationPaused || terminal ? existing.lastBackoffMs : 0,
    lastError: authenticationPaused || terminal ? existing.lastError : '',
    lastErrorCode: authenticationPaused || terminal ? existing.lastErrorCode : '',
    coalescedCount: Math.max(0, Number(existing.coalescedCount || 0)) + 1,
    updatedAt: new Date().toISOString(),
  };
}

export function operationForRetry(operation) {
  const {
    deadLetterOverflow: _deadLetterOverflow,
    pauseReason: _pauseReason,
    terminalAt: _terminalAt,
    terminalReason: _terminalReason,
    terminalStatus: _terminalStatus,
    ...rest
  } = operation;
  return {
    ...rest,
    attempts: 0,
    terminal: false,
    paused: false,
    pauseReason: '',
    nextAttemptAt: 0,
    lastBackoffMs: 0,
    lastError: '',
    lastErrorCode: '',
    updatedAt: new Date().toISOString(),
  };
}

export function createOutboxController(deps) {
  const {
    extensionApi,
    OUTBOX_KEY,
    OUTBOX_LOCK_KEY,
    DEAD_LETTER_KEY,
    SYNC_KEY,
    MAX_OUTBOX_ITEMS,
    MAX_DEAD_LETTER_ITEMS,
    RETRY_BASE_MS,
    RETRY_MAX_MS,
    MAX_RETRY_ATTEMPTS,
    OUTBOX_LOCK_TTL_MS,
    OUTBOX_LOCK_WAIT_MS,
    ExtensionStateError,
    getSettings,
    connectionIsCurrent = async () => true,
    requireCurrentConnection,
    applicationPayload,
    deliver,
    cacheStatus,
  } = deps;

  let flushPromise = null;
  let flushForced = false;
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
      };
      return true;
    }
    if (deadLetters.length >= MAX_DEAD_LETTER_ITEMS) return false;
    deadLetters.push(operation);
    return true;
  }

  function retryDelay(attempts) {
    const exponent = Math.min(8, Math.max(0, Number(attempts || 1) - 1));
    const base = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** exponent);
    const jitter = 0.75 + Math.random() * 0.5;
    return Math.min(RETRY_MAX_MS, Math.max(5_000, Math.round(base * jitter)));
  }

  // Only 401 means the token is revoked or expired. A 403 (insufficient_scope
  // or otherwise) is a rejected request for review, not a connection to pause on.
  function scopeDenied(error) {
    return Number(error?.status || 0) === 403 && error?.code === 'insufficient_scope';
  }

  function retryError(error) {
    const status = Number(error?.status || 0);
    if (scopeDenied(error)) {
      return {
        code: 'insufficient_scope',
        message: 'This connection is not allowed to sync this update; re-pair from Linear Job.',
      };
    }
    if (status === 401) return { code: 'authentication', message: 'Reconnect Linear Job.' };
    if (status === 408) return { code: 'timeout', message: 'Request timed out; retry scheduled.' };
    if (status === 429) return { code: 'rate_limited', message: 'Service is busy; retry scheduled.' };
    if (status >= 500) return { code: 'server', message: 'Service unavailable; retry scheduled.' };
    if (status >= 400) return { code: 'request', message: 'Request rejected; review required.' };
    return { code: 'network', message: 'Network unavailable; retry scheduled.' };
  }

  function retryDisposition(error, attempts) {
    const status = Number(error?.status || 0);
    if (status === 401) return 'authentication';
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) return 'terminal';
    if (attempts >= MAX_RETRY_ATTEMPTS) return 'terminal';
    return 'retry';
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

  async function renewStorageOutboxLock(lockId) {
    if (!lockId) return;
    const stored = await extensionApi.storage.local.get(OUTBOX_LOCK_KEY);
    if (stored[OUTBOX_LOCK_KEY]?.id === lockId) {
      await extensionApi.storage.local.set({
        [OUTBOX_LOCK_KEY]: { id: lockId, expiresAt: Date.now() + OUTBOX_LOCK_TTL_MS },
      });
    }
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
      return globalThis.navigator.locks.request(OUTBOX_LOCK_KEY, () => runWithStorageLock());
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
    if (!Array.isArray(outbox) || outbox.length > MAX_OUTBOX_ITEMS) {
      throw new ExtensionStateError(
        `The offline queue is full (${MAX_OUTBOX_ITEMS} updates). Reconnect, then retry from Job Companion before saving more jobs.`,
        'outbox_full',
        507,
      );
    }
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

  async function hasPendingWrite(job) {
    const key = boundedText(job?.canonicalUrl, 2048);
    if (!key) return false;
    const outbox = await readOutbox();
    return outbox.some((operation) => !operation?.terminal && operationKey(operation) === key);
  }

  async function enqueue(job, status, evidence, connection, options = {}) {
    return withOutboxLock(async () => {
      await requireCurrentConnection(connection);
      const id = uniqueId();
      const payload = applicationPayload(job, status, evidence, id, options);
      const outbox = await readOutbox();
      const timestamp = new Date().toISOString();
      const operation = {
        id,
        kind: 'application-upsert',
        payload,
        attempts: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
        lastAttemptAt: null,
        nextAttemptAt: 0,
        lastBackoffMs: 0,
        lastError: '',
        lastErrorCode: '',
        coalescedCount: 0,
        terminal: false,
        paused: false,
        pauseReason: '',
      };
      const key = operationKey(operation);
      const existingIndex = key ? outbox.findIndex((item) => operationKey(item) === key) : -1;
      if (existingIndex < 0 && outbox.length >= MAX_OUTBOX_ITEMS) {
        throw new ExtensionStateError(
          `The offline queue is full (${MAX_OUTBOX_ITEMS} updates). Reconnect, then retry from Job Companion before saving more jobs.`,
          'outbox_full',
          507,
        );
      }
      const queuedOperation =
        existingIndex >= 0 ? coalesceOperation(outbox[existingIndex], operation) : operation;
      if (existingIndex >= 0) outbox[existingIndex] = queuedOperation;
      else outbox.push(queuedOperation);
      await writeOutbox(outbox);
      await cacheStatus(
        {
          canonicalUrl: payload.canonicalUrl,
          fingerprint: payload.detection.fingerprint,
          title: queuedOperation.payload.title,
          company: queuedOperation.payload.company,
          location: queuedOperation.payload.location,
        },
        queuedOperation.payload.status,
        { queued: true },
      );
      return queuedOperation;
    });
  }

  async function resumeAuthenticationOperations() {
    return withOutboxLock(async () => {
      const outbox = await readOutbox();
      let resumed = 0;
      const next = outbox.map((operation) => {
        if (!operation?.paused || operation.pauseReason !== 'authentication') return operation;
        resumed += 1;
        return {
          ...operation,
          attempts: 0,
          paused: false,
          pauseReason: '',
          nextAttemptAt: 0,
          lastBackoffMs: 0,
          lastError: '',
          lastErrorCode: '',
          updatedAt: new Date().toISOString(),
        };
      });
      if (resumed) await writeOutbox(next);
      return resumed;
    });
  }

  async function updateLastSync(next) {
    const stored = await extensionApi.storage.local.get(SYNC_KEY);
    const current = isRecord(stored[SYNC_KEY]) ? stored[SYNC_KEY] : {};
    const value = { ...current, ...next };
    await extensionApi.storage.local.set({ [SYNC_KEY]: value });
    return value;
  }

  async function retryDeadLetters() {
    return withOutboxLock(async () => {
      const outbox = await readOutbox();
      const deadLetters = await readDeadLetters();
      let restored = 0;
      const active = outbox.map((operation) => {
        if (!operation?.terminal) return operation;
        restored += 1;
        return operationForRetry(operation);
      });
      const remainingDeadLetters = [];
      for (const deadLetter of deadLetters) {
        const key = operationKey(deadLetter);
        const existingIndex = key
          ? active.findIndex((operation) => operationKey(operation) === key)
          : -1;
        if (existingIndex >= 0) {
          const current = active[existingIndex];
          const currentTs = Date.parse(String(current?.updatedAt || current?.createdAt || ''));
          const deadTs = Date.parse(
            String(deadLetter?.updatedAt || deadLetter?.terminalAt || deadLetter?.createdAt || ''),
          );
          const deadIsNewer =
            Number.isFinite(deadTs) && (!Number.isFinite(currentTs) || deadTs > currentTs);
          const merged = deadIsNewer
            ? coalesceOperation(current, deadLetter)
            : coalesceOperation(deadLetter, current);
          active[existingIndex] = operationForRetry(merged);
          restored += 1;
          continue;
        }
        if (active.length >= MAX_OUTBOX_ITEMS) {
          remainingDeadLetters.push(deadLetter);
          continue;
        }
        active.push(operationForRetry(deadLetter));
        restored += 1;
      }
      await writeOutbox(active);
      await writeDeadLetters(remainingDeadLetters);
      return {
        restored,
        remainingDeadLetters: remainingDeadLetters.length,
        queueCount: active.length,
        overflow: remainingDeadLetters.length > 0,
      };
    });
  }

  async function flushOutbox(force = false) {
    if (flushPromise) {
      // A non-forced run in flight still defers backed-off operations, so an explicit
      // retry has to wait for it and then start a genuine forced pass.
      if (!force || flushForced) return flushPromise;
      return flushPromise.catch(() => {}).then(() => flushOutbox(true));
    }
    const run = (async () => {
      const startedNow = Date.now();
      const attemptedAt = new Date(startedNow).toISOString();
      const triedIds = new Set();
      let delivered = 0;
      let attempted = 0;
      let failed = 0;
      let deadLettered = 0;
      let deadLetterOverflow = 0;
      let unavailable = false;
      let runSettings = null;

      for (;;) {
        const claim = await withOutboxLock(async () => {
          const outbox = await readOutbox();
          const deadLetters = await readDeadLetters();
          const settings = await getSettings();
          if (runSettings && !(await connectionIsCurrent(runSettings))) {
            return { aborted: true };
          }
          if (!settings.connectionToken) {
            const unresolved = outbox.length + deadLetters.length;
            await updateLastSync({
              state: 'disconnected',
              attemptedAt,
              delivered: 0,
              remaining: unresolved,
              deadLettered: deadLetters.length,
            });
            return {
              done: {
                delivered: 0,
                remaining: unresolved,
                attempted: 0,
                deferred: outbox.length,
                connected: false,
                paused: outbox.filter((operation) => operation?.paused).length,
                deadLettered: deadLetters.length,
              },
            };
          }
          runSettings = settings;
          const now = Date.now();
          let nextOp = null;
          if (!unavailable) {
            for (const operation of outbox) {
              if (!operation || triedIds.has(operation.id)) continue;
              if (operation.terminal || operation.paused) continue;
              if (!force && Number(operation.nextAttemptAt || 0) > now) continue;
              nextOp = operation;
              break;
            }
          }
          if (!nextOp) {
            const paused = outbox.filter((operation) => operation?.paused).length;
            const deferred = outbox.filter((operation) => operation && !triedIds.has(operation.id)).length;
            const unresolved = outbox.length + deadLetters.length;
            const state =
              deadLetters.length || deadLetterOverflow
                ? 'attention'
                : paused
                  ? 'authentication'
                  : outbox.length === 0
                    ? 'ok'
                    : failed
                      ? delivered
                        ? 'partial'
                        : 'retrying'
                      : 'deferred';
            await updateLastSync({
              state,
              attemptedAt,
              ...(delivered > 0 ? { succeededAt: new Date().toISOString() } : {}),
              delivered,
              remaining: unresolved,
              deadLettered: deadLetters.length + deadLetterOverflow,
            });
            return {
              done: {
                delivered,
                remaining: unresolved,
                attempted,
                deferred,
                connected: true,
                paused,
                deadLettered: deadLetters.length + deadLetterOverflow,
                deadLetterOverflow,
              },
            };
          }
          triedIds.add(nextOp.id);
          return { operation: nextOp, settings };
        });

        if (claim.done) return claim.done;
        if (claim.aborted) {
          return {
            delivered,
            remaining: 0,
            attempted,
            deferred: 0,
            connected: true,
            paused: 0,
            deadLettered,
            deadLetterOverflow,
          };
        }

        const { operation, settings } = claim;
        attempted += 1;
        let body = null;
        let deliveryError = null;
        // Execute slow network delivery OUTSIDE OUTBOX_LOCK_KEY so concurrent saves and
        // status lookups are never blocked by a 30s timeout.
        try {
          body = await deliver(operation, settings);
        } catch (error) {
          deliveryError = error;
        }

        const committed = await withOutboxLock(async () => {
          if (!(await connectionIsCurrent(settings))) {
            return { aborted: true };
          }
          const outbox = await readOutbox();
          let deadLetters = await readDeadLetters();
          const idx = outbox.findIndex((item) => item?.id === operation.id);

          if (!deliveryError) {
            delivered += 1;
            if (idx >= 0) {
              outbox.splice(idx, 1);
              await writeOutbox(outbox);
            }
            const deliveredKey = operationKey(operation);
            const hasNewerPending =
              Boolean(deliveredKey) && outbox.some((item) => operationKey(item) === deliveredKey);
            if (idx >= 0 && !hasNewerPending) {
              if (deliveredKey && deadLetters.length) {
                const filtered = deadLetters.filter((item) => operationKey(item) !== deliveredKey);
                if (filtered.length !== deadLetters.length) {
                  deadLetters = filtered;
                  await writeDeadLetters(deadLetters);
                }
              }
              const status = normalizeStatus(body);
              await cacheStatus(
                {
                  canonicalUrl: operation.payload.canonicalUrl,
                  fingerprint: operation.payload.detection.fingerprint,
                  title: operation.payload.title,
                  company: operation.payload.company,
                  location: operation.payload.location,
                },
                status,
                { queued: false, offline: false, ...matchFields(body) },
              );
            }
            return { aborted: false };
          }

          if (deliveryError?.code === 'connection_changed') {
            return { aborted: true };
          }
          failed += 1;
          if (idx < 0) {
            // Operation was already removed or coalesced into a newer edit while in flight.
            return { aborted: false };
          }
          const currentOp = outbox[idx];
          const attempts = Math.max(0, Number(currentOp.attempts || 0)) + 1;
          const retry = retryError(deliveryError);
          const disposition = retryDisposition(deliveryError, attempts);
          const failedOperation = {
            ...currentOp,
            attempts,
            updatedAt: attemptedAt,
            lastAttemptAt: attemptedAt,
            lastError: retry.message,
            lastErrorCode: retry.code,
          };
          if (disposition === 'authentication') {
            outbox[idx] = {
              ...failedOperation,
              paused: true,
              pauseReason: 'authentication',
              nextAttemptAt: null,
              lastBackoffMs: 0,
            };
            await writeOutbox(outbox);
            return { aborted: false };
          }
          if (disposition === 'terminal') {
            const terminalOperation = {
              ...failedOperation,
              terminal: true,
              terminalAt: attemptedAt,
              terminalStatus: Number(deliveryError?.status || 0),
              terminalReason:
                Number(deliveryError?.status || 0) >= 400 && Number(deliveryError?.status || 0) < 500
                  ? 'permanent-response'
                  : 'retry-exhausted',
              nextAttemptAt: null,
              lastBackoffMs: 0,
            };
            if (appendDeadLetter(deadLetters, terminalOperation)) {
              deadLettered += 1;
              outbox.splice(idx, 1);
            } else {
              deadLetterOverflow += 1;
              outbox[idx] = { ...terminalOperation, deadLetterOverflow: true };
            }
            await writeDeadLetters(deadLetters);
            await writeOutbox(outbox);
            await cacheStatus(
              {
                canonicalUrl: operation.payload.canonicalUrl,
                fingerprint: operation.payload.detection.fingerprint,
                title: operation.payload.title,
                company: operation.payload.company,
                location: operation.payload.location,
              },
              operation.payload.status,
              { queued: false, failed: true },
            );
            return { aborted: false };
          }
          const backoff = retryDelay(attempts);
          outbox[idx] = {
            ...failedOperation,
            nextAttemptAt: Date.now() + backoff,
            lastBackoffMs: backoff,
          };
          await writeOutbox(outbox);
          unavailable = true;
          return { aborted: false };
        });

        if (committed.aborted) {
          return {
            delivered,
            remaining: 0,
            attempted,
            deferred: 0,
            connected: true,
            paused: 0,
            deadLettered,
            deadLetterOverflow,
          };
        }
      }
    })();
    flushForced = force;
    flushPromise = run.finally(() => {
      flushPromise = null;
      flushForced = false;
    });
    return flushPromise;
  }

  return {
    withOutboxLock,
    withPendingSubmissionLock,
    readOutbox,
    writeOutbox,
    readDeadLetters,
    writeDeadLetters,
    hasPendingWrite,
    enqueue,
    resumeAuthenticationOperations,
    updateLastSync,
    retryDeadLetters,
    flushOutbox,
  };
}
