// Tools that work on any page: snippets, the pay calculator and time zones.
// What they keep is kept by the service worker in this browser.
globalThis.LinearJobPopupToolsDesk = function createDeskTools(t) {
  const { el, icon, put, kit, state, send, setStatus, fail } = t;
  const CURRENCIES = [
    'USD',
    'EUR',
    'GBP',
    'CAD',
    'AUD',
    'INR',
    'AED',
    'SAR',
    'EGP',
    'JPY',
    'CHF',
    'SEK',
  ];
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const option = (value, label, selected) =>
    el('option', { value: String(value), text: label, selected });
  const hourOptions = (chosen) =>
    Array.from({ length: 25 }, (_, hour) =>
      option(hour, `${String(hour).padStart(2, '0')}:00`, hour === chosen),
    );

  // ------------------------------------------------------------------ Snippets
  function renderSnippets(body, sheet) {
    let editing = null;
    const values = () => kit.snippetValues(state.job || {}, state.bootstrap?.profileSummary || {});
    const all = () => t.data().snippets;
    const store = (snippets) =>
      send('tools:saveSnippets', { snippets }).then((result) => {
        t.patch({ snippets: result.snippets });
        return result.snippets;
      });

    function editor(snippet) {
      const name = el('input', {
        type: 'text',
        maxLength: 60,
        value: snippet?.name || '',
        placeholder: 'Why this company',
      });
      const text = el('textarea', {
        rows: 7,
        maxLength: 2000,
        value: snippet?.text || '',
        placeholder: 'I want to join {company} because…',
      });
      return el(
        'form',
        {
          class: 'snip-edit',
          on: {
            submit: (event) => {
              event.preventDefault();
              if (!text.value.trim()) {
                text.focus();
                return;
              }
              const next = {
                id: snippet?.id,
                name: name.value,
                text: text.value,
                uses: snippet?.uses || 0,
              };
              store(
                snippet
                  ? all().map((item) => (item.id === snippet.id ? next : item))
                  : [next, ...all()],
              )
                .then(() => {
                  editing = null;
                  setStatus('Snippet saved.', 'ok');
                  draw();
                })
                .catch(fail);
            },
          },
        },
        el('label', { class: 'field' }, 'Name', name),
        el('label', { class: 'field' }, 'Text', text),
        el('p', {
          class: 'note',
          text: 'Words in braces fill themselves in: {company}, {role}, {location}, {first name}, {my name}, {date}, {link}.',
        }),
        el(
          'div',
          { class: 'btn-row' },
          el('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: 'Save' }),
          el('button', {
            type: 'button',
            class: 'btn btn-sm',
            text: 'Cancel',
            on: {
              click: () => {
                editing = null;
                draw();
              },
            },
          }),
          snippet &&
            el('button', {
              type: 'button',
              class: 'btn btn-sm btn-ghost btn-danger',
              text: 'Delete',
              on: {
                click: () =>
                  store(all().filter((item) => item.id !== snippet.id))
                    .then(() => {
                      editing = null;
                      setStatus('Snippet deleted.', 'ok');
                      draw();
                    })
                    .catch(fail),
              },
            }),
        ),
      );
    }

    function card(snippet) {
      const { text, missing } = kit.fillSnippet(snippet.text, values());
      return el(
        'li',
        { class: 'snip-card' },
        el(
          'div',
          { class: 'row-between' },
          el('strong', { text: snippet.name }),
          snippet.uses > 0 && el('span', { class: 'muted', text: `Used ${snippet.uses}×` }),
        ),
        el('p', { class: 'snip-text private', text }),
        missing.length > 0 &&
          el('span', {
            class: 'memory warn',
            text: `Fill in ${missing.join(', ')} after you paste.`,
          }),
        el(
          'div',
          { class: 'btn-row' },
          el('button', {
            type: 'button',
            class: 'btn btn-xs btn-primary',
            text: 'Insert',
            title: 'Types it into the field you last clicked on the page',
            on: {
              click: () =>
                send('tools:insertSnippet', { id: snippet.id, job: state.job })
                  .then(() => setStatus('Inserted into the page.', 'ok'))
                  .catch((error) => t.copy(text, error?.message || 'Copied instead.')),
            },
          }),
          el('button', {
            type: 'button',
            class: 'btn btn-xs',
            text: 'Copy',
            on: {
              click: () => {
                t.copy(text, 'Snippet copied.');
                send('tools:countSnippet', { id: snippet.id }).catch(() => {});
              },
            },
          }),
          el('button', {
            type: 'button',
            class: 'btn btn-xs btn-ghost',
            text: 'Edit',
            on: {
              click: () => {
                editing = snippet.id;
                draw();
              },
            },
          }),
        ),
      );
    }

    function draw() {
      const snippets = all();
      sheet.setMeta(snippets.length ? `${snippets.length} saved` : '');
      if (editing) {
        put(body, editor(snippets.find((item) => item.id === editing)));
        body.querySelector('input')?.focus();
        return;
      }
      put(
        body,
        el(
          'div',
          { class: 'row-between' },
          el('span', { class: 'muted', text: 'Answers you type again and again, one click away.' }),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-xs',
              on: {
                click: () => {
                  editing = 'new';
                  draw();
                },
              },
            },
            icon('plus'),
            'New',
          ),
        ),
        snippets.length
          ? el('ul', { class: 'snip-list' }, ...snippets.map(card))
          : el(
              'div',
              { class: 'empty-state' },
              icon('text', 'i empty-icon'),
              el('strong', { text: 'No snippets yet' }),
              el('p', {
                class: 'muted',
                text: 'Start with five common answers, then make them yours.',
              }),
              el('button', {
                type: 'button',
                class: 'btn btn-sm btn-primary',
                text: 'Add starter snippets',
                on: { click: () => store(kit.STARTER_SNIPPETS).then(draw).catch(fail) },
              }),
            ),
        el('p', {
          class: 'note',
          text: 'On any page, right-click a text field and choose Insert snippet.',
        }),
      );
    }
    draw();
  }

  // ------------------------------------------------------------ Pay calculator
  function renderPay(body) {
    const from = state.job ? kit.payFromJob(state.job) : null;
    const prefs = t.data().prefs;
    let unit = from?.unit || 'year';
    let saveTimer = 0;
    const amount = el('input', {
      type: 'text',
      inputMode: 'decimal',
      autocomplete: 'off',
      placeholder: '85k or 42.50',
      value: from ? String(from.amount) : '',
    });
    const currency = el(
      'select',
      { 'aria-label': 'Currency' },
      ...[...new Set([from?.currency, ...CURRENCIES].filter(Boolean))].map((code) =>
        option(code, code, code === (from?.currency || 'USD')),
      ),
    );
    const hours = el('input', {
      type: 'number',
      min: 1,
      max: 100,
      step: 1,
      value: String(prefs.hoursPerWeek),
    });
    const weeks = el('input', {
      type: 'number',
      min: 1,
      max: 52,
      step: 1,
      value: String(prefs.weeksPerYear),
    });
    const units = el(
      'div',
      { class: 'seg', role: 'group', 'aria-label': 'The amount is per' },
      ...Object.entries(kit.PAY_UNITS).map(([id, label]) =>
        el('button', {
          type: 'button',
          class: 'seg-btn',
          text: label,
          data: { unit: id },
          on: {
            click: () => {
              unit = id;
              draw();
            },
          },
        }),
      ),
    );
    const table = el('dl', { class: 'pay-table', 'aria-live': 'polite' });

    function draw() {
      for (const button of units.children)
        button.setAttribute('aria-pressed', String(button.dataset.unit === unit));
      const result = kit.payTable({
        amount: kit.parseAmount(amount.value),
        unit,
        hoursPerWeek: hours.value,
        weeksPerYear: weeks.value,
      });
      table.replaceChildren(
        ...(result
          ? Object.entries(kit.PAY_UNITS).flatMap(([id, label]) => [
              el('dt', { text: `Per ${label.toLowerCase()}` }),
              el('dd', {
                class: id === unit ? 'given' : '',
                text: kit.formatMoney(result[id], currency.value, id === 'hour' ? 2 : 0),
              }),
            ])
          : [
              el('dd', {
                class: 'muted',
                text: 'Type an amount to see it by the hour, month and year.',
              }),
            ]),
      );
    }
    const keepHours = () => {
      draw();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(
        () =>
          t
            .setPrefs({ hoursPerWeek: Number(hours.value), weeksPerYear: Number(weeks.value) })
            .catch(() => {}),
        600,
      );
    };
    amount.addEventListener('input', draw);
    currency.addEventListener('change', draw);
    hours.addEventListener('input', keepHours);
    weeks.addEventListener('input', keepHours);

    put(
      body,
      el(
        'div',
        { class: 'pay-entry' },
        el('label', { class: 'field' }, 'Amount', amount),
        el('label', { class: 'field' }, 'Currency', currency),
      ),
      units,
      table,
      el(
        'div',
        { class: 'field-grid' },
        el('label', { class: 'field' }, 'Hours a week', hours),
        el('label', { class: 'field' }, 'Paid weeks a year', weeks),
      ),
      el('p', {
        class: 'note',
        text: from
          ? `Started from this posting’s pay${from.range ? ' (the middle of its range)' : ''}. Before tax.`
          : 'Before tax. A day counts as a fifth of a week.',
      }),
    );
    draw();
    amount.focus();
  }

  // ---------------------------------------------------------------- Time zones
  function renderZones(body) {
    const prefs = t.data().prefs;
    const mine = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const guessed = state.job ? kit.guessZone(state.job.location) : '';
    const names = [
      ...new Set([guessed, prefs.zone, mine, ...kit.ZONE_NAMES].filter(Boolean)),
    ].sort();
    const place = (zone) => zone.split('/').pop().replace(/_/g, ' ');
    const theirs = el(
      'select',
      {},
      ...names.map((zone) =>
        option(
          zone,
          `${place(zone)} (${zone.split('/')[0]})`,
          zone === (guessed || prefs.zone || 'Europe/London'),
        ),
      ),
    );
    const theirStart = el('select', {}, ...hourOptions(9));
    const theirEnd = el('select', {}, ...hourOptions(17));
    const myStart = el('select', {}, ...hourOptions(prefs.dayStart));
    const myEnd = el('select', {}, ...hourOptions(prefs.dayEnd));
    const out = el('div', { class: 'zone-out', 'aria-live': 'polite' });
    const band = (start, end, className) => {
      // A day that runs past midnight is drawn as two bands.
      const parts =
        end > start
          ? [[start, end]]
          : [
              [start, 24],
              [0, end],
            ];
      return parts.map(([from, to]) =>
        el('span', {
          class: className,
          style: `left:${(from / 24) * 100}%;width:${((to - from) / 24) * 100}%`,
        }),
      );
    };

    function draw() {
      const result = kit.zoneOverlap({
        mine,
        theirs: theirs.value,
        theirStart: Number(theirStart.value),
        theirEnd: Number(theirEnd.value),
        myStart: Number(myStart.value),
        myEnd: Number(myEnd.value),
      });
      if (!result) {
        out.replaceChildren(
          el('p', { class: 'note', text: 'This browser does not know that time zone.' }),
        );
        return;
      }
      const now = new Date().toLocaleTimeString(undefined, {
        timeZone: theirs.value,
        hour: 'numeric',
        minute: '2-digit',
      });
      out.replaceChildren(
        el('strong', {
          class: 'zone-big',
          text: result.shared ? `${plural(result.shared, 'hour')} in common` : 'No hours in common',
        }),
        el('span', {
          class: 'muted',
          text: `${place(theirs.value)} ${result.shift === 0 ? 'keeps the same time as you' : `is ${result.difference.toLowerCase()}`}. It is ${now} there now.`,
        }),
        el(
          'div',
          {
            class: 'zone-day',
            role: 'img',
            'aria-label': `Their working day is ${result.theirDay} in your time.`,
          },
          ...band(Number(myStart.value), Number(myEnd.value), 'zone-mine'),
          ...band(result.start, result.end, 'zone-theirs'),
        ),
        el(
          'div',
          { class: 'zone-scale muted', 'aria-hidden': 'true' },
          ...['00', '06', '12', '18', '24'].map((text) => el('span', { text })),
        ),
        el(
          'div',
          { class: 'zone-key' },
          el('span', { class: 'zone-dot zone-mine' }),
          el('span', { text: `You, ${place(mine)}` }),
          el('span', { class: 'zone-dot zone-theirs' }),
          el('span', { text: `Them: ${result.theirDay} your time` }),
        ),
      );
    }
    const keep = () => {
      draw();
      t.setPrefs({
        zone: theirs.value,
        dayStart: Number(myStart.value),
        dayEnd: Number(myEnd.value),
      }).catch(() => {});
    };
    for (const control of [theirs, myStart, myEnd]) control.addEventListener('change', keep);
    for (const control of [theirStart, theirEnd]) control.addEventListener('change', draw);

    put(
      body,
      el('label', { class: 'field' }, 'They work in', theirs),
      el(
        'div',
        { class: 'field-grid' },
        el('label', { class: 'field' }, 'Their day starts', theirStart),
        el('label', { class: 'field' }, 'Their day ends', theirEnd),
        el('label', { class: 'field' }, 'Your day starts', myStart),
        el('label', { class: 'field' }, 'Your day ends', myEnd),
      ),
      out,
      guessed &&
        el('p', {
          class: 'note',
          text: 'The place was read from this posting. Change it if it is wrong.',
        }),
    );
    draw();
  }

  return [
    {
      id: 'snippets',
      icon: 'text',
      title: 'Snippets',
      hint: 'Saved answers',
      meta: (data) => (data.snippets.length ? `${data.snippets.length} saved` : ''),
      render: renderSnippets,
    },
    {
      id: 'pay',
      icon: 'calc',
      title: 'Pay calculator',
      hint: 'Hour, month, year',
      render: renderPay,
    },
    {
      id: 'zones',
      icon: 'globe',
      title: 'Time zones',
      hint: 'Hours in common',
      render: renderZones,
    },
  ];
};
