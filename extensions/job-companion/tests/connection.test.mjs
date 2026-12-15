import test from 'node:test';
import assert from 'node:assert/strict';
import { storedToken } from './tokenVaultHarness.mjs';

test('candidate connection is authenticated before settings are persisted', async (t) => {
  let onMessage;
  const settingsKey = 'linearJobSettings';
  const storage = {
    [settingsKey]: {
      apiBase: 'https://old-api.example.com',
      appBase: 'https://old-app.example.com',
      connectionToken: 'old-token',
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
      getURL: (path = '') => `chrome-extension://linear-job-extension/${path}`,
      getManifest: () => ({ version: '0.3.0' }),
      onMessage: event(true),
      onInstalled: event(false),
      onStartup: event(false),
    },
    alarms: { create() {}, onAlarm: event(false) },
    tabs: { onRemoved: event(false) },
    storage: {
      local: {
        async get(key) {
          if (Array.isArray(key)) return Object.fromEntries(key.map((item) => [item, storage[item]]));
          return { [key]: storage[key] };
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
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    const accepted = options.headers.Authorization === 'Bearer new-token';
    return {
      ok: accepted,
      status: accepted ? 200 : 401,
      async json() {
        return accepted
          ? { apiVersion: '2026-07-21', connected: true, profile: { profileId: 'new-profile' }, answers: [] }
          : { error: 'Invalid token' };
      },
    };
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
  });

  await import(`../background.js?connection=${Date.now()}`);
  const send = (message) =>
    new Promise((resolve) => {
      assert.equal(
        onMessage(
          message,
          { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' },
          resolve,
        ),
        true,
      );
    });
  const candidate = {
    apiBase: 'https://new-api.example.com',
    appBase: 'https://new-app.example.com',
    connectionToken: 'new-token',
  };

  const response = await send({ action: 'testConnection', settings: candidate });
  assert.equal(response.ok, true);
  assert.equal(response.connected, true);
  assert.equal(response.apiVersion, '2026-07-21');
  assert.equal('account' in response, false);
  assert.equal(await storedToken({ linearJobSettings: storage[settingsKey] }), 'old-token');
  assert.equal(requests[0].url, 'https://new-api.example.com/api/extension/v1/bootstrap');
  assert.equal(requests[0].options.credentials, 'omit');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer new-token');

  const invalid = await send({ action: 'setSettings', settings: { ...candidate, connectionToken: 'invalid-token' } });
  assert.equal(invalid.ok, false);
  assert.equal(await storedToken({ linearJobSettings: storage[settingsKey] }), 'old-token');
  storage.linearJobOutbox = [{ id: 'legacy-pending' }];
  const ambiguous = await send({ action: 'setSettings', settings: candidate });
  assert.equal(ambiguous.ok, false);
  assert.match(ambiguous.error, /unverified previous account/);
  assert.equal(await storedToken({ linearJobSettings: storage[settingsKey] }), 'old-token');
  storage.linearJobOutbox = [];
  const saved = await send({ action: 'setSettings', settings: candidate });
  assert.equal(saved.ok, true);
  assert.equal(await storedToken({ linearJobSettings: storage[settingsKey] }), 'new-token');
});
