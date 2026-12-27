import { queueOperation } from './background-outbox-ops.js';
import { canonicalizeJobUrl, fingerprintJob } from './extract.js';
import { boundedStringList, boundedText, isRecord, shortHash, uniqueId } from './background-helpers.js';
import {
  EARLIER_NOTES_MAX,
  NOTES_MAX,
  PATCH_KIND,
  askBeforeWritingNotes,
  baseFromSnapshot,
  conflictView,
  normalizeNotes,
  patchForConflictChoice,
  rebasePendingPatches,
  samePatchTarget,
  sameField,
  serverSnapshot,
} from './background-sync-model.js';

const SYNC_WAIT_FIELDS = ['notes', 'tags', 'status', 'nextFollowUpAt', 'nextAction'];

export function createApplicationSync(deps) {
  const {
    extensionApi,
    NOTES_TAGS_KEY,
    MAX_DEAD_LETTER_ITEMS = 100,
    ExtensionStateError,
    ApiError,
    apiRequest,
    readStatusCache,
    cacheStatus,
    withOutboxLock,
    withStorageKeyLock,
    readOutbox,
    writeOutbox,
    readDeadLetters,
    writeDeadLetters,
    requireCurrentConnection,
    flushOutbox,
    isFlushing,
    alignReminder = async () => {},
  } = deps;
  const deliveredApplications = new Map();

  function findRecord(cache, target = {}) {
    for (const key of [target.fingerprint, target.canonicalUrl]) {
      if (key && isRecord(cache[key])) return cache[key];
    }
    const id = target.applicationId;
    if (!id) return null;
    return Object.values(cache).find((record) => isRecord(record) && record.applicationId === id) || null;
  }

  function targetOf(job = {}) {
    const raw = job.canonicalUrl || job.url || '';
    return {
      applicationId: boundedText(job.applicationId, 80),
      canonicalUrl: raw ? canonicalizeJobUrl(raw) || boundedText(raw, 2048) : '',
      fingerprint: boundedText(job.fingerprint, 256),
      title: boundedText(job.title, 300),
      company: boundedText(job.company, 300),
      location: boundedText(job.location, 300),
    };
  }

  function sameTarget(operation, target) {
    return operation?.kind === PATCH_KIND && samePatchTarget(operation.payload, target);
  }

  async function recordFor(target) {
    return findRecord(await readStatusCache(), target);
  }

  function knownRecord(job) {
    return recordFor(targetOf(job));
  }

  async function storedNotes(target) {
    const entry = (await readNotesTags())[target.canonicalUrl];
    return isRecord(entry) ? boundedText(entry.notes, NOTES_MAX) : '';
  }

  // An earlier version could cut the server's notes to 5,000 characters. Such a copy
  // is not the server's text, so nothing built on it may replace the server's text.
  async function isCutCopy(job, text) {
    const notes = boundedText(text, NOTES_MAX);
    if (Array.from(notes).length !== EARLIER_NOTES_MAX) return false;
    const target = targetOf(job);
    const stored = await storedNotes(target);
    if (stored !== notes) return stored.startsWith(notes);
    const record = await recordFor(target);
    if (!record?.server) return Boolean(target.applicationId || record?.applicationId);
    return record.server.notesHash !== shortHash(normalizeNotes(notes));
  }

  async function buildsOnCutNotes(job, text) {
    return (await isCutCopy(job, text)) || isCutCopy(job, await storedNotes(targetOf(job)));
  }

  async function enqueuePatchLocked(job, fields, options = {}) {
    const target = targetOf(job);
    const record = await recordFor(target);
    const known = isRecord(record?.server) ? record.server : null;
    const applicationId = target.applicationId || boundedText(record?.applicationId, 80);
    const snapshot = known && (!applicationId || known.id === applicationId) ? known : null;
    const payload = {
      applicationId: applicationId || snapshot?.id || '',
      canonicalUrl: target.canonicalUrl || boundedText(record?.canonicalUrl, 2048),
      fingerprint: target.fingerprint || boundedText(record?.fingerprint, 256),
      title: target.title || boundedText(record?.title, 300),
      company: target.company || boundedText(record?.company, 300),
      patch: fields,
      expectedUpdatedAt:
        typeof options.expectedUpdatedAt === 'string' && options.expectedUpdatedAt
          ? options.expectedUpdatedAt
          : snapshot?.updatedAt || '',
      base: isRecord(options.base) ? options.base : baseFromSnapshot(snapshot, fields),
    };
    const outbox = await readOutbox();
    const queued = queueOperation(
      outbox,
      { kind: PATCH_KIND, payload: options.askBeforeNotes ? askBeforeWritingNotes(payload) : payload },
      deps,
    );
    await writeOutbox(outbox);
    if (fields.status && (payload.canonicalUrl || payload.fingerprint)) {
      await cacheStatus(
        {
          canonicalUrl: payload.canonicalUrl,
          fingerprint: payload.fingerprint,
          title: payload.title,
          company: payload.company,
        },
        fields.status,
        { queued: true },
      );
    }
    return queued;
  }

  function enqueuePatch(job, fields, connection, options = {}) {
    return withOutboxLock(async () => {
      await requireCurrentConnection(connection);
      return enqueuePatchLocked(job, fields, options);
    });
  }

  async function resolveApplicationId(payload, settings) {
    if (payload.applicationId) return payload.applicationId;
    const record = await recordFor(payload);
    if (record?.applicationId) return boundedText(record.applicationId, 80);
    if (!payload.canonicalUrl) return '';
    const body = await apiRequest(
      '/applications/status',
      { method: 'POST', body: { url: payload.canonicalUrl } },
      settings,
    );
    return boundedText(body?.application?.id, 80);
  }

  async function deliverPatch(operation, settings) {
    const payload = isRecord(operation?.payload) ? operation.payload : {};
    const id = await resolveApplicationId(payload, settings);
    if (!id) {
      throw new ApiError('Linear Jobs has no application for this job yet.', 404, 'application_missing');
    }
    const body = {
      ...(isRecord(payload.patch) ? payload.patch : {}),
      ...(payload.expectedUpdatedAt ? { expectedUpdatedAt: payload.expectedUpdatedAt } : {}),
    };
    const result = await apiRequest(
      `/applications/${encodeURIComponent(id)}`,
      { method: 'PATCH', body },
      settings,
    );
    return { ...(isRecord(result) ? result : {}), applicationId: id };
  }

  function applicationUrl(application) {
    const raw =
      application?.canonicalUrl || application?.sourceUrl || application?.jobUrl || application?.job?.applyUrl || '';
    return raw ? canonicalizeJobUrl(raw) : '';
  }

  function jobFor(payload, application) {
    const canonicalUrl = payload?.canonicalUrl || applicationUrl(application);
    const title = payload?.title || application?.jobTitle || application?.title || '';
    const company = payload?.company || application?.jobCompany || application?.companyName || application?.company || '';
    const fingerprint =
      payload?.fingerprint ||
      payload?.detection?.fingerprint ||
      application?.fingerprint ||
      (canonicalUrl ? fingerprintJob({ canonicalUrl, url: canonicalUrl, company, title }) : '');
    return { canonicalUrl, fingerprint, title, company, location: payload?.location || '' };
  }

  async function readNotesTags() {
    const stored = await extensionApi.storage.local.get(NOTES_TAGS_KEY);
    return isRecord(stored?.[NOTES_TAGS_KEY]) ? stored[NOTES_TAGS_KEY] : {};
  }

  function unsyncedFields(outbox, deadLetters, target) {
    const fields = new Set();
    for (const item of [...outbox, ...deadLetters]) {
      if (!sameTarget(item, target)) continue;
      for (const field of Object.keys(item.payload?.patch || {})) fields.add(field);
    }
    return fields;
  }

  /** Whether an edit of this field still waits for, or was refused by, the server. */
  async function isUnsynced(job, field) {
    const [outbox, deadLetters] = await Promise.all([readOutbox(), readDeadLetters()]);
    return unsyncedFields(outbox, deadLetters, targetOf(job)).has(field);
  }

  // The day the follow-up is next due, null for none, undefined when the answer does not say.
  function followUpDate(application, delivered) {
    const whole = 'nextFollowUpAt' in application || typeof application.notes === 'string';
    const next = whole ? application.nextFollowUpAt || null : delivered?.nextFollowUpAt;
    if (!next) return next;
    const days = [next, application.snoozedUntil].map((value) => Date.parse(value || ''));
    return new Date(Math.max(...days.filter(Number.isFinite))).toISOString();
  }

  /**
   * Records the server's view of an application (call inside the outbox lock).
   * Local notes, tags and the follow-up reminder follow the server unless a local
   * edit is still unsynced.
   */
  async function rememberServerApplication(job, application, { outbox = [], delivered = null } = {}) {
    const snapshot = serverSnapshot(application);
    if (!snapshot) return null;
    const target = { applicationId: snapshot.id, canonicalUrl: job?.canonicalUrl || '' };
    const unsynced = unsyncedFields(outbox, await readDeadLetters(), target);
    const key = job?.canonicalUrl;
    const known = (await recordFor(target))?.server;
    const outdated =
      known?.id === snapshot.id && Date.parse(snapshot.updatedAt) < Date.parse(known.updatedAt);
    const followUp = followUpDate(application, delivered);
    if (followUp !== undefined && !outdated && !unsynced.has('nextFollowUpAt')) {
      await alignReminder(target, followUp, { adopt: Boolean(followUp) });
    }
    if (key && !(unsynced.has('notes') && unsynced.has('tags'))) {
      const complete = typeof application.notes === 'string';
      await withStorageKeyLock(NOTES_TAGS_KEY, async () => {
        const all = await readNotesTags();
        const existing = isRecord(all[key]) ? all[key] : null;
        const localNotes = boundedText(existing?.notes, NOTES_MAX);
        const localTags = boundedStringList(existing?.tags, 16, 40);
        const pick = (field, server, fallback) => {
          if (unsynced.has(field)) return fallback;
          if (server !== undefined) return server;
          if (delivered && field in delivered) return delivered[field];
          return fallback;
        };
        const notes = boundedText(
          pick('notes', complete ? application.notes : undefined, localNotes),
          NOTES_MAX,
        );
        const tags = boundedStringList(
          pick(
            'tags',
            Array.isArray(application.tags) ? application.tags : complete ? [] : undefined,
            localTags,
          ),
          16,
          40,
        );
        if (!existing && !notes && !tags.length) return;
        if (existing && localNotes === notes && sameField('tags', localTags, tags)) return;
        all[key] = { notes, tags, updatedAt: new Date().toISOString() };
        await extensionApi.storage.local.set({ [NOTES_TAGS_KEY]: all });
      });
    }
    return { applicationId: snapshot.id, server: snapshot };
  }

  function pendingStatus(outbox, target) {
    const pending = outbox.find(
      (item) => !item?.terminal && sameTarget(item, target) && item.payload?.patch?.status,
    );
    return pending?.payload.patch.status || '';
  }

  /** Commit-side bookkeeping for a delivered patch (inside the outbox lock). */
  async function patchDelivered(operation, body, outbox) {
    const application = isRecord(body?.application) ? body.application : null;
    if (!application) return;
    const deliveredId = boundedText(application.id || body?.applicationId, 80);
    if (deliveredId) {
      deliveredApplications.delete(deliveredId);
      deliveredApplications.set(deliveredId, application);
      if (deliveredApplications.size > 20) {
        deliveredApplications.delete(deliveredApplications.keys().next().value);
      }
    }
    rebasePendingPatches(outbox, operation, application);
    const job = jobFor(operation.payload, application);
    const serverState = await rememberServerApplication(job, application, {
      outbox,
      delivered: operation.payload?.patch,
    });
    if (!job.canonicalUrl && !job.fingerprint) return;
    const target = { applicationId: serverState?.applicationId, canonicalUrl: job.canonicalUrl };
    const queuedStatus = pendingStatus(outbox, target);
    const record = await recordFor({ ...job, applicationId: serverState?.applicationId });
    const status = queuedStatus || serverState?.server.status || record?.status;
    if (!status) return;
    await cacheStatus(job, status, {
      queued: Boolean(queuedStatus),
      offline: false,
      ...(serverState || {}),
    });
  }

  // The server kept its newer notes or tags over a capture's: the local text
  // waits as a conflict for the user's choice instead of being replaced.
  async function recordCaptureConflict(job, application, conflicts) {
    const fields = conflicts.filter((field) => field === 'notes' || field === 'tags');
    const view = conflictView(application);
    if (!fields.length || !view?.id || !job.canonicalUrl) return;
    const entry = (await readNotesTags())[job.canonicalUrl];
    if (!isRecord(entry)) return;
    const mine = {};
    if (fields.includes('notes') && !sameField('notes', entry.notes, view.notes)) {
      mine.notes = boundedText(entry.notes, NOTES_MAX);
    }
    if (fields.includes('tags') && !sameField('tags', entry.tags, view.tags)) {
      mine.tags = boundedStringList(entry.tags, 16, 40);
    }
    if (!Object.keys(mine).length) return;
    const now = new Date().toISOString();
    const item = {
      id: uniqueId(),
      kind: PATCH_KIND,
      payload: {
        applicationId: view.id,
        canonicalUrl: job.canonicalUrl,
        fingerprint: job.fingerprint,
        title: job.title,
        company: job.company,
        patch: mine,
        expectedUpdatedAt: view.updatedAt,
        base: {},
      },
      attempts: 0,
      createdAt: now,
      updatedAt: now,
      terminal: true,
      terminalAt: now,
      terminalStatus: 409,
      terminalReason: 'conflict',
      lastError: 'Linear Jobs kept its newer notes. Review them in the Track tab.',
      lastErrorCode: 'conflict',
      conflict: { fields: Object.keys(mine), application: view },
    };
    const deadLetters = await readDeadLetters();
    const index = deadLetters.findIndex(
      (existing) => existing.terminalReason === 'conflict' && sameTarget(existing, item.payload),
    );
    if (index >= 0) deadLetters[index] = item;
    else if (deadLetters.length < MAX_DEAD_LETTER_ITEMS) deadLetters.push(item);
    else return;
    await writeDeadLetters(deadLetters);
  }

  // Patches queued before Linear Jobs had the row (a stage chosen for an untracked
  // role) build on the version the capture just created.
  function rebaseUnversionedPatches(outbox, canonicalUrl, snapshot) {
    let rebased = false;
    for (const [index, item] of outbox.entries()) {
      if (item?.kind !== PATCH_KIND || item.terminal || item.payload?.expectedUpdatedAt) continue;
      if (!canonicalUrl || item.payload?.canonicalUrl !== canonicalUrl) continue;
      outbox[index] = {
        ...item,
        payload: {
          ...item.payload,
          applicationId: item.payload.applicationId || snapshot.id,
          expectedUpdatedAt: snapshot.updatedAt,
          base: baseFromSnapshot(snapshot, item.payload.patch),
        },
      };
      rebased = true;
    }
    return rebased;
  }

  /** Commit-side bookkeeping for a delivered capture (inside the outbox lock). */
  async function upsertDelivered(operation, body, outbox) {
    const job = jobFor(operation.payload, body?.application);
    const conflicts = boundedStringList(body?.conflicts, 12, 40);
    if (conflicts.length) await recordCaptureConflict(job, body?.application, conflicts);
    const serverState = await rememberServerApplication(job, body?.application, { outbox });
    const rebased = serverState?.server.updatedAt
      ? rebaseUnversionedPatches(outbox, job.canonicalUrl, serverState.server)
      : false;
    return { ...(serverState || {}), conflicts, rebased };
  }

  async function settleAfterEnqueue(operation) {
    if (!isFlushing()) await flushOutbox(false).catch(() => null);
    const [outbox, deadLetters] = await Promise.all([readOutbox(), readDeadLetters()]);
    const stillQueued = outbox.find((item) => sameTarget(item, operation.payload));
    const changed = new Set(Object.keys(operation.payload?.patch || {}));
    const conflict = deadLetters.find(
      (item) =>
        item.terminalReason === 'conflict' &&
        sameTarget(item, operation.payload) &&
        (String(item.terminalAt || '') >= String(operation.createdAt || '') ||
          (item.conflict?.fields || []).some((field) => changed.has(field))),
    );
    const rejected = !stillQueued && !conflict
      ? deadLetters.find((item) => sameTarget(item, operation.payload) && item.terminalAt >= operation.createdAt)
      : null;
    return {
      queued: Boolean(stillQueued && !stillQueued.terminal),
      synced: !stillQueued && !conflict && !rejected,
      ...(conflict ? { conflict: true } : {}),
      ...(rejected ? { rejected: true, error: rejected.lastError || '' } : {}),
      outboxCount: outbox.length,
    };
  }

  async function conflictFor(job) {
    const target = targetOf(job);
    if (!target.canonicalUrl && !target.applicationId) return null;
    const deadLetters = await readDeadLetters();
    const item = deadLetters.find(
      (entry) => entry.terminalReason === 'conflict' && sameTarget(entry, target),
    );
    if (!item?.conflict) return null;
    const mine = item.payload?.patch || {};
    return {
      id: item.id,
      fields: boundedStringList(item.conflict.fields, 8, 40),
      mine: Object.fromEntries(SYNC_WAIT_FIELDS.filter((field) => field in mine).map((field) => [field, mine[field]])),
      theirs: item.conflict.application || null,
    };
  }

  async function resolveConflict(id, choice, connection) {
    if (!['mine', 'theirs', 'merge'].includes(choice)) throw new Error('Choose how to settle the conflict.');
    const settled = await withOutboxLock(async () => {
      await requireCurrentConnection(connection);
      const deadLetters = await readDeadLetters();
      const index = deadLetters.findIndex((item) => item.id === id && item.terminalReason === 'conflict');
      if (index < 0) throw new Error('That conflict was already settled.');
      const [item] = deadLetters.splice(index, 1);
      const theirs = item.conflict?.application || {};
      const job = jobFor(item.payload, theirs);
      const patch = patchForConflictChoice(item, choice);
      // The replacement write lands before the conflict leaves the dead letters,
      // so a crash in between can repeat the choice but never lose it.
      if (!patch || !Object.keys(patch).length) {
        await writeDeadLetters(deadLetters);
        await rememberServerApplication(job, theirs, { outbox: await readOutbox() });
        return { operation: null, job };
      }
      const snapshot = serverSnapshot(theirs);
      const operation = await enqueuePatchLocked(
        { ...job, applicationId: item.payload?.applicationId || snapshot?.id },
        patch,
        { expectedUpdatedAt: snapshot?.updatedAt || '', base: baseFromSnapshot(snapshot, patch) },
      );
      await writeDeadLetters(deadLetters);
      if (choice === 'theirs') await rememberServerApplication(job, theirs, { outbox: await readOutbox() });
      if ('notes' in patch || 'tags' in patch) {
        await withStorageKeyLock(NOTES_TAGS_KEY, async () => {
          const all = await readNotesTags();
          const key = job.canonicalUrl;
          if (!key) return;
          const existing = isRecord(all[key]) ? all[key] : {};
          all[key] = {
            notes: boundedText('notes' in patch ? patch.notes : existing.notes, NOTES_MAX),
            tags: 'tags' in patch ? boundedStringList(patch.tags, 16, 40) : boundedStringList(existing.tags, 16, 40),
            updatedAt: new Date().toISOString(),
          };
          await extensionApi.storage.local.set({ [NOTES_TAGS_KEY]: all });
        });
      }
      return { operation, job };
    });
    const result = settled.operation ? await settleAfterEnqueue(settled.operation) : { synced: true };
    return { ok: true, choice, ...result, ...(await currentNotes(settled.job)) };
  }

  async function currentNotes(job) {
    if (!job?.canonicalUrl) return {};
    const entry = (await readNotesTags())[job.canonicalUrl];
    return isRecord(entry)
      ? { notes: boundedText(entry.notes, NOTES_MAX), tags: boundedStringList(entry.tags, 16, 40) }
      : { notes: '', tags: [] };
  }

  function deadLetterView(item) {
    const payload = isRecord(item?.payload) ? item.payload : {};
    return {
      id: item.id,
      kind: item.kind || 'application-upsert',
      url: payload.canonicalUrl || payload.url || '',
      title: payload.title || '',
      company: payload.company || '',
      status: payload.status || payload.patch?.status || '',
      fields: item.kind === PATCH_KIND ? Object.keys(payload.patch || {}) : [],
      attempts: Number(item.attempts || 0),
      reason: item.terminalReason || '',
      httpStatus: Number(item.terminalStatus || 0),
      lastError: item.lastError || '',
      failedAt: item.terminalAt || item.updatedAt || '',
      ...(item.conflict ? { conflictFields: item.conflict.fields || [] } : {}),
    };
  }

  async function listDeadLetters() {
    return (await readDeadLetters()).map(deadLetterView);
  }

  async function deleteDeadLetter(id) {
    if (!id) return { ok: false };
    return withOutboxLock(async () => {
      const deadLetters = await readDeadLetters();
      const next = deadLetters.filter((item) => item.id !== id);
      await writeDeadLetters(next);
      return { ok: true, removed: deadLetters.length - next.length, remaining: next.length };
    });
  }

  async function clearDeadLetters() {
    return withOutboxLock(async () => {
      const removed = (await readDeadLetters()).length;
      await writeDeadLetters([]);
      return { ok: true, removed, remaining: 0 };
    });
  }

  async function exportDeadLetters() {
    const items = await readDeadLetters();
    const exported = items.map((item) => ({ ...deadLetterView(item), payload: item.payload || {} }));
    return { count: exported.length, json: JSON.stringify(exported, null, 2) };
  }

  function deliveredApplication(id) {
    return deliveredApplications.get(id) || null;
  }

  return {
    targetOf,
    knownRecord,
    isCutCopy,
    buildsOnCutNotes,
    isUnsynced,
    deliveredApplication,
    enqueuePatch,
    enqueuePatchLocked,
    deliverPatch,
    rememberServerApplication,
    patchDelivered,
    upsertDelivered,
    settleAfterEnqueue,
    conflictFor,
    resolveConflict,
    listDeadLetters,
    deleteDeadLetter,
    clearDeadLetters,
    exportDeadLetters,
  };
}
