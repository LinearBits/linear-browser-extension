// Same-origin LinearBits Web <-> Extension Companion Bridge (F1).
// Injected only on first-party LinearBits hosts declared in manifest.json (the
// store build: only the Jobs app under /jobs).
// Never exposes stored tokens to the web page; only forwards explicit user
// pairing/presence/runner commands from the same window & origin, tagged with
// whether the page currently has a user gesture.
(() => {
  if (globalThis.__linearBitsCompanionBridge?.teardown) {
    try {
      globalThis.__linearBitsCompanionBridge.teardown();
    } catch {
      // Replace stale listener cleanly.
    }
  }

  const CHANNEL = 'linear-job-companion';
  const WEB_SOURCE = 'linearbits-web';
  const EXT_SOURCE = 'linearbits-extension';
  const ALLOWED_TYPES = new Set([
    'ping',
    'pair',
    'openSidePanel',
    'setAiApplyRunner',
    'runAiApplyNow',
    'focusRunTab',
    'openJob',
    'getTelemetry',
    'getRunSnapshot',
    'applicationsChanged',
    'listJobTabs',
    'scanTabJobs',
    'importJobs',
    'setCaptureMode',
  ]);
  // Events the background pushes to the page, unprompted.
  const EVENT_TYPES = new Set(['applicationsChanged', 'connectionChanged']);

  const PRODUCTION_WORKSPACE_ORIGINS = new Set([
    'https://linearbits.com',
    'https://www.linearbits.com',
  ]);
  const extApi =
    (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage ? chrome : null) ||
    (typeof browser !== 'undefined' && browser?.runtime?.sendMessage ? browser : null);
  const configuredWorkspaceUrl = extApi?.runtime?.getManifest?.()?.homepage_url;
  if (configuredWorkspaceUrl) {
    const configuredOrigin = new URL(configuredWorkspaceUrl).origin;
    const sameOrigin =
      window.location.origin === configuredOrigin ||
      (PRODUCTION_WORKSPACE_ORIGINS.has(configuredOrigin) &&
        PRODUCTION_WORKSPACE_ORIGINS.has(window.location.origin));
    if (!sameOrigin) return;
  }

  const bridgeId = extApi?.runtime?.id || null;
  const commandChannel = bridgeId ? `${CHANNEL}:${bridgeId}` : CHANNEL;

  let version = '';
  try {
    version = extApi?.runtime?.getManifest?.()?.version || '';
  } catch {
    // Restricted document or unavailable manifest.
  }

  try {
    if (document?.documentElement) {
      document.documentElement.dataset.linearJobCompanion = version;
    }
    window.dispatchEvent(
      new CustomEvent('linear-job-companion:ready', {
        detail: { version },
      }),
    );
  } catch {
    // Ignore restricted document edge cases.
  }

  function postReply(requestId, type, ok, data, error) {
    const targetOrigin =
      window.location?.origin && window.location.origin !== 'null' ? window.location.origin : '*';
    window.postMessage(
      {
        channel: CHANNEL,
        source: EXT_SOURCE,
        requestId: String(requestId || ''),
        type,
        bridgeId,
        ok: Boolean(ok),
        ...(data ? { data: { ...data, bridgeId } } : {}),
        ...(error ? { error: String(error) } : {}),
      },
      targetOrigin,
    );
  }

  // Production LinearBits serves many apps; only the Jobs app may drive the
  // extension (checked per message because the site navigates client-side).
  function onJobsApp() {
    if (!PRODUCTION_WORKSPACE_ORIGINS.has(window.location?.origin)) return true;
    const path = String(window.location?.pathname || '');
    return path === '/jobs' || path.startsWith('/jobs/');
  }

  function onWindowMessage(event) {
    if (event.source !== window) return;
    if (event.origin && window.location?.origin && event.origin !== window.location.origin) return;
    if (!onJobsApp()) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (![CHANNEL, commandChannel].includes(msg.channel) || msg.source !== WEB_SOURCE) return;
    const type = String(msg.type || '');
    if (!ALLOWED_TYPES.has(type)) return;
    if (!extApi?.runtime?.sendMessage) {
      postReply(msg.requestId, type, false, null, 'Extension runtime is unavailable.');
      return;
    }

    const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
    // Read in this content script, never taken from the page: the background
    // requires a real click for pairing and for turning the runner on.
    const userActivation = globalThis.navigator?.userActivation?.isActive === true;
    // Chrome throws here, rather than rejecting, once the extension was updated.
    new Promise((resolve) =>
      resolve(
        extApi.runtime.sendMessage({
          ...payload,
          userActivation,
          action: `bridge:${type}`,
        }),
      ),
    )
      .then((response) => {
        if (!response || response.ok === false) {
          postReply(
            msg.requestId,
            type,
            false,
            null,
            response?.error || 'Job Companion could not complete that request.',
          );
          return;
        }
        postReply(msg.requestId, type, true, response, null);
      })
      .catch((err) => {
        postReply(
          msg.requestId,
          type,
          false,
          null,
          /context invalidated/i.test(String(err?.message))
            ? 'Job Companion was updated. Reload this page to keep using it.'
            : /receiving end|message (?:port|channel) closed/i.test(String(err?.message))
              ? 'Job Companion did not respond. Try again.'
              : err?.message || 'Job Companion did not respond. Try again.',
        );
      });
  }

  // Events carry ids only, never tokens or job content.
  function onRuntimeMessage(message, sender) {
    if (sender?.id && bridgeId && sender.id !== bridgeId) return;
    if (message?.action !== 'bridge:event' || !EVENT_TYPES.has(message.type)) return;
    if (!onJobsApp()) return;
    const data = message.data && typeof message.data === 'object' ? message.data : {};
    const targetOrigin =
      window.location?.origin && window.location.origin !== 'null' ? window.location.origin : '*';
    window.postMessage(
      {
        channel: CHANNEL,
        source: EXT_SOURCE,
        type: message.type,
        bridgeId,
        ...(Array.isArray(data.ids) ? { ids: data.ids.map((id) => String(id).slice(0, 80)).slice(0, 100) } : {}),
      },
      targetOrigin,
    );
  }

  // After an update this copy can only fail, and it would answer before the new one.
  const replacedEvent = `${commandChannel}:replaced`;

  function teardown() {
    window.removeEventListener('message', onWindowMessage);
    window.removeEventListener(replacedEvent, teardown);
    try {
      extApi?.runtime?.onMessage?.removeListener?.(onRuntimeMessage);
    } catch {
      // Ignore.
    }
    try {
      if (document?.documentElement?.dataset) {
        delete document.documentElement.dataset.linearJobCompanion;
      }
    } catch {
      // Ignore.
    }
  }

  window.addEventListener(replacedEvent, teardown);
  window.addEventListener('message', onWindowMessage);
  extApi?.runtime?.onMessage?.addListener?.(onRuntimeMessage);

  globalThis.__linearBitsCompanionBridge = { version, teardown };
})();
