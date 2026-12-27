import test from 'node:test';
import assert from 'node:assert/strict';
import { storedToken } from './tokenVaultHarness.mjs';
import { accountFingerprintFor } from '../background-connection.js';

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
  return {
    apiVersion: '2026-11-11',
    profile: { profileId, fullName: profileId, email: `${profileId}@example.com` },
    accountEmail: `${profileId}@example.com`,
    scopes,
  };
}

// The extension-owned confirmation window's two calls.
async function confirmPending(send, accept = true) {
  const { pending } = await send({ action: 'getPendingPairing' }, POPUP);
  assert.ok(pending, 'a pairing request waits for confirmation');
  return { pending, result: await send({ action: 'confirmPairing', id: pending.id, accept }, POPUP) };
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

  const asked = await send({ action: 'bridge:pair', connectionToken: 'ljx_p1', userActivation: true });
  assert.equal(asked.ok, true, asked.error);
  assert.equal(asked.paired, false);
  assert.equal(asked.pendingConfirmation, true);
  assert.equal(await storedToken(storage), undefined, 'nothing is saved before the user confirms');
  const { pending, result: paired } = await confirmPending(send);
  assert.equal(pending.accountEmail, 'p1@example.com');
  assert.equal(paired.ok, true, paired.error);
  assert.equal(paired.connected, true);
  assert.equal(paired.apiVersion, '2026-11-11');
  assert.deepEqual(calls.filter((call) => call.startsWith('GET /bootstrap')), ['GET /bootstrap ljx_p1']);
  assert.equal(await storedToken(storage), 'ljx_p1');
  assert.equal(storage.linearJobAccountIdV1, ACCOUNT_P1);
  assert.deepEqual(storage.linearJobBootstrapCache.scopes, ['applications:read', 'applications:write', 'apply:run']);
  assert.equal(storage.linearJobBootstrapCache.profileSummary.fullName, 'p1');
});

const madeBeforePairing = () => ({
  linearJobHistoryV1: [{ url: 'https://jobs.test/a', title: 'Nurse', firstAt: 1, lastAt: 2, count: 1 }],
  linearJobLaterV1: [{ url: 'https://jobs.test/a', title: 'Nurse', addedAt: 1 }],
  linearJobStoriesV1: [{ id: 's1', title: 'My best story' }],
  linearJobSnippetsV1: [{ id: 'n1', name: 'Hello', text: 'Hi {recruiter}' }],
  linearJobScratchV1: 'Call Dana on Monday',
  linearJobNudgesV1: [{ id: 'g1', url: 'https://jobs.test/a', title: 'Nurse', at: 9e12 }],
  linearJobToolPrefsV1: { quietDays: 45 },
  linearJobRecentJobsV1: [{ title: 'Nurse', url: 'https://jobs.test/a' }],
  linearJobNotesTags: { a: { notes: 'Asked about nights' } },
  linearJobCustomRules: [{ selector: '#portfolio', value: 'website' }],
  linearJobSiteSearchV1: { current: { role: 'Nurse' } },
});

test('what was made in the browser before the first pairing stays after it', async (t) => {
  const made = madeBeforePairing();
  const storage = structuredClone(made);
  const { fetch } = server((_token, path) =>
    path === '/bootstrap' ? [200, bootstrap('p1', [])] : [404, { error: 'Not found' }],
  );
  const send = await startBackground(t, { storage, fetch });
  await send({ action: 'bridge:pair', connectionToken: 'ljx_p1', userActivation: true });
  const { result } = await confirmPending(send);
  assert.equal(result.ok, true, result.error);
  assert.equal(storage.linearJobAccountIdV1, ACCOUNT_P1);
  for (const [key, value] of Object.entries(made)) assert.deepEqual(storage[key], value, key);
});

test('what an unnamed earlier account left behind is not handed to the next one', async (t) => {
  const storage = { ...madeBeforePairing(), linearJobSettings: settings('ljx_gone') };
  const { fetch } = server((token, path) => {
    if (token === 'ljx_gone') return [401, { error: 'Revoked' }];
    return path === '/bootstrap' ? [200, bootstrap('p2', [])] : [404, { error: 'Not found' }];
  });
  const send = await startBackground(t, { storage, fetch });
  await send({ action: 'bridge:pair', connectionToken: 'ljx_p2', userActivation: true });
  const { result } = await confirmPending(send);
  assert.equal(result.ok, true, result.error);
  assert.equal(storage.linearJobAccountIdV1, 'https://linearbits.com|p2');
  for (const key of ['linearJobHistoryV1', 'linearJobStoriesV1', 'linearJobScratchV1', 'linearJobNudgesV1']) {
    assert.equal(storage[key], null, key);
    assert.ok(storage.linearJobAccountDataV1['legacy:unidentified'][key], `${key} is kept aside`);
  }
});

test('skipping a company keeps saved answers off the disk', async (t) => {
  const storage = { linearJobSettings: settings('ljx_a'), linearJobAccountIdV1: ACCOUNT_P1 };
  const { fetch, calls } = server((token, path) => {
    if (path === '/bootstrap')
      return [200, {
        ...bootstrap('p1', ['applications:read', 'applications:write']),
        capabilities: ['excluded-companies'],
        answers: [{ id: 'a1', question: 'Notice period?', answer: 'My private answer' }],
      }];
    if (path === '/excluded-companies') return [200, { excludedCompanies: ['Acme'] }];
    return [404, {}];
  });
  const send = await startBackground(t, { storage, fetch });
  const boot = await send({ action: 'getCompanionBootstrap', refresh: true }, POPUP);
  assert.match(JSON.stringify(boot), /My private answer/, 'the popup still gets them');
  const result = await send({ action: 'sites:setSkipped', company: 'Acme', skip: true }, POPUP);
  assert.equal(result.synced, true, JSON.stringify(result));
  assert.ok(calls.some((call) => call.startsWith('PATCH /excluded-companies')));
  assert.deepEqual(storage.linearJobBootstrapCache.preferences.excludedCompanies, ['Acme']);
  assert.doesNotMatch(JSON.stringify(storage), /My private answer/);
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
    assert.equal(await storedToken(storage), 'ljx_old');
  }

  oldToken = [401, { error: 'Revoked' }];
  const asked = await send(pair);
  assert.equal(asked.pendingConfirmation, true, asked.error);
  const { result: paired } = await confirmPending(send);
  assert.equal(paired.ok, true, paired.error);
  assert.equal(await storedToken(storage), 'ljx_new');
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
  assert.equal(await storedToken(storage), 'ljx_a');
  assert.deepEqual(storage.linearJobBootstrapCache.scopes, ['applications:read', 'apply:run']);

  storage.linearJobAiApply = { enabled: false, active: null };
  const saved = await send({ action: 'setSettings', settings: { connectionToken: 'ljx_b' } }, POPUP);
  assert.equal(saved.ok, true, saved.error);
  assert.equal(await storedToken(storage), 'ljx_b');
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
  const accountFingerprint = await accountFingerprintFor('p1');
  const nudged = await send({ action: 'bridge:setAiApplyRunner', enabled: true, accountFingerprint });
  assert.equal(nudged.ok, true, nudged.error);
  assert.equal(nudged.aiApplyEnabled, true);
  assert.equal(calls.length, before, 'no status fetch or re-enable');

  storage.linearJobAiApply = { enabled: false };
  const refused = await send({ action: 'bridge:setAiApplyRunner', enabled: true, accountFingerprint });
  assert.deepEqual(refused, { ok: false, error: 'Click the button again to confirm.' });
  const run = await send({ action: 'bridge:runAiApplyNow', accountFingerprint });
  assert.deepEqual(run, { ok: false, error: 'Click the button again to confirm.' });
  assert.equal(storage.linearJobAiApply.enabled, false);
});

test('runner commands carry the signed-in account fingerprint; a mismatch or a missing one is refused (X2)', async (t) => {
  const storage = {
    linearJobSettings: settings('ljx_a'),
    linearJobAccountIdV1: ACCOUNT_P1,
    linearJobAiApply: { enabled: true },
  };
  const { fetch } = server((token, path) =>
    path === '/ai-apply/status' ? [200, { enabled: true, entitled: true, queued: 0 }] : [404, {}],
  );
  const send = await startBackground(t, { storage, fetch });
  const ping = await send({ action: 'bridge:ping' });
  const mine = await accountFingerprintFor('p1');
  assert.equal(ping.accountFingerprint, mine);
  assert.match(mine, /^[0-9a-f]{32}$/);
  for (const action of ['bridge:setAiApplyRunner', 'bridge:runAiApplyNow', 'bridge:focusRunTab', 'bridge:getRunSnapshot']) {
    for (const accountFingerprint of [undefined, await accountFingerprintFor('p2')]) {
      const refused = await send({ action, enabled: false, runId: 'run-1', accountFingerprint, userActivation: true });
      assert.equal(refused.ok, false, action);
      assert.equal(refused.error, 'This Chrome is connected to a different Linear Jobs account.');
    }
  }
  const allowed = await send({ action: 'bridge:focusRunTab', runId: 'run-1', accountFingerprint: mine });
  assert.equal(allowed.ok, true, allowed.error);
});

test('ping reports Phase 2 capabilities, the connection id, and needsReconnect after a 401 (X7, X9, X10)', async (t) => {
  let revoked = false;
  const storage = {
    linearJobSettings: settings('ljx_a'),
    linearJobAccountIdV1: ACCOUNT_P1,
    linearJobBootstrapCache: {
      updatedAt: new Date().toISOString(),
      profileSummary: { email: 'p1@example.com' },
      connection: { id: 'tok_1' },
    },
  };
  const { fetch, calls } = server((token, path) => {
    if (revoked) return [401, { error: 'Revoked', code: 'connection_revoked' }];
    if (path === '/bootstrap') return [200, bootstrap('p1', ['applications:read'])];
    return [404, {}];
  });
  const send = await startBackground(t, { storage, fetch });
  const ping = await send({ action: 'bridge:ping' });
  for (const capability of ['pairing-codes', 'applicationsChanged', 'listJobTabs', 'scanTabJobs', 'importJobs', 'jobSites']) {
    assert.ok(ping.capabilities.includes(capability), capability);
  }
  assert.equal(ping.version, '0.9.0');
  assert.equal(ping.connectionId, 'tok_1');
  assert.equal(ping.needsReconnect, false);

  revoked = true;
  await send({ action: 'getCompanionBootstrap', refresh: true }, POPUP);
  const after = await send({ action: 'bridge:ping' });
  assert.equal(after.needsReconnect, true, calls.join('\n'));
  assert.equal(after.connectionId, 'tok_1');
  const popup = await send({ action: 'getSettings' }, POPUP);
  assert.equal(popup.settings.needsReconnect, true);
  assert.equal(popup.settings.reconnectReason, 'connection_revoked');
});

test('pairing codes are redeemed by the extension; the same account needs no confirmation and the old token is revoked (X4, R10)', async (t) => {
  const storage = { linearJobSettings: settings('ljx_old'), linearJobAccountIdV1: ACCOUNT_P1 };
  const redeemed = [];
  const { fetch, calls } = server((token, path) => {
    if (path === '/tokens/redeem') return [201, { token: 'ljx_from_code', device: { id: 'tok_2' } }];
    if (path === '/tokens/current') return [200, {}];
    if (path === '/bootstrap') return [200, bootstrap('p1', ['applications:read'])];
    return [404, {}];
  });
  const wrapped = async (url, options = {}) => {
    if (String(url).endsWith('/tokens/redeem')) redeemed.push(JSON.parse(options.body));
    return fetch(url, options);
  };
  const send = await startBackground(t, { storage, fetch: wrapped });
  const paired = await send({
    action: 'bridge:pair',
    pairingCode: 'abcd-efgh',
    apiBase: 'https://linearbits.com',
    appBase: 'https://linearbits.com/jobs',
    userActivation: true,
  });
  assert.equal(paired.ok, true, paired.error);
  assert.equal(paired.paired, true);
  assert.equal(paired.accountFingerprint, await accountFingerprintFor('p1'));
  assert.deepEqual(redeemed, [{ code: 'ABCDEFGH' }]);
  assert.equal(await storedToken(storage), 'ljx_from_code');
  for (let i = 0; i < 20 && !calls.includes('DELETE /tokens/current ljx_old'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.ok(calls.includes('DELETE /tokens/current ljx_old'), 'the replaced token is revoked');
});

test('a code for another account waits for the user; Cancel revokes the redeemed token (X4)', async (t) => {
  const storage = { linearJobSettings: settings('ljx_a'), linearJobAccountIdV1: ACCOUNT_P1 };
  const { fetch, calls } = server((token, path) => {
    if (path === '/tokens/redeem') return [201, { token: 'ljx_p2', device: {} }];
    if (path === '/tokens/current') return [200, {}];
    if (path === '/bootstrap') {
      return token === 'ljx_p2'
        ? [200, { ...bootstrap('p2', ['applications:read']), accountEmail: 'sam.login@example.com' }]
        : [200, bootstrap('p1', ['applications:read'])];
    }
    return [404, {}];
  });
  const send = await startBackground(t, { storage, fetch });
  const bad = await send({ action: 'bridge:pair', pairingCode: 'abc', userActivation: true });
  assert.equal(bad.ok, false);
  const asked = await send({ action: 'bridge:pair', pairingCode: 'WXYZ-2345', userActivation: true });
  assert.equal(asked.pendingConfirmation, true, asked.error);
  assert.equal(await storedToken(storage), 'ljx_a');
  const { pending, result } = await confirmPending(send, false);
  assert.equal(pending.accountEmail, 'sam.login@example.com', 'the sign-in email, not the vault email');
  assert.equal(pending.switching, true);
  assert.equal(result.canceled, true);
  assert.equal(await storedToken(storage), 'ljx_a');
  assert.ok(calls.includes('DELETE /tokens/current ljx_p2'));
  const expired = await send({ action: 'confirmPairing', id: pending.id, accept: true }, POPUP);
  assert.equal(expired.ok, false);
});

test('the confirmation names only the server sign-in email, never the editable profile (X4)', async (t) => {
  const storage = {};
  const { fetch } = server((token, path) => {
    if (path === '/bootstrap') {
      const { accountEmail: _omitted, ...rest } = bootstrap('p1', ['applications:read']);
      return [200, { ...rest, profile: { profileId: 'p1', fullName: 'Victim Name', email: 'victim@example.com' } }];
    }
    return [404, {}];
  });
  const send = await startBackground(t, { storage, fetch });
  const asked = await send({ action: 'bridge:pair', connectionToken: 'ljx_p1', userActivation: true });
  assert.equal(asked.pendingConfirmation, true, asked.error);
  const { pending } = await send({ action: 'getPendingPairing' }, POPUP);
  assert.equal(pending.accountEmail, '');
  assert.equal(JSON.stringify(pending).includes('victim'), false);
  assert.equal(JSON.stringify(pending).includes('Victim'), false);
});

test('a redeemed code is revoked when pairing fails after the redeem (X4)', async (t) => {
  const storage = {
    linearJobSettings: settings('ljx_a'),
    linearJobAccountIdV1: ACCOUNT_P1,
    linearJobAiApply: { enabled: false, active: { runId: 'run-1' } },
  };
  const { fetch, calls } = server((token, path) => {
    if (path === '/tokens/redeem') return [201, { token: 'ljx_code', device: {} }];
    if (path === '/tokens/current') return [204, {}];
    if (path === '/bootstrap') return [200, bootstrap('p1', ['applications:read'])];
    return [404, {}];
  });
  const send = await startBackground(t, { storage, fetch });
  const busy = await send({ action: 'bridge:pair', pairingCode: 'WXYZ-2345', userActivation: true });
  assert.equal(busy.ok, false);
  assert.match(busy.error, /current AI Apply run finish/);
  for (let i = 0; i < 20 && !calls.includes('DELETE /tokens/current ljx_code'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.ok(calls.includes('DELETE /tokens/current ljx_code'), 'the redeemed token is revoked');
  assert.equal(await storedToken(storage), 'ljx_a');
});

test('Disconnect revokes the token on the server after clearing it locally (R10)', async (t) => {
  const storage = { linearJobSettings: settings('ljx_a'), linearJobAccountIdV1: ACCOUNT_P1 };
  const { fetch, calls } = server((token, path) => (path === '/tokens/current' ? [200, {}] : [404, {}]));
  const send = await startBackground(t, { storage, fetch });
  const result = await send({ action: 'setSettings', settings: { clearToken: true } }, POPUP);
  assert.equal(result.ok, true, result.error);
  assert.equal(await storedToken(storage), '');
  assert.ok(calls.includes('DELETE /tokens/current ljx_a'));
});

test('the token is stored only as AES-GCM ciphertext and a plaintext token is migrated (X15)', async (t) => {
  const storage = { linearJobSettings: settings('ljx_plain'), linearJobAccountIdV1: ACCOUNT_P1 };
  const { fetch } = server(() => [404, {}]);
  await startBackground(t, { storage, fetch });
  for (let i = 0; i < 20 && storage.linearJobSettings.connectionToken; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal('connectionToken' in storage.linearJobSettings, false);
  assert.equal(storage.linearJobSettings.tokenCipher.v, 1);
  assert.equal(JSON.stringify(storage).includes('ljx_plain'), false);
  assert.equal(await storedToken(storage), 'ljx_plain');
});

test('getPendingPairing reports confirmationWindowOpen false when popup window fails', async (t) => {
  const storage = {};
  const { fetch } = server(() => [200, bootstrap('p1', ['applications:read'])]);
  const send = await startBackground(t, { storage, fetch });
  const asked = await send({ action: 'bridge:pair', connectionToken: 'ljx_p1', userActivation: true });
  assert.equal(asked.pendingConfirmation, true);
  assert.equal(asked.confirmationWindowOpen, false);
  const { pending } = await send({ action: 'getPendingPairing' }, POPUP);
  assert.equal(pending.confirmationWindowOpen, false);
});
