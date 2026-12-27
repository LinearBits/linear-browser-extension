// Popup runtime utilities, role rendering, undo stage action, and stage/fill
// control handlers shared across the Job Companion popup controllers.
globalThis.LinearJobPopupRuntime = function createPopupRuntime(ctx) {
  const {
    extensionApi,
    elements,
    state,
    send,
    withBusy,
    normalizeInsights,
    isTrackedStatus,
    statusLabel,
    currentJobKey,
    getCurrentTags,
    getControllers,
    resetJobTransientState,
  } = ctx;

  let statusHideTimer = null;
  let toastActionHandler = null;
  let toastActionCurrent = null;

  function sanitizedJobSummary(job) {
    if (!job) return '';
    const insights = normalizeInsights(job);
    const title = cleanText(job.title, 160) || 'Untitled role';
    const company = cleanText(job.company, 160);
    const location = cleanText(job.location, 160);
    const url = sanitizeJobUrl(job.canonicalUrl || job.url || job.source);
    const deadline = deadlineInfo(insights.validThrough);
    const lines = [company ? `${title} — ${company}` : title];
    if (location) lines.push(location);
    const arrangement = [...insights.employmentTypes, insights.workplaceType]
      .filter(Boolean)
      .join(' · ');
    if (arrangement) lines.push(arrangement);
    if (insights.salary) lines.push(insights.salary);
    if (deadline) lines.push(`Apply by ${deadline.dateLabel}`);
    if (insights.skills.length) lines.push(`Skills: ${insights.skills.slice(0, 8).join(', ')}`);
    if (url) lines.push(url);
    return lines.join('\n');
  }

  function setStatus(message, kind = '', { quiet = false, action = null } = {}) {
    elements.status.textContent = message;
    elements.status.className = kind;
    if (typeof clearTimeout === 'function') clearTimeout(statusHideTimer);
    const show = !quiet && Boolean(message) && message !== 'Ready.';
    toastActionHandler = show && action?.run ? action.run : null;
    toastActionCurrent = toastActionHandler ? action : null;
    if (elements.toastAction) {
      elements.toastAction.hidden = !toastActionHandler;
      elements.toastAction.textContent = action?.label || 'Undo';
    }
    if (elements.status.dataset) elements.status.dataset.show = String(show);
    if (elements.toast?.dataset) elements.toast.dataset.show = String(show);
    if (show && typeof setTimeout === 'function') {
      statusHideTimer = setTimeout(
        () => {
          if (elements.status.dataset) elements.status.dataset.show = 'false';
          if (elements.toast?.dataset) elements.toast.dataset.show = 'false';
          if (elements.toastAction) elements.toastAction.hidden = true;
          toastActionHandler = null;
          toastActionCurrent = null;
        },
        toastActionHandler ? 7000 : kind === 'err' || kind === 'warn' ? 6000 : 3200,
      );
    }
  }

  elements.toastAction?.addEventListener('click', () => {
    const run = toastActionHandler;
    toastActionHandler = null;
    toastActionCurrent = null;
    if (elements.toastAction) elements.toastAction.hidden = true;
    if (!run) return;
    Promise.resolve()
      .then(run)
      .catch((error) => setStatus(error?.message || String(error), 'err'));
  });

  function captureConflictNote(result) {
    const fields = Array.isArray(result?.conflicts) ? result.conflicts : [];
    if (!fields.length) return '';
    return ` Linear Jobs kept its newer ${fields.join(', ')}; review them under Notes.`;
  }

  function originPattern(rawUrl) {
    try {
      const url = new URL(rawUrl);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported URL');
      return `${url.origin}/*`;
    } catch {
      throw new Error('A valid HTTP or HTTPS URL is required.');
    }
  }

  function serviceBase(rawUrl) {
    const url = new URL(rawUrl);
    const loopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
      throw new Error('Linear Jobs service URLs must use HTTPS outside local development.');
    }
    return url.origin + url.pathname.replace(/\/+$/, '');
  }

  async function requestOrigins(rawUrls) {
    const origins = [...new Set(rawUrls.filter(Boolean).map(originPattern))];
    if (!origins.length) return true;
    const missing = [];
    for (const origin of origins) {
      if (!(await extensionApi.permissions.contains({ origins: [origin] }))) missing.push(origin);
    }
    if (!missing.length) return true;
    const granted = await extensionApi.permissions.request({ origins: missing });
    if (!granted) throw new Error('Site access is required for this action.');
    return true;
  }

  async function ensureTracking() {
    const pageUrl = state.job?.url || state.job?.canonicalUrl;
    const urls = [pageUrl, ...(state.job?.embeddedAtsOrigins || [])];
    await requestOrigins(urls);
    return send('enableTracking', { urls });
  }

  const samePage = (left, right) =>
    String(left || '').replace(/\/$/, '') === right.replace(/\/$/, '');

  /** Goes to a Linear Jobs page: the tab already showing it, or a new one. */
  async function openApp(subpath = '') {
    const base = serviceBase(state.settings.appBase || elements.appBase.value.trim());
    const url = `${base}${subpath}`;
    const tabs = extensionApi.tabs.query ? await extensionApi.tabs.query({}).catch(() => []) : [];
    const open = tabs.find((tab) => samePage(tab.url, url));
    if (!open) {
      await extensionApi.tabs.create({ url });
      return;
    }
    await extensionApi.tabs.update(open.id, { active: true });
    await Promise.resolve(extensionApi.windows?.update?.(open.windowId, { focused: true })).catch(
      () => {},
    );
  }

  function render(result = {}) {
    const c = getControllers();
    const previousKey = currentJobKey();
    state.scanError = result.scanError || '';
    if (Object.prototype.hasOwnProperty.call(result, 'settings') && result.settings)
      state.settings = result.settings;
    if (Object.prototype.hasOwnProperty.call(result, 'job')) state.job = result.job;
    const changedJob = previousKey !== currentJobKey();
    if (Object.prototype.hasOwnProperty.call(result, 'handoff')) {
      state.handoff = state.job ? result.handoff || null : null;
    } else if (changedJob || !state.job) {
      state.handoff = null;
    }
    if (typeof result.tracking === 'boolean') state.tracking = result.tracking;
    if (result.capabilities && typeof result.capabilities.disableTracking === 'boolean') {
      state.canDisableTracking = result.capabilities.disableTracking;
    } else if (typeof result.canDisableTracking === 'boolean') {
      state.canDisableTracking = result.canDisableTracking;
    }
    const hasStatus = Object.prototype.hasOwnProperty.call(result, 'status');
    const status = hasStatus
      ? typeof result.status === 'string'
        ? {
            status: result.status,
            queued: Boolean(result.queued),
            matchScore: result.matchScore,
            matchVerdict: result.matchVerdict,
          }
        : result.status || { status: 'untracked' }
      : changedJob
        ? { status: 'untracked' }
        : { status: state.currentStatus, queued: state.queued };
    if (hasStatus) state.checkingStatus = status.checking === true;
    if (changedJob) {
      state.application = null;
      state.resumeChoice = '';
      if (previousKey) {
        if (elements.applyResumeSelect) elements.applyResumeSelect.value = state.activeResumeId;
        if (state.activeTab === 'apply' && state.job) c.loadResumes().catch(() => {});
      }
      resetJobTransientState();
      elements.duplicateAlert.hidden = true;
      elements.atsScoreBadge.textContent = 'Not scored';
      elements.atsScoreBadge.title = '';
      elements.atsScoreBadge.className = 'pill';
      elements.atsScoreSummary.textContent = 'Compare this posting with your selected résumé.';
      elements.atsMatchedList.replaceChildren();
      elements.atsMissingList.replaceChildren();
      elements.atsSuggestionsList.replaceChildren();
      if (state.editorOpen && state.editorJobKey !== currentJobKey()) c.setEditorOpen(false);
      c.showJobTools(false);
      for (const section of document.querySelectorAll?.('#panel-job details[open]') || []) {
        section.open = false;
      }
    }
    c.renderStage(status, result.applicationId || result.application?.id, result.application);
    // Saves can return only a stage. Keep this role’s fit until a new score
    // (or an explicit null from a fresh lookup) replaces it.
    if (
      changedJob ||
      (hasStatus && typeof result.status !== 'string') ||
      status.matchScore !== undefined
    ) {
      state.atsScored = false;
      state.atsEstimate = false;
      state.matchEstimate = null;
      state.matchScoreTitle = '';
      state.matchResumeLabel = '';
      const score = status.matchScore == null ? NaN : Number(status.matchScore);
      state.matchScore = Number.isFinite(score) ? Math.round(score) : null;
      state.matchVerdict = typeof status.matchVerdict === 'string' ? status.matchVerdict : '';
    }
    if (Object.prototype.hasOwnProperty.call(result, 'outboxCount')) {
      c.updateQueue(result.outboxCount);
    }

    const job = state.job;
    elements.role.textContent = job
      ? cleanText(job.title, 160) || 'Job details not recognized'
      : 'No job on this page';
    elements.company.textContent = job ? cleanText(job.company, 160) || 'Company not detected' : '';
    elements.location.textContent = cleanText(job?.location, 160);
    elements.source.textContent = job?.source
      ? `${job.ats === 'generic' ? 'Web page' : cleanText(job.ats, 40)} · ${cleanText(job.source, 180)}`
      : '';
    c.renderInsights(job);
    c.syncControls();

    if (!elements.apiBase.value) elements.apiBase.value = state.settings.apiBase;
    if (!elements.appBase.value) elements.appBase.value = state.settings.appBase;
    elements.connectionToken.placeholder = state.settings.connected
      ? 'Connected — paste a new token to replace it'
      : 'Paste a token generated by Linear Jobs';
    c.syncCaptureMode();
    c.renderPostStrip(job);
    if (job) {
      if (!state.checkingStatus) c.checkDuplicate(job, status);
      c.loadCatalogMatch(job).catch(() => {});
      c.loadBestResumeRecommendation(job).catch(() => {});
      c.loadJobNotesTags(job);
      c.loadActiveReminder(job).catch(() => {});
    } else {
      elements.duplicateAlert.hidden = true;
      c.hideCatalog();
    }

    if (state.checkingStatus) setStatus('Checking your pipeline…', '', { quiet: true });
    else if (status.offline && state.settings.connected && !state.settings.needsReconnect)
      setStatus(status.error || 'Showing locally cached status.', 'warn');
    else if (!state.settings.connected)
      setStatus('Connect Linear Jobs to sync this role.', 'warn', { quiet: true });
    else setStatus('Ready.', 'ok');
  }

  // Offers Undo for a stage change when the role was already tracked; the
  // server keeps applications, so an untracked role cannot be un-saved.
  function undoStageAction(previous, next, activityAt = '') {
    const job = state.job;
    if (!job || !isTrackedStatus(previous) || previous === next) return null;
    const c = getControllers();
    return {
      label: 'Undo',
      run: () =>
        withBusy(`Restoring ${statusLabel(previous, false)}…`, async () => {
          const result = await send('setStatus', {
            job,
            status: previous,
            notes: elements.candidateNotes.value.trim(),
            tags: getCurrentTags(),
            undoOf: next,
            undoAt: activityAt,
          });
          if (state.job === job) {
            render({ ...result, job, settings: state.settings, status: result.status || previous });
          }
          c.renderToday().catch(() => {});
          return { message: `Back to ${statusLabel(previous, false)}.`, kind: 'ok' };
        }),
    };
  }

  function bindStatusAndFillEvents() {
    const c = getControllers();
    elements.statusSelect.addEventListener('change', () => {
      const newStatus = elements.statusSelect.value;
      if (!state.job || newStatus === state.currentStatus) return;
      if (newStatus === 'untracked') {
        // The server keeps applications; "Untracked" only labels a role never saved.
        elements.statusSelect.value = state.currentStatus || 'untracked';
        return;
      }
      const previous = state.currentStatus;
      withBusy(`Moving to ${statusLabel(newStatus, false)}…`, async () => {
        await requestOrigins([state.settings.apiBase]);
        const result = await send('setStatus', {
          job: state.job,
          status: newStatus,
          notes: elements.candidateNotes.value.trim(),
          tags: getCurrentTags(),
        });
        render({
          ...result,
          job: state.job,
          settings: state.settings,
          status: result.status || newStatus,
        });
        await c.recordRecentJob(state.job);
        c.renderToday().catch(() => {});
        if (newStatus === 'offer') c.celebrate();
        if (result.conflict) {
          return {
            message: 'Linear Jobs has newer changes to this role. Review them under Notes.',
            kind: 'warn',
          };
        }
        return {
          message: `${
            newStatus === 'offer'
              ? 'Offer recorded. Congratulations!'
              : `Status updated to ${statusLabel(newStatus, false)}.`
          }${result.queued ? ' Saved locally · will sync.' : ''}`,
          kind: result.queued ? 'warn' : 'ok',
          action: undoStageAction(previous, newStatus, result.activityAt),
        };
      });
    });

    elements.fill.addEventListener('click', () =>
      withBusy('Loading your applicant vault…', async () => {
        await requestOrigins([state.settings.apiBase, ...(state.job?.embeddedAtsOrigins || [])]);
        const result = await send('fill');
        return {
          message:
            result.count > 0
              ? `Filled ${result.count} field${result.count === 1 ? '' : 's'}. Review everything before submitting.`
              : 'No safe matching fields were found.',
          kind: result.count > 0 ? 'ok' : '',
        };
      }),
    );
  }

  return {
    sanitizedJobSummary,
    setStatus,
    getToastActionCurrent: () => toastActionCurrent,
    captureConflictNote,
    originPattern,
    serviceBase,
    requestOrigins,
    ensureTracking,
    openApp,
    render,
    undoStageAction,
    bindStatusAndFillEvents,
  };
};
