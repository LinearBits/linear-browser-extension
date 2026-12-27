import test from 'node:test';
import assert from 'node:assert/strict';
import { createAiApplySurface } from '../ai-apply-surface.js';

function surface({ state = {}, current = null, status = async () => ({ entitled: true }) } = {}) {
  const log = { alarms: 0, cleared: 0, ticks: 0 };
  const stored = { ...state };
  const controls = createAiApplySurface({
    api: {
      alarms: { create: () => (log.alarms += 1) },
      permissions: { contains: async () => false },
    },
    now: Date.now,
    surface: 'extension',
    clientHeaders: {},
    transport: { fetchStatus: status, publicActive: () => ({}) },
    readState: async () => stored,
    writeState: async (changes) => Object.assign(stored, changes),
    runnerId: async () => 'runner',
    hasPermission: async () => true,
    getSettings: async () => ({ connectionToken: 'ljx', appBase: 'https://linearbits.com/jobs' }),
    getGrantedScopes: async () => null,
    getCurrent: () => current,
    getTickPromise: () => null,
    tick: async () => (log.ticks += 1),
    clearAlarm: async () => (log.cleared += 1),
    bumpToggleGeneration: () => 1,
    getToggleGeneration: () => 1,
  });
  return { ...controls, log, stored };
}

const refused = async () => {
  throw Object.assign(new Error('Connect the extension with a token from Linear Jobs.'), {
    status: 401,
  });
};

test('starting AI Apply reports a refused key instead of looking started', async () => {
  const off = surface({ status: refused });
  await assert.rejects(off.setEnabled(true), /^Error: Reconnect Job Companion/);
  assert.notEqual(off.stored.enabled, true);
  await assert.rejects(surface({ status: refused }).runNow(), /^Error: Reconnect Job Companion/);
  await assert.rejects(
    surface({ status: refused, state: { enabled: true } }).runNow(),
    /^Error: Reconnect Job Companion/,
  );
});

test('an outage does not read as a refused key', async () => {
  const down = async () => {
    throw Object.assign(new Error('Linear Jobs is unavailable.'), { status: 503 });
  };
  assert.equal((await surface({ status: down }).setEnabled(true)).enabled, true);
  const started = await surface({ status: down, state: { enabled: true } }).runNow();
  assert.equal(started.error, 'Linear Jobs is unavailable.');
});

test('turning AI Apply off during a run keeps the alarm that delivers its last report', async () => {
  const current = { runId: 'run-1' };
  const running = surface({ state: { enabled: true, active: { runId: 'run-1' } }, current });
  await running.setEnabled(false);
  assert.equal(current.stopRequested, true);
  assert.deepEqual(running.log, { alarms: 1, cleared: 0, ticks: 0 });

  // Chrome stopped the worker before the run could report: the next start finishes it.
  const restarted = surface({ state: { enabled: false, active: { runId: 'run-1' } } });
  await restarted.resume();
  assert.deepEqual(restarted.log, { alarms: 1, cleared: 0, ticks: 1 });

  const idle = surface({ state: { enabled: true } });
  await idle.setEnabled(false);
  assert.deepEqual(idle.log, { alarms: 0, cleared: 1, ticks: 0 });
});
