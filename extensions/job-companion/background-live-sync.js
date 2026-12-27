// Two-way freshness with the Linear Jobs web app, and the "Apply with
// Companion" handoff: a tab opened from Linear Jobs (and every tab it opens)
// keeps the application it was opened for, so a LinkedIn → Workday hop
// updates that application instead of creating a second one. A capture uses
// the handoff only when it is the same posting (URL, catalog job, or company
// and title); a different posting in that tab drops it.
import { canonicalizeJobUrl } from './extract.js';
import { boundedText, catalogJobIdFrom, isRecord, sameWorkspaceOrigin } from './background-helpers.js';

const TAB_HANDOFF_KEY = 'linearJobTabHandoffsV1';
const TAB_HANDOFF_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_TAB_HANDOFFS = 50;
const MAX_CHANGED_IDS = 100;
const COMPANY_SUFFIX = /\b(?:inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|ag|sa|bv|pty|holdings?)\b/g;

function handoffText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

function handoffCompany(value) {
  return handoffText(value).replace(COMPANY_SUFFIX, ' ').replace(/\s+/g, ' ').trim();
}

function handoffUrl(value) {
  try {
    return canonicalizeJobUrl(boundedText(value, 2000)) || '';
  } catch {
    return '';
  }
}

/** Whether a captured job is the posting this tab was opened for. */
export function handoffMatchesJob(entry, job) {
  if (!isRecord(entry) || !isRecord(job)) return false;
  const url = handoffUrl(job.canonicalUrl || job.url);
  if (entry.url && url && entry.url === url) return true;
  const catalogJobId = catalogJobIdFrom(job.catalogJobId);
  if (entry.catalogJobId && catalogJobId) return entry.catalogJobId === catalogJobId;
  const company = handoffCompany(job.company);
  const title = handoffText(job.title);
  return Boolean(
    entry.company && entry.title && company && title && entry.company === company && entry.title === title,
  );
}

// Runs in the page. 'other' is a bridge that did not step aside: one from before it knew
// how, or another installed build. It answers first, so a second copy would not help.
function bridgeOnPage(replacedEvent) {
  if (globalThis.__linearBitsCompanionBridge) return 'live';
  window.dispatchEvent(new CustomEvent(replacedEvent));
  return document.documentElement.dataset.linearJobCompanion ? 'other' : 'none';
}

export function createLiveSync(deps) {
  const {
    extensionApi,
    isTrustedWorkspaceSenderUrl,
    getSettings,
    STATUS_KEY,
    withStatusCacheLock,
    readStatusCache,
    noteApplicationWrite,
  } = deps;
  const changedIds = new Set();
  const memoryHandoffs = new Map();

  function noteDelivered(body) {
    const id = boundedText(body?.application?.id || body?.applicationId, 80);
    if (id && changedIds.size < MAX_CHANGED_IDS) changedIds.add(id);
  }

  async function workspaceTabs() {
    const settings = await getSettings();
    if (!settings.connectionToken) return [];
    const tabs = await Promise.resolve(extensionApi.tabs?.query?.({})).catch(() => []);
    return (Array.isArray(tabs) ? tabs : []).filter(
      (tab) =>
        tab?.id &&
        isTrustedWorkspaceSenderUrl(tab.url) &&
        sameWorkspaceOrigin(tab.url, settings.appBase),
    );
  }

  // Chrome adds the bridge only on a full page load after the install: a Jobs page
  // that was already open, or reached from another LinearBits page, needs it now.
  async function connectPage(tab) {
    if (!tab?.id || tab.discarded || !isTrustedWorkspaceSenderUrl(tab.url)) return false;
    const target = { tabId: tab.id };
    const [probe] = await extensionApi.scripting.executeScript({
      target,
      func: bridgeOnPage,
      args: [`linear-job-companion:${extensionApi.runtime.id}:replaced`],
    });
    if (probe?.result !== 'none') return false;
    await extensionApi.scripting.executeScript({ target, files: ['linearbits-bridge.js'] });
    return true;
  }

  async function connectOpenPages() {
    const tabs = await extensionApi.tabs.query({});
    await Promise.allSettled(tabs.map(connectPage));
  }

  // linearbits-bridge.js posts these to the page as
  // {channel:'linear-job-companion', source:'linearbits-extension', type, ...data}.
  async function notifyWorkspaceTabs(type, data = {}, askingTabId = 0) {
    if (!extensionApi.tabs?.sendMessage) return 0;
    const tabs = await workspaceTabs().catch(() => []);
    const ids = new Set(tabs.map((tab) => tab.id));
    if (askingTabId) ids.add(askingTabId);
    await Promise.all(
      [...ids].map((id) =>
        Promise.resolve(
          extensionApi.tabs.sendMessage(id, { action: 'bridge:event', type, data }),
        ).catch(() => null),
      ),
    );
    return ids.size;
  }

  async function announceChanges() {
    if (!changedIds.size) return 0;
    const ids = [...changedIds];
    changedIds.clear();
    return notifyWorkspaceTabs('applicationsChanged', { ids });
  }

  // The web changed these applications: the next lookup must ask the server.
  async function forgetApplications(rawIds) {
    noteApplicationWrite?.();
    const ids = new Set(
      (Array.isArray(rawIds) ? rawIds : [])
        .slice(0, MAX_CHANGED_IDS)
        .map((id) => boundedText(id, 80))
        .filter(Boolean),
    );
    if (!ids.size) return { dropped: 0 };
    const dropped = await withStatusCacheLock(async () => {
      const cache = await readStatusCache();
      let removed = 0;
      for (const [key, record] of Object.entries(cache)) {
        const id = boundedText(record?.applicationId || record?.server?.id, 80);
        if (id && ids.has(id)) {
          delete cache[key];
          removed += 1;
        }
      }
      if (removed) await extensionApi.storage.local.set({ [STATUS_KEY]: cache });
      return removed;
    });
    noteApplicationWrite?.();
    return { dropped };
  }

  function handoffArea() {
    return extensionApi.storage?.session?.get ? extensionApi.storage.session : null;
  }

  async function readHandoffs() {
    const area = handoffArea();
    const stored = area ? (await area.get(TAB_HANDOFF_KEY))?.[TAB_HANDOFF_KEY] : memoryHandoffs.get(TAB_HANDOFF_KEY);
    return isRecord(stored) ? stored : {};
  }

  async function writeHandoffs(map, now = Date.now()) {
    const fresh = Object.entries(map)
      .filter(([, entry]) => isRecord(entry) && now - Number(entry.at || 0) <= TAB_HANDOFF_TTL_MS)
      .sort(([, left], [, right]) => Number(right.at) - Number(left.at))
      .slice(0, MAX_TAB_HANDOFFS);
    const next = Object.fromEntries(fresh);
    const area = handoffArea();
    if (area) await area.set({ [TAB_HANDOFF_KEY]: next });
    else memoryHandoffs.set(TAB_HANDOFF_KEY, next);
  }

  let handoffChain = Promise.resolve();
  function withHandoffs(task) {
    const run = handoffChain.then(async () => {
      const map = await readHandoffs();
      const result = await task(map);
      if (result?.changed) await writeHandoffs(map);
      return result?.value;
    });
    handoffChain = run.catch(() => undefined);
    return run;
  }

  async function rememberOpenedTab(tabId, handoff = {}, now = Date.now()) {
    const applicationId = boundedText(handoff?.applicationId, 80);
    const catalogJobId = catalogJobIdFrom(handoff?.catalogJobId ?? handoff?.jobId);
    if (!Number.isInteger(tabId) || tabId <= 0 || (!applicationId && !catalogJobId)) return false;
    const url = handoffUrl(handoff?.url);
    const title = handoffText(boundedText(handoff?.title, 200));
    const company = handoffCompany(boundedText(handoff?.company, 200));
    return withHandoffs((map) => {
      map[tabId] = {
        ...(applicationId ? { applicationId } : {}),
        ...(catalogJobId ? { catalogJobId } : {}),
        ...(url ? { url } : {}),
        ...(title ? { title } : {}),
        ...(company ? { company } : {}),
        at: now,
      };
      return { changed: true, value: true };
    });
  }

  // Follows openerTabId chains: the entry keeps the original open time.
  function handleTabCreated(tab) {
    const opener = Number(tab?.openerTabId);
    if (!tab?.id || !Number.isInteger(opener) || opener <= 0) return Promise.resolve(false);
    return withHandoffs((map) => {
      const parent = map[opener];
      if (!isRecord(parent) || Date.now() - Number(parent.at || 0) > TAB_HANDOFF_TTL_MS) return { value: false };
      map[tab.id] = { ...parent };
      return { changed: true, value: true };
    });
  }

  function handleTabRemoved(tabId) {
    return withHandoffs((map) => {
      if (!(tabId in map)) return { value: false };
      delete map[tabId];
      return { changed: true, value: true };
    });
  }

  // The handoff for a capture of `job` in this tab, or null. A capture of a
  // different posting means the tab moved on: its handoff is dropped.
  function handoffForTab(tabId, job, now = Date.now()) {
    if (!Number.isInteger(tabId) || tabId <= 0) return Promise.resolve(null);
    return withHandoffs((map) => {
      const entry = map[tabId];
      if (!isRecord(entry) || now - Number(entry.at || 0) > TAB_HANDOFF_TTL_MS) return { value: null };
      if (!handoffMatchesJob(entry, job)) {
        delete map[tabId];
        return { changed: true, value: null };
      }
      return {
        value: {
          ...(entry.applicationId ? { applicationId: entry.applicationId } : {}),
          ...(entry.catalogJobId ? { catalogJobId: entry.catalogJobId } : {}),
        },
      };
    });
  }

  // Non-destructive view of whether this tab's active Linear Jobs handoff
  // matches the inspected posting (or has moved on to another posting).
  function peekHandoffForTab(tabId, job, now = Date.now()) {
    if (!Number.isInteger(tabId) || tabId <= 0 || !isRecord(job)) return Promise.resolve(null);
    return withHandoffs((map) => {
      const entry = map[tabId];
      if (!isRecord(entry) || now - Number(entry.at || 0) > TAB_HANDOFF_TTL_MS) return { value: null };
      const matched = handoffMatchesJob(entry, job);
      return {
        value: {
          state: matched ? 'matched' : 'mismatch',
          ...(entry.applicationId ? { applicationId: entry.applicationId } : {}),
          ...(entry.catalogJobId ? { catalogJobId: entry.catalogJobId } : {}),
          ...(entry.title ? { title: entry.title } : {}),
          ...(entry.company ? { company: entry.company } : {}),
        },
      };
    });
  }

  return {
    noteDelivered,
    announceChanges,
    notifyWorkspaceTabs,
    connectPage,
    connectOpenPages,
    forgetApplications,
    rememberOpenedTab,
    handleTabCreated,
    handleTabRemoved,
    handoffForTab,
    peekHandoffForTab,
  };
}
