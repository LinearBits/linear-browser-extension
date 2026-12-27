// Connection lifecycle: who this build is (version headers), which account it
// is paired with (fingerprint), whether the token still works (needsReconnect),
// and the token's own lifecycle (pairing-code redeem, rotation, revocation).
import { PRODUCTION_WORKSPACE_ORIGINS } from './workspace-origins.js';
import { aiApplyHandOffText } from './ai-apply-controls.js';

export const CONNECTION_HEALTH_KEY = 'linearJobConnectionHealthV1';
export const ROTATION_STATE_KEY = 'linearJobTokenRotationV1';
export const ROTATION_ALARM = 'linear-job-token-rotation';
export const DIFFERENT_ACCOUNT_MESSAGE = 'This Chrome is connected to a different Linear Jobs account.';
const ROTATION_RETRY_MS = 12 * 60 * 60 * 1000;
// The old token works for 10 minutes after a rotation, and a repeat inside
// that window gets a fresh replacement: retry a lost answer well within it.
const ROTATION_SOON_MS = 60_000;
const ROTATION_SOON_MAX_MS = 4 * 60_000;
const REPLACE_ATTEMPTS = 3;
const BOOTSTRAP_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const REVOKE_TIMEOUT_MS = 8_000;
const PAIRING_CODE = /^[0-9A-HJKMNP-TV-Z]{8}$/;

export function companionBuildKind(manifest, configuredWorkspaceOrigin = '') {
  if (manifest?.update_url) return 'store';
  if (configuredWorkspaceOrigin && !PRODUCTION_WORKSPACE_ORIGINS.has(configuredWorkspaceOrigin)) {
    return 'workspace';
  }
  return 'dev';
}

export function companionClientHeaders(version, build) {
  return { 'X-Companion-Version': String(version || '0.0.0'), 'X-Companion-Build': build };
}

async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Lowercase hex SHA-256 of "linear-jobs-account:<profileId>", first 32 characters. */
export async function accountFingerprintFor(profileId) {
  const id = String(profileId || '');
  if (!id) return '';
  return (await sha256Hex(`linear-jobs-account:${id}`)).slice(0, 32);
}

/** "abcd-efgh" → "ABCDEFGH" (Crockford base32: I/L read as 1, O as 0), or '' when malformed. */
export function normalizePairingCode(value) {
  const code = String(value || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  return PAIRING_CODE.test(code) ? code : '';
}

export function createConnectionLifecycle(deps) {
  const {
    extensionApi,
    getSettings,
    connectionIsCurrent,
    apiRequestWithSettings,
    readBootstrapCache,
    refreshBootstrap,
    replaceToken,
    runnerBusy,
    ACCOUNT_ID_KEY,
  } = deps;
  const tokenIds = new Map();

  async function tokenId(token) {
    if (!token) return '';
    if (!tokenIds.has(token)) {
      if (tokenIds.size > 8) tokenIds.clear();
      tokenIds.set(token, (await sha256Hex(`token:${token}`)).slice(0, 16));
    }
    return tokenIds.get(token);
  }

  // Bound to one token, so a write for an old token can never mark a new one.
  async function noteAuthFailure(settings, code = '') {
    if (!settings?.connectionToken) return;
    const id = await tokenId(settings.connectionToken);
    if (!(await connectionIsCurrent(settings))) return;
    const reason = ['connection_required', 'connection_expired', 'connection_revoked'].includes(code)
      ? code
      : 'connection_required';
    await extensionApi.storage.local.set({
      [CONNECTION_HEALTH_KEY]: { tokenId: id, reason, at: new Date().toISOString() },
    });
  }

  async function noteAuthSuccess(settings) {
    if (!settings?.connectionToken) return;
    const stored = (await extensionApi.storage.local.get(CONNECTION_HEALTH_KEY))?.[CONNECTION_HEALTH_KEY];
    if (stored?.tokenId && stored.tokenId === (await tokenId(settings.connectionToken))) {
      await extensionApi.storage.local.remove?.(CONNECTION_HEALTH_KEY);
    }
  }

  async function health(settings = null) {
    const current = settings || (await getSettings());
    // The key failed to load (IndexedDB): nothing says the token is bad yet.
    if (current.tokenUnavailable) return { needsReconnect: false, reason: 'token_unavailable' };
    if (current.tokenUnreadable) return { needsReconnect: true, reason: 'connection_required' };
    if (!current.connectionToken) return { needsReconnect: false, reason: '' };
    const stored = (await extensionApi.storage.local.get(CONNECTION_HEALTH_KEY))?.[CONNECTION_HEALTH_KEY];
    const needsReconnect = Boolean(
      stored?.tokenId && stored.tokenId === (await tokenId(current.connectionToken)),
    );
    return { needsReconnect, reason: needsReconnect ? String(stored.reason || '') : '' };
  }

  /** AI Apply cannot start with a key the server refused: only pairing again helps. */
  async function requireAcceptedToken() {
    if ((await health()).needsReconnect) throw new Error(aiApplyHandOffText('reconnect'));
  }

  async function accountFingerprint() {
    const cached = await readBootstrapCache().catch(() => null);
    if (/^[0-9a-f]{32}$/.test(String(cached?.accountFingerprint || ''))) return cached.accountFingerprint;
    const account = String(
      (await extensionApi.storage.local.get(ACCOUNT_ID_KEY))?.[ACCOUNT_ID_KEY] || '',
    );
    const separator = account.indexOf('|');
    return separator > 0 ? accountFingerprintFor(account.slice(separator + 1)) : '';
  }

  async function verifyAccountFingerprint(provided) {
    const settings = await getSettings();
    if (!settings.connectionToken) throw new Error('Connect Job Companion to Linear Jobs first.');
    const expected = await accountFingerprint();
    if (!expected || typeof provided !== 'string' || provided.toLowerCase() !== expected) {
      throw new Error(DIFFERENT_ACCOUNT_MESSAGE);
    }
  }

  // Best effort: an older server (404/405), an offline browser or an already
  // revoked token must never block Disconnect.
  async function revokeToken(settings) {
    if (!settings?.connectionToken) return false;
    try {
      await apiRequestWithSettings(settings, '/tokens/current', {
        method: 'DELETE',
        signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
      });
      return true;
    } catch {
      return false;
    }
  }

  async function redeemPairingCode({ apiBase, code, name }) {
    const normalized = normalizePairingCode(code);
    if (!normalized) throw new Error('That pairing code is not valid. Get a new one in Linear Jobs.');
    let body;
    try {
      body = await apiRequestWithSettings({ apiBase, connectionToken: '' }, '/tokens/redeem', {
        method: 'POST',
        body: { code: normalized, ...(name ? { name: String(name).slice(0, 80) } : {}) },
      });
    } catch (error) {
      if (error?.code === 'pairing_code_invalid' || Number(error?.status) === 400) {
        throw new Error('That pairing code expired or was already used. Get a new one in Linear Jobs.');
      }
      if ([404, 405].includes(Number(error?.status))) {
        throw new Error('This Linear Jobs server cannot pair with a code yet. Pair with a token instead.');
      }
      throw error;
    }
    const token = typeof body?.token === 'string' ? body.token.trim() : '';
    if (!token) throw new Error('Linear Jobs did not return a connection for that code.');
    return token;
  }

  async function readRotationState() {
    const stored = (await extensionApi.storage.local.get(ROTATION_STATE_KEY))?.[ROTATION_STATE_KEY];
    return stored && typeof stored === 'object' ? stored : {};
  }

  function soonDelay(failures) {
    return Math.min(ROTATION_SOON_MAX_MS, ROTATION_SOON_MS * 2 ** Math.max(0, failures - 1));
  }

  async function writeRotationState(state) {
    await extensionApi.storage.local.set({ [ROTATION_STATE_KEY]: state });
    if (state.retryAt && state.soon) extensionApi.alarms?.create?.(ROTATION_ALARM, { when: state.retryAt });
  }

  async function storeRotatedToken(settings, token) {
    for (let attempt = 1; attempt <= REPLACE_ATTEMPTS; attempt += 1) {
      try {
        return (await replaceToken(settings, token)) ? 'replaced' : 'superseded';
      } catch {
        if (attempt < REPLACE_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
      }
    }
    return 'failed';
  }

  /**
   * Rotates the token once the server's rotateAfter has passed. A lost answer
   * (network, a worker that stopped mid-request, a token that could not be
   * stored) retries within minutes: the server answers a repeat inside the
   * old token's grace window with a fresh replacement. already_rotated means
   * that replacement was used elsewhere and this browser lost it: reconnect.
   */
  async function maybeRotate(now = Date.now()) {
    const settings = await getSettings();
    if (!settings.connectionToken || (await health(settings)).needsReconnect) return { rotated: false };
    let boot = await readBootstrapCache().catch(() => null);
    if (!boot) return { rotated: false };
    const state = await readRotationState();
    const id = await tokenId(settings.connectionToken);
    const ours = state.tokenId === id;
    const retryAt = !ours
      ? 0
      : state.retryAt != null
        ? Number(state.retryAt)
        : Number(state.attemptedAt || 0) + ROTATION_RETRY_MS;
    if (ours && now < retryAt) return { rotated: false };
    const retrying = ours && state.soon === true;
    if (!retrying && !(now - Date.parse(boot.updatedAt || '') < BOOTSTRAP_MAX_AGE_MS)) {
      boot = (await refreshBootstrap().catch(() => null)) || boot;
    }
    const capabilities = Array.isArray(boot?.serverCapabilities) ? boot.serverCapabilities : [];
    const rotateAfter = Date.parse(boot?.connection?.rotateAfter || '');
    if (!capabilities.includes('token-rotation') || !Number.isFinite(rotateAfter) || rotateAfter > now) {
      return { rotated: false };
    }
    if (await runnerBusy()) return { rotated: false };
    const failures = retrying ? Number(state.failures || 0) + 1 : 1;
    const soon = { tokenId: id, attemptedAt: now, soon: true, failures, retryAt: now + soonDelay(failures) };
    // Written before the request: if this worker stops before the answer
    // lands, the alarm retries inside the grace window.
    await writeRotationState(soon);
    let body;
    try {
      body = await apiRequestWithSettings(settings, '/tokens/rotate', { method: 'POST', body: {} });
    } catch (error) {
      const status = Number(error?.status || 0);
      if (error?.code === 'already_rotated') {
        await writeRotationState({ tokenId: id, attemptedAt: now, retryAt: now + ROTATION_RETRY_MS });
        await noteAuthFailure(settings, 'connection_required').catch(() => {});
        return { rotated: false, code: 'already_rotated', needsReconnect: true };
      }
      const transient = status === 0 || status === 408 || status === 429 || status >= 500;
      if (!transient) {
        await writeRotationState({ tokenId: id, attemptedAt: now, retryAt: now + ROTATION_RETRY_MS });
      }
      return { rotated: false, ...(error?.code ? { code: error.code } : {}), ...(transient ? { retrySoon: true } : {}) };
    }
    const token = typeof body?.token === 'string' ? body.token.trim() : '';
    if (!token || token === settings.connectionToken) return { rotated: false, retrySoon: true };
    const stored = await storeRotatedToken(settings, token);
    if (stored === 'superseded') {
      // Disconnected or re-paired meanwhile: the replacement belongs to no one.
      await revokeToken({ apiBase: settings.apiBase, connectionToken: token });
      return { rotated: false };
    }
    if (stored === 'failed') return { rotated: false, retrySoon: true };
    await Promise.resolve(extensionApi.alarms?.clear?.(ROTATION_ALARM)).catch(() => {});
    await refreshBootstrap().catch(() => null);
    return { rotated: true };
  }

  return {
    tokenId,
    noteAuthFailure,
    noteAuthSuccess,
    health,
    requireAcceptedToken,
    accountFingerprint,
    verifyAccountFingerprint,
    revokeToken,
    redeemPairingCode,
    maybeRotate,
  };
}
