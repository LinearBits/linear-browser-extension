// Synced pipeline, offline JD snapshots, feed scanner, and calendar/CSV/JSON
// exports for the Job Companion Track tab. Composes popup-track-{notes,today,palette}.js.
globalThis.LinearJobPopupTrack = function createPopupTrack(ctx) {
  const {
    extensionApi,
    kit,
    elements,
    state,
    STATUS_LABELS,
    send,
    withBusy,
    setStatus,
    writeClipboard,
    statusLabel,
    sanitizedJobSummary,
    learnOrigin,
  } = ctx;

  let pipelineRequestRevision = 0;
  let pipelineDebounceTimer = null;

  const notes = globalThis.LinearJobPopupTrackNotes(ctx);
  const today = globalThis.LinearJobPopupTrackToday(ctx);
  const palette = globalThis.LinearJobPopupTrackPalette(ctx);

  async function loadSnapshots() {
    if (!elements.snapshotsList) return;
    try {
      const res = await send('getSnapshots');
      const items = Array.isArray(res.items) ? res.items : [];
      elements.snapshotsList.replaceChildren();
      if (elements.snapshotsCount)
        elements.snapshotsCount.textContent = items.length ? String(items.length) : '';
      for (const snap of items.slice(0, 6)) {
        const li = document.createElement('li');
        li.className = 'list-row';
        const label = document.createElement('span');
        label.textContent = `${cleanText(snap.title, 48)} · ${cleanText(snap.company, 32)}`;
        const actions = document.createElement('div');
        actions.className = 'btn-row';
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn btn-sm';
        copyBtn.textContent = 'Copy';
        copyBtn.addEventListener('click', async () => {
          await writeClipboard(snap.markdown || '');
          setStatus('Snapshot Markdown copied.', 'ok');
        });
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-sm';
        delBtn.textContent = '×';
        delBtn.addEventListener('click', async () => {
          await send('deleteSnapshot', { id: snap.id });
          await loadSnapshots();
        });
        actions.append(copyBtn, delBtn);
        li.append(label, actions);
        elements.snapshotsList.append(li);
      }
    } catch {}
  }

  function setPipelineType(type) {
    state.pipelineEmpType = type;
    for (const peer of elements.pipelineTypeFilter?.children || []) {
      const active = peer.dataset?.empType === type;
      peer.classList.toggle('active', active);
      peer.setAttribute('aria-pressed', String(active));
    }
  }

  function updatePipelineFilters() {
    const filters = {
      q: elements.pipelineSearchInput?.value?.trim() || '',
      status: elements.pipelineStatusFilter?.value || 'all',
      employmentType: state.pipelineEmpType || 'all',
    };
    if (elements.pipelineClearFilters) {
      elements.pipelineClearFilters.hidden =
        !filters.q && filters.status === 'all' && filters.employmentType === 'all';
    }
    return filters;
  }

  async function loadSyncedPipeline() {
    if (!elements.pipelineList) return;
    if (pipelineDebounceTimer !== null) {
      clearTimeout(pipelineDebounceTimer);
      pipelineDebounceTimer = null;
    }
    const revision = ++pipelineRequestRevision;
    const filters = updatePipelineFilters();
    elements.pipelineList.setAttribute('aria-busy', 'true');
    try {
      const res = await send('listPipeline', { ...filters, limit: 25 });
      if (revision !== pipelineRequestRevision) return;
      const items = Array.isArray(res.items) ? res.items.slice(0, 25) : [];
      const total = res.total ?? items.length;
      elements.pipelineCountBadge.textContent =
        total > items.length ? `${items.length} of ${total}` : String(total);
      elements.pipelineList.replaceChildren();
      if (!items.length) {
        const empty = document.createElement('li');
        empty.className = 'note';
        empty.textContent = 'No matching applications in pipeline.';
        elements.pipelineList.append(empty);
        return;
      }
      for (const app of items) {
        const li = document.createElement('li');
        li.className = 'list-row';
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'recent-open';
        const titleEl = document.createElement('strong');
        const roleTitle = app.jobTitle || app.title || app.job?.title || 'Untitled role';
        const companyLabel =
          app.jobCompany || app.companyName || app.company || app.job?.companyName || '';
        const locationLabel = app.capturedLocation || app.location || app.job?.location || '';
        titleEl.textContent = cleanText(roleTitle);
        const subEl = document.createElement('span');
        subEl.textContent = [companyLabel, locationLabel].filter(Boolean).join(' · ');
        openBtn.append(titleEl, subEl);
        const leadBadges = kit.formatLeadBadges ? kit.formatLeadBadges(app) : [];
        if (leadBadges.length || app.nextFollowUpAt) {
          const badgeRow = document.createElement('span');
          badgeRow.className = 'lead-badges';
          for (const b of leadBadges) {
            const chip = document.createElement('span');
            chip.className = `lead-badge${b.tone ? ` ${b.tone}` : ''}`;
            chip.textContent = b.label;
            badgeRow.append(chip);
          }
          if (app.nextFollowUpAt) {
            const fu = kit.dueLabel(app.nextFollowUpAt);
            if (fu.label) {
              const chip = document.createElement('span');
              chip.className = `lead-badge${fu.tone ? ` ${fu.tone}` : ''}`;
              chip.textContent = `FU: ${fu.label}`;
              badgeRow.append(chip);
            }
          }
          openBtn.append(badgeRow);
        }
        const targetUrl = sanitizeJobUrl(
          app.canonicalUrl || app.sourceUrl || app.jobUrl || app.url || app.job?.applyUrl || '',
        );
        if (targetUrl) {
          openBtn.addEventListener('click', () => extensionApi.tabs.create({ url: targetUrl }));
        } else {
          openBtn.disabled = true;
          openBtn.title = 'This application has no available job link.';
        }
        if (app.id && state.settings.connected) {
          const sel = document.createElement('select');
          sel.className = 'row-select';
          sel.setAttribute('aria-label', `Stage for ${titleEl.textContent}`);
          for (const st of Object.keys(STATUS_LABELS)) {
            const opt = document.createElement('option');
            opt.value = st;
            opt.textContent = STATUS_LABELS[st];
            if ((app.status || 'saved') === st) opt.selected = true;
            sel.append(opt);
          }
          sel.addEventListener('change', async () => {
            const previous = app.status || 'saved';
            const next = sel.value;
            sel.disabled = true;
            try {
              const res = await send('patchApplication', {
                id: app.id,
                status: next,
                ...(typeof app.updatedAt === 'string' && app.updatedAt
                  ? { expectedUpdatedAt: app.updatedAt, baseStatus: previous }
                  : {}),
              });
              app.status = next;
              if (typeof res?.application?.updatedAt === 'string')
                app.updatedAt = res.application.updatedAt;
              setStatus(
                `Updated ${cleanText(companyLabel || roleTitle, 40)} to ${STATUS_LABELS[sel.value]}.${
                  res?.queued ? ' Saved locally · will sync.' : ''
                }`,
                res?.queued ? 'warn' : 'ok',
              );
            } catch (error) {
              sel.value = previous;
              setStatus(error?.message || 'Could not update that application.', 'err');
            } finally {
              sel.disabled = false;
            }
          });
          li.append(openBtn, sel);
        } else {
          const pill = document.createElement('span');
          pill.className = `pill ${app.status || 'saved'}`;
          pill.textContent = statusLabel(app.status || 'saved', false);
          li.append(openBtn, pill);
        }
        elements.pipelineList.append(li);
      }
    } catch (error) {
      if (revision !== pipelineRequestRevision) return;
      const message = document.createElement('li');
      message.className = 'note';
      message.setAttribute('role', 'status');
      message.textContent = `${error?.message || 'Could not load the pipeline.'} Use Refresh to retry.`;
      elements.pipelineList.replaceChildren(message);
      elements.pipelineCountBadge.textContent = '—';
    } finally {
      if (revision === pipelineRequestRevision)
        elements.pipelineList.setAttribute('aria-busy', 'false');
    }
  }

  function bindTrackEvents() {
    palette.bindAppearanceAndPaletteEvents();
    notes.bindNotesAndOutboxEvents();
    today.bindTodayEvents();

    elements.scanFeedBtn?.addEventListener('click', () =>
      withBusy('Scanning job board cards…', async () => {
        const res = await send('scanFeedCards');
        const cards = Array.isArray(res.cards) ? res.cards : [];
        state.feedCards = cards;
        elements.feedCardsList.replaceChildren();
        const untracked = cards.filter((c) => c.status === 'untracked');
        if (elements.batchSaveFeedBtn) {
          elements.batchSaveFeedBtn.hidden = untracked.length === 0;
          elements.batchSaveFeedBtn.textContent = `Save ${untracked.length} new`;
        }
        for (const card of cards.slice(0, 12)) {
          const li = document.createElement('li');
          li.className = 'list-row';
          const span = document.createElement('span');
          span.textContent = `${cleanText(card.title, 54)} · ${cleanText(card.company || 'Board', 32)}`;
          const badge = document.createElement('span');
          badge.className = `pill ${card.status}`;
          badge.textContent = statusLabel(card.status, false);
          li.append(span, badge);
          elements.feedCardsList.append(li);
        }
        return {
          message: cards.length
            ? `Found ${cards.length} job cards (${cards.length - untracked.length} already tracked).`
            : 'No multi-card job feed detected on this page.',
          kind: cards.length ? 'ok' : 'warn',
        };
      }),
    );

    elements.batchSaveFeedBtn?.addEventListener('click', () =>
      withBusy('Batch-saving new roles to pipeline…', async () => {
        const untracked = state.feedCards.filter((c) => c.status === 'untracked');
        const res = await send('batchSaveJobs', { jobs: untracked });
        elements.batchSaveFeedBtn.hidden = true;
        const remaining = Number(res.remaining) || 0;
        return {
          message: remaining
            ? `Saved ${res.savedCount || 0} roles. ${remaining} wait until the offline queue syncs.`
            : `Saved ${res.savedCount || 0} roles to your pipeline.`,
          kind: remaining ? 'warn' : 'ok',
        };
      }),
    );

    elements.saveSnapshotBtn?.addEventListener('click', () =>
      withBusy('Archiving offline JD snapshot…', async () => {
        if (!state.job) throw new Error('Inspect a job page first.');
        await send('saveSnapshot', { job: state.job });
        await loadSnapshots();
        return { message: 'JD archived to offline snapshot vault.', kind: 'ok' };
      }),
    );

    elements.copySnapshotBtn?.addEventListener('click', async () => {
      const md = state.job?.snapshotMarkdown || sanitizedJobSummary(state.job);
      if (!md) {
        setStatus('No job snapshot available to copy.', 'warn');
        return;
      }
      await writeClipboard(md);
      setStatus('Job Markdown copied to clipboard.', 'ok');
    });

    elements.refreshPipelineBtn?.addEventListener('click', () => loadSyncedPipeline());
    elements.pipelineStatusFilter?.addEventListener('change', () => loadSyncedPipeline());
    for (const btn of elements.pipelineTypeFilter?.children || []) {
      btn.addEventListener('click', () => {
        setPipelineType(btn.dataset?.empType || 'all');
        loadSyncedPipeline();
      });
    }
    elements.pipelineClearFilters?.addEventListener('click', () => {
      elements.pipelineSearchInput.value = '';
      elements.pipelineStatusFilter.value = 'all';
      setPipelineType('all');
      elements.pipelineSearchInput.focus();
      loadSyncedPipeline();
    });
    elements.pipelineSearchInput?.addEventListener('input', () => {
      updatePipelineFilters();
      pipelineRequestRevision += 1;
      clearTimeout(pipelineDebounceTimer);
      pipelineDebounceTimer = setTimeout(() => loadSyncedPipeline(), 260);
    });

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

    elements.exportCsv.addEventListener('click', () =>
      withBusy('Exporting application pipeline to CSV…', async () => {
        const res = await send('exportApplicationData', { format: 'csv' });
        downloadFile(res.filename || 'linear-job-applications.csv', res.csv || '', 'text/csv');
        return { message: `Exported ${res.count || 0} applications to CSV.`, kind: 'ok' };
      }),
    );

    elements.exportJson.addEventListener('click', () =>
      withBusy('Exporting application pipeline to JSON…', async () => {
        const res = await send('exportApplicationData', { format: 'json' });
        downloadFile(
          res.filename || 'linear-job-applications.json',
          res.json || '',
          'application/json',
        );
        return { message: `Exported ${res.count || 0} applications to JSON.`, kind: 'ok' };
      }),
    );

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
    loadSnapshots,
    loadSyncedPipeline,
    bindTrackEvents,
  };
};
