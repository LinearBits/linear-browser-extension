import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';

const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const html = read('popup.html');
const styles = (name) =>
  read(name).replace(/@import '\.\/([^']+)';/g, (_, imported) => styles(imported));
const css = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)]
  .map(([, name]) => styles(name))
  .join('\n');

/** The style sheet as one theme sees it: each light-dark(a, b) becomes a or b. */
function themed(text, dark) {
  const at = text.lastIndexOf('light-dark(');
  if (at < 0) return text;
  const parts = [''];
  let depth = 1;
  let end = at + 'light-dark('.length;
  for (; depth; end += 1) {
    const char = text[end];
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 1) parts.push('');
    else if (depth) parts[parts.length - 1] += char;
  }
  return themed(text.slice(0, at) + parts[dark ? 1 : 0].trim() + text.slice(end), dark);
}

function mount(t, dark = false) {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const { document } = window;
  document.write(html.replace(/<script[\s\S]*?<\/script>|<link[^>]*>/g, ''));
  const style = document.createElement('style');
  style.textContent = themed(css, dark);
  document.head.append(style);
  const add = (parent, tag, className, attributes = {}) => {
    const node = document.createElement(tag);
    node.className = className;
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    parent.append(node);
    return node;
  };
  return { document, add, look: (node) => window.getComputedStyle(node) };
}

function contrast(...colors) {
  const [light, dark] = colors
    .map((hex) =>
      [1, 3, 5]
        .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0),
    )
    .sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

test('a checkbox keeps its own size wherever it is', (t) => {
  const { document, add, look } = mount(t);
  const use = add(document.getElementById('finishFormList'), 'label', 'inline-check');
  for (const box of [
    document.getElementById('portalUseSharedCheck'),
    add(use, 'input', '', { type: 'checkbox' }),
    add(document.body, 'input', '', { type: 'checkbox' }),
  ]) {
    assert.equal(look(box).width, '15px');
    assert.equal(look(box).height, '15px');
  }
  assert.equal(look(document.getElementById('portalSaveUrlInput')).width, '100%');
});

for (const theme of ['light', 'dark']) {
  test(`the toast button, the linked posting and the failed count can be read in ${theme}`, (t) => {
    const { document, add, look } = mount(t, theme === 'dark');
    const list = add(document.body, 'ul', 'catalog-list');
    for (const button of [
      add(document.body, 'button', 'toast-action'),
      add(list, 'button', 'btn', { 'aria-pressed': 'true' }),
    ]) {
      const { color, backgroundColor } = look(button);
      assert.ok(
        contrast(color, backgroundColor) >= 4.5,
        `${button.className}: ${color} on ${backgroundColor}`,
      );
    }
    const chip = look(add(document.body, 'button', 'chip chip-danger'));
    assert.match(chip.color, /^#/);
    assert.match(chip.backgroundColor, /^rgba/);
  });
}

test('the on-page message stays above the AI Apply card, which hides the pill it sat on', () => {
  const overlay = read('job-overlay-ui.js');
  const rule = (selector) =>
    [...overlay.matchAll(new RegExp(`\\${selector} \\{([^}]*)\\}`, 'g'))]
      .map(([, body]) => body)
      .join('');
  assert.match(rule('.lj-hud'), /anchor-name: --lj-hud;/);
  assert.match(rule('.lj-toast'), /anchor\(--lj-pill top, anchor\(--lj-hud top, 8px\)\)/);
});
