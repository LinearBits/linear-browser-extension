// Track tab orchestrator: calendar (.ics) and dead-letter exports.
// Composes popup-track-{notes,today,palette}.js.
globalThis.LinearJobPopupTrack = function createPopupTrack(ctx) {
  const { elements, state, send, setStatus, learnOrigin } = ctx;

  const notes = globalThis.LinearJobPopupTrackNotes(ctx);
  const today = globalThis.LinearJobPopupTrackToday(ctx);
  const palette = globalThis.LinearJobPopupTrackPalette(ctx);

  let stagesPending = false;
  async function syncRecentStages() {
    if (stagesPending || state.busy || state.queued || state.checkingStatus || !state.settings?.connected) return;
    if (!state.application?.id && !state.recentJobs.length) return;
    const currentId = state.application?.id;
    const currentStatus = state.currentStatus;
    const recent = state.recentJobs;
    stagesPending = true;
    try {
      const { items } = await send('getRecentStages');
      if (!Array.isArray(items) || state.busy || state.queued || state.checkingStatus ||
          state.application?.id !== currentId || state.currentStatus !== currentStatus ||
          state.recentJobs !== recent || !state.settings?.connected) return;
      const current = currentId && items.find((item) => item.id === currentId);
      if (current && (current.status !== currentStatus || current.historyReason !== state.application.historyReason)) {
        const controllers = ctx.getControllers();
        const application = { ...state.application, status: current.status, historyReason: current.historyReason };
        controllers.renderStage({ status: current.status, application });
        controllers.syncControls();
        controllers.renderPostStrip(state.job);
      }
      const byUrl = new Map();
      for (const item of items) {
        for (const url of [item.sourceUrl, item.applyUrl]) {
          const key = sanitizeJobUrl(url);
          if (key) byUrl.set(key, item);
        }
      }
      let changed = false;
      const next = recent.map((job) => {
        const match = byUrl.get(job.url);
        if (!match || (job.status === match.status && job.historyReason === match.historyReason)) return job;
        changed = true;
        return { ...job, status: match.status, historyReason: match.historyReason };
      });
      if (!changed) return;
      state.recentJobs = next;
      notes.renderRecentJobs();
      await ctx.storageSet({ [ctx.RECENT_JOBS_KEY]: next });
    } finally {
      stagesPending = false;
    }
  }

  function bindTrackEvents() {
    palette.bindAppearanceAndPaletteEvents();
    notes.bindNotesAndOutboxEvents();
    today.bindTodayEvents();

    elements.exportCalendar.addEventListener('click', () => {
      if (!state.job) return;
      const ics = generateIcsCalendar(
        state.job,
        elements.candidateNotes.value.trim(),
        new URL(learnOrigin()).hostname,
      );
      const filename =
        `${cleanText(state.job.company, 40) || 'job'}-${cleanText(state.job.title, 40) || 'role'}.ics`
          .toLowerCase()
          .replace(/[^a-z0-9.]/g, '-');
      downloadFile(filename, ics, 'text/calendar');
      setStatus('Calendar event (.ics) exported.', 'ok');
    });

    elements.exportDeadLetters?.addEventListener('click', async () => {
      try {
        const res = await send('exportDeadLetters');
        const stamp = new Date().toISOString().slice(0, 10);
        downloadFile(
          `linear-job-failed-updates-${stamp}.json`,
          res.json || '[]',
          'application/json',
        );
        setStatus(`Exported ${res.count || 0} failed update${res.count === 1 ? '' : 's'}.`, 'ok');
      } catch (error) {
        setStatus(error?.message || 'Could not export failed updates.', 'err');
      }
    });

    let clearDeadLettersArmed = false;
    elements.clearDeadLetters?.addEventListener('click', async () => {
      if (!clearDeadLettersArmed) {
        clearDeadLettersArmed = true;
        elements.clearDeadLetters.textContent = 'Click again to clear';
        setTimeout(() => {
          clearDeadLettersArmed = false;
          elements.clearDeadLetters.textContent = 'Clear all';
        }, 5000);
        return;
      }
      clearDeadLettersArmed = false;
      elements.clearDeadLetters.textContent = 'Clear all';
      try {
        const res = await send('clearDeadLetters');
        await notes.loadDeadLetters();
        setStatus(
          `Cleared ${res.removed || 0} failed update${res.removed === 1 ? '' : 's'}.`,
          'ok',
        );
      } catch (error) {
        setStatus(error?.message || 'Could not clear failed updates.', 'err');
      }
    });
  }

  return {
    ...notes,
    ...today,
    ...palette,
    syncRecentStages,
    bindTrackEvents,
  };
};
