import test from 'node:test';
import assert from 'node:assert/strict';

const PAGE = {
  id: 'linear-job-extension',
  frameId: 0,
  tab: { id: 7, windowId: 3, url: 'https://linearbits.com/jobs' },
  url: 'https://linearbits.com/jobs',
};
const POPUP = { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' };
const ACCOUNT_P1 = 'https://linearbits.com|p1';

function settings(connectionToken) {
  return { apiBase: 'https://linearbits.com', appBase: 'https://linearbits.com/jobs', connectionToken };
}

function bootstrap(profileId, scopes) {
  return { apiVersion: '2026-11-11', profile: { profileId, fullName: profileId }, scopes };
}

async function startBackground(t, { storage, fetch }) {
  let onMessage;
  const event = (capture) => ({
    addListener(listener) {
      if (capture) onMessage = listener;
    },
  });
  const originals = { chrome: globalThis.chrome, fetch: globalThis.fetch };
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (p = '') => `chrome-extension://linear-job-extension/${p}`,
      getManifest: () => ({ version: '0.9.0' }),
      onMessage: event(true),
      onInstalled: event(),
      onStartup: event(),
    },
    alarms: { create() {}, async clear() { return true; }, onAlarm: event() },
    tabs: { async query() { return []; }, onRemoved: event() },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: { async contains() { return true; } },
    scripting: {
      async executeScript() { return []; },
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
        async remove(key) { for (const k of [key].flat()) delete storage[k]; },
      },
    },
  };
  globalThis.fetch = fetch;
  t.after(() => {
    if (originals.chrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originals.chrome;
    globalThis.fetch = originals.fetch;
  });
  await import(`../background.js?pairing=${Date.now()}-${Math.random()}`);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return (message, sender = PAGE) =>
    Promise.race([
      new Promise((resolve) => onMessage(message, sender, resolve)),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`${message.action} never replied`)), 2_000)),
    ]);
}

function server(byToken) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    const path = new URL(String(url)).pathname.replace('/api/extension/v1', '');
    const token = String(options.headers?.Authorization || '').replace('Bearer ', '');
    calls.push(`${options.method || 'GET'} ${path} ${token}`);
    const answer = byToken(token, path);
    if (answer instanceof Error) throw answer;
    if (answer instanceof Promise) return answer;
    const [status, body] = answer;
    return new Response(JSON.stringify(body), { status });
  };
  return { fetch, calls };
}

test('pairing verifies once, replies at once, and caches the verified scopes (X6)', async (t) => {
  const storage = {};
  const { fetch, calls } = server((token, path) => {
    if (path === '/bootstrap') return [200, bootstrap('p1', ['applications:read', 'applications:write', 'apply:run'])];
    // The AI Apply status refresh may take as long as it likes: the reply never waits.
    if (path === '/ai-apply/status') return new Promise(() => {});
    return [404, { error: 'Not found' }];
  });
  const send = await startBackground(t, { storage, fetch });

  const paired = await send({ action: 'bridge:pair', connectionToken: 'ljx_p1', userActivation: true });
  assert.equal(paired.ok, true, paired.error);
  assert.equal(paired.connected, true);
  assert.equal(paired.apiVersion, '2026-11-11');
  assert.deepEqual(calls.filter((call) => call.startsWith('GET /bootstrap')), ['GET /bootstrap ljx_p1']);
  assert.equal(storage.linearJobSettings.connectionToken, 'ljx_p1');
  assert.equal(storage.linearJobAccountIdV1, ACCOUNT_P1);
  assert.deepEqual(storage.linearJobBootstrapCache.scopes, ['applications:read', 'applications:write', 'apply:run']);
  assert.equal(storage.linearJobBootstrapCache.profileSummary.fullName, 'p1');
});

test('a legacy install re-pairs another account only when its old token is revoked (401)', async (t) => {
  let oldToken = [503, { error: 'Unavailable' }];
  const storage = { linearJobSettings: settings('ljx_old') };
  const { fetch } = server((token, path) => {
    if (path !== '/bootstrap') return [404, {}];
    if (token === 'ljx_old') return oldToken;
    return [200, bootstrap('p2', ['applications:read'])];
  });
  const send = await startBackground(t, { storage, fetch });
  const pair = { action: 'bridge:pair', connectionToken: 'ljx_new', userActivation: true };

  for (const failure of [[503, { error: 'Unavailable' }], [429, { error: 'Busy' }], new TypeError('fetch failed')]) {
    oldToken = failure;
    const refused = await send(pair);
    assert.equal(refused.ok, false);
    assert.match(refused.error, /Could not confirm which account/);
    assert.equal(storage.linearJobSettings.connectionToken, 'ljx_old');
  }

  oldToken = [401, { error: 'Revoked' }];
  const paired = await send(pair);
  assert.equal(paired.ok, true, paired.error);
  assert.equal(storage.linearJobSettings.connectionToken, 'ljx_new');
  assert.equal(storage.linearJobAccountIdV1, 'https://linearbits.com|p2');
});

test('a new token for the same account replaces the cached scopes and waits for a busy run', async (t) => {
  const storage = {
    linearJobSettings: settings('ljx_a'),
    linearJobAccountIdV1: ACCOUNT_P1,
    linearJobBootstrapCache: {
      updatedAt: new Date().toISOString(),
      profileSummary: { fullName: 'p1' },
      scopes: ['applications:read', 'apply:run'],
    },
    linearJobAiApply: { enabled: false, active: { runId: 'run-1' } },
  };
  const { fetch } = server((token, path) =>
    path === '/bootstrap' ? [200, bootstrap('p1', ['applications:read'])] : [404, {}],
  );
  const send = await startBackground(t, { storage, fetch });

  // A run in progress keeps its token: neither the page nor the popup swaps it.
  const busyPair = await send({ action: 'bridge:pair', connectionToken: 'ljx_b', userActivation: true });
  assert.equal(busyPair.ok, false);
  assert.match(busyPair.error, /current AI Apply run finish/);
  const busySave = await send({ action: 'setSettings', settings: { connectionToken: 'ljx_b' } }, POPUP);
  assert.equal(busySave.ok, false);
  assert.equal(storage.linearJobSettings.connectionToken, 'ljx_a');
  assert.deepEqual(storage.linearJobBootstrapCache.scopes, ['applications:read', 'apply:run']);

  storage.linearJobAiApply = { enabled: false, active: null };
  const saved = await send({ action: 'setSettings', settings: { connectionToken: 'ljx_b' } }, POPUP);
  assert.equal(saved.ok, true, saved.error);
  assert.equal(storage.linearJobSettings.connectionToken, 'ljx_b');
  assert.deepEqual(storage.linearJobBootstrapCache.scopes, ['applications:read']);
  const state = await send({ action: 'aiApply:getState' }, POPUP);
  assert.equal(state.pauseReason, 'scope', 'the old token’s apply:run no longer counts');
});

test('a disconnected install drops its whole cached bootstrap on startup', async (t) => {
  const storage = {
    linearJobSettings: settings(''),
    linearJobBootstrapCache: {
      profileSummary: { fullName: 'Former user', email: 'former@example.com' },
      scopes: ['apply:run'],
    },
  };
  await startBackground(t, { storage, fetch: async () => new Response('{}', { status: 500 }) });
  for (let i = 0; i < 20 && 'linearJobBootstrapCache' in storage; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal('linearJobBootstrapCache' in storage, false);
});

test('turning the runner on without a click is a no-op success only when it is already on', async (t) => {
  const storage = {
    linearJobSettings: settings('ljx_a'),
    linearJobAccountIdV1: ACCOUNT_P1,
    linearJobAiApply: { enabled: true },
  };
  const { fetch, calls } = server((token, path) =>
    path === '/ai-apply/status' ? [200, { enabled: true, entitled: true, mode: 'auto', queued: 0, needsUser: 0 }] : [404, {}],
  );
  const send = await startBackground(t, { storage, fetch });
  const before = calls.length;
  const nudged = await send({ action: 'bridge:setAiApplyRunner', enabled: true });
  assert.equal(nudged.ok, true, nudged.error);
  assert.equal(nudged.aiApplyEnabled, true);
  assert.equal(calls.length, before, 'no status fetch or re-enable');

  storage.linearJobAiApply = { enabled: false };
  const refused = await send({ action: 'bridge:setAiApplyRunner', enabled: true });
  assert.deepEqual(refused, { ok: false, error: 'Click the button again to confirm.' });
  const run = await send({ action: 'bridge:runAiApplyNow' });
  assert.deepEqual(run, { ok: false, error: 'Click the button again to confirm.' });
  assert.equal(storage.linearJobAiApply.enabled, false);
});
