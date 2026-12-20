import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { createAiApplyTransport } from '../ai-apply-helpers.js';
import { accountFingerprintFor } from '../background-connection.js';
import { storedToken } from './tokenVaultHarness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const popupSender = {
  id: 'linear-job-extension',
  url: 'chrome-extension://linear-job-extension/popup.html',
};

function chromeMock({ permission = false, storage = {} } = {}) {
  const listeners = {};
  const alarms = [];
  const event = (name) => ({
    addListener(listener) {
      listeners[name] = listener;
    },
  });
  const chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (file = '') => `chrome-extension://linear-job-extension/${file}`,
      getManifest: () => ({ version: '0.4.0' }),
      onMessage: event('message'),
      onInstalled: event('installed'),
      onStartup: event('startup'),
    },
    alarms: {
      create(name, info) {
        alarms.push([name, info]);
      },
      async clear() {
        return true;
      },
      onAlarm: event('alarm'),
    },
    tabs: { onRemoved: event('tab-removed'), onCreated: event('tab-created') },
    notifications: { onClicked: event('notification-clicked') },
    permissions: {
      async contains({ origins }) {
        return permission && origins.every((origin) => origin === 'https://*/*');
      },
    },
    storage: {
      local: {
        async get(key) {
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
  const send = (message, sender = popupSender) =>
    new Promise((resolve) => listeners.message(message, sender, resolve));
  return { chrome, listeners, alarms, storage, send };
}

test('background exposes AI Apply state and toggling only to extension pages, gated on host permission', async (t) => {
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    requests.push([init.method || 'GET', String(url), init.headers?.Authorization]);
    return new Response(
      JSON.stringify({ enabled: true, mode: 'manual', queued: 0, needsUser: 2 }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  };
  t.after(() => {
    globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
  });
  const mock = chromeMock({
    storage: {
      linearJobSettings: {
        apiBase: 'https://api.example.com',
        appBase: 'https://app.example.com/jobs',
        connectionToken: 'ljx_secret',
      },
    },
  });
  globalThis.chrome = mock.chrome;
  await import(`../background.js?ai-apply=${Date.now()}`);
  assert.deepEqual(Object.keys(mock.listeners).sort(), [
    'alarm',
    'installed',
    'message',
    'notification-clicked',
    'startup',
    'tab-created',
    'tab-removed',
  ]);

  const initial = await mock.send({ action: 'aiApply:getState' });
  assert.equal(initial.ok, true);
  assert.equal(initial.enabled, false, 'the runner is off by default');
  assert.equal(initial.permission, false);
  assert.equal(initial.appUrl, 'https://app.example.com/jobs/apply/ai');
  assert.deepEqual(requests, []);

  const denied = await mock.send({ action: 'aiApply:setEnabled', enabled: true });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /HTTPS sites/);
  assert.equal(mock.storage.linearJobAiApply?.enabled, undefined);

  const fromPage = await mock.send(
    { action: 'aiApply:setEnabled', enabled: true },
    { id: 'linear-job-extension', tab: { id: 9 }, url: 'https://evil.example.com/' },
  );
  assert.deepEqual(fromPage, { ok: false, error: 'Unauthorized sender.' });

  mock.chrome.permissions.contains = async ({ origins }) =>
    origins.every((origin) => origin === 'https://*/*');
  const enabled = await mock.send({ action: 'aiApply:setEnabled', enabled: true });
  assert.equal(enabled.ok, true);
  assert.equal(enabled.enabled, true);
  assert.deepEqual(mock.alarms.at(-1), ['linear-job-ai-apply', { periodInMinutes: 1 }]);
  assert.match(mock.storage.linearJobAiApply.runnerId, /^[0-9a-f-]{36}$/);

  // The alarm drives the queue: status first, and nothing is claimed when the queue is empty.
  // Let the tick that turning on started settle first.
  await new Promise((resolve) => setTimeout(resolve, 50));
  requests.length = 0;
  mock.listeners.alarm({ name: 'linear-job-ai-apply' });
  for (let attempt = 0; attempt < 50 && !requests.length; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(requests, [
    ['GET', 'https://api.example.com/api/extension/v1/ai-apply/status', 'Bearer ljx_secret'],
  ]);

  const refreshed = await mock.send({ action: 'aiApply:getState', refresh: true });
  assert.deepEqual(
    {
      enabled: refreshed.status.enabled,
      mode: refreshed.status.mode,
      queued: refreshed.status.queued,
      needsUser: refreshed.status.needsUser,
    },
    { enabled: true, mode: 'manual', queued: 0, needsUser: 2 },
  );
  const off = await mock.send({ action: 'aiApply:setEnabled', enabled: false });
  assert.equal(off.enabled, false);
});

test('the built service worker loads the AI Apply modules without name collisions', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'job-companion-worker-'));
  try {
    const output = path.join(directory, 'dist');
    execFileSync(process.execPath, ['scripts/build.mjs', '--out-dir', output], {
      cwd: root,
      stdio: 'pipe',
    });
    const bundle = await readFile(path.join(output, 'chrome/background.bundle.js'), 'utf8');
    assert.doesNotMatch(bundle, /^\s*(import|export)\s/m);
    const mock = chromeMock();
    const context = vm.createContext({
      chrome: mock.chrome,
      console,
      URL,
      AbortSignal,
      TextEncoder,
      btoa,
      crypto: globalThis.crypto,
      fetch: async () => new Response('{}'),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    });
    new vm.Script(bundle, { filename: 'background.bundle.js' }).runInContext(context);
    assert.ok(mock.listeners.message && mock.listeners.alarm && mock.listeners['tab-created']);
    assert.equal(typeof context.aiApplyPageAction, 'function');
    const manifest = JSON.parse(await readFile(path.join(output, 'chrome/manifest.json'), 'utf8'));
    assert.deepEqual(manifest.background, { service_worker: 'background.bundle.js' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('bridge:focusRunTab activates a saved blocker tab and window when available', async (t) => {
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
  });
  const updatedTabs = [];
  const updatedWindows = [];
  const mock = chromeMock({
    storage: {
      linearJobSettings: {
        apiBase: 'https://api.example.com',
        appBase: 'https://linearbits.com/jobs',
        connectionToken: 'ljx_secret',
      },
      linearJobAccountIdV1: 'https://api.example.com|profile-1',
      linearJobAiApply: {
        enabled: true,
        needsUser: {
          'linear-job-ai-apply-run-99': { tabId: 42, windowId: 7 },
          'linear-job-ai-apply-run-77': {
            tabId: 43,
            windowId: 7,
            allowedOrigins: ['https://jobs.example.com'],
          },
        },
      },
    },
  });
  mock.chrome.tabs.update = async (tabId, props) => {
    updatedTabs.push([tabId, props]);
    return { id: tabId };
  };
  mock.chrome.windows = {
    update: async (windowId, props) => {
      updatedWindows.push([windowId, props]);
      return { id: windowId };
    },
  };
  globalThis.chrome = mock.chrome;
  globalThis.fetch = async () => new Response('{}', { status: 200 });
  await import(`../background.js?focus-tab=${Date.now()}`);
  const accountFingerprint = await accountFingerprintFor('profile-1');
  const bridgeSender = {
    id: 'linear-job-extension',
    frameId: 0,
    url: 'https://linearbits.com/jobs/apply/ai',
    tab: { id: 1, url: 'https://linearbits.com/jobs/apply/ai' },
  };
  const res = await mock.send(
    { action: 'bridge:focusRunTab', runId: 'run-99', accountFingerprint },
    bridgeSender,
  );
  assert.equal(res.ok, true);
  assert.equal(res.focused, true);
  assert.deepEqual(updatedTabs, [[42, { active: true }]]);
  assert.deepEqual(updatedWindows, [[7, { focused: true }]]);

  const missing = await mock.send(
    { action: 'bridge:focusRunTab', runId: 'missing', accountFingerprint },
    bridgeSender,
  );
  assert.equal(missing.ok, true);
  assert.equal(missing.focused, false);

  const telemetry = await mock.send({ action: 'bridge:getTelemetry' }, bridgeSender);
  assert.equal(telemetry.ok, true);
  assert.equal(telemetry.telemetry.enabled, true);
  assert.deepEqual(telemetry.telemetry.recentEvents, []);

  const missingSnap = await mock.send(
    { action: 'bridge:getRunSnapshot', runId: 'missing', accountFingerprint },
    bridgeSender,
  );
  assert.equal(missingSnap.ok, true);
  assert.equal(missingSnap.snapshot, null);

  // A handed-off tab is only read while it still shows the run's own site.
  const tabUrls = { 42: 'https://mail.example.com/inbox', 43: 'https://mail.example.com/inbox' };
  const scripted = [];
  mock.chrome.tabs.get = async (tabId) => ({ id: tabId, url: tabUrls[tabId] });
  mock.chrome.scripting = {
    executeScript: async ({ target, func }) => {
      if (func?.isPageDep) return [];
      scripted.push(target.tabId);
      return [{ result: { url: tabUrls[target.tabId], fields: [] } }];
    },
  };
  for (const runId of ['run-99', 'run-77']) {
    const stale = await mock.send(
      { action: 'bridge:getRunSnapshot', runId, accountFingerprint },
      bridgeSender,
    );
    assert.equal(stale.snapshot, null, runId);
  }
  assert.deepEqual(scripted, []);
  tabUrls[43] = 'https://jobs.example.com/apply/1';
  const live = await mock.send(
    { action: 'bridge:getRunSnapshot', runId: 'run-77', accountFingerprint },
    bridgeSender,
  );
  assert.equal(live.snapshot?.url, 'https://jobs.example.com/apply/1');
  assert.deepEqual(scripted, [43]);
});

test('a handed-off run records the sites it was allowed on for later snapshots', async () => {
  const state = {};
  const transport = createAiApplyTransport({
    api: { tabs: { update: async () => ({}) }, notifications: { create: async () => {} } },
    timing: { heartbeatMs: 60_000 },
    now: () => Date.now(),
    sleep: async () => {},
    getSettings: async () => ({}),
    readState: async () => state,
    writeState: async (patch) => Object.assign(state, patch),
    runnerId: async () => 'runner-1',
    onSubmitted() {},
  });
  const ctx = {
    runId: 'run-7',
    tabId: 43,
    windowId: 7,
    finished: true,
    startedAt: Date.now(),
    packet: { job: {} },
    allowedOrigins: new Set(['https://jobs.example.com']),
  };
  await assert.rejects(transport.handOff(ctx, 'blocked', 'captcha', 'Needs you'), /handoff/);
  assert.deepEqual(state.needsUser['linear-job-ai-apply-run-7'], {
    tabId: 43,
    windowId: 7,
    allowedOrigins: ['https://jobs.example.com'],
  });
});

test('refuses to enable AI Apply runner when status reports entitled false', async (t) => {
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({ enabled: false, entitled: false, mode: 'manual', queued: 1, needsUser: 0 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  const mock = chromeMock({
    permission: true,
    storage: {
      linearJobSettings: {
        apiBase: 'https://api.example.com',
        appBase: 'https://app.example.com/jobs',
        connectionToken: 'ljx_secret',
      },
    },
  });
  globalThis.chrome = mock.chrome;
  await import(`../background.js?ai-apply-pro=${Date.now()}`);
  const res = await mock.send({ action: 'aiApply:setEnabled', enabled: true });
  assert.equal(res.ok, false);
  assert.match(res.error, /Pro/i);
  assert.equal(mock.storage.linearJobAiApply?.enabled, false);
  assert.equal(mock.storage.linearJobAiApply?.pauseReason, 'pro');
});

test('a connection whose bootstrap scopes lack apply:run reports pauseReason scope to the popup and the web', async (t) => {
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
  });
  const requests = [];
  let inboxItems = null;
  globalThis.fetch = async (url, init = {}) => {
    requests.push(String(url));
    if (String(url).endsWith('/bootstrap')) {
      return new Response(
        JSON.stringify({
          profile: { profileId: 'p1', fullName: 'Sam' },
          scopes: ['applications:read', 'applications:write', 'vault:read', 'mail:read'],
          answers: [{ question: 'Why?', answer: 'Session only answer' }],
        }),
        { status: 200 },
      );
    }
    if (String(url).includes('/inbox/summary') && inboxItems) {
      return new Response(JSON.stringify({ address: 'sam@apply.example', items: inboxItems }), {
        status: 200,
      });
    }
    if (String(url).includes('/inbox/summary')) {
      return new Response(
        JSON.stringify({
          address: 'sam@apply.example',
          verification: {
            found: true,
            code: '424242',
            link: 'https://evil.example/verify',
            from: 'noreply@evil.example',
            subject: 'Verify',
            receivedAt: '2026-12-14T10:00:00Z',
            senderVerified: false,
          },
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({ error: 'Missing scope.', code: 'insufficient_scope', scope: 'apply:run' }),
      { status: 403 },
    );
  };
  const mock = chromeMock({
    permission: true,
    storage: {
      linearJobSettings: {
        apiBase: 'https://linearbits.com',
        appBase: 'https://linearbits.com/jobs',
        connectionToken: 'ljx_no_ai',
      },
    },
  });
  const session = {};
  mock.chrome.storage.session = {
    async get(key) {
      return { [key]: session[key] };
    },
    async set(values) {
      Object.assign(session, values);
    },
    async remove(key) {
      delete session[key];
    },
  };
  globalThis.chrome = mock.chrome;
  await import(`../background.js?ai-apply-scope=${Date.now()}`);

  const boot = await mock.send({ action: 'getCompanionBootstrap', refresh: true });
  assert.equal(boot.ok, true);
  assert.deepEqual(mock.storage.linearJobBootstrapCache.scopes, [
    'applications:read',
    'applications:write',
    'vault:read',
    'mail:read',
  ]);
  assert.equal('answers' in mock.storage.linearJobBootstrapCache, false);
  assert.equal(session.linearJobSavedAnswersV1[0].answer, 'Session only answer');

  const state = await mock.send({ action: 'aiApply:getState' });
  assert.equal(state.pauseReason, 'scope');
  const enable = await mock.send({ action: 'aiApply:setEnabled', enabled: true });
  assert.equal(enable.ok, false);
  assert.equal(
    enable.error,
    "This browser's Linear Jobs connection doesn't allow AI Apply. Re-pair from Linear Jobs → AI Apply → Setup.",
  );
  assert.equal(
    requests.some((url) => url.includes('/ai-apply/')),
    false,
  );

  const bridgeSender = {
    id: 'linear-job-extension',
    frameId: 0,
    url: 'https://linearbits.com/jobs/apply/ai',
    tab: { id: 1, url: 'https://linearbits.com/jobs/apply/ai' },
  };
  const ping = await mock.send({ action: 'bridge:ping' }, bridgeSender);
  assert.equal(ping.aiApplyPauseReason, 'scope');
  assert.equal(ping.aiApply.pauseReason, 'scope');

  // A scope 403 elsewhere is a rejected request, not a revoked connection.
  const fit = await mock.send({ action: 'listResumes' });
  assert.equal(fit.ok, false);
  assert.equal(fit.code, 'insufficient_scope');
  assert.equal(await storedToken(mock.storage), 'ljx_no_ai');

  const inbox = await mock.send({ action: 'getInboxSummary' });
  assert.deepEqual(
    inbox.items.map(({ code, verificationLink, senderVerified }) => ({
      code,
      verificationLink,
      senderVerified,
    })),
    [{ code: '424242', verificationLink: '', senderVerified: false }],
  );

  // Only an explicit senderVerified: true keeps a link; a missing or odd value never does.
  inboxItems = [
    {
      subject: 'Verified',
      code: '111111',
      verificationLink: 'https://ats.example/v',
      senderVerified: true,
    },
    {
      subject: 'Missing',
      code: '222222',
      verificationLink: 'https://evil.example/v',
      link: 'https://evil.example/v',
    },
    {
      subject: 'Truthy',
      code: '333333',
      verificationLink: 'https://evil.example/v',
      senderVerified: 'yes',
    },
  ];
  const listed = await mock.send({ action: 'getInboxSummary' });
  assert.deepEqual(
    listed.items.map(({ code, verificationLink, link, senderVerified }) => ({
      code,
      verificationLink,
      link,
      senderVerified,
    })),
    [
      {
        code: '111111',
        verificationLink: 'https://ats.example/v',
        link: undefined,
        senderVerified: true,
      },
      { code: '222222', verificationLink: '', link: '', senderVerified: false },
      { code: '333333', verificationLink: '', link: '', senderVerified: false },
    ],
  );
  inboxItems = null;
});

test('after Submit, a run that reaches the page limit is handed off as uncertain-submit', async () => {
  const state = {};
  const api = {
    tabs: { update: async () => ({}), get: async (id) => ({ id }) },
    windows: { update: async () => ({}) },
    notifications: { create: async () => {} },
  };
  const posted = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    posted.push([String(url), init.body ? JSON.parse(init.body) : null]);
    return new Response(JSON.stringify({}), { status: 200 });
  };
  try {
    const transport = createAiApplyTransport({
      api,
      timing: {
        heartbeatMs: 60_000,
        finishRetryMs: 1,
        requestTimeoutMs: 5_000,
        requestRetries: 1,
        retryLongMs: 1,
      },
      now: () => Date.now(),
      sleep: async () => {},
      getSettings: async () => ({ apiBase: 'https://api.example.com', connectionToken: 'ljx' }),
      readState: async () => state,
      writeState: async (patch) => Object.assign(state, patch),
      runnerId: async () => 'runner-1',
      onSubmitted() {},
    });
    const ctx = {
      runId: 'run-8',
      tabId: 44,
      windowId: 7,
      startedAt: Date.now(),
      deadline: Date.now() + 60_000,
      packet: { job: {} },
      allowedOrigins: new Set(),
      pages: 12,
      maxPages: 12,
      submitClicked: true,
    };
    await assert.rejects(transport.beginTransition(ctx), (error) => error.kind === 'handoff');
    const finish = posted.find(([url]) => url.endsWith('/ai-apply/runs/run-8/finish'));
    assert.equal(finish[1].outcome, 'needs_user');
    assert.equal(finish[1].reason, 'uncertain-submit');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
