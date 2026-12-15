export const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
].filter(Boolean);

export async function findChromeBinary() {
  const { access } = await import('node:fs/promises');
  for (const candidate of CHROME_CANDIDATES) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try next binary
    }
  }
  throw new Error(`Google Chrome binary not found. Checked: ${CHROME_CANDIDATES.join(', ')}`);
}

/**
 * Minimal, dependency-free Chrome DevTools Protocol client over `--remote-debugging-pipe` (FD 3/4).
 * Uses NUL-delimited JSON frames per Chromium's PipeTransport specification.
 */
export class CdpPipeClient {
  constructor(proc) {
    this.proc = proc;
    this.tx = proc.stdio[3];
    this.rx = proc.stdio[4];
    this.nextId = 1;
    this.pending = new Map();
    this.eventListeners = new Map();
    this.buffer = Buffer.alloc(0);

    this.rx.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      let nulIdx;
      while ((nulIdx = this.buffer.indexOf(0)) !== -1) {
        const raw = this.buffer.subarray(0, nulIdx).toString('utf8');
        this.buffer = this.buffer.subarray(nulIdx + 1);
        if (!raw.trim()) continue;
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          continue;
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject, method } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) {
            reject(new Error(`CDP ${method} failed: ${msg.error.message || JSON.stringify(msg.error)}`));
          } else {
            resolve(msg.result);
          }
        } else if (msg.method) {
          const list = this.eventListeners.get(msg.method) || [];
          for (const fn of list) fn(msg.params || {}, msg.sessionId);
        }
      }
    });
  }

  on(method, fn) {
    const list = this.eventListeners.get(method) || [];
    list.push(fn);
    this.eventListeners.set(method, list);
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout waiting for ${method}`));
        }
      }, 15_000);
      this.pending.set(id, {
        method,
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.tx.write(`${JSON.stringify(payload)}\0`);
    });
  }

  async evalInSession(sessionId, expression, { userGesture = false } = {}) {
    const res = await this.send(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture,
      },
      sessionId,
    );
    if (res.exceptionDetails) {
      const detail =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        JSON.stringify(res.exceptionDetails);
      throw new Error(`Runtime.evaluate exception: ${detail}`);
    }
    return res.result?.value;
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(fn, { timeoutMs = 10_000, intervalMs = 120, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}
