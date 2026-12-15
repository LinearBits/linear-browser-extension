import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Recreate Git's blob and tree IDs without a checkout or index in a release archive.
function sourceObject(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() && !stat.isDirectory()) throw new Error(`Unexpected source entry: ${path}`);
  const kind = stat.isDirectory() ? 'tree' : 'blob';
  const bytes = stat.isFile() ? readFileSync(path) : Buffer.concat(
    readdirSync(path, { withFileTypes: true })
      .map((entry) => ({ entry, key: Buffer.from(entry.name + (entry.isDirectory() ? '/' : '')) }))
      .sort((a, b) => a.key.compare(b.key))
      .flatMap(({ entry }) => {
        const child = join(path, entry.name);
        const mode = entry.isDirectory() ? '40000' : (lstatSync(child).mode & 0o100) ? '100755' : '100644';
        return [Buffer.from(`${mode} ${entry.name}\0`), sourceObject(child)];
      }),
  );
  return createHash('sha1').update(`${kind} ${bytes.length}\0`).update(bytes).digest();
}

function verifySourceObjects(directory, source) {
  if (!source.objects) {
    if (/^[0-9a-f]{40}$/.test(source.revision)) return;
    throw new Error('A branch source requires pinned Git objects.');
  }
  for (const path of source.sparse) {
    const actual = sourceObject(join(directory, path)).toString('hex');
    if (actual !== source.objects[path]) {
      throw new Error(`Source mismatch for ${path} in ${directory}. Use a matching sibling checkout or refresh the source pins.`);
    }
  }
}

async function unpackSource(archive, stage, file) {
  let bytes;
  if (file) {
    bytes = readFileSync(file);
  } else {
    const response = await fetch(archive.url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`Recording tools download failed (HTTP ${response.status}).`);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (createHash('sha256').update(bytes).digest('hex') !== archive.sha256) {
    throw new Error('Recording tools archive SHA-256 mismatch.');
  }
  execFileSync('tar', ['-xzf', '-', '-C', stage], { input: bytes });
}

export async function prepareSource(source, root, environment = process.env) {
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
    if (source.archive && !environment[source.remoteEnv] && !token) {
      await unpackSource(source.archive, stage, environment.LINEARBITS_SOURCE_ARCHIVE);
    } else {
      git('init', '--quiet');
      git('remote', 'add', 'origin', remote);
      git('config', 'remote.origin.promisor', 'true');
      git('config', 'remote.origin.partialclonefilter', 'blob:none');
      git('sparse-checkout', 'set', ...source.sparse);
      git('fetch', '--quiet', '--no-tags', '--depth=1', '--filter=blob:none', 'origin', source.revision);
      git('checkout', '--quiet', '--detach', 'FETCH_HEAD');
    }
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
  for (const source of sources) await prepareSource(source, root);
}
