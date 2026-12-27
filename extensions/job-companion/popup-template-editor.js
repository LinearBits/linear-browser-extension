// Writing your own template: the words, the parts that fill themselves in, and
// how it reads for the open job. Pasted text can be turned into one by choosing
// which of its names, dates and amounts change next time.
globalThis.LinearJobPopupTemplateEditor = function createPopupTemplateEditor(
  api,
  { setting, done },
) {
  const { kit, send, ui, run, setStatus } = api;
  const { h, button, field, section, put, submit } = ui;
  const USUAL = ['company', 'role', 'contact', 'myName', 'mySkills', 'jobLink', 'signOff'];
  const KNOWN = [
    'company',
    'role',
    'contactName',
    'contact',
    'myName',
    'myEmail',
    'jobLink',
    'postedPay',
  ];

  const savedOnes = () => api.tools()?.snippets || [];

  async function save(snippets, message, action) {
    const result = await run(() => send('tools:saveSnippets', { snippets }));
    if (!result?.snippets) return null;
    api.patch({ snippets: result.snippets });
    setStatus(message, 'ok', action ? { action } : {});
    return result.snippets;
  }

  async function remove(body, item) {
    const before = savedOnes();
    const at = before.findIndex(({ id }) => id === item.id);
    const undo = {
      label: 'Undo',
      run: async () => {
        if (await save(savedOnes().toSpliced(at, 0, item), 'Brought back.')) done(body);
      },
    };
    const others = before.filter(({ id }) => id !== item.id);
    if (await save(others, `Deleted “${item.name}”.`, undo)) done(body);
  }

  /** Opens with a saved template (`item`), or with a start for a new one (`seed`). */
  function open(body, { item = null, seed = {}, at = setting() }) {
    const start = item || seed;
    let variables = [...(start.variables || [])];
    const name = h('input', {
      type: 'text',
      maxLength: 60,
      placeholder: 'Ask a former manager for a reference',
      value: start.name || '',
    });
    const group = h(
      'select',
      {},
      h('option', { value: '', text: 'Only in Yours' }),
      kit.TEMPLATE_GROUPS.map(({ id, label }) => h('option', { value: id, text: label })),
    );
    group.value = start.group || '';
    const text = h('textarea', {
      rows: 9,
      maxLength: kit.MAX_SNIPPET_TEXT,
      placeholder: 'Hi {{contact}},\n\nI saw the {{role}} role at {{company}}…',
      value: start.text || '',
    });
    const helper = h('div', { class: 'tpl-helper' });
    const preview = h('pre', { class: 't-preview', 'aria-label': 'How it reads for this job' });
    const problems = h('ul', { class: 'tpl-problems', role: 'status' });
    const inText = () => new Set(kit.templateReferences(text.value).map(({ key }) => key));

    /** Pasted text and new fields can pass the limit, and cutting would lose the ending. */
    const tooLong = () => {
      const [length, max] = [kit.charCount(text.value.trim()), kit.MAX_SNIPPET_TEXT];
      return length > max
        ? `A template takes up to ${max.toLocaleString()} characters, and this has ${length.toLocaleString()}. Shorten it to save it.`
        : '';
    };

    const insertAt = (words) => {
      const from = text.selectionStart ?? text.value.length;
      text.setRangeText?.(words, from, text.selectionEnd ?? from, 'end');
      text.focus();
      draw();
    };

    function accept(found) {
      const made = kit.templatizeText(text.value, found);
      const keys = new Set(made.variables.map(({ key }) => key));
      text.value = made.text;
      variables = [
        ...variables.filter(({ key }) => !keys.has(key)),
        ...made.variables.map((variable) => ({
          ...variable,
          label: kit.variableLabel(variable.key, variable.label),
          was: variable.placeholder,
        })),
      ];
      draw();
      text.focus();
    }

    function putBack({ key, was }) {
      text.value = text.value.replaceAll(`{{${key}}}`, () => was);
      variables = variables.filter((other) => other.key !== key);
      draw();
      text.focus();
    }

    const chip = (label, title, onclick) =>
      h('button', { type: 'button', class: 't-chip', text: label, title, onclick });

    function foundParts() {
      const known = at.context;
      const found = kit.suggestTemplateVariables(
        text.value,
        Object.fromEntries(KNOWN.map((key) => [key, known[key]])),
      );
      if (!found.length) return null;
      return section(
        'Found in your text',
        h('p', {
          class: 'tpl-note',
          text: 'Choose what changes next time. It becomes a field to fill in.',
        }),
        h(
          'div',
          { class: 't-chips' },
          found.map((part) =>
            chip(
              `${part.text.slice(0, 40)} → ${kit.variableLabel(part.key, part.label)}`,
              `Turn “${part.text}” into a field`,
              () => accept([part]),
            ),
          ),
          found.length > 1 &&
            chip('All of them', 'Turn all of these into fields', () => accept(found)),
        ),
      );
    }

    function turnedParts() {
      const used = inText();
      const turned = variables.filter(({ key, was }) => was && used.has(key));
      if (!turned.length) return null;
      return section(
        'Fields made from your words',
        h(
          'div',
          { class: 't-chips' },
          turned.map((variable) =>
            chip(
              `Put back “${variable.was.slice(0, 40)}”`,
              `Now a field: ${variable.label.toLowerCase()}`,
              () => putBack(variable),
            ),
          ),
        ),
      );
    }

    function draw() {
      const half = kit
        .templateSegments(text.value, {})
        .some(({ kind, text: words }) => kind === 'text' && /\{\{|\}\}/.test(words));
      put(
        problems,
        kit.templateProblems(text.value).map(({ message }) => h('li', { text: message })),
        half && h('li', { text: 'A field needs both {{ and }}, like {{company}}.' }),
        tooLong() && h('li', { text: tooLong() }),
      );
      const template = kit.asTemplate({ name: '', text: text.value, variables });
      const described = kit.templateVariables(template);
      const values = kit.resolveTemplateValues({ variables: described, context: at.context });
      const filled = kit.fillTemplate(text.value, kit.plainValues(values), {
        variables: described,
      });
      preview.textContent = filled.text.trim() || 'Your template shows here as it will read.';
      put(helper, foundParts(), turnedParts());
    }

    const detail = h('input', {
      type: 'text',
      maxLength: 40,
      placeholder: 'Start date',
      'aria-label': 'Name of your own field',
    });
    const addDetail = () => {
      const label = detail.value.replace(/[{}[\]|:"\n]/g, '').trim();
      if (!label) {
        detail.focus();
        return;
      }
      detail.value = '';
      insertAt(`{{${label}}}`);
    };
    detail.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      addDetail();
    });
    text.addEventListener('input', draw);

    async function submitForm(event) {
      event.preventDefault();
      const words = text.value.trim();
      if (!words) {
        text.focus();
        setStatus('Write the text first.', 'warn');
        return;
      }
      if (tooLong()) {
        text.focus();
        setStatus(tooLong(), 'warn');
        return;
      }
      const others = savedOnes();
      if (!item && others.length >= kit.MAX_SNIPPETS) {
        setStatus(
          `You have ${kit.MAX_SNIPPETS} templates, which is the most. Delete one first.`,
          'warn',
        );
        return;
      }
      const used = inText();
      const next = {
        id: item?.id || `mine-${Date.now().toString(36)}`,
        name: name.value.trim() || kit.templateName(words),
        text: words,
        group: group.value,
        variables: variables.filter(({ key }) => used.has(key)),
        basedOn: start.basedOn,
      };
      const kept = await save(
        item ? others.map((other) => (other.id === item.id ? next : other)) : [next, ...others],
        'Saved.',
      );
      const made = kept?.find(({ id }) => id === next.id);
      if (made) done(body, kit.asTemplate(made), at);
    }

    function cancel() {
      const changed = text.value !== (item?.text || '') || name.value !== (item?.name || '');
      const draft = { ...start, name: name.value, text: text.value, group: group.value, variables };
      done(body);
      if (!changed || !text.value.trim()) return;
      setStatus('Not saved.', 'warn', {
        action: {
          label: 'Bring it back',
          run: () =>
            open(body, { at, ...(item ? { item: { ...item, ...draft } } : { seed: draft }) }),
        },
      });
    }

    const example = (about, code) => h('li', {}, `${about}: `, h('code', { text: code }));
    put(
      body,
      h(
        'form',
        { class: 't-form', onsubmit: submitForm },
        h('div', { class: 't-two' }, field('Name', name), field('Show it with', group)),
        field('Text', text),
        problems,
        helper,
        section(
          'Add a field',
          h(
            'div',
            { class: 't-chips' },
            USUAL.map((key) =>
              chip(kit.variableLabel(key, key), `Adds {{${key}}}`, () => insertAt(`{{${key}}}`)),
            ),
          ),
          h(
            'div',
            { class: 't-bar' },
            h('label', { class: 't-search t-grow' }, detail),
            button('Add your own', { onclick: addDetail }),
          ),
          h(
            'details',
            { class: 'tpl-more' },
            h('summary', { text: 'More you can do' }),
            h(
              'ul',
              {},
              example('A word for when nothing is there', '{{contact | default: "there"}}'),
              example('A part that shows only when you fill it in', '{{#if notice}}…{{/if}}'),
              example('Only the first name', '{{myName | first}}'),
            ),
          ),
        ),
        section('How it reads now', preview),
        h(
          'div',
          { class: 't-bar tpl-actions' },
          submit('Save', 'btn btn-primary btn-sm'),
          button('Cancel', { onclick: cancel }),
          h('span', { class: 't-grow' }),
          item &&
            button('Delete', {
              cls: 'btn btn-sm btn-danger',
              onclick: () => remove(body, item),
            }),
        ),
      ),
    );
    draw();
    (start.name ? text : name).focus();
  }

  return { open };
};
