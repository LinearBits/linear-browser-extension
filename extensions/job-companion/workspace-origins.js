// The LinearBits origins the background trusts, kept in one place. The
// linearbits-bridge.js content script cannot import, so its copy is held to
// these values by tests/workspace-origins.test.mjs.

export const PRODUCTION_WORKSPACE_ORIGINS = new Set([
  'https://linearbits.com',
  'https://www.linearbits.com',
]);

export const FIRST_PARTY_HOSTS = new Set([
  'linearbits.com',
  'www.linearbits.com',
  'learn-dev.linearbits.com',
]);

// The store build injects the bridge only into the Jobs app, and the background
// accepts bridge messages from production hosts only on these paths.
export const JOBS_APP_PATH = '/jobs';

export const PRODUCTION_BRIDGE_MATCHES = [...PRODUCTION_WORKSPACE_ORIGINS].map((origin) => `${origin}${JOBS_APP_PATH}*`);

export function isJobsAppPath(pathname) {
  const path = String(pathname || '');
  return path === JOBS_APP_PATH || path.startsWith(`${JOBS_APP_PATH}/`);
}

export function isLoopbackHost(host) {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

// A build pinned to one workspace trusts that origin, and a production build
// trusts both production spellings.
export function isConfiguredWorkspaceOrigin(origin, configuredOrigin) {
  if (origin === configuredOrigin) return true;
  return PRODUCTION_WORKSPACE_ORIGINS.has(configuredOrigin) && PRODUCTION_WORKSPACE_ORIGINS.has(origin);
}

export function isTrustedWorkspaceUrl(rawUrl, configuredOrigin) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (PRODUCTION_WORKSPACE_ORIGINS.has(parsed.origin) && !isJobsAppPath(parsed.pathname)) return false;
    if (configuredOrigin) return isConfiguredWorkspaceOrigin(parsed.origin, configuredOrigin);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'https:') return FIRST_PARTY_HOSTS.has(host);
    if (parsed.protocol === 'http:') return host === 'localhost' || host === '127.0.0.1';
    return false;
  } catch {
    return false;
  }
}
