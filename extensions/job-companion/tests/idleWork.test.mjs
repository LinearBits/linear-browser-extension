import test from 'node:test';
import assert from 'node:assert/strict';
import { registerBackgroundLifecycle } from '../background-lifecycle.js';

function lifecycle(storage = {}) {
  const alarms = new Map();
  const listeners = {};
  const on = (name) => ({ addListener: (fn) => (listeners[name] = fn) });
  const work = { rotations: 0, flushes: 0 };
  let created = 0;
  const noop = async () => {};
  registerBackgroundLifecycle({
    extensionApi: {
      runtime: { onInstalled: on('installed'), onStartup: on('startup'), getManifest: () => ({ version: '1' }) },
      alarms: {
        create: (name, info) => {
          created += 1;
          alarms.set(name, info);
        },
        clear: async (name) => alarms.delete(name),
        onAlarm: on('alarm'),
      },
      tabs: { onRemoved: on('removed') },
      storage: {
        local: { get: async (key) => ({ [key]: storage[key] }), set: async () => {} },
        onChanged: on('changed'),
      },
    },
    RETRY_ALARM: 'retry',
    ROTATION_ALARM: 'rotation',
    AI_APPLY_ALARM: 'ai',
    TELEMETRY_ALARM: 'telemetry',
    OUTBOX_KEY: 'outbox',
    REMINDERS_KEY: 'reminders',
    REMINDER_ALARM_PREFIX: 'reminder-',
    PENDING_KEY: 'pending',
    cleanupStaleState: noop,
    migratePlaintextToken: noop,
    connectionLifecycle: { maybeRotate: async () => (work.rotations += 1) },
    flushOutbox: async () => (work.flushes += 1),
    retryDeadLetters: noop,
    setupContextMenus() {},
    registerSurfaceListeners() {},
    aiApplyRunner: { resume: noop },
    telemetry: { resume: noop },
    liveSync: { connectOpenPages: noop },
    pairing: {},
    capture: {},
    sites: { remind: noop },
    withPendingSubmissionLock: (task) => task(),
  });
  const write = (items) => {
    storage.outbox = items;
    listeners.changed({ outbox: { newValue: items } }, 'local');
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  return { alarms, listeners, work, write, settle, created: () => created };
}

test('an empty queue wakes the worker hourly; a waiting change brings back the 5-minute retry', async () => {
  // An install from before kept the 5-minute alarm on at all times.
  const worker = lifecycle();
  worker.alarms.set('retry', { periodInMinutes: 5 });
  worker.listeners.installed({ reason: 'update', previousVersion: '0' });
  await worker.settle();
  assert.equal(worker.alarms.has('retry'), false);
  assert.deepEqual(worker.alarms.get('linear-job-maintenance'), { periodInMinutes: 60 });
  assert.equal(worker.work.rotations, 1);

  worker.listeners.alarm({ name: 'linear-job-maintenance' });
  await worker.settle();
  assert.equal(worker.work.rotations, 2, 'the token is still checked for rotation');
  assert.equal(worker.work.flushes, 2);

  worker.write([{ id: '1' }]);
  assert.deepEqual(worker.alarms.get('retry'), { periodInMinutes: 5 });
  const created = worker.created();
  worker.write([{ id: '1' }, { id: '2' }]);
  assert.equal(worker.created(), created, 'later writes do not restart its clock');
  worker.write([]);
  assert.equal(worker.alarms.has('retry'), false);
});

test('changes left from the last session are retried after a restart', async () => {
  const worker = lifecycle({ outbox: [{ id: '1' }] });
  worker.listeners.startup();
  await worker.settle();
  assert.deepEqual(worker.alarms.get('retry'), { periodInMinutes: 5 });
  worker.listeners.alarm({ name: 'retry' });
  await worker.settle();
  assert.equal(worker.work.flushes, 2);
});
