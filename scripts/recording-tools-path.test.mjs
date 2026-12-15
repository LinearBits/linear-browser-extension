import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { recordingToolsViteAliases, resolveRecordingToolsDir } from './recording-tools-path.mjs';

function makeRecordingToolsFixture(baseDir) {
  const dir = join(baseDir, 'packages/recording-tools');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src/index.ts'), 'export {};\n');
  writeFileSync(join(dir, 'src/useRecordingToolsRemote.ts'), 'export {};\n');
  writeFileSync(join(dir, 'src/recordingTools.css'), '');
  return dir;
}

test('resolveRecordingToolsDir honors explicit overrides and returns exact regex aliases', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'recording-tools-path-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pkgDir = makeRecordingToolsFixture(root);

  assert.equal(resolveRecordingToolsDir({ LINEAR_BITS_ROOT: root }), pkgDir);
  assert.equal(resolveRecordingToolsDir({ LINEARBITS_RECORDING_TOOLS_DIR: pkgDir }), pkgDir);

  const aliases = recordingToolsViteAliases({ LINEAR_BITS_ROOT: root });
  assert.equal(aliases.length, 4);
  assert.ok(aliases[3].find.test('@linearbits/recording-tools/browser-media'));
  assert.ok(aliases[3].replacement.endsWith('/vendor/browser-media.js'));
  writeFileSync(join(pkgDir,'src/browserMedia.ts'), 'export {};\n');
  assert.equal(recordingToolsViteAliases({LINEAR_BITS_ROOT:root})[3].replacement,join(pkgDir,'src/browserMedia.ts'));
  assert.ok(aliases[0].find instanceof RegExp);
  assert.ok(aliases[0].find.test('@linearbits/recording-tools/recordingTools.css?inline'));
  assert.ok(aliases[1].find.test('@linearbits/recording-tools/remote'));
  assert.ok(aliases[2].find.test('@linearbits/recording-tools'));
  assert.equal(aliases[2].find.test('@linearbits/recording-tools/recordingTools.css?inline'), false);
});
