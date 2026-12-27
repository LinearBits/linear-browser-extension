import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackgroundFeatures } from '../background-features.js';

test('profile switch blocks local edits, untracked notes stay local and reminders settle outside the lock', async () => {
  const storage = {};
  const events = [];
  let current = false;
  let locked = false;
  const actions = createBackgroundFeatures({
    NOTES_TAGS_KEY: 'notes', REMINDERS_KEY: 'reminders', REMINDER_ALARM_PREFIX: 'at:',
    getSettings: async () => ({}), connectionIsCurrent: async () => current,
    readStatusCache: async () => ({}), readOutbox: async () => [],
    withOutboxLock: async (task) => {
      locked = true;
      try { return await task(); } finally { locked = false; }
    },
    extensionApi: {
      storage: { local: { get: async () => storage, set: async (changes) => Object.assign(storage, changes) } },
      alarms: { create: (k) => events.push(['create', k]), clear: (k) => events.push(['clear', k]) },
    },
    applicationSync: {
      isCutCopy: async () => false,
      enqueuePatchLocked: async (_, patch) => {
        assert.equal(locked, true);
        events.push(patch);
        return patch;
      },
      settleAfterEnqueue: async () => {
        assert.equal(locked, false);
        return { queued: true };
      },
    },
  });
  await assert.rejects(actions.saveJobNotesTags('a', 'note', []), /connection changed/);
  assert.deepEqual(storage, {});
  current = true;
  await actions.saveJobNotesTags('a', 'note', []);
  assert.equal(storage.notes.a.notes, 'note');
  const target = new Date(Date.now() + 60000).toISOString();
  const job = { applicationId: 'tracked', fingerprint: 'b' };
  assert.equal((await actions.setFollowUpReminder(job, target)).queued, true);
  assert.equal((await actions.clearFollowUpReminder(job)).queued, true);
  assert.deepEqual(events, [
    ['create', 'at:b'], { nextFollowUpAt: target }, ['clear', 'at:b'], { nextFollowUpAt: null },
  ]);
});
