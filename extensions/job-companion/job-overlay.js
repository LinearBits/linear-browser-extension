// Opt-in In-Page Companion Overlay (F5, F11, F12, F14).
// Injected only onto user-granted job origins alongside watcher.js,
// job-overlay-ui.js, and job-overlay-tools.js.
(() => {
  if (globalThis.__linearJobOverlayController?.teardown) {
    try {
      globalThis.__linearJobOverlayController.teardown();
    } catch {}
  }

  const extApi =
    (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage ? chrome : null) ||
    (typeof browser !== 'undefined' && browser?.runtime?.sendMessage ? browser : null);
  if (!extApi || typeof document === 'undefined' || !document.documentElement) return;
  const uiKit = globalThis.__linearJobOverlayUi;
  const toolsKit = globalThis.__linearJobOverlayTools;
  if (!uiKit || !toolsKit) return;

  // Embedded application frames (a Greenhouse or iCIMS iframe) get only the
  // answer chip; the pill, highlights and feed badges belong to the top page.
  let childFrame = false;
  try {
    childFrame = typeof window !== 'undefined' && Boolean(window.top) && window !== window.top;
  } catch {
    childFrame = true;
  }

  // Never render the job companion pill on LinearBits' own app pages.
  const host = String(location.hostname || '').toLowerCase();
  if (
    host === 'linearbits.com' ||
    host.endsWith('.linearbits.com') ||
    (host === 'localhost' && String(location.pathname || '').startsWith('/jobs')) ||
    (host === '127.0.0.1' && String(location.pathname || '').startsWith('/jobs'))
  ) {
    return;
  }

  const state = {
    destroyed: false,
    pillEnabled: !childFrame,
    snoozed: false,
    highlighted: false,
    jobState: null,
    aiApplyHud: null,
    hudDismissedRunId: '',
    activeField: null,
    feedProcessed: new WeakSet(),
    scanTimer: null,
    rafId: 0,
  };

  function sendRuntime(payload) {
    if (state.destroyed) return Promise.resolve(null);
    try {
      return Promise.resolve(extApi.runtime.sendMessage(payload)).catch(() => null);
    } catch {
      return Promise.resolve(null);
    }
  }

  // Page scripts cannot reach the closed shadow root, but a script could still synthesize events
  // at the host. Only a real user click may save, autofill the vault, or draft from the résumé.
  function userClick(handler) {
    return (event) => {
      if (!event?.isTrusted) return undefined;
      return handler(event);
    };
  }

  const dom = uiKit.createOverlayDom(document);
  const {
    hostEl,
    shadow,
    pillEl,
    toastEl,
    toastTextEl,
    toastUndoEl,
    answerChipEl,
    hudEl,
    toggleBtn,
    panel,
    bar,
    tools,
    saveBtn,
    fillBtn,
    queueAiBtn,
    hlBtn,
    hudKickerText,
    hudBars,
    hudTitleEl,
    hudStepTextEl,
    hudFieldsEl,
    hudTakeOverBtn,
    hudOpenBtn,
    hudDismissBtn,
  } = dom;

  function setExpanded(open) {
    panel.hidden = !open;
    toggleBtn.setAttribute('aria-expanded', String(open));
    if (open) panel.scrollTop = 0;
  }

  function returnToLauncher() {
    setExpanded(false);
    toggleBtn.focus({ preventScroll: true });
  }

  toggleBtn.addEventListener(
    'click',
    userClick(() => setExpanded(panel.hidden)),
  );
  pillEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.stopPropagation();
    event.preventDefault();
    returnToLauncher();
  });

  function dismissOutside(event) {
    if (!panel.hidden && !event.composedPath().includes(hostEl)) setExpanded(false);
  }
  document.addEventListener('pointerdown', dismissOutside, true);
  document.addEventListener('focusin', dismissOutside, true);

  let themeRequest = 0;
  async function syncTheme() {
    const request = ++themeRequest;
    try {
      const prefs = await extApi.storage?.local?.get?.(['linearJobTheme', 'linearJobAppTheme']);
      if (request !== themeRequest || state.destroyed) return;
      const scheme = [prefs?.linearJobTheme, prefs?.linearJobAppTheme].find(
        (value) => value === 'light' || value === 'dark',
      );
      for (const el of [pillEl, hudEl, toastEl, answerChipEl])
        el.style.colorScheme = scheme || 'light dark';
    } catch {
      // Restricted content scripts keep the system color scheme.
    }
  }
  let prefsVersion = 0;
  function onStorageChange(changes, area) {
    if (area !== 'local' || state.destroyed) return;
    if (changes.linearJobTheme || changes.linearJobAppTheme) syncTheme();
    if (childFrame) return;
    if (changes.linearJobOverlayPrefsV1) {
      const prefs = changes.linearJobOverlayPrefsV1.newValue;
      prefsVersion += 1;
      state.pillEnabled = prefs?.pillEnabled !== false;
      state.snoozed = Boolean(
        prefs?.snoozedDomains?.some((domain) => host === domain || host.endsWith(`.${domain}`)),
      );
      renderPill();
    }
    if (changes.linearJobAccountIdV1) refreshOverlayState().catch(() => {});
  }
  extApi.storage?.onChanged?.addListener?.(onStorageChange);
  syncTheme();

  let toastTimer = null;
  let pendingUndo = null;
  function showToast(text, undo = null) {
    if (!text) return;
    // Keep feedback within the viewport even on very short application pages.
    if (!panel.hidden) setExpanded(false);
    toastTextEl.textContent = String(text);
    pendingUndo = undo;
    toastUndoEl.hidden = !undo;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(
      () => {
        toastEl.hidden = true;
        pendingUndo = null;
      },
      undo ? 8000 : 2800,
    );
  }

  function renderFact(id, text, title = '', tone = '') {
    const fact = shadow.getElementById(id);
    fact.hidden = !text;
    fact.textContent = text;
    fact.title = title;
    fact.dataset.tone = tone;
  }

  function renderHud() {
    const hud = state.aiApplyHud;
    const active =
      !state.destroyed &&
      !childFrame &&
      hud &&
      (hud.state === 'running' ||
        hud.state === 'needs_user' ||
        hud.state === 'failed' ||
        hud.state === 'submitted') &&
      (!hud.runId || state.hudDismissedRunId !== hud.runId);
    hudEl.hidden = !active;
    if (!active) return false;
    hudEl.dataset.state = hud.state;
    const stageIdx = Math.max(1, Math.min(5, Number(hud.stageIndex) || 1));
    const totalStages = Number(hud.totalStages) || 5;
    hudKickerText.textContent =
      hud.state === 'needs_user'
        ? `Needs you · ${hud.stageLabel || 'Review'}`
        : hud.state === 'failed'
          ? `AI Apply paused · ${hud.stageLabel || 'Failed'}`
          : hud.state === 'submitted'
            ? 'Application submitted'
            : `AI Apply · ${stageIdx}/${totalStages} ${hud.stageLabel || ''}`.trim();
    const segs = hudBars.querySelectorAll('.lj-hud-seg');
    segs.forEach((seg, idx) => {
      seg.dataset.active = String(hud.state === 'submitted' || idx < stageIdx);
    });
    const roleTitle = String(hud.title || 'Application');
    const roleCompany = String(hud.company || '');
    hudTitleEl.textContent = roleCompany ? `${roleTitle} · ${roleCompany}` : roleTitle;
    hudStepTextEl.textContent = String(
      hud.step ||
        (hud.state === 'needs_user'
          ? 'Waiting for you — finish here or open AI Apply'
          : hud.state === 'failed'
            ? hud.error || 'Automation stopped — open AI Apply to retry'
            : hud.state === 'submitted'
              ? 'Submitted and logged to your pipeline'
              : 'Working…'),
    );
    const filledCount = Math.max(0, Number(hud.filledCount) || 0);
    hudFieldsEl.hidden = filledCount === 0;
    hudFieldsEl.textContent =
      filledCount > 0 ? `${filledCount} field${filledCount === 1 ? '' : 's'}` : '';
    hudTakeOverBtn.hidden = hud.state !== 'running';
    return true;
  }

  function renderPill() {
    const hudVisible = renderHud();
    const info = state.jobState;
    if (
      state.destroyed ||
      hudVisible ||
      !state.pillEnabled ||
      state.snoozed ||
      (!info?.hasJob && !info?.hasApplyForm)
    ) {
      setExpanded(false);
      pillEl.hidden = true;
      return;
    }
    pillEl.hidden = false;
    const tracked = Boolean(info.status && info.status !== 'untracked');
    const rating = info.postingRating;
    const warning =
      ['high', 'caution'].includes(rating?.level) || ['high', 'warn'].includes(info.riskLevel);
    const summary = shadow.getElementById('ljSummary');
    const statusLabel = info.statusLabel || 'Untracked';
    let label = tracked ? statusLabel : 'Jobs';
    if (info.reapplyConflict) label = 'Recently applied';
    if (warning) label = rating?.label || 'Check posting';
    summary.textContent = label;
    summary.dataset.tone = warning || info.reapplyConflict ? 'warn' : '';
    toggleBtn.setAttribute('aria-label', `${summary.textContent} · Job Companion details`);
    renderFact('ljStatusBadge', info.hasJob ? statusLabel : '');

    // A form gets the one-click action. Saving stays in the disclosure on mixed
    // pages and disappears once tracked so it cannot overwrite a later stage.
    fillBtn.hidden = !info.hasApplyForm;
    saveBtn.hidden = !info.hasJob || tracked;
    if (queueAiBtn) queueAiBtn.hidden = !info.canQueueAiApply;
    if (info.hasApplyForm && saveBtn.parentElement !== tools) tools.prepend(saveBtn);
    if (!info.hasApplyForm && saveBtn.parentElement !== bar) bar.append(saveBtn);
    if (!saveBtn.disabled) {
      saveBtn.querySelector('span').textContent = info.hasApplyForm ? 'Save to pipeline' : 'Save';
    }
    const hasTerms = [info.matchedSkills, info.missingSkills, info.riskTerms].some(
      (terms) => terms?.length,
    );
    hlBtn.hidden = !state.highlighted && !hasTerms;
    hlBtn.setAttribute('aria-pressed', String(state.highlighted));
    hlBtn.querySelector('span').textContent = state.highlighted
      ? 'Clear highlights'
      : 'Highlight skills';

    renderFact(
      'ljRatingBadge',
      rating
        ? `${rating.score === null ? 'Unrated' : `${rating.score}/100`} · ${rating.label}`
        : '',
      info.riskSummary,
      warning ? 'warn' : '',
    );
    const estimate = info.matchScore == null;
    const score = estimate ? info.matchEstimate : info.matchScore;
    renderFact(
      'ljMatchBadge',
      Number.isFinite(score) && score >= 0
        ? `${score}%${estimate ? ' · Estimate (offline)' : ' match'}`
        : '',
      info.matchTitle,
      estimate ? '' : score >= 75 ? 'good' : score < 45 ? 'warn' : '',
    );
    const count = Number(info.warmContactsCount || 0);
    const names = Array.isArray(info.warmContacts)
      ? info.warmContacts
          .map((c) => c.fullName)
          .filter(Boolean)
          .join(', ')
      : '';
    renderFact(
      'ljWarmBadge',
      count > 0 ? `${count} warm contact${count === 1 ? '' : 's'}` : '',
      names ? `Warm contacts: ${names}` : 'Warm contacts at company',
      'good',
    );
    const conflict = info.reapplyConflict;
    const days = Number(conflict?.daysRemaining || 0);
    const cooldown = days > 0 ? `Cooldown · ${days}d left` : 'Recently applied';
    renderFact(
      'ljCooldownBadge',
      conflict ? cooldown : info.sponsorship === 'no' ? 'No sponsorship' : '',
      conflict ? `Prior application (${conflict.priorStatus || 'submitted'})` : '',
      'warn',
    );
  }

  const overlayTools = toolsKit.createOverlayTools({
    state,
    pillEl,
    answerChipEl,
    toastUndoEl,
    highlightStyles: uiKit.HIGHLIGHT_STYLES,
    sendRuntime,
    userClick,
    showToast,
    getPendingUndo: () => pendingUndo,
    clearPendingUndo: () => {
      pendingUndo = null;
    },
    renderPill,
    refreshOverlayState,
  });
  const { applyHighlights, clearHighlights, scanFeedDuplicates } = overlayTools;

  async function runAction(button, pending, action) {
    const label = button.querySelector('span');
    const previous = label.textContent;
    button.disabled = true;
    label.textContent = pending;
    const res = await sendRuntime({ action });
    label.textContent = previous;
    button.disabled = false;
    return res;
  }

  saveBtn.addEventListener(
    'click',
    userClick(async () => {
      if (saveBtn.disabled || saveBtn.hidden) return;
      const job = state.jobState;
      const res = await runAction(saveBtn, 'Saving…', 'overlay:save');
      if (job !== state.jobState || state.destroyed) return;
      if (res?.ok) {
        showToast(res.queued ? 'Saved offline. Syncs automatically.' : 'Saved to your pipeline.');
        await refreshOverlayState();
      } else {
        showToast(res?.error || 'Could not save job.');
      }
    }),
  );

  fillBtn.addEventListener(
    'click',
    userClick(async () => {
      if (fillBtn.disabled || fillBtn.hidden) return;
      const job = state.jobState;
      const res = await runAction(fillBtn, 'Filling…', 'overlay:autofill');
      if (job !== state.jobState || state.destroyed) return;
      if (res?.ok) {
        const remainingCount = Array.isArray(res.report?.remaining)
          ? res.report.remaining.length
          : 0;
        const undoAutofill =
          res.filled > 0
            ? async () => {
                const undone = await sendRuntime({ action: 'undoAutofill' });
                showToast(
                  undone?.ok ? 'Autofill undone.' : undone?.error || 'Could not undo autofill.',
                );
              }
            : null;
        showToast(
          res.filled > 0
            ? remainingCount > 0
              ? `Filled ${res.filled} field${res.filled === 1 ? '' : 's'} · ${remainingCount} remaining. Open Side Panel to finish.`
              : `Filled ${res.filled} field${res.filled === 1 ? '' : 's'}. Review before submitting.`
            : remainingCount > 0
              ? `${remainingCount} required field${remainingCount === 1 ? '' : 's'} need manual answers in Finish Form.`
              : 'No empty matching application fields found on this page.',
          undoAutofill,
        );
      } else {
        showToast(res?.error || 'Connect Linear Jobs first to autofill.');
      }
    }),
  );

  queueAiBtn?.addEventListener(
    'click',
    userClick(async () => {
      if (queueAiBtn.disabled || queueAiBtn.hidden) return;
      const job = state.jobState;
      const res = await runAction(queueAiBtn, 'Queuing…', 'overlay:queueAiApply');
      if (job !== state.jobState || state.destroyed) return;
      if (res?.ok) {
        setExpanded(false);
        showToast(
          res.queued > 0
            ? 'Queued for AI Apply.'
            : res.alreadyOpen > 0
              ? 'Already in your AI Apply queue.'
              : res.skippedReason
                ? `Saved — skipped AI Apply: ${res.skippedReason}`
                : 'Saved to your pipeline.',
        );
        await refreshOverlayState();
      } else {
        showToast(res?.error || 'Could not queue for AI Apply.');
      }
    }),
  );

  hudTakeOverBtn?.addEventListener(
    'click',
    userClick(async () => {
      if (hudTakeOverBtn.disabled) return;
      hudTakeOverBtn.disabled = true;
      hudTakeOverBtn.textContent = 'Pausing…';
      const res = await sendRuntime({ action: 'overlay:aiApplyTakeOver' });
      hudTakeOverBtn.disabled = false;
      hudTakeOverBtn.textContent = 'Take over';
      if (state.destroyed) return;
      if (res?.ok) {
        state.aiApplyHud = res.hud || {
          ...(state.aiApplyHud || {}),
          state: 'needs_user',
          step: 'You took over — review and submit when ready',
        };
        renderPill();
        showToast('You have control. Review and submit when ready.');
      } else {
        showToast(res?.error || 'Could not pause AI Apply on this tab.');
      }
    }),
  );

  hudOpenBtn?.addEventListener(
    'click',
    userClick(async () => {
      await sendRuntime({
        action: 'overlay:openAiApply',
        runId: state.aiApplyHud?.runId || '',
      });
    }),
  );

  hudDismissBtn?.addEventListener(
    'click',
    userClick(() => {
      state.hudDismissedRunId = state.aiApplyHud?.runId || '__dismissed__';
      renderPill();
    }),
  );

  hlBtn.addEventListener(
    'click',
    userClick(async () => {
      returnToLauncher();
      if (state.highlighted) {
        clearHighlights();
        renderPill();
        return;
      }
      const info = state.jobState || (await sendRuntime({ action: 'overlay:getState' }));
      if (info) {
        const count = applyHighlights({
          matched: info.matchedSkills || [],
          missing: info.missingSkills || [],
          risks: info.riskTerms || [],
        });
        showToast(
          count > 0
            ? `Highlighted ${count} term${count === 1 ? '' : 's'} in the posting.`
            : 'No matching terms on this page.',
        );
        renderPill();
      }
    }),
  );

  shadow.getElementById('ljDockBtn')?.addEventListener(
    'click',
    userClick(async () => {
      const res = await sendRuntime({ action: 'overlay:openSidePanel' });
      if (res?.ok) setExpanded(false);
      else showToast('Click the Job Companion toolbar icon to open the workspace.');
    }),
  );

  shadow.getElementById('ljSnoozeBtn')?.addEventListener(
    'click',
    userClick(async () => {
      const version = ++prefsVersion;
      state.snoozed = true;
      if (state.highlighted) clearHighlights();
      renderPill();
      const res = await sendRuntime({ action: 'overlay:snoozeDomain', domain: host });
      if (!res?.ok && !state.destroyed && version === prefsVersion) {
        state.snoozed = false;
        renderPill();
        showToast('Could not hide Job Companion on this site. Try again.');
      }
    }),
  );

  // --- Runtime listener for popup / context-menu commands -------------------
  function onRuntimeMessage(message, _sender, sendResponse) {
    if (!message || typeof message !== 'object') return false;
    if (message.action === 'overlay:toggleHighlight') {
      if (message.force === false || (state.highlighted && message.force !== true)) {
        clearHighlights();
        renderPill();
        sendResponse({ ok: true, highlighted: false, count: 0 });
        return false;
      }
      const count = applyHighlights({
        matched: message.matched || state.jobState?.matchedSkills || [],
        missing: message.missing || state.jobState?.missingSkills || [],
        risks: message.risks || state.jobState?.riskTerms || [],
      });
      renderPill();
      sendResponse({ ok: true, highlighted: state.highlighted, count });
      return false;
    }
    if (message.action === 'overlay:refreshState') {
      refreshOverlayState()
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    if (message.action === 'overlay:showToast') {
      showToast(String(message.text || 'Linear Jobs updated.'));
      refreshOverlayState().catch(() => {});
      sendResponse({ ok: true });
      return false;
    }
    if (message.action === 'overlay:aiApplyHud') {
      const prev = state.aiApplyHud;
      const next = message.hud && typeof message.hud === 'object' ? message.hud : null;
      if (next?.runId && next.runId !== state.hudDismissedRunId) {
        state.hudDismissedRunId = '';
      }
      state.aiApplyHud = next;
      renderPill();
      if (prev?.state === 'running' && next?.state === 'done') {
        showToast('AI Apply finished on this tab.');
      }
      sendResponse({ ok: true });
      return false;
    }
    return false;
  }

  if (!childFrame) extApi.runtime?.onMessage?.addListener?.(onRuntimeMessage);

  let ratingRequest = 0;
  let lastOverlayUrl = location.href;
  let navRefreshTimer = null;
  async function refreshOverlayState({ preserve = false } = {}) {
    if (state.destroyed) return;
    const request = ++ratingRequest;
    const prefsAtStart = prefsVersion;
    const url = location.href;
    const keepCurrent = preserve && url === lastOverlayUrl && Boolean(state.jobState);
    lastOverlayUrl = url;
    if (!keepCurrent) {
      state.jobState = null;
      renderPill();
    }
    const res = await sendRuntime({ action: 'overlay:getState' });
    if (state.destroyed || request !== ratingRequest || url !== location.href || !res || !res.ok)
      return;
    if (prefsAtStart === prefsVersion) {
      state.pillEnabled = res.pillEnabled !== false;
      state.snoozed = Boolean(res.snoozed);
    }
    state.jobState = res;
    if (res.aiApplyHud !== undefined) state.aiApplyHud = res.aiApplyHud;
    renderPill();
    await scanFeedDuplicates();
  }

  function onSpaNavigation() {
    if (state.destroyed || location.href === lastOverlayUrl) return;
    lastOverlayUrl = location.href;
    // Clear the previous role before the next page finishes rendering.
    if (state.highlighted) clearHighlights();
    state.jobState = null;
    renderPill();
    clearTimeout(navRefreshTimer);
    navRefreshTimer = setTimeout(() => {
      navRefreshTimer = null;
      refreshOverlayState().catch(() => {});
    }, 250);
  }

  let formObserver = null;
  let formObserveTimer = null;
  if (!childFrame) {
    window.navigation?.addEventListener?.('currententrychange', onSpaNavigation);
    window.addEventListener('popstate', onSpaNavigation);
    state.scanTimer = setTimeout(() => refreshOverlayState(), 450);
    if (typeof MutationObserver === 'function' && document.documentElement) {
      formObserver = new MutationObserver((mutations) => {
        if (state.destroyed || state.jobState?.hasApplyForm) return;
        const addedForm = mutations.some((m) =>
          Array.from(m.addedNodes || []).some(
            (n) =>
              n.nodeType === 1 &&
              (n.matches?.('form, iframe, input, select, textarea') ||
                n.querySelector?.('form, iframe, input, select, textarea')),
          ),
        );
        if (!addedForm) return;
        clearTimeout(formObserveTimer);
        formObserveTimer = setTimeout(() => {
          formObserveTimer = null;
          if (!state.destroyed && !state.jobState?.hasApplyForm)
            refreshOverlayState({ preserve: true }).catch(() => {});
        }, 650);
      });
      formObserver.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  globalThis.__linearJobOverlayController = {
    refresh: refreshOverlayState,
    teardown() {
      state.destroyed = true;
      formObserver?.disconnect();
      clearTimeout(formObserveTimer);
      clearTimeout(state.scanTimer);
      clearTimeout(toastTimer);
      clearTimeout(navRefreshTimer);
      overlayTools.teardown();
      window.navigation?.removeEventListener?.('currententrychange', onSpaNavigation);
      window.removeEventListener('popstate', onSpaNavigation);
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('focusin', dismissOutside, true);
      extApi.storage?.onChanged?.removeListener?.(onStorageChange);
      extApi.runtime?.onMessage?.removeListener?.(onRuntimeMessage);
      hostEl.remove();
    },
  };
})();
