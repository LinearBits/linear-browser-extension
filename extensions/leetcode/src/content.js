// LinearBits for LeetCode - Manifest V3 Content Script
(function () {
  'use strict';

  const { extractLeetCodeSlug, matchPatternRoom } = globalThis.LinearBitsRoomCatalog;
  const { mountRoomOverlay } = globalThis.LinearBitsRoomOverlay;

  function getProblemSlug() {
    return extractLeetCodeSlug(window.location.pathname);
  }

  let hostEl = null;
  let shadowRoot = null;
  let overlay = null;

  let keydownBound = false;
  let observer = null;
  let disposed = false;

  function onDrawerKeydown(event) {
    if (hostEl?.isConnected) overlay?.handleKeydown(event);
  }

  function initOverlay() {
    if (disposed || !document.body) return;
    const existing = document.getElementById('linearbits-extension-host');
    if (existing) {
      if (existing === hostEl && shadowRoot) return;
      if (typeof existing.remove === 'function') {
        existing.remove();
      } else {
        existing.parentNode?.removeChild(existing);
      }
    }

    hostEl = document.createElement('div');
    hostEl.id = 'linearbits-extension-host';
    hostEl.style.display = getProblemSlug() ? '' : 'none';
    document.body.appendChild(hostEl);

    shadowRoot = hostEl.attachShadow({ mode: 'open' });
    overlay = mountRoomOverlay(shadowRoot);
    overlay.updateRoom(matchPatternRoom(getProblemSlug()));

    if (!keydownBound) {
      keydownBound = true;
      document.addEventListener('keydown', onDrawerKeydown, true);
    }
  }

  let lastHref = window.location.href;
  let lastSlug = getProblemSlug();
  let syncTimer = null;
  let syncTimerIsRaf = false;

  function cancelScheduledSync() {
    if (syncTimer === null) return;
    if (syncTimerIsRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(syncTimer);
    } else {
      clearTimeout(syncTimer);
    }
    syncTimer = null;
    syncTimerIsRaf = false;
  }

  function hasPendingOverlayWork() {
    return !shadowRoot || !hostEl || !hostEl.isConnected || window.location.href !== lastHref;
  }

  function syncOverlayUrl() {
    if (disposed) return;
    cancelScheduledSync();
    if (!shadowRoot) {
      initOverlay();
      if (shadowRoot) {
        lastHref = window.location.href;
        lastSlug = getProblemSlug();
      }
      return;
    } else if (hostEl && !hostEl.isConnected && document.body) {
      const current = document.getElementById(hostEl.id);
      if (current && current !== hostEl) {
        dispose();
        return;
      }
      document.body.appendChild(hostEl);
    } else if (window.location.href === lastHref) {
      return;
    }
    lastHref = window.location.href;
    const slug = getProblemSlug();
    if (slug === lastSlug) return;
    lastSlug = slug;
    hostEl.style.display = slug ? '' : 'none';
    if (!slug) overlay.setOpen(false);
    overlay.updateRoom(matchPatternRoom(slug));
  }

  function scheduleSyncOverlay() {
    if (disposed || syncTimer !== null || !hasPendingOverlayWork()) return;
    if (typeof requestAnimationFrame === 'function') {
      syncTimerIsRaf = true;
      syncTimer = requestAnimationFrame(syncOverlayUrl);
    } else {
      syncTimerIsRaf = false;
      syncTimer = setTimeout(syncOverlayUrl, 0);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelScheduledSync();
    observer?.disconnect?.();
    document.removeEventListener('keydown', onDrawerKeydown, true);
    document.removeEventListener('DOMContentLoaded', initOverlay);
    window.navigation?.removeEventListener?.('currententrychange', syncOverlayUrl);
    window.removeEventListener?.('popstate', syncOverlayUrl);
    window.removeEventListener?.('hashchange', syncOverlayUrl);
    hostEl?.remove();
  }

  globalThis.LinearBitsRoomContent?.dispose();
  globalThis.LinearBitsRoomContent = { dispose };

  if (window.navigation && typeof window.navigation.addEventListener === 'function') {
    window.navigation.addEventListener('currententrychange', syncOverlayUrl);
  } else if (typeof MutationObserver === 'function') {
    const titleEl = typeof document.querySelector === 'function' ? document.querySelector('title') : null;
    const observeTarget = titleEl || document.head || document;
    observer = new MutationObserver(scheduleSyncOverlay);
    observer.observe(observeTarget, {
      subtree: observeTarget !== titleEl,
      childList: true,
      characterData: Boolean(titleEl),
    });
  }
  window.addEventListener('popstate', syncOverlayUrl);
  window.addEventListener('hashchange', syncOverlayUrl);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initOverlay);
  } else {
    initOverlay();
  }
})();
