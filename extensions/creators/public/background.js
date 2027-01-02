import { recordingUrl, studioUrl, trustedRecordingUrl } from './capture-hosts.js';
import { validCommand } from './commands.js';
import { displayForBounds, planDockPosition } from './layout.js';
import {
  BRIDGE_SCRIPTS,
  DOCK_PAGE,
  DOCK_PORT,
  DOCK_EDGES,
  FALLBACK_AREA,
  describe,
  dockStart,
  fromPage,
  fromRecordingPage,
  pageUrl,
  respond,
  snapshotFrom,
} from './background-snapshot.js';
import { createLayoutAndPrompterHandlers } from './background-layout.js';
import { createStudioHandlers } from './background-studio.js';
import { createActionHandlers, registerContextAndInstallListeners } from './background-menus.js';
import { createDesk } from './background-desk.js';

// LinearBits Creators keeps every control off the recorded page. The dock and the prompter
// are separate Chrome windows, so an OBS Window Capture of the page records only the page
// and the marks drawn on it. The page runs content.js (a bridge with no UI) and, when the
// site has no overlay of its own, the injected tools.js drawing engine.

const docks = new Set();
const snapshots = new Map();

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
    ...(await desk.state()),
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
  desk.onTarget(tab);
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
  const { captureDockEdge } = await chrome.storage.local.get('captureDockEdge');
  const position = DOCK_EDGES.includes(captureDockEdge) ? captureDockEdge : 'bottom-center';
  const planned = planDockPosition(area, dockStart(position), position);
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

const layoutHandlers = createLayoutAndPrompterHandlers({
  once,
  serial,
  liveWindow,
  targetTab,
  setTarget,
  displayFor,
  anchorWindow,
  broadcast,
  openDock,
  setCachedPrompterWindowId: (id) => {
    cachedPrompterWindowId = id;
  },
});

const studioHandlers = createStudioHandlers({
  showPrompter: layoutHandlers.showPrompter,
  lastNormalWindowId: layoutHandlers.lastNormalWindowId,
});

const desk = createDesk({
  targetTab,
  dockOpen: () => liveWindow('captureDockWindowId'),
  snapshots,
  docks,
  broadcast,
});

// ── Commands to the page ──────────────────────────────────────────────────────────────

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
  if (!(await studioHandlers.configuredStudioSender(sender))) return { ok: false };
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

// ── Message routing ───────────────────────────────────────────────────────────────────

const { dockAction, menuAction } = createActionHandlers({
  layoutHandlers,
  studioHandlers,
  liveWindow,
  displayFor,
  openDock,
  desk,
});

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
    case 'creators-kit-event':
      return respond(desk.onEvent(message, sender), sendResponse);
    case 'capture-menu-action':
      return respond(menuAction(message, sender), sendResponse, {
        ok: false,
        error: 'Could not open LinearBits Creators.',
      });
    case 'import-studio-script':
      return respond(studioHandlers.importStudioScript(message, sender), sendResponse);
    case 'save-prompter-script':
      return respond(studioHandlers.savePrompterScript(message, sender), sendResponse);
    case 'read-prompter-notes':
      return respond(studioHandlers.readPrompterNotes(message, sender), sendResponse);
    case 'studio-notes-updated':
      return respond(studioHandlers.notifyStudioNotes(message.source, sender), sendResponse);
    case 'read-local-drafts':
      return respond(studioHandlers.readLocalDrafts(sender), sendResponse);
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
    .catch((err) => {
      console.warn('Could not send initial dock state:', err);
    });
});

// ── Browser events ────────────────────────────────────────────────────────────────────

chrome.action.onClicked.addListener((tab) => {
  void openDock(tab).catch((err) => {
    console.warn('Could not open capture dock:', err);
  });
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-prompter')
    void layoutHandlers.togglePrompter().catch((err) => {
      console.warn('Could not toggle prompter:', err);
    });
  else if (command === 'prompter-play')
    void layoutHandlers.prompterKey(' ').catch((err) => {
      console.warn('Could not toggle prompter playback:', err);
    });
  else if (command === 'clear-marks')
    void liveWindow('captureDockWindowId')
      .then((dock) => deliver({ type: 'clear' }, { attach: Boolean(dock), inject: Boolean(dock) }))
      .catch((err) => {
        console.warn('Could not clear capture marks:', err);
      });
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void chrome.tabs
    .get(tabId)
    .then(setTarget)
    .catch((err) => {
      console.warn('Could not update active capture target:', err);
    });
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
  if (change.status === 'loading') desk.onLoading(tabId);
  if (!change.url && !change.title && change.status !== 'complete') return;
  void chrome.storage.session
    .get('captureTargetTabId')
    .then(async ({ captureTargetTabId }) => {
      if (captureTargetTabId === tabId) {
        broadcast();
        if (recordingUrl(tab.url)) desk.onTarget(tab);
        return;
      }
      if (!tab.active || !recordingUrl(tab.url)) return;
      const win = await chrome.windows.get(tab.windowId).catch(() => null);
      if (win?.focused) await setTarget(tab);
    })
    .catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  snapshots.delete(tabId);
  tabQueues.delete(tabId);
  desk.onRemoved(tabId);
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
          for (const [prompterTab] of stale) {
            if (next[prompterTab] === tabId) delete next[prompterTab];
          }
          await chrome.storage.session.set({ captureBridgeHolds: next });
        });
    })
    .then(broadcast)
    .catch(() => {});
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
      layoutHandlers.flushPrompterBounds();
      cachedPrompterWindowId = null;
      await chrome.storage.session.remove('capturePrompterWindowId');
    }
    return { dockClosed, prompterClosed };
  }).then(async ({ dockClosed, prompterClosed }) => {
    // Closing the dock hands the page back: marks clear and the site panel returns.
    if (dockClosed) await desk.onDockClosed().then(detachAll, detachAll);
    if (prompterClosed) broadcast();
  }).catch(() => {});
});

chrome.windows.onBoundsChanged?.addListener((win) => {
  if (cachedPrompterWindowId !== undefined) {
    if (cachedPrompterWindowId === win.id) layoutHandlers.schedulePrompterBounds(win);
    return;
  }
  void chrome.storage.session
    .get('capturePrompterWindowId')
    .then(({ capturePrompterWindowId }) => {
      cachedPrompterWindowId = Number.isInteger(capturePrompterWindowId)
        ? capturePrompterWindowId
        : null;
      if (cachedPrompterWindowId === win.id) layoutHandlers.schedulePrompterBounds(win);
    })
    .catch(() => {});
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.studioUrl) broadcast();
});

registerContextAndInstallListeners({ setTarget, openDock, liveWindow, deliver, docks });
