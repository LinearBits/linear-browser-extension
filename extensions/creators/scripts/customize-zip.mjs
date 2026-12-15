import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import { verifyCreatorsPackage } from './extension-notices.mjs';

export const DEFAULT_PACKAGED_ZIP = fileURLToPath(
  new URL('../dist/linearbits-capture-extension.zip', import.meta.url),
);

export const PRODUCTION_TRUSTED_ORIGINS = Object.freeze([
  'https://linearbits.com',
  'https://www.linearbits.com',
]);

export function defaultProductionOrigins(referenceOrigin) {
  if (PRODUCTION_TRUSTED_ORIGINS.includes(referenceOrigin)) {
    return [...PRODUCTION_TRUSTED_ORIGINS];
  }
  const url = URL.parse(referenceOrigin);
  if (!url || url.username || url.password || url.protocol !== 'https:' || url.href !== `${url.origin}/`) {
    throw new Error('Production reference origin must be an exact HTTPS origin.');
  }
  return [url.origin];
}

export function resolveConfiguredOrigins(rawOrigins, publicOrigin, referenceOrigin) {
  const trimmedPublic = publicOrigin?.trim();
  const configured =
    rawOrigins?.trim() ||
    (trimmedPublic && new URL(trimmedPublic).origin !== referenceOrigin ? trimmedPublic : '');
  if (!configured) return null;

  const entries = configured === 'none' ? [] : configured.split(',');
  const trustedOrigins = entries.map((entry) => {
    const url = URL.parse(entry.trim());
    if (
      !url ||
      url.username ||
      url.password ||
      url.href !== `${url.origin}/` ||
      !(
        url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      )
    ) {
      throw new Error('CAPTURE_TRUSTED_ORIGINS accepts exact HTTPS or loopback HTTP origins.');
    }
    return url.origin;
  });
  return [...new Set(trustedOrigins)];
}

export function renderCaptureOriginsScript(trustedOrigins, { trustLoopback = false } = {}) {
  return `globalThis.__captureTrustedOrigins = Object.freeze(${JSON.stringify(trustedOrigins)});\nglobalThis.__captureTrustLoopback = ${Boolean(trustLoopback)};\n`;
}

export async function customizeCreatorsZip({
  sourceZip = DEFAULT_PACKAGED_ZIP,
  outputPath,
  trustedOrigins: rawOrigins,
  publicAppUrl,
}) {
  const target = resolve(outputPath);
  if (target === resolve(sourceZip)) throw new Error('Choose a separate destination for the customized ZIP.');
  const zip = new AdmZip(await readFile(resolve(sourceZip)));
  await verifyCreatorsPackage((name) => zip.getEntry(name)?.getData());
  const manifestEntry = zip.getEntry('manifest.json');
  if (!manifestEntry) {
    throw new Error('Packaged extension archive is missing manifest.json.');
  }
  const manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
  const referenceOrigin = new URL(manifest.homepage_url).origin;
  const trustedOrigins = resolveConfiguredOrigins(rawOrigins, publicAppUrl, referenceOrigin);
  const publicOrigin = publicAppUrl?.trim();
  if (publicOrigin) {
    manifest.homepage_url = new URL('/capture-extension.html', publicOrigin).href;
    zip.updateFile('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
  }
  const effectiveOrigins = trustedOrigins ?? defaultProductionOrigins(referenceOrigin);
  zip.updateFile(
    'capture-origins.js',
    Buffer.from(renderCaptureOriginsScript(effectiveOrigins, { trustLoopback: false })),
  );

  const reproducibleTime = new Date('2026-01-01T00:00:00Z');
  for (const entry of zip.getEntries()) {
    entry.header.time = reproducibleTime;
  }

  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, zip.toBuffer());
  return { outputPath: target, trustedOrigins, homepageUrl: manifest.homepage_url };
}
