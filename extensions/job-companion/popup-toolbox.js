// The Tools tab, and the wiring that joins History, Insights and the tools to
// the rest of the popup. A tool is a tile that opens a sheet inside the tab; the
// tools themselves live in the popup-tools-*.js files.
globalThis.LinearJobPopupDesk = function createPopupDesk(ctx) {
  const { extensionApi, kit, elements, state, send, setStatus, activateTab, writeClipboard } = ctx;
  const dom = globalThis.LinearJobDom;
  const $ = (id) => document.getElementById(id);
  if (!dom || !$('toolHome') || !$('toolSheet')) return {};
  const { el, icon, put } = dom;

  let data = null;
  let open = null;
  let closers = [];
  let badgeTimer = 0;

  const fail = (error) => setStatus(error?.message || String(error), 'err');
  const jobKey = () => (state.job ? kit.journalKey(state.job) : '');

  const journal = globalThis.LinearJobPopupJournal?.({
    ...ctx,
    openTools: () => openTools(),
    loadInsights: () => (insights ? insights.load() : Promise.resolve()),
  });
  const insights = globalThis.LinearJobPopupInsightsView?.({
    ...ctx,
    exportHistory: (format) => journal?.exportHistory(format).catch(fail),
  });

  const tool = {
    ...ctx,
    el,
    icon,
    put,
    fail,
    jobKey,
    data: () => data,
    patch: (next) => {
      data = { ...data, ...next };
    },
    openPage: (url) => extensionApi.tabs.create({ url }).catch(fail),
    copy: (text, message = 'Copied.') =>
      writeClipboard(text)
        .then(() => setStatus(message, 'ok'))
        .catch(fail),
    setPrefs: (prefs) =>
      send('tools:setPrefs', { prefs }).then((result) => {
        data = { ...data, prefs: result.prefs };
        applyPrefs();
        return result.prefs;
      }),
    exportHistory: (format) => journal?.exportHistory(format).catch(fail),
  };
  const tools = [
    ...(globalThis.LinearJobPopupToolsJob?.(tool) || []),
    ...(globalThis.LinearJobPopupToolsDesk?.(tool) || []),
    ...(globalThis.LinearJobPopupToolsSession?.(tool) || []),
  ];

  function applyPrefs() {
    const discreet = data?.prefs?.discreet === true;
    if (discreet) document.documentElement.dataset.discreet = 'true';
    else delete document.documentElement.dataset.discreet;
  }

  /** A running sprint shows its minutes left on the tab, wherever the member is. */
  function renderBadge() {
    if (typeof clearTimeout === 'function') clearTimeout(badgeTimer);
    const progress = kit.sprintProgress(data?.sprint);
    const badge = $('toolsTabBadge');
    badge.hidden = !progress.running;
    if (!progress.running) return;
    badge.textContent = `${Math.max(1, Math.ceil(progress.leftMs / 60_000))}m`;
    badge.title = 'Focus sprint running';
    if (typeof setTimeout === 'function') badgeTimer = setTimeout(renderBadge, 20_000);
  }

  async function load() {
    data = {
      snippets: [],
      sessions: [],
      sprint: null,
      scratch: '',
      prefs: kit.normalizeToolPrefs(),
      ...(await send('tools:get')),
    };
    applyPrefs();
    renderBadge();
    return data;
  }

  // ------------------------------------------------------------- Tool home
  function tile(item) {
    const blocked = item.needsJob && !state.job;
    const meta = data ? item.meta?.(data) : '';
    return el(
      'button',
      {
        type: 'button',
        class: 'tool-tile',
        disabled: blocked,
        data: { tool: item.id },
        on: { click: () => openTool(item.id).catch(fail) },
      },
      el('span', { class: 'tool-icon', 'aria-hidden': 'true' }, icon(item.icon)),
      el('strong', { text: item.title }),
      el('span', { class: 'muted', text: meta || item.hint }),
    );
  }

  function renderHome() {
    const forJob = tools.filter((item) => item.needsJob);
    const always = tools.filter((item) => !item.needsJob);
    const discreet = data?.prefs?.discreet === true;
    const job = state.job;
    $('toolHome').replaceChildren(
      el(
        'div',
        { class: 'tool-group-head' },
        el('h2', { class: 'eyebrow', text: 'For this job' }),
        el('span', {
          class: 'muted private',
          text: job
            ? [job.title, job.company].filter(Boolean).join(' · ')
            : 'Open a job posting to use these',
        }),
      ),
      el('div', { class: 'tool-grid' }, ...forJob.map(tile)),
      el('div', { class: 'tool-group-head' }, el('h2', { class: 'eyebrow', text: 'Always' })),
      el('div', { class: 'tool-grid' }, ...always.map(tile)),
      el(
        'div',
        { class: 'tool-switch' },
        icon('eye-off'),
        el(
          'span',
          { class: 'tool-switch-copy' },
          el('strong', { id: 'discreetLabel', text: 'Discreet mode' }),
          el('span', {
            class: 'muted',
            text: 'Blurs job titles and companies until you point at them.',
          }),
        ),
        el('button', {
          type: 'button',
          class: 'switch',
          role: 'switch',
          'aria-checked': String(discreet),
          'aria-labelledby': 'discreetLabel',
          text: discreet ? 'On' : 'Off',
          on: { click: () => toggleDiscreet().catch(fail) },
        }),
      ),
      el('p', {
        class: 'note tool-foot',
        text: 'Everything in Tools is kept in this browser and sent nowhere.',
      }),
    );
  }

  async function toggleDiscreet() {
    const discreet = !(data?.prefs?.discreet === true);
    await tool.setPrefs({ discreet });
    setStatus(discreet ? 'Discreet mode is on.' : 'Discreet mode is off.', 'ok');
    if (!open) renderHome();
  }

  // ------------------------------------------------------------ Tool sheets
  function closeSheet() {
    for (const close of closers.splice(0)) {
      try {
        close();
      } catch {
        // A tool's own cleanup must not keep the sheet open.
      }
    }
    open = null;
  }

  function showHome({ focus = '' } = {}) {
    closeSheet();
    $('toolSheet').hidden = true;
    $('toolHome').hidden = false;
    renderHome();
    renderBadge();
    if (focus) $('toolHome').querySelector?.(`[data-tool="${focus}"]`)?.focus();
  }

  async function openTool(id) {
    const item = tools.find((candidate) => candidate.id === id);
    if (!item) return;
    if (item.needsJob && !state.job) {
      showHome();
      setStatus('Open a job posting first.', 'warn');
      return;
    }
    if (!data) await load();
    closeSheet();
    open = item;
    const body = $('toolSheetBody');
    body.replaceChildren();
    $('toolSheetTitle').textContent = item.name || item.title;
    $('toolSheetMeta').textContent = '';
    $('toolHome').hidden = true;
    $('toolSheet').hidden = false;
    $('toolBack').focus();
    await item.render(body, {
      setMeta: (text) => {
        if (open === item) $('toolSheetMeta').textContent = text;
      },
      onClose: (close) => closers.push(close),
      isOpen: () => open === item,
    });
  }

  function openTools(id = '') {
    activateTab('tools', { focusTab: !id });
    if (id) openTool(id).catch(fail);
  }

  // ---------------------------------------------------------------- Wiring
  function deskTab(next) {
    if (next === 'home') journal?.loadHomeStrip().catch(() => {});
    if (next === 'track') {
      if (journal?.currentView() === 'insights') insights?.load().catch(fail);
      else journal?.refresh().catch(fail);
    }
    if (next === 'tools') {
      load()
        .then(() => {
          if (!open) renderHome();
        })
        .catch(fail);
    } else if (open) {
      showHome();
    }
  }

  $('toolBack').addEventListener('click', () => showHome({ focus: open?.id || '' }));
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const key = String(event.key || '').toLowerCase();
    if (
      key === 'escape' &&
      state.activeTab === 'tools' &&
      open &&
      !document.querySelector?.('dialog[open]')
    ) {
      event.preventDefault();
      showHome({ focus: open.id });
      return;
    }
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      isTypingTarget(event.target) ||
      isTypingTarget(document.activeElement) ||
      document.querySelector?.('dialog[open]')
    ) {
      return;
    }
    if (key === 't') {
      event.preventDefault();
      activateTab('tools', { focusTab: true });
    } else if (key === 'b' && state.job) {
      event.preventDefault();
      journal?.toggleLater();
    }
  });

  renderHome();
  load()
    .then(() => {
      if (!open) renderHome();
    })
    .catch(() => {});
  journal?.loadHomeStrip().catch(() => {});

  const before = {
    renderHomeJob: ctx.controllers.renderHomeJob,
    homeCommands: ctx.controllers.homeCommands,
  };
  return {
    deskTab,
    openTools,
    renderHomeJob() {
      before.renderHomeJob?.();
      journal?.renderJob();
      if (state.activeTab === 'tools' && !open) renderHome();
    },
    homeCommands: () => [
      ...(before.homeCommands?.() || []),
      ...(journal?.commands() || []),
      ...tools
        .filter((item) => !item.needsJob || state.job)
        .map((item) => ({
          label: `Tool: ${item.name || item.title}`,
          kbd: 'Tools',
          run: () => openTools(item.id),
        })),
      {
        label: data?.prefs?.discreet ? 'Turn off discreet mode' : 'Turn on discreet mode',
        kbd: 'Blur',
        run: () => toggleDiscreet().catch(fail),
      },
    ],
  };
};
