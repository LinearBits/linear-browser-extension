import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import AdmZip from 'adm-zip';
import { extensionNotices } from '../../../scripts/extension-notices.mjs';
import { readCreatorsNotice, recordingToolsNotices } from '../scripts/extension-notices.mjs';
import { customizeCreatorsZip, DEFAULT_PACKAGED_ZIP } from '../scripts/customize-zip.mjs';

test('customizeCreatorsZip patches trusted origins and homepage URL inside the prebuilt zip', async (t) => {
  if (!existsSync(DEFAULT_PACKAGED_ZIP)) {
    t.skip('Run npm run build first to produce dist/linearbits-capture-extension.zip');
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), 'creators-customize-zip-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const outputPath = join(dir, 'custom.zip');

  const result = await customizeCreatorsZip({
    outputPath,
    trustedOrigins: 'https://studio.example.test, http://127.0.0.1:4410',
    publicAppUrl: 'https://learn.example.test',
  });

  assert.deepEqual(result.trustedOrigins, [
    'https://studio.example.test',
    'http://127.0.0.1:4410',
  ]);
  assert.equal(result.homepageUrl, 'https://learn.example.test/capture-extension.html');

  const zip = new AdmZip(await readFile(outputPath));
  const manifest = JSON.parse(zip.readAsText('manifest.json'));
  assert.equal(manifest.homepage_url, 'https://learn.example.test/capture-extension.html');
  assert.match(
    zip.readAsText('capture-origins.js'),
    /Object\.freeze\(\["https:\/\/studio\.example\.test","http:\/\/127\.0\.0\.1:4410"\]\)/,
  );
  assert.match(zip.readAsText('capture-origins.js'), /__captureTrustLoopback = false;/);
  assert.equal(zip.getEntry('extension-creators.css'), null);
});

test('F075: default packaged zip disables loopback trust and excludes learn-dev.linearbits.com', async (t) => {
  if (!existsSync(DEFAULT_PACKAGED_ZIP)) {
    t.skip('Run npm run build first to produce dist/linearbits-capture-extension.zip');
    return;
  }
  const zip = new AdmZip(await readFile(DEFAULT_PACKAGED_ZIP));
  const originsJs = zip.readAsText('capture-origins.js');
  assert.match(originsJs, /__captureTrustLoopback = false;/);
  assert.match(originsJs, /https:\/\/linearbits\.com/);
  assert.match(originsJs, /https:\/\/www\.linearbits\.com/);
  assert.doesNotMatch(originsJs, /learn-dev\.linearbits\.com/);
});

test('customizing an incomplete or outdated package never replaces the current download', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'creator-notices-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sourceZip = join(dir, 'source.zip');
  const outputPath = join(dir, 'download.zip');
  await writeFile(outputPath, 'current');
  const zip = new AdmZip();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify({ homepage_url: 'https://linearbits.com/' })));
  const options = { sourceZip, outputPath, publicAppUrl: 'https://example.test' };
  await writeFile(sourceZip, zip.toBuffer());
  await assert.rejects(customizeCreatorsZip(options), /capture-origins.js/);
  zip.addFile('capture-origins.js', Buffer.from('original'));
  await writeFile(sourceZip, zip.toBuffer());
  await assert.rejects(customizeCreatorsZip(options), /LICENSE/);
  for (const name of extensionNotices) {
    zip.addFile(name, await readFile(new URL(`../../../${name}`, import.meta.url)));
  }
  zip.updateFile('NOTICE', Buffer.from('previous release'));
  await writeFile(sourceZip, zip.toBuffer());
  await assert.rejects(customizeCreatorsZip(options), /Outdated NOTICE/);
  assert.equal(await readFile(outputPath, 'utf8'), 'current');
  await assert.rejects(customizeCreatorsZip({ ...options, outputPath: sourceZip }), /separate destination/);
  zip.updateFile('NOTICE', await readFile(new URL('../../../NOTICE', import.meta.url)));
  await writeFile(sourceZip, zip.toBuffer());
  await assert.rejects(customizeCreatorsZip(options), /Missing or empty recording-tools\/LICENSE/);
  for (const name of recordingToolsNotices) zip.addFile(name, await readCreatorsNotice(name));
  await writeFile(sourceZip, zip.toBuffer());
  await customizeCreatorsZip(options);
  const result = new AdmZip(await readFile(outputPath));
  for (const name of [...extensionNotices, ...recordingToolsNotices]) {
    assert.deepEqual(result.readFile(name), zip.readFile(name));
  }
});
