// Settings persistence, sealed token migration, account-switch archiving,
// and local data erasure for the Job Companion service worker.
import { isRecord } from './background-helpers.js';
import { isSealedToken } from './background-token-vault.js';
import { ADOPTED_KEYS, DEVICE_SITE_KEYS } from './background-constants.js';
import { SITES_ALARM } from './background-sites.js';
import { NUDGES_KEY, NUDGE_ALARM, SPRINT_ALARM, SPRINT_KEY } from './background-toolkit.js';

function captureModeOf(value) {
  return value === 'automatic' || value === 'ask' ? value : 'manual';
}

export function createSettingsManager(deps) {
  const {
    extensionApi,
    tokenVault,
    telemetry,
    DEFAULT_SETTINGS,
    SETTINGS_KEY,
    OUTBOX_KEY,
    DEAD_LETTER_KEY,
    STATUS_KEY,
    PENDING_KEY,
    BOOTSTRAP_CACHE_KEY,
    SNAPSHOTS_KEY,
    ACCOUNT_ID_KEY,
    ACCOUNT_DATA_KEY,
    ACCOUNT_SCOPED_KEYS,
    ARCHIVE_SCOPED_KEYS,
    MAX_ARCHIVED_ACCOUNTS,
    REMINDERS_KEY,
    REMINDER_ALARM_PREFIX,
    WEEKLY_GOAL_KEY,
    AI_APPLY_STATE_KEY,
    CONNECTION_HEALTH_KEY,
    ROTATION_STATE_KEY,
    cleanBase,
    getAiApplyRunner,
    getConnectionLifecycle,
    withOutboxLock,
    connectionIsCurrent,
    testConnectionSettings,
    verifyConnectionSettings,
    normalizeBootstrap,
    cacheBootstrapSummary,
    clearVaultSessionCache,
    resumeAuthenticationOperations,
    flushOutbox,
  } = deps;

  let cachedAppBase = DEFAULT_SETTINGS.appBase;
  let cachedAppBaseLoaded = false;

  function getCachedAppBase() {
    return cachedAppBaseLoaded ? cachedAppBase : '';
  }

  function updateCachedAppBase(rawAppBase) {
    cachedAppBase = cleanBase(rawAppBase, DEFAULT_SETTINGS.appBase);
    cachedAppBaseLoaded = true;
  }

  async function getSettings() {
    const stored = await extensionApi.storage.local.get(SETTINGS_KEY);
    const value = stored[SETTINGS_KEY] || {};
    let connectionToken = '';
    let tokenUnreadable = false;
    let tokenUnavailable = false;
    // A plaintext token (an older build wrote it, or it awaits migration) is the newer one.
    if (typeof value.connectionToken === 'string' && value.connectionToken) {
      connectionToken = value.connectionToken;
    } else if (isSealedToken(value.tokenCipher)) {
      try {
        connectionToken = (await tokenVault.open(value.tokenCipher)) || '';
      } catch {
        tokenUnavailable = true;
      }
      tokenUnreadable = !connectionToken;
    }
    const resolved = {
      apiBase: cleanBase(value.apiBase, DEFAULT_SETTINGS.apiBase),
      appBase: cleanBase(value.appBase, DEFAULT_SETTINGS.appBase),
      connectionToken,
      refreshTrackedJobs: value.refreshTrackedJobs === true,
      shareListings: value.shareListings === true,
      captureMode: captureModeOf(value.captureMode),
      ...(tokenUnreadable ? { tokenUnreadable: true } : {}),
      ...(tokenUnavailable ? { tokenUnavailable: true } : {}),
    };
    cachedAppBase = resolved.appBase;
    cachedAppBaseLoaded = true;
    return resolved;
  }

  // What chrome.storage.local keeps: the token only as ciphertext.
  async function sealedSettings(next) {
    const {
      connectionToken,
      tokenUnreadable: _unreadable,
      tokenUnavailable: _unavailable,
      ...rest
    } = next;
    if (!connectionToken) return { ...rest, connectionToken: '' };
    if (!tokenVault.available) return { ...rest, connectionToken };
    return { ...rest, tokenCipher: await tokenVault.seal(connectionToken) };
  }

  async function migratePlaintextToken() {
    if (!tokenVault.available) return;
    const initial = (await extensionApi.storage.local.get(SETTINGS_KEY))?.[SETTINGS_KEY];
    if (!isRecord(initial) || !initial.connectionToken) return;
    await withOutboxLock(async () => {
      const latest = (await extensionApi.storage.local.get(SETTINGS_KEY))?.[SETTINGS_KEY];
      if (!isRecord(latest) || !latest.connectionToken) return;
      const { connectionToken, ...rest } = latest;
      const tokenCipher = await tokenVault.seal(String(connectionToken));
      await extensionApi.storage.local.set({ [SETTINGS_KEY]: { ...rest, tokenCipher } });
    });
  }

  async function publicSettings() {
    const settings = await getSettings();
    const health = await getConnectionLifecycle().health(settings);
    return {
      apiBase: settings.apiBase,
      appBase: settings.appBase,
      connected: Boolean(settings.connectionToken),
      refreshTrackedJobs: settings.refreshTrackedJobs,
      shareListings: settings.shareListings,
      captureMode: settings.captureMode,
      needsReconnect: health.needsReconnect,
      ...(health.reason ? { reconnectReason: health.reason } : {}),
    };
  }

  function aiApplyRunBusy(runnerState) {
    return Boolean(
      runnerState?.active || runnerState?.pendingFinish || getAiApplyRunner().isBusy(),
    );
  }

  function aiApplyBlocksAccountChange(runnerState) {
    return Boolean(
      runnerState?.enabled ||
      runnerState?.active ||
      runnerState?.pendingFinish ||
      getAiApplyRunner().isBusy(),
    );
  }

  function stripArchivedBootstrap(archives) {
    return Object.fromEntries(
      Object.entries(archives).map(([key, archive]) => {
        if (!isRecord(archive) || !(BOOTSTRAP_CACHE_KEY in archive)) return [key, archive];
        const { [BOOTSTRAP_CACHE_KEY]: _dropped, ...rest } = archive;
        return [key, rest];
      }),
    );
  }

  // Older versions archived each account's bootstrap (profile and saved answers).
  function archivesWithoutBootstrap(archives) {
    if (!isRecord(archives)) return {};
    const holdsBootstrap = Object.values(archives).some(
      (archive) => isRecord(archive) && BOOTSTRAP_CACHE_KEY in archive,
    );
    return holdsBootstrap ? { [ACCOUNT_DATA_KEY]: stripArchivedBootstrap(archives) } : {};
  }

  function hasLegacyVaultCopies(stored) {
    const boot = stored?.[BOOTSTRAP_CACHE_KEY];
    return (
      (isRecord(boot) && 'answers' in boot) ||
      Object.keys(archivesWithoutBootstrap(stored?.[ACCOUNT_DATA_KEY])).length > 0
    );
  }

  // Saved answers now live only in session storage; drop disk copies older versions wrote.
  // Without a connection no profile copy may stay on disk at all.
  async function scrubLegacyVaultCopies() {
    const keys = [BOOTSTRAP_CACHE_KEY, ACCOUNT_DATA_KEY];
    const [initial, settings] = await Promise.all([
      extensionApi.storage.local.get(keys),
      getSettings(),
    ]);
    const orphaned = !settings.connectionToken && initial[BOOTSTRAP_CACHE_KEY] != null;
    if (!orphaned && !hasLegacyVaultCopies(initial)) return;
    await withOutboxLock(async () => {
      const stored = await extensionApi.storage.local.get(keys);
      const boot = stored[BOOTSTRAP_CACHE_KEY];
      const patch = archivesWithoutBootstrap(stored[ACCOUNT_DATA_KEY]);
      const disconnected = !(await getSettings()).connectionToken;
      if (!disconnected && isRecord(boot) && 'answers' in boot) {
        const { answers: _dropped, ...rest } = boot;
        patch[BOOTSTRAP_CACHE_KEY] = rest;
      }
      if (Object.keys(patch).length) await extensionApi.storage.local.set(patch);
      if (disconnected && boot != null) {
        if (extensionApi.storage.local.remove)
          await extensionApi.storage.local.remove(BOOTSTRAP_CACHE_KEY);
        else await extensionApi.storage.local.set({ [BOOTSTRAP_CACHE_KEY]: null });
      }
    });
  }

  function countQueuedUpdates(stored) {
    const count = (scope) =>
      (Array.isArray(scope?.[OUTBOX_KEY]) ? scope[OUTBOX_KEY].length : 0) +
      (Array.isArray(scope?.[DEAD_LETTER_KEY]) ? scope[DEAD_LETTER_KEY].length : 0);
    const archives = isRecord(stored[ACCOUNT_DATA_KEY])
      ? Object.values(stored[ACCOUNT_DATA_KEY])
      : [];
    return {
      queued: count(stored) + archives.reduce((sum, archive) => sum + count(archive), 0),
      archivedAccounts: archives.length,
    };
  }

  async function localDataSummary() {
    const stored = await extensionApi.storage.local.get([
      OUTBOX_KEY,
      DEAD_LETTER_KEY,
      ACCOUNT_DATA_KEY,
      AI_APPLY_STATE_KEY,
    ]);
    return {
      ...countQueuedUpdates(stored),
      aiApplyBusy: aiApplyBlocksAccountChange(stored[AI_APPLY_STATE_KEY]),
    };
  }

  // "Disconnect and erase local data": every account-scoped key, every archive,
  // and the session copy of saved answers. The API and app URLs stay.
  async function eraseLocalData() {
    let erasedConnection = null;
    const erased = await withOutboxLock(async () => {
      const stored = await extensionApi.storage.local.get([
        SETTINGS_KEY,
        ACCOUNT_DATA_KEY,
        ...ACCOUNT_SCOPED_KEYS,
      ]);
      if (aiApplyBlocksAccountChange(stored[AI_APPLY_STATE_KEY])) {
        throw new Error('Pause AI Apply and let its current run finish before erasing local data.');
      }
      const counts = countQueuedUpdates(stored);
      await telemetry.clear();
      for (const key of Object.keys(stored[REMINDERS_KEY] || {})) {
        await extensionApi.alarms?.clear?.(`${REMINDER_ALARM_PREFIX}${key}`);
      }
      await extensionApi.alarms?.clear?.(SITES_ALARM);
      await extensionApi.alarms?.clear?.(SPRINT_ALARM);
      await extensionApi.alarms?.clear?.(NUDGE_ALARM);
      const current = await getSettings();
      await extensionApi.storage.local.remove([
        ...ACCOUNT_SCOPED_KEYS,
        ...DEVICE_SITE_KEYS,
        ACCOUNT_DATA_KEY,
        ACCOUNT_ID_KEY,
        WEEKLY_GOAL_KEY,
        CONNECTION_HEALTH_KEY,
        ROTATION_STATE_KEY,
      ]);
      await extensionApi.storage.local.set({
        [SETTINGS_KEY]: {
          apiBase: current.apiBase,
          appBase: current.appBase,
          connectionToken: '',
          refreshTrackedJobs: false,
          shareListings: false,
          captureMode: 'manual',
        },
      });
      erasedConnection = current;
      return counts;
    });
    await clearVaultSessionCache();
    if (erasedConnection?.connectionToken) {
      await getConnectionLifecycle().revokeToken(erasedConnection);
    }
    return { ...erased, settings: await publicSettings() };
  }

  async function saveSettings(input, { verified = null } = {}) {
    const current = await getSettings();
    const nextApiBase = cleanBase(input?.apiBase, current.apiBase);
    const nextAppBase = cleanBase(input?.appBase, current.appBase);
    const apiBaseChanged = nextApiBase !== current.apiBase;
    const providedToken =
      typeof input?.connectionToken === 'string' && input.connectionToken.trim()
        ? input.connectionToken.trim()
        : '';
    // Never inherit a Bearer token across apiBase origins — that is the token-exfiltration path.
    let nextToken = apiBaseChanged ? providedToken : providedToken || current.connectionToken;
    if (input?.clearToken) nextToken = '';

    let accountId = '';
    let verifiedBody = null;
    if (nextToken && (apiBaseChanged || providedToken || !current.connectionToken)) {
      const reused =
        verified?.apiBase === nextApiBase && verified?.connectionToken === nextToken
          ? verified
          : null;
      const confirmed =
        reused ||
        (await verifyConnectionSettings({
          apiBase: nextApiBase,
          appBase: nextAppBase,
          connectionToken: nextToken,
        }));
      accountId = `${nextApiBase}|${confirmed.profileId}`;
      verifiedBody = confirmed.body;
    }
    let verifiedPreviousId = '';
    const storedIdentity = accountId
      ? (await extensionApi.storage.local.get(ACCOUNT_ID_KEY))[ACCOUNT_ID_KEY]
      : '';
    if (
      accountId &&
      !storedIdentity &&
      current.connectionToken &&
      (current.apiBase !== nextApiBase || current.connectionToken !== nextToken)
    ) {
      try {
        const previous = await testConnectionSettings(current);
        verifiedPreviousId = `${current.apiBase}|${previous.profileId}`;
      } catch {
        // A revoked legacy token cannot establish ownership of its local queue.
      }
    }

    const previousIdentity = storedIdentity || verifiedPreviousId;
    const tokenReplaced = Boolean(current.connectionToken) && current.connectionToken !== nextToken;
    // A mode belongs to the account it was chosen for; an owner nobody can name is another one.
    const accountChanged =
      apiBaseChanged ||
      Boolean(accountId && (previousIdentity ? accountId !== previousIdentity : tokenReplaced));
    // These two were agreed to for one connection; a new one starts with both off.
    const sameConnection = nextToken === current.connectionToken && !apiBaseChanged;
    const optIn = (key) =>
      sameConnection && (typeof input?.[key] === 'boolean' ? input[key] : current[key]);
    const next = {
      apiBase: nextApiBase,
      appBase: nextAppBase,
      connectionToken: nextToken,
      refreshTrackedJobs: optIn('refreshTrackedJobs'),
      shareListings: optIn('shareListings'),
      captureMode: accountChanged
        ? 'manual'
        : captureModeOf(input?.captureMode ?? current.captureMode),
    };
    // An unreadable token stays sealed unless this save replaces or clears it:
    // a key that failed to load now may load on the next try.
    const keepSealed =
      current.tokenUnreadable && !providedToken && !input?.clearToken && !apiBaseChanged;
    await withOutboxLock(async () => {
      let nextRecord = await sealedSettings(next);
      if (keepSealed) {
        const raw = (await extensionApi.storage.local.get(SETTINGS_KEY))?.[SETTINGS_KEY];
        if (isSealedToken(raw?.tokenCipher)) {
          const { connectionToken: _empty, ...unsealed } = nextRecord;
          nextRecord = { ...unsealed, tokenCipher: raw.tokenCipher };
        }
      }
      const latest = await getSettings();
      if (
        latest.apiBase !== current.apiBase ||
        latest.connectionToken !== current.connectionToken
      ) {
        throw new Error('The connection changed while saving. Try again.');
      }
      if (!accountId) {
        if (current.connectionToken && !next.connectionToken) {
          const stored = await extensionApi.storage.local.get([
            AI_APPLY_STATE_KEY,
            ACCOUNT_DATA_KEY,
          ]);
          if (aiApplyBlocksAccountChange(stored[AI_APPLY_STATE_KEY])) {
            throw new Error('Pause AI Apply and let its current run finish before disconnecting.');
          }
          await telemetry.clear();
          await extensionApi.storage.local.set({
            [SETTINGS_KEY]: nextRecord,
            [BOOTSTRAP_CACHE_KEY]: null,
            ...archivesWithoutBootstrap(stored[ACCOUNT_DATA_KEY]),
          });
          return;
        }
        if (apiBaseChanged || input?.clearToken) await telemetry.clear();
        await extensionApi.storage.local.set({ [SETTINGS_KEY]: nextRecord });
        return;
      }

      const stored = await extensionApi.storage.local.get([
        ACCOUNT_ID_KEY,
        ACCOUNT_DATA_KEY,
        ...ACCOUNT_SCOPED_KEYS,
      ]);
      let previousId = String(stored[ACCOUNT_ID_KEY] || '');
      if (!previousId && current.connectionToken) {
        if (current.apiBase === nextApiBase && current.connectionToken === nextToken) {
          previousId = accountId;
        } else {
          previousId = verifiedPreviousId;
        }
      }
      // A token nobody can verify means an earlier owner, so only a browser that had none keeps it all.
      const adopted =
        previousId || current.connectionToken || current.tokenUnreadable ? [] : ADOPTED_KEYS;
      const hasLocalData = ACCOUNT_SCOPED_KEYS.some(
        (key) => stored[key] != null && !adopted.includes(key),
      );
      const switching = (previousId && previousId !== accountId) || (!previousId && hasLocalData);
      if (switching) {
        if (aiApplyBlocksAccountChange(stored[AI_APPLY_STATE_KEY])) {
          throw new Error(
            'Pause AI Apply and let its current run finish before changing accounts.',
          );
        }
        if (
          !previousId &&
          ((stored[OUTBOX_KEY] || []).length || (stored[DEAD_LETTER_KEY] || []).length)
        ) {
          throw new Error(
            'Pending updates belong to an unverified previous account. Reconnect it, or retry failed updates, export the queue, and clear pending updates before changing accounts.',
          );
        }
        const archives = isRecord(stored[ACCOUNT_DATA_KEY])
          ? stripArchivedBootstrap(stored[ACCOUNT_DATA_KEY])
          : {};
        const prevArchiveKey = previousId || 'legacy:unidentified';
        delete archives[prevArchiveKey];
        archives[prevArchiveKey] = Object.fromEntries(
          ARCHIVE_SCOPED_KEYS.map((key) => [key, stored[key] ?? null]),
        );
        const restored = isRecord(archives[accountId]) ? archives[accountId] : {};
        delete archives[accountId];
        const trimmedEntries = Object.entries(archives).slice(-MAX_ARCHIVED_ACCOUNTS);
        const boundedArchives = Object.fromEntries(trimmedEntries);
        const defaults = {
          [OUTBOX_KEY]: [],
          [DEAD_LETTER_KEY]: [],
          [STATUS_KEY]: {},
          [PENDING_KEY]: {},
          [BOOTSTRAP_CACHE_KEY]: null,
          [SNAPSHOTS_KEY]: [],
          linearJobNotesTags: {},
          linearJobCustomRules: [],
          linearJobReminders: {},
          linearJobRecentJobsV1: [],
          [AI_APPLY_STATE_KEY]: { enabled: false },
        };
        const scoped = Object.fromEntries(
          ACCOUNT_SCOPED_KEYS.map((key) => [
            key,
            restored[key] ??
              (adopted.includes(key) ? stored[key] : null) ??
              defaults[key] ??
              null,
          ]),
        );
        scoped[AI_APPLY_STATE_KEY] = { ...scoped[AI_APPLY_STATE_KEY], enabled: false };
        await telemetry.clear();
        try {
          await extensionApi.storage.local.set({
            ...scoped,
            [ACCOUNT_DATA_KEY]: boundedArchives,
            [ACCOUNT_ID_KEY]: accountId,
            [SETTINGS_KEY]: nextRecord,
          });
        } catch (storageError) {
          if (!/quota/i.test(String(storageError?.message || storageError))) throw storageError;
          await extensionApi.storage.local.set({
            ...scoped,
            [ACCOUNT_DATA_KEY]:
              prevArchiveKey in boundedArchives
                ? { [prevArchiveKey]: boundedArchives[prevArchiveKey] }
                : {},
            [ACCOUNT_ID_KEY]: accountId,
            [SETTINGS_KEY]: nextRecord,
          });
        }
        const previousReminders = stored.linearJobReminders || {};
        for (const key of Object.keys(previousReminders)) {
          await extensionApi.alarms?.clear?.(`${REMINDER_ALARM_PREFIX}${key}`);
        }
        for (const [key, reminder] of Object.entries(scoped.linearJobReminders || {})) {
          const when = Date.parse(reminder?.targetDate || '');
          if (when > Date.now() || reminder?.ring) {
            extensionApi.alarms?.create?.(`${REMINDER_ALARM_PREFIX}${key}`, {
              when: Math.max(when, Date.now() + 1000),
            });
          }
        }
        // The other timers follow the account too: ringing once sets the next time.
        if (scoped[NUDGES_KEY]?.length)
          extensionApi.alarms?.create?.(NUDGE_ALARM, { when: Date.now() + 1000 });
        else await extensionApi.alarms?.clear?.(NUDGE_ALARM);
        const sprintEnds = Number(scoped[SPRINT_KEY]?.endsAt) || 0;
        if (sprintEnds > Date.now())
          extensionApi.alarms?.create?.(SPRINT_ALARM, { when: sprintEnds });
        else await extensionApi.alarms?.clear?.(SPRINT_ALARM);
      } else {
        const tokenChanged = next.connectionToken !== current.connectionToken;
        if (tokenChanged && current.connectionToken && aiApplyRunBusy(stored[AI_APPLY_STATE_KEY])) {
          throw new Error('Let the current AI Apply run finish before re-pairing this browser.');
        }
        if (apiBaseChanged || (tokenChanged && !previousId)) await telemetry.clear();
        await extensionApi.storage.local.set({
          [SETTINGS_KEY]: nextRecord,
          [ACCOUNT_ID_KEY]: accountId,
          ...(tokenChanged ? { [BOOTSTRAP_CACHE_KEY]: null } : {}),
        });
      }
    });
    if (next.connectionToken !== current.connectionToken || apiBaseChanged) {
      await clearVaultSessionCache();
    }
    if (current.connectionToken && !next.connectionToken) {
      await getConnectionLifecycle().revokeToken(current);
    }
    if (verifiedBody && next.connectionToken) {
      await withOutboxLock(async () => {
        if (await connectionIsCurrent(next)) {
          await cacheBootstrapSummary(normalizeBootstrap(verifiedBody));
        }
      }).catch(() => {});
    }
    const settings = await publicSettings();
    const reconnectRequested = Boolean(providedToken && next.connectionToken);
    if (
      next.connectionToken &&
      (next.connectionToken !== current.connectionToken || reconnectRequested)
    ) {
      await resumeAuthenticationOperations();
    }
    if (settings.connected) flushOutbox(false).catch(() => {});
    return settings;
  }

  async function replaceConnectionToken(previous, token) {
    return withOutboxLock(async () => {
      const latest = await getSettings();
      if (
        latest.apiBase !== previous.apiBase ||
        latest.connectionToken !== previous.connectionToken
      ) {
        return false;
      }
      await extensionApi.storage.local.set({
        [SETTINGS_KEY]: await sealedSettings({ ...latest, connectionToken: token }),
      });
      return true;
    });
  }

  return {
    getCachedAppBase,
    updateCachedAppBase,
    getSettings,
    sealedSettings,
    migratePlaintextToken,
    publicSettings,
    aiApplyRunBusy,
    scrubLegacyVaultCopies,
    localDataSummary,
    eraseLocalData,
    saveSettings,
    replaceConnectionToken,
  };
}
