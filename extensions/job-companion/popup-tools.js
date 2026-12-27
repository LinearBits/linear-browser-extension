// The Tools tab: one tile for each tool, one sheet they all open in, and the
// few numbers Home shows. The sheets themselves live in popup-tools-lists.js,
// popup-tools-work.js, popup-templates.js and popup-starters.js; the Role tab's
// own sections in popup-brief.js.
globalThis.LinearJobPopupTools = function createPopupTools(ctx) {
  const { extensionApi, kit, state, send, setStatus, openModal, closeModal, onChange = () => {} } = ctx;
  const ui = globalThis.LinearJobPopupUi;
  const $ = (id) => document.getElementById(id);
  if (!$('panel-tools') || !ui || typeof kit?.postingBrief !== 'function') return null;
  const { h, icon } = ui;
  const KEYS =
    /^linearJob(?:History|Scratch|Nudges|Later|Copies|Checklists|Stories|Snippets|Templates|ToolPrefs|Sprint|Activity)V1$/;
  let tools = null;
  let jobKey = null;
  let reading = null;
  let again = false;
  let sheet = null;
  let ticking = 0;

  const fail = (error) => setStatus(error?.message || String(error), 'err');

  /** Runs one action; a failure becomes the toast, never a broken sheet. */
  async function run(task, done) {
    try {
      const result = await task();
      if (done) setStatus(typeof done === 'function' ? done(result) : done, 'ok');
      return result;
    } catch (error) {
      fail(error);
      return null;
    }
  }

  const keyOf = (job) => (job ? `${kit.jobUrl(job)}|${job.title || ''}|${job.company || ''}` : '');

  async function refresh() {
    if (reading) {
      again = true;
      return reading;
    }
    reading = (async () => {
      do {
        again = false;
        const next = await send('tools:getState', {
          job: state.job || null,
          status: state.checkingStatus ? undefined : state.currentStatus,
          missing: state.missingSkills,
        });
        tools = next?.prefs ? next : null;
      } while (again);
      render();
    })().finally(() => {
      reading = null;
    });
    return reading;
  }

  const api = {
    ...ctx,
    ui,
    tools: () => tools,
    job: () => state.job || null,
    patch: (part) => {
      tools = { ...tools, ...part };
      render();
    },
    refresh,
    run,
    fail,
    openSheet,
    closeSheet: () => closeModal($('toolSheet')),
    redraw,
  };
  const lists = globalThis.LinearJobPopupToolLists(api);
  const work = globalThis.LinearJobPopupToolWork(api);
  const templates = globalThis.LinearJobPopupTemplates(api);
  const starters = globalThis.LinearJobPopupStarters(api);
  const role = globalThis.LinearJobPopupBrief(api);

  const count = (number) => (number ? String(number) : '');
  const TILES = [
    {
      id: 'history',
      icon: 'history',
      tone: 'blue',
      title: 'History',
      about: 'Every job you opened, easy to find again',
      stat: (t) => count(t.counts.history),
      draw: lists.history,
    },
    {
      id: 'later',
      icon: 'bookmark',
      tone: 'amber',
      title: 'For later',
      about: 'Jobs to come back to, and tabs you can close',
      stat: (t) => count(t.later.length),
      draw: lists.later,
    },
    {
      id: 'stats',
      icon: 'chart',
      tone: 'green',
      title: 'Your numbers',
      about: 'Applications, replies and your best day',
      stat: (t) => (t.week ? `${t.week} this week` : ''),
      draw: work.stats,
    },
    {
      id: 'quiet',
      icon: 'quiet',
      tone: 'rose',
      title: 'Quiet applications',
      about: 'Applied a while ago and heard nothing',
      draw: lists.quiet,
    },
    {
      id: 'sprint',
      icon: 'timer',
      tone: 'violet',
      title: 'Focus sprint',
      about: 'A timer and a target to apply against',
      stat: (t) => (t.sprint.running ? clock() : ''),
      on: (t) => t.sprint.running,
      clock: true,
      draw: work.sprint,
    },
    {
      id: 'snippets',
      icon: 'text',
      tone: 'teal',
      title: 'Templates',
      about: 'Messages and answers, filled in from the job',
      stat: (t) => count(kit.templateLibrary().length + t.snippets.length),
      draw: templates.gallery,
    },
    {
      id: 'pay',
      icon: 'coin',
      tone: 'green',
      title: 'Pay converter',
      about: 'By the hour, month and year, side by side',
      draw: work.pay,
    },
    {
      id: 'zones',
      icon: 'globe',
      tone: 'teal',
      title: 'Time zones',
      about: 'Find working hours you share',
      draw: work.zones,
    },
    {
      id: 'scratch',
      icon: 'note',
      tone: 'amber',
      title: 'Scratchpad',
      about: 'Keep notes in this browser',
      draw: work.scratch,
    },
    {
      id: 'reminders',
      icon: 'calendar',
      tone: 'blue',
      title: 'Reminders',
      about: 'Return to a job when you are ready',
      stat: (t) => count(t.nudges?.length),
      draw: lists.reminders,
    },
    {
      id: 'insights',
      icon: 'chart',
      tone: 'green',
      title: 'History insights',
      about: 'Where you looked, pay and skills',
      draw: work.insights,
    },
    {
      id: 'stories',
      icon: 'star',
      tone: 'amber',
      title: 'Interview stories',
      about: 'Your best examples, ready to tell',
      stat: (t) => count(t.stories.length),
      draw: starters.stories,
    },
    {
      id: 'checklist',
      icon: 'steps',
      tone: 'green',
      title: 'Checklists',
      about: 'The steps you follow for each job',
      stat: (t) => t.checklist?.label?.replace(' done', '') || '',
      draw: starters.checklist,
    },
    {
      id: 'board',
      icon: 'eye-off',
      tone: 'blue',
      title: 'Tidy job boards',
      about: 'Dim or hide jobs you have already dealt with',
      stat: (t) => (t.prefs.board.on ? 'On' : 'Off'),
      on: (t) => t.prefs.board.on,
      draw: work.board,
    },
    {
      id: 'backup',
      icon: 'download',
      tone: 'gray',
      title: 'Backup',
      about: 'Save everything to a file, or bring it back',
      draw: lists.backup,
    },
  ];
  const byId = Object.fromEntries(TILES.map((tile) => [tile.id, tile]));

  function clock() {
    const seconds = Math.max(0, Math.ceil(((tools?.sprint?.endsAt || 0) - Date.now()) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  /** Changes the buttons that are there, so the keyboard keeps its place, also after a sheet closes. */
  function redrawInPlace(box, nodes) {
    if (box.children.length !== nodes.length) {
      box.replaceChildren(...nodes);
      return;
    }
    nodes.forEach((node, index) => {
      const shown = box.children[index];
      if (shown.outerHTML === node.outerHTML) return;
      for (const { name, value } of [...node.attributes]) shown.setAttribute(name, value);
      shown.replaceChildren(...node.childNodes);
    });
  }

  function renderTiles() {
    redrawInPlace(
      $('toolGrid'),
      TILES.map((tile) => {
        const [lead, ...more] = String((tools && tile.stat?.(tools)) || '').split(' ');
        return h(
          'button',
          {
            type: 'button',
            class: 'tool-tile',
            dataset: { tone: tile.tone, tool: tile.id },
            onclick: () => openSheet(tile.id),
          },
          h('span', { class: 'tile-icon' }, icon(tile.icon)),
          h(
            'span',
            {
              class: 'tile-stat',
              dataset: { on: String(Boolean(tools && tile.on?.(tools))), ...(tile.clock ? { clock: '' } : {}) },
            },
            lead || null,
            more.length ? h('span', { class: 'stat-more', text: ` ${more.join(' ')}` }) : null,
          ),
          h('span', { class: 'tile-copy' }, h('strong', { text: tile.title }), h('span', { text: tile.about })),
        );
      }),
    );
  }

  /** Home's four numbers. Each one opens the tool behind it. */
  function renderToday() {
    const box = $('homeToday');
    box.hidden = !tools;
    if (!tools) return;
    const running = tools.sprint.running;
    const tiles = [
      [String(tools.week || 0), 'Applied', 'Applied this week', 'stats'],
      [String(tools.later.length), 'For later', 'Jobs kept for later', 'later'],
      [String(tools.counts.history), 'Opened', 'Jobs you opened', 'history'],
      [running ? clock() : '25m', 'Sprint', running ? 'Sprint time left' : 'Start a focus sprint', 'sprint', running],
    ];
    redrawInPlace(
      box,
      tiles.map(([value, label, about, open, on]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'today-tile',
            dataset: { on: String(Boolean(on)) },
            title: about,
            'aria-label': `${about}: ${value}`,
            onclick: () => openSheet(open),
          },
          h('strong', { text: value, dataset: open === 'sprint' && on ? { clock: '' } : {} }),
          h('span', { text: label }),
        ),
      ),
    );
  }

  function renderSprint() {
    const sprint = tools?.sprint;
    $('sprintBar').hidden = !sprint?.on;
    clearInterval(ticking);
    if (!sprint?.on) return;
    $('sprintClock').textContent = sprint.running ? clock() : 'Done';
    $('sprintLabel').textContent = `${sprint.sent} of ${sprint.target} sent${sprint.reached ? '. Target reached' : ''}`;
    $('sprintFill').style.width = `${Math.round(Math.min(1, sprint.sent / Math.max(1, sprint.target)) * 100)}%`;
    $('sprintStop').textContent = sprint.running ? 'End' : 'Clear';
    if (sprint.running) ticking = setInterval(tick, 1000);
  }

  function tick() {
    const text = clock();
    $('sprintClock').textContent = text;
    for (const node of document.querySelectorAll('[data-clock]')) node.textContent = text;
    if (Date.now() >= (tools?.sprint?.endsAt || 0)) {
      clearInterval(ticking);
      refresh()
        .then(() => sheet?.id === 'sprint' && redraw())
        .catch(() => {});
    }
  }

  /** The Later buttons and the avatar: the parts of Home and Role that follow the job. */
  function renderJobBits() {
    const job = state.job || null;
    const kept = Boolean(job && tools && kit.isLater(tools.later, job));
    const letter = String(job?.company || job?.title || '').trim().charAt(0);
    $('homeJobAvatar').replaceChildren(job && letter ? letter : icon('brief'));
    $('homeRemind').hidden = !job || !tools;
    $('homeJobLater').hidden = !job || !tools;
    $('homeJobLater').setAttribute('aria-pressed', String(kept));
    $('homeJobLaterText').textContent = kept ? 'Kept' : 'Later';
    $('laterJob').setAttribute('aria-pressed', String(kept));
    $('laterJobLabel').textContent = kept ? 'Kept for later' : 'Later';
  }

  function render() {
    document.body.classList.toggle('discreet', Boolean(tools?.prefs.discreet));
    renderTiles();
    renderToday();
    renderSprint();
    renderJobBits();
    role.render();
    onChange();
  }

  /** Called whenever the popup redraws the job: reads again only for another job. */
  function syncJob() {
    templates.jobChanged();
    const key = JSON.stringify([keyOf(state.job), state.currentStatus, state.missingSkills]);
    if (key === jobKey && tools) {
      renderJobBits();
      return;
    }
    jobKey = key;
    refresh().catch(() => {
      // Asked again the next time the popup draws this job.
      if (jobKey === key) jobKey = '';
    });
  }

  /** Up to two extra chips for Home: how long the posting has been open, and what to check. */
  function jobFacts() {
    if (!tools || !state.job) return [];
    const facts = [];
    const { record } = tools;
    if (record?.visit?.changes?.length) facts.push([record.visit.changes.join(' and ') + ' changed', 'warn']);
    if (record?.lines?.includes('You already applied here')) facts.push(['You already applied here', 'warn']);
    if (record && (record.reposted || record.level !== 'new'))
      facts.push([record.label, record.reposted || record.level === 'old' ? 'warn' : '']);
    const flags = role.summary();
    if (flags.label) facts.push([flags.label, flags.tone]);
    return facts;
  }

  async function toggleLater() {
    const job = state.job;
    if (!job || !tools) return;
    const url = kit.jobUrl(job);
    const kept = kit.isLater(tools.later, job);
    const result = await run(
      () =>
        kept
          ? send('tools:removeLater', { url })
          : send('tools:addLater', { items: [{ url, title: job.title, company: job.company }] }),
      ({ dropped }) =>
        kept
          ? 'Removed from your later list.'
          : dropped
            ? 'Kept for later. Your list was full, so its oldest job was removed.'
            : 'Kept for later.',
    );
    if (result?.later) api.patch({ later: result.later });
  }

  function redraw() {
    if (!sheet) return;
    const { id, arg } = sheet;
    // Its own page: a slow answer for one tool must not land in the next one.
    const body = h('div', { class: 'sheet-page' });
    $('toolSheetBody').replaceChildren(body);
    Promise.resolve()
      // Drawn before the first read, saved work would look lost, and a save would then lose it.
      .then(() => tools || refresh())
      .then(() => sheet && byId[id].draw(body, arg))
      .catch((error) => {
        body.replaceChildren(ui.empty('x', 'This could not be opened', error?.message || String(error)));
      });
  }

  function openSheet(id, arg) {
    const tile = byId[id];
    if (!tile) return;
    sheet = { id, arg };
    const dialog = $('toolSheet');
    dialog.dataset.tone = tile.tone;
    $('toolSheetTitle').textContent = tile.title;
    $('toolSheetAbout').textContent = tile.about;
    $('toolSheetIcon').replaceChildren(icon(tile.icon));
    $('toolSheetBody').replaceChildren();
    redraw();
    openModal(dialog);
  }

  $('closeToolSheet').addEventListener('click', () => closeModal($('toolSheet')));
  $('toolSheet').addEventListener('close', () => {
    // The event arrives late: another tool may already be open in the sheet.
    if ($('toolSheet').open) return;
    sheet = null;
    $('toolSheetBody').replaceChildren();
  });
  $('homeRemind').addEventListener('click', () => openSheet('reminders'));
  $('trackHistory').addEventListener('click', () => openSheet('history'));
  $('trackInsights').addEventListener('click', () => openSheet('insights'));
  $('homeJobLater').addEventListener('click', toggleLater);
  $('laterJob').addEventListener('click', toggleLater);
  $('payTool').addEventListener('click', () => openSheet('pay'));
  $('sprintStop').addEventListener('click', async () => {
    const result = await run(() => send('tools:stopSprint'));
    if (result?.sprint) api.patch({ sprint: result.sprint });
  });
  extensionApi.storage?.onChanged?.addListener?.((changes, area) => {
    if (area === 'local' && Object.keys(changes || {}).some((key) => KEYS.test(key)))
      refresh().catch(() => {});
  });
  renderTiles();

  return {
    loadTools: refresh,
    syncJob,
    jobFacts,
    openTool: openSheet,
    commands: () => [
      ...TILES.map((tile) => ({ label: `Tools: ${tile.title}`, kbd: 'Tools', run: () => openSheet(tile.id) })),
      ...templates.commands(),
      ...(state.job
        ? [{ label: 'Keep this job for later', kbd: 'Later', run: toggleLater }]
        : []),
    ],
  };
};
