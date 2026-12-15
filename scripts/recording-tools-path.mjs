import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function resolveRecordingToolsDir(environment = process.env) {
  const candidates = [];
  if (environment.LINEARBITS_RECORDING_TOOLS_DIR?.trim()) {
    candidates.push(resolve(environment.LINEARBITS_RECORDING_TOOLS_DIR.trim()));
  }
  if (environment.LINEAR_BITS_ROOT?.trim()) {
    candidates.push(join(resolve(environment.LINEAR_BITS_ROOT.trim()), 'packages/recording-tools'));
  }
  candidates.push(resolve(repoRoot, '../linear-bits/packages/recording-tools'));
  candidates.push(resolve(repoRoot, '.sources/linear-bits/packages/recording-tools'));

  for (const dir of candidates) {
    if (existsSync(join(dir, 'src/index.ts'))) {
      return dir;
    }
  }

  throw new Error(
    `Unable to locate @linearbits/recording-tools (checked: ${candidates.join(', ')}). ` +
      'Clone LinearBits/linear-bits beside this repo as ../linear-bits, set LINEAR_BITS_ROOT, ' +
      'or run `npm run prepare:sources`.',
  );
}

export function recordingToolsViteAliases(environment = process.env) {
  const dir = resolveRecordingToolsDir(environment);
  const media = join(dir, 'src/browserMedia.ts');
  return [
    {
      find: /^@linearbits\/recording-tools\/recordingTools\.css(\?.*)?$/,
      replacement: `${join(dir, 'src/recordingTools.css')}$1`,
    },
    {
      find: /^@linearbits\/recording-tools\/remote$/,
      replacement: join(dir, 'src/useRecordingToolsRemote.ts'),
    },
    {
      find: /^@linearbits\/recording-tools$/,
      replacement: join(dir, 'src/index.ts'),
    },
    {
      find: /^@linearbits\/recording-tools\/browser-media$/,
      replacement: existsSync(media) ? media : join(repoRoot, 'extensions/creators/vendor/browser-media.js'),
    },
  ];
}
