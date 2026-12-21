import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalizeJobUrl,
  deriveAtsIdentity,
  extractFeedJobCards,
  extractJobPage,
  fingerprintJob,
} from '../extract.js';
import './tokenVaultHarness.mjs';

const injectedExtract = Function(`"use strict"; return (${extractJobPage.toString()});`)();
const injectedFeed = Function(`"use strict"; return (${extractFeedJobCards.toString()});`)();

const pageWith = (postings = [], title = 'Job') => ({
  title,
  querySelectorAll(selector) {
    return selector.includes('ld+json')
      ? postings.map((posting) => ({ textContent: JSON.stringify(posting) }))
      : [];
  },
  querySelector() {
    return null;
  },
});

const feedPage = (hrefs) => ({
  querySelectorAll(selector) {
    if (selector !== 'a[href]') return [];
    return hrefs.map(([href, title]) => {
      const container = {
        setAttribute() {},
        querySelector: (sel) => (sel.includes('h2') ? { textContent: title } : null),
      };
      return {
        href,
        textContent: title,
        getAttribute: (name) => (name === 'href' ? href : null),
        closest: () => container,
        parentElement: container,
      };
    });
  },
});

test('LinkedIn identity is the trailing job id, never a year in the title slug', () => {
  const first = 'https://www.linkedin.com/jobs/view/senior-engineer-2026-at-acme-4012345678/';
  const second = 'https://www.linkedin.com/jobs/view/staff-engineer-2026-at-globex-4099999999/';
  assert.deepEqual(deriveAtsIdentity(first), { ats: 'linkedin', externalId: '4012345678' });
  assert.equal(fingerprintJob({ url: first }), 'linkedin:4012345678');
  assert.notEqual(fingerprintJob({ url: first }), fingerprintJob({ url: second }));
  assert.equal(
    fingerprintJob({ url: 'https://www.linkedin.com/jobs/search/?currentJobId=4012345678' }),
    fingerprintJob({ url: first }),
  );
  assert.equal(deriveAtsIdentity('https://www.linkedin.com/jobs/search/').externalId, '');

  const job = injectedExtract(first, pageWith());
  assert.equal(job.externalId, '4012345678');
  assert.equal(job.fingerprint, 'linkedin:4012345678');

  const [card] = injectedFeed('https://www.linkedin.com/jobs/search/', feedPage([[first, 'Senior Engineer']]));
  assert.equal(card.externalId, '4012345678');
});

test('Lever, Ashby and Workday apply steps resolve to the posting identity', () => {
  const cases = [
    [
      'https://jobs.lever.co/acme/0f1e2d3c-aaaa-bbbb-cccc-111122223333',
      'https://jobs.lever.co/acme/0f1e2d3c-aaaa-bbbb-cccc-111122223333/apply',
      '0f1e2d3c-aaaa-bbbb-cccc-111122223333',
    ],
    [
      'https://jobs.ashbyhq.com/acme/5a6b7c8d-1111-2222-3333-444455556666',
      'https://jobs.ashbyhq.com/acme/5a6b7c8d-1111-2222-3333-444455556666/application',
      '5a6b7c8d-1111-2222-3333-444455556666',
    ],
    [
      'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin/Platform-Engineer_R-10421',
      'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin/Platform-Engineer_R-10421/apply',
      'R-10421',
    ],
    [
      'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin/Platform-Engineer_R-10421',
      'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin/Platform-Engineer_R-10421/apply/applyManually',
      'R-10421',
    ],
  ];
  for (const [posting, applyStep, id] of cases) {
    assert.equal(deriveAtsIdentity(applyStep).externalId, id, applyStep);
    assert.equal(fingerprintJob({ url: applyStep }), fingerprintJob({ url: posting }), applyStep);
    const job = injectedExtract(applyStep, pageWith());
    assert.equal(job.externalId, id, applyStep);
    assert.equal(job.fingerprint, fingerprintJob({ url: posting }), applyStep);
  }
  const [card] = injectedFeed('https://example.com/jobs', feedPage([[cases[0][1], 'Platform Engineer']]));
  assert.equal(card.externalId, cases[0][2]);
});

test('local fingerprints carry the ATS tenant; job-board ids stay global', () => {
  const acme = fingerprintJob({ url: 'https://acme.bamboohr.com/careers/42' });
  const globex = fingerprintJob({ url: 'https://globex.bamboohr.com/careers/42' });
  assert.equal(acme, 'bamboohr:acme.bamboohr.com/careers:42');
  assert.notEqual(acme, globex);
  assert.equal(
    fingerprintJob({ url: 'https://boards.greenhouse.io/embed/job_app?for=Acme&token=12345' }),
    fingerprintJob({ url: 'https://boards.greenhouse.io/acme/jobs/12345' }),
  );
  assert.equal(
    fingerprintJob({ url: 'https://acme.wd5.myworkdayjobs.com/en-US/External/job/X/Engineer_R-101' }),
    'workday:acme.wd5.myworkdayjobs.com:r-101',
  );
  assert.equal(fingerprintJob({ url: 'https://www.indeed.com/viewjob?jk=ABC123' }), 'indeed:abc123');

  const page = 'https://globex.bamboohr.com/careers/42';
  assert.equal(injectedExtract(page, pageWith()).fingerprint, globex);
});

test('LinkedIn eBP and search-context parameters never split a job URL', () => {
  const withBid =
    'https://www.linkedin.com/jobs/view/4012345678/?eBP=CwEAAAGT_abc&refId=x&trackingId=y&trk=flagship3';
  assert.equal(canonicalizeJobUrl(withBid), 'https://linkedin.com/jobs/view/4012345678');
  assert.equal(injectedExtract(withBid, pageWith()).canonicalUrl, 'https://linkedin.com/jobs/view/4012345678');

  const cards = injectedFeed(
    'https://www.linkedin.com/jobs/search/',
    feedPage([
      [withBid, 'Senior Engineer'],
      ['https://www.linkedin.com/jobs/view/4012345678/?eBP=OTHER&position=3&pageNum=0', 'Senior Engineer'],
    ]),
  );
  assert.equal(cards.length, 1);
  assert.equal(cards[0].canonicalUrl, 'https://linkedin.com/jobs/view/4012345678');
});

test('the JSON-LD posting whose URL is this page wins over other postings on it', () => {
  const other = {
    '@type': 'JobPosting',
    title: 'Data Analyst',
    hiringOrganization: { name: 'Acme' },
    url: 'https://careers.acme.example/jobs/41',
    identifier: { value: 'job-41' },
  };
  const own = {
    '@type': 'JobPosting',
    title: 'Platform Engineer',
    hiringOrganization: { name: 'Acme' },
    url: 'https://careers.acme.example/jobs/42?utm_source=feed',
  };
  const job = injectedExtract('https://careers.acme.example/jobs/42', pageWith([other, own]));
  assert.equal(job.title, 'Platform Engineer');
  assert.equal(job.canonicalUrl, 'https://careers.acme.example/jobs/42');

  const graph = injectedExtract(
    'https://www.linkedin.com/jobs/search/?currentJobId=4012345678',
    pageWith([
      {
        '@graph': [
          { '@type': 'JobPosting', title: 'Other role', url: 'https://www.linkedin.com/jobs/view/4099999999/' },
          {
            '@type': 'JobPosting',
            title: 'Senior Engineer',
            url: 'https://www.linkedin.com/jobs/view/senior-engineer-at-acme-4012345678/',
          },
        ],
      },
    ]),
  );
  assert.equal(graph.title, 'Senior Engineer');
  assert.equal(graph.fingerprint, 'linkedin:4012345678');

  const unlinked = injectedExtract(
    'https://careers.acme.example/jobs/42',
    pageWith([other, { '@type': 'JobPosting', title: 'Platform Engineer' }]),
  );
  assert.equal(unlinked.title, 'Platform Engineer');

  const employerAts = injectedExtract(
    'https://careers.acme.example/jobs/42',
    pageWith([
      { ...own, url: 'https://boards.greenhouse.io/acme/jobs/42' },
      { '@type': 'JobPosting', title: 'Data Analyst' },
    ]),
  );
  assert.equal(employerAts.title, 'Platform Engineer');
  assert.equal(employerAts.canonicalUrl, 'https://boards.greenhouse.io/acme/jobs/42');
});

async function startBackground(t, { storage, fetch, tabUrl, executeResult }) {
  let onMessage;
  const event = (capture) => ({
    addListener(listener) {
      if (capture) onMessage = listener;
    },
  });
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (p = '') => `chrome-extension://linear-job-extension/${p}`,
      getManifest: () => ({ version: '0.5.0' }),
      onMessage: event(true),
      onInstalled: event(false),
      onStartup: event(false),
    },
    alarms: { create() {}, onAlarm: event(false) },
    tabs: { query: async () => [{ id: 42, url: tabUrl }], onRemoved: event(false) },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: { contains: async () => true },
    scripting: {
      executeScript: async () => [{ result: executeResult }],
      getRegisteredContentScripts: async () => [],
    },
    storage: {
      local: {
        async get(key) {
          if (Array.isArray(key)) return Object.fromEntries(key.map((k) => [k, storage[k]]));
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) {
          Object.assign(storage, values);
        },
        async remove(key) {
          delete storage[key];
        },
      },
    },
  };
  globalThis.fetch = fetch;
  t.after(() => {
    if (originalChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
  });
  await import(`../background.js?job-identity=${Date.now()}-${Math.random()}`);
  return (message, sender) =>
    new Promise((resolve) => {
      onMessage(message, sender, resolve);
    });
}

test('feed status lookups send the job id and drop LinkedIn eBP', async (t) => {
  const searchPage = 'https://www.linkedin.com/jobs/search/';
  const sentHref = 'https://www.linkedin.com/jobs/view/senior-engineer-2026-at-acme-4012345678/?eBP=bid';
  const batchBodies = [];
  const send = await startBackground(t, {
    storage: {
      linearJobSettings: {
        apiBase: 'https://api.example.com',
        appBase: 'https://app.example.com',
        connectionToken: 'lj_ext_test',
      },
    },
    tabUrl: searchPage,
    executeResult: [
      {
        url: 'https://jobs.lever.co/acme/0f1e2d3c-aaaa-bbbb-cccc-111122223333/apply',
        canonicalUrl: 'https://jobs.lever.co/acme/0f1e2d3c-aaaa-bbbb-cccc-111122223333/apply',
        title: 'Platform Engineer',
      },
    ],
    fetch: async (url, options = {}) => {
      if (String(url).includes('/batch-status')) batchBodies.push(JSON.parse(options.body));
      return { ok: true, status: 200, async json() { return { matches: {} }; } };
    },
  });

  const overlay = await send(
    { action: 'overlay:batchStatus', urls: [sentHref] },
    { id: 'linear-job-extension', frameId: 0, url: searchPage, tab: { id: 42, url: searchPage } },
  );
  assert.equal(overlay.ok, true);
  assert.deepEqual(batchBodies.at(-1).items, [
    {
      key: 'https://linkedin.com/jobs/view/senior-engineer-2026-at-acme-4012345678',
      url: 'https://linkedin.com/jobs/view/senior-engineer-2026-at-acme-4012345678',
      ats: 'linkedin',
      externalJobId: '4012345678',
    },
  ]);
});

test('titles on an employer page are shared only while "Share open roles" is on', async (t) => {
  const careers = 'https://careers.acme.com/jobs';
  const role = 'https://careers.acme.com/jobs/platform-engineer-42';
  const bodies = [];
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'lj_ext_test',
    },
  };
  const send = await startBackground(t, {
    storage,
    tabUrl: careers,
    executeResult: [{ url: role, canonicalUrl: role, title: 'Platform Engineer', location: 'Austin, TX' }],
    fetch: async (url, options = {}) => {
      if (String(url).includes('/batch-status')) bodies.push(JSON.parse(options.body));
      return { ok: true, status: 200, async json() { return { matches: {} }; } };
    },
  });
  const popup = { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' };
  const look = () =>
    send(
      { action: 'overlay:batchStatus', urls: [role] },
      { id: 'linear-job-extension', frameId: 0, url: careers, tab: { id: 42, url: careers } },
    );

  await look();
  assert.equal('share' in bodies.at(-1), false);
  assert.equal('title' in bodies.at(-1).items[0], false);

  const on = await send({ action: 'setSettings', settings: { shareListings: true } }, popup);
  assert.equal(on.settings.shareListings, true, on.error);
  await look();
  assert.equal(bodies.at(-1).share, true);
  assert.deepEqual(
    bodies.at(-1).items.map(({ url, title, location }) => ({ url, title, location })),
    [{ url: role, title: 'Platform Engineer', location: 'Austin, TX' }],
  );

  const off = await send({ action: 'setSettings', settings: { shareListings: false } }, popup);
  assert.equal(off.settings.shareListings, false);
  await look();
  assert.equal('share' in bodies.at(-1), false);
});
