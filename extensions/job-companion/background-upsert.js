// Popup/overlay application upserts and pending submission resolution.
import { canonicalizeJobUrl, fingerprintJob } from './extract.js';
import {
  boundedText,
  isRecord,
  matchFields,
  sanitizeLeadFields,
  successOriginAllowed,
  validLifecycleStatus,
} from './background-helpers.js';
import { USAGE_LIMIT, operationKey } from './background-outbox-ops.js';

export function createUpsertAndSubmissionHandlers(deps) {
  const {
    extensionApi,
    PENDING_KEY,
    PENDING_TTL_MS,
    BY_URL_STATUSES,
    ExtensionStateError,
    getSettings,
    requireCurrentConnection,
    isValidatedJob,
    cachedStatus,
    cleanupStaleState,
    getActiveTab,
    extractFromTab,
    setBadge,
    withOutboxLock,
    withPendingSubmissionLock,
    readOutbox,
    readDeadLetters,
    enqueue,
    flushOutbox,
    applicationSync,
    getLiveSync,
    getFeatures,
  } = deps;

  // The popup's job may be stale once the tab navigated (SPA boards especially):
  // writes go only to the job the active tab still shows.
  async function requireActiveTabJob(job) {
    const expected = canonicalizeJobUrl(job?.canonicalUrl || job?.url || '');
    const stale = new ExtensionStateError(
      'The active tab shows a different job now. Review it, then try again.',
      'stale_job',
      409,
    );
    const tab = await getActiveTab().catch(() => null);
    if (!expected || !tab?.id) throw stale;
    if (tab.url && canonicalizeJobUrl(tab.url) === expected) return;
    const live = await extractFromTab(tab.id, tab.url).catch(() => null);
    if (canonicalizeJobUrl(live?.canonicalUrl || live?.url || '') !== expected) throw stale;
  }

  async function trackedRecord(job) {
    const record = await cachedStatus(job);
    const serverKnown = Boolean(record.applicationId || record.server?.id);
    const tracked = Boolean(record.status && record.status !== 'untracked' && !record.failed);
    return { record, tracked: tracked || serverKnown, serverKnown };
  }

  // Only explicit writes notify the overlay. Its own state read may update the
  // status cache, so notifying from cacheStatus would make it refresh in a loop.
  async function refreshJobOverlay(tabId) {
    if (!tabId) return;
    try {
      await extensionApi.tabs?.sendMessage?.(tabId, { action: 'overlay:refreshState' });
    } catch {
      // The overlay is optional and the tab may already be closed.
    }
  }

  async function upsertFromPopup(job, status, evidence = 'manual', targetTabId = 0, options = {}) {
    if (!isValidatedJob(job)) {
      throw new ExtensionStateError(
        'This page does not appear to contain a specific job post.',
        'not_a_job',
        400,
      );
    }
    if (options.verifyActiveTab) await requireActiveTabJob(job);
    const startedAt = new Date().toISOString();
    const connection = await getSettings();
    const stage = validLifecycleStatus(status) || 'saved';
    const canonicalUrl = canonicalizeJobUrl(job.canonicalUrl || job.url);
    const identity = {
      ...job,
      canonicalUrl,
      fingerprint: job.fingerprint || fingerprintJob({ ...job, canonicalUrl }),
    };
    const { record, tracked, serverKnown } = await trackedRecord(identity);
    const viaPatch =
      !options.refreshOnly &&
      (!BY_URL_STATUSES.has(stage) || (evidence === 'status-override' && serverKnown));
    const sourceTabId = targetTabId || (await getActiveTab().catch(() => null))?.id || 0;
    const handoff = options.refreshOnly
      ? null
      : await getLiveSync()
          .handoffForTab(sourceTabId, identity)
          .catch(() => null);
    const captureOptions = {
      ...(handoff || {}),
      ...options,
      ...(options.notes && (await applicationSync.buildsOnCutNotes(identity, options.notes))
        ? { notes: '' }
        : {}),
      observedUpdatedAt: record.server?.updatedAt || '',
    };
    let operation;
    if (viaPatch) {
      if (!tracked) await enqueue(job, 'saved', evidence, connection, captureOptions);
      const { notes: _notes, tags: _tags, ...lead } = sanitizeLeadFields(options);
      operation = await applicationSync.enqueuePatch(
        { ...identity, applicationId: record.applicationId },
        { ...lead, status: stage },
        connection,
      );
    } else {
      operation = await enqueue(job, stage, evidence, connection, captureOptions);
    }
    const activityJob = {
      fingerprint: identity.fingerprint,
      canonicalUrl,
      title: operation.payload.title || job.title,
      company: operation.payload.company || job.company,
    };
    const { forgetActivity, recordActivity } = getFeatures();
    const activityAt = await withOutboxLock(async () => {
      await requireCurrentConnection(connection);
      if (options.forgetStatus && options.forgetStatus !== status && options.forgetAt) {
        await forgetActivity(activityJob, options.forgetStatus, options.forgetAt).catch(() => {});
      }
      return options.refreshOnly
        ? ''
        : recordActivity(activityJob, status, Date.now(), { alreadyLocked: true }).catch(() => '');
    });
    await flushOutbox(false);
    const [outbox, deadLetters, settings] = await Promise.all([
      readOutbox(),
      readDeadLetters(),
      getSettings(),
    ]);
    const cached = await cachedStatus(identity);
    await requireCurrentConnection(connection);
    const operationQueued = outbox.some(
      (item) =>
        item.id === operation.id || (viaPatch && operationKey(item) === operationKey(operation)),
    );
    const terminalOperation =
      deadLetters.find(
        (item) =>
          operationKey(item) === operationKey(operation) &&
          item.terminalReason !== 'conflict' &&
          (!viaPatch || String(item.terminalAt || '') >= startedAt),
      ) || outbox.find((item) => item.id === operation.id && item.terminal);
    const changedFields = new Set(Object.keys(operation.payload?.patch || {}));
    const conflict = viaPatch
      ? deadLetters.find(
          (item) =>
            operationKey(item) === operationKey(operation) &&
            item.terminalReason === 'conflict' &&
            (String(item.terminalAt || '') >= startedAt ||
              (item.conflict?.fields || []).some((field) => changedFields.has(field))),
        )
      : null;
    if (sourceTabId) {
      await setBadge(sourceTabId, cached.status, {
        queued: operationQueued,
        queueCount: outbox.length,
        offline: cached.offline,
        connected: Boolean(settings.connectionToken),
        failed: Boolean(terminalOperation),
      });
    }
    if (terminalOperation?.lastErrorCode === USAGE_LIMIT) {
      throw new ExtensionStateError(
        'You reached your plan’s daily job limit. Upgrade to Pro in Linear Jobs, or retry this one tomorrow from Failed updates.',
        USAGE_LIMIT,
        402,
      );
    }
    if (terminalOperation) {
      throw new ExtensionStateError(
        'Linear Jobs rejected this update. It was kept for retry and was not discarded.',
        'sync_terminal',
        Number(terminalOperation.terminalStatus || 0),
      );
    }
    const applicationId = boundedText(cached.applicationId || cached.server?.id, 80);
    if (targetTabId && evidence === 'success-page-after-submit' && cached.status === 'applied') {
      void Promise.resolve().then(() => extensionApi.runtime?.sendMessage?.({
        action: 'companion:submissionRecorded',
        tabId: targetTabId,
        applicationId,
        queued: operationQueued,
      })).catch(() => {});
    }
    if (!targetTabId) void refreshJobOverlay(sourceTabId);
    return {
      status: cached.status,
      ...(!targetTabId && applicationId ? { applicationId } : {}),
      queued: operationQueued,
      outboxCount: outbox.length,
      ...(activityAt ? { activityAt } : {}),
      ...matchFields(cached),
      ...(conflict ? { conflict: true } : {}),
      ...(Array.isArray(cached.conflicts) && cached.conflicts.length && !operationQueued
        ? { conflicts: cached.conflicts }
        : {}),
    };
  }

  function pendingSubmissionKey(tabId, frameId) {
    return `${tabId}:${frameId}`;
  }

  async function storePendingSubmission(tabId, frameId, job, signal) {
    return withPendingSubmissionLock(async () => {
      const stored = await extensionApi.storage.local.get(PENDING_KEY);
      const pending = isRecord(stored[PENDING_KEY]) ? stored[PENDING_KEY] : {};
      pending[pendingSubmissionKey(tabId, frameId)] = { job, signal, submittedAt: Date.now() };
      await extensionApi.storage.local.set({ [PENDING_KEY]: pending });
    });
  }

  async function resolveSubmission(tabId, frameId, successCandidate, pageUrl = '', mayRecord = null) {
    await cleanupStaleState();
    const claimed = await withPendingSubmissionLock(async () => {
      const stored = await extensionApi.storage.local.get(PENDING_KEY);
      const pending = isRecord(stored[PENDING_KEY]) ? stored[PENDING_KEY] : {};
      let key = pendingSubmissionKey(tabId, frameId);
      let record = pending[key];
      if (!record && successCandidate) {
        const candidates = Object.entries(pending)
          .filter(
            ([candidateKey, candidate]) =>
              candidateKey.startsWith(`${tabId}:`) &&
              Date.now() - Number(candidate.submittedAt || 0) <= PENDING_TTL_MS,
          )
          .sort((a, b) => Number(b[1].submittedAt || 0) - Number(a[1].submittedAt || 0));
        if (candidates.length > 0) {
          [key, record] = candidates[0];
        }
      }
      if (!record || Date.now() - Number(record.submittedAt || 0) > PENDING_TTL_MS) {
        return { outcome: { detected: false } };
      }
      if (!successCandidate) return { outcome: { detected: true, applied: false } };
      const submittedUrl = record.signal?.url || record.job?.canonicalUrl || record.job?.url || '';
      if (!successOriginAllowed(submittedUrl, pageUrl)) {
        return { outcome: { detected: true, applied: false, rejectedOrigin: true } };
      }
      delete pending[key];
      await extensionApi.storage.local.set({ [PENDING_KEY]: pending });
      return { key, record };
    });
    if (claimed.outcome) return claimed.outcome;
    try {
      if (mayRecord && !(await mayRecord(claimed.record.job))) return { detected: true, applied: false };
      const result = await upsertFromPopup(
        claimed.record.job,
        'applied',
        'success-page-after-submit',
        tabId,
      );
      return { detected: true, applied: true, ...result };
    } catch (error) {
      await withPendingSubmissionLock(async () => {
        const stored = await extensionApi.storage.local.get(PENDING_KEY);
        const pending = isRecord(stored[PENDING_KEY]) ? stored[PENDING_KEY] : {};
        if (pending[claimed.key]) return;
        pending[claimed.key] = claimed.record;
        await extensionApi.storage.local.set({ [PENDING_KEY]: pending });
      }).catch(() => {});
      throw error;
    }
  }

  const IN_PROGRESS_ELIGIBLE = new Set(['', 'untracked', 'saved']);

  async function markTabInProgressIfEligible(tabUrl, evidence, tabId = 0, frameId = 0, mayRecord = null, rememberForm = null) {
    try {
      const targetTab = tabId ? { id: tabId } : await getActiveTab().catch(() => null);
      const job = targetTab?.id ? await extractFromTab(targetTab.id, tabUrl, frameId).catch(() => null) : null;
      if (!job) return { detected: false };
      rememberForm?.(job);
      if (mayRecord && !(await mayRecord(job))) return { detected: false };
      const existing = await cachedStatus(job).catch(() => null);
      const current = String(existing?.status || 'untracked');
      if (!IN_PROGRESS_ELIGIBLE.has(current)) return { detected: false, skipped: current };
      await upsertFromPopup(job, 'in_progress', evidence, targetTab.id || 0);
      if (tabId) await refreshJobOverlay(tabId);
      return { detected: true, status: 'in_progress' };
    } catch {
      return { detected: false };
    }
  }

  return {
    refreshJobOverlay,
    upsertFromPopup,
    storePendingSubmission,
    resolveSubmission,
    markTabInProgressIfEligible,
  };
}
