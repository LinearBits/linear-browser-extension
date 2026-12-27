// Service-worker lifecycle, alarm, tab, window, and notification listeners.
import { canonicalizeJobUrl } from './extract.js';
import { isRecord, openTabAnywhere } from './background-helpers.js';
import { PAIRING_EXPIRY_ALARM } from './background-pairing.js';
import { SITES_ALARM } from './background-sites.js';
import { NUDGE_ALARM, NUDGE_NOTICE, SPRINT_ALARM } from './background-toolkit.js';

const MAINTENANCE_ALARM = 'linear-job-maintenance';
const MAINTENANCE_MINUTES = 60;
const RETRY_MINUTES = 5;

export function registerBackgroundLifecycle(deps) {
  const {
    extensionApi,
    RETRY_ALARM,
    OUTBOX_KEY,
    ROTATION_ALARM,
    AI_APPLY_ALARM,
    TELEMETRY_ALARM,
    REMINDERS_KEY,
    REMINDER_ALARM_PREFIX,
    PENDING_KEY,
    cleanupStaleState,
    migratePlaintextToken,
    connectionLifecycle,
    flushOutbox,
    retryDeadLetters,
    setupContextMenus,
    registerSurfaceListeners,
    aiApplyRunner,
    telemetry,
    liveSync,
    pairing,
    capture,
    sites,
    toolkit,
    withPendingSubmissionLock,
    withStorageKeyLock,
  } = deps;

  let retryAlarmOn = null;

  // Retries need the worker every few minutes only while something waits to be sent.
  function keepRetryAlarm(waiting) {
    if (retryAlarmOn === waiting) return;
    retryAlarmOn = waiting;
    if (waiting) extensionApi.alarms?.create?.(RETRY_ALARM, { periodInMinutes: RETRY_MINUTES });
    else void Promise.resolve(extensionApi.alarms?.clear?.(RETRY_ALARM)).catch(() => {});
  }

  extensionApi.storage?.onChanged?.addListener?.((changes, area) => {
    if (area === 'local' && changes?.[OUTBOX_KEY])
      keepRetryAlarm(changes[OUTBOX_KEY].newValue?.length > 0);
  });

  /** Token rotation, clean-up and a check of the queue; hourly, and with every retry. */
  async function runMaintenance(force = false) {
    extensionApi.alarms?.create?.(MAINTENANCE_ALARM, { periodInMinutes: MAINTENANCE_MINUTES });
    const stored = await extensionApi.storage.local.get(OUTBOX_KEY);
    keepRetryAlarm(stored?.[OUTBOX_KEY]?.length > 0);
    await cleanupStaleState();
    await migratePlaintextToken().catch(() => {});
    await connectionLifecycle.maybeRotate().catch(() => {});
    return flushOutbox(force);
  }

  async function restoreReminderAlarms(now = Date.now()) {
    if (!extensionApi.alarms?.create) return;
    await toolkit?.ringNudges?.();
    await editReminders(async (reminders) => {
      let changed = false;
      for (const [key, item] of Object.entries(reminders)) {
        const when = Date.parse(item?.targetDate || '');
        if (!Number.isFinite(when) || (when <= now && !item.ring)) continue;
        if (!item.ring) {
          reminders[key] = { ...item, ring: true };
          changed = true;
        }
        const name = `${REMINDER_ALARM_PREFIX}${key}`;
        const existing = await extensionApi.alarms.get?.(name).catch?.(() => null);
        if (!existing) extensionApi.alarms.create(name, { when: Math.max(when, now + 1000) });
      }
      return changed;
    });
  }

  function editReminders(change) {
    return withStorageKeyLock(REMINDERS_KEY, async () => {
      const stored = await extensionApi.storage.local.get(REMINDERS_KEY);
      const reminders = isRecord(stored?.[REMINDERS_KEY]) ? stored[REMINDERS_KEY] : {};
      if (await change(reminders))
        await extensionApi.storage.local.set({ [REMINDERS_KEY]: reminders });
    });
  }

  /** `ring` stays on a reminder until it was shown, so a lost alarm is made up for once. */
  function ringReminder(name) {
    const key = name.slice(REMINDER_ALARM_PREFIX.length);
    return editReminders((reminders) => {
      const item = reminders[key];
      if (!item || !extensionApi.notifications?.create) return false;
      extensionApi.notifications.create(name, {
        type: 'basic',
        iconUrl: extensionApi.runtime?.getURL?.('icons/icon128.png') || '',
        title: `Linear Jobs Follow-up: ${item.company || 'Job Application'}`,
        message: `Time to follow up on ${item.title || 'your application'}.`,
        priority: 1,
      });
      extensionApi.alarms?.clear?.(name);
      if (!item.ring) return false;
      const { ring: _shown, ...rest } = item;
      reminders[key] = rest;
      return true;
    });
  }

  async function rememberInstallVersion(details) {
    const current = extensionApi.runtime?.getManifest?.()?.version || '';
    const stored = await extensionApi.storage.local.get('linearJobSeenVersion');
    if (stored?.linearJobSeenVersion) return;
    const seen = details?.reason === 'update' ? details.previousVersion || '' : current;
    if (seen) await extensionApi.storage.local.set({ linearJobSeenVersion: seen });
  }

  function broadcastTabUpdated(tabId, { windowId = 0, loading = false } = {}) {
    if (!extensionApi.runtime?.sendMessage) return;
    try {
      Promise.resolve(
        extensionApi.runtime.sendMessage({
          action: 'companion:tabUpdated',
          tabId,
          windowId,
          loading,
        }),
      ).catch(() => {});
    } catch {
      // No open popup/sidepanel listener.
    }
  }

  async function recoverAfterReconnect() {
    await retryDeadLetters({ only: (item) => item.terminalReason === 'retry-exhausted' });
    return runMaintenance(false);
  }

  async function openReminderRole(key) {
    const stored = await extensionApi.storage.local.get(REMINDERS_KEY);
    const item = isRecord(stored?.[REMINDERS_KEY]) ? stored[REMINDERS_KEY][key] : null;
    const url = canonicalizeJobUrl(item?.canonicalUrl || '');
    if (url && /^https?:/.test(url)) await openTabAnywhere(extensionApi, { url });
    extensionApi.notifications?.clear?.(`${REMINDER_ALARM_PREFIX}${key}`);
  }

  async function applySidePanelBehavior() {
    if (!extensionApi.sidePanel?.setPanelBehavior) return;
    const stored = await extensionApi.storage.local
      .get('linearJobSidePanelDefault')
      .catch(() => ({}));
    await extensionApi.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: stored?.linearJobSidePanelDefault === true })
      .catch(() => {});
  }

  extensionApi.runtime.onInstalled.addListener((details) => {
    rememberInstallVersion(details).catch(() => {});
    if (details?.reason === 'install' || details?.reason === 'update') {
      liveSync.connectOpenPages().catch(() => {});
    }
    setupContextMenus();
    applySidePanelBehavior().catch(() => {});
    runMaintenance(false).catch(() => {});
    aiApplyRunner.resume({ updated: details?.reason === 'update' }).catch(() => {});
    restoreReminderAlarms().catch(() => {});
    sites.remind().catch(() => {});
    telemetry.resume().catch(() => {});
  });

  extensionApi.runtime.onStartup.addListener(() => {
    setupContextMenus();
    applySidePanelBehavior().catch(() => {});
    runMaintenance(false).catch(() => {});
    aiApplyRunner.resume().catch(() => {});
    restoreReminderAlarms().catch(() => {});
    sites.remind().catch(() => {});
    telemetry.resume().catch(() => {});
  });

  registerSurfaceListeners();

  extensionApi.tabs?.onActivated?.addListener?.((activeInfo) => {
    if (!activeInfo?.tabId) return;
    broadcastTabUpdated(activeInfo.tabId, { windowId: activeInfo.windowId });
    capture.handleTabActivated(activeInfo.tabId);
  });

  extensionApi.tabs?.onUpdated?.addListener?.((tabId, changeInfo, tab) => {
    capture.handleTabUpdated(tabId, changeInfo, tab);
    const complete = changeInfo?.status === 'complete';
    if (complete || (changeInfo?.url && changeInfo.status !== 'loading')) {
      liveSync.connectPage(tab).catch(() => {});
    }
    if (tab?.active === false) return;
    // A reload says only "loading": its address did not change.
    if (!complete && !changeInfo?.url && changeInfo?.status !== 'loading') return;
    broadcastTabUpdated(tabId, {
      windowId: tab?.windowId,
      loading: !complete && (changeInfo.status || tab?.status) === 'loading',
    });
  });

  extensionApi.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === RETRY_ALARM || alarm.name === MAINTENANCE_ALARM) {
      runMaintenance(false).catch(() => {});
    } else if (alarm.name === ROTATION_ALARM) {
      connectionLifecycle.maybeRotate().catch(() => {});
    } else if (alarm.name === PAIRING_EXPIRY_ALARM) {
      pairing.handleExpiryAlarm().catch(() => {});
    } else if (alarm.name === AI_APPLY_ALARM) {
      aiApplyRunner.tick().catch(() => {});
    } else if (alarm.name === TELEMETRY_ALARM) {
      telemetry.flush().catch(() => {});
    } else if (alarm.name === SITES_ALARM) {
      sites.remind().catch(() => {});
    } else if (alarm.name === NUDGE_ALARM) {
      toolkit.ringNudges().catch(() => {});
    } else if (alarm.name === SPRINT_ALARM) {
      toolkit.finishSprint().catch(() => {});
    } else if (alarm.name.startsWith(REMINDER_ALARM_PREFIX)) {
      ringReminder(alarm.name).catch(() => {});
    }
  });

  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('online', () => recoverAfterReconnect().catch(() => {}));
  }

  extensionApi.tabs.onRemoved.addListener((tabId) => {
    aiApplyRunner.handleTabRemoved(tabId);
    capture.handleTabRemoved(tabId);
    void liveSync.handleTabRemoved(tabId).catch(() => {});
    void withPendingSubmissionLock(async () => {
      const stored = await extensionApi.storage.local.get(PENDING_KEY);
      const pending = isRecord(stored[PENDING_KEY]) ? stored[PENDING_KEY] : {};
      let changed = false;
      for (const key of Object.keys(pending)) {
        if (key === String(tabId) || key.startsWith(`${tabId}:`)) {
          delete pending[key];
          changed = true;
        }
      }
      if (changed) await extensionApi.storage.local.set({ [PENDING_KEY]: pending });
    }).catch(() => {});
  });

  extensionApi.permissions?.onRemoved?.addListener?.(() => {
    void capture.handleAccessRemoved().catch(() => {});
  });

  extensionApi.tabs.onCreated?.addListener?.((tab) => {
    aiApplyRunner.handleTabCreated(tab);
    void liveSync.handleTabCreated(tab).catch(() => {});
  });
  extensionApi.windows?.onFocusChanged?.addListener?.((windowId) => {
    capture.handleWindowFocused(windowId);
  });
  extensionApi.windows?.onRemoved?.addListener?.((windowId) => {
    void pairing.handleWindowRemoved(windowId).catch(() => {});
  });
  extensionApi.notifications?.onClicked?.addListener?.((id) => {
    if (String(id).startsWith(REMINDER_ALARM_PREFIX)) {
      openReminderRole(String(id).slice(REMINDER_ALARM_PREFIX.length)).catch(() => {});
      return;
    }
    if (id === SITES_ALARM) {
      sites.handleNotificationClicked().catch(() => {});
      return;
    }
    if (String(id).startsWith(NUDGE_NOTICE)) {
      toolkit.openNudge(id).catch(() => {});
      return;
    }
    if (id === SPRINT_ALARM) {
      extensionApi.notifications?.clear?.(id);
      return;
    }
    aiApplyRunner.handleNotificationClicked(id).catch(() => {});
  });
}
