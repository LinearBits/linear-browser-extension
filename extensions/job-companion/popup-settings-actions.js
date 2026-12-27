// Popup connection lifecycle, storage sync, settings controls, job-tool buttons,
// side-panel docking, and handoff consumption.
globalThis.LinearJobPopupSettingsActions = function createPopupSettingsActions(ctx) {
  const {
    extensionApi,
    elements,
    state,
    ACCENT_KEY,
    APP_THEME_KEY,
    ACTIVITY_KEY,
    WEEKLY_GOAL_KEY,
    TAB_KEYS,
    pendingNotesSaves,
    send,
    withBusy,
    setStatus,
    openApp,
    openSection,
    activateTab,
    serviceBase,
    requestOrigins,
    writeClipboard,
    sanitizedJobSummary,
    currentShareLink,
    appPathForJob,
    showJobTools,
    setEditorOpen,
    toggleShortcutHelp,
    syncShortcutHelp,
    openSettingsSection,
    replaceSettingsSection,
    updateConnectionIndicator,
    refreshPendingPairing,
    refreshTelemetry,
    renderTelemetry,
    syncControls,
    updateQueue,
    renderStage,
    render,
    renderInsights,
    updateNextAction,
    loadRecentJobs,
    recordRecentJob,
    loadOutboxDetails,
    loadOverlayPrefs,
    loadWeeklyGoal,
    renderToday,
    applyTheme,
    applyAccent,
    handleAppThemeChange,
    refreshAiApply,
    refreshForActiveTab,
    getControllers,
    getInspectSequence,
    setTabRefreshPending,
  } = ctx;

  let profileSequence = 0;
  let settingsSequence = 0;
  let popupWindowId = null;

  const ERASE_LABEL = 'Disconnect and erase local data';
  const ERASE_CONFIRM_MS = 10_000;
  let eraseArmedUntil = 0;
  let eraseResetTimer = null;

  function disarmErase() {
    eraseArmedUntil = 0;
    elements.eraseLocalData.textContent = ERASE_LABEL;
    if (eraseResetTimer !== null && typeof clearTimeout === 'function')
      clearTimeout(eraseResetTimer);
    eraseResetTimer = null;
  }

  async function refreshProfile(refresh = false) {
    const sequence = ++profileSequence;
    const boot = await send('getCompanionBootstrap', { refresh });
    if (sequence !== profileSequence || !state.settings.connected) return;
    state.bootstrap = boot;
    state.activeResumeId = boot.activeResumeId || '';
    state.activeResumeVariantId = boot.activeResumeVariantId || '';
    if (state.job) renderInsights(state.job);
    getControllers().renderHomeProfile?.();
    if (boot.weeklyGoal) await loadWeeklyGoal().then(() => renderToday());
  }

  // Only read the worker's public settings. A change to the encrypted token
  // alone (for instance rotation) doesn't require a new scan.
  async function refreshConnection() {
    const sequence = ++settingsSequence;
    const { settings } = await send('getSettings');
    if (sequence !== settingsSequence || !settings) return;
    const old = state.settings;
    const changed = ['connected', 'apiBase', 'appBase', 'needsReconnect'].some(
      (field) => (old[field] || false) !== (settings[field] || false),
    );
    state.settings = settings;
    if (elements.apiBase.value === old.apiBase) elements.apiBase.value = settings.apiBase;
    if (elements.appBase.value === old.appBase) elements.appBase.value = settings.appBase;
    syncControls();
    if (!changed) return;
    profileSequence += 1;
    state.bootstrap = null;
    state.activeResumeId = '';
    state.resumeChoice = '';
    if (elements.applyResumeSelect) elements.applyResumeSelect.replaceChildren();
    refreshAiApply(true);
    if (settings.connected && !settings.needsReconnect) refreshProfile(true).catch(() => {});
    refreshForActiveTab();
  }

  function followStageChange(change) {
    const job = state.job;
    if (!job || state.busy) return;
    const entry = (cache) => cache?.[job.fingerprint] || cache?.[job.canonicalUrl];
    const before = entry(change.oldValue);
    const after = entry(change.newValue);
    // Jobs explicitly invalidates an application after a web edit. Ordinary
    // cache writes from inspection must never cause another inspection.
    if (!after) {
      if (before) refreshForActiveTab();
      return;
    }
    if (
      after.status === state.currentStatus &&
      Boolean(after.queued) === state.queued &&
      (!after.applicationId || after.applicationId === state.application?.id)
    )
      return;
    renderStage(after);
    syncControls();
    if (state.activeTab === 'track') renderToday().catch(() => {});
  }

  async function applyPendingHandoff() {
    const sequence = getInspectSequence();
    try {
      const here = await Promise.resolve(extensionApi?.windows?.getCurrent?.()).catch(() => null);
      const res = await send('consumePendingHandoff', { windowId: here?.id });
      const handoff = res?.handoff;
      if (!handoff || sequence !== getInspectSequence()) return false;
      if (handoff.resumeId && state.handoff?.state !== 'mismatch') state.resumeChoice = handoff.resumeId;
      if (handoff.tab && TAB_KEYS.includes(handoff.tab)) {
        if (handoff.tab === 'apply' && handoff.resumeId) openSection('apply', 'applyResumeStudio');
        else activateTab(handoff.tab);
        if (handoff.search?.role || handoff.search?.place)
          getControllers().setHomeSearch?.(handoff.search);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function showInspectionFailure(error) {
    // A readable page without a listing is a normal empty state.
    const empty =
      /does not appear to contain a specific job post|could not be read as a job post/i.test(
        error?.message,
      );
    render({
      job: null,
      status: 'untracked',
      scanError: empty || !state.settings.connected ? '' : friendlyInspectError(error),
    });
  }

  function bindSettingsAndToolEvents() {
    // The popup, docked panel, page overlay and Jobs web app can all be active.
    extensionApi?.storage?.onChanged?.addListener?.((changes, area) => {
      // A link from Linear Jobs also moves a panel that is already open. One with
      // an address waits for that page to be read.
      const handoff = changes?.linearJobPendingHandoffV1?.newValue;
      if (handoff?.tab && !handoff.url) applyPendingHandoff();
      if (area !== 'local' || !changes) return;
      if (changes.linearJobAccountIdV1?.oldValue && globalThis.location?.reload) {
        // Never carry a draft (including a pending debounce) to a different account.
        for (const { timer } of pendingNotesSaves.values()) clearTimeout(timer);
        pendingNotesSaves.clear();
        globalThis.location.reload();
        return;
      }
      if (changes.linearJobSettings || changes.linearJobConnectionHealthV1) {
        refreshConnection().catch(() => {});
      }
      if (changes.linearJobOutbox) updateQueue(changes.linearJobOutbox.newValue?.length || 0);
      if (changes.linearJobDeadLetters)
        updateQueue(state.outboxCount, changes.linearJobDeadLetters.newValue?.length || 0);
      if (
        (changes.linearJobOutbox || changes.linearJobDeadLetters) &&
        state.activeTab === 'settings'
      )
        loadOutboxDetails().catch(() => {});
      if (changes.linearJobStatusCache) followStageChange(changes.linearJobStatusCache);
      if (changes.linearJobAiApply && !state.aiApply?.enabled && !state.aiApply?.active)
        refreshAiApply(false);
      if (changes.linearJobOverlayPrefsV1 && state.activeTab === 'settings')
        loadOverlayPrefs().catch(() => {});
      if (changes[APP_THEME_KEY]) handleAppThemeChange(changes[APP_THEME_KEY].newValue);
      if (changes.linearJobTheme) applyTheme(changes.linearJobTheme.newValue);
      if (changes[ACCENT_KEY]) applyAccent(changes[ACCENT_KEY].newValue);
      if (changes[ACTIVITY_KEY] || changes[WEEKLY_GOAL_KEY] || changes.linearJobReminders) {
        loadWeeklyGoal()
          .then(() => renderToday())
          .catch(() => {});
      }
    });

    // Any handler that fails without its own error path still tells the user.
    globalThis.addEventListener?.('unhandledrejection', (event) => {
      const message = event?.reason?.message || String(event?.reason || '');
      if (!message) return;
      event.preventDefault?.();
      setStatus(message, 'err');
    });

    elements.refreshTrackedJobs?.addEventListener('click', () =>
      withBusy('Updating refresh preference…', async () => {
        const result = await send('setSettings', {
          settings: { refreshTrackedJobs: !state.settings.refreshTrackedJobs },
        });
        state.settings = result.settings;
        syncControls();
        return {
          message: state.settings.refreshTrackedJobs
            ? 'Saved-job refresh enabled for supported employer ATS pages.'
            : 'Saved-job refresh disabled.',
          kind: 'ok',
        };
      }),
    );

    elements.shareListings?.addEventListener('click', () =>
      withBusy('Updating sharing preference…', async () => {
        const result = await send('setSettings', {
          settings: { shareListings: !state.settings.shareListings },
        });
        state.settings = result.settings;
        syncControls();
        return {
          message: state.settings.shareListings
            ? 'Open roles you see on employers’ careers pages now join Companies & Jobs.'
            : 'Stopped sharing open roles.',
          kind: 'ok',
        };
      }),
    );

    elements.telemetryToggle?.addEventListener('click', () =>
      withBusy('Updating sharing preference…', async () => {
        const result = await send('setTelemetryEnabled', { enabled: !state.telemetryEnabled });
        renderTelemetry(result.telemetry);
        return {
          message: state.telemetryEnabled
            ? 'Sharing anonymous reliability counts. Turn it off here at any time.'
            : 'Stopped sharing. Counts not yet sent were deleted.',
          kind: 'ok',
        };
      }),
    );

    elements.openApp.addEventListener('click', async () => {
      try {
        await openApp();
      } catch (error) {
        setStatus(error?.message || String(error), 'err');
      }
    });

    elements.toggleJobTools.addEventListener('click', () => {
      showJobTools(elements.jobTools.hidden);
    });
    elements.connectionBadge.addEventListener('click', () =>
      openSettingsSection('settingsPanel', { focus: true }),
    );
    elements.workspaceLink.addEventListener('click', () => openApp(appPathForJob()));
    elements.findJobs.addEventListener('click', () => openApp('/search'));
    elements.editJob.addEventListener('click', () => {
      if (state.activeTab !== 'job') activateTab('job');
      showJobTools(true);
      setEditorOpen(!state.editorOpen);
    });
    elements.cancelEdit.addEventListener('click', () => {
      setEditorOpen(false);
      elements.editJob.focus();
    });

    elements.applyEdits.addEventListener('click', () => {
      if (!state.job || !state.editorOpen) return;
      const title = cleanText(elements.editTitle.value, 160);
      const company = cleanText(elements.editCompany.value, 160);
      const location = cleanText(elements.editLocation.value, 160);
      if (!title || !company) {
        setStatus('Add both a job title and company before using corrections.', 'err');
        (!title ? elements.editTitle : elements.editCompany).focus();
        return;
      }
      const site = cleanText(document.getElementById('editCompanyUrl').value, 500);
      const companyUrl = site ? sanitizeJobUrl(/^https?:\/\//i.test(site) ? site : `https://${site}`) : '';
      state.job = { ...state.job, title, company, location, companyUrl };
      setEditorOpen(false);
      render({ job: state.job, status: { status: state.currentStatus, queued: state.queued } });
      setStatus('Corrections ready. Your next save or applied action will use them.', 'ok');
      recordRecentJob(state.job).catch(() => {});
      elements.editJob.focus();
    });

    elements.copySummary.addEventListener('click', () =>
      withBusy('Preparing a safe summary…', async () => {
        const summary = sanitizedJobSummary(state.job);
        if (!summary) throw new Error('No job details are available to copy.');
        await writeClipboard(summary);
        return { message: 'Sanitized job summary copied.', kind: 'ok' };
      }),
    );

    elements.copyMissingSkills.addEventListener('click', async () => {
      const skills = (state.missingSkills || []).join(', ');
      if (skills) {
        await writeClipboard(skills);
        setStatus('Missing skills copied to clipboard.', 'ok');
      }
    });

    elements.copyLinkBtn?.addEventListener('click', async () => {
      const link = currentShareLink();
      if (!link) {
        setStatus('No job link on this page.', 'warn');
        return;
      }
      try {
        await writeClipboard(link);
        setStatus('Clean link copied.', 'ok');
      } catch (error) {
        setStatus(error?.message || 'Copy failed.', 'err');
      }
    });

    if (extensionApi.windows?.getCurrent) {
      extensionApi.windows.getCurrent().then(
        (current) => {
          if (Number.isInteger(current?.id)) popupWindowId = current.id;
        },
        () => {},
      );
    } else if (extensionApi.tabs?.query) {
      extensionApi.tabs.query({ active: true, currentWindow: true }).then(
        (tabs) => {
          if (Number.isInteger(tabs?.[0]?.windowId)) popupWindowId = tabs[0].windowId;
        },
        () => {},
      );
    }

    elements.dockSidePanel.addEventListener('click', async () => {
      try {
        // Keep Chrome's user activation: do not await messaging or tab lookup before opening.
        if (popupWindowId !== null && extensionApi.sidePanel?.open) {
          await extensionApi.sidePanel.open({ windowId: popupWindowId });
        } else {
          await send('openSidePanel', popupWindowId !== null ? { windowId: popupWindowId } : {});
        }
        if (typeof window !== 'undefined') window.close?.();
      } catch (error) {
        setStatus(error?.message || 'Side panel unavailable.', 'err');
      }
    });

    elements.nextAction.addEventListener('click', () => {
      if (state.nextAction === 'settings') {
        if (openSettingsSection('settingsPanel')) {
          const control = state.settings.needsReconnect
            ? elements.reconnectBtn
            : elements.pairFromWebBtn;
          control?.focus();
          replaceSettingsSection('settingsPanel');
        }
      } else if (state.nextAction === 'save') clickIfEnabled(elements.save);
      else if (state.nextAction === 'applied') clickIfEnabled(elements.applied);
      else if (state.nextAction === 'openApp') openApp(appPathForJob());
      else if (!elements.rescan.disabled) elements.rescan.click();
    });

    elements.connect.addEventListener('click', () =>
      withBusy('Testing your connection…', async () => {
        const apiBase = serviceBase(elements.apiBase.value.trim());
        const appBase = serviceBase(elements.appBase.value.trim());
        const connectionToken = elements.connectionToken.value.trim();
        await requestOrigins([apiBase]);
        const settings = { apiBase, appBase, connectionToken };
        const saved = await send('setSettings', { settings });
        state.settings = saved.settings;
        await refreshTelemetry().catch(() => renderTelemetry({ enabled: false }));
        state.bootstrap = null;
        state.activeResumeId = '';
        state.matchScore = null;
        state.matchEstimate = null;
        state.matchScoreTitle = '';
        state.matchVerdict = '';
        elements.connectionToken.value = '';
        elements.connectionToken.placeholder = 'Connected — paste a new token to replace it';
        updateConnectionIndicator();
        refreshPendingPairing().catch(() => {});
        updateNextAction();
        await loadRecentJobs();
        loadOutboxDetails().catch(() => {});
        refreshAiApply(true);
        refreshProfile(true).catch(() => {});
        setTabRefreshPending(true);
        return { message: 'Connected to Linear Jobs.', kind: 'ok' };
      }),
    );

    elements.clearToken.addEventListener('click', () =>
      withBusy('Disconnecting…', async () => {
        const saved = await send('setSettings', { settings: { clearToken: true } });
        state.settings = saved.settings;
        renderTelemetry({ enabled: false });
        state.bootstrap = null;
        state.activeResumeId = '';
        if (state.job) renderInsights(state.job);
        elements.connectionToken.value = '';
        elements.connectionToken.placeholder = 'Paste a token generated by Linear Jobs';
        updateConnectionIndicator();
        refreshPendingPairing().catch(() => {});
        updateNextAction();
        return { message: 'Connection token removed from this browser.', kind: 'ok' };
      }),
    );

    // Two clicks: the first states what will be lost, the second erases. A double-click is one.
    elements.eraseLocalData.addEventListener('click', (event) => {
      if (event?.detail > 1) return;
      return withBusy('Checking local data…', async () => {
        if (Date.now() > eraseArmedUntil) {
          const summary = await send('localDataSummary');
          if (summary.aiApplyBusy) {
            disarmErase();
            throw new Error(
              'Pause AI Apply and let its current run finish before erasing local data.',
            );
          }
          const queued = Math.max(0, Number(summary.queued) || 0);
          eraseArmedUntil = Date.now() + ERASE_CONFIRM_MS;
          elements.eraseLocalData.textContent = 'Click again to erase';
          if (typeof setTimeout === 'function')
            eraseResetTimer = setTimeout(disarmErase, ERASE_CONFIRM_MS);
          return {
            message: `${
              queued
                ? `${queued} queued update${queued === 1 ? '' : 's'} not yet synced will be lost. `
                : ''
            }Erase notes, activity, and every saved account in this browser? This cannot be undone.`,
            kind: 'warn',
          };
        }
        disarmErase();
        const erased = await send('eraseLocalData');
        state.settings = erased.settings;
        renderTelemetry({ enabled: false });
        state.bootstrap = null;
        state.activeResumeId = '';
        state.outboxCount = 0;
        elements.outbox.hidden = true;
        elements.outbox.textContent = '';
        if (state.job) renderInsights(state.job);
        elements.connectionToken.value = '';
        elements.connectionToken.placeholder = 'Paste a token generated by Linear Jobs';
        updateConnectionIndicator();
        refreshPendingPairing().catch(() => {});
        updateNextAction();
        await loadRecentJobs();
        return {
          message: 'Disconnected and erased local Linear Jobs data in this browser.',
          kind: 'ok',
        };
      });
    });

    elements.retry.addEventListener('click', () =>
      withBusy('Retrying queued updates…', async () => {
        await requestOrigins([state.settings.apiBase]);
        const result = await send('flushOutbox');
        state.outboxCount = Math.max(0, Number(result.remaining) || 0);
        let rejected = 0;
        if (Math.max(0, Number(result.deadLettered) || 0) > 0) {
          const recovery = await send('retryDeadLetters');
          rejected = recovery.sync
            ? Math.max(0, Number(recovery.sync.deadLettered) || 0)
            : Math.max(0, Number(recovery.remainingDeadLetters) || 0);
          state.outboxCount = recovery.sync
            ? Math.max(0, Number(recovery.sync.remaining) || 0)
            : Math.max(0, Number(recovery.queueCount) || 0) + rejected;
        }
        updateQueue(state.outboxCount, rejected);
        if (rejected) {
          return {
            message: `${rejected} update${rejected === 1 ? '' : 's'} rejected by Linear Jobs still need${rejected === 1 ? 's' : ''} attention.`,
            kind: 'warn',
          };
        }
        return {
          message: state.outboxCount
            ? 'Some updates are still waiting for a connection.'
            : 'Queued updates are synced.',
          kind: state.outboxCount ? 'warn' : 'ok',
        };
      }),
    );

    elements.helpToggle.addEventListener('click', () => toggleShortcutHelp());
    elements.shortcutHelp.addEventListener('toggle', syncShortcutHelp);
    elements.outbox?.addEventListener('click', () =>
      openSection('settings', 'outboxInspectorPanel'),
    );
    elements.deadLetterBannerReview?.addEventListener('click', () =>
      openSection('settings', 'outboxInspectorPanel'),
    );
    elements.aiApplyChip?.addEventListener('click', () => openSection('apply', 'aiApplyRunnerBar'));
  }

  return {
    refreshProfile,
    refreshConnection,
    followStageChange,
    applyPendingHandoff,
    showInspectionFailure,
    bindSettingsAndToolEvents,
  };
};
