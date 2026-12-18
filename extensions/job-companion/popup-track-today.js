// Weekly goal, Today card, follow-up reminders queue, daily sprint card,
// celebration confetti, and What's New banner for the Job Companion Track tab.
globalThis.LinearJobPopupTrackToday = function createPopupTrackToday(ctx) {
  const {
    extensionApi,
    kit,
    startOfDay,
    dayKey,
    weekStats,
    elements,
    state,
    SEEN_VERSION_KEY,
    GOAL_CELEBRATED_KEY,
    ACTIVITY_KEY,
    REMINDERS_KEY,
    WEEKLY_GOAL_KEY,
    send,
    withBusy,
    setStatus,
    openApp,
    writeClipboard,
    storageGet,
    storageSet,
    getWeeklyGoal,
    setWeeklyGoalValue,
    getToastActionCurrent,
  } = ctx;

  const CONFETTI_COLORS = ['#6d5efc', '#ec4899', '#f59e0b', '#10b981', '#0ea5e9', '#f97316'];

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
      const formatted = new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
      }).format(new Date(targetDate));
      elements.reminderDateText.textContent = formatted;
      renderToday().catch(() => {});
      if (res?.queued || res?.conflict || res?.rejected) {
        return {
          message: `Reminder set for ${formatted}. Saved locally · will sync.`,
          kind: 'warn',
        };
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
    const fallback = state.application?.nextFollowUpAt ? new Date(state.application.nextFollowUpAt) : null;
    const when = match ? new Date(match.targetDate) : fallback;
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
      if (elements.dailySprintTitle)
        elements.dailySprintTitle.textContent = cleanText(top.title, 100);
      if (elements.dailySprintDetail)
        elements.dailySprintDetail.textContent = cleanText(top.detail, 140);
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
    if (counts?.source !== 'server' || !Number.isFinite(Number(counts.appliedThisWeek)))
      return stats;
    return {
      ...stats,
      total: Number(counts.appliedThisWeek),
      ...(Number.isFinite(Number(counts.appliedToday))
        ? { appliedToday: Number(counts.appliedToday) }
        : {}),
      ...(counts.streak != null && Number.isFinite(Number(counts.streak))
        ? { streak: Number(counts.streak) }
        : {}),
      source: 'server',
    };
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

  async function renderToday(now = new Date()) {
    if (!elements.todayCard) return;
    const [storedActivity, reminders, followUpRes, counts] = await Promise.all([
      storageGet(ACTIVITY_KEY),
      readReminders(),
      state.settings?.connected
        ? send('getFollowUpQueue').catch(() => null)
        : Promise.resolve(null),
      state.settings?.connected ? send('getTodayCounts').catch(() => null) : Promise.resolve(null),
    ]);
    const serverGoal = Number(counts?.weeklyGoal);
    if (
      counts?.source === 'server' &&
      Number.isFinite(serverGoal) &&
      serverGoal >= 1 &&
      serverGoal <= 100
    ) {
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
      title.textContent =
        cleanText(item.jobTitle || item.title || item.contactName, 72) || 'Follow-up';
      const sub = document.createElement('span');
      sub.textContent = [cleanText(item.company, 50), cleanText(item.reason, 60)]
        .filter(Boolean)
        .join(' · ');
      open.append(title, sub);
      const dueDate = item.dueAt || item.targetDate;
      const dueInfo = dueDate ? kit.dueLabel(dueDate, now) : { label: 'Due', tone: 'warn' };
      const url = sanitizeJobUrl(item.linkedinUrl || item.applyUrl || item.canonicalUrl || '');
      if (url) open.addEventListener('click', () => extensionApi.tabs.create({ url }));
      else if (isServerItem) {
        open.addEventListener('click', () =>
          openApp(
            item.targetType === 'contact' ? '/pipeline/network' : '/pipeline?followups=1',
          ).catch(() => {}),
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
        done.addEventListener('click', () =>
          updateReminder(
            [done],
            'clearFollowUpReminder',
            { job: { fingerprint: item.fingerprint, canonicalUrl: item.canonicalUrl } },
            'Follow-up cleared.',
          ),
        );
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
            const liUrl =
              sanitizeJobUrl(item.linkedinUrl) ||
              kit.buildPeopleSearchLinks(item.company, item.jobTitle)[0]?.url;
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
              setStatus(
                res.polished
                  ? 'Polished draft copied.'
                  : 'Original draft copied. AI polish unavailable.',
                'ok',
              );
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
        snoozeBtn.addEventListener('click', () =>
          updateReminder(
            buttons,
            'actFollowUp',
            { ...target, followUpAction: 'snooze', snoozeDays: 3 },
            'Snoozed 3 days.',
          ),
        );
        doneBtn.addEventListener('click', () =>
          updateReminder(
            buttons,
            'actFollowUp',
            {
              ...target,
              followUpAction: 'done',
              fingerprint: item.fingerprint || '',
              canonicalUrl: item.canonicalUrl || '',
            },
            'Follow-up marked done.',
          ),
        );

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
    document?.dispatchEvent?.(new CustomEvent('companion:todayRendered'));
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

  function bindTodayEvents() {
    elements.refreshFollowUpsBtn?.addEventListener('click', () =>
      renderToday()
        .then(() => setStatus('Follow-ups synced.', 'ok'))
        .catch(() => {}),
    );
    elements.openBattlePlanBtn?.addEventListener('click', () => openApp('').catch(() => {}));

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

    elements.dismissWhatsNew?.addEventListener('click', () => {
      elements.whatsNewCard.hidden = true;
      const current = extensionApi?.runtime?.getManifest?.()?.version || kit.WHATS_NEW.version;
      storageSet({ [SEEN_VERSION_KEY]: current }).catch(() => {});
    });
  }

  return {
    loadActiveReminder,
    celebrate,
    loadWeeklyGoal,
    setWeeklyGoal,
    loadDailyPlan,
    renderToday,
    maybeShowWhatsNew,
    bindTodayEvents,
  };
};
