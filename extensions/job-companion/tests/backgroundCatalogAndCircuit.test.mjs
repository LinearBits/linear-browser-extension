import test from 'node:test';
import assert from 'node:assert/strict';
import './tokenVaultHarness.mjs';

test('batchStatusLookup, dead-letter pruning on delivery, and composite variantId split work cleanly', async (t) => {
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  let onMessage;
  const fetchCalls = [];
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'lj_ext_test',
      activeResumeId: 'res_123::var_456',
    },
    linearJobOutbox: [
      {
        id: 'op-1',
        operationKey: 'greenhouse:123',
        type: 'status',
        payload: {
          clientEventId: 'op-1',
          url: 'https://boards.greenhouse.io/acme/jobs/123',
          canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/123',
          status: 'applied',
          detection: { fingerprint: 'greenhouse:123' },
        },
        attempts: 0,
        nextAttemptAt: 0,
        paused: false,
        terminal: false,
      },
    ],
    linearJobDeadLetters: [
      { id: 'old-dead', payload: { canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/123', status: 'saved' } },
      { id: 'other-dead', payload: { canonicalUrl: 'https://jobs.lever.co/other/999', status: 'saved' } },
    ],
  };
  const event = (capture) => ({
    addListener(listener) {
      if (capture) onMessage = listener;
    },
  });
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
    tabs: {
      async query() {
        return [{ id: 42, url: 'https://www.linkedin.com/jobs/search/' }];
      },
      onRemoved: event(false),
    },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: { async contains() { return true; } },
    scripting: {
      async executeScript() {
        return [{
          result: [
            {
              url: 'https://boards.greenhouse.io/acme/jobs/123',
              canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/123',
              title: 'Staff Engineer',
              company: 'Acme',
            },
          ],
        }];
      },
      async getRegisteredContentScripts() { return []; },
    },
    storage: {
      local: {
        async get(key) {
          if (Array.isArray(key)) return Object.fromEntries(key.map((k) => [k, storage[k]]));
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) { Object.assign(storage, values); },
        async remove(key) { delete storage[key]; },
      },
    },
  };
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    fetchCalls.push({ url: String(url), method: options.method || 'GET', body });
    if (String(url).includes('/batch-status')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { items: [{ canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/123', status: 'applied' }] };
        },
      };
    }
    if (String(url).includes('/cover-letters/generate')) {
      return { ok: true, status: 200, async json() { return { content: 'Dear Acme' }; } };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { jobId: 'job-1', status: 'applied' };
      },
    };
  };
  t.after(() => {
    if (originalChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
  });

  await import(`../background.js?batch-regressions=${Date.now()}`);
  const send = (message) =>
    new Promise((resolve) => {
      onMessage(
        message,
        { id: 'linear-job-extension', frameId: 0, url: 'chrome-extension://linear-job-extension/popup.html' },
        resolve,
      );
    });

  // 1. flushOutbox delivers operationKey and prunes matching stale deadLetters entry
  const flushed = await send({ action: 'flushOutbox' });
  assert.equal(flushed.ok, true);
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.deepEqual(
    storage.linearJobDeadLetters.map((item) => item.id),
    ['other-dead'],
  );

  // 2. scanFeedCards runs batchStatusLookup using detectAts without ReferenceError
  const scanRes = await send({ action: 'scanFeedCards', tabId: 42 });
  assert.equal(scanRes.ok, true);
  const batchCall = fetchCalls.find((call) => call.url.includes('/batch-status'));
  assert.ok(batchCall, 'batchStatusLookup called /batch-status');

  // 3. generateCoverLetter splits composite "resumeId::variantId"
  const coverRes = await send({
    action: 'generateCoverLetter',
    tone: 'concise',
    resumeId: 'res_123::var_456',
    job: { title: 'Staff Engineer', company: 'Acme', description: 'Build Go services.' },
  });
  assert.equal(coverRes.ok, true);
  const coverCall = fetchCalls.find((call) => call.url.includes('/cover-letters/generate'));
  assert.ok(coverCall);
  assert.equal(coverCall.body.resumeId, 'res_123');
  assert.equal(coverCall.body.variantId, 'var_456');

  // 4. The in-page feed badges only look up the page's own links: a page that plants links to
  // other boards must not learn the user's application history there.
  fetchCalls.length = 0;
  const overlayStatus = await new Promise((resolve) => {
    onMessage(
      {
        action: 'overlay:batchStatus',
        urls: [
          'https://boards.greenhouse.io/acme/jobs/123',
          'https://linkedin.com/jobs/view/42',
        ],
      },
      {
        id: 'linear-job-extension',
        frameId: 0,
        url: 'https://www.linkedin.com/jobs/search/',
        tab: { id: 42, url: 'https://www.linkedin.com/jobs/search/' },
      },
      resolve,
    );
  });
  assert.equal(overlayStatus.ok, true);
  assert.equal(overlayStatus.statuses['https://boards.greenhouse.io/acme/jobs/123'], undefined);
  const overlayBatch = fetchCalls.find((call) => call.url.includes('/batch-status'));
  assert.ok(overlayBatch, 'same-site feed links are still looked up');
  assert.deepEqual(overlayBatch.body.urls, ['https://linkedin.com/jobs/view/42']);
});

test('catalogMatch asks the API once per job, degrades quietly, and saves carry the catalog link and post attribution', async (t) => {
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  let onMessage;
  const fetchCalls = [];
  let catalogStatus = 200;
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'lj_ext_test',
    },
    linearJobOutbox: [],
  };
  const event = (capture) => ({
    addListener(listener) {
      if (capture) onMessage = listener;
    },
  });
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (p = '') => `chrome-extension://linear-job-extension/${p}`,
      getManifest: () => ({ version: '0.8.0' }),
      onMessage: event(true),
      onInstalled: event(false),
      onStartup: event(false),
    },
    alarms: { create() {}, onAlarm: event(false) },
    tabs: {
      async query() {
        return [{ id: 42, url: 'https://www.linkedin.com/feed/' }];
      },
      onRemoved: event(false),
    },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: { async contains() { return true; } },
    scripting: {
      async executeScript() {
        return [{ result: [] }];
      },
      async getRegisteredContentScripts() { return []; },
    },
    storage: {
      local: {
        async get(key) {
          if (Array.isArray(key)) return Object.fromEntries(key.map((k) => [k, storage[k]]));
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) { Object.assign(storage, values); },
        async remove(key) { delete storage[key]; },
      },
    },
  };
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    fetchCalls.push({ url: String(url), method: options.method || 'GET', body });
    if (String(url).endsWith('/catalog/match')) {
      if (catalogStatus !== 200) {
        return { ok: false, status: catalogStatus, async json() { return { error: 'not found' }; } };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            matched: true,
            confidence: 'exact',
            matchedBy: 'atsId',
            job: { id: '7c1d4f2e-0000-4000-8000-000000000001', title: 'Staff Engineer' },
          };
        },
      };
    }
    return { ok: true, status: 200, async json() { return { status: 'saved', application: { id: 'a1' } }; } };
  };
  t.after(() => {
    if (originalChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
  });

  await import(`../background.js?catalog-match=${Date.now()}`);
  const send = (message) =>
    new Promise((resolve) => {
      onMessage(
        message,
        { id: 'linear-job-extension', frameId: 0, url: 'chrome-extension://linear-job-extension/popup.html' },
        resolve,
      );
    });

  const job = {
    url: 'https://www.linkedin.com/feed/update/urn:li:activity:7390000000000000000',
    canonicalUrl: 'https://linkedin.com/feed/update/urn:li:activity:7390000000000000000',
    ats: 'greenhouse',
    externalId: '4821',
    applyUrl: 'https://boards.greenhouse.io/acme/jobs/4821?gh_src=feed&utm_source=li',
    title: 'Staff Engineer',
    company: 'Acme',
    location: 'Remote',
    description: 'We are hiring a Staff Engineer to lead our platform team. '.repeat(3),
    detection: { method: 'linkedin-post', confidence: 0.86 },
    post: {
      kind: 'linkedin-post',
      author: 'Priya Raman',
      authorHeadline: 'Engineering Manager at Acme',
      authorUrl: 'https://www.linkedin.com/in/priya',
      url: 'https://www.linkedin.com/feed/update/urn:li:activity:7390000000000000000',
      text: 'not sent as attribution',
      roles: ['Staff Engineer'],
    },
    insights: {
      postingHealth: { score: 80, level: 'healthy', ageDays: 3, reposted: false, flags: [] },
      policySignals: { sponsorship: 'no', clearance: 'none', onsiteDays: 3, relocation: 'unspecified', evidence: ['no visa sponsorship'] },
      applicants: { count: 100, display: 'Over 100 applicants', qualifier: 'over' },
    },
  };

  const first = await send({ action: 'catalogMatch', job });
  assert.equal(first.ok, true);
  assert.equal(first.confidence, 'exact');
  const matchCalls = fetchCalls.filter((call) => call.url.endsWith('/api/extension/v1/catalog/match'));
  assert.equal(matchCalls.length, 1);
  assert.deepEqual(matchCalls[0].body, {
    url: 'https://linkedin.com/feed/update/urn:li:activity:7390000000000000000',
    applyUrl: 'https://boards.greenhouse.io/acme/jobs/4821',
    ats: 'greenhouse',
    externalJobId: '4821',
    title: 'Staff Engineer',
    company: 'Acme',
    location: 'Remote',
  });
  const second = await send({ action: 'catalogMatch', job });
  assert.equal(second.cached, true, 'a second look within minutes reuses the answer');
  assert.equal(fetchCalls.filter((call) => call.url.endsWith('/catalog/match')).length, 1);

  const newDestination = await send({ action: 'catalogMatch', job: { ...job, applyUrl: 'https://other.example/42' } });
  assert.equal(newDestination.cached, undefined, 'a changed apply destination is checked again');

  catalogStatus = 404;
  const older = await send({ action: 'catalogMatch', job: { ...job, title: 'Other role' } });
  assert.equal(older.ok, true);
  assert.equal(older.unavailable, true, 'an API without the endpoint is not an error');

  const saved = await send({
    action: 'save',
    job: { ...job, catalogJobId: '7C1D4F2E-0000-4000-8000-000000000001' },
  });
  assert.equal(saved.ok, true, saved.error);
  const upsert = fetchCalls.find((call) => call.url.endsWith('/applications/by-url'));
  assert.ok(upsert, 'the save reached the API');
  assert.equal(upsert.body.catalogJobId, '7c1d4f2e-0000-4000-8000-000000000001');
  assert.equal(upsert.body.applyUrl, 'https://boards.greenhouse.io/acme/jobs/4821');
  assert.deepEqual(upsert.body.post, {
    kind: 'linkedin-post',
    author: 'Priya Raman',
    authorHeadline: 'Engineering Manager at Acme',
    authorUrl: 'https://www.linkedin.com/in/priya',
    url: 'https://www.linkedin.com/feed/update/urn:li:activity:7390000000000000000',
  });
  const insights = upsert.body.detection.insights;
  assert.equal(insights.policySignals.sponsorship, 'no');
  assert.equal(insights.policySignals.onsiteDays, 3);
  assert.equal(insights.postingHealth.ageDays, 3);
  assert.deepEqual(insights.applicants, { count: 100, display: 'Over 100 applicants', qualifier: 'over' });
  assert.ok(new TextEncoder().encode(JSON.stringify(upsert.body.detection)).length < 8192);

  catalogStatus = 200;
  const inspected = await send({ action: 'catalogMatch', job, force: true });
  assert.equal(inspected.ok, true);
  storage.linearJobSettings = { ...storage.linearJobSettings, connectionToken: 'lj_ext_other_account' };
  await send({ action: 'catalogMatch', job });
  assert.equal(
    fetchCalls.filter((call) => call.url.endsWith('/catalog/match')).length,
    5,
    'another paired account never reuses the previous answer',
  );

  const bogus = await send({ action: 'save', job: { ...job, title: 'Bogus id', catalogJobId: 'drop table' } });
  assert.equal(bogus.ok, true, bogus.error);
  const last = fetchCalls.filter((call) => call.url.endsWith('/applications/by-url')).at(-1);
  assert.equal('catalogJobId' in last.body, false, 'only UUIDs travel as catalog links');
});

test('an outbox flush stops at the first retryable failure instead of timing out every queued item', async (t) => {
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  let onMessage;
  let deliveries = 0;
  const queued = (id) => ({
    id,
    operationKey: `generic:${id}`,
    type: 'status',
    payload: {
      clientEventId: id,
      url: `https://jobs.example.com/job/${id}`,
      canonicalUrl: `https://jobs.example.com/job/${id}`,
      status: 'saved',
      detection: { fingerprint: `generic:${id}` },
    },
    attempts: 0,
    nextAttemptAt: 0,
    paused: false,
    terminal: false,
  });
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'lj_ext_test',
    },
    linearJobOutbox: [queued('op-1'), queued('op-2'), queued('op-3')],
    linearJobDeadLetters: [],
  };
  const event = (capture) => ({
    addListener(listener) {
      if (capture) onMessage = listener;
    },
  });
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
    tabs: { async query() { return []; }, onRemoved: event(false) },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: { async contains() { return true; } },
    scripting: { async getRegisteredContentScripts() { return []; } },
    storage: {
      local: {
        async get(key) {
          if (Array.isArray(key)) return Object.fromEntries(key.map((k) => [k, storage[k]]));
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) { Object.assign(storage, values); },
        async remove(key) { delete storage[key]; },
      },
    },
  };
  globalThis.fetch = async (url) => {
    if (String(url).includes('/applications/by-url')) {
      deliveries += 1;
      return { ok: false, status: 503, async json() { return {}; }, async text() { return ''; } };
    }
    return { ok: true, status: 200, async json() { return {}; } };
  };
  t.after(() => {
    if (originalChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
  });

  await import(`../background.js?outbox-circuit=${Date.now()}`);
  const send = (message) =>
    new Promise((resolve) => {
      onMessage(
        message,
        { id: 'linear-job-extension', frameId: 0, url: 'chrome-extension://linear-job-extension/popup.html' },
        resolve,
      );
    });

  await send({ action: 'flushOutbox' });
  assert.equal(deliveries, 1);
  assert.deepEqual(
    storage.linearJobOutbox.map((item) => [item.id, item.attempts]),
    [['op-1', 1], ['op-2', 0], ['op-3', 0]],
  );
});
