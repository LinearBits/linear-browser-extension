// Selects, listboxes, typeaheads, file attachment and confirmation detection.
export function registerFieldWidgets() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.createFieldWidgets) return ns;
  ns.createFieldWidgets = function createFieldWidgets(core, { idleMs, maxMs }) {
    const {
      clip,
      norm,
      settle,
      visible,
      present,
      queryAll,
      byId,
      textOf,
      ownText,
      rawLabel,
      cleanLabel,
      markedRequired,
      requiredBox,
    } = core;

    // ---------------------------------------------------------------- values
    const nativeSet = (el, prop, value) => ns.setNativeElementProp(el, prop, value);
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

    // ---------------------------------------------------------------- selects and listboxes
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
    const selectIndex = (el, index) => {
      const option = el.options[index];
      if (!option) return false;
      nativeSet(el, 'value', option.value);
      if (el.selectedIndex !== index) el.selectedIndex = index;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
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
      const owned = id ? byId(el, id) : null;
      if (owned) return owned;
      const boxes = queryAll('[role="listbox"]').filter(visible);
      return boxes[boxes.length - 1] || null;
    };
    const listedOptions = (el) => {
      const box = listboxFor(el);
      return box ? queryAll('[role="option"]', box).filter(visible) : [];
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
      return listedOptions(el);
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
    // Manual autofill picks only an option it can name without guessing: the one
    // equal to the answer, else the only one that starts with it.
    const strictPick = (texts, answer) => {
      const target = norm(answer);
      if (!target) return -1;
      const items = texts.map((text) => norm(text));
      for (const test of [
        (option) => option === target,
        (option) => option.startsWith(`${target} `),
      ]) {
        const matches = items
          .map((option, index) => (option && test(option) ? index : -1))
          .filter((index) => index >= 0);
        if (matches.length === 1) return matches[0];
        if (matches.length > 1) return -1;
      }
      return -1;
    };
    // Opens a custom dropdown (or types into a typeahead until options appear)
    // and clicks the option `pick` names. Returns whether the widget now shows a value.
    const chooseListbox = async (el, answer, { pick = pickOption, clearOnMiss = false } = {}) => {
      let options = await openListbox(el);
      let typed = false;
      if (!options.length && el.tagName === 'INPUT') {
        // Typeahead combobox: options only appear once something is typed.
        typeInto(el, answer);
        typed = true;
        el.focus?.();
        await settle(Math.min(idleMs, 300), Math.min(maxMs, 3000));
        options = listedOptions(el);
      }
      const index = pick(
        options.map((option) => textOf(option, 160)),
        answer,
      );
      if (index < 0) {
        if (typed && clearOnMiss) typeInto(el, '');
        await closeListbox(el);
        return false;
      }
      const option = options[index];
      option.scrollIntoView?.({ block: 'nearest' });
      if (typeof PointerEvent === 'function') {
        option.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      }
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      option.click();
      await settle(Math.min(idleMs, 150), Math.min(maxMs, 1500));
      if (listboxEmpty(el)) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await settle(Math.min(idleMs, 150), Math.min(maxMs, 1500));
      }
      return !listboxEmpty(el);
    };

    // ---------------------------------------------------------------- files
    // A file input for the candidate's own photo; never a résumé fallback.
    const PHOTO_FIELD =
      /\bphoto(graph)?\b|headshot|\bpicture\b|profile (image|pic)|avatar|portrait/;
    // `fallback` lets the runner use the only unlabeled upload for the résumé.
    const fileInputs = (root, { fallback = true } = {}) => {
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
          accept: clip(el.getAttribute('accept') || '', 120),
          label:
            cleanLabel(label) ||
            (role === 'cover' ? 'Cover letter' : role === 'photo' ? 'Photo' : 'Resume/CV'),
          required,
        };
      });
      if (fallback && !described.some((item) => item.role === 'resume')) {
        const fallback = described.find((item) => item.role === 'other');
        if (fallback) fallback.role = 'resume';
      }
      return described;
    };
    // Puts each { role, name, type, base64 } file on the first empty input of its
    // role through DataTransfer, the one scripted path browsers accept.
    const attachFiles = (inputs, files) => {
      const used = new Set();
      const attached = [];
      for (const file of Array.isArray(files) ? files : []) {
        const target = inputs.find(
          (item) =>
            item.role === file?.role &&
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
          if (target.el.files && target.el.files.length)
            attached.push({ role: file.role, el: target.el });
        } catch {
          // The page rejected scripted files; the caller reports it as a field the user must handle.
        }
      }
      return attached;
    };

    // ---------------------------------------------------------------- confirmation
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
    // A visible confirmation message, read from headings and status regions only.
    const confirmationText = () => {
      for (const selector of SUCCESS_REGIONS) {
        for (const region of queryAll(selector)) {
          if (!visible(region)) continue;
          const text = textOf(region, 2000);
          if (SUCCESS_TEXT.some((pattern) => pattern.test(text))) return clip(text, 500);
        }
      }
      return '';
    };

    return {
      nativeSet,
      typeInto,
      setChecked,
      PLACEHOLDER,
      selectOptions,
      selectEmpty,
      selectIndex,
      listboxEmpty,
      listboxFor,
      listedOptions,
      openListbox,
      closeListbox,
      pickOption,
      strictPick,
      chooseListbox,
      PHOTO_FIELD,
      fileInputs,
      attachFiles,
      SUCCESS_TEXT,
      SUCCESS_REGIONS,
      confirmationText,
    };
  };
  return ns;
}
registerFieldWidgets.isPageDep = true;
registerFieldWidgets.provides = '__ljPage.createFieldWidgets';
export const createFieldWidgets = (core, opts) =>
  registerFieldWidgets().createFieldWidgets(core, opts);
