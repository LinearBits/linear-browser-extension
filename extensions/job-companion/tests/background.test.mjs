import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { setupReliabilityHarness } from './backgroundTestHarness.mjs';
import { runReliabilityQueueTests } from './backgroundReliabilityQueue.mjs';
import { runReliabilityRecoveryTests } from './backgroundReliabilityRecovery.mjs';
import { runReliabilityAccountTests } from './backgroundReliabilityAccount.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('chrome manifest exposes the action keyboard command', async () => {
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.commands._execute_action, {
    suggested_key: { default: 'Alt+Shift+J' },
    description: 'Open Job Companion',
  });
});

test('background queues offline actions, persists tokens cleanly, and stays within bounds', async (t) => {
  const harness = await setupReliabilityHarness(t);
  const { job, operation, clone } = await runReliabilityQueueTests(harness);
  await runReliabilityRecoveryTests(harness, { job, operation, clone });
  await runReliabilityAccountTests(harness, { operation, clone });
});
