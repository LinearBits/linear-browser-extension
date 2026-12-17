import { canonicalizeJobUrl, deriveAtsIdentity } from './extract.js';
import {
  batchLookupUrls,
  boundedStringList,
  boundedText,
  bytesToBase64,
  deriveSkillBuckets,
  deterministicCoverLetter,
  escapeCsvField,
  isRecord,
  isoTimestamp,
  localAtsFallback,
  normalizeExportTimestamp,
  parseContentDispositionFilename,
  sanitizeLeadFields,
  shortHash,
  uniqueId,
  validLifecycleStatus,
  withSentUrlKeys,
} from './background-helpers.js';

export function createBackgroundFeatures(deps) {
  const {
    extensionApi,
    companionKit,
    API_PREFIX,
    API_FETCH_TIMEOUT_MS,
    NOTES_TAGS_KEY,
    CUSTOM_RULES_KEY,
    REMINDERS_KEY,
    REMINDER_ALARM_PREFIX,
    ACTIVITY_KEY,
    MAX_ACTIVITY_ENTRIES,
    ACTIVITY_TTL_MS,
    ACTIVITY_STATUSES,
    STATUS_KEY,
    OUTBOX_KEY,
    BOOTSTRAP_CACHE_KEY,
    SNAPSHOTS_KEY,
    OVERLAY_PREFS_KEY,
    MAX_SNAPSHOTS,
    APP_THEME_KEY,
    WEEKLY_GOAL_KEY,
    ExtensionStateError,
    ApiError,
    extractFeedJobCards,
    extractPersonLead,
    getSettings,
    connectionIsCurrent,
    apiRequest,
    fetchBootstrap,
    readStatusCache,
    cacheStatus,
    isValidatedJob,
    applicationPayload,
    withOutboxLock,
    readOutbox,
    writeOutbox,
    enqueue,
    flushOutbox,
    getActiveTab,
    extractFromTab,
    getAiApplyRunner,
    invalidateJobFitCache,
    withStorageKeyLock: sharedStorageKeyLock = null,
    applicationSync = null,
    dailyPlan,
  } = deps;

  const storageLocks = new Map();
  function withStorageKeyLock(storageKey, task) {
    if (sharedStorageKeyLock) return sharedStorageKeyLock(storageKey, task);
    const run = (storageLocks.get(storageKey) ?? Promise.resolve()).then(task, task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    storageLocks.set(storageKey, tail);
    return run;
  }

  function normalizeNotesStorageKey(rawKey) {
    const raw = String(rawKey || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) {
      return canonicalizeJobUrl(raw) || boundedText(raw, 2048);
    }
    return boundedText(raw, 256);
  }

  async function readNotesTags() {
    const stored = await extensionApi.storage.local.get(NOTES_TAGS_KEY);
    return isRecord(stored?.[NOTES_TAGS_KEY]) ? stored[NOTES_TAGS_KEY] : {};
  }

  async function getJobNotesTags(key) {
    if (!key) return { notes: '', tags: [] };
    const all = await readNotesTags();
    const normKey = normalizeNotesStorageKey(key);
    const entry = (normKey && all[normKey]) || all[key];
    if (!isRecord(entry)) return { notes: '', tags: [] };
    return {
      notes: boundedText(entry.notes, 5000),
      tags: boundedStringList(entry.tags, 16, 40),
    };
  }

  const PENDING_HANDOFF_KEY = 'linearJobPendingHandoffV1';
  const PENDING_HANDOFF_TTL_MS = 2 * 60_000;

  function noteTarget(key, applicationId = '') {
    const isUrl = /^https?:\/\//i.test(String(key));
    return {
      applicationId: boundedText(applicationId, 80),
      canonicalUrl: isUrl ? canonicalizeJobUrl(key) : '',
      fingerprint: isUrl ? '' : boundedText(key, 256),
    };
  }

  // Edits sync only for roles Linear Job has (or is about to have, from a
  // queued capture); notes on an untracked role stay local.
  async function syncTarget(job, explicitAppId = '') {
    const applicationId = await resolveTrackedAppId(job, explicitAppId);
    const canonicalUrl = canonicalizeJobUrl(job?.canonicalUrl || job?.url || '') || '';
    if (applicationId) return { ...job, canonicalUrl, applicationId };
    const cache = await readStatusCache();
    const record = [job?.fingerprint, canonicalUrl].map((key) => key && cache[key]).find(isRecord);
    const tracked = record && record.status && record.status !== 'untracked' && !record.failed;
    const captureQueued =
      canonicalUrl &&
      (await readOutbox()).some(
        (op) => op?.kind !== 'application-patch' && !op?.terminal && op?.payload?.canonicalUrl === canonicalUrl,
      );
    return tracked || captureQueued ? { ...job, canonicalUrl: canonicalUrl || record?.canonicalUrl || '' } : null;
  }

  async function saveLocalEdit({ storageKey, action, job, applicationId, write, patch }) {
    const settings = await getSettings();
    const { saved, operation } = await withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) {
        throw new Error(`The connection changed while ${action}. Refresh and try again.`);
      }
      const saved = await withStorageKeyLock(storageKey, write);
      const target = applicationSync ? await syncTarget(job, applicationId) : null;
      const operation = target ? await applicationSync.enqueuePatchLocked(target, patch(saved)) : null;
      return { saved, operation };
    });
    if (!operation) return saved;
    return { ...saved, ...(await applicationSync.settleAfterEnqueue(operation)) };
  }

  async function saveJobNotesTags(key, notes, tags, options = {}) {
    const storageKey = normalizeNotesStorageKey(key);
    if (!storageKey) return { ok: false };
    return saveLocalEdit({
      storageKey: NOTES_TAGS_KEY,
      action: 'saving notes',
      job: noteTarget(storageKey),
      applicationId: options?.applicationId,
      write: async () => {
        const all = await readNotesTags();
        if (key !== storageKey && Object.hasOwn(all, key)) {
          delete all[key];
        }
        all[storageKey] = {
          notes: boundedText(notes, 5000),
          tags: boundedStringList(tags, 16, 40),
          updatedAt: new Date().toISOString(),
        };
        await extensionApi.storage.local.set({ [NOTES_TAGS_KEY]: all });
        return { ok: true, notes: all[storageKey].notes, tags: all[storageKey].tags };
      },
      patch: ({ notes, tags }) => ({ notes, tags }),
    });
  }

  async function getCustomFieldRules() {
    const stored = await extensionApi.storage.local.get(CUSTOM_RULES_KEY);
    return Array.isArray(stored?.[CUSTOM_RULES_KEY]) ? stored[CUSTOM_RULES_KEY] : [];
  }

  // Local, per-browser activity log behind the popup's weekly goal and streak.
  // Entries hold a date, status, and the role's title/company; never page content or form values.
  // Entries written before a fingerprint change keep the old key; the same
  // title at the same company stands in for the job there.
  function activityMatches(entry, key, url, job) {
    if (!isRecord(entry)) return false;
    if (entry.key === key || (url && entry.key === url)) return true;
    if (/^https?:/i.test(String(entry.key || ''))) return false;
    const label = (value) => boundedText(value, 120).toLowerCase();
    return Boolean(label(job?.title) && label(job?.company)) &&
      label(entry.title) === label(job?.title) &&
      label(entry.company) === label(job?.company);
  }

  function activityUrl(job) {
    return boundedText(canonicalizeJobUrl(job?.canonicalUrl || job?.url || '') || '', 2048);
  }

  async function forgetActivity(job, status, at) {
    const key = boundedText(job?.fingerprint || job?.canonicalUrl || job?.key || '', 300);
    const url = activityUrl(job);
    if (!key || !at || !ACTIVITY_STATUSES.has(status)) return;
    return withStorageKeyLock(ACTIVITY_KEY, async () => {
      const stored = await extensionApi.storage.local.get(ACTIVITY_KEY);
      const entries = Array.isArray(stored?.[ACTIVITY_KEY]) ? stored[ACTIVITY_KEY] : [];
      const index = entries.findLastIndex(
        (entry) => activityMatches(entry, key, url, job) && entry.status === status && entry.at === at,
      );
      if (index < 0) return;
      entries.splice(index, 1);
      await extensionApi.storage.local.set({ [ACTIVITY_KEY]: entries });
    });
  }

  async function recordActivity(job, status, now = Date.now(), options = {}) {
    if (!ACTIVITY_STATUSES.has(status)) return;
    const key = boundedText(job?.fingerprint || job?.canonicalUrl || job?.key || '', 300);
    const url = activityUrl(job);
    if (!key) return;
    const writeActivity = () =>
      withStorageKeyLock(ACTIVITY_KEY, async () => {
        const stored = await extensionApi.storage.local.get(ACTIVITY_KEY);
        const entries = Array.isArray(stored?.[ACTIVITY_KEY]) ? stored[ACTIVITY_KEY] : [];
        const fresh = entries.filter(
          (entry) => isRecord(entry) && now - Date.parse(entry.at || '') <= ACTIVITY_TTL_MS,
        );
        if (fresh.some((entry) => activityMatches(entry, key, url, job) && entry.status === status)) return '';
        const at = new Date(now).toISOString();
        fresh.push({
          at,
          status,
          key,
          title: boundedText(job?.title, 120),
          company: boundedText(job?.company, 120),
        });
        await extensionApi.storage.local.set({ [ACTIVITY_KEY]: fresh.slice(-MAX_ACTIVITY_ENTRIES) });
        return at;
      });
    if (options?.alreadyLocked) return writeActivity();
    const settings = options?.settings || (await getSettings());
    return withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) return '';
      return writeActivity();
    });
  }

  async function saveCustomFieldRule(rule) {
    if (!rule?.selector || !rule?.role)
      throw new Error('Selector and role are required for custom rule.');
    const settings = await getSettings();
    return withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) {
        throw new Error('The connection changed while saving custom rule. Refresh and try again.');
      }
      return withStorageKeyLock(CUSTOM_RULES_KEY, async () => {
        const rules = await getCustomFieldRules();
        const newRule = {
          id: rule.id || uniqueId(),
          selector: boundedText(rule.selector, 160),
          role: boundedText(rule.role, 60),
          strategy: boundedText(rule.strategy || 'text', 20),
          label: boundedText(rule.label || rule.role, 80),
          host: boundedText(rule.host || '', 120),
          createdAt: new Date().toISOString(),
        };
        const filtered = rules.filter(
          (r) =>
            r.id !== newRule.id &&
            !(r.selector === newRule.selector && String(r.host || '') === newRule.host),
        );
        filtered.push(newRule);
        await extensionApi.storage.local.set({ [CUSTOM_RULES_KEY]: filtered.slice(-50) });
        return { ok: true, rule: newRule };
      });
    });
  }

  async function deleteCustomFieldRule(ruleId) {
    const settings = await getSettings();
    return withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) {
        throw new Error('The connection changed while deleting custom rule. Refresh and try again.');
      }
      return withStorageKeyLock(CUSTOM_RULES_KEY, async () => {
        const rules = await getCustomFieldRules();
        const filtered = rules.filter((r) => r.id !== ruleId);
        await extensionApi.storage.local.set({ [CUSTOM_RULES_KEY]: filtered });
        return { ok: true };
      });
    });
  }

  async function resolveTrackedAppId(job, explicitAppId = '') {
    const direct = boundedText(explicitAppId || job?.applicationId, 80);
    if (direct) return direct;
    const cache = await readStatusCache();
    const candidates = [job?.fingerprint, job?.canonicalUrl, canonicalizeJobUrl(job?.canonicalUrl || job?.url || '')].filter(Boolean);
    for (const key of candidates) {
      const entry = cache[key];
      if (isRecord(entry) && entry.applicationId) return boundedText(entry.applicationId, 80);
    }
    return '';
  }

  // Reminders saved before a fingerprint change sit under the old key: match
  // the job's URL too, so a new reminder or a clear never leaves one firing.
  function dropReminders(reminders, key, job) {
    const url = canonicalizeJobUrl(job?.canonicalUrl || job?.url || '');
    for (const [existingKey, item] of Object.entries(reminders)) {
      const sameJob =
        existingKey === key ||
        (url && canonicalizeJobUrl(isRecord(item) ? item.canonicalUrl || '' : '') === url);
      if (!sameJob) continue;
      delete reminders[existingKey];
      if (existingKey !== key) extensionApi.alarms?.clear?.(`${REMINDER_ALARM_PREFIX}${existingKey}`);
    }
  }

  async function setFollowUpReminder(job, targetDate, options = {}) {
    const targetMs = Date.parse(targetDate);
    if (!Number.isFinite(targetMs) || targetMs <= Date.now()) {
      throw new Error('Please select a future reminder date.');
    }
    const key = job.fingerprint || shortHash(job.canonicalUrl || job.url);
    const isoTarget = new Date(targetMs).toISOString();
    const patch = { nextFollowUpAt: isoTarget };
    if (typeof options?.nextAction === 'string' && options.nextAction.trim()) {
      patch.nextAction = boundedText(options.nextAction, 240);
    }
    return saveLocalEdit({
      storageKey: REMINDERS_KEY,
      action: 'saving reminder',
      job,
      applicationId: options?.applicationId,
      write: async () => {
        const stored = await extensionApi.storage.local.get(REMINDERS_KEY);
        const reminders = isRecord(stored?.[REMINDERS_KEY]) ? stored[REMINDERS_KEY] : {};
        dropReminders(reminders, key, job);
        reminders[key] = {
          fingerprint: key,
          title: boundedText(job.title, 160),
          company: boundedText(job.company, 160),
          canonicalUrl: job.canonicalUrl || job.url,
          targetDate: isoTarget,
          createdAt: new Date().toISOString(),
        };
        await extensionApi.storage.local.set({ [REMINDERS_KEY]: reminders });
        if (extensionApi.alarms?.create) {
          extensionApi.alarms.create(`${REMINDER_ALARM_PREFIX}${key}`, { when: targetMs });
        }
        return { ok: true, reminder: reminders[key] };
      },
      patch: () => patch,
    });
  }

  async function clearFollowUpReminder(job, options = {}) {
    const key = job.fingerprint || shortHash(job.canonicalUrl || job.url);
    return saveLocalEdit({
      storageKey: REMINDERS_KEY,
      action: 'clearing reminder',
      job,
      applicationId: options?.applicationId,
      write: async () => {
        const stored = await extensionApi.storage.local.get(REMINDERS_KEY);
        const reminders = isRecord(stored?.[REMINDERS_KEY]) ? stored[REMINDERS_KEY] : {};
        dropReminders(reminders, key, job);
        await extensionApi.storage.local.set({ [REMINDERS_KEY]: reminders });
        if (extensionApi.alarms?.clear) {
          extensionApi.alarms.clear(`${REMINDER_ALARM_PREFIX}${key}`);
        }
        return { ok: true };
      },
      patch: () => ({ nextFollowUpAt: null }),
    });
  }

  const normDuplicateText = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  function looselyEqual(left, right) {
    return Boolean(left && right && (left === right || left.includes(right) || right.includes(left)));
  }

  function findDuplicate(entries, targetTitle, targetCompany, targetUrl) {
    for (const entry of entries) {
      const entryUrl = canonicalizeJobUrl(entry.canonicalUrl || '');
      if (entryUrl && entryUrl === targetUrl) continue;
      if (
        looselyEqual(normDuplicateText(entry.company), targetCompany) &&
        looselyEqual(normDuplicateText(entry.title), targetTitle)
      ) {
        return {
          duplicate: true,
          existingJob: {
            title: entry.title,
            company: entry.company,
            status: entry.status,
            canonicalUrl: entry.canonicalUrl,
            updatedAt: entry.updatedAt,
          },
        };
      }
    }
    return null;
  }

  function serverApplicationEntry(item) {
    if (!isRecord(item)) return null;
    return {
      title: item.jobTitle || item.job?.title || item.title || '',
      company: item.jobCompany || item.job?.company || item.company || '',
      status: item.status || 'saved',
      canonicalUrl: item.canonicalUrl || item.sourceUrl || item.job?.applyUrl || '',
      updatedAt: item.updatedAt || '',
      ...(item.id ? { applicationId: String(item.id) } : {}),
    };
  }

  // The server's tracker is the source of truth; null when it cannot be asked.
  async function searchServerApplications(query, limit = 25) {
    const settings = await getSettings();
    if (!settings.connectionToken || !String(query || '').trim()) return null;
    try {
      const params = new URLSearchParams({ q: String(query).slice(0, 120), limit: String(limit) });
      const body = await apiRequest(`/applications?${params}`, {}, settings);
      const items = Array.isArray(body?.items) ? body.items : Array.isArray(body?.applications) ? body.applications : null;
      return items ? items.map(serverApplicationEntry).filter(Boolean) : null;
    } catch {
      return null;
    }
  }

  async function checkDuplicateJob(candidate) {
    if (!candidate?.title || !candidate?.company) return { duplicate: false };
    const targetTitle = normDuplicateText(candidate.title);
    const targetCompany = normDuplicateText(candidate.company);
    const targetUrl = canonicalizeJobUrl(candidate.canonicalUrl || candidate.url || '');
    if (!targetTitle || !targetCompany) return { duplicate: false };

    const server = await searchServerApplications(candidate.title);
    if (server) {
      return { ...(findDuplicate(server, targetTitle, targetCompany, targetUrl) || { duplicate: false }), source: 'server' };
    }
    const cache = await readStatusCache();
    const local = Object.values(cache).filter(isRecord);
    return { ...(findDuplicate(local, targetTitle, targetCompany, targetUrl) || { duplicate: false }), source: 'local' };
  }

  async function getOutboxDetails() {
    const outbox = await readOutbox();
    return outbox.map((op) => ({
      id: op.id,
      kind: op.kind,
      clientEventId: op.payload?.clientEventId,
      url: op.payload?.canonicalUrl || op.payload?.url,
      title: op.payload?.title,
      company: op.payload?.company,
      status: op.payload?.status || op.payload?.patch?.status,
      ...(op.kind === 'application-patch' ? { fields: Object.keys(op.payload?.patch || {}) } : {}),
      attempts: op.attempts || 0,
      nextAttemptAt: op.nextAttemptAt ? new Date(op.nextAttemptAt).toISOString() : null,
      lastError: op.lastError || null,
      createdAt: isoTimestamp(op.createdAt),
      terminal: Boolean(op.terminal),
    }));
  }

  async function deleteOutboxItem(id) {
    if (!id) return { ok: false };
    return withOutboxLock(async () => {
      const outbox = await readOutbox();
      const next = outbox.filter((op) => op.id !== id);
      await writeOutbox(next);
      return { ok: true, remaining: next.length };
    });
  }

  async function retryOutboxItem(id) {
    if (!id) return { ok: false };
    return withOutboxLock(async () => {
      const outbox = await readOutbox();
      const item = outbox.find((op) => op.id === id);
      if (!item) return { ok: false, error: 'Item not found in outbox.' };
      item.attempts = 0;
      item.nextAttemptAt = 0;
      item.terminal = false;
      item.paused = false;
      delete item.lastError;
      await writeOutbox(outbox);
      flushOutbox(true).catch(() => {});
      return { ok: true };
    });
  }

  // Omnibox: the server's tracker when connected, this browser's copy offline.
  async function listApplicationsForSearch(query = '') {
    const server = await searchServerApplications(query, 6);
    if (server) {
      return {
        server: true,
        items: server
          .filter((entry) => entry.canonicalUrl)
          .map((entry) => ({
            title: entry.title,
            company: entry.company,
            location: '',
            status: entry.status,
            url: canonicalizeJobUrl(entry.canonicalUrl) || entry.canonicalUrl,
          })),
      };
    }
    return { server: false, items: await listLocalApplications() };
  }

  async function listLocalApplications() {
    const stored = await extensionApi.storage.local.get([STATUS_KEY, 'linearJobRecentJobsV1']);
    const cache = isRecord(stored?.[STATUS_KEY]) ? stored[STATUS_KEY] : {};
    const recent = Array.isArray(stored?.linearJobRecentJobsV1) ? stored.linearJobRecentJobsV1 : [];
    const entriesMap = new Map();

    for (const item of recent) {
      const rawUrl = item?.canonicalUrl || item?.url;
      if (!rawUrl) continue;
      const url = canonicalizeJobUrl(rawUrl) || String(rawUrl);
      entriesMap.set(url, {
        title: item.title || '',
        company: item.company || '',
        location: item.location || '',
        status: item.status && item.status !== 'untracked' ? item.status : 'saved',
        url,
      });
    }

    for (const [, entry] of Object.entries(cache)) {
      if (!isRecord(entry) || !entry.canonicalUrl) continue;
      const url = canonicalizeJobUrl(entry.canonicalUrl) || String(entry.canonicalUrl);
      const existing = entriesMap.get(url) || {};
      entriesMap.set(url, {
        title: entry.title || existing.title || '',
        company: entry.company || existing.company || '',
        location: entry.location || existing.location || '',
        status: entry.status || existing.status || 'saved',
        url,
      });
    }

    return Array.from(entriesMap.values());
  }

  async function exportApplicationData() {
    const stored = await extensionApi.storage.local.get([
      STATUS_KEY,
      OUTBOX_KEY,
      NOTES_TAGS_KEY,
      'linearJobRecentJobsV1',
    ]);
    const cache = isRecord(stored[STATUS_KEY]) ? stored[STATUS_KEY] : {};
    const outbox = Array.isArray(stored[OUTBOX_KEY]) ? stored[OUTBOX_KEY] : [];
    const notesTags = isRecord(stored[NOTES_TAGS_KEY]) ? stored[NOTES_TAGS_KEY] : {};
    const recent = Array.isArray(stored.linearJobRecentJobsV1) ? stored.linearJobRecentJobsV1 : [];
    const entriesMap = new Map();

    for (const item of recent) {
      const rawUrl = item?.canonicalUrl || item?.url;
      if (!rawUrl) continue;
      const url = canonicalizeJobUrl(rawUrl) || String(rawUrl);
      entriesMap.set(url, {
        title: item.title || '',
        company: item.company || '',
        location: item.location || '',
        status: item.status && item.status !== 'untracked' ? item.status : 'saved',
        url,
        fingerprint: item.fingerprint || '',
        updatedAt:
          normalizeExportTimestamp(item.savedAt ?? item.visitedAt) || new Date().toISOString(),
      });
    }

    for (const op of outbox) {
      const payload = isRecord(op?.payload) ? op.payload : {};
      const rawUrl = payload.canonicalUrl || payload.url;
      if (!rawUrl) continue;
      const url = canonicalizeJobUrl(rawUrl) || String(rawUrl);
      const existing = entriesMap.get(url) || {};
      entriesMap.set(url, {
        title: payload.title || existing.title || '',
        company: payload.company || existing.company || '',
        location: payload.location || existing.location || '',
        status: payload.status || payload.patch?.status || existing.status || 'saved',
        url,
        fingerprint: payload.detection?.fingerprint || payload.fingerprint || existing.fingerprint || '',
        updatedAt:
          normalizeExportTimestamp(op.updatedAt ?? op.createdAt) ||
          existing.updatedAt ||
          new Date().toISOString(),
      });
    }

    for (const [, entry] of Object.entries(cache)) {
      if (!isRecord(entry) || !entry.canonicalUrl) continue;
      const url = canonicalizeJobUrl(entry.canonicalUrl) || String(entry.canonicalUrl);
      const existing = entriesMap.get(url) || {};
      entriesMap.set(url, {
        title: entry.title || existing.title || '',
        company: entry.company || existing.company || '',
        location: entry.location || existing.location || '',
        status: entry.status || existing.status || 'saved',
        url,
        fingerprint: entry.fingerprint || existing.fingerprint || '',
        updatedAt:
          normalizeExportTimestamp(entry.updatedAt) || existing.updatedAt || new Date().toISOString(),
      });
    }

    const result = [];
    for (const [url, item] of entriesMap.entries()) {
      const meta =
        notesTags[url] ||
        (item.fingerprint && notesTags[item.fingerprint]) ||
        notesTags[shortHash(url)] ||
        {};
      const { fingerprint: _fingerprint, ...exportItem } = item;
      result.push({
        ...exportItem,
        notes: meta.notes || '',
        tags: Array.isArray(meta.tags) ? meta.tags.join(', ') : '',
      });
    }
    const csvColumns = [
      'title',
      'company',
      'location',
      'status',
      'url',
      'updatedAt',
      'tags',
      'notes',
    ];
    const csvRows = [
      csvColumns.join(','),
      ...result.map((row) => csvColumns.map((col) => escapeCsvField(row[col])).join(',')),
    ];
    return {
      applications: result,
      count: result.length,
      csv: csvRows.join('\r\n'),
      json: JSON.stringify(result, null, 2),
    };
  }

  // Saved answers from /bootstrap never touch disk: session storage (cleared
  // when the browser closes) or, without it, this worker's memory.
  const SAVED_ANSWERS_SESSION_KEY = 'linearJobSavedAnswersV1';
  let savedAnswersMemory = null;

  function sessionStorageArea() {
    return extensionApi.storage?.session?.get ? extensionApi.storage.session : null;
  }

  async function writeSavedAnswers(answers) {
    const session = sessionStorageArea();
    if (session) await session.set({ [SAVED_ANSWERS_SESSION_KEY]: answers });
    else savedAnswersMemory = answers;
  }

  async function readSavedAnswers() {
    const session = sessionStorageArea();
    if (!session) return savedAnswersMemory;
    const stored = await session.get(SAVED_ANSWERS_SESSION_KEY).catch(() => null);
    return Array.isArray(stored?.[SAVED_ANSWERS_SESSION_KEY])
      ? stored[SAVED_ANSWERS_SESSION_KEY]
      : null;
  }

  async function clearVaultSessionCache() {
    savedAnswersMemory = null;
    const session = sessionStorageArea();
    if (session?.remove) await session.remove(SAVED_ANSWERS_SESSION_KEY).catch(() => {});
  }

  async function readBootstrapCache() {
    if (!(await getSettings()).connectionToken) return null;
    const stored = await extensionApi.storage.local.get(BOOTSTRAP_CACHE_KEY);
    if (!isRecord(stored?.[BOOTSTRAP_CACHE_KEY])) return null;
    const { answers: _legacyDiskCopy, ...summary } = stored[BOOTSTRAP_CACHE_KEY];
    return { ...summary, answers: (await readSavedAnswers()) || [] };
  }

  // Answers are refetched when this session has none (a new browser session,
  // or a worker without session storage that restarted).
  async function savedAnswersForLookup() {
    const answers = await readSavedAnswers();
    if (answers) return answers;
    try {
      await getCompanionBootstrap({ refresh: true });
    } catch {
      return [];
    }
    return (await readSavedAnswers()) || [];
  }

  async function cacheBootstrapSummary(body) {
    if (!isRecord(body)) return null;
    const profile = isRecord(body.profile) ? body.profile : {};
    const rawSummary = isRecord(body.profileSummary) ? body.profileSummary : {};
    const prefs = isRecord(body.preferences) ? body.preferences : {};
    const rawSkillsSource =
      Array.isArray(profile.skills) && profile.skills.length
        ? profile.skills
        : Array.isArray(rawSummary.skills) && rawSummary.skills.length
          ? rawSummary.skills
          : typeof profile.skills === 'string'
            ? profile.skills.split(/[,;\n]+/)
            : [];
    const skills = boundedStringList(rawSkillsSource, 60, 60);
    const resolvedRequiresSponsorship =
      typeof profile.requiresSponsorship === 'boolean'
        ? profile.requiresSponsorship
        : typeof profile.needsSponsorship === 'boolean'
          ? profile.needsSponsorship
          : typeof rawSummary.requiresSponsorship === 'boolean'
            ? rawSummary.requiresSponsorship
            : typeof prefs.requiresSponsorship === 'boolean'
              ? prefs.requiresSponsorship
              : null;
    const inboxSummary = isRecord(body.inboxSummary) ? body.inboxSummary : {};
    const summary = {
      updatedAt: new Date().toISOString(),
      activeResumeId: boundedText(body.activeResumeId, 80),
      activeResumeVariantId: boundedText(body.activeResumeVariantId, 80),
      applyInboxAddress: boundedText(
        body.applyInboxAddress || inboxSummary.address || profile.applyInboxAddress,
        180,
      ),
      unreadMailCount: Math.max(0, Number(body.unreadMailCount ?? inboxSummary.unreadCount ?? 0)),
      applicationCounts: isRecord(body.applicationCounts)
        ? body.applicationCounts
        : isRecord(body.pipelineCounts)
          ? body.pipelineCounts
          : {},
      preferences: prefs,
      weeklyGoal:
        Number.isFinite(Number(body.weeklyGoal)) && Number(body.weeklyGoal) >= 1 && Number(body.weeklyGoal) <= 200
          ? Math.round(Number(body.weeklyGoal))
          : Number.isFinite(Number(prefs.weeklyGoal)) && Number(prefs.weeklyGoal) >= 1 && Number(prefs.weeklyGoal) <= 200
            ? Math.round(Number(prefs.weeklyGoal))
            : null,
      followUpsDueCount:
        typeof body.followUpsDueCount === 'number' && Number.isFinite(body.followUpsDueCount)
          ? Math.max(0, Math.round(body.followUpsDueCount))
          : null,
      dailyPlanSummary: isRecord(body.dailyPlanSummary) ? body.dailyPlanSummary : null,
      searchRoles: Array.isArray(body.searchRoles)
        ? body.searchRoles.slice(0, 12).map((role) => ({
            id: boundedText(role?.id, 80),
            name: boundedText(role?.name, 80),
            query: boundedText(role?.query, 160),
            employmentType: boundedText(role?.employmentType, 40),
          }))
        : [],
      profileSummary: {
        fullName: boundedText(profile.fullName || rawSummary.fullName, 140),
        email: boundedText(profile.email || rawSummary.email, 160),
        location: boundedText(profile.location || profile.city || rawSummary.location, 140),
        currentTitle: boundedText(
          profile.currentTitle || profile.headline || rawSummary.headline,
          160,
        ),
        workAuthorization: boundedText(profile.workAuthorization, 120),
        requiresSponsorship: resolvedRequiresSponsorship,
        skills,
      },
      ...(Array.isArray(body.scopes) ? { scopes: boundedStringList(body.scopes, 20, 60) } : {}),
      ...(Array.isArray(body.capabilities)
        ? { serverCapabilities: boundedStringList(body.capabilities, 40, 60) }
        : {}),
      ...(isRecord(body.connection)
        ? {
            connection: {
              id: boundedText(body.connection.id, 80),
              name: boundedText(body.connection.name, 80),
              createdAt: boundedText(body.connection.createdAt, 40),
              expiresAt: boundedText(body.connection.expiresAt, 40),
              rotateAfter: boundedText(body.connection.rotateAfter, 40),
            },
          }
        : {}),
      ...(boundedText(body.accountEmail, 160) ? { accountEmail: boundedText(body.accountEmail, 160) } : {}),
      ...(/^[0-9a-f]{32}$/.test(String(body.accountFingerprint || ''))
        ? { accountFingerprint: String(body.accountFingerprint) }
        : {}),
      ...(boundedText(body.minExtensionVersion, 32) ? { minExtensionVersion: boundedText(body.minExtensionVersion, 32) } : {}),
    };
    const answers = Array.isArray(body.answers)
      ? body.answers.slice(0, 80).map((item) => ({
          id: boundedText(item?.id, 80),
          question: boundedText(item?.question, 2000),
          answer: boundedText(item?.answer, 2500),
          category: boundedText(item?.category, 60),
        }))
      : [];
    await extensionApi.storage.local.set({
      [BOOTSTRAP_CACHE_KEY]: summary,
      ...(summary.weeklyGoal ? { [WEEKLY_GOAL_KEY]: summary.weeklyGoal } : {}),
    });
    await writeSavedAnswers(answers);
    return { ...summary, answers };
  }

  async function getCompanionBootstrap({ refresh = false } = {}) {
    const settings = await getSettings();
    if (!settings.connectionToken) return { connected: false };
    if (!refresh) {
      const cached = await readBootstrapCache();
      if (!(await connectionIsCurrent(settings))) {
        throw new Error('The connection changed while loading the profile. Refresh and try again.');
      }
      if (cached && Date.now() - Date.parse(cached.updatedAt || '') < 60_000) {
        return { connected: true, ...cached };
      }
    }
    try {
      const live = await fetchBootstrap(settings);
      const summary = await withOutboxLock(async () => {
        if (!(await connectionIsCurrent(settings))) {
          throw new Error('The connection changed while loading the profile. Refresh and try again.');
        }
        return cacheBootstrapSummary(live);
      });
      return { connected: true, ...(summary || {}) };
    } catch (error) {
      if (!(await connectionIsCurrent(settings))) throw error;
      const cached = await readBootstrapCache();
      if (cached) return { connected: true, offline: true, ...cached, error: error?.message || '' };
      throw error;
    }
  }

  async function listResumes() {
    const data = await apiRequest('/resumes');
    const items = Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.resumes)
        ? data.resumes
        : [];
    const activeResumeId = boundedText(data?.activeResumeId, 80);
    const activeResumeVariantId = boundedText(data?.activeResumeVariantId, 80);
    return { items, activeResumeId, activeResumeVariantId };
  }

  async function recommendResumesForJob(job = {}) {
    if (!isRecord(job))
      return { recommendedResumeId: '', recommendedRoleName: '', recommendations: [] };
    const skills = Array.isArray(job?.insights?.skills)
      ? job.insights.skills
          .slice(0, 25)
          .map((s) => boundedText(s, 60))
          .filter(Boolean)
      : [];
    const data = await apiRequest('/resumes/recommend', {
      method: 'POST',
      body: {
        title: boundedText(job.title, 300),
        company: boundedText(job.company, 300),
        description: boundedText(job.description, 15000),
        ...(skills.length ? { skills } : {}),
      },
    });
    return {
      recommendedResumeId: boundedText(data?.recommendedResumeId, 80),
      recommendedRoleName: boundedText(data?.recommendedRoleName, 80),
      recommendations: Array.isArray(data?.recommendations) ? data.recommendations : [],
    };
  }

  async function importAndAiApply(job, options = {}) {
    if (!isValidatedJob(job)) {
      throw new ExtensionStateError(
        'This page does not appear to contain a specific job post.',
        'not_a_job',
        400,
      );
    }
    const settings = await getSettings();
    const clientEventId = uniqueId();
    const payload = applicationPayload(job, 'saved', 'popup-ai-apply', clientEventId, options);
    const data = await apiRequest(
      '/ai-apply/import-and-queue',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': clientEventId },
        body: options.confirmNotSubmitted === true ? { ...payload, confirmNotSubmitted: true } : payload,
      },
      settings,
    );
    const savedStatus = validLifecycleStatus(data?.status || data?.application?.status) || 'saved';
    await withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) return;
      await cacheStatus(
        {
          canonicalUrl: payload.canonicalUrl,
          fingerprint: payload.detection?.fingerprint,
          title: payload.title,
          company: payload.company,
          location: payload.location,
        },
        savedStatus,
        {
          queued: false,
          applicationId: boundedText(data?.application?.id, 80),
          ...(typeof data?.matchScore === 'number' ? { matchScore: data.matchScore } : {}),
          ...(data?.matchVerdict ? { matchVerdict: boundedText(data.matchVerdict, 60) } : {}),
        },
      ).catch(() => {});
      await recordActivity(
        {
          fingerprint: payload.detection?.fingerprint,
          canonicalUrl: payload.canonicalUrl,
          title: payload.title,
          company: payload.company,
        },
        'saved',
        Date.now(),
        { alreadyLocked: true },
      ).catch(() => {});
    }).catch(() => {});
    const runner = getAiApplyRunner();
    const runnerState = await runner.getState({ refresh: true }).catch(() => null);
    let runnerStarted = false;
    if (data?.queued && runnerState?.enabled) {
      runnerStarted = Boolean(await runner.runNow({ mayEnable: false }).catch(() => null));
    }
    return {
      ...data,
      status: {
        status: savedStatus,
        queued: false,
        applicationId: boundedText(data?.application?.id, 80),
        ...(typeof data?.matchScore === 'number' ? { matchScore: data.matchScore } : {}),
        ...(data?.matchVerdict ? { matchVerdict: boundedText(data.matchVerdict, 60) } : {}),
      },
      runnerEnabled: Boolean(runnerState?.enabled),
      runnerStarted,
    };
  }

  async function setActiveResume(resumeId, variantId = '') {
    const raw = boundedText(resumeId, 170);
    if (!raw) throw new Error('Select a résumé variant first.');
    const [parsedResumeId, parsedVariantId] = raw.includes('::')
      ? raw.split('::', 2)
      : [raw, variantId];
    const id = boundedText(parsedResumeId, 80);
    const vId = boundedText(parsedVariantId || variantId, 80);
    const settings = await getSettings();
    const data = await apiRequest(
      '/resumes/active',
      {
        method: 'PUT',
        body: { resumeId: id, ...(vId ? { variantId: vId } : {}) },
      },
      settings,
    );
    await withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) {
        throw new Error('The connection changed while selecting the résumé. Refresh and try again.');
      }
      invalidateJobFitCache();
      const cached = await readBootstrapCache();
      if (cached) {
        const { answers: _sessionOnly, ...summary } = cached;
        await extensionApi.storage.local.set({
          [BOOTSTRAP_CACHE_KEY]: {
            ...summary,
            activeResumeId: id,
            activeResumeVariantId: vId,
            updatedAt: new Date().toISOString(),
          },
        });
      }
    });
    return {
      activeResumeId: boundedText(data?.activeResumeId || id, 80),
      activeResumeVariantId: boundedText(data?.activeResumeVariantId || vId, 80),
      resume: data?.resume || null,
    };
  }

  async function downloadResumeFile(resumeId, format = '') {
    const raw = boundedText(resumeId, 170);
    if (!raw) throw new Error('Select a résumé variant to download.');
    const [parsedResumeId, parsedVariantId] = raw.includes('::') ? raw.split('::', 2) : [raw, ''];
    const id = boundedText(parsedResumeId, 80);
    const variantId = boundedText(parsedVariantId, 80);
    const settings = await getSettings();
    if (!settings.connectionToken)
      throw new Error('Connect Linear Job first to download your résumé.');
    const params = new URLSearchParams();
    if (format) params.set('format', String(format));
    if (variantId) params.set('variantId', variantId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const response = await fetch(
      `${settings.apiBase}${API_PREFIX}/resumes/${encodeURIComponent(id)}/file${qs}`,
      {
        method: 'GET',
        credentials: 'omit',
        headers: { Authorization: `Bearer ${settings.connectionToken}` },
        signal: AbortSignal.timeout(API_FETCH_TIMEOUT_MS),
      },
    );
    if (!response.ok) {
      throw new ApiError(`Could not download résumé (HTTP ${response.status}).`, response.status);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!(await connectionIsCurrent(settings))) {
      throw new Error('The connection changed while downloading the résumé. Refresh and try again.');
    }
    const mimeType = boundedText(response.headers.get('content-type'), 120) || 'application/pdf';
    const filename = parseContentDispositionFilename(
      response.headers.get('content-disposition'),
      mimeType.includes('word') ? 'Resume.docx' : 'Resume.pdf',
    );
    return {
      filename,
      mimeType,
      size: bytes.byteLength,
      base64: bytesToBase64(bytes),
    };
  }

  async function scoreAtsForJob(payload = {}) {
    const job = isRecord(payload.job) ? payload.job : {};
    const description = boundedText(payload.jobDescription || job.description, 20000);
    const title = boundedText(payload.jobTitle || job.title, 240);
    const company = boundedText(payload.company || job.company, 200);
    const settings = await getSettings();
    if (settings.connectionToken && description.length >= 20) {
      try {
        const rawResume = boundedText(payload.resumeId, 170);
        const [resumeIdPart, variantIdPart] = rawResume.includes('::')
          ? rawResume.split('::', 2)
          : [rawResume, boundedText(payload.variantId, 80)];
        const res = await apiRequest(
          '/ats-score',
          {
            method: 'POST',
            body: {
              jobTitle: title,
              company,
              jobDescription: description,
              ...(resumeIdPart ? { resumeId: resumeIdPart } : {}),
              ...(variantIdPart ? { variantId: variantIdPart } : {}),
            },
          },
          settings,
        );
        const m = isRecord(res?.match) ? res.match : isRecord(res) ? res : {};
        return {
          ...m,
          overallScore: Number(m.overallScore ?? m.score ?? 0),
          verdict: m.verdict || '',
          matchedKeywords: Array.isArray(m.matchedKeywords)
            ? m.matchedKeywords
            : Array.isArray(m.matchedSkills)
              ? m.matchedSkills
              : [],
          missingKeywords: Array.isArray(m.missingKeywords)
            ? m.missingKeywords
            : Array.isArray(m.missingSkills)
              ? m.missingSkills
              : [],
          suggestions: Array.isArray(m.suggestions)
            ? m.suggestions
            : Array.isArray(m.recommendations)
              ? m.recommendations
              : [],
          source: res?.source || 'server',
        };
      } catch (error) {
        if (error?.code === 'connection_changed') throw error;
        // Fall back to deterministic skill overlap.
      }
    }
    const cached = await readBootstrapCache();
    return localAtsFallback(job, cached);
  }

  async function listCoverLetters() {
    const res = await apiRequest('/cover-letters');
    const items = Array.isArray(res?.items)
      ? res.items
      : Array.isArray(res?.coverLetters)
        ? res.coverLetters
        : [];
    return { items };
  }

  async function generateCoverLetterForJob(payload = {}) {
    const job = isRecord(payload.job) ? payload.job : {};
    const title = boundedText(payload.jobTitle || job.title, 240);
    const company = boundedText(payload.company || job.company, 200);
    const description = boundedText(payload.jobDescription || job.description, 20000);
    const tone = boundedText(payload.tone || 'confident', 40);
    const settings = await getSettings();
    if (settings.connectionToken && (description || title)) {
      try {
        const rawResume = boundedText(payload.resumeId, 170);
        const [resumeIdPart, variantIdPart] = rawResume.includes('::')
          ? rawResume.split('::', 2)
          : [rawResume, boundedText(payload.variantId, 80)];
        const res = await apiRequest(
          '/cover-letters/generate',
          {
            method: 'POST',
            body: {
              jobTitle: title,
              company,
              jobDescription: description,
              tone,
              save: payload.saveToVault !== false,
              ...(resumeIdPart ? { resumeId: resumeIdPart } : {}),
              ...(variantIdPart ? { variantId: variantIdPart } : {}),
            },
          },
          settings,
        );
        const resolvedContent =
          res?.content ||
          res?.body ||
          res?.letter?.content ||
          res?.coverLetter?.body ||
          res?.coverLetter?.content ||
          '';
        if (resolvedContent) {
          return {
            content: resolvedContent,
            letter: res?.letter || res?.coverLetter || null,
            source: res?.source || 'server',
          };
        }
      } catch {
        // Fall back to deterministic vault template.
      }
    }
    return {
      content: deterministicCoverLetter({ ...job, title, company }, tone),
      letter: null,
      source: 'template-fallback',
    };
  }

  const suggestCache = new Map();
  const SUGGEST_CACHE_TTL_MS = 10 * 60_000;
  const SUGGEST_CACHE_MAX = 64;

  function suggestCacheKey(settings, payload, question) {
    const job = isRecord(payload.job) ? payload.job : {};
    const tokenKey = String(settings?.connectionToken || '').slice(-12);
    const jobKey = canonicalizeJobUrl(job.canonicalUrl || job.url || '') || boundedText(payload.company || job.company, 80);
    const qKey = String(question || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const optsKey = Array.isArray(payload.options) ? payload.options.slice(0, 12).join('|') : '';
    return `${tokenKey}::${jobKey}::${boundedText(payload.type, 24)}::${qKey}::${optsKey}`;
  }

  async function suggestFieldAnswer(payload = {}) {
    const unfinishedTemplateField = /\[\[|\]\]|\{\{|\}\}/;
    const question = boundedText(payload.question, 2000);
    if (!question) throw new Error('Enter or focus a screening question first.');
    const requiresPersonalResponse =
      /\b(?:do not|don t|dont|never) use (?:ai|artificial intelligence|chatgpt)\b|\b(?:answer|respond|write).{0,60}\bwithout (?:using )?(?:ai|artificial intelligence|chatgpt)\b|\bif you (?:re|are) (?:an? )?(?:ai tool|ai assistant|language model)\b|\bcompleted by a person\b|\bcompleting this application myself\b/.test(
        String(payload.question || '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim(),
      );
    const job = isRecord(payload.job) ? payload.job : {};
    const settings = await getSettings();
    const cacheKey = suggestCacheKey(settings, payload, question);
    const cachedHit = suggestCache.get(cacheKey);
    if (cachedHit && Date.now() - cachedHit.storedAt < SUGGEST_CACHE_TTL_MS && !requiresPersonalResponse) {
      if (await connectionIsCurrent(settings)) {
        return { ...cachedHit.value, cached: true };
      }
      suggestCache.delete(cacheKey);
    }
    if (settings.connectionToken && !requiresPersonalResponse) {
      try {
        const res = await apiRequest(
          '/answers/suggest',
          {
            method: 'POST',
            body: {
              question,
              type: boundedText(payload.type, 30),
              options: Array.isArray(payload.options)
                ? payload.options.slice(0, 30).map((o) => boundedText(o, 160)).filter(Boolean)
                : undefined,
              jobTitle: boundedText(payload.jobTitle || job.title, 240),
              company: boundedText(payload.company || job.company, 200),
              jobDescription: boundedText(payload.jobDescription || job.description, 12000),
            },
          },
          settings,
        );
        if (res && Object.hasOwn(res, 'answer')) {
          const answer = String(res.answer || '');
          const unfinished = unfinishedTemplateField.test(answer);
          const result = {
            answer: unfinished ? '' : answer,
            source: unfinished ? 'none' : res.source || 'none',
            matchedQuestion: res.matchedQuestion || '',
          };
          if (result.answer && result.source !== 'none') {
            if (suggestCache.size >= SUGGEST_CACHE_MAX) {
              suggestCache.delete(suggestCache.keys().next().value);
            }
            suggestCache.set(cacheKey, { storedAt: Date.now(), value: result });
          }
          return result;
        }
      } catch (error) {
        if (error?.code === 'connection_changed') {
          return { answer: '', source: 'none', matchedQuestion: '' };
        }
        // Fall back to cached answer library.
      }
    }
    if (!(await connectionIsCurrent(settings))) {
      return { answer: '', source: 'none', matchedQuestion: '' };
    }
    const savedAnswers = await savedAnswersForLookup();
    const normalizeQuestion = (value) =>
      String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const normalizedQuestion = normalizeQuestion(question);
    const saved = savedAnswers.find(
      (a) => a.question && normalizeQuestion(a.question) === normalizedQuestion,
    );
    if (saved?.answer && !unfinishedTemplateField.test(saved.answer)) {
      return { answer: saved.answer, source: 'vault-cache', matchedQuestion: saved.question };
    }
    if (requiresPersonalResponse) return { answer: '', source: 'none' };
    const motivation = [
      /^why do you want to work (at|for|with) /,
      /^why do you want to work here$/,
      /^why do you want to join /,
      /^why do you want to apply for (this|the) (role|position|opening)/,
      /^why are you interested in (this|the|our) (role|position|opening)/,
      /^why this role$/,
      /^what (interests|motivates) you about (this|the|our) (role|position|opening|company|team)/,
    ].some((pattern) => pattern.test(normalizedQuestion));
    if (!motivation) return { answer: '', source: 'none' };
    const company = boundedText(payload.company || job.company, 120) || 'your team';
    const title = boundedText(payload.jobTitle || job.title, 140);
    const opportunity = title ? `the ${title} role` : 'this opportunity';
    return {
      answer: `I am interested in ${opportunity} at ${company} and would welcome a conversation about its responsibilities and goals.`,
      source: 'template-fallback',
    };
  }

  async function saveLibraryAnswer(payload = {}) {
    const question = boundedText(payload.question, 2000);
    const answer = boundedText(payload.answer, 4000);
    if (!question || !answer) throw new Error('Both question and answer are required.');
    const res = await apiRequest('/answers', {
      method: 'POST',
      body: {
        question,
        answer,
        category: boundedText(payload.category || 'general', 60),
      },
    });
    return { item: res?.item || res?.answer || { question, answer } };
  }

  async function getMarketAndCompanyIntel(payload = {}) {
    const job = isRecord(payload.job) ? payload.job : {};
    const title = boundedText(payload.title || job.title, 200);
    const company = boundedText(payload.company || job.company, 200);
    const location = boundedText(payload.location || job.location, 160);

    const settings = await getSettings();
    const cache = await readStatusCache();
    const companyLower = company.toLowerCase();
    const localMatches = [];
    const seenUrls = new Set();
    if (companyLower) {
      for (const item of Object.values(cache)) {
        if (!isRecord(item) || !item.canonicalUrl || seenUrls.has(item.canonicalUrl)) continue;
        if (String(item.company || '').toLowerCase() === companyLower) {
          seenUrls.add(item.canonicalUrl);
          localMatches.push({
            title: item.title || 'Tracked Role',
            status: item.status || 'saved',
            canonicalUrl: item.canonicalUrl,
            updatedAt: item.updatedAt || null,
          });
        }
      }
    }

    if (!(await connectionIsCurrent(settings))) {
      throw new Error(
        'The connection changed while loading company insights. Refresh and try again.',
      );
    }
    if (!settings.connectionToken) {
      return { connected: false, salaryBenchmark: null, companyIntel: null, localMatches };
    }
    const params = new URLSearchParams();
    if (title) params.set('title', title);
    if (company) params.set('company', company);
    if (location) params.set('location', location);
    try {
      const res = await apiRequest(`/intel?${params.toString()}`, { method: 'GET' }, settings);
      return {
        connected: true,
        salaryBenchmark: res?.salaryBenchmark || res?.salary || null,
        companyIntel: res?.companyIntel || res?.company || null,
        priorApplications: Array.isArray(res?.priorApplications)
          ? res.priorApplications
          : Array.isArray(res?.relatedApplications)
            ? res.relatedApplications
            : [],
        localMatches,
      };
    } catch (error) {
      if (error?.code === 'connection_changed') throw error;
      return {
        connected: true,
        offline: true,
        salaryBenchmark: null,
        companyIntel: null,
        localMatches,
        error: error?.message || '',
      };
    }
  }

  async function listContacts(payload = {}) {
    const params = new URLSearchParams();
    if (payload.company) params.set('company', boundedText(payload.company, 160));
    if (payload.q) params.set('q', boundedText(payload.q, 160));
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await apiRequest(`/contacts${qs}`);
    const items = Array.isArray(res?.items)
      ? res.items
      : Array.isArray(res?.contacts)
        ? res.contacts
        : [];
    return { items };
  }

  async function clipContact(payload = {}) {
    const name = boundedText(payload.name || payload.fullName, 160);
    if (!name) throw new Error('Contact name is required.');
    const company = boundedText(payload.company || payload.companyName, 160);
    const touchSummary = boundedText(payload.touchSummary, 400);
    const followUpDays = Number(payload.followUpDays);
    const body = {
      fullName: name,
      name,
      role: boundedText(payload.role, 160),
      companyName: company,
      company,
      email: boundedText(payload.email, 180),
      linkedinUrl: boundedText(payload.linkedinUrl, 300),
      notes: boundedText(payload.notes, 1500),
      logTouch: Boolean(touchSummary || payload.logTouch),
      touchChannel: boundedText(payload.touchChannel, 40),
      touchSummary,
    };
    if (typeof payload.relationship === 'string' && payload.relationship.trim()) {
      body.relationship = boundedText(payload.relationship, 40).toLowerCase();
    }
    if (typeof payload.source === 'string' && ['manual', 'extension', 'linkedin'].includes(payload.source.trim().toLowerCase())) {
      body.source = payload.source.trim().toLowerCase();
    }
    if (typeof payload.leadStatus === 'string' && payload.leadStatus.trim()) {
      body.leadStatus = boundedText(payload.leadStatus, 40).toLowerCase();
    }
    if (payload.nextFollowUpAt) {
      const iso = isoTimestamp(payload.nextFollowUpAt);
      if (iso) body.nextFollowUpAt = iso;
    } else if (Number.isFinite(followUpDays) && followUpDays >= 1 && followUpDays <= 90) {
      body.followUpDays = Math.round(followUpDays);
    }
    if (Array.isArray(payload.tags) && payload.tags.length) {
      body.tags = boundedStringList(payload.tags, 12, 40);
    }
    if (typeof payload.applicationId === 'string' && payload.applicationId.trim()) {
      body.applicationId = boundedText(payload.applicationId, 80);
    }
    const res = await apiRequest('/contacts', {
      method: 'POST',
      body,
    });
    return { contact: res?.contact || res, deduped: Boolean(res?.deduped) };
  }

  async function readOverlayPrefs() {
    const stored = await extensionApi.storage.local.get(OVERLAY_PREFS_KEY);
    const raw = isRecord(stored?.[OVERLAY_PREFS_KEY]) ? stored[OVERLAY_PREFS_KEY] : {};
    return {
      pillEnabled: raw.pillEnabled !== false,
      snoozedDomains: boundedStringList(raw.snoozedDomains, 100, 120),
    };
  }

  async function writeOverlayPrefs(patch = {}) {
    return withStorageKeyLock(OVERLAY_PREFS_KEY, async () => {
      const current = await readOverlayPrefs();
      const next = {
        pillEnabled: typeof patch.pillEnabled === 'boolean' ? patch.pillEnabled : current.pillEnabled,
        snoozedDomains: Array.isArray(patch.snoozedDomains)
          ? boundedStringList(patch.snoozedDomains, 100, 120)
          : current.snoozedDomains,
      };
      await extensionApi.storage.local.set({ [OVERLAY_PREFS_KEY]: next });
      return next;
    });
  }

  async function batchStatusLookup(urls = []) {
    const pairs = batchLookupUrls(urls);
    const cleanUrls = pairs.map(([, canonical]) => canonical);
    const statuses = {};
    const settings = await getSettings();
    const cache = await readStatusCache();
    if (!(await connectionIsCurrent(settings))) return {};
    for (const url of cleanUrls) {
      const entry = cache[url];
      if (isRecord(entry) && entry.status && entry.status !== 'untracked') {
        statuses[url] = {
          status: entry.status,
          title: entry.title || '',
          company: entry.company || '',
        };
      }
    }
    if (settings.connectionToken && cleanUrls.length) {
      try {
        const remote = await apiRequest(
          '/applications/batch-status',
          {
            method: 'POST',
            body: {
              urls: cleanUrls,
              items: cleanUrls.map((u) => {
                const { ats, externalId } = deriveAtsIdentity(u);
                return { key: u, url: u, ats, externalJobId: externalId };
              }),
            },
          },
          settings,
        );
        const mapObj = isRecord(remote?.statuses)
          ? remote.statuses
          : isRecord(remote?.matches)
            ? remote.matches
            : null;
        if (mapObj) {
          for (const [rawKey, val] of Object.entries(mapObj)) {
            const canon = canonicalizeJobUrl(rawKey) || rawKey;
            if (isRecord(val) && val.status && val.status !== 'untracked') {
              statuses[canon] = val;
              statuses[rawKey] = val;
            }
          }
        }
      } catch (error) {
        if (error?.code === 'connection_changed') return {};
        // Offline cache still serves feed duplicate badges.
      }
    }
    return withSentUrlKeys(statuses, pairs);
  }

  async function scanFeedCardsInActiveTab() {
    const tab = await getActiveTab();
    const results = await extensionApi.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractFeedJobCards,
      args: [tab.url || ''],
    });
    const rawCards = Array.isArray(results?.[0]?.result) ? results[0].result : [];
    const statuses = await batchStatusLookup(rawCards.map((c) => c.canonicalUrl || c.url));
    const cards = rawCards.map((card) => {
      const canon = canonicalizeJobUrl(card.canonicalUrl || card.url);
      const hit = statuses[canon] || statuses[card.url] || null;
      return {
        ...card,
        canonicalUrl: canon,
        status: hit?.status || 'untracked',
      };
    });
    return { cards };
  }

  async function toggleHighlightInActiveTab(payload = {}) {
    const tab = payload.tabId
      ? { id: payload.tabId, url: payload.tabUrl || '' }
      : await getActiveTab();
    const job = isRecord(payload.job)
      ? payload.job
      : await extractFromTab(tab.id, tab.url).catch(() => null);
    const cached = await readBootstrapCache();
    const buckets = deriveSkillBuckets(job || {}, cached);

    if (extensionApi.tabs?.sendMessage) {
      const firstTry = await Promise.resolve(
        extensionApi.tabs.sendMessage(tab.id, {
          action: 'overlay:toggleHighlight',
          ...buckets,
          ...(typeof payload.force === 'boolean' ? { force: payload.force } : {}),
        }),
      ).catch(() => null);
      if (firstTry?.ok) return firstTry;
    }

    // Inject job-overlay.js on-demand into the active tab when activeTab/host permission allows.
    await extensionApi.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['job-overlay.js'],
    });
    if (extensionApi.tabs?.sendMessage) {
      const secondTry = await Promise.resolve(
        extensionApi.tabs.sendMessage(tab.id, {
          action: 'overlay:toggleHighlight',
          ...buckets,
          force: payload.force !== false,
        }),
      ).catch(() => null);
      if (secondTry?.ok) return secondTry;
    }
    return { highlighted: false, count: 0 };
  }

  async function readSnapshots() {
    const stored = await extensionApi.storage.local.get(SNAPSHOTS_KEY);
    return Array.isArray(stored?.[SNAPSHOTS_KEY]) ? stored[SNAPSHOTS_KEY] : [];
  }

  async function saveJobSnapshot(job = {}) {
    const canonicalUrl = canonicalizeJobUrl(job.canonicalUrl || job.url || '');
    if (!canonicalUrl || !job.title)
      throw new Error('Inspect a valid job page before saving a snapshot.');
    const markdown = boundedText(
      job.snapshotMarkdown ||
        `# ${job.title}\n\n**Company:** ${job.company || 'Unknown'}  \n**Location:** ${job.location || 'Unspecified'}  \n**URL:** ${canonicalUrl}\n\n---\n\n${job.description || ''}`,
      30000,
    );
    const settings = await getSettings();
    return withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) {
        throw new Error('The connection changed while saving snapshot. Refresh and try again.');
      }
      return withStorageKeyLock(SNAPSHOTS_KEY, async () => {
        const snapshots = await readSnapshots();
        const id = job.fingerprint || shortHash(canonicalUrl);
        const entry = {
          id,
          title: boundedText(job.title, 240),
          company: boundedText(job.company, 200),
          location: boundedText(job.location, 160),
          canonicalUrl,
          markdown,
          savedAt: new Date().toISOString(),
        };
        const next = [
          entry,
          ...snapshots.filter((item) => item?.id !== id && item?.canonicalUrl !== canonicalUrl),
        ].slice(0, MAX_SNAPSHOTS);
        await extensionApi.storage.local.set({ [SNAPSHOTS_KEY]: next });
        return { snapshot: entry, count: next.length };
      });
    });
  }

  async function deleteJobSnapshot(id) {
    const settings = await getSettings();
    return withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) {
        throw new Error('The connection changed while deleting snapshot. Refresh and try again.');
      }
      return withStorageKeyLock(SNAPSHOTS_KEY, async () => {
        const snapshots = await readSnapshots();
        const next = snapshots.filter((item) => item?.id !== id && item?.canonicalUrl !== id);
        await extensionApi.storage.local.set({ [SNAPSHOTS_KEY]: next });
        return { count: next.length };
      });
    });
  }

  async function listPipelineItems(payload = {}) {
    const statusFilter = boundedText(payload.status, 32).toLowerCase();
    const typeFilter = boundedText(payload.employmentType, 32).toLowerCase();
    const query = boundedText(payload.q, 160);
    const settings = await getSettings();
    if (settings.connectionToken) {
      try {
        const params = new URLSearchParams();
        if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
        if (query) params.set('q', query);
        params.set('limit', String(Math.min(50, Math.max(5, Number(payload.limit || 25)))));
        const res = await apiRequest(
          `/applications?${params.toString()}`,
          { method: 'GET' },
          settings,
        );
        let items = Array.isArray(res?.items)
          ? res.items
          : Array.isArray(res?.applications)
            ? res.applications
            : [];
        if (typeFilter && typeFilter !== 'all') {
          items = items.filter((item) => {
            const emp = String(item?.employmentType || '').toLowerCase();
            if (typeFilter === 'contract') {
              return emp === 'contract' || emp === 'temporary' || Boolean(item?.contractType);
            }
            return emp === typeFilter;
          });
        }
        return {
          connected: true,
          items,
          total: typeFilter && typeFilter !== 'all' ? items.length : Number(res?.total || items.length),
          counts: isRecord(res?.counts) ? res.counts : {},
          interviewEvents: Array.isArray(res?.interviewEvents) ? res.interviewEvents : [],
        };
      } catch (error) {
        if (error?.code === 'connection_changed') throw error;
        // Fall back to cached pipeline items offline.
      }
    }
    const exported = await exportApplicationData();
    const filtered = exported.applications.filter((item) => {
      if (statusFilter && statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (query) {
        const hay = `${item.title} ${item.company} ${item.location}`.toLowerCase();
        if (!hay.includes(query.toLowerCase())) return false;
      }
      return true;
    });
    return {
      connected: Boolean(settings.connectionToken),
      offline: true,
      items: filtered,
      total: filtered.length,
      counts: {},
    };
  }

  async function patchPipelineApplication(payload = {}) {
    const id = boundedText(payload.id, 100);
    if (!id) throw new Error('Application ID is required.');
    const settings = await getSettings();
    const body = { ...sanitizeLeadFields(payload) };
    if (payload.status && validLifecycleStatus(payload.status)) {
      body.status = validLifecycleStatus(payload.status);
    }
    if (typeof payload.notes === 'string') {
      body.notes = boundedText(payload.notes, 5000);
    }
    const expectedUpdatedAt =
      typeof payload.expectedUpdatedAt === 'string' ? payload.expectedUpdatedAt.slice(0, 64) : '';
    const baseStatus = validLifecycleStatus(payload.baseStatus);
    const operation = await applicationSync.enqueuePatch(
      { applicationId: id, canonicalUrl: boundedText(payload.canonicalUrl, 2048) },
      body,
      settings,
      expectedUpdatedAt
        ? { expectedUpdatedAt, base: body.status && baseStatus ? { status: baseStatus } : {} }
        : {},
    );
    const outcome = await applicationSync.settleAfterEnqueue(operation);
    if (outcome.conflict) {
      throw new ExtensionStateError(
        'Linear Job has newer changes to this application. Review them in the Track tab.',
        'conflict',
        409,
      );
    }
    if (outcome.rejected) {
      throw new ExtensionStateError(
        outcome.error || 'Linear Job rejected this update.',
        'sync_terminal',
        400,
      );
    }
    const application = applicationSync.deliveredApplication(id);
    return {
      ...(outcome.synced && application ? { application } : {}),
      queued: outcome.queued,
      synced: outcome.synced,
      outboxCount: outcome.outboxCount,
    };
  }

  async function getFollowUpQueue() {
    const settings = await getSettings();
    const stored = await extensionApi.storage.local.get(REMINDERS_KEY);
    const reminders = isRecord(stored?.[REMINDERS_KEY]) ? stored[REMINDERS_KEY] : {};
    const localDue = companionKit.followUpsDue(reminders).map((item) => ({
      id: `local:${item.fingerprint || shortHash(item.canonicalUrl || '')}`,
      targetType: 'local_reminder',
      fingerprint: item.fingerprint || '',
      canonicalUrl: item.canonicalUrl || '',
      jobTitle: item.title || 'Application',
      company: item.company || '',
      dueAt: item.targetDate,
      category: 'explicit_date',
      reason: 'Browser follow-up reminder',
      priority: 2,
    }));

    if (!settings.connectionToken) {
      return { connected: false, items: localDue, count: localDue.length };
    }
    try {
      const res = await apiRequest('/follow-ups', { method: 'GET' }, settings);
      if (!Array.isArray(res?.items)) throw new Error('Follow-ups unavailable.');
      const serverItems = res.items;
      const seenUrls = new Set(
        serverItems.map((it) => canonicalizeJobUrl(it?.applyUrl || it?.canonicalUrl || '')).filter(Boolean),
      );
      const merged = [
        ...serverItems,
        ...localDue.filter((loc) => !loc.canonicalUrl || !seenUrls.has(canonicalizeJobUrl(loc.canonicalUrl))),
      ];
      return {
        connected: true,
        items: merged,
        count: merged.length,
        serverCount: serverItems.length,
      };
    } catch (error) {
      if (error?.code === 'connection_changed') throw error;
      return { connected: true, offline: true, items: localDue, count: localDue.length, error: error?.message || '' };
    }
  }

  async function actFollowUp(payload = {}) {
    const action = boundedText(payload.followUpAction, 32).toLowerCase();
    if (!['done', 'snooze', 'log_outreach', 'send_email', 'polish_ai'].includes(action)) {
      throw new Error('Unsupported follow-up action.');
    }
    if (payload.targetType === 'local_reminder') {
      if (action === 'done') {
        await clearFollowUpReminder({ fingerprint: payload.fingerprint, canonicalUrl: payload.canonicalUrl });
        return { ok: true, local: true };
      }
      if (action === 'snooze') {
        const days = Math.max(1, Math.min(30, Number(payload.snoozeDays) || 3));
        const nextDate = new Date(Date.now() + days * 86_400_000).toISOString();
        await setFollowUpReminder(
          {
            fingerprint: payload.fingerprint,
            canonicalUrl: payload.canonicalUrl,
            title: payload.jobTitle || 'Application',
            company: payload.company || '',
          },
          nextDate,
        );
        return { ok: true, local: true, nextDate };
      }
    }
    const body = {
      action,
      ...(payload.targetType ? { targetType: boundedText(payload.targetType, 32) } : {}),
      ...(payload.applicationId ? { applicationId: boundedText(payload.applicationId, 80) } : {}),
      ...(payload.contactId ? { contactId: boundedText(payload.contactId, 80) } : {}),
      ...(payload.snoozeDays ? { snoozeDays: Math.max(1, Math.min(30, Number(payload.snoozeDays) || 3)) } : {}),
      ...(payload.followUpDays ? { followUpDays: Math.max(1, Math.min(90, Number(payload.followUpDays) || 7)) } : {}),
      ...(payload.channel ? { channel: boundedText(payload.channel, 32) } : {}),
      ...(payload.recipientEmail ? { recipientEmail: boundedText(payload.recipientEmail, 180) } : {}),
      ...(payload.subject ? { subject: boundedText(payload.subject, 200) } : {}),
      ...(payload.body ? { body: boundedText(payload.body, 3000) } : {}),
      ...(payload.note ? { note: boundedText(payload.note, 500) } : {}),
      ...(payload.jobTitle ? { jobTitle: boundedText(payload.jobTitle, 180) } : {}),
      ...(payload.company ? { company: boundedText(payload.company, 140) } : {}),
    };
    const res = await apiRequest('/follow-ups/act', { method: 'POST', body });
    if (!res?.ok) throw new Error(res?.error || 'Follow-up could not be updated.');
    if (action === 'done' && (payload.fingerprint || payload.canonicalUrl)) {
      await clearFollowUpReminder(
        { fingerprint: payload.fingerprint, canonicalUrl: payload.canonicalUrl },
        { applicationId: '' },
      ).catch(() => {});
    }
    return { ...res, ok: true };
  }

  async function getFastTrackPlaybook(payload = {}) {
    const job = isRecord(payload.job) ? payload.job : {};
    const title = boundedText(payload.title || job.title, 200);
    const company = boundedText(payload.company || job.company, 160);
    const location = boundedText(payload.location || job.location, 120);
    const employmentType = boundedText(
      payload.employmentType ||
        job.insights?.normalizedEmploymentType ||
        companionKit.normalizeEmploymentType(job.employmentType, `${title} ${job.description || ''}`),
      40,
    );
    const contractType = boundedText(
      payload.contractType ||
        job.contractType ||
        job.insights?.contractType ||
        companionKit.deriveContractType(`${title} ${job.description || ''}`),
      40,
    );
    const skills = Array.isArray(payload.skills)
      ? payload.skills
      : Array.isArray(job.insights?.skills)
        ? job.insights.skills
        : [];
    const settings = await getSettings();
    if (settings.connectionToken && (title || company || payload.jobId || payload.applicationId)) {
      try {
        const res = await apiRequest(
          '/fast-track/playbook',
          {
            method: 'POST',
            body: {
              ...(payload.jobId ? { jobId: boundedText(payload.jobId, 80) } : {}),
              ...(payload.applicationId ? { applicationId: boundedText(payload.applicationId, 80) } : {}),
              title,
              company,
              location,
              employmentType,
              contractType,
              workMode: boundedText(payload.workMode || job.insights?.workplaceType, 40).toLowerCase(),
              description: boundedText(payload.description || job.description, 8000),
              skills: boundedStringList(skills, 15, 60),
              applyUrl: boundedText(payload.applyUrl || job.applyUrl || job.canonicalUrl, 1000),
              status: boundedText(payload.status, 32),
              polishWithAi: payload.polishWithAi === true,
              ...(payload.scriptId ? { scriptId: boundedText(payload.scriptId, 40) } : {}),
            },
          },
          settings,
        );
        return { connected: true, source: 'server', playbook: res?.playbook || res };
      } catch (error) {
        if (error?.code === 'connection_changed') throw error;
        // Fall back to deterministic local playbook below.
      }
    }
    const cachedBoot = await readBootstrapCache().catch(() => null);
    const senderName = cachedBoot?.profileSummary?.fullName || '';
    const isFast = ['contract', 'part_time', 'temporary'].includes(employmentType) || Boolean(contractType);
    const peopleLinks = companionKit.buildPeopleSearchLinks(company, title, employmentType);
    const localPlaybook = {
      title,
      company,
      employmentType: employmentType || 'full_time',
      contractType,
      speedScore: isFast ? 78 : 62,
      speedLabel: isFast ? 'Fast-moving track' : 'Direct outreach boost',
      speedReasons: [
        isFast
          ? 'Contract & part-time hiring loops move faster when you message decision-makers directly.'
          : 'Pairing your application with a direct note to the hiring manager lifts reply rates.',
      ],
      peopleLinks,
      peopleSearchLinks: peopleLinks,
      warmContacts: [],
      scripts: companionKit.buildFastTrackScripts({
        title,
        company,
        employmentType,
        contractType,
        skills,
        senderName,
      }),
      checklist: [
        'Submit the application cleanly with your best-fit résumé.',
        'Open Hiring managers or Recruiters below and send a concise 3-line note.',
        'Set a 3-day follow-up reminder so the lead never goes cold.',
      ],
    };
    return { connected: Boolean(settings.connectionToken), source: 'local', playbook: localPlaybook };
  }

  function getDailyPlan() {
    return dailyPlan.getDailyPlan();
  }

  async function syncWeeklyGoal(goal) {
    const next = companionKit.normalizeGoal(goal);
    await extensionApi.storage.local.set({ [WEEKLY_GOAL_KEY]: next });
    const settings = await getSettings();
    if (settings.connectionToken) {
      try {
        await apiRequest('/goal', { method: 'PUT', body: { weeklyGoal: next } }, settings);
        return { ok: true, weeklyGoal: next, synced: true };
      } catch {
        // Local storage already persisted.
      }
    }
    return { ok: true, weeklyGoal: next, synced: false };
  }

  async function extractPersonLeadFromActiveTab() {
    if (typeof extractPersonLead !== 'function') return { person: null };
    const tab = await getActiveTab().catch(() => null);
    if (!tab?.id || !/^https?:\/\//i.test(tab.url || '')) return { person: null };
    try {
      const results = await extensionApi.scripting.executeScript({
        target: { tabId: tab.id },
        func: extractPersonLead,
        args: [tab.url || ''],
      });
      const person = results?.[0]?.result || null;
      return { person, tabUrl: tab.url || '' };
    } catch {
      return { person: null, tabUrl: tab.url || '' };
    }
  }

  // The overview is paged (50 by default, at most 200 a page). One company is a
  // single search; the whole network is read page by page up to 1,000 contacts.
  // Counts come from the server, never from the contacts read.
  const NETWORK_PAGE_LIMIT = 200;
  const NETWORK_MAX_CONTACTS = 1000;

  async function getNetworkOverview(options = {}) {
    const settings = await getSettings();
    if (!settings.connectionToken) return { connected: false, overview: null };
    const company = boundedText(options?.company, 160).trim();
    const page = (offset) => {
      const query = new URLSearchParams({ limit: String(NETWORK_PAGE_LIMIT), offset: String(offset) });
      if (company) query.set('q', company);
      return apiRequest(`/network/overview?${query}`, { method: 'GET' }, settings);
    };
    const first = await page(0);
    const contacts = Array.isArray(first?.contacts) ? [...first.contacts] : [];
    const total = Math.max(0, Number(first?.total) || 0);
    while (!company && contacts.length < Math.min(total, NETWORK_MAX_CONTACTS)) {
      const next = await page(contacts.length);
      const more = Array.isArray(next?.contacts) ? next.contacts : [];
      if (!more.length) break;
      contacts.push(...more.slice(0, NETWORK_MAX_CONTACTS - contacts.length));
    }
    const count = (field) => (Number.isFinite(Number(first?.[field])) ? Number(first[field]) : undefined);
    return {
      connected: true,
      overview: {
        ...(isRecord(first) ? first : {}),
        contacts,
        total,
        limit: contacts.length,
        offset: 0,
        contactCount: count('contactCount') ?? total,
        warmReferralCount: count('warmReferralCount') ?? 0,
        needsOutreachCount: count('needsOutreachCount') ?? 0,
        truncated: first?.truncated === true || contacts.length < total,
      },
    };
  }

  function handoffStorage() {
    return extensionApi.storage?.session || extensionApi.storage?.local;
  }

  async function savePendingHandoff(raw = {}) {
    if (!isRecord(raw)) return;
    const storage = handoffStorage();
    if (!storage?.set) return;
    const sanitized = {
      jobId: boundedText(raw.jobId, 80),
      applicationId: boundedText(raw.applicationId, 80),
      title: boundedText(raw.title, 180),
      company: boundedText(raw.company, 140),
      employmentType: boundedText(raw.employmentType, 40),
      contractType: boundedText(raw.contractType, 40),
      resumeId: boundedText(raw.resumeId, 120),
      tab: ['job', 'apply', 'track', 'settings'].includes(raw.tab) ? raw.tab : '',
      openFastTrack: raw.openFastTrack === true,
      url: boundedText(raw.url, 1200),
      createdAt: Date.now(),
    };
    await storage.set({ [PENDING_HANDOFF_KEY]: sanitized });
  }

  async function consumePendingHandoff() {
    const storage = handoffStorage();
    if (!storage?.get) return { handoff: null };
    const stored = await storage.get(PENDING_HANDOFF_KEY);
    const entry = isRecord(stored?.[PENDING_HANDOFF_KEY]) ? stored[PENDING_HANDOFF_KEY] : null;
    if (entry && storage.remove) {
      await storage.remove(PENDING_HANDOFF_KEY).catch(() => {});
    }
    if (!entry || Date.now() - Number(entry.createdAt || 0) > PENDING_HANDOFF_TTL_MS) {
      return { handoff: null };
    }
    return { handoff: entry };
  }

  async function getInboxSummary() {
    const settings = await getSettings();
    if (!settings.connectionToken) {
      return { connected: false, address: '', unreadCount: 0, items: [] };
    }
    const res = await apiRequest('/inbox/summary', { method: 'GET' }, settings);
    // Only a sender the server verified gets a link; anything else (false, missing,
    // malformed) is unverified and shows its code alone.
    let items = (Array.isArray(res?.items) ? res.items : []).filter(isRecord).map((item) => ({
      ...item,
      senderVerified: item.senderVerified === true,
      ...(item.senderVerified === true ? {} : { verificationLink: '', link: '' }),
    }));
    if (!items.length && isRecord(res?.verification) && res.verification.found) {
      const v = res.verification;
      const senderVerified = v.senderVerified === true;
      items = [
        {
          subject: boundedText(v.subject || 'Employer verification code', 200),
          fromAddress: boundedText(v.from || '', 180),
          code: boundedText(v.code || '', 32),
          verificationLink: senderVerified ? boundedText(v.link || '', 500) : '',
          receivedAt: v.receivedAt || null,
          senderVerified,
        },
      ];
    }
    return {
      connected: true,
      address: boundedText(res?.address || res?.applyInboxAddress, 180),
      unreadCount: Math.max(0, Number(res?.unreadCount || 0)),
      items,
    };
  }

  // The web app reports its resolved theme on every ping so the popup's Auto
  // theme can match it. Written only when it changes.
  async function rememberAppTheme(theme) {
    if (theme !== 'light' && theme !== 'dark') return;
    const stored = await extensionApi.storage.local.get(APP_THEME_KEY);
    if (stored?.[APP_THEME_KEY] !== theme) {
      await extensionApi.storage.local.set({ [APP_THEME_KEY]: theme });
    }
  }

  // Counts only (never titles, companies, or snippet text) for the web app's
  // Companion week strip.
  async function readCompanionSummary(now = new Date()) {
    const stored = await extensionApi.storage.local.get([
      ACTIVITY_KEY,
      WEEKLY_GOAL_KEY,
      REMINDERS_KEY,
      'linearJobSnippetsV1',
      OUTBOX_KEY,
      BOOTSTRAP_CACHE_KEY,
    ]);
    const summary = companionKit.companionSummary(
      {
        activity: stored?.[ACTIVITY_KEY],
        weeklyGoal: stored?.[WEEKLY_GOAL_KEY],
        reminders: stored?.[REMINDERS_KEY],
        snippets: stored?.linearJobSnippetsV1,
        outbox: stored?.[OUTBOX_KEY],
      },
      now,
    );
    const bootDue = stored?.[BOOTSTRAP_CACHE_KEY]?.followUpsDueCount;
    if (typeof bootDue === 'number' && Number.isFinite(bootDue)) {
      summary.followUpsDue = Math.max(summary.followUpsDue, Math.round(bootDue));
    }
    return dailyPlan.withServerCounts(summary);
  }

  return {
    getJobNotesTags,
    saveJobNotesTags,
    getCustomFieldRules,
    forgetActivity,
    recordActivity,
    saveCustomFieldRule,
    deleteCustomFieldRule,
    setFollowUpReminder,
    clearFollowUpReminder,
    checkDuplicateJob,
    getOutboxDetails,
    deleteOutboxItem,
    retryOutboxItem,
    listApplicationsForSearch,
    exportApplicationData,
    readBootstrapCache,
    cacheBootstrapSummary,
    clearVaultSessionCache,
    getCompanionBootstrap,
    listResumes,
    recommendResumesForJob,
    importAndAiApply,
    setActiveResume,
    downloadResumeFile,
    scoreAtsForJob,
    listCoverLetters,
    generateCoverLetterForJob,
    suggestFieldAnswer,
    saveLibraryAnswer,
    getMarketAndCompanyIntel,
    listContacts,
    clipContact,
    readOverlayPrefs,
    writeOverlayPrefs,
    batchStatusLookup,
    scanFeedCardsInActiveTab,
    toggleHighlightInActiveTab,
    readSnapshots,
    saveJobSnapshot,
    deleteJobSnapshot,
    listPipelineItems,
    patchPipelineApplication,
    getFollowUpQueue,
    actFollowUp,
    getFastTrackPlaybook,
    getDailyPlan,
    syncWeeklyGoal,
    extractPersonLeadFromActiveTab,
    getNetworkOverview,
    savePendingHandoff,
    consumePendingHandoff,
    getInboxSummary,
    rememberAppTheme,
    readCompanionSummary,
  };
}
