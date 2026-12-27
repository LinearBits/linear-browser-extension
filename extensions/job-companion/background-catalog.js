// Status caching, job validation, payload construction, catalog/fit lookups,
// action badge rendering, and diagnostic summaries for the service worker.
import { canonicalizeJobUrl, fingerprintJob } from './extract.js';
import {
  boundedNumber,
  boundedStringList,
  boundedText,
  catalogJobIdFrom,
  catalogMatchKey,
  fitDetectionBudget,
  isRecord,
  isoTimestamp,
  originPatterns,
  postCapture,
  sanitizeInsights,
  sanitizeLeadFields,
  staleRecord,
  validLifecycleStatus,
} from './background-helpers.js';
import { NOTES_MAX, fitPayloadBudget } from './background-sync-model.js';
import { createSharedRequests } from './background-page-read.js';

export function createCatalogAndStatusHelpers(deps) {
  const {
    extensionApi,
    STATUS_KEY,
    PENDING_KEY,
    SYNC_KEY,
    MAX_STATUS_CACHE_ENTRIES,
    STATUS_CACHE_TTL_MS,
    PENDING_TTL_MS,
    getSettings,
    apiRequest,
    withPendingSubmissionLock,
    readOutbox,
    readDeadLetters,
    registeredTrackingScripts,
  } = deps;

  async function readStatusCache() {
    const stored = await extensionApi.storage.local.get(STATUS_KEY);
    return isRecord(stored[STATUS_KEY]) ? stored[STATUS_KEY] : {};
  }

  function trimStatusCache(cache, now = Date.now()) {
    return Object.fromEntries(
      Object.entries(cache)
        .filter(([, record]) => !staleRecord(record, now, STATUS_CACHE_TTL_MS))
        .sort(([, left], [, right]) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
        .slice(0, MAX_STATUS_CACHE_ENTRIES),
    );
  }

  let statusCacheLock = Promise.resolve();
  function withStatusCacheLock(task) {
    const run = statusCacheLock.then(task, task);
    statusCacheLock = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function cacheStatus(job, status, extra = {}) {
    return withStatusCacheLock(async () => {
      const cache = await readStatusCache();
      const previous =
        (job.fingerprint && isRecord(cache[job.fingerprint]) && cache[job.fingerprint]) ||
        (job.canonicalUrl && isRecord(cache[job.canonicalUrl]) && cache[job.canonicalUrl]) ||
        {};
      const title = boundedText(job.title, 300) || boundedText(previous.title, 300);
      const company = boundedText(job.company, 300) || boundedText(previous.company, 300);
      const location = boundedText(job.location, 300) || boundedText(previous.location, 300);
      const record = {
        status,
        canonicalUrl: job.canonicalUrl,
        fingerprint: job.fingerprint,
        ...(title ? { title } : {}),
        ...(company ? { company } : {}),
        ...(location ? { location } : {}),
        ...(previous.applicationId ? { applicationId: previous.applicationId } : {}),
        ...(isRecord(previous.server) ? { server: previous.server } : {}),
        updatedAt: new Date().toISOString(),
        ...extra,
      };
      if (job.fingerprint) cache[job.fingerprint] = record;
      if (job.canonicalUrl) cache[job.canonicalUrl] = record;
      await extensionApi.storage.local.set({ [STATUS_KEY]: trimStatusCache(cache) });
      return record;
    });
  }

  async function cachedStatus(job) {
    const cache = await readStatusCache();
    const record = cache[job.fingerprint] || cache[job.canonicalUrl];
    return record && !staleRecord(record, Date.now(), STATUS_CACHE_TTL_MS)
      ? record
      : { status: 'untracked' };
  }

  async function cleanupStaleState(now = Date.now()) {
    const cacheRemoved = await withStatusCacheLock(async () => {
      const cache = await readStatusCache();
      const cleanCache = trimStatusCache(cache, now);
      const removed = Object.keys(cache).length - Object.keys(cleanCache).length;
      if (removed) await extensionApi.storage.local.set({ [STATUS_KEY]: cleanCache });
      return removed;
    });
    const pendingRemoved = await withPendingSubmissionLock(async () => {
      const storedPending = await extensionApi.storage.local.get(PENDING_KEY);
      const pending = isRecord(storedPending[PENDING_KEY]) ? storedPending[PENDING_KEY] : {};
      const cleanPending = Object.fromEntries(
        Object.entries(pending).filter(([, record]) => {
          if (!isRecord(record)) return false;
          const submittedAt = Number(record.submittedAt || 0);
          return (
            Number.isFinite(submittedAt) && submittedAt > 0 && now - submittedAt <= PENDING_TTL_MS
          );
        }),
      );
      const removed = Object.keys(pending).length - Object.keys(cleanPending).length;
      if (removed) await extensionApi.storage.local.set({ [PENDING_KEY]: cleanPending });
      return removed;
    });
    return { cacheRemoved, pendingRemoved };
  }

  function isValidatedJob(job) {
    if (!isRecord(job) || !job.canonicalUrl) return false;
    const detection = isRecord(job.detection) ? job.detection : {};
    const confidence = boundedNumber(detection.confidence, 0, 1) ?? 0;
    const method = boundedText(detection.method, 80).toLowerCase();
    const ats = boundedText(job.ats, 40).toLowerCase();
    const title = boundedText(job.title, 300);
    const company = boundedText(job.company, 300);
    const description = boundedText(job.description, 1000);
    if (method === 'json-ld' && title) return true;
    if (ats && ats !== 'generic' && boundedText(job.externalId, 300)) return true;
    return confidence >= 0.68 && Boolean(title && (company || description.length >= 80));
  }

  function applicationPayload(job, status, evidence, clientEventId, options = {}) {
    const canonicalUrl = canonicalizeJobUrl(job.canonicalUrl || job.url);
    const normalizedJob = {
      ...job,
      canonicalUrl,
      fingerprint: job.fingerprint || fingerprintJob({ ...job, canonicalUrl }),
    };
    const sourceDetection = isRecord(normalizedJob.detection) ? normalizedJob.detection : {};
    const method = boundedText(sourceDetection.method, 80);
    const confidence = boundedNumber(sourceDetection.confidence, 0, 1);
    const insights = sanitizeInsights(normalizedJob.insights);
    const detection = {
      ...(method ? { method } : {}),
      ...(confidence != null ? { confidence } : {}),
      fingerprint: boundedText(normalizedJob.fingerprint, 256),
      source: boundedText(normalizedJob.source, 120),
      employmentType: boundedText(normalizedJob.employmentType, 120),
      salary: boundedText(normalizedJob.salary, 180),
      datePosted: boundedText(normalizedJob.datePosted, 48),
      validThrough: boundedText(normalizedJob.validThrough, 48),
      detectedAt: isoTimestamp(normalizedJob.detectedAt) || new Date().toISOString(),
      evidence: boundedText(evidence || 'manual', 80),
      extensionVersion: boundedText(extensionApi.runtime?.getManifest?.()?.version || '0.3.0', 32),
      ...(insights ? { insights } : {}),
    };
    fitDetectionBudget(detection);
    const normalizedStatus = validLifecycleStatus(status) || 'saved';
    const catalogJobId = catalogJobIdFrom(options?.catalogJobId ?? normalizedJob.catalogJobId);
    const handoffApplicationId = boundedText(options?.applicationId, 80);
    const applyUrl = canonicalizeJobUrl(boundedText(normalizedJob.applyUrl, 2000));
    const companyUrl = canonicalizeJobUrl(boundedText(normalizedJob.companyUrl, 500));
    const post = postCapture(normalizedJob.post);
    const notes = boundedText(options?.notes ?? job.notes, NOTES_MAX);
    const tags = boundedStringList(options?.tags ?? job.tags, 16, 40);
    const snapshot = boundedText(options?.snapshot ?? normalizedJob.snapshotMarkdown, 24000);
    // The server lets only a résumé the person chose replace the one on the application.
    const resumeId = options?.resumeChosen === true ? boundedText(options.resumeId, 80) : '';
    const resumeVariantId = resumeId ? boundedText(options.resumeVariantId, 80) : '';
    const leadFields = sanitizeLeadFields(options);
    const observedUpdatedAt =
      typeof options?.observedUpdatedAt === 'string' ? options.observedUpdatedAt.slice(0, 64) : '';
    return fitPayloadBudget({
      clientEventId,
      ...(options.refreshOnly ? { refreshOnly: true } : {}),
      ...(options.separate ? { separate: true } : {}),
      url: canonicalUrl,
      canonicalUrl,
      ats: boundedText(normalizedJob.ats || 'generic', 40) || 'generic',
      externalJobId: boundedText(normalizedJob.externalId || '', 300),
      status: normalizedStatus,
      title: boundedText(normalizedJob.title, 300),
      company: boundedText(normalizedJob.company, 300),
      ...(companyUrl ? { companyUrl } : {}),
      location: boundedText(normalizedJob.location, 300),
      description: boundedText(normalizedJob.description, 20000),
      ...(snapshot ? { snapshot } : {}),
      ...(notes ? { notes } : {}),
      ...(resumeId ? { resumeId, resumeChosen: true } : {}),
      ...(resumeVariantId ? { resumeVariantId } : {}),
      ...(tags.length ? { tags } : {}),
      ...leadFields,
      ...(catalogJobId ? { catalogJobId } : {}),
      ...(handoffApplicationId ? { applicationId: handoffApplicationId } : {}),
      ...(applyUrl && applyUrl !== canonicalUrl ? { applyUrl } : {}),
      ...(post ? { post } : {}),
      detection,
      ...(observedUpdatedAt ? { observedUpdatedAt } : {}),
      ...(normalizedStatus === 'applied' ? { appliedAt: new Date().toISOString() } : {}),
    });
  }

  const CATALOG_MATCH_TTL_MS = 10 * 60_000;
  const catalogMatchCache = new Map();
  const catalogMatches = createSharedRequests();

  async function catalogMatch(job, { force = false } = {}) {
    if (!isRecord(job)) return { matched: false, confidence: 'none', skipped: true };
    const title = boundedText(job.title, 300);
    const company = boundedText(job.company, 300);
    const canonicalUrl = canonicalizeJobUrl(job.canonicalUrl || job.url || '');
    if (!canonicalUrl && !(title && company)) {
      return { matched: false, confidence: 'none', skipped: true };
    }
    const settings = await getSettings();
    if (!settings.connectionToken)
      return { matched: false, confidence: 'none', disconnected: true };
    const key = catalogMatchKey({ ...job, canonicalUrl }, settings);
    const cached = catalogMatchCache.get(key);
    if (!force && cached && Date.now() - cached.at < CATALOG_MATCH_TTL_MS) {
      return { ...cached.result, cached: true };
    }
    const query = {
      url: canonicalUrl,
      applyUrl: canonicalizeJobUrl(boundedText(job.applyUrl, 2000)),
      ats: boundedText(job.ats || 'generic', 40) || 'generic',
      externalJobId: boundedText(job.externalId, 300),
      title,
      company,
      location: boundedText(job.location, 300),
    };
    return catalogMatches.run(JSON.stringify([key, query]), () => askCatalog(key, query, settings));
  }

  async function askCatalog(key, query, settings) {
    try {
      const body = await apiRequest('/catalog/match', { method: 'POST', body: query }, settings);
      const result = isRecord(body) ? body : { matched: false, confidence: 'none' };
      if (!result.unavailable) catalogMatchCache.set(key, { at: Date.now(), result });
      if (catalogMatchCache.size > 40)
        catalogMatchCache.delete(catalogMatchCache.keys().next().value);
      return result;
    } catch (error) {
      if (error?.status === 404 || error?.status === 405) {
        return { matched: false, confidence: 'none', unavailable: true };
      }
      return { matched: false, confidence: 'none', offline: true, error: error?.message || '' };
    }
  }

  const JOB_FIT_TTL_MS = 2 * 60_000;
  const jobFitCache = new Map();
  const jobFitRequests = new Map();
  let jobFitResumeVersion = 0;

  function invalidateJobFitCache() {
    jobFitResumeVersion += 1;
    jobFitCache.clear();
  }

  async function fetchExtensionJobFit(job, { force = false } = {}) {
    if (!isRecord(job)) return { matched: false, skipped: true };
    const title = boundedText(job.title, 300);
    const company = boundedText(job.company, 300);
    const description = boundedText(job.description || job.jd || '', 12000);
    const canonicalUrl = canonicalizeJobUrl(job.canonicalUrl || job.url || '');
    if (!canonicalUrl && !(title && company) && !description) {
      return { matched: false, skipped: true };
    }
    const settings = await getSettings();
    if (!settings.connectionToken) return { matched: false, disconnected: true };
    const body = {
      url: canonicalUrl,
      applyUrl: canonicalizeJobUrl(boundedText(job.applyUrl, 2000)),
      ats: boundedText(job.ats || 'generic', 40) || 'generic',
      externalJobId: boundedText(job.externalId, 300),
      title,
      company,
      location: boundedText(job.location, 300),
      description,
    };
    const resumeVersion = jobFitResumeVersion;
    const key = JSON.stringify([settings.apiBase, settings.connectionToken, resumeVersion, body]);
    const cached = jobFitCache.get(key);
    if (!force && cached && Date.now() - cached.at < JOB_FIT_TTL_MS) {
      return { ...cached.result, cached: true };
    }
    const pending = jobFitRequests.get(key);
    if (pending) return pending;
    const request = apiRequest('/job-fit', { method: 'POST', body }, settings)
      .then((data) => {
        const result = isRecord(data) ? data : { matched: false };
        if (jobFitResumeVersion === resumeVersion) {
          jobFitCache.set(key, { at: Date.now(), result });
          if (jobFitCache.size > 40) jobFitCache.delete(jobFitCache.keys().next().value);
        }
        return result;
      })
      .catch((error) => {
        if (error?.status === 404 || error?.status === 405) {
          return { matched: false, unavailable: true };
        }
        return { matched: false, offline: true, error: error?.message || '' };
      })
      .finally(() => jobFitRequests.delete(key));
    jobFitRequests.set(key, request);
    return request;
  }

  async function setBadge(tabId, status, options = {}) {
    if (!extensionApi.action || !tabId) return;
    const details = typeof options === 'boolean' ? { queued: options } : options || {};
    const state = details.queued
      ? 'queued'
      : details.failed
        ? 'failed'
        : details.connected === false
          ? 'disconnected'
          : details.offline
            ? 'offline'
            : status;
    const queueCount = Math.max(0, Number(details.queueCount || 0));
    const config = {
      applied: { text: '✓', color: '#138a5b', title: 'Applied — tracked in Linear Jobs' },
      saved: { text: 'S', color: '#4f46e5', title: 'Saved in Linear Jobs' },
      interviewing: { text: 'I', color: '#0e7490', title: 'Interviewing — tracked in Linear Jobs' },
      offer: { text: 'O', color: '#138a5b', title: 'Offer — tracked in Linear Jobs' },
      rejected: { text: 'R', color: '#64748b', title: 'Rejected — tracked in Linear Jobs' },
      withdrawn: { text: 'W', color: '#64748b', title: 'Withdrawn — tracked in Linear Jobs' },
      tentative: { text: 'T', color: '#4f46e5', title: 'Tentative — review it in Linear Jobs' },
      accepted: { text: 'A', color: '#138a5b', title: 'Offer accepted — tracked in Linear Jobs' },
      no_response: { text: 'N', color: '#64748b', title: 'No response — tracked in Linear Jobs' },
      queued: {
        text: queueCount ? (queueCount > 99 ? '99+' : String(queueCount)) : '!',
        color: '#c66a13',
        title: queueCount
          ? `${queueCount} update${queueCount === 1 ? '' : 's'} queued — retrying automatically`
          : 'Update queued — retrying automatically',
      },
      failed: {
        text: '×',
        color: '#b42318',
        title: 'Sync needs attention — retry from Job Companion',
      },
      disconnected: { text: '!', color: '#64748b', title: 'Reconnect Linear Jobs to sync' },
      offline: { text: '↻', color: '#64748b', title: 'Offline — showing the latest cached status' },
      pending: { text: '…', color: '#7257d8', title: 'Application submission detected' },
      untracked: { text: '', color: '#4f46e5', title: 'Not tracked in Linear Jobs' },
    }[state] || { text: '', color: '#4f46e5', title: 'Job Companion' };
    const title = `${config.title}${details.tracking === true ? ' · completion detection on' : ''}`;
    await Promise.all([
      extensionApi.action.setBadgeText({ tabId, text: config.text }),
      extensionApi.action.setBadgeBackgroundColor({ tabId, color: config.color }),
      extensionApi.action.setTitle({ tabId, title }),
    ]).catch(() => {});
  }

  async function getDiagnostics() {
    const cleanup = await cleanupStaleState();
    const [settings, outbox, deadLetters, cache, storedPending, storedSync, scripts] =
      await Promise.all([
        getSettings(),
        readOutbox(),
        readDeadLetters(),
        readStatusCache(),
        extensionApi.storage.local.get(PENDING_KEY),
        extensionApi.storage.local.get(SYNC_KEY),
        registeredTrackingScripts(),
      ]);
    const pending = isRecord(storedPending[PENDING_KEY]) ? storedPending[PENDING_KEY] : {};
    const sync = isRecord(storedSync[SYNC_KEY]) ? storedSync[SYNC_KEY] : {};
    const origins = [...new Set(scripts.flatMap((script) => originPatterns(script.matches || [])))];
    const tracking =
      origins.length && extensionApi.permissions?.contains
        ? Boolean(await extensionApi.permissions.contains({ origins }).catch(() => false))
        : false;
    const now = Date.now();
    const nextAttemptAt =
      outbox
        .filter((operation) => !operation?.paused && !operation?.terminal)
        .map((operation) => Number(operation.nextAttemptAt || 0))
        .filter((value) => value > now)
        .sort((left, right) => left - right)[0] || null;
    const oldestCreatedAt =
      outbox
        .map((operation) => isoTimestamp(operation.createdAt))
        .filter(Boolean)
        .sort()[0] || null;
    return {
      connected: Boolean(settings.connectionToken),
      tracking: { enabled: tracking, registrations: scripts.length, origins: origins.length },
      queue: {
        count: outbox.length,
        due: outbox.filter(
          (operation) =>
            !operation?.paused &&
            !operation?.terminal &&
            Number(operation.nextAttemptAt || 0) <= now,
        ).length,
        retrying: outbox.filter(
          (operation) =>
            !operation?.paused && !operation?.terminal && Number(operation.attempts || 0) > 0,
        ).length,
        paused: outbox.filter((operation) => operation?.paused).length,
        terminal: outbox.filter((operation) => operation?.terminal).length,
        nextAttemptAt,
        oldestCreatedAt,
      },
      deadLetter: {
        count: deadLetters.length,
        overflowed: outbox.filter((operation) => operation?.deadLetterOverflow).length,
        latestAt:
          deadLetters
            .map((operation) => isoTimestamp(operation.terminalAt))
            .filter(Boolean)
            .sort()
            .at(-1) || null,
      },
      cache: { entries: Object.keys(cache).length, expiredRemoved: cleanup.cacheRemoved },
      pending: { count: Object.keys(pending).length, expiredRemoved: cleanup.pendingRemoved },
      lastSync: {
        state: boundedText(sync.state, 24) || 'idle',
        attemptedAt: isoTimestamp(sync.attemptedAt),
        succeededAt: isoTimestamp(sync.succeededAt),
        delivered: Math.max(0, Number(sync.delivered || 0)),
        remaining: Math.max(0, Number(sync.remaining || 0)),
        deadLettered: Math.max(0, Number(sync.deadLettered || 0)),
      },
    };
  }

  return {
    readStatusCache,
    withStatusCacheLock,
    cacheStatus,
    cachedStatus,
    cleanupStaleState,
    isValidatedJob,
    applicationPayload,
    catalogMatch,
    fetchExtensionJobFit,
    invalidateJobFitCache,
    setBadge,
    getDiagnostics,
  };
}
