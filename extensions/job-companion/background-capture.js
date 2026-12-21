// The two ways a job reaches the pipeline. A job page the user stays on is
// checked against Linear Jobs; when it is new, Automatic adds it and Ask me
// offers to. Either way a job that is already saved, on this website or another,
// is recognized instead of being added again. Until the user picks one (manual),
// no page is read by itself, whatever access AI Apply or another feature has.
import { canonicalizeJobUrl } from './extract.js';
import { boundedText, isRecord, originPattern, uniqueId } from './background-helpers.js';
import { ExtensionStateError } from './background-auth.js';
import { looksLikeJobTab } from './background-import.js';
import { messageOverlay, siteSnoozed } from './background-overlay-state.js';

export const CAPTURE_STATE_KEY = 'linearJobAutoCaptureV1';
export const CAPTURE_ORIGIN = 'https://*/*';
const CAPTURE_DWELL_MS = 4000;
const CAPTURE_ATTEMPTS = 2;
const MIN_POSTING_CHARS = 80;
const MAX_HANDLED_JOBS = 600;
const CAPTURE_FILES = ['watcher.js', 'job-overlay-ui.js', 'job-overlay-tools.js', 'job-overlay.js'];

/** A page is only acted on when it plainly shows one job. */
export function isCertainPosting(job) {
  return Boolean(
    boundedText(job?.title, 300) &&
      boundedText(job?.company, 300) &&
      boundedText(job?.description, 1000).length >= MIN_POSTING_CHARS,
  );
}

function handledKeys(job) {
  const plain = (value) =>
    boundedText(value, 300)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  return [canonicalizeJobUrl(job.canonicalUrl || job.url), `${plain(job.company)}|${plain(job.title)}`];
}

function matchText(score) {
  return Number.isFinite(score) ? ` · ${Math.round(score)}% match` : '';
}

function addedText(saved) {
  return saved.queued
    ? 'Added. It syncs to your pipeline shortly.'
    : `Added to your pipeline${matchText(saved.matchScore)}.`;
}

export function createCapture(deps) {
  const {
    extensionApi,
    getSettings,
    saveSettings,
    isTrustedWorkspaceSenderUrl,
    isRunnerTab,
    extractFromTab,
    lookupStatus,
    jobFit,
    cachedStatus,
    cacheStatus,
    upsertFromPopup,
    refreshJobOverlay,
    setBadge,
    apiRequest,
    applicationPayload,
    withStorageKeyLock,
    readOverlayPrefs,
    trackingEnabled,
    forgetActivity,
    notifyWorkspaceTabs,
    dwellMs = CAPTURE_DWELL_MS,
  } = deps;

  const visits = new Map();
  const reviewed = new Map();

  async function hasAccess(origin = CAPTURE_ORIGIN) {
    return Boolean(
      origin &&
        (await Promise.resolve(extensionApi.permissions?.contains?.({ origins: [origin] })).catch(
          () => false,
        )),
    );
  }

  async function covers(tab) {
    if (!tab?.id || tab.incognito || !looksLikeJobTab(tab.url, tab.title)) return false;
    if (isTrustedWorkspaceSenderUrl(tab.url) || isRunnerTab(tab.id)) return false;
    const settings = await getSettings();
    if (settings.captureMode === 'manual' || !settings.connectionToken) return false;
    if (siteSnoozed(await readOverlayPrefs(), tab.url)) return false;
    return hasAccess(originPattern(tab.url));
  }

  function notify(tabId, text, actions = []) {
    return messageOverlay(extensionApi, tabId, { action: 'overlay:showToast', text, actions });
  }

  async function handledBefore(job) {
    const stored = (await extensionApi.storage.local.get(CAPTURE_STATE_KEY))?.[CAPTURE_STATE_KEY];
    return handledKeys(job).some((key) => isRecord(stored?.handled) && stored.handled[key]);
  }

  // Automatic mode adds a job once. One the user took back or removed stays out
  // until they save it themselves.
  async function rememberHandled(job) {
    await withStorageKeyLock(CAPTURE_STATE_KEY, async () => {
      const stored = (await extensionApi.storage.local.get(CAPTURE_STATE_KEY))?.[CAPTURE_STATE_KEY];
      const handled = isRecord(stored?.handled) ? { ...stored.handled } : {};
      for (const key of handledKeys(job)) handled[key] = Date.now();
      const newest = Object.entries(handled)
        .sort(([, left], [, right]) => right - left)
        .slice(0, MAX_HANDLED_JOBS);
      await extensionApi.storage.local.set({
        [CAPTURE_STATE_KEY]: { handled: Object.fromEntries(newest) },
      });
    });
  }

  // Tells Linear Jobs that this page shows a job it already has.
  async function joinPage(job, applicationId) {
    const eventId = uniqueId();
    await apiRequest(
      '/applications/by-url',
      {
        method: 'PUT',
        headers: { 'Idempotency-Key': eventId },
        body: applicationPayload(job, 'saved', 'same-job', eventId, { applicationId }),
      },
      await getSettings(),
    );
  }

  async function review(tabId, pageUrl, attempt = 1) {
    const tab = await Promise.resolve(extensionApi.tabs.get(tabId)).catch(() => null);
    if (!tab || tab.active === false || tab.url !== pageUrl || !(await covers(tab))) return 'left';
    const job = await extractFromTab(tabId, tab.url).catch(() => null);
    if (!isCertainPosting(job)) {
      if (attempt < CAPTURE_ATTEMPTS) schedule(tabId, pageUrl, attempt + 1);
      return 'not-a-posting';
    }
    const page = canonicalizeJobUrl(job.canonicalUrl || job.url);
    if (reviewed.get(tabId) === page) return 'reviewed';
    const status = await lookupStatus(job);
    // Without the server's answer it could be a duplicate, so nothing is added.
    if (status.offline || status.skipped) return 'unchecked';
    reviewed.set(tabId, page);
    if (status.application?.id) {
      if (status.matchedBy === 'sameJob') await joinPage(job, status.application.id).catch(() => {});
      await setBadge(tabId, status.status);
      await notify(tabId, `Already in your pipeline: ${status.known?.text || 'Saved'}.`);
      return 'known';
    }
    if (status.status !== 'untracked') return 'pending';
    if (status.possibleDuplicate) {
      await notify(tabId, `Is this a job you already have? ${status.possibleDuplicate.text}`, [
        'joinJob',
        'saveSeparate',
      ]);
      return 'asked';
    }
    if (await handledBefore(job)) return 'handled';
    if ((await getSettings()).captureMode !== 'automatic') {
      const fit = await jobFit(job).catch(() => null);
      await notify(tabId, `New job${matchText(fit?.score)}. Add it to your pipeline?`, ['addJob']);
      return 'asked';
    }
    const saved = await upsertFromPopup(job, 'saved', 'auto-capture', tabId);
    await rememberHandled(job);
    await notify(tabId, addedText(saved), saved.queued ? [] : ['undoCapture']);
    return 'added';
  }

  function schedule(tabId, pageUrl, attempt = 1) {
    clearTimeout(visits.get(tabId)?.timer);
    const timer = setTimeout(() => {
      visits.delete(tabId);
      void review(tabId, pageUrl, attempt).catch(() => {});
    }, dwellMs);
    visits.set(tabId, { timer, pageUrl });
  }

  async function watchTab(tab) {
    if (!tab?.id || tab.active === false || (tab.status && tab.status !== 'complete')) return false;
    const pending = visits.get(tab.id);
    if (pending?.pageUrl === tab.url) return true;
    clearTimeout(pending?.timer);
    visits.delete(tab.id);
    if (!(await covers(tab))) return false;
    // Submit detection and the search-result badges come with the overlay.
    if (!(await trackingEnabled([tab.url]).catch(() => false))) {
      await messageOverlay(
        extensionApi,
        tab.id,
        { action: 'overlay:ping' },
        { files: CAPTURE_FILES, allFrames: true },
      );
    }
    schedule(tab.id, tab.url);
    return true;
  }

  function handleTabUpdated(tabId, changeInfo, tab) {
    if (changeInfo?.status !== 'complete' && !changeInfo?.url && !changeInfo?.title) return;
    void watchTab({ ...tab, id: tabId }).catch(() => {});
  }

  function handleTabActivated(tabId) {
    void Promise.resolve(extensionApi.tabs?.get?.(tabId))
      .then(watchTab)
      .catch(() => {});
  }

  function handleTabRemoved(tabId) {
    clearTimeout(visits.get(tabId)?.timer);
    visits.delete(tabId);
    reviewed.delete(tabId);
  }

  async function undoCapture(job, tabId) {
    const record = await cachedStatus(job);
    const applicationId = boundedText(record.applicationId || record.server?.id, 80);
    if (!applicationId) throw new ExtensionStateError('This job is not in your pipeline.', 'not_tracked', 404);
    const result = await apiRequest(
      `/applications/${encodeURIComponent(applicationId)}`,
      { method: 'PATCH', body: { undoCapture: true } },
      await getSettings(),
    );
    if (!result?.removed) {
      throw new ExtensionStateError('Remove this job from your pipeline in Linear Jobs.', 'not_removed', 409);
    }
    await rememberHandled(job);
    await cacheStatus(job, 'untracked', { applicationId: '', server: null, queued: false });
    await forgetActivity(job, 'saved', record.updatedAt).catch(() => {});
    await setBadge(tabId, 'untracked');
    await notifyWorkspaceTabs('applicationsChanged', { ids: [applicationId] }).catch(() => {});
    return { ok: true, text: 'Removed. Automatic mode will not add it again.' };
  }

  async function joinSameJob(job, tabId = 0) {
    const before = await lookupStatus(job);
    if (before.offline) {
      throw new ExtensionStateError('Linear Jobs could not be reached. Try again.', 'offline', 0);
    }
    const applicationId = before.possibleDuplicate?.applicationId;
    if (applicationId) await joinPage(job, applicationId);
    const after = applicationId ? await lookupStatus(job) : before;
    if (tabId) {
      await setBadge(tabId, after.status);
      await refreshJobOverlay(tabId);
    }
    if (applicationId) await notifyWorkspaceTabs('applicationsChanged', { ids: [applicationId] }).catch(() => {});
    return { ok: true, status: after, text: `Same job. ${after.known?.text || 'Saved'}.` };
  }

  async function handleOverlayAction(action, tabId, pageUrl) {
    const job = await extractFromTab(tabId, pageUrl);
    if (action === 'overlay:undoCapture') return undoCapture(job, tabId);
    if (action === 'overlay:joinJob') {
      const { ok, text } = await joinSameJob(job, tabId);
      return { ok, text };
    }
    if (action === 'overlay:addJob') {
      return { ok: true, text: addedText(await upsertFromPopup(job, 'saved', 'overlay-pill', tabId)) };
    }
    await upsertFromPopup(job, 'saved', 'separate-job', tabId, { separate: true });
    return { ok: true, text: 'Added as a new job.' };
  }

  async function setMode(mode) {
    if (mode !== 'automatic' && mode !== 'ask') throw new Error('Choose automatic or ask.');
    const before = await getSettings();
    if (!before.connectionToken) throw new Error('Connect Job Companion to Linear Jobs first.');
    // Chrome shows its site-access prompt only from a click in an extension page.
    if (!(await hasAccess())) {
      await extensionApi.tabs.create({
        url: extensionApi.runtime.getURL(`capture-mode.html?mode=${mode}`),
      });
      return { captureMode: before.captureMode, opened: true };
    }
    return saveMode(mode);
  }

  async function saveMode(mode) {
    const settings = await saveSettings({ captureMode: mode });
    await notifyWorkspaceTabs('connectionChanged').catch(() => {});
    return { captureMode: settings.captureMode, settings };
  }

  // Without access to job sites neither mode can run, so neither stays switched on.
  async function handleAccessRemoved() {
    if ((await getSettings()).captureMode !== 'manual' && !(await hasAccess())) await saveMode('manual');
  }

  return {
    covers,
    review,
    handleTabUpdated,
    handleTabActivated,
    handleTabRemoved,
    handleAccessRemoved,
    handleOverlayAction,
    joinSameJob,
    setMode,
  };
}
