// Public control surface for AI Apply: runner toggle, status snapshots,
// tab/notification listeners, HUD state, and manual takeover.
import { aiApplyPageAction } from './ai-apply-page.js';
import {
  AI_APPLY_ALARM_NAME,
  AI_APPLY_NOTIF_PREFIX,
  AI_APPLY_SCOPE_MESSAGE,
  AI_APPLY_UPDATE_MESSAGE,
  aiApplyHttpsUrl,
  aiApplyIsLoopbackUrl,
  aiApplyIsRecognizedAtsHost,
  aiApplyIsRecord,
  aiApplyIsScopeError,
  aiApplyIsUpgradeError,
  aiApplySameRegistrableDomain,
  aiApplyScopeAllows,
  aiApplyText,
} from './ai-apply-helpers.js';
import {
  aiApplyHandOffText,
  aiApplyProofPermission,
  aiApplyVersionAtLeast,
} from './ai-apply-controls.js';

const AI_APPLY_UNRELATED_CHILD_URL_RE =
  /(?:^|\/\/|\.)(?:accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|facebook\.com|linkedin\.com\/oauth|github\.com\/login)|\/(?:help|support|privacy|terms|cookie|legal|faq|contact-us)(?:\/|$)/i;

export function createAiApplySurface({
  api,
  now,
  surface,
  clientHeaders,
  transport,
  readState,
  writeState,
  runnerId,
  hasPermission,
  getSettings,
  getGrantedScopes,
  getCurrent,
  getTickPromise,
  checkedHttpsUrl,
  tick,
  clearAlarm,
  bumpToggleGeneration,
  getToggleGeneration,
  executePageScript,
}) {
  const {
    fetchStatus,
    publicActive,
    persistActive,
    buildHud,
    notifyTabHud,
    focusTabTarget,
    notifyNeedsUser,
    clearNeedsUser,
  } = transport;

  // A 426 pause ends once this build meets the server's minimum (or, when the
  // server named none, once the extension has updated), and the runner goes
  // back to the on/off state it had when the server stopped it.
  async function releaseUpdatePause({ updated = false } = {}) {
    const state = await readState();
    if (state.pauseReason !== 'update') return false;
    const version =
      clientHeaders['X-Companion-Version'] || api.runtime?.getManifest?.()?.version || '';
    const required = aiApplyText(state.requiredVersion, 32);
    if (!(required ? aiApplyVersionAtLeast(version, required) : updated)) return false;
    const enabled = state.resumeAfterUpdate === true;
    await writeState({
      pauseReason: '',
      requiredVersion: '',
      resumeAfterUpdate: false,
      ...(enabled ? { enabled: true } : {}),
    });
    if (enabled) api.alarms?.create?.(AI_APPLY_ALARM_NAME, { periodInMinutes: 1 });
    return true;
  }

  async function getState({ refresh = false } = {}) {
    await releaseUpdatePause().catch(() => false);
    let [state, settings, permission] = await Promise.all([
      readState(),
      getSettings(),
      hasPermission(),
    ]);
    let status = aiApplyIsRecord(state.lastStatus) ? state.lastStatus : null;
    let error = '';
    let needsReconnect = false;
    if (refresh && settings?.connectionToken) {
      try {
        status = await fetchStatus();
      } catch (failure) {
        error = aiApplyText(failure?.message, 160);
        needsReconnect = Number(failure?.status) === 401;
      }
      state = await readState();
    }
    const latestSettings = await getSettings();
    if (
      latestSettings?.apiBase !== settings?.apiBase ||
      latestSettings?.connectionToken !== settings?.connectionToken
    ) {
      return getState();
    }
    const pausedUntil = Number(state.pausedUntil) > now() ? Number(state.pausedUntil) : 0;
    // The bootstrap's scopes decide when known; otherwise the last 403 from the runner API does.
    const scopeAllowed = settings?.connectionToken
      ? aiApplyScopeAllows(await getGrantedScopes().catch(() => null))
      : null;
    const scopeBlocked =
      scopeAllowed === false ||
      (scopeAllowed === null && state.pauseReason === 'scope' && state.enabled !== true);
    const updateRequired = state.pauseReason === 'update' && state.enabled !== true;
    const pauseReason = scopeBlocked
      ? 'scope'
      : updateRequired
        ? 'update'
        : pausedUntil
          ? aiApplyText(state.pauseReason, 20)
          : '';
    const current = getCurrent();
    return {
      enabled: state.enabled === true,
      permission,
      proofScreenshots: state.proofScreenshots === true,
      proofPermission: await aiApplyProofPermission(api),
      connected: Boolean(settings?.connectionToken),
      status,
      active: current ? publicActive(current) : null,
      last: aiApplyIsRecord(state.last) ? state.last : null,
      recentEvents: Array.isArray(state.recentEvents) ? state.recentEvents : [],
      pausedUntil,
      pauseReason,
      pauseHold: pausedUntil ? aiApplyText(state.pauseHold, 40) : '',
      ...(updateRequired && state.requiredVersion
        ? { requiredVersion: aiApplyText(state.requiredVersion, 32) }
        : {}),
      ...(pauseReason === 'update' || pauseReason === 'scope'
        ? { pauseMessage: aiApplyHandOffText(pauseReason, { surface }) }
        : {}),
      appUrl: `${settings?.appBase || 'https://linearbits.com/jobs'}/apply/ai`,
      ...(error ? { error } : {}),
      ...(needsReconnect ? { needsReconnect } : {}),
    };
  }

  /**
   * Starts a pass now. Only a call backed by the user's click (mayEnable) may
   * turn an off runner on; any other call returns null and changes nothing.
   */
  async function runNow({ mayEnable = true } = {}) {
    const state = await readState();
    if (!state.enabled) {
      if (!mayEnable) return null;
      await setEnabled(true);
    } else if (Number(state.pausedUntil) > 0) {
      await writeState({ pausedUntil: 0 });
    }
    tick().catch(() => {});
    const started = await getState({ refresh: true });
    if (started.needsReconnect) throw new Error(aiApplyHandOffText('reconnect', { surface }));
    return started;
  }

  /** The opt-in proof screenshots switch; on needs Chrome's <all_urls> grant first. */
  async function setProofScreenshots(enabled) {
    if (enabled && !(await aiApplyProofPermission(api))) {
      throw new Error('Allow access to all sites so Chrome lets AI Apply capture its own tab.');
    }
    await writeState({ proofScreenshots: enabled === true });
    return getState();
  }

  async function setEnabled(enabled, { runImmediately = true, drainMs = 0 } = {}) {
    const generation = bumpToggleGeneration();
    if (enabled) {
      if (!(await hasPermission())) {
        throw new Error('Allow access to HTTPS sites so AI Apply can open employer apply pages.');
      }
      const settings = await getSettings();
      if (!settings?.connectionToken)
        throw new Error('Connect the extension with a token from Linear Jobs first.');
      if (aiApplyScopeAllows(await getGrantedScopes().catch(() => null)) === false) {
        throw new Error(AI_APPLY_SCOPE_MESSAGE);
      }
      let status = null;
      try {
        status = await fetchStatus();
      } catch (error) {
        if (aiApplyIsScopeError(error)) throw new Error(AI_APPLY_SCOPE_MESSAGE);
        if (aiApplyIsUpgradeError(error)) throw new Error(AI_APPLY_UPDATE_MESSAGE);
        if (Number(error?.status) === 401) {
          throw new Error(aiApplyHandOffText('reconnect', { surface }));
        }
      }
      if (status?.entitled === false) {
        await writeState({ enabled: false, pauseReason: 'pro' });
        throw new Error('AI Apply is a Pro feature. Upgrade to Pro in LinearBits to turn it on.');
      }
      await runnerId();
      if (generation !== getToggleGeneration()) return getState();
      await writeState({
        enabled: true,
        resumeAfterUpdate: false,
        pausedUntil: 0,
        pauseReason: '',
        pauseHold: '',
        requiredVersion: '',
      });
      api.alarms?.create?.(AI_APPLY_ALARM_NAME, { periodInMinutes: 1 });
      if (runImmediately) tick().catch(() => {});
    } else {
      await writeState({ enabled: false, resumeAfterUpdate: false });
      // A run being stopped, or an unsent finish, keeps the alarm while AI Apply is
      // off: until its finish reaches the server it holds the run, and with it
      // Disconnect and account changes. The next tick clears the alarm.
      const current = getCurrent();
      const state = await readState();
      if (state.pendingFinish || state.active || current) {
        api.alarms?.create?.(AI_APPLY_ALARM_NAME, { periodInMinutes: 1 });
        if (runImmediately && !current) tick().catch(() => {});
      } else {
        await clearAlarm();
      }
      if (current) current.stopRequested = true;
      const activeTick = getTickPromise();
      if (drainMs > 0 && activeTick) {
        await Promise.race([
          activeTick.catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, drainMs)),
        ]);
      }
    }
    return getState();
  }

  async function resume({ updated = false } = {}) {
    await releaseUpdatePause({ updated }).catch(() => false);
    const state = await readState();
    if (state.enabled === true || state.pendingFinish || state.active) {
      api.alarms?.create?.(AI_APPLY_ALARM_NAME, { periodInMinutes: 1 });
      void tick().catch(() => {});
    }
  }

  function handleTabRemoved(tabId) {
    const current = getCurrent();
    if (current && current.tabId === tabId && !current.closingSelf && !current.finished) {
      current.closedByUser = true;
    }
    if (tabId) {
      void clearNeedsUser({ tabId });
    }
  }

  function handleTabCreated(tab) {
    const current = getCurrent();
    // Only follow a child tab when the runner is expecting a navigation transition,
    // and never destroy the active application tab for unrelated/blank/OAuth/help popups.
    if (!current || current.finished || !tab?.id || tab.openerTabId !== current.tabId) return;
    if (!current.expectingNavigation) return;
    const rawUrl = String(tab.pendingUrl || tab.url || '').trim();
    if (rawUrl && (rawUrl === 'about:blank' || AI_APPLY_UNRELATED_CHILD_URL_RE.test(rawUrl)))
      return;
    if (rawUrl) {
      const parsed = checkedHttpsUrl(rawUrl, current);
      if (!parsed) return;
      const expected =
        current.allowedOrigins.has(parsed.origin) ||
        aiApplySameRegistrableDomain(parsed.hostname, current.allowedOrigins) ||
        aiApplyIsRecognizedAtsHost(parsed.hostname);
      if (!expected) return;
      current.allowedOrigins.add(parsed.origin);
    } else if (current.inApplication) {
      return;
    }
    const previous = current.tabId;
    current.tabId = tab.id;
    if (tab.windowId) current.windowId = tab.windowId;
    // Recovery after a worker restart closes the persisted tab: make it this one.
    void persistActive(current);
    // After Submit the previous tab may show the submission: leave it for the user.
    if (!current.submitClicked) api.tabs.remove(previous).catch?.(() => {});
  }

  async function focusRunTab(runId) {
    const cleanId = String(runId || '').trim();
    if (!cleanId) return false;
    const current = getCurrent();
    if (current && current.runId === cleanId && current.tabId) {
      if (await focusTabTarget({ tabId: current.tabId, windowId: current.windowId || 0 })) {
        return true;
      }
    }
    const state = await readState();
    const target = aiApplyIsRecord(state.needsUser)
      ? state.needsUser[`${AI_APPLY_NOTIF_PREFIX}${cleanId}`]
      : null;
    return focusTabTarget(target);
  }

  async function handleNotificationClicked(id) {
    if (!String(id || '').startsWith(AI_APPLY_NOTIF_PREFIX)) return false;
    const state = await readState();
    const target = aiApplyIsRecord(state.needsUser) ? state.needsUser[id] : null;
    await focusTabTarget(target);
    try {
      await api.notifications?.clear?.(id);
    } catch {
      // Ignore.
    }
    return true;
  }

  async function snapshotRun(runId) {
    const cleanId = String(runId || '').trim();
    if (!cleanId || !api.scripting?.executeScript) return null;
    // A tab id outlives its run (the user browses on, a restart reuses it): read only the run's sites.
    const current = getCurrent();
    let target = current?.runId === cleanId && current.tabId ? current : null;
    if (!target) {
      const state = await readState();
      target = aiApplyIsRecord(state.needsUser)
        ? state.needsUser[`${AI_APPLY_NOTIF_PREFIX}${cleanId}`]
        : null;
    }
    const tabId = target?.tabId || 0;
    if (!tabId) return null;
    try {
      const [tab, settings] = await Promise.all([api.tabs.get(tabId), getSettings()]);
      const url = aiApplyHttpsUrl(tab?.url, {
        allowLoopback: aiApplyIsLoopbackUrl(settings?.apiBase),
      });
      const allowedOrigins = [
        ...new Set(Array.isArray(target.allowedOrigins) ? target.allowedOrigins : []),
      ];
      if (!url || !allowedOrigins.includes(url.origin)) return null;
      const results = await executePageScript({
        target: { tabId },
        func: aiApplyPageAction,
        args: [
          'snapshot',
          {
            settleIdleMs: 150,
            settleMaxMs: 500,
            expectedUrl: url.href,
            allowedOrigins,
          },
        ],
      });
      const snap = results?.[0]?.result;
      if (!aiApplyIsRecord(snap) || snap.reason === 'origin') return null;
      return snap;
    } catch {
      return null;
    }
  }

  async function hudForTab(tabId) {
    if (!tabId) return null;
    const current = getCurrent();
    if (current && current.tabId === tabId && !current.finished) {
      return buildHud(current, 'running');
    }
    const state = await readState();
    const hudEntries = aiApplyIsRecord(state.needsUserHud) ? Object.values(state.needsUserHud) : [];
    const hudMatch = [...hudEntries].reverse().find((entry) => entry && entry.tabId === tabId);
    const needs = aiApplyIsRecord(state.needsUser) ? Object.entries(state.needsUser) : [];
    const tabMatch = [...needs].reverse().find(([, entry]) => entry && entry.tabId === tabId);
    if (!hudMatch && !tabMatch) return null;
    const runId =
      aiApplyText(hudMatch?.runId, 64) ||
      (tabMatch ? aiApplyText(tabMatch[0].slice(AI_APPLY_NOTIF_PREFIX.length), 64) : '');
    return {
      state: 'needs_user',
      runId,
      title: aiApplyText(hudMatch?.title, 120) || 'Application',
      company: aiApplyText(hudMatch?.company, 120) || 'Employer',
      step: aiApplyText(hudMatch?.step, 140) || 'Needs your review to continue',
      stepKind: aiApplyText(hudMatch?.stepKind, 32) || 'review',
      stageIndex: Math.max(1, Math.min(5, Number(hudMatch?.stageIndex) || 4)),
      stageLabel: aiApplyText(hudMatch?.stageLabel, 40) || 'Review',
      totalStages: 5,
      filledCount: Number(hudMatch?.filledCount) || 0,
      reason: aiApplyText(hudMatch?.reason, 60) || 'needs_user',
    };
  }

  async function takeOverTab(tabId) {
    const current = getCurrent();
    if (!tabId || !current || current.tabId !== tabId || current.finished) {
      return { takenOver: false, hud: await hudForTab(tabId) };
    }
    current.takenOverByUser = true;
    current.stopRequested = true;
    current.stepText = 'You took over — review and submit when ready';
    const hud = buildHud(current, 'needs_user', 'taken-over');
    notifyTabHud(tabId, hud);
    if (!current.submitClicked) {
      await notifyNeedsUser(
        current,
        'You took over this application in Chrome — review and submit when ready.',
        'taken-over',
      );
    }
    return { takenOver: true, hud };
  }

  async function focusNeedsUser() {
    const [state, settings] = await Promise.all([readState(), getSettings()]);
    const appUrl = `${settings?.appBase || 'https://linearbits.com/jobs'}/apply/ai`;
    const entries = aiApplyIsRecord(state.needsUser)
      ? Object.entries(state.needsUser).reverse()
      : [];
    for (const [id, target] of entries) {
      if (await focusTabTarget(target)) {
        return {
          focused: true,
          runId: aiApplyText(target?.runId || id.slice(AI_APPLY_NOTIF_PREFIX.length), 64),
          appUrl,
        };
      }
    }
    return { focused: false, appUrl };
  }

  return {
    runNow,
    getState,
    setEnabled,
    setProofScreenshots,
    resume,
    focusRunTab,
    focusNeedsUser,
    hudForTab,
    takeOverTab,
    snapshotRun,
    handleTabRemoved,
    handleTabCreated,
    handleNotificationClicked,
  };
}
