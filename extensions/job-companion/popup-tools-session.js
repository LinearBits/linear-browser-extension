// Tools for a working session: the focus sprint, parked tabs, the scratchpad
// and exports. What they keep is kept by the service worker in this browser.
globalThis.LinearJobPopupToolsSession = function createSessionTools(t) {
  const { el, icon, put, kit, send, setStatus, fail } = t;
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const ago = (at) => {
    const text = relativeVisitTime(at);
    return text === 'now' ? 'just now' : `${text} ago`;
  };

  // -------------------------------------------------------------- Focus sprint
  async function renderSprint(body, sheet) {
    let { sprint, applied } = await send('tools:sprint');
    if (!sheet.isOpen()) return;
    let minutes = 25;
    let goal = 3;
    let ticker = 0;
    sheet.onClose(() => clearInterval(ticker));

    const sync = (result) => {
      sprint = result.sprint;
      if (Number.isFinite(result.applied)) applied = result.applied;
      t.patch({ sprint });
    };

    function running(progress) {
      const clock = el('strong', { class: 'sprint-clock', text: kit.clockText(progress.leftMs) });
      const fill = el('span', { class: 'bar-fill', style: `width:${progress.part * 100}%` });
      const sent = Math.max(0, applied - progress.appliedAtStart);
      clearInterval(ticker);
      ticker = setInterval(() => {
        const next = kit.sprintProgress(sprint);
        clock.textContent = kit.clockText(next.leftMs || 0);
        fill.style.width = `${(next.part ?? 1) * 100}%`;
        if (next.running) return;
        clearInterval(ticker);
        // The service worker's alarm ends the sprint; this only catches a late alarm.
        setTimeout(() => {
          send('tools:sprint')
            .then((latest) => (latest.sprint.current ? send('tools:stopSprint') : latest))
            .then((latest) => {
              sync(latest);
              if (sheet.isOpen()) draw('Sprint done. Take a break.');
            })
            .catch(fail);
        }, 1500);
      }, 1000);
      return [
        el(
          'div',
          { class: 'sprint-face' },
          clock,
          el('span', { class: 'muted', text: `of ${progress.minutes} minutes` }),
        ),
        el('div', { class: 'bar-track', 'aria-hidden': 'true' }, fill),
        el('p', {
          class: 'note',
          text: progress.goal
            ? `${sent} of ${plural(progress.goal, 'application')} sent this sprint.`
            : `${plural(sent, 'application')} sent this sprint.`,
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-sm',
          text: 'End sprint',
          on: {
            click: () =>
              send('tools:stopSprint')
                .then((result) => {
                  sync(result);
                  draw('Sprint ended.');
                })
                .catch(fail),
          },
        }),
      ];
    }

    function idle(progress, message) {
      const goalInput = el('input', {
        type: 'number',
        min: 0,
        max: 20,
        step: 1,
        value: String(goal),
      });
      goalInput.addEventListener('input', () => {
        goal = Math.max(0, Math.min(20, Math.round(Number(goalInput.value) || 0)));
      });
      return [
        message && el('p', { class: 'memory', text: message }),
        el('span', { class: 'eyebrow', text: 'How long' }),
        el(
          'div',
          { class: 'seg', role: 'group', 'aria-label': 'Sprint length' },
          ...kit.SPRINT_MINUTES.map((length) =>
            el('button', {
              type: 'button',
              class: 'seg-btn',
              text: `${length} min`,
              'aria-pressed': String(length === minutes),
              on: {
                click: () => {
                  minutes = length;
                  draw();
                },
              },
            }),
          ),
        ),
        el(
          'label',
          { class: 'field sprint-goal' },
          'Applications to send (0 for no goal)',
          goalInput,
        ),
        el('button', {
          type: 'button',
          class: 'btn btn-primary',
          text: `Start ${minutes} minutes`,
          on: {
            click: () =>
              send('tools:startSprint', { minutes, goal })
                .then((result) => {
                  sync(result);
                  draw();
                })
                .catch(fail),
          },
        }),
        el('p', {
          class: 'note',
          text: `${plural(progress.today, 'sprint')} today · ${progress.weekMinutes} minutes in the last 7 days. A notification tells you when time is up.`,
        }),
      ];
    }

    function draw(message = '') {
      clearInterval(ticker);
      const progress = kit.sprintProgress(sprint);
      sheet.setMeta(progress.running ? 'Running' : '');
      put(
        body,
        el(
          'div',
          { class: 'sprint' },
          ...(progress.running ? running(progress) : idle(progress, message)).filter(Boolean),
        ),
      );
    }
    draw();
  }

  // --------------------------------------------------------------- Parked tabs
  function renderTabs(body, sheet) {
    const name = el('input', {
      type: 'text',
      maxLength: 60,
      placeholder: 'Name this set (optional)',
      'aria-label': 'Name this set',
    });
    const list = el('ul', { class: 'sessions' });
    const park = (close) =>
      send('tools:parkTabs', { name: name.value, close })
        .then(({ sessions, parked }) => {
          t.patch({ sessions });
          name.value = '';
          setStatus(
            close
              ? `${plural(parked, 'tab')} parked and closed.`
              : `${plural(parked, 'tab')} kept.`,
            'ok',
          );
          draw();
        })
        .catch(fail);

    function draw() {
      const sessions = t.data().sessions;
      sheet.setMeta(sessions.length ? plural(sessions.length, 'set') : '');
      list.replaceChildren(
        ...(sessions.length
          ? sessions.map((session) =>
              el(
                'li',
                {},
                el(
                  'details',
                  {},
                  el(
                    'summary',
                    {},
                    el('strong', { class: 'private', text: session.name }),
                    el('span', {
                      class: 'muted',
                      text: `${plural(session.tabs.length, 'tab')} · ${ago(session.at)}`,
                    }),
                  ),
                  el(
                    'ol',
                    {},
                    ...session.tabs.map((tab) =>
                      el('li', { class: 'private', text: tab.title || tab.url }),
                    ),
                  ),
                ),
                el(
                  'div',
                  { class: 'btn-row' },
                  el('button', {
                    type: 'button',
                    class: 'btn btn-xs btn-primary',
                    text: 'Open',
                    on: {
                      click: () =>
                        send('tools:openSession', { id: session.id })
                          .then(({ opened }) => setStatus(`${plural(opened, 'tab')} opened.`, 'ok'))
                          .catch(fail),
                    },
                  }),
                  el('button', {
                    type: 'button',
                    class: 'btn btn-xs btn-ghost',
                    text: 'Remove',
                    on: {
                      click: () =>
                        send('tools:removeSession', { id: session.id })
                          .then(({ sessions: next }) => {
                            t.patch({ sessions: next });
                            draw();
                          })
                          .catch(fail),
                    },
                  }),
                ),
              ),
            )
          : [
              el('li', {
                class: 'muted',
                text: 'Nothing parked. Park a window of job tabs and pick it up another day.',
              }),
            ]),
      );
    }

    put(
      body,
      name,
      el(
        'div',
        { class: 'btn-row' },
        el('button', {
          type: 'button',
          class: 'btn btn-sm btn-primary',
          text: 'Park and close tabs',
          on: { click: () => park(true) },
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-sm',
          text: 'Keep a copy',
          on: { click: () => park(false) },
        }),
      ),
      el('p', {
        class: 'note',
        text: 'Takes the web pages in this window. The tab you are on stays open. Private windows are never kept.',
      }),
      list,
    );
    draw();
  }

  // ---------------------------------------------------------------- Scratchpad
  function renderScratch(body, sheet) {
    let timer = 0;
    let dirty = false;
    const pad = el('textarea', {
      class: 'scratch',
      rows: 12,
      maxLength: 6000,
      value: t.data().scratch,
      placeholder: 'Salary numbers, a recruiter’s name, questions to ask…',
      'aria-label': 'Scratchpad',
    });
    const count = () => sheet.setMeta(`${pad.value.length} of 6000`);
    const save = () => {
      clearTimeout(timer);
      if (!dirty) return;
      dirty = false;
      send('tools:saveScratch', { text: pad.value })
        .then(({ scratch }) => t.patch({ scratch }))
        .catch(fail);
    };
    pad.addEventListener('input', () => {
      dirty = true;
      count();
      clearTimeout(timer);
      timer = setTimeout(save, 500);
    });
    pad.addEventListener('blur', save);
    globalThis.addEventListener?.('pagehide', save);
    sheet.onClose(() => {
      save();
      globalThis.removeEventListener?.('pagehide', save);
    });
    put(
      body,
      pad,
      el(
        'div',
        { class: 'btn-row' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-xs',
            on: { click: () => t.copy(pad.value, 'Notes copied.') },
          },
          icon('copy'),
          'Copy',
        ),
        el('span', { class: 'muted', text: 'Saved as you type, in this browser.' }),
      ),
    );
    count();
    pad.focus();
  }

  // -------------------------------------------------------------------- Export
  function renderExport(body) {
    const row = (title, hint, label, run) =>
      el(
        'li',
        {},
        el(
          'span',
          { class: 'journal-copy' },
          el('strong', { text: title }),
          el('span', { class: 'muted', text: hint }),
        ),
        el(
          'button',
          { type: 'button', class: 'btn btn-xs', on: { click: run } },
          icon('download'),
          label,
        ),
      );
    put(
      body,
      el(
        'ul',
        { class: 'exports' },
        row(
          'History as a spreadsheet',
          'Every job you opened, one row each. Opens in Excel or Sheets.',
          'CSV',
          () => t.exportHistory('csv'),
        ),
        row('History backup', 'The full record, with the match and missing skills.', 'JSON', () =>
          t.exportHistory('json'),
        ),
        row('Snippets backup', 'Your saved answers.', 'JSON', () => {
          downloadFile(
            `companion-snippets-${new Date().toISOString().slice(0, 10)}.json`,
            JSON.stringify(t.data().snippets, null, 2),
            'application/json',
          );
          setStatus('Snippets saved to a file.', 'ok');
        }),
      ),
      el('p', {
        class: 'note',
        text: 'Files are written by this browser to your Downloads folder. Nothing is uploaded.',
      }),
    );
  }

  return [
    {
      id: 'sprint',
      icon: 'timer',
      title: 'Focus sprint',
      hint: 'Timed apply block',
      meta: (data) => {
        const progress = kit.sprintProgress(data.sprint);
        return progress.running ? `${kit.clockText(progress.leftMs)} left` : '';
      },
      render: renderSprint,
    },
    {
      id: 'tabs',
      icon: 'layers',
      title: 'Parked tabs',
      hint: 'Reopen them later',
      meta: (data) => (data.sessions.length ? `${plural(data.sessions.length, 'set')} parked` : ''),
      render: renderTabs,
    },
    {
      id: 'scratch',
      icon: 'note',
      title: 'Scratchpad',
      hint: 'Notes kept here',
      meta: (data) => (data.scratch ? `${data.scratch.length} characters` : ''),
      render: renderScratch,
    },
    {
      id: 'export',
      icon: 'download',
      title: 'Export',
      hint: 'Spreadsheet, backup',
      render: renderExport,
    },
  ];
};
