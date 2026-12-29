// Track tab orchestrator: calendar (.ics) and dead-letter exports.
// Composes popup-track-{notes,today,palette}.js.
globalThis.LinearJobPopupTrack = function createPopupTrack(ctx) {
  const { elements, state, send, setStatus, learnOrigin } = ctx;

  const notes = globalThis.LinearJobPopupTrackNotes(ctx);
  const today = globalThis.LinearJobPopupTrackToday(ctx);
  const palette = globalThis.LinearJobPopupTrackPalette(ctx);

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
    bindTrackEvents,
  };
};
