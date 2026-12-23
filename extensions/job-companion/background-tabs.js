// Active-tab inspection and submit-watcher handlers for background.js.
// Concatenated into background.bundle.js before background.js.

import { canonicalizeJobUrl } from './extract.js';
import { boundedText } from './background-helpers.js';
import { isJobsAppPath, isTrustedWorkspaceUrl } from './workspace-origins.js';

export function createTabAndWatcherHandlers(deps) {
  const {
    extensionApi,
    isTrustedWorkspaceSenderUrl,
    getSettings,
    readPageJob,
    lookupStatus,
    maybeRefreshTrackedJob,
    readOutbox,
    setBadge,
    tracking,
    capture,
    liveSync,
    aiApplyRunner,
    extractFromTab,
    storePendingSubmission,
    resolveSubmission,
    markTabInProgressIfEligible,
  } = deps;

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

  async function showsJobsApp(tab) {
    if (
      !tab.url ||
      !isTrustedWorkspaceSenderUrl(tab.url) ||
      !isJobsAppPath(new URL(tab.url).pathname)
    ) {
      return false;
    }
    const settings = await getSettings();
    return isTrustedWorkspaceUrl(tab.url, new URL(settings.appBase).origin);
  }

  /** Only the job on the page, which the panel shows while inspectActiveTab asks Linear Jobs. */
  async function inspectActiveJob() {
    const tab = await getActiveTab();
    if (await showsJobsApp(tab)) return { job: null };
    return { job: await readPageJob(tab.id, tab.url), tabId: tab.id, tabUrl: tab.url || '' };
  }

  async function inspectActiveTab() {
    const tab = await getActiveTab();
    if (await showsJobsApp(tab)) {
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
    const job = await readPageJob(tab.id, tab.url);
    const [status, trackingOn, automatic] = await Promise.all([
      lookupStatus(job),
      tracking.trackingEnabled([job.url || job.canonicalUrl, ...(job.embeddedAtsOrigins || [])]),
      capture.covers(tab),
    ]);
    await maybeRefreshTrackedJob(job, status, await getSettings()).catch(() => {});
    const outbox = await readOutbox();
    const settings = await getSettings();
    await setBadge(tab.id, status.status, {
      queued: status.queued,
      queueCount: outbox.length,
      offline: status.offline,
      connected: Boolean(settings.connectionToken),
      tracking: trackingOn || automatic,
    });
    const handoff = await liveSync.peekHandoffForTab(tab.id, job).catch(() => null);
    return {
      job,
      status,
      outboxCount: outbox.length,
      tracking: trackingOn || automatic,
      tabId: tab.id,
      tabUrl: tab.url || '',
      handoff,
      canDisableTracking: !automatic,
      capabilities: { disableTracking: !automatic, diagnostics: true },
    };
  }

  async function handleWatcher(message, sender) {
    const tabId = sender.tab?.id;
    if (!tabId) return { ok: false };
    if (aiApplyRunner.isRunnerTab(tabId)) return { ok: true, detected: false, aiApply: true };
    const frameId = Number.isInteger(sender.frameId) ? sender.frameId : 0;
    if (message.action === 'watcher:inProgress') {
      return message.likelyApplication
        ? {
            ok: true,
            ...(await markTabInProgressIfEligible(
              message.url || sender.tab?.url || '',
              boundedText(message.evidence || 'form-input', 40),
              tabId,
              frameId,
              (job) => capture.mayTrack(job, sender.tab),
            )),
          }
        : { ok: true, detected: false };
    }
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
      (job) => capture.mayRecordApplied(job, sender.tab),
    );
    return { ok: true, ...result };
  }

  return { getActiveTab, inspectActiveJob, inspectActiveTab, handleWatcher };
}
