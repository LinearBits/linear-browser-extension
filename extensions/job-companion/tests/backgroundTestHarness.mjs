import assert from 'node:assert/strict';
import './tokenVaultHarness.mjs';

export async function setupReliabilityHarness(t) {
  const now = Date.now();
  const storage = {
    linearJobSettings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://app.example.com',
      connectionToken: 'super-secret-token',
    },
    linearJobOutbox: [],
    linearJobStatusCache: {
      stale: {
        status: 'saved',
        canonicalUrl: 'https://stale.example.com/job',
        updatedAt: new Date(now - 20 * 24 * 60 * 60 * 1000).toISOString(),
      },
    },
    linearJobPendingSubmissions: {
      '9:0': { submittedAt: now - 31 * 60 * 1000, job: { title: 'Expired' } },
    },
  };
  const sessionStorage = {};
  const listeners = {};
  const badges = { text: [], color: [], title: [] };
  let watcherTeardowns = 0;
  const permissions = new Set([
    'https://jobs.example.com/*',
    'https://other.example.com/*',
    'https://api.example.com/*',
  ]);
  let registrations = [
    {
      id: 'linear-job-existing',
      matches: ['https://jobs.example.com/*', 'https://other.example.com/*'],
      js: ['watcher.js'],
      allFrames: true,
    },
    { id: 'another-extension', matches: ['https://unrelated.example.com/*'], js: ['unrelated.js'] },
  ];
  const event = (name) => ({
    addListener(listener) {
      listeners[name] = listener;
    },
  });
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  const originalAddEventListener = globalThis.addEventListener;
  globalThis.addEventListener = (name, listener) => {
    listeners[name] = listener;
  };
  globalThis.chrome = {
    runtime: {
      id: 'linear-job-extension',
      getURL: (filePath = '') => `chrome-extension://linear-job-extension/${filePath}`,
      getManifest: () => ({ version: '0.3.0' }),
      onMessage: event('message'),
      onInstalled: event('installed'),
      onStartup: event('startup'),
    },
    alarms: { create() {}, onAlarm: event('alarm') },
    tabs: {
      async query(query = {}) {
        if (query.url) {
          return [
            { id: 7, url: 'https://jobs.example.com/job/123' },
            { id: 8, url: 'https://jobs.example.com/job/456' },
          ];
        }
        return [{ id: 7, url: 'https://jobs.example.com/job/123' }];
      },
      onRemoved: event('tabRemoved'),
    },
    action: {
      async setBadgeText(value) {
        badges.text.push(value);
      },
      async setBadgeBackgroundColor(value) {
        badges.color.push(value);
      },
      async setTitle(value) {
        badges.title.push(value);
      },
    },
    permissions: {
      async contains({ origins }) {
        return origins.every((origin) => permissions.has(origin));
      },
      async remove({ origins }) {
        let changed = false;
        for (const origin of origins) changed = permissions.delete(origin) || changed;
        return changed;
      },
    },
    scripting: {
      async executeScript(options) {
        if (options?.func?.isPageDep) return [];
        if (!options.args) {
          watcherTeardowns += 1;
          return [{ frameId: 0, result: true }];
        }
        if (
          typeof options.args[0] === 'string' &&
          options.args[0].includes('finance.example.com')
        ) {
          return [
            {
              result: {
                url: options.args[0],
                canonicalUrl: options.args[0],
                externalId: 'loan-123',
                title: '',
                company: '',
                detection: { method: 'dom', confidence: 0.2 },
              },
            },
          ];
        }
        return [
          {
            result: {
              url: 'https://jobs.example.com/job/123',
              canonicalUrl: 'https://jobs.example.com/job/123',
              embeddedAtsOrigins: [],
              fingerprint: 'job-fingerprint',
              title: 'Platform Engineer',
              company: 'Linear Bits',
              description: 'Build and operate reliable products for teams around the world.',
              ats: 'generic',
              detection: { method: 'dom', confidence: 0.86 },
            },
          },
        ];
      },
      async getRegisteredContentScripts() {
        return registrations.map((registration) => ({ ...registration }));
      },
      async unregisterContentScripts({ ids }) {
        registrations = registrations.filter((registration) => !ids.includes(registration.id));
      },
      async registerContentScripts(next) {
        registrations.push(...next.map((registration) => ({ ...registration })));
      },
    },
    storage: {
      local: {
        async get(key) {
          if (Array.isArray(key))
            return Object.fromEntries(key.map((item) => [item, storage[item]]));
          if (key === 'linearJobNotesTags') return { [key]: structuredClone(storage[key]) };
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) {
          Object.assign(storage, values);
        },
        async remove(key) {
          for (const item of Array.isArray(key) ? key : [key]) delete storage[item];
        },
      },
      session: {
        async get(key) {
          return { [key]: structuredClone(sessionStorage[key]) };
        },
        async set(values) {
          Object.assign(sessionStorage, structuredClone(values));
        },
        async remove(key) {
          for (const item of Array.isArray(key) ? key : [key]) delete sessionStorage[item];
        },
      },
    },
  };

  let fetchMode = 'failure';
  let bootstrapAnswers = [];
  const requests = [];
  const acknowledgedCaptures = new Map();
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    if (
      String(url).endsWith('/applications/by-url') &&
      (fetchMode === 'lost-application-ack' || fetchMode === 'application-ack')
    ) {
      const id = options.headers['Idempotency-Key'];
      if (!acknowledgedCaptures.has(id)) {
        acknowledgedCaptures.set(id, JSON.parse(options.body).status);
      }
      return {
        ok: true,
        status: 200,
        async json() {
          if (fetchMode === 'lost-application-ack') throw new SyntaxError('missing acknowledgment');
          return { status: acknowledgedCaptures.get(id) };
        },
      };
    }
    if (['invalid-success', 'timeout-body', 'empty-success'].includes(fetchMode)) {
      return {
        ok: true,
        status: 200,
        async json() {
          if (fetchMode === 'empty-success') return {};
          if (fetchMode === 'timeout-body') {
            throw new DOMException('Aborted while reading', 'AbortError');
          }
          throw new SyntaxError('Invalid JSON');
        },
      };
    }
    if (fetchMode === 'scope') {
      return {
        ok: false,
        status: 403,
        async json() {
          return {
            error: 'Missing scope.',
            code: 'insufficient_scope',
            scope: 'applications:write',
          };
        },
      };
    }
    if (fetchMode !== 'success' && fetchMode !== 'unfinished') {
      const status =
        fetchMode === 'permanent'
          ? 400
          : fetchMode === 'authentication'
            ? 401
            : fetchMode === 'forbidden'
              ? 403
              : fetchMode === 'job-limit'
                ? 402
                : 503;
      return {
        ok: false,
        status,
        async json() {
          return {
            error: `do not retain ${url} or super-secret-token`,
            ...(status === 402 ? { reason: 'usage_limit_reached', key: 'tracked_jobs' } : {}),
          };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        if (String(url).endsWith('/bootstrap')) {
          return {
            apiVersion: '2026-11-11',
            profile: {
              profileId:
                options.headers.Authorization === 'Bearer other-account-token'
                  ? 'profile-b'
                  : 'profile-a',
              fullName:
                options.headers.Authorization === 'Bearer other-account-token'
                  ? 'Person B'
                  : 'Person A',
            },
            answers: bootstrapAnswers,
          };
        }
        if (String(url).includes('/answers/suggest')) {
          return fetchMode === 'unfinished'
            ? { answer: 'I led [[project]].', source: 'ai' }
            : { answer: '', source: 'none' };
        }
        return String(url).includes('/applications/by-url')
          ? { status: 'applied', matchScore: 82.4, matchVerdict: 'strong' }
          : { status: 'applied' };
      },
    };
  };

  t.after(() => {
    if (originalChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = originalChrome;
    globalThis.fetch = originalFetch;
    if (originalAddEventListener === undefined) delete globalThis.addEventListener;
    else globalThis.addEventListener = originalAddEventListener;
  });

  await import(`../background.js?reliability=${Date.now()}`);
  const send = (
    message,
    sender = {
      id: 'linear-job-extension',
      url: 'chrome-extension://linear-job-extension/popup.html',
    },
  ) =>
    new Promise((resolve) => {
      assert.equal(listeners.message(message, sender, resolve), true);
    });

  return {
    storage,
    sessionStorage,
    listeners,
    badges,
    permissions,
    requests,
    acknowledgedCaptures,
    send,
    getWatcherTeardowns: () => watcherTeardowns,
    getRegistrations: () => registrations,
    setFetchMode: (mode) => {
      fetchMode = mode;
    },
    setBootstrapAnswers: (answers) => {
      bootstrapAnswers = answers;
    },
  };
}
