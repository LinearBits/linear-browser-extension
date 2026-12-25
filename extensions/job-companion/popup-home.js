// The Home tab, where Companion opens: the job on this page in one line, the job
// sites, and the job pages already open in this browser.
globalThis.LinearJobPopupHome = function createPopupHome(ctx) {
  const {
    extensionApi,
    elements,
    state,
    send,
    setStatus,
    activateTab,
    requestOrigins,
    openModal,
    closeModal,
    fitScore,
    statusLabel,
    isTrackedStatus,
    serviceBase,
  } = ctx;
  const $ = (id) => document.getElementById(id);
  if (!$('panel-home')) return null;
  // The skip list is also kept in the cached account summary.
  const KEYS = /^linearJob(?:(?:Site|Sites|Skipped|Compare)[A-Za-z]*V1|BootstrapCache)$/;
  let openJobs = [];
  let loading = null;
  let changedWhileLoading = false;

  const fail = (error) => setStatus(error?.message || String(error), 'err');

  async function openPlans() {
    const base = serviceBase(state.settings.appBase).replace(/\/jobs\/?$/, '');
    await extensionApi.tabs.create({ url: `${base}/pricing` });
  }

  const decide = globalThis.LinearJobPopupDecide({
    ...ctx,
    openPlans,
    onChange: () => renderHomeJob(),
  });
  const sites = globalThis.LinearJobPopupSites(ctx);
  const tools = globalThis.LinearJobPopupTools?.({ ...ctx, onChange: () => renderHomeJob() }) || null;

  async function loadHome() {
    if (loading) {
      changedWhileLoading = true;
      return loading;
    }
    loading = readHome().finally(() => {
      loading = null;
    });
    return loading;
  }

  async function readHome() {
    let home;
    do {
      changedWhileLoading = false;
      home = await send('sites:getHome');
    } while (changedWhileLoading);
    if (!home?.sites) return;
    sites.render(home);
    decide.update({ skipped: home.skipped, compare: home.compare, reminder: home.reminder });
    renderOpenJobs(home.openJobCount);
  }

  function renderOpenJobs(count) {
    $('homeOpenJobs').hidden = !(count > 1);
    $('homeOpenJobsText').textContent = `${count} job pages open`;
  }

  /** The job on this page. Its button is the Role tab's own next step, never a second path. */
  function renderHomeJob() {
    const box = $('homeJob');
    const scanning = elements['panel-job'].dataset.view === 'scanning';
    const { job } = state;
    const action = $('homeJobAction');
    const facts = [];
    box.dataset.view = scanning ? 'scanning' : job ? 'job' : 'empty';
    $('homeJobOpen').disabled = scanning || !job;
    if (scanning) {
      $('homeJobTitle').textContent = 'Checking this page…';
      $('homeJobMeta').textContent = '';
    } else if (job) {
      $('homeJobTitle').textContent = cleanText(job.title, 160) || 'Job details not recognized';
      $('homeJobMeta').textContent = [cleanText(job.company, 80), cleanText(job.location, 80)]
        .filter(Boolean)
        .join(' · ');
      const fit = Number(fitScore()?.value);
      if (Number.isFinite(fit)) facts.push([`${Math.round(fit)}% match`, '']);
      if (isTrackedStatus(state.currentStatus) && !state.checkingStatus) {
        facts.push([
          statusLabel(state.currentStatus, state.queued),
          state.queued ? 'queued' : state.currentStatus,
        ]);
      }
      if (decide.jobIsSkipped()) facts.push(['You skip this company', 'warn']);
      const needs = decide.needsSummary();
      if (needs.total)
        facts.push([
          needs.label,
          needs.tone === 'warn' ? 'warn' : needs.tone === 'ok' ? 'good' : '',
        ]);
      facts.push(...(tools?.jobFacts() || []));
    } else {
      const unreadable = Boolean(state.scanError);
      $('homeJobTitle').textContent = unreadable ? 'Can’t read this page' : 'No job on this page';
      $('homeJobMeta').textContent = unreadable
        ? state.scanError
        : state.settings.connected
          ? 'Open a job to save it and see your match.'
          : 'Connect Linear Jobs to save jobs and see your match.';
    }
    $('homeJobFacts').replaceChildren(
      ...facts.map(([text, tone]) => {
        const pill = document.createElement('span');
        pill.className = `pill ${tone}`.trim();
        pill.textContent = text;
        return pill;
      }),
    );
    const source = nextStep();
    action.hidden = scanning || !source;
    if (!source) return;
    const label = { save: 'Save', applied: 'Mark applied', settings: 'Connect', openApp: 'Open' }[
      state.nextAction
    ];
    action.textContent = state.checkingStatus && job ? 'Checking…' : label || source.textContent;
    action.disabled = source.disabled;
    action.classList.toggle(
      'btn-primary',
      ['save', 'applied', 'settings'].includes(state.nextAction),
    );
  }

  const nextStep = () =>
    ({ save: elements.save, applied: elements.applied })[state.nextAction] ||
    (state.nextAction ? elements.nextAction : null);

  async function reviewOpenJobs() {
    const dialog = $('openJobsDialog');
    $('openJobsList').replaceChildren();
    $('openJobsNote').textContent = 'Checking your pipeline…';
    $('saveOpenJobs').disabled = true;
    openModal(dialog);
    ({ jobs: openJobs } = await send('sites:getOpenJobs'));
    $('openJobsNote').textContent = openJobs.length
      ? 'Choose the jobs to save. Chrome may ask you to allow their sites.'
      : 'No job pages are open in this browser.';
    $('openJobsList').replaceChildren(
      ...openJobs.map((job) => {
        const saved = job.status !== 'untracked';
        const row = document.createElement('label');
        row.className = 'preview-row';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.value = String(job.id);
        box.checked = !saved;
        box.disabled = saved;
        const copy = document.createElement('span');
        copy.className = 'need-copy';
        const title = document.createElement('strong');
        title.textContent = job.title || job.host;
        const from = document.createElement('span');
        from.className = 'muted';
        from.textContent = saved ? `${job.host} · ${statusLabel(job.status, false)}` : job.host;
        copy.append(title, from);
        row.append(box, copy);
        return row;
      }),
    );
    syncChosen();
  }

  const chosenIds = () =>
    [...$('openJobsList').querySelectorAll('input:checked')].map((box) => Number(box.value));

  function syncChosen() {
    const count = chosenIds().length;
    $('saveOpenJobs').disabled = !count;
    $('saveOpenJobs').textContent = count
      ? `Save ${count} job${count === 1 ? '' : 's'}`
      : 'Save jobs';
  }

  async function saveOpenJobs() {
    const tabIds = chosenIds();
    if (!state.settings.connected) {
      setStatus('Connect Linear Jobs first to save jobs.', 'warn');
      return;
    }
    $('saveOpenJobs').disabled = true;
    $('openJobsNote').textContent = 'Saving…';
    try {
      // A site the member does not allow is reported as unread; the others still save.
      await requestOrigins(
        openJobs.filter(({ id }) => tabIds.includes(id)).map(({ url }) => url),
      ).catch(() => {});
      const result = await send('sites:saveOpenJobs', { tabIds });
      const parts = [`${result.savedCount} saved.`];
      if (result.unread?.length) {
        parts.push(
          `Could not read ${result.unread.length}: ${result.unread.slice(0, 2).join(', ')}.`,
        );
      }
      if (result.error) parts.push(result.error);
      closeModal($('openJobsDialog'));
      setStatus(parts.join(' '), result.unread?.length || result.error ? 'warn' : 'ok');
    } catch (error) {
      $('openJobsNote').textContent = error?.message || 'Those jobs could not be saved.';
    } finally {
      syncChosen();
    }
  }

  $('homeJobOpen').addEventListener('click', () => activateTab('job', { focusTab: true }));
  $('homeJobAction').addEventListener('click', () => {
    const source = nextStep();
    if (source) clickIfEnabled(source);
  });
  $('homeOpenJobs').addEventListener('click', () =>
    reviewOpenJobs().catch((error) => {
      closeModal($('openJobsDialog'));
      fail(error);
    }),
  );
  $('openJobsList').addEventListener('change', syncChosen);
  $('closeOpenJobs').addEventListener('click', () => closeModal($('openJobsDialog')));
  $('saveOpenJobs').addEventListener('click', saveOpenJobs);
  extensionApi.storage?.onChanged?.addListener?.((changes, area) => {
    if (area === 'local' && Object.keys(changes || {}).some((key) => KEYS.test(key)))
      loadHome().catch(() => {});
  });

  return {
    loadHome,
    renderHomeJob() {
      decide.render();
      renderHomeJob();
      tools?.syncJob();
    },
    renderHomeProfile() {
      sites.render();
      decide.render();
      decide.renderPlan();
      renderHomeJob();
      tools?.syncJob();
    },
    loadTools: async () => tools?.loadTools(),
    setHomeSearch: (search) => sites.setSearch(search, { now: true }),
    homeCommands: () => [...sites.commands(), ...decide.commands(), ...(tools?.commands() || [])],
  };
};
