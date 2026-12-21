// How jobs reach the pipeline from the popup: the Ask me / Automatic choice,
// and what Linear Jobs already knows about the job on this page.
globalThis.LinearJobPopupCapture = function createPopupCapture(ctx) {
  const { elements, state, send, withBusy, statusLabel, refresh } = ctx;
  const $ = (id) => document.getElementById(id);
  const modes = { manual: $('captureManual'), automatic: $('captureAutomatic') };

  function syncCaptureMode() {
    const row = $('captureModeRow');
    if (!row) return;
    row.hidden = !state.settings?.connected;
    const current = state.settings?.captureMode === 'automatic' ? 'automatic' : 'manual';
    for (const [mode, button] of Object.entries(modes)) {
      button?.setAttribute('aria-pressed', String(mode === current));
    }
    const hint = $('captureModeHint');
    if (hint) {
      hint.textContent =
        current === 'automatic'
          ? 'Jobs you stay on are added to your pipeline.'
          : 'Nothing is added until you press Save.';
    }
  }

  function chooseMode(mode) {
    if (state.settings?.captureMode === mode) return undefined;
    return withBusy('Updating…', async () => {
      const result = await send('setCaptureMode', { mode });
      if (result.settings) state.settings = { ...state.settings, ...result.settings };
      syncCaptureMode();
      if (result.opened) return { message: 'Finish in the tab that opened.', kind: 'ok' };
      return {
        message:
          mode === 'automatic'
            ? 'Automatic: jobs you open are added for you.'
            : 'Companion asks before adding a job.',
        kind: 'ok',
      };
    });
  }

  for (const [mode, button] of Object.entries(modes)) {
    button?.addEventListener?.('click', () => chooseMode(mode));
  }

  function showAlert(text, actions = []) {
    const box = elements.duplicateAlert;
    box.hidden = !text;
    box.textContent = text;
    if (!text || !actions.length) return;
    const row = document.createElement('div');
    row.className = 'btn-row';
    for (const { label, run } of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-xs';
      button.textContent = label;
      button.addEventListener('click', run);
      row.append(button);
    }
    box.append(row);
  }

  const jobKey = (job) => [job?.canonicalUrl || job?.url, job?.title, job?.company].join('|');

  function askAboutDuplicate(job, possible) {
    showAlert(`Is this a job you already have? ${possible.text}`, [
      {
        label: 'Same job',
        run: () =>
          withBusy('Linking…', async () => {
            const { text } = await send('joinJob', { job });
            refresh();
            return { message: text, kind: 'ok' };
          }),
      },
      {
        label: 'Add as new',
        run: () =>
          withBusy('Saving…', async () => {
            await send('save', { job, separate: true, verifyActiveTab: true });
            refresh();
            return { message: 'Added as a new job.', kind: 'ok' };
          }),
      },
    ]);
  }

  async function checkDuplicate(job, status = {}) {
    if (status.known?.elsewhere) {
      showAlert(`Already in your pipeline: ${status.known.text}.`);
      return;
    }
    if (status.possibleDuplicate) {
      askAboutDuplicate(job, status.possibleDuplicate);
      return;
    }
    if (!job?.title || !job?.company || status.known) {
      showAlert('');
      return;
    }
    try {
      const res = await send('checkDuplicate', { job });
      if (jobKey(job) !== jobKey(state.job)) return;
      const existing = res?.duplicate ? res.existingJob : null;
      showAlert(
        existing
          ? `Previously tracked: "${existing.title}" at ${existing.company} (${statusLabel(existing.status, false)}).`
          : '',
      );
    } catch {
      if (job === state.job) showAlert('');
    }
  }

  return { checkDuplicate, syncCaptureMode };
};
