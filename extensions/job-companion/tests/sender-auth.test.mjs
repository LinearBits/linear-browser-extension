import test from 'node:test';
import assert from 'node:assert/strict';
import { storedToken } from './tokenVaultHarness.mjs';
import { accountFingerprintFor } from '../background-connection.js';

test('background rejects privileged messages from foreign extensions and content scripts', async (t) => {
  let onMessage;
  const settingsKey = 'linearJobSettings';
  const storage = {
    [settingsKey]: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'super-secret-token',
    },
    linearJobOutbox: [
      {
        id: 'queued-1',
        kind: 'application-upsert',
        payload: {
          clientEventId: 'queued-1',
          url: 'https://jobs.example.com/job/1',
          canonicalUrl: 'https://jobs.example.com/job/1',
          status: 'saved',
          title: 'Engineer',
          company: 'Linear',
          detection: { fingerprint: 'fp-1', evidence: 'manual' },
        },
        attempts: 0,
        nextAttemptAt: 0,
        terminal: false,
        paused: false,
      },
    ],
  };
  const requests = [];
  const event = (capture) => ({
    addListener(listener) {
      if (capture) onMessage = listener;
    },
  });
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (path = '') => `chrome-extension://linear-job-extension/${path}`,
      getManifest: () => ({ version: '0.3.0' }),
      onMessage: event(true),
      onInstalled: event(false),
      onStartup: event(false),
    },
    alarms: { create() {}, onAlarm: event(false) },
    tabs: {
      async query() {
        return [{ id: 1, url: 'https://jobs.example.com/job/1' }];
      },
      onRemoved: event(false),
    },
    action: {
      async setBadgeText() {},
      async setBadgeBackgroundColor() {},
      async setTitle() {},
    },
    permissions: {
      async contains() {
        return false;
      },
    },
    scripting: {
      async executeScript() {
        return [];
      },
      async getRegisteredContentScripts() {
        return [];
      },
    },
    storage: {
      local: {
        async get(key) {
          if (Array.isArray(key))
            return Object.fromEntries(key.map((item) => [item, storage[item]]));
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
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return {
      ok: true,
      status: 200,
      async json() {
        return { status: 'saved', apiVersion: '2026-07-21' };
      },
    };
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
  });

  await import(`../background.js?sender-auth=${Date.now()}`);
  const send = (message, sender) =>
    new Promise((resolve) => {
      assert.equal(onMessage(message, sender, resolve), true);
    });

  const foreign = await send(
    {
      action: 'setSettings',
      settings: { apiBase: 'https://attacker.example' },
    },
    { id: 'evil-extension' },
  );
  assert.equal(foreign.ok, false);
  assert.match(foreign.error, /Unauthorized sender/i);
  assert.equal(storage[settingsKey].apiBase, 'https://api.example.com');
  assert.equal(await storedToken({ linearJobSettings: storage[settingsKey] }), 'super-secret-token');
  for (const action of [
    'bridge:setAiApplyRunner',
    'bridge:runAiApplyNow',
    'bridge:focusRunTab',
    'bridge:getTelemetry',
    'bridge:getRunSnapshot',
  ]) {
    const otherWorkspace = await send(
      { action, enabled: true },
      {
        id: 'linear-job-extension',
        frameId: 0,
        url: 'http://localhost:4321/jobs/apply/ai',
        tab: { id: 9, url: 'http://localhost:4321/jobs/apply/ai' },
      },
    );
    assert.equal(otherWorkspace.ok, false);
    assert.match(otherWorkspace.error, /another workspace/);
  }
  assert.equal(requests.length, 0);

  const fromContentScript = await send(
    { action: 'fill' },
    {
      id: 'linear-job-extension',
      tab: { id: 9, url: 'https://jobs.example.com/job/1' },
      url: 'https://jobs.example.com/job/1',
    },
  );
  assert.equal(fromContentScript.ok, false);
  assert.match(fromContentScript.error, /Unauthorized sender/i);

  for (const blockedAction of ['inspect', 'getSettings', 'getDiagnostics', 'diagnostics']) {
    const attempt = await send(
      { action: blockedAction },
      {
        id: 'linear-job-extension',
        tab: { id: 9, url: 'https://jobs.example.com/job/1' },
        url: 'https://jobs.example.com/job/1',
      },
    );
    assert.equal(attempt.ok, false, `${blockedAction} rejected from content script`);
    assert.match(attempt.error, /Unauthorized sender/i);
  }
  assert.equal(requests.length, 0);

  const fromPopup = await send(
    { action: 'getSettings' },
    { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' },
  );
  assert.equal(fromPopup.ok, true);
  assert.equal(fromPopup.settings.connected, true);

  // apiBase change without a new token must clear the token, never flush to the attacker.
  const redirected = await send(
    {
      action: 'setSettings',
      settings: { apiBase: 'https://attacker.example', appBase: 'https://app.example.com' },
    },
    { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' },
  );
  assert.equal(redirected.ok, true);
  assert.equal(storage[settingsKey].apiBase, 'https://attacker.example');
  assert.equal(await storedToken({ linearJobSettings: storage[settingsKey] }), '');
  assert.equal(
    requests.some((request) => String(request.url).includes('attacker.example')),
    false,
  );
});

test('background rejects unvalidated save payloads', async (t) => {
  let onMessage;
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'token',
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
      getURL: (path = '') => `chrome-extension://linear-job-extension/${path}`,
      getManifest: () => ({ version: '0.3.0' }),
      onMessage: event(true),
      onInstalled: event(false),
      onStartup: event(false),
    },
    alarms: { create() {}, onAlarm: event(false) },
    tabs: {
      async query() {
        return [];
      },
      onRemoved: event(false),
    },
    action: {
      async setBadgeText() {},
      async setBadgeBackgroundColor() {},
      async setTitle() {},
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
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    async json() {
      return {};
    },
  });
  t.after(() => {
    delete globalThis.chrome;
  });

  await import(`../background.js?validate-save=${Date.now()}`);
  const send = (message) =>
    new Promise((resolve) => {
      onMessage(
        message,
        { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' },
        resolve,
      );
    });

  const rejected = await send({
    action: 'save',
    job: {
      url: 'https://example.com',
      canonicalUrl: 'https://example.com',
      title: '',
      detection: { confidence: 0.1 },
    },
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'not_a_job');
  assert.equal(storage.linearJobOutbox.length, 0);
});

test('bridge:* actions allow only top-frame LinearBits/localhost origins and block external tabs or subframes (F1)', async (t) => {
  let onMessage;
  const storage = {
    linearJobSettings: {
      apiBase: 'http://127.0.0.1:8080',
      appBase: 'http://127.0.0.1:5173/jobs',
      connectionToken: '',
    },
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
        return [];
      },
      onRemoved: event(false),
    },
    action: {
      async setBadgeText() {},
      async setBadgeBackgroundColor() {},
      async setTitle() {},
    },
    permissions: {
      async contains() {
        return false;
      },
    },
    scripting: {
      async executeScript() {
        return [];
      },
      async getRegisteredContentScripts() {
        return [];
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
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        apiVersion: '2026-11-11',
        profile: { profileId: 'profile-ada', fullName: 'Ada Lovelace' },
      };
    },
  });
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
  });

  await import(`../background.js?bridge-auth=${Date.now()}`);
  const send = (message, sender) =>
    new Promise((resolve) => {
      onMessage(message, sender, resolve);
    });

  // 1. External job tab trying to invoke bridge:pair is strictly rejected
  const fromJobTab = await send(
    {
      action: 'bridge:pair',
      apiBase: 'http://127.0.0.1:8080',
      appBase: 'http://127.0.0.1:5173/jobs',
      connectionToken: 'lj_ext_stolen',
    },
    {
      id: 'linear-job-extension',
      frameId: 0,
      tab: { id: 5, url: 'https://boards.greenhouse.io/acme/jobs/1' },
      url: 'https://boards.greenhouse.io/acme/jobs/1',
    },
  );
  assert.equal(fromJobTab.ok, false);
  assert.match(fromJobTab.error, /Unauthorized sender/i);
  assert.equal(await storedToken(storage), '');

  // 2. Embedded iframe (frameId: 2) on LinearBits page is strictly rejected
  const fromSubframe = await send(
    { action: 'bridge:ping' },
    {
      id: 'linear-job-extension',
      frameId: 2,
      tab: { id: 6, url: 'https://linearbits.com/jobs' },
      url: 'https://linearbits.com/jobs',
    },
  );
  assert.equal(fromSubframe.ok, false);
  assert.match(fromSubframe.error, /Unauthorized sender/i);

  // 3. Top-frame LinearBits / localhost origin succeeds without exposing token
  const pingOk = await send(
    { action: 'bridge:ping' },
    {
      id: 'linear-job-extension',
      frameId: 0,
      tab: { id: 7, url: 'http://127.0.0.1:5173/jobs' },
      url: 'http://127.0.0.1:5173/jobs',
    },
  );
  assert.equal(pingOk.ok, true);
  assert.equal(pingOk.version, '0.5.0');
  assert.equal('connectionToken' in pingOk, false);

  const localPage = {
    id: 'linear-job-extension',
    frameId: 0,
    tab: { id: 7, url: 'http://127.0.0.1:5173/jobs' },
    url: 'http://127.0.0.1:5173/jobs',
  };
  const localPair = {
    action: 'bridge:pair',
    apiBase: 'http://127.0.0.1:8080',
    appBase: 'http://127.0.0.1:5173/jobs',
    connectionToken: 'lj_ext_valid_123',
  };
  const withoutGesture = await send(localPair, localPage);
  assert.equal(withoutGesture.ok, false);
  assert.equal(withoutGesture.error, 'Click the button again to confirm.');
  assert.equal(await storedToken(storage), '');

  const asked = await send({ ...localPair, userActivation: true }, localPage);
  assert.equal(asked.ok, true, asked.error);
  assert.equal(asked.pendingConfirmation, true, 'a first pair waits for the extension-owned confirmation');
  assert.equal(await storedToken(storage), '');
  const confirmPage = { id: 'linear-job-extension', frameId: 0, url: 'chrome-extension://linear-job-extension/pair-confirm.html' };
  const deniedPending = await send({ action: 'getPendingPairing' }, localPage);
  assert.equal(deniedPending.ok, false, 'the page never sees or answers its own pairing request');
  const { pending } = await send({ action: 'getPendingPairing' }, confirmPage);
  const pairOk = await send({ action: 'confirmPairing', id: pending.id, accept: true }, confirmPage);
  assert.equal(pairOk.ok, true, pairOk.error);
  assert.equal(pairOk.connected, true);
  assert.equal(await storedToken(storage), 'lj_ext_valid_123');
  assert.equal(
    JSON.stringify(pairOk).includes('lj_ext_valid_123'),
    false,
    'token never echoed back',
  );

  // 4. PRIVILEGED_ACTIONS require an own extension document URL (blocks empty sender.url bypass)
  for (const action of ['getCompanionBootstrap', 'aiApply:getState']) {
    const deniedNoUrl = await send({ action }, { id: 'linear-job-extension', frameId: 0 });
    assert.equal(deniedNoUrl.ok, false);
    assert.match(deniedNoUrl.error, /Unauthorized sender/i);

    const allowedExtDoc = await send(
      { action },
      {
        id: 'linear-job-extension',
        frameId: 0,
        url: 'chrome-extension://linear-job-extension/popup.html',
      },
    );
    assert.equal(allowedExtDoc.ok, true);
  }

  const forkOrigin = 'https://learn.example.test:8443';
  globalThis.chrome.runtime.getManifest = () => ({ version: '0.5.0', homepage_url: forkOrigin });
  delete storage.linearJobSettings;
  await import(`../background.js?workspace-auth=${Date.now()}`);

  const workspaceSender = (origin) => ({
    id: 'linear-job-extension',
    frameId: 0,
    tab: { id: 8, url: `${origin}/jobs` },
    url: `${origin}/jobs`,
  });
  for (const origin of ['https://linearbits.com', 'https://learn.example.test']) {
    const result = await send({ action: 'bridge:ping' }, workspaceSender(origin));
    assert.equal(result.ok, false);
    assert.match(result.error, /Unauthorized sender/i);
  }

  const forkSender = workspaceSender(forkOrigin);
  const pair = { action: 'bridge:pair', connectionToken: 'lj_ext_fork_fixture', userActivation: true };
  const otherApi = await send({ ...pair, apiBase: 'https://linearbits.com' }, forkSender);
  assert.equal(otherApi.ok, false);
  const otherApp = await send({ ...pair, appBase: 'https://linearbits.com/jobs' }, forkSender);
  assert.equal(otherApp.ok, false);
  assert.equal(storage.linearJobSettings, undefined);

  const forkAsked = await send(pair, forkSender);
  assert.equal(forkAsked.pendingConfirmation, true, forkAsked.error);
  const forkPending = (await send({ action: 'getPendingPairing' }, confirmPage)).pending;
  const paired = await send({ action: 'confirmPairing', id: forkPending.id, accept: true }, confirmPage);
  assert.equal(paired.ok, true, paired.error);
  assert.equal(paired.settings.apiBase, forkOrigin);
  assert.equal(paired.settings.appBase, `${forkOrigin}/jobs`);
  assert.equal(JSON.stringify(paired).includes(pair.connectionToken), false);
});

test('linearbits-bridge preserves bridge:* action over spoofed payload.action', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const source = readFileSync(new URL('../linearbits-bridge.js', import.meta.url), 'utf8');
  let messageListener;
  const sent = [];
  const posted = [];
  const win = {
    location: { origin: 'https://linearbits.com', pathname: '/jobs/apply/ai' },
    addEventListener(type, fn) {
      if (type === 'message') messageListener = fn;
    },
    dispatchEvent() {},
    postMessage(data) {
      posted.push(data);
    },
  };
  win.window = win;
  runInNewContext(source, {
    window: win,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    chrome: {
      runtime: {
        lastError: null,
        async sendMessage(msg) {
          sent.push(msg);
          return { ok: true };
        },
      },
    },
  });
  messageListener({
    source: win,
    origin: 'https://linearbits.com',
    data: {
      channel: 'linear-job-companion',
      source: 'linearbits-web',
      type: 'ping',
      requestId: 'req-1',
      payload: { action: 'save', extra: 1 },
    },
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'bridge:ping');
  assert.equal(sent[0].extra, 1);
  assert.equal(sent[0].userActivation, false);
});

test('linearbits-bridge stamps user activation itself and serves only the Jobs app on production', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const source = readFileSync(new URL('../linearbits-bridge.js', import.meta.url), 'utf8');
  let messageListener;
  const sent = [];
  const activation = { isActive: false };
  const win = {
    location: { origin: 'https://linearbits.com', pathname: '/jobs' },
    addEventListener(type, fn) {
      if (type === 'message') messageListener = fn;
    },
    dispatchEvent() {},
    postMessage() {},
  };
  win.window = win;
  runInNewContext(source, {
    window: win,
    navigator: { userActivation: activation },
    CustomEvent: class CustomEvent {},
    chrome: {
      runtime: {
        async sendMessage(msg) {
          sent.push(msg);
          return { ok: true };
        },
      },
    },
  });
  const post = (payload) =>
    messageListener({
      source: win,
      origin: 'https://linearbits.com',
      data: { channel: 'linear-job-companion', source: 'linearbits-web', type: 'pair', requestId: 'r', payload },
    });
  const settle = () => new Promise((r) => setTimeout(r, 5));

  post({ token: 'ljx_page', userActivation: true });
  await settle();
  assert.equal(sent.at(-1).userActivation, false, 'a page cannot claim a gesture');

  activation.isActive = true;
  post({ token: 'ljx_page', userActivation: false });
  await settle();
  assert.equal(sent.at(-1).userActivation, true);

  win.location.pathname = '/learn';
  post({ token: 'ljx_page' });
  await settle();
  assert.equal(sent.length, 2, 'other LinearBits apps cannot reach the extension');
});

test('bridge 0.7: ping reports capabilities, week counts, and stores the app theme; openJob and pairing are guarded', async (t) => {
  let onMessage;
  const created = [];
  const panels = [];
  const today = new Date();
  const storage = {
    linearJobSettings: {
      apiBase: 'https://linearbits.com',
      appBase: 'https://linearbits.com/jobs',
      connectionToken: 'ljx_existing',
    },
    linearJobActivityV1: [
      {
        at: today.toISOString(),
        status: 'applied',
        key: 'a',
        title: 'Hidden title',
        company: 'Hidden co',
      },
    ],
    linearJobWeeklyGoal: 4,
    linearJobSnippetsV1: [{ id: 's1', label: 'Portfolio', value: 'https://x' }],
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
      getManifest: () => ({ version: '0.7.0' }),
      onMessage: event(true),
      onInstalled: event(false),
      onStartup: event(false),
    },
    alarms: { create() {}, onAlarm: event(false) },
    tabs: {
      async query() {
        return [];
      },
      async create(options) {
        created.push(options);
        return { id: 99, ...options };
      },
      onRemoved: event(false),
    },
    sidePanel: {
      async open(options) {
        panels.push(options);
      },
    },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: {
      async contains() {
        return false;
      },
    },
    scripting: {
      async executeScript() {
        return [];
      },
      async getRegisteredContentScripts() {
        return [];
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
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    async json() {
      return { apiVersion: '2026-11-11', profile: { profileId: 'p', fullName: 'Ada' } };
    },
  });
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
  });

  await import(`../background.js?bridge-07=${Date.now()}`);
  const send = (message, sender) => new Promise((resolve) => onMessage(message, sender, resolve));
  const page = {
    id: 'linear-job-extension',
    frameId: 0,
    tab: { id: 7, windowId: 3, url: 'https://linearbits.com/jobs' },
    url: 'https://linearbits.com/jobs',
  };

  const ping = await send({ action: 'bridge:ping', theme: 'dark' }, page);
  assert.equal(ping.ok, true);
  assert.deepEqual(ping.capabilities.slice(0, 6), [
    'openJob',
    'companionStats',
    'themeSync',
    'followUpSync',
    'pairing-codes',
    'connectionInfo',
  ]);
  assert.ok(ping.capabilities.includes('pairing-codes'));
  assert.equal(ping.companion.weekApplied, 1);
  assert.equal(ping.companion.weeklyGoal, 4);
  assert.equal(ping.companion.snippets, 1);
  assert.equal(JSON.stringify(ping).includes('Hidden'), false, 'titles and companies stay local');
  assert.equal(storage.linearJobAppTheme, 'dark');
  await send({ action: 'bridge:ping', theme: 'sepia' }, page);
  assert.equal(storage.linearJobAppTheme, 'dark', 'unknown themes are ignored');

  const opened = await send(
    {
      action: 'bridge:openJob',
      url: 'https://boards.greenhouse.io/acme/jobs/1',
      handoff: {
        jobId: 'job-123',
        title: 'Staff Contract Engineer',
        company: 'Acme',
        employmentType: 'contract',
        contractType: 'w2',
      },
    },
    page,
  );
  assert.equal(opened.ok, true);
  assert.equal(opened.sidePanel, true);
  assert.deepEqual(panels, [{ windowId: 3 }]);
  assert.equal(created.at(-1).url, 'https://boards.greenhouse.io/acme/jobs/1');
  assert.equal(created.at(-1).openerTabId, 7);
  // Extension popup can consume the sanitized handoff once; content scripts cannot.
  const blockedConsume = await send({ action: 'consumePendingHandoff' }, page);
  assert.equal(blockedConsume.ok, false);
  const popupSender = {
    id: 'linear-job-extension',
    frameId: 0,
    url: 'chrome-extension://linear-job-extension/popup.html',
  };
  const consumed = await send({ action: 'consumePendingHandoff' }, popupSender);
  assert.equal(consumed.ok, true);
  assert.equal(consumed.handoff.jobId, 'job-123');
  const secondConsume = await send({ action: 'consumePendingHandoff' }, popupSender);
  assert.equal(secondConsume.handoff, null);
  for (const privAction of ['getFollowUpQueue', 'actFollowUp', 'getTodayCounts']) {
    const denied = await send({ action: privAction }, page);
    assert.equal(denied.ok, false, `${privAction} must be denied from web content scripts`);
  }
  const badLink = await send({ action: 'bridge:openJob', url: 'javascript:alert(1)' }, page);
  assert.equal(badLink.ok, false);

  const hijack = await send(
    {
      action: 'bridge:pair',
      apiBase: 'https://evil.example',
      connectionToken: 'ljx_attacker',
      userActivation: true,
    },
    page,
  );
  assert.equal(hijack.ok, false);
  assert.match(hijack.error, /only allowed with LinearBits/);
  assert.equal(await storedToken(storage), 'ljx_existing');
});

test('F080: rejects untrusted appBase, silent cross-workspace/account re-pair, and cross-workspace openJob/openSidePanel', async (t) => {
  let onMessage;
  const createdTabs = [];
  const openedPanels = [];
  const storage = {
    linearJobSettings: {
      apiBase: 'https://linearbits.com',
      appBase: 'https://linearbits.com/jobs',
      connectionToken: 'ljx_user_a',
    },
    linearJobAccountIdV1: 'https://linearbits.com|profile-a',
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
      getManifest: () => ({ version: '0.8.4' }),
      onMessage: event(true),
      onInstalled: event(false),
      onStartup: event(false),
    },
    alarms: { create() {}, onAlarm: event(false) },
    tabs: {
      async query() { return []; },
      async create(opts) { createdTabs.push(opts); return { id: 42, ...opts }; },
      onRemoved: event(false),
    },
    sidePanel: {
      async open(opts) { openedPanels.push(opts); },
    },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: { async contains() { return false; } },
    scripting: {
      async executeScript() { return []; },
      async getRegisteredContentScripts() { return []; },
    },
    storage: {
      local: {
        async get(key) {
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) { Object.assign(storage, values); },
        async remove(key) { delete storage[key]; },
      },
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    const auth = options?.headers?.Authorization || '';
    const profileId = auth.includes('ljx_user_b') ? 'profile-b' : 'profile-a';
    return {
      ok: true,
      status: 200,
      async json() {
        return { apiVersion: '2026-11-11', profile: { profileId, fullName: profileId } };
      },
    };
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
  });

  await import(`../background.js?f080=${Date.now()}`);
  await new Promise((r) => setTimeout(r, 0));
  const send = (message, sender) => new Promise((resolve) => onMessage(message, sender, resolve));
  const prodSender = {
    id: 'linear-job-extension',
    frameId: 0,
    tab: { id: 10, windowId: 5, url: 'https://linearbits.com/jobs' },
    url: 'https://linearbits.com/jobs',
  };
  const devSender = {
    id: 'linear-job-extension',
    frameId: 0,
    tab: { id: 11, windowId: 6, url: 'http://localhost:5173/jobs' },
    url: 'http://localhost:5173/jobs',
  };

  // 1. Arbitrary HTTPS appBase is rejected even when homepage_url is unset.
  const badAppBase = await send(
    {
      action: 'bridge:pair',
      apiBase: 'https://linearbits.com',
      appBase: 'https://evil.example/jobs',
      connectionToken: 'ljx_user_a',
      userActivation: true,
    },
    prodSender,
  );
  assert.equal(badAppBase.ok, false);
  assert.match(badAppBase.error, /LinearBits/);

  // 2. Cross-workspace openJob and openSidePanel are rejected.
  const crossOpenJob = await send(
    { action: 'bridge:openJob', url: 'https://boards.greenhouse.io/acme/jobs/1' },
    devSender,
  );
  assert.equal(crossOpenJob.ok, false);
  assert.match(crossOpenJob.error, /another workspace/);
  assert.equal(createdTabs.length, 0);

  const crossOpenPanel = await send({ action: 'bridge:openSidePanel' }, devSender);
  assert.equal(crossOpenPanel.ok, false);
  assert.match(crossOpenPanel.error, /another workspace/);
  assert.equal(openedPanels.length, 0);

  // 3. A page cannot re-pair the extension with a different server, even when it asks to.
  const diffServer = await send(
    {
      action: 'bridge:pair',
      apiBase: 'http://localhost:8080',
      appBase: 'http://localhost:5173/jobs',
      connectionToken: 'ljx_local',
      userActivation: true,
      confirmSwitch: true,
      force: true,
    },
    devSender,
  );
  assert.equal(diffServer.ok, false);
  assert.match(diffServer.error, /already connected to another workspace/i);
  assert.equal(storage.linearJobSettings.apiBase, 'https://linearbits.com');

  // 4. Nor with a different account on the same server.
  const switchB = {
    action: 'bridge:pair',
    apiBase: 'https://linearbits.com',
    appBase: 'https://linearbits.com/jobs',
    connectionToken: 'ljx_user_b',
    userActivation: true,
  };
  const diffAccount = await send(switchB, prodSender);
  assert.equal(diffAccount.ok, false);
  assert.match(diffAccount.error, /already connected to a different account/i);
  assert.equal(await storedToken(storage), 'ljx_user_a');

  // 5. Page-supplied confirmSwitch / force are ignored.
  for (const flags of [{ confirmSwitch: true }, { force: true }, { confirmSwitch: true, force: true }]) {
    const forced = await send({ ...switchB, ...flags }, prodSender);
    assert.equal(forced.ok, false);
    assert.match(forced.error, /Disconnect in the extension first/);
    assert.equal(await storedToken(storage), 'ljx_user_a');
    assert.equal(storage.linearJobAccountIdV1, 'https://linearbits.com|profile-a');
  }

  // 6. Re-pairing the same account (a fresh token) still works.
  const refreshed = await send(
    { ...switchB, connectionToken: 'ljx_user_a_rotated' },
    prodSender,
  );
  assert.equal(refreshed.ok, true);
  assert.equal(await storedToken(storage), 'ljx_user_a_rotated');

  // 7. After Disconnect in the extension, the page may pair another account.
  const popup = { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' };
  const disconnected = await send({ action: 'setSettings', settings: { clearToken: true } }, popup);
  assert.equal(disconnected.ok, true);
  const asked = await send(switchB, prodSender);
  assert.equal(asked.pendingConfirmation, true, asked.error);
  const { pending } = await send({ action: 'getPendingPairing' }, popup);
  const paired = await send({ action: 'confirmPairing', id: pending.id, accept: true }, popup);
  assert.equal(paired.ok, true, paired.error);
  assert.equal(await storedToken(storage), 'ljx_user_b');
});

test('bridge runner commands that can start AI Apply need a user gesture; stopping never does', async (t) => {
  let onMessage;
  const storage = {
    linearJobSettings: {
      apiBase: 'https://linearbits.com',
      appBase: 'https://linearbits.com/jobs',
      connectionToken: 'ljx_token',
    },
    linearJobAccountIdV1: 'https://linearbits.com|profile-a',
    linearJobAiApply: { enabled: false },
  };
  const event = (capture) => ({ addListener(listener) { if (capture) onMessage = listener; } });
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (p = '') => `chrome-extension://linear-job-extension/${p}`,
      getManifest: () => ({ version: '0.8.4' }),
      onMessage: event(true),
      onInstalled: event(false),
      onStartup: event(false),
    },
    alarms: { create() {}, async clear() { return true; }, onAlarm: event(false) },
    tabs: { async query() { return []; }, onRemoved: event(false) },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: { async contains() { return true; } },
    scripting: {
      async executeScript() { return []; },
      async getRegisteredContentScripts() { return []; },
    },
    storage: {
      local: {
        async get(key) {
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) { Object.assign(storage, values); },
        async remove(key) { delete storage[key]; },
      },
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ enabled: true, entitled: true, mode: 'auto', queued: 0, needsUser: 0 }), {
      status: 200,
    });
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
  });
  await import(`../background.js?runner-gesture=${Date.now()}`);
  const accountFingerprint = await accountFingerprintFor('profile-a');
  const send = (message) =>
    new Promise((resolve) =>
      onMessage({ accountFingerprint, ...message }, {
        id: 'linear-job-extension',
        frameId: 0,
        tab: { id: 3, windowId: 1, url: 'https://linearbits.com/jobs/apply/ai' },
        url: 'https://linearbits.com/jobs/apply/ai',
      }, resolve),
    );

  const enableNoGesture = await send({ action: 'bridge:setAiApplyRunner', enabled: true });
  assert.deepEqual(enableNoGesture, { ok: false, error: 'Click the button again to confirm.' });
  const runNoGesture = await send({ action: 'bridge:runAiApplyNow' });
  assert.deepEqual(runNoGesture, { ok: false, error: 'Click the button again to confirm.' });
  assert.equal(storage.linearJobAiApply.enabled, false);

  const enabled = await send({ action: 'bridge:setAiApplyRunner', enabled: true, userActivation: true });
  assert.equal(enabled.ok, true);
  assert.equal(enabled.aiApplyEnabled, true);
  const runWhileOn = await send({ action: 'bridge:runAiApplyNow' });
  assert.equal(runWhileOn.ok, true, 'an already-running runner can be nudged without a gesture');

  const disabled = await send({ action: 'bridge:setAiApplyRunner', enabled: false });
  assert.equal(disabled.ok, true);
  assert.equal(storage.linearJobAiApply.enabled, false);

  const otherApp = await new Promise((resolve) =>
    onMessage({ action: 'bridge:ping' }, {
      id: 'linear-job-extension',
      frameId: 0,
      tab: { id: 4, url: 'https://linearbits.com/learn' },
      url: 'https://linearbits.com/learn',
    }, resolve),
  );
  assert.deepEqual(otherApp, { ok: false, error: 'Unauthorized sender.' });
});

test('F086: commands.onCommand, openSidePanel(windowId), and bridge:openSidePanel invoke sidePanel.open synchronously without prior await', async (t) => {
  let onMessage;
  let onCommand;
  const opened = [];
  let tabQueries = 0;
  const storage = {
    linearJobSettings: {
      apiBase: 'https://linearbits.com',
      appBase: 'https://linearbits.com/jobs',
      connectionToken: 'ljx_token',
    },
  };
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (p = '') => `chrome-extension://linear-job-extension/${p}`,
      getManifest: () => ({ version: '0.8.4' }),
      onMessage: { addListener(fn) { onMessage = fn; } },
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
    },
    commands: { onCommand: { addListener(fn) { onCommand = fn; } } },
    alarms: { create() {}, onAlarm: { addListener() {} } },
    tabs: {
      async query() { tabQueries += 1; return [{ id: 1, windowId: 999 }]; },
      onRemoved: { addListener() {} },
    },
    sidePanel: {
      open(opts) {
        opened.push(opts);
        return Promise.resolve();
      },
    },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: { async contains() { return false; } },
    scripting: {
      async executeScript() { return []; },
      async getRegisteredContentScripts() { return []; },
    },
    storage: {
      local: {
        async get(key) {
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) { Object.assign(storage, values); },
        async remove(key) { delete storage[key]; },
      },
    },
  };
  t.after(() => {
    delete globalThis.chrome;
  });

  await import(`../background.js?f086=${Date.now()}`);
  // Let startup cachedAppBase hydration complete.
  await new Promise((r) => setTimeout(r, 0));

  // 1. commands.onCommand opens sidePanel synchronously from tab arg without tabs.query.
  onCommand('_execute_side_panel', { id: 12, windowId: 88 });
  assert.deepEqual(opened, [{ windowId: 88 }]);
  assert.equal(tabQueries, 0);

  // 2. openSidePanel uses message.windowId synchronously without tabs.query.
  let openPanelDone;
  const openPanelPromise = new Promise((resolve) => { openPanelDone = resolve; });
  onMessage(
    { action: 'openSidePanel', windowId: 91 },
    { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' },
    openPanelDone,
  );
  // sidePanel.open must have been invoked synchronously before the promise resolves!
  assert.deepEqual(opened.at(-1), { windowId: 91 });
  assert.deepEqual(await openPanelPromise, { ok: true });
  assert.equal(tabQueries, 0);

  // 3. bridge:openSidePanel calls sidePanel.open synchronously before awaiting handoff save or storage.
  let bridgeDone;
  const bridgePromise = new Promise((resolve) => { bridgeDone = resolve; });
  onMessage(
    { action: 'bridge:openSidePanel', tab: 'track' },
    {
      id: 'linear-job-extension',
      frameId: 0,
      tab: { id: 15, windowId: 95, url: 'https://linearbits.com/jobs' },
      url: 'https://linearbits.com/jobs',
    },
    bridgeDone,
  );
  assert.deepEqual(opened.at(-1), { windowId: 95 });
  assert.deepEqual(await bridgePromise, { ok: true });

  // 4. Jobs hands Home a search, kept to its known parts; the control on a job page opens Role.
  const open = (message) =>
    new Promise((resolve) =>
      onMessage(
        message,
        {
          id: 'linear-job-extension',
          frameId: 0,
          tab: { id: 15, windowId: 96, url: 'https://linearbits.com/jobs' },
          url: 'https://linearbits.com/jobs',
        },
        resolve,
      ),
    );
  const search = { role: ' Nurse ', place: 'Leeds', remote: 'yes', script: '<b>' };
  assert.deepEqual(await open({ action: 'bridge:openSidePanel', handoff: { tab: 'home', search } }), { ok: true });
  const saved = storage.linearJobPendingHandoffV1;
  assert.equal(saved.tab, 'home');
  assert.deepEqual(saved.search, { role: 'Nurse', place: 'Leeds', posted: '', remote: false, type: '' });
  assert.deepEqual(await open({ action: 'overlay:openSidePanel' }), { ok: true });
  assert.deepEqual(opened.at(-1), { windowId: 96 });
  assert.equal(storage.linearJobPendingHandoffV1.tab, 'job');

  // 5. Only a panel in the window it was opened from takes it.
  const consume = (windowId) =>
    new Promise((resolve) =>
      onMessage(
        { action: 'consumePendingHandoff', windowId },
        { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' },
        resolve,
      ),
    );
  assert.equal((await consume(5)).handoff, null);
  assert.equal((await consume(96)).handoff.tab, 'job');
  assert.equal((await consume(96)).handoff, null);
});
