import assert from 'node:assert/strict';
import test from 'node:test';

const nodes = Object.fromEntries(
  ['history-summary', 'history-export', 'history-clear'].map((id) => {
    const node = new EventTarget();
    node.textContent = '';
    return [id, node];
  }),
);
const removed = [];
let onChanged;
let removeFails = false;
globalThis.document = { getElementById: (id) => nodes[id] };
globalThis.chrome = {
  storage: {
    local: {
      get: async () => ({}),
      remove: async (key) => {
        if (removeFails) throw new Error('no');
        removed.push(key);
        onChanged({ [key]: { oldValue: [] } }, 'local');
      },
    },
    onChanged: { addListener: (listener) => (onChanged = listener) },
  },
};
await import('../public/options-history.js');

const press = async (detail) => {
  nodes['history-clear'].dispatchEvent(Object.assign(new Event('click'), { detail }));
  await new Promise(setImmediate);
};

test('a double-click on Delete all sessions only asks; a separate second click deletes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await press(1);
  assert.equal(nodes['history-clear'].textContent, 'Delete them for good?');
  await press(2);
  assert.deepEqual(removed, []);
  assert.equal(nodes['history-clear'].textContent, 'Delete them for good?');
  await press(1);
  assert.equal(removed.length, 1);
  assert.equal(nodes['history-summary'].textContent, 'All saved sessions were deleted.');
});

test('a failed delete says so', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  removeFails = true;
  await press(1);
  await press(1);
  removeFails = false;
  assert.match(nodes['history-summary'].textContent, /Could not delete/);
});
