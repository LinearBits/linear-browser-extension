import {
  SCRIPT_PREFIX,
  SELECTED_KEY,
  captureSourceKey,
  mergeCaptureImport,
  normalizeCaptureTransfer,
} from './captureImport.js';
import { isStudioPage, recordingUrl, studioUrl, trustedRecordingUrl } from './capture-hosts.js';
import { validCommand } from './commands.js';
import {
  displayForBounds,
  makeRoomAbove,
  makeRoomForDock,
  planDockPosition,
  planLayout,
  prompterDefaultSize,
  visibleShare,
} from './layout.js';

// LinearBits Creators keeps every control off the recorded page. The dock and the prompter
// are separate Chrome windows, so an OBS Window Capture of the page records only the page
// and the marks drawn on it. The page runs content.js (a bridge with no UI) and, when the
// site has no overlay of its own, the injected tools.js drawing engine.

const DOCK_PAGE = 'dock.html';
const PROMPTER_PAGE = 'prompter.html';
const OPTIONS_PAGE = 'options.html';
const BRIDGE_SCRIPTS = ['capture-origins.js', 'content.js'];
const DOCK_PORT = 'capture-dock';
const DOCK_START = { width: 900, height: 96 };
const FALLBACK_AREA = { left: 0, top: 0, width: 1440, height: 900 };
const PROMPTER_KEYS = new Set([
  ' ',
  'ArrowDown',
  'ArrowUp',
  '=',
  '-',
  '+',
  '_',
  '[',
  ']',
  'b',
  'r',
  'g',
  'm',
  'f',
  'v',
  'text-only',
]);

const docks = new Set();
const snapshots = new Map();

const pageUrl = (page) => chrome.runtime.getURL(page);
const settle = (ms = 180) => new Promise((resolve) => setTimeout(resolve, ms));

function fromPage(sender, page) {
  const url = pageUrl(page);
  return sender?.url === url || Boolean(sender?.url?.startsWith(`${url}?`));
}

function fromRecordingPage(sender) {
  return typeof sender?.tab?.id === 'number' && Boolean(recordingUrl(sender.url));
}

// A double click must not open two docks or two prompters: concurrent opens share one promise.
const opening = new Map();
function once(key, task) {
  if (!opening.has(key))
    opening.set(
      key,
      task().finally(() => opening.delete(key)),
    );
  return opening.get(key);
}

// Read-modify-write session updates share one queue so concurrent events never drop ids.
let queue = Promise.resolve();
function serial(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

let cachedPrompterWindowId;
let pendingPrompterBounds = null;
let prompterBoundsTimer = 0;

function flushPrompterBounds() {
  if (prompterBoundsTimer) {
    clearTimeout(prompterBoundsTimer);
    prompterBoundsTimer = 0;
  }
  const bounds = pendingPrompterBounds;
  pendingPrompterBounds = null;
  if (!bounds) return;
  void chrome.storage.local.set({ capturePrompterBounds: bounds }).catch(() => {});
}

function schedulePrompterBounds(win) {
  if (!savedBounds(win)) return;
  pendingPrompterBounds = { left: win.left, top: win.top, width: win.width, height: win.height };
  clearTimeout(prompterBoundsTimer);
  prompterBoundsTimer = setTimeout(flushPrompterBounds, 250);
}

async function liveWindow(key) {
  const { [key]: id } = await chrome.storage.session.get(key);
  if (!Number.isInteger(id)) {
    if (key === 'capturePrompterWindowId') cachedPrompterWindowId = null;
    return null;
  }
  try {
    const win = await chrome.windows.get(id);
    if (key === 'capturePrompterWindowId') cachedPrompterWindowId = win.id;
    return win;
  } catch {
    await chrome.storage.session.remove(key);
    if (key === 'capturePrompterWindowId') cachedPrompterWindowId = null;
    return null;
  }
}

async function targetTab() {
  const { captureTargetTabId: id } = await chrome.storage.session.get('captureTargetTabId');
  if (!Number.isInteger(id)) return null;
  try {
    const tab = await chrome.tabs.get(id);
    return recordingUrl(tab.url) ? tab : null;
  } catch {
    return null;
  }
}

function describe(tab) {
  const url = recordingUrl(tab.url);
  return {
    tabId: tab.id,
    windowId: tab.windowId,
    title: tab.title || url.hostname,
    host: url.host,
    path: `${url.pathname}${url.search}`.slice(0, 160),
  };
}

async function readSnapshot(tabId) {
  if (snapshots.has(tabId)) return snapshots.get(tabId);
  try {
    const reply = await chrome.tabs.sendMessage(tabId, { type: 'capture-state' });
    const snapshot = snapshotFrom(reply?.snapshot);
    snapshots.set(tabId, snapshot);
    return snapshot;
  } catch {
    return null;
  }
}

async function dockState() {
  const [tab, prompter, { captureCleanWindow: clean }, { studioUrl: savedStudio }] =
    await Promise.all([
      targetTab(),
      liveWindow('capturePrompterWindowId'),
      chrome.storage.session.get('captureCleanWindow'),
      chrome.storage.local.get('studioUrl'),
    ]);
  return {
    type: 'state',
    target: tab ? describe(tab) : null,
    snapshot: tab ? await readSnapshot(tab.id) : null,
    prompterOpen: Boolean(prompter),
    cleanWindow: Boolean(tab && clean?.tabId === tab.id),
    studio: Boolean(studioUrl(savedStudio)),
  };
}

let broadcastTimer = 0;
function broadcast() {
  if (docks.size === 0) return;
  clearTimeout(broadcastTimer);
  broadcastTimer = setTimeout(() => {
    void dockState()
      .then((state) => {
        for (const port of docks) {
          try {
            port.postMessage(state);
          } catch {
            docks.delete(port);
          }
        }
      })
      .catch(() => {});
  }, 16);
}

async function attachedTabs() {
  const { captureAttachedTabs: list } = await chrome.storage.session.get('captureAttachedTabs');
  return Array.isArray(list) ? list.filter(Number.isInteger) : [];
}

// "Attached" tells the page a remote owns the controls, so the site overlay hides its panel.
// A page that reloads asks again (capture-hello), so a known tab only needs telling on `force`.
async function attach(tabId, force = false) {
  const added = await serial(async () => {
    const list = await attachedTabs();
    if (list.includes(tabId)) return false;
    await chrome.storage.session.set({ captureAttachedTabs: [...list, tabId] });
    return true;
  });
  if (added || force)
    await chrome.tabs.sendMessage(tabId, { type: 'capture-remote-attached' }).catch(() => {});
}

async function bridgeHolds() {
  const { captureBridgeHolds: holds } = await chrome.storage.session.get('captureBridgeHolds');
  return holds && typeof holds === 'object' ? holds : {};
}

/** Is `tabId` still owned by a controller: the open dock, or a site prompter's bridge? */
async function held(tabId) {
  const { captureAttachedTabs: rawList, captureBridgeHolds: rawHolds } =
    await chrome.storage.session.get(['captureAttachedTabs', 'captureBridgeHolds']);
  const holds = rawHolds && typeof rawHolds === 'object' ? rawHolds : {};
  if (Object.values(holds).includes(tabId)) return true;
  const list = Array.isArray(rawList) ? rawList.filter(Number.isInteger) : [];
  if (!list.includes(tabId)) return false;
  return Boolean(await liveWindow('captureDockWindowId'));
}

async function releaseIfFree(tabId) {
  if (!(await held(tabId)))
    await chrome.tabs.sendMessage(tabId, { type: 'capture-remote-detached' }).catch(() => {});
}

async function detachAll() {
  // A dock reopened while this one closed owns the pages now.
  if (await liveWindow('captureDockWindowId')) return;
  const list = await serial(async () => {
    const current = await attachedTabs();
    await chrome.storage.session.remove('captureAttachedTabs');
    return current;
  });
  await Promise.all(list.map(releaseIfFree));
}

async function setTarget(tab) {
  if (typeof tab?.id !== 'number' || !recordingUrl(tab.url)) return false;
  const { captureTargetTabId } = await chrome.storage.session.get('captureTargetTabId');
  if (captureTargetTabId !== tab.id)
    await chrome.storage.session.set({ captureTargetTabId: tab.id });
  if (await liveWindow('captureDockWindowId')) await attach(tab.id);
  broadcast();
  return true;
}

async function displayFor(bounds) {
  try {
    return displayForBounds(await chrome.system.display.getInfo(), bounds);
  } catch {
    return null;
  }
}

async function anchorWindow() {
  const tab = await targetTab();
  if (tab) {
    try {
      return await chrome.windows.get(tab.windowId);
    } catch {
      // Fall through to the last focused window.
    }
  }
  try {
    return await chrome.windows.getLastFocused({ windowTypes: ['normal', 'popup'] });
  } catch {
    return null;
  }
}

// ── Dock ──────────────────────────────────────────────────────────────────────────────

async function openDock(sourceTab) {
  if (sourceTab) await setTarget(sourceTab);
  return once('dock', openDockWindow);
}

async function openDockWindow() {
  const existing = await liveWindow('captureDockWindowId');
  if (existing) {
    await chrome.windows.update(existing.id, { focused: true });
    return existing.id;
  }
  const area = (await displayFor(await anchorWindow()))?.workArea ?? FALLBACK_AREA;
  const width = Math.min(DOCK_START.width, area.width);
  const { captureDockEdge } = await chrome.storage.local.get('captureDockEdge');
  const position = captureDockEdge || 'bottom-center';
  const planned = planDockPosition(area, { width, height: DOCK_START.height }, position);
  const created = await chrome.windows.create({
    url: pageUrl(DOCK_PAGE),
    type: 'popup',
    focused: true,
    ...planned,
  });
  await serial(() => chrome.storage.session.set({ captureDockWindowId: created.id }));
  const tab = await targetTab();
  if (tab) await attach(tab.id, true);
  return created.id;
}

function validRect(rect) {
  return (
    Boolean(rect) &&
    ['left', 'top', 'width', 'height'].every((key) => Number.isFinite(rect[key])) &&
    rect.width >= 120 &&
    rect.height >= 40 &&
    rect.width <= 10000 &&
    rect.height <= 10000
  );
}

/** The dock settled at `rect`: shorten or shift the recorded window so clicking it never buries the dock. */
async function makeRoom(rect, position = 'bottom-center') {
  const { captureDockMakeRoom } = await chrome.storage.local.get('captureDockMakeRoom');
  const tab = await targetTab();
  if (captureDockMakeRoom === false || !tab || !validRect(rect))
    return { ok: true, changed: false };
  const win = await chrome.windows.get(tab.windowId);
  if (win.state === 'fullscreen' || win.state === 'minimized') return { ok: true, changed: false };
  const room = makeRoomForDock(win, rect, position);
  if (!room) return { ok: true, changed: false };
  // A maximized window restores to its old bounds; pin it to the bounds measured here instead.
  await chrome.windows.update(
    win.id,
    win.state === 'normal'
      ? room
      : {
          state: 'normal',
          left: room.left ?? win.left,
          top: room.top ?? win.top,
          width: room.width ?? win.width,
          height: room.height ?? win.height,
        },
  );
  return { ok: true, changed: true };
}

// ── Commands to the page ──────────────────────────────────────────────────────────────

/**
 * Sends a tool command to the linked page. A controller (the dock, the site prompter bridge)
 * attaches the page so its own panel hides; the clear shortcut with no dock open neither
 * attaches nor brings in the engine, so a page using its own overlay stays untouched.
 */
async function deliver(command, { attach: hold = true, inject = true } = {}) {
  if (!validCommand(command)) return { ok: false, error: 'That tool is not available.' };
  const tab = await targetTab();
  if (!tab) return { ok: false, error: 'Open a web page to draw on it.' };
  // One tab's commands land in order (a stamp's character before its tool), and a page
  // missing its bridge gets exactly one injection however many commands raced to it.
  return inTabOrder(tab.id, async () => {
    if (hold) await attach(tab.id);
    const message = { type: 'capture-command', command, inject };
    try {
      await chrome.tabs.sendMessage(tab.id, message);
    } catch {
      // Pages opened before the extension loaded have no bridge yet.
      if (!inject) return { ok: false };
      try {
        await once(`inject:${tab.id}`, () =>
          chrome.scripting.executeScript({ target: { tabId: tab.id }, files: BRIDGE_SCRIPTS }),
        );
        if (hold) await attach(tab.id, true);
        await chrome.tabs.sendMessage(tab.id, message);
      } catch {
        return { ok: false, error: 'Reload the web page, then try again.' };
      }
    }
    return { ok: true };
  });
}

const tabQueues = new Map();
function inTabOrder(tabId, task) {
  const run = (tabQueues.get(tabId) ?? Promise.resolve()).then(task, task);
  const tail = run
    .catch(() => {})
    .finally(() => {
      if (tabQueues.get(tabId) === tail) tabQueues.delete(tabId);
    });
  tabQueues.set(tabId, tail);
  return run;
}

/**
 * The site's popped-out teleprompter (Video Creatives / YouTube Studio) can drive the linked
 * page from another tab. Its own tab is never an external target: there it drives its overlay.
 */
async function sitePrompterBridge(message, sender) {
  if (!(await configuredStudioSender(sender))) return { ok: false };
  const prompterTab = sender.tab.id;
  const tab = await targetTab();
  if (message.action === 'detach' || !tab || tab.id === prompterTab) {
    await bridgeHold(prompterTab, null);
    return message.action === 'detach' ? { ok: true } : { ok: false };
  }
  await bridgeHold(prompterTab, tab.id);
  if (message.action === 'command') {
    const result = await deliver(message.command, { attach: false });
    if (!result.ok) return { ok: false };
  }
  return {
    ok: true,
    target: recordingUrl(tab.url).hostname,
    snapshot: await readSnapshot(tab.id),
  };
}

/** Each site prompter tab holds at most one page; moving or dropping the hold frees the old one. */
async function bridgeHold(prompterTab, tabId) {
  const change = await serial(async () => {
    const holds = await bridgeHolds();
    const previous = holds[prompterTab] ?? null;
    if (previous === tabId) return null;
    const next = { ...holds };
    if (tabId === null) delete next[prompterTab];
    else next[prompterTab] = tabId;
    await chrome.storage.session.set({ captureBridgeHolds: next });
    return { previous };
  });
  if (!change) return;
  if (change.previous !== null) await releaseIfFree(change.previous);
  if (tabId !== null)
    await chrome.tabs.sendMessage(tabId, { type: 'capture-remote-attached' }).catch(() => {});
}

// ── Prompter ──────────────────────────────────────────────────────────────────────────

function savedBounds(value) {
  return validRect(value) && value.width >= 320 && value.height >= 140 ? value : null;
}

function openPrompter() {
  return once('prompter', openPrompterWindow);
}

async function openPrompterWindow() {
  const existing = await liveWindow('capturePrompterWindowId');
  if (existing) {
    await chrome.windows.update(existing.id, { focused: true });
    return existing.id;
  }
  const [{ capturePrompterBounds }, displays] = await Promise.all([
    chrome.storage.local.get('capturePrompterBounds'),
    chrome.system.display.getInfo().catch(() => []),
  ]);
  let bounds = savedBounds(capturePrompterBounds);
  // Saved on a display that is no longer connected: fall back to the default strip.
  if (
    bounds &&
    visibleShare(
      bounds,
      displays.map((display) => display.workArea),
    ) < 0.6
  )
    bounds = null;
  if (!bounds) {
    const area = (await displayFor(await anchorWindow()))?.workArea ?? FALLBACK_AREA;
    const size = prompterDefaultSize(area);
    bounds = {
      ...size,
      left: area.left + Math.round((area.width - size.width) / 2),
      top: area.top,
    };
  }
  const created = await chrome.windows.create({
    url: `${pageUrl(PROMPTER_PAGE)}?surface=compact`,
    type: 'popup',
    focused: true,
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height,
  });
  cachedPrompterWindowId = created.id;
  await serial(() => chrome.storage.session.set({ capturePrompterWindowId: created.id }));
  broadcast();
  return created.id;
}

async function closePrompter() {
  flushPrompterBounds();
  const existing = await liveWindow('capturePrompterWindowId');
  cachedPrompterWindowId = null;
  if (existing) await chrome.windows.remove(existing.id);
  await chrome.storage.session.remove('capturePrompterWindowId');
  broadcast();
}

async function prompterPinned() {
  const { capturePrompterPinned } = await chrome.storage.session.get('capturePrompterPinned');
  return capturePrompterPinned === true && Boolean(await liveWindow('captureDockWindowId'));
}

async function prompterOnTop() {
  const { capturePrompterOnTop } = await chrome.storage.local.get('capturePrompterOnTop');
  return capturePrompterOnTop !== false;
}

// The prompter goes on top by default, and Chrome pins a window on top only from a click or key
// in the dock. A shortcut or the site cannot, so they bring the dock forward to ask for that key.
async function showPrompter() {
  if (!(await prompterOnTop())) return openPrompter();
  await chrome.storage.session.set({ capturePinAsk: Date.now() });
  return openDock();
}

async function togglePrompter() {
  if (await prompterPinned()) {
    await chrome.runtime.sendMessage({ type: 'capture-prompter-unpin' }).catch(() => {});
    return;
  }
  if (await liveWindow('capturePrompterWindowId')) await closePrompter();
  else await showPrompter();
}

async function prompterKey(key) {
  if (!PROMPTER_KEYS.has(key)) return { ok: false, error: 'Unknown prompter control.' };
  if (!(await liveWindow('capturePrompterWindowId')) && !(await prompterPinned())) {
    if (key !== ' ') return { ok: false, error: 'Open the prompter first.' };
    await showPrompter();
    return { ok: true, opened: true };
  }
  await chrome.runtime.sendMessage({ type: 'capture-prompter-key', key }).catch(() => {});
  return { ok: true };
}

// ── Recording layout ──────────────────────────────────────────────────────────────────

async function measure(tabId) {
  try {
    const [metrics, zoom] = await Promise.all([
      chrome.tabs.sendMessage(tabId, { type: 'capture-metrics' }),
      chrome.tabs.getZoom(tabId).catch(() => 1),
    ]);
    if (!Number.isFinite(metrics?.innerWidth) || !Number.isFinite(metrics?.innerHeight))
      return null;
    return {
      width: Math.round(metrics.innerWidth * zoom),
      height: Math.round(metrics.innerHeight * zoom),
      // devicePixelRatio already includes page zoom; the viewport above is in zoom-free DIPs.
      scale: Number.isFinite(metrics.devicePixelRatio) ? metrics.devicePixelRatio / zoom : 1,
    };
  } catch {
    return null;
  }
}

async function cleanWindowFor(tab) {
  const win = await chrome.windows.get(tab.windowId);
  if (win.type === 'popup') return tab;
  let created;
  try {
    created = await chrome.windows.create({ tabId: tab.id, type: 'popup', focused: true });
  } catch {
    return tab;
  }
  await chrome.storage.session.set({
    captureCleanWindow: {
      tabId: tab.id,
      windowId: created.id,
      fromWindowId: win.id,
      index: tab.index,
    },
  });
  await settle();
  return chrome.tabs.get(tab.id);
}

async function arrange({ size = 'fit', clean = false, dock } = {}) {
  if (!['fit', '720p', '1080p'].includes(size)) return { ok: false, error: 'Unknown size.' };
  if (!validRect({ left: 0, top: 0, ...dock })) return { ok: false, error: 'Dock size missing.' };
  let tab = await targetTab();
  if (!tab) return { ok: false, error: 'Open a web page first.' };
  if (clean) tab = await cleanWindowFor(tab);
  let win = await chrome.windows.get(tab.windowId);
  if (win.state !== 'normal') {
    await chrome.windows.update(win.id, { state: 'normal' });
    await settle();
    win = await chrome.windows.get(win.id);
  }
  const display = await displayFor(win);
  const area = display?.workArea;
  if (!area) return { ok: false, error: 'Chrome could not read this screen.' };
  // Space the OS keeps below the work area (a visible macOS Dock), for a hint in the dock.
  const reservedBelow = display.bounds
    ? display.bounds.top + display.bounds.height - (area.top + area.height)
    : 0;
  const before = await measure(tab.id);
  if (!before) return { ok: false, error: 'Reload the web page, then try again.' };
  const frame = {
    x: Math.max(0, win.width - before.width),
    y: Math.max(0, win.height - before.height),
  };
  const prompter = await liveWindow('capturePrompterWindowId');
  const plan = planLayout({
    workArea: area,
    frame,
    dock: { width: dock.width, height: dock.height },
    prompter: prompter ? { width: prompter.width, height: prompter.height } : null,
    size,
  });
  try {
    if (prompter && plan.prompter) await chrome.windows.update(prompter.id, plan.prompter);
    await chrome.windows.update(win.id, plan.target);
  } catch {
    return { ok: false, error: 'This screen is too small for that layout. Try Fit screen.' };
  }
  await settle();
  // Chrome can round the window frame; one corrective pass lands the exact viewport.
  let after = await measure(tab.id);
  if (after && (after.width !== plan.viewport.width || after.height !== plan.viewport.height)) {
    await chrome.windows
      .update(win.id, {
        width: plan.target.width + plan.viewport.width - after.width,
        height: plan.target.height + plan.viewport.height - after.height,
      })
      .catch(() => {});
    await settle();
    after = await measure(tab.id);
  }
  broadcast();
  return {
    ok: true,
    dock: plan.dock,
    fitted: plan.fitted,
    viewport: after ? { width: after.width, height: after.height } : plan.viewport,
    scale: after?.scale ?? before.scale,
    cropTop: frame.y,
    clean: win.type === 'popup',
    reservedBelow: Math.max(0, reservedBelow),
    workArea: area,
  };
}

async function restoreWindow() {
  const { captureCleanWindow: clean } = await chrome.storage.session.get('captureCleanWindow');
  await chrome.storage.session.remove('captureCleanWindow');
  if (!clean) return { ok: false, error: 'The page is already in a normal window.' };
  let tab;
  try {
    tab = await chrome.tabs.get(clean.tabId);
  } catch {
    broadcast();
    return { ok: false, error: 'That page was closed.' };
  }
  // Tabs move only between normal windows: lift the tab into a normal window first, then
  // slot it back where it came from (its temporary window closes once it is empty).
  let home;
  try {
    home = await chrome.windows.create({ tabId: tab.id, type: 'normal', focused: true });
  } catch {
    await chrome.windows.create({ url: tab.url, type: 'normal', focused: true });
    await chrome.tabs.remove(tab.id).catch(() => {});
    broadcast();
    return { ok: true };
  }
  try {
    await chrome.windows.get(clean.fromWindowId);
    await chrome.tabs.move(tab.id, { windowId: clean.fromWindowId, index: clean.index ?? -1 });
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(clean.fromWindowId, { focused: true });
  } catch {
    // The original window was closed; the new normal window is home now.
    await chrome.windows.update(home.id, { focused: true }).catch(() => {});
  }
  broadcast();
  return { ok: true };
}

async function lastNormalWindowId() {
  try {
    return (await chrome.windows.getLastFocused({ windowTypes: ['normal'] })).id;
  } catch {
    return undefined;
  }
}

async function focusTarget() {
  const tab = await targetTab();
  if (!tab) return { ok: false, error: 'No web page is linked.' };
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  return { ok: true };
}

async function openSite() {
  const { studioUrl: saved } = await chrome.storage.local.get('studioUrl');
  const studio = studioUrl(saved);
  const configuredHome = chrome.runtime?.getManifest?.()?.homepage_url;
  const fallbackOrigin = configuredHome ? new URL(configuredHome).origin : 'https://linearbits.com';
  const origin = studio ? new URL(studio).origin : fallbackOrigin;
  const windowId = await lastNormalWindowId();
  const url = `${origin}/learn`;
  const tab = await chrome.tabs.create({ url, active: true, ...(windowId ? { windowId } : {}) });
  if (windowId) await chrome.windows.update(windowId, { focused: true });
  await setTarget({ ...tab, url: tab.url || tab.pendingUrl || url });
  return { ok: true };
}

// ── Studio (scripts) ──────────────────────────────────────────────────────────────────

async function showWorkspace() {
  const { studioUrl: savedUrl } = await chrome.storage.local.get('studioUrl');
  const destination = studioUrl(savedUrl);
  if (!destination) {
    await chrome.runtime.openOptionsPage();
    return;
  }
  const { captureWorkspaceTabId } = await chrome.storage.session.get('captureWorkspaceTabId');
  if (Number.isInteger(captureWorkspaceTabId)) {
    try {
      const tab = await chrome.tabs.get(captureWorkspaceTabId);
      if (studioUrl(tab.url) === destination && isStudioPage(new URL(tab.url))) {
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
        return;
      }
    } catch {
      // The previous Studio tab was closed.
    }
  }
  const windowId = await lastNormalWindowId();
  const tab = await chrome.tabs.create({ url: destination, ...(windowId ? { windowId } : {}) });
  await chrome.storage.session.set({ captureWorkspaceTabId: tab.id });
  if (windowId) await chrome.windows.update(windowId, { focused: true });
}

async function configuredStudioSender(sender) {
  if (typeof sender?.url !== 'string') return null;
  const { studioUrl: savedUrl } = await chrome.storage.local.get('studioUrl');
  const configured = studioUrl(savedUrl);
  const source = recordingUrl(sender.url);
  if (!configured || !source) return null;
  return source.origin === new URL(configured).origin && isStudioPage(source) ? source : null;
}

let importQueue = Promise.resolve();
function serialImport(task) {
  const run = importQueue.then(task, task);
  importQueue = run.catch(() => {});
  return run;
}

const PROMPTER_PATCH_KEYS = new Set(['title', 'transcript', 'blocks', 'bookmarks', 'retakes']);

async function savePrompterScript(message, sender) {
  if (!fromPage(sender, PROMPTER_PAGE) && !fromPage(sender, DOCK_PAGE)) return { ok: false };
  const script = message?.script;
  if (!script || typeof script !== 'object' || !validId(script.id)) return { ok: false };
  const patch =
    message.patch && typeof message.patch === 'object'
      ? Object.fromEntries(
          Object.entries(message.patch).filter(([key]) => PROMPTER_PATCH_KEYS.has(key)),
        )
      : null;
  try {
    const merged = await serialImport(async () => {
      const key = `${SCRIPT_PREFIX}${script.id}`;
      const { [key]: existing } = await chrome.storage.local.get(key);
      let next;
      if (existing && typeof existing === 'object' && patch && Object.keys(patch).length > 0) {
        const previousTime = Date.parse(existing.updatedAt);
        const incomingTime = Date.parse(script.updatedAt);
        const updatedAt = new Date(
          Math.max(
            Date.now(),
            Number.isFinite(previousTime) ? previousTime + 1 : 0,
            Number.isFinite(incomingTime) ? incomingTime : 0,
          ),
        ).toISOString();
        next = { ...existing, ...patch, id: script.id, updatedAt };
      } else if (
        existing &&
        typeof existing === 'object' &&
        existing.source?.key &&
        script.source?.key === existing.source.key &&
        typeof existing.source.importedAt === 'string' &&
        typeof script.source.importedAt === 'string' &&
        existing.source.importedAt > script.source.importedAt
      ) {
        // Keep newer Studio import transcript/title/metadata while preserving prompter notes.
        const previousTime = Date.parse(existing.updatedAt);
        const updatedAt = new Date(
          Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0),
        ).toISOString();
        next = {
          ...existing,
          bookmarks: Array.isArray(script.bookmarks) ? script.bookmarks : existing.bookmarks,
          retakes: Array.isArray(script.retakes) ? script.retakes : existing.retakes,
          updatedAt,
        };
      } else {
        next = script;
      }
      await chrome.storage.local.set({ [key]: next });
      return next;
    });
    return { ok: true, script: merged };
  } catch {
    return { ok: false, error: 'Chrome could not save your notes.' };
  }
}

async function importStudioScript(message, sender) {
  try {
    if (typeof sender.tab?.id !== 'number')
      return { ok: false, error: 'Open this script from LinearBits Studio.' };
    const senderUrl = await configuredStudioSender(sender);
    if (!senderUrl)
      return { ok: false, error: 'This page is not the configured LinearBits Studio.' };
    const transfer = normalizeCaptureTransfer(message.payload, senderUrl.origin);
    if (!transfer) return { ok: false, error: 'This script is empty or too large to import.' };
    // The Video Studio's root page sends too; '' would fail the prompter's source check.
    transfer.source.studioPath = senderUrl.pathname.replace(/\/+$/, '') || '/';
    const action = await serialImport(async () => {
      const saved = await chrome.storage.local.get(null);
      const sourceKey = captureSourceKey(transfer.source);
      const existing = Object.entries(saved)
        .filter(([key]) => key.startsWith(SCRIPT_PREFIX))
        .map(([, value]) => value)
        .find((script) => script?.source?.key === sourceKey);
      const id = existing?.id || crypto.randomUUID();
      const script = mergeCaptureImport(existing, transfer, id, new Date().toISOString());
      await chrome.storage.local.set({ [`${SCRIPT_PREFIX}${id}`]: script, [SELECTED_KEY]: id });
      return existing ? 'updated' : 'imported';
    });
    if (message.openPrompter === true) await showPrompter();
    return { ok: true, action };
  } catch {
    return { ok: false, error: 'Chrome could not import this script. Check extension storage.' };
  }
}

const validId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200;

async function readPrompterNotes(message, sender) {
  try {
    const source = await configuredStudioSender(sender);
    if (!source || ![message.accountId, message.scriptId, message.versionId].every(validId))
      return { ok: false };
    const saved = await chrome.storage.local.get(null);
    const script = Object.entries(saved)
      .filter(([key]) => key.startsWith(SCRIPT_PREFIX))
      .map(([, value]) => value)
      .find(
        (item) =>
          item?.source?.origin === source.origin &&
          item.source.accountId === message.accountId &&
          item.source.scriptId === message.scriptId &&
          item.source.versionId === message.versionId,
      );
    if (!script) return { ok: false };
    return {
      ok: true,
      bookmarks: Array.isArray(script.bookmarks) ? script.bookmarks.slice(0, 500) : [],
      retakes: Array.isArray(script.retakes) ? script.retakes.slice(0, 500) : [],
    };
  } catch {
    return { ok: false };
  }
}

async function notifyStudioNotes(source, sender) {
  // The pinned prompter runs in the dock's Picture-in-Picture window, so it sends as the dock.
  if (!fromPage(sender, PROMPTER_PAGE) && !fromPage(sender, DOCK_PAGE)) return { ok: false };
  const { studioUrl: savedUrl } = await chrome.storage.local.get('studioUrl');
  const configured = studioUrl(savedUrl);
  if (
    !configured ||
    source?.origin !== new URL(configured).origin ||
    ![source.accountId, source.scriptId, source.versionId].every(validId)
  )
    return { ok: false };
  const tabs = await chrome.tabs.query({ url: `${source.origin}/*` });
  await Promise.all(
    tabs
      .filter((tab) => {
        const url = recordingUrl(tab.url);
        return url?.origin === source.origin && isStudioPage(url);
      })
      .map((tab) =>
        chrome.tabs
          .sendMessage(tab.id, {
            type: 'capture-notes-updated',
            accountId: source.accountId,
            scriptId: source.scriptId,
            versionId: source.versionId,
          })
          .catch(() => {}),
      ),
  );
  return { ok: true };
}

async function readLocalDrafts(sender) {
  try {
    if (!(await configuredStudioSender(sender))) return { ok: false };
    const saved = await chrome.storage.local.get(null);
    const drafts = [];
    let total = 0;
    for (const [key, value] of Object.entries(saved)) {
      if (
        !key.startsWith(SCRIPT_PREFIX) ||
        value?.source ||
        typeof value?.id !== 'string' ||
        typeof value?.title !== 'string' ||
        typeof value?.transcript !== 'string'
      )
        continue;
      const bytes = new TextEncoder().encode(JSON.stringify(value)).length;
      if (bytes > 1_000_000 || total + bytes > 4_000_000) continue;
      total += bytes;
      drafts.push(value);
      if (drafts.length === 100) break;
    }
    return { ok: true, drafts };
  } catch {
    return { ok: false };
  }
}

// ── Message routing ───────────────────────────────────────────────────────────────────

async function dockAction(message) {
  switch (message.action) {
    case 'toggle-prompter':
      await togglePrompter();
      return { ok: true };
    case 'open-prompter':
      await openPrompter();
      return { ok: true };
    case 'close-prompter':
      await closePrompter();
      return { ok: true };
    case 'prompter-key':
      return prompterKey(message.key);
    case 'arrange':
      return arrange(message);
    case 'restore-window':
      return restoreWindow();
    case 'make-room':
      return makeRoom(message.rect, message.position || 'bottom-center');
    case 'snap-edge': {
      const position = message.position || 'bottom-center';
      const dock = await liveWindow('captureDockWindowId');
      if (!dock) return { ok: false };
      const display = await displayFor(dock);
      const area = display?.workArea ?? FALLBACK_AREA;
      const planned = planDockPosition(area, { width: dock.width, height: dock.height }, position);
      await chrome.windows.update(dock.id, planned);
      await chrome.storage.local.set({ captureDockEdge: position });
      await makeRoom(planned, position);
      return { ok: true, position };
    }
    case 'focus-target':
      return focusTarget();
    case 'open-site':
      return openSite();
    case 'open-studio':
      await showWorkspace();
      return { ok: true };
    case 'open-options':
      await chrome.runtime.openOptionsPage();
      return { ok: true };
    default:
      return { ok: false, error: 'Unknown dock action.' };
  }
}

async function menuAction(message, sender) {
  const allowed =
    fromPage(sender, PROMPTER_PAGE) ||
    fromPage(sender, DOCK_PAGE) ||
    fromPage(sender, OPTIONS_PAGE) ||
    Boolean(await configuredStudioSender(sender));
  if (!allowed) return { ok: false, error: 'Open LinearBits Creators from LinearBits.' };
  switch (message.action) {
    case 'show-tools':
    case 'prepare-clean-capture':
      await openDock();
      return { ok: true, mode: 'dock' };
    case 'open-prompter':
      await showPrompter();
      return { ok: true };
    case 'open-editor':
    case 'open-studio':
      await showWorkspace();
      return { ok: true };
    default:
      return { ok: false, error: 'Unknown capture action.' };
  }
}

function respond(promise, sendResponse, fallback = { ok: false }) {
  promise.then(sendResponse).catch(() => sendResponse(fallback));
  return true;
}

const SNAPSHOT_FLAGS = [
  'open',
  'spotlight',
  'spotlightPulse',
  'countInActive',
  'canUndo',
  'canRedo',
  'readingGuide',
  'crosshair',
  'clickRipple',
  'cursorHalo',
  'keystrokeHud',
  'cometTrail',
  'lowerThird',
  'watermark',
  'complexityBadge',
  'letterbox',
  'agendaCard',
  'designMode',
  'freezeAnimations',
  'scrollLock',
  'autoScroll',
  'timerVisible',
  'timerRunning',
];
const SNAPSHOT_WORDS = [
  'tool',
  'strokeStyle',
  'activeStamp',
  'spotlightShape',
  'boardMode',
  'gridMode',
  'safeFrame',
  'pageFilter',
  'dockPosition',
  'arrowStyle',
  'blurStyle',
  'highlightBlend',
  'calloutSize',
  'calloutTheme',
  'letterboxRatio',
];
const SNAPSHOT_COUNTS = [
  'marks',
  'strokeWidth',
  'autoRedactedCount',
  'zappedCount',
  'timerSeconds',
  'vanishDuration',
  'loupeFactor',
  'loupeRadius',
];

/** Page state is untrusted: keep only known fields with the right shapes before the dock sees it. */
function snapshotFrom(value) {
  if (!value || typeof value !== 'object' || typeof value.tool !== 'string') return null;
  const snapshot = {};
  for (const key of SNAPSHOT_FLAGS) if (typeof value[key] === 'boolean') snapshot[key] = value[key];
  for (const key of SNAPSHOT_WORDS)
    if (typeof value[key] === 'string' && value[key].length <= 32) snapshot[key] = value[key];
  for (const key of SNAPSHOT_COUNTS)
    if (Number.isFinite(value[key]) && value[key] >= 0) snapshot[key] = value[key];
  for (const key of ['lowerThirdTitle', 'lowerThirdSubtitle', 'watermarkText'])
    if (typeof value[key] === 'string' && value[key].length <= 100) snapshot[key] = value[key];
  if (typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color))
    snapshot.color = value.color;
  if (value.zoomScale === null || Number.isFinite(value.zoomScale))
    snapshot.zoomScale = value.zoomScale;
  if (Array.isArray(value.savedSlots))
    snapshot.savedSlots = value.savedSlots.filter((slot) => [0, 1, 2, 3, 4].includes(slot));
  return snapshot;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message?.type) {
    case 'capture-dock-action':
      if (!fromPage(sender, DOCK_PAGE)) return false;
      return respond(dockAction(message), sendResponse, {
        ok: false,
        error: 'Chrome could not finish that. Try again.',
      });
    case 'capture-hello':
      if (!fromRecordingPage(sender)) return false;
      return respond(
        held(sender.tab.id).then((attached) => ({ attached })),
        sendResponse,
        { attached: false },
      );
    case 'capture-snapshot':
      if (!fromRecordingPage(sender)) return false;
      void chrome.tabs
        .get(sender.tab.id)
        .then((tab) => {
          if (recordingUrl(tab.url)?.origin !== recordingUrl(sender.url)?.origin) return;
          snapshots.set(sender.tab.id, snapshotFrom(message.snapshot));
          return chrome.storage.session.get('captureTargetTabId').then(({ captureTargetTabId }) => {
            if (captureTargetTabId === sender.tab.id) broadcast();
          });
        })
        .catch(() => {});
      return false;
    case 'capture-bridge':
      if (
        !trustedRecordingUrl(sender.url) ||
        !fromRecordingPage(sender) ||
        !['query', 'command', 'detach'].includes(message.action)
      )
        return false;
      return respond(sitePrompterBridge(message, sender), sendResponse);
    case 'capture-inject-engine':
      if (!fromRecordingPage(sender)) return false;
      return respond(
        chrome.scripting
          .executeScript({ target: { tabId: sender.tab.id }, files: ['tools.js'] })
          .then(() => ({ ok: true })),
        sendResponse,
      );
    case 'capture-menu-action':
      return respond(menuAction(message, sender), sendResponse, {
        ok: false,
        error: 'Could not open LinearBits Creators.',
      });
    case 'import-studio-script':
      return respond(importStudioScript(message, sender), sendResponse);
    case 'save-prompter-script':
      return respond(savePrompterScript(message, sender), sendResponse);
    case 'read-prompter-notes':
      return respond(readPrompterNotes(message, sender), sendResponse);
    case 'studio-notes-updated':
      return respond(notifyStudioNotes(message.source, sender), sendResponse);
    case 'read-local-drafts':
      return respond(readLocalDrafts(sender), sendResponse);
    default:
      return false;
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== DOCK_PORT || !fromPage(port.sender, DOCK_PAGE)) {
    port.disconnect();
    return;
  }
  docks.add(port);
  port.onDisconnect.addListener(() => docks.delete(port));
  port.onMessage.addListener((message) => {
    if (message?.type === 'facts') {
      // The dock hosts a pinned (Picture-in-Picture) prompter the window APIs cannot see.
      if (typeof message.prompterPinned === 'boolean')
        void chrome.storage.session.set({ capturePrompterPinned: message.prompterPinned });
      return;
    }
    if (message?.type !== 'command') return;
    void deliver(message.command).then((result) => {
      if (result.ok) return;
      try {
        port.postMessage({ type: 'error', error: result.error });
      } catch {
        // The dock closed while the command was in flight.
      }
    });
  });
  void targetTab()
    .then((tab) => (tab ? attach(tab.id, true) : undefined))
    .then(() => dockState())
    .then((state) => port.postMessage(state))
    .catch(() => {});
});

// ── Browser events ────────────────────────────────────────────────────────────────────

chrome.action.onClicked.addListener((tab) => {
  void openDock(tab).catch(() => {});
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-prompter') void togglePrompter().catch(() => {});
  else if (command === 'prompter-play') void prompterKey(' ').catch(() => {});
  else if (command === 'clear-marks')
    void liveWindow('captureDockWindowId')
      .then((dock) => deliver({ type: 'clear' }, { attach: Boolean(dock), inject: Boolean(dock) }))
      .catch(() => {});
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void chrome.tabs
    .get(tabId)
    .then(setTarget)
    .catch(() => {});
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  void chrome.tabs
    .query({ active: true, windowId })
    .then(([tab]) => setTarget(tab))
    .catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url || change.status === 'loading') snapshots.delete(tabId);
  if (!change.url && !change.title && change.status !== 'complete') return;
  void chrome.storage.session.get('captureTargetTabId').then(async ({ captureTargetTabId }) => {
    if (captureTargetTabId === tabId) {
      broadcast();
      return;
    }
    if (!tab.active || !recordingUrl(tab.url)) return;
    const win = await chrome.windows.get(tab.windowId).catch(() => null);
    if (win?.focused) await setTarget(tab);
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  snapshots.delete(tabId);
  tabQueues.delete(tabId);
  void serial(async () => {
    const [{ captureTargetTabId, captureCleanWindow }, list] = await Promise.all([
      chrome.storage.session.get(['captureTargetTabId', 'captureCleanWindow']),
      attachedTabs(),
    ]);
    if (captureTargetTabId === tabId) await chrome.storage.session.remove('captureTargetTabId');
    if (captureCleanWindow?.tabId === tabId)
      await chrome.storage.session.remove('captureCleanWindow');
    if (list.includes(tabId))
      await chrome.storage.session.set({ captureAttachedTabs: list.filter((id) => id !== tabId) });
  })
    .then(async () => {
      // A closed site-prompter tab gives back the page it held; a closed page drops its holds.
      const holds = await bridgeHolds();
      if (tabId in holds) await bridgeHold(tabId, null);
      const stale = Object.entries(holds).filter(([, held]) => held === tabId);
      if (stale.length)
        await serial(async () => {
          const next = { ...(await bridgeHolds()) };
          for (const [prompterTab] of stale) delete next[prompterTab];
          await chrome.storage.session.set({ captureBridgeHolds: next });
        });
    })
    .then(broadcast);
});

chrome.windows.onRemoved.addListener((windowId) => {
  void serial(async () => {
    const session = await chrome.storage.session.get([
      'captureDockWindowId',
      'capturePrompterWindowId',
    ]);
    // Only forget ids that still name this window; a reopened dock has already replaced it.
    const dockClosed = session.captureDockWindowId === windowId;
    if (dockClosed)
      await chrome.storage.session.remove(['captureDockWindowId', 'capturePrompterPinned']);
    const prompterClosed = session.capturePrompterWindowId === windowId;
    if (prompterClosed) {
      flushPrompterBounds();
      cachedPrompterWindowId = null;
      await chrome.storage.session.remove('capturePrompterWindowId');
    }
    return { dockClosed, prompterClosed };
  }).then(async ({ dockClosed, prompterClosed }) => {
    // Closing the dock hands the page back: marks clear and the site panel returns.
    if (dockClosed) await detachAll();
    if (prompterClosed) broadcast();
  });
});

chrome.windows.onBoundsChanged?.addListener((win) => {
  if (cachedPrompterWindowId !== undefined) {
    if (cachedPrompterWindowId === win.id) schedulePrompterBounds(win);
    return;
  }
  void chrome.storage.session.get('capturePrompterWindowId').then(({ capturePrompterWindowId }) => {
    cachedPrompterWindowId = Number.isInteger(capturePrompterWindowId)
      ? capturePrompterWindowId
      : null;
    if (cachedPrompterWindowId === win.id) schedulePrompterBounds(win);
  });
});

const RECORDING_PATTERNS = chrome.runtime.getManifest?.()?.content_scripts?.[0]?.matches ?? [
  'https://*/*',
  'http://*/*',
];

/** Pages open across an install or update: drop the old in-page bar and attach the new bridge. */
async function adoptOpenPages() {
  const tabs = await chrome.tabs.query({ url: RECORDING_PATTERNS }).catch(() => []);
  await Promise.all(
    tabs
      .filter((tab) => typeof tab.id === 'number' && recordingUrl(tab.url))
      .map(async (tab) => {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: BRIDGE_SCRIPTS,
          });
        } catch {
          // A discarded or crashed tab picks the bridge up on its next load.
        }
      }),
  );
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.studioUrl) broadcast();
});

// ── Right-click "focus on this" ───────────────────────────────────────────────────────

const CONTEXT_ACTIONS = {
  'capture-spotlight': { title: 'Spotlight this', mode: 'spotlight' },
  'capture-zoom': { title: 'Zoom to this', mode: 'zoom' },
  'capture-frame': { title: 'Frame this', mode: 'frame' },
  'capture-blur': { title: 'Blur this', mode: 'blur' },
  'capture-hide': { title: 'Hide this for the take', hide: true },
};

function createContextMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    const contexts = ['page', 'selection', 'link', 'image'];
    const base = { contexts, documentUrlPatterns: RECORDING_PATTERNS };
    chrome.contextMenus.create({ ...base, id: 'capture-root', title: 'LinearBits Creators' });
    for (const [id, { title }] of Object.entries(CONTEXT_ACTIONS))
      chrome.contextMenus.create({ ...base, id, parentId: 'capture-root', title });
    chrome.contextMenus.create({
      ...base,
      id: 'capture-sep',
      parentId: 'capture-root',
      type: 'separator',
    });
    chrome.contextMenus.create({
      ...base,
      id: 'capture-dock',
      parentId: 'capture-root',
      title: 'Show the dock',
    });
    chrome.contextMenus.create({
      ...base,
      id: 'capture-clear',
      parentId: 'capture-root',
      title: 'Clear annotations',
    });
    chrome.contextMenus.create({
      ...base,
      id: 'capture-reset',
      parentId: 'capture-root',
      title: 'Clear everything',
    });
  });
}

async function contextAction(menuItemId, tab) {
  if (!recordingUrl(tab?.url)) return;
  await setTarget(tab);
  if (menuItemId === 'capture-dock') {
    await openDock(tab);
    return;
  }
  // Any page action needs the dock, the place to adjust or undo it.
  if (!(await liveWindow('captureDockWindowId'))) await openDock(tab);
  if (menuItemId === 'capture-clear' || menuItemId === 'capture-reset') {
    await deliver({ type: menuItemId === 'capture-clear' ? 'clear' : 'reset-all' });
    return;
  }
  const action = CONTEXT_ACTIONS[menuItemId];
  if (!action) return;
  const picked = await chrome.tabs
    .sendMessage(tab.id, { type: 'capture-context-target' })
    .catch(() => null);
  if (action.hide) {
    if (picked) await deliver({ type: 'zap-point', x: picked.x, y: picked.y });
    return;
  }
  const rect =
    picked?.rect ??
    (picked ? { x: picked.x - 150, y: picked.y - 90, width: 300, height: 180 } : null);
  if (rect) await deliver({ type: 'focus-rect', mode: action.mode, rect });
}

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  void contextAction(info.menuItemId, tab).catch(() => {});
});

chrome.runtime.onInstalled.addListener(({ reason } = {}) => {
  createContextMenus();
  if (reason === 'install' || reason === 'update') void adoptOpenPages();
});
