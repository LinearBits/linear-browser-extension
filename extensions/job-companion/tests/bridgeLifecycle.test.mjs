import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import {
  PAGE,
  POPUP,
  server,
  settings,
  settle,
  startBackground,
} from './backgroundExtensionHarness.mjs';

const CONFIRM_WINDOW = {
  id: 'linear-job-extension',
  url: 'chrome-extension://linear-job-extension/pair-confirm.html',
};
const bootstrap = (profileId) => ({
  apiVersion: '2026-11-11',
  profile: { profileId },
  accountEmail: `${profileId}@example.com`,
});

async function askToPair(t, storage = {}) {
  const { fetch, calls } = server({
    'GET /bootstrap': () => [200, bootstrap('p1')],
    'DELETE /connection': () => [204],
  });
  let windowRemoved;
  const closed = [];
  const background = await startBackground(t, {
    storage,
    fetch,
    chromeExtras: {
      windows: {
        create: async () => ({ id: 31 }),
        remove: async (id) => void closed.push(id),
        onRemoved: { addListener: (listener) => (windowRemoved = listener) },
      },
    },
  });
  const alarms = new Map();
  globalThis.chrome.alarms.create = (name, info) => alarms.set(name, info);
  const { send, sent } = background;
  const asked = await send(
    { action: 'bridge:pair', connectionToken: 'ljx_p1', userActivation: true },
    PAGE,
  );
  assert.equal(asked.pendingConfirmation, true, asked.error);
  assert.equal(asked.pairingPending, true);
  assert.equal((await send({ action: 'bridge:ping' }, PAGE)).pairingPending, true);
  const { pending } = await send({ action: 'getPendingPairing' });
  const told = () =>
    sent.filter(({ tabId, message }) => tabId === 7 && message.type === 'connectionChanged').length;
  return {
    ...background,
    alarms,
    calls,
    closed,
    pending,
    storage,
    told,
    closeWindow: () => windowRemoved(31),
  };
}

const endings = {
  'the person cancels': ({ send, pending }) =>
    send({ action: 'confirmPairing', id: pending.id, accept: false }),
  'the confirmation window is closed': ({ closeWindow }) => closeWindow(),
  'the request expires': ({ alarms, listeners }) => {
    const { when } = alarms.get('linear-job-pairing-expiry');
    const now = Date.now;
    Date.now = () => when;
    listeners.alarm({ name: 'linear-job-pairing-expiry' });
    return settle(() => false).finally(() => (Date.now = now));
  },
  'saving the connection fails': async ({ send, pending }) => {
    const { local } = globalThis.chrome.storage;
    const { set } = local;
    local.set = async () => {
      throw new Error('Disk is full');
    };
    const result = await send({ action: 'confirmPairing', id: pending.id, accept: true });
    local.set = set;
    assert.equal(result.ok, false);
  },
};

for (const [ending, act] of Object.entries(endings)) {
  test(`a page waiting for its first pairing hears back when ${ending}`, async (t) => {
    const run = await askToPair(t);
    await act(run);
    await settle(() => run.told() > 0);
    assert.equal(run.told(), 1);
    const ping = await run.send({ action: 'bridge:ping' }, PAGE);
    assert.equal(ping.pairingPending, false);
    assert.equal(ping.connected, false);
  });
}

test('connecting from the popup tells the page and closes the confirmation window left open', async (t) => {
  const { send, pending, closed, told } = await askToPair(t);
  const result = await send({ action: 'confirmPairing', id: pending.id, accept: true }, POPUP);
  assert.equal(result.connected, true, result.error);
  assert.equal(result.pairingPending, false);
  assert.deepEqual(closed, [31]);
  await settle(() => told() > 0);
  assert.equal(told(), 1);
});

test('the confirmation window shows its own result before it closes itself', async (t) => {
  const { send, pending, closed } = await askToPair(t);
  const result = await send(
    { action: 'confirmPairing', id: pending.id, accept: true },
    CONFIRM_WINDOW,
  );
  assert.equal(result.connected, true, result.error);
  assert.deepEqual(closed, []);
});

test('a page on another workspace also learns whether a pairing still waits', async (t) => {
  const storage = {
    linearJobSettings: {
      ...settings(),
      apiBase: 'https://learn-dev.linearbits.com',
      appBase: 'https://learn-dev.linearbits.com/jobs',
    },
  };
  const { fetch } = server({});
  const { send } = await startBackground(t, { storage, fetch });
  const ping = await send({ action: 'bridge:ping' }, PAGE);
  assert.equal(ping.connected, false);
  assert.equal(ping.pairingPending, false);
});

test('AI Apply does not start with a key the server refused, and can still be turned off', async (t) => {
  const storage = {
    linearJobSettings: settings(),
    linearJobAccountIdV1: 'https://linearbits.com|p1',
  };
  const refused = () => [401, { error: 'Revoked', code: 'connection_revoked' }];
  const { fetch, calls } = server({ 'GET /bootstrap': refused, 'GET /ai-apply/status': refused });
  const { send } = await startBackground(t, { storage, fetch });
  await send({ action: 'getCompanionBootstrap', refresh: true });
  const { needsReconnect, accountFingerprint } = await send({ action: 'bridge:ping' }, PAGE);
  assert.equal(needsReconnect, true);
  const before = calls.length;
  for (const [message, sender] of [
    [{ action: 'aiApply:runNow' }, POPUP],
    [{ action: 'aiApply:setEnabled', enabled: true }, POPUP],
    [{ action: 'bridge:runAiApplyNow', userActivation: true, accountFingerprint }, PAGE],
    [
      {
        action: 'bridge:setAiApplyRunner',
        enabled: true,
        userActivation: true,
        accountFingerprint,
      },
      PAGE,
    ],
  ]) {
    const result = await send(message, sender);
    assert.equal(result.ok, false, message.action);
    assert.match(result.error, /^Reconnect Job Companion/, message.action);
  }
  assert.equal(calls.length, before, 'nothing is sent with the refused key');
  const off = await send({ action: 'aiApply:setEnabled', enabled: false });
  assert.equal(off.ok, true, off.error);
  assert.equal(off.enabled, false);
});

// One page: a shared DOM, and one isolated world per extension load.
async function jobsPage() {
  const source = await readFile(new URL('../linearbits-bridge.js', import.meta.url), 'utf8');
  const answers = [];
  const window = new EventTarget();
  window.location = { origin: 'https://linearbits.com', pathname: '/jobs/pipeline' };
  window.postMessage = (message) => answers.push(message);
  const document = { documentElement: { dataset: {} } };
  const world = (sendMessage) =>
    vm.createContext({
      window,
      document,
      CustomEvent,
      chrome: {
        runtime: {
          id: 'linear-job-extension',
          getManifest: () => ({ version: '0.9.0' }),
          sendMessage,
        },
      },
    });
  return {
    source,
    answers,
    document,
    world,
    async ping() {
      answers.length = 0;
      const event = new Event('message');
      Object.assign(event, {
        data: {
          channel: 'linear-job-companion',
          source: 'linearbits-web',
          type: 'ping',
          requestId: 'r',
        },
      });
      Object.defineProperty(event, 'source', { value: window });
      window.dispatchEvent(event);
      await new Promise(setImmediate);
      return answers.map(({ ok, error }) => ({ ok, error }));
    },
  };
}

async function openTab(t, page, world, tab = {}) {
  const injected = [];
  const executeScript = async ({ func, args, files }) => {
    if (files) injected.push(files[0]);
    const code = files ? page.source : `(${func})(...${JSON.stringify(args)})`;
    return [{ result: vm.runInContext(code, world) }];
  };
  const { fetch } = server({});
  const background = await startBackground(t, {
    storage: {},
    fetch,
    tabs: [{ id: 7, url: 'https://linearbits.com/jobs/pipeline', ...tab }],
    executeScript,
  });
  return { ...background, injected };
}

test('an open Jobs page works right after an update, without a reload', async (t) => {
  const page = await jobsPage();
  const invalidated = () => {
    throw new Error('Extension context invalidated.');
  };
  vm.runInContext(page.source, page.world(invalidated));
  assert.match((await page.ping())[0].error, /was updated/);

  const { listeners, injected } = await openTab(
    t,
    page,
    page.world(async () => ({ ok: true })),
  );
  listeners.installed({ reason: 'update', previousVersion: '0.8.0' });
  await settle(() => injected.length > 0);
  assert.deepEqual(await page.ping(), [{ ok: true, error: undefined }]);

  listeners.installed({ reason: 'update', previousVersion: '0.8.0' });
  await settle(() => injected.length > 1);
  assert.deepEqual(injected, ['linearbits-bridge.js'], 'a working bridge is left alone');
});

test('a bridge from a version that cannot step aside keeps its reload message', async (t) => {
  const page = await jobsPage();
  page.document.documentElement.dataset.linearJobCompanion = '0.8.0';
  const { listeners, injected } = await openTab(
    t,
    page,
    page.world(async () => ({ ok: true })),
  );
  listeners.installed({ reason: 'update', previousVersion: '0.8.0' });
  await settle(() => injected.length > 0);
  assert.deepEqual(injected, []);
});

test('the bridge joins a page that reaches the Jobs app without a full load', async (t) => {
  const page = await jobsPage();
  const { fetch } = server({});
  const injected = [];
  const world = page.world(async () => ({ ok: true }));
  let updated;
  await startBackground(t, { storage: {}, fetch });
  // The harness has no tabs.onUpdated, so the listeners are registered again with one.
  const { registerBackgroundLifecycle } = await import('../background-lifecycle.js');
  const { createLiveSync } = await import('../background-live-sync.js');
  const { isTrustedWorkspaceUrl } = await import('../workspace-origins.js');
  const extensionApi = {
    ...globalThis.chrome,
    tabs: {
      ...globalThis.chrome.tabs,
      onUpdated: { addListener: (listener) => (updated = listener) },
    },
    scripting: {
      executeScript: async ({ func, args, files }) => {
        if (files) injected.push(files[0]);
        const code = files ? page.source : `(${func})(...${JSON.stringify(args)})`;
        return [{ result: vm.runInContext(code, world) }];
      },
    },
  };
  registerBackgroundLifecycle({
    extensionApi,
    registerSurfaceListeners() {},
    capture: { handleTabUpdated() {} },
    liveSync: createLiveSync({
      extensionApi,
      isTrustedWorkspaceSenderUrl: (url) => isTrustedWorkspaceUrl(url, ''),
    }),
  });
  const visit = async (changeInfo, url) => {
    updated(9, changeInfo, { id: 9, url, active: false });
    await settle(() => false, 5);
  };
  await visit({ url: 'https://linearbits.com/learn' }, 'https://linearbits.com/learn');
  await visit(
    { status: 'loading', url: 'https://linearbits.com/jobs' },
    'https://linearbits.com/jobs',
  );
  assert.deepEqual(injected, []);
  await visit({ url: 'https://linearbits.com/jobs' }, 'https://linearbits.com/jobs');
  await visit({ status: 'complete' }, 'https://linearbits.com/jobs');
  assert.deepEqual(injected, ['linearbits-bridge.js']);
  assert.equal((await page.ping())[0].ok, true);
});
