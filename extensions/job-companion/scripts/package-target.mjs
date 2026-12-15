import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';

export async function packageTarget(root, env) {
  const development = ['1', 'true'].includes(env.JOB_COMPANION_DEV_ORIGINS);
  const channel = env.JOB_COMPANION_WORKSPACE_ORIGIN?.trim() ? 'workspace' : development ? 'development' : 'marketplace';
  const marketplace = path.join(root, 'artifacts');
  const defaultDir = channel === 'marketplace' ? marketplace : path.join(root, '.local', channel);
  const artifacts = path.resolve(root, env.JOB_COMPANION_PACKAGE_DIR?.trim() || defaultDir);
  await mkdir(artifacts, { recursive: true });
  if (channel !== 'marketplace') {
    const published = await realpath(marketplace).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (published && (await realpath(artifacts)) === published) {
      throw new Error('Custom Job Companion packages must use a separate directory from marketplace artifacts.');
    }
  }
  return { artifacts, channel };
}
