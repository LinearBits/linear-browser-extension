const POPUP_BUSY_CONTROL_IDS = [
  'importAiApply',
  'save',
  'applied',
  'fill',
  'previewFillBtn',
  'tracking',
  'nextAction',
  'editJob',
  'copySummary',
  'rescan',
  'clearRecent',
  'applyEdits',
  'connect',
  'clearToken',
  'retry',
];

const POPUP_STATUS_LABELS = {
  tentative: 'Tentative',
  saved: 'Saved',
  in_progress: 'In progress',
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
  accepted: 'Offer accepted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
  no_response: 'No response',
};

/** Linear Jobs moves only these stages to Applied; a job not in the pipeline is added there. */
const canMarkApplied = (status) =>
  !Object.hasOwn(POPUP_STATUS_LABELS, status) || ['saved', 'in_progress'].includes(status);
/** Already sent and still open, so its follow-up date can change without touching the stage. */
const canSetFollowUp = (status) => ['applied', 'interviewing', 'offer'].includes(status);
const isHistoryJob = (job) => Boolean(job.historyReason) ||
  ['rejected', 'withdrawn', 'no_response'].includes(job.status);

const POPUP_TAB_KEYS = ['home', 'job', 'apply', 'track', 'tools', 'settings'];
// Keys 1 to 5; Home has H.
const POPUP_NUMBER_TABS = ['job', 'apply', 'track', 'settings', 'tools'];

const POPUP_SETTINGS_SECTION_IDS = new Set([
  'settingsPanel',
  'appearancePanel',
  'onPagePanel',
  'customRulesPanel',
  'outboxInspectorPanel',
  'jobSitesPanel',
  'planPanel',
]);

function createInitialPopupState(defaultWorkspaceOrigin) {
  return {
    activeTab: 'home',
    scanError: '',
    resumeChoice: '',
    job: null,
    application: null,
    settings: {
      apiBase: defaultWorkspaceOrigin,
      appBase: `${defaultWorkspaceOrigin}/jobs`,
      connected: false,
    },
    bootstrap: null,
    resumes: [],
    activeResumeId: '',
    activeResumeVariantId: '',
    autofillPreview: null,
    overlayPrefs: { pillEnabled: true, snoozedDomains: [] },
    tracking: false,
    canDisableTracking: false,
    currentStatus: 'untracked',
    checkingStatus: false,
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
    busy: false,
    aiApply: null,
  };
}

globalThis.LinearJobPopupHelpers = function createPopupHelpers(extensionApi) {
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

  return { normalizeInsights, storageGet, storageSet, storageRemove, writeClipboard };
};

const resumeKey = (resumeId, variantId) =>
  resumeId && variantId ? `${resumeId}::${variantId}` : resumeId || '';

function resumeFields(key) {
  const [resumeId, resumeVariantId] = String(key || '').split('::');
  return {
    ...(resumeId ? { resumeId } : {}),
    ...(resumeVariantId ? { resumeVariantId } : {}),
  };
}

/**
 * The résumé version the panel names and attaches: the person's pick, else the
 * one on the application, else the main one. Never read the select for this: a
 * browser puts its first option there without anyone choosing it.
 */
function resumeInUse(state) {
  const { application } = state;
  const wanted = [
    state.resumeChoice,
    resumeKey(application?.resumeId, application?.resumeVariantId),
    resumeKey(state.activeResumeId, state.activeResumeVariantId),
  ].filter(Boolean);
  const listed = (state.resumes || [])
    .filter((item) => item?.id)
    .flatMap((item) => [
      item.id,
      ...(Array.isArray(item.variants) ? item.variants : [])
        .filter((variant) => variant?.id)
        .map((variant) => resumeKey(item.id, variant.id)),
    ]);
  if (!listed.length) return wanted[0] || '';
  return wanted.find((key) => listed.includes(key)) || listed[0];
}

/** What a save may record: only a résumé the person picked, or attached on this page. */
function chosenResume(state) {
  const fields = resumeFields(state.lastAttachedResume?.value || state.resumeChoice);
  return fields.resumeId ? { ...fields, resumeChosen: true } : {};
}

function createPopupLoaders({
  state,
  send,
  serviceBase,
  storageGet,
  storageSet,
  LEARN_FLAGS_KEY,
  LEARN_FLAGS_TTL_MS,
  LEARN_FLAGS_TIMEOUT_MS,
  getLearnFlags,
  setLearnFlags,
  getCatalogIdentity,
  getControllers,
}) {
  let resumeRecommendSeq = 0;
  let resumeRecommendKey = '';

  async function loadLearnFlags() {
    const cached = await storageGet(LEARN_FLAGS_KEY).catch(() => ({}));
    const entry = cached?.[LEARN_FLAGS_KEY];
    if (entry?.flags && Date.now() - Number(entry.at || 0) < LEARN_FLAGS_TTL_MS) {
      setLearnFlags(entry.flags);
      return entry.flags;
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
      if (!response.ok) return getLearnFlags();
      const body = await response.json();
      if (body?.featureFlags && typeof body.featureFlags === 'object') {
        setLearnFlags(body.featureFlags);
        await storageSet({ [LEARN_FLAGS_KEY]: { at: Date.now(), flags: body.featureFlags } }).catch(
          () => {},
        );
      }
      return getLearnFlags();
    } finally {
      if (timeoutId !== null && typeof clearTimeout === 'function') clearTimeout(timeoutId);
    }
  }

  async function loadBestResumeRecommendation(job) {
    if (!state.settings.connected || !job) return;
    const key = getCatalogIdentity()(job);
    if (!key || key === resumeRecommendKey) return;
    resumeRecommendKey = key;
    const seq = ++resumeRecommendSeq;
    try {
      const res = await send('recommendResumes', { job });
      if (seq !== resumeRecommendSeq || !res?.recommendedResumeId) return;
      const top = Array.isArray(res.recommendations) ? res.recommendations[0] : null;
      if (!top) {
        getControllers().clearResumeRecommendation?.();
        return;
      }
      getControllers().setResumeRecommendation?.(top);
    } catch {
      if (seq === resumeRecommendSeq) {
        getControllers().clearResumeRecommendation?.();
      }
    }
  }

  function resetResumeRecommendation() {
    resumeRecommendSeq += 1;
    resumeRecommendKey = '';
    getControllers().clearResumeRecommendation?.();
  }

  return { loadLearnFlags, loadBestResumeRecommendation, resetResumeRecommendation };
}

/**
 * Replaces the contents of box and keeps the keyboard where it was: on the same
 * control by its data-focus-key, or on the one that took the place of a removed one.
 */
function redrawKeepingFocus(box, nodes) {
  const controls = () => [...box.querySelectorAll('[data-focus-key]')];
  const at = controls().indexOf(document.activeElement);
  const { focusKey, action } = document.activeElement?.dataset || {};
  box.replaceChildren(...nodes);
  if (at < 0) return;
  const after = controls();
  const next =
    after.find(({ dataset }) => dataset.focusKey === focusKey) ||
    after.slice(at).find(({ dataset }) => dataset.action === action) ||
    after.at(-1);
  next?.focus({ preventScroll: true });
}
