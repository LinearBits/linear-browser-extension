// Bundled before npm install. Edit in linear-bits/scripts/portable and run sync.mjs --write.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

export function gitEnv(environment = process.env) {
  const env = { ...environment };
  for (const key of Object.keys(env)) {
    if (
      /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|SHALLOW_FILE|QUARANTINE_PATH|CONFIG)$/.test(
        key,
      )
    ) {
      delete env[key];
    }
  }
  return env;
}

export function useSiblingWorktree(directory, source, environment, checkHostCheckout) {
  try {
    checkHostCheckout(directory, source, environment);
    return true;
  } catch (mismatch) {
    const options = { cwd: directory, env: gitEnv(environment), encoding: 'utf8' };
    const edits = spawnSync('git', ['status', '--porcelain', '--', ...source.sparse], options);
    if (edits.status !== 0 || edits.stdout.trim()) throw mismatch;
    const pin = spawnSync('git', ['cat-file', '-e', source.revision + '^{commit}'], options);
    if (pin.status !== 0) throw mismatch;
    return false;
  }
}

export function installBundle(source, stage, git, environment) {
  const { url, sha256, commit } = source.bundle;
  const local = environment.LINEARBITS_SOURCE_BUNDLE;
  const bytes = local
    ? readFileSync(local)
    : execFileSync(
        'curl',
        [
          '--disable',
          '--fail',
          '--silent',
          '--show-error',
          '--location',
          '--proto',
          '=https',
          '--retry',
          '2',
          '--max-time',
          '90',
          url,
        ],
        { maxBuffer: 8 * 1024 * 1024 },
      );
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw new Error('Unexpected LinearBits SDK bundle checksum.');
  }
  const file = join(stage, '.git', 'sdk.bundle');
  writeFileSync(file, bytes);
  git('bundle', 'unbundle', file);
  writeFileSync(join(stage, '.git', 'info', 'exclude'), '/packages/*/dist/\n');
  git('checkout', '--quiet', '--detach', commit);
  rmSync(file);
}

function checkout(source, stage, environment) {
  const remote = environment[source.remoteEnv] || source.remote;
  const { LINEARBITS_SOURCE_TOKEN: token, ...env } = gitEnv(environment);
  env.GIT_TERMINAL_PROMPT = '0';
  const options = [];
  if (token && remote === source.remote) {
    env.LINEARBITS_SOURCE_AUTH_HEADER = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
    options.push(`--config-env=http.${source.remote}.extraheader=LINEARBITS_SOURCE_AUTH_HEADER`);
  }
  const git = (...args) => {
    const result = spawnSync('git', [...options, ...args], { cwd: stage, env, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(`git ${args[0]} failed while preparing ${source.name}.`);
  };
  git('init', '--quiet');
  if (source.bundle && !environment[source.remoteEnv])
    return installBundle(source, stage, git, environment);
  git('remote', 'add', 'origin', remote);
  git('config', 'remote.origin.promisor', 'true');
  git('config', 'remote.origin.partialclonefilter', 'blob:none');
  git('sparse-checkout', 'set', ...source.sparse);
  git(
    'fetch',
    '--quiet',
    '--no-tags',
    '--depth=1',
    '--filter=blob:none',
    'origin',
    source.revision,
  );
  git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
}

export function installPinnedSource(
  source,
  target,
  environment,
  { verify, unpack, replace = false, hasRequired },
) {
  mkdirSync(dirname(target), { recursive: true });
  const stage = mkdtempSync(join(dirname(target), `.${source.name}-build-`));
  const ready = (dir) =>
    hasRequired
      ? hasRequired(dir, source.required)
      : source.required.every((file) => existsSync(join(dir, file)));
  try {
    if (unpack) unpack(stage);
    else checkout(source, stage, environment);
    verify(stage, source);
    if (!ready(stage))
      throw new Error(`Pinned ${source.name} revision is missing required packages.`);
    const previous = replace && existsSync(target) ? `${stage}.previous` : null;
    if (previous) renameSync(target, previous);
    try {
      renameSync(stage, target);
    } catch (error) {
      if (previous && !existsSync(target)) {
        renameSync(previous, target);
        throw error;
      }
      try {
        if (!ready(target)) throw error;
        verify(target, source);
      } catch (cause) {
        if (!previous) throw cause;
        throw new Error(
          `Competing checkout failed verification. Previous cache preserved at ${previous}`,
          { cause },
        );
      }
    }
    if (previous) rmSync(previous, { recursive: true, force: true });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
