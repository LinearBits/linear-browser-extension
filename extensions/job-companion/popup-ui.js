// Small building blocks for the Tools tab and the Role tab's newer sections.
globalThis.LinearJobPopupUi = (() => {
  const SVG = 'http://www.w3.org/2000/svg';

  /** h('button', { class: 'btn', onclick }, 'Save') — text children are always text, never markup. */
  function h(tag, props, ...kids) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key === 'style') node.setAttribute('style', value);
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key in node && !key.startsWith('aria')) node[key] = value;
      else node.setAttribute(key, value === true ? '' : String(value));
    }
    node.append(...kids.flat(Infinity).filter((kid) => kid !== null && kid !== undefined && kid !== false));
    return node;
  }

  function icon(name, cls = 'i') {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', cls);
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG, 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }

  const button = (label, { icon: name, cls = 'btn btn-sm', ...props } = {}) =>
    h('button', { type: 'button', class: cls, ...props }, name && icon(name), label && h('span', { text: label }));

  const iconButton = (name, label, props = {}) =>
    h('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, ...props }, icon(name));

  const empty = (name, title, text, action) =>
    h(
      'div',
      { class: 't-empty' },
      h('span', { class: 't-empty-icon' }, icon(name)),
      h('strong', { text: title }),
      text && h('p', { class: 'muted', text }),
      action,
    );

  /** One line in a list: what it is, a quieter line under it, and its buttons. */
  function row({ title, meta, lead, href, onOpen, actions = [], tone = '' }) {
    const copy = h(
      href ? 'a' : onOpen ? 'button' : 'div',
      {
        class: 't-row-copy',
        ...(href ? { href, target: '_blank', rel: 'noopener noreferrer' } : {}),
        ...(onOpen ? { type: 'button', onclick: onOpen } : {}),
      },
      h('strong', { text: title }),
      meta && h('span', { class: 'muted', text: meta }),
    );
    return h('li', { class: `t-row ${tone}`.trim() }, lead, copy, h('span', { class: 't-row-actions' }, actions));
  }

  const field = (label, control, hint) =>
    h('label', { class: 'field' }, h('span', { text: label }), control, hint && h('span', { class: 'note', text: hint }));

  /** The same as a field, for a control that is not one input: a set of buttons, say. */
  const group = (label, control) => h('div', { class: 'field' }, h('span', { text: label }), control);

  const pill = (text, tone = '') => h('span', { class: `pill ${tone}`.trim(), text });

  const section = (title, ...kids) =>
    h('section', { class: 't-block' }, title && h('h3', { class: 'eyebrow', text: title }), kids);

  /** A switch that reads On or Off, the same control the settings use. */
  function toggle(label, on, onChange, hint) {
    const id = `t-${Math.random().toString(36).slice(2, 9)}`;
    const control = h('button', {
      type: 'button',
      class: 'switch',
      role: 'switch',
      'aria-checked': String(Boolean(on)),
      'aria-labelledby': id,
      text: on ? 'On' : 'Off',
      onclick: async () => {
        const next = control.getAttribute('aria-checked') !== 'true';
        show(next);
        // The switch goes back when the change could not be saved.
        if ((await onChange(next)) === false) show(!next);
      },
    });
    const show = (value) => {
      control.setAttribute('aria-checked', String(value));
      control.textContent = value ? 'On' : 'Off';
    };
    return h(
      'div',
      { class: 'setting-row' },
      h('div', {}, h('strong', { id, text: label }), hint && h('span', { class: 'muted', text: hint })),
      control,
    );
  }

  function download(name, text, type = 'text/plain') {
    const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
    const link = h('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** replaceChildren that takes lists and skips what is not there. */
  function put(node, ...kids) {
    node.replaceChildren(...kids.flat(Infinity).filter((kid) => kid !== null && kid !== undefined && kid !== false));
    return node;
  }

  const submit = (label, cls = 'btn btn-sm') => h('button', { type: 'submit', class: cls, text: label });

  const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

  return { h, icon, button, iconButton, empty, row, field, group, pill, section, toggle, download, plural, put, submit };
})();
