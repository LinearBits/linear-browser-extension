import test from 'node:test';
import assert from 'node:assert/strict';
import { plainError } from '../background-auth.js';
import { fakeIndexedDb, storedToken } from './tokenVaultHarness.mjs';
import { createTokenVault } from '../background-token-vault.js';
import { looksLikeJobTab } from '../background-import.js';
import {
  JOB_URL,
  PAGE,
  application,
  server,
  settings,
  settle,
  startBackground,
} from './backgroundExtensionHarness.mjs';

test('every extension API request carries X-Companion-Version and X-Companion-Build (X11)', async (t) => {
  const storage = { linearJobSettings: settings() };
  const { fetch, calls } = server({ 'GET /bootstrap': () => [200, { profile: { profileId: 'p1' } }] });
  const { send } = await startBackground(t, { storage, fetch });
  await send({ action: 'getCompanionBootstrap', refresh: true });
  assert.ok(calls.length > 0);
  for (const call of calls) {
    assert.equal(call.headers['X-Companion-Version'], '0.9.0');
    assert.equal(call.headers['X-Companion-Build'], 'dev');
  }
});

test('a flush that changed applications tells open Linear Jobs tabs; the web drops cached status for its changes (X12)', async (t) => {
  const storage = {
    linearJobSettings: settings(),
    linearJobOutbox: [
      {
        id: 'op-1',
        kind: 'application-upsert',
        payload: { clientEventId: 'op-1', url: JOB_URL, canonicalUrl: JOB_URL, status: 'saved', detection: { fingerprint: 'fp-1' } },
        attempts: 0,
        nextAttemptAt: 0,
      },
    ],
  };
  const tabs = [
    { id: 7, url: 'https://linearbits.com/jobs/pipeline' },
    { id: 8, url: 'https://linearbits.com/learn' },
    { id: 9, url: JOB_URL },
  ];
  const { fetch } = server({
    'PUT /applications/by-url': () => [200, { status: 'saved', application: application('app-1') }],
  });
  const { send, sent } = await startBackground(t, { storage, fetch, tabs });
  await send({ action: 'flushOutbox' });
  await settle(() => sent.length > 0);
  assert.deepEqual(sent, [
    { tabId: 7, message: { action: 'bridge:event', type: 'applicationsChanged', data: { ids: ['app-1'] } } },
  ]);

  assert.ok(Object.values(storage.linearJobStatusCache).some((entry) => entry.applicationId === 'app-1' || entry.server?.id === 'app-1'));
  const dropped = await send({ action: 'bridge:applicationsChanged', ids: ['app-1'] }, PAGE);
  assert.equal(dropped.ok, true, dropped.error);
  assert.ok(dropped.dropped >= 1);
  assert.equal(
    Object.values(storage.linearJobStatusCache).some((entry) => entry.applicationId === 'app-1' || entry.server?.id === 'app-1'),
    false,
  );
});

test('the paired Jobs app is never mistaken for a posting on a workspace tab', async (t) => {
  const appBase = 'http://127.0.0.1:4432/jobs';
  const storage = { linearJobSettings: { ...settings(), appBase } };
  const tab = { id: 4, active: true, url: appBase + '/apply/ai?view=setup#extension' };
  let scans = 0;
  const { send } = await startBackground(t, {
    storage, tabs: [tab], fetch: server({}).fetch,
    executeScript: async () => { scans++; return []; },
  });
  const inspected = await send({ action: 'inspect' });
  assert.equal(inspected.ok, true, inspected.error);
  assert.equal(inspected.job, null);
  assert.equal(scans, 0);
  tab.url = 'http://127.0.0.1:8123/jobs/engineer';
  await send({ action: 'inspect' });
  assert.equal(scans, 1);
});

test('popup writes return the pipeline ID and refresh just the affected job overlay', async (t) => {
  const tab = { id: 42, active: true, url: JOB_URL };
  const job = {
    url: JOB_URL, canonicalUrl: JOB_URL, title: 'Engineer', company: 'Acme',
    detection: { method: 'json-ld', confidence: 0.95 },
  };
  const write = ({ status = 'saved' }) => [200, { status, application: application('app-1', { status }) }];
  const { fetch } = server({
    'POST /applications/status': () => [200, { tracked: true, status: 'saved', application: application('app-1') }],
    'PUT /applications/by-url': write,
    'PATCH /applications/app-1': write,
    'PATCH /applications/other': ({ status }) => [200, {
      status, application: application('other', { status, canonicalUrl: JOB_URL + '2' }),
    }],
    'POST /ai-apply/import-and-queue': write,
    'GET /ai-apply/status': () => [200, { enabled: false, queued: 0 }],
  });
  const { send, sent } = await startBackground(t, {
    storage: { linearJobSettings: settings() }, fetch, tabs: [tab], executeScript: async () => [{ result: job }],
  });
  for (const message of [
    { action: 'save', job },
    { action: 'markApplied', job },
    { action: 'setStatus', job, status: 'interviewing' },
    { action: 'importAndAiApply', job },
  ]) {
    const result = await send(message);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.applicationId, 'app-1', message.action);
    assert.deepEqual(sent.splice(0), [{ tabId: tab.id, message: { action: 'overlay:refreshState' } }]);
  }

  const inspected = await send({ action: 'inspect' });
  assert.equal(inspected.status.applicationId, 'app-1');
  const overlay = await send({ action: 'overlay:save' }, { id: PAGE.id, tab, url: tab.url, frameId: 0 });
  assert.equal(overlay.ok, true, overlay.error);
  assert.equal(overlay.applicationId, undefined);
  assert.deepEqual(sent, [], 'no refresh on unrelated edits, inspections or self-refreshing overlay saves');

  const refused = await send({ action: 'save', job: {}, verifyActiveTab: true });
  assert.equal(refused.ok, false);
  assert.deepEqual(sent, [], 'a refused save does not trigger refresh');
  globalThis.chrome.tabs.sendMessage = async () => { throw new Error('No receiving end'); };
  const noOverlay = await send({ action: 'save', job });
  assert.equal(noOverlay.ok, true, noOverlay.error);
  assert.equal(noOverlay.applicationId, 'app-1');
});

test('a tab opened from Linear Jobs, and tabs it opens, save to that application (X13, C19)', async (t) => {
  const storage = { linearJobSettings: settings() };
  const tabs = [];
  const { fetch, calls } = server({
    'PUT /applications/by-url': () => [200, { status: 'saved', application: application('app-9') }],
  });
  const { send, created, listeners } = await startBackground(t, { storage, fetch, tabs });
  const opened = await send(
    {
      action: 'bridge:openJob',
      url: JOB_URL,
      applicationId: 'app-9',
      handoff: { jobId: '7c1d4f2e-0000-4000-8000-000000000001', title: 'Engineer', company: 'Acme Inc.' },
    },
    PAGE,
  );
  assert.equal(opened.ok, true, opened.error);
  assert.equal(created[0].id, 50);
  await listeners.tabCreated({ id: 51, openerTabId: 50, url: 'https://acme.wd5.myworkdayjobs.com/apply' });
  tabs.push({ id: 51, active: true, url: 'https://acme.wd5.myworkdayjobs.com/apply' });
  const saved = await send({
    action: 'save',
    job: {
      url: 'https://acme.wd5.myworkdayjobs.com/apply',
      canonicalUrl: 'https://acme.wd5.myworkdayjobs.com/apply',
      title: 'Engineer',
      company: 'Acme',
      detection: { method: 'json-ld', confidence: 0.9 },
    },
  });
  assert.equal(saved.ok, true, saved.error);
  await send({ action: 'flushOutbox' });
  const upsert = calls.find((call) => call.path === '/applications/by-url');
  assert.equal(upsert.body.applicationId, 'app-9');
  assert.equal(upsert.body.catalogJobId, '7c1d4f2e-0000-4000-8000-000000000001');
});

test('a different posting in a handed-off tab is never filed under the opened application, and drops the handoff (X13)', async (t) => {
  const storage = { linearJobSettings: settings() };
  const tabs = [];
  const { fetch, calls } = server({
    'PUT /applications/by-url': (body) => [200, { status: 'saved', application: application(`app-${body.clientEventId}`) }],
  });
  const { send, listeners } = await startBackground(t, { storage, fetch, tabs });
  await send(
    {
      action: 'bridge:openJob',
      url: JOB_URL,
      applicationId: 'app-x',
      handoff: { jobId: '7c1d4f2e-0000-4000-8000-000000000002', title: 'Engineer', company: 'Acme' },
    },
    PAGE,
  );
  await send({ action: 'bridge:openJob', url: 'https://acme.com/careers/2', applicationId: 'app-y' }, PAGE);
  await listeners.tabCreated({ id: 52, openerTabId: 50, url: 'https://boards.greenhouse.io/globex/jobs/9' });
  const capture = async (tabId, job) => {
    tabs.splice(0, tabs.length, { id: tabId, active: true, url: job.url });
    const saved = await send({
      action: 'save',
      job: { canonicalUrl: job.url, detection: { method: 'json-ld', confidence: 0.9 }, ...job },
    });
    assert.equal(saved.ok, true, saved.error);
    await send({ action: 'flushOutbox' });
    return calls.filter((call) => call.path === '/applications/by-url').at(-1).body;
  };

  const globex = await capture(52, { url: 'https://boards.greenhouse.io/globex/jobs/9', title: 'Designer', company: 'Globex' });
  assert.equal(globex.applicationId, undefined, 'another company in a child tab');
  assert.equal(globex.catalogJobId, undefined);
  const later = await capture(52, { url: 'https://acme.wd5.myworkdayjobs.com/apply/1', title: 'Engineer', company: 'Acme' });
  assert.equal(later.applicationId, undefined, 'the child tab moved to another posting: its handoff is gone');

  const sameCompany = await capture(50, { url: 'https://acme.com/careers/77', title: 'Senior Engineer', company: 'Acme' });
  assert.equal(sameCompany.applicationId, undefined, 'another role at the same company');

  const opened = await capture(51, { url: 'https://acme.com/careers/2', title: 'Anything', company: 'Acme' });
  assert.equal(opened.applicationId, 'app-y', 'the opened URL itself matches');
  const unlabelled = await capture(51, { url: 'https://acme.wd5.myworkdayjobs.com/apply/2', title: 'Engineer', company: 'Acme' });
  assert.equal(unlabelled.applicationId, undefined, 'no title or company from the web: only the opened URL matches');
});

test('bulk import lists job tabs by title and host, scans with a gesture, and saves past 25 without placeholders (C17)', async (t) => {
  const storage = { linearJobSettings: settings() };
  const tabs = [
    { id: 7, url: 'https://linearbits.com/jobs/pipeline', title: 'Linear Jobs' },
    { id: 20, url: 'https://www.linkedin.com/jobs/search/?keywords=go', title: 'Go jobs | LinkedIn' },
    { id: 21, url: 'https://news.example.com/today', title: 'News' },
  ];
  const cards = Array.from({ length: 30 }, (_, index) => ({
    url: `https://www.linkedin.com/jobs/view/${1000 + index}`,
    title: `Role ${index}`,
    company: index % 2 ? 'Acme' : '',
  }));
  const executeScript = async ({ target }) => (target.tabId === 20 ? [{ result: cards }] : []);
  const { fetch, calls } = server({
    'POST /catalog/match': () => [200, { matched: false, confidence: 'none' }],
    'PUT /applications/by-url': (body) => [200, { status: 'saved', application: application(`app-${body.clientEventId}`) }],
  });
  const { send } = await startBackground(t, { storage, fetch, tabs, executeScript });

  const unclicked = await send({ action: 'bridge:listJobTabs' }, PAGE);
  assert.equal(unclicked.ok, false, 'other tabs are listed only on a click');
  assert.equal(unclicked.tabs, undefined);
  const listed = await send({ action: 'bridge:listJobTabs', userActivation: true }, PAGE);
  assert.deepEqual(listed.tabs, [{ id: 20, title: 'Go jobs | LinkedIn', host: 'linkedin.com' }]);
  const noGesture = await send({ action: 'bridge:scanTabJobs', tabId: 20 }, PAGE);
  assert.equal(noGesture.ok, false);
  const notListed = await send({ action: 'bridge:scanTabJobs', tabId: 21, userActivation: true }, PAGE);
  assert.equal(notListed.ok, false);
  const scanned = await send({ action: 'bridge:scanTabJobs', tabId: 20, userActivation: true }, PAGE);
  assert.equal(scanned.ok, true, scanned.error);
  assert.equal(scanned.jobs.length, 30);
  assert.equal(scanned.matches.length, 30);
  assert.equal(scanned.matches[0].status, 'untracked');

  const imported = await send({ action: 'bridge:importJobs', jobs: scanned.jobs, userActivation: true }, PAGE);
  assert.equal(imported.ok, true, imported.error);
  assert.equal(imported.savedCount, 30);
  const upserts = calls.filter((call) => call.path === '/applications/by-url');
  assert.equal(upserts.length, 30);
  for (const call of upserts) {
    assert.notEqual(call.body.company, 'Employer');
    assert.equal(String(call.body.description || '').includes('Employer'), false);
  }
});

test('the Today counts and the bridge summary come from the server daily plan; the local log only offline (R13, X14)', async (t) => {
  const storage = {
    linearJobSettings: settings(),
    linearJobActivityLog: [{ key: 'a', status: 'applied', at: new Date().toISOString() }],
  };
  let online = true;
  const { fetch } = server({
    'GET /daily-plan': () =>
      online ? [200, { weeklyGoal: 12, appliedThisWeek: 9, appliedToday: 3, sprintTasks: [] }] : [503, { error: 'down' }],
  });
  const { send } = await startBackground(t, { storage, fetch });
  const counts = await send({ action: 'getTodayCounts' });
  assert.deepEqual(
    { source: counts.source, weeklyGoal: counts.weeklyGoal, appliedThisWeek: counts.appliedThisWeek, appliedToday: counts.appliedToday },
    { source: 'server', weeklyGoal: 12, appliedThisWeek: 9, appliedToday: 3 },
  );
  const ping = await send({ action: 'bridge:ping' }, PAGE);
  assert.equal(ping.companion.weekApplied, 9);
  assert.equal(ping.companion.appliedToday, 3);
  assert.equal(ping.companion.weeklyGoal, 12);

  online = false;
  delete storage.linearJobDailyPlanCacheV1;
  const offline = await send({ action: 'getTodayCounts' });
  assert.equal(offline.source, 'local');
});

test('the duplicate check asks the server first and falls back to the local cache offline (X14)', async (t) => {
  const storage = { linearJobSettings: settings() };
  let online = true;
  const { fetch, calls } = server({
    'GET /applications': () =>
      online
        ? [200, { items: [application('app-2', { canonicalUrl: 'https://acme.com/careers/42', jobTitle: 'Senior Engineer', jobCompany: 'Acme Inc' })] }]
        : [503, {}],
  });
  const { send } = await startBackground(t, { storage, fetch });
  const job = { title: 'Senior Engineer', company: 'Acme', canonicalUrl: 'https://www.linkedin.com/jobs/view/1' };
  const dup = await send({ action: 'checkDuplicate', job });
  assert.equal(dup.duplicate, true);
  assert.equal(dup.source, 'server');
  assert.match(calls.find((call) => call.path === '/applications').query, /q=Senior\+Engineer/);
  online = false;
  const offline = await send({ action: 'checkDuplicate', job });
  assert.equal(offline.source, 'local');
  assert.equal(offline.duplicate, false);
});

test('the token rotates once rotateAfter has passed and only when the server advertises it (X7)', async (t) => {
  const past = new Date(Date.now() - 60_000).toISOString();
  const storage = {
    linearJobSettings: settings('ljx_old'),
    linearJobAccountIdV1: 'https://linearbits.com|p1',
    linearJobBootstrapCache: {
      updatedAt: new Date().toISOString(),
      serverCapabilities: ['token-rotation'],
      connection: { id: 'tok_1', rotateAfter: past },
    },
  };
  const { fetch, calls } = server({
    'POST /tokens/rotate': () => [201, { token: 'ljx_rotated', device: { id: 'tok_2' } }],
    'GET /bootstrap': () => [200, { profile: { profileId: 'p1' }, capabilities: ['token-rotation'], connection: { id: 'tok_2', rotateAfter: '2027-06-01T00:00:00Z' } }],
  });
  const { listeners } = await startBackground(t, { storage, fetch });
  listeners.alarm({ name: 'linear-job-outbox' });
  await settle(() => calls.some((call) => call.path === '/tokens/rotate') && storage.linearJobBootstrapCache?.connection?.id === 'tok_2', 200);
  assert.equal(await storedToken(storage), 'ljx_rotated');
  assert.equal(calls.filter((call) => call.path === '/tokens/rotate').length, 1);
  listeners.alarm({ name: 'linear-job-outbox' });
  await settle(() => false, 20);
  assert.equal(calls.filter((call) => call.path === '/tokens/rotate').length, 1);
});

function rotationStorage(token = 'ljx_old', capabilities = ['token-rotation']) {
  return {
    linearJobSettings: settings(token),
    linearJobAccountIdV1: 'https://linearbits.com|p1',
    linearJobBootstrapCache: {
      updatedAt: new Date().toISOString(),
      serverCapabilities: capabilities,
      connection: { id: 'tok_1', rotateAfter: new Date(Date.now() - 60_000).toISOString() },
    },
  };
}

async function until(check, ms = 2_000) {
  const end = Date.now() + ms;
  while (!(await check()) && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 5));
}

const rotateCalls = (calls) => calls.filter((call) => call.path === '/tokens/rotate').length;
const ROTATION_BOOT = { profile: { profileId: 'p1' }, capabilities: ['token-rotation'], connection: { id: 'tok_2', rotateAfter: '2027-06-01T00:00:00Z' } };

test('no rotation without the token-rotation capability, even past rotateAfter (X7)', async (t) => {
  const storage = rotationStorage('ljx_old', []);
  const { fetch, calls } = server({ 'POST /tokens/rotate': () => [201, { token: 'ljx_new' }] });
  const { listeners } = await startBackground(t, { storage, fetch });
  listeners.alarm({ name: 'linear-job-outbox' });
  await settle(() => false, 30);
  assert.equal(rotateCalls(calls), 0);
  assert.equal(await storedToken(storage), 'ljx_old');
});

test('a rotation lost to the network retries within minutes on its own alarm (X7, grace window)', async (t) => {
  const storage = rotationStorage();
  let online = false;
  const alarms = [];
  const { fetch, calls } = server({
    'POST /tokens/rotate': () => {
      if (!online) throw new TypeError('Failed to fetch');
      return [201, { token: 'ljx_new', device: { id: 'tok_2' } }];
    },
    'GET /bootstrap': () => [200, ROTATION_BOOT],
  });
  const { listeners } = await startBackground(t, { storage, fetch });
  globalThis.chrome.alarms.create = (name, info) => alarms.push({ name, ...info });
  const start = Date.now();
  listeners.alarm({ name: 'linear-job-outbox' });
  await until(() => storage.linearJobTokenRotationV1?.failures === 1 && rotateCalls(calls) === 1);
  const retry = alarms.find((alarm) => alarm.name === 'linear-job-token-rotation');
  assert.ok(retry, 'a one-shot retry alarm');
  assert.ok(retry.when - start <= 2 * 60_000, 'minutes, not 12 hours');
  assert.equal(await storedToken(storage), 'ljx_old');

  online = true;
  storage.linearJobTokenRotationV1.retryAt = 0;
  listeners.alarm({ name: 'linear-job-token-rotation' });
  await until(async () => (await storedToken(storage)) === 'ljx_new');
  assert.equal(await storedToken(storage), 'ljx_new');
  assert.equal(rotateCalls(calls), 2);
});

test('a rotated token that could not be stored is fetched again inside the grace window (X7)', async (t) => {
  const storage = rotationStorage();
  let failSettingsWrites = 0;
  let issued = 0;
  const { fetch, calls } = server({
    'POST /tokens/rotate': () => {
      issued += 1;
      if (issued === 1) failSettingsWrites = 3;
      return [201, { token: `ljx_new_${issued}` }];
    },
    'GET /bootstrap': () => [200, ROTATION_BOOT],
  });
  const local = {
    async get(key) {
      if (Array.isArray(key)) return Object.fromEntries(key.map((k) => [k, storage[k]]));
      if (typeof key === 'string') return { [key]: storage[key] };
      return { ...storage };
    },
    async set(values) {
      if ('linearJobSettings' in values && values.linearJobSettings?.tokenCipher && failSettingsWrites > 0) {
        failSettingsWrites -= 1;
        throw new Error('QUOTA_BYTES quota exceeded');
      }
      Object.assign(storage, structuredClone(values));
    },
    async remove(key) { for (const k of [key].flat()) delete storage[k]; },
  };
  const { listeners } = await startBackground(t, { storage, fetch, chromeExtras: { storage: { local } } });
  listeners.alarm({ name: 'linear-job-outbox' });
  await until(() => issued === 1 && failSettingsWrites === 0, 3_000);
  await settle(() => false, 20);
  assert.equal(await storedToken(storage), 'ljx_old');
  assert.ok(storage.linearJobTokenRotationV1.retryAt - Date.now() <= 2 * 60_000);

  storage.linearJobTokenRotationV1.retryAt = 0;
  listeners.alarm({ name: 'linear-job-token-rotation' });
  await until(async () => (await storedToken(storage)) === 'ljx_new_2');
  assert.equal(await storedToken(storage), 'ljx_new_2', "the server's fresh replacement");
  assert.equal(rotateCalls(calls), 2);
});

test('409 already_rotated asks to reconnect at once and never loops (X7)', async (t) => {
  const storage = rotationStorage();
  const { fetch, calls } = server({
    'POST /tokens/rotate': () => [409, { error: 'Already rotated', code: 'already_rotated' }],
  });
  const { send, listeners } = await startBackground(t, { storage, fetch });
  listeners.alarm({ name: 'linear-job-outbox' });
  await until(() => Boolean(storage.linearJobConnectionHealthV1));
  const ping = await send({ action: 'bridge:ping' }, PAGE);
  assert.equal(ping.needsReconnect, true);
  storage.linearJobTokenRotationV1.retryAt = 0;
  listeners.alarm({ name: 'linear-job-token-rotation' });
  listeners.alarm({ name: 'linear-job-outbox' });
  await settle(() => false, 30);
  assert.equal(rotateCalls(calls), 1);
});

test('401 connection_expired on rotate is the ordinary reconnect, with no quick retry (X7)', async (t) => {
  const storage = rotationStorage();
  const { fetch, calls } = server({
    'POST /tokens/rotate': () => [401, { error: 'Expired', code: 'connection_expired' }],
  });
  const { send, listeners } = await startBackground(t, { storage, fetch });
  listeners.alarm({ name: 'linear-job-outbox' });
  await until(() => Boolean(storage.linearJobConnectionHealthV1));
  assert.equal(storage.linearJobConnectionHealthV1.reason, 'connection_expired');
  assert.equal((await send({ action: 'bridge:ping' }, PAGE)).needsReconnect, true);
  assert.ok(storage.linearJobTokenRotationV1.retryAt - Date.now() > 60 * 60_000);
  assert.equal(rotateCalls(calls), 1);
});

test('the lj omnibox searches the server pipeline and falls back to the local cache offline (X14)', async (t) => {
  const storage = { linearJobSettings: settings() };
  let online = true;
  let onInput;
  const omnibox = {
    setDefaultSuggestion() {},
    onInputChanged: { addListener: (listener) => { onInput = listener; } },
    onInputEntered: { addListener() {} },
  };
  const { fetch, calls } = server({
    'GET /applications': () =>
      online
        ? [200, { items: [application('app-5', { jobTitle: 'Staff Engineer', jobCompany: 'Globex', canonicalUrl: 'https://globex.example/jobs/5' })] }]
        : [503, {}],
  });
  await startBackground(t, { storage, fetch, chromeExtras: { omnibox } });
  const suggestions = await new Promise((resolve) => onInput('staff', resolve));
  const match = suggestions.find((item) => item.content === 'https://globex.example/jobs/5');
  assert.ok(match, JSON.stringify(suggestions));
  assert.match(match.description, /Staff Engineer.*Globex/);
  assert.match(calls.find((call) => call.path === '/applications').query, /q=staff/);
  online = false;
  const offline = await new Promise((resolve) => onInput('staff', resolve));
  assert.equal(offline.some((item) => item.content === 'https://globex.example/jobs/5'), false);
});

test('an IndexedDB failure never deletes the sealed token when settings are saved (X15)', async (t) => {
  const tokenCipher = await createTokenVault({ indexedDb: fakeIndexedDb }).seal('ljx_kept');
  const storage = {
    linearJobSettings: { apiBase: 'https://linearbits.com', appBase: 'https://linearbits.com/jobs', tokenCipher },
    linearJobAccountIdV1: 'https://linearbits.com|p1',
  };
  const open = fakeIndexedDb.open;
  fakeIndexedDb.open = () => {
    const request = { onsuccess: null, onerror: null };
    queueMicrotask(() => {
      request.error = new Error('UnknownError: Internal error opening backing store');
      request.onerror?.();
    });
    return request;
  };
  t.after(() => {
    fakeIndexedDb.open = open;
  });
  const { fetch } = server({});
  const { send } = await startBackground(t, { storage, fetch });

  const ping = await send({ action: 'bridge:ping' }, PAGE);
  assert.equal(ping.needsReconnect, false, 'an unavailable key is not a bad token');
  const saved = await send({ action: 'setSettings', settings: { refreshTrackedJobs: true } });
  assert.equal(saved.ok, true, saved.error);
  assert.deepEqual(storage.linearJobSettings.tokenCipher, tokenCipher);
  assert.equal(storage.linearJobSettings.refreshTrackedJobs, true);

  fakeIndexedDb.open = open;
  assert.equal(await storedToken(storage), 'ljx_kept');
});

test('only job tabs are listed for import: never developer consoles, feeds, or unrelated /roles pages (C17)', () => {
  const listed = [
    ['https://boards.greenhouse.io/acme/jobs/1', 'Engineer at Acme'],
    ['https://acme.wd5.myworkdayjobs.com/en-US/careers', 'Careers'],
    ['https://www.linkedin.com/jobs/view/123', 'Engineer | LinkedIn'],
    ['https://www.indeed.com/viewjob?jk=abc', 'Designer - Indeed.com'],
    ['https://acme.com/careers/platform-engineer', 'Platform Engineer | Acme'],
  ];
  const skipped = [
    ['https://github.com/acme/api/actions/runs/1/job/2', 'Build · acme/api@abc123'],
    ['https://gitlab.com/acme/api/-/jobs/77', 'Job 77 · acme/api'],
    ['https://console.cloud.google.com/iam-admin/roles?project=acme', 'Roles – IAM & Admin'],
    ['https://portal.azure.com/#view/roles', 'Roles'],
    ['https://us-east-1.console.aws.amazon.com/iam/home#/roles', 'IAM roles'],
    ['https://vercel.com/acme/web/jobs', 'Jobs – Vercel'],
    ['https://jenkins.acme.internal/job/deploy/', 'deploy [Jenkins]'],
    ['https://www.linkedin.com/feed/', 'Feed | LinkedIn'],
    ['https://www.linkedin.com/messaging/thread/1', 'Messaging | LinkedIn'],
    ['https://wiki.acme.com/roles/oncall', 'On-call rotation'],
  ];
  for (const [url, title] of listed) assert.equal(looksLikeJobTab(url, title), true, url);
  for (const [url, title] of skipped) assert.equal(looksLikeJobTab(url, title), false, url);
});

test('a duplicate needs whole words in common, in any alphabet', async (t) => {
  const listed = [];
  const { fetch } = server({ 'GET /applications': () => [200, { items: listed }] });
  const { send } = await startBackground(t, { storage: { linearJobSettings: settings() }, fetch });
  const check = async (title, company, saved) => {
    listed.splice(0, 1, application('app-9', { canonicalUrl: 'https://acme.com/careers/9', ...saved }));
    const job = { title, company, canonicalUrl: 'https://www.linkedin.com/jobs/view/1' };
    return (await send({ action: 'checkDuplicate', job })).duplicate;
  };
  assert.equal(await check('Engineer', 'Uber', { jobTitle: 'Engineer', jobCompany: 'Tuber' }), false);
  assert.equal(await check('Engineer', 'Uber', { jobTitle: 'Senior Engineer', jobCompany: 'Uber Technologies' }), true);
  assert.equal(await check('ソフトウェア', '楽天', { jobTitle: 'ソフトウェア', jobCompany: '楽天' }), true);
});

test('a lost connection is reported in words, not as Chrome says it', async (t) => {
  const fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  const { send } = await startBackground(t, { storage: { linearJobSettings: settings() }, fetch });
  const result = await send({ action: 'getInboxSummary' });
  assert.equal(result.ok, false);
  assert.match(result.error, /Could not reach Linear Jobs\. Check your internet connection/);
});

test('Chrome’s own errors are turned into something a person can act on', () => {
  assert.match(plainError(new Error('Resource::kQuotaBytes quota exceeded')), /storage for Job Companion is full/);
  assert.match(plainError(new Error('Cannot access a chrome:// URL')), /doesn’t let extensions read this page/);
  assert.match(plainError(new Error('No tab with id: 12.')), /tab was closed/);
  assert.match(plainError(new Error('Could not establish connection. Receiving end does not exist.')), /page changed/);
  assert.equal(plainError(new Error('Select a job first.')), 'Select a job first.');
});
