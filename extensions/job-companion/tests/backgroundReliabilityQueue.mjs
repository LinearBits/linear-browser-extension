import assert from 'node:assert/strict';
import './tokenVaultHarness.mjs';

export async function runReliabilityQueueTests(harness) {
  const {
    storage,
    sessionStorage,
    listeners,
    badges,
    permissions,
    requests,
    send,
    getWatcherTeardowns,
    getRegistrations,
    setFetchMode,
    setBootstrapAnswers,
  } = harness;

  const initialDiagnostics = await send({ action: 'getDiagnostics' });
  assert.deepEqual(Object.keys(initialDiagnostics).sort(), ['diagnostics', 'ok']);
  assert.deepEqual(Object.keys(initialDiagnostics.diagnostics).sort(), [
    'cache',
    'connected',
    'deadLetter',
    'lastSync',
    'pending',
    'queue',
    'tracking',
  ]);
  assert.equal(initialDiagnostics.diagnostics.connected, true);
  assert.equal(initialDiagnostics.diagnostics.cache.expiredRemoved, 1);
  assert.equal(initialDiagnostics.diagnostics.pending.expiredRemoved, 1);
  assert.equal(JSON.stringify(initialDiagnostics).includes('super-secret-token'), false);
  assert.equal(JSON.stringify(initialDiagnostics).includes('jobs.example.com'), false);
  assert.deepEqual(storage.linearJobPendingSubmissions, {});
  assert.deepEqual(storage.linearJobStatusCache, {});

  setFetchMode('success');
  const longQuestion = `Describe your experience: ${'Include a specific project and your contribution. '.repeat(20)}`.trim();
  const savedLongAnswer = await send({ action: 'saveAnswer', question: longQuestion, answer: 'My own project details.' });
  assert.equal(savedLongAnswer.ok, true);
  assert.equal(JSON.parse(requests.at(-1).options.body).question, longQuestion);
  // What Linear Jobs would refuse is refused here, with the reason and before a request.
  const before = requests.length;
  const tooLong = await send({ action: 'saveAnswer', question: longQuestion, answer: 'é'.repeat(2013) });
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.error, 'Keep the answer under 2,000 characters (13 over).');
  const unfinishedAnswer = await send({ action: 'saveAnswer', question: longQuestion, answer: 'I admire [Company Name].' });
  assert.equal(unfinishedAnswer.ok, false);
  assert.equal(unfinishedAnswer.error, 'Replace [Company Name] with your own words before saving.');
  assert.equal(requests.length, before);
  await send({ action: 'suggestAnswer', question: longQuestion });
  assert.equal(JSON.parse(requests.at(-1).options.body).question, longQuestion);
  setBootstrapAnswers([{ question: longQuestion, answer: 'My own project details.' }]);
  await send({ action: 'getCompanionBootstrap', refresh: true });
  // Saved answers stay in session storage, never in the on-disk bootstrap cache.
  assert.equal(sessionStorage.linearJobSavedAnswersV1[0].question, longQuestion);
  assert.equal('answers' in storage.linearJobBootstrapCache, false);
  assert.equal(JSON.stringify(storage).includes('My own project details.'), false);
  setBootstrapAnswers([]);
  const noGroundedAnswer = await send({
    action: 'suggestAnswer',
    question: 'Why do you want to work here?',
    job: { title: 'Engineer', company: 'Acme' },
  });
  assert.equal(noGroundedAnswer.answer, '');
  assert.equal(noGroundedAnswer.source, 'none');
  setFetchMode('unfinished');
  const unfinishedServerAnswer = await send({
    action: 'suggestAnswer',
    question: 'Why do you want to work here?',
    job: { title: 'Engineer', company: 'Acme' },
  });
  assert.equal(unfinishedServerAnswer.answer, '');
  assert.equal(unfinishedServerAnswer.source, 'none');
  setFetchMode('failure');
  const longCachedAnswer = await send({ action: 'suggestAnswer', question: longQuestion });
  assert.equal(longCachedAnswer.answer, 'My own project details.');
  assert.equal(longCachedAnswer.source, 'vault-cache');
  storage.linearJobBootstrapCache = { answers: [] };
  sessionStorage.linearJobSavedAnswersV1 = [];

  const inspection = await send({ action: 'inspect' });
  assert.equal(inspection.canDisableTracking, true);
  assert.deepEqual(inspection.capabilities, { disableTracking: true, diagnostics: true });

  const watcherRequestCount = requests.length;
  await send(
    { action: 'watcher:ready', url: 'https://jobs.example.com/account/profile?user=42', successCandidate: false },
    { tab: { id: 7 }, frameId: 0 },
  );
  assert.equal(requests.length, watcherRequestCount);

  const pairedSettings = storage.linearJobSettings;
  storage.linearJobSettings = { apiBase: pairedSettings.apiBase, appBase: pairedSettings.appBase, connectionToken: '' };
  await send({ action: 'inspect' });
  assert.equal(requests.length, watcherRequestCount);
  storage.linearJobSettings = pairedSettings;

  const nonJobSubmission = await send(
    {
      action: 'watcher:submission',
      url: 'https://finance.example.com/apply',
      likelyApplication: true,
    },
    { tab: { id: 7 }, frameId: 0 },
  );
  assert.equal(nonJobSubmission.detected, false);
  assert.deepEqual(storage.linearJobPendingSubmissions, {});

  const disabled = await send({ action: 'disableTracking', urls: ['https://jobs.example.com/job/123'] });
  assert.deepEqual(Object.keys(disabled).sort(), [
    'ok',
    'patterns',
    'permissionsRemoved',
    'requestedPatterns',
    'stoppedFrames',
    'tracking',
    'unregistered',
  ]);
  assert.equal(disabled.ok, true);
  assert.equal(disabled.tracking, false);
  assert.deepEqual(disabled.patterns, ['https://jobs.example.com/*']);
  assert.equal(disabled.permissionsRemoved, true);
  assert.equal(disabled.stoppedFrames, 2);
  assert.equal(getWatcherTeardowns(), 2);
  assert.equal(permissions.has('https://jobs.example.com/*'), false);
  assert.equal(permissions.has('https://other.example.com/*'), true);
  assert.equal(permissions.has('https://api.example.com/*'), true);
  assert.ok(getRegistrations().some((registration) => registration.id === 'another-extension'));
  assert.ok(getRegistrations().some((registration) => registration.matches.includes('https://other.example.com/*')));

  const oversized = 'x'.repeat(300);
  const job = {
    url: 'https://jobs.example.com/job/123?utm_source=test',
    canonicalUrl: 'https://jobs.example.com/job/123',
    ats: 'generic',
    externalId: '123',
    title: 'Platform Engineer',
    company: 'Linear Bits',
    location: 'Remote',
    description: 'Build reliable products.',
    fingerprint: 'job-fingerprint',
    source: 'json-ld',
    employmentType: 'FULL_TIME',
    salary: '$120k-$150k',
    datePosted: '2026-07-20',
    validThrough: '2026-08-20',
    detection: { method: 'json-ld', confidence: 1, ignored: oversized },
    insights: {
      employmentTypes: ['FULL_TIME', 'CONTRACTOR', ...Array.from({ length: 10 }, (_, index) => `TYPE_${index}`)],
      workplaceType: oversized,
      salary: {
        display: '$120k-$150k',
        min: 120000,
        max: 150000,
        currency: 'USD',
        unit: 'YEAR',
        privateValue: 'drop-me',
      },
      validThrough: '2026-08-20',
      seniority: 'Senior',
      skills: Array.from({ length: 12 }, (_, index) => `Skill ${index}`),
      completeness: 140,
      signals: [
        ...Array.from({ length: 7 }, (_, index) => `Signal ${index}`),
        { label: 'Verified', message: oversized, kind: 'quality', secret: 'drop-me' },
        'ninth signal',
      ],
    },
  };

  const saved = await send({ action: 'save', job });
  assert.deepEqual(Object.keys(saved).sort(), ['activityAt', 'ok', 'outboxCount', 'queued', 'status']);
  assert.equal(saved.queued, true);
  const firstId = storage.linearJobOutbox[0].id;
  const applied = await send({ action: 'markApplied', job });
  assert.deepEqual(Object.keys(applied).sort(), ['activityAt', 'ok', 'outboxCount', 'queued', 'status']);
  assert.equal(applied.queued, true);
  assert.equal(storage.linearJobOutbox.length, 1);
  const operation = storage.linearJobOutbox[0];
  assert.notEqual(operation.id, firstId);
  assert.equal(operation.payload.clientEventId, operation.id);
  assert.equal(operation.payload.status, 'applied');
  assert.equal(operation.coalescedCount, 1);
  assert.equal(operation.attempts, 2);
  assert.ok(operation.lastBackoffMs >= 5_000 && operation.lastBackoffMs <= 60 * 60 * 1000);
  assert.ok(operation.nextAttemptAt > Date.now());
  assert.deepEqual(
    storage.linearJobActivityV1.map((entry) => entry.status),
    ['saved', 'applied'],
  );
  for (const entry of storage.linearJobActivityV1) {
    assert.deepEqual(Object.keys(entry).sort(), ['at', 'company', 'key', 'status', 'title']);
    assert.equal(entry.key, operation.payload.detection.fingerprint);
  }
  const again = await send({ action: 'markApplied', job });
  assert.equal(storage.linearJobActivityV1.length, 2, 're-marking applied is not double-counted');
  assert.equal('activityAt' in again, false, 'no new entry, nothing for Undo to remove');
  await send({ action: 'setStatus', job, status: 'saved', undoOf: 'applied', undoAt: again.activityAt });
  assert.deepEqual(storage.linearJobActivityV1.map((entry) => entry.status), ['saved', 'applied']);
  await send({ action: 'setStatus', job, status: 'saved', undoOf: 'applied', undoAt: applied.activityAt });
  assert.deepEqual(storage.linearJobActivityV1.map((entry) => entry.status), ['saved']);
  await send({ action: 'markApplied', job });
  assert.equal(operation.lastErrorCode, 'server');
  assert.equal(operation.lastError, 'Service unavailable; retry scheduled.');
  assert.equal(JSON.stringify(operation).includes('super-secret-token'), false);
  assert.equal(operation.payload.detection.employmentType, 'FULL_TIME');
  assert.equal(operation.payload.detection.salary, '$120k-$150k');
  assert.equal(operation.payload.detection.datePosted, '2026-07-20');
  assert.equal(operation.payload.detection.validThrough, '2026-08-20');
  assert.equal(operation.payload.detection.ignored, undefined);
  assert.equal(operation.payload.detection.insights.employmentTypes.length, 8);
  assert.equal(operation.payload.detection.insights.skills.length, 12);
  assert.equal(operation.payload.detection.insights.signals.length, 8);
  assert.equal(operation.payload.detection.insights.completeness, 100);
  assert.equal(operation.payload.detection.insights.workplaceType.length, 80);
  assert.equal(operation.payload.detection.insights.salary.privateValue, undefined);
  assert.equal(operation.payload.detection.insights.signals[7].secret, undefined);
  assert.equal(operation.payload.detection.insights.signals[7].message.length, 200);
  assert.equal(badges.text.at(-1).text, '1');
  assert.match(badges.title.at(-1).title, /1 update queued/);

  const queuedDiagnostics = await send({ action: 'diagnostics' });
  assert.equal(queuedDiagnostics.diagnostics.queue.count, 1);
  assert.equal(queuedDiagnostics.diagnostics.queue.retrying, 1);
  assert.equal(queuedDiagnostics.diagnostics.lastSync.state, 'retrying');
  const serializedDiagnostics = JSON.stringify(queuedDiagnostics);
  assert.equal(serializedDiagnostics.includes('super-secret-token'), false);
  assert.equal(serializedDiagnostics.includes('jobs.example.com'), false);

  setFetchMode('success');
  storage.linearJobOutbox[0].nextAttemptAt = 0;
  assert.equal(typeof listeners.online, 'function');
  listeners.online();
  const deadline = performance.now() + 2_000;
  while (storage.linearJobOutbox.length && performance.now() < deadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.equal(storage.linearJobLastSync.state, 'ok');
  assert.equal(storage.linearJobLastSync.delivered, 1);
  assert.equal(requests.at(-1).options.headers.Authorization, 'Bearer super-secret-token');

  const scoredRecord = Object.values(storage.linearJobStatusCache).find(
    (record) => record?.matchScore !== undefined,
  );
  assert.ok(scoredRecord, 'by-url capture response caches the match score');
  assert.equal(scoredRecord.matchScore, 82);
  assert.equal(scoredRecord.matchVerdict, 'strong');

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const futureOperation = clone(operation);
  futureOperation.id = 'future-operation';
  futureOperation.payload.clientEventId = futureOperation.id;
  futureOperation.payload.url = 'https://jobs.example.com/job/future';
  futureOperation.payload.canonicalUrl = futureOperation.payload.url;
  futureOperation.payload.detection.fingerprint = 'future-fingerprint';
  futureOperation.nextAttemptAt = Date.now() + 60 * 60 * 1000;
  futureOperation.attempts = 1;
  storage.linearJobOutbox = [futureOperation];
  const requestsBeforeNewSave = requests.length;
  const freshJob = {
    ...job,
    url: 'https://jobs.example.com/job/456',
    canonicalUrl: 'https://jobs.example.com/job/456',
    fingerprint: 'job-fingerprint-456',
  };
  const freshSave = await send({ action: 'save', job: freshJob });
  assert.equal(freshSave.ok, true);
  assert.deepEqual(storage.linearJobOutbox.map((item) => item.id), ['future-operation']);
  const newlySentBodies = requests
    .slice(requestsBeforeNewSave)
    .map((request) => JSON.parse(request.options.body || '{}'));
  assert.equal(newlySentBodies.some((body) => body.canonicalUrl === futureOperation.payload.canonicalUrl), false);

  return { job, operation, clone };
}
