export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A small DevTools client over Chrome's WebSocket, with no dependency. */
export class Cdp {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.nextId = 1;
    this.waiting = new Map();
    this.socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      const pending = this.waiting.get(message.id);
      if (!pending) return;
      this.waiting.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
  }
  open() {
    return new Promise((resolve, reject) => {
      this.socket.addEventListener('open', resolve, { once: true });
      this.socket.addEventListener('error', reject, { once: true });
    });
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`Chrome timed out: ${method}`));
      }, 15_000);
      this.waiting.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  async attach(targetId) {
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    return sessionId;
  }
  async evaluate(sessionId, expression) {
    const { result, exceptionDetails } = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    );
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description ?? 'evaluate failed');
    return result.value;
  }
  async target(predicate, timeout = 10_000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const { targetInfos } = await this.send('Target.getTargets');
      const hit = targetInfos.find(predicate);
      if (hit) return hit;
      await sleep(100);
    }
    throw new Error('target did not appear');
  }
}

/** Polls `check` until `accept(value)` holds; returns the last value either way. */
export async function waitFor(check, accept = Boolean, timeout = 6000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await check();
    if (accept(last)) return last;
    await sleep(100);
  }
  return last;
}
