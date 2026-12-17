import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { promises as dns } from 'node:dns';
import http from 'node:http';
import net from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const here = dirname(fileURLToPath(import.meta.url));

// The API reads it as X-Companion-Version: the runner's minimum is enforced on every AI Apply route.
export async function workerVersion() {
  const pkg = JSON.parse(await readFile(join(here, 'package.json'), 'utf8'));
  return /^\d+\.\d+\.\d+$/.test(String(pkg.version || '')) ? pkg.version : '0.0.0';
}

export function configuration(env = process.env, args = process.argv.slice(2)) {
  const configuredUrl = env.AI_APPLY_API_URL?.trim();
  if (!configuredUrl) throw new Error('Set AI_APPLY_API_URL to the API that issued the connection token.');
  const api = URL.parse(configuredUrl);
  if (!api || api.username || api.password || api.href !== `${api.origin}/`) {
    throw new Error('AI_APPLY_API_URL must be an origin without credentials, path or query.');
  }
  if (api.protocol !== 'https:' && !(api.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(api.hostname))) {
    throw new Error('The API requires HTTPS (loopback HTTP is allowed for local tests).');
  }
  if (!env.AI_APPLY_TOKEN_FILE || !env.AI_APPLY_PROFILE_DIR) {
    throw new Error('Set AI_APPLY_TOKEN_FILE and AI_APPLY_PROFILE_DIR for this account.');
  }
  for (const arg of args) {
    if (!['--headed', '--resume', '--once'].includes(arg)) throw new Error('Unknown worker option.');
  }
  return {
    apiBase: api.origin,
    appBase: `${api.origin}/jobs`,
    tokenFile: resolve(env.AI_APPLY_TOKEN_FILE),
    profileDir: resolve(env.AI_APPLY_PROFILE_DIR),
    headed: args.includes('--headed'),
    resume: args.includes('--resume'),
    once: args.includes('--once'),
  };
}

const LOCAL_IMPORT_RE = /(?:^|\n)\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]\.\/([A-Za-z0-9._-]+\.js)['"]/g;

async function collectRunnerFiles(sourceDir, entryFiles) {
  const queue = [...entryFiles];
  const seen = new Set(queue);
  while (queue.length > 0) {
    const file = queue.shift();
    const content = await readFile(join(sourceDir, file), 'utf8');
    for (const match of content.matchAll(LOCAL_IMPORT_RE)) {
      const dep = match[1];
      if (!seen.has(dep)) {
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
  throw new Error(
    `Unable to locate Job Companion runner sources (checked: ${candidates.join(', ')}). ` +
      'Run the worker from a LinearBits/linear-browser-extension checkout or set LINEARBITS_BROWSER_EXTENSION_ROOT.',
  );
}

export async function prepareExtension(directory, apiBase, env = process.env) {
  const parent = dirname(directory);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const staging = `${directory}.staging-${process.pid}-${Date.now()}`;
  await mkdir(staging, { recursive: true, mode: 0o700 });
  try {
    const source = resolveJobCompanionDir(env);
    const files = await collectRunnerFiles(source, ['ai-apply.js', 'ai-apply-page.js', 'fill.js']);
    for (const file of files) {
      await copyFile(join(source, file), join(staging, file));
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

export async function bindProfile(profileDir, apiBase, token) {
  await mkdir(profileDir, { recursive: true, mode: 0o700 });
  await chmod(profileDir, 0o700);
  const binding = createHash('sha256').update(`${apiBase}\n${token}`).digest('hex');
  const file = join(profileDir, 'account-binding');
  try {
    await writeFile(file, binding, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (await readFile(file, 'utf8') !== binding) {
      throw new Error('This browser profile belongs to another connection; use a separate profile directory.');
    }
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const IPV4_HOST_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isLoopbackApiBase(apiBase) {
  const apiUrl = URL.parse(apiBase);
  return Boolean(apiUrl && LOOPBACK_HOSTS.has(apiUrl.hostname.toLowerCase()));
}

function parseDottedIPv4(host) {
  const m = IPV4_HOST_RE.exec(host);
  if (!m) return null;
  const octets = m.slice(1).map((n) => Number(n));
  return octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? octets : null;
}

function isBlockedIPv4Octets(octets, { allowLoopback = false } = {}) {
  if (!octets) return true;
  const [a, b, c, d] = octets;
  if (allowLoopback && a === 127 && b === 0 && c === 0 && d === 1) return false;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && (b === 0 || b === 168)) return true; // 192.0.0.0/24, 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking 198.18.0.0/15
  return false;
}

function expandIPv6(rawInput) {
  const stripped =
    rawInput.startsWith('[') && rawInput.endsWith(']') ? rawInput.slice(1, -1) : rawInput;
  const raw = stripped.split('%')[0].toLowerCase();
  if (!raw || !raw.includes(':')) return null;
  const halves = raw.split('::');
  if (halves.length > 2) return null;
  const parsePart = (part) => (part ? part.split(':') : []);
  const head = parsePart(halves[0]);
  const tail = halves.length === 2 ? parsePart(halves[1]) : [];
  const ipv4Tail = tail[tail.length - 1]?.includes('.')
    ? tail.pop()
    : halves.length === 1 && head[head.length - 1]?.includes('.')
      ? head.pop()
      : null;
  const v4 = ipv4Tail ? parseDottedIPv4(ipv4Tail) : null;
  if (ipv4Tail && !v4) return null;
  const words = [];
  for (const hex of head) {
    if (!/^[0-9a-f]{1,4}$/.test(hex)) return null;
    words.push(parseInt(hex, 16));
  }
  const tailWords = [];
  for (const hex of tail) {
    if (!/^[0-9a-f]{1,4}$/.test(hex)) return null;
    tailWords.push(parseInt(hex, 16));
  }
  const v4Words = v4 ? [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]] : [];
  const totalWords = words.length + tailWords.length + v4Words.length;
  if (halves.length === 1 ? totalWords !== 8 : totalWords >= 8) return null;
  return halves.length === 2
    ? [...words, ...Array(8 - totalWords).fill(0), ...tailWords, ...v4Words]
    : [...words, ...v4Words];
}

export function isBlockedIpAddress(ip, { allowLoopback = false } = {}) {
  const clean = String(ip || '').trim().toLowerCase();
  if (!clean) return true;
  const octets = parseDottedIPv4(clean);
  if (octets) return isBlockedIPv4Octets(octets, { allowLoopback });
  const expanded = expandIPv6(clean);
  if (!expanded) return true;
  if (expanded.every((w) => w === 0)) return true; // ::
  if (expanded.slice(0, 7).every((w) => w === 0) && expanded[7] === 1) {
    return !allowLoopback; // ::1
  }
  if ((expanded[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((expanded[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((expanded[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
  if (
    expanded[0] === 0x0064 &&
    expanded[1] === 0xff9b &&
    ((expanded[2] === 0 && expanded[3] === 0 && expanded[4] === 0 && expanded[5] === 0) ||
      expanded[2] === 0x0001)
  ) {
    return true;
  }
  if (expanded[0] === 0x2001 && expanded[1] === 0) return true; // Teredo 2001:0::/32
  if (expanded[0] === 0x2002) {
    return isBlockedIPv4Octets(
      [expanded[1] >> 8, expanded[1] & 0xff, expanded[2] >> 8, expanded[2] & 0xff],
      { allowLoopback: false },
    );
  }
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d), or IPv4-translated (::ffff:0:a.b.c.d)
  const isV4Mapped =
    (expanded.slice(0, 5).every((w) => w === 0) && (expanded[5] === 0xffff || expanded[5] === 0)) ||
    (expanded.slice(0, 4).every((w) => w === 0) && expanded[4] === 0xffff && expanded[5] === 0);
  if (isV4Mapped) {
    return isBlockedIPv4Octets(
      [expanded[6] >> 8, expanded[6] & 0xff, expanded[7] >> 8, expanded[7] & 0xff],
      { allowLoopback: false },
    );
  }
  return false;
}

export function isPublicWorkerTarget(rawUrl, apiBase, allowLoopback = isLoopbackApiBase(apiBase)) {
  const parsed = URL.parse(rawUrl);
  if (!parsed) return false;
  if (
    parsed.protocol === 'chrome-extension:' ||
    parsed.protocol === 'about:' ||
    parsed.protocol === 'blob:' ||
    parsed.protocol === 'data:'
  ) {
    return true;
  }
  if (parsed.origin === apiBase) return true;
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (allowLoopback && LOOPBACK_HOSTS.has(host)) return true;
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.internal')
  ) {
    return false;
  }
  if (host.includes(':') || parseDottedIPv4(host)) {
    return !isBlockedIpAddress(host, { allowLoopback });
  }
  if (!host.includes('.')) return false;
  return true;
}

function parseAuthority(authority) {
  const raw = String(authority || '').trim();
  if (!raw) return null;
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    if (end < 0) return null;
    const hostname = raw.slice(0, end + 1);
    const rest = raw.slice(end + 1);
    if (!rest.startsWith(':')) return null;
    const port = Number(rest.slice(1));
    return Number.isInteger(port) && port >= 1 && port <= 65535 ? { hostname, port } : null;
  }
  const colon = raw.lastIndexOf(':');
  if (colon <= 0) return null;
  const hostname = raw.slice(0, colon);
  const port = Number(raw.slice(colon + 1));
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? { hostname, port } : null;
}

export async function createEgressProxy({
  apiBase = '',
  allowLoopback = isLoopbackApiBase(apiBase),
  lookup = (hostname, opts) => dns.lookup(hostname, opts),
  host = '127.0.0.1',
  port = 0,
} = {}) {
  const sockets = new Set();
  const trackSocket = (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  };

  const normalizeHost = (value) => String(value || '').trim().toLowerCase().replace(/\.+$/, '');
  const devApi = allowLoopback ? URL.parse(apiBase) : null;
  const devApiHost = devApi ? normalizeHost(devApi.hostname) : '';
  const devApiPort = devApi ? Number(devApi.port) || (devApi.protocol === 'https:' ? 443 : 80) : 0;

  // Loopback is reachable only at the configured dev API's exact host:port.
  async function resolvePublicTarget(rawHostname, port) {
    const cleaned = normalizeHost(rawHostname);
    if (!cleaned) return null;
    const allowLoopback = Boolean(devApi) && cleaned === devApiHost && port === devApiPort;
    const unbracketed =
      cleaned.startsWith('[') && cleaned.endsWith(']') ? cleaned.slice(1, -1) : cleaned;
    const ipVersion = net.isIP(unbracketed);
    if (ipVersion) {
      if (isBlockedIpAddress(unbracketed, { allowLoopback })) return null;
      return { address: unbracketed, family: ipVersion };
    }
    if (allowLoopback && LOOPBACK_HOSTS.has(cleaned)) {
      const records = await lookup(unbracketed, { all: true, verbatim: true }).catch(() => []);
      const hit = Array.isArray(records) ? records.find((r) => !isBlockedIpAddress(r.address, { allowLoopback: true })) : null;
      return hit ? { address: hit.address, family: hit.family } : { address: '127.0.0.1', family: 4 };
    }
    if (
      cleaned === 'localhost' ||
      cleaned.endsWith('.localhost') ||
      cleaned.endsWith('.local') ||
      cleaned.endsWith('.localdomain') ||
      cleaned.endsWith('.internal') ||
      !cleaned.includes('.')
    ) {
      return null;
    }
    const records = await lookup(unbracketed, { all: true, verbatim: true }).catch(() => []);
    if (!Array.isArray(records) || records.length === 0) return null;
    // Fail closed if any resolved address for this host is private/non-public (blocks split/rebinding DNS).
    for (const record of records) {
      if (!record?.address || isBlockedIpAddress(record.address, { allowLoopback })) {
        return null;
      }
    }
    return { address: records[0].address, family: records[0].family || net.isIP(records[0].address) || 4 };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const target = URL.parse(req.url || '');
      // Plaintext HTTP egress is forbidden except for an explicitly configured loopback dev API.
      if (!target || target.protocol !== 'http:' || !allowLoopback || target.origin !== apiBase) {
        res.writeHead(403, { Connection: 'close' });
        res.end('Forbidden');
        return;
      }
      const resolved = await resolvePublicTarget(target.hostname, Number(target.port) || 80);
      if (!resolved) {
        res.writeHead(403, { Connection: 'close' });
        res.end('Forbidden');
        return;
      }
      const headers = { ...req.headers };
      delete headers['proxy-connection'];
      delete headers['proxy-authorization'];
      const upstream = http.request(
        {
          host: resolved.address,
          port: Number(target.port) || 80,
          family: resolved.family,
          method: req.method,
          path: `${target.pathname}${target.search}`,
          headers,
        },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
          upstreamRes.pipe(res);
        },
      );
      upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502, { Connection: 'close' });
        res.end('Bad Gateway');
      });
      req.pipe(upstream);
    } catch {
      if (!res.headersSent) res.writeHead(403, { Connection: 'close' });
      res.end('Forbidden');
    }
  });

  server.on('connection', trackSocket);
  server.on('connect', async (req, clientSocket, head) => {
    trackSocket(clientSocket);
    clientSocket.on('error', () => {});
    const authority = parseAuthority(req.url);
    if (!authority) {
      clientSocket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    const resolved = await resolvePublicTarget(authority.hostname, authority.port);
    if (clientSocket.destroyed) return;
    if (!resolved) {
      clientSocket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    // Connect directly to the validated resolved IP (prevents DNS rebinding TOCTOU).
    const upstream = net.connect({
      host: resolved.address,
      port: authority.port,
      family: resolved.family,
    });
    trackSocket(upstream);
    let connected = false;
    upstream.once('connect', () => {
      if (clientSocket.destroyed) {
        upstream.destroy();
        return;
      }
      connected = true;
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    const tearDown = () => {
      if (!upstream.destroyed) upstream.destroy();
      if (!clientSocket.destroyed) clientSocket.destroy();
    };
    upstream.on('error', () => {
      if (!connected && !clientSocket.destroyed && !clientSocket.writableEnded) {
        clientSocket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
      }
      tearDown();
    });
    clientSocket.on('close', tearDown);
    upstream.on('close', tearDown);
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => {
      server.removeListener('error', rejectListen);
      resolveListen();
    });
  });
  server.unref();
  const addr = server.address();
  const serverUrl = `http://${host}:${addr.port}`;
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    for (const socket of sockets) {
      try {
        socket.destroy();
      } catch {
        // Ignore socket destroy errors.
      }
    }
    sockets.clear();
    await new Promise((resolveClose) => server.close(() => resolveClose()));
  }
  return { server, serverUrl, port: addr.port, close };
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
  const stale = pages.filter((p) => /^https?:\/\//i.test(p.url?.() || ''));
  if (!stale.length) return 0;
  // Keep at least one blank page open so Chromium does not terminate the persistent context.
  if (pages.length <= stale.length && typeof context.newPage === 'function') {
    await context.newPage().catch(() => {});
  }
  await Promise.all(stale.map((page) => page.close?.().catch(() => {})));
  return stale.length;
}

export async function startWorker(config, chromium) {
  const token = (await readFile(config.tokenFile, 'utf8')).trim();
  if (!/^ljx_[A-Za-z0-9_-]+$/.test(token)) throw new Error('Invalid connection token file.');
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
      chromiumSandbox: true,
      proxy,
      args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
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
  let consecutiveErrors = 0;
  let exitCode = 0;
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
        consecutiveErrors += 1;
        logError(`AI Apply worker transient disconnect (${consecutiveErrors}/${maxConsecutiveErrors}); retrying.`);
        if (config.once) {
          exitCode = 1;
          break;
        }
        if (consecutiveErrors >= maxConsecutiveErrors) {
          throw error;
        }
        const waitMs = Math.min(maxBackoffMs, backoffBaseMs * 2 ** Math.min(6, consecutiveErrors - 1));
        try {
          await delay(waitMs, undefined, { signal: stopSignal });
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
      if (outcome === 'timeout') {
        const proc = worker.context?.browser?.()?.process?.();
        try {
          proc?.kill?.('SIGKILL');
        } catch {
          // Ignore force-kill errors.
        }
      }
    } finally {
      closeTimer.cancel();
    }
  }
  return { exitCode };
}

async function main() {
  const config = configuration();
  const { chromium } = await import('playwright');
  const worker = await startWorker(config, chromium);
  let shuttingDown = false;
  const stopController = new AbortController();
  const stop = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopController.abort();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const { exitCode } = await runWorkerLoop(worker, config, { stopSignal: stopController.signal });
    if (exitCode) process.exitCode = exitCode;
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    console.error('AI Apply worker stopped; check configuration, browser installation and API availability.');
    process.exitCode = 1;
  });
}
