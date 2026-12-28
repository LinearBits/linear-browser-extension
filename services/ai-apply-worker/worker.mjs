import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createEgressProxy,
  isBlockedIpAddress,
  isLoopbackApiBase,
  isPublicWorkerTarget,
} from './egress-proxy.mjs';

export { createEgressProxy, isBlockedIpAddress, isLoopbackApiBase, isPublicWorkerTarget };

const here = dirname(fileURLToPath(import.meta.url));

/** A setup problem the operator can fix, worded for the terminal. */
class WorkerSetupError extends Error {}

/** Chromium exited: no retry can bring this context back. */
class BrowserClosedError extends Error {
  constructor() {
    super('The worker browser closed.');
    this.name = 'BrowserClosedError';
  }
}

// The API reads it as X-Companion-Version: the runner's minimum is enforced on every AI Apply route.
export async function workerVersion() {
  const pkg = JSON.parse(await readFile(join(here, 'package.json'), 'utf8'));
  return /^\d+\.\d+\.\d+$/.test(String(pkg.version || '')) ? pkg.version : '0.0.0';
}

export function configuration(env = process.env, args = process.argv.slice(2)) {
  const configuredUrl = env.AI_APPLY_API_URL?.trim();
  if (!configuredUrl) throw new WorkerSetupError('Set AI_APPLY_API_URL to the API that issued the connection token.');
  const api = URL.parse(configuredUrl);
  if (!api || api.username || api.password || api.href !== `${api.origin}/`) {
    throw new WorkerSetupError('AI_APPLY_API_URL must be an origin without credentials, path or query.');
  }
  if (api.protocol !== 'https:' && !(api.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(api.hostname))) {
    throw new WorkerSetupError('The API requires HTTPS (loopback HTTP is allowed for local tests).');
  }
  const tokenFile = env.AI_APPLY_TOKEN_FILE?.trim();
  const profileDir = env.AI_APPLY_PROFILE_DIR?.trim();
  if (!tokenFile || !profileDir) {
    throw new WorkerSetupError('Set AI_APPLY_TOKEN_FILE and AI_APPLY_PROFILE_DIR for this account.');
  }
  for (const arg of args) {
    if (!['--headed', '--resume', '--once'].includes(arg)) {
      throw new WorkerSetupError(`Unknown worker option: ${arg}. Use --headed, --resume or --once.`);
    }
  }
  return {
    apiBase: api.origin,
    appBase: `${api.origin}/jobs`,
    tokenFile: resolve(tokenFile),
    profileDir: resolve(profileDir),
    headed: args.includes('--headed'),
    resume: args.includes('--resume'),
    once: args.includes('--once'),
  };
}

const LOCAL_SPEC_RE =
  /(?:^|[^\w$])(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?['"](\.[^'"]+\.js)['"]|\bimport\s*\(\s*['"](\.[^'"]+\.js)['"]\s*\)/g;

function normalizeRunnerRel(fromFile, spec) {
  const fromDir = dirname(fromFile).replace(/\\/g, '/');
  const joined = (fromDir === '.' ? spec : `${fromDir}/${spec}`).replace(/\\/g, '/');
  const parts = [];
  for (const part of joined.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.length ? parts.join('/') : null;
}

async function collectRunnerFiles(sourceDir, entryFiles) {
  const queue = [...entryFiles];
  const seen = new Set(queue);
  while (queue.length > 0) {
    const file = queue.shift();
    const content = await readFile(join(sourceDir, file), 'utf8');
    for (const match of content.matchAll(LOCAL_SPEC_RE)) {
      const dep = normalizeRunnerRel(file, match[1] || match[2]);
      if (dep && !seen.has(dep)) {
        seen.add(dep);
        queue.push(dep);
      }
    }
  }
  return [...seen];
}

export function resolveJobCompanionDir(env = process.env) {
  const explicit = env.LINEARBITS_JOB_COMPANION_DIR?.trim()
    ? [resolve(env.LINEARBITS_JOB_COMPANION_DIR.trim())]
    : env.LINEARBITS_BROWSER_EXTENSION_ROOT?.trim()
      ? [join(resolve(env.LINEARBITS_BROWSER_EXTENSION_ROOT.trim()), 'extensions/job-companion')]
      : null;
  const candidates = explicit ?? [
    join(here, '.release-deps/linear-browser-extension/extensions/job-companion'),
    resolve(here, '../../extensions/job-companion'),
    '/linear-browser-extension/extensions/job-companion',
  ];

  for (const dir of candidates) {
    if (existsSync(join(dir, 'ai-apply.js'))) {
      return dir;
    }
  }
  if (!explicit) {
    try {
      return dirname(fileURLToPath(import.meta.resolve('@linearbits/extension-job-companion/ai-apply.js')));
    } catch {
      // Fall through to the descriptive error below.
    }
  }
  throw new WorkerSetupError(
    `Unable to locate Job Companion runner sources (checked: ${candidates.join(', ')}). ` +
      'Run the worker from a LinearBits/linear-browser-extension checkout or set LINEARBITS_BROWSER_EXTENSION_ROOT.',
  );
}

export async function prepareExtension(directory, apiBase, env = process.env) {
  const parent = dirname(directory);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  // A worker killed while staging leaves its copy behind; only one worker owns this profile.
  const stagingPrefix = `${basename(directory)}.staging-`;
  for (const name of await readdir(parent)) {
    if (name.startsWith(stagingPrefix)) await rm(join(parent, name), { recursive: true, force: true });
  }
  const staging = `${directory}.staging-${process.pid}-${Date.now()}`;
  await mkdir(staging, { recursive: true, mode: 0o700 });
  try {
    const source = resolveJobCompanionDir(env);
    const files = await collectRunnerFiles(source, ['ai-apply.js', 'ai-apply-page.js', 'fill.js']);
    for (const file of files) {
      const dest = join(staging, file);
      await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
      await copyFile(join(source, file), dest);
    }
    await copyFile(join(here, 'extension-worker.js'), join(staging, 'extension-worker.js'));
    await writeFile(join(staging, 'manifest.json'), JSON.stringify({
      manifest_version: 3,
      name: 'LinearBits single-account apply worker',
      version: await workerVersion(),
      permissions: ['storage', 'tabs', 'scripting'],
      host_permissions: [...new Set(['https://*/*', `${apiBase}/*`])],
      background: { service_worker: 'extension-worker.js', type: 'module' },
    }));
    await rm(directory, { recursive: true, force: true });
    await rename(staging, directory);
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

const PROFILE_BOUND_MESSAGE =
  'This browser profile belongs to another connection; set AI_APPLY_PROFILE_DIR to a new directory for this token.';

export async function bindProfile(profileDir, apiBase, token) {
  try {
    await mkdir(profileDir, { recursive: true, mode: 0o700 });
    await chmod(profileDir, 0o700);
  } catch (error) {
    throw new WorkerSetupError(
      `Cannot use the profile directory ${profileDir} (${error.code}). Set AI_APPLY_PROFILE_DIR to a directory this user can write to.`,
    );
  }
  const binding = createHash('sha256').update(`${apiBase}\n${token}`).digest('hex');
  const file = join(profileDir, 'account-binding');
  try {
    await writeFile(file, binding, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const saved = await readFile(file, 'utf8');
    if (saved === binding) return;
    // A crash or a full disk mid-write leaves the start of this same hash, not another account's.
    if (!binding.startsWith(saved)) throw new WorkerSetupError(PROFILE_BOUND_MESSAGE);
    // Without a saved hash, only a profile no browser has used yet is safe to claim.
    if (!saved && existsSync(join(profileDir, 'browser'))) throw new WorkerSetupError(PROFILE_BOUND_MESSAGE);
    await writeFile(file, binding, { mode: 0o600 });
  }
}

function unrefTimeout(ms, value) {
  let timer;
  const promise = new Promise((resolve) => {
    timer = setTimeout(() => resolve(value), ms);
    timer.unref?.();
  });
  return { promise, cancel: () => clearTimeout(timer) };
}

export async function pruneStalePages(context, status) {
  if (!context || typeof context.pages !== 'function' || status?.busy || status?.halted) return 0;
  const pages = context.pages().filter((p) => !p.isClosed?.());
  let keptBlank = false;
  const stale = [];
  for (const page of pages) {
    const rawUrl = String(page.url?.() || '').trim();
    if (/^chrome-extension:/i.test(rawUrl)) continue;
    if (!rawUrl || /^about:blank(?:[?#]|$)/i.test(rawUrl)) {
      if (!keptBlank) {
        keptBlank = true;
        continue;
      }
    }
    stale.push(page);
  }
  if (!stale.length) return 0;
  // Keep at least one blank page open so Chromium does not terminate the persistent context.
  if (!keptBlank && pages.length <= stale.length && typeof context.newPage === 'function') {
    await context.newPage().catch(() => {});
  }
  await Promise.all(stale.map((page) => page.close?.().catch(() => {})));
  return stale.length;
}

async function readToken(file) {
  let text;
  try {
    text = await readFile(file, 'utf8');
    if (process.platform !== 'win32' && (await stat(file)).mode & 0o077) {
      console.warn(`Other users on this machine can read the connection token. Run: chmod 600 ${file}`);
    }
  } catch (error) {
    throw new WorkerSetupError(`Cannot read the connection token file ${file} (${error.code}).`);
  }
  const token = text.trim();
  if (!/^ljx_[A-Za-z0-9_-]+$/.test(token)) {
    throw new WorkerSetupError(
      `Invalid connection token file ${file}. Save only the key that starts with ljx_ in it.`,
    );
  }
  return token;
}

export async function startWorker(config, chromium) {
  const token = await readToken(config.tokenFile);
  await bindProfile(config.profileDir, config.apiBase, token);
  const extensionDir = join(config.profileDir, 'runner-extension');
  await prepareExtension(extensionDir, config.apiBase);
  const allowLoopback = isLoopbackApiBase(config.apiBase);
  const egressProxy = await createEgressProxy({ apiBase: config.apiBase, allowLoopback });
  const apiUrl = URL.parse(config.apiBase);
  const proxy = {
    server: egressProxy.serverUrl,
    // Disable Chromium's implicit loopback proxy bypass (`<-loopback>`); bypass only an explicit loopback dev API.
    bypass: allowLoopback && apiUrl ? `${apiUrl.host},<-loopback>` : '<-loopback>',
  };
  let context = null;
  try {
    context = await chromium.launchPersistentContext(join(config.profileDir, 'browser'), {
      channel: 'chromium',
      headless: !config.headed,
      // Playwright keeps every accepted download on disk until the browser closes.
      acceptDownloads: false,
      chromiumSandbox: true,
      // Playwright would close Chromium before the runner can stop cleanly.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      proxy,
      args: [
        `--disable-extensions-except=${extensionDir}`,
        `--load-extension=${extensionDir}`,
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--disable-quic',
      ],
    });
    // Auto-dismiss unexpected JS alert/confirm/prompt/beforeunload dialogs so page scripts never deadlock.
    const attachDialogGuard = (page) => {
      page?.on?.('dialog', (dialog) => {
        void dialog.dismiss().catch(() => {});
      });
    };
    for (const existingPage of context.pages?.() || []) attachDialogGuard(existingPage);
    context.on?.('page', attachDialogGuard);

    if (typeof context.route === 'function') {
      await context.route('**/*', async (route) => {
        try {
          if (isPublicWorkerTarget(route.request().url(), config.apiBase, allowLoopback)) {
            await route.continue();
          } else {
            await route.abort('blockedbyclient');
          }
        } catch {
          // Ignore target/page/context closed errors while fulfilling in-flight routes.
        }
      });
    }
  } catch (error) {
    if (context) {
      await context.unrouteAll?.({ behavior: 'ignoreErrors' }).catch(() => {});
      await context.close?.().catch(() => {});
    }
    await egressProxy.close().catch(() => {});
    throw error;
  }

  let browserClosed = false;
  context.on?.('close', () => {
    browserClosed = true;
  });

  const rawClose = typeof context.close === 'function' ? context.close.bind(context) : null;
  let closePromise = null;
  const close = () => {
    if (!closePromise) {
      closePromise = (async () => {
        await context.unrouteAll?.({ behavior: 'ignoreErrors' }).catch(() => {});
        if (rawClose) await rawClose().catch(() => {});
        await egressProxy.close().catch(() => {});
      })();
    }
    return closePromise;
  };
  if (rawClose) {
    context.close = close;
  }

  const settings = { apiBase: config.apiBase, appBase: config.appBase, connectionToken: token };
  const isRunnerWorker = (item) => {
    const url = URL.parse(item.url());
    return url?.protocol === 'chrome-extension:' && url.pathname === '/extension-worker.js';
  };
  async function control(
    command,
    {
      waitForWorkerMs = 30_000,
      evaluateTimeoutMs = command === 'stop' ? 10_000 : 10 * 60_000,
      signal,
    } = {},
  ) {
    if (signal?.aborted) {
      const err = new Error('Worker control aborted.');
      err.name = 'AbortError';
      throw err;
    }
    if (browserClosed) throw new BrowserClosedError();
    let worker = context.serviceWorkers().find(isRunnerWorker);
    if (!worker) {
      const deadline = new AbortController();
      const onAbort = () => deadline.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      const waitPromise = context.waitForEvent('serviceworker', {
        predicate: isRunnerWorker,
        timeout: waitForWorkerMs,
      });
      // Avoid unhandled rejection if abort/delay wins the race before context.close().
      waitPromise.catch(() => {});
      try {
        worker = await Promise.race([
          waitPromise,
          delay(waitForWorkerMs, undefined, { signal: deadline.signal }).then(() => null),
        ]);
      } catch (error) {
        if (signal?.aborted) {
          const err = new Error('Worker control aborted.');
          err.name = 'AbortError';
          throw err;
        }
        throw error;
      } finally {
        signal?.removeEventListener('abort', onAbort);
        deadline.abort();
      }
    }
    if (!worker) throw new Error('Runner service worker unavailable.');
    const evalPromise = Promise.resolve(
      worker.evaluate(
        async (value) => {
          await globalThis.workerControl('configure', value.settings);
          return globalThis.workerControl(value.command);
        },
        { command, settings },
      ),
    );
    // Avoid unhandled rejection if timeout/abort wins the race.
    evalPromise.catch(() => {});
    const raceEntries = [evalPromise];
    const evalTimeout = unrefTimeout(evaluateTimeoutMs, Symbol.for('eval-timeout'));
    raceEntries.push(
      evalTimeout.promise.then(() => {
        throw new Error(`Runner service worker timed out on ${command}.`);
      }),
    );
    let abortCleanup = () => {};
    if (signal) {
      raceEntries.push(
        new Promise((_, reject) => {
          const onAbort = () => {
            const err = new Error('Worker control aborted.');
            err.name = 'AbortError';
            reject(err);
          };
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort, { once: true });
          abortCleanup = () => signal.removeEventListener('abort', onAbort);
        }),
      );
    }
    try {
      return await Promise.race(raceEntries);
    } finally {
      evalTimeout.cancel();
      abortCleanup();
    }
  }
  return { context, control, close, proxyUrl: egressProxy.serverUrl };
}

export async function runWorkerLoop(
  worker,
  config,
  {
    stopSignal,
    pollMs = 5_000,
    backoffBaseMs = 1_000,
    maxBackoffMs = 60_000,
    maxConsecutiveErrors = 10,
    stopTimeoutMs = 6_000,
    closeTimeoutMs = 5_000,
    log = (line) => console.log(line),
    logError = (line) => console.error(line),
  } = {},
) {
  let previous = '';
  let lastRunId = null;
  let consecutiveErrors = 0;
  let exitCode = 0;
  let closeTimedOut = false;
  const isStopped = () => Boolean(stopSignal?.aborted);
  try {
    let command = config.resume ? 'resume' : 'tick';
    while (!isStopped()) {
      let status;
      try {
        status = await worker.control(command, { signal: stopSignal });
        consecutiveErrors = 0;
      } catch (error) {
        if (isStopped() || error?.name === 'AbortError') break;
        if (error?.name === 'BrowserClosedError') throw error;
        consecutiveErrors += 1;
        logError(`AI Apply worker transient disconnect (${consecutiveErrors}/${maxConsecutiveErrors}); retrying.`);
        if (config.once) {
          exitCode = 1;
          break;
        }
        if (consecutiveErrors >= maxConsecutiveErrors) {
          throw error;
        }
        const retryMs = Math.min(maxBackoffMs, backoffBaseMs * 2 ** Math.min(6, consecutiveErrors - 1));
        try {
          await delay(retryMs, undefined, { signal: stopSignal });
        } catch (delayErr) {
          if (delayErr?.name === 'AbortError' || isStopped()) break;
          throw delayErr;
        }
        continue;
      }
      command = 'tick';
      await pruneStalePages(worker.context, status).catch(() => {});
      const summary = JSON.stringify(status);
      if (summary !== previous) log(summary);
      previous = summary;
      if (config.once) {
        if (status?.tickError) exitCode = 1;
        break;
      }
      const runId = status?.runId || null;
      const ranOne = runId !== null && runId !== lastRunId;
      lastRunId = runId;
      // Another job may be waiting; the server's pacing still decides whether it is handed out.
      if (ranOne && !status.halted && !status.pauseReason && !status.tickError) continue;
      try {
        await delay(pollMs, undefined, { signal: stopSignal });
      } catch (error) {
        if (error?.name === 'AbortError' || isStopped()) break;
        throw error;
      }
    }
  } finally {
    const stopTimer = unrefTimeout(stopTimeoutMs, undefined);
    try {
      await Promise.race([
        worker
          .control('stop', { waitForWorkerMs: 3_000, evaluateTimeoutMs: stopTimeoutMs })
          .catch(() => {}),
        stopTimer.promise,
      ]);
    } finally {
      stopTimer.cancel();
    }
    const closeTimer = unrefTimeout(closeTimeoutMs, 'timeout');
    try {
      const closeTarget =
        typeof worker.close === 'function'
          ? worker.close()
          : (async () => {
              await worker.context?.unrouteAll?.({ behavior: 'ignoreErrors' }).catch(() => {});
              await worker.context?.close?.().catch(() => {});
            })();
      const outcome = await Promise.race([closeTarget.catch(() => {}), closeTimer.promise]);
      closeTimedOut = outcome === 'timeout';
    } finally {
      closeTimer.cancel();
    }
  }
  return { exitCode, closeTimedOut };
}

const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/** Runs the worker until it finishes or a stop signal arrives, at any point since launch. */
export async function runUntilSignal(config, chromium, { signals = process, ...loopOptions } = {}) {
  const stopController = new AbortController();
  const stop = () => stopController.abort();
  for (const signal of STOP_SIGNALS) signals.on(signal, stop);
  try {
    const worker = await startWorker(config, chromium);
    return await runWorkerLoop(worker, config, { ...loopOptions, stopSignal: stopController.signal });
  } finally {
    for (const signal of STOP_SIGNALS) signals.removeListener(signal, stop);
  }
}

async function main() {
  const config = configuration();
  const { chromium } = await import('playwright');
  const { exitCode, closeTimedOut } = await runUntilSignal(config, chromium);
  if (exitCode) process.exitCode = exitCode;
  // A hung Chromium keeps this process alive. Playwright kills its browser when the process exits.
  if (closeTimedOut) process.exit();
}

// Only messages written here reach the terminal: a browser error can carry page or form text.
export function failureMessage(error) {
  if (error instanceof WorkerSetupError) return error.message;
  if (error instanceof BrowserClosedError) {
    return 'The worker browser closed unexpectedly. Start the worker again with the same profile.';
  }
  const text = String(error?.message || '');
  if (error?.code === 'ERR_MODULE_NOT_FOUND') {
    return 'Playwright is not installed. Run `npm ci --prefix services/ai-apply-worker`.';
  }
  if (text.includes("Executable doesn't exist")) {
    return 'Chromium is not installed. Run `npm --prefix services/ai-apply-worker run browser:install`.';
  }
  if (/missing X server|headed browser without having a XServer/i.test(text)) {
    return '--headed needs a graphical session. Start the worker without it.';
  }
  if (text.includes('Chromium sandboxing failed')) {
    return 'The Chromium sandbox could not start. Run the worker as an ordinary user, not as root.';
  }
  if (text.includes('ProcessSingleton')) {
    return 'Another worker is using this browser profile. Stop it, or set AI_APPLY_PROFILE_DIR to another directory.';
  }
  return 'AI Apply worker stopped; check configuration, browser installation and API availability.';
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(failureMessage(error));
    process.exitCode = 1;
    // A browser that never closed would keep the failed worker running.
    setTimeout(() => process.exit(), 1_000).unref();
  });
}
