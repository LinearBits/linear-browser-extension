// Notes, tags, conflict resolution, recent jobs history, custom autofill rules,
// and offline outbox / dead-letter inspector for the Job Companion Track & Settings tabs.
globalThis.LinearJobPopupTrackNotes = function createPopupTrackNotes(ctx) {
  const {
    extensionApi,
    kit,
    elements,
    state,
    RECENT_JOBS_KEY,
    MAX_RECENT_JOBS,
    send,
    withBusy,
    setStatus,
    storageGet,
    storageSet,
    storageRemove,
    statusLabel,
    getCurrentTags,
    setCurrentTags,
    pendingNotesSaves,
    getNotesEditRevision,
    bumpNotesEditRevision,
    getRecentSearchTerm,
    setRecentSearchTerm,
    getRecentStatusFilter,
    setRecentStatusFilter,
  } = ctx;

  let notesLoadRevision = 0;
  let displayedNotesKey = '';
  const notesDrafts = new Map();

  const NOTES_OUTCOMES = {
    saved: ['Saved', 'saved-indicator saved'],
    queued: ['Saved locally · will sync', 'saved-indicator'],
    conflict: ['Needs review', 'saved-indicator unsaved'],
    rejected: ['Saved locally · not synced', 'saved-indicator unsaved'],
    unsaved: ['Unsaved', 'saved-indicator unsaved'],
  };
  const CONFLICT_FIELD_LABELS = {
    notes: 'notes',
    tags: 'tags',
    status: 'stage',
    nextFollowUpAt: 'follow-up date',
    nextAction: 'next action',
  };
  const DEAD_LETTER_REASONS = {
    'permanent-response': 'Rejected by Linear Job',
    'retry-exhausted': 'Gave up after a week offline',
    conflict: 'Needs review in Track',
  };
  let activeConflict = null;

  function renderTags() {
    const currentTags = getCurrentTags();
    elements.tagsList.replaceChildren();
    currentTags.forEach((tag, idx) => {
      const pill = document.createElement('span');
      pill.className = 'tag-pill';
      pill.textContent = tag.startsWith('#') ? tag : `#${tag}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = '×';
      del.setAttribute('aria-label', `Remove tag ${tag}`);
      del.addEventListener('click', () => {
        const next = [...getCurrentTags()];
        next.splice(idx, 1);
        setCurrentTags(next);
        renderTags();
        queueSaveNotesTags();
      });
      pill.append(del);
      elements.tagsList.append(pill);
    });
    for (const chip of elements.quickTags?.children || []) {
      chip.hidden = currentTags.includes(chip.dataset?.tag);
    }
  }

  function notesSyncOutcome(res) {
    if (res?.conflict) return 'conflict';
    if (res?.rejected) return 'rejected';
    return res?.queued ? 'queued' : 'saved';
  }

  function showNotesOutcome(outcome) {
    const [text, className] = NOTES_OUTCOMES[outcome] || NOTES_OUTCOMES.unsaved;
    elements.notesSavedIndicator.textContent = text;
    elements.notesSavedIndicator.className = className;
  }

  function renderNotesConflict(conflict) {
    activeConflict = conflict?.id ? conflict : null;
    if (!elements.notesConflict) return;
    elements.notesConflict.hidden = !activeConflict;
    if (!activeConflict) return;
    const fields = (activeConflict.fields || []).map(
      (field) => CONFLICT_FIELD_LABELS[field] || field,
    );
    elements.notesConflictText.textContent = `Linear Job has newer ${
      fields.join(', ') || 'changes'
    } for this role. Your edit is kept here until you choose.`;
    const theirs = activeConflict.theirs || {};
    elements.notesConflictTheirs.textContent = [
      theirs.notes ? `Linear Job's notes: ${cleanText(theirs.notes, 160)}` : '',
      Array.isArray(theirs.tags) && theirs.tags.length
        ? `Tags: ${theirs.tags.map((tag) => `#${cleanText(tag, 30)}`).join(' ')}`
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  function noteKeyOf(job) {
    if (!job) return '';
    const raw = job.canonicalUrl || job.url || '';
    if (!raw) return '';
    return (/^https?:\/\//i.test(raw) && kit.canonicalizeJobUrl?.(raw)) || raw;
  }

  async function loadNotesConflict(key) {
    const res = await send('getNotesTags', { key, applicationId: state.application?.id || '' });
    if (key === noteKeyOf(state.job)) renderNotesConflict(res.conflict || null);
  }

  function resolveNotesConflict(choice) {
    const conflict = activeConflict;
    if (!conflict) return Promise.resolve(null);
    const key = displayedNotesKey;
    return withBusy('Settling the conflict…', async () => {
      const res = await send('resolveConflict', { id: conflict.id, choice });
      renderNotesConflict(null);
      if (key && key === noteKeyOf(state.job)) {
        notesDrafts.delete(key);
        elements.candidateNotes.value = res.notes || '';
        setCurrentTags(Array.isArray(res.tags) ? res.tags : []);
        renderTags();
        showNotesOutcome(notesSyncOutcome(res));
      }
      if (res.conflict) loadNotesConflict(key).catch(() => {});
      return {
        message:
          choice === 'theirs'
            ? 'Using the version from Linear Job.'
            : res.queued
              ? 'Saved locally · will sync.'
              : 'Synced to Linear Job.',
        kind: res.conflict ? 'warn' : 'ok',
      };
    });
  }

  async function loadJobNotesTags(job) {
    if (!job) return;
    const key = noteKeyOf(job);
    const revision = ++notesLoadRevision;
    const editRevision = getNotesEditRevision();
    const existingDraft = notesDrafts.get(key);
    if (key !== displayedNotesKey) {
      displayedNotesKey = key;
      renderNotesConflict(null);
      elements.candidateNotes.value = existingDraft?.notes || '';
      setCurrentTags(existingDraft?.tags ? [...existingDraft.tags] : []);
      elements.notesSavedIndicator.textContent = existingDraft
        ? existingDraft.failed
          ? 'Saved locally · retry needed'
          : 'Unsaved'
        : '';
      renderTags();
    }
    if (existingDraft && !existingDraft.failed) return;
    try {
      const res = await send('getNotesTags', { key, applicationId: state.application?.id || '' });
      if (
        revision !== notesLoadRevision ||
        editRevision !== getNotesEditRevision() ||
        key !== noteKeyOf(state.job)
      )
        return;
      if (existingDraft?.failed) {
        if (!res.notes && !res.tags?.length) return;
        notesDrafts.delete(key);
      }
      elements.candidateNotes.value = res.notes || '';
      setCurrentTags(Array.isArray(res.tags) ? res.tags : []);
      renderTags();
      renderNotesConflict(res.conflict || null);
    } catch {
      // Ignore initial error.
    }
  }

  function queueSaveNotesTags() {
    const revision = bumpNotesEditRevision();
    const key = noteKeyOf(state.job);
    if (!key) return;
    clearTimeout(pendingNotesSaves.get(key)?.timer);
    elements.notesSavedIndicator.textContent = 'Saving…';
    elements.notesSavedIndicator.className = 'saved-indicator saving';
    // The key, notes, and tags are read now: by the time the timer fires the
    // side panel may already show another tab's job.
    const notes = elements.candidateNotes.value.trim();
    const tags = [...getCurrentTags()];
    const applicationId = state.application?.id || '';
    const draft = { notes, tags, failed: false };
    notesDrafts.set(key, draft);
    const save = async () => {
      pendingNotesSaves.delete(key);
      let outcome = 'unsaved';
      try {
        const res = await send('saveNotesTags', {
          key,
          notes,
          tags,
          applicationId,
        });
        outcome = notesSyncOutcome(res);
        if (notesDrafts.get(key) === draft) {
          if (res?.ok === false && !res?.queued) draft.failed = true;
          else notesDrafts.delete(key);
        }
      } catch {
        if (notesDrafts.get(key) === draft) draft.failed = true;
      }
      if (revision !== getNotesEditRevision() || key !== noteKeyOf(state.job)) return;
      showNotesOutcome(outcome);
      if (outcome === 'conflict') loadNotesConflict(key).catch(() => {});
    };
    pendingNotesSaves.set(key, { timer: setTimeout(save, 600), save });
  }

  function flushPendingNotesSaves() {
    for (const { timer, save } of pendingNotesSaves.values()) {
      clearTimeout(timer);
      void save();
    }
  }

  function recentIdentity(job) {
    return job.url || `${job.title.toLowerCase()}|${job.company.toLowerCase()}`;
  }

  function recentSnapshot(job) {
    const url = sanitizeJobUrl(job?.canonicalUrl || job?.url || job?.source);
    if (!url) return null;
    return {
      title: cleanText(job?.title, 160) || 'Untitled role',
      company: cleanText(job?.company, 160) || 'Unknown company',
      location: cleanText(job?.location, 120),
      status: job?.status || state.currentStatus || 'untracked',
      url,
      visitedAt: Date.now(),
    };
  }

  function filterRecentJobs() {
    const term = getRecentSearchTerm().toLowerCase();
    const filter = getRecentStatusFilter().toLowerCase();
    return state.recentJobs.filter((job) => {
      const matchSearch =
        !term ||
        job.title.toLowerCase().includes(term) ||
        job.company.toLowerCase().includes(term) ||
        (job.location && job.location.toLowerCase().includes(term));
      const matchStatus = filter === 'all' || (job.status || 'untracked').toLowerCase() === filter;
      return matchSearch && matchStatus;
    });
  }

  function renderRecentJobs() {
    elements.recentJobs.replaceChildren();
    const visible = filterRecentJobs();
    visible.forEach((job, index) => {
      const item = document.createElement('li');
      item.className = 'recent-item';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'recent-open';
      open.dataset.recentIndex = String(index);
      open.setAttribute(
        'aria-label',
        `Open ${[job.title, job.company, job.location].filter(Boolean).join(' · ')}`,
      );
      const title = document.createElement('strong');
      title.textContent = job.title;
      const meta = document.createElement('span');
      meta.textContent = [job.company, job.location].filter(Boolean).join(' · ');
      open.append(title, meta);

      const metaCol = document.createElement('div');
      metaCol.className = 'recent-meta-col';
      if (job.status && job.status !== 'untracked') {
        const statusPill = document.createElement('span');
        statusPill.className = `pill ${job.status}`;
        statusPill.textContent = statusLabel(job.status, false);
        metaCol.append(statusPill);
      }
      const time = document.createElement('span');
      time.className = 'recent-time';
      time.textContent = relativeVisitTime(job.visitedAt);
      time.setAttribute('aria-label', `visited ${time.textContent} ago`);
      metaCol.append(time);

      item.append(open, metaCol);
      elements.recentJobs.append(item);
    });
    elements.recentCount.textContent = String(visible.length);
    elements.recentEmpty.hidden = visible.length > 0;
    elements.clearRecent.disabled = state.recentJobs.length === 0;
  }

  async function loadRecentJobs() {
    const stored = await storageGet(RECENT_JOBS_KEY);
    const jobs = Array.isArray(stored?.[RECENT_JOBS_KEY]) ? stored[RECENT_JOBS_KEY] : [];
    state.recentJobs = jobs
      .filter((job) => job && typeof job === 'object' && sanitizeJobUrl(job.url))
      .map((job) => ({
        title: cleanText(job.title, 160) || 'Untitled role',
        company: cleanText(job.company, 160) || 'Unknown company',
        location: cleanText(job.location, 120),
        status: cleanText(job.status, 40) || 'untracked',
        url: sanitizeJobUrl(job.url),
        visitedAt: safeNumber(job.visitedAt) || Date.now(),
      }))
      .slice(0, MAX_RECENT_JOBS);
    renderRecentJobs();
  }

  async function recordRecentJob(job) {
    const snapshot = recentSnapshot(job);
    if (!snapshot) return;
    const identity = recentIdentity(snapshot);
    state.recentJobs = [
      snapshot,
      ...state.recentJobs.filter((recent) => recentIdentity(recent) !== identity),
    ].slice(0, MAX_RECENT_JOBS);
    renderRecentJobs();
    await storageSet({ [RECENT_JOBS_KEY]: state.recentJobs });
  }

  function renderOutboxDetails(items) {
    elements.outboxItemsList.replaceChildren();
    if (elements.outboxSummary)
      elements.outboxSummary.textContent = items.length ? `${items.length} waiting` : 'Synced';
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'note';
      empty.textContent = 'Outbox is empty. All updates are synced.';
      elements.outboxItemsList.append(empty);
      return;
    }
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'outbox-item-row';
      const text = document.createElement('span');
      const title = item.title || item.payload?.job?.title || item.kind || 'Job update';
      const reason = item.pauseReason
        ? ` · paused (${cleanText(item.pauseReason, 40)})`
        : item.lastError
          ? ` · ${cleanText(item.lastError, 72)}`
          : '';
      text.textContent = `${title} (${item.attempts || item.retryCount || 0} attempts)${reason}`;
      const actions = document.createElement('div');
      actions.className = 'btn-row';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn btn-sm';
      retryBtn.textContent = 'Retry';
      retryBtn.addEventListener('click', async () => {
        retryBtn.disabled = true;
        try {
          await send('retryOutboxItem', { id: item.id });
          await loadOutboxDetails();
          setStatus('Queued item for immediate retry.', 'ok');
        } catch {
          setStatus('Could not retry this queued update.', 'bad');
        } finally {
          retryBtn.disabled = false;
        }
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn-sm';
      del.textContent = 'Delete';
      let armed = false;
      del.addEventListener('click', async () => {
        if (!armed) {
          armed = true;
          del.textContent = 'Confirm?';
          del.title = 'Click again to permanently delete this unsynced update';
          setTimeout(() => {
            if (!armed) return;
            armed = false;
            del.textContent = 'Delete';
            del.title = '';
          }, 4000);
          return;
        }
        del.disabled = true;
        try {
          await send('deleteOutboxItem', { id: item.id });
          await loadOutboxDetails();
          setStatus('Outbox item removed.', 'ok');
        } catch {
          setStatus('Could not delete this queued update.', 'bad');
        } finally {
          del.disabled = false;
        }
      });
      actions.append(retryBtn, del);
      row.append(text, actions);
      elements.outboxItemsList.append(row);
    }
  }

  function renderDeadLetters(items) {
    updateQueue(state.outboxCount, items.length);
    if (!elements.deadLettersList) return;
    elements.deadLettersList.replaceChildren();
    if (elements.deadLettersSummary) {
      elements.deadLettersSummary.textContent = items.length ? `(${items.length})` : '';
    }
    if (elements.clearDeadLetters) elements.clearDeadLetters.disabled = !items.length;
    if (elements.exportDeadLetters) elements.exportDeadLetters.disabled = !items.length;
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'note';
      empty.textContent = 'No failed updates.';
      elements.deadLettersList.append(empty);
      return;
    }
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'outbox-item-row';
      const text = document.createElement('span');
      const what = item.fields?.length ? item.fields.join(', ') : item.status || 'update';
      text.textContent = `${cleanText(item.title || item.url || 'Job update', 60)} · ${what} · ${
        DEAD_LETTER_REASONS[item.reason] || 'Failed'
      }${item.lastError ? ` (${cleanText(item.lastError, 80)})` : ''}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn-sm';
      del.textContent = 'Delete';
      del.setAttribute(
        'aria-label',
        `Delete failed update for ${cleanText(item.title || 'this job', 60)}`,
      );
      del.addEventListener('click', async () => {
        await send('deleteDeadLetter', { id: item.id }).catch(() => {});
        await loadDeadLetters();
        setStatus('Failed update deleted.', 'ok');
      });
      row.append(text, del);
      elements.deadLettersList.append(row);
    }
  }

  async function loadDeadLetters() {
    try {
      const res = await send('getDeadLetters');
      renderDeadLetters(Array.isArray(res.items) ? res.items : []);
    } catch {}
  }

  async function loadOutboxDetails() {
    try {
      const res = await send('getOutboxDetails');
      const items = Array.isArray(res.items) ? res.items : [];
      renderOutboxDetails(items);
    } catch {}
    await loadDeadLetters();
  }

  function bindNotesAndOutboxEvents() {
    elements.candidateNotes.addEventListener('input', () => queueSaveNotesTags());

    elements.addTagBtn.addEventListener('click', () => {
      const currentTags = getCurrentTags();
      const val = cleanText(elements.newTagInput.value, 30).replace(/^#/, '');
      if (val && !currentTags.includes(val)) {
        setCurrentTags([...currentTags, val]);
        renderTags();
        queueSaveNotesTags();
      }
      elements.newTagInput.value = '';
    });

    elements.newTagInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        elements.addTagBtn.click();
      }
    });

    elements.quickTags.addEventListener('click', (event) => {
      const target = event.target.closest?.('[data-tag]');
      if (!target) return;
      const tag = target.dataset.tag;
      const currentTags = getCurrentTags();
      if (tag && !currentTags.includes(tag)) {
        setCurrentTags([...currentTags, tag]);
        renderTags();
        queueSaveNotesTags();
      }
    });

    elements.recentSearch.addEventListener('input', () => {
      setRecentSearchTerm(elements.recentSearch.value.trim());
      renderRecentJobs();
    });

    const filterButtons = [
      { id: 'filterAll', val: 'all' },
      { id: 'filterSaved', val: 'saved' },
      { id: 'filterApplied', val: 'applied' },
      { id: 'filterInterview', val: 'interviewing' },
      { id: 'filterOffer', val: 'offer' },
    ];
    filterButtons.forEach(({ id, val }) => {
      elements[id]?.addEventListener('click', () => {
        setRecentStatusFilter(val);
        filterButtons.forEach((b) => elements[b.id]?.classList.remove('active'));
        elements[id]?.classList.add('active');
        renderRecentJobs();
      });
    });

    elements.recentJobs.addEventListener('click', async (event) => {
      const button = event.target.closest?.('button[data-recent-index]');
      if (!button) return;
      const recent = filterRecentJobs()[Number(button.dataset.recentIndex)];
      if (!recent) return;
      try {
        await extensionApi.tabs.create({ url: sanitizeJobUrl(recent.url) });
      } catch (error) {
        setStatus(error?.message || String(error), 'err');
      }
    });

    elements.clearRecent.addEventListener('click', () =>
      withBusy('Clearing recent jobs…', async () => {
        await storageRemove(RECENT_JOBS_KEY);
        state.recentJobs = [];
        renderRecentJobs();
        return { message: 'Recent jobs cleared from this browser.', kind: 'ok' };
      }),
    );

    elements.outboxInspectorPanel.addEventListener('toggle', () => {
      if (elements.outboxInspectorPanel.open) loadOutboxDetails();
    });

    elements.conflictKeepMine?.addEventListener('click', () => resolveNotesConflict('mine'));
    elements.conflictUseTheirs?.addEventListener('click', () => resolveNotesConflict('theirs'));
    elements.conflictCombine?.addEventListener('click', () => resolveNotesConflict('merge'));
  }

  return {
    loadJobNotesTags,
    renderTags,
    queueSaveNotesTags,
    flushPendingNotesSaves,
    filterRecentJobs,
    renderRecentJobs,
    loadRecentJobs,
    recordRecentJob,
    loadOutboxDetails,
    loadDeadLetters,
    bindNotesAndOutboxEvents,
  };
};
