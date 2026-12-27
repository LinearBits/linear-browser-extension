globalThis.LinearJobPopupApplyRunner = function createPopupApplyRunner(ctx) {
  const {
    extensionApi,
    elements,
    state,
    AI_APPLY_ORIGIN,
    aiApplySetupPage,
    AI_APPLY_POLL_MS,
    send,
    setStatus,
    serviceBase,
  } = ctx;

  // Chrome's captureVisibleTab needs access to all sites for a background run tab.
  const AI_APPLY_PROOF_ORIGIN = '<all_urls>';
  let aiApplyBusy = false;
  let aiApplyPollTimer = null;
  let aiApplyPollWanted = false;

  function aiApplyStageFor(stepKind) {
    const s = String(stepKind || '').toLowerCase();
    if (s === 'confirm' || s === 'submitted') return { index: 5, label: 'Submitted' };
    if (s === 'submit' || s === 'review' || s === 'proof') return { index: 4, label: 'Review' };
    if (['fill', 'upload', 'answers', 'next', 'resume', 'answer', 'questions'].includes(s)) {
      return { index: 3, label: 'Fill' };
    }
    if (
      s === 'account' ||
      s === 'signin' ||
      s === 'signup' ||
      s === 'verify' ||
      s === 'verification'
    ) {
      return { index: 2, label: 'Sign in' };
    }
    return { index: 1, label: 'Open' };
  }

  function aiApplyStepTag(step) {
    const s = String(step || '').toLowerCase();
    if (s === 'confirm' || s === 'submitted') return 'SENT';
    if (s === 'submit' || s === 'review') return 'REVIEW';
    if (['fill', 'upload', 'answers', 'resume', 'answer'].includes(s)) return 'FILL';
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
    elements.runnerSummary.textContent = current?.active
      ? 'Running'
      : proLocked
        ? 'Pro'
        : label.tone === 'warn'
          ? 'Needs attention'
          : on
            ? 'On'
            : 'Off';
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
          elements.aiApplyStageMeta.textContent =
            filled > 0 ? `${filled} field${filled === 1 ? '' : 's'}` : '';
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
    syncAiApplyPoll();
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

  // While it is off and idle, only a stored change can alter it (popup-settings-actions.js).
  function syncAiApplyPoll() {
    const ai = state.aiApply;
    if (!aiApplyPollWanted || (ai && !ai.enabled && !ai.active)) {
      if (aiApplyPollTimer !== null) clearInterval(aiApplyPollTimer);
      aiApplyPollTimer = null;
      return;
    }
    if (aiApplyPollTimer !== null || typeof setInterval !== 'function') return;
    let inFlight = false;
    aiApplyPollTimer = setInterval(() => {
      if (inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      refreshAiApply(false).finally(() => (inFlight = false));
    }, AI_APPLY_POLL_MS);
  }

  function setAiApplyPoll(wanted) {
    aiApplyPollWanted = wanted;
    syncAiApplyPoll();
  }

  function bindRunnerEvents() {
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
        if (
          turningOn &&
          !(await extensionApi.permissions.request({ origins: [AI_APPLY_PROOF_ORIGIN] }))
        ) {
          setStatus(
            'Proof screenshots stay off: Chrome needs access to all sites to capture the AI Apply tab.',
            'warn',
          );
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
        setStatus(
          res?.active ? 'AI Apply has started on the next queued job.' : 'AI Apply is checking for queued jobs.',
          'ok',
        );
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
        const url =
          res?.appUrl || state.aiApply?.appUrl || `${serviceBase(state.settings.appBase)}/apply/ai`;
        await extensionApi.tabs.create({ url: serviceBase(url) });
      } catch (error) {
        setStatus(error?.message || String(error), 'err');
      }
    });
  }

  return {
    renderAiApply,
    refreshAiApply,
    stopAiApplyPoll: () => setAiApplyPoll(false),
    startAiApplyPoll: () => setAiApplyPoll(true),
    bindRunnerEvents,
  };
};
