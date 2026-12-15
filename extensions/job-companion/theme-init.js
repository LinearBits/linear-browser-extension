// Synchronous theme initializer loaded in <head> to prevent FOUC.
// Pairs with <meta name="color-scheme" content="light dark"> and CSS light-dark().
// popup.js mirrors the saved theme, the LinearBits app theme (for Auto), and
// the accent into localStorage so this script can apply them before paint.
(() => {
  try {
    const read = (key) => (typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null);
    const saved = read('linearJobTheme');
    const appTheme = read('linearJobAppTheme');
    const resolved =
      saved === 'dark' || saved === 'light'
        ? saved
        : appTheme === 'dark' || appTheme === 'light'
          ? appTheme
          : '';
    const root = document.documentElement;
    if (!root) return;
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (resolved) {
      root.setAttribute('data-theme', resolved);
      root.style.colorScheme = resolved;
      if (meta) meta.content = resolved;
    } else {
      root.removeAttribute('data-theme');
      root.style.colorScheme = 'light dark';
      if (meta) meta.content = 'light dark';
    }
    // Auto following LinearBits: the cached app theme may be stale, so hold the
    // first paint until popup.js reads the stored one (at most 150ms).
    if (!saved && appTheme) {
      root.setAttribute('data-theme-pending', '');
      setTimeout(() => root.removeAttribute('data-theme-pending'), 150);
    }
    const accent = read('linearJobAccent');
    if (accent && /^[a-z]{3,12}$/.test(accent)) root.dataset.accent = accent;
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
  try {
    // The toolbar popup gets a fixed width; the side panel and tabs flow with the window.
    const views = globalThis.chrome?.extension?.getViews?.({ type: 'popup' }) || [];
    document.documentElement.dataset.surface = views.includes(window) ? 'popup' : 'panel';
  } catch {
    document.documentElement.dataset.surface = 'panel';
  }
})();
