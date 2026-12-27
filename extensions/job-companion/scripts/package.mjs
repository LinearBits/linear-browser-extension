import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { PRODUCTION_BRIDGE_MATCHES, PRODUCTION_WORKSPACE_ORIGINS } from '../workspace-origins.js';
import { packageTarget } from './package-target.mjs';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import path from 'node:path';
import { extensionNotices } from '../../../scripts/extension-notices.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const expectedFiles = [
  ...extensionNotices,
  'background.bundle.js',
  'icons/icon16.png',
  'icons/icon32.png',
  'icons/icon48.png',
  'icons/icon96.png',
  'icons/icon128.png',
  'job-overlay-ui.js',
  'job-overlay-filter.js',
  'job-overlay-tools.js',
  'job-overlay-render.js',
  'job-overlay.js',
  'linearbits-bridge.js',
  'manifest.json',
  'capture-mode.html',
  'capture-mode.js',
  'pair-confirm.html',
  'pair-confirm.js',
  'popup.css',
  'tokens.css',
  'popup-base.css',
  'popup-panels.css',
  'popup-controls.css',
  'popup-extras.css',
  'popup-match.css',
  'popup-portal.css',
  'popup-apply-studio.css',
  'popup-home.css',
  'popup-shell.css',
  'popup-tools.css',
  'popup-templates.css',
  'compact.css',
  'popup.html',
  'companion-kit-policy.js',
  'companion-kit-rating.js',
  'companion-kit-outreach.js',
  'companion-kit-match.js',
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
  'companion-kit-search.js',
  'companion-kit-sites.js',
  'companion-kit.js',
  'popup-apply-runner.js',
  'popup-apply.js',
  'popup-portal.js',
  'popup-apply-studio.js',
  'popup-capture.js',
  'popup-chrome.js',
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
  'popup-elements.js',
  'popup-finish.js',
  'popup-format.js',
  'popup-helpers.js',
  'popup-home.js',
  'popup-actions.js',
  'popup-insights-catalog.js',
  'popup-insights.js',
  'popup-match.js',
  'popup-runtime.js',
  'popup-scan.js',
  'popup-settings-actions.js',
  'popup-sites.js',
  'popup-sortable.js',
  'popup-track-notes.js',
  'popup-track-palette.js',
  'popup-track-today.js',
  'popup-track.js',
  'popup.js',
  'theme-init.js',
  'watcher.js',
];
const reproducibleTimestamp = new Date('2000-01-01T00:00:00.000Z');

async function listFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory())
      files.push(...(await listFiles(path.join(directory, entry.name), relative)));
    else if (entry.isFile()) files.push(relative);
  }
  return files;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.status !== 0)
    throw new Error(`${command} failed while preparing extension artifacts.`);
}

function validateStoreIcon(data) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (
    !data.subarray(0, 8).equals(signature) ||
    data.readUInt32BE(16) !== 128 ||
    data.readUInt32BE(20) !== 128
  ) {
    throw new Error('The marketplace icon must be a 128x128 PNG.');
  }
  const idat = [];
  for (let offset = 8; offset < data.length;) {
    const length = data.readUInt32BE(offset);
    const type = data.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') idat.push(data.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const pixels = inflateSync(Buffer.concat(idat));
  const stride = 1 + 128 * 4;
  let minX = 128;
  let minY = 128;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < 128; y += 1) {
    if (pixels[y * stride] !== 0)
      throw new Error('The generated marketplace icon uses an unsupported PNG filter.');
    for (let x = 0; x < 128; x += 1) {
      if (pixels[y * stride + 1 + x * 4 + 3] === 0) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (minX < 16 || minY < 16 || maxX > 111 || maxY > 111) {
    throw new Error('The 128px marketplace icon must keep a 16px transparent safe area.');
  }
}

const { artifacts, channel } = await packageTarget(root, process.env);
const staging = await mkdtemp(path.join(artifacts, '.package-'));
try {
  const target = 'chrome';
  const dist = path.join(staging, 'dist');
  run(process.execPath, [path.join(root, 'scripts/build.mjs'), '--out-dir', dist]);
  const targetDir = path.join(dist, target);
  const files = await listFiles(targetDir);
  if (
    files.length !== expectedFiles.length ||
    expectedFiles.some((file) => !files.includes(file))
  ) {
    throw new Error(`${target} artifact contents differ from the reviewed marketplace allowlist.`);
  }
  const manifest = JSON.parse(await readFile(path.join(targetDir, 'manifest.json'), 'utf8'));
  if (manifest.version !== packageJson.version || manifest.manifest_version !== 3) {
    throw new Error(
      `${target} manifest version does not match package.json or is not Manifest V3.`,
    );
  }
  if (channel === 'marketplace') {
    const expected = [...PRODUCTION_WORKSPACE_ORIGINS].map((origin) => `${origin}/*`);
    const bridge = manifest.content_scripts?.find(({ js }) => js.includes('linearbits-bridge.js'));
    if (
      manifest.homepage_url !== 'https://linearbits.com/' ||
      !isDeepStrictEqual(manifest.host_permissions, expected) ||
      !isDeepStrictEqual(bridge?.matches, PRODUCTION_BRIDGE_MATCHES)
    ) {
      throw new Error(
        `${target} marketplace manifest must use only production LinearBits origins.`,
      );
    }
  }
  for (const script of [
    'background.bundle.js',
    'companion-kit-policy.js',
    'companion-kit-rating.js',
    'companion-kit-outreach.js',
    'companion-kit-match.js',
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
    'companion-kit-search.js',
    'companion-kit-sites.js',
    'companion-kit.js',
    'job-overlay-ui.js',
    'job-overlay-filter.js',
    'job-overlay-tools.js',
    'job-overlay-render.js',
    'job-overlay.js',
    'linearbits-bridge.js',
    'capture-mode.js',
    'pair-confirm.js',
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
    'popup-elements.js',
    'popup-format.js',
    'popup-home.js',
    'popup-insights-catalog.js',
    'popup-insights.js',
    'popup-match.js',
    'popup-apply-runner.js',
    'popup-apply.js',
    'popup-portal.js',
    'popup-apply-studio.js',
    'popup-capture.js',
    'popup-finish.js',
    'popup-sites.js',
    'popup-sortable.js',
    'popup-track-notes.js',
    'popup-track-today.js',
    'popup-track-palette.js',
    'popup-track.js',
    'popup-runtime.js',
    'popup-chrome.js',
    'popup-scan.js',
    'popup-settings-actions.js',
    'popup-helpers.js',
    'popup-actions.js',
    'popup.js',
    'theme-init.js',
    'watcher.js',
  ]) {
    run(process.execPath, ['--check', path.join(targetDir, script)]);
  }
  validateStoreIcon(await readFile(path.join(targetDir, 'icons/icon128.png')));
  await Promise.all(
    files.map((file) =>
      utimes(path.join(targetDir, file), reproducibleTimestamp, reproducibleTimestamp),
    ),
  );
  const output = path.join(artifacts, `linear-job-chrome-v${packageJson.version}.zip`);
  const stagedOutput = path.join(staging, path.basename(output));
  run('zip', ['-X', '-q', stagedOutput, ...files], { cwd: targetDir });
  run('unzip', ['-tq', stagedOutput]);
  await rename(stagedOutput, output);
} finally {
  await rm(staging, { recursive: true, force: true });
}
const archiveNames = (await readdir(artifacts))
  .filter((name) => /^linear-job-chrome-v[0-9]+\.[0-9]+\.[0-9]+\.zip$/.test(name))
  .sort();
const checksums = [];
for (const name of archiveNames) {
  const digest = createHash('sha256')
    .update(await readFile(path.join(artifacts, name)))
    .digest('hex');
  checksums.push(`${digest}  ${name}`);
}
await writeFile(path.join(artifacts, 'SHA256SUMS'), `${checksums.join('\n')}\n`);
console.log(`Packaged Chrome ${channel} archive in ${path.relative(root, artifacts)}/.`);
