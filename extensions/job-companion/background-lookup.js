// What Linear Jobs already knows about the job on a page: its stage, the
// website it was first saved from, and saved jobs that may be the same one.
import { canonicalizeJobUrl } from './extract.js';
import {
  boundedText,
  catalogMatchKey,
  isRecord,
  matchFields,
  normalizeStatus,
  uniqueId,
} from './background-helpers.js';
import { createSharedRequests } from './background-page-read.js';

export const JOB_STAGE_LABELS = Object.freeze({
  untracked: 'Untracked',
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
});

const JOB_SITE_NAMES = [
  [/(^|\.)indeed\.[a-z.]+$/, 'Indeed'],
  [/(^|\.)linkedin\.com$/, 'LinkedIn'],
  [/(^|\.)glassdoor\.[a-z.]+$/, 'Glassdoor'],
  [/(^|\.)ziprecruiter\.[a-z.]+$/, 'ZipRecruiter'],
  [/(^|\.)joinhandshake\.com$/, 'Handshake'],
  [/(^|\.)monster\.[a-z.]+$/, 'Monster'],
  [/(^|\.)dice\.com$/, 'Dice'],
  [/(^|\.)builtin[a-z]*\.com$/, 'Built In'],
  [/(^|\.)wellfound\.com$/, 'Wellfound'],
  [/(^|\.)simplyhired\.[a-z.]+$/, 'SimplyHired'],
  [/(^|\.)greenhouse\.io$/, 'Greenhouse'],
  [/(^|\.)lever\.co$/, 'Lever'],
  [/(^|\.)ashbyhq\.com$/, 'Ashby'],
  [/(^|\.)(myworkdayjobs|myworkdaysite)\.com$/, 'Workday'],
  [/(^|\.)smartrecruiters\.com$/, 'SmartRecruiters'],
  [/(^|\.)workable\.com$/, 'Workable'],
  [/(^|\.)icims\.com$/, 'iCIMS'],
];

/** The website a job page belongs to, as people say it. */
export function jobSiteName(rawUrl) {
  try {
    const host = new URL(String(rawUrl || '')).hostname.toLowerCase().replace(/^www\./, '');
    return JOB_SITE_NAMES.find(([pattern]) => pattern.test(host))?.[1] || host;
  } catch {
    return '';
  }
}

function shortDay(value, now = new Date()) {
  const date = new Date(value || '');
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

function stageSummary({ status, appliedAt, savedAt }) {
  const label = JOB_STAGE_LABELS[status] || 'Saved';
  const day = status === 'applied' ? shortDay(appliedAt) : status === 'saved' ? shortDay(savedAt) : '';
  return day ? `${label} ${day}` : label;
}

/** `known` describes the saved application; `possibleDuplicate` one that may be the same job. */
export function savedJobFields(body, job) {
  const application = isRecord(body?.application) ? body.application : null;
  if (application?.id) {
    const sourceUrl = boundedText(application.sourceUrl || application.canonicalUrl, 2000);
    const site = jobSiteName(sourceUrl);
    const elsewhere = ['sameJob', 'seenOn'].includes(body.matchedBy);
    const stage = stageSummary({
      status: boundedText(application.status, 24),
      appliedAt: application.appliedAt,
      savedAt: application.createdAt,
    });
    const from =
      site && site !== jobSiteName(job?.canonicalUrl || job?.url) ? ` · first saved from ${site}` : '';
    return {
      matchedBy: boundedText(body.matchedBy, 24),
      known: { text: `${stage}${from}`, stage, site, elsewhere },
    };
  }
  const possible = isRecord(body?.possibleDuplicate) ? body.possibleDuplicate : null;
  const applicationId = boundedText(possible?.applicationId, 80);
  if (!applicationId) return {};
  const site = boundedText(possible.site, 80);
  const role = [boundedText(possible.title, 120), boundedText(possible.company, 120)]
    .filter(Boolean)
    .join(' at ');
  const where = site ? ` · from ${jobSiteName(`https://${site}`) || site}` : '';
  return {
    possibleDuplicate: {
      applicationId,
      status: boundedText(possible.status, 24),
      reason: boundedText(possible.reason, 40),
      text: `${role || 'A saved job'} · ${stageSummary(possible)}${where}`,
    },
  };
}

const READ_ONLY_POSTS = new Set([
  '/answers/suggest',
  '/applications/batch-status',
  '/applications/status',
  '/catalog/match',
  '/job-fit',
]);

/** Whether a request may change what the server answers about an application. */
export function changesApplications(path, method = 'GET') {
  return String(method).toUpperCase() !== 'GET' && !READ_ONLY_POSTS.has(path);
}

export function createStatusLookup(deps) {
  const {
    getSettings,
    apiRequest,
    isValidatedJob,
    applicationPayload,
    cachedStatus,
    cacheStatus,
    connectionIsCurrent,
    withOutboxLock,
    readOutbox,
    hasPendingWrite,
    applicationSync,
  } = deps;

  const lookups = createSharedRequests();

  /** An answer from before a write is never given to a caller that asks after it. */
  function noteApplicationWrite() {
    lookups.clear();
  }

  /** `recent` accepts an answer from moments ago, unless something was written since. */
  async function lookupStatus(job, { recent = false } = {}) {
    const cached = await cachedStatus(job);
    if (!isValidatedJob(job)) return { ...cached, skipped: true, reason: 'not-a-job-page' };
    const settings = await getSettings();
    if (!settings.connectionToken) return { ...cached, offline: true, disconnected: true };
    const query = {
      url: job.canonicalUrl,
      ats: job.ats || 'generic',
      externalJobId: job.externalId || '',
      ...(job.applyUrl ? { applyUrl: canonicalizeJobUrl(boundedText(job.applyUrl, 2000)) } : {}),
      title: boundedText(job.title, 300),
      company: boundedText(job.company, 300),
      location: boundedText(job.location, 300),
    };
    return lookups.run(
      JSON.stringify([settings.apiBase, settings.connectionToken, query]),
      () => askStatus(job, query, cached, settings),
      { recent },
    );
  }

  async function askStatus(job, query, cached, settings) {
    try {
      const body = await apiRequest('/applications/status', { method: 'POST', body: query }, settings);
      const status = normalizeStatus(body);
      return withOutboxLock(async () => {
        if (!(await connectionIsCurrent(settings))) return { status: 'untracked', offline: true };
        const serverState = await applicationSync.rememberServerApplication(job, body.application, {
          outbox: await readOutbox(),
        });
        if ((status === 'untracked' || cached?.queued === true) && (await hasPendingWrite(job))) {
          return { ...cached, offline: false, application: body.application || null };
        }
        return {
          ...(await cacheStatus(job, status, {
            offline: false,
            ...(serverState || { applicationId: '', server: null }),
            ...matchFields(cached),
          })),
          application: body.application || null,
          ...savedJobFields(body, job),
        };
      });
    } catch (error) {
      if (error?.code === 'connection_changed') return { status: 'untracked', offline: true };
      return { ...cached, offline: true, error: error?.message || String(error) };
    }
  }

  const trackedRefreshCache = new Map();
  function supportsTrackedRefresh(job) {
    try {
      const url = new URL(job.canonicalUrl);
      return (
        url.protocol === 'https:' &&
        [
          'boards.greenhouse.io',
          'job-boards.greenhouse.io',
          'jobs.lever.co',
          'jobs.ashbyhq.com',
          'jobs.smartrecruiters.com',
        ].includes(url.hostname)
      );
    } catch {
      return false;
    }
  }

  async function maybeRefreshTrackedJob(job, status, settings) {
    if (
      !settings.refreshTrackedJobs ||
      !settings.connectionToken ||
      status.offline ||
      !status.application?.id ||
      !supportsTrackedRefresh(job) ||
      !isValidatedJob(job)
    )
      return;
    const key = catalogMatchKey(job, settings);
    if (Date.now() - (trackedRefreshCache.get(key) || 0) < 10 * 60_000) return;
    if (await hasPendingWrite(job)) return;
    const refreshed = await apiRequest(
      '/applications/by-url',
      {
        method: 'PUT',
        body: applicationPayload(job, 'saved', 'tracked-page-refresh', uniqueId(), {
          refreshOnly: true,
          observedUpdatedAt: status.server?.updatedAt || '',
        }),
      },
      settings,
    );
    if (!(await connectionIsCurrent(settings))) return;
    trackedRefreshCache.set(key, Date.now());
    await withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings)) || (await hasPendingWrite(job))) return;
      const serverState = await applicationSync.rememberServerApplication(
        job,
        refreshed?.application,
        {
          outbox: await readOutbox(),
        },
      );
      if (serverState) {
        await cacheStatus(job, normalizeStatus(refreshed), {
          offline: false,
          ...matchFields(refreshed),
          ...serverState,
        });
      }
    });
    if (trackedRefreshCache.size > 40)
      trackedRefreshCache.delete(trackedRefreshCache.keys().next().value);
  }

  return { lookupStatus, noteApplicationWrite, supportsTrackedRefresh, maybeRefreshTrackedJob };
}
