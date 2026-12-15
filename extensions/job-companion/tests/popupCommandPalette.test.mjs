import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { popupRuntime, popupScriptUrl } from './popupHarness.mjs';

test('command palette keeps the keyboard selection visible without rebuilding rows', async () => {
  const { context, nodes } = popupRuntime(await readFile(popupScriptUrl, 'utf8'));
  const input = nodes.get('commandPaletteInput');
  const list = nodes.get('commandPaletteList');
  vm.runInContext('renderCommandPalette()', context);
  assert.equal(input.getAttribute('role'), 'combobox');
  assert.equal(input.getAttribute('aria-controls'), list.id);
  const first = list.children[0].children[0];
  const second = list.children[1].children[0];
  let scrolled;
  second.scrollIntoView = ({ block }) => {
    scrolled = block;
  };
  assert.equal(input.getAttribute('aria-activedescendant'), first.id);
  input.dispatch('keydown', { key: 'ArrowDown', preventDefault() {} });
  assert.equal(input.getAttribute('aria-activedescendant'), second.id);
  assert.equal(list.children[0].children[0], first);
  assert.equal(first.getAttribute('aria-selected'), 'false');
  assert.equal(second.getAttribute('aria-selected'), 'true');
  assert.equal(scrolled, 'nearest');
  input.dispatch('keydown', {
    key: 'Enter',
    isComposing: true,
    preventDefault() {
      assert.fail('composition is not a command');
    },
  });
  input.value = 'zz-no-such-command';
  input.dispatch('input');
  assert.equal(list.children[0].getAttribute('aria-disabled'), 'true');
  assert.equal(input.getAttribute('aria-activedescendant'), list.children[0].id);
  assert.match(list.children[0].textContent, /No matching actions/);
  input.dispatch('keydown', { key: 'ArrowDown', preventDefault() {} });
  input.value = '';
  input.dispatch('input');
  assert.equal(input.getAttribute('aria-activedescendant'), first.id);
});
