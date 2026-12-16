import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../pair-confirm.js', import.meta.url), 'utf8');

function element(id) {
  const listeners = {};
  return {
    id,
    hidden: true,
    disabled: false,
    textContent: '',
    dataset: {},
    focused: false,
    addEventListener(type, listener) {
      (listeners[type] ||= []).push(listener);
    },
    focus() {
      this.focused = true;
    },
    fire(type, event = {}) {
      const full = { isTrusted: true, preventDefault() {}, ...event };
      for (const listener of listeners[type] || []) listener(full);
      return full;
    },
  };
}

async function openWindow(pending, confirmation = { ok: true }) {
  const nodes = Object.fromEntries(
    ['brand', 'title', 'detail', 'status', 'connect', 'cancel', 'close'].map((id) => [id, element(id)]),
  );
  const sent = [];
  const timers = [];
  let now = 1_000_000;
  const context = vm.createContext({
    document: { getElementById: (id) => nodes[id] },
    window: { close() {} },
    setTimeout: (callback, delay) => timers.push({ callback, at: now + delay }),
    Date: { now: () => now, parse: Date.parse },
    Promise,
    chrome: {
      runtime: {
        async sendMessage(message) {
          sent.push(message);
          if (message.action === 'getPendingPairing') return { ok: true, pending };
          return confirmation;
        },
      },
    },
  });
  vm.runInContext(source, context);
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  return {
    nodes,
    answers: () => JSON.parse(JSON.stringify(sent.filter((message) => message.action === 'confirmPairing'))),
    advance(ms) {
      now += ms;
      for (const timer of timers.filter(({ at }) => at <= now)) {
        timers.splice(timers.indexOf(timer), 1);
        timer.callback();
      }
    },
  };
}

const PENDING = { id: 'pair-1', accountEmail: 'sam@example.com', switching: false };

test('the pair window focuses neither button and ignores input for 800 ms (X4)', async () => {
  const view = await openWindow(PENDING);
  assert.equal(view.nodes.title.textContent, 'Connect Job Companion to sam@example.com?');
  assert.equal(view.nodes.connect.hidden, false);
  assert.equal(view.nodes.connect.focused, false, 'Connect is never focused');
  assert.equal(view.nodes.title.focused, true);

  view.nodes.connect.fire('keydown', { key: 'Enter' });
  view.nodes.connect.fire('click', { detail: 1 });
  view.nodes.cancel.fire('click', { detail: 1 });
  view.advance(799);
  assert.equal(view.nodes.connect.disabled, true);
  assert.equal(view.nodes.cancel.disabled, true);
  view.nodes.connect.fire('click', { detail: 1 });
  assert.deepEqual(view.answers(), [], 'stray input in the first 800 ms does nothing');
});

test('after the delay only a pointer click or a fresh Enter on Connect connects (X4)', async () => {
  const view = await openWindow(PENDING);
  view.advance(800);
  assert.equal(view.nodes.connect.disabled, false);
  assert.equal(view.nodes.cancel.disabled, false);
  view.nodes.connect.fire('click', { detail: 0 });
  view.nodes.connect.fire('keydown', { key: ' ' });
  view.nodes.connect.fire('keydown', { key: 'Enter', repeat: true });
  view.nodes.connect.fire('click', { detail: 1, isTrusted: false });
  assert.deepEqual(view.answers(), [], 'keyboard clicks, Space, held Enter and synthetic clicks are ignored');

  view.nodes.connect.fire('keydown', { key: 'Enter' });
  assert.deepEqual(view.answers(), [{ action: 'confirmPairing', id: 'pair-1', accept: true }]);

  const clicked = await openWindow(PENDING);
  clicked.advance(900);
  clicked.nodes.connect.fire('click', { detail: 1 });
  assert.deepEqual(clicked.answers(), [{ action: 'confirmPairing', id: 'pair-1', accept: true }]);
});

test('without the bootstrap sign-in email the window says so instead of naming anyone (X4)', async () => {
  const view = await openWindow({ id: 'pair-2', accountEmail: '', accountName: 'Victim Name', switching: false });
  assert.equal(view.nodes.title.textContent, 'Connect Job Companion to this Linear Jobs account?');
  assert.match(view.nodes.detail.textContent, /This account's email is unavailable/);
  assert.doesNotMatch(view.nodes.title.textContent + view.nodes.detail.textContent, /Victim/);
});

test('switching accounts identifies the previous account and preserves the queue notice', async () => {
  const view = await openWindow({ ...PENDING, switching: true, previousEmail: 'previous@example.com' });
  assert.match(view.nodes.detail.textContent, /previous@example\.com/);
  assert.match(view.nodes.detail.textContent, /queued updates stay saved/);
  view.advance(800);
  view.nodes.cancel.fire('click');
  view.nodes.connect.fire('click', { detail: 1 });
  assert.deepEqual(view.answers(), [{ action: 'confirmPairing', id: 'pair-1', accept: false }]);
});

test('an expired request stops offering account actions even if the window remains open', async () => {
  const view = await openWindow({ ...PENDING, expiresAt: new Date(1_001_000).toISOString() });
  view.advance(1_000);
  assert.match(view.nodes.title.textContent, /expired/);
  assert.equal(view.nodes.connect.hidden, true);
  assert.equal(view.nodes.cancel.hidden, true);
  assert.equal(view.nodes.close.hidden, false);
  view.nodes.connect.fire('keydown', { key: 'Enter' });
  assert.deepEqual(view.answers(), []);
});

test('a failed confirmation shows the error and a way out without resending the consumed request', async () => {
  const view = await openWindow(PENDING, { ok: false, error: 'Unable to save the connection.' });
  view.advance(800);
  view.nodes.connect.fire('click', { detail: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(view.nodes.status.textContent, 'Unable to save the connection.');
  assert.match(view.nodes.detail.textContent, /Start pairing again/);
  assert.equal(view.nodes.connect.hidden, true);
  assert.equal(view.nodes.cancel.hidden, true);
  assert.equal(view.nodes.close.hidden, false);
  view.nodes.close.fire('click');
  assert.equal(view.answers().length, 1);
});
