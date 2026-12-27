// Interview stories and application checklists, each with ready ones to start
// from: a theme with its gaps marked, or a set of steps for a kind of job.
globalThis.LinearJobPopupStarters = function createPopupStarters(api) {
  const { kit, send, ui, run, setStatus, writeClipboard } = api;
  const { h, button, iconButton, row, field, section, pill, plural, put, submit } = ui;
  const GAP = /\[\[[^\]\n]+\]\]/g;
  const PARTS = [
    { name: 'title', label: 'What it shows', hint: 'Turned around a late project', max: 100 },
    {
      name: 'situation',
      label: 'Situation',
      rows: 3,
      max: 600,
      hint: 'Where were you, and what was going on?',
    },
    { name: 'task', label: 'Task', rows: 3, max: 600, hint: 'What was yours to do?' },
    { name: 'action', label: 'Action', rows: 4, max: 900, hint: 'What did you do, step by step?' },
    {
      name: 'result',
      label: 'Result',
      rows: 3,
      max: 600,
      hint: 'What changed? Use a number if you can.',
    },
  ];
  const gapsIn = (text) => (text.match(GAP) || []).length;

  // ---------------------------------------------------------------- Stories

  const savedStories = () => api.tools()?.stories || [];

  async function saveStories(list, message, action) {
    const result = await run(() => send('tools:saveStories', { stories: list }));
    if (!result?.stories) return false;
    api.patch({ stories: result.stories });
    setStatus(message, 'ok', action ? { action } : {});
    return true;
  }

  async function copyStory(story) {
    const text = kit.storyText(story);
    const left = gapsIn(text);
    await writeClipboard(text);
    setStatus(
      left ? `Copied with ${plural(left, 'detail')} still to fill in.` : 'Copied.',
      left ? 'warn' : 'ok',
    );
  }

  function stories(body) {
    const items = savedStories();
    put(
      body,
      h(
        'div',
        { class: 't-bar' },
        h('span', {
          class: 't-note t-grow',
          text: 'Five or six good stories answer most interview questions.',
        }),
        button('New story', {
          icon: 'plus',
          cls: 'btn btn-sm btn-primary',
          onclick: () => editStory(body, null),
        }),
      ),
      items.length
        ? h(
            'ul',
            { class: 't-list', 'aria-label': 'Your stories' },
            items.map((story) =>
              row({
                title: story.title,
                meta: story.result || story.situation,
                onOpen: () => editStory(body, story),
                actions: [
                  iconButton('copy', 'Copy', { onclick: () => copyStory(story) }),
                  iconButton('pencil', 'Edit', { onclick: () => editStory(body, story) }),
                ],
              }),
            ),
          )
        : null,
      section(
        'Start from a question they ask',
        h('p', {
          class: 'tpl-note',
          text: 'Each one opens with the first words written. Your own details are marked for you to fill in.',
        }),
        h(
          'ul',
          { class: 't-list', 'aria-label': 'Story starters' },
          kit.STORY_THEMES.map((theme) =>
            row({
              title: theme.asks,
              meta: theme.title,
              onOpen: () => editStory(body, null, theme),
            }),
          ),
        ),
      ),
    );
  }

  function editStory(body, story, theme = null) {
    const start = story || theme || {};
    const controls = Object.fromEntries(
      PARTS.map(({ name, rows, hint, max }) => [
        name,
        h(rows ? 'textarea' : 'input', {
          ...(rows ? { rows } : { type: 'text' }),
          maxLength: max,
          placeholder: hint,
          value: start[name] || '',
        }),
      ]),
    );
    const areas = PARTS.filter(({ rows }) => rows).map(({ name }) => controls[name]);
    const left = h('span', { class: 'tpl-note t-grow', role: 'status' });
    const next = button('Next detail', { onclick: () => nextGap() });
    let last = { area: areas[0], at: 0 };

    /** Selects the next marked detail, so typing replaces it. */
    function nextGap() {
      const from = areas.indexOf(last.area);
      for (let step = 0; step <= areas.length; step += 1) {
        const area = areas[(from + step) % areas.length];
        const after = step === 0 ? last.at : 0;
        const match = [...area.value.matchAll(GAP)].find(({ index }) => index >= after);
        if (!match) continue;
        last = { area, at: match.index + 1 };
        area.focus();
        area.setSelectionRange?.(match.index, match.index + match[0].length);
        return;
      }
    }

    function count() {
      const total = areas.reduce((sum, area) => sum + gapsIn(area.value), 0);
      left.textContent = total ? `${plural(total, 'detail')} in [[ ]] left to fill in.` : '';
      next.hidden = !total;
    }
    for (const area of areas) area.addEventListener('input', count);

    async function submitStory(event) {
      event.preventDefault();
      const made = {
        id: story?.id || `stories-${Date.now().toString(36)}`,
        ...Object.fromEntries(
          Object.entries(controls).map(([name, node]) => [name, node.value.trim()]),
        ),
      };
      if (!made.title) {
        controls.title.focus();
        return;
      }
      const rest = savedStories().filter(({ id }) => id !== made.id);
      if (await saveStories([made, ...rest], 'Saved.')) stories(body);
    }

    async function removeStory() {
      const before = savedStories();
      const undo = {
        label: 'Undo',
        run: async () => {
          if (await saveStories(before, 'Brought back.')) stories(body);
        },
      };
      const others = before.filter(({ id }) => id !== story.id);
      if (await saveStories(others, `Deleted “${story.title}”.`, undo)) stories(body);
    }

    put(
      body,
      h(
        'form',
        { class: 't-form', onsubmit: submitStory },
        theme && h('p', { class: 'tpl-note', text: `They ask: “${theme.asks}”` }),
        PARTS.map(({ name, label }) => field(label, controls[name])),
        h('div', { class: 't-bar' }, left, next),
        h(
          'div',
          { class: 't-bar tpl-actions' },
          submit('Save', 'btn btn-primary btn-sm'),
          button('Cancel', { onclick: () => stories(body) }),
          h('span', { class: 't-grow' }),
          story && button('Delete', { cls: 'btn btn-sm btn-danger', onclick: removeStory }),
        ),
      ),
    );
    count();
    if (theme) nextGap();
    else controls.title.focus();
  }

  // ---------------------------------------------------------------- Checklists

  const prefs = () => kit.normalizeToolPrefs(api.tools()?.prefs);

  async function savePrefs(next, message, action) {
    const result = await run(() => send('tools:setPrefs', { prefs: next }));
    if (!result?.prefs) return false;
    api.patch({ prefs: result.prefs });
    setStatus(message, 'ok', action ? { action } : {});
    // The Role tab shows the steps with the company's name, which the background works out.
    api.refresh().catch(() => {});
    return true;
  }

  const linesOf = (area) =>
    area.value
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

  function checklist(body) {
    const { steps, checklists } = prefs();
    const change = async (next, message, undoable = true) => {
      const before = { steps, checklists };
      const undo = {
        label: 'Undo',
        run: async () => {
          if (await savePrefs(before, 'Brought back.')) checklist(body);
        },
      };
      if (await savePrefs(next, message, undoable ? undo : null)) checklist(body);
    };
    const area = h('textarea', {
      rows: 8,
      value: steps.join('\n'),
      'aria-label': 'Your steps, one on each line',
    });
    const name = h('input', {
      type: 'text',
      maxLength: 60,
      placeholder: 'Night shift jobs',
      'aria-label': 'Name for this checklist',
    });
    const now = steps.join('\n');
    const setRow = (set, remove) =>
      row({
        title: set.title,
        meta: set.about || plural(set.steps.length, 'step'),
        actions: [
          remove,
          set.steps.join('\n') === now
            ? pill('In use')
            : button('Use', {
                cls: 'btn btn-xs',
                'aria-label': `Use ${set.title}`,
                onclick: () =>
                  change({ steps: set.steps }, `“${set.title}” is your checklist now.`),
              }),
        ],
      });

    put(
      body,
      section(
        'Your steps for each job',
        h(
          'form',
          {
            class: 't-form',
            onsubmit: (event) => {
              event.preventDefault();
              return change({ steps: linesOf(area) }, 'Saved.');
            },
          },
          area,
          h('p', {
            class: 'tpl-note',
            text: 'One step on each line, up to 12. {{company}} becomes the company in the posting.',
          }),
          h('div', { class: 't-bar' }, submit('Save', 'btn btn-primary btn-sm')),
        ),
      ),
      section(
        'Keep these steps to use again',
        h(
          'form',
          {
            class: 't-bar',
            onsubmit: (event) => {
              event.preventDefault();
              const title = name.value.trim();
              if (!title) {
                name.focus();
                return null;
              }
              const set = { id: `list-${Date.now().toString(36)}`, title, steps: linesOf(area) };
              return change({ checklists: [set, ...checklists] }, `Kept “${title}”.`, false);
            },
          },
          h('label', { class: 't-search t-grow' }, name),
          submit('Keep'),
        ),
        checklists.length
          ? h(
              'ul',
              { class: 't-list', 'aria-label': 'Your checklists' },
              checklists.map((set) =>
                setRow(
                  set,
                  iconButton('trash', `Delete ${set.title}`, {
                    onclick: () =>
                      change(
                        { checklists: checklists.filter(({ id }) => id !== set.id) },
                        `Deleted “${set.title}”.`,
                      ),
                  }),
                ),
              ),
            )
          : null,
      ),
      section(
        'Ready checklists',
        h(
          'ul',
          { class: 't-list', 'aria-label': 'Ready checklists' },
          kit.CHECKLIST_SETS.map((set) => setRow(set)),
        ),
      ),
    );
  }

  return { stories, checklist };
};
