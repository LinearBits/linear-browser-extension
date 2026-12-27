import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../linearbits-bridge.js', import.meta.url), 'utf8');
const channel = 'linear-job-companion';

function installation(id, reply = async () => ({ ok: true })) {
  const calls = [];
  const replies = [];
  let listener;
  const window = {
    location: { origin: 'http://localhost:4321' },
    addEventListener(_type, fn) { listener = fn; },
    removeEventListener() {}, dispatchEvent() {},
    postMessage(message) { replies.push(message); },
  };
  vm.runInNewContext(source, {
    window, document: { documentElement: { dataset: {} } },
    CustomEvent: class {},
    chrome: { runtime: { id, getManifest: () => ({ version: '0.8.3' }),
      sendMessage: (message) => { calls.push(message); return reply(message); },
    } },
  });
  return { calls, replies, send(message) {
    listener({ source: window, origin: window.location.origin,
      data: { source: 'linearbits-web', requestId: 'r1', ...message } });
  } };
}

test('discovery identifies each installation and addressed commands reach only their owner', async () => {
  const first = installation('first');
  const second = installation('second');
  for (const ext of [first, second]) ext.send({ channel, type: 'ping' });
  await new Promise(setImmediate);
  assert.equal(first.replies[0].bridgeId, 'first');
  assert.equal(first.replies[0].data.bridgeId, 'first');
  assert.equal(second.replies[0].bridgeId, 'second');
  for (const ext of [first, second]) ext.send({ channel: `${channel}:second`, type: 'runAiApplyNow' });
  await new Promise(setImmediate);
  assert.equal(first.calls.length, 1);
  assert.equal(second.calls.length, 2);
  assert.equal(second.calls[1].action, 'bridge:runAiApplyNow');
});

test('a page still gets an answer after the extension was updated underneath it', async () => {
  const stale = installation('stale', () => {
    throw new Error('Extension context invalidated.');
  });
  stale.send({ channel, type: 'ping' });
  await new Promise(setImmediate);
  assert.equal(stale.replies[0].ok, false);
  assert.match(stale.replies[0].error, /was updated\. Reload this page/);
});
