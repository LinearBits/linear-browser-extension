import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import { loadEnv } from 'vite';
import {
  PRODUCTION_TRUSTED_ORIGINS,
  defaultProductionOrigins,
  renderCaptureOriginsScript,
  resolveConfiguredOrigins,
} from './customize-zip.mjs';
import { extensionNotices, readCreatorsNotice, recordingToolsNotices } from './extension-notices.mjs';

const extensionRoot = fileURLToPath(new URL('../', import.meta.url));
const dist = join(extensionRoot, 'dist');
const manifest = JSON.parse(await readFile(join(dist, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3 || !/^\d+\.\d+\.\d+$/.test(manifest.version))
  throw new Error('Extension manifest has no valid release version.');

const env = {
  ...loadEnv('production', extensionRoot, [
    'VITE_PUBLIC_APP_URL',
    'CAPTURE_TRUSTED_ORIGINS',
    'CAPTURE_TRUST_LOOPBACK',
  ]),
  ...process.env,
};
const trustLoopback = process.argv.includes('--dev') || env.CAPTURE_TRUST_LOOPBACK === 'true';
const publicOrigin = env.VITE_PUBLIC_APP_URL?.trim();
const referenceOrigin = new URL(manifest.homepage_url).origin;
const trustedOrigins = resolveConfiguredOrigins(
  env.CAPTURE_TRUSTED_ORIGINS,
  publicOrigin,
  referenceOrigin,
);
const packagedOrigins =
  trustedOrigins !== null
    ? trustedOrigins
    : trustLoopback
      ? [...PRODUCTION_TRUSTED_ORIGINS, 'https://learn-dev.linearbits.com']
      : defaultProductionOrigins(referenceOrigin);
const packagedCaptureOrigins = renderCaptureOriginsScript(packagedOrigins, { trustLoopback });
if (trustedOrigins !== null) {
  await writeFile(join(dist, 'capture-origins.js'), packagedCaptureOrigins);
}
if (publicOrigin) {
  manifest.homepage_url = new URL('/capture-extension.html', publicOrigin).href;
}
// dist/ is the developer build: it also reaches local servers and learn-dev, and its build
// stamp lets an unpacked install tell a rebuild at the same version apart (options.html
// compares the running stamp with the one on disk and offers a reload).
manifest.version_name = `${manifest.version} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
await writeFile(join(dist, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

// The store and site download support regular web pages and use a plain version.
const PRODUCTION_HOSTS = ['https://*/*', 'http://*/*'];
const storeManifest = structuredClone(manifest);
delete storeManifest.version_name;
storeManifest.host_permissions = PRODUCTION_HOSTS;
for (const script of storeManifest.content_scripts) script.matches = PRODUCTION_HOSTS;
// The camera frame may only be framed by the pages the extension itself can reach.
for (const entry of storeManifest.web_accessible_resources ?? []) entry.matches = PRODUCTION_HOSTS;

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const absolute = join(directory, entry.name);
      return entry.isDirectory() ? filesUnder(absolute) : [absolute];
    }),
  );
  return files.flat().sort();
}

const zip = new AdmZip();
await mkdir(join(dist, 'notices', 'recording-tools'), { recursive: true });
for (const name of [...extensionNotices, ...recordingToolsNotices]) {
  const bytes = await readCreatorsNotice(name);
  if (!bytes.toString('utf8').trim()) throw new Error(`Empty Creators notice: ${name}`);
  zip.addFile(name, bytes);
  await writeFile(join(dist, 'notices', name), bytes);
}
for (const absolute of await filesUnder(dist)) {
  const name = relative(dist, absolute).replaceAll('\\', '/');
  // extension-creators.css / creators.css / web.css is a side effect of bundling the engine; tools.js inlines its own CSS.
  if (
    name.startsWith('notices/') ||
    name.startsWith('wxt/') ||
    name.startsWith('.') ||
    name.endsWith('.map') ||
    name.endsWith('.zip') ||
    name === 'extension-creators.css' ||
    name === 'creators.css' ||
    name === 'tools.css' ||
    name === 'web.css' ||
    name === 'linear-learn.css'
  ) {
    continue;
  }
  zip.addFile(
    name,
    name === 'manifest.json'
      ? Buffer.from(`${JSON.stringify(storeManifest, null, 2)}\n`)
      : name === 'capture-origins.js'
        ? Buffer.from(packagedCaptureOrigins)
        : await readFile(absolute),
  );
}
// Normalize entry timestamps so repeated builds produce byte-identical ZIPs.
const REPRODUCIBLE_ZIP_TIME = new Date('2026-01-01T00:00:00Z');
for (const entry of zip.getEntries()) {
  entry.header.time = REPRODUCIBLE_ZIP_TIME;
}
const bytes = zip.toBuffer();
const packagedZip = join(dist, 'linearbits-capture-extension.zip');
await writeFile(packagedZip, bytes);
const releaseDirectory = process.env.CREATORS_RELEASE_DIR?.trim();
let packagedPath = packagedZip;
if (releaseDirectory || process.argv.includes('--release')) {
  const directory = resolve(extensionRoot, releaseDirectory || 'release');
  await mkdir(directory, { recursive: true });
  packagedPath = join(directory, `linearbits-capture-tools-${manifest.version}.zip`);
  await writeFile(packagedPath, bytes);
}
process.stdout.write(
  `Packaged ${manifest.version} for the store (${PRODUCTION_HOSTS.join(', ')}): ${packagedPath}\n`,
);
