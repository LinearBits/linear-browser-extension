import { promises as dns } from 'node:dns';
import http from 'node:http';
import net from 'node:net';

export const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
export const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;

const IPV4_HOST_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const FALLBACK_CONNECT_CODES = new Set([
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EADDRNOTAVAIL',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EHOSTDOWN',
  'ENETDOWN',
]);

export function isLoopbackApiBase(apiBase) {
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
  if ((expanded[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated, still private)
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
  connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
  createConnection = (opts) => net.connect(opts),
  host = '127.0.0.1',
  port = 0,
} = {}) {
  const sockets = new Set();
  let closed = false;
  const trackSocket = (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  };

  const normalizeHost = (value) => String(value || '').trim().toLowerCase().replace(/\.+$/, '');
  const devApi = allowLoopback ? URL.parse(apiBase) : null;
  const devApiHost = devApi ? normalizeHost(devApi.hostname) : '';
  const devApiPort = devApi ? Number(devApi.port) || (devApi.protocol === 'https:' ? 443 : 80) : 0;

  function isAllowedConnectPort(hostname, port) {
    if (port === 443) return true;
    const host = normalizeHost(hostname).replace(/^\[|\]$/g, '');
    return Boolean(allowLoopback && devApiHost && host === devApiHost && port === devApiPort);
  }

  function validateRecords(records, allowTargetLoopback) {
    if (!Array.isArray(records) || records.length === 0) return null;
    const validated = [];
    const seen = new Set();
    for (const record of records) {
      const address = String(record?.address || '').trim();
      const family = record?.family || net.isIP(address);
      if (!address || !family || isBlockedIpAddress(address, { allowLoopback: allowTargetLoopback })) {
        return null;
      }
      const key = `${family}:${address}`;
      if (!seen.has(key)) {
        seen.add(key);
        validated.push({ address, family });
      }
    }
    return validated.length > 0 ? validated : null;
  }

  // Loopback is reachable only at the configured dev API's exact host:port.
  async function resolvePublicTarget(rawHostname, targetPort) {
    const cleaned = normalizeHost(rawHostname);
    if (!cleaned) return null;
    const allowTargetLoopback =
      Boolean(devApi) && cleaned === devApiHost && targetPort === devApiPort;
    const unbracketed =
      cleaned.startsWith('[') && cleaned.endsWith(']') ? cleaned.slice(1, -1) : cleaned;
    const ipVersion = net.isIP(unbracketed);
    if (ipVersion) {
      if (isBlockedIpAddress(unbracketed, { allowLoopback: allowTargetLoopback })) return null;
      return [{ address: unbracketed, family: ipVersion }];
    }
    if (allowTargetLoopback && LOOPBACK_HOSTS.has(cleaned)) {
      const records = await lookup(unbracketed, { all: true, verbatim: true }).catch(() => []);
      if (Array.isArray(records) && records.length > 0) {
        return validateRecords(records, true);
      }
      return [{ address: '127.0.0.1', family: 4 }];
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
    // Fail closed if any resolved address for this host is private/non-public (blocks split/rebinding DNS).
    return validateRecords(records, allowTargetLoopback);
  }

  function connectSingleTarget(target, targetPort) {
    return new Promise((resolveConnect, rejectConnect) => {
      let settled = false;
      let socket;
      try {
        socket = createConnection({
          host: target.address,
          port: targetPort,
          family: target.family,
        });
      } catch (syncErr) {
        rejectConnect(syncErr);
        return;
      }
      trackSocket(socket);
      let timer = null;
      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        socket.removeListener('connect', onConnect);
        socket.removeListener('error', onError);
        socket.removeListener('close', onClose);
      };
      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        socket.on('error', () => {});
        if (!socket.destroyed) socket.destroy();
        rejectConnect(err);
      };
      const onConnect = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolveConnect(socket);
      };
      const onError = (err) => fail(err || new Error('Upstream connect failed'));
      const onClose = () => {
        const err = new Error('Upstream socket closed before connect');
        err.code = 'ECONNREFUSED';
        fail(err);
      };
      socket.once('connect', onConnect);
      socket.once('error', onError);
      socket.once('close', onClose);
      if (Number(connectTimeoutMs) > 0) {
        timer = setTimeout(() => {
          const err = new Error(`Upstream connect timed out after ${connectTimeoutMs}ms`);
          err.code = 'ETIMEDOUT';
          fail(err);
        }, Number(connectTimeoutMs));
        timer.unref?.();
      }
    });
  }

  async function connectFirstReachable(targets, targetPort, { isCancelled } = {}) {
    let lastError = null;
    for (let i = 0; i < targets.length; i += 1) {
      if (isCancelled?.() || closed) return null;
      try {
        const socket = await connectSingleTarget(targets[i], targetPort);
        if (isCancelled?.() || closed) {
          socket.on('error', () => {});
          if (!socket.destroyed) socket.destroy();
          return null;
        }
        return socket;
      } catch (err) {
        lastError = err;
        const code = String(err?.code || '');
        if (code && !FALLBACK_CONNECT_CODES.has(code)) {
          break;
        }
      }
    }
    throw lastError || new Error('All validated upstream targets failed');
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
      const targetPort = Number(target.port) || 80;
      const resolved = await resolvePublicTarget(target.hostname, targetPort);
      if (!resolved) {
        res.writeHead(403, { Connection: 'close' });
        res.end('Forbidden');
        return;
      }
      let upstreamSocket;
      try {
        upstreamSocket = await connectFirstReachable(resolved, targetPort, {
          isCancelled: () => req.destroyed || res.destroyed,
        });
      } catch {
        if (!res.headersSent) res.writeHead(502, { Connection: 'close' });
        res.end('Bad Gateway');
        return;
      }
      if (!upstreamSocket) {
        if (!res.destroyed && !res.headersSent) {
          res.writeHead(502, { Connection: 'close' });
          res.end('Bad Gateway');
        }
        return;
      }
      const headers = { ...req.headers, connection: 'close' };
      delete headers['proxy-connection'];
      delete headers['proxy-authorization'];
      const destroyUpstream = () => {
        if (!upstreamSocket.destroyed) upstreamSocket.destroy();
      };
      res.once('close', destroyUpstream);
      const upstream = http.request(
        {
          host: target.hostname,
          port: targetPort,
          method: req.method,
          path: `${target.pathname}${target.search}`,
          headers,
          agent: false,
          createConnection: () => upstreamSocket,
        },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode || 502, {
            ...upstreamRes.headers,
            connection: 'close',
          });
          // pipe() leaves the client waiting when the API drops the connection mid-response.
          upstreamRes.once('close', () => {
            if (!upstreamRes.complete) res.destroy();
          });
          upstreamRes.pipe(res);
        },
      );
      upstream.on('error', () => {
        destroyUpstream();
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
    if (!isAllowedConnectPort(authority.hostname, authority.port)) {
      clientSocket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const resolved = await resolvePublicTarget(authority.hostname, authority.port);
    if (clientSocket.destroyed || closed) return;
    if (!resolved) {
      clientSocket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    // Connect directly to validated resolved IP literals sequentially (prevents DNS rebinding TOCTOU).
    let upstream;
    try {
      upstream = await connectFirstReachable(resolved, authority.port, {
        isCancelled: () => clientSocket.destroyed,
      });
    } catch {
      if (!clientSocket.destroyed && !clientSocket.writableEnded) {
        clientSocket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
      }
      if (!clientSocket.destroyed) clientSocket.destroy();
      return;
    }
    if (!upstream || clientSocket.destroyed) {
      if (upstream && !upstream.destroyed) upstream.destroy();
      return;
    }
    const tearDown = () => {
      if (!upstream.destroyed) upstream.destroy();
      if (!clientSocket.destroyed) clientSocket.destroy();
    };
    upstream.on('error', tearDown);
    clientSocket.on('close', tearDown);
    // The employer's last bytes may still be queued for a slow reader.
    upstream.on('close', (hadError) => (hadError ? tearDown() : clientSocket.destroySoon()));
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head && head.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => {
      server.removeListener('error', rejectListen);
      resolveListen();
    });
  });
  // An accept failure (for example no free file descriptors) must not end the worker process.
  server.on('error', () => {});
  server.unref();
  const addr = server.address();
  const serverUrl = `http://${host}:${addr.port}`;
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
