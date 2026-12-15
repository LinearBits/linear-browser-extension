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
