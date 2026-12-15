import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESCRIPTION_MAX_BYTES,
  PAYLOAD_MAX_BYTES,
  RETRY_PAYLOAD_MAX_BYTES,
  coalescePatchOperation,
  fitPayloadBudget,
  mergePatchConflict,
  parseRetryAfter,
  patchForConflictChoice,
  resolvePatchConflict,
  serverSnapshot,
  baseFromSnapshot,
  shrinkPayloadForRetry,
  truncateUtf8,
  utf8ByteLength,
} from '../background-sync-model.js';

const bytes = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
// 3 bytes per character in UTF-8: a CJK posting outgrows a character-based cap.
const cjk = (count) => '職務内容と応募資格'.repeat(Math.ceil(count / 9)).slice(0, count);

test('truncateUtf8 cuts on code points, never inside a character', () => {
  assert.equal(truncateUtf8('a😀b', 4), 'a');
  assert.equal(truncateUtf8('a😀b', 5), 'a😀');
  assert.equal(truncateUtf8('職務内容', 7), '職務');
  assert.equal(truncateUtf8('plain', 100), 'plain');
  assert.equal(utf8ByteLength(truncateUtf8(cjk(30_000), DESCRIPTION_MAX_BYTES)) <= DESCRIPTION_MAX_BYTES, true);
});

test('a CJK capture fits the byte budget: description capped at 56 KiB, body under 240 KiB', () => {
  const payload = fitPayloadBudget({
    url: 'https://jobs.example.jp/job/1',
    title: 'バックエンドエンジニア',
    description: cjk(20_000),
    snapshot: cjk(24_000),
    notes: cjk(5_000),
  });
  assert.ok(utf8ByteLength(payload.description) <= DESCRIPTION_MAX_BYTES);
  assert.ok(utf8ByteLength(payload.description) > DESCRIPTION_MAX_BYTES - 3);
  assert.ok(payload.description.startsWith('職務内容'));
  assert.equal(payload.snapshot.length, 24_000, 'the snapshot stays while the body fits');
  assert.ok(bytes(payload) <= PAYLOAD_MAX_BYTES);
});

test('over budget the snapshot goes first, then the description shrinks', () => {
  const snapshotOnly = fitPayloadBudget(
    { description: cjk(10_000), snapshot: cjk(24_000) },
    { maxBytes: 64 * 1024 },
  );
  assert.equal('snapshot' in snapshotOnly, false);
  assert.equal(snapshotOnly.description.length, 10_000);

  const both = fitPayloadBudget({ description: cjk(20_000), snapshot: cjk(24_000) }, { maxBytes: 20 * 1024 });
  assert.equal('snapshot' in both, false);
  assert.ok(bytes(both) <= 20 * 1024);
  assert.ok(both.description.length > 6_000);
});

test('a 413 retry sends a smaller capture without the snapshot or post', () => {
  const original = { description: cjk(20_000), snapshot: cjk(24_000), post: { text: 'x' }, title: 'Role' };
  const smaller = shrinkPayloadForRetry(original);
  assert.ok(bytes(smaller) <= RETRY_PAYLOAD_MAX_BYTES);
  assert.equal('snapshot' in smaller, false);
  assert.equal('post' in smaller, false);
  assert.equal(original.snapshot.length, 24_000, 'the queued payload is untouched');
});

test('Retry-After accepts seconds or an HTTP date and is capped at a day', () => {
  const now = Date.parse('2026-12-14T10:00:00Z');
  assert.equal(parseRetryAfter('120', now), 120_000);
  assert.equal(parseRetryAfter('Mon, 14 Dec 2026 10:05:00 GMT', now), 300_000);
  assert.equal(parseRetryAfter('Mon, 14 Dec 2026 09:00:00 GMT', now), 0);
  assert.equal(parseRetryAfter('soon', now), 0);
  assert.equal(parseRetryAfter('', now), 0);
  assert.equal(parseRetryAfter('999999', now), 24 * 60 * 60 * 1000);
});

const baseRow = {
  id: 'app-1',
  updatedAt: '2026-12-14T08:00:00.123456Z',
  status: 'applied',
  notes: 'Server note',
  tags: ['remote'],
  nextFollowUpAt: null,
  nextAction: '',
};

test('three-way merge keeps edits to fields only one side changed', () => {
  const base = baseFromSnapshot(serverSnapshot(baseRow), { notes: '', tags: [], status: '' });
  const theirs = { ...baseRow, tags: ['remote', 'onsite'], updatedAt: '2026-12-14T09:00:00Z' };
  const merged = mergePatchConflict(
    { notes: 'Mine', tags: ['remote', 'referral'], status: 'interviewing' },
    base,
    theirs,
  );
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(merged.patch, {
    notes: 'Mine',
    tags: ['remote', 'onsite', 'referral'],
    status: 'interviewing',
  });

  // A field this browser left alone takes the server's newer value.
  const untouched = mergePatchConflict({ notes: 'Server note' }, base, { ...baseRow, notes: 'Newer' });
  assert.deepEqual(untouched, { patch: {}, conflicts: [] });

  const clash = mergePatchConflict({ notes: 'Mine' }, base, { ...baseRow, notes: 'Recruiter called' });
  assert.deepEqual(clash.conflicts, ['notes']);
});

test('a 409 retries once rebased on the server row, or parks as a conflict', () => {
  const operation = {
    id: 'op-1',
    kind: 'application-patch',
    payload: {
      applicationId: 'app-1',
      canonicalUrl: 'https://jobs.example.com/job/1',
      patch: { tags: ['remote', 'referral'] },
      expectedUpdatedAt: baseRow.updatedAt,
      base: baseFromSnapshot(serverSnapshot(baseRow), { tags: [] }),
    },
  };
  const theirs = { ...baseRow, tags: ['remote', 'onsite'], updatedAt: '2026-12-14T09:00:00.000001Z' };
  const { retry } = resolvePatchConflict(operation, theirs);
  assert.notEqual(retry.id, 'op-1');
  assert.equal(retry.payload.expectedUpdatedAt, '2026-12-14T09:00:00.000001Z');
  assert.deepEqual(retry.payload.patch.tags, ['remote', 'onsite', 'referral']);
  assert.deepEqual(retry.payload.base.tags, ['remote', 'onsite']);

  const conflicted = resolvePatchConflict(
    { ...operation, payload: { ...operation.payload, patch: { notes: 'Mine' }, base: { notesHash: serverSnapshot(baseRow).notesHash } } },
    { ...baseRow, notes: 'Recruiter called' },
  );
  assert.deepEqual(conflicted.conflict.conflict.fields, ['notes']);
  assert.equal(conflicted.conflict.conflict.application.notes, 'Recruiter called');
  assert.deepEqual(resolvePatchConflict({ ...operation, payload: { ...operation.payload, patch: { tags: ['remote'] } } }, baseRow), {
    resolved: true,
  });
});

test('queued patches for one application merge and keep the oldest server version', () => {
  const first = {
    id: 'a',
    kind: 'application-patch',
    payload: { applicationId: 'app-1', patch: { notes: 'One' }, expectedUpdatedAt: 'v1', base: { notesHash: 'h1' } },
  };
  const second = {
    id: 'b',
    kind: 'application-patch',
    payload: { applicationId: 'app-1', patch: { notes: 'Two', status: 'offer' }, expectedUpdatedAt: 'v2', base: { notesHash: 'h2', status: 'applied' } },
  };
  const merged = coalescePatchOperation(first, second);
  assert.notEqual(merged.id, 'a');
  assert.deepEqual(merged.payload.patch, { notes: 'Two', status: 'offer' });
  assert.equal(merged.payload.expectedUpdatedAt, 'v1');
  assert.deepEqual(merged.payload.base, { notesHash: 'h1', status: 'applied' });
});

test('a follow-up date the server snapshot stored as epoch ms still compares equal (Phase 1 review #1)', () => {
  const at = '2026-12-20T09:00:00.000Z';
  const snapshot = serverSnapshot({ ...baseRow, nextFollowUpAt: at });
  const base = baseFromSnapshot(snapshot, { nextFollowUpAt: '' });
  assert.equal(typeof base.nextFollowUpAt, 'number');
  // Only this browser moved the date: no conflict, the edit goes through.
  const mineOnly = mergePatchConflict({ nextFollowUpAt: '2026-12-22T09:00:00.000Z' }, base, { ...baseRow, nextFollowUpAt: at });
  assert.deepEqual(mineOnly, { patch: { nextFollowUpAt: '2026-12-22T09:00:00.000Z' }, conflicts: [] });
  // Only the server moved it: this browser's stale copy yields.
  const theirsOnly = mergePatchConflict({ nextFollowUpAt: at }, base, { ...baseRow, nextFollowUpAt: '2026-12-25T09:00:00.000Z' });
  assert.deepEqual(theirsOnly, { patch: {}, conflicts: [] });
});

test('settling a conflict keeps the fields that merged cleanly, and Combine never repeats shared text (Phase 1 review #2, #12)', () => {
  const deadLetter = {
    payload: { patch: { notes: 'orig\nmine', status: 'interviewing', tags: ['remote'] } },
    conflict: { fields: ['notes'], application: { ...baseRow, notes: 'orig\nweb', tags: ['onsite'] } },
  };
  assert.deepEqual(patchForConflictChoice(deadLetter, 'theirs'), { status: 'interviewing', tags: ['remote'] });
  assert.equal(patchForConflictChoice({ ...deadLetter, payload: { patch: { notes: 'x' } } }, 'theirs'), null);
  const combined = patchForConflictChoice(deadLetter, 'merge');
  assert.equal(combined.notes, 'orig\nweb\n\nmine');
  assert.equal(combined.status, 'interviewing');
  assert.deepEqual(combined.tags, ['onsite', 'remote']);
  const appended = { ...deadLetter, payload: { patch: { notes: 'orig\nweb\nmore' } } };
  assert.equal(patchForConflictChoice(appended, 'merge').notes, 'orig\nweb\nmore');
  const unrelated = { ...deadLetter, payload: { patch: { notes: 'Mine' } } };
  assert.equal(patchForConflictChoice(unrelated, 'merge').notes, 'orig\nweb\n\nMine');
});
