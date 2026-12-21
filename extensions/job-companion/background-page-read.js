// Reads the page in a tab: the job post it shows and the frames that hold an application
// form. Also lets callers that need the same answer at the same time share one request.
import { extractJobPage, preferEmbeddedJob } from './extract.js';
import { fillFormFromVault } from './fill.js';

// Shorter than the wait between two reviews of one page, so a second look is a new read.
const SHARED_KEEP_MS = 3_000;

/**
 * Runs one request per key at a time: a caller that arrives while it runs gets the same
 * answer. `recent` also accepts an answer that arrived moments ago. After `clear`, neither a
 * finished answer nor a request that already started is given to anyone new.
 */
export function createSharedRequests(keepMs = SHARED_KEEP_MS) {
  const entries = new Map();
  function run(key, start, { recent = false } = {}) {
    const now = Date.now();
    for (const [stale, entry] of entries)
      if (entry.doneAt && now - entry.doneAt >= keepMs) entries.delete(stale);
    const known = entries.get(key);
    if (known && (recent || !known.doneAt)) return known.promise;
    const entry = { doneAt: 0, promise: null };
    entry.promise = (async () => start())().finally(() => {
      entry.doneAt = Date.now();
    });
    entries.set(key, entry);
    return entry.promise;
  }
  return { run, clear: () => entries.clear() };
}

export function createPageReader({ executeWithDeps, isValidatedJob, telemetry }) {
  const jobs = createSharedRequests();
  const forms = createSharedRequests();
  const pageKey = (tabId, url) => `${tabId} ${url || ''}`;

  async function extractFromTab(tabId, href, frameId) {
    const target = { tabId };
    if (Number.isInteger(frameId)) target.frameIds = [frameId];
    const results = await executeWithDeps({
      target,
      func: extractJobPage,
      args: [href || ''],
    });
    let job = results?.[0]?.result;
    let fromFrame = Number.isInteger(frameId) && frameId !== 0;
    if (!Number.isInteger(frameId) && job?.embeddedAtsOrigins?.length) {
      const frames = await executeWithDeps({
        target: { tabId, allFrames: true },
        func: extractJobPage,
        args: [''],
      }).catch(() => []);
      const embedded = (Array.isArray(frames) ? frames : [])
        .filter((entry) => entry?.frameId !== 0)
        .map((entry) => entry?.result);
      const preferred = preferEmbeddedJob(job, embedded);
      if (preferred && preferred !== job) fromFrame = true;
      job = preferred || job;
    }
    if (!job?.canonicalUrl) throw new Error('This page could not be read as a job post.');
    if (!isValidatedJob(job))
      throw new Error('This page does not appear to contain a specific job post.');
    void telemetry.recordExtraction(job, { tabId, frame: fromFrame });
    return job;
  }

  async function probeApplicationFrames(tabId) {
    let probes;
    try {
      probes = await executeWithDeps({
        target: { tabId, allFrames: true },
        func: fillFormFromVault,
        args: [null],
      });
    } catch {
      probes = await executeWithDeps({
        target: { tabId },
        func: fillFormFromVault,
        args: [null],
      });
    }
    return [
      ...new Set(
        (Array.isArray(probes) ? probes : [])
          .filter((result) => result?.result === true)
          .map((result) => (Number.isInteger(result.frameId) ? result.frameId : 0)),
      ),
    ];
  }

  return {
    extractFromTab,
    probeApplicationFrames,
    readPageJob: (tabId, url, options) =>
      jobs.run(pageKey(tabId, url), () => extractFromTab(tabId, url), options),
    readPageForms: (tabId, url, options) =>
      forms.run(pageKey(tabId, url), () => probeApplicationFrames(tabId), options),
  };
}
