// Message sender authorization allowlists and shared background error types.

export class ApiError extends Error {
  constructor(message, status = 0, code = '', { body = null, retryAfterMs = 0 } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    if (code) this.code = code;
    if (body) this.body = body;
    if (retryAfterMs) this.retryAfterMs = retryAfterMs;
  }
}

export class ExtensionStateError extends Error {
  constructor(message, code, status = 0) {
    super(message);
    this.name = 'ExtensionStateError';
    this.code = code;
    this.status = status;
  }
}

const PLAIN_ERRORS = [
  [
    /failed to fetch|networkerror|load failed|network request failed/i,
    'Could not reach Linear Jobs. Check your internet connection and try again.',
  ],
  [
    /quota_?bytes|quota ?exceeded|exceeded the quota/i,
    'This browser’s storage for Job Companion is full. Clear history or saved copies under Tools, then try again.',
  ],
  [
    /cannot access|cannot be scripted|must request permission|permission to access this host/i,
    'Chrome doesn’t let extensions read this page. Open a job posting in this tab.',
  ],
  [/no tab with id|the tab was closed/i, 'That tab was closed. Open the page again and retry.'],
  [
    /frame with id .* (?:was removed|is showing error page)|no frame with id|receiving end does not exist|message (?:port|channel) closed/i,
    'The page changed while Companion was working. Reload it and try again.',
  ],
];

/** What went wrong in words a job seeker can act on: Chrome's own wording says nothing to them. */
export function plainError(error) {
  const message = String(error?.message || error || '');
  return (
    PLAIN_ERRORS.find(([pattern]) => pattern.test(message))?.[1] ||
    message ||
    'Job Companion could not complete that action. Try again.'
  );
}

/** Actions that must only come from this extension's UI pages (popup/sidepanel), never foreign extensions or arbitrary page content scripts. */
export const PRIVILEGED_ACTIONS = new Set([
  'inspectJob',
  'setSettings',
  'testConnection',
  'save',
  'markInProgress',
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
  'setCaptureMode',
  'joinJob',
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
  'uploadResume',
  'setActiveResume',
  'recommendResumes',
  'downloadResumeFile',
  'scoreAts',
  'suggestAnswer',
  'saveAnswer',
  'catalogMatch',
  'jobFit',
  'toggleHighlightKeywords',
  'getInboxSummary',
  'getRecentStages',
  'getPortalCredentials',
  'revealPortalPassword',
  'savePortalAccount',
  'fillPortalLogin',
  'getSidePanelPref',
  'setSidePanelPref',
  'getOverlayPrefs',
  'setOverlayPrefs',
  'getTelemetrySettings',
  'setTelemetryEnabled',
  'getFollowUpQueue',
  'actFollowUp',
  'getTodayCounts',
  'consumePendingHandoff',
  'localDataSummary',
  'eraseLocalData',
  'getPendingPairing',
  'confirmPairing',
  'sites:getHome',
  'sites:save',
  'sites:saveSearch',
  'sites:open',
  'sites:markOpened',
  'sites:resetRounds',
  'sites:setReminder',
  'sites:setSkipped',
  'sites:setCompare',
  'sites:getOpenJobs',
  'sites:saveOpenJobs',
  'tools:getState',
  'tools:setNudge',
  'tools:saveScratch',
  'tools:getHistory',
  'tools:clearHistory',
  'tools:setPrefs',
  'tools:addLater',
  'tools:removeLater',
  'tools:openLater',
  'tools:parkTabs',
  'tools:keepCopy',
  'tools:dropCopy',
  'tools:setStep',
  'tools:saveStories',
  'tools:saveSnippets',
  'tools:setShelf',
  'tools:readField',
  'tools:insertText',
  'tools:startSprint',
  'tools:stopSprint',
  'tools:getStats',
  'tools:getQuiet',
  'tools:markQuiet',
  'tools:makeBackup',
  'tools:restoreBackup',
]);

const CONTENT_SCRIPT_ACTIONS = new Set([
  'watcher:submission',
  'watcher:inProgress',
  'watcher:page',
  'watcher:ready',
]);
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
  'bridge:setCaptureMode',
]);
const OVERLAY_ACTIONS = new Set([
  'overlay:getState',
  'overlay:checkForm',
  'overlay:save',
  'overlay:addJob',
  'overlay:undoCapture',
  'overlay:joinJob',
  'overlay:saveSeparate',
  'overlay:autofill',
  'overlay:undoAutofill',
  'overlay:batchStatus',
  'overlay:suggestAnswer',
  'overlay:openSidePanel',
  'overlay:snoozeDomain',
  'overlay:queueAiApply',
  'overlay:aiApplyTakeOver',
  'overlay:openAiApply',
]);

export function createMessageAuthorizer({ extensionApi, isTrustedWorkspaceSenderUrl }) {
  return function authorizeMessage(message, sender) {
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
  };
}
