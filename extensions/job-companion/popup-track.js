globalThis.LinearJobPopupTrack = function createPopupTrack(ctx) {
  const {
    extensionApi,
    kit,
    startOfDay,
    dayKey,
    weekStats,
    elements,
    state,
    ACCENT_KEY,
    APP_THEME_KEY,
    SEEN_VERSION_KEY,
    GOAL_CELEBRATED_KEY,
    RECENT_JOBS_KEY,
    MAX_RECENT_JOBS,
    ACTIVITY_KEY,
    REMINDERS_KEY,
    WEEKLY_GOAL_KEY,
    STATUS_LABELS,
    send,
    withBusy,
    setStatus,
    openApp,
    openSection,
    activateTab,
    writeClipboard,
    storageGet,
    storageSet,
    storageRemove,
    statusLabel,
    sanitizedJobSummary,
    openModal,
    closeModal,
    learnOrigin,
    appPathForJob,
    copySnippet,
    getSnippets,
    getCurrentTags,
    setCurrentTags,
    pendingNotesSaves,
    getNotesEditRevision,
    bumpNotesEditRevision,
    getWeeklyGoal,
    setWeeklyGoalValue,
    getToastActionCurrent,
    getRecentSearchTerm,
    setRecentSearchTerm,
    getRecentStatusFilter,
    setRecentStatusFilter,
  } = ctx;

  const CONFETTI_COLORS = ['#6d5efc', '#ec4899', '#f59e0b', '#10b981', '#0ea5e9', '#f97316'];

  let notesLoadRevision = 0;
  let displayedNotesKey = '';
  const notesDrafts = new Map();
  let pipelineRequestRevision = 0;
  let pipelineDebounceTimer = null;
  let commandActiveIndex = 0;
  let filteredCommands = [];
  let themeChoice = 'system';
  let appTheme = '';
  let accentChoice = 'brand';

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
  let activeConflict = null;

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
    const fields = (activeConflict.fields || []).map((field) => CONFLICT_FIELD_LABELS[field] || field);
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
      if (revision !== getNotesEditRevision() || key !== noteKeyOf(state.job))
        return;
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
      open.setAttribute('aria-label', `Open ${[job.title, job.company, job.location].filter(Boolean).join(' · ')}`);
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

  function renderCustomRules(rules) {
    elements.customRulesList.replaceChildren();
    if (elements.customRulesCount)
      elements.customRulesCount.textContent = rules.length ? String(rules.length) : '';
    if (!rules.length) {
      const empty = document.createElement('div');
      empty.className = 'note';
      empty.textContent = 'No custom field overrides configured.';
      elements.customRulesList.append(empty);
      return;
    }
    for (const rule of rules) {
      const row = document.createElement('div');
      row.className = 'custom-rule-row';
      const info = document.createElement('span');
      info.textContent = `${rule.selector} → ${rule.role}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn-icon-del';
      del.textContent = '×';
      del.title = 'Delete rule';
      del.addEventListener('click', async () => {
        await send('deleteCustomFieldRule', { id: rule.id });
        await loadCustomRules();
        setStatus('Custom rule deleted.', 'ok');
      });
      row.append(info, del);
      elements.customRulesList.append(row);
    }
  }

  async function loadCustomRules() {
    try {
      const res = await send('getCustomFieldRules');
      const rules = Array.isArray(res.rules) ? res.rules : [];
      renderCustomRules(rules);
    } catch {}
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

  async function loadOutboxDetails() {
    try {
      const res = await send('getOutboxDetails');
      const items = Array.isArray(res.items) ? res.items : [];
      renderOutboxDetails(items);
    } catch {}
    await loadDeadLetters();
  }

  const DEAD_LETTER_REASONS = {
    'permanent-response': 'Rejected by Linear Job',
    'retry-exhausted': 'Gave up after a week offline',
    conflict: 'Needs review in Track',
  };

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
      del.setAttribute('aria-label', `Delete failed update for ${cleanText(item.title || 'this job', 60)}`);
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

  function renderAppearance() {
    // Radio-group keys: arrows move the choice and focus, like native radios.
    // Bound once: this runs on every accent change.
    if (elements.accentPicker && !elements.accentPicker.dataset.keysBound) {
      elements.accentPicker.dataset.keysBound = 'true';
      elements.accentPicker.addEventListener('keydown', (event) => {
        const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
        const step = keys[event.key];
        if (!step) return;
        event.preventDefault();
        const ids = kit.ACCENTS.map((accent) => accent.id);
        const next = ids[(ids.indexOf(accentChoice) + step + ids.length) % ids.length];
        applyAccent(next);
        storageSet({ [ACCENT_KEY]: next }).catch(() => {});
        [...elements.accentPicker.children].find((el) => el.dataset?.accentChoice === next)?.focus();
      });
    }

    for (const button of elements.themeSeg?.children || []) {
      const active = button.dataset?.themeChoice === themeChoice;
      button.classList?.toggle('active', active);
      button.setAttribute?.('aria-pressed', String(active));
    }
    if (elements.accentPicker && !elements.accentPicker.childElementCount) {
      for (const accent of kit.ACCENTS) {
        const swatch = document.createElement('button');
        swatch.type = 'button';
        swatch.className = 'swatch';
        swatch.dataset.accentChoice = accent.id;
        swatch.setAttribute('role', 'radio');
        swatch.setAttribute('aria-label', accent.label);
        swatch.title = accent.label;
        swatch.addEventListener('click', () => {
          applyAccent(accent.id);
          storageSet({ [ACCENT_KEY]: accent.id }).catch(() => {});
          setStatus(`Accent: ${accent.label}.`, 'ok');
        });
        elements.accentPicker.append(swatch);
      }
    }
    for (const swatch of elements.accentPicker?.children || []) {
      const active = swatch.dataset?.accentChoice === accentChoice;
      swatch.setAttribute?.('aria-checked', String(active));
      swatch.tabIndex = active ? 0 : -1;
    }
    if (elements.appearanceSummary) {
      const accent = kit.ACCENTS.find((item) => item.id === accentChoice);
      elements.appearanceSummary.textContent = `${themeName(themeChoice)} · ${accent?.label || ''}`;
    }
  }

  // "system" is shown as Auto: it follows the LinearBits app theme once the web
  // app has reported one over the bridge, and the OS before that.
  function applyTheme(theme) {
    themeChoice = theme === 'dark' || theme === 'light' ? theme : 'system';
    const resolved = themeChoice === 'system' ? appTheme : themeChoice;
    const root = document.documentElement;
    if (!root) return;
    const meta =
      typeof document.querySelector === 'function'
        ? document.querySelector('meta[name="color-scheme"]')
        : null;
    if (resolved === 'dark') {
      root.setAttribute('data-theme', 'dark');
      if (root.style) root.style.colorScheme = 'dark';
      if (meta) meta.content = 'dark';
    } else if (resolved === 'light') {
      root.setAttribute('data-theme', 'light');
      if (root.style) root.style.colorScheme = 'light';
      if (meta) meta.content = 'light';
    } else {
      if (root.removeAttribute) root.removeAttribute('data-theme');
      else if (root.attributes) delete root.attributes['data-theme'];
      if (root.style) root.style.colorScheme = 'light dark';
      if (meta) meta.content = 'light dark';
    }
    try {
      if (typeof localStorage !== 'undefined') {
        if (themeChoice === 'system') localStorage.removeItem('linearJobTheme');
        else localStorage.setItem('linearJobTheme', themeChoice);
        if (appTheme) localStorage.setItem(APP_THEME_KEY, appTheme);
        else localStorage.removeItem(APP_THEME_KEY);
      }
    } catch {
      // Ignore restricted localStorage.
    }
    renderAppearance();
  }

  function applyAccent(accent) {
    accentChoice = kit.isAccent(accent) ? accent : 'brand';
    const root = document.documentElement;
    if (root?.dataset) root.dataset.accent = accentChoice;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(ACCENT_KEY, accentChoice);
    } catch {
      // Ignore restricted localStorage.
    }
    renderAppearance();
  }

  async function initTheme() {
    const stored = await storageGet(['linearJobTheme', APP_THEME_KEY, ACCENT_KEY]);
    appTheme = ['light', 'dark'].includes(stored?.[APP_THEME_KEY]) ? stored[APP_THEME_KEY] : '';
    applyTheme(stored?.linearJobTheme || 'system');
    applyAccent(stored?.[ACCENT_KEY]);
    document.documentElement?.removeAttribute?.('data-theme-pending');
  }

  async function setThemeChoice(theme) {
    applyTheme(theme);
    await storageSet({ linearJobTheme: themeChoice });
    setStatus(
      themeChoice === 'system' && appTheme
        ? `Theme: Auto (matching LinearBits ${appTheme}).`
        : `Theme: ${themeName(themeChoice)}.`,
      'ok',
    );
  }

  async function cycleTheme() {
    const next = themeChoice === 'system' ? 'dark' : themeChoice === 'dark' ? 'light' : 'system';
    await setThemeChoice(next);
  }

  function handleAppThemeChange(newValue) {
    appTheme = newValue === 'light' || newValue === 'dark' ? newValue : '';
    if (themeChoice === 'system') applyTheme('system');
  }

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
              if (typeof res?.application?.updatedAt === 'string') app.updatedAt = res.application.updatedAt;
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

  async function loadOverlayPrefs() {
    try {
      const res = await send('getOverlayPrefs');
      if (res?.prefs) {
        state.overlayPrefs = res.prefs;
        if (elements.overlayPillToggle) {
          elements.overlayPillToggle.setAttribute('aria-checked', String(res.prefs.pillEnabled));
          elements.overlayPillToggle.textContent = res.prefs.pillEnabled ? 'On' : 'Off';
        }
        if (elements.snoozedDomainsNote) {
          const count = res.prefs.snoozedDomains?.length || 0;
          elements.snoozedDomainsNote.textContent = count
            ? `Snoozed on ${count} domain${count === 1 ? '' : 's'}: ${res.prefs.snoozedDomains.slice(0, 4).join(', ')}`
            : 'No domains snoozed.';
        }
      }
    } catch {}
  }

  function buildCommands() {
    return [
      { label: state.currentStatus === 'untracked' ? 'Save current job to pipeline' : 'Update current job details', kbd: 'S', run: () => clickIfEnabled(elements.save) },
      { label: 'Mark current job applied', kbd: 'A', run: () => clickIfEnabled(elements.applied) },
      { label: 'Autofill application form', kbd: 'F', run: () => clickIfEnabled(elements.fill) },
      {
        label: 'Preview autofill',
        kbd: 'Preview',
        run: () => clickIfEnabled(elements.previewFillBtn),
      },
      {
        label: 'Undo last autofill on page',
        kbd: 'Undo',
        run: () => clickIfEnabled(elements.undoFillBtn),
      },
      {
        label: 'Highlight skills on the page',
        kbd: 'Lens',
        run: () => clickIfEnabled(elements.highlightJdBtn),
      },
      {
        label: 'Run server ATS fit & keyword gap score',
        kbd: 'ATS',
        run: () => {
          openSection('apply', 'atsPanel');
          elements.runAtsScoreBtn?.click();
        },
      },
      {
        label: 'Generate tailored cover letter',
        kbd: 'Letter',
        run: () => {
          openSection('apply', 'coverLetterPanel');
          elements.generateCoverLetterBtn?.click();
        },
      },
      {
        label: 'Draft screening question answer',
        kbd: 'Copilot',
        run: () => {
          openSection('apply', 'answersPanel');
          elements.answerQuestionInput?.focus();
        },
      },
      {
        label: 'View pay benchmark and company',
        kbd: 'Intel',
        run: () => openSection('job', 'payPanel'),
      },
      {
        label: 'Open interview prep plan',
        kbd: 'Prep',
        run: () => openSection('job', 'learnPrepCard'),
      },
      {
        label: 'Archive this job description offline',
        kbd: 'MD',
        run: () => clickIfEnabled(elements.saveSnapshotBtn),
      },
      {
        label: 'Scan this job board for new roles',
        kbd: 'Feed',
        run: () => {
          openSection('track', 'feedScannerCard');
          elements.scanFeedBtn?.click();
        },
      },
      {
        label: 'Add a quick-copy snippet',
        kbd: 'Snip',
        run: () => {
          openSection('apply', 'snippetsPanel');
          elements.snippetLabelInput?.focus();
        },
      },
      { label: 'This week: goal, streak, follow-ups', kbd: 'Week', run: () => activateTab('track') },
      { label: 'Open outreach plan', kbd: 'Fast', run: () => openSection('job', 'fastTrackCard') },
      { label: 'Open Lead organizer (priority, type, follow-up)', kbd: 'Lead', run: () => openSection('job', 'leadOrganizerCard') },
      { label: 'Open Daily Battle Plan in Linear Job', kbd: 'Plan', run: () => openApp('') },
      { label: 'Go to Role', kbd: '1', run: () => activateTab('job') },
      { label: 'Go to Apply', kbd: '2', run: () => activateTab('apply') },
      { label: 'Go to Track', kbd: '3', run: () => activateTab('track') },
      { label: 'Go to Settings', kbd: '4', run: () => activateTab('settings') },
      { label: 'Switch theme (Auto / Dark / Light)', kbd: 'Theme', run: () => cycleTheme() },
      { label: 'Copy clean job link', kbd: 'L', run: () => clickIfEnabled(elements.copyLinkBtn) },
      { label: 'Open notes for this role', kbd: 'N', run: () => openSection('track', 'notesPanel') },
      { label: 'Copy weekly recap', kbd: 'Recap', run: () => elements.copyRecapBtn?.click() },
      {
        label: 'Export job-search log (CSV)',
        kbd: 'Log',
        run: () => elements.exportActivityBtn?.click(),
      },
      {
        label: 'Change accent color',
        kbd: 'Color',
        run: () => openSection('settings', 'appearancePanel'),
      },
      { label: 'Open in Linear Jobs', kbd: 'O', run: () => openApp(appPathForJob()) },
    ];
  }

  function selectCommand(index) {
    const list = elements.commandPaletteList;
    const option = list?.children[index]?.children[0];
    if (!filteredCommands[index] || !option) return;
    const previous = list.children[commandActiveIndex]?.children[0];
    previous?.setAttribute('data-active', 'false');
    previous?.setAttribute('aria-selected', 'false');
    commandActiveIndex = index;
    option.setAttribute('data-active', 'true');
    option.setAttribute('aria-selected', 'true');
    elements.commandPaletteInput?.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView?.({ block: 'nearest' });
  }

  function renderCommandPalette() {
    if (!elements.commandPaletteList) return;
    const q = cleanText(elements.commandPaletteInput?.value || '', 80).toLowerCase();
    const roleOnly = ['S', 'A', 'F', 'Undo', 'Lens', 'ATS', 'Letter', 'Intel', 'Prep', 'MD', 'Fast', 'Lead', 'L', 'N'];
    const base = buildCommands().filter(({ kbd }) =>
      (state.job || !roleOnly.includes(kbd)) && (kbd !== 'A' || !elements.applied.disabled),
    );
    for (const snippet of getSnippets()) {
      base.push({
        label: `Copy snippet: ${snippet.label}`,
        kbd: 'Copy',
        run: () => copySnippet(snippet),
      });
    }
    for (const r of state.recentJobs) {
      base.push({
        label: `Revisit: ${r.title} at ${r.company}`,
        kbd: statusLabel(r.status, false),
        run: () => extensionApi.tabs.create({ url: sanitizeJobUrl(r.url) }),
      });
    }
    filteredCommands = base.filter((c) => !q || c.label.toLowerCase().includes(q));
    commandActiveIndex = Math.min(commandActiveIndex, Math.max(0, filteredCommands.length - 1));
    const list = elements.commandPaletteList;
    const input = elements.commandPaletteInput;
    list.setAttribute('aria-label', 'Available actions and recent roles');
    input?.setAttribute('role', 'combobox');
    input?.setAttribute('aria-expanded', 'true');
    input?.setAttribute('aria-autocomplete', 'list');
    input?.setAttribute('aria-controls', list.id);
    list.replaceChildren();
    list.scrollTop = 0;
    if (!filteredCommands.length) {
      const empty = document.createElement('li');
      empty.id = 'cmd-empty';
      empty.setAttribute('role', 'option');
      empty.setAttribute('aria-disabled', 'true');
      empty.className = 'muted';
      empty.textContent = 'No matching actions or recent roles.';
      list.append(empty);
      input?.setAttribute('aria-activedescendant', empty.id);
      return;
    }
    filteredCommands.forEach((cmd, idx) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      li.setAttribute('role', 'presentation');
      btn.className = 'cmd-item';
      btn.id = `cmd-option-${idx}`;
      btn.title = cmd.label;
      btn.tabIndex = -1;
      btn.setAttribute('role', 'option');
      btn.setAttribute('data-active', String(idx === commandActiveIndex));
      btn.setAttribute('aria-selected', String(idx === commandActiveIndex));
      if (idx === commandActiveIndex) input?.setAttribute('aria-activedescendant', btn.id);
      const span = document.createElement('span');
      span.textContent = cmd.label;
      const kbd = document.createElement('span');
      kbd.className = 'cmd-kbd';
      kbd.textContent = cmd.kbd;
      btn.append(span, kbd);
      btn.addEventListener('click', () => {
        closeModal(elements.commandPalette);
        cmd.run();
      });
      li.append(btn);
      elements.commandPaletteList.append(li);
    });
  }

  function openCommandPaletteModal() {
    commandActiveIndex = 0;
    if (elements.commandPaletteInput) elements.commandPaletteInput.value = '';
    renderCommandPalette();
    openModal(elements.commandPalette);
    elements.commandPaletteInput?.focus();
  }

  async function setReminder(days) {
    if (!state.job) return;
    const targetDate = new Date(Date.now() + days * 86_400_000).toISOString();
    await withBusy(`Setting reminder for +${days} days…`, async () => {
      const res = await send('setFollowUpReminder', {
        job: state.job,
        targetDate,
        applicationId: state.application?.id || '',
      });
      elements.activeReminder.hidden = false;
      const formatted = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
        new Date(targetDate),
      );
      elements.reminderDateText.textContent = formatted;
      renderToday().catch(() => {});
      if (res?.queued || res?.conflict || res?.rejected) {
        return { message: `Reminder set for ${formatted}. Saved locally · will sync.`, kind: 'warn' };
      }
      return { message: `Reminder set for ${formatted}.`, kind: 'ok' };
    });
  }

  async function readReminders() {
    const stored = await storageGet(REMINDERS_KEY);
    const value = stored?.[REMINDERS_KEY];
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  async function loadActiveReminder(job) {
    const reminders = await readReminders();
    const url = job.canonicalUrl || job.url;
    const match = Object.values(reminders).find(
      (item) =>
        item &&
        ((job.fingerprint && item.fingerprint === job.fingerprint) ||
          (url && item.canonicalUrl === url)),
    );
    const when = match ? new Date(match.targetDate) : null;
    if (!when || Number.isNaN(when.getTime())) {
      elements.activeReminder.hidden = true;
      return;
    }
    elements.activeReminder.hidden = false;
    elements.reminderDateText.textContent = new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
    }).format(when);
  }

  async function readActivity() {
    const stored = await storageGet(ACTIVITY_KEY);
    return Array.isArray(stored?.[ACTIVITY_KEY]) ? stored[ACTIVITY_KEY] : [];
  }

  function celebrate() {
    const layer = elements.confettiLayer;
    if (!layer || prefersReducedMotion() || typeof setTimeout !== 'function') return;
    layer.replaceChildren();
    for (let i = 0; i < 36; i += 1) {
      const piece = document.createElement('i');
      piece.style.setProperty?.('--x', `${Math.round(Math.random() * 100)}%`);
      piece.style.setProperty?.('--drift', `${Math.round((Math.random() - 0.5) * 120)}px`);
      piece.style.setProperty?.('--spin', `${Math.round(Math.random() * 720 - 360)}deg`);
      piece.style.setProperty?.('--delay', `${Math.round(Math.random() * 220)}ms`);
      piece.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      layer.append(piece);
    }
    layer.dataset.active = 'true';
    setTimeout(() => {
      layer.dataset.active = 'false';
      layer.replaceChildren();
    }, 1900);
  }

  // Once per week, the first time the Track card sees the goal met.
  async function maybeCelebrateGoal(stats) {
    const week = dayKey(stats.weekStart || startOfDay(new Date()));
    const stored = await storageGet(GOAL_CELEBRATED_KEY);
    if (stored?.[GOAL_CELEBRATED_KEY] === week) return;
    await storageSet({ [GOAL_CELEBRATED_KEY]: week });
    celebrate();
    // The application that met the goal keeps its Undo.
    setStatus(`Weekly goal reached: ${stats.total} applications. Nice work!`, 'ok', {
      action: getToastActionCurrent(),
    });
  }

  async function loadWeeklyGoal() {
    const bootGoal = Number(state.bootstrap?.weeklyGoal);
    const stored = await storageGet(WEEKLY_GOAL_KEY);
    const storedVal = Math.round(Number(stored?.[WEEKLY_GOAL_KEY]));
    const nextGoal =
      Number.isFinite(bootGoal) && bootGoal >= 1 && bootGoal <= 100
        ? Math.round(bootGoal)
        : Number.isFinite(storedVal) && storedVal >= 1 && storedVal <= 100
          ? storedVal
          : 10;
    setWeeklyGoalValue(nextGoal);
    if (elements.goalInput) elements.goalInput.value = String(nextGoal);
    if (elements.goalSummary) elements.goalSummary.textContent = `${nextGoal} / week`;
  }

  async function loadDailyPlan() {
    if (!elements.dailySprintCard) return;
    if (!state.settings?.connected) {
      elements.dailySprintCard.hidden = true;
      return;
    }
    try {
      const res = await send('getDailyPlan');
      const plan = res?.plan;
      const top = Array.isArray(plan?.sprintTasks)
        ? plan.sprintTasks.find((t) => !t.completed) || plan.sprintTasks[0]
        : null;
      if (!top) {
        elements.dailySprintCard.hidden = true;
        return;
      }
      elements.dailySprintCard.hidden = false;
      if (elements.dailySprintTitle) elements.dailySprintTitle.textContent = cleanText(top.title, 100);
      if (elements.dailySprintDetail) elements.dailySprintDetail.textContent = cleanText(top.detail, 140);
    } catch {
      elements.dailySprintCard.hidden = true;
    }
  }

  function followUpUrlKey(value) {
    const canon = kit.canonicalizeJobUrl?.(value);
    if (canon) return canon;
    try {
      const url = new URL(String(value || ''));
      url.hash = '';
      url.searchParams.sort();
      return url.href.replace(/\/+$/, '');
    } catch {
      return '';
    }
  }

  // Connected: the server's daily plan owns the counts; the local log is the offline stand-in.
  function withServerCounts(stats, counts) {
    if (counts?.source !== 'server' || !Number.isFinite(Number(counts.appliedThisWeek))) return stats;
    return {
      ...stats,
      total: Number(counts.appliedThisWeek),
      ...(Number.isFinite(Number(counts.appliedToday)) ? { appliedToday: Number(counts.appliedToday) } : {}),
      ...(counts.streak != null && Number.isFinite(Number(counts.streak)) ? { streak: Number(counts.streak) } : {}),
      source: 'server',
    };
  }

  async function renderToday(now = new Date()) {
    if (!elements.todayCard) return;
    const [storedActivity, reminders, followUpRes, counts] = await Promise.all([
      storageGet(ACTIVITY_KEY),
      readReminders(),
      state.settings?.connected ? send('getFollowUpQueue').catch(() => null) : Promise.resolve(null),
      state.settings?.connected ? send('getTodayCounts').catch(() => null) : Promise.resolve(null),
    ]);
    const serverGoal = Number(counts?.weeklyGoal);
    if (counts?.source === 'server' && Number.isFinite(serverGoal) && serverGoal >= 1 && serverGoal <= 100) {
      setWeeklyGoalValue(Math.round(serverGoal));
    }
    const weeklyGoal = getWeeklyGoal();
    const activity = Array.isArray(storedActivity?.[ACTIVITY_KEY])
      ? storedActivity[ACTIVITY_KEY]
      : [];
    const stats = withServerCounts(weekStats(activity, now), counts);
    const pct = Math.min(100, Math.round((stats.total / weeklyGoal) * 100));
    elements.goalRingArc.setAttribute('stroke-dasharray', `${pct} 100`);
    elements.goalRingValue.textContent = String(stats.total);
    elements.todayCard.dataset.met = String(stats.total >= weeklyGoal);
    elements.goalHeadline.textContent = `${stats.total} of ${weeklyGoal} applications this week`;
    elements.goalSubline.textContent = kit.goalHeadline(stats, weeklyGoal, now);
    if (stats.total >= weeklyGoal) maybeCelebrateGoal(stats).catch(() => {});
    elements.streakValue.textContent = String(stats.streak);
    elements.streakValue.parentElement?.setAttribute?.('data-hot', String(stats.streak >= 3));
    elements.weekBars.replaceChildren();
    const peak = Math.max(1, Math.ceil(weeklyGoal / 5), ...stats.days.map((day) => day.count));
    const names = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
    stats.days.forEach((day, index) => {
      const bar = document.createElement('span');
      bar.className = 'week-bar';
      bar.dataset.count = String(day.count);
      bar.dataset.today = String(day.isToday);
      bar.title = `${day.count} applied`;
      const fill = document.createElement('i');
      fill.style.height = `${day.count ? Math.max(5, Math.round((day.count / peak) * 20)) : 3}px`;
      const label = document.createElement('b');
      label.textContent = names[index];
      bar.append(fill, label);
      elements.weekBars.append(bar);
    });

    const endOfToday = startOfDay(now).getTime() + 86_400_000;
    const localDue = Object.values(reminders)
      .filter((item) => item && Date.parse(item.targetDate) < endOfToday)
      .sort((a, b) => Date.parse(a.targetDate) - Date.parse(b.targetDate))
      .map((item) => ({
        targetType: 'local_reminder',
        fingerprint: item.fingerprint,
        canonicalUrl: item.canonicalUrl,
        jobTitle: item.title,
        company: item.company,
        dueAt: item.targetDate,
      }));
    // Reminders set in this browser that Linear Job does not list yet stay visible.
    const serverDue = Array.isArray(followUpRes?.items)
      ? followUpRes.items.filter((item) => item && item.targetType !== 'local_reminder')
      : [];
    const listed = new Set(
      serverDue.map((item) => followUpUrlKey(item.applyUrl || item.canonicalUrl)).filter(Boolean),
    );
    const due = [
      ...serverDue,
      ...localDue.filter((item) => !listed.has(followUpUrlKey(item.canonicalUrl))),
    ];

    const unavailable = state.settings?.connected && (!followUpRes || followUpRes.offline);
    elements.dueFollowUps.hidden = due.length === 0 && !unavailable;
    elements.dueFollowUpsList.replaceChildren();
    if (unavailable) {
      const warning = document.createElement('li');
      warning.className = 'list-row';
      const label = document.createElement('span');
      label.textContent = 'Synced follow-ups unavailable. Only browser reminders are shown.';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn-xs';
      retry.textContent = 'Retry';
      retry.addEventListener('click', async () => {
        retry.disabled = true;
        try {
          await renderToday();
        } catch {
          setStatus('Could not reload reminders.', 'err');
        } finally {
          retry.disabled = false;
        }
      });
      warning.append(label, retry);
      elements.dueFollowUpsList.append(warning);
    }
    for (const item of due.slice(0, 6)) {
      const li = document.createElement('li');
      const isServerItem = item.targetType === 'application' || item.targetType === 'contact';
      li.className = isServerItem ? 'followup-row' : 'list-row';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'recent-open';
      const title = document.createElement('strong');
      title.textContent = cleanText(item.jobTitle || item.title || item.contactName, 72) || 'Follow-up';
      const sub = document.createElement('span');
      sub.textContent = [cleanText(item.company, 50), cleanText(item.reason, 60)].filter(Boolean).join(' · ');
      open.append(title, sub);
      const dueDate = item.dueAt || item.targetDate;
      const dueInfo = dueDate ? kit.dueLabel(dueDate, now) : { label: 'Due', tone: 'warn' };
      const url = sanitizeJobUrl(item.linkedinUrl || item.applyUrl || item.canonicalUrl || '');
      if (url) open.addEventListener('click', () => extensionApi.tabs.create({ url }));
      else if (isServerItem) {
        open.addEventListener('click', () =>
          openApp(item.targetType === 'contact' ? '/pipeline/network' : '/pipeline?followups=1').catch(() => {}),
        );
      }

      if (!isServerItem) {
        if (dueInfo.label) {
          const chip = document.createElement('span');
          chip.className = `due-chip${dueInfo.tone ? ` ${dueInfo.tone}` : ''}`;
          chip.textContent = dueInfo.label;
          li.append(chip);
        }
        const done = document.createElement('button');
        done.type = 'button';
        done.className = 'btn btn-xs';
        done.textContent = 'Done';
        done.addEventListener('click', () => updateReminder([done], 'clearFollowUpReminder', {
          job: { fingerprint: item.fingerprint, canonicalUrl: item.canonicalUrl },
        }, 'Follow-up cleared.'));
        li.prepend?.(open);
        if (!li.prepend) li.append(open);
        li.append(done);
      } else {
        const top = document.createElement('div');
        top.className = 'followup-top';
        top.append(open);
        if (dueInfo.label) {
          const chip = document.createElement('span');
          chip.className = `due-chip${dueInfo.tone ? ` ${dueInfo.tone}` : ''}`;
          chip.textContent = dueInfo.label;
          top.append(chip);
        }
        const actions = document.createElement('div');
        actions.className = 'followup-actions';

        if (item.suggestedBody) {
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'btn btn-xs';
          copyBtn.textContent = 'Copy & LinkedIn';
          copyBtn.addEventListener('click', async () => {
            try {
              await writeClipboard(item.suggestedBody);
            } catch {
              setStatus('Could not copy the follow-up draft.', 'err');
              return;
            }
            const liUrl = sanitizeJobUrl(item.linkedinUrl) || kit.buildPeopleSearchLinks(item.company, item.jobTitle)[0]?.url;
            if (liUrl) {
              try {
                await extensionApi.tabs.create({ url: liUrl });
              } catch {
                setStatus('Message copied. Could not open LinkedIn.', 'err');
                return;
              }
            }
            setStatus('Follow-up message copied.', 'ok');
          });
          actions.append(copyBtn);

          const polishBtn = document.createElement('button');
          polishBtn.type = 'button';
          polishBtn.className = 'btn btn-xs';
          polishBtn.textContent = 'Polish';
          polishBtn.addEventListener('click', async () => {
            polishBtn.disabled = true;
            try {
              const res = await send('actFollowUp', {
                followUpAction: 'polish_ai',
                subject: item.suggestedSubject || '',
                body: item.suggestedBody,
                jobTitle: item.jobTitle || '',
                company: item.company || '',
              });
              const polished = res?.body || item.suggestedBody;
              item.suggestedBody = polished;
              await writeClipboard(polished);
              setStatus(res.polished ? 'Polished draft copied.' : 'Original draft copied. AI polish unavailable.', 'ok');
            } catch (err) {
              setStatus(err?.message || 'Polish failed.', 'err');
            } finally {
              polishBtn.disabled = false;
            }
          });
          actions.append(polishBtn);
        }

        const snoozeBtn = document.createElement('button');
        snoozeBtn.type = 'button';
        snoozeBtn.className = 'btn btn-xs';
        snoozeBtn.textContent = '+3d';
        snoozeBtn.title = 'Snooze 3 days';
        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.className = 'btn btn-xs btn-primary';
        doneBtn.textContent = 'Done';
        const target = {
          targetType: item.targetType,
          applicationId: item.applicationId || '',
          contactId: item.contactId || '',
        };
        const buttons = [snoozeBtn, doneBtn];
        snoozeBtn.addEventListener('click', () => updateReminder(buttons, 'actFollowUp', {
          ...target, followUpAction: 'snooze', snoozeDays: 3,
        }, 'Snoozed 3 days.'));
        doneBtn.addEventListener('click', () => updateReminder(buttons, 'actFollowUp', {
          ...target, followUpAction: 'done', fingerprint: item.fingerprint || '', canonicalUrl: item.canonicalUrl || '',
        }, 'Follow-up marked done.'));

        actions.append(snoozeBtn, doneBtn);
        li.append(top, actions);
      }
      elements.dueFollowUpsList.append(li);
    }
    if (elements.trackTabBadge) {
      elements.trackTabBadge.hidden = due.length === 0;
      elements.trackTabBadge.textContent = String(due.length);
      elements.trackTabBadge.title = `${due.length} follow-up${due.length === 1 ? '' : 's'} due`;
    }
  }

  async function updateReminder(buttons, action, payload, success) {
    if (buttons.some((button) => button.disabled)) return;
    for (const button of buttons) button.disabled = true;
    try {
      await send(action, payload);
    } catch (err) {
      for (const button of buttons) button.disabled = false;
      setStatus(err?.message || 'Could not update the follow-up.', 'err');
      return;
    }
    try {
      await renderToday();
      setStatus(success, 'ok');
    } catch {
      setStatus('Update saved. Reopen the panel to refresh reminders.', 'err');
    }
  }

  async function setWeeklyGoal(value) {
    const next = Math.max(1, Math.min(100, Math.round(Number(value)) || getWeeklyGoal()));
    setWeeklyGoalValue(next);
    if (elements.goalInput) elements.goalInput.value = String(next);
    if (elements.goalSummary) elements.goalSummary.textContent = `${next} / week`;
    await storageSet({ [WEEKLY_GOAL_KEY]: next });
    if (state.settings?.connected) {
      send('setWeeklyGoal', { weeklyGoal: next }).catch(() => {});
    }
    await renderToday();
  }

  // The service worker records the version an update came from (a fresh install
  // records the current one), so the card shows once, and only after an update.
  async function maybeShowWhatsNew() {
    if (!elements.whatsNewCard) return;
    const current = extensionApi?.runtime?.getManifest?.()?.version || '';
    const stored = await storageGet(SEEN_VERSION_KEY);
    const seen = stored?.[SEEN_VERSION_KEY];
    if (!seen) {
      if (current) await storageSet({ [SEEN_VERSION_KEY]: current });
      return;
    }
    if (current !== kit.WHATS_NEW.version || !kit.isNewerVersion(seen, current)) return;
    elements.whatsNewTitle.textContent = `New in ${current}`;
    elements.whatsNewList.replaceChildren();
    for (const item of kit.WHATS_NEW.items) {
      const li = document.createElement('li');
      li.textContent = item;
      elements.whatsNewList.append(li);
    }
    elements.whatsNewCard.hidden = false;
  }

  function bindTrackEvents() {
    for (const button of elements.themeSeg?.children || []) {
      button.addEventListener('click', () =>
        setThemeChoice(button.dataset?.themeChoice || 'system').catch(() => {}),
      );
    }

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
    elements.refreshFollowUpsBtn?.addEventListener('click', () =>
      renderToday().then(() => setStatus('Follow-ups synced.', 'ok')).catch(() => {}),
    );
    elements.openBattlePlanBtn?.addEventListener('click', () => openApp('').catch(() => {}));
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

    elements.pairFromWebBtn?.addEventListener('click', () =>
      openApp('/apply/ai?view=setup#extension'),
    );
    elements.reconnectBtn?.addEventListener('click', () =>
      openApp('/apply/ai?view=setup#extension'),
    );

    elements.overlayPillToggle?.addEventListener('click', async () => {
      const next = !state.overlayPrefs.pillEnabled;
      const res = await send('setOverlayPrefs', { prefs: { pillEnabled: next } });
      if (res?.prefs) {
        state.overlayPrefs = res.prefs;
        elements.overlayPillToggle.setAttribute('aria-checked', String(next));
        elements.overlayPillToggle.textContent = next ? 'On' : 'Off';
        setStatus(`Floating companion pill ${next ? 'enabled' : 'disabled'}.`, 'ok');
      }
    });

    elements.clearSnoozedDomainsBtn?.addEventListener('click', async () => {
      await send('setOverlayPrefs', { prefs: { snoozedDomains: [] } });
      await loadOverlayPrefs();
      setStatus('Reset snoozed domains.', 'ok');
    });

    elements.openCommandPalette?.addEventListener('click', () => openCommandPaletteModal());
    elements.closeCommandPaletteBtn?.addEventListener('click', () =>
      closeModal(elements.commandPalette),
    );
    elements.commandPaletteInput?.addEventListener('input', () => {
      commandActiveIndex = 0;
      renderCommandPalette();
    });
    elements.commandPaletteInput?.addEventListener('keydown', (event) => {
      if (event.isComposing || !filteredCommands.length) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        selectCommand(Math.min(filteredCommands.length - 1, commandActiveIndex + 1));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        selectCommand(Math.max(0, commandActiveIndex - 1));
      } else if (event.key === 'Enter' && !event.repeat && filteredCommands[commandActiveIndex]) {
        event.preventDefault();
        const picked = filteredCommands[commandActiveIndex];
        closeModal(elements.commandPalette);
        picked.run();
      }
    });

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

    elements.remind1d?.addEventListener('click', () => setReminder(1));
    elements.remind3d.addEventListener('click', () => setReminder(3));
    elements.remind7d.addEventListener('click', () => setReminder(7));
    elements.remind14d.addEventListener('click', () => setReminder(14));

    elements.cancelReminder.addEventListener('click', () =>
      withBusy('Clearing reminder…', async () => {
        if (!state.job) return;
        await send('clearFollowUpReminder', {
          job: state.job,
          applicationId: state.application?.id || '',
        });
        elements.activeReminder.hidden = true;
        renderToday().catch(() => {});
        return { message: 'Follow-up reminder cleared.', kind: 'ok' };
      }),
    );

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

    elements.customRulesPanel.addEventListener('toggle', () => {
      if (elements.customRulesPanel.open) loadCustomRules();
    });

    elements.addCustomRuleBtn.addEventListener('click', async () => {
      const selector = elements.customRuleSelector.value.trim();
      const role = elements.customRuleRole.value;
      if (!selector) {
        setStatus('Enter a CSS selector for the custom rule.', 'err');
        return;
      }
      await send('saveCustomFieldRule', { rule: { selector, role } });
      elements.customRuleSelector.value = '';
      await loadCustomRules();
      setStatus('Custom rule added.', 'ok');
    });

    elements.outboxInspectorPanel.addEventListener('toggle', () => {
      if (elements.outboxInspectorPanel.open) loadOutboxDetails();
    });

    elements.themeToggle.addEventListener('click', () => cycleTheme());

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

    elements.goalMinus?.addEventListener('click', () =>
      setWeeklyGoal(getWeeklyGoal() - 1).catch(() => {}),
    );
    elements.goalPlus?.addEventListener('click', () =>
      setWeeklyGoal(getWeeklyGoal() + 1).catch(() => {}),
    );
    elements.goalInput?.addEventListener('change', () =>
      setWeeklyGoal(elements.goalInput.value).catch(() => {}),
    );

    elements.copyRecapBtn?.addEventListener('click', async () => {
      try {
        await writeClipboard(kit.weeklyRecap(await readActivity(), getWeeklyGoal()));
        setStatus('Weekly recap copied.', 'ok');
      } catch (error) {
        setStatus(error?.message || 'Copy failed.', 'err');
      }
    });

    elements.exportActivityBtn?.addEventListener('click', async () => {
      const activity = await readActivity().catch(() => []);
      if (!activity.length) {
        setStatus('Save or apply to a role to start your job-search log.', 'warn');
        return;
      }
      const stamp = new Date().toISOString().slice(0, 10);
      // The BOM keeps Excel from garbling accented names (Société, Zürich).
      downloadFile(`job-search-log-${stamp}.csv`, `\uFEFF${kit.activityCsv(activity)}`, 'text/csv');
      setStatus(`Exported ${activity.length} entr${activity.length === 1 ? 'y' : 'ies'}.`, 'ok');
    });

    elements.conflictKeepMine?.addEventListener('click', () => resolveNotesConflict('mine'));
    elements.conflictUseTheirs?.addEventListener('click', () => resolveNotesConflict('theirs'));
    elements.conflictCombine?.addEventListener('click', () => resolveNotesConflict('merge'));

    elements.exportDeadLetters?.addEventListener('click', async () => {
      try {
        const res = await send('exportDeadLetters');
        const stamp = new Date().toISOString().slice(0, 10);
        downloadFile(`linear-job-failed-updates-${stamp}.json`, res.json || '[]', 'application/json');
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
        await loadDeadLetters();
        setStatus(`Cleared ${res.removed || 0} failed update${res.removed === 1 ? '' : 's'}.`, 'ok');
      } catch (error) {
        setStatus(error?.message || 'Could not clear failed updates.', 'err');
      }
    });

    elements.dismissWhatsNew?.addEventListener('click', () => {
      elements.whatsNewCard.hidden = true;
      const current = extensionApi?.runtime?.getManifest?.()?.version || kit.WHATS_NEW.version;
      storageSet({ [SEEN_VERSION_KEY]: current }).catch(() => {});
    });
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
    loadCustomRules,
    loadOutboxDetails,
    loadDeadLetters,
    initTheme,
    applyTheme,
    applyAccent,
    handleAppThemeChange,
    loadSnapshots,
    loadSyncedPipeline,
    loadOverlayPrefs,
    renderCommandPalette,
    openCommandPaletteModal,
    loadActiveReminder,
    celebrate,
    loadWeeklyGoal,
    setWeeklyGoal,
    loadDailyPlan,
    renderToday,
    maybeShowWhatsNew,
    bindTrackEvents,
  };
};
