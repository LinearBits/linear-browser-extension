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

const elements = Object.fromEntries(POPUP_ELEMENT_IDS.map((id) => [id, document.getElementById(id)]));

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
let statusHideTimer = null;
let snippets = [];
let weeklyGoal = 10;
let learnFlags = null;
let intelLoadedFor = null;
let toastActionHandler = null;
let toastActionCurrent = null;
let resumeRecommendSeq = 0;
let resumeRecommendKey = '';
let inspectSequence = 0;
let profileSequence = 0;
let settingsSequence = 0;
let tabRefreshPending = false;
let staleJobNotice = '';
let popupWindowId = null;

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

function sanitizedJobSummary(job) {
  if (!job) return '';
  const insights = normalizeInsights(job);
  const title = cleanText(job.title, 160) || 'Untitled role';
  const company = cleanText(job.company, 160);
  const location = cleanText(job.location, 160);
  const url = sanitizeJobUrl(job.canonicalUrl || job.url || job.source);
  const deadline = deadlineInfo(insights.validThrough);
  const lines = [company ? `${title} — ${company}` : title];
  if (location) lines.push(location);
  const arrangement = [...insights.employmentTypes, insights.workplaceType]
    .filter(Boolean)
    .join(' · ');
  if (arrangement) lines.push(arrangement);
  if (insights.salary) lines.push(insights.salary);
  if (deadline) lines.push(`Apply by ${deadline.dateLabel}`);
  if (insights.skills.length) lines.push(`Skills: ${insights.skills.slice(0, 8).join(', ')}`);
  if (url) lines.push(url);
  return lines.join('\n');
}

function setStatus(message, kind = '', { quiet = false, action = null } = {}) {
  elements.status.textContent = message;
  elements.status.className = kind;
  if (typeof clearTimeout === 'function') clearTimeout(statusHideTimer);
  const show = !quiet && Boolean(message) && message !== 'Ready.';
  toastActionHandler = show && action?.run ? action.run : null;
  toastActionCurrent = toastActionHandler ? action : null;
  if (elements.toastAction) {
    elements.toastAction.hidden = !toastActionHandler;
    elements.toastAction.textContent = action?.label || 'Undo';
  }
  if (elements.status.dataset) elements.status.dataset.show = String(show);
  if (elements.toast?.dataset) elements.toast.dataset.show = String(show);
  if (show && typeof setTimeout === 'function') {
    statusHideTimer = setTimeout(
      () => {
        if (elements.status.dataset) elements.status.dataset.show = 'false';
        if (elements.toast?.dataset) elements.toast.dataset.show = 'false';
        if (elements.toastAction) elements.toastAction.hidden = true;
        toastActionHandler = null;
        toastActionCurrent = null;
      },
      toastActionHandler ? 7000 : kind === 'err' || kind === 'warn' ? 6000 : 3200,
    );
  }
}

elements.toastAction?.addEventListener('click', () => {
  const run = toastActionHandler;
  toastActionHandler = null;
  toastActionCurrent = null;
  if (elements.toastAction) elements.toastAction.hidden = true;
  if (run) Promise.resolve(run()).catch(() => {});
});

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

function activateTab(tabKey, { focusTab = false } = {}) {
  const next = TAB_KEYS.includes(tabKey) ? tabKey : 'job';
  if (next !== 'settings' && currentSettingsSection()) replaceSettingsSection('');
  if (state.activeTab !== next) {
    globalThis.scrollTo?.({ top: 0, behavior: 'instant' });
    if (elements.shortcutHelp.open) toggleShortcutHelp(false);
  }
  state.activeTab = next;
  for (const key of TAB_KEYS) {
    const tabBtn = elements[`tab-${key}`];
    const panel = elements[`panel-${key}`];
    const selected = key === next;
    if (tabBtn) {
      tabBtn.setAttribute('aria-selected', String(selected));
      tabBtn.setAttribute('tabindex', selected ? '0' : '-1');
      if (selected && focusTab) tabBtn.focus();
    }
    if (panel) {
      if (selected) {
        panel.hidden = false;
        if (panel.removeAttribute) panel.removeAttribute('hidden');
      } else {
        panel.hidden = true;
        panel.setAttribute('hidden', 'until-found');
      }
    }
  }
  if (next === 'job') {
    if (intelSectionOpen()) loadIntelAndPrep().catch(() => {});
  } else if (next === 'apply') {
    loadResumes().catch(() => {
      elements.resumeSummary.textContent = 'Couldn’t load résumés';
    });
    loadInboxSummary().catch(() => {});
    renderSnippets();
  } else if (next === 'track') {
    loadSyncedPipeline().catch(() => {});
    loadSnapshots().catch(() => {});
    loadDailyPlan().catch(() => {});
    renderToday().catch(() => {});
  } else if (next === 'settings') {
    loadOverlayPrefs().catch(() => {});
    loadCustomRules().catch(() => {});
    loadOutboxDetails().catch(() => {});
  }
}

for (const key of TAB_KEYS) {
  elements[`tab-${key}`]?.addEventListener('click', () => activateTab(key));
  elements[`panel-${key}`]?.addEventListener('beforematch', () => activateTab(key));
}

if (elements.workspaceTablist) {
  elements.workspaceTablist.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const idx = TAB_KEYS.indexOf(state.activeTab);
    if (idx < 0) return;
    let nextIdx = -1;
    if (event.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_KEYS.length;
    else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_KEYS.length) % TAB_KEYS.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = TAB_KEYS.length - 1;
    if (nextIdx >= 0) {
      event.preventDefault();
      activateTab(TAB_KEYS[nextIdx], { focusTab: true });
    }
  });
}

function wireLightDismissDialog(dialogEl) {
  if (!dialogEl) return;
  if (!(typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype)) {
    dialogEl.addEventListener('click', (event) => {
      if (event.target !== dialogEl) return;
      if (typeof dialogEl.getBoundingClientRect === 'function') {
        const rect = dialogEl.getBoundingClientRect();
        const isDialogContent =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (isDialogContent && (rect.width > 0 || rect.height > 0)) return;
      }
      if (typeof dialogEl.close === 'function') {
        dialogEl.close();
      }
    });
  }
}

wireLightDismissDialog(elements.commandPalette);
wireLightDismissDialog(elements.autofillPreviewDialog);

function openModal(dialogEl) {
  if (!dialogEl) return;
  if (typeof dialogEl.showModal === 'function') {
    if (!dialogEl.open) dialogEl.showModal();
  } else {
    dialogEl.open = true;
    dialogEl.hidden = false;
  }
}

function closeModal(dialogEl) {
  if (!dialogEl) return;
  if (typeof dialogEl.close === 'function') {
    if (dialogEl.open) dialogEl.close();
  } else {
    dialogEl.open = false;
  }
}

const RECONNECT_TEXT = {
  connection_expired: 'This browser\'s connection to Linear Jobs expired.',
  connection_revoked: 'This browser\'s connection was revoked in Linear Jobs.',
};

function updateConnectionIndicator() {
  const connected = Boolean(state.settings?.connected);
  const needsReconnect = connected && state.settings?.needsReconnect === true;
  elements.pairHelp.hidden = connected;
  elements.pairFromWebBtn.hidden = connected;
  if (elements.connectionBadge) {
    elements.connectionBadge.setAttribute('data-connected', String(connected && !needsReconnect));
  }
  if (elements.connectionBadgeText) {
    elements.connectionBadgeText.textContent = needsReconnect ? 'Reconnect' : connected ? 'Paired' : 'Unpaired';
  }
  if (elements.connectionSummary) {
    elements.connectionSummary.textContent = needsReconnect ? 'Reconnect needed' : connected ? 'Paired' : 'Not paired';
  }
  if (elements.reconnectBanner) elements.reconnectBanner.hidden = !needsReconnect;
  if (elements.reconnectText && needsReconnect) {
    elements.reconnectText.textContent = `${
      RECONNECT_TEXT[state.settings?.reconnectReason] || 'Linear Jobs no longer accepts this browser\'s connection.'
    } Reconnect to keep syncing; nothing queued here is lost.`;
  }
}

let activePendingPairing = null;

function renderPendingPairing(pending) {
  activePendingPairing = pending?.id ? pending : null;
  if (!elements.pendingPairingBanner) return;
  elements.pendingPairingBanner.hidden = !activePendingPairing;
  if (!activePendingPairing) return;
  const target = activePendingPairing.accountEmail
    ? `account ${activePendingPairing.accountEmail}`
    : 'your Linear Jobs account';
  elements.pendingPairingText.textContent = activePendingPairing.confirmationWindowOpen
    ? `Approve connecting Job Companion to ${target}?`
    : `Confirmation popup could not open — approve connecting Job Companion to ${target} here:`;
}

async function refreshPendingPairing() {
  try {
    const res = await send('getPendingPairing');
    renderPendingPairing(res?.pending || null);
  } catch {
    renderPendingPairing(null);
  }
}

async function respondToPendingPairing(accept) {
  const pending = activePendingPairing;
  if (!pending?.id) return;
  try {
    await send('confirmPairing', { id: pending.id, accept });
    renderPendingPairing(null);
    const settingsResult = await send('getSettings');
    state.settings = settingsResult.settings;
    updateConnectionIndicator();
    if (accept) {
      refreshProfile().catch(() => {});
      setStatus('Connected to Linear Jobs.', 'ok');
    } else {
      setStatus('Connection request canceled.', 'ok');
    }
  } catch (error) {
    renderPendingPairing(null);
    setStatus(error?.message || 'Could not complete connection.', 'err');
  }
}

elements.pendingPairingConnect?.addEventListener('click', () => {
  void respondToPendingPairing(true);
});
elements.pendingPairingCancel?.addEventListener('click', () => {
  void respondToPendingPairing(false);
});

const telemetryDescription = elements.telemetryNote?.textContent;

async function refreshTelemetry() {
  const { telemetry } = await send('getTelemetrySettings');
  renderTelemetry(telemetry);
}

function renderTelemetry(telemetry) {
  if (!elements.telemetryToggle || !telemetry) return;
  state.telemetryEnabled = telemetry.enabled === true;
  elements.telemetryToggle.textContent = state.telemetryEnabled ? 'On' : 'Off';
  elements.telemetryToggle.setAttribute('aria-checked', String(state.telemetryEnabled));
  if (elements.telemetryNote) {
    elements.telemetryNote.textContent = telemetry.unavailable
      ? 'This Linear Job server does not collect reliability counts, so nothing is sent.'
      : telemetryDescription;
  }
}

function syncControls() {
  if (elements.refreshTrackedJobs) {
    elements.refreshTrackedJobs.textContent = state.settings.refreshTrackedJobs ? 'On' : 'Off';
    elements.refreshTrackedJobs.setAttribute(
      'aria-checked',
      String(Boolean(state.settings.refreshTrackedJobs)),
    );
  }
  const hasJob = Boolean(state.job);
  const tracked = isTrackedStatus(state.currentStatus);
  const connected = state.settings.connected && !state.settings.needsReconnect;
  if (elements.importAiApply) {
    elements.importAiApply.disabled =
      !hasJob ||
      state.busy ||
      !connected ||
      (tracked && state.currentStatus !== 'saved');
  }
  elements.save.disabled = !hasJob || state.busy;
  elements.save.textContent = tracked ? 'Update job details' : 'Save to pipeline';
  elements.applied.disabled = !hasJob || state.busy || (tracked && state.currentStatus !== 'saved');
  elements.applied.textContent = state.currentStatus === 'applied' ? 'Applied' : 'Mark applied';
  if (elements.applied.dataset) {
    elements.applied.dataset.done = String(state.currentStatus === 'applied');
    elements.save.dataset.done = String(tracked);
  }
  if (elements.saveSnapshotBtn) elements.saveSnapshotBtn.disabled = !hasJob || state.busy;
  if (elements.undoFillBtn) elements.undoFillBtn.disabled = !hasJob || state.busy;
  if (elements.highlightJdBtn) elements.highlightJdBtn.disabled = !hasJob || state.busy;
  if (elements.copyLinkBtn) elements.copyLinkBtn.disabled = !hasJob || state.busy;
  elements.fill.disabled = !hasJob || state.busy;
  elements.fill.hidden = !hasJob;
  elements.undoFillBtn.hidden = !hasJob;
  elements.importAiApply.hidden = !hasJob || (tracked && state.currentStatus !== 'saved');
  elements.applyTitle.textContent = hasJob ? elements.role.textContent : 'Application form';
  elements.applyCompany.textContent = hasJob ? cleanText(state.job.company, 160) : '';
  elements.notesCompany.textContent = elements.applyCompany.textContent;
  elements.atsPanel.hidden = !hasJob;
  elements.coverLetterPanel.hidden = !hasJob;
  if (elements.previewFillBtn) elements.previewFillBtn.disabled = state.busy;
  elements.editJob.disabled = !hasJob || state.busy;
  elements.copySummary.disabled = !hasJob || state.busy;
  if (elements.openPitch) elements.openPitch.disabled = !hasJob || state.busy;
  elements.rescan.disabled = state.busy;
  elements.clearRecent.disabled = state.busy || state.recentJobs.length === 0;
  elements.tracking.disabled =
    !hasJob || state.busy || (state.tracking && !state.canDisableTracking);
  elements.tracking.textContent = state.tracking
    ? state.canDisableTracking
      ? 'Disable submit detection'
      : 'Submit detection enabled'
    : 'Enable submit detection';

  if (elements.statusSelect) {
    elements.statusSelect.value = state.currentStatus || 'untracked';
    if (elements.statusSelect.dataset)
      elements.statusSelect.dataset.status = state.currentStatus || 'untracked';
    elements.statusSelect.disabled = !hasJob || state.busy;
  }

  updateConnectionIndicator();
  updateNextAction();
}

function showJobTools(open) {
  elements.jobTools.hidden = !open;
  elements.toggleJobTools.setAttribute('aria-expanded', String(open));
}

function updateQueue(count, deadLetterCount) {
  state.outboxCount = Math.max(0, Number(count) || 0);
  if (deadLetterCount !== undefined) {
    state.deadLetterCount = Math.max(0, Number(deadLetterCount) || 0);
  }
  const totalAttention = state.outboxCount + state.deadLetterCount;
  elements.outbox.hidden = totalAttention === 0;
  elements.outbox.textContent = totalAttention ? String(totalAttention) : '';
  elements.outbox.className = state.deadLetterCount > 0 ? 'chip chip-danger' : 'chip chip-warn';
  if (state.deadLetterCount > 0) {
    const failedLabel = `${state.deadLetterCount} failed update${state.deadLetterCount === 1 ? '' : 's'} need attention`;
    elements.outbox.title = state.outboxCount
      ? `${failedLabel}; ${state.outboxCount} waiting to retry.`
      : `${failedLabel}.`;
    elements.outboxSummary.textContent = state.outboxCount
      ? `${state.outboxCount} waiting · ${state.deadLetterCount} failed`
      : `${state.deadLetterCount} failed`;
  } else {
    elements.outbox.title = state.outboxCount
      ? `${state.outboxCount} update${state.outboxCount === 1 ? '' : 's'} queued for retry.`
      : '';
    elements.outboxSummary.textContent = state.outboxCount ? `${state.outboxCount} waiting` : 'Synced';
  }
  elements.outbox.setAttribute('aria-label', elements.outbox.title || 'No queued updates');
  if (elements.deadLetterBanner) {
    elements.deadLetterBanner.hidden = state.deadLetterCount === 0;
    if (elements.deadLetterBannerText && state.deadLetterCount > 0) {
      elements.deadLetterBannerText.textContent = `${state.deadLetterCount} update${
        state.deadLetterCount === 1 ? '' : 's'
      } failed to sync or conflicted and need review.`;
    }
  }
}

function renderStage(status, applicationId) {
  state.currentStatus = status.status || 'untracked';
  state.queued = Boolean(status.queued);
  const id = status.application?.id || status.applicationId || status.server?.id || applicationId;
  if (!state.job || !isTrackedStatus(state.currentStatus)) state.application = null;
  else if (status.application) state.application = status.application;
  else if (id && id !== state.application?.id) state.application = { id };
  else if (status.application === null && !id) state.application = null;
  elements.jobStatus.textContent = statusLabel(state.currentStatus, state.queued);
  elements.jobStatus.className = `pill ${state.queued ? 'queued' : state.currentStatus}`;
}

function render(result = {}) {
  const previousKey = currentJobKey();
  state.scanError = result.scanError || '';
  if (Object.prototype.hasOwnProperty.call(result, 'settings') && result.settings)
    state.settings = result.settings;
  if (Object.prototype.hasOwnProperty.call(result, 'job')) state.job = result.job;
  if (typeof result.tracking === 'boolean') state.tracking = result.tracking;
  if (result.capabilities && typeof result.capabilities.disableTracking === 'boolean') {
    state.canDisableTracking = result.capabilities.disableTracking;
  } else if (typeof result.canDisableTracking === 'boolean') {
    state.canDisableTracking = result.canDisableTracking;
  }
  const changedJob = previousKey !== currentJobKey();
  const hasStatus = Object.prototype.hasOwnProperty.call(result, 'status');
  const status = hasStatus
    ? typeof result.status === 'string'
      ? {
          status: result.status,
          queued: Boolean(result.queued),
          matchScore: result.matchScore,
          matchVerdict: result.matchVerdict,
        }
      : result.status || { status: 'untracked' }
    : changedJob ? { status: 'untracked' } : { status: state.currentStatus, queued: state.queued };
  if (changedJob) {
    state.application = null;
    state.resumeChoice = '';
    if (previousKey) {
      elements.resumeSelect.value = state.activeResumeId;
      if (state.activeTab === 'apply' && state.job) loadResumes().catch(() => {});
    }
    intelLoadedFor = null;
    resumeRecommendSeq += 1;
    resumeRecommendKey = '';
    elements.resumeFitHint.hidden = true;
    elements.duplicateAlert.hidden = true;
    elements.atsScoreBadge.textContent = 'Not scored';
    elements.atsScoreBadge.title = '';
    elements.atsScoreBadge.className = 'pill';
    elements.atsScoreSummary.textContent = 'Compare this posting with your selected résumé.';
    elements.atsMatchedList.replaceChildren();
    elements.atsMissingList.replaceChildren();
    elements.atsSuggestionsList.replaceChildren();
    if (state.pitchOpen) togglePitchDrawer();
    if (state.editorOpen && state.editorJobKey !== currentJobKey()) setEditorOpen(false);
    showJobTools(false);
    for (const section of document.querySelectorAll?.('#panel-job details[open]') || []) {
      section.open = false;
    }
  }
  renderStage(status, result.applicationId || result.application?.id);
  // Saves can return only a stage. Keep this role’s fit until a new score
  // (or an explicit null from a fresh lookup) replaces it.
  if (changedJob || (hasStatus && typeof result.status !== 'string') || status.matchScore !== undefined) {
    state.atsScored = false;
    state.atsEstimate = false;
    state.matchEstimate = null;
    state.matchScoreTitle = '';
    const score = status.matchScore == null ? NaN : Number(status.matchScore);
    state.matchScore = Number.isFinite(score) ? Math.round(score) : null;
    state.matchVerdict = typeof status.matchVerdict === 'string' ? status.matchVerdict : '';
  }
  if (Object.prototype.hasOwnProperty.call(result, 'outboxCount')) {
    updateQueue(result.outboxCount);
  }

  const job = state.job;
  elements.role.textContent = job
    ? cleanText(job.title, 160) || 'Job details not recognized'
    : 'No job on this page';
  elements.company.textContent = job ? cleanText(job.company, 160) || 'Company not detected' : '';
  elements.location.textContent = cleanText(job?.location, 160);
  elements.source.textContent = job?.source
    ? `${job.ats === 'generic' ? 'Web page' : cleanText(job.ats, 40)} · ${cleanText(job.source, 180)}`
    : '';
  renderInsights(job);
  syncControls();

  if (!elements.apiBase.value) elements.apiBase.value = state.settings.apiBase;
  if (!elements.appBase.value) elements.appBase.value = state.settings.appBase;
  elements.connectionToken.placeholder = state.settings.connected
    ? 'Connected — paste a new token to replace it'
    : 'Paste a token generated by Linear Job';
  renderPostStrip(job);
  renderLeadOrganizer(job, state.application);
  if (job) {
    checkDuplicate(job);
    loadCatalogMatch(job).catch(() => {});
    loadBestResumeRecommendation(job).catch(() => {});
    loadJobNotesTags(job);
    loadActiveReminder(job).catch(() => {});
    if (elements.fastTrackCard?.open) loadFastTrackPlaybook(job).catch(() => {});
  } else {
    elements.duplicateAlert.hidden = true;
    hideCatalog();
    if (elements.resumeFitHint) {
      elements.resumeFitHint.hidden = true;
      elements.resumeFitHint.textContent = '';
    }
  }

  if (status.offline && state.settings.connected && !state.settings.needsReconnect)
    setStatus(status.error || 'Showing locally cached status.', 'warn');
  else if (!state.settings.connected)
    setStatus('Connect Linear Jobs to sync this role.', 'warn', { quiet: true });
  else setStatus('Ready.', 'ok');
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

function captureConflictNote(result) {
  const fields = Array.isArray(result?.conflicts) ? result.conflicts : [];
  if (!fields.length) return '';
  return ` Linear Job kept its newer ${fields.join(', ')}; review them under Notes.`;
}

function originPattern(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported URL');
    return `${url.origin}/*`;
  } catch {
    throw new Error('A valid HTTP or HTTPS URL is required.');
  }
}

function serviceBase(rawUrl) {
  const url = new URL(rawUrl);
  const loopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('Linear Job service URLs must use HTTPS outside local development.');
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

async function requestOrigins(rawUrls) {
  const origins = [...new Set(rawUrls.filter(Boolean).map(originPattern))];
  if (!origins.length) return true;
  const missing = [];
  for (const origin of origins) {
    if (!(await extensionApi.permissions.contains({ origins: [origin] }))) missing.push(origin);
  }
  if (!missing.length) return true;
  const granted = await extensionApi.permissions.request({ origins: missing });
  if (!granted) throw new Error('Site access is required for this action.');
  return true;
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

async function ensureTracking() {
  const pageUrl = state.job?.url || state.job?.canonicalUrl;
  const urls = [pageUrl, ...(state.job?.embeddedAtsOrigins || [])];
  await requestOrigins(urls);
  return send('enableTracking', { urls });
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

async function openApp(subpath = '') {
  const base = serviceBase(state.settings.appBase || elements.appBase.value.trim());
  await extensionApi.tabs.create({ url: `${base}${subpath}` });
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

function setEditorOpen(open) {
  state.editorOpen = Boolean(open && state.job);
  state.editorJobKey = state.editorOpen ? currentJobKey() : '';
  elements.jobEditor.hidden = !state.editorOpen;
  elements.editJob.setAttribute('aria-expanded', String(state.editorOpen));
  elements.editJobLabel.textContent = state.editorOpen ? 'Close editor' : 'Edit details';
  if (!state.editorOpen) return;
  elements.editTitle.value = cleanText(state.job.title, 160);
  elements.editCompany.value = cleanText(state.job.company, 160);
  elements.editLocation.value = cleanText(state.job.location, 160);
  elements.editTitle.focus();
}

function syncShortcutHelp() {
  const open = elements.shortcutHelp.open;
  const summaryHadFocus = document.activeElement === elements.shortcutHelpSummary;
  elements.shortcutHelp.hidden = !open;
  elements.helpToggle.setAttribute('aria-expanded', String(open));
  elements.helpToggle.setAttribute(
    'aria-label',
    open ? 'Hide keyboard shortcuts' : 'Show keyboard shortcuts',
  );
  if (!open && summaryHadFocus) elements.helpToggle.focus();
}

function toggleShortcutHelp(force) {
  elements.shortcutHelp.open = typeof force === 'boolean' ? force : !elements.shortcutHelp.open;
  syncShortcutHelp();
  if (elements.shortcutHelp.open) elements.shortcutHelpSummary.focus();
}

function generatePitches(job) {
  const profileSkills = getCandidateSkills();
  return kit.generatePitches(job, { profileSkills: profileSkills.length ? profileSkills : null });
}

function togglePitchDrawer() {
  state.pitchOpen = !state.pitchOpen;
  elements.pitchDrawer.hidden = !state.pitchOpen;
  elements.openPitch.setAttribute('aria-expanded', String(state.pitchOpen));
  if (!state.pitchOpen || !state.job) return;
  const pitches = generatePitches(state.job);
  elements.pitchInMail.textContent = pitches.inMail;
  elements.pitchElevator.textContent = pitches.elevator;
  elements.pitchSalary.textContent = pitches.salary;
  if (elements.pitchReferral) elements.pitchReferral.textContent = pitches.referral;
  if (elements.pitchThanks) elements.pitchThanks.textContent = pitches.thanks;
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
      !state.resumeChoice && elements.resumeSelect &&
      Array.from(elements.resumeSelect.options || []).some((o) => o.value === top.resumeId)
    ) {
      elements.resumeSelect.value = top.resumeId;
      if (elements.resumeSummary) elements.resumeSummary.textContent = cleanText(top.title, 28);
    }
  } catch {
    if (seq === resumeRecommendSeq && elements.resumeFitHint) {
      elements.resumeFitHint.hidden = true;
    }
  }
}

function learnOrigin() {
  try {
    return new URL(serviceBase(state.settings.appBase)).origin;
  } catch {
    return defaultWorkspaceOrigin;
  }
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

function learnUrlAvailable(url) {
  let path = '';
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  if (path.startsWith('/learn/articles')) return false; // admin-only library
  if (path.startsWith('/learn/tech')) return learnFlags?.tech === true;
  return true;
}

function learnSkillUrl(skill) {
  return `${learnOrigin()}${LEARN_SKILL_SEARCH_PATH}${encodeURIComponent(cleanText(skill, 60))}`;
}

// Match the Jobs app's application and posting drawer routes.
function appPathForJob() {
  if (!state.job) return '';
  if (isTrackedStatus(state.currentStatus)) {
    return state.application?.id ? `/pipeline?app=${encodeURIComponent(state.application.id)}` : '/pipeline';
  }
  return state.job.catalogJobId && state.job.catalogFor === catalogIdentity(state.job)
    ? `/search?job=${encodeURIComponent(state.job.catalogJobId)}` : '';
}

function currentShareLink() {
  const job = state.job;
  if (!job) return '';
  return kit.shareableUrl(sanitizeJobUrl(job.canonicalUrl || job.url || job.source));
}

function currentJobKey() {
  return state.job ? state.job.canonicalUrl || state.job.url || state.job.title || '' : '';
}

function intelSectionOpen() {
  return INTEL_SECTION_IDS.some((id) => Boolean(elements[id]?.open));
}

// Start each visit on the current role. Explicit Jobs handoffs and Settings
// links can still open a specific tool without replaying a previous session.
function bindSections() {
  for (const id of INTEL_SECTION_IDS) {
    const section = elements[id];
    section.addEventListener('toggle', () => {
      if (section.open && intelLoadedFor !== currentJobKey()) loadIntelAndPrep().catch(() => {});
    });
  }
}

function currentSettingsSection() {
  const id = typeof location === 'undefined' ? '' : new URL(location.href).hash.slice(1);
  return SETTINGS_SECTION_IDS.has(id) ? id : '';
}

function replaceSettingsSection(id) {
  if (typeof history === 'undefined' || typeof location === 'undefined') return;
  const url = new URL(location.href);
  url.hash = id;
  history.replaceState(history.state, '', url.href);
}

function openSettingsSection(id, { focus = false } = {}) {
  if (!SETTINGS_SECTION_IDS.has(id)) return false;
  const section = document.getElementById(id);
  if (!section) return false;
  if (state.activeTab !== 'settings') activateTab('settings');
  section.open = true;
  const summary = section.querySelector?.('summary');
  summary?.scrollIntoView?.({ block: 'start' });
  if (focus) summary?.focus({ preventScroll: true });
  return true;
}

document.getElementById('settingsSectionNav')?.addEventListener('click', (event) => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  const id = event.target.closest('a[href^="#"]')?.hash.slice(1);
  if (!openSettingsSection(id, { focus: true })) return;
  event.preventDefault();
  replaceSettingsSection(id);
});

function openSection(tab, sectionId) {
  activateTab(tab);
  const section = elements[sectionId] || document.getElementById(sectionId);
  if (!section) return;
  const parent = section.parentElement?.closest('details');
  if (parent) parent.open = true;
  section.open = true;
  section.querySelector?.('summary')?.focus({ preventScroll: true });
  section.scrollIntoView?.({ block: 'nearest' });
}

function showVersion() {
  const version = extensionApi?.runtime?.getManifest?.()?.version;
  if (elements.versionText && version)
    elements.versionText.textContent = `Job Companion ${version}`;
}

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
  renderInsights: (...args) => renderInsights(...args),
  renderCatalogAndFit: (...args) => renderCatalogAndFit(...args),
  loadCatalogMatch: (...args) => loadCatalogMatch(...args),
  storageGet,
  storageSet,
  getSnippets: () => snippets,
  setSnippets: (next) => {
    snippets = next;
  },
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
  getToastActionCurrent: () => toastActionCurrent,
  getRecentSearchTerm: () => recentSearchTerm,
  setRecentSearchTerm: (next) => {
    recentSearchTerm = next;
  },
  getRecentStatusFilter: () => recentStatusFilter,
  setRecentStatusFilter: (next) => {
    recentStatusFilter = next;
  },
});

bindSections();
bindInsightsEvents();
bindApplyEvents();
bindTrackEvents();

async function refreshProfile(refresh = false) {
  const sequence = ++profileSequence;
  const boot = await send('getCompanionBootstrap', { refresh });
  if (sequence !== profileSequence || !state.settings.connected) return;
  state.bootstrap = boot;
  state.activeResumeId = boot.activeResumeId || '';
  if (state.job) renderInsights(state.job);
  if (boot.weeklyGoal) await loadWeeklyGoal().then(() => renderToday());
}

// Only read the worker's public settings. A change to the encrypted token
// alone (for instance rotation) doesn't require a new scan.
async function refreshConnection() {
  const sequence = ++settingsSequence;
  const { settings } = await send('getSettings');
  if (sequence !== settingsSequence || !settings) return;
  const old = state.settings;
  const changed = ['connected', 'apiBase', 'appBase', 'needsReconnect'].some(
    (field) => (old[field] || false) !== (settings[field] || false),
  );
  state.settings = settings;
  if (elements.apiBase.value === old.apiBase) elements.apiBase.value = settings.apiBase;
  if (elements.appBase.value === old.appBase) elements.appBase.value = settings.appBase;
  syncControls();
  if (!changed) return;
  profileSequence += 1;
  state.bootstrap = null;
  state.activeResumeId = '';
  state.resumeChoice = '';
  elements.resumeSelect.replaceChildren();
  elements.resumeSummary.textContent = '';
  refreshAiApply(true);
  if (settings.connected && !settings.needsReconnect) refreshProfile(true).catch(() => {});
  refreshForActiveTab();
}

function followStageChange(change) {
  const job = state.job;
  if (!job || state.busy) return;
  const entry = (cache) => cache?.[job.fingerprint] || cache?.[job.canonicalUrl];
  const before = entry(change.oldValue);
  const after = entry(change.newValue);
  // Jobs explicitly invalidates an application after a web edit. Ordinary
  // cache writes from inspection must never cause another inspection.
  if (!after) {
    if (before) refreshForActiveTab();
    return;
  }
  if (after.status === state.currentStatus && Boolean(after.queued) === state.queued &&
      (!after.applicationId || after.applicationId === state.application?.id)) return;
  renderStage(after);
  syncControls();
  if (state.activeTab === 'track') loadSyncedPipeline().catch(() => {});
}

// The popup, docked panel, page overlay and Jobs web app can all be active.
extensionApi?.storage?.onChanged?.addListener?.((changes, area) => {
  if (area !== 'local' || !changes) return;
  if (changes.linearJobAccountIdV1?.oldValue && globalThis.location?.reload) {
    // Never carry a draft (including a pending debounce) to a different account.
    for (const { timer } of pendingNotesSaves.values()) clearTimeout(timer);
    pendingNotesSaves.clear();
    globalThis.location.reload();
    return;
  }
  if (changes.linearJobSettings || changes.linearJobConnectionHealthV1) {
    refreshConnection().catch(() => {});
  }
  if (changes.linearJobOutbox) {
    updateQueue(changes.linearJobOutbox.newValue?.length || 0);
    if (state.activeTab === 'settings') loadOutboxDetails().catch(() => {});
  }
  if (changes.linearJobStatusCache) followStageChange(changes.linearJobStatusCache);
  if (changes.linearJobOverlayPrefsV1 && state.activeTab === 'settings') loadOverlayPrefs().catch(() => {});
  if (changes[APP_THEME_KEY]) handleAppThemeChange(changes[APP_THEME_KEY].newValue);
  if (changes.linearJobTheme) applyTheme(changes.linearJobTheme.newValue);
  if (changes[ACCENT_KEY]) applyAccent(changes[ACCENT_KEY].newValue);
  if (changes[SNIPPETS_KEY]) loadSnippets().catch(() => {});
  if (changes[ACTIVITY_KEY] || changes[WEEKLY_GOAL_KEY] || changes.linearJobReminders) {
    loadWeeklyGoal()
      .then(() => renderToday())
      .catch(() => {});
  }
});

// Any handler that fails without its own error path still tells the user.
globalThis.addEventListener?.('unhandledrejection', (event) => {
  const message = event?.reason?.message || String(event?.reason || '');
  if (!message) return;
  event.preventDefault?.();
  setStatus(message, 'err');
});

// Offers Undo for a stage change when the role was already tracked; the
// server keeps applications, so an untracked role cannot be un-saved.
function undoStageAction(previous, next, activityAt = '') {
  const job = state.job;
  if (!job || !isTrackedStatus(previous) || previous === next) return null;
  return {
    label: 'Undo',
    run: () =>
      withBusy(`Restoring ${statusLabel(previous, false)}…`, async () => {
        const result = await send('setStatus', {
          job,
          status: previous,
          notes: elements.candidateNotes.value.trim(),
          tags: currentTags,
          undoOf: next,
          undoAt: activityAt,
        });
        if (state.job === job) {
          render({ ...result, job, settings: state.settings, status: result.status || previous });
        }
        renderToday().catch(() => {});
        return { message: `Back to ${statusLabel(previous, false)}.`, kind: 'ok' };
      }),
  };
}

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
            ? { label: 'Not submitted — queue', run: () => importAiApply({ confirmNotSubmitted: true }) }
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

elements.statusSelect.addEventListener('change', () => {
  const newStatus = elements.statusSelect.value;
  if (!state.job || newStatus === state.currentStatus) return;
  if (newStatus === 'untracked') {
    // The server keeps applications; "Untracked" only labels a role never saved.
    elements.statusSelect.value = state.currentStatus || 'untracked';
    return;
  }
  const previous = state.currentStatus;
  withBusy(`Updating status to ${newStatus}…`, async () => {
    await requestOrigins([state.settings.apiBase]);
    const result = await send('setStatus', {
      job: state.job,
      status: newStatus,
      notes: elements.candidateNotes.value.trim(),
      tags: currentTags,
      ...changedLeadOrganizerFields(),
    });
    render({ ...result, job: state.job, settings: state.settings, status: result.status || newStatus });
    await recordRecentJob(state.job);
    renderToday().catch(() => {});
    if (newStatus === 'offer') celebrate();
    if (result.conflict) {
      return {
        message: 'Linear Job has newer changes to this role. Review them under Notes.',
        kind: 'warn',
      };
    }
    return {
      message: `${
        newStatus === 'offer'
          ? 'Offer recorded. Congratulations!'
          : `Status updated to ${statusLabel(newStatus, false)}.`
      }${result.queued ? ' Saved locally · will sync.' : ''}`,
      kind: result.queued ? 'warn' : 'ok',
      action: undoStageAction(previous, newStatus, result.activityAt),
    };
  });
});

elements.fill.addEventListener('click', () =>
  withBusy('Loading your applicant vault…', async () => {
    await requestOrigins([state.settings.apiBase, ...(state.job?.embeddedAtsOrigins || [])]);
    const result = await send('fill');
    return {
      message:
        result.count > 0
          ? `Filled ${result.count} field${result.count === 1 ? '' : 's'}. Review everything before submitting.`
          : 'No safe matching fields were found.',
      kind: result.count > 0 ? 'ok' : '',
    };
  }),
);

elements.refreshTrackedJobs?.addEventListener('click', () =>
  withBusy('Updating refresh preference…', async () => {
    const result = await send('setSettings', {
      settings: { refreshTrackedJobs: !state.settings.refreshTrackedJobs },
    });
    state.settings = result.settings;
    syncControls();
    return {
      message: state.settings.refreshTrackedJobs
        ? 'Saved-job refresh enabled for supported employer ATS pages.'
        : 'Saved-job refresh disabled.',
      kind: 'ok',
    };
  }),
);

elements.telemetryToggle?.addEventListener('click', () =>
  withBusy('Updating sharing preference…', async () => {
    const result = await send('setTelemetryEnabled', { enabled: !state.telemetryEnabled });
    renderTelemetry(result.telemetry);
    return {
      message: state.telemetryEnabled
        ? 'Sharing anonymous reliability counts. Turn it off here at any time.'
        : 'Stopped sharing. Counts not yet sent were deleted.',
      kind: 'ok',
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

elements.openApp.addEventListener('click', async () => {
  try {
    await openApp();
  } catch (error) {
    setStatus(error?.message || String(error), 'err');
  }
});

elements.toggleJobTools.addEventListener('click', () => {
  showJobTools(elements.jobTools.hidden);
  if (elements.jobTools.hidden && state.pitchOpen) togglePitchDrawer();
});
elements.connectionBadge.addEventListener('click', () => openSettingsSection('settingsPanel', { focus: true }));
elements.workspaceLink.addEventListener('click', () => openApp(appPathForJob()));
elements.findJobs.addEventListener('click', () => openApp('/search'));
elements.editJob.addEventListener('click', () => {
  if (state.activeTab !== 'job') activateTab('job');
  if (state.pitchOpen) togglePitchDrawer();
  showJobTools(true);
  setEditorOpen(!state.editorOpen);
});
elements.cancelEdit.addEventListener('click', () => {
  setEditorOpen(false);
  elements.editJob.focus();
});

elements.applyEdits.addEventListener('click', () => {
  if (!state.job || !state.editorOpen) return;
  const title = cleanText(elements.editTitle.value, 160);
  const company = cleanText(elements.editCompany.value, 160);
  const location = cleanText(elements.editLocation.value, 160);
  if (!title || !company) {
    setStatus('Add both a job title and company before using corrections.', 'err');
    (!title ? elements.editTitle : elements.editCompany).focus();
    return;
  }
  state.job = { ...state.job, title, company, location };
  setEditorOpen(false);
  render({ job: state.job, status: { status: state.currentStatus, queued: state.queued } });
  setStatus('Corrections ready. Your next save or applied action will use them.', 'ok');
  recordRecentJob(state.job).catch(() => {});
  elements.editJob.focus();
});

elements.copySummary.addEventListener('click', () =>
  withBusy('Preparing a safe summary…', async () => {
    const summary = sanitizedJobSummary(state.job);
    if (!summary) throw new Error('No job details are available to copy.');
    await writeClipboard(summary);
    return { message: 'Sanitized job summary copied.', kind: 'ok' };
  }),
);

elements.openPitch.addEventListener('click', () => {
  if (state.activeTab !== 'job') activateTab('job');
  showJobTools(true);
  togglePitchDrawer();
  if (state.pitchOpen) elements.copyInMailPitch.focus();
});

elements.copyInMailPitch.addEventListener('click', async () => {
  const text = elements.pitchInMail.textContent;
  if (text) {
    await writeClipboard(text);
    setStatus('InMail pitch copied to clipboard.', 'ok');
  }
});

elements.copyElevatorPitch.addEventListener('click', async () => {
  const text = elements.pitchElevator.textContent;
  if (text) {
    await writeClipboard(text);
    setStatus('Elevator pitch copied to clipboard.', 'ok');
  }
});

elements.copySalaryPitch.addEventListener('click', async () => {
  const text = elements.pitchSalary.textContent;
  if (text) {
    await writeClipboard(text);
    setStatus('Salary note copied to clipboard.', 'ok');
  }
});

elements.copyMissingSkills.addEventListener('click', async () => {
  const skills = Array.from(elements.missingSkills.children)
    .map((c) => c.textContent)
    .join(', ');
  if (skills) {
    await writeClipboard(skills);
    setStatus('Missing skills copied to clipboard.', 'ok');
  }
});

elements.copyLinkBtn?.addEventListener('click', async () => {
  const link = currentShareLink();
  if (!link) {
    setStatus('No job link on this page.', 'warn');
    return;
  }
  try {
    await writeClipboard(link);
    setStatus('Clean link copied.', 'ok');
  } catch (error) {
    setStatus(error?.message || 'Copy failed.', 'err');
  }
});

for (const [buttonId, textId, label] of [
  ['copyReferralPitch', 'pitchReferral', 'Referral ask'],
  ['copyThanksPitch', 'pitchThanks', 'Thank-you note'],
]) {
  elements[buttonId]?.addEventListener('click', async () => {
    const text = elements[textId]?.textContent;
    if (!text) return;
    await writeClipboard(text);
    setStatus(`${label} copied.`, 'ok');
  });
}

if (extensionApi.windows?.getCurrent) {
  extensionApi.windows.getCurrent().then(
    (current) => {
      if (Number.isInteger(current?.id)) popupWindowId = current.id;
    },
    () => {},
  );
} else if (extensionApi.tabs?.query) {
  extensionApi.tabs.query({ active: true, currentWindow: true }).then(
    (tabs) => {
      if (Number.isInteger(tabs?.[0]?.windowId)) popupWindowId = tabs[0].windowId;
    },
    () => {},
  );
}

elements.dockSidePanel.addEventListener('click', async () => {
  try {
    // Keep Chrome's user activation: do not await messaging or tab lookup before opening.
    if (popupWindowId !== null && extensionApi.sidePanel?.open) {
      await extensionApi.sidePanel.open({ windowId: popupWindowId });
    } else {
      await send('openSidePanel', popupWindowId !== null ? { windowId: popupWindowId } : {});
    }
    if (typeof window !== 'undefined') window.close?.();
  } catch (error) {
    setStatus(error?.message || 'Side panel unavailable.', 'err');
  }
});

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

elements.nextAction.addEventListener('click', () => {
  if (state.nextAction === 'settings') {
    if (openSettingsSection('settingsPanel')) {
      const control = state.settings.needsReconnect ? elements.reconnectBtn : elements.pairFromWebBtn;
      control?.focus();
      replaceSettingsSection('settingsPanel');
    }
  } else if (state.nextAction === 'save') clickIfEnabled(elements.save);
  else if (state.nextAction === 'applied') clickIfEnabled(elements.applied);
  else if (state.nextAction === 'openApp') openApp(appPathForJob());
  else if (!elements.rescan.disabled) elements.rescan.click();
});

elements.connect.addEventListener('click', () =>
  withBusy('Testing your connection…', async () => {
    const apiBase = serviceBase(elements.apiBase.value.trim());
    const appBase = serviceBase(elements.appBase.value.trim());
    const connectionToken = elements.connectionToken.value.trim();
    await requestOrigins([apiBase]);
    const settings = { apiBase, appBase, connectionToken };
    const saved = await send('setSettings', { settings });
    state.settings = saved.settings;
    await refreshTelemetry().catch(() => renderTelemetry({ enabled: false }));
    state.bootstrap = null;
    state.activeResumeId = '';
    state.matchScore = null;
    state.matchEstimate = null;
    state.matchScoreTitle = '';
    state.matchVerdict = '';
    elements.connectionToken.value = '';
    elements.connectionToken.placeholder = 'Connected — paste a new token to replace it';
    updateConnectionIndicator();
    refreshPendingPairing().catch(() => {});
    updateNextAction();
    await loadRecentJobs();
    loadSnapshots().catch(() => {});
    loadOutboxDetails().catch(() => {});
    refreshAiApply(true);
    refreshProfile(true).catch(() => {});
    tabRefreshPending = true;
    return { message: 'Connected to Linear Job.', kind: 'ok' };
  }),
);

elements.clearToken.addEventListener('click', () =>
  withBusy('Disconnecting…', async () => {
    const saved = await send('setSettings', { settings: { clearToken: true } });
    state.settings = saved.settings;
    renderTelemetry({ enabled: false });
    state.bootstrap = null;
    state.activeResumeId = '';
    if (state.job) renderInsights(state.job);
    elements.connectionToken.value = '';
    elements.connectionToken.placeholder = 'Paste a token generated by Linear Job';
    updateConnectionIndicator();
    refreshPendingPairing().catch(() => {});
    updateNextAction();
    return { message: 'Connection token removed from this browser.', kind: 'ok' };
  }),
);

const ERASE_LABEL = 'Disconnect and erase local data';
const ERASE_CONFIRM_MS = 10_000;
let eraseArmedUntil = 0;
let eraseResetTimer = null;

function disarmErase() {
  eraseArmedUntil = 0;
  elements.eraseLocalData.textContent = ERASE_LABEL;
  if (eraseResetTimer !== null && typeof clearTimeout === 'function') clearTimeout(eraseResetTimer);
  eraseResetTimer = null;
}

// Two clicks: the first states what will be lost, the second erases.
elements.eraseLocalData.addEventListener('click', () =>
  withBusy('Checking local data…', async () => {
    if (Date.now() > eraseArmedUntil) {
      const summary = await send('localDataSummary');
      if (summary.aiApplyBusy) {
        disarmErase();
        throw new Error('Pause AI Apply and let its current run finish before erasing local data.');
      }
      const queued = Math.max(0, Number(summary.queued) || 0);
      eraseArmedUntil = Date.now() + ERASE_CONFIRM_MS;
      elements.eraseLocalData.textContent = 'Click again to erase';
      if (typeof setTimeout === 'function') eraseResetTimer = setTimeout(disarmErase, ERASE_CONFIRM_MS);
      return {
        message: `${
          queued
            ? `${queued} queued update${queued === 1 ? '' : 's'} not yet synced will be lost. `
            : ''
        }Erase notes, snippets, activity, and every saved account in this browser? This cannot be undone.`,
        kind: 'warn',
      };
    }
    disarmErase();
    const erased = await send('eraseLocalData');
    state.settings = erased.settings;
    renderTelemetry({ enabled: false });
    state.bootstrap = null;
    state.activeResumeId = '';
    state.outboxCount = 0;
    elements.outbox.hidden = true;
    elements.outbox.textContent = '';
    if (state.job) renderInsights(state.job);
    elements.connectionToken.value = '';
    elements.connectionToken.placeholder = 'Paste a token generated by Linear Job';
    updateConnectionIndicator();
    refreshPendingPairing().catch(() => {});
    updateNextAction();
    await loadRecentJobs();
    return { message: 'Disconnected and erased local Linear Job data in this browser.', kind: 'ok' };
  }),
);

elements.retry.addEventListener('click', () =>
  withBusy('Retrying queued updates…', async () => {
    await requestOrigins([state.settings.apiBase]);
    const result = await send('flushOutbox');
    state.outboxCount = Math.max(0, Number(result.remaining) || 0);
    let rejected = 0;
    if (Math.max(0, Number(result.deadLettered) || 0) > 0) {
      const recovery = await send('retryDeadLetters');
      rejected = recovery.sync
        ? Math.max(0, Number(recovery.sync.deadLettered) || 0)
        : Math.max(0, Number(recovery.remainingDeadLetters) || 0);
      state.outboxCount = recovery.sync
        ? Math.max(0, Number(recovery.sync.remaining) || 0)
        : Math.max(0, Number(recovery.queueCount) || 0) + rejected;
    }
    updateQueue(state.outboxCount, rejected);
    if (rejected) {
      return {
        message: `${rejected} update${rejected === 1 ? '' : 's'} rejected by Linear Job still need${rejected === 1 ? 's' : ''} attention.`,
        kind: 'warn',
      };
    }
    return {
      message: state.outboxCount
        ? 'Some updates are still waiting for a connection.'
        : 'Queued updates are synced.',
      kind: state.outboxCount ? 'warn' : 'ok',
    };
  }),
);

elements.helpToggle.addEventListener('click', () => toggleShortcutHelp());
elements.shortcutHelp.addEventListener('toggle', syncShortcutHelp);

elements.outbox?.addEventListener('click', () => openSection('settings', 'outboxInspectorPanel'));
elements.deadLetterBannerReview?.addEventListener('click', () => openSection('settings', 'outboxInspectorPanel'));
elements.aiApplyChip?.addEventListener('click', () => openSection('apply', 'aiApplyRunnerBar'));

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
    r: elements.rescan.hidden && state.nextAction === 'rescan' ? elements.nextAction : elements.rescan,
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

async function applyPendingHandoff() {
  const sequence = inspectSequence;
  try {
    const res = await send('consumePendingHandoff');
    const handoff = res?.handoff;
    if (!handoff || sequence !== inspectSequence) return false;
    if (handoff.resumeId) state.resumeChoice = handoff.resumeId;
    if (handoff.openFastTrack) {
      openSection('job', 'fastTrackCard');
      if (state.job) loadFastTrackPlaybook(state.job, { force: true }).catch(() => {});
      return true;
    }
    if (handoff.tab && TAB_KEYS.includes(handoff.tab)) {
      if (handoff.tab === 'apply' && handoff.resumeId) openSection('apply', 'resumePanel');
      else activateTab(handoff.tab);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function detectActivePersonLead(sequence = inspectSequence) {
  try {
    const res = await send('extractPersonLead');
    if (sequence === inspectSequence) renderPersonLead(res?.person || null);
  } catch {
    if (sequence === inspectSequence) renderPersonLead(null);
  }
}

function showInspectionFailure(error) {
  // A readable page without a listing is a normal empty state.
  const empty = /does not appear to contain a specific job post|could not be read as a job post/i.test(error?.message);
  render({
    job: null,
    status: 'untracked',
    scanError: empty || !state.settings.connected ? '' : friendlyInspectError(error),
  });
  detectActivePersonLead().catch(() => {});
}

function refreshForActiveTab() {
  const sequence = (inspectSequence += 1);
  if (state.busy) {
    tabRefreshPending = true;
    return;
  }
  tabRefreshPending = false;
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
      else if (state.activeTab === 'track' && state.settings?.connected) {
        loadSyncedPipeline().catch(() => {});
        loadDailyPlan().catch(() => {});
        renderToday().catch(() => {});
      }
    })
    .catch((error) => {
      if (sequence !== inspectSequence) return;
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
    loadLearnFlags().then((flags) => {
      if (flags && state.job) renderInsights(state.job);
    }).catch(() => {});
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

if (!openSettingsSection(currentSettingsSection()) && aiApplySetupPage) openSection('apply', 'aiApplyRunnerBar');
initialize();
