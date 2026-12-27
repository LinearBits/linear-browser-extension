import test from 'node:test';
import assert from 'node:assert/strict';
import {
  JOB_URL,
  application,
  server,
  settings,
  settle,
  startBackground,
} from './backgroundExtensionHarness.mjs';

const DAY = 86_400_000;
const day = (offset) => new Date(Date.now() + offset * DAY).toISOString();
const JOB = {
  url: JOB_URL,
  canonicalUrl: JOB_URL,
  fingerprint: 'acme-1',
  title: 'Engineer',
  company: 'Acme',
  ats: 'greenhouse',
  externalId: '1',
};
const EMPLOYER_URL = 'https://careers.acme.test/apply/1';
const cached = (server = {}) => ({
  [JOB_URL]: {
    status: 'applied',
    canonicalUrl: JOB_URL,
    fingerprint: 'acme-1',
    applicationId: 'app-1',
    server: { id: 'app-1', updatedAt: '2026-12-15T00:00:00.000Z', ...server },
    updatedAt: new Date().toISOString(),
  },
});
const reminder = (extra = {}) => ({
  'acme-1': {
    fingerprint: 'acme-1',
    title: 'Engineer',
    company: 'Acme',
    canonicalUrl: JOB_URL,
    targetDate: day(-0.01),
    ...extra,
  },
});
const browserOnly = {
  fingerprint: 'other',
  title: 'Nurse',
  company: 'Clinic',
  canonicalUrl: 'https://clinic.test/jobs/9',
  targetDate: day(-0.01),
};

async function background(t, routes, reminders, extra = {}) {
  const storage = {
    linearJobSettings: settings(),
    linearJobStatusCache: cached(),
    linearJobReminders: reminders,
    ...extra,
  };
  const { fetch, calls } = server(routes);
  const started = await startBackground(t, {
    storage,
    fetch,
    tabs: [
      { id: 7, url: 'https://linearbits.com/jobs/follow-ups' },
      { id: 9, url: JOB_URL, active: true },
    ],
    executeScript: async () => [
      { result: { ...JOB, detection: { method: 'json-ld', confidence: 1 } } },
    ],
  });
  const alarms = new Map([['linear-job-reminder-acme-1', { when: 1 }]]);
  globalThis.chrome.alarms.create = (name, info) => alarms.set(name, info);
  globalThis.chrome.alarms.clear = async (name) => alarms.delete(name);
  return {
    ...started,
    storage,
    calls,
    alarms,
    alarm: () => alarms.get('linear-job-reminder-acme-1'),
  };
}

const queueItem = { targetType: 'application', applicationId: 'app-1', applyUrl: EMPLOYER_URL };
const act = (followUpAction, extra = {}) => ({
  action: 'actFollowUp',
  followUpAction,
  targetType: 'application',
  applicationId: 'app-1',
  ...extra,
});

test('a new reminder is linked to its application and listed once', async (t) => {
  const { send, storage } = await background(
    t,
    {
      'PATCH /applications/app-1': (body) => [
        200,
        { application: application('app-1', { notes: '', ...body }) },
      ],
      'GET /follow-ups': () => [200, { items: [queueItem] }],
    },
    {},
  );
  const target = day(0.2);
  const set = await send({ action: 'setFollowUpReminder', job: JOB, targetDate: target });
  assert.equal(set.synced, true, set.error);
  assert.equal(storage.linearJobReminders['acme-1'].applicationId, 'app-1');
  assert.equal(storage.linearJobReminders['acme-1'].targetDate, target);
  const { items } = await send({ action: 'getFollowUpQueue' });
  assert.deepEqual(
    items.map((item) => item.targetType),
    ['application'],
  );
});

for (const [name, extra] of [
  ['linked', { applicationId: 'app-1' }],
  ['saved by an earlier version', {}],
]) {
  test(`finishing a follow-up ends the browser reminder ${name}, without a second write`, async (t) => {
    let done = false;
    const { send, storage, calls, alarm, sent } = await background(
      t,
      {
        'POST /follow-ups/act': () => {
          done = true;
          return [200, { ok: true, nextFollowUpAt: null }];
        },
        'GET /follow-ups': () => [200, { items: done ? [] : [queueItem] }],
      },
      { ...reminder(extra), other: browserOnly },
    );
    const before = await send({ action: 'getFollowUpQueue' });
    assert.deepEqual(
      before.items.map((item) => item.jobTitle || item.applicationId),
      ['app-1', 'Nurse'],
    );
    assert.equal((await send(act('done'))).ok, true);
    assert.deepEqual(Object.keys(storage.linearJobReminders), ['other']);
    assert.equal(alarm(), undefined);
    const after = await send({ action: 'getFollowUpQueue' });
    assert.deepEqual(
      after.items.map((item) => item.jobTitle),
      ['Nurse'],
    );
    assert.equal(
      calls.some((call) => call.method === 'PATCH'),
      false,
    );
    await settle(() => sent.length > 0);
    assert.deepEqual(
      sent.map(({ tabId, message }) => [tabId, message.type, message.data]),
      [[7, 'applicationsChanged', { ids: ['app-1'] }]],
    );
  });
}

test('snoozing moves the browser reminder and its alarm to the new day', async (t) => {
  const until = day(3);
  const { send, storage, alarm } = await background(
    t,
    { 'POST /follow-ups/act': () => [200, { ok: true, snoozedUntil: until }] },
    reminder({ applicationId: 'app-1' }),
  );
  assert.equal((await send(act('snooze', { snoozeDays: 3 }))).ok, true);
  assert.equal(storage.linearJobReminders['acme-1'].targetDate, until);
  assert.deepEqual(alarm(), { when: Date.parse(until) });
});

test('a draft or a contact’s follow-up leaves the application’s reminder alone', async (t) => {
  const reminders = reminder({ applicationId: 'app-1' });
  const { send, storage } = await background(
    t,
    { 'POST /follow-ups/act': () => [200, { ok: true }] },
    structuredClone(reminders),
  );
  await send(act('polish_ai'));
  await send(act('done', { targetType: 'contact', contactId: 'person-1' }));
  assert.deepEqual(storage.linearJobReminders, reminders);
});

async function lookups(t, reminders, extra = {}) {
  let onServer = {};
  const running = await background(
    t,
    {
      'POST /applications/status': () => [
        200,
        {
          status: 'applied',
          application: application('app-1', { status: 'applied', notes: '', ...onServer }),
        },
      ],
      'GET /follow-ups': () => [200, { items: [] }],
    },
    reminders,
    extra,
  );
  return {
    ...running,
    async look(fields) {
      onServer = fields;
      const inspected = await running.send({ action: 'inspect' });
      assert.equal(inspected.ok, true, inspected.error);
      return running.storage.linearJobReminders['acme-1'];
    },
  };
}

test('a follow-up moved, snoozed or finished in Linear Jobs takes the browser reminder with it', async (t) => {
  const { look, alarm } = await lookups(t, reminder());
  const [moved, snoozed] = [day(5), day(9)];
  const adopted = await look({ nextFollowUpAt: moved });
  assert.equal(adopted.applicationId, 'app-1');
  assert.equal(adopted.targetDate, moved);
  assert.deepEqual(alarm(), { when: Date.parse(moved) });
  assert.equal((await look({ nextFollowUpAt: moved, snoozedUntil: snoozed })).targetDate, snoozed);
  // An answer older than what this browser has seen says nothing about today.
  await look({ nextFollowUpAt: moved, updatedAt: '2026-12-16T00:00:00.000Z' });
  assert.ok(await look({ updatedAt: '2026-12-14T00:00:00.000Z' }));
  assert.equal(await look({ updatedAt: '2026-12-17T00:00:00.000Z' }), undefined);
  assert.equal(alarm(), undefined);
});

test('a reminder set before its job was tracked survives until Linear Jobs has a date', async (t) => {
  const { look } = await lookups(t, reminder());
  assert.ok(await look({}));
});

test('a date this browser has not sent yet is kept', async (t) => {
  const waiting = {
    id: 'op-1',
    kind: 'application-patch',
    payload: { applicationId: 'app-1', canonicalUrl: JOB_URL, patch: { nextFollowUpAt: day(2) } },
    terminal: true,
    terminalReason: 'rejected',
    createdAt: new Date().toISOString(),
  };
  const { look, send } = await lookups(t, reminder({ applicationId: 'app-1' }), {
    linearJobDeadLetters: [waiting],
  });
  assert.ok(await look({}));
  const { items, offline } = await send({ action: 'getFollowUpQueue' });
  assert.equal(offline, undefined);
  assert.deepEqual(
    items.map((item) => item.applicationId),
    ['app-1'],
  );
});

test('a reminder whose alarm was lost is shown once, and an old one is not shown again', async (t) => {
  const shown = [];
  const wake = async (reminders) => {
    const started = await background(t, {}, reminders);
    globalThis.chrome.notifications = { create: (name) => shown.push(name) };
    started.alarms.clear();
    globalThis.chrome.alarms.get = async (name) => started.alarms.get(name);
    await started.listeners.startup();
    await new Promise((resolve) => setTimeout(resolve, 20));
    return started;
  };
  const due = await wake(reminder({ ring: true }));
  const name = 'linear-job-reminder-acme-1';
  assert.ok(due.alarms.get(name).when > Date.now());
  await due.listeners.alarm({ name });
  await settle(() => shown.length > 0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(shown, [name]);
  assert.equal(due.alarms.has(name), false);
  assert.equal('ring' in due.storage.linearJobReminders['acme-1'], false);

  const old = await wake(reminder());
  assert.equal(old.alarms.has(name), false);
  const ahead = await wake(reminder({ targetDate: day(2) }));
  assert.equal(ahead.storage.linearJobReminders['acme-1'].ring, true);
  assert.ok(ahead.alarms.has(name));
});
