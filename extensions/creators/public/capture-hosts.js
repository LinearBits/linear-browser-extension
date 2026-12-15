import './capture-origins.js';

// Drawing targets are web pages; script exchange remains restricted to trusted studios.
export const RECORDING_ORIGINS = globalThis.__captureTrustedOrigins;
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const STUDIO_PATHS = new Set([
  '/creatives',
  '/interview',
  '/admin/youtube',
  '/learn/youtube-studio',
]);

// The script studio is optional: Video Creatives left the public site, so nothing is linked
// until a studio URL is set in Settings (for example the local Linear Video Studio).
export const LOCAL_VIDEO_STUDIO_URL = 'http://localhost:4410/creatives';

function isTrustedOrigin(url) {
  return (
    RECORDING_ORIGINS.includes(url.origin) ||
    (globalThis.__captureTrustLoopback &&
      url.protocol === 'http:' &&
      LOCAL_HOSTNAMES.has(url.hostname))
  );
}

export function recordingUrl(value) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    if (!['https:', 'http:'].includes(url.protocol)) return null;
    if (
      url.hostname === 'chromewebstore.google.com' ||
      (url.hostname === 'chrome.google.com' && url.pathname.startsWith('/webstore'))
    )
      return null;
    return url;
  } catch {
    return null;
  }
}

export function isStudioPage(url) {
  if (!isTrustedOrigin(url)) return false;
  const path = url.pathname.replace(/\/+$/, '');
  if (path === '/creatives' || (url.port === '4410' && (path === '' || path === '/creatives'))) {
    return true;
  }
  return (
    path === '/interview' &&
    (url.searchParams.get('boardMode') === 'video-creatives' ||
      url.searchParams.get('mode') === 'video-creatives')
  );
}

/** The configured script studio, normalised; null when unset or outside the trusted origins. */
export function studioUrl(value) {
  if (!value) return null;
  const url = trustedRecordingUrl(value);
  if (!url) return null;
  const path = url.pathname.replace(/\/+$/, '');
  if (path === '/creatives' || (url.port === '4410' && (path === '' || path === '/creatives'))) {
    return `${url.origin}/creatives`;
  }
  if (!STUDIO_PATHS.has(path) || (path === '/interview' && !isStudioPage(url))) return null;
  return `${url.origin}/interview?boardMode=video-creatives`;
}

export function trustedRecordingUrl(value) {
  const url = recordingUrl(value);
  return url && isTrustedOrigin(url) ? url : null;
}
