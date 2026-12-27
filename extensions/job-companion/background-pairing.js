// Pairing from the Linear Jobs page. The page sends a single-use pairing code
// (or, from older web builds, a token); the extension redeems and verifies it
// itself. A first pair, or a pair for another account, waits for the user to
// confirm the account email in an extension-owned window.
import { FIRST_PARTY_HOSTS, isConfiguredWorkspaceOrigin, isLoopbackHost } from './workspace-origins.js';
import { boundedText, bridgeAiApplyFields } from './background-helpers.js';

export const PAIRING_USER_ACTIVATION_REQUIRED = 'Click the button again to confirm.';
const PENDING_PAIR_KEY = 'linearJobPendingPairV1';
const PENDING_PAIR_TTL_MS = 2 * 60_000;
export const PAIRING_EXPIRY_ALARM = 'linear-job-pairing-expiry';

// Features this build announces in its bridge ping.
export const COMPANION_BRIDGE_CAPABILITIES = Object.freeze([
  'openJob',
  'companionStats',
  'themeSync',
  'followUpSync',
  'pairing-codes',
  'connectionInfo',
  'accountFingerprint',
  'applicationsChanged',
  'listJobTabs',
  'scanTabJobs',
  'importJobs',
  'captureMode',
  'jobSites',
]);

export function createPairing(deps) {
  const {
    extensionApi,
    configuredWorkspaceOrigin,
    defaultWorkspaceOrigin,
    ACCOUNT_ID_KEY,
    getAiApplyRunner,
    getSettings,
    saveSettings,
    cleanBase,
    testConnectionSettings,
    verifyConnectionSettings,
    readBootstrapCache,
    connection,
    notifyWorkspaceTabs = async () => {},
  } = deps;
  const memoryPending = new Map();
  let confirming = false;

  // A page can only pair the extension with LinearBits itself or with its own
  // origin (local development), never with a third-party API.
  function isTrustedPairingApi(apiBase, senderOrigin) {
    try {
      const api = new URL(apiBase);
      if (api.username || api.password) return false;
      if (configuredWorkspaceOrigin) return isConfiguredWorkspaceOrigin(api.origin, configuredWorkspaceOrigin);
      if (api.protocol === 'https:' && FIRST_PARTY_HOSTS.has(api.hostname)) return true;
      const sender = new URL(senderOrigin);
      if (api.origin === sender.origin) return true;
      // Local development: a loopback page may pair with a loopback API on another port.
      return isLoopbackHost(api.hostname) && isLoopbackHost(sender.hostname);
    } catch {
      return false;
    }
  }

  function version() {
    return boundedText(extensionApi.runtime?.getManifest?.()?.version || '0.5.0', 32);
  }

  async function bridgeConnectionFields() {
    const [settings, cachedBoot] = await Promise.all([getSettings(), readBootstrapCache().catch(() => null)]);
    const state = await connection.health(settings);
    const connected = Boolean(settings.connectionToken);
    return {
      version: version(),
      capabilities: COMPANION_BRIDGE_CAPABILITIES,
      needsReconnect: state.needsReconnect,
      connectionId: connected ? boundedText(cachedBoot?.connection?.id, 80) || null : null,
      accountFingerprint: connected ? (await connection.accountFingerprint()) || null : null,
      pairingPending: confirming || Boolean(await livePending()),
    };
  }

  function sessionArea() {
    return extensionApi.storage?.session?.get ? extensionApi.storage.session : null;
  }

  async function readPending() {
    const area = sessionArea();
    const entry = area
      ? (await area.get(PENDING_PAIR_KEY))?.[PENDING_PAIR_KEY]
      : memoryPending.get(PENDING_PAIR_KEY);
    return entry && typeof entry === 'object' ? entry : null;
  }

  async function writePending(entry) {
    const area = sessionArea();
    if (area) {
      if (entry) await area.set({ [PENDING_PAIR_KEY]: entry });
      else await area.remove?.(PENDING_PAIR_KEY);
      return;
    }
    if (entry) memoryPending.set(PENDING_PAIR_KEY, entry);
    else memoryPending.delete(PENDING_PAIR_KEY);
  }

  // The page that asked may have no token yet, so it is named here: it waits for this answer.
  function announceSettled(entry) {
    void Promise.resolve(notifyWorkspaceTabs('connectionChanged', {}, entry.tabId)).catch(() => {});
  }

  function closeConfirmWindow(entry) {
    return extensionApi.windows?.remove?.(entry.windowId)?.catch?.(() => {});
  }

  // The token was minted for this pair alone: once declined or expired, revoke it.
  async function discardPending(entry) {
    if (!entry) return;
    await writePending(null);
    if (entry.windowId) await closeConfirmWindow(entry);
    await connection.revokeToken({ apiBase: entry.apiBase, connectionToken: entry.token });
  }

  // The confirmation window stays open: it tells the person that the request expired.
  async function expirePending(entry) {
    await writePending(null);
    announceSettled(entry);
    void connection.revokeToken({ apiBase: entry.apiBase, connectionToken: entry.token });
  }

  async function livePending(now = Date.now()) {
    const entry = await readPending();
    if (!entry) return null;
    if (now - Number(entry.createdAt || 0) > PENDING_PAIR_TTL_MS) {
      await expirePending(entry);
      return null;
    }
    return entry;
  }

  async function openConfirmWindow() {
    if (!extensionApi.windows?.create) return 0;
    try {
      const created = await extensionApi.windows.create({
        url: extensionApi.runtime.getURL('pair-confirm.html'),
        type: 'popup',
        width: 420,
        height: 340,
        focused: true,
      });
      return Number(created?.id) || 0;
    } catch {
      return 0;
    }
  }

  async function storedAccountId() {
    const stored = (await extensionApi.storage.local.get(ACCOUNT_ID_KEY))?.[ACCOUNT_ID_KEY];
    return typeof stored === 'string' ? stored : '';
  }

  // Which account this browser is on now: '' when unpaired, null when unknown.
  async function currentAccountId(current, nextToken) {
    if (!current.connectionToken) return '';
    const stored = await storedAccountId();
    if (stored) return stored;
    if (current.connectionToken === nextToken) return null;
    try {
      const previous = await testConnectionSettings(current);
      return previous?.profileId ? `${current.apiBase}|${previous.profileId}` : null;
    } catch (error) {
      // Only a revoked token (401) proves nothing is left to protect; a
      // network error or outage says nothing about which account owns it.
      if (Number(error?.status || 0) !== 401) {
        throw new Error(
          'Could not confirm which account this browser is connected to. Try again, or Disconnect in the extension first.',
        );
      }
      return '';
    }
  }

  async function completePairing({ apiBase, appBase, token, verified, previous }) {
    const saved = await saveSettings({ apiBase, appBase, connectionToken: token }, { verified });
    if (previous?.connectionToken && previous.connectionToken !== token) {
      void connection.revokeToken(previous);
    }
    const aiApplyRunner = getAiApplyRunner();
    const generation = aiApplyRunner.toggleGeneration?.() ?? 0;
    void (async () => {
      const refreshed = await aiApplyRunner.getState({ refresh: true });
      // A user who turned AI Apply off or on meanwhile has the last word.
      if ((aiApplyRunner.toggleGeneration?.() ?? 0) !== generation) return;
      // Reached only by a user-activated pair: the web's "Pair Chrome, then run now".
      if (!refreshed?.enabled && refreshed?.permission && refreshed?.status?.enabled) {
        await aiApplyRunner.setEnabled(true);
      }
    })().catch(() => {});
    const [aiApply, boot] = await Promise.all([
      aiApplyRunner.getState(),
      readBootstrapCache().catch(() => null),
    ]);
    return {
      paired: true,
      connected: Boolean(saved?.connected),
      apiVersion: verified?.apiVersion || '',
      settings: saved,
      ...(await bridgeConnectionFields()),
      ...bridgeAiApplyFields(aiApply, boot),
    };
  }

  async function handleBridgePair(message, sender) {
    if (message.userActivation !== true) return { ok: false, error: PAIRING_USER_ACTIVATION_REQUIRED };
    const originUrl = sender?.url || sender?.tab?.url || '';
    let defaultOrigin = defaultWorkspaceOrigin;
    try {
      defaultOrigin = new URL(originUrl).origin;
    } catch {
      // Keep default.
    }
    const apiBase = cleanBase(message.apiBase || defaultOrigin, defaultOrigin);
    if (!isTrustedPairingApi(apiBase, defaultOrigin)) {
      throw new Error(
        configuredWorkspaceOrigin
          ? 'Pairing is only allowed with the configured workspace server.'
          : 'Pairing is only allowed with LinearBits or this page’s own server.',
      );
    }
    const appBase = cleanBase(message.appBase || `${defaultOrigin}/jobs`, `${defaultOrigin}/jobs`);
    if (!isTrustedPairingApi(new URL(appBase).origin, defaultOrigin)) {
      throw new Error(
        configuredWorkspaceOrigin
          ? 'The Jobs app must use the configured workspace origin.'
          : 'The Jobs app must use LinearBits or this page’s own server.',
      );
    }
    const viaCode = typeof message.pairingCode === 'string' && message.pairingCode.trim() !== '';
    const legacyToken =
      typeof message.connectionToken === 'string'
        ? message.connectionToken.trim()
        : typeof message.token === 'string'
          ? message.token.trim()
          : '';
    if (!viaCode && !legacyToken) throw new Error('Connection token is missing from pairing request.');
    // A page can never switch the server: that takes Disconnect in the extension first.
    const current = await getSettings();
    if (current.connectionToken && current.apiBase !== apiBase) {
      throw new Error(
        'Companion is already connected to another workspace. Disconnect in the extension first before pairing with a different server.',
      );
    }
    const token = viaCode
      ? await connection.redeemPairingCode({
          apiBase,
          code: message.pairingCode,
          name: boundedText(message.deviceName || message.name, 80),
        })
      : legacyToken;
    try {
      return await pairWithToken({ apiBase, appBase, token, viaCode, current, tabId: sender?.tab?.id });
    } catch (error) {
      // A token the extension redeemed is ours alone: never leave it live.
      if (viaCode) {
        const pending = await readPending().catch(() => null);
        if (pending?.token === token) await writePending(null).catch(() => {});
        void connection.revokeToken({ apiBase, connectionToken: token });
      }
      throw error;
    }
  }

  async function pairWithToken({ apiBase, appBase, token, viaCode, current, tabId }) {
    const verified = await verifyConnectionSettings({ apiBase, appBase, connectionToken: token });
    const nextAccountId = `${apiBase}|${verified.profileId}`;
    const existingAccountId = await currentAccountId(current, token);
    if (existingAccountId === nextAccountId || (existingAccountId === null && current.connectionToken === token)) {
      return { ok: true, ...(await completePairing({ apiBase, appBase, token, verified, previous: current })) };
    }
    // A token posted by an older web build may not switch accounts; a code
    // the extension redeemed itself may, once the user confirms.
    if (existingAccountId && !viaCode) {
      throw new Error(
        'Companion is already connected to a different account. Disconnect in the extension first before switching accounts.',
      );
    }
    const previousBoot = existingAccountId ? await readBootstrapCache().catch(() => null) : null;
    await discardPending(await readPending());
    const entry = {
      id: globalThis.crypto.randomUUID(),
      apiBase,
      appBase,
      token,
      viaCode,
      // Only the server's sign-in email: the account owner can type any
      // address or name into the profile vault.
      accountEmail: boundedText(verified.body?.accountEmail, 160),
      previousEmail: boundedText(previousBoot?.accountEmail, 160),
      switching: Boolean(existingAccountId),
      verified,
      createdAt: Date.now(),
      windowId: 0,
      tabId: Number(tabId) || 0,
    };
    await writePending(entry);
    extensionApi.alarms?.create?.(PAIRING_EXPIRY_ALARM, {
      when: entry.createdAt + PENDING_PAIR_TTL_MS + 1000,
    });
    const windowId = await openConfirmWindow();
    if (windowId) await writePending({ ...entry, windowId });
    return {
      ok: true,
      paired: false,
      pendingConfirmation: true,
      confirmationWindowOpen: Boolean(windowId),
      connected: Boolean(current.connectionToken),
      ...(await bridgeConnectionFields()),
    };
  }

  async function getPendingPairing() {
    const entry = await livePending();
    if (!entry) return { pending: null };
    return {
      pending: {
        id: entry.id,
        accountEmail: entry.accountEmail,
        previousEmail: entry.previousEmail,
        switching: entry.switching,
        confirmationWindowOpen: Boolean(entry.windowId),
        expiresAt: new Date(Number(entry.createdAt) + PENDING_PAIR_TTL_MS).toISOString(),
      },
    };
  }

  async function confirmPairing(id, accept, sender) {
    const entry = await livePending();
    if (!entry || !id || entry.id !== id) {
      throw new Error('This pairing request expired. Start pairing again from Linear Jobs.');
    }
    if (!accept) {
      await discardPending(entry);
      announceSettled(entry);
      return { ok: true, paired: false, canceled: true };
    }
    confirming = true;
    try {
      await writePending(null);
      // The confirmation window closes itself after its own button; the popup's button leaves it behind.
      if (entry.windowId && sender?.url !== extensionApi.runtime.getURL('pair-confirm.html')) {
        void closeConfirmWindow(entry);
      }
      const current = await getSettings();
      const result = await completePairing({
        apiBase: entry.apiBase,
        appBase: entry.appBase,
        token: entry.token,
        verified: entry.verified || null,
        previous: current,
      });
      return { ok: true, ...result, pairingPending: false };
    } catch (error) {
      void connection.revokeToken({ apiBase: entry.apiBase, connectionToken: entry.token });
      throw error;
    } finally {
      confirming = false;
      announceSettled(entry);
    }
  }

  async function handleWindowRemoved(windowId) {
    const entry = await readPending();
    if (!entry?.windowId || entry.windowId !== windowId) return;
    await discardPending({ ...entry, windowId: 0 });
    announceSettled(entry);
  }

  async function handleExpiryAlarm() {
    await livePending();
  }

  return {
    bridgeConnectionFields,
    handleBridgePair,
    getPendingPairing,
    confirmPairing,
    handleWindowRemoved,
    handleExpiryAlarm,
  };
}
