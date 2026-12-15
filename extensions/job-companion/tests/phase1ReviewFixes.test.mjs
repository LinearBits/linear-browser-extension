import test from 'node:test';
import assert from 'node:assert/strict';
import { JOB_URL, PAGE, application, server, settings, startBackground } from './backgroundExtensionHarness.mjs';

const JOB = {
  url: JOB_URL,
  canonicalUrl: JOB_URL,
  ats: 'greenhouse',
  externalId: '1',
  title: 'Engineer',
  company: 'Acme',
  description: 'Build the platform.',
  detection: { method: 'json-ld', confidence: 0.95 },
};
const OLD = '2026-01-01T00:00:00.000Z';

function deadLetter(patch, extra = {}) {
  return {
    id: 'dl-1',
    kind: 'application-patch',
    payload: { applicationId: 'app-1', canonicalUrl: JOB_URL, title: 'Engineer', company: 'Acme', patch, expectedUpdatedAt: OLD, base: {} },
    attempts: 3,
    createdAt: OLD,
    updatedAt: OLD,
    terminal: true,
    terminalAt: OLD,
    ...extra,
  };
}

function conflictLetter(patch, fields, theirs) {
  return deadLetter(patch, {
    terminalStatus: 409,
    terminalReason: 'conflict',
    conflict: { fields, application: theirs },
  });
}

const tab = { id: 42, active: true, url: JOB_URL };
const execute = async () => [{ result: JOB }];

test('a parked note that the server refused still protects the local text until it is retried or deleted (#5)', async (t) => {
  const storage = {
    linearJobSettings: settings(),
    linearJobDeadLetters: [deadLetter({ notes: 'Local note' }, { terminalStatus: 422, terminalReason: 'permanent-response' })],
    linearJobNotesTags: { [JOB_URL]: { notes: 'Local note', tags: [] } },
  };
  const { fetch } = server({
    'POST /applications/status': () => [200, { tracked: true, status: 'applied', application: application('app-1', { status: 'applied', notes: 'Server note' }) }],
  });
  const { send } = await startBackground(t, { storage, fetch, tabs: [tab], executeScript: execute });
  await send({ action: 'inspect' });
  assert.equal((await send({ action: 'getNotesTags', key: JOB_URL })).notes, 'Local note');
});

test('a stage change is not blamed for an older conflict on fields it did not touch (#6)', async (t) => {
  const theirs = application('app-1', { status: 'applied', notes: 'Recruiter called', updatedAt: '2026-12-14T09:00:00.000Z' });
  const storage = {
    linearJobSettings: settings(),
    linearJobDeadLetters: [conflictLetter({ notes: 'Mine' }, ['notes'], theirs)],
  };
  const { fetch, calls } = server({
    'POST /applications/status': () => [200, { tracked: true, status: 'applied', application: theirs }],
    'PATCH /applications/app-1': (body) => [200, { application: { ...theirs, ...body, updatedAt: '2026-12-15T00:00:00.000Z' } }],
  });
  const { send } = await startBackground(t, { storage, fetch, tabs: [tab], executeScript: execute });
  await send({ action: 'inspect' });
  const moved = await send({ action: 'setStatus', job: JOB, status: 'interview' });
  assert.equal(moved.ok, true, moved.error);
  assert.equal(calls.filter((call) => call.method === 'PATCH').length, 1);
  assert.equal(moved.conflict, undefined);
  assert.equal(moved.queued, false);
});

test('Keep theirs still sends the fields that merged cleanly and shows the server text (#2)', async (t) => {
  const theirs = application('app-1', { status: 'applied', notes: 'Recruiter called', updatedAt: '2026-12-14T09:00:00.000Z' });
  const storage = {
    linearJobSettings: settings(),
    linearJobDeadLetters: [conflictLetter({ notes: 'Mine', status: 'interview' }, ['notes'], theirs)],
    linearJobNotesTags: { [JOB_URL]: { notes: 'Mine', tags: [] } },
  };
  const { fetch, calls } = server({
    'PATCH /applications/app-1': (body) => [200, { application: { ...theirs, ...body, updatedAt: '2026-12-15T00:00:00.000Z' } }],
  });
  const { send } = await startBackground(t, { storage, fetch });
  const resolved = await send({ action: 'resolveConflict', id: 'dl-1', choice: 'theirs' });
  assert.equal(resolved.ok, true, resolved.error);
  const patch = calls.find((call) => call.method === 'PATCH');
  assert.equal(patch.body.status, 'interview');
  assert.equal('notes' in patch.body, false);
  assert.equal(resolved.notes, 'Recruiter called');
  assert.deepEqual(storage.linearJobDeadLetters, []);
});

test('a crash while settling a conflict never loses the choice (#9)', async (t) => {
  const theirs = application('app-1', { status: 'applied', notes: 'Recruiter called', updatedAt: '2026-12-14T09:00:00.000Z' });
  const storage = {
    linearJobSettings: settings(),
    linearJobDeadLetters: [conflictLetter({ notes: 'Mine' }, ['notes'], theirs)],
  };
  const { fetch } = server({ 'PATCH /applications/app-1': () => [503, { error: 'down' }] });
  const { send } = await startBackground(t, { storage, fetch });
  const local = globalThis.chrome.storage.local;
  const set = local.set;
  let wrote = false;
  local.set = async (values) => {
    const touchesQueue = 'linearJobOutbox' in values || 'linearJobDeadLetters' in values;
    if (touchesQueue && wrote) throw new Error('Service worker stopped');
    if (touchesQueue) wrote = true;
    return set(values);
  };
  await send({ action: 'resolveConflict', id: 'dl-1', choice: 'mine' });
  const queued = (storage.linearJobOutbox || []).some((op) => op.payload?.patch?.notes === 'Mine');
  const stillParked = (storage.linearJobDeadLetters || []).some((item) => item.id === 'dl-1');
  assert.ok(queued || stillParked, 'the conflict or its replacement write survives');
});

test('reminders and activity saved under a job’s old fingerprint are found by URL, not orphaned (#7)', async (t) => {
  const future = new Date(Date.now() + 86_400_000).toISOString();
  const storage = {
    linearJobSettings: settings(),
    linearJobReminders: {
      'old-fp': { fingerprint: 'old-fp', title: 'Engineer', company: 'Acme', canonicalUrl: JOB_URL, targetDate: future },
      other: { fingerprint: 'other', title: 'Other', company: 'Beta', canonicalUrl: 'https://beta.example/jobs/2', targetDate: future },
    },
    linearJobActivityV1: [{ at: new Date().toISOString(), status: 'applied', key: 'old-fp', title: 'Engineer', company: 'Acme' }],
  };
  const { fetch } = server({
    'PUT /applications/by-url': () => [200, { status: 'applied', application: application('app-1', { status: 'applied' }) }],
    'POST /applications/status': () => [200, { tracked: true, status: 'applied', application: application('app-1', { status: 'applied' }) }],
  });
  const { send } = await startBackground(t, { storage, fetch, tabs: [tab], executeScript: execute });
  const cleared = [];
  globalThis.chrome.alarms.clear = async (name) => {
    cleared.push(name);
    return true;
  };
  const job = { ...JOB, fingerprint: 'new-fp' };

  const set = await send({ action: 'setFollowUpReminder', job, targetDate: future });
  assert.equal(set.ok, true, set.error);
  assert.deepEqual(Object.keys(storage.linearJobReminders).sort(), ['new-fp', 'other']);
  assert.ok(cleared.includes('linear-job-reminder-old-fp'));

  storage.linearJobReminders['old-fp'] = { fingerprint: 'old-fp', canonicalUrl: JOB_URL, targetDate: future };
  await send({ action: 'clearFollowUpReminder', job });
  assert.deepEqual(Object.keys(storage.linearJobReminders), ['other']);

  const applied = await send({ action: 'markApplied', job });
  assert.equal(applied.ok, true, applied.error);
  assert.equal(storage.linearJobActivityV1.filter((entry) => entry.status === 'applied').length, 1);
});

test('turning AI Apply off right after pairing is not undone by the pairing auto-enable (#8)', async (t) => {
  const storage = {
    linearJobSettings: settings('ljx_old'),
    linearJobAccountIdV1: 'https://linearbits.com|p1',
    linearJobAiApply: { enabled: false, runnerId: 'runner-1' },
  };
  let releaseStatus;
  const statusGate = new Promise((resolve) => {
    releaseStatus = resolve;
  });
  let statusCalls = 0;
  const { fetch } = server({
    'GET /bootstrap': () => [200, { apiVersion: '2026-11-11', profile: { profileId: 'p1', email: 'p1@example.com' }, scopes: ['apply:run'] }],
    'DELETE /tokens/current': () => [200, {}],
    'GET /ai-apply/status': async () => {
      statusCalls += 1;
      if (statusCalls === 1) await statusGate;
      return [200, { enabled: true, mode: 'auto', queued: 0, needsUser: 0 }];
    },
  });
  const { send } = await startBackground(t, { storage, fetch });
  const paired = await send({ action: 'bridge:pair', connectionToken: 'ljx_new', userActivation: true }, PAGE);
  assert.equal(paired.paired, true, paired.error);
  const off = await send({ action: 'aiApply:setEnabled', enabled: false });
  assert.equal(off.ok, true, off.error);
  releaseStatus();
  for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(storage.linearJobAiApply.enabled, false);
});

test('days with Chrome closed or offline do not count toward the week before a failing write is parked (#11)', async (t) => {
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  const storage = {
    linearJobSettings: settings(),
    linearJobOutbox: [
      {
        id: 'op-1',
        kind: 'application-upsert',
        payload: { clientEventId: 'op-1', url: JOB_URL, canonicalUrl: JOB_URL, status: 'saved', detection: { fingerprint: 'fp-1' } },
        attempts: 11,
        firstFailedAt: eightDaysAgo,
        failingMs: 60_000,
        lastAttemptAt: eightDaysAgo,
        lastBackoffMs: 60 * 60 * 1000,
        nextAttemptAt: 0,
      },
    ],
  };
  const { fetch } = server({ 'PUT /applications/by-url': () => [503, { error: 'Unavailable' }] });
  const { send } = await startBackground(t, { storage, fetch });
  await send({ action: 'flushOutbox' });
  assert.equal(storage.linearJobOutbox.length, 1, 'still retrying');
  assert.equal(storage.linearJobOutbox[0].attempts, 12);
  assert.ok(storage.linearJobOutbox[0].failingMs < 2 * 60 * 60 * 1000);
  assert.deepEqual(storage.linearJobDeadLetters || [], []);
});

test('the network overview pages up to 1,000 contacts, searches one company in a single call, and keeps server counts (#13)', async (t) => {
  const storage = { linearJobSettings: settings() };
  const all = Array.from({ length: 1_234 }, (_, index) => ({ id: `c-${index}`, fullName: `Person ${index}` }));
  const { fetch, calls } = server({
    'GET /network/overview': (_body, url) => {
      const limit = Math.min(200, Number(url.searchParams.get('limit')) || 50);
      const offset = Number(url.searchParams.get('offset')) || 0;
      const q = url.searchParams.get('q') || '';
      const matching = q ? all.slice(0, 3) : all;
      return [
        200,
        {
          contacts: matching.slice(offset, offset + limit),
          total: matching.length,
          limit,
          offset,
          contactCount: matching.length,
          companies: [{ name: 'Acme', count: 3 }],
          warmReferralCount: q ? 1 : 17,
          needsOutreachCount: q ? 2 : 40,
        },
      ];
    },
  });
  const { send } = await startBackground(t, { storage, fetch });

  const whole = await send({ action: 'getNetworkOverview' });
  assert.equal(whole.ok, true, whole.error);
  assert.equal(whole.overview.contacts.length, 1_000);
  assert.equal(whole.overview.total, 1_234);
  assert.equal(whole.overview.contactCount, 1_234);
  assert.equal(whole.overview.warmReferralCount, 17);
  assert.equal(whole.overview.needsOutreachCount, 40);
  assert.equal(whole.overview.truncated, true);
  assert.deepEqual(
    calls.map((call) => call.query),
    [0, 200, 400, 600, 800].map((offset) => `?limit=200&offset=${offset}`),
  );

  calls.length = 0;
  const company = await send({ action: 'getNetworkOverview', company: 'Acme' });
  assert.equal(calls.length, 1);
  assert.equal(new URL(`https://x${calls[0].query}`).searchParams.get('q'), 'Acme');
  assert.equal(new URL(`https://x${calls[0].query}`).searchParams.get('limit'), '200');
  assert.equal(company.overview.contacts.length, 3);
  assert.equal(company.overview.warmReferralCount, 1);
  assert.equal(company.overview.truncated, false);
});
