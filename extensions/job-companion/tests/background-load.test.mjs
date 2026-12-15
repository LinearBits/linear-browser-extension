import test from 'node:test';
import assert from 'node:assert/strict';
import './tokenVaultHarness.mjs';

test('background module registers its MV3 lifecycle listeners', async () => {
  const listeners = [];
  const event = (name) => ({ addListener(listener) { listeners.push([name, listener]); } });
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (path = '') => `chrome-extension://linear-job-extension/${path}`,
      getManifest: () => ({ version: '0.3.0' }),
      onMessage: event('message'),
      onInstalled: event('installed'),
      onStartup: event('startup'),
    },
    alarms: { create() {}, onAlarm: event('alarm') },
    tabs: { onRemoved: event('tab-removed') },
  };
  await import(`../background.js?test=${Date.now()}`);
  assert.deepEqual(
    listeners.map(([name]) => name),
    ['message', 'installed', 'startup', 'alarm', 'tab-removed'],
  );
  delete globalThis.chrome;
});
