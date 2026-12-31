import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// A small in-memory Chrome: enough windows, tabs, storage, and messaging to drive the
// service worker the way the dock, the page bridge, and Studio do.

// Most tests drive the separate prompter window, which is what "Keep on top" off gives; the
// default (on top, pinned from the dock) has its own test.
const local = { capturePrompterOnTop: false };
const session = {};
const tabs = new Map();
const windows = new Map();
const sentToTabs = [];
const runtimeBroadcasts = [];
const injected = [];
const listeners = {};
let nextTabId = 100;
let nextWindowId = 50;
let lastFocusedWindowId = 1;
let metrics = { innerWidth: 1000, innerHeight: 600, devicePixelRatio: 2 };
const bridgeless = new Set();

const on = (name) => ({ addListener: (listener) => (listeners[name] = listener) });

function storageArea(values) {
  return {
    async get(keys) {
      if (keys === null) return { ...values };
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(
        list.filter((key) => key in values).map((key) => [key, values[key]]),
      );
    },
    async set(next) {
      Object.assign(values, next);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) delete values[key];
    },
  };
}

function addWindow(fields) {
  const win = { id: nextWindowId++, type: 'normal', state: 'normal', focused: false, ...fields };
  windows.set(win.id, win);
  return win;
}

function addTab(fields) {
  const tab = { id: nextTabId++, active: true, index: 0, windowId: 1, title: 'Page', ...fields };
  tabs.set(tab.id, tab);
  return tab;
}

// The store package's manifest: scripts/package.mjs narrows the hosts to these.
const STORE_HOSTS = ['https://linearbits.com/*', 'https://www.linearbits.com/*'];

globalThis.chrome = {
  runtime: {
    getURL: (path) => `chrome-extension://test/${path}`,
    getManifest: () => ({ content_scripts: [{ matches: STORE_HOSTS }] }),
    onMessage: on('message'),
    onConnect: on('connect'),
    onInstalled: on('installed'),
    openOptionsPage: async () => {},
    async sendMessage(message) {
      runtimeBroadcasts.push(message);
    },
  },
  storage: {
    local: storageArea(local),
    session: storageArea(session),
    onChanged: on('storageChanged'),
  },
  action: { onClicked: on('action') },
  contextMenus: {
    items: [],
    removeAll(callback) {
      this.items = [];
      callback?.();
    },
    create(item) {
      this.items.push(item);
    },
    onClicked: on('contextClicked'),
  },
  commands: { onCommand: on('command') },
  system: {
    display: {
      async getInfo() {
        return [
          {
            isPrimary: true,
            bounds: { left: 0, top: 0, width: 1512, height: 982 },
            workArea: { left: 0, top: 38, width: 1512, height: 944 },
          },
        ];
      },
    },
  },
  scripting: {
    async executeScript(details) {
      injected.push(details);
      if (details.files?.includes('content.js')) bridgeless.delete(details.target.tabId);
    },
  },
  tabs: {
    onActivated: on('tabActivated'),
    onUpdated: on('tabUpdated'),
    onRemoved: on('tabRemoved'),
    async get(id) {
      if (!tabs.has(id)) throw new Error('No tab');
      return tabs.get(id);
    },
    async query({ url }) {
      const patterns = url === undefined ? [] : Array.isArray(url) ? url : [url];
      return [...tabs.values()].filter(
        (tab) =>
          patterns.length === 0 ||
          patterns.some((pattern) => tab.url?.startsWith(pattern.replace('*', ''))),
      );
    },
    async create({ url, windowId }) {
      return addTab({ url, windowId: windowId ?? 1 });
    },
    async update(id, changes) {
      Object.assign(tabs.get(id), changes);
      return tabs.get(id);
    },
    async move(id, { windowId, index }) {
      Object.assign(tabs.get(id), { windowId, index });
    },
    async remove(id) {
      tabs.delete(id);
    },
    async getZoom() {
      return 1;
    },
    async sendMessage(tabId, message) {
      if (bridgeless.has(tabId)) throw new Error('Could not establish connection');
      sentToTabs.push({ tabId, message });
      if (message.type === 'capture-state') return { snapshot: null };
      if (message.type === 'capture-metrics') return metrics;
      return { ok: true };
    },
  },
  windows: {
    WINDOW_ID_NONE: -1,
    onRemoved: on('windowRemoved'),
    onFocusChanged: on('windowFocus'),
    onBoundsChanged: on('windowBounds'),
    async create(options) {
      const win = addWindow({
        type: options.type ?? 'normal',
        left: options.left ?? 0,
        top: options.top ?? 0,
        width: options.width ?? 800,
        height: options.height ?? 600,
        focused: Boolean(options.focused),
      });
      if (options.tabId) {
        const tab = tabs.get(options.tabId);
        if (!tab) throw new Error('No tab');
        tab.windowId = win.id;
      } else addTab({ url: options.url, windowId: win.id });
      return win;
    },
    async get(id) {
      if (!windows.has(id)) throw new Error('Window closed');
      return windows.get(id);
    },
    async getLastFocused() {
      return windows.get(lastFocusedWindowId);
    },
    async update(id, changes) {
      if (!windows.has(id)) throw new Error('Window closed');
      Object.assign(windows.get(id), changes);
      return windows.get(id);
    },
    async remove(id) {
      windows.delete(id);
      await listeners.windowRemoved(id);
    },
  },
};

windows.set(1, {
  id: 1,
  type: 'normal',
  state: 'normal',
  focused: true,
  left: 0,
  top: 38,
  width: 1512,
  height: 944,
});

await import('../public/background.js');

const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await settle(5);
};

function message(payload, sender) {
  return new Promise((resolve) => {
    const async = listeners.message(payload, sender, resolve);
    if (async !== true) resolve(undefined);
  });
}

const DOCK = { url: 'chrome-extension://test/dock.html' };
const PROMPTER = { url: 'chrome-extension://test/prompter.html?surface=compact' };
const dockAction = (action, extra = {}) =>
  message({ type: 'capture-dock-action', action, ...extra }, DOCK);

function connectDock() {
  const received = [];
  const handlers = {};
  const port = {
    name: 'capture-dock',
    sender: DOCK,
    postMessage: (value) => received.push(value),
    disconnect() {},
    onMessage: { addListener: (listener) => (handlers.message = listener) },
    onDisconnect: { addListener: (listener) => (handlers.disconnect = listener) },
  };
  listeners.connect(port);
  return {
    received,
    send: (value) => handlers.message(value),
    disconnect: () => handlers.disconnect(),
    last: () => received.filter((item) => item.type === 'state').at(-1),
  };
}

const sentOfType = (type) => sentToTabs.filter(({ message: m }) => m.type === type);

test('manifest supports web annotations and never collides with page tool keys', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../public/manifest.json', import.meta.url), 'utf8'),
  );
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, [
    'storage',
    'scripting',
    'system.display',
    'contextMenus',
  ]);
  assert.ok(!manifest.permissions.includes('activeTab'), 'no access to arbitrary sites');
  assert.ok(!manifest.permissions.includes('tabs'));
  assert.deepEqual(manifest.host_permissions, ['https://*/*', 'http://*/*']);
  assert.deepEqual(manifest.content_scripts[0].matches, manifest.host_permissions);
  assert.deepEqual(manifest.content_scripts[0].js, ['capture-origins.js', 'content.js']);
  assert.equal(manifest.action.default_popup, undefined);
  // The page overlay owns Alt+Shift+<tool letter>; browser commands must not swallow them.
  // The overlay's tool letters plus the site teleprompter's own J (pause) and K (record).
  const overlayLetters = new Set('LHPVABOINTMEZSGDXKFCUYWRJ'.split(''));
  const commands = Object.values(manifest.commands);
  assert.ok(commands.length <= 4);
  for (const command of commands) {
    const keys = command.suggested_key;
    const mac = keys.mac;
    assert.match(mac, /^MacCtrl\+Shift\+/);
    const defaultKey = keys.default.split('+').at(-1);
    if (keys.default.startsWith('Alt+Shift+'))
      assert.ok(!overlayLetters.has(defaultKey), keys.default);
  }
});

test('the toolbar icon opens one dock window at the bottom centre and links the page', async () => {
  const page = addTab({ url: 'https://linearbits.com/learn/arrays', title: 'Arrays', windowId: 1 });
  listeners.action(page);
  await flush();
  const dock = windows.get(session.captureDockWindowId);
  assert.ok(dock, 'dock window created');
  assert.equal(dock.type, 'popup');
  const dockTab = [...tabs.values()].find((tab) => tab.windowId === dock.id);
  assert.equal(dockTab.url, 'chrome-extension://test/dock.html');
  assert.equal(dock.left + dock.width / 2, 1512 / 2);
  assert.equal(dock.top + dock.height, 38 + 944 - 8);
  assert.equal(session.captureTargetTabId, page.id);
  assert.ok(sentOfType('capture-remote-attached').some(({ tabId }) => tabId === page.id));

  const before = windows.size;
  listeners.action(page);
  await flush();
  assert.equal(windows.size, before, 'a second click focuses the existing dock');
  assert.equal(windows.get(session.captureDockWindowId).focused, true);
});

test('regular websites become drawing targets while restricted URLs are ignored', async () => {
  const originalLinked = session.captureTargetTabId;
  let linked = originalLinked;
  const other = addTab({ url: 'https://example.com/docs', windowId: 1 });
  listeners.action(other);
  await flush();
  assert.equal(session.captureTargetTabId, other.id);
  linked = other.id;
  listeners.tabActivated({ tabId: other.id });
  await flush();
  assert.equal(session.captureTargetTabId, linked);
  for (const url of [
    'chrome://extensions',
    'https://chromewebstore.google.com/detail/test',
    'https://user:pw@linearbits.com/',
  ]) {
    const tab = addTab({ url, windowId: 1 });
    listeners.tabActivated({ tabId: tab.id });
    await flush();
    assert.equal(session.captureTargetTabId, linked, url);
  }
  const dev = addTab({ url: 'https://learn-dev.linearbits.com/learn', windowId: 1 });
  listeners.tabActivated({ tabId: dev.id });
  await flush();
  assert.equal(session.captureTargetTabId, dev.id, 'the development site counts');
  linked = originalLinked;
  const page = [...tabs.values()].find((tab) => tab.id === linked);
  listeners.tabActivated({ tabId: page.id });
  await flush();
  assert.equal(session.captureTargetTabId, linked);
});

test('the dock gets live page state and sends only valid commands to the linked page', async () => {
  const dock = connectDock();
  await flush();
  const state = dock.last();
  assert.equal(state.target.host, 'linearbits.com');
  assert.equal(state.target.path, '/learn/arrays');
  assert.equal(state.prompterOpen, false);

  dock.send({ type: 'command', command: { type: 'select', tool: 'highlight' } });
  await flush();
  const commands = sentOfType('capture-command');
  assert.deepEqual(commands.at(-1), {
    tabId: session.captureTargetTabId,
    message: {
      type: 'capture-command',
      command: { type: 'select', tool: 'highlight' },
      inject: true,
    },
  });

  dock.send({ type: 'command', command: { type: 'select', tool: 'flamethrower' } });
  dock.send({ type: 'command', command: { type: 'color', color: 'red; background:url(x)' } });
  await flush();
  assert.equal(sentOfType('capture-command').length, commands.length);
  assert.equal(dock.received.filter((item) => item.type === 'error').length, 2);

  const snapshot = {
    open: true,
    tool: 'highlight',
    color: '#ffe66d',
    marks: 3,
    canUndo: true,
    canRedo: false,
  };
  await message(
    { type: 'capture-snapshot', snapshot },
    { url: 'https://linearbits.com/learn/arrays', tab: { id: session.captureTargetTabId } },
  );
  await flush();
  assert.deepEqual(dock.last().snapshot, snapshot);

  await message(
    { type: 'capture-snapshot', snapshot: { ...snapshot, tool: 'pen' } },
    { url: 'https://example.com/', tab: { id: session.captureTargetTabId } },
  );
  await flush();
  assert.equal(dock.last().snapshot.tool, 'highlight', 'foreign pages cannot spoof state');
});

test('a page opened before the extension loaded gets its bridge on the first command', async () => {
  const dock = connectDock();
  const tab = addTab({ url: 'https://linearbits.com/learn/graphs', windowId: 1 });
  listeners.tabActivated({ tabId: tab.id });
  await flush();
  bridgeless.add(tab.id);
  dock.send({ type: 'command', command: { type: 'clear' } });
  await flush();
  assert.deepEqual(injected.at(-1), {
    target: { tabId: tab.id },
    files: ['capture-origins.js', 'content.js'],
  });
  assert.deepEqual(sentOfType('capture-command').at(-1).message.command, { type: 'clear' });
});

test('web pages can ask for the drawing engine but privileged pages cannot', async () => {
  const before = injected.length;
  assert.equal(
    await message(
      { type: 'capture-inject-engine' },
      { url: 'chrome://settings/', tab: { id: 7 } },
    ),
    undefined,
  );
  assert.equal(injected.length, before);
  const reply = await message(
    { type: 'capture-inject-engine' },
    { url: 'https://linearbits.com/learn', tab: { id: session.captureTargetTabId } },
  );
  assert.deepEqual(reply, { ok: true });
  assert.deepEqual(injected.at(-1).files, ['tools.js']);
});

test('dock actions are refused from anywhere but the dock page', async () => {
  assert.equal(
    await message(
      { type: 'capture-dock-action', action: 'toggle-prompter' },
      { url: 'https://linearbits.com/learn', tab: { id: 1 } },
    ),
    undefined,
  );
  assert.equal(
    await message({ type: 'capture-dock-action', action: 'toggle-prompter' }, PROMPTER),
    undefined,
  );
  assert.equal(session.capturePrompterWindowId, undefined);
});

test('the prompter opens under the camera, takes remote keys, and closes', async () => {
  const space = await dockAction('prompter-key', { key: ' ' });
  assert.deepEqual(space, { ok: true, opened: true }, 'Space opens a closed prompter');
  const prompter = windows.get(session.capturePrompterWindowId);
  assert.equal(prompter.type, 'popup');
  assert.equal(prompter.top, 38, 'top of the work area, under the camera');
  assert.equal(prompter.left + prompter.width / 2, 1512 / 2);

  assert.deepEqual(await dockAction('prompter-key', { key: '=' }), { ok: true });
  assert.deepEqual(runtimeBroadcasts.at(-1), { type: 'capture-prompter-key', key: '=' });
  assert.equal((await dockAction('prompter-key', { key: 'Delete' })).ok, false);

  listeners.windowBounds({ ...prompter, left: 300, top: 60, width: 700, height: 240 });
  await settle(280);
  assert.deepEqual(local.capturePrompterBounds, { left: 300, top: 60, width: 700, height: 240 });

  await dockAction('toggle-prompter');
  await flush();
  assert.equal(session.capturePrompterWindowId, undefined);
  await dockAction('toggle-prompter');
  const reopened = windows.get(session.capturePrompterWindowId);
  assert.deepEqual(
    [reopened.left, reopened.top, reopened.width, reopened.height],
    [300, 60, 700, 240],
    'reopens where it was left',
  );
});

test('arrange lays out prompter, page, and dock without overlap at an exact 16:9 viewport', async () => {
  const page = tabs.get(session.captureTargetTabId);
  const pageWindow = windows.get(page.windowId);
  Object.assign(pageWindow, { left: 0, top: 38, width: 1512, height: 944 });
  // The fake page reports a viewport that tracks the window minus an 80 px toolbar.
  const realSend = chrome.tabs.sendMessage;
  chrome.tabs.sendMessage = async (tabId, value) => {
    if (value.type === 'capture-metrics') {
      const win = windows.get(tabs.get(tabId).windowId);
      return { innerWidth: win.width, innerHeight: win.height - 80, devicePixelRatio: 2 };
    }
    return realSend(tabId, value);
  };
  try {
    const result = await dockAction('arrange', {
      size: 'fit',
      clean: false,
      dock: { width: 900, height: 92 },
    });
    assert.equal(result.ok, true);
    assert.equal(result.viewport.width * 9, result.viewport.height * 16);
    assert.equal(result.cropTop, 80);
    assert.equal(result.scale, 2);
    const prompter = windows.get(session.capturePrompterWindowId);
    const placed = windows.get(page.windowId);
    assert.ok(prompter.top + prompter.height <= placed.top, 'page below the prompter');
    assert.ok(placed.top + placed.height <= result.dock.top, 'page above the dock');
    assert.equal(result.dock.top + result.dock.height, 38 + 944 - 8);

    const clean = await dockAction('arrange', {
      size: '720p',
      clean: true,
      dock: { width: 900, height: 92 },
    });
    assert.equal(clean.ok, true);
    assert.equal(clean.clean, true);
    assert.equal(windows.get(tabs.get(page.id).windowId).type, 'popup');
    assert.equal(session.captureCleanWindow.fromWindowId, pageWindow.id);

    assert.deepEqual(await dockAction('restore-window'), { ok: true });
    assert.equal(tabs.get(page.id).windowId, pageWindow.id);
    assert.equal(session.captureCleanWindow, undefined);
  } finally {
    chrome.tabs.sendMessage = realSend;
  }
});

test('the dock makes room above itself only when the page window overlaps it', async () => {
  const page = tabs.get(session.captureTargetTabId);
  const win = windows.get(page.windowId);
  Object.assign(win, { left: 0, top: 38, width: 1512, height: 944 });
  const dockRect = { left: 306, top: 890, width: 900, height: 92 };
  assert.deepEqual(await dockAction('make-room', { rect: dockRect }), { ok: true, changed: true });
  assert.equal(win.top + win.height, 890 - 6);
  assert.deepEqual(await dockAction('make-room', { rect: dockRect }), { ok: true, changed: false });
  local.captureDockMakeRoom = false;
  win.height = 944;
  assert.deepEqual(await dockAction('make-room', { rect: dockRect }), { ok: true, changed: false });
  delete local.captureDockMakeRoom;
});

test('the dock snaps to any edge, and moving it gives the page back the room it took', async () => {
  const win = windows.get(tabs.get(session.captureTargetTabId).windowId);
  const full = { left: 0, top: 38, width: 1512, height: 944 };
  const boundsOf = ({ left, top, width, height }) => ({ left, top, width, height });
  Object.assign(win, full);

  const bottom = await dockAction('snap-edge', {
    position: 'bottom-center',
    dock: { width: 580, height: 62 },
  });
  assert.equal(bottom.dock.top + bottom.dock.height, 38 + 944 - 8);
  assert.equal(win.top + win.height, bottom.dock.top - 6);
  assert.equal(local.captureDockEdge, 'bottom-center');

  const left = await dockAction('snap-edge', {
    position: 'left',
    dock: { width: 90, height: 340 },
  });
  assert.equal(left.dock.left, 8);
  assert.equal(local.captureDockEdge, 'left');
  const beside = 8 + 90 + 6;
  assert.deepEqual(boundsOf(win), { ...full, left: beside, width: 1512 - beside });

  const right = await dockAction('snap-edge', {
    position: 'right',
    dock: { width: 90, height: 340 },
  });
  assert.equal(right.dock.left + right.dock.width, 1512 - 8);
  assert.deepEqual(boundsOf(win), { ...full, width: 1512 - 104 });

  // A page the person resized since is left as they put it.
  Object.assign(win, { left: 200, top: 100, width: 700, height: 500 });
  await dockAction('snap-edge', { position: 'top-center', dock: { width: 580, height: 62 } });
  assert.deepEqual(boundsOf(win), { left: 200, top: 114, width: 700, height: 486 });

  assert.equal((await dockAction('snap-edge', { position: 'middle', dock: left.dock })).ok, false);
  delete local.captureDockEdge;
  delete session.captureDockRoom;
  Object.assign(win, full);
});

test("the site's popped-out prompter drives the linked tab, never its own", async () => {
  const prevStudio = local.studioUrl;
  local.studioUrl = 'https://linearbits.com/interview?boardMode=video-creatives';
  const linked = session.captureTargetTabId;
  const studioTab = addTab({
    url: 'https://linearbits.com/interview?boardMode=video-creatives',
    windowId: 1,
    active: false,
  });
  try {
    const query = await message(
      { type: 'capture-bridge', action: 'query' },
      { url: studioTab.url, tab: { id: studioTab.id } },
    );
    assert.equal(query.ok, true);
    assert.equal(
      query.target,
      'localhost' === query.target ? 'localhost' : new URL(tabs.get(linked).url).hostname,
    );
    const self = await message(
      { type: 'capture-bridge', action: 'query' },
      { url: tabs.get(linked).url, tab: { id: linked } },
    );
    assert.deepEqual(self, { ok: false }, 'the linked page itself drives its overlay locally');
    const before = sentOfType('capture-command').length;
    await message(
      { type: 'capture-bridge', action: 'command', command: { type: 'select', tool: 'laser' } },
      { url: studioTab.url, tab: { id: studioTab.id } },
    );
    assert.equal(sentOfType('capture-command').length, before + 1);
    assert.deepEqual(
      await message(
        { type: 'capture-bridge', action: 'command', command: { type: 'navigate' } },
        { url: studioTab.url, tab: { id: studioTab.id } },
      ),
      { ok: false },
    );
    assert.equal(
      await message(
        { type: 'capture-bridge', action: 'query' },
        { url: 'https://example.com/', tab: { id: 77 } },
      ),
      undefined,
      'other sites cannot use the bridge',
    );
    const detachedBefore = sentOfType('capture-remote-detached').length;
    await message(
      { type: 'capture-bridge', action: 'detach' },
      { url: studioTab.url, tab: { id: studioTab.id } },
    );
    assert.equal(
      sentOfType('capture-remote-detached').length,
      detachedBefore,
      'the open dock keeps the page attached',
    );
  } finally {
    tabs.delete(studioTab.id);
    if (prevStudio === undefined) delete local.studioUrl;
    else local.studioUrl = prevStudio;
  }
});

test('closing the dock hands the page back so marks clear and the site panel returns', async () => {
  const before = sentOfType('capture-remote-detached').length;
  await chrome.windows.remove(session.captureDockWindowId);
  await flush();
  const detached = sentOfType('capture-remote-detached').slice(before);
  assert.ok(detached.some(({ tabId }) => tabId === session.captureTargetTabId));
  assert.equal(session.captureDockWindowId, undefined);
  assert.equal(session.captureAttachedTabs, undefined);
  const hello = await message(
    { type: 'capture-hello' },
    { url: 'https://linearbits.com/learn/arrays', tab: { id: session.captureTargetTabId } },
  );
  assert.deepEqual(hello, { attached: false });
});

test('an update adopts already-open LinearBits pages', async () => {
  const open = addTab({ url: 'https://linearbits.com/learn/graphs', windowId: 1, active: false });
  const before = injected.length;
  listeners.installed({ reason: 'update' });
  await flush();
  const forOpen = injected.slice(before).filter((call) => call.target.tabId === open.id);
  assert.deepEqual(forOpen.map((call) => call.files), [['capture-origins.js', 'content.js']], 'the bridge is attached');
  assert.ok(
    !injected
      .slice(before)
      .some((call) => tabs.get(call.target.tabId)?.url?.startsWith('https://example.com')),
    'other sites are never touched',
  );
  tabs.delete(open.id);
});

test('review fixes: clear shortcut, double opens, maximized make-room, stale prompter bounds', async () => {
  // Clear with no dock open neither attaches the page nor asks for the engine.
  const dockId = session.captureDockWindowId;
  if (dockId) await chrome.windows.remove(dockId);
  await flush();
  const attachedBefore = sentOfType('capture-remote-attached').length;
  listeners.command('clear-marks');
  await flush();
  assert.equal(sentOfType('capture-remote-attached').length, attachedBefore);
  assert.deepEqual(sentOfType('capture-command').at(-1).message, {
    type: 'capture-command',
    command: { type: 'clear' },
    inject: false,
  });
  assert.equal(session.captureAttachedTabs, undefined);

  // Two quick clicks open one dock.
  const page = tabs.get(session.captureTargetTabId);
  const docksBefore = [...windows.values()].filter(
    (w) =>
      tabs.size &&
      [...tabs.values()].some((t) => t.windowId === w.id && t.url?.endsWith('dock.html')),
  ).length;
  listeners.action(page);
  listeners.action(page);
  await flush();
  const docksAfter = [...windows.values()].filter((w) =>
    [...tabs.values()].some((t) => t.windowId === w.id && t.url?.endsWith('dock.html')),
  ).length;
  assert.equal(docksAfter, docksBefore + 1);

  // A maximized page window is pinned to its measured bounds, not its old restore bounds.
  const win = windows.get(page.windowId);
  Object.assign(win, { state: 'maximized', left: 0, top: 38, width: 1512, height: 944 });
  const realUpdate = chrome.windows.update;
  const updates = [];
  chrome.windows.update = async (id, changes) => {
    updates.push({ id, changes });
    return realUpdate(id, changes);
  };
  try {
    await dockAction('make-room', { rect: { left: 306, top: 890, width: 900, height: 92 } });
    assert.deepEqual(updates.find((u) => u.id === win.id)?.changes, {
      state: 'normal',
      left: 0,
      top: 38,
      width: 1512,
      height: 890 - 6 - 38,
    });
  } finally {
    chrome.windows.update = realUpdate;
  }

  // A prompter last left on an unplugged monitor reopens on this screen.
  await dockAction('close-prompter');
  local.capturePrompterBounds = { left: 3000, top: 100, width: 700, height: 260 };
  await dockAction('open-prompter');
  const prompter = windows.get(session.capturePrompterWindowId);
  assert.ok(prompter.left < 1512, `left ${prompter.left}`);
  delete local.capturePrompterBounds;
});

test('page state is sanitised before it reaches the dock', async () => {
  const dock = connectDock();
  await message(
    {
      type: 'capture-snapshot',
      snapshot: {
        tool: 'pen',
        color: 'url(https://evil.example/x)',
        savedSlots: 1,
        marks: 'many',
        open: true,
        extra: { a: 1 },
      },
    },
    { url: tabs.get(session.captureTargetTabId).url, tab: { id: session.captureTargetTabId } },
  );
  await flush();
  const snapshot = dock.last().snapshot;
  assert.equal(snapshot.tool, 'pen');
  assert.equal(snapshot.open, true);
  assert.equal(snapshot.color, undefined);
  assert.equal(snapshot.savedSlots, undefined);
  assert.equal(snapshot.marks, undefined);
  assert.equal(snapshot.extra, undefined);

  // New features are preserved in sanitised snapshot
  await message(
    {
      type: 'capture-snapshot',
      snapshot: {
        tool: 'highlight',
        color: '#10b981',
        spotlightPulse: true,
        countInActive: true,
        arrowStyle: 'curved',
        blurStyle: 'pixelate',
        highlightBlend: 'screen',
        calloutSize: 'display',
        calloutTheme: 'accent',
        letterboxRatio: '2.39:1',
        vanishDuration: 5,
        loupeFactor: 3,
        lowerThirdTitle: 'Ada Lovelace',
        lowerThirdSubtitle: 'Computing Pioneer',
        watermarkText: 'CONFIDENTIAL',
        savedSlots: [0, 2, 4],
      },
    },
    { url: tabs.get(session.captureTargetTabId).url, tab: { id: session.captureTargetTabId } },
  );
  await flush();
  const enhanced = dock.last().snapshot;
  assert.equal(enhanced.tool, 'highlight');
  assert.equal(enhanced.color, '#10b981');
  assert.equal(enhanced.spotlightPulse, true);
  assert.equal(enhanced.countInActive, true);
  assert.equal(enhanced.arrowStyle, 'curved');
  assert.equal(enhanced.blurStyle, 'pixelate');
  assert.equal(enhanced.highlightBlend, 'screen');
  assert.equal(enhanced.calloutSize, 'display');
  assert.equal(enhanced.calloutTheme, 'accent');
  assert.equal(enhanced.letterboxRatio, '2.39:1');
  assert.equal(enhanced.vanishDuration, 5);
  assert.equal(enhanced.loupeFactor, 3);
  assert.equal(enhanced.lowerThirdTitle, 'Ada Lovelace');
  assert.equal(enhanced.lowerThirdSubtitle, 'Computing Pioneer');
  assert.equal(enhanced.watermarkText, 'CONFIDENTIAL');
  assert.deepEqual(enhanced.savedSlots, [0, 2, 4]);
});

test('second review: bridge holds survive reloads and free their page; one injection per tab', async () => {
  const prevStudio = local.studioUrl;
  local.studioUrl = 'https://linearbits.com/interview?boardMode=video-creatives';
  try {
    const dockId = session.captureDockWindowId;
    if (dockId) await chrome.windows.remove(dockId);
    await flush();
    const linked = session.captureTargetTabId;
    const prompterTab = addTab({
      url: 'https://linearbits.com/interview?boardMode=video-creatives',
      windowId: 1,
      active: false,
    });
    const from = { url: prompterTab.url, tab: { id: prompterTab.id } };
    const q = await message({ type: 'capture-bridge', action: 'query' }, from);
    assert.equal(q.ok, true);
    // The recorded page reloads: hello must keep it attached although no dock is open.
    const hello = await message(
      { type: 'capture-hello' },
      { url: tabs.get(linked).url, tab: { id: linked } },
    );
    assert.deepEqual(hello, { attached: true });
    // Closing the prompter tab hands the page back.
    const before = sentOfType('capture-remote-detached').length;
    tabs.delete(prompterTab.id);
    listeners.tabRemoved(prompterTab.id);
    await flush();
    assert.equal(sentOfType('capture-remote-detached').length, before + 1);
    assert.deepEqual(
      await message({ type: 'capture-hello' }, { url: tabs.get(linked).url, tab: { id: linked } }),
      { attached: false },
    );

    // Two commands racing to a page without a bridge inject it once, and land in order.
    const dock = connectDock();
    bridgeless.add(linked);
    const injectedBefore = injected.filter((i) => i.files?.includes('content.js')).length;
    const commandsBefore = sentOfType('capture-command').length;
    dock.send({ type: 'command', command: { type: 'stamp-char', stamp: '✅' } });
    dock.send({ type: 'command', command: { type: 'select', tool: 'stamp' } });
    await flush();
    assert.equal(injected.filter((i) => i.files?.includes('content.js')).length, injectedBefore + 1);
    assert.deepEqual(
      sentOfType('capture-command')
        .slice(commandsBefore)
        .map(({ message: m }) => m.command.type),
      ['stamp-char', 'select'],
    );
  } finally {
    if (prevStudio === undefined) delete local.studioUrl;
    else local.studioUrl = prevStudio;
  }
});

test('second review: closing a dock never erases the id of a dock opened right after', async () => {
  const page = tabs.get(session.captureTargetTabId);
  listeners.action(page);
  await flush();
  const first = session.captureDockWindowId;
  windows.delete(first);
  const closing = listeners.windowRemoved(first);
  listeners.action(page);
  await closing;
  await flush();
  assert.ok(Number.isInteger(session.captureDockWindowId));
  assert.notEqual(session.captureDockWindowId, first);
  assert.ok(windows.has(session.captureDockWindowId));
});

test('right-click on a LinearBits page focuses the element under the menu', async () => {
  listeners.installed({ reason: 'update' });
  await flush();
  const items = chrome.contextMenus.items.map((item) => item.id);
  for (const id of [
    'capture-spotlight',
    'capture-zoom',
    'capture-frame',
    'capture-blur',
    'capture-hide',
    'capture-dock',
    'capture-clear',
    'capture-reset',
  ])
    assert.ok(items.includes(id), id);
  assert.ok(
    chrome.contextMenus.items.every(
      (item) => JSON.stringify(item.documentUrlPatterns) === JSON.stringify(STORE_HOSTS),
    ),
    "menus follow the manifest's hosts, so a store install shows none on local servers",
  );

  const page = tabs.get(session.captureTargetTabId);
  const realSend = chrome.tabs.sendMessage;
  chrome.tabs.sendMessage = async (tabId, value) => {
    if (value.type === 'capture-context-target')
      return { x: 300, y: 200, rect: { x: 250, y: 180, width: 220, height: 60 } };
    return realSend(tabId, value);
  };
  try {
    const before = sentOfType('capture-command').length;
    listeners.contextClicked({ menuItemId: 'capture-spotlight' }, page);
    await flush();
    assert.deepEqual(sentOfType('capture-command').at(-1).message.command, {
      type: 'focus-rect',
      mode: 'spotlight',
      rect: { x: 250, y: 180, width: 220, height: 60 },
    });
    assert.ok(windows.has(session.captureDockWindowId), 'the dock opens to adjust or undo it');
    listeners.contextClicked({ menuItemId: 'capture-hide' }, page);
    await flush();
    assert.deepEqual(sentOfType('capture-command').at(-1).message.command, {
      type: 'zap-point',
      x: 300,
      y: 200,
    });
    const other = addTab({ url: 'chrome://settings/', windowId: 1 });
    const count = sentOfType('capture-command').length;
    listeners.contextClicked({ menuItemId: 'capture-zoom' }, other);
    await flush();
    assert.equal(sentOfType('capture-command').length, count, 'other sites are ignored');
    assert.ok(sentOfType('capture-command').length > before);

    const dock = connectDock();
    const told = () => dock.received.filter((item) => item.type === 'error').at(-1)?.error ?? '';
    try {
      listeners.contextClicked({ menuItemId: 'capture-blur', frameId: 7 }, page);
      await flush();
      assert.match(told(), /embedded frame/);
      chrome.tabs.sendMessage = async (tabId, value) =>
        value.type === 'capture-context-target' ? null : realSend(tabId, value);
      listeners.contextClicked({ menuItemId: 'capture-hide', frameId: 0 }, page);
      await flush();
      assert.match(told(), /Right-click it again/);
      assert.equal(sentOfType('capture-command').length, count, 'nothing is drawn on a guess');
    } finally {
      dock.disconnect();
    }
  } finally {
    chrome.tabs.sendMessage = realSend;
  }
});

test('a prompter pinned on top in the dock receives the global prompter shortcuts', async () => {
  if (session.capturePrompterWindowId) await chrome.windows.remove(session.capturePrompterWindowId);
  await flush();
  const dock = connectDock();
  await flush();
  dock.send({ type: 'facts', prompterPinned: true });
  await flush();
  const prompterWindows = windows.size;
  listeners.command('prompter-play');
  await flush();
  assert.deepEqual(runtimeBroadcasts.at(-1), { type: 'capture-prompter-key', key: ' ' });
  assert.equal(windows.size, prompterWindows, 'no second prompter window opens');
  listeners.command('toggle-prompter');
  await flush();
  assert.deepEqual(runtimeBroadcasts.at(-1), { type: 'capture-prompter-unpin' });
  dock.send({ type: 'facts', prompterPinned: false });
  await flush();
});

test('by default a shortcut or the site brings the dock forward to pin the prompter on top', async () => {
  if (session.capturePrompterWindowId) await chrome.windows.remove(session.capturePrompterWindowId);
  await flush();
  delete local.capturePrompterOnTop;
  try {
    const opened = windows.size;
    delete session.capturePinAsk;
    listeners.command('toggle-prompter');
    await flush();
    assert.equal(typeof session.capturePinAsk, 'number', 'the dock is asked to pin it');
    assert.equal(session.capturePrompterWindowId, undefined, 'no ordinary prompter window');
    assert.ok(windows.get(session.captureDockWindowId), 'the dock is open');
    assert.ok(windows.size <= opened + 1, 'at most the dock window opened');

    delete session.capturePinAsk;
    listeners.command('prompter-play');
    await flush();
    assert.equal(typeof session.capturePinAsk, 'number');
    assert.equal(session.capturePrompterWindowId, undefined);
  } finally {
    local.capturePrompterOnTop = false;
    delete session.capturePinAsk;
  }
});

// ── Studio script handoff ──────────────────────────────────────────────────────────────

const STUDIO = 'https://linearbits.com/interview?boardMode=video-creatives';
const payload = {
  schema: 1,
  title: 'Recording script',
  transcript: 'Chapter 1: Intro\nWelcome.',
  source: {
    origin: 'https://linearbits.com',
    accountId: 'account-1',
    scriptId: 'script-1',
    versionId: 'script-1:v2',
    versionLabel: 'Cut 2',
    updatedAt: '2026-11-01T12:00:00.000Z',
  },
};
const fromStudio = (value, url = STUDIO) => message(value, { url, tab: { id: 9 } });

test('with no script studio set, nothing is linked and Studio requests are refused', async () => {
  delete local.studioUrl;
  const refused = await fromStudio({ type: 'import-studio-script', payload });
  assert.equal(refused.ok, false);
  const dock = connectDock();
  await flush();
  assert.equal(dock.last().studio, false);
  // The creator's own studio (for example Linear Video Studio) is opted into in Settings.
  local.studioUrl = STUDIO;
});

test('imports only from the configured Studio page and reuses the version copy', async () => {
  const scripts = () => Object.keys(local).filter((key) => key.startsWith('captureScriptV2:'));
  const untrusted = await fromStudio(
    { type: 'import-studio-script', payload },
    'https://example.com/interview?boardMode=video-creatives',
  );
  assert.equal(untrusted.ok, false);
  assert.equal(
    (
      await fromStudio(
        { type: 'import-studio-script', payload },
        'https://linearbits.com/learn/youtube-studio',
      )
    ).ok,
    false,
  );
  assert.equal(scripts().length, 0);

  const first = await fromStudio(
    { type: 'import-studio-script', payload },
    'https://linearbits.com/interview?mode=video-creatives&script=script-1',
  );
  assert.deepEqual(first, { ok: true, action: 'imported' });
  const [key] = scripts();
  assert.equal(local[key].source.accountId, 'account-1');
  assert.equal(local.captureSelectedScriptV2, local[key].id);

  local[key].retakes = [{ time: '00:10', text: 'Again' }];
  const second = await fromStudio({
    type: 'import-studio-script',
    payload: { ...payload, transcript: 'Updated text' },
  });
  assert.deepEqual(second, { ok: true, action: 'updated' });
  assert.equal(local[key].transcript, 'Updated text');
  assert.equal(local[key].retakes[0].text, 'Again');

  const notes = await fromStudio({
    type: 'read-prompter-notes',
    accountId: 'account-1',
    scriptId: 'script-1',
    versionId: 'script-1:v2',
  });
  assert.equal(notes.ok, true);
  assert.equal(notes.retakes[0].text, 'Again');
  assert.equal(
    (
      await fromStudio({
        type: 'read-prompter-notes',
        accountId: 'other',
        scriptId: 'script-1',
        versionId: 'script-1:v2',
      })
    ).ok,
    false,
  );
});

test('Studio can open the prompter with the sent script', async () => {
  await chrome.windows.remove(session.capturePrompterWindowId).catch(() => {});
  await flush();
  const result = await fromStudio({ type: 'import-studio-script', payload, openPrompter: true });
  assert.equal(result.ok, true);
  const prompterTab = [...tabs.values()].find(
    (tab) => tab.windowId === session.capturePrompterWindowId,
  );
  assert.equal(prompterTab.url, 'chrome-extension://test/prompter.html?surface=compact');
});

test('a script that was saved is reported as saved even when the prompter cannot open', async () => {
  await chrome.windows.remove(session.capturePrompterWindowId).catch(() => {});
  await flush();
  const { create } = chrome.windows;
  chrome.windows.create = async () => {
    throw new Error('No window');
  };
  try {
    const result = await fromStudio({ type: 'import-studio-script', payload, openPrompter: true });
    assert.equal(result.ok, true);
  } finally {
    chrome.windows.create = create;
  }
});

test("a script sent from the Video Studio's root page keeps a path the prompter accepts", async () => {
  const selected = local.captureSelectedScriptV2;
  local.studioUrl = 'http://localhost:4410/creatives';
  try {
    const origin = 'http://localhost:4410';
    const result = await fromStudio(
      {
        type: 'import-studio-script',
        payload: { ...payload, source: { ...payload.source, origin, scriptId: 'root-script' } },
      },
      `${origin}/`,
    );
    assert.deepEqual(result, { ok: true, action: 'imported' });
    const key = Object.keys(local).find(
      (name) =>
        name.startsWith('captureScriptV2:') && local[name]?.source?.scriptId === 'root-script',
    );
    assert.equal(local[key].source.studioPath, '/');
    delete local[key];
  } finally {
    local.studioUrl = STUDIO;
    local.captureSelectedScriptV2 = selected;
  }
});

test('prompter notes notify only the matching open Studio tab', async () => {
  const studioTab = addTab({ url: STUDIO, windowId: 1 });
  const before = sentToTabs.length;
  const source = { ...payload.source };
  assert.deepEqual(await message({ type: 'studio-notes-updated', source }, PROMPTER), { ok: true });
  assert.deepEqual(
    sentToTabs.slice(before).map(({ tabId, message: m }) => ({ tabId, ...m })),
    [
      {
        tabId: studioTab.id,
        type: 'capture-notes-updated',
        accountId: 'account-1',
        scriptId: 'script-1',
        versionId: 'script-1:v2',
      },
    ],
  );
  assert.deepEqual(
    await message({ type: 'studio-notes-updated', source }, { url: 'https://example.com/' }),
    { ok: false },
  );
});

test('the pinned prompter in the dock window can notify Studio and prepare a capture', async () => {
  const studioTab = addTab({ url: STUDIO, windowId: 1 });
  const before = sentToTabs.length;
  assert.deepEqual(
    await message({ type: 'studio-notes-updated', source: { ...payload.source } }, DOCK),
    { ok: true },
  );
  assert.ok(sentToTabs.slice(before).some(({ tabId }) => tabId === studioTab.id));
  assert.deepEqual(
    await message({ type: 'capture-menu-action', action: 'prepare-clean-capture' }, DOCK),
    { ok: true, mode: 'dock' },
  );
});

test('offers only unsourced local drafts to the configured Studio', async () => {
  local['captureScriptV2:legacy-draft'] = {
    id: 'legacy-draft',
    title: 'Idea',
    transcript: 'First cut',
    bookmarks: [],
    retakes: [],
  };
  const result = await fromStudio({ type: 'read-local-drafts' });
  assert.equal(result.ok, true);
  assert.ok(result.drafts.some((draft) => draft.id === 'legacy-draft'));
  assert.ok(result.drafts.every((draft) => !draft.source));
  assert.equal(
    (
      await fromStudio(
        { type: 'read-local-drafts' },
        'https://example.com/interview?boardMode=video-creatives',
      )
    ).ok,
    false,
  );
});

test('Studio "prepare capture" opens the dock; other pages cannot', async () => {
  if (session.captureDockWindowId) await chrome.windows.remove(session.captureDockWindowId);
  await flush();
  const refused = await message(
    { type: 'capture-menu-action', action: 'prepare-clean-capture' },
    { url: 'https://example.com/', tab: { id: 3 } },
  );
  assert.equal(refused.ok, false);
  assert.equal(session.captureDockWindowId, undefined);
  const opened = await fromStudio({ type: 'capture-menu-action', action: 'prepare-clean-capture' });
  assert.deepEqual(opened, { ok: true, mode: 'dock' });
  assert.ok(windows.has(session.captureDockWindowId));
});

test('concurrent import-studio-script transfers for the same source serialize into a single stored script', async () => {
  const racePayload = {
    ...payload,
    source: {
      ...payload.source,
      scriptId: 'concurrent-script-1',
      versionId: 'concurrent-script-1:v1',
    },
  };
  const [first, second] = await Promise.all([
    fromStudio({
      type: 'import-studio-script',
      payload: { ...racePayload, transcript: 'First cut' },
    }),
    fromStudio({
      type: 'import-studio-script',
      payload: { ...racePayload, transcript: 'Second cut' },
    }),
  ]);
  assert.deepEqual(first, { ok: true, action: 'imported' });
  assert.deepEqual(second, { ok: true, action: 'updated' });
  const matchingKeys = Object.keys(local).filter(
    (key) =>
      key.startsWith('captureScriptV2:') &&
      local[key]?.source?.scriptId === 'concurrent-script-1',
  );
  assert.equal(matchingKeys.length, 1);
  assert.equal(local[matchingKeys[0]].transcript, 'Second cut');
});

test('per-tab serialization drains queued work and releases tab state when the tab closes', async () => {
  const closedTab = addTab({ url: STUDIO, windowId: 1 });
  const first = message(
    {
      type: 'import-studio-script',
      payload: {
        ...payload,
        source: {
          ...payload.source,
          scriptId: 'tab-cleanup-script-1',
          versionId: 'tab-cleanup-script-1:v1',
        },
      },
    },
    { url: STUDIO, tab: { id: closedTab.id } },
  );
  const second = message(
    {
      type: 'import-studio-script',
      payload: {
        ...payload,
        source: {
          ...payload.source,
          scriptId: 'tab-cleanup-script-2',
          versionId: 'tab-cleanup-script-2:v1',
        },
      },
    },
    { url: STUDIO, tab: { id: closedTab.id } },
  );
  assert.deepEqual(await first, { ok: true, action: 'imported' });
  assert.deepEqual(await second, { ok: true, action: 'imported' });

  await listeners.tabRemoved(closedTab.id);

  const afterClose = await message(
    {
      type: 'import-studio-script',
      payload: {
        ...payload,
        transcript: 'Updated after tab close',
        source: {
          ...payload.source,
          scriptId: 'tab-cleanup-script-2',
          versionId: 'tab-cleanup-script-2:v1',
        },
      },
    },
    { url: STUDIO, tab: { id: closedTab.id } },
  );
  assert.deepEqual(afterClose, { ok: true, action: 'updated' });
});

test('F075: capture-bridge rejects unconfigured studio and non-studio pages on trusted origins', async () => {
  const prevStudio = local.studioUrl;
  const studioTab = addTab({ url: STUDIO, windowId: 1, active: false });
  const learnTab = addTab({ url: 'https://linearbits.com/learn/arrays', windowId: 1, active: false });
  const localEvil = addTab({ url: 'http://localhost:9999/evil', windowId: 1, active: false });
  try {
    delete local.studioUrl;
    assert.deepEqual(
      await message({ type: 'capture-bridge', action: 'query' }, { url: studioTab.url, tab: { id: studioTab.id } }),
      { ok: false },
      'unconfigured studio cannot drive bridge',
    );
    local.studioUrl = STUDIO;
    assert.deepEqual(
      await message({ type: 'capture-bridge', action: 'query' }, { url: learnTab.url, tab: { id: learnTab.id } }),
      { ok: false },
      'non-studio page on trusted origin cannot drive bridge',
    );
    assert.deepEqual(
      await message({ type: 'capture-bridge', action: 'query' }, { url: localEvil.url, tab: { id: localEvil.id } }),
      { ok: false },
      'unconfigured localhost origin cannot drive bridge',
    );
  } finally {
    tabs.delete(studioTab.id);
    tabs.delete(learnTab.id);
    tabs.delete(localEvil.id);
    if (prevStudio === undefined) delete local.studioUrl;
    else local.studioUrl = prevStudio;
  }
});

test('F077: window bounds persistence debounces prompter moves and skips storage reads for other windows', async () => {
  await dockAction('open-prompter');
  const prompter = windows.get(session.capturePrompterWindowId);
  const origSessionGet = chrome.storage.session.get;
  const origLocalSet = chrome.storage.local.set;
  let sessionReads = 0;
  let boundsWrites = 0;
  chrome.storage.session.get = async (...args) => {
    sessionReads += 1;
    return origSessionGet(...args);
  };
  chrome.storage.local.set = async (next) => {
    if ('capturePrompterBounds' in next) boundsWrites += 1;
    return origLocalSet(next);
  };
  try {
    // Non-prompter window drag must not touch storage at all when prompter ID is cached.
    listeners.windowBounds({ id: 1, left: 10, top: 40, width: 1200, height: 800 });
    assert.equal(sessionReads, 0);
    assert.equal(boundsWrites, 0);

    // Burst of prompter drag events must coalesce into a single storage.local.set.
    listeners.windowBounds({ ...prompter, left: 120, top: 50, width: 700, height: 240 });
    listeners.windowBounds({ ...prompter, left: 140, top: 55, width: 700, height: 240 });
    listeners.windowBounds({ ...prompter, left: 180, top: 65, width: 700, height: 240 });
    assert.equal(boundsWrites, 0);
    await settle(280);
    assert.equal(boundsWrites, 1);
    assert.deepEqual(local.capturePrompterBounds, { left: 180, top: 65, width: 700, height: 240 });
  } finally {
    chrome.storage.session.get = origSessionGet;
    chrome.storage.local.set = origLocalSet;
  }
});

test('F078: concurrent Studio transcript import and prompter bookmark save preserve both fields', async () => {
  const mergePayload = {
    ...payload,
    source: {
      ...payload.source,
      scriptId: 'merge-race-script',
      versionId: 'merge-race-script:v1',
    },
  };
  const imported = await fromStudio({
    type: 'import-studio-script',
    payload: { ...mergePayload, transcript: 'Original transcript' },
  });
  assert.deepEqual(imported, { ok: true, action: 'imported' });
  const key = Object.keys(local).find(
    (k) => k.startsWith('captureScriptV2:') && local[k]?.source?.scriptId === 'merge-race-script',
  );
  const initial = structuredClone(local[key]);
  const bookmark = {
    id: 'bm-1',
    scriptId: initial.id,
    versionId: `${initial.id}:v1`,
    lineIndex: 1,
    chapterTitle: 'Intro',
    timestampLabel: '00:05',
    excerpt: 'Welcome',
    note: 'Pause here',
    color: 'emerald',
    createdAt: '2026-11-01T12:01:00.000Z',
    updatedAt: '2026-11-01T12:01:00.000Z',
  };

  // Race a Studio transcript update with a prompter bookmark patch built from stale state.
  const [studioRes, prompterRes] = await Promise.all([
    fromStudio({
      type: 'import-studio-script',
      payload: { ...mergePayload, transcript: 'Updated transcript from Studio' },
    }),
    message(
      {
        type: 'save-prompter-script',
        script: {
          ...initial,
          bookmarks: [bookmark],
          points: '- Say this',
          updatedAt: '2026-11-01T12:01:00.000Z',
        },
        patch: { bookmarks: [bookmark], points: '- Say this' },
      },
      PROMPTER,
    ),
  ]);
  assert.deepEqual(studioRes, { ok: true, action: 'updated' });
  assert.equal(prompterRes.ok, true);
  assert.equal(local[key].transcript, 'Updated transcript from Studio');
  assert.equal(local[key].bookmarks.length, 1);
  assert.equal(local[key].bookmarks[0].id, 'bm-1');
  assert.equal(local[key].points, '- Say this');
});

test('notifyStudioNotes queries portless match patterns for local Video Studio origins', async () => {
  const prevStudio = local.studioUrl;
  const origQuery = chrome.tabs.query;
  const queriedPatterns = [];
  const localStudio = 'http://localhost:4410/creatives';
  const studioTab = addTab({ url: localStudio, windowId: 1 });
  local.studioUrl = localStudio;
  chrome.tabs.query = async ({ url }) => {
    queriedPatterns.push(url);
    assert.doesNotMatch(url, /:\d+\//, 'Chrome match patterns must omit port numbers');
    return [studioTab];
  };
  try {
    const before = sentToTabs.length;
    const source = { ...payload.source, origin: 'http://localhost:4410' };
    assert.deepEqual(await message({ type: 'studio-notes-updated', source }, PROMPTER), {
      ok: true,
    });
    assert.deepEqual(queriedPatterns, ['http://localhost/*']);
    assert.ok(
      sentToTabs
        .slice(before)
        .some(({ tabId, message: m }) => tabId === studioTab.id && m.type === 'capture-notes-updated'),
    );
  } finally {
    chrome.tabs.query = origQuery;
    tabs.delete(studioTab.id);
    if (prevStudio === undefined) delete local.studioUrl;
    else local.studioUrl = prevStudio;
  }
});

test('context menu clear/reset reports delivery failures and survives disconnected dock ports', async () => {
  const page = tabs.get(session.captureTargetTabId);
  const deadPort = {
    name: 'capture-dock',
    sender: DOCK,
    postMessage() {
      throw new Error('Port disconnected');
    },
    disconnect() {},
    onMessage: { addListener() {} },
    onDisconnect: { addListener() {} },
  };
  listeners.connect(deadPort);
  const liveDock = connectDock();
  await flush();
  const realSend = chrome.tabs.sendMessage;
  const realExec = chrome.scripting.executeScript;
  chrome.tabs.sendMessage = async (tabId, value) => {
    if (value.type === 'capture-command') throw new Error('Receiving end does not exist');
    return realSend(tabId, value);
  };
  chrome.scripting.executeScript = async () => {
    throw new Error('Cannot access contents');
  };
  try {
    listeners.contextClicked({ menuItemId: 'capture-clear' }, page);
    await flush();
    const errors = liveDock.received.filter((item) => item.type === 'error');
    assert.ok(errors.some((item) => /Reload the web page/.test(item.error)));
  } finally {
    chrome.tabs.sendMessage = realSend;
    chrome.scripting.executeScript = realExec;
    liveDock.disconnect();
  }
});

test('arrange broadcasts cleanWindow when a later layout step fails after popping the tab out', async () => {
  const dock = connectDock();
  await flush();
  const normalWin = addWindow({ type: 'normal', left: 0, top: 38, width: 1200, height: 800 });
  const page = addTab({ url: 'https://linearbits.com/learn/clean-fail', windowId: normalWin.id });
  listeners.tabActivated({ tabId: page.id });
  await flush();
  const realSend = chrome.tabs.sendMessage;
  chrome.tabs.sendMessage = async (tabId, value) => {
    if (value.type === 'capture-metrics') throw new Error('Tab reloaded');
    return realSend(tabId, value);
  };
  try {
    const result = await dockAction('arrange', {
      size: 'fit',
      clean: true,
      dock: { width: 900, height: 92 },
    });
    await flush();
    assert.equal(result.ok, false);
    assert.equal(session.captureCleanWindow?.tabId, page.id);
    assert.equal(dock.last().cleanWindow, true);
  } finally {
    chrome.tabs.sendMessage = realSend;
    await dockAction('restore-window');
    tabs.delete(page.id);
    windows.delete(normalWin.id);
    dock.disconnect();
  }
});
