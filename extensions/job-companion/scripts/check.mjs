import { readFile, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { syncFieldEngine } from './field-engine.mjs';
import { syncPolicyRules } from './policy-rules.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scripts = [
  'ai-apply-page-driver.js',
  'ai-apply.js',
  'ai-apply-attachments.js',
  'ai-apply-auth.js',
  'ai-apply-controls.js',
  'ai-apply-form.js',
  'ai-apply-helpers.js',
  'ai-apply-page-actions.js',
  'ai-apply-page-detect.js',
  'ai-apply-page-fields.js',
  'ai-apply-page.js',
  'ai-apply-recovery.js',
  'ai-apply-surface.js',
  'ai-apply-tab-ops.js',
  'ai-apply-transport.js',
  'ai-apply-utils.js',
  'background.js',
  'background-auth.js',
  'background-capture.js',
  'background-checked-tabs.js',
  'background-bridge.js',
  'background-catalog.js',
  'background-connection.js',
  'background-constants.js',
  'background-daily-plan.js',
  'background-features-intel.js',
  'background-features-local.js',
  'background-features-pipeline.js',
  'background-features-resume.js',
  'background-features.js',
  'background-helpers.js',
  'background-primitives.js',
  'background-import.js',
  'background-kit.js',
  'background-lifecycle.js',
  'background-live-sync.js',
  'background-lookup.js',
  'background-page-read.js',
  'background-messages.js',
  'background-outbox-ops.js',
  'background-outbox-storage.js',
  'background-outbox.js',
  'background-overlay-state.js',
  'background-pairing.js',
  'background-portal.js',
  'background-services.js',
  'background-sites.js',
  'background-templates.js',
  'background-toolkit.js',
  'background-settings.js',
  'background-surfaces.js',
  'background-tabs.js',
  'background-telemetry.js',
  'background-sync.js',
  'background-sync-model.js',
  'background-token-vault.js',
  'background-tracking.js',
  'background-upsert.js',
  'background-fill-report.js',
  'companion-kit-policy.js',
  'companion-kit-rating.js',
  'companion-kit-outreach.js',
  'companion-kit-match.js',
  'companion-kit-sites.js',
  'companion-kit-search.js',
  'companion-kit-needs.js',
  'companion-kit-plan.js',
  'companion-kit-history.js',
  'companion-kit-brief.js',
  'companion-kit-people.js',
  'companion-kit-prep.js',
  'companion-kit-zones.js',
  'companion-kit-tools.js',
  'companion-kit-templates.js',
  'companion-kit-template-values.js',
  'companion-kit-template-messages.js',
  'companion-kit-template-answers.js',
  'companion-kit-template-replies.js',
  'companion-kit-template-library.js',
  'companion-kit.js',
  'extract-url.js',
  'extract-policy.js',
  'extract-parsers.js',
  'extract-details.js',
  'extract-linkedin-post.js',
  'extract-job-dom.js',
  'extract-insights.js',
  'extract-contacts.js',
  'extract-feed.js',
  'extract.js',
  'field-engine.js',
  'field-widgets.js',
  'fill.js',
  'fill-ats-maps-primary.js',
  'fill-ats-maps-extended.js',
  'fill-matching.js',
  'fill-dom-ops.js',
  'fill-pass-mapped.js',
  'fill-pass-generic.js',
  'fill-assist.js',
  'fill-sections.js',
  'job-overlay-ui.js',
  'job-overlay-filter.js',
  'job-overlay-tools.js',
  'job-overlay-render.js',
  'job-overlay.js',
  'capture-mode.js',
  'linearbits-bridge.js',
  'page-deps.js',
  'pair-confirm.js',
  'policy-engine.js',
  'policy-rules.js',
  'portal-fill.js',
  'popup.js',
  'popup-actions.js',
  'popup-apply-runner.js',
  'popup-apply.js',
  'popup-apply-studio.js',
  'popup-capture.js',
  'popup-chrome.js',
  'popup-elements.js',
  'popup-decide.js',
  'popup-ui.js',
  'popup-tools-lists.js',
  'popup-tools-work.js',
  'popup-template-editor.js',
  'popup-template-fields.js',
  'popup-templates.js',
  'popup-starters.js',
  'popup-brief.js',
  'popup-tools.js',
  'popup-finish.js',
  'popup-format.js',
  'popup-helpers.js',
  'popup-home.js',
  'popup-insights-catalog.js',
  'popup-insights.js',
  'popup-match.js',
  'popup-portal.js',
  'popup-runtime.js',
  'popup-scan.js',
  'popup-settings-actions.js',
  'popup-sites.js',
  'popup-sortable.js',
  'popup-track-notes.js',
  'popup-track-palette.js',
  'popup-track-today.js',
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
  'store/media/capture-mock-tools.js',
  'tests/aiApplyAttachments.test.mjs',
  'tests/aiApplyBackground.test.mjs',
  'tests/applyStudio.test.mjs',
  'tests/background.test.mjs',
  'tests/extract.test.mjs',
  'tests/fill.test.mjs',
  'tests/background-load.test.mjs',
  'tests/connection.test.mjs',
  'tests/manifests.test.mjs',
  'tests/popup.test.mjs',
  'tests/portalController.test.mjs',
  'tests/companion-kit.test.mjs',
  'tests/sender-auth.test.mjs',
  'tests/watcher.test.mjs',
  'tests/browser/realChrome.e2e.mjs',
  'tests/browser/sidePanelApply.e2e.mjs',
  'tests/browser/cdp.mjs',
  'tests/canary/compare.mjs',
  'tests/canary/targets.mjs',
  'tests/canary/run.mjs',
  'tests/canary/report.mjs',
  'tests/liveAtsCanary.test.mjs',
  'tests/policyRules.test.mjs',
];

for (const file of scripts) {
  const result = spawnSync(process.execPath, ['--check', path.join(root, file)], {
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout);
    process.exit(result.status || 1);
  }
}

for (const file of ['manifest.json', 'package.json']) {
  JSON.parse(await readFile(path.join(root, file), 'utf8'));
}

const policy = await syncPolicyRules(root);
if (!policy.available)
  console.log(
    `No linear-job checkout at ${policy.source}; checked the committed policy rules only.`,
  );
if (policy.stale.length) {
  throw new Error(
    `${policy.stale.join(', ')} are stale copies of linear-job policy rules. Run npm run build:job-companion.`,
  );
}
const staleEngine = await syncFieldEngine(root);
if (staleEngine.length) {
  throw new Error(
    `${staleEngine.join(', ')} carry outdated copies of their inlined modules. Run npm run build:job-companion.`,
  );
}
const fill = await readFile(path.join(root, 'fill.js'), 'utf8');
if (
  !fill.includes('export async function fillFormFromVault') ||
  !fill.includes('export async function undoLastAutofill')
) {
  throw new Error(
    'fill.js must keep its named exports for fillFormFromVault and undoLastAutofill.',
  );
}
const extract = await readFile(path.join(root, 'extract.js'), 'utf8');
if (
  !extract.includes('export function extractJobPage') ||
  !extract.includes('export function extractFeedJobCards')
) {
  throw new Error(
    'extract.js must keep its named exports for extractJobPage and extractFeedJobCards.',
  );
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
