// Popup chrome, navigation tabs, section routing, modals, pairing banner,
// telemetry toggle, control synchronization, queue/stage rendering, and job editor.
globalThis.LinearJobPopupChrome = function createPopupChrome(ctx) {
  const {
    extensionApi,
    kit,
    elements,
    state,
    defaultWorkspaceOrigin,
    TAB_KEYS,
    SETTINGS_SECTION_IDS,
    LEARN_SKILL_SEARCH_PATH,
    send,
    setStatus,
    openApp,
    serviceBase,
    statusLabel,
    isTrackedStatus,
    currentJobKey,
    getLearnFlags,
    getCatalogIdentity,
    getControllers,
  } = ctx;

  const RECONNECT_TEXT = {
    connection_expired: "This browser's connection to Linear Jobs expired.",
    connection_revoked: "This browser's connection was revoked in Linear Jobs.",
  };

  let activePendingPairing = null;
  const telemetryDescription = elements.telemetryNote?.textContent;

  function wireLightDismissDialog(dialogEl) {
    if (!dialogEl) return;
    if (!(typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype)) {
      dialogEl.addEventListener('click', (event) => {
        if (event.target !== dialogEl) return;
        if (typeof dialogEl.getBoundingClientRect === 'function') {
          const rect = dialogEl.getBoundingClientRect();
          const isDialogContent =
            rect.top <= event.clientY &&
            event.clientY <= rect.top + rect.height &&
            rect.left <= event.clientX &&
            event.clientX <= rect.left + rect.width;
          if (isDialogContent && (rect.width > 0 || rect.height > 0)) return;
        }
        if (typeof dialogEl.close === 'function') {
          dialogEl.close();
        }
      });
    }
  }

  // Everything outside a modal dialog is covered and inert, so the toast (and its
  // Undo) moves into the dialog on top.
  const toastHome = elements.toast?.parentElement;
  const openDialogs = [];

  function placeToast() {
    (openDialogs.at(-1) || toastHome)?.append(elements.toast);
  }

  function leaveDialog(dialogEl) {
    const at = openDialogs.indexOf(dialogEl);
    if (at < 0 || dialogEl.open) return;
    openDialogs.splice(at, 1);
    placeToast();
  }

  function openModal(dialogEl) {
    if (!dialogEl) return;
    if (typeof dialogEl.showModal === 'function') {
      if (dialogEl.open) return;
      dialogEl.showModal();
      if (!openDialogs.includes(dialogEl)) openDialogs.push(dialogEl);
      placeToast();
    } else {
      dialogEl.open = true;
      dialogEl.hidden = false;
    }
  }

  function closeModal(dialogEl) {
    if (!dialogEl) return;
    if (typeof dialogEl.close === 'function') {
      if (dialogEl.open) dialogEl.close();
      leaveDialog(dialogEl);
    } else {
      dialogEl.open = false;
    }
  }

  function updateConnectionIndicator() {
    const connected = Boolean(state.settings?.connected);
    const needsReconnect = connected && state.settings?.needsReconnect === true;
    elements.pairHelp.hidden = connected;
    elements.pairFromWebBtn.hidden = connected;
    if (elements.connectionBadge) {
      elements.connectionBadge.setAttribute('data-connected', String(connected && !needsReconnect));
    }
    if (elements.connectionBadgeText) {
      elements.connectionBadgeText.textContent = needsReconnect
        ? 'Reconnect'
        : connected
          ? 'Paired'
          : 'Unpaired';
    }
    if (elements.connectionSummary) {
      elements.connectionSummary.textContent = needsReconnect
        ? 'Reconnect needed'
        : connected
          ? 'Paired'
          : 'Not paired';
    }
    if (elements.reconnectBanner) elements.reconnectBanner.hidden = !needsReconnect;
    if (elements.reconnectText && needsReconnect) {
      elements.reconnectText.textContent = `${
        RECONNECT_TEXT[state.settings?.reconnectReason] ||
        "Linear Jobs no longer accepts this browser's connection."
      } Reconnect to keep syncing; nothing queued here is lost.`;
    }
  }

  function renderPendingPairing(pending) {
    activePendingPairing = pending?.id ? pending : null;
    if (!elements.pendingPairingBanner) return;
    elements.pendingPairingBanner.hidden = !activePendingPairing;
    if (!activePendingPairing) return;
    const target = activePendingPairing.accountEmail
      ? `account ${activePendingPairing.accountEmail}`
      : 'your Linear Jobs account';
    elements.pendingPairingText.textContent = activePendingPairing.confirmationWindowOpen
      ? `Approve connecting Job Companion to ${target}?`
      : `Confirmation popup could not open — approve connecting Job Companion to ${target} here:`;
  }

  async function refreshPendingPairing() {
    try {
      const res = await send('getPendingPairing');
      renderPendingPairing(res?.pending || null);
    } catch {
      renderPendingPairing(null);
    }
  }

  async function respondToPendingPairing(accept) {
    const pending = activePendingPairing;
    if (!pending?.id) return;
    try {
      await send('confirmPairing', { id: pending.id, accept });
      renderPendingPairing(null);
      const settingsResult = await send('getSettings');
      state.settings = settingsResult.settings;
      updateConnectionIndicator();
      if (accept) {
        getControllers()
          .refreshProfile?.()
          .catch(() => {});
        setStatus('Connected to Linear Jobs.', 'ok');
      } else {
        setStatus('Connection request canceled.', 'ok');
      }
    } catch (error) {
      renderPendingPairing(null);
      setStatus(error?.message || 'Could not complete connection.', 'err');
    }
  }

  function renderTelemetry(telemetry) {
    if (!elements.telemetryToggle || !telemetry) return;
    state.telemetryEnabled = telemetry.enabled === true;
    elements.telemetryToggle.textContent = state.telemetryEnabled ? 'On' : 'Off';
    elements.telemetryToggle.setAttribute('aria-checked', String(state.telemetryEnabled));
    if (elements.telemetryNote) {
      elements.telemetryNote.textContent = telemetry.unavailable
        ? 'This Linear Jobs server does not collect reliability counts, so nothing is sent.'
        : telemetryDescription;
    }
  }

  async function refreshTelemetry() {
    const { telemetry } = await send('getTelemetrySettings');
    renderTelemetry(telemetry);
  }

  function syncControls() {
    if (elements.refreshTrackedJobs) {
      elements.refreshTrackedJobs.textContent = state.settings.refreshTrackedJobs ? 'On' : 'Off';
      elements.refreshTrackedJobs.setAttribute(
        'aria-checked',
        String(Boolean(state.settings.refreshTrackedJobs)),
      );
    }
    if (elements.shareListings) {
      elements.shareListings.textContent = state.settings.shareListings ? 'On' : 'Off';
      elements.shareListings.setAttribute('aria-checked', String(Boolean(state.settings.shareListings)));
    }
    const hasJob = Boolean(state.job);
    const tracked = isTrackedStatus(state.currentStatus);
    const connected = state.settings.connected && !state.settings.needsReconnect;
    // Until Linear Jobs has answered, the role may already be saved or applied.
    const checking = hasJob && state.checkingStatus;
    const stageLocked = !hasJob || state.busy || checking;
    if (elements.importAiApply) {
      elements.importAiApply.disabled =
        stageLocked || !connected || (tracked && state.currentStatus !== 'saved');
    }
    elements.save.disabled = stageLocked;
    elements.save.textContent = checking
      ? 'Checking…'
      : tracked
        ? 'Update job details'
        : 'Save to pipeline';
    elements.applied.disabled = stageLocked || !canMarkApplied(state.currentStatus);
    elements.applied.textContent = checking
      ? 'Checking…'
      : state.currentStatus === 'applied'
        ? 'Applied'
        : 'Mark applied';
    if (elements.applied.dataset) {
      elements.applied.dataset.done = String(state.currentStatus === 'applied');
      elements.save.dataset.done = String(tracked);
    }
    if (elements.undoFillBtn) elements.undoFillBtn.disabled = !hasJob || state.busy;
    if (elements.highlightJdBtn) elements.highlightJdBtn.disabled = !hasJob || state.busy;
    if (elements.copyLinkBtn) elements.copyLinkBtn.disabled = !hasJob || state.busy;
    elements.fill.disabled = !hasJob || state.busy;
    elements.fill.hidden = !hasJob;
    elements.undoFillBtn.hidden = !hasJob;
    elements.importAiApply.hidden = !hasJob || (tracked && state.currentStatus !== 'saved');
    elements.applyTitle.textContent = hasJob ? elements.role.textContent : 'Application form';
    elements.applyCompany.textContent = hasJob ? cleanText(state.job.company, 160) : '';
    elements.notesCompany.textContent = elements.applyCompany.textContent;
    elements.atsPanel.hidden = !hasJob;
    if (elements.previewFillBtn) elements.previewFillBtn.disabled = state.busy;
    elements.editJob.disabled = !hasJob || state.busy;
    elements.copySummary.disabled = !hasJob || state.busy;
    elements.rescan.disabled = state.busy;
    elements.clearRecent.disabled = state.busy || state.recentJobs.length === 0;
    elements.tracking.disabled =
      stageLocked || (state.tracking && !state.canDisableTracking);
    const trackingRow = document.getElementById('submitTrackingRow');
    if (trackingRow) {
      trackingRow.hidden = !connected || !hasJob || !canMarkApplied(state.currentStatus);
      const enable = document.getElementById('enableSubmitTracking');
      enable.disabled = stageLocked || state.tracking;
      enable.textContent = state.tracking ? 'Submit detection on' : 'Enable submit detection';
    }
    elements.tracking.textContent = state.tracking
      ? state.canDisableTracking
        ? 'Disable submit detection'
        : 'Submit detection enabled'
      : 'Enable submit detection';

    if (elements.statusSelect) {
      elements.statusSelect.value = state.currentStatus || 'untracked';
      if (elements.statusSelect.dataset)
        elements.statusSelect.dataset.status = state.currentStatus || 'untracked';
      elements.statusSelect.disabled = stageLocked;
    }

    updateConnectionIndicator();
    getControllers().updateNextAction?.();
    getControllers().renderHomeJob?.();
  }

  function showJobTools(open) {
    elements.jobTools.hidden = !open;
    elements.toggleJobTools.setAttribute('aria-expanded', String(open));
  }

  function updateQueue(count, deadLetterCount) {
    state.outboxCount = Math.max(0, Number(count) || 0);
    if (deadLetterCount !== undefined) {
      state.deadLetterCount = Math.max(0, Number(deadLetterCount) || 0);
    }
    const totalAttention = state.outboxCount + state.deadLetterCount;
    elements.outbox.hidden = totalAttention === 0;
    elements.outbox.textContent = totalAttention ? String(totalAttention) : '';
    elements.outbox.className = state.deadLetterCount > 0 ? 'chip chip-danger' : 'chip chip-warn';
    if (state.deadLetterCount > 0) {
      const failedLabel = `${state.deadLetterCount} failed update${state.deadLetterCount === 1 ? '' : 's'} need attention`;
      elements.outbox.title = state.outboxCount
        ? `${failedLabel}; ${state.outboxCount} waiting to retry.`
        : `${failedLabel}.`;
      elements.outboxSummary.textContent = state.outboxCount
        ? `${state.outboxCount} waiting · ${state.deadLetterCount} failed`
        : `${state.deadLetterCount} failed`;
    } else {
      elements.outbox.title = state.outboxCount
        ? `${state.outboxCount} update${state.outboxCount === 1 ? '' : 's'} queued for retry.`
        : '';
      elements.outboxSummary.textContent = state.outboxCount
        ? `${state.outboxCount} waiting`
        : 'Synced';
    }
    elements.outbox.setAttribute('aria-label', elements.outbox.title || 'No queued updates');
    if (elements.deadLetterBanner) {
      elements.deadLetterBanner.hidden = state.deadLetterCount === 0;
      if (elements.deadLetterBannerText && state.deadLetterCount > 0) {
        elements.deadLetterBannerText.textContent = `${state.deadLetterCount} update${
          state.deadLetterCount === 1 ? '' : 's'
        } failed to sync or conflicted and need review.`;
      }
    }
  }

  function renderStage(status, applicationId, explicitApp) {
    state.currentStatus = status.status || 'untracked';
    state.queued = Boolean(status.queued);
    const nextApp = status.application || explicitApp;
    const id = nextApp?.id || status.applicationId || status.server?.id || applicationId;
    if (!state.job || !isTrackedStatus(state.currentStatus)) state.application = null;
    else if (nextApp) state.application = nextApp;
    else if (id && id !== state.application?.id) state.application = { id };
    else if (status.application === null && !id) state.application = null;
    getControllers().renderAppliedState?.();
    if (state.job && state.checkingStatus) {
      elements.jobStatus.textContent = 'Checking…';
      elements.jobStatus.className = 'pill';
      return;
    }
    elements.jobStatus.textContent = statusLabel(state.currentStatus, state.queued);
    elements.jobStatus.className = `pill ${state.queued ? 'queued' : state.currentStatus}`;
  }

  function currentSettingsSection() {
    const id = typeof location === 'undefined' ? '' : new URL(location.href).hash.slice(1);
    return SETTINGS_SECTION_IDS.has(id) ? id : '';
  }

  function replaceSettingsSection(id) {
    if (typeof history === 'undefined' || typeof location === 'undefined') return;
    const url = new URL(location.href);
    url.hash = id;
    history.replaceState(history.state, '', url.href);
  }

  function setEditorOpen(open) {
    state.editorOpen = Boolean(open && state.job);
    state.editorJobKey = state.editorOpen ? currentJobKey() : '';
    elements.jobEditor.hidden = !state.editorOpen;
    elements.editJob.setAttribute('aria-expanded', String(state.editorOpen));
    elements.editJobLabel.textContent = state.editorOpen ? 'Close editor' : 'Edit details';
    if (!state.editorOpen) return;
    elements.editTitle.value = cleanText(state.job.title, 160);
    elements.editCompany.value = cleanText(state.job.company, 160);
    elements.editLocation.value = cleanText(state.job.location, 160);
    document.getElementById('editCompanyUrl').value = cleanText(state.job.companyUrl, 500);
    elements.editTitle.focus();
  }

  function syncShortcutHelp() {
    const open = elements.shortcutHelp.open;
    const summaryHadFocus = document.activeElement === elements.shortcutHelpSummary;
    elements.shortcutHelp.hidden = !open;
    elements.helpToggle.setAttribute('aria-expanded', String(open));
    elements.helpToggle.setAttribute(
      'aria-label',
      open ? 'Hide keyboard shortcuts' : 'Show keyboard shortcuts',
    );
    if (!open && summaryHadFocus) elements.helpToggle.focus();
  }

  function toggleShortcutHelp(force) {
    elements.shortcutHelp.open = typeof force === 'boolean' ? force : !elements.shortcutHelp.open;
    syncShortcutHelp();
    if (elements.shortcutHelp.open) elements.shortcutHelpSummary.focus();
  }

  function activateTab(tabKey, { focusTab = false } = {}) {
    const next = TAB_KEYS.includes(tabKey) ? tabKey : 'home';
    if (next !== 'settings' && currentSettingsSection()) replaceSettingsSection('');
    if (state.activeTab !== next) {
      globalThis.scrollTo?.({ top: 0, behavior: 'instant' });
      if (elements.shortcutHelp.open) toggleShortcutHelp(false);
    }
    state.activeTab = next;
    for (const key of TAB_KEYS) {
      const tabBtn = elements[`tab-${key}`];
      const panel = elements[`panel-${key}`];
      const selected = key === next;
      if (tabBtn) {
        tabBtn.setAttribute('aria-selected', String(selected));
        tabBtn.setAttribute('tabindex', selected ? '0' : '-1');
        if (selected && focusTab) tabBtn.focus();
      }
      if (panel) {
        if (selected) {
          panel.hidden = false;
          if (panel.removeAttribute) panel.removeAttribute('hidden');
        } else {
          panel.hidden = true;
          panel.setAttribute('hidden', 'until-found');
        }
      }
    }
    const c = getControllers();
    c.syncInboxPolling?.();
    if (next !== 'apply') c.clearPortalSecret?.();
    if (next === 'home') {
      c.loadHome?.().catch(() => {});
    } else if (next === 'apply') {
      c.loadResumes?.().catch(() => {});
      c.syncApplyStudio?.();
      c.loadPortalCredentials?.().catch(() => {});
      c.loadInboxSummary?.().catch(() => {});
    } else if (next === 'track') {
      c.renderToday?.().catch(() => {});
      c.loadInboxSummary?.().catch(() => {});
    } else if (next === 'tools') {
      c.loadTools?.().catch(() => {});
    } else if (next === 'settings') {
      c.syncSidePanelPref?.();
      c.loadOverlayPrefs?.().catch(() => {});
      c.loadCustomRules?.().catch(() => {});
      c.loadOutboxDetails?.().catch(() => {});
    }
  }

  function openSettingsSection(id, { focus = false } = {}) {
    if (!SETTINGS_SECTION_IDS.has(id)) return false;
    const section = document.getElementById(id);
    if (!section) return false;
    if (state.activeTab !== 'settings') activateTab('settings');
    section.open = true;
    const summary = section.querySelector?.('summary');
    summary?.scrollIntoView?.({ block: 'start' });
    if (focus) summary?.focus({ preventScroll: true });
    return true;
  }

  function openSection(tab, sectionId = '') {
    activateTab(tab);
    if (!sectionId) return;
    const section = elements[sectionId] || document.getElementById(sectionId);
    if (!section) return;
    const parent = section.parentElement?.closest?.('details');
    if (parent) parent.open = true;
    if (String(section.tagName || '').toUpperCase() === 'DETAILS') {
      section.open = true;
    }
    section.querySelector?.('summary')?.focus({ preventScroll: true });
    section.scrollIntoView?.({ block: 'nearest' });
  }

  function showVersion() {
    const version = extensionApi?.runtime?.getManifest?.()?.version;
    if (elements.versionText && version)
      elements.versionText.textContent = `Job Companion ${version}`;
  }

  function learnOrigin() {
    try {
      return new URL(serviceBase(state.settings.appBase)).origin;
    } catch {
      return defaultWorkspaceOrigin;
    }
  }

  function learnUrlAvailable(url) {
    let path = '';
    try {
      path = new URL(url).pathname;
    } catch {
      return false;
    }
    if (path.startsWith('/learn/articles')) return false; // admin-only library
    if (path.startsWith('/learn/tech')) return getLearnFlags()?.tech === true;
    return true;
  }

  function learnSkillUrl(skill) {
    return `${learnOrigin()}${LEARN_SKILL_SEARCH_PATH}${encodeURIComponent(cleanText(skill, 60))}`;
  }

  // Match the Jobs app's application and posting drawer routes.
  function appPathForJob() {
    if (!state.job) return '';
    if (isTrackedStatus(state.currentStatus)) {
      return state.application?.id
        ? `/pipeline?app=${encodeURIComponent(state.application.id)}`
        : '/pipeline';
    }
    const idFn = getCatalogIdentity();
    return state.job.catalogJobId && state.job.catalogFor === idFn(state.job)
      ? `/search?job=${encodeURIComponent(state.job.catalogJobId)}`
      : '';
  }

  function currentShareLink() {
    const job = state.job;
    if (!job) return '';
    return kit.shareableUrl(sanitizeJobUrl(job.canonicalUrl || job.url || job.source));
  }

  function bindChromeEvents() {
    for (const key of TAB_KEYS) {
      elements[`tab-${key}`]?.addEventListener('click', () => activateTab(key));
      elements[`panel-${key}`]?.addEventListener('beforematch', () => activateTab(key));
    }

    if (elements.workspaceTablist) {
      elements.workspaceTablist.addEventListener('keydown', (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const idx = TAB_KEYS.indexOf(state.activeTab);
        if (idx < 0) return;
        let nextIdx = -1;
        if (event.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_KEYS.length;
        else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_KEYS.length) % TAB_KEYS.length;
        else if (event.key === 'Home') nextIdx = 0;
        else if (event.key === 'End') nextIdx = TAB_KEYS.length - 1;
        if (nextIdx >= 0) {
          event.preventDefault();
          activateTab(TAB_KEYS[nextIdx], { focusTab: true });
        }
      });
    }

    // Escape and a click outside close a dialog without closeModal.
    document.addEventListener('close', (event) => leaveDialog(event.target), true);
    wireLightDismissDialog(elements.commandPalette);
    wireLightDismissDialog(elements.autofillPreviewDialog);

    elements.pendingPairingConnect?.addEventListener('click', () => {
      void respondToPendingPairing(true);
    });
    elements.pendingPairingCancel?.addEventListener('click', () => {
      void respondToPendingPairing(false);
    });

    document.getElementById('settingsSectionNav')?.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
        return;
      const id = event.target.closest('a[href^="#"]')?.hash.slice(1);
      if (!openSettingsSection(id, { focus: true })) return;
      event.preventDefault();
      replaceSettingsSection(id);
    });

    document.addEventListener('click', (event) => {
      const button = event.target?.closest?.('[data-open-app]');
      if (!button) return;
      const subpath = button.dataset?.openApp;
      if (!subpath) return;
      event.preventDefault?.();
      openApp?.(subpath).catch((error) => setStatus(error?.message || String(error), 'err'));
    });
  }

  return {
    wireLightDismissDialog,
    openModal,
    closeModal,
    updateConnectionIndicator,
    renderPendingPairing,
    refreshPendingPairing,
    respondToPendingPairing,
    refreshTelemetry,
    renderTelemetry,
    syncControls,
    showJobTools,
    updateQueue,
    renderStage,
    activateTab,
    currentSettingsSection,
    replaceSettingsSection,
    openSettingsSection,
    openSection,
    showVersion,
    learnOrigin,
    learnUrlAvailable,
    learnSkillUrl,
    appPathForJob,
    currentShareLink,
    setEditorOpen,
    syncShortcutHelp,
    toggleShortcutHelp,
    bindChromeEvents,
  };
};
