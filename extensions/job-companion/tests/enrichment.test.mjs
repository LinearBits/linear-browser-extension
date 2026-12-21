import test from 'node:test';
import assert from 'node:assert/strict';
import { createStatusLookup } from '../background-lookup.js';
import './tokenVaultHarness.mjs';

test('tracked-page enrichment requires opt-in, supported source, owned status, and no pending write', async () => {
  const requests = [];
  const remembered = [];
  const cached = [];
  let pendingWrite = false;
  const { maybeRefreshTrackedJob } = createStatusLookup({
    isValidatedJob: () => true,
    hasPendingWrite: async () => pendingWrite,
    connectionIsCurrent: async () => true,
    applicationPayload: (job, status, evidence, id, options) => ({ status, evidence, ...options }),
    apiRequest: async (...args) => {
      requests.push(args);
      return { status: 'interviewing', application: { id: 'owned-application', updatedAt: '2026-12-14T10:00:00.123456Z' } };
    },
    withOutboxLock: (task) => task(),
    readOutbox: async () => [],
    applicationSync: {
      async rememberServerApplication(job, application) {
        remembered.push(application.updatedAt);
        return { applicationId: application.id, server: { id: application.id, updatedAt: application.updatedAt } };
      },
    },
    cacheStatus: async (job, status, extra) => { cached.push([status, extra.server.updatedAt]); },
  });
  const job = { canonicalUrl: 'https://boards.greenhouse.io/example/jobs/42' };
  const status = {
    application: { id: 'owned-application' },
    status: 'interviewing',
    server: { updatedAt: '2026-12-13T09:00:00.5Z' },
  };
  const settings = { connectionToken: 'test-token', refreshTrackedJobs: false };
  await maybeRefreshTrackedJob(job, status, settings);
  assert.equal(requests.length, 0);
  settings.refreshTrackedJobs = true;
  await maybeRefreshTrackedJob(job, { status: 'untracked' }, settings);
  await maybeRefreshTrackedJob({ ...job, canonicalUrl: 'https://www.linkedin.com/jobs/view/42' }, status, settings);
  await maybeRefreshTrackedJob(job, { ...status, offline: true }, settings);
  assert.equal(requests.length, 0);
  pendingWrite = true;
  await maybeRefreshTrackedJob(job, status, settings);
  assert.equal(requests.length, 0);
  pendingWrite = false;
  await maybeRefreshTrackedJob(job, status, settings);
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/applications/by-url');
  assert.equal(requests[0][1].method, 'PUT');
  assert.equal(requests[0][1].body.refreshOnly, true);
  assert.equal(requests[0][1].body.status, 'saved');
  // The refresh tells the server which version it built on and records the new one.
  assert.equal(requests[0][1].body.observedUpdatedAt, '2026-12-13T09:00:00.5Z');
  assert.deepEqual(remembered, ['2026-12-14T10:00:00.123456Z']);
  assert.deepEqual(cached, [['interviewing', '2026-12-14T10:00:00.123456Z']]);
  await maybeRefreshTrackedJob(job, status, settings);
  assert.equal(requests.length, 1);
});
