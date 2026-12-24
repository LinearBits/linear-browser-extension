// Bulk import from an open tab: the Linear Jobs page lists the user's job
// tabs, scans one (with a catalog-match preview), and imports the picks.
// Imports are saved in chunks of 25 through the normal offline queue.
import { executeScriptWithDeps } from './page-deps.js';
import { boundedText, catalogJobIdFrom, isRecord } from './background-helpers.js';

export const IMPORT_CHUNK_SIZE = 25;
const MAX_IMPORT_JOBS = 200;
const MAX_LISTED_TABS = 20;
const MATCH_PREVIEW_LIMIT = 50;
const MATCH_CONCURRENCY = 4;
const JOB_PATH =
  /\/(?:jobs?|careers?|openings?|positions?|roles?|vacanc(?:y|ies)|opportunit(?:y|ies)|requisitions?|apply|viewjob)(?:[/?#.-]|$)/i;
// Every page on an ATS is a posting or a list of them.
const ATS_HOST =
  /(^|\.)(greenhouse\.io|lever\.co|myworkdayjobs\.com|myworkdaysite\.com|ashbyhq\.com|smartrecruiters\.com|workable\.com|icims\.com|jobvite\.com|breezy\.hr|recruitee\.com|bamboohr\.com|applytojob\.com|teamtailor\.com|personio\.(?:de|com)|pinpointhq\.com|taleo\.net)$/i;
// Boards also host feeds, messages and profiles: only their job paths count.
const BOARD_HOST =
  /(^|\.)(linkedin\.com|indeed\.[a-z.]+|glassdoor\.[a-z.]+|ziprecruiter\.[a-z.]+|wellfound\.com|dice\.com|rippling\.com|joinhandshake\.com|builtin\.com|otta\.com|welcometothejungle\.com|weworkremotely\.com|remoteok\.com|seek\.com\.au|xing\.com)$/i;
// Developer and cloud consoles have /job/ and /roles pages that are not postings.
const NON_JOB_HOST =
  /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|console\.cloud\.google\.com|cloud\.google\.com|portal\.azure\.com|console\.aws\.amazon\.com|vercel\.com|netlify\.com|circleci\.com|travis-ci\.(?:com|org)|buildkite\.com|dash\.cloudflare\.com|app\.datadoghq\.com|sentry\.io|atlassian\.net|dev\.azure\.com|herokuapp\.com|dashboard\.heroku\.com|app\.terraform\.io)$|^(?:jenkins|ci|build|airflow|argo|grafana|kibana)[.-]/i;
const JOB_ID_PARAM =
  /^(?:currentJobId|jk|vjk|gh_jid|jl|jobListingId|job_?id|lk|ashby_jid|lever-)$/i;
const LIST_PATH =
  /(?:^|\/)(?:search|search-results|results|jobs|careers|openings|positions|vacancies|job-?search|jobs-search|collections(?:\/[\w-]+)?|index\.html?|[\w-]+-jobs)\/?$/i;
const JOB_TITLE =
  /\b(?:jobs?|careers?|hiring|openings?|positions?|vacanc(?:y|ies)|apply|engineer(?:ing)?|developer|designer|manager|analyst|scientist|intern(?:ship)?|recruit(?:er|ing)?|full[- ]?time|part[- ]?time|remote)\b/i;

/** A tab worth listing for import: an ATS, a board's job page, or a job-like page with a job-like title. */
export function looksLikeJobTab(rawUrl, title = '') {
  try {
    const url = new URL(String(rawUrl || ''));
    if (!['https:', 'http:'].includes(url.protocol)) return false;
    const host = url.hostname.toLowerCase();
    if (NON_JOB_HOST.test(host)) return false;
    if (ATS_HOST.test(host)) return true;
    if (!JOB_PATH.test(url.pathname)) return false;
    return BOARD_HOST.test(host) || JOB_TITLE.test(String(title || ''));
  } catch {
    return false;
  }
}

function importKey(job, index) {
  return (
    boundedText(job?.key, 120) || boundedText(job?.canonicalUrl || job?.url, 2000) || String(index)
  );
}

export function createTabImport(deps) {
  const {
    extensionApi,
    isTrustedWorkspaceSenderUrl,
    canonicalizeJobUrl,
    extractFeedJobCards,
    extractJobPage,
    isValidatedJob,
    catalogMatch,
    batchStatusLookup,
    getSettings,
    enqueue,
    flushOutbox,
    readOutbox,
    MAX_OUTBOX_ITEMS,
  } = deps;

  async function jobTabs(excludeTabId = 0) {
    const tabs = await Promise.resolve(extensionApi.tabs?.query?.({})).catch(() => []);
    return (Array.isArray(tabs) ? tabs : []).filter(
      (tab) =>
        Number.isInteger(tab?.id) &&
        !tab.incognito &&
        tab.id !== excludeTabId &&
        !isTrustedWorkspaceSenderUrl(tab.url) &&
        looksLikeJobTab(tab.url, tab.title),
    );
  }

  // Title and host only: never the full URL or page content of other tabs.
  async function listJobTabs(excludeTabId = 0) {
    const tabs = (await jobTabs(excludeTabId)).slice(0, MAX_LISTED_TABS);
    return {
      tabs: tabs.map((tab) => ({
        id: tab.id,
        title: boundedText(tab.title, 120),
        host: new URL(tab.url).hostname.replace(/^www\./, ''),
      })),
    };
  }

  function normalizeJob(raw, index) {
    if (!isRecord(raw)) return null;
    const canonicalUrl = canonicalizeJobUrl(raw.canonicalUrl || raw.url || '');
    const title = boundedText(raw.title, 260);
    if (!canonicalUrl || !title) return null;
    return {
      key: importKey({ ...raw, canonicalUrl }, index),
      canonicalUrl,
      url: canonicalUrl,
      ats: boundedText(raw.ats || 'generic', 40) || 'generic',
      externalId: boundedText(raw.externalId, 200),
      title,
      company: boundedText(raw.company, 200),
      location: boundedText(raw.location, 160),
      ...(boundedText(raw.snippet || raw.description, 2000)
        ? { description: boundedText(raw.snippet || raw.description, 2000) }
        : {}),
      ...(catalogJobIdFrom(raw.catalogJobId)
        ? { catalogJobId: catalogJobIdFrom(raw.catalogJobId) }
        : {}),
    };
  }

  async function previewMatches(jobs) {
    const statuses = await batchStatusLookup(
      jobs.map((job) => job.canonicalUrl),
      new Map(jobs.map((job) => [canonicalizeJobUrl(job.canonicalUrl), job])),
    ).catch(() => ({}));
    const matches = new Array(jobs.length);
    let next = 0;
    async function worker() {
      while (next < Math.min(jobs.length, MATCH_PREVIEW_LIMIT)) {
        const index = next;
        next += 1;
        const job = jobs[index];
        const match = await catalogMatch(job).catch(() => ({ matched: false, confidence: 'none' }));
        const catalogJobId = match?.matched ? catalogJobIdFrom(match?.job?.id) : '';
        matches[index] = {
          key: job.key,
          matched: Boolean(match?.matched),
          confidence: boundedText(match?.confidence, 20) || 'none',
          ...(catalogJobId ? { catalogJobId } : {}),
          ...(match?.job?.status ? { postingStatus: boundedText(match.job.status, 20) } : {}),
          status: boundedText(statuses?.[job.canonicalUrl]?.status, 24) || 'untracked',
        };
      }
    }
    await Promise.all(Array.from({ length: MATCH_CONCURRENCY }, worker));
    return jobs.map(
      (job, index) =>
        matches[index] || {
          key: job.key,
          matched: false,
          confidence: 'none',
          status: boundedText(statuses?.[job.canonicalUrl]?.status, 24) || 'untracked',
        },
    );
  }

  async function scanTabJobs(tabId, excludeTabId = 0) {
    if (!(await getSettings()).connectionToken)
      throw new Error('Connect Job Companion to Linear Jobs first.');
    const tab = (await jobTabs(excludeTabId)).find((candidate) => candidate.id === Number(tabId));
    if (!tab) throw new Error('Pick one of the job tabs Job Companion listed.');
    let cards = [];
    try {
      const results = await executeScriptWithDeps(extensionApi.scripting, {
        target: { tabId: tab.id },
        func: extractFeedJobCards,
        args: [tab.url || ''],
      });
      cards = Array.isArray(results?.[0]?.result) ? results[0].result : [];
      if (!cards.length) {
        const single = await executeScriptWithDeps(extensionApi.scripting, {
          target: { tabId: tab.id },
          func: extractJobPage,
          args: [tab.url || ''],
        });
        const job = single?.[0]?.result;
        if (job && isValidatedJob(job))
          cards = [{ ...job, snippet: boundedText(job.description, 2000) }];
      }
    } catch {
      const host = new URL(tab.url).hostname;
      const error = new Error(
        `Job Companion cannot read ${host} yet. Open that tab and click the Job Companion icon once, then scan again.`,
      );
      error.code = 'host_permission_required';
      throw error;
    }
    const jobs = cards.map(normalizeJob).filter(Boolean).slice(0, MAX_IMPORT_JOBS);
    return {
      tab: { id: tab.id, host: new URL(tab.url).hostname.replace(/^www\./, '') },
      jobs,
      matches: await previewMatches(jobs),
    };
  }

  async function importJobs(items = [], { evidence = 'feed-batch' } = {}) {
    const connection = await getSettings();
    if (!connection.connectionToken) throw new Error('Connect Job Companion to Linear Jobs first.');
    const all = (Array.isArray(items) ? items : []).map(normalizeJob);
    const jobs = all.filter(Boolean).slice(0, MAX_IMPORT_JOBS);
    const skipped = all.length - all.filter(Boolean).length;
    let savedCount = 0;
    let remaining = 0;
    for (let start = 0; start < jobs.length; start += IMPORT_CHUNK_SIZE) {
      const chunk = jobs.slice(start, start + IMPORT_CHUNK_SIZE);
      const queued = (await readOutbox()).length;
      if (queued + chunk.length > MAX_OUTBOX_ITEMS) {
        remaining = jobs.length - start;
        break;
      }
      let full = false;
      for (const [offset, job] of chunk.entries()) {
        const { key: _key, catalogJobId, ...capture } = job;
        try {
          await enqueue(
            { ...capture, detection: { method: 'feed-card', confidence: 0.8 } },
            'saved',
            evidence,
            connection,
            catalogJobId ? { catalogJobId } : {},
          );
          savedCount += 1;
        } catch (error) {
          if (error?.code !== 'outbox_full') throw error;
          remaining = jobs.length - start - offset;
          full = true;
          break;
        }
      }
      await flushOutbox(false).catch(() => {});
      if (full) break;
    }
    return {
      savedCount,
      skipped,
      remaining,
      ...(remaining
        ? { error: 'The offline queue is full. Let it sync, then import the rest.' }
        : {}),
    };
  }

  // A posting has its own path or a job id in its link; a search page has neither.
  function isOneJob(rawUrl) {
    const url = new URL(rawUrl);
    if ([...url.searchParams.keys()].some((key) => JOB_ID_PARAM.test(key))) return true;
    // An employer's own page on an ATS, such as jobs.lever.co/acme, lists its openings.
    if (ATS_HOST.test(url.hostname) && url.pathname.split('/').filter(Boolean).length < 2)
      return false;
    return !LIST_PATH.test(url.pathname);
  }

  /** The job pages open in this browser, without pages that list many jobs. */
  const openJobPages = async () => (await jobTabs()).filter((tab) => isOneJob(tab.url));

  async function readTabJob(tab) {
    const results = await executeScriptWithDeps(extensionApi.scripting, {
      target: { tabId: tab.id },
      func: extractJobPage,
      args: [tab.url || ''],
    });
    const job = results?.[0]?.result;
    return job && isValidatedJob(job) ? job : null;
  }

  return { listJobTabs, scanTabJobs, importJobs, openJobPages, readTabJob };
}
