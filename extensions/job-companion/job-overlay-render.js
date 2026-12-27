// Toast, pill, fact-row, and AI Apply HUD rendering helpers for job-overlay.js.
// Loaded after job-overlay-tools.js and before job-overlay.js.
(() => {
  // One line of feedback with up to two buttons, gone after a few seconds.
  function createToast({ toastEl, toastTextEl, toastUndoEl, toastAltEl, userClick, beforeShow }) {
    let timer = null;
    let choices = [];
    const buttons = [toastUndoEl, toastAltEl];

    function clear() {
      clearTimeout(timer);
      choices = [];
      toastEl.hidden = true;
      for (const button of buttons) button.hidden = true;
    }

    function show(text, actions = []) {
      if (!text) return;
      beforeShow();
      clear();
      toastTextEl.textContent = String(text);
      choices = actions.slice(0, buttons.length);
      buttons.forEach((button, index) => {
        button.hidden = !choices[index];
        button.textContent = choices[index]?.label || '';
      });
      toastEl.hidden = false;
      // Long messages stay up long enough to be read.
      timer = setTimeout(
        clear,
        Math.max([2800, 8000, 20000][choices.length], Math.min(8000, toastTextEl.textContent.length * 60)),
      );
    }

    buttons.forEach((button, index) =>
      button.addEventListener(
        'click',
        userClick(() => {
          const choice = choices[index];
          clear();
          choice?.run();
        }),
      ),
    );
    /** A question about the job the page showed before does not follow the user to the next. */
    function leave() {
      if (choices.some((choice) => choice.notice)) clear();
    }
    return { show, clear, leave };
  }

  const CAPTURE_ACTION_LABELS = {
    addJob: 'Add',
    undoCapture: 'Undo',
    joinJob: 'Same job',
    saveSeparate: 'Add as new',
  };

  /** The buttons Companion asks for in a notice, limited to the pipeline actions a page may trigger. */
  function captureActions(ids, notice, run) {
    return (Array.isArray(ids) ? ids : [])
      .filter((id) => Object.hasOwn(CAPTURE_ACTION_LABELS, id))
      .map((id) => ({ label: CAPTURE_ACTION_LABELS[id], notice, run: () => run(id, notice) }));
  }

  function createOverlayRenderer({ state, childFrame, uiKit, dom, setExpanded }) {
    const {
      shadow,
      pillEl,
      hudEl,
      toggleBtn,
      bar,
      tools,
      saveBtn,
      fillBtn,
      queueAiBtn,
      sameJobBtn,
      newJobBtn,
      hlBtn,
    } = dom;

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
        state.hudDismissedRunId !== (hud.runId || '__dismissed__');
      hudEl.hidden = !active;
      if (!active) return false;
      uiKit.paintHud(dom, hud);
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
      if (info.possibleDuplicate) label = 'Already saved?';
      if (warning) label = rating?.label || 'Check posting';
      summary.textContent = label;
      summary.dataset.tone =
        warning || info.reapplyConflict || info.possibleDuplicate ? 'warn' : '';
      toggleBtn.setAttribute('aria-label', `${summary.textContent} · Job Companion details`);
      renderFact('ljStatusBadge', info.hasJob ? statusLabel : '');

      // A form gets the one-click action. Saving stays in the disclosure on mixed
      // pages and disappears once tracked so it cannot overwrite a later stage.
      fillBtn.hidden = !info.hasApplyForm;
      saveBtn.hidden = !info.hasJob || tracked || Boolean(info.possibleDuplicate);
      sameJobBtn.hidden = newJobBtn.hidden = !info.possibleDuplicate;
      renderFact(
        'ljKnownBadge',
        info.possibleDuplicate ? `Maybe: ${info.possibleDuplicate.text}` : info.known?.text || '',
        '',
        info.possibleDuplicate ? 'warn' : 'good',
      );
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

    return { renderFact, renderHud, renderPill };
  }

  globalThis.__linearJobOverlayRender = { createOverlayRenderer, createToast, captureActions };
})();
