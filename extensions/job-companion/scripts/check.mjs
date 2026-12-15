import { readFile, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { syncFieldEngine } from './field-engine.mjs';
import { syncPolicyRules } from './policy-rules.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scripts = [
  'ai-apply.js',
  'ai-apply-controls.js',
  'ai-apply-helpers.js',
  'ai-apply-page.js',
  'background.js',
  'background-connection.js',
  'background-daily-plan.js',
  'background-features.js',
  'background-helpers.js',
  'background-import.js',
  'background-live-sync.js',
  'background-outbox-ops.js',
  'background-outbox.js',
  'background-pairing.js',
  'background-surfaces.js',
  'background-telemetry.js',
  'background-sync.js',
  'background-sync-model.js',
  'background-token-vault.js',
  'background-tracking.js',
  'background-fill-report.js',
  'companion-kit.js',
  'extract.js',
  'field-engine.js',
  'field-widgets.js',
  'fill.js',
  'fill-assist.js',
  'fill-sections.js',
  'job-overlay.js',
  'learn-prep.js',
  'linearbits-bridge.js',
  'pair-confirm.js',
  'policy-engine.js',
  'policy-rules.js',
  'popup.js',
  'popup-apply.js',
  'popup-finish.js',
  'popup-format.js',
  'popup-insights.js',
  'popup-track.js',
  'theme-init.js',
  'watcher.js',
  'workspace-origins.js',
  'scripts/build.mjs',
  'scripts/check.mjs',
  'scripts/check-store-media.mjs',
  'scripts/field-engine.mjs',
  'scripts/package.mjs',
  'scripts/policy-rules.mjs',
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
  'tests/browser/cdp.mjs',
  'tests/canary/compare.mjs',
  'tests/canary/targets.mjs',
  'tests/canary/run.mjs',
  'tests/canary/report.mjs',
  'tests/liveAtsCanary.test.mjs',
  'tests/policyRules.test.mjs',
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

const policy = await syncPolicyRules(root);
if (!policy.available) console.log(`No linear-job-oss checkout at ${policy.source}; checked the committed policy rules only.`);
if (policy.stale.length) {
  throw new Error(
    `${policy.stale.join(', ')} are stale copies of linear-job-oss policy rules. Run npm run build:job-companion.`,
  );
}
const staleEngine = await syncFieldEngine(root);
if (staleEngine.length) {
  throw new Error(
    `${staleEngine.join(', ')} carry outdated copies of their inlined modules. Run npm run build:job-companion.`,
  );
}
const fill = await readFile(path.join(root, 'fill.js'), 'utf8');
if (!fill.includes('export async function fillFormFromVault') || !fill.includes('export function undoLastAutofill')) {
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
