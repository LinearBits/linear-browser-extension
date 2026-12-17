import { fillFormFromVault, undoLastAutofill } from './fill.js';
import {
  canonicalizeJobUrl,
  detectAts,
  extractJobPage,
  extractFeedJobCards,
  extractPersonLead,
  fingerprintJob,
  preferEmbeddedJob,
} from './extract.js';
import { AI_APPLY_ALARM, AI_APPLY_STATE_KEY, createAiApplyRunner } from './ai-apply.js';
import { TELEMETRY_ALARM, createTelemetry } from './background-telemetry.js';
import { buildLearnPrepPlan } from './learn-prep.js';
import {
  boundedNumber,
  boundedStringList,
  boundedText,
  catalogJobIdFrom,
  catalogMatchKey,
  fitDetectionBudget,
  isRecord,
  isoTimestamp,
  matchFields,
  normalizeStatus,
  originPatterns,
  postCapture,
  sanitizeInsights,
  sanitizeLeadFields,
  staleRecord,
  successOriginAllowed,
  uniqueId,
  validLifecycleStatus,
} from './background-helpers.js';
import { createOutboxController } from './background-outbox.js';
import { operationKey } from './background-outbox-ops.js';
import {
  PATCH_KIND,
  fitPayloadBudget,
  parseRetryAfter,
  shrinkPayloadForRetry,
} from './background-sync-model.js';
import { createApplicationSync } from './background-sync.js';
import { createTrackingAndAutofill } from './background-tracking.js';
import { createBackgroundFeatures } from './background-features.js';
import { createSurfaceHandlers } from './background-surfaces.js';
import { createTokenVault, isSealedToken } from './background-token-vault.js';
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
// The bootstrap cache (profile summary) and daily plan are refetched after a switch, never archived.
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
const BY_URL_STATUSES = new Set(['saved', 'applied']);
const API_FETCH_TIMEOUT_MS = 30_000;
const OUTBOX_LOCK_TTL_MS = 30_000;
const OUTBOX_LOCK_WAIT_MS = 5_000;
/** Actions that must only come from this extension's UI pages (popup/sidepanel), never foreign extensions or arbitrary page content scripts. */
const PRIVILEGED_ACTIONS = new Set([
  'setSettings',
  'testConnection',
  'save',
  'markApplied',
  'fill',
  'fillSelected',
  'previewAutofill',
  'undoAutofill',
  'formAssist',
  'enableTracking',
  'disableTracking',
  'flushOutbox',
  'retryDeadLetters',
  'getDeadLetters',
  'deleteDeadLetter',
  'clearDeadLetters',
  'exportDeadLetters',
  'resolveConflict',
  'openSidePanel',
  'setStatus',
  'checkDuplicate',
  'saveNotesTags',
  'getNotesTags',
  'setFollowUpReminder',
  'clearFollowUpReminder',
  'getCustomFieldRules',
  'saveCustomFieldRule',
  'deleteCustomFieldRule',
  'getOutboxDetails',
  'deleteOutboxItem',
  'retryOutboxItem',
  'exportApplicationData',
  'aiApply:getState',
  'aiApply:setEnabled',
  'aiApply:setProofScreenshots',
  'aiApply:runNow',
  'aiApply:focusNeedsUser',
  'importAndAiApply',
  'getCompanionBootstrap',
  'listResumes',
  'setActiveResume',
  'recommendResumes',
  'downloadResumeFile',
  'scoreAts',
  'listCoverLetters',
  'generateCoverLetter',
  'suggestAnswer',
  'saveAnswer',
  'getIntel',
  'catalogMatch',
  'jobFit',
  'listContacts',
  'clipContact',
  'toggleHighlightKeywords',
  'scanFeedCards',
  'batchSaveJobs',
  'saveSnapshot',
  'getSnapshots',
  'deleteSnapshot',
  'getLearnPrep',
  'listPipeline',
  'patchApplication',
  'getInboxSummary',
  'getOverlayPrefs',
  'setOverlayPrefs',
  'getTelemetrySettings',
  'setTelemetryEnabled',
  'getFollowUpQueue',
  'actFollowUp',
  'getFastTrackPlaybook',
  'getDailyPlan',
  'getTodayCounts',
  'setWeeklyGoal',
  'extractPersonLead',
  'getNetworkOverview',
  'consumePendingHandoff',
  'localDataSummary',
  'eraseLocalData',
  'getPendingPairing',
  'confirmPairing',
]);
const DEFAULT_SETTINGS = {
  apiBase: defaultWorkspaceOrigin,
  appBase: `${defaultWorkspaceOrigin}/jobs`,
  connectionToken: '',
};

class ApiError extends Error {
  constructor(message, status = 0, code = '', { body = null, retryAfterMs = 0 } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    if (code) this.code = code;
    if (body) this.body = body;
    if (retryAfterMs) this.retryAfterMs = retryAfterMs;
  }
}

class ExtensionStateError extends Error {
  constructor(message, code, status = 0) {
    super(message);
    this.name = 'ExtensionStateError';
    this.code = code;
    this.status = status;
  }
}

const CONTENT_SCRIPT_ACTIONS = new Set(['watcher:submission', 'watcher:page', 'watcher:ready']);
const BRIDGE_ACTIONS = new Set([
  'bridge:ping',
  'bridge:pair',
  'bridge:openSidePanel',
  'bridge:setAiApplyRunner',
  'bridge:runAiApplyNow',
  'bridge:focusRunTab',
  'bridge:openJob',
  'bridge:getTelemetry',
  'bridge:getRunSnapshot',
  'bridge:applicationsChanged',
  'bridge:listJobTabs',
  'bridge:scanTabJobs',
  'bridge:importJobs',
]);
const OVERLAY_ACTIONS = new Set([
  'overlay:getState',
  'overlay:save',
  'overlay:autofill',
  'overlay:batchStatus',
  'overlay:suggestAnswer',
  'overlay:openSidePanel',
  'overlay:snoozeDomain',
  'overlay:queueAiApply',
  'overlay:aiApplyTakeOver',
  'overlay:openAiApply',
]);

function isTrustedWorkspaceSenderUrl(rawUrl) {
  return isTrustedWorkspaceUrl(rawUrl, configuredWorkspaceOrigin);
}

function authorizeMessage(message, sender) {
  const ownId = extensionApi.runtime?.id;
  if (sender?.id && ownId && sender.id !== ownId) {
    return { ok: false, error: 'Unauthorized sender.' };
  }
  const action = message?.action;
  const extensionOrigin =
    typeof extensionApi.runtime?.getURL === 'function' ? extensionApi.runtime.getURL('') : '';
  const isTopFrame = sender?.frameId === 0 || sender?.frameId == null;
  const isOwnExtensionDocument =
    Boolean(extensionOrigin) &&
    isTopFrame &&
    String(sender?.url || '').startsWith(extensionOrigin) &&
    (!sender?.tab?.url || String(sender.tab.url).startsWith(extensionOrigin));

  // Content scripts always attach a web sender.tab — default-deny every action outside explicit narrow allowlists.
  if (sender?.tab && !isOwnExtensionDocument) {
    if (CONTENT_SCRIPT_ACTIONS.has(action)) return null;
    if (OVERLAY_ACTIONS.has(action) && sender.tab.id && isTopFrame) return null;
    // The "Draft with Linear" chip also runs in embedded application frames.
    if (action === 'overlay:suggestAnswer' && sender.tab.id) return null;
    if (
      BRIDGE_ACTIONS.has(action) &&
      isTopFrame &&
      isTrustedWorkspaceSenderUrl(sender.url || sender.tab.url)
    ) {
      return null;
    }
    return { ok: false, error: 'Unauthorized sender.' };
  }
  if (!PRIVILEGED_ACTIONS.has(action) && CONTENT_SCRIPT_ACTIONS.has(action)) {
    return null;
  }
  if (PRIVILEGED_ACTIONS.has(action)) {
    return isOwnExtensionDocument ? null : { ok: false, error: 'Unauthorized sender.' };
  }
  if (sender?.url && extensionOrigin && !String(sender.url).startsWith(extensionOrigin)) {
    return { ok: false, error: 'Unauthorized sender.' };
  }
  return null;
}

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

let cachedAppBase = DEFAULT_SETTINGS.appBase;
let cachedAppBaseLoaded = false;

function getCachedAppBase() {
  return cachedAppBaseLoaded ? cachedAppBase : '';
}

async function getSettings() {
  const stored = await extensionApi.storage.local.get(SETTINGS_KEY);
  const value = stored[SETTINGS_KEY] || {};
  let connectionToken = '';
  let tokenUnreadable = false;
  let tokenUnavailable = false;
  // A plaintext token (an older build wrote it, or it awaits migration) is the newer one.
  if (typeof value.connectionToken === 'string' && value.connectionToken) {
    connectionToken = value.connectionToken;
  } else if (isSealedToken(value.tokenCipher)) {
    try {
      connectionToken = (await tokenVault.open(value.tokenCipher)) || '';
    } catch {
      tokenUnavailable = true;
    }
    tokenUnreadable = !connectionToken;
  }
  const resolved = {
    apiBase: cleanBase(value.apiBase, DEFAULT_SETTINGS.apiBase),
    appBase: cleanBase(value.appBase, DEFAULT_SETTINGS.appBase),
    connectionToken,
    refreshTrackedJobs: value.refreshTrackedJobs === true,
    ...(tokenUnreadable ? { tokenUnreadable: true } : {}),
    ...(tokenUnavailable ? { tokenUnavailable: true } : {}),
  };
  cachedAppBase = resolved.appBase;
  cachedAppBaseLoaded = true;
  return resolved;
}

// What chrome.storage.local keeps: the token only as ciphertext.
async function sealedSettings(next) {
  const { connectionToken, tokenUnreadable: _unreadable, tokenUnavailable: _unavailable, ...rest } = next;
  if (!connectionToken) return { ...rest, connectionToken: '' };
  if (!tokenVault.available) return { ...rest, connectionToken };
  return { ...rest, tokenCipher: await tokenVault.seal(connectionToken) };
}

async function migratePlaintextToken() {
  if (!tokenVault.available) return;
  const initial = (await extensionApi.storage.local.get(SETTINGS_KEY))?.[SETTINGS_KEY];
  if (!isRecord(initial) || !initial.connectionToken) return;
  await withOutboxLock(async () => {
    const latest = (await extensionApi.storage.local.get(SETTINGS_KEY))?.[SETTINGS_KEY];
    if (!isRecord(latest) || !latest.connectionToken) return;
    const { connectionToken, ...rest } = latest;
    const tokenCipher = await tokenVault.seal(String(connectionToken));
    await extensionApi.storage.local.set({ [SETTINGS_KEY]: { ...rest, tokenCipher } });
  });
}

async function publicSettings() {
  const settings = await getSettings();
  const health = await connectionLifecycle.health(settings);
  return {
    apiBase: settings.apiBase,
    appBase: settings.appBase,
    connected: Boolean(settings.connectionToken),
    refreshTrackedJobs: settings.refreshTrackedJobs,
    needsReconnect: health.needsReconnect,
    ...(health.reason ? { reconnectReason: health.reason } : {}),
  };
}

function aiApplyRunBusy(runnerState) {
  return Boolean(runnerState?.active || runnerState?.pendingFinish || aiApplyRunner.isBusy());
}

function aiApplyBlocksAccountChange(runnerState) {
  return Boolean(
    runnerState?.enabled ||
      runnerState?.active ||
      runnerState?.pendingFinish ||
      aiApplyRunner.isBusy(),
  );
}

function stripArchivedBootstrap(archives) {
  return Object.fromEntries(
    Object.entries(archives).map(([key, archive]) => {
      if (!isRecord(archive) || !(BOOTSTRAP_CACHE_KEY in archive)) return [key, archive];
      const { [BOOTSTRAP_CACHE_KEY]: _dropped, ...rest } = archive;
      return [key, rest];
    }),
  );
}

// Older versions archived each account's bootstrap (profile and saved answers).
function archivesWithoutBootstrap(archives) {
  if (!isRecord(archives)) return {};
  const holdsBootstrap = Object.values(archives).some(
    (archive) => isRecord(archive) && BOOTSTRAP_CACHE_KEY in archive,
  );
  return holdsBootstrap ? { [ACCOUNT_DATA_KEY]: stripArchivedBootstrap(archives) } : {};
}

function hasLegacyVaultCopies(stored) {
  const boot = stored?.[BOOTSTRAP_CACHE_KEY];
  return (
    (isRecord(boot) && 'answers' in boot) ||
    Object.keys(archivesWithoutBootstrap(stored?.[ACCOUNT_DATA_KEY])).length > 0
  );
}

// Saved answers now live only in session storage; drop disk copies older versions wrote.
// Without a connection no profile copy may stay on disk at all.
async function scrubLegacyVaultCopies() {
  const keys = [BOOTSTRAP_CACHE_KEY, ACCOUNT_DATA_KEY];
  const [initial, settings] = await Promise.all([extensionApi.storage.local.get(keys), getSettings()]);
  const orphaned = !settings.connectionToken && initial[BOOTSTRAP_CACHE_KEY] != null;
  if (!orphaned && !hasLegacyVaultCopies(initial)) return;
  await withOutboxLock(async () => {
    const stored = await extensionApi.storage.local.get(keys);
    const boot = stored[BOOTSTRAP_CACHE_KEY];
    const patch = archivesWithoutBootstrap(stored[ACCOUNT_DATA_KEY]);
    const disconnected = !(await getSettings()).connectionToken;
    if (!disconnected && isRecord(boot) && 'answers' in boot) {
      const { answers: _dropped, ...rest } = boot;
      patch[BOOTSTRAP_CACHE_KEY] = rest;
    }
    if (Object.keys(patch).length) await extensionApi.storage.local.set(patch);
    if (disconnected && boot != null) {
      if (extensionApi.storage.local.remove) await extensionApi.storage.local.remove(BOOTSTRAP_CACHE_KEY);
      else await extensionApi.storage.local.set({ [BOOTSTRAP_CACHE_KEY]: null });
    }
  });
}

function countQueuedUpdates(stored) {
  const count = (scope) =>
    (Array.isArray(scope?.[OUTBOX_KEY]) ? scope[OUTBOX_KEY].length : 0) +
    (Array.isArray(scope?.[DEAD_LETTER_KEY]) ? scope[DEAD_LETTER_KEY].length : 0);
  const archives = isRecord(stored[ACCOUNT_DATA_KEY]) ? Object.values(stored[ACCOUNT_DATA_KEY]) : [];
  return {
    queued: count(stored) + archives.reduce((sum, archive) => sum + count(archive), 0),
    archivedAccounts: archives.length,
  };
}

async function localDataSummary() {
  const stored = await extensionApi.storage.local.get([
    OUTBOX_KEY,
    DEAD_LETTER_KEY,
    ACCOUNT_DATA_KEY,
    AI_APPLY_STATE_KEY,
  ]);
  return {
    ...countQueuedUpdates(stored),
    aiApplyBusy: aiApplyBlocksAccountChange(stored[AI_APPLY_STATE_KEY]),
  };
}

// "Disconnect and erase local data": every account-scoped key, every archive,
// and the session copy of saved answers. The API and app URLs stay.
async function eraseLocalData() {
  let erasedConnection = null;
  const erased = await withOutboxLock(async () => {
    const stored = await extensionApi.storage.local.get([
      SETTINGS_KEY,
      ACCOUNT_DATA_KEY,
      ...ACCOUNT_SCOPED_KEYS,
    ]);
    if (aiApplyBlocksAccountChange(stored[AI_APPLY_STATE_KEY])) {
      throw new Error('Pause AI Apply and let its current run finish before erasing local data.');
    }
    const counts = countQueuedUpdates(stored);
    await telemetry.clear();
    for (const key of Object.keys(stored[REMINDERS_KEY] || {})) {
      await extensionApi.alarms?.clear?.(`${REMINDER_ALARM_PREFIX}${key}`);
    }
    const current = await getSettings();
    await extensionApi.storage.local.remove([
      ...ACCOUNT_SCOPED_KEYS,
      ACCOUNT_DATA_KEY,
      ACCOUNT_ID_KEY,
      WEEKLY_GOAL_KEY,
      CONNECTION_HEALTH_KEY,
      ROTATION_STATE_KEY,
    ]);
    await extensionApi.storage.local.set({
      [SETTINGS_KEY]: {
        apiBase: current.apiBase,
        appBase: current.appBase,
        connectionToken: '',
        refreshTrackedJobs: false,
      },
    });
    erasedConnection = current;
    return counts;
  });
  await clearVaultSessionCache();
  if (erasedConnection?.connectionToken) await connectionLifecycle.revokeToken(erasedConnection);
  return { ...erased, settings: await publicSettings() };
}

async function saveSettings(input, { verified = null } = {}) {
  const current = await getSettings();
  const nextApiBase = cleanBase(input?.apiBase, current.apiBase);
  const nextAppBase = cleanBase(input?.appBase, current.appBase);
  const apiBaseChanged = nextApiBase !== current.apiBase;
  const providedToken =
    typeof input?.connectionToken === 'string' && input.connectionToken.trim()
      ? input.connectionToken.trim()
      : '';
  // Never inherit a Bearer token across apiBase origins — that is the token-exfiltration path.
  let nextToken = apiBaseChanged ? providedToken : providedToken || current.connectionToken;
  if (input?.clearToken) nextToken = '';

  let accountId = '';
  let verifiedBody = null;
  if (nextToken && (apiBaseChanged || providedToken || !current.connectionToken)) {
    const reused =
      verified?.apiBase === nextApiBase && verified?.connectionToken === nextToken ? verified : null;
    const confirmed =
      reused ||
      (await verifyConnectionSettings({
        apiBase: nextApiBase,
        appBase: nextAppBase,
        connectionToken: nextToken,
      }));
    accountId = `${nextApiBase}|${confirmed.profileId}`;
    verifiedBody = confirmed.body;
  }
  let verifiedPreviousId = '';
  const storedIdentity = accountId
    ? (await extensionApi.storage.local.get(ACCOUNT_ID_KEY))[ACCOUNT_ID_KEY]
    : '';
  if (
    accountId &&
    !storedIdentity &&
    current.connectionToken &&
    (current.apiBase !== nextApiBase || current.connectionToken !== nextToken)
  ) {
    try {
      const previous = await testConnectionSettings(current);
      verifiedPreviousId = `${current.apiBase}|${previous.profileId}`;
    } catch {
      // A revoked legacy token cannot establish ownership of its local queue.
    }
  }

  const next = {
    apiBase: nextApiBase,
    appBase: nextAppBase,
    connectionToken: nextToken,
    refreshTrackedJobs:
      nextToken === current.connectionToken && !apiBaseChanged
        ? typeof input?.refreshTrackedJobs === 'boolean'
          ? input.refreshTrackedJobs
          : current.refreshTrackedJobs
        : false,
  };
  // An unreadable token stays sealed unless this save replaces or clears it:
  // a key that failed to load now may load on the next try.
  const keepSealed = current.tokenUnreadable && !providedToken && !input?.clearToken && !apiBaseChanged;
  await withOutboxLock(async () => {
    let nextRecord = await sealedSettings(next);
    if (keepSealed) {
      const raw = (await extensionApi.storage.local.get(SETTINGS_KEY))?.[SETTINGS_KEY];
      if (isSealedToken(raw?.tokenCipher)) {
        const { connectionToken: _empty, ...unsealed } = nextRecord;
        nextRecord = { ...unsealed, tokenCipher: raw.tokenCipher };
      }
    }
    const latest = await getSettings();
    if (latest.apiBase !== current.apiBase || latest.connectionToken !== current.connectionToken) {
      throw new Error('The connection changed while saving. Try again.');
    }
    if (!accountId) {
      if (current.connectionToken && !next.connectionToken) {
        const stored = await extensionApi.storage.local.get([AI_APPLY_STATE_KEY, ACCOUNT_DATA_KEY]);
        if (aiApplyBlocksAccountChange(stored[AI_APPLY_STATE_KEY])) {
          throw new Error('Pause AI Apply and let its current run finish before disconnecting.');
        }
        await telemetry.clear();
        // Queued work and notes stay for a re-pair of the same account; the
        // profile copy does not.
        await extensionApi.storage.local.set({
          [SETTINGS_KEY]: nextRecord,
          [BOOTSTRAP_CACHE_KEY]: null,
          ...archivesWithoutBootstrap(stored[ACCOUNT_DATA_KEY]),
        });
        return;
      }
      if (apiBaseChanged || input?.clearToken) await telemetry.clear();
      await extensionApi.storage.local.set({ [SETTINGS_KEY]: nextRecord });
      return;
    }

    const stored = await extensionApi.storage.local.get([
      ACCOUNT_ID_KEY,
      ACCOUNT_DATA_KEY,
      ...ACCOUNT_SCOPED_KEYS,
    ]);
    let previousId = String(stored[ACCOUNT_ID_KEY] || '');
    if (!previousId && current.connectionToken) {
      if (current.apiBase === nextApiBase && current.connectionToken === nextToken) {
        previousId = accountId;
      } else {
        previousId = verifiedPreviousId;
      }
    }
    const hasLocalData = ACCOUNT_SCOPED_KEYS.some((key) => stored[key] != null);
    const switching = (previousId && previousId !== accountId) || (!previousId && hasLocalData);
    if (switching) {
      if (aiApplyBlocksAccountChange(stored[AI_APPLY_STATE_KEY])) {
        throw new Error('Pause AI Apply and let its current run finish before changing accounts.');
      }
      if (
        !previousId &&
        ((stored[OUTBOX_KEY] || []).length || (stored[DEAD_LETTER_KEY] || []).length)
      ) {
        throw new Error(
          'Pending updates belong to an unverified previous account. Reconnect it, or retry failed updates, export the queue, and clear pending updates before changing accounts.',
        );
      }
      const archives = isRecord(stored[ACCOUNT_DATA_KEY])
        ? stripArchivedBootstrap(stored[ACCOUNT_DATA_KEY])
        : {};
      const prevArchiveKey = previousId || 'legacy:unidentified';
      delete archives[prevArchiveKey];
      archives[prevArchiveKey] = Object.fromEntries(
        ARCHIVE_SCOPED_KEYS.map((key) => [key, stored[key] ?? null]),
      );
      const restored = isRecord(archives[accountId]) ? archives[accountId] : {};
      delete archives[accountId];
      const trimmedEntries = Object.entries(archives).slice(-MAX_ARCHIVED_ACCOUNTS);
      const boundedArchives = Object.fromEntries(trimmedEntries);
      const defaults = {
        [OUTBOX_KEY]: [],
        [DEAD_LETTER_KEY]: [],
        [STATUS_KEY]: {},
        [PENDING_KEY]: {},
        [BOOTSTRAP_CACHE_KEY]: null,
        [SNAPSHOTS_KEY]: [],
        linearJobNotesTags: {},
        linearJobCustomRules: [],
        linearJobReminders: {},
        linearJobRecentJobsV1: [],
        [AI_APPLY_STATE_KEY]: { enabled: false },
      };
      const scoped = Object.fromEntries(
        ACCOUNT_SCOPED_KEYS.map((key) => [key, restored[key] ?? defaults[key] ?? null]),
      );
      scoped[AI_APPLY_STATE_KEY] = { ...scoped[AI_APPLY_STATE_KEY], enabled: false };
      await telemetry.clear();
      try {
        await extensionApi.storage.local.set({
          ...scoped,
          [ACCOUNT_DATA_KEY]: boundedArchives,
          [ACCOUNT_ID_KEY]: accountId,
          [SETTINGS_KEY]: nextRecord,
        });
      } catch (storageError) {
        if (!/quota/i.test(String(storageError?.message || storageError))) throw storageError;
        await extensionApi.storage.local.set({
          ...scoped,
          [ACCOUNT_DATA_KEY]: prevArchiveKey in boundedArchives
            ? { [prevArchiveKey]: boundedArchives[prevArchiveKey] }
            : {},
          [ACCOUNT_ID_KEY]: accountId,
          [SETTINGS_KEY]: nextRecord,
        });
      }
      const previousReminders = stored.linearJobReminders || {};
      for (const key of Object.keys(previousReminders)) {
        await extensionApi.alarms?.clear?.(`${REMINDER_ALARM_PREFIX}${key}`);
      }
      for (const [key, reminder] of Object.entries(scoped.linearJobReminders || {})) {
        const when = Date.parse(reminder?.targetDate || '');
        if (when > Date.now()) {
          extensionApi.alarms?.create?.(`${REMINDER_ALARM_PREFIX}${key}`, { when });
        }
      }
    } else {
      const tokenChanged = next.connectionToken !== current.connectionToken;
      if (tokenChanged && current.connectionToken && aiApplyRunBusy(stored[AI_APPLY_STATE_KEY])) {
        throw new Error('Let the current AI Apply run finish before re-pairing this browser.');
      }
      if (apiBaseChanged || (tokenChanged && !previousId)) await telemetry.clear();
      // A new token can carry other scopes: the cached bootstrap described the old one.
      await extensionApi.storage.local.set({
        [SETTINGS_KEY]: nextRecord,
        [ACCOUNT_ID_KEY]: accountId,
        ...(tokenChanged ? { [BOOTSTRAP_CACHE_KEY]: null } : {}),
      });
    }
  });
  if (next.connectionToken !== current.connectionToken || apiBaseChanged) {
    await clearVaultSessionCache();
  }
  if (current.connectionToken && !next.connectionToken) await connectionLifecycle.revokeToken(current);
  if (verifiedBody && next.connectionToken) {
    await withOutboxLock(async () => {
      if (await connectionIsCurrent(next)) await cacheBootstrapSummary(normalizeBootstrap(verifiedBody));
    }).catch(() => {});
  }
  const settings = await publicSettings();
  const reconnectRequested = Boolean(providedToken && next.connectionToken);
  if (
    next.connectionToken &&
    (next.connectionToken !== current.connectionToken || reconnectRequested)
  ) {
    await resumeAuthenticationOperations();
  }
  if (settings.connected) flushOutbox(false).catch(() => {});
  return settings;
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
      throw new ApiError('Linear Job API request timed out.', 408);
    }
    throw new ApiError(error?.message || 'Linear Job API request failed.', 0);
  }
  if (response.status === 204) return {};
  let body;
  try {
    body = await response.json();
  } catch (error) {
    if (response.ok) {
      if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
        throw new ApiError('Linear Job API request timed out.', 408);
      }
      throw new ApiError('Linear Job API returned an unreadable response.', 502);
    }
  }
  if (!response.ok) {
    // Only 401 means a revoked or expired token; 403 insufficient_scope is a
    // permission this token lacks.
    const scopeDenied = response.status === 403 && body?.code === 'insufficient_scope';
    const message =
      body?.error ||
      body?.message ||
      (scopeDenied
        ? 'This browser’s Linear Job connection is not allowed to do that. Re-pair from Linear Job.'
        : response.status === 401
          ? 'Connect the extension with a fresh token from Linear Job.'
          : `Linear Job API returned HTTP ${response.status}.`);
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

// Pairing verifies once and reuses the /bootstrap answer; never returned to a caller as is.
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
    throw new Error('Linear Job service URLs must use HTTPS outside local development.');
  }
  if (!candidate.connectionToken) throw new Error('Paste a Linear Job connection token first.');
  const body = await apiRequestWithSettings(candidate, '/bootstrap');
  const profileId = boundedText(body?.profile?.profileId, 80);
  if (!profileId) throw new Error('Linear Job did not identify the connected profile.');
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
      // While a write for this job is queued the server answers with what it had before it (no
      // record, or saved under a queued applied); the cached 'queued' record matches the outbox.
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
  const post = postCapture(normalizedJob.post);
  const notes = boundedText(options?.notes ?? job.notes, 5000);
  const tags = boundedStringList(options?.tags ?? job.tags, 16, 40);
  const snapshot = boundedText(options?.snapshot ?? normalizedJob.snapshotMarkdown, 24000);
  const resumeId = boundedText(options?.resumeId ?? job.resumeId, 80);
  const resumeVariantId = boundedText(options?.resumeVariantId ?? job.resumeVariantId, 80);
  const leadFields = sanitizeLeadFields(options);
  const observedUpdatedAt =
    typeof options?.observedUpdatedAt === 'string' ? options.observedUpdatedAt.slice(0, 64) : '';
  return fitPayloadBudget({
    clientEventId,
    ...(options.refreshOnly ? { refreshOnly: true } : {}),
    url: canonicalUrl,
    canonicalUrl,
    ats: boundedText(normalizedJob.ats || 'generic', 40) || 'generic',
    externalJobId: boundedText(normalizedJob.externalId || '', 300),
    status: normalizedStatus,
    title: boundedText(normalizedJob.title, 300),
    company: boundedText(normalizedJob.company, 300),
    location: boundedText(normalizedJob.location, 300),
    description: boundedText(normalizedJob.description, 20000),
    ...(snapshot ? { snapshot } : {}),
    ...(notes ? { notes } : {}),
    ...(resumeId ? { resumeId } : {}),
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

// The API rejects detection payloads over 8 KiB; shed the optional insight
// blocks (largest first) instead of letting a save fail terminally.
const CATALOG_MATCH_TTL_MS = 10 * 60_000;
const catalogMatchCache = new Map();

async function catalogMatch(job, { force = false } = {}) {
  if (!isRecord(job)) return { matched: false, confidence: 'none', skipped: true };
  const title = boundedText(job.title, 300);
  const company = boundedText(job.company, 300);
  const canonicalUrl = canonicalizeJobUrl(job.canonicalUrl || job.url || '');
  if (!canonicalUrl && !(title && company)) {
    return { matched: false, confidence: 'none', skipped: true };
  }
  const settings = await getSettings();
  if (!settings.connectionToken) return { matched: false, confidence: 'none', disconnected: true };
  const key = catalogMatchKey({ ...job, canonicalUrl }, settings);
  const cached = catalogMatchCache.get(key);
  if (!force && cached && Date.now() - cached.at < CATALOG_MATCH_TTL_MS) {
    return { ...cached.result, cached: true };
  }
  try {
    const body = await apiRequest(
      '/catalog/match',
      {
        method: 'POST',
        body: {
          url: canonicalUrl,
          applyUrl: canonicalizeJobUrl(boundedText(job.applyUrl, 2000)),
          ats: boundedText(job.ats || 'generic', 40) || 'generic',
          externalJobId: boundedText(job.externalId, 300),
          title,
          company,
          location: boundedText(job.location, 300),
        },
      },
      settings,
    );
    const result = isRecord(body) ? body : { matched: false, confidence: 'none' };
    if (!result.unavailable) catalogMatchCache.set(key, { at: Date.now(), result });
    if (catalogMatchCache.size > 40)
      catalogMatchCache.delete(catalogMatchCache.keys().next().value);
    return result;
  } catch (error) {
    // An older API without the endpoint is not an error worth surfacing.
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

async function putCapture(idempotencyKey, payload, settings) {
  const headers = { 'Idempotency-Key': idempotencyKey };
  const send = (body) =>
    apiRequest('/applications/by-url', { method: 'PUT', headers, body }, settings);
  try {
    return await send(fitPayloadBudget(structuredClone(payload)));
  } catch (error) {
    if (Number(error?.status || 0) !== 413) throw error;
    return send(shrinkPayloadForRetry(payload));
  }
}

// by-url only records saved or applied. A capture queued with a later stage by
// an older version is saved first, then moved with a PATCH.
async function deliver(operation, settings) {
  if (operation?.kind === PATCH_KIND) return applicationSync.deliverPatch(operation, settings);
  const stage = validLifecycleStatus(operation.payload?.status) || 'saved';
  const capture = BY_URL_STATUSES.has(stage)
    ? operation.payload
    : { ...operation.payload, status: 'saved', appliedAt: undefined };
  const result = await putCapture(operation.id, capture, settings);
  if (normalizeStatus(result) === 'untracked') {
    throw new ApiError('Linear Job did not acknowledge the saved application.', 502);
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
  updateLastSync,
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

// After a flush, open Linear Jobs tabs reload what this browser just changed.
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
  const results = await extensionApi.scripting.executeScript({
    target,
    func: extractJobPage,
    args: [href || ''],
  });
  let job = results?.[0]?.result;
  let fromFrame = Number.isInteger(frameId) && frameId !== 0;
  if (!Number.isInteger(frameId) && job?.embeddedAtsOrigins?.length) {
    const frames = await extensionApi.scripting
      .executeScript({ target: { tabId, allFrames: true }, func: extractJobPage, args: [''] })
      .catch(() => []);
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
    applied: { text: '✓', color: '#138a5b', title: 'Applied — tracked in Linear Job' },
    saved: { text: 'S', color: '#4f46e5', title: 'Saved in Linear Job' },
    interviewing: { text: 'I', color: '#0e7490', title: 'Interviewing — tracked in Linear Job' },
    offer: { text: 'O', color: '#138a5b', title: 'Offer — tracked in Linear Job' },
    rejected: { text: 'R', color: '#64748b', title: 'Rejected — tracked in Linear Job' },
    withdrawn: { text: 'W', color: '#64748b', title: 'Withdrawn — tracked in Linear Job' },
    tentative: { text: 'T', color: '#4f46e5', title: 'Tentative — review it in Linear Job' },
    accepted: { text: 'A', color: '#138a5b', title: 'Offer accepted — tracked in Linear Job' },
    no_response: { text: 'N', color: '#64748b', title: 'No response — tracked in Linear Job' },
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
    disconnected: { text: '!', color: '#64748b', title: 'Reconnect Linear Job to sync' },
    offline: { text: '↻', color: '#64748b', title: 'Offline — showing the latest cached status' },
    pending: { text: '…', color: '#7257d8', title: 'Application submission detected' },
    untracked: { text: '', color: '#4f46e5', title: 'Not tracked in Linear Job' },
  }[state] || { text: '', color: '#4f46e5', title: 'Job Companion' };
  const title = `${config.title}${details.tracking === true ? ' · completion detection on' : ''}`;
  await Promise.all([
    extensionApi.action.setBadgeText({ tabId, text: config.text }),
    extensionApi.action.setBadgeBackgroundColor({ tabId, color: config.color }),
    extensionApi.action.setTitle({ tabId, title }),
  ]).catch(() => {});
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
    const serverState = await applicationSync.rememberServerApplication(job, refreshed?.application, {
      outbox: await readOutbox(),
    });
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
  // The Jobs workspace itself contains role titles, salaries and Apply buttons.
  // Never turn a dashboard or a private pipeline into a posting.
  if (tab.url && isTrustedWorkspaceSenderUrl(tab.url) && isJobsAppPath(new URL(tab.url).pathname)) {
    const settings = await getSettings();
    if (isTrustedWorkspaceUrl(tab.url, new URL(settings.appBase).origin)) {
      const outbox = await readOutbox();
      return { job: null, status: 'untracked', tracking: false, outboxCount: outbox.length, tabId: tab.id };
    }
  }
  const job = await extractFromTab(tab.id, tab.url);
  const status = await lookupStatus(job);
  await maybeRefreshTrackedJob(job, status, await getSettings()).catch(() => {});
  const outbox = await readOutbox();
  const tracking = await trackingEnabled([
    job.url || job.canonicalUrl,
    ...(job.embeddedAtsOrigins || []),
  ]);
  const settings = await getSettings();
  await setBadge(tab.id, status.status, {
    queued: status.queued,
    queueCount: outbox.length,
    offline: status.offline,
    connected: Boolean(settings.connectionToken),
    tracking,
  });
  return {
    job,
    status,
    outboxCount: outbox.length,
    tracking,
    tabId: tab.id,
    tabUrl: tab.url || '',
    canDisableTracking: true,
    capabilities: { disableTracking: true, diagnostics: true },
  };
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
          !operation?.paused && !operation?.terminal && Number(operation.nextAttemptAt || 0) <= now,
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

async function probeApplicationFrames(tabId) {
  let probes;
  try {
    probes = await extensionApi.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: fillFormFromVault,
      args: [null],
    });
  } catch {
    probes = await extensionApi.scripting.executeScript({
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

const {
  buildAutofillVault,
  runAutofill,
  previewAutofill,
  runSelectedAutofill,
  runUndoAutofill,
  runFormAssist,
  registeredTrackingScripts,
  trackingEnabled,
  enableTracking,
  disableTracking,
} = createTrackingAndAutofill({
  extensionApi,
  CUSTOM_RULES_KEY: 'linearJobCustomRules',
  TRACKING_SCRIPT_PREFIX,
  fetchBootstrap,
  getActiveTab,
  extractFromTab,
  probeApplicationFrames,
  fillFormFromVault,
  undoLastAutofill,
  downloadResumeFile: (...args) => downloadResumeFile(...args),
  suggestFieldAnswer: (...args) => suggestFieldAnswer(...args),
  saveLibraryAnswer: (...args) => saveLibraryAnswer(...args),
  onFilled: (tabUrl, results) => telemetry.recordFill(tabUrl, results),
});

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
  const identity = { ...job, canonicalUrl, fingerprint: job.fingerprint || fingerprintJob({ ...job, canonicalUrl }) };
  const { record, tracked, serverKnown } = await trackedRecord(identity);
  // by-url records only saved and applied; every other stage, and any change to
  // a row Linear Job already has, is a PATCH. An untracked role is saved first;
  // a capture still queued simply carries the new saved/applied stage.
  const viaPatch =
    !options.refreshOnly &&
    (!BY_URL_STATUSES.has(stage) || (evidence === 'status-override' && serverKnown));
  // A tab opened from Linear Jobs for an application (or a tab it opened) saves to that application.
  const sourceTabId = targetTabId || (await getActiveTab().catch(() => null))?.id || 0;
  const handoff = options.refreshOnly
    ? null
    : await liveSync.handoffForTab(sourceTabId, identity).catch(() => null);
  const captureOptions = {
    ...(handoff || {}),
    ...options,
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
  // An undo from the popup toast also withdraws the stage it reverts, so the
  // weekly goal never counts an application the user took back.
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
    (item) => item.id === operation.id || (viaPatch && operationKey(item) === operationKey(operation)),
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
  if (terminalOperation) {
    throw new ExtensionStateError(
      'Linear Job rejected this update. It was kept for retry and was not discarded.',
      'sync_terminal',
      Number(terminalOperation.terminalStatus || 0),
    );
  }
  // The overlay and context menu already refresh themselves. Keep the
  // workspace application ID in the popup/side panel, out of content scripts.
  const applicationId = !targetTabId && boundedText(cached.applicationId || cached.server?.id, 80);
  if (!targetTabId) void refreshJobOverlay(sourceTabId);
  return {
    status: cached.status,
    ...(applicationId ? { applicationId } : {}),
    queued: operationQueued,
    outboxCount: outbox.length,
    // Set only when this change added a weekly-goal entry; Undo removes exactly that one.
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

async function resolveSubmission(tabId, frameId, successCandidate, pageUrl = '') {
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
    return { record };
  });
  if (claimed.outcome) return claimed.outcome;
  const result = await upsertFromPopup(
    claimed.record.job,
    'applied',
    'success-page-after-submit',
    tabId,
  );
  return { detected: true, applied: true, ...result };
}

async function handleWatcher(message, sender) {
  const tabId = sender.tab?.id;
  if (!tabId) return { ok: false };
  // The AI Apply run reports its own outcome; the watcher must not double-record it.
  if (aiApplyRunner.isRunnerTab(tabId)) return { ok: true, detected: false, aiApply: true };
  const frameId = Number.isInteger(sender.frameId) ? sender.frameId : 0;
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
  if (result.applied) return { ok: true, ...result };
  return { ok: true, ...result };
}

const CUSTOM_RULES_KEY = 'linearJobCustomRules';
const REMINDERS_KEY = 'linearJobReminders';
const REMINDER_ALARM_PREFIX = 'linear-job-reminder-';
const APP_THEME_KEY = 'linearJobAppTheme';
const WEEKLY_GOAL_KEY = 'linearJobWeeklyGoal';

const aiApplyRunner = createAiApplyRunner({
  extensionApi,
  getSettings,
  getCustomFieldRules: () => getCustomFieldRules(),
  getGrantedScopes: async () => (await readBootstrapCache())?.scopes ?? null,
  clientHeaders: companionHeaders,
  onAuthFailure: (settings, code) => connectionLifecycle.noteAuthFailure(settings, code),
  onSubmitted: (run) =>
    recordActivity(
      { key: `ai-apply:${run.runId}`, title: run.title, company: run.company },
      'applied',
    ),
  onRunEnded: (run) => telemetry.recordRunner(run),
});

const dailyPlan = createDailyPlan({ extensionApi, getSettings, apiRequest, WEEKLY_GOAL_KEY });

const {
  getJobNotesTags,
  saveJobNotesTags,
  getCustomFieldRules,
  forgetActivity,
  recordActivity,
  saveCustomFieldRule,
  deleteCustomFieldRule,
  setFollowUpReminder,
  clearFollowUpReminder,
  checkDuplicateJob,
  getOutboxDetails,
  deleteOutboxItem,
  retryOutboxItem,
  listApplicationsForSearch,
  exportApplicationData,
  readBootstrapCache,
  cacheBootstrapSummary,
  clearVaultSessionCache,
  getCompanionBootstrap,
  listResumes,
  recommendResumesForJob,
  importAndAiApply,
  setActiveResume,
  downloadResumeFile,
  scoreAtsForJob,
  listCoverLetters,
  generateCoverLetterForJob,
  suggestFieldAnswer,
  saveLibraryAnswer,
  getMarketAndCompanyIntel,
  listContacts,
  clipContact,
  readOverlayPrefs,
  writeOverlayPrefs,
  batchStatusLookup,
  scanFeedCardsInActiveTab,
  toggleHighlightInActiveTab,
  readSnapshots,
  saveJobSnapshot,
  deleteJobSnapshot,
  listPipelineItems,
  patchPipelineApplication,
  getFollowUpQueue,
  actFollowUp,
  getFastTrackPlaybook,
  getDailyPlan,
  syncWeeklyGoal,
  extractPersonLeadFromActiveTab,
  getNetworkOverview,
  savePendingHandoff,
  consumePendingHandoff,
  getInboxSummary,
  rememberAppTheme,
  readCompanionSummary,
} = createBackgroundFeatures({
  extensionApi,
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
  invalidateJobFitCache: () => {
    jobFitResumeVersion += 1;
    jobFitCache.clear();
  },
  withStorageKeyLock,
  applicationSync,
  dailyPlan,
});

async function replaceConnectionToken(previous, token) {
  return withOutboxLock(async () => {
    const latest = await getSettings();
    if (latest.apiBase !== previous.apiBase || latest.connectionToken !== previous.connectionToken) {
      return false;
    }
    await extensionApi.storage.local.set({
      [SETTINGS_KEY]: await sealedSettings({ ...latest, connectionToken: token }),
    });
    return true;
  });
}

const connectionLifecycle = createConnectionLifecycle({
  extensionApi,
  ACCOUNT_ID_KEY,
  getSettings,
  connectionIsCurrent,
  apiRequestWithSettings,
  readBootstrapCache,
  refreshBootstrap: () => getCompanionBootstrap({ refresh: true }),
  replaceToken: replaceConnectionToken,
  runnerBusy: async () =>
    aiApplyRunBusy((await extensionApi.storage.local.get(AI_APPLY_STATE_KEY))?.[AI_APPLY_STATE_KEY]),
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
  readBootstrapCache,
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
  batchStatusLookup,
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
    readBootstrapCache,
    rememberAppTheme,
    readCompanionSummary,
    extractFromTab,
    probeApplicationFrames,
    supportsTrackedRefresh,
    lookupStatus,
    cachedStatus,
    maybeRefreshTrackedJob,
    catalogMatch,
    fetchExtensionJobFit,
    upsertFromPopup,
    importAndAiApply,
    runAutofill,
    batchStatusLookup,
    suggestFieldAnswer,
    readOverlayPrefs,
    writeOverlayPrefs,
    clipContact,
    toggleHighlightInActiveTab,
    listApplicationsForSearch,
    exportApplicationData,
    getActiveTab,
    savePendingHandoff,
    pairing,
    connection: connectionLifecycle,
    liveSync,
    tabImport,
  });

// Hydrate cached appBase on SW startup so bridge:openSidePanel / bridge:openJob can
// verify sameWorkspaceOrigin without awaiting storage before sidePanel.open().
void getSettings().catch(() => {});
void migratePlaintextToken().catch(() => {});
void scrubLegacyVaultCopies().catch(() => {});
extensionApi.storage?.onChanged?.addListener?.((changes, area) => {
  if (area === 'local' && changes?.[SETTINGS_KEY]) {
    const next = changes[SETTINGS_KEY].newValue || {};
    cachedAppBase = cleanBase(next.appBase, DEFAULT_SETTINGS.appBase);
    cachedAppBaseLoaded = true;
  }
});

async function handleMessage(message, sender) {
  const denied = authorizeMessage(message, sender);
  if (denied) return denied;
  if (String(message?.action || '').startsWith('bridge:')) {
    return handleBridgeMessage(message, sender);
  }
  if (String(message?.action || '').startsWith('overlay:')) {
    return handleOverlayMessage(message, sender);
  }
  switch (message?.action) {
    case 'inspect':
      return { ok: true, ...(await inspectActiveTab()), settings: await publicSettings() };
    case 'getSettings':
      return { ok: true, settings: await publicSettings() };
    case 'setSettings':
      return { ok: true, settings: await saveSettings(message.settings) };
    case 'testConnection':
      return { ok: true, connected: true, ...(await testConnectionSettings(message.settings)) };
    case 'save':
      return {
        ok: true,
        ...(await upsertFromPopup(message.job, message.status || 'saved', 'popup-save', 0, {
          refreshOnly: message.refreshOnly === true,
          verifyActiveTab: message.verifyActiveTab === true,
          notes: message.notes,
          tags: message.tags,
          resumeId: message.resumeId,
          resumeVariantId: message.resumeVariantId,
          ...sanitizeLeadFields(message),
        })),
      };
    case 'markApplied':
      return {
        ok: true,
        ...(await upsertFromPopup(message.job, 'applied', 'popup-manual', 0, {
          verifyActiveTab: message.verifyActiveTab === true,
          notes: message.notes,
          tags: message.tags,
          resumeId: message.resumeId,
          resumeVariantId: message.resumeVariantId,
          ...sanitizeLeadFields(message),
        })),
      };
    case 'setStatus':
      return {
        ok: true,
        ...(await upsertFromPopup(message.job, message.status || 'saved', 'status-override', 0, {
          notes: message.notes,
          tags: message.tags,
          ...sanitizeLeadFields(message),
          forgetStatus: typeof message.undoOf === 'string' ? message.undoOf : '',
          forgetAt: typeof message.undoAt === 'string' ? message.undoAt : '',
        })),
      };
    case 'fill':
      return { ok: true, ...(await runAutofill()) };
    case 'fillSelected':
      return { ok: true, ...(await runSelectedAutofill(message)) };
    case 'previewAutofill':
      return { ok: true, ...(await previewAutofill()) };
    case 'undoAutofill':
      return { ok: true, ...(await runUndoAutofill()) };
    case 'formAssist':
      return { ok: true, ...(await runFormAssist(message)) };
    case 'openSidePanel': {
      if (!extensionApi.sidePanel?.open) {
        return { ok: false, error: 'Side panel API unavailable.' };
      }
      const targetWindowId =
        (Number.isInteger(message?.windowId) && message.windowId > 0 ? message.windowId : null) ||
        sender.tab?.windowId;
      if (targetWindowId) {
        await extensionApi.sidePanel.open({ windowId: targetWindowId });
        return { ok: true };
      }
      const tab = await getActiveTab().catch(() => null);
      if (tab?.windowId) {
        await extensionApi.sidePanel.open({ windowId: tab.windowId });
        return { ok: true };
      }
      return { ok: false, error: 'Side panel API unavailable.' };
    }
    case 'checkDuplicate':
      return { ok: true, ...(await checkDuplicateJob(message.job)) };
    case 'catalogMatch':
      return { ok: true, ...(await catalogMatch(message.job, { force: Boolean(message.force) })) };
    case 'jobFit':
      return {
        ok: true,
        ...(await fetchExtensionJobFit(message.job, { force: Boolean(message.force) })),
      };
    case 'saveNotesTags':
      return await saveJobNotesTags(
        message.key || message.fingerprint || message.url,
        message.notes,
        message.tags,
        { applicationId: message.applicationId },
      );
    case 'getNotesTags': {
      const key = message.key || message.fingerprint || message.url;
      const conflict = await applicationSync.conflictFor({
        canonicalUrl: key,
        applicationId: message.applicationId,
      });
      return { ok: true, ...(await getJobNotesTags(key)), ...(conflict ? { conflict } : {}) };
    }
    case 'resolveConflict':
      return await applicationSync.resolveConflict(
        typeof message.id === 'string' ? message.id : '',
        message.choice,
        await getSettings(),
      );
    case 'setFollowUpReminder':
      return await setFollowUpReminder(message.job, message.targetDate, {
        applicationId: message.applicationId,
        nextAction: message.nextAction,
      });
    case 'clearFollowUpReminder':
      return await clearFollowUpReminder(message.job, { applicationId: message.applicationId });
    case 'getCustomFieldRules':
      return { ok: true, rules: await getCustomFieldRules() };
    case 'saveCustomFieldRule':
      return await saveCustomFieldRule(message.rule);
    case 'deleteCustomFieldRule':
      return await deleteCustomFieldRule(message.id);
    case 'getOutboxDetails':
      return { ok: true, items: await getOutboxDetails() };
    case 'deleteOutboxItem':
      return await deleteOutboxItem(message.id);
    case 'retryOutboxItem':
      return await retryOutboxItem(message.id);
    case 'exportApplicationData':
      return { ok: true, ...(await exportApplicationData()) };
    case 'getPendingPairing':
      return { ok: true, ...(await pairing.getPendingPairing()) };
    case 'confirmPairing':
      return await pairing.confirmPairing(
        typeof message.id === 'string' ? message.id : '',
        message.accept === true,
      );
    case 'localDataSummary':
      return { ok: true, ...(await localDataSummary()) };
    case 'eraseLocalData':
      return { ok: true, ...(await eraseLocalData()) };
    case 'aiApply:getState':
      return { ok: true, ...(await aiApplyRunner.getState({ refresh: Boolean(message.refresh) })) };
    case 'aiApply:setEnabled':
      return { ok: true, ...(await aiApplyRunner.setEnabled(message.enabled === true)) };
    case 'aiApply:setProofScreenshots':
      return { ok: true, ...(await aiApplyRunner.setProofScreenshots(message.enabled === true)) };
    case 'aiApply:runNow':
      return { ok: true, ...(await aiApplyRunner.runNow()) };
    case 'aiApply:focusNeedsUser':
      return { ok: true, ...(await aiApplyRunner.focusNeedsUser()) };
    case 'importAndAiApply': {
      const tab = await getActiveTab().catch(() => null);
      const result = await importAndAiApply(message.job, {
        notes: message.notes,
        tags: message.tags,
        resumeId: message.resumeId,
        resumeVariantId: message.resumeVariantId,
        confirmNotSubmitted: message.confirmNotSubmitted === true,
      });
      void refreshJobOverlay(tab?.id);
      const applicationId = result.status?.applicationId;
      return { ok: true, ...result, ...(applicationId ? { applicationId } : {}) };
    }
    case 'getCompanionBootstrap':
      return {
        ok: true,
        ...(await getCompanionBootstrap({ refresh: Boolean(message.refresh) })),
      };
    case 'listResumes':
      return { ok: true, ...(await listResumes()) };
    case 'setActiveResume':
      return { ok: true, ...(await setActiveResume(message.resumeId)) };
    case 'recommendResumes':
      return { ok: true, ...(await recommendResumesForJob(message.job)) };
    case 'downloadResumeFile':
      return { ok: true, ...(await downloadResumeFile(message.resumeId, message.format)) };
    case 'scoreAts':
      return { ok: true, ...(await scoreAtsForJob(message)) };
    case 'listCoverLetters':
      return { ok: true, ...(await listCoverLetters()) };
    case 'generateCoverLetter':
      return { ok: true, ...(await generateCoverLetterForJob(message)) };
    case 'suggestAnswer':
      return { ok: true, ...(await suggestFieldAnswer(message)) };
    case 'saveAnswer':
      return { ok: true, ...(await saveLibraryAnswer(message)) };
    case 'getIntel':
      return { ok: true, ...(await getMarketAndCompanyIntel(message)) };
    case 'listContacts':
      return { ok: true, ...(await listContacts(message)) };
    case 'clipContact':
      return { ok: true, ...(await clipContact(message)) };
    case 'toggleHighlightKeywords':
      return { ok: true, ...(await toggleHighlightInActiveTab(message)) };
    case 'scanFeedCards':
      return { ok: true, ...(await scanFeedCardsInActiveTab()) };
    case 'batchSaveJobs':
      return { ok: true, ...(await tabImport.importJobs(message.jobs)) };
    case 'saveSnapshot':
      return { ok: true, ...(await saveJobSnapshot(message.job)) };
    case 'getSnapshots':
      return { ok: true, items: await readSnapshots() };
    case 'deleteSnapshot':
      return { ok: true, ...(await deleteJobSnapshot(message.id)) };
    case 'getLearnPrep': {
      const settings = await getSettings();
      return { ok: true, plan: buildLearnPrepPlan(message.job || {}, settings.appBase) };
    }
    case 'listPipeline':
      return { ok: true, ...(await listPipelineItems(message)) };
    case 'patchApplication': {
      const result = await patchPipelineApplication(message);
      if (!validLifecycleStatus(message.status)) return { ok: true, ...result };
      const applicationId = boundedText(result.application?.id || message.id, 80);
      // Track can change a different application from the one on this tab.
      const tab = await getActiveTab().catch(() => null);
      const canonicalUrl = canonicalizeJobUrl(tab?.url);
      const active = canonicalUrl ? await cachedStatus({ canonicalUrl }).catch(() => null) : null;
      if (applicationId && active?.applicationId === applicationId) void refreshJobOverlay(tab.id);
      return { ok: true, ...result, applicationId };
    }
    case 'getFollowUpQueue':
      return { ok: true, ...(await getFollowUpQueue()) };
    case 'actFollowUp':
      return { ok: true, ...(await actFollowUp(message)) };
    case 'getFastTrackPlaybook':
      return { ok: true, ...(await getFastTrackPlaybook(message)) };
    case 'getDailyPlan':
      return { ok: true, ...(await getDailyPlan()) };
    case 'getTodayCounts':
      return { ok: true, ...(await dailyPlan.todayCounts()) };
    case 'setWeeklyGoal':
      return await syncWeeklyGoal(message.weeklyGoal);
    case 'extractPersonLead':
      return { ok: true, ...(await extractPersonLeadFromActiveTab()) };
    case 'getNetworkOverview':
      return { ok: true, ...(await getNetworkOverview({ company: message.company })) };
    case 'consumePendingHandoff':
      return { ok: true, ...(await consumePendingHandoff()) };
    case 'getInboxSummary':
      return { ok: true, ...(await getInboxSummary()) };
    case 'getOverlayPrefs':
      return { ok: true, prefs: await readOverlayPrefs() };
    case 'setOverlayPrefs':
      return { ok: true, prefs: await writeOverlayPrefs(message.prefs) };
    case 'getTelemetrySettings':
      return { ok: true, telemetry: await telemetry.status() };
    case 'setTelemetryEnabled':
      await telemetry.setEnabled(message.enabled === true);
      return { ok: true, telemetry: await telemetry.status() };
    case 'enableTracking':
      return { ok: true, ...(await enableTracking(message.urls || [message.url])) };
    case 'disableTracking':
      return { ok: true, ...(await disableTracking(message.urls || [message.url])) };
    case 'getDiagnostics':
    case 'diagnostics':
      return { ok: true, diagnostics: await getDiagnostics() };
    case 'flushOutbox':
      return { ok: true, ...(await flushOutbox(true)) };
    case 'retryDeadLetters': {
      const recovery = await retryDeadLetters();
      const sync = recovery.restored ? await flushOutbox(false) : null;
      return { ok: true, ...recovery, ...(sync ? { sync } : {}) };
    }
    case 'getDeadLetters':
      return { ok: true, items: await applicationSync.listDeadLetters() };
    case 'deleteDeadLetter':
      return await applicationSync.deleteDeadLetter(message.id);
    case 'clearDeadLetters':
      return await applicationSync.clearDeadLetters();
    case 'exportDeadLetters':
      return { ok: true, ...(await applicationSync.exportDeadLetters()) };
    case 'watcher:submission':
    case 'watcher:page':
    case 'watcher:ready':
      return handleWatcher(message, sender);
    default:
      return { ok: false, error: 'Unknown extension action.' };
  }
}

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

async function runMaintenance(force = false) {
  extensionApi.alarms?.create?.(RETRY_ALARM, { periodInMinutes: 5 });
  await cleanupStaleState();
  await migratePlaintextToken().catch(() => {});
  await connectionLifecycle.maybeRotate().catch(() => {});
  return flushOutbox(force);
}

// Chrome may drop alarms on update or restart; follow-ups live in storage, so
// re-arm every future one (past-due ones fire once, a minute from now).
async function restoreReminderAlarms(now = Date.now()) {
  if (!extensionApi.alarms?.create) return;
  const stored = await extensionApi.storage.local.get(REMINDERS_KEY);
  const reminders = isRecord(stored?.[REMINDERS_KEY]) ? stored[REMINDERS_KEY] : {};
  for (const [key, item] of Object.entries(reminders)) {
    const when = Date.parse(item?.targetDate || '');
    if (!Number.isFinite(when)) continue;
    const name = `${REMINDER_ALARM_PREFIX}${key}`;
    const existing = await extensionApi.alarms.get?.(name).catch?.(() => null);
    if (existing) continue;
    // Past-due reminders already show under Track → Follow-ups due; don't re-notify.
    if (when > now) extensionApi.alarms.create(name, { when });
  }
}

// The popup's What's-new card compares this with the running version: a fresh
// install starts current (no card); an update keeps the version it came from.
async function rememberInstallVersion(details) {
  const current = extensionApi.runtime?.getManifest?.()?.version || '';
  const stored = await extensionApi.storage.local.get('linearJobSeenVersion');
  if (stored?.linearJobSeenVersion) return;
  const seen = details?.reason === 'update' ? details.previousVersion || '' : current;
  if (seen) await extensionApi.storage.local.set({ linearJobSeenVersion: seen });
}

extensionApi.runtime.onInstalled.addListener((details) => {
  rememberInstallVersion(details).catch(() => {});
  setupContextMenus();
  runMaintenance(false).catch(() => {});
  aiApplyRunner.resume({ updated: details?.reason === 'update' }).catch(() => {});
  restoreReminderAlarms().catch(() => {});
  telemetry.resume().catch(() => {});
});

extensionApi.runtime.onStartup.addListener(() => {
  setupContextMenus();
  runMaintenance(false).catch(() => {});
  aiApplyRunner.resume().catch(() => {});
  restoreReminderAlarms().catch(() => {});
  telemetry.resume().catch(() => {});
});

registerSurfaceListeners();

function broadcastTabUpdated(tabId) {
  if (!extensionApi.runtime?.sendMessage) return;
  try {
    Promise.resolve(
      extensionApi.runtime.sendMessage({ action: 'companion:tabUpdated', tabId }),
    ).catch(() => {});
  } catch {
    // No open popup/sidepanel listener.
  }
}

extensionApi.tabs?.onActivated?.addListener?.((activeInfo) => {
  if (activeInfo?.tabId) broadcastTabUpdated(activeInfo.tabId);
});

// Background tabs (AI Apply runs, preloads) finishing a load must not
// re-render the side panel's current job. A URL change re-renders at once:
// single-page job boards switch jobs without a new load.
extensionApi.tabs?.onUpdated?.addListener?.((tabId, changeInfo, tab) => {
  if (tab?.active === false) return;
  if (changeInfo?.status === 'complete' || changeInfo?.url) broadcastTabUpdated(tabId);
});

extensionApi.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RETRY_ALARM) {
    runMaintenance(false).catch(() => {});
  } else if (alarm.name === ROTATION_ALARM) {
    connectionLifecycle.maybeRotate().catch(() => {});
  } else if (alarm.name === AI_APPLY_ALARM) {
    aiApplyRunner.tick().catch(() => {});
  } else if (alarm.name === TELEMETRY_ALARM) {
    telemetry.flush().catch(() => {});
  } else if (alarm.name.startsWith(REMINDER_ALARM_PREFIX)) {
    const key = alarm.name.slice(REMINDER_ALARM_PREFIX.length);
    extensionApi.storage.local
      .get(REMINDERS_KEY)
      .then((stored) => {
        const reminders = stored?.[REMINDERS_KEY] || {};
        const item = reminders[key];
        if (item && extensionApi.notifications?.create) {
          extensionApi.notifications.create(alarm.name, {
            type: 'basic',
            iconUrl: extensionApi.runtime?.getURL?.('icons/icon128.png') || '',
            title: `Linear Job Follow-up: ${item.company || 'Job Application'}`,
            message: `Time to follow up on ${item.title || 'your application'}.`,
            priority: 1,
          });
        }
      })
      .catch(() => {});
  }
});

// Writes parked after a week of failures go back in the queue once the browser
// is online again.
async function recoverAfterReconnect() {
  await retryDeadLetters({ only: (item) => item.terminalReason === 'retry-exhausted' });
  return runMaintenance(false);
}

if (typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('online', () => recoverAfterReconnect().catch(() => {}));
}

extensionApi.tabs.onRemoved.addListener((tabId) => {
  aiApplyRunner.handleTabRemoved(tabId);
  void liveSync.handleTabRemoved(tabId).catch(() => {});
  void withPendingSubmissionLock(async () => {
    const stored = await extensionApi.storage.local.get(PENDING_KEY);
    const pending = isRecord(stored[PENDING_KEY]) ? stored[PENDING_KEY] : {};
    let changed = false;
    for (const key of Object.keys(pending)) {
      if (key === String(tabId) || key.startsWith(`${tabId}:`)) {
        delete pending[key];
        changed = true;
      }
    }
    if (changed) await extensionApi.storage.local.set({ [PENDING_KEY]: pending });
  }).catch(() => {});
});

extensionApi.tabs.onCreated?.addListener?.((tab) => {
  aiApplyRunner.handleTabCreated(tab);
  void liveSync.handleTabCreated(tab).catch(() => {});
});
extensionApi.windows?.onRemoved?.addListener?.((windowId) => {
  void pairing.handleWindowRemoved(windowId).catch(() => {});
});
extensionApi.notifications?.onClicked?.addListener?.((id) => {
  if (String(id).startsWith(REMINDER_ALARM_PREFIX)) {
    openReminderRole(String(id).slice(REMINDER_ALARM_PREFIX.length)).catch(() => {});
    return;
  }
  aiApplyRunner.handleNotificationClicked(id).catch(() => {});
});

async function openReminderRole(key) {
  const stored = await extensionApi.storage.local.get(REMINDERS_KEY);
  const item = isRecord(stored?.[REMINDERS_KEY]) ? stored[REMINDERS_KEY][key] : null;
  const url = canonicalizeJobUrl(item?.canonicalUrl || '');
  if (url && /^https?:/.test(url)) await extensionApi.tabs.create({ url });
  extensionApi.notifications?.clear?.(`${REMINDER_ALARM_PREFIX}${key}`);
}
