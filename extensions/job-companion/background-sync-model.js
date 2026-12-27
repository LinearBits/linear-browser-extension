import {
  boundedStringList,
  boundedText,
  isRecord,
  shortHash,
  uniqueId,
  validLifecycleStatus,
} from './background-helpers.js';

export const PAYLOAD_MAX_BYTES = 240 * 1024;
export const DESCRIPTION_MAX_BYTES = 56 * 1024;
export const RETRY_PAYLOAD_MAX_BYTES = 60 * 1024;
export const RETRY_DESCRIPTION_MAX_BYTES = 16 * 1024;
export const RETRY_AFTER_MAX_MS = 24 * 60 * 60 * 1000;
export const PATCH_KIND = 'application-patch';
// What Linear Jobs keeps of an application's notes. Earlier versions kept 5,000 characters.
export const NOTES_MAX = 20_000;
export const EARLIER_NOTES_MAX = 5_000;
// No row has this version, so the server answers with its own copy instead of writing.
const ASK_FIRST_VERSION = new Date(0).toISOString();
const MERGE_FIELDS = new Set(['notes', 'tags', 'status', 'nextFollowUpAt', 'nextAction']);
const MAX_AUTO_MERGES = 2;

function utf8CharBytes(codePoint) {
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
}

export function utf8ByteLength(value) {
  return new TextEncoder().encode(String(value ?? '')).length;
}

export function truncateUtf8(value, maxBytes) {
  const text = String(value ?? '');
  const limit = Math.max(0, Math.floor(Number(maxBytes) || 0));
  if (text.length <= limit / 3 || utf8ByteLength(text) <= limit) return text;
  let used = 0;
  let end = 0;
  for (const char of text) {
    const size = utf8CharBytes(char.codePointAt(0));
    if (used + size > limit) break;
    used += size;
    end += char.length;
  }
  return text.slice(0, end);
}

function payloadBytes(payload) {
  return utf8ByteLength(JSON.stringify(payload));
}

// The API caps a capture at 256 KiB. The snapshot goes first, then the
// description shrinks until the whole body fits.
export function fitPayloadBudget(
  payload,
  { maxBytes = PAYLOAD_MAX_BYTES, descriptionBytes = DESCRIPTION_MAX_BYTES } = {},
) {
  if (!isRecord(payload)) return payload;
  if (typeof payload.description === 'string') {
    payload.description = truncateUtf8(payload.description, descriptionBytes);
  }
  let size = payloadBytes(payload);
  if (size <= maxBytes) return payload;
  delete payload.snapshot;
  size = payloadBytes(payload);
  while (size > maxBytes && payload.description) {
    const current = utf8ByteLength(payload.description);
    payload.description = truncateUtf8(payload.description, Math.max(0, current - (size - maxBytes) - 16));
    size = payloadBytes(payload);
  }
  return payload;
}

export function shrinkPayloadForRetry(payload) {
  const smaller = structuredClone(payload);
  delete smaller.snapshot;
  if (isRecord(smaller.post)) delete smaller.post;
  return fitPayloadBudget(smaller, {
    maxBytes: RETRY_PAYLOAD_MAX_BYTES,
    descriptionBytes: RETRY_DESCRIPTION_MAX_BYTES,
  });
}

export function parseRetryAfter(value, now = Date.now()) {
  const text = String(value ?? '').trim();
  if (!text) return 0;
  if (/^\d+$/.test(text)) return Math.min(Number(text) * 1000, RETRY_AFTER_MAX_MS);
  const at = Date.parse(text);
  if (!Number.isFinite(at)) return 0;
  return Math.min(Math.max(0, at - now), RETRY_AFTER_MAX_MS);
}

export function patchKey(payload) {
  const url = boundedText(payload?.canonicalUrl, 2048);
  if (url) return `patch:${url}`;
  const id = boundedText(payload?.applicationId, 80);
  return id ? `patch:id:${id}` : '';
}

export function samePatchTarget(left, right) {
  const a = isRecord(left) ? left : {};
  const b = isRecord(right) ? right : {};
  if (a.applicationId && b.applicationId) return a.applicationId === b.applicationId;
  return Boolean(a.canonicalUrl) && a.canonicalUrl === b.canonicalUrl;
}

export function normalizeNotes(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeInstant(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const at = Date.parse(String(value));
  return Number.isFinite(at) ? at : null;
}

/**
 * What the extension last saw on the server. Notes are kept as a hash: a
 * three-way merge only needs to know whether they changed.
 */
export function serverSnapshot(application) {
  if (!isRecord(application)) return null;
  const id = boundedText(application.id, 80);
  if (!id) return null;
  return {
    id,
    updatedAt: typeof application.updatedAt === 'string' ? application.updatedAt : '',
    status: validLifecycleStatus(application.status),
    notesHash: shortHash(normalizeNotes(application.notes)),
    tags: boundedStringList(application.tags, 16, 40),
    nextFollowUpAt: normalizeInstant(application.nextFollowUpAt),
    nextAction: boundedText(application.nextAction, 240),
  };
}

export function conflictView(application) {
  if (!isRecord(application)) return null;
  return {
    id: boundedText(application.id, 80),
    updatedAt: typeof application.updatedAt === 'string' ? application.updatedAt : '',
    status: validLifecycleStatus(application.status),
    notes: boundedText(application.notes, NOTES_MAX),
    tags: boundedStringList(application.tags, 16, 40),
    nextFollowUpAt: application.nextFollowUpAt || null,
    nextAction: boundedText(application.nextAction, 240),
  };
}

export function baseFromSnapshot(snapshot, fields) {
  if (!isRecord(snapshot)) return {};
  const base = {};
  for (const field of Object.keys(fields || {})) {
    if (field === 'notes') base.notesHash = snapshot.notesHash;
    else if (MERGE_FIELDS.has(field) && field in snapshot) base[field] = snapshot[field];
  }
  return base;
}

/** Turns a patch into a question: the person sees both texts and chooses. */
export function askBeforeWritingNotes(payload) {
  const { notesHash: _unknown, ...base } = payload.base;
  return { ...payload, base, expectedUpdatedAt: ASK_FIRST_VERSION };
}

function hasBase(base, field) {
  if (!isRecord(base)) return false;
  return field === 'notes' ? typeof base.notesHash === 'string' : field in base;
}

function baseEquals(base, field, value) {
  if (field === 'notes') return base.notesHash === shortHash(normalizeNotes(value));
  return sameField(field, base[field], value);
}

function sameTags(left, right) {
  const a = boundedStringList(left, 16, 40).map((tag) => tag.toLowerCase()).sort();
  const b = boundedStringList(right, 16, 40).map((tag) => tag.toLowerCase()).sort();
  return a.length === b.length && a.every((tag, index) => tag === b[index]);
}

export function sameField(field, left, right) {
  if (field === 'tags') return sameTags(left, right);
  if (field === 'nextFollowUpAt') return normalizeInstant(left) === normalizeInstant(right);
  if (field === 'notes') return normalizeNotes(left) === normalizeNotes(right);
  return String(left ?? '') === String(right ?? '');
}

export function mergeTags(base, mine, theirs) {
  const baseSet = new Set(boundedStringList(base, 16, 40).map((tag) => tag.toLowerCase()));
  const mineList = boundedStringList(mine, 16, 40);
  const mineSet = new Set(mineList.map((tag) => tag.toLowerCase()));
  const removed = new Set([...baseSet].filter((tag) => !mineSet.has(tag)));
  const merged = boundedStringList(theirs, 16, 40).filter((tag) => !removed.has(tag.toLowerCase()));
  const present = new Set(merged.map((tag) => tag.toLowerCase()));
  for (const tag of mineList) {
    if (!baseSet.has(tag.toLowerCase()) && !present.has(tag.toLowerCase())) merged.push(tag);
  }
  return merged.slice(0, 16);
}

/**
 * Three-way merge of a queued patch against the server's current row.
 * A field conflicts only when both sides changed it to different values.
 */
export function mergePatchConflict(patch, base, theirs) {
  const merged = {};
  const conflicts = [];
  const server = isRecord(theirs) ? theirs : {};
  for (const [field, mine] of Object.entries(isRecord(patch) ? patch : {})) {
    if (!MERGE_FIELDS.has(field)) {
      merged[field] = mine;
      continue;
    }
    const theirValue = field === 'tags' ? server.tags || [] : server[field];
    if (sameField(field, mine, theirValue)) continue;
    if (hasBase(base, field)) {
      if (baseEquals(base, field, theirValue)) {
        merged[field] = mine;
        continue;
      }
      if (baseEquals(base, field, mine)) continue;
      if (field === 'tags') {
        merged.tags = mergeTags(base.tags, mine, theirValue);
        continue;
      }
    }
    merged[field] = mine;
    conflicts.push(field);
  }
  return { patch: merged, conflicts };
}

export function coalescePatchOperation(existing, incoming) {
  const before = isRecord(existing?.payload) ? existing.payload : {};
  const after = isRecord(incoming?.payload) ? incoming.payload : {};
  const payload = {
    ...before,
    ...Object.fromEntries(Object.entries(after).filter(([, value]) => value !== '' && value != null)),
    patch: { ...(before.patch || {}), ...(after.patch || {}) },
    base: { ...(after.base || {}), ...(before.base || {}) },
    expectedUpdatedAt:
      after.expectedUpdatedAt === ASK_FIRST_VERSION
        ? ASK_FIRST_VERSION
        : before.expectedUpdatedAt || after.expectedUpdatedAt || '',
  };
  const authenticationPaused = existing?.paused && existing.pauseReason === 'authentication';
  const terminal = Boolean(existing?.terminal);
  return {
    ...existing,
    id: uniqueId(),
    kind: PATCH_KIND,
    payload,
    terminal,
    paused: authenticationPaused,
    pauseReason: authenticationPaused ? 'authentication' : '',
    nextAttemptAt: authenticationPaused || terminal ? null : 0,
    lastBackoffMs: authenticationPaused || terminal ? existing.lastBackoffMs : 0,
    lastError: authenticationPaused || terminal ? existing.lastError : '',
    lastErrorCode: authenticationPaused || terminal ? existing.lastErrorCode : '',
    ...(incoming?.conflict ? { conflict: incoming.conflict } : {}),
    coalescedCount: Math.max(0, Number(existing?.coalescedCount || 0)) + 1,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * After a patch lands, queued patches for the same row that were based on the
 * same server version now build on the version it produced.
 */
export function rebasePendingPatches(outbox, delivered, application) {
  const snapshot = serverSnapshot(application);
  if (!snapshot?.updatedAt) return false;
  const expected = delivered?.payload?.expectedUpdatedAt || '';
  let changed = false;
  for (const [index, operation] of outbox.entries()) {
    if (operation?.kind !== PATCH_KIND || operation.terminal || operation.id === delivered.id) continue;
    if (!samePatchTarget(operation.payload, delivered.payload)) continue;
    if ((operation.payload.expectedUpdatedAt || '') !== expected) continue;
    outbox[index] = {
      ...operation,
      payload: {
        ...operation.payload,
        applicationId: operation.payload.applicationId || snapshot.id,
        expectedUpdatedAt: snapshot.updatedAt,
        base: baseFromSnapshot(snapshot, operation.payload.patch),
      },
    };
    changed = true;
  }
  return changed;
}

/** Decides what a 409 conflict does to a queued patch. */
export function resolvePatchConflict(operation, application, now = new Date().toISOString()) {
  const view = conflictView(application);
  const snapshot = serverSnapshot(application);
  const { patch, conflicts } = mergePatchConflict(
    operation.payload?.patch,
    operation.payload?.base,
    view,
  );
  if (!conflicts.length && !Object.keys(patch).length) return { resolved: true };
  const merges = Number(operation.autoMerges || 0);
  if (!conflicts.length && merges < MAX_AUTO_MERGES && snapshot?.updatedAt) {
    return {
      retry: {
        ...operation,
        id: uniqueId(),
        autoMerges: merges + 1,
        payload: {
          ...operation.payload,
          applicationId: operation.payload.applicationId || snapshot.id,
          patch,
          expectedUpdatedAt: snapshot.updatedAt,
          base: baseFromSnapshot(snapshot, patch),
        },
        nextAttemptAt: 0,
        updatedAt: now,
      },
    };
  }
  return {
    conflict: {
      ...operation,
      payload: { ...operation.payload, patch },
      conflict: { fields: conflicts.length ? conflicts : Object.keys(patch), application: view },
    },
  };
}

/** "orig\nweb" + "orig\nmine" → "orig\nweb\n\nmine": lines both sides kept from the base appear once. */
function combineNotes(server, ours) {
  if (!server || server === ours) return ours;
  if (!ours) return server;
  const serverLines = server.split('\n');
  const ourLines = ours.split('\n');
  let shared = 0;
  while (shared < serverLines.length && shared < ourLines.length && serverLines[shared] === ourLines[shared]) {
    shared += 1;
  }
  if (shared === ourLines.length) return server;
  if (shared === serverLines.length) return ours;
  return `${server}\n\n${ourLines.slice(shared).join('\n').trim()}`;
}

/**
 * The patch to queue when the user settles a conflict from the Track tab.
 * Fields that merged cleanly ride along whichever side wins the conflict.
 */
export function patchForConflictChoice(deadLetter, choice) {
  const theirs = deadLetter?.conflict?.application || {};
  const mine = isRecord(deadLetter?.payload?.patch) ? deadLetter.payload.patch : {};
  if (choice === 'theirs') {
    const contested = new Set(Array.isArray(deadLetter?.conflict?.fields) ? deadLetter.conflict.fields : Object.keys(mine));
    const merged = Object.fromEntries(Object.entries(mine).filter(([field]) => !contested.has(field)));
    return Object.keys(merged).length ? merged : null;
  }
  if (choice !== 'merge') return { ...mine };
  const combined = { ...mine };
  if ('notes' in mine) {
    combined.notes = boundedText(
      combineNotes(normalizeNotes(theirs.notes), normalizeNotes(mine.notes)),
      NOTES_MAX,
    );
  }
  if ('tags' in mine) combined.tags = boundedStringList([...(theirs.tags || []), ...(mine.tags || [])], 16, 40);
  return combined;
}
