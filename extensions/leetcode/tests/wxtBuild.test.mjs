import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

test('WXT produces Chrome and Firefox MV3 manifests when built', (t) => {
  const chromeManifestPath = join(root, 'dist/wxt/chrome-mv3/manifest.json');
  const firefoxManifestPath = join(root, 'dist/wxt/firefox-mv3/manifest.json');
  if (!existsSync(chromeManifestPath) || !existsSync(firefoxManifestPath)) {
    t.skip('Run npm run build:wxt first to produce dist/wxt bundles.');
    return;
  }
  const chromeManifest = JSON.parse(readFileSync(chromeManifestPath, 'utf8'));
  const firefoxManifest = JSON.parse(readFileSync(firefoxManifestPath, 'utf8'));
  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(firefoxManifest.manifest_version, 3);
  assert.equal(firefoxManifest.browser_specific_settings?.gecko?.id, 'leetcode@linearbits.com');
  assert.ok(Array.isArray(chromeManifest.content_scripts) && chromeManifest.content_scripts.length > 0);
});
