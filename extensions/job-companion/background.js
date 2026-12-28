import { fillFormFromVault, undoLastAutofill } from './fill.js';
import { executeScriptWithDeps } from './page-deps.js';
import { createPageReader } from './background-page-read.js';
import { AI_APPLY_ALARM, AI_APPLY_STATE_KEY } from './ai-apply.js';
import { TELEMETRY_ALARM, createTelemetry } from './background-telemetry.js';
import {
  boundedText,
  isRecord,
  normalizeStatus,
  validLifecycleStatus,
} from './background-helpers.js';
import { createOutboxController } from './background-outbox.js';
import { PATCH_KIND, fitPayloadBudget, parseRetryAfter, shrinkPayloadForRetry } from './background-sync-model.js';
import { createApplicationSync } from './background-sync.js';
import { createTokenVault } from './background-token-vault.js';
import {
  CONNECTION_HEALTH_KEY,
  ROTATION_ALARM,
  ROTATION_STATE_KEY,
  companionBuildKind,
  companionClientHeaders,
} from './background-connection.js';
import { isTrustedWorkspaceUrl } from './workspace-origins.js';
import { ApiError, ExtensionStateError, createMessageAuthorizer, plainError } from './background-auth.js';
import { createSettingsManager } from './background-settings.js';
import { createCatalogAndStatusHelpers } from './background-catalog.js';
import { changesApplications, createStatusLookup } from './background-lookup.js';
import { createMessageRouter } from './background-messages.js';
import { createTabAndWatcherHandlers } from './background-tabs.js';
import { createCompanionServices } from './background-services.js';
import { registerBackgroundLifecycle } from './background-lifecycle.js';
import {
  ACCOUNT_DATA_KEY,
  ACCOUNT_ID_KEY,
  ACCOUNT_SCOPED_KEYS,
  API_FETCH_TIMEOUT_MS,
  ARCHIVE_SCOPED_KEYS,
  BOOTSTRAP_CACHE_KEY,
  BY_URL_STATUSES,
  CUSTOM_RULES_KEY,
  DEAD_LETTER_KEY,
  MAX_ARCHIVED_ACCOUNTS,
  MAX_DEAD_LETTER_ITEMS,
  MAX_OUTBOX_ITEMS,
  MAX_RETRY_ATTEMPTS,
  MAX_STATUS_CACHE_ENTRIES,
  NOTES_TAGS_KEY,
  OUTBOX_KEY,
  OUTBOX_LOCK_KEY,
  OUTBOX_LOCK_TTL_MS,
  OUTBOX_LOCK_WAIT_MS,
  PENDING_KEY,
  PENDING_TTL_MS,
  REMINDERS_KEY,
  REMINDER_ALARM_PREFIX,
  RETRY_ALARM,
  RETRY_BASE_MS,
  RETRY_MAX_MS,
  RETRY_WINDOW_MS,
  SETTINGS_KEY,
  SNAPSHOTS_KEY,
  STATUS_CACHE_TTL_MS,
  STATUS_KEY,
  SYNC_KEY,
  TRACKING_SCRIPT_PREFIX,
  WEEKLY_GOAL_KEY,
} from './background-constants.js';
import { companionKit } from './background-kit.js';

const extensionApi = globalThis.browser || globalThis.chrome;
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
    throw new ApiError(plainError(error), 0);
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
    const rawCode = typeof body?.code === 'string' ? body.code : typeof body?.reason === 'string' ? body.reason : '';
    const scopeDenied = response.status === 403 && rawCode === 'insufficient_scope';
    const message =
      (typeof body?.detail === 'string' && body.detail) ||
      (typeof body?.error === 'string' && body.error) ||
      body?.message ||
      (typeof body?.title === 'string' && body.title) ||
      (scopeDenied
        ? 'This browser’s Linear Jobs connection is not allowed to do that. Re-pair from Linear Jobs.'
        : response.status === 401
          ? 'Connect the extension with a fresh token from Linear Jobs.'
          : `Linear Jobs API returned HTTP ${response.status}.`);
    const code = scopeDenied ? 'insufficient_scope' : boundedText(rawCode, 40);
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
  if (changesApplications(path, options.method)) noteApplicationWrite();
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

const cacheWrittenStatus = (...args) =>
  cacheStatus(...args).finally(() => noteApplicationWrite());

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
  cacheStatus: cacheWrittenStatus,
  patchDelivered: (operation, body, outbox) => {
    liveSync.noteDelivered(body);
    return applicationSync.patchDelivered(operation, body, outbox);
  },
  upsertDelivered: async (operation, body, outbox) => {
    liveSync.noteDelivered(body);
    await capture.rememberHandled(operation.payload).catch(() => {});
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
  cacheStatus: cacheWrittenStatus,
  withOutboxLock,
  withStorageKeyLock,
  readOutbox,
  writeOutbox,
  readDeadLetters,
  writeDeadLetters,
  requireCurrentConnection,
  flushOutbox,
  isFlushing,
  alignReminder: (...args) => features.alignReminder(...args),
});

const { extractFromTab, probeApplicationFrames, readPageJob, readPageForms } = createPageReader({
  executeWithDeps,
  isValidatedJob,
  telemetry,
});

const { lookupStatus, maybeRefreshTrackedJob, noteApplicationWrite } = createStatusLookup({
  getSettings,
  apiRequest,
  isValidatedJob,
  applicationPayload,
  cachedStatus,
  cacheStatus,
  connectionIsCurrent,
  withOutboxLock,
  readOutbox,
  hasPendingWrite,
  applicationSync,
});

const { getActiveTab, inspectActiveJob, inspectActiveTab, handleWatcher } =
  createTabAndWatcherHandlers({
    extensionApi,
    isTrustedWorkspaceSenderUrl,
    getSettings,
    readPageJob,
    lookupStatus,
    maybeRefreshTrackedJob,
    readOutbox,
    setBadge,
    tracking: { trackingEnabled: (...args) => tracking.trackingEnabled(...args) },
    capture: {
      covers: (...args) => capture.covers(...args),
      mayTrack: (...args) => capture.mayTrack(...args),
      mayRecordApplied: (...args) => capture.mayRecordApplied(...args),
    },
    liveSync: { peekHandoffForTab: (...args) => liveSync.peekHandoffForTab(...args) },
    aiApplyRunner: { isRunnerTab: (tabId) => aiApplyRunner.isRunnerTab(tabId) },
    extractFromTab,
    storePendingSubmission: (...args) => storePendingSubmission(...args),
    resolveSubmission: (...args) => resolveSubmission(...args),
    markTabInProgressIfEligible: (...args) => markTabInProgressIfEligible(...args),
  });

const {
  tracking,
  refreshJobOverlay,
  upsertFromPopup,
  storePendingSubmission,
  resolveSubmission,
  markTabInProgressIfEligible,
  aiApplyRunner,
  dailyPlan,
  features,
  connectionLifecycle,
  liveSync,
  pairing,
  tabImport,
  capture,
  sites,
  toolkit,
  portal,
  handleBridgeMessage,
  handleOverlayMessage,
  setupContextMenus,
  registerSurfaceListeners,
} = createCompanionServices({
  extensionApi, companionKit, telemetry, API_PREFIX, companionHeaders,
  configuredWorkspaceOrigin, defaultWorkspaceOrigin, isTrustedWorkspaceSenderUrl,
  getCachedAppBase, getSettings, publicSettings, saveSettings, cleanBase,
  testConnectionSettings, verifyConnectionSettings, connectionIsCurrent,
  requireCurrentConnection, apiRequest, apiRequestWithSettings, fetchBootstrap,
  replaceConnectionToken, aiApplyRunBusy, withStatusCacheLock, readStatusCache,
  noteApplicationWrite, isValidatedJob, catalogMatch, enqueue, flushOutbox,
  readOutbox, writeOutbox, readDeadLetters, extractFromTab, probeApplicationFrames,
  readPageJob, readPageForms, lookupStatus, maybeRefreshTrackedJob,
  fetchExtensionJobFit, invalidateJobFitCache, cachedStatus, cacheStatus,
  cleanupStaleState, setBadge, applicationPayload, withOutboxLock,
  withPendingSubmissionLock, withStorageKeyLock, applicationSync, getActiveTab,
  executeWithDeps, fillFormFromVault, undoLastAutofill,
  TRACKING_SCRIPT_PREFIX, PENDING_KEY, PENDING_TTL_MS, BY_URL_STATUSES,
  markTabInProgressIfEligibleRef: (...args) => markTabInProgressIfEligible(...args),
});

void getSettings().catch(() => {});
void migratePlaintextToken().catch(() => {});
void scrubLegacyVaultCopies().catch(() => {});
extensionApi.storage?.onChanged?.addListener?.((changes, area) => {
  if (area === 'local' && changes?.[SETTINGS_KEY]) {
    updateCachedAppBase((changes[SETTINGS_KEY].newValue || {}).appBase);
  }
});

const handleMessage = createMessageRouter({
  extensionApi, authorizeMessage, handleBridgeMessage, handleOverlayMessage,
  inspectActiveTab, inspectActiveJob, publicSettings, saveSettings, testConnectionSettings,
  upsertFromPopup, refreshJobOverlay, getActiveTab, cachedStatus, catalogMatch,
  fetchExtensionJobFit, getDiagnostics, flushOutbox, retryDeadLetters, handleWatcher,
  getSettings, localDataSummary, eraseLocalData, pairing, connectionLifecycle, tabImport, telemetry,
  dailyPlan, aiApplyRunner, applicationSync, tracking, features, portal, capture, sites, toolkit,
});

extensionApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((error) =>
      sendResponse({
        ok: false,
        error: plainError(error),
        status: error?.status || 0,
        ...(error?.code ? { code: error.code } : {}),
      }),
    );
  return true;
});

registerBackgroundLifecycle({
  extensionApi,
  RETRY_ALARM,
  OUTBOX_KEY,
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
  capture,
  sites,
  toolkit,
  withPendingSubmissionLock, withStorageKeyLock,
});
