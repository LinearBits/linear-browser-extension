import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extensionNotices } from '../../../scripts/extension-notices.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const srcDir = join(root, 'src');
const archive = resolve(root, process.env.LEETCODE_PACKAGE_OUT || 'dist/extension-leetcode.zip');
const configured = process.env.LEETCODE_LEARN_ORIGIN?.trim();
const origin = configured ? URL.parse(configured) : null;
if (
  configured &&
  (!origin ||
    origin.username ||
    origin.password ||
    origin.href !== `${origin.origin}/` ||
    !(
      origin.protocol === 'https:' ||
      (origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))
    ))
) {
  throw new Error('LEETCODE_LEARN_ORIGIN must be an HTTPS or loopback HTTP origin.');
}

const stage = mkdtempSync(join(tmpdir(), 'linear-leetcode-extension-'));
try {
  const files = [
    'manifest.json',
    'popup.html',
    'content.css',
    'roomCatalog.js',
    'roomOverlay.js',
    'content.js',
    'icons/icon16.png',
    'icons/icon32.png',
    'icons/icon48.png',
    'icons/icon128.png',
  ];
  mkdirSync(join(stage, 'icons'), { recursive: true });
  for (const name of files) {
    copyFileSync(join(srcDir, name), join(stage, name));
  }
  for (const name of extensionNotices) {
    copyFileSync(join(root, '../..', name), join(stage, name));
    files.push(name);
  }
  if (origin) {
    const catalogPath = join(stage, 'roomCatalog.js');
    const catalog = readFileSync(catalogPath, 'utf8');
    const marker = /const LEARN_ORIGIN = '[^']+';/;
    if (!marker.test(catalog)) throw new Error('Missing Learn origin in the room catalog.');
    writeFileSync(catalogPath, catalog.replace(
      marker,
      () => `const LEARN_ORIGIN = ${JSON.stringify(origin.origin)};`,
    ));
    const popupPath = join(stage, 'popup.html');
    const popup = readFileSync(popupPath, 'utf8');
    const popupOrigin = 'https://linearbits.com/';
    if (!popup.includes(popupOrigin)) throw new Error('Missing Learn origin in the popup.');
    writeFileSync(popupPath, popup.replaceAll(popupOrigin, () => `${origin.origin}/`));
  }
  const stagedArchive = join(stage, 'extension.zip');
  try {
    execFileSync('zip', ['-q', stagedArchive, ...files], { cwd: stage });
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Packing needs the zip command. Install it and try again.');
    throw error;
  }
  mkdirSync(dirname(archive), { recursive: true });
  copyFileSync(stagedArchive, archive);
  console.log(archive);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
