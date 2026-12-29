// Scans the active tab for the popup and side panel: the job on the page first, then what
// Linear Jobs knows about it. A burst of tab changes becomes one scan.
globalThis.LinearJobPopupScan = function createPopupScan(ctx) {
  const {
    extensionApi,
    elements,
    state,
    send,
    render,
    setStatus,
    openApp,
    closeModal,
    recordRecentJob,
    applyPendingHandoff,
    showInspectionFailure,
    loadResumes,
    renderToday,
    getControllers,
  } = ctx;

  const SETTLE_MS = 120;
  // A page that is still loading reports again when it is done; a slow one is scanned meanwhile.
  const LOADING_WAIT_MS = 1000;
  const MAX_WAIT_MS = 1500;

  let sequence = 0;
  let refreshPending = false;
  let staleJobNotice = '';
  let ownWindowId = null;
  let queued = null;
  let queuedAt = 0;
  let blankedFor = 0;
  let navigated = false;

  try {
    Promise.resolve(extensionApi.windows?.getCurrent?.())
      .then((current) => {
        if (Number.isInteger(current?.id)) ownWindowId = current.id;
      })
      .catch(() => {});
  } catch {
    // Without a window id every tab change counts.
  }

  /**
   * Both requests share one read of the page. The job is shown as soon as it is read; its
   * stage stays unknown, and nothing can be saved, until Linear Jobs has answered.
   */
  function scan(mine, ready = null) {
    let answered = false;
    send('inspectJob')
      .then(async (found) => {
        await ready;
        if (answered || mine !== sequence || !found?.job) return;
        render({ job: found.job, status: { status: 'untracked', checking: true } });
      })
      .catch(() => {});
    return send('inspect').finally(() => {
      answered = true;
    });
  }

  function beginScan() {
    sequence += 1;
    return sequence;
  }

  // The previous tab's job is never left armed behind Save / Applied.
  function disarm() {
    beginScan();
    refreshPending = state.busy;
    if (state.busy) return false;
    getControllers().clearPortalSecret?.();
    if (navigated) closeStalePreview(null);
    render({ job: null, settings: state.settings, status: { status: 'untracked' } });
    elements['panel-job'].dataset.view = 'scanning';
    elements.roleOverview.hidden = true;
    elements.scanProgress.hidden = false;
    elements.role.textContent = 'Scanning this tab…';
    getControllers().renderHomeJob?.();
    blankedFor = sequence;
    return true;
  }

  // A page that only finished loading keeps the preview the person is reading; a reload
  // has the same address but a new form.
  function closeStalePreview(page) {
    const { tabId, tabUrl } = state.autofillPreview || {};
    const samePage = tabUrl && tabUrl === page?.tabUrl && tabId === page.tabId;
    if (samePage && !navigated) return;
    navigated = false;
    if (elements.autofillPreviewDialog.open) closeModal(elements.autofillPreviewDialog);
    state.autofillPreview = null;
  }

  function cancelQueued() {
    if (queued !== null) clearTimeout(queued);
    queued = null;
  }

  function refreshForActiveTab() {
    cancelQueued();
    if (disarm()) inspectTab();
  }

  function inspectTab() {
    const mine = sequence;
    blankedFor = 0;
    const controllers = getControllers();
    scan(mine)
      .then((res) => {
        if (mine !== sequence) return;
        closeStalePreview(res);
        render(res);
        recordRecentJob(res.job).catch(() => {});
        if (staleJobNotice) setStatus(staleJobNotice, 'warn');
        staleJobNotice = '';
        applyPendingHandoff().catch(() => {});
        if (state.activeTab === 'apply' && state.settings?.connected) {
          loadResumes().catch(() => {});
          controllers.syncApplyStudio?.();
          controllers.clearPortalSecret?.();
          controllers.loadPortalCredentials?.().catch(() => {});
          controllers.loadInboxSummary?.().catch(() => {});
        } else if (state.activeTab === 'track' && state.settings?.connected) {
          renderToday().catch(() => {});
          controllers.loadInboxSummary?.().catch(() => {});
        }
      })
      .catch((error) => {
        if (mine !== sequence) return;
        closeStalePreview(null);
        controllers.clearPortalSecret?.();
        controllers.loadPortalCredentials?.().catch(() => {});
        showInspectionFailure(error);
      });
  }

  function runQueued() {
    queued = null;
    globalThis.__applyFinish?.load?.();
    if (blankedFor === sequence && !state.busy) inspectTab();
    else refreshForActiveTab();
  }

  function onTabUpdated({ windowId, loading } = {}) {
    if (ownWindowId && windowId && windowId !== ownWindowId) return;
    if (loading) navigated = true;
    if (typeof setTimeout !== 'function') {
      runQueued();
      return;
    }
    const now = Date.now();
    if (queued === null) {
      queuedAt = now;
      disarm();
    }
    cancelQueued();
    const wait = Math.min(loading ? LOADING_WAIT_MS : SETTLE_MS, queuedAt + MAX_WAIT_MS - now);
    queued = setTimeout(runQueued, Math.max(0, wait));
  }

  extensionApi.runtime?.onMessage?.addListener?.((message) => {
    if (message?.action === 'companion:tabUpdated') onTabUpdated(message);
    if (message?.action === 'companion:submissionRecorded' && state.tabId && message.tabId === state.tabId) {
      const path = message.applicationId ? `/pipeline?app=${encodeURIComponent(message.applicationId)}` : '/pipeline';
      setStatus(
        message.queued ? 'Application saved locally · will sync.' : 'Application recorded in Linear Jobs.',
        message.queued ? 'warn' : 'ok',
        { action: { label: 'Open application', run: () => openApp(path) } },
      );
      renderToday().catch(() => {});
    }
  });

  return {
    scan,
    beginScan,
    currentScan: () => sequence,
    refreshForActiveTab,
    setRefreshPending: (next) => {
      refreshPending = next;
    },
    refreshIfPending: () => {
      if (refreshPending) refreshForActiveTab();
    },
    noteStaleJob: (message) => {
      refreshPending = true;
      staleJobNotice = message;
    },
  };
};
