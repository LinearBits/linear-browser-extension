import test from 'node:test';
import assert from 'node:assert/strict';
import { queueOperation } from '../background-outbox-ops.js';
import { PATCH_KIND } from '../background-sync-model.js';

const limits = {
  MAX_OUTBOX_ITEMS: 1,
  ExtensionStateError: class extends Error {
    constructor(message, code, status) {
      super(message);
      Object.assign(this, { code, status });
    }
  },
};

for (const kind of [PATCH_KIND, 'application-upsert']) {
  test(`${kind} merges at capacity, refuses new targets and preserves retry state`, () => {
    const list = [];
    const save = (id, title) => queueOperation(list, {
      kind, payload: { applicationId: id, canonicalUrl: 'https://example.com/' + id, title, patch: { notes: title } },
    }, limits);
    const first = save('a', 'first');
    assert.equal(first.attempts, 0);
    assert.equal(first.createdAt, first.updatedAt);
    Object.assign(first, { paused: true, pauseReason: 'authentication' });
    const merged = save('a', 'later');
    assert.equal(merged.paused, true);
    assert.equal(merged.coalescedCount, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(list)), [JSON.parse(JSON.stringify(merged))]);
    assert.throws(() => save('b', 'other'), { code: 'outbox_full', status: 507 });
    if (kind === PATCH_KIND) {
      merged.terminal = true;
      assert.throws(() => save('a', 'again'), { code: 'outbox_full' });
    }
    assert.deepEqual(list, [merged]);
  });
}

test('a résumé chosen while offline replaces the earlier choice and its version', () => {
  const list = [];
  const save = (payload) =>
    queueOperation(list, { kind: 'application-upsert', payload: { canonicalUrl: 'https://example.com/a', ...payload } }, limits);
  save({ resumeId: 'r1', resumeVariantId: 'v1', resumeChosen: true });
  const { payload } = save({ resumeId: 'r2', resumeChosen: true });
  assert.equal(payload.resumeId, 'r2');
  assert.equal('resumeVariantId' in payload, false);
  assert.equal(save({ title: 'Engineer' }).payload.resumeId, 'r2');
});
