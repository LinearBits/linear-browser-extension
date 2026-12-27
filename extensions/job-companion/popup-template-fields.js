// One field of a template: the right control for it, ready answers under it, and
// where its value came from.
globalThis.LinearJobPopupTemplateFields = function createPopupTemplateFields(api, profile) {
  const { kit, ui } = api;
  const { h, field, toggle } = ui;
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
  function question(variable, answer, onChange) {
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
            .templateQuickPicks(variable, { job: api.job(), profile: profile() })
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

  return { question };
};
