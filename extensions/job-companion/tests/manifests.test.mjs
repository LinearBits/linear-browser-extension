import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { packageTarget } from '../scripts/package-target.mjs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import './tokenVaultHarness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

test('chrome manifest is MV3, scopes install-time host access to LinearBits, and keeps job-site access optional', async () => {
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, packageJson.version);
  assert.ok(manifest.description.length <= 132, 'Chrome Web Store limits the manifest description to 132 characters');
  assert.ok(manifest.permissions.includes('activeTab'));
  assert.ok(manifest.permissions.includes('scripting'));
  assert.ok(manifest.permissions.includes('sidePanel'));
  assert.ok(manifest.permissions.includes('contextMenus'));
  assert.ok(manifest.permissions.includes('notifications'));
  assert.ok(manifest.permissions.includes('tabs'));
  assert.ok(manifest.permissions.includes('favicon'));
  assert.equal(manifest.omnibox?.keyword, 'lj');
  assert.equal(manifest.side_panel?.default_path, 'popup.html');
  assert.deepEqual(manifest.host_permissions, [
    'https://linearbits.com/*',
    'https://www.linearbits.com/*',
    'https://learn-dev.linearbits.com/*',
    'http://localhost/*',
    'http://127.0.0.1/*',
  ]);
  assert.ok(!manifest.host_permissions.includes('https://*/*'));
  assert.ok(!manifest.host_permissions.includes('http://*/*'));
  // <all_urls> only for opt-in AI Apply proof screenshots: Chrome's captureVisibleTab needs it.
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*', 'http://*/*', '<all_urls>']);
  assert.equal(manifest.content_scripts?.length, 1);
  assert.deepEqual(manifest.content_scripts[0].js, ['linearbits-bridge.js']);
  assert.deepEqual(manifest.content_scripts[0].matches, manifest.host_permissions);
});

test('background targets the versioned bearer-token extension API contract', async () => {
  const source = (
    await Promise.all(
      ['background.js', 'background-lookup.js', 'background-page-read.js', 'background-tabs.js'].map((file) =>
        readFile(path.join(root, file), 'utf8'),
      ),
    )
  ).join('\n');
  assert.match(source, /const API_PREFIX = '\/api\/extension\/v1'/);
  assert.match(source, /apiRequest\('\/applications\/status'/);
  assert.match(source, /method: 'POST'/);
  assert.match(source, /externalJobId/);
  assert.match(source, /apiRequest\('\/applications\/by-url'/);
  assert.match(source, /Authorization = `Bearer/);
  assert.match(source, /method: 'PUT'/);
  assert.match(source, /clientEventId/);
  assert.match(source, /allFrames: true/);
  assert.match(source, /message\.likelyApplication/);
  assert.match(source, /HTTPS is required outside local development/);
  assert.match(source, /testConnectionSettings/);
  assert.match(source, /apiRequestWithSettings/);
  assert.doesNotMatch(source, /credentials: 'include'/);
});

test('submit watcher gates detection on an application-form signature', async () => {
  const source = await readFile(path.join(root, 'watcher.js'), 'utf8');
  assert.match(source, /likelyApplicationForm/);
  assert.match(source, /input\[type="file"\]/);
  assert.match(source, /likelyApplication: true/);
  assert.match(source, /safeFormAction/);
  assert.match(source, /application-control-click/);
  assert.match(source, /lastSubmissionSignature/);
  assert.match(source, /url\.username = ''/);
});

test('build emits the complete reviewed browser icon set', async () => {
  const source = await readFile(path.join(root, 'scripts/build.mjs'), 'utf8');
  for (const size of [16, 32, 48, 96, 128]) assert.match(source, new RegExp(`icon${size}\\.png`));
});

test('store media contract uses exact unique PNG dimensions', async () => {
  const spec = JSON.parse(await readFile(path.join(root, 'store/media/spec.json'), 'utf8'));
  assert.equal(spec.assets.length, 7);
  assert.equal(new Set(spec.assets.map((asset) => asset.file)).size, spec.assets.length);
  assert.ok(spec.assets.every((asset) => asset.file.endsWith('.png') && asset.width > 0 && asset.height > 0));
});

test('F080: default production build scopes manifest strictly to production LinearBits origins unless JOB_COMPANION_DEV_ORIGINS=1', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'job-companion-build-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const prodOut = path.join(dir, 'prod');
  const cleanEnv = { ...process.env };
  delete cleanEnv.JOB_COMPANION_DEV_ORIGINS;
  delete cleanEnv.JOB_COMPANION_WORKSPACE_ORIGIN;
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs'), '--out-dir', prodOut], {
    env: cleanEnv,
    stdio: 'pipe',
  });
  const prodManifest = JSON.parse(await readFile(path.join(prodOut, 'chrome/manifest.json'), 'utf8'));
  assert.equal(prodManifest.homepage_url, 'https://linearbits.com/');
  assert.deepEqual(prodManifest.host_permissions, [
    'https://linearbits.com/*',
    'https://www.linearbits.com/*',
  ]);
  assert.deepEqual(prodManifest.content_scripts[0].matches, [
    'https://linearbits.com/jobs*',
    'https://www.linearbits.com/jobs*',
  ]);

  const devOut = path.join(dir, 'dev');
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs'), '--out-dir', devOut], {
    env: { ...cleanEnv, JOB_COMPANION_DEV_ORIGINS: '1' },
    stdio: 'pipe',
  });
  const devManifest = JSON.parse(await readFile(path.join(devOut, 'chrome/manifest.json'), 'utf8'));
  assert.ok(devManifest.host_permissions.includes('http://localhost/*'));
  assert.ok(devManifest.host_permissions.includes('https://learn-dev.linearbits.com/*'));
  assert.ok(devManifest.content_scripts[0].matches.includes('http://localhost/*'));

  const workspaceOut = path.join(dir, 'workspace');
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs'), '--out-dir', workspaceOut], {
    env: { ...cleanEnv, JOB_COMPANION_WORKSPACE_ORIGIN: 'https://learn.example.org' },
    stdio: 'pipe',
  });
  const workspaceManifest = JSON.parse(
    await readFile(path.join(workspaceOut, 'chrome/manifest.json'), 'utf8'),
  );
  assert.deepEqual(workspaceManifest.content_scripts[0].matches, ['https://learn.example.org/*']);
});

test('development and workspace archives cannot replace marketplace packages through an alias', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'job-companion-target-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = await packageTarget(dir, {});
  assert.equal(store.artifacts, path.join(dir, 'artifacts'));
  const dev = { JOB_COMPANION_DEV_ORIGINS: '1' };
  const custom = { JOB_COMPANION_WORKSPACE_ORIGIN: 'https://learn.example.org' };
  assert.equal((await packageTarget(dir, dev)).artifacts, path.join(dir, '.local/development'));
  assert.equal((await packageTarget(dir, custom)).artifacts, path.join(dir, '.local/workspace'));
  assert.equal((await packageTarget(dir, { ...dev, JOB_COMPANION_PACKAGE_DIR: 'qa' })).artifacts, path.join(dir, 'qa'));
  await symlink(store.artifacts, path.join(dir, 'alias'), 'dir');
  for (const config of [custom, { JOB_COMPANION_DEV_ORIGINS: 'true' }]) {
    for (const output of ['artifacts', 'qa/../artifacts', 'alias']) {
      await assert.rejects(packageTarget(dir, { ...config, JOB_COMPANION_PACKAGE_DIR: output }), /separate directory/);
    }
  }
});
