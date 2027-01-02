import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const creators = 'extensions/creators/src/styles/tokens.css';
const source = [resolve(root, '../linear-bits'), join(root, '.sources/linear-bits')]
  .map((repo) => join(repo, 'packages/design/src/components/tokens.css'))
  .find(existsSync);

test('the color tokens match the design package', { skip: !source && 'no linear-bits source' }, () => {
  assert.equal(readFileSync(join(root, creators), 'utf8'), readFileSync(source, 'utf8'));
});

test('every theme utility has a local color role in the Creators extension', () => {
  const read = (name) => readFileSync(join(root, 'extensions/creators/src/styles', name), 'utf8');
  const definitions = read('host-tokens.css') + read('tokens.css');
  const declarations = read('tailwind-theme.css').match(/--(?:text-)?color-[\w-]+:[^;]+;/g);
  assert.ok(declarations?.length > 30);
  for (const declaration of declarations) {
    for (const [, token] of declaration.matchAll(/var\((--[\w-]+)\)/g)) {
      assert.ok(definitions.includes(token + ':'), declaration);
    }
  }
});
