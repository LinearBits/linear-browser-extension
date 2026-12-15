import { readFile, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scripts = [
  'ai-apply.js',
  'ai-apply-helpers.js',
  'ai-apply-page.js',
  'background.js',
  'background-features.js',
  'background-helpers.js',
  'background-outbox-ops.js',
  'background-outbox.js',
  'background-surfaces.js',
  'background-sync.js',
  'background-sync-model.js',
  'background-tracking.js',
  'companion-kit.js',
  'extract.js',
  'fill.js',
  'job-overlay.js',
  'learn-prep.js',
  'linearbits-bridge.js',
  'popup.js',
  'popup-apply.js',
  'popup-format.js',
  'popup-insights.js',
  'popup-track.js',
  'theme-init.js',
  'watcher.js',
  'workspace-origins.js',
  'scripts/build.mjs',
  'scripts/check.mjs',
  'scripts/check-store-media.mjs',
  'scripts/package.mjs',
  'store/media/capture-mock.js',
  'tests/aiApplyAttachments.test.mjs',
  'tests/aiApplyBackground.test.mjs',
  'tests/background.test.mjs',
  'tests/extract.test.mjs',
  'tests/fill.test.mjs',
  'tests/background-load.test.mjs',
  'tests/connection.test.mjs',
  'tests/manifests.test.mjs',
  'tests/popup.test.mjs',
  'tests/companion-kit.test.mjs',
  'tests/sender-auth.test.mjs',
  'tests/watcher.test.mjs',
  'tests/browser/realChrome.e2e.mjs',
];

for (const file of scripts) {
  const result = spawnSync(process.execPath, ['--check', path.join(root, file)], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout);
    process.exit(result.status || 1);
  }
}

for (const file of ['manifest.json', 'package.json']) {
  JSON.parse(await readFile(path.join(root, file), 'utf8'));
}

const fill = await readFile(path.join(root, 'fill.js'), 'utf8');
if (!fill.includes('export function fillFormFromVault') || !fill.includes('export function undoLastAutofill')) {
  throw new Error('fill.js must keep its named exports for fillFormFromVault and undoLastAutofill.');
}
const extract = await readFile(path.join(root, 'extract.js'), 'utf8');
if (!extract.includes('export function extractJobPage') || !extract.includes('export function extractFeedJobCards')) {
  throw new Error('extract.js must keep its named exports for extractJobPage and extractFeedJobCards.');
}
const aiApplyPage = await readFile(path.join(root, 'ai-apply-page.js'), 'utf8');
if (!aiApplyPage.includes('export async function aiApplyPageAction')) {
  throw new Error('ai-apply-page.js must keep its injected aiApplyPageAction export.');
}
await stat(path.join(root, 'assets/icon.svg'));
for (const size of [16, 32, 48, 96, 128]) {
  // Rendered from icon.svg by scripts/render-icons.mjs; the build only copies them.
  await stat(path.join(root, `assets/icons/icon${size}.png`));
}
console.log(
  `Checked ${scripts.length} JavaScript files, 2 JSON files, the autofill and AI Apply exports, and icon source.`,
);
