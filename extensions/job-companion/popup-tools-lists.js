// The list sheets of the Tools tab: History, For later, Quiet applications and Backup.
globalThis.LinearJobPopupToolLists = function createPopupToolLists(api) {
  const { kit, send, ui, run, setStatus, statusLabel } = api;
  const { h, icon, button, iconButton, empty, row, toggle, download, plural, put } = ui;
  const initial = (text) => String(text || '?').trim().charAt(0) || '?';

  /** A button that asks once more before it does something that cannot be undone; a double-click only asks. */
  function sureButton(label, sure, onSure) {
    let armed = 0;
    const node = button(label, {
      cls: 'btn btn-sm btn-danger',
      onclick: (event) => {
        if (event.detail > 1) return;
        if (armed) {
          clearTimeout(armed);
          armed = 0;
          node.lastChild.textContent = label;
          onSure();
          return;
        }
        node.lastChild.textContent = sure;
        armed = setTimeout(() => {
          armed = 0;
          node.lastChild.textContent = label;
        }, 4000);
      },
    });
    return node;
  }

  async function setPrefs(prefs) {
    const result = await run(() => send('tools:setPrefs', { prefs }));
    if (result?.prefs) api.patch({ prefs: result.prefs });
    return result?.prefs || null;
  }

  // ---------------------------------------------------------------- History

  async function history(body) {
    let visits = [];
    const filter = h('select', { 'aria-label': 'Filter your history', onchange: () => draw() },
      ['All', 'For later', 'Not saved', 'Applied'].map((text) => h('option', { text, value: text })));
    const list = h('ul', { class: 't-list', 'aria-label': 'Jobs you opened' });
    const total = h('span', { class: 't-note t-grow' });
    const search = h('input', {
      type: 'search',
      placeholder: 'Find a job, company or site',
      'aria-label': 'Search your history',
      autocomplete: 'off',
      oninput: () => draw(),
    });

    async function keep(visit) {
      const result = await run(
        () => send('tools:addLater', { items: [{ url: visit.url, title: visit.title, company: visit.company }] }),
        (done) =>
          !done.added
            ? 'Already on your later list.'
            : done.dropped
              ? 'Kept for later. The list is full, so its oldest job was removed.'
              : 'Kept for later.',
      );
      if (result?.later) api.patch({ later: result.later });
    }

    async function forget(visit) {
      const result = await run(() => send('tools:clearHistory', { url: visit.url }));
      if (!result) return;
      visits = result.history;
      draw();
    }

    function draw() {
      const found = kit.searchHistory(visits, { query: search.value }).filter((visit) => {
        if (filter.value === 'For later') return kit.isLater(api.tools()?.later, visit);
        if (filter.value === 'Not saved') return !visit.status || visit.status === 'untracked';
        if (filter.value === 'Applied') return ['applied','interviewing','offer','accepted','rejected','no_response'].includes(visit.status);
        return true;
      });
      total.textContent = visits.length
        ? `${plural(visits.length, 'job')} kept. Only in this browser.`
        : '';
      if (!found.length) {
        list.replaceChildren(
          h(
            'li',
            {},
            visits.length
              ? empty('search', 'Nothing matches', 'Try a company, a job title or a site.')
              : empty(
                  'history',
                  'No jobs opened yet',
                  'Each job posting you open is noted here, so you can find it again.',
                ),
          ),
        );
        return;
      }
      list.replaceChildren(
        ...kit.historyDays(found).flatMap((day) => [
          h('li', { class: 't-day', text: day.label }),
          ...day.visits.map((visit) =>
            row({
              lead: h('span', { class: 't-fav', text: initial(visit.company || visit.host) }),
              title: visit.title || visit.host,
              meta: [visit.company, visit.host, visit.count > 1 && `${visit.count} visits`, visit.pay]
                .filter(Boolean)
                .join(' · '),
              href: visit.url,
              actions: [
                iconButton('bookmark', 'Keep for later', { onclick: () => keep(visit) }),
                iconButton('x', 'Remove from history', { onclick: () => forget(visit) }),
              ],
            }),
          ),
        ]),
      );
    }

    put(body, 
      h(
        'div',
        { class: 't-bar' },
        h('label', { class: 't-search t-grow' }, icon('search'), search),
        button('Export', {
          icon: 'download',
          title: 'Download your history as a spreadsheet',
          onclick: () =>
            visits.length
              ? download('job-history.csv', kit.historyCsv(visits), 'text/csv')
              : setStatus('There is no history to export yet.', 'warn'),
        }),
      ),
      filter,
      list,
      toggle(
        'Keep a history',
        api.tools()?.prefs.history !== false,
        (on) => setPrefs({ history: on }),
        'Never in Incognito windows.',
      ),
      h(
        'div',
        { class: 't-bar' },
        total,
        sureButton('Clear history', 'Clear everything?', async () => {
          const result = await run(() => send('tools:clearHistory'), 'History cleared.');
          if (!result) return;
          visits = [];
          draw();
          api.refresh().catch(() => {});
        }),
      ),
    );
    draw();
    body.append(toggle('Discreet mode', api.tools()?.prefs.discreet, async (discreet) => Boolean(await setPrefs({ discreet })), 'Blur job titles and employers until you point at them.'));
    ({ history: visits } = await send('tools:getHistory'));
    draw();
  }

  // ---------------------------------------------------------------- Later

  function later(body) {
    const items = api.tools()?.later || [];

    async function park() {
      const result = await run(
        () => send('tools:parkTabs', {}),
        (done) => {
          const kept = `Kept ${plural(done.kept, 'job')}`;
          if (!done.closed) return `${kept}. Chrome could not close every tab.`;
          return `${kept} and closed ${done.closed === 1 ? 'its tab' : 'their tabs'}.${
            done.dropped ? ` The list is full, so its ${plural(done.dropped, 'oldest job')} left it.` : ''
          }`;
        },
      );
      if (!result?.later) return;
      api.patch({ later: result.later });
      later(body);
    }

    async function remove(item) {
      const result = await run(() => send('tools:removeLater', { url: item.url }));
      if (!result?.later) return;
      api.patch({ later: result.later });
      later(body);
    }

    const parkButton = button('Keep my open job tabs', {
      icon: 'layers',
      dataset: { focusKey: 'park' },
      title: 'Adds every job page open in this browser, then closes those tabs',
      onclick: park,
    });
    if (!items.length) {
      redrawKeepingFocus(body, [
        empty(
          'bookmark',
          'Nothing kept yet',
          'Press Later on a job to come back to it. Or keep every job tab you have open and close them.',
          parkButton,
        ),
      ]);
      return;
    }
    redrawKeepingFocus(body, [
      h(
        'div',
        { class: 't-bar' },
        button(items.length > 12 ? 'Open the first 12' : 'Open all', {
          icon: 'external',
          cls: 'btn btn-sm btn-primary',
          onclick: () => run(() => send('tools:openLater', { all: true })),
        }),
        parkButton,
      ),
      h(
        'ul',
        { class: 't-list', 'aria-label': 'Jobs kept for later' },
        items.map((item) =>
          row({
            lead: h('span', { class: 't-fav', text: initial(item.company || item.host) }),
            title: item.title || item.host,
            meta: [item.company, item.host, `added ${kit.agoText(item.addedAt)}`].filter(Boolean).join(' · '),
            href: item.url,
            actions: [
              iconButton('check', 'Done with this one', {
                dataset: { focusKey: item.url, action: 'done' },
                onclick: () => remove(item),
              }),
            ],
          }),
        ),
      ),
      h('p', { class: 't-note', text: 'Kept in this browser. Opening a job does not take it off the list.' }),
    ]);
  }

  // ---------------------------------------------------------------- Quiet

  async function quiet(body) {
    put(body, h('p', { class: 't-note', text: 'Checking your applications…' }));
    const result = await send('tools:getQuiet');
    if (!result.connected) {
      put(body, 
        empty(
          'plug',
          'Connect Linear Jobs first',
          'Your applications live in Linear Jobs. Once connected, the ones that went quiet show here.',
        ),
      );
      return;
    }
    const days = h(
      'select',
      {
        'aria-label': 'Quiet for at least',
        onchange: async () => {
          await setPrefs({ quietDays: Number(days.value) });
          await quiet(body);
        },
      },
      [14, 21, 30, 45, 60].map((value) =>
        h('option', { value: String(value), selected: value === result.days, text: `${value} days` }),
      ),
    );
    const head = h('div', { class: 't-bar' }, h('span', { class: 't-note t-grow', text: 'No change for at least' }), days);
    if (!result.items.length) {
      put(body, 
        head,
        empty('check', 'Nothing has gone quiet', `Every application has moved in the last ${result.days} days.`),
      );
      return;
    }
    const list = h(
      'ul',
      { class: 't-list', 'aria-label': 'Quiet applications' },
      result.items.map((item, index) =>
        row({
          lead: h('input', { type: 'checkbox', checked: true, value: String(index), 'aria-label': item.title }),
          title: item.title,
          meta: [item.company, `${statusLabel('applied', false)} ${plural(item.days, 'day')} ago`]
            .filter(Boolean)
            .join(' · '),
          href: item.url || undefined,
        }),
      ),
    );
    const chosen = () =>
      [...list.querySelectorAll('input:checked')].map((box) => result.items[Number(box.value)]);
    const mark = button('', {
      cls: 'btn btn-primary',
      onclick: async () => {
        const items = chosen();
        const done = await run(
          () => send('tools:markQuiet', { items }),
          (out) => `${plural(out.marked, 'application')} moved to No response.`,
        );
        if (done) await quiet(body);
      },
    });
    const sync = () => {
      const number = chosen().length;
      mark.disabled = !number;
      mark.replaceChildren(h('span', { text: number ? `Move ${number} to No response` : 'Pick an application' }));
    };
    list.addEventListener('change', sync);
    sync();
    put(body, 
      head,
      list,
      mark,
      h('p', {
        class: 't-note',
        text: 'They stay in your pipeline under No response, so your list shows what is still alive. You can move one back any time.',
      }),
    );
  }

  // ---------------------------------------------------------------- Backup

  function backup(body) {
    const file = h('input', {
      type: 'file',
      accept: '.json,application/json',
      hidden: true,
      onchange: async () => {
        const [chosen] = file.files || [];
        file.value = '';
        if (!chosen) return;
        const text = await chosen.text();
        const result = await run(
          () => send('tools:restoreBackup', { text }),
          (done) =>
            `Restored ${plural(done.parts, 'part')}${done.savedAt ? ` from ${new Date(done.savedAt).toLocaleDateString()}` : ''}.`,
        );
        if (result) api.refresh().catch(() => {});
      },
    });
    put(body, 
      ui.section(
        'Save',
        h('p', {
          class: 't-note',
          text: 'One file with your job sites, searches, history, later list, saved copies, checklists, stories, templates and these tools’ settings.',
        }),
        button('Download a backup', {
          icon: 'download',
          cls: 'btn btn-primary',
          onclick: async () => {
            const result = await run(() => send('tools:makeBackup'), 'Backup downloaded.');
            if (result) download(result.name, result.text, 'application/json');
          },
        }),
      ),
      ui.section(
        'Restore',
        h('p', {
          class: 't-note',
          text: 'Pick a backup file. What it holds replaces what is here now. Anything the file does not hold is left alone.',
        }),
        button('Choose a backup file', { icon: 'upload', cls: 'btn', onclick: () => file.click() }),
        file,
      ),
      h('p', {
        class: 't-note',
        text: 'A backup never holds your Linear Jobs connection or anything saved in your pipeline.',
      }),
    );
  }

  function reminders(body) {
    const job = api.job();
    async function update(item, preset) {
      const result = await run(() => send('tools:setNudge', { job: item, preset }));
      if (!result) return;
      api.patch({ nudges: result.nudges });
      draw();
    }
    function draw() {
      const items = api.tools()?.nudges || [];
      put(body,
        job && h('strong', { class: 't-job-name', text: job.title }),
        job && h('div', { class: 'btn-row' }, kit.NUDGE_PRESETS.map(({ id, label }) =>
          button(label, { onclick: () => update(job, id) }))),
        items.length ? h('ul', { class: 't-list' }, items.map((item) => row({
          title: item.title, href: item.url,
          meta: item.fired ? 'Sent' : kit.nudgeLabel(item.at),
          actions: [iconButton('x', 'Remove reminder', { onclick: () => update(item) })],
        }))) : empty('calendar', 'No reminders', 'Open a job and choose when to come back.'),
      );
    }
    draw();
  }

  return { history, later, quiet, backup, setPrefs, reminders };
};
