import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeCsvField } from '../background-helpers.js';
import './tokenVaultHarness.mjs';

const JOB_URL = 'https://jobs.example.com/job/321';

// A service-worker stand-in: background.js registers its listeners on whatever
// `chrome` is global when it is imported.
async function startBackground(t, { storage, fetch, tabUrl, executeResult, permitted = false }) {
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
    permissions: { contains: async () => permitted },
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
  await import(`../background.js?regressions=${Date.now()}-${Math.random()}`);
  const popup = { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' };
  return (message, sender = popup) =>
    new Promise((resolve) => {
      onMessage(message, sender, resolve);
    });
}

test('a queued status outranks an older status the server still reports', async (t) => {
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'status-token',
    },
    linearJobOutbox: [
      {
        id: 'queued-status',
        kind: 'application-upsert',
        payload: {
          clientEventId: 'queued-status',
          url: JOB_URL,
          canonicalUrl: JOB_URL,
          status: 'applied',
          detection: { fingerprint: 'status-fingerprint' },
        },
        attempts: 1,
        nextAttemptAt: Date.now() + 60 * 60 * 1000,
        terminal: false,
        paused: false,
      },
    ],
    linearJobStatusCache: {
      'status-fingerprint': {
        status: 'applied',
        canonicalUrl: JOB_URL,
        fingerprint: 'status-fingerprint',
        updatedAt: new Date().toISOString(),
        queued: true,
      },
    },
  };
  const send = await startBackground(t, {
    storage,
    tabUrl: JOB_URL,
    executeResult: {
      url: JOB_URL,
      canonicalUrl: JOB_URL,
      embeddedAtsOrigins: [],
      fingerprint: 'status-fingerprint',
      title: 'Reliability Engineer',
      company: 'Linear Bits',
      description: 'Operate reliable systems for teams around the world.',
      ats: 'generic',
      detection: { method: 'dom', confidence: 0.9 },
    },
    fetch: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { tracked: true, status: 'saved', application: { id: 'application-1', status: 'saved' } };
      },
    }),
  });

  const inspection = await send({ action: 'inspect' });
  assert.equal(inspection.status.status, 'applied');
  assert.equal(inspection.status.queued, true);
  assert.equal(storage.linearJobStatusCache['status-fingerprint'].status, 'applied');
});

test('in-page feed badges are keyed by the href the page sent, not the canonical URL', async (t) => {
  const sentHref = 'https://www.linkedin.com/jobs/view/42/?refId=abc&trackingId=xyz';
  const batchBodies = [];
  const send = await startBackground(t, {
    storage: {
      linearJobSettings: {
        apiBase: 'https://api.example.com',
        appBase: 'https://app.example.com',
        connectionToken: 'lj_ext_test',
      },
    },
    tabUrl: 'https://www.linkedin.com/jobs/search/',
    executeResult: [],
    permitted: true,
    fetch: async (url, options = {}) => {
      if (String(url).includes('/batch-status')) batchBodies.push(JSON.parse(options.body));
      return {
        ok: true,
        status: 200,
        async json() {
          return { matches: { 'https://linkedin.com/jobs/view/42': { tracked: true, status: 'applied' } } };
        },
      };
    },
  });

  const overlay = await send(
    { action: 'overlay:batchStatus', urls: [sentHref] },
    {
      id: 'linear-job-extension',
      frameId: 0,
      url: 'https://www.linkedin.com/jobs/search/',
      tab: { id: 42, url: 'https://www.linkedin.com/jobs/search/' },
    },
  );
  assert.equal(overlay.ok, true);
  assert.deepEqual(batchBodies.map((body) => body.urls), [['https://linkedin.com/jobs/view/42']]);
  assert.equal(overlay.statuses[sentHref]?.status, 'applied');
});

test('application CSV export neutralises cells a spreadsheet would run as formulas', () => {
  assert.equal(
    escapeCsvField('=HYPERLINK("https://evil.example","Apply")'),
    `"'=HYPERLINK(""https://evil.example"",""Apply"")"`,
  );
  assert.equal(escapeCsvField('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(escapeCsvField('Northwind, Inc.'), '"Northwind, Inc."');
  assert.equal(escapeCsvField('Senior Engineer'), 'Senior Engineer');
});

test('concurrent follow-up reminder saves serialize without losing updates', async (t) => {
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'lj_ext_test',
    },
  };
  const send = await startBackground(t, {
    storage,
    tabUrl: JOB_URL,
    executeResult: null,
    fetch: async () => ({ ok: true, status: 200, async json() { return {}; } }),
  });

  const baseGet = globalThis.chrome.storage.local.get;
  let storageReads = 0;
  globalThis.chrome.storage.local.get = async (key) => {
    const res = await baseGet(key);
    if (key === 'linearJobReminders') {
      storageReads += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return res;
  };

  const [first, second] = await Promise.all([
    send({
      action: 'setFollowUpReminder',
      job: { canonicalUrl: 'https://jobs.example.com/job/1', title: 'Role One', company: 'Co A' },
      targetDate: '2026-12-20',
    }),
    send({
      action: 'setFollowUpReminder',
      job: { canonicalUrl: 'https://jobs.example.com/job/2', title: 'Role Two', company: 'Co B' },
      targetDate: '2026-12-21',
    }),
  ]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(storageReads, 2);
  assert.equal(Object.keys(storage.linearJobReminders).length, 2);
});

test('openSidePanel uses sender tab windowId immediately without awaiting unrelated storage', async (t) => {
  const opened = [];
  const send = await startBackground(t, {
    storage: {},
    tabUrl: JOB_URL,
    executeResult: null,
    fetch: async () => ({ ok: true, status: 200, async json() { return {}; } }),
  });
  globalThis.chrome.sidePanel = {
    async open(args) {
      opened.push(args);
    },
  };
  globalThis.chrome.storage.local.get = async () => {
    throw new Error('openSidePanel must not await storage before opening');
  };

  const res = await send(
    { action: 'openSidePanel' },
    {
      id: 'linear-job-extension',
      url: 'chrome-extension://linear-job-extension/popup.html',
      tab: { id: 42, windowId: 77 },
    },
  );
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(opened, [{ windowId: 77 }]);
});

test('F082: importAndAiApply reads runnerState.enabled and starts runner when queued', async (t) => {
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'lj_ext_test',
    },
    linearJobAiApply: { enabled: true },
  };
  let claimOrStatusCalls = 0;
  const send = await startBackground(t, {
    storage,
    tabUrl: JOB_URL,
    executeResult: null,
    permitted: true,
    fetch: async (url) => {
      const target = String(url);
      if (target.endsWith('/ai-apply/import-and-queue')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { queued: true, status: 'saved', application: { id: 'app-82', status: 'saved' } };
          },
        };
      }
      if (target.endsWith('/ai-apply/status')) {
        claimOrStatusCalls += 1;
        return {
          ok: true,
          status: 200,
          async json() {
            return { enabled: true, queued: 0, remaining: 5 };
          },
        };
      }
      return { ok: true, status: 200, async json() { return {}; } };
    },
  });

  const res = await send({
    action: 'importAndAiApply',
    job: {
      url: JOB_URL,
      canonicalUrl: JOB_URL,
      title: 'Staff Engineer',
      company: 'Linear Bits',
      description: 'Build reliable distributed systems across frontend and backend.',
      detection: { method: 'dom', confidence: 0.92, fingerprint: 'fp-f082' },
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.runnerEnabled, true);
  assert.equal(res.runnerStarted, true);
  assert.ok(claimOrStatusCalls >= 2, 'runner.getState({ refresh: true }) and runner.runNow() both ran');
});

test('F084: flushOutbox and saveNotesTags release OUTBOX_LOCK_KEY across slow network fetches and commit each item incrementally', async (t) => {
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'lj_ext_test',
    },
    linearJobOutbox: [
      {
        id: 'op-1',
        kind: 'application-upsert',
        payload: {
          clientEventId: 'op-1',
          url: 'https://jobs.example.com/job/1',
          canonicalUrl: 'https://jobs.example.com/job/1',
          status: 'saved',
          title: 'Role 1',
          company: 'Acme',
          detection: { fingerprint: 'fp-1', evidence: 'manual' },
        },
        attempts: 0,
        nextAttemptAt: 0,
        terminal: false,
        paused: false,
      },
      {
        id: 'op-2',
        kind: 'application-upsert',
        payload: {
          clientEventId: 'op-2',
          url: 'https://jobs.example.com/job/2',
          canonicalUrl: 'https://jobs.example.com/job/2',
          status: 'saved',
          title: 'Role 2',
          company: 'Beta',
          detection: { fingerprint: 'fp-2', evidence: 'manual' },
        },
        attempts: 0,
        nextAttemptAt: 0,
        terminal: false,
        paused: false,
      },
    ],
  };

  let releaseFirst;
  let releaseSecond;
  let firstStarted;
  let secondStarted;
  const firstFetchStarted = new Promise((r) => { firstStarted = r; });
  const secondFetchStarted = new Promise((r) => { secondStarted = r; });
  let releaseNotesPatch;
  let notesPatchStartedResolve;
  const notesPatchStarted = new Promise((r) => { notesPatchStartedResolve = r; });
  let lockSeenDuringOutboxFetch = null;
  let lockSeenDuringNotesPatch = null;
  let upsertCall = 0;

  const send = await startBackground(t, {
    storage,
    tabUrl: JOB_URL,
    executeResult: null,
    fetch: async (url, options = {}) => {
      const target = String(url);
      if (target.endsWith('/applications/by-url') && options.method === 'PUT') {
        upsertCall += 1;
        lockSeenDuringOutboxFetch = storage.linearJobOutboxLock ?? null;
        if (upsertCall === 1) {
          firstStarted();
          await new Promise((r) => { releaseFirst = r; });
        } else {
          secondStarted();
          await new Promise((r) => { releaseSecond = r; });
        }
        return { ok: true, status: 200, async json() { return { status: 'saved' }; } };
      }
      if (target.includes('/applications/app-notes') && options.method === 'PATCH') {
        lockSeenDuringNotesPatch = storage.linearJobOutboxLock ?? null;
        notesPatchStartedResolve();
        await new Promise((r) => { releaseNotesPatch = r; });
        return { ok: true, status: 200, async json() { return { ok: true }; } };
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    },
  });

  // Trigger outbox flush.
  const flushPromise = send({ action: 'flushOutbox' });
  await firstFetchStarted;
  assert.equal(lockSeenDuringOutboxFetch, null, 'OUTBOX_LOCK_KEY must NOT be held during slow outbox fetch');

  // While op-1 fetch is paused, saveNotesTags still saves at once: its PATCH is
  // queued for the running flush instead of waiting behind it.
  const notesRes = await send({
    action: 'saveNotesTags',
    key: 'fp-1',
    notes: 'Great team',
    tags: ['priority'],
    applicationId: 'app-notes',
  });
  assert.equal(notesRes.ok, true);
  assert.equal(notesRes.queued, true);

  // Finish op-1 and verify op-1 is removed incrementally while op-2 is still in flight.
  releaseFirst();
  await secondFetchStarted;
  assert.deepEqual(
    storage.linearJobOutbox.map((item) => item.kind === 'application-patch' ? 'notes-patch' : item.id),
    ['op-2', 'notes-patch'],
  );

  releaseSecond();
  await notesPatchStarted;
  assert.equal(lockSeenDuringNotesPatch, null, 'OUTBOX_LOCK_KEY must NOT be held during the notes PATCH');
  releaseNotesPatch();
  const flushRes = await flushPromise;
  assert.equal(flushRes.ok, true);
  assert.equal(storage.linearJobOutbox.length, 0);
});

test('F085: account switch during in-flight feature writes prevents Account A data leaking into Account B, and patchPipelineApplication serializes NOTES_TAGS_KEY', async (t) => {
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api-a.example.com',
      appBase: 'https://app-a.example.com',
      connectionToken: 'token-account-a',
    },
    linearJobNotesTags: {
      'fp-existing': { notes: 'keep', tags: ['v1'], updatedAt: '2026-01-01T00:00:00.000Z' },
    },
  };
  const send = await startBackground(t, {
    storage,
    tabUrl: JOB_URL,
    executeResult: null,
    fetch: async (url) => {
      const target = String(url);
      if (target.includes('/applications/app-b1')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              application: {
                id: 'app-b1',
                canonicalUrl: 'https://jobs.example.com/job/patch-1',
                status: 'applied',
                title: 'Patched Role',
                company: 'Acme',
              },
            };
          },
        };
      }
      if (target.endsWith('/bootstrap')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { apiVersion: '2026-11-11', profile: { profileId: 'user-b', fullName: 'User B' } };
          },
        };
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    },
  });

  // Startup seals the plaintext token first.
  for (let i = 0; i < 50 && !storage.linearJobSettings.tokenCipher; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  // Simulate Account B taking over right after Account A's feature writes read getSettings()
  // (e.g., while Account A waits for withOutboxLock during an account switch).
  const baseGet = globalThis.chrome.storage.local.get;
  let flipAccountOnNextSettingsRead = true;
  globalThis.chrome.storage.local.get = async (key) => {
    const res = await baseGet(key);
    if (key === 'linearJobSettings' && flipAccountOnNextSettingsRead) {
      flipAccountOnNextSettingsRead = false;
      storage.linearJobSettings = {
        apiBase: 'https://api-b.example.com',
        appBase: 'https://app-b.example.com',
        connectionToken: 'token-account-b',
      };
      return { [key]: structuredClone(res[key]) };
    }
    return res;
  };

  const remRes = await send({
    action: 'setFollowUpReminder',
    job: { canonicalUrl: 'https://jobs.example.com/job/a', fingerprint: 'fp-a', title: 'Account A Role', company: 'Co A' },
    targetDate: '2026-12-25',
  });
  assert.equal(remRes.ok, false);
  assert.match(remRes.error, /connection changed/i);
  assert.equal(storage.linearJobReminders?.['fp-a'], undefined);

  // Same check for saveCustomFieldRule and saveJobSnapshot.
  flipAccountOnNextSettingsRead = true;
  storage.linearJobSettings = {
    apiBase: 'https://api-a.example.com',
    appBase: 'https://app-a.example.com',
    connectionToken: 'token-account-a',
  };
  const ruleRes = await send({
    action: 'saveCustomFieldRule',
    rule: { domain: 'jobs.example.com', selector: '#favorite-color', role: 'custom_answer', label: 'Favorite color' },
  });
  assert.equal(ruleRes.ok, false);
  assert.match(ruleRes.error, /connection changed/i);
  assert.equal(storage.linearJobCustomRules, undefined);

  flipAccountOnNextSettingsRead = true;
  storage.linearJobSettings = {
    apiBase: 'https://api-a.example.com',
    appBase: 'https://app-a.example.com',
    connectionToken: 'token-account-a',
  };
  const snapRes = await send({
    action: 'saveSnapshot',
    job: { canonicalUrl: 'https://jobs.example.com/job/snap', title: 'Snap Role', company: 'Co A', description: 'Desc' },
  });
  assert.equal(snapRes.ok, false);
  assert.match(snapRes.error, /connection changed/i);
  assert.equal(storage.linearJobSnapshotsV1, undefined);

  // Verify concurrent patchApplication + saveNotesTags serialize cleanly on NOTES_TAGS_KEY without lost updates.
  globalThis.chrome.storage.local.get = async (key) => {
    const res = await baseGet(key);
    if (key === 'linearJobNotesTags') {
      await new Promise((r) => setTimeout(r, 10));
      return { [key]: structuredClone(res[key]) };
    }
    return res;
  };
  const [patchRes, notesRes] = await Promise.all([
    send({
      action: 'patchApplication',
      id: 'app-b1',
      notes: 'Pipeline note',
      tags: ['remote'],
    }),
    send({
      action: 'saveNotesTags',
      key: 'fp-direct',
      notes: 'Direct note',
      tags: ['onsite'],
    }),
  ]);
  assert.equal(patchRes.ok, true);
  assert.equal(notesRes.ok, true);
  assert.equal(storage.linearJobNotesTags['https://jobs.example.com/job/patch-1']?.notes, 'Pipeline note');
  assert.equal(storage.linearJobNotesTags['fp-direct']?.notes, 'Direct note');
});

test('F089: omnibox onInputChanged uses lightweight search without reading notes/reminders or generating CSV/JSON exports', async (t) => {
  let onInputChanged;
  const storageReads = [];
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com/jobs',
      connectionToken: 'lj_ext_test',
    },
    linearJobStatusCache: {
      'fp-1': {
        canonicalUrl: 'https://jobs.example.com/job/1',
        title: 'Distributed Systems Engineer',
        company: 'Acme Corp',
        status: 'applied',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    },
  };
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (p = '') => `chrome-extension://linear-job-extension/${p}`,
      getManifest: () => ({ version: '0.8.4' }),
      onMessage: { addListener() {} },
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
    },
    alarms: { create() {}, onAlarm: { addListener() {} } },
    tabs: { query: async () => [], onRemoved: { addListener() {} } },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: { contains: async () => false },
    scripting: { executeScript: async () => [], getRegisteredContentScripts: async () => [] },
    omnibox: {
      setDefaultSuggestion() {},
      onInputChanged: { addListener(fn) { onInputChanged = fn; } },
      onInputEntered: { addListener() {} },
    },
    storage: {
      local: {
        async get(key) {
          storageReads.push(key);
          if (Array.isArray(key)) return Object.fromEntries(key.map((k) => [k, storage[k]]));
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) { Object.assign(storage, values); },
        async remove(key) { delete storage[key]; },
      },
    },
  };
  globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return {}; } });
  t.after(() => {
    if (originalChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
  });

  await import(`../background.js?f089=${Date.now()}`);
  await new Promise((r) => setTimeout(r, 0));
  storageReads.length = 0;

  let suggestions = [];
  await onInputChanged('acme', (items) => { suggestions = items; });
  assert.ok(suggestions.some((s) => s.content === 'https://jobs.example.com/job/1'));
  // Must NOT read notes/reminders/outbox as exportApplicationData would.
  const flatReads = storageReads.flat();
  assert.equal(flatReads.includes('linearJobNotesTags'), false);
  assert.equal(flatReads.includes('linearJobReminders'), false);
  assert.equal(flatReads.includes('linearJobOutbox'), false);
});

test('F090: getFastTrackPlaybook offline fallback exposes both peopleLinks and peopleSearchLinks', async (t) => {
  const send = await startBackground(t, {
    storage: {
      linearJobSettings: {
        apiBase: 'https://api.example.com',
        appBase: 'https://app.example.com',
        connectionToken: '',
      },
    },
    tabUrl: JOB_URL,
    executeResult: null,
    fetch: async () => { throw new Error('offline'); },
  });

  const res = await send({
    action: 'getFastTrackPlaybook',
    title: 'Staff Contract Engineer',
    company: 'Acme',
    employmentType: 'contract',
  });
  assert.equal(res.ok, true);
  assert.ok(Array.isArray(res.playbook.peopleLinks) && res.playbook.peopleLinks.length > 0);
  assert.deepEqual(res.playbook.peopleSearchLinks, res.playbook.peopleLinks);
});
