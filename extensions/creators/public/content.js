// Page bridge for web pages. It draws nothing: every control lives in the dock and
// prompter windows, so a window capture of this page records only the page and its marks.
(() => {
  if (window.top !== window) return;
  // The manifest injects this once per page. A second copy only arrives when the background
  // found no live listener (the first copy was orphaned by an extension update), so the
  // newest copy always takes over and the older one goes quiet.
  const RETIRE_EVENT = 'linearbits:capture-bridge-retire';
  const contextAlive = () => {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  };
  // Always announce: an orphan in another script world cannot see this world's flag, but it
  // does hear DOM events. The listener below is added after, so this copy never retires itself.
  window.dispatchEvent(new Event(RETIRE_EVENT));
  window.__linearbitsCaptureBridge = true;
  let retired = false;
  window.addEventListener(RETIRE_EVENT, () => (retired = true), { once: true });

  const TRANSFER_CHANNEL = 'linearbits-capture-transfer-v1';
  const STATE_EVENT = 'linearbits:recording-tools-state';
  const COMMAND_EVENT = 'linearbits:recording-tools-command';
  const REMOTE_EVENT = 'linearbits:recording-tools-remote';
  // A LinearBits page that mounts its own overlay gets a moment to publish before ours loads.
  const ENGINE_GRACE_MS = 700;
  const SITE_REMOUNT_GRACE_MS = 1500;
  const QUEUE_LIMIT = 50;
  const startedAt = performance.now();

  const isTrustedSite = () =>
    Boolean(
      globalThis.__captureTrustedOrigins?.includes(location.origin) ||
        (globalThis.__captureTrustLoopback &&
          location.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)),
    );

  const isStudioPage = () => {
    if (!isTrustedSite()) return false;
    const path = location.pathname.replace(/\/+$/, '');
    if (
      path === '/creatives' ||
      (location.port === '4410' && (path === '' || path === '/creatives'))
    ) {
      return true;
    }
    const search = new URLSearchParams(location.search || '');
    return (
      path === '/interview' &&
      (search.get('boardMode') === 'video-creatives' || search.get('mode') === 'video-creatives')
    );
  };
  const send = (message) =>
    retired || !contextAlive() ? Promise.resolve(undefined) : chrome.runtime.sendMessage(message);
  // Listeners of a retired copy go quiet; the live copy handles the page.
  const live = (listener) => (event) => {
    if (!retired) listener(event);
  };

  // The site overlay (page world) and the injected engine (this world) publish the same state
  // event. The site overlay always portals a `.recording-tools-root` into the page DOM, while the
  // engine's lives in its shadow root, so the page DOM tells them apart. A site overlay that
  // mounts after the engine (sign-in, SPA navigation) wins and the engine retires.
  const ENGINE_RETIRE_EVENT = 'linearbits:capture-engine-retire';
  const siteOverlayMounted = () => Boolean(document.querySelector('.recording-tools-root'));

  let snapshot = null;
  // An attach/detach that arrives while hello is in flight is newer; the hello reply must not
  // undo it.
  let remoteEpoch = 0;
  let siteOverlaySeen = false;
  let engineTimer = 0;
  const pending = [];

  const setRemote = (attached) => {
    if (attached) document.documentElement.dataset.linearbitsCaptureRemote = 'true';
    else delete document.documentElement.dataset.linearbitsCaptureRemote;
    window.dispatchEvent(new Event(REMOTE_EVENT));
  };
  const dispatchCommand = (command) =>
    window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: command }));

  // Snapshots can arrive from the page's own world; a JSON copy keeps only plain data.
  const plain = (value) => {
    if (!value || typeof value !== 'object') return null;
    try {
      const copy = JSON.parse(JSON.stringify(value));
      return typeof copy?.tool === 'string' ? copy : null;
    } catch {
      return null;
    }
  };

  let forwardTimer = 0;
  const forward = () => {
    if (forwardTimer) return;
    forwardTimer = window.setTimeout(() => {
      forwardTimer = 0;
      void send({ type: 'capture-snapshot', snapshot }).catch(() => {});
    }, 24);
  };

  window.addEventListener(
    STATE_EVENT,
    live((event) => {
      const value = plain(event.detail);
      const site = siteOverlayMounted();
      // A retiring engine's final null must not blank out the site overlay's state.
      if (!value && site && snapshot) return;
      snapshot = value;
      if (value && site) {
        siteOverlaySeen = true;
        if (window.__linearbitsCaptureTools) window.dispatchEvent(new Event(ENGINE_RETIRE_EVENT));
      }
      if (snapshot) {
        window.clearTimeout(engineTimer);
        engineTimer = 0;
        pending.splice(0).forEach(dispatchCommand);
      }
      forward();
    }),
  );

  const ensureEngine = () => {
    if (snapshot || engineTimer || window.__linearbitsCaptureTools) return;
    const grace = siteOverlaySeen
      ? SITE_REMOUNT_GRACE_MS
      : Math.max(0, ENGINE_GRACE_MS - (performance.now() - startedAt));
    engineTimer = window.setTimeout(() => {
      engineTimer = 0;
      if (snapshot || window.__linearbitsCaptureTools) return;
      void send({ type: 'capture-inject-engine' }).catch(() => {});
    }, grace);
  };

  // Right-click "focus on this": store only the click coordinates and target cheaply on
  // contextmenu, deferring layout queries (focusable / getBoundingClientRect) until the user
  // actually picks a LinearBits Creators context menu action.
  let contextTarget = null;
  const isOverlayElement = (element) =>
    !element ||
    Boolean(element.closest('.recording-tools-root, #linearbits-cross-site-tools')) ||
    element === document.body ||
    element === document.documentElement;
  const pageElementAt = (x, y) =>
    document.elementsFromPoint(x, y).find((element) => !isOverlayElement(element)) ?? null;
  const focusable = (element) => {
    let current = element;
    while (current && current.parentElement && current.parentElement !== document.body) {
      const box = current.getBoundingClientRect();
      const inline = window.getComputedStyle(current).display.startsWith('inline');
      if (!inline && box.width >= 48 && box.height >= 24) break;
      current = current.parentElement;
    }
    return current;
  };
  const resolveContextTarget = () => {
    if (!contextTarget || Date.now() - contextTarget.at >= 60_000) return null;
    const { at, x, y, target } = contextTarget;
    const picked =
      target && target.isConnected && !isOverlayElement(target) ? target : pageElementAt(x, y);
    const element = focusable(picked);
    const box = element?.getBoundingClientRect();
    return {
      at,
      x,
      y,
      rect:
        box && box.width > 0 && box.height > 0
          ? { x: box.left, y: box.top, width: box.width, height: box.height }
          : null,
    };
  };
  window.addEventListener(
    'contextmenu',
    live((event) => {
      contextTarget = {
        at: Date.now(),
        x: event.clientX,
        y: event.clientY,
        target: event.target instanceof Element ? event.target : null,
      };
    }),
    true,
  );

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (retired) return;
    switch (message?.type) {
      case 'capture-remote-attached':
        remoteEpoch += 1;
        setRemote(true);
        sendResponse({ ok: true });
        return;
      case 'capture-remote-detached':
        remoteEpoch += 1;
        setRemote(false);
        sendResponse({ ok: true });
        return;
      case 'capture-state':
        sendResponse({ snapshot });
        return;
      case 'capture-context-target':
        sendResponse(resolveContextTarget());
        return;
      case 'capture-metrics':
        sendResponse({
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          devicePixelRatio: window.devicePixelRatio,
        });
        return;
      case 'capture-command':
        if (snapshot) dispatchCommand(message.command);
        else if (message.inject === false) {
          // The clear shortcut with no dock open: nothing to clear, nothing to bring in.
        } else {
          if (pending.length >= QUEUE_LIMIT) pending.shift();
          pending.push(message.command);
          ensureEngine();
        }
        sendResponse({ ok: true });
        return;
      case 'capture-notes-updated':
        if (!isStudioPage()) {
          sendResponse({ ok: false });
          return;
        }
        window.dispatchEvent(
          new CustomEvent('linearbits:capture-notes-updated', {
            detail: {
              accountId: message.accountId,
              scriptId: message.scriptId,
              versionId: message.versionId,
            },
          }),
        );
        sendResponse({ ok: true });
        return;
      default:
        return;
    }
  });

  const shouldHello = () =>
    isTrustedSite() ||
    document.documentElement.dataset.linearbitsCaptureRemote === 'true' ||
    siteOverlayMounted();

  const hello = () => {
    if (!shouldHello()) return;
    const epoch = ++remoteEpoch;
    void send({ type: 'capture-hello' })
      .then((reply) => {
        if (epoch === remoteEpoch && reply) setRemote(reply.attached === true);
      })
      .catch(() => {});
  };
  hello();
  // A page restored from the back/forward cache keeps stale state; ask again.
  window.addEventListener(
    'pageshow',
    live((event) => {
      if (event.persisted) hello();
    }),
  );

  // The site's popped-out teleprompter drives the linked page's tools through this bridge.
  window.addEventListener(
    'message',
    live((event) => {
      const data = event.data;
      if (
        event.source !== window ||
        event.origin !== location.origin ||
        data?.source !== 'linearbits-capture-app' ||
        !Number.isSafeInteger(data.id) ||
        !['query', 'command', 'detach'].includes(data.type) ||
        !isStudioPage()
      )
        return;
      void send({ type: 'capture-bridge', action: data.type, command: data.command })
        .then((result) => {
          if (!result) return;
          window.postMessage(
            { source: 'linearbits-capture-extension', id: data.id, ...result },
            location.origin,
          );
        })
        .catch(() => {});
    }),
  );

  // Studio ↔ extension script handoff (same-origin postMessage from Video Creatives).
  const TRANSFERS = {
    'read-local-drafts': {
      message: () => ({ type: 'read-local-drafts' }),
      reply: (result) => ({
        type: 'local-drafts-result',
        ok: result?.ok === true,
        drafts: result?.drafts,
      }),
    },
    'prepare-capture-source': {
      message: () => ({ type: 'capture-menu-action', action: 'prepare-clean-capture' }),
      reply: (result) => ({
        type: 'capture-source-result',
        ok: result?.ok === true,
        error: result?.error,
      }),
    },
    'read-prompter-notes': {
      message: (data) => ({
        type: 'read-prompter-notes',
        accountId: data.accountId,
        scriptId: data.scriptId,
        versionId: data.versionId,
      }),
      reply: (result) => ({
        type: 'prompter-notes-result',
        ok: result?.ok === true,
        bookmarks: result?.bookmarks,
        retakes: result?.retakes,
      }),
    },
    'import-script': {
      message: (data) => ({
        type: 'import-studio-script',
        payload: data.payload,
        openPrompter: data.openPrompter === true,
      }),
      reply: (result) => ({
        type: 'import-result',
        ok: result?.ok === true,
        action: result?.action,
        error: result?.error,
      }),
    },
  };
  window.addEventListener(
    'message',
    live((event) => {
      const data = event.data;
      const transfer = data?.channel === TRANSFER_CHANNEL ? TRANSFERS[data.type] : undefined;
      if (
        !transfer ||
        event.source !== window ||
        event.origin !== location.origin ||
        typeof data.requestId !== 'string' ||
        data.requestId.length > 100 ||
        !isStudioPage()
      )
        return;
      const reply = (result) =>
        window.postMessage(
          { channel: TRANSFER_CHANNEL, requestId: data.requestId, ...transfer.reply(result) },
          location.origin,
        );
      // After an update this copy is cut off from the extension; Studio would wait for nothing.
      if (!contextAlive()) {
        reply({ ok: false, error: 'LinearBits Creators was updated. Reload this page.' });
        return;
      }
      void send(transfer.message(data))
        .then(reply)
        .catch(() => reply({ ok: false }));
    }),
  );

  if (isStudioPage())
    void chrome.storage.local
      .get('studioUrl')
      .then(({ studioUrl }) => {
        if (typeof studioUrl === 'string' && new URL(studioUrl).origin === location.origin)
          document.documentElement.dataset.linearbitsCaptureStudioBridge = 'true';
      })
      .catch(() => {});
})();
