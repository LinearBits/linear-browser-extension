// "Finish this form": what autofill left for the person, with jump-to-field,
// server-drafted answers for required questions (never EEO or consent), the
// résumé / cover letter attach button, and saving approved answers to the
// library once the page confirms the application.
globalThis.LinearJobPopupFinish = function createPopupFinish(ctx) {
  const { extensionApi, elements, state, send, withBusy, requestOrigins } = ctx;
  const $ = (id) => document.getElementById(id);
  const ui = {
    panel: $('finishFormPanel'),
    count: $('finishFormCount'),
    meta: $('finishFormMeta'),
    list: $('finishFormList'),
    suggest: $('finishSuggestBtn'),
    attach: $('finishAttachBtn'),
    refresh: $('finishRefreshBtn'),
    fillAnswers: $('finishFillAnswersBtn'),
    save: $('finishSaveAnswersBtn'),
    previewAttach: $('attachDocsBtn'),
    smartFill: $('smartFillAttachBtn'),
    quickApplyBar: $('quickApplyFollowUpBar'),
    applied3d: $('markAppliedFollow3dBtn'),
    applied7d: $('markAppliedFollow7dBtn'),
    historyPanel: $('followUpHistoryPanel'),
    historyCounts: $('followUpHistoryCounts'),
    upcomingList: $('upcomingFollowUpsList'),
    historyList: $('followUpHistoryList'),
    refreshHistory: $('refreshHistoryBtn'),
    openWebHistory: $('openWebFollowUpsBtn'),
  };
  const FILE_TARGETS = { resume: 'Your résumé goes here', cover: 'Your cover letter goes here' };
  const KIND_LABELS = { question: 'Question', file: 'File to attach', consent: 'Consent', eeo: 'EEO' };
  const SOURCE_LABELS = {
    library: 'From your library',
    vault: 'From your library',
    'vault-cache': 'From your library',
    profile: 'From your profile',
    resume: 'From your résumé',
    ai: 'AI draft',
    generated: 'AI draft',
    'template-fallback': 'Template',
    edited: 'Edited by you',
  };
  let report = null;
  let savable = 0;
  const suggestions = new Map();
  const idOf = (item) => `${item.documentId}|${item.key}`;
  const clip = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
  const jobName = (job) => [clip(job?.title, 120), clip(job?.company, 80)].filter(Boolean).join(' at ');

  // A cover letter belongs to the job it was written for: it is cleared when
  // another job is inspected and never attached to a different posting.
  const jobKey = (job) =>
    String(job?.canonicalUrl || job?.url || [job?.title, job?.company].filter(Boolean).join('|') || '');
  let coverLetterJob = '';
  let currentJob = state.job;
  Object.defineProperty(state, 'job', {
    configurable: true,
    enumerable: true,
    get: () => currentJob,
    set(next) {
      const prevKey = jobKey(currentJob);
      currentJob = next;
      if (ui.quickApplyBar) ui.quickApplyBar.hidden = !next;
      if (!next || (prevKey && jobKey(next) !== prevKey)) state.lastAttachedResume = null;
      globalThis.__applyStudio?.renderAppliedState?.();
      if (!next || !coverLetterJob || jobKey(next) === coverLetterJob) return;
      coverLetterJob = '';
      if (elements.coverLetterOutput) elements.coverLetterOutput.value = '';
      if (elements.coverLetterSourceBadge) elements.coverLetterSourceBadge.hidden = true;
    },
  });
  const coverLetterWritten = () => {
    coverLetterJob = elements.coverLetterOutput?.value?.trim() && state.job ? jobKey(state.job) : '';
  };
  const coverLetterForJob = () => {
    const text = elements.coverLetterOutput?.value?.trim() || '';
    return text && coverLetterJob && coverLetterJob === jobKey(state.job) ? text : '';
  };

  function pill(text, tone = '') {
    const node = document.createElement('span');
    node.className = `pill${tone ? ` ${tone}` : ''}`;
    node.textContent = text;
    return node;
  }

  function row(item) {
    const li = document.createElement('li');
    li.className = 'finish-item';
    li.dataset.id = idOf(item);
    const head = document.createElement('div');
    head.className = 'row-between';
    const title = document.createElement('strong');
    title.textContent = clip(item.label, 140) || 'Field';
    const badges = document.createElement('span');
    badges.append(pill(KIND_LABELS[item.kind] || 'Question'));
    if (item.required) badges.append(pill('Required', 'warn'));
    const button = (action, text) => {
      const node = document.createElement('button');
      node.type = 'button';
      node.className = 'btn btn-xs';
      node.dataset.action = action;
      node.textContent = text;
      return node;
    };
    head.append(title, badges, button('jump', 'Go to field'));
    li.append(head);
    if (item.kind === 'file') {
      if (item.role === 'other') {
        badges.append(pill('Other upload'));
        head.append(button('attach-here', 'Attach résumé here'));
      } else if (FILE_TARGETS[item.role] && item.documentId === report.activeDocumentId) {
        badges.append(pill(FILE_TARGETS[item.role], 'ok'));
      }
    }
    const suggestion = suggestions.get(idOf(item));
    if (item.kind !== 'question' || !suggestion) return li;
    const answer = document.createElement('textarea');
    answer.rows = 2;
    answer.dataset.role = 'answer';
    answer.value = suggestion.answer;
    answer.placeholder = 'No draft. Type an answer to fill it.';
    answer.setAttribute('aria-label', `Answer for ${title.textContent}`);
    const meta = document.createElement('div');
    meta.className = 'row-between';
    const use = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.dataset.role = 'use';
    box.checked = Boolean(suggestion.answer);
    use.append(box, ' Fill this answer');
    meta.append(use);
    if (suggestion.answer) meta.append(pill(SOURCE_LABELS[suggestion.source] || suggestion.source || 'Draft'));
    li.append(answer, meta);
    if (item.options?.length) {
      const hint = document.createElement('p');
      hint.className = 'hint-text';
      hint.textContent = `Options: ${item.options.slice(0, 8).join(' · ')}`;
      li.append(hint);
    }
    return li;
  }

  function render(next = report) {
    report = next && Array.isArray(next.remaining) ? next : null;
    if (!ui.panel) return;
    const items = report ? report.remaining : [];
    ui.panel.hidden = !report;
    if (!report) return;
    const required = items.filter((item) => item.required).length;
    ui.count.textContent = items.length ? `${items.length} left` : 'Done';
    ui.meta.textContent = items.length
      ? `${required} required field${required === 1 ? '' : 's'} still empty. EEO and consent questions stay yours.`
      : 'Every field autofill can see is filled. Review the page before you submit.';
    ui.list.replaceChildren(...items.map(row));
    const targets = items.filter(
      (item) => item.kind === 'file' && FILE_TARGETS[item.role] && item.documentId === report.activeDocumentId,
    );
    const where = targets.length ? `Attaches to ${targets.map((item) => `“${clip(item.label, 60)}”`).join(' and ')}` : '';
    for (const node of [ui.attach, ui.previewAttach]) {
      if (!node) continue;
      node.hidden = !targets.length;
      node.title = where;
    }
    ui.suggest.hidden = !items.some((item) => item.kind === 'question');
    ui.fillAnswers.hidden = !items.some((item) => suggestions.has(idOf(item)));
    ui.save.hidden = savable < 1;
    ui.save.textContent = `Save ${savable} answer${savable === 1 ? '' : 's'} to library`;
  }

  function itemFor(node) {
    const id = node.closest?.('[data-id]')?.dataset.id;
    return report?.remaining.find((item) => idOf(item) === id) || null;
  }

  async function checkSuccess() {
    if (!report?.answered?.some((item) => !item.saved)) {
      savable = 0;
      return render();
    }
    const res = await send('formAssist', { op: 'success' }).catch(() => null);
    savable = res?.success ? Number(res.savable || 0) : 0;
    render();
  }

  async function load() {
    const res = await send('formAssist', { op: 'report' }).catch(() => null);
    render(res?.report || null);
    await checkSuccess();
  }

  function jobContext() {
    const job = state.job || {};
    return {
      title: clip(job.title, 240),
      company: clip(job.company, 200),
      description: String(job.description || '').slice(0, 12000),
    };
  }

  function syncFollowUpDateUi(iso) {
    const at = iso ? new Date(iso) : null;
    const valid = at && !Number.isNaN(at.getTime());
    if (elements.leadFollowUpDate) {
      const pad = (n) => String(n).padStart(2, '0');
      elements.leadFollowUpDate.value = valid
        ? `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
        : '';
    }
    if (elements.activeReminder && elements.reminderDateText) {
      elements.activeReminder.hidden = !valid;
      elements.reminderDateText.textContent = valid
        ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(at)
        : '';
    }
  }

  const formatShort = (iso) => {
    const at = iso ? new Date(iso) : null;
    if (!at || Number.isNaN(at.getTime())) return '';
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(at);
  };

  function selectedResumeBody() {
    const raw = String(
      state.resumeChoice ||
        elements.resumeSelect?.value ||
        state.activeResumeId ||
        state.bootstrap?.activeResumeId ||
        '',
    ).trim();
    if (!raw) return {};
    const [resumeId, resumeVariantId] = raw.includes('::') ? raw.split('::', 2) : [raw, ''];
    return {
      ...(resumeId ? { resumeId } : {}),
      ...(resumeVariantId ? { resumeVariantId } : {}),
    };
  }

  const smartFillAndAttach = () =>
    withBusy('Running Smart Fill & Attach…', async () => {
      await requestOrigins([state.settings.apiBase, ...(state.job?.embeddedAtsOrigins || [])]);
      let fillErr = '';
      const fillRes = await send('fill').catch((err) => {
        fillErr = err?.message || 'Autofill failed.';
        return { count: 0 };
      });
      const filled = Number(fillRes?.count || 0);

      const { resumeId = '', resumeVariantId = '' } = selectedResumeBody();
      const combinedResume = resumeVariantId ? `${resumeId}::${resumeVariantId}` : resumeId;
      let attachErr = '';
      const attachRes = await send('formAssist', {
        op: 'attach',
        resumeId: combinedResume,
        coverLetter: coverLetterForJob(),
      }).catch((err) => {
        attachErr = err?.message || '';
        return { fields: [], report: null };
      });
      const attached = Array.isArray(attachRes?.fields) ? attachRes.fields : [];
      if (attached.some((f) => f.role === 'resume') && resumeId) {
        globalThis.__applyStudio?.markAttached?.({ resumeId, resumeVariantId });
      }

      let nextReport = attachRes?.report || (await send('formAssist', { op: 'report', refresh: true }).catch(() => null))?.report || report;
      let drafted = 0;
      if (nextReport?.remaining?.some((item) => item.kind === 'question') && state.job) {
        const sugRes = await send('formAssist', { op: 'suggest', job: jobContext() }).catch(() => null);
        for (const item of sugRes?.suggestions || []) {
          suggestions.set(idOf(item), item);
          if (item.answer) drafted += 1;
        }
      }
      if (nextReport) {
        if (ui.panel) ui.panel.open = true;
        render(nextReport);
      }
      const parts = [];
      if (filled > 0) parts.push(`Filled ${filled} field${filled === 1 ? '' : 's'}`);
      if (attached.length > 0) parts.push(`attached ${attached.map((f) => f.role || 'file').join(' + ')}`);
      if (drafted > 0) parts.push(`drafted ${drafted} answer${drafted === 1 ? '' : 's'}`);
      if (!parts.length) {
        const detail = [fillErr, attachErr].filter(Boolean).join(' · ');
        return { message: detail || 'No matching fields or upload slots found on this page.', kind: 'warn' };
      }
      const caveat = attachErr && !attached.length ? ` (couldn't attach: ${attachErr})` : '';
      return {
        message: `${parts.join(' · ')}${caveat}. Review and click Submit on the page.`,
        kind: caveat ? 'warn' : 'ok',
      };
    });

  const markAppliedWithFollowUp = (days, customIso = '') =>
    withBusy(days ? `Marking applied & scheduling +${days}d follow-up…` : 'Marking applied & scheduling follow-up…', async () => {
      if (!state.job) throw new Error('Inspect a role page first.');
      await requestOrigins([state.settings.apiBase]);
      const targetAt = customIso ? new Date(customIso) : new Date(Date.now() + (days || 3) * 86_400_000);
      if (!customIso) targetAt.setHours(9, 0, 0, 0);
      const nextFollowUpAt = targetAt.toISOString();
      const nextAction =
        elements.leadNextActionInput?.value?.trim() ||
        (days ? `Follow up ${days} days after applying` : `Follow up on ${formatShort(nextFollowUpAt)}`);
      const notes = elements.candidateNotes?.value?.trim() || '';
      const chosen = selectedResumeBody();
      const attached = state.lastAttachedResume;
      const resumeSelection = attached?.resumeId
        ? { resumeId: attached.resumeId, ...(attached.resumeVariantId ? { resumeVariantId: attached.resumeVariantId } : {}) }
        : chosen;
      const result = await send('markApplied', {
        job: state.job,
        verifyActiveTab: true,
        ...resumeSelection,
        ...(elements.leadPrioritySelect?.value ? { priority: elements.leadPrioritySelect.value } : {}),
        ...(elements.leadSourceSelect?.value ? { leadSource: elements.leadSourceSelect.value } : {}),
        ...(elements.leadEmpTypeSelect?.value ? { employmentType: elements.leadEmpTypeSelect.value } : {}),
        ...(elements.leadContractTypeSelect?.value ? { contractType: elements.leadContractTypeSelect.value } : {}),
        ...(notes ? { notes } : {}),
        nextFollowUpAt,
        nextAction,
      });
      await send('setFollowUpReminder', {
        job: state.job,
        targetDate: nextFollowUpAt,
        applicationId: result?.application?.id || result?.applicationId || '',
      }).catch(() => {});
      syncFollowUpDateUi(nextFollowUpAt);
      if (elements.leadNextActionInput && !elements.leadNextActionInput.value) {
        elements.leadNextActionInput.value = nextAction;
      }
      const mergedApp = {
        ...(state.application || {}),
        ...(result?.application || {}),
        id: result?.application?.id || result?.applicationId || state.application?.id || '',
        status: result?.status || 'applied',
        appliedAt: result?.application?.appliedAt || new Date().toISOString(),
        nextFollowUpAt,
        nextAction,
        ...resumeSelection,
      };
      ctx.render?.({
        ...result,
        status: result?.status || 'applied',
        application: mergedApp,
        job: state.job,
        settings: state.settings,
      });
      syncFollowUpDateUi(nextFollowUpAt);
      globalThis.__applyStudio?.renderAppliedState?.();
      await loadFollowUpHistory().catch(() => {});
      return {
        message: `Marked Applied · follow-up set for ${formatShort(nextFollowUpAt)}.`,
        kind: result?.queued ? 'warn' : 'ok',
      };
    });

  async function loadFollowUpHistory() {
    if (!ui.historyPanel || !ui.upcomingList || !ui.historyList) return;
    if (!state.settings?.connected) {
      ui.historyPanel.hidden = true;
      return;
    }
    const res = await send('getFollowUpHistory', { limit: 25 }).catch(() => null);
    const upcoming = Array.isArray(res?.upcoming) ? res.upcoming : [];
    const history = Array.isArray(res?.history) ? res.history : [];
    ui.historyPanel.hidden = upcoming.length === 0 && history.length === 0;
    if (ui.historyCounts) {
      ui.historyCounts.textContent = `${upcoming.length} upcoming · ${history.length} logged`;
    }
    ui.upcomingList.replaceChildren();
    for (const item of upcoming.slice(0, 6)) {
      const li = document.createElement('li');
      li.className = 'list-row';
      const label = document.createElement('span');
      label.textContent = `${clip(item.jobTitle || item.company, 38)} · ${formatShort(item.dueAt)}`;
      const act = document.createElement('button');
      act.type = 'button';
      act.className = 'btn btn-xs';
      act.textContent = 'Done';
      act.addEventListener('click', () =>
        withBusy('Completing follow-up…', async () => {
          await send('actFollowUp', {
            followUpAction: 'done',
            targetType: item.targetType || 'application',
            applicationId: item.applicationId || '',
            contactId: item.contactId || '',
          });
          await loadFollowUpHistory();
          return { message: 'Follow-up moved to Completed History.', kind: 'ok' };
        }),
      );
      li.append(label, act);
      ui.upcomingList.append(li);
    }
    ui.historyList.replaceChildren();
    for (const item of history.slice(0, 8)) {
      const li = document.createElement('li');
      li.className = 'list-row';
      const copy = document.createElement('span');
      const tag = clip(item.channel || item.kind || 'log', 14);
      copy.textContent = `[${tag}] ${clip(item.jobTitle || item.company || item.note, 42)} · ${formatShort(item.occurredAt)}`;
      const again = document.createElement('button');
      again.type = 'button';
      again.className = 'btn btn-xs';
      again.textContent = '+3d';
      again.title = 'Schedule follow-up in 3 days';
      again.addEventListener('click', () =>
        withBusy('Scheduling +3d follow-up…', async () => {
          await send('actFollowUp', {
            followUpAction: 'snooze',
            targetType: item.targetType || 'application',
            applicationId: item.applicationId || '',
            contactId: item.contactId || '',
            snoozeDays: 3,
          });
          await loadFollowUpHistory();
          return { message: 'Scheduled follow-up for +3 days.', kind: 'ok' };
        }),
      );
      li.append(copy, again);
      ui.historyList.append(li);
    }
  }

  // The résumé (and this job's cover letter) go to the upload slots of the
  // document the person is working in, or the résumé to an upload they picked.
  const attach = (target = null) =>
    withBusy('Attaching your résumé…', async () => {
      await requestOrigins([state.settings.apiBase, ...(state.job?.embeddedAtsOrigins || [])]);
      const written = elements.coverLetterOutput?.value?.trim();
      const coverLetter = target ? '' : coverLetterForJob();
      const sel = selectedResumeBody();
      const combinedResume = sel.resumeVariantId ? `${sel.resumeId}::${sel.resumeVariantId}` : sel.resumeId || '';
      const res = await send('formAssist', {
        op: 'attach',
        resumeId: combinedResume,
        coverLetter,
        ...(target ? { key: target.key, documentId: target.documentId, pageUrl: target.pageUrl } : {}),
      });
      render(res.report);
      const attachedResume = (res.fields || []).some((field) => field.role === 'resume');
      if (attachedResume && sel.resumeId) {
        globalThis.__applyStudio?.markAttached?.(sel);
      }
      const names = { resume: 'résumé', cover: 'cover letter' };
      const parts = (res.fields || []).map(
        (field) => `your ${names[field.role] || 'file'} to “${clip(field.label, 60) || 'the upload'}”`,
      );
      if (!parts.length) return { message: 'The page did not accept the file. Attach it yourself.', kind: 'warn' };
      const job = jobName(state.job);
      const stale = !target && written && !coverLetter;
      return {
        message: `Attached ${parts.join(' and ')}${job ? ` for ${job}` : ''}.${
          stale ? " The cover letter in this tab isn't for this job, so it was left out." : ''
        }`,
        kind: stale ? 'warn' : 'ok',
      };
    });

  function bind() {
    elements.coverLetterOutput?.addEventListener?.('input', coverLetterWritten);
    if (ui.quickApplyBar) ui.quickApplyBar.hidden = !state.job;
    ui.smartFill?.addEventListener('click', () => smartFillAndAttach());
    ui.applied3d?.addEventListener('click', () => markAppliedWithFollowUp(3));
    ui.applied7d?.addEventListener('click', () => markAppliedWithFollowUp(7));
    ui.refreshHistory?.addEventListener('click', () => loadFollowUpHistory().catch(() => {}));
    ui.openWebHistory?.addEventListener('click', () =>
      ctx.openApp?.('/pipeline/follow-ups')?.catch?.(() => {}),
    );
    elements.leadFollowUpDate?.addEventListener?.('change', () => {
      const raw = elements.leadFollowUpDate.value;
      syncFollowUpDateUi(raw ? `${raw}T09:00:00` : '');
    });
    document?.addEventListener?.('companion:todayRendered', () => {
      loadFollowUpHistory().catch(() => {});
    });
    ui.attach?.addEventListener('click', () => attach());
    ui.previewAttach?.addEventListener('click', () => attach());
    ui.refresh?.addEventListener('click', () =>
      withBusy('Checking the form…', async () => {
        const res = await send('formAssist', { op: 'report', refresh: true });
        render(res.report);
        return { message: 'Form checked.', kind: 'ok' };
      }),
    );
    ui.suggest?.addEventListener('click', () =>
      withBusy('Drafting answers…', async () => {
        const res = await send('formAssist', { op: 'suggest', job: jobContext() });
        for (const item of res.suggestions || []) suggestions.set(idOf(item), item);
        render();
        const drafted = (res.suggestions || []).filter((item) => item.answer).length;
        return drafted
          ? { message: `Drafted ${drafted} answer${drafted === 1 ? '' : 's'}. Review them before filling.`, kind: 'ok' }
          : { message: 'No drafts for these questions. Answer them on the page.', kind: 'warn' };
      }),
    );
    ui.fillAnswers?.addEventListener('click', () =>
      withBusy('Filling your answers…', async () => {
        const answers = [];
        for (const li of ui.list.querySelectorAll('[data-id]')) {
          const item = itemFor(li);
          const text = li.querySelector('[data-role="answer"]')?.value?.trim();
          if (!item || !text || !li.querySelector('[data-role="use"]')?.checked) continue;
          const suggestion = suggestions.get(idOf(item));
          answers.push({
            key: item.key,
            documentId: item.documentId,
            pageUrl: item.pageUrl,
            answer: text,
            source: text === suggestion?.answer ? suggestion.source : 'edited',
          });
        }
        if (!answers.length) return { message: 'Choose at least one answer to fill.', kind: 'warn' };
        const res = await send('formAssist', { op: 'answer', answers });
        for (const item of answers) suggestions.delete(`${item.documentId}|${item.key}`);
        render(res.report);
        return {
          message: `Filled ${res.count || 0} of ${answers.length} answer${answers.length === 1 ? '' : 's'}.`,
          kind: res.count === answers.length ? 'ok' : 'warn',
        };
      }),
    );
    ui.save?.addEventListener('click', () =>
      withBusy('Saving answers…', async () => {
        const res = await send('formAssist', { op: 'saveAnswers' });
        savable = 0;
        render(res.report || report);
        return { message: `Saved ${res.saved || 0} answers to your library.`, kind: 'ok' };
      }),
    );
    ui.list?.addEventListener('click', (event) => {
      const button = event.target.closest?.('[data-action]');
      const item = button ? itemFor(button) : null;
      if (!item) return;
      if (button.dataset.action === 'attach-here') {
        attach(item);
        return;
      }
      send('formAssist', {
        op: 'focus',
        key: item.key,
        documentId: item.documentId,
        pageUrl: item.pageUrl,
      }).catch((error) => ctx.setStatus?.(error?.message || String(error), 'err'));
    });
    extensionApi.runtime?.onMessage?.addListener?.((message) => {
      if (message?.action === 'companion:fillReport' || message?.action === 'companion:tabUpdated') load();
    });
    load();
  }

  return (globalThis.__applyFinish = { bind, render, load, attach, coverLetterWritten, markAppliedWithFollowUp });
};
