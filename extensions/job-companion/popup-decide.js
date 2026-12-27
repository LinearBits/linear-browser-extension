// Deciding on a job: the member's must-haves against the posting, the companies
// they skip, and up to four jobs side by side. Also the matching Settings rows.
globalThis.LinearJobPopupDecide = function createPopupDecide(ctx) {
  const {
    kit,
    elements,
    state,
    send,
    setStatus,
    openApp,
    openModal,
    closeModal,
    writeClipboard,
    fitScore,
    statusLabel,
    isTrackedStatus,
  } = ctx;
  const $ = (id) => document.getElementById(id);
  const PREFERENCES_PATH = '/apply/ai?view=setup#apply-preferences';
  const ANSWERS = { yes: ['Yes', 'good'], no: ['No', 'danger'] };
  let home = { skipped: [], compare: [], reminder: kit.normalizeReminder(null) };

  const element = (tag, className = '', text = '') => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    if (tag === 'button') node.type = 'button';
    return node;
  };
  const fail = (error) => setStatus(error?.message || String(error), 'err');

  const currentNeeds = () =>
    kit.checkNeeds(state.job, state.bootstrap?.preferences, state.bootstrap?.profileSummary);
  const needsSummary = () => kit.needsSummary(currentNeeds());
  const jobIsSkipped = () => Boolean(state.job) && kit.isSkipped(home.skipped, state.job.company);
  const jobUrl = () => kit.canonicalizeJobUrl(state.job?.canonicalUrl || state.job?.url || '');

  function renderNeeds() {
    const checks = currentNeeds();
    const summary = kit.needsSummary(checks);
    $('needsCard').hidden = !checks.length;
    $('needsSummary').textContent = summary.label;
    $('needsSummary').className =
      `pill${summary.tone === 'warn' ? ' warn' : summary.tone === 'ok' ? ' good' : ''}`;
    $('needsList').replaceChildren(
      ...checks.map((check) => {
        const row = element('li', 'need');
        const [label, tone] = ANSWERS[check.answer] || [check.stated ? 'Check' : 'Not stated', ''];
        const copy = element('div', 'need-copy');
        copy.append(
          element('strong', '', check.want),
          element('span', 'muted', `Posting: ${check.says}`),
        );
        row.append(copy, element('span', `pill ${tone}`.trim(), label));
        return row;
      }),
    );
    $('copyNeedsQuestions').hidden = !checks.some(({ question }) => question);
  }

  function renderJobTools() {
    const company = cleanText(state.job?.company, 120);
    const skipped = jobIsSkipped();
    $('skipCompany').hidden = !kit.companyKey(company);
    $('skipCompanyLabel').textContent = skipped ? 'Stop skipping' : 'Skip company';
    $('skipCompany').setAttribute('aria-pressed', String(skipped));
    $('skippedAlert').hidden = !skipped;
    $('skippedAlertText').textContent = skipped ? `You skip jobs at ${company}.` : '';
    const url = jobUrl();
    const added = Boolean(url) && home.compare.some((entry) => entry.url === url);
    $('compareJob').hidden = !url;
    $('compareJob').setAttribute('aria-pressed', String(added));
    $('compareJobLabel').textContent = added ? 'Comparing' : 'Compare';
  }

  function renderSkipList() {
    $('skipListEmpty').hidden = home.skipped.length > 0;
    redrawKeepingFocus(
      $('skipList'),
      home.skipped.map((name) => {
        const row = element('li', 'list-row');
        const button = element('button', 'btn btn-xs', 'Remove');
        button.dataset.focusKey = name;
        button.setAttribute('aria-label', `Stop skipping ${name}`);
        button.addEventListener('click', () => setSkipped(name, false));
        row.append(element('span', '', name), button);
        return row;
      }),
    );
  }

  function renderReminder() {
    const { on, time, weekdaysOnly } = home.reminder;
    $('siteReminder').setAttribute('aria-checked', String(on));
    $('siteReminder').textContent = on ? 'On' : 'Off';
    $('siteReminderOptions').hidden = !on;
    if (document.activeElement !== $('siteReminderTime')) $('siteReminderTime').value = time;
    $('siteReminderWeekdays').checked = weekdaysOnly;
    $('jobSitesSummary').textContent = on ? `Reminder ${time}` : '';
  }

  // Only what Linear Jobs says about this account; nothing is promised or guessed.
  function renderPlan() {
    const features = state.settings.connected ? kit.planFeatures(state.bootstrap?.features) : [];
    const included = features.filter((feature) => feature.state === 'granted').length;
    const locked = included < features.length;
    $('planPanel').hidden = !features.length;
    $('planSummary').textContent = !locked
      ? 'Pro'
      : included
        ? `${included} of ${features.length} included`
        : 'Free';
    $('planList').replaceChildren(
      ...features.map((feature) => {
        const row = element('li', 'need');
        const copy = element('div', 'need-copy');
        copy.append(element('strong', '', feature.name), element('span', 'muted', feature.about));
        const has = feature.state === 'granted';
        row.append(copy, element('span', has ? 'pill good' : 'pill', has ? 'Included' : 'Pro'));
        return row;
      }),
    );
    $('seePlans').hidden = !locked;
  }

  async function setSkipped(company, skip) {
    try {
      const result = await send('sites:setSkipped', { company, skip });
      update({ skipped: result.skipped });
      if (result.stillSkipped) {
        setStatus(
          `${company} is still excluded in Linear Jobs. Remove it there under Apply preferences.`,
          'warn',
          {
            action: { label: 'Open', run: () => openApp(PREFERENCES_PATH) },
          },
        );
        return;
      }
      setStatus(
        skip
          ? `Companion will not ask about ${company}.${result.synced ? ' Saved in your Linear Jobs preferences.' : ''}`
          : `${company} is no longer skipped.`,
        'ok',
        skip ? { action: { label: 'Undo', run: () => setSkipped(company, false) } } : {},
      );
    } catch (error) {
      fail(error);
    }
  }

  async function saveCompare(entries) {
    const { compare } = await send('sites:setCompare', { compare: entries });
    update({ compare });
  }

  async function toggleCompare() {
    const url = jobUrl();
    if (!url) return;
    if (home.compare.some((entry) => entry.url === url)) {
      await saveCompare(home.compare.filter((entry) => entry.url !== url));
      setStatus('Removed from your comparison.', 'ok');
      return;
    }
    if (home.compare.length >= kit.MAX_COMPARE) {
      setStatus(`You can compare ${kit.MAX_COMPARE} jobs. Remove one first.`, 'warn', {
        action: { label: 'Open', run: openCompare },
      });
      return;
    }
    const { met, total } = needsSummary();
    const fit = Number(fitScore()?.value);
    const entry = kit.compareEntry({
      ...state.job,
      needs: { met, total },
      match: Number.isFinite(fit) ? fit : null,
      stage: isTrackedStatus(state.currentStatus) ? statusLabel(state.currentStatus, false) : '',
    });
    if (!entry) throw new Error('This page does not give enough details to compare.');
    await saveCompare([...home.compare, entry]);
    const count = home.compare.length;
    setStatus(
      count > 1 ? `Comparing ${count} jobs.` : 'Added. Open another job and add it too.',
      'ok',
      {
        ...(count > 1 ? { action: { label: 'Compare', run: openCompare } } : {}),
      },
    );
  }

  function renderCompare() {
    const entries = home.compare;
    const head = element('tr');
    head.append(element('td'));
    for (const entry of entries) {
      const cell = element('th');
      cell.scope = 'col';
      const link = element('a', '', entry.title);
      link.href = entry.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const drop = element('button', 'icon-btn', '×');
      drop.setAttribute('aria-label', `Remove ${entry.title}`);
      drop.dataset.focusKey = entry.url;
      drop.addEventListener('click', () =>
        saveCompare(entries.filter(({ url }) => url !== entry.url))
          .then(() => home.compare.length || closeModal($('compareDialog')))
          .catch(fail),
      );
      cell.append(link, element('span', 'muted', entry.company), drop);
      head.append(cell);
    }
    const rows = kit.compareRows(entries).map((row) => {
      const line = element('tr');
      const label = element('th', '', row.label);
      label.scope = 'row';
      const shown = (value) => (row.id === 'deadline' ? dayName(value) : value);
      line.append(
        label,
        ...row.values.map((value) =>
          element('td', value ? '' : 'muted', shown(value) || 'Not stated'),
        ),
      );
      return line;
    });
    redrawKeepingFocus($('compareHead'), [head]);
    $('compareRows').replaceChildren(...rows);
  }

  /** 2027-01-04 as the member's own Jan 4, 2027; anything else as the posting wrote it. */
  function dayName(value) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(value || '')) return value;
    const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function openCompare() {
    if (!home.compare.length) {
      setStatus('Open a job and choose Compare in its tools first.', 'warn');
      return;
    }
    renderCompare();
    openModal($('compareDialog'));
  }

  function saveReminder() {
    if (!$('siteReminderTime').value) {
      $('siteReminderTime').value = home.reminder.time;
      return;
    }
    send('sites:setReminder', {
      reminder: {
        on: $('siteReminder').getAttribute('aria-checked') === 'true',
        time: $('siteReminderTime').value,
        weekdaysOnly: $('siteReminderWeekdays').checked,
      },
    })
      .then(({ reminder }) => update({ reminder }))
      .catch((error) => {
        // Back to what is really set.
        renderReminder();
        fail(error);
      });
  }

  function render() {
    renderNeeds();
    renderJobTools();
  }

  function update(next) {
    home = { ...home, ...next };
    renderJobTools();
    renderSkipList();
    renderReminder();
    const { compare } = home;
    $('homeCompare').hidden = !compare.length;
    $('homeCompareText').textContent =
      compare.length === 1 ? '1 job to compare' : `Compare ${compare.length} jobs`;
    if ($('compareDialog').open) renderCompare();
    ctx.onChange?.();
  }

  $('skipCompany').addEventListener('click', () =>
    setSkipped(cleanText(state.job?.company, 120), !jobIsSkipped()),
  );
  $('unskipCompany').addEventListener('click', () =>
    setSkipped(cleanText(state.job?.company, 120), false),
  );
  $('compareJob').addEventListener('click', () => toggleCompare().catch(fail));
  $('homeCompare').addEventListener('click', openCompare);
  $('closeCompare').addEventListener('click', () => closeModal($('compareDialog')));
  $('clearCompare').addEventListener('click', () => {
    saveCompare([]).catch(fail);
    closeModal($('compareDialog'));
  });
  $('copyNeedsQuestions').addEventListener('click', () => {
    writeClipboard(kit.questionsText(state.job, currentNeeds()))
      .then(() => setStatus('Questions copied.', 'ok'))
      .catch(fail);
  });
  $('editNeeds').addEventListener('click', () => openApp(PREFERENCES_PATH).catch(fail));
  $('siteReminder').addEventListener('click', () => {
    $('siteReminder').setAttribute('aria-checked', String(!home.reminder.on));
    saveReminder();
  });
  for (const id of ['siteReminderTime', 'siteReminderWeekdays'])
    $(id).addEventListener('change', saveReminder);
  $('seePlans').addEventListener('click', () => ctx.openPlans().catch(fail));
  elements.toggleJobTools?.addEventListener('click', renderJobTools);

  const commands = () => [
    ...(home.compare.length ? [{ label: 'Compare jobs', kbd: 'Compare', run: openCompare }] : []),
    ...(state.job
      ? [
          {
            label: 'Add this job to the comparison',
            kbd: 'Compare',
            run: () => toggleCompare().catch(fail),
          },
          ...(jobIsSkipped() || !kit.companyKey(state.job.company)
            ? []
            : [
                {
                  label: `Skip jobs at ${cleanText(state.job.company, 60)}`,
                  kbd: 'Skip',
                  run: () => setSkipped(cleanText(state.job.company, 120), true),
                },
              ]),
        ]
      : []),
  ];

  return { render, update, renderPlan, needsSummary, jobIsSkipped, commands };
};
