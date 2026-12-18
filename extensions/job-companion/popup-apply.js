globalThis.LinearJobPopupApply = function createPopupApply(ctx) {
  const {
    extensionApi, kit, elements, state, AI_APPLY_ORIGIN, aiApplySetupPage,
    AI_APPLY_POLL_MS, SNIPPETS_KEY, MAX_SNIPPETS, send, withBusy, setStatus,
    openApp, writeClipboard, serviceBase, requestOrigins, renderInsights,
    renderCatalogAndFit, loadCatalogMatch, storageGet, storageSet,
    getSnippets, setSnippets, onRefreshInboxThreads,
  } = ctx;

  const finish = globalThis.LinearJobPopupFinish?.(ctx) || null;
  // Chrome's captureVisibleTab needs access to all sites for a background run tab.
  const AI_APPLY_PROOF_ORIGIN = '<all_urls>';
  let resumeLoadSequence = 0;
  let inboxLoadSequence = 0;
  let aiApplyBusy = false;
  let aiApplyPollTimer = null;

  function selectedResumeSelection() {
    const raw = String(state.resumeChoice || elements.resumeSelect?.value || state.activeResumeId || '').trim();
    if (!raw) return {};
    const [resumeId, resumeVariantId] = raw.includes('::') ? raw.split('::', 2) : [raw, ''];
    return {
      ...(resumeId ? { resumeId } : {}),
      ...(resumeVariantId ? { resumeVariantId } : {}),
    };
  }

  async function loadResumes() {
    const sequence = ++resumeLoadSequence;
    if (!state.settings.connected || !elements.resumeSelect) return;
    const res = await send('listResumes');
    if (sequence !== resumeLoadSequence) return;
    if (elements.resumeSummary) elements.resumeSummary.textContent = '';
    const items = Array.isArray(res.items) ? res.items : [];
    state.resumes = items;
    state.activeResumeId = res.activeResumeId || '';
    const activeVariantId = res.activeResumeVariantId || '';
    elements.resumeSelect.replaceChildren();
    if (!items.length) {
      state.resumeChoice = '';
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No uploaded résumés yet — create one in Linear Job';
      elements.resumeSelect.append(opt);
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
      opt.textContent = `${baseLabel}${isAct ? ' (Active)' : ''}`;
      if (isAct) {
        opt.selected = true;
        if (elements.resumeSummary) elements.resumeSummary.textContent = cleanText(baseLabel, 28);
      }
      elements.resumeSelect.append(opt);

      const variants = Array.isArray(item.variants) ? item.variants : [];
      for (const v of variants) {
        if (!v || !v.id) continue;
        const vOpt = document.createElement('option');
        vOpt.value = `${item.id}::${v.id}`;
        const vAct = item.id === state.activeResumeId && v.id === activeVariantId;
        const vTitle = cleanText(
          v.label || v.title || v.targetRole || v.jobCompany || v.targetCompany || 'Tailored Variant',
          68,
        );
        vOpt.textContent = `↳ ${vTitle}${vAct ? ' (Active)' : ''}`;
        if (vAct) {
          vOpt.selected = true;
          if (elements.resumeSummary) elements.resumeSummary.textContent = cleanText(vTitle, 28);
        }
        elements.resumeSelect.append(vOpt);
      }
    }
    // Keep the choice made in Jobs or in this panel when the list refreshes.
    if (state.resumeChoice) {
      const option = Array.from(elements.resumeSelect.options || []).find((o) => o.value === state.resumeChoice);
      if (option) {
        elements.resumeSelect.value = option.value;
        elements.resumeSummary.textContent = cleanText(option.textContent, 28);
      } else { state.resumeChoice = ''; }
    }
    globalThis.__applyStudio?.syncResumes?.();
  }

  async function triggerResumeDownload(format) {
    const resumeId = elements.resumeSelect?.value || state.activeResumeId;
    if (!resumeId) {
      setStatus('Select or upload a résumé in Linear Job first.', 'warn');
      return;
    }
    await withBusy(`Downloading ${format.toUpperCase()} résumé…`, async () => {
      const file = await send('downloadResumeFile', { resumeId, format });
      downloadBase64File(file.filename || `Resume.${format}`, file.base64, file.mimeType);
      return { message: `Downloaded ${file.filename || 'résumé'}.`, kind: 'ok' };
    });
  }

  async function maybeRefineWithBrowserPromptApi(draft, job, tone) {
    try {
      const lm = globalThis.LanguageModel;
      if (!lm || typeof lm.availability !== 'function' || typeof lm.create !== 'function') {
        return null;
      }
      const avail = await lm.availability();
      if (avail !== 'available') return null;
      const session = await lm.create({
        systemPrompt:
          'You write concise, credible, metric-grounded software engineering cover letters with zero clichés.',
      });
      try {
        const refined = await session.prompt(
          `Refine this ${tone} cover letter for ${job?.title || 'the role'} at ${job?.company || 'the company'} in under 190 words:\n\n${draft}`,
        );
        return typeof refined === 'string' && refined.trim() ? refined.trim() : null;
      } finally {
        session.destroy?.();
      }
    } catch {
      return null;
    }
  }

  function renderCounter(target, text, { targetWords = 0 } = {}) {
    if (!target) return;
    const { words, chars } = kit.wordStats(text);
    target.hidden = words === 0;
    target.textContent = targetWords
      ? `${words} / ${targetWords} words · ${chars} characters`
      : `${words} word${words === 1 ? '' : 's'} · ${chars} characters`;
    target.dataset.over = String(Boolean(targetWords && words > targetWords));
  }

  function updateWritingCounters() {
    renderCounter(elements.coverLetterCount, elements.coverLetterOutput?.value, {
      targetWords: elements.coverLetterTone?.value === 'concise' ? 150 : 0,
    });
    renderCounter(elements.answerCount, elements.answerDraftOutput?.value);
  }

  async function loadInboxSummary() {
    if (!elements.inboxItemsList) return;
    const sequence = ++inboxLoadSequence;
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
      if (elements.inboxUnreadBadge && badgeSeq === state.inboxBadgeSeq) {
        elements.inboxUnreadBadge.textContent = disconnected ? 'Unpaired' : `${res.unreadCount || 0} unread`;
        elements.inboxUnreadBadge.className = `pill ${res.unreadCount > 0 ? 'saved' : ''}`;
      }
      elements.inboxItemsList.replaceChildren();
      const items = Array.isArray(res.items) ? res.items : [];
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
          copyBtn.textContent = 'Copy OTP';
          copyBtn.addEventListener('click', async () => {
            await writeClipboard(item.code);
            setStatus(`Copied verification code ${item.code}.`, 'ok');
          });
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
      elements.inboxItemsList.replaceChildren();
      elements.copyInboxAddressBtn.disabled = true;
      if (elements.inboxUnreadBadge && badgeSeq === state.inboxBadgeSeq) {
        elements.inboxUnreadBadge.textContent = 'Unavailable';
        elements.inboxUnreadBadge.className = 'pill';
      }
      elements.inboxAddressText.textContent = 'Couldn’t load your inbox. Refresh to try again.';
    }
  }

  async function copySnippet(snippet, button) {
    await writeClipboard(snippet.value);
    setStatus(`Copied “${snippet.label}”.`, 'ok');
    if (button?.dataset) {
      button.dataset.copied = 'true';
      if (typeof setTimeout === 'function') setTimeout(() => (button.dataset.copied = 'false'), 1400);
    }
  }

  function renderSnippets() {
    const snippets = getSnippets();
    if (!elements.snippetsList) return;
    elements.snippetsList.replaceChildren();
    for (const snippet of snippets) {
      const li = document.createElement('li');
      li.className = 'snippet';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'snippet-copy';
      copy.title = 'Copy to clipboard';
      const label = document.createElement('strong');
      label.textContent = snippet.label;
      const value = document.createElement('span');
      value.textContent = snippet.value;
      const index = snippets.indexOf(snippet);
      if (index < 9) {
        const key = document.createElement('kbd');
        key.className = 'snippet-key';
        key.textContent = String(index + 1);
        key.title = `Alt+${index + 1}`;
        label.prepend?.(key);
      }
      copy.append(label, value);
      copy.addEventListener('click', () => copySnippet(snippet, copy).catch(() => {}));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn-icon-del';
      del.textContent = '×';
      del.setAttribute('aria-label', `Delete snippet ${snippet.label}`);
      del.addEventListener('click', () => {
        setSnippets(getSnippets().filter((item) => item.id !== snippet.id));
        saveSnippets().catch(() => {});
      });
      li.append(copy, del);
      elements.snippetsList.append(li);
    }
    if (elements.snippetsCount)
      elements.snippetsCount.textContent = snippets.length ? String(snippets.length) : '';
    if (elements.snippetsEmpty) elements.snippetsEmpty.hidden = snippets.length > 0;
    if (elements.snippetsKeyHint) elements.snippetsKeyHint.hidden = snippets.length === 0;
    const taken = new Set(snippets.map((item) => item.label.toLowerCase()));
    for (const chip of elements.snippetSuggestions?.children || []) {
      chip.hidden = taken.has(String(chip.dataset?.snippet || '').toLowerCase());
    }
  }

  async function saveSnippets() {
    await storageSet({ [SNIPPETS_KEY]: getSnippets() });
    renderSnippets();
  }

  async function loadSnippets() {
    const stored = await storageGet(SNIPPETS_KEY);
    const list = Array.isArray(stored?.[SNIPPETS_KEY]) ? stored[SNIPPETS_KEY] : [];
    setSnippets(
      list
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          id: cleanText(item.id, 40) || `s${Math.random().toString(36).slice(2, 10)}`,
          label: cleanText(item.label, 40),
          value: String(item.value || '').slice(0, 600),
        }))
        .filter((item) => item.label && item.value)
        .slice(0, MAX_SNIPPETS),
    );
    renderSnippets();
  }

  async function addSnippet() {
    const snippets = getSnippets();
    const label = cleanText(elements.snippetLabelInput.value, 40);
    const value = String(elements.snippetValueInput.value || '')
      .trim()
      .slice(0, 600);
    if (!label || !value) {
      setStatus('Add a name and the text to copy.', 'warn');
      (!label ? elements.snippetLabelInput : elements.snippetValueInput).focus();
      return;
    }
    if (snippets.length >= MAX_SNIPPETS) {
      setStatus(`Keep up to ${MAX_SNIPPETS} snippets. Delete one first.`, 'warn');
      return;
    }
    const existing = snippets.find((item) => item.label.toLowerCase() === label.toLowerCase());
    if (existing) existing.value = value;
    else snippets.push({ id: `s${Date.now().toString(36)}`, label, value });
    setSnippets(snippets);
    elements.snippetLabelInput.value = '';
    elements.snippetValueInput.value = '';
    await saveSnippets();
    setStatus(existing ? `Updated “${label}”.` : `Saved “${label}”.`, 'ok');
    elements.snippetLabelInput.focus();
  }

  function aiApplyStageFor(stepKind) {
    const s = String(stepKind || '').toLowerCase();
    if (s === 'confirm' || s === 'submitted') return { index: 5, label: 'Submitted' };
    if (s === 'submit' || s === 'review' || s === 'proof') return { index: 4, label: 'Review' };
    if (s === 'fill' || s === 'resume' || s === 'answer' || s === 'questions' || s === 'next') {
      return { index: 3, label: 'Fill' };
    }
    if (s === 'account' || s === 'signin' || s === 'signup' || s === 'verify' || s === 'verification') {
      return { index: 2, label: 'Sign in' };
    }
    return { index: 1, label: 'Open' };
  }

  function aiApplyStepTag(step) {
    const s = String(step || '').toLowerCase();
    if (s === 'confirm' || s === 'submitted') return 'SENT';
    if (s === 'submit' || s === 'review') return 'REVIEW';
    if (s === 'fill' || s === 'resume' || s === 'answer') return 'FILL';
    if (s === 'verify' || s === 'verification') return '2FA';
    if (s === 'account' || s === 'signin' || s === 'signup') return 'AUTH';
    if (s === 'error' || s === 'failed' || s === 'captcha') return 'ERR';
    if (s === 'needs_user') return 'USER';
    return cleanText(step, 8).toUpperCase() || 'STEP';
  }

  function renderAiApply(ai) {
    if (!elements.aiApplyToggle) return;
    state.aiApply = ai && typeof ai === 'object' ? ai : null;
    const current = state.aiApply;
    const proLocked = current?.status?.entitled === false || current?.pauseReason === 'pro';
    const on = Boolean(current?.enabled) && !proLocked;
    const label = aiApplyStateLabel(current);
    elements.runnerSummary.textContent = current?.active ? 'Running' : proLocked ? 'Pro' :
      label.tone === 'warn' ? 'Needs attention' : on ? 'On' : 'Off';
    elements.aiApplyState.textContent = label.text;
    elements.aiApplyState.className = `ai-apply-state${label.tone ? ` ${label.tone}` : ''}`;
    elements.aiApplyToggle.dataset.locked = String(proLocked);
    elements.aiApplyToggle.setAttribute('aria-label', proLocked ? 'Upgrade to Pro' : 'AI Apply');
    elements.aiApplyToggle.setAttribute('aria-checked', String(on));
    elements.aiApplyToggle.textContent = proLocked ? 'Upgrade to Pro' : on ? 'Turn off' : 'Turn on';
    elements.aiApplyToggle.disabled =
      aiApplyBusy || (!proLocked && !on && current?.connected === false);
    if (elements.aiApplyProofToggle) {
      const proof = current?.proofScreenshots === true && current?.proofPermission === true;
      elements.aiApplyProofToggle.setAttribute('aria-checked', String(proof));
      elements.aiApplyProofToggle.textContent = proof ? 'On' : 'Off';
      elements.aiApplyProofToggle.disabled = aiApplyBusy;
    }
    if (elements.aiApplyRunNowBtn) {
      elements.aiApplyRunNowBtn.disabled =
        aiApplyBusy ||
        proLocked ||
        !on ||
        current?.connected !== true ||
        current?.status?.enabled === false ||
        Boolean(current?.active);
    }
    const active = current?.active;
    elements.aiApplyRun.hidden = !active;
    elements.aiApplyRun.textContent = active
      ? `${cleanText(active.title, 120)} at ${cleanText(active.company, 120)}: ${cleanText(active.step, 160) || 'Working…'}`
      : '';
    if (elements.aiApplyStageMeter) {
      elements.aiApplyStageMeter.hidden = !active;
      if (active) {
        const stage = aiApplyStageFor(active.stepKind);
        if (elements.aiApplyStageLabel) {
          elements.aiApplyStageLabel.textContent = `Step ${stage.index}/5 · ${stage.label}`;
        }
        if (elements.aiApplyStageMeta) {
          const filled = Math.max(0, Number(active.filledCount) || 0);
          elements.aiApplyStageMeta.textContent = filled > 0 ? `${filled} field${filled === 1 ? '' : 's'}` : '';
        }
        const segs = elements.aiApplyStageBars?.children || [];
        for (let i = 0; i < segs.length; i += 1) {
          if (segs[i]?.dataset) segs[i].dataset.active = String(i < stage.index);
        }
      }
    }
    const parts = [];
    const status = current?.status;
    if (status) {
      const queued = Math.max(0, Number(status.queued) || 0);
      const needsUser = Math.max(0, Number(status.needsUser) || 0);
      parts.push(`${queued} queued`);
      if (needsUser) parts.push(`${needsUser} need${needsUser === 1 ? 's' : ''} you`);
      parts.push(
        status.mode === 'auto'
          ? 'Auto mode'
          : status.mode === 'hybrid'
            ? 'Hybrid mode'
            : 'Manual mode',
      );
    }
    if (!active && current?.last?.title) {
      const outcome = AI_APPLY_OUTCOMES[current.last.outcome] || cleanText(current.last.outcome, 24);
      parts.push(`Last: ${cleanText(current.last.title, 80)} (${outcome})`);
    }
    elements.aiApplyQueue.textContent = parts.join(' · ');
    if (elements.aiApplyChip) {
      elements.aiApplyChip.hidden = !active;
      elements.aiApplyChip.dataset.active = String(Boolean(active));
      elements.aiApplyChip.textContent = 'AI';
      elements.aiApplyChip.title = active ? 'AI Apply is applying now' : 'AI Apply is on';
    }
    const needsYou = Math.max(0, Number(status?.needsUser) || 0);
    if (elements.aiApplyNeedsJump) {
      elements.aiApplyNeedsJump.hidden = needsYou === 0;
      if (elements.aiApplyNeedsText && needsYou > 0) {
        elements.aiApplyNeedsText.textContent = `${needsYou} run${needsYou === 1 ? '' : 's'} need${needsYou === 1 ? 's' : ''} your input`;
      }
    }
    if (elements.applyTabBadge) {
      elements.applyTabBadge.hidden = needsYou === 0;
      elements.applyTabBadge.textContent = String(needsYou);
      elements.applyTabBadge.title = `${needsYou} AI Apply run${needsYou === 1 ? '' : 's'} need you`;
    }

    if (elements.aiApplyTimeline) {
      elements.aiApplyTimeline.replaceChildren();
      const events = Array.isArray(current?.recentEvents)
        ? current.recentEvents.slice(-8).reverse()
        : [];
      for (const ev of events) {
        const li = document.createElement('li');
        li.className = 'list-row mission-log-row';
        const tag = document.createElement('span');
        tag.className = 'mission-tag';
        tag.textContent = aiApplyStepTag(ev.step);
        const span = document.createElement('span');
        span.className = 'mission-log-detail';
        span.textContent = cleanText(ev.detail || ev.title, 96);
        li.append(tag, span);
        elements.aiApplyTimeline.append(li);
      }
    }
  }

  async function refreshAiApply(refresh = false) {
    try {
      let ai = await send('aiApply:getState', { refresh });
      // Access to all sites was taken back in Chrome: the proof switch follows it.
      if (ai?.proofScreenshots === true && ai.proofPermission === false) {
        ai = await send('aiApply:setProofScreenshots', { enabled: false });
      }
      renderAiApply(ai);
    } catch {
      renderAiApply(state.aiApply);
    }
  }

  function stopAiApplyPoll() {
    if (aiApplyPollTimer !== null && typeof clearInterval === 'function') {
      clearInterval(aiApplyPollTimer);
      aiApplyPollTimer = null;
    }
  }

  function startAiApplyPoll() {
    let aiApplyPollInFlight = false;
    stopAiApplyPoll();
    if (typeof setInterval === 'function') {
      aiApplyPollTimer = setInterval(() => {
        if (aiApplyPollInFlight || document.visibilityState === 'hidden') return;
        aiApplyPollInFlight = true;
        Promise.resolve(refreshAiApply(false)).finally(() => {
          aiApplyPollInFlight = false;
        });
      }, AI_APPLY_POLL_MS);
    }
  }

  function bindApplyEvents() {
    finish?.bind();
    elements.resumeSelect.addEventListener('change', () => {
      state.resumeChoice = elements.resumeSelect.value;
      elements.resumeSummary.textContent = cleanText(elements.resumeSelect.selectedOptions?.[0]?.textContent, 28);
      globalThis.__applyStudio?.syncResumes?.();
    });
    elements.setActiveResumeBtn?.addEventListener('click', () =>
      withBusy('Switching active résumé…', async () => {
        const resumeId = elements.resumeSelect?.value;
        if (!resumeId) throw new Error('Choose a résumé variant first.');
        const res = await send('setActiveResume', { resumeId });
        state.activeResumeId = res.activeResumeId || resumeId;
        if (state.job && state.catalog) renderCatalogAndFit(state.catalog, state.job, { force: true });
        await loadResumes().catch(() => {});
        return { message: 'Active résumé updated across autofill and AI Apply.', kind: 'ok' };
      }),
    );

    elements.downloadResumePdfBtn?.addEventListener('click', () => triggerResumeDownload('pdf'));
    elements.downloadResumeDocxBtn?.addEventListener('click', () => triggerResumeDownload('docx'));

    elements.tailorResumeBtn?.addEventListener('click', () => {
      const resumeId = (elements.resumeSelect?.value || state.activeResumeId || '').split('::')[0];
      openApp(resumeId ? `/resumes?view=editor&resume=${encodeURIComponent(resumeId)}` : '/resumes');
    });

    elements.runAtsScoreBtn?.addEventListener('click', () =>
      withBusy('Scoring JD against your active résumé…', async () => {
        if (!state.job) throw new Error('Inspect a job page first.');
        const res = await send('scoreAts', {
          job: state.job,
          resumeId: elements.resumeSelect?.value || state.activeResumeId,
        });
        const raw = res.overallScore ?? res.score;
        if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) {
          throw new Error(
            res.reason ||
              'Linear Job could not score this posting. Connect your account or open a posting that lists its skills.',
          );
        }
        const score = Math.round(Number(raw));
        const source = kit.fitScoreSource(res);
        const estimate = source.estimate;
        // An offline estimate sits beside the Linear Job score; it never replaces it.
        if (estimate) {
          state.matchEstimate = score;
        } else {
          state.matchScore = score;
          state.matchScoreTitle = source.title;
          state.matchVerdict = cleanText(res.verdict, 24);
          state.matchEstimate = null;
          state.atsScored = true;
          const optText = cleanText(
            elements.resumeSelect?.selectedOptions?.[0]?.textContent || '',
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
            ? `Estimated from the skills on your profile (${(res.matchedKeywords || []).length} matched, ${(res.missingKeywords || []).length} missing). The Linear Job ATS score was unavailable.`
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

    elements.generateCoverLetterBtn?.addEventListener('click', () =>
      withBusy('Generating tailored cover letter…', async () => {
        if (!state.job) throw new Error('Inspect a job page first.');
        const tone = elements.coverLetterTone?.value || 'confident';
        const res = await send('generateCoverLetter', {
          job: state.job,
          tone,
          resumeId: elements.resumeSelect?.value || state.activeResumeId,
        });
        let content = res.content || '';
        let sourceLabel = res.source || 'server';
        if (sourceLabel === 'template-fallback') {
          const localAi = await maybeRefineWithBrowserPromptApi(content, state.job, tone);
          if (localAi) {
            content = localAi;
            sourceLabel = 'chrome-ai';
          }
        }
        elements.coverLetterOutput.value = content;
        finish?.coverLetterWritten();
        updateWritingCounters();
        if (elements.coverLetterSourceBadge) {
          elements.coverLetterSourceBadge.hidden = false;
          elements.coverLetterSourceBadge.textContent = sourceLabel;
        }
        return { message: 'Cover letter ready and synced.', kind: 'ok' };
      }),
    );

    elements.copyCoverLetterBtn?.addEventListener('click', async () => {
      const text = elements.coverLetterOutput?.value?.trim();
      if (!text) {
        setStatus('Generate or type a cover letter first.', 'warn');
        return;
      }
      await writeClipboard(text);
      setStatus('Cover letter copied to clipboard.', 'ok');
    });

    elements.suggestAnswerBtn?.addEventListener('click', () =>
      withBusy('Drafting screening answer…', async () => {
        const question = elements.answerQuestionInput?.value?.trim();
        if (!question) throw new Error('Enter a screening question to draft an answer.');
        const res = await send('suggestAnswer', { question, job: state.job || {} });
        if (!res.answer) throw new Error('No grounded answer is available. Enter your own answer.');
        elements.answerDraftOutput.value = res.answer || '';
        updateWritingCounters();
        if (elements.answerSourceBadge) {
          elements.answerSourceBadge.hidden = false;
          elements.answerSourceBadge.textContent = res.source || 'vault';
        }
        return { message: `Answer drafted (${res.source || 'vault'}).`, kind: 'ok' };
      }),
    );

    elements.copyAnswerBtn?.addEventListener('click', async () => {
      const text = elements.answerDraftOutput?.value?.trim();
      if (!text) return;
      await writeClipboard(text);
      setStatus('Answer copied to clipboard.', 'ok');
    });

    elements.saveAnswerLibraryBtn?.addEventListener('click', () =>
      withBusy('Saving Q&A to your Linear Job vault…', async () => {
        const question = elements.answerQuestionInput?.value?.trim();
        const answer = elements.answerDraftOutput?.value?.trim();
        if (!question || !answer) throw new Error('Both question and answer are required.');
        await send('saveAnswer', { question, answer, category: 'screening' });
        return { message: 'Saved to your Linear Job Answer Library.', kind: 'ok' };
      }),
    );

    elements.refreshInboxBtn?.addEventListener('click', () => {
      void loadInboxSummary();
      void onRefreshInboxThreads?.();
    });
    elements.copyInboxAddressBtn?.addEventListener('click', async () => {
      const addr = elements.inboxAddressText?.textContent?.trim();
      if (addr && addr.includes('@')) {
        await writeClipboard(addr);
        setStatus('Apply-Inbox address copied.', 'ok');
      }
    });

    for (const id of ['coverLetterOutput', 'answerDraftOutput', 'coverLetterTone']) {
      elements[id]?.addEventListener(
        id === 'coverLetterTone' ? 'change' : 'input',
        updateWritingCounters,
      );
    }

    elements.downloadCoverLetterBtn?.addEventListener('click', () => {
      const text = elements.coverLetterOutput?.value?.trim();
      if (!text) {
        setStatus('Generate or paste a cover letter first.', 'warn');
        return;
      }
      const name = [fileSlug(state.job?.company), fileSlug(state.job?.title), 'cover-letter']
        .filter(Boolean)
        .join('-');
      downloadFile(`${name}.txt`, `${text}\n`, 'text/plain');
      setStatus('Cover letter downloaded.', 'ok');
    });

    elements.addSnippetBtn?.addEventListener('click', () => addSnippet().catch(() => {}));
    elements.snippetValueInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        addSnippet().catch(() => {});
      }
    });
    elements.snippetLabelInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        elements.snippetValueInput.focus();
      }
    });
    elements.snippetSuggestions?.addEventListener('click', (event) => {
      const chip = event.target.closest?.('[data-snippet]');
      if (!chip) return;
      elements.snippetLabelInput.value = chip.dataset.snippet;
      elements.snippetValueInput.focus();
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
        const message = `Filled ${res.count || 0} selected fields.`;
        return res.skipped
          ? { message: `${message} Open a new preview for forms that changed.`, kind: 'warn' }
          : { message, kind: 'ok' };
      });
    });

    elements.undoFillBtn?.addEventListener('click', () =>
      withBusy('Reverting last autofill…', async () => {
        const res = await send('undoAutofill');
        return {
          message:
            res.restored > 0
              ? `Reverted ${res.restored} autofilled field${res.restored === 1 ? '' : 's'}.`
              : 'Nothing to undo on this page.',
          kind: res.restored > 0 ? 'ok' : 'warn',
        };
      }),
    );

    elements.highlightJdBtn?.addEventListener('click', () =>
      withBusy('Toggling in-page JD skill highlighter…', async () => {
        if (state.job?.url) await requestOrigins([state.job.url]);
        const res = await send('toggleHighlightKeywords', { job: state.job });
        return {
          message: res.highlighted
            ? `Highlighted ${res.count || 0} skill & policy terms on the page.`
            : 'Cleared JD highlights.',
          kind: 'ok',
        };
      }),
    );

    elements.aiApplyToggle?.addEventListener('click', async () => {
      if (aiApplyBusy) return;
      if (state.aiApply?.status?.entitled === false || state.aiApply?.pauseReason === 'pro') {
        const appBase = serviceBase(state.settings.appBase).replace(/\/jobs\/?$/, '');
        await extensionApi.tabs.create({ url: `${appBase}/pricing` });
        return;
      }
      const turningOn = !state.aiApply?.enabled;
      if (turningOn && state.aiApply?.pauseReason === 'scope') {
        setStatus(aiApplyStateLabel(state.aiApply).text, 'warn');
        return;
      }
      aiApplyBusy = true;
      elements.aiApplyToggle.disabled = true;
      try {
        if (turningOn && !state.aiApply?.permission && !aiApplySetupPage) {
          await extensionApi.tabs.create({
            url: extensionApi.runtime.getURL('popup.html?setup=ai-apply'),
          });
          setStatus('Finish enabling AI Apply in the setup tab.', 'ok');
          return;
        }
        if (turningOn) {
          const granted = await extensionApi.permissions.request({ origins: [AI_APPLY_ORIGIN] });
          if (!granted)
            throw new Error('AI Apply needs access to HTTPS sites to open employer apply pages.');
        }
        const result = await send('aiApply:setEnabled', { enabled: turningOn });
        renderAiApply(result);
        setStatus(
          turningOn
            ? 'AI Apply is on. Queued jobs open in a background tab and are submitted for you.'
            : 'AI Apply is off.',
          'ok',
        );
      } catch (error) {
        setStatus(error?.message || String(error), 'err');
      } finally {
        aiApplyBusy = false;
        renderAiApply(state.aiApply);
      }
    });

    elements.aiApplyProofToggle?.addEventListener('click', async () => {
      if (aiApplyBusy) return;
      const turningOn = elements.aiApplyProofToggle.getAttribute('aria-checked') !== 'true';
      aiApplyBusy = true;
      elements.aiApplyProofToggle.disabled = true;
      try {
        // Asked straight from the click: Chrome shows the prompt only inside the gesture.
        if (turningOn && !(await extensionApi.permissions.request({ origins: [AI_APPLY_PROOF_ORIGIN] }))) {
          setStatus('Proof screenshots stay off: Chrome needs access to all sites to capture the AI Apply tab.', 'warn');
          return;
        }
        renderAiApply(await send('aiApply:setProofScreenshots', { enabled: turningOn }));
        setStatus(
          turningOn
            ? 'AI Apply will save screenshots of the review and confirmation pages as proof.'
            : 'Proof screenshots are off.',
          'ok',
        );
      } catch (error) {
        setStatus(error?.message || String(error), 'err');
      } finally {
        aiApplyBusy = false;
        renderAiApply(state.aiApply);
      }
    });

    elements.aiApplyRunNowBtn?.addEventListener('click', async () => {
      if (
        aiApplyBusy ||
        !state.aiApply?.enabled ||
        state.aiApply?.connected !== true ||
        state.aiApply?.status?.enabled === false ||
        state.aiApply?.active
      )
        return;
      aiApplyBusy = true;
      renderAiApply(state.aiApply);
      try {
        const granted = await extensionApi.permissions.request({ origins: [AI_APPLY_ORIGIN] });
        if (!granted) {
          setStatus('AI Apply needs access to HTTPS sites to run queued jobs.', 'err');
          return;
        }
        const res = await send('aiApply:runNow');
        renderAiApply(res);
        setStatus('Triggered AI Apply runner tick.', 'ok');
      } catch (error) {
        setStatus(error?.message || String(error), 'err');
      } finally {
        aiApplyBusy = false;
        renderAiApply(state.aiApply);
      }
    });

    elements.aiApplyOpen?.addEventListener('click', async () => {
      try {
        const url = state.aiApply?.appUrl || `${serviceBase(state.settings.appBase)}/apply/ai`;
        await extensionApi.tabs.create({ url: serviceBase(url) });
      } catch (error) {
        setStatus(error?.message || String(error), 'err');
      }
    });

    elements.aiApplyFocusNeedsBtn?.addEventListener('click', async () => {
      try {
        const res = await send('aiApply:focusNeedsUser');
        if (res?.focused) {
          setStatus('Focused the tab waiting for your input.', 'ok');
          return;
        }
        const url = res?.appUrl || state.aiApply?.appUrl || `${serviceBase(state.settings.appBase)}/apply/ai`;
        await extensionApi.tabs.create({ url: serviceBase(url) });
      } catch (error) {
        setStatus(error?.message || String(error), 'err');
      }
    });
  }

  return {
    selectedResumeSelection,
    loadResumes,
    triggerResumeDownload,
    maybeRefineWithBrowserPromptApi,
    renderCounter,
    updateWritingCounters,
    loadInboxSummary,
    copySnippet,
    renderSnippets,
    saveSnippets,
    loadSnippets,
    addSnippet,
    renderAiApply,
    refreshAiApply,
    stopAiApplyPoll,
    startAiApplyPoll,
    bindApplyEvents,
  };
};
