import test from 'node:test';
import assert from 'node:assert/strict';
import './tokenVaultHarness.mjs';

const JOB_URL = 'https://boards.greenhouse.io/acme/jobs/77';
const T1 = '2026-12-14T08:00:00.123456Z';
const T2 = '2026-12-14T09:30:00.654321Z';
const JOB = {
  url: JOB_URL,
  canonicalUrl: JOB_URL,
  ats: 'greenhouse',
  externalId: '77',
  title: 'Platform Engineer',
  company: 'Acme',
  location: 'Remote',
  description: 'Run the platform every product team builds on.',
  fingerprint: 'acme-77',
  detection: { method: 'json-ld', confidence: 0.95 },
};

function json(body, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name] ?? null },
    async json() {
      return body;
    },
  };
}

async function startBackground(t, { storage, fetch, tabUrl = JOB_URL, executeResult = JOB }) {
  let onMessage;
  let onTabUpdated;
  const broadcasts = [];
  const windowListeners = {};
  const event = (capture) => ({
    addListener(listener) {
      if (capture) capture(listener);
    },
  });
  const originals = {
    chrome: globalThis.chrome,
    fetch: globalThis.fetch,
    addEventListener: globalThis.addEventListener,
  };
  globalThis.addEventListener = (type, listener) => {
    windowListeners[type] = listener;
  };
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (p = '') => `chrome-extension://linear-job-extension/${p}`,
      getManifest: () => ({ version: '0.9.0' }),
      onMessage: event((listener) => {
        onMessage = listener;
      }),
      onInstalled: event(),
      onStartup: event(),
      async sendMessage(message) {
        broadcasts.push(message);
      },
    },
    alarms: { create() {}, onAlarm: event() },
    tabs: {
      query: async () => [{ id: 42, url: tabUrl }],
      onRemoved: event(),
      onUpdated: event((listener) => {
        onTabUpdated = listener;
      }),
    },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: { contains: async () => true },
    scripting: {
      executeScript: async () => [{ result: executeResult }],
      getRegisteredContentScripts: async () => [],
    },
    storage: {
      local: {
        async get(key) {
          if (Array.isArray(key)) return Object.fromEntries(key.map((k) => [k, storage[k]]));
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) {
          Object.assign(storage, values);
        },
        async remove(key) {
          for (const k of [key].flat()) delete storage[k];
        },
      },
    },
  };
  globalThis.fetch = fetch;
  t.after(() => {
    if (originals.chrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originals.chrome;
    globalThis.fetch = originals.fetch;
    if (originals.addEventListener === undefined) delete globalThis.addEventListener;
    else globalThis.addEventListener = originals.addEventListener;
  });
  await import(`../background.js?sync=${Date.now()}-${Math.random()}`);
  const popup = { id: 'linear-job-extension', url: 'chrome-extension://linear-job-extension/popup.html' };
  const send = (message) => new Promise((resolve) => onMessage(message, popup, resolve));
  return { send, broadcasts, windowListeners, tabUpdated: (...args) => onTabUpdated(...args) };
}

function connected(extra = {}) {
  return {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'sync-token',
    },
    ...extra,
  };
}

function row(overrides = {}) {
  return {
    id: 'app-77',
    canonicalUrl: JOB_URL,
    status: 'applied',
    notes: 'Server note',
    tags: ['remote'],
    nextFollowUpAt: null,
    nextAction: '',
    updatedAt: T1,
    ...overrides,
  };
}

function recorder(routes) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    const path = String(url).replace('https://api.example.com/api/extension/v1', '');
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ method: options.method || 'GET', path, body, headers: options.headers || {} });
    const handler = routes[`${options.method || 'GET'} ${path}`];
    if (!handler) return json({ error: 'Not found' }, 404);
    return handler(body, calls);
  };
  return { fetch, calls };
}

test('a later stage goes through PATCH; an untracked role is captured as saved first (R4)', async (t) => {
  const storage = connected();
  const { fetch, calls } = recorder({
    'PUT /applications/by-url': (body) =>
      json({ status: body.status, application: row({ status: 'saved', notes: '', tags: [] }) }),
    'PATCH /applications/app-77': (body) =>
      json({ status: body.status, application: row({ status: body.status, notes: '', tags: [], updatedAt: T2 }) }),
  });
  const { send } = await startBackground(t, { storage, fetch });

  const result = await send({ action: 'setStatus', job: JOB, status: 'interviewing' });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.status, 'interviewing');
  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.path}`),
    ['PUT /applications/by-url', 'PATCH /applications/app-77'],
  );
  assert.equal(calls[0].body.status, 'saved');
  // The PATCH builds on the exact version the capture returned, passed back unparsed.
  assert.deepEqual(calls[1].body, { status: 'interviewing', expectedUpdatedAt: T1 });
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.equal(storage.linearJobStatusCache[JOB_URL].status, 'interviewing');
  assert.equal(storage.linearJobStatusCache[JOB_URL].server.updatedAt, T2);

  // Moving a tracked role back to Saved is a PATCH too: by-url never downgrades.
  const back = await send({ action: 'setStatus', job: JOB, status: 'saved' });
  assert.equal(back.ok, true, back.error);
  assert.equal(calls.at(-1).method, 'PATCH');
  assert.deepEqual(calls.at(-1).body, { status: 'saved', expectedUpdatedAt: T2 });
});

test('server notes load from /applications/status; a 409 on disjoint edits merges and retries (R2)', async (t) => {
  const storage = connected();
  let patches = 0;
  const { fetch, calls } = recorder({
    'POST /applications/status': () => json({ tracked: true, status: 'applied', application: row() }),
    'PATCH /applications/app-77': (body) => {
      patches += 1;
      if (patches === 1) {
        return json(
          { error: 'Changed elsewhere.', code: 'conflict', application: row({ tags: ['remote', 'onsite'], updatedAt: T2 }) },
          409,
        );
      }
      return json({ status: 'applied', application: row({ ...body, updatedAt: '2026-12-14T10:00:00Z' }) });
    },
  });
  const { send } = await startBackground(t, { storage, fetch });

  const inspected = await send({ action: 'inspect' });
  assert.equal(inspected.ok, true, inspected.error);
  const loaded = await send({ action: 'getNotesTags', key: JOB_URL });
  assert.equal(loaded.notes, 'Server note');
  assert.deepEqual(loaded.tags, ['remote']);
  assert.equal(storage.linearJobStatusCache[JOB_URL].server.updatedAt, T1);

  const saved = await send({ action: 'saveNotesTags', key: JOB_URL, notes: 'Mine', tags: ['remote', 'referral'] });
  assert.equal(saved.ok, true);
  assert.equal(saved.synced, true);
  const sent = calls.filter((call) => call.method === 'PATCH').map((call) => call.body);
  assert.deepEqual(sent, [
    { notes: 'Mine', tags: ['remote', 'referral'], expectedUpdatedAt: T1 },
    { notes: 'Mine', tags: ['remote', 'onsite', 'referral'], expectedUpdatedAt: T2 },
  ]);
  assert.deepEqual((await send({ action: 'getNotesTags', key: JOB_URL })).tags, ['remote', 'onsite', 'referral']);
  assert.equal(storage.linearJobDeadLetters?.length ?? 0, 0);
});

test('a real conflict keeps the local text and waits for a choice in the Track tab (R2)', async (t) => {
  const storage = connected();
  let theirs = row({ notes: 'Recruiter called', updatedAt: T2 });
  const { fetch, calls } = recorder({
    'POST /applications/status': () => json({ tracked: true, status: 'applied', application: calls.some((c) => c.method === 'PATCH') ? theirs : row() }),
    'PATCH /applications/app-77': (body) => {
      if (body.expectedUpdatedAt !== theirs.updatedAt) {
        return json({ error: 'Changed elsewhere.', code: 'conflict', application: theirs }, 409);
      }
      theirs = row({ ...body, updatedAt: '2026-12-14T11:00:00Z' });
      return json({ status: 'applied', application: theirs });
    },
  });
  const { send } = await startBackground(t, { storage, fetch });
  await send({ action: 'inspect' });

  const saved = await send({ action: 'saveNotesTags', key: JOB_URL, notes: 'Mine', tags: ['remote'] });
  assert.equal(saved.conflict, true);
  assert.equal(storage.linearJobDeadLetters[0].terminalReason, 'conflict');

  // A later status lookup must not replace the unsynced local text.
  await send({ action: 'inspect' });
  const pending = await send({ action: 'getNotesTags', key: JOB_URL });
  assert.equal(pending.notes, 'Mine');
  assert.deepEqual(pending.conflict.fields, ['notes']);
  assert.equal(pending.conflict.theirs.notes, 'Recruiter called');
  assert.equal(pending.conflict.mine.notes, 'Mine');

  // "Retry failed updates" leaves a conflict for the user to settle.
  const retried = await send({ action: 'retryDeadLetters' });
  assert.equal(retried.restored, 0);
  assert.equal(storage.linearJobDeadLetters.length, 1);

  const resolved = await send({ action: 'resolveConflict', id: pending.conflict.id, choice: 'merge' });
  assert.equal(resolved.ok, true, resolved.error);
  assert.equal(resolved.synced, true);
  assert.equal(resolved.notes, 'Recruiter called\n\nMine');
  assert.deepEqual(calls.at(-1).body, { notes: 'Recruiter called\n\nMine', expectedUpdatedAt: T2 });
  assert.equal(storage.linearJobDeadLetters.length, 0);
  assert.equal((await send({ action: 'getNotesTags', key: JOB_URL })).conflict, undefined);
});

test('by-url sends observedUpdatedAt and reports the fields the server kept (R3)', async (t) => {
  const storage = connected();
  const { fetch, calls } = recorder({
    'POST /applications/status': () => json({ tracked: true, status: 'saved', application: row({ status: 'saved', notes: '' }) }),
    'PUT /applications/by-url': () =>
      json({
        status: 'applied',
        application: row({ notes: 'Written on the web', updatedAt: T2 }),
        conflicts: ['notes'],
      }),
  });
  const { send } = await startBackground(t, { storage, fetch });
  await send({ action: 'inspect' });

  const applied = await send({ action: 'markApplied', job: JOB, notes: 'Typed here', tags: ['remote'] });
  assert.equal(applied.ok, true, applied.error);
  const capture = calls.find((call) => call.path === '/applications/by-url');
  assert.equal(capture.body.observedUpdatedAt, T1);
  assert.deepEqual(applied.conflicts, ['notes']);
  const notes = await send({ action: 'getNotesTags', key: JOB_URL });
  assert.equal(notes.conflict.theirs.notes, 'Written on the web');
});

test('offline edits queue one patch per application and sync together later (R6)', async (t) => {
  const storage = connected({
    linearJobStatusCache: {
      [JOB_URL]: {
        status: 'applied',
        canonicalUrl: JOB_URL,
        fingerprint: 'acme-77',
        applicationId: 'app-77',
        server: { id: 'app-77', updatedAt: T1, status: 'applied', tags: ['remote'], notesHash: 'x' },
        updatedAt: new Date().toISOString(),
      },
    },
  });
  let online = false;
  const { fetch, calls } = recorder({
    'PATCH /applications/app-77': (body) =>
      online ? json({ status: 'applied', application: row({ ...body, updatedAt: T2 }) }) : json({ error: 'Down' }, 503),
  });
  const { send } = await startBackground(t, { storage, fetch });

  const first = await send({ action: 'saveNotesTags', key: JOB_URL, notes: 'Draft', tags: ['remote'] });
  assert.equal(first.queued, true);
  const target = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const reminder = await send({ action: 'setFollowUpReminder', job: JOB, targetDate: target, nextAction: 'Email the recruiter' });
  assert.equal(reminder.queued, true);
  await send({ action: 'saveNotesTags', key: JOB_URL, notes: 'Final', tags: ['remote', 'referral'] });
  assert.equal(storage.linearJobOutbox.length, 1);
  assert.deepEqual(storage.linearJobOutbox[0].payload.patch, {
    notes: 'Final',
    tags: ['remote', 'referral'],
    nextFollowUpAt: target,
    nextAction: 'Email the recruiter',
  });
  assert.equal(storage.linearJobOutbox[0].payload.expectedUpdatedAt, T1);

  online = true;
  const flushed = await send({ action: 'flushOutbox' });
  assert.equal(flushed.delivered, 1);
  assert.deepEqual(calls.at(-1).body, {
    notes: 'Final',
    tags: ['remote', 'referral'],
    nextFollowUpAt: target,
    nextAction: 'Email the recruiter',
    expectedUpdatedAt: T1,
  });
  assert.equal(storage.linearJobOutbox.length, 0);
});

test('offline is not a failed attempt, and going online requeues writes that ran out of time (R8)', async (t) => {
  const storage = connected({
    linearJobOutbox: [
      {
        id: 'offline-op',
        kind: 'application-upsert',
        payload: { clientEventId: 'offline-op', url: JOB_URL, canonicalUrl: JOB_URL, status: 'saved', detection: { fingerprint: 'acme-77' } },
        attempts: 2,
        nextAttemptAt: 0,
        terminal: false,
        paused: false,
      },
    ],
    linearJobDeadLetters: [
      {
        id: 'exhausted-op',
        kind: 'application-upsert',
        payload: {
          clientEventId: 'exhausted-op',
          url: 'https://jobs.example.com/job/2',
          canonicalUrl: 'https://jobs.example.com/job/2',
          status: 'saved',
          detection: { fingerprint: 'job-2' },
        },
        attempts: 30,
        terminal: true,
        terminalReason: 'retry-exhausted',
        terminalStatus: 503,
      },
      {
        id: 'conflict-op',
        kind: 'application-patch',
        payload: { applicationId: 'app-3', canonicalUrl: 'https://jobs.example.com/job/3', patch: { notes: 'x' } },
        terminal: true,
        terminalReason: 'conflict',
        conflict: { fields: ['notes'], application: { id: 'app-3' } },
      },
    ],
  });
  const descriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, 'onLine');
  let onLine = false;
  Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, get: () => onLine });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis.navigator, 'onLine', descriptor);
    else delete globalThis.navigator.onLine;
  });
  const { fetch, calls } = recorder({
    'PUT /applications/by-url': (body) => json({ status: 'saved', application: row({ id: `id-${body.clientEventId}`, status: 'saved' }) }),
  });
  const { send, windowListeners } = await startBackground(t, { storage, fetch });

  const offline = await send({ action: 'flushOutbox' });
  assert.equal(offline.offline, true);
  assert.equal(calls.length, 0);
  assert.equal(storage.linearJobOutbox[0].attempts, 2);
  assert.equal(storage.linearJobLastSync.state, 'attention');

  onLine = true;
  await windowListeners.online();
  for (let i = 0; i < 20 && storage.linearJobOutbox.length; i += 1) await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    calls.map((call) => call.body.clientEventId).sort(),
    ['exhausted-op', 'offline-op'],
  );
  assert.deepEqual(storage.linearJobDeadLetters.map((item) => item.id), ['conflict-op']);
});

test('Retry-After holds the whole queue until it passes (R9)', async (t) => {
  const storage = connected({
    linearJobOutbox: ['a', 'b'].map((id) => ({
      id,
      kind: 'application-upsert',
      payload: { clientEventId: id, url: `${JOB_URL}?${id}`, canonicalUrl: `${JOB_URL}${id}`, status: 'saved', detection: { fingerprint: id } },
      attempts: 0,
      nextAttemptAt: 0,
      terminal: false,
      paused: false,
    })),
  });
  const { fetch, calls } = recorder({
    'PUT /applications/by-url': () => json({ error: 'Slow down.' }, 429, { 'Retry-After': '120' }),
  });
  const { send } = await startBackground(t, { storage, fetch });
  const before = Date.now();
  await send({ action: 'flushOutbox' });
  assert.equal(calls.length, 1);
  assert.ok(storage.linearJobOutbox[0].nextAttemptAt >= before + 120_000);
  assert.equal(storage.linearJobOutbox[0].lastErrorCode, 'rate_limited');
  assert.ok(storage.linearJobLastSync.holdUntil >= before + 120_000);

  // An alarm-driven (non-forced) pass sends nothing while the hold lasts.
  storage.linearJobOutbox[1].nextAttemptAt = 0;
  await send({ action: 'save', job: { ...JOB, url: 'https://boards.greenhouse.io/acme/jobs/78', canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/78', externalId: '78', fingerprint: 'acme-78' } });
  assert.equal(calls.length, 1);
});

test('an oversized capture is trimmed by bytes and retried once smaller on 413 (R5)', async (t) => {
  const storage = connected();
  const cjk = '職務内容と応募資格'.repeat(4_000);
  let puts = 0;
  const { fetch, calls } = recorder({
    'PUT /applications/by-url': () => {
      puts += 1;
      return puts === 1
        ? json({ error: 'Too large.', code: 'payload_too_large' }, 413)
        : json({ status: 'saved', application: row({ status: 'saved' }) });
    },
  });
  const { send } = await startBackground(t, { storage, fetch });
  const result = await send({ action: 'save', job: { ...JOB, description: cjk, snapshotMarkdown: cjk } });
  assert.equal(result.ok, true, result.error);
  const [first, second] = calls.filter((call) => call.path === '/applications/by-url');
  const size = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
  assert.ok(size(first.body) <= 240 * 1024);
  assert.ok(new TextEncoder().encode(first.body.description).length <= 56 * 1024);
  assert.ok(first.body.snapshot);
  assert.equal(second.body.snapshot, undefined);
  assert.ok(size(second.body) <= 60 * 1024);
  assert.equal(second.headers['Idempotency-Key'], first.headers['Idempotency-Key']);
  assert.equal(storage.linearJobOutbox.length, 0);
});

test('failed updates can be listed, deleted, exported and cleared (R14)', async (t) => {
  const dead = (id, reason) => ({
    id,
    kind: 'application-upsert',
    payload: { clientEventId: id, url: `${JOB_URL}/${id}`, canonicalUrl: `${JOB_URL}/${id}`, title: `Role ${id}`, status: 'saved' },
    attempts: 3,
    terminal: true,
    terminalReason: reason,
    terminalStatus: 422,
    lastError: 'Request rejected; review required.',
  });
  const storage = connected({ linearJobDeadLetters: [dead('one', 'permanent-response'), dead('two', 'retry-exhausted')] });
  const { send } = await startBackground(t, { storage, fetch: async () => json({}, 503) });

  const listed = await send({ action: 'getDeadLetters' });
  assert.deepEqual(listed.items.map((item) => [item.id, item.title, item.reason]), [
    ['one', 'Role one', 'permanent-response'],
    ['two', 'Role two', 'retry-exhausted'],
  ]);
  const exported = await send({ action: 'exportDeadLetters' });
  assert.equal(exported.count, 2);
  assert.equal(JSON.parse(exported.json)[0].payload.url, `${JOB_URL}/one`);
  assert.equal((await send({ action: 'deleteDeadLetter', id: 'one' })).remaining, 1);
  assert.equal((await send({ action: 'clearDeadLetters' })).removed, 1);
  assert.deepEqual(storage.linearJobDeadLetters, []);
});

test('Save and Applied refuse once the active tab shows another job (C6)', async (t) => {
  const storage = connected();
  const other = { ...JOB, url: 'https://boards.greenhouse.io/acme/jobs/99', canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/99' };
  const { fetch, calls } = recorder({
    'PUT /applications/by-url': (body) => json({ status: body.status, application: row({ status: body.status }) }),
  });
  const { send } = await startBackground(t, { storage, fetch, tabUrl: 'https://boards.greenhouse.io/acme/jobs/99', executeResult: other });
  for (const action of ['save', 'markApplied']) {
    const refused = await send({ action, job: JOB, verifyActiveTab: true });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, 'stale_job');
  }
  assert.equal(calls.length, 0);
  assert.equal(storage.linearJobOutbox, undefined);
  const saved = await send({ action: 'save', job: other, verifyActiveTab: true });
  assert.equal(saved.ok, true, saved.error);
});

test('the side panel re-scans when the active tab changes URL without a reload (C6)', async (t) => {
  const { tabUpdated, broadcasts } = await startBackground(t, { storage: connected(), fetch: async () => json({}) });
  tabUpdated(5, { url: 'https://www.linkedin.com/jobs/view/2' }, { active: true });
  tabUpdated(5, { title: 'LinkedIn' }, { active: true });
  tabUpdated(6, { url: 'https://example.com/preload' }, { active: false });
  tabUpdated(5, { status: 'complete' }, { active: true });
  assert.deepEqual(
    broadcasts.filter((message) => message.action === 'companion:tabUpdated').map((message) => message.tabId),
    [5, 5],
  );
  broadcasts.length = 0;
  tabUpdated(5, { status: 'loading', url: 'https://example.com/a' }, { active: true, windowId: 3, status: 'loading' });
  tabUpdated(5, { status: 'complete' }, { active: true, windowId: 3, status: 'complete' });
  assert.deepEqual(
    broadcasts.map(({ tabId, windowId, loading }) => [tabId, windowId, loading]),
    [
      [5, 3, true],
      [5, 3, false],
    ],
    'the panel learns which window changed and whether more is coming',
  );
});
