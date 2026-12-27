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
globalThis.document = { getElementById: (id) => nodes[id] };
globalThis.chrome = {
  storage: {
    local: { get: async () => ({}), remove: async (key) => void removed.push(key) },
    onChanged: { addListener() {} },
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
