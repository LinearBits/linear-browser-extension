globalThis.LinearJobPopupApply = function createPopupApply(ctx) {
  const {
    extensionApi, kit, elements, state,
    send, withBusy, setStatus,
    openApp, writeClipboard, requestOrigins, renderInsights,
    renderCatalogAndFit,
  } = ctx;

  const finish = globalThis.LinearJobPopupFinish?.(ctx) || null;
  const runner = globalThis.LinearJobPopupApplyRunner(ctx);
  let resumeLoadSequence = 0;
  let inboxLoadSequence = 0;
  let inboxPending = false;
  let renderedInboxItems = null;
  let inboxTimer;

  function populateFallbackResumeSelect(items, activeVariantId) {
    const select = elements.applyResumeSelect;
    if (!select) return;
    select.replaceChildren();
    if (!items.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No uploaded résumés yet — create one in Linear Jobs';
      select.append(opt);
      return;
    }
    for (const item of items) {
      const originalFilename = cleanText(item.originalFilename || '', 72);
      const sourceLabel = /^(resume|seed)\.txt$/i.test(originalFilename) ? '' : originalFilename;
      const baseLabel =
        cleanText(item.name || '', 72) || cleanText(item.title || '', 72) || sourceLabel || 'Résumé';
      const opt = document.createElement('option');
      opt.value = item.id;
      const isAct = !activeVariantId && (item.id === state.activeResumeId || item.isActive);
      opt.textContent = `${baseLabel}${isAct ? ' (Default)' : ''}`;
      if (isAct) opt.selected = true;
      select.append(opt);

      for (const v of Array.isArray(item.variants) ? item.variants : []) {
        if (!v || !v.id) continue;
        const vOpt = document.createElement('option');
        vOpt.value = `${item.id}::${v.id}`;
        const vAct = item.id === state.activeResumeId && v.id === activeVariantId;
        const vTitle = cleanText(
          v.label || v.title || v.targetRole || v.jobCompany || v.targetCompany || 'Tailored Variant',
          68,
        );
        vOpt.textContent = `↳ ${vTitle}${vAct ? ' (Default)' : ''}`;
        if (vAct) vOpt.selected = true;
        select.append(vOpt);
      }
    }
    if (state.resumeChoice) {
      const match = Array.from(select.options || []).find((o) => o.value === state.resumeChoice);
      if (match) select.value = match.value;
    }
  }

  async function loadResumes() {
    const sequence = ++resumeLoadSequence;
    if (!state.settings.connected || !elements.applyResumeSelect) return;
    const res = await send('listResumes');
    if (sequence !== resumeLoadSequence) return;
    const items = Array.isArray(res.items) ? res.items : [];
    state.resumes = items;
    state.activeResumeId = res.activeResumeId || '';
    state.activeResumeVariantId = res.activeResumeVariantId || '';
    if (!items.length) {
      state.resumeChoice = '';
    } else if (state.resumeChoice) {
      const exists = items.some(
        (item) =>
          item?.id === state.resumeChoice ||
          (Array.isArray(item?.variants) &&
            item.variants.some((v) => `${item.id}::${v?.id}` === state.resumeChoice)),
      );
      if (!exists) state.resumeChoice = '';
    }
    if (globalThis.__applyStudio?.syncResumes) {
      globalThis.__applyStudio.syncResumes();
    } else {
      populateFallbackResumeSelect(items, state.activeResumeVariantId);
    }
  }

  async function triggerResumeDownload(format) {
    const resumeId = resumeInUse(state);
    if (!resumeId) {
      setStatus('Select or upload a résumé in Linear Jobs first.', 'warn');
      return;
    }
    await withBusy(`Downloading ${format.toUpperCase()} résumé…`, async () => {
      const file = await send('downloadResumeFile', { resumeId, format });
      downloadBase64File(file.filename || `Resume.${format}`, file.base64, file.mimeType);
      return { message: `Downloaded ${file.filename || 'résumé'}.`, kind: 'ok' };
    });
  }

  const copy = (text, done) =>
    writeClipboard(text)
      .then(() => setStatus(done, 'ok'))
      .catch((error) => setStatus(error?.message || 'Copy failed.', 'err'));

  async function loadInboxSummary() {
    if (!elements.inboxItemsList) return;
    const sequence = ++inboxLoadSequence;
    inboxPending = true;
    const badgeSeq = (state.inboxBadgeSeq = (state.inboxBadgeSeq || 0) + 1);
    try {
      const res = await send('getInboxSummary');
      if (sequence !== inboxLoadSequence) return;
      const disconnected = res.connected === false;
      elements.copyInboxAddressBtn.disabled = !res.address || disconnected;
      if (elements.inboxAddressText) {
        elements.inboxAddressText.textContent = disconnected
          ? 'Connect Linear Jobs to see your apply address.'
          : res.address || 'Set up your apply address in Linear Jobs.';
      }
      const unreadCount = Math.max(0, Number(res.unreadCount || 0));
      if (elements.inboxUnreadBadge && badgeSeq === state.inboxBadgeSeq) {
        elements.inboxUnreadBadge.textContent = disconnected ? 'Unpaired' : `${unreadCount} unread`;
        elements.inboxUnreadBadge.className = `pill ${unreadCount > 0 ? 'saved' : ''}`;
      }
      if (badgeSeq === state.inboxBadgeSeq) {
        const showStrip = !disconnected && unreadCount > 0;
        if (elements.trackInboxStrip) elements.trackInboxStrip.hidden = !showStrip;
        if (elements.trackInboxUnreadBadge) {
          elements.trackInboxUnreadBadge.hidden = !showStrip;
          elements.trackInboxUnreadBadge.textContent = String(unreadCount);
        }
      }
      const items = Array.isArray(res.items) ? res.items : [];
      const nextItems = JSON.stringify(items.slice(0, 5));
      if (renderedInboxItems === nextItems) return;
      renderedInboxItems = nextItems;
      elements.inboxItemsList.replaceChildren();
      for (const item of items.slice(0, 5)) {
        const li = document.createElement('li');
        li.className = 'list-row';
        const left = document.createElement('span');
        left.textContent = cleanText(item.subject || item.fromAddress || 'Verification message', 72);
        const actions = document.createElement('div');
        actions.className = 'btn-row';
        // The server could not tie this email to the employer: show the code
        // with a warning, and never a one-click link.
        const unverifiedSender = item.senderVerified !== true;
        if (unverifiedSender && item.code) {
          const warning = document.createElement('span');
          warning.className = 'pill warn';
          warning.textContent = 'Unverified sender — check before using';
          actions.append(warning);
        }
        if (item.code) {
          const codeChip = document.createElement('span');
          codeChip.className = 'code-chip';
          codeChip.textContent = item.code;
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'btn btn-sm';
          copyBtn.textContent = 'Copy code';
          copyBtn.addEventListener('click', () => copy(item.code, 'Verification code copied.'));
          actions.append(codeChip, copyBtn);
        }
        if (item.verificationLink && !unverifiedSender) {
          let safeVerificationUrl = '';
          try {
            const parsedLink = new URL(String(item.verificationLink));
            if (parsedLink.protocol === 'https:') safeVerificationUrl = parsedLink.href;
          } catch {
            // Reject malformed or non-HTTPS links.
          }
          if (safeVerificationUrl) {
            const openBtn = document.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'btn btn-sm';
            openBtn.textContent = 'Verify';
            openBtn.addEventListener('click', () => {
              extensionApi.tabs.create({ url: safeVerificationUrl });
            });
            actions.append(openBtn);
          }
        }
        li.append(left, actions);
        elements.inboxItemsList.append(li);
      }
    } catch {
      if (sequence !== inboxLoadSequence) return;
      renderedInboxItems = null;
      elements.inboxItemsList.replaceChildren();
      elements.copyInboxAddressBtn.disabled = true;
      if (elements.inboxUnreadBadge && badgeSeq === state.inboxBadgeSeq) {
        elements.inboxUnreadBadge.textContent = 'Unavailable';
        elements.inboxUnreadBadge.className = 'pill';
      }
      if (badgeSeq === state.inboxBadgeSeq) {
        if (elements.trackInboxStrip) elements.trackInboxStrip.hidden = true;
        if (elements.trackInboxUnreadBadge) {
          elements.trackInboxUnreadBadge.hidden = true;
          elements.trackInboxUnreadBadge.textContent = '0';
        }
      }
      elements.inboxAddressText.textContent = 'Couldn’t load your inbox. Refresh to try again.';
    } finally {
      if (sequence === inboxLoadSequence) inboxPending = false;
    }
  }

  function pollLiveUpdates() {
    if (!state.settings?.connected || document.visibilityState === 'hidden') return;
    if (!inboxPending && (state.activeTab === 'apply' || state.activeTab === 'track')) {
      void loadInboxSummary();
    }
    ctx.getControllers?.().syncRecentStages?.().catch(() => {});
  }

  function setInboxPolling(enabled) {
    if (!enabled && inboxTimer !== undefined) {
      clearInterval(inboxTimer);
      inboxTimer = undefined;
    } else if (enabled && inboxTimer === undefined && typeof setInterval === 'function') {
      inboxTimer = setInterval(pollLiveUpdates, 2000);
    }
  }

  function syncInboxPolling() {
    setInboxPolling(
      state.settings?.connected && document.visibilityState !== 'hidden' &&
        (state.activeTab === 'track' || state.activeTab === 'apply' || state.activeTab === 'job'),
    );
  }

  function bindApplyEvents() {
    finish?.bind();
    runner.bindRunnerEvents();
    document.addEventListener?.('visibilitychange', () => {
      syncInboxPolling();
      if (inboxTimer !== undefined) pollLiveUpdates();
    });
    if (typeof window !== 'undefined') {
      window.addEventListener?.('pagehide', () => setInboxPolling(false));
      window.addEventListener?.('pageshow', syncInboxPolling);
    }
    elements.setActiveResumeBtn?.addEventListener('click', () =>
      withBusy('Switching active résumé…', async () => {
        const resumeId = resumeInUse(state);
        if (!resumeId) throw new Error('Choose a résumé variant first.');
        const res = await send('setActiveResume', { resumeId });
        const main = resumeFields(resumeId);
        state.activeResumeId = res.activeResumeId || main.resumeId;
        state.activeResumeVariantId = res.activeResumeVariantId || main.resumeVariantId || '';
        if (res.mainResume && state.bootstrap) state.bootstrap.mainResume = res.mainResume;
        if (state.job && state.catalog) renderCatalogAndFit(state.catalog, state.job, { force: true });
        await loadResumes().catch(() => {});
        return { message: 'Main résumé updated and synced across Job Companion and Linear Jobs.', kind: 'ok' };
      }),
    );

    elements.downloadResumePdfBtn?.addEventListener('click', () => triggerResumeDownload('pdf'));
    elements.downloadResumeDocxBtn?.addEventListener('click', () => triggerResumeDownload('docx'));

    elements.tailorResumeBtn?.addEventListener('click', () => {
      const { resumeId } = resumeFields(resumeInUse(state));
      openApp(resumeId ? `/resumes?view=editor&resume=${encodeURIComponent(resumeId)}` : '/resumes');
    });

    elements.runAtsScoreBtn?.addEventListener('click', () =>
      withBusy('Scoring JD against your active résumé…', async () => {
        if (!state.job) throw new Error('Inspect a job page first.');
        const res = await send('scoreAts', {
          job: state.job,
          resumeId: resumeInUse(state),
        });
        const raw = res.overallScore ?? res.score;
        if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) {
          throw new Error(
            res.reason ||
              'Linear Jobs could not score this posting. Connect your account or open a posting that lists its skills.',
          );
        }
        const score = Math.round(Number(raw));
        const source = kit.fitScoreSource(res);
        const estimate = source.estimate;
        // An offline estimate sits beside the Linear Jobs score; it never replaces it.
        if (estimate) {
          state.matchEstimate = score;
        } else {
          state.matchScore = score;
          state.matchScoreTitle = source.title;
          state.matchVerdict = cleanText(res.verdict, 24);
          state.matchEstimate = null;
          state.atsScored = true;
          const optText = cleanText(
            elements.applyResumeSelect?.selectedOptions?.[0]?.textContent || '',
            64,
          )
            .replace(/^↳\s*/, '')
            .replace(/\s*\((Active|Default)\)\s*$/i, '')
            .trim();
          state.matchResumeLabel = optText || 'Selected résumé';
        }
        state.atsEstimate = estimate;
        elements.atsScoreBadge.textContent = estimate
          ? `${score}% · ${source.label}`
          : `${score}% · ${res.verdict || 'Scored'}`;
        elements.atsScoreBadge.title = source.title;
        elements.atsScoreBadge.className = `pill ${score >= 75 ? 'good' : score >= 50 ? 'warn' : 'danger'}`;
        elements.atsScoreSummary.textContent =
          res.summary ||
          (estimate
            ? `Estimated from the skills on your profile (${(res.matchedKeywords || []).length} matched, ${(res.missingKeywords || []).length} missing). The Linear Jobs ATS score was unavailable.`
            : `Matched ${(res.matchedKeywords || []).length} keywords · ${(res.missingKeywords || []).length} gaps (${res.source || 'server'}).`);

        elements.atsMatchedList.replaceChildren();
        for (const kw of (res.matchedKeywords || []).slice(0, 12)) {
          const chip = document.createElement('span');
          chip.className = 'skill matched';
          chip.textContent = kw;
          elements.atsMatchedList.append(chip);
        }
        elements.atsMissingList.replaceChildren();
        for (const kw of (res.missingKeywords || []).slice(0, 12)) {
          const chip = document.createElement('span');
          chip.className = 'skill missing';
          chip.textContent = kw;
          elements.atsMissingList.append(chip);
        }
        elements.atsSuggestionsList.replaceChildren();
        for (const tip of (res.suggestions || []).slice(0, 4)) {
          const li = document.createElement('li');
          li.className = 'list-row';
          li.textContent = cleanText(tip, 220);
          elements.atsSuggestionsList.append(li);
        }
        renderInsights(state.job);
        return {
          message: estimate
            ? `${source.label}: ${score}%.`
            : `ATS score: ${score}% (${res.verdict || 'complete'}).`,
          kind: 'ok',
        };
      }),
    );

    elements.refreshInboxBtn?.addEventListener('click', () => {
      void loadInboxSummary();
    });
    elements.copyInboxAddressBtn?.addEventListener('click', async () => {
      const addr = elements.inboxAddressText?.textContent?.trim();
      if (addr && addr.includes('@')) await copy(addr, 'Apply-Inbox address copied.');
    });

    elements.previewFillBtn?.addEventListener('click', () =>
      withBusy('Checking the application form…', async () => {
        await requestOrigins([state.settings.apiBase, ...(state.job?.embeddedAtsOrigins || [])]);
        const res = await send('previewAutofill');
        finish?.render(res.report);
        const preview = Array.isArray(res.preview) ? res.preview : [];
        state.autofillPreview = { tabId: res.tabId, tabUrl: res.tabUrl, fields: preview };
        elements.autofillPreviewMeta.textContent = preview.length
          ? `${preview.length} field${preview.length === 1 ? '' : 's'} ready${res.provider ? ` (${res.provider})` : ''}. Uncheck any field you want to skip.`
          : 'No empty matching application fields were detected on this page.';
        elements.autofillPreviewList.replaceChildren();
        preview.forEach((item, idx) => {
          const row = document.createElement('label');
          row.className = 'preview-row';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = true;
          cb.id = `preview-cb-${idx}`;
          const copy = document.createElement('div');
          copy.className = 'preview-row-copy';
          const strong = document.createElement('strong');
          strong.textContent = `${item.label} (${item.strategy})`;
          const span = document.createElement('span');
          span.textContent = `→ ${cleanText(item.nextValue, 110)}`;
          copy.append(strong, span);
          row.append(cb, copy);
          elements.autofillPreviewList.append(row);
        });
        ctx.openModal(elements.autofillPreviewDialog);
        return {
          message: preview.length
            ? `Dry-run matched ${preview.length} field${preview.length === 1 ? '' : 's'}.`
            : 'No empty matching fields found.',
          kind: preview.length ? 'ok' : 'warn',
        };
      }),
    );

    elements.closePreviewDialogBtn?.addEventListener('click', () =>
      ctx.closeModal(elements.autofillPreviewDialog),
    );

    elements.selectAllPreviewBtn?.addEventListener('click', () => {
      const boxes = elements.autofillPreviewList?.children || [];
      let anyUnchecked = false;
      for (const row of boxes) {
        const cb = row.children?.[0];
        if (cb && !cb.checked) anyUnchecked = true;
      }
      for (const row of boxes) {
        const cb = row.children?.[0];
        if (cb) cb.checked = anyUnchecked;
      }
    });

    elements.confirmPreviewFillBtn?.addEventListener('click', async () => {
      const preview = state.autofillPreview;
      state.autofillPreview = null;
      const boxes = elements.autofillPreviewList.querySelectorAll('input[type="checkbox"]');
      const fields = preview?.fields
        .filter((_, index) => boxes[index]?.checked)
        .map(({ key, documentId, pageUrl }) => ({ key, documentId, pageUrl }));
      ctx.closeModal(elements.autofillPreviewDialog);
      if (!fields?.length) {
        setStatus('No fields selected for autofill.', 'warn');
        return;
      }
      await withBusy('Filling selected fields…', async () => {
        const res = await send('fillSelected', {
          tabId: preview.tabId,
          tabUrl: preview.tabUrl,
          fields,
        });
        finish?.render(res.report);
        const message = `Filled ${res.count || 0} selected field${res.count === 1 ? '' : 's'}.`;
        return res.skipped
          ? { message: `${message} Open a new preview for forms that changed.`, kind: 'warn' }
          : { message, kind: 'ok' };
      });
    });

    elements.undoFillBtn?.addEventListener('click', () =>
      withBusy('Reverting last autofill…', async () => {
        const res = await send('undoAutofill');
        const kept = res.left
          ? `${res.left} dropdown choice${res.left === 1 ? '' : 's'} could not be cleared. Change ${res.left === 1 ? 'it' : 'them'} on the page.`
          : '';
        const reverted =
          res.restored > 0
            ? `Reverted ${res.restored} autofilled field${res.restored === 1 ? '' : 's'}.`
            : '';
        return {
          message: [reverted, kept].filter(Boolean).join(' ') || 'Nothing to undo on this page.',
          kind: reverted && !kept ? 'ok' : 'warn',
        };
      }),
    );

    elements.highlightJdBtn?.addEventListener('click', () =>
      withBusy('Looking for skills on the page…', async () => {
        if (state.job?.url) await requestOrigins([state.job.url]);
        const res = await send('toggleHighlightKeywords', { job: state.job });
        return {
          message: res.highlighted
            ? `Highlighted ${res.count || 0} skill and policy term${res.count === 1 ? '' : 's'} on the page.`
            : res.cleared
              ? 'Highlights removed.'
              : 'No skills to highlight on this page.',
          kind: res.highlighted || res.cleared ? 'ok' : 'warn',
        };
      }),
    );

  }

  return {
    loadResumes,
    triggerResumeDownload,
    loadInboxSummary,
    syncInboxPolling,
    renderAiApply: runner.renderAiApply,
    refreshAiApply: runner.refreshAiApply,
    stopAiApplyPoll: runner.stopAiApplyPoll,
    startAiApplyPoll: runner.startAiApplyPoll,
    bindApplyEvents,
  };
};
