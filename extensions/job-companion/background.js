import { fillFormFromVault, undoLastAutofill } from './fill.js';
import { executeScriptWithDeps } from './page-deps.js';
import {
  canonicalizeJobUrl,
  extractJobPage,
  extractFeedJobCards,
  extractPersonLead,
  preferEmbeddedJob,
} from './extract.js';
import { AI_APPLY_ALARM, AI_APPLY_STATE_KEY, createAiApplyRunner } from './ai-apply.js';
import { TELEMETRY_ALARM, createTelemetry } from './background-telemetry.js';
import {
  boundedText,
  catalogMatchKey,
  isRecord,
  matchFields,
  normalizeStatus,
  uniqueId,
  validLifecycleStatus,
} from './background-helpers.js';
import { createOutboxController } from './background-outbox.js';
import { PATCH_KIND, fitPayloadBudget, parseRetryAfter, shrinkPayloadForRetry } from './background-sync-model.js';
import { createApplicationSync } from './background-sync.js';
import { createTrackingAndAutofill } from './background-tracking.js';
import { createBackgroundFeatures } from './background-features.js';
import { createSurfaceHandlers } from './background-surfaces.js';
import { createTokenVault } from './background-token-vault.js';
import {
  CONNECTION_HEALTH_KEY,
  ROTATION_ALARM,
  ROTATION_STATE_KEY,
  companionBuildKind,
  companionClientHeaders,
  createConnectionLifecycle,
} from './background-connection.js';
import { createPairing } from './background-pairing.js';
import { createLiveSync } from './background-live-sync.js';
import { createTabImport } from './background-import.js';
import { DAILY_PLAN_KEY, createDailyPlan } from './background-daily-plan.js';
import { isJobsAppPath, isTrustedWorkspaceUrl } from './workspace-origins.js';
import { ApiError, ExtensionStateError, createMessageAuthorizer } from './background-auth.js';
import { createSettingsManager } from './background-settings.js';
import { createCatalogAndStatusHelpers } from './background-catalog.js';
import { createUpsertAndSubmissionHandlers } from './background-upsert.js';
import { createMessageRouter } from './background-messages.js';
import { createPortalController } from './background-portal.js';
import { registerBackgroundLifecycle } from './background-lifecycle.js';
import './companion-kit-policy.js';
import './companion-kit-rating.js';
import './companion-kit-outreach.js';
import './companion-kit-match.js';
import './companion-kit.js';

const extensionApi = globalThis.browser || globalThis.chrome;
const companionKit = globalThis.LinearJobKit;
const configuredWorkspaceUrl = extensionApi.runtime?.getManifest?.()?.homepage_url;
const configuredWorkspaceOrigin = configuredWorkspaceUrl
  ? new URL(configuredWorkspaceUrl).origin
  : '';
const defaultWorkspaceOrigin = configuredWorkspaceOrigin || 'https://linearbits.com';
const companionVersion = extensionApi.runtime?.getManifest?.()?.version || '0.0.0';
const companionHeaders = companionClientHeaders(
  companionVersion,
  companionBuildKind(extensionApi.runtime?.getManifest?.(), configuredWorkspaceOrigin),
);
const tokenVault = createTokenVault();
const telemetry = createTelemetry({
  extensionApi,
  getSettings: () => getSettings(),
  version: companionVersion,
  build: companionHeaders['X-Companion-Build'],
  clientHeaders: companionHeaders,
});
const API_PREFIX = '/api/extension/v1';
const SETTINGS_KEY = 'linearJobSettings';
const OUTBOX_KEY = 'linearJobOutbox';
const OUTBOX_LOCK_KEY = 'linearJobOutboxLock';
const DEAD_LETTER_KEY = 'linearJobDeadLetters';
const STATUS_KEY = 'linearJobStatusCache';
const NOTES_TAGS_KEY = 'linearJobNotesTags';
const PENDING_KEY = 'linearJobPendingSubmissions';
const SYNC_KEY = 'linearJobLastSync';
const BOOTSTRAP_CACHE_KEY = 'linearJobBootstrapCache';
const SNAPSHOTS_KEY = 'linearJobSnapshotsV1';
const OVERLAY_PREFS_KEY = 'linearJobOverlayPrefsV1';
const ACTIVITY_KEY = 'linearJobActivityV1';
const MAX_ACTIVITY_ENTRIES = 500;
const ACTIVITY_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const ACTIVITY_STATUSES = new Set(['saved', 'applied', 'interviewing', 'offer']);
const ACCOUNT_ID_KEY = 'linearJobAccountIdV1';
const ACCOUNT_DATA_KEY = 'linearJobAccountDataV1';
const ACCOUNT_SCOPED_KEYS = [
  OUTBOX_KEY,
  DEAD_LETTER_KEY,
  STATUS_KEY,
  PENDING_KEY,
  SYNC_KEY,
  BOOTSTRAP_CACHE_KEY,
  SNAPSHOTS_KEY,
  'linearJobNotesTags',
  'linearJobCustomRules',
  'linearJobReminders',
  'linearJobRecentJobsV1',
  'linearJobSnippetsV1',
  ACTIVITY_KEY,
  AI_APPLY_STATE_KEY,
  DAILY_PLAN_KEY,
];
const ARCHIVE_SCOPED_KEYS = ACCOUNT_SCOPED_KEYS.filter(
  (key) => key !== STATUS_KEY && key !== BOOTSTRAP_CACHE_KEY && key !== DAILY_PLAN_KEY,
);
const MAX_ARCHIVED_ACCOUNTS = 5;
const RETRY_ALARM = 'linear-job-outbox';
const TRACKING_SCRIPT_PREFIX = 'linear-job-';
const MAX_OUTBOX_ITEMS = 100;
const MAX_DEAD_LETTER_ITEMS = 100;
const MAX_STATUS_CACHE_ENTRIES = 500;
const MAX_SNAPSHOTS = 25;
const STATUS_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const PENDING_TTL_MS = 30 * 60 * 1000;
const RETRY_BASE_MS = 15 * 1000;
const RETRY_MAX_MS = 60 * 60 * 1000;
const MAX_RETRY_ATTEMPTS = 12;
const RETRY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const BY_URL_STATUSES = new Set(['saved', 'in_progress', 'applied']);
const API_FETCH_TIMEOUT_MS = 30_000;
const OUTBOX_LOCK_TTL_MS = 30_000;
const OUTBOX_LOCK_WAIT_MS = 5_000;
const CUSTOM_RULES_KEY = 'linearJobCustomRules';
const REMINDERS_KEY = 'linearJobReminders';
const REMINDER_ALARM_PREFIX = 'linear-job-reminder-';
const APP_THEME_KEY = 'linearJobAppTheme';
const WEEKLY_GOAL_KEY = 'linearJobWeeklyGoal';
const DEFAULT_SETTINGS = {
  apiBase: defaultWorkspaceOrigin,
  appBase: `${defaultWorkspaceOrigin}/jobs`,
  connectionToken: '',
};

function isTrustedWorkspaceSenderUrl(rawUrl) {
  return isTrustedWorkspaceUrl(rawUrl, configuredWorkspaceOrigin);
}

const authorizeMessage = createMessageAuthorizer({ extensionApi, isTrustedWorkspaceSenderUrl });

function cleanBase(value, fallback) {
  try {
    const url = new URL(String(value || fallback));
    if (url.username || url.password) {
      throw new Error('Credentials are not allowed in server URLs.');
    }
    const loopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
      throw new Error('HTTPS is required outside local development.');
    }
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

function executeWithDeps(details) {
  return executeScriptWithDeps(extensionApi.scripting, details);
}

async function apiRequestWithSettings(settings, path, options = {}) {
  const headers = { Accept: 'application/json', ...companionHeaders, ...(options.headers || {}) };
  if (settings.connectionToken) headers.Authorization = `Bearer ${settings.connectionToken}`;
  if (options.body != null) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(`${settings.apiBase}${API_PREFIX}${path}`, {
      method: options.method || 'GET',
      credentials: 'omit',
      headers,
      body: options.body == null ? undefined : JSON.stringify(options.body),
      signal: options.signal ?? AbortSignal.timeout(API_FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
      throw new ApiError('Linear Jobs API request timed out.', 408);
    }
    throw new ApiError(error?.message || 'Linear Jobs API request failed.', 0);
  }
  if (response.status === 204) return {};
  let body;
  try {
    body = await response.json();
  } catch (error) {
    if (response.ok) {
      if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
        throw new ApiError('Linear Jobs API request timed out.', 408);
      }
      throw new ApiError('Linear Jobs API returned an unreadable response.', 502);
    }
  }
  if (!response.ok) {
    const scopeDenied = response.status === 403 && body?.code === 'insufficient_scope';
    const message =
      body?.error ||
      body?.message ||
      (scopeDenied
        ? 'This browser’s Linear Jobs connection is not allowed to do that. Re-pair from Linear Jobs.'
        : response.status === 401
          ? 'Connect the extension with a fresh token from Linear Jobs.'
          : `Linear Jobs API returned HTTP ${response.status}.`);
    const code = scopeDenied
      ? 'insufficient_scope'
      : typeof body?.code === 'string'
        ? boundedText(body.code, 40)
        : '';
    if (response.status === 401 && settings.connectionToken) {
      await connectionLifecycle.noteAuthFailure(settings, code).catch(() => {});
    }
    throw new ApiError(message, response.status, code, {
      body: isRecord(body) ? body : null,
      retryAfterMs: parseRetryAfter(response.headers?.get?.('Retry-After')),
    });
  }
  return body;
}

async function apiRequest(path, options = {}, settings = null) {
  const connection = settings || (await getSettings());
  let result;
  let failure;
  try {
    result = await apiRequestWithSettings(connection, path, options);
  } catch (error) {
    failure = error;
  }
  await requireCurrentConnection(connection);
  if (failure) throw failure;
  return result;
}

async function connectionIsCurrent(settings) {
  const current = await getSettings();
  return (
    current.apiBase === settings.apiBase && current.connectionToken === settings.connectionToken
  );
}

async function requireCurrentConnection(connection) {
  if (!(await connectionIsCurrent(connection))) {
    throw new ExtensionStateError(
      'The connection changed. Refresh and try again.',
      'connection_changed',
      409,
    );
  }
}

async function testConnectionSettings(input) {
  const { apiVersion, profileId } = await verifyConnectionSettings(input);
  return { apiVersion, profileId };
}

async function verifyConnectionSettings(input) {
  const current = await getSettings();
  const candidate = {
    apiBase: cleanBase(input?.apiBase, ''),
    appBase: cleanBase(input?.appBase, ''),
    connectionToken:
      typeof input?.connectionToken === 'string' && input.connectionToken.trim()
        ? input.connectionToken.trim()
        : current.connectionToken,
  };
  if (!candidate.apiBase || !candidate.appBase) {
    throw new Error('Linear Jobs service URLs must use HTTPS outside local development.');
  }
  if (!candidate.connectionToken) throw new Error('Paste a Linear Jobs connection token first.');
  const body = await apiRequestWithSettings(candidate, '/bootstrap');
  const profileId = boundedText(body?.profile?.profileId, 80);
  if (!profileId) throw new Error('Linear Jobs did not identify the connected profile.');
  return {
    apiVersion: boundedText(body.apiVersion, 32),
    profileId,
    apiBase: candidate.apiBase,
    connectionToken: candidate.connectionToken,
    body,
  };
}

function normalizeBootstrap(body) {
  const profile = body.profile || body.applicantProfile || body.vault || {};
  const answers = Array.isArray(body.answers) ? body.answers : [];
  return { ...body, profile, answers };
}

async function fetchBootstrap(settings) {
  const connection = settings || (await getSettings());
  const body = await apiRequest('/bootstrap', {}, connection);
  await connectionLifecycle.noteAuthSuccess(connection).catch(() => {});
  return normalizeBootstrap(body);
}

const {
  getCachedAppBase,
  updateCachedAppBase,
  getSettings,
  migratePlaintextToken,
  publicSettings,
  aiApplyRunBusy,
  scrubLegacyVaultCopies,
  localDataSummary,
  eraseLocalData,
  saveSettings,
  replaceConnectionToken,
} = createSettingsManager({
  extensionApi,
  tokenVault,
  telemetry,
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  OUTBOX_KEY,
  DEAD_LETTER_KEY,
  STATUS_KEY,
  PENDING_KEY,
  BOOTSTRAP_CACHE_KEY,
  SNAPSHOTS_KEY,
  ACCOUNT_ID_KEY,
  ACCOUNT_DATA_KEY,
  ACCOUNT_SCOPED_KEYS,
  ARCHIVE_SCOPED_KEYS,
  MAX_ARCHIVED_ACCOUNTS,
  REMINDERS_KEY,
  REMINDER_ALARM_PREFIX,
  WEEKLY_GOAL_KEY,
  AI_APPLY_STATE_KEY,
  CONNECTION_HEALTH_KEY,
  ROTATION_STATE_KEY,
  cleanBase,
  getAiApplyRunner: () => aiApplyRunner,
  getConnectionLifecycle: () => connectionLifecycle,
  withOutboxLock: (...args) => withOutboxLock(...args),
  connectionIsCurrent,
  testConnectionSettings,
  verifyConnectionSettings,
  normalizeBootstrap,
  cacheBootstrapSummary: (...args) => features.cacheBootstrapSummary(...args),
  clearVaultSessionCache: () => features.clearVaultSessionCache(),
  resumeAuthenticationOperations: () => resumeAuthenticationOperations(),
  flushOutbox: (force) => flushOutbox(force),
});

const {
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
} = createCatalogAndStatusHelpers({
  extensionApi,
  STATUS_KEY,
  PENDING_KEY,
  SYNC_KEY,
  MAX_STATUS_CACHE_ENTRIES,
  STATUS_CACHE_TTL_MS,
  PENDING_TTL_MS,
  getSettings,
  apiRequest,
  withPendingSubmissionLock: (...args) => withPendingSubmissionLock(...args),
  readOutbox: () => readOutbox(),
  readDeadLetters: () => readDeadLetters(),
  registeredTrackingScripts: () => tracking.registeredTrackingScripts(),
});

async function lookupStatus(job) {
  const cached = await cachedStatus(job);
  if (!isValidatedJob(job)) return { ...cached, skipped: true, reason: 'not-a-job-page' };
  const settings = await getSettings();
  if (!settings.connectionToken) return { ...cached, offline: true, disconnected: true };
  try {
    const statusOptions = {
      method: 'POST',
      body: {
        url: job.canonicalUrl,
        ats: job.ats || 'generic',
        externalJobId: job.externalId || '',
        ...(job.applyUrl ? { applyUrl: canonicalizeJobUrl(boundedText(job.applyUrl, 2000)) } : {}),
      },
    };
    const body = await apiRequest('/applications/status', statusOptions, settings);
    const status = normalizeStatus(body);
    return withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) return { status: 'untracked', offline: true };
      const serverState = await applicationSync.rememberServerApplication(job, body.application, {
        outbox: await readOutbox(),
      });
      if ((status === 'untracked' || cached?.queued === true) && (await hasPendingWrite(job))) {
        return { ...cached, offline: false, application: body.application || null };
      }
      return {
        ...(await cacheStatus(job, status, {
          offline: false,
          ...(serverState || { applicationId: '', server: null }),
          ...matchFields(cached),
        })),
        application: body.application || null,
      };
    });
  } catch (error) {
    if (error?.code === 'connection_changed') return { status: 'untracked', offline: true };
    return { ...cached, offline: true, error: error?.message || String(error) };
  }
}

async function putCapture(clientEventId, payload, settings) {
  const headers = { 'Idempotency-Key': clientEventId };
  const send = (body) =>
    apiRequest('/applications/by-url', { method: 'PUT', headers, body }, settings);
  try {
    return await send(fitPayloadBudget(structuredClone(payload)));
  } catch (error) {
    if (Number(error?.status || 0) !== 413) throw error;
    return send(shrinkPayloadForRetry(payload));
  }
}

async function deliver(operation, settings) {
  if (operation?.kind === PATCH_KIND) return applicationSync.deliverPatch(operation, settings);
  const stage = validLifecycleStatus(operation.payload?.status) || 'saved';
  const capture = BY_URL_STATUSES.has(stage)
    ? operation.payload
    : { ...operation.payload, status: 'saved', appliedAt: undefined };
  const result = await putCapture(operation.id, capture, settings);
  if (normalizeStatus(result) === 'untracked') {
    throw new ApiError('Linear Jobs did not acknowledge the saved application.', 502);
  }
  const applicationId = boundedText(result?.application?.id, 80);
  if (capture === operation.payload || !applicationId) return result;
  const moved = await apiRequest(
    `/applications/${encodeURIComponent(applicationId)}`,
    { method: 'PATCH', body: { status: stage } },
    settings,
  );
  return { ...result, ...(isRecord(moved) ? moved : {}) };
}

const {
  isFlushing,
  withOutboxLock,
  withPendingSubmissionLock,
  readOutbox,
  writeOutbox,
  readDeadLetters,
  writeDeadLetters,
  hasPendingWrite,
  enqueue,
  resumeAuthenticationOperations,
  retryDeadLetters,
  flushOutbox: flushOutboxQueue,
} = createOutboxController({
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
  RETRY_WINDOW_MS,
  OUTBOX_LOCK_TTL_MS,
  OUTBOX_LOCK_WAIT_MS,
  ExtensionStateError,
  getSettings,
  connectionIsCurrent,
  requireCurrentConnection,
  applicationPayload,
  deliver,
  cacheStatus,
  patchDelivered: (operation, body, outbox) => {
    liveSync.noteDelivered(body);
    return applicationSync.patchDelivered(operation, body, outbox);
  },
  upsertDelivered: (operation, body, outbox) => {
    liveSync.noteDelivered(body);
    return applicationSync.upsertDelivered(operation, body, outbox);
  },
  onDeadLetter: (operation) => telemetry.recordDeadLetter(operation),
});

function flushOutbox(force) {
  return flushOutboxQueue(force).finally(() => {
    void liveSync.announceChanges().catch(() => {});
  });
}

const storageKeyLocks = new Map();
function withStorageKeyLock(storageKey, task) {
  const run = (storageKeyLocks.get(storageKey) ?? Promise.resolve()).then(task, task);
  storageKeyLocks.set(
    storageKey,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

const applicationSync = createApplicationSync({
  extensionApi,
  NOTES_TAGS_KEY,
  MAX_OUTBOX_ITEMS,
  MAX_DEAD_LETTER_ITEMS,
  ExtensionStateError,
  ApiError,
  apiRequest,
  readStatusCache,
  cacheStatus,
  withOutboxLock,
  withStorageKeyLock,
  readOutbox,
  writeOutbox,
  readDeadLetters,
  writeDeadLetters,
  requireCurrentConnection,
  flushOutbox,
  isFlushing,
});

async function getActiveTab() {
  const [tab] = await extensionApi.tabs.query({ active: true, currentWindow: true });
  if (tab?.id && !String(tab.url || '').startsWith('chrome-extension://')) {
    return tab;
  }
  const allActive = await extensionApi.tabs.query({ active: true });
  const webTab = (Array.isArray(allActive) ? allActive : []).find((candidate) =>
    /^https?:\/\//i.test(String(candidate?.url || '')),
  );
  if (webTab?.id) return webTab;
  if (!tab?.id) throw new Error('No active browser tab is available.');
  return tab;
}

async function extractFromTab(tabId, href, frameId) {
  const target = { tabId };
  if (Number.isInteger(frameId)) target.frameIds = [frameId];
  const results = await executeWithDeps({
    target,
    func: extractJobPage,
    args: [href || ''],
  });
  let job = results?.[0]?.result;
  let fromFrame = Number.isInteger(frameId) && frameId !== 0;
  if (!Number.isInteger(frameId) && job?.embeddedAtsOrigins?.length) {
    const frames = await executeWithDeps({
      target: { tabId, allFrames: true },
      func: extractJobPage,
      args: [''],
    }).catch(() => []);
    const embedded = (Array.isArray(frames) ? frames : [])
      .filter((entry) => entry?.frameId !== 0)
      .map((entry) => entry?.result);
    const preferred = preferEmbeddedJob(job, embedded);
    if (preferred && preferred !== job) fromFrame = true;
    job = preferred || job;
  }
  if (!job?.canonicalUrl) throw new Error('This page could not be read as a job post.');
  if (!isValidatedJob(job))
    throw new Error('This page does not appear to contain a specific job post.');
  void telemetry.recordExtraction(job, { tabId, frame: fromFrame });
  return job;
}

const trackedRefreshCache = new Map();
function supportsTrackedRefresh(job) {
  try {
    const url = new URL(job.canonicalUrl);
    return (
      url.protocol === 'https:' &&
      [
        'boards.greenhouse.io',
        'job-boards.greenhouse.io',
        'jobs.lever.co',
        'jobs.ashbyhq.com',
        'jobs.smartrecruiters.com',
      ].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

async function maybeRefreshTrackedJob(job, status, settings) {
  if (
    !settings.refreshTrackedJobs ||
    !settings.connectionToken ||
    status.offline ||
    !status.application?.id ||
    !supportsTrackedRefresh(job) ||
    !isValidatedJob(job)
  )
    return;
  const key = catalogMatchKey(job, settings);
  if (Date.now() - (trackedRefreshCache.get(key) || 0) < 10 * 60_000) return;
  if (await hasPendingWrite(job)) return;
  const refreshed = await apiRequest(
    '/applications/by-url',
    {
      method: 'PUT',
      body: applicationPayload(job, 'saved', 'tracked-page-refresh', uniqueId(), {
        refreshOnly: true,
        observedUpdatedAt: status.server?.updatedAt || '',
      }),
    },
    settings,
  );
  if (!(await connectionIsCurrent(settings))) return;
  trackedRefreshCache.set(key, Date.now());
  await withOutboxLock(async () => {
    if (!(await connectionIsCurrent(settings)) || (await hasPendingWrite(job))) return;
    const serverState = await applicationSync.rememberServerApplication(
      job,
      refreshed?.application,
      {
        outbox: await readOutbox(),
      },
    );
    if (serverState) {
      await cacheStatus(job, normalizeStatus(refreshed), {
        offline: false,
        ...matchFields(refreshed),
        ...serverState,
      });
    }
  });
  if (trackedRefreshCache.size > 40)
    trackedRefreshCache.delete(trackedRefreshCache.keys().next().value);
}

async function inspectActiveTab() {
  const tab = await getActiveTab();
  if (tab.url && isTrustedWorkspaceSenderUrl(tab.url) && isJobsAppPath(new URL(tab.url).pathname)) {
    const settings = await getSettings();
    if (isTrustedWorkspaceUrl(tab.url, new URL(settings.appBase).origin)) {
      const outbox = await readOutbox();
      return {
        job: null,
        status: 'untracked',
        tracking: false,
        outboxCount: outbox.length,
        tabId: tab.id,
        handoff: null,
      };
    }
  }
  const job = await extractFromTab(tab.id, tab.url);
  const status = await lookupStatus(job);
  await maybeRefreshTrackedJob(job, status, await getSettings()).catch(() => {});
  const outbox = await readOutbox();
  const trackingOn = await tracking.trackingEnabled([
    job.url || job.canonicalUrl,
    ...(job.embeddedAtsOrigins || []),
  ]);
  const settings = await getSettings();
  await setBadge(tab.id, status.status, {
    queued: status.queued,
    queueCount: outbox.length,
    offline: status.offline,
    connected: Boolean(settings.connectionToken),
    tracking: trackingOn,
  });
  const handoff = await liveSync.peekHandoffForTab(tab.id, job).catch(() => null);
  return {
    job,
    status,
    outboxCount: outbox.length,
    tracking: trackingOn,
    tabId: tab.id,
    tabUrl: tab.url || '',
    handoff,
    canDisableTracking: true,
    capabilities: { disableTracking: true, diagnostics: true },
  };
}

async function probeApplicationFrames(tabId) {
  let probes;
  try {
    probes = await executeWithDeps({
      target: { tabId, allFrames: true },
      func: fillFormFromVault,
      args: [null],
    });
  } catch {
    probes = await executeWithDeps({
      target: { tabId },
      func: fillFormFromVault,
      args: [null],
    });
  }
  return [
    ...new Set(
      (Array.isArray(probes) ? probes : [])
        .filter((result) => result?.result === true)
        .map((result) => (Number.isInteger(result.frameId) ? result.frameId : 0)),
    ),
  ];
}

const tracking = createTrackingAndAutofill({
  extensionApi,
  CUSTOM_RULES_KEY,
  TRACKING_SCRIPT_PREFIX,
  fetchBootstrap,
  getActiveTab,
  extractFromTab,
  probeApplicationFrames,
  fillFormFromVault,
  undoLastAutofill,
  downloadResumeFile: (...args) => features.downloadResumeFile(...args),
  suggestFieldAnswer: (...args) => features.suggestFieldAnswer(...args),
  saveLibraryAnswer: (...args) => features.saveLibraryAnswer(...args),
  onFilled: (tab, results) => { telemetry.recordFill(tab.url, results); if (tab.url && (results || []).some((e) => (e?.result?.count ?? e?.result) > 0)) void markTabInProgressIfEligible(tab.url, 'autofill', tab.id); },
});

const { refreshJobOverlay, upsertFromPopup, storePendingSubmission, resolveSubmission, markTabInProgressIfEligible } = createUpsertAndSubmissionHandlers({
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
    getLiveSync: () => liveSync,
    getFeatures: () => features,
  });

async function handleWatcher(message, sender) {
  const tabId = sender.tab?.id;
  if (!tabId) return { ok: false };
  if (aiApplyRunner.isRunnerTab(tabId)) return { ok: true, detected: false, aiApply: true };
  const frameId = Number.isInteger(sender.frameId) ? sender.frameId : 0;
  if (message.action === 'watcher:inProgress') return message.likelyApplication ? { ok: true, ...(await markTabInProgressIfEligible(message.url || sender.tab?.url || '', boundedText(message.evidence || 'form-input', 40), tabId, frameId)) } : { ok: true, detected: false };
  if (message.action === 'watcher:submission') {
    if (!message.likelyApplication) return { ok: true, detected: false };
    const job = await extractFromTab(tabId, message.url, frameId).catch(() => null);
    if (!job) return { ok: true, detected: false };
    const sanitizedJob = { ...job, url: canonicalizeJobUrl(job.canonicalUrl || job.url) };
    await storePendingSubmission(tabId, frameId, sanitizedJob, {
      ...message,
      url: sanitizedJob.url,
    });
    await setBadge(tabId, 'pending');
    return { ok: true, detected: true };
  }
  const pageUrl = message.url || sender.tab?.url || '';
  const result = await resolveSubmission(
    tabId,
    frameId,
    Boolean(message.successCandidate),
    pageUrl,
  );
  return { ok: true, ...result };
}

const aiApplyRunner = createAiApplyRunner({
  extensionApi,
  getSettings,
  getCustomFieldRules: () => features.getCustomFieldRules(),
  getGrantedScopes: async () => (await features.readBootstrapCache())?.scopes ?? null,
  clientHeaders: companionHeaders,
  onAuthFailure: (settings, code) => connectionLifecycle.noteAuthFailure(settings, code),
  onSubmitted: (run) =>
    features.recordActivity(
      { key: `ai-apply:${run.runId}`, title: run.title, company: run.company },
      'applied',
    ),
  onRunEnded: (run) => telemetry.recordRunner(run),
});

const dailyPlan = createDailyPlan({ extensionApi, getSettings, apiRequest, WEEKLY_GOAL_KEY });

const features = createBackgroundFeatures({
  extensionApi,
  clientHeaders: companionHeaders,
  onAuthFailure: (settings, code) => connectionLifecycle.noteAuthFailure(settings, code),
  companionKit,
  API_PREFIX,
  API_FETCH_TIMEOUT_MS,
  NOTES_TAGS_KEY,
  CUSTOM_RULES_KEY,
  REMINDERS_KEY,
  REMINDER_ALARM_PREFIX,
  ACTIVITY_KEY,
  MAX_ACTIVITY_ENTRIES,
  ACTIVITY_TTL_MS,
  ACTIVITY_STATUSES,
  STATUS_KEY,
  OUTBOX_KEY,
  BOOTSTRAP_CACHE_KEY,
  SNAPSHOTS_KEY,
  OVERLAY_PREFS_KEY,
  MAX_SNAPSHOTS,
  APP_THEME_KEY,
  WEEKLY_GOAL_KEY,
  ExtensionStateError,
  ApiError,
  extractFeedJobCards,
  extractPersonLead,
  getSettings,
  connectionIsCurrent,
  apiRequest,
  fetchBootstrap,
  readStatusCache,
  cacheStatus,
  isValidatedJob,
  applicationPayload,
  withOutboxLock,
  readOutbox,
  writeOutbox,
  enqueue,
  flushOutbox,
  getActiveTab,
  extractFromTab,
  getAiApplyRunner: () => aiApplyRunner,
  invalidateJobFitCache,
  withStorageKeyLock,
  applicationSync,
  dailyPlan,
});

const connectionLifecycle = createConnectionLifecycle({
  extensionApi,
  ACCOUNT_ID_KEY,
  getSettings,
  connectionIsCurrent,
  apiRequestWithSettings,
  readBootstrapCache: () => features.readBootstrapCache(),
  refreshBootstrap: () => features.getCompanionBootstrap({ refresh: true }),
  replaceToken: replaceConnectionToken,
  runnerBusy: async () =>
    aiApplyRunBusy(
      (await extensionApi.storage.local.get(AI_APPLY_STATE_KEY))?.[AI_APPLY_STATE_KEY],
    ),
});

const liveSync = createLiveSync({
  extensionApi,
  isTrustedWorkspaceSenderUrl,
  getSettings,
  STATUS_KEY,
  withStatusCacheLock,
  readStatusCache,
});

const pairing = createPairing({
  extensionApi,
  configuredWorkspaceOrigin,
  defaultWorkspaceOrigin,
  ACCOUNT_ID_KEY,
  getAiApplyRunner: () => aiApplyRunner,
  getSettings,
  saveSettings,
  cleanBase,
  testConnectionSettings,
  verifyConnectionSettings,
  readBootstrapCache: () => features.readBootstrapCache(),
  connection: connectionLifecycle,
  notifyWorkspaceTabs: (type, data) => liveSync.notifyWorkspaceTabs(type, data),
});

const tabImport = createTabImport({
  extensionApi,
  isTrustedWorkspaceSenderUrl,
  canonicalizeJobUrl,
  extractFeedJobCards,
  extractJobPage,
  isValidatedJob,
  catalogMatch,
  batchStatusLookup: (...args) => features.batchStatusLookup(...args),
  getSettings,
  enqueue,
  flushOutbox,
  readOutbox,
  MAX_OUTBOX_ITEMS,
});

const { handleBridgeMessage, handleOverlayMessage, setupContextMenus, registerSurfaceListeners } =
  createSurfaceHandlers({
    extensionApi,
    companionKit,
    getCachedAppBase,
    getAiApplyRunner: () => aiApplyRunner,
    getSettings,
    publicSettings,
    readBootstrapCache: () => features.readBootstrapCache(),
    rememberAppTheme: (...args) => features.rememberAppTheme(...args),
    readCompanionSummary: (...args) => features.readCompanionSummary(...args),
    extractFromTab,
    probeApplicationFrames,
    supportsTrackedRefresh,
    lookupStatus,
    cachedStatus,
    maybeRefreshTrackedJob,
    catalogMatch,
    fetchExtensionJobFit,
    upsertFromPopup,
    importAndAiApply: (...args) => features.importAndAiApply(...args),
    runAutofill: (...args) => tracking.runAutofill(...args),
    batchStatusLookup: (...args) => features.batchStatusLookup(...args),
    suggestFieldAnswer: (...args) => features.suggestFieldAnswer(...args),
    readOverlayPrefs: (...args) => features.readOverlayPrefs(...args),
    writeOverlayPrefs: (...args) => features.writeOverlayPrefs(...args),
    clipContact: (...args) => features.clipContact(...args),
    toggleHighlightInActiveTab: (...args) => features.toggleHighlightInActiveTab(...args),
    listApplicationsForSearch: (...args) => features.listApplicationsForSearch(...args),
    exportApplicationData: (...args) => features.exportApplicationData(...args),
    getActiveTab,
    savePendingHandoff: (...args) => features.savePendingHandoff(...args),
    pairing,
    connection: connectionLifecycle,
    liveSync,
    tabImport,
  });

void getSettings().catch(() => {});
void migratePlaintextToken().catch(() => {});
void scrubLegacyVaultCopies().catch(() => {});
extensionApi.storage?.onChanged?.addListener?.((changes, area) => {
  if (area === 'local' && changes?.[SETTINGS_KEY]) {
    updateCachedAppBase((changes[SETTINGS_KEY].newValue || {}).appBase);
  }
});

const portal = createPortalController({
  apiRequest,
  getSettings,
  getActiveTab,
  executeWithDeps,
  boundedText,
  isRecord,
  API_PREFIX,
  API_FETCH_TIMEOUT_MS,
  companionHeaders,
  requireCurrentConnection,
  onAuthFailure: (settings, code) => connectionLifecycle.noteAuthFailure(settings, code),
});
const handleMessage = createMessageRouter({
  extensionApi, authorizeMessage, handleBridgeMessage, handleOverlayMessage,
  inspectActiveTab, publicSettings, saveSettings, testConnectionSettings,
  upsertFromPopup, refreshJobOverlay, getActiveTab, cachedStatus, catalogMatch,
  fetchExtensionJobFit, getDiagnostics, flushOutbox, retryDeadLetters, handleWatcher,
  getSettings, localDataSummary, eraseLocalData, pairing, tabImport, telemetry,
  dailyPlan, aiApplyRunner, applicationSync, tracking, features, portal,
});

extensionApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((error) =>
      sendResponse({
        ok: false,
        error: error?.message || String(error),
        status: error?.status || 0,
        ...(error?.code ? { code: error.code } : {}),
      }),
    );
  return true;
});

registerBackgroundLifecycle({
  extensionApi,
  RETRY_ALARM,
  ROTATION_ALARM,
  AI_APPLY_ALARM,
  TELEMETRY_ALARM,
  REMINDERS_KEY,
  REMINDER_ALARM_PREFIX,
  PENDING_KEY,
  cleanupStaleState,
  migratePlaintextToken,
  connectionLifecycle,
  flushOutbox,
  retryDeadLetters,
  setupContextMenus,
  registerSurfaceListeners,
  aiApplyRunner,
  telemetry,
  liveSync,
  pairing,
  withPendingSubmissionLock,
});
