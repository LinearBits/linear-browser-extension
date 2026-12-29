globalThis.LinearJobPopupActions = function createPopupActions(ctx) {
  const {
    extensionApi,
    elements,
    state,
    TAB_KEYS,
    send,
    withBusy,
    requestOrigins,
    isTrackedStatus,
    getCurrentTags,
    rescanIfStale,
    render,
    recordRecentJob,
    captureConflictNote,
    undoStageAction,
    refreshAiApply,
    renderToday,
    ensureTracking,
    setEditorOpen,
    showJobTools,
    openCommandPaletteModal,
    toggleShortcutHelp,
    activateTab,
    openSection,
    openApp,
    appPathForJob,
  } = ctx;

  const AI_APPLY_SKIP_COPY = {
    'job-board': "This is a job-board link; open the employer's own apply page.",
    'possible-previous-submit':
      'AI Apply may already have submitted this application — check the employer site first.',
  };

  const importAiApply = ({ confirmNotSubmitted = false } = {}) =>
    withBusy('Importing & queuing AI Apply…', async () => {
      await requestOrigins([state.settings.apiBase]);
      const notes = elements.candidateNotes?.value?.trim() || '';
      const currentTags = getCurrentTags();
      const result = await send('importAndAiApply', {
        job: state.job,
        notes: notes || undefined,
        tags: currentTags.length ? currentTags : undefined,
        ...chosenResume(state),
        ...(confirmNotSubmitted ? { confirmNotSubmitted: true } : {}),
      });
      if (notes || currentTags.length) {
        const key = state.job.canonicalUrl || state.job.url;
        await send('saveNotesTags', { key, notes, tags: currentTags }).catch((err) => {
          console.warn('Could not sync notes/tags cache after import:', err);
        });
      }
      render({ ...result, job: state.job, settings: state.settings });
      await recordRecentJob(state.job);
      refreshAiApply(true).catch(() => {});
      if (result.skipped) {
        const reason = String(result.skipped.reason || '');
        return {
          message: `Saved to pipeline. ${
            AI_APPLY_SKIP_COPY[reason] ||
            `AI Apply skipped: ${cleanText(reason || 'check AI Apply', 90)}.`
          }`,
          kind: 'warn',
          // Only the candidate can say the earlier attempt did not go through.
          action:
            reason === 'possible-previous-submit' && !confirmNotSubmitted
              ? {
                  label: 'Not submitted — queue',
                  run: () => importAiApply({ confirmNotSubmitted: true }),
                }
              : null,
        };
      }
      return {
        message: result.runnerStarted
          ? 'Imported to pipeline & AI Apply started!'
          : result.runnerEnabled
            ? 'Imported & queued for AI Apply.'
            : 'Imported & queued! Turn on AI Apply runner in the Apply tab to start.',
        kind: 'ok',
      };
    });

  function bindPrimaryActions() {
    elements.importAiApply?.addEventListener('click', () => importAiApply());

    elements.save.addEventListener('click', () =>
      withBusy('Saving this job…', async () => {
        const previous = state.currentStatus;
        await requestOrigins([state.settings.apiBase]);
        const refreshing = isTrackedStatus(previous);
        const notes = elements.candidateNotes?.value?.trim() || '';
        const currentTags = getCurrentTags();
        const result = await send('save', {
          job: state.job,
          verifyActiveTab: true,
          refreshOnly: refreshing,
          ...chosenResume(state),
          ...(!refreshing && (notes || currentTags.length) ? { notes, tags: currentTags } : {}),
        }).catch(rescanIfStale);
        render({ ...result, job: state.job, settings: state.settings });
        await recordRecentJob(state.job);
        const conflictNote = captureConflictNote(result);
        return {
          message: `${
            result.queued
              ? 'Saved locally · will sync.'
              : refreshing
                ? 'Job details updated; application stage preserved.'
                : 'Saved to your pipeline.'
          }${conflictNote}`,
          kind: result.queued || conflictNote ? 'warn' : 'ok',
          action: refreshing ? undefined : undoStageAction(previous, 'saved', result.activityAt),
        };
      }),
    );

    elements.applied.addEventListener('click', () =>
      withBusy('Recording this application…', async () => {
        const previous = state.currentStatus;
        await requestOrigins([state.settings.apiBase]);
        const notes = elements.candidateNotes?.value?.trim() || '';
        const currentTags = getCurrentTags();
        const details = {
          verifyActiveTab: true,
          ...chosenResume(state),
          ...(notes || currentTags.length ? { notes, tags: currentTags } : {}),
        };
        const result = await send('markApplied', { job: state.job, ...details }).catch(
          rescanIfStale,
        );
        render({ ...result, job: state.job, settings: state.settings });
        await recordRecentJob(state.job);
        renderToday().catch(() => {});
        const conflictNote = captureConflictNote(result);
        return {
          message: `${
            result.queued ? 'Marked applied locally · will sync.' : 'Application recorded.'
          }${conflictNote}`,
          kind: result.queued || conflictNote ? 'warn' : 'ok',
          action: undoStageAction(previous, 'applied', result.activityAt),
        };
      }),
    );

    document.getElementById('enableSubmitTracking')?.addEventListener('click', () => {
      if (!state.tracking) elements.tracking.click();
    });
    elements.tracking.addEventListener('click', () =>
      withBusy(
        state.tracking
          ? 'Disabling submit detection…'
          : 'Enabling submit detection for this site…',
        async () => {
          if (state.tracking && state.canDisableTracking) {
            await send('disableTracking');
            state.tracking = false;
            return { message: 'Submit detection disabled for this site.', kind: 'ok' };
          }
          const job = state.job;
          await ensureTracking();
          if (state.job === job) state.tracking = true;
          return {
            message: 'Detection enabled for this site. The extension never submits forms.',
            kind: 'ok',
          };
        },
      ),
    );

    elements.rescan.addEventListener('click', () =>
      withBusy('Rescanning this page…', async () => {
        let result;
        try {
          result = await send('inspect');
        } catch (error) {
          // The side panel has no activeTab grant on a newly visited site, so
          // Chrome refuses the script; ask for that site inside this click.
          const [tab] = await extensionApi.tabs
            .query({ active: true, currentWindow: true })
            .catch(() => []);
          if (!/^https?:\/\//i.test(tab?.url || '')) throw error;
          result = { job: null, tabUrl: tab.url };
        }
        // Chrome MV3 Side Panel best practice: clicking inside a docked Side Panel does not
        // implicitly grant activeTab on a newly visited custom domain. If inspection lacked
        // host access on an http(s) tab, request origin access inside this click gesture.
        if (!result.job && /^https?:\/\//i.test(result.tabUrl || '')) {
          const granted = await requestOrigins([result.tabUrl]).catch(() => false);
          if (granted) {
            result = await send('inspect');
          }
        }
        setEditorOpen(false);
        render(result);
        await recordRecentJob(result.job);
        return {
          message: result.job
            ? 'Job details refreshed from the page.'
            : 'No job details were detected.',
          kind: result.job ? 'ok' : 'warn',
        };
      }),
    );

    document.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && String(event.key || '').toLowerCase() === 'k') {
        event.preventDefault();
        openCommandPaletteModal();
        return;
      }
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        isTypingTarget(event.target) ||
        isTypingTarget(document.activeElement) ||
        document.querySelector?.('dialog[open]')
      ) {
        return;
      }
      const key = String(event.key || '').toLowerCase();
      if (key === 'escape' && elements.shortcutHelp.open) {
        event.preventDefault();
        toggleShortcutHelp(false);
        return;
      }
      if (key === 'escape' && state.activeTab === 'job' && !elements.jobTools.hidden) {
        event.preventDefault();
        setEditorOpen(false);
        showJobTools(false);
        elements.toggleJobTools.focus();
        return;
      }
      if (key === '/') {
        event.preventDefault();
        openCommandPaletteModal();
        return;
      }
      if (['1', '2', '3', '4', '5'].includes(key)) {
        event.preventDefault();
        activateTab(POPUP_NUMBER_TABS[Number(key) - 1], { focusTab: true });
        return;
      }
      if (key === 'h') {
        event.preventDefault();
        activateTab('home', { focusTab: true });
        return;
      }
      const shortcuts = {
        s: elements.save,
        a: elements.applied,
        f: elements.fill,
        e: elements.editJob,
        c: elements.copySummary,
        l: elements.copyLinkBtn,
        r:
          elements.rescan.hidden && state.nextAction === 'rescan'
            ? elements.nextAction
            : elements.rescan,
      };
      if (key === 'n' && state.job) {
        event.preventDefault();
        openSection('track', 'notesPanel');
        elements.candidateNotes?.focus();
        return;
      }
      if (key === 'o') {
        event.preventDefault();
        openApp(appPathForJob()).catch(() => {});
        return;
      }
      if (key === '?') {
        event.preventDefault();
        toggleShortcutHelp();
        return;
      }
      const target = shortcuts[key];
      if (!target) return;
      event.preventDefault();
      clickIfEnabled(target);
    });
  }

  return { bindPrimaryActions };
};
