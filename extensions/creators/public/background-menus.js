import { recordingUrl } from './capture-hosts.js';
import { planDockPosition } from './layout.js';
import {
  BRIDGE_SCRIPTS,
  DOCK_PAGE,
  FALLBACK_AREA,
  OPTIONS_PAGE,
  PROMPTER_PAGE,
  fromPage,
} from './background-snapshot.js';

export function createActionHandlers({
  layoutHandlers,
  studioHandlers,
  liveWindow,
  displayFor,
  openDock,
}) {
  async function dockAction(message) {
    switch (message.action) {
      case 'toggle-prompter':
        await layoutHandlers.togglePrompter();
        return { ok: true };
      case 'open-prompter':
        await layoutHandlers.openPrompter();
        return { ok: true };
      case 'close-prompter':
        await layoutHandlers.closePrompter();
        return { ok: true };
      case 'prompter-key':
        return layoutHandlers.prompterKey(message.key);
      case 'arrange':
        return layoutHandlers.arrange(message);
      case 'restore-window':
        return layoutHandlers.restoreWindow();
      case 'make-room':
        return layoutHandlers.makeRoom(message.rect, message.position || 'bottom-center');
      case 'snap-edge': {
        const position = message.position || 'bottom-center';
        const dock = await liveWindow('captureDockWindowId');
        if (!dock) return { ok: false };
        const display = await displayFor(dock);
        const area = display?.workArea ?? FALLBACK_AREA;
        const planned = planDockPosition(
          area,
          { width: dock.width, height: dock.height },
          position,
        );
        await chrome.windows.update(dock.id, planned);
        await chrome.storage.local.set({ captureDockEdge: position });
        await layoutHandlers.makeRoom(planned, position);
        return { ok: true, position };
      }
      case 'focus-target':
        return layoutHandlers.focusTarget();
      case 'open-site':
        return layoutHandlers.openSite();
      case 'open-studio':
        await studioHandlers.showWorkspace();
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
      Boolean(await studioHandlers.configuredStudioSender(sender));
    if (!allowed) return { ok: false, error: 'Open LinearBits Creators from LinearBits.' };
    switch (message.action) {
      case 'show-tools':
      case 'prepare-clean-capture':
        await openDock();
        return { ok: true, mode: 'dock' };
      case 'open-prompter':
        await layoutHandlers.showPrompter();
        return { ok: true };
      case 'open-editor':
      case 'open-studio':
        await studioHandlers.showWorkspace();
        return { ok: true };
      default:
        return { ok: false, error: 'Unknown capture action.' };
    }
  }

  return { dockAction, menuAction };
}

const CONTEXT_ACTIONS = {
  'capture-spotlight': { title: 'Spotlight this', mode: 'spotlight' },
  'capture-zoom': { title: 'Zoom to this', mode: 'zoom' },
  'capture-frame': { title: 'Frame this', mode: 'frame' },
  'capture-blur': { title: 'Blur this', mode: 'blur' },
  'capture-hide': { title: 'Hide this for the take', hide: true },
};

export function registerContextAndInstallListeners({ setTarget, openDock, liveWindow, deliver }) {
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
}
