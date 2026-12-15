import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import './tokenVaultHarness.mjs';

test('tracked-page enrichment requires opt-in, supported source, owned status, and no pending write', async () => {
  const source = await readFile(new URL('../background.js', import.meta.url), 'utf8');
  const requests = [];
  const context = vm.createContext({
    URL, Date, Map,
    catalogMatchKey: (job, settings) => settings.connectionToken + job.canonicalUrl,
    isValidatedJob: () => true,
    hasPendingWrite: async () => false,
    connectionIsCurrent: async () => true,
    uniqueId: () => 'event',
    applicationPayload: (job, status, evidence, id, options) => ({ status, evidence, ...options }),
    apiRequest: async (...args) => {
      requests.push(args);
      return { status: 'interviewing', application: { id: 'owned-application', updatedAt: '2026-12-14T10:00:00.123456Z' } };
    },
    withOutboxLock: (task) => task(),
    readOutbox: async () => [],
    normalizeStatus: (body) => body.status,
    matchFields: () => ({}),
    remembered: [],
    cached: [],
    applicationSync: {
      async rememberServerApplication(job, application) {
        context.remembered.push(application.updatedAt);
        return { applicationId: application.id, server: { id: application.id, updatedAt: application.updatedAt } };
      },
    },
    cacheStatus: async (job, status, extra) => { context.cached.push([status, extra.server.updatedAt]); },
  });
  vm.runInContext(source.slice(source.indexOf('const trackedRefreshCache ='), source.indexOf('async function inspectActiveTab()')), context);
  context.job = { canonicalUrl: 'https://boards.greenhouse.io/example/jobs/42' };
  context.status = {
    application: { id: 'owned-application' },
    status: 'interviewing',
    server: { updatedAt: '2026-12-13T09:00:00.5Z' },
  };
  context.settings = { connectionToken: 'test-token', refreshTrackedJobs: false };
  await vm.runInContext('maybeRefreshTrackedJob(job, status, settings)', context);
  assert.equal(requests.length, 0);
  context.settings.refreshTrackedJobs = true;
  await vm.runInContext('maybeRefreshTrackedJob(job, {status:"untracked"}, settings)', context);
  await vm.runInContext('maybeRefreshTrackedJob({...job,canonicalUrl:"https://www.linkedin.com/jobs/view/42"}, status, settings)', context);
  await vm.runInContext('maybeRefreshTrackedJob(job, {...status,offline:true}, settings)', context);
  assert.equal(requests.length, 0);
  context.hasPendingWrite = async () => true;
  await vm.runInContext('maybeRefreshTrackedJob(job, status, settings)', context);
  assert.equal(requests.length, 0);
  context.hasPendingWrite = async () => false;
  await vm.runInContext('maybeRefreshTrackedJob(job, status, settings)', context);
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], '/applications/by-url');
  assert.equal(requests[0][1].method, 'PUT');
  assert.equal(requests[0][1].body.refreshOnly, true);
  assert.equal(requests[0][1].body.status, 'saved');
  // The refresh tells the server which version it built on and records the new one.
  assert.equal(requests[0][1].body.observedUpdatedAt, '2026-12-13T09:00:00.5Z');
  assert.deepEqual(context.remembered, ['2026-12-14T10:00:00.123456Z']);
  assert.deepEqual(context.cached, [['interviewing', '2026-12-14T10:00:00.123456Z']]);
  await vm.runInContext('maybeRefreshTrackedJob(job, status, settings)', context);
  assert.equal(requests.length, 1);
});
