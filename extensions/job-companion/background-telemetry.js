import { detectAts } from './extract.js';

// Opt-in fleet telemetry (POST /api/extension/v1/telemetry): counts of
// extraction methods, fill coverage, dead-letter codes and AI Apply endings per
// ATS. Events carry slugs and numbers only, never a URL, title, company or answer.
export const TELEMETRY_KEY = 'companion:telemetry';
export const TELEMETRY_ALARM = 'companion-telemetry';
export const TELEMETRY_PATH = '/api/extension/v1/telemetry';
export const TELEMETRY_MAX_QUEUE = 1000;
export const TELEMETRY_MAX_BATCH = 200;
export const TELEMETRY_INTERVAL_MS = 60 * 60 * 1000;
export const TELEMETRY_DISABLED_PAUSE_MS = 24 * 60 * 60 * 1000;
// Company careers sites are not named: only ATS and job-board domains are.
export const TELEMETRY_OTHER_HOST = 'other.invalid';
const TELEMETRY_MAX_BODY = 60 * 1024;
const TELEMETRY_TIMEOUT_MS = 15_000;
// A periodic alarm can fire a little early; a 61-minute period keeps sends an hour apart.
const TELEMETRY_ALARM_MINUTES = 61;
const TELEMETRY_SLUG = /^[a-z0-9_-]+$/;
const TELEMETRY_HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const TELEMETRY_SECOND_LEVEL = /^(?:co|com|org|net|ac|gov|edu|ltd|plc|ne|or)$/;
const TELEMETRY_METHODS = new Set(['jsonld', 'adapter', 'dom', 'frame', 'fallback']);
const TELEMETRY_OUTCOMES = new Set(['submitted', 'needs_user', 'failed', 'canceled']);
const TELEMETRY_BUILDS = new Set(['store', 'dev', 'workspace', 'worker']);

export function telemetrySlug(value, max = 32) {
  const slug = String(value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max);
  return TELEMETRY_SLUG.test(slug) ? slug : '';
}

export function telemetryRegistrableDomain(hostname) {
  const labels = String(hostname || '')
    .toLowerCase()
    .replace(/\.+$/, '')
    .split('.')
    .filter(Boolean);
  if (labels.length < 2) return '';
  const keep = labels.length > 2 && TELEMETRY_SECOND_LEVEL.test(labels.at(-2)) && labels.at(-1).length === 2 ? 3 : 2;
  const domain = labels.slice(-keep).join('.');
  return TELEMETRY_HOSTNAME.test(domain) ? domain : '';
}

// The page's ATS slug and the domain it is reported under.
export function telemetrySite(rawUrl) {
  let url = null;
  try {
    url = new URL(String(rawUrl || ''));
  } catch {
    url = null;
  }
  const ats = url && /^https?:$/.test(url.protocol) ? detectAts(url.href) : 'generic';
  if (!url || ats === 'generic') return { host: TELEMETRY_OTHER_HOST, ats: '' };
  return { host: telemetryRegistrableDomain(url.hostname) || TELEMETRY_OTHER_HOST, ats: telemetrySlug(ats) };
}

export function telemetryDay(now) {
  return new Date(now).toISOString().slice(0, 10);
}

const telemetryCount = (value, max) => {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(0, number)) : 0;
};

// Builds one contract-valid event, or null.
export function telemetryEvent(type, fields, meta) {
  const version = String(meta?.version || '');
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version) || version.length > 16) return null;
  if (!TELEMETRY_BUILDS.has(meta?.build)) return null;
  const site = telemetrySite(fields?.url);
  const base = {
    type,
    version,
    build: meta.build,
    day: telemetryDay(meta.now),
    host: site.host,
    ats: telemetrySlug(fields?.ats, 32) || site.ats,
  };
  if (type === 'extraction') {
    const method = TELEMETRY_METHODS.has(fields?.method) ? fields.method : 'fallback';
    return { ...base, method, confidence: telemetryCount(fields?.confidence, 100) };
  }
  if (type === 'fill') {
    const provider = telemetrySlug(fields?.provider, 32) || 'generic';
    const total = telemetryCount(fields?.total, 500);
    return { ...base, provider, filled: Math.min(total, telemetryCount(fields?.filled, 500)), total };
  }
  if (type === 'deadLetter') {
    const code = telemetrySlug(fields?.code, 48);
    return code ? { ...base, code } : null;
  }
  if (type === 'runner') {
    if (!TELEMETRY_OUTCOMES.has(fields?.outcome)) return null;
    return { ...base, reason: telemetrySlug(fields?.reason, 48) || 'none', outcome: fields.outcome };
  }
  return null;
}

// extract.js names its detection method; the contract groups them.
export function telemetryExtractionMethod(job, { frame = false } = {}) {
  if (frame) return 'frame';
  const method = String(job?.detection?.method || '');
  if (method === 'json-ld') return 'jsonld';
  if (method.startsWith('ats-')) return 'adapter';
  if (method === 'dom') return 'dom';
  return 'fallback';
}

const telemetryOff = () => ({ enabled: false, queue: [], lastAttemptAt: 0, pausedUntil: 0, unavailableVersion: '' });

export function createTelemetry(deps) {
  const {
    extensionApi,
    getSettings,
    version,
    build,
    clientHeaders = {},
    now = () => Date.now(),
    fetchImpl = (...args) => globalThis.fetch(...args),
  } = deps;
  let chain = Promise.resolve();
  const seenExtractions = new Set();

  const serial = (task) => {
    const run = chain.then(task, task);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  const read = async () => {
    const stored = await extensionApi.storage.local.get(TELEMETRY_KEY);
    const value = stored?.[TELEMETRY_KEY];
    if (!value || typeof value !== 'object') return telemetryOff();
    return {
      ...telemetryOff(),
      ...value,
      enabled: value.enabled === true,
      queue: Array.isArray(value.queue) ? value.queue.slice(-TELEMETRY_MAX_QUEUE) : [],
    };
  };
  const write = (state) => extensionApi.storage.local.set({ [TELEMETRY_KEY]: state });
  const schedule = () =>
    extensionApi.alarms?.create?.(TELEMETRY_ALARM, { periodInMinutes: TELEMETRY_ALARM_MINUTES });
  const unschedule = () => Promise.resolve(extensionApi.alarms?.clear?.(TELEMETRY_ALARM)).catch(() => false);

  async function status() {
    const state = await read();
    return {
      enabled: state.enabled,
      queued: state.queue.length,
      lastAttemptAt: state.lastAttemptAt || 0,
      pausedUntil: state.pausedUntil > now() ? state.pausedUntil : 0,
      unavailable: state.unavailableVersion === version,
    };
  }

  // Turning it off drops what was waiting to be sent.
  function setEnabled(enabled) {
    return serial(async () => {
      const state = await read();
      const next = enabled === true ? { ...state, enabled: true } : { ...telemetryOff(), unavailableVersion: state.unavailableVersion };
      await write(next);
      if (next.enabled) schedule();
      else await unschedule();
      return next.enabled;
    });
  }

  function record(type, fields = {}) {
    return serial(async () => {
      const state = await read();
      if (!state.enabled || state.unavailableVersion === version) return false;
      const event = telemetryEvent(type, fields, { version, build, now: now() });
      if (!event) return false;
      const queue = [...state.queue, event].slice(-TELEMETRY_MAX_QUEUE);
      await write({ ...state, queue });
      return true;
    }).catch(() => false);
  }

  // One event per page per service-worker lifetime: the overlay and popup
  // extract the same page many times.
  function recordExtraction(job, { tabId = 0, frame = false } = {}) {
    const key = `${tabId}|${job?.fingerprint || job?.canonicalUrl || ''}`;
    if (!job || seenExtractions.has(key)) return Promise.resolve(false);
    if (seenExtractions.size >= 500) seenExtractions.clear();
    seenExtractions.add(key);
    const confidence = Number(job?.detection?.confidence);
    return record('extraction', {
      url: job.canonicalUrl || job.url,
      ats: job.ats === 'generic' ? '' : job.ats,
      method: telemetryExtractionMethod(job, { frame }),
      confidence: Number.isFinite(confidence) ? Math.round(confidence * 100) : 0,
    });
  }

  function recordFill(tabUrl, results) {
    let provider = '';
    let filled = 0;
    let total = 0;
    for (const entry of Array.isArray(results) ? results : []) {
      const res = entry?.result;
      if (!res || typeof res !== 'object' || res.dryRun || !res.coverage) continue;
      provider ||= res.providerId || res.provider || '';
      const done = Number(res.coverage.filled || 0) + Number(res.coverage.generic || 0);
      filled += done;
      total += done + (Array.isArray(res.remaining) ? res.remaining.length : 0);
    }
    if (!total) return Promise.resolve(false);
    return record('fill', { url: tabUrl, provider, filled, total });
  }

  function recordDeadLetter(operation) {
    const reason = telemetrySlug(operation?.terminalReason, 32) || 'terminal';
    const status = Number(operation?.terminalStatus) || 0;
    return record('deadLetter', {
      url: operation?.payload?.canonicalUrl,
      code: status ? `${reason}-${status}` : reason,
    });
  }

  function recordRunner({ outcome, reason, applyUrl, atsProvider }) {
    // A run the server put back in the queue failed here.
    return record('runner', { url: applyUrl, ats: atsProvider, outcome: outcome === 'requeued' ? 'failed' : outcome, reason });
  }

  // Sends one batch at most once an hour. 404 means this server has no
  // telemetry: nothing more is sent until the extension updates.
  function flush({ force = false } = {}) {
    return serial(async () => {
      const state = await read();
      const at = now();
      if (!state.enabled || !state.queue.length) return { sent: 0 };
      if (state.unavailableVersion === version || state.pausedUntil > at) return { sent: 0 };
      if (!force && at - (state.lastAttemptAt || 0) < TELEMETRY_INTERVAL_MS) return { sent: 0 };
      const settings = await getSettings();
      if (!settings?.connectionToken || !settings.apiBase) return { sent: 0 };
      let events = state.queue.slice(0, TELEMETRY_MAX_BATCH);
      while (events.length > 1 && JSON.stringify({ events }).length > TELEMETRY_MAX_BODY) {
        events = events.slice(0, Math.ceil(events.length / 2));
      }
      // record() waits behind this flush, so the queue cannot change meanwhile.
      const attempted = { ...state, lastAttemptAt: at };
      await write(attempted);
      let response;
      try {
        response = await fetchImpl(`${settings.apiBase}${TELEMETRY_PATH}`, {
          method: 'POST',
          credentials: 'omit',
          headers: {
            'Content-Type': 'application/json',
            ...clientHeaders,
            Authorization: `Bearer ${settings.connectionToken}`,
          },
          body: JSON.stringify({ events }),
          signal: AbortSignal.timeout(TELEMETRY_TIMEOUT_MS),
        });
      } catch {
        return { sent: 0, status: 0 };
      }
      const code = response.status;
      const remaining = attempted.queue.slice(events.length);
      if (code >= 200 && code < 300) {
        await write({ ...attempted, queue: remaining });
        return { sent: events.length, status: code };
      }
      if (code === 400 || code === 413) {
        await write({ ...attempted, queue: remaining });
        return { sent: 0, dropped: events.length, status: code };
      }
      if (code === 404) {
        await write({ ...attempted, queue: [], unavailableVersion: version });
        await unschedule();
        return { sent: 0, status: code };
      }
      if (code === 429) {
        const seconds = Number(response.headers?.get?.('Retry-After'));
        const wait = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : TELEMETRY_INTERVAL_MS;
        await write({ ...attempted, pausedUntil: at + Math.min(wait, TELEMETRY_DISABLED_PAUSE_MS) });
        return { sent: 0, status: code };
      }
      if (code === 403) {
        const body = await response.json().catch(() => null);
        if (body?.code === 'telemetry_disabled') {
          await write({ ...attempted, pausedUntil: at + TELEMETRY_DISABLED_PAUSE_MS });
        }
      }
      return { sent: 0, status: code };
    });
  }

  function clear() {
    return serial(async () => {
      await extensionApi.storage.local.remove(TELEMETRY_KEY);
      seenExtractions.clear();
      await unschedule();
    });
  }

  // A new extension version may reach a server that has telemetry.
  async function resume() {
    const state = await read();
    if (!state.enabled) return;
    if (state.unavailableVersion && state.unavailableVersion !== version) {
      await serial(async () => write({ ...(await read()), unavailableVersion: '' }));
    }
    if (state.unavailableVersion !== version) schedule();
  }

  return {
    status,
    setEnabled,
    record,
    recordExtraction,
    recordFill,
    recordDeadLetter,
    recordRunner,
    flush,
    clear,
    resume,
  };
}
