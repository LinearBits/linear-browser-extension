import assert from 'node:assert/strict';
import { storedToken } from './tokenVaultHarness.mjs';

export async function runReliabilityAccountTests(harness, { operation, clone }) {
  const { storage, listeners, requests, send } = harness;

  const accountAOperation = clone(operation);
  accountAOperation.id = 'account-a-queued';
  accountAOperation.payload.clientEventId = accountAOperation.id;
  accountAOperation.payload.url = 'https://jobs.example.com/job/account-a';
  accountAOperation.payload.canonicalUrl = accountAOperation.payload.url;
  accountAOperation.nextAttemptAt = Date.now() + 60 * 60 * 1000;
  storage.linearJobOutbox = [accountAOperation];
  storage.linearJobBootstrapCache = {
    updatedAt: new Date().toISOString(),
    profileSummary: { fullName: 'Person A' },
    answers: [{ question: 'What is your citizenship?', answer: 'Account A answer' }],
  };
  storage.linearJobNotesTags = { 'account-a': { notes: 'Private account A notes' } };
  storage.linearJobStatusCache = { 'account-a': { status: 'applied' } };
  storage.linearJobRecentJobsV1 = [{ title: 'Account A role', url: accountAOperation.payload.url }];
  storage.linearJobSnapshotsV1 = [{ id: 'account-a', markdown: 'Private account A snapshot' }];
  storage.linearJobAiApply = { enabled: true, recentEvents: [{ detail: 'Account A run' }] };
  const consent = await send({ action: 'setTelemetryEnabled', enabled: true });
  assert.equal(consent.telemetry.enabled, true);
  storage['companion:telemetry'].queue = [{ type: 'extraction' }];
  const blockedSwitch = await send({ action: 'setSettings', settings: { connectionToken: 'other-account-token' } });
  assert.equal(blockedSwitch.ok, false);
  assert.match(blockedSwitch.error, /Pause AI Apply/);
  assert.equal((await send({ action: 'getTelemetrySettings' })).telemetry.queued, 1);
  assert.equal(await storedToken(storage), 'replacement-token');
  storage.linearJobAiApply.enabled = false;

  const switchToB = await send({ action: 'setSettings', settings: { connectionToken: 'other-account-token' } });
  assert.equal(switchToB.ok, true);
  const { telemetry } = await send({ action: 'getTelemetrySettings' });
  assert.equal(telemetry.enabled, false);
  assert.equal(telemetry.queued, 0);
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.deepEqual(storage.linearJobNotesTags, {});
  assert.deepEqual(storage.linearJobStatusCache, {});
  assert.deepEqual(storage.linearJobRecentJobsV1, []);
  assert.deepEqual(storage.linearJobSnapshotsV1, []);
  // Only account B's own verified /bootstrap is cached; nothing of A carries over.
  assert.equal(storage.linearJobBootstrapCache.profileSummary.fullName, 'Person B');
  assert.equal(storage.linearJobAccountDataV1['https://api.example.com|profile-a'].linearJobOutbox.length, 1);
  assert.equal(
    'linearJobBootstrapCache' in storage.linearJobAccountDataV1['https://api.example.com|profile-a'],
    false,
    'archives never keep a profile or saved-answer copy',
  );
  assert.equal(JSON.stringify(storage).includes('Account A answer'), false);
  const accountBBootstrap = await send({ action: 'getCompanionBootstrap' });
  assert.equal(accountBBootstrap.profileSummary.fullName, 'Person B');
  const accountBAnswer = await send({ action: 'suggestAnswer', question: 'What is your citizenship?' });
  assert.equal(accountBAnswer.answer, '');
  assert.equal(
    requests.some((request) => request.options.headers.Authorization === 'Bearer other-account-token' &&
      String(request.options.body || '').includes('/job/account-a')),
    false,
  );

  const switchBackToA = await send({ action: 'setSettings', settings: { connectionToken: 'replacement-token' } });
  assert.equal(switchBackToA.ok, true);
  assert.equal(storage.linearJobOutbox[0].id, 'account-a-queued');
  assert.equal(
    storage.linearJobBootstrapCache.profileSummary.fullName,
    'Person A',
    'the profile comes from the verified /bootstrap, never from the archive',
  );
  assert.equal((await send({ action: 'getCompanionBootstrap' })).profileSummary.fullName, 'Person A');
  assert.equal(storage.linearJobNotesTags['account-a'].notes, 'Private account A notes');
  assert.equal(storage.linearJobRecentJobsV1[0].title, 'Account A role');
  assert.equal(storage.linearJobSnapshotsV1[0].id, 'account-a');
  storage.linearJobAiApply.enabled = true;
  await send({ action: 'setTelemetryEnabled', enabled: true });
  const blockedDisconnect = await send({ action: 'setSettings', settings: { clearToken: true } });
  assert.equal(blockedDisconnect.ok, false);
  assert.match(blockedDisconnect.error, /Pause AI Apply/);
  assert.equal((await send({ action: 'getTelemetrySettings' })).telemetry.enabled, true);
  assert.equal(await storedToken(storage), 'replacement-token');
  storage.linearJobAiApply.enabled = false;
  storage.linearJobAiApply.pendingFinish = { runId: 'pending-run' };
  const pendingDisconnect = await send({ action: 'setSettings', settings: { clearToken: true } });
  assert.equal(pendingDisconnect.ok, false);
  assert.equal(await storedToken(storage), 'replacement-token');
  delete storage.linearJobAiApply.pendingFinish;
  storage.linearJobAccountDataV1 = {
    ...storage.linearJobAccountDataV1,
    'https://api.example.com|legacy': {
      linearJobOutbox: [],
      linearJobBootstrapCache: { answers: [{ question: 'Q', answer: 'Archived legacy answer' }] },
    },
  };
  harness.sessionStorage.linearJobSavedAnswersV1 = [{ question: 'Q', answer: 'Session answer' }];
  await send({ action: 'setSettings', settings: { clearToken: true } });
  assert.equal((await send({ action: 'getTelemetrySettings' })).telemetry.enabled, false);
  assert.equal(storage.linearJobBootstrapCache, null);
  assert.equal(JSON.stringify(storage).includes('Archived legacy answer'), false);
  assert.equal(harness.sessionStorage.linearJobSavedAnswersV1, undefined);
  assert.equal(storage.linearJobOutbox[0].id, 'account-a-queued', 'queued work survives Disconnect');
  assert.equal(storage.linearJobNotesTags['account-a'].notes, 'Private account A notes');
  assert.deepEqual(await send({ action: 'getCompanionBootstrap' }), { ok: true, connected: false });
  const disconnectedAnswer = await send({ action: 'suggestAnswer', question: 'What is your citizenship?' });
  assert.equal(disconnectedAnswer.answer, '');
  await send({ action: 'setSettings', settings: { connectionToken: 'replacement-token' } });

  const ordinaryFetch = globalThis.fetch;
  let releaseBootstrap = () => {};
  let bootstrapEntered = () => {};
  const bootstrapWait = new Promise((resolve) => { releaseBootstrap = resolve; });
  const bootstrapStarted = new Promise((resolve) => { bootstrapEntered = resolve; });
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('/bootstrap') && options.headers.Authorization === 'Bearer replacement-token') {
      bootstrapEntered();
      await bootstrapWait;
    }
    return ordinaryFetch(url, options);
  };
  const oldBootstrap = send({ action: 'getCompanionBootstrap', refresh: true });
  await bootstrapStarted;
  await send({ action: 'setSettings', settings: { connectionToken: 'other-account-token' } });
  releaseBootstrap();
  assert.equal((await oldBootstrap).ok, false);
  assert.equal(
    storage.linearJobBootstrapCache.profileSummary.fullName,
    'Person B',
    'account A’s late profile never lands in account B',
  );
  globalThis.fetch = ordinaryFetch;
  await send({ action: 'setSettings', settings: { connectionToken: 'replacement-token' } });

  let releaseOldResponses = () => {};
  let bothRequestsStarted = () => {};
  let startedOldRequests = 0;
  const oldResponseWait = new Promise((resolve) => { releaseOldResponses = resolve; });
  const oldRequestsStarted = new Promise((resolve) => { bothRequestsStarted = resolve; });
  globalThis.fetch = async (url, options) => {
    const oldAccount = options.headers.Authorization === 'Bearer replacement-token';
    const answerRequest = String(url).includes('/answers/suggest');
    const resumeRequest = String(url).includes('/resumes/res-1/file');
    if (!oldAccount || (!answerRequest && !resumeRequest)) return ordinaryFetch(url, options);
    startedOldRequests += 1;
    if (startedOldRequests === 2) bothRequestsStarted();
    await oldResponseWait;
    if (answerRequest) {
      return { ok: true, status: 200, async json() { return { answer: 'Account A answer', source: 'vault' }; } };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/pdf' },
      async arrayBuffer() { return new Uint8Array([1, 2, 3]).buffer; },
    };
  };
  const oldAnswer = send({ action: 'suggestAnswer', question: 'What is your citizenship?' });
  const oldResume = send({ action: 'downloadResumeFile', resumeId: 'res-1' });
  await oldRequestsStarted;
  await send({ action: 'setSettings', settings: { connectionToken: 'other-account-token' } });
  releaseOldResponses();
  assert.equal((await oldAnswer).answer, '');
  assert.equal((await oldResume).ok, false);
  globalThis.fetch = ordinaryFetch;
  await send({ action: 'setSettings', settings: { connectionToken: 'replacement-token' } });

  const firstFeedUrl = 'https://jobs.example.com/job/feed-account-a-1';
  const secondFeedUrl = 'https://jobs.example.com/job/feed-account-a-2';
  const saveStorage = globalThis.chrome.storage.local.set;
  let initialFeedWrite;
  const firstFeedWriteStarted = new Promise((resolve) => { initialFeedWrite = resolve; });
  let resumeFeedWrite;
  const feedWritePaused = new Promise((resolve) => { resumeFeedWrite = resolve; });
  let pausedFeedWrite = false;
  globalThis.chrome.storage.local.set = async (values) => {
    if (!pausedFeedWrite && values.linearJobOutbox?.some((item) => item.payload.canonicalUrl === firstFeedUrl)) {
      pausedFeedWrite = true;
      initialFeedWrite();
      await feedWritePaused;
    }
    return saveStorage(values);
  };
  await send({
    action: 'setSettings',
    settings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://linearbits.com/jobs',
      connectionToken: 'replacement-token',
    },
  });
  const batchSave = send(
    {
      action: 'bridge:importJobs',
      userActivation: true,
      jobs: [
        { url: firstFeedUrl, title: 'Account A first role' },
        { url: secondFeedUrl, title: 'Account A second role' },
      ],
    },
    { id: 'linear-job-extension', frameId: 0, url: 'https://linearbits.com/jobs', tab: { id: 3, url: 'https://linearbits.com/jobs' } },
  );
  await firstFeedWriteStarted;
  const switchDuringBatch = send({ action: 'setSettings', settings: { connectionToken: 'other-account-token' } });
  await new Promise((resolve) => setImmediate(resolve));
  resumeFeedWrite();
  const [batchResult, switched] = await Promise.all([batchSave, switchDuringBatch]);
  globalThis.chrome.storage.local.set = saveStorage;
  assert.equal(switched.ok, true);
  await send({ action: 'flushOutbox' });
  assert.equal(storage.linearJobOutbox.some((op) => op.payload.canonicalUrl === secondFeedUrl), false);
  assert.equal(requests.some((request) => request.options.headers.Authorization === 'Bearer other-account-token' &&
    String(request.options.body || '').includes('/feed-account-a-2')), false);
  assert.equal(batchResult.code, 'connection_changed');
  await send({ action: 'setSettings', settings: { connectionToken: 'replacement-token' } });

  const baseFetch = globalThis.fetch;
  let releaseSlowFetch = () => {};
  let markSlowFetchEntered = () => {};
  const slowFetch = new Promise((resolve) => {
    releaseSlowFetch = resolve;
  });
  const enteredSlowFetch = new Promise((resolve) => {
    markSlowFetchEntered = resolve;
  });
  let gated = true;
  globalThis.fetch = async (url, options) => {
    if (gated) {
      gated = false;
      markSlowFetchEntered();
      await slowFetch;
    }
    return baseFetch(url, options);
  };
  const dueOperation = clone(operation);
  dueOperation.id = 'due-operation';
  dueOperation.payload.clientEventId = dueOperation.id;
  dueOperation.payload.url = 'https://jobs.example.com/job/due';
  dueOperation.payload.canonicalUrl = dueOperation.payload.url;
  dueOperation.payload.detection.fingerprint = 'due-fingerprint';
  dueOperation.attempts = 1;
  dueOperation.nextAttemptAt = 0;
  dueOperation.terminal = false;
  dueOperation.paused = false;
  const backedOffOperation = clone(dueOperation);
  backedOffOperation.id = 'backed-off-operation';
  backedOffOperation.payload.clientEventId = backedOffOperation.id;
  backedOffOperation.payload.url = 'https://jobs.example.com/job/backed-off';
  backedOffOperation.payload.canonicalUrl = backedOffOperation.payload.url;
  backedOffOperation.payload.detection.fingerprint = 'backed-off-fingerprint';
  backedOffOperation.nextAttemptAt = Date.now() + 60 * 60 * 1000;
  storage.linearJobOutbox = [dueOperation, backedOffOperation];
  listeners.alarm({ name: 'linear-job-outbox' });
  await enteredSlowFetch;
  const forcedFlush = send({ action: 'flushOutbox' });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  releaseSlowFetch();
  const forcedResult = await forcedFlush;
  assert.equal(forcedResult.ok, true);
  assert.deepEqual(storage.linearJobOutbox, [], 'an explicit retry ignores backoff even behind an in-flight flush');
  globalThis.fetch = baseFetch;

  // Disconnect and erase local data: every account-scoped key and archive goes,
  // the server addresses stay, and it waits for AI Apply like Disconnect does.
  storage.linearJobOutbox = [clone(dueOperation)];
  storage.linearJobDeadLetters = [clone(backedOffOperation)];
  storage.linearJobAccountDataV1 = {
    'https://api.example.com|profile-b': {
      linearJobOutbox: [clone(dueOperation), clone(backedOffOperation)],
      linearJobNotesTags: { 'account-b': { notes: 'Archived account B notes' } },
    },
  };
  storage.linearJobNotesTags = { 'account-a': { notes: 'Private account A notes' } };
  storage.linearJobSnippetsV1 = [{ label: 'Portfolio', value: 'https://example.com' }];
  storage.linearJobWeeklyGoal = { target: 5 };
  harness.sessionStorage.linearJobSavedAnswersV1 = [{ question: 'Q', answer: 'Session answer' }];
  storage.linearJobAiApply = { enabled: true };
  const summary = await send({ action: 'localDataSummary' });
  assert.deepEqual(
    { queued: summary.queued, archivedAccounts: summary.archivedAccounts, aiApplyBusy: summary.aiApplyBusy },
    { queued: 4, archivedAccounts: 1, aiApplyBusy: true },
  );
  const refused = await send({ action: 'eraseLocalData' });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Pause AI Apply/);
  assert.equal(storage.linearJobOutbox.length, 1);
  storage.linearJobAiApply = { enabled: false };
  const fromPage = await send(
    { action: 'eraseLocalData' },
    { id: 'linear-job-extension', tab: { id: 3 }, url: 'https://linearbits.com/jobs' },
  );
  assert.deepEqual(fromPage, { ok: false, error: 'Unauthorized sender.' });

  const erased = await send({ action: 'eraseLocalData' });
  assert.equal(erased.ok, true);
  assert.equal(erased.queued, 4);
  assert.equal(erased.settings.connected, false);
  for (const key of [
    'linearJobOutbox',
    'linearJobDeadLetters',
    'linearJobAccountDataV1',
    'linearJobAccountIdV1',
    'linearJobNotesTags',
    'linearJobSnippetsV1',
    'linearJobWeeklyGoal',
    'linearJobBootstrapCache',
    'linearJobStatusCache',
    'linearJobRecentJobsV1',
  ]) {
    assert.equal(storage[key], undefined, key);
  }
  assert.equal(harness.sessionStorage.linearJobSavedAnswersV1, undefined);
  assert.equal(await storedToken(storage), '');
  assert.equal(storage.linearJobSettings.apiBase, 'https://api.example.com');
  assert.equal(JSON.stringify(storage).includes('notes'), false);

  assert.equal(typeof listeners.installed, 'function');
  assert.equal(typeof listeners.startup, 'function');
}
