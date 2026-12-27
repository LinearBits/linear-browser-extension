// Local notes, tags, custom autofill rules, activity log, reminders, duplicate search,
// outbox management, and application export for the Job Companion service worker.
import { canonicalizeJobUrl } from './extract.js';
import {
  boundedStringList,
  boundedText,
  isRecord,
  isoTimestamp,
  shortHash,
  uniqueId,
} from './background-helpers.js';
import { NOTES_MAX } from './background-sync-model.js';

export function createBackgroundLocalFeatures(deps) {
  const {
    extensionApi,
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
    getSettings,
    connectionIsCurrent,
    apiRequest,
    readStatusCache,
    withOutboxLock,
    readOutbox,
    withStorageKeyLock,
    applicationSync = null,
  } = deps;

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
      notes: boundedText(entry.notes, NOTES_MAX),
      tags: boundedStringList(entry.tags, 16, 40),
    };
  }

  function noteTarget(key, applicationId = '') {
    const isUrl = /^https?:\/\//i.test(String(key));
    return {
      applicationId: boundedText(applicationId, 80),
      canonicalUrl: isUrl ? canonicalizeJobUrl(key) : '',
      fingerprint: isUrl ? '' : boundedText(key, 256),
    };
  }

  async function resolveTrackedAppId(job, explicitAppId = '') {
    const direct = boundedText(explicitAppId || job?.applicationId, 80);
    return direct || trackedAppIdIn(await readStatusCache(), job);
  }

  function trackedAppIdIn(cache, job) {
    if (job?.applicationId) return boundedText(job.applicationId, 80);
    const candidates = [
      job?.fingerprint,
      job?.canonicalUrl,
      canonicalizeJobUrl(job?.canonicalUrl || job?.url || ''),
    ].filter(Boolean);
    for (const key of candidates) {
      const entry = cache[key];
      if (isRecord(entry) && entry.applicationId) return boundedText(entry.applicationId, 80);
    }
    return '';
  }

  // Edits sync only for roles Linear Jobs has (or is about to have, from a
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
        (op) =>
          op?.kind !== 'application-patch' &&
          !op?.terminal &&
          op?.payload?.canonicalUrl === canonicalUrl,
      );
    return tracked || captureQueued
      ? { ...job, canonicalUrl: canonicalUrl || record?.canonicalUrl || '' }
      : null;
  }

  async function saveLocalEdit({
    storageKey,
    action,
    job,
    applicationId,
    write,
    patch,
    patchOptions,
  }) {
    const settings = await getSettings();
    const { saved, operation } = await withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) {
        throw new Error(`The connection changed while ${action}. Refresh and try again.`);
      }
      const saved = await withStorageKeyLock(storageKey, write);
      const fields = patch(saved);
      const changed = Object.keys(fields).length > 0;
      const target = applicationSync && changed ? await syncTarget(job, applicationId) : null;
      const operation = target
        ? await applicationSync.enqueuePatchLocked(target, fields, patchOptions?.())
        : null;
      return { saved, operation };
    });
    if (!operation) return saved;
    return { ...saved, ...(await applicationSync.settleAfterEnqueue(operation)) };
  }

  // Notes or tags left out did not change: they keep their stored value and are not sent.
  async function saveJobNotesTags(key, notes, tags, options = {}) {
    const storageKey = normalizeNotesStorageKey(key);
    if (!storageKey) return { ok: false };
    const target = noteTarget(storageKey, options?.applicationId);
    let sameNotes = notes === undefined;
    let editsCutCopy = false;
    return saveLocalEdit({
      storageKey: NOTES_TAGS_KEY,
      action: 'saving notes',
      job: noteTarget(storageKey),
      applicationId: options?.applicationId,
      write: async () => {
        const all = await readNotesTags();
        const existing = [all[storageKey], all[key]].find(isRecord);
        const before = boundedText(existing?.notes, NOTES_MAX);
        if (applicationSync && !sameNotes) {
          sameNotes = await applicationSync.isCutCopy(target, notes);
          editsCutCopy = !sameNotes && (await applicationSync.isCutCopy(target, before));
        }
        if (key !== storageKey && Object.hasOwn(all, key)) {
          delete all[key];
        }
        all[storageKey] = {
          notes: sameNotes ? before : boundedText(notes, NOTES_MAX),
          tags: boundedStringList(tags === undefined ? existing?.tags : tags, 16, 40),
          updatedAt: new Date().toISOString(),
        };
        await extensionApi.storage.local.set({ [NOTES_TAGS_KEY]: all });
        return { ok: true, notes: all[storageKey].notes, tags: all[storageKey].tags };
      },
      patch: (saved) => ({
        ...(sameNotes ? {} : { notes: saved.notes }),
        ...(tags === undefined ? {} : { tags: saved.tags }),
      }),
      patchOptions: () => ({ askBeforeNotes: editsCutCopy }),
    });
  }

  async function getCustomFieldRules() {
    const stored = await extensionApi.storage.local.get(CUSTOM_RULES_KEY);
    return Array.isArray(stored?.[CUSTOM_RULES_KEY]) ? stored[CUSTOM_RULES_KEY] : [];
  }

  // Local, per-browser activity log behind the popup's weekly goal and streak.
  function activityMatches(entry, key, url, job) {
    if (!isRecord(entry)) return false;
    if (entry.key === key || (url && entry.key === url)) return true;
    if (/^https?:/i.test(String(entry.key || ''))) return false;
    const label = (value) => boundedText(value, 120).toLowerCase();
    return (
      Boolean(label(job?.title) && label(job?.company)) &&
      label(entry.title) === label(job?.title) &&
      label(entry.company) === label(job?.company)
    );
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
        (entry) =>
          activityMatches(entry, key, url, job) && entry.status === status && entry.at === at,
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
        if (fresh.some((entry) => activityMatches(entry, key, url, job) && entry.status === status))
          return '';
        const at = new Date(now).toISOString();
        fresh.push({
          at,
          status,
          key,
          title: boundedText(job?.title, 120),
          company: boundedText(job?.company, 120),
        });
        await extensionApi.storage.local.set({
          [ACTIVITY_KEY]: fresh.slice(-MAX_ACTIVITY_ENTRIES),
        });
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
        throw new Error(
          'The connection changed while deleting custom rule. Refresh and try again.',
        );
      }
      return withStorageKeyLock(CUSTOM_RULES_KEY, async () => {
        const rules = await getCustomFieldRules();
        const filtered = rules.filter((r) => r.id !== ruleId);
        await extensionApi.storage.local.set({ [CUSTOM_RULES_KEY]: filtered });
        return { ok: true };
      });
    });
  }

  async function readReminders() {
    const stored = await extensionApi.storage.local.get(REMINDERS_KEY);
    return isRecord(stored?.[REMINDERS_KEY]) ? stored[REMINDERS_KEY] : {};
  }

  // Reminders saved before a fingerprint change sit under the old key: match
  // the job's URL too, so a new reminder or a clear never leaves one firing.
  function dropReminders(reminders, key, job, applicationId = '') {
    const url = canonicalizeJobUrl(job?.canonicalUrl || job?.url || '');
    for (const [existingKey, item] of Object.entries(reminders)) {
      const sameJob =
        existingKey === key ||
        (applicationId && item?.applicationId === applicationId) ||
        (url && canonicalizeJobUrl(isRecord(item) ? item.canonicalUrl || '' : '') === url);
      if (!sameJob) continue;
      delete reminders[existingKey];
      if (existingKey !== key)
        extensionApi.alarms?.clear?.(`${REMINDER_ALARM_PREFIX}${existingKey}`);
    }
  }

  // Linear Jobs holds the date of a tracked application's follow-up: the browser's
  // reminder moves or ends with it (call inside the outbox lock). `adopt` also covers
  // reminders saved before they carried their application's id.
  async function alignReminder({ applicationId, canonicalUrl = '' }, date, { adopt = true } = {}) {
    if (!applicationId) return;
    await withStorageKeyLock(REMINDERS_KEY, async () => {
      const reminders = await readReminders();
      const cache = adopt ? await readStatusCache() : {};
      const url = canonicalizeJobUrl(canonicalUrl);
      const at = Date.parse(date || '');
      let changed = false;
      for (const [key, item] of Object.entries(reminders)) {
        if (!isRecord(item)) continue;
        const linked = item.applicationId === applicationId;
        const sameJob =
          linked ||
          (adopt &&
            !item.applicationId &&
            ((url && canonicalizeJobUrl(item.canonicalUrl || '') === url) ||
              trackedAppIdIn(cache, item) === applicationId));
        if (!sameJob) continue;
        const alarm = `${REMINDER_ALARM_PREFIX}${key}`;
        if (!Number.isFinite(at)) delete reminders[key];
        else if (linked && Date.parse(item.targetDate) === at) continue;
        else {
          const targetDate = new Date(at).toISOString();
          reminders[key] = { ...item, applicationId, targetDate, ring: at > Date.now() };
        }
        changed = true;
        if (at > Date.now()) extensionApi.alarms?.create?.(alarm, { when: at });
        else extensionApi.alarms?.clear?.(alarm);
      }
      if (changed) await extensionApi.storage.local.set({ [REMINDERS_KEY]: reminders });
    });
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
        const reminders = await readReminders();
        const applicationId = await resolveTrackedAppId(job, options?.applicationId);
        dropReminders(reminders, key, job, applicationId);
        reminders[key] = {
          fingerprint: key,
          title: boundedText(job.title, 160),
          company: boundedText(job.company, 160),
          canonicalUrl: job.canonicalUrl || job.url,
          targetDate: isoTarget,
          createdAt: new Date().toISOString(),
          ring: true,
          ...(applicationId ? { applicationId } : {}),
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
        const reminders = await readReminders();
        dropReminders(reminders, key, job, await resolveTrackedAppId(job, options?.applicationId));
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
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim();

  /** One name holds the other as whole words: "Acme" and "Acme Inc", never "Uber" and "Tuber". */
  function looselyEqual(left, right) {
    if (!left || !right) return false;
    const [a, b] = [` ${left} `, ` ${right} `];
    return a.includes(b) || b.includes(a);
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
      const items = Array.isArray(body?.items)
        ? body.items
        : Array.isArray(body?.applications)
          ? body.applications
          : null;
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
      return {
        ...(findDuplicate(server, targetTitle, targetCompany, targetUrl) || { duplicate: false }),
        source: 'server',
      };
    }
    const cache = await readStatusCache();
    const local = Object.values(cache).filter(isRecord);
    return {
      ...(findDuplicate(local, targetTitle, targetCompany, targetUrl) || { duplicate: false }),
      source: 'local',
    };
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
    alignReminder,
    trackedAppIdIn,
    checkDuplicateJob,
    listApplicationsForSearch,
  };
}
