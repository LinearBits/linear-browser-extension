import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Window } from 'happy-dom';
import { loadOverlay } from './overlayHarness.mjs';
import './tokenVaultHarness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const popupSender = { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' };

function chromeMock(storage = {}) {
  const listeners = {};
  const event = (name) => ({
    addListener(listener) {
      listeners[name] = listener;
    },
  });
  const chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (file = '') => `chrome-extension://linear-job-extension/${file}`,
      getManifest: () => ({ version: '0.8.3' }),
      onMessage: event('message'),
      onInstalled: event('installed'),
      onStartup: event('startup'),
    },
    alarms: { create() {}, async clear() { return true; }, onAlarm: event('alarm') },
    tabs: { onRemoved: event('tab-removed'), onCreated: event('tab-created') },
    notifications: { onClicked: event('notification-clicked') },
    permissions: { async contains() { return true; } },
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
  const send = (message, sender = popupSender) =>
    new Promise((resolve) => listeners.message(message, sender, resolve));
  return { chrome, send };
}

test('background calls /api/extension/v1/job-fit and caches fit, warm contacts, and cooldowns', async (t) => {
  const origChrome = globalThis.chrome;
  const origFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    requests.push([init.method || 'GET', String(url), init.headers?.Authorization]);
    const input = JSON.parse(init.body || '{}');
    return new Response(
      JSON.stringify({
        matched: true,
        score: input.description?.includes('Java') ? 62 : 88,
        missingSkills: ['Kubernetes'],
        warmContactsCount: 2,
        warmContacts: [{ id: 'c1', fullName: 'Alice Chen', relationship: 'referral' }],
        reapplyConflict: { daysRemaining: 45, priorStatus: 'applied' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  t.after(() => {
    globalThis.chrome = origChrome;
    globalThis.fetch = origFetch;
  });

  const { chrome, send } = chromeMock({
    linearJobSettings: { apiBase: 'https://api.example.com', connectionToken: 'ljx_test' },
  });
  globalThis.chrome = chrome;
  await import(`../background.js?job-fit=${Date.now()}`);

  const job = {
    title: 'Staff Backend Engineer',
    company: 'Acme',
    url: 'https://boards.greenhouse.io/acme/jobs/123',
    description: 'Go, PostgreSQL, Kubernetes',
  };
  const first = await send({ action: 'jobFit', job });
  assert.equal(first.ok, true);
  assert.equal(first.matched, true);
  assert.equal(first.score, 88);
  assert.equal(first.warmContactsCount, 2);
  assert.equal(first.reapplyConflict.daysRemaining, 45);
  assert.deepEqual(requests, [['POST', 'https://api.example.com/api/extension/v1/job-fit', 'Bearer ljx_test']]);

  const cached = await send({ action: 'jobFit', job });
  assert.equal(cached.cached, true);
  assert.equal(requests.length, 1);

  const expandedJob = { ...job, description: 'Java and distributed systems' };
  const [expanded, simultaneous] = await Promise.all([
    send({ action: 'jobFit', job: expandedJob }),
    send({ action: 'jobFit', job: expandedJob }),
  ]);
  assert.equal(expanded.score, 62);
  assert.equal(simultaneous.score, 62);
  assert.equal(requests.length, 2);

  await send({ action: 'setActiveResume', resumeId: 'resume-2' });
  await send({ action: 'jobFit', job: expandedJob });
  assert.equal(requests.filter(([, url]) => url.endsWith('/job-fit')).length, 3);
});

test('job overlay renders warm contacts and reapply cooldown badges from overlay:getState', async (t) => {
  const source = readFileSync(path.join(root, 'job-overlay.js'), 'utf8');
  const window = new Window({ url: 'https://www.linkedin.com/jobs/view/99' });
  window.chrome = {
    runtime: {
      sendMessage: async () => ({
        ok: true,
        hasJob: true,
        pillEnabled: true,
        matchScore: 86,
        status: 'untracked',
        statusLabel: 'Untracked',
        warmContactsCount: 2,
        warmContacts: [{ fullName: 'Alice Chen' }],
        reapplyConflict: { daysRemaining: 30, priorStatus: 'applied' },
      }),
      onMessage: { addListener() {}, removeListener() {} },
    },
  };
  const { controller, shadow } = loadOverlay(window, source);
  await controller.refresh();
  assert.equal(shadow.getElementById('ljWarmBadge').hidden, false);
  assert.equal(shadow.getElementById('ljWarmBadge').textContent, '2 warm contacts');
  assert.equal(shadow.getElementById('ljCooldownBadge').hidden, false);
  assert.equal(shadow.getElementById('ljCooldownBadge').textContent, 'Cooldown · 30d left');
  controller.teardown();
  await window.happyDOM.close();
});
