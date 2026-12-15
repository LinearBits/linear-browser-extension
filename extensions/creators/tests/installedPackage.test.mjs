import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import AdmZip from 'adm-zip';
import { DEFAULT_PACKAGED_ZIP } from '../scripts/customize-zip.mjs';

test('the packed customizer can verify and rewrite its own ZIP outside the workspace', async (t) => {
  if (!existsSync(DEFAULT_PACKAGED_ZIP)) return t.skip('Build the Creators ZIP first.');
  const temp = await mkdtemp(join(tmpdir(), 'creators-package-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const [pack] = JSON.parse(execFileSync('npm', [
    'pack', '--ignore-scripts', '--json', '--pack-destination', temp,
  ], { cwd: new URL('../', import.meta.url), encoding: 'utf8' }));
  execFileSync('tar', ['-xzf', join(temp, pack.filename), '-C', temp]);
  await mkdir(join(temp, 'node_modules'));
  const admZip = fileURLToPath(new URL('./', import.meta.resolve('adm-zip/package.json')));
  await symlink(admZip, join(temp, 'node_modules/adm-zip'), 'junction');
  const manifest = JSON.parse(await readFile(join(temp, 'package/package.json'), 'utf8'));
  const entry = join(temp, 'package', manifest.exports['./customize-zip'].import);
  const { customizeCreatorsZip } = await import(pathToFileURL(entry));
  const outputPath = join(temp, 'result.zip');
  await customizeCreatorsZip({ outputPath, publicAppUrl: 'https://studio.example.test' });
  const zip = new AdmZip(outputPath);
  assert.equal(JSON.parse(zip.readAsText('manifest.json')).homepage_url,
    'https://studio.example.test/capture-extension.html');
  assert.ok(zip.readAsText('NOTICE').includes('LinearBits'));
  for (const name of ['recording-tools/LICENSE', 'recording-tools/NOTICE']) {
    assert.deepEqual(zip.readFile(name), await readFile(join(temp, 'package', 'dist', 'notices', name)));
  }
});
