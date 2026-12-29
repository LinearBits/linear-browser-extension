import assert from 'node:assert/strict';
import test from 'node:test';
import { createUpsertAndSubmissionHandlers } from '../background-upsert.js';
import { createTabAndWatcherHandlers } from '../background-tabs.js';

const PENDING_KEY = 'pending';
const JOB = {
  title: 'Engineer',
  company: 'Acme',
  url: 'https://jobs.example.com/1',
  canonicalUrl: 'https://jobs.example.com/1',
};

function harness(overrides = {}) {
  const store = {};
  const read = [];
  const enqueued = [];
  const handlers = createUpsertAndSubmissionHandlers({
    extensionApi: {
      storage: {
        local: {
          get: async (key) => structuredClone({ [key]: store[key] }),
          set: async (values) => Object.assign(store, structuredClone(values)),
        },
      },
    },
    PENDING_KEY,
    PENDING_TTL_MS: 60_000,
    BY_URL_STATUSES: new Set(['saved', 'applied', 'in_progress']),
    ExtensionStateError: Error,
    getSettings: async () => ({}),
    requireCurrentConnection: async () => {},
    isValidatedJob: () => true,
    cachedStatus: async () => ({ status: 'untracked' }),
    cleanupStaleState: async () => {},
    getActiveTab: async () => ({ id: 99, url: 'https://elsewhere.example.com/' }),
    extractFromTab: async (tabId) => {
      read.push(tabId);
      return JOB;
    },
    setBadge: async () => {},
    withOutboxLock: (task) => task(),
    withPendingSubmissionLock: (task) => task(),
    readOutbox: async () => [],
    readDeadLetters: async () => [],
    enqueue: async (job, status) => {
      enqueued.push([job.url, status]);
      return { payload: {} };
    },
    flushOutbox: async () => ({}),
    applicationSync: {},
    getLiveSync: () => ({ handoffForTab: async () => null }),
    getFeatures: () => ({ recordActivity: async () => {}, forgetActivity: async () => {} }),
    ...overrides,
  });
  return { ...handlers, store, read, enqueued };
}

test('a fast confirmation can use the validated posting from the same form document', async () => {
  let reading = true;
  const extractFromTab = async () => {
    if (!reading) throw new Error('The form document navigated away.');
    return JOB;
  };
  const api = harness({ extractFromTab });
  const { handleWatcher } = createTabAndWatcherHandlers({
    ...api,
    extractFromTab,
    aiApplyRunner: { isRunnerTab: () => false },
    capture: { mayTrack: () => true, mayRecordApplied: () => true },
    setBadge: async () => {},
  });
  const sender = { tab: { id: 5 }, frameId: 0, documentId: 'form' };
  const signal = { likelyApplication: true, url: JOB.url };
  await handleWatcher({ ...signal, action: 'watcher:inProgress' }, sender);
  reading = false;
  const submit = handleWatcher({ ...signal, action: 'watcher:submission' }, sender);
  const confirmation = handleWatcher({
    action: 'watcher:ready',
    successCandidate: true,
    url: JOB.url + '/thanks',
  }, { ...sender, documentId: 'confirmation' });
  assert.equal((await submit).detected, true);
  assert.equal((await confirmation).applied, true);
  assert.deepEqual(api.enqueued, [[JOB.url, 'in_progress'], [JOB.url, 'applied']]);

  reading = true;
  await handleWatcher({ ...signal, action: 'watcher:inProgress' }, sender);
  reading = false;
  const other = await handleWatcher({ ...signal, action: 'watcher:submission' }, { ...sender, documentId: 'other' });
  assert.equal(other.detected, false);
});

test('a submission that could not be saved is kept for the next success signal', async () => {
  let broken = true;
  const { store, enqueued, ...api } = harness({
    getSettings: async () => {
      if (broken) throw new Error('storage unavailable');
      return {};
    },
  });
  await api.storePendingSubmission(5, 0, JOB, { url: JOB.url });
  await assert.rejects(api.resolveSubmission(5, 0, true, JOB.url), /storage unavailable/);
  assert.equal(Object.values(store[PENDING_KEY]).length, 1);
  broken = false;
  const result = await api.resolveSubmission(5, 0, true, JOB.url);
  assert.equal(result.applied, true);
  assert.deepEqual(enqueued, [[JOB.url, 'applied']]);
  assert.deepEqual(store[PENDING_KEY], {});
});

test('a failed save does not replace a newer submission from the same form', async () => {
  let api;
  const newer = { ...JOB, title: 'Designer' };
  api = harness({
    getSettings: async () => {
      await api.storePendingSubmission(5, 0, newer, { url: JOB.url });
      throw new Error('storage unavailable');
    },
  });
  await api.storePendingSubmission(5, 0, JOB, { url: JOB.url });
  await assert.rejects(api.resolveSubmission(5, 0, true, JOB.url));
  assert.deepEqual(Object.values(api.store[PENDING_KEY]).map(({ job }) => job.title), ['Designer']);
});

test('in-progress is recorded for the filled tab, not the one in front', async () => {
  const api = harness();
  assert.deepEqual(await api.markTabInProgressIfEligible(JOB.url, 'autofill', 5), {
    detected: true,
    status: 'in_progress',
  });
  assert.deepEqual(api.read, [5]);
});
