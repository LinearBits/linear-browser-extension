// Background feature orchestrator: composes local edits/activity, résumé/ATS,
// intel/contacts/overlay, and pipeline/follow-up domain handlers.
import { canonicalizeJobUrl } from './extract.js';
import {
  escapeCsvField,
  isRecord,
  isoTimestamp,
  normalizeExportTimestamp,
  shortHash,
} from './background-helpers.js';
import { createBackgroundLocalFeatures } from './background-features-local.js';
import { createBackgroundResumeFeatures } from './background-features-resume.js';
import { createBackgroundIntelFeatures } from './background-features-intel.js';
import { createBackgroundPipelineFeatures } from './background-features-pipeline.js';

export function createBackgroundFeatures(deps) {
  const {
    extensionApi,
    STATUS_KEY,
    OUTBOX_KEY,
    NOTES_TAGS_KEY,
    withOutboxLock,
    readOutbox,
    writeOutbox,
    flushOutbox,
  } = deps;
  const sharedStorageKeyLock = deps.withStorageKeyLock || null;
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
        fingerprint:
          payload.detection?.fingerprint || payload.fingerprint || existing.fingerprint || '',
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
          normalizeExportTimestamp(entry.updatedAt) ||
          existing.updatedAt ||
          new Date().toISOString(),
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

  const local = createBackgroundLocalFeatures({ ...deps, withStorageKeyLock });
  const resume = createBackgroundResumeFeatures({
    ...deps,
    recordActivity: local.recordActivity,
  });
  const intel = createBackgroundIntelFeatures({
    ...deps,
    withStorageKeyLock,
    readBootstrapCache: resume.readBootstrapCache,
    savedAnswersForLookup: resume.savedAnswersForLookup,
  });
  const pipeline = createBackgroundPipelineFeatures({
    ...deps,
    exportApplicationData,
    setFollowUpReminder: local.setFollowUpReminder,
    clearFollowUpReminder: local.clearFollowUpReminder,
    alignReminder: local.alignReminder,
    trackedAppIdIn: local.trackedAppIdIn,
    readBootstrapCache: resume.readBootstrapCache,
  });

  const { savedAnswersForLookup: _internalLookup, ...publicResume } = resume;
  return {
    ...local,
    exportApplicationData,
    getOutboxDetails,
    deleteOutboxItem,
    retryOutboxItem,
    ...publicResume,
    ...intel,
    ...pipeline,
  };
}
