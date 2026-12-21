// Pass 0 (custom field rules), Pass 1 (ATS selector maps), and Pass 1b
// (repeating work-history and education sections) for fill.js (pageDep registrar).
export function registerFillPassMapped() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.runFillMappedPasses) return ns;
  ns.runFillMappedPasses = async function runFillMappedPasses({
    vault,
    href,
    url,
    aiApplyCoreOnly,
    atsMaps,
    fe,
    matcher,
    domOps,
    state,
    createSectionFiller,
  }) {
    const visible = fe.visible;
    const {
      workHistory,
      education,
      roleToValue,
      roleToChoice,
      roleValue,
      CONSENT_ROLES,
      consentRe,
      reversedChoice,
      signature,
      unsafeProfileField,
      choiceSignature,
    } = matcher;
    const {
      applicationScopes,
      scopedQuery,
      offscreenTrap,
      fillable,
      dryRun,
      selectedKeys,
      previewedElements,
      previewItems,
      setMeta,
      withApprovedAdd,
      isEmpty,
      setValue,
      setContentEditable,
      selectEmpty,
      setSelect,
      setRadio,
      setCheckbox,
      runListbox,
    } = domOps;
    const { coverage, note, customFilled, mapClaimed, sectionClaimed } = state;

    // Pass 0 — User-defined custom field overrides
    let pageHost = '';
    try {
      const rawHref = href || (typeof location !== 'undefined' ? location.href : '') || '';
      pageHost = new URL(rawHref).hostname.toLowerCase();
    } catch {
      pageHost = '';
    }
    const ruleMatchesHost = (ruleHost) => {
      const cleanRuleHost = String(ruleHost || '')
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/:\d+$/, '')
        .replace(/^\.+/, '');
      if (!cleanRuleHost) return true;
      if (!pageHost) return false;
      return pageHost === cleanRuleHost || pageHost.endsWith(`.${cleanRuleHost}`);
    };
    if (Array.isArray(vault.customFieldRules)) {
      for (const rule of vault.customFieldRules) {
        if (!rule || !rule.selector || !rule.role) continue;
        if (!ruleMatchesHost(rule.host)) continue;
        const targetRole = String(rule.role).trim();
        if (aiApplyCoreOnly && !Object.prototype.hasOwnProperty.call(roleToValue, targetRole))
          continue;
        if (aiApplyCoreOnly && roleToValue[targetRole] === 'salaryExpectation') continue;
        const strategy = String(rule.strategy || 'text').toLowerCase();
        if (strategy === 'file') continue;
        let matches = [];
        try {
          matches = scopedQuery(rule.selector);
        } catch {
          continue;
        }
        const candidates = matches.filter(
          (el) =>
            el &&
            !el.disabled &&
            visible(el) &&
            !customFilled.has(el) &&
            (CONSENT_ROLES.has(targetRole) || !unsafeProfileField(el, targetRole)),
        );
        if (!candidates.length) continue;
        if (
          targetRole in roleToChoice &&
          candidates.some((el) => reversedChoice.test(choiceSignature(el)))
        ) {
          continue;
        }
        if (CONSENT_ROLES.has(targetRole) || consentRe.test(targetRole)) {
          coverage.consent += 1;
          note({ role: targetRole, selector: rule.selector, strategy, via: 'custom' }, 'consent');
          continue;
        }
        const fallbackVaultVal =
          typeof vault[targetRole] === 'string' || typeof vault[targetRole] === 'number'
            ? String(vault[targetRole])
            : '';
        const val = roleValue(targetRole) || fallbackVaultVal;
        if (!val) continue;
        setMeta({ role: targetRole, via: 'custom', required: false });

        if (strategy === 'select') {
          for (const el of candidates) {
            if (el.tagName !== 'SELECT') continue;
            if (consentRe.test(signature(el))) {
              coverage.consent += 1;
              note(
                { role: targetRole, selector: rule.selector, strategy: 'select', via: 'custom' },
                'consent',
              );
              continue;
            }
            if (selectEmpty(el) && setSelect(el, val)) {
              customFilled.add(el);
              state.filled += 1;
              coverage.filled += 1;
              note(
                { role: targetRole, selector: rule.selector, strategy: 'select', via: 'custom' },
                'filled',
              );
            }
          }
          continue;
        }

        if (strategy === 'radio') {
          const group = candidates.filter((el) => (el.type || '').toLowerCase() === 'radio');
          if (!group.length) continue;
          if (group.some((el) => consentRe.test(signature(el)))) {
            coverage.consent += 1;
            note(
              { role: targetRole, selector: rule.selector, strategy: 'radio', via: 'custom' },
              'consent',
            );
            continue;
          }
          if (
            !group.some((el) => el.checked || previewedElements.has(el)) &&
            setRadio(group, val)
          ) {
            for (const el of group) customFilled.add(el);
            state.filled += 1;
            coverage.filled += 1;
            note(
              { role: targetRole, selector: rule.selector, strategy: 'radio', via: 'custom' },
              'filled',
            );
          }
          continue;
        }

        if (strategy === 'contenteditable') {
          for (const el of candidates) {
            if (
              !el.isContentEditable &&
              el.getAttribute?.('contenteditable') !== 'true' &&
              el.contentEditable !== 'true'
            ) {
              continue;
            }
            if (consentRe.test(signature(el))) {
              coverage.consent += 1;
              note(
                {
                  role: targetRole,
                  selector: rule.selector,
                  strategy: 'contenteditable',
                  via: 'custom',
                },
                'consent',
              );
              continue;
            }
            if (
              !previewedElements.has(el) &&
              !String(el.textContent || '').trim() &&
              setContentEditable(el, val)
            ) {
              customFilled.add(el);
              state.filled += 1;
              coverage.filled += 1;
              note(
                {
                  role: targetRole,
                  selector: rule.selector,
                  strategy: 'contenteditable',
                  via: 'custom',
                },
                'filled',
              );
            }
          }
          continue;
        }

        for (const el of candidates) {
          if (!fillable(el)) continue;
          if (consentRe.test(signature(el))) {
            coverage.consent += 1;
            note(
              { role: targetRole, selector: rule.selector, strategy: 'text', via: 'custom' },
              'consent',
            );
            continue;
          }
          if (isEmpty(el) && setValue(el, val)) {
            customFilled.add(el);
            state.filled += 1;
            coverage.filled += 1;
            note(
              { role: targetRole, selector: rule.selector, strategy: 'text', via: 'custom' },
              'filled',
            );
          }
        }
      }
    }

    // Pass 1 — exact per-ATS descriptors for the detected platform.
    const atsHost = (() => {
      try {
        return new URL(url).hostname.toLowerCase();
      } catch {
        return '';
      }
    })();
    const ats = atsHost ? atsMaps.find((m) => m.test.test(atsHost)) : undefined;
    if (ats) {
      for (const field of ats.fields) {
        const role = field.role;
        const strategy = field.strategy || 'text';
        const base = {
          role,
          selector: field.selector,
          strategy,
          required: Boolean(field.required),
          via: 'map',
        };
        coverage.mapped += 1;

        let elements = [];
        try {
          elements = scopedQuery(field.selector);
        } catch {
          coverage.notFound += 1;
          note(base, 'not-found');
          continue;
        }
        const present = elements.filter((el) => el && !el.disabled && visible(el));
        const candidates = present.filter(
          (el) => CONSENT_ROLES.has(role) || !unsafeProfileField(el, role),
        );
        if (!candidates.length) {
          if (present.length) {
            coverage.skipped += 1;
            note(base, 'skipped');
          } else {
            coverage.notFound += 1;
            note(base, 'not-found');
          }
          continue;
        }
        coverage.resolved += 1;
        if (
          role in roleToChoice &&
          candidates.some((el) => reversedChoice.test(choiceSignature(el)))
        ) {
          note(base, 'no-value');
          continue;
        }
        if (CONSENT_ROLES.has(role)) {
          coverage.consent += 1;
          note(base, 'consent');
          continue;
        }
        if (strategy === 'file') {
          coverage.attach += 1;
          note(base, 'attach');
          continue;
        }
        const value = roleValue(role);
        if (!value) {
          if (strategy === 'text') for (const el of candidates) mapClaimed.add(el);
          note(base, 'no-value');
          continue;
        }
        const fieldMeta = { role, via: 'map', required: Boolean(field.required) };
        setMeta(fieldMeta);

        if (strategy === 'select') {
          const el = candidates.find((c) => c.tagName === 'SELECT') || candidates[0];
          if (!selectEmpty(el)) {
            coverage.skipped += 1;
            note(base, 'skipped');
          } else if (setSelect(el, value)) {
            state.filled += 1;
            coverage.filled += 1;
            note(base, 'filled');
          } else {
            note(base, 'unmatched');
          }
          continue;
        }

        if (strategy === 'radio') {
          const group = candidates.filter((c) => (c.type || '').toLowerCase() === 'radio');
          if (group.some((c) => c.checked || previewedElements.has(c))) {
            coverage.skipped += 1;
            note(base, 'skipped');
          } else if (group.length && setRadio(group, value)) {
            state.filled += 1;
            coverage.filled += 1;
            note(base, 'filled');
          } else {
            note(base, 'unmatched');
          }
          continue;
        }

        if (strategy === 'contenteditable') {
          const el = candidates[0];
          if (previewedElements.has(el) || String(el.textContent || '').trim()) {
            coverage.skipped += 1;
            note(base, 'skipped');
          } else if (setContentEditable(el, value)) {
            state.filled += 1;
            coverage.filled += 1;
            note(base, 'filled');
          } else {
            coverage.skipped += 1;
            note(base, 'skipped');
          }
          continue;
        }

        const target = candidates.find(fillable);
        const combo = target ? null : candidates.find((el) => fe.kindOf(el) === 'listbox');
        if (combo) {
          if (!fe.listboxEmpty(combo) || previewedElements.has(combo)) {
            coverage.skipped += 1;
            note(base, 'skipped');
          } else if (await runListbox(combo, value, fieldMeta)) {
            state.filled += 1;
            coverage.filled += 1;
            note(base, 'filled');
          } else {
            note(base, 'unmatched');
          }
        } else if (!target) {
          coverage.notFound += 1;
          note(base, 'not-found');
        } else if (!isEmpty(target)) {
          coverage.skipped += 1;
          note(base, 'skipped');
        } else if (setValue(target, value)) {
          state.filled += 1;
          coverage.filled += 1;
          note(base, 'filled');
        } else {
          coverage.skipped += 1;
          note(base, 'skipped');
        }
      }
    }

    // Pass 1b — repeating work-history and education entries.
    if (!aiApplyCoreOnly) {
      const sectionValue = async (el, meta, write) => {
        setMeta(meta);
        if (!(await write())) return false;
        state.filled += 1;
        coverage.generic += 1;
        note(
          { role: meta.role, selector: null, strategy: 'text', required: false, via: 'section' },
          'filled',
        );
        return true;
      };
      const dateInput = (el) =>
        el.tagName === 'INPUT' &&
        ['month', 'date', 'number'].includes(String(el.type || '').toLowerCase()) &&
        !el.disabled &&
        !el.readOnly &&
        visible(el) &&
        !offscreenTrap(el);
      const sections = createSectionFiller({
        fe,
        scopes: () => applicationScopes.filter(Boolean),
        dryRun,
        entries: { work: workHistory, education },
        canAdd: (key) => !selectedKeys || selectedKeys.has(key),
        approved: withApprovedAdd,
        claim: (el) => {
          mapClaimed.add(el);
          sectionClaimed.add(el);
        },
        previewAdd: (item) =>
          previewItems.push({
            key: item.key,
            label: item.label,
            role: item.type === 'work' ? 'workHistory' : 'education',
            strategy: 'add-section',
            via: 'section',
            required: false,
            currentValue: '',
            nextValue: item.nextValue,
          }),
        noteAdd: (type, clicks) => {
          if (!clicks) return;
          const role = type === 'work' ? 'workHistory' : 'education';
          note(
            {
              role,
              selector: null,
              strategy: 'add-section',
              required: false,
              via: 'section',
              clicks,
            },
            'added',
          );
        },
        text: (el, value, meta) =>
          sectionValue(
            el,
            meta,
            async () => (fillable(el) || dateInput(el)) && isEmpty(el) && setValue(el, value),
          ),
        select: (el, text, meta) =>
          sectionValue(el, meta, async () => selectEmpty(el) && setSelect(el, text)),
        listbox: (el, value, meta) => sectionValue(el, meta, () => runListbox(el, value, meta)),
        check: (el, meta) => sectionValue(el, meta, async () => setCheckbox(el)),
      });
      await sections.run();
    }

    return { ats };
  };
  return ns;
}
registerFillPassMapped.isPageDep = true;
registerFillPassMapped.provides = '__ljPage.runFillMappedPasses';
