// The two ways a job reaches the pipeline. A job page the user stays on is
// checked against Linear Jobs; when it is new, Automatic adds it and Ask me
// offers to. Either way a job that is already saved, on this website or another,
// is recognized instead of being added again. Until the user picks one (manual),
// no page is read by itself, whatever access AI Apply or another feature has.
import { canonicalizeJobUrl } from './extract.js';
import { boundedText, isRecord, originPattern, shortHash, uniqueId } from './background-helpers.js';
import { ExtensionStateError } from './background-auth.js';
import { createCheckedTabs, createNoticeMarks } from './background-checked-tabs.js';
import { USAGE_LIMIT } from './background-outbox-ops.js';
import { looksLikeJobTab } from './background-import.js';
import { isCertainPosting, messageOverlay, siteSnoozed } from './background-overlay-state.js';

export const CAPTURE_STATE_KEY = 'linearJobAutoCaptureV1';
export const CAPTURE_ORIGIN = 'https://*/*';
const CAPTURE_DWELL_MS = 4000;
const CAPTURE_ATTEMPTS = 2;
const MAX_HANDLED_JOBS = 600;
/** How long Automatic adds nothing after the plan's job limit refused a job. */
const JOB_LIMIT_PAUSE_MS = 60 * 60 * 1000;
const JOB_LIMIT_KEY = 'linearJobCaptureLimitV1';
const STALE_NOTICE = 'This notice is out of date. Open the job again.';

function plain(value, max = 300) {
  return boundedText(value, max)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The link, and the job by employer, title and city ("Austin, TX (On-site)" is Austin). */
function handledKeys(job) {
  const city = plain(String(job.location || '').split(',')[0]);
  return {
    link: canonicalizeJobUrl(job.canonicalUrl || job.url),
    name: `${plain(job.company)}|${plain(job.title)}|${city}`,
  };
}

function contentOf(job) {
  return [job.title, job.company, job.location, job.description]
    .map((value) => plain(value, 600))
    .join('|');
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
    readPageJob = extractFromTab,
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
    skipsCompany = async () => false,
    recordVisit = async () => null,
    readOverlayPrefs,
    trackingEnabled,
    peekHandoff,
    forgetActivity,
    notifyWorkspaceTabs,
    dwellMs = CAPTURE_DWELL_MS,
  } = deps;

  const visits = new Map();
  const checked = createCheckedTabs(extensionApi);
  /** The job each tab's latest notice is about, so its buttons never act on another one. */
  const notices = new Map();
  const noticeMarks = createNoticeMarks(extensionApi);
  /** The connection whose plan has no room for more jobs, and when to try it again. */
  let jobLimit = null;

  // Kept for the browser session: Chrome stops an idle worker long before the pause ends.
  async function readJobLimit() {
    if (!jobLimit) {
      const stored = await Promise.resolve(extensionApi.storage?.session?.get?.(JOB_LIMIT_KEY)).catch(
        () => null,
      );
      const kept = stored?.[JOB_LIMIT_KEY];
      jobLimit = isRecord(kept) ? kept : { owner: '', until: 0 };
    }
    return jobLimit;
  }

  async function pauseForJobLimit(owner) {
    jobLimit = { owner, until: Date.now() + JOB_LIMIT_PAUSE_MS };
    await Promise.resolve(
      extensionApi.storage?.session?.set?.({ [JOB_LIMIT_KEY]: jobLimit }),
    ).catch(() => {});
  }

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

  async function inFront(tab) {
    if (tab.active === false) return false;
    const window = await Promise.resolve(extensionApi.windows?.get?.(tab.windowId)).catch(() => null);
    return window?.focused !== false;
  }

  async function staysOn(tabId, pageUrl) {
    const tab = await Promise.resolve(extensionApi.tabs.get(tabId)).catch(() => null);
    return Boolean(tab && tab.url === pageUrl && (await inFront(tab)) && (await covers(tab)));
  }

  // Submit detection and the search-result badges come with the overlay.
  async function openOverlay(tabId, pageUrl) {
    if (!(await trackingEnabled([pageUrl]).catch(() => false))) {
      await Promise.resolve(
        extensionApi.scripting?.executeScript?.({
          target: { tabId, allFrames: true },
          files: ['watcher.js'],
        }),
      ).catch(() => {});
    }
    await messageOverlay(
      extensionApi,
      tabId,
      { action: 'overlay:refreshState', url: pageUrl },
      { allFrames: true, auto: true },
    );
  }

  const jobMark = (job) => shortHash([job?.title, job?.company].join('|'));

  /** The notice a button belongs to, once. */
  async function takeNotice(tabId, id, pageUrl) {
    const held = notices.get(tabId);
    if (!id || (held && held.id !== id)) return null;
    notices.delete(tabId);
    const mark = await noticeMarks.take(tabId, id);
    if (held || !mark) return held || null;
    // Chrome stopped the worker since, and only marks were kept: the page says which job it is.
    if (mark.page !== shortHash(pageUrl)) return null;
    const job = await extractFromTab(tabId, pageUrl).catch(() => null);
    return job && jobMark(job) === mark.named ? { ...mark, job, pageUrl } : null;
  }

  /** Shows a notice about `job` on the page it was read from, and nowhere else. */
  async function notify(tabId, pageUrl, text, { actions = [], ...about } = {}) {
    const tab = await Promise.resolve(extensionApi.tabs.get(tabId)).catch(() => null);
    if (tab?.url !== pageUrl) return;
    const owner = shortHash((await getSettings()).connectionToken);
    const id = uniqueId();
    notices.delete(tabId);
    if (actions.length) notices.set(tabId, { ...about, id, pageUrl, owner });
    const { job, ...rest } = about;
    await noticeMarks.set(
      tabId,
      actions.length ? { ...rest, id, owner, page: shortHash(pageUrl), named: jobMark(job) } : null,
    );
    await messageOverlay(
      extensionApi,
      tabId,
      {
        action: 'overlay:showToast',
        text,
        url: pageUrl,
        actions,
        ...(actions.length ? { notice: id } : {}),
      },
      { auto: true },
    );
  }

  /** Whether this link, or only a job by the same name, was added or undone before. */
  async function handledBefore(job) {
    const stored = (await extensionApi.storage.local.get(CAPTURE_STATE_KEY))?.[CAPTURE_STATE_KEY];
    const handled = isRecord(stored?.handled) ? stored.handled : {};
    const { link, name } = handledKeys(job);
    if (handled[link]) return 'link';
    return handled[name] ? 'name' : '';
  }

  // Automatic mode adds a job once, and never one that was in the pipeline: whoever
  // saved it, a job removed since stays out until the user saves it themselves.
  async function rememberHandled(job) {
    await withStorageKeyLock(CAPTURE_STATE_KEY, async () => {
      const stored = (await extensionApi.storage.local.get(CAPTURE_STATE_KEY))?.[CAPTURE_STATE_KEY];
      const handled = isRecord(stored?.handled) ? { ...stored.handled } : {};
      for (const key of Object.values(handledKeys(job))) handled[key] = Date.now();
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
    return apiRequest(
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
    if (!(await staysOn(tabId, pageUrl))) return 'left';
    await openOverlay(tabId, pageUrl);
    const job = await readPageJob(tabId, pageUrl).catch(() => null);
    const again = attempt < CAPTURE_ATTEMPTS;
    if (!isCertainPosting(job)) {
      if (again) schedule(tabId, pageUrl, attempt + 1);
      return 'not-a-posting';
    }
    await recordVisit(job, tabId).catch(() => {});
    const seen = {
      owner: shortHash((await getSettings()).connectionToken),
      url: shortHash(pageUrl),
      page: shortHash(canonicalizeJobUrl(job.canonicalUrl || job.url)),
      content: shortHash(contentOf(job)),
      current: true,
    };
    const last = await checked.get(tabId);
    // Under a new address, the text of the job before it: the page may still be loading.
    const unchanged = last?.content === seen.content && last.url !== seen.url;
    if (unchanged && again) {
      schedule(tabId, pageUrl, attempt + 1);
      return 'unchanged';
    }
    if (last?.owner === seen.owner && last.page === seen.page && (unchanged || last.url === seen.url)) {
      await checked.set(tabId, seen);
      return 'reviewed';
    }
    const status = await lookupStatus(job);
    // Without the server's answer it could be a duplicate, so nothing is added.
    if (status.offline || status.skipped) return 'unchecked';
    if (!(await staysOn(tabId, pageUrl))) return 'left';
    await checked.set(tabId, seen);
    if (status.application?.id) {
      await rememberHandled(job).catch(() => {});
      if (status.matchedBy === 'sameJob' && !unchanged) {
        await joinPage(job, status.application.id).catch(() => {});
      }
      await setBadge(tabId, status.status);
      await notify(tabId, pageUrl, `Already in your pipeline: ${status.known?.text || 'Saved'}.`);
      return 'known';
    }
    if (status.status !== 'untracked') return 'pending';
    if (await skipsCompany(job.company).catch(() => false)) return 'skipped';
    if (status.possibleDuplicate) {
      const { applicationId, text } = status.possibleDuplicate;
      await notify(tabId, pageUrl, `Is this a job you already have? ${text}`, {
        actions: ['joinJob', 'saveSeparate'],
        job,
        applicationId,
      });
      return 'asked';
    }
    // Opened from Linear Jobs: the page belongs to the job it was opened for.
    const opened = await Promise.resolve(peekHandoff?.(tabId, job)).catch(() => null);
    if (opened?.state === 'matched' && opened.applicationId && !unchanged) {
      await upsertFromPopup(job, 'saved', 'auto-capture', tabId);
      await notify(tabId, pageUrl, 'Already in your pipeline. This page was added to it.');
      return 'known';
    }
    const handled = await handledBefore(job);
    if (handled === 'link') return 'handled';
    if (handled || unchanged || (await getSettings()).captureMode !== 'automatic') {
      const fit = await jobFit(job).catch(() => null);
      await notify(tabId, pageUrl, `New job${matchText(fit?.score)}. Add it to your pipeline?`, {
        actions: ['addJob'],
        job,
      });
      return 'asked';
    }
    const limit = await readJobLimit();
    if (limit.owner === seen.owner && Date.now() < limit.until) return 'limited';
    let saved;
    try {
      saved = await upsertFromPopup(job, 'saved', 'auto-capture', tabId);
    } catch (error) {
      if (error?.code !== USAGE_LIMIT) throw error;
      await pauseForJobLimit(seen.owner);
      await notify(
        tabId,
        pageUrl,
        'Not added: you reached your plan’s daily job limit. Upgrade to Pro in Linear Jobs to add more.',
      );
      return 'limited';
    }
    await rememberHandled(job);
    const applicationId = saved.queued ? '' : await savedApplicationId(job);
    await notify(tabId, pageUrl, addedText(saved), {
      actions: applicationId ? ['undoCapture'] : [],
      job,
      applicationId,
    });
    return 'added';
  }

  async function savedApplicationId(job) {
    const record = await cachedStatus(job);
    return boundedText(record.applicationId || record.server?.id, 80);
  }

  function schedule(tabId, pageUrl, attempt = 1) {
    clearTimeout(visits.get(tabId)?.timer);
    const timer = setTimeout(() => {
      visits.delete(tabId);
      void review(tabId, pageUrl, attempt).catch(() => {});
    }, dwellMs);
    visits.set(tabId, { timer, pageUrl });
  }

  function dropVisit(tabId) {
    clearTimeout(visits.get(tabId)?.timer);
    visits.delete(tabId);
  }

  // Nothing on the page is read, and nothing is put in it, before the user has stayed.
  async function watchTab(tab) {
    if (!tab?.id || tab.active === false || (tab.status && tab.status !== 'complete')) return false;
    if (visits.get(tab.id)?.pageUrl === tab.url) return true;
    dropVisit(tab.id);
    if (!(await staysOn(tab.id, tab.url))) return false;
    const last = await checked.get(tab.id);
    const owner = shortHash((await getSettings()).connectionToken);
    if (last?.current && last.owner === owner && last.url === shortHash(tab.url)) return true;
    schedule(tab.id, tab.url);
    return true;
  }

  function handleTabUpdated(tabId, changeInfo, tab) {
    if (changeInfo?.status === 'loading') {
      // A reload drops what was injected, so the page is due another look.
      dropVisit(tabId);
      void checked
        .get(tabId)
        .then((last) => last && checked.set(tabId, { ...last, current: false }))
        .catch(() => {});
    }
    if (changeInfo?.status !== 'complete' && !changeInfo?.url && !changeInfo?.title) return;
    void watchTab({ ...tab, id: tabId }).catch(() => {});
  }

  function handleTabActivated(tabId) {
    void Promise.resolve(extensionApi.tabs?.get?.(tabId))
      .then(watchTab)
      .catch(() => {});
  }

  function handleWindowFocused(windowId) {
    if (!(windowId >= 0)) return;
    void Promise.resolve(extensionApi.tabs?.query?.({ active: true, windowId }))
      .then((tabs) => watchTab(tabs?.[0]))
      .catch(() => {});
  }

  function handleTabRemoved(tabId) {
    dropVisit(tabId);
    void checked.set(tabId, null).catch(() => {});
    void noticeMarks.set(tabId, null).catch(() => {});
    notices.delete(tabId);
  }

  // Ask me adds nothing without the user's Add, so a form started there only moves a job
  // that is already saved, and one sent there is offered. Detection turned on for the
  // site still adds.
  async function mayTrack(job, tab) {
    if ((await getSettings()).captureMode !== 'ask') return true;
    if (await trackingEnabled([tab?.url]).catch(() => false)) return true;
    const status = await lookupStatus(job);
    return Boolean(status.application?.id || (status.status && status.status !== 'untracked'));
  }

  async function mayRecordApplied(job, tab) {
    if (await mayTrack(job, tab)) return true;
    await notify(tab.id, tab.url, 'Application sent. Add this job to your pipeline?', {
      actions: ['addJob'],
      job,
      status: 'applied',
    });
    return false;
  }

  async function undoCapture({ job, applicationId, pageUrl }, tabId, currentUrl) {
    const record = await cachedStatus(job);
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
    if (currentUrl === pageUrl) await setBadge(tabId, 'untracked');
    await notifyWorkspaceTabs('applicationsChanged', { ids: [applicationId] }).catch(() => {});
    return { ok: true, text: 'Removed. Automatic mode will not add it again.' };
  }

  /** Links the page to the saved job it may be: the one a notice named, or the one found now. */
  async function joinSameJob(job, tabId = 0, noticedId = '') {
    const before = noticedId ? null : await lookupStatus(job);
    if (before?.offline) {
      throw new ExtensionStateError('Linear Jobs could not be reached. Try again.', 'offline', 0);
    }
    const applicationId = noticedId || before.possibleDuplicate?.applicationId;
    if (!applicationId && !before.application?.id) {
      throw new ExtensionStateError(
        'That job is no longer in your pipeline. Add this one instead.',
        'not_tracked',
        404,
      );
    }
    const joined = applicationId ? await joinPage(job, applicationId) : null;
    const after = applicationId ? await lookupStatus(job) : before;
    if (tabId) {
      await setBadge(tabId, after.status);
      await refreshJobOverlay(tabId);
    }
    if (applicationId) await notifyWorkspaceTabs('applicationsChanged', { ids: [applicationId] }).catch(() => {});
    const text = joined?.created
      ? 'The earlier job was removed, so this one was added.'
      : `Same job. ${after.known?.text || 'Saved'}.`;
    return { ok: true, status: after, text };
  }

  /** A notice's button acts on the job the notice named; the pill's own, on the page. */
  async function handleOverlayAction(action, tabId, pageUrl, noticeId = '') {
    const notice = await takeNotice(tabId, noticeId, pageUrl);
    const noticed = Boolean(notice);
    const fromPill = !noticeId && (action === 'overlay:joinJob' || action === 'overlay:saveSeparate');
    if (
      !fromPill &&
      (!noticed || notice.owner !== shortHash((await getSettings()).connectionToken))
    ) {
      throw new ExtensionStateError(STALE_NOTICE, 'stale_notice', 409);
    }
    if (action === 'overlay:undoCapture') return undoCapture(notice, tabId, pageUrl);
    const job = noticed ? notice.job : await extractFromTab(tabId, pageUrl);
    if (action === 'overlay:joinJob') {
      const { ok, text } = await joinSameJob(job, tabId, noticed ? notice.applicationId : '');
      return { ok, text };
    }
    if (action === 'overlay:addJob') {
      const saved = await upsertFromPopup(job, notice.status || 'saved', 'overlay-pill', tabId);
      return { ok: true, text: addedText(saved) };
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
    handleWindowFocused,
    handleAccessRemoved,
    mayTrack,
    mayRecordApplied,
    rememberHandled,
    handleOverlayAction,
    joinSameJob,
    setMode,
  };
}
