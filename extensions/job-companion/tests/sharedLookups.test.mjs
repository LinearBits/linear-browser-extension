import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharedRequests } from '../background-page-read.js';
import { changesApplications } from '../background-lookup.js';
import { JOB_URL, PAGE, application, server, settings, startBackground } from './backgroundExtensionHarness.mjs';

const TAB = { id: 9, windowId: 3, url: JOB_URL, title: 'Engineer at Acme', active: true, status: 'complete' };
const JOB = {
  url: JOB_URL,
  canonicalUrl: JOB_URL,
  title: 'Engineer',
  company: 'Acme',
  description: 'Build and run the platform that every Acme product team depends on, day and night.',
  ats: 'greenhouse',
  externalId: '1',
  detection: { method: 'json-ld', confidence: 0.95 },
};
const OVERLAY = { id: 'linear-job-extension', frameId: 0, tab: TAB, url: JOB_URL };

test('requests are shared while they run, and kept only for callers that accept a recent answer', async () => {
  const shared = createSharedRequests(40);
  let started = 0;
  const start = async () => {
    const turn = ++started;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return turn;
  };
  assert.deepEqual(await Promise.all([shared.run('a', start), shared.run('a', start)]), [1, 1]);
  assert.equal(await shared.run('a', start, { recent: true }), 1);
  assert.equal(await shared.run('a', start), 2, 'a finished answer is not reused by default');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await shared.run('a', start, { recent: true }), 3, 'a recent answer expires');

  const before = shared.run('a', start);
  shared.clear();
  const after = shared.run('a', start, { recent: true });
  assert.notEqual(await before, await after, 'a request from before a write is not shared after it');
  await assert.rejects(shared.run('b', () => Promise.reject(new Error('gone'))), /gone/);
});

test('only requests that can change an application drop the shared answers', () => {
  for (const [path, method] of [
    ['/applications/status', 'POST'],
    ['/applications/batch-status', 'POST'],
    ['/catalog/match', 'POST'],
    ['/job-fit', 'POST'],
    ['/applications?limit=5', 'GET'],
    ['/bootstrap', undefined],
  ])
    assert.equal(changesApplications(path, method), false, path);
  for (const [path, method] of [
    ['/applications/by-url', 'PUT'],
    ['/applications/app-1', 'PATCH'],
    ['/applications/app-1', 'DELETE'],
    ['/follow-ups/act', 'POST'],
  ])
    assert.equal(changesApplications(path, method), true, path);
});

test('overlapping page states share one lookup; a write or a change in Linear Jobs asks again', async (t) => {
  let status = 'untracked';
  const { fetch, calls } = server({
    'POST /applications/status': async () => {
      const answer = status;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return [
        200,
        answer === 'untracked'
          ? { tracked: false, status: answer }
          : { tracked: true, status: answer, application: application('app-1', { status: answer }) },
      ];
    },
    'POST /catalog/match': async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return [200, { matched: false, confidence: 'none' }];
    },
    'POST /job-fit': async () => [200, { matched: false }],
    'PUT /applications/by-url': async () => {
      status = 'saved';
      return [200, { status, application: application('app-1') }];
    },
  });
  let pageReads = 0;
  const { send } = await startBackground(t, {
    storage: { linearJobSettings: settings() },
    fetch,
    tabs: [TAB],
    executeScript: async ({ args }) => {
      if (!args) return [];
      if (args[0] === null) return [{ frameId: 0, result: false }];
      pageReads += 1;
      return [{ frameId: 0, result: structuredClone(JOB) }];
    },
  });
  const count = (path) => calls.filter((call) => call.path === path).length;
  const read = (extra = {}) => send({ action: 'overlay:getState', ...extra }, OVERLAY);

  const [first, second] = await Promise.all([read(), read()]);
  assert.deepEqual([first.status, second.status], ['untracked', 'untracked']);
  assert.equal(pageReads, 1);
  assert.equal(count('/applications/status'), 1);
  assert.equal(count('/catalog/match'), 1);

  await read({ recent: true });
  assert.deepEqual([pageReads, count('/applications/status')], [1, 1]);
  await read();
  assert.deepEqual([pageReads, count('/applications/status')], [2, 2], 'a plain refresh is always fresh');

  assert.equal((await send({ action: 'overlay:save' }, OVERLAY)).status, 'saved');
  const saved = await read({ recent: true });
  assert.equal(saved.status, 'saved');
  assert.equal(count('/applications/status'), 3, 'a save drops the earlier answer');

  status = 'applied';
  assert.equal((await read({ recent: true })).status, 'saved');
  const changed = await send({ action: 'bridge:applicationsChanged', ids: ['app-1'] }, PAGE);
  assert.equal(changed.ok, true);
  assert.equal((await read({ recent: true })).status, 'applied');
  assert.equal(count('/applications/status'), 4);
});

test('the panel gets the job before Linear Jobs answers, from the same page read', async (t) => {
  const answered = Promise.withResolvers();
  const { fetch, calls } = server({
    'POST /applications/status': async () => {
      await answered.promise;
      return [200, { tracked: true, status: 'applied', application: application('app-1', { status: 'applied' }) }];
    },
  });
  let pageReads = 0;
  const { send } = await startBackground(t, {
    storage: { linearJobSettings: settings() },
    fetch,
    tabs: [TAB],
    executeScript: async ({ args }) => {
      if (!args) return [];
      pageReads += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return [{ frameId: 0, result: structuredClone(JOB) }];
    },
  });
  let complete = false;
  const inspected = send({ action: 'inspect' }).finally(() => (complete = true));
  const early = await send({ action: 'inspectJob' });
  assert.equal(early.job.title, 'Engineer');
  assert.equal('status' in early, false, 'no stage is claimed yet');
  assert.equal(complete, false);
  answered.resolve();
  assert.equal((await inspected).status.status, 'applied');
  assert.equal(pageReads, 1);
  assert.equal(calls.filter((call) => call.path === '/applications/status').length, 1);

  const refused = await send({ action: 'inspectJob' }, OVERLAY);
  assert.equal(refused.ok, false, 'a page cannot ask for it');
});

test('the Jobs app itself is never read as a job post', async (t) => {
  const { send } = await startBackground(t, {
    storage: { linearJobSettings: settings() },
    fetch: server({}).fetch,
    tabs: [{ ...PAGE.tab, active: true }],
    executeScript: async () => assert.fail('nothing is put in the Jobs app'),
  });
  assert.equal((await send({ action: 'inspectJob' })).job, null);
  assert.equal((await send({ action: 'inspect' })).job, null);
});
