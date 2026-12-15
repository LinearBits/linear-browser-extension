// AI Apply page routine. The runner (ai-apply.js) injects it into its own tab
// with chrome.scripting.executeScript, which serializes the function, so it must
// stay self-contained: no imports and no references to anything outside its body.
// Every command re-reads the DOM; nothing persists between calls except the
// data attributes it stamps on the scope and on question fields.
//
// Hard rules enforced here as well as in the orchestrator:
//   - CAPTCHA widgets are detected and reported, never clicked or typed into.
//   - A password is typed only into password inputs inside the same sign-in /
//     sign-up form as the username field, on an https origin the caller allows.
//   - Consent boxes are ticked only when the caller passes acceptConsents: true.
//   - EEO / demographic fields are filled only from the vault values passed in.

export async function aiApplyPageAction(command, input) {
  const options = input && typeof input === 'object' ? input : {};
  const idleMs = Number(options.settleIdleMs) > 0 ? Number(options.settleIdleMs) : 800;
  const maxMs = Number(options.settleMaxMs) > 0 ? Number(options.settleMaxMs) : 15000;
  const SCOPE_ATTR = 'data-linear-job-ai-apply-scope';
  const KEY_ATTR = 'data-lj-ai-key';

  // ---------------------------------------------------------------- text
  const clip = (value, max = 200) =>
    String(value == null ? '' : value)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const norm = (value) =>
    String(value == null ? '' : value)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const hash = (value) => {
    let h = 0x811c9dc5;
    for (const char of String(value)) {
      h ^= char.charCodeAt(0);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  };
  const escapeCss = (value) =>
    typeof CSS !== 'undefined' && CSS.escape
      ? CSS.escape(String(value))
      : String(value).replace(/["\\[\]]/g, '\\$&');
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const safeUrl = () => {
    try {
      const url = new URL(location.href);
      return `${url.origin}${url.pathname}`;
    } catch {
      return '';
    }
  };

  // Resolves after ~idleMs without DOM mutations, or after maxMs regardless.
  // A real navigation tears this context down; the runner treats that as "navigated".
  const settle = (idle = idleMs, max = maxMs) =>
    new Promise((resolve) => {
      let idleTimer = 0;
      let observer = null;
      let maxTimer = 0;
      const done = () => {
        clearTimeout(idleTimer);
        clearTimeout(maxTimer);
        try {
          observer?.disconnect();
        } catch {
          // Already gone with the document.
        }
        rootsCache = null;
        styleCache = new WeakMap();
        cachedBodyText = null;
        resolve();
      };
      maxTimer = setTimeout(done, max);
      try {
        observer = new MutationObserver(() => {
          clearTimeout(idleTimer);
          idleTimer = setTimeout(done, idle);
        });
        observer.observe(document.documentElement || document, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: [
            'hidden',
            'aria-hidden',
            'disabled',
            'aria-invalid',
            'aria-busy',
            'aria-expanded',
          ],
        });
      } catch {
        // No observer available: the fixed idle wait below still applies.
      }
      idleTimer = setTimeout(done, idle);
    });

  // ---------------------------------------------------------------- visibility
  let styleCache = new WeakMap();
  let cachedBodyText = null;
  const computedStyle = (node) => {
    if (typeof getComputedStyle !== 'function') return null;
    let style = styleCache.get(node);
    if (!style) {
      style = getComputedStyle(node);
      styleCache.set(node, style);
    }
    return style;
  };
  const styleHidden = (node) => {
    if (
      node.hidden ||
      node.getAttribute?.('aria-hidden') === 'true' ||
      node.hasAttribute?.('inert')
    ) {
      return true;
    }
    const style = computedStyle(node);
    if (!style) return false;
    return (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      style.contentVisibility === 'hidden'
    );
  };
  const parentOf = (node) => node.parentElement || node.getRootNode?.()?.host || null;
  const visible = (el) => {
    if (!el || el.isConnected === false) return false;
    for (let node = el; node && node.nodeType === 1; node = parentOf(node)) {
      if (styleHidden(node)) return false;
      const style = computedStyle(node);
      if (style) {
        const opacity = style.opacity;
        if (opacity !== '' && Number(opacity) === 0) return false;
      }
    }
    return true;
  };
  // File, checkbox and radio inputs are routinely styled away behind a custom
  // control, so only their containers have to be shown.
  const present = (el) => {
    if (!el || el.isConnected === false || el.disabled) return false;
    for (let node = parentOf(el); node && node.nodeType === 1; node = parentOf(node)) {
      if (styleHidden(node)) return false;
    }
    return true;
  };
  const enabled = (el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true';

  // ---------------------------------------------------------------- queries
  let rootsCache = null;
  const shadowRoots = () => {
    if (rootsCache) return rootsCache;
    rootsCache = [];
    const walk = (scope, depth) => {
      if (depth > 4) return;
      let all = [];
      try {
        all = scope.querySelectorAll('*');
      } catch {
        return;
      }
      for (const node of all) {
        if (node.shadowRoot) {
          rootsCache.push(node.shadowRoot);
          walk(node.shadowRoot, depth + 1);
        }
      }
    };
    walk(document, 0);
    return rootsCache;
  };
  const queryAll = (selector, root = document) => {
    const found = new Set();
    const add = (scope) => {
      try {
        for (const el of scope.querySelectorAll(selector)) found.add(el);
      } catch {
        // Malformed selector or detached scope.
      }
    };
    add(root);
    for (const shadow of shadowRoots()) {
      if (root === document || root.contains?.(shadow.host)) add(shadow);
    }
    return [...found];
  };
  const textOf = (node, max = 300) => clip(node ? (node.innerText ?? node.textContent) : '', max);
  const OWN_TEXT_SKIP_TAGS = new Set([
    'SELECT',
    'OPTION',
    'TEXTAREA',
    'INPUT',
    'BUTTON',
    'SCRIPT',
    'STYLE',
  ]);
  const isExcludedOwnTextEl = (el) =>
    OWN_TEXT_SKIP_TAGS.has(el.tagName) ||
    el.getAttribute?.('aria-hidden') === 'true' ||
    el.getAttribute?.('role') === 'listbox';
  const ownText = (node, max = 300) => {
    if (!node) return '';
    if (node.nodeType === 3) return clip(node.nodeValue, max);
    if (typeof document.createTreeWalker === 'function' && typeof NodeFilter !== 'undefined') {
      try {
        const parts = [];
        let total = 0;
        const walker = document.createTreeWalker(
          node,
          NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
          {
            acceptNode(current) {
              if (current === node) return NodeFilter.FILTER_SKIP;
              if (current.nodeType === 1) {
                return isExcludedOwnTextEl(current)
                  ? NodeFilter.FILTER_REJECT
                  : NodeFilter.FILTER_SKIP;
              }
              return NodeFilter.FILTER_ACCEPT;
            },
          },
        );
        let current;
        while ((current = walker.nextNode())) {
          const chunk = current.nodeValue;
          if (chunk) {
            parts.push(chunk);
            total += chunk.length;
            if (total >= max * 2) break;
          }
        }
        return clip(parts.join(''), max);
      } catch {
        // Fall back below.
      }
    }
    return textOf(node, max);
  };
  const controlText = (el) =>
    clip(
      [
        el.innerText ?? el.textContent,
        el.getAttribute('aria-label'),
        el.value,
        el.getAttribute('title'),
      ]
        .map((part) => clip(part, 120))
        .find(Boolean) || '',
      120,
    );
  const before = (a, b) =>
    Boolean(a.compareDocumentPosition && a.compareDocumentPosition(b) & 4 /* FOLLOWING */);

  // ---------------------------------------------------------------- labels
  const FIELD_BOX =
    '[data-automation-id^="formField"], .field, .form-group, .form-field, .application-question, .question, .input-wrapper, .application-field, li';
  const cleanLabel = (value) =>
    clip(
      String(value || '')
        .replace(/[*✱]/g, ' ')
        .replace(/\(required\)/gi, ' '),
      200,
    );
  const rawLabel = (el) => {
    const parts = [];
    const add = (text) => {
      const value = clip(text, 300);
      if (value && !parts.includes(value)) parts.push(value);
    };
    if (el.id) {
      try {
        for (const label of el.getRootNode().querySelectorAll(`label[for="${escapeCss(el.id)}"]`)) {
          add(ownText(label));
        }
      } catch {
        // Unusual ids.
      }
    }
    const wrap = el.closest?.('label');
    if (wrap) add(ownText(wrap));
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      for (const id of labelledBy.split(/\s+/)) {
        const node = id ? document.getElementById(id) : null;
        if (node && !node.contains(el)) add(ownText(node));
      }
    }
    add(el.getAttribute('aria-label'));
    if (parts.length) return parts.join(' ');
    const box = el.closest?.(FIELD_BOX);
    if (box) {
      for (const label of box.querySelectorAll(
        'label, legend, [class*="label" i], [data-automation-id*="label" i], [class*="question" i]',
      )) {
        if (label.contains(el) && label !== el.closest('label')) continue;
        const text = ownText(label);
        if (text) {
          add(text);
          break;
        }
      }
    }
    if (!parts.length) add(el.getAttribute('placeholder'));
    if (!parts.length) add(el.getAttribute('title'));
    return parts.join(' ');
  };
  const groupContainer = (els) => {
    let node = els[0]?.parentElement;
    while (node && !els.every((el) => node.contains(el))) node = node.parentElement;
    return node;
  };
  const groupQuestion = (els) => {
    const first = els[0];
    const group = first.closest('fieldset, [role="radiogroup"], [role="group"]');
    if (group) {
      const legend = group.querySelector('legend');
      if (legend) return ownText(legend);
      const by = group.getAttribute('aria-labelledby');
      if (by) {
        const text = by
          .split(/\s+/)
          .map((id) => ownText(document.getElementById(id)))
          .filter(Boolean)
          .join(' ');
        if (text) return text;
      }
      if (group.getAttribute('aria-label')) return clip(group.getAttribute('aria-label'));
    }
    let box = groupContainer(els);
    for (let depth = 0; box && depth < 3; depth += 1, box = box.parentElement) {
      const candidates = [
        ...box.querySelectorAll(
          'legend, label, [class*="label" i], [class*="question" i], [data-automation-id*="label" i], h2, h3, h4, h5, p, span, div',
        ),
      ].slice(0, 60);
      for (const candidate of candidates) {
        if (candidate.querySelector('input, select, textarea')) continue;
        if (els.some((el) => candidate.contains(el) || el.closest('label') === candidate)) continue;
        if (!before(candidate, first)) continue;
        const text = ownText(candidate);
        if (text && text.length > 2) return text;
      }
    }
    return clip(first.getAttribute('aria-label') || first.name || '');
  };
  const optionLabel = (el) => {
    const label = rawLabel(el);
    const question = el.getAttribute('aria-label');
    if (/(^|\.)linkedin\.com$/i.test(location.hostname) && question && label === question) {
      // LinkedIn places the choice beside an empty label; aria-label names the question.
      let row = el.parentElement;
      for (let depth = 0; row && depth < 3; depth += 1, row = row.parentElement) {
        if (row.querySelectorAll('input, select, textarea').length !== 1) break;
        const choices = [...row.querySelectorAll('p')]
          .filter(visible)
          .map((node) => ownText(node))
          .filter((text) => text && text !== question);
        if (choices.length === 1) return clip(choices[0], 160);
        if (choices.length > 1) break;
      }
    }
    return clip(label || el.value || '', 160);
  };
  const markedRequired = (label) => /[*✱]|\(required\)/i.test(String(label || ''));
  const requiredBox = (el) => {
    const box = el.closest?.(FIELD_BOX);
    return Boolean(
      box && box.querySelector('.required, [class*="required" i], abbr[title="required" i]'),
    );
  };

  // ---------------------------------------------------------------- field model
  const TEXT_TYPES = new Set([
    '',
    'text',
    'email',
    'tel',
    'url',
    'number',
    'date',
    'month',
    'week',
    'time',
    'datetime-local',
  ]);
  const kindOf = (el) => {
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return 'textarea';
    if (tag === 'SELECT') return 'select';
    if (tag === 'INPUT') {
      const type = String(el.type || el.getAttribute('type') || 'text').toLowerCase();
      if (
        type === 'radio' ||
        type === 'checkbox' ||
        type === 'file' ||
        type === 'password' ||
        type === 'search'
      ) {
        return type;
      }
      if (el.getAttribute('role') === 'combobox') return 'listbox';
      return TEXT_TYPES.has(type) ? 'text' : '';
    }
    if (el.getAttribute('aria-haspopup') === 'listbox' || el.getAttribute('role') === 'combobox')
      return 'listbox';
    if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') return 'textarea';
    return '';
  };
  const signatureOf = (el) =>
    norm(
      [
        el.name,
        el.id,
        el.getAttribute('aria-label'),
        el.getAttribute('placeholder'),
        el.getAttribute('autocomplete'),
        el.getAttribute('data-automation-id'),
        rawLabel(el),
      ].join(' '),
    );
  const searchish = (el) =>
    kindOf(el) === 'search' ||
    el.getAttribute('role') === 'searchbox' ||
    Boolean(el.closest?.('[role="search"]')) ||
    /\bsearch\b|\bkeywords?\b/.test(
      norm(
        `${el.name || ''} ${el.id || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`,
      ),
    );
  const FIELD_SELECTOR =
    'input, textarea, select, [contenteditable="true"], [role="combobox"], button[aria-haspopup="listbox"]';
  const fieldControls = (root) =>
    queryAll(FIELD_SELECTOR, root).filter((el) => {
      const kind = kindOf(el);
      if (!kind || kind === 'password' || kind === 'search') return false;
      if (el.closest?.('[role="listbox"]')) return false;
      if (kind === 'checkbox' || kind === 'radio' || kind === 'file') return present(el);
      if (!visible(el) || el.disabled || el.readOnly) return false;
      return !searchish(el);
    });

  const PLACEHOLDER = /^(select|choose|please|none|n a|no selection|pick)\b|^$/;
  const selectOptions = (el) =>
    [...el.options]
      .map((option, index) => ({
        option,
        index,
        text: clip(option.textContent, 160),
        value: option.value,
      }))
      .filter(
        ({ option, index, text, value }) =>
          !option.disabled &&
          String(value).trim() !== '' &&
          !(index === 0 && PLACEHOLDER.test(norm(text))) &&
          text,
      );
  const selectEmpty = (el) => {
    if (el.selectedIndex < 0) return true;
    const option = el.options[el.selectedIndex];
    if (!option || !String(option.value || '').trim()) return true;
    return el.selectedIndex === 0 && PLACEHOLDER.test(norm(option.textContent));
  };
  const comboContainer = (el) =>
    el.closest(
      '[class*="select__container" i], [class*="select-container" i], [class*="combobox" i], [class*="select" i]',
    ) || el.parentElement;
  const listboxEmpty = (el) => {
    if (el.tagName === 'INPUT') {
      const box = comboContainer(el);
      if (
        box &&
        box.querySelector(
          '[class*="single-value" i], [class*="multi-value" i], [class*="singleValue" i]',
        )
      ) {
        return false;
      }
      return !String(el.value || '').trim();
    }
    return PLACEHOLDER.test(norm(textOf(el, 80)));
  };
  const listboxFor = (el) => {
    const id = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
    const owned = id ? document.getElementById(id) : null;
    if (owned) return owned;
    const boxes = queryAll('[role="listbox"]').filter(visible);
    return boxes[boxes.length - 1] || null;
  };
  const openListbox = async (el) => {
    try {
      el.focus?.();
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      if (el.tagName === 'INPUT') {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      } else {
        el.click();
      }
    } catch {
      // Unusual widget.
    }
    await settle(Math.min(idleMs, 150), Math.min(maxMs, 1500));
    const box = listboxFor(el);
    return box ? queryAll('[role="option"]', box).filter(visible) : [];
  };
  const closeListbox = async (el) => {
    try {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      if (el.tagName !== 'INPUT' && el.getAttribute('aria-expanded') === 'true') el.click();
      el.blur?.();
    } catch {
      // Ignore.
    }
    await settle(Math.min(idleMs, 100), Math.min(maxMs, 800));
  };

  const keyFor = (el, kind) => {
    if (kind === 'radio' || kind === 'checkbox-group') {
      const prefix = kind === 'radio' ? 'radio' : 'checkbox';
      return clip(`${prefix}:${el.name || hash(groupQuestion([el]))}`, 200);
    }
    if (el.name) return clip(`name:${el.name}`, 200);
    if (el.id) return clip(`id:${el.id}`, 200);
    const automation = el.getAttribute('data-automation-id');
    if (automation) return clip(`wd:${automation}:${hash(rawLabel(el))}`, 200);
    return clip(`field:${hash(`${rawLabel(el)}|${el.tagName}`)}`, 200);
  };

  // A single question built from one control or a named group.
  const describe = async (el, scope, readListbox = true, precomputedControls = null) => {
    const kind = kindOf(el);
    if (kind === 'radio' || kind === 'checkbox') {
      const name = el.name;
      const box = el.closest('fieldset, [role="radiogroup"], [role="group"]');
      let group = name
        ? (precomputedControls || fieldControls(scope)).filter(
            (other) => kindOf(other) === kind && other.name === name,
          )
        : [];
      if (!group.length && box) group = queryAll(`input[type="${kind}"]`, box).filter(present);
      if (!group.length) group = [el];
      const multiple = group.length > 1;
      const question = multiple ? groupQuestion(group) : rawLabel(el);
      const required =
        group.some((item) => item.required || item.getAttribute('aria-required') === 'true') ||
        Boolean(box && box.getAttribute('aria-required') === 'true') ||
        markedRequired(question) ||
        requiredBox(group[0]);
      const type = kind === 'radio' ? 'radio' : 'checkbox';
      const key = keyFor(el, kind === 'radio' ? 'radio' : multiple ? 'checkbox-group' : 'checkbox');
      return {
        els: group,
        kind: type,
        key,
        label: cleanLabel(question) || cleanLabel(name),
        type,
        options: multiple ? group.map(optionLabel) : ['Yes', 'No'],
        required,
        empty: !group.some((item) => item.checked),
        multiple,
      };
    }
    const label = rawLabel(el);
    const required =
      Boolean(el.required) ||
      el.getAttribute('aria-required') === 'true' ||
      markedRequired(label) ||
      requiredBox(el);
    const base = {
      els: [el],
      kind,
      key: keyFor(el, kind),
      label: cleanLabel(label) || cleanLabel(el.name),
      required,
    };
    if (kind === 'select') {
      return {
        ...base,
        type: 'select',
        options: selectOptions(el).map((option) => option.text),
        empty: selectEmpty(el),
      };
    }
    if (kind === 'listbox') {
      const empty = listboxEmpty(el);
      let optionsList = [];
      if (empty && readListbox) {
        optionsList = (await openListbox(el))
          .map((option) => clip(textOf(option, 160), 160))
          .filter(Boolean);
        await closeListbox(el);
      }
      return { ...base, type: 'select', options: optionsList, empty };
    }
    if (kind === 'file') {
      return { ...base, type: 'file', options: [], empty: !(el.files && el.files.length) };
    }
    const value = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el.value : el.textContent;
    return {
      ...base,
      type: kind === 'textarea' ? 'textarea' : 'text',
      options: [],
      empty: !String(value || '').trim(),
    };
  };
  const describeAll = async (scope, readListbox = false) => {
    const controls = fieldControls(scope);
    const seen = new Set();
    const out = [];
    for (const el of controls) {
      if (seen.has(el)) continue;
      const field = await describe(el, scope, readListbox, controls);
      for (const item of field.els) seen.add(item);
      out.push(field);
    }
    return out;
  };
  const tag = (field) => {
    for (const el of field.els) el.setAttribute(KEY_ATTR, field.key);
  };
  const publicQuestion = (field, extra = {}) => ({
    key: field.key,
    label: field.label,
    type: field.type,
    options: field.options.slice(0, 60),
    required: Boolean(field.required),
    ...extra,
  });

  // ---------------------------------------------------------------- values
  const nativeSet = (el, prop, value) => {
    const proto =
      el.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT'
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, prop)?.set;
    if (setter) setter.call(el, value);
    else el[prop] = value;
  };
  const typeInto = (el, value) => {
    const text = String(value == null ? '' : value);
    try {
      el.focus?.();
    } catch {
      // Not focusable.
    }
    if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') el.textContent = text;
    else nativeSet(el, 'value', text);
    try {
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertFromPaste',
          data: text,
        }),
      );
    } catch {
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    try {
      el.blur?.();
    } catch {
      // Ignore.
    }
  };
  const setChecked = (el, checked) => {
    if (Boolean(el.checked) === checked) return;
    el.click();
    if (Boolean(el.checked) !== checked) {
      nativeSet(el, 'checked', checked);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  const selectIndex = (el, index) => {
    const option = el.options[index];
    if (!option) return false;
    nativeSet(el, 'value', option.value);
    if (el.selectedIndex !== index) el.selectedIndex = index;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };

  // Answer → option: exact (case-insensitive), then option starts with the answer,
  // answer starts with the option, option contains the answer, answer contains the
  // option. Matching is on whole words so "No" never matches "Not applicable".
  const pickOption = (texts, answer) => {
    let target = norm(answer);
    if (target === 'true') target = 'yes';
    if (target === 'false') target = 'no';
    if (!target) return -1;
    const items = texts.map((text) => norm(text));
    const tiers = [
      (option) => option === target,
      (option) => option.startsWith(`${target} `),
      (option) => target.startsWith(`${option} `),
      (option) => ` ${option} `.includes(` ${target} `),
      (option) => option.length >= 2 && ` ${target} `.includes(` ${option} `),
    ];
    for (let tier = 0; tier < tiers.length; tier += 1) {
      const matches = items
        .map((option, index) => (option && tiers[tier](option) ? index : -1))
        .filter((index) => index >= 0);
      if (matches.length === 1) return matches[0];
      if (matches.length > 1 && tier < 4) {
        return matches.sort((a, b) => items[a].length - items[b].length)[0];
      }
    }
    return -1;
  };
  const yesish = (answer) =>
    /^(yes|y|true|1|checked|agree|i agree|accept|confirm|i confirm)\b/.test(norm(answer));

  const applyAnswer = async (field, answer, overwrite) => {
    const el = field.els[0];
    const kind = kindOf(el);
    if (kind === 'text' || kind === 'textarea') {
      const current =
        el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el.value : el.textContent;
      if (String(current || '').trim() && !overwrite) return true;
      typeInto(el, answer);
      return true;
    }
    if (kind === 'select') {
      const options = selectOptions(el);
      const index = pickOption(
        options.map((option) => option.text),
        answer,
      );
      if (index < 0) {
        const byValue = options.findIndex((option) => norm(option.value) === norm(answer));
        if (byValue < 0) return false;
        return selectIndex(el, options[byValue].index);
      }
      return selectIndex(el, options[index].index);
    }
    if (kind === 'radio') {
      const index = pickOption(field.els.map(optionLabel), answer);
      if (index < 0) return false;
      setChecked(field.els[index], true);
      return true;
    }
    if (kind === 'checkbox') {
      if (field.els.length === 1) {
        if (yesish(answer)) setChecked(el, true);
        return true;
      }
      const wanted = String(answer)
        .split(/\s*(?:[;,\n]|\band\b)\s*/i)
        .map((part) => part.trim())
        .filter(Boolean);
      const labels = field.els.map(optionLabel);
      let hits = 0;
      for (const part of wanted) {
        const index = pickOption(labels, part);
        if (index >= 0) {
          setChecked(field.els[index], true);
          hits += 1;
        }
      }
      return hits > 0;
    }
    if (kind === 'listbox') {
      let options = await openListbox(el);
      if (!options.length && el.tagName === 'INPUT') {
        // Typeahead combobox: options only appear once something is typed.
        typeInto(el, answer);
        el.focus?.();
        await settle(Math.min(idleMs, 300), Math.min(maxMs, 3000));
        const box = listboxFor(el);
        options = box ? queryAll('[role="option"]', box).filter(visible) : [];
      }
      const index = pickOption(
        options.map((option) => textOf(option, 160)),
        answer,
      );
      if (index < 0) {
        await closeListbox(el);
        return false;
      }
      const option = options[index];
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      option.click();
      await settle(Math.min(idleMs, 150), Math.min(maxMs, 1500));
      return !listboxEmpty(el);
    }
    return false;
  };

  // ---------------------------------------------------------------- classifiers
  const CONSENT_RE =
    /\bagree|consent|certif|acknowledg|attest|authori[sz]e (the|you|linear|us|company)|understand|terms|privacy|policy|confirm|accept|declar|gdpr|data protection|personal (data|information)|i hereby|signature|truthful|accurate and complete/;
  const NOT_CONSENT =
    /legally authori|authori[sz]ed to work|work authori|eligible to work|right to work|sponsor|visa|relocat|salary|years of/;
  const LEGAL_ATTEST_RE =
    /certif|attest|affirm|declar|truthful|accurate|information.{0,35}\btrue\b|criminal|convict|felony|background check|drug (test|screen)|non.?compete|citizen|export control|security clearance|18 years|age of 18|over 18|arbitration|waiver|release of claims|non.?disclosure|confidentiality/;
  const PRIVACY_CONSENT_RE =
    /privacy|data protection|personal (data|information)|gdpr|consent to (the )?(processing|use)/;
  const CONTRACT_TERMS_RE = /\bterms\b|\bconditions\b|\bagreement\b|\bcontract\b/;
  const SIGNATURE_RE =
    /signature|sign your (full )?name|type your (full |legal )?name|i hereby|i certify|i attest|i acknowledge|digital sign|e sign/;
  // A native "I am human" control is a CAPTCHA too: report it, never answer it.
  const CAPTCHA_FIELD =
    /captcha|not a robot|i am human|i m human|are you (a )?human|human verification|bot check|completed by a person|completing this application myself/;
  const AGREE_OPTION =
    /^(yes|i agree|agree|i accept|accept|i consent|consent|i acknowledge|acknowledge|i understand|understood|i confirm|confirm)\b/;
  const eeoKind = (signature) => {
    if (/gender|\bsex\b/.test(signature)) return 'gender';
    if (/veteran|military|armed forces|protected veteran/.test(signature)) return 'veteranStatus';
    if (/disabilit|\bdisabled\b/.test(signature)) return 'disabilityStatus';
    if (/sexual orientation/.test(signature)) return 'sexualOrientation';
    if (/transgender/.test(signature)) return 'transgender';
    if (/\brace\b|ethnic|hispanic|\blatin[oax]?\b/.test(signature)) return 'raceEthnicity';
    if (
      /\beeo\b|equal employment|self identif|demographic|pronoun|sexual orientation|transgender|lgbt|\brace\b|ethnic|hispanic|\blatin[oax]?\b/.test(
        signature,
      )
    ) {
      return 'eeo';
    }
    return '';
  };
  const DECLINES =
    /decline|prefer not|do ?n ?t wish|not to (say|answer|identify|disclose)|choose not|no response/;
  // Strict vault → option match for EEO answers; never a fuzzy guess.
  const eeoPick = (texts, value) => {
    const target = norm(value);
    if (!target) return -1;
    const items = texts.map(norm);
    let index = items.findIndex((option) => option === target);
    if (index < 0 && DECLINES.test(target))
      index = items.findIndex((option) => DECLINES.test(option));
    if (index < 0) {
      const starts = items
        .map((option, i) => (option.startsWith(`${target} `) ? i : -1))
        .filter((i) => i >= 0);
      if (starts.length === 1) index = starts[0];
    }
    return index;
  };

  const SUCCESS_TEXT = [
    // Mirrors watcher.js successText (tests keep the two lists in sync).
    /application (has been )?(received|submitted)/i,
    /thank you for (applying|your application)/i,
    /we('ve| have) received your application/i,
    /application complete/i,
    /successfully (applied|submitted)/i,
    // Runner-only ATS confirmation phrasings.
    /thanks for applying/i,
    /application (was|has been) (successfully )?(sent|submitted|received)/i,
    /your application (is|was) (on its way|complete)/i,
  ];
  // Tightest first, so the reported confirmation is the message, not its container.
  const SUCCESS_REGIONS = [
    'h1, h2, h3',
    '[role="status"], [role="alert"], [aria-live]',
    '[data-testid*="confirm" i], [data-automation-id*="confirm" i], [data-automation-id*="congratulations" i], [role="dialog"], #application_confirmation, [class*="confirmation" i], [class*="thank" i]',
  ];
  const bodyText = () => {
    if (cachedBodyText === null) {
      cachedBodyText = String(document.body?.innerText ?? document.body?.textContent ?? '').slice(
        0,
        30000,
      );
    }
    return cachedBodyText;
  };
  const successMatches = () => {
    const text = bodyText();
    const found = [];
    for (const pattern of SUCCESS_TEXT) {
      const match = pattern.exec(text);
      if (match) found.push(match[0].toLowerCase().replace(/\s+/g, ' ').trim());
    }
    return found;
  };
  const successUrl = () => {
    try {
      const url = new URL(location.href);
      const path = decodeURIComponent(url.pathname);
      if (
        /(^|\/)(thank-?you|thanks|confirmation|application-(complete|submitted)|submitted)(\/|$)/i.test(
          path,
        ) ||
        /(^|\/)application\/(complete|submitted)(\/|$)/i.test(path)
      ) {
        return true;
      }
      for (const key of ['status', 'result', 'application_status']) {
        if (
          /^(success|submitted|complete|completed|received)$/i.test(url.searchParams.get(key) || '')
        )
          return true;
      }
      return (
        /^(true|1|yes)$/i.test(url.searchParams.get('success') || '') ||
        /^(true|1|yes)$/i.test(url.searchParams.get('submitted') || '')
      );
    } catch {
      return false;
    }
  };
  // Only after the runner clicked a submit control: a "thank you" heading on a
  // page we never submitted from is not our confirmation.
  const detectConfirmation = () => {
    if (!options.afterSubmit) return '';
    for (const selector of SUCCESS_REGIONS) {
      for (const region of queryAll(selector)) {
        if (!visible(region)) continue;
        const text = textOf(region, 2000);
        if (SUCCESS_TEXT.some((pattern) => pattern.test(text))) return clip(text, 500);
      }
    }
    const baseline = new Set(Array.isArray(options.successBaseline) ? options.successBaseline : []);
    const text = bodyText();
    for (const pattern of SUCCESS_TEXT) {
      const match = pattern.exec(text);
      if (!match) continue;
      const phrase = match[0].toLowerCase().replace(/\s+/g, ' ').trim();
      if (baseline.has(phrase)) continue;
      return clip(text.slice(Math.max(0, match.index - 120), match.index + 380), 500);
    }
    if (successUrl()) {
      const heading = queryAll('h1, h2, h3').find(visible);
      return clip(heading ? textOf(heading, 500) : 'Application submitted', 500);
    }
    return '';
  };

  const CAPTCHA_FRAME =
    /(google\.com|recaptcha\.net)\/recaptcha\/(api2|enterprise)\/(anchor|bframe)|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs\.com|funcaptcha\.com|captcha-delivery\.com|px-cloud\.net|perimeterx/i;
  const CAPTCHA_WIDGETS =
    '.g-recaptcha, .h-captcha, .cf-turnstile, [data-hcaptcha-widget-id], #px-captcha, .px-captcha, #arkose-container, [id^="arkose" i], .frc-captcha, #challenge-stage, #challenge-form, #cf-challenge-running';
  const detectCaptcha = () => {
    const frames = queryAll('iframe').filter((frame) => {
      const src = String(frame.getAttribute('src') || frame.src || '');
      const titled = /captcha|challenge|human verification/i.test(
        String(frame.getAttribute('title') || ''),
      );
      if (!CAPTCHA_FRAME.test(src) && !titled) return false;
      if (/[?&]size=invisible/i.test(src)) return false;
      if (frame.closest('.grecaptcha-badge')) return false;
      return visible(frame);
    });
    const widgets = queryAll(CAPTCHA_WIDGETS).filter(
      (widget) =>
        widget.getAttribute('data-size') !== 'invisible' &&
        !widget.closest('.grecaptcha-badge') &&
        visible(widget),
    );
    const title = String(document.title || '');
    const shortBody = bodyText().slice(0, 1500);
    const interstitial =
      /^(just a moment|attention required|verify you are human|are you a robot|security check)/i.test(
        title,
      ) ||
      (shortBody.length < 1500 &&
        /verify you are (a )?human|press (and|&) hold|complete the security check/i.test(
          shortBody,
        ));
    const source = `${frames.map((frame) => frame.getAttribute('src') || '').join(' ')} ${widgets
      .map((widget) => widget.className || widget.id)
      .join(' ')}`;
    const kind = /hcaptcha/i.test(source)
      ? 'hcaptcha'
      : /turnstile|cloudflare/i.test(source)
        ? 'turnstile'
        : /arkose|funcaptcha/i.test(source)
          ? 'arkose'
          : /recaptcha/i.test(source)
            ? 'recaptcha'
            : interstitial
              ? 'challenge'
              : '';
    return { blocking: Boolean(frames.length || widgets.length || interstitial), kind };
  };

  // An employer site (or its CDN) refusing us outright: a rate-limit or block
  // page with no form on it. The server rests the site for every candidate.
  const RATE_LIMIT_RE =
    /too many requests|rate limited|rate limit exceeded|request limit (reached|exceeded)|error 429/;
  const BLOCKED_RE =
    /you have been blocked|you ve been blocked|access denied|access to this page has been denied|request (was )?blocked|unusual traffic|automated (queries|requests|traffic)|error 1020|error 1015|403 forbidden/;
  const detectBlocked = () => {
    const title = norm(document.title || '');
    const body = norm(bodyText().slice(0, 2500));
    if (bodyText().length > 2500 || queryAll('form').some(visible)) return '';
    const text = `${title} ${body}`;
    if (RATE_LIMIT_RE.test(text)) return 'rate-limited';
    if (BLOCKED_RE.test(text)) return 'blocked';
    return '';
  };

  const CLICKABLE = 'a[href], button, [role="button"], input[type="submit"], input[type="button"]';
  const clickables = (root = document) =>
    queryAll(CLICKABLE, root).filter((el) => visible(el) && enabled(el));

  const APPLY_PRIMARY =
    /^(apply|apply now|apply online|apply here|apply today|apply for (this )?(job|position|role)|apply to (this )?(job|position|role)|apply for job|start (my |your |an )?application|begin (my |your )?application|i m interested|i am interested)$/;
  const APPLY_AVOID =
    /linkedin|indeed|seek|glassdoor|ziprecruiter|google|facebook|apple|microsoft|xing|with (my )?resume|autofill|use my last application|apply with|profile/;
  // Applying through a job board's own account (Easy Apply and the like).
  const BOARD_APPLY = /linkedin|indeed|seek|glassdoor|ziprecruiter|xing/;
  // One-step apply buttons belong to the board only on a board's own pages;
  // on an employer site they stay a last resort.
  const QUICK_APPLY = /quick apply|easy apply|(1|one) click apply/;
  const ON_BOARD_HOST = /(^|\.)(linkedin|indeed|glassdoor|ziprecruiter|seek|xing)\.[a-z.]+$/.test(
    String(location.hostname || '').toLowerCase(),
  );
  // Workday's own prefill choices stay a last resort.
  const WORKDAY_APPLY_FALLBACK = /autofillWithResume|useMyLastApplication/i;
  const NOT_APPLY =
    /save|share|refer|alert|similar|sign ?in|log ?in|withdraw|applied|email (this|me)|back to/;
  // Third-party apply buttons are never clicked; `avoided` names the first one
  // so the runner can hand the page to the candidate.
  const scanApply = () => {
    let best = null;
    let avoided = null;
    for (const el of clickables()) {
      const label = norm(controlText(el));
      const automation = el.getAttribute('data-automation-id') || '';
      let score = 0;
      if (automation === 'applyManually' || /^apply manually$/.test(label)) score = 100;
      else if (automation === 'adventureButton') score = 90;
      else if (APPLY_PRIMARY.test(label)) score = 80;
      else if (/\bapply\b/.test(label) && label.length <= 40 && !NOT_APPLY.test(label)) score = 50;
      if (!score) continue;
      const quick = QUICK_APPLY.test(label);
      if (APPLY_AVOID.test(label) || quick || /applyWith/i.test(automation) || WORKDAY_APPLY_FALLBACK.test(automation)) {
        const board = BOARD_APPLY.test(label) || /applyWith/i.test(automation) || (quick && ON_BOARD_HOST);
        if ((WORKDAY_APPLY_FALLBACK.test(automation) || (quick && !APPLY_AVOID.test(label))) && !board) score = 5;
        else {
          if (!avoided || (board && !avoided.board)) {
            avoided = { label: clip(controlText(el), 60), board };
          }
          continue;
        }
      }
      if (!best || score > best.score) best = { el, label: clip(controlText(el), 60), score };
    }
    return { best, avoided };
  };
  const findApply = () => scanApply().best;

  const SSO =
    /google|linkedin|apple|facebook|microsoft|github|sso|single sign|with (your )?\w+ account/;
  // `exclude` is the auth form's own submit button: never a mode switch.
  const findAuthSwitch = (to, exclude) => {
    for (const el of clickables()) {
      if (exclude && el === exclude) continue;
      const automation = el.getAttribute('data-automation-id') || '';
      const label = norm(controlText(el));
      if (label.length > 60 || SSO.test(label)) continue;
      if (
        to === 'signup' &&
        (automation === 'createAccountLink' ||
          /create (an |your |new )?account|sign ?up|register/.test(label))
      ) {
        return { el, label: clip(controlText(el), 60) };
      }
      if (
        to === 'signin' &&
        (automation === 'signInLink' ||
          (/sign ?in|log ?in/.test(label) && !/sign ?up|create|register|forgot/.test(label)))
      ) {
        return { el, label: clip(controlText(el), 60) };
      }
    }
    return null;
  };

  const USERNAME_SIG = /e ?mail|user ?name|user ?id|login|account/;
  const USER_FIELD_SIG = /user ?name|user ?id|login ?(name|id)?\b/;
  const CONFIRM_EMAIL_SIG = /(confirm|verify|re ?enter|re ?type|repeat|again)/;
  const authButton = (container) => {
    const buttons = queryAll('button, input[type="submit"], [role="button"]', container).filter(
      (el) =>
        visible(el) &&
        !SSO.test(norm(controlText(el))) &&
        !/forgot|reset|show|hide|cancel|back/.test(norm(controlText(el))),
    );
    const automation = buttons.find((el) =>
      /createAccountSubmitButton|signInSubmitButton/i.test(
        el.getAttribute('data-automation-id') || '',
      ),
    );
    if (automation) return automation;
    const matches = (el) =>
      /create|sign ?up|register|sign ?in|log ?in|continue|next|submit/.test(norm(controlText(el)));
    const submits = buttons.filter((el) => el.type === 'submit');
    return submits.find(matches) || submits[0] || buttons.find(matches) || null;
  };
  const detectAuth = () => {
    const passwords = queryAll('input[type="password"]').filter(
      (el) => visible(el) && !el.disabled,
    );
    if (!passwords.length) return null;
    const container =
      passwords[0].closest('form') ||
      passwords[0].closest(
        '[role="dialog"], [data-automation-id*="ccount" i], [data-automation-id*="signIn" i], section, main',
      ) ||
      document.body;
    const inContainer = passwords.filter((el) => container.contains(el));
    const identities = queryAll('input', container).filter((el) => {
      if (!visible(el) || el.disabled) return false;
      const type = String(el.type || 'text').toLowerCase();
      if (type === 'email') return true;
      return (type === 'text' || type === '') && USERNAME_SIG.test(signatureOf(el));
    });
    const username = identities[0];
    const isEmailField = (el) =>
      String(el.type || '').toLowerCase() === 'email' || /e ?mail/.test(signatureOf(el));
    const isConfirm = (el) => CONFIRM_EMAIL_SIG.test(signatureOf(el));
    // Sign-up forms that ask for a username as well as the email (Taleo,
    // SuccessFactors, iCIMS) get the candidate's username there.
    const emailField = identities.find((el) => isEmailField(el) && !isConfirm(el)) || null;
    const confirmEmailFields = identities.filter((el) => isEmailField(el) && isConfirm(el));
    const userField =
      identities.find((el) => !isEmailField(el) && USER_FIELD_SIG.test(signatureOf(el))) || null;
    const button = authButton(container);
    const buttonLabel = button ? norm(controlText(button)) : '';
    const automation = button?.getAttribute('data-automation-id') || '';
    const headings = norm(
      queryAll('h1, h2, h3, legend', container)
        .map((heading) => textOf(heading, 120))
        .join(' '),
    );
    let mode = 'signin';
    if (/createAccountSubmitButton/i.test(automation)) mode = 'signup';
    else if (/signInSubmitButton/i.test(automation)) mode = 'signin';
    else if (/create|sign ?up|register|join/.test(buttonLabel)) mode = 'signup';
    else if (/sign ?in|log ?in/.test(buttonLabel)) mode = 'signin';
    else if (inContainer.length >= 2) mode = 'signup';
    else if (/create (an |your )?account|sign ?up|register/.test(headings)) mode = 'signup';
    return {
      container,
      mode,
      username,
      emailField,
      confirmEmailFields,
      userField,
      passwords: inContainer.slice(0, 2),
      button,
    };
  };

  const STRONG_CODE =
    /verification|verify|one ?time|\botp\b|passcode|security code|confirmation code|access code|email code/;
  const WEAK_CODE = /\bcode\b|\bpin\b|\btoken\b/;
  const CODE_CONTEXT =
    /verif|we sent|emailed|sent (you )?(a|an|the) (code|email)|check your (e ?mail|inbox)/;
  const NOT_CODE =
    /zip|postal|post code|country|area code|promo|discount|coupon|referral|invite|invitation|source code|code of conduct|dial|phone|tax|requisition|job code|(verify|confirm|re ?enter|repeat) (your )?(e ?mail|password)|email address/;
  const detectCode = () => {
    const inputs = queryAll('input').filter((el) => {
      if (!visible(el) || el.disabled || el.readOnly) return false;
      return ['', 'text', 'tel', 'number'].includes(String(el.type || 'text').toLowerCase());
    });
    const page = norm(bodyText().slice(0, 4000));
    const otp = inputs.filter((el) => {
      if (el.getAttribute('autocomplete') === 'one-time-code') return true;
      const signature = signatureOf(el);
      if (NOT_CODE.test(signature)) return false;
      return STRONG_CODE.test(signature) || (WEAK_CODE.test(signature) && CODE_CONTEXT.test(page));
    });
    const split = inputs.filter((el) => Number(el.getAttribute('maxlength')) === 1);
    if (
      split.length >= 4 &&
      split.length <= 8 &&
      /verif|code|one time|passcode|otp|security/.test(page)
    ) {
      return { inputs: split, container: groupContainer(split) || document.body };
    }
    if (!otp.length) return null;
    return {
      inputs: [otp[0]],
      container: otp[0].closest('form') || groupContainer([otp[0]]) || document.body,
    };
  };
  const VERIFY_EMAIL =
    /check your (e ?mail|inbox)|verify your (e ?mail|account|email address)|(sent|emailed) (you )?(an? )?(e ?mail|link|verification|code)|confirm your e ?mail|activation (e ?mail|link)|activate your account|verification (e ?mail|link)/;

  const isEmbeddedAtsUrl = (raw) => {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      return false;
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname;
    if (/^(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io$/.test(host)) {
      return /^\/(?:embed\/)?job_app(?:\/|$)/i.test(path);
    }
    if (
      host === 'jobs.lever.co' ||
      host === 'jobs.ashbyhq.com' ||
      host === 'apply.workable.com' ||
      host === 'jobs.smartrecruiters.com'
    ) {
      return path.startsWith('/');
    }
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.myworkdayjobs\.com$/.test(host)) {
      return path.startsWith('/');
    }
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.bamboohr\.com$/.test(host)) {
      return /^\/(?:careers|jobs)(?:\/|$)/i.test(path);
    }
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.breezy\.hr$/.test(host)) {
      return path.startsWith('/');
    }
    return false;
  };
  const detectEmbedded = () => {
    for (const frame of queryAll('iframe')) {
      const src = String(frame.src || frame.getAttribute('src') || '');
      if (isEmbeddedAtsUrl(src) && visible(frame)) return src;
    }
    return '';
  };

  const KNOWN_ATS =
    /(^|\.)(greenhouse\.io|lever\.co|myworkdayjobs\.com|myworkdaysite\.com|ashbyhq\.com|smartrecruiters\.com|workable\.com|icims\.com|taleo\.net|breezy\.hr|bamboohr\.com|jobvite\.com|successfactors\.(com|eu)|eightfold\.ai)$/i;
  const NEWSLETTER =
    /subscribe|newsletter|job alert|talent (community|network)|get notified|stay (connected|in touch)/;
  const findScope = () => {
    const marked = queryAll(`[${SCOPE_ATTR}]`)[0] || null;
    const candidates = queryAll(
      'form, [role="form"], [data-automation-id="applyFlowPage"], [data-automation-id="applyFlowContainer"]',
    ).filter(visible);
    let best = null;
    for (const candidate of candidates) {
      if (queryAll('input[type="password"]', candidate).some(visible)) continue;
      const fields = fieldControls(candidate);
      if (!fields.length) continue;
      const files = fields.filter((el) => kindOf(el) === 'file').length;
      const text = norm(`${candidate.getAttribute('aria-label') || ''} ${textOf(candidate, 3000)}`);
      if (NEWSLETTER.test(text) && fields.length <= 2 && !files) continue;
      const signatures = fields.map(signatureOf).join(' ');
      const identity = [
        /e ?mail/,
        /phone|mobile/,
        /first ?name|given/,
        /last ?name|surname|family/,
        /full ?name|\bname\b/,
      ].filter((pattern) => pattern.test(signatures)).length;
      const application =
        files > 0 ||
        identity >= 2 ||
        /resume|curriculum|cover letter|application|apply|candidate|experience|work authori/.test(
          text,
        ) ||
        KNOWN_ATS.test(location.hostname);
      if (!application) continue;
      const score = fields.length + files * 3 + (candidate === marked ? 1 : 0);
      if (!best || score > best.score) best = { el: candidate, fields, score };
    }
    if (best) return best;
    // No <form>: some flows render bare controls in the page body.
    const loose = fieldControls(document.body);
    if (loose.length >= 2 && !queryAll('input[type="password"]').some(visible)) {
      const signatures = loose.map(signatureOf).join(' ');
      const identity = [
        /e ?mail/,
        /phone|mobile/,
        /first ?name|given/,
        /last ?name|surname|family/,
      ].filter((pattern) => pattern.test(signatures)).length;
      if (loose.some((el) => kindOf(el) === 'file') || identity >= 2) {
        return { el: document.body, fields: loose, score: loose.length };
      }
    }
    return null;
  };
  const markedScope = () => {
    const el = queryAll(`[${SCOPE_ATTR}]`).find((node) => node.isConnected && visible(node)) || null;
    return el;
  };

  const NEXT_RE =
    /^(next|continue|save and continue|save & continue|save continue|next step|next page|proceed|review|review (my |your )?application|continue to (next step|review)|go to next step|continue application)$/;
  const SUBMIT_RE =
    /^(submit|submit (my |your |this )?application|send (my |your )?application|apply|apply now|submit and finish|finish|complete (my |your )?application|complete|done|send|submit application)$/;
  const NEVER_ADVANCE =
    /back|previous|cancel|draft|later|withdraw|sign out|log ?out|delete|remove|upload|^add |attach|browse|enter manually|dropbox|google drive|clear|edit/;
  const findAdvance = (scope) => {
    const pool = new Set([
      ...queryAll('button, input[type="submit"], input[type="button"], [role="button"]', scope),
      ...queryAll(
        '[data-automation-id="bottom-navigation-next-button"], [data-automation-id="pageFooterNextButton"], [data-automation-id="pageFooterSubmitButton"], [data-automation-id="reviewSubmitButton"], button[data-test="job-apply-submit"], input#submit_app, button.template-btn-submit, button[data-testid="submit-button"]',
      ),
    ]);
    const out = [];
    for (const el of pool) {
      if (!visible(el)) continue;
      const label = norm(controlText(el));
      if (!label || NEVER_ADVANCE.test(label)) continue;
      let kind = '';
      if (NEXT_RE.test(label)) kind = 'next';
      else if (SUBMIT_RE.test(label)) kind = 'submit';
      else if (
        scope !== document.body &&
        el.type === 'submit' &&
        scope.contains(el) &&
        label.length <= 30
      )
        kind = 'submit';
      if (!kind) continue;
      out.push({ el, kind, label: clip(controlText(el), 60), disabled: !enabled(el) });
    }
    return out;
  };

  const fingerprint = (existingScope) => {
    const scope = existingScope === undefined ? findScope() : existingScope;
    const keys = scope
      ? scope.fields
          .slice(0, 60)
          .map((el) => keyFor(el, kindOf(el) === 'radio' ? 'radio' : kindOf(el)))
          .join(',')
      : '';
    const step = queryAll('[aria-current="step"], [data-automation-id="progressBarActiveStep"]')
      .map((el) => textOf(el, 60))
      .join('|');
    return hash(`${location.pathname}|${step}|${keys}`);
  };

  const collectErrors = async (scope) => {
    const root = scope && scope.isConnected ? scope : document.body;
    const rootControls = fieldControls(root);
    const invalid = new Set();
    for (const el of rootControls) {
      if (el.getAttribute('aria-invalid') === 'true') invalid.add(el);
      else if (el.willValidate && el.validity && !el.validity.valid) invalid.add(el);
    }
    const messages = [];
    for (const node of queryAll(
      '[role="alert"], .error, .field-error, .error-message, .invalid-feedback, [class*="error" i], [data-automation-id="errorMessage"], [id*="error" i]',
      root,
    )) {
      if (!visible(node) || node.querySelector('input, select, textarea')) continue;
      const text = textOf(node, 200);
      if (!text || text.length > 200) continue;
      if (!messages.includes(text)) messages.push(text);
      const box = node.closest(FIELD_BOX);
      const control = box ? fieldControls(box)[0] : null;
      if (control) invalid.add(control);
    }
    const questions = [];
    const seen = new Set();
    for (const el of invalid) {
      if (seen.has(el)) continue;
      const field = await describe(el, root, true, rootControls);
      for (const item of field.els) seen.add(item);
      if (field.type === 'file' || CAPTCHA_FIELD.test(norm(field.label))) continue;
      tag(field);
      questions.push(
        publicQuestion({ ...field, required: true }, { eeo: Boolean(eeoKind(norm(field.label))) }),
      );
    }
    return { questions: questions.slice(0, 20), messages: messages.slice(0, 3) };
  };

  // A file input for the candidate's own photo; never a résumé fallback.
  const PHOTO_FIELD = /\bphoto(graph)?\b|headshot|\bpicture\b|profile (image|pic)|avatar|portrait/;

  const fileInputs = (root) => {
    const inputs = queryAll('input[type="file"]', root).filter(present);
    const described = inputs.map((el) => {
      const box = el.closest(
        '.field, .form-group, [data-automation-id^="formField"], [class*="upload" i], [class*="attachment" i], fieldset, li',
      );
      const label = rawLabel(el) || (box ? ownText(box, 200) : '');
      const signature = norm(
        `${el.name} ${el.id} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-automation-id') || ''} ${label} ${box ? ownText(box, 200) : ''}`,
      );
      const role = /cover/.test(signature)
        ? 'cover'
        : /resume|curriculum|\bcv\b/.test(signature)
          ? 'resume'
          : PHOTO_FIELD.test(signature)
            ? 'photo'
            : 'other';
      const required =
        Boolean(el.required) ||
        el.getAttribute('aria-required') === 'true' ||
        markedRequired(label) ||
        requiredBox(el);
      return {
        el,
        role,
        label:
          cleanLabel(label) ||
          (role === 'cover' ? 'Cover letter' : role === 'photo' ? 'Photo' : 'Resume/CV'),
        required,
      };
    });
    if (!described.some((item) => item.role === 'resume')) {
      const fallback = described.find((item) => item.role === 'other');
      if (fallback) fallback.role = 'resume';
    }
    return described;
  };

  // ---------------------------------------------------------------- commands
  const allowedPasswordSite = (rawUrl) => {
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      return false;
    }
    const origins = Array.isArray(options.allowedOrigins) ? options.allowedOrigins : [];
    if (url.protocol !== 'https:' || !origins.includes(url.origin)) return false;
    const siteKey = String(options.siteKey || '').toLowerCase();
    const separator = siteKey.indexOf(':');
    if (separator < 1) return false;
    const provider = siteKey.slice(0, separator);
    const [host, tenant] = siteKey.slice(separator + 1).split('/');
    if (!host || url.hostname.replace(/^www\./, '') !== host) return false;
    if (
      !tenant ||
      ![
        'greenhouse',
        'lever',
        'ashby',
        'smartrecruiters',
        'workable',
        'breezy',
        'jobvite',
      ].includes(provider)
    ) {
      return true;
    }
    let firstPath;
    try {
      firstPath = decodeURIComponent(url.pathname.split('/')[1] || '').toLowerCase();
    } catch {
      return false;
    }
    return (
      firstPath === tenant ||
      (provider === 'greenhouse' &&
        firstPath === 'embed' &&
        url.searchParams.get('for')?.toLowerCase() === tenant)
    );
  };
  const allowedPasswordOrigin = () =>
    options.expectedUrl === location.href && allowedPasswordSite(location.href);

  const consentBoxes = (root) => {
    const out = [];
    for (const el of queryAll('input[type="checkbox"]', root).filter(present)) {
      const label = rawLabel(el);
      const box = el.closest(FIELD_BOX);
      const visibleText = norm(`${label} ${box ? ownText(box, 300) : ''}`);
      const signature = norm(`${visibleText} ${el.name} ${el.id}`);
      const automation = el.getAttribute('data-automation-id') || '';
      const attestation = LEGAL_ATTEST_RE.test(signature);
      const consent =
        attestation ||
        /createAccountCheckbox|agreement|consent|terms/i.test(automation) ||
        (CONSENT_RE.test(signature) && !NOT_CONSENT.test(signature));
      if (!consent) continue;
      const required =
        Boolean(el.required) ||
        el.getAttribute('aria-required') === 'true' ||
        markedRequired(label) ||
        requiredBox(el) ||
        /createAccountCheckbox/i.test(automation);
      out.push({
        el,
        label: cleanLabel(label) || 'Terms and conditions',
        required,
        attestation,
        autoAllowed:
          PRIVACY_CONSENT_RE.test(signature) &&
          !CONTRACT_TERMS_RE.test(visibleText) &&
          !attestation,
      });
    }
    return out;
  };

  if (command !== 'inspect' && command !== 'wait') {
    let origin = '';
    try {
      const current = new URL(location.href);
      if (current.protocol === 'https:') origin = current.origin;
    } catch {
      // A page without an HTTPS origin cannot receive application data.
    }
    if (
      !origin ||
      options.expectedUrl !== location.href ||
      !Array.isArray(options.allowedOrigins) ||
      !options.allowedOrigins.includes(origin)
    ) {
      return command === 'account' ? { ok: false, reason: 'origin' } : { reason: 'origin' };
    }
  }

  switch (command) {
    case 'inspect': {
      await settle();
      const confirmation = detectConfirmation();
      const captcha = detectCaptcha();
      const blocked = confirmation ? '' : detectBlocked();
      const auth = detectAuth();
      const code = detectCode();
      const scope = auth ? null : findScope();
      const verifyEmail = VERIFY_EMAIL.test(norm(bodyText().slice(0, 5000)));
      const embeddedUrl = scope ? '' : detectEmbedded();
      const { best: apply, avoided: avoidedApply } = scanApply();
      const advanceScope = scope?.el || markedScope() || document.body;
      const advance = findAdvance(advanceScope)[0] || null;
      const authSwitch = {
        signup: Boolean(findAuthSwitch('signup', auth?.button)),
        signin: Boolean(findAuthSwitch('signin', auth?.button)),
      };
      const applicationRoute =
        KNOWN_ATS.test(location.hostname) ||
        /\/(apply|application|candidate)(\/|$)/i.test(location.pathname);
      let kind = 'unknown';
      if (confirmation) kind = 'confirmation';
      else if (captcha.blocking && !scope) kind = 'captcha';
      else if (blocked && !scope) kind = blocked;
      else if (code) kind = 'verify-code';
      else if (auth) kind = auth.mode;
      else if (scope) kind = 'form';
      else if (verifyEmail && !apply) kind = 'verify-email';
      else if (embeddedUrl) kind = 'embedded';
      else if (options.inApplication && advance) kind = 'form';
      else if (apply) kind = 'job';
      else if (avoidedApply) kind = 'third-party-apply';
      else if (authSwitch.signup || authSwitch.signin) kind = 'auth-choice';
      else if (advance && applicationRoute) kind = 'form';
      else if (verifyEmail) kind = 'verify-email';
      const authErrors = auth ? (await collectErrors(auth.container)).messages : [];
      return {
        kind,
        url: safeUrl(),
        pageHref: location.href,
        timeOrigin: performance.timeOrigin,
        title: clip(document.title, 120),
        confirmation,
        captcha,
        auth: auth
          ? {
              mode: auth.mode,
              username: Boolean(auth.username),
              userField: Boolean(auth.userField),
              passwords: auth.passwords.length,
            }
          : null,
        errors: authErrors,
        authSwitch,
        verifyEmail,
        code: Boolean(code),
        embeddedUrl,
        apply: apply ? { label: apply.label, score: apply.score } : null,
        avoidedApply,
        advance: advance
          ? { kind: advance.kind, label: advance.label, disabled: advance.disabled }
          : null,
        form: scope ? { fields: scope.fields.length } : null,
        reviewOnly: kind === 'form' && !scope,
        fingerprint: fingerprint(scope),
      };
    }

    case 'clickApply': {
      const target = findApply();
      if (!target) return { clicked: false };
      const href = target.el.tagName === 'A' ? String(target.el.href || '') : '';
      if (/^https?:/i.test(href)) {
        try {
          const next = new URL(href);
          const here = new URL(location.href);
          const sameDocument =
            next.origin === here.origin &&
            next.pathname === here.pathname &&
            next.search === here.search;
          if (!sameDocument)
            return { clicked: false, navigateTo: next.toString(), label: target.label };
        } catch {
          // Fall through to a click.
        }
      }
      target.el.click();
      await settle();
      return { clicked: true, label: target.label };
    }

    case 'switchAuth': {
      const auth = detectAuth();
      const target = findAuthSwitch(options.to === 'signin' ? 'signin' : 'signup', auth?.button);
      if (!target) return { clicked: false };
      const href = target.el.tagName === 'A' ? String(target.el.href || '') : '';
      if (/^https:/i.test(href) && !href.includes('#'))
        return { clicked: false, navigateTo: href, label: target.label };
      target.el.click();
      await settle();
      return { clicked: true, label: target.label };
    }

    case 'account': {
      if (!allowedPasswordOrigin()) return { ok: false, reason: 'origin' };
      const auth = detectAuth();
      if (!auth) return { ok: false, reason: 'no-auth-form' };
      if (options.mode && auth.mode !== options.mode)
        return { ok: false, reason: 'mode-mismatch', mode: auth.mode };
      if (!auth.username) return { ok: false, reason: 'no-username' };
      const username = String(options.username || '');
      const password = String(options.password || '');
      if (!username || !password) return { ok: false, reason: 'no-credentials' };
      const container = auth.container;
      const consents = consentBoxes(container).filter((item) => item.required && !item.el.checked);
      const attestation = consents.find((item) => item.attestation);
      if (attestation) return { ok: false, reason: 'attestation', consent: attestation.label };
      const manualConsent = consents.find((item) => !item.autoAllowed);
      if (manualConsent) return { ok: false, reason: 'consent', consent: manualConsent.label };
      if (consents.length && options.acceptConsents !== true) {
        return { ok: false, reason: 'consent', consent: consents[0].label };
      }
      const button = authButton(container);
      const form = auth.username.closest('form');
      const action = button?.getAttribute('formaction') || form?.getAttribute('action');
      if (action) {
        try {
          const target = new URL(action, location.href);
          if (!allowedPasswordSite(target.href)) return { ok: false, reason: 'origin' };
        } catch {
          return { ok: false, reason: 'origin' };
        }
      }
      const fill = (el, value) => {
        if (el && value && String(el.value || '') !== value) typeInto(el, value);
      };
      if (auth.mode === 'signup') {
        // New account: the apply email in email fields, the candidate's
        // username in a separate username field (the email when none is set).
        const email = String(options.email || username);
        fill(auth.emailField, email);
        for (const el of auth.confirmEmailFields) fill(el, email);
        if (auth.userField) fill(auth.userField, String(options.siteUsername || email));
      } else {
        fill(auth.username, username);
      }
      for (const field of auth.passwords) {
        // Same form as the username field, on an allowed origin: the only place a password is ever typed.
        if (!container.contains(field) || !container.contains(auth.username)) continue;
        typeInto(field, password);
      }
      if (auth.mode === 'signup') {
        const profile = options.profile || {};
        const parts = String(profile.fullName || '')
          .trim()
          .split(/\s+/)
          .filter(Boolean);
        for (const el of queryAll('input', container)) {
          const inputType = String(el.type || 'text').toLowerCase();
          if (
            ['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'hidden', 'image'].includes(
              inputType,
            )
          )
            continue;
          if (!visible(el) || el.disabled || String(el.value || '').trim()) continue;
          const signature = signatureOf(el);
          if (
            SIGNATURE_RE.test(signature) ||
            /\b(reference|referrer|recruiter|manager|supervisor|spouse|dependent|emergency contact)\b/.test(
              signature,
            )
          )
            continue;
          if (/first ?name|given/.test(signature) && parts[0]) typeInto(el, parts[0]);
          else if (/last ?name|surname|family/.test(signature) && parts.length > 1)
            typeInto(el, parts.slice(1).join(' '));
        }
      }
      for (const item of consents) setChecked(item.el, true);
      if (!button) return { ok: false, reason: 'no-button' };
      if (!enabled(button)) return { ok: false, reason: 'disabled' };
      button.click();
      await settle();
      return { ok: true, clicked: clip(controlText(button), 60), consented: consents.length };
    }

    case 'code': {
      const found = detectCode();
      const code = String(options.code || '').trim();
      if (!found || !code) return { ok: false };
      if (found.inputs.length > 1) {
        const chars = [...code];
        found.inputs.forEach((el, index) => typeInto(el, chars[index] || ''));
      } else {
        typeInto(found.inputs[0], code);
      }
      const button = queryAll('button, input[type="submit"], [role="button"]', found.container)
        .concat(queryAll('button, input[type="submit"], [role="button"]'))
        .find((el) => {
          const label = norm(controlText(el));
          return (
            visible(el) &&
            enabled(el) &&
            /verify|confirm|continue|submit|next|done|sign ?in|activate/.test(label) &&
            !/resend|send (a )?new|back|cancel/.test(label)
          );
        });
      if (button) button.click();
      else found.inputs[0].form?.requestSubmit?.();
      await settle();
      return { ok: true, clicked: Boolean(button) };
    }

    case 'scope': {
      for (const old of queryAll(`[${SCOPE_ATTR}]`)) old.removeAttribute(SCOPE_ATTR);
      const scope = findScope();
      if (!scope) return { ok: false, files: [], fields: 0, captcha: detectCaptcha().blocking };
      scope.el.setAttribute(SCOPE_ATTR, '1');
      return {
        ok: true,
        scopeSelector: `[${SCOPE_ATTR}]`,
        fields: scope.fields.length,
        files: fileInputs(scope.el).map(({ el, role, label, required }) => ({
          role,
          label,
          required,
          empty: !(el.files && el.files.length),
        })),
        captcha: detectCaptcha().blocking,
      };
    }

    case 'attach': {
      const root = markedScope() || document.body;
      const inputs = fileInputs(root);
      const used = new Set();
      const attached = [];
      for (const file of Array.isArray(options.files) ? options.files : []) {
        const target = inputs.find(
          (item) =>
            item.role === file.role &&
            !used.has(item.el) &&
            !(item.el.files && item.el.files.length),
        );
        if (!target || !file.base64) continue;
        try {
          const binary = atob(String(file.base64));
          const bytes = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index += 1)
            bytes[index] = binary.charCodeAt(index);
          const blob = new File([bytes], String(file.name || 'Resume.pdf'), {
            type: String(file.type || 'application/octet-stream'),
          });
          const transfer = new DataTransfer();
          transfer.items.add(blob);
          target.el.files = transfer.files;
          target.el.dispatchEvent(new Event('input', { bubbles: true }));
          target.el.dispatchEvent(new Event('change', { bubbles: true }));
          used.add(target.el);
          if (target.el.files && target.el.files.length) attached.push(file.role);
        } catch {
          // The page rejected scripted files; the runner reports it as a field the user must handle.
        }
      }
      if (attached.length) await settle();
      return { attached };
    }

    case 'complete': {
      const scope = markedScope() || findScope()?.el || document.body;
      const profile = options.profile && typeof options.profile === 'object' ? options.profile : {};
      const accept = options.acceptConsents === true;
      const coverLetter = String(options.coverLetter || '');
      const consentBlocked = [];
      const signatureBlocked = [];
      const attestationBlocked = [];
      const fileBlockers = [];
      const questions = [];
      let consented = 0;
      let eeoFilled = 0;
      let coverPasted = false;
      let captchaField = false;
      const fields = await describeAll(scope, false);
      const consentByElement = new Map(consentBoxes(scope).map((item) => [item.el, item]));
      for (const field of fields) {
        const signature = norm(
          `${field.label} ${field.els.map((el) => `${el.name} ${el.id}`).join(' ')}`,
        );
        if (CAPTCHA_FIELD.test(signature)) {
          captchaField = true;
          continue;
        }
        if (!field.empty) continue;
        if (field.type === 'file') {
          if (field.required) fileBlockers.push(field.label);
          continue;
        }
        if ((field.type === 'text' || field.type === 'textarea') && SIGNATURE_RE.test(signature)) {
          if (field.required) signatureBlocked.push(field.label);
          continue;
        }
        if (LEGAL_ATTEST_RE.test(signature)) {
          if (field.required) attestationBlocked.push(field.label);
          continue;
        }
        if (
          coverLetter &&
          (field.type === 'textarea' || field.type === 'text') &&
          /cover ?letter/.test(signature)
        ) {
          typeInto(field.els[0], coverLetter);
          coverPasted = true;
          continue;
        }
        const eeo = field.kind === 'checkbox' && field.els.length === 1 ? '' : eeoKind(signature);
        if (eeo) {
          const value = eeo === 'eeo' ? '' : String(profile[eeo] || '');
          let done = false;
          if (value && (field.kind === 'select' || field.kind === 'radio')) {
            const texts =
              field.kind === 'select'
                ? selectOptions(field.els[0]).map((o) => o.text)
                : field.els.map(optionLabel);
            const index = eeoPick(texts, value);
            if (index >= 0) {
              if (field.kind === 'select')
                done = selectIndex(field.els[0], selectOptions(field.els[0])[index].index);
              else {
                setChecked(field.els[index], true);
                done = true;
              }
            }
          } else if (value && field.kind === 'listbox') {
            const listed = await openListbox(field.els[0]);
            const index = eeoPick(
              listed.map((option) => textOf(option, 160)),
              value,
            );
            if (index >= 0) {
              listed[index].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
              listed[index].click();
              await settle(Math.min(idleMs, 150), Math.min(maxMs, 1500));
              done = !listboxEmpty(field.els[0]);
            } else {
              await closeListbox(field.els[0]);
            }
          }
          if (done) {
            eeoFilled += 1;
            continue;
          }
          if (field.required) {
            const full = await describe(field.els[0], scope, true);
            tag(full);
            questions.push(publicQuestion(full, { eeo: true }));
          }
          continue;
        }
        const consentItem = field.kind === 'checkbox' ? consentByElement.get(field.els[0]) : null;
        const consent =
          field.kind === 'checkbox'
            ? !field.multiple && Boolean(consentItem)
            : field.type === 'text' || field.type === 'textarea'
              ? false
              : CONSENT_RE.test(signature) &&
                !NOT_CONSENT.test(signature) &&
                /agree|consent|acknowledg|certif|terms|privacy|policy|accept/.test(signature);
        if (consent) {
          if (!field.required) continue;
          if (
            !accept ||
            (consentItem
              ? !consentItem.autoAllowed
              : !PRIVACY_CONSENT_RE.test(signature) || CONTRACT_TERMS_RE.test(norm(field.label)))
          ) {
            consentBlocked.push(field.label);
            continue;
          }
          if (field.kind === 'checkbox') setChecked(field.els[0], true);
          else if (field.kind === 'select') {
            const options = selectOptions(field.els[0]);
            const index = options.findIndex((option) => AGREE_OPTION.test(norm(option.text)));
            if (index >= 0) selectIndex(field.els[0], options[index].index);
            else consentBlocked.push(field.label);
          } else if (field.kind === 'radio') {
            const index = field.els.findIndex((el) => AGREE_OPTION.test(norm(optionLabel(el))));
            if (index >= 0) setChecked(field.els[index], true);
            else consentBlocked.push(field.label);
          }
          consented += 1;
          continue;
        }
        if (!field.required) continue;
        const full = field.kind === 'listbox' ? await describe(field.els[0], scope, true) : field;
        tag(full);
        questions.push(publicQuestion(full));
      }
      return {
        questions: questions.slice(0, 40),
        consentBlocked,
        signatureBlocked,
        attestationBlocked,
        fileBlockers,
        consented,
        eeoFilled,
        coverPasted,
        captcha: captchaField || detectCaptcha().blocking,
      };
    }

    case 'answer': {
      const scope = markedScope() || document.body;
      const applied = [];
      const unmatched = [];
      for (const item of Array.isArray(options.answers) ? options.answers : []) {
        const key = String(item?.key || '');
        const answer = item?.answer == null ? '' : String(item.answer);
        if (!key || !answer.trim()) continue;
        const els = queryAll(`[${KEY_ATTR}="${escapeCss(key)}"]`);
        if (!els.length) {
          unmatched.push({ key, label: '' });
          continue;
        }
        const field = await describe(els[0], scope, false);
        field.els = els.length > 1 ? els : field.els;
        const ok = await applyAnswer(field, answer, options.overwrite === true);
        if (ok) applied.push(key);
        else unmatched.push({ key, label: field.label });
      }
      if (applied.length) await settle(Math.min(idleMs, 300), maxMs);
      return { applied: applied.length, unmatched };
    }

    case 'advance': {
      const scope = markedScope() || findScope()?.el || document.body;
      const controls = findAdvance(scope);
      const pick =
        controls.find((item) => item.kind === 'next') ||
        controls.find((item) => item.kind === 'submit');
      if (!pick) return { kind: '', clicked: '' };
      if (options.dryRun) return { kind: pick.kind, label: pick.label, disabled: pick.disabled };
      if (pick.disabled) return { kind: pick.kind, label: pick.label, disabled: true, clicked: '' };
      const fingerprintBefore = fingerprint();
      const baseline = successMatches();
      pick.el.click();
      await settle();
      const fingerprintAfter = fingerprint();
      const errors = await collectErrors(scope);
      return {
        kind: pick.kind,
        label: pick.label,
        clicked: pick.kind,
        changed: fingerprintBefore !== fingerprintAfter,
        fingerprint: fingerprintAfter,
        baseline,
        errors: errors.questions,
        messages: errors.messages,
        captcha: detectCaptcha().blocking,
      };
    }

    case 'errors': {
      return collectErrors(markedScope() || findScope()?.el || document.body);
    }

    case 'snapshot': {
      const scope = markedScope() || findScope()?.el || document.body;
      const fields = await describeAll(scope, true);
      const items = fields.slice(0, 40).map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type,
        kind: f.kind,
        required: f.required,
        empty: f.empty,
        filled: !f.empty,
        options: f.options
          ?.slice(0, 25)
          .map((o) => (typeof o === 'string' ? o : o.text || o.label || '')),
      }));
      return {
        url: safeUrl(),
        title: clip(document.title, 120),
        step: queryAll('[aria-current="step"], [data-automation-id="progressBarActiveStep"]')
          .map((el) => textOf(el, 60))
          .filter(Boolean)
          .join(' | '),
        fields: items,
      };
    }

    case 'wait': {
      await sleep(Math.max(0, Math.min(Number(options.ms) || 0, 10000)));
      return { ok: true };
    }

    default:
      return { error: 'unknown-command' };
  }
}
