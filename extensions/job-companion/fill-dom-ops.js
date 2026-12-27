// Scope discovery, DOM field mutation primitives, dry-run preview collection,
// and undo tracking for fill.js (pageDep registrar).
export function registerFillDomOps() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.createFillDomOps) return ns;
  ns.createFillDomOps = function createFillDomOps({
    vault,
    fe,
    matcher,
    pageUrl,
    knownAts,
    probeOnly,
  }) {
    const { norm, labelFor } = matcher;
    const visible = fe.visible;

    let applicationRoute = false;
    if (pageUrl)
      applicationRoute = /\/(?:job|jobs|apply|application|candidate)(?:\/|$)/i.test(
        pageUrl.pathname,
      );

    const likelyApplicationScope = (scope) => {
      if (!scope || !visible(scope)) return false;
      let controls = [];
      try {
        controls = [...scope.querySelectorAll('input, textarea, select, button')].slice(0, 160);
      } catch {
        return false;
      }
      const fields = controls
        .map((field) =>
          [
            field.type,
            field.name,
            field.id,
            field.autocomplete,
            field.placeholder,
            field.textContent,
            field.getAttribute?.('aria-label'),
          ]
            .filter(Boolean)
            .join(' '),
        )
        .join(' ');
      const action = String(scope.action || '');
      // Without accents: "Résumé" is the word the tests below look for.
      const signatureText =
        `${action} ${scope.getAttribute?.('aria-label') || ''} ${String(scope.textContent || '').slice(0, 5000)} ${fields}`
          .normalize('NFKD')
          .replace(/[\u0300-\u036f]/g, '');
      const applicationSignal =
        /\b(job application|employment application|application for|apply(?:ing)? (?:for|to)|candidate|resume|curriculum\s+vitae|cover\s+letter|submit(?: my| the)? application)\b/i.test(
          signatureText,
        ) || /\/(?:apply|application)(?:\/|$)/i.test(action);
      const jobSignal =
        /\b(job|employment|career|candidate|resume|curriculum\s+vitae|cover\s+letter|work authorization|salary expectation|years of experience)\b/i.test(
          signatureText,
        );
      const identityKinds = [
        /\be-?mail\b/i,
        /\b(?:phone|telephone|mobile)\b/i,
        /\bfirst[ _-]?name\b/i,
        /\blast[ _-]?name\b/i,
        /\bfull[ _-]?name\b/i,
      ].filter((pattern) => pattern.test(signatureText)).length;
      const documentSignal =
        /\b(resume|curriculum\s+vitae|cover\s+letter|\bcv\b)\b/i.test(signatureText) ||
        controls.some((field) => String(field.type || '').toLowerCase() === 'file');
      const loginSignal =
        controls.some((field) => String(field.type || '').toLowerCase() === 'password') ||
        /\b(?:log ?in|sign ?in|create account)\b/i.test(signatureText);
      const auxiliarySignal = /\b(?:contact|support|newsletter|subscribe|mailing list)\b/i.test(
        signatureText,
      );
      const searchSignal = controls.some(
        (field) =>
          String(field.type || '').toLowerCase() === 'search' ||
          /\bsearch\b/i.test(
            `${field.name || ''} ${field.id || ''} ${field.getAttribute?.('aria-label') || ''}`,
          ),
      );
      if (loginSignal || searchSignal) return false;
      if (auxiliarySignal && !documentSignal && identityKinds < 2) return false;
      if (applicationSignal && jobSignal && (identityKinds >= 1 || documentSignal)) return true;
      return knownAts && applicationRoute && (identityKinds >= 2 || documentSignal);
    };

    let forcedScopes = [];
    if (!probeOnly && typeof vault.scopeSelector === 'string' && vault.scopeSelector) {
      forcedScopes = fe.queryAll(vault.scopeSelector).filter(visible).slice(0, 4);
    }
    let bareScope = '';
    let applicationScopes = forcedScopes;
    if (!applicationScopes.length) {
      const found = fe.findScopes({ acceptForm: likelyApplicationScope });
      const forms = found.filter((scope) => scope.kind === 'form');
      const flows = found.filter((scope) => scope.kind === 'flow');
      if (forms.length) {
        applicationScopes = forms.map((scope) => scope.el);
      } else if (flows.length) {
        applicationScopes = flows.map((scope) => scope.el);
        bareScope = 'flow';
      } else if (found[0]?.kind === 'body') {
        applicationScopes = [found[0].el];
        bareScope = 'body';
      }
    }
    if (probeOnly || !applicationScopes.length) {
      return { applicationScopes };
    }

    const allowedControl = (el) =>
      !bareScope || (!fe.searchish(el) && !(bareScope === 'body' && fe.insideForm(el)));
    const scopedQuery = (selector) => {
      const found = new Set();
      for (const scope of applicationScopes) {
        for (const el of fe.queryAll(selector, scope)) found.add(el);
      }
      return [...found].filter(allowedControl);
    };

    const offscreenTrap = (el) => {
      if (!(el.tabIndex < 0) || typeof el.getBoundingClientRect !== 'function') return false;
      const box = el.getBoundingClientRect();
      const { scrollX = 0, scrollY = 0 } = globalThis;
      return (
        box.width <= 1 || box.height <= 1 || box.right + scrollX <= 0 || box.bottom + scrollY <= 0
      );
    };

    const fillable = (el) => {
      if (!el || el.disabled || el.readOnly) return false;
      if (!visible(el) || offscreenTrap(el)) return false;
      if (el.tagName === 'TEXTAREA') return true;
      if (el.tagName !== 'INPUT' || fe.kindOf(el) === 'listbox') return false;
      const t = (el.type || 'text').toLowerCase();
      return ['text', 'email', 'tel', 'url'].includes(t);
    };

    const dryRun = vault.dryRun === true;
    const selectedKeys = Array.isArray(vault.selectedFieldKeys)
      ? new Set(vault.selectedFieldKeys.map(String))
      : null;
    const previewedElements = new Set();
    const previewItems = [];
    const undoEntries = [];
    let currentMeta = { role: 'field', via: 'auto', required: false };
    let approvedAdd = false;
    const setMeta = (meta) => {
      currentMeta = meta;
    };
    const withApprovedAdd = async (run) => {
      approvedAdd = true;
      try {
        return await run();
      } finally {
        approvedAdd = false;
      }
    };
    const skipKey = (key) => Boolean(selectedKeys) && !selectedKeys.has(key) && !approvedAdd;

    const fieldMetaKey = (el, meta) => {
      const ident = el?.id
        ? `#${el.id}`
        : el?.name
          ? `[name=${el.name}]`
          : norm(
              labelFor(el) ||
                el?.placeholder ||
                el?.getAttribute?.('aria-label') ||
                meta?.role ||
                'field',
            ).slice(0, 48);
      return `${meta?.via || 'auto'}:${meta?.role || 'field'}:${ident}`;
    };

    const fieldDisplayLabel = (el, meta) => {
      const raw = String(
        fe.cleanLabel(fe.rawLabel(el)) ||
          el?.getAttribute?.('aria-label') ||
          el?.placeholder ||
          el?.name ||
          el?.id ||
          meta?.role ||
          'Field',
      )
        .replace(/\s+/g, ' ')
        .trim();
      return raw.slice(0, 80) || meta?.role || 'Field';
    };

    const isEmpty = (el) => !previewedElements.has(el) && !(el.value && el.value.trim());

    const highlighted = (globalThis.__linearJobHighlighted ||= new WeakSet());
    const highlight = (el) => {
      // A second fill within the flash must not take the flash for the page's own outline.
      if (highlighted.has(el)) return;
      const prev = el.style.outline;
      highlighted.add(el);
      el.style.outline = '2px solid #6366f1';
      setTimeout(() => {
        highlighted.delete(el);
        el.style.outline = prev;
      }, 1500);
    };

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

    const dispatchValueEvents = (el, value) => {
      try {
        el.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertFromPaste',
            data: String(value ?? ''),
          }),
        );
      } catch {
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const setValue = (el, value) => {
      const key = fieldMetaKey(el, currentMeta);
      if (skipKey(key)) return false;
      previewItems.push({
        key,
        label: fieldDisplayLabel(el, currentMeta),
        role: currentMeta.role,
        strategy: 'text',
        via: currentMeta.via,
        required: Boolean(currentMeta.required),
        currentValue: String(el.value || ''),
        nextValue: String(value),
      });
      if (dryRun) {
        previewedElements.add(el);
        return true;
      }
      undoEntries.push({ kind: 'value', el, prevValue: String(el.value || '') });
      nativeSet(el, 'value', value);
      dispatchValueEvents(el, value);
      if (!String(el.value || '').trim()) {
        previewItems.pop();
        return false;
      }
      highlight(el);
      return true;
    };

    const setContentEditable = (el, value) => {
      const key = fieldMetaKey(el, currentMeta);
      if (skipKey(key)) return false;
      previewItems.push({
        key,
        label: fieldDisplayLabel(el, currentMeta),
        role: currentMeta.role,
        strategy: 'contenteditable',
        via: currentMeta.via,
        required: Boolean(currentMeta.required),
        currentValue: String(el.textContent || ''),
        nextValue: String(value),
      });
      if (dryRun) {
        previewedElements.add(el);
        return true;
      }
      undoEntries.push({ kind: 'contenteditable', el, prevValue: String(el.textContent || '') });
      el.textContent = value;
      dispatchValueEvents(el, value);
      highlight(el);
      return true;
    };

    const placeholderText = /^(select|choose|please|none|n a|no selection)\b|^$/;

    const selectEmpty = (el) => {
      if (previewedElements.has(el)) return false;
      if (el.selectedIndex < 0) return true;
      const opt = el.options[el.selectedIndex];
      if (!opt) return true;
      if (!String(opt.value || '').trim()) return true;
      return el.selectedIndex === 0 && placeholderText.test(norm(opt.textContent));
    };

    const preservedSelectValues = new Map(
      scopedQuery('select')
        .filter((el) => !selectEmpty(el))
        .map((el) => [el, el.value]),
    );

    const declines =
      /decline|prefer not|do ?n ?t wish|not to (say|answer|identify)|not disclose|choose not|no response/;

    const optionMatches = (text, target) => {
      const a = norm(text);
      const b = norm(target);
      if (!a || !b) return false;
      if (b === 'yes' || b === 'no') return a === b || a.startsWith(b + ' ');
      if (a === b) return true;
      return declines.test(b) && declines.test(a);
    };

    const setSelect = (el, target) => {
      for (const opt of el.options) {
        if (opt.disabled || !optionMatches(opt.textContent, target)) continue;
        const key = fieldMetaKey(el, currentMeta);
        if (skipKey(key)) return false;
        previewItems.push({
          key,
          label: fieldDisplayLabel(el, currentMeta),
          role: currentMeta.role,
          strategy: 'select',
          via: currentMeta.via,
          required: Boolean(currentMeta.required),
          currentValue: String(el.options[el.selectedIndex]?.textContent || '').trim(),
          nextValue: String(opt.textContent || opt.value || '').trim(),
        });
        if (dryRun) {
          previewedElements.add(el);
          return true;
        }
        undoEntries.push({
          kind: 'select',
          el,
          prevValue: String(el.value || ''),
          prevSelectedIndex: el.selectedIndex,
        });
        nativeSet(el, 'value', opt.value);
        if (typeof opt.index === 'number' && el.selectedIndex !== opt.index) {
          el.selectedIndex = opt.index;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        highlight(el);
        return true;
      }
      return false;
    };

    const commitRadio = (group, el, choice) => {
      const key = fieldMetaKey(el, currentMeta);
      if (skipKey(key)) return false;
      previewItems.push({
        key,
        label: currentMeta.labelOverride || fieldDisplayLabel(el, currentMeta),
        role: currentMeta.role,
        strategy: 'radio',
        via: currentMeta.via,
        required: Boolean(currentMeta.required),
        currentValue: '',
        nextValue: String(choice).trim(),
      });
      if (dryRun) {
        for (const item of group) previewedElements.add(item);
        return true;
      }
      undoEntries.push({
        kind: 'radio',
        group,
        states: group.map((item) => ({ el: item, checked: fe.isChecked(item) })),
      });
      if (el.tagName === 'BUTTON') {
        fe.setChecked(el, true);
        highlight(el);
        return true;
      }
      nativeSet(el, 'checked', true);
      el.dispatchEvent(new Event('click', { bubbles: true }));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      highlight(el);
      return true;
    };

    const setRadio = (group, target) => {
      for (const el of group) {
        let own = labelFor(el);
        const question = el.getAttribute('aria-label');
        if (
          /(^|\.)linkedin\.com$/i.test(location.hostname) &&
          question &&
          (!own.trim() || own.trim() === question)
        ) {
          let row = el.parentElement;
          for (let depth = 0; row && depth < 3; depth += 1, row = row.parentElement) {
            if (row.querySelectorAll('input, select, textarea').length !== 1) break;
            const choices = [...row.querySelectorAll('p')]
              .filter(visible)
              .map((node) => String(node.textContent || '').trim())
              .filter((text) => text && text !== question);
            if (choices.length === 1) {
              own = choices[0];
              break;
            }
            if (choices.length > 1) break;
          }
        }
        own = own || el.value || (el.tagName === 'BUTTON' ? el.textContent.trim() : '');
        if (!optionMatches(own, target) && !optionMatches(el.value, target)) continue;
        return commitRadio(group, el, own || target);
      }
      return false;
    };

    const setCheckbox = (el) => {
      if (el.checked || previewedElements.has(el)) return false;
      const key = fieldMetaKey(el, currentMeta);
      if (skipKey(key)) return false;
      previewItems.push({
        key,
        label: fieldDisplayLabel(el, currentMeta),
        role: currentMeta.role,
        strategy: 'checkbox',
        via: currentMeta.via,
        required: Boolean(currentMeta.required),
        currentValue: '',
        nextValue: 'Checked',
      });
      if (dryRun) {
        previewedElements.add(el);
        return true;
      }
      undoEntries.push({ kind: 'radio', group: [el], states: [{ el, checked: false }] });
      fe.setChecked(el, true);
      highlight(el);
      return Boolean(el.checked);
    };

    const runListbox = async (el, value, meta, pick = fe.strictPick) => {
      if (previewedElements.has(el) || !fe.listboxEmpty(el)) return false;
      const key = fieldMetaKey(el, meta);
      if (skipKey(key)) return false;
      const item = {
        key,
        label: fieldDisplayLabel(el, meta),
        role: meta.role,
        strategy: 'listbox',
        via: meta.via,
        required: Boolean(meta.required),
        currentValue: '',
        nextValue: String(value),
      };
      if (dryRun) {
        previewItems.push(item);
        previewedElements.add(el);
        return true;
      }
      const prevValue = el.tagName === 'INPUT' ? String(el.value || '') : null;
      if (!(await fe.chooseListbox(el, value, { pick, clearOnMiss: true }))) return false;
      previewItems.push(item);
      if (prevValue !== null) undoEntries.push({ kind: 'listbox', el, prevValue });
      highlight(el);
      return true;
    };

    const finishUndo = () => {
      if (dryRun || !undoEntries.length) return;
      const earlier = Array.isArray(globalThis.__linearJobAutofillUndo)
        ? globalThis.__linearJobAutofillUndo
        : [];
      globalThis.__linearJobAutofillUndo = [...earlier, ...undoEntries];
    };

    const replaceUndo = () => {
      if (!dryRun && undoEntries.length > 0) {
        globalThis.__linearJobAutofillUndo = undoEntries;
      }
    };

    const restorePreservedSelects = () => {
      for (const [el, value] of preservedSelectValues) {
        if (el.value !== value) {
          nativeSet(el, 'value', value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    };

    return {
      applicationScopes,
      allowedControl,
      scopedQuery,
      offscreenTrap,
      fillable,
      dryRun,
      selectedKeys,
      previewedElements,
      previewItems,
      undoEntries,
      setMeta,
      withApprovedAdd,
      isEmpty,
      highlight,
      nativeSet,
      setValue,
      setContentEditable,
      selectEmpty,
      setSelect,
      setRadio,
      commitRadio,
      setCheckbox,
      runListbox,
      finishUndo,
      replaceUndo,
      restorePreservedSelects,
    };
  };
  return ns;
}
registerFillDomOps.isPageDep = true;
registerFillDomOps.provides = '__ljPage.createFillDomOps';
