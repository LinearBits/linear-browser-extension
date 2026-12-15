import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

export const extensionNotices = [
  'LICENSE',
  'NOTICE',
  'LICENSE-MAP.md',
  'ATTRIBUTIONS.md',
  'TRADEMARKS.md',
  'COMMERCIAL-LICENSE.md',
  'CLA.md',
];

const noticeRoot = new URL(
  existsSync(new URL('./package.mjs', import.meta.url)) ? '../../../' : '../dist/notices/',
  import.meta.url,
);

export async function verifyCreatorsPackage(readEntry) {
  for (const name of ['manifest.json', 'capture-origins.js', ...extensionNotices]) {
    const bytes = await readEntry(name);
    if (!bytes?.length || !bytes.toString('utf8').trim()) {
      throw new Error(`Missing or empty ${name} in Creators ZIP. Rebuild the extension.`);
    }
    if (extensionNotices.includes(name)) {
      const expected = await readFile(new URL(name, noticeRoot));
      if (!expected.equals(bytes)) {
        throw new Error(`Outdated ${name} in Creators ZIP. Rebuild the extension.`);
      }
    }
  }
}
