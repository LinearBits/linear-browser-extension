import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { extensionNotices } from '../../../scripts/extension-notices.mjs';
import { PRODUCTION_BRIDGE_MATCHES } from '../workspace-origins.js';
import { syncFieldEngine } from './field-engine.mjs';
import { syncPolicyRules } from './policy-rules.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  values: { 'out-dir': output },
} = parseArgs({ options: { 'out-dir': { type: 'string' } } });
const dist = output ? path.resolve(output) : path.join(root, 'dist');
const targets = {
  chrome: 'manifest.json',
};
const configuredOrigin = process.env.JOB_COMPANION_WORKSPACE_ORIGIN?.trim();
const devOriginsEnabled =
  process.env.JOB_COMPANION_DEV_ORIGINS === 'true' || process.env.JOB_COMPANION_DEV_ORIGINS === '1';
const PRODUCTION_HOMEPAGE_URL = 'https://linearbits.com/';
const PRODUCTION_HOST_PERMISSIONS = ['https://linearbits.com/*', 'https://www.linearbits.com/*'];
// The bridge's only consumer is the Jobs app (linear-job/web/apps/jobs/jobsPaths.ts).
let workspace;
if (configuredOrigin) {
  try {
    workspace = new URL(configuredOrigin);
  } catch {
    throw new Error(
      'JOB_COMPANION_WORKSPACE_ORIGIN must be an HTTPS origin or an HTTP loopback origin.',
    );
  }
  const loopback = ['localhost', '127.0.0.1'].includes(workspace.hostname);
  if (
    workspace.href !== `${workspace.origin}/` ||
    (workspace.protocol !== 'https:' && !(workspace.protocol === 'http:' && loopback))
  ) {
    throw new Error(
      'JOB_COMPANION_WORKSPACE_ORIGIN must be an HTTPS origin or an HTTP loopback origin.',
    );
  }
}

function stripModuleSyntax(source) {
  return source
    .replace(/^import\s+[^;]+;\s*$/gm, '')
    .replace(/^export\s+\{[^}]*\}(?:\s+from\s+['"][^'"]+['"])?;\s*$/gm, '')
    .replace(/^export\s+/gm, '');
}

// Dependency order: background.js creates the AI Apply runner and feature wiring at load time.
const workerSources = [
  'workspace-origins.js',
  'page-deps.js',
  'ats-registry.js',
  'dom-primitives.js',
  'field-widgets.js',
  'field-engine.js',
  'fill-sections.js',
  'fill-assist.js',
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
  'background-kit.js',
  'fill-ats-maps-primary.js',
  'fill-ats-maps-extended.js',
  'fill-matching.js',
  'fill-dom-ops.js',
  'fill-pass-mapped.js',
  'fill-pass-generic.js',
  'fill.js',
  'policy-rules.js',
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
  'ai-apply-page-detect.js',
  'ai-apply-page-fields.js',
  'ai-apply-page-actions.js',
  'ai-apply-page.js',
  'ai-apply-utils.js',
  'ai-apply-attachments.js',
  'ai-apply-tab-ops.js',
  'ai-apply-transport.js',
  'ai-apply-helpers.js',
  'ai-apply-controls.js',
  'ai-apply-auth.js',
  'ai-apply-form.js',
  'ai-apply-recovery.js',
  'ai-apply-surface.js',
  'ai-apply-page-driver.js',
  'ai-apply.js',
  'background-primitives.js',
  'background-helpers.js',
  'background-sync-model.js',
  'background-sync.js',
  'background-outbox-ops.js',
  'background-outbox-storage.js',
  'background-outbox.js',
  'background-fill-report.js',
  'background-tracking.js',
  'background-token-vault.js',
  'background-connection.js',
  'background-pairing.js',
  'background-live-sync.js',
  'background-import.js',
  'background-daily-plan.js',
  'background-features-local.js',
  'background-features-resume.js',
  'background-features-intel.js',
  'background-features-pipeline.js',
  'background-features.js',
  'background-bridge.js',
  'background-surfaces.js',
  'background-telemetry.js',
  'background-auth.js',
  'background-settings.js',
  'background-page-read.js',
  'background-catalog.js',
  'background-lookup.js',
  'background-overlay-state.js',
  'background-capture.js',
  'background-sites.js',
  'background-templates.js',
  'background-toolkit.js',
  'background-checked-tabs.js',
  'background-upsert.js',
  'background-messages.js',
  'portal-fill.js',
  'background-portal.js',
  'background-lifecycle.js',
  'background-constants.js',
  'background-tabs.js',
  'background-services.js',
  'background.js',
];
// The backend's policy rules come first: extract.js and companion-kit.js inline them.
const policy = await syncPolicyRules(root, { write: true });
if (!policy.available)
  console.log(`No linear-job policy rules at ${policy.source}; kept the committed copy.`);
else if (policy.stale.length)
  console.log(`Copied the backend policy rules into ${policy.stale.join(', ')}.`);
// Injected functions (fill.js, ai-apply-page.js, extract.js) and companion-kit.js
// carry their own copy of the modules named in their `<inline …>` markers.
const inlined = await syncFieldEngine(root, { write: true });
if (inlined.length) console.log(`Inlined the field engine into ${inlined.join(', ')}.`);
const workerModules = await Promise.all(
  workerSources.map((file) => readFile(path.join(root, file), 'utf8')),
);
const bundle = [
  '// Generated by scripts/build.mjs. Do not edit this artifact.\n',
  ...workerModules.map(stripModuleSyntax),
].join('\n');

if (output) await mkdir(dist);
else await rm(dist, { recursive: true, force: true });
for (const [target, manifestFile] of Object.entries(targets)) {
  const targetDir = path.join(dist, target);
  await mkdir(path.join(targetDir, 'icons'), { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(root, manifestFile), 'utf8'));
  if (workspace) {
    const matches = [`${workspace.protocol}//${workspace.hostname}/*`];
    manifest.homepage_url = workspace.href;
    manifest.host_permissions = matches;
    manifest.content_scripts.find(({ js }) => js.includes('linearbits-bridge.js')).matches =
      matches;
  } else if (!devOriginsEnabled) {
    manifest.homepage_url = PRODUCTION_HOMEPAGE_URL;
    manifest.host_permissions = [...PRODUCTION_HOST_PERMISSIONS];
    manifest.content_scripts.find(({ js }) => js.includes('linearbits-bridge.js')).matches = [
      ...PRODUCTION_BRIDGE_MATCHES,
    ];
  }
  manifest.icons = {
    16: 'icons/icon16.png',
    32: 'icons/icon32.png',
    48: 'icons/icon48.png',
    96: 'icons/icon96.png',
    128: 'icons/icon128.png',
  };
  manifest.action.default_icon = manifest.icons;
  manifest.background = { service_worker: 'background.bundle.js' };
  await Promise.all([
    writeFile(path.join(targetDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`),
    writeFile(path.join(targetDir, 'background.bundle.js'), bundle),
    ...extensionNotices.map((name) =>
      cp(path.join(root, '../..', name), path.join(targetDir, name)),
    ),
    cp(path.join(root, 'job-overlay-ui.js'), path.join(targetDir, 'job-overlay-ui.js')),
    cp(path.join(root, 'job-overlay-filter.js'), path.join(targetDir, 'job-overlay-filter.js')),
    cp(path.join(root, 'job-overlay-tools.js'), path.join(targetDir, 'job-overlay-tools.js')),
    cp(path.join(root, 'job-overlay-render.js'), path.join(targetDir, 'job-overlay-render.js')),
    cp(path.join(root, 'job-overlay.js'), path.join(targetDir, 'job-overlay.js')),
    cp(path.join(root, 'linearbits-bridge.js'), path.join(targetDir, 'linearbits-bridge.js')),
    cp(path.join(root, 'popup.css'), path.join(targetDir, 'popup.css')),
    cp(path.join(root, 'tokens.css'), path.join(targetDir, 'tokens.css')),
    cp(path.join(root, 'popup-base.css'), path.join(targetDir, 'popup-base.css')),
    cp(path.join(root, 'popup-panels.css'), path.join(targetDir, 'popup-panels.css')),
    cp(path.join(root, 'popup-controls.css'), path.join(targetDir, 'popup-controls.css')),
    cp(path.join(root, 'popup-extras.css'), path.join(targetDir, 'popup-extras.css')),
    cp(path.join(root, 'popup-portal.css'), path.join(targetDir, 'popup-portal.css')),
    cp(path.join(root, 'popup-apply-studio.css'), path.join(targetDir, 'popup-apply-studio.css')),
    cp(path.join(root, 'compact.css'), path.join(targetDir, 'compact.css')),
    cp(path.join(root, 'popup.html'), path.join(targetDir, 'popup.html')),
    cp(path.join(root, 'pair-confirm.html'), path.join(targetDir, 'pair-confirm.html')),
    cp(path.join(root, 'pair-confirm.js'), path.join(targetDir, 'pair-confirm.js')),
    cp(path.join(root, 'capture-mode.html'), path.join(targetDir, 'capture-mode.html')),
    cp(path.join(root, 'capture-mode.js'), path.join(targetDir, 'capture-mode.js')),
    cp(path.join(root, 'popup-elements.js'), path.join(targetDir, 'popup-elements.js')),
    cp(path.join(root, 'popup-format.js'), path.join(targetDir, 'popup-format.js')),
    cp(
      path.join(root, 'popup-insights-catalog.js'),
      path.join(targetDir, 'popup-insights-catalog.js'),
    ),
    cp(path.join(root, 'popup-match.js'), path.join(targetDir, 'popup-match.js')),
    cp(path.join(root, 'popup-match.css'), path.join(targetDir, 'popup-match.css')),
    cp(path.join(root, 'popup-insights.js'), path.join(targetDir, 'popup-insights.js')),
    cp(path.join(root, 'popup-apply-runner.js'), path.join(targetDir, 'popup-apply-runner.js')),
    cp(path.join(root, 'popup-apply.js'), path.join(targetDir, 'popup-apply.js')),
    cp(path.join(root, 'popup-portal.js'), path.join(targetDir, 'popup-portal.js')),
    cp(path.join(root, 'popup-apply-studio.js'), path.join(targetDir, 'popup-apply-studio.js')),
    cp(path.join(root, 'popup-finish.js'), path.join(targetDir, 'popup-finish.js')),
    cp(path.join(root, 'popup-track-notes.js'), path.join(targetDir, 'popup-track-notes.js')),
    cp(path.join(root, 'popup-track-today.js'), path.join(targetDir, 'popup-track-today.js')),
    cp(path.join(root, 'popup-track-palette.js'), path.join(targetDir, 'popup-track-palette.js')),
    cp(path.join(root, 'popup-track.js'), path.join(targetDir, 'popup-track.js')),
    cp(path.join(root, 'popup-runtime.js'), path.join(targetDir, 'popup-runtime.js')),
    cp(path.join(root, 'popup-capture.js'), path.join(targetDir, 'popup-capture.js')),
    cp(path.join(root, 'popup-chrome.js'), path.join(targetDir, 'popup-chrome.js')),
    cp(path.join(root, 'popup-scan.js'), path.join(targetDir, 'popup-scan.js')),
    cp(
      path.join(root, 'popup-settings-actions.js'),
      path.join(targetDir, 'popup-settings-actions.js'),
    ),
    cp(path.join(root, 'popup-helpers.js'), path.join(targetDir, 'popup-helpers.js')),
    cp(path.join(root, 'popup-actions.js'), path.join(targetDir, 'popup-actions.js')),
    ...[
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
      'popup-home.css',
      'popup-shell.css',
      'popup-tools.css',
      'popup-templates.css',
      'popup-sortable.js',
      'popup-sites.js',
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
      'popup-home.js',
    ].map((file) => cp(path.join(root, file), path.join(targetDir, file))),
    cp(path.join(root, 'popup.js'), path.join(targetDir, 'popup.js')),
    cp(path.join(root, 'companion-kit-policy.js'), path.join(targetDir, 'companion-kit-policy.js')),
    cp(path.join(root, 'companion-kit-rating.js'), path.join(targetDir, 'companion-kit-rating.js')),
    cp(
      path.join(root, 'companion-kit-outreach.js'),
      path.join(targetDir, 'companion-kit-outreach.js'),
    ),
    cp(
      path.join(root, 'companion-kit-match.js'),
      path.join(targetDir, 'companion-kit-match.js'),
    ),
    cp(path.join(root, 'companion-kit.js'), path.join(targetDir, 'companion-kit.js')),
    cp(path.join(root, 'theme-init.js'), path.join(targetDir, 'theme-init.js')),
    cp(path.join(root, 'watcher.js'), path.join(targetDir, 'watcher.js')),
    // Rendered from assets/icon.svg by scripts/render-icons.mjs (`npm run icons`).
    ...[16, 32, 48, 96, 128].map((size) =>
      cp(
        path.join(root, `assets/icons/icon${size}.png`),
        path.join(targetDir, `icons/icon${size}.png`),
      ),
    ),
  ]);
}

console.log(`Built Chrome MV3 artifacts in ${path.relative(root, dist)}/.`);
