// Runtime message dispatch for popup, side panel, bridge, overlay, and submit watcher.
import { canonicalizeJobUrl } from './extract.js';
import { buildLearnPrepPlan } from './learn-prep.js';
import { boundedText, sanitizeLeadFields, validLifecycleStatus } from './background-helpers.js';

export function createMessageRouter(deps) {
  const {
    extensionApi,
    authorizeMessage,
    handleBridgeMessage,
    handleOverlayMessage,
    inspectActiveTab,
    publicSettings,
    saveSettings,
    testConnectionSettings,
    upsertFromPopup,
    refreshJobOverlay,
    getActiveTab,
    cachedStatus,
    catalogMatch,
    fetchExtensionJobFit,
    getDiagnostics,
    flushOutbox,
    retryDeadLetters,
    handleWatcher,
    getSettings,
    localDataSummary,
    eraseLocalData,
    pairing,
    tabImport,
    telemetry,
    dailyPlan,
    aiApplyRunner,
    applicationSync,
    tracking,
    features,
    portal,
  } = deps;

  return async function handleMessage(message, sender) {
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
        return { ok: true, ...(await tracking.runAutofill()) };
      case 'fillSelected':
        return { ok: true, ...(await tracking.runSelectedAutofill(message)) };
      case 'previewAutofill':
        return { ok: true, ...(await tracking.previewAutofill()) };
      case 'undoAutofill':
        return { ok: true, ...(await tracking.runUndoAutofill()) };
      case 'formAssist':
        return { ok: true, ...(await tracking.runFormAssist(message)) };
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
        return { ok: true, ...(await features.checkDuplicateJob(message.job)) };
      case 'catalogMatch':
        return {
          ok: true,
          ...(await catalogMatch(message.job, { force: Boolean(message.force) })),
        };
      case 'jobFit':
        return {
          ok: true,
          ...(await fetchExtensionJobFit(message.job, { force: Boolean(message.force) })),
        };
      case 'saveNotesTags':
        return await features.saveJobNotesTags(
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
        return {
          ok: true,
          ...(await features.getJobNotesTags(key)),
          ...(conflict ? { conflict } : {}),
        };
      }
      case 'resolveConflict':
        return await applicationSync.resolveConflict(
          typeof message.id === 'string' ? message.id : '',
          message.choice,
          await getSettings(),
        );
      case 'setFollowUpReminder':
        return await features.setFollowUpReminder(message.job, message.targetDate, {
          applicationId: message.applicationId,
          nextAction: message.nextAction,
        });
      case 'clearFollowUpReminder':
        return await features.clearFollowUpReminder(message.job, {
          applicationId: message.applicationId,
        });
      case 'getCustomFieldRules':
        return { ok: true, rules: await features.getCustomFieldRules() };
      case 'saveCustomFieldRule':
        return await features.saveCustomFieldRule(message.rule);
      case 'deleteCustomFieldRule':
        return await features.deleteCustomFieldRule(message.id);
      case 'getOutboxDetails':
        return { ok: true, items: await features.getOutboxDetails() };
      case 'deleteOutboxItem':
        return await features.deleteOutboxItem(message.id);
      case 'retryOutboxItem':
        return await features.retryOutboxItem(message.id);
      case 'exportApplicationData':
        return { ok: true, ...(await features.exportApplicationData()) };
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
        return {
          ok: true,
          ...(await aiApplyRunner.getState({ refresh: Boolean(message.refresh) })),
        };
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
        const result = await features.importAndAiApply(message.job, {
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
          ...(await features.getCompanionBootstrap({ refresh: Boolean(message.refresh) })),
        };
      case 'listResumes':
        return { ok: true, ...(await features.listResumes()) };
      case 'uploadResume':
        return { ok: true, ...(await portal.uploadResume(message)) };
      case 'setActiveResume':
        return { ok: true, ...(await features.setActiveResume(message.resumeId)) };
      case 'recommendResumes':
        return { ok: true, ...(await features.recommendResumesForJob(message.job)) };
      case 'downloadResumeFile':
        return {
          ok: true,
          ...(await features.downloadResumeFile(message.resumeId, message.format)),
        };
      case 'scoreAts':
        return { ok: true, ...(await features.scoreAtsForJob(message)) };
      case 'listCoverLetters':
        return { ok: true, ...(await features.listCoverLetters()) };
      case 'generateCoverLetter':
        return { ok: true, ...(await features.generateCoverLetterForJob(message)) };
      case 'suggestAnswer':
        return { ok: true, ...(await features.suggestFieldAnswer(message)) };
      case 'saveAnswer':
        return { ok: true, ...(await features.saveLibraryAnswer(message)) };
      case 'getIntel':
        return { ok: true, ...(await features.getMarketAndCompanyIntel(message)) };
      case 'listContacts':
        return { ok: true, ...(await features.listContacts(message)) };
      case 'clipContact':
        return { ok: true, ...(await features.clipContact(message)) };
      case 'toggleHighlightKeywords':
        return { ok: true, ...(await features.toggleHighlightInActiveTab(message)) };
      case 'scanFeedCards':
        return { ok: true, ...(await features.scanFeedCardsInActiveTab()) };
      case 'batchSaveJobs':
        return { ok: true, ...(await tabImport.importJobs(message.jobs)) };
      case 'saveSnapshot':
        return { ok: true, ...(await features.saveJobSnapshot(message.job)) };
      case 'getSnapshots':
        return { ok: true, items: await features.readSnapshots() };
      case 'deleteSnapshot':
        return { ok: true, ...(await features.deleteJobSnapshot(message.id)) };
      case 'getLearnPrep': {
        const settings = await getSettings();
        return { ok: true, plan: buildLearnPrepPlan(message.job || {}, settings.appBase) };
      }
      case 'listPipeline':
        return { ok: true, ...(await features.listPipelineItems(message)) };
      case 'patchApplication': {
        const result = await features.patchPipelineApplication(message);
        if (!validLifecycleStatus(message.status)) return { ok: true, ...result };
        const applicationId = boundedText(result.application?.id || message.id, 80);
        const tab = await getActiveTab().catch(() => null);
        const canonicalUrl = canonicalizeJobUrl(tab?.url);
        const active = canonicalUrl ? await cachedStatus({ canonicalUrl }).catch(() => null) : null;
        if (applicationId && active?.applicationId === applicationId)
          void refreshJobOverlay(tab.id);
        return { ok: true, ...result, applicationId };
      }
      case 'getFollowUpQueue':
        return { ok: true, ...(await features.getFollowUpQueue()) };
      case 'getFollowUpHistory':
        return { ok: true, ...(await features.getFollowUpHistory(message)) };
      case 'actFollowUp':
        return { ok: true, ...(await features.actFollowUp(message)) };
      case 'getFastTrackPlaybook':
        return { ok: true, ...(await features.getFastTrackPlaybook(message)) };
      case 'getDailyPlan':
        return { ok: true, ...(await features.getDailyPlan()) };
      case 'getTodayCounts':
        return { ok: true, ...(await dailyPlan.todayCounts()) };
      case 'setWeeklyGoal':
        return await features.syncWeeklyGoal(message.weeklyGoal);
      case 'extractPersonLead':
        return { ok: true, ...(await features.extractPersonLeadFromActiveTab()) };
      case 'getNetworkOverview':
        return { ok: true, ...(await features.getNetworkOverview({ company: message.company })) };
      case 'consumePendingHandoff':
        return { ok: true, ...(await features.consumePendingHandoff()) };
      case 'getInboxSummary':
        return { ok: true, ...(await features.getInboxSummary()) };
      case 'getPortalCredentials':
        return { ok: true, ...(await portal.getPortalCredentials(message)) };
      case 'revealPortalPassword':
        return { ok: true, ...(await portal.revealPortalPassword(message)) };
      case 'savePortalAccount':
        return { ok: true, ...(await portal.savePortalAccount(message)) };
      case 'fillPortalLogin':
        return { ok: true, ...(await portal.fillPortalLogin(message)) };
      case 'listInboxThreads':
        return { ok: true, ...(await portal.listInboxThreads(message)) };
      case 'getInboxThread':
        return { ok: true, ...(await portal.getInboxThread(message)) };
      case 'markInboxThreadRead':
        return { ok: true, ...(await portal.markInboxThreadRead(message)) };
      case 'getSidePanelPref': {
        const stored = await extensionApi.storage.local.get('linearJobSidePanelDefault');
        return { ok: true, enabled: stored?.linearJobSidePanelDefault === true };
      }
      case 'setSidePanelPref': {
        const enabled = message.enabled === true;
        await extensionApi.storage.local.set({ linearJobSidePanelDefault: enabled });
        if (extensionApi.sidePanel?.setPanelBehavior) {
          await extensionApi.sidePanel.setPanelBehavior({ openPanelOnActionClick: enabled });
        }
        return { ok: true, enabled };
      }
      case 'getOverlayPrefs':
        return { ok: true, prefs: await features.readOverlayPrefs() };
      case 'setOverlayPrefs':
        return { ok: true, prefs: await features.writeOverlayPrefs(message.prefs) };
      case 'getTelemetrySettings':
        return { ok: true, telemetry: await telemetry.status() };
      case 'setTelemetryEnabled':
        await telemetry.setEnabled(message.enabled === true);
        return { ok: true, telemetry: await telemetry.status() };
      case 'enableTracking':
        return { ok: true, ...(await tracking.enableTracking(message.urls || [message.url])) };
      case 'disableTracking':
        return { ok: true, ...(await tracking.disableTracking(message.urls || [message.url])) };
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
  };
}
