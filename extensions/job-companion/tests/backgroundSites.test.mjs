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
  windows,
  tabs = {},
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
      ...tabs,
    },
    windows,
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
    getSettings: async () => ({}),
    connectionIsCurrent: async () => true,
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
  const { sites, run, calls, storage } = setup({
    storage: { linearJobSitesV1: { order: ['linkedin', 'indeed'] } },
  });
  const { nextAt } = await run('setReminder', {
    reminder: { on: true, time: '00:00', weekdaysOnly: false },
  });
  assert.equal(calls.alarms.get(SITES_ALARM).when, nextAt);
  await sites.remind();
  assert.equal(calls.notices.length, 0, 'a time already past when it was set starts tomorrow');
  storage.linearJobSiteRemindedV1 = '';
  await run('markOpened', { ids: ['linkedin', 'nowhere'] });
  await sites.remind();
  assert.match(calls.notices[0][1].message, /1 of 2 sites left today\. Click to open Indeed\./);
  await sites.handleNotificationClicked();
  assert.match(calls.created[0].url, /indeed\.com/);
  storage.linearJobSiteRemindedV1 = '';
  await sites.remind();
  assert.equal(calls.notices.length, 1);
  assert.ok(calls.alarms.has(SITES_ALARM));
  await run('setReminder', { reminder: { on: false } });
  assert.equal(calls.alarms.has(SITES_ALARM), false);
});

test('a reminder missed while Chrome was closed comes once when it starts, on its days only', async () => {
  const start = (now, reminded = '') => {
    const page = setup({
      storage: {
        linearJobSiteReminderV1: { on: true, time: '09:00', weekdaysOnly: true },
        linearJobSiteRemindedV1: reminded,
      },
    });
    return page.sites.remind(now).then(() => page);
  };
  const thursday = (hour, minute = 0) => new Date(2026, 11, 24, hour, minute);
  assert.equal((await start(thursday(8, 59))).calls.notices.length, 0);
  const late = await start(thursday(11));
  assert.equal(late.calls.notices.length, 1);
  assert.equal(late.calls.alarms.get(SITES_ALARM).when, new Date(2026, 11, 25, 9).getTime());
  await late.sites.remind(thursday(12));
  assert.equal(late.calls.notices.length, 1, 'once a day');
  assert.equal((await start(new Date(2026, 11, 26, 11))).calls.notices.length, 0, 'Saturday');
  assert.equal((await start(thursday(11), '2026-12-23')).calls.notices.length, 1);
});

test('a reminder clicked with no window open opens one, and otherwise brings its window forward', async () => {
  const focused = [];
  const { sites, calls } = setup({
    windows: { update: async (id, options) => focused.push([id, options]) },
    tabs: { create: async (options) => (calls.created.push(options), { id: 1, windowId: 7 }) },
  });
  await sites.handleNotificationClicked();
  assert.deepEqual(focused, [[7, { focused: true }]]);
  const windows = [];
  const closed = setup({
    failCreate: true,
    windows: {
      create: async (options) => (windows.push(options), { tabs: [{ id: 2, windowId: 8 }] }),
    },
  });
  await closed.sites.handleNotificationClicked();
  assert.equal(windows.length, 1);
  assert.equal(windows[0].focused, true);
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

test('a company can be taken off a full list while others still wait to be added', async () => {
  let stored = Array.from({ length: 50 }, (_, index) => `Company ${index}`);
  const page = setup({
    storage: { linearJobSkippedCompaniesV1: ['Acme', 'Globex'] },
    bootstrap: {
      serverCapabilities: ['excluded-companies'],
      preferences: { excludedCompanies: stored },
    },
    apiRequest: async (_path, { body }) => {
      const next = [...stored.filter((name) => !body.remove.includes(name)), ...body.add];
      if (next.length > 50 && next.length > stored.length) throw new Error('409');
      stored = next;
      return { excludedCompanies: stored };
    },
  });
  const result = await page.run('setSkipped', { company: 'Company 7', skip: false });
  assert.deepEqual([result.synced, result.stillSkipped], [true, false]);
  assert.equal(stored.includes('Company 7'), false);
  assert.deepEqual(page.storage.linearJobSkippedCompaniesV1, ['Acme', 'Globex']);
});

test('names waiting for one account are not kept for another that connects meanwhile', async () => {
  const page = setup({
    storage: { linearJobSkippedCompaniesV1: [] },
    connectionIsCurrent: async () => false,
  });
  await assert.rejects(
    page.run('setSkipped', { company: 'Acme', skip: true }),
    /connection changed/,
  );
  assert.deepEqual(page.storage.linearJobSkippedCompaniesV1, []);
});

test('the reminder opens the search Home shows, also one that comes from Linear Jobs', async () => {
  const bootstrap = {
    searchRoles: [
      { name: 'Paused', titles: ['Baker'], paused: true },
      { name: 'Care', titles: ['Nurse'], locations: ['Leeds'], isDefault: true },
    ],
  };
  const fresh = setup({ bootstrap });
  await fresh.sites.handleNotificationClicked();
  assert.match(fresh.calls.created[0].url, /keywords=Nurse&location=Leeds/);
  const own = setup({
    bootstrap,
    storage: { linearJobSiteSearchV1: { current: { role: 'Welder' } } },
  });
  await own.sites.handleNotificationClicked();
  assert.match(own.calls.created[0].url, /keywords=Welder/);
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

test('search pages, list pages and private windows are not counted as open jobs', async () => {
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
    ['https://builtin.com/job/private/78', false, { incognito: true }],
  ];
  const { openJobPages } = createTabImport({
    extensionApi: {
      tabs: {
        query: async () =>
          urls.map(([url, , more], index) => ({
            id: index + 1,
            url,
            title: 'Designer job',
            ...more,
          })),
      },
    },
    isTrustedWorkspaceSenderUrl: () => false,
  });
  assert.deepEqual(
    (await openJobPages()).map(({ url }) => url),
    urls.filter(([, one]) => one).map(([url]) => url),
  );
});
