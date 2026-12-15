import test from 'node:test';
import assert from 'node:assert/strict';

test('formAssist is popup-only and the answer chip may ask from an embedded frame', async (t) => {
  let onMessage;
  const storage = {
    linearJobSettings: { apiBase: 'https://api.example.com', appBase: 'https://app.example.com' },
  };
  const event = (capture) => ({
    addListener(listener) {
      if (capture) onMessage = listener;
    },
    removeListener() {},
  });
  const area = {
    async get(key) {
      if (Array.isArray(key)) return Object.fromEntries(key.map((item) => [item, storage[item]]));
      if (typeof key === 'string') return { [key]: storage[key] };
      return { ...storage };
    },
    async set(values) {
      Object.assign(storage, values);
    },
    async remove(key) {
      delete storage[key];
    },
  };
  const injected = [];
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (path = '') => `chrome-extension://linear-job-extension/${path}`,
      getManifest: () => ({ version: '0.3.0' }),
      onMessage: event(true),
      onInstalled: event(false),
      onStartup: event(false),
      sendMessage: async () => {},
    },
    alarms: { create() {}, onAlarm: event(false) },
    tabs: {
      async query() {
        return [{ id: 1, url: 'https://careers.acme.example/jobs/42' }];
      },
      async get() {
        return { id: 1, url: 'https://careers.acme.example/jobs/42' };
      },
      onRemoved: event(false),
      onUpdated: event(false),
      onActivated: event(false),
    },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: { async contains() {
      return false;
    } },
    scripting: {
      async executeScript(details) {
        injected.push(details);
        return [];
      },
      async getRegisteredContentScripts() {
        return [];
      },
    },
    storage: { local: area, session: area },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.chrome;
  });
  await import(`../background.js?form-assist=${Date.now()}`);
  const send = (message, sender) =>
    new Promise((resolve) => {
      const async = onMessage(message, sender, resolve);
      if (async !== true) resolve(undefined);
    });
  const page = { id: 'linear-job-extension', tab: { id: 1, url: 'https://careers.acme.example/jobs/42' } };

  const fromPage = await send({ action: 'formAssist', op: 'report' }, { ...page, frameId: 0, url: page.tab.url });
  assert.match(fromPage.error, /Unauthorized sender/);
  const popup = await send(
    { action: 'formAssist', op: 'report' },
    { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' },
  );
  assert.deepEqual(popup, { ok: true, report: null });

  const frame = { ...page, frameId: 3, url: 'https://boards.greenhouse.io/embed/job_app?for=acme' };
  const chip = await send({ action: 'overlay:suggestAnswer', question: 'Why Acme?' }, frame);
  assert.doesNotMatch(String(chip?.error || ''), /Unauthorized sender/);
  const autofill = await send({ action: 'overlay:autofill' }, frame);
  assert.match(autofill.error, /Unauthorized sender/, 'only the chip reaches the worker from a frame');
});
