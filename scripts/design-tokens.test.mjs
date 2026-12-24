import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const copies = ['extensions/creators/src/styles/tokens.css', 'extensions/job-companion/tokens.css'];
const source = [resolve(root, '../linear-bits'), join(root, '.sources/linear-bits')]
  .map((repo) => join(repo, 'packages/design/src/components/tokens.css'))
  .find(existsSync);

test('both extensions carry the same color tokens', () => {
  const [first, second] = copies.map((path) => readFileSync(join(root, path), 'utf8'));
  assert.equal(first, second);
});

test('the color tokens match the design package', { skip: !source && 'no linear-bits source' }, () => {
  assert.equal(readFileSync(join(root, copies[0]), 'utf8'), readFileSync(source, 'utf8'));
});
