// Field inspection, error collection, completion, answer application, and
// sanitized snapshots for ai-apply-page.js (pageDep registrar).
export function registerAiApplyPageFields() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.createAiApplyFields) return ns;
  ns.createAiApplyFields = function createAiApplyFields({
    engine,
    detectors,
    options,
    idleMs,
    maxMs,
    KEY_ATTR,
    safeUrl,
  }) {
    const {
      clip,
      norm,
      escapeCss,
      settle,
      visible,
      present,
      queryAll,
      textOf,
      FIELD_BOX,
      cleanLabel,
      rawLabel,
      groupQuestion,
      optionLabel,
      markedRequired,
      requiredBox,
      kindOf,
      fieldControls,
      scopeFields,
      keyFor,
      yesNoButtons,
      isChecked,
      uploadGroup,
      typeInto,
      setChecked,
      selectOptions,
      selectEmpty,
      selectIndex,
      listboxEmpty,
      openListbox,
      closeListbox,
      pickOption,
      chooseListbox,
      findScope,
    } = engine;

    const {
      CONSENT_RE,
      NOT_CONSENT,
      LEGAL_ATTEST_RE,
      DECLARATION_RE,
      PRIVACY_CONSENT_RE,
      CONTRACT_TERMS_RE,
      SIGNATURE_RE,
      CAPTCHA_FIELD,
      AGREE_OPTION,
      eeoKind,
      eeoPick,
      detectCaptcha,
      markedScope,
      consentBoxes,
    } = detectors;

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
          : [...yesNoButtons(el)];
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
        const key = keyFor(
          group[0],
          kind === 'radio' ? 'radio' : multiple ? 'checkbox-group' : 'checkbox',
        );
        return {
          els: group,
          kind: type,
          key,
          label: cleanLabel(question) || cleanLabel(name),
          type,
          options: multiple ? group.map(optionLabel) : ['Yes', 'No'],
          required,
          empty: !group.some(isChecked),
          multiple,
        };
      }
      const upload = kind === 'file' ? uploadGroup(el) : null;
      const label = upload ? groupQuestion([el]) : rawLabel(el);
      const required =
        Boolean(el.required) ||
        upload?.getAttribute('aria-required') === 'true' ||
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
      const controls = scopeFields(scope);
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

    // The server writes a date or an amount the way these inputs take it.
    const inputType = (field) => {
      const type = field.type === 'text' ? field.els[0].type : '';
      return type === 'date' || type === 'number' ? type : field.type;
    };
    const publicQuestion = (field, extra = {}) => ({
      key: field.key,
      label: field.label,
      type: inputType(field),
      options: field.options.slice(0, 300),
      required: Boolean(field.required),
      ...(field.type === 'checkbox' && field.multiple ? { multiple: true } : {}),
      ...extra,
    });

    const yesish = (answer) =>
      /^(yes|y|true|1|checked|agree|i agree|accept|confirm|i confirm)\b/.test(norm(answer));

    // A date or number input drops anything but its own format.
    const typedValue = (el, answer) => {
      const text = String(answer).trim();
      if (el.type === 'number') {
        const amount = /^[$€£]?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?: [a-z]{3,5})?$/i.exec(text);
        return amount ? amount[1].replace(/,/g, '') + (amount[2] || '') : answer;
      }
      if (
        el.type === 'date' &&
        /^(?:[a-z]{3,9}\.? \d{1,2},? |\d{1,2} [a-z]{3,9}\.?,? )\d{4}$/i.test(text)
      ) {
        const date = new Date(`${text} UTC`);
        return Number.isNaN(date.getTime()) ? answer : date.toISOString().slice(0, 10);
      }
      return answer;
    };

    const applyAnswer = async (field, answer, overwrite) => {
      const el = field.els[0];
      const kind = kindOf(el);
      if (kind === 'text' || kind === 'textarea') {
        const current =
          el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el.value : el.textContent;
        if (String(current || '').trim() && !overwrite) return true;
        typeInto(el, typedValue(el, answer));
        // A field that empties itself wants something else than typed text.
        return Boolean(String(el.value ?? el.textContent ?? '').trim());
      }
      if (kind === 'select') {
        const opts = selectOptions(el);
        const index = pickOption(
          opts.map((option) => option.text),
          answer,
        );
        if (index < 0) {
          const byValue = opts.findIndex((option) => norm(option.value) === norm(answer));
          if (byValue < 0) return false;
          return selectIndex(el, opts[byValue].index);
        }
        return selectIndex(el, opts[index].index);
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
        const labels = field.els.map(optionLabel);
        const named = new Set(labels.map(norm));
        // "Research and Development" may be one option: only an answer that names none is split.
        // The server sends several options one per line.
        const partsOf = (text, breaks) =>
          named.has(norm(text))
            ? [text]
            : breaks.length
              ? text.split(breaks[0]).flatMap((part) => partsOf(part, breaks.slice(1)))
              : [text];
        const wanted = partsOf(String(answer), [/\n/, /;/, /,/, /\band\b/i])
          .map((part) => part.trim())
          .filter(Boolean);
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
      if (kind === 'listbox') return chooseListbox(el, answer);
      return false;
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
          publicQuestion(
            { ...field, required: true },
            { eeo: Boolean(eeoKind(norm(field.label))) },
          ),
        );
      }
      return { questions: questions.slice(0, 20), messages: messages.slice(0, 3) };
    };

    const runCompleteCommand = async () => {
      const scope = markedScope() || findScope()?.el || document.body;
      const profile = options.profile && typeof options.profile === 'object' ? options.profile : {};
      const accept = options.acceptConsents === true;
      const coverLetter = String(options.coverLetter || '');
      let coverField = false;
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
        if (
          !coverLetter &&
          ['file', 'textarea', 'text'].includes(field.type) &&
          /cover ?letter/.test(signature)
        ) {
          coverField = true;
        }
        if (field.type === 'file') {
          if (field.required) fileBlockers.push(field.label);
          continue;
        }
        if ((field.type === 'text' || field.type === 'textarea') && SIGNATURE_RE.test(signature)) {
          if (field.required) signatureBlocked.push(field.label);
          continue;
        }
        const oneBox = field.kind === 'checkbox' && !field.multiple;
        if ((oneBox ? LEGAL_ATTEST_RE : DECLARATION_RE).test(signature)) {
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
        const eeo = oneBox ? '' : eeoKind(signature);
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
                !LEGAL_ATTEST_RE.test(signature) &&
                /\bagree\b|consent|acknowledg|\bcertify|terms|privacy|policy|accept/.test(
                  signature,
                );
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
            const opts = selectOptions(field.els[0]);
            const index = opts.findIndex((option) => AGREE_OPTION.test(norm(option.text)));
            if (index >= 0) selectIndex(field.els[0], opts[index].index);
            else consentBlocked.push(field.label);
          } else if (field.kind === 'radio') {
            const index = field.els.findIndex((el) => AGREE_OPTION.test(norm(optionLabel(el))));
            if (index >= 0) setChecked(field.els[index], true);
            else consentBlocked.push(field.label);
          } else {
            consentBlocked.push(field.label);
            continue;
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
        coverField,
        captcha: captchaField || detectCaptcha().blocking,
      };
    };

    const runAnswerCommand = async () => {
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
    };

    const runSnapshotCommand = async () => {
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
    };

    return {
      collectErrors,
      runCompleteCommand,
      runAnswerCommand,
      runSnapshotCommand,
    };
  };
  return ns;
}
registerAiApplyPageFields.isPageDep = true;
registerAiApplyPageFields.provides = '__ljPage.createAiApplyFields';
