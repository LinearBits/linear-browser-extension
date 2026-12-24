import test from 'node:test';
import assert from 'node:assert/strict';
import { companionKit } from '../background-kit.js';
import { createSites, SITES_ALARM } from '../background-sites.js';
import { createTabImport } from '../background-import.js';

function setup({
  storage = {},
  bootstrap = null,
  pages = [],
  failCreate = false,
  ...overrides
} = {}) {
  const calls = {
    created: [],
    groups: [],
    alarms: new Map(),
    notices: [],
    requests: [],
    imported: [],
  };
  const extensionApi = {
    storage: {
      local: {
        get: async (key) => ({ [key]: storage[key] }),
        set: async (value) => Object.assign(storage, value),
      },
    },
    tabs: {
      create: async (options) => {
        if (failCreate) throw new Error('No window');
        calls.created.push(options);
        return { id: calls.created.length };
      },
      group: async ({ tabIds }) => calls.groups.push(tabIds),
    },
    alarms: {
      create: async (name, info) => calls.alarms.set(name, info),
      clear: async (name) => calls.alarms.delete(name),
    },
    notifications: { create: async (id, options) => calls.notices.push([id, options]), clear() {} },
  };
  const sites = createSites({
    extensionApi,
    companionKit,
    withStorageKeyLock: (_key, task) => task(),
    readBootstrapCache: async () => bootstrap,
    cacheBootstrap: async (next) => {
      bootstrap = next;
    },
    apiRequest: async (path, options) => {
      calls.requests.push([path, options]);
      return { excludedCompanies: options.body.add };
    },
    openJobPages: async () => pages,
    readTabJob: async (tab) => tab.job || null,
    lookupStatuses: async () => ({}),
    importJobs: async (jobs) => {
      calls.imported.push(...jobs);
      return { savedCount: jobs.length, remaining: 0 };
    },
    ...overrides,
  });
  const run = (action, payload = {}) => sites.handle({ action: `sites:${action}`, ...payload });
  return { sites, run, calls, storage, bootstrap: () => bootstrap };
}

test('one site opens in front with the search; several open behind it in a group', async () => {
  const { run, calls } = setup();
  const one = await run('open', { ids: ['linkedin'], search: { role: 'Nurse' } });
  assert.equal(calls.created[0].active, true);
  assert.match(calls.created[0].url, /keywords=Nurse/);
  assert.deepEqual(one.rounds.done, ['linkedin']);
  assert.equal(calls.groups.length, 0);
  const many = await run('open', { ids: ['indeed', 'dice', 'indeed', 'nowhere'] });
  assert.deepEqual(many.opened, ['indeed', 'dice']);
  assert.ok(calls.created.slice(1).every(({ active }) => active === false));
  assert.deepEqual(calls.groups, [[2, 3]]);
  assert.deepEqual(many.rounds.done, ['linkedin', 'indeed', 'dice']);
  await assert.rejects(run('open', { ids: ['nowhere'] }), /Pick a job site/);
});

test('no more than twelve sites open at once, and the rest are counted', async () => {
  const order = companionKit.JOB_SITES.slice(0, 15).map(({ id }) => id);
  const { run, calls } = setup({ storage: { linearJobSitesV1: { order } } });
  const result = await run('open', { ids: order });
  assert.equal(calls.created.length, 12);
  assert.equal(result.left, 3);
});

test('a site that could not open is not marked as opened', async () => {
  const { run, storage } = setup({ failCreate: true });
  await assert.rejects(run('open', { ids: ['linkedin'] }), /No window/);
  assert.equal(storage.linearJobSiteRoundsV1, undefined);
});

test('the reminder rings only while sites are left, and its click opens the next one', async () => {
  const { sites, run, calls } = setup({
    storage: { linearJobSitesV1: { order: ['linkedin', 'indeed'] } },
  });
  const { nextAt } = await run('setReminder', {
    reminder: { on: true, time: '09:00', weekdaysOnly: false },
  });
  assert.equal(calls.alarms.get(SITES_ALARM).when, nextAt);
  await run('markOpened', { ids: ['linkedin', 'nowhere'] });
  await sites.handleAlarm();
  assert.match(calls.notices[0][1].message, /1 of 2 sites left today\. Click to open Indeed\./);
  await sites.handleNotificationClicked();
  assert.match(calls.created[0].url, /indeed\.com/);
  await sites.handleAlarm();
  assert.equal(calls.notices.length, 1);
  assert.ok(calls.alarms.has(SITES_ALARM));
  await run('setReminder', { reminder: { on: false } });
  assert.equal(calls.alarms.has(SITES_ALARM), false);
});

test('a skipped company goes to Linear Jobs when it can keep the list, and stays here when it cannot', async () => {
  const older = setup({
    bootstrap: { serverCapabilities: [], preferences: { excludedCompanies: ['Initech'] } },
  });
  assert.deepEqual(await older.run('setSkipped', { company: 'Acme', skip: true }), {
    ok: true,
    skipped: ['Acme', 'Initech'],
    synced: false,
    stillSkipped: false,
  });
  assert.equal(older.calls.requests.length, 0);
  assert.equal(await older.sites.skipsCompany('ACME Inc'), true);
  const kept = await older.run('setSkipped', { company: 'Initech', skip: false });
  assert.equal(kept.stillSkipped, true);

  const newer = setup({
    storage: { linearJobSkippedCompaniesV1: ['Umbrella'] },
    bootstrap: { serverCapabilities: ['excluded-companies'], preferences: {} },
  });
  const result = await newer.run('setSkipped', { company: 'Acme', skip: true });
  assert.equal(result.synced, true);
  assert.deepEqual(newer.calls.requests[0], [
    '/excluded-companies',
    { method: 'PATCH', body: { add: ['Acme', 'Umbrella'], remove: [] } },
  ]);
  assert.deepEqual(newer.storage.linearJobSkippedCompaniesV1, []);
  assert.deepEqual(newer.bootstrap().preferences.excludedCompanies, ['Acme', 'Umbrella']);
  await newer.run('setSkipped', { company: 'UMBRELLA, Inc.', skip: false });
  assert.deepEqual(newer.calls.requests[1][1].body, {
    add: [],
    remove: ['UMBRELLA, Inc.', 'Umbrella'],
  });
  await assert.rejects(newer.run('setSkipped', { company: '  ', skip: true }), /no company name/);
});

test('open job tabs save together, and one that cannot be read is named', async () => {
  const pages = [
    { id: 1, title: 'Nurse at Acme', url: 'https://jobs.test/1', job: { title: 'Nurse' } },
    { id: 2, title: 'Closed page', url: 'https://jobs.test/2' },
    { id: 3, title: 'Not chosen', url: 'https://jobs.test/3', job: { title: 'Other' } },
  ];
  const { run, calls } = setup({ pages });
  assert.equal((await run('getHome')).openJobCount, 3);
  assert.equal((await run('getOpenJobs')).jobs[0].host, 'jobs.test');
  const result = await run('saveOpenJobs', { tabIds: [1, 2, 99] });
  assert.deepEqual([result.savedCount, result.unread], [1, ['Closed page']]);
  assert.deepEqual(calls.imported, [{ title: 'Nurse' }]);
  await assert.rejects(run('saveOpenJobs', { tabIds: [] }), /Pick at least one/);
});

test('search and list pages are not counted as open jobs', async () => {
  const urls = [
    ['https://www.linkedin.com/jobs/view/123', true],
    ['https://www.linkedin.com/jobs/collections/recommended/?currentJobId=9', true],
    ['https://www.linkedin.com/jobs/search/?keywords=x', false],
    ['https://www.linkedin.com/jobs/', false],
    ['https://www.indeed.com/viewjob?jk=abc', true],
    ['https://www.indeed.com/jobs?q=x', false],
    ['https://boards.greenhouse.io/acme/jobs/55', true],
    ['https://www.dice.com/jobs?q=x', false],
    ['https://www.dice.com/job-detail/abc', true],
    ['https://jobs.lever.co/acme', false],
    ['https://jobs.lever.co/acme/5f3a', true],
    ['https://acme.icims.com/jobs/1234/designer/job', true],
    ['https://builtin.com/job/designer/77', true],
  ];
  const { openJobPages } = createTabImport({
    extensionApi: {
      tabs: {
        query: async () =>
          urls.map(([url], index) => ({ id: index + 1, url, title: 'Designer job' })),
      },
    },
    isTrustedWorkspaceSenderUrl: () => false,
  });
  assert.deepEqual(
    (await openJobPages()).map(({ url }) => url),
    urls.filter(([, one]) => one).map(([url]) => url),
  );
});
