// Wires secondary companion services (connection, live sync, pairing, import, capture, surfaces, portal).
// Concatenated into background.bundle.js before background.js.

import {
  ACCOUNT_ID_KEY,
  ACTIVITY_KEY,
  ACTIVITY_STATUSES,
  ACTIVITY_TTL_MS,
  API_FETCH_TIMEOUT_MS,
  APP_THEME_KEY,
  BOOTSTRAP_CACHE_KEY,
  CUSTOM_RULES_KEY,
  MAX_ACTIVITY_ENTRIES,
  MAX_OUTBOX_ITEMS,
  MAX_SNAPSHOTS,
  NOTES_TAGS_KEY,
  OUTBOX_KEY,
  OVERLAY_PREFS_KEY,
  REMINDERS_KEY,
  REMINDER_ALARM_PREFIX,
  SNAPSHOTS_KEY,
  STATUS_KEY,
  WEEKLY_GOAL_KEY,
} from './background-constants.js';
import { canonicalizeJobUrl, extractFeedJobCards, extractJobPage, extractPersonLead } from './extract.js';
import { AI_APPLY_STATE_KEY, createAiApplyRunner } from './ai-apply.js';
import { createDailyPlan } from './background-daily-plan.js';
import { createBackgroundFeatures } from './background-features.js';
import { boundedText, isRecord } from './background-helpers.js';
import { ApiError, ExtensionStateError } from './background-auth.js';
import { createConnectionLifecycle } from './background-connection.js';
import { createPairing } from './background-pairing.js';
import { createLiveSync } from './background-live-sync.js';
import { createTabImport } from './background-import.js';
import { createCapture } from './background-capture.js';
import { createOverlayState } from './background-overlay-state.js';
import { createSurfaceHandlers } from './background-surfaces.js';
import { createTrackingAndAutofill } from './background-tracking.js';
import { createUpsertAndSubmissionHandlers } from './background-upsert.js';
import { createPortalController } from './background-portal.js';
import { COMPARE_KEY, SITES_KEY, SITE_REMINDER_KEY, SITE_SEARCH_KEY, createSites } from './background-sites.js';
import { createToolkit } from './background-toolkit.js';

export function createCompanionServices(deps) {
  const {
    extensionApi,
    companionKit,
    telemetry,
    API_PREFIX,
    companionHeaders,
    configuredWorkspaceOrigin,
    defaultWorkspaceOrigin,
    isTrustedWorkspaceSenderUrl,
    getCachedAppBase,
    getSettings,
    publicSettings,
    saveSettings,
    cleanBase,
    testConnectionSettings,
    verifyConnectionSettings,
    connectionIsCurrent,
    requireCurrentConnection,
    apiRequest,
    apiRequestWithSettings,
    fetchBootstrap,
    replaceConnectionToken,
    aiApplyRunBusy,
    withStatusCacheLock,
    readStatusCache,
    noteApplicationWrite,
    catalogMatch,
    enqueue,
    flushOutbox,
    readOutbox,
    writeOutbox,
    readDeadLetters,
    extractFromTab,
    probeApplicationFrames,
    readPageJob,
    readPageForms,
    lookupStatus,
    maybeRefreshTrackedJob,
    fetchExtensionJobFit,
    invalidateJobFitCache,
    cachedStatus,
    cacheStatus,
    cleanupStaleState,
    setBadge,
    applicationPayload,
    withOutboxLock,
    withPendingSubmissionLock,
    withStorageKeyLock,
    applicationSync,
    getActiveTab,
    executeWithDeps,
    markTabInProgressIfEligibleRef,
  } = deps;

  const tracking = createTrackingAndAutofill({
    extensionApi,
    CUSTOM_RULES_KEY,
    TRACKING_SCRIPT_PREFIX: deps.TRACKING_SCRIPT_PREFIX,
    fetchBootstrap,
    getActiveTab,
    extractFromTab,
    probeApplicationFrames,
    fillFormFromVault: deps.fillFormFromVault,
    undoLastAutofill: deps.undoLastAutofill,
    downloadResumeFile: (...args) => features.downloadResumeFile(...args),
    suggestFieldAnswer: (...args) => features.suggestFieldAnswer(...args),
    saveLibraryAnswer: (...args) => features.saveLibraryAnswer(...args),
    onFilled: (tab, results) => {
      telemetry.recordFill(tab.url, results);
      if (tab.url && (results || []).some((e) => (e?.result?.count ?? e?.result) > 0)) {
        void markTabInProgressIfEligibleRef(tab.url, 'autofill', tab.id);
      }
    },
  });

  const {
    refreshJobOverlay,
    upsertFromPopup,
    storePendingSubmission,
    resolveSubmission,
    markTabInProgressIfEligible,
  } = createUpsertAndSubmissionHandlers({
    extensionApi,
    PENDING_KEY: deps.PENDING_KEY,
    PENDING_TTL_MS: deps.PENDING_TTL_MS,
    BY_URL_STATUSES: deps.BY_URL_STATUSES,
    ExtensionStateError,
    getSettings,
    requireCurrentConnection,
    isValidatedJob: deps.isValidatedJob,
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
    onRunEnded: (run) => {
      noteApplicationWrite();
      return telemetry.recordRunner(run);
    },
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
    isValidatedJob: deps.isValidatedJob,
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
    rememberSavedJob: (job) => capture.rememberHandled(job),
    notifyWorkspaceTabs: (...args) => liveSync.notifyWorkspaceTabs(...args),
  });

  const getAiApplyRunner = () => aiApplyRunner;
  const getFeatures = () => features;

  const connectionLifecycle = createConnectionLifecycle({
    extensionApi,
    ACCOUNT_ID_KEY,
    getSettings,
    connectionIsCurrent,
    apiRequestWithSettings,
    readBootstrapCache: () => getFeatures().readBootstrapCache(),
    refreshBootstrap: () => getFeatures().getCompanionBootstrap({ refresh: true }),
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
    noteApplicationWrite,
  });

  const pairing = createPairing({
    extensionApi,
    configuredWorkspaceOrigin,
    defaultWorkspaceOrigin,
    ACCOUNT_ID_KEY,
    getAiApplyRunner,
    getSettings,
    saveSettings,
    cleanBase,
    testConnectionSettings,
    verifyConnectionSettings,
    readBootstrapCache: () => getFeatures().readBootstrapCache(),
    connection: connectionLifecycle,
    notifyWorkspaceTabs: (...args) => liveSync.notifyWorkspaceTabs(...args),
  });

  const tabImport = createTabImport({
    extensionApi,
    isTrustedWorkspaceSenderUrl,
    canonicalizeJobUrl,
    extractFeedJobCards,
    extractJobPage,
    isValidatedJob: deps.isValidatedJob,
    catalogMatch,
    batchStatusLookup: (...args) => getFeatures().batchStatusLookup(...args),
    getSettings,
    enqueue,
    flushOutbox,
    readOutbox,
    MAX_OUTBOX_ITEMS,
  });

  const sites = createSites({
    extensionApi,
    companionKit,
    withStorageKeyLock,
    apiRequest,
    readBootstrapCache: () => getFeatures().readBootstrapCache(),
    getSettings,
    connectionIsCurrent,
    // Saved answers come back with the summary and are never written to disk.
    cacheBootstrap: ({ answers: _sessionOnly, ...summary }) =>
      extensionApi.storage.local.set({ [BOOTSTRAP_CACHE_KEY]: summary }),
    lookupStatuses: (...args) => getFeatures().batchStatusLookup(...args),
    openJobPages: tabImport.openJobPages,
    readTabJob: tabImport.readTabJob,
    importJobs: tabImport.importJobs,
  });

  const toolkit = createToolkit({
    extensionApi,
    companionKit,
    withStorageKeyLock,
    getSettings,
    canonicalizeJobUrl,
    isValidatedJob: deps.isValidatedJob,
    openJobPages: tabImport.openJobPages,
    readPageJob,
    getActiveTab,
    readSkipped: sites.readSkipped,
    readBootstrapCache: () => getFeatures().readBootstrapCache(),
    listPipelineItems: (...args) => getFeatures().listPipelineItems(...args),
    applicationSync,
    activityKey: ACTIVITY_KEY,
    afterRestore: () => sites.remind(),
    // Kept in the backup file with the tools' own lists; each is checked again on the way back in.
    backupCleaners: {
      [SITES_KEY]: companionKit.normalizeSites,
      [COMPARE_KEY]: companionKit.normalizeCompare,
      [SITE_REMINDER_KEY]: companionKit.normalizeReminder,
      [WEEKLY_GOAL_KEY]: companionKit.normalizeGoal,
      [SITE_SEARCH_KEY]: (value) => ({
        current: companionKit.normalizeSearch(value?.current),
        saved: companionKit.normalizeSavedSearches(value?.saved),
      }),
      [CUSTOM_RULES_KEY]: (value) => (Array.isArray(value) ? value.filter(isRecord).slice(0, 200) : []),
      [ACTIVITY_KEY]: (value) =>
        (Array.isArray(value) ? value : [])
          .filter((entry) => isRecord(entry) && ACTIVITY_STATUSES.has(entry.status) && entry.key)
          .slice(-MAX_ACTIVITY_ENTRIES),
    },
  });

  const capture = createCapture({
    extensionApi,
    skipsCompany: sites.skipsCompany,
    recordVisit: toolkit.recordVisit,
    getSettings,
    saveSettings,
    isTrustedWorkspaceSenderUrl,
    isRunnerTab: (tabId) => getAiApplyRunner().isRunnerTab(tabId),
    extractFromTab,
    readPageJob,
    lookupStatus,
    jobFit: fetchExtensionJobFit,
    cachedStatus,
    cacheStatus,
    upsertFromPopup,
    refreshJobOverlay,
    setBadge,
    apiRequest,
    applicationPayload,
    withStorageKeyLock,
    readOverlayPrefs: (...args) => getFeatures().readOverlayPrefs(...args),
    trackingEnabled: (...args) => tracking.trackingEnabled(...args),
    peekHandoff: (...args) => liveSync.peekHandoffForTab(...args),
    forgetActivity: (...args) => getFeatures().forgetActivity(...args),
    notifyWorkspaceTabs: (...args) => liveSync.notifyWorkspaceTabs(...args),
  });

  const readOverlayState = createOverlayState({
    companionKit,
    getAiApplyRunner,
    getSettings,
    readBootstrapCache: () => getFeatures().readBootstrapCache(),
    readOverlayPrefs: (...args) => getFeatures().readOverlayPrefs(...args),
    readPageJob,
    readPageForms,
    lookupStatus,
    maybeRefreshTrackedJob,
    catalogMatch,
    covers: capture.covers,
    fetchExtensionJobFit,
  });

  const surfaces = createSurfaceHandlers({
    extensionApi,
    getCachedAppBase,
    getAiApplyRunner,
    getSettings,
    publicSettings,
    readBootstrapCache: () => getFeatures().readBootstrapCache(),
    rememberAppTheme: (...args) => getFeatures().rememberAppTheme(...args),
    readCompanionSummary: (...args) => getFeatures().readCompanionSummary(...args),
    extractFromTab,
    readOverlayState,
    capture,
    upsertFromPopup,
    importAndAiApply: (...args) => getFeatures().importAndAiApply(...args),
    runAutofill: (...args) => tracking.runAutofill(...args),
    undoAutofill: (options) => tracking.runUndoAutofill(options),
    batchStatusLookup: (...args) => getFeatures().batchStatusLookup(...args),
    readFeedCards: (...args) => getFeatures().readFeedCards(...args),
    suggestFieldAnswer: (...args) => getFeatures().suggestFieldAnswer(...args),
    readOverlayPrefs: (...args) => getFeatures().readOverlayPrefs(...args),
    writeOverlayPrefs: (...args) => getFeatures().writeOverlayPrefs(...args),
    clipContact: (...args) => getFeatures().clipContact(...args),
    toggleHighlightInActiveTab: (...args) => getFeatures().toggleHighlightInActiveTab(...args),
    listApplicationsForSearch: (...args) => getFeatures().listApplicationsForSearch(...args),
    exportApplicationData: (...args) => getFeatures().exportApplicationData(...args),
    getActiveTab,
    savePendingHandoff: (...args) => getFeatures().savePendingHandoff(...args),
    pairing,
    connection: connectionLifecycle,
    liveSync,
    tabImport,
    toolkit,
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

  return {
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
    handleBridgeMessage: surfaces.handleBridgeMessage,
    handleOverlayMessage: surfaces.handleOverlayMessage,
    setupContextMenus: surfaces.setupContextMenus,
    registerSurfaceListeners: surfaces.registerSurfaceListeners,
  };
}
