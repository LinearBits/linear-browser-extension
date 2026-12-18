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

const busyControlIds = [
  'importAiApply',
  'save',
  'applied',
  'fill',
  'previewFillBtn',
  'tracking',
  'nextAction',
  'editJob',
  'copySummary',
  'openPitch',
  'rescan',
  'clearRecent',
  'exportCsv',
  'exportJson',
  'saveSnapshotBtn',
  'applyEdits',
  'connect',
  'clearToken',
  'retry',
];

let state = {
  activeTab: 'job',
  scanError: '',
  resumeChoice: '',
  job: null,
  application: null,
  personLead: null,
  fastTrackPlaybook: null,
  pipelineEmpType: 'all',
  settings: {
    apiBase: defaultWorkspaceOrigin,
    appBase: `${defaultWorkspaceOrigin}/jobs`,
    connected: false,
  },
  bootstrap: null,
  resumes: [],
  activeResumeId: '',
  feedCards: [],
  autofillPreview: null,
  learnPlan: null,
  overlayPrefs: { pillEnabled: true, snoozedDomains: [] },
  tracking: false,
  canDisableTracking: false,
  currentStatus: 'untracked',
  queued: false,
  matchScore: null,
  matchEstimate: null,
  matchScoreTitle: '',
  matchResumeLabel: '',
  handoff: null,
  inboxBadgeSeq: 0,
  telemetryEnabled: false,
  matchVerdict: '',
  outboxCount: 0,
  deadLetterCount: 0,
  recentJobs: [],
  nextAction: '',
  editorOpen: false,
  pitchOpen: false,
  busy: false,
  aiApply: null,
};

const AI_APPLY_ORIGIN = 'https://*/*';
const aiApplySetupPage =
  typeof location !== 'undefined' &&
  new URL(location.href).searchParams.get('setup') === 'ai-apply';
const AI_APPLY_POLL_MS = 3000;

let currentTags = [];
let notesEditRevision = 0;
let recentSearchTerm = '';
let recentStatusFilter = 'all';
const pendingNotesSaves = new Map();
let snippets = [];
let weeklyGoal = 10;
let learnFlags = null;
let intelLoadedFor = null;
let resumeRecommendSeq = 0;
let resumeRecommendKey = '';
let inspectSequence = 0;
let tabRefreshPending = false;
let staleJobNotice = '';

const SNIPPETS_KEY = 'linearJobSnippetsV1';
const ACTIVITY_KEY = 'linearJobActivityV1';
const REMINDERS_KEY = 'linearJobReminders';
const WEEKLY_GOAL_KEY = 'linearJobWeeklyGoal';
const MAX_SNIPPETS = 30;
const STATUS_LABELS = {
  tentative: 'Tentative',
  saved: 'Saved',
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
  accepted: 'Offer accepted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
  no_response: 'No response',
};
const TAB_KEYS = ['job', 'apply', 'track', 'settings'];
const SETTINGS_SECTION_IDS = new Set([
  'settingsPanel',
  'appearancePanel',
  'onPagePanel',
  'goalPanel',
  'customRulesPanel',
  'outboxInspectorPanel',
]);
const INTEL_SECTION_IDS = ['payPanel', 'companyDossierCard', 'contactsPanel', 'learnPrepCard'];

function normalizeInsights(job) {
  const raw = job?.insights && typeof job.insights === 'object' ? job.insights : {};
  const completenessValue = safeNumber(raw.completeness);
  const completeness =
    completenessValue === null
      ? null
      : Math.round(
          Math.max(
            0,
            Math.min(100, completenessValue <= 1 ? completenessValue * 100 : completenessValue),
          ),
        );
  return {
    employmentTypes: stringList(raw.employmentTypes, 4),
    workplaceType: cleanText(raw.workplaceType, 60),
    salary: salaryLabel(raw.salary),
    validThrough: cleanText(raw.validThrough || job?.validThrough, 80),
    seniority: cleanText(raw.seniority, 60),
    skills: stringList(raw.skills, 12),
    completeness,
    signals: (Array.isArray(raw.signals) ? raw.signals : [])
      .map(signalLabel)
      .filter(Boolean)
      .slice(0, 6),
    readingTime: raw.readingTime && typeof raw.readingTime === 'object' ? raw.readingTime : null,
    complexity: raw.complexity && typeof raw.complexity === 'object' ? raw.complexity : null,
    postingHealth:
      raw.postingHealth && typeof raw.postingHealth === 'object' ? raw.postingHealth : null,
    policySignals:
      raw.policySignals && typeof raw.policySignals === 'object' ? raw.policySignals : null,
  };
}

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

function intelSectionOpen() {
  return INTEL_SECTION_IDS.some((id) => Boolean(elements[id]?.open));
}

async function send(action, payload = {}) {
  const response = await extensionApi.runtime.sendMessage({ ...payload, action });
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
  if (error?.code === 'stale_job') {
    tabRefreshPending = true;
    staleJobNotice = error.message;
  }
  throw error;
}

async function withBusy(message, task) {
  if (state.busy) return null;
  state.busy = true;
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
    setStatus(error?.message || String(error), 'err');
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
    if (tabRefreshPending) refreshForActiveTab();
  }
}

async function storageGet(key) {
  const storage = extensionApi?.storage?.local;
  if (!storage) return {};
  try {
    const result = storage.get(key);
    if (result?.then) return await result;
  } catch {
    // Fall through to callback-based Chromium storage.
  }
  return new Promise((resolve, reject) => {
    storage.get(key, (result) => {
      const error = extensionApi.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(result || {});
    });
  });
}

async function storageSet(value) {
  const storage = extensionApi?.storage?.local;
  if (!storage) return;
  try {
    const result = storage.set(value);
    if (result?.then) {
      await result;
      return;
    }
  } catch {
    // Fall through to callback-based Chromium storage.
  }
  await new Promise((resolve, reject) => {
    storage.set(value, () => {
      const error = extensionApi.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

async function storageRemove(key) {
  const storage = extensionApi?.storage?.local;
  if (!storage) return;
  try {
    const result = storage.remove(key);
    if (result?.then) {
      await result;
      return;
    }
  } catch {
    // Fall through to callback-based Chromium storage.
  }
  await new Promise((resolve, reject) => {
    storage.remove(key, () => {
      const error = extensionApi.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

async function writeClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // User gesture fallback.
    }
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  field.select();
  const copied = document.execCommand('copy');
  field.remove();
  if (!copied) throw new Error('Copy failed. Select the job details and try again.');
}

async function loadLearnFlags() {
  const cached = await storageGet(LEARN_FLAGS_KEY).catch(() => ({}));
  const entry = cached?.[LEARN_FLAGS_KEY];
  if (entry?.flags && Date.now() - Number(entry.at || 0) < LEARN_FLAGS_TTL_MS) {
    learnFlags = entry.flags;
    return learnFlags;
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timeoutId = null;
  if (controller && typeof setTimeout === 'function') {
    timeoutId = setTimeout(() => controller.abort(), LEARN_FLAGS_TIMEOUT_MS);
  }
  try {
    const response = await fetch(`${serviceBase(state.settings.apiBase)}/api/config/site`, {
      credentials: 'omit',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) return learnFlags;
    const body = await response.json();
    if (body?.featureFlags && typeof body.featureFlags === 'object') {
      learnFlags = body.featureFlags;
      await storageSet({ [LEARN_FLAGS_KEY]: { at: Date.now(), flags: learnFlags } }).catch(
        () => {},
      );
    }
    return learnFlags;
  } finally {
    if (timeoutId !== null && typeof clearTimeout === 'function') clearTimeout(timeoutId);
  }
}

async function loadBestResumeRecommendation(job) {
  if (!state.settings.connected || !job || !elements.resumeFitHint) return;
  const key = catalogIdentity(job);
  if (!key || key === resumeRecommendKey) return;
  resumeRecommendKey = key;
  const seq = ++resumeRecommendSeq;
  try {
    const res = await send('recommendResumes', { job });
    if (seq !== resumeRecommendSeq || !res?.recommendedResumeId) return;
    const top = Array.isArray(res.recommendations) ? res.recommendations[0] : null;
    if (!top) {
      elements.resumeFitHint.hidden = true;
      return;
    }
    const roleLabel = top.roleName ? ` (${cleanText(top.roleName, 36)})` : '';
    const scoreLabel = typeof top.score === 'number' && top.score > 0 ? ` · ${top.score}% fit` : '';
    elements.resumeFitHint.textContent = `Best fit: ${cleanText(top.title, 48)}${roleLabel}${scoreLabel}`;
    elements.resumeFitHint.hidden = false;
    if (
      !state.resumeChoice &&
      elements.resumeSelect &&
      Array.from(elements.resumeSelect.options || []).some((o) => o.value === top.resumeId)
    ) {
      elements.resumeSelect.value = top.resumeId;
      if (elements.resumeSummary) elements.resumeSummary.textContent = cleanText(top.title, 28);
    }
    controllers.setResumeRecommendation?.(top);
  } catch {
    if (seq === resumeRecommendSeq && elements.resumeFitHint) {
      elements.resumeFitHint.hidden = true;
    }
  }
}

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
  resetJobTransientState: () => {
    intelLoadedFor = null;
    resumeRecommendSeq += 1;
    resumeRecommendKey = '';
    controllers.clearResumeRecommendation?.();
  },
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
  generatePitches,
  togglePitchDrawer,
  bindChromeEvents,
} = globalThis.LinearJobPopupChrome({
  extensionApi,
  kit,
  elements,
  state,
  defaultWorkspaceOrigin,
  TAB_KEYS,
  SETTINGS_SECTION_IDS,
  INTEL_SECTION_IDS,
  LEARN_SKILL_SEARCH_PATH,
  send: (...args) => send(...args),
  setStatus,
  serviceBase,
  statusLabel,
  isTrackedStatus,
  getCandidateSkills,
  currentJobKey,
  intelSectionOpen,
  getIntelLoadedFor: () => intelLoadedFor,
  getLearnFlags: () => learnFlags,
  getCatalogIdentity: () => catalogIdentity,
  getControllers: () => controllers,
});

const {
  catalogIdentity,
  renderInsights,
  nextActionDetails,
  updateNextAction,
  checkDuplicate,
  renderPostStrip,
  hideCatalog,
  renderCatalogAndFit,
  loadCatalogMatch,
  loadIntelAndPrep,
  renderRoleEmptyState,
  renderPersonLead,
  renderLeadOrganizer,
  collectLeadOrganizerFields,
  changedLeadOrganizerFields,
  loadFastTrackPlaybook,
  bindInsightsEvents,
} = globalThis.LinearJobPopupInsights({
  extensionApi,
  kit,
  elements,
  state,
  INTEL_SECTION_IDS,
  send: (...args) => send(...args),
  withBusy,
  setStatus,
  openApp,
  openSection,
  appendFact,
  getCandidateSkills,
  normalizeInsights,
  statusLabel,
  isTrackedStatus,
  currentJobKey,
  learnOrigin,
  learnUrlAvailable,
  learnSkillUrl,
  render: (...args) => render(...args),
  clickIfEnabled,
  writeClipboard,
  setIntelLoadedFor: (next) => {
    intelLoadedFor = next;
  },
});

const {
  selectedResumeSelection,
  loadResumes,
  loadInboxSummary,
  copySnippet,
  renderSnippets,
  loadSnippets,
  addSnippet,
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
  SNIPPETS_KEY,
  MAX_SNIPPETS,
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
  storageGet,
  storageSet,
  getSnippets: () => snippets,
  setSnippets: (next) => {
    snippets = next;
  },
  onRefreshInboxThreads: () => controllers.loadInboxThreads?.({ updateBadge: false }),
});

const {
  loadJobNotesTags,
  queueSaveNotesTags,
  flushPendingNotesSaves,
  filterRecentJobs,
  renderRecentJobs,
  loadRecentJobs,
  recordRecentJob,
  loadCustomRules,
  loadOutboxDetails,
  initTheme,
  applyTheme,
  applyAccent,
  handleAppThemeChange,
  loadSnapshots,
  loadSyncedPipeline,
  loadOverlayPrefs,
  renderCommandPalette,
  openCommandPaletteModal,
  loadActiveReminder,
  celebrate,
  loadWeeklyGoal,
  setWeeklyGoal,
  loadDailyPlan,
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
  copySnippet: (...args) => copySnippet(...args),
  getSnippets: () => snippets,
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
  getRecentSearchTerm: () => recentSearchTerm,
  setRecentSearchTerm: (next) => {
    recentSearchTerm = next;
  },
  getRecentStatusFilter: () => recentStatusFilter,
  setRecentStatusFilter: (next) => {
    recentStatusFilter = next;
  },
});

const {
  refreshProfile,
  refreshConnection,
  followStageChange,
  applyPendingHandoff,
  detectActivePersonLead,
  showInspectionFailure,
  bindSettingsAndToolEvents,
} = globalThis.LinearJobPopupSettingsActions({
  extensionApi,
  elements,
  state,
  ACCENT_KEY,
  APP_THEME_KEY,
  SNIPPETS_KEY,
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
  togglePitchDrawer,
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
  renderPersonLead,
  loadFastTrackPlaybook,
  loadRecentJobs,
  recordRecentJob,
  loadSnapshots,
  loadSnippets,
  loadOutboxDetails,
  loadOverlayPrefs,
  loadSyncedPipeline,
  loadWeeklyGoal,
  renderToday,
  applyTheme,
  applyAccent,
  handleAppThemeChange,
  refreshAiApply,
  refreshForActiveTab: (...args) => refreshForActiveTab(...args),
  getInspectSequence: () => inspectSequence,
  setTabRefreshPending: (next) => {
    tabRefreshPending = next;
  },
});

Object.assign(controllers, {
  ...(globalThis.LinearJobPopupPortal?.({ extensionApi, state, send: (...args) => send(...args), setStatus, openApp, writeClipboard, openSection, requestOrigins }) || {}),
  ...((globalThis.__applyStudio = globalThis.LinearJobPopupApplyStudio?.({ extensionApi, state, elements, send: (...args) => send(...args), setStatus, openApp, openSection, loadResumes, markAppliedWithFollowUp: (...args) => globalThis.__applyFinish?.markAppliedWithFollowUp?.(...args) })) || {}),
  updateNextAction, loadIntelAndPrep, loadResumes, loadInboxSummary, renderSnippets,
  loadSyncedPipeline, loadSnapshots, loadDailyPlan, renderToday, loadOverlayPrefs,
  loadCustomRules, loadOutboxDetails, refreshProfile, togglePitchDrawer, setEditorOpen,
  showJobTools, renderStage, updateQueue, renderInsights, syncControls, renderPostStrip,
  renderLeadOrganizer, checkDuplicate, loadCatalogMatch, loadBestResumeRecommendation,
  loadJobNotesTags, loadActiveReminder, loadFastTrackPlaybook, hideCatalog,
  changedLeadOrganizerFields, recordRecentJob, celebrate,
});

bindChromeEvents();
bindInsightsEvents();
bindApplyEvents();
bindTrackEvents();
bindSettingsAndToolEvents();
bindStatusAndFillEvents();

const AI_APPLY_SKIP_COPY = {
  'job-board': "This is a job-board link; open the employer's own apply page.",
  'possible-previous-submit':
    'AI Apply may already have submitted this application — check the employer site first.',
};

const importAiApply = ({ confirmNotSubmitted = false } = {}) =>
  withBusy('Importing & queuing AI Apply…', async () => {
    await requestOrigins([state.settings.apiBase]);
    const resumeSel = selectedResumeSelection();
    const notes = elements.candidateNotes?.value?.trim() || '';
    const result = await send('importAndAiApply', {
      job: state.job,
      notes: notes || undefined,
      tags: currentTags.length ? currentTags : undefined,
      ...resumeSel,
      ...(confirmNotSubmitted ? { confirmNotSubmitted: true } : {}),
    });
    if (notes || currentTags.length) {
      const key = state.job.canonicalUrl || state.job.url;
      await send('saveNotesTags', { key, notes, tags: currentTags }).catch(() => {});
    }
    render({ ...result, job: state.job, settings: state.settings });
    await recordRecentJob(state.job);
    refreshAiApply(true).catch(() => {});
    if (result.skipped) {
      const reason = String(result.skipped.reason || '');
      return {
        message: `Saved to pipeline. ${
          AI_APPLY_SKIP_COPY[reason] ||
          `AI Apply skipped: ${cleanText(reason || 'check AI Apply', 90)}.`
        }`,
        kind: 'warn',
        // Only the candidate can say the earlier attempt did not go through.
        action:
          reason === 'possible-previous-submit' && !confirmNotSubmitted
            ? {
                label: 'Not submitted — queue',
                run: () => importAiApply({ confirmNotSubmitted: true }),
              }
            : null,
      };
    }
    return {
      message: result.runnerStarted
        ? 'Imported to pipeline & AI Apply started!'
        : result.runnerEnabled
          ? 'Imported & queued for AI Apply.'
          : 'Imported & queued! Turn on AI Apply runner in the Apply tab to start.',
      kind: 'ok',
    };
  });

elements.importAiApply?.addEventListener('click', () => importAiApply());

elements.save.addEventListener('click', () =>
  withBusy('Saving this job…', async () => {
    const previous = state.currentStatus;
    await requestOrigins([state.settings.apiBase]);
    const refreshing = isTrackedStatus(previous);
    const notes = elements.candidateNotes?.value?.trim() || '';
    const result = await send('save', {
      job: state.job,
      verifyActiveTab: true,
      refreshOnly: refreshing,
      ...selectedResumeSelection(),
      ...(refreshing ? {} : collectLeadOrganizerFields()),
      ...(!refreshing && (notes || currentTags.length) ? { notes, tags: currentTags } : {}),
    }).catch(rescanIfStale);
    render({ ...result, job: state.job, settings: state.settings });
    await recordRecentJob(state.job);
    const conflictNote = captureConflictNote(result);
    return {
      message: `${
        result.queued
          ? 'Saved locally · will sync.'
          : refreshing
            ? 'Job details updated; application stage preserved.'
            : 'Saved to your pipeline.'
      }${conflictNote}`,
      kind: result.queued || conflictNote ? 'warn' : 'ok',
      action: refreshing ? undefined : undoStageAction(previous, 'saved', result.activityAt),
    };
  }),
);

elements.applied.addEventListener('click', () =>
  withBusy('Recording this application…', async () => {
    const previous = state.currentStatus;
    await requestOrigins([state.settings.apiBase]);
    const notes = elements.candidateNotes?.value?.trim() || '';
    const details = {
      verifyActiveTab: true,
      ...selectedResumeSelection(),
      ...(isTrackedStatus(previous) ? changedLeadOrganizerFields() : collectLeadOrganizerFields()),
      ...(notes || currentTags.length ? { notes, tags: currentTags } : {}),
    };
    const result = await send('markApplied', { job: state.job, ...details }).catch(rescanIfStale);
    render({ ...result, job: state.job, settings: state.settings });
    await recordRecentJob(state.job);
    renderToday().catch(() => {});
    const conflictNote = captureConflictNote(result);
    return {
      message: `${
        result.queued ? 'Marked applied locally · will sync.' : 'Application recorded.'
      }${conflictNote}`,
      kind: result.queued || conflictNote ? 'warn' : 'ok',
      action: undoStageAction(previous, 'applied', result.activityAt),
    };
  }),
);

elements.tracking.addEventListener('click', () =>
  withBusy(
    state.tracking ? 'Disabling submit detection…' : 'Enabling submit detection for this site…',
    async () => {
      if (state.tracking && state.canDisableTracking) {
        await send('disableTracking');
        state.tracking = false;
        return { message: 'Submit detection disabled for this site.', kind: 'ok' };
      }
      await ensureTracking();
      state.tracking = true;
      return {
        message: 'Detection enabled for this site. The extension never submits forms.',
        kind: 'ok',
      };
    },
  ),
);

elements.rescan.addEventListener('click', () =>
  withBusy('Rescanning this page…', async () => {
    let result;
    try {
      result = await send('inspect');
    } catch (error) {
      // The side panel has no activeTab grant on a newly visited site, so
      // Chrome refuses the script; ask for that site inside this click.
      const [tab] = await extensionApi.tabs
        .query({ active: true, currentWindow: true })
        .catch(() => []);
      if (!/^https?:\/\//i.test(tab?.url || '')) throw error;
      result = { job: null, tabUrl: tab.url };
    }
    // Chrome MV3 Side Panel best practice: clicking inside a docked Side Panel does not
    // implicitly grant activeTab on a newly visited custom domain. If inspection lacked
    // host access on an http(s) tab, request origin access inside this click gesture.
    if (!result.job && /^https?:\/\//i.test(result.tabUrl || '')) {
      const granted = await requestOrigins([result.tabUrl]).catch(() => false);
      if (granted) {
        result = await send('inspect');
      }
    }
    setEditorOpen(false);
    render(result);
    await recordRecentJob(result.job);
    await detectActivePersonLead().catch(() => {});
    return {
      message: result.job
        ? 'Job details refreshed from the page.'
        : state.personLead?.fullName
          ? `Detected LinkedIn lead: ${state.personLead.fullName}.`
          : 'No job details were detected.',
      kind: result.job || state.personLead?.fullName ? 'ok' : 'warn',
    };
  }),
);

document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing) return;
  if ((event.metaKey || event.ctrlKey) && String(event.key || '').toLowerCase() === 'k') {
    event.preventDefault();
    openCommandPaletteModal();
    return;
  }
  // Alt+1…9 copies a snippet; event.code survives layouts where Alt changes the key.
  const digit = /^Digit([1-9])$/.exec(String(event.code || ''));
  // Option+digit types characters (• [ ] | { }) on Mac and German layouts.
  const typing = isTypingTarget(event.target) || isTypingTarget(document.activeElement);
  if (event.altKey && !event.ctrlKey && !event.metaKey && digit && !typing) {
    const snippet = snippets[Number(digit[1]) - 1];
    if (snippet) {
      event.preventDefault();
      copySnippet(snippet).catch(() => {});
    }
    return;
  }
  if (
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    isTypingTarget(event.target) ||
    isTypingTarget(document.activeElement) ||
    document.querySelector?.('dialog[open]')
  ) {
    return;
  }
  const key = String(event.key || '').toLowerCase();
  if (key === 'escape' && elements.shortcutHelp.open) {
    event.preventDefault();
    toggleShortcutHelp(false);
    return;
  }
  if (key === 'escape' && state.activeTab === 'job' && !elements.jobTools.hidden) {
    event.preventDefault();
    if (state.pitchOpen) togglePitchDrawer();
    setEditorOpen(false);
    showJobTools(false);
    elements.toggleJobTools.focus();
    return;
  }
  if (key === '/') {
    event.preventDefault();
    openCommandPaletteModal();
    return;
  }
  if (['1', '2', '3', '4'].includes(key)) {
    event.preventDefault();
    activateTab(TAB_KEYS[Number(key) - 1], { focusTab: true });
    return;
  }
  const shortcuts = {
    s: elements.save,
    a: elements.applied,
    f: elements.fill,
    e: elements.editJob,
    c: elements.copySummary,
    l: elements.copyLinkBtn,
    p: elements.openPitch,
    r:
      elements.rescan.hidden && state.nextAction === 'rescan'
        ? elements.nextAction
        : elements.rescan,
  };
  if (key === 'n' && state.job) {
    event.preventDefault();
    openSection('track', 'notesPanel');
    elements.candidateNotes?.focus();
    return;
  }
  if (key === 'o') {
    event.preventDefault();
    openApp(appPathForJob()).catch(() => {});
    return;
  }
  if (key === '?') {
    event.preventDefault();
    toggleShortcutHelp();
    return;
  }
  const target = shortcuts[key];
  if (!target) return;
  event.preventDefault();
  clickIfEnabled(target);
});

function refreshForActiveTab() {
  const sequence = (inspectSequence += 1);
  if (state.busy) {
    tabRefreshPending = true;
    return;
  }
  tabRefreshPending = false;
  controllers.clearPortalSecret?.();
  renderPersonLead(null);
  if (elements.autofillPreviewDialog.open) closeModal(elements.autofillPreviewDialog);
  state.autofillPreview = null;
  render({ job: null, settings: state.settings, status: { status: 'untracked' } });
  elements['panel-job'].dataset.view = 'scanning';
  elements.roleOverview.hidden = true;
  elements.scanProgress.hidden = false;
  elements.role.textContent = 'Scanning this tab…';
  send('inspect')
    .then((res) => {
      if (sequence !== inspectSequence) return;
      render(res);
      recordRecentJob(res.job).catch(() => {});
      if (staleJobNotice) setStatus(staleJobNotice, 'warn');
      staleJobNotice = '';
      detectActivePersonLead().catch(() => {});
      applyPendingHandoff().catch(() => {});
      if (state.activeTab === 'job' && intelSectionOpen()) loadIntelAndPrep().catch(() => {});
      else if (state.activeTab === 'apply' && state.settings?.connected) {
        loadResumes().catch(() => {});
        controllers.syncApplyStudio?.();
        controllers.clearPortalSecret?.();
        controllers.loadPortalCredentials?.().catch(() => {});
        controllers.loadInboxSummary?.().catch(() => {});
        controllers.loadInboxThreads?.({ updateBadge: false }).catch(() => {});
      } else if (state.activeTab === 'track' && state.settings?.connected) {
        loadSyncedPipeline().catch(() => {});
        loadDailyPlan().catch(() => {});
        renderToday().catch(() => {});
      }
    })
    .catch((error) => {
      if (sequence !== inspectSequence) return;
      controllers.clearPortalSecret?.();
      controllers.loadPortalCredentials?.().catch(() => {});
      // Never leave the previous tab's job armed behind Save / Applied.
      showInspectionFailure(error);
    });
}

extensionApi.runtime?.onMessage?.addListener?.((message) => {
  if (message?.action === 'companion:tabUpdated') refreshForActiveTab();
});

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('hashchange', () => openSettingsSection(currentSettingsSection()));
  window.addEventListener('pagehide', stopAiApplyPoll);
  window.addEventListener('pagehide', flushPendingNotesSaves);
}

async function initialize() {
  const sequence = ++inspectSequence;
  try {
    initTheme().catch(() => {});
    const settingsResult = await send('getSettings');
    state.settings = settingsResult.settings;
    elements.apiBase.value = state.settings.apiBase;
    elements.appBase.value = state.settings.appBase;
    updateConnectionIndicator();
    refreshPendingPairing().catch(() => {});
    await loadRecentJobs().catch(() => renderRecentJobs());
    maybeShowWhatsNew().catch(() => {});
    loadSnapshots().catch(() => {});
    loadSnippets().catch(() => {});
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
    if (sequence !== inspectSequence) return;
    const result = await send('inspect');
    if (sequence !== inspectSequence) return;
    render(result);
    recordRecentJob(result.job).catch(() => {});
    detectActivePersonLead().catch(() => {});
    await applyPendingHandoff();
    if (openSettingsSection(currentSettingsSection())) return;
    if (aiApplySetupPage) {
      openSection('apply', 'aiApplyRunnerBar');
      setStatus('Turn on AI Apply to allow HTTPS access and start your queued applications.', 'ok');
    } else if (intelSectionOpen()) loadIntelAndPrep().catch(() => {});
  } catch (error) {
    if (sequence !== inspectSequence) return;
    showInspectionFailure(error);
    renderRecentJobs();
  }
}

if (!openSettingsSection(currentSettingsSection()) && aiApplySetupPage)
  openSection('apply', 'aiApplyRunnerBar');
initialize();
