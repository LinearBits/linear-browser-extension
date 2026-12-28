import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  bindProfile,
  configuration,
  createEgressProxy,
  failureMessage,
  isBlockedIpAddress,
  isPublicWorkerTarget,
  prepareExtension,
  pruneStalePages,
  resolveJobCompanionDir,
  runUntilSignal,
  runWorkerLoop,
  startWorker,
} from './worker.mjs';

test('rejects credential-bearing and remote plaintext API origins', () => {
  const env = { AI_APPLY_TOKEN_FILE: '/tmp/token', AI_APPLY_PROFILE_DIR: '/tmp/profile' };
  for (const url of ['http://example.com', 'https://secret@example.com', 'https://example.com/api', 'https://example.com/?token=x']) {
    assert.throws(() => configuration({ ...env, AI_APPLY_API_URL: url }, []));
  }
  assert.throws(() => configuration(env, []), /Set AI_APPLY_API_URL/);
  assert.equal(configuration({ ...env, AI_APPLY_API_URL: 'https://learn.example.test' }, []).apiBase, 'https://learn.example.test');
  assert.equal(configuration({ ...env, AI_APPLY_API_URL: 'http://127.0.0.1:9000' }, ['--once']).once, true);
});

test('isolates account connections and builds from the shared runner source', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-test-'));
  try {
    await bindProfile(dir, 'https://linearbits.com', 'ljx_test');
    await bindProfile(dir, 'https://linearbits.com', 'ljx_test');
    await assert.rejects(bindProfile(dir, 'https://linearbits.com', 'ljx_other'), /another connection.*AI_APPLY_PROFILE_DIR/);
    await assert.rejects(bindProfile(dir, 'https://other.test', 'ljx_test'), /another connection/);
    await prepareExtension(join(dir, 'extension'), 'https://linearbits.com');
    const manifest = JSON.parse(await readFile(join(dir, 'extension/manifest.json')));
    assert.equal(manifest.background.type, 'module');
    const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url)));
    assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
    assert.equal(manifest.version, pkg.version, 'X-Companion-Version reports the worker package version');
    await readFile(join(dir, 'extension/ai-apply-controls.js'), 'utf8');
    const aiApplySource = await readFile(join(dir, 'extension/ai-apply.js'), 'utf8');
    assert.equal(aiApplySource,
      await readFile(join(resolveJobCompanionDir(), 'ai-apply.js'), 'utf8'));
    for (const match of aiApplySource.matchAll(/(?:^|\n)\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]\.\/([A-Za-z0-9._-]+\.js)['"]/g)) {
      const depContent = await readFile(join(dir, 'extension', match[1]), 'utf8');
      assert.ok(depContent.length > 0, `expected relative dependency ${match[1]} to be staged`);
    }
    assert.ok(!(await readFile(join(dir, 'account-binding'), 'utf8')).includes('ljx_test'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('resolveJobCompanionDir honors explicit overrides and rejects missing directories', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-resolve-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const extDir = join(dir, 'extensions/job-companion');
  await import('node:fs/promises').then(({ mkdir }) => mkdir(extDir, { recursive: true }));
  await writeFile(join(extDir, 'ai-apply.js'), 'export {};\n');

  assert.equal(resolveJobCompanionDir({ LINEARBITS_JOB_COMPANION_DIR: extDir }), extDir);
  assert.equal(resolveJobCompanionDir({ LINEARBITS_BROWSER_EXTENSION_ROOT: dir }), extDir);
  assert.throws(
    () => resolveJobCompanionDir({ LINEARBITS_BROWSER_EXTENSION_ROOT: join(dir, 'missing') }),
    /Unable to locate Job Companion runner sources/,
  );
});

test('prepareExtension collects side-effect and named imports without swallowing statements', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-imports-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const extDir = join(dir, 'ext');
  const outDir = join(dir, 'out');
  await mkdir(extDir, { recursive: true });
  await writeFile(
    join(extDir, 'ai-apply.js'),
    "// import './fake-comment.js';\n/* export * from './fake-block.js'; */\nconst apiUrl = 'https://example.com'; import './after-url.js';\nconst urlRe = /https:\\/\\//; import './after-regex.js';\nconst slashRe = /\\/*/; import './after-slash-regex.js';\nconst code = \"import './fake-in-string.js';\";\nconst msg = `please import './fake-template.js'`;\nfoo.import('./fake-member.js');\nconst x = obj.export\n  from './fake-obj-export.js';\nimport './side-effect.js';\nimport'./nospace.js';\nimport{compact}from'./compact.js';\nexport{compact}from'./reexport.js';\nimport {\n  helper,\n} from'./named-dep.js';\nhelper();\n",
  );
  await writeFile(join(extDir, 'ai-apply-page.js'), 'export {};\n');
  await writeFile(join(extDir, 'fill.js'), 'export {};\n');
  await writeFile(join(extDir, 'after-url.js'), 'export const afterUrl = true;\n');
  await writeFile(join(extDir, 'after-regex.js'), 'export const afterRegex = true;\n');
  await writeFile(join(extDir, 'after-slash-regex.js'), 'export const afterSlashRegex = true;\n');
  await writeFile(join(extDir, 'compact.js'), 'export const compact = true;\n');
  await writeFile(join(extDir, 'reexport.js'), 'export const reexport = true;\n');
  await writeFile(join(extDir, 'side-effect.js'), 'export const loaded = true;\n');
  await writeFile(join(extDir, 'nospace.js'), 'export const ns = true;\n');
  await writeFile(join(extDir, 'named-dep.js'), 'export function helper() {}\n');

  await prepareExtension(outDir, 'https://linearbits.com', {
    LINEARBITS_JOB_COMPANION_DIR: extDir,
  });
  assert.match(await readFile(join(outDir, 'after-url.js'), 'utf8'), /afterUrl/);
  assert.match(await readFile(join(outDir, 'after-regex.js'), 'utf8'), /afterRegex/);
  assert.match(await readFile(join(outDir, 'after-slash-regex.js'), 'utf8'), /afterSlashRegex/);
  assert.match(await readFile(join(outDir, 'compact.js'), 'utf8'), /compact/);
  assert.match(await readFile(join(outDir, 'reexport.js'), 'utf8'), /reexport/);
  assert.match(await readFile(join(outDir, 'side-effect.js'), 'utf8'), /loaded/);
  assert.match(await readFile(join(outDir, 'nospace.js'), 'utf8'), /ns/);
  assert.match(await readFile(join(outDir, 'named-dep.js'), 'utf8'), /helper/);
});

test('waits for the runner service worker when other app workers are present', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tokenFile = join(dir, 'token');
  await writeFile(tokenFile, 'ljx_test', { mode: 0o600 });
  const appWorker = { url: () => 'https://learn.example.test/extension-worker.js' };
  const runnerWorker = {
    url: () => 'chrome-extension://test/extension-worker.js',
    async evaluate(_script, { command }) {
      return command;
    },
  };
  const context = {
    serviceWorkers: () => [appWorker],
    async waitForEvent(event, { predicate }) {
      assert.equal(event, 'serviceworker');
      assert.equal(predicate(appWorker), false);
      assert.equal(predicate(runnerWorker), true);
      return runnerWorker;
    },
  };
  const worker = await startWorker(
    { apiBase: 'https://learn.example.test', profileDir: join(dir, 'profile'), tokenFile },
    { launchPersistentContext: async () => context },
  );
  assert.equal(await worker.control('tick'), 'tick');
});

test('a stop signal while the browser starts still closes it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-signal-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tokenFile = join(dir, 'token');
  await writeFile(tokenFile, 'ljx_test', { mode: 0o600 });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    const signals = new EventEmitter();
    const commands = [];
    let closed = 0;
    const runner = {
      url: () => 'chrome-extension://test/extension-worker.js',
      evaluate: async (_fn, { command }) => commands.push(command),
    };
    await runUntilSignal(
      { apiBase: 'https://learn.example.test', profileDir: join(dir, 'profile'), tokenFile, once: true },
      {
        launchPersistentContext: async () => {
          signals.emit(signal);
          return { serviceWorkers: () => [runner], close: async () => (closed += 1) };
        },
      },
      { signals, log: () => {} },
    );
    assert.deepEqual(commands, ['stop'], signal);
    assert.equal(closed, 1, signal);
    assert.equal(signals.eventNames().length, 0);
  }
});

test('strips restore-last-session, enforces SSRF route blocking, and bounds missing-worker control', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tokenFile = join(dir, 'token');
  await writeFile(tokenFile, 'ljx_test', { mode: 0o600 });

  let capturedLaunchOptions;
  let routeHandler;
  const context = {
    serviceWorkers: () => [],
    async waitForEvent() {
      return new Promise(() => {});
    },
    async route(_pattern, fn) {
      routeHandler = fn;
    },
  };
  const worker = await startWorker(
    { apiBase: 'https://learn.example.test', profileDir: join(dir, 'profile'), tokenFile },
    {
      launchPersistentContext: async (_dir, opts) => {
        capturedLaunchOptions = opts;
        return context;
      },
    },
  );
  assert.ok(!capturedLaunchOptions.args.includes('--restore-last-session'));
  for (const option of ['handleSIGINT', 'handleSIGTERM', 'handleSIGHUP'])
    assert.equal(capturedLaunchOptions[option], false, `${option} is left to the worker`);
  assert.equal(typeof routeHandler, 'function');

  const checkRoute = async (url) => {
    let outcome = '';
    await routeHandler({
      request: () => ({ url: () => url }),
      continue: () => {
        outcome = 'continue';
      },
      abort: (reason) => {
        outcome = `abort:${reason}`;
      },
    });
    return outcome;
  };
  assert.equal(await checkRoute('https://learn.example.test/api/extension/v1/status'), 'continue');
  assert.equal(await checkRoute('https://careers.acme.test/apply'), 'continue');
  assert.equal(await checkRoute('https://169.254.169.254/latest/meta-data/'), 'abort:blockedbyclient');
  assert.equal(await checkRoute('https://127.0.0.1:8080/admin'), 'abort:blockedbyclient');
  assert.equal(await checkRoute('http://careers.acme.test/apply'), 'abort:blockedbyclient');

  let loopbackRouteHandler;
  await startWorker(
    { apiBase: 'http://127.0.0.1:4321', profileDir: join(dir, 'profile-loopback'), tokenFile },
    {
      launchPersistentContext: async () => ({
        serviceWorkers: () => [],
        async waitForEvent() {
          return new Promise(() => {});
        },
        async route(_pattern, fn) {
          loopbackRouteHandler = fn;
        },
      }),
    },
  );
  const checkLoopbackRoute = async (url) => {
    let outcome = '';
    await loopbackRouteHandler({
      request: () => ({ url: () => url }),
      continue: () => {
        outcome = 'continue';
      },
      abort: (reason) => {
        outcome = `abort:${reason}`;
      },
    });
    return outcome;
  };
  assert.equal(await checkLoopbackRoute('https://127.0.0.1:9443/apply'), 'continue');
  assert.equal(await checkLoopbackRoute('https://169.254.169.254/latest/meta-data/'), 'abort:blockedbyclient');
  assert.equal(await checkLoopbackRoute('https://10.0.0.1/internal'), 'abort:blockedbyclient');

  await assert.rejects(
    () => worker.control('stop', { waitForWorkerMs: 25 }),
    /Runner service worker unavailable/,
  );
  await worker.close();
});

test('F091: isBlockedIpAddress, isPublicWorkerTarget, and createEgressProxy block private/metadata/rebound/redirect SSRF targets', async (t) => {
  // 1. Blocked IPv4 and IPv6 ranges (RFC1918, loopback, link-local, 198.18/15, CGNAT, ULA, NAT64, Teredo, 6to4, v4-mapped).
  for (const ip of [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '198.18.0.1',
    '198.19.255.254',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '64:ff9b::169.254.169.254',
    '64:ff9b:1::10.0.0.1',
    '2001:0::1',
    '2002:0a00:0001::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:0:10.0.0.5',
  ]) {
    assert.equal(isBlockedIpAddress(ip), true, `expected ${ip} to be blocked`);
  }
  assert.equal(isBlockedIpAddress('93.184.216.34'), false);
  assert.equal(isBlockedIpAddress('2606:2800:220:1:248:1893:25c8:1946'), false);

  for (const url of [
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://printer.local/apply',
    'https://host.localdomain/apply',
    'https://198.18.0.5/apply',
    'https://100.64.0.5/apply',
    'https://[64:ff9b::169.254.169.254]/latest/meta-data/',
    'https://[fc00::1]/apply',
  ]) {
    assert.equal(isPublicWorkerTarget(url, 'https://linearbits.com'), false, `expected ${url} blocked`);
  }

  // 2. Local egress proxy rejects CONNECT to private IPs, DNS rebinding / redirect-to-private domains, and plaintext HTTP.
  const proxy = await createEgressProxy({
    apiBase: 'https://linearbits.com',
    allowLoopback: false,
    lookup: async (hostname) => {
      if (hostname === 'rebind.attacker.test') {
        return [{ address: '169.254.169.254', family: 4 }];
      }
      if (hostname === 'split.attacker.test') {
        return [
          { address: '93.184.216.34', family: 4 },
          { address: '10.0.0.5', family: 4 },
        ];
      }
      return [{ address: '127.0.0.1', family: 4 }];
    },
  });
  t.after(() => proxy.close());

  const connectStatus = (target) =>
    new Promise((resolve, reject) => {
      const sock = net.connect(proxy.port, '127.0.0.1', () => {
        sock.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
      });
      let data = '';
      sock.on('data', (chunk) => {
        data += chunk.toString('utf8');
        if (data.includes('\r\n')) {
          sock.destroy();
          resolve(data.split('\r\n')[0]);
        }
      });
      sock.on('error', reject);
    });

  assert.match(await connectStatus('169.254.169.254:443'), /^HTTP\/1\.1 403/);
  assert.match(await connectStatus('127.0.0.1:443'), /^HTTP\/1\.1 403/);
  assert.match(await connectStatus('rebind.attacker.test:443'), /^HTTP\/1\.1 403/);
  assert.match(await connectStatus('split.attacker.test:443'), /^HTTP\/1\.1 403/);
  assert.match(await connectStatus('metadata.google.internal:443'), /^HTTP\/1\.1 403/);

  // Plaintext HTTP through proxy is rejected with 403.
  const httpStatus = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: proxy.port, method: 'GET', path: 'http://169.254.169.254/latest/meta-data/' },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(httpStatus, 403);

  // 3. startWorker configures Chromium proxy with `<-loopback>` to prevent implicit loopback bypass.
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-proxy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tokenFile = join(dir, 'token');
  await writeFile(tokenFile, 'ljx_test', { mode: 0o600 });
  let launchOpts;
  const worker = await startWorker(
    { apiBase: 'https://linearbits.com', profileDir: join(dir, 'profile'), tokenFile },
    {
      launchPersistentContext: async (_d, opts) => {
        launchOpts = opts;
        return { serviceWorkers: () => [], async route() {}, async unrouteAll() {}, async close() {} };
      },
    },
  );
  t.after(() => worker.close());
  assert.match(launchOpts.proxy.server, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(launchOpts.proxy.bypass, '<-loopback>');
});

test('egress proxy allows loopback CONNECT only to the configured dev API host:port', async (t) => {
  const upstream = net.createServer((socket) => socket.end());
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => upstream.close());
  const apiPort = upstream.address().port;
  const proxy = await createEgressProxy({
    apiBase: `http://127.0.0.1:${apiPort}`,
    allowLoopback: true,
    lookup: async () => [{ address: '127.0.0.1', family: 4 }],
  });
  t.after(() => proxy.close());
  const connectStatus = (target) =>
    new Promise((resolve, reject) => {
      const sock = net.connect(proxy.port, '127.0.0.1', () => {
        sock.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
      });
      let data = '';
      sock.on('data', (chunk) => {
        data += chunk.toString('utf8');
        if (data.includes('\r\n')) {
          sock.destroy();
          resolve(data.split('\r\n')[0]);
        }
      });
      sock.on('error', reject);
    });

  assert.match(await connectStatus(`127.0.0.1:${apiPort}`), /^HTTP\/1\.1 200/);
  assert.match(await connectStatus('127.0.0.1:22'), /^HTTP\/1\.1 403/);
  assert.match(await connectStatus(`localhost:${apiPort}`), /^HTTP\/1\.1 403/);
  assert.match(await connectStatus('rebind.attacker.test:443'), /^HTTP\/1\.1 403/);
});

test('egress proxy falls back from unroutable/timed-out IPv6 to reachable IPv4, fails closed on [publicIPv6, privateIPv4], and falls back on loopback HTTP', async (t) => {
  // Real TCP upstream echoing payload on 127.0.0.1
  const upstreamEcho = net.createServer((socket) => {
    socket.on('data', (chunk) => socket.write(`echo:${chunk.toString('utf8')}`));
  });
  await new Promise((resolve) => upstreamEcho.listen(0, '127.0.0.1', resolve));
  t.after(() => upstreamEcho.close());
  const echoPort = upstreamEcho.address().port;

  const attemptedTargets = [];
  const proxy = await createEgressProxy({
    apiBase: 'https://linearbits.com',
    allowLoopback: false,
    connectTimeoutMs: 40,
    lookup: async (hostname) => {
      if (hostname === 'dualstack.careers.test') {
        return [
          { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
          { address: '93.184.216.34', family: 4 },
        ];
      }
      if (hostname === 'timeout-v6.careers.test') {
        return [
          { address: '2606:2800:220:1::dead', family: 6 },
          { address: '93.184.216.34', family: 4 },
        ];
      }
      if (hostname === 'rebinding-v6-v4.attacker.test') {
        return [
          { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
          { address: '10.0.0.42', family: 4 },
        ];
      }
      return [];
    },
    createConnection: ({ host, port, family }) => {
      attemptedTargets.push(`${family}:${host}:${port}`);
      if (host === '2606:2800:220:1:248:1893:25c8:1946') {
        const s = new net.Socket();
        queueMicrotask(() => {
          const err = new Error('connect ENETUNREACH');
          err.code = 'ENETUNREACH';
          s.destroy(err);
        });
        return s;
      }
      if (host === '2606:2800:220:1::dead') {
        // Blackhole socket that never emits 'connect' — exercises connectTimeoutMs fallback!
        return new net.Socket();
      }
      // Route validated public IPv4 93.184.216.34 to our local test echo server
      return net.connect({ host: '127.0.0.1', port: echoPort, family: 4 });
    },
  });
  t.after(() => proxy.close());

  const tunnelRoundtrip = (authority, payload) =>
    new Promise((resolve, reject) => {
      const sock = net.connect(proxy.port, '127.0.0.1', () => {
        sock.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
      });
      let stage = 'headers';
      let buf = '';
      sock.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (stage === 'headers' && buf.includes('\r\n\r\n')) {
          const [head, rest] = buf.split('\r\n\r\n');
          const statusLine = head.split('\r\n')[0];
          if (!statusLine.includes(' 200 ')) {
            sock.destroy();
            resolve({ statusLine, body: '' });
            return;
          }
          stage = 'tunnel';
          buf = rest;
          sock.write(payload);
        }
        if (stage === 'tunnel' && buf.startsWith(`echo:${payload}`)) {
          const body = buf;
          sock.destroy();
          resolve({ statusLine: 'HTTP/1.1 200 Connection Established', body });
        }
      });
      sock.on('error', reject);
    });

  // 1. [unroutablePublicIPv6 (ENETUNREACH), reachablePublicIPv4] falls back and tunnels cleanly.
  const res1 = await tunnelRoundtrip('dualstack.careers.test:443', 'ping-v4');
  assert.match(res1.statusLine, /^HTTP\/1\.1 200/);
  assert.equal(res1.body, 'echo:ping-v4');
  assert.deepEqual(attemptedTargets, [
    '6:2606:2800:220:1:248:1893:25c8:1946:443',
    '4:93.184.216.34:443',
  ]);

  // 2. [blackholedPublicIPv6 (connect timeout), reachablePublicIPv4] times out IPv6 and falls back to IPv4.
  attemptedTargets.length = 0;
  const res2 = await tunnelRoundtrip('timeout-v6.careers.test:443', 'after-timeout');
  assert.match(res2.statusLine, /^HTTP\/1\.1 200/);
  assert.equal(res2.body, 'echo:after-timeout');
  assert.deepEqual(attemptedTargets, ['6:2606:2800:220:1::dead:443', '4:93.184.216.34:443']);

  // 3. [publicIPv6, privateIPv4] fails closed with 403 and makes ZERO socket connection attempts.
  attemptedTargets.length = 0;
  const res3 = await tunnelRoundtrip('rebinding-v6-v4.attacker.test:443', 'blocked');
  assert.match(res3.statusLine, /^HTTP\/1\.1 403/);
  assert.deepEqual(attemptedTargets, []);

  // 4. Plain HTTP proxy forwarding for dev loopback API (`http://localhost:<port>`) falls back from ::1 ECONNREFUSED to 127.0.0.1.
  const devHttp = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(`dev:${req.url}:${body}`);
  });
  await new Promise((resolve) => devHttp.listen(0, '127.0.0.1', resolve));
  t.after(() => devHttp.close());
  const devPort = devHttp.address().port;

  const devProxy = await createEgressProxy({
    apiBase: `http://localhost:${devPort}`,
    allowLoopback: true,
    lookup: async () => [
      { address: '::1', family: 6 },
      { address: '127.0.0.1', family: 4 },
    ],
    createConnection: ({ host, port, family }) => {
      if (family === 6) {
        const s = new net.Socket();
        queueMicrotask(() => {
          const err = new Error('connect ECONNREFUSED ::1');
          err.code = 'ECONNREFUSED';
          s.destroy(err);
        });
        return s;
      }
      return net.connect({ host, port, family });
    },
  });
  t.after(() => devProxy.close());

  const httpReply = await new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: devProxy.port,
        method: 'POST',
        path: `http://localhost:${devPort}/api/status`,
        agent: false,
      },
      async (res) => {
        let out = '';
        for await (const c of res) out += c;
        resolve({ status: res.statusCode, body: out });
      },
    );
    req.on('error', reject);
    req.end('payload-intact');
  });
  assert.equal(httpReply.status, 200);
  assert.equal(httpReply.body, 'dev:/api/status:payload-intact');
});

test('F092 & F093 & F095: route errors are swallowed, unrouteAll runs on close, dialogs auto-dismiss, evaluate times out, and setup failure closes context', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-resilience-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tokenFile = join(dir, 'token');
  await writeFile(tokenFile, 'ljx_test', { mode: 0o600 });

  // 1. Setup failure after launchPersistentContext closes context cleanly.
  let closedOnSetupError = false;
  await assert.rejects(
    () =>
      startWorker(
        { apiBase: 'https://linearbits.com', profileDir: join(dir, 'p1'), tokenFile },
        {
          launchPersistentContext: async () => ({
            async route() {
              throw new Error('route init failed');
            },
            async close() {
              closedOnSetupError = true;
            },
          }),
        },
      ),
    /route init failed/,
  );
  assert.equal(closedOnSetupError, true);

  // 2. Route handler ignores target-closed errors, dialogs auto-dismiss, unrouteAll runs before close, evaluateTimeoutMs bounds hung evaluate.
  let routeHandler;
  let pageListener;
  const calls = [];
  const existingPageListeners = {};
  const existingPage = {
    on(evt, fn) { existingPageListeners[evt] = fn; },
  };
  const hungWorker = {
    url: () => 'chrome-extension://test/extension-worker.js',
    evaluate: () => new Promise(() => {}),
  };
  const worker = await startWorker(
    { apiBase: 'https://linearbits.com', profileDir: join(dir, 'p2'), tokenFile },
    {
      launchPersistentContext: async () => ({
        serviceWorkers: () => [hungWorker],
        pages: () => [existingPage],
        on(evt, fn) { if (evt === 'page') pageListener = fn; },
        async route(_pat, fn) { routeHandler = fn; },
        async unrouteAll(opts) { calls.push(['unrouteAll', opts]); },
        async close() { calls.push(['close']); },
      }),
    },
  );

  // Route throwing TargetClosedError must NOT produce an unhandled rejection.
  await routeHandler({
    request: () => ({ url: () => 'https://careers.acme.test/apply' }),
    continue: () => Promise.reject(new Error('Target page, context or browser has been closed')),
    abort: () => Promise.reject(new Error('Target closed')),
  });
  await routeHandler({
    request: () => ({ url: () => 'https://10.0.0.1/internal' }),
    continue: () => Promise.resolve(),
    abort: () => Promise.reject(new Error('Target page, context or browser has been closed')),
  });

  // Dialog auto-dismiss on both existing and newly opened pages.
  let dismissedCount = 0;
  existingPageListeners.dialog({ dismiss: async () => { dismissedCount += 1; } });
  const newPageListeners = {};
  pageListener({ on(evt, fn) { newPageListeners[evt] = fn; } });
  newPageListeners.dialog({ dismiss: async () => { dismissedCount += 1; } });
  assert.equal(dismissedCount, 2);

  // Hard ceiling timeout on hung worker.evaluate.
  await assert.rejects(
    () => worker.control('tick', { evaluateTimeoutMs: 30 }),
    /timed out on tick/,
  );

  // unrouteAll runs before context.close().
  await worker.close();
  assert.deepEqual(calls, [['unrouteAll', { behavior: 'ignoreErrors' }], ['close']]);
});

test('F095 & F101: runWorkerLoop recovers from transient SW disconnects, races stop signal promptly, and pruneStalePages closes idle tabs only', async () => {
  const events = [];
  const stopController = new AbortController();
  let tickAttempt = 0;
  let staleClosed = 0;
  let blankCreated = 0;

  const mockContext = {
    pages: () => [
      { url: () => 'https://boards.greenhouse.io/acme/jobs/1', isClosed: () => false, close: async () => { staleClosed += 1; } },
    ],
    newPage: async () => { blankCreated += 1; },
  };
  const mockWorker = {
    context: mockContext,
    async control(command, opts = {}) {
      events.push(command);
      if (command === 'tick') {
        tickAttempt += 1;
        if (tickAttempt === 1) {
          throw new Error('Runner service worker unavailable.');
        }
        if (tickAttempt === 2) {
          // Succeed once (triggers pruneStalePages), then block on attempt 3 until stopSignal fires.
          return { enabled: true, busy: false, halted: false };
        }
        return new Promise((_resolve, reject) => {
          opts.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
          setTimeout(() => stopController.abort(), 15);
        });
      }
      return { stopped: true };
    },
    async close() {
      events.push('close');
    },
  };

  const result = await runWorkerLoop(mockWorker, { once: false, resume: false }, {
    stopSignal: stopController.signal,
    pollMs: 5,
    backoffBaseMs: 5,
    maxBackoffMs: 20,
    log: () => {},
    logError: () => {},
  });
  assert.equal(result.exitCode, 0);
  assert.equal(tickAttempt, 3, 'recovered from transient disconnect and ran subsequent ticks');
  assert.equal(blankCreated, 1, 'kept a blank page open before pruning stale https tab');
  assert.equal(staleClosed, 1, 'closed stale https tab when idle and unhalted');
  assert.equal(events.at(-2), 'stop', 'sent stop command promptly on abort');
  assert.equal(events.at(-1), 'close', 'closed worker cleanly');

  // pruneStalePages must NOT close tabs while halted (user reviewing needs_user tab).
  let haltedClosed = 0;
  const prunedHalted = await pruneStalePages(
    {
      pages: () => [{ url: () => 'https://boards.greenhouse.io/acme/jobs/2', isClosed: () => false, close: async () => { haltedClosed += 1; } }],
    },
    { busy: false, halted: true },
  );
  assert.equal(prunedHalted, 0);
  assert.equal(haltedClosed, 0);

  // pruneStalePages closes chrome-error://, blob:, data:, and surplus about:blank pages while keeping 1 about:blank and extension pages.
  const closedUrls = [];
  let extraBlankCreated = 0;
  const makePage = (url) => ({
    url: () => url,
    isClosed: () => false,
    close: async () => {
      closedUrls.push(url);
    },
  });
  const prunedMixed = await pruneStalePages(
    {
      pages: () => [
        makePage('about:blank'),
        makePage('about:blank'),
        makePage('chrome-error://chromewebdata/'),
        makePage('blob:https://acme.test/123'),
        makePage('data:text/html,hi'),
        makePage('chrome-extension://ext-id/options.html'),
      ],
      newPage: async () => {
        extraBlankCreated += 1;
      },
    },
    { busy: false, halted: false },
  );
  assert.equal(prunedMixed, 4);
  assert.equal(extraBlankCreated, 0, 'reused existing single about:blank keeper tab');
  assert.deepEqual(closedUrls, [
    'about:blank',
    'chrome-error://chromewebdata/',
    'blob:https://acme.test/123',
    'data:text/html,hi',
  ]);

  // When only a chrome-error:// tab is open, pruneStalePages opens one keeper blank tab first before closing it.
  let keeperCreatedForErrorOnly = 0;
  let errorTabClosed = 0;
  const prunedErrorOnly = await pruneStalePages(
    {
      pages: () => [
        {
          url: () => 'chrome-error://chromewebdata/',
          isClosed: () => false,
          close: async () => {
            errorTabClosed += 1;
          },
        },
      ],
      newPage: async () => {
        keeperCreatedForErrorOnly += 1;
      },
    },
    { busy: false, halted: false },
  );
  assert.equal(prunedErrorOnly, 1);
  assert.equal(keeperCreatedForErrorOnly, 1);
  assert.equal(errorTabClosed, 1);
});

test('F094 & F101: extension-worker flushes submitted/failed pendingFinish, halts only unreviewed needs_user, respects pausedUntil, catches setEnabled errors, and closes reviewed tabs on resume', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-ext-worker-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const extDir = join(dir, 'extension');
  await prepareExtension(extDir, 'https://linearbits.com');

  const localStore = {};
  const sessionStore = {};
  const removedTabs = [];
  const origChrome = globalThis.chrome;
  const origFetch = globalThis.fetch;
  globalThis.chrome = {
    runtime: { getURL: (p = '') => `chrome-extension://worker-test/${p}` },
    alarms: { create() {}, async clear() { return true; } },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    notifications: { async create() {}, async clear() {} },
    permissions: { async contains() { return true; } },
    tabs: {
      onRemoved: { addListener() {} },
      onCreated: { addListener() {} },
      async remove(id) { removedTabs.push(id); },
    },
    storage: {
      local: {
        async get(keys) {
          if (Array.isArray(keys)) return Object.fromEntries(keys.map((k) => [k, localStore[k]]));
          if (typeof keys === 'string') return { [keys]: localStore[keys] };
          return { ...localStore };
        },
        async set(values) { Object.assign(localStore, values); },
        async remove(key) { delete localStore[key]; },
      },
      session: {
        async get(key) { return typeof key === 'string' ? { [key]: sessionStore[key] } : { ...sessionStore }; },
        async set(values) { Object.assign(sessionStore, values); },
      },
    },
  };

  let finishPosts = 0;
  let statusCalls = 0;
  let failStatus = false;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith('/finish')) {
      finishPosts += 1;
      return new Response(JSON.stringify({ run: { id: 'run-1', status: 'submitted' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (target.endsWith('/ai-apply/status')) {
      statusCalls += 1;
      if (failStatus) return new Response(JSON.stringify({ error: 'down' }), { status: 503 });
      return new Response(JSON.stringify({ enabled: true, mode: 'auto', queued: 0, needsUser: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(null, { status: 204 });
  };
  t.after(() => {
    if (origChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = origChrome;
    globalThis.fetch = origFetch;
    delete globalThis.workerControl;
  });

  await import(`${pathToFileURL(join(extDir, 'extension-worker.js')).href}?f094=${Date.now()}`);
  await globalThis.workerControl('configure', {
    apiBase: 'https://linearbits.com',
    appBase: 'https://linearbits.com/jobs',
    connectionToken: 'ljx_worker_test',
  });

  // 1. F094: pendingFinish for a 'submitted' run MUST NOT halt automatic tick; tick flushes it!
  localStore.linearJobAiApply = {
    enabled: true,
    runnerId: 'runner-w1',
    last: { runId: 'run-sub', outcome: 'submitted' },
    pendingFinish: { runId: 'run-sub', body: { runnerId: 'runner-w1', outcome: 'submitted' } },
  };
  const flushStatus = await globalThis.workerControl('tick');
  assert.equal(flushStatus.halted, false);
  assert.equal(finishPosts, 1, 'pendingFinish for submitted run was flushed on automatic tick');
  assert.equal(localStore.linearJobAiApply.pendingFinish, null);

  // 2. F101: pausedUntil prevents calling setEnabled(true) while paused.
  statusCalls = 0;
  localStore.linearJobAiApply = {
    enabled: false,
    runnerId: 'runner-w1',
    pausedUntil: Date.now() + 60_000,
  };
  const pausedStatus = await globalThis.workerControl('tick');
  assert.equal(pausedStatus.enabled, false);
  assert.equal(statusCalls, 0, 'did not call setEnabled(true) while pausedUntil is active');

  // 3. F101: throwing setEnabled(true) returns tickError instead of crashing workerControl.
  failStatus = true;
  localStore.linearJobAiApply = { enabled: false, runnerId: 'runner-w1', pausedUntil: 0 };
  const errStatus = await globalThis.workerControl('tick');
  assert.match(errStatus.tickError || '', /failed/i);
  failStatus = false;

  // 4. F094 & F101: unreviewed needs_user halts automatic tick, and resume marks it reviewed + closes its tab.
  localStore.linearJobAiApply = {
    enabled: true,
    runnerId: 'runner-w1',
    last: { runId: 'run-needs', outcome: 'needs_user' },
    needsUser: {
      'linear-job-ai-apply-run-needs': { runId: 'run-needs', tabId: 777 },
    },
  };
  const haltedStatus = await globalThis.workerControl('tick');
  assert.equal(haltedStatus.halted, true);
  assert.equal(removedTabs.length, 0);

  const resumedStatus = await globalThis.workerControl('resume');
  assert.equal(resumedStatus.halted, false);
  assert.deepEqual(removedTabs, [777], 'resume closed prior needs_user tab');
});

test('extension-worker sends worker version headers, waits on update/scope/reconnect pauses, and never halts for a review in Linear Jobs', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-ext-worker-p2-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const extDir = join(dir, 'extension');
  await prepareExtension(extDir, 'https://linearbits.com');
  const manifest = JSON.parse(await readFile(join(extDir, 'manifest.json'), 'utf8'));

  const localStore = {};
  const sessionStore = {};
  const removedTabs = [];
  const origChrome = globalThis.chrome;
  const origFetch = globalThis.fetch;
  globalThis.chrome = {
    runtime: { getURL: (p = '') => `chrome-extension://worker-test/${p}`, getManifest: () => manifest },
    alarms: { create() {}, async clear() { return true; } },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    notifications: { async create() {}, async clear() {} },
    permissions: { async contains() { return true; } },
    tabs: {
      onRemoved: { addListener() {} },
      onCreated: { addListener() {} },
      async remove(id) { removedTabs.push(id); },
    },
    storage: {
      local: {
        async get(keys) {
          if (Array.isArray(keys)) return Object.fromEntries(keys.map((k) => [k, localStore[k]]));
          if (typeof keys === 'string') return { [keys]: localStore[keys] };
          return { ...localStore };
        },
        async set(values) { Object.assign(localStore, values); },
        async remove(key) { delete localStore[key]; },
      },
      session: {
        async get(key) { return typeof key === 'string' ? { [key]: sessionStore[key] } : { ...sessionStore }; },
        async set(values) { Object.assign(sessionStore, values); },
      },
    },
  };
  const requests = [];
  let statusAnswer = () => new Response(JSON.stringify({ enabled: true, mode: 'auto', queued: 0, needsUser: 0 }), { status: 200 });
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), headers: init.headers || {} });
    if (String(url).endsWith('/ai-apply/status')) return statusAnswer();
    return new Response(null, { status: 204 });
  };
  t.after(() => {
    if (origChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = origChrome;
    globalThis.fetch = origFetch;
    delete globalThis.workerControl;
  });
  await import(`${pathToFileURL(join(extDir, 'extension-worker.js')).href}?p2=${Date.now()}`);
  const settings = { apiBase: 'https://linearbits.com', appBase: 'https://linearbits.com/jobs', connectionToken: 'ljx_worker' };
  await globalThis.workerControl('configure', settings);

  // 1. Headers: build "worker" and the package version.
  localStore.linearJobAiApply = { enabled: true, runnerId: 'runner-w2' };
  await globalThis.workerControl('tick');
  assert.equal(requests[0].headers['X-Companion-Build'], 'worker');
  assert.equal(requests[0].headers['X-Companion-Version'], manifest.version);

  // 2. review-before-submit is handled in Linear Jobs: no halt, its hidden tab closes.
  localStore.linearJobAiApply = {
    enabled: true,
    runnerId: 'runner-w2',
    last: { runId: 'run-review', outcome: 'needs_user', reason: 'review-before-submit', title: 'Engineer', company: 'Acme' },
    needsUser: { 'linear-job-ai-apply-run-review': { tabId: 900 } },
  };
  const review = await globalThis.workerControl('tick');
  assert.equal(review.halted, false);
  assert.deepEqual(removedTabs, [900]);
  assert.match(review.message, /Review the answers/);

  // 3. Other needs_user endings halt, with text written for a worker.
  localStore.linearJobAiApply = {
    enabled: true,
    runnerId: 'runner-w2',
    last: { runId: 'run-captcha', outcome: 'needs_user', reason: 'captcha', title: 'Engineer', company: 'Acme' },
  };
  const captcha = await globalThis.workerControl('tick');
  assert.equal(captcha.halted, true);
  assert.doesNotMatch(captcha.message, /\btab\b|click/i);
  assert.match(captcha.message, /--resume/);

  // 4. 426 upgrade_required pauses; later ticks never retry until the worker restarts.
  localStore.linearJobAiApply = { enabled: true, runnerId: 'runner-w2' };
  statusAnswer = () =>
    new Response(JSON.stringify({ error: 'Update', code: 'upgrade_required', minExtensionVersion: '9.0.0' }), { status: 426 });
  await globalThis.workerControl('tick');
  const before = requests.length;
  const paused = await globalThis.workerControl('tick');
  assert.equal(requests.length, before, 'no re-enable loop against a 426');
  assert.equal(paused.pauseReason, 'update');
  assert.match(paused.message, /outdated/);
  for (const key of Object.keys(sessionStore)) delete sessionStore[key];
  statusAnswer = () => new Response(JSON.stringify({ enabled: true, mode: 'auto', queued: 0, needsUser: 0 }), { status: 200 });
  await globalThis.workerControl('configure', settings);
  const restarted = await globalThis.workerControl('tick');
  assert.equal(restarted.pauseReason, null);
  assert.ok(requests.length > before, 'a restarted worker tries again');

  // 5. A revoked token stops the worker with a reconnect message.
  statusAnswer = () => new Response(JSON.stringify({ error: 'Revoked', code: 'connection_revoked' }), { status: 401 });
  localStore.linearJobAiApply = { enabled: true, runnerId: 'runner-w2' };
  await globalThis.workerControl('tick');
  const afterRevoke = requests.length;
  const revoked = await globalThis.workerControl('tick');
  assert.equal(requests.length, afterRevoke);
  assert.equal(revoked.pauseReason, 'reconnect');
  assert.match(revoked.message, /token was revoked or expired/);
});

test('a finished job is followed by the next one at once, and an empty queue is asked at a steady pace', async () => {
  const pollMs = 80;
  const gaps = [];
  const run = async (statuses) => {
    const stop = new AbortController();
    const at = [];
    await runWorkerLoop(
      {
        context: { pages: () => [], newPage: async () => {} },
        async control(command) {
          if (command === 'stop') return {};
          at.push(performance.now());
          if (at.length > statuses.length) stop.abort();
          return { runId: 'run-1', outcome: 'submitted', ...statuses[at.length - 1] };
        },
        async close() {},
      },
      { once: false, resume: false },
      { stopSignal: stop.signal, pollMs, log: () => {}, logError: () => {} },
    );
    return at.slice(1).map((time, index) => (time - at[index]) / pollMs);
  };

  // Two jobs, then an empty queue, then another job.
  gaps.push(...(await run([{}, { runId: 'run-2' }, { runId: 'run-2' }, { runId: 'run-2' }, { runId: 'run-2' }, { runId: 'run-3' }])));
  assert.ok(gaps[0] < 0.9 && gaps[1] < 0.9 && gaps[5] < 0.9, `no wait after a finished job: ${gaps}`);
  assert.ok(gaps.slice(2, 5).every((gap) => gap > 0.9 && gap < 1.8), `one pause while idle: ${gaps}`);

  // The server's pauses, a job that needs a person and a failed tick all still wait.
  const paused = { runId: 'run-1', pauseReason: 'pacing' };
  const held = await run([paused, paused, paused]);
  assert.ok(held.every((gap) => gap > 0.9), `a pause is never skipped: ${held}`);
  assert.ok((await run([{ halted: true, outcome: 'needs_user' }]))[0] > 0.9);
  assert.ok((await run([{ tickError: 'Runner tick failed; retrying.' }]))[0] > 0.9);
});

test('egress proxy blocks non-443 CONNECT ports before DNS lookup and allows dev API port when loopback is enabled', async (t) => {
  let lookups = 0;
  const proxy = await createEgressProxy({
    apiBase: 'http://127.0.0.1:4321',
    allowLoopback: true,
    lookup: async () => {
      lookups += 1;
      return [{ address: '93.184.216.34', family: 4 }];
    },
  });
  t.after(() => proxy.close());

  const sendConnect = (target) =>
    new Promise((resolve, reject) => {
      const socket = net.connect(proxy.port, '127.0.0.1');
      let data = '';
      socket.on('error', reject);
      socket.on('data', (chunk) => {
        data += chunk.toString('utf8');
        if (data.includes('\r\n\r\n')) {
          socket.destroy();
          resolve(data.split('\r\n')[0]);
        }
      });
      socket.on('connect', () => {
        socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
      });
    });

  for (const blocked of ['example.com:22', 'example.com:25', 'example.com:5432', 'example.com:6379', 'example.com:8080', '127.0.0.1:5432']) {
    const statusLine = await sendConnect(blocked);
    assert.match(statusLine, /^HTTP\/1\.1 403 /, `${blocked} should be rejected with 403, got ${statusLine}`);
  }
  assert.equal(lookups, 0, 'blocked CONNECT ports must be rejected before DNS lookup');

  const allowedDev = await sendConnect('127.0.0.1:4321');
  assert.doesNotMatch(allowedDev, /^HTTP\/1\.1 403 /, `dev API loopback port should pass port allowlist, got ${allowedDev}`);
});

test('worker Chromium launch args disable WebRTC non-proxied UDP and QUIC', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'lj-worker-args-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tokenFile = join(dir, 'token');
  await writeFile(tokenFile, 'ljx_validtoken123\n', 'utf8');
  let capturedArgs = null;
  const fakeChromium = {
    async launchPersistentContext(_userDataDir, opts) {
      capturedArgs = opts.args;
      return {
        pages: () => [],
        on() {},
        async route() {},
        async unrouteAll() {},
        async close() {},
      };
    },
  };
  const worker = await startWorker(
    { tokenFile, profileDir: join(dir, 'profile'), apiBase: 'https://linearbits.com', headed: false },
    fakeChromium,
  );
  t.after(() => worker.close());
  assert.ok(capturedArgs.includes('--force-webrtc-ip-handling-policy=disable_non_proxied_udp'));
  assert.ok(capturedArgs.includes('--disable-quic'));
});

test('names the setup problem in the terminal and keeps other error text out of it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-messages-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tokenFile = join(dir, 'token');
  const run = (args, env) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('./worker.mjs', import.meta.url)), ...args], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, AI_APPLY_PROFILE_DIR: join(dir, 'profile'), AI_APPLY_TOKEN_FILE: tokenFile, ...env },
    });
  const api = { AI_APPLY_API_URL: 'http://127.0.0.1:9' };

  const noUrl = run([], {});
  assert.equal(noUrl.status, 1);
  assert.match(noUrl.stderr, /^Set AI_APPLY_API_URL/);
  assert.match(run(['--head'], api).stderr, /^Unknown worker option: --head\./);

  await assert.rejects(startWorker({ tokenFile }, {}), (error) => {
    assert.match(failureMessage(error), /^Cannot read the connection token file .*\(ENOENT\)/);
    return true;
  });
  await writeFile(tokenFile, 'secret-value');
  await assert.rejects(startWorker({ tokenFile }, {}), (error) => {
    assert.match(failureMessage(error), /^Invalid connection token file/);
    assert.ok(!failureMessage(error).includes('secret-value'));
    return true;
  });

  assert.match(failureMessage(new Error("Executable doesn't exist at /x")), /^Chromium is not installed/);
  assert.match(failureMessage(new Error('Failed to create a ProcessSingleton')), /^Another worker is using/);
  assert.match(failureMessage(new Error('page text: Jane Doe')), /^AI Apply worker stopped;/);
});

test('a restarted worker repairs a half-written binding, clears abandoned staging and names an unusable profile', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-restart-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const origin = 'https://linearbits.com';
  const bindingFile = join(dir, 'account-binding');
  await bindProfile(dir, origin, 'ljx_test');
  const binding = await readFile(bindingFile, 'utf8');

  for (const partial of ['', binding.slice(0, 20)]) {
    await writeFile(bindingFile, partial);
    await bindProfile(dir, origin, 'ljx_test');
    assert.equal(await readFile(bindingFile, 'utf8'), binding);
  }
  await writeFile(bindingFile, binding.slice(0, 20));
  await assert.rejects(bindProfile(dir, origin, 'ljx_other'), /another connection/);
  await mkdir(join(dir, 'browser'));
  await writeFile(bindingFile, '');
  await assert.rejects(bindProfile(dir, origin, 'ljx_test'), /another connection/, 'a used profile without a hash stays closed');

  await mkdir(join(dir, 'runner-extension.staging-1-1'));
  await prepareExtension(join(dir, 'runner-extension'), origin);
  assert.deepEqual((await readdir(dir)).filter((name) => name.includes('staging')), []);

  await writeFile(join(dir, 'file'), '');
  const error = await bindProfile(join(dir, 'file'), origin, 'ljx_test').catch((e) => e);
  assert.match(failureMessage(error), /Cannot use the profile directory .*file \(EEXIST\)/);
});

test('blank paths are refused and stray spaces around paths are ignored', () => {
  const env = { AI_APPLY_API_URL: 'https://a.test', AI_APPLY_TOKEN_FILE: ' /tmp/token ', AI_APPLY_PROFILE_DIR: '/tmp/profile\n' };
  assert.equal(configuration(env, []).tokenFile, '/tmp/token');
  assert.equal(configuration(env, []).profileDir, '/tmp/profile');
  assert.throws(() => configuration({ ...env, AI_APPLY_PROFILE_DIR: '  ' }, []), /AI_APPLY_PROFILE_DIR/);
});

test('names a missing display and a sandbox that cannot start', () => {
  const failure = (message) => failureMessage(new Error(`launch: ${message}`));
  assert.match(failure('Looks like you launched a headed browser without having a XServer running.'), /without it/);
  assert.match(failure('Chromium sandboxing failed!'), /ordinary user/);
});

test('a closed browser ends the worker at once, and a browser that will not close is reported', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-closed-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const tokenFile = join(dir, 'token');
  await writeFile(tokenFile, 'ljx_test', { mode: 0o644 });
  const context = Object.assign(new EventEmitter(), { serviceWorkers: () => [], async close() {} });
  let launch;
  const warnings = t.mock.method(console, 'warn', () => {});
  const worker = await startWorker(
    { apiBase: 'https://learn.example.test', profileDir: join(dir, 'profile'), tokenFile },
    { launchPersistentContext: async (_dir, options) => ((launch = options), context) },
  );
  assert.equal(launch.acceptDownloads, false);
  if (process.platform !== 'win32') assert.match(warnings.mock.calls[0].arguments[0], /chmod 600/);
  context.emit('close');
  const error = await runWorkerLoop(worker, { once: false }, { log() {}, logError() {} }).catch((e) => e);
  assert.match(failureMessage(error), /browser closed unexpectedly/);

  const hung = { control: async () => ({}), context: {}, close: () => new Promise(() => {}) };
  const result = await runWorkerLoop(hung, { once: true }, { closeTimeoutMs: 10, log() {}, logError() {} });
  assert.equal(result.closeTimedOut, true);
});

test('egress proxy delivers the last bytes to a slow reader after the employer closes', async (t) => {
  const body = Buffer.alloc(4 * 1024 * 1024, 7);
  const employer = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.end(body);
  });
  await new Promise((resolve) => employer.listen(0, '127.0.0.1', resolve));
  t.after(() => employer.close());
  const proxy = await createEgressProxy({
    apiBase: 'https://learn.example.test',
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    createConnection: () => net.connect(employer.address().port, '127.0.0.1'),
  });
  t.after(() => proxy.close());
  const client = net.connect(proxy.port, '127.0.0.1');
  client.write('CONNECT jobs.example.com:443 HTTP/1.1\r\nHost: jobs.example.com:443\r\n\r\n');
  let received = 0;
  await new Promise((resolve) => setTimeout(resolve, 300));
  client.on('data', (chunk) => {
    received += chunk.length;
    client.pause();
    setTimeout(() => client.resume(), 2);
  });
  await new Promise((resolve) => client.once('close', resolve));
  assert.equal(received - 'HTTP/1.1 200 Connection Established\r\n\r\n'.length, body.length);
});

test('egress proxy ends the response when the local API drops the connection halfway, and blocks site-local IPv6', async (t) => {
  assert.equal(isBlockedIpAddress('fec0::1'), true);
  const api = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', () => {
      socket.write('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\npartial');
      setTimeout(() => socket.destroy(), 50);
    });
  });
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
  t.after(() => api.close());
  const origin = `http://127.0.0.1:${api.address().port}`;
  const proxy = await createEgressProxy({ apiBase: origin });
  t.after(() => proxy.close());
  const outcome = await new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: proxy.port, path: `${origin}/x` }, (res) => {
      res.resume();
      res.on('error', () => resolve('cut'));
      res.on('end', () => resolve('end'));
    });
    setTimeout(() => resolve('hung'), 3_000).unref();
  });
  assert.equal(outcome, 'cut');
  assert.equal(proxy.server.listenerCount('error') > 0, true);
});

test('prepareExtension stages re-exports, dynamic imports, and nested subdirectories while ignoring parent escapes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-deps-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = join(dir, 'companion');
  const subDir = join(source, 'sub');
  await mkdir(subDir, { recursive: true });
  await writeFile(
    join(source, 'ai-apply.js'),
    [
      "export { helper } from './reexported.js';",
      "export * from './star.js';",
      "import './side-effect.js';",
      "const lazy = () => import('./sub/nested.js');",
      "import '../outside.js';",
      'export { lazy };',
    ].join('\n'),
  );
  await writeFile(join(source, 'ai-apply-page.js'), 'export {};\n');
  await writeFile(join(source, 'fill.js'), 'export {};\n');
  await writeFile(join(source, 'reexported.js'), 'export const helper = 1;\n');
  await writeFile(join(source, 'star.js'), 'export const star = 2;\n');
  await writeFile(join(source, 'side-effect.js'), 'void 0;\n');
  await writeFile(join(subDir, 'nested.js'), "export { leaf } from './leaf.js';\n");
  await writeFile(join(subDir, 'leaf.js'), 'export const leaf = 3;\n');
  await writeFile(join(dir, 'outside.js'), 'export const nope = true;\n');

  const stagingOut = join(dir, 'out-ext');
  await prepareExtension(stagingOut, 'https://linearbits.com', {
    LINEARBITS_JOB_COMPANION_DIR: source,
  });
  for (const rel of ['reexported.js', 'star.js', 'side-effect.js', 'sub/nested.js', 'sub/leaf.js']) {
    const content = await readFile(join(stagingOut, rel), 'utf8');
    assert.ok(content.length > 0, `expected ${rel} to be staged`);
  }
  await assert.rejects(() => readFile(join(stagingOut, 'outside.js'), 'utf8'));
});
