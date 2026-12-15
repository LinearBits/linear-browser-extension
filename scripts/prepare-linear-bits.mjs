import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function verifySourceObjects(directory, source) {
  if (!source.objects) {
    if (/^[0-9a-f]{40}$/.test(source.revision)) return;
    throw new Error('A branch source requires pinned Git objects.');
  }
  for (const path of source.sparse) {
    const actual = execFileSync('git', ['rev-parse', '--verify', `HEAD:${path}`], {
      cwd: directory,
      encoding: 'utf8',
    }).trim();
    if (actual !== source.objects[path]) {
      throw new Error(`Source mismatch for ${path} in ${directory}. Use a matching sibling checkout or refresh the source pins.`);
    }
  }
}

export function prepareSource(source, root, environment = process.env) {
  const ready = (directory) => source.required.every((entry) => existsSync(join(directory, entry)));

  if (environment.LINEARBITS_RECORDING_TOOLS_DIR?.trim()) {
    const direct = resolve(environment.LINEARBITS_RECORDING_TOOLS_DIR.trim());
    if (existsSync(join(direct, 'src/index.ts'))) return;
    throw new Error(`LINEARBITS_RECORDING_TOOLS_DIR is missing src/index.ts: ${direct}`);
  }
  if (environment.LINEAR_BITS_ROOT?.trim()) {
    const configured = resolve(environment.LINEAR_BITS_ROOT.trim());
    if (ready(configured)) return;
    throw new Error(`LINEAR_BITS_ROOT is missing required sources at ${configured}.`);
  }

  const sibling = resolve(root, source.siblingPath);
  if (ready(sibling)) return;

  const target = resolve(root, source.path);
  if (ready(target)) {
    verifySourceObjects(target, source);
    return;
  }
  if (existsSync(target)) {
    throw new Error(`The existing ${source.name} checkout is missing required sources at ${target}.`);
  }

  const remote = environment[source.remoteEnv] || source.remote;
  const { LINEARBITS_SOURCE_TOKEN: token, ...env } = environment;
  env.GIT_TERMINAL_PROMPT = '0';
  const gitOptions = [];
  if (token && remote === source.remote) {
    env.LINEARBITS_SOURCE_AUTH_HEADER = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
    gitOptions.push(`--config-env=http.${source.remote}.extraheader=LINEARBITS_SOURCE_AUTH_HEADER`);
  }

  mkdirSync(dirname(target), { recursive: true });
  const stage = mkdtempSync(join(dirname(target), `.${source.name}-build-`));
  const git = (...args) => {
    const result = spawnSync('git', [...gitOptions, ...args], { cwd: stage, env, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`git ${args[0]} failed while preparing ${source.name}.`);
    }
  };

  try {
    git('init', '--quiet');
    git('remote', 'add', 'origin', remote);
    git('config', 'remote.origin.promisor', 'true');
    git('config', 'remote.origin.partialclonefilter', 'blob:none');
    git('sparse-checkout', 'set', ...source.sparse);
    git('fetch', '--quiet', '--no-tags', '--depth=1', '--filter=blob:none', 'origin', source.revision);
    git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
    verifySourceObjects(stage, source);
    if (!ready(stage)) {
      throw new Error(`The pinned ${source.name} revision is missing required recording-tools sources.`);
    }
    try {
      renameSync(stage, target);
    } catch (error) {
      if (!ready(target)) throw error;
      verifySourceObjects(target, source);
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const sources = JSON.parse(readFileSync(new URL('./source-revisions.json', import.meta.url), 'utf8'));
  for (const source of sources) prepareSource(source, root);
}
