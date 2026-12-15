// Same-origin LinearBits Web <-> Extension Companion Bridge (F1).
// Injected only on first-party LinearBits hosts declared in manifest.json.
// Never exposes stored tokens to the web page; only forwards explicit user
// pairing/presence/runner commands from the same window & origin.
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
  ]);

  const extApi =
    (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage ? chrome : null) ||
    (typeof browser !== 'undefined' && browser?.runtime?.sendMessage ? browser : null);
  const configuredWorkspaceUrl = extApi?.runtime?.getManifest?.()?.homepage_url;
  if (configuredWorkspaceUrl) {
    const configuredOrigin = new URL(configuredWorkspaceUrl).origin;
    const PRODUCTION_WORKSPACE_ORIGINS = new Set([
      'https://linearbits.com',
      'https://www.linearbits.com',
    ]);
    const sameOrigin =
      window.location.origin === configuredOrigin ||
      (PRODUCTION_WORKSPACE_ORIGINS.has(configuredOrigin) &&
        PRODUCTION_WORKSPACE_ORIGINS.has(window.location.origin));
    if (!sameOrigin) return;
  }

  const bridgeId = extApi?.runtime?.id || null;
  const commandChannel = bridgeId ? `${CHANNEL}:${bridgeId}` : CHANNEL;

  let version = '0.8.0';
  try {
    version = extApi?.runtime?.getManifest?.()?.version || version;
  } catch {
    // Keep fallback version string.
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

  function onWindowMessage(event) {
    if (event.source !== window) return;
    if (event.origin && window.location?.origin && event.origin !== window.location.origin) return;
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
    Promise.resolve(
      extApi.runtime.sendMessage({
        ...payload,
        action: `bridge:${type}`,
      }),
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
          err?.message || 'Extension worker did not respond.',
        );
      });
  }

  window.addEventListener('message', onWindowMessage);

  globalThis.__linearBitsCompanionBridge = {
    version,
    teardown() {
      window.removeEventListener('message', onWindowMessage);
      try {
        if (document?.documentElement?.dataset) {
          delete document.documentElement.dataset.linearJobCompanion;
        }
      } catch {
        // Ignore.
      }
    },
  };
})();
