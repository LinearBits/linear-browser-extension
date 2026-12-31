import { studioUrl } from './capture-hosts.js';
import { makeRoomForDock, planLayout, prompterDefaultSize, visibleShare } from './layout.js';
import {
  FALLBACK_AREA,
  PROMPTER_KEYS,
  PROMPTER_PAGE,
  pageUrl,
  savedBounds,
  settle,
  validRect,
} from './background-snapshot.js';

const boundsOf = ({ left, top, width, height }) => ({ left, top, width, height });
const sameBounds = (a, b) =>
  Boolean(a) && Object.keys(boundsOf(a)).every((key) => Math.abs(a[key] - b[key]) <= 2);

export function createLayoutAndPrompterHandlers({
  once,
  serial,
  liveWindow,
  targetTab,
  setTarget,
  displayFor,
  anchorWindow,
  broadcast,
  openDock,
  setCachedPrompterWindowId,
}) {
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

  /** The dock settled at `rect`: shorten or shift the recorded window so clicking it never buries the dock. */
  async function makeRoom(rect, position = 'bottom-center') {
    const { captureDockMakeRoom } = await chrome.storage.local.get('captureDockMakeRoom');
    const tab = await targetTab();
    if (captureDockMakeRoom === false || !tab || !validRect(rect))
      return { ok: true, changed: false };
    const win = await chrome.windows.get(tab.windowId);
    if (win.state === 'fullscreen' || win.state === 'minimized')
      return { ok: true, changed: false };
    const { captureDockRoom: last } = await chrome.storage.session.get('captureDockRoom');
    const mine = last?.windowId === win.id && sameBounds(last.after, win) ? last : null;
    // A dock that moved to another edge first gives back the room it took on the last one.
    const base = mine && mine.position !== position ? { ...win, ...mine.before } : win;
    const room = makeRoomForDock(base, rect, position);
    if (!room && base === win) return { ok: true, changed: false };
    const before = mine?.before ?? boundsOf(win);
    const after = { ...boundsOf(base), ...room };
    // A maximized window restores to its old bounds; pin it to the bounds measured here instead.
    await chrome.windows.update(
      win.id,
      win.state === 'normal' ? after : { state: 'normal', ...after },
    );
    await chrome.storage.session.set({
      captureDockRoom: { windowId: win.id, position, before, after },
    });
    return { ok: true, changed: true };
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
    setCachedPrompterWindowId(created.id);
    await serial(() => chrome.storage.session.set({ capturePrompterWindowId: created.id }));
    broadcast();
    return created.id;
  }

  async function closePrompter() {
    flushPrompterBounds();
    const existing = await liveWindow('capturePrompterWindowId');
    setCachedPrompterWindowId(null);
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

  async function arrange({ size = 'fit', clean = false, dock, position = 'bottom-center' } = {}) {
    if (!['fit', '720p', '1080p'].includes(size)) return { ok: false, error: 'Unknown size.' };
    if (!validRect({ left: 0, top: 0, ...dock })) return { ok: false, error: 'Dock size missing.' };
    let tab = await targetTab();
    if (!tab) return { ok: false, error: 'Open a web page first.' };
    let movedToClean = false;
    if (clean) {
      const beforeWindowId = tab.windowId;
      tab = await cleanWindowFor(tab);
      movedToClean = tab.windowId !== beforeWindowId;
    }
    const fail = (error) => {
      if (movedToClean) broadcast();
      return { ok: false, error };
    };
    let win = await chrome.windows.get(tab.windowId);
    if (win.state !== 'normal') {
      await chrome.windows.update(win.id, { state: 'normal' });
      await settle();
      win = await chrome.windows.get(win.id);
    }
    const display = await displayFor(win);
    const area = display?.workArea;
    if (!area) return fail('Chrome could not read this screen.');
    // Space the OS keeps below the work area (a visible macOS Dock), for a hint in the dock.
    const reservedBelow = display.bounds
      ? display.bounds.top + display.bounds.height - (area.top + area.height)
      : 0;
    const before = await measure(tab.id);
    if (!before) return fail('Reload the web page, then try again.');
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
      position,
    });
    try {
      if (prompter && plan.prompter) await chrome.windows.update(prompter.id, plan.prompter);
      await chrome.windows.update(win.id, plan.target);
    } catch {
      return fail('This screen is too small for that layout. Try Fit screen.');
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
    const fallbackOrigin = configuredHome
      ? new URL(configuredHome).origin
      : 'https://linearbits.com';
    const origin = studio ? new URL(studio).origin : fallbackOrigin;
    const windowId = await lastNormalWindowId();
    const url = `${origin}/learn`;
    const tab = await chrome.tabs.create({ url, active: true, ...(windowId ? { windowId } : {}) });
    if (windowId) await chrome.windows.update(windowId, { focused: true });
    await setTarget({ ...tab, url: tab.url || tab.pendingUrl || url });
    return { ok: true };
  }

  return {
    flushPrompterBounds,
    schedulePrompterBounds,
    makeRoom,
    openPrompter,
    closePrompter,
    showPrompter,
    togglePrompter,
    prompterKey,
    arrange,
    restoreWindow,
    lastNormalWindowId,
    focusTarget,
    openSite,
  };
}
