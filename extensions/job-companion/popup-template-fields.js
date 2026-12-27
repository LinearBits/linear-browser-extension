// The parts of an open template: one field, with ready answers under it and where its
// value came from, and the line about the text box on the page.
globalThis.LinearJobPopupTemplateFields = function createPopupTemplateFields(api, profile) {
  const { extensionApi, kit, requestOrigins, run, send, ui } = api;
  const { h, button, field, plural, toggle } = ui;
  const MAX_PICKS = 6;
  const INPUT_TYPES = { date: 'date', email: 'email', phone: 'tel', url: 'url' };

  const fromWhere = ({ key }, { origin }) => {
    if (origin === 'remembered') return 'From last time';
    if (origin !== 'context') return '';
    return /^(?:my[A-Z]|name$|firstName$)/.test(key) ? 'From your profile' : 'From this job';
  };

  function controlFor({ key, type, placeholder, options = [] }, value) {
    let control;
    if (type === 'choice') {
      control = h(
        'select',
        {},
        !value && h('option', { value: '', text: 'Choose one' }),
        options.map((option) =>
          h('option', { value: option.value, text: option.label || option.value }),
        ),
      );
      control.value = value;
    } else if (type === 'longText') {
      control = h('textarea', { rows: 3, placeholder: placeholder || '', value });
    } else {
      control = h('input', {
        type: INPUT_TYPES[type] || 'text',
        autocomplete: 'off',
        ...(type === 'date' ? {} : { placeholder: placeholder || '' }),
        value,
      });
    }
    control.dataset.key = key;
    return control;
  }

  /** One question of the form, with its ready answers under it. */
  function question(variable, answer, onChange, job) {
    const { label, type, optional, help } = variable;
    if (type === 'toggle') {
      const on = !['', 'false'].includes(answer.value);
      return { node: toggle(label, on, (next) => onChange(String(next)), help), focus: () => {} };
    }
    const note = h('span', { class: 'tpl-note' });
    const setNote = (text, tone = '') => {
      note.textContent = text;
      note.dataset.tone = tone;
    };
    const control = controlFor(variable, answer.value);
    const change = () => {
      onChange(control.value);
      setNote('');
    };
    control.addEventListener(type === 'choice' ? 'change' : 'input', change);
    control.addEventListener('blur', () => {
      const problem = control.value.trim() ? kit.templateValueProblem(variable, control.value) : '';
      if (problem) setNote(problem, 'warn');
    });
    const picks =
      type === 'choice'
        ? []
        : kit
            .templateQuickPicks(variable, { job, profile: profile() })
            .filter(({ value }) => value !== answer.value)
            .slice(0, MAX_PICKS);
    setNote(help || fromWhere(variable, answer));
    return {
      node: h(
        'div',
        { class: 'tpl-field' },
        field(optional && type !== 'choice' ? `${label} (optional)` : label, control),
        picks.length
          ? h(
              'div',
              {
                class: 'tpl-picks',
                role: 'group',
                'aria-label': `Ready answers for ${label.toLowerCase()}`,
              },
              picks.map((pick) =>
                h('button', {
                  type: 'button',
                  class: 't-chip',
                  text: pick.label,
                  onclick: () => {
                    control.value = pick.value;
                    change();
                  },
                }),
              ),
            )
          : null,
        note,
      ),
      focus: () => control.focus(),
    };
  }

  /** Whether the text can be typed into the page, and what to do when it cannot. */
  function pageBox(onLook) {
    const words = h('p', { class: 'tpl-note' });
    const act = button('Check again', { cls: 'btn btn-xs', hidden: true, onclick: () => next() });
    const node = h('div', { class: 'tpl-where' }, words, act);
    let box = null;
    let closed = false;
    let asked = false;
    let turn = 0;
    let next = () => look();

    async function look() {
      turn += 1;
      const mine = turn;
      const found = await Promise.resolve(send('tools:readField')).catch(() => null);
      if (mine !== turn) return;
      box = found?.field || null;
      closed = Boolean(found?.noAccess);
      if (!closed) asked = false;
      onLook();
    }

    /** Asks for this one site, as Rescan does. Chrome wants the question inside a click. */
    async function allow() {
      const granted = await run(async () => {
        const [tab] = await extensionApi.tabs.query({ active: true, currentWindow: true });
        return requestOrigins([tab?.url]);
      });
      if (!granted) return;
      asked = true;
      await look();
    }

    function draw(length) {
      const room = box?.max ? Math.max(0, box.max - box.used) : null;
      words.dataset.tone = room !== null && length > room ? 'warn' : '';
      act.hidden = Boolean(box) || (closed && asked);
      act.querySelector('span').textContent = closed ? 'Allow this site' : 'Check again';
      next = closed ? allow : look;
      if (closed) {
        words.textContent = asked
          ? 'Chrome lets no extension type into this page. Copy the text instead.'
          : 'Companion needs your permission to type into this page.';
      } else if (!box) {
        words.textContent = 'To type it into the page, click a text box there first.';
      } else {
        words.textContent =
          room === null
            ? ''
            : `The text box on the page has room for ${plural(room, 'character')}.`;
      }
      node.hidden = !words.textContent && act.hidden;
    }

    return { node, found: () => Boolean(box), look, draw };
  }

  return { question, pageBox };
};
