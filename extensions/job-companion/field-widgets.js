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
      isChecked,
      suggestionPanel,
      groupQuestion,
      sleep,
    } = core;

    // ---------------------------------------------------------------- values
    const nativeSet = (el, prop, value) => ns.setNativeElementProp(el, prop, value);
    const typeInto = (el, value, { keepFocus = false } = {}) => {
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
      if (keepFocus) {
        el.dispatchEvent(new KeyboardEvent('keyup', { key: text.slice(-1), bubbles: true }));
        return;
      }
      try {
        el.blur?.();
      } catch {
        // Ignore.
      }
    };
    const setChecked = (el, checked) => {
      if (isChecked(el) === checked) return;
      el.click();
      if (el.tagName !== 'BUTTON' && Boolean(el.checked) !== checked) {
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
    // The box that shows a combobox's chosen value beside its input, never the input's own wrapper.
    const comboContainer = (el) =>
      el.parentElement?.closest(
        '[class*="select__control" i], [class*="select__container" i], [class*="select-container" i], [class*="combobox" i]',
      ) ||
      el.parentElement?.closest('[class*="select" i]') ||
      el.parentElement;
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
      const panel = el.tagName === 'INPUT' ? suggestionPanel(el) : null;
      if (panel) return [...panel.children].filter(visible);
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
      const options = listedOptions(el);
      if (options.length || el.tagName !== 'INPUT' || el.getAttribute('aria-expanded') === 'true')
        return options;
      // Greenhouse opens its dropdown only when the mouse button comes back up.
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      el.click();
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
    // One place written two ways: "Austin, TX" is "Austin, Texas, United States".
    const REGIONS =
      'al alabama|ak alaska|az arizona|ar arkansas|ca california|co colorado|ct connecticut|de delaware|dc district of columbia|fl florida|ga georgia|hi hawaii|id idaho|il illinois|in indiana|ia iowa|ks kansas|ky kentucky|la louisiana|me maine|md maryland|ma massachusetts|mi michigan|mn minnesota|ms mississippi|mo missouri|mt montana|ne nebraska|nv nevada|nh new hampshire|nj new jersey|nm new mexico|ny new york|nc north carolina|nd north dakota|oh ohio|ok oklahoma|or oregon|pa pennsylvania|ri rhode island|sc south carolina|sd south dakota|tn tennessee|tx texas|ut utah|vt vermont|va virginia|wa washington|wv west virginia|wi wisconsin|wy wyoming|ab alberta|bc british columbia|mb manitoba|nb new brunswick|nl newfoundland and labrador|ns nova scotia|on ontario|pe prince edward island|qc quebec|sk saskatchewan|us united states|usa united states|uk united kingdom';
    const regionNames = new Map(
      REGIONS.split('|').map((entry) => [entry.split(' ')[0], entry.slice(entry.indexOf(' ') + 1)]),
    );
    const placeParts = (value) =>
      String(value || '')
        .split(',')
        .map((part, index) => (index ? regionNames.get(norm(part)) || norm(part) : norm(part)))
        .filter(Boolean);
    const pickPlace = (texts, answer) => {
      const [city, ...rest] = placeParts(answer);
      if (!city || !rest.length) return -1;
      const matches = texts
        .map((text, index) => ({ index, parts: placeParts(text) }))
        .filter(({ parts }) => parts[0] === city && rest.every((part) => parts.includes(part)))
        .sort((a, b) => a.parts.length - b.parts.length);
      return matches.length ? matches[0].index : -1;
    };
    // Suggestions come from the page's server, so they get a few seconds to arrive.
    const suggestionsFor = async (el, text) => {
      typeInto(el, text, { keepFocus: true });
      await settle(Math.min(idleMs, 300), Math.min(maxMs, 3000));
      const until = Date.now() + Math.min(maxMs, 4 * idleMs);
      let options = listedOptions(el);
      while (!options.length && Date.now() < until) {
        await sleep(Math.min(idleMs, 150));
        options = listedOptions(el);
      }
      return options;
    };
    // Opens a custom dropdown (or types into a typeahead until options appear)
    // and clicks the option `pick` names. Returns whether the widget now shows a value.
    const chooseListbox = async (el, answer, { pick = pickOption, clearOnMiss = false } = {}) => {
      const choose = (listed) => {
        const texts = listed.map((option) => textOf(option, 160));
        // "Austin" does not say which of the suggested Austins: leave it for the person.
        const starts = texts.filter((text) => norm(text).startsWith(`${norm(answer)} `));
        const picked = typed && starts.length > 1 ? strictPick(texts, answer) : pick(texts, answer);
        return picked < 0 ? pickPlace(texts, answer) : picked;
      };
      let typed = false;
      let options = await openListbox(el);
      let index = choose(options);
      if (!options.length && el.tagName === 'INPUT') {
        // Typeahead combobox: options only appear once something is typed. Place
        // lookups often know the city but not "City, ST".
        typed = true;
        const [city, ...region] = String(answer).split(',');
        for (const text of region.length ? [city.trim(), String(answer)] : [String(answer)]) {
          options = await suggestionsFor(el, text);
          index = choose(options);
          if (index >= 0) break;
        }
      }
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
    // Greenhouse names an upload, and marks it required, on the group around its button.
    const uploadGroup = (el) => el.closest?.('[role="group"][aria-labelledby]') || null;
    // `fallback` lets the runner use the only unlabeled upload for the résumé.
    const fileInputs = (root, { fallback = true } = {}) => {
      const inputs = queryAll('input[type="file"]', root).filter(present);
      const described = inputs.map((el) => {
        const box = el.closest(
          '.field, .form-group, [data-automation-id^="formField"], [class*="upload" i], [class*="attachment" i], fieldset, li',
        );
        const group = uploadGroup(el);
        const label =
          (group ? groupQuestion([el]) : rawLabel(el)) || (box ? ownText(box, 200) : '');
        const signature = norm(
          `${el.name} ${el.id} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-automation-id') || ''} ${label} ${box ? ownText(box, 200) : ''}`,
        );
        // Ashby's "Autofill from resume" reads a file but does not attach it.
        const role = /\bauto ?fill\b/.test(signature)
          ? 'autofill'
          : /cover/.test(signature)
            ? 'cover'
            : /resume|curriculum|\bcv\b/.test(signature)
              ? 'resume'
              : PHOTO_FIELD.test(signature)
                ? 'photo'
                : 'other';
        const required =
          Boolean(el.required) ||
          el.getAttribute('aria-required') === 'true' ||
          group?.getAttribute('aria-required') === 'true' ||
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
        const fallback =
          described.find((item) => item.role === 'other') ||
          described.find((item) => item.role === 'autofill');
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
      uploadGroup,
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
