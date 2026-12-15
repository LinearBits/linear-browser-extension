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

async function openWindow(pending) {
  const nodes = Object.fromEntries(['title', 'detail', 'status', 'connect', 'cancel'].map((id) => [id, element(id)]));
  const sent = [];
  let now = 1_000_000;
  const context = vm.createContext({
    document: { getElementById: (id) => nodes[id] },
    window: { close() {} },
    setTimeout: () => 0,
    Date: { now: () => now },
    Promise,
    chrome: {
      runtime: {
        async sendMessage(message) {
          sent.push(message);
          if (message.action === 'getPendingPairing') return { ok: true, pending };
          return { ok: true };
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
  view.nodes.connect.fire('click', { detail: 1 });
  assert.deepEqual(view.answers(), [], 'stray input in the first 800 ms does nothing');
});

test('after the delay only a pointer click or a fresh Enter on Connect connects (X4)', async () => {
  const view = await openWindow(PENDING);
  view.advance(800);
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
