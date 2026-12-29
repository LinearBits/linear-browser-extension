const extensionApi = globalThis.browser || globalThis.chrome;
const configuredWorkspaceUrl = extensionApi.runtime?.getManifest?.()?.homepage_url;
const defaultWorkspaceOrigin = configuredWorkspaceUrl
  ? new URL(configuredWorkspaceUrl).origin
  : 'https://linearbits.com';
const kit = globalThis.LinearJobKit;
const { startOfDay, dayKey, weekStats } = kit;
const ACCENT_KEY = 'linearJobAccent';
const APP_THEME_KEY = 'linearJobAppTheme';
const SEEN_VERSION_KEY = 'linearJobSeenVersion';
const GOAL_CELEBRATED_KEY = 'linearJobGoalCelebrated';
// Learn page that takes a free-text skill query (gap chips link here).
const LEARN_SKILL_SEARCH_PATH = '/learn/tech?q=';
const LEARN_FLAGS_KEY = 'linearJobLearnFlags';
const LEARN_FLAGS_TTL_MS = 6 * 3600_000;
const LEARN_FLAGS_TIMEOUT_MS = 1500;
const RECENT_JOBS_KEY = 'linearJobRecentJobsV1';
const MAX_RECENT_JOBS = 5;

const elements = Object.fromEntries(
  POPUP_ELEMENT_IDS.map((id) => [id, document.getElementById(id)]),
);

const isMac = /Mac|iPad|iPhone/i.test(navigator.userAgentData?.platform || navigator.platform);
const paletteShortcut = isMac ? '⌘K' : 'Ctrl+K';
elements.openCommandPalette.title = `Command palette (${paletteShortcut} or /)`;
elements.openCommandPalette.setAttribute('aria-keyshortcuts', isMac ? 'Meta+K /' : 'Control+K /');
elements.paletteShortcutKey.textContent = paletteShortcut;
elements.paletteShortcutHelpKey.textContent = paletteShortcut;

if (typeof ResizeObserver === 'function') {
  const appbarObserver = new ResizeObserver(([entry]) => {
    document.documentElement.style.setProperty('--appbar-h', `${entry.target.offsetHeight}px`);
  });
  appbarObserver.observe(elements.appbar);
}

const busyControlIds = POPUP_BUSY_CONTROL_IDS;

let state = createInitialPopupState(defaultWorkspaceOrigin);

const AI_APPLY_ORIGIN = 'https://*/*';
const aiApplySetupPage =
  typeof location !== 'undefined' &&
  new URL(location.href).searchParams.get('setup') === 'ai-apply';
const AI_APPLY_POLL_MS = 3000;

let currentTags = [];
let notesEditRevision = 0;
const pendingNotesSaves = new Map();
let weeklyGoal = 10;
let learnFlags = null;

const ACTIVITY_KEY = 'linearJobActivityV1';
const REMINDERS_KEY = 'linearJobReminders';
const WEEKLY_GOAL_KEY = 'linearJobWeeklyGoal';
const STATUS_LABELS = POPUP_STATUS_LABELS;
const TAB_KEYS = POPUP_TAB_KEYS;
const SETTINGS_SECTION_IDS = POPUP_SETTINGS_SECTION_IDS;

const {
  normalizeInsights,
  storageGet,
  storageSet,
  storageRemove,
  writeClipboard,
} = globalThis.LinearJobPopupHelpers(extensionApi);

function isTrackedStatus(status) {
  return Object.prototype.hasOwnProperty.call(STATUS_LABELS, status);
}

function statusLabel(status, queued) {
  if (queued) return 'Queued';
  return STATUS_LABELS[status] || 'Not tracked';
}

function appendFact(label, value, container = elements.insightFacts) {
  if (!value || !container) return;
  const item = document.createElement('span');
  item.className = 'fact';
  const name = document.createElement('strong');
  name.textContent = `${label}: `;
  item.append(name, document.createTextNode(value));
  container.append(item);
}

function getCandidateSkills() {
  const fromBootstrap = state.bootstrap?.profileSummary?.skills;
  return Array.isArray(fromBootstrap) ? fromBootstrap.filter((s) => typeof s === 'string') : [];
}

function currentJobKey() {
  return state.job ? state.job.canonicalUrl || state.job.url || state.job.title || '' : '';
}

async function send(action, payload = {}) {
  let response;
  try {
    response = await extensionApi.runtime.sendMessage({ ...payload, action });
  } catch (error) {
    if (!/context invalidated|receiving end|message port|message channel/i.test(error?.message || '')) throw error;
    throw new Error('Job Companion did not answer. Close this panel and open it again.', { cause: error });
  }
  if (!response?.ok) {
    const error = new Error(response?.error || 'The extension could not complete that action.');
    if (response?.code) error.code = response.code;
    throw error;
  }
  return response;
}

// Save and Applied refuse when the tab moved on to another job; the panel then
// re-scans so the next click acts on what the tab shows.
function rescanIfStale(error) {
  if (error?.code === 'stale_job') tabScan.noteStaleJob(error.message);
  throw error;
}

const shownJob = () => state.job?.canonicalUrl || state.job?.url || '';
let runningAction = '';
let waitingAction = null;

// A different action pressed while one runs waits for its turn; the same one
// pressed twice runs once.
function waitForTurn(message, task) {
  if (message === runningAction || message === waitingAction?.message) return null;
  waitingAction?.resolve(null);
  return new Promise((resolve) => {
    waitingAction = { message, task, resolve, job: shownJob() };
  });
}

function runWaitingAction() {
  const next = waitingAction;
  waitingAction = null;
  if (!next) return false;
  if (next.job && next.job !== shownJob()) {
    setStatus('The page changed to another job, so that was not done. Try again.', 'warn');
    next.resolve(null);
    return false;
  }
  void withBusy(next.message, next.task).then(next.resolve);
  return true;
}

async function withBusy(message, task) {
  if (state.busy) return waitForTurn(message, task);
  state.busy = true;
  runningAction = message;
  elements.popupMain.setAttribute('aria-busy', 'true');
  setStatus(message);
  for (const id of busyControlIds) {
    if (elements[id]) elements[id].disabled = true;
  }
  try {
    const result = await task();
    setStatus(result?.message || 'Done.', result?.kind || 'ok', { action: result?.action || null });
    return result;
  } catch (error) {
    setStatus(error?.message || String(error), 'err', { action: error?.action });
    return null;
  } finally {
    state.busy = false;
    elements.popupMain.setAttribute('aria-busy', 'false');
    elements.connect.disabled = false;
    elements.clearToken.disabled = false;
    elements.eraseLocalData.disabled = false;
    elements.retry.disabled = false;
    elements.applyEdits.disabled = false;
    syncControls();
    if (!runWaitingAction()) tabScan.refreshIfPending();
  }
}

const { loadLearnFlags, loadBestResumeRecommendation, resetResumeRecommendation } =
  createPopupLoaders({
    state,
    send: (...args) => send(...args),
    serviceBase: (...args) => serviceBase(...args),
    storageGet,
    storageSet,
    LEARN_FLAGS_KEY,
    LEARN_FLAGS_TTL_MS,
    LEARN_FLAGS_TIMEOUT_MS,
    getLearnFlags: () => learnFlags,
    setLearnFlags: (next) => {
      learnFlags = next;
    },
    getCatalogIdentity: () => catalogIdentity,
    getControllers: () => controllers,
  });

const controllers = {};

const {
  sanitizedJobSummary,
  setStatus,
  getToastActionCurrent,
  captureConflictNote,
  serviceBase,
  requestOrigins,
  ensureTracking,
  openApp,
  render,
  undoStageAction,
  bindStatusAndFillEvents,
} = globalThis.LinearJobPopupRuntime({
  extensionApi,
  elements,
  state,
  send: (...args) => send(...args),
  withBusy,
  normalizeInsights,
  isTrackedStatus,
  statusLabel,
  currentJobKey,
  getCurrentTags: () => currentTags,
  getControllers: () => controllers,
  resetJobTransientState: resetResumeRecommendation,
});

const {
  openModal,
  closeModal,
  updateConnectionIndicator,
  renderPendingPairing,
  refreshPendingPairing,
  respondToPendingPairing,
  refreshTelemetry,
  renderTelemetry,
  syncControls,
  showJobTools,
  updateQueue,
  renderStage,
  activateTab,
  currentSettingsSection,
  replaceSettingsSection,
  openSettingsSection,
  openSection,
  showVersion,
  learnOrigin,
  learnUrlAvailable,
  learnSkillUrl,
  appPathForJob,
  currentShareLink,
  setEditorOpen,
  syncShortcutHelp,
  toggleShortcutHelp,
  bindChromeEvents,
} = globalThis.LinearJobPopupChrome({
  extensionApi,
  kit,
  elements,
  state,
  defaultWorkspaceOrigin,
  TAB_KEYS,
  SETTINGS_SECTION_IDS,
  LEARN_SKILL_SEARCH_PATH,
  send: (...args) => send(...args),
  setStatus,
  openApp,
  serviceBase,
  statusLabel,
  isTrackedStatus,
  currentJobKey,
  getLearnFlags: () => learnFlags,
  getCatalogIdentity: () => catalogIdentity,
  getControllers: () => controllers,
});

const {
  catalogIdentity,
  renderInsights,
  nextActionDetails,
  updateNextAction,
  renderPostStrip,
  hideCatalog,
  renderCatalogAndFit,
  loadCatalogMatch,
  renderRoleEmptyState,
  fitScore,
  bindInsightsEvents,
} = globalThis.LinearJobPopupInsights({
  extensionApi,
  kit,
  elements,
  state,
  send: (...args) => send(...args),
  setStatus,
  openApp,
  openSection,
  appendFact,
  getCandidateSkills,
  normalizeInsights,
  statusLabel,
  isTrackedStatus,
  learnUrlAvailable,
  learnSkillUrl,
  render: (...args) => render(...args),
  clickIfEnabled,
});

const {
  loadResumes,
  loadInboxSummary,
  syncInboxPolling,
  renderAiApply,
  refreshAiApply,
  stopAiApplyPoll,
  startAiApplyPoll,
  bindApplyEvents,
} = globalThis.LinearJobPopupApply({
  extensionApi,
  kit,
  elements,
  state,
  AI_APPLY_ORIGIN,
  aiApplySetupPage,
  AI_APPLY_POLL_MS,
  getControllers: () => controllers,
  send: (...args) => send(...args),
  withBusy,
  setStatus,
  openApp,
  openModal,
  closeModal,
  writeClipboard,
  serviceBase,
  requestOrigins,
  render: (...args) => render(...args),
  renderInsights: (...args) => renderInsights(...args),
  renderCatalogAndFit: (...args) => renderCatalogAndFit(...args),
  loadCatalogMatch: (...args) => loadCatalogMatch(...args),
});

const {
  loadJobNotesTags,
  queueSaveNotesTags,
  flushPendingNotesSaves,
  renderRecentJobs,
  loadRecentJobs,
  recordRecentJob,
  syncRecentStages,
  loadCustomRules,
  loadOutboxDetails,
  loadDeadLetters,
  initTheme,
  applyTheme,
  applyAccent,
  handleAppThemeChange,
  loadOverlayPrefs,
  renderCommandPalette,
  openCommandPaletteModal,
  loadActiveReminder,
  celebrate,
  loadWeeklyGoal,
  renderToday,
  maybeShowWhatsNew,
  bindTrackEvents,
} = globalThis.LinearJobPopupTrack({
  extensionApi,
  kit,
  startOfDay,
  dayKey,
  weekStats,
  elements,
  state,
  getControllers: () => controllers,
  ACCENT_KEY,
  APP_THEME_KEY,
  SEEN_VERSION_KEY,
  GOAL_CELEBRATED_KEY,
  RECENT_JOBS_KEY,
  MAX_RECENT_JOBS,
  ACTIVITY_KEY,
  REMINDERS_KEY,
  WEEKLY_GOAL_KEY,
  STATUS_LABELS,
  send: (...args) => send(...args),
  withBusy,
  setStatus,
  openApp,
  openSection,
  activateTab,
  writeClipboard,
  storageGet,
  storageSet,
  storageRemove,
  statusLabel,
  sanitizedJobSummary,
  openModal,
  closeModal,
  learnOrigin,
  appPathForJob,
  getCurrentTags: () => currentTags,
  setCurrentTags: (next) => {
    currentTags = next;
  },
  pendingNotesSaves,
  getNotesEditRevision: () => notesEditRevision,
  bumpNotesEditRevision: () => {
    notesEditRevision += 1;
    return notesEditRevision;
  },
  getWeeklyGoal: () => weeklyGoal,
  setWeeklyGoalValue: (next) => {
    weeklyGoal = next;
  },
  getToastActionCurrent,
});

const {
  refreshProfile,
  refreshConnection,
  followStageChange,
  applyPendingHandoff,
  showInspectionFailure,
  bindSettingsAndToolEvents,
} = globalThis.LinearJobPopupSettingsActions({
  extensionApi,
  elements,
  state,
  ACCENT_KEY,
  APP_THEME_KEY,
  ACTIVITY_KEY,
  WEEKLY_GOAL_KEY,
  TAB_KEYS,
  pendingNotesSaves,
  send: (...args) => send(...args),
  withBusy,
  setStatus,
  openApp,
  openSection,
  activateTab,
  serviceBase,
  requestOrigins,
  writeClipboard,
  sanitizedJobSummary,
  currentShareLink,
  appPathForJob,
  showJobTools,
  setEditorOpen,
  toggleShortcutHelp,
  syncShortcutHelp,
  openSettingsSection,
  replaceSettingsSection,
  updateConnectionIndicator,
  refreshPendingPairing,
  refreshTelemetry,
  renderTelemetry,
  syncControls,
  updateQueue,
  renderStage,
  render: (...args) => render(...args),
  renderInsights,
  updateNextAction,
  loadRecentJobs,
  recordRecentJob,
  loadOutboxDetails,
  loadOverlayPrefs,
  loadWeeklyGoal,
  renderToday,
  applyTheme,
  applyAccent,
  handleAppThemeChange,
  refreshAiApply,
  refreshForActiveTab: (...args) => refreshForActiveTab(...args),
  getControllers: () => controllers,
  getInspectSequence: () => tabScan.currentScan(),
  setTabRefreshPending: (next) => tabScan.setRefreshPending(next),
});

Object.assign(controllers, {
  ...globalThis.LinearJobPopupCapture({ elements, state, send: (...args) => send(...args), withBusy: (...args) => withBusy(...args), statusLabel, refresh: () => refreshForActiveTab() }),
  ...(globalThis.LinearJobPopupPortal?.({ extensionApi, state, send: (...args) => send(...args), setStatus, openApp, writeClipboard, requestOrigins }) || {}),
  ...((globalThis.__applyStudio = globalThis.LinearJobPopupApplyStudio?.({ extensionApi, state, elements, send: (...args) => send(...args), setStatus, openApp, openSection, loadResumes, markAppliedWithFollowUp: (...args) => globalThis.__applyFinish?.markAppliedWithFollowUp?.(...args) })) || {}),
  ...(globalThis.LinearJobPopupHome?.({
    extensionApi, kit, elements, state, send: (...args) => send(...args), setStatus, openApp,
    activateTab, requestOrigins, openModal, closeModal, writeClipboard, serviceBase, fitScore,
    statusLabel, isTrackedStatus,
  }) || {}),
  updateNextAction, loadResumes, loadInboxSummary, syncInboxPolling, syncRecentStages,
  renderToday, loadOverlayPrefs,
  loadCustomRules, loadOutboxDetails, refreshProfile, setEditorOpen,
  showJobTools, renderStage, updateQueue, renderInsights, syncControls, renderPostStrip,
  loadCatalogMatch, loadBestResumeRecommendation,
  loadJobNotesTags, loadActiveReminder, hideCatalog,
  recordRecentJob, celebrate,
});

bindChromeEvents();
bindInsightsEvents();
bindApplyEvents();
bindTrackEvents();
bindSettingsAndToolEvents();
bindStatusAndFillEvents();

const { bindPrimaryActions } = globalThis.LinearJobPopupActions({
  extensionApi,
  elements,
  state,
  TAB_KEYS,
  send: (...args) => send(...args),
  withBusy,
  requestOrigins,
  isTrackedStatus,
  getCurrentTags: () => currentTags,
  rescanIfStale,
  render,
  recordRecentJob,
  captureConflictNote,
  undoStageAction,
  refreshAiApply,
  renderToday,
  ensureTracking,
  setEditorOpen,
  showJobTools,
  openCommandPaletteModal,
  toggleShortcutHelp,
  activateTab,
  openSection,
  openApp,
  appPathForJob,
});
bindPrimaryActions();

const tabScan = globalThis.LinearJobPopupScan({
  extensionApi, elements, state,
  send: (...args) => send(...args),
  render, setStatus, openApp, closeModal, recordRecentJob, applyPendingHandoff,
  showInspectionFailure, loadResumes, renderToday,
  getControllers: () => controllers,
});
const { refreshForActiveTab } = tabScan;

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('hashchange', () => openSettingsSection(currentSettingsSection()));
  window.addEventListener('pagehide', stopAiApplyPoll);
  window.addEventListener('pagehide', flushPendingNotesSaves);
}

async function initialize() {
  const sequence = tabScan.beginScan();
  try {
    initTheme().catch(() => {});
    const settingsRequest = send('getSettings');
    let showEarlyJob;
    const inspected = tabScan.scan(sequence, new Promise((resolve) => (showEarlyJob = resolve)));
    inspected.catch(() => {});
    const settingsResult = await settingsRequest;
    state.settings = settingsResult.settings;
    elements.apiBase.value = state.settings.apiBase;
    elements.appBase.value = state.settings.appBase;
    updateConnectionIndicator();
    refreshPendingPairing().catch(() => {});
    controllers.loadHome?.().catch(() => {});
    await loadRecentJobs().catch(() => renderRecentJobs());
    maybeShowWhatsNew().catch(() => {});
    loadDeadLetters();
    refreshTelemetry().catch(() => {});
    loadWeeklyGoal()
      .then(() => renderToday())
      .catch(() => {});
    showVersion();
    if (document.documentElement?.dataset?.surface !== 'popup' && elements.dockSidePanel) {
      elements.dockSidePanel.hidden = true;
    }
    refreshAiApply(true);
    startAiApplyPoll();
    // Site flags only affect Learn destinations. Don't hold the listing behind them.
    loadLearnFlags()
      .then((flags) => {
        if (flags && state.job) renderInsights(state.job);
      })
      .catch(() => {});
    // The role can render while profile, fit and daily counts are still arriving.
    if (state.settings.connected) refreshProfile().catch(() => {});
    showEarlyJob();
    const result = await inspected;
    if (sequence !== tabScan.currentScan()) return;
    render(result);
    recordRecentJob(result.job).catch(() => {});
    await applyPendingHandoff();
    if (openSettingsSection(currentSettingsSection())) return;
    if (aiApplySetupPage) {
      openSection('apply', 'aiApplyRunnerBar');
      setStatus('Turn on AI Apply to allow HTTPS access and start your queued applications.', 'ok');
    }
  } catch (error) {
    if (sequence !== tabScan.currentScan()) return;
    showInspectionFailure(error);
    renderRecentJobs();
  }
}

if (!openSettingsSection(currentSettingsSection()) && aiApplySetupPage)
  openSection('apply', 'aiApplyRunnerBar');
initialize();
