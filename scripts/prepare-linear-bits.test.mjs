import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareSource } from './prepare-linear-bits.mjs';

test('standalone installs reject altered archives and cached recording tools', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'recording-source-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'fixture');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src/index.ts'), 'export const version = 1;\n');
  writeFileSync(join(repo, 'LICENSE'), 'fixture\n');
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  git('init', '--quiet');
  git('add', '--', 'src/index.ts', 'LICENSE');
  const tree = git('write-tree');
  const archive = execFileSync('git', ['archive', '--format=tar.gz', tree], { cwd: repo });
  const file = join(root, 'fixture.tar.gz');
  const environment = { LINEARBITS_SOURCE_ARCHIVE: file };
  const source = {
    name: 'fixture', path: '.sources/fixture', siblingPath: 'missing',
    required: ['src/index.ts', 'LICENSE'], sparse: ['src', 'LICENSE'],
    objects: { src: git('rev-parse', tree + ':src'), LICENSE: git('rev-parse', tree + ':LICENSE') },
    archive: { sha256: createHash('sha256').update(archive).digest('hex') },
  };
  const prepare = () => prepareSource(source, root, environment);
  writeFileSync(file, 'corrupt');
  await assert.rejects(prepare(), /SHA-256 mismatch/);
  assert.equal(existsSync(join(root, source.path)), false);
  writeFileSync(file, archive);
  await prepare();
  await prepare();
  writeFileSync(join(root, source.path, 'src/index.ts'), 'changed');
  await assert.rejects(prepare(), /Source mismatch for src/);
});
