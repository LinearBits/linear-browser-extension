// Tools for the job on this page: its checklist, what the posting's wording
// means, who to reach at the company, and questions to practice. Each reads the
// posting Companion already holds; nothing here asks a server.
globalThis.LinearJobPopupToolsJob = function createJobTools(t) {
  const { el, icon, put, kit, state, send, setStatus, fail } = t;

  // ----------------------------------------------------------------- Checklist
  async function renderChecklist(body, sheet) {
    const key = t.jobKey();
    let { items } = await send('tools:getChecklist', { key });
    if (!sheet.isOpen()) return;

    const save = () =>
      send('tools:saveChecklist', { key, items, title: state.job?.title || '' }).catch(fail);
    const bar = el('span', { class: 'bar-fill' });
    const showProgress = () => {
      const { done, total, part } = kit.checklistProgress(items);
      bar.style.width = `${part * 100}%`;
      sheet.setMeta(total ? `${done} of ${total} done` : '');
    };

    function draw(focusNew = false) {
      const input = el('input', {
        type: 'text',
        maxLength: 120,
        placeholder: 'Add a step',
        'aria-label': 'Add a step',
      });
      put(
        body,
        el('div', { class: 'bar-track', 'aria-hidden': 'true' }, bar),
        el(
          'ul',
          { class: 'checklist' },
          ...items.map((item) =>
            el(
              'li',
              {},
              el(
                'label',
                { class: 'check' },
                el('input', {
                  type: 'checkbox',
                  checked: item.done,
                  on: {
                    change: (event) => {
                      item.done = event.target.checked;
                      showProgress();
                      save();
                    },
                  },
                }),
                el('span', { text: item.text }),
              ),
              el(
                'button',
                {
                  type: 'button',
                  class: 'icon-btn',
                  'aria-label': `Remove ${item.text}`,
                  title: 'Remove',
                  on: {
                    click: () => {
                      items = items.filter((other) => other !== item);
                      draw(true);
                      save();
                    },
                  },
                },
                icon('x'),
              ),
            ),
          ),
        ),
        el(
          'form',
          {
            class: 'tool-add',
            on: {
              submit: (event) => {
                event.preventDefault();
                const text = cleanText(input.value, 120);
                if (!text) return;
                items = [...items, { id: `step-${Date.now().toString(36)}`, text, done: false }];
                draw(true);
                save();
              },
            },
          },
          input,
          el('button', { type: 'submit', class: 'btn btn-sm', text: 'Add' }),
        ),
        el(
          'div',
          { class: 'btn-row' },
          el('button', {
            type: 'button',
            class: 'btn btn-xs',
            text: 'Use these steps for every job',
            on: {
              click: () =>
                send('tools:saveChecklistTemplate', { template: items.map(({ text }) => text) })
                  .then(() => setStatus('New jobs will start with these steps.', 'ok'))
                  .catch(fail),
            },
          }),
        ),
      );
      showProgress();
      if (focusNew) input.focus();
    }
    draw();
  }

  // ------------------------------------------------------------ Posting decoder
  const KIND_LABELS = { watch: 'Ask about', note: 'Note', good: 'Good sign' };
  const KIND_PILLS = { watch: 'warn', note: '', good: 'good' };

  function renderDecoder(body, sheet) {
    const job = state.job;
    const brief = kit.postingBrief(job);
    const found = kit.decodePosting(job);
    if (!brief.words) {
      put(
        body,
        el('p', {
          class: 'note',
          text: 'Companion has no text for this posting. Scan the page again from Home.',
        }),
      );
      return;
    }
    const asks = found.filter(({ kind }) => kind === 'watch').length;
    sheet.setMeta(asks ? `${asks} to ask about` : 'Nothing to flag');
    const facts = [
      `${brief.minutes} min read`,
      `${brief.words} words`,
      brief.years && `${brief.years.text} asked`,
      brief.degree &&
        `${brief.degree.level} degree${brief.degree.orExperience ? ' or experience' : ''}`,
    ].filter(Boolean);
    const notes = () =>
      [
        `${job.title}${job.company ? ` at ${job.company}` : ''}`,
        facts.join(' · '),
        brief.benefits.length
          ? `Benefits named: ${brief.benefits.map(({ label }) => label).join(', ')}`
          : '',
        brief.unsaid.length ? `Not stated: ${brief.unsaid.join(', ')}` : '',
        ...found.map(({ label, meaning }) => `${label}: ${meaning}`),
      ]
        .filter(Boolean)
        .join('\n');
    put(
      body,
      el(
        'div',
        { class: 'tool-facts' },
        ...facts.map((text) => el('span', { class: 'pill', text })),
      ),
      el('h3', { class: 'eyebrow', text: 'Benefits named' }),
      brief.benefits.length
        ? el(
            'div',
            { class: 'tool-facts' },
            ...brief.benefits.map(({ label }) => el('span', { class: 'pill good', text: label })),
          )
        : el('p', { class: 'note', text: 'The posting names no benefits.' }),
      brief.unsaid.length > 0 && el('h3', { class: 'eyebrow', text: 'Not stated' }),
      brief.unsaid.length > 0 &&
        el(
          'div',
          { class: 'tool-facts' },
          ...brief.unsaid.map((label) => el('span', { class: 'pill warn', text: label })),
        ),
      el('h3', { class: 'eyebrow', text: 'What the wording means' }),
      found.length
        ? el(
            'ul',
            { class: 'decoded' },
            ...found.map(({ kind, label, meaning, quote }) =>
              el(
                'li',
                { data: { kind } },
                el(
                  'div',
                  { class: 'row-between' },
                  el('strong', { text: label }),
                  el('span', { class: `pill ${KIND_PILLS[kind]}`.trim(), text: KIND_LABELS[kind] }),
                ),
                el('p', { text: meaning }),
                quote && el('q', { class: 'muted', text: quote }),
              ),
            ),
          )
        : el('p', {
            class: 'note',
            text: 'No stock phrases found. The posting is plainly written.',
          }),
      el(
        'div',
        { class: 'btn-row tool-foot' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-xs',
            on: { click: () => t.copy(notes(), 'Notes copied.') },
          },
          icon('copy'),
          'Copy as notes',
        ),
        el('span', { class: 'muted', text: 'Read by fixed rules in this browser. No AI.' }),
      ),
    );
  }

  // --------------------------------------------------------------------- People
  function linkRow({ label, description, url }) {
    return el(
      'button',
      { type: 'button', class: 'home-link', on: { click: () => t.openPage(url) } },
      icon('external'),
      el('span', { text: label }),
      description && el('span', { class: 'muted private', text: description }),
    );
  }

  function renderPeople(body) {
    const job = state.job;
    const company = cleanText(job.company, 80);
    const contacts = (Array.isArray(job.contacts) ? job.contacts : []).filter(
      (contact) => contact?.name || contact?.email,
    );
    const name = el('input', {
      type: 'text',
      maxLength: 80,
      autocomplete: 'off',
      placeholder: 'First and last name',
      value: contacts.find((contact) => contact.name && contact.name !== 'Hiring Team')?.name || '',
    });
    const domain = el('input', {
      type: 'text',
      maxLength: 120,
      autocomplete: 'off',
      spellcheck: false,
      placeholder: 'company.com',
      value: kit.companyDomain(job),
    });
    const guesses = el('ul', { class: 'guesses' });
    const drawGuesses = () => {
      const list = kit.emailGuesses(name.value, domain.value);
      guesses.replaceChildren(
        ...(list.length
          ? list.map(({ pattern, address }) =>
              el(
                'li',
                {},
                el('code', { class: 'private', text: address }),
                el('span', { class: 'muted', text: pattern }),
                el(
                  'button',
                  {
                    type: 'button',
                    class: 'icon-btn',
                    'aria-label': `Copy ${address}`,
                    title: 'Copy',
                    on: { click: () => t.copy(address, 'Address copied.') },
                  },
                  icon('copy'),
                ),
              ),
            )
          : [
              el('li', {
                class: 'muted',
                text: 'Type a name and the company’s domain to see the usual patterns.',
              }),
            ]),
      );
    };
    name.addEventListener('input', drawGuesses);
    domain.addEventListener('input', drawGuesses);

    const people = kit.buildPeopleSearchLinks(
      company,
      job.title,
      job.insights?.employmentTypes?.[0],
    );
    put(
      body,
      contacts.length > 0 && el('h3', { class: 'eyebrow', text: 'Named in the posting' }),
      contacts.length > 0 &&
        el(
          'ul',
          { class: 'guesses' },
          ...contacts.map((contact) =>
            el(
              'li',
              {},
              el('strong', { class: 'private', text: contact.name || contact.email }),
              el('span', { class: 'muted private', text: contact.email || contact.role || '' }),
              contact.email &&
                el(
                  'button',
                  {
                    type: 'button',
                    class: 'icon-btn',
                    'aria-label': `Copy ${contact.email}`,
                    title: 'Copy address',
                    on: { click: () => t.copy(contact.email, 'Address copied.') },
                  },
                  icon('copy'),
                ),
            ),
          ),
        ),
      el('h3', { class: 'eyebrow', text: 'Find people' }),
      people.length
        ? el('div', { class: 'tool-links' }, ...people.map(linkRow))
        : el('p', { class: 'note', text: 'The posting names no company to search for.' }),
      el('h3', { class: 'eyebrow', text: 'Likely address' }),
      el(
        'div',
        { class: 'field-grid' },
        el('label', { class: 'field' }, 'Their name', name),
        el('label', { class: 'field' }, 'Company domain', domain),
      ),
      guesses,
      el('p', {
        class: 'note',
        text: 'These are the usual patterns, not checked addresses. Companion looks nothing up.',
      }),
      company && el('h3', { class: 'eyebrow', text: 'Research the company' }),
      company &&
        el(
          'div',
          { class: 'btn-row' },
          ...kit
            .researchLinks(company)
            .map(({ label, url }) =>
              el('button', {
                type: 'button',
                class: 'btn btn-xs',
                text: label,
                on: { click: () => t.openPage(url) },
              }),
            ),
        ),
    );
    drawGuesses();
  }

  // --------------------------------------------------------- Practice questions
  function renderQuestions(body, sheet) {
    const job = state.job;
    const groups = kit.practiceQuestions(job);
    sheet.setMeta(`${groups.reduce((sum, { items }) => sum + items.length, 0)} questions`);
    put(
      body,
      ...groups.flatMap(({ group, items }) => [
        el('h3', { class: 'eyebrow', text: group }),
        el(
          'ol',
          { class: 'questions' },
          ...items.map((text) =>
            el(
              'li',
              {},
              el('span', { text }),
              el(
                'button',
                {
                  type: 'button',
                  class: 'icon-btn',
                  'aria-label': 'Copy this question',
                  title: 'Copy',
                  on: { click: () => t.copy(text, 'Question copied.') },
                },
                icon('copy'),
              ),
            ),
          ),
        ),
      ]),
      el(
        'div',
        { class: 'btn-row tool-foot' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-xs',
            on: { click: () => t.copy(kit.questionsAsText(job), 'All questions copied.') },
          },
          icon('copy'),
          'Copy all',
        ),
        el('span', {
          class: 'muted',
          text: 'Built from this posting’s title, skills and wording.',
        }),
      ),
    );
  }

  return [
    {
      id: 'checklist',
      icon: 'checks',
      title: 'Checklist',
      hint: 'Steps to apply',
      needsJob: true,
      render: renderChecklist,
    },
    {
      id: 'decoder',
      icon: 'decode',
      title: 'Posting decoder',
      hint: 'What it really says',
      needsJob: true,
      render: renderDecoder,
    },
    {
      id: 'people',
      icon: 'users',
      title: 'People',
      hint: 'Who to reach',
      needsJob: true,
      render: renderPeople,
    },
    {
      id: 'questions',
      icon: 'help',
      title: 'Questions',
      name: 'Practice questions',
      hint: 'From this posting',
      needsJob: true,
      render: renderQuestions,
    },
  ];
};
