import {
  STATUS_RANK,
  boundedText,
  fitDetectionBudget,
  isRecord,
  uniqueId,
  validLifecycleStatus,
} from './background-helpers.js';
import {
  PATCH_KIND,
  coalescePatchOperation,
  fitPayloadBudget,
  patchKey,
  samePatchTarget,
} from './background-sync-model.js';

export function operationKey(operation) {
  if (operation?.kind === PATCH_KIND) return patchKey(operation.payload);
  return boundedText(operation?.payload?.canonicalUrl || operation?.payload?.url, 2048);
}

export function checkOutboxCapacity(size, { MAX_OUTBOX_ITEMS, ExtensionStateError }) {
  if (size > MAX_OUTBOX_ITEMS) {
    throw new ExtensionStateError(
      `The offline queue is full (${MAX_OUTBOX_ITEMS} updates). Reconnect, then retry from Job Companion before saving more jobs.`,
      'outbox_full',
      507,
    );
  }
}

export function queueOperation(outbox, { kind, payload, id = uniqueId() }, limits) {
  const now = new Date().toISOString();
  const operation = {
    id, kind, payload,
    attempts: 0,
    createdAt: now,
    updatedAt: now,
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
  const index = outbox.findIndex((item) =>
    kind === PATCH_KIND
      ? item?.kind === PATCH_KIND && !item.terminal && samePatchTarget(item.payload, payload)
      : key && operationKey(item) === key,
  );
  if (index >= 0) {
    const merged = coalesceOperation(outbox[index], operation);
    outbox[index] = merged;
    return merged;
  }
  checkOutboxCapacity(outbox.length + 1, limits);
  outbox.push(operation);
  return operation;
}

export function operationJob(operation) {
  const payload = isRecord(operation?.payload) ? operation.payload : {};
  return {
    canonicalUrl: payload.canonicalUrl,
    fingerprint: payload.detection?.fingerprint || payload.fingerprint,
    title: payload.title,
    company: payload.company,
    location: payload.location,
  };
}

export function operationStatus(operation) {
  return operation?.kind === PATCH_KIND
    ? validLifecycleStatus(operation.payload?.patch?.status)
    : operation?.payload?.status;
}

export function coalesceOperation(existing, incoming) {
  if (existing?.kind === PATCH_KIND) return coalescePatchOperation(existing, incoming);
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
  if (incomingPayload.resumeChosen && !incomingPayload.resumeVariantId) delete payload.resumeVariantId;
  // The earliest queued edit decides which server version the capture builds on.
  if (existingPayload.observedUpdatedAt) payload.observedUpdatedAt = existingPayload.observedUpdatedAt;
  if (status === 'applied') {
    payload.appliedAt =
      existingPayload.appliedAt || incomingPayload.appliedAt || new Date().toISOString();
  } else if (status === 'saved') {
    delete payload.appliedAt;
  } else if (incomingPayload.appliedAt || existingPayload.appliedAt) {
    payload.appliedAt = incomingPayload.appliedAt || existingPayload.appliedAt;
  }
  fitDetectionBudget(payload.detection);
  fitPayloadBudget(payload);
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
    autoMerges: _autoMerges,
    conflict: _conflict,
    deadLetterOverflow: _deadLetterOverflow,
    failingMs: _failingMs,
    firstFailedAt: _firstFailedAt,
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

export function retryDelay(attempts, { baseMs, maxMs }) {
  const exponent = Math.min(8, Math.max(0, Number(attempts || 1) - 1));
  const base = Math.min(maxMs, baseMs * 2 ** exponent);
  const jitter = 0.75 + Math.random() * 0.5;
  return Math.min(maxMs, Math.max(5_000, Math.round(base * jitter)));
}

// Only 401 means the token is revoked or expired. A 403 (insufficient_scope
// or otherwise) is a rejected request for review, not a connection to pause on.
export function scopeDenied(error) {
  return Number(error?.status || 0) === 403 && error?.code === 'insufficient_scope';
}

/** The code of an update the plan's job limit refused. */
export const USAGE_LIMIT = 'usage_limit';

export function retryError(error) {
  const status = Number(error?.status || 0);
  if (scopeDenied(error)) {
    return {
      code: 'insufficient_scope',
      message: 'This connection is not allowed to sync this update; re-pair from Linear Jobs.',
    };
  }
  if (status === 401) return { code: 'authentication', message: 'Reconnect Linear Jobs.' };
  if (status === 408) return { code: 'timeout', message: 'Request timed out; retry scheduled.' };
  if (status === 429) return { code: 'rate_limited', message: 'Service is busy; retry scheduled.' };
  if (status >= 500) return { code: 'server', message: 'Service unavailable; retry scheduled.' };
  if (status === 402 && error?.body?.reason === 'usage_limit_reached') {
    return { code: USAGE_LIMIT, message: 'Job limit reached. Upgrade to Pro, or retry after it resets.' };
  }
  if (status >= 400) return { code: 'request', message: 'Request rejected; review required.' };
  return { code: 'network', message: 'Network unavailable; retry scheduled.' };
}

const FAILING_GAP_SLACK_MS = 15 * 60 * 1000;

/**
 * How long a write has been failing while the browser was up and online. A gap
 * between attempts longer than the scheduled backoff (Chrome closed, the
 * machine asleep or offline) counts only as that backoff plus some slack.
 * Writes queued before this was tracked fall back to the wall clock.
 */
export function onlineFailingMs(operation, attemptedAt, { baseMs }) {
  if (!operation?.firstFailedAt) return 0;
  const at = Date.parse(String(attemptedAt || '')) || Date.now();
  if (!Number.isFinite(Number(operation.failingMs))) {
    return Math.max(0, at - (Date.parse(String(operation.firstFailedAt)) || at));
  }
  const last = Date.parse(String(operation.lastAttemptAt || '')) || at;
  const expected = Math.max(Number(operation.lastBackoffMs) || 0, baseMs) + FAILING_GAP_SLACK_MS;
  return Math.max(0, Number(operation.failingMs)) + Math.min(Math.max(0, at - last), expected);
}

// Only a real 4xx answer is permanent. Network errors, timeouts, 429 and 5xx
// retry for a week of online failing time (and at least maxAttempts times) before parking.
export function retryDisposition(error, attempts, failingMs, { maxAttempts, windowMs }) {
  const status = Number(error?.status || 0);
  if (status === 401) return 'authentication';
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return 'terminal';
  if (attempts >= maxAttempts && Number(failingMs || 0) >= windowMs) return 'terminal';
  return 'retry';
}

export function browserOffline() {
  return globalThis.navigator?.onLine === false;
}

// The stage a queued PATCH will set outranks what a capture records.
export function queuedStage(outbox, canonicalUrl) {
  if (!canonicalUrl) return '';
  const pending = outbox.find(
    (item) =>
      item?.kind === PATCH_KIND &&
      !item.terminal &&
      item.payload?.canonicalUrl === canonicalUrl &&
      item.payload?.patch?.status,
  );
  return validLifecycleStatus(pending?.payload.patch.status);
}

// A capture never undoes a later stage, but a queued PATCH must not drag a
// newer, higher stage (Applied after an undo to Saved) back down either.
export function raiseQueuedStage(outbox, canonicalUrl, status) {
  const index = outbox.findIndex(
    (item) =>
      item?.kind === PATCH_KIND &&
      !item.terminal &&
      canonicalUrl &&
      item.payload?.canonicalUrl === canonicalUrl &&
      item.payload?.patch?.status,
  );
  if (index < 0) return;
  const pending = outbox[index];
  const queued = validLifecycleStatus(pending.payload.patch.status);
  if ((STATUS_RANK[status] ?? 0) <= (STATUS_RANK[queued] ?? 0)) return;
  outbox[index] = {
    ...pending,
    id: uniqueId(),
    payload: { ...pending.payload, patch: { ...pending.payload.patch, status } },
    nextAttemptAt: pending.paused ? null : 0,
    updatedAt: new Date().toISOString(),
  };
}

// A patch waits while the capture that creates its application is still queued.
export function awaitingCapture(operation, outbox) {
  const url = operation.payload?.canonicalUrl;
  return (
    Boolean(url) &&
    outbox.some(
      (item) =>
        item?.kind !== PATCH_KIND &&
        !item?.terminal &&
        (item?.payload?.canonicalUrl || item?.payload?.url) === url,
    )
  );
}
