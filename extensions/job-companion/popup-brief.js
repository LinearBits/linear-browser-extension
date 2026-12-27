// The Role tab's newer sections: the posting in brief with what to check, how
// long it has been open, who to ask about the employer, and getting ready.
// Everything is worked out from the posting on the page, in this browser.
globalThis.LinearJobPopupBrief = function createPopupBrief(api) {
  const { kit, state, send, ui, run, setStatus, writeClipboard, openSheet } = api;
  const { h, icon, button, iconButton, section, download, plural, put, submit } = ui;
  const $ = (id) => document.getElementById(id);
  const drawn = {};
  let flags = null;
  let brief = null;
  let chosenTime = '';
  let who = { name: '', domain: '' };
  let lastJob = '';

  const job = () => state.job || null;
  const prefs = () => api.tools()?.prefs || null;
  const sameJob = () => (job() ? `${kit.jobUrl(job())}|${job().title || ''}` : '');

  const list = (items, cls = 'brief-list') =>
    h('ul', { class: cls }, items.map((text) => h('li', { text })));

  const linkChip = ({ label, url, about }) =>
    h('a', { class: 't-chip', href: url, target: '_blank', rel: 'noopener noreferrer', title: about || label }, label, icon('external'));

  // ---------------------------------------------------------------- In brief

  function flagRows(items, tone) {
    return items.map((flag) =>
      h('li', { class: `flag ${tone}` }, h('strong', { text: flag.label }), flag.quote && h('q', { text: flag.quote })),
    );
  }

  function drawBrief(body) {
    const lead = [
      brief.minutes ? `${brief.minutes} min read` : '',
      brief.years?.text || '',
      brief.education || '',
    ].filter(Boolean);
    const words = h('input', {
      type: 'text',
      id: 'briefWords',
      placeholder: 'unpaid, commission only, night shift',
      value: (prefs()?.words || []).join(', '),
      'aria-label': 'Words you never want in a job',
    });
    const parts = [
      ['What you would do', brief.duties],
      ['What they want', brief.wants],
      ['What they offer', brief.offers],
    ].filter(([, items]) => items.length);
    const toCheck = [...flagRows(flags.yours, 'yours'), ...flagRows(flags.check, 'check')];
    const other = [...flagRows(flags.good, 'good'), ...flagRows(flags.note, '')];
    put(body, 
      lead.length ? h('div', { class: 'brief-lead' }, lead.map((text) => ui.pill(text))) : null,
      parts.length
        ? h('div', { class: 'brief-cols' }, parts.map(([title, items]) => section(title, list(items))))
        : h('p', { class: 't-note', text: 'This posting has too little text to shorten.' }),
      toCheck.length ? section('Worth a closer look', h('ul', { class: 'flag-list' }, toCheck)) : null,
      other.length ? section('Good to know', h('ul', { class: 'flag-list' }, other)) : null,
      section(
        'Your deal-breaker words',
        h(
          'form',
          {
            class: 't-bar',
            onsubmit: async (event) => {
              event.preventDefault();
              const result = await run(() => send('tools:setPrefs', { prefs: { words: words.value.split(',') } }), 'Saved.');
              if (result?.prefs) api.patch({ prefs: result.prefs });
            },
          },
          h('label', { class: 't-search t-grow' }, words),
          submit('Save'),
        ),
      ),
      h('p', { class: 't-note', text: 'Read from the posting’s own words, here in your browser. Quotes show where.' }),
    );
  }

  // ---------------------------------------------------------------- Posting record

  function drawRecord(body) {
    const { record, copy } = api.tools();
    const changes = copy ? kit.copyChanges(copy, job()) : null;

    async function keep() {
      const result = await run(() => send('tools:keepCopy', { job: job() }), 'Copy kept in this browser.');
      if (result) api.patch({ copy: result.copy });
    }

    const copyBlock = copy
      ? [
          h('p', {
            class: 't-note',
            text: `You kept a copy ${kit.agoText(copy.savedAt)}. ${
              changes.changed ? 'The posting has changed since.' : 'The posting reads the same today.'
            }`,
          }),
          changes.changed &&
            h(
              'ul',
              { class: 'change-list' },
              changes.fields.map(({ label, before, after }) =>
                h('li', {}, `${label}: `, h('del', { text: before || 'not given' }), ' → ', h('ins', { text: after || 'not given' })),
              ),
              changes.added.length ? h('li', {}, h('ins', { text: `${plural(changes.added.length, 'line')} added` })) : null,
              changes.removed.length ? h('li', {}, h('del', { text: `${plural(changes.removed.length, 'line')} removed` })) : null,
            ),
          h(
            'div',
            { class: 't-bar' },
            button('Download', {
              icon: 'download',
              onclick: () => download(`${(copy.title || 'posting').slice(0, 60)}.md`, kit.copyMarkdown(copy), 'text/markdown'),
            }),
            changes.changed && button('Keep today’s version', { onclick: keep }),
            button('Remove', {
              cls: 'btn btn-sm btn-ghost',
              onclick: async () => {
                const result = await run(() => send('tools:dropCopy', { url: copy.url }), 'Copy removed.');
                if (result) api.patch({ copy: null });
              },
            }),
          ),
        ]
      : [
          h('p', {
            class: 't-note',
            text: 'Postings get taken down, often before the interview. Keep the text so you can still read it, and see if it changes.',
          }),
          h('div', { class: 't-bar' }, button('Keep a copy of this posting', { icon: 'download', cls: 'btn', onclick: keep })),
        ];
    put(body, 
      record.lines.length
        ? list(record.lines)
        : h('p', { class: 't-note', text: 'First time you have opened this posting.' }),
      record.reposted
        ? h('p', {
            class: 'banner banner-info',
            text: 'This role has been posted before. It may be hard to fill, or kept open on purpose. Worth asking why.',
          })
        : record.level === 'old'
          ? h('p', {
              class: 'banner banner-info',
              text: 'Open for a long time. Check that they are still hiring before you spend an evening on it.',
            })
          : null,
      section('Saved copy', copyBlock),
    );
  }

  // ---------------------------------------------------------------- Company and people

  function drawPeople(body) {
    const { company, title } = job();
    const groups = kit.companyLinks(company);
    const people = kit.peopleLinks(company, { title, school: prefs()?.school });
    const school = h('input', {
      type: 'text',
      id: 'peopleSchool',
      placeholder: 'Your school, to find alumni',
      value: prefs()?.school || '',
      'aria-label': 'Your school',
    });
    const name = h('input', { type: 'text', id: 'guessName', placeholder: 'Their name', value: who.name, 'aria-label': 'Their name' });
    const domain = h('input', {
      type: 'text',
      id: 'guessDomain',
      placeholder: 'company.com',
      value: who.domain || kit.workDomain(job().companyUrl) || '',
      'aria-label': 'Company web address',
    });
    const guesses = h('ul', { class: 't-list', 'aria-live': 'polite' });
    function drawGuesses() {
      who = { name: name.value, domain: domain.value };
      const found = kit.emailGuesses(name.value, domain.value);
      guesses.replaceChildren(
        ...found.map(({ address, shape }) =>
          ui.row({
            title: address,
            meta: shape,
            actions: [
              iconButton('copy', `Copy ${address}`, {
                onclick: () => run(() => writeClipboard(address), 'Copied.'),
              }),
            ],
          }),
        ),
      );
    }
    name.addEventListener('input', drawGuesses);
    domain.addEventListener('input', drawGuesses);
    put(body, 
      groups.length
        ? groups.map(({ group, links }) => section(group, h('div', { class: 't-chips' }, links.map(linkChip))))
        : h('p', { class: 't-note', text: 'The company name could not be read from this page.' }),
      people.length
        ? section(
            'Someone who could refer you',
            h('div', { class: 't-chips' }, people.map(linkChip)),
            h(
              'div',
              { class: 't-bar' },
              button('Connection notes', { icon: 'link', onclick: () => openSheet('snippets', { view: 'connect' }) }),
              button('Referral messages', { icon: 'mail', onclick: () => openSheet('snippets', { view: 'referral' }) }),
            ),
            h(
              'form',
              {
                class: 't-bar',
                onsubmit: async (event) => {
                  event.preventDefault();
                  const result = await run(() => send('tools:setPrefs', { prefs: { school: school.value } }), 'Saved.');
                  if (result?.prefs) api.patch({ prefs: result.prefs });
                },
              },
              h('label', { class: 't-search t-grow' }, school),
              submit('Save'),
            ),
          )
        : null,
      section(
        'Guess a work email',
        h('div', { class: 't-two' }, h('label', { class: 't-search' }, name), h('label', { class: 't-search' }, domain)),
        guesses,
        h('p', { class: 't-note', text: 'The usual ways a company writes addresses. Guesses only: nothing is looked up or checked.' }),
      ),
    );
    drawGuesses();
  }

  // ---------------------------------------------------------------- Get ready

  function drawPrep(body) {
    const { checklist, stories } = api.tools();
    const groups = kit.interviewQuestions(job(), { flags, record: api.tools().record });
    const dates = kit.jobDates(job());
    const when = h('input', { type: 'datetime-local', id: 'prepWhen', value: chosenTime, 'aria-label': 'Interview date and time' });
    when.addEventListener('input', () => {
      chosenTime = when.value;
    });
    const what = [job().title, job().company].filter(Boolean).join(' at ');
    const dateRow = (label, event) =>
      h(
        'div',
        { class: 't-bar' },
        h('span', { class: 't-note t-grow', text: `${label}: ${event.start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}` }),
        h('a', { class: 'btn btn-xs', href: kit.calendarLink(event), target: '_blank', rel: 'noopener noreferrer', text: 'Google' }),
        button('File', {
          cls: 'btn btn-xs',
          title: 'A calendar file that Apple, Outlook and others open',
          onclick: () => download('job-date.ics', kit.calendarFile([event]), 'text/calendar'),
        }),
      );
    put(body, 
      section(
        'Before you apply',
        h(
          'ul',
          { class: 'step-list' },
          checklist.items.map((step) =>
            h(
              'li',
              {},
              h(
                'label',
                {},
                h('input', {
                  type: 'checkbox',
                  id: `step-${step.id}`,
                  checked: step.done,
                  onchange: async (event) => {
                    const box = event.currentTarget;
                    const done = box.checked;
                    const result = await run(() => send('tools:setStep', { job: job(), id: step.id, done }));
                    if (result?.checklist) api.patch({ checklist: result.checklist });
                    else box.checked = !done;
                  },
                }),
                h('span', { text: step.label }),
              ),
            ),
          ),
        ),
        h('div', { class: 't-bar' }, button('Change these steps', { icon: 'steps', onclick: () => openSheet('checklist') })),
      ),
      section(
        'Questions to expect',
        groups.map((group) =>
          h('details', { class: 'q-group' }, h('summary', { text: `${group.title} (${group.questions.length})` }), list(group.questions)),
        ),
        h(
          'div',
          { class: 't-bar' },
          button('Copy all', {
            icon: 'copy',
            onclick: () => run(() => writeClipboard(kit.questionsSheet(job(), groups)), 'Questions copied.'),
          }),
          button(stories.length ? `Your stories (${stories.length})` : 'Write your stories', {
            icon: 'star',
            onclick: () => openSheet('stories'),
          }),
        ),
      ),
      section(
        'Put it in your calendar',
        dates.map(({ label, event }) => dateRow(label, event)),
        h(
          'div',
          { class: 't-bar' },
          h('label', { class: 't-search t-grow' }, when),
          button('Add interview', {
            icon: 'calendar',
            onclick: () => {
              const start = new Date(when.value);
              if (!when.value || Number.isNaN(start.getTime())) {
                setStatus('Choose the date and time first.', 'warn');
                when.focus();
                return;
              }
              if (start.getTime() < Date.now()) {
                setStatus('That time has passed. Choose a later one.', 'warn');
                when.focus();
                return;
              }
              const event = kit.calendarEvent({ title: `Interview: ${what}`, start, url: kit.jobUrl(job()) });
              download('interview.ics', kit.calendarFile([event]), 'text/calendar');
            },
          }),
        ),
      ),
    );
  }

  // ---------------------------------------------------------------- Shared

  const SECTIONS = [
    {
      id: 'brief',
      shown: () => !brief.empty || flags.check.length + flags.good.length + flags.yours.length + flags.note.length > 0,
      pill: () => {
        const summary = kit.flagsSummary(flags);
        return [summary.label, summary.tone];
      },
      mark: () => JSON.stringify([prefs()?.words]),
      draw: drawBrief,
    },
    {
      id: 'record',
      shown: () => Boolean(api.tools()?.record),
      pill: () => {
        const { record } = api.tools();
        return [record.label, record.reposted || record.level === 'old' ? 'warn' : ''];
      },
      mark: () => JSON.stringify([api.tools().record.lines, api.tools().copy?.savedAt]),
      draw: drawRecord,
    },
    {
      id: 'people',
      shown: () => Boolean(job().company),
      pill: () => ['', ''],
      mark: () => JSON.stringify([prefs()?.school]),
      draw: drawPeople,
    },
    {
      id: 'prep',
      shown: () => Boolean(api.tools()?.checklist),
      pill: () => [api.tools().checklist.label, api.tools().checklist.done === api.tools().checklist.total ? 'good' : ''],
      mark: () => JSON.stringify([api.tools().checklist, api.tools().stories.length]),
      draw: drawPrep,
    },
  ];

  /** Redraws a section only when what it shows has changed, and keeps the cursor where it was. */
  function render() {
    const now = job();
    const ready = Boolean(now && api.tools());
    if (sameJob() !== lastJob) {
      lastJob = sameJob();
      chosenTime = '';
      who = { name: '', domain: '' };
    }
    if (ready) {
      brief = kit.postingBrief(now);
      flags = kit.postingFlags(now, { words: prefs().words });
    }
    for (const part of SECTIONS) {
      const card = $(`${part.id}Card`);
      const shown = ready && part.shown();
      card.hidden = !shown;
      if (!shown) {
        drawn[part.id] = '';
        continue;
      }
      const [text, tone] = part.pill();
      const pill = $(`${part.id}Summary`);
      pill.textContent = text;
      pill.className = `pill ${tone}`.trim();
      const mark = `${sameJob()}|${part.mark()}`;
      if (drawn[part.id] === mark) continue;
      drawn[part.id] = mark;
      const body = $(`${part.id}Body`);
      const focused = body.contains(document.activeElement) ? document.activeElement.id : '';
      part.draw(body);
      if (focused) document.getElementById(focused)?.focus();
    }
  }

  const summary = () => (flags && job() ? kit.flagsSummary(flags) : { label: '', tone: '' });

  return { render, summary };
};
