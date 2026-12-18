import './tokenVaultHarness.mjs';

export const PAGE = {
  id: 'linear-job-extension',
  frameId: 0,
  tab: { id: 7, windowId: 3, url: 'https://linearbits.com/jobs/pipeline' },
  url: 'https://linearbits.com/jobs/pipeline',
};
export const POPUP = {
  id: 'linear-job-extension',
  url: 'chrome-extension://linear-job-extension/popup.html',
};
export const JOB_URL = 'https://boards.greenhouse.io/acme/jobs/1';

export function settings(connectionToken = 'ljx_a') {
  return {
    apiBase: 'https://linearbits.com',
    appBase: 'https://linearbits.com/jobs',
    connectionToken,
  };
}

export async function startBackground(
  t,
  { storage, fetch, tabs = [], executeScript = async () => [], chromeExtras = {} },
) {
  const listeners = {};
  const event = (name) => ({
    addListener(listener) {
      listeners[name] = listener;
    },
  });
  const sent = [];
  const created = [];
  const originals = { chrome: globalThis.chrome, fetch: globalThis.fetch };
  const windowListeners = {};
  const originalAddEventListener = globalThis.addEventListener;
  globalThis.addEventListener = (type, listener) => {
    windowListeners[type] = listener;
  };
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (p = '') => `chrome-extension://linear-job-extension/${p}`,
      getManifest: () => ({ version: '0.9.0' }),
      onMessage: event('message'),
      onInstalled: event('installed'),
      onStartup: event('startup'),
    },
    alarms: {
      create() {},
      async clear() {
        return true;
      },
      onAlarm: event('alarm'),
    },
    tabs: {
      async query(filter = {}) {
        return filter.active ? tabs.filter((tab) => tab.active) : tabs;
      },
      async create(options) {
        const tab = { id: 50 + created.length, url: options.url, windowId: 3 };
        created.push({ ...options, id: tab.id });
        return tab;
      },
      async get(id) {
        return tabs.find((tab) => tab.id === id) || null;
      },
      async sendMessage(tabId, message) {
        sent.push({ tabId, message });
        return { ok: true };
      },
      onRemoved: event('tabRemoved'),
      onCreated: event('tabCreated'),
    },
    action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setTitle() {} },
    permissions: {
      async contains() {
        return true;
      },
    },
    scripting: {
      executeScript: (details) =>
        details?.func?.isPageDep ? Promise.resolve([]) : executeScript(details),
      async getRegisteredContentScripts() {
        return [];
      },
    },
    storage: {
      local: {
        async get(key) {
          if (Array.isArray(key)) return Object.fromEntries(key.map((k) => [k, storage[k]]));
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) {
          Object.assign(storage, structuredClone(values));
        },
        async remove(key) {
          for (const k of [key].flat()) delete storage[k];
        },
      },
    },
  };
  Object.assign(globalThis.chrome, chromeExtras);
  globalThis.fetch = fetch;
  t.after(() => {
    if (originals.chrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originals.chrome;
    globalThis.fetch = originals.fetch;
    if (originalAddEventListener === undefined) delete globalThis.addEventListener;
    else globalThis.addEventListener = originalAddEventListener;
  });
  await import(`../background.js?phase2=${Date.now()}-${Math.random()}`);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const send = (message, sender = POPUP) =>
    Promise.race([
      new Promise((resolve) => listeners.message(message, sender, resolve)),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`${message.action} never replied`)), 3_000),
      ),
    ]);
  return { send, sent, created, listeners, windowListeners };
}

export function server(routes) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const path = parsed.pathname.replace('/api/extension/v1', '');
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : undefined;
    calls.push({
      method: options.method || 'GET',
      path,
      query: parsed.search,
      body,
      headers: options.headers || {},
    });
    const route = routes[`${options.method || 'GET'} ${path}`];
    const [status, payload] = route ? await route(body, parsed) : [404, { error: 'Not found' }];
    return new Response(status === 204 ? null : JSON.stringify(payload), { status });
  };
  return { fetch, calls };
}

export const application = (id, extra = {}) => ({
  id,
  status: 'saved',
  canonicalUrl: JOB_URL,
  jobTitle: 'Engineer',
  jobCompany: 'Acme',
  updatedAt: '2026-12-15T00:00:00.000Z',
  ...extra,
});

export async function settle(check, rounds = 40) {
  for (let i = 0; i < rounds && !check(); i += 1)
    await new Promise((resolve) => setTimeout(resolve, 0));
}
