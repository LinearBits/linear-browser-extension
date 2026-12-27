// The Templates sheet: find one, fill it in from the open job and your profile,
// read it, then copy it or type it into the page. The editor for your own is in
// popup-template-editor.js. A gap is always marked, named and easy to reach.
// The side panel outlives the tab it was opened on, so an open template stays with
// the job it was opened for: what is copied is what the preview shows.
globalThis.LinearJobPopupTemplates = function createPopupTemplates(api) {
  const { kit, state, send, ui, run, setStatus, writeClipboard } = api;
  const { h, button, iconButton, empty, row, pill, plural, put } = ui;
  const { question, pageBox } = globalThis.LinearJobPopupTemplateFields(
    api,
    () => state.bootstrap?.profileSummary,
  );
  const groupLabels = Object.fromEntries(kit.TEMPLATE_GROUPS.map(({ id, label }) => [id, label]));
  // What was typed stays while the popup is open, so looking around loses nothing. It is kept
  // for one job and one template: a name typed for one company must not reach another.
  const kept = new Map();
  let view = 'all';
  let query = '';
  let shownJob = null;
  let onJobChange = () => {};

  const profile = () => state.bootstrap?.profileSummary;
  const shelf = () => kit.normalizeShelf(api.tools()?.templates);
  const mine = () => (api.tools()?.snippets || []).map(kit.asTemplate);
  const drafts = () => kit.jobDrafts(api.job(), profile());
  const all = () => [...drafts(), ...mine(), ...kit.templateLibrary()];
  const jobKey = (job) => (job ? kit.jobUrl(job) || `${job.title || ''}|${job.company || ''}` : '');
  const jobName = (job) => [job.title, job.company].filter(Boolean).join(' at ') || 'another job';
  /** The job on the tab now, with the values it gives. */
  const setting = () => {
    const job = api.job();
    return { job, key: jobKey(job), context: kit.templateContext(job, profile()) };
  };
  const draftFor = (template, at) => {
    const key = `${at.key}\n${template.id}`;
    if (!kept.has(key)) kept.set(key, { values: {}, edited: null });
    return kept.get(key);
  };
  const editor = globalThis.LinearJobPopupTemplateEditor(api, {
    setting,
    done: (body, template, at) => (template ? use(body, template, at) : gallery(body)),
  });

  /** Called whenever the popup draws the job: tells the open screen when it is another one. */
  function jobChanged() {
    const key = jobKey(api.job());
    if (key === shownJob) return;
    shownJob = key;
    onJobChange();
  }

  async function setShelf(change) {
    const result = await run(() => send('tools:setShelf', change));
    if (result?.templates) api.patch({ templates: result.templates });
    return Boolean(result);
  }

  /** The template with everything known put in: what to show, copy and remember. */
  function finish(template, at, typed = draftFor(template, at).values) {
    const variables = kit.templateVariables(template);
    const resolved = kit.resolveTemplateValues({
      variables,
      typed,
      context: at.context,
      remembered: shelf().remembered,
    });
    const values = kit.plainValues(resolved);
    const { text, missing } = kit.fillTemplate(template.text, values, { variables });
    return { variables, resolved, values, ...checked(text, missing) };
  }

  /** Finished text and what is still open in it, also when the gap was written by hand. */
  function checked(text, missing = []) {
    const left = missing.length ? '' : kit.unfinishedField(text);
    return { text: text.trim(), missing: left ? [left] : missing };
  }

  /** Notes the use, with the answers that stay true about the person: a sign-off, a notice period. */
  function used(template, { variables = [], resolved = {} }) {
    const remembered = Object.fromEntries(
      variables
        .filter(({ key, remember }) => remember && resolved[key]?.origin === 'typed')
        .map(({ key }) => [key, resolved[key].value]),
    );
    return setShelf({ used: template.id, remembered });
  }

  function overBy(template, text) {
    const max = kit.TEMPLATE_LIMITS[template.limit]?.max;
    return max ? Math.max(0, kit.charCount(text) - max) : 0;
  }

  async function copy(template, result) {
    // A clipboard the browser refuses is said out loud, and nothing is claimed as copied.
    if (!(await run(() => writeClipboard(result.text).then(() => true)))) return;
    const over = overBy(template, result.text);
    if (result.missing.length) {
      setStatus(`Copied. Still to fill in: ${result.missing.join(', ')}.`, 'warn');
    } else if (over) {
      setStatus(`Copied. It is ${plural(over, 'character')} over the limit.`, 'warn');
    } else setStatus('Copied.', 'ok');
    await used(template, result);
  }

  const canStar = ({ id }) => !id.startsWith('job-');
  const starButton = (template, redraw) => {
    const on = shelf().starred.includes(template.id);
    return iconButton('star', `Star ${template.title}`, {
      class: 'icon-btn tpl-star',
      'aria-pressed': String(on),
      onclick: async () => {
        if (await setShelf({ star: { id: template.id, on: !on } })) redraw(template.id);
      },
    });
  };

  // ---------------------------------------------------------------- Finding one

  function sections() {
    const { starred, recent } = shelf();
    const items = all();
    const named = (ids) => ids.map((id) => items.find((item) => item.id === id)).filter(Boolean);
    if (query.trim() || view !== 'all') {
      const scopes = {
        all: () => items,
        job: drafts,
        starred: () => named(starred),
        recent: () => named(recent),
        mine,
      };
      const shown = scopes[view]?.() || items.filter(({ group }) => group === view);
      return [['', kit.searchTemplates(shown, query)]];
    }
    return [
      ['Starred', named(starred)],
      ['For this job', drafts()],
      ['Yours', mine()],
      ...kit.TEMPLATE_GROUPS.map(({ id, label }) => [
        label,
        kit.templateLibrary().filter(({ group }) => group === id),
      ]),
    ].filter(([, list]) => list.length);
  }

  function nothing() {
    if (query.trim()) {
      return empty('search', 'No template has those words', 'Try fewer words, or write your own.');
    }
    if (view === 'starred') {
      return empty(
        'star',
        'Nothing starred yet',
        'Star a template to keep it here and in the right-click menu.',
      );
    }
    if (view === 'recent') {
      return empty('clock', 'Nothing used yet', 'Templates you copy or insert show here.');
    }
    return empty(
      'text',
      'You have no templates of your own',
      'Write one, or select text on any page, right-click it and choose “Save Selection as a Template”.',
    );
  }

  function gallery(body, arg) {
    if (arg?.id) {
      const template = all().find(({ id }) => id === arg.id);
      if (template) return use(body, template);
    }
    if (arg?.text !== undefined) return editor.open(body, { seed: { text: arg.text } });
    if (arg?.view) [view, query] = [arg.view, ''];
    const list = h('div', { class: 'tpl-sections' });
    const count = h('p', { class: 'tpl-note', role: 'status' });

    function item(template) {
      const node = row({
        title: template.title,
        meta: template.own ? template.text.replace(/\s+/g, ' ').slice(0, 90) : template.when,
        onOpen: () => use(body, template),
        actions: [
          template.own && pill('Yours'),
          iconButton('copy', `Copy ${template.title}`, {
            onclick: () => {
              const at = setting();
              // Without a job there is no telling whom earlier answers were for: show them first.
              const result = finish(template, at, at.key ? undefined : {});
              if (!result.missing.length) return copy(template, result);
              use(body, template, at);
              setStatus(`Fill in: ${result.missing.join(', ')}.`, 'warn');
              return null;
            },
          }),
          canStar(template) &&
            starButton(template, (id) => {
              draw();
              [...list.querySelectorAll('[data-template]')]
                .find((other) => other.dataset.template === id)
                ?.querySelector('.tpl-star')
                ?.focus();
            }),
        ],
      });
      node.dataset.template = template.id;
      return node;
    }

    function draw() {
      const jobless = !drafts().length;
      if (jobless && view === 'job') view = 'all';
      const parts = sections();
      const total = parts.reduce((sum, [, items]) => sum + items.length, 0);
      for (const chip of chips.children) {
        chip.setAttribute('aria-pressed', String(chip.dataset.view === view));
        if (chip.dataset.view === 'job') chip.hidden = jobless;
      }
      count.textContent = query.trim() ? `${plural(total, 'template')} found` : '';
      put(
        list,
        total
          ? parts.map(([title, items]) =>
              h(
                'section',
                {},
                title && h('h3', { class: 'tpl-head', text: title }),
                h('ul', { class: 't-list', 'aria-label': title || 'Templates' }, items.map(item)),
              ),
            )
          : nothing(),
      );
    }

    const views = [
      ['all', 'All'],
      ['starred', 'Starred'],
      ['recent', 'Recent'],
      ['mine', 'Yours'],
      ['job', 'This job'],
      ...Object.entries(groupLabels),
    ];
    if (!views.some(([id]) => id === view)) view = 'all';
    const chips = h(
      'div',
      { class: 'tpl-views', role: 'group', 'aria-label': 'Which templates to show' },
      views.map(([id, label]) =>
        h('button', {
          type: 'button',
          class: 't-chip',
          dataset: { view: id },
          text: label,
          onclick: () => {
            view = id;
            draw();
          },
        }),
      ),
    );
    const search = h('input', {
      type: 'search',
      placeholder: 'Search, like “thank you” or “pay”',
      'aria-label': 'Search templates',
      autocomplete: 'off',
      value: query,
      oninput: () => {
        query = search.value;
        draw();
      },
    });
    put(
      body,
      h(
        'div',
        { class: 't-bar' },
        h('label', { class: 't-search t-grow' }, ui.icon('search'), search),
        button('New', {
          icon: 'plus',
          cls: 'btn btn-sm btn-primary',
          onclick: () => editor.open(body, {}),
        }),
      ),
      chips,
      count,
      list,
      h('p', {
        class: 'tpl-note',
        text: 'Yours stay in this browser. Right-click a text box on any page to insert one.',
      }),
    );
    draw();
    onJobChange = () => {
      if (list.isConnected) draw();
    };
    chips
      .querySelector('[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    return null;
  }

  // ---------------------------------------------------------------- Using one

  function use(body, template, at = setting()) {
    const draft = draftFor(template, at);
    const limit = kit.TEMPLATE_LIMITS[template.limit];
    const saved = (api.tools()?.snippets || []).find(({ id }) => id === template.id);
    const questions = new Map();
    let made = finish(template, at);
    const preview = h('div', { class: 't-preview tpl-preview', 'aria-label': 'How it reads' });
    const count = h('p', { class: 'tpl-note' });
    const moved = h('div', { class: 'tpl-moved', role: 'status', hidden: true });
    const insert = button('Insert', { icon: 'pencil', hidden: true, onclick: insertIt });
    const page = pageBox(() => {
      insert.hidden = !page.found();
      drawCount();
    });
    const redraw = () => use(body, template, at);
    const setEdited = (text) => {
      draft.edited = text;
      redraw();
    };

    /** The text as it stands: from the fields, or as the person changed it by hand. */
    const result = () => {
      if (draft.edited === null) return made;
      const left = [...draft.edited.matchAll(/\[\[([^\]\n]+)\]\]/g)].map(([, name]) => name);
      return { ...made, ...checked(draft.edited, [...new Set(left)]) };
    };

    function drawCount() {
      const { text } = result();
      const length = kit.charCount(text);
      const over = overBy(template, text);
      count.dataset.tone = over ? 'warn' : '';
      count.textContent = limit
        ? `${length.toLocaleString()} of ${limit.max.toLocaleString()} characters${over ? `, ${over.toLocaleString()} too many` : ''}. ${limit.where}.`
        : plural(length, 'character');
      page.draw(text.length);
    }

    /** Another job on the tab changes nothing here until the person asks for it. */
    function drawMoved() {
      const now = api.job();
      moved.hidden = !now || jobKey(now) === at.key;
      const still = at.job ? `is still for ${jobName(at.job)}` : 'was filled in without a job';
      put(
        moved,
        !moved.hidden && [
          h('span', { text: `This tab now shows ${jobName(now)}. The text here ${still}.` }),
          button('Fill it in for this job', { cls: 'btn btn-xs', onclick: refill }),
        ],
      );
    }

    function refill() {
      const next = all().find(({ id }) => id === template.id);
      if (!next) {
        gallery(body);
        return;
      }
      use(body, next);
      setStatus(`Filled in for ${jobName(api.job())}.`, 'ok', {
        action: { label: 'Undo', run: redraw },
      });
    }

    function drawPreview() {
      made = finish(template, at);
      const { variables, values } = made;
      put(
        preview,
        kit.templateSegments(template.text, values, { variables }).map(({ kind, key, text }) => {
          if (kind === 'text') return document.createTextNode(text);
          if (kind === 'value') return h('mark', { class: 'tpl-value', text });
          return h('button', {
            type: 'button',
            class: 'tpl-gap',
            text: text.slice(2, -2),
            title: 'Fill this in',
            onclick: () => questions.get(key)?.focus(),
          });
        }),
      );
      drawCount();
    }

    async function insertIt() {
      const ready = result();
      if (ready.missing.length) {
        const gap = ready.variables.find(({ label }) => ready.missing.includes(label));
        questions.get(gap?.key)?.focus();
        setStatus(`Fill in first: ${ready.missing.join(', ')}.`, 'warn');
        return;
      }
      const done = await run(() => send('tools:insertText', { text: ready.text }));
      if (!done) return;
      if (done.inserted) {
        setStatus('Typed into the page. Read it once more before you send it.', 'ok');
        await used(template, ready);
        return;
      }
      await copy(template, ready);
      setStatus(
        done.noAccess
          ? 'Companion may not type into this page yet, so it was copied.'
          : 'No text box is chosen on the page, so it was copied.',
        'warn',
      );
      page.look();
    }

    function fields() {
      const { variables, resolved } = made;
      const startOver = button('Start over', {
        cls: 'btn btn-sm btn-ghost',
        hidden: !Object.keys(draft.values).length,
        onclick: () => {
          const before = draft.values;
          draft.values = {};
          redraw();
          setStatus('Cleared what you typed.', 'ok', {
            action: {
              label: 'Undo',
              run: () => {
                draft.values = before;
                redraw();
              },
            },
          });
        },
      });
      // What only the person knows comes first; what is already filled in follows.
      const given = kit.resolveTemplateValues({
        variables,
        context: at.context,
        remembered: shelf().remembered,
      });
      const inOrder = [
        ...variables.filter(({ key }) => !given[key].value),
        ...variables.filter(({ key }) => given[key].value),
      ];
      const asked = inOrder.map((variable) => {
        const answer = (value) => {
          draft.values[variable.key] = value;
          startOver.hidden = false;
          drawPreview();
        };
        const asking = question(variable, resolved[variable.key], answer, at.job);
        questions.set(variable.key, asking);
        return asking.node;
      });
      return [
        preview,
        count,
        asked.length ? [h('div', { class: 't-form tpl-form' }, asked), startOver] : [],
      ];
    }

    const words = () => {
      const area = h('textarea', {
        rows: 10,
        'aria-label': 'The finished text',
        value: draft.edited,
        oninput: () => {
          draft.edited = area.value;
          drawCount();
        },
      });
      return area;
    };

    const byHand = () => [
      button('Save as a template', {
        onclick: () =>
          editor.open(body, {
            at,
            seed: {
              name: `${template.title.slice(0, 50)} (mine)`,
              text: draft.edited,
              group: template.group,
            },
          }),
      }),
      button('Back to the fields', {
        cls: 'btn btn-sm btn-ghost',
        onclick: () => {
          const before = draft.edited;
          setEdited(null);
          setStatus('Your edited text was put away.', 'ok', {
            action: { label: 'Bring it back', run: () => setEdited(before) },
          });
        },
      }),
    ];

    const makeMine = () =>
      editor.open(body, {
        at,
        seed: {
          name: template.title.slice(0, 60),
          text: template.text,
          group: template.group,
          variables: template.variables,
          basedOn: template.id,
        },
      });

    put(
      body,
      h(
        'div',
        { class: 't-bar' },
        button('All templates', {
          icon: 'list',
          cls: 'btn btn-sm btn-ghost',
          onclick: () => gallery(body),
        }),
        h('span', { class: 't-grow' }),
        saved
          ? button('Edit', {
              icon: 'pencil',
              onclick: () => editor.open(body, { item: saved, at }),
            })
          : button('Make it mine', {
              icon: 'copy',
              title: 'Copy this template and change the words',
              onclick: makeMine,
            }),
        canStar(template) && starButton(template, redraw),
      ),
      moved,
      h('h3', { class: 'tpl-title', text: template.title }),
      template.when && h('p', { class: 'tpl-note', text: `${template.when}.` }),
      draft.edited === null ? fields() : [words(), count],
      page.node,
      h(
        'div',
        { class: 't-bar tpl-actions' },
        button('Copy', {
          icon: 'copy',
          cls: 'btn btn-sm btn-primary',
          onclick: () => copy(template, result()),
        }),
        insert,
        draft.edited === null
          ? button('Edit the words', {
              cls: 'btn btn-sm btn-ghost',
              onclick: () => setEdited(made.text),
            })
          : byHand(),
      ),
    );
    if (draft.edited === null) drawPreview();
    else drawCount();
    body.scrollTop = 0;
    drawMoved();
    page.look();
    onJobChange = () => {
      if (!moved.isConnected) return;
      drawMoved();
      page.look();
    };
    return null;
  }

  /** The palette's shortcuts: one for each kind of template. */
  const commands = () =>
    kit.TEMPLATE_GROUPS.map(({ id, label }) => ({
      label: `Templates: ${label}`,
      kbd: 'Templates',
      run: () => api.openSheet('snippets', { view: id }),
    }));

  return { gallery, commands, jobChanged };
};
