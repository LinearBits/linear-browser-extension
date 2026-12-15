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

export const recordingToolsNotices = ['recording-tools/LICENSE', 'recording-tools/NOTICE'];

const fromSource = existsSync(new URL('./package.mjs', import.meta.url));
const noticeRoot = new URL(fromSource ? '../../../' : '../dist/notices/', import.meta.url);

export async function readCreatorsNotice(name) {
  if (fromSource && recordingToolsNotices.includes(name)) {
    const { resolveRecordingToolsDir } = await import('../../../scripts/recording-tools-path.mjs');
    return readFile(`${resolveRecordingToolsDir()}/${name.slice('recording-tools/'.length)}`);
  }
  return readFile(new URL(name, noticeRoot));
}

export async function verifyCreatorsPackage(readEntry) {
  const notices = [...extensionNotices, ...recordingToolsNotices];
  for (const name of ['manifest.json', 'capture-origins.js', ...notices]) {
    const bytes = await readEntry(name);
    if (!bytes?.length || !bytes.toString('utf8').trim()) {
      throw new Error(`Missing or empty ${name} in Creators ZIP. Rebuild the extension.`);
    }
    if (notices.includes(name)) {
      const expected = await readCreatorsNotice(name);
      if (!expected.equals(bytes)) {
        throw new Error(`Outdated ${name} in Creators ZIP. Rebuild the extension.`);
      }
    }
  }
}
