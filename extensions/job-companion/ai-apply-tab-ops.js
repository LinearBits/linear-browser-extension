// Tab lifecycle, HUD notifications, badges, and needs-user handoff tracking for AI Apply.
import {
  AI_APPLY_NOTIF_PREFIX,
  AI_APPLY_STATE_STORAGE_KEY,
  AiApplyStop,
  aiApplyIsRecord,
  aiApplyPageUrl,
  aiApplyStageInfo,
  aiApplyText,
} from './ai-apply-utils.js';

export function createAiApplyTabOps({
  api,
  timing,
  now,
  sleep,
  readState,
  writeState,
  jobTitle,
  jobCompany,
}) {
  function publicActive(ctx) {
    return {
      runId: ctx.runId,
      title: jobTitle(ctx),
      company: jobCompany(ctx),
      step: ctx.stepText,
      stepKind: ctx.lastStep || 'open',
      submitClicked: ctx.submitClicked === true,
      pages: ctx.pages || 0,
      filledCount: ctx.filled?.size || 0,
      url: aiApplyPageUrl(ctx.inspectedHref || ctx.applyUrl),
      startedAt: new Date(ctx.startedAt).toISOString(),
    };
  }

  function buildHud(ctx, hudState, reason = '') {
    const stage = aiApplyStageInfo(ctx.lastStep || 'open');
    return {
      state: hudState,
      runId: String(ctx.runId || ''),
      title: jobTitle(ctx),
      company: jobCompany(ctx),
      step: aiApplyText(ctx.stepText, 140) || stage.label,
      stepKind: aiApplyText(ctx.lastStep, 32) || 'open',
      stageIndex: stage.index,
      stageLabel: stage.label,
      totalStages: 5,
      filledCount: ctx.filled?.size || 0,
      ...(reason ? { reason: aiApplyText(reason, 60) } : {}),
    };
  }

  function notifyTabHud(tabId, hud) {
    if (!tabId || typeof api.tabs?.sendMessage !== 'function') return;
    try {
      Promise.resolve(api.tabs.sendMessage(tabId, { action: 'overlay:aiApplyHud', hud })).catch(
        () => {},
      );
    } catch {
      // Tab may not have the overlay script attached.
    }
  }

  async function persistActive(ctx) {
    // A heartbeat that answers after the run ended must not bring it back.
    if (ctx.ended) return;
    // Never persists the packet: it carries the site password.
    await writeState({
      active: {
        ...publicActive(ctx),
        tabId: ctx.tabId || 0,
        windowId: ctx.windowId || 0,
        allowedOrigins: [...(ctx.allowedOrigins || [])],
      },
    }).catch(() => {});
    if (ctx.tabId && !ctx.stopRequested && !ctx.takenOverByUser && !ctx.finished) {
      notifyTabHud(ctx.tabId, buildHud(ctx, 'running'));
    }
  }

  async function keepAlive() {
    try {
      if (typeof api.runtime?.getPlatformInfo === 'function') {
        await api.runtime.getPlatformInfo();
        return;
      }
    } catch {
      // Ignore keepalive failures.
    }
    try {
      if (typeof api.storage?.session?.get === 'function') {
        await api.storage.session.get(AI_APPLY_STATE_STORAGE_KEY);
      }
    } catch {
      // Ignore keepalive failures.
    }
  }

  async function setRunBadge(ctx, active) {
    const action = api.action;
    if (!action?.setBadgeText) return;
    try {
      if (active) {
        await action.setBadgeText({ text: 'AI' });
        await action.setBadgeBackgroundColor?.({ color: '#7257d8' });
        await action.setTitle?.({ title: `AI Apply: ${jobTitle(ctx)} at ${jobCompany(ctx)}` });
      } else {
        await action.setBadgeText({ text: '' });
        await action.setTitle?.({ title: 'Job Companion' });
      }
    } catch {
      // Badge updates are cosmetic.
    }
  }

  function assertLive(ctx) {
    if (ctx.scopeDenied) throw ctx.scopeDenied;
    if (ctx.canceled) throw new AiApplyStop('canceled');
    if (ctx.closedByUser) throw new AiApplyStop('closed');
    if (ctx.stopRequested) throw new AiApplyStop('stopped');
    if (now() > ctx.deadline) throw new AiApplyStop('timeout');
  }

  async function tabMissing(ctx) {
    if (!ctx.tabId) return true;
    try {
      await api.tabs.get(ctx.tabId);
      return false;
    } catch {
      return true;
    }
  }

  function markClosed(ctx) {
    if (!ctx.closingSelf) ctx.closedByUser = true;
    return new AiApplyStop('closed');
  }

  async function currentTab(ctx) {
    try {
      return await api.tabs.get(ctx.tabId);
    } catch {
      return null;
    }
  }

  async function waitForTab(ctx, previousUrl = '') {
    const until = now() + timing.tabLoadTimeoutMs;
    const changeBy = now() + timing.navigationChangeMs;
    for (;;) {
      assertLive(ctx);
      const tab = await currentTab(ctx);
      if (!tab) throw markClosed(ctx);
      const nonBlank = Boolean(tab.url && tab.url !== 'about:blank');
      const changed = !previousUrl ? nonBlank : tab.url !== previousUrl && nonBlank;
      if ((changed || now() >= changeBy) && tab.status !== 'loading' && nonBlank) return tab;
      if (now() >= until) return tab;
      await sleep(timing.tabPollMs);
    }
  }

  async function navigate(ctx, url) {
    const tab = await currentTab(ctx);
    if (!tab) throw markClosed(ctx);
    await api.tabs.update(ctx.tabId, { url });
    await waitForTab(ctx, tab.url || '');
  }

  async function closeTab(ctx) {
    if (!ctx.tabId) return;
    ctx.closingSelf = true;
    try {
      await api.tabs.remove(ctx.tabId);
    } catch {
      // Already closed.
    }
  }

  async function focusTab(ctx) {
    try {
      const tab = await api.tabs.update(ctx.tabId, { active: true });
      const windowId = tab?.windowId || ctx.windowId;
      if (windowId && api.windows?.update) await api.windows.update(windowId, { focused: true });
    } catch {
      // The notification still points the user at the tab.
    }
  }

  async function focusTabTarget(target) {
    if (!target?.tabId) return false;
    try {
      await api.tabs.update(target.tabId, { active: true });
      if (target.windowId && api.windows?.update) {
        await api.windows.update(target.windowId, { focused: true });
      }
      return true;
    } catch {
      return false;
    }
  }

  async function notifyNeedsUser(ctx, message = '', reason = '') {
    const id = `${AI_APPLY_NOTIF_PREFIX}${ctx.runId}`;
    try {
      const state = await readState();
      const needsUser = aiApplyIsRecord(state.needsUser) ? state.needsUser : {};
      const entries = Object.entries(needsUser)
        .filter(([key]) => key !== id)
        .slice(-19);
      const needsUserHud = aiApplyIsRecord(state.needsUserHud) ? state.needsUserHud : {};
      const hudEntries = Object.entries(needsUserHud)
        .filter(([key]) => key !== String(ctx.runId))
        .slice(-19);
      const hudSnapshot = {
        ...buildHud(ctx, 'needs_user', reason),
        tabId: ctx.tabId,
      };
      await writeState({
        needsUser: Object.fromEntries([
          ...entries,
          [
            id,
            {
              tabId: ctx.tabId,
              windowId: ctx.windowId || 0,
              allowedOrigins: [...(ctx.allowedOrigins || [])],
            },
          ],
        ]),
        needsUserHud: Object.fromEntries([...hudEntries, [String(ctx.runId), hudSnapshot]]),
      });
      await api.notifications?.create?.(id, {
        type: 'basic',
        iconUrl: api.runtime?.getURL?.('icons/icon128.png') || '',
        title: 'Linear Jobs AI Apply',
        message: message || `AI Apply needs you to finish ${jobTitle(ctx)} at ${jobCompany(ctx)}`,
        priority: 2,
        requireInteraction: true,
      });
    } catch {
      // Focusing the tab already happened.
    }
  }

  async function clearNeedsUser({ runId = '', tabId = 0 } = {}) {
    const cleanRunId = String(runId || '');
    const notifKey = cleanRunId ? `${AI_APPLY_NOTIF_PREFIX}${cleanRunId}` : '';
    try {
      const state = await readState();
      const prevNeedsUser = aiApplyIsRecord(state.needsUser) ? state.needsUser : {};
      const prevNeedsUserHud = aiApplyIsRecord(state.needsUserHud) ? state.needsUserHud : {};
      const removedNotifs = [];
      const nextNeedsUser = Object.fromEntries(
        Object.entries(prevNeedsUser).filter(([key, target]) => {
          const drop =
            (notifKey && key === notifKey) ||
            (tabId > 0 && target && Number(target.tabId) === Number(tabId));
          if (drop) removedNotifs.push(key);
          return !drop;
        }),
      );
      const nextNeedsUserHud = Object.fromEntries(
        Object.entries(prevNeedsUserHud).filter(([key, entry]) => {
          const drop =
            (cleanRunId && key === cleanRunId) ||
            (tabId > 0 && entry && Number(entry.tabId) === Number(tabId));
          return !drop;
        }),
      );
      const changed =
        Object.keys(nextNeedsUser).length !== Object.keys(prevNeedsUser).length ||
        Object.keys(nextNeedsUserHud).length !== Object.keys(prevNeedsUserHud).length;
      if (changed) {
        await writeState({
          needsUser: nextNeedsUser,
          needsUserHud: nextNeedsUserHud,
        });
      }
      for (const id of removedNotifs) {
        await api.notifications?.clear?.(id).catch?.(() => {});
      }
    } catch {
      // Clearing stale handoff state is best-effort.
    }
  }

  async function recordRecentEvent(ctx, step, detail, pageUrl = '') {
    try {
      const prev = await readState();
      const list = Array.isArray(prev.recentEvents) ? prev.recentEvents.slice(-11) : [];
      list.push({
        runId: ctx.runId,
        title: jobTitle(ctx),
        company: jobCompany(ctx),
        step: aiApplyText(step, 40),
        detail: aiApplyText(detail, 160),
        url: pageUrl || '',
        at: new Date(now()).toISOString(),
      });
      await writeState({ recentEvents: list });
    } catch {
      // Event timeline is non-critical.
    }
  }

  return {
    publicActive,
    buildHud,
    notifyTabHud,
    persistActive,
    keepAlive,
    setRunBadge,
    assertLive,
    tabMissing,
    markClosed,
    currentTab,
    waitForTab,
    navigate,
    closeTab,
    focusTab,
    focusTabTarget,
    notifyNeedsUser,
    clearNeedsUser,
    recordRecentEvent,
  };
}
