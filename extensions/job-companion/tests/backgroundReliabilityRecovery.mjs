import assert from 'node:assert/strict';
import './tokenVaultHarness.mjs';

export async function runReliabilityRecoveryTests(harness, { job, operation, clone }) {
  const { storage, requests, acknowledgedCaptures, send, setFetchMode } = harness;

  storage.linearJobOutbox = [];
  setFetchMode('failure');
  const concurrentJobs = [1, 2].map((suffix) => ({
    ...job,
    url: `https://jobs.example.com/job/concurrent-${suffix}`,
    canonicalUrl: `https://jobs.example.com/job/concurrent-${suffix}`,
    fingerprint: `concurrent-${suffix}`,
  }));
  const concurrentResults = await Promise.all(
    concurrentJobs.map((candidate) => send({ action: 'save', job: candidate })),
  );
  assert.ok(concurrentResults.every((result) => result.ok && result.queued));
  assert.equal(storage.linearJobOutbox.length, 2);
  assert.deepEqual(
    new Set(storage.linearJobOutbox.map((item) => item.payload.canonicalUrl)),
    new Set(concurrentJobs.map((candidate) => candidate.canonicalUrl)),
  );

  storage.linearJobOutbox = Array.from({ length: 100 }, (_, index) => ({
    ...clone(operation),
    id: `capacity-${index}`,
    payload: {
      ...clone(operation.payload),
      clientEventId: `capacity-${index}`,
      url: `https://jobs.example.com/job/capacity-${index}`,
      canonicalUrl: `https://jobs.example.com/job/capacity-${index}`,
      detection: { ...clone(operation.payload.detection), fingerprint: `capacity-${index}` },
    },
    nextAttemptAt: Date.now() + 60 * 60 * 1000,
  }));
  const overflow = await send({
    action: 'save',
    job: { ...job, url: 'https://jobs.example.com/job/overflow', canonicalUrl: 'https://jobs.example.com/job/overflow' },
  });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.code, 'outbox_full');
  assert.equal(storage.linearJobOutbox.length, 100);

  storage.linearJobOutbox = [];
  storage.linearJobDeadLetters = [];
  setFetchMode('permanent');
  const succeededBeforeRejection = storage.linearJobLastSync.succeededAt;
  const rejectedJob = {
    ...job,
    url: 'https://jobs.example.com/job/rejected',
    canonicalUrl: 'https://jobs.example.com/job/rejected',
    fingerprint: 'rejected',
  };
  const rejected = await send({
    action: 'save',
    job: rejectedJob,
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'sync_terminal');
  assert.equal(rejected.status, 400);
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.equal(storage.linearJobDeadLetters.length, 1);
  assert.equal(storage.linearJobLastSync.remaining, 1);
  assert.equal(storage.linearJobLastSync.succeededAt, succeededBeforeRejection);
  const rejectedId = storage.linearJobDeadLetters[0].id;
  const rejectedApplied = await send({ action: 'markApplied', job: rejectedJob });
  assert.equal(rejectedApplied.ok, false);
  assert.equal(storage.linearJobDeadLetters.length, 1);
  assert.notEqual(storage.linearJobDeadLetters[0].id, rejectedId);
  assert.equal(storage.linearJobDeadLetters[0].payload.clientEventId, storage.linearJobDeadLetters[0].id);
  assert.equal(storage.linearJobDeadLetters[0].payload.status, 'applied');
  assert.equal(storage.linearJobLastSync.remaining, 1);

  // The plan's daily job limit: kept for a retry, with a message that says why.
  const deadLettersBeforeLimit = clone(storage.linearJobDeadLetters);
  setFetchMode('job-limit');
  const limited = await send({
    action: 'save',
    job: {
      ...job,
      url: 'https://jobs.example.com/job/limited',
      canonicalUrl: 'https://jobs.example.com/job/limited',
      fingerprint: 'limited',
    },
  });
  assert.equal(limited.code, 'usage_limit');
  assert.match(limited.error, /daily job limit/);
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.equal(storage.linearJobDeadLetters.at(-1).lastErrorCode, 'usage_limit');
  assert.match(storage.linearJobDeadLetters.at(-1).lastError, /Upgrade to Pro/);
  storage.linearJobDeadLetters = deadLettersBeforeLimit;

  const exhausted = clone(operation);
  exhausted.id = 'retry-exhausted';
  exhausted.payload.clientEventId = exhausted.id;
  exhausted.payload.url = 'https://jobs.example.com/job/retry-exhausted';
  exhausted.payload.canonicalUrl = exhausted.payload.url;
  exhausted.payload.detection.fingerprint = 'retry-exhausted';
  exhausted.attempts = 11;
  exhausted.nextAttemptAt = 0;
  exhausted.terminal = false;
  exhausted.paused = false;
  // Twelve failures inside a week keep retrying, at most an hour apart.
  exhausted.firstFailedAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  exhausted.failingMs = 24 * 60 * 60 * 1000;
  storage.linearJobOutbox = [exhausted];
  setFetchMode('failure');
  const stillRetrying = await send({ action: 'flushOutbox' });
  assert.equal(stillRetrying.deadLettered, 1);
  assert.equal(storage.linearJobOutbox.length, 1);
  assert.equal(storage.linearJobOutbox[0].attempts, 12);
  assert.equal(storage.linearJobOutbox[0].firstFailedAt, exhausted.firstFailedAt);
  assert.ok(storage.linearJobOutbox[0].lastBackoffMs <= 60 * 60 * 1000);
  // A week of failing while online parks it.
  exhausted.firstFailedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  exhausted.failingMs = 7 * 24 * 60 * 60 * 1000;
  storage.linearJobOutbox = [exhausted];
  const exhaustedFlush = await send({ action: 'flushOutbox' });
  assert.equal(exhaustedFlush.ok, true);
  assert.equal(exhaustedFlush.deadLettered, 2);
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.equal(storage.linearJobDeadLetters.length, 2);

  setFetchMode('authentication');
  const authJob = {
    ...job,
    url: 'https://jobs.example.com/job/auth-paused',
    canonicalUrl: 'https://jobs.example.com/job/auth-paused',
    fingerprint: 'auth-paused',
  };
  const authSave = await send({ action: 'save', job: authJob });
  assert.equal(authSave.ok, true);
  assert.equal(storage.linearJobOutbox[0].paused, true);
  assert.equal(storage.linearJobOutbox[0].pauseReason, 'authentication');
  const authRequests = requests.length;
  await send({ action: 'flushOutbox' });
  assert.equal(requests.length, authRequests);
  const repeatedAuthSave = await send({ action: 'save', job: authJob });
  assert.equal(repeatedAuthSave.ok, true);
  assert.equal(requests.length, authRequests);
  assert.equal(storage.linearJobOutbox[0].paused, true);
  assert.equal(storage.linearJobOutbox[0].coalescedCount, 1);

  setFetchMode('success');
  await send({
    action: 'setSettings',
    settings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'replacement-token',
    },
  });
  for (let attempt = 0; attempt < 20 && storage.linearJobOutbox.length; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.equal(requests.at(-1).options.headers.Authorization, 'Bearer replacement-token');

  const recovery = await send({ action: 'retryDeadLetters' });
  assert.equal(recovery.ok, true);
  assert.equal(recovery.restored, 2);
  assert.equal(recovery.remainingDeadLetters, 0);
  assert.equal(recovery.sync.delivered, 2);
  assert.equal(storage.linearJobDeadLetters.length, 0);
  assert.equal(storage.linearJobOutbox.length, 0);

  // A token that may not write applications gets a rejected update, not a paused queue.
  setFetchMode('scope');
  const scopeJob = {
    ...job,
    url: 'https://jobs.example.com/job/scope-denied',
    canonicalUrl: 'https://jobs.example.com/job/scope-denied',
    fingerprint: 'scope-denied',
  };
  const scopeSave = await send({ action: 'save', job: scopeJob });
  assert.equal(scopeSave.ok, false);
  assert.equal(scopeSave.code, 'sync_terminal');
  assert.equal(scopeSave.status, 403);
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.equal(storage.linearJobDeadLetters.length, 1);
  assert.equal(storage.linearJobDeadLetters[0].lastErrorCode, 'insufficient_scope');
  assert.equal(storage.linearJobDeadLetters[0].terminalStatus, 403);
  assert.equal(storage.linearJobDeadLetters[0].paused, false);
  const scopeStatus = await send({ action: 'getStatus', job: scopeJob });
  assert.notEqual(scopeStatus.error, 'Connect the extension with a fresh token from Linear Jobs.');
  storage.linearJobDeadLetters = [];
  // Only 401 means a revoked token; any other 403 is a rejected update too.
  setFetchMode('forbidden');
  await send({ action: 'save', job: { ...scopeJob, url: `${scopeJob.url}-403`, canonicalUrl: `${scopeJob.url}-403`, fingerprint: 'forbidden' } });
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.equal(storage.linearJobDeadLetters[0].lastErrorCode, 'request');
  storage.linearJobDeadLetters = [];

  const unreadableJob = {
    ...job,
    url: 'https://jobs.example.com/job/unreadable-response',
    canonicalUrl: 'https://jobs.example.com/job/unreadable-response',
    fingerprint: 'unreadable-response',
  };
  setFetchMode('invalid-success');
  const unreadable = await send({ action: 'save', job: unreadableJob });
  assert.equal(unreadable.queued, true);
  assert.equal(storage.linearJobOutbox[0].lastErrorCode, 'server');
  const unreadableId = storage.linearJobOutbox[0].id;
  setFetchMode('empty-success');
  await send({ action: 'flushOutbox' });
  assert.equal(storage.linearJobOutbox[0].id, unreadableId);
  setFetchMode('timeout-body');
  await send({ action: 'flushOutbox' });
  assert.equal(storage.linearJobOutbox[0].lastErrorCode, 'timeout');
  setFetchMode('success');
  await send({ action: 'flushOutbox' });
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.equal(requests.at(-1).options.headers['Idempotency-Key'], unreadableId);

  setFetchMode('lost-application-ack');
  await send({ action: 'save', job: unreadableJob });
  setFetchMode('application-ack');
  const promoted = await send({ action: 'markApplied', job: unreadableJob });
  assert.deepEqual([...acknowledgedCaptures.values()], ['saved', 'applied']);
  assert.equal(promoted.status, 'applied');
  assert.equal(storage.linearJobOutbox.length, 0);

  setFetchMode('failure');
  const signals = Array.from({ length: 8 }, () => ({
    label: '職'.repeat(60),
    message: '務'.repeat(200),
  }));
  await send({ action: 'save', job: { ...unreadableJob, insights: { signals } } });
  const skills = Array.from({ length: 8 }, (_, index) => `${'技'.repeat(79)}${index}`);
  await send({ action: 'markApplied', job: { ...unreadableJob, insights: { skills } } });
  const mergedDetection = storage.linearJobOutbox[0].payload.detection;
  assert.ok(Buffer.byteLength(JSON.stringify(mergedDetection), 'utf8') <= 7600);
  assert.equal(mergedDetection.insights.skills.length, skills.length);
  setFetchMode('success');
  await send({ action: 'flushOutbox' });
}
