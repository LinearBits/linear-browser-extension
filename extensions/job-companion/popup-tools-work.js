// The working sheets of the Tools tab: numbers, sprint, pay, time zones, notes
// and what to tidy away on job boards.
globalThis.LinearJobPopupToolWork = function createPopupToolWork(api) {
  const { kit, state, send, ui, run, setStatus, statusLabel, writeClipboard } = api;
  const { h, button, iconButton, empty, row, field, group, toggle, section, plural, put, submit } = ui;
  const PAY_NAMES = { hour: 'An hour', day: 'A day', week: 'A week', month: 'A month', year: 'A year' };

  async function setPrefs(prefs) {
    const result = await run(() => send('tools:setPrefs', { prefs }));
    if (!result?.prefs) return false;
    api.patch({ prefs: result.prefs });
    return true;
  }

  const stat = (value, label, on = false) =>
    h('div', { class: 't-stat', dataset: { on: String(on) } }, h('strong', { text: value }), h('span', { text: label }));

  const meter = (part) =>
    h('span', { class: 't-meter', 'aria-hidden': 'true' }, h('span', { style: `width:${Math.round(part * 100)}%` }));

  /** One bar a week; `name` says which week for people who cannot see the bars. */
  const weekBars = (weeks) => {
    const most = Math.max(1, ...weeks.map((week) => week.count));
    return h(
      'div',
      {
        class: 't-bars',
        role: 'img',
        style: `--bars:${weeks.length}`,
        'aria-label': weeks.map((week) => `${week.name}: ${week.count}`).join(', '),
      },
      weeks.map((week) =>
        h(
          'div',
          { dataset: { current: String(week.current) } },
          h('b', { text: week.count ? String(week.count) : '' }),
          h('i', { style: `height:${Math.round((week.count / most) * 100)}%` }),
          h('small', { text: week.label }),
        ),
      ),
    );
  };

  // ---------------------------------------------------------------- Numbers

  async function stats(body) {
    const { stats: numbers } = await send('tools:getStats');
    if (numbers.empty) {
      put(body, 
        empty(
          'chart',
          'No numbers yet',
          'Save and apply to jobs with Companion. Your weeks, replies and best day build up here.',
        ),
      );
      return;
    }
    const thisWeek = numbers.weeks.find((week) => week.current)?.count || 0;
    const top = Math.max(1, ...numbers.funnel.map((step) => step.count));
    put(body, 
      h(
        'div',
        { class: 't-stats' },
        stat(String(thisWeek), 'Applied this week', thisWeek > 0),
        stat(String(numbers.applied), 'Applications'),
        stat(numbers.replyRate === null ? '–' : `${numbers.replyRate}%`, 'Got a reply'),
        stat(numbers.replyDays === null ? '–' : plural(numbers.replyDays, 'day'), 'Typical wait'),
        stat(String(numbers.perWeek || 0), 'A week, when active'),
        stat(numbers.bestDay || '–', 'Your best day'),
      ),
      section(
        'Applications sent, last 8 weeks',
        weekBars(numbers.weeks.map((week) => ({ ...week, name: `Week of ${week.label}` }))),
      ),
      section(
        'How far your jobs got',
        h(
          'ul',
          { class: 't-funnel' },
          numbers.funnel.map((step) =>
            h(
              'li',
              {},
              h('span', { text: statusLabel(step.stage, false) }),
              meter(step.count / top),
              h('b', { text: String(step.count) }),
            ),
          ),
        ),
      ),
      h('p', {
        class: 't-note',
        text: 'Counted from what Companion saw in this browser. Replies need at least three applications to show.',
      }),
    );
  }

  // ---------------------------------------------------------------- Sprint

  function sprint(body) {
    const now = api.tools()?.sprint;
    if (now?.on) {
      put(body, 
        h(
          'div',
          { class: 't-empty' },
          h('strong', {
            class: 'sprint-clock',
            dataset: now.running ? { clock: '' } : {},
            text: now.running ? now.clock : 'Time is up',
          }),
          h('p', {
            class: 'muted',
            text: `${now.sent} of ${plural(now.target, 'application')} sent${now.reached ? '. Target reached.' : '.'}`,
          }),
          meter(Math.min(1, now.sent / Math.max(1, now.target))),
          button(now.running ? 'End the sprint' : 'Start another', {
            cls: 'btn',
            onclick: async () => {
              const result = await run(() => send('tools:stopSprint'));
              if (!result?.sprint) return;
              api.patch({ sprint: result.sprint });
              sprint(body);
            },
          }),
        ),
        h('p', { class: 't-note', text: 'Each job you mark applied counts. You get a notification when time is up.' }),
      );
      return;
    }
    let minutes = 25;
    const lengths = h(
      'div',
      { class: 'seg', role: 'group', 'aria-label': 'Sprint length' },
      [15, 25, 45, 60].map((value) =>
        h('button', {
          type: 'button',
          class: 'seg-btn',
          'aria-pressed': String(value === minutes),
          text: `${value} min`,
          onclick: (event) => {
            minutes = value;
            for (const node of lengths.children) node.setAttribute('aria-pressed', String(node === event.currentTarget));
          },
        }),
      ),
    );
    const target = h('input', { type: 'number', min: '1', max: '20', value: '3', inputMode: 'numeric' });
    put(body, 
      h(
        'div',
        { class: 't-form' },
        group('How long', lengths),
        field('Applications to send', target),
        button('Start the sprint', {
          icon: 'play',
          cls: 'btn btn-primary',
          onclick: async () => {
            const result = await run(
              () => send('tools:startSprint', { minutes, target: Number(target.value) || 3 }),
              'Sprint started. Go.',
            );
            if (!result?.sprint) return;
            api.patch({ sprint: result.sprint });
            sprint(body);
          },
        }),
      ),
      h('p', {
        class: 't-note',
        text: 'A short, timed push beats an open-ended evening. Pick a number you can reach.',
      }),
    );
  }

  // ---------------------------------------------------------------- Pay

  function pay(body) {
    const prefs = api.tools()?.prefs;
    const posted = kit.payFromJob(api.job());
    const amount = h('input', {
      type: 'number',
      min: '0',
      step: 'any',
      inputMode: 'decimal',
      placeholder: '65000',
      value: posted ? String(posted.amount) : '',
    });
    const unit = h(
      'select',
      {},
      kit.PAY_UNITS.map((value) =>
        h('option', { value, selected: value === (posted?.unit || 'year'), text: PAY_NAMES[value] }),
      ),
    );
    const hours = h('input', {
      type: 'number',
      min: '1',
      max: '80',
      inputMode: 'numeric',
      value: String(prefs?.hoursPerWeek || 40),
    });
    const table = h('div', { class: 't-pay', 'aria-live': 'polite' });
    const range = h('p', { class: 't-note' });

    function draw() {
      const rows = kit.payTable(amount.value, unit.value, { hoursPerWeek: hours.value });
      table.replaceChildren(
        ...kit.PAY_UNITS.map((period) =>
          stat(rows ? kit.money(rows[period], posted?.currency) : '–', PAY_NAMES[period], period === unit.value),
        ),
      );
      const top =
        posted?.max && Number(amount.value) === posted.amount
          ? kit.payTable(posted.max, posted.unit, { hoursPerWeek: hours.value })
          : null;
      range.textContent = top
        ? `The posting goes up to ${kit.money(top.year, posted.currency)} a year, ${kit.money(top.hour, posted.currency)} an hour.`
        : posted
          ? 'Started from the pay in this posting. Before tax.'
          : 'Before tax. A day is one of five in a week.';
    }

    for (const node of [amount, unit, hours]) node.addEventListener('input', draw);
    hours.addEventListener('change', () => setPrefs({ hoursPerWeek: Number(hours.value) || 40 }));
    put(body, 
      h(
        'div',
        { class: 't-form' },
        h('div', { class: 't-two' }, field('Pay', amount), field('For', unit)),
        field('Hours a week', hours),
      ),
      table,
      range,
    );
    draw();
  }

  // ---------------------------------------------------------------- Job boards

  function board(body) {
    const prefs = api.tools()?.prefs;
    if (!prefs) return;
    const setBoard = (part) => setPrefs({ board: part });
    const words = h('textarea', {
      rows: 2,
      placeholder: 'unpaid, commission only, night shift',
      value: prefs.words.join(', '),
      'aria-label': 'Words you never want in a job',
    });
    const modes = h(
      'div',
      { class: 'seg', role: 'group', 'aria-label': 'What happens to those jobs' },
      [
        ['dim', 'Dim them'],
        ['hide', 'Hide them'],
      ].map(([value, label]) =>
        h('button', {
          type: 'button',
          class: 'seg-btn',
          'aria-pressed': String(prefs.board.mode === value),
          text: label,
          onclick: async ({ currentTarget }) => {
            if (!(await setBoard({ mode: value }))) return;
            for (const mode of modes.children)
              mode.setAttribute('aria-pressed', String(mode === currentTarget));
          },
        }),
      ),
    );
    put(body, 
      toggle(
        'Tidy job boards',
        prefs.board.on,
        (on) => setBoard({ on }),
        'On job lists where Companion shows its marks.',
      ),
      group('Jobs you have dealt with', modes),
      section(
        'Which jobs',
        toggle('Jobs you applied to', prefs.board.applied, (applied) => setBoard({ applied })),
        toggle('Companies you skip', prefs.board.skipped, (skipped) => setBoard({ skipped })),
        toggle('Jobs with your deal-breaker words', prefs.board.words, (on) => setBoard({ words: on })),
        toggle('Jobs you already opened', prefs.board.opened, (opened) => setBoard({ opened })),
      ),
      section(
        'Your deal-breaker words',
        words,
        h(
          'div',
          { class: 't-bar' },
          h('span', { class: 't-note t-grow', text: 'Separate them with commas. Also flagged on each posting.' }),
          button('Save words', {
            onclick: async () => {
              if (!(await setPrefs({ words: words.value.split(/[,\n]/) }))) return;
              setStatus('Saved.', 'ok');
              board(body);
            },
          }),
        ),
      ),
      h('p', {
        class: 't-note',
        text: 'A hidden job is one click away: each list shows how many are hidden and lets you show them.',
      }),
    );
  }

  function zones(body) {
    const prefs = api.tools().prefs;
    const mine = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const guess = kit.guessZone(api.job()?.location);
    const initial = guess || prefs.zone || 'Europe/London';
    const choices = [...new Set([initial, mine, ...kit.ZONE_NAMES])].sort();
    const theirs = h('select', {}, choices.map((name) => h('option', { value: name, text: name.replaceAll('_', ' ') })));
    theirs.value = initial;
    const hour = (value) => h('input', { type: 'number', min: 0, max: 24, step: 1, value });
    const myStart = hour(prefs.dayStart);
    const myEnd = hour(prefs.dayEnd);
    const theirStart = hour(9);
    const theirEnd = hour(17);
    const result = h('p', { class: 't-note', 'aria-live': 'polite' });
    const draw = () => {
      const overlap = kit.zoneOverlap({ mine, theirs: theirs.value, myStart: +myStart.value, myEnd: +myEnd.value, theirStart: +theirStart.value, theirEnd: +theirEnd.value });
      result.textContent = overlap && +myStart.value < +myEnd.value && +theirStart.value < +theirEnd.value
        ? overlap.difference + ' · ' + overlap.theirDay + ' your time · ' + overlap.shared + ' hours in common'
        : 'Choose valid working hours and a time zone.';
    };
    for (const control of [theirs, myStart, myEnd, theirStart, theirEnd]) control.addEventListener('input', draw);
    for (const control of [theirs, myStart, myEnd]) control.addEventListener('change', () =>
      setPrefs({ zone: theirs.value, dayStart: +myStart.value, dayEnd: +myEnd.value }));
    put(body, field('Their time zone', theirs), field('Their day starts', theirStart), field('Their day ends', theirEnd),
      field('Your day starts', myStart), field('Your day ends', myEnd), result);
    draw();
  }

  function scratch(body) {
    const pad = h('textarea', { rows: 10, maxLength: 6000, value: api.tools().scratch || '' });
    let timer;
    let unsaved = false;
    const save = async () => {
      clearTimeout(timer);
      if (!unsaved) return;
      unsaved = false;
      const text = pad.value;
      // Opening the sheet again starts from what was typed, not from the last read.
      api.patch({ scratch: text });
      if (!(await run(() => send('tools:saveScratch', { text })))) unsaved = true;
    };
    pad.addEventListener('input', () => {
      unsaved = true;
      clearTimeout(timer);
      timer = setTimeout(save, 250);
    });
    pad.addEventListener('blur', save);
    // Closing the popup ends its timers, so the last words are sent on the way out.
    globalThis.addEventListener?.('pagehide', save, { once: true });
    put(body, field('Notes', pad, 'Saved in this browser'), h('div', { class: 't-bar' },
      button('Copy notes', { onclick: () => run(() => writeClipboard(pad.value), 'Notes copied.') }),
      button('Save as a template', { icon: 'text', onclick: async () => {
        await save();
        api.openSheet('snippets', { text: (pad.value.slice(pad.selectionStart, pad.selectionEnd) || pad.value).trim() });
      } })));
  }

  async function insights(body) {
    const response = await run(() => send('tools:getHistory'));
    if (!response) return;
    if (!response.history.length) {
      put(body, empty('chart', 'Nothing to count yet', 'Open job postings with Companion on. Where you looked, the pay and the skills build up here.'));
      return;
    }
    const info = kit.historyInsights(response.history);
    const entries = (items) => items.map(([name, value]) => row({ title: name, meta: String(value) }));
    put(body,
      h('div', {class: 't-stats'}, info.funnel.map(([label, value]) => stat(value, label))),
      section('Jobs opened, last 12 weeks', weekBars(info.weeks.map((count, index) => {
        const back = info.weeks.length - 1 - index;
        return { count, current: !back, label: back ? `${back}w` : 'Now', name: back ? `${plural(back, 'week')} ago` : 'This week' };
      }))),
      info.sites.length && h('strong', { text: 'Sites' }),
      h('ul', { class: 't-list' }, entries(info.sites)),
      info.gaps.length && h('strong', { text: 'Skills missed most often' }),
      h('ul', { class: 't-list' }, entries(info.gaps)),
      info.pay.length && h('strong', { text: 'Annual pay' }),
      h('ul', { class: 't-list' }, info.pay.map(([currency, low, high]) => row({
        title: currency, meta: kit.money(low, currency) + ' to ' + kit.money(high, currency),
      }))),
    );
  }

  return { stats, sprint, pay, board, zones, scratch, insights };
};
